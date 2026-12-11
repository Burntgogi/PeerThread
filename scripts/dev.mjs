import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { createRequire } from 'node:module'
import { resolve } from 'node:path'

const [major, minor] = process.version.replace(/^v/u, '').split('.').map(Number)
if (major < 22 || (major === 22 && minor < 19)) {
  console.error(`X_paper는 Node.js 22.19 이상이 필요합니다. 현재 버전: ${process.version}`)
  console.error('진단 실행: npm run doctor')
  process.exit(1)
}

const apiPort = Number(process.env.XPAPER_PORT) || 8787
const webPort = Number(process.env.XPAPER_WEB_PORT) || 5180
const dataDir = resolve(process.env.XPAPER_DATA_DIR ?? './data')
console.log(`X_paper 개발 모드 시작 — API http://127.0.0.1:${apiPort} · 화면 http://127.0.0.1:${webPort}`)
console.log(`데이터 폴더: ${dataDir}`)

const require = createRequire(import.meta.url)
const children = []
function start(args, cwd = process.cwd()) {
  const child = spawn(process.execPath, args, { cwd, stdio: 'inherit' })
  children.push(child)
  child.once('exit', code => stop(code ?? 1))
}
let stopping = false
function stop(code) {
  if (stopping) return
  stopping = true
  for (const child of children) child.kill()
  process.exitCode = code
}
process.on('SIGINT', () => stop(0))
process.on('SIGTERM', () => stop(0))
start([require.resolve('tsx/cli'), 'watch', 'apps/server/src/main.ts', '--dev'])
if (existsSync('apps/web/package.json')) {
  const webRequire = createRequire(resolve('apps/web/package.json'))
  start([resolve(webRequire.resolve('vite/package.json'), '../bin/vite.js')], resolve('apps/web'))
}
