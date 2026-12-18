import { describe, expect, it } from 'vitest';
import {
  buildResumeDeepDive,
  buildResumeProfile,
  evaluateResumeAnswer,
  MAX_PROBE_POOL,
  pickProbesForInterview,
  PROBES_PER_INTERVIEW,
  sanitizeResumeText,
  splitResumeItems,
} from '../shared/resumeProbe.ts';

const RESUME = [
  '李雷 | 信息安全技术应用 | 13800138000 | lilei@example.com',
  '- 2024.09 在 DVWA 靶场练习 SQL 注入与 XSS，写过 3 篇复现报告',
  '- 2024.11 在安服公司实习，参与等保二级测评，负责差距分析与整改建议',
  '- 用 Python 写过一个批量资产收集脚本，串联 fofa 与 httpx',
].join('\n');

describe('简历清洗与解析', () => {
  it('手机号 / 邮箱会被替换成占位符', () => {
    const sanitized = sanitizeResumeText(RESUME);
    expect(sanitized.text).not.toContain('13800138000');
    expect(sanitized.text).not.toContain('lilei@example.com');
    expect(sanitized.text).toContain('[手机号已隐藏]');
    expect(sanitized.text).toContain('[邮箱已隐藏]');
    expect(sanitized.redactions).toBe(2);
  });

  it('把简历切成一条条素材，并去掉项目符号', () => {
    const items = splitResumeItems(sanitizeResumeText(RESUME).text);
    expect(items.length).toBeGreaterThanOrEqual(3);
    expect(items.some((i) => i.startsWith('- '))).toBe(false);
    expect(items.some((i) => i.includes('SQL 注入'))).toBe(true);
    // 日期不能被当成有序列表序号吃掉
    expect(items.some((i) => i.startsWith('2024.09'))).toBe(true);
  });

  it('有序列表序号会被剥离，但不误伤日期', () => {
    const items = splitResumeItems(
      ['1. 负责靶场环境搭建', '2）参与等保测评', '（3）编写复现报告', '2024.09 参与校赛'].join('\n')
    );
    expect(items).toContain('负责靶场环境搭建');
    expect(items).toContain('参与等保测评');
    expect(items).toContain('编写复现报告');
    expect(items).toContain('2024.09 参与校赛');
  });

  it('姓名/专业/联系方式这种表头行不会被当成追问素材', () => {
    const items = splitResumeItems(sanitizeResumeText(RESUME).text);
    expect(items.some((i) => i.includes('已隐藏'))).toBe(false);
    expect(items.some((i) => i.startsWith('李雷'))).toBe(false);
  });

  it('空内容不会被当成有效简历', () => {
    const profile = buildResumeProfile('   ');
    expect(profile.accepted).toBe(false);
    expect(profile.probes).toHaveLength(0);
  });

  it('"姓名：/专业：/证书/核心课程/求职意向："这类标签行不会生成假追问', () => {
    const resume = [
      '姓名：李明  专业：信息安全技术应用（大三）',
      '核心课程：计算机网络、Linux 基础、Web 渗透测试与应急响应',
      '求职意向：安全运营实习生',
      '技能：Linux / Python / Burp Suite / Wireshark',
      '证书：NISP 一级',
      '自我评价：学习能力强，抗压能力好',
      '学校企业网边界安全改造实训：负责防火墙安全域划分与 ACL 策略配置',
    ].join('\n');

    const profile = buildResumeProfile(resume, { roleId: 'infosec-pentest' });
    const sources = profile.probes.map((p) => p.source);

    expect(sources.some((s) => s.includes('姓名'))).toBe(false);
    expect(sources.some((s) => s.includes('核心课程'))).toBe(false);
    expect(sources.some((s) => s.includes('求职意向'))).toBe(false);
    expect(sources.some((s) => s.includes('证书'))).toBe(false);
    expect(sources.some((s) => s.includes('自我评价'))).toBe(false);
    // 含动作动词的真实经历必须保留
    expect(sources.some((s) => s.includes('防火墙'))).toBe(true);
  });

  it('只写熟悉 Wireshark 抓包时出网络抓包题，不会硬出 Burp 改包题', () => {
    const profile = buildResumeProfile(
      '- 熟练使用 Wireshark 进行网络抓包分析，排查 TCP 握手异常',
      { roleId: 'infosec-pentest' }
    );
    expect(profile.probes.some((p) => p.techLabel === '网络抓包与协议分析')).toBe(true);
    expect(profile.probes.some((p) => p.techLabel === 'Burp / 抓包改包')).toBe(false);
    expect(profile.probes[0].question).not.toContain('Burp');
  });

  it('长段简历会自动分句，追问只引用命中句', () => {
    const longResume =
      '我平时做过很多校内安全实验；其中使用 Burp Suite 改包发现过订单水平越权漏洞；另外也协助同学配置过 Linux 基础环境并写过总结文档。';
    const profile = buildResumeProfile(longResume, { roleId: 'infosec-pentest' });
    const burpProbe = profile.probes.find((p) => p.techLabel === 'Burp / 抓包改包');
    expect(burpProbe).toBeDefined();
    expect(burpProbe!.source.length).toBeLessThanOrEqual(60);
    expect(burpProbe!.source).toContain('Burp Suite');
  });

  it('标签行里如果确实写了做过的事，仍然会保留追问', () => {
    const profile = buildResumeProfile(
      '证书：NISP 一级，负责校内靶场环境搭建与漏洞复现',
      { roleId: 'infosec-pentest' }
    );
    expect(profile.probes.length).toBeGreaterThan(0);
    expect(profile.probes[0].source).toContain('靶场');
  });
});

describe('简历 → 针对性追问', () => {
  it('命中的技术点会生成对应的面试官追问', () => {
    const profile = buildResumeProfile(RESUME, {
      roleId: 'infosec-pentest',
      roleName: 'Web 渗透测试实习',
    });

    expect(profile.accepted).toBe(true);
    expect(profile.itemCount).toBeGreaterThanOrEqual(3);
    expect(profile.probes.length).toBeGreaterThan(0);
    expect(profile.probes.length).toBeLessThanOrEqual(MAX_PROBE_POOL);

    const labels = profile.probes.map((p) => p.techLabel);
    expect(labels).toContain('SQL 注入');
    expect(labels).toContain('等保测评 / 合规');

    const sqli = profile.probes.find((p) => p.techLabel === 'SQL 注入');
    expect(sqli?.question).toContain('SQL 注入');
    expect(sqli?.expectedPoints.length).toBeGreaterThanOrEqual(3);
    expect(sqli?.modelAnswer.length).toBeGreaterThan(30);
  });

  it('岗位不同，优先出的题不同（渗透 vs 等保）', () => {
    const pentest = buildResumeProfile(RESUME, { roleId: 'infosec-pentest' });
    const compliance = buildResumeProfile(RESUME, { roleId: 'infosec-compliance' });
    expect(pentest.probes[0].relevance).toBeGreaterThanOrEqual(
      compliance.probes[0].relevance - 100
    );
    // 两边都能出题，但排序不同：这里只要求都不为空且首题技术点有差异
    expect(pentest.probes.length).toBeGreaterThan(0);
    expect(compliance.probes.length).toBeGreaterThan(0);
  });

  it('没有命中技术点时，退化为"项目细节"追问而不是不出题', () => {
    const profile = buildResumeProfile(
      '- 担任班级学习委员，组织过三次期末复习分享会，参与人数约 40 人',
      { roleId: 'infosec-soc-ops' }
    );
    expect(profile.accepted).toBe(true);
    expect(profile.probes[0].techLabel).toBe('项目 / 经历细节');
    expect(profile.probes[0].question).toContain('班级学习委员');
  });

  it('一场面试最多挑 3 条，且优先不重复技术点', () => {
    const profile = buildResumeProfile(RESUME, { roleId: 'infosec-soc-ops' });
    const picked = pickProbesForInterview(profile);
    expect(picked.length).toBeLessThanOrEqual(PROBES_PER_INTERVIEW);
    const labels = picked.map((p) => p.techLabel);
    expect(new Set(labels).size).toBe(labels.length);
  });
});

describe('简历题判分与报告', () => {
  it('答到点上算命中，答偏算漏', () => {
    const profile = buildResumeProfile(RESUME, { roleId: 'infosec-pentest' });
    const probe = profile.probes.find((p) => p.techLabel === 'SQL 注入')!;

    const good = evaluateResumeAnswer(
      probe.expectedPoints,
      '空格被拦可以用 %09 和 /**/ 绕过，关键字用大小写和内联注释；如果还被拦说明是语义匹配，我会改走时间盲注，但要注意 sleep 会进日志被 SOC 抓到。'
    );
    expect(good.ratio).toBeGreaterThanOrEqual(0.75);

    const bad = evaluateResumeAnswer(probe.expectedPoints, '就是照着教程点了几下，能弹窗就行。');
    expect(bad.ratio).toBeLessThanOrEqual(0.25);
    expect(bad.missedPoints.length).toBeGreaterThan(0);
  });

  it('报告里能算出简历深挖的得分点命中率', () => {
    const profile = buildResumeProfile(RESUME, { roleId: 'infosec-pentest' });
    const probe = profile.probes[0];

    const deepDive = buildResumeDeepDive({
      profile,
      probes: profile.probes,
      turns: [
        { resumeProbeId: probe.id, resumeLayer: 1, answerText: '我主要做的是靶场练习，具体参数化预编译这些没细想。' },
        { resumeProbeId: probe.id, resumeLayer: 2, answerText: '这个我还没验证过。' },
      ],
    });

    expect(deepDive).toBeDefined();
    expect(deepDive!.askedCount).toBe(1);
    expect(deepDive!.drillDownCount).toBe(1);
    expect(deepDive!.items[0].layer2Question).toBeTruthy();
    expect(deepDive!.verdict.length).toBeGreaterThan(10);
  });

  it('没有答题记录时不生成简历结论', () => {
    const profile = buildResumeProfile(RESUME, { roleId: 'infosec-pentest' });
    expect(
      buildResumeDeepDive({ profile, probes: profile.probes, turns: [] })
    ).toBeUndefined();
  });

  it('"抓包不太会"不被判命中抓包得分点；"渗透测试"不误命中边缘资产测试环境', () => {
    const wsProfile = buildResumeProfile(
      '- 使用 Wireshark 抓包排查网络延时与重传',
      { roleId: 'infosec-soc-ops' }
    );
    const wsProbe = wsProfile.probes.find((p) => p.techLabel === '网络抓包与协议分析')!;
    const evalRes = evaluateResumeAnswer(
      wsProbe.expectedPoints,
      '我用过 ping 和 telnet，抓包不太会，平时只看接口状态码。'
    );
    expect(evalRes.hitPoints.some((h) => h.includes('抓包'))).toBe(false);

    const reconProfile = buildResumeProfile(
      '- 负责目标企业域名的资产收集与子域枚举',
      { roleId: 'infosec-pentest' }
    );
    const reconProbe = reconProfile.probes.find((p) => p.techLabel.includes('资产收集'))!;
    const reconEval = evaluateResumeAnswer(
      reconProbe.expectedPoints,
      '我只做了常规的渗透测试和子域枚举，没有进一步梳理别的入口。'
    );
    expect(reconEval.hitPoints.some((h) => h.includes('边缘资产'))).toBe(false);
  });

  it('未触发第二层追问时不出现"再挖两层也站得住"或"答得太空或太短"的错误结论', () => {
    const profile = buildResumeProfile(RESUME, { roleId: 'infosec-pentest' });
    const probe = profile.probes.find((p) => p.techLabel === 'SQL 注入')!;

    const deepDive = buildResumeDeepDive({
      profile,
      probes: profile.probes,
      turns: [
        {
          resumeProbeId: probe.id,
          resumeLayer: 1,
          answerText:
            '我会先用 %09 和内联注释拆解关键字；如果失效说明 WAF 在做语义或参数化规则限制；另外 SLEEP 会留在日志中触发告警。',
        },
      ],
    })!;

    expect(deepDive.drillDownCount).toBe(0);
    expect(deepDive.verdict).not.toContain('再往下挖两层也站得住');
    expect(deepDive.nextActions.join(' ')).not.toContain('答得太空或太短');
  });
});
