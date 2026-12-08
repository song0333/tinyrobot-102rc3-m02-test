<script setup lang="ts">
import { ref } from 'vue'
import { TrSkillExtensionDetail } from '@opentiny/tiny-robot'
import type { SkillDefinition, SkillFileAction } from '@opentiny/tiny-robot'

// ---- M-11 Skill 未保存切换与编辑模式：真实组件（TrSkillExtensionDetail）----
// 文档：https://docs.opentiny.design/tiny-robot-ai/setting/skills-config.html
// 组件只负责展示与交互（文件树、Markdown 可视化/源码切换、未保存切换确认框、
// 二进制预览/下载、删除确认框）；保存与文件操作由 host 维护定义：
//  - 用户点「保存」→ 组件发 save（整个更新后的 SkillDefinition），host 存下来；
//  - 文件树操作（新建/重命名/删除）→ 组件发 file-action，host 应用到定义上再传回。
// 无模型、无 API Key、无后端；定义只保存在本页内存里。

// ---- 测试 Skill 夹具 ----
// SKILL.md 正文 = instructions；另有 1 个 Markdown、1 个纯文本、1 个二进制资源。
const LOGO_PNG_BASE64 =
  'iVBORw0KGgoAAAANSUhEUgAAACAAAAAgCAIAAAD8GO2jAAAAKklEQVR4nGNQTX5NU8QwasGoBaMWjFowasGoBaMWjFowasGoBaMWDBULAMMtzEwilX6gAAAAAElFTkSuQmCC'

function pngBytes(): Uint8Array {
  const bin = atob(LOGO_PNG_BASE64)
  const out = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i)
  return out
}

const GUIDE_MD = `# 使用指南

本指南说明如何完成测试任务。

## 准备工作

- 确认 Skill 已导入。
- 打开编辑器。

## 操作步骤

1. 打开 Markdown 文件。
2. 切换可视化与源码模式。
3. 保存修改。

相关链接：[TinyRobot 文档](https://opentiny.github.io/tiny-robot/)。
`

const NOTES_TXT = `备注：
- 这是纯文本资源，以纯文本方式编辑。
- 第二行备注内容。
- 第三行备注内容。
`

const SKILL_INSTRUCTIONS = `# M-11 测试 Skill

这是一个用于验收测试的 Skill，包含 Markdown、纯文本与二进制资源。

## 任务步骤

1. 阅读 references/guide.md 中的指南。
2. 按指南完成任务。
3. 参考 notes.txt 中的备注。

更多信息见 [TinyRobot 文档](https://opentiny.github.io/tiny-robot/)。
`

function freshSkill(): SkillDefinition {
  const logo = pngBytes()
  return {
    name: 'm11-test-skill',
    description: 'M-11 测试 Skill：Markdown、纯文本与二进制资源',
    instructions: SKILL_INSTRUCTIONS,
    resources: [
      {
        path: 'references/guide.md',
        kind: 'text',
        resourceId: 'guide-md',
        mimeType: 'text/markdown',
        text: GUIDE_MD,
      },
      {
        path: 'notes.txt',
        kind: 'text',
        resourceId: 'notes-txt',
        mimeType: 'text/plain',
        text: NOTES_TXT,
      },
      {
        path: 'assets/logo.png',
        kind: 'binary',
        resourceId: 'logo-png',
        mimeType: 'image/png',
        binary: logo,
        size: logo.byteLength,
      },
    ],
  }
}

const skill = ref<SkillDefinition>(freshSkill())
const updatedAt = ref(new Date().toISOString())

// ---- Host 状态与日志 ----
interface LogEntry {
  at: string
  text: string
}
const saveLog = ref<LogEntry[]>([])
const fileActionLog = ref<LogEntry[]>([])
const lastEvent = ref('未开始')
const lastInfo = ref('无')

function now(): string {
  return new Date().toLocaleTimeString()
}

// ---- save：组件把整个更新后的定义发出来，host 存下来 ----
function onSave(definition: SkillDefinition) {
  skill.value = definition
  updatedAt.value = new Date().toISOString()
  saveLog.value.push({ at: now(), text: `保存成功：${definition.name}（${(definition.resources ?? []).length} 个资源）` })
  lastEvent.value = 'save'
  lastInfo.value = `已保存 ${definition.name}`
}

// ---- file-action：host 把操作应用到定义上（生成新对象引用，组件才会认），再传回 ----
function onFileAction(action: SkillFileAction) {
  const label = `${action.type} ${action.path}${action.nextPath ? ' → ' + action.nextPath : ''}`
  fileActionLog.value.push({ at: now(), text: label })
  lastEvent.value = `file-action:${action.type}`
  const applied = applyFileAction(skill.value, action)
  if (applied) {
    skill.value = applied
    updatedAt.value = new Date().toISOString()
    lastInfo.value = `已应用：${label}`
  } else {
    lastInfo.value = `未应用（目标不存在或重复）：${label}`
  }
}

function mimeFor(path: string): string {
  if (path.endsWith('.md')) return 'text/markdown'
  if (path.endsWith('.json')) return 'application/json'
  if (path.endsWith('.xml')) return 'text/xml'
  if (path.endsWith('.yaml') || path.endsWith('.yml')) return 'text/yaml'
  if (path.endsWith('.js')) return 'text/javascript'
  return 'text/plain'
}

function applyFileAction(def: SkillDefinition, action: SkillFileAction): SkillDefinition | null {
  const resources = [...(def.resources ?? [])]
  const directories = [...(def.directories ?? [])]
  switch (action.type) {
    case 'delete-file': {
      const idx = resources.findIndex((r) => r.path === action.path)
      if (idx === -1) return null
      resources.splice(idx, 1)
      break
    }
    case 'delete-folder': {
      const prefix = action.path.endsWith('/') ? action.path : action.path + '/'
      const kept = resources.filter((r) => r.path !== action.path && !r.path.startsWith(prefix))
      if (kept.length === resources.length && !directories.includes(action.path)) return null
      resources.splice(0, resources.length, ...kept)
      const di = directories.indexOf(action.path)
      if (di !== -1) directories.splice(di, 1)
      break
    }
    case 'rename': {
      if (!action.nextPath) return null
      const idx = resources.findIndex((r) => r.path === action.path)
      if (idx === -1) return null
      resources[idx] = { ...resources[idx], path: action.nextPath } as (typeof resources)[number]
      break
    }
    case 'create-file': {
      if (resources.some((r) => r.path === action.path)) return null
      resources.push({
        path: action.path,
        kind: 'text',
        resourceId: 'res-' + action.path.replace(/[^a-z0-9]+/gi, '-').replace(/^-|-$/g, ''),
        mimeType: mimeFor(action.path),
        text: '',
      })
      break
    }
    case 'create-folder': {
      if (!directories.includes(action.path)) directories.push(action.path)
      break
    }
    default:
      return null
  }
  return { ...def, resources, directories }
}

function onReset() {
  skill.value = freshSkill()
  updatedAt.value = new Date().toISOString()
  saveLog.value = []
  fileActionLog.value = []
  lastEvent.value = '未开始'
  lastInfo.value = '无'
}

// 测试 hook：供 Playwright 与测试者在控制台核对定义与日志
;(window as unknown as { __m11: { skill: typeof skill; saveLog: typeof saveLog; fileActionLog: typeof fileActionLog } }).__m11 = {
  skill,
  saveLog,
  fileActionLog,
}

// ---- M-11 检查清单（测试者手动勾选）----
const checks = ref([
  { id: 'c1', label: 'Markdown 编辑：打开 references/guide.md，点「编辑」，在「可视化编辑」与「源码编辑」之间切换；标题、列表、链接始终可辨认，改动在两种模式下都保留且可继续编辑', done: false },
  { id: 'c2', label: '未保存切换：改 guide.md 不保存，点 notes.txt → 弹「未保存的修改」框；依次验「取消」（留草稿）、「放弃修改」（恢复成保存过的值）、「保存并切换」（保存后切换，回来能看到最新改动）', done: false },
  { id: 'c3', label: '二进制与删除取消：打开 assets/logo.png，「编辑」按钮不可点，有图片预览与下载，无可编辑文本框；「…」菜单点「删除文件」，确认框点「取消」，logo.png 仍在文件树里', done: false },
])
</script>

<template>
  <div class="page">
    <header class="card">
      <h1>M-11 Skill 未保存切换和编辑模式</h1>
      <p class="sub">TinyRobot <strong>1.0.2-rc.3</strong> 验收测试 · 测试人 SonyLeo</p>
      <p class="mock-note">
        本页用真实 <strong>SkillExtensionDetail</strong> 组件（TrSkillExtensionDetail）：文件树、
        Markdown 可视化/源码切换、未保存切换确认框、二进制预览/下载、删除确认框都由组件提供；
        保存与文件操作由本页 host 维护（save 存定义，file-action 应用后传回）。无模型、无 API Key、无后端。
        测试 Skill：<strong>m11-test-skill</strong>（SKILL.md 入口 + guide.md + notes.txt + logo.png）。
      </p>
      <p class="nav"><router-link to="/">← 回 M-02</router-link> · <router-link to="/m04">← M-04</router-link></p>
    </header>

    <!-- Host 控制 -->
    <section class="card">
      <h2>Host 控制（保存与文件操作记录）</h2>
      <div class="row">
        <button class="btn" @click="onReset">重置 Skill</button>
      </div>
      <p class="hint">重置恢复初始测试 Skill（guide.md / notes.txt / logo.png 内容还原、无未保存修改），清空保存与文件操作记录。</p>
      <p class="status">最近事件：{{ lastEvent }}</p>
      <p class="status">最近信息：{{ lastInfo }}</p>
      <p class="status">保存次数：{{ saveLog.length }} · 文件操作次数：{{ fileActionLog.length }}</p>
    </section>

    <!-- Skill 详情 -->
    <section class="card">
      <h2>Skill 详情（m11-test-skill，编辑模式）</h2>
      <p class="hint">
        左侧文件树：点文件打开查看；点「编辑」进入编辑态。Markdown 文件编辑时出现「可视化编辑 / 源码编辑」切换。
        改动后右上角显示「未保存」，点「保存」或按 Ctrl+S / ⌘S 保存。切文件时有未保存修改会弹「未保存的修改」确认框。
      </p>
      <div class="skill-wrap">
        <TrSkillExtensionDetail
          :definition="skill"
          :updated-at="updatedAt"
          mode="edit"
          @save="onSave"
          @file-action="onFileAction"
        />
      </div>
    </section>

    <!-- 保存记录 -->
    <section class="card">
      <h2>保存记录</h2>
      <p v-if="saveLog.length === 0" class="hint">暂无保存。</p>
      <p v-for="(e, i) in saveLog" :key="i" class="status">{{ e.at }}　{{ e.text }}</p>
    </section>

    <!-- 文件操作记录 -->
    <section class="card">
      <h2>文件操作记录（file-action）</h2>
      <p v-if="fileActionLog.length === 0" class="hint">暂无文件操作。</p>
      <p v-for="(e, i) in fileActionLog" :key="i" class="status">{{ e.at }}　{{ e.text }}</p>
    </section>

    <!-- 检查清单 -->
    <section class="card">
      <h2>M-11 检查清单</h2>
      <label v-for="c in checks" :key="c.id" class="check-row">
        <input type="checkbox" v-model="c.done" />
        <span>{{ c.label }}</span>
      </label>
    </section>

    <footer class="foot">
      tinyrobot-102rc3-m02-test · @opentiny/tiny-robot@1.0.2-rc.3 ·
      SkillExtensionDetail + host 保存/文件操作，无真实模型与 Key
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
.skill-wrap {
  border: 1px solid #cbd5e1;
  border-radius: 8px;
  padding: 8px;
  margin-top: 10px;
  background: #fff;
}
.foot {
  font-size: 12px;
  color: #94a3b8;
  text-align: center;
  margin-top: 8px;
}
</style>
