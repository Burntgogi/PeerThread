# X_paper 프런트엔드·렌더링 감사 1차 보고서 (AUDIT-R1-frontend)

- 작성일: 2026-11-24
- 감사 대상: `apps/web` (React 19 + Vite + pdf.js + KaTeX + Tailwind v4)
- 검증 환경: 격리 QA 인스턴스 (임시 `XPAPER_DATA_DIR`, API `127.0.0.1:8798`, Web `127.0.0.1:5191`, headless Edge CDP, 데스크톱 `1400×1000` 및 모바일 `420×900` 다크/라이트 모드)
- 검증 표본: `2611.27973v1.pdf` (MemOnce), `1706.03762.pdf` (Attention Is All You Need), `1512.03385.pdf` (ResNet), 로컬 `openai-responses` 공급자(31개 모델 카탈로그), 실제 로컬 모델 답변 샘플(Markdown + KaTeX + `#seq` 참조)

---

## 1. 발견 사항 및 수정 요약

| # | 영역 | 심각도 | 현상 및 증거 | 수정 내용 |
|---|---|---|---|---|
| 1 | 세로로 긴 그림 축소·가독성 저하 | **High** | ResNet Figure 3(`242×626 pt`, 종횡비 1:2.6)이 `max-h-[420px] object-contain`으로 강제 축소되어 가로 `166px`의 읽기 불가능한 띠로 렌더링됨 (`before-figure-resnet-f3-tall.png`). | `classifyMediaAspect`로 세로 비율(`h/w >= 1.35`) 감지 후 카드 전폭(`w-full h-auto`) 유지 + `max-h-[540px] overflow-y-auto` 스크롤 및 `전체 높이 / 접기` 토글 제공 (`after-figure-resnet-f3-tall.png`, 가로 `166px → 465px`). |
| 2 | 넓은 표 흐림 및 420px 가독성 부족 | **High** | 1x DPR 환경에서 `targetCssWidth` 540px 그대로 캔버스 생성(`nw=540`)되어 다열 표(MemOnce Table 2 등) 숫자가 흐릿하고, 420px 화면에서 가로 확대 수단이 없음 (`before-table-p1-t2.png`, `before-table-420-dark.png`). | `pdfRenderer.ts`에서 최소 2x 오버샘플링(`Math.max(2, Math.min(dpr, 2.5))`, 카드 상한 3600px / 라이트박스 4096px) 적용(`nw: 540 → 1080`). 넓은 표에 `가로 확대 / 화면 맞춤` 토글(`overflow-x-auto`) 추가 (`after-table-p1-t2.png`, `after-table-420-dark.png`). |
| 3 | 잘못된 페이지·bbox 폴백 누락 및 hover 클리핑 | **High** | `pdfRenderer.ts`가 잘못된 `media.page`를 마지막 페이지로 조용히 클램핑했고, 유효하지 않은 `bbox` 시 잘못된 렌더링/스피너 위험이 있었음. `MediaPostCard` hover 시 `scale-[1.01]`과 `overflow-hidden`이 외곽선을 1% 잘라냄. 라이트박스 `onWheel`이 passive 이벤트에서 `preventDefault()` 호출 위험. | `validateMediaPage`·`validateMediaBbox` 및 `MediaInvalidError` 도입: 잘못된 페이지/좌표 시 스피너 없이 즉시 캡션+`alt_text` 텍스트 카드로 강등(페이지가 유효하면 `페이지 전체 보기` 버튼 제공). hover `scale` 제거, 타입별 크롭 여백(`defaultCropPaddingPt`: 수식 3pt, 그림/표 6pt) 적용. `MediaLightbox`에 non-passive `wheel` 리스너, 포인터 드래그 팬, 더블클릭 200% 토글 추가. |
| 4 | 타임라인 숫자·단위·짧은 조각 노이즈 | **High** | 차트·표·수식에서 유출된 `150`, `60.07`, `×4.5`, `144.0 G`, `1.05 GB`, ``, `` 같은 조각이 각각 독립 트윗 카드로 렌더링되어 피드 가독성 저하 (`before-fragments.png`의 `#664`, `#665`). | `timelineNoise.ts`(`isNumericOrUnitFragment`, `isNoiseFragmentPost`, `groupTimelineBatchPosts`)와 `CollapsedFragmentsRow.tsx` 추가. 숫자/단위/기호 전용 및 4자 미만(제목형 포함) 연속 게시물을 `데이터 조각 N개` 접이식 1행으로 병합(클라이언트 표시 전용, 좋아요/답글 있는 게시물·미디어 제외, `?seq` 점프 시 자동 펼침, `ReadTracker`·Virtuoso `firstItemIndex` 연동). |
| 5 | 목차 드로어 측정값 오탐 섹션 | **Medium** | PDF 표/차트 수치(`144.0 G`, `32.0 G`, `1.05 GB`, `4.5 KB`, 인접한 표 헤더 `Method`)가 목차 섹션으로 노출됨 (`baseline-memonce.txt`). | `filterOutlineSections`로 측정값·4자 미만 오탐 섹션을 클라이언트에서 숨기고 `last_seq`·`post_count`를 직전 정상 섹션에 병합. `OutlineDrawer`, `RightPanel`, `AgentThreadModal`에 공통 적용하고 드로어 하단에 `원본 모두 보기` 토글 제공. |
| 6 | 에이전트 답글 Markdown·LaTeX·`#123` 참조 | **High** | `@tailwindcss/typography` 미설치로 `prose` 클래스가 무력화되어 `##`/`###` 제목이 일반 본문과 구분되지 않음. 단일 줄 `$$...$$`가 중앙 display 수식으로 렌더되지 않으며 `#195`, `#200–205`, `#103·106·114` 참조가 단순 텍스트로 남음 (`before-reply.png`). | `Markdown.tsx`에 제목(`h1`~`h4`), 목록, 인용문, 코드 블록 스타일을 직접 지정. `postRefLinkify.ts`에서 코드 블록/인라인 코드/수식/URL/16진수 색상을 보존하면서 `\[...\]`/`\(...\)`/단일 줄 `$$...$$` 정규화 및 `#123`·범위(`#200–205`, `#86–#91`)·중점 목록(`#103·106·114`)을 클릭 가능한 `xpaper-seq:` 버튼/링크로 변환 (`after-reply.png`). |
| 7 | 연결·에이전트 화면 대형 모델 카탈로그(30+) 및 긴 ID | **Medium** | `ConnectionsPage` 모델 목록이 `max-h-44` 평면 목록이라 31개 모델 검색·그룹화 불가, 닫기 버튼 부재. `AgentsPage` 마법사 모델 선택기에서 `truncate`가 긴 네임스페이스 모델 ID의 양자화 접미사를 잘라내 구별 불가. | `modelCatalog.ts` + `ModelCatalogPicker.tsx` 신설: 공백 다중 토큰 검색, 접두사(`local1/`, `local2/`, `gpt` 등) 자동 그룹 필터 알약 및 스티키 헤더, 네임스페이스 배지 + `break-all` 비절단 전체 ID 표시, ID 복사 버튼 및 `모델 보기/닫기` 토글 추가. |
| 8 | 다크 모드 및 420px 반응형 마감 | **Low** | 다크 모드 미디어 카드가 흰 배경과 경계 없이 붙어 있고, 420px에서 긴 모델 배지·미디어 헤더 줄바꿈 여유 부족 (`before-table-420-dark.png`). | 미디어 캔버스에 다크 모드 프레임 웰(`dark:bg-zinc-950/70` + `rounded-xl bg-white ring-1`) 및 `flex-wrap` 헤더 적용, 에이전트 모델 배지 `break-all` 처리 (`after-table-420-dark.png`, `after-fragments-420-dark.png`). |

---

## 2. 스크린샷 검증 요약

> 참고: 내부 개발 환경 스크린샷(`docs/qa/shots-r1-web/`)은 베타 공개 정리 과정에서 제거했고, 합성 카탈로그 기준의 2차 E2E 캡처(`docs/qa/shots-r2-e2e/`)와 공개용 화면(`docs/launch-images/`)을 유지한다.

- **Before**: 표 1x 흐림, 세로 긴 그림 축소, 수식 인접 줄 침범, `#seq` 비활성, 31개 평면 모델 목록, 420px 다크 모드 가독성 저하, 단일 기호 조각 노출.
- **After**: 표 2x 오버샘플링 및 가로 확대, 세로 긴 그림 전폭 스크롤, 수식/그림 크롭 여백, 라이트박스 페이지 전환, Markdown/KaTeX/`#seq` 링크, 데이터 조각 접기, 모델 검색·그룹 필터·복사 버튼, 420px 다크 모드 프레임 웰 검증 완료.

---

## 3. 자동 검증 결과

- `npm run build` (`tsc --noEmit` + `@xpaper/server` + `@xpaper/web` Vite 프로덕션 빌드): 통과
- `npm test` (Vitest 전체 9개 테스트 파일, 54개 테스트; 신규 `apps/web/test/auditRound1.test.ts` 11개 테스트 포함): 전원 통과
- CDP 콘솔 오류 및 HTTP 4xx/5xx 실패: 전 페이지 0건

---

## 4. 남은 사항 / 후속 과제

- 백엔드 추출 개선이 완료되기 전 생성된 기존 `revision:1` 또는 `display:"page"` 전용 논문은 클라이언트가 정상 폴백·표시하지만, 근본적인 bbox 정밀도(예: 표 캡션 포함 범위, 인라인 수식 분리)는 백엔드 `packages/shredder` 감사 범위에서 최종 해소 필요.
- `MediaLightbox`의 멀티터치 핀치 줌(두 손가락 제스처)은 현재 `+`/`-` 버튼·휠·더블클릭으로 대체되어 있으며, 추후 모바일 전용 핀치 제스처를 추가할 수 있음.
- `Markdown.tsx`는 현재 GFM 파이프 표(`remark-gfm`) 플러그인이 의존성에 없어 Markdown 표 문법은 평문으로 표시됨; 추후 필요 시 `remark-gfm` 추가 검토 가능.
