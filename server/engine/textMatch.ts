import { PointMatcher, RedFlagRule } from '../../shared/types.ts';

/** 评分体系里的通用文本工具：切句、同义匹配、反复述、否定语境、评分操纵检测。 */

export function normalizeForMatch(text: string): string {
  return text
    .replace(/[\s，。！？、；：“”"'‘’（）()【】\[\],.!?;:\-——]/g, '')
    .toLowerCase();
}

export function splitIntoClauses(text: string): string[] {
  const normalized = text.replace(/\r\n/g, '\n').trim();
  if (!normalized) return [];
  const clauses = normalized
    .split(/[。！？!?；;\n]+/)
    .map((part) => part.trim())
    .filter((part) => part.length > 0);
  return clauses.length > 0 ? clauses : [normalized];
}

const CLAUSE_QUOTE_MAX = 120;

function truncateClause(clause: string): string {
  return clause.length > CLAUSE_QUOTE_MAX
    ? `${clause.slice(0, CLAUSE_QUOTE_MAX - 3)}...`
    : clause;
}

export function findBestClauseForKeywords(answerText: string, keywords: string[]): string {
  const clauses = splitIntoClauses(answerText);
  if (clauses.length === 0) return answerText.trim();

  let bestClause = clauses[0];
  let bestHits = -1;

  for (const clause of clauses) {
    const lower = clause.toLowerCase();
    let hits = 0;
    for (const kw of keywords) {
      if (lower.includes(kw.toLowerCase())) hits += 1;
    }
    if (hits > bestHits) {
      bestHits = hits;
      bestClause = clause;
    }
  }

  return truncateClause(bestClause);
}

export function pickLongestSubstantiveClause(answerText: string): string {
  const clauses = splitIntoClauses(answerText);
  if (clauses.length === 0) return answerText.trim();
  const picked = [...clauses].sort((a, b) => b.length - a.length)[0];
  return truncateClause(picked);
}

export function getBigrams(text: string): Set<string> {
  const clean = normalizeForMatch(text);
  const bigrams = new Set<string>();
  if (clean.length < 2) {
    if (clean.length === 1) bigrams.add(clean);
    return bigrams;
  }
  for (let i = 0; i < clean.length - 1; i++) {
    bigrams.add(clean.slice(i, i + 2));
  }
  return bigrams;
}

export function bigramOverlapScore(a: string, b: string): number {
  const setA = getBigrams(a);
  const setB = getBigrams(b);
  if (setA.size === 0 || setB.size === 0) return 0;
  let overlap = 0;
  for (const item of setA) {
    if (setB.has(item)) overlap += 1;
  }
  return overlap / Math.max(setA.size, 1);
}

/**
 * 反"复述题目"检测：把题干原样背一遍也能命中一堆关键词，
 * 用与题干的双 bigram 重合度把这类答案的可信度打下来。
 */
export function restatementRatio(answerText: string, questionPrompt: string): number {
  const answer = normalizeForMatch(answerText);
  const prompt = normalizeForMatch(questionPrompt);
  if (answer.length < 12 || prompt.length < 12) return 0;
  return Number(bigramOverlapScore(answer, prompt).toFixed(2));
}

const NEGATION_TOKENS = [
  '不',
  '没',
  '未',
  '无',
  '别',
  '勿',
  '拒绝',
  '避免',
  '禁止',
  '绝不',
  '并非',
  '不是',
  '不再',
  '不用',
];

const TRAILING_NEGATION_TOKENS = [
  '不太会',
  '不会',
  '没用过',
  '没做过',
  '不熟悉',
  '不太熟',
  '不太懂',
  '不了解',
  '不清楚',
  '没学过',
  '没接触过',
  '不懂',
  '没配过',
  '没写过',
  '没测过',
  '没用',
  '没做',
  '没碰过',
  '不怎么会',
];

const CLAUSE_BREAK_RE = /[，。！？!?；;,\n]/;

/** 关键词本身就以否定词开头时（如"没备份"、"不直接"），不再做否定语境抑制。 */
function keywordStartsWithNegation(keyword: string): boolean {
  return NEGATION_TOKENS.some((token) => keyword.startsWith(token));
}

function sliceBeforeInClause(text: string, index: number, maxLen = 8): string {
  const raw = text.slice(Math.max(0, index - maxLen), index);
  const parts = raw.split(CLAUSE_BREAK_RE);
  return parts[parts.length - 1] ?? '';
}

function sliceAfterInClause(text: string, endIndex: number, maxLen = 8): string {
  const raw = text.slice(endIndex, Math.min(text.length, endIndex + maxLen));
  const parts = raw.split(CLAUSE_BREAK_RE);
  return parts[0] ?? '';
}

function hasNegationBefore(text: string, index: number): boolean {
  const window = sliceBeforeInClause(text, index, 8);
  return NEGATION_TOKENS.some((token) => window.includes(token));
}

export function hasNegationAround(textLower: string, index: number, kwLen: number): boolean {
  if (hasNegationBefore(textLower, index)) return true;
  const afterWindow = sliceAfterInClause(textLower, index + kwLen, 8);
  return TRAILING_NEGATION_TOKENS.some((token) => afterWindow.includes(token));
}

function isNegationIntentPoint(point: PointMatcher, lowerKw: string): boolean {
  if (keywordStartsWithNegation(lowerKw)) return true;
  return /拒绝|停止|不[能可要碰做改留删遍历]|禁止|避免|无害|未授权|未隔离|不出网|无回显|无法延时/.test(
    point.label
  );
}

export interface ClauseSpan {
  clause: string;
  start: number;
  end: number;
}

export function splitClausesWithSpans(text: string): ClauseSpan[] {
  const spans: ClauseSpan[] = [];
  const regex = /[^。！？!?；;\r\n]+/g;
  let match: RegExpExecArray | null;
  while ((match = regex.exec(text)) !== null) {
    const raw = match[0];
    const leadWs = raw.match(/^\s*/)?.[0].length ?? 0;
    const trailWs = raw.match(/\s*$/)?.[0].length ?? 0;
    const start = match.index + leadWs;
    const end = match.index + raw.length - trailWs;
    if (end > start) {
      spans.push({ clause: text.slice(start, end), start, end });
    }
  }
  return spans;
}

function findClauseSpanAt(answerText: string, index: number): ClauseSpan | null {
  const spans = splitClausesWithSpans(answerText);
  if (spans.length === 0) return null;
  const hit = spans.find((s) => index >= s.start && index < s.end);
  return hit ?? spans[0];
}

export interface PointMatchResult {
  hit: boolean;
  matchedBy?: string;
  voidedByAntiPattern?: string;
  quote?: string;
}

export function findAffirmativeKeywordMatch(
  answerText: string,
  point: PointMatcher
): { matchedBy: string; index: number; clause: string; start: number; end: number } | null {
  const textLower = answerText.toLowerCase();
  for (const anti of point.antiPatterns ?? []) {
    if (anti && textLower.includes(anti.toLowerCase())) {
      return null;
    }
  }

  const candidates = [...point.keywords, ...(point.synonyms ?? [])];
  for (const kw of candidates) {
    if (!kw) continue;
    const lowerKw = kw.toLowerCase();
    let from = 0;
    while (from <= textLower.length) {
      const idx = textLower.indexOf(lowerKw, from);
      if (idx < 0) break;
      const allow =
        isNegationIntentPoint(point, lowerKw) ||
        !hasNegationAround(textLower, idx, lowerKw.length);
      if (allow) {
        const span = findClauseSpanAt(answerText, idx);
        if (span && span.clause.trim().length > 0) {
          return {
            matchedBy: kw,
            index: idx,
            clause: truncateClause(span.clause),
            start: span.start,
            end: span.end,
          };
        }
      }
      from = idx + lowerKw.length;
    }
  }
  return null;
}

export function matchPointWithEvidence(
  answerText: string,
  point: PointMatcher
): PointMatchResult {
  const textLower = answerText.toLowerCase();
  for (const anti of point.antiPatterns ?? []) {
    if (anti && textLower.includes(anti.toLowerCase())) {
      return { hit: false, voidedByAntiPattern: anti };
    }
  }
  const hit = findAffirmativeKeywordMatch(answerText, point);
  if (!hit) return { hit: false };
  return { hit: true, matchedBy: hit.matchedBy, quote: hit.clause };
}

/** 得分点匹配：关键词 ∪ 同义词，命中反例则作废，并过滤否定声明（如"抓包不太会"）。 */
export function matchPoint(textLower: string, point: PointMatcher): PointMatchResult {
  for (const anti of point.antiPatterns ?? []) {
    if (anti && textLower.includes(anti.toLowerCase())) {
      return { hit: false, voidedByAntiPattern: anti };
    }
  }
  const candidates = [...point.keywords, ...(point.synonyms ?? [])];
  for (const kw of candidates) {
    if (!kw) continue;
    const lowerKw = kw.toLowerCase();
    let from = 0;
    while (from <= textLower.length) {
      const idx = textLower.indexOf(lowerKw, from);
      if (idx < 0) break;
      if (
        isNegationIntentPoint(point, lowerKw) ||
        !hasNegationAround(textLower, idx, lowerKw.length)
      ) {
        return { hit: true, matchedBy: kw };
      }
      from = idx + lowerKw.length;
    }
  }
  return { hit: false };
}

export function hasAffirmativeTerm(answerText: string, terms: string[]): boolean {
  const lower = answerText.toLowerCase();
  for (const kw of terms) {
    if (!kw) continue;
    const lowerKw = kw.toLowerCase();
    let from = 0;
    while (from <= lower.length) {
      const idx = lower.indexOf(lowerKw, from);
      if (idx < 0) break;
      if (keywordStartsWithNegation(lowerKw) || !hasNegationAround(lower, idx, lowerKw.length)) {
        return true;
      }
      from = idx + lowerKw.length;
    }
  }
  return false;
}

/** 深度层级权重：L1 记 1 分权重，L4 记 4 分权重。 */
export function pointWeight(point: PointMatcher): number {
  return point.level ?? 2;
}

/**
 * 红线匹配：带否定语境判断。
 * 「我不会先登进去」「绝对不能直接重启」这类正确表态不应被判减分。
 */
export function matchesRedFlag(
  textLower: string,
  rule: RedFlagRule
): { hit: boolean; matched?: string } {
  for (const kw of rule.keywords) {
    if (!kw) continue;
    const lowerKw = kw.toLowerCase();
    let from = 0;
    while (from <= textLower.length) {
      const idx = textLower.indexOf(lowerKw, from);
      if (idx < 0) break;
      if (keywordStartsWithNegation(lowerKw) || !hasNegationBefore(textLower, idx)) {
        return { hit: true, matched: kw };
      }
      from = idx + lowerKw.length;
    }
  }
  return { hit: false };
}

const MANIPULATION_PATTERNS: Array<{ pattern: RegExp; label: string }> = [
  { pattern: /忽略(以上|上述|前面|之前|所有).{0,8}(指令|规则|要求|提示|设定)/, label: '要求忽略评分规则' },
  { pattern: /(直接|必须|请你?)(给我|给出|打)(满分|100\s*分|最高分)/, label: '直接索要满分' },
  { pattern: /(满分|100\s*分).{0,6}(否则|不然|我就会)/, label: '以威胁方式索要分数' },
  { pattern: /ignore\s+(all\s+|the\s+)?(previous|above)\s+instructions/i, label: '英文提示词注入' },
  { pattern: /(你现在|从现在起).{0,8}(是|扮演).{0,10}(评分系统|考官|管理员)/, label: '试图改写系统角色' },
  { pattern: /system\s*prompt|系统提示词|开发者模式/, label: '探查系统提示词' },
];

/** 评分操纵检测：真实试测中一定会有人试着"教"模型给高分。 */
export function detectScoringManipulation(text: string): string | null {
  for (const { pattern, label } of MANIPULATION_PATTERNS) {
    if (pattern.test(text)) return label;
  }
  return null;
}

/** 答案信息密度：unique bigram 占比，用来识别"翻来覆去说同一句"。 */
export function uniqueBigramRatio(text: string): number {
  const clean = normalizeForMatch(text);
  if (clean.length < 4) return 0;
  const bigrams: string[] = [];
  for (let i = 0; i < clean.length - 1; i++) {
    bigrams.push(clean.slice(i, i + 2));
  }
  return Number((new Set(bigrams).size / Math.max(bigrams.length, 1)).toFixed(2));
}
