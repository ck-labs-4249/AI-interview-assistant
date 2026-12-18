import {
  AnswerTurn,
  FollowUpNode,
  FollowUpReview,
  FollowUpTrigger,
  HitPointEvidence,
  PointMatcher,
  QuestionBlueprint,
} from '../../shared/types.ts';
import {
  hasAffirmativeTerm,
  matchPoint,
  matchPointWithEvidence,
  matchesRedFlag,
  pointWeight,
} from './textMatch.ts';

/**
 * 追问引擎：把"5 题问卷"变成"5 主线 + 最多 3 次追问"。
 * 全部规则化，不依赖 LLM，保证离线/断网时依然能跑完整场。
 */

export const MAX_FOLLOW_UPS_PER_SESSION = 3;

const CONCRETE_DETAIL_PATTERN =
  /(burp|sqlmap|nmap|nuclei|xray|wireshark|tcpdump|iptables|nginx|tomcat|redis|iis|apache|shiro|fastjson|log4j|struts|weblogic|dvwa|pikachu|vulhub|autorize|goby|fofa|hunter|哥斯拉|冰蝎|蚁神|蚁剑|菜刀|edr|hids|态势感知|天眼|waf|堡垒机|等保|pdcerf)/i;

const STRUCTURE_MARKERS = ['首先', '第一', '其次', '第二', '第三', '然后', '接着', '最后', '1.', '1）', '2.', '2）'];

export interface AnswerSignal {
  /** 深度加权命中率（L1 权重 1 → L4 权重 4） */
  weightRatio: number;
  bonusHits: number;
  redFlagHits: number;
  answerLength: number;
  mentionsConcreteDetail: boolean;
  hasStructure: boolean;
}

export function computeAnswerSignal(
  question: QuestionBlueprint,
  turn: AnswerTurn
): AnswerSignal {
  const text = turn.answerText.trim();
  const lower = text.toLowerCase();

  let matchedWeight = 0;
  let totalWeight = 0;
  for (const point of question.expectedPoints) {
    const weight = pointWeight(point);
    totalWeight += weight;
    if (matchPoint(lower, point).hit) matchedWeight += weight;
  }

  const bonusHits = question.bonusSignals.filter((b) => matchPoint(lower, b).hit).length;
  const redFlagHits = question.redFlags.filter((r) => matchesRedFlag(lower, r).hit).length;

  const hasStructure = STRUCTURE_MARKERS.filter((m) => lower.includes(m.toLowerCase())).length >= 2;

  return {
    weightRatio: totalWeight > 0 ? matchedWeight / totalWeight : 0,
    bonusHits,
    redFlagHits,
    answerLength: text.length,
    mentionsConcreteDetail: CONCRETE_DETAIL_PATTERN.test(text),
    hasStructure,
  };
}

const TRIGGER_PRIORITY: FollowUpTrigger[] = [
  'red_flag',
  'weak_answer',
  'strong_answer',
  'bonus_detail',
];

function triggerSatisfied(trigger: FollowUpTrigger, signal: AnswerSignal): boolean {
  switch (trigger) {
    case 'red_flag':
      return signal.redFlagHits > 0;
    case 'weak_answer':
      return signal.weightRatio <= 0.4 && signal.answerLength >= 25;
    case 'strong_answer':
      return signal.weightRatio >= 0.75 || signal.bonusHits >= 1;
    case 'bonus_detail':
      return signal.mentionsConcreteDetail;
  }
}

const TRIGGER_REASONS: Record<FollowUpTrigger, string> = {
  red_flag: '回答踩中了这道题的红线，面试官会当场追问来确认你是"没想过"还是"想清楚后仍然这么选"。',
  weak_answer: '这道题命中率偏低，面试官会下探一层给你台阶，看你是"没做过"还是"做过但没组织好"。',
  strong_answer: '作答覆盖面很好，面试官会顺势往更深的边界与对抗场景追问，区分"看过书"和"动过手"。',
  bonus_detail: '回答里出现了具体工具或项目细节，面试官会顺着细节核实真实性。',
};

export interface FollowUpDecision {
  node: FollowUpNode;
  trigger: FollowUpTrigger;
  reason: string;
}

export function satisfiesRequires(node: FollowUpNode, answerText?: string): boolean {
  if (!node.requires || node.requires.length === 0) return true;
  if (!answerText) return false;
  return hasAffirmativeTerm(answerText, node.requires);
}

const PREMISE_CORRECTION_RE =
  /我没(有)?(说过|提到|讲过|提)|前面没(有)?(说过|提到|具体说)|并没有(说过|提到)|我没按.{0,12}走|我刚才没/;

export function isPremiseCorrection(answerText: string): boolean {
  return PREMISE_CORRECTION_RE.test(answerText.trim());
}

/**
 * 决定这一题是否追问。返回 null 表示直接进入下一道主线题。
 */
export function decideFollowUp(
  question: QuestionBlueprint,
  signal: AnswerSignal,
  askedIds: string[],
  totalAsked: number,
  maxTotal: number = MAX_FOLLOW_UPS_PER_SESSION,
  answerText?: string
): FollowUpDecision | null {
  if (totalAsked >= maxTotal) return null;
  if (signal.answerLength < 8) return null;

  const available = question.followUps.filter((node) => !askedIds.includes(node.id));
  if (available.length === 0) return null;

  for (const trigger of TRIGGER_PRIORITY) {
    if (!triggerSatisfied(trigger, signal)) continue;
    const node = available.find(
      (candidate) => candidate.trigger === trigger && satisfiesRequires(candidate, answerText)
    );
    if (!node) continue;
    return { node, trigger, reason: TRIGGER_REASONS[trigger] };
  }

  return null;
}

export interface ScoredFollowUp {
  score: number;
  hitPoints: PointMatcher[];
  hitPointEvidences: HitPointEvidence[];
  missedPoints: PointMatcher[];
}

/** 追问单独计分（0-20），最终按 25% 折算进主线题。 */
export function scoreFollowUpAnswer(node: FollowUpNode, turn: AnswerTurn): ScoredFollowUp {
  const text = turn.answerText.trim();

  const hitPoints: PointMatcher[] = [];
  const hitPointEvidences: HitPointEvidence[] = [];
  const missedPoints: PointMatcher[] = [];
  let matchedWeight = 0;
  let totalWeight = 0;

  for (const point of node.expectedPoints) {
    const weight = pointWeight(point);
    totalWeight += weight;
    const res = matchPointWithEvidence(text, point);
    if (res.hit && res.quote) {
      hitPoints.push(point);
      hitPointEvidences.push({ point: point.label, quote: res.quote });
      matchedWeight += weight;
    } else {
      missedPoints.push(point);
    }
  }

  const ratio = totalWeight > 0 ? matchedWeight / totalWeight : 0;
  let raw = 2 + ratio * 15;
  if (text.length >= 60) raw += 2;
  else if (text.length >= 25) raw += 1;

  return {
    score: Math.max(0, Math.min(20, Math.round(raw))),
    hitPoints,
    hitPointEvidences,
    missedPoints,
  };
}

export function buildFollowUpReview(node: FollowUpNode, turn: AnswerTurn): FollowUpReview {
  const scored = scoreFollowUpAnswer(node, turn);
  const text = turn.answerText.trim();
  const excerpt = text.length > 90 ? `${text.slice(0, 90)}...` : text || '（无内容）';

  return {
    followUpId: node.id,
    label: node.label,
    depth: node.depth,
    prompt: node.prompt,
    answerExcerpt: excerpt,
    score: scored.score,
    maxScore: 20,
    hitPoints: scored.hitPoints.map((p) => p.label),
    hitPointEvidences: scored.hitPointEvidences,
    missedPoints: scored.missedPoints.map((p) => p.label),
    modelAnswer: node.modelAnswer,
    ...(turn.premiseCorrected ? { premiseCorrected: true } : {}),
  };
}

/** 追问导致冷场时的救场话术（盲区三步法），供报告直接引用。 */
export function buildFollowUpRescueAdvice(node: FollowUpNode, turn: AnswerTurn): string {
  const text = turn.answerText.trim();
  if (text.length >= 25) return node.modelAnswer;
  return `被追问时不要只回一句"不太清楚"。可以这样接：「这一块我没有独立做过，我的理解是……（说出你已知的部分）；如果要确认，我会先……（给出验证路径），面试后我会补上这部分。」标准示范：${node.modelAnswer}`;
}
