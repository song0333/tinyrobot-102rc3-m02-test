import vue from '@vitejs/plugin-vue'
import { createRequire } from 'node:module'
import { defineConfig, type Plugin } from 'vite'

// vite-plugin-monaco-editor 是 CJS（exports.default = fn），
// ESM 默认导入在 Vite 配置加载时拿到的是整个 exports 对象，
// 这里用 createRequire 直接取 .default。
const require = createRequire(import.meta.url)
const { default: monacoEditorPlugin } = require('vite-plugin-monaco-editor') as {
  default: (options: { languageWorkers: string[] }) => Plugin
}

const monacoPlugin = monacoEditorPlugin({
  languageWorkers: ['editorWorkerService', 'typescript'],
})

// https://vite.dev/config/
export default defineConfig({
  plugins: [
    vue(),
    // 打包 Monaco workers（editor + typescript）；插件自动配置 MonacoEnvironment
    monacoPlugin,
  ],
})
