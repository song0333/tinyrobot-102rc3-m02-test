// M-02 本地端到端验证（Playwright + 本地模拟 Vercel 服务器）。
// 用法：先起 local-verify-server.mjs（端口 5197），再跑 node verify-m02.mjs
// 覆盖真实 QuickAssist 流程：拖选 → 入口 → 输入浮层 → 远程推荐 → 提交 → 助手回复；
// 推荐失败/恢复；按钮主动激活；关闭助手后编辑器仍可编辑；361px 视口。
import { chromium } from '/home/hatch/workspace/research_notes/bubble-virtual-scroll/measure-baseline/node_modules/playwright-core/index.mjs'

const BASE = process.env.M02_BASE || 'http://127.0.0.1:5197'
const results = []
function check(name, ok, detail = '') {
  results.push({ name, ok, detail })
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`)
}

const browser = await chromium.launch({
  executablePath:
    process.env.CHROME_PATH ||
    '/home/hatch/.cache/ms-playwright/chromium-1187/chrome-linux/chrome',
  proxy: process.env.M02_BASE
    ? { server: 'http://hatch-egress-proxy:3128', bypass: 'localhost,127.0.0.1' }
    : undefined,
})
const page = await browser.newPage({ viewport: { width: 1280, height: 720 } })
page.on('pageerror', (e) => console.log('PAGE ERROR:', String(e).slice(0, 300)))
page.on('console', (m) => {
  if (m.type() === 'error') console.log('CONSOLE ERROR:', m.text().slice(0, 300))
})

// 某行某列在视口中的坐标（供真实鼠标拖选）
async function lineColPoint(lineNumber, column) {
  return page.evaluate(
    ([ln, col]) => {
      const ed = window.__m02editor
      const pos = ed.getScrolledVisiblePosition({ lineNumber: ln, column: col })
      if (!pos) return null
      const rect = ed.getContainerDomNode().getBoundingClientRect()
      return { x: rect.left + pos.left + 2, y: rect.top + pos.top + pos.height / 2 }
    },
    [lineNumber, column],
  )
}

// 真实鼠标拖选：从 start 行拖到 end 行
async function dragSelect(startLine, endLine) {
  const a = await lineColPoint(startLine, 1)
  const b = await lineColPoint(endLine, 10)
  if (!a || !b) throw new Error('拖选坐标计算失败（选区滚出可视区？）')
  await page.mouse.move(a.x, a.y)
  await page.mouse.down()
  await page.mouse.move(b.x, b.y, { steps: 12 })
  await page.mouse.up()
}

await page.goto(BASE, { waitUntil: 'networkidle' })
await page.waitForSelector('.monaco-editor', { timeout: 30000 })
check('Monaco 编辑器挂载', true)

// 1) 真实拖选 → QuickAssist 入口出现
// 先把编辑器滚进视口，否则拖选坐标落在视口外，选区建不起来
await page.locator('.editor').scrollIntoViewIfNeeded()
await dragSelect(12, 16)
await page.waitForSelector('.tr-quick-assist__trigger', { timeout: 10000 })
check('拖选后出现 QuickAssist 入口', true)
const selInfo = await page.locator('.editor + .status').textContent()
check('选区状态更新', /已选 5 行/.test(selInfo || ''), selInfo || '')

// 2) 点入口 → 输入浮层 → 远程推荐 4 条
await page.locator('.tr-quick-assist__trigger').click()
await page.waitForSelector('.tr-quick-assist__popover', { timeout: 10000 })
check('点入口打开输入浮层', true)
await page.waitForFunction(
  () => document.querySelectorAll('.tr-quick-assist__suggestion').length === 4,
  { timeout: 15000 },
)
const sugCount = await page.locator('.tr-quick-assist__suggestion').count()
check('远程推荐加载 4 条', sugCount === 4, `${sugCount} 条`)

// 3) 点一条推荐 → 直接提交 → 助手回复引用所选代码
await page.locator('.tr-quick-assist__suggestion').first().click()
await page.waitForSelector('.assistant-overlay', { state: 'visible', timeout: 10000 })
await page.waitForFunction(
  () => document.body.innerText.includes('首行是'),
  { timeout: 30000 },
)
const chatText = await page.locator('.assistant-body').innerText()
check(
  '助手回复引用所选代码',
  /首行是/.test(chatText) && /debounce/.test(chatText),
  chatText.slice(0, 120).replace(/\n/g, ' | '),
)

// 4) 关闭助手后编辑器仍可编辑（输入会替换当前选中区，按内容判断）
await page.getByText('关闭助手', { exact: true }).click()
await page.waitForTimeout(300)
await page.evaluate(() => {
  const ed = window.__m02editor
  ed.focus()
  ed.trigger('test', 'type', { text: '// 验证编辑\n' })
})
const edited = await page.evaluate(() => window.__m02editor.getValue().includes('// 验证编辑'))
check('关闭助手后编辑器仍可编辑', edited, '编辑器内容含 // 验证编辑')

// 5) 按钮主动激活：程序选区 + 点「解释选中代码」→ 直接打开输入浮层
await page.evaluate(() => {
  const ed = window.__m02editor
  ed.setSelection({ startLineNumber: 17, startColumn: 1, endLineNumber: 19, endColumn: 30 })
  ed.focus()
})
await page.waitForTimeout(300)
await page.getByText('解释选中代码', { exact: true }).click()
await page.waitForSelector('.tr-quick-assist__popover', { timeout: 10000 })
check('按钮主动激活直接打开输入浮层', true)
await page.keyboard.press('Escape')
await page.waitForTimeout(300)

// 6) 推荐失败 → 恢复
await page.locator('.toggle-row input').check()
await page.getByText('解释选中代码', { exact: true }).click()
await page.waitForSelector('.tr-quick-assist__popover', { timeout: 10000 })
await page.waitForFunction(
  () => (document.querySelector('.tr-quick-assist__status')?.textContent || '').includes('推荐加载失败'),
  { timeout: 15000 },
)
check('推荐失败时浮层显示「推荐加载失败」', true)
const qaErr = await page.locator('.card .status', { hasText: 'QuickAssist 最近错误' }).textContent()
check(
  '失败有可识别状态（stage:suggestions + 错误码）',
  /suggestions/.test(qaErr || '') && /RECOMMEND_SERVICE_UNAVAILABLE/.test(qaErr || ''),
  qaErr || '',
)
check('失败时无推荐项', (await page.locator('.tr-quick-assist__suggestion').count()) === 0)
// 失败时仍能手动输入并提交
const qaInput = page.locator('.tr-quick-assist__input')
await qaInput.click()
await qaInput.fill('手动输入测试：这段代码是干什么的？')
await page.locator('.tr-quick-assist__submit').click()
await page.waitForSelector('.assistant-overlay', { state: 'visible', timeout: 10000 })
await page.waitForFunction(
  () => document.body.innerText.includes('首行是'),
  { timeout: 30000 },
)
check('失败时手动输入仍可提交并得到引用代码的回复', true)
await page.getByText('关闭助手', { exact: true }).click()
// 恢复
await page.locator('.toggle-row input').uncheck()
await page.getByText('解释选中代码', { exact: true }).click()
await page.waitForSelector('.tr-quick-assist__popover', { timeout: 10000 })
await page.waitForFunction(
  () => document.querySelectorAll('.tr-quick-assist__suggestion').length === 4,
  { timeout: 15000 },
)
check('恢复后推荐可再选（4 条）', (await page.locator('.tr-quick-assist__suggestion').count()) === 4)
await page.keyboard.press('Escape')
await page.waitForTimeout(300)

// 7) 361px 移动视口
await page.setViewportSize({ width: 361, height: 681 })
await page.reload({ waitUntil: 'networkidle' })
await page.waitForSelector('.monaco-editor', { timeout: 30000 })
const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
check('361px 无横向溢出', overflow <= 1, `溢出 ${overflow}px`)
await page.screenshot({ path: '/tmp/m02-mobile-361.png' })
await page.getByText('打开助手', { exact: true }).first().click()
await page.waitForSelector('.assistant-overlay', { state: 'visible' })
const composerVisible = await page
  .locator('.assistant-body textarea, .assistant-body [contenteditable="true"]')
  .first()
  .isVisible()
check('361px 助手打开后输入框可见', composerVisible)
await page.screenshot({ path: '/tmp/m02-mobile-361-assistant.png' })

await page.setViewportSize({ width: 1280, height: 720 })
await page.reload({ waitUntil: 'networkidle' })
await page.waitForSelector('.monaco-editor', { timeout: 30000 })
await page.screenshot({ path: '/tmp/m02-desktop.png' })

await browser.close()
const failed = results.filter((r) => !r.ok)
console.log(`\n${results.length - failed.length}/${results.length} 通过`)
if (failed.length) process.exit(1)
