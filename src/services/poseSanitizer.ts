import { Handedness, ViewerFrame } from '../types/biomech';

export type RawLandmark4 = [number, number, number, number]; // [x, y, z, visibility]

export interface SanitizedPoseOutput {
  denseLms: (RawLandmark4[] | undefined)[];
  denseP: ([number, number, number][] | undefined)[];
  denseZ: (number[] | undefined)[];
  pyodideFrames: { i: number; t: number; lm: RawLandmark4[] }[];
  viewerFrames: ViewerFrame[];
  stats: {
    nonThrowOccludedFrames: number;
    wristSpikesRepaired: number;
    legOutliersMasked: number;
  };
}

function median(values: number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0 ? (sorted[mid - 1] + sorted[mid]) / 2 : sorted[mid];
}

function cloneLm(lm: RawLandmark4[]): RawLandmark4[] {
  return lm.map((pt) => [pt[0], pt[1], pt[2], pt[3]]);
}

function dist2D(a: RawLandmark4, b: RawLandmark4, aspect: number): number {
  return Math.hypot((a[0] - b[0]) * aspect, a[1] - b[1]);
}

/**
 * 後處理骨架過濾與手腕軌跡平滑管線：
 * 1. 非慣用手 (Glove Arm) 生理肢段比例與單幀跳躍防呆：當遮擋導致末端誤鎖定背景打者/物體時，將末端設為遮擋 (visibility = 0)，保留肩膀 (11/12) 供軀幹解離角計算。
 * 2. 下盤關節鏈 (髖→膝→踝) 異常遠距離離群值遮罩。
 * 3. 投球側手腕與手指 (15/16, 17-20) 雙邊突波修復、短缺口內插與 5 點 Savitzky-Golay 零相位多項式平滑（消除像素鋸齒但不衰減 BR 甩臂極速峰值）。
 */
export function sanitizePoseSequence(params: {
  rawDenseLms: (RawLandmark4[] | undefined)[];
  i0: number;
  i1: number;
  cfps: number;
  width: number;
  height: number;
  handedness: Handedness;
}): SanitizedPoseOutput {
  const { rawDenseLms, i0, i1, cfps, width, height, handedness } = params;
  const aspect = Math.max(0.25, width / Math.max(1, height));

  // 深拷貝並先對整幀遺漏缺口進行初步複製前準備
  const seq: (RawLandmark4[] | undefined)[] = rawDenseLms.map((lm) =>
    lm && lm.length >= 33 ? cloneLm(lm) : undefined
  );

  let nonThrowOccludedFrames = 0;
  let wristSpikesRepaired = 0;
  let legOutliersMasked = 0;

  // 1. 估計基準軀幹長度 (mid-shoulder <-> mid-hip)
  const torsoSamples: number[] = [];
  for (let k = i0; k <= i1; k++) {
    const lm = seq[k];
    if (!lm) continue;
    if (lm[11][3] >= 0.45 && lm[12][3] >= 0.45 && lm[23][3] >= 0.45 && lm[24][3] >= 0.45) {
      const midShX = (lm[11][0] + lm[12][0]) / 2;
      const midShY = (lm[11][1] + lm[12][1]) / 2;
      const midHipX = (lm[23][0] + lm[24][0]) / 2;
      const midHipY = (lm[23][1] + lm[24][1]) / 2;
      const tLen = Math.hypot((midShX - midHipX) * aspect, midShY - midHipY);
      if (tLen > 0.05 && tLen < 1.2) {
        torsoSamples.push(tLen);
      }
    }
  }
  const torsoLen = Math.max(0.12, median(torsoSamples) || 0.25);

  const isRight = handedness === 'R';
  const throwSh = isRight ? 12 : 11;
  const throwEl = isRight ? 14 : 13;
  const throwWr = isRight ? 16 : 15;
  const throwPk = isRight ? 18 : 17;
  const throwIx = isRight ? 20 : 19;

  const nonSh = isRight ? 11 : 12;
  const nonEl = isRight ? 13 : 14;
  const nonWr = isRight ? 15 : 16;
  const nonPk = isRight ? 17 : 19;
  const nonIx = isRight ? 19 : 20;

  // 校正 nonPk/nonIx 確切索引（左：17,19；右：18,20）
  const ntPinky = isRight ? 17 : 18;
  const ntIndex = isRight ? 19 : 20;
  void nonPk;
  void nonIx;

  // 2. 非慣用手 (Glove Arm) 與雙腿 肢段比例＋跳躍離群值防呆
  // Max normalized ratios relative to torso length
  const MAX_UA = 0.95 * torsoLen;
  const MAX_FA = 0.9 * torsoLen;
  const MAX_REACH = 1.65 * torsoLen;
  const MAX_HAND = 0.48 * torsoLen;
  const MAX_THIGH = 1.28 * torsoLen;
  const MAX_SHIN = 1.22 * torsoLen;

  let prevNonEl: RawLandmark4 | null = null;
  let prevNonWr: RawLandmark4 | null = null;

  for (let k = i0; k <= i1; k++) {
    const lm = seq[k];
    if (!lm) continue;

    // 2A. 非慣用手肘 & 腕遮擋／誤鎖定偵測（保留非慣用肩 nonSh 計算肩線解離！）
    let maskedThisFrame = false;
    const shOk = lm[nonSh][3] >= 0.35;
    if (!shOk) {
      lm[nonEl][3] = 0;
      lm[nonWr][3] = 0;
      lm[ntPinky][3] = 0;
      lm[ntIndex][3] = 0;
      maskedThisFrame = true;
    } else {
      // 檢查上臂與單幀突跳
      const uaLen = dist2D(lm[nonSh], lm[nonEl], aspect);
      const elJump = prevNonEl ? dist2D(lm[nonEl], prevNonEl, aspect) : 0;
      if (
        lm[nonEl][3] < 0.48 ||
        uaLen > MAX_UA ||
        (prevNonEl && elJump > 0.42 * torsoLen && lm[nonEl][3] < 0.78)
      ) {
        lm[nonEl][3] = 0;
        lm[nonWr][3] = 0;
        lm[ntPinky][3] = 0;
        lm[ntIndex][3] = 0;
        maskedThisFrame = true;
      } else {
        prevNonEl = lm[nonEl];
        // 檢查前臂、肩到腕跨度，以及腕單幀跳到背景人物
        const faLen = dist2D(lm[nonEl], lm[nonWr], aspect);
        const reachLen = dist2D(lm[nonSh], lm[nonWr], aspect);
        const wrJump = prevNonWr ? dist2D(lm[nonWr], prevNonWr, aspect) : 0;
        if (
          lm[nonWr][3] < 0.52 ||
          faLen > MAX_FA ||
          reachLen > MAX_REACH ||
          (prevNonWr && wrJump > 0.42 * torsoLen && lm[nonWr][3] < 0.82)
        ) {
          lm[nonWr][3] = 0;
          lm[ntPinky][3] = 0;
          lm[ntIndex][3] = 0;
          maskedThisFrame = true;
        } else {
          prevNonWr = lm[nonWr];
          if (dist2D(lm[nonWr], lm[ntPinky], aspect) > MAX_HAND || lm[ntPinky][3] < 0.45) {
            lm[ntPinky][3] = 0;
          }
          if (dist2D(lm[nonWr], lm[ntIndex], aspect) > MAX_HAND || lm[ntIndex][3] < 0.45) {
            lm[ntIndex][3] = 0;
          }
        }
      }
    }
    if (maskedThisFrame) nonThrowOccludedFrames++;

    // 2B. 下肢關節鏈檢查（防止前膝/後腳踝異常跳向場外觀眾）
    for (const [hipIdx, kneeIdx, ankleIdx] of [
      [23, 25, 27],
      [24, 26, 28],
    ] as const) {
      if (lm[hipIdx][3] < 0.35) {
        lm[kneeIdx][3] = 0;
        lm[ankleIdx][3] = 0;
        legOutliersMasked++;
        continue;
      }
      if (lm[kneeIdx][3] < 0.35 || dist2D(lm[hipIdx], lm[kneeIdx], aspect) > MAX_THIGH) {
        lm[kneeIdx][3] = 0;
        lm[ankleIdx][3] = 0;
        legOutliersMasked++;
        continue;
      }
      if (lm[ankleIdx][3] < 0.35 || dist2D(lm[kneeIdx], lm[ankleIdx], aspect) > MAX_SHIN) {
        lm[ankleIdx][3] = 0;
        legOutliersMasked++;
      }
    }

    // 2C. 投球手臂生理距離防呆（避免末端手腕或手指飛離身體）
    if (lm[throwSh][3] >= 0.3 && lm[throwEl][3] >= 0.3) {
      if (dist2D(lm[throwSh], lm[throwEl], aspect) > 1.05 * torsoLen) {
        lm[throwEl][3] = 0;
        lm[throwWr][3] = 0;
      } else if (
        dist2D(lm[throwEl], lm[throwWr], aspect) > 0.98 * torsoLen ||
        dist2D(lm[throwSh], lm[throwWr], aspect) > 1.85 * torsoLen
      ) {
        lm[throwWr][3] = 0;
        lm[throwPk][3] = 0;
        lm[throwIx][3] = 0;
      } else {
        if (dist2D(lm[throwWr], lm[throwPk], aspect) > 0.52 * torsoLen) {
          lm[throwPk] = [...lm[throwWr]] as RawLandmark4;
          lm[throwPk][3] = lm[throwWr][3] * 0.7;
        }
        if (dist2D(lm[throwWr], lm[throwIx], aspect) > 0.52 * torsoLen) {
          lm[throwIx] = [...lm[throwWr]] as RawLandmark4;
          lm[throwIx][3] = lm[throwWr][3] * 0.7;
        }
      }
    }
  }

  // 3. 投球側關鍵點 (肩、肘、腕、小指、食指) 雙邊 1~2 幀突波偵測＋短缺口線性內插
  const throwingJoints = [throwSh, throwEl, throwWr, throwPk, throwIx];
  for (const jIdx of throwingJoints) {
    // 3A. 雙邊突波修復 (1-frame spike: 相鄰兩幀彼此很近，但中間該幀異常偏離超過 0.32*torso)
    for (let k = i0 + 1; k <= i1 - 1; k++) {
      const prev = seq[k - 1];
      const curr = seq[k];
      const next = seq[k + 1];
      if (!prev || !curr || !next) continue;
      if (prev[jIdx][3] >= 0.4 && next[jIdx][3] >= 0.4) {
        const span = dist2D(prev[jIdx], next[jIdx], aspect);
        const midPt: RawLandmark4 = [
          (prev[jIdx][0] + next[jIdx][0]) / 2,
          (prev[jIdx][1] + next[jIdx][1]) / 2,
          (prev[jIdx][2] + next[jIdx][2]) / 2,
          Math.min(prev[jIdx][3], next[jIdx][3]),
        ];
        const dev = dist2D(curr[jIdx], midPt, aspect);
        if (dev > Math.max(0.28 * torsoLen, span * 1.45)) {
          curr[jIdx] = midPt;
          if (jIdx === throwWr) wristSpikesRepaired++;
        }
      }
    }

    // 3B. 短缺口內插 (<= 4 frames)
    let k = i0;
    while (k <= i1) {
      if (seq[k] && seq[k]![jIdx][3] < 0.35) {
        let end = k;
        while (end + 1 <= i1 && seq[end + 1] && seq[end + 1]![jIdx][3] < 0.35) {
          end++;
        }
        const gapLen = end - k + 1;
        const left = k - 1 >= i0 ? seq[k - 1] : undefined;
        const right = end + 1 <= i1 ? seq[end + 1] : undefined;
        if (left && right && left[jIdx][3] >= 0.4 && right[jIdx][3] >= 0.4 && gapLen <= 4) {
          for (let g = k; g <= end; g++) {
            const alpha = (g - (k - 1)) / (gapLen + 1);
            const pt = seq[g]![jIdx];
            pt[0] = left[jIdx][0] + (right[jIdx][0] - left[jIdx][0]) * alpha;
            pt[1] = left[jIdx][1] + (right[jIdx][1] - left[jIdx][1]) * alpha;
            pt[2] = left[jIdx][2] + (right[jIdx][2] - left[jIdx][2]) * alpha;
            pt[3] = Math.min(left[jIdx][3], right[jIdx][3]) * 0.85;
          }
          if (jIdx === throwWr) wristSpikesRepaired += gapLen;
        }
        k = end + 1;
      } else {
        k++;
      }
    }
  }

  // 4. 針對投球側手臂 (肘、腕、小指、食指) 套用 5 點 Savitzky-Golay 二階多項式零相位濾波
  // [-3, 12, 17, 12, -3] / 35 可消除 pixel quantization 抖動同時保留 BR 急速揮臂波形與峰值！
  const smoothJoints = [throwEl, throwWr, throwPk, throwIx];
  const sgWeights = [-3, 12, 17, 12, -3];
  for (const jIdx of smoothJoints) {
    const smoothedCoords = new Map<number, [number, number, number]>();
    for (let k = i0 + 2; k <= i1 - 2; k++) {
      const f0 = seq[k - 2];
      const f1 = seq[k - 1];
      const f2 = seq[k];
      const f3 = seq[k + 1];
      const f4 = seq[k + 2];
      if (!f0 || !f1 || !f2 || !f3 || !f4) continue;
      if (
        f0[jIdx][3] < 0.35 ||
        f1[jIdx][3] < 0.35 ||
        f2[jIdx][3] < 0.35 ||
        f3[jIdx][3] < 0.35 ||
        f4[jIdx][3] < 0.35
      ) {
        continue;
      }
      const win = [f0[jIdx], f1[jIdx], f2[jIdx], f3[jIdx], f4[jIdx]];
      let sx = 0;
      let sy = 0;
      let sz = 0;
      for (let w = 0; w < 5; w++) {
        sx += sgWeights[w] * win[w][0];
        sy += sgWeights[w] * win[w][1];
        sz += sgWeights[w] * win[w][2];
      }
      smoothedCoords.set(k, [sx / 35, sy / 35, sz / 35]);
    }
    for (const [k, [nx, ny, nz]] of smoothedCoords.entries()) {
      const pt = seq[k]![jIdx];
      pt[0] = nx;
      pt[1] = ny;
      pt[2] = nz;
    }
  }

  // 5. 影格層級缺口內插（若 MediaPipe 完全漏檢整幀，最多 8 幀前後線性內插）
  for (let k = i0; k <= i1; k++) {
    if (!seq[k]) {
      let prevIdx = -1;
      for (let p = k - 1; p >= i0; p--) {
        if (seq[p]) {
          prevIdx = p;
          break;
        }
      }
      let nextIdx = -1;
      for (let n = k + 1; n <= i1; n++) {
        if (seq[n]) {
          nextIdx = n;
          break;
        }
      }
      if (prevIdx !== -1 && nextIdx !== -1 && nextIdx - prevIdx <= 8) {
        const alpha = (k - prevIdx) / (nextIdx - prevIdx);
        const p0 = seq[prevIdx]!;
        const p1 = seq[nextIdx]!;
        seq[k] = p0.map((pt, j) => [
          pt[0] + (p1[j][0] - pt[0]) * alpha,
          pt[1] + (p1[j][1] - pt[1]) * alpha,
          pt[2] + (p1[j][2] - pt[2]) * alpha,
          pt[3] * (1 - alpha) + p1[j][3] * alpha,
        ]);
      } else if (prevIdx !== -1) {
        seq[k] = cloneLm(seq[prevIdx]!);
      }
    }
  }

  // 6. 組裝回輸出結構 (嚴格以裁切區間 [i0..i1] 重建為 0..totalF-1，杜絕起始時間前或終止時間後殘留骨架)
  const trimmedLen = Math.max(0, i1 - i0 + 1);
  const denseP: ([number, number, number][] | undefined)[] = new Array(trimmedLen);
  const denseZ: (number[] | undefined)[] = new Array(trimmedLen);
  const viewerFrames: ViewerFrame[] = [];
  const pyodideFrames: { i: number; t: number; lm: RawLandmark4[] }[] = [];

  for (let k = i0; k <= i1; k++) {
    const localIdx = k - i0;
    const lm = seq[k];
    if (!lm) continue;
    const pList: [number, number, number][] = lm.map((a) => [
      +a[0].toFixed(4),
      +a[1].toFixed(4),
      +a[3].toFixed(3),
    ]);
    denseP[localIdx] = pList;
    denseZ[localIdx] = lm.map((a) => +a[2].toFixed(4));
    viewerFrames.push({ i: localIdx, p: pList });
    pyodideFrames.push({
      i: localIdx,
      t: (localIdx / cfps) * 1000,
      lm: lm.map((a) => [+a[0].toFixed(5), +a[1].toFixed(5), +a[2].toFixed(5), +a[3].toFixed(3)]),
    });
  }

  return {
    denseLms: seq.slice(i0, i1 + 1),
    denseP,
    denseZ,
    pyodideFrames,
    viewerFrames,
    stats: {
      nonThrowOccludedFrames,
      wristSpikesRepaired,
      legOutliersMasked,
    },
  };
}
