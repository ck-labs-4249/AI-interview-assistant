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
  splitClausesWithSpans,
} from './textMatch.ts';

const CLAUSE_QUOTE_MAX = 120;

function truncate(clause: string): string {
  return clause.length > CLAUSE_QUOTE_MAX
    ? `${clause.slice(0, CLAUSE_QUOTE_MAX - 3)}...`
    : clause;
}

interface IndexedTurn {
  turnIndex: number;
  turn: AnswerTurn;
}

function collectCandidateTurns(item: EvidenceItem, turns: AnswerTurn[]): IndexedTurn[] {
  const indexed: IndexedTurn[] = [];
  turns.forEach((turn, turnIndex) => {
    const kind = turn.kind ?? 'main';
    const belongsToQuestion =
      (kind === 'main' && turn.questionIndex === item.questionIndex) ||
      (kind === 'followup' && (turn.parentIndex ?? turn.questionIndex) === item.questionIndex);
    if (belongsToQuestion && turn.answerText.trim().length > 0) {
      indexed.push({ turnIndex, turn });
    }
  });

  if (indexed.length <= 1) return indexed;

  return [...indexed].sort((a, b) => {
    const scoreOf = (entry: IndexedTurn): number => {
      const kind = entry.turn.kind ?? 'main';
      if (item.followUpId && entry.turn.followUpId === item.followUpId) return 0;
      if (item.turnKind === 'followup') return kind === 'followup' ? 1 : 2;
      if (item.turnKind === 'main') return kind === 'main' ? 1 : 2;
      return kind === 'main' ? 1 : 2;
    };
    return scoreOf(a) - scoreOf(b);
  });
}

/**
 * Evidence Grounding Guard（三档可信度 · 全轮次原话绑定）：
 * - verbatim：原文逐字命中（含主线与追问轮次），绑定 turnIndex 与字符区间，计为已核验
 * - clause  ：归一化后命中（仅标点/空格差异），绑定对应轮次子句与字符区间，仍计为已核验
 * - fallback：仅在原文里挑了一句"最像"的话，属于弱关联，不采信、不进入加减分展示
 * - none    ：无有效作答
 */
export function verifyAndGroundEvidence(
  items: EvidenceItem[],
  turns: AnswerTurn[]
): EvidenceItem[] {
  return items.map((item) => {
    const candidates = collectCandidateTurns(item, turns);

    if (candidates.length === 0) {
      return {
        ...item,
        quote: '（该题未提供有效作答）',
        verified: false,
        grounding: 'none' as GroundingStrength,
      };
    }

    const rawQuote = item.quote.trim();

    // 1. 精确逐字命中（支持跨主线 + 追问查找，防止追问证据误挂主问题）
    if (rawQuote) {
      for (const { turn, turnIndex } of candidates) {
        const idx = turn.answerText.indexOf(rawQuote);
        if (idx >= 0) {
          return {
            ...item,
            quote: rawQuote,
            verified: true,
            grounding: 'verbatim' as GroundingStrength,
            turnKind: turn.kind ?? 'main',
            ...(turn.followUpId ? { followUpId: turn.followUpId } : {}),
            turnIndex,
            quoteStart: idx,
            quoteEnd: idx + rawQuote.length,
          };
        }
      }
    }

    // 2. 归一化子句命中
    const normalizedQuote = normalizeForMatch(rawQuote);
    if (normalizedQuote.length >= 4) {
      for (const { turn, turnIndex } of candidates) {
        const normalizedAnswer = normalizeForMatch(turn.answerText);
        if (!normalizedAnswer.includes(normalizedQuote)) continue;

        const spans = splitClausesWithSpans(turn.answerText);
        const matchedSpan = spans.find((s) =>
          normalizeForMatch(s.clause).includes(normalizedQuote)
        );
        if (matchedSpan) {
          return {
            ...item,
            quote: truncate(matchedSpan.clause),
            verified: true,
            grounding: 'clause' as GroundingStrength,
            turnKind: turn.kind ?? 'main',
            ...(turn.followUpId ? { followUpId: turn.followUpId } : {}),
            turnIndex,
            quoteStart: matchedSpan.start,
            quoteEnd: matchedSpan.end,
          };
        }
      }
    }

    // 3. 弱关联兜底：标记为未采信（由 evaluateSession 隔离，不计入加减分展示）
    const targetRef = `${item.quote} ${item.point} ${item.explanation}`;
    let bestEntry = candidates[0];
    let bestSpan = splitClausesWithSpans(candidates[0].turn.answerText)[0] ?? {
      clause: candidates[0].turn.answerText.trim(),
      start: 0,
      end: candidates[0].turn.answerText.length,
    };
    let bestScore = -1;

    for (const entry of candidates) {
      const spans = splitClausesWithSpans(entry.turn.answerText);
      const list =
        spans.length > 0
          ? spans
          : [
              {
                clause: entry.turn.answerText.trim(),
                start: 0,
                end: entry.turn.answerText.length,
              },
            ];
      for (const span of list) {
        const score = bigramOverlapScore(targetRef, span.clause);
        if (score > bestScore) {
          bestScore = score;
          bestEntry = entry;
          bestSpan = span;
        }
      }
    }

    return {
      ...item,
      quote: truncate(bestSpan.clause),
      verified: false,
      grounding: 'fallback' as GroundingStrength,
      turnKind: bestEntry.turn.kind ?? 'main',
      ...(bestEntry.turn.followUpId ? { followUpId: bestEntry.turn.followUpId } : {}),
      turnIndex: bestEntry.turnIndex,
      quoteStart: bestSpan.start,
      quoteEnd: bestSpan.end,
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

  const correctedFollowUp = turns.some((t) => t.kind === 'followup' && t.premiseCorrected);
  const nextActions = correctedFollowUp
    ? report.nextActions.filter((a) => !/PDCERF/i.test(a))
    : [...report.nextActions];

  if (reverseQuestionReview && reverseQuestionReview.score < 6) {
    const missedHint =
      reverseQuestionReview.missedCategories.slice(0, 2).join(' / ') ||
      '团队技术栈现状 / 实习生职责与成长路径';
    if (reverseQuestionReview.triggeredRedFlags.some((f) => f.includes('放弃'))) {
      nextActions.push(
        `反问环节是你的免费送分题：面试前固定准备 2 个围绕「${missedHint}」的问题，不要答"没有了"。`
      );
    } else if (reverseQuestionReview.missedCategories.length > 0) {
      nextActions.push(
        `反问环节可再补强：下次优先从「${missedHint}」中挑 1 个与日常工作相关的问题。`
      );
    }
  }
  if (facialCoaching && facialCoaching.improvements.length > 0) {
    nextActions.push(`仪态改进：${facialCoaching.improvements[0]}`);
  }

  const groundedHighlights = verifyAndGroundEvidence(report.highlights, turns);
  const groundedDeductions = verifyAndGroundEvidence(report.deductions, turns);
  const allGrounded = [...groundedHighlights, ...groundedDeductions];

  return {
    ...report,
    // 严格隔离未通过核验的 fallback/none 条目：绝不放进加减分证据列
    highlights: groundedHighlights.filter((item) => item.verified),
    deductions: groundedDeductions.filter((item) => item.verified),
    unverifiedEvidences: allGrounded.filter((item) => !item.verified),
    nextActions: (nextActions.length > 0 ? nextActions : base.nextActions).slice(0, 5),
    groundingStats: summarizeGrounding(allGrounded),
    ...(reverseQuestionReview ? { reverseQuestionReview } : {}),
    ...(facialCoaching ? { facialCoaching } : {}),
  };
}
