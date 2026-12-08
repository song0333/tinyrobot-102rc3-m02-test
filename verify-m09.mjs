// M-09 本地端到端验证（Playwright + 本地 dist 服务器 + 真实 Qwen4 Max 经 8899 代理）。
// 用法：先起 local-verify-server.mjs（端口 5197），再跑 node verify-m09.mjs
// 覆盖：会话 A @release-helper 验收总结（一次用户消息、load_skills + read_skill_file、
// 三项 M09-CHECK-0x）→ 保存重开 A（去重 already_loaded）→ 会话 B 隔离（先通用问题、
// 再 @ 加载为 loaded）→ 停用 Skill（@ 建议消失、加载 skill_unavailable、A/B 历史仍在、
// 恢复后可加载）→ 361px 无横向溢出。
// 注意：真实模型调用，每轮可能几十秒；总耗时数分钟属正常。
import { chromium } from '/home/hatch/workspace/research_notes/bubble-virtual-scroll/measure-baseline/node_modules/playwright-core/index.mjs'

const BASE = process.env.M09_BASE || 'http://127.0.0.1:5197/m09'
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

// ---- 读页面状态的 helpers（走 window.__m09）----
async function engineState() {
  return page.evaluate(() => {
    const h = window.__m09
    const conv = h.conversation.activeConversation.value
    if (!conv) return { hasActive: false, messages: [], loadRecords: [], toolCallsSeen: [] }
    const eng = conv.engine
    const ip = eng.isProcessing
    const isProcessing = ip && typeof ip === 'object' && 'value' in ip ? ip.value : ip
    const msgs = eng.messages.value.map((m) => ({
      role: m.role,
      content: typeof m.content === 'string' ? m.content : JSON.stringify(m.content ?? ''),
      toolCalls: (m.tool_calls ?? []).map((tc) => tc.function?.name ?? ''),
      toolCallId: m.tool_call_id ?? null,
      hasSkillMeta: !!m.metadata?.tinyRobotSkill,
    }))
    return {
      hasActive: true,
      id: conv.id,
      title: conv.title,
      isProcessing: !!isProcessing,
      messages: msgs,
      loadRecords: (h.loadRecords.value ?? []).map((r) => ({
        skill: r.skill,
        status: r.status,
        code: r.code ?? null,
        fullText: r.fullText,
      })),
      toolCallsSeen: h.toolCallsSeen.value ?? [],
    }
  })
}

async function waitForReply(maxMs = 240000) {
  const t0 = Date.now()
  let lastCount = -1
  while (Date.now() - t0 < maxMs) {
    const st = await engineState()
    const n = st.messages?.length ?? 0
    if (n !== lastCount) {
      lastCount = n
      console.log(`  ... 等待回复（${Math.round((Date.now() - t0) / 1000)}s，消息数 ${n}，处理中 ${st.isProcessing}）`)
    }
    if (st.hasActive && !st.isProcessing && n > 0) {
      const last = st.messages[n - 1]
      if (last.role === 'assistant' && last.content.trim().length > 0) {
        await page.waitForTimeout(1000)
        return await engineState()
      }
    }
    await page.waitForTimeout(2000)
  }
  throw new Error(`等待回复超时 ${maxMs}ms`)
}

async function sendPlain(text) {
  const ed = page.locator('.tr-sender-editor').first()
  await ed.click()
  await page.keyboard.type(text)
  await page.keyboard.press('Enter')
}

async function sendWithMention(restText) {
  const ed = page.locator('.tr-sender-editor').first()
  await ed.click()
  await page.keyboard.type('@')
  await page.waitForSelector('.mention-item', { timeout: 10000 })
  const itemText = await page.locator('.mention-item').first().textContent()
  if (!(itemText ?? '').includes('release-helper')) {
    throw new Error(`@ 建议第一项不是 release-helper，而是：${itemText}`)
  }
  await page.keyboard.press('Enter')
  await page.waitForTimeout(300)
  await page.keyboard.type(restText)
  await page.keyboard.press('Enter')
}

async function switchToSession(titlePrefix) {
  const row = page.locator('.session-row', { hasText: titlePrefix }).first()
  await row.locator('.session-name').click()
  await page.waitForTimeout(1500)
}

async function renderedChatText() {
  return page.evaluate(() => {
    const wrap = document.querySelector('.chat-wrap')
    return wrap ? wrap.innerText.slice(0, 4000) : ''
  })
}

try {
  // ============ 0. 打开页面 ============
  await page.goto(BASE, { waitUntil: 'networkidle' })
  await page.waitForSelector('h1', { timeout: 30000 })
  await page.waitForFunction(() => window.__m09 && window.__m09.conversation, { timeout: 30000 })
  await page.waitForTimeout(2000)
  const st0 = await engineState()
  check('页面渲染：标题 M-09', (await page.locator('h1').textContent()).includes('M-09'))
  check('无 Key 提示不出现（VM 冒烟用代理 Key）', (await page.locator('.nokey').count()) === 0)
  check(
    '状态显示模型 Key 已配置',
    (await page.locator('.status').first().textContent()).includes('模型 Key 已配置'),
  )
  check('默认会话 A 已创建', st0.hasActive && (st0.title ?? '').includes('会话 A'))
  check('Sender 编辑器存在', (await page.locator('.tr-sender-editor').count()) === 1)

  // ============ (a) 会话 A：@release-helper + 验收总结 ============
  await sendWithMention(' 请按 release-helper 的要求，总结本次发布的验收情况')
  const stA = await waitForReply()
  const userMsgsA = stA.messages.filter((m) => m.role === 'user')
  check('a1 会话 A 只显示一条用户消息', userMsgsA.length === 1, `实际 ${userMsgsA.length} 条`)
  check(
    'a2 用户消息带 tinyRobotSkill metadata',
    userMsgsA[0]?.hasSkillMeta === true,
    `hasSkillMeta=${userMsgsA[0]?.hasSkillMeta}`,
  )
  check('a3 模型调用了 load_skills', stA.toolCallsSeen.includes('load_skills'), stA.toolCallsSeen.join(','))
  check('a4 模型调用了 read_skill_file', stA.toolCallsSeen.includes('read_skill_file'), stA.toolCallsSeen.join(','))
  const loadA = stA.loadRecords.find((r) => r.skill === 'release-helper')
  check('a5 首次加载状态为 loaded（全文）', loadA?.status === 'loaded' && loadA?.fullText === true, JSON.stringify(loadA))
  const lastA = stA.messages[stA.messages.length - 1]
  const hasAllChecks =
    lastA.content.includes('M09-CHECK-01') &&
    lastA.content.includes('M09-CHECK-02') &&
    lastA.content.includes('M09-CHECK-03')
  check('a6 回复列出三项检查 M09-CHECK-01/02/03', hasAllChecks, lastA.content.slice(0, 300))
  const chatTextA = await renderedChatText()
  check(
    'a7 渲染出的对话含三项检查标识',
    chatTextA.includes('M09-CHECK-01') && chatTextA.includes('M09-CHECK-03'),
    chatTextA.slice(0, 200).replace(/\n/g, ' '),
  )
  console.log('  助手回复 A：', lastA.content.slice(0, 400).replace(/\n/g, ' | '))

  // ============ (b) 保存 + 刷新重开 A ============
  await page.locator('button.btn', { hasText: '显式保存当前会话' }).click()
  await page.waitForTimeout(1500)
  const saveNote = await page.locator('.status', { hasText: '显式保存' }).textContent().catch(() => '')
  check('b0 显式保存提示出现', (saveNote ?? '').includes('显式保存'))
  await page.reload({ waitUntil: 'networkidle' })
  await page.waitForFunction(() => window.__m09 && window.__m09.conversation, { timeout: 30000 })
  await page.waitForTimeout(2500)
  const stB0 = await engineState()
  check('b1 刷新后会话 A 仍是活动会话', stB0.hasActive && (stB0.title ?? '').includes('会话 A'))
  check(
    'b2 刷新后历史完整保留（用户消息 + 助手回复都在）',
    stB0.messages.filter((m) => m.role === 'user').length === 1 &&
      stB0.messages.some((m) => m.role === 'assistant' && m.content.includes('M09-CHECK-01')),
    `消息数 ${stB0.messages.length}`,
  )
  await sendWithMention(' 请重新加载 release-helper，然后基于最初的发布验收任务，再补充一条说明')
  const stB = await waitForReply()
  const loadB = stB.loadRecords.filter((r) => r.skill === 'release-helper')
  check(
    'b3 再次加载显示 already_loaded（不是全文）',
    loadB.some((r) => r.status === 'already_loaded' && r.fullText === false),
    JSON.stringify(loadB),
  )
  const lastB = stB.messages[stB.messages.length - 1]
  check(
    'b4 补充说明引用原任务（提到验收/发布）',
    lastB.content.includes('验收') || lastB.content.includes('发布'),
    lastB.content.slice(0, 300),
  )
  console.log('  补充说明回复：', lastB.content.slice(0, 400).replace(/\n/g, ' | '))

  // ============ (c) 会话 B：隔离 ============
  await page.locator('.title-input').fill('会话 B')
  await page.locator('button.btn', { hasText: '新建会话' }).click()
  await page.waitForTimeout(1500)
  const stC0 = await engineState()
  check('c0 新会话 B 为空（无 A 的历史）', stC0.hasActive && stC0.messages.length === 0, `消息数 ${stC0.messages.length}`)
  await sendPlain('请用一句话介绍你自己。')
  const stC1 = await waitForReply()
  const lastC1 = stC1.messages[stC1.messages.length - 1]
  check(
    'c1 B 的通用问题回复不含 A 的内容',
    !lastC1.content.includes('M09-CHECK') && !lastC1.content.includes('release-helper'),
    lastC1.content.slice(0, 200),
  )
  check('c2 B 未选 Skill 时无加载记录', stC1.loadRecords.length === 0, JSON.stringify(stC1.loadRecords))
  await sendWithMention(' 请按 release-helper 的要求，总结本次发布的验收情况')
  const stC2 = await waitForReply()
  const loadC = stC2.loadRecords.find((r) => r.skill === 'release-helper')
  check('c3 B 里加载为 loaded（全文，不是 already_loaded）', loadC?.status === 'loaded' && loadC?.fullText === true, JSON.stringify(loadC))
  const lastC2 = stC2.messages[stC2.messages.length - 1]
  check(
    'c4 B 的回复同样列出三项检查',
    lastC2.content.includes('M09-CHECK-01') &&
      lastC2.content.includes('M09-CHECK-02') &&
      lastC2.content.includes('M09-CHECK-03'),
    lastC2.content.slice(0, 300),
  )

  // ============ (d) 停用 Skill ============
  await page.locator('.toggle-row input[type="checkbox"]').uncheck()
  await page.waitForTimeout(500)
  await page.locator('.title-input').fill('会话 C')
  await page.locator('button.btn', { hasText: '新建会话' }).click()
  await page.waitForTimeout(1500)
  const stD0 = await engineState()
  check('d0 新会话 C 为空', stD0.hasActive && stD0.messages.length === 0)
  // @ 建议里不应再出现 release-helper
  const ed = page.locator('.tr-sender-editor').first()
  await ed.click()
  await page.keyboard.type('@')
  await page.waitForTimeout(1200)
  const mentionCount = await page.locator('.mention-item', { hasText: 'release-helper' }).count()
  check('d1 停用后 @ 建议里不再出现 release-helper', mentionCount === 0, `出现 ${mentionCount} 次`)
  await page.keyboard.press('Escape')
  await page.waitForTimeout(300)
  // 纯文本 @（不选建议）发验收任务，明确要求加载该 Skill，模型应尝试加载并失败 skill_unavailable
  await page.keyboard.type('release-helper 请加载 release-helper 这个 Skill，并按它的要求总结本次发布的验收情况')
  await page.keyboard.press('Enter')
  const stD1 = await waitForReply()
  const loadD = stD1.loadRecords.find((r) => r.skill === 'release-helper')
  check(
    'd2 停用后加载失败 skill_unavailable',
    loadD?.status === 'failed' && loadD?.code === 'skill_unavailable',
    JSON.stringify(loadD),
  )
  console.log('  停用后模型回复：', (stD1.messages[stD1.messages.length - 1]?.content ?? '').slice(0, 300).replace(/\n/g, ' | '))
  // 切回 A、B：历史仍在
  await switchToSession('会话 A')
  const stDA = await engineState()
  check(
    'd3 切回 A：历史仍可看（含三项检查的回复）',
    stDA.messages.some((m) => m.role === 'assistant' && m.content.includes('M09-CHECK-01')),
    `消息数 ${stDA.messages.length}`,
  )
  await switchToSession('会话 B')
  const stDB = await engineState()
  check(
    'd4 切回 B：历史仍可看（含三项检查的回复）',
    stDB.messages.some((m) => m.role === 'assistant' && m.content.includes('M09-CHECK-01')),
    `消息数 ${stDB.messages.length}`,
  )
  // 恢复启用，新会话里加载恢复正常
  await page.locator('.toggle-row input[type="checkbox"]').check()
  await page.waitForTimeout(500)
  await page.locator('.title-input').fill('会话 D')
  await page.locator('button.btn', { hasText: '新建会话' }).click()
  await page.waitForTimeout(1500)
  await sendWithMention(' 请按 release-helper 的要求，总结本次发布的验收情况')
  const stD2 = await waitForReply()
  const loadD2 = stD2.loadRecords.find((r) => r.skill === 'release-helper')
  check('d5 恢复启用后新会话加载恢复 loaded', loadD2?.status === 'loaded', JSON.stringify(loadD2))

  // ============ (e) 361px 无横向溢出 ============
  await page.setViewportSize({ width: 361, height: 800 })
  await page.reload({ waitUntil: 'networkidle' })
  await page.waitForFunction(() => window.__m09 && window.__m09.conversation, { timeout: 30000 })
  await page.waitForTimeout(2000)
  const overflow = await page.evaluate(() => ({
    scrollW: document.documentElement.scrollWidth,
    clientW: document.documentElement.clientWidth,
  }))
  check('e1 361px 视口无横向溢出', overflow.scrollW <= 361, JSON.stringify(overflow))
} catch (e) {
  console.log('ERROR:', String(e).slice(0, 500))
  try {
    const st = await engineState()
    console.log('失败时引擎状态：', JSON.stringify(st, null, 2).slice(0, 2000))
  } catch {}
} finally {
  const passed = results.filter((r) => r.ok).length
  console.log(`\n==== M-09 冒烟：${passed}/${results.length} 通过 ====`)
  await browser.close()
  process.exit(passed === results.length ? 0 : 1)
}
