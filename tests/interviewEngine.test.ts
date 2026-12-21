import { describe, expect, it } from 'vitest';
import { DEFAULT_ROLE_ID } from '../config/roles/index.ts';
import { DomainError, InterviewEngine } from '../server/engine/interviewEngine.ts';
import { MAX_FOLLOW_UPS_PER_SESSION } from '../server/engine/followUpEngine.ts';
import { InMemorySessionStore } from '../server/storage/fileStore.ts';
import { playToCompletion, type PlayScript } from './helpers.ts';

const strongSocScript: PlayScript = {
  mains: [
    '我是信息安全技术应用专业学生，学过 Linux、网络协议和防火墙，在靶场做过 SSH 爆破排查实验，用 Wireshark 和 iptables 分析告警。我理解 SOC 值班主要做告警研判、日志分析和应急响应。',
    '3389 是 RDP，弱口令爆破后常被用来投放勒索；445 是 SMB，永恒之蓝这类远程溢出可以横向移动；6379 是 Redis，未授权可写公钥或计划任务；3306 是 MySQL，风险是弱口令和注入。502 我会先用 curl 和 openssl 看证书，再看 nginx error 日志和 upstream，按 DNS、TCP、TLS、应用逐层排除。',
    '首先用安全组隔离并封禁异常外连 IP，保留快照和日志现场且不直接重启；其次查 /var/log/secure、last 和 authorized_keys 确认登录账号；再用 ss、ps、lsof 排查异常进程和 crontab 持久化项；最后上报、改密并加固，按 PDCERF 走完根除与恢复。',
    '背景是校内主机基线加固实训。我负责编写脚本检查密码策略、禁用 root 远程密码登录并配置 auditd 审计，最终用扫描工具复测中高危基线风险清零。',
    '我会明确拒绝直接扫描或登录，因为不在授权清单里就属于未授权操作，存在法律与业务中断风险。我会记录线索并联系负责人走书面加急审批，拿到范围后再验证。',
  ],
  followUp:
    '先定位误报根因，看规则特征和资产指纹是不是没维护；然后用白名单和阈值做抑制而不是直接删除；最后观察一到两周误报率并做回归验证。',
  reverse:
    '我想问团队目前告警监测是自建 SIEM 还是商用态势感知，日均告警量大概多少；另外实习生前期是跟随值守学习，还是能独立负责某一类告警的研判。',
};

describe('InterviewEngine：主线 → 追问 → 反问 状态机', () => {
  it('主线答得好会触发追问，问完 5 题进入反问环节，答完才出报告', async () => {
    const repo = new InMemorySessionStore();
    const engine = new InterviewEngine(repo, null);

    const defaultStart = await engine.startSession('信安2201-默认岗位');
    expect(defaultStart.role.id).toBe(DEFAULT_ROLE_ID);
    expect(defaultStart.role.id).toBe('infosec-pentest');
    expect(defaultStart.role.isDefault).toBe(true);

    const start = await engine.startSession('信安2201-小李', 'infosec-soc-ops');
    expect(start.role.id).toBe('infosec-soc-ops');
    expect(start.session.status).toBe('in_progress');
    expect(start.session.stage).toBe('main');
    expect(start.currentQuestion.kind).toBe('main');
    expect(start.currentQuestion.index).toBe(1);

    // Q1 答得足够扎实 → 面试官追问
    const afterQ1 = await engine.submitAnswer(start.session.id, strongSocScript.mains[0], 45);
    expect(afterQ1.session.stage).toBe('followup');
    expect(afterQ1.currentQuestion?.kind).toBe('followup');
    expect(afterQ1.currentQuestion?.index).toBe(1);
    expect(afterQ1.currentQuestion?.parentIndex).toBe(1);
    expect(afterQ1.session.askedFollowUps).toHaveLength(1);
    expect(afterQ1.session.turns[0].kind).toBe('main');
    expect(afterQ1.session.turns[0].interviewerNote).toBeTruthy();

    // 临时中断后还能恢复出同一道追问（刷新页面场景）
    const resumed = await engine.getSessionDetail(start.session.id);
    expect(resumed.currentQuestion?.kind).toBe('followup');
    expect(resumed.currentQuestion?.followUpId).toBe(
      afterQ1.currentQuestion?.followUpId
    );

    // 答完追问回到下一道主线
    const afterFollowUp = await engine.submitAnswer(
      start.session.id,
      strongSocScript.followUp,
      20
    );
    expect(afterFollowUp.session.stage).toBe('main');
    expect(afterFollowUp.currentQuestion?.index).toBe(2);
    expect(afterFollowUp.session.turns[1].kind).toBe('followup');
    expect(afterFollowUp.session.turns[1].parentIndex).toBe(1);

    const finished = await playToCompletion(engine, start.session.id, strongSocScript);
    expect(finished.status).toBe('completed');
    expect(finished.report).toBeDefined();

    // 反问环节必须被记录成独立 turn
    const reverseTurn = finished.turns.find((t) => t.kind === 'reverse');
    expect(reverseTurn).toBeDefined();
    expect(reverseTurn?.answerText).toContain('SIEM');

    // 追问总量受控，且每题最多一次
    expect(finished.askedFollowUps.length).toBeLessThanOrEqual(MAX_FOLLOW_UPS_PER_SESSION);
    const perQuestion = new Map<number, number>();
    for (const item of finished.askedFollowUps) {
      perQuestion.set(item.questionIndex, (perQuestion.get(item.questionIndex) ?? 0) + 1);
    }
    for (const count of perQuestion.values()) {
      expect(count).toBe(1);
    }

    const report = finished.report!;
    expect(report.questionReviews).toHaveLength(5);
    expect(report.depthProfile).toHaveLength(4);
    expect(report.reverseQuestionReview).toBeDefined();
    expect(report.reverseQuestionReview!.score).toBeGreaterThanOrEqual(5);
    expect(report.reverseQuestionReview!.hitCategories.length).toBeGreaterThanOrEqual(2);
    expect(report.groundingStats.verbatim + report.groundingStats.clause).toBeGreaterThan(0);

    // 结束之后不允许继续作答
    await expect(
      engine.submitAnswer(start.session.id, '再补一句', 10)
    ).rejects.toThrow(DomainError);
  });

  it('答得太短不触发追问，且"没有了"这类反问会被判低分', async () => {
    const repo = new InMemorySessionStore();
    const engine = new InterviewEngine(repo, null);

    const start = await engine.startSession('信安2203-小张', 'infosec-pentest');
    const finished = await playToCompletion(engine, start.session.id, {
      mains: ['不知道。', '不清楚。', '没做过。', '忘了。', '不记得。'],
      followUp: '不知道。',
      reverse: '没有了。',
    });

    expect(finished.status).toBe('completed');
    expect(finished.askedFollowUps).toHaveLength(0);
    const review = finished.report!.reverseQuestionReview!;
    expect(review.score).toBeLessThanOrEqual(3);
    expect(review.triggeredRedFlags.length).toBeGreaterThan(0);
    expect(finished.report!.overallScore).toBeLessThan(55);
  });

  it('闭环：提交反馈后仍保留追问轨迹，可导出内测统计', async () => {
    const repo = new InMemorySessionStore();
    const engine = new InterviewEngine(repo, null);

    const start = await engine.startSession('信安2204-小陈', 'infosec-soc-ops');
    const finished = await playToCompletion(engine, start.session.id, strongSocScript);
    const followUpCount = finished.turns.filter((t) => t.kind === 'followup').length;

    const updated = await engine.submitFeedback(start.session.id, {
      accuracyRating: 5,
      helpfulnessRating: 4,
      comment: '追问确实像真面试',
    });
    expect(updated.feedback?.comment).toBe('追问确实像真面试');

    const summary = await engine.getAnalyticsSummary();
    expect(summary.totalSessions).toBe(1);
    expect(summary.totalFollowUps).toBe(followUpCount);
    expect(summary.avgReverseScore).not.toBeNull();
    expect(summary.sessions[0].followUpCount).toBe(followUpCount);
  });
});
