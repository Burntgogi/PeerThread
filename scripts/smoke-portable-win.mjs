import { execFileSync, spawn } from 'node:child_process'
import { existsSync, mkdirSync, rmSync } from 'node:fs'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { basename, join, resolve } from 'node:path'

function getFreePort() {
  return new Promise((resolvePort, rejectPort) => {
    const server = createServer()
    server.once('error', rejectPort)
    server.listen(0, '127.0.0.1', () => {
      const address = server.address()
      const freePort = typeof address === 'object' && address ? address.port : 18787
      server.close(() => resolvePort(freePort))
    })
  })
}

async function waitForStatus(baseUrl, timeoutMs = 15_000) {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    try {
      const res = await fetch(`${baseUrl}/api/status`)
      if (res.ok) return await res.json()
    } catch { /* retry until listening */ }
    await new Promise(r => setTimeout(r, 250))
  }
  throw new Error(`Timed out waiting for ${baseUrl}/api/status`)
}

async function waitForSampleReady(baseUrl, paperId, timeoutMs = 20_000) {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    const res = await fetch(`${baseUrl}/api/papers/${paperId}`)
    if (res.ok) {
      const data = await res.json()
      const paper = data.paper ?? data
      if (paper.status === 'ready') return paper
      if (paper.status === 'failed') {
        throw new Error(`Sample paper ingest failed: ${JSON.stringify(paper)}`)
      }
    }
    await new Promise(r => setTimeout(r, 250))
  }
  throw new Error(`Timed out waiting for sample paper ${paperId} to become ready`)
}

async function main() {
  const zipArg = process.argv[2]
  if (!zipArg) {
    throw new Error('Usage: node scripts/smoke-portable-win.mjs <path-to-portable-zip>')
  }
  const zipPath = resolve(zipArg)
  if (!existsSync(zipPath)) {
    throw new Error(`ZIP not found: ${zipPath}`)
  }

  const bundleName = basename(zipPath, '.zip')
  const workDir = join(tmpdir(), `peerthread-smoke-${process.pid}-${Date.now()}`)
  const extractDir = join(workDir, 'unpacked')
  const dataDir = join(workDir, 'data')
  mkdirSync(extractDir, { recursive: true })
  mkdirSync(dataDir, { recursive: true })

  let child
  let stderrBuf = ''
  let stdoutBuf = ''
  try {
    const systemTar = join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'tar.exe')
    execFileSync(systemTar, ['-xf', zipPath, '-C', extractDir], { stdio: 'inherit' })

    const appRoot = join(extractDir, bundleName)
    const nodeExe = join(appRoot, 'runtime', 'node.exe')
    const mainJs = join(appRoot, 'apps', 'server', 'dist', 'main.js')
    const cmdLauncher = join(appRoot, 'PeerThread.cmd')
    for (const required of [nodeExe, mainJs, cmdLauncher, join(appRoot, 'LICENSE')]) {
      if (!existsSync(required)) throw new Error(`Unpacked portable ZIP missing: ${required}`)
    }

    const port = await getFreePort()
    const baseUrl = `http://127.0.0.1:${port}`

    // Boot ONLY with bundled runtime/node.exe and stripped PATH to prove zero external Node dependency
    child = spawn(nodeExe, [mainJs], {
      cwd: appRoot,
      env: {
        SystemRoot: process.env.SystemRoot ?? 'C:\\Windows',
        TEMP: tmpdir(),
        TMP: tmpdir(),
        PATH: '',
        XPAPER_PORT: String(port),
        XPAPER_DATA_DIR: dataDir,
      },
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
    })
    child.stdout.on('data', chunk => { stdoutBuf += String(chunk) })
    child.stderr.on('data', chunk => { stderrBuf += String(chunk) })

    const status = await waitForStatus(baseUrl)
    if (!status.pi_version || !status.db_version) {
      throw new Error(`Unexpected /api/status payload: ${JSON.stringify(status)}`)
    }

    const htmlRes = await fetch(`${baseUrl}/`, { headers: { accept: 'text/html' } })
    if (!htmlRes.ok) throw new Error(`GET / returned ${htmlRes.status}`)
    const html = await htmlRes.text()
    if (!html.includes('PeerThread')) {
      throw new Error('SPA HTML does not contain PeerThread title')
    }

    // Exercise sample PDF ingestion (validates worker.js + pdfjs-dist + better-sqlite3 + FTS5)
    const sampleRes = await fetch(`${baseUrl}/api/papers/sample`, {
      method: 'POST',
      headers: {
        'x-xpaper-csrf': '1',
      },
    })
    if (!sampleRes.ok) {
      throw new Error(`POST /api/papers/sample failed (${sampleRes.status}): ${await sampleRes.text()}`)
    }
    const sampleData = await sampleRes.json()
    const paperId = sampleData.paper?.id ?? sampleData.id
    if (!paperId) throw new Error(`Missing paper id in sample response: ${JSON.stringify(sampleData)}`)

    const readyPaper = await waitForSampleReady(baseUrl, paperId)
    if ((readyPaper.post_count ?? 0) <= 0) {
      throw new Error(`Sample paper produced 0 posts: ${JSON.stringify(readyPaper)}`)
    }

    console.log(`Portable smoke test PASSED:`)
    console.log(`  Bundle : ${bundleName}`)
    console.log(`  Node   : ${status.node_version} (bundled runtime/node.exe, PATH="")`)
    console.log(`  App/Pi : app=${status.app_version}, pi=${status.pi_version}, db_v=${status.db_version}`)
    console.log(`  Sample : paper #${paperId} ready (${readyPaper.post_count} posts)`)
  } catch (error) {
    console.error('Portable smoke test FAILED.')
    if (stdoutBuf) console.error('--- stdout ---\n' + stdoutBuf)
    if (stderrBuf) console.error('--- stderr ---\n' + stderrBuf)
    throw error
  } finally {
    if (child && child.exitCode === null) {
      child.kill()
      await new Promise(r => setTimeout(r, 400))
    }
    try {
      rmSync(workDir, { recursive: true, force: true })
    } catch { /* ignore transient Windows file lock after process kill */ }
  }
}

main().catch(error => {
  console.error(error instanceof Error ? error.message : String(error))
  process.exitCode = 1
})
