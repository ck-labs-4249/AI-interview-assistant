import { describe, expect, it } from 'vitest';
import { getRoleById } from '../config/roles/index.ts';
import { buildFacialCoachingSummary } from '../server/engine/facialCoaching.ts';
import { InterviewEngine } from '../server/engine/interviewEngine.ts';
import { InMemorySessionStore } from '../server/storage/fileStore.ts';
import {
  aggregateTurnFacialMetrics,
  analyzeBlendshapesFrame,
} from '../src/lib/facialAnalyzer.ts';
import { playToCompletion } from './helpers.ts';

describe('Facial Expression Analyzer & Coaching Summary', () => {
  it('classifies smiling, tense, looking-away, and missing-face frames accurately', () => {
    const missing = analyzeBlendshapesFrame(null);
    expect(missing.faceDetected).toBe(false);
    expect(missing.state).toBe('未检测到人脸');

    const smiling = analyzeBlendshapesFrame([
      { categoryName: 'mouthSmileLeft', score: 0.55 },
      { categoryName: 'mouthSmileRight', score: 0.52 },
      { categoryName: 'browDownLeft', score: 0.02 },
    ]);
    expect(smiling.faceDetected).toBe(true);
    expect(smiling.eyeContact).toBe(true);
    expect(smiling.state).toBe('积极微笑');

    const tense = analyzeBlendshapesFrame([
      { categoryName: 'browDownLeft', score: 0.65 },
      { categoryName: 'browDownRight', score: 0.6 },
      { categoryName: 'browInnerUp', score: 0.45 },
      { categoryName: 'mouthPressLeft', score: 0.4 },
      { categoryName: 'mouthPressRight', score: 0.4 },
    ]);
    expect(tense.faceDetected).toBe(true);
    expect(tense.tensionScore).toBeGreaterThanOrEqual(0.32);
    expect(tense.state).toBe('略显紧张');

    const lookingAway = analyzeBlendshapesFrame([
      { categoryName: 'eyeLookOutLeft', score: 0.72 },
    ]);
    expect(lookingAway.faceDetected).toBe(true);
    expect(lookingAway.eyeContact).toBe(false);
    expect(lookingAway.state).toBe('眼神游离');
  });

  it('aggregates frame samples into turn snapshot and generates per-question coaching summary', () => {
    const role = getRoleById('infosec-soc-ops');
    const smileFrame = analyzeBlendshapesFrame([
      { categoryName: 'mouthSmileLeft', score: 0.45 },
      { categoryName: 'mouthSmileRight', score: 0.45 },
    ]);
    const tenseFrame = analyzeBlendshapesFrame([
      { categoryName: 'browDownLeft', score: 0.6 },
      { categoryName: 'browDownRight', score: 0.6 },
      { categoryName: 'mouthPressLeft', score: 0.5 },
    ]);
    const awayFrame = analyzeBlendshapesFrame([
      { categoryName: 'eyeLookOutRight', score: 0.65 },
    ]);

    const q1Snap = aggregateTurnFacialMetrics([smileFrame, smileFrame, smileFrame]);
    expect(q1Snap.dominantState).toBe('积极微笑');
    expect(q1Snap.eyeContactRatio).toBe(1);

    const q3Snap = aggregateTurnFacialMetrics([tenseFrame, tenseFrame, awayFrame]);
    expect(q3Snap.dominantState).toBe('略显紧张');
    expect(q3Snap.tensionRatio).toBeGreaterThan(0.5);

    const summary = buildFacialCoachingSummary(role, [
      {
        questionIndex: 1,
        questionTitle: role.questions[0].title,
        questionPrompt: role.questions[0].prompt,
        answerText: '测试回答1',
        durationSec: 20,
        submittedAt: new Date().toISOString(),
        facialMetrics: q1Snap,
      },
      {
        questionIndex: 3,
        questionTitle: role.questions[2].title,
        questionPrompt: role.questions[2].prompt,
        answerText: '测试回答3',
        durationSec: 30,
        submittedAt: new Date().toISOString(),
        facialMetrics: q3Snap,
      },
    ]);

    expect(summary).toBeDefined();
    expect(summary!.enabledQuestionsCount).toBe(2);
    expect(summary!.perQuestionTimeline).toHaveLength(2);
    expect(summary!.improvements.some((item) => item.includes('Q3'))).toBe(true);
  });

  it('persists facialCoaching on InterviewEngine report only when facialMetrics were provided', async () => {
    const repo = new InMemorySessionStore();
    const engine = new InterviewEngine(repo, null);

    // Session without camera
    const noCam = await engine.startSession('无镜头同学');
    const noCamDone = await playToCompletion(engine, noCam.session.id, {
      mains: Array.from(
        { length: 5 },
        () => 'Linux 网络与防火墙实训，会按步骤隔离与核查日志并拒绝未授权测试。'
      ),
      followUp: '会先隔离再查日志，最后按流程上报。',
      reverse: '想问团队技术栈和实习生职责边界。',
    });
    expect(noCamDone.report?.facialCoaching).toBeUndefined();

    // Session with camera metrics
    const withCam = await engine.startSession('开镜头同学');
    const snapshot = aggregateTurnFacialMetrics([
      analyzeBlendshapesFrame([
        { categoryName: 'mouthSmileLeft', score: 0.4 },
        { categoryName: 'mouthSmileRight', score: 0.4 },
      ]),
      analyzeBlendshapesFrame([
        { categoryName: 'mouthSmileLeft', score: 0.35 },
        { categoryName: 'mouthSmileRight', score: 0.35 },
      ]),
    ]);

    const finalSession = await playToCompletion(engine, withCam.session.id, {
      mains: Array.from(
        { length: 5 },
        () =>
          '首先隔离外连IP保留日志，然后查看 /var/log/secure 与 ss 进程，最后明确拒绝未报备扫描。'
      ),
      followUp: '会先隔离再查日志，最后按流程上报。',
      reverse: '想问团队技术栈和实习生职责边界。',
      facialMetrics: snapshot,
    });

    expect(finalSession.status).toBe('completed');
    expect(finalSession.report?.facialCoaching).toBeDefined();
    expect(finalSession.report!.facialCoaching!.enabledQuestionsCount).toBe(5);
    expect(finalSession.report!.facialCoaching!.composureScore).toBeGreaterThanOrEqual(80);
  });
});
