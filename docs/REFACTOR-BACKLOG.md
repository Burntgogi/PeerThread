# 리팩터링 점검과 잔여 작업 목록 (2026-12-01)

## 1~4번 적용 결과

- 푸시와 풀 리퀘스트에서 Windows 환경으로 테스트와 빌드를 실행하는 워크플로를 추가했다.
- 서재의 **다시 분석하기**는 저장된 원본 PDF를 읽어 새 판을 만든다. 좋아요·메모를 같은 쪽의 원문 인용과 전후 문맥으로 연결하고, 연결할 수 없는 기록은 인용문과 함께 보관한다. 분석에 실패하면 이전 판을 읽을 수 있다.
- **내 메모**에서 답글·좋아요 메모를 논문, 태그, 검색어로 찾고 Markdown으로 내보낼 수 있다. 에이전트가 제시한 게시물 번호와 쪽은 제공한 원문과 대조한다.
- 한글 논문에서 각주 17개를 해당 게시물에 접어 붙였고 참고문헌 85개를 유지했다. MemOnce의 두 줄 제목, 인용 연도 뒤의 문장 꼬리, 알고리즘 상자 뒤의 수식 꼬리, 9쪽의 표 영역을 확인했다.

## 최초 점검 기록

기준 커밋: `fa9cae1`. 테스트 70개와 `npm run build`가 통과하는 상태에서 점검했다.

## 1. 리팩터링 점검

### 결론

전면 재작성은 필요 없다. 서버 라우트·DB 계층(`store.ts` 111줄, 라우트 파일 각 200줄 이하)과 `packages/shared` 계약은 지금 크기가 적당하다.

문제는 파일 몇 개에 로직이 몰려 있다는 점이다. 다음 기능(재분석, 내 메모, 각주 처리)이 바로 그 파일들을 고쳐야 한다. 그래서 **기능을 넣기 직전에 해당 파일만 나누는** 방식을 권한다. 나눌 때는 동작을 바꾸지 않고, 기존 테스트와 `tools/qa/measure.mts` 수치가 그대로인지 확인한다.

### 대상

| 우선 | 대상 | 현재 상태 | 문제 | 권장 | 계기 |
|---|---|---|---|---|---|
| P1 | `packages/shredder/src/index.ts` `shred()` | 파일 654줄·39KB. `shred()` 하나가 약 270줄이고, 그중 블록 순회 루프가 약 145줄. 160자 넘는 줄 13개 | 제목·소제목·목록·수식·참고문헌 판정이 클로저로 한 함수에 얽혀 있다. 이번 한글 논문 수정에서 목록 결합을 열자 다른 문단 13개가 한 게시물로 합쳐지는 회귀가 났다 | 공개 API(`shred`, `pack`, `continuesParagraph`, `spaceGlyphs`, `koreanBreaks`)는 유지하고 내부를 나눈다. `korean.ts`(공백 글리프·줄바꿈 결합), `classify.ts`(isHeading·subheading·isRunInHeading·isMathFragment), `references.ts`(참고문헌 모드·인용 연결), `pack.ts` | 각주 접기, 재분석 |
| P1 | `apps/server/src/agents/queue.ts` `Agents` | 507줄. 클래스가 약 400줄 | 프로필 저장, 예산 예약, 큐 실행, 스레드 생성, 프롬프트 조립이 한 클래스에 있다 | `prompts.ts`(mentionSystemPrompt, threadSystemPrompt, buildPrompt, presets)와 `budget.ts`를 떼고, `Agents`에는 큐와 작업 상태만 남긴다 | 근거 표기 강제, 내 메모 → 에이전트 멘션 |
| P1 | 절 제목 정규식 이중 관리 | `apps/server/src/ingest/pdf.ts:48` `sectionLine`과 shredder의 `headingName`·`refsTitle` | 두 곳의 규칙이 이미 다르다. 예를 들어 "참고문헌 (References)"는 shredder만 제목으로 인식하고, `pdf.ts`는 문단 분리 기준으로 쓰지 않는다 | shredder에서 판정 함수를 export하고 `pdf.ts`가 가져다 쓴다. 의존 방향 server → shredder는 허용되어 있다 | 다음 추출 수정 |
| P1 | 줄바꿈 설정 | `.gitattributes`가 없고 `core.autocrlf`에 의존한다 | 이번 작업에서 `sed -i`가 CRLF 파일을 LF로 바꿔 diff 전체가 바뀔 뻔했다 | `.gitattributes`에 `* text=auto eol=crlf`를 둔다. 저장소에 저장된 형식은 그대로 두고, 작업 폴더의 형식만 고정한다 | 바로 |
| P2 | `apps/web/src/pages/AgentsPage.tsx` | 1,233줄 중 컴포넌트 하나가 약 1,120줄, `useState` 9개 | 생성 마법사(3단계), 에이전트 목록, 연결 테스트, 최근 작업 기록이 한 컴포넌트에 있다 | `AgentWizard`, `AgentList`, `AgentJobsPanel`로 나눈다 | 에이전트 기본값 정리 |
| P2 | `apps/web/src/pages/ConnectionsPage.tsx` | 1,096줄, 본체 약 800줄, `useState` 14개 | OAuth 로그인, 로컬 공급자 등록, 모델 목록이 섞여 있다 | 세 영역을 컴포넌트로 분리한다 | 공급자 추가 시 |
| P2 | `apps/web/src/pages/TimelinePage.tsx` | 1,089줄, 본체 약 970줄. 쿼리 6개, 뮤테이션 4개, 효과 6개 | 재분석 뒤 읽던 위치 복원과 메모 표시가 여기 들어간다 | 타임라인 조회·열기·주변 조회를 `useTimeline` 훅으로, 스레드 작업 취소·재시도를 `useThreadJobs`로 뺀다 | 재분석 |
| P2 | `apps/web/src/pages/LibraryPage.tsx` | 767줄, `useState` 17개 | 대화상자 상태가 페이지에 평면으로 쌓여 있다 | 대화상자별 컴포넌트가 자기 상태를 갖게 한다 | 참고문헌 읽을 목록 |
| P3 | 웹 테스트 이름 | `auditRound1.test.ts`, `round2.test.ts` | 감사 회차 이름이어서 무엇을 검증하는지 파일명으로 알 수 없다 | 기능별로 나눈다(타임라인 접기, Markdown 링크, 라이트박스, PDF 캐시) | 테스트 추가 시 |
| P3 | 품질 게이트 | 린터와 CI가 없다. 검사는 `tsc --noEmit`과 Vitest뿐 | 훅 의존성 누락 같은 실수를 잡지 못한다 | `npm test && npm run build`를 CI나 pre-push 훅에서 돌린다. ESLint는 `react-hooks` 규칙만 먼저 켜도 이득이 크다 | 선택 |
| P3 | `tools/qa` | 스크립트 9개, 설명 문서 없음 | `live-mention.mts`처럼 인자 순서가 중요한 도구가 있다 | `tools/qa/README.md`에 용도와 인자를 적는다. 모두 DB 사본에서만 동작한다는 점도 명시한다 | 선택 |

## 2. 잔여 작업 목록

크기: S = 반나절 이하, M = 1–2일, L = 3일 이상.

### A. 사용자 조치 (에이전트가 대신할 수 없음)

- [ ] 새 추출 결과를 적용할 논문은 서재에서 **다시 분석하기**를 누른다. 원본 PDF를 이미 정리했다면 같은 파일을 먼저 다시 첨부한다.
- [ ] @critic·@summarizer를 연결된 실제 모델로 전환하거나 끈다(기본값은 연습용 모의 에이전트다). 긴 설명이 필요한 에이전트는 출력 한도를 2,048 이상으로 조정한다.

### B. 연구 기능 (`docs/REVIEW-RESEARCH-WORKFLOW.md`의 권장 순서)

| 순서 | 작업 | 크기 | 메모 |
|---|---|---|---|
| 1 | 좋아요·메모를 유지한 채 다시 분석하기 | M–L | `papers.revision`, `posts.src_start/src_end`는 이미 있다. 좋아요·메모에 원문 인용 앵커(exact·prefix·suffix + 쪽)를 저장하고, 새 revision의 게시물에 다시 붙인다. 붙이지 못한 것은 "위치를 잃은 메모"로 남긴다. 앞서 shredder P1 분리를 하면 수월하다 |
| 2 | "내 메모" 모아보기 | M | `GET /api/notes?paper_id&tag&q&cursor`와 좋아요 화면을 재사용한 페이지. `#태그` 필터, 원문 인용과 쪽 표시, 원위치 이동, Markdown 내보내기 |
| 3 | 인쇄 쪽 번호·인용 키·DOI와 발췌 내보내기 | M | 한글 논문은 PDF 1쪽이 인쇄본 93쪽이다. 인용 표기가 붙은 Markdown·BibTeX 내보내기 |
| 4 | 각주 접기 | M | 작은 글씨 "1) …" 블록을 본문에서 빼고, 해당 쪽에서 각주 번호를 쓴 게시물에 붙인다 |
| 5 | 참고문헌 읽을 목록 | S–M | 추출된 참고문헌(한글 논문 85개)을 목록으로 보여 주고 "읽을 논문"으로 표시한다 |
| 6 | 에이전트 답에 근거 게시물·쪽 표기 강제 | S–M | 프롬프트 지시와 함께, 답에 `#seq` 근거가 없으면 표시한다 |
| 7 | Zotero 연동 | L | 로컬 API(`localhost:23119/api/`)와 Better BibTeX 인용 키. Zotero를 대체하지 않고 연결한다 |

### C. 추출 품질 잔여

- [x] 한글 논문의 영문 저자 줄 "Namhee Hong"이 25자 미만 게시물로 남는다. 영문 제목·초록 블록 옆의 저자 줄로 보고 앞부분 정보로 분류한다. (S)
- [x] MemOnce 제목의 둘째 줄("Large Language Models")이 별도 게시물로 남는다. 2차 감사 남은 항목 1. (S)
- [x] 목록 블록 마지막 줄이 다음 문단으로 넘어가는 경우("sequence compression.")가 남는다. 2차 감사 남은 항목 2. 이번 수정으로 목록은 수식 조각만 흡수하게 했으므로, 문장 꼬리 흡수는 따로 규칙이 필요하다. (S–M)
- [x] 쪽 상단에 떠 있는 Algorithm 상자를 사이에 둔 수식 꼬리("m+ ∈ Glongt :")가 남는다. 2차 감사 남은 항목 3. (M)
- [x] MemOnce p.9 Table 3은 영역(bbox)이 비어 있어 쪽 전체로 표시된다. 2차 프런트엔드 감사. (S–M)
- 수용: 한글 줄바꿈 결합에서 "최연소여성"처럼 명사가 붙는 경우. 단어가 쪼개지는 것보다 덜 해롭다고 판단했다.

### D. 에이전트

- [ ] 처음 설치할 때 @critic·@summarizer를 모의 에이전트로 만들지 말고, 연결된 공급자가 있으면 그 모델을 제안한다. 없으면 "모의" 표시를 목록에도 띄운다. (S)
- [ ] 스레드 요청은 자동 이어쓰기를 하지 않는다(JSON 형식이라 이어 붙이면 깨진다). 답글 카드(`PostCard`)에는 "최대 출력 길이에서 잘림" 표시가 있지만, 스레드 카드(`AgentThreadCard`)에는 없다. 스레드에서도 잘림 여부가 기록되는지 확인하고 같은 표시를 붙인다. (S)

### E. 운영·품질

- [x] `.gitattributes` 추가 (위 P1). (S)
- [x] CI 또는 pre-push 훅에서 테스트와 빌드 실행 (위 P3). (S)
- [ ] `tools/qa/README.md` (위 P3). (S)

### F. 보류 (설계 문서의 "후속" 항목, 지금 착수하지 않음)

- 평면 태그: "내 메모"의 `#태그`로 먼저 해결하고, 필요하면 게시물 태그로 넓힌다.
- 예약 복습(FSRS), 주간 요약, 퀴즈.
- 의미 검색(sqlite-vec), GROBID·Docling 추출 어댑터, 스캔 PDF OCR.
- Electron·Tauri 포장.

## 3. 진행 순서

1. [완료] `.gitattributes`와 테스트·빌드 게이트 (반나절)
2. [완료] shredder 분리 → 재분석 기능 (B-1)
3. [완료] queue.ts 프롬프트 분리 → "내 메모" (B-2)와 근거 표기 (B-6)
4. [완료] 각주 접기와 추출 잔여 (B-4, C)
5. 화면 분리(P2)는 해당 화면에 기능을 넣을 때 함께 한다
