// Mock 模型服务（仅供 M-02 测试用，无真实模型、无 API Key）。
// 实现 OpenAI 兼容的 /chat/completions 接口（SSE 流式 + 非流式），
// 返回 canned 解释；回复内容会引用用户消息里贴出的选中代码，
// 以证明助手确实作用于所选代码。回复开头统一标注 [测试 Mock 回复]。

function extractCode(text) {
  const m = text.match(/```(?:ts|typescript|js|javascript)?\n([\s\S]*?)```/)
  return m ? m[1].trim() : ''
}

function functionName(code) {
  const m =
    code.match(/function\s+([A-Za-z_$][\w$]*)/) ||
    code.match(/const\s+([A-Za-z_$][\w$]*)\s*=/) ||
    code.match(/([A-Za-z_$][\w$]*)\s*=\s*\(/)
  return m ? m[1] : ''
}

function buildReply(text) {
  const code = extractCode(text)
  // 关键词只在“问题部分”（代码块之前）检测，避免代码内容本身触发分支
  const questionPart = text.split('```')[0]
  const head = '[测试 Mock 回复]（Mock 模型，非真实模型回答）\n\n'

  if (code) {
    const lines = code.split('\n').length
    const name = functionName(code) || '这段代码'
    const firstLine = code.split('\n')[0].trim()
    let body = `你选中的代码共 ${lines} 行，首行是：\`${firstLine}\`。\n\n`
    if (/leading/i.test(questionPart) || /trailing/i.test(questionPart)) {
      body +=
        '关于 leading / trailing：leading 为 true 时，首次调用会立即执行一次（前缘触发）；trailing 为 true 时，会在最后一次调用后等待 wait 毫秒再补执行一次（后缘触发）。两者可以同时开，也可以只开一个；如果两个都关掉，这次调用就永远不会执行。\n'
    } else if (/cancel/i.test(questionPart)) {
      body +=
        'cancel 的实现：调用时先清掉还没触发的 timer（clearTimeout），再把 lastArgs 和 hasPendingCall 复位。这样即使之前有待执行的调用，也会被丢弃，不会再执行。\n'
    } else if (/wait/.test(questionPart) && /0/.test(questionPart)) {
      body +=
        'wait 改成 0 时，setTimeout(..., 0) 会把执行推迟到当前任务之后（宏任务），连续调用仍会被合并——只有最后一次调用的参数会被执行，leading 为 true 时首次调用仍立即执行。\n'
    } else if (/改进/.test(questionPart)) {
      body +=
        '可以改进的地方：1）现在没有 maxWait（最长等待）机制，持续高频调用会让执行无限推迟；2）没有返回 Promise，调用方拿不到执行结果；3）leading 触发后 trailing 的语义需要按需确认。\n'
    } else {
      body += `这段代码实现了一个 debounce（防抖）函数${name === '这段代码' ? '' : `（${name}）`}：把一段时间内连续触发的调用合并成一次执行。核心是 timer + lastArgs：每次调用先记下最新参数并清掉旧定时器，再起一个 wait 毫秒的定时器；定时器触发时才真正执行 fn。leading 控制首次是否立即执行，trailing 控制末次后是否补执行，cancel 可以丢弃待执行的调用。\n`
    }
    return head + body
  }

  if (/leading|trailing/.test(text)) {
    return (
      head +
      'leading 为 true 时首次调用立即执行一次；trailing 为 true 时在最后一次调用后等待 wait 毫秒再补执行一次。两者可同时开，也可只开一个；都关掉则调用永远不会执行。'
    )
  }
  if (/cancel/.test(text)) {
    return (
      head +
      'cancel 会清掉还没触发的 timer，并把 lastArgs 和 hasPendingCall 复位，让待执行的调用被丢弃。'
    )
  }
  if (/debounce|防抖/.test(text)) {
    return (
      head +
      'debounce（防抖）是把一段时间内连续触发的调用合并成一次执行：每次调用先清掉旧定时器，再起一个 wait 毫秒的定时器，定时器触发时才真正执行 fn。'
    )
  }
  return head + `收到你的问题：“${text.slice(0, 120)}”。这是 Mock 模型的固定回复：请先在编辑器里选中一段代码，再点“解释选中代码”，助手会针对所选代码作答；也可以点上方推荐问题试试。`
}

function chunk(id, model, delta, finishReason) {
  return {
    id,
    object: 'chat.completion.chunk',
    created: Math.floor(Date.now() / 1000),
    model,
    choices: [{ index: 0, delta, finish_reason: finishReason }],
  }
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

export default async function handler(req, res) {
  if (req.method !== 'POST') {
    res.status(405).json({ error: 'Method not allowed' })
    return
  }
  let body = req.body
  if (typeof body === 'string') {
    try {
      body = JSON.parse(body)
    } catch {
      body = {}
    }
  }
  const messages = Array.isArray(body?.messages) ? body.messages : []
  const lastUser = [...messages].reverse().find((m) => m && m.role === 'user')
  const text =
    typeof lastUser?.content === 'string'
      ? lastUser.content
      : Array.isArray(lastUser?.content)
        ? lastUser.content.map((p) => p?.text || '').join('')
        : ''
  const reply = buildReply(text)
  const model = 'mock-test-model'

  if (body?.stream === false) {
    res.status(200).json({
      id: `chatcmpl-mock-${Date.now()}`,
      object: 'chat.completion',
      created: Math.floor(Date.now() / 1000),
      model,
      choices: [
        { index: 0, message: { role: 'assistant', content: reply }, finish_reason: 'stop' },
      ],
    })
    return
  }

  res.writeHead(200, {
    'Content-Type': 'text/event-stream',
    'Cache-Control': 'no-cache',
    Connection: 'keep-alive',
  })
  const id = `chatcmpl-mock-${Date.now()}`
  res.write(`data: ${JSON.stringify(chunk(id, model, { role: 'assistant', content: '' }, null))}\n\n`)
  for (let i = 0; i < reply.length; i += 3) {
    res.write(`data: ${JSON.stringify(chunk(id, model, { content: reply.slice(i, i + 3) }, null))}\n\n`)
    await sleep(20)
  }
  res.write(`data: ${JSON.stringify(chunk(id, model, {}, 'stop'))}\n\n`)
  res.write('data: [DONE]\n\n')
  res.end()
}
