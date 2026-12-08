// M-02 本地端到端验证（Playwright + 本地模拟 Vercel 服务器）。
// 用法：先起 local-verify-server.mjs（端口 5197），再跑 node verify-m02.mjs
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
  // 走本机 egress 代理访问外网；127.0.0.1 不走代理
  proxy: process.env.M02_BASE
    ? { server: 'http://hatch-egress-proxy:3128', bypass: 'localhost,127.0.0.1' }
    : undefined,
})
const page = await browser.newPage({ viewport: { width: 1280, height: 720 } })
page.on('pageerror', (e) => console.log('PAGE ERROR:', String(e).slice(0, 300)))
page.on('console', (m) => {
  if (m.type() === 'error') console.log('CONSOLE ERROR:', m.text().slice(0, 300))
})

await page.goto(BASE, { waitUntil: 'networkidle' })
await page.waitForSelector('.monaco-editor', { timeout: 30000 })
check('Monaco 编辑器挂载', true)
await page.waitForSelector('.chip', { timeout: 15000 })
const chipCount = await page.locator('.chip').count()
check('推荐加载 4 条', chipCount === 4, `${chipCount} 条`)

// 1) 选中代码 -> 解释
await page.evaluate(() => {
  const ed = window.__m02editor
  ed.setSelection({ startLineNumber: 12, startColumn: 1, endLineNumber: 16, endColumn: 2 })
  ed.focus()
})
await page.waitForTimeout(300)
const selInfo = await page.locator('.editor + .status').textContent()
check('选区状态更新', /已选 5 行/.test(selInfo || ''), selInfo || '')
await page.getByText('解释选中代码', { exact: true }).click()
await page.waitForSelector('.assistant-overlay', { state: 'visible' })
await page.waitForFunction(
  () => document.body.innerText.includes('首行是'),
  { timeout: 30000 },
)
const chatText = await page.locator('.assistant-body').innerText()
check('助手回复引用所选代码', /首行是/.test(chatText) && /debounce/.test(chatText), chatText.slice(0, 120).replace(/\n/g, ' | '))

// 2) 关闭助手后编辑器仍可编辑（注意：输入会替换当前选中区，所以按内容判断而非长度）
await page.getByText('关闭助手', { exact: true }).click()
await page.waitForTimeout(300)
await page.evaluate(() => {
  const ed = window.__m02editor
  ed.focus()
  ed.trigger('test', 'type', { text: '// 验证编辑\n' })
})
const edited = await page.evaluate(() => window.__m02editor.getValue().includes('// 验证编辑'))
check('关闭助手后编辑器仍可编辑', edited, '编辑器内容含 // 验证编辑')

// 3) 推荐失败 -> 恢复
await page.locator('.toggle-row input').check()
await page.waitForSelector('.error-box', { timeout: 10000 })
const errText = await page.locator('.error-box').innerText()
check(
  '推荐失败有可识别状态',
  /RECOMMEND_SERVICE_UNAVAILABLE/.test(errText),
  errText.replace(/\n/g, ' | ').slice(0, 120),
)
check('失败时 chips 消失', (await page.locator('.chip').count()) === 0)
// 失败时仍能手动输入：打开助手，输入框可用
await page.getByText('打开助手', { exact: true }).first().click()
await page.waitForSelector('.assistant-overlay', { state: 'visible' })
const composer = page.locator('.assistant-body textarea, .assistant-body [contenteditable="true"]').first()
await composer.click()
await composer.fill('手动输入测试')
const manualVal = ((await composer.textContent()) || '').trim()
check('失败时仍能手动输入', manualVal.includes('手动输入测试'), `输入框值: ${manualVal}`)
await composer.fill('')
await page.getByText('关闭助手', { exact: true }).click()
// 恢复
await page.locator('.toggle-row input').uncheck()
await page.waitForSelector('.chip', { timeout: 10000 })
check('恢复后推荐可再选', (await page.locator('.chip').count()) === 4)
// 选推荐 -> 问题完整进输入框
await page.locator('.chip').first().click()
await page.waitForTimeout(500)
const inputVal = (
  (await page
    .locator('.assistant-body textarea, .assistant-body [contenteditable="true"]')
    .first()
    .textContent()) || ''
).trim()
check(
  '选中的问题保持完整',
  inputVal === '这段 debounce 代码里 leading 和 trailing 有什么区别？',
  `输入框值: ${inputVal}`,
)
await page.getByText('关闭助手', { exact: true }).click()

// 4) 361px 移动视口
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
