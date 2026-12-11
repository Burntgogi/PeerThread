import { useMutation, useQueryClient } from '@tanstack/react-query'
import type { RouteResponse } from '@xpaper/shared'
import { api } from './api'

export function useSaveReference(paperId: string | number) {
  const client = useQueryClient()
  return useMutation({
    mutationFn: (body: { text: string; saved: boolean }) =>
      api.request('saveReference', { params: { id: String(paperId) }, body }),
    onSuccess: (_, { text, saved }) => {
      client.setQueriesData<RouteResponse<'reference', 200>>({ queryKey: ['reference', Number(paperId)] },
        ref => ref?.text === text ? { ...ref, saved } : ref)
      return Promise.all([
        client.invalidateQueries({ queryKey: ['references', String(paperId)] }),
        client.invalidateQueries({ queryKey: ['readingList'] }),
      ])
    },
  })
}
