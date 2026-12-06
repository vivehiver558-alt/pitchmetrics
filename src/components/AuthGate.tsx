import React, { useState, useEffect } from 'react';
import {
  Activity,
  Lock,
  User,
  Eye,
  EyeOff,
  ShieldCheck,
  AlertCircle,
  KeyRound,
  UserPlus,
  LogIn,
  Loader2,
  Cloud,
} from 'lucide-react';
import {
  AuthSession,
  UserRole,
  hasAnyRegisteredUser,
  loginUser,
  registerUser,
  loginOrRegisterWithGoogle,
} from '../services/authService';

interface AuthGateProps {
  onAuthenticated: (session: AuthSession) => void;
}

const GoogleLogoIcon: React.FC<{ className?: string }> = ({ className = 'w-4 h-4' }) => (
  <svg className={className} viewBox="0 0 24 24" aria-hidden="true">
    <path
      fill="#4285F4"
      d="M23.745 12.27c0-.7-.06-1.4-.19-2.07H12v4.51h6.6c-.29 1.52-1.14 2.82-2.4 3.68v3.05h3.88c2.27-2.09 3.665-5.17 3.665-9.17Z"
    />
    <path
      fill="#34A853"
      d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.88-3.05c-1.08.72-2.45 1.16-4.05 1.16-3.12 0-5.77-2.11-6.72-4.96H1.29v3.14C3.26 21.3 7.31 24 12 24Z"
    />
    <path
      fill="#FBBC05"
      d="M5.28 14.24c-.24-.72-.38-1.49-.38-2.24s.14-1.52.38-2.24V6.62H1.29C.47 8.24 0 10.06 0 12s.47 3.76 1.29 5.38l3.99-3.14Z"
    />
    <path
      fill="#EA4335"
      d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.31 0 3.26 2.7 1.29 6.62l3.99 3.14c.95-2.85 3.6-4.96 6.72-4.96Z"
    />
  </svg>
);

export const AuthGate: React.FC<AuthGateProps> = ({ onAuthenticated }) => {
  const [mode, setMode] = useState<'login' | 'register'>('login');
  const [hasUsers, setHasUsers] = useState<boolean>(true);
  const [username, setUsername] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [role, setRole] = useState<UserRole>('coach');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [remember, setRemember] = useState(true);

  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isGoogleLoading, setIsGoogleLoading] = useState(false);
  const [failedAttempts, setFailedAttempts] = useState(0);
  const [lockUntilMs, setLockUntilMs] = useState<number>(0);

  useEffect(() => {
    hasAnyRegisteredUser()
      .then((exists) => {
        setHasUsers(exists);
        if (!exists) {
          setMode('register');
        }
      })
      .catch(() => {});
  }, []);

  const getPasswordStrength = (pwd: string) => {
    if (!pwd) return { score: 0, label: '', color: 'bg-slate-800' };
    let score = 0;
    if (pwd.length >= 6) score++;
    if (pwd.length >= 10) score++;
    if (/[A-Z]/.test(pwd) && /[a-z]/.test(pwd)) score++;
    if (/[0-9]/.test(pwd) && /[^A-Za-z0-9]/.test(pwd)) score++;

    if (score <= 1) return { score: 1, label: '弱 (建議至少 8 碼並混用英數)', color: 'bg-rose-500' };
    if (score === 2) return { score: 2, label: '中等', color: 'bg-amber-400' };
    if (score === 3) return { score: 3, label: '良好', color: 'bg-cyan-400' };
    return { score: 4, label: '高強度保護', color: 'bg-emerald-400' };
  };

  const pwdStrength = getPasswordStrength(password);

  const handleGoogleAuth = async () => {
    setErrorMsg(null);
    setIsGoogleLoading(true);
    try {
      const { session } = await loginOrRegisterWithGoogle({
        role: mode === 'register' ? role : undefined,
        remember,
      });
      onAuthenticated(session);
    } catch (err: any) {
      setErrorMsg(err?.message || 'Google 第三方登入失敗，請稍後再試');
    } finally {
      setIsGoogleLoading(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);

    if (mode === 'login' && lockUntilMs > Date.now()) {
      const waitSec = Math.ceil((lockUntilMs - Date.now()) / 1000);
      setErrorMsg(`連續驗證失敗次數過多，請於 ${waitSec} 秒後再試`);
      return;
    }

    setIsSubmitting(true);
    try {
      if (mode === 'register') {
        if (password !== confirmPassword) {
          throw new Error('兩次輸入的密碼不一致');
        }
        const session = await registerUser({
          username,
          displayName,
          role,
          password,
          remember,
        });
        onAuthenticated(session);
      } else {
        const session = await loginUser(username, password, remember);
        setFailedAttempts(0);
        onAuthenticated(session);
      }
    } catch (err: any) {
      if (mode === 'login') {
        const nextFails = failedAttempts + 1;
        setFailedAttempts(nextFails);
        if (nextFails >= 5) {
          setLockUntilMs(Date.now() + 10000);
          setFailedAttempts(0);
          setErrorMsg('密碼連續錯誤達 5 次，系統暫時鎖定 10 秒以保障選手資料安全');
          return;
        }
      }
      setErrorMsg(err?.message || '驗證失敗，請檢查輸入資料');
    } finally {
      setIsSubmitting(false);
    }
  };

  const isBusy = isSubmitting || isGoogleLoading;

  return (
    <div className="min-h-screen bg-[#070a12] text-slate-100 flex flex-col justify-center items-center p-4 selection:bg-cyan-500/30 relative overflow-hidden">
      {/* 背景裝飾格線 */}
      <div
        className="absolute inset-0 pointer-events-none opacity-25"
        style={{
          backgroundImage:
            'linear-gradient(to right, #1e293b 1px, transparent 1px), linear-gradient(to bottom, #1e293b 1px, transparent 1px)',
          backgroundSize: '48px 48px',
        }}
      />

      <div className="w-full max-w-md relative z-10 flex flex-col gap-5">
        {/* 系統識別標誌 */}
        <div className="flex flex-col items-center text-center gap-2">
          <div className="w-12 h-12 rounded-xl bg-cyan-500/10 border border-cyan-500/40 flex items-center justify-center text-cyan-400 shadow-lg shadow-cyan-950/50">
            <Activity className="w-6 h-6" />
          </div>
          <div>
            <div className="text-xl font-bold tracking-tight text-white flex items-center justify-center gap-2">
              <span>PITCHMETRICS</span>
              <span className="text-xs font-mono text-cyan-400 font-semibold uppercase tracking-wider">
                BIOMECHANICS
              </span>
            </div>
            <p className="text-xs text-slate-400 mt-1">
              棒球投手單鏡頭生物力學與受傷風險評估系統
            </p>
          </div>
        </div>

        {/* 登入 / 註冊卡片 */}
        <div className="bg-[#0b101d] border border-slate-800 rounded-xl shadow-2xl overflow-hidden">
          {/* 頂部安全聲明條 */}
          <div className="bg-[#0e1526] border-b border-slate-800 px-5 py-3 flex items-center justify-between text-[11px]">
            <div className="flex items-center gap-2 text-emerald-400 font-medium">
              <ShieldCheck className="w-4 h-4 shrink-0" />
              <span>選手影像與生理力學資料保護鎖</span>
            </div>
            <span className="font-mono text-slate-400">Google OAuth · SHA256</span>
          </div>

          {/* 切換頁籤 */}
          <div className="grid grid-cols-2 border-b border-slate-800 bg-[#090d16]">
            <button
              type="button"
              onClick={() => {
                setMode('login');
                setErrorMsg(null);
              }}
              className={`py-3 text-xs font-bold flex items-center justify-center gap-1.5 transition-colors border-b-2 ${
                mode === 'login'
                  ? 'border-cyan-400 text-white bg-[#0b101d]'
                  : 'border-transparent text-slate-500 hover:text-slate-300'
              }`}
            >
              <LogIn className="w-3.5 h-3.5" />
              <span>使用者登入</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setMode('register');
                setErrorMsg(null);
              }}
              className={`py-3 text-xs font-bold flex items-center justify-center gap-1.5 transition-colors border-b-2 ${
                mode === 'register'
                  ? 'border-cyan-400 text-white bg-[#0b101d]'
                  : 'border-transparent text-slate-500 hover:text-slate-300'
              }`}
            >
              <UserPlus className="w-3.5 h-3.5" />
              <span>建立 / 註冊帳號</span>
            </button>
          </div>

          <div className="p-6 flex flex-col gap-4 text-xs">
            {!hasUsers && mode === 'register' && (
              <div className="bg-cyan-950/30 border border-cyan-800/50 rounded-lg p-3 text-[11px] text-cyan-200 leading-relaxed">
                歡迎初次啟用！建議直接點擊下方 <strong>Google 帳號註冊</strong>，即可一鍵建立安全帳號並同步開通教練雲端球隊功能；亦可自訂本機帳號密碼。
              </div>
            )}

            {errorMsg && (
              <div className="flex items-center gap-2 bg-rose-500/10 border border-rose-500/30 p-3 rounded-lg text-rose-300 text-xs">
                <AlertCircle className="w-4 h-4 shrink-0" />
                <span>{errorMsg}</span>
              </div>
            )}

            {/* 第三方 Google 登入 / 直接註冊窗口 */}
            <div className="bg-[#0f172a]/90 border border-slate-700/80 rounded-xl p-3.5 flex flex-col gap-2.5">
              <div className="flex items-center justify-between text-[11px]">
                <span className="font-bold text-slate-200 flex items-center gap-1.5">
                  <Cloud className="w-3.5 h-3.5 text-cyan-400" />
                  <span>第三方快速登入與註冊</span>
                </span>
                <span className="text-[10px] font-mono text-emerald-400">
                  含雲端球隊同步權限
                </span>
              </div>

              {mode === 'register' && (
                <div className="flex items-center justify-between gap-2 bg-[#070a12] border border-slate-800 rounded-lg px-3 py-1.5">
                  <span className="text-[11px] text-slate-400 shrink-0">註冊使用身分：</span>
                  <select
                    value={role}
                    onChange={(e) => setRole(e.target.value as UserRole)}
                    className="bg-transparent text-cyan-300 font-medium text-[11px] focus:outline-none cursor-pointer"
                  >
                    <option value="coach" className="bg-[#0b101d] text-white">投手教練 (Coach)</option>
                    <option value="trainer" className="bg-[#0b101d] text-white">運動防護員 (Trainer)</option>
                    <option value="athlete" className="bg-[#0b101d] text-white">選手本人 (Athlete)</option>
                  </select>
                </div>
              )}

              <button
                type="button"
                onClick={handleGoogleAuth}
                disabled={isBusy}
                className="w-full py-2.5 px-4 rounded-lg bg-white hover:bg-slate-100 active:bg-slate-200 text-slate-900 font-bold text-xs flex items-center justify-center gap-2.5 transition-colors shadow-md disabled:opacity-60"
              >
                {isGoogleLoading ? (
                  <Loader2 className="w-4 h-4 animate-spin text-slate-700" />
                ) : (
                  <GoogleLogoIcon className="w-4 h-4" />
                )}
                <span>
                  {isGoogleLoading
                    ? '正在開啟 Google 驗證視窗…'
                    : mode === 'register'
                      ? '直接以 Google 帳號註冊並進入'
                      : '使用 Google 帳號一鍵登入'}
                </span>
              </button>
              <p className="text-[10px] text-slate-400 text-center">
                首次使用 Google 登入將自動完成註冊，並可直接使用教練儀表板與球隊代碼同步
              </p>
            </div>

            {/* 分隔線 */}
            <div className="flex items-center gap-3 py-0.5">
              <div className="h-px flex-1 bg-slate-800" />
              <span className="text-[11px] text-slate-500 font-mono">或使用本機加密帳號</span>
              <div className="h-px flex-1 bg-slate-800" />
            </div>

            {/* 本機帳密表單 */}
            <form onSubmit={handleSubmit} className="flex flex-col gap-3.5">
              <div>
                <label className="block text-slate-400 mb-1.5 font-medium">
                  使用者帳號 (Account ID) *
                </label>
                <div className="relative">
                  <User className="w-4 h-4 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    required
                    autoComplete="username"
                    placeholder="例如: coach_wang 或電子郵件"
                    value={username}
                    onChange={(e) => setUsername(e.target.value)}
                    className="w-full bg-[#070a12] border border-slate-700 rounded-lg pl-9 pr-3 py-2 text-white font-mono focus:border-cyan-500 focus:outline-none"
                  />
                </div>
              </div>

              {mode === 'register' && (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-slate-400 mb-1.5 font-medium">
                      姓名 / 單位名稱 *
                    </label>
                    <input
                      type="text"
                      required
                      placeholder="例如: 王教練 / 中華隊"
                      value={displayName}
                      onChange={(e) => setDisplayName(e.target.value)}
                      className="w-full bg-[#070a12] border border-slate-700 rounded-lg px-3 py-2 text-white focus:border-cyan-500 focus:outline-none"
                    />
                  </div>
                  <div>
                    <label className="block text-slate-400 mb-1.5 font-medium">使用身分</label>
                    <select
                      value={role}
                      onChange={(e) => setRole(e.target.value as UserRole)}
                      className="w-full bg-[#070a12] border border-slate-700 rounded-lg px-3 py-2 text-white focus:border-cyan-500 focus:outline-none"
                    >
                      <option value="coach">投手教練 (Coach)</option>
                      <option value="trainer">運動防護員 (Trainer)</option>
                      <option value="athlete">選手本人 (Athlete)</option>
                    </select>
                  </div>
                </div>
              )}

              <div>
                <label className="block text-slate-400 mb-1.5 font-medium">密碼 (Password) *</label>
                <div className="relative">
                  <Lock className="w-4 h-4 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type={showPassword ? 'text' : 'password'}
                    required
                    autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
                    placeholder="至少 6 位字元"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    className="w-full bg-[#070a12] border border-slate-700 rounded-lg pl-9 pr-9 py-2 text-white font-mono focus:border-cyan-500 focus:outline-none"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword((prev) => !prev)}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-500 hover:text-slate-300"
                    title={showPassword ? '隱藏密碼' : '顯示密碼'}
                  >
                    {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>

                {mode === 'register' && password.length > 0 && (
                  <div className="mt-2 flex flex-col gap-1">
                    <div className="grid grid-cols-4 gap-1 h-1">
                      {[1, 2, 3, 4].map((step) => (
                        <div
                          key={step}
                          className={`rounded-sm transition-colors ${
                            pwdStrength.score >= step ? pwdStrength.color : 'bg-slate-800'
                          }`}
                        />
                      ))}
                    </div>
                    <span className="text-[10px] text-slate-400 font-mono">{pwdStrength.label}</span>
                  </div>
                )}
              </div>

              {mode === 'register' && (
                <div>
                  <label className="block text-slate-400 mb-1.5 font-medium">
                    確認密碼 (Confirm Password) *
                  </label>
                  <div className="relative">
                    <KeyRound className="w-4 h-4 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2" />
                    <input
                      type={showPassword ? 'text' : 'password'}
                      required
                      autoComplete="new-password"
                      placeholder="再次輸入相同密碼"
                      value={confirmPassword}
                      onChange={(e) => setConfirmPassword(e.target.value)}
                      className="w-full bg-[#070a12] border border-slate-700 rounded-lg pl-9 pr-3 py-2 text-white font-mono focus:border-cyan-500 focus:outline-none"
                    />
                  </div>
                </div>
              )}

              <label className="flex items-center gap-2 text-[11px] text-slate-400 cursor-pointer select-none pt-0.5">
                <input
                  type="checkbox"
                  checked={remember}
                  onChange={(e) => setRemember(e.target.checked)}
                  className="rounded bg-slate-900 border-slate-700 text-cyan-500 focus:ring-cyan-500"
                />
                <span>在此裝置保持登入（公用訓練室電腦建議不要勾選，關閉分頁即自動上鎖）</span>
              </label>

              <button
                type="submit"
                disabled={isBusy}
                className="mt-1 w-full py-2.5 rounded-lg bg-cyan-500 hover:bg-cyan-400 text-slate-950 font-bold text-xs flex items-center justify-center gap-2 transition-colors shadow-lg shadow-cyan-950/40 disabled:opacity-50"
              >
                {mode === 'login' ? (
                  <>
                    <LogIn className="w-4 h-4" />
                    <span>{isSubmitting ? '驗證中…' : '本機帳號驗證登入'}</span>
                  </>
                ) : (
                  <>
                    <ShieldCheck className="w-4 h-4" />
                    <span>{isSubmitting ? '建立安全金鑰中…' : '建立本機帳號並進入系統'}</span>
                  </>
                )}
              </button>
            </form>
          </div>
        </div>

        <p className="text-center text-[11px] text-slate-500 font-mono">
          支援 Google OAuth 2.0 驗證與本機 100,000 次 PBKDF2-SHA256 隔離儲存，投球原始影片僅留存於您的裝置。
        </p>
      </div>
    </div>
  );
};
