<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue'
import { TrChat, useChatRuntimeFromConversation } from '@opentiny/tiny-robot-chat'
import type { KitRuntimeSendPayload } from '@opentiny/tiny-robot-chat'
import { TrSender } from '@opentiny/tiny-robot'
import type { MentionItem } from '@opentiny/tiny-robot'
import {
  createIndexedDBSkillStorage,
  localStorageStrategyFactory,
  skillPlugin,
  toolPlugin,
  useConversation,
} from '@opentiny/tiny-robot-kit'
import type {
  ChatCompletion,
  ChatMessage,
  ResponseProvider,
  SessionSkillLoadResult,
  SkillDefinition,
} from '@opentiny/tiny-robot-kit'

// ---- M-09 会话级 Skill：真实 Kit（skillPlugin + toolPlugin + useConversation + TrChat）----
// 文档：https://docs.opentiny.design/tiny-robot/tools/skill.html（会话级接入）
// 会话流程：skillPlugin({ scope:'session', deduplication:'context', explicitSkillLoading:'model' })
//   + toolPlugin（必须，放在 skillPlugin 前面）；@ 显式指定经消息 metadata
//   metadata.tinyRobotSkill.requestedSkillNames 传入；TrChat 本身没有内置 Skill @ 提及，
//   本页用 Sender 的 mention 扩展实现 @ 选择，自定义 send 里把选中的 Skill 名写进 metadata。
// 模型：Qwen4 Max。端点与 Key 来自 env：VITE_M09_MODEL_API_URL（默认直连 DashScope）、
//   VITE_DASHSCOPE_API_KEY。VM 冒烟时把端点指到本地 8899 代理（代理贴 Key，盘上无真 Key）；
//   用户本地运行时把 Key 放自己电脑的 .env.local，永不提交。Vercel 上无 Key 时模型调不通
//   是预期行为，本页会明确提示。

// ---- 环境配置 ----
const MODEL_API_URL =
  import.meta.env.VITE_M09_MODEL_API_URL || 'https://dashscope.aliyuncs.com/compatible-mode/v1'
const MODEL_API_KEY = (import.meta.env.VITE_DASHSCOPE_API_KEY || '') as string
const MODEL_ID = 'qwen-max'
const hasModelKey = computed(() => MODEL_API_KEY.trim().length > 0)
const modelEndpointLabel = computed(() =>
  MODEL_API_URL.includes('127.0.0.1') || MODEL_API_URL.includes('localhost')
    ? '本地代理（VM 冒烟）'
    : 'DashScope 直连',
)

// ---- release-helper 夹具 ----
const SKILL_NAME = 'release-helper'
const CHECKS_MD = `# 发布验收检查

- M09-CHECK-01：单元测试全部通过
- M09-CHECK-02：接口冒烟通过
- M09-CHECK-03：回滚方案已验证
`
const RELEASE_HELPER: SkillDefinition = {
  name: SKILL_NAME,
  description: '发布验收助手：按验收检查清单汇总发布结果，并可基于原任务补充说明。',
  instructions: [
    '用户要求验收总结时，先读取 references/checks.md 中的三项验收检查。',
    '按三项检查逐项说明结果，每项一行：标识 + 检查名 + 结果；三个标识 M09-CHECK-01、M09-CHECK-02、M09-CHECK-03 必须原样写出，不得省略或改写。',
    '只依据 checks.md 的内容回答，不要编造检查项。',
    '用户要求补充说明时，基于最初的验收任务再补充一条，不要重复已有的三项。',
  ].join('\n'),
  resources: [
    {
      path: 'references/checks.md',
      kind: 'text',
      resourceId: 'release-helper-checks-md',
      mimeType: 'text/markdown',
      text: CHECKS_MD,
    },
  ],
}

// ---- Skill 存储（IndexedDB，跨刷新保留）----
const skillStorage = createIndexedDBSkillStorage({ databaseName: 'm09-test-skills' })
const skillReady = ref(false)
const skillSeedNote = ref('')

async function ensureSkillSeeded() {
  if (!(await skillStorage.has(SKILL_NAME))) {
    await skillStorage.add(RELEASE_HELPER)
    skillSeedNote.value = 'release-helper 已写入 Skill 存储'
  } else {
    skillSeedNote.value = 'release-helper 已在 Skill 存储中'
  }
  skillReady.value = true
}

async function resetSkill() {
  await skillStorage.delete(SKILL_NAME)
  await skillStorage.add(RELEASE_HELPER)
  skillSeedNote.value = 'release-helper 已重置为夹具初始状态'
}

// ---- release-helper 可用开关（可恢复的停用：两个回调一致过滤）----
const skillEnabled = ref(true)
const mentionItems = computed<MentionItem[]>(() =>
  skillEnabled.value && skillReady.value
    ? [{ id: SKILL_NAME, label: SKILL_NAME, value: SKILL_NAME }]
    : [],
)
const mentionExt = TrSender.mention(mentionItems, '@')

// ---- ResponseProvider：OpenAI 兼容 fetch（非流式，返回完整 ChatCompletion）----
// Kit 的 ResponseProvider 是 (requestBody, abortSignal) => Promise<ChatCompletion> | AsyncGenerator。
// 文档的 mock provider 就是返回完整 ChatCompletion 对象，引擎可处理其中的 tool_calls。
function toApiMessages(messages: Partial<ChatMessage>[]) {
  return messages.map((m) => {
    const out: Record<string, unknown> = {
      role: m.role,
      content: typeof m.content === 'string' ? m.content : JSON.stringify(m.content ?? ''),
    }
    if (m.tool_calls?.length) out.tool_calls = m.tool_calls
    if (m.tool_call_id) out.tool_call_id = m.tool_call_id
    const name = (m as unknown as { name?: string }).name
    if (name) out.name = name
    return out
  })
}

const responseProvider: ResponseProvider = async (body, signal) => {
  const reqBody: Record<string, unknown> = {
    model: MODEL_ID,
    messages: toApiMessages(body.messages),
    stream: false,
  }
  const tools = (body as unknown as { tools?: unknown }).tools
  if (Array.isArray(tools) && tools.length > 0) {
    reqBody.tools = tools
    reqBody.tool_choice = (body as unknown as { tool_choice?: unknown }).tool_choice ?? 'auto'
  }
  const res = await fetch(`${MODEL_API_URL}/chat/completions`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${MODEL_API_KEY}`,
    },
    body: JSON.stringify(reqBody),
    signal,
  })
  if (!res.ok) {
    const text = await res.text().catch(() => '')
    throw new Error(`模型请求失败 ${res.status}：${text.slice(0, 200)}`)
  }
  const json = (await res.json()) as Record<string, unknown>
  // 按文档 mock provider 的形状补齐可选字段，避免引擎读取缺失字段。
  const choice = (json.choices as Array<Record<string, unknown>> | undefined)?.[0]
  if (choice) {
    if (!('delta' in choice)) choice.delta = undefined
    if (!('logprobs' in choice)) choice.logprobs = null
  }
  if (!('system_fingerprint' in json)) json.system_fingerprint = null
  return json as unknown as ChatCompletion
}

// ---- 会话（useConversation + skillPlugin + toolPlugin）----
// explicitSkillLoading 用 'model'：模型自己调 load_skills，正文随 Tool 结果进历史，
// 这样第 1 条的 load_skills 调用和第 2 条的 already_loaded 在工具消息里直接可见。
const conversation = useConversation({
  useMessageOptions: {
    responseProvider,
    plugins: [
      toolPlugin({
        getTools: () => [],
        callTool: () => 'Tool not found.',
      }),
      skillPlugin({
        scope: 'session',
        deduplication: 'context',
        explicitSkillLoading: 'model',
        getSkillCandidates: async () => {
          if (!skillEnabled.value) return []
          const list = await skillStorage.list()
          return list.map((s) => ({
            name: s.name,
            description: s.description,
            metadata: s.metadata,
          }))
        },
        getSkillByName: async (name) => {
          if (!skillEnabled.value) return undefined
          if (name !== SKILL_NAME) return undefined
          return skillStorage.get(name)
        },
      }),
    ],
  },
  storage: localStorageStrategyFactory({ key: 'm09-test-conversations' }),
  autoSaveMessages: true,
})

// ---- 自定义 send：把 @ 选中的 Skill 名写进消息 metadata ----
// 默认 send 不会把 structuredData 写进 metadata（见 tiny-robot-chat 构建产物），
// 所以必须自定义 send。返回非 false 表示已处理；返回 false 表示未发送。
async function customSend(payload: KitRuntimeSendPayload): Promise<boolean> {
  const text = (payload.text ?? '').trim()
  if (!text && !(payload.externalPayloads?.length ?? 0)) return false
  const names = (payload.structuredData ?? [])
    .filter((it) => it.type === 'mention')
    .map((it) => (it as unknown as { value?: unknown }).value)
    .filter((v): v is string => typeof v === 'string')
    .filter((n) => n === SKILL_NAME)
  let conv = conversation.activeConversation.value
  if (payload.conversationId && (!conv || conv.id !== payload.conversationId)) {
    const switched = await conversation.switchConversation(payload.conversationId)
    conv = switched ?? conversation.activeConversation.value
  }
  if (!conv) {
    conv = conversation.createConversation({ title: text.slice(0, 20) || '新对话' })
  }
  const now = Math.floor(Date.now() / 1000)
  await conv.engine.send({
    role: 'user',
    content: text,
    metadata: {
      createdAt: now,
      updatedAt: now,
      ...(names.length ? { tinyRobotSkill: { requestedSkillNames: names } } : {}),
    },
  } as ChatMessage)
  return true
}

const runtime = useChatRuntimeFromConversation({
  conversation,
  send: customSend,
})

// ---- 会话面板（创建/切换/重命名/删除/显式保存）----
const newTitle = ref('')
const lastOp = ref('未开始')

async function createSession() {
  const conv = conversation.createConversation({
    title: newTitle.value.trim() || undefined,
  })
  newTitle.value = ''
  lastOp.value = `新建会话 ${conv.id.slice(0, 8)}（${conv.title ?? '新对话'}）`
}

async function switchSession(id: string) {
  const cur = conversation.activeConversation.value
  if (cur) await conversation.saveMessages(cur.id)
  await conversation.switchConversation(id)
  lastOp.value = `切换到会话 ${id.slice(0, 8)}（已先显式保存上一会话）`
}

async function saveActiveSession() {
  const cur = conversation.activeConversation.value
  if (!cur) {
    lastOp.value = '当前无活动会话'
    return
  }
  await conversation.saveMessages(cur.id)
  lastOp.value = `已显式保存会话 ${cur.id.slice(0, 8)}（saveMessages 完成）`
}

async function deleteSession(id: string) {
  await conversation.deleteConversation(id)
  lastOp.value = `已删除会话 ${id.slice(0, 8)}`
}

async function renameSession(id: string) {
  const title = window.prompt('新标题', conversation.conversations.value.find((c) => c.id === id)?.title ?? '')
  if (title == null) return
  conversation.updateConversationTitle(id, title.trim() || undefined)
  lastOp.value = `会话 ${id.slice(0, 8)} 已改名`
}

// ---- Skill 加载记录：解析活动会话引擎消息里的 load_skills 工具结果 ----
interface LoadRecord {
  at: string
  skill: string
  status: 'loaded' | 'already_loaded' | 'failed'
  code?: string
  fullText: boolean
  raw: string
}
const loadRecords = ref<LoadRecord[]>([])
const toolCallsSeen = ref<string[]>([])

function parseLoadRecords() {
  const conv = conversation.activeConversation.value
  if (!conv) return
  const msgs = conv.engine.messages.value
  const records: LoadRecord[] = []
  const seen: string[] = []
  for (const m of msgs) {
    if (m.role === 'assistant' && m.tool_calls?.length) {
      for (const tc of m.tool_calls) {
        const fname = (tc as { function?: { name?: string } }).function?.name ?? ''
        if (fname) seen.push(fname)
      }
    }
    if (m.role === 'tool' && typeof m.content === 'string') {
      const text = m.content.trim()
      if (!text.startsWith('{"skills":')) continue
      try {
        const result = JSON.parse(text) as SessionSkillLoadResult
        for (const s of result.skills ?? []) {
          records.push({
            at: new Date().toLocaleTimeString(),
            skill: s.name,
            status: s.status,
            code: s.status === 'failed' ? s.error.code : undefined,
            fullText: s.status === 'loaded',
            raw: text.slice(0, 300),
          })
        }
        if (result.error) {
          records.push({
            at: new Date().toLocaleTimeString(),
            skill: '（整体）',
            status: 'failed',
            code: result.error.code,
            fullText: false,
            raw: text.slice(0, 300),
          })
        }
      } catch {
        // 不是 load_skills 结果（如 read_skill_file 的文件内容），跳过
      }
    }
  }
  // 去重：同一条工具结果只记一次（按 raw 去重）
  const deduped: LoadRecord[] = []
  const seenRaw = new Set<string>()
  for (const r of records) {
    const key = `${r.skill}|${r.status}|${r.code ?? ''}|${r.raw}`
    if (seenRaw.has(key)) continue
    seenRaw.add(key)
    deduped.push(r)
  }
  loadRecords.value = deduped
  toolCallsSeen.value = [...new Set(seen)]
}

watch(
  () => conversation.activeConversation.value?.engine.messages.value,
  () => parseLoadRecords(),
  { deep: true },
)

// ---- 测试 hook：供 Playwright 与测试者在控制台核对 ----
;(window as unknown as { __m09: Record<string, unknown> }).__m09 = {
  conversation,
  runtime,
  skillStorage,
  loadRecords,
  toolCallsSeen,
  skillEnabled,
  saveActiveSession,
  customSend,
}

onMounted(async () => {
  await ensureSkillSeeded()
  if (conversation.conversations.value.length === 0) {
    // 首次打开且无会话时，建一个默认会话 A
    conversation.createConversation({ title: '会话 A' })
  } else if (!conversation.activeConversation.value) {
    // 刷新后 Kit 不自动恢复活动会话（会话列表会恢复，但 activeConversationId 为空）：
    // 应用层切到最近更新的会话，顺带把该会话的消息从存储里加载回来。
    const sorted = [...conversation.conversations.value].sort(
      (a, b) => (b.updatedAt ?? 0) - (a.updatedAt ?? 0),
    )
    await conversation.switchConversation(sorted[0].id)
    lastOp.value = `已恢复到最近会话 ${sorted[0].title ?? '新对话'}（${sorted[0].id.slice(0, 8)}）`
  }
  parseLoadRecords()
})

// ---- M-09 检查清单（测试者手动勾选）----
const checks = ref([
  {
    id: 'c1',
    label:
      '第 1 条：会话 A 里输入 @ 选择 release-helper，再输入「请按 release-helper 的要求，总结本次发布的验收情况」并发送。对话里只显示一条用户消息；模型调用 load_skills 与 read_skill_file，回复列出三项检查且含 M09-CHECK-01/02/03',
    done: false,
  },
  {
    id: 'c2',
    label:
      '第 2 条：点「显式保存当前会话」，刷新页面（或切走再切回）重开 A，历史完整保留；再 @release-helper 问「请重新加载 release-helper，然后基于最初的发布验收任务，再补充一条说明」，模型能引用原任务；「Skill 加载记录」里再次加载显示 already_loaded（不是全文）',
    done: false,
  },
  {
    id: 'c3',
    label:
      '第 3 条：新建会话 B，先发一条不带 @ 的通用问题（如「今天天气怎么样？」），回复不涉及 A 的内容；再在 B 里 @release-helper 发验收任务，加载记录显示 loaded（全文，不是 already_loaded），回复同样列出三项检查',
    done: false,
  },
  {
    id: 'c4',
    label:
      '第 4 条：把「release-helper 可用」关掉，新建会话 C，输入 @ 时建议里不再出现 release-helper；输入「@release-helper 请加载 release-helper 这个 Skill，并按它的要求总结本次发布的验收情况」发送，加载失败 skill_unavailable；切回 A、B，完整历史仍可看；再打开开关，新会话里加载恢复正常',
    done: false,
  },
])
</script>

<template>
  <div class="page">
    <header class="card">
      <h1>M-09 会话级 Skill 资源、恢复与隔离</h1>
      <p class="sub">TinyRobot <strong>1.0.2-rc.3</strong> 验收测试 · 测试人 SonyLeo · <strong>本地运行</strong></p>
      <p class="mock-note">
        本页用真实 Kit 会话 Skill 流程（skillPlugin scope:'session' + toolPlugin + useConversation +
        TrChat）：@ 选择由 Sender mention 实现，自定义 send 把选中的 Skill 名写进消息 metadata。
        模型 Qwen4 Max（{{ modelEndpointLabel }}）。无 Key 时模型调不通是预期行为，需在本地
        <code>.env.local</code> 设置 <code>VITE_DASHSCOPE_API_KEY</code>。
        本页只测 M-09：会话 A 显式选 Skill、保存重开与去重、会话 B 隔离、停用 Skill。
      </p>
      <p v-if="!hasModelKey" class="nokey">
        未配置模型 Key：本地运行请在项目根目录新建 <code>.env.local</code>，写入
        <code>VITE_DASHSCOPE_API_KEY=你的 DashScope Key</code>（永不提交），再重启 dev 服务器。
      </p>
      <p v-else class="status">模型 Key 已配置（{{ modelEndpointLabel }}）· 模型 qwen-max（Qwen4 Max）</p>
      <p class="nav"><router-link to="/">← 回 M-02</router-link></p>
    </header>

    <!-- Skill 控制 -->
    <section class="card">
      <h2>Skill 控制（release-helper）</h2>
      <label class="toggle-row">
        <input type="checkbox" v-model="skillEnabled" />
        <span>release-helper 可用</span>
      </label>
      <p class="hint">
        关掉即停用：getSkillCandidates / getSkillByName 两个回调一致过滤掉该 Skill（可恢复的停用），
        新加载返回 skill_unavailable；@ 建议里也不再出现它。已保存的历史不受影响。
      </p>
      <div class="row">
        <button class="btn" @click="resetSkill">重置 Skill</button>
      </div>
      <p class="status">{{ skillSeedNote }}</p>
      <p class="status">
        Skill 存储：IndexedDB 库 m09-test-skills；会话存储：localStorage 键 m09-test-conversations；
        去重：context；@ 加载方式：model（模型自己调 load_skills）
      </p>
    </section>

    <!-- 会话面板 -->
    <section class="card">
      <h2>会话（useConversation）</h2>
      <div class="row">
        <input
          v-model="newTitle"
          class="title-input"
          placeholder="新会话标题（可空）"
          aria-label="新会话标题"
        />
        <button class="btn" @click="createSession">新建会话</button>
        <button class="btn" @click="saveActiveSession">显式保存当前会话</button>
      </div>
      <p class="hint">
        切换会话前本页会先显式等 saveMessages 完成（autoSave 是 1000ms 节流，直接切换可能丢最后一次状态）。
        刷新页面后用 switchConversation 按需加载消息并重建引擎。
      </p>
      <p class="status">最近操作：{{ lastOp }}</p>
      <p v-if="conversation.conversations.value.length === 0" class="hint">暂无会话。</p>
      <div
        v-for="c in conversation.conversations.value"
        :key="c.id"
        class="session-row"
        :class="{ active: c.id === conversation.activeConversationId.value }"
      >
        <button class="session-name" @click="switchSession(c.id)">
          {{ c.title || '新对话' }}（{{ c.id.slice(0, 8) }}）
        </button>
        <button class="btn small" @click="renameSession(c.id)">改名</button>
        <button class="btn small danger" @click="deleteSession(c.id)">删除</button>
      </div>
    </section>

    <!-- 聊天 -->
    <section class="card">
      <h2>TrChat（Qwen4 Max · 真实模型）</h2>
      <p class="hint">
        输入 @ 可选择 release-helper（停用时建议里没有它）。发送后模型按任务读资源；
        工具调用卡片上能看到 load_skills / read_skill_file。Skill 目录 System 消息如出现在对话里，
        属于 Kit 行为，请在下方记录。
      </p>
      <div class="chat-wrap">
        <TrChat
          :runtime="runtime"
          :ui="{ sender: { extensions: [mentionExt], placeholder: '输入 @ 选择 release-helper，或直接提问…' } }"
        />
      </div>
    </section>

    <!-- Skill 加载记录 -->
    <section class="card">
      <h2>Skill 加载记录（load_skills 工具结果）</h2>
      <p class="hint">
        从活动会话的消息里解析 load_skills 的工具结果。loaded = 返回全文；already_loaded =
        正文已在历史里，未返回全文；failed = 加载失败（看错误码）。
      </p>
      <p class="status">已见过的工具调用：{{ toolCallsSeen.length ? toolCallsSeen.join('、') : '暂无' }}</p>
      <p v-if="loadRecords.length === 0" class="hint">暂无加载记录。</p>
      <div v-for="(r, i) in loadRecords" :key="i" class="record">
        <p class="status">
          {{ r.at }} · {{ r.skill }} · {{ r.status }}
          <span v-if="r.code">（{{ r.code }}）</span> · {{ r.fullText ? '返回全文' : '未返回全文' }}
        </p>
        <pre class="answers">{{ r.raw }}</pre>
      </div>
    </section>

    <!-- 检查清单 -->
    <section class="card">
      <h2>M-09 检查清单</h2>
      <label v-for="c in checks" :key="c.id" class="check-row">
        <input type="checkbox" v-model="c.done" />
        <span>{{ c.label }}</span>
      </label>
    </section>

    <footer class="foot">
      tinyrobot-102rc3-m02-test · @opentiny/tiny-robot@1.0.2-rc.3 +
      @opentiny/tiny-robot-kit@1.0.2-rc.3 · 会话级 Skill + 真实 Qwen4 Max · 本地运行
    </footer>
  </div>
</template>

<style scoped>
.page {
  max-width: 720px;
  margin: 0 auto;
  padding: 12px 12px 40px;
  font-family: -apple-system, 'Segoe UI', 'PingFang SC', 'Microsoft YaHei', sans-serif;
  color: #1f2937;
  background: #f6f7f9;
  min-height: 100dvh;
  text-align: left;
}
.card {
  background: #fff;
  border: 1px solid #e2e8f0;
  border-radius: 12px;
  padding: 14px;
  margin-bottom: 12px;
}
h1 {
  font-size: 19px;
  margin: 0 0 4px;
  text-align: center;
}
h2 {
  font-size: 16px;
  margin: 0 0 10px;
  text-align: center;
}
.sub {
  margin: 0 0 8px;
  color: #475569;
  font-size: 14px;
  text-align: center;
}
.mock-note {
  margin: 0;
  font-size: 13px;
  color: #92400e;
  background: #fef3c7;
  border: 1px solid #fcd34d;
  border-radius: 8px;
  padding: 8px 10px;
  text-align: left;
}
.nokey {
  margin: 8px 0 0;
  font-size: 13px;
  color: #991b1b;
  background: #fee2e2;
  border: 1px solid #fca5a5;
  border-radius: 8px;
  padding: 8px 10px;
  text-align: left;
}
.nav {
  margin: 10px 0 0;
  font-size: 14px;
  text-align: center;
}
.nav a {
  color: #2563eb;
}
.hint {
  font-size: 13px;
  color: #64748b;
  margin: 8px 0 0;
}
.status {
  font-size: 13px;
  color: #475569;
  margin: 8px 0 0;
}
.row {
  display: flex;
  align-items: center;
  gap: 10px;
  flex-wrap: wrap;
  margin-top: 10px;
}
.btn {
  min-height: 44px;
  padding: 0 16px;
  border-radius: 8px;
  border: 1px solid #cbd5e1;
  background: #fff;
  font-size: 15px;
  cursor: pointer;
}
.btn.small {
  min-height: 36px;
  padding: 0 10px;
  font-size: 13px;
}
.btn.danger {
  color: #dc2626;
  border-color: #fca5a5;
}
.btn:disabled {
  opacity: 0.45;
  cursor: not-allowed;
}
.toggle-row {
  display: flex;
  align-items: center;
  gap: 10px;
  min-height: 44px;
  font-size: 15px;
  cursor: pointer;
}
.toggle-row input {
  width: 20px;
  height: 20px;
  accent-color: #2563eb;
}
.check-row {
  display: flex;
  align-items: flex-start;
  gap: 10px;
  min-height: 44px;
  font-size: 14px;
  cursor: pointer;
  padding: 4px 0;
}
.check-row input {
  width: 20px;
  height: 20px;
  flex-shrink: 0;
  margin-top: 1px;
  accent-color: #2563eb;
}
.title-input {
  min-height: 44px;
  border: 1px solid #cbd5e1;
  border-radius: 8px;
  padding: 0 12px;
  font-size: 15px;
  flex: 1;
  min-width: 160px;
}
.session-row {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-top: 8px;
  border: 1px solid #e2e8f0;
  border-radius: 8px;
  padding: 6px 8px;
}
.session-row.active {
  border-color: #2563eb;
  background: #eff6ff;
}
.session-name {
  flex: 1;
  text-align: left;
  background: none;
  border: none;
  font-size: 14px;
  cursor: pointer;
  padding: 6px 4px;
  color: #1f2937;
}
.chat-wrap {
  border: 1px solid #cbd5e1;
  border-radius: 8px;
  margin-top: 10px;
  background: #fff;
  min-height: 420px;
}
.record {
  border: 1px solid #e2e8f0;
  border-radius: 8px;
  padding: 8px 10px;
  margin-top: 8px;
}
.answers {
  font-size: 12px;
  background: #f8fafc;
  border-radius: 6px;
  padding: 8px;
  overflow-x: auto;
  margin: 6px 0 0;
  text-align: left;
  white-space: pre-wrap;
  word-break: break-word;
}
.foot {
  font-size: 12px;
  color: #94a3b8;
  text-align: center;
  margin-top: 8px;
}
</style>
