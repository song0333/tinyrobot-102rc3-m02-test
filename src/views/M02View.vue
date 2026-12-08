<script setup lang="ts">
import { ref, onMounted, onBeforeUnmount } from 'vue'
import * as monaco from 'monaco-editor'
import { TrChat, useChatRuntime } from '@opentiny/tiny-robot-chat'
import { createQuickAssist } from '@opentiny/tiny-robot/vanilla'
import '@opentiny/tiny-robot/vanilla/style.css'
import type {
  QuickAssistInstance,
  QuickAssistContext,
  Suggestion,
} from '@opentiny/tiny-robot/vanilla'
import { SAMPLE_CODE } from '../sample-code'

// Monaco workers 由 vite-plugin-monaco-editor 插件配置，无需手动设置 MonacoEnvironment

// ---- 助手 runtime：模型走 Mock 端点（无真实模型、无 Key）----
// 注意：runtime 内部用 new URL(apiUrl) 规范化地址，相对路径会抛错，
// 所以这里用 location.origin 拼成绝对地址（本地与 Vercel 部署都适用）。
const runtime = useChatRuntime({
  modelProviders: [
    {
      type: 'openai',
      apiUrl: `${window.location.origin}/api`,
      models: [{ id: 'mock-test-model', label: '测试 Mock 模型（非真实模型）' }],
    },
  ],
})

// ---- 状态 ----
const editorEl = ref<HTMLElement | null>(null)
let editor: monaco.editor.IStandaloneCodeEditor | null = null
const selection = ref('')
const selectionInfo = ref('未选中代码（在编辑器里拖动选中一段代码）')
const assistantOpen = ref(false)
const inputText = ref('')

// 推荐服务失败开关：控制下一次 QuickAssist 会话的 getSuggestions 是否走 ?fail=1
const failMode = ref(false)
// QuickAssist 最近事件 / 最近错误（onEvent 回报，供测试者核对可识别状态）
const qaEvent = ref('未开始')
const qaError = ref('无')

// ---- QuickAssist：真实组件（@opentiny/tiny-robot/vanilla）----
// 注意：Monaco 在 QuickAssist 内置排除列表里，原生划词不会触发；
// 编辑器集成必须走 activate() 主动激活（见下方 Monaco 集成）。
let quickAssist: QuickAssistInstance | null = null

// 远程推荐：QuickAssist 的 getSuggestions，从 /api/recommend 拉取 Suggestion[]
async function fetchRemoteSuggestions(
  _context: QuickAssistContext,
  signal: AbortSignal,
): Promise<Suggestion[]> {
  const r = await fetch(`/api/recommend${failMode.value ? '?fail=1' : ''}`, { signal })
  if (!r.ok) {
    let code = `HTTP ${r.status}`
    try {
      const data = await r.json()
      if (data?.error?.code) code = data.error.code
    } catch {
      /* 忽略解析错误 */
    }
    // 抛错 → QuickAssist 不调用 mergeSuggestions，触发 stage:'suggestions' 的 error 事件；
    // 本页只配了 getSuggestions（无静态推荐可回退），推荐区直接显示 messages.error。
    throw new Error(code)
  }
  const data = await r.json()
  const list: unknown[] = Array.isArray(data?.suggestions)
    ? data.suggestions
    : Array.isArray(data?.questions)
      ? data.questions
      : []
  // 只做最小映射；id/label/prompt 非空校验由 QuickAssist 自己做
  return list.map((s) => {
    const item = s as { id?: unknown; label?: unknown; prompt?: unknown; question?: unknown }
    return {
      id: String(item.id ?? ''),
      label: String(item.label ?? ''),
      prompt: String(item.prompt ?? item.question ?? ''),
    }
  })
}

// 默认 prompt 不含选中原文（suggestion?.prompt ?? query），
// 所以用 buildPrompt 把 context.text 以代码块拼进去；
// Mock 模型靠这个代码块识别所选代码并在回复里引用它。
function buildPrompt({
  query,
  context,
  suggestion,
}: {
  query: string
  context: QuickAssistContext
  suggestion?: Suggestion
}): string {
  const base = suggestion?.prompt ?? query
  const code = context.text
  if (!code) return base
  return `${base}\n\n选中代码：\n\`\`\`ts\n${code}\n\`\`\``
}

// ---- Monaco 选区快照（激活时冻结，供 getRect / verify / getNearbyText 用）----
interface CapturedSelection {
  text: string
  uri: string
  version: number
  startLineNumber: number
  startColumn: number
  endLineNumber: number
  endColumn: number
  nearbyText: string
}
let captured: CapturedSelection | null = null
let lastActivationKey = ''
let pointerDown = false
let isComposing = false

function captureSelection(): CapturedSelection | null {
  const model = editor?.getModel()
  const sel = editor?.getSelection()
  if (!editor || !model || !sel || sel.isEmpty()) return null
  const text = model.getValueInRange(sel)
  if (!text.trim()) return null
  // 前后各取 2 行作为 nearbyText，激活时冻结
  const startLine = Math.max(1, sel.startLineNumber - 2)
  const endLine = Math.min(model.getLineCount(), sel.endLineNumber + 2)
  const nearby = model.getValueInRange({
    startLineNumber: startLine,
    startColumn: 1,
    endLineNumber: endLine,
    endColumn: model.getLineMaxColumn(endLine),
  })
  return {
    text,
    uri: model.uri.toString(),
    version: model.getVersionId(),
    startLineNumber: sel.startLineNumber,
    startColumn: sel.startColumn,
    endLineNumber: sel.endLineNumber,
    endColumn: sel.endColumn,
    nearbyText: nearby,
  }
}

// 选区末端视口坐标：getScrolledVisiblePosition 返回编辑器内坐标，
// 加上容器 getBoundingClientRect() 换算成视口坐标；
// 选区末端滚出编辑器可视区、或编辑器本身滚出浏览器视口时返回 null（会话视为无效）。
function selectionRect(): DOMRectReadOnly | null {
  if (!editor || !captured || !editorEl.value) return null
  const pos = editor.getScrolledVisiblePosition({
    lineNumber: captured.endLineNumber,
    column: captured.endColumn,
  })
  if (!pos) return null
  const containerRect = editorEl.value.getBoundingClientRect()
  const left = containerRect.left + pos.left
  const top = containerRect.top + pos.top
  if (top < containerRect.top || top + pos.height > containerRect.bottom) return null
  if (top < 0 || top + pos.height > window.innerHeight) return null
  if (left < 0 || left > window.innerWidth) return null
  return new DOMRect(left, top, 2, pos.height)
}

// 一致性校验：模型实例、文档版本号、选区范围都必须与激活时一致
function verifySelection(): boolean {
  if (!editor || !captured) return false
  const model = editor.getModel()
  const sel = editor.getSelection()
  if (!model || !sel) return false
  return (
    model.uri.toString() === captured.uri &&
    model.getVersionId() === captured.version &&
    sel.startLineNumber === captured.startLineNumber &&
    sel.startColumn === captured.startColumn &&
    sel.endLineNumber === captured.endLineNumber &&
    sel.endColumn === captured.endColumn
  )
}

// 用当前选区主动激活 QuickAssist。
// open:'trigger' 先展示入口（桌面拖选路径）；open:'popover' 直接打开输入浮层（触屏按钮路径）。
// 相同选区去重：uri + version + range + open，避免无关按键反复弹出；
// 按钮显式点击会绕过去重（见 onExplain）。
function tryActivateFromSelection(open: 'trigger' | 'popover', force = false) {
  if (!quickAssist) return
  const cap = captureSelection()
  if (!cap) return
  const key = `${cap.uri}@${cap.version}:${cap.startLineNumber}:${cap.startColumn}-${cap.endLineNumber}:${cap.endColumn}|${open}`
  if (!force && key === lastActivationKey) return
  lastActivationKey = key
  captured = cap
  quickAssist.activate({
    source: 'editor',
    text: cap.text,
    anchorElement: editorEl.value,
    getRect: selectionRect,
    verify: verifySelection,
    getNearbyText: () => cap.nearbyText,
    onInvalidate: (notify) => {
      if (!editor) return () => {}
      const d1 = editor.onDidChangeCursorSelection(() => notify())
      const d2 = editor.onDidChangeModelContent(() => notify())
      const d3 = editor.onDidScrollChange(() => notify())
      const d4 = editor.onDidLayoutChange(() => notify())
      return () => {
        d1.dispose()
        d2.dispose()
        d3.dispose()
        d4.dispose()
      }
    },
    meta: { language: 'typescript', fileName: 'debounce.ts' },
    open,
  })
}

// 触屏路径：移动端长按不触发 QuickAssist 原生划词链路，
// 由按钮主动调用 activate() 直接打开输入浮层（不受原生划词链路限制）。
function onExplain() {
  if (!selection.value) return
  tryActivateFromSelection('popover', true)
}

function onClearChat() {
  void runtime.actions.clearActiveConversation()
}

function onPointerDown() {
  pointerDown = true
}
function onPointerUp() {
  if (!pointerDown) return
  pointerDown = false
  // pointerup 后用 rAF 读最终选区（拖选门控：pointerdown 期间不激活）
  requestAnimationFrame(() => {
    if (!isComposing) tryActivateFromSelection('trigger')
  })
}
function onKeyUp() {
  if (pointerDown || isComposing) return
  // 键盘选词（Shift+方向键）：非输入法组合态的 keyup 后激活
  requestAnimationFrame(() => tryActivateFromSelection('trigger'))
}

onMounted(() => {
  if (!editorEl.value) return
  editor = monaco.editor.create(editorEl.value, {
    value: SAMPLE_CODE,
    language: 'typescript',
    theme: 'vs',
    automaticLayout: true,
    minimap: { enabled: false },
    fontSize: 14,
    lineNumbers: 'on',
    scrollBeyondLastLine: false,
    wordWrap: 'on',
    tabSize: 2,
  })
  // 测试 hook：供 Playwright 与测试者在控制台验证选区/编辑能力
  ;(window as unknown as { __m02editor: monaco.editor.IStandaloneCodeEditor }).__m02editor = editor

  // ---- 创建 QuickAssist 实例（真实组件）----
  quickAssist = createQuickAssist({
    adapter: {
      // QuickAssist 只负责触发入口、输入浮层、推荐与上下文采集，
      // 不负责展示回答；提交后由适配器打开应用已有的对话面板并发送。
      submit: (request) => {
        assistantOpen.value = true
        void runtime.actions.send({ text: request.prompt })
      },
    },
    // 只配 getSuggestions，不配静态 suggestions：
    // 失败时无静态可回退，推荐区直接显示 messages.error，
    // 并触发 stage:'suggestions' 的 error 事件 —— 这正是 M-02 要测的失败态。
    getSuggestions: fetchRemoteSuggestions,
    maxSuggestions: 4,
    messages: {
      loading: '正在加载推荐…',
      empty: '暂无推荐问题，可直接输入',
      error: '推荐加载失败',
    },
    buildPrompt,
    trigger: { label: '智能帮助' },
    input: { placeholder: '告诉 AI 你想做什么', autoFill: false },
    selection: {
      // 代码选区常含符号，放宽主动激活的文本规则（仅要求非空）
      validateActivation: (view) => view.text.trim().length > 0,
    },
    onEvent: (event) => {
      qaEvent.value = event.type
      if (event.type === 'error') {
        qaError.value = `${event.stage}：${event.error?.message ?? ''}`
      }
      // 会话关闭后清掉去重键，下一次相同选区的手势可重新激活
      if (event.type === 'close') {
        lastActivationKey = ''
      }
    },
  })

  editor.onDidChangeCursorSelection((e) => {
    const model = editor?.getModel()
    if (!model) return
    const text = model.getValueInRange(e.selection)
    selection.value = text
    if (text) {
      const lines = e.selection.endLineNumber - e.selection.startLineNumber + 1
      selectionInfo.value = `已选 ${lines} 行，共 ${text.length} 字符`
    } else {
      selectionInfo.value = '未选中代码（在编辑器里拖动选中一段代码）'
      // 选区清空时关闭当前 QuickAssist 会话
      quickAssist?.close()
    }
  })

  editorEl.value.addEventListener('pointerdown', onPointerDown)
  window.addEventListener('pointerup', onPointerUp)
  editorEl.value.addEventListener('keyup', onKeyUp)
  editorEl.value.addEventListener('compositionstart', () => {
    isComposing = true
  })
  editorEl.value.addEventListener('compositionend', () => {
    isComposing = false
  })
})

onBeforeUnmount(() => {
  editorEl.value?.removeEventListener('pointerdown', onPointerDown)
  window.removeEventListener('pointerup', onPointerUp)
  editorEl.value?.removeEventListener('keyup', onKeyUp)
  quickAssist?.destroy()
  quickAssist = null
  editor?.dispose()
  editor = null
})

// ---- M-02 检查清单（测试者手动勾选）----
const checks = ref([
  { id: 'c1', label: '选中代码 → 出现「智能帮助」入口 → 点入口打开输入浮层（或点「解释选中代码」直接打开）', done: false },
  { id: 'c2', label: '输入浮层里出现远程推荐（4 条），点一条推荐直接提交，助手回复引用了所选代码', done: false },
  { id: 'c3', label: '关闭助手后，编辑器仍可继续编辑（输入一个字符验证）', done: false },
  { id: 'c4', label: '推荐服务失败：打开失败开关后重新激活，推荐区显示「推荐加载失败」，状态栏出现 stage:suggestions 错误；手动输入仍可提交', done: false },
  { id: 'c5', label: '推荐服务恢复：关掉开关后重新激活，推荐重新出现，可再次点击提交', done: false },
  { id: 'c6', label: '触屏：拖动原生选区手柄调整选区，点「解释选中代码」打开浮层；浮层控件和系统选区菜单可操作', done: false },
  { id: 'c7', label: '软键盘打开后仍能看见输入和发送按钮', done: false },
])
</script>

<template>
  <div class="page">
    <header class="card">
      <h1>M-02 QuickAssist Monaco · 推荐与触屏</h1>
      <p class="sub">TinyRobot <strong>1.0.2-rc.3</strong> 验收测试 · 测试人 SonyLeo</p>
      <p class="mock-note">
        本页用真实 <strong>QuickAssist</strong> 组件（@opentiny/tiny-robot/vanilla 的 createQuickAssist）：
        Monaco 选区经 activate() 主动激活，推荐走 QuickAssist 的 getSuggestions（远程 /api/recommend），
        提交经 adapter 转给助手面板。助手模型为 <strong>[测试 Mock 模型]</strong>（canned 回复，非真实模型；无 API Key）。
        本页只测 M-02：选中代码解释、推荐失败/恢复、触屏选区与软键盘。
      </p>
    </header>

    <!-- QuickAssist 远程推荐 -->
    <section class="card">
      <h2>QuickAssist 远程推荐（/api/recommend）</h2>
      <p class="hint">
        推荐由 QuickAssist 的 getSuggestions 拉取，显示在输入浮层里（点一条推荐直接提交，不用再点发送）。
        只配了 getSuggestions、没配静态推荐，所以服务失败时推荐区直接显示「推荐加载失败」。
      </p>
      <label class="toggle-row">
        <input type="checkbox" v-model="failMode" />
        <span>模拟推荐服务失败</span>
      </label>
      <p class="hint">
        打开开关后，下一次激活 QuickAssist（重新选中代码，或点「解释选中代码」）时远程推荐会失败
        （/api/recommend?fail=1，错误码 RECOMMEND_SERVICE_UNAVAILABLE）；关掉开关恢复正常。
      </p>
      <p class="status">QuickAssist 最近事件：{{ qaEvent }}</p>
      <p class="status">QuickAssist 最近错误：{{ qaError }}</p>
    </section>

    <!-- Monaco 编辑器 -->
    <section class="card">
      <h2>Monaco 编辑器（示例代码）</h2>
      <div ref="editorEl" class="editor"></div>
      <p class="status">{{ selectionInfo }}</p>
      <div class="row">
        <button class="btn primary" @click="onExplain" :disabled="!selection">
          解释选中代码
        </button>
        <button class="btn" @click="assistantOpen = true">打开助手</button>
      </div>
      <p class="hint">在编辑器里选中一段代码，桌面端拖选后出现「智能帮助」入口，点入口打开输入浮层；触屏直接点「解释选中代码」打开浮层（移动端长按不触发 QuickAssist 原生划词链路）。Monaco 在 QuickAssist 内置排除列表里，原生划词不触发，本页经 activate() 主动激活。</p>
    </section>

    <!-- 检查清单 -->
    <section class="card">
      <h2>M-02 检查清单</h2>
      <label v-for="c in checks" :key="c.id" class="check-row">
        <input type="checkbox" v-model="c.done" />
        <span>{{ c.label }}</span>
      </label>
    </section>

    <footer class="foot">
      tinyrobot-102rc3-m02-test · @opentiny/tiny-robot@1.0.2-rc.3 ·
      @opentiny/tiny-robot-chat@1.0.2-rc.3 · monaco-editor · Mock 模型与 Mock 推荐服务，无真实 Key
    </footer>
  </div>

  <!-- 助手浮层：fixed + 100dvh，软键盘打开时输入框仍可见 -->
  <div v-show="assistantOpen" class="assistant-overlay">
    <div class="assistant-bar">
      <span class="assistant-title">助手 <em>[测试 Mock 模型]</em></span>
      <button class="btn small" @click="onClearChat">清空对话</button>
      <button class="btn small" @click="assistantOpen = false">关闭助手</button>
    </div>
    <div class="assistant-body">
      <TrChat :runtime="runtime" v-model:input-value="inputText" />
    </div>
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
.row .status {
  margin: 0;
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
.btn.primary {
  background: #2563eb;
  border-color: #2563eb;
  color: #fff;
}
.btn.small {
  min-height: 36px;
  padding: 0 12px;
  font-size: 14px;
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
.foot {
  font-size: 12px;
  color: #94a3b8;
  text-align: center;
  margin-top: 8px;
}
.assistant-overlay {
  position: fixed;
  inset: 0;
  height: 100dvh;
  z-index: 100;
  background: #fff;
  display: flex;
  flex-direction: column;
  text-align: left;
}
.assistant-bar {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 10px 12px;
  border-bottom: 1px solid #e2e8f0;
  flex-shrink: 0;
}
.assistant-title {
  font-size: 15px;
  font-weight: 600;
  flex: 1;
}
.assistant-title em {
  font-style: normal;
  font-size: 12px;
  color: #92400e;
  background: #fef3c7;
  border-radius: 4px;
  padding: 1px 5px;
}
.assistant-body {
  flex: 1;
  min-height: 0;
  display: flex;
  flex-direction: column;
}
.assistant-body > * {
  flex: 1;
  min-height: 0;
}
.editor {
  height: 340px;
  border: 1px solid #cbd5e1;
  border-radius: 8px;
  overflow: hidden;
  text-align: left;
}
@media (min-width: 640px) {
  .editor {
    height: 420px;
  }
}
</style>
