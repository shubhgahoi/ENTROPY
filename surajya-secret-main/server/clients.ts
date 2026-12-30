import { GoogleGenAI } from '@google/genai';
import { LangfuseClient } from '@langfuse/client';
import { LangfuseSpanProcessor } from '@langfuse/otel';
import { NodeSDK } from '@opentelemetry/sdk-node';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';

let geminiSingleton: GoogleGenAI | null = null;
let supabaseSingleton: SupabaseClient | null = null;
let langfuseClientSingleton: LangfuseClient | null = null;
let langfuseSpanProcessorSingleton: LangfuseSpanProcessor | null = null;
let otelSdkSingleton: NodeSDK | null = null;

export function isGeminiConfigured(): boolean {
  const key = process.env.GEMINI_API_KEY;
  return Boolean(key && key.trim() && key !== 'MY_GEMINI_API_KEY');
}

export function normalizeSupabaseUrl(rawUrl: string): string {
  const trimmed = rawUrl.trim().replace(/^["']|["']$/g, '');
  try {
    const parsed = new URL(trimmed);
    const dashMatch = parsed.pathname.match(/^\/dashboard\/project\/([a-z0-9]+)/i);
    if (parsed.hostname === 'supabase.com' && dashMatch) {
      return `https://${dashMatch[1]}.supabase.co`;
    }
    if (
      (parsed.hostname.endsWith('.supabase.co') || parsed.hostname.endsWith('.supabase.in')) &&
      parsed.pathname !== '/'
    ) {
      return parsed.origin;
    }
    const cleanPath = parsed.pathname.replace(/\/rest\/v1\/?$/i, '').replace(/\/+$/, '');
    return `${parsed.origin}${cleanPath}`;
  } catch {
    return trimmed.replace(/\/+$/, '');
  }
}

export function isSupabaseConfigured(): boolean {
  const raw = process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!raw || !key || !key.trim()) return false;
  const normalized = normalizeSupabaseUrl(raw);
  return normalized.startsWith('http');
}

export function isLangfuseConfigured(): boolean {
  const pub = process.env.LANGFUSE_PUBLIC_KEY;
  const sec = process.env.LANGFUSE_SECRET_KEY;
  return Boolean(pub && pub.trim() && sec && sec.trim());
}

export function getLangfuseBaseUrl(): string {
  return (process.env.LANGFUSE_BASE_URL || 'https://cloud.langfuse.com').trim().replace(/\/+$/, '');
}

export function initLangfuseOtel(): void {
  if (!isLangfuseConfigured() || otelSdkSingleton) return;
  langfuseSpanProcessorSingleton = new LangfuseSpanProcessor({
    publicKey: process.env.LANGFUSE_PUBLIC_KEY!.trim(),
    secretKey: process.env.LANGFUSE_SECRET_KEY!.trim(),
    baseUrl: getLangfuseBaseUrl(),
    exportMode: 'immediate',
    environment: process.env.NODE_ENV || 'development',
  });
  otelSdkSingleton = new NodeSDK({
    spanProcessors: [langfuseSpanProcessorSingleton],
  });
  otelSdkSingleton.start();
}

export function getGeminiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') {
    throw new Error(
      'GEMINI_API_KEY is missing. Please configure GEMINI_API_KEY in Settings > Secrets.'
    );
  }
  if (!geminiSingleton) {
    geminiSingleton = new GoogleGenAI({
      apiKey,
      httpOptions: {
        headers: {
          'User-Agent': 'aistudio-build',
        },
      },
    });
  }
  return geminiSingleton;
}

export function getSupabaseAdmin(): SupabaseClient {
  const rawUrl = process.env.SUPABASE_URL;
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!rawUrl || !serviceRoleKey) {
    throw new Error(
      'SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY must be configured in Settings > Secrets.'
    );
  }
  const url = normalizeSupabaseUrl(rawUrl);
  if (!supabaseSingleton) {
    supabaseSingleton = createClient(url, serviceRoleKey.trim(), {
      auth: {
        persistSession: false,
        autoRefreshToken: false,
      },
    });
  }
  return supabaseSingleton;
}

let schemaCache: Record<string, { columns: string[]; required: string[] }> | null = null;

export function getSupabaseKeyRole(): string {
  const key = (process.env.SUPABASE_SERVICE_ROLE_KEY || '').trim();
  if (!key) return 'missing';
  if (key.startsWith('sb_secret_')) return 'service_role';
  if (key.startsWith('sb_publishable_')) return 'anon_publishable';
  const parts = key.split('.');
  if (parts.length === 3) {
    try {
      const payload = JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8')) as {
        role?: string;
      };
      return payload.role || 'unknown';
    } catch {
      return 'unknown';
    }
  }
  return 'unknown';
}

export async function getSupabaseSchemaDefinitions(
  forceRefresh = false
): Promise<Record<string, { columns: string[]; required: string[] }>> {
  if (schemaCache && !forceRefresh) return schemaCache;
  const rawUrl = process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!rawUrl || !key) return {};
  const url = normalizeSupabaseUrl(rawUrl);
  try {
    const res = await fetch(`${url}/rest/v1/`, {
      headers: {
        apikey: key.trim(),
        Authorization: `Bearer ${key.trim()}`,
        Accept: 'application/openapi+json',
      },
    });
    if (!res.ok) return {};
    const spec = (await res.json()) as {
      definitions?: Record<
        string,
        { properties?: Record<string, unknown>; required?: string[] }
      >;
    };
    const defs: Record<string, { columns: string[]; required: string[] }> = {};
    for (const [tableName, def] of Object.entries(spec.definitions ?? {})) {
      defs[tableName] = {
        columns: Object.keys(def.properties ?? {}),
        required: def.required ?? [],
      };
    }
    schemaCache = defs;
    return defs;
  } catch {
    return {};
  }
}

export function getSupabaseAdminOptional(): SupabaseClient | null {
  if (!isSupabaseConfigured()) return null;
  return getSupabaseAdmin();
}

export function getLangfuseClient(): LangfuseClient | null {
  if (!isLangfuseConfigured()) return null;
  initLangfuseOtel();
  if (!langfuseClientSingleton) {
    langfuseClientSingleton = new LangfuseClient({
      publicKey: process.env.LANGFUSE_PUBLIC_KEY!.trim(),
      secretKey: process.env.LANGFUSE_SECRET_KEY!.trim(),
      baseUrl: getLangfuseBaseUrl(),
    });
  }
  return langfuseClientSingleton;
}

export async function flushLangfuse(): Promise<void> {
  try {
    await Promise.race([
      Promise.all([
        langfuseSpanProcessorSingleton?.forceFlush().catch(() => {}),
        langfuseClientSingleton?.flush().catch(() => {}),
      ]),
      new Promise((resolve) => setTimeout(resolve, 2500)),
    ]);
  } catch {
    // Non-fatal: never block civic workflow responses on telemetry flush
  }
}

export async function shutdownLangfuse(): Promise<void> {
  try {
    await langfuseClientSingleton?.shutdown();
    await otelSdkSingleton?.shutdown();
  } catch {
    // Ignore shutdown errors
  }
}

export async function buildLangfuseTraceUrl(
  traceId: string,
  providedUrl?: string | null
): Promise<string> {
  if (providedUrl && providedUrl.startsWith('http')) return providedUrl;
  const client = getLangfuseClient();
  if (client) {
    try {
      const url = await Promise.race([
        client.getTraceUrl(traceId),
        new Promise<string>((_, reject) =>
          setTimeout(() => reject(new Error('getTraceUrl timeout')), 1500)
        ),
      ]);
      if (url && url.startsWith('http')) return url;
    } catch {
      // Fallback to direct /trace/:traceId link
    }
  }
  return `${getLangfuseBaseUrl()}/trace/${traceId}`;
}

export function parseEmbedding(raw: unknown): number[] | null {
  if (Array.isArray(raw)) {
    const nums = raw.map(Number);
    return nums.every((n) => Number.isFinite(n)) ? nums : null;
  }
  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    if (!trimmed.startsWith('[')) return null;
    try {
      const parsed = JSON.parse(trimmed);
      if (Array.isArray(parsed)) {
        const nums = parsed.map(Number);
        return nums.every((n) => Number.isFinite(n)) ? nums : null;
      }
    } catch {
      return null;
    }
  }
  return null;
}

export function cosineSimilarity(a: number[], b: number[]): number {
  if (a.length === 0 || a.length !== b.length) return 0;
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (let i = 0; i < a.length; i++) {
    const va = a[i];
    const vb = b[i];
    dot += va * vb;
    normA += va * va;
    normB += vb * vb;
  }
  const denom = Math.sqrt(normA) * Math.sqrt(normB);
  return denom === 0 ? 0 : dot / denom;
}
