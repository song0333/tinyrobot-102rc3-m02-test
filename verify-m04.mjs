// M-04 本地端到端验证（Playwright + 本地模拟 Vercel 服务器）。
// 用法：先起 local-verify-server.mjs（端口 5197），再跑 node verify-m04.mjs
// 覆盖真实 AskUser 流程：表单渲染；键盘填写（Tab/方向键/空格/回车）；
// 步骤切换与答案保留；host 校验（变更说明必填）；首次提交失败与重试；361px 视口。
import { chromium } from '/home/hatch/workspace/research_notes/bubble-virtual-scroll/measure-baseline/node_modules/playwright-core/index.mjs'

const BASE = process.env.M04_BASE || 'http://127.0.0.1:5197'
const results = []
function check(name, ok, detail = '') {
  results.push({ name, ok, detail })
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`)
}

const browser = await chromium.launch({
  executablePath:
    process.env.CHROME_PATH ||
    '/home/hatch/.cache/ms-playwright/chromium-1187/chrome-linux/chrome',
  proxy: process.env.M04_BASE
    ? { server: 'http://hatch-egress-proxy:3128', bypass: 'localhost,127.0.0.1' }
    : undefined,
})
const page = await browser.newPage({ viewport: { width: 1280, height: 720 } })
page.on('pageerror', (e) => console.log('PAGE ERROR:', String(e).slice(0, 300)))
page.on('console', (m) => {
  if (m.type() === 'error') console.log('CONSOLE ERROR:', m.text().slice(0, 300))
})

const FORM = '.tr-bubble__ask-user'
const STEP_TITLE = `${FORM} .tr-bubble__ask-user-step-title`

// 当前聚焦元素的简短描述（供 Tab 顺序断言）
async function focusDesc() {
  return page.evaluate(() => {
    const el = document.activeElement
    if (!el) return '(none)'
    const tag = el.tagName
    const text = (el.textContent || '').trim().slice(0, 18)
    const val = el.getAttribute('value')
    const name = el.getAttribute('name')
    const cls = (el.className && el.className.toString()) || ''
    const role = el.getAttribute('role')
    if (tag === 'INPUT' && el.type === 'radio') return `radio:${val || '(other)'}`
    if (tag === 'INPUT' && el.type === 'checkbox') return `checkbox:${val || ''}`
    if (tag === 'TEXTAREA') return 'textarea'
    if (tag === 'BUTTON') return `button:${text}`
    if (role === 'button') return `step:${text}`
    if (tag === 'INPUT' && el.type === 'checkbox') return `toggle:${name || ''}`
    return `${tag}:${text || cls.slice(0, 24) || name || ''}`
  })
}

// 聚焦元素是否可见（焦点可见性断言）
async function focusVisible() {
  return page.evaluate(() => {
    const el = document.activeElement
    if (!el) return false
    const r = el.getBoundingClientRect()
    const cs = getComputedStyle(el)
    return r.width > 0 && r.height > 0 && cs.visibility !== 'hidden' && cs.display !== 'none'
  })
}

async function askUserState() {
  return page.evaluate(() => {
    const m = window.__m04.messages.value[0]
    return m.state.askUser
  })
}

await page.goto(`${BASE}/m04`, { waitUntil: 'networkidle' })
await page.waitForSelector(FORM, { timeout: 30000 })

// (a) 表单渲染：标题 + 3 步骤 + 第一步是单选
const heading = await page.locator(`${FORM} .tr-bubble__ask-user-prompt`).textContent()
check('表单标题为「生产发布确认」', heading === '生产发布确认', heading || '')
const progressCount = await page.locator(`${FORM} .tr-bubble__ask-user-progress-step`).count()
check('步骤条有 3 步', progressCount === 3, `${progressCount} 步`)
const step1Title = await page.locator(STEP_TITLE).textContent()
check('第一步是单选题「本次变更发布到哪个环境？」', step1Title === '本次变更发布到哪个环境？', step1Title || '')
const radioCount = await page.locator(`${FORM} input[type="radio"]`).count()
check('第一步有单选按钮（2 选项 + 其他）', radioCount === 3, `${radioCount} 个 radio`)
const st0 = await askUserState()
check('初始状态 active / currentStep 0', st0.status === 'active' && st0.currentStep === 0, JSON.stringify(st0))

// (b) 键盘填写：从表单开头 Tab，记录焦点顺序；方向键选单选；Enter 下一步
await page.locator(`${FORM} .tr-bubble__ask-user-progress-step`).first().focus()
const tabSeq = []
for (let i = 0; i < 8; i++) {
  await page.keyboard.press('Tab')
  tabSeq.push(await focusDesc())
  const vis = await focusVisible()
  if (!vis) break
}
console.log('  Tab 顺序:', tabSeq.join(' → '))
check(
  'Tab 顺序可预测（进度步 → 单选组 → 其他输入 → 跳过 → 下一步）',
  tabSeq[0].startsWith('step:2') &&
    tabSeq[1].startsWith('step:3') &&
    tabSeq[2].startsWith('radio:') &&
    tabSeq.includes('button:跳过') &&
    tabSeq.includes('button:下一步'),
  tabSeq.join(' → '),
)
check('Tab 焦点始终可见', await focusVisible())

// 回到第一个 radio，用方向键选「生产环境」。
// 注意：radio 组内 ArrowDown 会选中下一项并停在该项；
// 若一路按到「其他」再按 ArrowUp，焦点会跟到「其他」的自定义输入框，
// 所以只按一次 ArrowDown 就停在「生产环境」。
await page.locator(`${FORM} .tr-bubble__ask-user-progress-step`).first().click()
await page.keyboard.press('Tab') // → 第 2 步
await page.keyboard.press('Tab') // → 第 3 步
await page.keyboard.press('Tab') // → 第一个 radio（预发布环境）
check(
  'Tab 到达第一个 radio',
  (await focusDesc()).startsWith('radio:预发布环境'),
  await focusDesc(),
)
await page.keyboard.press('ArrowDown') // → 生产环境（选中）
const prodChecked = await page
  .locator(`${FORM} input[type="radio"][value="生产环境"]`)
  .isChecked()
check('键盘方向键选中「生产环境」', prodChecked)
check('方向键选中后焦点仍在该 radio 上', (await focusDesc()).startsWith('radio:生产环境'), await focusDesc())

// Tab 到「下一步」并按 Enter → 第二步
for (let i = 0; i < 5; i++) {
  const d = await focusDesc()
  if (d === 'button:下一步') break
  await page.keyboard.press('Tab')
}
check('Tab 到达「下一步」按钮', (await focusDesc()) === 'button:下一步', await focusDesc())
await page.keyboard.press('Enter')
await page.waitForFunction(
  () => document.querySelector('.tr-bubble__ask-user-step-title')?.textContent === '本次发布涉及哪些服务？',
  { timeout: 10000 },
)
const st1 = await askUserState()
check('Enter 下一步进入第二步，答案已记录', (await page.locator(STEP_TITLE).textContent()) === '本次发布涉及哪些服务？' && st1.answers.environment === '生产环境', JSON.stringify(st1.answers))

// 第二步：Tab 到多选框，空格勾选「订单服务」与「库存服务」
const cb1 = page.locator(`${FORM} input[type="checkbox"][value="订单服务"]`)
const cb2 = page.locator(`${FORM} input[type="checkbox"][value="库存服务"]`)
check('第二步是多选（3 个服务 + 其他，共 4 个 checkbox）', (await page.locator(`${FORM} input[type="checkbox"]`).count()) === 4)
await cb1.focus()
await page.keyboard.press('Space')
await cb2.focus()
await page.keyboard.press('Space')
check('键盘空格勾选两个服务', (await cb1.isChecked()) && (await cb2.isChecked()))

// (c) 步骤切换：点进度条第 1 步回去，答案保留；再回第 2 步
await page.locator(`${FORM} .tr-bubble__ask-user-progress-step`).first().click()
await page.waitForFunction(
  () => document.querySelector('.tr-bubble__ask-user-step-title')?.textContent === '本次变更发布到哪个环境？',
  { timeout: 10000 },
)
const stillChecked = await page
  .locator(`${FORM} input[type="radio"][value="生产环境"]`)
  .isChecked()
check('切回第一步，之前选的「生产环境」仍保留', stillChecked)
await page.locator(`${FORM} .tr-bubble__ask-user-progress-step`).nth(1).click()
await page.waitForFunction(
  () => document.querySelector('.tr-bubble__ask-user-step-title')?.textContent === '本次发布涉及哪些服务？',
  { timeout: 10000 },
)
const stillChecked2 = (await cb1.isChecked()) && (await cb2.isChecked())
check('再切回第二步，两个多选仍保留', stillChecked2)

// 到第三步（文本），Tab 到 textarea 打字
await page.locator(`${FORM} button`, { hasText: '下一步' }).click()
await page.waitForFunction(
  () => document.querySelector('.tr-bubble__ask-user-step-title')?.textContent === '请简要说明本次变更内容。',
  { timeout: 10000 },
)
const ta = page.locator(`${FORM} textarea`)
await ta.focus()
await page.keyboard.type('修复登录页闪退，升级依赖。')
check('文本框可键盘输入', (await ta.inputValue()) === '修复登录页闪退，升级依赖。')

// 提交（第三步是最后一步，按钮为「提交」）→ 成功，恰好一条结果
await page.locator(`${FORM} button`, { hasText: '提交' }).click()
await page.waitForFunction(
  () => document.body.innerText.includes('已收到你的回答'),
  { timeout: 10000 },
)
const resultCount1 = await page.locator('.result').count()
check('提交成功，恰好一条提交结果', resultCount1 === 1, `${resultCount1} 条`)
const confirmText = await page.locator('.bubble-wrap').innerText()
check(
  '确认消息引用了三个答案',
  /生产环境/.test(confirmText) && /订单服务/.test(confirmText) && /修复登录页闪退/.test(confirmText),
  confirmText.slice(0, 120).replace(/\n/g, ' | '),
)

// (d) 校验：重置 → 直接到第三步留空提交 → host 校验失败 → 填好再提交成功
await page.getByText('重置表单', { exact: true }).click()
await page.waitForSelector(FORM, { timeout: 10000 })
await page.locator(`${FORM} .tr-bubble__ask-user-progress-step`).nth(2).click()
await page.waitForFunction(
  () => document.querySelector('.tr-bubble__ask-user-step-title')?.textContent === '请简要说明本次变更内容。',
  { timeout: 10000 },
)
await page.locator(`${FORM} button`, { hasText: '提交' }).click()
await page.waitForSelector(`${FORM} .tr-bubble__ask-user-error`, { timeout: 10000 })
const errText = await page.locator(`${FORM} .tr-bubble__ask-user-error`).textContent()
check('变更说明留空提交，出现校验错误「请填写变更说明」', /请填写变更说明/.test(errText || ''), errText || '')
const statusErr = await page.locator('.card .status', { hasText: '最近错误' }).textContent()
check('错误在状态栏可识别', /请填写变更说明/.test(statusErr || ''), statusErr || '')
const stErr = await askUserState()
check('校验失败后表单为 error 状态且可重试', stErr.status === 'error' && stErr.retryable === true, JSON.stringify(stErr))
const taDisabled = await page.locator(`${FORM} textarea`).isDisabled()
check('error 状态下输入被锁定', taDisabled)
// 点「重试」→ 恢复 active，填说明再提交 → 成功，仍只有一条结果
await page.locator(`${FORM} button`, { hasText: '重试' }).click()
await page.waitForFunction(
  () => document.querySelector('.tr-bubble__ask-user-error') === null,
  { timeout: 10000 },
)
const stRetry = await askUserState()
check('点「重试」后恢复 active', stRetry.status === 'active', JSON.stringify(stRetry))
await page.locator(`${FORM} textarea`).fill('补填变更说明。')
await page.locator(`${FORM} button`, { hasText: '提交' }).click()
await page.waitForFunction(
  () => document.body.innerText.includes('已收到你的回答'),
  { timeout: 10000 },
)
check('填好后重新提交成功，仍只有一条结果', (await page.locator('.result').count()) === 1)

// (e) 重试：重置 → 打开首次失败开关 → 填好三题提交 → 模拟失败 → 重试 → 成功且只有一条
await page.getByText('重置表单', { exact: true }).click()
await page.waitForSelector(FORM, { timeout: 10000 })
await page.locator('.toggle-row input').check()
// 第一步：点选「生产环境」（原生 radio 被自定义 mark 覆盖，点 label 才是真实用户的操作）
await page.locator(`${FORM} .tr-bubble__ask-user-option-trigger`, { hasText: '生产环境' }).click()
await page.locator(`${FORM} button`, { hasText: '下一步' }).click()
await page.waitForFunction(
  () => document.querySelector('.tr-bubble__ask-user-step-title')?.textContent === '本次发布涉及哪些服务？',
  { timeout: 10000 },
)
// 第二步：勾选「订单服务」（点 label）
await page.locator(`${FORM} .tr-bubble__ask-user-option-trigger`, { hasText: '订单服务' }).click()
await page.locator(`${FORM} button`, { hasText: '下一步' }).click()
await page.waitForFunction(
  () => document.querySelector('.tr-bubble__ask-user-step-title')?.textContent === '请简要说明本次变更内容。',
  { timeout: 10000 },
)
// 第三步：填说明后提交
await page.locator(`${FORM} textarea`).fill('灰度发布订单服务。')
await page.locator(`${FORM} button`, { hasText: '提交' }).click()
await page.waitForSelector(`${FORM} .tr-bubble__ask-user-error`, { timeout: 10000 })
const failText = await page.locator(`${FORM} .tr-bubble__ask-user-error`).textContent()
check('首次提交模拟失败，错误可识别', /模拟服务异常/.test(failText || ''), failText || '')
const stFail = await askUserState()
check(
  '失败后原始答案仍在 state 里',
  stFail.status === 'error' &&
    stFail.answers.environment === '生产环境' &&
    JSON.stringify(stFail.answers.services) === JSON.stringify(['订单服务']) &&
    stFail.answers.summary === '灰度发布订单服务。',
  JSON.stringify(stFail.answers),
)
check('失败时无提交结果', (await page.locator('.result').count()) === 0)
// 点「重试」→ 恢复 → 再提交 → 成功，恰好一条
await page.locator(`${FORM} button`, { hasText: '重试' }).click()
await page.waitForFunction(
  () => document.querySelector('.tr-bubble__ask-user-error') === null,
  { timeout: 10000 },
)
await page.locator(`${FORM} button`, { hasText: '提交' }).click()
await page.waitForFunction(
  () => document.body.innerText.includes('已收到你的回答'),
  { timeout: 10000 },
)
check('重试后重新提交成功，最终只有一条结果', (await page.locator('.result').count()) === 1)
const confirmText2 = await page.locator('.bubble-wrap').innerText()
check('重试成功后的确认消息只出现一次', (confirmText2.match(/已收到你的回答/g) || []).length === 1)

// (f) 361px 移动视口
await page.setViewportSize({ width: 361, height: 681 })
await page.reload({ waitUntil: 'networkidle' })
await page.goto(`${BASE}/m04`, { waitUntil: 'networkidle' })
await page.waitForSelector(FORM, { timeout: 30000 })
const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
check('361px 无横向溢出', overflow <= 1, `溢出 ${overflow}px`)
const formVisible = await page.locator(FORM).isVisible()
check('361px 表单可见', formVisible)
await page.locator(`${FORM} .tr-bubble__ask-user-progress-step`).nth(2).click()
await page.waitForFunction(
  () => document.querySelector('.tr-bubble__ask-user-step-title')?.textContent === '请简要说明本次变更内容。',
  { timeout: 10000 },
)
const submitVisible = await page.locator(`${FORM} button`, { hasText: '提交' }).isVisible()
check('361px 第三步提交按钮可见', submitVisible)
await page.screenshot({ path: '/tmp/m04-mobile-361.png' })

await browser.close()
const failed = results.filter((r) => !r.ok)
console.log(`\n${results.length - failed.length}/${results.length} 通过`)
if (failed.length) process.exit(1)
