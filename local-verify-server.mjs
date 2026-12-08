// 本地验证服务器：模拟 Vercel（静态 dist + api 函数），仅用于本地测试，不部署。
import http from 'node:http'
import { readFile } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const distDir = path.join(__dirname, 'dist')
const recommend = (await import('./api/recommend.js')).default
const mockChat = (await import('./api/chat/completions.js')).default

const MIME = {
  '.html': 'text/html',
  '.js': 'text/javascript',
  '.css': 'text/css',
  '.json': 'application/json',
  '.svg': 'image/svg+xml',
  '.ttf': 'font/ttf',
  '.jpg': 'image/jpeg',
  '.png': 'image/png',
}

function wrapRes(res) {
  // 给原生 Node res 补上 Vercel serverless 的 Express 风格辅助方法
  res.status = (code) => {
    res.statusCode = code
    return res
  }
  res.json = (obj) => {
    const body = JSON.stringify(obj)
    res.setHeader('Content-Type', 'application/json')
    res.end(body)
    return res
  }
  return res
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url || '/', 'http://localhost')
  if (url.pathname === '/api/recommend') {
    await recommend({ method: req.method, url: req.url }, wrapRes(res))
    return
  }
  if (url.pathname === '/api/chat/completions') {
    let body = ''
    req.on('data', (c) => (body += c))
    req.on('end', async () => {
      await mockChat({ method: req.method, body }, wrapRes(res))
    })
    return
  }
  let filePath = path.join(distDir, url.pathname === '/' ? 'index.html' : url.pathname)
  if (!existsSync(filePath) || !filePath.startsWith(distDir)) {
    filePath = path.join(distDir, 'index.html')
  }
  try {
    const data = await readFile(filePath)
    res.writeHead(200, { 'Content-Type': MIME[path.extname(filePath)] || 'application/octet-stream' })
    res.end(data)
  } catch {
    res.writeHead(404)
    res.end('not found')
  }
})

server.listen(5197, () => console.log('local verify server on http://127.0.0.1:5197'))
