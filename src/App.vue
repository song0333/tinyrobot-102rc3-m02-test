<script setup lang="ts">
import { ref, onMounted, onBeforeUnmount } from 'vue'
import * as monaco from 'monaco-editor'
import { TrChat, useChatRuntime } from '@opentiny/tiny-robot-chat'
import { SAMPLE_CODE } from './sample-code'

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

// 推荐服务
type RecState = 'idle' | 'loading' | 'ok' | 'error'
const recState = ref<RecState>('idle')
const recError = ref('')
const recs = ref<{ id: string; label: string; question: string }[]>([])
const failMode = ref(false)

async function fetchRecs() {
  recState.value = 'loading'
  recError.value = ''
  try {
    const r = await fetch(`/api/recommend${failMode.value ? '?fail=1' : ''}`)
    if (!r.ok) {
      let code = `HTTP ${r.status}`
      let msg = '推荐服务请求失败'
      try {
        const data = await r.json()
        if (data?.error?.code) code = data.error.code
        if (data?.error?.message) msg = data.error.message
      } catch {
        /* 忽略解析错误 */
      }
      throw new Error(`${code}：${msg}`)
    }
    const data = await r.json()
    recs.value = data.questions ?? []
    recState.value = 'ok'
  } catch (e) {
    recState.value = 'error'
    recError.value = e instanceof Error ? e.message : String(e)
  }
}

function onFailToggle() {
  // 切换后立即重拉，让测试者马上看到失败/恢复状态
  fetchRecs()
}

function onPickRec(q: string) {
  // 选中的问题填进输入框并保持完整（不自动发送、不清空），测试者点发送
  inputText.value = q
  assistantOpen.value = true
}

function onExplain() {
  const code = selection.value
  if (!code) return
  assistantOpen.value = true
  void runtime.actions.send({
    text: `请解释下面这段 TypeScript 代码：\n\`\`\`ts\n${code}\n\`\`\``,
  })
}

function onClearChat() {
  void runtime.actions.clearActiveConversation()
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
    }
  })
  fetchRecs()
})

onBeforeUnmount(() => {
  editor?.dispose()
  editor = null
})

// ---- M-02 检查清单（测试者手动勾选）----
const checks = ref([
  { id: 'c1', label: '选中代码 → 解释：助手回复引用了所选代码', done: false },
  { id: 'c2', label: '关闭助手后，编辑器仍可继续编辑（输入一个字符验证）', done: false },
  { id: 'c3', label: '推荐服务失败：出现可识别的失败状态，仍能手动输入', done: false },
  { id: 'c4', label: '推荐服务恢复：可再次选择推荐，选中的问题保持完整', done: false },
  { id: 'c5', label: '触屏：可拖动原生选区手柄调整选区，浮层控件和系统选区菜单可操作', done: false },
  { id: 'c6', label: '软键盘打开后仍能看见输入和发送按钮', done: false },
])
</script>

<template>
  <div class="page">
    <header class="card">
      <h1>M-02 QuickAssist Monaco · 推荐与触屏</h1>
      <p class="sub">TinyRobot <strong>1.0.2-rc.3</strong> 验收测试 · 测试人 SonyLeo</p>
      <p class="mock-note">
        助手模型为 <strong>[测试 Mock 模型]</strong>（canned 回复，非真实模型；无 API Key）。本页只测 M-02：
        选中代码解释、推荐失败/恢复、触屏选区与软键盘。
      </p>
    </header>

    <!-- 推荐服务 -->
    <section class="card">
      <h2>推荐问题（远程推荐服务）</h2>
      <label class="toggle-row">
        <input type="checkbox" v-model="failMode" @change="onFailToggle" />
        <span>模拟推荐服务失败</span>
      </label>
      <p class="hint">
        打开开关后，下一次拉取推荐会失败（/api/recommend?fail=1）；关掉开关恢复正常。切换后立即重拉。
      </p>
      <div class="row">
        <button class="btn" @click="fetchRecs" :disabled="recState === 'loading'">
          {{ recState === 'loading' ? '拉取中…' : '刷新推荐' }}
        </button>
        <span class="status" v-if="recState === 'ok'">已加载 {{ recs.length }} 条推荐</span>
        <span class="status" v-if="recState === 'loading'">拉取推荐中…</span>
      </div>
      <div v-if="recState === 'error'" class="error-box" role="alert">
        <strong>推荐服务失败（可识别状态）</strong>
        <div>{{ recError }}</div>
        <div class="hint">推荐不可用时仍可手动输入：点「打开助手」直接在输入框提问。</div>
      </div>
      <div v-if="recState === 'ok'" class="chips">
        <button
          v-for="r in recs"
          :key="r.id"
          class="chip"
          @click="onPickRec(r.question)"
        >
          {{ r.label }}
        </button>
      </div>
      <p class="hint" v-if="recState === 'ok'">
        点一条推荐会把完整问题填进助手输入框（不自动发送、不清空），再点发送即可。
      </p>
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
      <p class="hint">先在编辑器里选中一段代码（触屏：长按拖动原生选区手柄），再点「解释选中代码」。</p>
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
.error-box {
  margin-top: 10px;
  border: 1px solid #fca5a5;
  background: #fef2f2;
  color: #991b1b;
  border-radius: 8px;
  padding: 10px 12px;
  font-size: 14px;
}
.chips {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  margin-top: 10px;
}
.chip {
  min-height: 44px;
  padding: 8px 14px;
  border-radius: 999px;
  border: 1px solid #93c5fd;
  background: #eff6ff;
  color: #1d4ed8;
  font-size: 14px;
  cursor: pointer;
  text-align: left;
}
.editor {
  height: 340px;
  border: 1px solid #cbd5e1;
  border-radius: 8px;
  overflow: hidden;
  text-align: left;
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
@media (min-width: 640px) {
  .editor {
    height: 420px;
  }
}
</style>
