import {
  AnswerTurn,
  EvidenceItem,
  EvidenceReport,
  GroundingStats,
  GroundingStrength,
  RoleProfile,
} from '../../shared/types.ts';
import { LLMProvider } from '../llm/provider.ts';
import { buildFacialCoachingSummary } from './facialCoaching.ts';
import { scoreReverseQuestion } from './reverseScorer.ts';
import { scoreWithRuleEngine } from './ruleScorer.ts';
import {
  bigramOverlapScore,
  normalizeForMatch,
  splitIntoClauses,
} from './textMatch.ts';

const CLAUSE_QUOTE_MAX = 120;

function truncate(clause: string): string {
  return clause.length > CLAUSE_QUOTE_MAX
    ? `${clause.slice(0, CLAUSE_QUOTE_MAX - 3)}...`
    : clause;
}

/**
 * Evidence Grounding Guard（三档可信度）：
 * - verbatim：原文逐字命中，可高亮回链，计为已核验
 * - clause  ：归一化后命中（仅标点/空格差异），仍计为已核验
 * - fallback：仅在原文里挑了一句"最像"的话，属于弱关联，不采信、不计入核验率
 * - none    ：无有效作答
 *
 * 旧实现把 fallback 也标成 verified=true，等于给"证据"盖了一个假的核验章，
 * 这恰恰是本产品最核心的卖点，必须严格区分。
 */
export function verifyAndGroundEvidence(
  items: EvidenceItem[],
  turns: AnswerTurn[]
): EvidenceItem[] {
  const mainTurnByIndex = new Map<number, AnswerTurn>();
  for (const turn of turns) {
    if ((turn.kind ?? 'main') === 'main') mainTurnByIndex.set(turn.questionIndex, turn);
  }

  const resolveAnswerText = (item: EvidenceItem): string =>
    mainTurnByIndex.get(item.questionIndex)?.answerText.trim() ?? '';

  return items.map((item) => {
    const answerText = resolveAnswerText(item);

    if (!answerText) {
      return {
        ...item,
        quote: '（该题未提供有效作答）',
        verified: false,
        grounding: 'none' as GroundingStrength,
      };
    }

    const rawQuote = item.quote.trim();
    if (rawQuote && answerText.includes(rawQuote)) {
      return { ...item, quote: rawQuote, verified: true, grounding: 'verbatim' as GroundingStrength };
    }

    const normalizedAnswer = normalizeForMatch(answerText);
    const normalizedQuote = normalizeForMatch(rawQuote);
    const clauses = splitIntoClauses(answerText);

    if (normalizedQuote.length >= 4 && normalizedAnswer.includes(normalizedQuote)) {
      const matchingClause = clauses.find((c) => normalizeForMatch(c).includes(normalizedQuote));
      if (matchingClause) {
        return {
          ...item,
          quote: truncate(matchingClause),
          verified: true,
          grounding: 'clause' as GroundingStrength,
        };
      }
    }

    // 弱关联兜底：只挑与结论最接近的原句子句，并明确标记为未采信
    const targetRef = `${item.quote} ${item.point}`;
    let bestClause = clauses[0] ?? answerText;
    let bestScore = -1;
    for (const clause of clauses) {
      const score = bigramOverlapScore(targetRef, clause);
      if (score > bestScore) {
        bestScore = score;
        bestClause = clause;
      }
    }

    return {
      ...item,
      quote: truncate(bestClause),
      verified: false,
      grounding: 'fallback' as GroundingStrength,
    };
  });
}

export function summarizeGrounding(items: EvidenceItem[]): GroundingStats {
  const stats: GroundingStats = { verbatim: 0, clause: 0, fallback: 0, none: 0 };
  for (const item of items) {
    stats[item.grounding] += 1;
  }
  return stats;
}

/** LLM 报告的自洽性校验：维度分和总分必须对得上，否则以维度分为准重算。 */
function reconcileOverallScore(report: EvidenceReport): EvidenceReport {
  const dimSum = report.dimensions.reduce((acc, d) => acc + d.score, 0);
  const diff = Math.abs(dimSum - report.overallScore);
  const overallScore = diff > 3 ? Math.max(0, Math.min(100, dimSum)) : report.overallScore;
  const readinessLevel =
    overallScore >= 85
      ? '表现优秀'
      : overallScore >= 70
      ? '达到实习通过线'
      : overallScore >= 55
      ? '接近通过线'
      : '尚未就绪';
  return { ...report, overallScore, readinessLevel };
}

export async function evaluateSession(
  role: RoleProfile,
  turns: AnswerTurn[],
  llmProvider: LLMProvider | null = null
): Promise<EvidenceReport> {
  // 规则引擎始终运行：追问评分、深度画像、原文证据都依赖它的确定性计算
  const base = scoreWithRuleEngine(role, turns);
  let report: EvidenceReport = base;

  if (llmProvider) {
    const llmReport = await llmProvider.scoreInterview(role, turns);
    if (llmReport) {
      const merged: EvidenceReport = {
        ...llmReport,
        // 追问是本地状态机的产物，LLM 看不到，必须用规则引擎的结论覆盖
        questionReviews: base.questionReviews,
        depthProfile: base.depthProfile,
        groundingStats: base.groundingStats,
      };
      report = reconcileOverallScore(merged);
    }
  }

  const facialCoaching = buildFacialCoachingSummary(role, turns);
  const reverseTurn = turns.find((t) => t.kind === 'reverse');
  const reverseQuestionReview = scoreReverseQuestion(role, reverseTurn);

  const nextActions = [...report.nextActions];
  if (reverseQuestionReview && reverseQuestionReview.score < 6) {
    nextActions.push(
      '反问环节是你的免费送分题：面试前固定准备 2 个问题（团队技术栈现状 / 实习生职责与成长路径），不要答"没有了"。'
    );
  }
  if (facialCoaching && facialCoaching.improvements.length > 0) {
    nextActions.push(`仪态改进：${facialCoaching.improvements[0]}`);
  }

  const groundedHighlights = verifyAndGroundEvidence(report.highlights, turns);
  const groundedDeductions = verifyAndGroundEvidence(report.deductions, turns);

  return {
    ...report,
    highlights: groundedHighlights,
    deductions: groundedDeductions,
    nextActions: nextActions.slice(0, 5),
    groundingStats: summarizeGrounding([...groundedHighlights, ...groundedDeductions]),
    ...(reverseQuestionReview ? { reverseQuestionReview } : {}),
    ...(facialCoaching ? { facialCoaching } : {}),
  };
}
