import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { setTimeout as pause } from 'node:timers/promises'
import { createApp, port as defaultPort } from '../apps/server/src/app.ts'
import { inspectDataDirLock } from '../apps/server/src/ingest/lock.ts'
import { runDoctor } from './doctor.mjs'

type CliFlags = Record<string, string | boolean>

function parseArgs(argv: string[]) {
  const positionals: string[] = []
  const flags: CliFlags = {}
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]
    if (!arg.startsWith('--')) {
      positionals.push(arg)
      continue
    }
    const eq = arg.indexOf('=')
    if (eq > 2) {
      flags[arg.slice(2, eq)] = arg.slice(eq + 1)
      continue
    }
    const key = arg.slice(2)
    const next = argv[i + 1]
    if (next !== undefined && !next.startsWith('--')) {
      flags[key] = next
      i++
    } else {
      flags[key] = true
    }
  }
  return { command: positionals[0] ?? 'help', flags }
}

function readSecretInput(flags: CliFlags): string | undefined {
  if ('api-key' in flags) {
    throw new Error(
      '보안상 명령줄 인자(--api-key)로 비밀 키를 직접 전달할 수 없습니다. --api-key-env <환경변수명>, --api-key-file <파일경로>, 또는 --api-key-stdin을 사용하세요.',
    )
  }
  if (typeof flags['api-key-env'] === 'string') {
    const envName = flags['api-key-env'].trim()
    const value = process.env[envName]?.trim()
    if (!value) throw new Error(`환경 변수 ${envName}에 값이 설정되어 있지 않습니다.`)
    return value
  }
  if (typeof flags['api-key-file'] === 'string') {
    const filePath = resolve(flags['api-key-file'])
    if (!existsSync(filePath)) throw new Error(`키 파일을 찾을 수 없습니다: ${filePath}`)
    const value = readFileSync(filePath, 'utf8').trim()
    if (!value) throw new Error(`키 파일이 비어 있습니다: ${filePath}`)
    return value
  }
  if (flags['api-key-stdin'] === true) {
    const value = readFileSync(0, 'utf8').trim()
    if (!value) throw new Error('표준 입력(stdin)에서 API 키를 읽지 못했습니다.')
    return value
  }
  return undefined
}

const LOCAL_PROBES = [
  { name: 'LM Studio', url: 'http://127.0.0.1:1234/v1' },
  { name: 'Ollama', url: 'http://127.0.0.1:11434/v1' },
  { name: 'llama.cpp', url: 'http://127.0.0.1:8080/v1' },
  { name: 'vLLM', url: 'http://127.0.0.1:8000/v1' },
] as const

async function probeLocalServers() {
  const results = await Promise.all(
    LOCAL_PROBES.map(async probe => {
      try {
        const res = await fetch(`${probe.url}/models`, {
          signal: AbortSignal.timeout(800),
          redirect: 'error',
        })
        if (!res.ok) return null
        const body = (await res.json()) as { data?: Array<{ id?: string }>; models?: Array<{ slug?: string; id?: string }> }
        const list = body.data ?? body.models ?? []
        const models = list
          .map(item => (typeof item?.id === 'string' ? item.id : typeof (item as { slug?: string })?.slug === 'string' ? (item as { slug: string }).slug : null))
          .filter((id): id is string => Boolean(id))
        return { name: probe.name, url: probe.url, model_count: models.length, sample_models: models.slice(0, 5) }
      } catch {
        return null
      }
    }),
  )
  return results.filter((item): item is NonNullable<typeof item> => item !== null)
}

const ENV_KEY_HINTS: Array<{ provider: string; env: string }> = [
  { provider: 'openai', env: 'OPENAI_API_KEY' },
  { provider: 'anthropic', env: 'ANTHROPIC_API_KEY' },
  { provider: 'google', env: 'GEMINI_API_KEY' },
  { provider: 'google', env: 'GOOGLE_API_KEY' },
  { provider: 'openrouter', env: 'OPENROUTER_API_KEY' },
  { provider: 'deepseek', env: 'DEEPSEEK_API_KEY' },
  { provider: 'xai', env: 'XAI_API_KEY' },
  { provider: 'groq', env: 'GROQ_API_KEY' },
  { provider: 'mistral', env: 'MISTRAL_API_KEY' },
]

function detectEnvProviders() {
  return ENV_KEY_HINTS.filter(({ env }) => Boolean(process.env[env]?.trim())).map(({ provider, env }) => ({
    provider,
    env,
  }))
}

type Requester = <T = unknown>(path: string, method?: string, body?: unknown) => Promise<{ status: number; data: T }>

async function withBackend<T>(dataDir: string, fn: (request: Requester, mode: 'live-http' | 'embedded', activePort: number) => Promise<T>): Promise<T> {
  const normalizedDataDir = resolve(dataDir)
  const lock = inspectDataDirLock(normalizedDataDir)
  if (lock.active && lock.holder) {
    if (lock.holder.mode !== 'server') {
      throw new Error(`다른 온보딩/CLI 프로세스(PID ${lock.holder.pid})가 데이터 폴더를 사용 중입니다. 잠시 후 다시 시도하세요.`)
    }
    const activePort = lock.holder.port
    const base = `http://127.0.0.1:${activePort}`
    // Verify that the listening server is actually our X_paper instance owning this exact dataDir before sending any credentials.
    const probeRes = await fetch(base + '/api/status', {
      method: 'GET',
      redirect: 'error',
      signal: AbortSignal.timeout(5_000),
    }).catch(() => null)
    if (!probeRes?.ok) {
      throw new Error(`잠금 파일의 포트(${activePort})에서 실행 중인 서버를 검증하지 못했습니다.`)
    }
    const probe = (await probeRes.json().catch(() => null)) as { data_dir?: string; instance_id?: string | null } | null
    const sameDir = probe?.data_dir && resolve(probe.data_dir) === normalizedDataDir
    const sameInstance = !lock.holder.instance_id || probe?.instance_id === lock.holder.instance_id
    if (!sameDir || !sameInstance) {
      throw new Error(`포트 ${activePort}의 서버가 대상 데이터 폴더(${normalizedDataDir})의 인스턴스와 일치하지 않습니다. 보안상 요청을 중단합니다.`)
    }
    const request: Requester = async (path, method = 'GET', body) => {
      const response = await fetch(base + path, {
        method,
        redirect: 'error',
        headers: {
          'x-xpaper-csrf': '1',
          ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
        },
        body: body !== undefined ? JSON.stringify(body) : undefined,
      })
      const text = await response.text()
      const data = text ? JSON.parse(text) : undefined
      if (!response.ok) {
        const msg = (data as { error?: { message?: string } })?.error?.message ?? `HTTP ${response.status}`
        throw new Error(`${method} ${path} 실패 (${response.status}): ${msg}`)
      }
      return { status: response.status, data }
    }
    return fn(request, 'live-http', activePort)
  }

  const instance = createApp({ dataDir: normalizedDataDir, lock: true, lockMode: 'embedded' })
  try {
    const host = `127.0.0.1:${defaultPort}`
    const request: Requester = async (path, method = 'GET', body) => {
      const response = await instance.app.request(`http://${host}${path}`, {
        method,
        headers: {
          host,
          origin: `http://${host}`,
          'x-xpaper-csrf': '1',
          ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
        },
        body: body !== undefined ? JSON.stringify(body) : method === 'GET' ? undefined : new Uint8Array(),
      })
      const text = await response.text()
      const data = text ? JSON.parse(text) : undefined
      if (!response.ok) {
        const msg = (data as { error?: { message?: string } })?.error?.message ?? `HTTP ${response.status}`
        throw new Error(`${method} ${path} 실패 (${response.status}): ${msg}`)
      }
      return { status: response.status, data }
    }
    return await fn(request, 'embedded', defaultPort)
  } finally {
    instance.close()
  }
}

function outputResult(payload: unknown, asJson: boolean) {
  if (asJson) {
    console.log(JSON.stringify(payload, null, 2))
  } else {
    console.log(JSON.stringify(payload, null, 2))
  }
}

function printHelp() {
  console.log(`X_paper 온보딩 CLI (사용자·에이전트 공용)

사용법:
  npm run onboard -- <command> [options]

명령:
  status [--json]
      환경 진단(doctor), 서재 상태, 환경변수 키 감지, 로컬 AI 서버 자동 탐지 결과를 출력합니다.

  connect-local --name <이름> --url <URL> [options]
      로컬 OpenAI/Anthropic 호환 서버를 등록하고 모델을 조회합니다.
      옵션: --id <id> --api <openai-completions|openai-responses|anthropic-messages>
            --api-key-env <VAR> | --api-key-file <PATH> | --api-key-stdin
            --model <modelId> --apply-defaults --test --json

  connect-provider --provider <id> [options]
      내장 공급자(openai, anthropic, google, openrouter 등)의 API 키를 연결합니다.
      옵션: --api-key-env <VAR> | --api-key-file <PATH> | --api-key-stdin
            --model <modelId> --apply-defaults --test --json

  oauth-guide --provider <id> [--json]
      OAuth 구독 로그인(openai-codex, github-copilot, anthropic 등) 절차를 안내합니다.

  sample [--json]
      CC0 샘플 가이드 PDF를 투입하고 분석 완료까지 기다립니다.

  verify [--json]
      환경·빌드·서재·에이전트 연결을 최종 검증하고 ready 여부를 반환합니다.

보안 주의:
  명령줄 인자(--api-key)는 로그 유출 방지를 위해 차단되어 있습니다.
  반드시 --api-key-env, --api-key-file, 또는 --api-key-stdin을 사용하세요.
`)
}

async function run() {
  const { command, flags } = parseArgs(process.argv.slice(2))
  const asJson = flags.json === true
  const dataDir = resolve(typeof flags['data-dir'] === 'string' ? flags['data-dir'] : process.env.XPAPER_DATA_DIR ?? './data')

  if (command === 'help' || command === '--help' || flags.help === true) {
    printHelp()
    return
  }

  if (command === 'status') {
    const [doctor, localDetected] = await Promise.all([
      runDoctor({ dev: flags.dev === true, dataDir }),
      flags['no-probe'] === true ? Promise.resolve([]) : probeLocalServers(),
    ])
    const result = await withBackend(dataDir, async (request, mode, activePort) => {
      const { data: status } = await request('/api/status')
      const effectiveDoctorOk = mode === 'live-http'
        ? doctor.checks.filter(c => c.id !== 'lock' && c.id !== 'api_port').every(c => c.status !== 'fail')
        : doctor.ok
      return {
        ok: effectiveDoctorOk,
        backend_mode: mode,
        api_url: `http://127.0.0.1:${activePort}`,
        doctor,
        status,
        detected_env_providers: detectEnvProviders(),
        detected_local_servers: localDetected,
      }
    })
    outputResult(result, asJson)
    return
  }

  if (command === 'connect-local') {
    const name = typeof flags.name === 'string' ? flags.name.trim() : ''
    const url = typeof flags.url === 'string' ? flags.url.trim() : ''
    if (!name || !url) throw new Error('--name과 --url이 필요합니다 (예: --name "LM Studio" --url http://127.0.0.1:1234/v1).')
    const api = typeof flags.api === 'string' ? flags.api : 'openai-completions'
    const secret = readSecretInput(flags)
    const id = typeof flags.id === 'string' ? flags.id.trim() : undefined

    const result = await withBackend(dataDir, async request => {
      const { data: existingList } = await request<{ items: Array<{ id: string; base_url: string; name: string }> }>('/api/local-providers')
      const normalizedUrl = url.replace(/\/+$/u, '')
      const existing = existingList.items.find(item => (id ? item.id === id : item.base_url === normalizedUrl))
      const saved = existing
        ? (await request<{ id: string; name: string; base_url: string; api: string; has_api_key: boolean }>(`/api/local-providers/${existing.id}`, 'PATCH', {
            name,
            base_url: normalizedUrl,
            api,
            ...(secret !== undefined ? { api_key: secret } : {}),
          })).data
        : (await request<{ id: string; name: string; base_url: string; api: string; has_api_key: boolean }>('/api/local-providers', 'POST', {
            ...(id ? { id } : {}),
            name,
            base_url: normalizedUrl,
            api,
            ...(secret !== undefined ? { api_key: secret } : {}),
          })).data

      const { data: catalog } = await request<{ items: Array<{ id: string; name: string }> }>(`/api/providers/${saved.id}/models?refresh=1`)
      const requestedModel = typeof flags.model === 'string' ? flags.model.trim() : undefined
      const selectedModel = requestedModel
        ? catalog.items.find(m => m.id === requestedModel)?.id
        : catalog.items[0]?.id
      if (requestedModel && !selectedModel) {
        throw new Error(`모델 '${requestedModel}'을(를) 찾지 못했습니다. 사용 가능: ${catalog.items.slice(0, 10).map(m => m.id).join(', ')}`)
      }

      let appliedAgents: Array<{ id: number; handle: string }> = []
      if (flags['apply-defaults'] === true && selectedModel) {
        const { data: applied } = await request<{ updated: Array<{ id: number; handle: string }> }>('/api/agents/apply-provider', 'POST', {
          provider: saved.id,
          model: selectedModel,
        })
        appliedAgents = applied.updated
      }

      let testResult: { ok: boolean; latency_ms?: number; sample?: string; error_code?: string; error?: string } | null = null
      if (flags.test === true) {
        let testAgentId = appliedAgents[0]?.id
        if (!testAgentId) {
          const { data: agentList } = await request<{ items: Array<{ id: number; enabled: boolean; adapter: string; config: { provider?: string } }> }>('/api/agents')
          testAgentId = agentList.items.find(a => a.enabled && a.adapter === 'pi' && a.config.provider === saved.id)?.id
        }
        if (testAgentId) {
          testResult = (await request<NonNullable<typeof testResult>>(`/api/agents/${testAgentId}/test`, 'POST')).data
        } else {
          testResult = { ok: false, error_code: 'provider_error', error: '테스트할 활성 에이전트가 없습니다. --apply-defaults를 함께 지정하거나 에이전트를 먼저 연결하세요.' }
        }
      }

      const ok = testResult === null || testResult.ok
      return {
        ok,
        provider: saved,
        model_count: catalog.items.length,
        selected_model: selectedModel ?? null,
        applied_agents: appliedAgents.map(a => `@${a.handle}`),
        test: testResult,
      }
    })
    outputResult(result, asJson)
    if (!result.ok) process.exitCode = 1
    return
  }

  if (command === 'connect-provider') {
    const providerId = typeof flags.provider === 'string' ? flags.provider.trim() : ''
    if (!providerId) throw new Error('--provider <id>가 필요합니다 (예: --provider openai).')
    const secret = readSecretInput(flags)

    const result = await withBackend(dataDir, async request => {
      if (secret !== undefined) {
        await request(`/api/providers/${providerId}/key`, 'PUT', { key: secret })
      }
      const { data: providerList } = await request<{ items: Array<{ id: string; name: string; configured: boolean; source: string | null }> }>('/api/providers')
      const provider = providerList.items.find(p => p.id === providerId)
      if (!provider) throw new Error(`알 수 없는 공급자입니다: ${providerId}`)
      if (!provider.configured) {
        throw new Error(`${provider.name} 자격 증명이 설정되어 있지 않습니다. --api-key-env, --api-key-file, 또는 --api-key-stdin으로 키를 전달하세요.`)
      }

      const { data: catalog } = await request<{ items: Array<{ id: string; name: string }> }>(`/api/providers/${providerId}/models`)
      const requestedModel = typeof flags.model === 'string' ? flags.model.trim() : undefined
      const selectedModel = requestedModel
        ? catalog.items.find(m => m.id === requestedModel)?.id
        : catalog.items[0]?.id
      if (requestedModel && !selectedModel) {
        throw new Error(`모델 '${requestedModel}'을(를) 찾지 못했습니다.`)
      }

      let appliedAgents: Array<{ id: number; handle: string }> = []
      if (flags['apply-defaults'] === true && selectedModel) {
        const { data: applied } = await request<{ updated: Array<{ id: number; handle: string }> }>('/api/agents/apply-provider', 'POST', {
          provider: providerId,
          model: selectedModel,
        })
        appliedAgents = applied.updated
      }

      let testResult: { ok: boolean; latency_ms?: number; sample?: string; error_code?: string; error?: string } | null = null
      if (flags.test === true) {
        let testAgentId = appliedAgents[0]?.id
        if (!testAgentId) {
          const { data: agentList } = await request<{ items: Array<{ id: number; enabled: boolean; adapter: string; config: { provider?: string } }> }>('/api/agents')
          testAgentId = agentList.items.find(a => a.enabled && a.adapter === 'pi' && a.config.provider === providerId)?.id
        }
        if (testAgentId) {
          testResult = (await request<NonNullable<typeof testResult>>(`/api/agents/${testAgentId}/test`, 'POST')).data
        } else {
          testResult = { ok: false, error_code: 'provider_error', error: '테스트할 활성 에이전트가 없습니다. --apply-defaults를 함께 지정하거나 에이전트를 먼저 연결하세요.' }
        }
      }

      const ok = testResult === null || testResult.ok
      return {
        ok,
        provider,
        model_count: catalog.items.length,
        selected_model: selectedModel ?? null,
        applied_agents: appliedAgents.map(a => `@${a.handle}`),
        test: testResult,
      }
    })
    outputResult(result, asJson)
    if (!result.ok) process.exitCode = 1
    return
  }

  if (command === 'oauth-guide') {
    const providerId = typeof flags.provider === 'string' ? flags.provider.trim() : ''
    const result = await withBackend(dataDir, async (request, _mode, activePort) => {
      const { data: providerList } = await request<{ items: Array<{ id: string; name: string; configured: boolean; auth: { oauth: boolean } }> }>('/api/providers')
      const oauthProviders = providerList.items.filter(p => p.auth.oauth)
      const target = providerId ? oauthProviders.find(p => p.id === providerId) : undefined
      if (providerId && !target) {
        throw new Error(`'${providerId}'는 OAuth 로그인을 지원하지 않습니다. 지원 공급자: ${oauthProviders.map(p => p.id).join(', ')}`)
      }
      return {
        ok: true,
        requires_browser_login: true,
        connections_url: `http://127.0.0.1:${activePort}/connections`,
        provider: target ?? null,
        supported_oauth_providers: oauthProviders.map(p => ({ id: p.id, name: p.name, configured: p.configured })),
        next_steps: [
          `1. 서버 실행: npm start (http://127.0.0.1:${activePort})`,
          `2. 브라우저에서 http://127.0.0.1:${activePort}/connections 열기`,
          `3. 대상 공급자의 [로그인] 버튼을 눌러 브라우저 인증 완료`,
          `4. 인증 완료 후 페이지 상단의 [기본 에이전트에 적용]을 누르거나: npm run onboard -- connect-provider --provider ${providerId || '<provider-id>'} --apply-defaults --test --json`,
        ],
      }
    })
    outputResult(result, asJson)
    return
  }

  if (command === 'sample') {
    const result = await withBackend(dataDir, async request => {
      const { data: uploaded } = await request<{ paper: { id: number; status: string; title: string; post_count: number }; duplicate: boolean }>(
        '/api/papers/sample',
        'POST',
      )
      let paper = uploaded.paper
      for (let i = 0; i < 120 && paper.status === 'ingesting'; i++) {
        await pause(100)
        paper = (await request<typeof paper>(`/api/papers/${paper.id}`)).data
      }
      return {
        ok: paper.status === 'ready',
        duplicate: uploaded.duplicate,
        paper: { id: paper.id, title: paper.title, status: paper.status, post_count: paper.post_count },
      }
    })
    outputResult(result, asJson)
    if (!result.ok) process.exitCode = 1
    return
  }

  if (command === 'verify') {
    const doctor = await runDoctor({ dev: flags.dev === true, dataDir })
    const result = await withBackend(dataDir, async (request, mode, activePort) => {
      const { data: status } = await request<{
        pi_version: string
        papers_count: number
        ready_papers_count: number
        configured_providers: Array<{ id: string; name: string }>
        agents: { total: number; real: number; mock: number; missing_model_ids: number[] }
      }>('/api/status')
      const { data: agentList } = await request<{ items: Array<{ id: number; handle: string; adapter: string; enabled: boolean }> }>('/api/agents')
      const realAgent = agentList.items.find(a => a.adapter === 'pi' && a.enabled)
      let liveAgentTest: { handle: string; ok: boolean; latency_ms?: number; error_code?: string; error?: string } | null = null
      if (realAgent && flags['skip-live-test'] !== true) {
        const { data } = await request<{ ok: boolean; latency_ms?: number; error_code?: string; error?: string }>(
          `/api/agents/${realAgent.id}/test`,
          'POST',
        )
        liveAgentTest = { handle: `@${realAgent.handle}`, ...data }
      }
      const effectiveDoctorOk = mode === 'live-http'
        ? doctor.checks.filter(c => c.id !== 'lock' && c.id !== 'api_port').every(c => c.status !== 'fail')
        : doctor.ok
      const ready =
        effectiveDoctorOk &&
        status.agents.missing_model_ids.length === 0 &&
        (liveAgentTest === null || liveAgentTest.ok)
      return {
        ready,
        backend_mode: mode,
        api_url: `http://127.0.0.1:${activePort}`,
        pi_version: status.pi_version,
        papers_count: status.papers_count,
        ready_papers_count: status.ready_papers_count,
        configured_providers: status.configured_providers.map(p => p.id),
        agents: status.agents,
        live_agent_test: liveAgentTest,
        doctor_ok: effectiveDoctorOk,
      }
    })
    outputResult(result, asJson)
    if (!result.ready) process.exitCode = 1
    return
  }

  throw new Error(`알 수 없는 명령입니다: ${command}. 'npm run onboard -- help'를 확인하세요.`)
}

run().catch(error => {
  const message = error instanceof Error ? error.message : String(error)
  console.error(JSON.stringify({ ok: false, error: message }))
  process.exitCode = 1
})
