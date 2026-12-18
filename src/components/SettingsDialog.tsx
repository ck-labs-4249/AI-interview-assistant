import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  X,
  KeyRound,
  Eye,
  EyeOff,
  PlugZap,
  Loader2,
  CheckCircle2,
  AlertTriangle,
  Trash2,
  Download,
  Cpu,
  ShieldCheck,
  Server,
} from 'lucide-react';
import {
  api,
  ApiError,
  getAdminToken,
  setAdminToken,
  type LLMSettingsPublic,
  type ProbeResult,
} from '../api/client.ts';

interface SettingsDialogProps {
  open: boolean;
  onClose: () => void;
  onSaved: (settings: LLMSettingsPublic) => void;
}

interface FormState {
  presetId: string;
  baseUrl: string;
  model: string;
  apiKey: string;
}

const EMPTY_FORM: FormState = { presetId: 'deepseek', baseUrl: '', model: '', apiKey: '' };

export function SettingsDialog({ open, onClose, onSaved }: SettingsDialogProps) {
  const [settings, setSettings] = useState<LLMSettingsPublic | null>(null);
  const [form, setForm] = useState<FormState>(EMPTY_FORM);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [showKey, setShowKey] = useState(false);
  const [testResult, setTestResult] = useState<ProbeResult | null>(null);
  const [models, setModels] = useState<string[]>([]);
  const [loadingModels, setLoadingModels] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [adminRequired, setAdminRequired] = useState(false);
  const [adminInput, setAdminInput] = useState(() => getAdminToken());

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    setAdminRequired(false);
    try {
      const data = await api.getSettings();
      setSettings(data);
      const matchedPreset = data.presets.find((p) => p.baseUrl === data.baseUrl);
      setForm({
        presetId: matchedPreset?.id ?? 'custom',
        baseUrl: data.baseUrl,
        model: data.model,
        apiKey: '',
      });
    } catch (err) {
      if (err instanceof ApiError && (err.status === 401 || err.status === 403)) {
        setAdminRequired(true);
      }
      setError((err as Error).message);
    } finally {
      setLoading(false);
    }
  }, []);

  const handleUnlockAdmin = () => {
    setAdminToken(adminInput);
    void load();
  };

  useEffect(() => {
    if (open) {
      setTestResult(null);
      setNotice(null);
      setModels([]);
      void load();
    }
  }, [open, load]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  const activePreset = useMemo(
    () => settings?.presets.find((p) => p.id === form.presetId) ?? null,
    [settings, form.presetId]
  );

  const applyPreset = (presetId: string) => {
    const preset = settings?.presets.find((p) => p.id === presetId);
    if (!preset) return;
    setForm((prev) => ({
      ...prev,
      presetId,
      baseUrl: preset.baseUrl || prev.baseUrl,
      model: preset.defaultModel || prev.model,
    }));
    setTestResult(null);
    setModels([]);
  };

  const draft = {
    apiKey: form.apiKey.trim(),
    baseUrl: form.baseUrl.trim(),
    model: form.model.trim(),
  };

  const handleTest = async () => {
    setTesting(true);
    setTestResult(null);
    setError(null);
    try {
      const result = await api.testSettings(draft);
      setTestResult(result);
    } catch (err) {
      setTestResult({ ok: false, latencyMs: 0, message: (err as Error).message });
    } finally {
      setTesting(false);
    }
  };

  const handleListModels = async () => {
    setLoadingModels(true);
    setError(null);
    try {
      const res = await api.listModels(draft);
      setModels(res.models);
      if (res.models.length === 0) {
        setNotice('该服务商没有返回模型列表，手动填写模型名即可。');
      }
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setLoadingModels(false);
    }
  };

  const handleSave = async () => {
    setSaving(true);
    setError(null);
    setNotice(null);
    try {
      const saved = await api.saveSettings(draft);
      setSettings(saved);
      onSaved(saved);
      setNotice(
        saved.mode === 'llm'
          ? `已启用 LLM：${saved.model}`
          : '已保存，但当前仍是离线规则引擎'
      );
      setTestResult(null);
      setForm((prev) => ({ ...prev, apiKey: '' }));
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setSaving(false);
    }
  };

  const handleClear = async () => {
    setSaving(true);
    setError(null);
    try {
      const cleared = await api.clearSettings();
      setSettings(cleared);
      onSaved(cleared);
      setForm((prev) => ({ ...prev, apiKey: '' }));
      setTestResult(null);
      setNotice('已清除本地保存的 Key，切换回离线规则引擎');
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setSaving(false);
    }
  };

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-slate-900/50 p-3 backdrop-blur-sm sm:p-6"
      role="dialog"
      aria-modal="true"
      aria-label="大模型 API Key 配置"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="my-4 w-full max-w-2xl rounded-2xl bg-white shadow-2xl ring-1 ring-slate-200">
        {/* Header */}
        <div className="flex items-start justify-between gap-3 border-b border-slate-200 px-5 py-4 sm:px-6">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-indigo-600 text-white">
              <KeyRound className="h-5 w-5" />
            </div>
            <div>
              <h2 className="text-base font-bold text-slate-900">大模型 API Key 配置</h2>
              <p className="text-xs text-slate-500">
                配了就用真模型评分；不配也能用离线规则引擎跑完整场面试
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-slate-400 transition hover:bg-slate-100 hover:text-slate-600"
            aria-label="关闭"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="space-y-5 px-5 py-5 sm:px-6">
          {/* 当前状态 */}
          <div
            className={`rounded-xl p-3.5 ring-1 ${
              settings?.mode === 'llm'
                ? 'bg-emerald-50/70 ring-emerald-200'
                : 'bg-slate-50 ring-slate-200'
            }`}
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                {settings?.mode === 'llm' ? (
                  <CheckCircle2 className="h-4 w-4 text-emerald-600" />
                ) : (
                  <Cpu className="h-4 w-4 text-slate-500" />
                )}
                <span className="text-sm font-semibold text-slate-900">
                  {loading
                    ? '读取中…'
                    : settings?.mode === 'llm'
                    ? 'LLM 已连接'
                    : '当前离线规则引擎'}
                </span>
                {settings?.mode === 'llm' && (
                  <span className="rounded-full bg-white px-2 py-0.5 text-[11px] font-medium text-emerald-700 ring-1 ring-emerald-200">
                    {settings.model}
                  </span>
                )}
              </div>
              <span className="text-[11px] text-slate-500">
                来源：
                {settings?.source === 'saved'
                  ? '本机已保存配置'
                  : settings?.source === 'env'
                  ? '.env 环境变量'
                  : '未配置'}
              </span>
            </div>
            {settings?.mode === 'llm' && settings.baseUrl && (
              <div className="mt-1.5 flex items-center gap-1.5 text-[11px] text-slate-500">
                <Server className="h-3.5 w-3.5" />
                {settings.baseUrl}
              </div>
            )}
            {settings?.hasKey && (
              <div className="mt-1.5 text-[11px] text-slate-500">
                已保存 Key：<span className="font-mono">{settings.maskedKey}</span>
                （输入框留空表示不修改）
              </div>
            )}
          </div>

          {/* 服务商预设 */}
          <div>
            <div className="mb-2 text-xs font-semibold text-slate-700">1. 选择服务商</div>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
              {settings?.presets.map((preset) => {
                const selected = preset.id === form.presetId;
                return (
                  <button
                    key={preset.id}
                    type="button"
                    onClick={() => applyPreset(preset.id)}
                    title={preset.hint}
                    className={`rounded-xl border px-2.5 py-2 text-left text-xs transition ${
                      selected
                        ? 'border-indigo-600 bg-indigo-50 text-indigo-700 ring-1 ring-indigo-300'
                        : 'border-slate-200 bg-white text-slate-700 hover:border-slate-300 hover:bg-slate-50'
                    }`}
                  >
                    <div className="font-semibold leading-snug">{preset.label}</div>
                    <div className="mt-0.5 truncate text-[10px] text-slate-500">
                      {preset.defaultModel || '自定义'}
                    </div>
                  </button>
                );
              })}
            </div>
            {activePreset?.hint && (
              <p className="mt-1.5 text-[11px] text-slate-500">{activePreset.hint}</p>
            )}
          </div>

          {/* 表单 */}
          <div className="space-y-3">
            <div className="text-xs font-semibold text-slate-700">2. 填写连接信息</div>

            <label className="block">
              <span className="text-[11px] font-medium text-slate-600">接口地址（Base URL）</span>
              <input
                type="text"
                value={form.baseUrl}
                onChange={(e) => setForm((f) => ({ ...f, baseUrl: e.target.value }))}
                placeholder="https://api.deepseek.com/v1"
                spellCheck={false}
                className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 font-mono text-xs text-slate-900 outline-none transition focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/20"
              />
            </label>

            <label className="block">
              <span className="text-[11px] font-medium text-slate-600">模型名称</span>
              <div className="mt-1 flex gap-2">
                <input
                  type="text"
                  list="llm-model-options"
                  value={form.model}
                  onChange={(e) => setForm((f) => ({ ...f, model: e.target.value }))}
                  placeholder="deepseek-chat"
                  spellCheck={false}
                  className="w-full rounded-xl border border-slate-300 px-3 py-2 font-mono text-xs text-slate-900 outline-none transition focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/20"
                />
                <datalist id="llm-model-options">
                  {models.map((m) => (
                    <option key={m} value={m} />
                  ))}
                </datalist>
                <button
                  type="button"
                  onClick={() => void handleListModels()}
                  disabled={loadingModels || !form.baseUrl.trim()}
                  className="inline-flex shrink-0 items-center gap-1 rounded-xl bg-slate-100 px-3 py-2 text-xs font-medium text-slate-700 transition hover:bg-slate-200 disabled:bg-slate-50 disabled:text-slate-400"
                >
                  {loadingModels ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Download className="h-3.5 w-3.5" />
                  )}
                  拉取列表
                </button>
              </div>
            </label>

            <label className="block">
              <span className="text-[11px] font-medium text-slate-600">
                API Key
                {activePreset && !activePreset.needsKey && (
                  <span className="ml-1.5 text-slate-400">（该地址免密，可留空）</span>
                )}
              </span>
              <div className="mt-1 flex gap-2">
                <div className="relative w-full">
                  <input
                    type={showKey ? 'text' : 'password'}
                    value={form.apiKey}
                    onChange={(e) => setForm((f) => ({ ...f, apiKey: e.target.value }))}
                    placeholder={
                      settings?.hasKey ? '留空 = 沿用已保存的 Key' : 'sk-...'
                    }
                    autoComplete="off"
                    spellCheck={false}
                    className="w-full rounded-xl border border-slate-300 px-3 py-2 pr-9 font-mono text-xs text-slate-900 outline-none transition focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/20"
                  />
                  <button
                    type="button"
                    onClick={() => setShowKey((v) => !v)}
                    className="absolute right-1.5 top-1/2 -translate-y-1/2 rounded-lg p-1.5 text-slate-400 transition hover:bg-slate-100 hover:text-slate-600"
                    aria-label={showKey ? '隐藏 Key' : '显示 Key'}
                  >
                    {showKey ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
                  </button>
                </div>
              </div>
            </label>
          </div>

          {/* 测试结果 */}
          {testResult && (
            <div
              className={`flex items-start gap-2 rounded-xl p-3 text-xs ring-1 ${
                testResult.ok
                  ? 'bg-emerald-50 text-emerald-800 ring-emerald-200'
                  : 'bg-rose-50 text-rose-700 ring-rose-200'
              }`}
            >
              {testResult.ok ? (
                <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />
              ) : (
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
              )}
              <div>
                <div className="font-semibold">
                  {testResult.message}
                  {testResult.ok && testResult.latencyMs > 0 && (
                    <span className="ml-1.5 font-normal opacity-80">
                      （{testResult.latencyMs} ms）
                    </span>
                  )}
                </div>
                {testResult.sample && (
                  <div className="mt-1 text-[11px] opacity-80">模型回复：{testResult.sample}</div>
                )}
              </div>
            </div>
          )}

          {error && (
            <div className="rounded-xl bg-rose-50 px-3 py-2 text-xs text-rose-700 ring-1 ring-rose-200">
              {error}
            </div>
          )}
          {adminRequired && (
            <div className="space-y-2 rounded-xl border border-amber-200 bg-amber-50/70 p-3">
              <div className="text-xs font-semibold text-amber-900">
                公网配置入口已锁定，请输入管理员口令（ADMIN_TOKEN）解锁
              </div>
              <div className="flex gap-2">
                <input
                  type="password"
                  value={adminInput}
                  onChange={(e) => setAdminInput(e.target.value)}
                  placeholder="输入服务器配置的 ADMIN_TOKEN"
                  className="flex-1 rounded-lg border border-amber-300 bg-white px-3 py-1.5 font-mono text-xs text-slate-900 outline-none focus:border-indigo-500"
                />
                <button
                  type="button"
                  onClick={handleUnlockAdmin}
                  className="rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-semibold text-white hover:bg-slate-800"
                >
                  解锁
                </button>
              </div>
            </div>
          )}
          {notice && (
            <div className="rounded-xl bg-slate-50 px-3 py-2 text-xs text-slate-600 ring-1 ring-slate-200">
              {notice}
            </div>
          )}

          {/* 安全说明 */}
          <div className="flex items-start gap-2 rounded-xl bg-slate-50 p-3 text-[11px] leading-relaxed text-slate-500 ring-1 ring-slate-200">
            <ShieldCheck className="mt-0.5 h-3.5 w-3.5 shrink-0 text-slate-400" />
            <span>
              Key 只保存在本机 <span className="font-mono">data/llm-settings.json</span>
              （已在 .gitignore 中），接口只返回掩码，不会回传浏览器、不会写进任何日志。
              建议单独申请一个限额 Key 用于测试，内测结束后点“清除 Key”即可。
            </span>
          </div>
        </div>

        {/* Footer */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-200 px-5 py-3.5 sm:px-6">
          <button
            type="button"
            onClick={() => void handleClear()}
            disabled={saving || (!settings?.hasKey && settings?.source !== 'saved')}
            className="inline-flex items-center gap-1.5 rounded-xl px-3 py-2 text-xs font-medium text-rose-600 transition hover:bg-rose-50 disabled:text-slate-300 disabled:hover:bg-transparent"
          >
            <Trash2 className="h-3.5 w-3.5" />
            清除 Key
          </button>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => void handleTest()}
              disabled={testing || !form.baseUrl.trim() || !form.model.trim()}
              className="inline-flex items-center gap-1.5 rounded-xl bg-slate-100 px-3.5 py-2 text-xs font-semibold text-slate-700 transition hover:bg-slate-200 disabled:bg-slate-50 disabled:text-slate-400"
            >
              {testing ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <PlugZap className="h-3.5 w-3.5" />
              )}
              测试连接
            </button>
            <button
              type="button"
              onClick={() => void handleSave()}
              disabled={saving || !form.baseUrl.trim() || !form.model.trim()}
              className="inline-flex items-center gap-1.5 rounded-xl bg-indigo-600 px-4 py-2 text-xs font-semibold text-white transition hover:bg-indigo-700 disabled:bg-slate-300"
            >
              {saving ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null}
              保存并启用
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
