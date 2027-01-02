<div align="center">

<img src="docs/logo.svg" width="120" alt="Orynt logo" />

# Orynt

### 🧭 Never lose your way in a codebase.

AI-powered codebase intelligence: import a repository, map its symbols and dependencies, search it by keyword and meaning, and trace every line back to its source.

![Node](https://img.shields.io/badge/node-%E2%89%A520-8B5CF6?style=for-the-badge&labelColor=080B18)
![React](https://img.shields.io/badge/react-vite-3B82F6?style=for-the-badge&labelColor=080B18)
![Tree-sitter](https://img.shields.io/badge/parser-tree--sitter-22D3EE?style=for-the-badge&labelColor=080B18)
![Postgres](https://img.shields.io/badge/postgres-pgvector-8B5CF6?style=for-the-badge&labelColor=080B18)

</div>

---

## 🗺️ Table of contents

[The big picture](#-the-big-picture) · [Features](#-features) · [How an import flows](#-how-an-import-flows) · [Code intelligence](#-code-intelligence) · [Search and dependency graph](#-search-and-dependency-graph) · [Data model](#-data-model) · [Code map](#-code-map) · [Run it](#-run-it) · [Developer checks](#-developer-checks) · [API](#-api-reference) · [Security](#-security) · [Troubleshooting](#-troubleshooting) · [Roadmap](#-roadmap)

---

## 🌌 The big picture

```mermaid
flowchart LR
    U(["👩‍💻 You"]) --> W["🖥️ React app<br/>Vite · Tailwind · Framer Motion · React Flow<br/>:5173"]
    W -- "/api (proxied)" --> A["⚙️ Express API<br/>auth · account · repos · intelligence · search · graph<br/>:4000"]
    A --> P[("🐘 PostgreSQL + pgvector<br/>:5433")]
    A -- "adds jobs" --> R[("🔴 Redis + BullMQ<br/>:6379")]
    R -- "delivers jobs" --> K["👷 Ingest worker<br/>clone · scan · parse · embed"]
    K --> TS["🌳 Tree-sitter (WASM)<br/>JS · TS · TSX · Python"]
    K --> P
    K --> S[["📁 storage/repos<br/>cloned source"]]
    K -- "embedding requests" --> F["🧠 FastAPI AI service<br/>:8000<br/>local or Gemini embeddings"]
    A -- "query embeddings" --> F
    A -- "verification and<br/>security emails" --> M["✉️ SMTP<br/>Mailpit locally"]

    classDef ui fill:#1d2545,stroke:#8B5CF6,color:#F8FAFC
    classDef api fill:#141a33,stroke:#3B82F6,color:#F8FAFC
    classDef data fill:#0d1124,stroke:#22D3EE,color:#F8FAFC
    classDef ai fill:#141a33,stroke:#8B5CF6,color:#F8FAFC
    class W ui
    class A,K,TS api
    class P,R,S,M data
    class F ai
```

The API never does slow work itself. It saves the request, puts a job on the queue and answers at once. The worker is a separate process that does the cloning, scanning, parsing and embedding, so heavy analysis never slows the API.

---

## ✨ Features

| | Feature | Details |
|---|---|---|
| 🔐 | **Accounts** | Register with **email verification**, sign in, forgot and reset password, session restore |
| ⚙️ | **Account settings** | Update name, change password, change email (confirmed at the new address, warning sent to the old one), sign out of all devices, delete account |
| 📦 | **Repository import** | Public GitHub repos (URL and optional branch) or ZIP upload |
| 🔄 | **Re-sync and rename** | Pull the latest commits of a GitHub repo, rename any repository |
| ⚡ | **Background pipeline** | Redis queue and a separate worker: clone or extract, scan, parse, embed, save |
| 🌳 | **Code intelligence** | Tree-sitter extracts functions, classes, methods, types and imports from JavaScript, TypeScript and Python |
| ✂️ | **Semantic chunking** | Files are cut along symbol boundaries into chunks with exact line ranges |
| 📍 | **Line references** | Every symbol, import, relation and chunk stores its file path and line numbers |
| ♻️ | **Incremental indexing** | Only files whose content changed are re-analyzed, and unchanged chunks are never re-embedded |
| 🔎 | **Hybrid search** | PostgreSQL full-text search (identifier-aware) combined with pgvector semantic search through reciprocal rank fusion, with line-level matches |
| 🧠 | **Embeddings** | Chunk vectors stored in pgvector via the FastAPI service, with an offline `local` provider and a `gemini` provider |
| 🕸️ | **Dependency graph** | File and symbol graphs built from imports, calls, inheritance and implements, shown with React Flow |
| 💥 | **Impact analysis** | Click a file or symbol to see everything that transitively depends on it, grouped by distance, plus circular dependency detection |
| 🔬 | **Symbol explorer** | Search and filter symbols, click one to see its exact source lines |
| 📊 | **Dashboard** | Live progress, language bars, file inventory, symbol and chunk counts |
| 🎨 | **Branding** | Animated logo, splash screen, orbiting hero, dependency-graph background, in-app dialogs |
| 🩺 | **Health panel** | Live status of the API, Postgres, Redis and the AI service |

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
    scanning --> parsing: file inventory saved
    parsing --> indexing: symbols, imports, relations and chunks saved
    indexing --> ready: embeddings stored (or skipped if the AI service is down)
    cloning --> failed
    extracting --> failed
    scanning --> failed
    parsing --> failed
    indexing --> failed
    ready --> [*]
    failed --> [*]
```

An embedding problem never fails an import: the repository still becomes Ready, keyword search works, the problem is shown in the UI, and **Start semantic indexing** resumes where it stopped.

### Who talks to whom

```mermaid
sequenceDiagram
    autonumber
    actor You
    participant UI as React app
    participant API as Express API
    participant Q as Redis queue
    participant W as Worker
    participant AI as AI service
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
    W->>DB: status scanning, upsert file inventory
    W->>DB: status parsing
    W->>W: Tree-sitter: symbols, imports, relations, chunks
    W->>DB: Save in batches, resolve imports and relations
    W->>DB: status indexing
    W->>AI: Embed new chunks
    W->>DB: Store vectors, status ready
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

## 🌳 Code intelligence

Orynt uses **Tree-sitter**, a real parser, instead of regular expressions. It builds a syntax tree, keeps working on files with syntax errors, and reports exact line numbers. The WASM build is used, so nothing needs a C++ compiler.

```mermaid
flowchart LR
    FILE["📄 source file"] --> CLEAN["cleanSource<br/>strip BOM and NUL bytes"]
    CLEAN --> PARSE["🌳 Tree-sitter parse"]
    PARSE --> EX["extractors<br/>JS/TS · Python"]
    EX --> SYM["symbols"]
    EX --> IMP["imports and bindings"]
    EX --> REL["relations<br/>calls · extends · implements"]
    SYM --> CH["✂️ chunker<br/>cuts along symbol boundaries"]
    CH --> CK["chunks with line ranges"]
    SYM --> DB[("PostgreSQL")]
    IMP --> RES["resolve imports<br/>to repo files"] --> DB
    REL --> LINK["resolve relations<br/>across files"] --> DB
    CK --> DB
```

| Extracted | Details |
|---|---|
| **Symbols** | functions, arrow functions, classes, methods, interfaces, types, enums, namespaces, constants, `export default`, CommonJS exports, Python decorators and docstrings. Each has a qualified name (`UserService.create`), signature, doc, exported and async flags, and a start and end line |
| **Imports** | `import`, `require()`, dynamic `import()`, `export … from`, Python `import` and `from … import` (including relative imports). Relative imports are resolved to the repo file they point at, and the local names they create (aliases, namespaces) are recorded |
| **Relations** | calls (including `new` and JSX components), `extends` and `implements`, attributed to the enclosing symbol. Built-ins such as `console.log` and `print` are ignored |
| **Chunks** | One chunk per symbol (with its leading comment), a module-level chunk for imports and top-level code, large classes split into header and members, long functions windowed with overlap, tiny neighbours merged. Limits: 3,200 characters and 150 lines |
| **Other files** | Markdown (split at headings), SQL, Go, config and files that fail to parse get line-based chunks. Data files (JSON, XML) are skipped |

**Incremental indexing.** Each file's content hash is stored. A re-sync analyzes only files that changed (or all of them when the parser version is bumped), and deleting a file removes its symbols, imports, relations and chunks by cascade. Cross-file links are recomputed on every run, because a change in one file can affect references in another.

**Limits to know about:** extraction covers top-level symbols and class members (not functions nested inside functions), and TypeScript path aliases such as `@/components` are not resolved yet.

---

## 🔍 Search and dependency graph

```mermaid
flowchart LR
    Q["🔎 query"] --> KW["Full-text search<br/>tsvector, identifier splitting"]
    Q --> SEM["Semantic search<br/>pgvector cosine"]
    KW --> RRF["Reciprocal Rank Fusion<br/>score = Σ weight / (60 + rank)"]
    SEM --> RRF
    RRF --> R["Ranked results<br/>with path:lines"]
```

- **Full-text:** `getUserById` and `get_user_by_id` both match a search for `user`. Titles weigh more than bodies, and the results list the exact lines that matched.
- **Semantic:** chunks are embedded into 768-dimension vectors. The model id is stored with each vector, so switching providers re-embeds cleanly. Search is exact cosine search over the repository's own vectors.
- **Hybrid:** both run in parallel and are merged by rank. If embeddings are missing or the AI service is down, hybrid falls back to keyword results and says why.
- **Embedding providers:** `local` (default, offline, matches shared words and word-parts) and `gemini` (real semantic similarity, sends chunk text to Google). Set `EMBEDDING_PROVIDER` in `apps/ai-service/.env`.
- **Relationships:** calls, `extends` and `implements` are resolved across files (aliases, namespace imports, barrel files, `this` and `super`). Unresolvable references stay unresolved rather than guessed.
- **Graph:** an edge `A → B` means A depends on B. The file graph is ranked by connectivity and capped, and the symbol graph shows who calls or extends whom.
- **Impact:** impact walks edges backwards to find everything affected by a change to a file or symbol, grouped by distance. Circular dependencies are detected with Tarjan's algorithm. Impact is a lower bound: calls on untyped variables, dynamic dispatch and path aliases are not followed.

---

## 🧬 Data model

```mermaid
erDiagram
    USERS ||--o{ REPOSITORIES : owns
    USERS ||--o{ EMAIL_VERIFICATION_TOKENS : has
    USERS ||--o{ PASSWORD_RESET_TOKENS : has
    USERS ||--o{ EMAIL_CHANGE_TOKENS : has
    REPOSITORIES ||--o{ REPOSITORY_FILES : contains
    REPOSITORIES ||--o{ CHUNK_EMBEDDINGS : has
    REPOSITORY_FILES ||--o{ CODE_SYMBOLS : defines
    REPOSITORY_FILES ||--o{ CODE_IMPORTS : declares
    REPOSITORY_FILES ||--o{ CODE_CHUNKS : split_into
    REPOSITORY_FILES ||--o{ CODE_RELATIONS : contains
    REPOSITORY_FILES ||--o{ FILE_DEPENDENCIES : depends_on
    CODE_SYMBOLS ||--o{ CODE_SYMBOLS : parent_of
    CODE_SYMBOLS ||--o{ CODE_RELATIONS : references

    USERS {
        uuid id PK
        text name
        text email UK
        text password_hash
        timestamptz email_verified_at
        int token_version "revokes old sessions"
    }
    REPOSITORIES {
        uuid id PK
        uuid user_id FK
        text name
        text source_type "github or zip"
        text status "queued to ready or failed"
        int progress
        text commit_sha
        int file_count
        int symbol_count
        int chunk_count
        int import_count
        int embedded_count
        text embedding_model
        text embedding_error
        jsonb language_stats
    }
    REPOSITORY_FILES {
        uuid id PK
        uuid repository_id FK
        text path
        text language
        int line_count
        text content_hash "powers incremental indexing"
        text parsed_hash
        int parse_version
        text parse_error
    }
    CODE_SYMBOLS {
        uuid id PK
        uuid file_id FK
        uuid parent_id "class of a method"
        text name
        text qualified_name
        text kind
        text signature
        text doc
        boolean is_exported
        boolean is_async
        int start_line
        int end_line
    }
    CODE_IMPORTS {
        uuid id PK
        uuid file_id FK
        text kind
        text source
        jsonb names
        jsonb bindings "local names the import creates"
        text resolved_path "repo file it points to"
        int line
    }
    CODE_RELATIONS {
        uuid id PK
        uuid file_id FK
        uuid from_symbol_id "NULL = module-level code"
        text kind "calls, extends, implements"
        text name
        text qualifier "this, super, or the object"
        int ref_count
        uuid to_symbol_id "filled by resolution"
        boolean resolved
    }
    FILE_DEPENDENCIES {
        uuid from_file_id FK
        uuid to_file_id FK
        int import_count
        int call_count
        int inherit_count
    }
    CODE_CHUNKS {
        uuid id PK
        uuid file_id FK
        uuid symbol_id
        int chunk_index
        text kind
        text title
        int start_line
        int end_line
        text content
        text content_hash "keys the embeddings"
        tsvector tsv "weighted, identifier-aware"
    }
    CHUNK_EMBEDDINGS {
        uuid repository_id FK
        text model "e.g. gemini:gemini-embedding-001@768"
        text content_hash
        vector embedding "768 dimensions"
    }
    EMAIL_VERIFICATION_TOKENS {
        uuid id PK
        text token_hash UK
        timestamptz expires_at
    }
    PASSWORD_RESET_TOKENS {
        uuid id PK
        text token_hash UK
        timestamptz expires_at
    }
    EMAIL_CHANGE_TOKENS {
        uuid id PK
        text new_email
        text token_hash UK
        timestamptz expires_at
    }
```

Migrations live in `apps/api/src/db/migrations/` and run in order with `npm run migrate`.

---

## 🧭 Code map

### Backend

```mermaid
flowchart LR
    S["server.js<br/>starts :4000"] --> APP["app.js<br/>helmet · cors · cookies · logging"]
    APP --> AR["auth.routes.js<br/>register · verify · login · reset"]
    APP --> ACC["account.routes.js<br/>profile · password · email · delete"]
    APP --> RR["repos.routes.js<br/>list · import · rename · re-sync"]
    APP --> IR["intelligence.routes.js<br/>symbols · imports · chunks · code"]
    APP --> SR["search.routes.js<br/>full-text · hybrid"]
    APP --> ER["embeddings.routes.js<br/>semantic search · embed"]
    APP --> GR["graph.routes.js<br/>files · symbols · impact · cycles"]
    AR --> TK["token.js<br/>versioned JWT cookie"]
    AR --> VF["verification.js · account-tokens.js<br/>hashed single-use tokens"]
    VF --> ML["mail/mailer.js<br/>branded emails"]
    RR --> QU["queue/queue.js<br/>repo-ingest"]
    QU --> WK["workers/ingest.worker.js"]
    WK --> GH["ingestion/github.js"]
    WK --> ZP["ingestion/zip.js"]
    WK --> WL["ingestion/walker.js"]
    WK --> INV["intelligence/inventory.js"]
    WK --> PL["intelligence/pipeline.js"]
    WK --> EMB["embeddings/embed-repo.js"]
    PL --> AN["analyze.js"]
    AN --> LG["languages.js · parse.js"]
    AN --> EXT["extract-javascript.js · extract-python.js"]
    AN --> CHK["chunker.js"]
    PL --> RS["resolve.js · relations.js"]
    EMB --> CL["embeddings/client.js"]
    SR --> HY["hybrid.js · fulltext.js"]
    GR --> GG["graph.js"]
```

### Frontend

```mermaid
flowchart TD
    M["main.jsx"] --> AP["AuthContext<br/>session restore"]
    AP --> APP["App.jsx<br/>routes"]
    APP --> LA["Landing<br/>splash · orbiting hero"]
    APP --> AU["Auth · VerifyEmail · ForgotPassword<br/>ResetPassword · ConfirmEmailChange"]
    APP --> PR{"ProtectedRoute"}
    PR --> DA["Dashboard<br/>repo list, live polling"]
    PR --> SE["Settings<br/>profile · email · password · sessions · delete"]
    PR --> RD["RepoDetail<br/>stats · file table · rename"]
    DA --> RC["RepoCard"] --> CD["ConfirmDialog"]
    DA --> IM["ImportModal"]
    RD --> DG["DependencyGraph<br/>React Flow · impact panel"]
    RD --> CS["CodeSearch<br/>hybrid search"]
    RD --> CI["CodeIntelligence<br/>symbol search and code viewer"]
```

### Folder tree

```
orynt/
├── package.json              # npm workspaces + shortcut scripts
├── docker-compose.yml        # PostgreSQL (pgvector), Redis, Mailpit
├── docs/logo.svg
└── apps/
    ├── api/src/
    │   ├── config/           # env validation, storage paths
    │   ├── db/               # pool, migration runner, migrations/*.sql
    │   ├── queue/            # BullMQ queue + Redis connection
    │   ├── middleware/       # auth guard (checks session version), error handling
    │   ├── modules/
    │   │   ├── auth/         # register, verify, login, reset, tokens
    │   │   ├── account/      # profile, password, email change, delete
    │   │   ├── mail/         # SMTP transport and branded templates
    │   │   ├── repos/        # routes + ingestion/{github,zip,walker}
    │   │   ├── intelligence/ # Tree-sitter engine, relations, routes
    │   │   ├── search/       # full-text and hybrid retrieval
    │   │   ├── embeddings/   # AI-service client, embedding, vector search
    │   │   └── graph/        # file and symbol graphs, impact, cycles
    │   ├── workers/          # ingest.worker.js (separate process)
    │   ├── app.js
    │   └── server.js
    ├── ai-service/app/       # FastAPI: config.py, embeddings.py, main.py
    └── web/src/
        ├── components/       # Logo, Intro, GraphBackground, DependencyGraph, CodeSearch, CodeIntelligence, ...
        ├── pages/            # Landing, Auth, Settings, Dashboard, RepoDetail, ...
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
SMTP_HOST=localhost
SMTP_PORT=1025
SMTP_SECURE=false
SMTP_USER=
SMTP_PASS=
MAIL_FROM="Orynt <no-reply@orynt.local>"

# apps/ai-service/.env
DATABASE_URL=postgresql://orynt:orynt@localhost:5433/orynt
GEMINI_API_KEY=
EMBEDDING_PROVIDER=local          # or "gemini" (needs GEMINI_API_KEY)
GEMINI_EMBEDDING_MODEL=gemini-embedding-001
```

> Postgres uses host port **5433**, not 5432, so it never clashes with a PostgreSQL installed on your machine.
>
> **Email.** Locally, every email goes to **Mailpit**, a fake inbox at http://localhost:8025. Nothing is really sent. For real delivery, change only the `SMTP_*` values (Gmail app password, Resend, Brevo…).
>
> **Embeddings.** `local` works offline and matches shared words. `gemini` gives real semantic search but sends chunk text to Google.

</details>

### Every time

```bash
npm run infra:up            # Postgres + Redis + Mailpit
docker compose ps           # wait for postgres to say "healthy"
npm run migrate             # create or update tables (safe to repeat)
```

Then open four terminals:

| Terminal | Command | Ready when you see |
|---|---|---|
| 🧠 A: AI service | `cd apps/ai-service && source .venv/bin/activate && uvicorn app.main:app --reload --port 8000` | `Application startup complete.` |
| ⚙️ B: API | `npm run dev:api` | `🧭 Orynt API running on http://localhost:4000` |
| 👷 C: Worker | `npm run dev:worker` | `👷 Ingest worker listening on queue: repo-ingest` |
| 🖥️ D: Frontend | `npm run dev:web` | `Local: http://localhost:5173/` |

| Open | For |
|---|---|
| http://localhost:5173 | The app |
| http://localhost:8025 | Mailpit inbox (verification and reset emails) |

```bash
# Verify
curl -s http://localhost:4000/api/health
# {"status":"ok","checks":{"api":"up","postgres":"up","redis":"up","ai":"up"}}
```

> ⚠️ Changes to `.env` need a full stop and start of that service. Auto-reload does not re-read them.
>
> Repositories imported before a feature existed need **Rebuild** (on the repository page) to gain it, for example dependency relationships.

**Stopping:** `Ctrl+C` in each terminal · `npm run infra:down` keeps data · `docker compose down -v` **deletes all data**

---

## 🧪 Developer checks

Self-contained scripts that exercise each layer. Run them from the repo root. Most need Postgres running, and each creates and deletes its own temporary user, so your data is never touched.

| Command | What it verifies |
|---|---|
| `npm run intel:check -w apps/api` | Tree-sitter loads and parses with all four grammars |
| `npm run intel:parse-check -w apps/api` | Extension mapping, syntax-error reporting, unusual files, scale |
| `npm run intel:extract-check -w apps/api` | Symbols, signatures, docs, imports and their line numbers |
| `npm run intel:chunk-check -w apps/api` | Chunk boundaries, size limits, merging, windowing, full coverage |
| `npm run intel:store-check -w apps/api` | End to end against the database: stored line references, incremental indexing, cascades |
| `npm run search:check -w apps/api` | Identifier splitting, ranking, filters, line matches |
| `npm run embed:check -w apps/api` | Vectors, incremental embedding, semantic search (needs the AI service) |
| `npm run hybrid:check -w apps/api` | Rank fusion, fallback when embeddings or the AI service are missing |
| `npm run deps:check -w apps/api` | Calls, inheritance, cross-file resolution, file dependency edges |
| `npm run graph:check -w apps/api` | Graph APIs, impact analysis, cycle detection |
| `npm run intel:parse-dir -w apps/api` | Parses a real imported repo (newest, or pass a folder path) |
| `npm run intel:extract-dir -w apps/api` | Extracts from a real repo and verifies every line range |
| `npm run intel:chunk-dir -w apps/api` | Chunks a real repo and verifies every chunk against the file |
| `npm run search:cli -w apps/api -- "query"` | Full-text search on your newest repo |
| `npm run embed:cli -w apps/api -- "query"` | Semantic search on your newest repo |
| `npm run hybrid:cli -w apps/api -- "query" --mode=hybrid` | Hybrid search on your newest repo |
| `npm run deps:cli -w apps/api` | Dependency summary, or a symbol's callers and callees |

---

## 📡 API reference

| Method | Endpoint | Auth | Description |
|---|---|:---:|---|
| `GET` | `/api/health` | | Status of API, Postgres, Redis and AI service |
| `POST` | `/api/auth/register` | | Create an account and email a verification link |
| `POST` | `/api/auth/verify-email` | | Spend the verification token and sign in |
| `POST` | `/api/auth/resend-verification` | | Send a new verification link |
| `POST` | `/api/auth/login` | | Sign in (verified accounts only) |
| `POST` | `/api/auth/logout` | | Sign out |
| `GET` | `/api/auth/me` | 🔒 | Current user |
| `POST` | `/api/auth/forgot-password` | | Email a reset link |
| `POST` | `/api/auth/reset-password` | | Set a new password with the token |
| `POST` | `/api/auth/confirm-email-change` | | Apply a confirmed email change |
| `GET` | `/api/account` | 🔒 | Profile, repo count, pending email |
| `PATCH` | `/api/account` | 🔒 | Update name |
| `POST` | `/api/account/password` | 🔒 | Change password |
| `POST` | `/api/account/email` | 🔒 | Request an email change |
| `POST` | `/api/account/logout-all` | 🔒 | Sign out other devices |
| `POST` | `/api/account/delete` | 🔒 | Delete the account and all data |
| `GET` | `/api/repos` | 🔒 | List your repositories |
| `POST` | `/api/repos/github` | 🔒 | Import a public repo `{ url, branch? }` |
| `POST` | `/api/repos/zip` | 🔒 | Upload a ZIP (multipart field `archive`) |
| `GET` | `/api/repos/:id` | 🔒 | One repository (progress polling) |
| `PATCH` | `/api/repos/:id` | 🔒 | Rename a repository |
| `POST` | `/api/repos/:id/reindex` | 🔒 | Re-sync a GitHub repository |
| `DELETE` | `/api/repos/:id` | 🔒 | Delete a repository and its data |
| `GET` | `/api/repos/:id/files` | 🔒 | Indexed files `?q=&limit=` |
| `GET` | `/api/repos/:id/intel` | 🔒 | Symbol and chunk summary, external packages |
| `GET` | `/api/repos/:id/symbols` | 🔒 | Search symbols `?q=&kind=&path=` |
| `GET` | `/api/repos/:id/imports` | 🔒 | Imports with resolved repo files |
| `GET` | `/api/repos/:id/chunks` | 🔒 | Chunks with line ranges |
| `GET` | `/api/repos/:id/code` | 🔒 | Real source lines `?path=&start=&end=` |
| `POST` | `/api/repos/:id/reanalyze` | 🔒 | Rebuild intelligence from files on disk |
| `GET` | `/api/repos/:id/search` | 🔒 | Full-text search `?q=&path=&language=&kind=` |
| `GET` | `/api/repos/:id/semantic-search` | 🔒 | Vector search `?q=&limit=` |
| `GET` | `/api/repos/:id/hybrid-search` | 🔒 | Keyword and semantic fused `?q=&mode=hybrid\|keyword\|semantic` |
| `GET` | `/api/repos/:id/embeddings` | 🔒 | Embedding coverage and provider status |
| `POST` | `/api/repos/:id/embed` | 🔒 | Start or resume semantic indexing |
| `GET` | `/api/repos/:id/graph/files` | 🔒 | File dependency graph `?limit=&path=&isolated=` |
| `GET` | `/api/repos/:id/graph/symbols` | 🔒 | Symbol graph `?path=\|symbol=&depth=` |
| `GET` | `/api/repos/:id/graph/neighbors` | 🔒 | A file's dependencies, dependents and packages |
| `GET` | `/api/repos/:id/graph/impact` | 🔒 | Change impact `?path=\|symbol=&depth=` |
| `GET` | `/api/repos/:id/graph/cycles` | 🔒 | Circular dependency groups |

The AI service (`:8000`) exposes `GET /health`, `GET /embed/info` and `POST /embed`. Only the API calls it, so keep it bound to `127.0.0.1`.

---

## 🛡️ Security

```mermaid
flowchart LR
    REQ["Incoming request"] --> RL["⏱️ Rate limiting<br/>auth, search and sensitive routes"]
    RL --> V["✅ Zod validation<br/>every input"]
    V --> AU["🔑 JWT in httpOnly cookie<br/>sameSite=lax"]
    AU --> VER["🔢 Session version checked<br/>against the database"]
    VER --> OWN["👤 Every query scoped<br/>to your user id"]
    OWN --> SQL["🧱 Parameterized SQL<br/>no injection"]

    IMP["Import request"] --> URL["🔗 github.com URLs only<br/>branch cannot start with a dash"]
    URL --> GIT["🧪 git gets a minimal environment<br/>no secrets leak"]
    IMP --> ZIPG["📦 Zip-slip, symlink and<br/>size-limit protection"]
    CODE["Code viewer"] --> INV["📂 Only paths in the repo<br/>inventory can be read"]
```

- Passwords use bcrypt (cost 12). Login errors and password-reset requests never reveal whether an email exists, and login timing is equalized
- Verification, reset and email-change tokens are random, stored only as hashes, single-use and time-limited
- Changing a password, resetting it or signing out everywhere bumps a session version, which revokes every older session immediately
- Password change, email change and account deletion require the current password and are rate-limited per user
- Changing an email also warns the old address
- Search queries are turned into safe search words before they reach the database, and all SQL is parameterized
- Every graph and search query is scoped to a repository the signed-in user owns, and a symbol id from another repository returns 404
- Postgres, Redis and Mailpit listen on `127.0.0.1` only, and the AI service must stay on `127.0.0.1` (it is unauthenticated)
- With `EMBEDDING_PROVIDER=gemini`, chunk text is sent to Google. With `local`, nothing leaves your machine
- The server refuses to start with the placeholder JWT secret
- Never commit `.env` files. Only `.env.example` is tracked

**Known limitations:** only public GitHub repositories are supported (private repos need GitHub OAuth), and there are no per-user disk quotas yet.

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
| No verification email arrives | Locally, open http://localhost:8025. With real SMTP, check spam and the `SMTP_*` values, then restart the API |
| `Missing script: "…:check"` | The script line is missing from `apps/api/package.json`, or a comma is missing after the previous line |
| `No workspaces found` | Run the command from the repo root, not from inside `apps/api` |
| `relation "…" does not exist` | Run `npm run migrate` |
| `Incompatible language version` | Run `npm i web-tree-sitter@0.22.6 tree-sitter-wasms@0.1.11 -w apps/api` |
| `tree-sitter-wasms is not installed` | Run `npm i web-tree-sitter@0.24.7 tree-sitter-wasms@0.1.12 -w apps/api` |
| Repo shows 0 symbols | It may have no `.js`, `.ts`, `.tsx` or `.py` files. Check the language bar, or click **Rebuild** |
| Dependency graph is empty | The repo was analyzed before relationships existed. Click **Rebuild** |
| "Semantic search is off" note | Embeddings are missing or the AI service is down. Start it, then click **Start semantic indexing** |
| `ModuleNotFoundError: httpx` | Run `pip install -r requirements.txt` inside the AI service virtualenv |
| "Source files are no longer on disk" | Re-sync (GitHub) or upload the project again (ZIP) |
| `JWT_SECRET must be at least 32 characters` | Set a real secret in `apps/api/.env` |
| Blank browser page | Open the console. Usually a missing import or a failed install |

</details>

---

## 🛣️ Roadmap

- **AI codebase assistant:** repository-aware answers that cite exact files and lines, built on hybrid search
- **AI debugging:** stack trace analysis, root cause investigation and suggested patches
- **Git intelligence:** commit history, diffs and change summaries
- **More languages:** additional Tree-sitter grammars and TypeScript path-alias resolution
- **Private repositories:** GitHub OAuth
- **Deployment:** production Docker images and Nginx, hosted Postgres and Redis

---

<div align="center">

**Orynt** · never lose your way 🧭

</div>