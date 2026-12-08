# tinyrobot-102rc3-test

TinyRobot `1.0.2-rc.3` 验收测试页（Vue 3 + TypeScript + Vite），
测试员 SonyLeo。五个页面共用同一项目，各页行为互不影响：

| 页面 | 路由 | 内容 |
| --- | --- | --- |
| M-02 | `/` | QuickAssist（Monaco + 推荐服务） |
| M-04 | `/m04` | AskUser（生产发布确认） |
| M-07 | `m07/` 子目录（独立应用） | WebMCP + 远程 MCP 真实调用（见下） |
| M-09 | `/m09` | 会话级 Skill 资源、恢复与隔离（release-helper） |
| M-11 | `/m11` | Skill 未保存切换与编辑模式 |

线上（Vercel，无模型 Key，仅作页面展示）：
https://tinyrobot-102rc3-m02-test-song-liis-projects.vercel.app

## M-07 本地运行

M-07 是 `m07/` 子目录里的独立应用（TinyPro + TrChat，含 M-07 测试页），
加一个本地测试 MCP 服务器。**测试目标是测试者自己的电脑**，不部署到
Vercel（Vercel 上无 Key，也跑不了本地 MCP 服务器）。

要求：Node 20+、pnpm。模型调用走你自己的 DashScope Key，每次调用都会
消耗你的额度——开始测试前请先确认账户余额。

```bash
git clone https://github.com/song0333/tinyrobot-102rc3-m02-test.git
cd tinyrobot-102rc3-m02-test/m07
pnpm install
cd mcp-server && pnpm install && cd ..
# 在 m07/ 下新建 .env.local（只放自己电脑上，永不提交）：
#   cp .env.local.example .env.local，然后填自己的 Key：
#     VITE_ALIYUN_DASHSCOPE_KEY=<redacted>
#   模型端点默认直连 DashScope，不用改；只有需要走代理时才加 VITE_QWEN_API_URL。
# 另开一个终端启动测试 MCP 服务器：
cd mcp-server && node server.mjs
# 回到 m07/ 启动 mock 后端（8848）+ 开发服务器（3031）：
pnpm run start:mock
```

打开 http://localhost:3031/vue-pro/m07-test，模拟登录
`admin@no-reply.com` / `admin`，模型选 Qwen4 Max。

本地检查清单（含四条的具体步骤、预期结果与通过标准）见
[docs/m07-checklist.md](docs/m07-checklist.md)；完整说明见
[m07/README.md](m07/README.md)。

## M-09 本地运行

M-09 的真正测试目标是**测试者自己的电脑**，不是 Vercel（Vercel 上无 Key，模型调不通是预期行为）。

要求：Node 20+、pnpm。

```bash
git clone https://github.com/song0333/tinyrobot-102rc3-m02-test.git
cd tinyrobot-102rc3-m02-test
pnpm install
# 在项目根目录新建 .env.local（只放自己电脑上，永不提交）：
#   VITE_DASHSCOPE_API_KEY=你的 DashScope Key
# 端点默认就是 DashScope 直连（https://dashscope.aliyuncs.com/compatible-mode/v1），不用改；
# 只有需要走代理时才加 VITE_M09_MODEL_API_URL。
pnpm dev
```

打开 http://localhost:5173/m09（若端口被占，以终端实际输出的地址为准）。
模型是 Qwen4 Max（qwen-max），单模型固定，无模型选择器。

本地检查清单（含四条的具体步骤、预期结果与通过标准）见
[docs/m09-checklist.md](docs/m09-checklist.md)。
冒烟验证脚本：`node verify-m09.mjs`（需先起 `node local-verify-server.mjs`，端口 5197；
VM 冒烟时用 8899 代理 + 占位 Key，真实 Qwen4 Max，29/29 通过）。

## 开发

```bash
pnpm dev      # 开发服务器
pnpm build    # vue-tsc -b && vite build
```

本地端到端验证（先起 `node local-verify-server.mjs`，端口 5197）：

```bash
node verify-m02.mjs   # 15/15
node verify-m04.mjs   # 33/33
node verify-m09.mjs   # 29/29（真实 Qwen4 Max，需 8899 代理或本地 Key）
node verify-m11.mjs   # 43/43
```

部署到 Vercel（项目无 git 关联，不自动部署；用内联文件部署，`npm install`）：

```bash
node deploy-m09.mjs   # 含 M-02/M-04/M-09/M-11 四页
```

---

以下为 Vite 模板自带的说明（项目脚手架原文，保留备查）。

# Vue 3 + TypeScript + Vite

This template should help get you started developing with Vue 3 and TypeScript in Vite. The template uses Vue 3 `<script setup>` SFCs, check out the [script setup docs](https://v3.vuejs.org/api/sfc-script-setup.html#sfc-script-setup) to learn more.

Learn more about the recommended Project Setup and IDE Support in the [Vue Docs TypeScript Guide](https://vuejs.org/guide/typescript/overview.html#project-setup).
