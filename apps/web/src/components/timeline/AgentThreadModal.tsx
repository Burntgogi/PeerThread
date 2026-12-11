import { Modal } from '../common/Modal'
import { useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { useMutation, useQuery } from '@tanstack/react-query'
import { agentModelLabel, threadExcerptLength, threadSampleLimit, type AgentProfile, type Section } from '@xpaper/shared'
import { Bot, Loader2, Sparkles, X } from 'lucide-react'
import { api, formatApiError, type AgentThreadKindValue } from '../../lib/api'
import { agentThreadKindLabel } from '../../lib/format'
import { queryKeys } from '../../lib/queryKeys'
import { useStreamStore } from '../../lib/streamStore'
import { filterOutlineSections } from '../../lib/timelineNoise'
import { useUiStore } from '../../lib/uiStore'

interface AgentThreadModalProps {
  paperId: number
  sections: Section[]
  initialKind?: AgentThreadKindValue
  initialSectionId?: number | null
  onClose: () => void
}

const THREAD_KINDS: Array<{ id: AgentThreadKindValue; desc: string }> = [
  { id: 'key_points', desc: '논문(또는 선택한 절)의 핵심 주장을 3~10개 트윗 스레드로 정리' },
  { id: 'section_summary', desc: '선택한 절을 원문 인용과 함께 요약하는 스레드 작성' },
  { id: 'explain_like_student', desc: '배경 지식이 적은 학생 눈높이로 쉽게 풀어 설명' },
  { id: 'reproducibility_audit', desc: '확인한 방법·실험 조건·데이터와 더 확인할 항목을 근거와 함께 정리' },
]

export function AgentThreadModal({
  paperId,
  sections,
  initialKind = 'key_points',
  initialSectionId = null,
  onClose,
}: AgentThreadModalProps) {
  const pushToast = useUiStore(s => s.pushToast)
  const addAgentThreadJob = useStreamStore(s => s.addAgentThreadJob)

  const { data: agents = [], isLoading } = useQuery({
    queryKey: queryKeys.agents(),
    queryFn: async () => (await api.request('agents')).data.items,
  })

  const cleanSections = useMemo(() => filterOutlineSections(sections).sections, [sections])
  const enabledAgents = agents.filter(a => a.enabled)
  const [selectedAgentId, setSelectedAgentId] = useState<number | null>(null)
  const [kind, setKind] = useState<AgentThreadKindValue>(initialKind)
  const [sectionId, setSectionId] = useState<string>(
    initialSectionId ? String(initialSectionId) : '',
  )

  const activeAgent: AgentProfile | undefined =
    enabledAgents.find(a => a.id === selectedAgentId) ?? enabledAgents[0]

  const needsSection = kind === 'section_summary'
  const effectiveSectionId = sectionId ? Number(sectionId) : needsSection ? cleanSections[0]?.id : undefined

  const requestThread = useMutation({
    mutationFn: async () => {
      if (!activeAgent) throw new Error('활성화된 에이전트가 없습니다.')
      const body: {
        request_id: string
        agent_id: number
        kind: AgentThreadKindValue
        section_id?: number
      } = {
        request_id: crypto.randomUUID(),
        agent_id: activeAgent.id,
        kind,
      }
      if (effectiveSectionId) body.section_id = effectiveSectionId
      const { data } = await api.request('createAgentThread', {
        params: { id: String(paperId) },
        body,
      })
      return { data, agent: activeAgent }
    },
    onSuccess: ({ data, agent }) => {
      addAgentThreadJob({
        jobId: data.job.id,
        placeholderPostId: data.placeholder.id,
        paperId,
        agentHandle: agent.handle,
        agentDisplayName: agent.display_name,
        agentAvatar: agent.avatar,
        kind,
        status: data.job.status,
        error: null,
        errorCode: null,
      })
      pushToast(`@${agent.handle}에게 ${agentThreadKindLabel(kind)} 스레드를 요청했습니다.`, 'info')
      onClose()
    },
    onError: err => pushToast(formatApiError(err, '스레드 요청을 보내지 못했습니다.'), 'error'),
  })

  return (
    <Modal label="에이전트에게 스레드 요청" className="flex items-center justify-center bg-black/55 p-4 text-inherit" onClose={onClose}>
      <div
        className="w-full max-w-md rounded-2xl border border-zinc-200 bg-white p-5 shadow-2xl dark:border-zinc-800 dark:bg-zinc-950"
        onClick={e => e.stopPropagation()}
      >
        <div className="mb-4 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Sparkles className="h-4 w-4 text-violet-500" />
            <h2 className="text-base font-bold">에이전트에게 스레드 요청</h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="닫기"
            className="rounded-full p-1 text-zinc-500 hover:bg-zinc-100 dark:hover:bg-zinc-900"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {isLoading ? (
          <div className="flex justify-center py-8 text-zinc-400">
            <Loader2 className="h-5 w-5 animate-spin" />
          </div>
        ) : enabledAgents.length === 0 ? (
          <div className="space-y-3 py-4 text-center text-xs text-zinc-500">
            <p>활성화된 에이전트가 없습니다.</p>
            <Link
              to="/agents"
              onClick={onClose}
              className="inline-block rounded-full bg-sky-500 px-4 py-1.5 font-bold text-white"
            >
              에이전트 설정으로 이동
            </Link>
          </div>
        ) : (
          <div className="space-y-4">
            {/* Agent selection */}
            <div>
              <label className="mb-1.5 block text-xs font-semibold text-zinc-500">
                에이전트 선택
              </label>
              <div className="space-y-1.5 max-h-40 overflow-y-auto">
                {enabledAgents.map(agent => {
                  const selected = activeAgent?.id === agent.id
                  const badge = agentModelLabel(agent)
                  return (
                    <button
                      key={agent.id}
                      type="button"
                      onClick={() => setSelectedAgentId(agent.id)}
                      className={`flex w-full items-center gap-2.5 rounded-xl border px-3 py-2 text-left text-xs transition-colors ${
                        selected
                          ? 'border-violet-500 bg-violet-500/10'
                          : 'border-zinc-200 hover:bg-zinc-50 dark:border-zinc-800 dark:hover:bg-zinc-900'
                      }`}
                    >
                      <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-violet-100 text-base dark:bg-violet-950">
                        {agent.avatar || <Bot className="h-4 w-4 text-violet-500" />}
                      </span>
                      <div className="min-w-0 flex-1">
                        <p className="truncate font-bold text-zinc-900 dark:text-zinc-100">
                          {agent.display_name}{' '}
                          <span className="font-mono font-normal text-zinc-500">@{agent.handle}</span>
                        </p>
                        <p className="truncate font-mono text-[11px] text-zinc-500">{badge}</p>
                      </div>
                    </button>
                  )
                })}
              </div>
            </div>

            {/* Kind selection */}
            <div>
              <label className="mb-1.5 block text-xs font-semibold text-zinc-500">스레드 유형</label>
              <div className="space-y-1.5">
                {THREAD_KINDS.map(item => (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => setKind(item.id)}
                    className={`block w-full rounded-xl border px-3 py-2 text-left transition-colors ${
                      kind === item.id
                        ? 'border-sky-500 bg-sky-500/10'
                        : 'border-zinc-200 hover:bg-zinc-50 dark:border-zinc-800 dark:hover:bg-zinc-900'
                    }`}
                  >
                    <p className="text-xs font-bold">{agentThreadKindLabel(item.id)}</p>
                    <p className="mt-0.5 text-[11px] text-zinc-500">{item.desc}</p>
                  </button>
                ))}
              </div>
            </div>

            {/* Section selection */}
            {cleanSections.length > 0 && (
              <div>
                <label className="mb-1 block text-xs font-semibold text-zinc-500">
                  대상 섹션 {needsSection ? '(필수)' : '(선택 — 비우면 논문 전체)'}
                </label>
                <select
                  value={effectiveSectionId ?? ''}
                  onChange={e => setSectionId(e.target.value)}
                  className="w-full rounded-xl border border-zinc-200 bg-white px-3 py-2 text-xs outline-none focus:border-sky-500 dark:border-zinc-800 dark:bg-zinc-900"
                >
                  {!needsSection && <option value="">논문 전체 범위</option>}
                  {cleanSections.map(sec => (
                    <option key={sec.id} value={String(sec.id)}>
                      {sec.title} (#{sec.first_seq}–{sec.last_seq})
                    </option>
                  ))}
                </select>
              </div>
            )}

            <p className="text-xs leading-relaxed text-zinc-600 dark:text-zinc-400">
              {effectiveSectionId ? '선택한 절' : '전체 논문'}에서 고르게 뽑은 원문 최대 {threadSampleLimit}개를
              각 {threadExcerptLength}자까지 읽고 시작합니다.
            </p>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={onClose}
                className="rounded-full border border-zinc-200 px-4 py-1.5 text-xs font-semibold dark:border-zinc-800"
              >
                취소
              </button>
              <button
                type="button"
                disabled={
                  requestThread.isPending || !activeAgent || (needsSection && !effectiveSectionId)
                }
                onClick={() => requestThread.mutate()}
                className="inline-flex items-center gap-1.5 rounded-full bg-violet-600 px-4 py-1.5 text-xs font-bold text-white hover:bg-violet-700 disabled:opacity-40"
              >
                {requestThread.isPending && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                스레드 요청
              </button>
            </div>
          </div>
        )}
      </div>
    </Modal>
  )
}
