# iCanDiscover

> **Turn any topic or study material into an illustrated Skill Graph with grounded modules, adaptive quizzes, and AI remediation.**

[![Live App](https://img.shields.io/badge/Live%20App-icandiscover.com-0071E3?style=flat-square)](https://icandiscover.com)
[![License: AGPL-3.0](https://img.shields.io/badge/License-GNU%20AGPL--3.0-059669?style=flat-square)](LICENSE)
[![Stack: Pure PHP 8.2+ & ES2022](https://img.shields.io/badge/Dependencies-0%20Composer%20%7C%200%20npm%20%7C%200%20CDN-4F46E5?style=flat-square)](#architecture--zero-supply-chain-stack)
[![Gemini API: v1beta Runtime](https://img.shields.io/badge/Gemini%20API-v1beta%20Runtime-EA580C?style=flat-square)](#gemini-api-runtime-architecture)

![iCanDiscover Interactive Skill Graph Preview](public/assets/og-image.png)

**iCanDiscover** is a full-stack adaptive learning engine built newly for the **Build the future with the Gemini API** hackathon (*Science and discovery* focus area).

- **Live Working App (Public, No Paywall, No Login, Zero BYOK)**: [https://icandiscover.com](https://icandiscover.com)
- **Public Source Repository**: [https://github.com/sayseeshow/iCanDiscover](https://github.com/sayseeshow/iCanDiscover)
- **Health & Active Models Probe**: [https://icandiscover.com/api/health](https://icandiscover.com/api/health)

---

## Problem, Impact & Why Not a Chatbot

Standard AI chatbots trap learners in linear walls of text: prerequisites stay hidden, visual mechanisms are hard to grasp, and nothing detects or fixes a misunderstood concept.

**iCanDiscover replaces the chatbox with a self-correcting visual learning map:**

1. **Multimodal Intake -> Structured DAG**: Start from any prompt, study photo, PDF (up to 4 MB inline or 15 MB via Files API), public `https://` web article (`url_context`), or public YouTube lecture—iCanDiscover scopes your level in 2 clickable chips and streams an interactive **Directed Acyclic Skill Graph (DAG)**.
2. **6 Native Vector Diagram Engines (`createElementNS`)**: Every module renders structured interactive diagrams—`concept_map`, `flowchart`, `timeline`, `comparison`, `code_walkthrough`, and sanitized spatial/cross-section `visual_svg` illustrations—with pan/zoom, SVG export, and an accessible `fallbackNodes[]` list toggle.
3. **Zero-Chat Concept Lab**: Click any diagram node (`Inspect this node`) to run a stateless, one-shot probe (`Another Analogy`, `Real-World Edge Case`, or `Active Recall Challenge`) anchored to that exact concept.
4. **Live Topological Remediation (`< 70%` Quiz Score)**: Failing a Bloom-tagged diagnostic quiz triggers `/api/remediate`, which calls Gemini live to **mutate the Skill Graph**—injecting a dashed `Targeted Remediation` micro-module upstream of the parent node with a brand-new analogy, a simplified diagram, and a validation mini-check before unlocking mastery.
5. **Global Accessibility & Ownership**: Instant guest sessions (plus optional Google OAuth 2.0 PKCE with atomic guest-to-user merge), automatic `EN`/`FR`/multilingual + `dir="rtl"` detection, WCAG AA light/dark Apple Liquid Glass UI, mobile thumb-tabbed navigation, full-module TTS narration (`Listen` / `Pause` / `Resume` / `Stop`), `.md` & Anki `.csv` exports, and public `/share/:token` links with **Clone & Learn**.

---

## 30-Second Judge Walkthrough (Live App)

Open **[https://icandiscover.com](https://icandiscover.com)** in an incognito window (no account or API key required):

1. **Instant Start**: Click any **Try Demo** pill (*Cybersecurity Basics*, *Circular Economy*, or *Python for Data*), or enter a custom topic (e.g., *"How a lithium-ion battery works"*), upload a study photo/PDF, or paste a public YouTube URL.
2. **2-Click Scoping & SSE Graph**: Pick 2 scoping chips and watch the **Skill Graph DAG** stream in real time.
3. **Interactive Diagrams & Concept Lab**: Open a module, click a node inside the SVG diagram to inspect it in the right-hand **Concept Lab** rail, inspect **Google Search Grounding** citations at the bottom, or click **Listen** for verbatim module TTS.
4. **Trigger Live AI Remediation**: Answer `< 70%` correctly on the Quick Check—watch a purple dashed **`Targeted Remediation`** node insert itself into the Skill Graph, complete its Mini-Check, and unlock the next module.
5. **Inspect Telemetry & Share**: Click **Gemini Pipeline** in the footer to view live active models, cache hit ratio, latency, and token usage, or click **Share** / **Export .md** / **Anki .csv**.

---

## Gemini API Runtime Architecture

Because official Google GenAI SDKs target Python, JS/TS, Go, Java, and C# rather than PHP, iCanDiscover communicates directly with the **official Gemini REST API (`v1beta` / `v1alpha`)** from a dependency-free PHP 8.2+ backend via `ext-curl` using server-side `x-goog-api-key` authentication.

```text
User Input (Topic / Image / PDF / YouTube / HTTPS URL)
   │
   ▼  POST /api/scope
┌─────────────────────────────────────────────────────────────────────────┐
│ 1. Safety & Routing Triage — Gemini Decisions API (POST /v1beta/decisions)│
│    gemini-decision-2 ──(fallback)──▶ gemini-decision-1 ──▶ 3.5 Flash-Lite│
│    • Zero output tokens, calibrated probabilities                       │
│    • Blocks clinical medical / mental-health / nutrition / coaching     │
│    • Routes needsGrounding & needsCodeVerification flags                │
└─────────────────────────────────────────────────────────────────────────┘
   │
   ▼  gemini-3.5-flash-lite (thinkingLevel: LOW, responseSchema)
   │  Language + RTL detection, YouTube chapter timestamps, 2–3 scoping chips
   ▼  POST /api/roadmap (SSE :streamGenerateContent?alt=sse)
┌─────────────────────────────────────────────────────────────────────────┐
│ 2. DAG Skill Graph — gemini-helium (thinkingLevel: HIGH, responseSchema)│
│    • Strict JSON schema + PHP topological acyclicity verification       │
└─────────────────────────────────────────────────────────────────────────┘
   │
   ├──▶ POST /api/module       (gemini-helium + google_search / code_execution / 2-pass fallback)
   ├──▶ POST /api/concept/probe (gemini-3.5-flash-lite, stateless one-shot probe)
   ├──▶ POST /api/remediate    (gemini-helium, live graph mutation on quiz < 70%)
   └──▶ POST /api/voice/*      (gemini-transcribe-1, 3.8-flash-tts, or 120s Ephemeral Live Token)
```

### Models & Native Capabilities Used

| Model / Endpoint | Role in iCanDiscover | Gemini Capabilities |
| :--- | :--- | :--- |
| **`gemini-decision-2`** *(fallback: `gemini-decision-1`)* | Pre-flight safety triage & tool routing via `POST /v1beta/decisions` | Zero output tokens, calibrated probabilities, localized safety refusals |
| **`gemini-3.5-flash-lite`** | `/api/scope`, `/api/concept/probe`, Pass 1 tool gathering, final safety fallback | `thinkingConfig.thinkingLevel: LOW`, `responseSchema`, `url_context`, multimodal |
| **`gemini-helium`** | `/api/roadmap`, `/api/module`, `/api/remediate` | `thinkingLevel: HIGH`/`LOW`, SSE streaming, `responseSchema`, `google_search`, `code_execution`, automatic implicit caching |
| **`gemini-transcribe-1`** & **`gemini-3.8-flash-tts`** | Voice dictation & verbatim module audio narration (`ENABLE_VOICE_MODE=standard`) | Short audio transcription (`<= 2 MB`), cached TTS with Web Speech fallback |
| **`gemini-live-1`** *(optional `live` mode)* | Bidirectional voice sessions (`ENABLE_VOICE_MODE=live`) | Single-use 120s `v1alpha/auth_tokens` Ephemeral Tokens (key never exposed) |

**Resilience Highlights (`src/Gemini/GeminiClient.php`)**:
- **Universal 2-Pass Tool + Schema Fallback**: If combining native tools (`google_search`, `url_context`, `code_execution`) with `responseSchema` causes a compatibility rejection or empty tool result, `executeTwoPass()` automatically executes tools on Pass 1 and synthesizes strict schema-validated JSON on Pass 2.
- **Single-Flight Locking & Triple-Tier Caching**: `GET_LOCK` (MySQL) / `flock` (SQLite) coalesces concurrent cache misses (`forceLive=true` cleanly bypasses L2/L3 caches inside the lock), alongside L2 APCu/file cache and L3 DB `module_contents` cache.
- **Quota Discipline**: Exponential backoff with random jitter on `HTTP 429`/`503` (max 2 retries), client-side input debouncing, and compact immutable `systemInstruction` prefixes for automatic implicit caching.

---

## Architecture & Zero-Supply-Chain Stack

- **Backend (`src/`, `public/api/index.php`)**: Pure **PHP 8.2+** with **zero third-party Composer packages or frameworks**, built strictly on native extensions (`ext-curl`, `ext-pdo`, `pdo_mysql` / `pdo_sqlite`, `ext-json`, `ext-openssl`, `ext-fileinfo`, `ext-mbstring`).
- **Frontend (`public/`)**: Semantic **HTML5**, native **CSS3** (custom properties, Apple Liquid Glass translucent surfaces, light/dark themes, responsive desktop split / tablet hybrid / mobile bottom tab bar, RTL support, WCAG AA), and **ES2022 Modules** with **zero bundlers, zero frameworks, and zero CDN scripts**.
- **Zero-XSS DOM & SVG Rendering**: Zero `innerHTML`, `insertAdjacentHTML`, or `eval()`. All UI and SVG graphs (`graphRenderer.js`, `diagramRenderer.js`) are constructed exclusively with `document.createElement`, `document.createElementNS`, and `textContent`, with `DOMParser` allowlist sanitization (`CANONICAL_SVG_TAGS` + `ALLOWED_SVG_ATTRS`) on Gemini-generated `visual_svg` illustrations.
- **Dual Persistence (`migrations/mysql/` & `migrations/sqlite/`)**: MariaDB / MySQL 8+ in production via prepared `PDO` statements across 7 tables (`users`, `roadmaps`, `module_contents`, `quiz_attempts`, `rate_limits`, `system_cache`, `pipeline_metrics`), plus a drop-in SQLite adapter (`DB_DRIVER=sqlite`) for zero-setup local execution and automated tests.

### Security & Anti-Abuse Controls

- **Zero Secrets in Repo or Client**: Server config is read solely from `getenv()` / `$_SERVER` (no `.env` on disk). `#[\SensitiveParameter]` protects stack traces and `LogRedactor` masks API keys, OAuth secrets, Bearer tokens, and DSN passwords before logging.
- **Strict CSP & Headers (`public/.htaccess`)**: `default-src 'self'`, `script-src 'self'`, `style-src 'self'`, `media-src 'self' blob:`, `object-src 'none'`, `frame-ancestors 'none'`, HSTS, `X-Content-Type-Options: nosniff`.
- **CSRF & Multi-Tenant Isolation**: Mutating routes enforce `Origin`/`Referer` allowlisting plus `X-Requested-With: fetch` / `application/json`; all roadmap/history/quiz queries scope strictly by `user_id` or `guest_session_id`.
- **Upload, SSRF & Prompt-Injection Guards**: `finfo_file()` magic-byte checks, 25 MP image decompression cap, pure-PHP PDF page counter, strict `https://` FQDN anti-SSRF validation (web reads happen via Gemini `url_context`, never server-side `curl` to arbitrary URLs), `<untrusted_input>` XML neutralization, and HMAC-SHA256 `materialContextSig` anti-tampering.
- **Triple-Barrier Rate Limiting**: `15/min` general API, `6/min` & `80/day` per-tenant generations, `120/min` global Gemini cap, `12/min` TTS cap, and `2/10min` `forceLive` cap, with instant bypass for cached demo topics.

---

## Repository Map & REST API Surface

```text
code/iCanDiscover/
├── public/
│   ├── index.html              # SPA shell with Open Graph / Twitter meta tags & asset versioning
│   ├── .htaccess               # Apache routing (/api/*, /share/*, /assets/v<tag>/*), CSP & security headers
│   ├── api/index.php           # Front controller (Apache + php -S) & SocialMetaRenderer hook
│   └── assets/
│       ├── css/                # variables.css, main.css
│       └── js/                 # app.js, api.js, storage.js, graphRenderer.js, diagramRenderer.js, share.js, i18n.js, icons.js, voice.js
├── src/
│   ├── bootstrap.php           # Native PSR-4 autoloader & error boundary
│   ├── Config/Env.php          # Server environment accessors (no .env parser)
│   ├── Controller/             # 11 REST controllers (Health, Config, Auth, History, Scope, Roadmap, Module, Remediate, Probe, Share, Voice)
│   ├── Database/Connection.php # MySQL/SQLite PDO & Single-Flight locks
│   ├── Gemini/                 # GeminiClient.php, PromptBuilder.php, SchemaDefinitions.php
│   ├── Http/                   # Router.php, Request.php, Response.php, CsrfGuard.php, RateLimiter.php
│   ├── Security/               # AuthService.php (OAuth2 PKCE + RS256 JWKS), InputValidator.php, PromptGuard.php
│   ├── Support/                # LogRedactor.php, TopicCanonicalizer.php, MetricsRecorder.php, SocialMetaRenderer.php
│   └── Validation/             # SchemaValidator.php (JSON schema, DAG acyclicity, SVG safety)
├── migrations/                 # mysql/001_init.sql & sqlite/001_init.sql
├── bin/                        # migrate.php, verify_models.php, verify_no_secrets.php, seed_demos.php
└── tests/                      # run.php (69 assertions), smoke_http.php, frontend_checks.mjs
```

<details>
<summary><strong>REST API Endpoints (19 Routes)</strong></summary>

| Method & Path | Purpose |
| :--- | :--- |
| `GET /api/health` | DB health, `dbDriver`, `geminiConfigured`, `cacheHitRatio`, `activeModels`, `phpVersion` |
| `GET /api/config` | Feature flags (`voiceMode`, tools, `googleSignInEnabled`), active user, 3 `demoTopics` |
| `GET /api/auth/google/start` & `/callback` | Optional Google OAuth 2.0 PKCE + RS256 JWKS verification + guest merge |
| `POST /api/auth/logout` | Clears HMAC session cookie |
| `GET /api/history` & `DELETE /api/history/:id` | Lists deduplicated tenant roadmaps (with `visual_svg` previews) or deletes owned roadmap |
| `GET /api/roadmaps/:id` | Fetches owned Skill Graph JSON |
| `POST /api/roadmaps/:id/quiz` | Persists quiz attempt, updates mastery progress & mutated DAG |
| `POST /api/roadmaps/:id/share` | Generates 128-bit CSPRNG share token & snapshots loaded modules |
| `GET /api/share/:shareToken` & `POST .../clone` | Public read-only Skill Graph viewer & *Clone & Learn* into active session |
| `POST /api/scope` | Safety triage (Decisions API), language/RTL detection, media/URL/YouTube scoping, 2–3 chips |
| `POST /api/roadmap` | Streams Skill Graph DAG via SSE (`streamGenerateContent`) or JSON |
| `POST /api/module` | Lazy-generates grounded module (6 diagram types, quiz, citations, code execution) |
| `POST /api/remediate` | Live graph mutation on `< 70%` quiz score with new analogy, simplified diagram & mini-check |
| `POST /api/concept/probe` | Stateless one-shot Concept Lab probe (`analogy`, `edge_case`, `recall_challenge`) |
| `POST /api/voice/token`, `/transcribe`, `/tts` | Optional 120s Ephemeral Live Token (`live`) or speech transcribe/TTS (`standard`) |

</details>

---

## Local Quickstart (Remixable in 1 Command, No MySQL Required)

Requirements: **PHP 8.2+** (with `pdo_sqlite`, `curl`, `openssl`, `fileinfo`, `mbstring` enabled) and a Gemini API key from Google AI Studio.

```bash
git clone https://github.com/sayseeshow/iCanDiscover.git
cd iCanDiscover

# 1. Initialize local SQLite database
DB_DRIVER=sqlite DB_SQLITE_PATH=/tmp/icandiscover.sqlite php bin/migrate.php

# 2. Start local server (serving SPA + API + /share/* fallback)
APP_ENV=local \
APP_URL=http://127.0.0.1:8080 \
ALLOWED_ORIGINS=http://127.0.0.1:8080 \
DB_DRIVER=sqlite \
DB_SQLITE_PATH=/tmp/icandiscover.sqlite \
SESSION_SECRET="replace-with-32-plus-random-bytes-secret" \
GEMINI_API_KEY="your-key" \
php -S 127.0.0.1:8080 -t public public/api/index.php
```

Open `http://127.0.0.1:8080` in a private browser window.

### Automated Tests & CLI Utilities

```bash
# 1. Scan repository for hardcoded keys, credentials, or private paths
php bin/verify_no_secrets.php

# 2. Run native PHP unit & integration test suite (69 assertions, SQLite :memory:)
php tests/run.php

# 3. Run end-to-end HTTP smoke suite against php -S
php tests/smoke_http.php

# 4. Run frontend ES module checks (Node.js)
node --input-type=module -e "import { runTests } from './tests/frontend_checks.mjs'; const r = await runTests(); console.log(r); if (r.some(t => !t.pass)) process.exit(1);"

# 5. Verify active non-deprecated Gemini models against /v1beta/models
GEMINI_API_KEY="your-key" php bin/verify_models.php

# 6. Optional: pre-warm partial cache for the 3 Try Demo topics (EN & FR: /scope, /roadmap, Module 1 only)
DB_DRIVER=sqlite DB_SQLITE_PATH=/tmp/icandiscover.sqlite GEMINI_API_KEY="your-key" php bin/seed_demos.php
```

---

## Server Environment Variables

Configuration is read strictly from server environment variables (`getenv()` / `$_SERVER`)—**never from an on-disk `.env` file**.

| Variable | Required | Default / Example | Purpose |
| :--- | :---: | :--- | :--- |
| `APP_ENV` | Yes | `production` | Runtime environment (`production` disables `display_errors`) |
| `APP_DEBUG` | No | `false` | Verbose server-side logging only |
| `APP_URL` | Yes | `https://icandiscover.com` | Canonical URL for OAuth PKCE & share links |
| `ALLOWED_ORIGINS` | Yes | `https://icandiscover.com` | CSV of allowed CORS/CSRF origins |
| `DB_DRIVER` | No | `mysql` | `mysql` or `sqlite` |
| `DB_SQLITE_PATH` | If `sqlite` | `/tmp/icandiscover.sqlite` | SQLite database path |
| `DB_HOST` | If `mysql` | `localhost` | MySQL / MariaDB host |
| `DB_PORT` | No | `3306` | MySQL / MariaDB port |
| `DB_NAME` | If `mysql` | `icandiscover` | Database name |
| `DB_USER` | If `mysql` | — | Database username (secret) |
| `DB_PASS` | If `mysql` | — | Database password (secret) |
| `GEMINI_API_KEY` | Yes | — | Server-side Gemini AI Studio API key (secret) |
| `GEMINI_MODEL_PRIMARY` | Yes | `gemini-helium` | Primary reasoning/curriculum model |
| `GEMINI_MODEL_FAST` | Yes | `gemini-3.5-flash-lite` | Low-latency scoping & Concept Lab probe model |
| `GEMINI_MODEL_DECISION` | Yes | `gemini-decision-2` | Decisions API safety triage & tool-routing classifier |
| `GEMINI_MODEL_DECISION_FALLBACK` | No | `gemini-decision-1` | Secondary Decisions API fallback model |
| `GEMINI_THINKING_LEVEL` | No | `HIGH` | Default `thinkingConfig.thinkingLevel` for DAG & remediation |
| `SESSION_SECRET` | Yes | *(>= 32 random bytes)* | HMAC-SHA256 signing secret for sessions & signed material context |
| `GOOGLE_CLIENT_ID` | No | — | Optional Google OAuth 2.0 PKCE client ID |
| `GOOGLE_CLIENT_SECRET` | If OAuth | — | Optional Google OAuth 2.0 PKCE client secret |
| `ENABLE_VOICE_MODE` | No | `false` | `false` \| `standard` \| `live` |
| `ENABLE_GROUNDING` | No | `true` | Enables `google_search` grounding citations |
| `ENABLE_URL_CONTEXT` | No | `true` | Enables SSRF-free `url_context` web compilation |
| `ENABLE_CODE_EXECUTION` | No | `true` | Enables sandboxed `code_execution` verification |
| `ENABLE_MULTIMODAL` | No | `true` | Enables image/PDF upload compilation |
| `ENABLE_FILE_SEARCH` | No | `false` | Enables Gemini Files API for PDFs > 4 MB (up to 15 MB) |
| `ENABLE_YOUTUBE_INPUT` | No | `true` | Enables public YouTube URL compilation |

---

## Open Source & AI Disclosures

- **License**: GNU Affero General Public License v3.0 ([`LICENSE`](LICENSE)).
- **Originality**: 100% newly built for the *Build the future with the Gemini API* hackathon.
- **Starter Templates / Third-Party Libraries**: None (`0` Composer dependencies, `0` npm packages, `0` CDN scripts).
- **Third-Party APIs**: None outside Google / Gemini endpoints.
- **Local Gemma 4 Features**: None.
- **Google / Gemini APIs Used**:
  - Gemini REST API (`v1beta` / `v1alpha`) via PHP `ext-curl` (used directly as no official Google GenAI SDK exists for PHP): `gemini-helium`, `gemini-3.5-flash-lite`, `gemini-decision-2` (with `gemini-decision-1` fallback), plus optional `gemini-transcribe-1`, `gemini-3.8-flash-tts`, and `gemini-live-1` (via server-issued Ephemeral Tokens).
  - Native Gemini tools & capabilities: Decisions API (`POST /v1beta/decisions`), `google_search` (Search Grounding), `url_context`, `code_execution`, `thinkingConfig.thinkingLevel`, `responseSchema` structured outputs, multimodal image/PDF/YouTube compilation, optional Files API, and automatic implicit caching.
  - Optional sign-in: standard Google OAuth 2.0 Authorization Code + PKCE verified via `ext-openssl` against Google JWKS.
