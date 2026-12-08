// Probe the M-07 test MCP server with a real MCP client (SDK): initialize,
// tools/list, tools/call get-test-record for M07-TEST-001 and for a bad id.
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'

const url = new URL('http://127.0.0.1:8931/mcp')
const client = new Client({ name: 'm07-probe', version: '1.0.0' }, { capabilities: {} })
await client.connect(new StreamableHTTPClientTransport(url))
console.log('connected')

const tools = await client.listTools()
console.log('TOOLS:', JSON.stringify(tools.tools.map((t) => t.name)))

const ok = await client.callTool({ name: 'get-test-record', arguments: { recordId: 'M07-TEST-001' } })
console.log('CALL M07-TEST-001:', JSON.stringify(ok.content, null, 1).slice(0, 500))

const bad = await client.callTool({ name: 'get-test-record', arguments: { recordId: 'NOPE-999' } })
console.log('CALL NOPE-999 isError:', bad.isError, 'text:', JSON.stringify(bad.content))

await client.close()
console.log('PROBE DONE')
