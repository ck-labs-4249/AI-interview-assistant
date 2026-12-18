import { useState } from 'react';
import {
  Award,
  TrendingUp,
  TrendingDown,
  CheckCircle2,
  AlertTriangle,
  ChevronDown,
  ChevronUp,
  RotateCcw,
  Star,
  Quote,
  Sparkles,
  MessageSquarePlus,
  Camera,
  Layers3,
  CornerDownRight,
  HelpCircle,
  ShieldCheck,
  ShieldAlert,
  FileText,
} from 'lucide-react';
import { DEPTH_LABELS } from '../../shared/types.ts';
import type {
  GroundingStrength,
  InterviewSession,
  QuestionKind,
  SubmitFeedbackInput,
} from '../../shared/types.ts';

const GROUNDING_META: Record<
  GroundingStrength,
  { label: string; className: string; hint: string }
> = {
  verbatim: {
    label: '原文原句',
    className: 'bg-emerald-100 text-emerald-800 ring-emerald-200',
    hint: '与你的作答逐字一致',
  },
  clause: {
    label: '语义等价',
    className: 'bg-sky-100 text-sky-800 ring-sky-200',
    hint: '仅标点/空格差异，仍可在原文找到',
  },
  fallback: {
    label: '弱关联 · 未采信',
    className: 'bg-slate-100 text-slate-600 ring-slate-200',
    hint: '原文里最接近的一句，但不计入证据核验率',
  },
  none: {
    label: '无有效作答',
    className: 'bg-slate-100 text-slate-500 ring-slate-200',
    hint: '该题未提供有效作答内容',
  },
};

function GroundingBadge({
  grounding,
  verified,
  questionIndex,
  turnKind,
}: {
  grounding: GroundingStrength;
  verified: boolean;
  questionIndex: number;
  turnKind?: QuestionKind;
}) {
  const meta = GROUNDING_META[grounding];
  return (
    <span
      title={`${meta.hint}${verified ? '' : '（不计入核验率）'}`}
      className={`rounded-full px-2 py-0.5 text-[11px] font-medium ring-1 ${meta.className}`}
    >
      Q{questionIndex}
      {turnKind === 'followup' ? ' 追问' : ''} · {meta.label}
    </span>
  );
}

interface ReportViewProps {
  session: InterviewSession;
  onRetrySameRole: () => void;
  onBackToRoles: () => void;
  onViewHistory: () => void;
  onSubmitFeedback: (feedback: SubmitFeedbackInput) => Promise<void>;
}

function DeltaPill({ delta }: { delta?: number }) {
  if (delta === undefined) return null;
  if (delta > 0) {
    return (
      <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/20 px-2.5 py-0.5 text-xs font-semibold text-emerald-200 ring-1 ring-emerald-400/30">
        <TrendingUp className="h-3.5 w-3.5" />
        较上轮 +{delta} 分
      </span>
    );
  }
  if (delta < 0) {
    return (
      <span className="inline-flex items-center gap-1 rounded-full bg-rose-500/20 px-2.5 py-0.5 text-xs font-semibold text-rose-200 ring-1 ring-rose-400/30">
        <TrendingDown className="h-3.5 w-3.5" />
        较上轮 {delta} 分
      </span>
    );
  }
  return (
    <span className="inline-flex items-center rounded-full bg-white/15 px-2.5 py-0.5 text-xs font-medium text-slate-200">
      较上轮持平（0 分）
    </span>
  );
}

function RatingStars({
  label,
  value,
  onChange,
}: {
  label: string;
  value: number;
  onChange: (n: number) => void;
}) {
  return (
    <div className="flex items-center justify-between gap-4">
      <span className="text-xs font-medium text-slate-700">{label}</span>
      <div className="flex items-center gap-1">
        {[1, 2, 3, 4, 5].map((n) => (
          <button
            key={n}
            type="button"
            onClick={() => onChange(n)}
            className="p-0.5 transition hover:scale-110"
            aria-label={`${label} ${n} 分`}
          >
            <Star
              className={`h-5 w-5 ${
                n <= value
                  ? 'fill-amber-400 text-amber-400'
                  : 'text-slate-300'
              }`}
            />
          </button>
        ))}
      </div>
    </div>
  );
}

export function ReportView({
  session,
  onRetrySameRole,
  onBackToRoles,
  onViewHistory,
  onSubmitFeedback,
}: ReportViewProps) {
  const report = session.report;
  const progress = session.progress;
  const [expandedQuestions, setExpandedQuestions] = useState<number[]>([3, 5]);
  const [accuracyRating, setAccuracyRating] = useState(
    session.feedback?.accuracyRating ?? 5
  );
  const [helpfulnessRating, setHelpfulnessRating] = useState(
    session.feedback?.helpfulnessRating ?? 5
  );
  const [comment, setComment] = useState(session.feedback?.comment ?? '');
  const [savingFeedback, setSavingFeedback] = useState(false);
  const [feedbackSuccess, setFeedbackSuccess] = useState(Boolean(session.feedback));
  const [feedbackError, setFeedbackError] = useState<string | null>(null);

  if (!report) {
    return (
      <div className="rounded-2xl border border-slate-200 bg-white p-8 text-center text-sm text-slate-600">
        报告尚未生成。
      </div>
    );
  }

  const passed = report.overallScore >= report.passThreshold;
  const dimDeltaMap = new Map(
    (progress?.dimensionDeltas ?? []).map((d) => [d.key, d.delta])
  );

  const toggleQuestion = (qIdx: number) => {
    setExpandedQuestions((prev) =>
      prev.includes(qIdx) ? prev.filter((i) => i !== qIdx) : [...prev, qIdx]
    );
  };

  const handleFeedbackSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingFeedback(true);
    setFeedbackError(null);
    try {
      await onSubmitFeedback({
        accuracyRating,
        helpfulnessRating,
        comment,
      });
      setFeedbackSuccess(true);
    } catch (err) {
      setFeedbackError((err as Error).message);
    } finally {
      setSavingFeedback(false);
    }
  };

  return (
    <div className="mx-auto max-w-5xl space-y-6">
      {/* Hero Score Card */}
      <section className="rounded-2xl bg-gradient-to-br from-slate-900 via-slate-800 to-indigo-950 p-6 text-white shadow-sm sm:p-8">
        <div className="flex flex-col justify-between gap-6 md:flex-row md:items-center">
          <div className="space-y-3">
            <div className="flex flex-wrap items-center gap-2">
              <span className="rounded-full bg-white/10 px-3 py-1 text-xs font-medium text-slate-200">
                {session.roleName} · 第 {progress?.attemptNumber ?? 1} 轮
              </span>
              <span
                className={`rounded-full px-3 py-1 text-xs font-semibold ${
                  passed
                    ? 'bg-emerald-500/20 text-emerald-200 ring-1 ring-emerald-400/30'
                    : 'bg-amber-500/20 text-amber-200 ring-1 ring-amber-400/30'
                }`}
              >
                {report.readinessLevel}（通过线 {report.passThreshold} 分）
              </span>
              {progress && progress.attemptNumber > 1 ? (
                <DeltaPill delta={progress.scoreDeltaFromPrevious} />
              ) : (
                <span className="rounded-full bg-indigo-500/20 px-2.5 py-0.5 text-xs text-indigo-200">
                  已建立第 1 轮基线成绩
                </span>
              )}
            </div>

            <h1 className="text-2xl font-bold sm:text-3xl">
              {session.candidateName} 的带证据面试评估报告
            </h1>
            <p className="max-w-2xl text-sm leading-relaxed text-slate-300">
              {report.summary}
            </p>
            <div className="text-xs text-slate-400">
              评分引擎：
              {report.scoringMode === 'llm'
                ? 'LLM 智能评估 + 原文证据校验'
                : '离线确定性规则引擎 + 原文证据校验'}
            </div>
          </div>

          <div className="flex shrink-0 flex-col items-center rounded-2xl bg-white/10 px-8 py-5 backdrop-blur-sm ring-1 ring-white/15">
            <div className="text-xs text-slate-300">综合能力评分</div>
            <div className="mt-1 flex items-baseline gap-1">
              <span className="text-5xl font-extrabold tracking-tight">
                {report.overallScore}
              </span>
              <span className="text-sm text-slate-300">/ 100</span>
            </div>
            {progress?.baselineScore !== undefined && progress.attemptNumber > 1 && (
              <div className="mt-2 text-xs text-emerald-300">
                累计较首轮（{progress.baselineScore} 分）：
                {(progress.scoreDeltaFromBaseline ?? 0) >= 0 ? '+' : ''}
                {progress.scoreDeltaFromBaseline} 分
              </div>
            )}
          </div>
        </div>

        <div className="mt-6 flex flex-wrap gap-3 border-t border-white/10 pt-5">
          <button
            type="button"
            onClick={onRetrySameRole}
            className="inline-flex items-center gap-2 rounded-xl bg-indigo-500 px-4 py-2.5 text-sm font-semibold text-white transition hover:bg-indigo-400"
          >
            <RotateCcw className="h-4 w-4" />
            再测一次同岗位（验证进步）
          </button>
          <button
            type="button"
            onClick={onViewHistory}
            className="inline-flex items-center gap-2 rounded-xl bg-white/10 px-4 py-2.5 text-sm font-medium text-white transition hover:bg-white/20"
          >
            <Award className="h-4 w-4" />
            查看进步档案与数据导出
          </button>
          <button
            type="button"
            onClick={onBackToRoles}
            className="inline-flex items-center gap-2 rounded-xl px-4 py-2.5 text-sm font-medium text-slate-300 transition hover:bg-white/10 hover:text-white"
          >
            切换其他岗位
          </button>
        </div>
      </section>

      {/* 4 Dimensions Breakdown */}
      <section className="rounded-2xl border border-slate-200 bg-white p-6 shadow-xs">
        <h2 className="text-base font-bold text-slate-900">
          四维能力拆解（按岗位差异化权重 · 总分 100 分）
        </h2>
        <div className="mt-4 grid gap-4 sm:grid-cols-2">
          {report.dimensions.map((dim) => {
            const pct = Math.round((dim.score / dim.maxScore) * 100);
            const delta = dimDeltaMap.get(dim.key);
            return (
              <div
                key={dim.key}
                className="rounded-xl border border-slate-100 bg-slate-50/70 p-4"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-sm font-semibold text-slate-900">
                    {dim.label}
                  </span>
                  <div className="flex items-center gap-2">
                    {progress && progress.attemptNumber > 1 && delta !== undefined && delta !== 0 && (
                      <span
                        className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${
                          delta > 0
                            ? 'bg-emerald-100 text-emerald-700'
                            : 'bg-rose-100 text-rose-700'
                        }`}
                      >
                        {delta > 0 ? `+${delta}` : delta}
                      </span>
                    )}
                    <span className="text-sm font-bold text-indigo-700">
                      {dim.score} / {dim.maxScore}
                    </span>
                  </div>
                </div>
                <div className="mt-2 h-2 w-full overflow-hidden rounded-full bg-slate-200">
                  <div
                    className={`h-full rounded-full transition-all ${
                      pct >= 72
                        ? 'bg-emerald-500'
                        : pct >= 56
                        ? 'bg-indigo-500'
                        : 'bg-amber-500'
                    }`}
                    style={{ width: `${pct}%` }}
                  />
                </div>
                <p className="mt-2 text-xs leading-relaxed text-slate-600">
                  {dim.comment}
                </p>
              </div>
            );
          })}
        </div>
      </section>

      {/* Depth Profile + Grounding Integrity */}
      <section className="grid gap-6 md:grid-cols-2">
        <div className="rounded-2xl border border-slate-200 bg-white p-6 shadow-xs">
          <h2 className="flex items-center gap-2 text-base font-bold text-slate-900">
            <Layers3 className="h-5 w-5 text-indigo-600" />
            回答深度画像（企业面试官的追问梯度）
          </h2>
          <p className="mt-1 text-xs text-slate-500">
            同样的知识点，能讲到哪一层决定你的评级：L1 背名词 → L2 讲机制 → L3 说边界 → L4 有工程与治理视角。
          </p>
          <div className="mt-4 space-y-3">
            {report.depthProfile.map((item) => {
              const pct = item.total > 0 ? Math.round((item.hit / item.total) * 100) : 0;
              return (
                <div key={item.level}>
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-semibold text-slate-800">{item.label}</span>
                    <span className="text-slate-500">
                      {item.hit} / {item.total} 个要点
                    </span>
                  </div>
                  <div className="mt-1 h-2 w-full overflow-hidden rounded-full bg-slate-100">
                    <div
                      className={`h-full rounded-full ${
                        pct >= 70
                          ? 'bg-emerald-500'
                          : pct >= 40
                          ? 'bg-indigo-500'
                          : 'bg-amber-500'
                      }`}
                      style={{ width: `${pct}%` }}
                    />
                  </div>
                </div>
              );
            })}
          </div>
          {(() => {
            const deepest = [...report.depthProfile]
              .reverse()
              .find((d) => d.total > 0 && d.hit / d.total >= 0.5);
            const blocked = report.depthProfile.find(
              (d) => d.total > 0 && d.hit / d.total < 0.4 && d.level >= 3
            );
            return (
              <div className="mt-4 rounded-xl bg-slate-50 p-3 text-xs leading-relaxed text-slate-700">
                {deepest ? (
                  <>
                    你目前稳定达到{' '}
                    <span className="font-semibold text-indigo-700">{deepest.label}</span>
                    。
                  </>
                ) : (
                  <>回答主要停在 L1/L2（名词与流程）层面。</>
                )}
                {blocked && (
                  <>
                    {' '}面试官会在「{blocked.label}」继续追问，这一层命中率只有{' '}
                    {Math.round((blocked.hit / blocked.total) * 100)}%。
                  </>
                )}
              </div>
            );
          })()}
        </div>

        <div className="rounded-2xl border border-slate-200 bg-white p-6 shadow-xs">
          <h2 className="flex items-center gap-2 text-base font-bold text-slate-900">
            <ShieldCheck className="h-5 w-5 text-emerald-600" />
            证据核验率（本产品的防幻觉机制）
          </h2>
          <p className="mt-1 text-xs text-slate-500">
            针对本轮加/减分证据片段的原文核验统计；逐题命中点与简历深挖命中点亦已同步绑定作答原句。
          </p>
          <div className="mt-4 grid grid-cols-4 gap-2 text-center">
            {(
              [
                ['verbatim', '逐字命中', 'text-emerald-700'],
                ['clause', '语义等价', 'text-sky-700'],
                ['fallback', '弱关联', 'text-slate-500'],
                ['none', '无作答', 'text-slate-400'],
              ] as const
            ).map(([key, label, color]) => (
              <div key={key} className="rounded-xl bg-slate-50 p-3">
                <div className={`text-xl font-bold ${color}`}>
                  {report.groundingStats[key]}
                </div>
                <div className="mt-0.5 text-[11px] text-slate-500">{label}</div>
              </div>
            ))}
          </div>
          <div className="mt-4 rounded-xl bg-emerald-50/60 p-3 text-xs leading-relaxed text-slate-700 ring-1 ring-emerald-100">
            {(() => {
              const { verbatim, clause, fallback, none } = report.groundingStats;
              const total = verbatim + clause + fallback + none;
              const verifiedRate = total > 0 ? Math.round(((verbatim + clause) / total) * 100) : 0;
              return (
                <>
                  本轮共 <span className="font-semibold">{total}</span> 条证据，
                  <span className="font-semibold text-emerald-700">{verifiedRate}%</span>{' '}
                  可在原文中定位到出处。
                  {fallback > 0 && (
                    <>
                      {' '}
                      其余 {fallback} 条为弱关联，已移入下方「仅供参考 · 未采信」折叠区，不作为加减分依据。
                    </>
                  )}
                </>
              );
            })()}
          </div>
        </div>
      </section>

      {/* Resume Deep Dive Review */}
      {report.resumeDeepDive && (
        <section className="rounded-2xl border border-sky-200 bg-white p-6 shadow-xs">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-4">
            <div className="flex items-center gap-2.5">
              <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-sky-50 text-sky-600">
                <FileText className="h-5 w-5" />
              </div>
              <div>
                <h2 className="text-base font-bold text-slate-900">
                  简历深挖（面试官顺着你简历问的题）
                </h2>
                <p className="text-xs text-slate-500">
                  共解析 {report.resumeDeepDive.itemCount} 条简历素材、生成{' '}
                  {report.resumeDeepDive.probePoolCount} 条预判追问，本轮真问{' '}
                  {report.resumeDeepDive.askedCount} 条
                  {report.resumeDeepDive.drillDownCount > 0
                    ? `、追问 ${report.resumeDeepDive.drillDownCount} 次`
                    : ''}
                  。不计入 100 分主分。
                </p>
              </div>
            </div>
            <span
              className={`rounded-xl px-3.5 py-1.5 text-sm font-bold text-white ${
                report.resumeDeepDive.hitRatio >= 0.75
                  ? 'bg-emerald-600'
                  : report.resumeDeepDive.hitRatio >= 0.45
                  ? 'bg-amber-500'
                  : 'bg-rose-600'
              }`}
            >
              得分点命中 {Math.round(report.resumeDeepDive.hitRatio * 100)}%
            </span>
          </div>

          <p className="mt-3 text-sm leading-relaxed text-slate-700">
            {report.resumeDeepDive.verdict}
          </p>

          <div className="mt-4 space-y-3">
            {report.resumeDeepDive.items.map((item, idx) => (
              <div
                key={`${item.probeId}-${idx}`}
                className="rounded-xl border border-slate-200 bg-slate-50/60 p-3.5"
              >
                <div className="flex flex-wrap items-start gap-2">
                  <span className="rounded-md bg-white px-1.5 py-0.5 text-[10px] font-semibold text-sky-700 ring-1 ring-sky-200">
                    {item.techLabel}
                  </span>
                  <p className="flex-1 text-sm font-medium leading-relaxed text-slate-900">
                    {item.question}
                  </p>
                </div>
                <p className="mt-1.5 text-[11px] leading-relaxed text-slate-500">
                  简历原文：{item.source}
                </p>
                <p className="mt-2 rounded-lg bg-white p-2 text-xs leading-relaxed text-slate-600">
                  <span className="font-semibold text-slate-500">你的原话：</span>
                  {item.answerExcerpt}
                </p>
                <div className="mt-2 flex flex-wrap gap-1.5">
                  {item.hitPoints.map((p) => {
                    const ev = item.hitPointEvidences?.find((h) => h.point === p);
                    return (
                      <span
                        key={p}
                        title={ev ? `原话：${ev.quote}` : undefined}
                        className="rounded-full bg-emerald-50 px-2 py-0.5 text-[10px] font-medium text-emerald-700 ring-1 ring-emerald-200"
                      >
                        ✓ {p}
                      </span>
                    );
                  })}
                  {item.missedPoints.map((p) => (
                    <span
                      key={p}
                      className="rounded-full bg-rose-50 px-2 py-0.5 text-[10px] font-medium text-rose-700 ring-1 ring-rose-200"
                    >
                      漏 {p}
                    </span>
                  ))}
                </div>
                {item.hitPointEvidences && item.hitPointEvidences.length > 0 && (
                  <div className="mt-1.5 space-y-0.5 text-[10px] text-emerald-800/80">
                    {item.hitPointEvidences.map((ev) => (
                      <div key={ev.point} className="truncate">
                        命中出处「{ev.point}」："{ev.quote}"
                      </div>
                    ))}
                  </div>
                )}
                {item.layer2Question && (
                  <div className="mt-2 rounded-lg bg-white p-2 text-xs leading-relaxed text-slate-600 ring-1 ring-slate-200">
                    <span className="font-semibold text-sky-700">第二层追问：</span>
                    {item.layer2Question}
                    {item.layer2AnswerExcerpt && (
                      <p className="mt-1 text-[11px] text-slate-500">
                        你的回应：{item.layer2AnswerExcerpt}
                        {item.layer2Hit === false && (
                          <span className="ml-1 text-rose-600">（这层没接住）</span>
                        )}
                      </p>
                    )}
                  </div>
                )}
                <p className="mt-2 text-[11px] leading-relaxed text-slate-500">
                  <span className="font-semibold text-slate-600">示范答法：</span>
                  {item.modelAnswer}
                </p>
              </div>
            ))}
          </div>

          {report.resumeDeepDive.nextActions.length > 0 && (
            <div className="mt-4 rounded-xl bg-sky-50/70 p-3.5">
              <h3 className="text-xs font-bold text-sky-900">下一轮改这三件事</h3>
              <ul className="mt-1.5 space-y-1">
                {report.resumeDeepDive.nextActions.map((action) => (
                  <li key={action} className="flex items-start gap-1.5 text-xs leading-relaxed text-sky-900/80">
                    <CornerDownRight className="mt-0.5 h-3 w-3 shrink-0" />
                    {action}
                  </li>
                ))}
              </ul>
            </div>
          )}
        </section>
      )}

      {/* Reverse Question Round Review */}
      {report.reverseQuestionReview && (
        <section className="rounded-2xl border border-rose-200 bg-white p-6 shadow-xs">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-4">
            <div className="flex items-center gap-2.5">
              <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-rose-50 text-rose-600">
                <HelpCircle className="h-5 w-5" />
              </div>
              <div>
                <h2 className="text-base font-bold text-slate-900">
                  反问环节评分（"你有什么想问我的？"）
                </h2>
                <p className="text-xs text-slate-500">
                  技术一面 90% 会问，且不计入 100 分主分——它是独立的岗位成熟度信号。
                </p>
              </div>
            </div>
            <span
              className={`rounded-xl px-3.5 py-1.5 text-sm font-bold text-white ${
                report.reverseQuestionReview.score >= 7
                  ? 'bg-emerald-600'
                  : report.reverseQuestionReview.score >= 4
                  ? 'bg-amber-500'
                  : 'bg-rose-600'
              }`}
            >
              {report.reverseQuestionReview.score} / {report.reverseQuestionReview.maxScore}
            </span>
          </div>

          <p className="mt-3 text-sm leading-relaxed text-slate-700">
            {report.reverseQuestionReview.verdict}
          </p>

          {report.reverseQuestionReview.answerText && (
            <blockquote className="mt-3 border-l-2 border-rose-300 pl-3 text-xs italic leading-relaxed text-slate-600">
              “{report.reverseQuestionReview.answerText}”
            </blockquote>
          )}

          <div className="mt-4 grid gap-3 sm:grid-cols-2">
            <div className="rounded-xl bg-emerald-50/60 p-3 ring-1 ring-emerald-100">
              <div className="text-xs font-bold text-emerald-800">你已经问到的角度</div>
              <div className="mt-1.5 flex flex-wrap gap-1.5">
                {report.reverseQuestionReview.hitCategories.length > 0 ? (
                  report.reverseQuestionReview.hitCategories.map((c) => (
                    <span
                      key={c}
                      className="rounded-full bg-white px-2.5 py-0.5 text-[11px] text-emerald-700 ring-1 ring-emerald-200"
                    >
                      {c}
                    </span>
                  ))
                ) : (
                  <span className="text-xs text-slate-500">暂未命中任何角度</span>
                )}
              </div>
            </div>
            <div className="rounded-xl bg-amber-50/60 p-3 ring-1 ring-amber-100">
              <div className="text-xs font-bold text-amber-900">还缺的角度</div>
              <div className="mt-1.5 flex flex-wrap gap-1.5">
                {report.reverseQuestionReview.missedCategories.length > 0 ? (
                  report.reverseQuestionReview.missedCategories.map((c) => (
                    <span
                      key={c}
                      className="rounded-full bg-white px-2.5 py-0.5 text-[11px] text-amber-800 ring-1 ring-amber-200"
                    >
                      {c}
                    </span>
                  ))
                ) : (
                  <span className="text-xs text-emerald-700">四个角度都覆盖到了</span>
                )}
              </div>
            </div>
          </div>

          {report.reverseQuestionReview.triggeredRedFlags.length > 0 && (
            <div className="mt-3 flex items-start gap-2 rounded-xl bg-rose-50 p-3 text-xs text-rose-700 ring-1 ring-rose-200">
              <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0" />
              <span>踩雷：{report.reverseQuestionReview.triggeredRedFlags.join('；')}</span>
            </div>
          )}

          <div className="mt-3 rounded-xl bg-indigo-50/50 p-3 text-xs leading-relaxed text-slate-700 ring-1 ring-indigo-100">
            <span className="font-semibold text-indigo-800">可直接背走的示范：</span>
            {report.reverseQuestionReview.modelAnswer}
          </div>
        </section>
      )}

      {/* Facial Expression & Demeanor Coaching (when camera was enabled) */}
      {report.facialCoaching && (
        <section className="rounded-2xl border border-indigo-200 bg-white p-6 shadow-xs">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-4">
            <div className="flex items-center gap-2.5">
              <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-indigo-50 text-indigo-600">
                <Camera className="h-5 w-5" />
              </div>
              <div>
                <h2 className="text-base font-bold text-slate-900">
                  AI 面部表情与面试仪态诊断
                </h2>
                <p className="text-xs text-slate-500">
                  基于本地端侧摄像头采样（覆盖 {report.facialCoaching.enabledQuestionsCount} 道作答题目，视频全程未上传）
                </p>
              </div>
            </div>

            <div className="flex items-center gap-2.5">
              <span className="rounded-full bg-indigo-50 px-3 py-1 text-xs font-semibold text-indigo-700 ring-1 ring-indigo-200">
                主状态：{report.facialCoaching.dominantExpression}
              </span>
              <span className="rounded-xl bg-slate-900 px-3.5 py-1.5 text-sm font-bold text-white">
                仪态分 {report.facialCoaching.composureScore} / 100
              </span>
            </div>
          </div>

          <div className="mt-4 grid gap-3 sm:grid-cols-4">
            <div className="rounded-xl bg-slate-50 p-3">
              <div className="text-xs text-slate-500">镜头注视率</div>
              <div className="mt-1 text-xl font-bold text-indigo-700">
                {report.facialCoaching.avgEyeContactPct}%
              </div>
            </div>
            <div className="rounded-xl bg-slate-50 p-3">
              <div className="text-xs text-slate-500">自然微笑占比</div>
              <div className="mt-1 text-xl font-bold text-emerald-600">
                {report.facialCoaching.avgSmilePct}%
              </div>
            </div>
            <div className="rounded-xl bg-slate-50 p-3">
              <div className="text-xs text-slate-500">紧张皱眉占比</div>
              <div
                className={`mt-1 text-xl font-bold ${
                  report.facialCoaching.avgTensionPct >= 25
                    ? 'text-amber-600'
                    : 'text-slate-900'
                }`}
              >
                {report.facialCoaching.avgTensionPct}%
              </div>
            </div>
            <div className="rounded-xl bg-slate-50 p-3">
              <div className="text-xs text-slate-500">姿态稳定度</div>
              <div className="mt-1 text-xl font-bold text-slate-900">
                {report.facialCoaching.avgHeadStability} / 100
              </div>
            </div>
          </div>

          {/* Per-Question Facial Timeline */}
          <div className="mt-4">
            <div className="text-xs font-semibold text-slate-700">
              逐题仪态波动时间轴
            </div>
            <div className="mt-2 grid gap-2.5 sm:grid-cols-5">
              {report.facialCoaching.perQuestionTimeline.map((item) => (
                <div
                  key={item.questionIndex}
                  className="rounded-xl border border-slate-200 bg-slate-50/70 p-2.5 text-xs"
                >
                  <div className="flex items-center justify-between gap-1">
                    <span className="font-bold text-slate-800">
                      Q{item.questionIndex}
                    </span>
                    <span className="rounded-full bg-white px-2 py-0.5 text-[10px] font-semibold text-indigo-700 ring-1 ring-slate-200">
                      {item.dominantState}
                    </span>
                  </div>
                  <div className="mt-1 text-[11px] text-slate-500">{item.stage}</div>
                  <div className="mt-2 space-y-1 text-[11px] text-slate-600">
                    <div>注视 {item.eyeContactPct}%</div>
                    <div>紧张 {item.tensionPct}%</div>
                  </div>
                </div>
              ))}
            </div>
          </div>

          <div className="mt-4 grid gap-4 sm:grid-cols-2">
            <div className="rounded-xl bg-emerald-50/60 p-3.5 ring-1 ring-emerald-100">
              <div className="text-xs font-bold text-emerald-800">仪态亮点</div>
              <ul className="mt-1.5 space-y-1 text-xs leading-relaxed text-slate-700">
                {report.facialCoaching.strengths.map((s, i) => (
                  <li key={i}>• {s}</li>
                ))}
              </ul>
            </div>
            <div className="rounded-xl bg-amber-50/60 p-3.5 ring-1 ring-amber-100">
              <div className="text-xs font-bold text-amber-900">镜头表达建议</div>
              {report.facialCoaching.improvements.length === 0 ? (
                <p className="mt-1.5 text-xs text-emerald-700">
                  全程镜头表现稳定自然，继续保持！
                </p>
              ) : (
                <ul className="mt-1.5 space-y-1 text-xs leading-relaxed text-slate-700">
                  {report.facialCoaching.improvements.map((imp, i) => (
                    <li key={i}>• {imp}</li>
                  ))}
                </ul>
              )}
            </div>
          </div>
        </section>
      )}

      {/* Evidence Grounded Highlights & Deductions */}
      <section className="grid gap-6 md:grid-cols-2">
        {/* Highlights */}
        <div className="rounded-2xl border border-emerald-200 bg-white p-6 shadow-xs">
          <div className="flex items-center gap-2">
            <CheckCircle2 className="h-5 w-5 text-emerald-600" />
            <h2 className="text-base font-bold text-slate-900">
              加分项证据（引用你的原话）
            </h2>
          </div>
          <div className="mt-4 space-y-4">
            {report.highlights.length === 0 ? (
              <p className="text-xs text-slate-500">本轮暂无显著加分原话片段。</p>
            ) : (
              report.highlights.map((item, idx) => (
                <div
                  key={idx}
                  className="rounded-xl border border-emerald-100 bg-emerald-50/50 p-4"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-bold text-emerald-800">
                      {item.point}
                    </span>
                    <GroundingBadge
                      grounding={item.grounding}
                      verified={item.verified}
                      questionIndex={item.questionIndex}
                      turnKind={item.turnKind}
                    />
                  </div>
                  <blockquote className="mt-2 flex items-start gap-2 border-l-2 border-emerald-400 pl-3 text-xs italic leading-relaxed text-slate-700">
                    <Quote className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-500" />
                    <span>“{item.quote}”</span>
                  </blockquote>
                  <p className="mt-2 text-xs leading-relaxed text-slate-600">
                    {item.explanation}
                  </p>
                </div>
              ))
            )}
          </div>
        </div>

        {/* Deductions */}
        <div className="rounded-2xl border border-amber-200 bg-white p-6 shadow-xs">
          <div className="flex items-center gap-2">
            <AlertTriangle className="h-5 w-5 text-amber-600" />
            <h2 className="text-base font-bold text-slate-900">
              减分项 / 红线证据（附改写方向）
            </h2>
          </div>
          <div className="mt-4 space-y-4">
            {report.deductions.length === 0 ? (
              <div className="rounded-xl bg-emerald-50 p-4 text-xs text-emerald-700">
                本轮未触发明显减分红线，表现非常稳健！
              </div>
            ) : (
              report.deductions.map((item, idx) => (
                <div
                  key={idx}
                  className="rounded-xl border border-amber-100 bg-amber-50/50 p-4"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-bold text-amber-900">
                      {item.point}
                    </span>
                    <GroundingBadge
                      grounding={item.grounding}
                      verified={item.verified}
                      questionIndex={item.questionIndex}
                      turnKind={item.turnKind}
                    />
                  </div>
                  <blockquote className="mt-2 flex items-start gap-2 border-l-2 border-amber-400 pl-3 text-xs italic leading-relaxed text-slate-700">
                    <Quote className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-500" />
                    <span>“{item.quote}”</span>
                  </blockquote>
                  <p className="mt-2 text-xs leading-relaxed text-slate-700">
                    {item.explanation}
                  </p>
                  {item.suggestedRewrite && (
                    <div className="mt-2.5 rounded-lg bg-white p-2.5 text-xs text-slate-700 ring-1 ring-amber-200/70">
                      <span className="font-semibold text-indigo-700">
                        改写建议：
                      </span>
                      {item.suggestedRewrite}
                    </div>
                  )}
                </div>
              ))
            )}
          </div>
        </div>
      </section>

      {(report.unverifiedEvidences?.length ?? 0) > 0 && (
        <details className="rounded-2xl border border-slate-200 bg-slate-50/80 p-4 text-xs text-slate-600">
          <summary className="cursor-pointer select-none font-semibold text-slate-700">
            仅供参考 · 未采信片段（{report.unverifiedEvidences.length} 条，未通过原文核验，不计入加减分）
          </summary>
          <div className="mt-3 space-y-2.5">
            {report.unverifiedEvidences.map((item, idx) => (
              <div
                key={idx}
                className="rounded-xl border border-slate-200 bg-white p-3"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="font-semibold text-slate-700">{item.point}</span>
                  <GroundingBadge
                    grounding={item.grounding}
                    verified={item.verified}
                    questionIndex={item.questionIndex}
                    turnKind={item.turnKind}
                  />
                </div>
                <p className="mt-1 italic text-slate-500">最接近原句：“{item.quote}”</p>
                <p className="mt-1 text-slate-600">{item.explanation}</p>
              </div>
            ))}
          </div>
        </details>
      )}

      {/* Next Actions */}
      <section className="rounded-2xl border border-indigo-200 bg-indigo-50/40 p-6">
        <h2 className="flex items-center gap-2 text-base font-bold text-slate-900">
          <Sparkles className="h-5 w-5 text-indigo-600" />
          下一轮训练行动清单
        </h2>
        <ul className="mt-3 space-y-2">
          {report.nextActions.map((action, idx) => (
            <li
              key={idx}
              className="flex items-start gap-2.5 text-sm leading-relaxed text-slate-700"
            >
              <span className="mt-0.5 inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-indigo-600 text-xs font-semibold text-white">
                {idx + 1}
              </span>
              <span>{action}</span>
            </li>
          ))}
        </ul>
      </section>

      {/* Per-Question Deep Dive */}
      <section className="rounded-2xl border border-slate-200 bg-white p-6 shadow-xs">
        <h2 className="text-base font-bold text-slate-900">
          逐题复盘与参考答题骨架（Q1 – Q5）
        </h2>
        <div className="mt-4 space-y-3">
          {report.questionReviews.map((qr) => {
            const expanded = expandedQuestions.includes(qr.questionIndex);
            return (
              <div
                key={qr.questionIndex}
                className="overflow-hidden rounded-xl border border-slate-200"
              >
                <button
                  type="button"
                  onClick={() => toggleQuestion(qr.questionIndex)}
                  className="flex w-full items-center justify-between gap-3 bg-slate-50/70 px-4 py-3 text-left transition hover:bg-slate-100/70"
                >
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="rounded-md bg-indigo-100 px-2 py-0.5 text-xs font-bold text-indigo-700">
                      Q{qr.questionIndex} · {qr.stage}
                    </span>
                    <span className="text-sm font-semibold text-slate-900">
                      {qr.questionTitle}
                    </span>
                  </div>
                  <div className="flex items-center gap-3">
                    <span className="text-sm font-bold text-slate-800">
                      {qr.score} / {qr.maxScore}
                    </span>
                    {expanded ? (
                      <ChevronUp className="h-4 w-4 text-slate-500" />
                    ) : (
                      <ChevronDown className="h-4 w-4 text-slate-500" />
                    )}
                  </div>
                </button>

                {expanded && (
                  <div className="space-y-3 border-t border-slate-200 p-4 text-xs">
                    <div>
                      <div className="font-semibold text-slate-700">你的回答摘要：</div>
                      <p className="mt-1 rounded-lg bg-slate-50 p-2.5 leading-relaxed text-slate-600">
                        {qr.answerExcerpt || '（无内容）'}
                      </p>
                    </div>

                    <div className="grid gap-3 sm:grid-cols-2">
                      <div>
                        <div className="font-semibold text-emerald-700">
                          命中得分点：
                        </div>
                        <div className="mt-1.5 flex flex-wrap gap-1.5">
                          {qr.hitPoints.length > 0 ? (
                            qr.hitPoints.map((hp, i) => {
                              const ev = qr.hitPointEvidences?.find((h) => h.point === hp);
                              return (
                                <span
                                  key={i}
                                  title={ev ? `原话出处：${ev.quote}` : undefined}
                                  className="rounded-full bg-emerald-50 px-2.5 py-0.5 text-emerald-700 ring-1 ring-emerald-200"
                                >
                                  {hp}
                                </span>
                              );
                            })
                          ) : (
                            <span className="text-slate-400">暂未命中预设关键词</span>
                          )}
                        </div>
                        {qr.hitPointEvidences && qr.hitPointEvidences.length > 0 && (
                          <div className="mt-1.5 space-y-0.5 text-[11px] text-emerald-800/80">
                            {qr.hitPointEvidences.map((ev) => (
                              <div key={ev.point} className="truncate">
                                出处「{ev.point}」：“{ev.quote}”
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                      <div>
                        <div className="font-semibold text-amber-700">
                          遗漏得分点：
                        </div>
                        <div className="mt-1.5 flex flex-wrap gap-1.5">
                          {qr.missedPoints.length > 0 ? (
                            qr.missedPoints.map((mp, i) => (
                              <span
                                key={i}
                                className="rounded-full bg-amber-50 px-2.5 py-0.5 text-amber-800 ring-1 ring-amber-200"
                              >
                                {mp}
                              </span>
                            ))
                          ) : (
                            <span className="text-emerald-600">核心得分点已全覆盖</span>
                          )}
                        </div>
                      </div>
                    </div>

                    <div className="rounded-xl bg-indigo-50/50 p-3 ring-1 ring-indigo-100">
                      <div className="font-semibold text-indigo-800">
                        高分参考答题骨架：
                      </div>
                      <p className="mt-1 leading-relaxed text-slate-700">
                        {qr.referenceSkeleton}
                      </p>
                    </div>

                    {qr.followUps.length > 0 && (
                      <div className="space-y-2">
                        <div className="flex items-center gap-1.5 font-semibold text-amber-800">
                          <CornerDownRight className="h-3.5 w-3.5" />
                          本题触发了 {qr.followUps.length} 次追问
                        </div>
                        {qr.followUps.map((fu) => (
                          <div
                            key={fu.followUpId}
                            className="rounded-xl border border-amber-200 bg-amber-50/40 p-3"
                          >
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <span className="font-semibold text-amber-900">
                                {fu.label}
                              </span>
                              <div className="flex items-center gap-2">
                                {fu.premiseCorrected && (
                                  <span className="rounded-full bg-sky-100 px-2 py-0.5 text-[11px] font-semibold text-sky-800 ring-1 ring-sky-200">
                                    前提已纠正
                                  </span>
                                )}
                                <span className="rounded-full bg-white px-2 py-0.5 text-[11px] text-amber-800 ring-1 ring-amber-200">
                                  {DEPTH_LABELS[fu.depth]}
                                </span>
                                <span className="font-bold text-slate-800">
                                  {fu.score} / {fu.maxScore}
                                </span>
                              </div>
                            </div>
                            <p className="mt-1.5 text-slate-700">追问：{fu.prompt}</p>
                            <p className="mt-1 rounded-lg bg-white/80 p-2 text-slate-600">
                              你的回答：{fu.answerExcerpt || '（无内容）'}
                            </p>
                            {fu.missedPoints.length > 0 && (
                              <div className="mt-1.5 flex flex-wrap gap-1.5">
                                {fu.missedPoints.map((mp, i) => (
                                  <span
                                    key={i}
                                    className="rounded-full bg-amber-100 px-2 py-0.5 text-amber-900"
                                  >
                                    漏：{mp}
                                  </span>
                                ))}
                              </div>
                            )}
                            <div className="mt-2 rounded-lg bg-white p-2 text-slate-700 ring-1 ring-amber-200/70">
                              <span className="font-semibold text-indigo-700">
                                被追问时这样说：
                              </span>
                              {fu.modelAnswer}
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </section>

      {/* Pilot User Feedback Card (For Creator Track Validation) */}
      <section className="rounded-2xl border border-slate-200 bg-white p-6 shadow-xs">
        <div className="flex items-center gap-2">
          <MessageSquarePlus className="h-5 w-5 text-indigo-600" />
          <h2 className="text-base font-bold text-slate-900">
            1 分钟内测反馈（帮助持续打磨）
          </h2>
        </div>
        <p className="mt-1 text-xs text-slate-500">
          你的真实反馈会沉淀到「进步档案」导出表里，直接用于产品优化与内测效果统计。
        </p>

        <form onSubmit={(e) => void handleFeedbackSubmit(e)} className="mt-4 space-y-4">
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="rounded-xl bg-slate-50 p-3">
              <RatingStars
                label="评分证据准确度"
                value={accuracyRating}
                onChange={setAccuracyRating}
              />
            </div>
            <div className="rounded-xl bg-slate-50 p-3">
              <RatingStars
                label="对面试备考帮助度"
                value={helpfulnessRating}
                onChange={setHelpfulnessRating}
              />
            </div>
          </div>

          <textarea
            rows={2}
            value={comment}
            onChange={(e) => setComment(e.target.value)}
            placeholder="欢迎吐槽或建议：哪道题很真实？还希望新增哪个岗位或功能？"
            className="w-full rounded-xl border border-slate-300 p-3 text-xs text-slate-900 outline-none focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/20"
          />

          {feedbackError && (
            <p className="text-xs text-rose-600">{feedbackError}</p>
          )}

          <div className="flex items-center justify-between gap-3">
            {feedbackSuccess ? (
              <span className="text-xs font-medium text-emerald-700">
                已保存本次内测反馈，感谢支持！
              </span>
            ) : (
              <span className="text-xs text-slate-400">可随时修改并重新提交</span>
            )}
            <button
              type="submit"
              disabled={savingFeedback}
              className="rounded-xl bg-slate-900 px-4 py-2 text-xs font-semibold text-white transition hover:bg-slate-800 disabled:bg-slate-400"
            >
              {savingFeedback ? '保存中...' : feedbackSuccess ? '更新反馈' : '提交内测反馈'}
            </button>
          </div>
        </form>
      </section>
    </div>
  );
}
