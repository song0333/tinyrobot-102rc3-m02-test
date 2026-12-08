// M-07 本地无模型冒烟验证（Playwright + Vite 开发服务器）。
// 用法：先启动三个服务（见 m07/README.md）：
//   1. mcp-server：cd m07/mcp-server && node server.mjs（8931）
//   2. mock 后端 + 开发服务器：cd m07 && pnpm run start:mock（8848 + 3031）
// 再跑 node verify-m07.mjs
// 覆盖：M-07 页加载、#m07-region 含 M07-REGION-01、get-current-region 已注册、
// MCP 面板列出两个服务（页面工具 + M-07 测试 MCP）、361px 无横向溢出。
// 注意：不发任何消息，不调任何模型（DashScope 账户欠费，禁止真实模型调用）。
import { chromium } from '/home/hatch/workspace/research_notes/bubble-virtual-scroll/measure-baseline/node_modules/playwright-core/index.mjs'

const BASE = process.env.M07_BASE || 'http://localhost:3031/vue-pro/m07-test'
const results = []
function check(name, ok, detail = '') {
  results.push({ name, ok, detail })
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`)
}

const browser = await chromium.launch({
  executablePath:
    process.env.CHROME_PATH ||
    '/home/hatch/.cache/ms-playwright/chromium-1187/chrome-linux/chrome',
})
const page = await browser.newPage({ viewport: { width: 1280, height: 900 } })
page.on('console', (m) => {
  if (m.type() === 'error') console.log('CONSOLE ERROR:', m.text().slice(0, 300))
})
page.on('pageerror', (e) => console.log('PAGE ERROR:', String(e).slice(0, 300)))

try {
  await page.goto(BASE, { waitUntil: 'domcontentloaded', timeout: 60000 })
  await page.waitForTimeout(3000)

  // 登录（模拟登录，表单已预填 admin@no-reply.com / admin）
  const loginBtn = page.locator('.login-form-btn')
  if (await loginBtn.count()) {
    await loginBtn.click()
    await page.waitForTimeout(3000)
  }
  check('M-07 页加载（200 且有内容区域）', await page.locator('#m07-region').count() > 0, page.url())

  const regionText = (await page.locator('#m07-region').innerText().catch(() => '')) || ''
  check('#m07-region 含 M07-REGION-01', regionText.includes('M07-REGION-01'))
  check('#m07-region 含三条清单', ['红色苹果', '蓝色雨伞', '绿色笔记本'].every((s) => regionText.includes(s)))

  // 页面工具是否已注册（经 document.modelContext.getTools()，polyfill 的读 API）
  const tools = await page.evaluate(async () => {
    const mc = document.modelContext
    if (!mc) return { hasModelContext: false }
    try {
      const list = typeof mc.getTools === 'function' ? await mc.getTools() : null
      const names = Array.isArray(list) ? list.map((t) => t?.name ?? String(t)) : null
      return { hasModelContext: true, names }
    } catch (e) {
      return { hasModelContext: true, error: String(e).slice(0, 200) }
    }
  })
  console.log('  modelContext:', JSON.stringify(tools))
  check(
    'get-current-region 已注册',
    Array.isArray(tools.names) && tools.names.includes('get-current-region'),
    JSON.stringify(tools.names ?? tools),
  )

  // 打开 TrChat
  const fab = page.locator('button.chat-add-launcher')
  check('TrChat 悬浮按钮存在', (await fab.count()) > 0)
  if ((await fab.count()) > 0) {
    await fab.first().click()
    await page.waitForTimeout(2500)
  }

  // 打开 MCP 面板（工具栏 MCP 按钮）
  const mcpBtn = page.locator('button:has-text("MCP")').first()
  const mcpBtnCount = await page.locator('button:has-text("MCP")').count()
  console.log(`  MCP 按钮数量: ${mcpBtnCount}`)
  check('MCP 按钮存在', mcpBtnCount > 0)
  if (mcpBtnCount > 0) {
    await mcpBtn.click()
    await page.waitForTimeout(3000)
    const panelText = await page.locator('body').innerText()
    check('MCP 面板列出 M-07 测试 MCP', panelText.includes('M-07 测试 MCP'))
    check('MCP 面板列出 TinyPro 页面工具', panelText.includes('TinyPro 页面工具'))
    check('MCP 面板无高德地图', !panelText.includes('高德地图'))
    // 关闭面板（右上角 X）
    const closeBtn = page.locator('.tr-chat-right-aside-panel button, [class*="right-aside"] button').first()
    if ((await closeBtn.count()) > 0) {
      await closeBtn.click().catch(() => {})
      await page.waitForTimeout(1000)
    }
  }

  // 361px 无横向溢出
  await page.setViewportSize({ width: 361, height: 800 })
  await page.waitForTimeout(1500)
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
  check('361px 无横向溢出', overflow <= 0, `overflow=${overflow}px`)
} catch (e) {
  console.log('ERROR:', String(e).slice(0, 500))
  results.push({ name: 'exception', ok: false, detail: String(e).slice(0, 200) })
} finally {
  await browser.close()
}

const failed = results.filter((r) => !r.ok)
console.log(`\n${results.length - failed.length}/${results.length} 通过`)
if (failed.length) {
  console.log('失败项：', failed.map((r) => r.name).join('、'))
  process.exit(1)
}
