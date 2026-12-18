import { useCallback, useEffect, useState } from 'react';
import { ShieldCheck, History, Compass, Cpu, Settings, KeyRound } from 'lucide-react';
import type {
  FacialMetricsSnapshot,
  InterviewSession,
  PublicQuestion,
  RoleProfile,
  RoleSummary,
  SessionSummary,
  SubmitFeedbackInput,
} from '../shared/types.ts';
import {
  api,
  getOrCreateOwnerToken,
  type HealthResponse,
  type LLMSettingsPublic,
} from './api/client.ts';
import { RoleSelector, type ResumeDraft } from './components/RoleSelector.tsx';
import { InterviewRoom } from './components/InterviewRoom.tsx';
import { ReportView } from './components/ReportView.tsx';
import { ProgressHistory } from './components/ProgressHistory.tsx';
import { SettingsDialog } from './components/SettingsDialog.tsx';

type ViewMode = 'select' | 'interview' | 'report' | 'history';

const CANDIDATE_STORAGE_KEY = 'ai_mock_candidate_name';

export function App() {
  const [view, setView] = useState<ViewMode>('select');
  const [health, setHealth] = useState<HealthResponse | null>(null);
  const [roles, setRoles] = useState<RoleSummary[]>([]);
  const [selectedRoleId, setSelectedRoleId] = useState<string>('');
  const [candidateName, setCandidateName] = useState<string>(() => {
    const stored = window.localStorage.getItem(CANDIDATE_STORAGE_KEY);
    if (stored && stored.trim() && stored !== '信安求职同学') {
      return stored;
    }
    const suffix = getOrCreateOwnerToken().replace(/[^a-zA-Z0-9]/g, '').slice(0, 4).toUpperCase();
    const generated = `信安同学-${suffix || '01'}`;
    window.localStorage.setItem(CANDIDATE_STORAGE_KEY, generated);
    return generated;
  });

  const [activeSession, setActiveSession] = useState<InterviewSession | null>(null);
  const [activeRole, setActiveRole] = useState<RoleProfile | null>(null);
  const [currentQuestion, setCurrentQuestion] = useState<PublicQuestion | null>(null);
  const [historySessions, setHistorySessions] = useState<SessionSummary[]>([]);
  const [historyFilter, setHistoryFilter] = useState<string>('');
  /** 简历草稿只留在内存里，不写 localStorage：这是最敏感的个人材料 */
  const [resumeDraft, setResumeDraft] = useState<ResumeDraft>({ text: '' });

  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);

  const isAdminQuery =
    typeof window !== 'undefined' &&
    new URLSearchParams(window.location.search).get('admin') === '1';
  const showSettingsControls = !health?.settingsAdminOnly || isAdminQuery;
  const completedCount = historySessions.filter((s) => s.status === 'completed').length;

  const refreshHealth = useCallback(async () => {
    try {
      const h = await api.getHealth();
      setHealth(h);
    } catch {
      // 健康检查失败不阻塞主流程
    }
  }, []);

  const handleSettingsSaved = useCallback(
    (saved: LLMSettingsPublic) => {
      setHealth((prev) => ({
        ok: true,
        mode: saved.mode,
        model: saved.mode === 'llm' ? saved.model : null,
        baseUrl: saved.baseUrl,
        settingsSource: saved.source,
        hasApiKey: saved.hasKey,
        ...(prev ? {} : {}),
      }));
      void refreshHealth();
    },
    [refreshHealth]
  );

  const loadHistory = useCallback(async () => {
    const res = await api.listSessions();
    setHistorySessions(res.sessions);
  }, []);

  useEffect(() => {
    let mounted = true;
    (async () => {
      try {
        const [h, r, s] = await Promise.all([
          api.getHealth(),
          api.getRoles(),
          api.listSessions(),
        ]);
        if (!mounted) return;
        setHealth(h);
        setRoles(r.roles);
        setSelectedRoleId(r.defaultRoleId);
        setHistorySessions(s.sessions);
      } catch (err) {
        if (!mounted) return;
        setError((err as Error).message);
      }
    })();
    return () => {
      mounted = false;
    };
  }, []);

  const handleCandidateNameChange = (name: string) => {
    setCandidateName(name);
    window.localStorage.setItem(CANDIDATE_STORAGE_KEY, name);
  };

  const startNewInterview = async (roleIdOverride?: string) => {
    const targetRoleId = roleIdOverride || selectedRoleId;
    if (!targetRoleId || !candidateName.trim()) return;
    setLoading(true);
    setError(null);
    try {
      const res = await api.createSession(candidateName.trim(), targetRoleId, {
        ...(resumeDraft.text.trim() ? { text: resumeDraft.text } : {}),
        ...(resumeDraft.fileName ? { sourceName: resumeDraft.fileName } : {}),
      });
      setActiveSession(res.session);
      setActiveRole(res.role);
      setCurrentQuestion(res.currentQuestion ?? null);
      setView('interview');
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setLoading(false);
    }
  };

  const handleSubmitAnswer = async (
    answerText: string,
    durationSec: number,
    facialMetrics?: FacialMetricsSnapshot
  ) => {
    if (!activeSession) return;
    setLoading(true);
    setError(null);
    try {
      const res = await api.submitAnswer(
        activeSession.id,
        answerText,
        durationSec,
        facialMetrics
      );
      setActiveSession(res.session);
      setActiveRole(res.role);
      setCurrentQuestion(res.currentQuestion ?? null);
      if (res.session.status === 'completed') {
        await loadHistory();
        setView('report');
      }
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setLoading(false);
    }
  };

  const handleOpenSession = async (sessionId: string) => {
    setLoading(true);
    setError(null);
    try {
      const res = await api.getSession(sessionId);
      setActiveSession(res.session);
      setActiveRole(res.role);
      setCurrentQuestion(res.currentQuestion ?? null);
      setView(res.session.status === 'completed' ? 'report' : 'interview');
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setLoading(false);
    }
  };

  const handleSubmitFeedback = async (feedback: SubmitFeedbackInput) => {
    if (!activeSession) return;
    const res = await api.submitFeedback(activeSession.id, feedback);
    setActiveSession(res.session);
    await loadHistory();
  };

  const openHistoryView = async () => {
    setView('history');
    try {
      await loadHistory();
    } catch {
      // keep existing list
    }
  };

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900">
      {/* Top Navbar */}
      <header className="sticky top-0 z-20 border-b border-slate-200 bg-white/90 backdrop-blur-md">
        <div className="mx-auto flex max-w-6xl items-center justify-between gap-4 px-4 py-3 sm:px-6">
          <button
            type="button"
            onClick={() => setView('select')}
            className="flex items-center gap-2.5 text-left"
          >
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-indigo-600 text-white shadow-xs">
              <ShieldCheck className="h-5 w-5" />
            </div>
            <div>
              <div className="text-sm font-bold text-slate-900">
                AI 模拟面试官 <span className="text-indigo-600">v0.3</span>
              </div>
              <div className="text-[11px] text-slate-500">
                信息安全技术应用 · 练前备考工作台
              </div>
            </div>
          </button>

          <div className="flex items-center gap-2 sm:gap-3">
            {showSettingsControls ? (
              <button
                type="button"
                onClick={() => setSettingsOpen(true)}
                title={
                  health?.mode === 'llm'
                    ? `已连接：${health.model ?? ''}（点击修改配置）`
                    : '当前为离线规则引擎，点击配置 API Key 启用大模型评分'
                }
                className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[11px] font-medium transition ${
                  health?.mode === 'llm'
                    ? 'bg-emerald-50 text-emerald-700 ring-1 ring-emerald-200 hover:bg-emerald-100'
                    : 'bg-amber-50 text-amber-800 ring-1 ring-amber-200 hover:bg-amber-100'
                }`}
              >
                {health?.mode === 'llm' ? (
                  <Cpu className="h-3 w-3" />
                ) : (
                  <KeyRound className="h-3 w-3" />
                )}
                <span className="hidden sm:inline">
                  {health?.mode === 'llm'
                    ? `LLM 已连接${health.model ? `（${health.model}）` : ''}`
                    : '离线规则引擎 · 点此配置 Key'}
                </span>
                <span className="sm:hidden">
                  {health?.mode === 'llm' ? 'LLM' : '配 Key'}
                </span>
              </button>
            ) : (
              <span
                className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[11px] font-medium ${
                  health?.mode === 'llm'
                    ? 'bg-emerald-50 text-emerald-700 ring-1 ring-emerald-200'
                    : 'bg-amber-50 text-amber-800 ring-1 ring-amber-200'
                }`}
              >
                <Cpu className="h-3 w-3" />
                <span className="hidden sm:inline">
                  {health?.mode === 'llm' ? 'AI 面试引擎就绪' : '离线规则模式'}
                </span>
              </span>
            )}

            <button
              type="button"
              onClick={() => setView('select')}
              className={`inline-flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-semibold transition ${
                view === 'select'
                  ? 'bg-indigo-50 text-indigo-700'
                  : 'text-slate-600 hover:bg-slate-100'
              }`}
            >
              <Compass className="h-3.5 w-3.5" />
              选岗开练
            </button>

            <button
              type="button"
              onClick={() => void openHistoryView()}
              className={`inline-flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-semibold transition ${
                view === 'history'
                  ? 'bg-indigo-50 text-indigo-700'
                  : 'text-slate-600 hover:bg-slate-100'
              }`}
            >
              <History className="h-3.5 w-3.5" />
              进步档案
              {completedCount > 0 && (
                <span className="rounded-full bg-slate-200 px-1.5 py-0.2 text-[10px] text-slate-700">
                  {completedCount}
                </span>
              )}
            </button>

            {showSettingsControls && (
              <button
                type="button"
                onClick={() => setSettingsOpen(true)}
                aria-label="打开大模型配置"
                className="inline-flex items-center gap-1.5 rounded-xl px-2.5 py-1.5 text-xs font-semibold text-slate-600 transition hover:bg-slate-100"
              >
                <Settings className="h-3.5 w-3.5" />
                <span className="hidden sm:inline">设置</span>
              </button>
            )}
          </div>
        </div>
      </header>

      {/* Main Content */}
      <main className="mx-auto max-w-6xl px-4 py-6 sm:px-6 sm:py-8">
        {view === 'select' && (
          <RoleSelector
            roles={roles}
            selectedRoleId={selectedRoleId}
            onSelectRole={setSelectedRoleId}
            candidateName={candidateName}
            onCandidateNameChange={handleCandidateNameChange}
            onStartInterview={() => void startNewInterview()}
            loading={loading}
            error={error}
            resume={resumeDraft}
            onResumeChange={setResumeDraft}
          />
        )}

        {view === 'interview' && activeSession && activeRole && currentQuestion && (
          <InterviewRoom
            session={activeSession}
            role={activeRole}
            currentQuestion={currentQuestion}
            submitting={loading}
            error={error}
            onSubmitAnswer={handleSubmitAnswer}
            onExit={() => setView('select')}
          />
        )}

        {view === 'report' && activeSession && (
          <ReportView
            session={activeSession}
            onRetrySameRole={() => void startNewInterview(activeSession.roleId)}
            onBackToRoles={() => setView('select')}
            onViewHistory={() => void openHistoryView()}
            onSubmitFeedback={handleSubmitFeedback}
          />
        )}

        {view === 'history' && (
          <ProgressHistory
            sessions={historySessions}
            candidateFilter={historyFilter}
            onCandidateFilterChange={setHistoryFilter}
            onOpenSession={(id) => void handleOpenSession(id)}
            onStartNew={() => setView('select')}
          />
        )}
      </main>

      <SettingsDialog
        open={settingsOpen}
        onClose={() => setSettingsOpen(false)}
        onSaved={handleSettingsSaved}
      />

      {!showSettingsControls && (
        <footer className="mx-auto max-w-6xl px-4 pb-6 text-right text-[11px] text-slate-400 sm:px-6">
          <button
            type="button"
            onClick={() => setSettingsOpen(true)}
            className="hover:text-slate-600"
          >
            管理员设置
          </button>
        </footer>
      )}
    </div>
  );
}

export default App;
