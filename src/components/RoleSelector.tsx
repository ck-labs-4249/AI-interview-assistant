import { useMemo, useRef, useState } from 'react';
import {
  Shield,
  Sparkles,
  UserCheck,
  ArrowRight,
  CheckCircle2,
  Layers,
  FileText,
  Upload,
  Trash2,
  ListChecks,
  ShieldAlert,
  ChevronDown,
  ChevronUp,
} from 'lucide-react';
import type { RoleSummary } from '../../shared/types.ts';
import { buildResumeProfile, PROBES_PER_INTERVIEW } from '../../shared/resumeProbe.ts';

export interface ResumeDraft {
  text: string;
  fileName?: string;
}

interface RoleSelectorProps {
  roles: RoleSummary[];
  selectedRoleId: string;
  onSelectRole: (roleId: string) => void;
  candidateName: string;
  onCandidateNameChange: (name: string) => void;
  onStartInterview: () => void;
  loading: boolean;
  error: string | null;
  resume: ResumeDraft;
  onResumeChange: (draft: ResumeDraft) => void;
}

const ACCEPTED_HINT = '.txt / .md / .json 直接读；PDF、Word 请打开后复制文字粘贴进来';

function ResumeIntake({
  resume,
  onResumeChange,
  roleId,
  roleName,
}: {
  resume: ResumeDraft;
  onResumeChange: (draft: ResumeDraft) => void;
  roleId: string;
  roleName: string;
}) {
  const [open, setOpen] = useState(false);
  const [showAll, setShowAll] = useState(false);
  const [fileError, setFileError] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement | null>(null);

  const profile = useMemo(
    () =>
      resume.text.trim().length >= 20
        ? buildResumeProfile(resume.text, {
            roleId,
            roleName,
            ...(resume.fileName ? { sourceName: resume.fileName } : {}),
          })
        : null,
    [resume.text, resume.fileName, roleId, roleName]
  );

  const probes = profile?.probes ?? [];
  const visible = showAll ? probes : probes.slice(0, 3);

  const handleFile = async (file: File | undefined) => {
    if (!file) return;
    setFileError(null);
    if (/\.(pdf|docx?|png|jpe?g)$/i.test(file.name)) {
      setFileError('这个格式没法直接读取：请在 Word/PDF 里全选复制，粘贴到下面的输入框。');
      return;
    }
    try {
      const text = await file.text();
      onResumeChange({ text, fileName: file.name });
      setOpen(true);
    } catch {
      setFileError('文件读取失败，直接复制粘贴内容也可以。');
    }
  };

  return (
    <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs">
      <div className="flex items-start justify-between gap-2">
        <div>
          <h2 className="flex items-center gap-1.5 text-sm font-semibold text-slate-800">
            <FileText className="h-4 w-4 text-indigo-600" />
            2. 上传简历（可选，但强烈建议）
          </h2>
          <p className="mt-1 text-xs leading-relaxed text-slate-500">
            面试官会<b className="text-slate-700">照着你简历里的技术点提问，并顺着你的回答再追一层</b>。
            只用来出题，不评价、不修改你的简历。
          </p>
        </div>
        {probes.length > 0 && (
          <span className="shrink-0 rounded-full bg-emerald-50 px-2.5 py-0.5 text-[11px] font-semibold text-emerald-700 ring-1 ring-emerald-200">
            已解析 {probes.length} 题
          </span>
        )}
      </div>

      <textarea
        rows={open ? 6 : 3}
        value={resume.text}
        onChange={(e) => onResumeChange({ text: e.target.value, fileName: resume.fileName })}
        placeholder={
          '把简历里的「项目 / 实习 / 技能」几段粘贴进来，例如：\n- 2024.09 校内靶场：用 DVWA 练过 SQL 注入与 XSS，写过复现报告\n- 在 XX 安服实习，参与 3 个等保测评项目的差距分析'
        }
        className="mt-3 w-full resize-y rounded-xl border border-slate-300 p-3 text-xs leading-relaxed text-slate-900 outline-none transition focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/20"
      />

      <div className="mt-2 flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={() => fileRef.current?.click()}
          className="inline-flex items-center gap-1.5 rounded-lg bg-slate-100 px-2.5 py-1.5 text-xs font-medium text-slate-700 transition hover:bg-slate-200"
        >
          <Upload className="h-3.5 w-3.5" />
          选择文件
        </button>
        <input
          ref={fileRef}
          type="file"
          accept=".txt,.md,.markdown,.json,.csv,text/plain"
          className="hidden"
          onChange={(e) => void handleFile(e.target.files?.[0])}
        />
        {resume.text.trim().length > 0 && (
          <button
            type="button"
            onClick={() => {
              onResumeChange({ text: '' });
              setOpen(false);
            }}
            className="inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-medium text-slate-500 transition hover:bg-slate-100 hover:text-rose-600"
          >
            <Trash2 className="h-3.5 w-3.5" />
            清除
          </button>
        )}
        <span className="text-[11px] text-slate-400">{ACCEPTED_HINT}</span>
      </div>

      {fileError && <p className="mt-2 text-xs text-amber-700">{fileError}</p>}

      {profile && (
        <div className="mt-3 space-y-2.5 rounded-xl bg-slate-50 p-3">
          <div className="flex flex-wrap items-center gap-2 text-[11px] text-slate-600">
            <span className="rounded-full bg-white px-2 py-0.5 ring-1 ring-slate-200">
              识别 {profile.itemCount} 条素材
            </span>
            <span className="rounded-full bg-white px-2 py-0.5 ring-1 ring-slate-200">
              生成 {probes.length} 条预判追问
            </span>
            <span className="rounded-full bg-indigo-50 px-2 py-0.5 text-indigo-700 ring-1 ring-indigo-200">
              本轮会问 {Math.min(PROBES_PER_INTERVIEW, probes.length)} 条
            </span>
            {profile.note && (
              <span className="inline-flex items-center gap-1 text-slate-500">
                <ShieldAlert className="h-3 w-3" />
                {profile.note}
              </span>
            )}
          </div>

          {probes.length > 0 && (
            <div>
              <div className="flex items-center justify-between">
                <span className="flex items-center gap-1 text-[11px] font-semibold text-slate-700">
                  <ListChecks className="h-3.5 w-3.5 text-indigo-600" />
                  简历技术点预热方向（本轮将按岗位随机深挖其中 {Math.min(PROBES_PER_INTERVIEW, probes.length)} 项）
                </span>
                {probes.length > 3 && (
                  <button
                    type="button"
                    onClick={() => setShowAll((v) => !v)}
                    className="inline-flex items-center gap-0.5 text-[11px] font-medium text-indigo-600 hover:underline"
                  >
                    {showAll ? '收起' : `展开全部 ${probes.length} 条`}
                    {showAll ? (
                      <ChevronUp className="h-3 w-3" />
                    ) : (
                      <ChevronDown className="h-3 w-3" />
                    )}
                  </button>
                )}
              </div>
              <ol className="mt-1.5 space-y-1.5">
                {visible.map((probe, idx) => (
                  <li key={probe.id} className="flex items-start gap-2 text-[11px] leading-relaxed">
                    <span className="mt-0.5 inline-flex h-4 w-4 shrink-0 items-center justify-center rounded-full bg-indigo-100 font-semibold text-indigo-700">
                      {idx + 1}
                    </span>
                    <div className="text-slate-600">
                      <span className="mr-1 rounded bg-white px-1 py-0.5 text-[10px] font-semibold text-slate-500 ring-1 ring-slate-200">
                        {probe.techLabel}
                      </span>
                      {probe.question.length > 96
                        ? `${probe.question.slice(0, 96)}…`
                        : probe.question}
                    </div>
                  </li>
                ))}
              </ol>
            </div>
          )}

          <details className="text-[11px] text-slate-500">
            <summary className="cursor-pointer select-none">
              系统读到的内容（已脱敏，仅本地展示）
            </summary>
            <p className="mt-1 whitespace-pre-wrap rounded-lg bg-white p-2 leading-relaxed text-slate-600">
              {profile.redactedPreview}
            </p>
          </details>
        </div>
      )}
    </div>
  );
}

export function RoleSelector({
  roles,
  selectedRoleId,
  onSelectRole,
  candidateName,
  onCandidateNameChange,
  onStartInterview,
  loading,
  error,
  resume,
  onResumeChange,
}: RoleSelectorProps) {
  const activeRole = roles.find((r) => r.id === selectedRoleId) ?? roles[0];

  const resumeProbeCount = useMemo(() => {
    if (resume.text.trim().length < 20) return 0;
    return buildResumeProfile(resume.text, {
      roleId: activeRole?.id ?? '',
      roleName: activeRole?.name ?? '',
    }).probes.length;
  }, [resume.text, activeRole?.id, activeRole?.name]);

  return (
    <div className="space-y-6">
      {/* Hero Banner */}
      <section className="rounded-2xl border border-slate-200 bg-gradient-to-br from-slate-900 via-slate-800 to-indigo-950 p-6 text-white shadow-sm sm:p-8">
        <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="space-y-2">
            <div className="inline-flex items-center gap-1.5 rounded-full bg-indigo-500/20 px-3 py-1 text-xs font-medium text-indigo-200 ring-1 ring-indigo-400/30">
              <Sparkles className="h-3.5 w-3.5" />
              面试前练出来 · 带原文证据量化进步
            </div>
            <h1 className="text-2xl font-bold tracking-tight sm:text-3xl">
              信息安全技术应用 · AI 模拟面试官
            </h1>
            <p className="max-w-2xl text-sm text-slate-300 leading-relaxed">
              聚焦信息安全技术应用面试前高强度实训：选定目标岗位，完成 5 道真实面经高频题 +
              面试官临场追问 + 反问环节，立即获得逐句绑定你原话的「加/减分证据报告」与深度画像，反复二刷量化提分。
            </p>
          </div>
          <div className="shrink-0 rounded-xl bg-white/10 p-4 backdrop-blur-sm ring-1 ring-white/15">
            <div className="text-xs text-slate-300">一轮时长</div>
            <div className="mt-0.5 text-2xl font-bold">5 主线 + 追问 / 约 10–15 分钟</div>
            <div className="mt-1 text-xs text-emerald-300">实习通过线：70 / 100 分</div>
          </div>
        </div>
      </section>

      {/* Main Grid */}
      <div className="grid gap-6 lg:grid-cols-12">
        {/* Left: Candidate & Role Selection */}
        <div className="space-y-4 lg:col-span-5">
          <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs">
            <label
              htmlFor="candidate-name"
              className="block text-sm font-semibold text-slate-800"
            >
              你的昵称 / 学号（用于追踪多轮进步曲线）
            </label>
            <input
              id="candidate-name"
              type="text"
              value={candidateName}
              onChange={(e) => onCandidateNameChange(e.target.value)}
              placeholder="例如：信安2201-张三"
              className="mt-2 w-full rounded-xl border border-slate-300 px-3.5 py-2.5 text-sm text-slate-900 outline-none transition focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/20"
            />
            <p className="mt-1.5 text-xs text-slate-500">
              使用同一昵称再次练习相同岗位，系统会自动计算「本轮 vs 上轮」提分。
            </p>
          </div>

          <div className="space-y-3">
            <div className="flex items-center justify-between px-1">
              <h2 className="text-sm font-semibold text-slate-700">
                1. 选择模拟面试岗位（信息安全方向）
              </h2>
              <span className="text-xs text-slate-500">{roles.length} 个岗位就绪</span>
            </div>

            {roles.map((role) => {
              const selected = role.id === activeRole?.id;
              return (
                <button
                  key={role.id}
                  type="button"
                  onClick={() => onSelectRole(role.id)}
                  className={`w-full rounded-2xl border p-4 text-left transition ${
                    selected
                      ? 'border-indigo-600 bg-indigo-50/70 ring-2 ring-indigo-600/15'
                      : 'border-slate-200 bg-white hover:border-slate-300 hover:bg-slate-50/60'
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <Shield
                        className={`h-4 w-4 shrink-0 ${
                          selected ? 'text-indigo-600' : 'text-slate-400'
                        }`}
                      />
                      <span className="font-semibold text-slate-900">{role.name}</span>
                    </div>
                    <span
                      className={`shrink-0 rounded-full px-2.5 py-0.5 text-[11px] font-medium ${
                        role.isDefault
                          ? 'bg-indigo-100 text-indigo-700'
                          : 'bg-slate-100 text-slate-600'
                      }`}
                    >
                      {role.badge}
                    </span>
                  </div>
                  <p className="mt-2 text-xs leading-relaxed text-slate-600">
                    {role.summary}
                  </p>
                  {(role.followUpCount > 0 || role.hasReverseRound) && (
                    <div className="mt-2 flex flex-wrap gap-1.5 text-[11px] text-slate-500">
                      {role.followUpCount > 0 && (
                        <span className="rounded-full bg-amber-50 px-2 py-0.5 text-amber-700 ring-1 ring-amber-100">
                          {role.followUpCount} 条追问分支
                        </span>
                      )}
                      {role.hasReverseRound && (
                        <span className="rounded-full bg-rose-50 px-2 py-0.5 text-rose-700 ring-1 ring-rose-100">
                          含反问环节
                        </span>
                      )}
                    </div>
                  )}
                </button>
              );
            })}
          </div>

          <ResumeIntake
            resume={resume}
            onResumeChange={onResumeChange}
            roleId={activeRole?.id ?? ''}
            roleName={activeRole?.name ?? ''}
          />
        </div>

        {/* Right: Warm-up Briefing (No question spoiler) */}
        {activeRole && (
          <div className="flex flex-col justify-between rounded-2xl border border-slate-200 bg-white p-6 shadow-xs lg:col-span-7">
            <div className="space-y-6">
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-4">
                <div>
                  <span className="text-xs font-medium uppercase tracking-wider text-indigo-600">
                    面试前预热清单（不剧透原题）
                  </span>
                  <h2 className="mt-1 text-xl font-bold text-slate-900">
                    {activeRole.name}
                  </h2>
                </div>
                <div className="flex items-center gap-2 rounded-xl bg-slate-100 px-3 py-2 text-xs text-slate-700">
                  <UserCheck className="h-4 w-4 text-indigo-600" />
                  <div>
                    <div className="font-semibold">
                      面试官：{activeRole.interviewerPersona.name} ·{' '}
                      {activeRole.interviewerPersona.title}
                    </div>
                  </div>
                </div>
              </div>

              <div className="rounded-xl bg-slate-50 p-3.5 text-xs leading-relaxed text-slate-600">
                <span className="font-semibold text-slate-800">面试官风格：</span>
                {activeRole.interviewerPersona.style}
              </div>

              <div>
                <h3 className="flex items-center gap-1.5 text-sm font-semibold text-slate-800">
                  <Layers className="h-4 w-4 text-indigo-600" />
                  本轮 4 大评分维度（按岗位差异化配权，总分 100 分）
                </h3>
                <div className="mt-3 grid gap-3 sm:grid-cols-2">
                  {activeRole.dimensions.map((dim) => (
                    <div
                      key={dim.key}
                      className="rounded-xl border border-slate-200/80 bg-slate-50/50 p-3"
                    >
                      <div className="flex items-center justify-between text-xs font-semibold text-slate-900">
                        <span>{dim.label}</span>
                        <span className="text-indigo-600">{dim.maxScore} 分</span>
                      </div>
                      <p className="mt-1 text-xs leading-relaxed text-slate-500">
                        {dim.description}
                      </p>
                    </div>
                  ))}
                </div>
              </div>

              <div>
                <h3 className="flex items-center gap-1.5 text-sm font-semibold text-slate-800">
                  <CheckCircle2 className="h-4 w-4 text-emerald-600" />5 题结构化节奏预告
                </h3>
                <ol className="mt-2.5 space-y-2">
                  {activeRole.stages.map((st) => (
                    <li
                      key={st.index}
                      className="flex items-start gap-2.5 text-xs text-slate-600"
                    >
                      <span className="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-indigo-100 font-semibold text-indigo-700">
                        {st.index}
                      </span>
                      <div>
                        <span className="font-semibold text-slate-800">
                          {st.stage}：
                        </span>
                        {st.focusHint}
                      </div>
                    </li>
                  ))}
                </ol>
              </div>
            </div>

            <div className="mt-6 border-t border-slate-100 pt-5">
              {error && (
                <div className="mb-3 rounded-xl bg-rose-50 px-3.5 py-2.5 text-xs text-rose-700 ring-1 ring-rose-200">
                  {error}
                </div>
              )}
              <button
                type="button"
                disabled={loading || !candidateName.trim()}
                onClick={onStartInterview}
                className="flex w-full items-center justify-center gap-2 rounded-xl bg-indigo-600 px-5 py-3.5 text-sm font-semibold text-white shadow-sm transition hover:bg-indigo-700 disabled:cursor-not-allowed disabled:bg-slate-300"
              >
                {loading ? (
                  '正在初始化模拟面试间...'
                ) : (
                  <>
                    开始「{activeRole.name}」
                    {resumeProbeCount > 0
                      ? ` 5 题 + ${Math.min(PROBES_PER_INTERVIEW, resumeProbeCount)} 条简历深挖`
                      : ' 5 题模拟面试'}
                    <ArrowRight className="h-4 w-4" />
                  </>
                )}
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
