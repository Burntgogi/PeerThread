// Live check of the truncation continuation against a local provider, on a copy of the database.
// Usage: tsx tools/qa/live-mention.mts <source-db> <temp-root> [maxTokens] [promptBudget]
// Optional env: XPAPER_QA_HANDLE (default: summarizer), XPAPER_QA_PROVIDER, XPAPER_QA_API_KEY
import Database from 'better-sqlite3'
import { Connections } from '../../apps/server/src/agents/providers.ts'
import { streamAgent } from '../../apps/server/src/agents/adapters.ts'
import { mentionSystemPrompt } from '../../apps/server/src/agents/prompts.ts'
const [source, root, maxTokens] = [process.argv[2], process.argv[3], Number(process.argv[4] ?? 256)]
const handle = process.env.XPAPER_QA_HANDLE ?? 'summarizer'
await new Database(source, { readonly: true }).backup(root + '/xpaper.db')
const db = new Database(root + '/xpaper.db')
const connections = new Connections(root, db, () => {})
if (process.env.XPAPER_QA_PROVIDER && process.env.XPAPER_QA_API_KEY) {
  await connections.credentials.modify(process.env.XPAPER_QA_PROVIDER, async () => ({
    type: 'api_key',
    key: process.env.XPAPER_QA_API_KEY!,
  }))
}
const spec = JSON.parse((db.prepare('SELECT spec FROM agents WHERE handle=?').get(handle) as { spec: string }).spec)
const profile = { ...spec, id: 3, config: { ...spec.config, max_output_tokens: maxTokens, tools: false } }
const target = (db.prepare('SELECT text FROM posts WHERE seq IS NOT NULL ORDER BY id LIMIT 1').get() as { text: string }).text
let text = ''
const started = Date.now()
const usage = await streamAgent(profile, connections, {
  system: mentionSystemPrompt(Number(process.argv[5] ?? maxTokens)) + `\n당신의 핸들은 @${handle}입니다. 질문 속 @${handle}은 당신을 가리킵니다.`,
  request: `어떤 같은 실험을 의미하는지? @${handle} 의 생각은 어떠한지?`,
  excerpt: '[대상 게시물 #1]\n' + target + '\n[이전 대화] (모의 응답 · 실제 AI 아님) 인용된 근거가 같은 실험 설정을 사용했는지 살펴보세요.',
}, AbortSignal.timeout(110_000), { delta: value => { text += value }, status: () => {} })
console.log({ seconds: (Date.now() - started) / 1000, chars: text.length, usage })
console.log(text)
