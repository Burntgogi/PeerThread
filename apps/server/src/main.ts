import { spawn } from 'node:child_process'
import { createServer } from 'node:http'
import { resolve } from 'node:path'
import { getRequestListener } from '@hono/node-server'
import { createApp, port } from './app.ts'
import { DataDirLockError, inspectDataDirLock } from './ingest/lock.ts'

const dataDir = resolve(process.env.XPAPER_DATA_DIR ?? './data')
const shouldOpenBrowser =
  process.argv.includes('--open') ||
  process.env.XPAPER_OPEN_BROWSER === '1' ||
  process.env.XPAPER_OPEN_BROWSER === 'true'

function openBrowser(targetPort: number) {
  if (!Number.isSafeInteger(targetPort) || targetPort <= 0 || targetPort > 65535) return
  const url = `http://127.0.0.1:${targetPort}`
  try {
    const child =
      process.platform === 'win32'
        ? spawn('cmd.exe', ['/d', '/c', 'start', '', url], { detached: true, stdio: 'ignore', windowsHide: true })
        : process.platform === 'darwin'
          ? spawn('open', [url], { detached: true, stdio: 'ignore' })
          : spawn('xdg-open', [url], { detached: true, stdio: 'ignore' })
    child.on('error', () => {})
    child.unref()
  } catch { /* non-fatal when running headless */ }
}

let instance: ReturnType<typeof createApp> | undefined
let closing = false
const server = createServer({ requestTimeout: 180_000 }, getRequestListener(
  (request, bindings) => instance?.app.fetch(request, bindings) ?? new Response(null, { status: 503 }),
  { overrideGlobalObjects: false },
))
function close() {
  if (closing) return
  closing = true
  for (const client of instance?.ws.wss.clients ?? []) client.terminate()
  server.close(() => instance?.close())
  server.closeAllConnections()
}
server.once('error', (error: NodeJS.ErrnoException) => {
  if (error.code === 'EADDRINUSE') {
    if (shouldOpenBrowser) {
      const current = inspectDataDirLock(dataDir)
      if (current.active && current.holder?.mode === 'server' && current.holder.port === port) {
        console.log(`PeerThread가 이미 실행 중입니다: http://127.0.0.1:${port}`)
        console.log('브라우저에서 실행 중인 화면을 엽니다.')
        openBrowser(port)
        close()
        return
      }
    }
    console.error(`PeerThread 서버를 시작할 수 없습니다: 포트 ${port}이(가) 이미 사용 중입니다.`)
    console.error(`다른 포트로 실행하려면 XPAPER_PORT 환경 변수를 변경하세요 (예: XPAPER_PORT=8788).`)
  } else {
    console.error(`PeerThread 서버를 시작할 수 없습니다 (포트 ${port}): ${error.code ?? error.message}`)
  }
  console.error('환경 진단을 실행하려면: npm run doctor')
  close()
  process.exitCode = 1
})
server.listen(port, '127.0.0.1', () => {
  try {
    // Acquire the data directory lock before opening SQLite so a second instance on another port
    // cannot interrupt active agent jobs or touch the same library.
    instance = createApp({ dataDir, dev: process.argv.includes('--dev'), lock: true })
    instance.ws.injectWebSocket(server)
    const url = `http://127.0.0.1:${port}`
    console.log(`PeerThread ${url}`)
    console.log(`데이터 폴더: ${dataDir}`)
    console.log('종료하려면 이 창을 닫거나 Ctrl+C를 누르세요.')
    if (shouldOpenBrowser) openBrowser(port)
  } catch (error) {
    if (error instanceof DataDirLockError) {
      if (shouldOpenBrowser && error.holder?.mode === 'server' && error.holder.port > 0) {
        console.log(`PeerThread가 이미 실행 중입니다: http://127.0.0.1:${error.holder.port}`)
        console.log('브라우저에서 실행 중인 화면을 엽니다.')
        openBrowser(error.holder.port)
        close()
        return
      }
      console.error(`PeerThread 서버를 시작할 수 없습니다: ${error.message}`)
      console.error(`같은 서재를 두 프로세스에서 동시에 열 수 없습니다. 별도 서재를 쓰려면 XPAPER_DATA_DIR를 다르게 지정하세요.`)
    } else {
      const code = (error as NodeJS.ErrnoException)?.code
      const detail = error instanceof Error ? error.message : String(error)
      console.error(`PeerThread 서버를 시작할 수 없습니다 (${code ? `${code}: ` : ''}${detail}).`)
      console.error(`데이터 폴더(${dataDir}) 권한과 Node/SQLite 환경을 확인하세요. 진단: npm run doctor`)
    }
    close()
    process.exitCode = 1
  }
})
process.once('SIGINT', close)
process.once('SIGTERM', close)
