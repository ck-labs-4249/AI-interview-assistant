import { useCallback, useEffect, useRef, useState } from 'react';
import { FaceLandmarker, FilesetResolver } from '@mediapipe/tasks-vision';
import type { FacialMetricsSnapshot } from '../../shared/types.ts';
import {
  aggregateTurnFacialMetrics,
  analyzeBlendshapesFrame,
  type FacialFrameSample,
} from '../lib/facialAnalyzer.ts';

export type FacialMonitorStatus = 'idle' | 'loading' | 'active' | 'error';

export function useFacialMonitor() {
  const [status, setStatus] = useState<FacialMonitorStatus>('idle');
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [liveSample, setLiveSample] = useState<FacialFrameSample | null>(null);
  const [runningStats, setRunningStats] = useState<FacialMetricsSnapshot | null>(null);

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const landmarkerRef = useRef<FaceLandmarker | null>(null);
  const timerRef = useRef<number | null>(null);
  const samplesRef = useRef<FacialFrameSample[]>([]);
  const lastTimestampRef = useRef<number>(0);
  const activeRef = useRef<boolean>(false);

  const stop = useCallback(() => {
    activeRef.current = false;
    if (timerRef.current !== null) {
      window.clearInterval(timerRef.current);
      timerRef.current = null;
    }
    if (streamRef.current) {
      for (const track of streamRef.current.getTracks()) {
        track.stop();
      }
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
    setStatus('idle');
    setLiveSample(null);
  }, []);

  const ensureLandmarker = useCallback(async (): Promise<FaceLandmarker> => {
    if (landmarkerRef.current) {
      return landmarkerRef.current;
    }
    const fileset = await FilesetResolver.forVisionTasks('/mediapipe/wasm');
    const baseOptions = {
      modelAssetPath: '/mediapipe/face_landmarker.task',
    };

    try {
      const gpuLandmarker = await FaceLandmarker.createFromOptions(fileset, {
        baseOptions: { ...baseOptions, delegate: 'GPU' },
        runningMode: 'VIDEO',
        numFaces: 1,
        outputFaceBlendshapes: true,
        outputFacialTransformationMatrixes: true,
      });
      landmarkerRef.current = gpuLandmarker;
      return gpuLandmarker;
    } catch {
      const cpuLandmarker = await FaceLandmarker.createFromOptions(fileset, {
        baseOptions: { ...baseOptions, delegate: 'CPU' },
        runningMode: 'VIDEO',
        numFaces: 1,
        outputFaceBlendshapes: true,
        outputFacialTransformationMatrixes: true,
      });
      landmarkerRef.current = cpuLandmarker;
      return cpuLandmarker;
    }
  }, []);

  const attachStreamToVideo = useCallback(async (stream: MediaStream) => {
    const video = videoRef.current;
    if (!video) return;
    video.srcObject = stream;
    video.muted = true;
    video.playsInline = true;
    await video.play().catch(() => {});
  }, []);

  const start = useCallback(async () => {
    if (status === 'loading' || status === 'active') return;

    if (
      typeof navigator === 'undefined' ||
      !navigator.mediaDevices ||
      !navigator.mediaDevices.getUserMedia
    ) {
      setStatus('error');
      setErrorMessage(
        '当前环境不支持调用摄像头（仅限 localhost 或 HTTPS 访问，文字作答不受影响）。'
      );
      return;
    }

    setStatus('loading');
    setErrorMessage(null);

    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { width: { ideal: 480 }, height: { ideal: 360 }, facingMode: 'user' },
        audio: false,
      });
      streamRef.current = stream;

      const landmarker = await ensureLandmarker();
      await attachStreamToVideo(stream);

      activeRef.current = true;
      setStatus('active');

      timerRef.current = window.setInterval(() => {
        if (!activeRef.current) return;
        const video = videoRef.current;
        if (!video || video.readyState < 2 || video.videoWidth === 0) return;

        const now = Math.max(performance.now(), lastTimestampRef.current + 1);
        lastTimestampRef.current = now;

        try {
          const result = landmarker.detectForVideo(video, now);
          const categories = result.faceBlendshapes?.[0]?.categories ?? null;
          const matrix = result.facialTransformationMatrixes?.[0]?.data;
          const sample = analyzeBlendshapesFrame(categories, matrix);

          samplesRef.current.push(sample);
          setLiveSample(sample);
          setRunningStats(aggregateTurnFacialMetrics(samplesRef.current));
        } catch {
          // Skip transient single-frame errors cleanly
        }
      }, 200);
    } catch (err) {
      stop();
      const msg = (err as Error)?.name === 'NotAllowedError'
        ? '你拒绝了摄像头权限，文字面试仍可正常进行；如需体验可点击重试并允许权限。'
        : '摄像头或本地表情模型加载失败，文字面试不受影响。';
      setStatus('error');
      setErrorMessage(msg);
    }
  }, [attachStreamToVideo, ensureLandmarker, status, stop]);

  // Re-attach stream if video element mounts right after active transition
  useEffect(() => {
    if (status === 'active' && streamRef.current && videoRef.current) {
      if (videoRef.current.srcObject !== streamRef.current) {
        void attachStreamToVideo(streamRef.current);
      }
    }
  }, [status, attachStreamToVideo]);

  const resetQuestionSamples = useCallback(() => {
    samplesRef.current = [];
    setRunningStats(null);
  }, []);

  const getCurrentSnapshot = useCallback((): FacialMetricsSnapshot | undefined => {
    if (!activeRef.current && samplesRef.current.length === 0) {
      return undefined;
    }
    if (samplesRef.current.length === 0) {
      return undefined;
    }
    return aggregateTurnFacialMetrics(samplesRef.current);
  }, []);

  useEffect(() => {
    return () => {
      stop();
      landmarkerRef.current?.close();
      landmarkerRef.current = null;
    };
  }, [stop]);

  return {
    status,
    errorMessage,
    liveSample,
    runningStats,
    videoRef,
    start,
    stop,
    resetQuestionSamples,
    getCurrentSnapshot,
  };
}
