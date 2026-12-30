# Surajya AI — Environment Configuration Reference

All sensitive credentials in Surajya AI are **server-side only** (loaded via `dotenv` inside `server.ts` and `server/clients.ts`). Never expose `GEMINI_API_KEY`, `SUPABASE_SERVICE_ROLE_KEY`, or `LANGFUSE_SECRET_KEY` in browser code or commit `.env` to Git.

---

## 1. Environment Variables Reference

| Variable | Required? | Default | Purpose & Where Used |
| :--- | :--- | :--- | :--- |
| `GEMINI_API_KEY` | **Required** for AI | — | Google Gemini API key used by `@google/genai` (`gemini-3.5-flash-lite` for intake parsing, chat, officer advisor, vision comparison, dispute evaluation; `gemini-embedding-001` / `gemini-embedding-2` for 768-dim vectors). |
| `APP_URL` | Recommended | `http://localhost:3000` | Canonical application origin used for metadata and webhook references (e.g., `https://surajyaai.onrender.com` in production). |
| `PORT` | Optional | `3000` | HTTP port bound by the Express server (`server.ts`). |
| `NODE_ENV` | Optional | `development` | Set to `production` by `npm start` to serve compiled static assets & PWA service worker from `dist/` and tag Langfuse spans. |
| `SUPABASE_URL` | Optional *(Cloud DB)* | — | Project URL (normalized automatically by `normalizeSupabaseUrl()`, e.g., `https://<project-ref>.supabase.co`). |
| `SUPABASE_SERVICE_ROLE_KEY` | Optional *(Cloud DB)* | — | Server-side Supabase `service_role` or `sb_secret_...` key for reading/writing tickets, audit logs, 800-row RAG embeddings, and Policy Lab versions. |
| `LANGFUSE_PUBLIC_KEY` | Optional *(Telemetry)* | — | Langfuse project public key for LLM trace & span export. |
| `LANGFUSE_SECRET_KEY` | Optional *(Telemetry)* | — | Langfuse project secret key used by `LangfuseClient` and `LangfuseSpanProcessor`. |
| `LANGFUSE_BASE_URL` | Optional | `https://cloud.langfuse.com` | Langfuse host URL (EU/US cloud or self-hosted instance). |
| `DISABLE_HMR` | Optional | — | When `'true'`, disables Vite file watching inside managed preview containers (`vite.config.ts`). |

---

## 2. Graceful Local Fallback Behavior

Surajya AI is engineered to boot and remain demonstrable even before optional external integrations are attached:

1. **Without `SUPABASE_URL` / `SUPABASE_SERVICE_ROLE_KEY`:**
   - The backend boots using rich preloaded Nanded District tickets, duplicate clusters, audit logs, and policy snapshots in memory (`.data/policy-snapshots.json` & `.data/policy-case-state.json`).
   - All 5 workspaces, Policy Update Lab CSV uploads, and Extensions 01–07 continue working locally.
2. **Without `LANGFUSE_PUBLIC_KEY` / `LANGFUSE_SECRET_KEY`:**
   - Real-time **Server-Sent Events (`/api/trace/stream`)** and the in-app **AI Trace Drawer** still emit live telemetry stages (`INTAKE_TRIAGE`, `POLICY_GATEKEEPER`, `VECTOR_RAG`, `CLUSTER_DETECT`, `SLA_WATCHDOG`, `WEBHOOK_DISPATCH`, `VISION_VERIFY`) without blocking requests.
3. **Without `GEMINI_API_KEY`:**
   - `/api/health` reports Gemini as unconfigured; UI navigation, local policy validation, security regex scanning (`/api/security/scan`), and workflow loop tracing (`/api/security/workflow-trace`) remain testable while live Gemini calls prompt for a valid key.

---

## 3. Sample `.env` Templates

### Minimal Local Development `.env`
```env
GEMINI_API_KEY="AIzaSyYourRealKeyHere"
APP_URL="http://localhost:3000"
PORT=3000
```

### Full Production `.env` (Render + Supabase `pgvector` + Langfuse)
```env
NODE_ENV=production
PORT=3000
APP_URL="https://surajyaai.onrender.com"
GEMINI_API_KEY="AIzaSyYourRealKeyHere"

SUPABASE_URL="https://yourprojectref.supabase.co"
SUPABASE_SERVICE_ROLE_KEY="eyJ..."

LANGFUSE_PUBLIC_KEY="pk-lf-..."
LANGFUSE_SECRET_KEY="sk-lf-..."
LANGFUSE_BASE_URL="https://cloud.langfuse.com"
```

---

## 4. Security Checklist

- Confirm `.env` is ignored by `.gitignore` before pushing commits.
- Verify `getSupabaseKeyRole()` returns `service_role` in `/api/health` — never paste an `anon` key into `SUPABASE_SERVICE_ROLE_KEY`.
- Validate CORS / origin behavior behind reverse proxies (`trust proxy` and HTTPS on Render ensure microphone, camera, geolocation, and PWA service worker registration work properly in all browsers).
