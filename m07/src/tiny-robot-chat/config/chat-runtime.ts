import type { ChatMcpServers, ChatProviderConfig } from '@opentiny/tiny-robot-chat'
import { IconBailian, IconDeepseek } from '@opentiny/tiny-robot-svgs'

const reasoningFields: ChatProviderConfig['models'][number]['features'] = [
  {
    key: 'reasoning',
    label: '思考强度',
    type: 'select',
    defaultValue: 'off',
    options: [
      { value: 'off', label: '关闭' },
      { value: 'low', label: '低' },
      { value: 'high', label: '高' },
      { value: 'max', label: '最高' },
    ],
  },
]
const qwenFields: ChatProviderConfig['models'][number]['features'] = [
  ...reasoningFields,
  { key: 'search', label: '联网搜索', type: 'switch' },
]

export interface McpExample {
  id: string
  title: string
  request: string
}

export const mcpExamples: McpExample[] = [
  { id: 'weather', title: '查询北京天气', request: '查询北京今天的天气，并给出出行建议' },
  { id: 'coffee', title: '查询附近咖啡店', request: '查询我附近的咖啡店，并按距离排序' },
  { id: 'exchange-rate', title: '获取当前汇率', request: '查询人民币兑美元的当前汇率' },
]

export const mcpServers: ChatMcpServers = [
  {
    id: 'm07-test-mcp',
    name: 'M-07 测试 MCP',
    description: 'M-07 测试用远程 MCP 服务，提供测试记录查询工具 get-test-record（M07-TEST-001 返回一条固定测试记录）。',
    baseUrl: '/test-mcp',
    installed: true,
  },
]

export const modelProviders: ChatProviderConfig[] = [
  {
    type: 'qwen',
    label: 'DashScope',
    // 本地运行默认直连 DashScope；只有需要走代理时才设 VITE_QWEN_API_URL。
    apiUrl: import.meta.env.VITE_QWEN_API_URL?.trim() || 'https://dashscope.aliyuncs.com/compatible-mode/v1',
    apiKey: import.meta.env.VITE_ALIYUN_DASHSCOPE_KEY?.trim(),
    models: [
      {
        id: 'qwen3.8-flash',
        label: 'Qwen3.8 Flash',
        icon: IconBailian,
        features: qwenFields,
      },
      {
        id: 'qwen4-max',
        label: 'Qwen4 Max',
        icon: IconBailian,
        features: qwenFields,
      },
    ],
  },
  {
    type: 'deepseek',
    apiUrl: import.meta.env.VITE_DEEPSEEK_API_URL?.trim() || undefined,
    apiKey: import.meta.env.VITE_DEEPSEEK_API_KEY?.trim(),
    models: [
      {
        id: 'deepseek-v4-flash',
        label: 'DeepSeek V4 Flash',
        icon: IconDeepseek,
        features: reasoningFields,
      },
      {
        id: 'deepseek-v4-pro',
        label: 'DeepSeek V4 Pro',
        icon: IconDeepseek,
        features: reasoningFields,
      },
    ],
  },
]
