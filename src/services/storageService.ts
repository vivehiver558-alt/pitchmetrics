import { PitcherProfile, SessionMeta, SessionData, LandmarksRecord } from '../types/biomech';

let _dbPromise: Promise<IDBDatabase> | null = null;
let _dbInstance: IDBDatabase | null = null;
let _userScope: string | null = null;

export function setStorageUserScope(username: string | null): void {
  _userScope = username ? username.trim().toLowerCase() : null;
}

export function getStorageUserScope(): string | null {
  return _userScope;
}

function scopedKey(key: string): string {
  if (!_userScope) {
    throw new Error('請先登入系統後再存取選手資料');
  }
  return `u:${_userScope}:${key}`;
}

function clearCachedDb(): void {
  if (_dbInstance) {
    try {
      _dbInstance.onclose = null;
      _dbInstance.onversionchange = null;
      _dbInstance.onerror = null;
      _dbInstance.close();
    } catch {
      // ignore close errors
    }
    _dbInstance = null;
  }
  _dbPromise = null;
}

export async function resetDbConnection(): Promise<void> {
  clearCachedDb();
  await getDb();
}

function isDbClosingError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err || '');
  const name = err instanceof Error ? err.name : '';
  return (
    name === 'InvalidStateError' ||
    name === 'TransactionInactiveError' ||
    msg.includes('closing') ||
    msg.includes('closed') ||
    msg.includes('connection is')
  );
}

export function getDb(): Promise<IDBDatabase> {
  if (!_dbPromise) {
    _dbPromise = new Promise((resolve, reject) => {
      const req = indexedDB.open('pitch', 1);
      req.onupgradeneeded = () => {
        if (!req.result.objectStoreNames.contains('kv')) {
          req.result.createObjectStore('kv');
        }
      };
      req.onblocked = () => {
        // 若被舊連線鎖住，清除快取以便下次重試
        _dbPromise = null;
      };
      req.onsuccess = () => {
        const db = req.result;
        _dbInstance = db;

        db.onclose = () => {
          if (_dbInstance === db) {
            _dbInstance = null;
            _dbPromise = null;
          }
        };
        db.onversionchange = () => {
          try {
            db.close();
          } catch {
            // ignore
          }
          if (_dbInstance === db) {
            _dbInstance = null;
            _dbPromise = null;
          }
        };
        db.onerror = () => {
          if (_dbInstance === db) {
            _dbInstance = null;
            _dbPromise = null;
          }
        };

        resolve(db);
      };
      req.onerror = () => {
        _dbPromise = null;
        _dbInstance = null;
        reject(req.error || new Error('無法開啟本機 IndexedDB 資料庫'));
      };
    });
  }
  return _dbPromise;
}

async function runWithDbRetry<T>(
  mode: IDBTransactionMode,
  executor: (store: IDBObjectStore) => IDBRequest<T>,
  maxRetries = 2
): Promise<T> {
  let lastErr: unknown;
  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    try {
      const db = await getDb();
      return await new Promise<T>((resolve, reject) => {
        let tx: IDBTransaction;
        try {
          tx = db.transaction('kv', mode);
        } catch (syncErr) {
          reject(syncErr);
          return;
        }
        const store = tx.objectStore('kv');
        const req = executor(store);
        let settled = false;

        req.onsuccess = () => {
          if (!settled) {
            settled = true;
            resolve(req.result as T);
          }
        };
        req.onerror = () => {
          if (!settled) {
            settled = true;
            reject(req.error || tx.error || new Error('IndexedDB 讀寫失敗'));
          }
        };
        tx.onabort = () => {
          if (!settled) {
            settled = true;
            reject(tx.error || new Error('IndexedDB 交易已中止'));
          }
        };
        tx.onerror = () => {
          if (!settled) {
            settled = true;
            reject(tx.error || new Error('IndexedDB 交易發生錯誤'));
          }
        };
      });
    } catch (err) {
      lastErr = err;
      if (isDbClosingError(err) && attempt < maxRetries) {
        clearCachedDb();
        await new Promise((r) => setTimeout(r, 40 * (attempt + 1)));
        continue;
      }
      throw err;
    }
  }
  throw lastErr;
}

export async function kvGet<T = unknown>(key: string): Promise<T | null> {
  const res = await runWithDbRetry<T | undefined>('readonly', (store) => store.get(key));
  return (res as T) ?? null;
}

export async function kvSet<T = unknown>(key: string, value: T): Promise<void> {
  await runWithDbRetry('readwrite', (store) => store.put(value, key));
}

export async function kvDelete(key: string): Promise<void> {
  await runWithDbRetry('readwrite', (store) => store.delete(key));
}

export async function kvAllPrefix<T = unknown>(prefix: string): Promise<T[]> {
  const range = IDBKeyRange.bound(prefix, prefix + '\uffff');
  const res = await runWithDbRetry<T[]>('readonly', (store) => store.getAll(range));
  return res || [];
}

async function kvKeysPrefix(prefix: string): Promise<IDBValidKey[]> {
  const range = IDBKeyRange.bound(prefix, prefix + '\uffff');
  const res = await runWithDbRetry<IDBValidKey[]>('readonly', (store) => store.getAllKeys(range));
  return res || [];
}

// 將帳號系統啟用前存在於全域 key 的既有本機資料遷移至第一位註冊使用者名下
export async function migrateLegacyDataToUser(username: string): Promise<void> {
  const uname = username.trim().toLowerCase();
  const legacyKeys = await runWithDbRetry<IDBValidKey[]>('readonly', (store) => store.getAllKeys());

  const prefixesToMigrate = ['pitchers', 'meta:', 'data:', 'lm:', 'vid:'];
  for (const rawKey of legacyKeys) {
    if (typeof rawKey !== 'string') continue;
    const matchesLegacy =
      rawKey === 'pitchers' ||
      prefixesToMigrate.slice(1).some((p) => rawKey.startsWith(p));
    if (!matchesLegacy) continue;

    const val = await kvGet(rawKey);
    if (val !== null) {
      await kvSet(`u:${uname}:${rawKey}`, val);
      await kvDelete(rawKey);
    }
  }
}

export interface StorageDiagnostics {
  savedVideoCount: number;
  savedVideoBytes: number;
  quotaUsageBytes?: number;
  quotaTotalBytes?: number;
}

export async function getStorageDiagnostics(): Promise<StorageDiagnostics> {
  let savedVideoCount = 0;
  let savedVideoBytes = 0;

  if (_userScope) {
    try {
      const vidKeys = await kvKeysPrefix(`u:${_userScope}:vid:`);
      savedVideoCount = vidKeys.length;
      for (const k of vidKeys) {
        if (typeof k === 'string') {
          const blob = await kvGet<Blob>(k);
          if (blob && typeof blob.size === 'number') {
            savedVideoBytes += blob.size;
          }
        }
      }
    } catch {
      // ignore diagnostics read errors
    }
  }

  let quotaUsageBytes: number | undefined;
  let quotaTotalBytes: number | undefined;
  try {
    if (navigator.storage?.estimate) {
      const est = await navigator.storage.estimate();
      quotaUsageBytes = est.usage;
      quotaTotalBytes = est.quota;
    }
  } catch {
    // ignore estimate errors
  }

  return {
    savedVideoCount,
    savedVideoBytes,
    quotaUsageBytes,
    quotaTotalBytes,
  };
}

export async function clearSavedVideoBlobs(): Promise<number> {
  if (!_userScope) return 0;
  const vidKeys = await kvKeysPrefix(`u:${_userScope}:vid:`);
  let cleared = 0;
  for (const k of vidKeys) {
    if (typeof k === 'string') {
      await kvDelete(k);
      cleared++;
    }
  }
  return cleared;
}

// Pitchers Management (User-Scoped)
export async function getPitchers(): Promise<PitcherProfile[]> {
  if (!_userScope) return [];
  const map = (await kvGet<Record<string, PitcherProfile>>(scopedKey('pitchers'))) || {};
  return Object.values(map).sort((a, b) => (b.updated_at || '').localeCompare(a.updated_at || ''));
}

export async function savePitcher(profile: PitcherProfile): Promise<PitcherProfile> {
  const name = profile.name.trim();
  if (!name) throw new Error('投手姓名不能為空');
  const map = (await kvGet<Record<string, PitcherProfile>>(scopedKey('pitchers'))) || {};
  const now = new Date().toISOString();
  const existing = map[name] || { name, created_at: now };
  const updated: PitcherProfile = {
    ...existing,
    ...profile,
    name,
    updated_at: now,
  };
  map[name] = updated;
  await kvSet(scopedKey('pitchers'), map);
  return updated;
}

// Session Management (User-Scoped)
export async function saveSessionMeta(meta: SessionMeta): Promise<void> {
  await kvSet(scopedKey(`meta:${meta.sid}`), meta);
}

export async function getSessionMeta(sid: string): Promise<SessionMeta | null> {
  if (!_userScope) return null;
  return kvGet<SessionMeta>(scopedKey(`meta:${sid}`));
}

export async function saveSessionData(sid: string, data: SessionData): Promise<void> {
  await kvSet(scopedKey(`data:${sid}`), data);
}

export async function getSessionData(sid: string): Promise<SessionData | null> {
  if (!_userScope) return null;
  return kvGet<SessionData>(scopedKey(`data:${sid}`));
}

export async function saveLandmarks(sid: string, lm: LandmarksRecord): Promise<void> {
  await kvSet(scopedKey(`lm:${sid}`), lm);
}

export async function getLandmarks(sid: string): Promise<LandmarksRecord | null> {
  if (!_userScope) return null;
  return kvGet<LandmarksRecord>(scopedKey(`lm:${sid}`));
}

export async function saveVideoBlob(
  sid: string,
  blob: Blob
): Promise<{ saved: boolean; reason?: string }> {
  try {
    await kvSet(scopedKey(`vid:${sid}`), blob);
    return { saved: true };
  } catch (err: any) {
    console.warn('儲存影片至 IndexedDB 失敗（可能容量不足或連線中斷）', err);
    return {
      saved: false,
      reason: err?.message || '瀏覽器 IndexedDB 容量受限或連線中斷，已改為本次記憶體播放。',
    };
  }
}

export async function getVideoBlob(sid: string): Promise<Blob | null> {
  if (!_userScope) return null;
  return kvGet<Blob>(scopedKey(`vid:${sid}`));
}

export async function getPitcherHistory(name: string): Promise<SessionMeta[]> {
  if (!_userScope) return [];
  const allMeta = await kvAllPrefix<SessionMeta>(`u:${_userScope}:meta:`);
  return allMeta
    .filter((m) => m.pitcher_name === name)
    .sort((a, b) => (b.created_at || '').localeCompare(a.created_at || ''));
}

export async function getAllUserSessions(): Promise<SessionMeta[]> {
  if (!_userScope) return [];
  const allMeta = await kvAllPrefix<SessionMeta>(`u:${_userScope}:meta:`);
  return allMeta.sort((a, b) => (b.created_at || '').localeCompare(a.created_at || ''));
}

export async function deleteSession(sid: string): Promise<void> {
  await Promise.all([
    kvDelete(scopedKey(`meta:${sid}`)),
    kvDelete(scopedKey(`data:${sid}`)),
    kvDelete(scopedKey(`lm:${sid}`)),
    kvDelete(scopedKey(`vid:${sid}`)),
  ]);
}

export async function deletePitcher(name: string, deleteSessionsAlso = true): Promise<void> {
  const trimmed = name.trim();
  if (!trimmed || !_userScope) return;
  const map = (await kvGet<Record<string, PitcherProfile>>(scopedKey('pitchers'))) || {};
  if (map[trimmed]) {
    delete map[trimmed];
    await kvSet(scopedKey('pitchers'), map);
  }
  if (deleteSessionsAlso) {
    const history = await getPitcherHistory(trimmed);
    await Promise.all(history.map((s) => deleteSession(s.sid)));
  }
}
