import crypto from 'node:crypto';
import {
  AnswerTurn,
  FacialMetricsSnapshot,
  FollowUpNode,
  InterviewSession,
  PilotFeedback,
  PublicQuestion,
  QuestionBlueprint,
  ResumeProbe,
  RoleProfile,
  SessionSummary,
  SubmitFeedbackInput,
} from '../../shared/types.ts';
import {
  buildResumeDeepDive,
  buildResumeProfile,
  evaluateResumeAnswer,
  MAX_RESUME_DRILLDOWNS,
  pickProbesForInterview,
  shouldDrillDown,
} from '../../shared/resumeProbe.ts';
import { DEFAULT_ROLE_ID, getRoleById, hasRole } from '../../config/roles/index.ts';
import { LLMProvider } from '../llm/provider.ts';
import type { AccessContext } from '../middleware/auth.ts';
import { SessionRepository } from '../storage/fileStore.ts';
import {
  computeAnswerSignal,
  decideFollowUp,
  isPremiseCorrection,
  MAX_FOLLOW_UPS_PER_SESSION,
} from './followUpEngine.ts';
import { evaluateSession } from './scoringEngine.ts';
import { computeProgressComparison } from './progressEngine.ts';

export class DomainError extends Error {
  readonly statusCode: number;

  constructor(message: string, statusCode = 400) {
    super(message);
    this.name = 'DomainError';
    this.statusCode = statusCode;
  }
}

export function toPublicQuestion(q: QuestionBlueprint): PublicQuestion {
  return {
    index: q.index,
    stage: q.stage,
    title: q.title,
    prompt: q.prompt,
    intent: q.intent,
    kind: 'main',
  };
}

export function toFollowUpPublicQuestion(
  parent: QuestionBlueprint,
  node: FollowUpNode
): PublicQuestion {
  return {
    index: parent.index,
    stage: '面试官追问',
    title: parent.title,
    prompt: node.prompt,
    intent: node.intent,
    kind: 'followup',
    parentIndex: parent.index,
    followUpId: node.id,
    followUpLabel: node.label,
    depth: node.depth,
  };
}

export function toReversePublicQuestion(role: RoleProfile): PublicQuestion {
  return {
    index: 6,
    stage: '你的反问',
    title: '你有什么想问我的？',
    prompt: role.reverseQuestion.prompt,
    intent: role.reverseQuestion.intent,
    kind: 'reverse',
  };
}

/** 简历深挖题：第 1 层=顺着简历问，第 2 层=顺着你的回答再挖一层 */
export function toResumePublicQuestion(
  probe: ResumeProbe,
  layer: 1 | 2,
  index: number
): PublicQuestion {
  const drill = probe.drillDown;
  const useDrill = layer === 2 && Boolean(drill);
  return {
    index: Math.min(6, Math.max(1, index)),
    stage: useDrill ? '简历深挖 · 再追一层' : '简历核验',
    title: probe.techLabel,
    prompt: useDrill && drill ? drill.question : probe.question,
    intent: useDrill && drill ? drill.intent : probe.intent,
    kind: 'resume',
    resumeProbeId: probe.id,
    resumeLayer: layer,
    resumeSource: probe.source,
    depth: layer === 2 ? (Math.min(4, probe.depth + 1) as 1 | 2 | 3 | 4) : probe.depth,
  };
}

function buildOfflineTransition(nextQuestion: QuestionBlueprint): string {
  const templates: Record<number, string> = {
    2: '收到，对你的实训背景有数了。接下来我们进入第 2 题，看看安全与协议基础。',
    3: '好，基础部分先聊到这里。下面进入第 3 题实战应急场景，看你在突发告警下怎么排错止血。',
    4: '明白，你的处置思路我记下来了。第 4 题我们深挖一个你亲自做过的实训或项目案例。',
    5: '清楚了。最后一题我们聊一个实际协同里常遇到的合规与职业判断问题。',
  };
  return templates[nextQuestion.index] ?? `好的，我们继续第 ${nextQuestion.index} 题。`;
}

function buildOfflineFollowUpNote(node: FollowUpNode): string {
  // 只保留"面试官开口"的那半句，具体问题由当前题卡呈现，避免界面里同一句话出现两次
  switch (node.trigger) {
    case 'red_flag':
      return '嗯，你这个说法我得再确认一下。';
    case 'strong_answer':
      return '不错，那我再往下问一层。';
    case 'weak_answer':
      return '没关系，我们换个角度再问一次。';
    default:
      return '关于这一块，我想顺着再深入问一句。';
  }
}

export function toSessionSummary(session: InterviewSession): SessionSummary {
  return {
    id: session.id,
    candidateName: session.candidateName,
    roleId: session.roleId,
    roleName: session.roleName,
    status: session.status,
    currentQuestionIndex: session.currentQuestionIndex,
    createdAt: session.createdAt,
    ...(session.completedAt ? { completedAt: session.completedAt } : {}),
    ...(session.report
      ? {
          overallScore: session.report.overallScore,
          passThreshold: session.report.passThreshold,
        }
      : {}),
    attemptNumber: session.progress?.attemptNumber ?? 1,
    ...(session.progress?.scoreDeltaFromPrevious !== undefined
      ? { scoreDeltaFromPrevious: session.progress.scoreDeltaFromPrevious }
      : {}),
    ...(session.progress?.scoreDeltaFromBaseline !== undefined
      ? { scoreDeltaFromBaseline: session.progress.scoreDeltaFromBaseline }
      : {}),
    ...(session.feedback
      ? { feedbackHelpfulnessRating: session.feedback.helpfulnessRating }
      : {}),
    followUpCount: session.turns.filter((t) => t.kind === 'followup').length,
  };
}

export interface AnalyticsSummary {
  generatedAt: string;
  totalSessions: number;
  completedSessions: number;
  uniqueCandidates: number;
  passedSessions: number;
  passRatePercent: number;
  firstAttemptAvgScore: number | null;
  repeatAttemptAvgScore: number | null;
  avgImprovementDelta: number | null;
  feedbackCount: number;
  avgAccuracyRating: number | null;
  avgHelpfulnessRating: number | null;
  totalFollowUps: number;
  avgReverseScore: number | null;
  sessions: Array<{
    id: string;
    candidateName: string;
    roleId: string;
    roleName: string;
    status: string;
    attemptNumber: number;
    overallScore: number | null;
    scoreDeltaFromPrevious: number | null;
    passed: boolean | null;
    accuracyRating: number | null;
    helpfulnessRating: number | null;
    feedbackComment: string;
    followUpCount: number;
    reverseScore: number | null;
    createdAt: string;
    completedAt: string;
  }>;
}

export class InterviewEngine {
  private readonly repo: SessionRepository;
  private llmProvider: LLMProvider | null;

  constructor(repo: SessionRepository, llmProvider: LLMProvider | null = null) {
    this.repo = repo;
    this.llmProvider = llmProvider;
  }

  /** 配置页保存新 Key 后热切换，不需要重启服务。 */
  setLLMProvider(provider: LLMProvider | null): void {
    this.llmProvider = provider;
  }

  private assertSessionAccess(session: InterviewSession, access?: AccessContext): void {
    if (!access || access.isAdmin) return;
    if (!access.ownerId || session.ownerId !== access.ownerId) {
      throw new DomainError('无权访问该面试记录', 403);
    }
  }

  async startSession(
    candidateName: string,
    requestedRoleId?: string,
    resumeInput?: { text?: string; sourceName?: string },
    ownerId?: string
  ): Promise<{
    session: InterviewSession;
    role: RoleProfile;
    currentQuestion: PublicQuestion;
  }> {
    const cleanName = candidateName.trim();
    if (!cleanName) {
      throw new DomainError('请先填写你的昵称或学号');
    }

    if (requestedRoleId && !hasRole(requestedRoleId)) {
      throw new DomainError(`未找到指定岗位：${requestedRoleId}`, 404);
    }

    const role = getRoleById(requestedRoleId ?? DEFAULT_ROLE_ID);
    const firstQuestion = role.questions[0];

    const resumeText = resumeInput?.text?.trim();
    const resumeProfile =
      resumeText && resumeText.length > 0
        ? buildResumeProfile(resumeText, {
            roleId: role.id,
            roleName: role.name,
            ...(resumeInput?.sourceName ? { sourceName: resumeInput.sourceName } : {}),
          })
        : undefined;

    const session: InterviewSession = {
      id: `sess_${crypto.randomUUID().slice(0, 12)}`,
      ...(ownerId ? { ownerId } : {}),
      candidateName: cleanName,
      roleId: role.id,
      roleName: role.name,
      status: 'in_progress',
      stage: 'main',
      currentQuestionIndex: 1,
      createdAt: new Date().toISOString(),
      turns: [],
      askedFollowUps: [],
      ...(resumeProfile ? { resume: resumeProfile } : {}),
    };

    await this.repo.save(session);
    return {
      session,
      role,
      currentQuestion: toPublicQuestion(firstQuestion),
    };
  }

  private resolveCurrentQuestion(
    role: RoleProfile,
    session: InterviewSession
  ): PublicQuestion | undefined {
    if (session.status === 'completed') return undefined;

    const stage = session.stage ?? 'main';
    if (stage === 'reverse') {
      return toReversePublicQuestion(role);
    }
    if (stage === 'resume' && session.activeResumeProbeId) {
      const probe = session.resume?.probes.find((p) => p.id === session.activeResumeProbeId);
      if (probe) {
        const layer = session.resumeLayer === 2 ? 2 : 1;
        return toResumePublicQuestion(probe, layer, session.currentQuestionIndex);
      }
    }
    if (stage === 'followup' && session.activeFollowUpId) {
      const parent = role.questions[session.currentQuestionIndex - 1];
      const node = parent?.followUps.find((n) => n.id === session.activeFollowUpId);
      if (node) return toFollowUpPublicQuestion(parent, node);
    }
    const main = role.questions[session.currentQuestionIndex - 1];
    return main ? toPublicQuestion(main) : undefined;
  }

  /** 本轮已经问过的简历题 id（第 1 层） */
  private askedResumeProbeIds(session: InterviewSession): Set<string> {
    return new Set(
      session.turns
        .filter((t) => t.kind === 'resume' && (t.resumeLayer ?? 1) === 1 && Boolean(t.resumeProbeId))
        .map((t) => t.resumeProbeId as string)
    );
  }

  /** 下一条还没问过的简历题；没有就返回 undefined（回到主线） */
  private nextResumeProbe(session: InterviewSession): ResumeProbe | undefined {
    if (!session.resume?.accepted) return undefined;
    const asked = this.askedResumeProbeIds(session);
    return pickProbesForInterview(session.resume).find((p) => !asked.has(p.id));
  }

  async getSessionDetail(
    sessionId: string,
    access?: AccessContext
  ): Promise<{
    session: InterviewSession;
    role: RoleProfile;
    currentQuestion?: PublicQuestion;
  }> {
    const session = await this.repo.getById(sessionId);
    if (!session) {
      throw new DomainError(`未找到面试记录：${sessionId}`, 404);
    }
    this.assertSessionAccess(session, access);
    const role = getRoleById(session.roleId);
    return { session, role, currentQuestion: this.resolveCurrentQuestion(role, session) };
  }

  async listSessions(filter?: {
    candidateName?: string;
    roleId?: string;
    ownerId?: string;
  }): Promise<InterviewSession[]> {
    const all = await this.repo.list();
    return all
      .filter((s) => {
        if (filter?.ownerId && s.ownerId !== filter.ownerId) {
          return false;
        }
        if (
          filter?.candidateName &&
          s.candidateName.trim().toLowerCase() !== filter.candidateName.trim().toLowerCase()
        ) {
          return false;
        }
        if (filter?.roleId && s.roleId !== filter.roleId) {
          return false;
        }
        return true;
      })
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  async listSessionSummaries(filter?: {
    candidateName?: string;
    roleId?: string;
    ownerId?: string;
  }): Promise<SessionSummary[]> {
    const sessions = await this.listSessions(filter);
    return sessions.map(toSessionSummary);
  }

  async submitAnswer(
    sessionId: string,
    answerText: string,
    durationSec = 0,
    facialMetrics?: FacialMetricsSnapshot,
    access?: AccessContext
  ): Promise<{
    session: InterviewSession;
    role: RoleProfile;
    currentQuestion?: PublicQuestion;
  }> {
    const session = await this.repo.getById(sessionId);
    if (!session) {
      throw new DomainError(`未找到面试记录：${sessionId}`, 404);
    }
    this.assertSessionAccess(session, access);
    if (session.status === 'completed') {
      throw new DomainError('本轮模拟面试已结束，无法继续提交回答', 400);
    }

    const cleanAnswer = answerText.trim();
    if (!cleanAnswer) {
      throw new DomainError('回答内容不能为空', 400);
    }

    const role = getRoleById(session.roleId);
    const stage = session.stage ?? 'main';
    const safeDuration = Math.max(0, Math.round(durationSec));

    // ===== 简历深挖阶段：第 1 层顺着简历问，第 2 层顺着你的回答再挖 =====
    if (stage === 'resume') {
      const probe = session.resume?.probes.find((p) => p.id === session.activeResumeProbeId);
      if (!probe) {
        // 状态异常（例如旧数据缺字段）：直接回主线，不让会话卡死
        session.stage = 'main';
        session.activeResumeProbeId = undefined;
        session.resumeLayer = undefined;
        await this.repo.save(session);
        return { session, role, currentQuestion: this.resolveCurrentQuestion(role, session) };
      }

      const layer: 1 | 2 = session.resumeLayer === 2 ? 2 : 1;
      const drill = probe.drillDown;
      const useDrill = layer === 2 && Boolean(drill);

      const turn: AnswerTurn = {
        questionIndex: session.currentQuestionIndex,
        questionTitle: `简历深挖 · ${probe.techLabel}`,
        questionPrompt: useDrill && drill ? drill.question : probe.question,
        answerText: cleanAnswer,
        durationSec: safeDuration,
        submittedAt: new Date().toISOString(),
        kind: 'resume',
        resumeProbeId: probe.id,
        resumeLayer: layer,
        ...(facialMetrics ? { facialMetrics } : {}),
      };

      const evaluation = evaluateResumeAnswer(
        useDrill && drill ? drill.expectedPoints : probe.expectedPoints,
        cleanAnswer
      );
      const drilledCount = session.turns.filter(
        (t) => t.kind === 'resume' && t.resumeLayer === 2
      ).length;

      if (
        layer === 1 &&
        drill &&
        drilledCount < MAX_RESUME_DRILLDOWNS &&
        shouldDrillDown(evaluation, cleanAnswer)
      ) {
        turn.interviewerNote = '简历这段我想再确认一下，你先别急着往下说。';
        session.turns.push(turn);
        session.resumeLayer = 2;
        await this.repo.save(session);
        return { session, role, currentQuestion: this.resolveCurrentQuestion(role, session) };
      }

      turn.interviewerNote =
        layer === 2
          ? '好，这块我清楚了。'
          : evaluation.ratio >= 0.6
          ? '简历这段讲得比较实，我记下了。'
          : '嗯，这段我们后面再找机会细聊。';
      session.turns.push(turn);

      const nextProbe = this.nextResumeProbe(session);
      if (nextProbe) {
        session.activeResumeProbeId = nextProbe.id;
        session.resumeLayer = 1;
        await this.repo.save(session);
        return { session, role, currentQuestion: this.resolveCurrentQuestion(role, session) };
      }

      this.leaveResumeStage(session);
      await this.repo.save(session);
      return { session, role, currentQuestion: this.resolveCurrentQuestion(role, session) };
    }

    if (stage === 'reverse') {
      const turn: AnswerTurn = {
        questionIndex: 6,
        questionTitle: '你有什么想问我的？',
        questionPrompt: role.reverseQuestion.prompt,
        answerText: cleanAnswer,
        durationSec: safeDuration,
        submittedAt: new Date().toISOString(),
        kind: 'reverse',
        interviewerNote: '谢谢，你的问题我记下了。今天的面试就到这里，报告生成后可以看到逐题证据与改进建议。',
        ...(facialMetrics ? { facialMetrics } : {}),
      };
      session.turns.push(turn);
      await this.finalize(session, role);
      return { session, role };
    }

    const currentIdx = session.currentQuestionIndex;
    const blueprint = role.questions[currentIdx - 1];
    if (!blueprint) {
      throw new DomainError(`题号异常：${currentIdx}`, 500);
    }

    const isFollowUpStage = stage === 'followup' && Boolean(session.activeFollowUpId);
    const followUpNode = isFollowUpStage
      ? blueprint.followUps.find((n) => n.id === session.activeFollowUpId)
      : undefined;

    const turn: AnswerTurn = {
      questionIndex: blueprint.index,
      questionTitle: blueprint.title,
      questionPrompt: isFollowUpStage && followUpNode ? followUpNode.prompt : blueprint.prompt,
      answerText: cleanAnswer,
      durationSec: safeDuration,
      submittedAt: new Date().toISOString(),
      kind: isFollowUpStage ? 'followup' : 'main',
      ...(isFollowUpStage
        ? {
            parentIndex: blueprint.index,
            followUpId: followUpNode?.id,
            followUpLabel: followUpNode?.label,
          }
        : {}),
      ...(facialMetrics ? { facialMetrics } : {}),
    };

    // 追问阶段回答完 → 本题结束，进入下一道主线
    if (isFollowUpStage) {
      const corrected = isPremiseCorrection(cleanAnswer);
      if (corrected) {
        turn.premiseCorrected = true;
        turn.interviewerNote =
          '抱歉，刚才是我把前提说串了，已记录你的纠正，我们按你实际作答内容评估，继续下一题。';
      } else {
        turn.interviewerNote = '好，这一题先到这里，我们继续往下走。';
      }
      session.turns.push(turn);
      session.activeFollowUpId = undefined;
      this.advanceMain(session, role);
      await this.repo.save(session);
      return { session, role, currentQuestion: this.resolveCurrentQuestion(role, session) };
    }

    // 主线阶段：先决定要不要追问
    const askedIds = session.askedFollowUps
      .filter((f) => f.questionIndex === blueprint.index)
      .map((f) => f.followUpId);
    const signal = computeAnswerSignal(blueprint, turn);
    const decision = decideFollowUp(
      blueprint,
      signal,
      askedIds,
      session.askedFollowUps.length,
      MAX_FOLLOW_UPS_PER_SESSION,
      turn.answerText
    );

    if (decision) {
      turn.interviewerNote = buildOfflineFollowUpNote(decision.node);
      session.turns.push(turn);
      session.askedFollowUps.push({
        questionIndex: blueprint.index,
        followUpId: decision.node.id,
      });
      session.stage = 'followup';
      session.activeFollowUpId = decision.node.id;
      await this.repo.save(session);
      return {
        session,
        role,
        currentQuestion: toFollowUpPublicQuestion(blueprint, decision.node),
      };
    }

    turn.interviewerNote = await this.buildMainTransition(role, turn, blueprint);
    session.turns.push(turn);
    this.advanceMain(session, role);
    await this.repo.save(session);
    return { session, role, currentQuestion: this.resolveCurrentQuestion(role, session) };
  }

  private async buildMainTransition(
    role: RoleProfile,
    turn: AnswerTurn,
    blueprint: QuestionBlueprint
  ): Promise<string> {
    const nextMain = role.questions[blueprint.index];
    if (!nextMain) {
      return '感谢回答，5 道题已全部完成。最后环节：你有什么想问我的吗？';
    }
    if (this.llmProvider) {
      const note = await this.llmProvider.generateTransition(role, turn, nextMain);
      if (note) return note;
    }
    return buildOfflineTransition(nextMain);
  }

  private advanceMain(session: InterviewSession, role: RoleProfile): void {
    const currentIdx = session.currentQuestionIndex;

    // 第 1 题（自我介绍）答完 → 先做简历深挖，再进第 2 题
    if (currentIdx === 1) {
      const nextProbe = this.nextResumeProbe(session);
      if (nextProbe) {
        session.stage = 'resume';
        session.activeResumeProbeId = nextProbe.id;
        session.resumeLayer = 1;
        return;
      }
    }

    if (currentIdx < role.questions.length) {
      session.currentQuestionIndex = currentIdx + 1;
      session.stage = 'main';
      return;
    }
    session.stage = 'reverse';
    session.currentQuestionIndex = 6;
  }

  /** 简历题问完 → 回到第 2 题主线 */
  private leaveResumeStage(session: InterviewSession): void {
    session.activeResumeProbeId = undefined;
    session.resumeLayer = undefined;
    const nextIdx = session.currentQuestionIndex + 1;
    if (nextIdx <= 5) {
      session.currentQuestionIndex = nextIdx;
      session.stage = 'main';
      return;
    }
    session.stage = 'reverse';
    session.currentQuestionIndex = 6;
  }

  private async finalize(session: InterviewSession, role: RoleProfile): Promise<void> {
    session.status = 'completed';
    session.stage = 'completed';
    session.completedAt = new Date().toISOString();
    session.activeFollowUpId = undefined;
    session.activeResumeProbeId = undefined;
    session.resumeLayer = undefined;
    const report = await evaluateSession(role, session.turns, this.llmProvider);
    // 简历深挖单独出结论：不参与 5 题 100 分，避免污染主线评分
    const resumeDeepDive = buildResumeDeepDive({
      ...(session.resume ? { profile: session.resume } : {}),
      turns: session.turns,
      probes: session.resume?.probes ?? [],
    });
    session.report = resumeDeepDive ? { ...report, resumeDeepDive } : report;
    const allSessions = await this.repo.list();
    session.progress = computeProgressComparison(session, allSessions);
    await this.repo.save(session);
  }

  async submitFeedback(
    sessionId: string,
    input: SubmitFeedbackInput,
    access?: AccessContext
  ): Promise<InterviewSession> {
    const session = await this.repo.getById(sessionId);
    if (!session) {
      throw new DomainError(`未找到面试记录：${sessionId}`, 404);
    }
    this.assertSessionAccess(session, access);
    if (session.status !== 'completed') {
      throw new DomainError('请先完成整场模拟面试并查看报告后再提交反馈', 400);
    }

    const feedback: PilotFeedback = {
      accuracyRating: input.accuracyRating,
      helpfulnessRating: input.helpfulnessRating,
      comment: input.comment.trim(),
      submittedAt: new Date().toISOString(),
    };

    session.feedback = feedback;
    await this.repo.save(session);
    return session;
  }

  async getAnalyticsSummary(filter?: { ownerId?: string }): Promise<AnalyticsSummary> {
    const rawAll = (await this.repo.list()).sort((a, b) =>
      a.createdAt.localeCompare(b.createdAt)
    );
    const all = filter?.ownerId
      ? rawAll.filter((s) => s.ownerId === filter.ownerId)
      : rawAll;
    const completed = all.filter((s) => s.status === 'completed' && s.report);

    const uniqueCandidates = new Set(
      all.map((s) => s.ownerId || s.candidateName.trim().toLowerCase())
    ).size;

    const passed = completed.filter(
      (s) => (s.report?.overallScore ?? 0) >= (s.report?.passThreshold ?? 70)
    );

    const firstAttempts = completed.filter(
      (s) => (s.progress?.attemptNumber ?? 1) === 1
    );
    const repeatAttempts = completed.filter(
      (s) => (s.progress?.attemptNumber ?? 1) > 1
    );

    const avg = (nums: number[]): number | null => {
      if (nums.length === 0) return null;
      return Number((nums.reduce((a, b) => a + b, 0) / nums.length).toFixed(1));
    };

    const deltas = repeatAttempts
      .map((s) => s.progress?.scoreDeltaFromPrevious)
      .filter((d): d is number => typeof d === 'number');

    const feedbacks = all
      .map((s) => s.feedback)
      .filter((f): f is PilotFeedback => Boolean(f));

    const followUpCountOf = (s: InterviewSession): number =>
      s.turns.filter((t) => t.kind === 'followup').length;

    const reverseScores = completed
      .map((s) => s.report?.reverseQuestionReview?.score)
      .filter((v): v is number => typeof v === 'number');

    return {
      generatedAt: new Date().toISOString(),
      totalSessions: all.length,
      completedSessions: completed.length,
      uniqueCandidates,
      passedSessions: passed.length,
      passRatePercent:
        completed.length > 0
          ? Number(((passed.length / completed.length) * 100).toFixed(1))
          : 0,
      firstAttemptAvgScore: avg(firstAttempts.map((s) => s.report!.overallScore)),
      repeatAttemptAvgScore: avg(repeatAttempts.map((s) => s.report!.overallScore)),
      avgImprovementDelta: avg(deltas),
      feedbackCount: feedbacks.length,
      avgAccuracyRating: avg(feedbacks.map((f) => f.accuracyRating)),
      avgHelpfulnessRating: avg(feedbacks.map((f) => f.helpfulnessRating)),
      totalFollowUps: all.reduce((acc, s) => acc + followUpCountOf(s), 0),
      avgReverseScore: avg(reverseScores),
      sessions: all.map((s) => ({
        id: s.id,
        candidateName: s.candidateName,
        roleId: s.roleId,
        roleName: s.roleName,
        status: s.status,
        attemptNumber: s.progress?.attemptNumber ?? 1,
        overallScore: s.report?.overallScore ?? null,
        scoreDeltaFromPrevious: s.progress?.scoreDeltaFromPrevious ?? null,
        passed: s.report ? s.report.overallScore >= s.report.passThreshold : null,
        accuracyRating: s.feedback?.accuracyRating ?? null,
        helpfulnessRating: s.feedback?.helpfulnessRating ?? null,
        feedbackComment: s.feedback?.comment ?? '',
        followUpCount: followUpCountOf(s),
        reverseScore: s.report?.reverseQuestionReview?.score ?? null,
        createdAt: s.createdAt,
        completedAt: s.completedAt ?? '',
      })),
    };
  }
}
