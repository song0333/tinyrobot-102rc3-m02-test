// M-11 本地端到端验证（Playwright + 本地模拟 Vercel 服务器）。
// 用法：先起 local-verify-server.mjs（端口 5197），再跑 node verify-m11.mjs
// 覆盖真实 SkillExtensionDetail 流程：文件树渲染；Markdown 可视化/源码切换与双向编辑；
// 未保存切换（取消/放弃修改/保存并切换）；二进制预览与下载；删除取消；361px 视口。
// 组件真实行为（探针已确认）：保存后回到查看态，需重新点「编辑」；切换确认框标题
// 「未保存的修改」，按钮为 取消 / 放弃修改 / 保存并切换；删除确认框按钮为 取消 / 确定。
import { chromium } from '/home/hatch/workspace/research_notes/bubble-virtual-scroll/measure-baseline/node_modules/playwright-core/index.mjs'

const BASE = process.env.M11_BASE || 'http://127.0.0.1:5197'
const results = []
function check(name, ok, detail = '') {
  results.push({ name, ok, detail })
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`)
}

const browser = await chromium.launch({
  executablePath:
    process.env.CHROME_PATH ||
    '/home/hatch/.cache/ms-playwright/chromium-1187/chrome-linux/chrome',
  proxy: process.env.M11_BASE
    ? { server: 'http://hatch-egress-proxy:3128', bypass: 'localhost,127.0.0.1' }
    : undefined,
})
const page = await browser.newPage({ viewport: { width: 1280, height: 720 } })
page.on('pageerror', (e) => console.log('PAGE ERROR:', String(e).slice(0, 300)))
page.on('console', (m) => {
  if (m.type() === 'error') console.log('CONSOLE ERROR:', m.text().slice(0, 300))
})

const D = '.skill-extension-detail'
const TREE_BTN = `${D}__tree-button`
const MODE_TAB = `${D}__mode-tab`
const EDITOR = `${D}__editor`
const VISUAL = `${D}__visual-editor`
const ACTION_BTN = `${D}__action-button`

async function treeNames() {
  return page.evaluate(() =>
    [...document.querySelectorAll('.skill-extension-detail__tree-button')].map((b) =>
      (b.textContent || '').trim(),
    ),
  )
}
async function selectedRow() {
  return page.evaluate(() => {
    const sel = document.querySelector('.skill-extension-detail__tree-button--selected')
    return sel ? sel.textContent.trim() : null
  })
}
async function skillText(path) {
  return page.evaluate((p) => {
    const r = window.__m11.skill.value.resources.find((x) => x.path === p)
    return r ? r.text ?? '' : '(not found)'
  }, path)
}
async function saveCount() {
  return page.evaluate(() => window.__m11.saveLog.value.length)
}
async function fileActionCount() {
  return page.evaluate(() => window.__m11.fileActionLog.value.length)
}
// 打开文件并进入编辑态（源码模式）
async function openAndEditSource(fileName) {
  await page.locator(TREE_BTN, { hasText: fileName }).first().click()
  await page.waitForTimeout(500)
  await page.locator(ACTION_BTN, { hasText: '编辑' }).first().click()
  await page.waitForTimeout(500)
  await page.locator(MODE_TAB, { hasText: '源码编辑' }).click()
  await page.waitForTimeout(500)
  await page.waitForSelector(EDITOR, { timeout: 10000 })
}
async function resetSkill() {
  await page.locator('button', { hasText: '重置 Skill' }).click()
  await page.waitForTimeout(500)
}

await page.goto(`${BASE}/m11`, { waitUntil: 'networkidle' })
await page.waitForSelector(D, { timeout: 30000 })

// (a) 页面渲染：文件树列出 SKILL.md / guide.md / notes.txt / logo.png
const names = await treeNames()
for (const n of ['SKILL.md', 'guide.md', 'notes.txt', 'logo.png']) {
  check(`文件树包含 ${n}`, names.includes(n), names.join(', '))
}
const summary = await page.locator(`${D}__summary`).textContent()
check('详情头显示 Skill 名与描述', (summary || '').includes('m11-test-skill') && (summary || '').includes('M-11 测试 Skill'), (summary || '').slice(0, 60))

// (b) Markdown 可视化/源码切换与双向编辑
await page.locator(TREE_BTN, { hasText: 'guide.md' }).first().click()
await page.waitForTimeout(500)
const viewerText = await page.locator(`${D}__content`).first().textContent()
check('guide.md 查看态显示标题与列表', (viewerText || '').includes('使用指南') && (viewerText || '').includes('确认 Skill 已导入'), (viewerText || '').slice(0, 60))
check('guide.md 查看态显示链接', (viewerText || '').includes('TinyRobot 文档'))
await page.locator(ACTION_BTN, { hasText: '编辑' }).first().click()
await page.waitForTimeout(500)
const tabs = await page.locator(MODE_TAB).allTextContents()
check('编辑态出现可视化/源码两个模式 tab', tabs.some((t) => t.includes('可视化编辑')) && tabs.some((t) => t.includes('源码编辑')), tabs.join(' / '))
const visualH1 = await page.locator(`${VISUAL} h1`).first().textContent().catch(() => null)
check('可视化模式渲染 h1 标题', visualH1 === '使用指南', visualH1 || '')
check('可视化模式渲染列表项', (await page.locator(`${VISUAL} li`).count()) >= 2)
check('可视化模式渲染链接', (await page.locator(`${VISUAL} a`).count()) >= 1)
// 源码模式编辑 → 切回可视化 → 再切回源码，改动双向保留
await page.locator(MODE_TAB, { hasText: '源码编辑' }).click()
await page.waitForTimeout(500)
const srcBefore = await page.locator(EDITOR).inputValue()
check('源码模式显示原始 Markdown', srcBefore.includes('# 使用指南') && srcBefore.includes('[TinyRobot 文档]'), srcBefore.slice(0, 40))
await page.locator(EDITOR).fill(srcBefore + '\n源码追加行：M-11 测试。\n')
await page.waitForTimeout(300)
await page.locator(MODE_TAB, { hasText: '可视化编辑' }).click()
await page.waitForTimeout(500)
const visualAfter = await page.locator(VISUAL).textContent()
check('切回可视化后追加行可见', (visualAfter || '').includes('源码追加行：M-11 测试'))
check('切回可视化后标题/列表/链接仍在', (visualAfter || '').includes('使用指南') && (visualAfter || '').includes('确认 Skill 已导入') && (visualAfter || '').includes('TinyRobot 文档'))
await page.locator(MODE_TAB, { hasText: '源码编辑' }).click()
await page.waitForTimeout(500)
const srcAfter = await page.locator(EDITOR).inputValue()
check('再切回源码，追加行仍在原始 Markdown 里', srcAfter.includes('源码追加行：M-11 测试'))
// 可视化模式直接打字 → 切源码，改动应进入原始 Markdown
await page.locator(MODE_TAB, { hasText: '可视化编辑' }).click()
await page.waitForTimeout(500)
await page.locator(`${VISUAL} [contenteditable="true"]`).click()
await page.keyboard.press('End')
await page.keyboard.type('可视化追加行。')
await page.waitForTimeout(500)
await page.locator(MODE_TAB, { hasText: '源码编辑' }).click()
await page.waitForTimeout(500)
const srcAfterVisual = await page.locator(EDITOR).inputValue()
check('可视化打字后切源码，改动进入原始 Markdown', srcAfterVisual.includes('可视化追加行'), srcAfterVisual.slice(-120))

// (c) 未保存切换 —— 取消：留草稿
await resetSkill()
await openAndEditSource('guide.md')
const srcC = await page.locator(EDITOR).inputValue()
await page.locator(EDITOR).fill(srcC + '\n取消测试行。\n')
await page.waitForTimeout(300)
await page.locator(TREE_BTN, { hasText: 'notes.txt' }).first().click()
await page.waitForTimeout(600)
const dlgMsg = await page.locator('.skill-file-switch-dialog__message').textContent().catch(() => null)
check('切文件时弹出「未保存的修改」确认框', (dlgMsg || '').includes('未保存的修改') && (dlgMsg || '').includes('guide.md'), dlgMsg || '')
for (const b of ['取消', '放弃修改', '保存并切换']) {
  check(`确认框有「${b}」按钮`, (await page.getByRole('button', { name: b, exact: true }).count()) >= 1)
}
await page.getByRole('dialog').getByRole('button', { name: '取消', exact: true }).click()
await page.waitForTimeout(500)
check('点取消后仍在 guide.md', (await selectedRow()) === 'guide.md')
const srcKept = await page.locator(EDITOR).inputValue()
check('点取消后草稿保留', srcKept.includes('取消测试行'))
check('点取消后未产生保存', (await saveCount()) === 0)

// (d) 未保存切换 —— 放弃修改：恢复成保存过的值
await resetSkill()
await openAndEditSource('guide.md')
const srcD = await page.locator(EDITOR).inputValue()
await page.locator(EDITOR).fill(srcD + '\n应被丢弃的行。\n')
await page.waitForTimeout(300)
await page.locator(TREE_BTN, { hasText: 'notes.txt' }).first().click()
await page.waitForTimeout(600)
await page.getByRole('dialog').getByRole('button', { name: '放弃修改', exact: true }).click()
await page.waitForTimeout(600)
check('点放弃修改后切换到 notes.txt', (await selectedRow()) === 'notes.txt')
check('放弃修改后定义里没有丢弃的行', !(await skillText('references/guide.md')).includes('应被丢弃的行'))
await page.locator(TREE_BTN, { hasText: 'guide.md' }).first().click()
await page.waitForTimeout(500)
const viewerD = await page.locator(`${D}__content`).first().textContent()
check('重开 guide.md，查看态没有丢弃的行', !(viewerD || '').includes('应被丢弃的行'))
check('重开 guide.md，保存过的内容还在', (viewerD || '').includes('使用指南'))

// (e) 未保存切换 —— 保存并切换：保存后切换，回来看到最新改动
await resetSkill()
await openAndEditSource('guide.md')
const srcE = await page.locator(EDITOR).inputValue()
await page.locator(EDITOR).fill(srcE + '\n保存切换测试行。\n')
await page.waitForTimeout(300)
const savesBefore = await saveCount()
await page.locator(TREE_BTN, { hasText: 'notes.txt' }).first().click()
await page.waitForTimeout(600)
await page.getByRole('dialog').getByRole('button', { name: '保存并切换', exact: true }).click()
await page.waitForTimeout(600)
check('点保存并切换后切换到 notes.txt', (await selectedRow()) === 'notes.txt')
check('保存并切换记录了一次保存', (await saveCount()) === savesBefore + 1, `之前 ${savesBefore} 次`)
check('保存并切换后定义里有最新改动', (await skillText('references/guide.md')).includes('保存切换测试行'))
await page.locator(TREE_BTN, { hasText: 'guide.md' }).first().click()
await page.waitForTimeout(500)
const viewerE = await page.locator(`${D}__content`).first().textContent()
check('重开 guide.md，查看态显示最新改动', (viewerE || '').includes('保存切换测试行'))

// (f) 二进制：编辑禁用、图片预览、下载、无文本框
await page.locator(TREE_BTN, { hasText: 'logo.png' }).first().click()
await page.waitForTimeout(800)
const editBtn = page.locator(ACTION_BTN, { hasText: '编辑' }).first()
check('二进制文件的「编辑」按钮存在且不可点', (await editBtn.count()) === 1 && (await editBtn.isDisabled()))
const img = page.locator(`${D}__image-preview`)
check('二进制图片有预览图', (await img.count()) === 1 && (await img.isVisible()))
const natural = await img.evaluate((el) => ({ w: el.naturalWidth, h: el.naturalHeight }))
check('预览图是真实图片（32x32）', natural.w === 32 && natural.h === 32, `${natural.w}x${natural.h}`)
const dl = page.locator(`${D}__download`)
check('二进制有下载控件', (await dl.count()) === 1)
check('下载控件指向 logo.png', ((await dl.getAttribute('download')) || '') === 'logo.png')
check('二进制没有可编辑文本框', (await page.locator(EDITOR).count()) === 0)

// (g) 删除取消：确认框点取消，文件仍在树里，不产生 file-action
const faBefore = await fileActionCount()
const row = page.locator(TREE_BTN, { hasText: 'logo.png' }).first()
await row.hover()
await page.waitForTimeout(400)
await page
  .locator(`${D}__tree-item`, { hasText: 'logo.png' })
  .first()
  .locator(`${D}__tree-action-trigger`)
  .click()
await page.waitForTimeout(400)
const menuItems = await page.locator(`${D}__tree-action-menu button`).allTextContents()
check('「…」菜单有「删除文件」项', menuItems.some((t) => t.includes('删除文件')), menuItems.join(' / '))
await page.locator(`${D}__tree-action-menu-item--danger`).click()
await page.waitForTimeout(500)
const delMsg = await page.locator('.skill-delete-dialog__message').textContent().catch(() => null)
check('点删除文件弹出确认框', (delMsg || '').includes('确定删除文件') && (delMsg || '').includes('logo.png'), delMsg || '')
await page.getByRole('dialog').getByRole('button', { name: '取消', exact: true }).click()
await page.waitForTimeout(500)
check('删除取消后 logo.png 仍在文件树里', (await treeNames()).includes('logo.png'))
check('删除取消不产生 file-action', (await fileActionCount()) === faBefore)

// (h) 361px 移动视口
await page.setViewportSize({ width: 361, height: 681 })
await page.goto(`${BASE}/m11`, { waitUntil: 'networkidle' })
await page.waitForSelector(D, { timeout: 30000 })
const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
check('361px 无横向溢出', overflow <= 1, `溢出 ${overflow}px`)
check('361px 详情可见', await page.locator(D).isVisible())
await page.screenshot({ path: '/tmp/m11-mobile-361.png' })

await browser.close()
const failed = results.filter((r) => !r.ok)
console.log(`\n${results.length - failed.length}/${results.length} 通过`)
if (failed.length) process.exit(1)
