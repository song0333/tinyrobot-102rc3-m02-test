// Mock 远程推荐服务（仅供 M-02 测试用，无真实后端）。
// GET /api/recommend -> 200 { questions: [...] }
// GET /api/recommend?fail=1 -> 500 { error: { code, message } }（模拟服务故障）

const QUESTIONS = [
  {
    id: 'q-leading-trailing',
    label: 'leading 和 trailing 的区别',
    question: '这段 debounce 代码里 leading 和 trailing 有什么区别？',
  },
  {
    id: 'q-cancel',
    label: 'cancel 是怎么实现的',
    question: '解释一下 cancel 方法是怎么实现的',
  },
  {
    id: 'q-wait-zero',
    label: 'wait 改成 0 会怎样',
    question: '如果把 wait 改成 0 会发生什么？',
  },
  {
    id: 'q-improve',
    label: '这段代码能怎么改进',
    question: '这段代码有什么可以改进的地方？',
  },
]

export default function handler(req, res) {
  if (req.method !== 'GET') {
    res.status(405).json({ error: { code: 'METHOD_NOT_ALLOWED', message: '仅支持 GET' } })
    return
  }
  const url = new URL(req.url || '/api/recommend', 'http://localhost')
  if (url.searchParams.get('fail') === '1') {
    res.status(500).json({
      error: {
        code: 'RECOMMEND_SERVICE_UNAVAILABLE',
        message: '推荐服务暂时不可用（模拟故障）',
      },
    })
    return
  }
  res.status(200).json({ questions: QUESTIONS })
}
