<div align="center">

<img src="docs/logo.svg" width="120" alt="Orynt logo" />

# Orynt

### 🧭 Never lose your way in a codebase.

AI-powered codebase intelligence: import a repo, map it, and (soon) ask it anything with evidence.

![Status](https://img.shields.io/badge/status-step%201%20complete-22D3EE?style=for-the-badge&labelColor=080B18)
![Node](https://img.shields.io/badge/node-%E2%89%A520-8B5CF6?style=for-the-badge&labelColor=080B18)
![React](https://img.shields.io/badge/react-vite-3B82F6?style=for-the-badge&labelColor=080B18)
![Postgres](https://img.shields.io/badge/postgres-pgvector-22D3EE?style=for-the-badge&labelColor=080B18)

</div>

---

## 🗺️ Table of contents

[The map](#-the-big-picture) · [What works](#-what-works-today) · [How an import flows](#-how-an-import-flows) · [Data model](#-data-model) · [Code map](#-code-map) · [Run it](#-run-it) · [API](#-api-reference) · [Security](#-security-map) · [Troubleshooting](#-troubleshooting) · [Roadmap](#-roadmap)

---

## 🌌 The big picture

```mermaid
flowchart LR
    U(["👩‍💻 You"]) --> W["🖥️ React app<br/>Vite · Tailwind · Framer Motion<br/>:5173"]
    W -- "/api (proxied)" --> A["⚙️ Express API<br/>auth · repos · health<br/>:4000"]
    A --> P[("🐘 PostgreSQL + pgvector<br/>:5433")]
    A -- "adds jobs" --> R[("🔴 Redis + BullMQ<br/>:6379")]
    R -- "delivers jobs" --> K["👷 Ingest worker<br/>clone · unzip · scan"]
    K --> P
    K --> S[["📁 storage/repos<br/>cloned source"]]
    A -. "health check" .-> F["🧠 FastAPI AI service<br/>:8000<br/>(chat, embeddings soon)"]
    F -.-> P

    classDef ui fill:#1d2545,stroke:#8B5CF6,color:#F8FAFC
    classDef api fill:#141a33,stroke:#3B82F6,color:#F8FAFC
    classDef data fill:#0d1124,stroke:#22D3EE,color:#F8FAFC
    classDef ai fill:#141a33,stroke:#8B5CF6,color:#F8FAFC,stroke-dasharray: 5 5
    class W ui
    class A,K api
    class P,R,S data
    class F ai
```

The API never does slow work itself. It saves the request, drops a job on the queue and answers at once. The worker is a separate process, so heavy parsing and embedding later won't slow the API down.

---

## ✨ What works today

| | Feature | Details |
|---|---|---|
| 🔐 | **Authentication** | Register, login, logout, session restore. bcrypt, JWT in an httpOnly cookie, rate limiting |
| 📦 | **Repository import** | Public GitHub repos (URL + optional branch) or ZIP upload |
| ⚡ | **Background pipeline** | Redis queue and a separate worker: clone or extract, scan, save |
| 🔍 | **File intelligence** | Language, line count, size and a SHA-256 hash per file |
| 📊 | **Dashboard** | Live progress, language bars, searchable file inventory |
| 🗑️ | **In-app dialogs** | A reusable `ConfirmDialog`, so there are never native browser pop-ups |
| 🎨 | **Orynt branding** | Animated logo, splash screen, orbiting hero, living dependency-graph background |
| 🩺 | **Health panel** | Live status of API, Postgres, Redis and the AI service |

---

## 🔄 How an import flows

### The journey of one repository

```mermaid
stateDiagram-v2
    [*] --> queued: you click Import
    queued --> cloning: GitHub source
    queued --> extracting: ZIP source
    cloning --> scanning
    extracting --> scanning
    scanning --> ready: files saved
    cloning --> failed
    extracting --> failed
    scanning --> failed
    ready --> [*]
    failed --> [*]
```

> The database already reserves `parsing` and `indexing` states. Step 2 and Step 3 slot in between `scanning` and `ready`.

### Who talks to whom

```mermaid
sequenceDiagram
    autonumber
    actor You
    participant UI as React app
    participant API as Express API
    participant Q as Redis queue
    participant W as Worker
    participant DB as PostgreSQL

    You->>UI: Paste a GitHub URL
    UI->>API: POST /api/repos/github
    API->>API: Validate URL and branch
    API->>DB: INSERT repository (status queued)
    API->>Q: Add ingest job
    API-->>UI: 202 Accepted
    Q->>W: Deliver job
    W->>DB: status cloning
    W->>W: git clone --depth 100
    W->>DB: status scanning
    W->>W: Walk files, hash, count lines
    W->>DB: Save files and set status ready
    loop every 1.5 seconds
        UI->>API: GET /api/repos
        API-->>UI: progress and status
    end
    UI-->>You: Card shows Ready
```

### What the scanner skips

```mermaid
flowchart TD
    F["📄 Each file"] --> D{"In node_modules, .git,<br/>dist, build, venv...?"}
    D -- yes --> X["⏭️ skip"]
    D -- no --> L{"Lockfile?"}
    L -- yes --> X
    L -- no --> B{"Binary extension<br/>or null bytes?"}
    B -- yes --> X
    B -- no --> Z{"Larger than 1 MB?"}
    Z -- yes --> X
    Z -- no --> OK["✅ record language, lines,<br/>size, SHA-256 hash"]
```

---

## 🧬 Data model

```mermaid
erDiagram
    USERS ||--o{ REPOSITORIES : owns
    REPOSITORIES ||--o{ REPOSITORY_FILES : contains

    USERS {
        uuid id PK
        text name
        text email UK
        text password_hash
        timestamptz created_at
    }
    REPOSITORIES {
        uuid id PK
        uuid user_id FK
        text name
        text source_type "github or zip"
        text source_url
        text branch
        text commit_sha
        text status "queued to ready or failed"
        int progress
        text error
        int file_count
        bigint total_bytes
        jsonb language_stats
    }
    REPOSITORY_FILES {
        uuid id PK
        uuid repository_id FK
        text path
        text language
        int size_bytes
        int line_count
        text content_hash "powers incremental indexing"
    }
```

---

## 🧭 Code map

### Backend request path

```mermaid
flowchart LR
    S["server.js<br/>starts :4000"] --> APP["app.js<br/>helmet · cors · cookies · logging"]
    APP --> AR["auth.routes.js<br/>register · login · logout · me"]
    APP --> RR["repos.routes.js<br/>list · import · files · delete"]
    AR --> TK["token.js<br/>JWT cookie"]
    RR --> MW["middleware/auth.js<br/>requireAuth"]
    RR --> QU["queue/queue.js<br/>repo-ingest"]
    AR & RR --> POOL["db/pool.js"]
    APP --> ERR["middleware/error.js<br/>one error format"]
    QU --> WK["workers/ingest.worker.js"]
    WK --> GH["ingestion/github.js"]
    WK --> ZP["ingestion/zip.js"]
    WK --> WL["ingestion/walker.js"]
    WK --> POOL
```

### Frontend

```mermaid
flowchart TD
    M["main.jsx"] --> AP["AuthContext<br/>session restore"]
    AP --> APP["App.jsx<br/>routes"]
    APP --> LA["Landing<br/>splash · orbiting hero"]
    APP --> AU["Auth<br/>login and register"]
    APP --> PR{"ProtectedRoute"}
    PR --> DA["Dashboard<br/>repo list, live polling"]
    PR --> RD["RepoDetail<br/>stats · file table"]
    DA --> RC["RepoCard"] --> CD["ConfirmDialog"]
    DA --> IM["ImportModal<br/>GitHub / ZIP tabs"]
```

### Folder tree

```
orynt/
├── package.json              # npm workspaces + shortcut scripts
├── docker-compose.yml        # PostgreSQL (pgvector) and Redis
├── docs/logo.svg
└── apps/
    ├── api/src/
    │   ├── config/           # env validation, storage paths
    │   ├── db/               # pool, migration runner, migrations/*.sql
    │   ├── queue/            # BullMQ queue + Redis connection
    │   ├── middleware/       # auth guard, error handling
    │   ├── modules/auth/     # token helpers, auth routes
    │   ├── modules/repos/    # routes + ingestion/{github,zip,walker}
    │   ├── workers/          # ingest.worker.js (separate process)
    │   ├── app.js
    │   └── server.js
    ├── ai-service/app/       # FastAPI: config.py, main.py (/health)
    └── web/src/
        ├── components/       # Logo, Intro, GraphBackground, ConfirmDialog, RepoCard, ...
        ├── pages/            # Landing, Auth, Dashboard, RepoDetail
        ├── context/          # AuthContext
        └── lib/              # api client, formatters
```

---

## 🚀 Run it

**Prerequisites:** Node 20+, Git, Docker with Compose, Python 3.10+

<details>
<summary><b>🔧 First-time setup (click to expand)</b></summary>

```bash
# 1. JavaScript dependencies
npm install

# 2. API env file + a real JWT secret
cp apps/api/.env.example apps/api/.env
node -e "console.log(require('crypto').randomBytes(48).toString('hex'))"
#    → paste the output as JWT_SECRET in apps/api/.env

# 3. AI service virtualenv
cd apps/ai-service
python3 -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt
cd ../..
```

Both env files must use port **5433**:

```bash
# apps/api/.env
DATABASE_URL=postgresql://orynt:orynt@localhost:5433/orynt

# apps/ai-service/.env
DATABASE_URL=postgresql://orynt:orynt@localhost:5433/orynt
GEMINI_API_KEY=
```

> Postgres uses host port **5433**, not 5432, so it never clashes with a PostgreSQL installed on your machine.

</details>

### Every time

```bash
npm run infra:up            # start Postgres + Redis
docker compose ps           # wait for "healthy"
npm run migrate             # create tables (safe to repeat)
```

Then open four terminals:

| Terminal | Command | Ready when you see |
|---|---|---|
| 🧠 A: AI service | `cd apps/ai-service && source .venv/bin/activate && uvicorn app.main:app --reload --port 8000` | `Application startup complete.` |
| ⚙️ B: API | `npm run dev:api` | `🧭 Orynt API running on http://localhost:4000` |
| 👷 C: Worker | `npm run dev:worker` | `👷 Ingest worker listening on queue: repo-ingest` |
| 🖥️ D: Frontend | `npm run dev:web` | `Local: http://localhost:5173/` |

Open **http://localhost:5173**.

```bash
# Verify
curl -s http://localhost:4000/api/health
# {"status":"ok","checks":{"api":"up","postgres":"up","redis":"up","ai":"up"}}
```

> ⚠️ Changes to `.env` need a full stop and start of that service. Auto-reload does not re-read them.

**Stopping:** `Ctrl+C` in each terminal · `npm run infra:down` keeps data · `docker compose down -v` **deletes all data**

---

## 📡 API reference

| Method | Endpoint | Auth | Description |
|---|---|:---:|---|
| `GET` | `/api/health` | | Status of API, Postgres, Redis and AI service |
| `POST` | `/api/auth/register` | | Create an account |
| `POST` | `/api/auth/login` | | Sign in |
| `POST` | `/api/auth/logout` | | Sign out |
| `GET` | `/api/auth/me` | 🔒 | Current user |
| `GET` | `/api/repos` | 🔒 | List your repositories |
| `POST` | `/api/repos/github` | 🔒 | Import a public repo `{ url, branch? }` |
| `POST` | `/api/repos/zip` | 🔒 | Upload a ZIP (multipart field `archive`) |
| `GET` | `/api/repos/:id` | 🔒 | One repository (progress polling) |
| `GET` | `/api/repos/:id/files` | 🔒 | Indexed files `?q=&limit=` |
| `DELETE` | `/api/repos/:id` | 🔒 | Delete a repository and its data |

---

## 🛡️ Security map

```mermaid
flowchart LR
    REQ["Incoming request"] --> RL["⏱️ Rate limiting<br/>auth routes"]
    RL --> V["✅ Zod validation<br/>every input"]
    V --> AU["🔑 JWT in httpOnly cookie<br/>sameSite=lax"]
    AU --> OWN["👤 Every query scoped<br/>to your user id"]
    OWN --> SQL["🧱 Parameterized SQL<br/>no injection"]

    IMP["Import request"] --> URL["🔗 github.com URLs only<br/>branch cannot start with a dash"]
    URL --> GIT["🧪 git gets a minimal environment<br/>no secrets leak"]
    IMP --> ZIPG["📦 Zip-slip, symlink and<br/>size-limit protection"]
```

- Passwords use bcrypt (cost 12), and login errors never reveal whether an email exists
- Postgres and Redis listen on `127.0.0.1` only
- Never commit `.env` files. Only `.env.example` is tracked

**Known limitations:** only public GitHub repos work (private repos need GitHub OAuth). Logout clears the cookie but doesn't revoke the token server-side. There are no per-user disk quotas yet.

---

## 🩹 Troubleshooting

<details>
<summary><b>Click to expand the fix table</b></summary>

| Symptom | Fix |
|---|---|
| `ECONNREFUSED` on 5433 or 6379 | Databases aren't running: `npm run infra:up` |
| `password authentication failed for user "orynt"` | The API is talking to the wrong Postgres. Check `DATABASE_URL` uses port 5433, then fully restart the API |
| Health shows `postgres` down | Same as above. Restart the API after changing `.env` |
| Health shows `ai` down | Terminal A isn't running, or the virtualenv isn't activated |
| Repo stuck on "Queued" | The worker (Terminal C) isn't running |
| "This repository is private or doesn't exist" | Only public repos work. Upload the project as a ZIP |
| Clone timed out | The repo is very large. Upload it as a ZIP |
| `JWT_SECRET must be at least 32 characters` | Set a real secret in `apps/api/.env` |
| Blank browser page | Open the console. Usually a missing import or failed install |

</details>

---

## 🛣️ Roadmap

```mermaid
flowchart LR
    S1["✅ Step 1<br/>Foundation<br/>auth · ingestion · UI"]:::done
    S2["Step 2<br/>Code Intelligence<br/>Tree-sitter · symbols · chunks"]:::next
    S3["Step 3<br/>Hybrid retrieval<br/>embeddings · pgvector"]
    S4["Step 4<br/>AI Assistant<br/>answers with citations"]
    S5["Step 5<br/>AI Debugging<br/>stack traces · patches"]
    S6["Step 6<br/>Impact Explorer<br/>React Flow graphs"]
    S7["Step 7<br/>Git Intelligence<br/>history · diffs"]
    S1 --> S2 --> S3 --> S4 --> S5 --> S6 --> S7
    classDef done fill:#14532d,stroke:#a3e635,color:#F8FAFC
    classDef next fill:#1d2545,stroke:#22D3EE,color:#F8FAFC
```

- [x] **Step 1:** monorepo, auth, GitHub and ZIP ingestion, Orynt UI
- [ ] **Step 2:** Code Intelligence Engine (Tree-sitter parsing, symbols, semantic chunks)
- [ ] **Step 3:** Embeddings and hybrid retrieval (pgvector + keyword search)
- [ ] **Step 4:** AI Codebase Assistant with source citations
- [ ] **Step 5:** AI Debugging Engine (stack trace analysis, suggested patches)
- [ ] **Step 6:** Dependency and Impact Explorer
- [ ] **Step 7:** Git Intelligence
- [ ] **Later:** private repos via GitHub OAuth, PR reviews, test generation, Docker + Nginx deployment

---

<div align="center">

**Orynt** · built step by step 🧭

</div>