import { kvGet, kvSet, kvAllPrefix, migrateLegacyDataToUser, setStorageUserScope } from './storageService';
import { signInWithGoogleForCloud, signOutCloud } from './firebaseClient';

export type UserRole = 'coach' | 'trainer' | 'athlete';
export type AuthProviderType = 'local' | 'google';

export interface UserAccount {
  username: string;
  displayName: string;
  role: UserRole;
  provider?: AuthProviderType;
  uid?: string;
  email?: string;
  photoURL?: string | null;
  passwordHash?: string;
  salt?: string;
  createdAt: string;
  lastLoginAt?: string;
}

export interface AuthSession {
  username: string;
  displayName: string;
  role: UserRole;
  provider?: AuthProviderType;
  uid?: string;
  email?: string;
  photoURL?: string | null;
  loginAt: string;
}

const SESSION_STORAGE_KEY = 'pitchmetrics_auth_session';
const LOCAL_STORAGE_KEY = 'pitchmetrics_auth_remember';

function bufToHex(buffer: ArrayBuffer | Uint8Array): string {
  const bytes = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
  return Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

function hexToBytes(hex: string): Uint8Array {
  const arr = new Uint8Array(hex.length / 2);
  for (let i = 0; i < arr.length; i++) {
    arr[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  }
  return arr;
}

function generateSaltHex(bytes = 16): string {
  const arr = new Uint8Array(bytes);
  crypto.getRandomValues(arr);
  return bufToHex(arr);
}

async function derivePasswordHash(password: string, saltHex: string): Promise<string> {
  const enc = new TextEncoder();
  const keyMaterial = await crypto.subtle.importKey(
    'raw',
    enc.encode(password),
    { name: 'PBKDF2' },
    false,
    ['deriveBits']
  );

  const saltBytes = hexToBytes(saltHex);
  const derivedBits = await crypto.subtle.deriveBits(
    {
      name: 'PBKDF2',
      salt: saltBytes.buffer as ArrayBuffer,
      iterations: 100000,
      hash: 'SHA-256',
    },
    keyMaterial,
    256
  );

  return bufToHex(derivedBits);
}

function constantTimeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

function normalizeUsername(raw: string): string {
  return raw.trim().toLowerCase();
}

export async function getAllRegisteredUsers(): Promise<UserAccount[]> {
  return kvAllPrefix<UserAccount>('auth_user:');
}

export async function hasAnyRegisteredUser(): Promise<boolean> {
  const users = await getAllRegisteredUsers();
  return users.length > 0;
}

function formatGoogleAuthError(err: any): string {
  const code = err?.code || '';
  if (code === 'auth/popup-closed-by-user' || code === 'auth/cancelled-popup-request') {
    return '已取消 Google 第三方登入視窗';
  }
  if (code === 'auth/popup-blocked') {
    return '瀏覽器封鎖了 Google 登入彈出視窗，請允許彈出視窗後再試一次';
  }
  if (code === 'auth/network-request-failed') {
    return '網路連線異常，無法完成 Google 身分驗證';
  }
  if (code === 'auth/unauthorized-domain') {
    return '目前網址尚未授權使用 Google 登入，請聯繫系統管理員';
  }
  return err?.message || 'Google 登入驗證失敗，請稍後再試';
}

export async function loginOrRegisterWithGoogle(params?: {
  role?: UserRole;
  remember?: boolean;
}): Promise<{ session: AuthSession; isNewUser: boolean }> {
  let firebaseUser;
  try {
    firebaseUser = await signInWithGoogleForCloud();
  } catch (err: any) {
    throw new Error(formatGoogleAuthError(err));
  }

  const uname = `google_${firebaseUser.uid.toLowerCase()}`;
  const now = new Date().toISOString();
  const existing = await kvGet<UserAccount>(`auth_user:${uname}`);

  const resolvedDisplayName =
    firebaseUser.displayName?.trim() ||
    firebaseUser.email?.split('@')[0] ||
    'Google 使用者';

  let account: UserAccount;
  let isNewUser = false;

  if (!existing) {
    isNewUser = true;
    const isFirstUser = !(await hasAnyRegisteredUser());
    account = {
      username: uname,
      displayName: resolvedDisplayName,
      role: params?.role || 'coach',
      provider: 'google',
      uid: firebaseUser.uid,
      email: firebaseUser.email ?? undefined,
      photoURL: firebaseUser.photoURL ?? null,
      createdAt: now,
      lastLoginAt: now,
    };
    await kvSet(`auth_user:${uname}`, account);

    if (isFirstUser) {
      await migrateLegacyDataToUser(uname);
    }
  } else {
    account = {
      ...existing,
      displayName: resolvedDisplayName || existing.displayName,
      provider: 'google',
      uid: firebaseUser.uid,
      email: firebaseUser.email ?? existing.email,
      photoURL: firebaseUser.photoURL ?? existing.photoURL,
      role: params?.role || existing.role || 'coach',
      lastLoginAt: now,
    };
    await kvSet(`auth_user:${uname}`, account);
  }

  const session: AuthSession = {
    username: account.username,
    displayName: account.displayName,
    role: account.role,
    provider: 'google',
    uid: account.uid,
    email: account.email,
    photoURL: account.photoURL,
    loginAt: now,
  };

  persistSession(session, params?.remember ?? true);
  setStorageUserScope(account.username);
  return { session, isNewUser };
}

export async function registerUser(params: {
  username: string;
  displayName: string;
  role: UserRole;
  password: string;
  remember?: boolean;
}): Promise<AuthSession> {
  const uname = normalizeUsername(params.username);
  if (uname.length < 2) {
    throw new Error('帳號長度至少需 2 個字元');
  }
  if (!/^[a-z0-9._@-]+$/.test(uname)) {
    throw new Error('帳號僅可使用英文字母、數字或 . _ @ - 符號');
  }
  if (!params.displayName.trim()) {
    throw new Error('請輸入顯示姓名或所屬單位名稱');
  }
  if (params.password.length < 6) {
    throw new Error('密碼長度至少需 6 個字元以確保選手資料安全');
  }

  const existing = await kvGet<UserAccount>(`auth_user:${uname}`);
  if (existing) {
    throw new Error('此帳號已被註冊，請改用其他帳號或直接登入');
  }

  const isFirstUser = !(await hasAnyRegisteredUser());
  const salt = generateSaltHex(16);
  const passwordHash = await derivePasswordHash(params.password, salt);
  const now = new Date().toISOString();

  const account: UserAccount = {
    username: uname,
    displayName: params.displayName.trim(),
    role: params.role,
    provider: 'local',
    passwordHash,
    salt,
    createdAt: now,
    lastLoginAt: now,
  };

  await kvSet(`auth_user:${uname}`, account);

  // 若為本機第一位註冊管理者，自動承接先前未加密歸屬的選手資料
  if (isFirstUser) {
    await migrateLegacyDataToUser(uname);
  }

  const session: AuthSession = {
    username: account.username,
    displayName: account.displayName,
    role: account.role,
    provider: 'local',
    loginAt: now,
  };

  persistSession(session, !!params.remember);
  setStorageUserScope(account.username);
  return session;
}

export async function loginUser(
  username: string,
  password: string,
  remember = false
): Promise<AuthSession> {
  const uname = normalizeUsername(username);
  if (!uname || !password) {
    throw new Error('請輸入使用者帳號與密碼');
  }

  const account = await kvGet<UserAccount>(`auth_user:${uname}`);
  if (!account) {
    throw new Error('帳號不存在或密碼錯誤');
  }

  if (account.provider === 'google' || !account.passwordHash || !account.salt) {
    throw new Error('此帳號使用 Google 登入，請點擊上方 Google 登入按鈕');
  }

  const candidateHash = await derivePasswordHash(password, account.salt);
  if (!constantTimeEqual(candidateHash, account.passwordHash)) {
    throw new Error('帳號不存在或密碼錯誤');
  }

  const now = new Date().toISOString();
  await kvSet(`auth_user:${uname}`, { ...account, lastLoginAt: now });

  const session: AuthSession = {
    username: account.username,
    displayName: account.displayName,
    role: account.role,
    provider: 'local',
    loginAt: now,
  };

  persistSession(session, remember);
  setStorageUserScope(account.username);
  return session;
}

export async function changeUserPassword(
  username: string,
  currentPassword: string,
  newPassword: string
): Promise<void> {
  const uname = normalizeUsername(username);
  if (newPassword.length < 6) {
    throw new Error('新密碼長度至少需 6 個字元');
  }

  const account = await kvGet<UserAccount>(`auth_user:${uname}`);
  if (!account) {
    throw new Error('找不到目前登入的帳號資料');
  }

  if (account.provider === 'google' || !account.passwordHash || !account.salt) {
    throw new Error('Google 第三方登入帳號無需本機密碼，請直接由 Google 帳戶管理安全性');
  }

  const currentHash = await derivePasswordHash(currentPassword, account.salt);
  if (!constantTimeEqual(currentHash, account.passwordHash)) {
    throw new Error('目前密碼驗證失敗，請重新確認');
  }

  const newSalt = generateSaltHex(16);
  const newHash = await derivePasswordHash(newPassword, newSalt);
  await kvSet(`auth_user:${uname}`, {
    ...account,
    salt: newSalt,
    passwordHash: newHash,
  });
}

function persistSession(session: AuthSession, remember: boolean): void {
  const serialized = JSON.stringify(session);
  sessionStorage.setItem(SESSION_STORAGE_KEY, serialized);
  if (remember) {
    localStorage.setItem(LOCAL_STORAGE_KEY, serialized);
  } else {
    localStorage.removeItem(LOCAL_STORAGE_KEY);
  }
}

export async function restoreAuthSession(): Promise<AuthSession | null> {
  const raw =
    sessionStorage.getItem(SESSION_STORAGE_KEY) ||
    localStorage.getItem(LOCAL_STORAGE_KEY);
  if (!raw) return null;

  try {
    const parsed = JSON.parse(raw) as AuthSession;
    if (!parsed?.username) return null;
    const account = await kvGet<UserAccount>(`auth_user:${normalizeUsername(parsed.username)}`);
    if (!account) {
      logoutUser();
      return null;
    }
    setStorageUserScope(account.username);
    return {
      username: account.username,
      displayName: account.displayName,
      role: account.role,
      provider: account.provider ?? 'local',
      uid: account.uid,
      email: account.email,
      photoURL: account.photoURL,
      loginAt: parsed.loginAt,
    };
  } catch {
    logoutUser();
    return null;
  }
}

export function logoutUser(): void {
  sessionStorage.removeItem(SESSION_STORAGE_KEY);
  localStorage.removeItem(LOCAL_STORAGE_KEY);
  setStorageUserScope(null);
  signOutCloud().catch(() => {});
}
