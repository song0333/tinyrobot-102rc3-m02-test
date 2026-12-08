# M-07 本地运行（WebMCP + 远程 MCP 真实调用）

TinyPro + TrChat 应用（含 M-07 测试页）+ 本地测试 MCP 服务器。
测试员 SonyLeo。**测试目标是测试者自己的电脑**，不部署到 Vercel
（Vercel 上无 Key，也跑不了本地 MCP 服务器）。

## 目录结构

| 路径 | 内容 |
| --- | --- |
| `m07/`（本目录） | TinyPro + TrChat 应用本体（`demo-vm/web` 的复制，含 M-07 改动） |
| `m07/mcp-server/` | M-07 测试 MCP 服务器（`server.mjs`，只暴露 `get-test-record`） |
| `m07/.env.local.example` | 本地环境变量模板，复制为 `.env.local` 后填自己的 Key |
| `docs/m07-checklist.md` | 本地检查清单（四条的具体步骤、预期结果与通过标准） |

## 要求

Node 20+、pnpm。模型调用走你自己的 DashScope Key（见下），
每次调用都会消耗你的额度——开始测试前请先确认账户余额。

## 本地运行步骤

```bash
git clone https://github.com/song0333/tinyrobot-102rc3-m02-test.git
cd tinyrobot-102rc3-test/m07

# 1. 装应用依赖
pnpm install

# 2. 装测试 MCP 服务器依赖
cd mcp-server && pnpm install && cd ..

# 3. 在 m07/ 下新建 .env.local（只放自己电脑上，永不提交）：
#    cp .env.local.example .env.local，然后填自己的 Key：
#      VITE_ALIYUN_DASHSCOPE_KEY=<redacted>
#    模型端点默认直连 DashScope，不用改；
#    只有需要走代理时才加 VITE_QWEN_API_URL。
#    （.env.local 已被 .gitignore 排除，不会进仓库。）

# 4. 启动测试 MCP 服务器（127.0.0.1:8931，另开一个终端）
cd mcp-server && node server.mjs
#    看到 "M-07 test MCP server listening on http://127.0.0.1:8931/mcp" 即已就绪。
#    注意：第 3 条测试要手动停掉它再恢复，见检查清单。

# 5. 启动 mock 后端（8848）+ 开发服务器（3031），回到 m07/ 执行：
pnpm run start:mock
```

打开 http://localhost:3031/vue-pro/m07-test
（也可以从左侧边栏进入：系统管理 → M-07 测试）。
模拟登录：邮箱 `admin@no-reply.com`，密码 `admin`。
打开聊天（右下角蓝色机器人悬浮按钮），在模型选择器里选 **Qwen4 Max**
（默认是 Qwen3.8 Flash）。

本地检查清单见 [docs/m07-checklist.md](../docs/m07-checklist.md)。

## 与 VM 版的不同（有意改动）

VM 版（`~/workspace/webmcp-record/demo-vm`）用静态服务器 + 8899 代理，
8899 代理只存在于那台 VM 上，本地运行改成：

- **模型端点默认直连 DashScope**：`chat-runtime.ts` 里
  `VITE_QWEN_API_URL` 未设置时默认
  `https://dashscope.aliyuncs.com/compatible-mode/v1`，Key 由
  `.env.local` 的 `VITE_ALIYUN_DASHSCOPE_KEY` 直接提供，
  不再经过任何代理。需要走代理时可自行设 `VITE_QWEN_API_URL`。
- **测试 MCP 走 Vite 开发服务器代理**：`config/vite.config.dev.ts` 里
  `/test-mcp → http://127.0.0.1:8931/mcp`（与 VM 静态服务器同款写法），
  `chat-runtime.ts` 的 `mcpServers` 仍用同源 `/test-mcp`，不用改。
- **去掉了录制专用的 `qwen-plus` 模型项**：VM 版 `chat-runtime.ts`
  里那个入口是“仅本地录制用，不提交”的，本包按注释移除了；
  M-07 只需要 Qwen4 Max（默认 Qwen3.8 Flash 也在）。
- **`pnpm-lock.yaml` 会提交**：应用自带的 `.gitignore` 原本忽略它，
  本包去掉了那一行，锁文件随仓库走，方便复现同一套依赖。

其余 M-07 内容与 VM 版一致：测试页 `/vue-pro/m07-test`、页面工具
`get-current-region`（读本页 `#m07-region` 的实时文字，不是写死的）、
`mcpServers` 里只有 `m07-test-mcp`（高德地图与 modelcontextprotocol.io
已移除）、TinyRobot 四个包均为 `1.0.2-rc.3`。
`mcp-servers/` 目录是死代码（引用的 `withPageTools` 在当前 next-sdk
里不存在），没有动它——页面工具实际走视图组件里的
`document.modelContext.registerTool` + AbortController，与文档一致。

## VM 上的无模型验证（已做，供参考）

因 DashScope 账户欠费，VM 上**没有做任何真实模型调用**。已验证：

- `pnpm install` + `vite build` 通过；
- 开发服务器能 serving M-07 页（200），页面加载、`get-current-region` 已注册；
- MCP 面板列出两个服务（TinyPro 页面工具、M-07 测试 MCP）；
- 测试 MCP 服务器探针通过：`tools/list` 返回 `["get-test-record"]`，
  `M07-TEST-001` 返回固定记录，其他编号返回未找到错误。

第 2–4 条的真实模型行为（Qwen4 Max 实际调工具）留待测试者本地手动验证，
见检查清单。
