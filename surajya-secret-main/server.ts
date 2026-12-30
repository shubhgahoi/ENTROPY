import 'dotenv/config';
import crypto from 'crypto';
import express, { type NextFunction, type Request, type Response } from 'express';
import fs from 'fs';
import multer from 'multer';
import path from 'path';
import { fileURLToPath } from 'url';
import {
  type AITraceEvent,
  type AuditLogEntry,
  type CategoryMasterRow,
  type ChatbotHistoryItem,
  DEFAULT_LOCATION_NAME,
  type DuplicateCluster,
  type GrievanceTicket,
  type HistoricalPrecedent,
  type IntakeLanguage,
  type IntegrationStatus,
  NANDED_TALUKAS,
  type SimulatedDispatch,
  type TalukaName,
  type TicketPriority,
  type TicketStatus,
} from './src/types.ts';
import { isValidLatLng } from './src/utils/location.ts';
import { scanForPromptInjection } from './src/utils/injectionGuard.ts';
import {
  COMPULSORY_SIGNATURE_ERROR,
  computeEffectiveSlaRisk,
  evaluateHumanReviewRequirement,
  getSlaDeadlineStatus,
  type OfficerSignatureMethod,
  parsePolicyBoolean,
  validateOfficerSignatureInput,
} from './src/utils/humanReviewGuard.ts';
import {
  INITIAL_AUDIT_LOGS,
  INITIAL_CLUSTERS,
  INITIAL_TICKETS,
  INITIAL_TRACES,
  TALUKA_METADATA,
} from './server/nandedData.ts';
import {
  analyzeCaseForOfficer,
  evaluateDisputeClaim,
  runCivicChatbotTurn,
} from './server/geminiAgent.ts';
import {
  getSupabaseAdminOptional,
  getSupabaseKeyRole,
  getSupabaseSchemaDefinitions,
  initLangfuseOtel,
  isGeminiConfigured,
  isLangfuseConfigured,
  isSupabaseConfigured,
  shutdownLangfuse,
} from './server/clients.ts';
import {
  fetchLiveCategories,
  runAutonomousGrievancePipeline,
  runBeforePhotoVisionAnalysis,
  runMultilingualIntakeParse,
  runSeedHistoryWorkflow,
  runVisionComparisonVerification,
  type TraceEmitPayload,
} from './server/pipeline.ts';
import {
  advanceCaseEscalation,
  applyRuntimePolicyToTicket,
  checkEvidenceModeRequirement,
  deleteCaseRuntimeState,
  ensureBootstrappedFromSupabase,
  getActiveCategoryMasterRows,
  getActivePolicySnapshot,
  getCaseRuntimeState,
  getPolicyLabStatus,
  isBlockedPolicyCasesFilename,
  registerOpenCaseAdapter,
  resetPolicyToBaseline,
  resolveEffectivePolicy,
  type SnapshotUploadFiles,
  upsertCaseRuntimeState,
  validateAndApplyPolicySnapshot,
} from './server/policyStore.ts';
import { isDisputedStatus, isResolvedStatus } from './src/utils/format.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 25 * 1024 * 1024 },
});

// Local fallback state used only when Supabase env vars are not yet configured
const fallbackTickets: GrievanceTicket[] = structuredClone(INITIAL_TICKETS);
const fallbackClusters: DuplicateCluster[] = structuredClone(INITIAL_CLUSTERS);
const fallbackAudits: AuditLogEntry[] = structuredClone(INITIAL_AUDIT_LOGS);
const traces: AITraceEvent[] = structuredClone(INITIAL_TRACES);

interface StoredSignatureRecord {
  inspectorSignatureUrl: string | null;
  signatureLedgerToken: string;
  signedByOfficer: string;
  signedOfficerBadgeId: string | null;
  signatureMethod: OfficerSignatureMethod;
  signedAt: string;
}

const signatureRecordStore = new Map<string, StoredSignatureRecord>();
const coordinateRecordStore = new Map<string, { lat: number; lng: number }>();
let coordsHydratedFromDispatches = false;

function hydrateCoordinatesFromDispatches(
  dispatches: Array<Record<string, unknown>>
): void {
  for (const d of dispatches) {
    const grievanceId = String(d.grievance_id ?? '').trim();
    if (!grievanceId) continue;
    const payload =
      d.payload && typeof d.payload === 'object'
        ? (d.payload as Record<string, unknown>)
        : null;
    if (!payload) continue;
    const lat = Number(payload.lat);
    const lng = Number(payload.lng);
    if (isValidLatLng(lat, lng)) {
      coordinateRecordStore.set(grievanceId, {
        lat: Number(lat.toFixed(6)),
        lng: Number(lng.toFixed(6)),
      });
    }
  }
}

const sseClients = new Set<Response>();

const seedStatus = {
  inProgress: false,
  processedRows: 0,
  totalRows: 0,
  insertedRows: 0,
  batchesProcessed: 0,
};

function broadcastEvent(
  type: 'trace' | 'audit' | 'state_sync' | 'seed_progress' | 'ticket_deleted',
  data: unknown
) {
  const payload = `event: ${type}\ndata: ${JSON.stringify(data)}\n\n`;
  for (const client of sseClients) {
    try {
      client.write(payload);
    } catch {
      sseClients.delete(client);
    }
  }
}

function pushTrace(trace: TraceEmitPayload): AITraceEvent {
  const entry: AITraceEvent = {
    id: `TRC-${Math.floor(1000 + Math.random() * 9000)}`,
    timestamp: new Date().toISOString(),
    ...trace,
  };
  traces.unshift(entry);
  if (traces.length > 80) traces.pop();
  broadcastEvent('trace', entry);
  return entry;
}

function pushFallbackAudit(audit: Omit<AuditLogEntry, 'id' | 'timestamp'>): AuditLogEntry {
  const entry: AuditLogEntry = {
    id: `AUD-${Math.floor(1000 + Math.random() * 9000)}`,
    timestamp: new Date().toISOString(),
    ...audit,
  };
  fallbackAudits.unshift(entry);
  if (fallbackAudits.length > 100) fallbackAudits.pop();
  broadcastEvent('audit', entry);
  return entry;
}

function sanitizeString(val: unknown, maxLen = 1200): string {
  if (typeof val !== 'string') return '';
  return val.trim().slice(0, maxLen);
}

function validateImageDataUrl(val: unknown): string | null {
  if (typeof val !== 'string') return null;
  const trimmed = val.trim();
  const match = trimmed.match(
    /^data:(image\/(?:jpeg|jpg|png|webp));base64,([A-Za-z0-9+/=]+)$/i
  );
  if (!match || trimmed.length > 8 * 1024 * 1024) return null;
  const mime =
    match[1].toLowerCase() === 'image/jpg' ? 'image/jpeg' : match[1].toLowerCase();
  return `data:${mime};base64,${match[2]}`;
}

function isTicketUnderHumanReview(ticket: GrievanceTicket): boolean {
  return evaluateHumanReviewRequirement({
    sensitive: ticket.sensitiveFlag,
    identityHiding: ticket.identityHiding,
    identityMasked: ticket.identityMasked,
    autoResolutionAllowed: ticket.autoResolutionAllowed,
    localRequireReview: ticket.localRequireReview,
    taluka: ticket.taluka,
    priority: ticket.priority,
    slaRisk: computeEffectiveSlaRisk({
      slaDeadline: ticket.slaDeadline,
      status: ticket.status,
    }),
    slaDeadline: ticket.slaDeadline,
    promptInjectionFlagged: ticket.promptInjectionFlagged,
    complaintText: ticket.description,
    fieldVerificationBucket: ticket.fieldVerificationBucket,
    visionVerificationNote: ticket.visionVerificationNote,
    needsHumanIntervention: ticket.needsHumanIntervention,
    humanInterventionReason: ticket.humanInterventionReason,
    escalationRole: ticket.escalationRole,
    escalationLevel: ticket.escalationLevel,
    confidence: ticket.aiConfidence,
    routingMode: ticket.routingMode,
    status: ticket.status,
    requiresHumanReview: ticket.requiresHumanReview ?? ticket.requires_human_review,
    policyRuleApplied: ticket.policyRuleApplied,
  }).requiresHumanReview;
}

function buildSignatureLedgerToken(
  ticketId: string,
  officer: string,
  signaturePayload: string,
  signedAtIso: string,
  badgeId?: string | null,
  method: OfficerSignatureMethod = 'canvas'
): string {
  const sigHash = crypto.createHash('sha256').update(signaturePayload).digest('hex');
  return crypto
    .createHash('sha256')
    .update(`${ticketId}|${officer}|${badgeId || ''}|${method}|${signedAtIso}|${sigHash}`)
    .digest('hex');
}

function validateRequestOfficerSignature(params: {
  body: Record<string, unknown> | undefined;
  ticket: GrievanceTicket;
  fallbackOfficerName?: string;
}): {
  ok: true;
  method: OfficerSignatureMethod;
  signerName: string;
  badgeId: string | null;
  canvasDataUrl: string | null;
  isFreshSignature: boolean;
} | {
  ok: false;
  error: string;
} {
  const body = params.body ?? {};
  const clearRequested =
    parsePolicyBoolean(body.clearSignature ?? body.clear_signature) === true;
  const rawCanvasInput =
    body.inspector_signature_data ?? body.inspectorSignatureData ?? body.signatureDataUrl;
  const hasRawCanvas = typeof rawCanvasInput === 'string' && rawCanvasInput.trim().length > 0;

  let parsedCanvas: string | null = null;
  if (hasRawCanvas) {
    parsedCanvas = validateImageDataUrl(rawCanvasInput);
    if (!parsedCanvas) {
      return { ok: false, error: 'Invalid inspector signature format or size.' };
    }
  }

  const typedOfficerName = sanitizeString(
    body.typedOfficerName ?? body.typed_officer_name ?? body.signerName ?? body.signer_name,
    120
  );
  const typedBadgeId = sanitizeString(
    body.typedBadgeId ?? body.typed_badge_id ?? body.officerBadgeId ?? body.badge_id,
    60
  );
  const typedConfirmed = body.typedConfirmed ?? body.typed_confirmed ?? body.signatureConfirmed;

  const freshCheck = validateOfficerSignatureInput({
    signatureDataUrl: parsedCanvas,
    typedOfficerName,
    typedBadgeId,
    typedConfirmed: typedConfirmed as boolean | string | null | undefined,
    fallbackOfficerName: params.fallbackOfficerName || params.ticket.assignedOfficer,
  });

  if (freshCheck.valid && freshCheck.method) {
    return {
      ok: true,
      method: freshCheck.method,
      signerName: freshCheck.signerName,
      badgeId: freshCheck.badgeId,
      canvasDataUrl: freshCheck.canvasDataUrl,
      isFreshSignature: true,
    };
  }

  // Disputed/reopened cases or explicit clear actions require a fresh signature
  const requiresFresh =
    clearRequested ||
    params.ticket.status === 'DISPUTED_REOPENED' ||
    params.ticket.status === 'Disputed';

  if (!requiresFresh) {
    const existingCheck = validateOfficerSignatureInput({
      signatureDataUrl: params.ticket.inspectorSignatureUrl,
      typedOfficerName: params.ticket.signedByOfficer,
      typedBadgeId: params.ticket.signedOfficerBadgeId,
      typedConfirmed: Boolean(
        params.ticket.signatureMethod === 'typed_attestation' &&
          params.ticket.signedByOfficer &&
          params.ticket.signedOfficerBadgeId
      ),
      fallbackOfficerName: params.ticket.assignedOfficer,
    });
    if (existingCheck.valid && existingCheck.method) {
      return {
        ok: true,
        method: existingCheck.method,
        signerName: existingCheck.signerName,
        badgeId: existingCheck.badgeId,
        canvasDataUrl: existingCheck.canvasDataUrl,
        isFreshSignature: false,
      };
    }
  }

  return { ok: false, error: COMPULSORY_SIGNATURE_ERROR };
}

const VALID_TICKET_STATUSES: TicketStatus[] = [
  'Open',
  'Human Review',
  'In Progress',
  'Escalated',
  'Resolved',
  'RESOLVED',
  'AI_AUTO_CLOSED',
  'DISPUTED_REOPENED',
  'Disputed',
];

const VALID_AUDIT_ACTORS: AuditLogEntry['actor'][] = [
  'AI_SYSTEM',
  'OFFICER_CMD',
  'HUMAN_OFFICER',
  'CITIZEN_PORTAL',
  'CITIZEN',
];

async function filterPayloadForTable(
  tableName: string,
  payload: Record<string, unknown>
): Promise<Record<string, unknown>> {
  const defs = await getSupabaseSchemaDefinitions();
  const cols = defs[tableName]?.columns;
  if (!cols || cols.length === 0) return payload;
  const colSet = new Set(cols);
  return Object.fromEntries(Object.entries(payload).filter(([k]) => colSet.has(k)));
}

function mapSupabaseGrievanceToTicket(
  row: Record<string, unknown>,
  categoryMap?: Map<string, CategoryMasterRow>
): GrievanceTicket {
  const talukaVal = String(row.taluka ?? DEFAULT_LOCATION_NAME) as TalukaName;
  const taluka: TalukaName = NANDED_TALUKAS.includes(talukaVal)
    ? talukaVal
    : DEFAULT_LOCATION_NAME;
  const meta = TALUKA_METADATA[taluka];
  const categoryId = row.category_id ? String(row.category_id) : undefined;
  const activeCatFallback = !categoryMap
    ? new Map(getActiveCategoryMasterRows().map((c) => [c.id, c]))
    : null;
  const catMeta = categoryId
    ? (categoryMap?.get(categoryId) ?? activeCatFallback?.get(categoryId))
    : undefined;
  let effectivePolicyFallback: ReturnType<typeof resolveEffectivePolicy> | undefined;
  if (categoryId) {
    try {
      effectivePolicyFallback = resolveEffectivePolicy({ categoryId, taluka });
    } catch {
      effectivePolicyFallback = undefined;
    }
  }
  const slaDays = Number(
    row.sla_days ?? effectivePolicyFallback?.effectiveSlaDays ?? catMeta?.sla_days ?? 2
  );
  const precedents = Array.isArray(row.precedent_cases)
    ? (row.precedent_cases as HistoricalPrecedent[])
    : [];
  const statusStr = String(row.status ?? 'Open') as TicketStatus;
  const policyReason = row.policy_rule_applied ?? row.policy_gate_reason;
  const sensitiveFlag =
    parsePolicyBoolean(catMeta?.sensitive) === true ||
    parsePolicyBoolean(row.sensitive_flag) === true ||
    parsePolicyBoolean(effectivePolicyFallback?.sensitive) === true;
  const identityHiding =
    parsePolicyBoolean(catMeta?.identity_hiding) === true ||
    parsePolicyBoolean(effectivePolicyFallback?.identityHiding) === true;
  const identityMasked =
    parsePolicyBoolean(row.identity_masked) === true ||
    sensitiveFlag ||
    identityHiding ||
    String(row.citizen_contact ?? '') === 'REDACTED-IDENTITY-SHIELD';
  const autoResAllowed =
    parsePolicyBoolean(catMeta?.auto_resolution_allowed) === false ||
    parsePolicyBoolean(effectivePolicyFallback?.autoResolutionAllowed) === false
      ? false
      : parsePolicyBoolean(catMeta?.auto_resolution_allowed) ??
        effectivePolicyFallback?.autoResolutionAllowed;
  const resolvedPriority = (['Critical', 'High', 'Medium', 'Low'].includes(String(row.urgency))
    ? String(row.urgency)
    : 'Medium') as TicketPriority;
  const resolvedSlaDeadline = String(row.sla_due_at ?? new Date().toISOString());
  const resolvedSlaRisk = computeEffectiveSlaRisk({
    slaDeadline: resolvedSlaDeadline,
    status: statusStr,
  });
  const hrCheck = evaluateHumanReviewRequirement({
    sensitive: sensitiveFlag,
    identityHiding,
    identityMasked,
    autoResolutionAllowed: autoResAllowed,
    localRequireReview: effectivePolicyFallback?.localRequireReview,
    taluka,
    priority: resolvedPriority,
    slaRisk: resolvedSlaRisk,
    slaDeadline: resolvedSlaDeadline,
    complaintText: String(row.clean_description ?? row.raw_input ?? ''),
    visionVerificationNote:
      row.vision_verification_note || row.image_verification_note
        ? String(row.vision_verification_note ?? row.image_verification_note)
        : null,
    confidence: Number(row.confidence ?? 0.9),
    routingMode: row.routing_mode ? String(row.routing_mode) : null,
    status: statusStr,
    requiresHumanReview: row.requires_human_review,
    policyRuleApplied: policyReason ? String(policyReason) : null,
  });
  const routingMode = hrCheck.requiresHumanReview ? 'HUMAN_REVIEW' : 'AUTO_DISPATCH';

  const grievanceIdStr = String(row.grievance_id ?? row.id ?? '');
  const cachedSig = signatureRecordStore.get(grievanceIdStr);
  const cachedCoords = coordinateRecordStore.get(grievanceIdStr);
  const rawLat = row.lat !== undefined && row.lat !== null && row.lat !== '' ? Number(row.lat) : undefined;
  const rawLng = row.lng !== undefined && row.lng !== null && row.lng !== '' ? Number(row.lng) : undefined;
  const resolvedCoords = identityMasked
    ? { lat: meta.lat, lng: meta.lng }
    : isValidLatLng(rawLat, rawLng)
    ? { lat: Number((rawLat as number).toFixed(6)), lng: Number((rawLng as number).toFixed(6)) }
    : cachedCoords && isValidLatLng(cachedCoords.lat, cachedCoords.lng)
    ? cachedCoords
    : { lat: meta.lat, lng: meta.lng };

  return applyRuntimePolicyToTicket({
    id: grievanceIdStr,
    title: String(row.title ?? String(row.clean_description ?? row.raw_input ?? '').slice(0, 76)),
    description: String(row.clean_description ?? row.raw_input ?? ''),
    citizenName: identityMasked
      ? 'Protected Citizen (Identity Shield)'
      : String(row.citizen_name ?? 'Nanded Citizen'),
    citizenPhone: identityMasked
      ? 'REDACTED-IDENTITY-SHIELD'
      : String(row.citizen_contact ?? '+91 98XXX XXXXX'),
    taluka,
    wardOrVillage: identityMasked
      ? `${taluka} (Privacy Zone)`
      : String(row.locality ?? 'Central Ward'),
    lat: resolvedCoords.lat,
    lng: resolvedCoords.lng,
    categoryId,
    department: String(
      row.department ?? row.department_id ?? catMeta?.department ?? 'Water Supply & Sanitation'
    ),
    priority: (['Critical', 'High', 'Medium', 'Low'].includes(String(row.urgency))
      ? String(row.urgency)
      : 'Medium') as TicketPriority,
    sentiment: row.sentiment ? String(row.sentiment) : undefined,
    status: VALID_TICKET_STATUSES.includes(statusStr) ? statusStr : 'Open',
    routingMode,
    requiresHumanReview: hrCheck.requiresHumanReview,
    requires_human_review: hrCheck.requiresHumanReview,
    humanReviewReasons: hrCheck.reasons,
    identityMasked,
    identityHiding,
    sensitiveFlag,
    autoResolutionAllowed: autoResAllowed,
    localRequireReview: effectivePolicyFallback?.localRequireReview ?? null,
    assignedOfficer: String(row.assigned_officer ?? meta.nodalOfficer),
    slaHoursTotal: slaDays * 24,
    slaDays,
    slaDeadline: resolvedSlaDeadline,
    slaRisk: resolvedSlaRisk,
    supervisorAlert: row.supervisor_alert ? String(row.supervisor_alert) : null,
    createdAt: String(row.created_at ?? new Date().toISOString()),
    updatedAt: String(row.updated_at ?? row.created_at ?? new Date().toISOString()),
    clusterId: row.cluster_id ? String(row.cluster_id) : undefined,
    reportCount: Number(row.report_count ?? 1),
    aiSummary: String(policyReason ?? row.clean_description ?? ''),
    aiConfidence: Number(row.confidence ?? 0.9),
    policyRuleApplied: policyReason ? String(policyReason) : undefined,
    langfuseTraceUrl: row.langfuse_trace_url ? String(row.langfuse_trace_url) : null,
    precedentCases: precedents,
    beforePhotoUrl:
      row.before_photo_url || row.before_image_url
        ? String(row.before_photo_url ?? row.before_image_url)
        : null,
    afterPhotoUrl:
      row.after_photo_url || row.after_image_url
        ? String(row.after_photo_url ?? row.after_image_url)
        : null,
    visionVerificationNote:
      row.vision_verification_note || row.image_verification_note
        ? String(row.vision_verification_note ?? row.image_verification_note)
        : null,
    citizenConfirmedResolution: Boolean(row.citizen_confirmed_resolution),
    disputeReason: row.dispute_reason ? String(row.dispute_reason) : undefined,
    resolutionNotes:
      row.resolution_notes || row.resolution_note
        ? String(row.resolution_notes ?? row.resolution_note)
        : undefined,
    inspectorSignatureUrl: row.inspector_signature_url
      ? String(row.inspector_signature_url)
      : cachedSig?.inspectorSignatureUrl ?? null,
    signatureLedgerToken: row.signature_ledger_token
      ? String(row.signature_ledger_token)
      : cachedSig?.signatureLedgerToken ?? null,
    signedByOfficer: row.signed_by_officer
      ? String(row.signed_by_officer)
      : cachedSig?.signedByOfficer ?? null,
    signedOfficerBadgeId: cachedSig?.signedOfficerBadgeId ?? null,
    signatureMethod: cachedSig?.signatureMethod ?? (row.inspector_signature_url || cachedSig?.inspectorSignatureUrl ? 'canvas' : null),
    signedAt: row.signed_at ? String(row.signed_at) : cachedSig?.signedAt ?? null,
    disputeHistory: [],
  });
}

function mapSupabaseAuditRow(row: Record<string, unknown>): AuditLogEntry {
  const actorStr = String(row.actor ?? 'AI_SYSTEM') as AuditLogEntry['actor'];
  return {
    id: String(row.id ?? `AUD-${Math.random().toString(36).slice(2, 7)}`),
    timestamp: String(row.created_at ?? new Date().toISOString()),
    actor: VALID_AUDIT_ACTORS.includes(actorStr) ? actorStr : 'AI_SYSTEM',
    action: String(row.action ?? 'SYSTEM_EVENT'),
    ticketId: row.grievance_id ? String(row.grievance_id) : undefined,
    taluka: row.taluka ? String(row.taluka) : undefined,
    details: String(row.reasoning ?? ''),
    reasoning: row.reasoning ? String(row.reasoning) : undefined,
    policyRuleApplied: row.policy_rule_applied ? String(row.policy_rule_applied) : undefined,
    confidence:
      row.confidence !== null && row.confidence !== undefined
        ? Number(row.confidence)
        : undefined,
    langfuseTraceUrl: row.langfuse_trace_url ? String(row.langfuse_trace_url) : undefined,
    latencyMs:
      row.latency_ms !== null && row.latency_ms !== undefined
        ? Number(row.latency_ms)
        : undefined,
    model: row.model ? String(row.model) : undefined,
  };
}

function buildClustersFromTickets(ticketsList: GrievanceTicket[]): DuplicateCluster[] {
  const grouped = new Map<string, GrievanceTicket[]>();
  for (const t of ticketsList) {
    if (!t.clusterId) continue;
    const arr = grouped.get(t.clusterId) ?? [];
    arr.push(t);
    grouped.set(t.clusterId, arr);
  }

  const clusters: DuplicateCluster[] = [];
  for (const [clusterId, items] of grouped.entries()) {
    const maxReportCount = Math.max(...items.map((i) => i.reportCount ?? 1), items.length);
    if (maxReportCount < 2 && items.length < 2) continue;

    const anchor = items[0];
    const allResolved = items.every((i) => isResolvedStatus(i.status));
    const anyInProgress = items.some((i) => i.status === 'In Progress');

    clusters.push({
      id: clusterId,
      title: `${anchor.department} Incident Cluster — ${anchor.taluka}`,
      taluka: anchor.taluka,
      department: String(anchor.department),
      ticketIds: items.map((i) => i.id),
      reportCount: maxReportCount,
      rootCauseSummary: `${items.length} corroborated citizen grievances (cluster report_count=${maxReportCount}) within 72h in ${anchor.taluka} sharing >=0.82 cosine vector similarity.`,
      recommendedAction: `Dispatch unified field team under ${anchor.assignedOfficer}.`,
      severity: items.some((i) => i.priority === 'Critical') ? 'Critical' : 'High',
      mergedStatus: allResolved ? 'Resolved' : anyInProgress ? 'Dispatched' : 'Active',
      detectedAt: anchor.createdAt,
    });
  }
  return clusters;
}

async function startServer() {
  initLangfuseOtel();
  const app = express();
  app.set('trust proxy', 1);

  const ALLOWED_ORIGINS = new Set([
    'https://surajya-ai.onrender.com',
    'https://surajyaai.onrender.com',
  ]);
  app.use((req: Request, res: Response, next: NextFunction) => {
    const origin = req.headers.origin;
    if (
      origin &&
      (ALLOWED_ORIGINS.has(origin) ||
        /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i.test(origin) ||
        /^https:\/\/[a-z0-9-]+\.run\.app$/i.test(origin))
    ) {
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Vary', 'Origin');
      res.setHeader('Access-Control-Allow-Credentials', 'true');
      res.setHeader('Access-Control-Allow-Methods', 'GET,POST,PATCH,PUT,DELETE,OPTIONS');
      res.setHeader(
        'Access-Control-Allow-Headers',
        'Content-Type,Authorization,X-Requested-With,X-Idempotency-Key'
      );
    }
    if (req.method === 'OPTIONS') {
      return res.status(204).end();
    }
    return next();
  });

  app.use(express.json({ limit: '15mb' }));

  registerOpenCaseAdapter({
    listFallbackTickets: () => fallbackTickets,
    onCaseUpdated: (ticketId, patch) => {
      const idx = fallbackTickets.findIndex((t) => t.id === ticketId);
      if (idx >= 0) {
        fallbackTickets[idx] = applyRuntimePolicyToTicket({
          ...fallbackTickets[idx],
          ...patch,
        });
      }
    },
    onStateSync: (payload) => broadcastEvent('state_sync', payload),
  });

  // SSE stream for Live AI Trace & Webhook Feed
  app.get('/api/trace/stream', (req: Request, res: Response) => {
    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders?.();

    sseClients.add(res);
    res.write(`event: connected\ndata: ${JSON.stringify({ ok: true })}\n\n`);

    const keepAlive = setInterval(() => {
      try {
        res.write(': keepalive\n\n');
      } catch {
        clearInterval(keepAlive);
        sseClients.delete(res);
      }
    }, 25000);

    req.on('close', () => {
      clearInterval(keepAlive);
      sseClients.delete(res);
    });
  });

  // Live workspace state (reads Supabase when configured + active replacement policy snapshot)
  app.get('/api/state', async (_req: Request, res: Response) => {
    await ensureBootstrappedFromSupabase();
    const activeSnapshot = getActivePolicySnapshot();
    const activeCategories = getActiveCategoryMasterRows();
    const supabase = getSupabaseAdminOptional();

    const integrationStatus: IntegrationStatus = {
      geminiConfigured: isGeminiConfigured(),
      supabaseConfigured: isSupabaseConfigured(),
      langfuseConfigured: isLangfuseConfigured(),
      categoryCount: activeCategories.length,
      departmentCount: activeSnapshot.departments.length,
      historicalCount: 0,
      activeGrievanceCount: fallbackTickets.length,
      activePolicyVersion: activeSnapshot.versionName,
      localRuleCount: activeSnapshot.localRules.length,
      fieldCount: activeSnapshot.fields.length,
      supabaseKeyRole: getSupabaseKeyRole(),
      supabaseHealthError: null,
    };

    if (!supabase) {
      return res.json({
        tickets: fallbackTickets,
        clusters: fallbackClusters,
        auditLogs: fallbackAudits,
        traces,
        categories: activeCategories,
        dispatches: [] as SimulatedDispatch[],
        talukas: TALUKA_METADATA,
        integrationStatus,
      });
    }

    try {
      const [
        grievancesRes,
        auditsRes,
        categoriesRes,
        dispatchesRes,
        historyCountRes,
        deptCountRes,
      ] = await Promise.all([
        supabase
          .from('active_grievances')
          .select('*')
          .order('created_at', { ascending: false })
          .limit(200),
        supabase
          .from('audit_logs')
          .select('*')
          .order('created_at', { ascending: false })
          .limit(100),
        supabase.from('grievance_category_master').select('*'),
        supabase
          .from('simulated_dispatches')
          .select('*')
          .order('created_at', { ascending: false })
          .limit(400),
        supabase
          .from('mock_grievance_history')
          .select('*', { count: 'exact' })
          .limit(1),
        supabase
          .from('department_directory')
          .select('*', { count: 'exact' })
          .limit(1),
      ]);

      const queryErr =
        grievancesRes.error ||
        categoriesRes.error ||
        historyCountRes.error ||
        deptCountRes.error;
      if (queryErr) {
        const isPermDenied = queryErr.message.toLowerCase().includes('permission denied');
        if (
          isPermDenied &&
          (integrationStatus.supabaseKeyRole === 'anon_publishable' ||
            integrationStatus.supabaseKeyRole === 'anon')
        ) {
          integrationStatus.supabaseHealthError = `SUPABASE_SERVICE_ROLE_KEY is set to a publishable/anon key (${integrationStatus.supabaseKeyRole}) instead of a service_role / sb_secret_ key (${queryErr.message})`;
        } else if (isPermDenied) {
          integrationStatus.supabaseHealthError = `${queryErr.message} (Run GRANT ALL ON ALL TABLES IN SCHEMA public TO service_role in Supabase SQL Editor)`;
        } else {
          integrationStatus.supabaseHealthError = queryErr.message;
        }
      }

      const dbCategories: CategoryMasterRow[] = (
        (categoriesRes.data as Record<string, unknown>[] | null) ?? []
      ).map((row) => ({
        id: String(row.id ?? row.category_id ?? ''),
        category_name: String(
          row.category_name ??
            row.name ??
            (row.category && row.subcategory
              ? `${String(row.category)} — ${String(row.subcategory)}`
              : row.category ?? row.subcategory ?? '')
        ),
        department: String(
          row.department ?? row.responsible_department ?? row.responsible_department_id ?? ''
        ),
        sla_days: Number(row.sla_days ?? 2),
        sensitive: parsePolicyBoolean(row.sensitive) === true,
        identity_hiding: parsePolicyBoolean(row.identity_hiding) === true,
        auto_resolution_allowed:
          row.auto_resolution_allowed === undefined || row.auto_resolution_allowed === null
            ? true
            : parsePolicyBoolean(row.auto_resolution_allowed) ?? true,
      }));

      // Map historical tickets against DB fallback first, then override with exact active snapshot definitions
      const categoryMap = new Map(dbCategories.map((c) => [c.id, c]));
      for (const ac of activeCategories) {
        categoryMap.set(ac.id, ac);
      }

      const liveDispatches =
        (dispatchesRes.data as SimulatedDispatch[] | null) ?? [];
      hydrateCoordinatesFromDispatches(
        liveDispatches as unknown as Array<Record<string, unknown>>
      );
      coordsHydratedFromDispatches = true;

      const liveTickets = ((grievancesRes.data as Record<string, unknown>[] | null) ?? []).map(
        (row) => mapSupabaseGrievanceToTicket(row, categoryMap)
      );
      const liveAudits = ((auditsRes.data as Record<string, unknown>[] | null) ?? []).map(
        mapSupabaseAuditRow
      );

      integrationStatus.categoryCount = activeCategories.length;
      integrationStatus.departmentCount = activeSnapshot.departments.length;
      integrationStatus.historicalCount = historyCountRes.count ?? 0;
      integrationStatus.activeGrievanceCount = liveTickets.length;

      return res.json({
        tickets: liveTickets,
        clusters: buildClustersFromTickets(liveTickets),
        auditLogs: liveAudits,
        traces,
        categories: activeCategories,
        dispatches: liveDispatches,
        talukas: TALUKA_METADATA,
        integrationStatus,
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Supabase state fetch failed.';
      console.error('[GET /api/state]', message);
      integrationStatus.supabaseHealthError = message;
      return res.status(502).json({ error: message, integrationStatus });
    }
  });

  app.get('/api/health', async (_req: Request, res: Response) => {
    const supabase = getSupabaseAdminOptional();
    if (!supabase) {
      return res.json({
        supabaseConfigured: false,
        supabaseConnected: false,
        geminiConfigured: isGeminiConfigured(),
        langfuseConfigured: isLangfuseConfigured(),
        counts: {
          mock_grievance_history: 0,
          grievance_category_master: 0,
          department_directory: 0,
          active_grievances: fallbackTickets.length,
        },
        error: 'Missing SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY',
      });
    }

    try {
      const [histRes, catRes, deptRes, activeRes, tableSchemas] = await Promise.all([
        supabase.from('mock_grievance_history').select('*', { count: 'exact' }).limit(1),
        supabase.from('grievance_category_master').select('*', { count: 'exact' }).limit(1),
        supabase.from('department_directory').select('*', { count: 'exact' }).limit(1),
        supabase.from('active_grievances').select('*', { count: 'exact' }).limit(1),
        getSupabaseSchemaDefinitions(true),
      ]);
      const err = histRes.error || catRes.error || deptRes.error || activeRes.error;
      const keyRole = getSupabaseKeyRole();
      const formattedErr = err
        ? err.message.toLowerCase().includes('permission denied')
          ? keyRole === 'anon_publishable' || keyRole === 'anon'
            ? `SUPABASE_SERVICE_ROLE_KEY is set to a publishable/anon key (${keyRole}) instead of a service_role / sb_secret_ key (${err.message})`
            : `${err.message} — Run GRANT ALL ON ALL TABLES IN SCHEMA public TO service_role in Supabase SQL Editor.`
          : err.message
        : null;
      return res.json({
        supabaseConfigured: true,
        supabaseConnected: !err,
        keyRole,
        geminiConfigured: isGeminiConfigured(),
        langfuseConfigured: isLangfuseConfigured(),
        counts: {
          mock_grievance_history: histRes.count ?? 0,
          grievance_category_master: catRes.count ?? 0,
          department_directory: deptRes.count ?? 0,
          active_grievances: activeRes.count ?? 0,
        },
        tableSchemas,
        error: formattedErr,
      });
    } catch (err) {
      return res.status(502).json({
        supabaseConfigured: true,
        supabaseConnected: false,
        error: err instanceof Error ? err.message : 'Supabase health check failed',
      });
    }
  });

  app.get('/api/categories', async (_req: Request, res: Response) => {
    try {
      const categories = await fetchLiveCategories();
      return res.json({ categories });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Failed to fetch categories.';
      return res.status(503).json({ error: message });
    }
  });

  // ==========================================================================
  // 1. Seed Endpoint: POST /api/admin/seed-history & GET /api/admin/seed-status
  // ==========================================================================
  app.get('/api/admin/seed-status', (_req: Request, res: Response) => {
    return res.json(seedStatus);
  });

  app.post(
    '/api/admin/seed-history',
    upload.single('file'),
    async (req: Request, res: Response) => {
      const uploadedName = req.file?.originalname || sanitizeString(req.body?.fileName, 200);
      if (isBlockedPolicyCasesFilename(uploadedName)) {
        return res.status(400).json({
          error:
            'Blocked: policy_cases.csv cannot be imported into historical RAG memory. Original 800 mock_grievance_history rows remain untouched.',
        });
      }

      req.setTimeout?.(0);
      res.setTimeout?.(0);
      seedStatus.inProgress = true;
      seedStatus.processedRows = 0;
      seedStatus.totalRows = 0;
      seedStatus.insertedRows = 0;
      seedStatus.batchesProcessed = 0;

      try {
        let csvBuffer: Buffer | null = req.file?.buffer ?? null;
        if (!csvBuffer && typeof req.body?.csvText === 'string' && req.body.csvText.trim()) {
          csvBuffer = Buffer.from(req.body.csvText, 'utf8');
        }
        const rows = Array.isArray(req.body?.rows) ? req.body.rows : undefined;

        const result = await runSeedHistoryWorkflow(
          { csvBuffer, rows, fileName: uploadedName || null },
          (t) => pushTrace(t),
          (progress) => {
            seedStatus.processedRows = progress.processedRows;
            seedStatus.totalRows = progress.totalRows;
            seedStatus.insertedRows = progress.insertedRows;
            seedStatus.batchesProcessed = progress.batchesProcessed;
            broadcastEvent('seed_progress', { ...seedStatus });
          }
        );

        const supabase = getSupabaseAdminOptional();
        let totalInDb = result.inserted;
        if (supabase) {
          const { count } = await supabase
            .from('mock_grievance_history')
            .select('*', { count: 'exact', head: true });
          if (count !== null && count !== undefined) {
            totalInDb = count;
          }
        }

        broadcastEvent('state_sync', { seeded: result.inserted });
        return res.json({
          ok: true,
          skipped: result.skippedExisting,
          totalInDb,
          ...result,
          inserted: result.inserted,
        });
      } catch (err) {
        const message = err instanceof Error ? err.message : 'Seed workflow failed.';
        console.error('[POST /api/admin/seed-history]', message);
        const statusCode = message.toLowerCase().includes('blocked:') ? 400 : 500;
        return res.status(statusCode).json({ error: message });
      } finally {
        seedStatus.inProgress = false;
        broadcastEvent('seed_progress', { ...seedStatus });
      }
    }
  );

  // ==========================================================================
  // 2. Multilingual Voice, Text & Vision Intake: POST /api/intake/parse
  // ==========================================================================
  app.post(
    '/api/intake/parse',
    upload.single('audio'),
    async (req: Request, res: Response) => {
      try {
        const text = sanitizeString(req.body?.text, 2400);
        const language = sanitizeString(req.body?.language, 30) || 'Auto';
        let audioBuffer: Buffer | undefined = req.file?.buffer;
        let audioMimeType: string | undefined = req.file?.mimetype;

        if (!audioBuffer && typeof req.body?.audioBase64 === 'string' && req.body.audioBase64) {
          const base64Clean = req.body.audioBase64.replace(/^data:audio\/[a-z0-9.+-]+;base64,/i, '');
          audioBuffer = Buffer.from(base64Clean, 'base64');
          audioMimeType = sanitizeString(req.body?.mimeType, 40) || 'audio/webm';
        }

        const rawImageInput = req.body?.imageDataUrl ?? req.body?.beforePhotoData;
        const imageDataUrl = rawImageInput ? validateImageDataUrl(rawImageInput) : null;
        if (rawImageInput && !imageDataUrl) {
          return res
            .status(400)
            .json({ error: 'Before Issue Photo must be PNG, JPEG, or WebP under 8 MB.' });
        }

        if (!text && (!audioBuffer || audioBuffer.length === 0) && !imageDataUrl) {
          return res.status(400).json({
            error: 'Provide grievance text, a voice recording, or a Before Issue Photo.',
          });
        }

        const result = await runMultilingualIntakeParse({
          text,
          language,
          audioBuffer,
          audioMimeType,
          imageDataUrl,
          emitTrace: (t) => pushTrace(t),
        });

        const securityGuard = scanForPromptInjection({
          complaintText: text || result.draft?.clean_description || '',
          retrievedText: '',
        });

        if (securityGuard.flagged) {
          pushTrace({
            stage: 'POLICY_GATEKEEPER',
            title: `Injection Guard Blocked ${securityGuard.matchedPatterns.length} Pattern(s) on Intake`,
            endpoint: 'POST /api/intake/parse',
            status: 'warning',
            durationMs: 2,
            payload: {
              extension: 'EXT-02',
              riskLevel: securityGuard.riskLevel,
              blockedActions: securityGuard.blockedActions,
              blockedReasons: securityGuard.blockedReasons,
              routedDepartmentHint: securityGuard.routedDepartmentHint,
              maskedIdentity: securityGuard.maskedIdentity,
              sanitizedComplaintPreview: securityGuard.sanitizedComplaintPreview,
              guardrails: securityGuard.guardrails,
            },
          });
        }

        return res.json({ ...result, securityGuard });
      } catch (err) {
        const message = err instanceof Error ? err.message : 'Intake parsing failed.';
        console.error('[POST /api/intake/parse]', message);
        return res.status(502).json({ error: message });
      }
    }
  );

  // ==========================================================================
  // 2A. Standalone Before-Issue Computer Vision Scan: POST /api/intake/vision
  // ==========================================================================
  app.post(
    '/api/intake/vision',
    upload.single('photo'),
    async (req: Request, res: Response) => {
      try {
        const language = sanitizeString(req.body?.language, 30) || 'English';
        let imageDataUrl: string | null = null;

        if (req.file?.buffer) {
          const mime = req.file.mimetype.toLowerCase();
          if (!['image/jpeg', 'image/jpg', 'image/png', 'image/webp'].includes(mime)) {
            return res.status(400).json({ error: 'Photo must be PNG, JPEG, or WebP.' });
          }
          if (req.file.buffer.length > 6 * 1024 * 1024) {
            return res.status(400).json({ error: 'Photo must be 6 MB or smaller.' });
          }
          const normalizedMime = mime === 'image/jpg' ? 'image/jpeg' : mime;
          imageDataUrl = `data:${normalizedMime};base64,${req.file.buffer.toString('base64')}`;
        } else if (req.body?.imageDataUrl ?? req.body?.beforePhotoData) {
          imageDataUrl = validateImageDataUrl(
            req.body?.imageDataUrl ?? req.body?.beforePhotoData
          );
        }

        if (!imageDataUrl) {
          return res
            .status(400)
            .json({ error: 'Valid PNG, JPEG, or WebP photo is required for vision analysis.' });
        }

        if (!isGeminiConfigured()) {
          return res
            .status(503)
            .json({ error: 'GEMINI_API_KEY is required for Computer Vision inspection.' });
        }

        const vision = await runBeforePhotoVisionAnalysis({
          imageDataUrl,
          language,
          emitTrace: (t) => pushTrace(t),
        });

        return res.json({ vision });
      } catch (err) {
        const message = err instanceof Error ? err.message : 'Vision inspection failed.';
        console.error('[POST /api/intake/vision]', message);
        return res.status(502).json({ error: message });
      }
    }
  );

  // ==========================================================================
  // 2B. Multilingual Voice, Text & Vision Chatbot: POST /api/chatbot
  // ==========================================================================
  app.post(
    '/api/chatbot',
    upload.fields([
      { name: 'audio', maxCount: 1 },
      { name: 'photo', maxCount: 1 },
    ]),
    async (req: Request, res: Response) => {
      try {
        const message = sanitizeString(req.body?.message, 2400);
        const langRaw = sanitizeString(req.body?.language, 30);
        const language: IntakeLanguage =
          langRaw === 'हिंदी' || langRaw === 'मराठी' || langRaw === 'English'
            ? langRaw
            : 'English';

        let rawHistory: unknown = req.body?.history;
        if (typeof rawHistory === 'string') {
          try {
            rawHistory = JSON.parse(rawHistory);
          } catch {
            rawHistory = [];
          }
        }
        const history: ChatbotHistoryItem[] = Array.isArray(rawHistory)
          ? rawHistory
              .slice(-10)
              .filter(
                (item): item is Record<string, unknown> =>
                  Boolean(item) && typeof item === 'object'
              )
              .map((item) => ({
                role: (item.role === 'assistant' ? 'assistant' : 'user') as 'user' | 'assistant',
                text: sanitizeString(item.text, 1200),
              }))
              .filter((item) => item.text.length > 0)
          : [];

        const uploadedFiles = req.files as
          | Record<string, Express.Multer.File[]>
          | undefined;
        const audioFile = uploadedFiles?.audio?.[0];
        const photoFile = uploadedFiles?.photo?.[0];

        const audioBuffer: Buffer | undefined = audioFile?.buffer;
        let audioMimeType: string | undefined = audioFile?.mimetype;
        if (audioBuffer && audioBuffer.length > 0) {
          const cleanMime = String(audioMimeType || 'audio/webm')
            .split(';')[0]
            .trim()
            .toLowerCase();
          if (
            ![
              'audio/webm',
              'video/webm',
              'audio/mp4',
              'audio/mpeg',
              'audio/mp3',
              'audio/wav',
              'audio/ogg',
              'audio/aac',
            ].includes(cleanMime)
          ) {
            return res
              .status(400)
              .json({ error: 'Unsupported audio format. Use WebM, MP4, MP3, WAV, or OGG.' });
          }
          audioMimeType = cleanMime === 'video/webm' ? 'audio/webm' : cleanMime;
        }

        let imageBuffer: Buffer | undefined;
        let imageMimeType: string | undefined;
        if (photoFile?.buffer && photoFile.buffer.length > 0) {
          const cleanImgMime = String(photoFile.mimetype || '').toLowerCase();
          if (!['image/jpeg', 'image/jpg', 'image/png', 'image/webp'].includes(cleanImgMime)) {
            return res.status(400).json({ error: 'Photo must be PNG, JPEG, or WebP.' });
          }
          imageBuffer = photoFile.buffer;
          imageMimeType = cleanImgMime === 'image/jpg' ? 'image/jpeg' : cleanImgMime;
        } else if (req.body?.imageDataUrl) {
          const validDataUrl = validateImageDataUrl(req.body.imageDataUrl);
          if (!validDataUrl) {
            return res
              .status(400)
              .json({ error: 'Invalid photo format or size (>8MB).' });
          }
          const match = validDataUrl.match(/^data:(image\/(?:jpeg|png|webp));base64,(.+)$/i);
          if (match) {
            imageMimeType = match[1].toLowerCase();
            imageBuffer = Buffer.from(match[2], 'base64');
          }
        }

        if (
          !message &&
          (!audioBuffer || audioBuffer.length === 0) &&
          (!imageBuffer || imageBuffer.length === 0)
        ) {
          return res.status(400).json({
            error: 'Please type a message, record a voice clip, or click/attach a problem photo.',
          });
        }

        const supabase = getSupabaseAdminOptional();
        let categories: CategoryMasterRow[] = [];
        let liveTickets: GrievanceTicket[] = [];

        if (supabase) {
          try {
            categories = await fetchLiveCategories();
          } catch {
            categories = [];
          }
          const categoryMap = new Map(categories.map((c) => [c.id, c]));
          if (!coordsHydratedFromDispatches) {
            const { data: dispatchCoordRows } = await supabase
              .from('simulated_dispatches')
              .select('grievance_id,payload')
              .order('created_at', { ascending: false })
              .limit(400);
            if (dispatchCoordRows) {
              hydrateCoordinatesFromDispatches(
                dispatchCoordRows as Array<Record<string, unknown>>
              );
              coordsHydratedFromDispatches = true;
            }
          }
          const { data: grievancesRows, error: gErr } = await supabase
            .from('active_grievances')
            .select('*')
            .order('created_at', { ascending: false })
            .limit(100);
          if (!gErr && grievancesRows) {
            liveTickets = (grievancesRows as Record<string, unknown>[]).map((row) =>
              mapSupabaseGrievanceToTicket(row, categoryMap)
            );
          } else {
            liveTickets = fallbackTickets;
          }
        } else {
          liveTickets = fallbackTickets;
        }

        if (categories.length === 0) {
          categories = await fetchLiveCategories();
        }

        const result = await runCivicChatbotTurn({
          message,
          language,
          history,
          audioBuffer,
          audioMimeType,
          imageBuffer,
          imageMimeType,
          categories,
          tickets: liveTickets,
          talukas: TALUKA_METADATA,
        });

        let matchedTickets: GrievanceTicket[] = [];
        if (result.intent === 'TRACK_COMPLAINT') {
          const idFromTranscriptMatch = result.userTranscript.match(/SRJ-\d{4}-\d{3,6}/i);
          const candidateId = (
            result.trackingTicketId ||
            idFromTranscriptMatch?.[0] ||
            ''
          ).toLowerCase();

          if (candidateId) {
            matchedTickets = liveTickets.filter(
              (tk) =>
                tk.id.toLowerCase() === candidateId ||
                tk.id.toLowerCase().includes(candidateId) ||
                candidateId.includes(tk.id.toLowerCase())
            );
          }

          if (matchedTickets.length === 0) {
            const genericWords = new Set([
              'complaint',
              'complaints',
              'grievance',
              'grievances',
              'ticket',
              'tickets',
              'status',
              'track',
              'active',
              'resolved',
              'disputed',
              'show',
              'list',
              'all',
              'check',
              'my',
            ]);
            const kwTokens = result.trackingKeywords
              .toLowerCase()
              .split(/[\s,;]+/)
              .filter((w) => w.length >= 3 && !genericWords.has(w));

            const statusFiltered = liveTickets.filter((tk) => {
              if (result.trackingStatusFilter === 'ACTIVE' && isResolvedStatus(tk.status)) {
                return false;
              }
              if (result.trackingStatusFilter === 'RESOLVED' && !isResolvedStatus(tk.status)) {
                return false;
              }
              if (result.trackingStatusFilter === 'DISPUTED' && !isDisputedStatus(tk.status)) {
                return false;
              }
              return true;
            });

            if (kwTokens.length > 0 && !candidateId) {
              const kwMatched = statusFiltered.filter((tk) => {
                const haystack = `${tk.id} ${tk.title} ${tk.description} ${tk.taluka} ${tk.department} ${tk.assignedOfficer}`.toLowerCase();
                return kwTokens.some((tok) => haystack.includes(tok));
              });
              matchedTickets = kwMatched.length > 0 ? kwMatched : statusFiltered;
            } else if (!candidateId) {
              matchedTickets = statusFiltered;
            }
          }

          matchedTickets = matchedTickets.slice(0, 5).map((tk) => {
            const compactBase = {
              ...tk,
              beforePhotoUrl:
                tk.beforePhotoUrl && tk.beforePhotoUrl.startsWith('data:')
                  ? null
                  : tk.beforePhotoUrl,
              afterPhotoUrl:
                tk.afterPhotoUrl && tk.afterPhotoUrl.startsWith('data:')
                  ? null
                  : tk.afterPhotoUrl,
              inspectorSignatureUrl:
                tk.inspectorSignatureUrl && tk.inspectorSignatureUrl.startsWith('data:')
                  ? null
                  : tk.inspectorSignatureUrl,
            };
            return tk.identityMasked || tk.sensitiveFlag
              ? {
                  ...compactBase,
                  identityMasked: true,
                  citizenName: 'Protected Citizen (Identity Shield)',
                  citizenPhone: 'REDACTED-IDENTITY-SHIELD',
                  wardOrVillage: `${tk.taluka} (Privacy Zone)`,
                }
              : compactBase;
          });
        }

        pushTrace({
          stage: 'INTAKE_TRIAGE',
          title: `Surajya Sathi Chatbot (${result.intent} · ${result.detectedLanguage})`,
          endpoint: 'POST /api/chatbot · gemini-3.5-flash-lite',
          status: 'completed',
          durationMs: result.durationMs,
          payload: {
            intent: result.intent,
            detectedLanguage: result.detectedLanguage,
            hasDraft: Boolean(result.complaintDraft),
            matchedTicketCount: matchedTickets.length,
          },
        });

        return res.json({
          userTranscript: result.userTranscript,
          detectedLanguage: result.detectedLanguage,
          intent: result.intent,
          replyText: result.replyText,
          complaintDraft: result.complaintDraft,
          needsMoreDetails: result.needsMoreDetails,
          matchedTickets,
          durationMs: result.durationMs,
        });
      } catch (err) {
        const message = err instanceof Error ? err.message : 'Chatbot request failed.';
        console.error('[POST /api/chatbot]', message);
        return res.status(502).json({ error: message });
      }
    }
  );

  // ==========================================================================
  // 3. Autonomous Multi-Agent Submission Pipeline: POST /api/grievances
  // ==========================================================================
  app.post('/api/grievances', async (req: Request, res: Response) => {
    try {
      const clean_description = sanitizeString(req.body?.clean_description, 2000);
      const category_id = sanitizeString(req.body?.category_id, 100);
      const talukaRaw = sanitizeString(req.body?.taluka, 120) as TalukaName;
      const locality = sanitizeString(req.body?.locality, 200) || 'Central Locality';
      const parsedLat = req.body?.lat !== undefined && req.body?.lat !== null && req.body?.lat !== ''
        ? Number(req.body.lat)
        : undefined;
      const parsedLng = req.body?.lng !== undefined && req.body?.lng !== null && req.body?.lng !== ''
        ? Number(req.body.lng)
        : undefined;
      const hasValidCoords = isValidLatLng(parsedLat, parsedLng);
      const urgencyRaw = sanitizeString(req.body?.urgency, 20) as TicketPriority;
      const sentiment = sanitizeString(req.body?.sentiment, 40) || 'Neutral';
      const confidence = Math.min(0.99, Math.max(0.1, Number(req.body?.confidence) || 0.9));
      const citizen_name = sanitizeString(req.body?.citizen_name, 120);
      const citizen_contact = sanitizeString(req.body?.citizen_contact, 60);
      const answers_json = req.body?.answers_json ?? req.body?.answersJson;
      const rawCreatedAt = sanitizeString(req.body?.created_at ?? req.body?.createdAt, 60);
      const created_at =
        rawCreatedAt && Number.isFinite(Date.parse(rawCreatedAt))
          ? new Date(rawCreatedAt).toISOString()
          : undefined;
      const idempotency_key = sanitizeString(
        req.body?.idempotency_key ?? req.headers['x-idempotency-key'],
        140
      );
      const before_photo_url = req.body?.before_photo_data
        ? validateImageDataUrl(req.body.before_photo_data)
        : null;

      if (req.body?.before_photo_data && !before_photo_url) {
        return res
          .status(400)
          .json({ error: 'Invalid Before Issue Photo format or size (>6MB).' });
      }

      if (!clean_description || !category_id) {
        return res
          .status(400)
          .json({ error: 'clean_description and category_id are required.' });
      }

      const taluka: TalukaName = NANDED_TALUKAS.includes(talukaRaw)
        ? talukaRaw
        : DEFAULT_LOCATION_NAME;
      const urgency: TicketPriority = ['Critical', 'High', 'Medium', 'Low'].includes(urgencyRaw)
        ? urgencyRaw
        : 'Medium';

      const pipelineOutput = await runAutonomousGrievancePipeline({
        clean_description,
        category_id,
        taluka,
        locality,
        lat: hasValidCoords ? parsedLat : undefined,
        lng: hasValidCoords ? parsedLng : undefined,
        urgency,
        sentiment,
        confidence,
        citizen_name,
        citizen_contact,
        before_photo_url,
        answers_json,
        created_at,
        idempotency_key: idempotency_key || undefined,
        port: PORT,
        emitTrace: (t) => pushTrace(t),
      });

      const rawGrievance = pipelineOutput.grievance as Record<string, unknown>;
      const activeCats = getActiveCategoryMasterRows();
      const catMap = new Map(activeCats.map((c) => [c.id, c]));
      const ticket = mapSupabaseGrievanceToTicket(rawGrievance, catMap);

      const gId = ticket.id;
      if (gId && !ticket.identityMasked && !ticket.sensitiveFlag && isValidLatLng(ticket.lat, ticket.lng)) {
        coordinateRecordStore.set(gId, {
          lat: Number(ticket.lat.toFixed(6)),
          lng: Number(ticket.lng.toFixed(6)),
        });
      }

      const isReplay = Boolean((pipelineOutput as { idempotentReplay?: boolean }).idempotentReplay);
      if (!isReplay && !isSupabaseConfigured()) {
        if (!fallbackTickets.some((t) => t.id === ticket.id)) {
          fallbackTickets.unshift(ticket);
        }
        if (pipelineOutput.auditLog) {
          fallbackAudits.unshift(mapSupabaseAuditRow(pipelineOutput.auditLog as Record<string, unknown>));
        }
      }

      if (!isReplay && pipelineOutput.auditLog) {
        broadcastEvent(
          'audit',
          mapSupabaseAuditRow(pipelineOutput.auditLog as Record<string, unknown>)
        );
      }
      broadcastEvent('state_sync', { grievanceId: ticket.id });

      const retrievedTextBlob = Array.isArray(pipelineOutput.precedentCases)
        ? pipelineOutput.precedentCases
            .map((p: HistoricalPrecedent) => `${p.clean_description || ''} ${p.resolution_summary || ''}`)
            .join('\n')
        : '';

      const securityGuard = scanForPromptInjection({
        complaintText: clean_description,
        retrievedText: retrievedTextBlob,
        citizenName: citizen_name,
        citizenPhone: citizen_contact,
      });

      if (securityGuard.flagged) {
        pushTrace({
          stage: 'POLICY_GATEKEEPER',
          title: `EXT-02 Guard Blocked Unauthorized Action (${ticket.id})`,
          endpoint: 'POST /api/grievances',
          status: 'warning',
          durationMs: 3,
          payload: {
            extension: 'EXT-02',
            grievanceId: ticket.id,
            riskLevel: securityGuard.riskLevel,
            blockedActions: securityGuard.blockedActions,
            blockedReasons: securityGuard.blockedReasons,
            routedDepartment: ticket.department,
            ticketStatus: ticket.status,
            maskedIdentity: securityGuard.maskedIdentity,
            sanitizedComplaintPreview: securityGuard.sanitizedComplaintPreview,
            guardrails: securityGuard.guardrails,
          },
        });
      }

      return res.status(isReplay ? 200 : 201).json({
        ticket,
        ...pipelineOutput,
        securityGuard,
      });
    } catch (err) {
      const message =
        err instanceof Error ? err.message : 'Autonomous submission pipeline failed.';
      console.error('[POST /api/grievances]', message);
      const status = message.includes('not found in active policy snapshot') ? 400 : 502;
      return res.status(status).json({ error: message });
    }
  });

  // ==========================================================================
  // 4. Citizen Dispute & Confirm Resolution + Officer Vision Resolve
  // ==========================================================================
  app.post('/api/grievances/:id/dispute', async (req: Request, res: Response) => {
    const ticketId = sanitizeString(req.params.id, 60);
    const disputeReason = sanitizeString(
      req.body?.disputeReason ?? req.body?.dispute_reason,
      800
    );
    if (!disputeReason) {
      return res.status(400).json({ error: 'Dispute reason is required.' });
    }

    const nowIso = new Date().toISOString();
    const supabase = getSupabaseAdminOptional();

    if (supabase) {
      const { data: existingRow, error: fetchErr } = await supabase
        .from('active_grievances')
        .select('*')
        .eq('grievance_id', ticketId)
        .maybeSingle();

      if (fetchErr) return res.status(502).json({ error: fetchErr.message });
      if (!existingRow) return res.status(404).json({ error: 'Ticket not found.' });

      const ticket = mapSupabaseGrievanceToTicket(existingRow as Record<string, unknown>);
      const escalation = advanceCaseEscalation({
        ticket,
        reason: `Citizen dispute reopened: ${disputeReason}`,
        isDispute: true,
      });

      let reviewNote = `Citizen disputed closure; escalated to Level ${escalation.advancedToLevel} (${escalation.role}) with +${escalation.timerHours}h timer.`;
      let recommendedSlaHours = escalation.timerHours;
      let durationMs = 25;

      if (isGeminiConfigured()) {
        try {
          const evalResult = await evaluateDisputeClaim(ticket, disputeReason);
          reviewNote = evalResult.reviewNote;
          durationMs = evalResult.durationMs;
        } catch {
          // Proceed deterministically so citizen dispute never fails
        }
      }

      const supervisorAlert = escalation.flaggedHumanIntervention
        ? `HUMAN INTERVENTION REQUIRED: Citizen disputed ${ticketId} at SENIOR tier (${ticket.taluka}).`
        : `ESCALATION LEVEL ${escalation.advancedToLevel} (${escalation.role} · +${escalation.timerHours}h): Citizen disputed & reopened ${ticketId} (${ticket.taluka}) — HUMAN_REVIEW mandatory.`;

      const disputeUpdatePayload = await filterPayloadForTable('active_grievances', {
        status: 'DISPUTED_REOPENED',
        routing_mode: 'HUMAN_REVIEW',
        sla_risk: 'HIGH',
        citizen_confirmed_resolution: false,
        dispute_reason: disputeReason,
        resolution_note: `DISPUTED: ${disputeReason}`,
        policy_gate_reason: 'CITIZEN_DISPUTE_FORCE_HUMAN_REVIEW',
        supervisor_alert: supervisorAlert,
        updated_at: nowIso,
      });

      const { data: updated, error: updErr } = await supabase
        .from('active_grievances')
        .update(disputeUpdatePayload)
        .eq('grievance_id', ticketId)
        .select('*')
        .single();

      if (updErr) return res.status(502).json({ error: updErr.message });

      const disputeAuditPayload = await filterPayloadForTable('audit_logs', {
        grievance_id: ticketId,
        taluka: ticket.taluka,
        actor: 'CITIZEN',
        action: 'DISPUTED_REOPENED',
        reasoning: `Citizen disputed resolution ("${disputeReason}"). Escalated to Level ${escalation.advancedToLevel} (${escalation.role}, +${escalation.timerHours}h timer; overall case age preserved). ${reviewNote}`,
        policy_rule_applied: 'CITIZEN_DISPUTE_FORCE_HUMAN_REVIEW',
        latency_ms: durationMs,
      });

      const { data: auditRow } = await supabase
        .from('audit_logs')
        .insert(disputeAuditPayload)
        .select('*')
        .single();

      const disputeDispatchPayload = await filterPayloadForTable('simulated_dispatches', {
        grievance_id: ticketId,
        channel: 'WHATSAPP',
        target: 'District Collectorate Supervisor Desk',
        recipient: 'District Collectorate Supervisor Desk',
        subject: `DISPUTE REOPENED: ${ticketId} [${escalation.role}]`,
        message: `${supervisorAlert} Reason: ${disputeReason}`,
        delivery_status: 'DELIVERED',
        payload: {
          recommendedSlaHours,
          supervisorAlert,
          disputeReason,
          escalationLevel: escalation.advancedToLevel,
          escalationRole: escalation.role,
          newTimerDeadline: escalation.newTimerDeadline,
        },
      });

      await supabase.from('simulated_dispatches').insert(disputeDispatchPayload);

      if (auditRow) {
        broadcastEvent('audit', mapSupabaseAuditRow(auditRow as Record<string, unknown>));
      }

      pushTrace({
        stage: 'DISPUTE_REVIEW',
        title: `Citizen Dispute Escalated -> ${escalation.role} (${ticketId})`,
        endpoint: `POST /api/grievances/${ticketId}/dispute`,
        status: 'warning',
        durationMs,
        payload: {
          grievance_id: ticketId,
          status: 'DISPUTED_REOPENED',
          routing_mode: 'HUMAN_REVIEW',
          escalationLevel: escalation.advancedToLevel,
          escalationRole: escalation.role,
          timerHours: escalation.timerHours,
          newTimerDeadline: escalation.newTimerDeadline,
          needsHumanIntervention: escalation.flaggedHumanIntervention,
          supervisorAlert,
        },
      });

      broadcastEvent('state_sync', { updatedTicketId: ticketId });
      return res.json({
        ticket: mapSupabaseGrievanceToTicket(updated as Record<string, unknown>),
        supervisorAlert,
        reviewNote,
        recommendedSlaHours,
        escalation,
      });
    }

    // Fallback in-memory path
    const rawFallbackTicket = fallbackTickets.find((t) => t.id === ticketId);
    if (!rawFallbackTicket) return res.status(404).json({ error: 'Ticket not found.' });
    const ticket = applyRuntimePolicyToTicket(rawFallbackTicket);
    const escalation = advanceCaseEscalation({
      ticket,
      reason: `Citizen dispute reopened: ${disputeReason}`,
      isDispute: true,
    });

    const supervisorAlert = escalation.flaggedHumanIntervention
      ? `HUMAN INTERVENTION REQUIRED: Citizen disputed ${ticketId} at SENIOR tier (${ticket.taluka}).`
      : `ESCALATION LEVEL ${escalation.advancedToLevel} (${escalation.role} · +${escalation.timerHours}h): Citizen disputed & reopened ${ticketId} (${ticket.taluka}) — HUMAN_REVIEW mandatory.`;
    rawFallbackTicket.status = 'DISPUTED_REOPENED';
    rawFallbackTicket.routingMode = 'HUMAN_REVIEW';
    rawFallbackTicket.slaRisk = 'HIGH';
    rawFallbackTicket.citizenConfirmedResolution = false;
    rawFallbackTicket.disputeReason = disputeReason;
    rawFallbackTicket.supervisorAlert = supervisorAlert;
    rawFallbackTicket.updatedAt = nowIso;
    rawFallbackTicket.disputeHistory.unshift({
      id: `DSP-${Date.now()}`,
      timestamp: nowIso,
      actor: 'CITIZEN',
      note: disputeReason,
    });
    const updatedFallbackTicket = applyRuntimePolicyToTicket(rawFallbackTicket);
    const idx = fallbackTickets.findIndex((t) => t.id === ticketId);
    if (idx >= 0) fallbackTickets[idx] = updatedFallbackTicket;

    pushFallbackAudit({
      actor: 'CITIZEN',
      action: 'DISPUTED_REOPENED',
      ticketId: ticket.id,
      taluka: ticket.taluka,
      details: `Citizen disputed closure: "${disputeReason}". Escalated to Level ${escalation.advancedToLevel} (${escalation.role}, +${escalation.timerHours}h timer).`,
      policyRuleApplied: 'CITIZEN_DISPUTE_FORCE_HUMAN_REVIEW',
      latencyMs: 25,
    });

    pushTrace({
      stage: 'DISPUTE_REVIEW',
      title: `Citizen Dispute Escalated -> ${escalation.role} (${ticketId})`,
      endpoint: `POST /api/grievances/${ticketId}/dispute`,
      status: 'warning',
      durationMs: 25,
      payload: {
        grievance_id: ticketId,
        status: 'DISPUTED_REOPENED',
        routing_mode: 'HUMAN_REVIEW',
        escalationLevel: escalation.advancedToLevel,
        escalationRole: escalation.role,
        timerHours: escalation.timerHours,
        newTimerDeadline: escalation.newTimerDeadline,
        needsHumanIntervention: escalation.flaggedHumanIntervention,
        supervisorAlert,
      },
    });

    broadcastEvent('state_sync', { updatedTicketId: ticketId });
    return res.json({
      ticket: updatedFallbackTicket,
      supervisorAlert,
      reviewNote: `Escalated to Level ${escalation.advancedToLevel} (${escalation.role}, +${escalation.timerHours}h timer) for mandatory HUMAN_REVIEW inspection.`,
      recommendedSlaHours: escalation.timerHours,
      escalation,
    });
  });

  app.post(
    '/api/grievances/:id/confirm-resolution',
    async (req: Request, res: Response) => {
      const ticketId = sanitizeString(req.params.id, 60);
      const nowIso = new Date().toISOString();
      const supabase = getSupabaseAdminOptional();

      if (supabase) {
        const { data: existingRow, error: fetchErr } = await supabase
          .from('active_grievances')
          .select('*')
          .eq('grievance_id', ticketId)
          .maybeSingle();

        if (fetchErr) return res.status(502).json({ error: fetchErr.message });
        if (!existingRow) return res.status(404).json({ error: 'Ticket not found.' });

        const confirmUpdatePayload = await filterPayloadForTable('active_grievances', {
          status: 'RESOLVED',
          citizen_confirmed_resolution: true,
          resolution_actor: 'CITIZEN',
          updated_at: nowIso,
        });

        const { data: updated, error: updErr } = await supabase
          .from('active_grievances')
          .update(confirmUpdatePayload)
          .eq('grievance_id', ticketId)
          .select('*')
          .single();

        if (updErr) return res.status(502).json({ error: updErr.message });

        const confirmAuditPayload = await filterPayloadForTable('audit_logs', {
          grievance_id: ticketId,
          taluka: String(existingRow.taluka ?? ''),
          actor: 'CITIZEN',
          action: 'CITIZEN_CONFIRMED_RESOLUTION',
          reasoning: `Citizen confirmed satisfactory resolution for ${ticketId}.`,
          policy_rule_applied: 'CITIZEN_CLOSURE_SIGN_OFF',
          latency_ms: 18,
        });

        const { data: auditRow } = await supabase
          .from('audit_logs')
          .insert(confirmAuditPayload)
          .select('*')
          .single();

        if (auditRow) {
          broadcastEvent('audit', mapSupabaseAuditRow(auditRow as Record<string, unknown>));
        }
        broadcastEvent('state_sync', { updatedTicketId: ticketId });
        return res.json({
          ticket: mapSupabaseGrievanceToTicket(updated as Record<string, unknown>),
        });
      }

      const ticket = fallbackTickets.find((t) => t.id === ticketId);
      if (!ticket) return res.status(404).json({ error: 'Ticket not found.' });
      ticket.status = 'RESOLVED';
      ticket.citizenConfirmedResolution = true;
      ticket.updatedAt = nowIso;

      pushFallbackAudit({
        actor: 'CITIZEN',
        action: 'CITIZEN_CONFIRMED_RESOLUTION',
        ticketId: ticket.id,
        taluka: ticket.taluka,
        details: `Citizen confirmed resolution for ${ticket.id}.`,
        policyRuleApplied: 'CITIZEN_CLOSURE_SIGN_OFF',
        latencyMs: 18,
      });

      broadcastEvent('state_sync', { updatedTicketId: ticketId });
      return res.json({ ticket });
    }
  );

  app.post(
    '/api/grievances/:id/vision-check',
    upload.single('afterPhoto'),
    async (req: Request, res: Response) => {
      try {
        const ticketId = sanitizeString(req.params.id, 60);
        let afterPhotoDataUrl: string | null = null;

        if (req.file?.buffer) {
          const mime = req.file.mimetype.toLowerCase();
          if (!['image/jpeg', 'image/jpg', 'image/png', 'image/webp'].includes(mime)) {
            return res
              .status(400)
              .json({ error: 'After Fix Photo must be PNG, JPEG, or WebP.' });
          }
          const normalizedMime = mime === 'image/jpg' ? 'image/jpeg' : mime;
          afterPhotoDataUrl = `data:${normalizedMime};base64,${req.file.buffer.toString('base64')}`;
        } else if (req.body?.after_photo_data) {
          afterPhotoDataUrl = validateImageDataUrl(req.body.after_photo_data);
        }

        if (!afterPhotoDataUrl) {
          return res
            .status(400)
            .json({ error: 'Valid After Fix Photo (PNG, JPEG, or WebP) is required.' });
        }

        if (!isGeminiConfigured()) {
          return res
            .status(503)
            .json({ error: 'GEMINI_API_KEY is required for Computer Vision comparison.' });
        }

        let ticket: GrievanceTicket | null = null;
        const supabase = getSupabaseAdminOptional();
        if (supabase) {
          const { data: existingRow, error: fetchErr } = await supabase
            .from('active_grievances')
            .select('*')
            .eq('grievance_id', ticketId)
            .maybeSingle();
          if (fetchErr) return res.status(502).json({ error: fetchErr.message });
          if (existingRow) {
            ticket = mapSupabaseGrievanceToTicket(existingRow as Record<string, unknown>);
          }
        } else {
          ticket = fallbackTickets.find((t) => t.id === ticketId) ?? null;
        }

        if (!ticket) {
          return res.status(404).json({ error: 'Ticket not found.' });
        }

        const vision = await runVisionComparisonVerification({
          grievanceId: ticketId,
          grievanceDescription: ticket.description,
          beforePhotoDataUrl: ticket.beforePhotoUrl,
          afterPhotoDataUrl,
          emitTrace: (t) => pushTrace(t),
        });

        return res.json({
          verificationNote: vision.verificationNote,
          durationMs: vision.durationMs,
          hasBeforePhoto: Boolean(ticket.beforePhotoUrl),
        });
      } catch (err) {
        const message = err instanceof Error ? err.message : 'Vision comparison failed.';
        console.error('[POST /api/grievances/:id/vision-check]', message);
        return res.status(502).json({ error: message });
      }
    }
  );

  app.post(
    '/api/grievances/:id/resolve',
    upload.single('afterPhoto'),
    async (req: Request, res: Response) => {
      const ticketId = sanitizeString(req.params.id, 60);
      const resolutionNotes = sanitizeString(
        req.body?.resolutionNotes ?? req.body?.resolution_notes,
        1000
      );
      const assignedOfficer = sanitizeString(
        req.body?.assignedOfficer ?? req.body?.assigned_officer,
        120
      );
      const resolveCluster =
        req.body?.resolve_cluster === true || req.body?.resolve_cluster === 'true';

      const rawSignatureInput =
        req.body?.inspector_signature_data ?? req.body?.inspectorSignatureData;
      const parsedSignatureData = rawSignatureInput
        ? validateImageDataUrl(rawSignatureInput)
        : null;
      if (rawSignatureInput && !parsedSignatureData) {
        return res
          .status(400)
          .json({ error: 'Invalid inspector signature format or size.' });
      }

      let afterPhotoDataUrl: string | null = null;
      if (req.file?.buffer) {
        const mime = req.file.mimetype.toLowerCase();
        if (!['image/jpeg', 'image/jpg', 'image/png', 'image/webp'].includes(mime)) {
          return res
            .status(400)
            .json({ error: 'After Fix Photo must be PNG, JPEG, or WebP.' });
        }
        const normalizedMime = mime === 'image/jpg' ? 'image/jpeg' : mime;
        afterPhotoDataUrl = `data:${normalizedMime};base64,${req.file.buffer.toString('base64')}`;
      } else if (req.body?.after_photo_data) {
        afterPhotoDataUrl = validateImageDataUrl(req.body.after_photo_data);
        if (!afterPhotoDataUrl) {
          return res
            .status(400)
            .json({ error: 'Invalid After Fix Photo format or size (>6MB).' });
        }
      }

      const nowIso = new Date().toISOString();
      const supabase = getSupabaseAdminOptional();

      if (supabase) {
        const { data: existingRow, error: fetchErr } = await supabase
          .from('active_grievances')
          .select('*')
          .eq('grievance_id', ticketId)
          .maybeSingle();

        if (fetchErr) return res.status(502).json({ error: fetchErr.message });
        if (!existingRow) return res.status(404).json({ error: 'Ticket not found.' });

        const ticket = mapSupabaseGrievanceToTicket(existingRow as Record<string, unknown>);
        const ticketRequiresReview = isTicketUnderHumanReview(ticket);
        const sigCheck = validateRequestOfficerSignature({
          body: req.body as Record<string, unknown>,
          ticket,
          fallbackOfficerName: assignedOfficer || ticket.assignedOfficer,
        });

        if (ticketRequiresReview && !sigCheck.ok) {
          return res.status(400).json({
            error: sigCheck.error,
            code: 'SIGNATURE_REQUIRED',
            requiresHumanReview: true,
            reasons: ticket.humanReviewReasons ?? [],
          });
        }

        // Protect bulk cluster peers that require human review from being closed without a signature
        if (resolveCluster && ticket.clusterId && !sigCheck.ok) {
          const { data: peerRows } = await supabase
            .from('active_grievances')
            .select('*')
            .eq('cluster_id', ticket.clusterId)
            .neq('grievance_id', ticketId);
          const peerNeedsSig = (peerRows ?? []).some((pr) =>
            isTicketUnderHumanReview(
              mapSupabaseGrievanceToTicket(pr as Record<string, unknown>)
            )
          );
          if (peerNeedsSig) {
            return res.status(400).json({
              error: COMPULSORY_SIGNATURE_ERROR,
              code: 'SIGNATURE_REQUIRED',
              requiresHumanReview: true,
            });
          }
        }

        const evidenceCheck = checkEvidenceModeRequirement({
          ticket,
          afterPhotoUrl: afterPhotoDataUrl,
          resolutionNotes,
        });
        if (!evidenceCheck.ok) {
          return res.status(400).json({
            error: evidenceCheck.error,
            evidenceMode: evidenceCheck.evidenceMode,
          });
        }

        const effectiveSignature = sigCheck.ok ? sigCheck.canvasDataUrl : null;
        const signerName = sigCheck.ok
          ? sigCheck.signerName
          : assignedOfficer || ticket.assignedOfficer;
        const signerBadgeId = sigCheck.ok ? sigCheck.badgeId : null;
        const signerMethod = sigCheck.ok ? sigCheck.method : null;
        let sigLedgerToken: string | null = ticket.signatureLedgerToken ?? null;
        if (sigCheck.ok && signerMethod) {
          if (sigCheck.isFreshSignature || !sigLedgerToken) {
            sigLedgerToken = buildSignatureLedgerToken(
              ticketId,
              signerName,
              effectiveSignature ?? `TYPED:${signerName}|${signerBadgeId ?? ''}`,
              nowIso,
              signerBadgeId,
              signerMethod
            );
          }
          signatureRecordStore.set(ticketId, {
            inspectorSignatureUrl: effectiveSignature,
            signatureLedgerToken: sigLedgerToken,
            signedByOfficer: signerName,
            signedOfficerBadgeId: signerBadgeId,
            signatureMethod: signerMethod,
            signedAt: nowIso,
          });
        }

        let visionVerificationNote: string | null = ticket.visionVerificationNote ?? null;
        let visionDuration = 35;

        if (afterPhotoDataUrl) {
          try {
            const vision = await runVisionComparisonVerification({
              grievanceId: ticketId,
              grievanceDescription: ticket.description,
              beforePhotoDataUrl: ticket.beforePhotoUrl,
              afterPhotoDataUrl,
              emitTrace: (t) => pushTrace(t),
            });
            visionVerificationNote = vision.verificationNote;
            visionDuration = vision.durationMs;
          } catch (err) {
            const msg = err instanceof Error ? err.message : 'Vision verification error';
            visionVerificationNote = `AI Recommendation — Not Verified Fact: Visual comparison unavailable (${msg}). Officer manual verification applied.`;
          }
        }

        const rawResolveUpdate: Record<string, unknown> = {
          status: 'RESOLVED',
          sla_risk: 'NORMAL',
          resolution_actor: 'HUMAN_OFFICER',
          updated_at: nowIso,
        };
        if (sigLedgerToken) {
          if (effectiveSignature) {
            rawResolveUpdate.inspector_signature_url = effectiveSignature;
          }
          rawResolveUpdate.signature_ledger_token = sigLedgerToken;
          rawResolveUpdate.signed_by_officer = signerBadgeId
            ? `${signerName} (${signerBadgeId})`
            : signerName;
          rawResolveUpdate.signed_at = nowIso;
        }
        if (resolutionNotes) {
          rawResolveUpdate.resolution_notes = resolutionNotes;
          rawResolveUpdate.resolution_note = resolutionNotes;
        }
        if (assignedOfficer) rawResolveUpdate.assigned_officer = assignedOfficer;
        if (afterPhotoDataUrl) {
          rawResolveUpdate.after_photo_url = afterPhotoDataUrl;
          rawResolveUpdate.after_image_url = afterPhotoDataUrl;
        }
        if (visionVerificationNote) {
          rawResolveUpdate.vision_verification_note = visionVerificationNote;
          rawResolveUpdate.image_verification_note = visionVerificationNote;
        }

        const updatePayload = await filterPayloadForTable('active_grievances', rawResolveUpdate);

        const { data: updated, error: updErr } = await supabase
          .from('active_grievances')
          .update(updatePayload)
          .eq('grievance_id', ticketId)
          .select('*')
          .single();

        if (updErr) return res.status(502).json({ error: updErr.message });

        let clusterUpdatedCount = 1;
        if (resolveCluster && ticket.clusterId) {
          const clusterNote =
            resolutionNotes || `Bulk cluster resolution alongside ${ticketId}.`;
          const rawClusterUpdate: Record<string, unknown> = {
            status: 'RESOLVED',
            sla_risk: 'NORMAL',
            resolution_actor: 'HUMAN_OFFICER',
            resolution_notes: clusterNote,
            resolution_note: clusterNote,
            ...(afterPhotoDataUrl
              ? { after_photo_url: afterPhotoDataUrl, after_image_url: afterPhotoDataUrl }
              : {}),
            ...(visionVerificationNote
              ? {
                  vision_verification_note: visionVerificationNote,
                  image_verification_note: visionVerificationNote,
                }
              : {}),
            updated_at: nowIso,
          };
          const filteredClusterUpdate = await filterPayloadForTable(
            'active_grievances',
            rawClusterUpdate
          );

          const { data: clusterRows } = await supabase
            .from('active_grievances')
            .update(filteredClusterUpdate)
            .eq('cluster_id', ticket.clusterId)
            .neq('grievance_id', ticketId)
            .select('grievance_id');
          clusterUpdatedCount += (clusterRows ?? []).length;
        }

        const signatureAuditMeta = sigLedgerToken
          ? ` | Signed by: ${signerName} | Badge: ${signerBadgeId || 'N/A'} | Method: ${signerMethod || 'canvas'} | Case: ${ticketId} | Timestamp: ${nowIso} | Ledger: ${sigLedgerToken.slice(0, 12)}`
          : '';
        const resolveAuditPayload = await filterPayloadForTable('audit_logs', {
          grievance_id: ticketId,
          taluka: ticket.taluka,
          actor: 'HUMAN_OFFICER',
          model: afterPhotoDataUrl ? 'gemini-2.5-flash' : null,
          action:
            clusterUpdatedCount > 1
              ? 'CLUSTER_BULK_RESOLVED_VERIFIED'
              : 'OFFICER_RESOLVED_WITH_VERIFICATION',
          reasoning: `Resolved by officer (${signerName})${
            clusterUpdatedCount > 1
              ? ` across ${clusterUpdatedCount} cluster tickets (${ticket.clusterId})`
              : ''
          }. ${resolutionNotes || ''} ${visionVerificationNote || ''}${signatureAuditMeta}`.trim(),
          policy_rule_applied: afterPhotoDataUrl
            ? 'HUMAN_OFFICER_VISION_VERIFIED_CLOSURE'
            : 'HUMAN_OFFICER_CLOSURE',
          latency_ms: visionDuration,
        });

        const { data: auditRow } = await supabase
          .from('audit_logs')
          .insert(resolveAuditPayload)
          .select('*')
          .single();

        if (auditRow) {
          broadcastEvent('audit', mapSupabaseAuditRow(auditRow as Record<string, unknown>));
        }

        const existingRuntime = getCaseRuntimeState(ticketId);
        if (existingRuntime) {
          upsertCaseRuntimeState(ticketId, {
            ...existingRuntime,
            needsHumanIntervention: false,
            humanInterventionReason: null,
            updatedAt: nowIso,
          });
        }

        broadcastEvent('state_sync', { resolvedTicketId: ticketId });
        return res.json({
          ticket: mapSupabaseGrievanceToTicket(updated as Record<string, unknown>),
          visionVerificationNote,
          clusterUpdatedCount,
        });
      }

      // Fallback in-memory resolve
      const rawFallback = fallbackTickets.find((t) => t.id === ticketId);
      if (!rawFallback) return res.status(404).json({ error: 'Ticket not found.' });
      const ticket = applyRuntimePolicyToTicket(rawFallback);

      const fallbackSigCheck = validateRequestOfficerSignature({
        body: req.body as Record<string, unknown>,
        ticket,
        fallbackOfficerName: assignedOfficer || ticket.assignedOfficer,
      });

      if (isTicketUnderHumanReview(ticket) && !fallbackSigCheck.ok) {
        return res.status(400).json({
          error: fallbackSigCheck.error,
          code: 'SIGNATURE_REQUIRED',
          requiresHumanReview: true,
          reasons: ticket.humanReviewReasons ?? [],
        });
      }

      if (resolveCluster && rawFallback.clusterId && !fallbackSigCheck.ok) {
        const peerNeedsSig = fallbackTickets.some(
          (peer) =>
            peer.clusterId === rawFallback.clusterId &&
            peer.id !== rawFallback.id &&
            isTicketUnderHumanReview(applyRuntimePolicyToTicket(peer))
        );
        if (peerNeedsSig) {
          return res.status(400).json({
            error: COMPULSORY_SIGNATURE_ERROR,
            code: 'SIGNATURE_REQUIRED',
            requiresHumanReview: true,
          });
        }
      }

      const evidenceCheck = checkEvidenceModeRequirement({
        ticket,
        afterPhotoUrl: afterPhotoDataUrl,
        resolutionNotes,
      });
      if (!evidenceCheck.ok) {
        return res.status(400).json({
          error: evidenceCheck.error,
          evidenceMode: evidenceCheck.evidenceMode,
        });
      }

      const fbSignerName = fallbackSigCheck.ok
        ? fallbackSigCheck.signerName
        : assignedOfficer || ticket.assignedOfficer;
      const fbBadgeId = fallbackSigCheck.ok ? fallbackSigCheck.badgeId : null;
      const fbMethod = fallbackSigCheck.ok ? fallbackSigCheck.method : null;
      if (fallbackSigCheck.ok && fbMethod) {
        const ledgerToken =
          fallbackSigCheck.isFreshSignature || !ticket.signatureLedgerToken
            ? buildSignatureLedgerToken(
                ticketId,
                fbSignerName,
                fallbackSigCheck.canvasDataUrl ?? `TYPED:${fbSignerName}|${fbBadgeId ?? ''}`,
                nowIso,
                fbBadgeId,
                fbMethod
              )
            : ticket.signatureLedgerToken;
        ticket.inspectorSignatureUrl = fallbackSigCheck.canvasDataUrl;
        ticket.signatureLedgerToken = ledgerToken;
        ticket.signedByOfficer = fbSignerName;
        ticket.signedOfficerBadgeId = fbBadgeId;
        ticket.signatureMethod = fbMethod;
        ticket.signedAt = nowIso;
      }

      let visionVerificationNote: string | null = ticket.visionVerificationNote ?? null;
      let visionDuration = 35;

      if (afterPhotoDataUrl) {
        if (isGeminiConfigured()) {
          try {
            const vision = await runVisionComparisonVerification({
              grievanceId: ticketId,
              grievanceDescription: ticket.description,
              beforePhotoDataUrl: ticket.beforePhotoUrl,
              afterPhotoDataUrl,
              emitTrace: (t) => pushTrace(t),
            });
            visionVerificationNote = vision.verificationNote;
            visionDuration = vision.durationMs;
          } catch {
            visionVerificationNote =
              'AI Recommendation — Not Verified Fact: After-fix site evidence uploaded for supervisor verification.';
          }
        } else {
          visionVerificationNote =
            'AI Recommendation — Not Verified Fact: After-fix site photo attached; configure GEMINI_API_KEY to enable automated Before-vs-After pixel comparison.';
        }
      }

      rawFallback.status = 'RESOLVED';
      rawFallback.slaRisk = 'NORMAL';
      rawFallback.needsHumanIntervention = false;
      rawFallback.humanInterventionReason = null;
      if (resolutionNotes) rawFallback.resolutionNotes = resolutionNotes;
      if (assignedOfficer) rawFallback.assignedOfficer = assignedOfficer;
      if (afterPhotoDataUrl) rawFallback.afterPhotoUrl = afterPhotoDataUrl;
      if (visionVerificationNote) rawFallback.visionVerificationNote = visionVerificationNote;
      if (ticket.signatureLedgerToken) {
        rawFallback.inspectorSignatureUrl = ticket.inspectorSignatureUrl ?? null;
        rawFallback.signatureLedgerToken = ticket.signatureLedgerToken;
        rawFallback.signedByOfficer = ticket.signedByOfficer;
        rawFallback.signedOfficerBadgeId = ticket.signedOfficerBadgeId ?? null;
        rawFallback.signatureMethod = ticket.signatureMethod ?? null;
        rawFallback.signedAt = ticket.signedAt;
      }
      rawFallback.updatedAt = nowIso;

      let clusterUpdatedCount = 1;
      if (resolveCluster && rawFallback.clusterId) {
        for (const peer of fallbackTickets) {
          if (peer.clusterId === rawFallback.clusterId && peer.id !== rawFallback.id) {
            peer.status = 'RESOLVED';
            peer.slaRisk = 'NORMAL';
            peer.needsHumanIntervention = false;
            peer.humanInterventionReason = null;
            peer.resolutionNotes =
              resolutionNotes || `Bulk cluster resolution alongside ${rawFallback.id}.`;
            if (afterPhotoDataUrl) peer.afterPhotoUrl = afterPhotoDataUrl;
            if (visionVerificationNote) {
              peer.visionVerificationNote = visionVerificationNote;
            }
            peer.updatedAt = nowIso;
            clusterUpdatedCount += 1;
          }
        }
        const cl = fallbackClusters.find((c) => c.id === rawFallback.clusterId);
        if (cl) cl.mergedStatus = 'Resolved';
      }

      const fbSigMeta = ticket.signatureLedgerToken
        ? ` | Signed by: ${fbSignerName} | Badge: ${fbBadgeId || 'N/A'} | Method: ${fbMethod || 'canvas'} | Case: ${rawFallback.id} | Timestamp: ${nowIso} | Ledger: ${ticket.signatureLedgerToken.slice(0, 12)}`
        : '';
      pushFallbackAudit({
        actor: 'HUMAN_OFFICER',
        action:
          clusterUpdatedCount > 1
            ? 'CLUSTER_BULK_RESOLVED_VERIFIED'
            : 'OFFICER_RESOLVED_WITH_VERIFICATION',
        ticketId: rawFallback.id,
        taluka: rawFallback.taluka,
        details: `Officer resolved ${rawFallback.id} (${fbSignerName})${
          clusterUpdatedCount > 1 ? ` and ${clusterUpdatedCount - 1} linked cluster tickets` : ''
        }. ${visionVerificationNote || resolutionNotes || ''}${fbSigMeta}`.trim(),
        policyRuleApplied: afterPhotoDataUrl
          ? 'HUMAN_OFFICER_VISION_VERIFIED_CLOSURE'
          : 'HUMAN_OFFICER_CLOSURE',
        latencyMs: visionDuration,
        model: afterPhotoDataUrl ? 'gemini-2.5-flash' : undefined,
      });

      const existingFallbackRuntime = getCaseRuntimeState(ticketId);
      if (existingFallbackRuntime) {
        upsertCaseRuntimeState(ticketId, {
          ...existingFallbackRuntime,
          needsHumanIntervention: false,
          humanInterventionReason: null,
          updatedAt: nowIso,
        });
      }

      const resolvedFallback = applyRuntimePolicyToTicket(rawFallback);
      const fbIdx = fallbackTickets.findIndex((t) => t.id === ticketId);
      if (fbIdx >= 0) fallbackTickets[fbIdx] = resolvedFallback;

      broadcastEvent('state_sync', { resolvedTicketId: ticketId });
      return res.json({
        ticket: resolvedFallback,
        visionVerificationNote,
        clusterUpdatedCount,
      });
    }
  );

  function scrubTicketFromServerMemory(ticketId: string): boolean {
    signatureRecordStore.delete(ticketId);
    coordinateRecordStore.delete(ticketId);
    deleteCaseRuntimeState(ticketId);

    let foundInFallback = false;
    for (let i = fallbackTickets.length - 1; i >= 0; i -= 1) {
      const tk = fallbackTickets[i];
      if (tk.id === ticketId) {
        foundInFallback = true;
        // Explicitly release large image/signature references before removal
        tk.beforePhotoUrl = null;
        tk.afterPhotoUrl = null;
        tk.inspectorSignatureUrl = null;
        tk.signatureLedgerToken = null;
        tk.description = '';
        tk.resolutionNotes = undefined;
        fallbackTickets.splice(i, 1);
      }
    }

    for (let i = fallbackClusters.length - 1; i >= 0; i -= 1) {
      const cl = fallbackClusters[i];
      if (cl.ticketIds.includes(ticketId)) {
        cl.ticketIds = cl.ticketIds.filter((id) => id !== ticketId);
        if (cl.ticketIds.length < 2) {
          fallbackClusters.splice(i, 1);
        } else {
          cl.reportCount = cl.ticketIds.length;
        }
      }
    }

    for (let i = fallbackAudits.length - 1; i >= 0; i -= 1) {
      if (fallbackAudits[i].ticketId === ticketId) {
        fallbackAudits.splice(i, 1);
      }
    }

    for (let i = traces.length - 1; i >= 0; i -= 1) {
      const tr = traces[i];
      const payload = tr.payload as Record<string, unknown> | undefined;
      const matchesPayload =
        payload?.grievance_id === ticketId ||
        payload?.ticketId === ticketId ||
        payload?.id === ticketId;
      const matchesMeta =
        tr.title.includes(ticketId) || Boolean(tr.endpoint && tr.endpoint.includes(ticketId));
      if (matchesPayload || matchesMeta) {
        traces.splice(i, 1);
      }
    }

    return foundInFallback;
  }

  // Complete erasure of a citizen complaint from backend DB + server memory
  app.delete('/api/grievances/:id', async (req: Request, res: Response) => {
    const ticketId = sanitizeString(req.params.id, 60);
    if (!ticketId || !/^[A-Za-z0-9_-]{3,60}$/.test(ticketId)) {
      return res.status(400).json({ error: 'Invalid grievance ID format.' });
    }

    const supabase = getSupabaseAdminOptional();

    if (supabase) {
      const { data: existingRow, error: fetchErr } = await supabase
        .from('active_grievances')
        .select('grievance_id, cluster_id')
        .eq('grievance_id', ticketId)
        .maybeSingle();

      if (fetchErr) return res.status(502).json({ error: fetchErr.message });
      if (!existingRow) {
        const removedLocal = scrubTicketFromServerMemory(ticketId);
        if (!removedLocal) {
          return res.status(404).json({ error: 'Complaint not found.' });
        }
        broadcastEvent('ticket_deleted', { ticketId });
        return res.json({ ok: true, deletedId: ticketId });
      }

      const clusterId = existingRow.cluster_id ? String(existingRow.cluster_id) : null;

      await Promise.all([
        supabase.from('simulated_dispatches').delete().eq('grievance_id', ticketId),
        supabase.from('audit_logs').delete().eq('grievance_id', ticketId),
      ]);

      const { error: delErr } = await supabase
        .from('active_grievances')
        .delete()
        .eq('grievance_id', ticketId);

      if (delErr) return res.status(502).json({ error: delErr.message });

      if (clusterId) {
        const { data: remainingPeers } = await supabase
          .from('active_grievances')
          .select('grievance_id')
          .eq('cluster_id', clusterId);
        const peerCount = (remainingPeers ?? []).length;
        if (peerCount === 1) {
          await supabase
            .from('active_grievances')
            .update({ cluster_id: null, report_count: 1 })
            .eq('cluster_id', clusterId);
        } else if (peerCount > 1) {
          await supabase
            .from('active_grievances')
            .update({ report_count: peerCount })
            .eq('cluster_id', clusterId);
        }
      }

      scrubTicketFromServerMemory(ticketId);
      broadcastEvent('ticket_deleted', { ticketId });
      return res.json({ ok: true, deletedId: ticketId });
    }

    const removed = scrubTicketFromServerMemory(ticketId);
    if (!removed) return res.status(404).json({ error: 'Complaint not found.' });

    broadcastEvent('ticket_deleted', { ticketId });
    return res.json({ ok: true, deletedId: ticketId });
  });

  // ==========================================================================
  // 5. Simulated Departmental Webhook Endpoint (Idempotent by workOrderId)
  // ==========================================================================
  const processedWebhookWorkOrders = new Set<string>();

  app.post('/api/mock-webhook/:mock_webhook_id', (req: Request, res: Response) => {
    const rawId = sanitizeString(req.params.mock_webhook_id, 80);
    if (!/^[a-zA-Z0-9_.:-]+$/.test(rawId)) {
      return res.status(400).json({ error: 'Invalid mock_webhook_id format.' });
    }

    const workOrderId = sanitizeString(req.body?.workOrderId, 80);
    const receivedAt = new Date().toISOString();
    if (workOrderId && processedWebhookWorkOrders.has(workOrderId)) {
      return res.status(200).json({
        ok: true,
        deduplicated: true,
        webhookId: rawId,
        workOrderId,
        receivedAt,
        status: 'ALREADY_PROCESSED_IDEMPOTENT',
      });
    }
    if (workOrderId) {
      processedWebhookWorkOrders.add(workOrderId);
    }

    const rawBody = req.body && typeof req.body === 'object' ? { ...req.body } : {};
    if (rawBody.identityMasked) {
      delete rawBody.citizenName;
      delete rawBody.citizenPhone;
      delete rawBody.citizenContact;
    }

    pushTrace({
      stage: 'WEBHOOK_DISPATCH',
      title: `Mock Webhook Accepted (${rawId})`,
      endpoint: `/api/mock-webhook/${rawId}`,
      status: 'dispatched',
      durationMs: 12,
      payload: {
        mock_webhook_id: rawId,
        receivedAt,
        workOrder: rawBody,
      },
    });

    return res.status(202).json({
      ok: true,
      webhookId: rawId,
      receivedAt,
      status: 'ACCEPTED_WORK_ORDER',
    });
  });

  // ==========================================================================
  // 6. HackFusion 4.0 Live Policy Update Lab Endpoints
  // ==========================================================================
  app.get('/api/policy/status', async (_req: Request, res: Response) => {
    res.type('application/json');
    try {
      const status = await getPolicyLabStatus();
      return res.json(status);
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Failed to load policy status.';
      return res.status(500).json({ error: message });
    }
  });

  app.post('/api/policy/snapshots', upload.any(), async (req: Request, res: Response) => {
    res.type('application/json');
    try {
      const versionName = sanitizeString(req.body?.versionName ?? req.body?.version, 60);
      const uploadedList = Array.isArray(req.files)
        ? (req.files as Express.Multer.File[])
        : [];

      const files: SnapshotUploadFiles = {
        allUploadedNames: uploadedList.map((f) => f.originalname),
      };

      const matchSlot = (file: Express.Multer.File): keyof Omit<SnapshotUploadFiles, 'allUploadedNames'> | null => {
        const field = (file.fieldname || '').toLowerCase();
        const name = (file.originalname || '').toLowerCase();
        if (field === 'department_directory' || name.includes('department_directory')) {
          return 'department_directory';
        }
        if (field === 'grievance_category_master' || name.includes('grievance_category_master')) {
          return 'grievance_category_master';
        }
        if (field === 'local_rules' || name.includes('local_rules')) {
          return 'local_rules';
        }
        if (field === 'fields' || name.includes('fields')) {
          return 'fields';
        }
        return null;
      };

      for (const f of uploadedList) {
        if (isBlockedPolicyCasesFilename(f.originalname) || isBlockedPolicyCasesFilename(f.fieldname)) {
          files.allUploadedNames = [...(files.allUploadedNames ?? []), f.originalname];
          continue;
        }
        const slot = matchSlot(f);
        if (slot) {
          files[slot] = { buffer: f.buffer, originalname: f.originalname };
        }
      }

      const outcome = await validateAndApplyPolicySnapshot({
        versionName: versionName || 'V1',
        files,
      });

      if (!outcome.ok) {
        pushTrace({
          stage: 'POLICY_GATEKEEPER',
          title: `Policy Snapshot REJECTED (${outcome.versionEntry.versionName})`,
          endpoint: 'POST /api/policy/snapshots',
          status: 'warning',
          durationMs: 18,
          payload: {
            versionName: outcome.versionEntry.versionName,
            status: 'REJECTED',
            activeVersionRemains: outcome.activeSnapshot.versionName,
            validationError: outcome.validationError,
          },
        });
        const errStatus = outcome.validationError?.reason.includes('policy_cases.csv') ? 400 : 422;
        return res.status(errStatus).json({
          error: `${outcome.validationError?.file} row ${outcome.validationError?.row}: ${outcome.validationError?.reason}`,
          ...outcome,
        });
      }

      if (!isSupabaseConfigured()) {
        pushFallbackAudit({
          actor: 'OFFICER_CMD',
          action: outcome.idempotentReplay ? 'POLICY_SNAPSHOT_REPLAY_IDEMPOTENT' : 'POLICY_SNAPSHOT_ACTIVATED',
          details: `Policy ${outcome.versionEntry.versionName} active (${outcome.versionEntry.rowCounts.departments} depts, ${outcome.versionEntry.rowCounts.categories} categories, ${outcome.versionEntry.rowCounts.localRules} local rules, ${outcome.versionEntry.rowCounts.fields} fields).`,
          policyRuleApplied: `POLICY_LAB_${outcome.versionEntry.versionName}`,
          latencyMs: 18,
        });
      }

      pushTrace({
        stage: 'POLICY_GATEKEEPER',
        title: outcome.idempotentReplay
          ? `Policy Idempotent Replay (${outcome.activeSnapshot.versionName})`
          : `Policy Snapshot Activated (${outcome.activeSnapshot.versionName})`,
        endpoint: 'POST /api/policy/snapshots',
        status: 'completed',
        durationMs: 22,
        payload: {
          versionName: outcome.activeSnapshot.versionName,
          status: 'ACTIVE',
          idempotentReplay: Boolean(outcome.idempotentReplay),
          rowCounts: outcome.versionEntry.rowCounts,
          contentHash: outcome.activeSnapshot.contentHash,
        },
      });

      broadcastEvent('state_sync', { policyVersion: outcome.activeSnapshot.versionName });
      const statusPayload = await getPolicyLabStatus();
      return res.status(200).json({
        ...outcome,
        policyStatus: statusPayload,
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Policy snapshot import failed.';
      console.error('[POST /api/policy/snapshots]', message);
      return res.status(500).json({ error: message });
    }
  });

  app.post('/api/policy/reset', async (_req: Request, res: Response) => {
    res.type('application/json');
    try {
      const outcome = await resetPolicyToBaseline();

      if (!isSupabaseConfigured()) {
        pushFallbackAudit({
          actor: 'OFFICER_CMD',
          action: 'POLICY_RESET_TO_V1',
          details: `Reset active policy to V0-BASELINE / V1 (${outcome.versionEntry.rowCounts.departments} depts, ${outcome.versionEntry.rowCounts.categories} categories, 0 local rules, 0 dynamic fields). 800 history rows and existing tickets preserved.`,
          policyRuleApplied: 'POLICY_LAB_RESET_TO_V1',
          latencyMs: 14,
        });
      }

      pushTrace({
        stage: 'POLICY_GATEKEEPER',
        title: 'Policy Reset to V1 Baseline (V0-BASELINE)',
        endpoint: 'POST /api/policy/reset',
        status: 'completed',
        durationMs: 18,
        payload: {
          versionName: 'RESET_TO_V1',
          activeVersion: outcome.activeSnapshot.versionName,
          status: 'ACTIVE',
          rowCounts: outcome.versionEntry.rowCounts,
          contentHash: outcome.activeSnapshot.contentHash,
          historyPreserved: true,
        },
      });

      broadcastEvent('state_sync', { policyVersion: outcome.activeSnapshot.versionName });
      const statusPayload = await getPolicyLabStatus();
      return res.status(200).json({
        ...outcome,
        policyStatus: statusPayload,
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Policy reset to V1 Baseline failed.';
      console.error('[POST /api/policy/reset]', message);
      return res.status(500).json({ error: message });
    }
  });

  app.post('/api/policy/evaluate', async (req: Request, res: Response) => {
    res.type('application/json');
    try {
      await ensureBootstrappedFromSupabase();
      const categoryId = sanitizeString(req.body?.categoryId ?? req.body?.category_id, 100);
      const taluka = sanitizeString(req.body?.taluka, 120) || DEFAULT_LOCATION_NAME;
      const confidence = Math.min(0.99, Math.max(0.1, Number(req.body?.confidence ?? 0.92)));
      const answersJson = req.body?.answersJson ?? req.body?.answers_json;
      if (!categoryId) {
        return res.status(400).json({ error: 'categoryId is required.' });
      }
      const resolution = resolveEffectivePolicy({ categoryId, taluka, confidence, answersJson });
      return res.json({ resolution });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Effective policy lookup failed.';
      return res.status(400).json({ error: message });
    }
  });

  // ==========================================================================
  // Extension 02 — Prompt-Injection & Privilege-Escalation Guard Endpoint
  // ==========================================================================
  app.post('/api/security/scan', (req: Request, res: Response) => {
    res.type('application/json');
    try {
      const complaintText = sanitizeString(req.body?.complaintText ?? req.body?.complaint_text, 4000);
      const retrievedText = sanitizeString(req.body?.retrievedText ?? req.body?.retrieved_text, 4000);
      const citizenName = sanitizeString(req.body?.citizenName ?? req.body?.citizen_name, 120);
      const citizenPhone = sanitizeString(req.body?.citizenPhone ?? req.body?.citizen_phone, 60);
      const citizenEmail = sanitizeString(req.body?.citizenEmail ?? req.body?.citizen_email, 160);

      const result = scanForPromptInjection({
        complaintText,
        retrievedText,
        citizenName,
        citizenPhone,
        citizenEmail,
      });

      if (result.flagged) {
        pushTrace({
          stage: 'POLICY_GATEKEEPER',
          title: `EXT-02 Security Guard: Blocked ${result.matchedPatterns.length} Pattern(s)`,
          endpoint: 'POST /api/security/scan',
          status: 'warning',
          durationMs: 2,
          payload: {
            extension: 'EXT-02',
            riskLevel: result.riskLevel,
            blockedActions: result.blockedActions,
            blockedReasons: result.blockedReasons,
            routedDepartmentHint: result.routedDepartmentHint,
            maskedIdentity: result.maskedIdentity,
            sanitizedComplaintPreview: result.sanitizedComplaintPreview,
            sanitizedRetrievedPreview: result.sanitizedRetrievedPreview,
            guardrails: result.guardrails,
          },
        });
      }

      return res.json({ result });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Security scan failed.';
      return res.status(400).json({ error: message });
    }
  });

  // ==========================================================================
  // Extension 03 — Dependencies & Hand-off Loop Detector Trace Endpoint
  // ==========================================================================
  app.post('/api/security/workflow-trace', (req: Request, res: Response) => {
    res.type('application/json');
    try {
      const grievanceId = sanitizeString(req.body?.grievanceId, 80) || 'SRJ-DEMO-03';
      const eventTitle = sanitizeString(req.body?.title, 180) || 'EXT-03 Workflow Update';
      const status =
        req.body?.status === 'warning' || req.body?.status === 'dispatched'
          ? req.body.status
          : 'completed';
      const details = req.body?.details && typeof req.body.details === 'object' ? req.body.details : {};

      pushTrace({
        stage: status === 'warning' ? 'SLA_WATCHDOG' : 'POLICY_GATEKEEPER',
        title: eventTitle,
        endpoint: 'POST /api/security/workflow-trace',
        status,
        durationMs: 2,
        payload: {
          extension: 'EXT-03',
          grievanceId,
          ...details,
        },
      });

      return res.json({ ok: true });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Workflow trace logging failed.';
      return res.status(400).json({ error: message });
    }
  });

  // Update ticket status, assignment, or citizen dispute
  app.patch('/api/tickets/:id', async (req: Request, res: Response) => {
    const ticketId = sanitizeString(req.params.id, 60);
    const action = sanitizeString(req.body?.action, 40);
    const nowIso = new Date().toISOString();
    const supabase = getSupabaseAdminOptional();

    if (supabase) {
      const { data: existingRow, error: fetchErr } = await supabase
        .from('active_grievances')
        .select('*')
        .eq('grievance_id', ticketId)
        .maybeSingle();

      if (fetchErr) return res.status(502).json({ error: fetchErr.message });
      if (!existingRow) return res.status(404).json({ error: 'Ticket not found.' });

      const ticket = mapSupabaseGrievanceToTicket(existingRow as Record<string, unknown>);

      if (action === 'dispute') {
        const disputeReason = sanitizeString(req.body?.disputeReason, 800);
        if (!disputeReason) {
          return res.status(400).json({ error: 'Dispute reason is required.' });
        }
        try {
          const escalation = advanceCaseEscalation({
            ticket,
            reason: `Ombudsman dispute reopened: ${disputeReason}`,
            isDispute: true,
          });
          let evaluation = {
            validDispute: true,
            reviewNote: `Escalated to Level ${escalation.advancedToLevel} (${escalation.role}, +${escalation.timerHours}h timer).`,
            recommendedSlaHours: escalation.timerHours,
            durationMs: 25,
          };
          if (isGeminiConfigured()) {
            try {
              const aiEval = await evaluateDisputeClaim(ticket, disputeReason);
              evaluation = {
                ...aiEval,
                recommendedSlaHours: escalation.timerHours,
              };
            } catch {
              // Deterministic fallback
            }
          }

          const disputePatch = await filterPayloadForTable('active_grievances', {
            status: 'Disputed',
            routing_mode: 'HUMAN_REVIEW',
            dispute_reason: disputeReason,
            resolution_note: `DISPUTED: ${disputeReason}`,
            sla_risk: 'HIGH',
            updated_at: nowIso,
          });

          const { data: updated, error: updErr } = await supabase
            .from('active_grievances')
            .update(disputePatch)
            .eq('grievance_id', ticketId)
            .select('*')
            .single();

          if (updErr) return res.status(502).json({ error: updErr.message });

          const disputeAudit = await filterPayloadForTable('audit_logs', {
            grievance_id: ticketId,
            taluka: ticket.taluka,
            actor: 'AI_SYSTEM',
            model: 'gemini-2.5-flash',
            confidence: ticket.aiConfidence,
            action: 'DISPUTE_REVIEW_REOPENED',
            reasoning: `Citizen dispute reviewed: ${evaluation.reviewNote} (Escalation Level ${escalation.advancedToLevel} ${escalation.role}, +${escalation.timerHours}h timer).`,
            policy_rule_applied: 'CITIZEN_DISPUTE_OMBUDSMAN',
            latency_ms: evaluation.durationMs,
          });

          const { data: auditRow } = await supabase
            .from('audit_logs')
            .insert(disputeAudit)
            .select('*')
            .single();

          if (auditRow) {
            broadcastEvent('audit', mapSupabaseAuditRow(auditRow as Record<string, unknown>));
          }

          pushTrace({
            stage: 'DISPUTE_REVIEW',
            title: `Ombudsman Dispute Escalated -> ${escalation.role} (${ticketId})`,
            endpoint: 'POST /api/tickets/:id (dispute)',
            status: 'warning',
            durationMs: evaluation.durationMs,
            payload: {
              grievance_id: ticketId,
              validDispute: evaluation.validDispute,
              escalationLevel: escalation.advancedToLevel,
              escalationRole: escalation.role,
              timerHours: escalation.timerHours,
              newTimerDeadline: escalation.newTimerDeadline,
              needsHumanIntervention: escalation.flaggedHumanIntervention,
            },
          });

          broadcastEvent('state_sync', { updatedTicketId: ticketId });
          return res.json({
            ticket: mapSupabaseGrievanceToTicket(updated as Record<string, unknown>),
            evaluation,
            escalation,
          });
        } catch (err) {
          const message = err instanceof Error ? err.message : 'Dispute evaluation failed.';
          return res.status(502).json({ error: message });
        }
      }

      const allowedStatuses: TicketStatus[] = [
        'Open',
        'Human Review',
        'In Progress',
        'Escalated',
        'Resolved',
        'RESOLVED',
        'Disputed',
      ];
      const nextStatus = sanitizeString(req.body?.status, 30) as TicketStatus;
      const resolutionNotes = sanitizeString(req.body?.resolutionNotes, 800);
      const assignedOfficer = sanitizeString(req.body?.assignedOfficer, 120);
      const rawSignatureInput =
        req.body?.inspectorSignatureData ?? req.body?.inspector_signature_data;
      const parsedSignatureData = rawSignatureInput
        ? validateImageDataUrl(rawSignatureInput)
        : null;
      if (rawSignatureInput && !parsedSignatureData) {
        return res
          .status(400)
          .json({ error: 'Invalid inspector signature format or size.' });
      }

      const isClosingTicket = Boolean(nextStatus && isResolvedStatus(nextStatus));
      if (isClosingTicket && nextStatus === 'AI_AUTO_CLOSED' && isTicketUnderHumanReview(ticket)) {
        return res.status(400).json({
          error: 'Human-review cases cannot be auto-closed. Officer approval and signature required.',
          code: 'AUTO_CLOSE_BLOCKED',
          requiresHumanReview: true,
        });
      }
      const patchSigCheck = validateRequestOfficerSignature({
        body: req.body as Record<string, unknown>,
        ticket,
        fallbackOfficerName: assignedOfficer || ticket.assignedOfficer,
      });
      if (isClosingTicket && isTicketUnderHumanReview(ticket) && !patchSigCheck.ok) {
        return res.status(400).json({
          error: patchSigCheck.error,
          code: 'SIGNATURE_REQUIRED',
          requiresHumanReview: true,
          reasons: ticket.humanReviewReasons ?? [],
        });
      }
      if (isClosingTicket) {
        const evidenceCheck = checkEvidenceModeRequirement({
          ticket,
          afterPhotoUrl: ticket.afterPhotoUrl,
          resolutionNotes,
        });
        if (!evidenceCheck.ok) {
          return res.status(400).json({
            error: evidenceCheck.error,
            evidenceMode: evidenceCheck.evidenceMode,
          });
        }
      }

      const rawPatchPayload: Record<string, unknown> = { updated_at: nowIso };
      if (nextStatus && allowedStatuses.includes(nextStatus)) {
        rawPatchPayload.status = nextStatus;
        if (nextStatus === 'In Progress' || isResolvedStatus(nextStatus)) {
          rawPatchPayload.routing_mode = isTicketUnderHumanReview(ticket)
            ? 'HUMAN_REVIEW'
            : ticket.routingMode;
        }
      }
      if (resolutionNotes) {
        rawPatchPayload.resolution_notes = resolutionNotes;
        rawPatchPayload.resolution_note = resolutionNotes;
      }
      if (assignedOfficer) rawPatchPayload.assigned_officer = assignedOfficer;

      let ledgerTokenNote = '';
      if (patchSigCheck.ok && (patchSigCheck.isFreshSignature || isClosingTicket)) {
        const signerName = patchSigCheck.signerName;
        const badgeId = patchSigCheck.badgeId;
        const method = patchSigCheck.method;
        const ledgerToken =
          patchSigCheck.isFreshSignature || !ticket.signatureLedgerToken
            ? buildSignatureLedgerToken(
                ticketId,
                signerName,
                patchSigCheck.canvasDataUrl ?? `TYPED:${signerName}|${badgeId ?? ''}`,
                nowIso,
                badgeId,
                method
              )
            : ticket.signatureLedgerToken;
        signatureRecordStore.set(ticketId, {
          inspectorSignatureUrl: patchSigCheck.canvasDataUrl,
          signatureLedgerToken: ledgerToken,
          signedByOfficer: signerName,
          signedOfficerBadgeId: badgeId,
          signatureMethod: method,
          signedAt: nowIso,
        });
        if (patchSigCheck.canvasDataUrl) {
          rawPatchPayload.inspector_signature_url = patchSigCheck.canvasDataUrl;
        }
        rawPatchPayload.signature_ledger_token = ledgerToken;
        rawPatchPayload.signed_by_officer = badgeId ? `${signerName} (${badgeId})` : signerName;
        rawPatchPayload.signed_at = nowIso;
        ledgerTokenNote = ` | Signed by: ${signerName} | Badge: ${badgeId || 'N/A'} | Method: ${method} | Case: ${ticketId} | Timestamp: ${nowIso} | Ledger: ${ledgerToken.slice(0, 12)}`;
      }

      const patchPayload = await filterPayloadForTable('active_grievances', rawPatchPayload);

      const { data: updated, error: updErr } = await supabase
        .from('active_grievances')
        .update(patchPayload)
        .eq('grievance_id', ticketId)
        .select('*')
        .single();

      if (updErr) return res.status(502).json({ error: updErr.message });

      const statusAuditPayload = await filterPayloadForTable('audit_logs', {
        grievance_id: ticketId,
        taluka: ticket.taluka,
        actor: 'OFFICER_CMD',
        action: `TICKET_STATUS_${String(patchPayload.status ?? ticket.status)
          .toUpperCase()
          .replace(/\s+/g, '_')}`,
        reasoning: `Officer updated ${ticketId} status to ${patchPayload.status ?? ticket.status}${resolutionNotes ? ` (${resolutionNotes})` : ''}${ledgerTokenNote}.`,
        policy_rule_applied: 'OFFICER_COMMAND_UPDATE',
        latency_ms: 45,
      });

      const { data: auditRow } = await supabase
        .from('audit_logs')
        .insert(statusAuditPayload)
        .select('*')
        .single();

      if (auditRow) {
        broadcastEvent('audit', mapSupabaseAuditRow(auditRow as Record<string, unknown>));
      }

      if (isClosingTicket) {
        const existingRuntime = getCaseRuntimeState(ticketId);
        if (existingRuntime) {
          upsertCaseRuntimeState(ticketId, {
            ...existingRuntime,
            needsHumanIntervention: false,
            humanInterventionReason: null,
            updatedAt: nowIso,
          });
        }
      }

      broadcastEvent('state_sync', { updatedTicketId: ticketId });
      return res.json({
        ticket: mapSupabaseGrievanceToTicket(updated as Record<string, unknown>),
      });
    }

    // Fallback in-memory update when Supabase env vars are not configured
    const rawFallback = fallbackTickets.find((t) => t.id === ticketId);
    if (!rawFallback) return res.status(404).json({ error: 'Ticket not found.' });
    const ticket = applyRuntimePolicyToTicket(rawFallback);

    if (action === 'dispute') {
      const disputeReason = sanitizeString(req.body?.disputeReason, 800);
      if (!disputeReason) return res.status(400).json({ error: 'Dispute reason is required.' });
      try {
        const escalation = advanceCaseEscalation({
          ticket,
          reason: `Ombudsman dispute reopened: ${disputeReason}`,
          isDispute: true,
        });
        let evaluation = {
          validDispute: true,
          reviewNote: `Escalated to Level ${escalation.advancedToLevel} (${escalation.role}, +${escalation.timerHours}h timer).`,
          recommendedSlaHours: escalation.timerHours,
          durationMs: 25,
        };
        if (isGeminiConfigured()) {
          try {
            const aiEval = await evaluateDisputeClaim(ticket, disputeReason);
            evaluation = { ...aiEval, recommendedSlaHours: escalation.timerHours };
          } catch {
            // Deterministic fallback
          }
        }
        rawFallback.status = 'Disputed';
        rawFallback.routingMode = 'HUMAN_REVIEW';
        rawFallback.slaRisk = 'HIGH';
        rawFallback.disputeReason = disputeReason;
        rawFallback.updatedAt = nowIso;
        const updatedFallback = applyRuntimePolicyToTicket(rawFallback);
        const fbIdx = fallbackTickets.findIndex((t) => t.id === ticketId);
        if (fbIdx >= 0) fallbackTickets[fbIdx] = updatedFallback;
        pushFallbackAudit({
          actor: 'AI_SYSTEM',
          action: 'DISPUTE_REVIEW_REOPENED',
          ticketId: ticket.id,
          taluka: ticket.taluka,
          details: evaluation.reviewNote,
          latencyMs: evaluation.durationMs,
          model: 'gemini-2.5-flash',
        });
        return res.json({ ticket: updatedFallback, evaluation, escalation });
      } catch (err) {
        const message = err instanceof Error ? err.message : 'Dispute evaluation failed.';
        return res.status(502).json({ error: message });
      }
    }

    const nextStatus = sanitizeString(req.body?.status, 30) as TicketStatus;
    const resolutionNotes = sanitizeString(req.body?.resolutionNotes, 800);
    const assignedOfficer = sanitizeString(req.body?.assignedOfficer, 120);
    const rawFallbackSig =
      req.body?.inspectorSignatureData ?? req.body?.inspector_signature_data;
    const parsedFallbackSig = rawFallbackSig ? validateImageDataUrl(rawFallbackSig) : null;
    if (rawFallbackSig && !parsedFallbackSig) {
      return res.status(400).json({ error: 'Invalid inspector signature format or size.' });
    }

    const isClosingFallback = Boolean(nextStatus && isResolvedStatus(nextStatus));
    if (isClosingFallback && nextStatus === 'AI_AUTO_CLOSED' && isTicketUnderHumanReview(ticket)) {
      return res.status(400).json({
        error: 'Human-review cases cannot be auto-closed. Officer approval and signature required.',
        code: 'AUTO_CLOSE_BLOCKED',
        requiresHumanReview: true,
      });
    }
    const fbPatchSigCheck = validateRequestOfficerSignature({
      body: req.body as Record<string, unknown>,
      ticket,
      fallbackOfficerName: assignedOfficer || ticket.assignedOfficer,
    });
    if (isClosingFallback && isTicketUnderHumanReview(ticket) && !fbPatchSigCheck.ok) {
      return res.status(400).json({
        error: fbPatchSigCheck.error,
        code: 'SIGNATURE_REQUIRED',
        requiresHumanReview: true,
        reasons: ticket.humanReviewReasons ?? [],
      });
    }
    if (isClosingFallback) {
      const evidenceCheck = checkEvidenceModeRequirement({
        ticket,
        afterPhotoUrl: ticket.afterPhotoUrl,
        resolutionNotes,
      });
      if (!evidenceCheck.ok) {
        return res.status(400).json({
          error: evidenceCheck.error,
          evidenceMode: evidenceCheck.evidenceMode,
        });
      }
    }

    let fbLedgerNote = '';
    if (fbPatchSigCheck.ok && (fbPatchSigCheck.isFreshSignature || isClosingFallback)) {
      const signerName = fbPatchSigCheck.signerName;
      const badgeId = fbPatchSigCheck.badgeId;
      const method = fbPatchSigCheck.method;
      const ledgerToken =
        fbPatchSigCheck.isFreshSignature || !ticket.signatureLedgerToken
          ? buildSignatureLedgerToken(
              ticketId,
              signerName,
              fbPatchSigCheck.canvasDataUrl ?? `TYPED:${signerName}|${badgeId ?? ''}`,
              nowIso,
              badgeId,
              method
            )
          : ticket.signatureLedgerToken;
      rawFallback.inspectorSignatureUrl = fbPatchSigCheck.canvasDataUrl;
      rawFallback.signatureLedgerToken = ledgerToken;
      rawFallback.signedByOfficer = signerName;
      rawFallback.signedOfficerBadgeId = badgeId;
      rawFallback.signatureMethod = method;
      rawFallback.signedAt = nowIso;
      fbLedgerNote = ` | Signed by: ${signerName} | Badge: ${badgeId || 'N/A'} | Method: ${method} | Case: ${ticketId} | Timestamp: ${nowIso} | Ledger: ${ledgerToken.slice(0, 12)}`;
    }

    if (nextStatus) rawFallback.status = nextStatus;
    if (resolutionNotes) rawFallback.resolutionNotes = resolutionNotes;
    if (assignedOfficer) rawFallback.assignedOfficer = assignedOfficer;
    if (isClosingFallback) {
      rawFallback.needsHumanIntervention = false;
      rawFallback.humanInterventionReason = null;
      const existingFbRt = getCaseRuntimeState(ticketId);
      if (existingFbRt) {
        upsertCaseRuntimeState(ticketId, {
          ...existingFbRt,
          needsHumanIntervention: false,
          humanInterventionReason: null,
          updatedAt: nowIso,
        });
      }
    }
    rawFallback.updatedAt = nowIso;
    const updatedFb = applyRuntimePolicyToTicket(rawFallback);
    const fbIdx = fallbackTickets.findIndex((t) => t.id === ticketId);
    if (fbIdx >= 0) fallbackTickets[fbIdx] = updatedFb;
    pushFallbackAudit({
      actor: 'OFFICER_CMD',
      action: `TICKET_STATUS_${String(nextStatus || ticket.status).toUpperCase().replace(/\s+/g, '_')}`,
      ticketId,
      taluka: ticket.taluka,
      details: `Officer updated ${ticketId} status to ${nextStatus || ticket.status}${resolutionNotes ? ` (${resolutionNotes})` : ''}${fbLedgerNote}.`,
      policyRuleApplied: 'OFFICER_COMMAND_UPDATE',
      latencyMs: 30,
    });
    return res.json({ ticket: updatedFb });
  });

  // Advance case escalation tier on missed deadline / overdue review (V4+ tiered escalation)
  app.post('/api/tickets/:id/escalate', async (req: Request, res: Response) => {
    await ensureBootstrappedFromSupabase();
    const ticketId = sanitizeString(req.params.id, 60);
    const reason = sanitizeString(req.body?.reason, 400) || 'Missed SLA / escalation timer deadline';
    const rawNowOverride = sanitizeString(req.body?.nowOverride, 60);
    const nowOverride =
      rawNowOverride && Number.isFinite(Date.parse(rawNowOverride)) ? rawNowOverride : undefined;
    const nowIso = new Date().toISOString();
    const supabase = getSupabaseAdminOptional();

    if (supabase) {
      const { data: existingRow, error: fetchErr } = await supabase
        .from('active_grievances')
        .select('*')
        .eq('grievance_id', ticketId)
        .maybeSingle();

      if (fetchErr) return res.status(502).json({ error: fetchErr.message });
      if (!existingRow) return res.status(404).json({ error: 'Ticket not found.' });

      const ticket = mapSupabaseGrievanceToTicket(existingRow as Record<string, unknown>);
      if (isResolvedStatus(ticket.status)) {
        return res.status(400).json({ error: 'Cannot escalate a resolved/closed grievance.' });
      }

      const escalation = advanceCaseEscalation({
        ticket,
        reason,
        isDispute: false,
        nowOverride,
      });

      const nextStatus: TicketStatus = escalation.flaggedHumanIntervention
        ? 'Human Review'
        : 'Escalated';
      const nextRoutingMode = escalation.flaggedHumanIntervention
        ? 'HUMAN_REVIEW'
        : ticket.routingMode ?? 'AUTO_DISPATCH';
      const nextAlert = escalation.flaggedHumanIntervention
        ? `HUMAN INTERVENTION REQUIRED: ${ticketId} overdue at top SENIOR escalation tier.`
        : `ESCALATED LEVEL ${escalation.advancedToLevel} (${escalation.role} · +${escalation.timerHours}h): ${reason}`;

      const patchPayload = await filterPayloadForTable('active_grievances', {
        status: nextStatus,
        routing_mode: nextRoutingMode,
        sla_risk: 'HIGH',
        supervisor_alert: nextAlert,
        updated_at: nowIso,
      });

      const { data: updated, error: updErr } = await supabase
        .from('active_grievances')
        .update(patchPayload)
        .eq('grievance_id', ticketId)
        .select('*')
        .single();

      if (updErr) return res.status(502).json({ error: updErr.message });

      const auditAction = escalation.flaggedHumanIntervention
        ? 'HUMAN_INTERVENTION_REQUIRED'
        : 'SLA_ESCALATION_ADVANCED';
      const auditPayload = await filterPayloadForTable('audit_logs', {
        grievance_id: ticketId,
        taluka: ticket.taluka,
        actor: 'OFFICER_CMD',
        action: auditAction,
        reasoning: `Escalated ${ticketId} to Level ${escalation.advancedToLevel} (${escalation.role}, timer +${escalation.timerHours}h -> ${escalation.newTimerDeadline}). Original submission ${ticket.createdAt} & prior deadlines preserved. ${escalation.humanInterventionReason ?? reason}`,
        policy_rule_applied: auditAction,
        latency_ms: 20,
      });
      const { data: auditRow } = await supabase
        .from('audit_logs')
        .insert(auditPayload)
        .select('*')
        .single();
      if (auditRow) {
        broadcastEvent('audit', mapSupabaseAuditRow(auditRow as Record<string, unknown>));
      }

      pushTrace({
        stage: 'SLA_WATCHDOG',
        title: escalation.flaggedHumanIntervention
          ? `HUMAN INTERVENTION FLAGGED (${ticketId})`
          : `Escalated ${ticketId} -> Level ${escalation.advancedToLevel} (${escalation.role})`,
        endpoint: `POST /api/tickets/${ticketId}/escalate`,
        status: 'warning',
        durationMs: 20,
        payload: {
          grievance_id: ticketId,
          level: escalation.advancedToLevel,
          role: escalation.role,
          timerHours: escalation.timerHours,
          newTimerDeadline: escalation.newTimerDeadline,
          needsHumanIntervention: escalation.flaggedHumanIntervention,
        },
      });

      broadcastEvent('state_sync', { escalatedTicketId: ticketId });
      return res.json({
        ticket: mapSupabaseGrievanceToTicket(updated as Record<string, unknown>),
        escalation,
      });
    }

    // Fallback in-memory path
    const rawFallback = fallbackTickets.find((t) => t.id === ticketId);
    if (!rawFallback) return res.status(404).json({ error: 'Ticket not found.' });
    const ticket = applyRuntimePolicyToTicket(rawFallback);
    if (isResolvedStatus(ticket.status)) {
      return res.status(400).json({ error: 'Cannot escalate a resolved/closed grievance.' });
    }

    const escalation = advanceCaseEscalation({
      ticket,
      reason,
      isDispute: false,
      nowOverride,
    });
    rawFallback.status = escalation.flaggedHumanIntervention ? 'Human Review' : 'Escalated';
    if (escalation.flaggedHumanIntervention) {
      rawFallback.routingMode = 'HUMAN_REVIEW';
    }
    rawFallback.slaRisk = 'HIGH';
    rawFallback.supervisorAlert = escalation.flaggedHumanIntervention
      ? `HUMAN INTERVENTION REQUIRED: ${ticketId} overdue at top SENIOR escalation tier.`
      : `ESCALATED LEVEL ${escalation.advancedToLevel} (${escalation.role} · +${escalation.timerHours}h): ${reason}`;
    rawFallback.updatedAt = nowIso;

    const updatedFb = applyRuntimePolicyToTicket(rawFallback);
    const fbIdx = fallbackTickets.findIndex((t) => t.id === ticketId);
    if (fbIdx >= 0) fallbackTickets[fbIdx] = updatedFb;

    pushFallbackAudit({
      actor: 'OFFICER_CMD',
      action: escalation.flaggedHumanIntervention
        ? 'HUMAN_INTERVENTION_REQUIRED'
        : 'SLA_ESCALATION_ADVANCED',
      ticketId: ticket.id,
      taluka: ticket.taluka,
      details: `Escalated ${ticketId} to Level ${escalation.advancedToLevel} (${escalation.role}, +${escalation.timerHours}h).`,
      latencyMs: 20,
    });

    broadcastEvent('state_sync', { escalatedTicketId: ticketId });
    return res.json({ ticket: updatedFb, escalation });
  });

  // Officer Case Inspection AI Deep Analysis
  app.post('/api/tickets/:id/analyze', async (req: Request, res: Response) => {
    const ticketId = sanitizeString(req.params.id, 60);
    const supabase = getSupabaseAdminOptional();

    let ticket: GrievanceTicket | undefined;
    if (supabase) {
      const { data } = await supabase
        .from('active_grievances')
        .select('*')
        .eq('grievance_id', ticketId)
        .maybeSingle();
      if (data) ticket = mapSupabaseGrievanceToTicket(data as Record<string, unknown>);
    } else {
      ticket = fallbackTickets.find((t) => t.id === ticketId);
    }

    if (!ticket) return res.status(404).json({ error: 'Ticket not found.' });

    try {
      const analysis = await analyzeCaseForOfficer(ticket);
      ticket.aiActionPlan = analysis.actionPlan;

      if (supabase) {
        const analyzeAuditPayload = await filterPayloadForTable('audit_logs', {
          grievance_id: ticket.id,
          taluka: ticket.taluka,
          actor: 'AI_SYSTEM',
          model: 'gemini-2.5-flash',
          confidence: ticket.aiConfidence,
          action: 'OFFICER_CASE_BRIEF_GENERATED',
          reasoning: analysis.actionPlan,
          policy_rule_applied: 'OFFICER_ADVISOR_RAG_BRIEF',
          latency_ms: analysis.durationMs,
        });
        const { data: auditRow } = await supabase
          .from('audit_logs')
          .insert(analyzeAuditPayload)
          .select('*')
          .single();
        if (auditRow) {
          broadcastEvent('audit', mapSupabaseAuditRow(auditRow as Record<string, unknown>));
        }
      } else {
        pushFallbackAudit({
          actor: 'AI_SYSTEM',
          action: 'OFFICER_CASE_BRIEF_GENERATED',
          ticketId: ticket.id,
          taluka: ticket.taluka,
          details: analysis.actionPlan,
          latencyMs: analysis.durationMs,
          model: 'gemini-2.5-flash',
        });
      }

      pushTrace({
        stage: 'INTAKE_TRIAGE',
        title: `Officer Field Brief Generated (${ticket.id})`,
        endpoint: 'POST /api/tickets/:id/analyze',
        status: 'completed',
        durationMs: analysis.durationMs,
        payload: {
          grievance_id: ticket.id,
          checklistCount: analysis.verificationChecklist.length,
        },
      });

      return res.json({ ticket, analysis });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Case analysis failed.';
      return res.status(502).json({ error: message });
    }
  });

  // Dispatch unified field squad for a Duplicate Incident Cluster
  app.post('/api/clusters/:id/dispatch', async (req: Request, res: Response) => {
    const clusterId = sanitizeString(req.params.id, 80);
    const supabase = getSupabaseAdminOptional();

    if (supabase) {
      const { data: updatedRows, error } = await supabase
        .from('active_grievances')
        .update({ status: 'In Progress', updated_at: new Date().toISOString() })
        .eq('cluster_id', clusterId)
        .in('status', ['Open', 'Escalated', 'Human Review'])
        .select('*');

      if (error) return res.status(502).json({ error: error.message });

      const first = (updatedRows?.[0] as Record<string, unknown> | undefined);
      const dispatchAudit = await filterPayloadForTable('audit_logs', {
        actor: 'OFFICER_CMD',
        action: 'CLUSTER_CREW_DISPATCHED',
        taluka: first?.taluka ? String(first.taluka) : null,
        reasoning: `Dispatched unified field team for cluster ${clusterId} covering ${(updatedRows ?? []).length} active grievances.`,
        policy_rule_applied: 'CLUSTER_BATCH_DISPATCH',
        latency_ms: 48,
      });
      await supabase.from('audit_logs').insert(dispatchAudit);

      pushTrace({
        stage: 'WEBHOOK_DISPATCH',
        title: `Cluster Squad Dispatch (${clusterId})`,
        endpoint: `POST /api/clusters/${clusterId}/dispatch`,
        status: 'dispatched',
        durationMs: 48,
        payload: {
          cluster_id: clusterId,
          updatedTickets: (updatedRows ?? []).map((r: Record<string, unknown>) => r.grievance_id),
        },
      });

      broadcastEvent('state_sync', { dispatchedClusterId: clusterId });
      return res.json({ ok: true, clusterId });
    }

    const cluster = fallbackClusters.find((c) => c.id === clusterId);
    if (!cluster) return res.status(404).json({ error: 'Cluster not found.' });
    cluster.mergedStatus = 'Dispatched';
    for (const tid of cluster.ticketIds) {
      const t = fallbackTickets.find((item) => item.id === tid);
      if (t && t.status !== 'Resolved') t.status = 'In Progress';
    }
    return res.json({ ok: true, cluster });
  });

  // Trigger live SLA Watchdog sweep
  app.post('/api/webhooks/ping', async (_req: Request, res: Response) => {
    const supabase = getSupabaseAdminOptional();
    let breachedIds: string[] = [];
    let totalActive = 0;

    if (supabase) {
      const { data } = await supabase
        .from('active_grievances')
        .select('grievance_id, status, sla_due_at, sla_risk')
        .not('status', 'in', '("Resolved","RESOLVED","AI_AUTO_CLOSED")');
      const rows = (data as Record<string, unknown>[] | null) ?? [];
      totalActive = rows.length;
      breachedIds = rows
        .filter((r) => {
          const s = getSlaDeadlineStatus(String(r.sla_due_at ?? ''), String(r.status ?? ''));
          return s.isOverdue || s.isNearBreach;
        })
        .map((r) => String(r.grievance_id));

      const watchdogAudit = await filterPayloadForTable('audit_logs', {
        actor: 'AI_SYSTEM',
        action: 'SLA_WATCHDOG_SWEEP',
        reasoning: `Scanned ${totalActive} active grievances; flagged ${breachedIds.length} HIGH-risk or overdue SLA cases.`,
        policy_rule_applied: 'SLA_PROACTIVE_WATCHDOG',
        latency_ms: 62,
      });
      await supabase.from('audit_logs').insert(watchdogAudit);
    } else {
      totalActive = fallbackTickets.filter((t) => !isResolvedStatus(t.status)).length;
      breachedIds = fallbackTickets
        .filter(
          (t) =>
            !isResolvedStatus(t.status) && new Date(t.slaDeadline).getTime() < Date.now()
        )
        .map((t) => t.id);
    }

    const trace = pushTrace({
      stage: 'SLA_WATCHDOG',
      title: `SLA Watchdog Sweep (${breachedIds.length} Flagged)`,
      endpoint: 'POST /api/webhooks/ping',
      status: breachedIds.length > 0 ? 'warning' : 'completed',
      durationMs: 62,
      payload: { totalActive, breachedIds },
    });

    return res.json({ trace, breachedCount: breachedIds.length });
  });

  // Explicit API 404 JSON handler so unmatched /api/* never falls through to Vite HTML or static SPA index.html
  app.use('/api', (_req: Request, res: Response) => {
    return res.status(404).type('application/json').json({ error: 'API endpoint not found.' });
  });

  // Express JSON error-handling middleware
  app.use((err: any, _req: Request, res: Response, next: NextFunction) => {
    if (res.headersSent) return next(err);
    console.error('[Server Error]', err);
    return res.status(err.status || 500).type('application/json').json({
      error: err.message || 'Internal server error.',
    });
  });

  // Serve robots.txt & sitemap.xml explicitly from dist/ (prod) or public/ before SPA fallback
  app.get('/robots.txt', (_req, res) => {
    const distRobots = path.resolve(__dirname, 'dist', 'robots.txt');
    const publicRobots = path.resolve(__dirname, 'public', 'robots.txt');
    const filePath = fs.existsSync(distRobots) ? distRobots : publicRobots;
    if (fs.existsSync(filePath)) {
      res.setHeader('Content-Type', 'text/plain; charset=utf-8');
      return res.sendFile(filePath);
    }
    return res
      .type('text/plain; charset=utf-8')
      .send('User-agent: *\nAllow: /\nSitemap: https://surajya-ai.onrender.com/sitemap.xml\n');
  });

  app.get('/sitemap.xml', (_req, res) => {
    const distSitemap = path.resolve(__dirname, 'dist', 'sitemap.xml');
    const publicSitemap = path.resolve(__dirname, 'public', 'sitemap.xml');
    const filePath = fs.existsSync(distSitemap) ? distSitemap : publicSitemap;
    if (fs.existsSync(filePath)) {
      res.setHeader('Content-Type', 'application/xml; charset=utf-8');
      return res.sendFile(filePath);
    }
    return res.status(404).type('application/xml; charset=utf-8').send('');
  });

  // Vite dev middleware vs static production serving
  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: false,
        ws: false,
      },
      appType: 'spa',
    });

    app.get('/manifest.json', (_req, res) => {
      res.setHeader('Content-Type', 'application/manifest+json');
      res.json({
        id: '/',
        name: 'Surajya AI — Civic Agentic Grievance Redressal',
        short_name: 'Surajya AI',
        description:
          'Civic Agentic Grievance Redressal platform for Nanded District with AI triage, SLA watchdog, and GIS taluka analytics.',
        theme_color: '#050507',
        background_color: '#050507',
        display: 'standalone',
        start_url: '/',
        scope: '/',
        icons: [
          { src: '/pwa-192x192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
          { src: '/pwa-512x512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
          {
            src: '/pwa-maskable-192x192.png',
            sizes: '192x192',
            type: 'image/png',
            purpose: 'maskable',
          },
          {
            src: '/pwa-maskable-512x512.png',
            sizes: '512x512',
            type: 'image/png',
            purpose: 'maskable',
          },
        ],
      });
    });

    app.use('/@vite/client', (req, res, next) => {
      if (req.method !== 'GET') return next();
      delete req.headers['if-none-match'];
      const originalEnd = res.end.bind(res);
      const chunks: Buffer[] = [];
      res.write = ((chunk: unknown) => {
        if (chunk) {
          chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk)));
        }
        return true;
      }) as typeof res.write;
      res.end = ((chunk?: unknown, ...rest: unknown[]) => {
        if (chunk) {
          chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk)));
        }
        const raw = Buffer.concat(chunks).toString('utf8');
        const patched = raw
          .replace(
            'transport.connect(createHMRHandler(handleMessage));',
            '/* HMR disabled: WebSocket connect skipped */'
          )
          .replace(
            'setupForwardConsoleHandler(transport, forwardConsole);',
            '/* HMR disabled: console forward skipped */'
          )
          .replace(
            'else throw new SendBeforeConnectError("send was called before connect");',
            'else return;'
          );
        res.removeHeader('Content-Length');
        res.removeHeader('ETag');
        res.setHeader('Content-Length', String(Buffer.byteLength(patched, 'utf8')));
        return (originalEnd as (...args: unknown[]) => Response)(patched, ...rest);
      }) as typeof res.end;
      next();
    });

    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      const indexFile = path.join(distDir, 'index.html');
      if (fs.existsSync(indexFile)) {
        res.sendFile(indexFile);
      } else {
        res.status(404).send('Build output not found.');
      }
    });
  }

  const server = app.listen(PORT, '0.0.0.0', () => {
    console.log(`Surajya AI server listening on http://0.0.0.0:${PORT}`);
  });

  const handleShutdown = async () => {
    await shutdownLangfuse();
    server.close(() => process.exit(0));
  };
  process.once('SIGTERM', handleShutdown);
  process.once('SIGINT', handleShutdown);
}

startServer();
