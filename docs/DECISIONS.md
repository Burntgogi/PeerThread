# X_paper M1 최종 결정 (구현 기준)

2026-11-24 · 우선순위: **이 문서 > AUDIT.md §5 부록 > DESIGN.md v0.2**. 충돌하면 위가 이긴다.

## 1. 런타임
- 이 PC의 Node 는 22.17.1. 시스템 Node 를 올리지 않는다. `engines.node: ">=22.13"`.
- pi-ai(`@earendil-works/pi-ai` 1.6.0)는 Node ≥22.19 를 요구한다. 따라서 `llm` 어댑터는 **엔진 2종**:
  - `openai` (기본): `fetch` 기반 OpenAI 호환 `/v1/chat/completions` 스트리밍(SSE). Ollama(`http://127.0.0.1:11434/v1`), LM Studio(`http://127.0.0.1:1234/v1`), OpenAI 등.
  - `pi` (선택): `@earendil-works/pi-ai` 를 **optionalDependency + 동적 import**. 런타임이 지원하지 않거나 미설치면 연결 테스트에서 명확한 오류. Pi 하네스를 뒤에 두는 자리는 이 엔진(M3 에 pi-agent-core 로 확장).
- `acp`(DSH, pi-acp 등)는 M2. M1 에서는 어댑터 인터페이스와 `adapter: "acp"` 를 등록 거부(400 `not_supported`)로만 둔다.

## 2. M1 범위 (AUDIT §5-1 을 아래처럼 조정)
포함: PDF 업로드→추출→분할, stack 타임라인 + 저장된 묶음(`paper_batches`) + "+30", 읽은 위치(가장 멀리 본 seq), 좋아요 + 좋아요 모아보기(논문별/컬렉션별 필터, 원위치 이동), 컬렉션(트리, 종류 라벨 project/folder/list, 논문 다대다), 에이전트 등록(mock/llm) + @멘션 → 스트리밍 답글, 내 메모 답글, 알림(앱 내부), 전문 검색 API(FTS5, 화면은 간단한 검색창 하나), 저장 공간 화면(용량 표시 + 정리 버튼).
제외(후속): 태그, 드래그 트리, 예약 복습(FSRS), 주간 통계·배지·스트릭, 서버 이미지 렌더(`@napi-rs/canvas`)와 렌더 캐시, keyring(아래 4절), ACP, 재분할 이관.
"오늘" 카드는 단순 집계(오늘 연 묶음 수, 좋아요 수)만. 목표·배지는 기본 꺼짐.

## 3. 그림·수식·원문
- 서버는 텍스트만 추출. Post 에 `source: {page, bbox} | null` (page 1부터, viewport 좌상단 기준 PDF pt).
- 그림/표 게시물은 캡션 텍스트 + "원문 보기". `GET /api/papers/:id/pdf` (Range 200/206/416 지원)를 브라우저가 `#page=N` 으로 연다. 프런트가 pdfjs-dist 로 해당 페이지 영역을 그려도 된다(선택).

## 4. 비밀값·보안 (로컬 단일 사용자)
- 서버는 `127.0.0.1` 에만 바인딩. 모든 HTTP·WS 요청에서 Host 가 `127.0.0.1:<port>` 또는 `localhost:<port>` 인지 검사. Origin 이 있으면 앱 원점(및 dev 의 `http://localhost:5173`/`http://127.0.0.1:5173`)과 정확히 일치해야 함.
- 변경 요청(POST/PUT/PATCH/DELETE)은 헤더 `X-XPaper-CSRF: 1` 필수(외부 페이지는 preflight 에서 막힘). CORS 허용 헤더 응답은 내지 않는다(dev 는 Vite 프록시 사용).
- API 키: M1 은 keyring 대신 `data/secrets.json`(파일 권한은 기본, 평문 경고를 설정 화면에 표시) 또는 에이전트 설정의 `api_key_env`(단일 환경변수 이름)로 참조. 키는 응답·로그·WS 에 절대 넣지 않는다(`has_api_key: boolean` 만 노출).
- 업로드: 스트리밍으로 받아 100 MiB 초과 시 413, 임시 파일 삭제. `%PDF-` 서명 검사. 저장 경로는 sha256 64자 hex 로만 구성.

## 5. 프런트 연동 규칙
- 계약 원본은 `packages/shared` (zod). 프런트는 반드시 여기서 타입·스키마·경로를 import 한다. 손으로 타입을 다시 만들지 않는다.
- 백엔드 담당은 `docs/IMPLEMENTATION_NOTES.md` 에 실행 방법, 엔드포인트 표, 실제 응답 예시, DESIGN/AUDIT 와 달라진 점을 남긴다. 프런트 담당은 이 문서와 `packages/shared` 를 기준으로 만든다.

## 6. §14 결정
stack 기본 / 참고문헌은 타임라인 제외(인용 표식에서 접근) / 첫 실제 모델 = Ollama loopback(OpenAI 호환) / 구독형 OAuth 는 M1 제외.
