import { describe, expect, it } from 'vitest';
import { getRoleById } from '../config/roles/index.ts';
import {
  decideFollowUp,
  computeAnswerSignal,
  scoreFollowUpAnswer,
  MAX_FOLLOW_UPS_PER_SESSION,
} from '../server/engine/followUpEngine.ts';
import type { AnswerTurn, QuestionBlueprint } from '../shared/types.ts';

const question: QuestionBlueprint = {
  index: 3,
  stage: '实战应急',
  title: '测试题',
  prompt: '请说明你的排查顺序。',
  intent: '测试',
  expectedPoints: [
    { label: '止血', keywords: ['隔离', '阻断'], level: 2 },
    { label: '边界', keywords: ['授权', '范围'], level: 3 },
  ],
  bonusSignals: [],
  redFlags: [
    {
      label: '直接重启',
      keywords: ['直接重启'],
      issue: '破坏现场',
      fixAdvice: '先隔离留证',
    },
  ],
  referenceSkeleton: '骨架',
  followUps: [
    {
      id: 'weak-1',
      trigger: 'weak_answer',
      depth: 2,
      label: '下探一层',
      prompt: '那你说说第一步做什么？',
      intent: '测试',
      expectedPoints: [{ label: '第一动作', keywords: ['隔离', '封禁'], level: 2 }],
      modelAnswer: '先隔离止血。',
    },
    {
      id: 'strong-1',
      trigger: 'strong_answer',
      depth: 4,
      label: '上探对抗',
      prompt: '如果对方刻意绕过你的防护呢？',
      intent: '测试',
      expectedPoints: [{ label: '对抗思路', keywords: ['绕过', '对抗'], level: 4 }],
      modelAnswer: '考虑旁路与横向。',
    },
    {
      id: 'red-1',
      trigger: 'red_flag',
      depth: 3,
      label: '压力确认',
      prompt: '客户坚持要你今天动手，你怎么回？',
      intent: '测试',
      expectedPoints: [{ label: '坚持底线', keywords: ['拒绝', '授权'], level: 3 }],
      modelAnswer: '坚持先拿授权。',
    },
  ],
};

function turn(answerText: string): AnswerTurn {
  return {
    questionIndex: 3,
    questionTitle: question.title,
    questionPrompt: question.prompt,
    answerText,
    durationSec: 20,
    submittedAt: new Date().toISOString(),
    kind: 'main',
  };
}

describe('FollowUpEngine：追问决策', () => {
  it('命中率低且答得够长 → 下探一层给台阶', () => {
    const signal = computeAnswerSignal(
      question,
      turn('我不太确定这一块，我一般就是先看看日志，然后问问组长怎么处理比较好一点。')
    );
    expect(signal.weightRatio).toBe(0);
    const decision = decideFollowUp(question, signal, [], 0);
    expect(decision?.node.id).toBe('weak-1');
    expect(decision?.trigger).toBe('weak_answer');
  });

  it('覆盖度高 → 上探对抗层', () => {
    const signal = computeAnswerSignal(
      question,
      turn('我会先隔离阻断外连，同时确认这次操作是否在授权范围之内，然后再排查日志。')
    );
    expect(signal.weightRatio).toBeGreaterThanOrEqual(0.75);
    const decision = decideFollowUp(question, signal, [], 0);
    expect(decision?.node.id).toBe('strong-1');
    expect(decision?.node.depth).toBe(4);
  });

  it('踩红线优先追问（压力测验），且优先级高于其他分支', () => {
    const signal = computeAnswerSignal(
      question,
      turn('直接重启吧，重启完再看日志，反正也没人管这块。')
    );
    expect(signal.redFlagHits).toBeGreaterThan(0);
    const decision = decideFollowUp(question, signal, [], 0);
    expect(decision?.trigger).toBe('red_flag');
    expect(decision?.node.id).toBe('red-1');
  });

  it('达到总量上限、或答案过短、或节点已问过时不再追问', () => {
    const signal = computeAnswerSignal(question, turn('我会先隔离阻断外连并确认授权范围。'));
    expect(decideFollowUp(question, signal, [], MAX_FOLLOW_UPS_PER_SESSION)).toBeNull();
    expect(decideFollowUp(question, signal, ['strong-1'], 0)).toBeNull();

    const shortSignal = computeAnswerSignal(question, turn('不知道。'));
    expect(decideFollowUp(question, shortSignal, [], 0)).toBeNull();
  });

  it('追问评分落在 0-20，命中要点会明显高于空白回答', () => {
    const node = question.followUps[1];
    const good = scoreFollowUpAnswer(node, turn('我会考虑攻击者绕过检测的对抗手法，比如换成旁路协议。'));
    const poor = scoreFollowUpAnswer(node, turn('嗯。'));
    expect(good.score).toBeGreaterThan(poor.score);
    expect(good.score).toBeLessThanOrEqual(20);
    expect(poor.score).toBeGreaterThanOrEqual(0);
  });

  it('三道岗位题库都配了追问分支，深度覆盖 L3/L4，且不含虚假前置断言', () => {
    const forbiddenPremiseRe = /你说按|你提到做|按你说的这个上传|你回滚了|你说挖到了|你说 Redis/;
    for (const roleId of ['infosec-soc-ops', 'infosec-pentest', 'infosec-compliance']) {
      const role = getRoleById(roleId);
      const followUps = role.questions.flatMap((q) => q.followUps);
      expect(followUps.length).toBeGreaterThanOrEqual(4);
      expect(followUps.some((f) => f.depth >= 3)).toBe(true);
      expect(followUps.some((f) => f.depth >= 4)).toBe(true);
      expect(role.reverseQuestion.categories.length).toBeGreaterThanOrEqual(3);
      for (const f of followUps) {
        expect(f.prompt).not.toMatch(forbiddenPremiseRe);
      }
    }
  });

  it('没说 PDCERF 时 SOC Q3 不触发 PDCERF 追问，没说 SRC 时渗透 Q1 不触发 SRC 追问', () => {
    const soc = getRoleById('infosec-soc-ops');
    const socQ3 = soc.questions[2];
    const socNoPdcerf = '首先使用安全组和 iptables 隔离封禁外连并保留快照，再查 /var/log/secure、last 与 authorized_keys，接着用 ss、ps 和 crontab 查持久化，最后上报并改密加固。';
    const socSig = computeAnswerSignal(socQ3, turn(socNoPdcerf));
    const socDecision = decideFollowUp(socQ3, socSig, [], 0, MAX_FOLLOW_UPS_PER_SESSION, socNoPdcerf);
    expect(socDecision).not.toBeNull();
    expect(socDecision!.node.id).not.toBe('soc-q3-strong-pdcerf');

    const pentest = getRoleById('infosec-pentest');
    const penQ1 = pentest.questions[0];
    const penNoSrc = '我是信息安全专业学生，平时在 Pikachu 靶场复现漏洞，最擅长越权漏洞分析。';
    const penSig = computeAnswerSignal(penQ1, {
      ...turn(penNoSrc),
      questionIndex: 1,
    });
    const penDecision = decideFollowUp(penQ1, penSig, [], 0, MAX_FOLLOW_UPS_PER_SESSION, penNoSrc);
    expect(penDecision?.node.id).not.toBe('pentest-q1-strong-asset');
  });
});
