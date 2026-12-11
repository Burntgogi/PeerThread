# X_paper 리서치 노트 — 참고할 오픈소스

- 조사일: 2026-11-24 (같은 날 2차 개정: 전체 스택 TypeScript 확정에 따라 2.1, 2.4 갱신, 2.8 추가)
- 별 개수(stars)는 `gh api repos/<owner>/<repo>` 로 조사일에 직접 조회한 값이다(천 단위 반올림). 조회하지 못한 항목은 **미검증**으로 표기했다.
- 라이선스는 GitHub API의 SPDX 값이다. API가 `NOASSERTION`/`null` 을 돌려준 항목은 "확인 필요"로 적었으니, 코드를 실제로 가져다 쓰기 전에 LICENSE 파일을 직접 확인해야 한다.
- 원칙: 아래 저장소의 **코드를 복사하지 않는다.** 라이브러리로 의존하거나(허용 라이선스), 설계 패턴만 차용한다.

## 1. 핵심 결론 (DESIGN.md 에 반영된 것)

1. **PDF 추출은 pdfjs-dist(Apache-2.0)로 한다.** 스택이 TypeScript 로 확정되어 PyMuPDF(AGPL)는 쓰지 않는다. pdf.js 는 글자 조각의 위치·크기·글꼴만 주므로 줄·블록·단 구성은 직접 만든다. `Extractor` 인터페이스 뒤에 두어 후속에 GROBID/Docling 을 외부 서비스로 붙일 수 있게 한다.
2. **수식의 LaTeX 복원은 MVP 에서 하지 않는다.** Nougat/Marker/MinerU 는 GPU·수 GB 모델이 필요하다. MVP 는 수식 영역을 PDF 에서 잘라낸 이미지로 보여주고, LaTeX 변환은 선택형 추출기(후속)로 둔다.
3. **Pi 는 안쪽 부품으로, DSH 는 바깥 손님으로 쓴다.** 백엔드가 TypeScript 이므로 `pi-ai`(통합 LLM API)를 프로세스 안에 import 해 직접 LLM 호출 어댑터로 쓴다(M1). 도구가 필요해지면 `pi-agent-core` 를 더한다(M3). DSH 는 개발자 프리뷰라 내장하지 않고 ACP 서브프로세스로 연결한다(M2). Pi 코딩 에이전트·Gemini CLI·Claude Code·Codex 도 같은 ACP 어댑터로 붙는다.
4. **"논문을 피드로" 계열 기존 앱은 전부 "논문 발견(초록 카드 스와이프)"용이다.** 한 편의 본문을 타임라인으로 쪼개 읽는 제품은 찾지 못했다. X_paper 의 차별점이 여기에 있다.
5. **타임라인 가상화는 react-virtuoso 를 쓴다.** "+30"이 위쪽에 끼워 넣는(prepend) 동작이라, prepend 시 스크롤 위치 보존을 기본 지원하는 쪽이 유리하다.

## 2. 저장소 표

### 2.1 PDF → 구조화 텍스트

| 저장소 | Stars | 라이선스 | 빌릴 것 | 피할 것 |
|---|---|---|---|---|
| [mozilla/pdf.js](https://github.com/mozilla/pdf.js) (`pdfjs-dist` 6.x) | 54.2k | Apache-2.0 | **MVP 추출기로 채택.** `getTextContent()` 의 글자 조각(위치 행렬·폭·글꼴 식별자), `getOperatorList()` 의 이미지 위치, `commonObjs` 의 실제 글꼴 이름. Node 에서 `@napi-rs/canvas` 로 영역 렌더링. 후속의 브라우저 원문 뷰어도 같은 라이브러리 | 줄·블록·읽기 순서를 주지 않는다. 직접 구성해야 한다. Node 22.13 이상 필요 |
| [unjs/unpdf](https://github.com/unjs/unpdf) | 1.3k | MIT | pdf.js 서버리스 빌드를 감싼 간편 API(`extractText`, `getDocumentProxy`). Node 설정 방식 참고 | 저수준 항목이 필요해 결국 pdf.js 를 직접 쓰게 된다. 래퍼를 거치면 버전 통제가 멀어져 채택하지 않음 |
| [opengovsg/pdf2md](https://github.com/opengovsg/pdf2md) | 0.5k | MIT | pdf.js 출력에서 글꼴 높이 분포로 제목 수준을 정하고, 머리글·바닥글 반복을 제거하는 변환 단계 구성 | Markdown 출력용이라 좌표를 버린다. 단계 설계만 참고 |
| [Hopding/pdf-lib](https://github.com/Hopding/pdf-lib) | 8.7k | MIT | 없음 | PDF 생성·수정용이며 텍스트 추출 기능이 없다. 2024-07 이후 커밋 없음 |
| [pymupdf/PyMuPDF](https://github.com/pymupdf/PyMuPDF) | 11.2k | AGPL-3.0 | 블록/스팬/폰트 크기/bbox 를 주는 출력 구조(우리 `Block/Line/Span` 타입의 모델) | **채택 안 함.** Python 이고 AGPL. JS 판(mupdf.js)도 AGPL |
| [pymupdf/pymupdf4llm](https://github.com/pymupdf/pymupdf4llm) | 2.3k | AGPL-3.0 | 다단 읽기 순서, 헤더 감지 휴리스틱(폰트 크기 히스토그램) 아이디어 | Markdown 한 덩어리 출력이라 문장별 좌표가 사라진다. 그대로 쓰지 않는다 |
| [grobidOrg/grobid](https://github.com/grobidOrg/grobid) (구 kermitt2/grobid) | 5.2k | Apache-2.0 | 논문 전용 구조화(TEI XML): 제목/저자/초록/섹션/참고문헌/인용 연결, 좌표 포함. 후속 "고품질 추출기"(HTTP 로 호출하는 외부 서비스 어댑터) | Java 서버(Docker) 필요, Windows 네이티브 실행이 번거롭다. MVP 필수 의존성으로 두지 않는다 |
| [docling-project/docling](https://github.com/docling-project/docling) | 70.9k | MIT | 레이아웃 모델 + 표 구조 + 읽기 순서, 통합 문서 모델(DoclingDocument). 배포용 대체 추출기 1순위 | 모델 다운로드와 초기 로딩이 무겁다. 첫 실행 경험을 해친다 |
| [datalab-to/marker](https://github.com/datalab-to/marker) | 41.0k | Apache-2.0 (모델 가중치 조건은 확인 필요) | 수식→LaTeX, 표, 다단 처리 품질. 선택형 "수식 복원" 추출기 | GPU 없으면 느리다. 가중치 사용 조건을 배포 전에 확인 |
| [opendatalab/MinerU](https://github.com/opendatalab/MinerU) | 84.2k | 확인 필요 (API: NOASSERTION, 과거 AGPL 계열) | 수식/표/그림을 블록 타입으로 분리한 중간 JSON 스키마 | 의존성·모델 용량이 크다. 라이선스 불명확 |
| [facebookresearch/nougat](https://github.com/facebookresearch/nougat) | 10.1k | MIT (모델은 CC-BY-NC 로 알려짐, 확인 필요) | 논문 페이지→LaTeX 포함 마크업. 수식 복원 참고 | 2025-02 이후 커밋 없음. 환각/반복 출력 문제, 좌표 없음 |
| [allenai/papermage](https://github.com/allenai/papermage) | 0.8k | Apache-2.0 | "레이어" 개념: 같은 텍스트 위에 문장/문단/섹션/인용 스팬을 오프셋으로 겹쳐 두는 모델. 우리의 `src_start/src_end` 설계 근거 | 2024-11 이후 정체. 의존하지 말고 모델만 참고 |
| [allenai/science-parse](https://github.com/allenai/science-parse) | 0.7k | Apache-2.0 | 없음(역사적 참고) | 사실상 중단. GROBID 로 대체됨 |
| [allenai/s2orc-doc2json](https://github.com/allenai/s2orc-doc2json) | 0.5k | Apache-2.0 | GROBID TEI → 문단/인용 스팬 JSON 변환 스키마 | 정체 |
| [Unstructured-IO/unstructured](https://github.com/Unstructured-IO/unstructured) | 15.8k | Apache-2.0 | 요소 타입 분류 체계(Title/NarrativeText/ListItem/Table/Formula) | 논문 특화가 아니고 의존성이 크다 |
| [microsoft/markitdown](https://github.com/microsoft/markitdown) | 198.1k | MIT | 없음 | 구조·좌표 정보가 없어 타임라인용으로 부족 |
| [nipunsadvilkar/pySBD](https://github.com/nipunsadvilkar/pySBD) | 0.9k | MIT | 약어·소수점·괄호를 다루는 규칙 목록. 우리 보호 규칙의 참고 자료 | Python. 라이브러리로는 쓰지 않고 `Intl.Segmenter` + 자체 규칙으로 구현 |
| [Tessmore/sbd](https://github.com/Tessmore/sbd) | 0.2k | MIT | JS 문장 분리기. 약어 목록 참고 | 2023 이후 정체. 의존하지 않음 |
| [wojtekmaj/react-pdf](https://github.com/wojtekmaj/react-pdf) | 11.2k | MIT | pdf.js 의 React 래퍼. 후속 원문 뷰어 | MVP 에서는 서버가 WebP 로 렌더한 영역만 쓴다 |

### 2.2 논문 읽기 UX / "논문을 피드로"

| 저장소·서비스 | Stars | 라이선스 | 빌릴 것 | 피할 것 |
|---|---|---|---|---|
| [IsaacGemal/wikitok](https://github.com/IsaacGemal/wikitok) | 1.3k | MIT | 세로 무한 피드 + 하트 저장 + 저장 목록이라는 최소 구성. 서버 없이도 중독성 있는 피드가 된다는 증명 | 랜덤 문서 무한 공급 구조. 우리는 끝이 있는 피드여야 한다 |
| [Miguel07Alm/arxivtok](https://github.com/Miguel07Alm/arxivtok) | 92 | MIT | arXiv 초록을 카드로 넘기는 UI | 발견용 앱이다. 본문 읽기와 무관 |
| [karpathy/arxiv-sanity-lite](https://github.com/karpathy/arxiv-sanity-lite) | 1.7k | MIT | 태그 기반 개인화, SQLite 한 파일로 운영하는 단순함 | 2023 이후 정체 |
| [karpathy/arxiv-sanity-preserver](https://github.com/karpathy/arxiv-sanity-preserver) | 5.8k | MIT | "라이브러리에 저장 → 유사 논문" 흐름 | 중단됨 |
| [allenai/scholarphi](https://github.com/allenai/scholarphi) | 0.4k | Apache-2.0 | Semantic Reader 의 원형. 기호/용어를 누르면 정의가 뜨는 "제자리 설명" 패턴 → 인용 마커 탭 시 참고문헌 팝오버로 차용 | PDF 위 오버레이 방식이라 우리 구조와 다르다 |
| [allenai/pdf-component-library](https://github.com/allenai/pdf-component-library) | 94 | 확인 필요 (API: null) | Semantic Reader 의 React PDF 컴포넌트. bbox 하이라이트 | 정체 |
| [khuynh22/paper-deck](https://github.com/khuynh22/paper-deck) | 17 | MIT | 기기 간 읽기 진행률 동기화 아이디어 | 규모가 작다 |
| [bytedance/pasa](https://github.com/bytedance/pasa) | 1.7k | Apache-2.0 | 논문 검색 에이전트(후속 "관련 논문 찾아줘" 멘션) | MVP 범위 밖 |
| alphaXiv (서비스) | 미검증 — 공개 저장소를 찾지 못함 | — | 논문 줄 단위 댓글·토론. "게시물 단위 답글"의 선례 | — |
| Scholar Inbox (서비스) | 미검증 — 공개 저장소를 찾지 못함 | — | 일일 다이제스트 + 평가 기반 추천 | — |
| PaperPulse, Papercut, WikiWisch 등 | 10 미만 (0 / 9 / 0) | — | 기준 미달, 제외 | — |

### 2.3 타임라인 UI (가상화·무한 스크롤)

| 저장소 | Stars | 라이선스 | 빌릴 것 | 피할 것 |
|---|---|---|---|---|
| [petyosi/react-virtuoso](https://github.com/petyosi/react-virtuoso) | 6.5k | MIT 로 알려짐 (API: null, 확인 필요) | `firstItemIndex` 로 위쪽 삽입 시 스크롤 위치 보존, 가변 높이 자동 측정. **타임라인 가상화 라이브러리로 채택** | 메시지 목록용 유료 패키지(`@virtuoso.dev/message-list`)는 쓰지 않는다 |
| [TanStack/virtual](https://github.com/TanStack/virtual) | 7.2k | MIT | 헤드리스 가상화. 대안 | prepend 스크롤 보정을 직접 구현해야 한다 |
| [TanStack/query](https://github.com/TanStack/query) | 50.6k | MIT | `useInfiniteQuery` 의 커서 페이지 모델, `maxPages` 로 메모리 상한 | 영속 캐시(persist) 플러그인은 쓰지 않는다(캐시 누적 방지) |
| [bluesky-social/social-app](https://github.com/bluesky-social/social-app) | 18.4k | MIT | "새 게시물 불러오기" 알약 버튼, 스레드 연결선, 답글 트리 평탄화, 낙관적 좋아요 | React Native 기반이라 코드 재사용은 어렵다. 패턴만 |
| [elk-zone/elk](https://github.com/elk-zone/elk) | 6.0k | MIT | 웹 타임라인의 "새 게시물 N개" 버퍼링 후 삽입, 키보드 내비게이션 | Vue 기반 |
| [ccrsxx/twitter-clone](https://github.com/ccrsxx/twitter-clone) | 1.0k | MIT | React + Tailwind 로 만든 X 레이아웃(3단, 게시물 카드, 하트 애니메이션, 모달 답글) 구조 | Firebase 종속, 가상화 없음 |
| [mastodon/mastodon](https://github.com/mastodon/mastodon) | 50.6k | AGPL-3.0 | 타임라인 "갭" 처리, 알림 그룹핑 개념 | AGPL. 코드는 보지 않고 동작만 참고 |
| [KaTeX/KaTeX](https://github.com/KaTeX/KaTeX) | 20.5k | MIT | 에이전트 답글의 수식 렌더링 | — |

### 2.4 에이전트 하네스 / 멘션→에이전트

| 저장소 | Stars | 라이선스 | 빌릴 것 | 피할 것 |
|---|---|---|---|---|
| [agentclientprotocol/agent-client-protocol](https://github.com/agentclientprotocol/agent-client-protocol) | 4.7k | Apache-2.0 | 표준 프로토콜: stdio JSON-RPC, `initialize` → `session/new` → `session/prompt`, `session/update` 스트리밍, `session/cancel`, `session/request_permission`. **외부 에이전트 연결의 공통 규격으로 채택** | 파일시스템/터미널 위임 기능은 켜지 않는다 |
| [agentclientprotocol/typescript-sdk](https://github.com/agentclientprotocol/typescript-sdk) | 0.27k | Apache-2.0 | npm `@agentclientprotocol/sdk`(조사 시점 2.9.1). **ACP 어댑터에서 사용(M2)** | 버전 변동이 잦다. 버전 고정 |
| [deepseek-ai/deepseek-harness](https://github.com/deepseek-ai/deepseek-harness) (DSH) | 286.0k | MIT (저장소). npm `@deepseek-ai/dsh-base` 메타데이터는 BSD-3-Clause 로 표기 — 불일치, 확인 필요 | Cordis 기반 "모든 것이 플러그인", 프로파일(번들 조합)로 실행 형태를 바꾸는 구조, ACP 프로파일(`dsh-base` + `dsh-acp-app`: 자동화 전용 JSON-RPC stdio). 이 PC 에 이미 설치됨 | **개발자 프리뷰, 호환성 깨지는 변경 예고.** 코어로 삼아 포크/내장하지 않는다. ACP 경계 밖에서만 쓴다 |
| [cordiverse/cordis](https://github.com/cordiverse/cordis) | 10.0k | MIT | 플러그인 수명주기·의존성 주입 모델 | X_paper 가 직접 의존할 이유 없음 |
| [earendil-works/pi](https://github.com/earendil-works/pi) (구 badlogic/pi-mono) | 123.5k | MIT | **`pi-ai` 를 직접 LLM 호출 층으로 내장(M1)**: 다수 제공자 + 임의의 OpenAI 호환 주소(Ollama, LM Studio), 스트리밍, 중단, 토큰 집계, 테스트용 가짜 제공자. `pi-agent-core`(도구 호출 런타임)는 M3. npm 스코프 `@earendil-works/*` (조사 시점 1.6.0) | 채팅 모델 목록이 도구 호출 지원 모델로 한정된다(로컬 모델은 사용자 정의 제공자로 등록). 환경 변수 자동 인증·자체 자격 증명 저장소는 쓰지 않고 키를 명시적으로 넘긴다. 코딩 에이전트 CLI 는 내장하지 않는다 |
| [svkozak/pi-acp](https://github.com/svkozak/pi-acp) | 0.8k | MIT | Pi 를 ACP 에이전트로 노출(`npx -y pi-acp`, 내부적으로 `pi --mode rpc` 실행). Pi 연결 경로로 채택 | MVP 단계 어댑터. 취소/권한 요청 지원 여부 문서에 없음 → 스파이크 필요 |
| [agentclientprotocol/claude-agent-acp](https://github.com/agentclientprotocol/claude-agent-acp) | 2.8k | Apache-2.0 | Claude Code 를 ACP 로 연결 | 코딩 에이전트라 도구 권한이 넓다. 권한 요청은 전부 거부 |
| [zed-industries/codex-acp](https://github.com/zed-industries/codex-acp) | 0.9k | 확인 필요 | Codex 를 ACP 로 연결 | 위와 같음 |
| [google-gemini/gemini-cli](https://github.com/google-gemini/gemini-cli) | 109.0k | Apache-2.0 | ACP 모드 내장(실행 플래그는 버전별로 다름, 확인 필요) | 위와 같음 |
| [BerriAI/litellm](https://github.com/BerriAI/litellm) | 63.8k | 확인 필요 (MIT + 엔터프라이즈 디렉터리) | 다수 제공자를 OpenAI 형식으로 통일하는 발상 | Python. 같은 역할을 pi-ai 가 TS 로 한다 |
| [pydantic/pydantic-ai](https://github.com/pydantic/pydantic-ai) | 21.4k | MIT | 타입 있는 에이전트 정의, 스트리밍 이벤트 모델 | Python. 참고만 |
| [SillyTavern/SillyTavern](https://github.com/SillyTavern/SillyTavern) | 36.0k | AGPL-3.0 | "캐릭터 카드"(이름·아바타·성격 프롬프트·연결 설정)로 에이전트를 등록하는 UX, 그룹 채팅에서 호명된 캐릭터만 응답 | AGPL. 패턴만 |
| [LibreChat-AI/LibreChat](https://github.com/LibreChat-AI/LibreChat) | 47.5k | MIT | 제공자별 엔드포인트 설정 화면, `@` 로 모델/에이전트 전환 | 규모가 크다 |
| [ollama/ollama](https://github.com/ollama/ollama) | 187.9k | MIT | 로컬 모델. OpenAI 호환 `/v1/chat/completions` 로 연결 (이 PC 에 설치됨) | — |

### 2.5 레퍼런스 매니저 / 정리 모델

| 저장소 | Stars | 라이선스 | 빌릴 것 | 피할 것 |
|---|---|---|---|---|
| [zotero/zotero](https://github.com/zotero/zotero) | 16.0k | 확인 필요 (API: NOASSERTION, AGPL-3.0 으로 알려짐) | **컬렉션(트리, 한 항목이 여러 컬렉션에 소속) + 태그(평면) + 저장된 검색** 3종 구조. 삭제해도 항목은 "내 라이브러리"에 남는 규칙. 첨부 파일은 DB 가 아닌 파일시스템(`storage/<key>/`)에 저장 | 서지 필드가 과도하게 많다. 우리는 제목/저자/연도/DOI 정도만 |
| [paperless-ngx/paperless-ngx](https://github.com/paperless-ngx/paperless-ngx) | 48.5k | GPL-3.0 | 수집함(inbox) 태그, 문서 유형/상대방/태그 다축 분류, 원본 파일 보존 + 썸네일 캐시 분리 | 스캔 문서 OCR 중심. 구조가 무겁다 |
| [Future-Scholars/paperlib](https://github.com/Future-Scholars/paperlib) | 2.3k | GPL-3.0 | 논문 메타데이터 자동 채움(arXiv/DOI 스크레이퍼), 폴더+태그 병용 | — |
| [papis/papis](https://github.com/papis/papis) | 1.8k | GPL-3.0 | 논문 1편 = 폴더 1개 + YAML 이라는 단순한 저장 모델 | CLI 중심 |
| [JabRef/jabref](https://github.com/JabRef/jabref) | 4.9k | MIT | 그룹의 종류(수동/키워드 자동/검색 기반)와 그룹 교집합·합집합 필터 | — |
| [karakeep-app/karakeep](https://github.com/karakeep-app/karakeep) | 30.8k | AGPL-3.0 | 목록(수동) + 스마트 목록(쿼리) + AI 자동 태깅 | AGPL |
| [MuiseDestiny/zotero-gpt](https://github.com/MuiseDestiny/zotero-gpt), [windingwind/zotero-pdf-translate](https://github.com/windingwind/zotero-pdf-translate) | 7.5k / 12.3k | AGPL-3.0 | 선택한 구절에 대해 명령을 내리는 UX(번역·설명). `@translator` 프리셋의 프롬프트 설계 참고 | AGPL |
| [PDFMathTranslate/PDFMathTranslate](https://github.com/PDFMathTranslate/PDFMathTranslate) | 38.6k | AGPL-3.0 | 수식을 보존하며 문단 단위로 번역하는 방식(수식 자리표시자 치환) | AGPL |

### 2.6 복습(간격 반복)

| 저장소 | Stars | 라이선스 | 빌릴 것 | 피할 것 |
|---|---|---|---|---|
| [open-spaced-repetition/py-fsrs](https://github.com/open-spaced-repetition/py-fsrs) | 0.5k | MIT | FSRS 스케줄러. 좋아요한 게시물의 복습 일정(후속) | MVP 는 고정 간격(1·3·7·14·30일)으로 충분 |
| [ankitects/anki](https://github.com/ankitects/anki) | 33.0k | 확인 필요 (AGPL 계열) | "다시/좋음/쉬움" 3단 평가, 하루 복습 상한 | 카드 제작 부담. 우리는 좋아요가 곧 카드 |

### 2.7 저장소(SQLite)

| 저장소 | Stars | 라이선스 | 빌릴 것 | 피할 것 |
|---|---|---|---|---|
| [WiseLibs/better-sqlite3](https://github.com/WiseLibs/better-sqlite3) | 7.6k | MIT | **DB 드라이버로 채택.** FTS5 포함 빌드, 동기 API, `db.transaction()`, `db.pragma()`, Windows 사전 빌드 | 동기 호출이라 긴 질의는 이벤트 루프를 막는다. `VACUUM` 등은 유지보수 시점에만 |
| [sqlite/sqlite](https://github.com/sqlite/sqlite) | 11.1k | Public Domain (API: NOASSERTION) | FTS5 external-content 테이블, WAL, `auto_vacuum=INCREMENTAL`, `PRAGMA optimize` | — |
| [simonw/sqlite-utils](https://github.com/simonw/sqlite-utils) | 2.2k | Apache-2.0 | FTS 트리거 생성 패턴, 마이그레이션 스크립트 관례 | 런타임 의존성으로는 불필요 |
| [asg017/sqlite-vec](https://github.com/asg017/sqlite-vec) | 8.3k | Apache-2.0 | 후속 의미 검색(임베딩)용 벡터 확장 | 2026-05 이후 커밋 없음. 채택 전 재확인 |

### 2.8 TypeScript 서버·공유 계약

| 저장소 | Stars | 라이선스 | 빌릴 것 | 피할 것 |
|---|---|---|---|---|
| [honojs/hono](https://github.com/honojs/hono) | 33.0k | MIT | **서버 프레임워크로 채택.** 웹 표준 Request/Response, `app.request()` 로 서버 없이 테스트, `@hono/zod-validator`, `@hono/node-ws`([honojs/middleware](https://github.com/honojs/middleware), 1.0k) | Hono RPC 클라이언트(`hc`)는 쓰지 않는다. 계약은 `packages/shared` 의 zod 스키마가 원본 |
| [fastify/fastify](https://github.com/fastify/fastify) | 37.5k | MIT | 대안. 성숙한 multipart·websocket 플러그인 | JSON Schema 중심이라 zod 공유 계약과 이중 관리가 된다 |
| [colinhacks/zod](https://github.com/colinhacks/zod) | 44.4k | MIT | 스키마 하나로 런타임 검증 + 타입. 서버·프런트 공유 계약 | — |
| [Brooooooklyn/canvas](https://github.com/Brooooooklyn/canvas) (`@napi-rs/canvas`) | 2.4k | 확인 필요 (API: NOASSERTION, MIT 로 알려짐) | Node 에서 pdf.js 페이지 렌더링, WebP 인코딩. 사전 빌드 바이너리 | 네이티브 모듈. 설치 확인 필요 |
| [Brooooooklyn/keyring-node](https://github.com/Brooooooklyn/keyring-node) (`@napi-rs/keyring`) | 0.1k | MIT | Windows 자격 증명 관리자에 API 키 저장 | 실패 시 환경 변수로 대체 |
| [moxystudio/node-cross-spawn](https://github.com/moxystudio/node-cross-spawn) | 1.2k | MIT | Windows 에서 `.cmd` 셔틀(npx 등) 실행과 인자 이스케이프. ACP 어댑터용 | — |
| [privatenumber/tsx](https://github.com/privatenumber/tsx) | 12.2k | MIT | 개발 중 TS 직접 실행·감시 | — |
| [vitest-dev/vitest](https://github.com/vitest-dev/vitest) | 17.4k | MIT | 전 패키지 테스트, 스냅샷 | — |
| [drizzle-team/drizzle-orm](https://github.com/drizzle-team/drizzle-orm) | 36.4k | Apache-2.0 | 없음(검토 후 제외) | FTS5 가상 테이블·트리거·PRAGMA 를 직접 다뤄야 해 ORM 의 이점이 작다 |

`node:sqlite` 는 Node 22 에서 실험 단계이며(22.13 전에는 `--experimental-sqlite` 플래그 필요) FTS5·확장 지원이 보장되지 않아 채택하지 않았다.

## 3. 항목별 메모

### 3.1 DSH (`~/.dsh`)

- 확인한 것은 폴더 구조와 `profiles/{acp,desktop}/package.json` 뿐이다. 자격 증명·저장소·세션 파일은 열지 않았다.
- `profiles/acp` 는 번들 `@deepseek-ai/dsh-base` + `@deepseek-ai/dsh-acp-app` 조합이다. npm 설명에 따르면 ACP 번들은 "자동화 전용 JSON-RPC stdio 및 프로세스 수명주기"다.
- `dsh` 실행 파일은 PATH 에 없었다. `npx @deepseek-ai/dsh ...` 형태로 실행해야 할 가능성이 높다. **ACP 프로파일을 띄우는 정확한 명령은 확인하지 못했다.** M2 첫 작업으로 스파이크가 필요하다.
- 저장소 README 가 "개발자 프리뷰이며 호환성을 깨는 변경이 있을 것"이라고 명시한다. npm 버전도 `0.0.1-rc.1`(dsh-base), `0.1.2-alpha.2`(dsh-acp-app), `0.2.2-rc.5`(dsh CLI)다. 코어로 삼기엔 이르다.

### 3.2 Pi

- `badlogic/pi-mono` 는 현재 `earendil-works/pi` 로 리다이렉트된다. npm 스코프도 `@mariozechner/*`(0.73.x 에서 멈춤)에서 `@earendil-works/*`(1.6.0)로 옮겨졌다.
- 코딩 에이전트의 임베드 수단은 세 가지다: print/JSON 모드, RPC 모드, TypeScript SDK. X_paper 는 코딩 에이전트가 아니라 하위 패키지 `pi-ai` 를 직접 import 한다. 코딩 에이전트를 트친으로 쓰려면 `pi-acp` 를 서브프로세스로 띄운다.
- `pi-ai` README 로 확인한 것: 제공자 목록(OpenAI, Anthropic, Google, DeepSeek, Mistral, Groq, xAI, OpenRouter, Bedrock 등과 "임의의 OpenAI 호환 API: Ollama, vLLM, LM Studio"), `models.stream(model, context)` 스트리밍, 요청 중단, 사용자 정의 제공자(`createProvider()`), 테스트용 가짜 제공자, 토큰·비용 집계. 채팅 모델 목록은 도구 호출을 지원하는 모델만 싣는다.
- `pi-acp` 는 Node 22+ 와 PATH 상의 `pi` 가 필요하다. 이 PC 에 `pi` 는 설치되어 있지 않다.

### 3.3 "피드형 논문 앱"의 공백

검색된 앱(ArXivTok, PaperPulse, Papercut, PaperDeck, PapersTok, ArTok)은 모두 초록 또는 AI 요약 카드 1장 = 논문 1편이다. 본문 전체를 게시물 수백 개로 쪼개 순서대로 읽는 구조, 게시물 단위 좋아요·답글·에이전트 멘션을 가진 공개 프로젝트는 찾지 못했다.

## 4. 출처

- GitHub API 조회(2026-11-24): 위 표의 모든 저장소
- [DeepSeek Harness 저장소](https://github.com/deepseek-ai/deepseek-harness), [DeepSeek Harness 개발자 프리뷰 페이지](https://deepseek.com/harness/en/), [Thoughtworks Radar — DeepSeek Harness](https://www.thoughtworks.com/radar/tools/deepseek-harness-dsh)
- [earendil-works/pi](https://github.com/earendil-works/pi), [svkozak/pi-acp](https://github.com/svkozak/pi-acp)
- [Agent Client Protocol](https://github.com/agentclientprotocol/agent-client-protocol)
- [ArXivTok (Product Hunt)](https://www.producthunt.com/posts/arxivtok), [PaperDeck 소개 글](https://discuss.huggingface.co/t/paperdeck-a-free-reader-for-daily-papers-arxiv-with-cross-device-reading-progress/176663)
- npm 레지스트리 조회(버전·라이선스·README): `pdfjs-dist` 6.5.x, `unpdf` 2.2.x, `better-sqlite3` 13.2.x, `hono` 4.13.x, `zod` 4.6.x, `@napi-rs/canvas`, `@napi-rs/keyring`, `@deepseek-ai/dsh`, `@deepseek-ai/dsh-base`, `@deepseek-ai/dsh-acp-app`, `@earendil-works/pi-ai`, `@earendil-works/pi-coding-agent`, `@agentclientprotocol/sdk`
