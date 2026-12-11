# X_paper 백엔드 인수

## 실행과 데이터

루트에서 `npm install`, `npm run dev`를 실행합니다. 서버는 `127.0.0.1:8787`에 바인딩합니다. 프런트엔드 워크스페이스가 있으면 `127.0.0.1:5180`에서도 Vite가 시작됩니다. 프런트엔드의 Vite 설정에서 `/api`를 다음과 같이 프록시하세요.

```ts
server: {
  host: '127.0.0.1',
  port: 5180,
  strictPort: true,
  proxy: {
    '/api': { target: 'http://127.0.0.1:8787', changeOrigin: true, ws: true },
  },
}
```

`npm run build`는 타입 검사와 워크스페이스 빌드를 실행합니다. `npm start`는 `apps/server/dist/main.js`를 실행합니다. `apps/web/dist/index.html`이 있으면 정적 파일과 HTML 탐색용 SPA 폴백을 제공합니다.

| 환경 변수 | 기본값과 의미 |
|---|---|
| `XPAPER_DATA_DIR` | `./data`. SQLite DB와 WAL, `pdfs/`, `tmp/`, `credentials.json`의 저장 경로입니다. 상대 경로는 기동 디렉터리를 기준으로 해석합니다. |

### HTTP·WS 요청 규칙

- HTTP와 WebSocket 모두 `Host: 127.0.0.1:8787` 또는 `localhost:8787`을 검증합니다. Origin이 있으면 같은 앱 원점 중 하나여야 합니다. `npm run dev` 중에는 두 loopback 호스트의 포트 5180 원점도 허용합니다.
- `POST`, `PUT`, `PATCH`, `DELETE`에는 모두 `X-XPaper-CSRF: 1`을 붙입니다. 브라우저는 상대 경로와 Vite 프록시를 사용합니다. CORS 허용 헤더는 제공하지 않습니다. 페이지 종료 시 진행도 전송에는 `fetch`의 `keepalive: true`를 사용합니다.
- JSON 요청에 `Content-Type: application/json`을 사용합니다. 업로드는 `multipart/form-data`로 전달하고 브라우저가 boundary를 설정하게 둡니다.
- `data/credentials.json`에는 공급자 ID별로 API 키 또는 OAuth 토큰이 Pi `auth.json` 형식으로 저장됩니다. 파일에는 비밀이 평문으로 저장되며 응답과 WebSocket에는 설정 상태만 포함됩니다. 키 변경·삭제·토큰 갱신은 직렬화합니다.
- 모델 서버에는 질문, 인용한 원문, 이전 대화 일부와 활성화한 도구의 결과가 전송됩니다. 읽기 도구는 미개방 본문도 조회할 수 있습니다. 전송 범위와 연결 주소를 에이전트 설정에 표시하세요. 답글은 HTML 실행과 외부 이미지 자동 로드를 끈 Markdown으로 표시합니다.

### Pi 연결

Node 22.23.5에서 확인했습니다. 최소 Node는 22.19입니다. 세 Pi 패키지는 모두 1.6.0으로 고정합니다. 서버의 단일 `Models` 컬렉션에서 내장 공급자와 등록한 로컬 공급자를 사용합니다.

1. `GET /api/providers`에서 공급자와 `auth.api_key`, `auth.oauth`를 확인합니다. 키는 공급자에 저장하고, 구독 로그인은 아래 OAuth 흐름을 따릅니다.
2. 로컬 연결은 `POST /api/local-providers`에 `{"name":"Local model","base_url":"http://127.0.0.1:1234/v1"}`을 보냅니다. API 기본값은 `openai-completions`입니다. 선택 필드는 `id`와 `api_key`입니다. 모델 목록은 등록한 base URL의 `/models`에서 읽습니다. 모델 서버가 v1 API를 제공하면 base URL에 `/v1`을 포함합니다.
3. `GET /api/providers/:id/models?refresh=1`로 목록을 갱신합니다. 로컬 모델 목록은 실행 중에 메모리에서 유지하며 재시작 후 처음 필요할 때 다시 가져옵니다. `reasoning`, `context_window`를 모델 목록이 생략하면 각각 `false`, 32768로 표시합니다.
4. 에이전트를 `{"adapter":"pi","config":{"provider":"local-model","model":"model-id","thinking":"off","tools":true,"max_turns":6,"max_output_tokens":1024}}`로 설정합니다. `provider`에는 등록 응답에 들어 있는 실제 ID를 넣습니다. `thinking`은 `off`, `low`, `medium`, `high` 중 하나입니다. `POST /api/agents/:id/test`는 같은 Pi Agent로 짧게 호출합니다.
5. 기존 `llm` 중 내장 공급자와 모델에 대응하는 행은 `pi`로 옮깁니다. 맞춤 주소나 모델의 대응 관계를 알 수 없는 행은 `mock`으로 전환합니다. 공급자별로 키를 설정하고, 맞춤 주소는 로컬 공급자로 등록해 에이전트를 다시 연결하세요. 예전 에이전트별 키는 자동으로 옮기지 않습니다.

#### OAuth 흐름

WebSocket에 연결하고 `POST /api/providers/:id/login`을 보내면 202 `{"login_id":"bade35c4-5b61-47d5-a7d5-c6f1f7651227"}`을 받습니다. 응답 전에 이벤트가 도착할 수 있으므로 `login_id`로 임시 보관하고 연결합니다. 재접속하면 진행 중인 URL·코드·입력 요청과 최근 종료 상태가 재전송됩니다.

- `open_url`의 `url`을 로그인 버튼으로 엽니다. `device_code`면 `url`과 복사 가능한 `user_code`를 표시합니다.
- `prompt`에 입력 형식인 `prompt_type`과 메시지가 옵니다. `select`면 `options[].id`를, `manual_code`면 공급자가 안내한 코드 또는 리디렉션 URL을 `POST /api/providers/login/:login_id/input`에 전달합니다. `secret` 입력은 화면에서 마스킹합니다.
- `waiting`이면 진행 중 상태를 표시합니다. `done`이면 공급자와 모델 목록을 다시 읽습니다. `error`는 실패·취소·시간 초과를 표시합니다. 취소는 `DELETE /api/providers/login/:login_id`를 호출합니다.
- 브라우저 콜백 리스너는 Pi가 서버와 같은 PC의 loopback에 엽니다. OpenAI와 OpenAI Codex는 1455, Anthropic은 기본 53692 또는 사용 가능한 포트, Radius는 1456, OpenRouter는 동적 포트를 사용합니다. OpenAI와 Codex의 브라우저 로그인을 동시에 진행하면 1455가 충돌할 수 있습니다. 브라우저에서 해당 loopback 주소에 연결할 수 있어야 합니다. Codex는 장치 코드 방식도 선택할 수 있습니다.

## 공유 계약과 프런트엔드 연결

`apps/web/package.json`에 `"@xpaper/shared": "1.0.0"`을 추가합니다. 타입·스키마·경로는 `@xpaper/shared`에서 가져옵니다. `routes.<이름>`은 `method`, `path`, `params`, `query`, `body`, `mediaType`, `responses`를 제공합니다. 쿼리와 경로의 ID, 숫자, 불리언은 URL에 들어가는 문자열을 받습니다. JSON 본문의 ID와 카운터는 숫자입니다. `AgentPatch.config`를 보내면 해당 어댑터 설정 전체를 교체합니다. 다른 PATCH 필드는 누락하면 유지합니다.

```ts
import { ApiError, createRound2Client, routes, ServerFrame, charLen } from '@xpaper/shared'
import type { Paper, Post, Job, TimelinePage, BusinessEvent, RouteInput } from '@xpaper/shared'

const api = createRound2Client()
const { data: paper } = await api.request('getPaper', { params: { id: String(paperId) } })
const { data: page } = await api.request('timeline', {
  params: { id: String(paper.id) },
  query: { revision: String(paper.revision), limit: '5' },
})
const { data: next } = await api.request('reveal', {
  params: { id: String(paper.id) },
  body: { revision: page.revision, after_seq: page.revealed_seq },
})
```

`createRound2Client`는 CSRF 헤더를 붙이고 요청과 성공 응답을 검증합니다. JSON, 204, multipart 입력, PDF Blob을 경로 계약에 따라 처리합니다. HTTP 실패의 `ApiError`에서 `status`, `code`, `details`를 확인하세요. 원본 PDF 링크는 브라우저에서 `/api/papers/<id>/pdf#page=<page>`로 열 수 있습니다.

타임라인 캐시 키에 `revision`을 포함합니다. 묶음은 최신순으로, 묶음 속 게시물은 `seq` 오름차순으로 표시합니다. `after_seq=0`으로 첫 묶음을 열고, 서버가 반환한 `revealed_seq`를 다음 요청에 사용합니다. 같은 시작점에는 최초에 저장한 묶음을 돌려줍니다. `caught_up`은 게시물을 모두 연 상태이고, `finished_at`은 독자가 완료를 표시한 시각입니다. 미개방 위치의 `around`는 `batch: null`과 대상 ID를 반환합니다.

## REST 엔드포인트

아래 예시는 같은 개발 환경의 실서버 또는 `app.request()` 테스트 응답에서 핵심 필드를 발췌했습니다. 중첩 객체와 전체 필드는 표의 스키마 이름 및 공유 계약을 따릅니다. 목록 커서는 발급받은 필터·정렬·한도에 귀속됩니다.

| 공유 키 | 메서드와 경로 | 입력 | 성공 응답과 예 |
|---|---|---|---|
| `uploadPaper` | POST `/api/papers` | multipart `file`, 선택 `collection_id` | 202 `{paper: Paper, duplicate: false}`. 동일 PDF는 200 `{paper: Paper, duplicate: true}`, 예를 들어 `paper.id: 1`을 다시 받습니다. |
| `listPapers` | GET `/api/papers` | `collection_id, recursive, status, state, q, sort, cursor, limit` | 200 `{items: Paper[], next_cursor}`. 재귀를 끈 상위 폴더가 비어 있으면 `{"items":[],"next_cursor":null}`. |
| `getPaper` | GET `/api/papers/:id` | ID | 200 Paper, 예 `{"id":1,"revision":2,"title":"Attention Is All You Need","status":"ready","post_count":279}`. |
| `patchPaper` | PATCH `/api/papers/:id` | `title, authors, year, venue, doi, arxiv_id` 부분 변경 | 200 Paper, 수정된 값 포함. |
| `deletePaper` | DELETE `/api/papers/:id` | ID | 204 빈 본문. |
| `dropPdf` | DELETE `/api/papers/:id/pdf` | ID | 200 Paper, `pdf_state: "dropped", pdf_bytes: 0`. 동일 해시를 다시 올리면 복구됩니다. |
| `getPdf` | GET `/api/papers/:id/pdf` | 선택 `Range: bytes=0-4` | 200/206 `application/pdf`. 실측 206에 `Content-Range: bytes 0-4/2215244`와 `%PDF-`. 범위를 벗어나면 416 빈 본문과 `Content-Range: bytes */2215244`. |
| `outline` | GET `/api/papers/:id/outline` | ID | 200 `{revision, sections: Section[]}`, 예 `sections[0].title: "Attention Is All You Need"`. |
| `reference` | GET `/api/papers/:id/refs/:ref_id` | 논문·인용 ID | 200 Reference `{id, label, text}`. `Post.meta.citations[].ref_id`로 조회합니다. |
| `reveal` | POST `/api/papers/:id/reveal` | `{revision, after_seq, count?}` | 200 Reveal, 예 `{"batch":{"first_seq":1,"last_seq":32},"revealed_seq":32,"caught_up":false}` 및 `posts, next_preview, remaining, revision`. |
| `timeline` | GET `/api/papers/:id/posts` | `revision, cursor, limit` | 200 TimelinePage, `{revision,batches:[{first_seq,last_seq,posts}],next_cursor,revealed_seq}`. |
| `around` | GET `/api/papers/:id/posts/around` | `seq`, 선택 `revision` | 200 Around, 예 `target_id: 1, revealed_seq: 311, batch.first_seq: 1, batch.last_seq: 32`. |
| `progress` | PUT `/api/papers/:id/progress` | `{revision, read_seq}` | 200 `{revision, read_seq, revealed_seq, finished, today}`. `read_seq`를 열린 범위 안에서 최대값으로 보관합니다. |
| `completion` | PUT `/api/papers/:id/completion` | `{revision, finished}` | 200 Paper, 완료를 해제하면 `finished_at: null`. |
| `getPost` | GET `/api/posts/:id` | ID | 200 Post, 실측 답글 `{"id":849,"kind":"reply","author_type":"agent","status":"done","parent_id":848,"root_id":3}`. |
| `thread` | GET `/api/posts/:id/thread` | 원문 또는 답글 ID | 200 `{root: Post, siblings: Post[], replies: Post[]}`. 메모 한 건과 agent 답글 한 건은 `replies` 두 건으로 반환됩니다. |
| `reply` | POST `/api/posts/:id/replies` | `{text,request_id}` | 201 `{post, jobs, placeholders}`. 실측 순서대로 `post.id: 848, jobs[0].id: 1, placeholders[0].id: 849`. 멘션 없는 메모는 뒷 배열 두 개가 빕니다. |
| `deletePost` | DELETE `/api/posts/:id` | 메모 또는 답글 ID | 204 빈 본문. 아래 답글도 삭제합니다. |
| `like` | PUT `/api/posts/:id/like` | 선택 `{note}`, 생략 가능 | 200 Post, `liked: true, like_note: "핵심"`. |
| `unlike` | DELETE `/api/posts/:id/like` | ID | 200 Post, `liked: false, like_note: null`. |
| `likes` | GET `/api/likes` | `paper_id, collection_id, q, sort, cursor, limit` | 200 `{items:[{post,paper,liked_at}],next_cursor}`. `paper`는 PaperSummary입니다. |
| `collections` | GET `/api/collections` | 없음 | 200 `{items: Collection[]}`. `parent_id`로 트리를 구성합니다. |
| `createCollection` | POST `/api/collections` | `name`, 선택 `kind,parent_id,color,icon,sort` | 201 Collection, 예 `{"id":1,"name":"검증 폴더","kind":"folder","parent_id":null,"paper_count":0}`. |
| `patchCollection` | PATCH `/api/collections/:id` | 생성 필드 부분 변경 | 200 Collection. 자기 하위로 이동하면 400입니다. |
| `deleteCollection` | DELETE `/api/collections/:id` | ID | 204 빈 본문. 하위 컬렉션과 멤버십도 삭제합니다. |
| `addMember` | PUT `/api/collections/:id/items` | `{item_type:"paper"\|"post",item_id}` | 204 빈 본문, 중복 포함. |
| `removeMember` | DELETE `/api/collections/:id/items/:item_type/:item_id` | 경로 값 | 204 빈 본문. |
| `collectionPosts` | GET `/api/collections/:id/posts` | `cursor, limit` | 200 `{items:[{post,paper,added_at}],next_cursor}`. 논문은 `listPapers`로 조회합니다. |
| `search` | GET `/api/search` | `q`, 선택 `scope,paper_id,cursor,limit` | 200 `{items:[{post,paper,snippet}],next_cursor}`. `q=attention`이면 스니펫에서 `<mark>` 강조를 확인할 수 있습니다. |
| `today` | GET `/api/stats/today` | 없음 | 200 `{"day":"2026-11-24","likes":0,"batches":29}`. 서버 현지 날짜입니다. |
| `notifications` | GET `/api/notifications` | `unread,cursor,limit` | 200 `{items: Notification[],next_cursor,unread_count}`. 예 `items[0].type: "agent_reply", items[0].post_id: 849`. |
| `readNotifications` | POST `/api/notifications/read` | `{ids:[3]}` 또는 `{all:true}` | 200 `{"unread_count":0}` 같은 남은 미확인 수. |
| `storage` | GET `/api/storage` | 없음 | 200 StorageUsage, 실측 `{"db_bytes":237568,"wal_bytes":1549152,"shm_bytes":32768,"pdf_bytes":3034627,"tmp_bytes":0,"cache_bytes":0,"papers":2,"posts":847}`. |
| `cleanup` | POST `/api/storage/cleanup` | 선택 `{old_jobs,vacuum}` | 200 정리 후 StorageUsage. `vacuum`은 제한된 incremental vacuum을 요청합니다. |
| `settings` | GET `/api/settings` | 없음 | 200 Settings, 아래 예시. |
| `updateSettings` | PUT `/api/settings` | `timeline, shred, storage` 안의 필드 부분 변경 | 200 Settings. 분할 설정은 다음 ingest부터 반영됩니다. |
| `providers` | GET `/api/providers` | 없음 | 200 `{items: Provider[]}`. 아래 연결 상태 예시 참고. |
| `providerModels` | GET `/api/providers/:id/models` | 선택 `refresh=1` | 200 `{items: ProviderModel[]}`. 모델에 `id,name,context_window,reasoning,input,cost`가 포함됩니다. |
| `putProviderKey` | PUT `/api/providers/:id/key` | `{key}` | 200 Provider, 예 `configured:true,source:"stored",type:"api_key"`. |
| `deleteProviderCredential` | DELETE `/api/providers/:id/credential` | 공급자 ID | 204 빈 본문. 환경 변수로 연결할 수 있으면 `source:"env"`로 돌아갑니다. |
| `startProviderLogin` | POST `/api/providers/:id/login` | 공급자 ID | 202 `{login_id}`. 진행 상황은 WS로 전송합니다. |
| `inputProviderLogin` | POST `/api/providers/login/:login_id/input` | `{value}` | 204 빈 본문. 입력 대기 중인 단계에만 보냅니다. |
| `cancelProviderLogin` | DELETE `/api/providers/login/:login_id` | 로그인 ID | 204 빈 본문. WS에서 `error` 상태로 종료합니다. |
| `localProviders` | GET `/api/local-providers` | 없음 | 200 `{items: LocalProvider[]}`. |
| `createLocalProvider` | POST `/api/local-providers` | `name,base_url`, 선택 `id,api,api_key` | 201 `{"id":"local-example","name":"Local model","base_url":"http://127.0.0.1:1234/v1","api":"openai-completions","has_api_key":false}`. |
| `patchLocalProvider` | PATCH `/api/local-providers/:id` | `name,base_url,api,api_key` 부분 변경 | 200 LocalProvider. `api_key:null`은 키를 삭제합니다. |
| `deleteLocalProvider` | DELETE `/api/local-providers/:id` | 공급자 ID | 204 빈 본문. 등록과 키를 삭제합니다. |
| `createAgentThread` | POST `/api/papers/:id/agent-threads` | `{agent_id,kind,section_id?,request_id}` | 202 `{job:Job,placeholder:Post}`. 예 `job.status:"queued",placeholder.kind:"agent_thread"`. |
| `agents` | GET `/api/agents` | 없음 | 200 `{items: Agent[]}`, 기본 `summarizer`와 `critic` 반환. |
| `presets` | GET `/api/agents/presets` | 없음 | 200 `{roles,connections}`. `connections`에 `{id:"acp",available:false}` 포함. |
| `createAgent` | POST `/api/agents` | AgentCreate | 201 Agent. `has_api_key: true`는 공급자에 키가 저장되어 있음을 뜻합니다. ACP는 400 `not_supported`를 반환합니다. |
| `patchAgent` | PATCH `/api/agents/:id` | AgentPatch | 200 Agent. `config`를 보내면 설정 전체를 교체합니다. |
| `deleteAgent` | DELETE `/api/agents/:id` | ID | 204 빈 본문. 기존 답글에는 `agent: null`이 남아 화면에서 ‘삭제된 에이전트’로 표시할 수 있습니다. |
| `testAgent` | POST `/api/agents/:id/test` | 없음 | 200 `{"ok":true,"latency_ms":320,"sample":"연결되었습니다."}` 또는 `{ok:false,error_code,error}`. |
| `jobs` | GET `/api/jobs` | `status,paper_id,agent_id,cursor,limit` | 200 `{items: Job[],next_cursor}`. |
| `job` | GET `/api/jobs/:id` | ID | 200 Job. 실측 `{"id":1,"status":"done","reply_post_id":849,"partial_text":null,"last_seq_no":49}`. |
| `cancelJob` | POST `/api/jobs/:id/cancel` | ID | 200 Job, 활성 작업 취소 후 `status: "cancelled", partial_text: null`. 종료된 작업에는 현재 상태를 반환합니다. |
| `retryJob` | POST `/api/jobs/:id/retry` | `{request_id}` | 201 새 Job. `reply_post_id`를 유지하고 `id`가 바뀝니다. |
| `ws` | GET `/api/ws` | WebSocket 업그레이드 | 101 업그레이드. 아래 이벤트 참고. |

키 없이 등록한 로컬 공급자 응답 예시입니다.

```json
{"items":[{"id":"local-example","name":"Local model","kind":"local","auth":{"api_key":true,"oauth":false},"configured":true,"source":null,"type":null,"model_count":1}]}
```

`cost`는 모델의 토큰 단가를, Job의 `cost`는 실제 작업의 Pi 사용량 USD 합계를 나타냅니다. 구독 OAuth는 비용을 0으로 표시하고 보고된 토큰을 일일 한도에 반영합니다. 공급자가 토큰 사용량을 생략하면 Pi 토큰 추정치를 사용합니다.

실제 기본 설정 응답입니다.

```json
{"timeline":{"batch_size":30,"mode":"stack"},"shred":{"target":120,"min":40,"keep_max":200,"hard_max":280},"storage":{"keep_pdf":true}}
```

대표 오류 본문입니다.

```json
{"error":{"code":"csrf_required","message":"요청에 X-XPaper-CSRF 헤더가 필요합니다.","details":{}}}
```

`409`의 `stale_revision`은 논문을 재조회하고 `cursor_conflict`는 현재 타임라인과 묶음 경계를 재조회합니다. 같은 `request_id`로 같은 답글 또는 재시도를 보내면 기존 ID를 받습니다. 다른 요청을 같은 ID로 보내면 `409 request_id_conflict`입니다. 대기열 포화와 토큰 예약 초과는 각각 `429 queue_full`, `429 budget_exceeded`입니다. 원본이 제거되면 `409 pdf_dropped`가 반환됩니다.

### WebSocket

현재 페이지와 같은 호스트에서 `/api/ws`에 연결합니다. 제어 프레임은 클라이언트 `{"type":"ping"}`, 서버 `{"type":"pong"}`입니다. 30초 간격으로 ping을 보낼 수 있습니다. 그 외 프레임은 `{type, ts, data}`이며 `ServerFrame.parse`로 검증합니다.

| 이벤트 | `data` 예 또는 구조 |
|---|---|
| `paper.ingest` | `{"paper_id":1,"revision":1,"stage":"index","progress":0.95}`. `extract → structure → shred → index` 순서입니다. |
| `paper.updated` | `{paper: Paper}`. 예: `paper.status: "ready", paper.revision: 1`. |
| `post.created` | `{post: Post}`. 메모 `id: 848`과 답글 자리 `id: 849`가 각각 생성됩니다. |
| `post.updated` | `{post: Post}`. 예: `post.id: 849, post.status: "done"`. |
| `post.deleted` | `{post_id,root_id,paper_id,revision}`. 해당 root 스레드와 좋아요·논문 집계를 무효화합니다. |
| `job.updated` | `{job: JobSummary}`. 예: `job.id: 1, job.status: "done", job.reply_post_id: 849`. |
| `job.delta` | `{"job_id":1,"post_id":849,"revision":1,"seq_no":1,"text":"이 "}`. |
| `job.status` | `{"job_id":1,"post_id":849,"revision":2,"text":"📄 3절을 읽는 중"}`. 읽기 전용 도구 실행과 첫 조각 없이 30초가 경과한 경우에 보냅니다. |
| `provider.login` | `{"login_id":"bade35c4-5b61-47d5-a7d5-c6f1f7651227","provider_id":"openai-codex","state":"prompt","prompt_type":"select","options":[{"id":"browser","label":"Browser login"}]}`. |
| `notification.created` | `{notification: Notification,unread_count}`. 예: `notification.type: "agent_reply", notification.post_id: 849`. |

```json
{"type":"job.delta","ts":"2026-11-23T21:00:34.078Z","data":{"job_id":1,"post_id":849,"revision":1,"seq_no":1,"text":"이 "}}
```

새 메모와 자리의 `post.created` 뒤에 queued 작업 이벤트가 옵니다. 201 응답보다 이벤트가 먼저 도착할 수 있으므로 ID로 upsert합니다. 실행 중에는 조각의 `seq_no`를 누적합니다. 재접속할 때 먼저 구독하고 조각을 버퍼링한 뒤 GET Job의 `partial_text`로 텍스트를 교체합니다. 그 다음 `last_seq_no`보다 크고 연속적인 조각을 반영합니다. 순번이 비면 다시 조회하세요. 종료 이벤트가 먼저 도착하면 이전 GET 스냅숏을 폐기하고 최종 Post를 조회합니다.

## 미디어와 에이전트 스레드

미디어 게시물은 일반 원문 게시물처럼 `seq`와 `source`를 가집니다. `bbox`는 pdf.js의 scale 1 viewport 기준 `[x0,y0,x1,y1]` 좌표이고 페이지 번호는 1부터 시작합니다.

```json
{
  "kind": "media",
  "media": {
    "type": "figure",
    "label": "Figure 2",
    "caption": "Figure 2: Scaled Dot-Product Attention.",
    "alt_text": "Query Key Value",
    "page": 4,
    "bbox": [108, 83, 504, 296],
    "display": "crop"
  }
}
```

`media.type`은 `figure`, `table`, `equation` 중 하나입니다. 라벨과 캡션이 없으면 해당 값은 `null`입니다. 영역 추정이 어려운 캡션에는 `bbox:null, display:"page"`를 반환합니다. 검색은 캡션과 영역 안에서 추출한 `alt_text`를 모두 색인합니다. 본문의 `meta.media_refs`와 미디어의 `meta.mentioned_by`는 게시물 **ID** 배열입니다. 직접 조회할 수 없는 미개방 게시물은 원문이 열린 뒤 조회할 수 있습니다.

스레드 종류는 `key_points`, `section_summary`, `explain_like_student`입니다. 섹션 요약에는 `section_id`가 필요하고 다른 종류에서도 섹션을 지정해 범위를 좁힐 수 있습니다. 생성 요청이 반환한 `placeholder.id`는 완료된 스레드의 첫 게시물 ID입니다. 타임라인 첫 페이지의 `agent_threads`에 완료된 스레드를 최신순으로 반환합니다. 원문 묶음 위에 별도로 배치할 수 있으며 원문 진행도와 묶음 페이지네이션에는 포함되지 않습니다. 각 항목은 `{id,kind,anchor_seq,posts}`이고 `anchor_seq`는 첫 게시물의 첫 인용 원문 위치입니다. 개별 게시물의 `quotes`는 게시물 ID가 아닌 원문 **seq** 배열입니다. 타임라인의 `around` 경로로 해당 원문을 찾습니다.

각 스레드는 3~10개 게시물을 한 번에 저장합니다. 게시물은 `charLen(text) <= settings.shred.keep_max`와 유효한 인용 원문 seq를 검사합니다. 진행 중 `job.delta`는 JSON 스레드 초안이므로 UI에는 진행 상태를 표시하고 완료 이후 `agent_threads`를 다시 가져오세요. 실패, 취소, 재시도의 자리 ID 처리와 `request_id` 멱등성은 답글 작업과 같습니다.

네 가지 읽기 전용 도구는 현재 논문에 한정됩니다. `get_posts`는 범위나 섹션에서 최대 12개, `search_paper`는 최대 6개를 반환합니다. `get_reference`는 ID나 라벨로 참고문헌 1개를, `get_media`는 게시물 ID로 캡션과 alt 텍스트 및 인접 원문 최대 4개를 반환합니다. 미개방 원문은 `unrevealed:true`로 표시합니다. Pi는 인용 자료와 도구 응답을 데이터로 받습니다.

## 검증 수치와 범위

Windows x64의 Node 22.23.5에서 두 fixture의 `text`·`list` 게시물 중 `charLen` 40~200인 비율을 집계했습니다. 미디어, 제목, 코드는 분모에서 제외했습니다.

| 표본 | 전체 변경 전 → 후 | 본문·목록 40~200자 변경 전 → 후 | 그림 | 표 | 수식 | 페이지 카드 |
|---|---:|---:|---:|---:|---:|---:|
| Attention Is All You Need (1706.03762) | 311 → 279 | 218/278 (78.4%) → 218/240 (90.8%) | 5 | 4 | 6 | 0 |
| Deep Residual Learning for Image Recognition (1512.03385) | 536 → 463 | 414/492 (84.1%) → 414/423 (97.9%) | 7 | 15 | 2 | 0 |

두 표본에서 식 번호, 그림과 표 라벨, 양방향 게시물 연결, viewport 안의 크롭 좌표를 검사했습니다. 크롭 범위는 PDF 연산자와 글자 배치를 이용한 추정입니다. 복잡한 벡터 그림과 인라인 수식의 일부 글자 조각은 여전히 원문에서 확인할 수 있습니다.

`npm install`, `npm test` 22개, `npm run build`가 통과했습니다. 로컬 테스트 공급자로 실제 Pi Agent의 도구 호출과 다음 응답, 스트리밍 중 취소와 소켓 종료를 검증했습니다. 빌드한 서버에서 내장 공급자 43개와 OAuth 로그인 공급자 9개를 조회하고, 키 없는 로컬 모델로 멘션에 응답하고, mock 스레드 3개 게시물이 타임라인에 나타나는 것을 확인했습니다. OpenAI Codex 브라우저 인증 URL과 재접속 시 URL 재전송을 WS에서 확인한 다음 로그인을 취소했습니다. 실계정 로그인 완료와 토큰 발급은 미검증입니다.

### 데이터 세대

신규 추출 결과는 `revision:2`, `shred_version:2`입니다. 이전 `revision:1` 논문은 기존 게시물과 읽기 기록을 계속 사용할 수 있습니다. 기존 PDF를 새 미디어 형식으로 확인하려면 새 `XPAPER_DATA_DIR`에서 서버를 시작하고 원본을 다시 올립니다. 동일 데이터 폴더에서 같은 SHA의 파일을 다시 올리면 기존 논문이 반환됩니다.

## 프런트 작업 목록

- 연결 화면에서 내장 공급자·로컬 공급자·모델을 조회하고 키를 등록하거나 OAuth 이벤트와 사용자 입력을 연결합니다.
- `apps/web/src/lib/api.ts`에서 `createRound2Client`를 사용하고 `AgentProfile` 타입으로 에이전트 생성·수정 화면을 연결합니다. 기존 `createClient`는 M1 화면에만 Pi 프로필을 `llm` 표시 형식으로 변환합니다. 서버와 새 클라이언트의 실제 어댑터 값은 `pi`와 `mock`입니다.
- `media`의 bbox를 브라우저 pdf.js 캔버스에서 크롭하고, 페이지 카드·라이트박스·관련 본문 카드와 최근 40장의 메모리 LRU를 연결합니다. 원본을 제거한 논문에서는 캡션과 alt 텍스트를 표시합니다.
- `agent_threads`를 타임라인에서 표시하고 `quotes`를 원문 위치로 연결합니다. `job.status`는 작업 진행 문구에 사용합니다.
