import { z } from 'zod';

export const DimensionKeySchema = z.enum([
  'tech_accuracy',
  'problem_solving',
  'star_evidence',
  'professionalism',
]);
export type DimensionKey = z.infer<typeof DimensionKeySchema>;

export const DimensionDefinitionSchema = z.object({
  key: DimensionKeySchema,
  label: z.string(),
  maxScore: z.number().int().positive(),
  description: z.string(),
});
export type DimensionDefinition = z.infer<typeof DimensionDefinitionSchema>;

/**
 * 回答深度分层（对齐企业面试官的追问梯度）：
 * L1 名词记忆 → L2 机制理解 → L3 边界/对抗/绕过 → L4 工程化与治理。
 * 分数按层加权，堆关键词只能拿 L1/L2 的分，答不出边界就上不了 20 分。
 */
export const DepthLevelSchema = z.number().int().min(1).max(4);
export type DepthLevel = z.infer<typeof DepthLevelSchema>;

export const DEPTH_LABELS: Record<number, string> = {
  1: 'L1 名词与定义',
  2: 'L2 机制与原理',
  3: 'L3 边界与对抗',
  4: 'L4 工程与治理',
};

export const PointMatcherSchema = z.object({
  label: z.string(),
  keywords: z.array(z.string()).min(1),
  /** 同义/等价表达，避免学生说对却被判漏（例如"预编译" vs "参数化查询"） */
  synonyms: z.array(z.string()).optional(),
  /** 该得分点的深度层级，缺省按 L2 处理 */
  level: DepthLevelSchema.optional(),
  /** 命中即作废的反例表达（例如把 WAF 当根治方案） */
  antiPatterns: z.array(z.string()).optional(),
});
export type PointMatcher = z.infer<typeof PointMatcherSchema>;

export const RedFlagRuleSchema = z.object({
  label: z.string(),
  keywords: z.array(z.string()).min(1),
  issue: z.string(),
  fixAdvice: z.string(),
});
export type RedFlagRule = z.infer<typeof RedFlagRuleSchema>;

export const FollowUpTriggerSchema = z.enum([
  'weak_answer',
  'strong_answer',
  'red_flag',
  'bonus_detail',
]);
export type FollowUpTrigger = z.infer<typeof FollowUpTriggerSchema>;

/**
 * 追问节点：真实技术面里面试官顺着你上一句往下挖的那一刀。
 * 追问答案不单独计分，按 75% 主线 + 25% 追问 折算进该题 20 分。
 */
export const FollowUpNodeSchema = z.object({
  id: z.string(),
  trigger: FollowUpTriggerSchema,
  depth: DepthLevelSchema,
  label: z.string(),
  prompt: z.string(),
  intent: z.string(),
  /** 触发该追问前，上一轮回答必须命中其中任一关键词/短语 */
  requires: z.array(z.string()).optional(),
  expectedPoints: z.array(PointMatcherSchema).min(1),
  /** 学生答崩时的标准示范（盲区三步法） */
  modelAnswer: z.string(),
});
export type FollowUpNode = z.infer<typeof FollowUpNodeSchema>;

export const QuestionBlueprintSchema = z.object({
  index: z.number().int().min(1).max(5),
  stage: z.string(),
  title: z.string(),
  prompt: z.string(),
  intent: z.string(),
  expectedPoints: z.array(PointMatcherSchema).min(1),
  bonusSignals: z.array(PointMatcherSchema),
  redFlags: z.array(RedFlagRuleSchema),
  referenceSkeleton: z.string(),
  /** 该题可触发的追问分支（0-3 条），由 followUpEngine 按作答质量选择 */
  followUps: z.array(FollowUpNodeSchema).default([]),
});
export type QuestionBlueprint = z.infer<typeof QuestionBlueprintSchema>;

export const InterviewerPersonaSchema = z.object({
  name: z.string(),
  title: z.string(),
  style: z.string(),
  openingLine: z.string(),
});
export type InterviewerPersona = z.infer<typeof InterviewerPersonaSchema>;

/** 反问环节（"你有什么想问我的？"）——真实一面必考，答"没有了"直接送命 */
export const ReverseQuestionCategorySchema = z.object({
  key: z.string(),
  label: z.string(),
  keywords: z.array(z.string()).min(1),
  goodExample: z.string(),
  why: z.string(),
});
export type ReverseQuestionCategory = z.infer<typeof ReverseQuestionCategorySchema>;

export const ReverseQuestionSchema = z.object({
  prompt: z.string(),
  intent: z.string(),
  categories: z.array(ReverseQuestionCategorySchema).min(1),
  redFlags: z.array(RedFlagRuleSchema),
  modelAnswer: z.string(),
});
export type ReverseQuestion = z.infer<typeof ReverseQuestionSchema>;

export const RoleProfileSchema = z.object({
  id: z.string(),
  name: z.string(),
  major: z.string(),
  badge: z.string(),
  isDefault: z.boolean(),
  summary: z.string(),
  interviewerPersona: InterviewerPersonaSchema,
  dimensions: z.array(DimensionDefinitionSchema).length(4),
  questions: z.array(QuestionBlueprintSchema).length(5),
  reverseQuestion: ReverseQuestionSchema,
});
export type RoleProfile = z.infer<typeof RoleProfileSchema>;

/** Pre-interview warm-up metadata exposed to candidates without spoiling exact question prompts. */
export const RoleSummarySchema = z.object({
  id: z.string(),
  name: z.string(),
  major: z.string(),
  badge: z.string(),
  isDefault: z.boolean(),
  summary: z.string(),
  interviewerPersona: InterviewerPersonaSchema,
  dimensions: z.array(DimensionDefinitionSchema).length(4),
  stages: z.array(
    z.object({
      index: z.number().int().min(1).max(5),
      stage: z.string(),
      focusHint: z.string(),
    })
  ),
  followUpCount: z.number().int().nonnegative().default(0),
  hasReverseRound: z.boolean().default(true),
});
export type RoleSummary = z.infer<typeof RoleSummarySchema>;

export const QuestionKindSchema = z.enum(['main', 'followup', 'reverse', 'resume']);
export type QuestionKind = z.infer<typeof QuestionKindSchema>;

export const PublicQuestionSchema = z.object({
  index: z.number().int().min(1).max(6),
  stage: z.string(),
  title: z.string(),
  prompt: z.string(),
  intent: z.string(),
  kind: QuestionKindSchema.default('main'),
  /** 追问所属的主线题号 */
  parentIndex: z.number().int().min(1).max(5).optional(),
  followUpId: z.string().optional(),
  followUpLabel: z.string().optional(),
  depth: DepthLevelSchema.optional(),
  /** 简历深挖题的 id（kind = 'resume' 时有值） */
  resumeProbeId: z.string().optional(),
  /** 简历深挖第几层：1 = 顺着简历问，2 = 顺着你的回答再追一层 */
  resumeLayer: z.number().int().min(1).max(2).optional(),
  /** 该题来自简历的哪一句原文 */
  resumeSource: z.string().optional(),
});
export type PublicQuestion = z.infer<typeof PublicQuestionSchema>;

export const FacialExpressionTagSchema = z.enum([
  '从容自然',
  '积极微笑',
  '专注思考',
  '略显紧张',
  '眼神游离',
  '未检测到人脸',
]);
export type FacialExpressionTag = z.infer<typeof FacialExpressionTagSchema>;

export const FacialMetricsSnapshotSchema = z.object({
  enabled: z.boolean(),
  sampleCount: z.number().int().nonnegative(),
  faceDetectedRatio: z.number().min(0).max(1),
  eyeContactRatio: z.number().min(0).max(1),
  smileRatio: z.number().min(0).max(1),
  tensionRatio: z.number().min(0).max(1),
  headStabilityScore: z.number().int().min(0).max(100),
  dominantState: FacialExpressionTagSchema,
  coachingNotes: z.array(z.string()),
});
export type FacialMetricsSnapshot = z.infer<typeof FacialMetricsSnapshotSchema>;

export const FacialCoachingTimelineItemSchema = z.object({
  questionIndex: z.number().int().min(1).max(6),
  stage: z.string(),
  dominantState: FacialExpressionTagSchema,
  eyeContactPct: z.number().int().min(0).max(100),
  smilePct: z.number().int().min(0).max(100),
  tensionPct: z.number().int().min(0).max(100),
});
export type FacialCoachingTimelineItem = z.infer<typeof FacialCoachingTimelineItemSchema>;

export const FacialCoachingSummarySchema = z.object({
  enabledQuestionsCount: z.number().int().min(0).max(6),
  composureScore: z.number().int().min(0).max(100),
  avgEyeContactPct: z.number().int().min(0).max(100),
  avgSmilePct: z.number().int().min(0).max(100),
  avgTensionPct: z.number().int().min(0).max(100),
  avgHeadStability: z.number().int().min(0).max(100),
  dominantExpression: FacialExpressionTagSchema,
  strengths: z.array(z.string()),
  improvements: z.array(z.string()),
  perQuestionTimeline: z.array(FacialCoachingTimelineItemSchema),
});
export type FacialCoachingSummary = z.infer<typeof FacialCoachingSummarySchema>;

export const AnswerTurnSchema = z.object({
  questionIndex: z.number().int().min(1).max(6),
  questionTitle: z.string(),
  questionPrompt: z.string(),
  answerText: z.string(),
  durationSec: z.number().nonnegative(),
  submittedAt: z.string(),
  interviewerNote: z.string().optional(),
  facialMetrics: FacialMetricsSnapshotSchema.optional(),
  /** 题目类型：主线 / 追问 / 反问 / 简历深挖；旧数据缺省按主线处理 */
  kind: QuestionKindSchema.optional(),
  parentIndex: z.number().int().min(1).max(5).optional(),
  followUpId: z.string().optional(),
  followUpLabel: z.string().optional(),
  /** 简历深挖题 id 与层数 */
  resumeProbeId: z.string().optional(),
  /** 简历深挖当前层数：1 = 简历题，2 = 顺着你的回答的追问 */
  resumeLayer: z.number().int().min(1).max(2).optional(),
  /** 追问时候选人当场指出了面试官引用/前提有误 */
  premiseCorrected: z.boolean().optional(),
});
export type AnswerTurn = z.infer<typeof AnswerTurnSchema>;

export const GroundingStrengthSchema = z.enum(['verbatim', 'clause', 'fallback', 'none']);
export type GroundingStrength = z.infer<typeof GroundingStrengthSchema>;

export const HitPointEvidenceSchema = z.object({
  point: z.string(),
  quote: z.string(),
});
export type HitPointEvidence = z.infer<typeof HitPointEvidenceSchema>;

export const EvidenceItemSchema = z.object({
  questionIndex: z.number().int().min(1).max(6),
  quote: z.string(),
  verified: z.boolean(),
  point: z.string(),
  explanation: z.string(),
  suggestedRewrite: z.string().optional(),
  /** 证据可信度：逐字引用 / 语义等价 / 仅近似（未采信） */
  grounding: GroundingStrengthSchema.default('verbatim'),
  /** 精确绑定到哪一轮（主线或追问）与原文字符区间 */
  turnKind: QuestionKindSchema.optional(),
  followUpId: z.string().optional(),
  turnIndex: z.number().int().nonnegative().optional(),
  quoteStart: z.number().int().nonnegative().optional(),
  quoteEnd: z.number().int().nonnegative().optional(),
});
export type EvidenceItem = z.infer<typeof EvidenceItemSchema>;

export const DimensionScoreSchema = z.object({
  key: DimensionKeySchema,
  label: z.string(),
  score: z.number().int().min(0).max(100),
  maxScore: z.number().int().positive(),
  comment: z.string(),
});
export type DimensionScore = z.infer<typeof DimensionScoreSchema>;

export const FollowUpReviewSchema = z.object({
  followUpId: z.string(),
  label: z.string(),
  depth: DepthLevelSchema,
  prompt: z.string(),
  answerExcerpt: z.string(),
  score: z.number().int().min(0).max(20),
  maxScore: z.number().int().positive().default(20),
  hitPoints: z.array(z.string()),
  hitPointEvidences: z.array(HitPointEvidenceSchema).optional(),
  missedPoints: z.array(z.string()),
  modelAnswer: z.string(),
  premiseCorrected: z.boolean().optional(),
});
export type FollowUpReview = z.infer<typeof FollowUpReviewSchema>;

export const QuestionReviewSchema = z.object({
  questionIndex: z.number().int().min(1).max(5),
  stage: z.string(),
  questionTitle: z.string(),
  answerExcerpt: z.string(),
  score: z.number().int().min(0).max(20),
  maxScore: z.number().int().positive(),
  hitPoints: z.array(z.string()),
  hitPointEvidences: z.array(HitPointEvidenceSchema).optional(),
  missedPoints: z.array(z.string()),
  referenceSkeleton: z.string(),
  /** 本题达到的最高深度层级 */
  depthLevel: DepthLevelSchema.optional(),
  followUps: z.array(FollowUpReviewSchema).default([]),
});
export type QuestionReview = z.infer<typeof QuestionReviewSchema>;

export const ReverseQuestionReviewSchema = z.object({
  answerText: z.string(),
  score: z.number().int().min(0).max(10),
  maxScore: z.number().int().positive().default(10),
  hitCategories: z.array(z.string()),
  missedCategories: z.array(z.string()),
  triggeredRedFlags: z.array(z.string()),
  verdict: z.string(),
  modelAnswer: z.string(),
});
export type ReverseQuestionReview = z.infer<typeof ReverseQuestionReviewSchema>;

export const DepthProfileItemSchema = z.object({
  level: DepthLevelSchema,
  label: z.string(),
  hit: z.number().int().nonnegative(),
  total: z.number().int().nonnegative(),
});
export type DepthProfileItem = z.infer<typeof DepthProfileItemSchema>;

export const GroundingStatsSchema = z.object({
  verbatim: z.number().int().nonnegative().default(0),
  clause: z.number().int().nonnegative().default(0),
  fallback: z.number().int().nonnegative().default(0),
  none: z.number().int().nonnegative().default(0),
});
export type GroundingStats = z.infer<typeof GroundingStatsSchema>;

export const ReadinessLevelSchema = z.enum([
  '尚未就绪',
  '接近通过线',
  '达到实习通过线',
  '表现优秀',
]);
export type ReadinessLevel = z.infer<typeof ReadinessLevelSchema>;

/**
 * 简历深挖题：由简历里的一句话 + 命中的技术点生成，照样带得分点与示范答案。
 * 只把简历当"追问素材"，不产出简历评价/修改建议（这是产品边界）。
 */
export const ResumeProbeDrillDownSchema = z.object({
  question: z.string(),
  intent: z.string(),
  expectedPoints: z.array(PointMatcherSchema).min(1),
  modelAnswer: z.string(),
});
export type ResumeProbeDrillDown = z.infer<typeof ResumeProbeDrillDownSchema>;

export const ResumeProbeSchema = z.object({
  id: z.string(),
  /** 简历里的原句（已脱敏、已截断） */
  source: z.string(),
  /** 命中的技术点标签，例如 "SQL 注入" */
  techLabel: z.string(),
  question: z.string(),
  intent: z.string(),
  depth: DepthLevelSchema,
  expectedPoints: z.array(PointMatcherSchema).min(1),
  modelAnswer: z.string(),
  /** 第二层：顺着你的回答继续挖 */
  drillDown: ResumeProbeDrillDownSchema.optional(),
  /** 与当前岗位的相关度（0-100），用于挑出本轮真问的几条 */
  relevance: z.number().int().min(0).max(100).default(50),
});
export type ResumeProbe = z.infer<typeof ResumeProbeSchema>;

export const ResumeProfileSchema = z.object({
  accepted: z.boolean(),
  sourceName: z.string().optional(),
  charCount: z.number().int().nonnegative().default(0),
  itemCount: z.number().int().nonnegative().default(0),
  /** 解析出的简历条目（已脱敏） */
  items: z.array(z.string()).default([]),
  /** 脱敏后的开头片段，仅供确认"系统读到了什么" */
  redactedPreview: z.string().default(''),
  probes: z.array(ResumeProbeSchema).default([]),
  generatedBy: z.enum(['rule', 'llm']).default('rule'),
  note: z.string().optional(),
});
export type ResumeProfile = z.infer<typeof ResumeProfileSchema>;

export const ResumeDeepDiveItemSchema = z.object({
  probeId: z.string(),
  source: z.string(),
  techLabel: z.string(),
  question: z.string(),
  answerExcerpt: z.string(),
  hitPoints: z.array(z.string()),
  hitPointEvidences: z.array(HitPointEvidenceSchema).optional(),
  missedPoints: z.array(z.string()),
  layer2Question: z.string().optional(),
  layer2AnswerExcerpt: z.string().optional(),
  layer2Hit: z.boolean().optional(),
  modelAnswer: z.string(),
});
export type ResumeDeepDiveItem = z.infer<typeof ResumeDeepDiveItemSchema>;

/** 简历深挖单独出考核结论，不参与 5 题 100 分，避免污染主线评分。 */
export const ResumeDeepDiveSchema = z.object({
  enabled: z.boolean(),
  itemCount: z.number().int().nonnegative().default(0),
  probePoolCount: z.number().int().nonnegative().default(0),
  askedCount: z.number().int().nonnegative().default(0),
  drillDownCount: z.number().int().nonnegative().default(0),
  hitRatio: z.number().min(0).max(1).default(0),
  verdict: z.string().default(''),
  items: z.array(ResumeDeepDiveItemSchema).default([]),
  nextActions: z.array(z.string()).default([]),
});
export type ResumeDeepDive = z.infer<typeof ResumeDeepDiveSchema>;

export const EvidenceReportSchema = z.object({
  generatedAt: z.string(),
  scoringMode: z.enum(['llm', 'offline-rule']),
  overallScore: z.number().int().min(0).max(100),
  passThreshold: z.number().int().default(70),
  readinessLevel: ReadinessLevelSchema,
  summary: z.string(),
  dimensions: z.array(DimensionScoreSchema).length(4),
  highlights: z.array(EvidenceItemSchema),
  deductions: z.array(EvidenceItemSchema),
  /** 未通过逐字/语义核验的弱关联片段，单独存放，不作为加减分依据 */
  unverifiedEvidences: z.array(EvidenceItemSchema).default([]),
  questionReviews: z.array(QuestionReviewSchema).length(5),
  nextActions: z.array(z.string()).min(1),
  facialCoaching: FacialCoachingSummarySchema.optional(),
  reverseQuestionReview: ReverseQuestionReviewSchema.optional(),
  /** 简历深挖单独出结论，不计入 100 分 */
  resumeDeepDive: ResumeDeepDiveSchema.optional(),
  depthProfile: z.array(DepthProfileItemSchema).default([]),
  groundingStats: GroundingStatsSchema.default({
    verbatim: 0,
    clause: 0,
    fallback: 0,
    none: 0,
  }),
});
export type EvidenceReport = z.infer<typeof EvidenceReportSchema>;

export const DimensionDeltaSchema = z.object({
  key: DimensionKeySchema,
  label: z.string(),
  current: z.number().int(),
  previous: z.number().int(),
  delta: z.number().int(),
});
export type DimensionDelta = z.infer<typeof DimensionDeltaSchema>;

export const ProgressComparisonSchema = z.object({
  attemptNumber: z.number().int().positive(),
  previousSessionId: z.string().optional(),
  previousScore: z.number().int().optional(),
  scoreDeltaFromPrevious: z.number().int().optional(),
  baselineScore: z.number().int().optional(),
  scoreDeltaFromBaseline: z.number().int().optional(),
  dimensionDeltas: z.array(DimensionDeltaSchema),
});
export type ProgressComparison = z.infer<typeof ProgressComparisonSchema>;

export const PilotFeedbackSchema = z.object({
  accuracyRating: z.number().int().min(1).max(5),
  helpfulnessRating: z.number().int().min(1).max(5),
  comment: z.string().max(1000),
  submittedAt: z.string(),
});
export type PilotFeedback = z.infer<typeof PilotFeedbackSchema>;

export const SessionStageSchema = z.enum([
  'main',
  'followup',
  'resume',
  'reverse',
  'completed',
]);
export type SessionStage = z.infer<typeof SessionStageSchema>;

export const AskedFollowUpSchema = z.object({
  questionIndex: z.number().int().min(1).max(5),
  followUpId: z.string(),
});
export type AskedFollowUp = z.infer<typeof AskedFollowUpSchema>;



export const InterviewSessionSchema = z.object({
  id: z.string(),
  /** 服务端存储哈希后的匿名访问凭证，用于会话归属隔离 */
  ownerId: z.string().optional(),
  candidateName: z.string(),
  roleId: z.string(),
  roleName: z.string(),
  status: z.enum(['in_progress', 'completed']),
  currentQuestionIndex: z.number().int().min(1).max(6),
  createdAt: z.string(),
  completedAt: z.string().optional(),
  turns: z.array(AnswerTurnSchema),
  report: EvidenceReportSchema.optional(),
  progress: ProgressComparisonSchema.optional(),
  feedback: PilotFeedbackSchema.optional(),
  /** 当前进行到的阶段；旧数据缺省按主线处理 */
  stage: SessionStageSchema.optional(),
  /** 当前正在作答的追问 id */
  activeFollowUpId: z.string().optional(),
  /** 已问过的追问，用于去重与总量控制 */
  askedFollowUps: z.array(AskedFollowUpSchema).default([]),
  /** 上传简历后生成的深挖题库（只存脱敏条目与题目，不存简历原文） */
  resume: ResumeProfileSchema.optional(),
  /** 当前正在作答的简历深挖题 id */
  activeResumeProbeId: z.string().optional(),
  /** 简历深挖当前层数：1 = 简历题，2 = 顺着回答的追问 */
  resumeLayer: z.number().int().min(1).max(2).optional(),
});
export type InterviewSession = z.infer<typeof InterviewSessionSchema>;

export const SessionSummarySchema = z.object({
  id: z.string(),
  candidateName: z.string(),
  roleId: z.string(),
  roleName: z.string(),
  status: z.enum(['in_progress', 'completed']),
  currentQuestionIndex: z.number().int().min(1).max(6),
  createdAt: z.string(),
  completedAt: z.string().optional(),
  overallScore: z.number().int().min(0).max(100).optional(),
  passThreshold: z.number().int().optional(),
  attemptNumber: z.number().int().positive().default(1),
  scoreDeltaFromPrevious: z.number().int().optional(),
  scoreDeltaFromBaseline: z.number().int().optional(),
  feedbackHelpfulnessRating: z.number().int().min(1).max(5).optional(),
  followUpCount: z.number().int().nonnegative().default(0),
});
export type SessionSummary = z.infer<typeof SessionSummarySchema>;

export const CreateSessionInputSchema = z.object({
  candidateName: z.string().trim().min(1, '请填写你的昵称或学号').max(40),
  roleId: z.string().trim().min(1).optional(),
  /** 简历文本（已在前端去格式；服务端仍会再脱敏与截断） */
  resumeText: z.string().max(8000, '简历内容过长，请只保留项目/实习/技能部分').optional(),
  resumeSourceName: z.string().trim().max(120).optional(),
});
export type CreateSessionInput = z.infer<typeof CreateSessionInputSchema>;

export const SubmitAnswerInputSchema = z.object({
  answerText: z.string().trim().min(1, '回答内容不能为空').max(4000),
  durationSec: z.number().nonnegative().max(3600).default(0),
  facialMetrics: FacialMetricsSnapshotSchema.optional(),
});
export type SubmitAnswerInput = z.infer<typeof SubmitAnswerInputSchema>;

export const SubmitFeedbackInputSchema = z.object({
  accuracyRating: z.number().int().min(1).max(5),
  helpfulnessRating: z.number().int().min(1).max(5),
  comment: z.string().trim().max(1000).default(''),
});
export type SubmitFeedbackInput = z.infer<typeof SubmitFeedbackInputSchema>;
