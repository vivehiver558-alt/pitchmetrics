import React, { useState, useEffect } from 'react';
import { X, User, Check, UserPlus, AlertCircle, Trash2, Cloud } from 'lucide-react';
import { PitcherProfile } from '../types/biomech';
import { normalizeTeamCode, verifyTeamCode } from '../services/cloudTeamService';
import { firebaseAuth } from '../services/firebaseClient';

interface PitcherProfileModalProps {
  isOpen: boolean;
  onClose: () => void;
  profile: PitcherProfile;
  onSave: (updated: PitcherProfile) => void;
  onDeletePitcher?: (name: string) => Promise<void> | void;
  pitchersList: PitcherProfile[];
  onSelectExistingPitcher: (name: string) => void;
  cloudSyncMode?: 'full' | 'summary';
  onChangeCloudSyncMode?: (mode: 'full' | 'summary') => void;
}

export const PitcherProfileModal: React.FC<PitcherProfileModalProps> = ({
  isOpen,
  onClose,
  profile,
  onSave,
  onDeletePitcher,
  pitchersList,
  onSelectExistingPitcher,
  cloudSyncMode = 'full',
  onChangeCloudSyncMode,
}) => {
  const [formData, setFormData] = useState<PitcherProfile>(profile);
  const [isCreatingNew, setIsCreatingNew] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [teamCheckMsg, setTeamCheckMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [formError, setFormError] = useState<string | null>(null);

  useEffect(() => {
    setFormData(profile);
    setConfirmDelete(false);
    setTeamCheckMsg(null);
    setFormError(null);
  }, [profile, isOpen]);

  if (!isOpen) return null;

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!formData.name.trim()) {
      setFormError('請填寫投手姓名 / 編號');
      return;
    }
    if (!formData.height_cm || formData.height_cm <= 0) {
      setFormError('請填寫有效的投手身高 (cm)');
      return;
    }
    if (!formData.weight_kg || formData.weight_kg <= 0) {
      setFormError('請填寫有效的投手體重 (kg)');
      return;
    }
    setFormError(null);

    // 計算 GIRD trials 平均值（若有輸入）
    const throwTrials = formData.ir_trials_throw?.filter((n) => !isNaN(n) && n > 0) || [];
    const otherTrials = formData.ir_trials_other?.filter((n) => !isNaN(n) && n > 0) || [];

    const irThrow =
      throwTrials.length > 0
        ? throwTrials.reduce((a, b) => a + b, 0) / throwTrials.length
        : formData.ir_rom_throw_deg;

    const irOther =
      otherTrials.length > 0
        ? otherTrials.reduce((a, b) => a + b, 0) / otherTrials.length
        : formData.ir_rom_other_deg;

    const cleanTeamCode = normalizeTeamCode(formData.team_code);
    const updated: PitcherProfile = {
      ...formData,
      name: formData.name.trim(),
      team_code: cleanTeamCode || undefined,
      ir_rom_throw_deg: irThrow,
      ir_rom_other_deg: irOther,
      updated_at: new Date().toISOString(),
    };

    onSave(updated);
    onClose();
  };

  // GIRD 計算
  const hasManualRom =
    formData.ir_rom_throw_deg !== undefined &&
    formData.ir_rom_other_deg !== undefined &&
    Number.isFinite(formData.ir_rom_throw_deg) &&
    Number.isFinite(formData.ir_rom_other_deg);
  const throwRom = formData.ir_rom_throw_deg;
  const otherRom = formData.ir_rom_other_deg;
  const girdDeficit = hasManualRom ? otherRom! - throwRom! : null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-sm">
      <div className="bg-[#0b101d] border border-slate-800 rounded-xl w-full max-w-2xl max-h-[90vh] flex flex-col shadow-2xl overflow-hidden animate-in fade-in zoom-in-95 duration-150">
        {/* 標題欄 */}
        <div className="flex items-center justify-between px-6 py-4 border-b border-slate-800">
          <div className="flex items-center gap-2.5">
            <User className="w-5 h-5 text-cyan-400" />
            <h2 className="text-base font-bold text-white tracking-wide">
              投手人體測量與關節活動度 (BSP &amp; ROM)
            </h2>
          </div>
          <button
            onClick={onClose}
            className="p-1 rounded text-slate-400 hover:text-white hover:bg-slate-800 transition-colors"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* 內容表單 */}
        <form onSubmit={handleSubmit} className="flex-1 overflow-y-auto p-6 flex flex-col gap-5 text-xs text-slate-300">
          {formError && (
            <div className="flex items-center gap-2 bg-rose-500/10 border border-rose-500/30 p-3 rounded text-rose-300 text-xs">
              <AlertCircle className="w-4 h-4 shrink-0" />
              <span>{formError}</span>
            </div>
          )}

          {/* 切換/選擇已有投手 */}
          <div className="flex flex-wrap items-center justify-between gap-3 bg-[#111726] p-3 rounded-lg border border-slate-800">
            <div className="flex items-center gap-2">
              <span className="text-slate-400">現有投手檔案:</span>
              <select
                value={isCreatingNew ? '__new__' : (formData.name || '__new__')}
                onChange={(e) => {
                  if (e.target.value === '__new__') {
                    setIsCreatingNew(true);
                    setFormData({
                      name: '',
                      handedness: 'R',
                      height_cm: undefined,
                      weight_kg: undefined,
                      age: undefined,
                    });
                  } else {
                    setIsCreatingNew(false);
                    onSelectExistingPitcher(e.target.value);
                  }
                }}
                className="bg-[#070a12] border border-slate-700 rounded px-2.5 py-1 text-white text-xs font-mono focus:border-cyan-500 focus:outline-none"
              >
                {pitchersList.map((p) => (
                  <option key={p.name} value={p.name}>
                    {p.name} ({p.handedness === 'R' ? '右投' : '左投'}
                    {p.height_cm ? `, ${p.height_cm}cm` : ''})
                  </option>
                ))}
                <option value="__new__">+ 建立新投手檔案…</option>
              </select>
            </div>

            <button
              type="button"
              onClick={() => {
                setIsCreatingNew(true);
                setFormData({
                  name: '',
                  handedness: 'R',
                  height_cm: undefined,
                  weight_kg: undefined,
                  age: undefined,
                });
              }}
              className="px-2.5 py-1 rounded bg-slate-800 hover:bg-slate-700 text-slate-200 flex items-center gap-1.5 transition-colors"
            >
              <UserPlus className="w-3.5 h-3.5 text-cyan-400" />
              <span>新增選手</span>
            </button>
          </div>

          {/* 基本生理參數 */}
          <div className="flex flex-col gap-3">
            <h3 className="font-bold text-white text-xs uppercase tracking-wider flex items-center gap-1.5 border-b border-slate-800 pb-1.5">
              <span>基本生理參數</span>
            </h3>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              <div>
                <label className="block text-slate-400 mb-1">姓名 / 編號 (必填)</label>
                <input
                  type="text"
                  required
                  value={formData.name}
                  onChange={(e) => setFormData({ ...formData, name: e.target.value })}
                  className="w-full bg-[#111726] border border-slate-700 rounded px-3 py-1.5 text-white focus:border-cyan-500 focus:outline-none font-mono"
                  placeholder="必填"
                />
              </div>

              <div>
                <label className="block text-slate-400 mb-1">慣用投球手 (必填)</label>
                <div className="flex rounded border border-slate-700 overflow-hidden">
                  <button
                    type="button"
                    onClick={() => setFormData({ ...formData, handedness: 'R' })}
                    className={`flex-1 py-1.5 font-bold transition-colors ${
                      formData.handedness === 'R'
                        ? 'bg-cyan-600 text-white'
                        : 'bg-[#111726] text-slate-400 hover:text-white'
                    }`}
                  >
                    右投 (R)
                  </button>
                  <button
                    type="button"
                    onClick={() => setFormData({ ...formData, handedness: 'L' })}
                    className={`flex-1 py-1.5 font-bold transition-colors ${
                      formData.handedness === 'L'
                        ? 'bg-cyan-600 text-white'
                        : 'bg-[#111726] text-slate-400 hover:text-white'
                    }`}
                  >
                    左投 (L)
                  </button>
                </div>
              </div>

              <div>
                <label className="block text-slate-400 mb-1">年齡 (歲，選填)</label>
                <input
                  type="number"
                  min="10"
                  max="60"
                  placeholder="選填"
                  value={formData.age ?? ''}
                  onChange={(e) =>
                    setFormData({
                      ...formData,
                      age: e.target.value === '' ? undefined : parseInt(e.target.value, 10),
                    })
                  }
                  className="w-full bg-[#111726] border border-slate-700 rounded px-3 py-1.5 text-white focus:border-cyan-500 focus:outline-none font-mono"
                />
              </div>

              <div>
                <label className="block text-slate-400 mb-1">身高 (cm) (必填)</label>
                <input
                  type="number"
                  step="0.5"
                  min="120"
                  max="220"
                  required
                  placeholder="必填"
                  value={formData.height_cm ?? ''}
                  onChange={(e) =>
                    setFormData({
                      ...formData,
                      height_cm: e.target.value === '' ? undefined : parseFloat(e.target.value),
                    })
                  }
                  className="w-full bg-[#111726] border border-slate-700 rounded px-3 py-1.5 text-white focus:border-cyan-500 focus:outline-none font-mono"
                />
              </div>

              <div>
                <label className="block text-slate-400 mb-1">體重 (kg) (必填)</label>
                <input
                  type="number"
                  step="0.5"
                  min="30"
                  max="150"
                  required
                  placeholder="必填"
                  value={formData.weight_kg ?? ''}
                  onChange={(e) =>
                    setFormData({
                      ...formData,
                      weight_kg: e.target.value === '' ? undefined : parseFloat(e.target.value),
                    })
                  }
                  className="w-full bg-[#111726] border border-slate-700 rounded px-3 py-1.5 text-white focus:border-cyan-500 focus:outline-none font-mono"
                />
              </div>

              <div>
                <label className="block text-slate-400 mb-1">上臂長度 (cm，選填)</label>
                <input
                  type="number"
                  step="0.5"
                  value={formData.upper_arm_cm || ''}
                  onChange={(e) =>
                    setFormData({
                      ...formData,
                      upper_arm_cm: e.target.value ? parseFloat(e.target.value) : undefined,
                    })
                  }
                  placeholder="選填"
                  className="w-full bg-[#111726] border border-slate-700 rounded px-3 py-1.5 text-white focus:border-cyan-500 focus:outline-none font-mono"
                />
              </div>
            </div>

            {/* 球隊代碼 */}
            <div className="bg-[#0d1526] border border-cyan-900/40 rounded-lg p-3 flex flex-col gap-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <label className="font-bold text-cyan-300 flex items-center gap-1.5">
                  <Cloud className="w-3.5 h-3.5" />
                  <span>球隊代碼 (選填)</span>
                </label>
                {teamCheckMsg && (
                  <span className={`text-[11px] font-medium ${teamCheckMsg.ok ? 'text-emerald-400' : 'text-amber-300'}`}>
                    {teamCheckMsg.text}
                  </span>
                )}
              </div>
              <div className="flex items-center gap-2">
                <input
                  type="text"
                  maxLength={6}
                  value={formData.team_code || ''}
                  onChange={(e) => {
                    setTeamCheckMsg(null);
                    setFormData({
                      ...formData,
                      team_code: normalizeTeamCode(e.target.value),
                    });
                  }}
                  placeholder="選填"
                  className="flex-1 bg-[#070a12] border border-slate-700 rounded px-3 py-1.5 text-white font-mono tracking-widest uppercase focus:border-cyan-500 focus:outline-none"
                />
                <button
                  type="button"
                  onClick={async () => {
                    const code = normalizeTeamCode(formData.team_code);
                    if (code.length !== 6) {
                      setTeamCheckMsg({ ok: false, text: '請輸入完整英數字邀請碼' });
                      return;
                    }
                    if (!firebaseAuth.currentUser) {
                      setTeamCheckMsg({ ok: false, text: '代碼已先記憶於本機；請於主畫面連結 Google 帳號以驗證並同步' });
                      return;
                    }
                    try {
                      const team = await verifyTeamCode(code);
                      if (team) {
                        setTeamCheckMsg({ ok: true, text: `已驗證球隊：${team.team_name}` });
                      } else {
                        setTeamCheckMsg({ ok: false, text: `查無球隊「${code}」` });
                      }
                    } catch (err: any) {
                      setTeamCheckMsg({ ok: false, text: err?.message || '驗證失敗' });
                    }
                  }}
                  className="px-3 py-1.5 rounded bg-slate-800 hover:bg-slate-700 text-cyan-300 border border-slate-700 text-[11px] font-medium whitespace-nowrap"
                >
                  驗證代碼
                </button>
              </div>
              {onChangeCloudSyncMode && (
                <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-cyan-950/60">
                  <span className="text-[11px] text-slate-400">
                    雲端同步預設內容：
                  </span>
                  <div className="inline-flex rounded border border-slate-700 bg-[#070a12] overflow-hidden text-[11px]">
                    <button
                      type="button"
                      onClick={() => onChangeCloudSyncMode('full')}
                      className={`px-2.5 py-1 font-medium transition-colors ${
                        cloudSyncMode === 'full'
                          ? 'bg-cyan-600/30 text-cyan-200 border-r border-cyan-500/40'
                          : 'text-slate-400 hover:text-slate-200 border-r border-slate-800'
                      }`}
                    >
                      完整可回推骨架 + 摘要
                    </button>
                    <button
                      type="button"
                      onClick={() => onChangeCloudSyncMode('summary')}
                      className={`px-2.5 py-1 font-medium transition-colors ${
                        cloudSyncMode === 'summary'
                          ? 'bg-amber-600/30 text-amber-200'
                          : 'text-slate-400 hover:text-slate-200'
                      }`}
                    >
                      僅送出數值摘要
                    </button>
                  </div>
                </div>
              )}
            </div>
          </div>

          {/* GIRD 評估 */}
          <div className="flex flex-col gap-3 bg-[#111726] p-4 rounded-lg border border-slate-800">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 pb-2">
              <span className="font-bold text-white uppercase tracking-wider flex items-center gap-1.5">
                <span>GIRD 評估 (選填)</span>
              </span>
              {girdDeficit !== null && (
                <span className="text-[11px] text-slate-400 font-mono">
                  {girdDeficit >= 18 ? (
                    <span className="text-rose-400 font-bold">赤字: {girdDeficit.toFixed(1)}°</span>
                  ) : (
                    <span className="text-emerald-400">赤字: {girdDeficit.toFixed(1)}°</span>
                  )}
                </span>
              )}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-slate-400 mb-1">投球臂肩關節內旋 ROM (°，選填)</label>
                <input
                  type="number"
                  min="0"
                  max="120"
                  placeholder="選填"
                  value={formData.ir_rom_throw_deg ?? ''}
                  onChange={(e) =>
                    setFormData({
                      ...formData,
                      ir_rom_throw_deg: e.target.value === '' ? undefined : parseFloat(e.target.value),
                    })
                  }
                  className="w-full bg-[#070a12] border border-slate-700 rounded px-3 py-1.5 text-white focus:border-cyan-500 focus:outline-none font-mono"
                />
              </div>

              <div>
                <label className="block text-slate-400 mb-1">非投球臂肩關節內旋 ROM (°，選填)</label>
                <input
                  type="number"
                  min="0"
                  max="120"
                  placeholder="選填"
                  value={formData.ir_rom_other_deg ?? ''}
                  onChange={(e) =>
                    setFormData({
                      ...formData,
                      ir_rom_other_deg: e.target.value === '' ? undefined : parseFloat(e.target.value),
                    })
                  }
                  className="w-full bg-[#070a12] border border-slate-700 rounded px-3 py-1.5 text-white focus:border-cyan-500 focus:outline-none font-mono"
                />
              </div>
            </div>
          </div>

          {/* 備註 */}
          <div>
            <label className="block text-slate-400 mb-1">選手備註 / 傷病歷史 (選填)</label>
            <textarea
              rows={2}
              value={formData.notes || ''}
              onChange={(e) => setFormData({ ...formData, notes: e.target.value })}
              placeholder="選填"
              className="w-full bg-[#111726] border border-slate-700 rounded px-3 py-2 text-white focus:border-cyan-500 focus:outline-none font-sans"
            />
          </div>

          {/* 底部按鈕 */}
          <div className="flex flex-wrap items-center justify-between gap-3 pt-3 border-t border-slate-800">
            <div>
              {onDeletePitcher && !isCreatingNew && formData.name && pitchersList.some((p) => p.name === formData.name) && (
                confirmDelete ? (
                  <div className="flex items-center gap-2 bg-rose-950/60 border border-rose-700/50 rounded px-2.5 py-1.5 text-[11px]">
                    <span className="text-rose-300 font-medium">刪除選手與其投球紀錄？</span>
                    <button
                      type="button"
                      onClick={async () => {
                        await onDeletePitcher(formData.name);
                        setConfirmDelete(false);
                        onClose();
                      }}
                      className="px-2 py-0.5 rounded bg-rose-600 hover:bg-rose-500 text-white font-bold"
                    >
                      確認刪除
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmDelete(false)}
                      className="px-2 py-0.5 rounded bg-slate-800 hover:bg-slate-700 text-slate-300"
                    >
                      取消
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={() => setConfirmDelete(true)}
                    className="px-3 py-1.5 rounded bg-rose-500/10 hover:bg-rose-500/20 text-rose-400 border border-rose-500/30 font-medium flex items-center gap-1.5 transition-colors"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    <span>刪除重複/無效選手</span>
                  </button>
                )
              )}
            </div>

            <div className="flex items-center gap-3 ml-auto">
              <button
                type="button"
                onClick={onClose}
                className="px-4 py-2 rounded bg-slate-800 hover:bg-slate-700 text-slate-300 font-medium transition-colors"
              >
                取消
              </button>
              <button
                type="submit"
                className="px-5 py-2 rounded bg-cyan-600 hover:bg-cyan-500 text-white font-bold flex items-center gap-2 transition-colors shadow-lg shadow-cyan-900/30"
              >
                <Check className="w-4 h-4" />
                <span>儲存投手參數</span>
              </button>
            </div>
          </div>
        </form>
      </div>
    </div>
  );
};
