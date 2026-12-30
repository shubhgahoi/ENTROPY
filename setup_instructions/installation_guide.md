# Surajya AI — Installation & Deployment Guide

> **Live Production PWA:** [https://surajyaai.onrender.com/](https://surajyaai.onrender.com/)  
> **Runtime Stack:** Node.js (`>= 22.18.0`), React 19, Vite 8, Express, TypeScript, Tailwind CSS v4, Supabase `pgvector`, Google `@google/genai`, and `vite-plugin-pwa`.

---

## 1. Prerequisites

| Requirement | Minimum / Recommended | Notes |
| :--- | :--- | :--- |
| **Node.js** | `>= 22.18.0` (LTS) | Required by `package.json` `"engines"` and ESM + `tsx` runtime |
| **npm** | `>= 10.x` (bundled with Node 22) | Used to install dependencies and run build/dev scripts |
| **Git** | `>= 2.40` | For cloning the repository |
| **Google Gemini API Key** | Active key from Google AI Studio | Required for AI triage, chat, vision, audio parsing & embeddings |
| **Supabase Project** *(Optional)* | PostgreSQL + `pgvector` | Required for persistent cloud DB & 768-dim vector RAG; app falls back cleanly to local mode if omitted |
| **Langfuse Keys** *(Optional)* | Public + Secret keys | Enables live OpenTelemetry trace deep-links in AI Trace Drawer & Audit Ledger |

---

## 2. Clone & Install Dependencies

```bash
# 1. Clone the repository
git clone <your-repository-url>
cd surajya-ai

# 2. Verify Node.js version
node -v   # Must be >= v22.18.0

# 3. Install dependencies
npm install
```

*(Reference [`requirements.txt`](./requirements.txt) for a full versioned manifest of system runtime, production packages, and development dependencies.)*

---

## 3. Configure Environment Variables

Copy `.env.example` to `.env` in the project root and populate the keys (see [`environment_configuration.md`](./environment_configuration.md) for every variable):

```bash
cp .env.example .env
```

Minimum `.env` for local AI functionality:

```env
GEMINI_API_KEY="YOUR_GEMINI_API_KEY"
APP_URL="http://localhost:3000"
```

---

## 4. Initialize Supabase Database *(Optional)*

If you want persistent PostgreSQL + `pgvector` RAG memory across restarts and devices:

1. Open your **Supabase Dashboard → SQL Editor**.
2. Copy the complete contents of [`supabase/schema.sql`](../supabase/schema.sql) and execute it.
   This provisions:
   - `vector` extension (`pgvector`)
   - `grievance_category_master`, `department_directory`, `local_rules`, `policy_fields`, `policy_versions`
   - `mock_grievance_history` (with `ivfflat` cosine index on `vector(768)`)
   - `active_grievances`, `simulated_dispatches`, `audit_logs`
   - `match_historical_grievances` SQL RPC function
3. Add `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` to `.env`.
4. Once the app starts, open **GIS & Audit** and click **Seed 800 Historical Records** (or call `POST /api/admin/seed-history`) to populate vectorized RAG precedents.

---

## 5. Run Locally (Development & Production)

### Development Mode (Express API + Vite Middleware on Port 3000)

```bash
npm run dev
```

Open **[http://localhost:3000](http://localhost:3000)** in your browser.

### Type Check & Production Build

```bash
# TypeScript static verification (tsc --noEmit)
npm run lint

# Build client bundle + Workbox PWA service worker into dist/
npm run build

# Start production Express server on port 3000 (or process.env.PORT)
npm start
```

### Verify Server Health

```bash
curl http://localhost:3000/api/health
```

Expected response includes `"ok": true` along with live status flags for Gemini, Supabase, and Langfuse.

---

## 6. Installing Surajya AI as a Cross-Device PWA

Surajya AI uses `vite-plugin-pwa` (`registerType: 'autoUpdate'`) and `/public/manifest.json` so any device can install it without an app store:

- **Android (Chrome / Edge / Brave):** Open [https://surajyaai.onrender.com/](https://surajyaai.onrender.com/) → tap the **Install App** banner or browser menu (**⋮ → Install app**).
- **iOS / iPadOS (Safari):** Open the live URL → tap the **Share** icon → select **Add to Home Screen**.
- **Desktop (Windows / macOS / Linux / ChromeOS):** Open in Chrome or Edge → click the **Install icon** in the right side of the address bar.

---

## 7. Cloud Deployment (Render / Node Hosting)

When deploying to Render or another Node.js host:

| Setting | Value |
| :--- | :--- |
| **Runtime** | Node `22.18.0+` |
| **Build Command** | `npm install && npm run build` |
| **Start Command** | `npm start` *(executes `NODE_ENV=production node server.ts`)* |
| **Port** | Automatically binds `process.env.PORT \|\| 3000` |
| **Environment Vars** | `GEMINI_API_KEY`, `APP_URL=https://surajyaai.onrender.com`, plus optional `SUPABASE_*` & `LANGFUSE_*` |

---

## 8. Troubleshooting

- **`GEMINI_API_KEY is missing`:** Ensure `.env` exists in the workspace root (not inside `src/`) and has no placeholder value (`MY_GEMINI_API_KEY`).
- **Supabase `anon_publishable` warning:** Server-side persistence requires `SUPABASE_SERVICE_ROLE_KEY` (a `service_role` or `sb_secret_...` key), not the public anon key.
- **Port 3000 already in use:** Stop any conflicting dev process or set `PORT=3000` cleanly before launching.
