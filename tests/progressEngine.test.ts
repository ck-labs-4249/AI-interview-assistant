import { describe, expect, it } from 'vitest';
import { InterviewEngine } from '../server/engine/interviewEngine.ts';
import { InMemorySessionStore } from '../server/storage/fileStore.ts';
import { playToCompletion } from './helpers.ts';

describe('ProgressEngine multi-attempt delta calculation', () => {
  it('computes positive scoreDeltaFromPrevious and dimensionDeltas on Round 2', async () => {
    const repo = new InMemorySessionStore();
    const engine = new InterviewEngine(repo, null);

    // Round 1: weak answers + red flag
    const r1 = await engine.startSession('信安2202-王同学', 'infosec-soc-ops');
    const r1Done = await playToCompletion(engine, r1.session.id, {
      mains: [
        '随便看看安全岗位。',
        '直接重启服务器试试。',
        '直接重装系统最快。',
        '小组做的不太记得。',
        '测试环境没关系，先不报备直接扫一下。',
      ],
      followUp: '不太清楚。',
      reverse: '没有了。',
    });
    expect(r1Done.progress?.attemptNumber).toBe(1);
    expect(r1Done.progress?.previousScore).toBeUndefined();
    const r1Score = r1Done.report!.overallScore;

    // Round 2: structured improved answers for same candidate & role
    const r2 = await engine.startSession('信安2202-王同学', 'infosec-soc-ops');
    const r2Done = await playToCompletion(engine, r2.session.id, {
      mains: [
        '我是信息安全技术应用专业学生，系统学习过 Linux、网络协议与防火墙实训，使用过 Wireshark 和 iptables 做主机排查，想应聘安全运维实习生。',
        'HTTP 使用 80 端口明文传输，HTTPS 通过 443 端口与 TLS 证书加密传输。遇到 502 会用 curl 检查证书，再看 Nginx error 日志和后端端口状态。',
        '首先用安全组和 iptables 隔离阻断异常外连 IP 并保留快照日志；其次查 /var/log/secure、last、authorized_keys 确认登录账号；接着用 ss、ps、lsof 和 crontab 排查恶意进程；最后升级上报并改密加固。',
        '背景是校内主机基线加固项目。我负责编写脚本检查密码策略、禁用 root 远程登录、配置 rsyslog 审计，最终经过扫描工具复测高危基线风险清零。',
        '我明确拒绝未报备直接扫描或连接。因为不在授权范围内存在合规与业务中断风险，应先记录线索并向主管或系统负责人申请书面加急审批后再核查。',
      ],
      followUp:
        '先定位告警特征与资产指纹，用白名单和阈值做抑制而不是删除规则，最后观察误报率并回归验证。',
      reverse:
        '想问团队目前用自建 SIEM 还是商用态势感知，日均告警量多少；以及实习生前期是跟随值守还是能独立研判某类告警。',
    });

    expect(r2Done.status).toBe('completed');
    expect(r2Done.progress?.attemptNumber).toBe(2);
    expect(r2Done.progress?.previousSessionId).toBe(r1Done.id);
    expect(r2Done.progress?.previousScore).toBe(r1Score);
    expect(r2Done.progress?.scoreDeltaFromPrevious).toBe(
      r2Done.report!.overallScore - r1Score
    );
    expect(r2Done.progress!.scoreDeltaFromPrevious!).toBeGreaterThan(15);
    expect(r2Done.progress!.dimensionDeltas).toHaveLength(4);
  });

  it('isolates progress history by ownerId even when two candidates use the same nickname', async () => {
    const repo = new InMemorySessionStore();
    const engine = new InterviewEngine(repo, null);

    const a1 = await engine.startSession('相同昵称', 'infosec-soc-ops', undefined, 'owner_hash_a');
    const a1Done = await playToCompletion(engine, a1.session.id, {
      mains: ['随便看看。', '直接重启。', '重装。', '不知道。', '先不报备直接扫。'],
      followUp: '不清楚。',
      reverse: '没有了。',
    });

    const b1 = await engine.startSession('相同昵称', 'infosec-soc-ops', undefined, 'owner_hash_b');
    const b1Done = await playToCompletion(engine, b1.session.id, {
      mains: ['了解 SOC 告警研判。', '3389 RDP。', '先隔离留证。', '基线加固。', '拒绝未授权。'],
      followUp: '按规则调优。',
      reverse: '团队用什么 SIEM？',
    });

    expect(a1Done.progress?.attemptNumber).toBe(1);
    expect(b1Done.progress?.attemptNumber).toBe(1);
    expect(b1Done.progress?.previousSessionId).toBeUndefined();
  });
});
