import { useMemo } from 'react';
import {
  Download,
  FileSpreadsheet,
  TrendingUp,
  Play,
  Eye,
  Award,
} from 'lucide-react';
import type { InterviewSession } from '../../shared/types.ts';

interface ProgressHistoryProps {
  sessions: InterviewSession[];
  candidateFilter: string;
  onCandidateFilterChange: (name: string) => void;
  onOpenSession: (sessionId: string) => void;
  onStartNew: () => void;
}

function ScoreTrendChart({ completed }: { completed: InterviewSession[] }) {
  const chronological = [...completed].sort((a, b) =>
    a.createdAt.localeCompare(b.createdAt)
  );
  if (chronological.length === 0) {
    return (
      <div className="flex h-44 items-center justify-center rounded-xl bg-slate-50 text-xs text-slate-500">
        完成至少 1 轮模拟面试后，这里将展示你的分数进步曲线
      </div>
    );
  }

  const width = 640;
  const height = 180;
  const padX = 44;
  const padY = 24;
  const plotW = width - padX * 2;
  const plotH = height - padY * 2;

  const points = chronological.map((s, idx) => {
    const score = s.report?.overallScore ?? 0;
    const x =
      chronological.length === 1
        ? padX + plotW / 2
        : padX + (idx / (chronological.length - 1)) * plotW;
    const y = padY + ((100 - score) / 100) * plotH;
    return { x, y, score, label: `第${idx + 1}轮` };
  });

  const passY = padY + ((100 - 70) / 100) * plotH;
  const pathD = points
    .map((p, i) => `${i === 0 ? 'M' : 'L'} ${p.x.toFixed(1)} ${p.y.toFixed(1)}`)
    .join(' ');

  return (
    <div className="w-full overflow-x-auto">
      <svg
        viewBox={`0 0 ${width} ${height}`}
        className="h-44 w-full min-w-[420px]"
        role="img"
        aria-label="模拟面试分数变化趋势图"
      >
        {/* Grid lines */}
        {[0, 50, 70, 100].map((tick) => {
          const y = padY + ((100 - tick) / 100) * plotH;
          const isPass = tick === 70;
          return (
            <g key={tick}>
              <line
                x1={padX}
                y1={y}
                x2={width - padX}
                y2={y}
                stroke={isPass ? '#10b981' : '#e2e8f0'}
                strokeDasharray={isPass ? '5 4' : undefined}
                strokeWidth={isPass ? 1.5 : 1}
              />
              <text
                x={padX - 8}
                y={y + 4}
                textAnchor="end"
                className={`text-[10px] ${
                  isPass ? 'fill-emerald-600 font-semibold' : 'fill-slate-400'
                }`}
              >
                {tick}
              </text>
            </g>
          );
        })}

        <text
          x={width - padX}
          y={passY - 5}
          textAnchor="end"
          className="fill-emerald-600 text-[10px] font-medium"
        >
          实习通过线 70 分
        </text>

        {points.length > 1 && (
          <path
            d={pathD}
            fill="none"
            stroke="#4f46e5"
            strokeWidth={2.5}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        )}

        {points.map((p, idx) => (
          <g key={idx}>
            <circle
              cx={p.x}
              cy={p.y}
              r={5}
              fill="#4f46e5"
              stroke="#ffffff"
              strokeWidth={2}
            />
            <text
              x={p.x}
              y={p.y - 10}
              textAnchor="middle"
              className="fill-slate-800 text-[11px] font-bold"
            >
              {p.score}
            </text>
            <text
              x={p.x}
              y={height - 4}
              textAnchor="middle"
              className="fill-slate-500 text-[10px]"
            >
              {p.label}
            </text>
          </g>
        ))}
      </svg>
    </div>
  );
}

export function ProgressHistory({
  sessions,
  candidateFilter,
  onCandidateFilterChange,
  onOpenSession,
  onStartNew,
}: ProgressHistoryProps) {
  const filtered = useMemo(() => {
    const kw = candidateFilter.trim().toLowerCase();
    if (!kw) return sessions;
    return sessions.filter((s) =>
      s.candidateName.toLowerCase().includes(kw)
    );
  }, [sessions, candidateFilter]);

  const completed = useMemo(
    () => filtered.filter((s) => s.status === 'completed' && s.report),
    [filtered]
  );

  const stats = useMemo(() => {
    if (completed.length === 0) {
      return { bestScore: '-', latestDelta: '-', passCount: 0 };
    }
    const scores = completed.map((s) => s.report!.overallScore);
    const bestScore = Math.max(...scores);
    const passCount = scores.filter((s) => s >= 70).length;
    const latest = completed[0];
    const d = latest.progress?.scoreDeltaFromBaseline;
    const latestDelta =
      d === undefined ? '首轮基线' : `${d >= 0 ? '+' : ''}${d} 分`;
    return { bestScore, latestDelta, passCount };
  }, [completed]);

  return (
    <div className="mx-auto max-w-5xl space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-slate-200 bg-white p-5 shadow-xs">
        <div>
          <h1 className="text-xl font-bold text-slate-900">
            模拟面试进步档案 & 内测统计导出
          </h1>
          <p className="mt-1 text-xs text-slate-500">
            记录每一次 5 题练习的分数跃迁，并支持一键导出 CSV/JSON 用于赛道真实用户验证汇报。
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <a
            href="/api/analytics/export?format=csv"
            download="ai-mock-interview-pilot.csv"
            className="inline-flex items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 transition hover:bg-slate-50"
          >
            <FileSpreadsheet className="h-4 w-4 text-emerald-600" />
            导出 CSV（Excel）
          </a>
          <a
            href="/api/analytics/export?format=json"
            download="ai-mock-interview-pilot.json"
            className="inline-flex items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 transition hover:bg-slate-50"
          >
            <Download className="h-4 w-4 text-indigo-600" />
            导出 JSON 汇总
          </a>
        </div>
      </div>

      {/* KPI Row */}
      <div className="grid gap-4 sm:grid-cols-4">
        <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-xs">
          <div className="text-xs text-slate-500">已完成场次</div>
          <div className="mt-1 text-2xl font-bold text-slate-900">
            {completed.length} 场
          </div>
        </div>
        <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-xs">
          <div className="text-xs text-slate-500">最高得分</div>
          <div className="mt-1 text-2xl font-bold text-indigo-700">
            {stats.bestScore}
          </div>
        </div>
        <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-xs">
          <div className="text-xs text-slate-500">最新较首轮提分</div>
          <div className="mt-1 flex items-center gap-1 text-2xl font-bold text-emerald-600">
            <TrendingUp className="h-5 w-5" />
            {stats.latestDelta}
          </div>
        </div>
        <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-xs">
          <div className="text-xs text-slate-500">达到通过线场次</div>
          <div className="mt-1 flex items-center gap-1 text-2xl font-bold text-slate-900">
            <Award className="h-5 w-5 text-amber-500" />
            {stats.passCount} / {completed.length}
          </div>
        </div>
      </div>

      {/* Filter + Trend Chart */}
      <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-sm font-bold text-slate-900">分数成长曲线</h2>
          <input
            type="text"
            value={candidateFilter}
            onChange={(e) => onCandidateFilterChange(e.target.value)}
            placeholder="按同学昵称筛选（留空看全部）"
            className="w-60 rounded-xl border border-slate-300 px-3 py-1.5 text-xs outline-none focus:border-indigo-500"
          />
        </div>
        <ScoreTrendChart completed={completed} />
      </div>

      {/* Session List */}
      <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs">
        <div className="mb-3 flex items-center justify-between">
          <h2 className="text-sm font-bold text-slate-900">历史模拟记录</h2>
          <button
            type="button"
            onClick={onStartNew}
            className="text-xs font-semibold text-indigo-600 hover:text-indigo-700"
          >
            + 发起新一轮面试
          </button>
        </div>

        {filtered.length === 0 ? (
          <div className="rounded-xl bg-slate-50 p-8 text-center text-xs text-slate-500">
            暂无匹配的模拟面试记录，点击右上角去开一轮 5 题训练吧。
          </div>
        ) : (
          <div className="divide-y divide-slate-100">
            {filtered.map((s) => {
              const score = s.report?.overallScore;
              const delta = s.progress?.scoreDeltaFromPrevious;
              return (
                <div
                  key={s.id}
                  className="flex flex-wrap items-center justify-between gap-3 py-3.5"
                >
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-sm font-semibold text-slate-900">
                        {s.roleName}
                      </span>
                      <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[11px] text-slate-600">
                        {s.candidateName}
                      </span>
                      {s.status === 'completed' ? (
                        <span className="rounded-full bg-indigo-50 px-2 py-0.5 text-[11px] font-medium text-indigo-700">
                          第 {s.progress?.attemptNumber ?? 1} 轮 · 已出报告
                        </span>
                      ) : (
                        <span className="rounded-full bg-amber-50 px-2 py-0.5 text-[11px] font-medium text-amber-700">
                          进行中（第 {s.currentQuestionIndex}/5 题）
                        </span>
                      )}
                    </div>
                    <div className="text-xs text-slate-400">
                      {new Date(s.createdAt).toLocaleString('zh-CN')}
                      {s.feedback && ` · 已提交内测反馈（${s.feedback.helpfulnessRating}★）`}
                    </div>
                  </div>

                  <div className="flex items-center gap-4">
                    {score !== undefined && (
                      <div className="text-right">
                        <div className="text-lg font-bold text-slate-900">
                          {score} 分
                        </div>
                        {delta !== undefined && (
                          <div
                            className={`text-[11px] font-semibold ${
                              delta > 0
                                ? 'text-emerald-600'
                                : delta < 0
                                ? 'text-rose-600'
                                : 'text-slate-400'
                            }`}
                          >
                            {delta > 0 ? `+${delta} 分` : `${delta} 分`}
                          </div>
                        )}
                      </div>
                    )}

                    <button
                      type="button"
                      onClick={() => onOpenSession(s.id)}
                      className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 px-3 py-1.5 text-xs font-semibold text-slate-700 transition hover:bg-slate-100"
                    >
                      {s.status === 'completed' ? (
                        <>
                          <Eye className="h-3.5 w-3.5" />
                          看报告
                        </>
                      ) : (
                        <>
                          <Play className="h-3.5 w-3.5" />
                          继续答题
                        </>
                      )}
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
