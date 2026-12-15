import { describe, expect, it } from 'vitest';
import { InterviewEngine } from '../server/engine/interviewEngine.ts';
import { InMemorySessionStore } from '../server/storage/fileStore.ts';

const RESUME = [
  '王强 | 信息安全技术应用 | 13800138000',
  '- 2024.09 在 DVWA 靶场练习 SQL 注入，写过复现报告',
  '- 实习期间参与等保二级测评，负责差距分析与整改建议',
  '- 用 Python 写过一个批量资产收集脚本',
].join('\n');

const STRONG_Q1 =
  '我是信息安全技术应用专业学生，学过 Linux、网络协议和防火墙，在靶场做过 SSH 爆破排查实验，用 Wireshark 和 iptables 分析告警。我理解 SOC 值班主要做告警研判、日志分析和应急响应。';

const WEAK_RESUME_ANSWER = '这个就是照着教程练了一下，具体细节我现在记不太清了。';

describe('InterviewEngine：简历深挖阶段', () => {
  it('没传简历时完全不改变原有流程', async () => {
    const engine = new InterviewEngine(new InMemorySessionStore(), null);
    const start = await engine.startSession('小明');
    expect(start.session.resume).toBeUndefined();
    expect(start.currentQuestion.kind).toBe('main');
    expect(start.currentQuestion.index).toBe(1);
  });

  it('传了简历：第 1 题答完后先做简历深挖，而不是直接进第 2 题', async () => {
    const engine = new InterviewEngine(new InMemorySessionStore(), null);
    const start = await engine.startSession('王强', 'infosec-pentest', { text: RESUME });

    expect(start.session.resume?.accepted).toBe(true);
    expect(start.session.resume?.probes.length).toBeGreaterThan(0);
    expect(start.currentQuestion.kind).toBe('main');
    expect(start.currentQuestion.index).toBe(1);

    const afterQ1 = await engine.submitAnswer(start.session.id, STRONG_Q1, 40);
    // Q1 仍可能先出主线追问，这里一直答到出现简历题为止
    let detail = afterQ1;
    let guard = 0;
    while (detail.currentQuestion?.kind === 'followup' && guard < 3) {
      guard += 1;
      detail = await engine.submitAnswer(
        start.session.id,
        '我会先看日志和证据再下结论，按优先级处理。',
        20
      );
    }

    expect(detail.currentQuestion?.kind).toBe('resume');
    expect(detail.currentQuestion?.resumeLayer).toBe(1);
    expect(detail.currentQuestion?.resumeSource).toBeTruthy();
    expect(detail.session.stage).toBe('resume');
  });

  it('简历题答得虚会追第二层，第二层答完继续下一条简历题', async () => {
    const engine = new InterviewEngine(new InMemorySessionStore(), null);
    const start = await engine.startSession('王强', 'infosec-pentest', { text: RESUME });
    await engine.submitAnswer(start.session.id, STRONG_Q1, 40);

    let detail = await engine.getSessionDetail(start.session.id);
    let guard = 0;
    while (detail.currentQuestion?.kind !== 'resume' && guard < 5) {
      guard += 1;
      detail = await engine.submitAnswer(
        start.session.id,
        '这块我会先从日志和证据入手，再按优先级处置。',
        20
      );
    }
    expect(detail.currentQuestion?.kind).toBe('resume');

    // 虚弱回答 → 触发第二层
    const afterWeak = await engine.submitAnswer(start.session.id, WEAK_RESUME_ANSWER, 15);
    expect(afterWeak.currentQuestion?.kind).toBe('resume');
    expect(afterWeak.currentQuestion?.resumeLayer).toBe(2);
    expect(afterWeak.session.resumeLayer).toBe(2);

    // 第二层答完 → 要么下一条简历题，要么回到第 2 题主线
    const afterDrill = await engine.submitAnswer(
      start.session.id,
      '我会用布尔对照和固定延时各跑三次，再用 DNS 外带确认一次。',
      25
    );
    const kind = afterDrill.currentQuestion?.kind;
    expect(['resume', 'main']).toContain(kind);
    if (kind === 'main') expect(afterDrill.currentQuestion?.index).toBe(2);
  });

  it('整场跑完：简历深挖单独出结论，5 题主线评分不受影响', async () => {
    const engine = new InterviewEngine(new InMemorySessionStore(), null);
    const start = await engine.startSession('王强', 'infosec-pentest', { text: RESUME });

    let detail = await engine.getSessionDetail(start.session.id);
    let guard = 0;
    while (detail.session.status !== 'completed' && guard < 30) {
      guard += 1;
      const q = detail.currentQuestion;
      const answer =
        q?.kind === 'reverse'
          ? '我想问团队现在主要做哪类项目，实习生前期能接触到什么程度的工作。'
          : q?.kind === 'resume'
          ? '这块我主要负责靶场环境搭建和漏洞验证，第一步是搭同版本环境，用同一个用例稳定复现后再写报告。'
          : q?.kind === 'followup'
          ? '我会先确认资产范围再验证，避免误伤业务。'
          : STRONG_Q1;
      detail = await engine.submitAnswer(start.session.id, answer, 30);
    }

    const report = detail.session.report;
    expect(report).toBeDefined();
    expect(report!.questionReviews).toHaveLength(5);
    expect(report!.overallScore).toBeGreaterThanOrEqual(0);
    expect(report!.resumeDeepDive).toBeDefined();
    expect(report!.resumeDeepDive!.askedCount).toBeGreaterThan(0);
    expect(report!.resumeDeepDive!.hitRatio).toBeGreaterThanOrEqual(0);

    // 简历题不会混进主线 5 题的评分明细里
    const resumeTurns = detail.session.turns.filter((t) => t.kind === 'resume');
    expect(resumeTurns.length).toBeGreaterThan(0);
    expect(
      report!.questionReviews.flatMap((r) => r.followUps).map((f) => f.followUpId)
    ).not.toContain(resumeTurns[0].resumeProbeId);
  });

  it('刷新页面（重新取详情）能还原当前简历题', async () => {
    const engine = new InterviewEngine(new InMemorySessionStore(), null);
    const start = await engine.startSession('王强', 'infosec-pentest', { text: RESUME });
    await engine.submitAnswer(start.session.id, STRONG_Q1, 40);

    let detail = await engine.getSessionDetail(start.session.id);
    let guard = 0;
    while (detail.currentQuestion?.kind !== 'resume' && guard < 5) {
      guard += 1;
      detail = await engine.submitAnswer(
        start.session.id,
        '这块我会先看日志再处置。',
        20
      );
    }

    const resumed = await engine.getSessionDetail(start.session.id);
    expect(resumed.currentQuestion?.kind).toBe('resume');
    expect(resumed.currentQuestion?.resumeProbeId).toBe(
      detail.currentQuestion?.resumeProbeId
    );
  });
});
