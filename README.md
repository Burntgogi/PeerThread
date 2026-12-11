<p align="center">
  <img src="docs/launch-images/01-reading-timeline-en.png" width="760" alt="PeerThread — Read research papers as a calm timeline">
</p>

<h1 align="center">PeerThread</h1>

<p align="center"><strong>Read dense research PDFs at your own stride: a local-first timeline reader, citation archive, and grounded AI study workspace.</strong></p>

<p align="center">
  <img alt="Version v0.1.0-beta" src="https://img.shields.io/badge/beta-v0.1.0--beta-5865F2">
  <img alt="Node.js 22.19+" src="https://img.shields.io/badge/Node.js-22.19%2B-43853D">
  <img alt="Pi Harness 1.9.1" src="https://img.shields.io/badge/Pi_Harness-1.9.1-7C3AED">
  <img alt="Local-first SQLite" src="https://img.shields.io/badge/storage-SQLite_WAL_%2B_FTS5-0078D4">
  <img alt="UI Languages" src="https://img.shields.io/badge/UI-EN_%7C_KO_%7C_JA_%7C_%E7%AE%80_%7C_%E7%B9%81-1F883D">
  <a href="LICENSE"><img alt="AGPL-3.0 license" src="https://img.shields.io/badge/license-AGPL--3.0-blue"></a>
</p>

<p align="center">
  <strong>English</strong> ·
  <a href="README.ko.md">한국어</a> ·
  <a href="#visual-tour">Visual tour</a> ·
  <a href="#quick-start">Quick start</a> ·
  <a href="#agent-delegated-onboarding">Agent onboarding</a> ·
  <a href="#features">Features</a> ·
  <a href="#ai-connections--pi-harness">AI &amp; Pi</a> ·
  <a href="#safety-boundaries">Safety</a>
</p>

> *Formerly developed under the codename `X_paper`. Internal environment variables (`XPAPER_DATA_DIR`, `XPAPER_PORT`) and local database filenames remain backward-compatible with existing libraries.*

---

## Overview

Long multi-column PDFs create friction before you even start reading: there are no natural stopping points, returning the next day means hunting for your last paragraph, and turning highlights into verifiable citations takes manual copy-pasting.

**PeerThread** converts each PDF into a calm, top-to-bottom timeline of ~120-character cards while keeping paragraphs connected as threads—even across column and page breaks. You reveal 30 cards at a time (`+30` or `N`), capture key claims with likes (`L`) and `#tag` notes (`M`), verify figures, tables, and quotes directly against the original PDF page, and mention read-only AI agents powered by the **Pi harness** (`pi-ai` + `pi-agent-core` `1.9.1`).

Everything runs locally on `127.0.0.1` backed by a single SQLite file (WAL + FTS5) and content-addressed PDFs—with zero external cloud sync and per-paper AI blocking for unpublished manuscripts.

## Visual tour

Full side-by-side walkthrough with 4 use-case illustrations and 8 real app captures: [docs/launch-images/README.md](docs/launch-images/README.md).

| Workflow | Live Capture |
| --- | --- |
| **Timeline reading (+30 batches)** | [01-timeline.png](docs/launch-images/screens/01-timeline.png) |
| **Figures, tables & original PDF page** | [02-figure-zoom.png](docs/launch-images/screens/02-figure-zoom.png) · [02-pdf-page.png](docs/launch-images/screens/02-pdf-page.png) |
| **Nested library & Excerpt Basket Markdown** | [03-archive-folder.png](docs/launch-images/screens/03-archive-folder.png) · [03-excerpts-markdown.png](docs/launch-images/screens/03-excerpts-markdown.png) |
| **Grounded AI defense practice (`@advisor`)** | [04-advisor-followup.png](docs/launch-images/screens/04-advisor-followup.png) |

## Quick start

### Option A · Windows Portable ZIP (no Node.js required)

Download `PeerThread-<version>-win-x64.zip` from [GitHub Releases](https://github.com/Burntgogi/PeerThread/releases), extract it, and double-click **`PeerThread.cmd`**.
The bundled Node.js 22 runtime starts the local server and opens **http://127.0.0.1:8787** in your browser automatically.

### Option B · Run from source

Verified on Windows x64, Node.js `22.23.5`, npm `11` (minimum Node.js `22.19` required by Pi `1.9.1`).

```powershell
npm ci
npm run setup      # runs environment diagnostics (doctor) + builds if needed
npm run start:open # starts http://127.0.0.1:8787 and opens your default browser
```

Or double-click **`PeerThread.cmd`** (Windows) / **`PeerThread.command`** (macOS/Linux) in the project folder.

For local development with hot reload:

```powershell
npm run doctor -- --dev
npm run dev        # API http://127.0.0.1:8787 + Web http://127.0.0.1:5180
```

Open **http://127.0.0.1:8787** in your browser. Click **Try 10-sec Sample PDF** in the Home quickstart card (uses a built-in CC0 guide PDF) or drop your own PDFs onto Home.

## Agent-delegated onboarding

If you want a coding agent (Claude Code, Codex, Antigravity, etc.) to install, connect your local/API AI, and verify PeerThread on your behalf, point it to [docs/AGENT-ONBOARDING.md](docs/AGENT-ONBOARDING.md) or run the non-interactive CLI directly:

```powershell
# 1. Inspect runtime, library status, env-var API keys, and local AI ports (1234/11434/8080/8000)
npm run onboard -- status --json

# 2. Connect a local OpenAI/Anthropic-compatible server and switch default agents
npm run onboard -- connect-local --name "LM Studio" --url "http://127.0.0.1:1234/v1" --apply-defaults --test --json

# 3. Or connect a built-in provider safely via env var / secret file (raw --api-key is blocked)
npm run onboard -- connect-provider --provider openai --api-key-env OPENAI_API_KEY --apply-defaults --test --json

# 4. Ingest the built-in CC0 sample guide and run final readiness verification
npm run onboard -- sample --json
npm run onboard -- verify --json
```

> Subscription OAuth login (ChatGPT/Codex, GitHub Copilot, Claude, etc.) requires browser sign-in. Run `npm run onboard -- oauth-guide --provider openai-codex --json` for the exact handoff steps.

## Features

| Area | Capabilities |
| --- | --- |
| **Timeline reading** | ~120-char card splitting across column/page breaks, manual `+30` reveal (`N`), Home resume card, explicit completion toggle, zero-scroll preview from outline/citations without losing your reading position. |
| **Figures, tables & math** | Client-side `pdf.js` region cropping (no disk image cache), inline figure/equation quote cards, zoom lightbox, full original PDF page toggle, and pin-beside-timeline view. |
| **Notes & Excerpt Basket** | Inline card notes (`M`) with `#tags`, multi-screen Excerpt Basket, full-paragraph expansion, side-by-side quote verification against PDF pages, custom printed page ranges, and Markdown / Pandoc / BibTeX / CSL-JSON export. |
| **Reanalysis & Bibliography** | Re-run updated splitting rules on stored PDFs while reattaching likes/notes via quote anchors (with manual recovery for ambiguous matches); DOI / arXiv lookup and Zotero CSL-JSON import; reading list from in-text citations. |
| **Library organization** | Nested projects, folders, and lists (many-to-many), full-text FTS5 search (including cross-card paragraph search and unrevealed search), and verified `.tar` / folder backup & restore. |
| **Grounded AI agents** | Mention `@summarizer`, `@critic`, or custom agents in any thread, or request a 120-char summary thread. Agents use read-only paper tools (`get_posts`, `search_paper`, `get_reference`, `get_media`) and replies are checked against cited `#seq` and PDF page numbers. |

## Supported UI languages

Switch languages anytime from the left sidebar or **Settings → Display language** (your papers and notes are never altered):

| Code | Language |
| --- | --- |
| `en` | English |
| `ko` | 한국어 (Korean) |
| `ja` | 日本語 (Japanese) |
| `zh-Hans` | 简体中文 (Simplified Chinese) |
| `zh-Hant` | 繁體中文 (Traditional Chinese) |

## AI connections & Pi harness

PeerThread runs on **`@earendil-works/pi-ai`**, **`@earendil-works/pi-agent-core`**, and **`@earendil-works/pi-schema`** (`1.9.1`).

| Method | Examples | Setup |
| --- | --- | --- |
| **Subscription OAuth** | ChatGPT (Codex), GitHub Copilot, Claude, and more | Open **Connections** → **Sign in** via browser (loopback callback). |
| **API keys** | OpenAI, Anthropic, Google, OpenRouter, DeepSeek, and 40+ Pi built-ins | Enter key in **Connections** or provide via environment variable. |
| **Local AI** | LM Studio, Ollama, llama.cpp, vLLM (`openai-completions`, `openai-responses`, `anthropic-messages`) | Register endpoint URL → Refresh models → Apply to default agents in one click. |

Default `@summarizer` and `@critic` start in **Practice (Mock)** mode so you can explore threads safely with zero setup. Once a real provider is connected, switch them in one click—any custom practice mock agents you create stay untouched.

## Backup & restore

- **UI**: **Settings → Library Backup & Restore** exports verifiable `.tar` archives (up to 20 GiB, with optional original PDFs) and restores into a separate directory after verifying file hashes, schema, and SQLite integrity.
- **CLI**:
  ```powershell
  npm run library-backup -- backup .\xpaper-backup --pdfs
  npm run library-backup -- verify .\xpaper-backup
  npm run library-backup -- restore .\xpaper-backup .\xpaper-restored
  ```
  Credentials and provider device IDs are never included in backups.

## Safety boundaries

- **Local-only binding**: Listens strictly on `127.0.0.1` with Host, Origin, and `X-XPaper-CSRF` checks. No external multi-user sync or remote login.
- **Single-instance data lock**: Acquires an exclusive `.xpaper.lock` before opening SQLite so a second process on another port cannot interrupt active jobs or corrupt the same library.
- **Per-paper AI blocking**: Unpublished manuscripts can enable **Block all AI requests** in bibliography settings—cancelling pending jobs and rejecting all future prompts.
- **Credential isolation**: Changing a local provider's Base URL automatically clears the previously stored API key so credentials are never sent to a different endpoint.
- **Plaintext credential notice**: Saved API keys and OAuth tokens are stored in `<XPAPER_DATA_DIR>/credentials.json` as local plaintext JSON (single-user PC assumption). Secret values are redacted from API responses, logs, and WebSocket frames.

## Verification & PDF regression

```powershell
npm test                  # unit, property, API, Pi harness, onboarding, and i18n tests
npm run build             # TypeScript check + server & web production bundles
npm run test:pdf-corpus   # verifies bundled real PDFs (timeline + abstract recovery)
```

## Known limits

- Scanned PDFs without a text layer require OCR before importing.
- Live end-to-end verification with remote subscription/paid accounts is validated via local OpenAI-compatible fixtures; verify once with your own provider account after connecting.
- External ACP agent connections are planned for a later milestone.

## License

Licensed under the [GNU Affero General Public License v3.0 (AGPL-3.0-only)](LICENSE).

- Free for personal use, academic research, and open-source derivative works under AGPL-3.0 (including network/SaaS use, which requires sharing modified source code under AGPL-3.0).
- Commercial organizations seeking proprietary or closed-source integration without AGPL-3.0 obligations must obtain a separate commercial license from the copyright holder.
