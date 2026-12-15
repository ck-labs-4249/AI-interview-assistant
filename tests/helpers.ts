import type { FacialMetricsSnapshot, InterviewSession } from '../shared/types.ts';
import type { InterviewEngine } from '../server/engine/interviewEngine.ts';

export interface PlayScript {
  /** 5 道主线题的作答文本 */
  mains: string[];
  /** 触发追问时的作答文本 */
  followUp: string;
  /** 反问环节（"你有什么想问我的"）的作答文本 */
  reverse: string;
  facialMetrics?: FacialMetricsSnapshot;
}

/**
 * 把一场面试一路答到结束：主线 / 追问 / 反问三种题型分别取不同文本，
 * 避免测试因为追问数量变化而写死提交次数。
 */
export async function playToCompletion(
  engine: InterviewEngine,
  sessionId: string,
  script: PlayScript
): Promise<InterviewSession> {
  let detail = await engine.getSessionDetail(sessionId);
  let guard = 0;

  while (detail.session.status !== 'completed') {
    if (guard >= 24) {
      throw new Error('会话未能在 24 次提交内结束，状态机可能陷入循环');
    }
    guard += 1;

    const question = detail.currentQuestion;
    const kind = question?.kind ?? 'main';
    const index = question?.index ?? 1;

    const answer =
      kind === 'followup'
        ? script.followUp
        : kind === 'reverse'
        ? script.reverse
        : script.mains[index - 1] ?? script.mains[script.mains.length - 1];

    const result = await engine.submitAnswer(sessionId, answer, 30, script.facialMetrics);
    detail = {
      session: result.session,
      role: result.role,
      currentQuestion: result.currentQuestion,
    };
  }

  return detail.session;
}
