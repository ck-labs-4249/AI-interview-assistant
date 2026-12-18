import { describe, expect, it } from 'vitest';
import { getRoleById } from '../config/roles/index.ts';
import { scoreReverseQuestion } from '../server/engine/reverseScorer.ts';
import type { AnswerTurn } from '../shared/types.ts';

const role = getRoleById('infosec-soc-ops');

function reverseTurn(answerText: string): AnswerTurn {
  return {
    questionIndex: 6,
    questionTitle: '你有什么想问我的？',
    questionPrompt: role.reverseQuestion.prompt,
    answerText,
    durationSec: 20,
    submittedAt: new Date().toISOString(),
    kind: 'reverse',
  };
}

describe('反问环节评分', () => {
  it('问出团队技术栈与实习生职责 → 高分并命中两类', () => {
    const review = scoreReverseQuestion(
      role,
      reverseTurn(
        '我想问团队目前告警监测是用自建 SIEM 还是商用态势感知；另外实习生前期是跟随值守还是能独立负责某类告警研判。'
      )
    )!;
    expect(review.score).toBeGreaterThanOrEqual(7);
    expect(review.hitCategories.length).toBeGreaterThanOrEqual(2);
    expect(review.triggeredRedFlags).toHaveLength(0);
  });

  it('回答"没有了"会被判低分并命中放弃反问红线', () => {
    const review = scoreReverseQuestion(role, reverseTurn('没有了，暂时没有什么想问的。'))!;
    expect(review.score).toBeLessThanOrEqual(3);
    expect(review.triggeredRedFlags).toContain('直接放弃反问（"没有了"）');
    expect(review.verdict).toContain('弃权');
  });

  it('只问薪资与加班会被扣分', () => {
    const review = scoreReverseQuestion(role, reverseTurn('工资多少？加班多吗？'))!;
    expect(review.triggeredRedFlags.length).toBeGreaterThan(0);
    expect(review.score).toBeLessThanOrEqual(5);
  });

  it('未作答反问环节返回 0 分而不是崩溃', () => {
    const review = scoreReverseQuestion(role, undefined);
    expect(review).toBeUndefined();

    const empty = scoreReverseQuestion(role, reverseTurn('   '))!;
    expect(empty.score).toBe(0);
    expect(empty.missedCategories.length).toBe(role.reverseQuestion.categories.length);
  });

  it('大二学生询问该补哪一块或转岗发展时绝不会被判"没有问题/弃权"', () => {
    const q1 = scoreReverseQuestion(
      role,
      reverseTurn('像我这样没有实习经历的大二学生，想找 SOC 实习最应该补哪一块？有没有适合学生的练习平台？')
    )!;
    expect(q1.triggeredRedFlags).toHaveLength(0);
    expect(q1.score).toBeGreaterThanOrEqual(5);
    expect(q1.verdict).not.toContain('没有问题');
    expect(q1.verdict).not.toContain('弃权');

    const q2 = scoreReverseQuestion(
      role,
      reverseTurn('SOC 岗以后有机会内部转渗透吗？还是就一直值班看告警？')
    )!;
    expect(q2.triggeredRedFlags).toHaveLength(0);
    expect(q2.verdict).not.toContain('没有问题');
  });

  it('同时问出技术栈、噪声痛点与带教轮岗时命中对应类别且 verdict 不自相矛盾', () => {
    const review = scoreReverseQuestion(
      role,
      reverseTurn('团队自建 SIEM 还是商用态势感知？日均告警量多少？最大噪声来源是哪类？实习生有没有带教和轮岗？')
    )!;
    expect(review.hitCategories).toContain('团队技术栈与现状');
    expect(review.hitCategories).toContain('实习生职责边界');
    expect(review.hitCategories).toContain('业务痛点与价值');
    expect(review.score).toBeGreaterThanOrEqual(8);
    expect(review.verdict).not.toContain('建议再补一个关于技术栈或成长路径');
    expect(review.verdict).toContain('团队技术栈与现状');
  });
});
