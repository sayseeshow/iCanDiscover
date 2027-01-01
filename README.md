# iCanDiscover

> **Turn any topic or study material into an illustrated Skill Graph with grounded modules, adaptive quizzes, and AI remediation.**

iCanDiscover is a full-stack adaptive learning engine built for the **Build the future with the Gemini API** hackathon (*Science and discovery* focus area, GNU AGPL-3.0). Instead of trapping learners in a linear chatbot thread, iCanDiscover compiles any topic, study photo/PDF, public web article, or public YouTube lecture into an interactive Directed Acyclic Skill Graph (DAG) with native vector diagrams, Bloom-tagged diagnostic quizzes, a one-shot Concept Lab, and live topological remediation whenever a learner scores below 70%.

---

## Architecture & Zero-Supply-Chain Stack

- **Backend (`src/`, `public/api/index.php`)**: Pure **PHP 8.2+** with zero third-party Composer packages or frameworks. Uses native PHP extensions (`ext-curl`, `ext-pdo`, `pdo_mysql` / `pdo_sqlite`, `ext-json`, `ext-openssl`, `ext-fileinfo`, `ext-mbstring`).
- **Frontend (`public/`)**: Semantic **HTML5**, native **CSS3** (custom properties, light/dark themes, responsive desktop split / tablet hybrid / mobile thumb-tabbed layouts, RTL support, WCAG AA), and **ES2022 Modules** with zero bundlers, zero frameworks, and zero CDN dependencies.
- **Database (`migrations/mysql/` & `migrations/sqlite/`)**: MariaDB / MySQL 8+ in production via `PDO` prepared statements, plus a drop-in SQLite adapter (`DB_DRIVER=sqlite`) for instant local testing and automated test execution.
- **SVG Visualization Engine**: Zero-dependency native SVG DAG Skill Graph (`graphRenderer.js`) and 6-type diagram renderer (`concept_map`, `flowchart`, `timeline`, `comparison`, `code_walkthrough`, `visual_svg` in `diagramRenderer.js`) built strictly via `createElementNS` + `textContent` (zero `innerHTML`).

---

## Local Quickstart (1 Command, No MySQL Required)

Run locally with PHP 8.2+ and SQLite:

```bash
cd code/iCanDiscover
DB_DRIVER=sqlite DB_SQLITE_PATH=/tmp/icandiscover.sqlite php bin/migrate.php
APP_ENV=local DB_DRIVER=sqlite DB_SQLITE_PATH=/tmp/icandiscover.sqlite GEMINI_API_KEY="your-key" php -S 127.0.0.1:8080 -t public public/api/index.php
```

Open `http://127.0.0.1:8080` in a private browser window.

### CLI Utilities & Automated Tests

```bash
# 1. Verify no secrets or private hosting identifiers exist in the repo
php bin/verify_no_secrets.php

# 2. Run native PHP unit & integration test suite (SQLite :memory:)
php tests/run.php

# 3. Verify active non-deprecated Gemini models against /v1beta/models
GEMINI_API_KEY="..." php bin/verify_models.php

# 4. Warm partial cache for the 3 Try Demo topics (EN & FR: /scope, /roadmap, Module 1 only)
GEMINI_API_KEY="..." php bin/seed_demos.php
```

---

## Server Environment Variables

Configuration is read strictly from server environment variables (`getenv()` / `$_SERVER`) — **never from an on-disk `.env` file**.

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
| `GEMINI_MODEL_DECISION` | Yes | `gemini-decision-2` | Fast safety triage & tool-routing classifier |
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

- **License**: GNU Affero General Public License v3.0 (`LICENSE`).
- **Originality**: 100% newly built for the *Build the future with the Gemini API* hackathon.
- **Starter Templates / Third-Party Libraries**: None (`0` Composer dependencies, `0` npm packages, `0` CDN scripts).
- **Local Gemma 4 Features**: None.
- **Google / Gemini APIs Used**:
  - Gemini REST API (`v1beta`) via PHP `ext-curl`: `GEMINI_MODEL_PRIMARY` (`gemini-helium`), `GEMINI_MODEL_FAST` (`gemini-3.5-flash-lite`), `GEMINI_MODEL_DECISION` (`gemini-decision-2`), plus optional `gemini-transcribe-1`, `gemini-3.8-flash-tts`, and `gemini-live-1` (via server-issued Ephemeral Tokens).
  - Native Gemini tools & capabilities: `google_search` (Search Grounding), `url_context`, `code_execution`, `thinkingConfig.thinkingLevel`, `responseSchema` structured outputs, multimodal image/PDF/YouTube compilation, and automatic implicit caching.
  - Optional sign-in: standard Google OAuth 2.0 Authorization Code + PKCE verified via `ext-openssl` against Google JWKS.
