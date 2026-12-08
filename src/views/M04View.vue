<script setup lang="ts">
import { ref } from 'vue'
import { TrBubbleList } from '@opentiny/tiny-robot'
import type {
  BubbleMessage,
  AskUserContent,
  AskUserState,
  BubbleEvent,
} from '@opentiny/tiny-robot'

// ---- M-04 AskUser：真实组件（TrBubbleList 内置 AskUser 渲染器）----
// 文档：https://opentiny.github.io/tiny-robot/rc/components/bubble.html#askuser
// 独立使用 Bubble 时可直接传入 AskUserContent，不用 Kit、不用模型。
// 表单状态由应用维护：监听 state-change 写回 message.state.askUser；
// AskUser 每次交互先发 state:update（key:'askUser'），再发对应的 ask-user:* 事件。

// ---- 固定题库（按文档 AskUser 协议示例「生产发布确认」）----
// Q1 单选 + allowCustom，Q2 多选 + allowCustom，Q3 文本；共 3 个步骤，
// 覆盖 M-04 的四项：文本、单选、多选、步骤间切换。
const ASK_USER_ID = 'm04-release-confirm'
const askUserContent: AskUserContent = {
  type: 'ask_user',
  id: ASK_USER_ID,
  heading: '生产发布确认',
  questions: [
    {
      id: 'environment',
      summary: '发布环境',
      question: '本次变更发布到哪个环境？',
      options: [
        { label: '预发布环境', description: '先完成验证' },
        { label: '生产环境', description: '直接面向线上用户' },
      ],
      multiSelect: false,
      allowCustom: true,
    },
    {
      id: 'services',
      summary: '涉及服务',
      question: '本次发布涉及哪些服务？',
      options: [{ label: '订单服务' }, { label: '库存服务' }, { label: '会员服务' }],
      multiSelect: true,
      allowCustom: true,
    },
    {
      id: 'summary',
      summary: '变更说明',
      question: '请简要说明本次变更内容。',
    },
  ],
}

function freshAskUserState(): AskUserState {
  return { status: 'active', currentStep: 0, answers: {}, completedStepIds: [] }
}

function freshMessages(): BubbleMessage[] {
  return [
    {
      id: 'm04-askuser-1',
      role: 'assistant',
      content: [askUserContent],
      state: { askUser: freshAskUserState() },
    },
  ]
}

const messages = ref<BubbleMessage[]>(freshMessages())

// ---- Host 控制与状态 ----
const failMode = ref(false) // 首次提交模拟失败（M-04 第三项）
const firstFailureConsumed = ref(false)
const lastEvent = ref('未开始')
const lastError = ref('无')
const eventLog = ref<string[]>([])

// 提交结果：每次成功提交恰好一条；重试成功后仍只有一条（不重复）
interface SubmitResult {
  id: number
  answers: Record<string, unknown>
  at: string
}
const results = ref<SubmitResult[]>([])
const resultRecordedFor = ref('')

function fmtAnswer(v: unknown): string {
  if (v == null) return '（未填/已跳过）'
  if (Array.isArray(v)) return v.length ? v.join('、') : '（未选）'
  return String(v)
}

// ---- 状态契约：state-change 写回 message.state.askUser ----
function onStateChange(payload: {
  key: string
  value: unknown
  messageIndex: number
  contentIndex: number
}) {
  if (payload.key !== 'askUser') return
  const msg = messages.value[payload.messageIndex]
  if (!msg) return
  if (!msg.state) msg.state = {}
  msg.state.askUser = payload.value as AskUserState
}

// ---- ask-user:* 事件：host 在这里校验答案、模拟失败、记录结果 ----
function onBubbleEvent(payload: BubbleEvent & { messageIndex: number; contentIndex: number }) {
  const name = payload.name
  lastEvent.value = name
  eventLog.value.push(`${new Date().toLocaleTimeString()}  ${name}`)
  if (name === 'ask-user:submit') handleSubmit(payload)
}

function handleSubmit(payload: { messageIndex: number; payload?: unknown }) {
  const data = (payload.payload ?? {}) as { answers?: Record<string, unknown> }
  const answers: Record<string, unknown> = data.answers ?? {}
  const msg = messages.value[payload.messageIndex]
  if (!msg) return
  if (!msg.state) msg.state = {}
  const cur = (msg.state.askUser as AskUserState | undefined) ?? freshAskUserState()

  // 1) Host 校验（M-04 第二项）：「变更说明」必填。
  // AskUser 协议本身没有必填项（所有问题都可跳过），所以校验由 host 做；
  // 不通过就把表单置为 error（锁定输入与步骤导航，显示错误与「重试」入口）。
  const summary = answers['summary']
  if (typeof summary !== 'string' || !summary.trim()) {
    msg.state.askUser = {
      ...cur,
      answers: { ...answers },
      status: 'error',
      error: '请填写变更说明',
      retryable: true,
    }
    lastError.value = '请填写变更说明'
    return
  }

  // 2) 首次提交模拟失败（M-04 第三项）：开关开着且还没消耗过，则本次失败。
  if (failMode.value && !firstFailureConsumed.value) {
    firstFailureConsumed.value = true
    msg.state.askUser = {
      ...cur,
      answers: { ...answers },
      status: 'error',
      error: '提交失败：模拟服务异常（可重试）',
      retryable: true,
    }
    lastError.value = '提交失败：模拟服务异常（可重试）'
    return
  }

  // 3) 成功：恰好记录一条结果（重试成功后不重复），并追加一条确认消息。
  if (resultRecordedFor.value === ASK_USER_ID) return
  resultRecordedFor.value = ASK_USER_ID
  const entry: SubmitResult = {
    id: results.value.length + 1,
    answers: { ...answers },
    at: new Date().toLocaleTimeString(),
  }
  results.value.push(entry)
  messages.value.push({
    id: `m04-confirm-${entry.id}`,
    role: 'assistant',
    content: `已收到你的回答：环境=${fmtAnswer(answers['environment'])}，服务=${fmtAnswer(answers['services'])}，说明=${fmtAnswer(answers['summary'])}。`,
  })
}

function onReset() {
  messages.value = freshMessages()
  results.value = []
  resultRecordedFor.value = ''
  firstFailureConsumed.value = false
  lastEvent.value = '未开始'
  lastError.value = '无'
  eventLog.value = []
}

// 测试 hook：供 Playwright 与测试者在控制台核对消息与状态
;(window as unknown as { __m04: { messages: typeof messages; results: typeof results } }).__m04 = {
  messages,
  results,
}

// ---- M-04 检查清单（测试者手动勾选）----
const checks = ref([
  { id: 'c1', label: '键盘填写：只用 Tab / 方向键 / 空格 / 回车，依次填单选、多选、文本三个步骤，焦点可见、顺序可预测，能完成选择与提交', done: false },
  { id: 'c2', label: '校验：变更说明留空点提交，出现「请填写变更说明」，表单锁定；填好后重新提交，成功且只有一条提交结果', done: false },
  { id: 'c3', label: '重试：打开「首次提交模拟失败」，填好三题提交 → 出现模拟失败，原始答案仍在；点「重试」后重新提交 → 成功，且最终只有一条提交结果', done: false },
])
</script>

<template>
  <div class="page">
    <header class="card">
      <h1>M-04 AskUser 键盘与重试</h1>
      <p class="sub">TinyRobot <strong>1.0.2-rc.3</strong> 验收测试 · 测试人 SonyLeo</p>
      <p class="mock-note">
        本页用真实 <strong>AskUser</strong> 渲染器（TrBubbleList 内置，消息 content 直接传
        AskUserContent）：表单状态由本页按文档契约维护（监听 state-change 写回
        message.state.askUser），提交由 host 校验与模拟失败。无模型、无 API Key。
        本页只测 M-04：键盘填写、校验、首次提交失败与重试。
      </p>
      <p class="nav"><router-link to="/">← 回 M-02</router-link></p>
    </header>

    <!-- Host 控制 -->
    <section class="card">
      <h2>Host 控制（提交处理与模拟失败）</h2>
      <label class="toggle-row">
        <input type="checkbox" v-model="failMode" />
        <span>首次提交模拟失败</span>
      </label>
      <p class="hint">
        打开后，下一次通过校验的提交会失败（错误「提交失败：模拟服务异常（可重试）」，表单锁定，点「重试」恢复；
        再提交即成功）。关掉则通过校验的提交直接成功。每次重置后首次失败重新生效。
      </p>
      <div class="row">
        <button class="btn" @click="onReset">重置表单</button>
      </div>
      <p class="hint">重置恢复一个全新表单（答案清空、状态回到 active），清空提交结果与事件记录，首次失败重新生效。</p>
      <p class="status">最近事件：{{ lastEvent }}</p>
      <p class="status">最近错误：{{ lastError }}</p>
      <p class="status">提交结果条数：{{ results.length }}</p>
    </section>

    <!-- AskUser 表单 -->
    <section class="card">
      <h2>AskUser 表单（生产发布确认）</h2>
      <p class="hint">
        三个步骤：发布环境（单选，可自定义）→ 涉及服务（多选，可自定义）→ 变更说明（文本）。
        步骤条可点击切换；「跳过」会提前提交（未答题记为已跳过）。
      </p>
      <div class="bubble-wrap">
        <TrBubbleList :messages="messages" @state-change="onStateChange" @bubble-event="onBubbleEvent" />
      </div>
    </section>

    <!-- 提交结果 -->
    <section class="card">
      <h2>提交结果（成功提交恰好一条）</h2>
      <p v-if="results.length === 0" class="hint">暂无成功提交。</p>
      <div v-for="r in results" :key="r.id" class="result">
        <p class="status">第 {{ r.id }} 条 · {{ r.at }}</p>
        <pre class="answers">{{ JSON.stringify(r.answers, null, 2) }}</pre>
      </div>
    </section>

    <!-- 检查清单 -->
    <section class="card">
      <h2>M-04 检查清单</h2>
      <label v-for="c in checks" :key="c.id" class="check-row">
        <input type="checkbox" v-model="c.done" />
        <span>{{ c.label }}</span>
      </label>
    </section>

    <!-- 事件记录 -->
    <section class="card">
      <h2>事件记录（ask-user:*）</h2>
      <p v-if="eventLog.length === 0" class="hint">暂无事件。</p>
      <p v-for="(e, i) in eventLog" :key="i" class="status">{{ e }}</p>
    </section>

    <footer class="foot">
      tinyrobot-102rc3-m02-test · @opentiny/tiny-robot@1.0.2-rc.3 ·
      AskUser 渲染器 + host 校验/模拟失败，无真实模型与 Key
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
  accent-color: #dc2626;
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
.bubble-wrap {
  border: 1px solid #cbd5e1;
  border-radius: 8px;
  padding: 8px;
  margin-top: 10px;
  background: #fff;
}
.result {
  border: 1px solid #e2e8f0;
  border-radius: 8px;
  padding: 8px 10px;
  margin-top: 8px;
}
.answers {
  font-size: 13px;
  background: #f8fafc;
  border-radius: 6px;
  padding: 8px;
  overflow-x: auto;
  margin: 6px 0 0;
  text-align: left;
}
.foot {
  font-size: 12px;
  color: #94a3b8;
  text-align: center;
  margin-top: 8px;
}
</style>
