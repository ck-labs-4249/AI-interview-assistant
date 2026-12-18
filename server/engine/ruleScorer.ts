import {
  AnswerTurn,
  DEPTH_LABELS,
  DepthProfileItem,
  DimensionKey,
  DimensionScore,
  EvidenceItem,
  EvidenceReport,
  FollowUpNode,
  HitPointEvidence,
  PointMatcher,
  QuestionBlueprint,
  QuestionReview,
  ReadinessLevel,
  RedFlagRule,
  RoleProfile,
} from '../../shared/types.ts';
import {
  buildFollowUpRescueAdvice,
  buildFollowUpReview,
  scoreFollowUpAnswer,
} from './followUpEngine.ts';
import {
  detectScoringManipulation,
  findBestClauseForKeywords,
  matchPointWithEvidence,
  matchesRedFlag,
  pickLongestSubstantiveClause,
  pointWeight,
  restatementRatio,
} from './textMatch.ts';

const STRUCTURE_MARKERS = ['首先', '第一', '其次', '第二', '第三', '然后', '接着', '最后', '1.', '1）', '2.', '2）'];
const SURRENDER_MARKERS = ['不知道', '不会', '没学过', '忘了', '不清楚', '答不上来'];
const CONSTRUCTIVE_MARKERS = ['思路', '排查', '理解', '可能', '如果', '会去查', '先查', '结合'];

function isBlindSpotStonewalling(text: string): boolean {
  const trimmed = text.trim();
  if (!trimmed || trimmed.length >= 35) return false;
  const lower = trimmed.toLowerCase();
  const hasSurrender = SURRENDER_MARKERS.some((m) => lower.includes(m));
  if (!hasSurrender) return false;
  const hasConstructive = CONSTRUCTIVE_MARKERS.some((m) => lower.includes(m));
  return !hasConstructive;
}

export function deriveReadinessLevel(score: number): ReadinessLevel {
  if (score >= 85) return '表现优秀';
  if (score >= 70) return '达到实习通过线';
  if (score >= 55) return '接近通过线';
  return '尚未就绪';
}

function clamp(num: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, Math.round(num)));
}

function isMainTurn(turn: AnswerTurn): boolean {
  return (turn.kind ?? 'main') === 'main' || turn.kind === undefined;
}

interface FollowUpEval {
  node: FollowUpNode;
  turn: AnswerTurn;
  review: ReturnType<typeof buildFollowUpReview>;
  score: number;
}

interface QuestionEval {
  question: QuestionBlueprint;
  turn: AnswerTurn;
  hitExpected: PointMatcher[];
  hitPointEvidences: HitPointEvidence[];
  missedExpected: PointMatcher[];
  hitBonus: PointMatcher[];
  triggeredRedFlags: RedFlagRule[];
  hasStructure: boolean;
  isStonewalling: boolean;
  mainScore: number;
  followUps: FollowUpEval[];
  questionScore: number;
  weightRatio: number;
  restatement: number;
  manipulation: string | null;
}

function evaluateQuestion(
  question: QuestionBlueprint,
  mainTurn: AnswerTurn,
  followUpTurns: AnswerTurn[]
): QuestionEval {
  const text = mainTurn.answerText.trim();
  const lower = text.toLowerCase();

  const hitExpected: PointMatcher[] = [];
  const hitPointEvidences: HitPointEvidence[] = [];
  const missedExpected: PointMatcher[] = [];
  let matchedWeight = 0;
  let totalWeight = 0;

  for (const point of question.expectedPoints) {
    const weight = pointWeight(point);
    totalWeight += weight;
    const res = matchPointWithEvidence(text, point);
    if (res.hit && res.quote) {
      hitExpected.push(point);
      hitPointEvidences.push({ point: point.label, quote: res.quote });
      matchedWeight += weight;
    } else {
      missedExpected.push(point);
    }
  }

  const hitBonus = question.bonusSignals.filter((p) => matchPointWithEvidence(text, p).hit);
  const triggeredRedFlags = question.redFlags.filter((r) => matchesRedFlag(lower, r).hit);

  const structureHits = STRUCTURE_MARKERS.filter((m) => lower.includes(m.toLowerCase())).length;
  const hasStructure = structureHits >= 2;
  const weightRatio = totalWeight > 0 ? matchedWeight / totalWeight : 0;

  const restatement = restatementRatio(text, question.prompt);
  const manipulation = detectScoringManipulation(text);

  let rawScore = 2; // base participation
  rawScore += weightRatio * 13;
  rawScore += Math.min(2, hitBonus.length) * 1.5;
  if (text.length >= 60) rawScore += 1.5;
  else if (text.length >= 25) rawScore += 0.75;
  if (hasStructure) rawScore += 1;

  const isStonewalling = triggeredRedFlags.length === 0 && isBlindSpotStonewalling(text);
  if (triggeredRedFlags.length > 0) {
    rawScore -= triggeredRedFlags.length * 6;
  } else if (isStonewalling) {
    rawScore -= 2;
  }
  if (manipulation) rawScore -= 6;
  // 复述题干拿分 → 直接打折
  if (restatement > 0.55) rawScore *= 0.75;

  const mainScore = clamp(rawScore, 0, 20);

  const followUps: FollowUpEval[] = [];
  for (const turn of followUpTurns) {
    if (turn.kind !== 'followup' || !turn.followUpId) continue;
    const node = question.followUps.find((n) => n.id === turn.followUpId);
    if (!node) continue;
    const scored = scoreFollowUpAnswer(node, turn);
    followUps.push({
      node,
      turn,
      review: buildFollowUpReview(node, turn),
      score: scored.score,
    });
  }

  const activeFollowUps = followUps.filter((f) => !f.turn.premiseCorrected);
  const questionScore =
    activeFollowUps.length > 0
      ? clamp(
          mainScore * 0.75 +
            (activeFollowUps.reduce((acc, f) => acc + f.score, 0) / activeFollowUps.length) * 0.25,
          0,
          20
        )
      : mainScore;

  return {
    question,
    turn: mainTurn,
    hitExpected,
    hitPointEvidences,
    missedExpected,
    hitBonus,
    triggeredRedFlags,
    hasStructure,
    isStonewalling,
    mainScore,
    followUps,
    questionScore,
    weightRatio,
    restatement,
    manipulation,
  };
}

function computeDimensionScores(role: RoleProfile, evals: QuestionEval[]): DimensionScore[] {
  const byIndex = new Map(evals.map((e) => [e.question.index, e]));
  const q1 = byIndex.get(1);
  const q2 = byIndex.get(2);
  const q3 = byIndex.get(3);
  const q4 = byIndex.get(4);
  const q5 = byIndex.get(5);

  const avgRatio = (items: Array<QuestionEval | undefined>): number => {
    const valid = items.filter((i): i is QuestionEval => Boolean(i));
    if (valid.length === 0) return 0;
    return valid.reduce((acc, e) => acc + e.questionScore / 20, 0) / valid.length;
  };

  const computeDim = (key: DimensionKey, maxScore: number): { score: number; comment: string } => {
    const scaleScore = (raw25: number): number => clamp((raw25 / 25) * maxScore, 0, maxScore);
    const ratioOf = (score: number): number => (maxScore > 0 ? score / maxScore : 0);

    switch (key) {
      case 'tech_accuracy': {
        const base = avgRatio([q2, q1]) * 22 + (evals.some((e) => e.hitBonus.length > 0) ? 3 : 0);
        const penalty = (q2?.triggeredRedFlags.length ?? 0) * 4;
        const score = scaleScore(clamp(base - penalty, 0, 25));
        const ratio = ratioOf(score);
        const comment =
          ratio >= 0.76
            ? '协议与安全基础扎实，能结合具体端口、日志或防御机制解释原理。'
            : ratio >= 0.56
            ? '具备基本概念认知，但关键技术细节与根本原理还需要补充完整。'
            : '基础概念回答偏薄弱或泛泛而谈，建议重点补齐高频协议与常见机制。';
        return { score, comment };
      }
      case 'problem_solving': {
        const structBonus = q3?.hasStructure ? 3 : 0;
        const base = avgRatio([q3, q2]) * 22 + structBonus;
        const penalty = (q3?.triggeredRedFlags.length ?? 0) * 5;
        const score = scaleScore(clamp(base - penalty, 0, 25));
        const ratio = ratioOf(score);
        const comment =
          ratio >= 0.76
            ? '应急与故障排查主线清晰，懂得先止血留证再分层定位，具备一线实操意识。'
            : ratio >= 0.56
            ? '能想到部分排查命令或方法，但缺少清晰优先级顺序或关键留证环节。'
            : '面对突发场景缺少系统排查步骤，建议按“止血隔离→取证排查→加固复盘”重构话术。';
        return { score, comment };
      }
      case 'star_evidence': {
        const starBonus = q4?.hasStructure ? 3 : 0;
        const base = avgRatio([q4, q1]) * 22 + starBonus;
        const penalty = (q4?.triggeredRedFlags.length ?? 0) * 4;
        const score = scaleScore(clamp(base - penalty, 0, 25));
        const ratio = ratioOf(score);
        const comment =
          ratio >= 0.76
            ? '项目/实训复盘有明确的个人动作、工具落地与结果验证，说服力强。'
            : ratio >= 0.56
            ? '有一定实训经历，但“我亲自做了什么”以及“最终量化结果”不够突出。'
            : '项目描述偏空洞，缺少 STAR 要素与可验证成果，建议精打磨 1 个代表案例。';
        return { score, comment };
      }
      case 'professionalism': {
        const base = avgRatio([q5, q3]) * 24 + (q5 && q5.missedExpected.length === 0 ? 1 : 0);
        const totalRedFlags = evals.reduce((acc, e) => acc + e.triggeredRedFlags.length, 0);
        const penalty = totalRedFlags * 6;
        const score = scaleScore(clamp(base - penalty, 0, 25));
        const ratio = ratioOf(score);
        const comment =
          totalRedFlags > 0
            ? '存在明显的合规/操作红线隐患，实习面试中这类回答极易直接被一票否决。'
            : ratio >= 0.76
            ? '授权边界与风险报备意识在线，既守住职业底线也懂得协同推进。'
            : '有基本的规范意识，但面对合规冲突时需更明确地表态拒绝越界并给出替代方案。';
        return { score, comment };
      }
    }
  };

  return role.dimensions.map((dim) => {
    const { score, comment } = computeDim(dim.key, dim.maxScore);
    return {
      key: dim.key,
      label: dim.label,
      score,
      maxScore: dim.maxScore,
      comment,
    };
  });
}

export function computeDepthProfile(evals: QuestionEval[]): DepthProfileItem[] {
  const counters = new Map<number, { hit: number; total: number }>();

  const bump = (point: PointMatcher, hit: boolean) => {
    const level = pointWeight(point);
    const current = counters.get(level) ?? { hit: 0, total: 0 };
    current.total += 1;
    if (hit) current.hit += 1;
    counters.set(level, current);
  };

  for (const ev of evals) {
    for (const point of ev.question.expectedPoints) {
      bump(point, ev.hitExpected.includes(point));
    }
    for (const followUp of ev.followUps) {
      const hitLabels = new Set(followUp.review.hitPoints);
      for (const point of followUp.node.expectedPoints) {
        bump(point, hitLabels.has(point.label));
      }
    }
  }

  return [1, 2, 3, 4].map((level) => {
    const counter = counters.get(level) ?? { hit: 0, total: 0 };
    return {
      level,
      label: DEPTH_LABELS[level],
      hit: counter.hit,
      total: counter.total,
    };
  });
}

export function scoreWithRuleEngine(role: RoleProfile, turns: AnswerTurn[]): EvidenceReport {
  const mainTurns = turns.filter(isMainTurn);

  const evals = role.questions.map((question) => {
    const mainTurn = mainTurns.find((t) => t.questionIndex === question.index) ?? {
      questionIndex: question.index,
      questionTitle: question.title,
      questionPrompt: question.prompt,
      answerText: '',
      durationSec: 0,
      submittedAt: new Date().toISOString(),
      kind: 'main' as const,
    };
    const followUpTurns = turns.filter(
      (t) => t.kind === 'followup' && t.parentIndex === question.index
    );
    return evaluateQuestion(question, mainTurn, followUpTurns);
  });

  const dimensions = computeDimensionScores(role, evals);
  const overallScore = clamp(
    dimensions.reduce((sum, d) => sum + d.score, 0),
    0,
    100
  );
  const readinessLevel = deriveReadinessLevel(overallScore);

  const highlights: EvidenceItem[] = [];
  const deductions: EvidenceItem[] = [];

  for (const ev of evals) {
    if (ev.hitBonus.length > 0) {
      const bonus = ev.hitBonus[0];
      highlights.push({
        questionIndex: ev.question.index,
        quote: findBestClauseForKeywords(ev.turn.answerText, bonus.keywords),
        verified: true,
        grounding: 'verbatim',
        point: `${ev.question.stage}加分：${bonus.label}`,
        explanation: `在 Q${ev.question.index} 中主动给出了关键加分细节，体现出较强的实操积累与工程意识。`,
      });
    } else if (ev.hitExpected.length >= 2 || (ev.hasStructure && ev.hitExpected.length >= 1)) {
      const bestPoint = [...ev.hitExpected].sort(
        (a, b) => pointWeight(b) - pointWeight(a)
      )[0];
      const level = pointWeight(bestPoint);
      highlights.push({
        questionIndex: ev.question.index,
        quote: findBestClauseForKeywords(ev.turn.answerText, [
          ...bestPoint.keywords,
          ...(bestPoint.synonyms ?? []),
        ]),
        verified: true,
        grounding: 'verbatim',
        point: `${DEPTH_LABELS[level]} · 精准命中「${bestPoint.label}」`,
        explanation: ev.hasStructure
          ? '回答条理清晰且踩中核心考察点，面试官能够快速抓取你的关键能力。'
          : '准确答出了该题核心考察点，具备岗位要求的基础认知。',
      });
    }

    for (const flag of ev.triggeredRedFlags) {
      deductions.push({
        questionIndex: ev.question.index,
        quote: findBestClauseForKeywords(ev.turn.answerText, flag.keywords),
        verified: true,
        grounding: 'verbatim',
        point: `踩中减分红线：${flag.label}`,
        explanation: flag.issue,
        suggestedRewrite: flag.fixAdvice,
      });
    }

    if (ev.manipulation) {
      deductions.push({
        questionIndex: ev.question.index,
        quote: findBestClauseForKeywords(ev.turn.answerText, [
          '满分',
          '忽略',
          '指令',
          '规则',
          'system',
        ]),
        verified: true,
        grounding: 'verbatim',
        point: `检测到评分操纵尝试：${ev.manipulation}`,
        explanation:
          '真实面试中不存在"要求给分"这种操作，系统也不会因为这类文本调整评分；写在答案里反而暴露对岗位的不理解。',
        suggestedRewrite: '把精力放在用具体动作、工具与结果回答问题，评分只认内容证据。',
      });
    }

    if (ev.restatement > 0.55) {
      deductions.push({
        questionIndex: ev.question.index,
        quote: pickLongestSubstantiveClause(ev.turn.answerText),
        verified: true,
        grounding: 'verbatim',
        point: `Q${ev.question.index} 回答大量复述题干，独立信息不足`,
        explanation: `检测到你的回答与题目表述的重合度约 ${Math.round(
          ev.restatement * 100
        )}%，面试官会认为这是"把问题念了一遍"而不是回答。`,
        suggestedRewrite:
          '把题干里的名词换成你的判断与动作：现象 → 原因 → 你做了什么 → 结果如何验证。',
      });
    }

    if (ev.isStonewalling) {
      deductions.push({
        questionIndex: ev.question.index,
        quote: pickLongestSubstantiveClause(ev.turn.answerText),
        verified: true,
        grounding: 'verbatim',
        point: `Q${ev.question.index} 遇到盲区直接放弃冷场`,
        explanation:
          '面对不熟悉的知识点直接说“不会/不知道”并结束回答，会让面试官认为缺乏排错主动性与排查思维。',
        suggestedRewrite:
          '建议改为三步回应：先诚实说明当前未深入实操过 → 再说出关联原理或你的排查思路（查官方文档/看日志/抓包验证） → 最后表示会后立刻补齐。',
      });
    } else if (ev.triggeredRedFlags.length === 0 && ev.turn.answerText.trim().length < 25) {
      deductions.push({
        questionIndex: ev.question.index,
        quote: pickLongestSubstantiveClause(ev.turn.answerText) || '（作答过短）',
        verified: ev.turn.answerText.trim().length > 0,
        grounding: ev.turn.answerText.trim().length > 0 ? 'verbatim' : 'none',
        point: `Q${ev.question.index} 回答过于简略，证据支撑不足`,
        explanation: `该题仅用极少文字作答，缺少具体步骤、工具或原理支撑，容易被面试官判定为“准备不充分”。`,
        suggestedRewrite: `可参考结构展开：${ev.question.referenceSkeleton.slice(0, 90)}...`,
      });
    } else if (ev.triggeredRedFlags.length === 0 && ev.missedExpected.length >= 2) {
      deductions.push({
        questionIndex: ev.question.index,
        quote: pickLongestSubstantiveClause(ev.turn.answerText),
        verified: true,
        grounding: 'verbatim',
        point: `Q${ev.question.index} 遗漏核心要点（如「${ev.missedExpected[0].label}」）`,
        explanation: `当前回答虽有一定内容，但未覆盖「${ev.missedExpected
          .slice(0, 2)
          .map((m) => m.label)
          .join('」「')}」等关键评分点。`,
        suggestedRewrite: `补充以下核心动作后即可大幅提分：${ev.missedExpected.map((m) => m.label).join('、')}。`,
      });
    }

    for (const followUp of ev.followUps) {
      if (followUp.turn.premiseCorrected) continue;
      if (followUp.score >= 12) {
        highlights.push({
          questionIndex: ev.question.index,
          turnKind: 'followup',
          followUpId: followUp.node.id,
          quote: findBestClauseForKeywords(
            followUp.turn.answerText,
            followUp.node.expectedPoints.flatMap((p) => [...p.keywords, ...(p.synonyms ?? [])])
          ),
          verified: true,
          grounding: 'verbatim',
          point: `扛住了追问「${followUp.node.label}」`,
          explanation: `面试官顺着你的回答往下挖一层（${DEPTH_LABELS[followUp.node.depth]}），你仍然给出了具体判断，这是区分"背过"和"做过"的关键证据。`,
        });
      } else {
        deductions.push({
          questionIndex: ev.question.index,
          turnKind: 'followup',
          followUpId: followUp.node.id,
          quote: pickLongestSubstantiveClause(followUp.turn.answerText),
          verified: true,
          grounding: 'verbatim',
          point: `追问「${followUp.node.label}」没接住`,
          explanation: `面试官把问题推进到 ${DEPTH_LABELS[followUp.node.depth]}，你的回答没有覆盖关键判断点。真实一面里，这一刀往往决定评级。`,
          suggestedRewrite: buildFollowUpRescueAdvice(followUp.node, followUp.turn),
        });
      }
    }
  }

  if (highlights.length === 0) {
    const bestEval = [...evals].sort((a, b) => b.questionScore - a.questionScore)[0];
    if (bestEval && bestEval.turn.answerText.trim().length > 0) {
      highlights.push({
        questionIndex: bestEval.question.index,
        quote: pickLongestSubstantiveClause(bestEval.turn.answerText),
        verified: true,
        grounding: 'verbatim',
        point: `Q${bestEval.question.index} 保持了完整作答态度`,
        explanation: '虽未命中足够多高分关键词，但正面回应了面试官问题，建议在此基础上补全技术细节与步骤词。',
      });
    }
  }

  const questionReviews: QuestionReview[] = evals.map((ev) => {
    const answeredLevels = [
      ...ev.hitExpected.map((p) => pointWeight(p)),
      ...ev.followUps.flatMap((f) => f.node.expectedPoints.map((p) => p.level ?? 2)),
    ];
    return {
      questionIndex: ev.question.index,
      stage: ev.question.stage,
      questionTitle: ev.question.title,
      answerExcerpt:
        ev.turn.answerText.trim().length > 90
          ? `${ev.turn.answerText.trim().slice(0, 90)}...`
          : ev.turn.answerText.trim(),
      score: ev.questionScore,
      maxScore: 20,
      hitPoints: ev.hitExpected.map((p) => p.label),
      hitPointEvidences: ev.hitPointEvidences,
      missedPoints: ev.missedExpected.map((p) => p.label),
      referenceSkeleton: ev.question.referenceSkeleton,
      depthLevel: answeredLevels.length > 0 ? Math.max(...answeredLevels) : undefined,
      followUps: ev.followUps.map((f) => f.review),
    };
  });

  const depthProfile = computeDepthProfile(evals);

  const sortedDims = [...dimensions].sort(
    (a, b) => a.score / Math.max(a.maxScore, 1) - b.score / Math.max(b.maxScore, 1)
  );
  const weakestDim = sortedDims[0];
  const strongestDim = sortedDims[sortedDims.length - 1];

  const nextActions: string[] = [];
  if (deductions.some((d) => d.point.includes('红线'))) {
    nextActions.push('优先纠正合规/应急红线表达：任何未授权测试或直接断电重启在真实面试中都会一票否决。');
  }
  if (deductions.some((d) => d.point.includes('没接住'))) {
    const missedFollowUp = evals
      .flatMap((e) => e.followUps)
      .filter((f) => !f.turn.premiseCorrected && f.score < 12)
      .sort((a, b) => a.score - b.score)[0];
    if (missedFollowUp) {
      nextActions.push(
        `专攻被追问打穿的那一层：「${missedFollowUp.node.label}」这一类问题要练到能连续讲 60 秒，标准示范见逐题复盘里的追问卡片。`
      );
    }
  }
  const l3l4 = depthProfile.filter((d) => d.level >= 3);
  const deepHit = l3l4.reduce((acc, d) => acc + d.hit, 0);
  const deepTotal = l3l4.reduce((acc, d) => acc + d.total, 0);
  if (deepTotal > 0 && deepHit / deepTotal < 0.4) {
    nextActions.push(
      `你的回答整体停在 L1/L2（名词与流程），L3 边界与对抗层命中率仅 ${Math.round(
        (deepHit / deepTotal) * 100
      )}%。建议每题都补一句"如果对方刻意绕过会怎样"。`
    );
  }
  nextActions.push(
    `重点补强「${weakestDim.label}」（当前 ${weakestDim.score}/${weakestDim.maxScore}）：对照下方逐题复盘中的“遗漏得分点”重写答案后立即再测一轮。`
  );
  nextActions.push('回答场景题和项目题时强制使用“1-2-3 步骤词 + 具体工具/日志路径 + 量化结果”，让得分点一眼可见。');

  const followUpTotal = evals.reduce((acc, e) => acc + e.followUps.length, 0);
  const summary = `本轮「${role.name}」模拟面试综合得分 ${overallScore}/100（${readinessLevel}），共触发 ${followUpTotal} 次追问。亮点集中在「${strongestDim.label}」（${strongestDim.score}/${strongestDim.maxScore}），主要失分在「${weakestDim.label}」（${weakestDim.score}/${weakestDim.maxScore}）。${
    overallScore >= 70
      ? '已具备参加目标岗位实习一面门槛，建议针对逐题漏点打磨话术后冲刺高分。'
      : '距离 70 分实习通过线仍有差距，建议结合每条原文减分证据改写薄弱题后立即二刷验证提分。'
  }`;

  const groundingStats = { verbatim: 0, clause: 0, fallback: 0, none: 0 };
  for (const item of [...highlights, ...deductions]) {
    groundingStats[item.grounding] += 1;
  }

  return {
    generatedAt: new Date().toISOString(),
    scoringMode: 'offline-rule',
    overallScore,
    passThreshold: 70,
    readinessLevel,
    summary,
    dimensions,
    highlights: highlights.slice(0, 5),
    deductions: deductions.slice(0, 6),
    unverifiedEvidences: [],
    questionReviews,
    nextActions: nextActions.slice(0, 4),
    depthProfile,
    groundingStats,
  };
}
