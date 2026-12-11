import { lazy, Suspense } from 'react'
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { Loader2 } from 'lucide-react'
import { AppShell } from './components/layout/AppShell'
import { ErrorBoundary } from './components/common/ErrorBoundary'

const HomePage = lazy(() => import('./pages/HomePage').then(m => ({ default: m.HomePage })))
const TimelinePage = lazy(() =>
  import('./pages/TimelinePage').then(m => ({ default: m.TimelinePage })),
)
const ThreadPage = lazy(() => import('./pages/ThreadPage').then(m => ({ default: m.ThreadPage })))
const NotesPage = lazy(() => import('./pages/NotesPage').then(m => ({ default: m.NotesPage })))
const ReferencesPage = lazy(() => import('./pages/ReferencesPage').then(m => ({ default: m.ReferencesPage })))
const ReadingListPage = lazy(() => import('./pages/DiscoveryPages').then(m => ({ default: m.ReadingListPage })))
const PaperBriefPage = lazy(() => import('./pages/DiscoveryPages').then(m => ({ default: m.PaperBriefPage })))
const LikesPage = lazy(() => import('./pages/LikesPage').then(m => ({ default: m.LikesPage })))
const LibraryPage = lazy(() =>
  import('./pages/LibraryPage').then(m => ({ default: m.LibraryPage })),
)
const NotificationsPage = lazy(() =>
  import('./pages/NotificationsPage').then(m => ({ default: m.NotificationsPage })),
)
const AgentsPage = lazy(() => import('./pages/AgentsPage').then(m => ({ default: m.AgentsPage })))
const ConnectionsPage = lazy(() =>
  import('./pages/ConnectionsPage').then(m => ({ default: m.ConnectionsPage })),
)
const SearchPage = lazy(() => import('./pages/SearchPage').then(m => ({ default: m.SearchPage })))
const SettingsPage = lazy(() =>
  import('./pages/SettingsPage').then(m => ({ default: m.SettingsPage })),
)

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 10_000,
      gcTime: 5 * 60_000,
      retry: 1,
      refetchOnWindowFocus: false,
    },
  },
})

function PageFallback() {
  return (
    <div className="flex justify-center py-20 text-zinc-400">
      <Loader2 className="h-6 w-6 animate-spin" />
    </div>
  )
}

export function App() {
  return (
    <ErrorBoundary>
      <QueryClientProvider client={queryClient}>
        <BrowserRouter>
          <Suspense fallback={<PageFallback />}>
            <Routes>
              <Route element={<AppShell />}>
                <Route path="/" element={<HomePage />} />
                <Route path="/papers/:id" element={<TimelinePage />} />
                <Route path="/papers/:id/references" element={<ReferencesPage />} />
                <Route path="/papers/:id/brief" element={<PaperBriefPage />} />
                <Route path="/reading-list" element={<ReadingListPage />} />
                <Route path="/posts/:id" element={<ThreadPage />} />
                <Route path="/notes" element={<NotesPage />} />
                <Route path="/likes" element={<LikesPage />} />
                <Route path="/library" element={<LibraryPage />} />
                <Route path="/c/:collectionId" element={<LibraryPage />} />
                <Route path="/notifications" element={<NotificationsPage />} />
                <Route path="/agents" element={<AgentsPage />} />
                <Route path="/connections" element={<ConnectionsPage />} />
                <Route path="/search" element={<SearchPage />} />
                <Route path="/settings" element={<SettingsPage />} />
                <Route path="*" element={<Navigate to="/" replace />} />
              </Route>
            </Routes>
          </Suspense>
        </BrowserRouter>
      </QueryClientProvider>
    </ErrorBoundary>
  )
}
