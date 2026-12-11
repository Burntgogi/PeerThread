<p align="center">
  <img src="docs/launch-images/01-reading-timeline.png" width="760" alt="PeerThread — 논문을 내 보폭으로 읽는 타임라인 서재">
</p>

<h1 align="center">PeerThread</h1>

<p align="center"><strong>긴 연구 논문을 내 보폭으로 끝까지 읽는 로컬 우선 타임라인 서재·인용 아카이브·근거 기반 AI 학습 워크스페이스</strong></p>

<p align="center">
  <img alt="Version v0.1.0-beta" src="https://img.shields.io/badge/beta-v0.1.0--beta-5865F2">
  <img alt="Node.js 22.19+" src="https://img.shields.io/badge/Node.js-22.19%2B-43853D">
  <img alt="Pi Harness 1.9.1" src="https://img.shields.io/badge/Pi_Harness-1.9.1-7C3AED">
  <img alt="Local-first SQLite" src="https://img.shields.io/badge/storage-SQLite_WAL_%2B_FTS5-0078D4">
  <img alt="UI Languages" src="https://img.shields.io/badge/UI-EN_%7C_KO_%7C_JA_%7C_%E7%AE%80_%7C_%E7%B9%81-1F883D">
  <a href="LICENSE"><img alt="AGPL-3.0 라이선스" src="https://img.shields.io/badge/license-AGPL--3.0-blue"></a>
</p>

<p align="center">
  <a href="README.md">English</a> ·
  <strong>한국어</strong> ·
  <a href="#화면-둘러보기">화면 둘러보기</a> ·
  <a href="#빠른-시작">빠른 시작</a> ·
  <a href="#에이전트-위임-온보딩">에이전트 온보딩</a> ·
  <a href="#핵심-기능">핵심 기능</a> ·
  <a href="#ai-연결-및-pi-하네스">AI 및 Pi</a> ·
  <a href="#안전-경계">안전</a>
</p>

> *이전 개발 코드명 `X_paper`에서 리브랜딩되었습니다. 기존 서재와의 호환성을 위해 `XPAPER_DATA_DIR`, `XPAPER_PORT`, 로컬 DB 파일명은 그대로 유지됩니다.*

---

## 개요

다단으로 빽빽한 PDF 논문은 펼치기 전부터 부담이 크고, 다음 날 다시 열면 읽던 문단을 찾기 어렵습니다. 표시해 둔 구절을 발표 노트나 초고에 인용할 때도 원문 쪽수와 서지 정보를 일일이 옮겨 적어야 합니다.

**PeerThread**는 PDF 본문을 ~120자 카드로 나누어 위에서 아래로 읽는 타임라인으로 바꿔 주며, 단·페이지 경계에서 끊긴 문단도 하나의 스레드로 이어 줍니다. 맨 위에서 `+30`(`N`)으로 다음 묶음을 열고, 중요한 대목에 좋아요(`L`)와 `#태그` 메모(`M`)를 남기며, 그림·표·인용을 원본 PDF 페이지와 즉시 대조할 수 있습니다. **Pi 하네스**(`pi-ai` + `pi-agent-core` `1.9.1`) 기반 읽기 전용 에이전트를 멘션해 원문 근거(`#번호`, PDF 쪽)가 검증된 설명과 디펜스 질문을 받을 수도 있습니다.

모든 데이터는 내 PC의 `127.0.0.1`에서 SQLite 한 파일(WAL + FTS5)과 해시 기반 PDF로만 관리되며, 미공개 원고는 논문별로 AI 요청을 완전히 차단할 수 있습니다.

## 화면 둘러보기

4가지 사용 사례 삽화와 실제 앱 캡처 8장을 나란히 보려면 [docs/launch-images/README.md](docs/launch-images/README.md)를 확인하세요.

| 워크플로우 | 실제 앱 화면 |
| --- | --- |
| **타임라인 읽기 (`+30` 묶음 열기)** | [01-timeline.png](docs/launch-images/screens/01-timeline.png) |
| **그림·표 확대 및 원본 PDF 페이지 전환** | [02-figure-zoom.png](docs/launch-images/screens/02-figure-zoom.png) · [02-pdf-page.png](docs/launch-images/screens/02-pdf-page.png) |
| **중첩 서재 폴더 및 발췌 바구니 Markdown** | [03-archive-folder.png](docs/launch-images/screens/03-archive-folder.png) · [03-excerpts-markdown.png](docs/launch-images/screens/03-excerpts-markdown.png) |
| **근거 기반 AI 지도교수 디펜스 (`@advisor`)** | [04-advisor-followup.png](docs/launch-images/screens/04-advisor-followup.png) |

## 빠른 시작

### 방법 A · Windows 포터블 ZIP (Node.js 설치 불필요)

[GitHub Releases](https://github.com/Burntgogi/PeerThread/releases)에서 `PeerThread-<version>-win-x64.zip`을 받아 압축을 풀고 **`PeerThread.cmd`**를 더블클릭하세요.
동봉된 Node.js 22 런타임으로 로컬 서버가 시작되며 브라우저에서 **http://127.0.0.1:8787**이 자동으로 열립니다.

### 방법 B · 소스에서 실행

Windows x64, Node.js `22.23.5`, npm `11` 환경에서 확인했습니다(최소 Node.js `22.19` — Pi `1.9.1` 요구 사항).

```powershell
npm ci
npm run setup      # 환경 진단(doctor) + 미빌드 시 자동 빌드 + 초기 안내
npm run start:open # http://127.0.0.1:8787 기동 및 기본 브라우저 자동 열기
```

프로젝트 폴더의 **`PeerThread.cmd`**(Windows) 또는 **`PeerThread.command`**(macOS/Linux)를 더블클릭해도 실행됩니다.

개발 모드(자동 리로드):

```powershell
npm run doctor -- --dev
npm run dev        # API http://127.0.0.1:8787 + 화면 http://127.0.0.1:5180
```

브라우저에서 **http://127.0.0.1:8787**을 열고, 홈 상단 가이드의 **샘플 가이드 PDF로 10초 체험** 버튼(자체 제작 CC0 가이드 PDF)을 누르거나 내 논문 PDF를 끌어다 놓으면 바로 시작됩니다.

## 에이전트 위임 온보딩

Claude Code, Codex, Antigravity 같은 코딩 에이전트에게 설치·계정/로컬 AI 연결·가동 점검까지 맡기고 싶다면 [docs/AGENT-ONBOARDING.md](docs/AGENT-ONBOARDING.md)를 참고하거나 아래 비대화형 CLI를 실행하세요.

```powershell
# 1. 환경 진단, 서재 상태, 환경변수 키 감지, 로컬 AI 포트(1234/11434/8080/8000) 자동 탐지
npm run onboard -- status --json

# 2. 로컬 OpenAI/Anthropic 호환 서버 연결 + 기본 에이전트 전환 + 연결 테스트
npm run onboard -- connect-local --name "LM Studio" --url "http://127.0.0.1:1234/v1" --apply-defaults --test --json

# 3. 내장 공급자 API 키 안전 연결 (평문 --api-key 인자는 차단, 환경변수/파일/stdin만 허용)
npm run onboard -- connect-provider --provider openai --api-key-env OPENAI_API_KEY --apply-defaults --test --json

# 4. CC0 샘플 가이드 투입 및 최종 준비 상태 검증
npm run onboard -- sample --json
npm run onboard -- verify --json
```

> ChatGPT(Codex), GitHub Copilot, Claude 등의 구독 OAuth 로그인은 브라우저 인증이 필요합니다. `npm run onboard -- oauth-guide --provider openai-codex --json`으로 정확한 핸드오프 절차를 확인할 수 있습니다.

## 핵심 기능

| 영역 | 주요 기능 |
| --- | --- |
| **타임라인 독서** | 단·페이지 경계 문단 결합, ~120자 분할, 수동 `+30`(`N`) 열기, 홈 이어 읽기, 완독 직접 표시, 읽던 위치를 잃지 않는 목차·인용 미리보기. |
| **그림·표·수식** | 브라우저 `pdf.js` 원문 영역 크롭(디스크 이미지 캐시 없음), 본문 언급 인용 카드, 확대 라이트박스, 원본 PDF 전체 쪽 전환, 타임라인 옆 고정 보기. |
| **메모와 발췌 바구니** | 카드 인라인 `#태그` 메모(`M`), 화면을 옮겨도 유지되는 발췌 바구니, 같은 문단 전문 포함, 원본 PDF 나란히 인용 대조, 인쇄 쪽 구간 보정, Markdown·Pandoc·BibTeX·CSL-JSON 내보내기. |
| **재분석과 서지** | 저장된 PDF에 새 분할 규칙을 적용해도 원문 앵커로 좋아요·메모 자동 복구(모호한 항목은 수동 대조), DOI·arXiv 서지 조회 및 Zotero CSL-JSON 가져오기, 본문 인용에서 바로 참고문헌 읽을 목록 담기. |
| **서재와 검색** | 프로젝트·폴더·리스트(중첩, 다대다) 정리, FTS5 전문 검색(나뉜 문단·미열람 원문 포함), 무결성 검증 `.tar` / 폴더 백업 및 복원. |
| **근거 기반 AI 에이전트** | 스레드에서 `@summarizer`·`@critic` 또는 사용자 에이전트 멘션 및 120자 요약 스레드 요청. 읽기 전용 도구(`get_posts`, `search_paper`, `get_reference`, `get_media`)만 사용하며 답글의 `#번호`·PDF 쪽 근거를 자동 대조. |

## 지원 UI 언어

왼쪽 사이드바 또는 **설정 → 표시 언어**에서 언제든 전환할 수 있습니다(논문 원문과 메모는 변경되지 않습니다):

| 코드 | 언어 |
| --- | --- |
| `ko` | 한국어 |
| `en` | English |
| `ja` | 日本語 |
| `zh-Hans` | 简体中文 |
| `zh-Hant` | 繁體中文 |

## AI 연결 및 Pi 하네스

에이전트 런타임은 **`@earendil-works/pi-ai`**, **`@earendil-works/pi-agent-core`**, **`@earendil-works/pi-schema`** (`1.9.1`)를 사용합니다.

| 방식 | 예시 | 연결 방법 |
| --- | --- | --- |
| **구독 로그인 (OAuth)** | ChatGPT (Codex), GitHub Copilot, Claude 등 | **연결** 화면에서 브라우저 로그인(로컬 loopback 콜백 수신). |
| **API 키** | OpenAI, Anthropic, Google, OpenRouter, DeepSeek 등 40+ 내장 공급자 | **연결** 화면에 입력하거나 환경 변수로 설정. |
| **로컬 AI** | LM Studio, Ollama, llama.cpp, vLLM (`openai-completions`, `openai-responses`, `anthropic-messages`) | 주소 등록 → 모델 새로고침 → 기본 에이전트 원클릭 적용. |

기본 `@summarizer`·`@critic`은 설정 없이도 안전하게 체험할 수 있도록 **연습용(모의)** 상태로 시작합니다. 실제 공급자를 연결하면 원클릭으로 기본 에이전트만 실모델로 전환할 수 있으며, 사용자가 따로 만든 연습용 모의 에이전트는 유지됩니다.

## 백업과 복원

- **웹 화면**: **설정 → 서재 백업·복원**에서 `.tar` 백업(최대 20 GiB, 원본 PDF 포함 선택)을 내려받고, 지문·스키마·SQLite 무결성을 검증한 뒤 새 경로에 복원합니다.
- **CLI**:
  ```powershell
  npm run library-backup -- backup .\xpaper-backup --pdfs
  npm run library-backup -- verify .\xpaper-backup
  npm run library-backup -- restore .\xpaper-backup .\xpaper-restored
  ```
  자격 증명 파일과 공급자 장치 ID는 백업에서 자동 제외됩니다.

## 안전 경계

- **로컬 전용 수신**: `127.0.0.1`에서만 수신하며 Host·Origin·`X-XPaper-CSRF` 헤더를 검증합니다. 외부 원격 로그인이나 클라우드 동기화를 제공하지 않습니다.
- **단일 실행 잠금**: SQLite를 열기 전에 `.xpaper.lock`을 원자적으로 획득해, 다른 포트로 두 번째 프로세스를 띄워도 실행 중인 작업과 서재를 보호합니다.
- **논문별 AI 차단**: 미공개 원고는 서지 설정에서 **모든 AI 요청 차단**을 켜면 대기·실행 작업이 취소되고 이후 모든 외부 전송이 거부됩니다.
- **주소 변경 시 키 격리**: 로컬 공급자의 Base URL을 바꾸면 기존 저장 키가 자동 폐기되어 다른 엔드포인트로 자격 증명이 전달되지 않습니다.
- **자격 증명 평문 저장 고지**: 등록한 API 키와 OAuth 토큰은 `<XPAPER_DATA_DIR>/credentials.json`에 로컬 평문 JSON으로 보관됩니다(단일 사용자 로컬 PC 전제). 비밀 값은 HTTP 응답·로그·WebSocket에서 마스킹됩니다.

## 검증 및 PDF 회귀 시험

```powershell
npm test                  # 단위·속성·API·Pi 하네스·온보딩·다국어(i18n) 테스트
npm run build             # TypeScript 검사 + 서버·웹 배포 번들 빌드
npm run test:pdf-corpus   # 저장소 포함 실제 PDF 2편 타임라인·초록 복구 회귀
```

## 알려진 한계

- 텍스트 레이어가 없는 스캔 PDF는 별도 OCR 처리 후 가져와야 합니다.
- 실제 구독·유료 원격 모델로의 종단 간 호출은 로컬 OpenAI 호환 픽스처로 경로를 검증했으며, 연결 후 본인 계정으로 1회 테스트를 권장합니다.
- 외부 ACP 에이전트 연결은 후속 마일스톤 예정입니다.

## 라이선스

[GNU Affero General Public License v3.0 (AGPL-3.0-only)](LICENSE)을 따릅니다.

- 개인 사용, 학술 연구 및 AGPL-3.0 기반 오픈소스 파생 저작물(네트워크/SaaS 제공 시 수정 소스 전체 공개 의무 포함)에 자유롭게 사용할 수 있습니다.
- AGPL-3.0 공개 의무 없이 비공개 상업 제품이나 독점 SaaS에 통합하려는 기업은 원저작자와 별도 상업 라이선스를 체결해야 합니다.
