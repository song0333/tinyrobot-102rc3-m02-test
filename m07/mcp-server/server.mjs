// M-07 test MCP server — minimal local Streamable HTTP MCP server (stateless).
// Exposes exactly ONE tool: get-test-record.
//   get-test-record({ recordId }) -> fixed JSON for 'M07-TEST-001', not-found error otherwise.
// Listens on 127.0.0.1:8931, path /mcp. Reached by the browser via the static
// server's same-origin proxy /test-mcp -> http://127.0.0.1:8931/mcp.
// Run: node server.mjs  (from this directory)
// Stop: Ctrl-C / kill the process (this is the M-07 item-3 "disconnect" step).
import http from 'node:http'
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js'
import { z } from 'zod'

const PORT = 8931
const HOST = '127.0.0.1'

const TEST_RECORD = {
  id: 'M07-TEST-001',
  title: 'M-07 测试记录',
  status: 'active',
  owner: 'm07-test',
  summary: '这是一条由本地测试 MCP 服务器返回的固定测试记录，用于核对远程工具调用。',
  checks: ['记录编号 M07-TEST-001', '标题 M-07 测试记录', '状态 active'],
}

function createServer() {
  const server = new McpServer({ name: 'm07-test-mcp', version: '1.0.0' })
  server.registerTool(
    'get-test-record',
    {
      title: '查询测试记录',
      description: '根据记录编号查询一条测试记录。传入 M07-TEST-001 可得到一条固定测试记录；其他编号返回未找到。',
      inputSchema: {
        recordId: z.string().describe('测试记录编号，例如 M07-TEST-001'),
      },
    },
    async ({ recordId }) => {
      if (recordId === 'M07-TEST-001') {
        return {
          content: [{ type: 'text', text: JSON.stringify(TEST_RECORD, null, 2) }],
        }
      }
      return {
        content: [{ type: 'text', text: `未找到测试记录：${recordId}` }],
        isError: true,
      }
    },
  )
  return server
}

const httpServer = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${HOST}:${PORT}`)
  if (url.pathname !== '/mcp') {
    res.writeHead(404, { 'content-type': 'text/plain' })
    res.end('not found (use /mcp)')
    return
  }
  // Stateless: a fresh server + transport per request, no session tracking.
  const server = createServer()
  const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined })
  res.on('close', () => {
    transport.close().catch(() => {})
    server.close().catch(() => {})
  })
  try {
    await server.connect(transport)
    await transport.handleRequest(req, res)
  } catch (e) {
    console.error('handleRequest error:', e)
    if (!res.headersSent) {
      res.writeHead(500, { 'content-type': 'text/plain' })
      res.end(`mcp error: ${e.message}`)
    }
  }
})

httpServer.listen(PORT, HOST, () => {
  console.log(`M-07 test MCP server listening on http://${HOST}:${PORT}/mcp`)
  console.log('tool: get-test-record({ recordId }) — M07-TEST-001 returns a fixed JSON record')
})
