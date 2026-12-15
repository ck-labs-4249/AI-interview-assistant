import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Clock,
  Mic,
  MicOff,
  Send,
  User,
  Bot,
  ArrowLeft,
  Loader2,
  MessageCircleQuestion,
  CornerDownRight,
  HelpCircle,
  Timer,
  MessagesSquare,
  Presentation,
  History,
  ChevronDown,
  ChevronUp,
  Wand2,
  FileText,
  CheckCircle2,
} from 'lucide-react';
import { DEPTH_LABELS } from '../../shared/types.ts';
import type {
  AnswerTurn,
  FacialMetricsSnapshot,
  InterviewSession,
  PublicQuestion,
  RoleProfile,
} from '../../shared/types.ts';
import { useSpeechInput } from '../hooks/useSpeechInput.ts';
import { useFacialMonitor } from '../hooks/useFacialMonitor.ts';
import { FacialCoachPanel } from './FacialCoachPanel.tsx';

interface InterviewRoomProps {
  session: InterviewSession;
  role: RoleProfile;
  currentQuestion: PublicQuestion;
  submitting: boolean;
  error: string | null;
  onSubmitAnswer: (
    answerText: string,
    durationSec: number,
    facialMetrics?: FacialMetricsSnapshot
  ) => Promise<void>;
  onExit: () => void;
}

type RoomView = 'stage' | 'chat';

const VIEW_STORAGE_KEY = 'ai_mock_room_view';

const BLIND_SPOT_SCAFFOLD =
  '这一块我没有独立做过，我的理解是：……；如果要确认，我会先……（说一个具体的验证动作：查日志/抓包/看官方文档）；面试后我会立刻补上这部分。';

function formatDuration(seconds: number): string {
  const m = Math.floor(seconds / 60);
  const s = seconds % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

/** 真实面试有节奏压力：主线 150 秒、追问 90 秒、简历题 120 秒、反问 120 秒 */
function timeBudgetFor(question: PublicQuestion): number {
  if (question.kind === 'reverse') return 120;
  if (question.kind === 'followup') return 90;
  if (question.kind === 'resume') return question.resumeLayer === 2 ? 90 : 120;
  return 150;
}

function turnKey(turn: {
  questionIndex: number;
  kind?: string;
  followUpId?: string;
  resumeProbeId?: string;
  resumeLayer?: number;
}): string {
  return [
    turn.kind ?? 'main',
    turn.questionIndex,
    turn.followUpId ?? '',
    turn.resumeProbeId ?? '',
    turn.resumeLayer ?? '',
  ].join('-');
}

function turnLabel(turn: AnswerTurn): string {
  if (turn.kind === 'reverse') return '反问环节';
  if (turn.kind === 'resume')
    return `简历深挖 · ${turn.questionTitle.replace('简历深挖 · ', '')}${
      turn.resumeLayer === 2 ? '（再追一层）' : ''
    }`;
  if (turn.kind === 'followup')
    return `Q${turn.questionIndex} 追问 · ${turn.followUpLabel ?? ''}`;
  return `Q${turn.questionIndex} · ${turn.questionTitle}`;
}

export function InterviewRoom({
  session,
  role,
  currentQuestion,
  submitting,
  error,
  onSubmitAnswer,
  onExit,
}: InterviewRoomProps) {
  const [answerText, setAnswerText] = useState('');
  const [elapsedSec, setElapsedSec] = useState(0);
  const [showHistory, setShowHistory] = useState(false);
  const [view, setView] = useState<RoomView>(() => {
    if (typeof window === 'undefined') return 'stage';
    const stored = window.localStorage.getItem(VIEW_STORAGE_KEY);
    return stored === 'chat' ? 'chat' : 'stage';
  });
  const bottomRef = useRef<HTMLDivElement | null>(null);

  const questionKey = [
    currentQuestion.kind ?? 'main',
    currentQuestion.index,
    currentQuestion.followUpId ?? '',
    currentQuestion.resumeProbeId ?? '',
    currentQuestion.resumeLayer ?? '',
  ].join('-');

  const speech = useSpeechInput((spokenText) => {
    setAnswerText((prev) => (prev ? `${prev} ${spokenText}` : spokenText));
  });
  const facial = useFacialMonitor();

  useEffect(() => {
    window.localStorage.setItem(VIEW_STORAGE_KEY, view);
  }, [view]);

  useEffect(() => {
    setElapsedSec(0);
    setAnswerText('');
    setShowHistory(false);
    facial.resetQuestionSamples();
    const timer = window.setInterval(() => {
      setElapsedSec((s) => s + 1);
    }, 1000);
    return () => window.clearInterval(timer);
    // questionKey 变化代表换题（含追问与反问），必须重置计时与草稿
  }, [questionKey, facial.resetQuestionSamples]);

  useEffect(() => {
    if (view === 'chat') {
      bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
    }
  }, [session.turns.length, questionKey, view, showHistory]);

  const handleSend = async () => {
    if (!answerText.trim() || submitting) return;
    speech.stop();
    const facialSnapshot = facial.getCurrentSnapshot();
    await onSubmitAnswer(answerText.trim(), elapsedSec, facialSnapshot);
  };

  const isFollowUp = currentQuestion.kind === 'followup';
  const isReverse = currentQuestion.kind === 'reverse';
  const isResume = currentQuestion.kind === 'resume';
  const isLastOfMain = currentQuestion.index === 5 && currentQuestion.kind === 'main';

  const budget = timeBudgetFor(currentQuestion);
  const remaining = budget - elapsedSec;
  const overBudget = remaining < 0;
  const nearBudget = remaining <= 30;

  const lastTurn = session.turns[session.turns.length - 1];
  const lastNote = lastTurn?.interviewerNote;

  const mainProgress = useMemo(() => {
    const answered = new Set(
      session.turns.filter((t) => (t.kind ?? 'main') === 'main').map((t) => t.questionIndex)
    );
    const followUps = new Set(
      session.turns.filter((t) => t.kind === 'followup').map((t) => t.questionIndex)
    );
    return Array.from({ length: 5 }, (_, i) => {
      const index = i + 1;
      const isCurrent =
        currentQuestion.kind !== 'reverse' &&
        currentQuestion.kind !== 'resume' &&
        currentQuestion.index === index;
      return {
        index,
        done: answered.has(index),
        current: isCurrent,
        hadFollowUp: followUps.has(index),
      };
    });
  }, [session.turns, currentQuestion]);

  const resumeProgress = useMemo(() => {
    const askedCount = session.turns.filter(
      (t) => t.kind === 'resume' && (t.resumeLayer ?? 1) === 1
    ).length;
    const total = session.resume?.probes.length ?? 0;
    // 只有停在第 1 层时才把当前这条算进"正在问第几条"，第 2 层不重复计数
    const includeCurrent = isResume && currentQuestion.resumeLayer !== 2;
    return { asked: askedCount + (includeCurrent ? 1 : 0), total };
  }, [session.turns, session.resume?.probes.length, isResume, currentQuestion.resumeLayer]);

  const progressPercent = isReverse
    ? 100
    : isResume
    ? Math.min(20, 15 + resumeProgress.asked * 2)
    : Math.min(
        100,
        (((currentQuestion.index - 1) + (isFollowUp ? 0.5 : 0)) / 5) * 100
      );

  const sendLabel = isReverse
    ? '提交并生成带证据报告'
    : isFollowUp || isResume
    ? '回答并继续'
    : '提交并进入下一题';

  const questionCard = (
    <div
      className={`rounded-2xl border p-4 sm:p-5 ${
        isFollowUp
          ? 'border-amber-300 bg-amber-50/70'
          : isReverse
          ? 'border-rose-300 bg-rose-50/60'
          : isResume
          ? 'border-sky-300 bg-sky-50/60'
          : 'border-indigo-200 bg-white'
      }`}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span
          className={`inline-flex items-center gap-1.5 text-xs font-bold ${
            isFollowUp
              ? 'text-amber-800'
              : isReverse
              ? 'text-rose-700'
              : isResume
              ? 'text-sky-800'
              : 'text-indigo-700'
          }`}
        >
          {isResume ? (
            <>
              <FileText className="h-3.5 w-3.5" />
              简历深挖 ·{' '}
              {currentQuestion.resumeLayer === 2
                ? '再追一层'
                : `第 ${resumeProgress.asked}/${resumeProgress.total} 条`}
            </>
          ) : isFollowUp ? (
            <>
              <CornerDownRight className="h-3.5 w-3.5" />
              面试官追问 · {currentQuestion.followUpLabel ?? ''}
            </>
          ) : isReverse ? (
            <>
              <MessageCircleQuestion className="h-3.5 w-3.5" />
              最后一步 · 你问面试官
            </>
          ) : (
            <>
              <Bot className="h-3.5 w-3.5" />Q{currentQuestion.index} / 5 ·{' '}
              {currentQuestion.stage}
            </>
          )}
        </span>
        <div className="flex items-center gap-1.5">
          {(isFollowUp || isResume) && currentQuestion.depth && (
            <span
              className={`rounded-full bg-white px-2 py-0.5 text-[11px] font-semibold ring-1 ${
                isResume
                  ? 'text-sky-800 ring-sky-200'
                  : 'text-amber-800 ring-amber-200'
              }`}
            >
              {DEPTH_LABELS[currentQuestion.depth]}
            </span>
          )}
          <span className="rounded-full bg-white px-2 py-0.5 text-[11px] text-slate-500 ring-1 ring-slate-200">
            考察：{currentQuestion.title}
          </span>
        </div>
      </div>

      {isResume && currentQuestion.resumeSource && (
        <div className="mt-2.5 rounded-lg bg-white/80 px-2.5 py-1.5 text-[11px] leading-relaxed text-slate-600 ring-1 ring-sky-100">
          <span className="font-semibold text-sky-800">你简历里写的：</span>
          {currentQuestion.resumeSource}
        </div>
      )}

      <p className="mt-2.5 text-base font-medium leading-relaxed text-slate-900 sm:text-lg">
        {currentQuestion.prompt}
      </p>
      <p className="mt-2 text-xs leading-relaxed text-slate-500">
        考察侧重：{currentQuestion.intent}
      </p>

      {isResume && (
        <div className="mt-3 rounded-xl bg-white/80 p-2.5 text-xs leading-relaxed text-slate-600 ring-1 ring-sky-100">
          <span className="font-semibold text-sky-800">
            {currentQuestion.resumeLayer === 2 ? '这是第二层：' : '这题怎么答：'}
          </span>
          {currentQuestion.resumeLayer === 2
            ? '面试官在验证你「是不是真做过」：给一个能自证的方法（对照跑三次、看响应差异、用独立通道回连），别只描述结论；真没做过就诚实说，再给验证路径。'
            : '先说你负责的那一块 → 再给一个具体动作（工具/步骤/参数）→ 最后说怎么验证做对了。面试官真正在验证的是「这是不是你做的」。'}
        </div>
      )}

      {isReverse && (
        <div className="mt-3 rounded-xl bg-white/80 p-2.5 text-xs leading-relaxed text-slate-600 ring-1 ring-rose-100">
          <span className="font-semibold text-rose-700">别答"没有了"：</span>
          可以从「团队技术栈现状」「实习生职责边界」「业务或流程痛点」「后续安排」四个角度问 1-2 个问题，这也是面试的一部分。
        </div>
      )}
    </div>
  );

  return (
    <div className="mx-auto max-w-6xl space-y-4">
      <div className="grid gap-5 lg:grid-cols-12">
        <div className="space-y-4 lg:col-span-8">
          {/* Top Bar */}
          <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-xs">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-3">
                <button
                  type="button"
                  onClick={onExit}
                  className="inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-xs font-medium text-slate-600 hover:bg-slate-100"
                >
                  <ArrowLeft className="h-3.5 w-3.5" />
                  返回选岗
                </button>
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-sm font-bold text-slate-900">{role.name}</span>
                    {isReverse ? (
                      <span className="rounded-full bg-rose-100 px-2.5 py-0.5 text-xs font-semibold text-rose-700">
                        反问环节
                      </span>
                    ) : isResume ? (
                      <span className="rounded-full bg-sky-100 px-2.5 py-0.5 text-xs font-semibold text-sky-800">
                        简历深挖 {resumeProgress.asked}/{resumeProgress.total}
                      </span>
                    ) : (
                      <span className="rounded-full bg-indigo-100 px-2.5 py-0.5 text-xs font-semibold text-indigo-700">
                        第 {currentQuestion.index} / 5 题
                      </span>
                    )}
                    {session.askedFollowUps.length > 0 && (
                      <span className="rounded-full bg-amber-100 px-2.5 py-0.5 text-xs font-semibold text-amber-800">
                        已追问 {session.askedFollowUps.length} 次
                      </span>
                    )}
                  </div>
                  <p className="text-xs text-slate-500">
                    {session.candidateName} · 面试官 {role.interviewerPersona.name}
                  </p>
                </div>
              </div>

              <div className="flex items-center gap-2">
                <div
                  className={`flex items-center gap-1.5 rounded-xl px-2.5 py-1.5 text-xs font-mono ${
                    overBudget
                      ? 'bg-rose-100 text-rose-700'
                      : nearBudget
                      ? 'bg-amber-100 text-amber-800'
                      : 'bg-slate-100 text-slate-700'
                  }`}
                >
                  <Timer className="h-3.5 w-3.5" />
                  {overBudget
                    ? `超时 ${formatDuration(Math.abs(remaining))}`
                    : `建议 ≤ ${formatDuration(Math.max(remaining, 0))}`}
                </div>
                <div className="flex items-center gap-1.5 rounded-xl bg-slate-100 px-2.5 py-1.5 text-xs font-mono text-slate-700">
                  <Clock className="h-3.5 w-3.5 text-indigo-600" />
                  {formatDuration(elapsedSec)}
                </div>
                <button
                  type="button"
                  onClick={() => setView(view === 'stage' ? 'chat' : 'stage')}
                  title={
                    view === 'stage'
                      ? '切换到对话视图（可回看全部问答）'
                      : '切换到舞台视图（只显示当前问题，更像真面试）'
                  }
                  className="inline-flex items-center gap-1 rounded-xl bg-slate-100 px-2.5 py-1.5 text-xs font-medium text-slate-700 transition hover:bg-slate-200"
                >
                  {view === 'stage' ? (
                    <>
                      <Presentation className="h-3.5 w-3.5" />
                      舞台
                    </>
                  ) : (
                    <>
                      <MessagesSquare className="h-3.5 w-3.5" />
                      对话
                    </>
                  )}
                </button>
              </div>
            </div>

            <div className="mt-3 flex items-center gap-2">
              <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-slate-100">
                <div
                  className="h-full rounded-full bg-indigo-600 transition-all duration-300"
                  style={{ width: `${progressPercent}%` }}
                />
              </div>
              <div className="flex items-center gap-1">
                {mainProgress.map((item) => (
                  <span
                    key={item.index}
                    title={
                      item.hadFollowUp ? `Q${item.index}（含追问）` : `Q${item.index}`
                    }
                    className={`h-1.5 w-4 rounded-full ${
                      item.current
                        ? 'bg-indigo-600'
                        : item.done
                        ? item.hadFollowUp
                          ? 'bg-amber-400'
                          : 'bg-emerald-500'
                        : 'bg-slate-200'
                    }`}
                  />
                ))}
              </div>
            </div>
          </div>

          {/* ===== 舞台视图：只呈现当前这一问 ===== */}
          {view === 'stage' && (
            <div className="space-y-3">
              <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-xs sm:p-5">
                {/* 面试官开场（仅在还没答过任何题时出现） */}
                {session.turns.length === 0 && (
                  <div className="mb-4 flex items-start gap-2.5">
                    <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-indigo-600 text-white">
                      <Bot className="h-4 w-4" />
                    </div>
                    <div className="rounded-2xl rounded-tl-xs bg-slate-100 px-4 py-2.5 text-sm leading-relaxed text-slate-700">
                      {role.interviewerPersona.openingLine}
                    </div>
                  </div>
                )}

                {/* 面试官刚说的那句（过渡 / 追问引子），制造对话节奏 */}
                {lastNote && (
                  <div className="mb-4 flex items-start gap-2.5">
                    <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-indigo-600 text-white">
                      <Bot className="h-4 w-4" />
                    </div>
                    <div className="rounded-2xl rounded-tl-xs bg-slate-100 px-4 py-2.5 text-sm leading-relaxed text-slate-700">
                      {lastNote}
                    </div>
                  </div>
                )}

                {questionCard}

                {session.turns.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setShowHistory((v) => !v)}
                    className="mt-3 inline-flex items-center gap-1.5 rounded-lg px-2 py-1 text-xs font-medium text-slate-500 transition hover:bg-slate-100 hover:text-slate-700"
                  >
                    <History className="h-3.5 w-3.5" />
                    回看前文（已答 {session.turns.length} 段
                    {session.askedFollowUps.length > 0
                      ? `，含 ${session.askedFollowUps.length} 次追问`
                      : ''}
                    ）
                    {showHistory ? (
                      <ChevronUp className="h-3.5 w-3.5" />
                    ) : (
                      <ChevronDown className="h-3.5 w-3.5" />
                    )}
                  </button>
                )}

                {showHistory && (
                  <div className="mt-3 max-h-[36vh] space-y-3 overflow-y-auto rounded-xl bg-slate-50/70 p-3">
                    {session.turns.map((turn) => (
                      <div key={turnKey(turn)} className="text-xs">
                        <div className="font-semibold text-indigo-700">
                          {turnLabel(turn)}
                        </div>
                        <p className="mt-0.5 leading-relaxed text-slate-500">
                          {turn.questionPrompt}
                        </p>
                        <p className="mt-1 rounded-lg bg-white p-2 leading-relaxed text-slate-700">
                          {turn.answerText}
                        </p>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}

          {/* ===== 对话视图：完整气泡流 ===== */}
          {view === 'chat' && (
            <div className="max-h-[52vh] space-y-4 overflow-y-auto rounded-2xl border border-slate-200 bg-white p-5 shadow-xs">
              <div className="flex items-start gap-3">
                <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-indigo-600 text-white">
                  <Bot className="h-4 w-4" />
                </div>
                <div className="rounded-2xl rounded-tl-xs bg-slate-100 px-4 py-3 text-sm leading-relaxed text-slate-800">
                  {role.interviewerPersona.openingLine}
                </div>
              </div>

              {session.turns.map((turn) => (
                <div key={turnKey(turn)} className="space-y-3">
                  <div className="flex items-start gap-3">
                    <div
                      className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-white ${
                        turn.kind === 'followup'
                          ? 'bg-amber-500'
                          : turn.kind === 'reverse'
                          ? 'bg-rose-500'
                          : turn.kind === 'resume'
                          ? 'bg-sky-600'
                          : 'bg-indigo-600'
                      }`}
                    >
                      {turn.kind === 'followup' ? (
                        <CornerDownRight className="h-4 w-4" />
                      ) : turn.kind === 'reverse' ? (
                        <HelpCircle className="h-4 w-4" />
                      ) : turn.kind === 'resume' ? (
                        <FileText className="h-4 w-4" />
                      ) : (
                        <Bot className="h-4 w-4" />
                      )}
                    </div>
                    <div className="rounded-2xl rounded-tl-xs bg-slate-100 px-4 py-3 text-sm text-slate-800">
                      <div className="mb-1 text-xs font-semibold text-indigo-700">
                        {turnLabel(turn)}
                      </div>
                      <p className="leading-relaxed">{turn.questionPrompt}</p>
                    </div>
                  </div>

                  <div className="flex items-start justify-end gap-3">
                    <div className="max-w-[85%] rounded-2xl rounded-tr-xs bg-indigo-600 px-4 py-3 text-sm leading-relaxed text-white">
                      {turn.answerText}
                    </div>
                    <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-slate-200 text-slate-700">
                      <User className="h-4 w-4" />
                    </div>
                  </div>

                  {turn.interviewerNote && (
                    <div className="flex items-start gap-3">
                      <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-indigo-600 text-white">
                        <Bot className="h-4 w-4" />
                      </div>
                      <div className="rounded-2xl rounded-tl-xs bg-slate-100 px-4 py-2.5 text-sm text-slate-700">
                        {turn.interviewerNote}
                      </div>
                    </div>
                  )}
                </div>
              ))}

              {questionCard}
              <div ref={bottomRef} />
            </div>
          )}

          {/* Answer Composer */}
          <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-xs">
            <div className="flex flex-wrap items-center justify-between gap-2 pb-2">
              <span className="text-xs font-medium text-slate-600">
                {isReverse
                  ? '写下你要问面试官的问题（按岗位理解深度单独评分）'
                  : '分点作答（“第一…第二…最后”），系统会逐句抽取你的原话作为评分证据'}
              </span>
              <div className="flex items-center gap-1.5">
                {!isReverse && (
                  <button
                    type="button"
                    onClick={() => setAnswerText(BLIND_SPOT_SCAFFOLD)}
                    className="inline-flex items-center gap-1 rounded-lg bg-slate-100 px-2.5 py-1 text-xs font-medium text-slate-700 transition hover:bg-slate-200"
                  >
                    <Wand2 className="h-3.5 w-3.5" />
                    卡住了？用三步法
                  </button>
                )}
                {speech.supported && (
                  <button
                    type="button"
                    onClick={speech.listening ? speech.stop : speech.start}
                    className={`inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-xs font-medium transition ${
                      speech.listening
                        ? 'bg-rose-100 text-rose-700 ring-1 ring-rose-300'
                        : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                    }`}
                  >
                    {speech.listening ? (
                      <>
                        <MicOff className="h-3.5 w-3.5" />
                        停止录音
                      </>
                    ) : (
                      <>
                        <Mic className="h-3.5 w-3.5" />
                        语音转文字
                      </>
                    )}
                  </button>
                )}
              </div>
            </div>

            {speech.error && <p className="mb-2 text-xs text-amber-700">{speech.error}</p>}

            <textarea
              rows={view === 'stage' ? 5 : 4}
              value={answerText}
              onChange={(e) => setAnswerText(e.target.value)}
              onKeyDown={(e) => {
                if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
                  e.preventDefault();
                  void handleSend();
                }
              }}
              disabled={submitting}
              placeholder={
                isReverse
                  ? '例如：团队目前主要做哪类项目？实习生前期能接触到什么程度的工作？'
                  : isResume
                  ? '面试官在核对简历里的这段：先说清你负责的那块，再给一个具体动作和验证方式（Ctrl + Enter 提交）'
                  : isFollowUp
                  ? '这是追问，说清判断依据即可；没做过就诚实说明 + 给出验证思路（Ctrl + Enter 提交）'
                  : '像对着面试官说话一样写下你的回答（Ctrl + Enter 提交）...'
              }
              className="w-full resize-y rounded-xl border border-slate-300 p-3 text-sm leading-relaxed text-slate-900 outline-none transition focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/20 disabled:bg-slate-50"
            />

            {overBudget && !submitting && (
              <p className="mt-2 text-xs text-amber-700">
                已超过建议时长。真实面试里面试官会打断你，先给结论再补细节。
              </p>
            )}

            {error && (
              <div className="mt-2 rounded-xl bg-rose-50 px-3 py-2 text-xs text-rose-700 ring-1 ring-rose-200">
                {error}
              </div>
            )}

            <div className="mt-3 flex flex-wrap items-center justify-between gap-3">
              <span className="text-xs text-slate-500">
                当前字数：{answerText.trim().length} 字
              </span>
              <button
                type="button"
                disabled={submitting || !answerText.trim()}
                onClick={() => void handleSend()}
                className="inline-flex items-center gap-2 rounded-xl bg-indigo-600 px-5 py-2.5 text-sm font-semibold text-white shadow-xs transition hover:bg-indigo-700 disabled:cursor-not-allowed disabled:bg-slate-300"
              >
                {submitting ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" />
                    {isReverse || isLastOfMain
                      ? '正在核验原文证据并生成评分报告...'
                      : '面试官正在记录...'}
                  </>
                ) : (
                  <>
                    {sendLabel}
                    <Send className="h-4 w-4" />
                  </>
                )}
              </button>
            </div>
          </div>
        </div>

        <div className="space-y-4 lg:col-span-4">
          {session.resume?.accepted && (session.resume.probes.length ?? 0) > 0 && (
            <div className="rounded-2xl border border-sky-200 bg-sky-50/60 p-4 shadow-xs">
              <div className="flex items-center justify-between">
                <h3 className="flex items-center gap-1.5 text-xs font-bold text-sky-900">
                  <FileText className="h-3.5 w-3.5" />
                  简历深挖清单
                </h3>
                <span className="rounded-full bg-white px-2 py-0.5 text-[10px] font-semibold text-sky-800 ring-1 ring-sky-200">
                  {resumeProgress.asked}/{resumeProgress.total}
                </span>
              </div>
              <p className="mt-1 text-[11px] leading-relaxed text-sky-900/70">
                这些是面试官照你简历大概率会问的题，已在本地脱敏生成，不保存原文。
              </p>
              <ol className="mt-2 max-h-[34vh] space-y-2 overflow-y-auto pr-1">
                {session.resume.probes.slice(0, 10).map((probe, idx) => {
                  const asked = session.turns.some(
                    (t) => t.resumeProbeId === probe.id && (t.resumeLayer ?? 1) === 1
                  );
                  const active = probe.id === currentQuestion.resumeProbeId;
                  return (
                    <li
                      key={probe.id}
                      className={`rounded-lg px-2 py-1.5 text-[11px] leading-relaxed ring-1 ${
                        active
                          ? 'bg-white ring-sky-400'
                          : asked
                          ? 'bg-white/60 text-slate-400 ring-slate-200'
                          : 'bg-white/80 text-slate-600 ring-sky-100'
                      }`}
                    >
                      <span className="mr-1 font-semibold">
                        {asked ? <CheckCircle2 className="mr-0.5 inline h-3 w-3 text-emerald-500" /> : `${idx + 1}.`}
                      </span>
                      <span className="mr-1 rounded bg-slate-100 px-1 text-[10px] text-slate-500">
                        {probe.techLabel}
                      </span>
                      {probe.question}
                    </li>
                  );
                })}
              </ol>
            </div>
          )}

          <FacialCoachPanel
            status={facial.status}
            errorMessage={facial.errorMessage}
            liveSample={facial.liveSample}
            runningStats={facial.runningStats}
            videoRef={facial.videoRef}
            onStart={() => void facial.start()}
            onStop={facial.stop}
          />
        </div>
      </div>
    </div>
  );
}
