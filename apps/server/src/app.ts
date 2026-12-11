import { Hono } from 'hono'
import { serveStatic } from '@hono/node-server/serve-static'
import { createNodeWebSocket } from '@hono/node-ws'
import { Ping, Pong, BusinessEvent, ErrorResponse, routes } from '@xpaper/shared'
import { Agents } from './agents/queue.ts'
import { Connections, providerRoutes } from './agents/providers.ts'
import { database } from './db/store.ts'
import { Fault, now, type Emit } from './http.ts'
import { Ingest } from './ingest/ingest.ts'
import { acquireDataDirLock, type DataDirLock, type LockMode } from './ingest/lock.ts'
import { storagePaths } from './ingest/storage.ts'
import { library } from './routes/library.ts'
import { notes } from './routes/notes.ts'
import { collaboration } from './routes/collaboration.ts'
import { referenceRoutes } from './routes/references.ts'
import { bibliographyRoutes } from './routes/bibliography.ts'
import { backupRoutes } from './routes/backups.ts'
import { reader } from './routes/reader.ts'
import { maintenance, services } from './routes/services.ts'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const denied = (code: string, message: string) => Response.json({ error: { code, message, details: {} } }, { status: 403 })
export const port = Number(process.env.XPAPER_PORT) || 8787
const webPort = Number(process.env.XPAPER_WEB_PORT) || 5180
export function createApp(options: { dataDir?: string; webDir?: string; dev?: boolean; lock?: boolean; lockMode?: LockMode; onEvent?: (event: BusinessEvent) => void } = {}) {
  const paths = storagePaths(options.dataDir ?? process.env.XPAPER_DATA_DIR ?? './data')
  const dataLock: DataDirLock | undefined = options.lock ? acquireDataDirLock(paths.root, port, options.lockMode ?? 'server') : undefined
  let db: ReturnType<typeof database>
  try {
    db = database(paths.root)
  } catch (error) {
    dataLock?.release()
    throw error
  }
  const app = new Hono()
  const ws = createNodeWebSocket({ app, baseUrl: 'http://127.0.0.1:' + port })
  ws.wss.options.maxPayload = 4096
  const homes = ['127.0.0.1', 'localhost'].map(host => host + ':' + port)
  const origins = new Set(homes.map(host => 'http://' + host))
  if (options.dev) {
    origins.add('http://127.0.0.1:' + webPort)
    origins.add('http://localhost:' + webPort)
  }
  app.use('*', async (c, next) => {
    const host = c.req.header('host')?.toLowerCase()
    const origin = c.req.header('origin')
    if (!host || !homes.includes(host)) return denied('invalid_host', '로컬 앱 주소로 접속해 주세요.')
    if (origin !== undefined && !origins.has(origin)) return denied('invalid_origin', '앱에서 보낸 요청만 허용됩니다.')
    if (['POST', 'PUT', 'PATCH', 'DELETE'].includes(c.req.method) && c.req.header('x-xpaper-csrf') !== '1') {
      return denied('csrf_required', '요청에 X-XPaper-CSRF 헤더가 필요합니다.')
    }
    await next()
  })
  app.onError((error) => {
    const known = error instanceof Fault
    return Response.json(ErrorResponse.parse({ error: {
      code: known ? error.code : 'internal', message: known ? error.message : '처리 중 오류가 발생했습니다.',
      details: known ? error.details : {},
    } }), { status: known ? error.status : 500 })
  })
  app.notFound(() => Response.json({ error: { code: 'not_found', message: '요청한 경로를 찾을 수 없습니다.', details: {} } }, { status: 404 }))
  const emit: Emit = (type, data) => {
    const event = BusinessEvent.parse({ type, ts: now(), data })
    options.onEvent?.(event)
    const frame = JSON.stringify(event)
    for (const client of ws.wss.clients) {
      if (client.readyState !== 1) continue
      if (client.bufferedAmount > 1024 * 1024) client.terminate()
      else client.send(frame, () => {})
    }
  }
  const connections = new Connections(paths.root, db, emit)
  app.get(routes.ws.path, ws.upgradeWebSocket(() => ({
    onOpen(_event, socket) {
      for (const data of connections.loginFrames()) socket.send(JSON.stringify({ type: 'provider.login', ts: now(), data }))
    },
    onMessage(event, socket) {
      try {
        if (typeof event.data !== 'string' || !Ping.safeParse(JSON.parse(event.data)).success) {
          socket.close(1008, 'Invalid control frame')
          return
        }
        socket.send(JSON.stringify(Pong.parse({ type: 'pong' })))
      } catch { socket.close(1008, 'Invalid control frame') }
    },
  }), { onError: () => {} }))
  const agents = new Agents(db, connections, emit)
  const ingest = new Ingest(db, paths, emit)
  maintenance(db, paths)
  library(app, db, paths, ingest, agents, emit)
  reader(app, db, agents, emit)
  notes(app, db)
  collaboration(app, db, emit)
  referenceRoutes(app, db)
  bibliographyRoutes(app)
  const closeBackups = backupRoutes(app, paths.root)
  services(app, db, paths, agents, connections, dataLock?.info.instance_id ?? null)
  providerRoutes(app, connections)
  const webDir = options.webDir ?? fileURLToPath(new URL('../../web/dist/', import.meta.url))
  if (existsSync(join(webDir, 'index.html'))) {
    app.get('/api/*', c => c.notFound())
    app.get('*', serveStatic({ root: webDir }))
    app.get('*', async (c, next) => {
      if (!c.req.header('accept')?.includes('text/html')) return c.notFound()
      return serveStatic({ path: join(webDir, 'index.html') })(c, next)
    })
  }
  const cleanup = setInterval(() => {
    try { maintenance(db, paths) } catch { /* try again at the next interval */ }
  }, 10 * 60_000)
  cleanup.unref()
  ingest.pump()

  return { app, ws, db, close() {
    clearInterval(cleanup)
    for (const client of ws.wss.clients) client.terminate()
    ingest.stop()
    agents.close()
    connections.close()
    closeBackups()
    db.close()
    dataLock?.release()
  } }
}
