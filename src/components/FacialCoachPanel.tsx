import type { RefObject } from 'react';
import {
  Camera,
  CameraOff,
  Eye,
  Loader2,
  ShieldCheck,
  Smile,
  Sparkles,
} from 'lucide-react';
import type { FacialMetricsSnapshot } from '../../shared/types.ts';
import type { FacialMonitorStatus } from '../hooks/useFacialMonitor.ts';
import type { FacialFrameSample } from '../lib/facialAnalyzer.ts';

interface FacialCoachPanelProps {
  status: FacialMonitorStatus;
  errorMessage: string | null;
  liveSample: FacialFrameSample | null;
  runningStats: FacialMetricsSnapshot | null;
  videoRef: RefObject<HTMLVideoElement | null>;
  onStart: () => void;
  onStop: () => void;
}

function getStateBadgeClass(state: string): string {
  switch (state) {
    case '积极微笑':
    case '从容自然':
      return 'bg-emerald-100 text-emerald-700 ring-emerald-200';
    case '专注思考':
      return 'bg-indigo-100 text-indigo-700 ring-indigo-200';
    case '略显紧张':
      return 'bg-amber-100 text-amber-800 ring-amber-200';
    default:
      return 'bg-rose-100 text-rose-700 ring-rose-200';
  }
}

export function FacialCoachPanel({
  status,
  errorMessage,
  liveSample,
  runningStats,
  videoRef,
  onStart,
  onStop,
}: FacialCoachPanelProps) {
  const eyePct = runningStats ? Math.round(runningStats.eyeContactRatio * 100) : 0;
  const smilePct = runningStats ? Math.round(runningStats.smileRatio * 100) : 0;
  const calmPct = runningStats
    ? Math.max(0, 100 - Math.round(runningStats.tensionRatio * 100))
    : 100;

  return (
    <aside className="rounded-2xl border border-slate-200 bg-white p-4 shadow-xs lg:sticky lg:top-20">
      <div className="flex items-center justify-between gap-2 border-b border-slate-100 pb-3">
        <div className="flex items-center gap-2">
          <div className="flex h-7 w-7 items-center justify-center rounded-lg bg-indigo-50 text-indigo-600">
            <Camera className="h-4 w-4" />
          </div>
          <div>
            <h3 className="text-sm font-bold text-slate-900">AI 表情仪态教练</h3>
            <p className="text-[11px] text-slate-500">本地实时分析 · 视频不上传</p>
          </div>
        </div>

        {status === 'active' && (
          <button
            type="button"
            onClick={onStop}
            className="inline-flex items-center gap-1 rounded-lg bg-slate-100 px-2.5 py-1 text-[11px] font-semibold text-slate-700 hover:bg-slate-200"
          >
            <CameraOff className="h-3.5 w-3.5" />
            关闭镜头
          </button>
        )}
      </div>

      {/* Idle State */}
      {status === 'idle' && (
        <div className="mt-4 space-y-3">
          <div className="rounded-xl bg-slate-50 p-3 text-xs leading-relaxed text-slate-600">
            <div className="mb-1.5 flex items-center gap-1.5 font-semibold text-slate-800">
              <ShieldCheck className="h-4 w-4 text-emerald-600" />
              100% 浏览器端侧隐私保护
            </div>
            仅在你开启后于本地识别 4 项面试仪态信号，视频流不会离开你的电脑：
            <ul className="mt-2 space-y-1 text-[11px] text-slate-600">
              <li>• 镜头眼神注视（防止长时间斜视低头）</li>
              <li>• 自然微笑亲和度（破冰与表达自信度）</li>
              <li>• 紧张皱眉/抿唇识别（压力题情绪监控）</li>
              <li>• 头部姿态稳定度（减少频繁晃动）</li>
            </ul>
          </div>

          <button
            type="button"
            onClick={onStart}
            className="flex w-full items-center justify-center gap-2 rounded-xl bg-slate-900 px-4 py-2.5 text-xs font-semibold text-white transition hover:bg-slate-800"
          >
            <Camera className="h-4 w-4" />
            开启镜头表情侦测（可选）
          </button>
        </div>
      )}

      {/* Loading State */}
      {status === 'loading' && (
        <div className="mt-4 flex flex-col items-center justify-center rounded-xl bg-slate-50 py-10 text-center">
          <Loader2 className="h-6 w-6 animate-spin text-indigo-600" />
          <p className="mt-2 text-xs font-medium text-slate-700">
            正在加载本地表情识别模型...
          </p>
          <p className="mt-1 text-[11px] text-slate-400">
            首次加载本地权重约需 1–3 秒，可同时阅读左侧题目
          </p>
        </div>
      )}

      {/* Error State */}
      {status === 'error' && (
        <div className="mt-4 space-y-3">
          <div className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs leading-relaxed text-amber-800">
            {errorMessage || '摄像头未能启动，文字与语音面试不受影响。'}
          </div>
          <button
            type="button"
            onClick={onStart}
            className="flex w-full items-center justify-center gap-2 rounded-xl border border-slate-300 bg-white px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
          >
            <Camera className="h-3.5 w-3.5" />
            重新尝试开启镜头
          </button>
        </div>
      )}

      {/* Active Live Preview + Metrics */}
      {status === 'active' && (
        <div className="mt-3 space-y-3">
          <div className="relative overflow-hidden rounded-xl bg-slate-900">
            <video
              ref={videoRef}
              autoPlay
              muted
              playsInline
              className="aspect-video w-full scale-x-[-1] object-cover"
            />
            {liveSample && (
              <span
                className={`absolute left-2.5 top-2.5 rounded-full px-2.5 py-0.5 text-[11px] font-bold ring-1 ${getStateBadgeClass(
                  liveSample.state
                )}`}
              >
                {liveSample.state}
              </span>
            )}
            <span className="absolute bottom-2 right-2 rounded-md bg-black/60 px-2 py-0.5 text-[10px] text-white">
              已采样 {runningStats?.sampleCount ?? 0} 帧
            </span>
          </div>

          {liveSample && (
            <div className="flex items-start gap-2 rounded-xl bg-indigo-50/70 p-2.5 text-xs leading-relaxed text-indigo-900 ring-1 ring-indigo-100">
              <Sparkles className="mt-0.5 h-3.5 w-3.5 shrink-0 text-indigo-600" />
              <span>{liveSample.liveHint}</span>
            </div>
          )}

          <div className="space-y-2.5 pt-1 text-xs">
            <div>
              <div className="flex items-center justify-between text-slate-700">
                <span className="inline-flex items-center gap-1 font-medium">
                  <Eye className="h-3.5 w-3.5 text-indigo-600" />
                  镜头注视率
                </span>
                <span className="font-bold">{eyePct}%</span>
              </div>
              <div className="mt-1 h-1.5 w-full overflow-hidden rounded-full bg-slate-100">
                <div
                  className="h-full rounded-full bg-indigo-600 transition-all duration-300"
                  style={{ width: `${eyePct}%` }}
                />
              </div>
            </div>

            <div>
              <div className="flex items-center justify-between text-slate-700">
                <span className="inline-flex items-center gap-1 font-medium">
                  <Smile className="h-3.5 w-3.5 text-emerald-600" />
                  自然亲和度
                </span>
                <span className="font-bold">{smilePct}%</span>
              </div>
              <div className="mt-1 h-1.5 w-full overflow-hidden rounded-full bg-slate-100">
                <div
                  className="h-full rounded-full bg-emerald-500 transition-all duration-300"
                  style={{ width: `${smilePct}%` }}
                />
              </div>
            </div>

            <div>
              <div className="flex items-center justify-between text-slate-700">
                <span className="font-medium">情绪放松度</span>
                <span className="font-bold">{calmPct}%</span>
              </div>
              <div className="mt-1 h-1.5 w-full overflow-hidden rounded-full bg-slate-100">
                <div
                  className={`h-full rounded-full transition-all duration-300 ${
                    calmPct >= 75 ? 'bg-emerald-500' : 'bg-amber-500'
                  }`}
                  style={{ width: `${calmPct}%` }}
                />
              </div>
            </div>
          </div>
        </div>
      )}
    </aside>
  );
}
