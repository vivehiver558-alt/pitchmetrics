/**
 * Pyodide WebAssembly 運算服務：在瀏覽器內直接加載 Python 3.11 + NumPy + Pandas + SciPy
 * 執行牛頓-歐拉逆向動力學 (biomech.py) 與常模評估 (thresholds.py)
 */

declare global {
  interface Window {
    loadPyodide?: (config: { indexURL: string }) => Promise<any>;
  }
}

const PYODIDE_CDN = 'https://cdn.jsdelivr.net/pyodide/v0.26.4/full/';

export interface PyodideCore {
  finalize: (framesJson: string, metaJson: string) => string;
  dynamics: (rawCsv: string, metaJson: string, paramsJson: string) => string;
  merge: (payloadJson: string) => string;
}

let pyodideInstancePromise: Promise<PyodideCore> | null = null;

async function loadScript(src: string): Promise<void> {
  if (document.querySelector(`script[src="${src}"]`)) return;
  return new Promise((resolve, reject) => {
    const s = document.createElement('script');
    s.src = src;
    s.async = true;
    s.onload = () => resolve();
    s.onerror = () => reject(new Error(`無法加載運算引擎腳本: ${src}`));
    document.head.appendChild(s);
  });
}

async function fetchPythonFile(name: string): Promise<string> {
  const resp = await fetch(`${import.meta.env.BASE_URL}${name}.py`);
  if (!resp.ok) {
    throw new Error(`無法載入 Python 腳本: ${name}.py (${resp.status})`);
  }
  return resp.text();
}

export function initPyodide(
  onProgress?: (msg: string) => void
): Promise<PyodideCore> {
  if (!pyodideInstancePromise) {
    pyodideInstancePromise = (async () => {
      onProgress?.('正在載入 Pyodide 跨平台運算環境…');
      await loadScript(`${PYODIDE_CDN}pyodide.js`);

      if (!window.loadPyodide) {
        throw new Error('Pyodide 載入失敗，請確認網路連線');
      }

      onProgress?.('正在初始化 WebAssembly 虛擬機…');
      const pyodide = await window.loadPyodide({ indexURL: PYODIDE_CDN });

      onProgress?.('正在安裝科學計算庫 (NumPy, Pandas, SciPy)…');
      await pyodide.loadPackage(['numpy', 'pandas', 'scipy']);

      onProgress?.('載入生物力學逆向動力學核心演算法…');
      const [biomechSrc, thresholdsSrc, coreSrc] = await Promise.all([
        fetchPythonFile('biomech'),
        fetchPythonFile('thresholds'),
        fetchPythonFile('core'),
      ]);

      pyodide.FS.writeFile('biomech.py', biomechSrc);
      pyodide.FS.writeFile('thresholds.py', thresholdsSrc);
      pyodide.FS.writeFile('core.py', coreSrc);

      onProgress?.('編譯與註冊 Python 模組…');
      const core = pyodide.pyimport('core');
      return core as PyodideCore;
    })();
  }
  return pyodideInstancePromise;
}

export async function runKinematicsFinalize(
  framesJson: string,
  metaJson: string
): Promise<{
  metrics: any;
  raw_csv: string;
  kinematics_csv: string;
  legacy_csv: string;
}> {
  const core = await initPyodide();
  const rawResult = core.finalize(framesJson, metaJson);
  return JSON.parse(rawResult);
}

export async function runInverseDynamics(
  rawCsv: string,
  metaJson: string,
  params: {
    cutoff_hz?: number;
    ball_kg?: number;
    fc_ms?: number | null;
    mer_ms?: number | null;
    br_ms?: number | null;
    mer_deg?: number | null;
    mer_offset_deg?: number;
    calibration_factor?: number | null;
  }
): Promise<{
  csv: string;
  metrics: any;
}> {
  const core = await initPyodide();
  const rawResult = core.dynamics(rawCsv, metaJson, JSON.stringify(params));
  return JSON.parse(rawResult);
}

export async function runMultiCameraMerge(payloadJson: string): Promise<any> {
  const core = await initPyodide();
  const rawResult = core.merge(payloadJson);
  return JSON.parse(rawResult);
}
