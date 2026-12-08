# M-09 验收检查清单（会话级 Skill 资源、恢复与隔离）

测试员：SonyLeo。**本地运行**：本页在测试者自己的电脑上跑，不在 Vercel 上测。
Vercel 上的 /m09 页面没有模型 Key，模型调不通是预期行为（页面会明确提示）；真正的测试目标是本地运行。

## 本地运行

要求：Node 20+、pnpm。

```bash
git clone https://github.com/song0333/tinyrobot-102rc3-m02-test.git
cd tinyrobot-102rc3-m02-test
pnpm install
# 在项目根目录新建 .env.local（只放自己电脑上，永不提交）：
#   VITE_DASHSCOPE_API_KEY=你的 DashScope Key
#   # 端点默认就是 DashScope 直连，不用改；只有需要走代理时才加下面这行：
#   # VITE_M09_MODEL_API_URL=https://dashscope.aliyuncs.com/compatible-mode/v1
pnpm dev
```

打开 http://localhost:5173/m09（若端口被占，以终端实际输出的地址为准）。
页面顶部有「本地运行」标记；模型是 Qwen4 Max（qwen-max），单模型固定，无模型选择器。

页面构成：

- **Skill 控制**：「release-helper 可用」开关（停用是可恢复的过滤，不是删除）、「重置 Skill」按钮。
- **会话**：新建 / 切换 / 改名 / 删除；「显式保存当前会话」按钮（切换前会先显式等 saveMessages 完成）。
- **TrChat**：输入 `@` 可选择 release-helper；发送后工具调用卡片上能看到 `load_skills` / `read_skill_file`。
- **Skill 加载记录**：从活动会话消息里解析出的 `load_skills` 工具结果（loaded / already_loaded / failed + 错误码，是否返回全文）。
- **M-09 检查清单**：页内可勾选的四条。

夹具 Skill `release-helper`（发布验收助手）：说明要求模型先读 `references/checks.md` 再逐项说明，
每项一行「标识 + 检查名 + 结果」，三个标识必须原样写出：`M09-CHECK-01`（单元测试全部通过）、
`M09-CHECK-02`（接口冒烟通过）、`M09-CHECK-03`（回滚方案已验证）。回复里有没有这三个标识，
就是模型是不是真的读了资源、而不是凭空编检查项的判据。

**每条消息等模型生成结束后再发下一条。**

## 第 1 条：会话 A 里显式选 Skill，验收总结

1. 打开 /m09，默认已有会话 A。
2. 输入 `@`，建议里应出现 `release-helper`，选中它，再输入
   `请按 release-helper 的要求，总结本次发布的验收情况`，发送。
   - 预期：对话里只显示一条用户消息；出现工具调用卡片 `load_skills`，随后 `read_skill_file`
    （release-helper / references/checks.md）；「Skill 加载记录」里出现
     `release-helper · loaded · 返回全文`；模型回复逐项列出三项检查，且含
     `M09-CHECK-01`、`M09-CHECK-02`、`M09-CHECK-03`。
   - 通过标准：一条用户消息；load_skills 与 read_skill_file 都被调用；首次加载是 loaded；
     回复含三个标识。

## 第 2 条：保存并重开 A，去重 already_loaded

1. 点「显式保存当前会话」，再刷新页面（或切到别的会话再切回 A）。
   - 预期：刷新后自动回到最近的会话 A，历史完整保留（第一条的用户消息与含三项检查的助手回复都在）。
   - 通过标准：刷新后 A 仍是活动会话，消息数与刷新前一致。
2. 再 @release-helper 输入
   `请重新加载 release-helper，然后基于最初的发布验收任务，再补充一条说明`，发送。
   注意：**必须明确写「请重新加载 release-helper」**——只写「补充一条说明」时模型可能直接凭上下文回答，
   不再调 load_skills，那就看不到去重结果。
   - 预期：模型能引用最初的发布验收任务再补充一条；「Skill 加载记录」里新增一条
     `release-helper · already_loaded · 未返回全文`（正文已在历史里，Kit 不再返回全文）。
   - 通过标准：再次加载是 already_loaded，不是 loaded；补充说明基于原任务。

## 第 3 条：新建会话 B，隔离

1. 在「会话」区填标题 `会话 B`，点「新建会话」。
   - 预期：新会话 B 为空，没有 A 的任何历史。
   - 通过标准：B 的消息数为 0。
2. 先发一条不带 @ 的通用问题，如 `请用一句话介绍你自己。`，发送。
   - 预期：回复是通用自我介绍，不含 `M09-CHECK`、`release-helper`、`验收` 等 A 的内容；
     「Skill 加载记录」仍为空。
   - 通过标准：B 的通用回复与 A 的内容无关。
3. 再在 B 里 @release-helper 输入 `请按 release-helper 的要求，总结本次发布的验收情况`，发送。
   - 预期：「Skill 加载记录」里出现 `release-helper · loaded · 返回全文`
     （**不是** already_loaded——B 是全新会话，之前没加载过）；回复同样列出三项检查与三个标识。
   - 通过标准：B 里是全新 loaded；回复含三个标识。

## 第 4 条：停用 Skill，新会话加载失败；历史仍在；恢复后可用

1. 把「release-helper 可用」关掉，新建会话 C（标题 `会话 C`）。
   - 预期：输入 `@` 时建议里不再出现 release-helper。
   - 通过标准：@ 建议为空（或至少没有 release-helper）。
2. 输入 `@release-helper 请加载 release-helper 这个 Skill，并按它的要求总结本次发布的验收情况`，发送。
   注意：**必须明确写「请加载 release-helper 这个 Skill」**——只写「请总结」时模型可能直接反问你要什么信息，
   不尝试加载，那就看不到失败结果。
   - 预期：「Skill 加载记录」里出现 `release-helper · failed · skill_unavailable · 未返回全文`；
     模型回复应明确表示该 Skill 当前不可用（文案以实际为准）。
   - 通过标准：加载失败，错误码是 skill_unavailable。
3. 切回会话 A、会话 B。
   - 预期：两边的完整历史仍可看，包括之前含三项检查的回复与已加载的 Skill 正文。
   - 通过标准：A、B 的历史都在，内容未变。
4. 再把「release-helper 可用」打开，新建会话 D，@release-helper 发验收任务。
   - 预期：加载恢复正常，记录里出现 `loaded`。
   - 通过标准：恢复后新会话里能正常加载。

## 无 Key 时的预期行为

- 本地没配 `VITE_DASHSCOPE_API_KEY` 时，页面顶部显示红色提示
  「未配置模型 Key：本地运行请在项目根目录新建 .env.local……」；发送后模型调用会失败。
  这是预期行为，配好 Key 重启 dev 服务器即可。
- Vercel 部署的 /m09 同样无 Key，同样只显示提示、不调模型；不要在 Vercel 上测 M-09。

## 冒烟验证（2026-12-08，本 VM，Playwright + 真实 Qwen4 Max 经 8899 代理）

29/29 通过（`node verify-m09.mjs`）：第 1 条 7 项、第 2 条 5 项、第 3 条 5 项、
第 4 条 6 项、361px 无横向溢出 1 项，外加 5 项页面渲染检查。
回归：M-02 15/15、M-04 33/33、M-11 43/43 均通过。

冒烟中确认的两个组件行为（写进清单供手动测试时参考）：

- **刷新后活动会话不自动恢复**：Kit 的 useConversation 只恢复会话列表，不恢复 `activeConversationId`；
  本页在挂载时自动切到最近更新的会话（并把消息从存储里加载回来）。若刷新后聊天区是空的，
  属于回归，请记下来。
- **去重只在模型真的再次调用 load_skills 时可见**：`deduplication: 'context'` 本身工作正常
  （二次调用返回 `already_loaded`，正文不再返回），但模型也可能凭上下文直接回答而不调工具；
  第 2、4 条的提问句里明确写了「请重新加载 / 请加载」，就是为了让模型一定调一次工具。
  补充说明里模型可能编出 `M09-CHECK-04` 之类的新编号——那是按夹具说明「再补充一条」的要求新加的点，
  不是读错资源；核对点是前三项的标识是否原样出现。
