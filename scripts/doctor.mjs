import { accessSync, constants, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:net'
import { createRequire } from 'node:module'
import { join, resolve } from 'node:path'

const require = createRequire(import.meta.url)

function parseNodeVersion(version) {
  const match = /^v?(\d+)\.(\d+)\.(\d+)/u.exec(version)
  if (!match) return [0, 0, 0]
  return [Number(match[1]), Number(match[2]), Number(match[3])]
}

function compareSemver(a, b) {
  for (let i = 0; i < 3; i++) {
    if (a[i] !== b[i]) return a[i] - b[i]
  }
  return 0
}

function isPidAlive(pid) {
  if (!Number.isSafeInteger(pid) || pid <= 0) return false
  try {
    process.kill(pid, 0)
    return true
  } catch (error) {
    return error?.code === 'EPERM'
  }
}

function checkPortAvailable(port) {
  return new Promise(resolvePort => {
    const server = createServer()
    server.unref()
    server.once('error', error => {
      resolvePort({ ok: false, code: error?.code ?? 'UNKNOWN' })
    })
    server.listen(port, '127.0.0.1', () => {
      server.close(() => resolvePort({ ok: true }))
    })
  })
}

export async function runDoctor(options = {}) {
  const dev = Boolean(options.dev)
  const apiPort = Number(process.env.XPAPER_PORT) || 8787
  const webPort = Number(process.env.XPAPER_WEB_PORT) || 5180
  const dataDir = resolve(options.dataDir ?? process.env.XPAPER_DATA_DIR ?? './data')
  const credentialsPath = join(dataDir, 'credentials.json')
  const checks = []

  // 1. Node version
  const nodeVer = parseNodeVersion(process.version)
  const nodeOk = compareSemver(nodeVer, [22, 19, 0]) >= 0
  checks.push({
    id: 'node',
    label: 'Node.js 버전',
    status: nodeOk ? 'ok' : 'fail',
    detail: `${process.version} (${process.platform} ${process.arch})`,
    fix: nodeOk ? null : 'Node.js 22.19 이상을 설치하세요 (Pi 하네스 요구 사항).',
  })

  // 2. Pi harness packages
  try {
    const readPkgVersion = name => {
      const candidates = [
        resolve('node_modules', name, 'package.json'),
        resolve('apps/server/node_modules', name, 'package.json'),
      ]
      for (const candidate of candidates) {
        if (existsSync(candidate)) return JSON.parse(readFileSync(candidate, 'utf8')).version
      }
      throw new Error(`${name} 패키지를 찾을 수 없습니다.`)
    }
    const piCore = readPkgVersion('@earendil-works/pi-agent-core')
    const piAi = readPkgVersion('@earendil-works/pi-ai')
    const piSchema = readPkgVersion('@earendil-works/pi-schema')
    const aligned = piCore === piAi && piAi === piSchema
    checks.push({
      id: 'pi',
      label: 'Pi 하네스 패키지',
      status: aligned ? 'ok' : 'warn',
      detail: `pi-agent-core@${piCore}, pi-ai@${piAi}, pi-schema@${piSchema}`,
      fix: aligned ? null : 'npm install로 Pi 패키지 버전을 일치시키세요.',
    })
  } catch (error) {
    checks.push({
      id: 'pi',
      label: 'Pi 하네스 패키지',
      status: 'fail',
      detail: error instanceof Error ? error.message : String(error),
      fix: 'npm ci 또는 npm install을 실행하세요.',
    })
  }

  // 3. better-sqlite3 & FTS5
  try {
    const Database = require('better-sqlite3')
    const mem = new Database(':memory:')
    try {
      mem.exec('CREATE VIRTUAL TABLE _doctor_fts USING fts5(content)')
      mem.prepare('INSERT INTO _doctor_fts(content) VALUES(?)').run('xpaper fts5 ok')
      const hit = mem.prepare("SELECT count(*) AS c FROM _doctor_fts WHERE _doctor_fts MATCH 'xpaper'").get()
      if (!hit || hit.c !== 1) throw new Error('FTS5 query verification failed')
    } finally {
      mem.close()
    }
    checks.push({
      id: 'sqlite',
      label: 'SQLite 네이티브 및 FTS5',
      status: 'ok',
      detail: 'better-sqlite3 로드 및 FTS5 동작 확인',
      fix: null,
    })
  } catch (error) {
    checks.push({
      id: 'sqlite',
      label: 'SQLite 네이티브 및 FTS5',
      status: 'fail',
      detail: error instanceof Error ? error.message : String(error),
      fix: 'Node 22.19+ (x64) 환경에서 npm rebuild better-sqlite3 또는 npm ci를 실행하세요.',
    })
  }

  // 4. Data directory & lock
  try {
    if (!existsSync(dataDir)) mkdirSync(dataDir, { recursive: true })
    accessSync(dataDir, constants.R_OK | constants.W_OK)
    const probe = join(dataDir, `.doctor-probe-${process.pid}`)
    writeFileSync(probe, 'ok', 'utf8')
    rmSync(probe, { force: true })
    checks.push({
      id: 'data_dir',
      label: '데이터 폴더 권한',
      status: 'ok',
      detail: dataDir,
      fix: null,
    })
  } catch (error) {
    checks.push({
      id: 'data_dir',
      label: '데이터 폴더 권한',
      status: 'fail',
      detail: `${dataDir} (${error instanceof Error ? error.message : String(error)})`,
      fix: '쓰기 가능한 폴더를 XPAPER_DATA_DIR 환경 변수로 지정하세요.',
    })
  }

  const lockPath = join(dataDir, '.xpaper.lock')
  if (existsSync(lockPath)) {
    try {
      const holder = JSON.parse(readFileSync(lockPath, 'utf8'))
      const active = isPidAlive(holder?.pid)
      checks.push({
        id: 'lock',
        label: '서재 실행 잠금',
        status: active ? 'fail' : 'warn',
        detail: active
          ? `이미 실행 중 (PID ${holder.pid}, 포트 ${holder.port})`
          : `이전 비정상 종료 잠금 파일 발견 (${lockPath}) — 다음 실행 시 자동 정리됨`,
        fix: active ? '실행 중인 X_paper를 종료하거나 다른 XPAPER_DATA_DIR를 사용하세요.' : null,
      })
    } catch {
      checks.push({
        id: 'lock',
        label: '서재 실행 잠금',
        status: 'warn',
        detail: `손상된 잠금 파일 (${lockPath}) — 다음 실행 시 자동 정리됨`,
        fix: null,
      })
    }
  } else {
    checks.push({
      id: 'lock',
      label: '서재 실행 잠금',
      status: 'ok',
      detail: '사용 중이 아님',
      fix: null,
    })
  }

  // 5. Ports
  const apiPortCheck = await checkPortAvailable(apiPort)
  checks.push({
    id: 'api_port',
    label: `API 포트 (${apiPort})`,
    status: apiPortCheck.ok ? 'ok' : 'fail',
    detail: apiPortCheck.ok ? `http://127.0.0.1:${apiPort} 사용 가능` : `포트 ${apiPort} 사용 중 (${apiPortCheck.code})`,
    fix: apiPortCheck.ok ? null : `XPAPER_PORT 환경 변수를 다른 포트(예: 8788)로 지정하세요.`,
  })

  if (dev) {
    const webPortCheck = await checkPortAvailable(webPort)
    checks.push({
      id: 'web_port',
      label: `개발 화면 포트 (${webPort})`,
      status: webPortCheck.ok ? 'ok' : 'fail',
      detail: webPortCheck.ok ? `http://127.0.0.1:${webPort} 사용 가능` : `포트 ${webPort} 사용 중 (${webPortCheck.code})`,
      fix: webPortCheck.ok ? null : `XPAPER_WEB_PORT 환경 변수를 다른 포트(예: 5181)로 지정하세요.`,
    })
  }

  // 6. Credentials notice & build artifacts
  const hasCreds = existsSync(credentialsPath)
  checks.push({
    id: 'credentials',
    label: '자격 증명 보관 경로',
    status: 'ok',
    detail: `${credentialsPath} (${hasCreds ? '파일 있음' : '아직 없음'} · 로컬 단일 사용자용 평문 JSON)`,
    fix: null,
  })

  const builtServer = existsSync(resolve('apps/server/dist/main.js'))
  const builtWeb = existsSync(resolve('apps/web/dist/index.html'))
  checks.push({
    id: 'build',
    label: '배포 빌드 산출물',
    status: builtServer && builtWeb ? 'ok' : 'warn',
    detail: builtServer && builtWeb ? 'apps/server/dist 및 apps/web/dist 준비됨' : '미빌드 상태 (npm start 전 npm run build 필요)',
    fix: builtServer && builtWeb ? null : 'npm run build 또는 npm run setup을 실행하세요.',
  })

  const ok = checks.every(item => item.status !== 'fail')
  return { ok, apiPort, webPort, dataDir, credentialsPath, checks }
}

export function printDoctorReport(report) {
  console.log('\nX_paper 환경 진단 (doctor)')
  console.log('─'.repeat(56))
  for (const item of report.checks) {
    const icon = item.status === 'ok' ? '[OK]  ' : item.status === 'warn' ? '[WARN]' : '[FAIL]'
    console.log(`${icon} ${item.label}: ${item.detail}`)
    if (item.fix) console.log(`       -> 조치: ${item.fix}`)
  }
  console.log('─'.repeat(56))
  console.log(report.ok ? '결과: 실행 준비 완료\n' : '결과: 위 [FAIL] 항목을 해결한 뒤 다시 실행하세요.\n')
}

const isEntry = process.argv[1] && resolve(process.argv[1]) === resolve(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/u, '$1'))
if (isEntry) {
  const args = new Set(process.argv.slice(2))
  const report = await runDoctor({ dev: args.has('--dev') })
  if (args.has('--json')) {
    console.log(JSON.stringify(report, null, 2))
  } else {
    printDoctorReport(report)
  }
  if (!report.ok) process.exitCode = 1
}
