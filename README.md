# 🏛️ Surajya AI — Agentic Civic Grievance Redressal for Nanded District

> **🚀 Live App:** **[https://surajyaai.onrender.com/](https://surajyaai.onrender.com/)**  
> **🔭 Live Langfuse Trace:** **[https://cloud.langfuse.com/project/cmx7jhw3q002had0elkf4h4va/traces/3ba4c92ed39f9f5faf182fd0260105ad](https://cloud.langfuse.com/project/cmx7jhw3q002had0elkf4h4va/traces/3ba4c92ed39f9f5faf182fd0260105ad)**  
> Speak it, snap a photo, pinpoint it on the map, or chat in **English, हिंदी, or मराठी** — and watch autonomous civic AI turn raw street-level problems into verified, policy-governed, SLA-tracked district action across **every device** as an installable **Progressive Web App (PWA)**.

---

## 🌐 Quick Access

| Resource | Details |
| :--- | :--- |
| **Live Production Deployment** | **[https://surajyaai.onrender.com/](https://surajyaai.onrender.com/)** |
| **Langfuse Observability Trace** | **[View Live LLM & Agentic Trace](https://cloud.langfuse.com/project/cmx7jhw3q002had0elkf4h4va/traces/3ba4c92ed39f9f5faf182fd0260105ad)** |
| **Device Support** | **All Devices (PWA)** — Android, iOS/iPadOS, Windows, macOS, Linux & ChromeOS |
| **Supported Languages** | English • हिंदी (Hindi) • मराठी (Marathi) |
| **District Coverage** | All **16 Talukas** of Nanded District, Maharashtra |
| **Documentation & Tests** | [`documentation/`](./documentation/project_overview.pdf) • [`setup_instructions/`](./setup_instructions/installation_guide.md) • [`test_cases/`](./test_cases/test_cases.pdf) |
| **Built & Handled By** | **SHUBH GAHOI** |

---

## 🌟 Hero Features at a Glance

- **🎙️ "File a Complaint" — Glowing Voice, Vision & GPS Intake:** Big, glowing circular **Mic** logo wired directly to live voice recording, alongside audio clip upload, live camera capture with **Gemini Computer Vision**, interactive **Map Pinpointing**, and one-tap **GPS detection**—all in **English, हिंदी, or मराठी**.
- **🤖 Surajya Sathi — Conversational AI Civic Assistant:** Floating assistant accessible across the app to answer civic policy questions, look up live ticket status by ID, accept voice/photo inputs, and render editable inline **Complaint Draft Cards** for one-click submission.
- **🧠 Autonomous AI Triage + 768-Dim RAG Precedent Memory:** Gemini (`gemini-3.5-flash-lite` + `gemini-embedding-001` with `gemini-embedding-2` fallback) classifies complaints and queries **800 vectorized historical precedents** via Supabase `pgvector` to recommend proven resolution playbooks and group duplicate incidents.
- **🛡️ Policy Gatekeeper & Identity Shield:** Sensitive, corruption, or whistleblower reports automatically mask citizen identity (`REDACTED-IDENTITY-SHIELD`) and enforce `HUMAN_REVIEW` so high-risk cases are never silently auto-closed.
- **📸 Before/After Computer Vision + Digital Sign-Off + Dispute Loop:** Field officers attach After-Fix photos checked by Gemini Vision against original evidence, sign on a touch/mouse **Signature Pad** (generating a SHA-256 `signatureLedgerToken`), and issue a downloadable **Closure Certificate**—while citizens can **Confirm** or **Dispute & Reopen** any ticket.
- **📋 Live Policy Update Lab:** Upload versioned CSV policy snapshots (`V1`–`V4` or **Custom Tag**) with schema validation, inspect rule precedence, reset safely to V1 Baseline, and compare **Before vs. After** re-evaluation results across open cases without losing tickets or history.
- **🗺️ Interactive 16-Taluka GIS Map & Immutable Audit Ledger:** Leaflet district analytics map with recurring hotspot/cluster overlays, seeded RAG history, real-time **Server-Sent Events (SSE)** AI trace drawer, **Langfuse OpenTelemetry** links, and a collapsible governance audit ledger.

---

## 📱 Compatible with All Devices (Installable PWA)

Surajya AI is built as a **responsive, cross-platform Progressive Web App (PWA)** powered by `vite-plugin-pwa`, Workbox service workers, and a full web app manifest (`display: "standalone"`, maskable `192×192` & `512×512` icons, and `apple-touch-icon.png`). **It runs smoothly on every modern device and screen size:**

| Platform / Device | Compatibility & Install Experience |
| :--- | :--- |
| **📱 Android Phones & Tablets** | Full installable app prompt via Chrome/Edge/Brave; touch-sized controls, bottom navigation, live camera & mic capture, responsive card layouts, and maskable home-screen icon. |
| **🍎 iPhone & iPad (iOS / iPadOS)** | Full Safari compatibility; tap **Share → Add to Home Screen** to launch Surajya AI in standalone full-screen mode with custom app icon and mobile-safe spacing. |
| **💻 Windows, macOS, Linux & ChromeOS** | Install straight from Chrome/Edge/Arc address bar as a standalone desktop window with multi-column Command Center tables, full GIS map exploration, and Policy Update Lab CSV workflows. |

### PWA Resilience Highlights
- **Auto-Updating Service Worker:** Always serves the latest release cleanly (`registerType: 'autoUpdate'`) while precaching core JS, CSS, HTML, icons, SVGs, and web fonts.
- **Runtime Asset Caching:** Google Fonts and static shell assets use `CacheFirst` caching for fast repeat loads even on weak rural networks.
- **API Safety:** Live backend routes (`/api/*`), `robots.txt`, and `sitemap.xml` bypass navigation fallback so live ticket data, policy state, and SSE streams remain accurate.
- **Draft Recovery & Poor-Connectivity Support:** Unfinished complaints auto-save locally (`localStorage`) so citizens on flaky connections can resume right where they left off without losing input.

---

## 💡 What Problems Does Surajya AI Solve?

1. **Language & Literacy Barriers →** Multilingual voice, photo, map pinpoint, and conversational intake in **English, हिंदी, and मराठी**.
2. **Slow Manual Triage →** Autonomous Gemini classification backed by **768-dim `pgvector` RAG** precedent memory and smart department routing.
3. **Whistleblower & Adversarial Risk →** Identity Shield redaction (`REDACTED-IDENTITY-SHIELD`), mandatory `HUMAN_REVIEW`, and real-time prompt-injection scanning.
4. **Duplicate Complaint Chaos →** Semantic clustering across taluka and locality so field teams dispatch once and keep every affected citizen updated.
5. **Fake "Paper Closures" →** Computer Vision **Before vs. After** proof checks, cryptographic digital signatures, Closure Certificates, and citizen-controlled **Dispute & Reopen**.
6. **Rigid Static Policies →** Dynamic versioned CSV snapshots and instant rule re-evaluation without redeploying code.
7. **Forgotten SLA Deadlines →** Category- and policy-driven SLA timers, automated Watchdog checks, escalation clocks, and live SSE observability.

---

## 🧭 All 5 Workspaces

### 1. 📝 Citizen Portal
- **Refreshed "File a Complaint" Intake:** Features a glowing, interactive circular **Mic** logo (tap directly to start/stop voice recording), balanced media action grid (**Record Voice**, **Audio Clip**, **Click Photo**, **Upload Photo**, **Pinpoint on Map**, **Detect GPS**), and bold, high-contrast scannable copy.
- **Live Camera & Gemini Vision:** Capture site issues directly in-app for instant category, urgency, and visual severity extraction.
- **Auto-Saved Draft Banner:** Resume unfinished complaints automatically across refreshes or connectivity drops.
- **My Tickets & Dispute Tracker:** Track status, SLA timers, AI reasoning, **Confirm Resolution** with a **Closure Certificate**, or **Dispute & Reopen** with AI dispute evaluation.
- **Embedded Safeguards:** Includes interactive **Extension 02** (Prompt-Injection Guard) and **Extension 05** (Silent Citizens & Poor Connectivity) cards.

### 2. 🤖 Surajya Sathi — AI Civic Assistant Chatbot
- Natural-language grievance filing, policy Q&A, and instant ticket status lookups (`SRJ-2026-xxxx`).
- Editable inline **Draft Cards** with live photo capture/upload, taluka/department pickers, and one-click submission.
- Built-in **Mic** and **Click Photo** controls plus clickable ticket chips inside a responsive drawer/tab.

### 3. 🛡️ Officer Command Center
- **Collapsible District Grievance Triage Queue:** Toggle expand/collapse at any time, defaults to a compact **top-5 rows** view with a **Show All** toggle, and keeps search + Status / Location / Department filters on a clean single desktop row with crisp text wrapping.
- **Balanced Duplicate Incident Clusters:** Height-constrained scrollable clusters beside SLA Breach, Risk & Reopened Disputes so the dashboard stays compact.
- **AI Officer Case Advisor:** Generates field inspection plans, 3-point checklists, and escalation guidance on demand.
- **Verification & Resolution Suite:** Before/After Gemini Vision check, touch/mouse **Signature Pad** with SHA-256 verification token, and simulated WhatsApp / Email / Webhook dispatch logs.
- **Embedded Extensions:** Houses **Extension 03** (Department Hand-off Loop Detector), **Extension 04** (Field Verification & Anti-Spoofing), and **Extension 07** (Simulated Clock & Escalation Demo, also accessible inside Case Inspector).

### 4. 🗺️ Nanded GIS, RAG & Audit Ledger
- **Interactive District GIS Map (Leaflet):** Covers all **16 Nanded Talukas** (`Nanded`, `Ardhapur`, `Mudkhed`, `Bhokar`, `Umri`, `Loha`, `Kandhar`, `Kinwat`, `Mahur`, `Hadgaon`, `Himayatnagar`, `Biloli`, `Naigaon`, `Dharmabad`, `Degloor`, `Mukhed`) with severity markers and **Extension 06** recurring hotspot/cluster overlays.
- **Compact Taluka Filtering & Incident Cards:** Horizontally scrollable filter pills on mobile, clean wrap on desktop, and two-line clamped incident cards to prevent mid-word clipping.
- **Historical RAG Seeder (800 Precedents):** Seed and query vectorized municipal records (`gemini-embedding-001` + `pgvector`) with live status tracking.
- **Collapsible Live System & Governance Audit Ledger:** Expand/collapse toggle with search, actor filter chips, and compact **top-5 default** view with **Show All** toggle.

### 5. ⚙️ Policy Update Lab
- **Versioned CSV Policy Snapshots:** Upload category, department, local rule, and dynamic field CSVs with preset tags (`V1`–`V4`) or a labeled **Custom Tag** input, schema validation feedback, and missing-field diagnostics.
- **Rule Precedence & Re-Evaluation:** Inspect version logs, `local_rules`, `categories`, `departments`, and `fields`, test rules against any category, and safely **Reset to V1 Baseline** across devices without deleting tickets or history.
- **Collapsible Before vs. After Table:** Compact **top-5 / Show All** toggle on **Open Cases Before vs. After Snapshot Activation** so long evaluation runs stay easy to scan.

---

## 🧩 The 7 Governance & Resilience Extensions

| Extension | Capability | Where It Lives |
| :--- | :--- | :--- |
| **Policy Lab (Ext 01)** | Versioned CSV policy snapshots, schema validation, V1 baseline reset & live rule re-evaluation | Policy Update Lab |
| **Extension 02** | **Adversarial Input & Prompt-Injection Guard** — detects injection & privilege-escalation attempts via `/api/security/scan` | Citizen Portal |
| **Extension 03** | **Department Dependencies & Hand-off Loop Detector** — flags circular transfers via `/api/security/workflow-trace` | Officer Command Center |
| **Extension 04** | **Field Verification & Anti-Spoofing** — checks field evidence authenticity and proof integrity | Officer Command Center |
| **Extension 05** | **Silent Citizens & Poor Connectivity** — localStorage draft auto-save/resume & low-connectivity intake resilience | Citizen Portal |
| **Extension 06** | **Recurring Hotspots & Root Cause Analysis** — cluster overlays & systemic hotspot diagnostics on the district map | Nanded GIS & Audit |
| **Extension 07** | **Simulated Clock & Escalation Demo** — fast-forward SLA clocks using live policy `escalation_hours` | Officer Command Center & Case Inspector |

---

## 🎨 Design, Themes & Micro-Interactions

- **Dual Themes with Instant Persistence:**
  - **Light Mode (Primary Showcase):** Warm civic ivory cream (`#FCF6DF` / `#FFFDF5`) tuned for high readability on laptops, phones, and conference projectors.
  - **Dark Mode:** True pitch-black (`#000000` / `#09090B`) surfaces paired with electric saffron/amber highlights (`#FF9933` / `#FFB700`) and semantic emerald/crimson indicators.
- **Rotating Ashoka Chakra Headers:** Lightweight, non-interactive 24-spoke SVG Ashoka Chakra watermarks animated purely with GPU-composited CSS (`prefers-reduced-motion` aware) behind the Citizen Portal (bold dark tint), Officer Command Center, Policy Update Lab, and GIS & Audit headers.
- **Zero-Lag UI Polish:** `transform`/`opacity` micro-transitions, widget shadows, crisp tabular numerals on counters, gentle pulse indicators on active `CRITICAL` / `HUMAN_REVIEW` states, and generous bottom clearance so the floating **Ask Surajya Sathi** button never overlaps controls or footer text.

---

## 🏗️ Tech Stack

| Layer | Technology |
| :--- | :--- |
| **Frontend** | React 19, TypeScript, Vite 8, Tailwind CSS v4, Lucide Icons, Motion |
| **Maps & GIS** | Leaflet & React-Leaflet |
| **Backend** | Node.js (`>= 22.18.0`), Express, Multer, CSV Parse / PapaParse, Server-Sent Events (SSE) |
| **AI & Vision** | Google `@google/genai` SDK (`gemini-3.5-flash-lite` for reasoning, chat, vision & audio; `gemini-embedding-001` with `gemini-embedding-2` fallback for 768-dim vectors) |
| **Database & RAG** | Supabase PostgreSQL + `pgvector` (with resilient built-in local fallback dataset when unconfigured) |
| **Observability** | Langfuse (`@langfuse/otel`, `@langfuse/tracing`, `@langfuse/client`) + OpenTelemetry |
| **PWA** | `vite-plugin-pwa` + Workbox Service Worker + Web App Manifest |

---

## 🔄 How the Agentic Pipeline Works

```text
Citizen Input (Voice / Audio / Text / Camera Photo / GPS Pin in EN, HI, MR)
   │
   ▼
[1] Safety Scan & Multimodal Intake (Extension 02 + Gemini Vision/Audio)
   │  └─ Checks prompt injection & extracts title, taluka, urgency, sentiment & visual severity
   ▼
[2] Vector Embedding & RAG Memory (768-dim pgvector)
   │  └─ Surfaces similar historical resolutions & detects Duplicate Incident Clusters
   ▼
[3] Dynamic Policy Gatekeeper & Identity Shield
   │  ├─ Applies active CSV policy snapshot rules & escalation hours (Policy Lab / Ext 07)
   │  ├─ Sensitive / High-Risk -> Identity Masked + HUMAN_REVIEW
   │  └─ Standard Civic Issue -> AUTO_DISPATCH + SLA Timer + Webhook/WhatsApp Dispatch
   ▼
[4] Field Redressal, Verification & Closure Loop
      └─ Anti-Spoofing & Vision Check (Ext 04) + Digital Signature + Certificate + Citizen Confirm/Dispute
```

---

## 🛠️ Setup Instructions & Environment Variables

Full step-by-step guides are also maintained in [`setup_instructions/installation_guide.md`](./setup_instructions/installation_guide.md), [`setup_instructions/requirements.txt`](./setup_instructions/requirements.txt), and [`setup_instructions/environment_configuration.md`](./setup_instructions/environment_configuration.md).

### Prerequisites
- **Node.js `>= 22.18.0`** and **npm `>= 10.x`** (required by `package.json` `"engines"` and TypeScript/ESM runtime)
- A **Google Gemini API Key** from Google AI Studio
- *(Optional)* **Supabase** project (with [`supabase/schema.sql`](./supabase/schema.sql) executed) for persistent PostgreSQL + 768-dim `pgvector` RAG storage — if omitted, Surajya AI automatically boots using its built-in Nanded dataset and local `.data/` policy state
- *(Optional)* **Langfuse** project keys for OpenTelemetry LLM trace exports

### Step 1 — Clone & Install Dependencies
```bash
git clone <your-repo-url>
cd surajya-ai
node -v   # Ensure v22.18.0 or newer
npm install
```

### Step 2 — Configure Environment Variables (`.env`)
Copy `.env.example` to `.env` in the workspace root (`cp .env.example .env`). All credentials are **server-side only** (loaded in `server.ts` and `server/clients.ts` — never exposed to browser clients):

| Variable | Required? | Default | Purpose & Fallback Behavior |
| :--- | :--- | :--- | :--- |
| `GEMINI_API_KEY` | **Required** for AI | — | Google Gemini key powering intake parsing, chatbot (`Surajya Sathi`), Vision before/after checks, Officer Case Advisor (`gemini-3.5-flash-lite`), and 768-dim embeddings (`gemini-embedding-001` / `gemini-embedding-2`). |
| `APP_URL` | Recommended | `http://localhost:3000` | Canonical deployment origin (e.g., `https://surajyaai.onrender.com`) used for metadata and webhook references. |
| `PORT` | Optional | `3000` | HTTP port bound by the Express server (`server.ts`). |
| `NODE_ENV` | Optional | `development` | Set to `production` by `npm start` to serve compiled Vite + Workbox PWA static assets from `dist/`. |
| `SUPABASE_URL` | Optional *(Cloud DB)* | — | Supabase project URL (normalized automatically by `normalizeSupabaseUrl()`). Falls back to built-in local state when omitted. |
| `SUPABASE_SERVICE_ROLE_KEY` | Optional *(Cloud DB)* | — | Server-side `service_role` (or `sb_secret_...`) key for database reads/writes, `pgvector` RPC calls, audit logs, and Policy Lab snapshots. Never use the public `anon` key here. |
| `LANGFUSE_PUBLIC_KEY` | Optional *(Telemetry)* | — | Langfuse public key for exporting LLM spans and agent traces. |
| `LANGFUSE_SECRET_KEY` | Optional *(Telemetry)* | — | Langfuse secret key paired with `LangfuseClient` and `LangfuseSpanProcessor`. |
| `LANGFUSE_BASE_URL` | Optional | `https://cloud.langfuse.com` | Langfuse host URL (Cloud or self-hosted endpoint). Built-in SSE traces (`/api/trace/stream`) work even when Langfuse is disabled. |
| `DISABLE_HMR` | Optional | — | Set to `'true'` inside managed preview containers to disable Vite file watching (`vite.config.ts`). |

Example `.env`:
```env
GEMINI_API_KEY="YOUR_GEMINI_API_KEY"
APP_URL="http://localhost:3000"
PORT=3000

# Optional: Supabase PostgreSQL + pgvector
SUPABASE_URL=
SUPABASE_SERVICE_ROLE_KEY=

# Optional: Langfuse Observability
LANGFUSE_PUBLIC_KEY=
LANGFUSE_SECRET_KEY=
LANGFUSE_BASE_URL=https://cloud.langfuse.com
```

### Step 3 — Initialize Supabase & RAG *(Optional)*
1. Open **Supabase Dashboard → SQL Editor** and execute [`supabase/schema.sql`](./supabase/schema.sql) to provision `pgvector`, grievance/audit tables, policy snapshot tables, and `match_historical_grievances`.
2. Start the server, open **Nanded GIS & Audit**, and click **Seed 800 Historical Records** (`POST /api/admin/seed-history`).

### Step 4 — Run, Type-Check & Build
```bash
# Development server (Express API + Vite middleware on port 3000)
npm run dev

# Static TypeScript check (tsc --noEmit)
npm run lint

# Production build (Vite client + Workbox PWA service worker in dist/)
npm run build

# Start production Express server
npm start
```

Verify server health at `http://localhost:3000/api/health`, open **[http://localhost:3000](http://localhost:3000)** locally, or launch the live hosted PWA at **[https://surajyaai.onrender.com/](https://surajyaai.onrender.com/)**.

---

## 📚 Project Documentation & QA Assets

- **Architecture Diagram:** [`documentation/architecture_diagram.png`](./documentation/architecture_diagram.png)
- **Project Overview & Env Docs:** [`documentation/project_overview.pdf`](./documentation/project_overview.pdf)
- **Installation, Requirements & Config:** [`setup_instructions/`](./setup_instructions/installation_guide.md)
- **Test Cases & Sample Fixtures:** [`test_cases/test_cases.pdf`](./test_cases/test_cases.pdf) & [`test_cases/sample_test_data/`](./test_cases/sample_test_data/README.md)

---

## 🔌 Core Backend API Routes

| Method | Endpoint | Purpose |
| :--- | :--- | :--- |
| `GET` | `/api/health` | Check Gemini, Supabase, and Langfuse integration status |
| `GET` | `/api/state` | Load active tickets, clusters, audit logs, traces, dispatches & taluka metadata |
| `GET` | `/api/categories` | Fetch active grievance categories from current policy snapshot |
| `GET` | `/api/trace/stream` | Live SSE stream for real-time AI traces, audit events & sync updates |
| `POST` | `/api/intake/parse` | Parse multilingual text, audio, or photo into a structured grievance draft |
| `POST` | `/api/intake/vision` | Analyze a captured before-issue photo with Gemini Vision |
| `POST` | `/api/chatbot` | Run a conversational turn with Surajya Sathi (with optional audio/photo) |
| `POST` | `/api/grievances` | Submit a grievance through RAG + Clustering + Policy Gatekeeper pipeline |
| `DELETE` | `/api/grievances/:id` | Remove a grievance ticket |
| `POST` | `/api/grievances/:id/vision-check` | Preview Before vs. After AI vision verification |
| `POST` | `/api/grievances/:id/resolve` | Resolve a ticket with After-Fix proof and digital inspector signature |
| `POST` | `/api/grievances/:id/confirm-resolution` | Citizen confirmation of completed resolution |
| `POST` | `/api/grievances/:id/dispute` | Citizen dispute & AI-evaluated reopening of a closed ticket |
| `PATCH` | `/api/tickets/:id` | Update ticket workflow state, assignment, or metadata |
| `POST` | `/api/tickets/:id/escalate` | Escalate a ticket under SLA / policy rules |
| `POST` | `/api/tickets/:id/analyze` | Generate an AI Officer field action plan & verification checklist |
| `POST` | `/api/clusters/:id/dispatch` | Dispatch coordinated field action for a duplicate cluster |
| `GET` | `/api/policy/status` | Inspect active policy snapshot, rules, categories, departments & version log |
| `POST` | `/api/policy/snapshots` | Upload & activate new versioned CSV policy snapshots |
| `POST` | `/api/policy/evaluate` | Re-evaluate policy rules against categories & cases |
| `POST` | `/api/policy/reset` | Reset active policy back to `V1 Baseline` across devices |
| `POST` | `/api/security/scan` | Extension 02 prompt-injection & privilege-escalation scan |
| `POST` | `/api/security/workflow-trace` | Extension 03 department hand-off & loop detector trace |
| `POST` | `/api/webhooks/ping` | Trigger the SLA Watchdog & escalation check |
| `GET` | `/api/admin/seed-status` | Check historical RAG seeding progress |
| `POST` | `/api/admin/seed-history` | Seed 800 vectorized historical grievance records for RAG search |

---

## 🙌 Author & Maintenance

Made and handled by **SHUBH GAHOI**  
Live PWA: **[https://surajyaai.onrender.com/](https://surajyaai.onrender.com/)**  
Langfuse Trace: **[https://cloud.langfuse.com/project/cmx7jhw3q002had0elkf4h4va/traces/3ba4c92ed39f9f5faf182fd0260105ad](https://cloud.langfuse.com/project/cmx7jhw3q002had0elkf4h4va/traces/3ba4c92ed39f9f5faf182fd0260105ad)**
