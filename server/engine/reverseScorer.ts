import { AnswerTurn, ReverseQuestionReview, RoleProfile } from '../../shared/types.ts';

/**
 * 反问环节评分（0-10，不计入 100 分总分，只作为岗位成熟度评级）。
 * 真实一面里"你有什么想问我的"是免费送分题，答"没有了"是最常见的送命操作。
 */
export function scoreReverseQuestion(
  role: RoleProfile,
  turn: AnswerTurn | undefined
): ReverseQuestionReview | undefined {
  if (!turn) return undefined;

  const text = turn.answerText.trim();
  const lower = text.toLowerCase();
  const config = role.reverseQuestion;

  if (!text) {
    return {
      answerText: '',
      score: 0,
      maxScore: 10,
      hitCategories: [],
      missedCategories: config.categories.map((c) => c.label),
      triggeredRedFlags: ['未作答反问环节'],
      verdict:
        '反问环节空着等于主动放弃了一次展示岗位理解的机会。真实面试至少准备 2 个问题：一个问团队现状，一个问实习生职责边界。',
      modelAnswer: config.modelAnswer,
    };
  }

  const hitCategories = config.categories.filter((category) =>
    category.keywords.some((kw) => lower.includes(kw.toLowerCase()))
  );
  const missedCategories = config.categories.filter((c) => !hitCategories.includes(c));

  const triggeredRedFlags = config.redFlags
    .filter((rule) => rule.keywords.some((kw) => lower.includes(kw.toLowerCase())))
    .map((rule) => rule.label);

  const base = 2 + (hitCategories.length / config.categories.length) * 7;
  const varietyBonus = hitCategories.length >= 2 ? 1 : 0;
  const penalty = triggeredRedFlags.length * 3;
  const score = Math.max(0, Math.min(10, Math.round(base + varietyBonus - penalty)));

  const verdict =
    triggeredRedFlags.length > 0
      ? '反问环节基本弃权。真实面试官会把"没有问题"解读为对岗位没兴趣或没做功课，这等于主动放弃最后三分钟的加分机会。'
      : score >= 8
      ? '反问质量高于多数实习生：既关心团队现状也关心自己的职责边界，等于当场展示了一次岗位理解。'
      : score >= 5
      ? '有反问意识，但问题还停留在"了解情况"层面，建议再补一个关于技术栈或成长路径的具体问题。'
      : '反问环节偏弱。面试官会把"没有问题"解读为"对岗位没兴趣"或"没做功课"，建议固定准备 2 个问题带进考场。';

  return {
    answerText: text.length > 160 ? `${text.slice(0, 160)}...` : text,
    score,
    maxScore: 10,
    hitCategories: hitCategories.map((c) => c.label),
    missedCategories: missedCategories.map((c) => c.label),
    triggeredRedFlags,
    verdict,
    modelAnswer: config.modelAnswer,
  };
}
