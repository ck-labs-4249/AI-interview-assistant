import { AnswerTurn, ReverseQuestionReview, RoleProfile } from '../../shared/types.ts';

const DECLINE_PHRASE_RE =
  /没有(?:什么|啥)?(?:想|要|好|可以)?问的?|没什么(?:想|要|好)?问的?/g;

const SUBSTANTIVE_QUESTION_RE =
  /[？?]|(?:怎么|如何|什么|哪[里类些个块]|是否|有没有|能否|可以吗|吗|呢|多久|几轮|多少|主要|会不会|最应该|推荐|机会|带教|轮岗|转正|加分|练习)/;

function hasSubstantiveQuestion(text: string): boolean {
  const cleaned = text.replace(DECLINE_PHRASE_RE, '').trim();
  return cleaned.length >= 6 && SUBSTANTIVE_QUESTION_RE.test(cleaned);
}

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

  const substantive = hasSubstantiveQuestion(text);

  const hitCategories = config.categories.filter((category) =>
    category.keywords.some((kw) => lower.includes(kw.toLowerCase()))
  );
  const missedCategories = config.categories.filter((c) => !hitCategories.includes(c));

  const triggeredRedFlags = config.redFlags
    .filter((rule) => {
      if (rule.label.includes('放弃') && substantive) {
        return false;
      }
      return rule.keywords.some((kw) => lower.includes(kw.toLowerCase()));
    })
    .map((rule) => rule.label);

  const base =
    hitCategories.length === 0 && substantive && triggeredRedFlags.length === 0
      ? 4
      : 2 + (hitCategories.length / config.categories.length) * 7;
  const varietyBonus = hitCategories.length >= 2 ? 1 : 0;
  const penalty = triggeredRedFlags.length * 3;
  const score = Math.max(0, Math.min(10, Math.round(base + varietyBonus - penalty)));

  const hitText = hitCategories.map((c) => `「${c.label}」`).join('、');
  const missedHint = missedCategories
    .slice(0, 2)
    .map((c) => `「${c.label}」`)
    .join('或');

  let verdict: string;
  if (triggeredRedFlags.some((flag) => flag.includes('放弃'))) {
    verdict =
      '反问环节基本弃权。真实面试官会把"没有问题"解读为对岗位没兴趣或没做功课，这等于主动放弃最后三分钟的加分机会。';
  } else if (triggeredRedFlags.length > 0) {
    verdict =
      '技术一面优先聚焦业务场景、团队技术栈与实习职责；薪资和作息建议留到 HR 面再沟通，避免一上来把关注点放在加班与待遇上。';
  } else if (hitCategories.length === 0) {
    verdict = substantive
      ? `你提出了具体问题，有主动沟通意识，但尚未覆盖该岗位的核心反问维度（如${
          missedHint || '团队现状与职责边界'
        }）。建议下一轮补 1 个与日常工作强相关的问题。`
      : `反问内容偏泛、未形成明确提问，建议固定准备 2 个围绕${
          missedHint || '团队现状与职责边界'
        }的问题带进考场。`;
  } else if (missedCategories.length === 0) {
    verdict = `反问表现非常出色：已完整覆盖${hitText}全部关键角度，能直接向面试官展示你对岗位工作与团队痛点的成熟理解。`;
  } else if (hitCategories.length >= 2) {
    verdict = `反问质量高于多数实习生：你已经问到了${hitText}，体现出明确的岗位思考；若时间充裕，可顺带补充${missedHint}。`;
  } else {
    verdict = `有反问意识，已问到${hitText}；建议再补 1 个与${missedHint}相关的问题，把两分钟反问的区分度拉满。`;
  }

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
