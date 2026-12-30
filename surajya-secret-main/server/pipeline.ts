import { Type } from '@google/genai';
import {
  startObservation,
  type LangfuseAgent,
  type LangfuseSpan,
} from '@langfuse/tracing';
import { parse as parseCsv } from 'csv-parse/sync';
import fs from 'fs';
import path from 'path';
import {
  buildLangfuseTraceUrl,
  cosineSimilarity,
  flushLangfuse,
  getGeminiClient,
  getLangfuseClient,
  getSupabaseAdmin,
  getSupabaseAdminOptional,
  getSupabaseKeyRole,
  getSupabaseSchemaDefinitions,
  isGeminiConfigured,
  isLangfuseConfigured,
  parseEmbedding,
} from './clients.ts';
import { generateBatchEmbeddings } from './geminiAgent.ts';
import { TALUKA_METADATA } from './nandedData.ts';
import {
  addCalendarDaysIso,
  ensureBootstrappedFromSupabase,
  getActiveCategoryMasterRows,
  hasBlockedPolicyCasesHeaders,
  isBlockedPolicyCasesFilename,
  resolveEffectivePolicy,
  roleForEscalationLevel,
  upsertCaseRuntimeState,
} from './policyStore.ts';
import {
  type BeforePhotoVisionResult,
  type CategoryMasterRow,
  DEFAULT_LOCATION_NAME,
  type HistoricalPrecedent,
  type IntakeParseDraft,
  NANDED_TALUKAS,
  type RoutingMode,
  type SlaRiskLevel,
  type TalukaName,
  type TicketPriority,
} from '../src/types.ts';
import { isValidLatLng } from '../src/utils/location.ts';
import { scanForPromptInjection } from '../src/utils/injectionGuard.ts';
import {
  computeEffectiveSlaRisk,
  parsePolicyBoolean,
} from '../src/utils/humanReviewGuard.ts';

const INTAKE_MODEL = 'gemini-3.5-flash-lite';
const PRIMARY_EMBEDDING_MODEL = 'gemini-embedding-001';
const FALLBACK_EMBEDDING_MODEL = 'gemini-embedding-2';
let activeEmbeddingModel = PRIMARY_EMBEDDING_MODEL;

export interface TraceEmitPayload {
  stage:
    | 'INTAKE_TRIAGE'
    | 'POLICY_GATEKEEPER'
    | 'VECTOR_RAG'
    | 'CLUSTER_DETECT'
    | 'SLA_WATCHDOG'
    | 'WEBHOOK_DISPATCH'
    | 'DISPUTE_REVIEW'
    | 'VISION_VERIFY';
  title: string;
  endpoint?: string;
  langfuseUrl?: string;
  status: 'completed' | 'warning' | 'dispatched';
  durationMs: number;
  payload: Record<string, unknown>;
}

export type TraceEmitter = (event: TraceEmitPayload) => void;

function normalizeCategoryRow(row: Record<string, unknown>): CategoryMasterRow {
  const id = String(row.id ?? row.category_id ?? '');
  const categoryName =
    row.category_name ??
    row.name ??
    (row.category && row.subcategory
      ? `${String(row.category)} — ${String(row.subcategory)}`
      : row.category ?? row.subcategory ?? id);
  return {
    id,
    category_name: String(categoryName),
    department: String(
      row.department ??
        row.responsible_department ??
        row.responsible_department_id ??
        'Water Supply & Sanitation'
    ),
    sla_days: Math.max(1, Number(row.sla_days ?? 2)),
    sensitive: parsePolicyBoolean(row.sensitive) === true,
    identity_hiding: parsePolicyBoolean(row.identity_hiding) === true,
    auto_resolution_allowed:
      row.auto_resolution_allowed === undefined || row.auto_resolution_allowed === null
        ? true
        : parsePolicyBoolean(row.auto_resolution_allowed) ?? true,
    description: row.description
      ? String(row.description)
      : row.policy_note
      ? String(row.policy_note)
      : null,
  };
}

function filterPayloadToSchema(
  tableName: string,
  payload: Record<string, unknown>,
  schemaDefs: Record<string, { columns: string[]; required: string[] }>
): Record<string, unknown> {
  const cols = schemaDefs[tableName]?.columns;
  if (!cols || cols.length === 0) return payload;
  const colSet = new Set(cols);
  return Object.fromEntries(Object.entries(payload).filter(([k]) => colSet.has(k)));
}

function isModelNotFoundError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err);
  return msg.includes('404') || msg.includes('NOT_FOUND') || msg.includes('is not found');
}

async function callEmbedContent(contents: string | string[]) {
  const ai = getGeminiClient();
  const candidates =
    activeEmbeddingModel === PRIMARY_EMBEDDING_MODEL
      ? [PRIMARY_EMBEDDING_MODEL, FALLBACK_EMBEDDING_MODEL]
      : [activeEmbeddingModel, PRIMARY_EMBEDDING_MODEL];

  let lastErr: unknown;
  for (const model of candidates) {
    try {
      const res = await ai.models.embedContent({
        model,
        contents,
        config: {
          outputDimensionality: 768,
        },
      });
      activeEmbeddingModel = model;
      return res;
    } catch (err) {
      lastErr = err;
      if (!isModelNotFoundError(err)) {
        throw err;
      }
    }
  }
  throw lastErr;
}

export async function embedText768(text: string): Promise<number[]> {
  const res = await callEmbedContent(text);
  const values = res.embeddings?.[0]?.values;
  if (!values || values.length === 0) {
    throw new Error(`Failed to generate 768-dim embedding from ${activeEmbeddingModel}.`);
  }
  return values;
}

export async function embedBatch768(texts: string[]): Promise<number[][]> {
  return generateBatchEmbeddings(texts);
}

export async function fetchLiveCategories(): Promise<CategoryMasterRow[]> {
  await ensureBootstrappedFromSupabase();
  return getActiveCategoryMasterRows();
}

async function fetchCategoriesWithFallback(): Promise<CategoryMasterRow[]> {
  await ensureBootstrappedFromSupabase();
  return getActiveCategoryMasterRows();
}

// ============================================================================
// 1. Seed Endpoint Workflow: POST /api/admin/seed-history
// ============================================================================
export interface SeedProgressSnapshot {
  processedRows: number;
  totalRows: number;
  insertedRows: number;
  batchesProcessed: number;
}

function buildAdaptiveHistoryRow(params: {
  row: Record<string, string>;
  globalIndex: number;
  embedding: number[];
  allowedColumns: Set<string> | null;
  droppedColumns: Set<string>;
  preferredDescCol: string | null;
  preferredIdCol: string | null;
}): Record<string, unknown> {
  const { row, globalIndex, embedding, allowedColumns, droppedColumns } = params;

  const idValue =
    row.id ||
    row.grievance_id ||
    row.history_id ||
    row.ticket_id ||
    `HIST-${String(globalIndex + 1).padStart(4, '0')}`;
  const cleanDesc =
    row.clean_description ||
    row.description ||
    row.grievance_text ||
    row.complaint_text ||
    row.issue_description ||
    row.summary ||
    row.complaint ||
    row.text ||
    `Civic grievance record ${globalIndex + 1}`;
  const taluka =
    row.taluka || row.broad_location_taluka || row.district_taluka || 'Nanded';
  const locality =
    row.locality ||
    row.broad_location_locality ||
    row.ward_or_village ||
    row.ward ||
    row.village ||
    'Central Ward';
  const categoryId = row.category_id || row.category || null;
  const department = row.department || row.department_id || row.dept || null;
  const resolutionSummary =
    row.resolution_summary ||
    row.resolution_text ||
    row.resolution_notes ||
    row.resolution ||
    row.action_taken ||
    'Resolved by taluka squad.';
  const hoursVal = Number(
    row.resolution_hours ??
      row.resolution_time_hours ??
      (row.resolution_days
        ? Number(row.resolution_days) * 24
        : row.sla_days
        ? Number(row.sla_days) * 24
        : 24)
  );
  const safeHours = Number.isFinite(hoursVal) ? hoursVal : 24;
  const resolvedAt =
    row.resolved_at || row.resolution_date || row.closed_at || new Date().toISOString();

  const canUse = (col: string) =>
    !droppedColumns.has(col) && (allowedColumns === null || allowedColumns.has(col));

  const out: Record<string, unknown> = {};

  if (allowedColumns && allowedColumns.size > 0) {
    // Copy any exact CSV headers that match existing DB columns with safe type coercion
    for (const [key, val] of Object.entries(row)) {
      if (!canUse(key) || key === 'embedding') continue;
      if (val === '') {
        out[key] = null;
      } else if (val.toLowerCase() === 'true' || val.toLowerCase() === 'false') {
        out[key] = val.toLowerCase() === 'true';
      } else if (
        (key.includes('hours') ||
          key.includes('days') ||
          key === 'lat' ||
          key === 'lng') &&
        Number.isFinite(Number(val))
      ) {
        out[key] = Number(val);
      } else {
        out[key] = val;
      }
    }

    const idCol = ['id', 'grievance_id', 'history_id', 'record_id', 'ticket_id'].find(canUse);
    if (idCol && !out[idCol]) out[idCol] = idValue;

    const descCol = [
      'clean_description',
      'complaint_text',
      'description',
      'grievance_text',
      'issue_description',
      'summary',
      'complaint',
      'text',
    ].find(canUse);
    if (descCol && !out[descCol]) out[descCol] = cleanDesc;

    if (canUse('taluka') && !out.taluka) out.taluka = taluka;
    if (canUse('broad_location_taluka') && !out.broad_location_taluka) {
      out.broad_location_taluka = taluka;
    }

    const locCol = [
      'locality',
      'broad_location_locality',
      'ward_or_village',
      'ward',
      'village',
      'location',
    ].find(canUse);
    if (locCol && !out[locCol]) out[locCol] = locality;

    const catCol = ['category_id', 'category'].find(canUse);
    if (catCol && out[catCol] === undefined) out[catCol] = categoryId;

    const deptCol = ['department_id', 'department', 'dept'].find(canUse);
    if (deptCol && out[deptCol] === undefined) out[deptCol] = department;

    const resSumCol = [
      'resolution_summary',
      'resolution_text',
      'resolution_notes',
      'resolution',
      'action_taken',
    ].find(canUse);
    if (resSumCol && !out[resSumCol]) out[resSumCol] = resolutionSummary;

    const hoursCol = [
      'resolution_hours',
      'resolution_time_hours',
      'hours_to_resolve',
    ].find(canUse);
    if (hoursCol && out[hoursCol] === undefined) out[hoursCol] = safeHours;

    const resolvedAtCol = ['resolved_at', 'resolution_date', 'closed_at'].find(canUse);
    if (resolvedAtCol && !out[resolvedAtCol]) out[resolvedAtCol] = resolvedAt;

    if (canUse('submission_date') && !out.submission_date) {
      out.submission_date = row.submission_date || resolvedAt;
    }

    const embCol = ['embedding', 'vector', 'description_embedding'].find(canUse);
    if (embCol) out[embCol] = embedding;

    return out;
  }

  // Fallback when PostgREST OpenAPI definitions are unavailable: preserve CSV headers + remaps
  for (const [key, val] of Object.entries(row)) {
    if (droppedColumns.has(key) || key === 'embedding') continue;
    out[key] = val === '' ? null : val;
  }

  const idCol = params.preferredIdCol && !droppedColumns.has(params.preferredIdCol)
    ? params.preferredIdCol
    : !droppedColumns.has('id')
    ? 'id'
    : !droppedColumns.has('grievance_id')
    ? 'grievance_id'
    : null;
  if (idCol && !out[idCol]) out[idCol] = idValue;

  const descCol = params.preferredDescCol && !droppedColumns.has(params.preferredDescCol)
    ? params.preferredDescCol
    : [
        'clean_description',
        'description',
        'grievance_text',
        'complaint_text',
        'issue_description',
        'summary',
        'complaint',
        'text',
      ].find((c) => !droppedColumns.has(c));
  if (descCol && !out[descCol]) out[descCol] = cleanDesc;

  if (!droppedColumns.has('taluka') && !out.taluka) out.taluka = taluka;
  if (!droppedColumns.has('locality') && !out.locality) out.locality = locality;
  if (!droppedColumns.has('category_id') && out.category_id === undefined && row.category_id !== undefined) {
    out.category_id = categoryId;
  }
  if (!droppedColumns.has('department') && out.department === undefined && row.department !== undefined) {
    out.department = department;
  }
  if (!droppedColumns.has('resolution_summary') && !out.resolution_summary && row.resolution_summary !== undefined) {
    out.resolution_summary = resolutionSummary;
  }
  if (!droppedColumns.has('resolution_hours') && out.resolution_hours === undefined && (row.resolution_hours !== undefined || row.resolution_days !== undefined)) {
    out.resolution_hours = safeHours;
  }
  if (!droppedColumns.has('resolved_at') && !out.resolved_at && row.resolved_at !== undefined) {
    out.resolved_at = resolvedAt;
  }
  if (!droppedColumns.has('embedding')) {
    out.embedding = embedding;
  }

  return out;
}

export async function runSeedHistoryWorkflow(
  params: {
    csvBuffer?: Buffer | null;
    rows?: Record<string, string>[];
    fileName?: string | null;
  },
  emitTrace: TraceEmitter,
  onProgress?: (progress: SeedProgressSnapshot) => void
) {
  if (isBlockedPolicyCasesFilename(params.fileName)) {
    throw new Error(
      'Blocked: policy_cases.csv cannot be imported into historical RAG memory. Keep the original 800 mock_grievance_history rows intact.'
    );
  }

  const started = Date.now();
  const supabase = getSupabaseAdmin();

  let records: Record<string, string>[] = [];
  if (Array.isArray(params.rows) && params.rows.length > 0) {
    records = params.rows;
  } else {
    let rawCsv: string;
    const csvBuffer = params.csvBuffer;
    if (csvBuffer && csvBuffer.length > 0) {
      rawCsv = csvBuffer.toString('utf8').replace(/^\uFEFF/, '');
    } else {
      const defaultPath = path.resolve(process.cwd(), 'data', 'mock_grievance_history.csv');
      if (!fs.existsSync(defaultPath)) {
        throw new Error(
          'No rows or CSV uploaded and ./data/mock_grievance_history.csv was not found on disk.'
        );
      }
      rawCsv = fs.readFileSync(defaultPath, 'utf8').replace(/^\uFEFF/, '');
    }

    records = parseCsv(rawCsv, {
      bom: true,
      columns: true,
      skip_empty_lines: true,
      trim: true,
    }) as Record<string, string>[];
  }

  if (records.length === 0) {
    throw new Error('Seed payload contains zero rows.');
  }

  const csvHeaders = Object.keys(records[0] ?? {});
  if (hasBlockedPolicyCasesHeaders(csvHeaders)) {
    throw new Error(
      'Blocked: uploaded CSV matches policy_cases test-case schema and cannot be imported into mock_grievance_history.'
    );
  }

  // Probe Supabase permissions and discover mock_grievance_history columns before embedding
  const [{ data: probeData, error: probeError }, schemaDefs] = await Promise.all([
    supabase.from('mock_grievance_history').select('*').limit(1),
    getSupabaseSchemaDefinitions(true),
  ]);

  const keyRole = getSupabaseKeyRole();
  if (probeError && probeError.message.toLowerCase().includes('permission denied')) {
    if (keyRole === 'anon_publishable' || keyRole === 'anon') {
      throw new Error(
        `Supabase permission denied on mock_grievance_history: SUPABASE_SERVICE_ROLE_KEY is currently set to a publishable/anon key (${keyRole}). Update SUPABASE_SERVICE_ROLE_KEY in Secrets to your project's service_role / sb_secret_ key.`
      );
    }
    throw new Error(
      `Supabase permission denied for role '${keyRole}' on mock_grievance_history. Run in Supabase SQL Editor: GRANT USAGE ON SCHEMA public TO service_role; GRANT ALL ON ALL TABLES IN SCHEMA public TO service_role; GRANT ALL ON ALL SEQUENCES IN SCHEMA public TO service_role; GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA public TO service_role;`
    );
  }

  const schemaCols = schemaDefs.mock_grievance_history?.columns ?? [];
  const sampleCols =
    Array.isArray(probeData) && probeData.length > 0 && probeData[0]
      ? Object.keys(probeData[0] as Record<string, unknown>)
      : [];
  const discoveredCols = schemaCols.length > 0 ? schemaCols : sampleCols;
  const allowedColumns = discoveredCols.length > 0 ? new Set(discoveredCols) : null;
  const droppedColumns = new Set<string>();
  let preferredDescCol: string | null =
    [
      'clean_description',
      'description',
      'grievance_text',
      'complaint_text',
      'issue_description',
      'summary',
      'complaint',
      'text',
    ].find((c) => (allowedColumns ? allowedColumns.has(c) : csvHeaders.includes(c))) ?? null;

  let preferredIdCol: string | null =
    ['id', 'grievance_id', 'history_id', 'record_id', 'ticket_id'].find((c) =>
      allowedColumns ? allowedColumns.has(c) : csvHeaders.includes(c)
    ) ?? null;

  const EMBED_BATCH_SIZE = 80;
  const BATCH_DELAY_MS = 1500;
  const RATE_LIMIT_WAIT_MS = 35000;
  let totalProcessed = 0;
  let newlyEmbeddedCount = 0;
  let skippedExistingCount = 0;
  let batchesProcessed = 0;

  const isRateLimit429 = (err: unknown): boolean => {
    const msg = err instanceof Error ? err.message : String(err);
    const status = (err as { status?: number; code?: number } | null)?.status ??
      (err as { status?: number; code?: number } | null)?.code;
    return (
      status === 429 ||
      msg.includes('429') ||
      msg.includes('RESOURCE_EXHAUSTED') ||
      msg.toLowerCase().includes('rate limit') ||
      msg.toLowerCase().includes('quota')
    );
  };

  onProgress?.({
    processedRows: 0,
    totalRows: records.length,
    insertedRows: 0,
    batchesProcessed: 0,
  });

  for (let i = 0; i < records.length; i += EMBED_BATCH_SIZE) {
    const batch = records.slice(i, i + EMBED_BATCH_SIZE);
    const lookupIdCol =
      preferredIdCol ||
      (allowedColumns?.has('grievance_id')
        ? 'grievance_id'
        : allowedColumns?.has('id')
        ? 'id'
        : 'grievance_id');

    const batchWithIds = batch.map((row, idx) => ({
      row,
      globalIndex: i + idx,
      rowId:
        row.id ||
        row.grievance_id ||
        row.history_id ||
        row.ticket_id ||
        `HIST-${String(i + idx + 1).padStart(4, '0')}`,
    }));

    // Resumable check: skip grievance_ids in this batch that already have embedding IS NOT NULL
    const existingIdsSet = new Set<string>();
    const embCol =
      ['embedding', 'vector', 'description_embedding'].find((c) =>
        allowedColumns ? allowedColumns.has(c) : c === 'embedding'
      ) ?? 'embedding';

    const { data: existingRows } = await supabase
      .from('mock_grievance_history')
      .select(lookupIdCol)
      .in(
        lookupIdCol,
        batchWithIds.map((b) => b.rowId)
      )
      .not(embCol, 'is', null);

    for (const existing of (existingRows as Record<string, unknown>[] | null) ?? []) {
      const val = existing[lookupIdCol];
      if (val !== null && val !== undefined) {
        existingIdsSet.add(String(val));
      }
    }

    const pendingItems = batchWithIds.filter((item) => !existingIdsSet.has(item.rowId));
    skippedExistingCount += batchWithIds.length - pendingItems.length;

    if (pendingItems.length > 0) {
      const textsToEmbed = pendingItems.map(({ row, globalIndex }) => {
        const desc =
          row.clean_description ||
          row.description ||
          row.grievance_text ||
          row.complaint_text ||
          row.issue_description ||
          row.summary ||
          row.complaint ||
          row.text ||
          `Civic grievance record ${globalIndex + 1}`;
        const taluka = row.taluka || row.broad_location_taluka || 'Nanded';
        const dept = row.department || row.department_id || row.category_id || row.category || '';
        return `[${taluka}] [${dept}] ${desc}`;
      });

      let vectors: number[][] = [];
      let embedAttempt = 0;
      while (true) {
        embedAttempt += 1;
        try {
          vectors = await generateBatchEmbeddings(textsToEmbed);
          break;
        } catch (err) {
          if (isRateLimit429(err) && embedAttempt <= 5) {
            emitTrace({
              stage: 'VECTOR_RAG',
              title: `429 Rate Limit on Batch ${batchesProcessed + 1} — Waiting 35s to Retry`,
              endpoint: 'POST /api/admin/seed-history',
              status: 'warning',
              durationMs: RATE_LIMIT_WAIT_MS,
              payload: {
                batchNumber: batchesProcessed + 1,
                attempt: embedAttempt,
                waitMs: RATE_LIMIT_WAIT_MS,
              },
            });
            await new Promise((resolve) => setTimeout(resolve, RATE_LIMIT_WAIT_MS));
            continue;
          }
          throw err;
        }
      }

      let batchDone = false;
      let attempts = 0;
      let usePlainInsert = false;

      while (!batchDone && attempts < 8) {
        attempts += 1;
        const upsertSlice = pendingItems.map(({ row, globalIndex }, idx) =>
          buildAdaptiveHistoryRow({
            row,
            globalIndex,
            embedding: vectors[idx],
            allowedColumns,
            droppedColumns,
            preferredDescCol,
            preferredIdCol,
          })
        );

        const conflictCol =
          preferredIdCol && !droppedColumns.has(preferredIdCol)
            ? preferredIdCol
            : ['id', 'grievance_id', 'history_id', 'record_id', 'ticket_id'].find(
                (c) => !droppedColumns.has(c) && upsertSlice[0]?.[c] !== undefined
              );

        const query =
          !usePlainInsert && conflictCol
            ? supabase
                .from('mock_grievance_history')
                .upsert(upsertSlice, { onConflict: conflictCol })
            : supabase.from('mock_grievance_history').insert(upsertSlice);

        const { error } = await query;
        if (!error) {
          batchDone = true;
          break;
        }

        const missingColMatch = error.message.match(
          /Could not find the '([^']+)' column of 'mock_grievance_history'/i
        );
        if (missingColMatch) {
          const missingCol = missingColMatch[1];
          droppedColumns.add(missingCol);
          if (preferredDescCol === missingCol) preferredDescCol = null;
          if (preferredIdCol === missingCol) preferredIdCol = null;
          continue;
        }

        if (
          !usePlainInsert &&
          (error.message.includes('ON CONFLICT') || error.message.includes('constraint'))
        ) {
          usePlainInsert = true;
          continue;
        }

        if (
          error.message.toLowerCase().includes('permission denied') &&
          (keyRole === 'anon_publishable' || keyRole === 'anon')
        ) {
          throw new Error(
            `Supabase permission denied on mock_grievance_history: SUPABASE_SERVICE_ROLE_KEY is currently a publishable/anon key (${keyRole}). Replace it with your service_role / sb_secret_ key.`
          );
        }

        throw new Error(
          `Supabase upsert error on batch ${batchesProcessed + 1}: ${error.message}`
        );
      }

      if (!batchDone) {
        throw new Error(
          `Supabase upsert failed on batch ${batchesProcessed + 1} after schema adaptation.`
        );
      }

      newlyEmbeddedCount += pendingItems.length;
    }

    batchesProcessed += 1;
    totalProcessed += batch.length;

    onProgress?.({
      processedRows: Math.min(i + batch.length, records.length),
      totalRows: records.length,
      insertedRows: totalProcessed,
      batchesProcessed,
    });

    if (pendingItems.length > 0 && i + EMBED_BATCH_SIZE < records.length) {
      await new Promise((resolve) => setTimeout(resolve, BATCH_DELAY_MS));
    }
  }

  const durationMs = Date.now() - started;

  await supabase.from('audit_logs').insert(
    filterPayloadToSchema(
      'audit_logs',
      {
        actor: 'AI_SYSTEM',
        model: activeEmbeddingModel,
        action: 'HISTORICAL_VECTOR_SEEDED',
        reasoning: `Generated 768-dim batch embeddings via ${activeEmbeddingModel} (${newlyEmbeddedCount} newly upserted, ${skippedExistingCount} already embedded and skipped) across ${batchesProcessed} batches.`,
        policy_rule_applied: 'ADMIN_SEED_PIPELINE',
        latency_ms: durationMs,
      },
      schemaDefs
    )
  );

  emitTrace({
    stage: 'VECTOR_RAG',
    title: `Seeded ${newlyEmbeddedCount} New + ${skippedExistingCount} Existing Grievances (768-dim)`,
    endpoint: 'POST /api/admin/seed-history',
    status: 'completed',
    durationMs,
    payload: {
      totalRows: records.length,
      inserted: totalProcessed,
      newlyEmbedded: newlyEmbeddedCount,
      skippedExisting: skippedExistingCount,
      batchesProcessed,
      embeddingModel: activeEmbeddingModel,
      dimensions: 768,
    },
  });

  return {
    totalRows: records.length,
    inserted: totalProcessed,
    insertedCount: totalProcessed,
    newlyEmbedded: newlyEmbeddedCount,
    skippedExisting: skippedExistingCount,
    batchesProcessed,
    model: activeEmbeddingModel,
    dimensions: 768,
    durationMs,
  };
}

// ============================================================================
// 2. Multilingual Voice & Text Intake: POST /api/intake/parse
// ============================================================================
export async function runMultilingualIntakeParse(params: {
  text?: string;
  language?: string;
  audioBuffer?: Buffer;
  audioMimeType?: string;
  imageDataUrl?: string | null;
  emitTrace: TraceEmitter;
}): Promise<{
  draft: IntakeParseDraft;
  categories: CategoryMasterRow[];
  langfuseTraceUrl: string | null;
  durationMs: number;
}> {
  const started = Date.now();
  const ai = getGeminiClient();
  const langfuseEnabled = isLangfuseConfigured() && Boolean(getLangfuseClient());

  const imageParsed = params.imageDataUrl ? parseDataUrl(params.imageDataUrl) : null;
  if (params.imageDataUrl && !imageParsed) {
    throw new Error('Before Issue Photo must be PNG, JPEG, or WebP.');
  }

  const categories = await fetchCategoriesWithFallback();

  const rootObs = langfuseEnabled
    ? startObservation(
        'surajya-intake-parse',
        {
          input: {
            hasAudio: Boolean(params.audioBuffer),
            hasImage: Boolean(imageParsed),
            audioMimeType: params.audioMimeType ?? null,
            textPreview: params.text?.slice(0, 200) ?? null,
            preferredLanguage: params.language ?? 'Auto',
          },
          metadata: { model: INTAKE_MODEL, pipeline: 'multilingual-intake' },
        },
        { asType: 'chain' }
      ).setTraceAsPublic()
    : null;

  const genObs = rootObs?.startObservation(
    'gemini-intake-parse',
    {
      model: INTAKE_MODEL,
      input: {
        language: params.language || 'Auto-detect',
        hasAudio: Boolean(params.audioBuffer),
        hasImage: Boolean(imageParsed),
        text: params.text?.slice(0, 500) ?? null,
      },
    },
    { asType: 'generation' }
  );

  const categoryCatalog = categories
    .map(
      (c) =>
        `- ID: "${c.id}" | Name: "${c.category_name}" | Dept: "${c.department}" | SLA: ${c.sla_days}d | Sensitive: ${c.sensitive} | IdentityHiding: ${c.identity_hiding}`
    )
    .join('\n');

  const systemInstruction = `You are Surajya AI, the multilingual civic intake & computer-vision parser for Nanded District (Maharashtra, India).
Input may contain Marathi, Hindi, or English text, voice audio, and/or a Before-Issue site photograph.
1. If audio is provided, transcribe it accurately and normalize the core grievance into clear English as clean_description while preserving exact street/ward/village names.
2. If a site photograph is attached, visually inspect it using Computer Vision to describe the civic defect (potholes, broken pipeline, garbage pile, overflowing drain, exposed electrical wiring, broken streetlight, etc.), combine visual evidence into clean_description, and write a concise 1-sentence before_vision_summary (or "" if no image was provided).
3. Match suggested_category_id STRICTLY to one of the live IDs in grievance_category_master below:
${categoryCatalog}
4. Match taluka STRICTLY to one of the ${NANDED_TALUKAS.length} Nanded District locations: ${NANDED_TALUKAS.join(', ')}. Default strictly to "${DEFAULT_LOCATION_NAME}" if no location text/audio is supplied.
5. Extract locality (ward, colony, village, or landmark), urgency (Critical, High, Medium, or Low), sentiment (Distressed, Urgent, Frustrated, Neutral, or Informative), and confidence (0.0 to 1.0).
6. If taluka, locality, or core issue details are unclear, provide a polite missing_info_prompt in the citizen's preferred/detected language; otherwise return "" for missing_info_prompt.`;

  const parts: Array<
    { text: string } | { inlineData: { mimeType: string; data: string } }
  > = [];

  if (params.audioBuffer && params.audioBuffer.length > 0) {
    parts.push({
      inlineData: {
        mimeType: params.audioMimeType || 'audio/webm',
        data: params.audioBuffer.toString('base64'),
      },
    });
  }

  if (imageParsed) {
    parts.push({
      inlineData: imageParsed,
    });
  }

  const promptDescriptor = params.text?.trim()
    ? `Citizen input: ${params.text.trim()}${imageParsed ? ' [Site photo also attached — incorporate Computer Vision findings.]' : ''}`
    : params.audioBuffer && params.audioBuffer.length > 0
    ? `Transcribe and parse the attached citizen grievance audio${imageParsed ? ' along with the attached site photo' : ''}.`
    : 'Analyze the attached Before-Issue site photograph using Computer Vision, identify the civic infrastructure issue, hazard level, and matched category.';

  parts.push({
    text: `Preferred citizen language: ${params.language || 'Auto-detect (English/Hindi/Marathi)'}. ${promptDescriptor}`,
  });

  let response;
  try {
    response = await ai.models.generateContent({
      model: INTAKE_MODEL,
      contents: { parts },
      config: {
        systemInstruction,
        responseMimeType: 'application/json',
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            transcript: { type: Type.STRING },
            detected_language: { type: Type.STRING },
            clean_description: { type: Type.STRING },
            before_vision_summary: { type: Type.STRING },
            suggested_category_id: { type: Type.STRING },
            taluka: { type: Type.STRING },
            locality: { type: Type.STRING },
            urgency: { type: Type.STRING },
            sentiment: { type: Type.STRING },
            confidence: { type: Type.NUMBER },
            missing_info_prompt: { type: Type.STRING },
          },
          required: [
            'transcript',
            'detected_language',
            'clean_description',
            'suggested_category_id',
            'taluka',
            'locality',
            'urgency',
            'sentiment',
            'confidence',
            'missing_info_prompt',
          ],
        },
      },
    });
  } catch (err) {
    const errMsg = err instanceof Error ? err.message : String(err);
    genObs?.update({ level: 'ERROR', statusMessage: errMsg, output: { error: errMsg } }).end();
    rootObs?.update({ level: 'ERROR', statusMessage: errMsg, output: { error: errMsg } }).end();
    await flushLangfuse();
    throw err;
  }

  const parsed = JSON.parse((response.text ?? '{}').trim());

  const matchedCategory =
    categories.find((c) => c.id === parsed.suggested_category_id) ?? categories[0];
  const safeTaluka: TalukaName = NANDED_TALUKAS.includes(parsed.taluka)
    ? parsed.taluka
    : DEFAULT_LOCATION_NAME;
  const safeUrgency: TicketPriority = ['Critical', 'High', 'Medium', 'Low'].includes(
    parsed.urgency
  )
    ? parsed.urgency
    : 'Medium';
  const confidence = Math.min(0.99, Math.max(0.1, Number(parsed.confidence) || 0.86));

  const draft: IntakeParseDraft = {
    transcript: parsed.transcript || params.text || '',
    detected_language: parsed.detected_language || params.language || 'English',
    clean_description: parsed.clean_description || params.text || 'Civic grievance report',
    before_vision_summary:
      typeof parsed.before_vision_summary === 'string' && parsed.before_vision_summary.trim()
        ? parsed.before_vision_summary.trim()
        : undefined,
    suggested_category_id: matchedCategory.id,
    suggested_category_name: matchedCategory.category_name,
    department: matchedCategory.department,
    sla_days: matchedCategory.sla_days,
    sensitive: matchedCategory.sensitive,
    identity_hiding: matchedCategory.identity_hiding,
    auto_resolution_allowed: matchedCategory.auto_resolution_allowed,
    taluka: safeTaluka,
    locality: parsed.locality || 'Pending locality confirmation',
    urgency: safeUrgency,
    sentiment: parsed.sentiment || 'Neutral',
    confidence,
    missing_info_prompt: parsed.missing_info_prompt || '',
  };

  let langfuseTraceUrl: string | null = null;
  if (rootObs) {
    const usage = response.usageMetadata;
    genObs?.update({
      output: draft,
      ...(usage
        ? {
            usageDetails: {
              input: usage.promptTokenCount ?? 0,
              output: usage.candidatesTokenCount ?? 0,
              total: usage.totalTokenCount ?? 0,
            },
          }
        : {}),
    });
    genObs?.end();
    rootObs.update({ output: draft });
    rootObs.end();
    langfuseTraceUrl = await buildLangfuseTraceUrl(rootObs.traceId);
    await flushLangfuse();
  }

  const durationMs = Date.now() - started;
  params.emitTrace({
    stage: 'INTAKE_TRIAGE',
    title: `Multilingual Intake Parsed (${draft.detected_language} -> ${draft.taluka})`,
    endpoint: `POST /api/intake/parse · ${INTAKE_MODEL}`,
    langfuseUrl: langfuseTraceUrl ?? undefined,
    status: 'completed',
    durationMs,
    payload: {
      model: INTAKE_MODEL,
      detected_language: draft.detected_language,
      suggested_category_id: draft.suggested_category_id,
      taluka: draft.taluka,
      confidence: draft.confidence,
      missing_info_prompt: draft.missing_info_prompt || null,
    },
  });

  return {
    draft,
    categories,
    langfuseTraceUrl,
    durationMs,
  };
}

// Idempotency store for grievance submissions & work orders so retries/re-imports never duplicate
type AutonomousPipelineResult = Awaited<ReturnType<typeof runAutonomousGrievancePipelineInternal>>;
const idempotentSubmissionCache = new Map<string, AutonomousPipelineResult>();
const dispatchedWorkOrderSet = new Set<string>();

function buildDeterministicVector768(text: string): number[] {
  const vec = new Array<number>(768).fill(0);
  const tokens = text.toLowerCase().split(/\W+/).filter(Boolean);
  for (const tok of tokens) {
    let hash = 2166136261;
    for (let i = 0; i < tok.length; i += 1) {
      hash ^= tok.charCodeAt(i);
      hash = Math.imul(hash, 16777619);
    }
    const idx = Math.abs(hash) % 768;
    vec[idx] += 1;
  }
  const norm = Math.sqrt(vec.reduce((sum, v) => sum + v * v, 0)) || 1;
  return vec.map((v) => v / norm);
}

export async function runAutonomousGrievancePipeline(params: {
  clean_description: string;
  category_id: string;
  taluka: TalukaName;
  locality: string;
  lat?: number;
  lng?: number;
  urgency: TicketPriority;
  sentiment: string;
  confidence: number;
  citizen_name?: string;
  citizen_contact?: string;
  before_photo_url?: string | null;
  answers_json?: unknown;
  created_at?: string;
  idempotency_key?: string;
  port: number;
  emitTrace: TraceEmitter;
}): Promise<AutonomousPipelineResult & { idempotentReplay?: boolean }> {
  await ensureBootstrappedFromSupabase();

  const idempotencyKey = params.idempotency_key?.trim() || '';
  if (idempotencyKey && idempotentSubmissionCache.has(idempotencyKey)) {
    const cached = idempotentSubmissionCache.get(idempotencyKey)!;
    return {
      ...cached,
      idempotentReplay: true,
    };
  }

  const result = await runAutonomousGrievancePipelineInternal(params);
  if (idempotencyKey) {
    idempotentSubmissionCache.set(idempotencyKey, result);
  }
  return result;
}

async function runAutonomousGrievancePipelineInternal(params: {
  clean_description: string;
  category_id: string;
  taluka: TalukaName;
  locality: string;
  lat?: number;
  lng?: number;
  urgency: TicketPriority;
  sentiment: string;
  confidence: number;
  citizen_name?: string;
  citizen_contact?: string;
  before_photo_url?: string | null;
  answers_json?: unknown;
  created_at?: string;
  idempotency_key?: string;
  port: number;
  emitTrace: TraceEmitter;
}) {
  const pipelineStarted = Date.now();
  const supabase = getSupabaseAdminOptional();
  const langfuseEnabled = isLangfuseConfigured() && Boolean(getLangfuseClient());

  const parsedCreatedAtMs = params.created_at ? Date.parse(params.created_at) : NaN;
  const createdAtIso = Number.isFinite(parsedCreatedAtMs)
    ? new Date(parsedCreatedAtMs).toISOString()
    : new Date().toISOString();

  // --------------------------------------------------------------------------
  // STEP A: Effective Policy Lookup + EXT-02 Injection Gate (Single Source of Truth)
  // --------------------------------------------------------------------------
  const stepAStarted = Date.now();
  const intakeInjectionScan = scanForPromptInjection({
    complaintText: params.clean_description,
    citizenName: params.citizen_name,
    citizenPhone: params.citizen_contact,
  });

  const effective = resolveEffectivePolicy({
    categoryId: params.category_id,
    taluka: params.taluka,
    confidence: params.confidence,
    answersJson: params.answers_json,
    promptInjectionFlagged: intakeInjectionScan.flagged,
    complaintText: params.clean_description,
    priority: params.urgency,
  });

  const sensitive = effective.sensitive;
  const identityHiding = effective.identityHiding;
  const mustMaskIdentity = effective.mustMaskIdentity || intakeInjectionScan.flagged;
  const autoResolutionAllowed = effective.autoResolutionAllowed;
  const slaDays = effective.effectiveSlaDays;
  const escalationHours = effective.effectiveEscalationHours;
  const humanReviewReasons = [...effective.lockReasons];
  let forceHumanReview = effective.forceHumanReview || intakeInjectionScan.flagged;
  let routingMode: RoutingMode = forceHumanReview ? 'HUMAN_REVIEW' : effective.routingMode;
  let status = forceHumanReview ? 'Human Review' : 'Open'; // Eligibility alone never auto-closes a case
  let policyRuleApplied = effective.policyRuleApplied;
  const fieldValidation = effective.fieldValidation;
  const followUpRequired = fieldValidation?.followUpRequired ?? false;
  const missingFields = fieldValidation?.missingFields ?? [];
  const invalidFields = fieldValidation?.invalidFields ?? [];

  const talukaMeta = TALUKA_METADATA[params.taluka] ?? TALUKA_METADATA[DEFAULT_LOCATION_NAME];
  const storedCitizenName = mustMaskIdentity
    ? 'Protected Citizen (Identity Shield)'
    : params.citizen_name?.trim() || 'Nanded Citizen';
  const storedCitizenContact = mustMaskIdentity
    ? 'REDACTED-IDENTITY-SHIELD'
    : params.citizen_contact?.trim() || '+91 98XXX XXXXX';
  const maskedLocality = mustMaskIdentity
    ? `${params.taluka} (Privacy Zone)`
    : params.locality;

  const hasExactCoords = isValidLatLng(params.lat, params.lng);
  const resolvedLat =
    mustMaskIdentity || !hasExactCoords
      ? talukaMeta.lat
      : Number((params.lat as number).toFixed(6));
  const resolvedLng =
    mustMaskIdentity || !hasExactCoords
      ? talukaMeta.lng
      : Number((params.lng as number).toFixed(6));

  const trace: LangfuseAgent | null = langfuseEnabled
    ? startObservation(
        'surajya-autonomous-submission-pipeline',
        {
          input: {
            clean_description: params.clean_description,
            category_id: params.category_id,
            taluka: params.taluka,
            locality: maskedLocality,
            urgency: params.urgency,
            sentiment: params.sentiment,
            confidence: params.confidence,
            policyVersion: effective.activeVersion,
          },
          metadata: {
            model: INTAKE_MODEL,
            embeddingModel: activeEmbeddingModel,
            district: 'Nanded',
            policyVersion: effective.activeVersion,
            mustMaskIdentity,
          },
        },
        { asType: 'agent' }
      ).setTraceAsPublic()
    : null;

  const langfuseTraceUrl = trace ? await buildLangfuseTraceUrl(trace.traceId) : null;

  const stepASpan = trace?.startObservation(
    'step-a-policy-gatekeeper',
    {
      input: {
        category_id: params.category_id,
        taluka: params.taluka,
        confidence: params.confidence,
        policyVersion: effective.activeVersion,
      },
    },
    { asType: 'guardrail' }
  );

  stepASpan?.update({
    output: {
      routingMode,
      statusOnIntake: status,
      identityMasked: mustMaskIdentity,
      sensitive,
      identityHiding,
      slaDays,
      escalationHours,
      escalationHoursSpec: effective.escalationHoursSpec,
      evidenceMode: effective.evidenceMode,
      evidenceEnforced: effective.evidenceEnforced,
      followUpRequired,
      missingFields,
      invalidFields,
      localRuleMatched: effective.localRuleMatched,
      localRuleOverrideFields: effective.localRuleOverrideFields,
      effectiveDepartmentId: effective.effectiveDepartmentId,
      effectiveDepartmentName: effective.effectiveDepartmentName,
      policyRuleApplied,
    },
  });
  stepASpan?.end();

  params.emitTrace({
    stage: 'POLICY_GATEKEEPER',
    title: `Step A Policy (${effective.activeVersion}) -> ${routingMode}${followUpRequired ? ' · Follow-Up Flagged' : ''}`,
    langfuseUrl: langfuseTraceUrl ?? undefined,
    status: forceHumanReview || followUpRequired ? 'warning' : 'completed',
    durationMs: Date.now() - stepAStarted,
    payload: {
      policy_version: effective.activeVersion,
      category_id: effective.categoryId,
      effective_department_id: effective.effectiveDepartmentId,
      effective_department: effective.effectiveDepartmentName,
      local_rule_matched: effective.localRuleMatched,
      local_rule_overrides: effective.localRuleOverrideFields,
      sensitive,
      identity_hiding: identityHiding,
      identity_masked: mustMaskIdentity,
      auto_resolution_allowed: autoResolutionAllowed,
      sla_days: slaDays,
      escalation_hours: escalationHours,
      escalation_hours_spec: effective.escalationHoursSpec,
      evidence_mode: effective.evidenceMode,
      evidence_enforced: effective.evidenceEnforced,
      follow_up_required: followUpRequired,
      missing_fields: missingFields,
      invalid_fields: invalidFields,
      routing_mode: routingMode,
      status_on_intake: status,
      policy_rule_applied: policyRuleApplied,
    },
  });

  // --------------------------------------------------------------------------
  // STEP B: Vector RAG Memory (800 original historical rows untouched)
  // --------------------------------------------------------------------------
  const stepBStarted = Date.now();
  const stepBSpan = trace?.startObservation(
    'step-b-vector-rag-memory',
    {
      input: {
        taluka: params.taluka,
        department: effective.effectiveDepartmentName,
        query: params.clean_description,
      },
      metadata: {
        embeddingModel: activeEmbeddingModel,
      },
    },
    { asType: 'retriever' }
  );

  const schemaDefs = supabase ? await getSupabaseSchemaDefinitions() : {};
  const queryEmbedding = isGeminiConfigured()
    ? await embedText768(
        `[${params.taluka}] [${effective.effectiveDepartmentName}] ${params.clean_description}`
      )
    : buildDeterministicVector768(
        `[${params.taluka}] [${effective.effectiveDepartmentName}] ${params.clean_description}`
      );

  const histCols = schemaDefs.mock_grievance_history?.columns ?? [];
  const histEmbCol =
    ['embedding', 'vector', 'description_embedding'].find((c) =>
      histCols.length > 0 ? histCols.includes(c) : c === 'embedding'
    ) ?? 'embedding';

  let ragRows: Record<string, unknown>[] = [];
  let ragMode: 'supabase_rpc' | 'in_process_cosine_fallback' | 'local_offline' = supabase
    ? 'supabase_rpc'
    : 'local_offline';
  let rpcFallbackReason: string | null = null;

  if (supabase) {
    const { data: ragMatches, error: ragError } = await supabase.rpc(
      'match_historical_grievances',
      {
        query_embedding: queryEmbedding,
        match_count: 3,
        match_threshold: 0.35,
      }
    );

    if (!ragError && Array.isArray(ragMatches)) {
      ragRows = ragMatches as Record<string, unknown>[];
    } else {
      ragMode = 'in_process_cosine_fallback';
      rpcFallbackReason = ragError?.message ?? 'RPC returned invalid data';
      console.warn('[Step B Vector RAG RPC fallback]', rpcFallbackReason);

      const { data: directRows, error: directErr } = await supabase
        .from('mock_grievance_history')
        .select('*')
        .not(histEmbCol, 'is', null)
        .limit(1000);

      if (directErr) {
        throw new Error(
          `Vector RAG search failed (RPC: ${rpcFallbackReason}; Table fallback: ${directErr.message})`
        );
      }

      const scored: Array<{ row: Record<string, unknown>; similarity: number }> = [];
      for (const row of (directRows as Record<string, unknown>[] | null) ?? []) {
        const vec = parseEmbedding(
          row[histEmbCol] ?? row.embedding ?? row.vector ?? row.description_embedding
        );
        if (!vec) continue;
        const sim = cosineSimilarity(queryEmbedding, vec);
        if (sim >= 0.35) {
          scored.push({ row, similarity: sim });
        }
      }
      scored.sort((a, b) => b.similarity - a.similarity);
      ragRows = scored.slice(0, 3).map((s) => ({
        ...s.row,
        similarity: s.similarity,
      }));
    }
  }

  const precedentCases: HistoricalPrecedent[] = ragRows.map((m) => {
    const rawHours =
      m.resolution_hours ??
      m.resolution_time_hours ??
      m.hours_to_resolve ??
      (m.resolution_days !== undefined && m.resolution_days !== null
        ? Number(m.resolution_days) * 24
        : null);
    return {
      id: String(m.id ?? m.grievance_id ?? m.history_id ?? m.ticket_id ?? ''),
      taluka: String(m.taluka ?? m.broad_location_taluka ?? params.taluka),
      locality:
        m.locality || m.broad_location_locality || m.ward_or_village
          ? String(m.locality ?? m.broad_location_locality ?? m.ward_or_village)
          : null,
      category_id: m.category_id ? String(m.category_id) : null,
      department:
        m.department || m.department_id ? String(m.department ?? m.department_id) : null,
      clean_description: String(
        m.clean_description ??
          m.complaint_text ??
          m.description ??
          m.grievance_text ??
          m.issue_description ??
          m.summary ??
          ''
      ),
      resolution_summary:
        m.resolution_summary || m.resolution_text || m.resolution_notes || m.resolution
          ? String(
              m.resolution_summary ?? m.resolution_text ?? m.resolution_notes ?? m.resolution
            )
          : null,
      resolution_hours:
        rawHours !== undefined && rawHours !== null && Number.isFinite(Number(rawHours))
          ? Number(rawHours)
          : null,
      similarity: Number(m.similarity ?? 0),
    };
  });

  stepBSpan?.update({
    output: {
      mode: ragMode,
      precedentCount: precedentCases.length,
      topMatchIds: precedentCases.map((p) => p.id),
    },
  });
  stepBSpan?.end();

  params.emitTrace({
    stage: 'VECTOR_RAG',
    title: `Step B Vector RAG Memory (${precedentCases.length} Precedents)`,
    langfuseUrl: langfuseTraceUrl ?? undefined,
    status: 'completed',
    durationMs: Date.now() - stepBStarted,
    payload: {
      mode: ragMode,
      rpc: 'match_historical_grievances',
      ...(rpcFallbackReason ? { rpc_fallback_reason: rpcFallbackReason } : {}),
      top_k: 3,
      matches: precedentCases.map((p) => ({
        id: p.id,
        similarity: Number(p.similarity.toFixed(3)),
        resolution_hours: p.resolution_hours,
      })),
    },
  });

  // --------------------------------------------------------------------------
  // STEP C: 3-Factor Duplicate Clustering (Same Taluka + <=72h + Cosine >= 0.82)
  // --------------------------------------------------------------------------
  const stepCStarted = Date.now();
  const stepCSpan: LangfuseSpan | undefined = trace?.startObservation(
    'step-c-duplicate-clustering',
    {
      input: {
        taluka: params.taluka,
        windowHours: 72,
        cosineThreshold: 0.82,
      },
    },
    { asType: 'span' }
  );

  let matchedClusterId: string | null = null;
  let highestCosine = 0;
  let newReportCount = 1;

  if (supabase) {
    const cutoff72h = new Date(Date.now() - 72 * 3600_000).toISOString();
    const { data: candidateActives, error: candErr } = await supabase
      .from('active_grievances')
      .select('*')
      .eq('taluka', params.taluka)
      .gte('created_at', cutoff72h);

    if (candErr) {
      throw new Error(`Active grievances clustering lookup failed: ${candErr.message}`);
    }

    for (const row of (candidateActives as Record<string, unknown>[] | null) ?? []) {
      const candidateVec = parseEmbedding(row.embedding);
      if (!candidateVec) continue;
      const sim = cosineSimilarity(queryEmbedding, candidateVec);
      if (sim >= 0.82 && sim > highestCosine) {
        highestCosine = sim;
        matchedClusterId = String(row.cluster_id || row.grievance_id);
        newReportCount = Number(row.report_count ?? 1) + 1;
      }
    }
  }

  const clusterId =
    matchedClusterId ??
    `CLU-${params.taluka.slice(0, 3).toUpperCase()}-${Date.now().toString().slice(-4)}`;

  if (supabase) {
    const hasClustersTable = Boolean(schemaDefs.incident_clusters);
    if (matchedClusterId) {
      const activeUpdate = filterPayloadToSchema(
        'active_grievances',
        { report_count: newReportCount, updated_at: new Date().toISOString() },
        schemaDefs
      );
      if (Object.keys(activeUpdate).length > 0) {
        await supabase
          .from('active_grievances')
          .update(activeUpdate)
          .eq('cluster_id', matchedClusterId);
      }
      if (hasClustersTable) {
        const { data: existingCluster } = await supabase
          .from('incident_clusters')
          .select('report_count')
          .eq('cluster_id', matchedClusterId)
          .maybeSingle();
        const clusterCount = Math.max(
          newReportCount,
          Number((existingCluster as Record<string, unknown> | null)?.report_count ?? 1) + 1
        );
        newReportCount = clusterCount;
        await supabase
          .from('incident_clusters')
          .update({ report_count: clusterCount })
          .eq('cluster_id', matchedClusterId);
      }
    } else if (hasClustersTable) {
      await supabase
        .from('incident_clusters')
        .upsert(
          filterPayloadToSchema(
            'incident_clusters',
            {
              cluster_id: clusterId,
              root_summary: params.clean_description.slice(0, 160),
              category_id: effective.categoryId,
              taluka: params.taluka,
              status: 'Active',
              report_count: 1,
            },
            schemaDefs
          ),
          { onConflict: 'cluster_id' }
        );
    }
  }

  const grievanceId = `SRJ-2026-${Math.floor(1000 + Math.random() * 9000)}`;

  stepCSpan?.update({
    output: {
      grievanceId,
      clusterId,
      clusteredIntoExisting: Boolean(matchedClusterId),
      cosineSimilarity: Number(highestCosine.toFixed(4)),
      reportCount: newReportCount,
    },
  });
  stepCSpan?.end();

  params.emitTrace({
    stage: 'CLUSTER_DETECT',
    title: matchedClusterId
      ? `Step C Linked ${grievanceId} -> ${clusterId} (sim ${highestCosine.toFixed(2)})`
      : `Step C New Cluster ${clusterId} (report_count=1)`,
    langfuseUrl: langfuseTraceUrl ?? undefined,
    status: matchedClusterId ? 'warning' : 'completed',
    durationMs: Date.now() - stepCStarted,
    payload: {
      grievance_id: grievanceId,
      cluster_id: clusterId,
      matched_existing: Boolean(matchedClusterId),
      cosine_similarity: Number(highestCosine.toFixed(4)),
      report_count: newReportCount,
      window_hours: 72,
    },
  });

  // --------------------------------------------------------------------------
  // STEP D: Proactive SLA Breach Predictor
  // --------------------------------------------------------------------------
  const stepDStarted = Date.now();
  const stepDSpan = trace?.startObservation(
    'step-d-sla-breach-predictor',
    {
      input: {
        taluka: params.taluka,
        categoryId: effective.categoryId,
        slaDays,
        escalationHours,
        reportCount: newReportCount,
      },
    },
    { asType: 'evaluator' }
  );

  const slaDueAt = addCalendarDaysIso(createdAtIso, slaDays);
  const histTalukaCol = histCols.includes('broad_location_taluka')
    ? 'broad_location_taluka'
    : 'taluka';

  let histRows: Record<string, unknown>[] | null = null;
  if (supabase) {
    const { data } = await supabase
      .from('mock_grievance_history')
      .select('*')
      .eq(histTalukaCol, params.taluka)
      .eq('category_id', effective.categoryId)
      .limit(50);
    histRows = (data as Record<string, unknown>[] | null) ?? null;
  }

  const durationsHours: number[] = [];
  for (const h of histRows ?? []) {
    if (h.resolution_hours && Number.isFinite(Number(h.resolution_hours))) {
      durationsHours.push(Number(h.resolution_hours));
    } else if (h.resolution_days && Number.isFinite(Number(h.resolution_days))) {
      durationsHours.push(Number(h.resolution_days) * 24);
    } else if (h.submission_date && h.resolution_date) {
      const diffHrs =
        (new Date(String(h.resolution_date)).getTime() -
          new Date(String(h.submission_date)).getTime()) /
        3600_000;
      if (Number.isFinite(diffHrs) && diffHrs > 0) {
        durationsHours.push(diffHrs);
      }
    }
  }
  if (durationsHours.length === 0) {
    for (const p of precedentCases) {
      if (p.resolution_hours && Number.isFinite(p.resolution_hours)) {
        durationsHours.push(p.resolution_hours);
      }
    }
  }

  const avgHistDays =
    durationsHours.length > 0
      ? durationsHours.reduce((a, b) => a + b, 0) / durationsHours.length / 24
      : 0;

  const highRiskByDuration = avgHistDays > 0.8 * slaDays;
  const highRiskByClusterVolume = newReportCount >= 3;
  // Only mark SLA risk HIGH when remaining SLA hours are low (<12h left or overdue),
  // never immediately at filing when e.g. 48h (100% of SLA) still remains.
  const slaRisk: SlaRiskLevel = computeEffectiveSlaRisk({
    slaDeadline: slaDueAt,
    status,
  });

  const supervisorAlert =
    slaRisk === 'HIGH'
      ? `PRE-EMPTIVE SLA ALERT: Deadline approaching or overdue (${slaDays}d SLA) in ${params.taluka}.`
      : highRiskByClusterVolume
      ? `CLUSTER WATCH NOTE: Cluster ${clusterId} reached ${newReportCount} citizen reports in ${params.taluka}.`
      : highRiskByDuration
      ? `HISTORICAL PACE NOTE: Historical avg resolution (${avgHistDays.toFixed(1)}d) exceeds 80% of ${slaDays}d SLA in ${params.taluka}.`
      : null;

  stepDSpan?.update({
    output: {
      slaDueAt,
      slaDays,
      escalationHours,
      historicalAvgDays: Number(avgHistDays.toFixed(2)),
      reportCount: newReportCount,
      slaRisk,
      supervisorAlert,
    },
  });
  stepDSpan?.end();

  params.emitTrace({
    stage: 'SLA_WATCHDOG',
    title:
      slaRisk === 'HIGH'
        ? `Step D HIGH SLA Risk Flagged (${grievanceId})`
        : `Step D SLA Baseline Nominal (${slaDays}d / Esc ${escalationHours}h)`,
    langfuseUrl: langfuseTraceUrl ?? undefined,
    status: slaRisk === 'HIGH' ? 'warning' : 'completed',
    durationMs: Date.now() - stepDStarted,
    payload: {
      sla_due_at: slaDueAt,
      sla_days: slaDays,
      escalation_hours: escalationHours,
      historical_avg_days: Number(avgHistDays.toFixed(2)),
      report_count: newReportCount,
      sla_risk: slaRisk,
      supervisor_alert: supervisorAlert,
    },
  });

  // --------------------------------------------------------------------------
  // STEP E: Action Dispatch, Webhook (with matched Dept & PII Masking), & Audit Log
  // --------------------------------------------------------------------------
  const stepEStarted = Date.now();
  const stepESpan = trace?.startObservation(
    'step-e-action-dispatch-audit',
    {
      input: {
        grievanceId,
        routingMode,
        clusterId,
        slaRisk,
        departmentId: effective.effectiveDepartmentId,
        mockWebhookId: effective.mockWebhookId,
      },
    },
    { asType: 'tool' }
  );

  const assignedOfficer = effective.assignedOfficer;
  const officerEmail = effective.officerEmail;
  const officerPhone = effective.officerPhone;
  const supervisorName = effective.supervisorName;
  const supervisorPhone = effective.supervisorPhone;
  const mockWebhookId = effective.mockWebhookId;

  const title =
    params.clean_description.length > 76
      ? `${params.clean_description.slice(0, 73)}...`
      : params.clean_description;

  const grievancePayload: Record<string, unknown> = {
    grievance_id: grievanceId,
    title,
    raw_input: params.clean_description,
    clean_description: params.clean_description,
    category_id: effective.categoryId,
    department: effective.effectiveDepartmentName,
    department_id: effective.effectiveDepartmentId,
    taluka: params.taluka,
    locality: maskedLocality,
    lat: resolvedLat,
    lng: resolvedLng,
    urgency: params.urgency,
    sentiment: params.sentiment,
    confidence: params.confidence,
    routing_mode: routingMode,
    status,
    identity_masked: mustMaskIdentity,
    citizen_name: storedCitizenName,
    citizen_contact: storedCitizenContact,
    assigned_officer: assignedOfficer,
    cluster_id: clusterId,
    report_count: newReportCount,
    sla_days: slaDays,
    sla_due_at: slaDueAt,
    sla_risk: slaRisk,
    supervisor_alert: supervisorAlert,
    policy_rule_applied: policyRuleApplied,
    policy_gate_reason: policyRuleApplied,
    langfuse_trace_url: langfuseTraceUrl,
    precedent_cases: precedentCases,
    before_photo_url: params.before_photo_url ?? null,
    before_image_url: params.before_photo_url ?? null,
    embedding: queryEmbedding,
    created_at: createdAtIso,
    updated_at: new Date().toISOString(),
  };

  let persistedGrievance: Record<string, unknown> = grievancePayload;
  if (supabase) {
    const filteredGrievancePayload = filterPayloadToSchema(
      'active_grievances',
      grievancePayload,
      schemaDefs
    );

    const { data: insertedGrievance, error: insertErr } = await supabase
      .from('active_grievances')
      .insert(filteredGrievancePayload)
      .select('*')
      .single();

    if (insertErr) {
      throw new Error(`Failed to persist active_grievances row: ${insertErr.message}`);
    }
    persistedGrievance = insertedGrievance as Record<string, unknown>;
  }

  const initialDeadlineHistory = [
    {
      level: 0,
      role: roleForEscalationLevel(0),
      deadline: String(persistedGrievance.sla_due_at ?? slaDueAt),
      reason: `Initial SLA deadline (${effective.activeVersion})`,
      recordedAt: createdAtIso,
    },
  ];
  upsertCaseRuntimeState(grievanceId, {
    grievanceId,
    policyVersion: effective.activeVersion,
    categoryId: effective.categoryId,
    taluka: params.taluka,
    departmentId: effective.effectiveDepartmentId,
    slaDays,
    slaDueAt: String(persistedGrievance.sla_due_at ?? slaDueAt),
    answersJson: fieldValidation?.answersParsed ?? {},
    missingFields,
    invalidFields,
    followUpRequired,
    evidenceMode: effective.evidenceMode,
    evidenceEnforced: effective.evidenceEnforced,
    escalationHoursSpec: effective.escalationHoursSpec,
    escalationLevel: 0,
    escalationRole: roleForEscalationLevel(0),
    escalationTimerDeadline: String(persistedGrievance.sla_due_at ?? slaDueAt),
    deadlineHistory: initialDeadlineHistory,
    needsHumanIntervention: false,
    humanInterventionReason: null,
    forceHumanReview,
    promptInjectionFlagged: intakeInjectionScan.flagged,
    fieldVerificationBucket: null,
    humanReviewReasons,
    updatedAt: createdAtIso,
  });

  const workOrderId = `WO-${grievanceId}`;
  const webhookPayload = {
    workOrderId,
    grievanceId,
    policyVersion: effective.activeVersion,
    categoryId: effective.categoryId,
    departmentId: effective.effectiveDepartmentId,
    department: effective.effectiveDepartmentName,
    taluka: params.taluka,
    locality: maskedLocality,
    lat: resolvedLat,
    lng: resolvedLng,
    identityMasked: mustMaskIdentity,
    routingMode,
    assignedOfficer,
    clusterId,
    reportCount: newReportCount,
    slaDays,
    escalationHours,
    slaDueAt,
    slaRisk,
    supervisorAlert,
    langfuseTraceUrl,
  };

  let webhookResponseStatus = 200;
  if (!dispatchedWorkOrderSet.has(workOrderId)) {
    dispatchedWorkOrderSet.add(workOrderId);
    try {
      const whRes = await fetch(
        `http://127.0.0.1:${params.port}/api/mock-webhook/${encodeURIComponent(mockWebhookId)}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(webhookPayload),
        }
      );
      webhookResponseStatus = whRes.status;
    } catch (whErr) {
      console.warn('[Step E webhook call warning]', whErr);
    }
  }

  const nowDispatchIso = new Date().toISOString();
  const dispatchRawRows: Array<Record<string, unknown>> = [
    {
      grievance_id: grievanceId,
      channel: 'WHATSAPP',
      target: officerPhone,
      recipient: officerPhone,
      subject: `Work Order ${grievanceId} [${routingMode}]`,
      message: `Surajya AI ${forceHumanReview ? 'Human Review Queue' : 'Dispatch'} (${effective.activeVersion}): ${grievanceId} (${effective.categoryName}, ${params.taluka} - ${maskedLocality}). Dept: ${effective.effectiveDepartmentName} (${effective.effectiveDepartmentId}). Mode: ${routingMode}.${forceHumanReview ? ' Awaiting mandatory human review (auto-close disabled).' : ''} SLA Due: ${slaDueAt}.`,
      webhook_id: mockWebhookId,
      delivery_status: forceHumanReview ? 'HUMAN_REVIEW_QUEUED' : 'SIMULATED_SENT',
      payload: { ...webhookPayload, requires_human_review: forceHumanReview },
      created_at: nowDispatchIso,
    },
    {
      grievance_id: grievanceId,
      channel: 'EMAIL',
      target: officerEmail,
      recipient: officerEmail,
      subject: `[Surajya AI] ${routingMode}: ${grievanceId} — ${params.taluka}`,
      message: `Assigned to ${assignedOfficer} (${effective.effectiveDepartmentId}). Locality: ${maskedLocality}. Summary: ${params.clean_description}. Policy: ${policyRuleApplied}.`,
      webhook_id: mockWebhookId,
      delivery_status: 'SIMULATED_SENT',
      payload: {
        policyVersion: effective.activeVersion,
        identityMasked: mustMaskIdentity,
        precedentCount: precedentCases.length,
        langfuseTraceUrl,
      },
      created_at: nowDispatchIso,
    },
  ];

  if (slaRisk === 'HIGH' && supervisorAlert) {
    dispatchRawRows.push({
      grievance_id: grievanceId,
      channel: 'WHATSAPP',
      target: supervisorPhone,
      recipient: supervisorPhone,
      subject: `HIGH SLA RISK ALERT — ${grievanceId}`,
      message: `${supervisorName}: ${supervisorAlert}`,
      webhook_id: mockWebhookId,
      delivery_status: 'ESCALATION_DISPATCHED',
      payload: { slaRisk, escalationHours, clusterId, reportCount: newReportCount },
      created_at: nowDispatchIso,
    });
  }

  let persistedDispatches: Array<Record<string, unknown>> = dispatchRawRows.map((d, idx) => ({
    id: `DSP-${grievanceId}-${idx + 1}`,
    ...d,
  }));

  if (supabase) {
    const dispatchRows = dispatchRawRows.map((row) =>
      filterPayloadToSchema('simulated_dispatches', row, schemaDefs)
    );
    const { data: insertedDispatches, error: dispErr } = await supabase
      .from('simulated_dispatches')
      .insert(dispatchRows)
      .select('*');

    if (dispErr) {
      throw new Error(`Failed to record simulated_dispatches: ${dispErr.message}`);
    }
    persistedDispatches = (insertedDispatches as Array<Record<string, unknown>>) ?? [];
  }

  const reasoningSummary = `Policy ${effective.activeVersion}: Category ${effective.categoryId} (${effective.effectiveDepartmentName} [${effective.effectiveDepartmentId}], SLA ${slaDays}d / Esc ${escalationHours}h) -> ${routingMode}. IdentityMasked=${mustMaskIdentity}. Retrieved ${precedentCases.length} RAG precedents; cluster ${clusterId} report_count=${newReportCount}; SLA risk=${slaRisk}. Assigned ${assignedOfficer}.`;

  const totalDurationMs = Date.now() - pipelineStarted;
  let persistedAudit: Record<string, unknown> = {
    id: `AUD-${Math.floor(1000 + Math.random() * 9000)}`,
    grievance_id: grievanceId,
    taluka: params.taluka,
    actor: 'AI_SYSTEM',
    model: INTAKE_MODEL,
    confidence: params.confidence,
    action: routingMode === 'HUMAN_REVIEW' ? 'ROUTED_HUMAN_REVIEW' : 'AUTO_DISPATCHED',
    reasoning: reasoningSummary,
    policy_rule_applied: policyRuleApplied,
    langfuse_trace_url: langfuseTraceUrl,
    latency_ms: totalDurationMs,
    created_at: nowDispatchIso,
  };

  if (supabase) {
    const { data: auditRow, error: auditErr } = await supabase
      .from('audit_logs')
      .insert(
        filterPayloadToSchema(
          'audit_logs',
          {
            grievance_id: grievanceId,
            taluka: params.taluka,
            actor: 'AI_SYSTEM',
            model: INTAKE_MODEL,
            confidence: params.confidence,
            action: routingMode === 'HUMAN_REVIEW' ? 'ROUTED_HUMAN_REVIEW' : 'AUTO_DISPATCHED',
            reasoning: reasoningSummary,
            policy_rule_applied: policyRuleApplied,
            langfuse_trace_url: langfuseTraceUrl,
            latency_ms: totalDurationMs,
          },
          schemaDefs
        )
      )
      .select('*')
      .single();

    if (auditErr) {
      throw new Error(`Failed to insert audit_logs entry: ${auditErr.message}`);
    }
    persistedAudit = auditRow as Record<string, unknown>;
  }

  stepESpan?.update({
    output: {
      assignedOfficer,
      mockWebhookId,
      webhookResponseStatus,
      identityMasked: mustMaskIdentity,
      dispatchCount: persistedDispatches.length,
    },
  });
  stepESpan?.end();

  trace?.update({
    output: {
      grievanceId,
      routingMode,
      statusOnIntake: status,
      clusterId,
      reportCount: newReportCount,
      slaRisk,
      assignedOfficer,
      identityMasked: mustMaskIdentity,
      policyVersion: effective.activeVersion,
      langfuseTraceUrl,
    },
  });
  trace?.end();

  await flushLangfuse();

  params.emitTrace({
    stage: 'WEBHOOK_DISPATCH',
    title: `Step E Work Order & Dispatches Sent (${grievanceId})`,
    endpoint: `POST /api/mock-webhook/${mockWebhookId}`,
    langfuseUrl: langfuseTraceUrl ?? undefined,
    status: 'dispatched',
    durationMs: Date.now() - stepEStarted,
    payload: {
      policy_version: effective.activeVersion,
      webhook_id: mockWebhookId,
      http_status: webhookResponseStatus,
      identity_masked: mustMaskIdentity,
      dispatches: persistedDispatches.map((d) => ({
        channel: d.channel,
        recipient: d.recipient,
      })),
      langfuse_trace_url: langfuseTraceUrl,
    },
  });

  return {
    grievance: {
      ...persistedGrievance,
      department: effective.effectiveDepartmentName,
      department_id: effective.effectiveDepartmentId,
      sla_days: slaDays,
      sla_due_at: persistedGrievance.sla_due_at ?? slaDueAt,
      routing_mode: routingMode,
      report_count: newReportCount,
      lat:
        typeof persistedGrievance.lat === 'number'
          ? persistedGrievance.lat
          : resolvedLat,
      lng:
        typeof persistedGrievance.lng === 'number'
          ? persistedGrievance.lng
          : resolvedLng,
      identity_masked: mustMaskIdentity,
      sensitive_flag: sensitive,
      requires_human_review: forceHumanReview,
      human_review_reasons: effective.lockReasons,
      prompt_injection_flagged: intakeInjectionScan.flagged,
      policy_version: effective.activeVersion,
      answers_json: fieldValidation?.answersParsed ?? {},
      missing_fields: missingFields,
      invalid_fields: invalidFields,
      follow_up_required: followUpRequired,
      evidence_mode: effective.evidenceMode,
      evidence_enforced: effective.evidenceEnforced,
      escalation_hours_spec: effective.escalationHoursSpec,
      escalation_level: 0,
      escalation_role: roleForEscalationLevel(0),
      escalation_timer_deadline: String(persistedGrievance.sla_due_at ?? slaDueAt),
      deadline_history: initialDeadlineHistory,
      needs_human_intervention: false,
    },
    effectivePolicy: effective,
    fieldValidation,
    routingMode,
    policyRuleApplied,
    precedentCases,
    cluster: {
      clusterId,
      matchedExisting: Boolean(matchedClusterId),
      cosineSimilarity: Number(highestCosine.toFixed(4)),
      reportCount: newReportCount,
    },
    slaPrediction: {
      slaDays,
      escalationHours,
      slaDueAt,
      historicalAvgDays: Number(avgHistDays.toFixed(2)),
      slaRisk,
      supervisorAlert,
    },
    dispatches: persistedDispatches,
    auditLog: persistedAudit,
    langfuseTraceUrl,
  };
}

// ============================================================================
// 4. Officer Vision Verification: Before vs After Photo Comparison
// ============================================================================
function parseDataUrl(dataUrl: string): { mimeType: string; data: string } | null {
  const match = dataUrl.match(/^data:(image\/(?:jpeg|jpg|png|webp));base64,([A-Za-z0-9+/=]+)$/i);
  if (!match) return null;
  return {
    mimeType: match[1].toLowerCase() === 'image/jpg' ? 'image/jpeg' : match[1].toLowerCase(),
    data: match[2],
  };
}

export async function runVisionComparisonVerification(params: {
  grievanceId: string;
  grievanceDescription: string;
  beforePhotoDataUrl?: string | null;
  afterPhotoDataUrl: string;
  emitTrace: TraceEmitter;
}): Promise<{
  verificationNote: string;
  durationMs: number;
}> {
  const started = Date.now();
  const ai = getGeminiClient();

  const afterParsed = parseDataUrl(params.afterPhotoDataUrl);
  if (!afterParsed) {
    throw new Error('Invalid After Fix Photo format. Use PNG, JPEG, or WebP.');
  }

  const beforeParsed = params.beforePhotoDataUrl
    ? parseDataUrl(params.beforePhotoDataUrl)
    : null;

  const parts: Array<
    { text: string } | { inlineData: { mimeType: string; data: string } }
  > = [];

  if (beforeParsed) {
    parts.push({ text: 'Image 1 (Before Issue Photo submitted by citizen):' });
    parts.push({ inlineData: beforeParsed });
    parts.push({ text: 'Image 2 (After Fix Photo submitted by field officer):' });
    parts.push({ inlineData: afterParsed });
  } else {
    parts.push({ text: 'After Fix Photo submitted by field officer (no Before photo was uploaded):' });
    parts.push({ inlineData: afterParsed });
  }

  parts.push({
    text: `Grievance context (${params.grievanceId}): ${params.grievanceDescription}
Compare the visual evidence carefully and write a concise 2-3 sentence verification assessment stating what appears remediated and any remaining caveats for the human supervisor.`,
  });

  const langfuseEnabled = isLangfuseConfigured() && Boolean(getLangfuseClient());
  const visionObs = langfuseEnabled
    ? startObservation(
        'surajya-vision-verification',
        {
          model: INTAKE_MODEL,
          input: {
            grievanceId: params.grievanceId,
            grievanceDescription: params.grievanceDescription,
            hasBeforePhoto: Boolean(beforeParsed),
            hasAfterPhoto: true,
          },
        },
        { asType: 'generation' }
      ).setTraceAsPublic()
    : null;

  let response;
  try {
    response = await ai.models.generateContent({
      model: INTAKE_MODEL,
      contents: { parts },
      config: {
        systemInstruction:
          'You are the Surajya AI Vision Audit Assistant. Never claim absolute certainty; provide an objective visual comparison note.',
      },
    });
  } catch (err) {
    const errMsg = err instanceof Error ? err.message : String(err);
    visionObs?.update({ level: 'ERROR', statusMessage: errMsg, output: { error: errMsg } }).end();
    await flushLangfuse();
    throw err;
  }

  const rawNote =
    response.text?.trim() ||
    'After-fix photo shows completed site work consistent with the reported civic issue.';
  const verificationNote = rawNote.startsWith('AI Recommendation — Not Verified Fact')
    ? rawNote
    : `AI Recommendation — Not Verified Fact: ${rawNote}`;

  const durationMs = Date.now() - started;

  let langfuseTraceUrl: string | undefined;
  if (visionObs) {
    const usage = response.usageMetadata;
    visionObs.update({
      output: { verificationNote },
      ...(usage
        ? {
            usageDetails: {
              input: usage.promptTokenCount ?? 0,
              output: usage.candidatesTokenCount ?? 0,
              total: usage.totalTokenCount ?? 0,
            },
          }
        : {}),
    });
    visionObs.end();
    langfuseTraceUrl = await buildLangfuseTraceUrl(visionObs.traceId);
    await flushLangfuse();
  }

  params.emitTrace({
    stage: 'VISION_VERIFY',
    title: `Gemini Vision Verification (${params.grievanceId})`,
    endpoint: `POST /api/grievances/${params.grievanceId}/resolve`,
    langfuseUrl: langfuseTraceUrl,
    status: 'completed',
    durationMs,
    payload: {
      model: INTAKE_MODEL,
      hasBeforePhoto: Boolean(beforeParsed),
      hasAfterPhoto: true,
      verificationNote,
      ...(langfuseTraceUrl ? { langfuse_trace_url: langfuseTraceUrl } : {}),
    },
  });

  return { verificationNote, durationMs };
}

// ============================================================================
// 5. Before-Issue Computer Vision Detection (Citizen Photo / Camera Capture)
// ============================================================================
export async function runBeforePhotoVisionAnalysis(params: {
  imageDataUrl: string;
  language?: string;
  emitTrace?: TraceEmitter;
}): Promise<BeforePhotoVisionResult> {
  const started = Date.now();
  const ai = getGeminiClient();

  const parsedImg = parseDataUrl(params.imageDataUrl);
  if (!parsedImg) {
    throw new Error('Invalid photo format. Use PNG, JPEG, or WebP.');
  }

  const categories = await fetchCategoriesWithFallback();
  const categoryCatalog = categories
    .map(
      (c) =>
        `- ID: "${c.id}" | Name: "${c.category_name}" | Dept: "${c.department}" | SLA: ${c.sla_days}d`
    )
    .join('\n');

  const preferredLang = params.language || 'English';
  const langfuseEnabled = isLangfuseConfigured() && Boolean(getLangfuseClient());
  const visionObs = langfuseEnabled
    ? startObservation(
        'surajya-before-photo-vision',
        {
          model: INTAKE_MODEL,
          input: { preferredLanguage: preferredLang, mimeType: parsedImg.mimeType },
        },
        { asType: 'generation' }
      ).setTraceAsPublic()
    : null;

  let response;
  try {
    response = await ai.models.generateContent({
      model: INTAKE_MODEL,
      contents: {
        parts: [
          { inlineData: parsedImg },
          {
            text: `Inspect this Before-Issue photograph uploaded by a Nanded District citizen.
Preferred summary language: ${preferredLang} (also ensure the issue description is clear and actionable for municipal officers).
Match suggested_category_id strictly from this catalog:
${categoryCatalog}

Identify:
- issue_detected (boolean): true if a civic infrastructure, sanitation, water, road, streetlight, electrical, drainage, or public hazard problem is visible (if unclear or indoor/unrelated, set false and still provide an objective observation).
- summary: 1-2 sentence concrete visual observation describing what problem is visible (in ${preferredLang}).
- suggested_category_id: matching ID from the catalog above.
- urgency: "Critical" | "High" | "Medium" | "Low".
- safety_hazard: concise safety risk callout (e.g., "Live sparking wire hazard", "Deep road pothole hazard", "Stagnant sewage overflow", or "No immediate life-safety hazard").
- confidence: 0.1 to 0.99.
- visual_indicators: 2-4 concise visual tags (e.g., ["Broken Asphalt", "Standing Water", "Traffic Obstruction"]).`,
          },
        ],
      },
      config: {
        systemInstruction:
          'You are the Surajya AI Civic Computer Vision Inspector. Analyze field photos objectively and map visible infrastructure defects to Nanded civic categories.',
        responseMimeType: 'application/json',
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            issue_detected: { type: Type.BOOLEAN },
            summary: { type: Type.STRING },
            suggested_category_id: { type: Type.STRING },
            urgency: { type: Type.STRING },
            safety_hazard: { type: Type.STRING },
            confidence: { type: Type.NUMBER },
            visual_indicators: {
              type: Type.ARRAY,
              items: { type: Type.STRING },
            },
          },
          required: [
            'issue_detected',
            'summary',
            'suggested_category_id',
            'urgency',
            'safety_hazard',
            'confidence',
            'visual_indicators',
          ],
        },
      },
    });
  } catch (err) {
    const errMsg = err instanceof Error ? err.message : String(err);
    visionObs?.update({ level: 'ERROR', statusMessage: errMsg, output: { error: errMsg } }).end();
    await flushLangfuse();
    throw err;
  }

  const raw = JSON.parse((response.text ?? '{}').trim()) as Record<string, unknown>;
  const matchedCategory =
    categories.find((c) => c.id === String(raw.suggested_category_id ?? '')) ?? categories[0];
  const safeUrgency: TicketPriority = ['Critical', 'High', 'Medium', 'Low'].includes(
    String(raw.urgency)
  )
    ? (String(raw.urgency) as TicketPriority)
    : 'Medium';
  const confidence = Math.min(0.99, Math.max(0.1, Number(raw.confidence) || 0.85));
  const visualIndicators = Array.isArray(raw.visual_indicators)
    ? raw.visual_indicators.map((v) => String(v).trim()).filter(Boolean).slice(0, 5)
    : [];

  const durationMs = Date.now() - started;

  let langfuseTraceUrl: string | undefined;
  if (visionObs) {
    const usage = response.usageMetadata;
    visionObs.update({
      output: raw,
      ...(usage
        ? {
            usageDetails: {
              input: usage.promptTokenCount ?? 0,
              output: usage.candidatesTokenCount ?? 0,
              total: usage.totalTokenCount ?? 0,
            },
          }
        : {}),
    });
    visionObs.end();
    langfuseTraceUrl = await buildLangfuseTraceUrl(visionObs.traceId);
    await flushLangfuse();
  }

  const result: BeforePhotoVisionResult = {
    issueDetected: raw.issue_detected !== false,
    summary:
      String(raw.summary ?? '').trim() ||
      'Civic field condition captured for municipal triage.',
    suggestedCategoryId: matchedCategory.id,
    suggestedCategoryName: matchedCategory.category_name,
    department: matchedCategory.department,
    slaDays: matchedCategory.sla_days,
    sensitive: matchedCategory.sensitive,
    identityHiding: matchedCategory.identity_hiding,
    autoResolutionAllowed: matchedCategory.auto_resolution_allowed,
    urgency: safeUrgency,
    safetyHazard: String(raw.safety_hazard ?? '').trim() || 'Visual inspection logged',
    confidence,
    visualIndicators,
    durationMs,
  };

  params.emitTrace?.({
    stage: 'VISION_VERIFY',
    title: `Before-Photo Computer Vision (${result.suggestedCategoryId} · ${Math.round(result.confidence * 100)}%)`,
    endpoint: `POST /api/intake/vision · ${INTAKE_MODEL}`,
    langfuseUrl: langfuseTraceUrl,
    status: 'completed',
    durationMs,
    payload: {
      model: INTAKE_MODEL,
      issueDetected: result.issueDetected,
      suggestedCategoryId: result.suggestedCategoryId,
      urgency: result.urgency,
      confidence: result.confidence,
      visualIndicators: result.visualIndicators,
    },
  });

  return result;
}


