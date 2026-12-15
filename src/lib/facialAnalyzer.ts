import type {
  FacialExpressionTag,
  FacialMetricsSnapshot,
} from '../../shared/types.ts';

export interface BlendshapeCategory {
  categoryName: string;
  score: number;
}

export interface FacialFrameSample {
  faceDetected: boolean;
  eyeContact: boolean;
  smileScore: number;
  tensionScore: number;
  gazeDeviation: number;
  headYawDeg: number;
  headPitchDeg: number;
  state: FacialExpressionTag;
  liveHint: string;
}

function getScore(map: Map<string, number>, name: string): number {
  return map.get(name) ?? 0;
}

function clamp01(value: number): number {
  return Math.max(0, Math.min(1, value));
}

function clamp100(value: number): number {
  return Math.max(0, Math.min(100, Math.round(value)));
}

/**
 * Extracts approximate yaw and pitch (degrees) from MediaPipe's 4x4 column-major
 * facial transformation matrix.
 */
export function estimateHeadPoseDegrees(matrix?: ArrayLike<number>): {
  yaw: number;
  pitch: number;
} {
  if (!matrix || matrix.length < 12) {
    return { yaw: 0, pitch: 0 };
  }
  // Column-major 4x4 rotation elements: r20 = matrix[2], r21 = matrix[6], r22 = matrix[10]
  const r20 = Number(matrix[2]) || 0;
  const r21 = Number(matrix[6]) || 0;
  const r22 = Number(matrix[10]) || 1;

  const radToDeg = 180 / Math.PI;
  const yaw = Math.atan2(-r20, Math.hypot(r21, r22)) * radToDeg;
  const pitch = Math.atan2(r21, r22) * radToDeg;
  return {
    yaw: Number.isFinite(yaw) ? yaw : 0,
    pitch: Number.isFinite(pitch) ? pitch : 0,
  };
}

export function analyzeBlendshapesFrame(
  categories: BlendshapeCategory[] | null | undefined,
  matrix?: ArrayLike<number>
): FacialFrameSample {
  if (!categories || categories.length === 0) {
    return {
      faceDetected: false,
      eyeContact: false,
      smileScore: 0,
      tensionScore: 0,
      gazeDeviation: 1,
      headYawDeg: 0,
      headPitchDeg: 0,
      state: '未检测到人脸',
      liveHint: '镜头暂未捕捉到人脸，请正对摄像头并确保光线充足。',
    };
  }

  const map = new Map<string, number>();
  for (const c of categories) {
    map.set(c.categoryName, c.score);
  }

  const smileScore = clamp01(
    (getScore(map, 'mouthSmileLeft') + getScore(map, 'mouthSmileRight')) / 2
  );

  const browTension =
    (getScore(map, 'browDownLeft') +
      getScore(map, 'browDownRight') +
      getScore(map, 'browInnerUp')) /
    3;
  const mouthTension =
    (getScore(map, 'mouthPressLeft') +
      getScore(map, 'mouthPressRight') +
      getScore(map, 'mouthFrownLeft') +
      getScore(map, 'mouthFrownRight')) /
    4;
  const tensionScore = clamp01(browTension * 0.65 + mouthTension * 0.35);

  const eyeLookMax = Math.max(
    getScore(map, 'eyeLookOutLeft'),
    getScore(map, 'eyeLookOutRight'),
    getScore(map, 'eyeLookInLeft'),
    getScore(map, 'eyeLookInRight'),
    getScore(map, 'eyeLookUpLeft'),
    getScore(map, 'eyeLookUpRight'),
    getScore(map, 'eyeLookDownLeft'),
    getScore(map, 'eyeLookDownRight')
  );

  const { yaw, pitch } = estimateHeadPoseDegrees(matrix);
  const headDeviation = Math.max(Math.abs(yaw) / 28, Math.abs(pitch) / 24);
  const gazeDeviation = clamp01(Math.max(eyeLookMax, headDeviation));

  const eyeContact = eyeLookMax < 0.42 && Math.abs(yaw) < 18 && Math.abs(pitch) < 16;

  let state: FacialExpressionTag = '从容自然';
  let liveHint = '状态从容稳健，保持当前的镜头交流感。';

  if (!eyeContact) {
    state = '眼神游离';
    liveHint = '视线有些偏离镜头，思考时尽量把目光落在摄像头附近。';
  } else if (tensionScore >= 0.3) {
    state = '略显紧张';
    liveHint = '检测到轻微皱眉或抿唇，放慢呼吸、用“第一/第二”分点作答更显从容。';
  } else if (smileScore >= 0.28) {
    state = '积极微笑';
    liveHint = '自然微笑很有亲和力，适合开场破冰与展现自信。';
  } else if (tensionScore >= 0.16 && smileScore < 0.12) {
    state = '专注思考';
    liveHint = '神情专注认真，讲完关键句时可以稍微舒展眉眼。';
  }

  return {
    faceDetected: true,
    eyeContact,
    smileScore,
    tensionScore,
    gazeDeviation,
    headYawDeg: yaw,
    headPitchDeg: pitch,
    state,
    liveHint,
  };
}

function stdDev(nums: number[]): number {
  if (nums.length <= 1) return 0;
  const mean = nums.reduce((a, b) => a + b, 0) / nums.length;
  const variance =
    nums.reduce((sum, n) => sum + (n - mean) * (n - mean), 0) / nums.length;
  return Math.sqrt(variance);
}

export function aggregateTurnFacialMetrics(
  samples: FacialFrameSample[]
): FacialMetricsSnapshot {
  if (samples.length === 0) {
    return {
      enabled: true,
      sampleCount: 0,
      faceDetectedRatio: 0,
      eyeContactRatio: 0,
      smileRatio: 0,
      tensionRatio: 0,
      headStabilityScore: 0,
      dominantState: '未检测到人脸',
      coachingNotes: ['本题未采集到有效视频帧。'],
    };
  }

  const detected = samples.filter((s) => s.faceDetected);
  const faceDetectedRatio = Number((detected.length / samples.length).toFixed(2));

  if (detected.length === 0) {
    return {
      enabled: true,
      sampleCount: samples.length,
      faceDetectedRatio: 0,
      eyeContactRatio: 0,
      smileRatio: 0,
      tensionRatio: 0,
      headStabilityScore: 0,
      dominantState: '未检测到人脸',
      coachingNotes: ['作答期间镜头未识别到正面人脸，请调整坐姿与光线。'],
    };
  }

  const eyeContactRatio = Number(
    (detected.filter((s) => s.eyeContact).length / detected.length).toFixed(2)
  );
  const smileRatio = Number(
    (detected.filter((s) => s.smileScore >= 0.25).length / detected.length).toFixed(2)
  );
  const tensionRatio = Number(
    (detected.filter((s) => s.tensionScore >= 0.3).length / detected.length).toFixed(2)
  );

  const yawStd = stdDev(detected.map((s) => s.headYawDeg));
  const pitchStd = stdDev(detected.map((s) => s.headPitchDeg));
  const headStabilityScore = clamp100(100 - (yawStd * 2.5 + pitchStd * 2.5));

  const stateCounts = new Map<FacialExpressionTag, number>();
  for (const s of detected) {
    stateCounts.set(s.state, (stateCounts.get(s.state) ?? 0) + 1);
  }
  let dominantState: FacialExpressionTag = '从容自然';
  let bestCount = -1;
  for (const [tag, count] of stateCounts.entries()) {
    if (count > bestCount) {
      bestCount = count;
      dominantState = tag;
    }
  }

  const coachingNotes: string[] = [];
  if (eyeContactRatio >= 0.75) {
    coachingNotes.push(`镜头注视保持良好（${Math.round(eyeContactRatio * 100)}%）。`);
  } else {
    coachingNotes.push(`镜头注视率偏低（${Math.round(eyeContactRatio * 100)}%），减少斜视或低头。`);
  }

  if (tensionRatio >= 0.3) {
    coachingNotes.push(`紧张表情占比较高（${Math.round(tensionRatio * 100)}%），注意放松眉心与嘴唇。`);
  } else {
    coachingNotes.push('整体情绪较为放松自然。');
  }

  return {
    enabled: true,
    sampleCount: samples.length,
    faceDetectedRatio,
    eyeContactRatio,
    smileRatio,
    tensionRatio,
    headStabilityScore,
    dominantState,
    coachingNotes,
  };
}
