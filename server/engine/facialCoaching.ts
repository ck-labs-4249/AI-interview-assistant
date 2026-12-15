import {
  AnswerTurn,
  FacialCoachingSummary,
  FacialCoachingTimelineItem,
  FacialExpressionTag,
  RoleProfile,
} from '../../shared/types.ts';

function clampPct(value: number): number {
  return Math.max(0, Math.min(100, Math.round(value)));
}

function pickDominantExpression(states: FacialExpressionTag[]): FacialExpressionTag {
  const counts = new Map<FacialExpressionTag, number>();
  for (const state of states) {
    counts.set(state, (counts.get(state) ?? 0) + 1);
  }
  let best: FacialExpressionTag = states[0] ?? '从容自然';
  let bestCount = -1;
  for (const [state, count] of counts.entries()) {
    if (count > bestCount) {
      bestCount = count;
      best = state;
    }
  }
  return best;
}

export function buildFacialCoachingSummary(
  role: RoleProfile,
  turns: AnswerTurn[]
): FacialCoachingSummary | undefined {
  // 只统计 5 道主线题：追问与反问时长很短，混进来会稀释逐题时间轴的可读性
  const activeTurns = turns.filter(
    (t) =>
      (t.kind ?? 'main') === 'main' &&
      t.facialMetrics?.enabled &&
      t.facialMetrics.sampleCount > 0
  );

  if (activeTurns.length === 0) {
    return undefined;
  }

  const totalSamples = activeTurns.reduce(
    (sum, t) => sum + (t.facialMetrics?.sampleCount ?? 0),
    0
  );

  const weightedAvg = (
    selector: (t: AnswerTurn) => number
  ): number => {
    if (totalSamples <= 0) return 0;
    const total = activeTurns.reduce(
      (sum, t) => sum + selector(t) * (t.facialMetrics?.sampleCount ?? 0),
      0
    );
    return total / totalSamples;
  };

  const avgEyeContactPct = clampPct(
    weightedAvg((t) => (t.facialMetrics?.eyeContactRatio ?? 0) * 100)
  );
  const avgSmilePct = clampPct(
    weightedAvg((t) => (t.facialMetrics?.smileRatio ?? 0) * 100)
  );
  const avgTensionPct = clampPct(
    weightedAvg((t) => (t.facialMetrics?.tensionRatio ?? 0) * 100)
  );
  const avgHeadStability = clampPct(
    weightedAvg((t) => t.facialMetrics?.headStabilityScore ?? 0)
  );

  // Ideal interview smile balance is ~15%-55% natural warmth without forced grinning
  const smileBalanceScore =
    avgSmilePct >= 15 && avgSmilePct <= 60
      ? 100
      : avgSmilePct < 15
      ? Math.round((avgSmilePct / 15) * 80 + 20)
      : Math.max(60, 100 - (avgSmilePct - 60));

  const composureScore = clampPct(
    avgEyeContactPct * 0.4 +
      (100 - avgTensionPct) * 0.3 +
      avgHeadStability * 0.2 +
      smileBalanceScore * 0.1
  );

  const dominantExpression = pickDominantExpression(
    activeTurns.map((t) => t.facialMetrics!.dominantState)
  );

  const stageByIndex = new Map(role.questions.map((q) => [q.index, q.stage]));

  const perQuestionTimeline: FacialCoachingTimelineItem[] = activeTurns.map((t) => {
    const m = t.facialMetrics!;
    return {
      questionIndex: t.questionIndex,
      stage: stageByIndex.get(t.questionIndex) ?? `第${t.questionIndex}题`,
      dominantState: m.dominantState,
      eyeContactPct: clampPct(m.eyeContactRatio * 100),
      smilePct: clampPct(m.smileRatio * 100),
      tensionPct: clampPct(m.tensionRatio * 100),
    };
  });

  const strengths: string[] = [];
  const improvements: string[] = [];

  if (avgEyeContactPct >= 75) {
    strengths.push(`全程镜头眼神注视率达 ${avgEyeContactPct}%，线上面试交流感很强。`);
  }
  if (avgTensionPct <= 20) {
    strengths.push(`面部紧张/皱眉占比仅 ${avgTensionPct}%，面对技术追问整体心态比较稳。`);
  }
  if (avgHeadStability >= 75) {
    strengths.push(`头部姿态稳定度 ${avgHeadStability}/100，没有明显晃动或低头看稿动作。`);
  }
  if (avgSmilePct >= 15 && avgSmilePct <= 55) {
    strengths.push(`保持了约 ${avgSmilePct}% 的自然微笑亲和力，给面试官第一印象加分。`);
  }

  const lowGazeTurn = perQuestionTimeline.find((item) => item.eyeContactPct < 60);
  if (lowGazeTurn) {
    improvements.push(
      `Q${lowGazeTurn.questionIndex}（${lowGazeTurn.stage}）镜头注视率降至 ${lowGazeTurn.eyeContactPct}%，思考时尽量把视线落在摄像头上方附近，避免长时间斜视或低头。`
    );
  } else if (avgEyeContactPct < 70) {
    improvements.push(
      `整体镜头注视率为 ${avgEyeContactPct}%，建议回答时把主要窗口放在摄像头正下方以保持眼神交流。`
    );
  }

  const highTensionTurn = [...perQuestionTimeline].sort(
    (a, b) => b.tensionPct - a.tensionPct
  )[0];
  if (highTensionTurn && highTensionTurn.tensionPct >= 25) {
    improvements.push(
      `Q${highTensionTurn.questionIndex}（${highTensionTurn.stage}）紧张皱眉占比偏高（${highTensionTurn.tensionPct}%），遇到压力或难题时先深呼吸停顿 1 秒再分点作答。`
    );
  }

  if (avgSmilePct < 10) {
    improvements.push(
      '全程表情偏严肃（自然微笑占比低于 10%），破冰和结尾表达时可适当放缓嘴角线条，显得更从容自信。'
    );
  }

  if (avgHeadStability < 65) {
    improvements.push(
      `姿态稳定度为 ${avgHeadStability}/100，回答时注意减少左右大幅晃动或频繁低头敲字停顿。`
    );
  }

  if (strengths.length === 0) {
    strengths.push('已开启本地镜头完成了仪态采集，后续可重点针对眼神注视与放松度做二轮对比训练。');
  }

  return {
    enabledQuestionsCount: activeTurns.length,
    composureScore,
    avgEyeContactPct,
    avgSmilePct,
    avgTensionPct,
    avgHeadStability,
    dominantExpression,
    strengths,
    improvements,
    perQuestionTimeline,
  };
}
