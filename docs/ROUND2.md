# X_paper 2차 결정 — Pi 코어 에이전트 + 트위터식 미디어 게시물

2026-11-24 · 사용자 지시로 확정. **이 문서가 DECISIONS.md 의 해당 항목(1절 런타임, 2절 제외 목록의 서버 렌더 대체, 3절 그림·수식)을 대체한다.**

## A. 런타임
- 시스템 Node 를 **22.23.5 LTS** 로 올린다(MSI, `C:\nodejs`, 같은 메이저라 better-sqlite3 ABI 동일). `engines.node: ">=22.19"`.
- `@earendil-works/pi-ai`, `@earendil-works/pi-agent-core`, `@earendil-works/pi-schema` 는 **정식 dependency** (optional 아님). 버전은 정확히 고정.

## B. 에이전트 = Pi 하네스가 작동 코어
- 자체 fetch 기반 `openai` 엔진과 Ollama 전용 경로·문구는 **삭제**. 어댑터는 `pi`(기본·유일한 실제 경로)와 `mock`(테스트·데모) 두 개. `acp` 는 계속 M2(등록 거부).
- 모든 에이전트 실행은 `pi-agent-core` 의 `Agent` 로 한다. 모델 호출은 앱 전역 `Models` 컬렉션(`pi-ai`)을 통한다. 하네스(큐·예약·취소·재시도·WS 스트리밍·request_id 멱등)는 기존 것을 유지하고 그 안에서 Agent 를 돌린다.
- **연결 3종 (같은 Models 컬렉션에 공존)**
  1. **구독(OAuth)**: pi-ai 가 로그인 흐름을 제공하는 공급자(예: OpenAI Codex = ChatGPT Plus/Pro, GitHub Copilot, Anthropic 구독 등 — 설치된 pi-ai 에서 실제로 login 을 지원하는 공급자를 런타임에 열거). 로그인 흐름(브라우저 URL·디바이스 코드·콜백)은 서버가 진행하고 상태를 REST+WS 로 프런트에 중계.
  2. **외부 API 키**: pi-ai 내장 공급자 전부(OpenAI, Anthropic, Google, OpenRouter, DeepSeek, Mistral, Groq, xAI …). 키는 공급자 단위로 저장.
  3. **로컬 AI**: 사용자가 등록하는 OpenAI 호환 엔드포인트(이름 + base_url + 선택 키). `createProvider()` + `openAICompletionsApi()` 로 등록하고, `/v1/models` 로 모델 목록을 새로고침. LM Studio·llama.cpp·vLLM·Ollama 등 무엇이든 같은 방식(특정 제품 하드코딩 금지, 프리셋 URL 예시만).
- **자격 증명 저장**: pi-ai `CredentialStore` 계약을 구현한 파일 저장소 `data/credentials.json`(pi 의 auth.json 형식과 호환, OAuth 토큰 갱신은 `modify` 안에서 직렬화). 키·토큰은 응답·로그·WS 에 절대 포함하지 않는다. 화면에는 `configured`, `source`(stored/env/oauth), `type` 만.
- **API (shared 계약에 추가)**
  - `GET /api/providers` → `{items:[{id,name,kind:"builtin"|"local",auth:{api_key:boolean,oauth:boolean},configured:boolean,source:string|null,model_count}]}`
  - `GET /api/providers/:id/models` (`?refresh=1` 로 동적 새로고침) → `{items:[{id,name,context_window,reasoning,input:("text"|"image")[],cost}]}`
  - `PUT /api/providers/:id/key {key}` / `DELETE /api/providers/:id/credential`
  - `POST /api/providers/:id/login` → `{login_id}`; WS `provider.login` 이벤트 `{login_id,provider_id,state:"open_url"|"device_code"|"prompt"|"waiting"|"done"|"error",url?,user_code?,message?}`; 사용자가 입력해야 하는 값은 `POST /api/providers/login/:login_id/input {value}`; 취소 `DELETE /api/providers/login/:login_id`.
  - `GET/POST/PATCH/DELETE /api/local-providers` (`{id,name,base_url,api:"openai-completions"|"openai-responses"|"anthropic-messages",has_api_key}`)
  - Agent config(adapter=`pi`): `{provider, model, thinking:"off"|"low"|"medium"|"high", tools:boolean, max_turns, max_output_tokens}`; 연결 테스트는 같은 경로로 짧은 호출.
- **에이전트 도구 (읽기 전용, pi-schema 로 정의)**: `get_posts({from_seq,to_seq}|{section_id})`, `search_paper({q})`, `get_reference({ref_id|label})`, `get_media({post_id})`(캡션·alt 텍스트·주변 문단). 열리지 않은 위치도 읽을 수 있되 응답에 표시. 파일·셸·네트워크 도구 없음. `max_turns` 기본 6. 도구 호출은 WS `job.status` 로 "📄 3절을 읽는 중" 처럼 보여 준다(트친이 타이핑 중인 느낌).
- **비용·한도**: 예약 → pi-ai `usage`(토큰·`cost.total`)로 정산. 구독(OAuth)은 비용 0 으로 표시하되 토큰 한도는 적용.
- **에이전트가 논문을 찢어 주는 스레드** (원 요청 핵심): `POST /api/papers/:id/agent-threads {agent_id, kind:"key_points"|"section_summary"|"explain_like_student", section_id?, request_id}` → 에이전트가 120자 규칙(shared `charLen`)으로 3~10개 게시물 스레드를 작성해 **타임라인에 에이전트 게시물로 등장**(원문 seq 를 `quotes` 로 인용, 인용 카드처럼 표시). 큐·취소·재시도는 멘션과 동일.
- mock 어댑터는 유지(도구 이벤트도 흉내). 기본 시드 에이전트 `@summarizer`, `@critic` 은 mock 으로 두고, 설정 화면에서 공급자를 연결하면 바꿀 수 있게.

## C. 트위터식 미디어 게시물 (수식·그림·표)
- 원칙: **글은 글로, 그림은 사진처럼.** 그림 내부 글자·표 셀·수식 조각을 짧은 텍스트 게시물로 내보내지 않는다.
- shredder/추출기: 그림(벡터·이미지 영역 + 캡션), 표(캡션 + 셀 격자 영역), 표시 수식(가운데 정렬·수학 글꼴 비율·식 번호 단서) 영역을 감지해 그 안의 텍스트 조각은 본문 흐름에서 제외하고 **게시물 1개**로 만든다:
  `kind: "media"`, `media: {type:"figure"|"table"|"equation", label:string|null /* "Figure 2", "Table 1", "(3)" */, caption:string|null, alt_text:string /* 영역 내 추출 텍스트, 검색 색인용 */, page:number, bbox:[x0,y0,x1,y1]|null, display:"crop"|"page"}`.
  bbox 를 확신할 수 없으면 `display:"page"`(페이지 통째 카드).
- 본문 게시물 중 "Figure 2 / Fig. 2 / Table 1 / Eq. (3) / 그림 2 / 표 1 / 식 (3)" 을 언급하면 `meta.media_refs:[post_id]` 로 연결 → 프런트는 **인용 트윗 카드**처럼 작게 미디어를 붙여 보여 준다. 미디어 게시물에는 역참조 `meta.mentioned_by:[post_id]`("관련 본문 N").
- 렌더링은 **브라우저에서 pdf.js** 로: 화면에 들어올 때 해당 페이지의 bbox 를 캔버스로 크롭 렌더(사진 카드), 클릭 → 라이트박스(확대, "페이지 전체 보기", "관련 본문" 탭). 서버 이미지 렌더·서버 캐시는 만들지 않는다(디스크 캐시 0). 브라우저 쪽은 메모리 LRU(최근 40장, objectURL 해제)만.
- 지표: 40~200자 비율은 **텍스트 게시물만** 분모로 계산하고 목표 ≥90%. 미디어 게시물 수와 감지 실패(페이지 카드로 대체된 수)를 따로 보고.
- 원본 PDF 가 dropped 면 미디어 카드는 캡션 + alt_text 텍스트 카드로 대체하고 "원본 다시 첨부" 안내.

## D. 작업 분담
1. 오케스트레이터: Node 업그레이드 — **완료(2026-11-24, v22.23.5, 기존 테스트 16개 통과)**. 5173 포트는 다른 로컬 프로젝트와 충돌하므로 X_paper Vite dev 포트는 **5180** 으로 옮긴다(서버 dev Origin 허용 목록도 함께).
2. 백엔드(Sol): A·B·C 의 서버/shared/shredder 부분, 테스트, IMPLEMENTATION_NOTES 갱신.
3. 프런트(Gemini): 공급자 연결 화면(구독 로그인·API 키·로컬 엔드포인트), 에이전트 마법사 개편, 미디어 카드·라이트박스·인용 카드, 에이전트 스레드 표시, 도구 진행 표시.
4. 마무리(Opus): 통합 검증·다듬기.
