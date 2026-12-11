# X_paper 에이전트 위임형 온보딩 가이드

사용자가 코딩·작업 에이전트(Claude Code, Codex, Antigravity 등)에게 **"X_paper 설치 및 내 계정/로컬 AI 연결까지 온보딩해 줘"**라고 맡겼을 때, 에이전트가 안전하고 재현 가능하게 수행하는 표준 절차다.

## 보안 원칙 (필수)

1. **API 키·토큰을 명령줄 인자(`--api-key`)로 넘기지 않는다.** 쉘 히스토리와 도구 로그에 남는다. `scripts/onboard.ts`는 `--api-key`를 거부하며 `--api-key-env`, `--api-key-file`, `--api-key-stdin`만 허용한다.
2. **키를 채팅창에 붙여넣도록 요구하지 않는다.** 실행 환경의 secret prompt(예: `request_secret` `delivery: "file"`) 또는 사용자가 이미 설정한 환경 변수를 사용한다.
3. **`data/credentials.json`은 로컬 평문 JSON**임을 사용자에게 고지한다.
4. **OAuth 구독 로그인(ChatGPT/Codex, Copilot, Claude 등)은 브라우저 인터랙션이 필요**하므로, 서버를 띄운 뒤 사용자에게 `http://127.0.0.1:8787/connections`에서 로그인하도록 핸드오프한다.

---

## 5단계 표준 절차

### 1단계: 설치 및 환경 진단

```powershell
npm ci
npm run setup -- --check
npm run onboard -- status --json
```

`status --json` 한 번으로 아래를 모두 확인한다:
- `doctor`: Node ≥ 22.19, Pi 1.9.1 일치, `better-sqlite3` + `FTS5`, 데이터 폴더 권한/잠금, 포트 사용 가능 여부, 빌드 산출물 유무.
- `detected_env_providers`: 이미 설정된 환경변수 키(`OPENAI_API_KEY`, `ANTHROPIC_API_KEY`, `GEMINI_API_KEY` 등 — 키 값은 미노출).
- `detected_local_servers`: `127.0.0.1`에서 응답하는 로컬 AI 서버(LM Studio `1234`, Ollama `11434`, llama.cpp `8080`, vLLM `8000`)와 모델 목록.
- `status`: 현재 서재 논문 수, 연결된 공급자, `mock` 에이전트 수, `missing_model_ids`.

빌드 산출물이 없으면 `npm run build`를 실행한다.

### 2단계: AI 연결 (사용자 환경에 맞춰 1개 선택)

**A. 로컬 AI 서버 연결 (LM Studio / Ollama / llama.cpp / vLLM 등)**
```powershell
npm run onboard -- connect-local `
  --name "LM Studio" `
  --url "http://127.0.0.1:1234/v1" `
  --apply-defaults `
  --test `
  --json
```
인증 키가 필요한 로컬 서버라면 `--api-key-env <VAR>` 또는 `--api-key-file <PATH>`를 추가한다.

**B. 내장 공급자 API 키 연결 (OpenAI, Anthropic, Google, OpenRouter 등)**
- 환경 변수에 키가 이미 있을 때:
```powershell
npm run onboard -- connect-provider `
  --provider openai `
  --api-key-env OPENAI_API_KEY `
  --apply-defaults `
  --test `
  --json
```
- 임시 시크릿 파일에서 읽을 때(완료 후 임시 파일 삭제):
```powershell
npm run onboard -- connect-provider `
  --provider anthropic `
  --api-key-file <secret-file-path> `
  --apply-defaults `
  --test `
  --json
```

**C. 구독 계정 OAuth 로그인 (ChatGPT/Codex, Copilot, Claude 등)**
```powershell
npm run onboard -- oauth-guide --provider openai-codex --json
```
1. `npm start`로 로컬 서버를 띄운다.
2. 사용자에게 `http://127.0.0.1:8787/connections`에서 로그인 완료를 요청한다.
3. 사용자가 완료를 알리면 기본 에이전트 전환 + 연결 테스트를 실행한다:
```powershell
npm run onboard -- connect-provider --provider openai-codex --apply-defaults --test --json
```

> 참고: `scripts/onboard.ts`는 서버가 꺼져 있으면 데이터 폴더 잠금을 획득해 인프로세스로 작업하고, 이미 실행 중이면 잠금 파일의 활성 포트(`127.0.0.1:<port>`)로 HTTP API를 호출하므로 서버 실행 여부와 무관하게 안전하다.

### 3단계: 샘플 가이드 논문 투입 (선택)

서재에 논문이 없으면 CC0 자체 제작 샘플 가이드 PDF를 1클릭 투입해 파이프라인(PDF 추출 → 120자 분절 → FTS5 색인)을 검증한다:

```powershell
npm run onboard -- sample --json
```

### 4단계: 최종 가동 검증

```powershell
npm run onboard -- verify --json
```

반환 JSON에서 `"ready": true`, `"doctor_ok": true`, `"agents.missing_model_ids": []`, `"live_agent_test.ok": true`(실모델 연결 시)를 확인한다.

### 5단계: 실행 및 사용자 핸드오프

- `npm start` 실행 후 접속 주소(`http://127.0.0.1:8787`)와 데이터 폴더 경로, 연결된 공급자·모델, `credentials.json` 보관 위치를 보고한다.
- AI를 아직 연결하지 않았으면 기본 에이전트가 **연습용(모의)** 상태임을 명시한다.
