/**
 * 以「面试者」身份跑一轮完整的模拟面试，并把对话原样打印出来。
 * 用法：npx tsx _play_candidate.ts
 */
const base = 'http://127.0.0.1:3001';

const RESUME = [
  '陈默 | 信息安全技术应用 · 大三 | 13800001234 | chenmo@example.com',
  '- 2024.09-2024.12 在杭州某安服公司实习，参与 4 个客户的 Web 渗透项目，负责手工漏洞验证与报告输出',
  '- 开源项目 CVE-Hunter：基于 Python 的漏洞情报监测工具，抓取 NVD 与厂商公告，命中后推送到企业微信',
  '- 在 SRC 提交过 7 个漏洞（4 个中危），主要是越权与存储型 XSS',
  '- DVWA / Pikachu / vulhub 靶场练习过 SQL 注入与命令执行',
].join('\n');

const q1 =
  '我是信息安全技术应用专业大三，Web 安全和渗透测试方向都修完了。去年 9 月到 12 月在杭州一家安服公司实习了四个月，跟着项目组做 Web 渗透，主要负责手工验证和写报告，前后参与四个客户的项目。平时用 Burp 抓包改包，sqlmap 只当辅助，复杂场景我会手工构造 payload；靶场主要在 vulhub 和 DVWA 上练，重点是 SQL 注入和命令执行。SRC 上提交过 7 个漏洞，4 个中危，主要是越权和存储型 XSS。要说最擅长，是越权这类业务逻辑漏洞——扫描器扫不出来，只能靠理解接口和身份隔离。';

const answers = {
  q1FollowUp:
    '我一般先看被动层：证书透明度、测绘平台（fofa 之类）先把已知子域和历史解析捞一遍，代码仓库里泄露的域名也算；主动层再用字典补漏，只对存活的做指纹和端口。最容易漏的是边缘资产——小程序、APP 后端、还有测试环境，这些往往没进资产台账，一个弱口令就进去了。',
  sqlProbe:
    '第一，空格被过滤我会先试 %09、%0a 代替空格，或者用 /**/ 把关键字拆开，关键字再大小写混写；第二，如果 WAF 是按语义匹配的，这几种都过不去，我会换注入位置，比如把参数挪到 Cookie 或者 JSON body 里再试；第三，根治我认预编译参数化，MyBatis 里就是 #{} 而不是 ${}，前端过滤不算防护。盲注我在靶场跑过，但实战里用得少。',
  xssProbe:
    'CSP 我没太深入研究过，一般就是看浏览器控制台有没有报错。`<` 被编码的话我会试大小写或者编码绕过，实在不行就放弃这个点，换别的功能点。',
  xssDrill:
    '弹窗只证明这个上下文能执行脚本，不代表可利用。要判断还得看三点：cookie 有没有 HttpOnly、这个页面有没有敏感操作、以及谁能被触达——如果只是我自己才看得到的备注页，危害很低；如果是所有访客都能看到的公开页，才值得定中危。修复上应该按上下文做输出编码，而不是全局替换尖括号。',
  devProbe:
    '这个脚本解决的是每天早上手动翻 NVD 和几个厂商公告、再复制到群里这件事，一天大概省 40 分钟。加健壮性我会做三层：重试按指数退避、最多 3 次并按 CVE 编号去重保证幂等；限速用令牌桶控制在 1 QPS，因为 NVD 有速率限制；每次跑完落结构化日志，失败项单独出一个文件方便第二天补跑。',
  q2: 'SQL 注入的本质是数据和指令没有分离，用户输入被数据库当成 SQL 语法解析了。分类上，有回显的走联合查询、报错注入、堆叠查询和二次注入；无回显的分布尔盲注、时间盲注和 DNS 外带。绕过这块，空格被过滤用 %09、%0a、/**/ 或者括号包裹；关键字被拦就大小写混写、内联注释拆词、十六进制编码。要讲根治，就是预编译参数化，把 SQL 结构和数据分开；WAF 只是缓解，不是根治，而且能被绕过。',
  q3: '越权扫描器扫不出来，必须手工。准备两个普通账号 A/B 和一个管理员账号 C：水平越权就用 A 登录，在 Burp Repeater 里把订单 id 或 userId 改成 B 的，看服务端有没有校验资源归属；垂直越权是用管理员抓一个后台接口，把请求头里的 Cookie 换成 A 的再重放，看能不能直接调到。全程只在自己注册的测试账号之间切换，不碰真实用户数据。',
  q3FollowUp:
    '我会先确认这个接口是不是真的只靠前端隐藏菜单来控制权限，再用两个账号交叉验证；如果确认是后端没做鉴权，我会截图保存请求和响应，然后停在这个程度，不去批量遍历别人的 id。',
  q4: '背景是我们部门每天早上要人工盯 NVD 和四个厂商的公告，经常漏。我负责写采集和去重这一段：先做 NVD 的 API 拉取，再做厂商页面的结构化解析，中间用 CVE 编号做幂等。结果跑了三个月，平均每天自动推送 3 到 5 条相关漏洞，之前手工漏报的情况基本没有了。后来我又加了关键字订阅，团队里另外两个人也在用。复盘上，早期最大的坑是页面改版导致解析全挂，所以我加了 DOM 选择器失配的告警。',
  q5: '我会立刻停手，不会再对这个子域名做任何探测，更不会尝试登录。哪怕它看着就是同一家公司的资产，只要不在授权清单里，主动测试就是未授权访问。我会把被动收集时看到的域名线索截图留存，第一时间上报项目负责人，拿到书面的范围扩充确认之后再决定要不要评估。如果已经不小心误登录了一次，我会马上退出并把这个动作写进报告里。',
  reverse:
    '我想问两个：一是团队现在主要是做常规安服项目、红队评估还是 SRC 众测，这决定我日常面对的目标类型；二是实习生前三个月是跟着做资产收集和漏洞复现，还是能独立负责某一类漏洞的测试和报告。',
};

function pick(q: any, seen: Record<string, number>): string {
  if (q.kind === 'reverse') return answers.reverse;
  if (q.kind === 'resume') {
    if (q.resumeLayer === 2) return answers.xssDrill;
    const key = q.title || '';
    if (key.includes('SQL')) return answers.sqlProbe;
    if (key.includes('XSS')) return answers.xssProbe;
    if (key.includes('脚本')) return answers.devProbe;
    if (key.includes('资产')) return answers.q1FollowUp;
    return answers.devProbe;
  }
  if (q.kind === 'followup') {
    if (q.index === 1) return answers.q1FollowUp;
    if (q.index === 3) return answers.q3FollowUp;
    return answers.q1FollowUp;
  }
  const map: Record<number, string> = {
    1: answers.q1,
    2: answers.q2,
    3: answers.q3,
    4: answers.q4,
    5: answers.q5,
  };
  const text = map[q.index] ?? q1;
  seen[String(q.index)] = (seen[String(q.index)] ?? 0) + 1;
  return text;
}

async function main() {
  const created = await fetch(`${base}/api/sessions`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      candidateName: '陈默',
      roleId: 'infosec-pentest',
      resumeText: RESUME,
      resumeSourceName: '陈默-简历.txt',
    }),
  });
  let detail: any = await created.json();
  const id = detail.session.id;
  console.log(`### 会话 ${id} · 岗位 ${detail.role.name} · 简历解析 ${detail.session.resume?.itemCount} 条 / 生成 ${detail.session.resume?.probes?.length} 条预判题`);
  console.log('预判题：');
  (detail.session.resume?.probes ?? []).forEach((p: any, i: number) =>
    console.log(`  ${i + 1}. [${p.techLabel}] ${p.question.slice(0, 60)}...`)
  );
  console.log('---');

  const seen: Record<string, number> = {};
  let guard = 0;
  while (detail.session.status !== 'completed' && guard < 40) {
    guard += 1;
    const q = detail.currentQuestion;
    if (!q) break;
    const label =
      q.kind === 'resume'
        ? `简历深挖 ${q.resumeLayer === 2 ? '第二层' : '第一层'} · ${q.title}`
        : q.kind === 'followup'
        ? `追问 · Q${q.index} ${q.followUpLabel ?? ''}`
        : q.kind === 'reverse'
        ? '反问环节'
        : `Q${q.index} / 5 · ${q.stage}`;
    console.log(`\n【面试官】(${label})`);
    console.log(q.prompt);
    if (q.resumeSource) console.log(`（引用简历：${q.resumeSource}）`);

    const answer = pick(q, seen);
    const res = await fetch(`${base}/api/sessions/${id}/answer`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ answerText: answer, durationSec: 45 }),
    });
    detail = await res.json();
    if (!res.ok) {
      console.log('提交失败', detail);
      break;
    }
    const lastTurn = detail.session.turns[detail.session.turns.length - 1];
    console.log(`\n【我】${lastTurn.answerText}`);
    if (lastTurn.interviewerNote) console.log(`\n【面试官】${lastTurn.interviewerNote}`);
  }

  const r = detail.session.report;
  console.log('\n=== 报告摘要 ===');
  console.log('总分', r?.overallScore, '/100 · 通过线', r?.passThreshold, '·', r?.readinessLevel);
  (r?.dimensions ?? []).forEach((d: any) => console.log(`  ${d.label}: ${d.score}/${d.maxScore}`));
  console.log('追问次数', detail.session.askedFollowUps?.length);
  console.log('简历深挖', JSON.stringify({
    asked: r?.resumeDeepDive?.askedCount,
    drill: r?.resumeDeepDive?.drillDownCount,
    hitRatio: r?.resumeDeepDive?.hitRatio,
    verdict: r?.resumeDeepDive?.verdict,
  }, null, 1));
  console.log('反问分', r?.reverseQuestionReview?.score, '/', r?.reverseQuestionReview?.maxScore);
  console.log('证据核验', JSON.stringify(r?.groundingStats));
  console.log('下一轮建议', JSON.stringify(r?.nextActions, null, 1));
  console.log('SESSION_ID', id);
}

void main();
