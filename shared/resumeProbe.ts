import type {
  DepthLevel,
  HitPointEvidence,
  PointMatcher,
  ResumeDeepDive,
  ResumeProfile,
  ResumeProbe,
  ResumeProbeDrillDown,
} from './types.ts';

/**
 * 简历深挖（Resume Deep Dive）
 *
 * 边界（写死在代码里，防止产品跑偏）：
 * - 简历只当"追问素材源"：输入简历 → 输出面试题 + 得分点 + 示范答案。
 * - 不产出简历评分、简历修改建议、岗位匹配度、投递建议。
 *
 * 全部规则化，离线可跑；LLM 只做可选增强（服务端用 provider 覆盖文案）。
 */

export const MAX_RESUME_CHARS = 8000;
/** 预判题清单上限（答辩时说的"10 条针对性追问"） */
export const MAX_PROBE_POOL = 10;
/** 一场面试里真问几条 */
export const PROBES_PER_INTERVIEW = 3;
/** 第二层追问总次数上限（含自己的回答之后继续挖） */
export const MAX_RESUME_DRILLDOWNS = 1;
/** 每条简历素材最多取几个技术点 */
export const MAX_TECHS_PER_ITEM = 2;
export const MAX_RESUME_ITEMS = 30;
export const MIN_RESUME_ITEM_CHARS = 6;
const MAX_SOURCE_CHARS = 60;

/* ------------------------------------------------------------------ */
/* 一、清洗：脱敏 + 去格式                                              */
/* ------------------------------------------------------------------ */

const PHONE_RE = /(?<!\d)1[3-9]\d{9}(?!\d)/g;
const ID_CARD_RE = /(?<!\d)\d{17}[\dXx](?!\d)/g;
const EMAIL_RE = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g;

export interface SanitizedResume {
  text: string;
  redactions: number;
  charCount: number;
}

/**
 * 去掉控制字符、压缩空行，并把手机号/邮箱/身份证替换成占位符。
 * 简历是最敏感的个人材料，落盘前必须先过这一步。
 */
export function sanitizeResumeText(raw: string): SanitizedResume {
  let redactions = 0;
  const replaced = (raw ?? '')
    .replace(/\r\n?/g, '\n')
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, ' ')
    .replace(ID_CARD_RE, () => {
      redactions += 1;
      return '[证件号已隐藏]';
    })
    .replace(EMAIL_RE, () => {
      redactions += 1;
      return '[邮箱已隐藏]';
    })
    .replace(PHONE_RE, () => {
      redactions += 1;
      return '[手机号已隐藏]';
    });

  const text = replaced
    .split('\n')
    .map((line) => line.replace(/[ \t]+/g, ' ').trim())
    .filter((line, idx, arr) => line.length > 0 || arr[idx - 1] !== '')
    .join('\n')
    .trim()
    .slice(0, MAX_RESUME_CHARS);

  return { text, redactions, charCount: text.length };
}

const BULLET_RE = /^[\s\-–—•·*+>·]+/;
// 只吃"1. ""1) ""（1）""一、"这类序号；要求序号后跟分隔符/空格，
// 否则会把 "2024.09 在靶场..." 的年份当序号吃掉
const NUMBERING_RE =
  /^(?:\d{1,2}[.)、]\s+|\d{1,2}[)）]\s*|[（(]\d{1,2}[)）]\s*|[一二三四五六七八九十]{1,3}[、.]\s*)/;

/** 姓名/专业/联系方式这类表头行，不适合当追问素材 */
const HEADER_ROW_RE = /\|.*\|/;
const REDACTION_RE = /已隐藏/g;

/** 课程清单/求职意向行本身不含具体实操经历，无论包含什么技术名词都过滤 */
const ALWAYS_SKIP_LABEL_RE =
  /^(?:核心课程|主修课程|专业课程|相关课程|所学课程|修读课程|课程列表|主要课程|求职意向|期望职位|意向岗位|应聘岗位|目标岗位|求职目标)(?:\s*[:：|]\s*|\s+)/;

/**
 * "姓名：/专业：/证书："这类标签行本身不含可追问的经历。
 * 只有同一行里出现了"做过"的动作动词时才保留（例如"证书：X，负责 Y 项目"）。
 */
const PROFILE_LABEL_RE =
  /^(?:姓\s*名|性\s*别|年\s*龄|出生|籍\s*贯|民\s*族|政治面貌|电\s*话|手\s*机|邮\s*箱|微\s*信|地\s*址|现居|学\s*校|院\s*校|学\s*院|专\s*业|学\s*历|学\s*位|年\s*级|届\s*别|毕业时间|期望薪资|期望城市|到岗时间|自我评价|个人评价|个人简介|个人总结|基本信息|教育背景|兴趣爱好|证\s*书|荣\s*誉|奖\s*项|获奖情况)(?:\s*[:：|]\s*|\s+)/;

/** 出现这些真实执行动作动词，说明这条素材里确实有"做过的事"，值得追问 */
const EVIDENCE_VERB_RE =
  /(负责|参与|完成|搭建|部署|配置|开发|实现|输出|编写|撰写|挖掘|加固|整改|排查|带领|主导|优化|修复|设计|上线|维护|组织|演练)/;

function isNoiseItem(item: string): boolean {
  const redactions = item.match(REDACTION_RE)?.length ?? 0;
  if (redactions >= 2) return true;
  // "王强 | 信息安全技术应用 | xx大学" 这种表头：竖线多、信息密度低
  if (HEADER_ROW_RE.test(item) && item.length <= 80) return true;
  // 课程清单与求职意向行一律不出经历题
  if (ALWAYS_SKIP_LABEL_RE.test(item)) return true;
  // "姓名：李明 专业：信息安全技术应用" / "证书：NISP 一级" 这类标签行没人能追出深度
  if (PROFILE_LABEL_RE.test(item) && !EVIDENCE_VERB_RE.test(item)) return true;
  // 纯邮箱/电话/链接
  if (/^[\s@\d.+-]+$/.test(item)) return true;
  return false;
}

/** 把简历切成"一条一条可被追问的素材" */
export function splitResumeItems(text: string): string[] {
  const rawLines = text.split('\n').flatMap((line) => {
    const clean = line.replace(BULLET_RE, '').replace(NUMBERING_RE, '').trim();
    if (clean.length <= 60) return [clean];
    // 较长段落按中文分句切开，避免一条素材里塞了整段项目描述
    return clean
      .split(/(?<=[。；;])/)
      .map((s) => s.trim())
      .filter(Boolean);
  });

  const seen = new Set<string>();
  const items: string[] = [];
  for (const line of rawLines) {
    const item = line.trim();
    if (item.length < MIN_RESUME_ITEM_CHARS) continue;
    if (isNoiseItem(item)) continue;
    const key = item.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    items.push(item.slice(0, 200));
    if (items.length >= MAX_RESUME_ITEMS) break;
  }
  return items;
}

/* ------------------------------------------------------------------ */
/* 二、技术点知识库：命中什么，就按面试官的方式往下挖什么                 */
/* ------------------------------------------------------------------ */

type RoleBucket = 'pentest' | 'soc' | 'compliance';

interface ProbeTemplate {
  question: string;
  intent: string;
  depth: DepthLevel;
  expected: PointMatcher[];
  modelAnswer: string;
  drillDown?: ProbeTemplate;
}

interface TechRule {
  id: string;
  label: string;
  pattern: RegExp;
  affinity: Record<RoleBucket, number>;
  probes: ProbeTemplate[];
}

function points(...items: Array<[string, string[]]>): PointMatcher[] {
  return items.map(([label, keywords]) => ({ label, keywords }));
}

const TECH_RULES: TechRule[] = [
  {
    id: 'sqli',
    label: 'SQL 注入',
    pattern: /sql\s*注入|sqli|注入点|联合查询|报错注入|盲注|宽字节/i,
    affinity: { pentest: 24, soc: 6, compliance: 0 },
    probes: [
      {
        question:
          '你简历里写了「{item}」。如果这个注入点的空格和 select 关键字都被拦了，按优先级你会试哪几种绕过？哪一种在真实环境里最容易失效、为什么？',
        intent: '不是考你会不会用工具，而是看绕过手段有没有分层、知不知道该在哪一层停手。',
        depth: 3,
        expected: points(
          ['空格绕过（%09/%0a、/**/、括号包裹）', ['%09', '%0a', '/**/', '括号', '换行', '制表']],
          ['关键字绕过（大小写混写、内联注释拆词、编码）', ['大小写', '内联注释', '编码', '双写', '0x', 'hex']],
          ['说出失效原因（语义/规则匹配、参数化、白名单）', ['参数化', '预编译', '白名单', '规则', '语义', '误报']],
          ['提到痕迹与成本（日志、告警、盲注代价）', ['日志', '告警', '时间盲注', 'sleep', '痕迹', '审计']]
        ),
        modelAnswer:
          '先试语法层替换：%09/%0a 代替空格、/**/ 把关键字拆开；再试大小写混写和内联注释组合。如果还是被拦，说明匹配的是语义而不是关键字，继续变形性价比很低——实际最容易失效的就是"堆关键字变形"，因为现代 WAF 按语法树匹配。这时候我会换注入位置（Cookie、Header、JSON 参数）或改走时间盲注，并且清楚 SLEEP 会留在日志和告警里，要有授权边界意识。',
        drillDown: {
          question: '那你怎么判断一次绕过是"真通了"还是"页面刚好返回了 200"？给一个能自证的方法。',
          intent: '验证能力：能不能区分"回显正常"和"注入真实生效"，这是面试官判断你有没有真动过手的关键。',
          depth: 4,
          expected: points(
            ['构造布尔真/假对照，比较响应差异', ['布尔', '真', '假', '对照', '差异', '长度']],
            ['用固定延时做时间基线对比', ['时间', '延时', 'sleep', '基线', '多次']],
            ['换一条独立通道验证（DNS/HTTP 外带）', ['dns', '外带', '回连', 'ceye', 'dnslog']]
          ),
          modelAnswer:
            '我会做三件事：① 布尔对照——`and 1=1` 与 `and 1=2` 各发三次，比状态码、响应长度、关键字是否出现；② 时间基线——同一 payload 跑 3 次取中位数，只有稳定多出 5 秒才算时间盲注成立；③ 独立通道验证——用 DNS 外带把结果带出来，这条通道不依赖页面回显，最不容易被骗。只看"200"是没有意义的，很多 WAF 拦截页也是 200。',
        },
      },
      {
        question:
          '你说做过 SQL 注入，「{item}」。那二次注入（先入库、后拼接查询）你会怎么验证它真的可达？',
        intent: '考"注入点不止在请求参数里"这个认知，以及能不能给出可复现的验证路径。',
        depth: 4,
        expected: points(
          ['说明二次注入的链路（入库 → 另一处拼接查询）', ['入库', '存储', '另一处', '拼接', '后台', '导出']],
          ['构造带引号/特殊字符的存储值', ['引号', "'", '特殊字符', '转义', '闭合']],
          ['观察触发点的报错或数据异常', ['报错', '异常', '多出', '重复', '记录']]
        ),
        modelAnswer:
          '二次注入的关键是"写入点和触发点不是同一个地方"。我的验证路径是：先把带单引号或闭合符号的值通过正常表单存进去（此时往往被转义过、看不出问题），再去后台查询、报表导出、批量处理这些二次拼接的位置看是否报错或多出记录；确认后再把 payload 换成能产生可观测差异的形式。',
      },
    ],
  },
  {
    id: 'xss',
    label: 'XSS',
    pattern: /xss|跨站脚本|csp|dom\s*型|反射型|存储型/i,
    affinity: { pentest: 20, soc: 4, compliance: 2 },
    probes: [
      {
        question:
          '你简历里写了「{item}」。如果目标已经开了 CSP、并且对 `<` `>` 做了实体编码，你的思路还能往哪几个方向走？哪些是你不会去碰的？',
        intent: '看边界感：既要知道还能怎么绕，也要知道哪些路（比如拿别人数据）不能碰。',
        depth: 3,
        expected: points(
          ['评估 CSP 实际策略（是否只 report、是否有 unsafe-inline）', ['report', 'unsafe-inline', 'unsafe-eval', '策略', '指令']],
          ['换注入位置（属性内、JS 字符串内、富文本）', ['属性', 'js', '字符串', '富文本', '上下文']],
          ['说明不会再碰的方向（盗取他人数据、持久化后门）', ['不碰', '不会', '授权', '边界', '只验证']]
        ),
        modelAnswer:
          '先看 CSP 到底是强制还是只 report、有没有 unsafe-inline 或白名单 CDN，这决定了还能不能走脚本执行；如果 `<` 被编码，就看注入上下文——属性值内用双引号闭合加事件、JS 字符串内做引号逃逸、富文本走 mXSS。但验证到弹窗或带外回连就停，不会去拿别人的 cookie 或做持久化，这条线是授权边界。',
        drillDown: {
          question: '那"弹窗成功"为什么不能直接等同于"这个 XSS 可以被利用"？中间还缺哪一步判断？',
          intent: '考对真实危害链的理解：能执行 ≠ 可利用，缺的是可达性与影响面。',
          depth: 4,
          expected: points(
            ['确认是否有 HttpOnly / 同源保护', ['httponly', '同源', 'cookie', '保护']],
            ['确认触达人群与触发条件（谁打开这个页面）', ['触达', '谁', '用户', '触发', '条件', '场景']],
            ['确认修复建议的落点（输出编码/上下文）', ['编码', '转义', '上下文', '修复']]
          ),
          modelAnswer:
            '弹窗只证明"这个上下文能执行脚本"。要判断可利用性，还得看三件事：cookie 是否 HttpOnly、页面是否同源且有敏感操作、以及谁能被触达（是只有自己看得到的后台备注，还是所有访客都能看到的公开页）。这三点决定危害等级，也决定修复该落在输出编码还是上下文隔离上。',
        },
      },
    ],
  },
  {
    id: 'burp',
    label: 'Burp / 抓包改包',
    pattern: /burp|改包|repeater|intruder|mitmproxy|fiddler|charles|yak(it)?/i,
    affinity: { pentest: 22, soc: 6, compliance: 0 },
    probes: [
      {
        question:
          '你简历里提到「{item}」。用改包/代理工具的时候，你判断"这个请求值得深挖"的依据是什么？举一个你实际改过的参数，以及改完发现了什么。',
        intent: '工具熟练度最容易包装，所以只问判断依据和一次真实改动，包装的人答不出来。',
        depth: 2,
        expected: points(
          ['给出筛选依据（参数带 id/role/金额、返回结构变化）', ['id', 'role', '权限', '金额', '参数', '返回']],
          ['描述一次具体的改包动作与结果', ['改', '替换', '重放', '结果', '返回', '越权']],
          ['提到边界（只测授权范围、不炸业务）', ['授权', '范围', '限速', '不影响', '业务']]
        ),
        modelAnswer:
          '我一般先看参数语义：带 id、role、status、amount、filePath 这类的一定手动改一遍，再看返回体结构有没有跟着变。实际做过的一次是把请求里的 userId 改成另一个账号的，返回里出现了别人的订单列表，确认是水平越权；整轮只在自己注册的两个账号之间切换，不碰真实用户数据，也没跑并发压测。',
      },
    ],
  },
  {
    id: 'packet',
    label: '网络抓包与协议分析',
    pattern: /wireshark|tcpdump|pcap|抓包|协议分析|流量包/i,
    affinity: { pentest: 10, soc: 20, compliance: 10 },
    probes: [
      {
        question:
          '你简历里提到「{item}」。实际做网络抓包或流量排查时，你常用什么工具和过滤条件？怎么从一堆数据包里快速定位异常或故障点？',
        intent: '区分"装过 Wireshark"和"真会看包排查"：重点看显示过滤语法、三次握手与异常重传判断。',
        depth: 2,
        expected: points(
          ['说出常用抓包工具与过滤表达式（ip.addr/tcp.port/host）', ['wireshark', 'tcpdump', '过滤', 'ip.addr', 'tcp.port', 'host', '表达式']],
          ['关注关键协议状态（三次握手、SYN/RST、重传、HTTP 状态）', ['握手', 'syn', 'rst', '重传', '回包', '状态码', 'http']],
          ['结合时间线或业务影响验证定位结论', ['时间', '验证', '复现', '日志', '定位', '端口']]
        ),
        modelAnswer:
          '平时主机侧排查常用 tcpdump 抓 pcap，拖进 Wireshark 分析；过滤条件会先用 `ip.addr ==` 和 `tcp.port ==` 收窄范围，再看 SYN 有没有收到 SYN-ACK、有没有大量 RST 或重传。比如接口不通时，如果抓包看到有 SYN 没回包，大概率是防火墙策略或路由丢了；如果看到服务端直接回 RST，说明端口没监听。',
        drillDown: {
          question: '如果流量已经走了 TLS 加密，看不到明文载荷，你在抓包里还能看哪些关键线索？',
          intent: '真实面试常追的一刀：TLS 下没法直接看包体时，还知道能看 SNI、证书和握手阶段吗。',
          depth: 3,
          expected: points(
            ['看 ClientHello 里的 SNI/域名与加密套件', ['sni', 'clienthello', '域名', '加密套件', 'tls']],
            ['看证书链、颁发者/有效期与 Alert 报错位置', ['证书', 'alert', '过期', '握手失败', '颁发']],
            ['结合外连频次与包长分布做异常识别', ['频次', '心跳', '包长', '周期', '外连']]
          ),
          modelAnswer:
            '即使看不到明文 HTTP，握手阶段仍然是明文的：可以看 ClientHello 里的 SNI 域名、服务端证书链和有效期、以及 TLS Alert 报错是在客户端还是服务端发出的；如果是排查恶意外连，还能看周期性心跳包长和固定间隔，不需要解密也能判断大半。',
        },
      },
    ],
  },
  {
    id: 'waf',
    label: 'WAF 策略与误报',
    pattern: /waf|防火墙策略|拦截规则|误报|规则调优|安全设备/i,
    affinity: { pentest: 10, soc: 22, compliance: 8 },
    probes: [
      {
        question:
          '你简历里写了「{item}」。业务方投诉"正常请求被 WAF 拦了"，你会怎么定位是规则问题还是攻击真的存在？给出你的判断顺序。',
        intent: '考运营视角：能不能在"误报"和"真攻击"之间做证据化判断，而不是先关规则。',
        depth: 3,
        expected: points(
          ['先取原始请求与被命中的规则 id', ['规则', 'rule', '命中', '原始请求', '日志']],
          ['看该源 IP/UA 的历史行为是否异常', ['历史', '源ip', 'ua', '频率', '行为']],
          ['最小化复现，再决定加白还是调规则', ['复现', '加白', '白名单', '调', '放行']]
        ),
        modelAnswer:
          '先拿被拦的原始请求和命中的规则 id，最小化复现一次；再看这个源 IP/UA 最近有没有扫描或高频异常行为。如果请求本身干净、只是业务参数长得像 payload（比如搜索框里带 union select 的正常文案），就是误报，走加白或规则细化；如果确实带攻击特征，就不能放行，而是处置源和加固业务。顺序不能反——先关规则是最容易出事的那种"解决"。',
        drillDown: {
          question: '加白名单这件事，你会怎么加才不至于给自己挖坑？',
          intent: '考风险意识：白名单是长期风险，要能说出收敛条件。',
          depth: 4,
          expected: points(
            ['限定到具体路径/参数/规则，而不是整站', ['路径', '参数', '单条', '指定', '范围']],
            ['设置有效期与复查机制', ['有效期', '复查', '过期', '定期']],
            ['保留审计记录', ['审计', '记录', '留痕', '台账']]
          ),
          modelAnswer:
            '我会把白名单收窄到"具体 URL + 具体参数 + 具体规则"，绝不整站或整类放行；同时挂有效期和台账，到期复查是否还需要，并把这次变更记进审计记录。白名单本质是给自己留的技术债，收得越窄、留痕越全，后面越安全。',
        },
      },
    ],
  },
  {
    id: 'intranet',
    label: '内网横向',
    pattern: /内网|横向|域控|域内|kerberos|票据|smb|rdp|psexec|wmiexec|代理隧道/i,
    affinity: { pentest: 24, soc: 12, compliance: 0 },
    probes: [
      {
        question:
          '你简历里提到「{item}」。拿到一台普通域成员机器后，你的下一步顺序是什么？哪一步最容易触发告警？',
        intent: '考内网思路的层次，以及"知不知道自己会被看见"——这是甲方最在意的一点。',
        depth: 3,
        expected: points(
          ['先做信息确认（权限、网段、凭据、共享）', ['权限', 'whoami', '网段', '凭据', '共享', '信息']],
          ['选择低噪音路径（合法凭据、已有工具）', ['凭据', '合法', '低噪', '已有', '计划任务', '远程']],
          ['指出高告警动作（批量扫描、psexec、票据请求异常）', ['扫描', 'psexec', '票据', '告警', '日志', 'edr']]
        ),
        modelAnswer:
          '先确认自己在哪：权限、所属域、可达网段、本地有没有可复用凭据和共享，再决定走哪条路。优先用合法凭据做正常管理动作，噪音最低；批量端口扫描、psexec 落地服务、异常票据请求这几类最容易被 SIEM 和 EDR 抓到，所以要么避开要么提前和蓝队报备。',
      },
    ],
  },
  {
    id: 'privesc',
    label: '提权',
    pattern: /提权|suid|sudo|内核漏洞|令牌|服务权限|uac/i,
    affinity: { pentest: 20, soc: 10, compliance: 0 },
    probes: [
      {
        question:
          '你简历里写了「{item}」。Linux 上你判断"这台机器能提权"的第一批检查项是什么？拿到 root 之后你会先做什么、不会做什么？',
        intent: '考检查项是否成体系，以及拿到最高权限后的克制——后者才是甲方真正想听的。',
        depth: 3,
        expected: points(
          ['检查 SUID/sudo 配置/定时任务/内核版本', ['suid', 'sudo', '定时任务', 'cron', '内核', 'capability']],
          ['拿到 root 后先留证再最小化动作', ['留证', '截图', '记录', '最小', '不删']],
          ['明确不做的事（改配置、留后门、动数据）', ['不改', '不留', '后门', '数据', '不碰']]
        ),
        modelAnswer:
          '第一批看：SUID 文件、sudo -l 的可用命令、root 的 cron 与可写脚本、内核版本与已知 CVE、以及 capability。拿到 root 后先截图留证、记录时间线，然后立刻停手；不改系统配置、不装后门、不碰业务数据，因为渗透报告要的是"能不能进"，不是"进去之后能搞多大"。',
      },
    ],
  },
  {
    id: 'recon',
    label: '资产收集 / 子域枚举',
    pattern: /资产收集|子域|信息收集|测绘|fofa|hunter|shodan|指纹|端口扫描|nmap/i,
    affinity: { pentest: 22, soc: 8, compliance: 6 },
    probes: [
      {
        question:
          '你简历里提到「{item}」。给你一个陌生企业的主域名，你的资产收集会分几层？哪一类资产最容易被别人漏掉？',
        intent: '考方法论层次，以及有没有"边缘资产"意识——这是打点效率的分水岭。',
        depth: 3,
        expected: points(
          ['被动层（证书、测绘、历史解析、代码仓库）', ['证书', 'crt', '测绘', 'fofa', '历史', 'github', '仓库']],
          ['主动层（字典爆破、指纹、端口）', ['字典', '爆破', '指纹', '端口', 'nmap', '存活']],
          ['边缘资产（小程序、APP、关联公司、测试环境）', ['小程序', 'app', '关联', '子公司', '测试环境', 'dev', '边缘']],
          ['归一与去重（表格、指纹、存活标记）', ['表格', '去重', '归一', '指纹', '存活']]
        ),
        modelAnswer:
          '分三层：被动先跑证书透明度和测绘平台，把已知子域、历史解析、代码仓库泄露的域名全捞出来；主动层用字典和指纹识别补漏，只对确认存活的做端口探测；最后专门找边缘资产——小程序、APP 后端、关联公司和测试环境，这些最容易被漏掉，也最容易出一个弱口令就进去。全程落一张表，标域名、指纹、存活、归属。',
        drillDown: {
          question: '你扫出来的资产里，怎么判断哪个"值得先打"？给一个排序依据。',
          intent: '考优先级判断：真实项目时间有限，乱打等于没打。',
          depth: 4,
          expected: points(
            ['按暴露面与业务重要性排序', ['暴露', '公网', '业务', '重要', '核心']],
            ['按已知漏洞/弱口令可能性排序', ['弱口令', '默认', '已知', '版本', 'cve']],
            ['按授权范围与影响面排除', ['授权', '范围', '影响', '排除']]
          ),
          modelAnswer:
            '我会按三条排序：① 暴露面——公网可达且在授权范围内的优先；② 弱点概率——老版本中间件、后台登录口、默认口令、刚上线的测试环境；③ 影响面——打进去能证明危害但不会炸业务的（比如只读接口）。同时把授权外的资产直接排除，不碰。',
        },
      },
    ],
  },
  {
    id: 'siem',
    label: 'SOC 告警研判',
    pattern: /siem|soc|告警|研判|日志分析|态势感知|误报率|安全运营|值守/i,
    affinity: { pentest: 4, soc: 26, compliance: 8 },
    probes: [
      {
        question:
          '你简历里写了「{item}」。一条"某账号短时间内多次登录失败后成功登录"的告警推到你面前，你的研判步骤是什么？最后怎么定级？',
        intent: '考研判是否成套路：会不会先看资产重要性、再看行为是否异常，而不是直接关单。',
        depth: 3,
        expected: points(
          ['确认资产与账号的重要性（是否核心/特权账号）', ['资产', '重要', '核心', '特权', '管理员', '账号']],
          ['比对行为基线（来源 IP、时段、常用设备）', ['基线', '来源', 'ip', '时段', '设备', '常用', '异地']],
          ['看后续动作（是否横移、提权、数据外发）', ['后续', '横移', '提权', '外发', '下载', '异常操作']],
          ['给出处置与升级路径（封禁/改密/上报）', ['封禁', '改密', '上报', '升级', '处置', '工单']]
        ),
        modelAnswer:
          '先看这是谁的账号、在什么资产上——特权账号和核心系统直接提级。再比基线：来源 IP 是不是常用地、时段是否异常、有没有换设备。然后看登录成功后做了什么：有没有批量查询、权限变更、数据导出、连到别的机器。如果只是本人换了网络重试，按低危误报关单并留记录；如果是异地陌生 IP 且伴随敏感操作，按高危走封禁、改密、上报，并同步排查同源其他账号。',
        drillDown: {
          question: '如果业务方坚持"这就是我自己"，你会怎么收尾才不留风险？',
          intent: '考沟通与闭环：既要尊重业务，也要留证据和兜底动作。',
          depth: 4,
          expected: points(
            ['要求业务方确认并留痕（工单/聊天记录）', ['确认', '留痕', '工单', '记录']],
            ['加临时监控与二次验证', ['监控', '二次验证', 'mfa', '观察']],
            ['设定复查时间点', ['复查', '观察期', '一周', '跟踪']]
          ),
          modelAnswer:
            '我会请业务方在工单里明确确认这是本人操作并留痕，同时把该账号加入观察名单、临时开二次验证，设一个复查时间点（比如一周）。这样既没有直接否定业务，也留下了证据链和兜底手段——如果后面真出事，这个确认记录就是分界点。',
        },
      },
      {
        question:
          '你简历里提到「{item}」。如果上级问你"这个月告警误报率为什么这么高"，你会拿哪几个数据回答，准备怎么降？',
        intent: '考运营数据意识：能不能把"误报多"拆成可量化的原因。',
        depth: 3,
        expected: points(
          ['按规则统计告警量与确认误报占比', ['规则', '统计', '占比', '数量', 'top']],
          ['定位误报来源（阈值过松、资产标签缺失、业务变更）', ['阈值', '标签', '资产', '变更', '来源']],
          ['给出收敛动作（调阈值、补资产、合并规则、自动化富化）', ['阈值', '富化', '合并', '自动化', '资产梳理']]
        ),
        modelAnswer:
          '我会先出一张按规则的 Top 榜：告警量、确认真实率、平均处置时长，把"误报率高"落到具体两三条规则上。常见原因是阈值过松、资产标签缺失（不知道哪台是核心）、业务刚改版导致行为基线失效。动作是：调阈值、补资产台账、把高噪音规则合并或加富化字段，让值班的人一眼能判，而不是靠人工翻日志。',
      },
    ],
  },
  {
    id: 'incident',
    label: '应急响应 / 溯源',
    pattern: /应急|溯源|处置|勒索|挖矿|入侵排查|pdcerf|隔离|取证/i,
    affinity: { pentest: 8, soc: 24, compliance: 10 },
    probes: [
      {
        question:
          '你简历里写了「{item}」。一台服务器被判断"可能中了挖矿"，你到现场的前 30 分钟做什么？顺序不能乱的理由是什么？',
        intent: '考处置顺序：先止损还是先取证，是应急最基本的判断题。',
        depth: 3,
        expected: points(
          ['先确认范围与影响，再决定是否隔离', ['范围', '影响', '隔离', '断网', '确认']],
          ['保留证据（内存、进程、网络连接、日志）再清理', ['内存', '进程', '连接', '日志', '取证', '保留']],
          ['定位入口（弱口令、漏洞、供应链）并封堵', ['入口', '弱口令', '漏洞', '供应链', '封堵', '加固']],
          ['收尾（改密、排查同网段、复盘报告）', ['改密', '同网段', '横向', '复盘', '报告']]
        ),
        modelAnswer:
          '顺序是：确认影响范围（同网段还有没有别的机器在挖）→ 网络层隔离但保留远程管理通道 → 立刻取证（进程树、对外连接、计划任务、登录日志、内存里的可疑模块）→ 再清理挖矿进程和持久化 → 找入口（弱口令/未修复漏洞/被投递的脚本）并封堵 → 最后改密、排查横向、出复盘报告。顺序不能反，先删进程会把入口和持久化证据一起抹掉，等于把案子做死。',
      },
    ],
  },
  {
    id: 'compliance',
    label: '等保测评 / 合规',
    pattern: /等保|测评|合规|iso\s*27001|差距分析|整改|密评|安全检查/i,
    affinity: { pentest: 4, soc: 10, compliance: 26 },
    probes: [
      {
        question:
          '你简历里提到「{item}」。等保二级和三级在"身份鉴别"和"审计"这两项上差在哪？企业最常见的整改难点是什么？',
        intent: '考条款细节与落地经验：只背过目录的人和真做过整改的人，答案完全不同。',
        depth: 3,
        expected: points(
          ['身份鉴别差异（双因素、登录失败处理、复杂度）', ['双因素', '两种', '复杂度', '失败', '锁定', '鉴别']],
          ['审计差异（审计范围、留存期、保护）', ['审计', '留存', '六个月', '保护', '不可删']],
          ['整改难点（老系统改造、成本、业务中断）', ['老系统', '改造', '成本', '业务', '停机', '难点']]
        ),
        modelAnswer:
          '三级对身份鉴别要求双因素、登录失败处理和口令复杂度更严，二级基本是单因素加复杂度；审计上三级要求覆盖每个用户、审计记录留存不少于六个月且不可篡改，二级要求相对宽。落地最难的是老系统：没法改代码加双因素，只能用堡垒机、VPN 加二次认证从外围补，同时要业务方接受改造窗口，这部分沟通成本往往比技术本身高。',
        drillDown: {
          question: '如果客户说"我们业务不能停机"，你怎么给出一个能过测评的替代方案？',
          intent: '考工程折中能力：能不能在不停机前提下用补偿措施满足条款。',
          depth: 4,
          expected: points(
            ['用外围补偿措施（堡垒机、前置代理、统一认证）', ['堡垒机', '代理', '统一认证', '前置', '补偿']],
            ['分批灰度与回滚预案', ['分批', '灰度', '回滚', '窗口']],
            ['在测评材料里说明补偿措施与残余风险', ['说明', '残余风险', '材料', '佐证']]
          ),
          modelAnswer:
            '我会用外围补偿：前面挂统一认证/堡垒机做双因素，老系统本身不动；变更分批灰度、每批留回滚预案，把停机压到分钟级。测评材料里把"补偿措施 + 残余风险"写清楚，并附上线记录和验证截图——测评看的是措施是否真实有效，而不是必须推倒重来。',
        },
      },
    ],
  },
  {
    id: 'codeaudit',
    label: '代码审计',
    pattern: /代码审计|白盒|源码|spring|shiro|fastjson|log4j|反序列化|mybatis/i,
    affinity: { pentest: 18, soc: 6, compliance: 4 },
    probes: [
      {
        question:
          '你简历里说审过「{item}」的代码。拿到一个 Java 项目，你从哪个入口开始看？怎么快速判断哪些点值得深挖？',
        intent: '考白盒思路：是从框架危险点切入，还是只会跑扫描器。',
        depth: 3,
        expected: points(
          ['从路由/控制器入口切入，顺参数流向', ['路由', 'controller', '入口', '参数', '流向']],
          ['盯危险 sink（SQL 拼接、反序列化、文件操作、命令执行）', ['sink', '拼接', '反序列化', '文件', '命令', 'exec']],
          ['看框架已知风险点（shiro/fastjson/log4j 版本）', ['shiro', 'fastjson', 'log4j', '版本', '组件']]
        ),
        modelAnswer:
          '先从路由和 Controller 摸清攻击面，再顺参数流向找 sink：SQL 拼接、反序列化入口、文件读写、命令执行。同时看依赖版本——shiro、fastjson、log4j 这些组件的老版本本身就是高危入口，比逐行读业务代码效率高得多。找到可疑点后再回到上下文确认有没有过滤和参数化，避免把扫描器的误报当漏洞。',
      },
    ],
  },
  {
    id: 'ctf',
    label: 'CTF / 靶场 / SRC',
    pattern: /ctf|靶场|dvwa|pikachu|vulhub|src|众测|漏洞复现|writeup/i,
    affinity: { pentest: 18, soc: 2, compliance: 0 },
    probes: [
      {
        question:
          '你简历里写了「{item}」。靶场里打出来的漏洞，搬到真实目标上最容易失效的是哪一环？你怎么补这个差距？',
        intent: '直接区分"靶场选手"和"能干活的人"，也是面试官最常用来压新人的一题。',
        depth: 3,
        expected: points(
          ['指出差异（WAF、权限、业务逻辑、资产未知）', ['waf', '权限', '业务', '逻辑', '未知', '差异']],
          ['说明自己的补法（信息收集、验证、报告）', ['信息收集', '验证', '报告', '复现', '记录']],
          ['提到边界与授权', ['授权', '范围', '合法', '边界']]
        ),
        modelAnswer:
          '最容易失效的是环境：靶场没有 WAF、权限是给好的、路径是已知的。到真实目标要先做资产和指纹，再验证漏洞是否真的可达，最后把过程写成能复现的报告。我在靶场上刻意练的是"验证"这一环——每个漏洞都要能说清触发条件和影响面，而不是只会点按钮。',
      },
    ],
  },
  {
    id: 'dev',
    label: '脚本与工具开发',
    pattern: /python|golang|脚本|自动化|工具开发|爬虫|批量|poc/i,
    affinity: { pentest: 12, soc: 14, compliance: 4 },
    probes: [
      {
        question:
          '你简历里提到「{item}」。这个脚本当时解决的是什么重复劳动？如果让你给它加一个"失败重试 + 限速"，你会怎么设计？',
        intent: '考工程习惯：有没有把脚本当工具维护，而不是一次性用完就扔。',
        depth: 2,
        expected: points(
          ['说清解决的重复劳动与输入输出', ['重复', '批量', '输入', '输出', '效率']],
          ['给出重试策略（次数、退避、幂等）', ['重试', '退避', '次数', '幂等', '指数']],
          ['给出限速与并发控制（令牌桶、信号量）', ['限速', '并发', '令牌', '信号量', 'qps']],
          ['提到日志与可观测', ['日志', '记录', '监控', '报错']]
        ),
        modelAnswer:
          '它原来解决的是手工重复跑接口、复制结果到表格这件事。加健壮性我会做三层：重试用指数退避、限 3 次并且保证幂等（按任务 id 去重）；限速用令牌桶控 QPS，并发用信号量封顶；每次执行落结构化日志，失败项单独出一个文件方便重跑。这样脚本才敢交给别人用。',
      },
    ],
  },
  {
    id: 'edr',
    label: 'EDR / 流量与蜜罐',
    pattern: /edr|hids|蜜罐|流量分析|ids|ips|主机安全|终端安全/i,
    affinity: { pentest: 6, soc: 22, compliance: 6 },
    probes: [
      {
        question:
          '你简历里提到「{item}」。EDR 上一条"某进程调用了可疑命令行"的告警，你怎么确认它是不是真的恶意？',
        intent: '考主机侧研判：会不会看进程树、父子关系、落地文件，而不是只看命令行。',
        depth: 3,
        expected: points(
          ['看进程树与父进程（谁拉起的）', ['进程树', '父进程', 'ppid', '拉起', '父子']],
          ['看落地文件与签名（路径、哈希、证书）', ['路径', '哈希', 'md5', '签名', '证书', '临时目录']],
          ['看网络行为（外联地址、端口、频率）', ['外联', '域名', 'ip', '端口', '频率', 'c2']]
        ),
        modelAnswer:
          '先看父子关系——是 office 拉起的 powershell，还是运维的定时任务，这两种结论完全不同；再看落地文件的路径和签名，临时目录 + 无签名 + 随机名基本就有问题；最后看网络行为，有没有固定周期外联陌生域名。三条对上了才定恶意，单看命令行会误判运维脚本。',
      },
    ],
  },
  {
    id: 'network',
    label: '网络与防火墙',
    pattern: /防火墙|acl|nat|路由|交换|vlan|tcp|ospf|网络工程/i,
    affinity: { pentest: 8, soc: 16, compliance: 8 },
    probes: [
      {
        question:
          '你简历里写了「{item}」。业务说"访问不通"，你怎么一步步排除是网络、策略还是应用的问题？',
        intent: '考排障顺序：能不能分层定位，而不是一上来就改策略。',
        depth: 2,
        expected: points(
          ['分层排查（链路 → 端口 → 策略 → 应用）', ['分层', '链路', '端口', '策略', '应用', 'ping', 'telnet']],
          ['用抓包确认包到没到、回没回', ['抓包', 'tcpdump', 'wireshark', '回包', 'syn']],
          ['查策略命中与日志', ['策略', '命中', '日志', 'acl', '会话']]
        ),
        modelAnswer:
          '按层来：先 ping 通不通确认链路，再 telnet 端口确认服务监听，然后看防火墙会话和策略命中日志，最后才怀疑应用本身。抓包是最有力的一步——看 SYN 有没有回、有没有被 RST，一眼能分清是策略拦了还是服务没起。改策略永远是最后一步。',
      },
    ],
  },
];

const GENERIC_TECH: Omit<TechRule, 'pattern' | 'affinity'> = {
  id: 'generic',
  label: '项目 / 经历细节',
  probes: [
    {
      question:
        '你简历里写了「{item}」。这段里你个人负责的是哪一块？如果现在让你从头复现一次，第一步做什么、怎么验证自己做对了？',
      intent: '面试官最爱验证"这是不是你做的"：只看你能不能说出自己的边界、动作和验证方式。',
      depth: 2,
      expected: points(
        ['说清个人边界（负责什么、不负责什么）', ['我负责', '我主要', '参与', '不负责', '分工', '配合']],
        ['给出第一个具体动作', ['第一步', '先', '搭建', '配置', '环境', '抓包', '扫描']],
        ['给出验证方式或结果', ['验证', '复现', '截图', '报告', '结果', '数据']]
      ),
      modelAnswer:
        '这段里我主要负责 X（比如漏洞验证与报告输出），环境搭建和对接是队友做的。复现的第一步是把环境按原样起起来（版本、配置、数据一致），然后跑同一个用例，能稳定复现出同样的结果才算验证通过；最后把每一步和截图写进报告，让别人能照着走一遍。',
      drillDown: {
        question: '那你说的这一步如果当时失败了（工具被拦、环境起不来），你的备选方案是什么？',
        intent: '考应变与真实经历：编出来的项目在这一问上一定露馅。',
        depth: 3,
        expected: points(
          ['给出具体备选路径', ['换', '备选', '另一个', '手工', '替代']],
          ['说明如何判断该放弃', ['判断', '放弃', '性价比', '时间', '成本']]
        ),
        modelAnswer:
          '当时扫描被 WAF 全拦，我改成手工逐个接口验证并降低请求频率；如果两条路都走不通，我会先判断这个点值不值得继续投入，把时间挪到更有把握的面上，并在报告里写清"这条未验证及原因"，而不是硬编一个结论。',
      },
    },
  ],
};

/* ------------------------------------------------------------------ */
/* 三、生成：简历 → 预判题池                                            */
/* ------------------------------------------------------------------ */

export interface BuildResumeProbeOptions {
  roleId?: string;
  roleName?: string;
  sourceName?: string;
}

export function roleBucketOf(roleId?: string, roleName?: string): RoleBucket {
  const key = `${roleId ?? ''} ${roleName ?? ''}`;
  if (/pentest|渗透|红队/i.test(key)) return 'pentest';
  if (/compliance|等保|合规|测评/i.test(key)) return 'compliance';
  return 'soc';
}

function clipSource(item: string): string {
  return item.length > MAX_SOURCE_CHARS ? `${item.slice(0, MAX_SOURCE_CHARS - 1)}…` : item;
}

/** 生成追问时尽量只引用命中技术点的那一句/短语，避免整行整段塞进问题 */
function extractMatchedSnippet(item: string, pattern: RegExp): string {
  const parts = item
    .split(/[。；;，,\n]+/)
    .map((s) => s.trim())
    .filter(Boolean);
  const hit = parts.find((part) => pattern.test(part));
  return clipSource(hit ?? item);
}

/** 从简历文本生成脱敏后的深挖题库（最多 MAX_PROBE_POOL 条） */
export function buildResumeProfile(
  rawText: string,
  options: BuildResumeProbeOptions = {}
): ResumeProfile {
  const bucket = roleBucketOf(options.roleId, options.roleName);
  const sanitized = sanitizeResumeText(rawText ?? '');
  const items = splitResumeItems(sanitized.text);

  const base: ResumeProfile = {
    accepted: items.length > 0,
    ...(options.sourceName ? { sourceName: options.sourceName } : {}),
    charCount: sanitized.charCount,
    itemCount: items.length,
    items: items.slice(0, MAX_RESUME_ITEMS),
    redactedPreview: sanitized.text.slice(0, 240),
    probes: [],
    generatedBy: 'rule',
    ...(sanitized.redactions > 0
      ? { note: `已自动隐藏 ${sanitized.redactions} 处手机号/邮箱/证件号` }
      : {}),
  };

  if (items.length === 0) {
    return { ...base, note: '没能从这段内容里识别出可追问的素材，建议粘贴"项目 / 实习 / 技能"这几段。' };
  }

  const candidates: ResumeProbe[] = [];
  const techCount = new Map<string, number>();

  items.forEach((item, itemIdx) => {
    const matched = TECH_RULES.filter((rule) => rule.pattern.test(item)).slice(0, MAX_TECHS_PER_ITEM);
    const rules = matched.length > 0 ? matched : [{ ...GENERIC_TECH, pattern: /./, affinity: {} as Record<RoleBucket, number> }];

    for (const rule of rules) {
      const used = techCount.get(rule.id) ?? 0;
      if (used >= 2) continue;
      const template = rule.probes[used % rule.probes.length];
      if (!template) continue;
      techCount.set(rule.id, used + 1);

      const affinity = (rule.affinity as Record<RoleBucket, number>)[bucket] ?? 0;
      const orderBonus = Math.max(0, 12 - itemIdx * 2);
      const diversityBonus = used === 0 ? 6 : 0;
      const snippet = extractMatchedSnippet(item, rule.pattern);

      candidates.push({
        id: `rp_${itemIdx + 1}_${rule.id}${used > 0 ? `_${used + 1}` : ''}`,
        source: snippet,
        techLabel: rule.label,
        question: template.question.replace('{item}', snippet),
        intent: template.intent,
        depth: template.depth,
        expectedPoints: template.expected,
        modelAnswer: template.modelAnswer,
        ...(template.drillDown
          ? {
              drillDown: {
                question: template.drillDown.question,
                intent: template.drillDown.intent,
                expectedPoints: template.drillDown.expected,
                modelAnswer: template.drillDown.modelAnswer,
              } satisfies ResumeProbeDrillDown,
            }
          : {}),
        relevance: Math.min(100, 48 + affinity + orderBonus + diversityBonus),
      });
    }
  });

  const probes = candidates
    .sort((a, b) => b.relevance - a.relevance)
    .slice(0, MAX_PROBE_POOL);

  return { ...base, probes, accepted: probes.length > 0 };
}

/** 挑本轮真问的几条：先保证技术点不重复，再按相关度补位 */
export function pickProbesForInterview(
  profile: ResumeProfile | undefined,
  count = PROBES_PER_INTERVIEW
): ResumeProbe[] {
  if (!profile || !profile.accepted) return [];
  const sorted = [...profile.probes].sort((a, b) => b.relevance - a.relevance);
  const picked: ResumeProbe[] = [];
  const seen = new Set<string>();
  for (const probe of sorted) {
    if (picked.length >= count) break;
    if (seen.has(probe.techLabel)) continue;
    seen.add(probe.techLabel);
    picked.push(probe);
  }
  for (const probe of sorted) {
    if (picked.length >= count) break;
    if (picked.some((p) => p.id === probe.id)) continue;
    picked.push(probe);
  }
  return picked;
}

/* ------------------------------------------------------------------ */
/* 四、判分：这条追问答没答到点上                                        */
/* ------------------------------------------------------------------ */

export interface ProbeEvaluation {
  hitPoints: string[];
  hitPointEvidences: HitPointEvidence[];
  missedPoints: string[];
  ratio: number;
}

const RESUME_LEADING_NEGATION = [
  '不',
  '没',
  '未',
  '无',
  '别',
  '勿',
  '拒绝',
  '避免',
  '禁止',
  '绝不',
  '并非',
  '不是',
  '不再',
  '不用',
];

const RESUME_TRAILING_NEGATION = [
  '不太会',
  '不会',
  '没用过',
  '没做过',
  '不熟悉',
  '不太熟',
  '不太懂',
  '不了解',
  '不清楚',
  '没学过',
  '没接触过',
  '不懂',
  '没配过',
  '没写过',
  '没测过',
  '没用',
  '没做',
  '没碰过',
  '不怎么会',
];

function hasResumeNegationAround(textLower: string, index: number, kwLen: number): boolean {
  const beforeRaw = textLower.slice(Math.max(0, index - 8), index);
  const beforePart = beforeRaw.split(/[，。！？!?；;,\n]/).pop() ?? '';
  if (RESUME_LEADING_NEGATION.some((tok) => beforePart.includes(tok))) return true;

  const afterRaw = textLower.slice(index + kwLen, Math.min(textLower.length, index + kwLen + 8));
  const afterPart = afterRaw.split(/[，。！？!?；;,\n]/)[0] ?? '';
  return RESUME_TRAILING_NEGATION.some((tok) => afterPart.includes(tok));
}

function isResumeNegationPoint(point: PointMatcher, lowerKw: string): boolean {
  if (RESUME_LEADING_NEGATION.some((tok) => lowerKw.startsWith(tok))) return true;
  return /拒绝|停止|不[能可要碰做改留删遍历]|禁止|避免|无害|未授权|不出网|无回显/.test(
    point.label
  );
}

function findClauseAt(answerText: string, index: number): string {
  const clauses = answerText
    .split(/[。！？!?；;\r\n]+/)
    .map((s) => s.trim())
    .filter(Boolean);
  if (clauses.length === 0) return answerText.trim();
  const targetSub = answerText.slice(index, Math.min(answerText.length, index + 12)).trim();
  const found = clauses.find((c) => targetSub && c.includes(targetSub));
  const picked = found ?? clauses[0];
  return picked.length > 100 ? `${picked.slice(0, 97)}...` : picked;
}

function matchResumePoint(text: string, point: PointMatcher): string | null {
  const haystack = text.toLowerCase();
  const pool = [...point.keywords, ...(point.synonyms ?? [])];
  for (const keyword of pool) {
    const clean = keyword.trim();
    if (!clean) continue;
    const lowerKw = clean.toLowerCase();
    let from = 0;
    while (from <= haystack.length) {
      const idx = haystack.indexOf(lowerKw, from);
      if (idx < 0) break;
      if (
        isResumeNegationPoint(point, lowerKw) ||
        !hasResumeNegationAround(haystack, idx, lowerKw.length)
      ) {
        return findClauseAt(text, idx);
      }
      from = idx + lowerKw.length;
    }
  }
  return null;
}

export function evaluateResumeAnswer(
  expectedPoints: PointMatcher[],
  answerText: string
): ProbeEvaluation {
  const text = (answerText ?? '').trim();
  if (!text) {
    return {
      hitPoints: [],
      hitPointEvidences: [],
      missedPoints: expectedPoints.map((p) => p.label),
      ratio: 0,
    };
  }
  const hit: string[] = [];
  const hitPointEvidences: HitPointEvidence[] = [];
  const missed: string[] = [];
  for (const point of expectedPoints) {
    const quote = matchResumePoint(text, point);
    if (quote) {
      hit.push(point.label);
      hitPointEvidences.push({ point: point.label, quote });
    } else {
      missed.push(point.label);
    }
  }
  return {
    hitPoints: hit,
    hitPointEvidences,
    missedPoints: missed,
    ratio: expectedPoints.length > 0 ? hit.length / expectedPoints.length : 0,
  };
}

/** 弱回答判定：命中率低但又不是完全没答 → 该追第二层了 */
export function shouldDrillDown(evaluation: ProbeEvaluation, answerText: string): boolean {
  const length = (answerText ?? '').trim().length;
  return length >= 20 && evaluation.ratio <= 0.34;
}

/* ------------------------------------------------------------------ */
/* 五、报告：简历深挖结论（不计入 100 分）                               */
/* ------------------------------------------------------------------ */

function excerptOf(text: string, max = 80): string {
  const clean = (text ?? '').replace(/\s+/g, ' ').trim();
  return clean.length > max ? `${clean.slice(0, max)}…` : clean || '（无作答）';
}

export function buildResumeDeepDive(params: {
  profile?: ResumeProfile;
  turns: Array<{
    resumeProbeId?: string;
    resumeLayer?: number;
    answerText: string;
  }>;
  probes: ResumeProbe[];
}): ResumeDeepDive | undefined {
  const { profile, turns, probes } = params;
  if (!profile || !profile.accepted || probes.length === 0) return undefined;

  const probeMap = new Map(probes.map((p) => [p.id, p]));
  const asked = turns.filter((t) => Boolean(t.resumeProbeId) && (t.resumeLayer ?? 1) === 1);
  if (asked.length === 0) return undefined;

  const drillTurns = turns.filter((t) => Boolean(t.resumeProbeId) && t.resumeLayer === 2);

  const items = asked.map((turn) => {
    const probe = probeMap.get(turn.resumeProbeId!);
    const evaluation = probe
      ? evaluateResumeAnswer(probe.expectedPoints, turn.answerText)
      : { hitPoints: [], hitPointEvidences: [], missedPoints: [], ratio: 0 };
    const drillTurn = drillTurns.find((t) => t.resumeProbeId === turn.resumeProbeId);
    const drillEval =
      probe?.drillDown && drillTurn
        ? evaluateResumeAnswer(probe.drillDown.expectedPoints, drillTurn.answerText)
        : undefined;

    return {
      probeId: turn.resumeProbeId!,
      source: probe?.source ?? '',
      techLabel: probe?.techLabel ?? '项目 / 经历细节',
      question: probe?.question ?? '',
      answerExcerpt: excerptOf(turn.answerText),
      hitPoints: evaluation.hitPoints,
      hitPointEvidences: evaluation.hitPointEvidences,
      missedPoints: evaluation.missedPoints,
      ...(probe?.drillDown && drillTurn
        ? {
            layer2Question: probe.drillDown.question,
            layer2AnswerExcerpt: excerptOf(drillTurn.answerText, 60),
            layer2Hit: (drillEval?.ratio ?? 0) >= 0.5,
          }
        : {}),
      modelAnswer: probe?.modelAnswer ?? '',
    };
  });

  // 命中率把"第一层"和"被追的第二层"合起来算：
  // 第一层讲得虚、但被追一层后接住了，也应该算接住——这正是本产品要训练的层。
  let totalHit = 0;
  let totalPoints = 0;
  for (const turn of asked) {
    const probe = probeMap.get(turn.resumeProbeId!);
    if (!probe) continue;
    const first = evaluateResumeAnswer(probe.expectedPoints, turn.answerText);
    totalHit += first.hitPoints.length;
    totalPoints += probe.expectedPoints.length;

    const drillTurn = drillTurns.find((t) => t.resumeProbeId === turn.resumeProbeId);
    if (probe.drillDown && drillTurn) {
      const second = evaluateResumeAnswer(probe.drillDown.expectedPoints, drillTurn.answerText);
      totalHit += second.hitPoints.length;
      totalPoints += probe.drillDown.expectedPoints.length;
    }
  }
  const hitRatio = totalPoints > 0 ? Number((totalHit / totalPoints).toFixed(2)) : 0;

  const hasPassedLayer2 =
    drillTurns.length > 0 && items.some((i) => i.layer2Hit === true);
  const recovered = items.some(
    (i) => i.layer2Hit === true && i.hitPoints.length <= 1
  );

  const recoverableVerdict =
    hitRatio >= 0.75 && hasPassedLayer2
      ? '简历上的东西你真答得上来，而且扛住了第二层追问，面试官再往下挖也站得住。'
      : hitRatio >= 0.75 && drillTurns.length === 0
      ? '第一层简历核验得分点覆盖较好（本轮未触发第二层深挖），建议针对核心项目再自练“假设前提改变或失败后怎么验证”的二次追问。'
      : hitRatio >= 0.75
      ? '第一层简历核验答得不错，但第二层追问没有接住——面试官顺着细节再追一问时容易露怯。'
      : recovered
      ? '第一层讲得虚，但被追问一层后又接住了——说明你真做过，问题在表达没组织好，不在经历。'
      : hitRatio >= 0.45
      ? '简历能讲清楚，但细节经不起深挖——面试官顺着你的话再问一层就会露。'
      : undefined;

  // 低命中率时不要直接下"造假"判断：多数情况是"做过但讲不清"，
  // 措辞要指到可改进的动作上，否则学生会觉得被冤枉。
  const avgAnswerLen =
    asked.length > 0
      ? asked.reduce((sum, t) => sum + (t.answerText ?? '').trim().length, 0) / asked.length
      : 0;
  const softVerdict =
    avgAnswerLen < 30
      ? '这段你只给了概括，没有具体动作和结果——面试官会认为你只是"跟着做过"，而不是"负责过"。'
      : '这段答得偏虚：背景说了不少，但"你负责哪一步、怎么验证做对了"没讲清。不是说你没做过，而是面试官没法从你的话里确认。';

  const verdict = recoverableVerdict ?? softVerdict;

  const nextActions: string[] = [];
  const weakest = [...items].sort((a, b) => a.hitPoints.length - b.hitPoints.length)[0];
  if (weakest && weakest.missedPoints.length > 0) {
    nextActions.push(
      `围绕「${clipSource(weakest.source)}」补齐本轮遗漏点（${weakest.missedPoints
        .slice(0, 2)
        .join('、')}），用“我负责哪一步 → 怎么操作 → 怎么验证”重写 60 秒表达。`
    );
  }
  const otherMissedItem = items.find(
    (item) => item.probeId !== weakest?.probeId && item.missedPoints.length > 0
  );
  if (otherMissedItem) {
    nextActions.push(
      `「${otherMissedItem.techLabel}」可重点补一句「${otherMissedItem.missedPoints[0]}」，让面试官看到你的验证方法。`
    );
  }
  if (drillTurns.length === 0 && nextActions.length < 2) {
    nextActions.push(
      '本轮未触发第二层追问（仅完成第一层核验），下一轮可自行加练“如果工具被拦或无回显怎么办”的二层衔接。'
    );
  }
  if (nextActions.length === 0) {
    nextActions.push('简历核验覆盖度已较高，建议结合模拟面试报告继续打磨不同前提下的应变回答。');
  }

  return {
    enabled: true,
    itemCount: profile.itemCount,
    probePoolCount: probes.length,
    askedCount: asked.length,
    drillDownCount: drillTurns.length,
    hitRatio,
    verdict,
    items,
    nextActions: nextActions.slice(0, 3),
  };
}
