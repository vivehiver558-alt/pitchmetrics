/**
 * MP4 / MOV 容器解析器：只解析 moov / trak / mdia / minf / stbl 中的時間戳 (stts, ctts, elst)
 * 提取每一幀的精確呈現時間 (PTS, Presentation Time Stamp)，毫秒級解決高速攝影機可變幀率問題
 */

interface Mp4Box {
  type: string;
  s: number;
  e: number;
}

const u32 = (d: DataView, o: number): number => d.getUint32(o);
const tag = (d: DataView, o: number): string =>
  String.fromCharCode(d.getUint8(o), d.getUint8(o + 1), d.getUint8(o + 2), d.getUint8(o + 3));

function boxes(d: DataView, s: number, e: number): Mp4Box[] {
  const out: Mp4Box[] = [];
  while (s + 8 <= e) {
    let size = u32(d, s);
    let hdr = 8;
    if (size === 1) {
      size = Number(d.getBigUint64(s + 8));
      hdr = 16;
    } else if (size === 0) {
      size = e - s;
    }
    if (size < hdr) break;
    out.push({ type: tag(d, s + 4), s: s + hdr, e: Math.min(e, s + size) });
    s += size;
  }
  return out;
}

function sub(d: DataView, b: Mp4Box | null, ...path: string[]): Mp4Box | null {
  for (const t of path) {
    b = b ? boxes(d, b.s, b.e).find((x) => x.type === t) || null : null;
  }
  return b;
}

export async function parseMp4Times(file: Blob): Promise<number[]> {
  let o = 0;
  let moov: [number, number] | null = null;

  while (o + 8 <= file.size && !moov) {
    const h = new DataView(await file.slice(o, o + 16).arrayBuffer());
    let size = u32(h, 0);
    let hdr = 8;
    if (size === 1) {
      size = Number(h.getBigUint64(8));
      hdr = 16;
    } else if (size === 0) {
      size = file.size - o;
    }
    if (size < hdr) break;
    if (tag(h, 4) === 'moov') {
      moov = [o + hdr, o + size];
    }
    o += size;
  }

  if (!moov) {
    throw new Error('讀不到影片時間資訊：請使用手機或相機錄製的 mp4 / mov 格式影片');
  }

  const d = new DataView(await file.slice(moov[0], moov[1]).arrayBuffer());
  const traks = boxes(d, 0, d.byteLength).filter((b) => b.type === 'trak');

  for (const trak of traks) {
    const hd = sub(d, trak, 'mdia', 'hdlr');
    if (!hd || tag(d, hd.s + 8) !== 'vide') continue;

    const mdhd = sub(d, trak, 'mdia', 'mdhd');
    if (!mdhd) continue;
    const isV1 = d.getUint8(mdhd.s) === 1;
    const ts = u32(d, mdhd.s + (isV1 ? 20 : 12));

    const stbl = sub(d, trak, 'mdia', 'minf', 'stbl');
    if (!stbl) continue;

    const stts = sub(d, stbl, 'stts');
    const ctts = sub(d, stbl, 'ctts');
    if (!stts) continue;

    const dts: number[] = [];
    let t = 0;
    const nStts = u32(d, stts.s + 4);
    let p = stts.s + 8;
    for (let n = nStts; n--; p += 8) {
      const count = u32(d, p);
      const delta = u32(d, p + 4);
      for (let c = count; c--; ) {
        dts.push(t);
        t += delta;
      }
    }

    let pts = dts;
    if (ctts) {
      const off: number[] = [];
      const nCtts = u32(d, ctts.s + 4);
      let cp = ctts.s + 8;
      for (let n = nCtts; n--; cp += 8) {
        const count = u32(d, cp);
        const offset = d.getInt32(cp + 4);
        for (let c = count; c--; ) {
          off.push(offset);
        }
      }
      pts = dts.map((x, i) => x + (off[i] || 0));
    }

    let shift = 0;
    const elst = sub(d, trak, 'edts', 'elst');
    if (elst) {
      const v1 = d.getUint8(elst.s) === 1;
      const nElst = u32(d, elst.s + 4);
      let ep = elst.s + 8;
      for (let n = nElst; n--; ep += v1 ? 20 : 12) {
        const mt = v1 ? Number(d.getBigInt64(ep + 8)) : d.getInt32(ep + 4);
        if (mt >= 0) {
          shift = mt;
          break;
        }
      }
    }

    const outPts = pts.map((x) => (x - shift) / ts).sort((a, b) => a - b);
    if (outPts.length > 0) {
      return outPts;
    }
  }

  throw new Error('影片中找不到有效之視訊軌 (Video Track)');
}
