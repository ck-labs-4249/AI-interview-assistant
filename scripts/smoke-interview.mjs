// 端到端冒烟：带简历创建面试 → 主线/追问/简历深挖/反问 全流程 → 出报告
// 用法：node scripts/smoke-interview.mjs [baseUrl]
const baseUrl = process.argv[2] || 'http://localhost:3001';

const resume = [
  '姓名：李明  专业：信息安全技术应用（大三）',
  '技能：Linux / Python / Burp Suite / Wireshark / iptables / Nmap',
  '项目经历：',
  '1. 校内靶场 SQL 注入与 XSS 漏洞复现（DVWA、Pikachu），累计复现 12 个漏洞并输出修复建议文档',
  '2. 学校企业网边界安全改造实训：负责防火墙安全域划分与 ACL 策略配置，输出策略矩阵表',
  '证书：NISP 一级',
].join('\n');

const answers = {
  main: [
    '我是信息安全技术应用专业大三学生，学过 Linux、网络协议和 Web 安全，在靶场复现过 SQL 注入和 XSS，也做过企业网边界改造实训，最擅长业务逻辑漏洞，想找渗透实习。',
    'SQL 注入的本质是用户输入被拼进 SQL 语句当语法执行，分有回显（联合、报错、堆叠、二次）和无回显（布尔、时间盲注、DNS 外带）。空格被过滤可以用 %09、%0a、/**/ 或括号代替。前端校验只是体验，攻击者用 Burp 改包就能绕过，根治要靠预编译参数化查询，MyBatis 用 #{} 而不是 ${}。',
    '越权主要靠手工：准备 A、B 两个测试账号，用 Burp Repeater 把订单 ID 和 userId 换成对方的，看服务端是否只校验登录态没校验归属；垂直越权就抓管理员接口，把 Cookie 换成普通账号重放。全程只用自己注册的测试数据。',
    '在授权的校内实验系统评估里，我负责文件上传模块。前端限制了扩展名但后端没做白名单和内容校验，我用只输出 phpinfo 的无害脚本验证可执行风险后立刻停止，报告里写了请求包、代码级白名单建议和隔离存储方案，修复后我做了复测。',
    '我会立刻停止对该子域名的探测，也不会尝试弱口令登录。不在授权清单里主动测试就是未授权访问。我会记录线索并上报项目负责人，拿到书面补充授权后再按规范测试。',
  ],
  followup:
    '这一块我没有独立做过，我的理解是先看日志和告警特征，再判断是规则误报还是真攻击；如果要确认，我会先用 curl 和 ss 做连通性验证，再抓包看请求特征，面试后我会补上这部分。',
  resume:
    '这块是我主要负责的：环境是我自己搭的，工具用 Burp 抓包和 sqlmap 辅助，踩过的坑是 WAF 拦截后 payload 全废，最后我改成手工逐接口验证。结果复现了 12 个漏洞并输出修复建议文档，复测后高危清零。',
  reverse:
    '我想问团队目前主要做常规安服项目、红队评估还是 SRC 众测；另外实习生前期是跟着做资产收集和复现，还是能独立负责某一类漏洞的测试和报告。',
};

async function post(path, body) {
  const res = await fetch(`${baseUrl}${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json; charset=utf-8' },
    body: JSON.stringify(body),
  });
  const data = await res.json();
  if (!res.ok) throw new Error(`${path} -> ${res.status} ${JSON.stringify(data).slice(0, 200)}`);
  return data;
}

const created = await post('/api/sessions', {
  candidateName: '简历冒烟测试',
  roleId: 'infosec-pentest',
  resumeText: resume,
});

console.log('session:', created.session.id);
console.log('resume accepted:', created.session.resume?.accepted, '| probes:', created.session.resume?.probes?.length);
console.log('--- 预判追问池（前 5 条）---');
(created.session.resume?.probes ?? []).slice(0, 5).forEach((p) => console.log(`  [${p.techLabel}] ${p.question.slice(0, 90)}...`));

let state = created;
let step = 0;
const timeline = [];
while (state.session.status !== 'completed' && step < 20) {
  step += 1;
  const q = state.currentQuestion;
  const kind = q?.kind ?? 'main';
  const answer =
    kind === 'followup' ? answers.followup
    : kind === 'resume' ? answers.resume
    : kind === 'reverse' ? answers.reverse
    : answers.main[(q?.index ?? 1) - 1];

  timeline.push(`#${step} ${kind}${q?.resumeLayer ? `-L${q.resumeLayer}` : ''} Q${q?.index}: ${(q?.prompt ?? '').slice(0, 46)}`);
  state = await post(`/api/sessions/${created.session.id}/answer`, { answerText: answer, durationSec: 40 });
}

console.log('--- 对话时间线 ---');
timeline.forEach((line) => console.log('  ' + line));

const report = state.session.report;
console.log('--- 报告 ---');
console.log('总分:', report?.overallScore, '| 引擎:', report?.scoringMode);
console.log('追问次数:', state.session.askedFollowUps?.length ?? 0, '| 简历题次数:', state.session.turns.filter((t) => t.kind === 'resume').length);
console.log('证据核验:', JSON.stringify(report?.groundingStats));
const dive = report?.resumeDeepDive;
if (dive) {
  console.log('简历深挖:', `已问 ${dive.askedCount} 条 / 再追 ${dive.drillDownCount} 层`);
  console.log('结论:', (dive.verdict ?? '').slice(0, 120));
}
console.log('反问评分:', report?.reverseQuestionReview?.score, '/', report?.reverseQuestionReview?.maxScore);
