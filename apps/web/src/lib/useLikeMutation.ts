import { useMutation, useQueryClient, type InfiniteData } from '@tanstack/react-query'
import type { Paper, Post, RouteResponse, TimelinePage } from '@xpaper/shared'
import { api, formatApiError } from './api'
import { queryKeys } from './queryKeys'
import { useUiStore } from './uiStore'

type ThreadCache = { root: Post; siblings: Post[]; replies: Post[] }

function patchPostLiked(post: Post, liked: boolean, likeNote?: string | null): Post {
  return {
    ...post,
    liked,
    like_note: liked ? (likeNote === undefined ? post.like_note : likeNote) : null,
  }
}

export function useLikeMutation() {
  const queryClient = useQueryClient()
  const pushToast = useUiStore(s => s.pushToast)
  const recordLikeInSession = useUiStore(s => s.recordLikeInSession)

  return useMutation({
    mutationFn: async (vars: { post: Post; nextLiked: boolean; note?: string | null }) => {
      if (vars.nextLiked) {
        const { data } = await api.request('like', {
          params: { id: String(vars.post.id) },
          body: vars.note !== undefined ? { note: vars.note } : undefined,
        })
        return data
      }
      const { data } = await api.request('unlike', {
        params: { id: String(vars.post.id) },
      })
      return data
    },
    onMutate: async ({ post, nextLiked, note }) => {
      if (nextLiked && !post.liked) recordLikeInSession()
      const snapshotTimelines = queryClient.getQueriesData<InfiniteData<TimelinePage>>({
        queryKey: ['timeline', post.paper_id],
      })
      const snapshotThreads = queryClient.getQueriesData<ThreadCache>({ queryKey: ['thread'] })
      const snapshotPaper = queryClient.getQueryData<Paper>(queryKeys.paper(post.paper_id))
      const updatePost = (item: Post) => item.id === post.id ? patchPostLiked(item, nextLiked, note) : item

      queryClient.setQueriesData<InfiniteData<TimelinePage>>(
        { queryKey: ['timeline', post.paper_id] },
        old => {
          if (!old) return old
          return {
            ...old,
            pages: old.pages.map(page => ({
              ...page,
              batches: page.batches.map(batch => ({
                ...batch,
                posts: batch.posts.map(updatePost),
              })),
              agent_threads: page.agent_threads?.map(thread => ({
                ...thread,
                posts: thread.posts.map(updatePost),
              })),
            })),
          }
        },
      )

      queryClient.setQueriesData<ThreadCache>({ queryKey: ['thread'] }, old => {
        if (!old) return old
        return {
          root: updatePost(old.root),
          siblings: old.siblings.map(updatePost),
          replies: old.replies.map(updatePost),
        }
      })

      if (snapshotPaper) {
        const delta = nextLiked === post.liked ? 0 : nextLiked ? 1 : -1
        queryClient.setQueryData<Paper>(queryKeys.paper(post.paper_id), {
          ...snapshotPaper,
          like_count: Math.max(0, snapshotPaper.like_count + delta),
        })
      }

      return { snapshotTimelines, snapshotThreads, snapshotPaper, paperId: post.paper_id }
    },
    onError: (err, _vars, ctx) => {
      if (ctx) {
        for (const [key, data] of ctx.snapshotTimelines) {
          queryClient.setQueryData(key, data)
        }
        for (const [key, data] of ctx.snapshotThreads) {
          queryClient.setQueryData(key, data)
        }
        if (ctx.snapshotPaper) {
          queryClient.setQueryData(queryKeys.paper(ctx.paperId), ctx.snapshotPaper)
        }
      }
      pushToast(formatApiError(err, '좋아요를 반영하지 못했습니다.'), 'error')
    },
    onSuccess: (saved, { post }) => {
      const update = (item: Post) => item.id === saved.id && item.revision === saved.revision ? saved : item
      queryClient.setQueriesData<RouteResponse<'around', 200>>({ queryKey: ['around', post.paper_id] }, old => old && ({
        ...old,
        batch: old.batch && { ...old.batch, posts: old.batch.posts.map(update) },
        preview: old.preview && { ...old.preview, posts: old.preview.posts.map(update) },
      }))
      queryClient.setQueriesData<InfiniteData<RouteResponse<'likes', 200>>>({ queryKey: ['likes'] }, old => old && ({
        ...old, pages: old.pages.map(page => ({
          ...page, items: page.items.map(item => item.post.id === saved.id ? { ...item, post: update(item.post) } : item),
        })),
      }))
    },
    onSettled: (_data, _err, { post }) => {
      void Promise.all([
        queryClient.invalidateQueries({ queryKey: ['likes'] }),
        queryClient.invalidateQueries({ queryKey: ['notes'] }),
        queryClient.invalidateQueries({ queryKey: queryKeys.today() }),
        queryClient.invalidateQueries({ queryKey: queryKeys.paper(post.paper_id) }),
        queryClient.invalidateQueries({ queryKey: ['around', post.paper_id] }),
      ])
    },
  })
}
