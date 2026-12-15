# AI 面试指导助手

> 原名「AI 模拟面试官」——一个面向**信息安全方向**的面试练习与指导工具：
> 选岗位 → 按你粘贴的简历出题 → 面试官顺着你的回答**层层追问** → 最后给一份**绑定你原话证据**的评分报告与改进建议。

## 这是什么

一个本地运行的 AI 模拟面试 + 面试指导工具，核心只练一件事：

**被面试官追问第二层时，你会不会崩。**

与常见的“题库 + 打分”式模拟面试不同，本项目的打分必须**引用你回答里的原话作为证据**，答不上来会继续往下追问，并给出“你卡在第几层（L1–L4）”的定位结论。

![面试官追问界面](docs/screenshots/resume-question.png)

## 核心能力

- **岗位化题库**：内置 Web 渗透测试、安全运营（SOC）、合规审计等信息安全岗位题目，支持按岗位切换。
- **简历深挖**：粘贴简历片段，自动抽取关键词并生成个性化追问（`shared/resumeProbe.ts`）。
- **动态追问引擎**：5 条主线题 + 最多 3 层追问，根据回答质量决定是否继续深挖（`server/engine/followUpEngine.ts`）。
- **带证据的评分报告**：评分必须绑定候选人原话，做证据可信度校验，防止“关键词刷分”（`server/engine/scoringEngine.ts`、`ruleScorer.ts`）。
- **深度分层**：按 L1–L4 定位“你卡在第几层”，并给出下一步练习建议。
- **仪态 / 表情教练**：基于 MediaPipe Face Landmarker 的本地端侧分析（`src/lib/facialAnalyzer.ts`、`server/engine/facialCoaching.ts`）。
- **语音输入**：浏览器 Web Speech API 语音作答（`src/hooks/useSpeechInput.ts`）。
- **进度历史**：多场面试记录、得分变化与薄弱项追踪（`src/components/ProgressHistory.tsx`）。
- **零配置可跑**：不填 API Key 时自动使用内置「离线确定性规则评分引擎」，整场面试与报告均可完成。
- **可接任意 OpenAI 兼容大模型**：DeepSeek、通义千问、智谱 GLM、本地 Ollama 等，在页面右上角「设置」里配置即可热生效。

## 快速开始

需要 **Node.js 18 或更高版本**。

```bash
npm install     # 安装依赖
npm run dev     # 启动开发环境
```

看到 `Local: http://localhost:5173` 后，浏览器打开该地址即可。

生产模式：

```bash
npm run build   # 构建前端与服务端
npm start       # 打开 http://localhost:3001
```

### 配置大模型（可选）

复制 `.env.example` 为 `.env` 并填入 `LLM_API_KEY` 等变量；或启动后在页面右上角点「设置」→ 填写服务商 / 模型 / API Key → 测试连接 → 保存并启用。界面保存的配置会写入 `data/llm-settings.json`（已被 `.gitignore` 忽略，不会进版本库）。

## 常用脚本

| 命令 | 说明 |
| :-- | :-- |
| `npm run dev` | 同时启动 API（tsx watch）与前端（vite） |
| `npm run build` | 构建前端静态资源与 `dist/server.mjs` |
| `npm start` | 以生产模式运行（默认 3001 端口） |
| `npm test` | 运行 vitest 测试套件 |
| `npm run typecheck` | TypeScript 类型检查 |

## 项目结构

```
config/roles/        岗位题库与追问配置
server/engine/       追问引擎、评分引擎、规则打分、文本匹配、仪态教练
server/llm/          大模型 provider、提示词与设置管理
server/routes/       会话 / 设置 / 反馈 / 岗位等 API 路由
server/storage/      本地文件存储（data/sessions.json）
shared/              前后端共用类型与简历探针
src/components/      面试间、报告页、岗位选择、进度历史等界面
src/hooks/           语音输入、仪态监测
src/lib/             端侧面部表情分析
public/mediapipe/    MediaPipe 模型与 WASM（约 30MB）
tests/               vitest 单元测试
docs/                产品与技术评审、截图、试测材料
research/            调研与迭代记录
pm-board/            项目看板与任务清单
```

## 数据与隐私

- 所有会话数据仅保存在本地 `data/sessions.json`，不上传任何服务器。
- 简历内容仅用于出题，不评估、不修改，也不会离开本机（除非你主动配置了云端大模型）。
- `.env`、`data/`、构建产物与日志均已列入 `.gitignore`。

## 测试

```bash
npm test
```

## 更多文档

- [试测说明](README-试测说明.md)
- [v0.1 产品与技术评审](docs/v0.1-产品与技术评审.md)

## 声明

本项目仅用于面试练习与技术学习，评分与追问均由规则引擎或大模型生成，**不构成任何录用、职业或投资建议**，请结合真实面试反馈自行判断。
