// M-09 部署脚本（本地用，不部署）：把源码内联成 Vercel create_deployment 参数。
// 用法：node deploy-m09.mjs   → 写 /tmp/m09-deploy-args.json，并调用 vercel wrapper 部署。
import { readFileSync, writeFileSync } from 'node:fs'
import { execFileSync } from 'node:child_process'

const FILES = [
  'package.json',
  'index.html',
  'vite.config.ts',
  'vercel.json',
  'tsconfig.json',
  'tsconfig.app.json',
  'tsconfig.node.json',
  'src/App.vue',
  'src/main.ts',
  'src/style.css',
  'src/sample-code.ts',
  'src/vite-env.d.ts',
  'src/router/index.ts',
  'src/views/M02View.vue',
  'src/views/M04View.vue',
  'src/views/M11View.vue',
  'src/views/M09View.vue',
  'public/favicon.svg',
  'public/icons.svg',
  'api/recommend.js',
  'api/chat/completions.js',
]

const files = FILES.map((file) => ({
  file,
  data: readFileSync(file, 'utf8'),
  encoding: 'utf-8',
}))

const args = {
  slug: 'song-liis-projects',
  requestBody: {
    name: 'tinyrobot-102rc3-m02-test',
    target: 'production',
    projectSettings: {
      framework: 'vite',
      installCommand: 'npm install',
      buildCommand: 'npm run build',
    },
    files,
  },
}

const outPath = '/tmp/m09-deploy-args.json'
writeFileSync(outPath, JSON.stringify(args))
console.log(`wrote ${outPath} (${JSON.stringify(args).length} bytes, ${files.length} files)`)

const result = execFileSync(
  '/opt/hatch/bin/vercel',
  ['call-tool', '--name', 'create_deployment', '--arguments-json', JSON.stringify(args)],
  { encoding: 'utf8', maxBuffer: 10 * 1024 * 1024 },
)
console.log(result)
