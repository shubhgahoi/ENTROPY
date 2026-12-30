import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { parse as parseCsv } from 'csv-parse/sync';
import {
  type CategoryMasterRow,
  type DeadlineHistoryItem,
  DEFAULT_LOCATION_NAME,
  type DepartmentDirectoryEntry,
  type DynamicFieldValidationResult,
  type EffectivePolicyResolution,
  type EscalationRole,
  type EvidenceMode,
  type GrievanceTicket,
  type InvalidFieldDetail,
  type LocalPolicyRule,
  type PolicyCaseReevaluationDiff,
  type PolicyCategoryEntry,
  type PolicyFieldSchema,
  type PolicyLabStatusResponse,
  type PolicyReevaluationSummary,
  type PolicyRowCounts,
  type PolicyValidationErrorDetail,
  type PolicyVersionLogEntry,
  type RoutingMode,
  type TalukaName,
} from '../src/types.ts';
import { getSupabaseAdminOptional, getSupabaseSchemaDefinitions } from './clients.ts';
import { TALUKA_METADATA } from './nandedData.ts';
import {
  computeEffectiveSlaRisk,
  evaluateHumanReviewRequirement,
  type FieldVerificationBucket,
  isStaleSlaRiskReasonOnly,
  parsePolicyBoolean,
} from '../src/utils/humanReviewGuard.ts';

const POLICY_STATE_FILE = path.resolve(process.cwd(), '.data', 'policy-snapshots.json');
const CASE_RUNTIME_STATE_FILE = path.resolve(process.cwd(), '.data', 'policy-case-state.json');
export const DEMO_REFERENCE_DATE = '2026-12-29';

export function getPolicyDemoNow(nowOverride?: string | Date): Date {
  if (nowOverride instanceof Date && !Number.isNaN(nowOverride.getTime())) {
    return nowOverride;
  }
  if (typeof nowOverride === 'string' && nowOverride.trim()) {
    const parsed = new Date(nowOverride);
    if (!Number.isNaN(parsed.getTime())) return parsed;
  }
  const actualNow = new Date();
  if (actualNow.toISOString().slice(0, 10) === DEMO_REFERENCE_DATE) {
    return actualNow;
  }
  return new Date(`${DEMO_REFERENCE_DATE}T23:59:59.000Z`);
}

export function addCalendarDaysIso(createdAtIso: string, slaDays: number): string {
  const base = new Date(createdAtIso);
  if (Number.isNaN(base.getTime())) {
    const fallback = getPolicyDemoNow();
    fallback.setUTCDate(fallback.getUTCDate() + Math.max(1, Math.round(slaDays)));
    return fallback.toISOString();
  }
  const result = new Date(base.getTime());
  result.setUTCDate(result.getUTCDate() + Math.max(1, Math.round(slaDays)));
  return result.toISOString();
}

export function addHoursIso(baseIso: string, hours: number): string {
  const base = new Date(baseIso);
  const startMs = Number.isNaN(base.getTime()) ? getPolicyDemoNow().getTime() : base.getTime();
  return new Date(startMs + Math.max(0.01, hours) * 3600_000).toISOString();
}

export function parseVersionNumber(
  versionName: string,
  hint?: { hasPipeEscalation?: boolean; hasEvidenceMode?: boolean }
): number {
  const m = String(versionName || '').trim().match(/v?(\d+)/i);
  if (m && m[1]) {
    const parsed = Number(m[1]);
    if (Number.isFinite(parsed) && parsed >= 0) return parsed;
  }
  if (hint?.hasPipeEscalation) return 4;
  if (hint?.hasEvidenceMode) return 3;
  return 2;
}

export function isClosedTicketStatus(status: string): boolean {
  const s = String(status || '').trim();
  return s === 'Resolved' || s === 'RESOLVED' || s === 'AI_AUTO_CLOSED';
}

const ALLOWED_FIELD_TYPES = new Set([
  'text',
  'textarea',
  'string',
  'number',
  'integer',
  'int',
  'float',
  'decimal',
  'boolean',
  'bool',
  'select',
  'dropdown',
  'enum',
  'multiselect',
  'date',
  'datetime',
  'time',
  'phone',
  'tel',
  'email',
  'file',
  'image',
  'photo',
  'audio',
  'location',
  'coordinates',
  'latlng',
  'gps',
  'url',
  'hidden',
]);

export interface ActivePolicySnapshot {
  versionName: string;
  versionNumber?: number;
  activatedAt: string;
  contentHash: string;
  departments: DepartmentDirectoryEntry[];
  categories: PolicyCategoryEntry[];
  localRules: LocalPolicyRule[];
  fields: PolicyFieldSchema[];
}

interface PersistedPolicyState {
  activeSnapshot: ActivePolicySnapshot | null;
  versionLog: PolicyVersionLogEntry[];
  snapshotsByKey: Record<string, ActivePolicySnapshot>;
  bootstrappedFromSupabase: boolean;
  lastReevaluationSummary?: PolicyReevaluationSummary | null;
}

const DEFAULT_DEPARTMENTS: DepartmentDirectoryEntry[] = [
  {
    department_id: 'DEPT-WATER',
    department_name: 'Water Supply & Sanitation',
    taluka: 'ALL',
    officer_name: 'Er. Ramesh Kulkarni (EE Water)',
    officer_email: 'water.nanded@surajya.gov.in',
    officer_phone: '+91 2462 235101',
    supervisor_name: 'District Water Control',
    supervisor_phone: '+91 2462 235001',
    mock_webhook_id: 'wh-nanded-water',
    escalation_hours: 24,
  },
  {
    department_id: 'DEPT-ROAD',
    department_name: 'Public Works & Roads',
    taluka: 'ALL',
    officer_name: 'Er. Prakash Deshmukh (EE PWD)',
    officer_email: 'pwd.nanded@surajya.gov.in',
    officer_phone: '+91 2462 235102',
    supervisor_name: 'Superintending Engineer PWD',
    supervisor_phone: '+91 2462 235002',
    mock_webhook_id: 'wh-nanded-roads',
    escalation_hours: 48,
  },
  {
    department_id: 'DEPT-ELEC',
    department_name: 'Electricity & Streetlights',
    taluka: 'ALL',
    officer_name: 'Er. Snehal Joshi (MSEDCL Nodal)',
    officer_email: 'elec.nanded@surajya.gov.in',
    officer_phone: '+91 2462 235103',
    supervisor_name: 'Chief Engineer MSEDCL Nanded',
    supervisor_phone: '+91 2462 235003',
    mock_webhook_id: 'wh-nanded-electricity',
    escalation_hours: 12,
  },
  {
    department_id: 'DEPT-HEALTH',
    department_name: 'Health & Hygiene',
    taluka: 'ALL',
    officer_name: 'Dr. Anand Shinde (DHO Nanded)',
    officer_email: 'health.nanded@surajya.gov.in',
    officer_phone: '+91 2462 235104',
    supervisor_name: 'District Civil Surgeon',
    supervisor_phone: '+91 2462 235004',
    mock_webhook_id: 'wh-nanded-health',
    escalation_hours: 24,
  },
  {
    department_id: 'DEPT-REV',
    department_name: 'Revenue & Land Records',
    taluka: 'ALL',
    officer_name: 'Shri Vivek Chavan (RDC Nanded)',
    officer_email: 'revenue.nanded@surajya.gov.in',
    officer_phone: '+91 2462 235105',
    supervisor_name: 'District Collector Nanded',
    supervisor_phone: '+91 2462 235005',
    mock_webhook_id: 'wh-nanded-revenue',
    escalation_hours: 24,
  },
  {
    department_id: 'DEPT-AGRI',
    department_name: 'Agriculture & Irrigation',
    taluka: 'ALL',
    officer_name: 'Smt. Kavita Patil (DSA Nanded)',
    officer_email: 'agri.nanded@surajya.gov.in',
    officer_phone: '+91 2462 235106',
    supervisor_name: 'Joint Director Agriculture',
    supervisor_phone: '+91 2462 235006',
    mock_webhook_id: 'wh-nanded-agri',
    escalation_hours: 36,
  },
];

const DEFAULT_CATEGORIES: PolicyCategoryEntry[] = [
  {
    id: 'CAT-WATER-01',
    category_id: 'CAT-WATER-01',
    category_name: 'Drinking Water Supply & Pipeline Leakage',
    department: 'Water Supply & Sanitation',
    department_id: 'DEPT-WATER',
    sla_days: 2,
    escalation_hours: 24,
    sensitive: false,
    identity_hiding: false,
    auto_resolution_allowed: true,
  },
  {
    id: 'CAT-ROAD-01',
    category_id: 'CAT-ROAD-01',
    category_name: 'Potholes, Road Damage & Stormwater Drain',
    department: 'Public Works & Roads',
    department_id: 'DEPT-ROAD',
    sla_days: 4,
    escalation_hours: 48,
    sensitive: false,
    identity_hiding: false,
    auto_resolution_allowed: true,
  },
  {
    id: 'CAT-ELEC-01',
    category_id: 'CAT-ELEC-01',
    category_name: 'Transformer Fault, Live Wire & Streetlights',
    department: 'Electricity & Streetlights',
    department_id: 'DEPT-ELEC',
    sla_days: 1,
    escalation_hours: 12,
    sensitive: false,
    identity_hiding: false,
    auto_resolution_allowed: true,
  },
  {
    id: 'CAT-HEALTH-01',
    category_id: 'CAT-HEALTH-01',
    category_name: 'Sanitation, Waste & Primary Health Hygiene',
    department: 'Health & Hygiene',
    department_id: 'DEPT-HEALTH',
    sla_days: 2,
    escalation_hours: 24,
    sensitive: false,
    identity_hiding: false,
    auto_resolution_allowed: true,
  },
  {
    id: 'CAT-REV-01',
    category_id: 'CAT-REV-01',
    category_name: 'Revenue Records & Public Grievances',
    department: 'Revenue & Land Records',
    department_id: 'DEPT-REV',
    sla_days: 5,
    escalation_hours: 48,
    sensitive: false,
    identity_hiding: false,
    auto_resolution_allowed: true,
  },
  {
    id: 'CAT-AGRI-01',
    category_id: 'CAT-AGRI-01',
    category_name: 'Agriculture & Canal Irrigation',
    department: 'Agriculture & Irrigation',
    department_id: 'DEPT-AGRI',
    sla_days: 3,
    escalation_hours: 36,
    sensitive: false,
    identity_hiding: false,
    auto_resolution_allowed: true,
  },
  {
    id: 'CAT-CORR-01',
    category_id: 'CAT-CORR-01',
    category_name: 'Bribery, Official Misconduct & Harassment',
    department: 'Revenue & Land Records',
    department_id: 'DEPT-REV',
    sla_days: 1,
    escalation_hours: 12,
    sensitive: true,
    identity_hiding: true,
    auto_resolution_allowed: false,
  },
];

function computeCanonicalHash(data: {
  departments: DepartmentDirectoryEntry[];
  categories: PolicyCategoryEntry[];
  localRules: LocalPolicyRule[];
  fields: PolicyFieldSchema[];
}): string {
  return crypto
    .createHash('sha256')
    .update(JSON.stringify(data))
    .digest('hex')
    .slice(0, 16);
}

function buildBaselineSnapshot(): ActivePolicySnapshot {
  const payload = {
    departments: structuredClone(DEFAULT_DEPARTMENTS),
    categories: structuredClone(DEFAULT_CATEGORIES),
    localRules: [] as LocalPolicyRule[],
    fields: [] as PolicyFieldSchema[],
  };
  return {
    versionName: 'V0-BASELINE',
    versionNumber: 0,
    activatedAt: new Date().toISOString(),
    contentHash: computeCanonicalHash(payload),
    ...payload,
  };
}

let policyState: PersistedPolicyState = {
  activeSnapshot: null,
  versionLog: [],
  snapshotsByKey: {},
  bootstrappedFromSupabase: false,
  lastReevaluationSummary: null,
};

function loadPersistedPolicyState(): void {
  try {
    if (fs.existsSync(POLICY_STATE_FILE)) {
      const raw = fs.readFileSync(POLICY_STATE_FILE, 'utf8');
      const parsed = JSON.parse(raw) as PersistedPolicyState;
      if (parsed && typeof parsed === 'object') {
        policyState = {
          activeSnapshot: parsed.activeSnapshot ?? null,
          versionLog: Array.isArray(parsed.versionLog) ? parsed.versionLog : [],
          snapshotsByKey:
            parsed.snapshotsByKey && typeof parsed.snapshotsByKey === 'object'
              ? parsed.snapshotsByKey
              : {},
          bootstrappedFromSupabase: Boolean(parsed.bootstrappedFromSupabase),
          lastReevaluationSummary: parsed.lastReevaluationSummary ?? null,
        };
      }
    }
  } catch (err) {
    console.warn('[policyStore] Unable to read persisted policy state:', err);
  }

  if (!policyState.activeSnapshot) {
    const baseline = buildBaselineSnapshot();
    policyState.activeSnapshot = baseline;
    policyState.snapshotsByKey[`${baseline.versionName}::${baseline.contentHash}`] = baseline;
    policyState.versionLog = [
      {
        id: 'VER-BASELINE',
        versionName: baseline.versionName,
        timestamp: baseline.activatedAt,
        status: 'ACTIVE',
        isCurrent: true,
        contentHash: baseline.contentHash,
        rowCounts: {
          departments: baseline.departments.length,
          categories: baseline.categories.length,
          localRules: baseline.localRules.length,
          fields: baseline.fields.length,
        },
        errorDetails: null,
      },
    ];
  }
}

function persistPolicyStateAtomically(): void {
  try {
    const dir = path.dirname(POLICY_STATE_FILE);
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
    const tmpFile = `${POLICY_STATE_FILE}.tmp`;
    fs.writeFileSync(tmpFile, JSON.stringify(policyState, null, 2), 'utf8');
    fs.renameSync(tmpFile, POLICY_STATE_FILE);
  } catch (err) {
    console.warn('[policyStore] Failed to write policy state file:', err);
  }
}

loadPersistedPolicyState();

export function isBlockedPolicyCasesFilename(filename?: string | null): boolean {
  if (!filename) return false;
  const base = path.basename(String(filename)).trim().toLowerCase();
  return base.includes('policy_cases');
}

export function hasBlockedPolicyCasesHeaders(headers: string[]): boolean {
  const lower = new Set(headers.map((h) => h.trim().toLowerCase()));
  return (
    lower.has('expected_routing') ||
    lower.has('expected_department') ||
    lower.has('expected_category') ||
    lower.has('expected_sla_days') ||
    lower.has('expected_human_review') ||
    (lower.has('case_id') && (lower.has('complaint_text') || lower.has('grievance_text')))
  );
}

interface ParsedCsvTable {
  headers: string[];
  headerMap: Map<string, string>; // lowercase -> exact header
  rows: Array<{ rowNumber: number; record: Record<string, string> }>;
}

function parseCsvBufferStrict(fileLabel: string, buffer: Buffer): ParsedCsvTable {
  if (!buffer || buffer.length === 0) {
    throw {
      file: fileLabel,
      row: 1,
      reason: `Uploaded file "${fileLabel}" is empty.`,
    } satisfies PolicyValidationErrorDetail;
  }

  let text = buffer.toString('utf8');
  if (text.charCodeAt(0) === 0xfeff) {
    text = text.slice(1);
  }
  // Remove any UTF-8 BOM sequences if present
  text = text.replace(/^\uFEFF/, '');

  if (!text.trim()) {
    throw {
      file: fileLabel,
      row: 1,
      reason: `Uploaded file "${fileLabel}" has no CSV headers or content.`,
    } satisfies PolicyValidationErrorDetail;
  }

  let capturedHeaders: string[] = [];
  let records: Record<string, string>[];
  try {
    records = parseCsv(text, {
      bom: true,
      trim: true,
      skip_empty_lines: true,
      relax_column_count: false,
      cast: false,
      columns: (rawHeader: unknown[]) => {
        const cleaned = rawHeader.map((h) => String(h ?? '').replace(/^\uFEFF/, '').trim());
        const seen = new Set<string>();
        for (let i = 0; i < cleaned.length; i += 1) {
          const name = cleaned[i];
          if (!name) {
            throw new Error(`Empty CSV column header at column ${i + 1}.`);
          }
          const lower = name.toLowerCase();
          if (seen.has(lower)) {
            throw new Error(`Duplicate CSV column header "${name}".`);
          }
          seen.add(lower);
        }
        capturedHeaders = cleaned;
        return cleaned;
      },
    }) as Record<string, string>[];
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Malformed CSV syntax';
    const recordMatch = msg.match(/record\s+(\d+)/i);
    const errRow = recordMatch ? Number(recordMatch[1]) + 1 : 1;
    throw {
      file: fileLabel,
      row: errRow,
      reason: `CSV parse error: ${msg}`,
    } satisfies PolicyValidationErrorDetail;
  }

  if (capturedHeaders.length === 0) {
    // Handle header-only CSVs where csv-parse might invoke columns differently
    const firstLine = text.split(/\r?\n/).find((l) => l.trim().length > 0) ?? '';
    const headerParse = parseCsv(firstLine, { bom: true, trim: true }) as string[][];
    if (headerParse[0]?.length) {
      capturedHeaders = headerParse[0].map((h) => String(h ?? '').replace(/^\uFEFF/, '').trim());
    }
  }

  if (hasBlockedPolicyCasesHeaders(capturedHeaders)) {
    throw {
      file: fileLabel,
      row: 1,
      reason: `Blocked: "${fileLabel}" matches policy_cases test-case schema and cannot be imported as policy configuration.`,
    } satisfies PolicyValidationErrorDetail;
  }

  const headerMap = new Map<string, string>();
  for (const h of capturedHeaders) {
    headerMap.set(h.toLowerCase(), h);
  }

  const rows = records.map((rec, idx) => {
    const normalizedRec: Record<string, string> = {};
    for (const h of capturedHeaders) {
      normalizedRec[h.toLowerCase()] = rec[h] !== undefined && rec[h] !== null ? String(rec[h]).trim() : '';
    }
    return {
      rowNumber: idx + 2, // Line 1 = header, Line 2 = first data row
      record: normalizedRec,
    };
  });

  return {
    headers: capturedHeaders,
    headerMap,
    rows,
  };
}

function pickField(record: Record<string, string>, aliases: string[]): string {
  for (const alias of aliases) {
    const lower = alias.toLowerCase();
    if (Object.prototype.hasOwnProperty.call(record, lower)) {
      return record[lower].trim();
    }
  }
  return '';
}

function hasAnyHeader(headerMap: Map<string, string>, aliases: string[]): boolean {
  return aliases.some((a) => headerMap.has(a.toLowerCase()));
}

function parseStrictCsvBoolean(
  raw: string,
  required: boolean,
  file: string,
  row: number,
  columnName: string
): boolean | null {
  if (!raw) {
    if (required) {
      throw {
        file,
        row,
        reason: `Missing required boolean value in column "${columnName}" (expected "True" or "False").`,
      } satisfies PolicyValidationErrorDetail;
    }
    return null;
  }
  const lower = raw.trim().toLowerCase();
  if (lower === 'true') return true;
  if (lower === 'false') return false;
  throw {
    file,
    row,
    reason: `Invalid boolean value "${raw}" in column "${columnName}" (expected "True" or "False").`,
  } satisfies PolicyValidationErrorDetail;
}

function parseStrictPositiveNumber(
  raw: string,
  required: boolean,
  file: string,
  row: number,
  columnName: string
): number | null {
  if (!raw) {
    if (required) {
      throw {
        file,
        row,
        reason: `Missing required numeric value in column "${columnName}".`,
      } satisfies PolicyValidationErrorDetail;
    }
    return null;
  }
  if (!/^-?\d+(\.\d+)?$/.test(raw)) {
    throw {
      file,
      row,
      reason: `Invalid numeric value "${raw}" in column "${columnName}".`,
    } satisfies PolicyValidationErrorDetail;
  }
  const num = Number(raw);
  if (!Number.isFinite(num) || num <= 0) {
    throw {
      file,
      row,
      reason: `Column "${columnName}" must be strictly positive (> 0); received ${raw}.`,
    } satisfies PolicyValidationErrorDetail;
  }
  return num;
}

function parseOptionalNonNegInt(
  raw: string,
  file: string,
  row: number,
  columnName: string,
  mustBePositive = false
): number | null {
  if (!raw) return null;
  if (!/^-?\d+$/.test(raw)) {
    throw {
      file,
      row,
      reason: `Invalid integer "${raw}" in column "${columnName}".`,
    } satisfies PolicyValidationErrorDetail;
  }
  const num = Number(raw);
  if (!Number.isFinite(num) || (mustBePositive ? num <= 0 : num < 0)) {
    throw {
      file,
      row,
      reason: `Column "${columnName}" must be ${mustBePositive ? '> 0' : '>= 0'}; received ${raw}.`,
    } satisfies PolicyValidationErrorDetail;
  }
  return num;
}

function parseOptionalNumericBound(
  raw: string,
  file: string,
  row: number,
  columnName: string
): number | null {
  if (!raw) return null;
  if (!/^-?\d+(\.\d+)?$/.test(raw)) {
    throw {
      file,
      row,
      reason: `Invalid numeric bound "${raw}" in column "${columnName}".`,
    } satisfies PolicyValidationErrorDetail;
  }
  const num = Number(raw);
  if (!Number.isFinite(num)) {
    throw {
      file,
      row,
      reason: `Non-finite numeric bound "${raw}" in column "${columnName}".`,
    } satisfies PolicyValidationErrorDetail;
  }
  return num;
}

function parseEvidenceMode(
  raw: string,
  file: string,
  row: number,
  columnName = 'evidence_mode'
): EvidenceMode | null {
  if (!raw) return null;
  const norm = raw.trim().toLowerCase();
  if (norm === 'none' || norm === 'before_after' || norm === 'officer_note') {
    return norm;
  }
  throw {
    file,
    row,
    reason: `Invalid ${columnName} "${raw}" (allowed: "none", "before_after", "officer_note").`,
  } satisfies PolicyValidationErrorDetail;
}

interface ParsedEscalationSpec {
  spec: string | null;
  primaryHours: number | null;
  supervisorHours: number;
  seniorHours: number;
  isTiered: boolean;
}

function parseEscalationHoursSpec(
  raw: string,
  file: string,
  row: number,
  columnName = 'escalation_hours'
): ParsedEscalationSpec {
  if (!raw || !raw.trim()) {
    return {
      spec: null,
      primaryHours: null,
      supervisorHours: 24,
      seniorHours: 12,
      isTiered: false,
    };
  }
  const trimmed = raw.trim();
  if (trimmed.includes('|')) {
    const parts = trimmed.split('|').map((p) => p.trim());
    if (parts.length !== 2 || !parts[0] || !parts[1]) {
      throw {
        file,
        row,
        reason: `Invalid escalation_hours "${raw}" in column "${columnName}" (expected "supervisor|senior", e.g. "24|12").`,
      } satisfies PolicyValidationErrorDetail;
    }
    const sup = parseStrictPositiveNumber(parts[0], true, file, row, columnName) as number;
    const sen = parseStrictPositiveNumber(parts[1], true, file, row, columnName) as number;
    return {
      spec: `${sup}|${sen}`,
      primaryHours: sup,
      supervisorHours: sup,
      seniorHours: sen,
      isTiered: true,
    };
  }

  const single = parseStrictPositiveNumber(trimmed, true, file, row, columnName) as number;
  return {
    spec: String(single),
    primaryHours: single,
    supervisorHours: single,
    seniorHours: 12,
    isTiered: false,
  };
}

function parseIntegerRangeFromConstraint(
  raw: string,
  file: string,
  row: number,
  fieldId: string
): { minValue: number | null; maxValue: number | null } {
  const cleaned = raw.trim();
  if (!cleaned) return { minValue: null, maxValue: null };
  const match = cleaned.match(/^(-?\d+)\s*\.\.\s*(-?\d+)$/);
  if (!match) return { minValue: null, maxValue: null };
  const minVal = Number(match[1]);
  const maxVal = Number(match[2]);
  if (!Number.isInteger(minVal) || !Number.isInteger(maxVal) || minVal > maxVal) {
    throw {
      file,
      row,
      key: fieldId,
      reason: `Invalid integer range "${raw}" for field_id "${fieldId}" (expected whole integers a..b with a <= b).`,
    } satisfies PolicyValidationErrorDetail;
  }
  return { minValue: minVal, maxValue: maxVal };
}

function splitPipeList(raw?: string | null): string[] {
  if (!raw || !raw.trim()) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const part of raw.split('|')) {
    const clean = part.trim();
    if (clean && !seen.has(clean)) {
      seen.add(clean);
      out.push(clean);
    }
  }
  return out;
}

let lastSupabaseHydrateMs = 0;
let lastSupabasePolicySyncStatus: {
  synced: boolean;
  mode: 'supabase' | 'server_file';
  message: string | null;
} = {
  synced: false,
  mode: 'server_file',
  message: null,
};

async function hydrateFromSupabasePolicyVersions(force = false): Promise<boolean> {
  const supabase = getSupabaseAdminOptional();
  if (!supabase) {
    lastSupabasePolicySyncStatus = {
      synced: false,
      mode: 'server_file',
      message: 'Supabase is not configured on this server; active policy is stored in server memory/file only.',
    };
    return false;
  }

  const now = Date.now();
  if (!force && now - lastSupabaseHydrateMs < 2000) {
    return lastSupabasePolicySyncStatus.synced;
  }
  lastSupabaseHydrateMs = now;

  try {
    const schemaDefs = await getSupabaseSchemaDefinitions(force);
    if (!schemaDefs.policy_versions) {
      lastSupabasePolicySyncStatus = {
        synced: false,
        mode: 'server_file',
        message: 'Supabase table "public.policy_versions" does not exist yet. Run the policy_versions SQL in Supabase SQL Editor to enable cross-device sync.',
      };
      return false;
    }

    const { data, error } = await supabase
      .from('policy_versions')
      .select('*')
      .order('created_at', { ascending: false })
      .limit(60);

    if (error) {
      lastSupabasePolicySyncStatus = {
        synced: false,
        mode: 'server_file',
        message: `Supabase policy_versions read warning: ${error.message}`,
      };
      return false;
    }

    const rows = (data as Record<string, unknown>[] | null) ?? [];
    if (rows.length === 0) {
      lastSupabasePolicySyncStatus = {
        synced: true,
        mode: 'supabase',
        message: null,
      };
      return true;
    }

    const hydratedLog: PolicyVersionLogEntry[] = rows.map((r) => ({
      id: String(r.id ?? ''),
      versionName: String(r.version_name ?? 'V0-BASELINE'),
      versionNumber:
        r.version_number !== undefined && r.version_number !== null
          ? Number(r.version_number)
          : undefined,
      timestamp: String(r.created_at ?? new Date().toISOString()),
      status: r.status === 'REJECTED' ? 'REJECTED' : 'ACTIVE',
      isCurrent: Boolean(r.is_current),
      contentHash: String(r.content_hash ?? ''),
      rowCounts: (r.row_counts as PolicyRowCounts) ?? {
        departments: 0,
        categories: 0,
        localRules: 0,
        fields: 0,
      },
      errorDetails: (r.error_details as PolicyValidationErrorDetail | null) ?? null,
      reevaluationSummary:
        (r.reevaluation_summary as PolicyReevaluationSummary | null) ?? null,
    }));

    const currentRow =
      rows.find((r) => Boolean(r.is_current) && r.status === 'ACTIVE' && r.snapshot_payload) ??
      rows.find((r) => r.status === 'ACTIVE' && r.snapshot_payload);

    if (currentRow && currentRow.snapshot_payload && typeof currentRow.snapshot_payload === 'object') {
      const payload = currentRow.snapshot_payload as Partial<ActivePolicySnapshot>;
      if (Array.isArray(payload.departments) && Array.isArray(payload.categories)) {
        const snap: ActivePolicySnapshot = {
          versionName: String(payload.versionName ?? currentRow.version_name ?? 'V0-BASELINE'),
          versionNumber:
            payload.versionNumber !== undefined && payload.versionNumber !== null
              ? Number(payload.versionNumber)
              : currentRow.version_number !== undefined && currentRow.version_number !== null
              ? Number(currentRow.version_number)
              : parseVersionNumber(String(currentRow.version_name ?? 'V0-BASELINE')),
          activatedAt: String(payload.activatedAt ?? currentRow.created_at ?? new Date().toISOString()),
          contentHash: String(payload.contentHash ?? currentRow.content_hash ?? ''),
          departments: payload.departments,
          categories: payload.categories,
          localRules: Array.isArray(payload.localRules) ? payload.localRules : [],
          fields: Array.isArray(payload.fields) ? payload.fields : [],
        };

        const changed =
          !policyState.activeSnapshot ||
          policyState.activeSnapshot.contentHash !== snap.contentHash ||
          policyState.activeSnapshot.versionName !== snap.versionName;

        policyState.activeSnapshot = snap;
        policyState.versionLog = hydratedLog;
        if (currentRow.reevaluation_summary) {
          policyState.lastReevaluationSummary =
            currentRow.reevaluation_summary as PolicyReevaluationSummary;
        }
        policyState.bootstrappedFromSupabase = true;
        if (changed) {
          persistPolicyStateAtomically();
        }
      }
    } else if (hydratedLog.length > 0) {
      policyState.versionLog = hydratedLog;
    }

    lastSupabasePolicySyncStatus = {
      synced: true,
      mode: 'supabase',
      message: null,
    };
    return true;
  } catch (err) {
    lastSupabasePolicySyncStatus = {
      synced: false,
      mode: 'server_file',
      message: err instanceof Error ? err.message : 'Unable to reach Supabase policy_versions.',
    };
    return false;
  }
}

export async function ensureBootstrappedFromSupabase(): Promise<void> {
  // Always attempt lightweight hydration from Supabase policy_versions (throttled 2s)
  const hydrated = await hydrateFromSupabasePolicyVersions(false);
  if (
    hydrated &&
    policyState.activeSnapshot &&
    policyState.activeSnapshot.versionName !== 'V0-BASELINE'
  ) {
    policyState.bootstrappedFromSupabase = true;
    return;
  }

  if (policyState.bootstrappedFromSupabase) return;

  const supabase = getSupabaseAdminOptional();
  if (!supabase) {
    policyState.bootstrappedFromSupabase = true;
    return;
  }

  // Only bootstrap baseline V0 from Supabase if no user snapshot has been uploaded yet
  if (policyState.activeSnapshot && policyState.activeSnapshot.versionName !== 'V0-BASELINE') {
    policyState.bootstrappedFromSupabase = true;
    return;
  }

  try {
    const schemaDefs = await getSupabaseSchemaDefinitions();
    const [catRes, deptRes] = await Promise.all([
      supabase.from('grievance_category_master').select('*'),
      supabase.from('department_directory').select('*'),
    ]);

    const depts: DepartmentDirectoryEntry[] = (
      (deptRes.data as Record<string, unknown>[] | null) ?? []
    )
      .map((d) => {
        const deptId = String(d.department_id ?? d.id ?? '');
        const deptName = String(d.department_name ?? d.department ?? '');
        const rawOfficer = String(d.officer_name ?? '').trim();
        return {
          department_id: deptId,
          department_name: deptName,
          taluka: String(d.taluka ?? d.jurisdiction_mapping ?? 'ALL'),
          officer_name: rawOfficer || `${deptName || 'Department'} Duty Officer`,
          officer_email: String(d.officer_email ?? d.contact_email_demo ?? 'nodal@nanded.gov.in'),
          officer_phone: String(d.officer_phone ?? '+91 2462 235000'),
          supervisor_name: String(d.supervisor_name ?? 'District Collectorate Control'),
          supervisor_phone: String(d.supervisor_phone ?? '+91 2462 235001'),
          mock_webhook_id: String(
            d.mock_webhook_id ?? `wh-${deptId.toLowerCase().replace(/[^a-z0-9]+/g, '-') || 'dept'}`
          ),
          service_scope: d.service_scope ? String(d.service_scope) : null,
          is_real_contact:
            typeof d.is_real_contact === 'boolean' ? d.is_real_contact : null,
          escalation_hours:
            d.escalation_hours !== undefined && d.escalation_hours !== null
              ? Number(d.escalation_hours)
              : null,
        };
      })
      .filter((d) => d.department_id);

    const deptByName = new Map(
      depts.map((d) => [d.department_name.toLowerCase(), d.department_id])
    );

    const cats: PolicyCategoryEntry[] = (
      (catRes.data as Record<string, unknown>[] | null) ?? []
    )
      .map((c) => {
        const cid = String(c.category_id ?? c.id ?? '');
        const deptName = String(
          c.department ?? c.responsible_department ?? c.responsible_department_id ?? ''
        );
        const deptId = String(
          c.department_id ??
            c.responsible_department_id ??
            deptByName.get(deptName.toLowerCase()) ??
            deptName
        );
        return {
          id: cid,
          category_id: cid,
          category_name: String(
            c.category_name ??
              c.name ??
              (c.category && c.subcategory
                ? `${String(c.category)} — ${String(c.subcategory)}`
                : c.category ?? cid)
          ),
          department: deptName || deptId,
          department_id: deptId,
          sla_days: Math.max(1, Number(c.sla_days ?? 2)),
          escalation_hours:
            c.escalation_hours !== undefined && c.escalation_hours !== null
              ? Number(c.escalation_hours)
              : null,
          sensitive: parsePolicyBoolean(c.sensitive) === true,
          identity_hiding: parsePolicyBoolean(c.identity_hiding) === true,
          auto_resolution_allowed:
            c.auto_resolution_allowed === undefined || c.auto_resolution_allowed === null
              ? true
              : parsePolicyBoolean(c.auto_resolution_allowed) ?? true,
          description: c.description ? String(c.description) : null,
        };
      })
      .filter((c) => c.category_id);

    let localRules: LocalPolicyRule[] = [];
    if (schemaDefs.local_rules) {
      const { data: lrData } = await supabase.from('local_rules').select('*');
      localRules = ((lrData as Record<string, unknown>[] | null) ?? []).map((r) => ({
        category_id: String(r.category_id ?? ''),
        taluka: String(r.taluka ?? ''),
        department_id: r.department_id ? String(r.department_id) : null,
        sla_days: r.sla_days !== null && r.sla_days !== undefined ? Number(r.sla_days) : null,
        escalation_hours:
          r.escalation_hours !== null && r.escalation_hours !== undefined
            ? Number(r.escalation_hours)
            : null,
        require_review:
          r.require_review !== null && r.require_review !== undefined
            ? parsePolicyBoolean(r.require_review)
            : null,
        auto_resolution_allowed:
          r.auto_resolution_allowed !== null && r.auto_resolution_allowed !== undefined
            ? parsePolicyBoolean(r.auto_resolution_allowed)
            : null,
        notes: r.notes ? String(r.notes) : null,
      }));
    }

    let fields: PolicyFieldSchema[] = [];
    if (schemaDefs.policy_fields) {
      const { data: fData } = await supabase.from('policy_fields').select('*');
      fields = ((fData as Record<string, unknown>[] | null) ?? []).map((f) => ({
        field_id: String(f.field_id ?? ''),
        field_name: String(f.field_name ?? ''),
        field_type: String(f.field_type ?? 'text'),
        category_id: f.category_id ? String(f.category_id) : null,
        department_id: f.department_id ? String(f.department_id) : null,
        required: parsePolicyBoolean(f.required) === true,
        sensitive: parsePolicyBoolean(f.sensitive) === true,
        pii: parsePolicyBoolean(f.pii) === true,
        visible:
          f.visible === undefined || f.visible === null
            ? true
            : parsePolicyBoolean(f.visible) ?? true,
        min_length: f.min_length !== null && f.min_length !== undefined ? Number(f.min_length) : null,
        max_length: f.max_length !== null && f.max_length !== undefined ? Number(f.max_length) : null,
        display_order:
          f.display_order !== null && f.display_order !== undefined ? Number(f.display_order) : null,
        sla_days: f.sla_days !== null && f.sla_days !== undefined ? Number(f.sla_days) : null,
        escalation_hours:
          f.escalation_hours !== null && f.escalation_hours !== undefined
            ? Number(f.escalation_hours)
            : null,
        options: f.options ? String(f.options) : null,
        description: f.description ? String(f.description) : null,
      }));
    }

    if (cats.length > 0 && depts.length > 0) {
      const payload = {
        departments: depts,
        categories: cats,
        localRules,
        fields,
      };
      const snapshot: ActivePolicySnapshot = {
        versionName: 'V0-BASELINE',
        activatedAt: new Date().toISOString(),
        contentHash: computeCanonicalHash(payload),
        ...payload,
      };
      policyState.activeSnapshot = snapshot;
      policyState.snapshotsByKey[`${snapshot.versionName}::${snapshot.contentHash}`] = snapshot;
      if (policyState.versionLog.length <= 1) {
        policyState.versionLog = [
          {
            id: 'VER-BASELINE',
            versionName: snapshot.versionName,
            timestamp: snapshot.activatedAt,
            status: 'ACTIVE',
            isCurrent: true,
            contentHash: snapshot.contentHash,
            rowCounts: {
              departments: depts.length,
              categories: cats.length,
              localRules: localRules.length,
              fields: fields.length,
            },
            errorDetails: null,
          },
        ];
      }
      persistPolicyStateAtomically();
    }
  } catch (err) {
    console.warn('[policyStore] Supabase bootstrap warning:', err);
  } finally {
    policyState.bootstrappedFromSupabase = true;
  }
}

export function getActivePolicySnapshot(): ActivePolicySnapshot {
  if (!policyState.activeSnapshot) {
    loadPersistedPolicyState();
  }
  return policyState.activeSnapshot as ActivePolicySnapshot;
}

export function getActiveCategoryMasterRows(): CategoryMasterRow[] {
  const snap = getActivePolicySnapshot();
  return snap.categories.map((c) => ({
    id: c.category_id,
    category_name: c.category_name,
    department: c.department,
    sla_days: c.sla_days,
    sensitive: c.sensitive,
    identity_hiding: c.identity_hiding,
    auto_resolution_allowed: c.auto_resolution_allowed,
    description: c.description ?? null,
  }));
}

export function getPolicyVersionLog(): PolicyVersionLogEntry[] {
  return [...policyState.versionLog];
}

export async function getPolicyLabStatus(): Promise<PolicyLabStatusResponse> {
  await hydrateFromSupabasePolicyVersions(true);
  await ensureBootstrappedFromSupabase();
  const snap = getActivePolicySnapshot();
  const versionNumber =
    snap.versionNumber ??
    parseVersionNumber(snap.versionName, {
      hasPipeEscalation:
        snap.categories.some((c) => Boolean(c.escalation_hours_spec?.includes('|'))) ||
        snap.localRules.some((r) => Boolean(r.escalation_hours_spec?.includes('|'))),
      hasEvidenceMode:
        snap.categories.some((c) => Boolean(c.evidence_mode && c.evidence_mode !== 'none')) ||
        snap.localRules.some((r) => Boolean(r.evidence_mode && r.evidence_mode !== 'none')),
    });

  let historicalCount = 0;
  const supabase = getSupabaseAdminOptional();
  if (supabase) {
    try {
      const { count } = await supabase
        .from('mock_grievance_history')
        .select('*', { count: 'exact', head: true });
      historicalCount = count ?? 0;
    } catch {
      historicalCount = 0;
    }
  }

  return {
    activeVersion: snap.versionName,
    activeVersionNumber: versionNumber,
    activeTimestamp: snap.activatedAt,
    contentHash: snap.contentHash,
    rowCounts: {
      departments: snap.departments.length,
      categories: snap.categories.length,
      localRules: snap.localRules.length,
      fields: snap.fields.length,
    },
    departments: snap.departments,
    categories: snap.categories,
    localRules: snap.localRules,
    fields: snap.fields,
    versionLog: getPolicyVersionLog(),
    historicalCount,
    lastReevaluationSummary: policyState.lastReevaluationSummary ?? null,
    supabaseSynced: lastSupabasePolicySyncStatus.synced,
    persistenceMode: lastSupabasePolicySyncStatus.mode,
    supabaseSyncMessage: lastSupabasePolicySyncStatus.message,
  };
}

export interface SnapshotUploadFiles {
  department_directory?: { buffer: Buffer; originalname: string } | null;
  grievance_category_master?: { buffer: Buffer; originalname: string } | null;
  local_rules?: { buffer: Buffer; originalname: string } | null;
  fields?: { buffer: Buffer; originalname: string } | null;
  allUploadedNames?: string[];
}

export interface SnapshotImportOutcome {
  ok: boolean;
  idempotentReplay?: boolean;
  activeSnapshot: ActivePolicySnapshot;
  versionEntry: PolicyVersionLogEntry;
  versionLog: PolicyVersionLogEntry[];
  validationError?: PolicyValidationErrorDetail;
  reevaluationSummary?: PolicyReevaluationSummary | null;
}

async function syncActiveSnapshotToSupabase(snapshot: ActivePolicySnapshot): Promise<void> {
  const supabase = getSupabaseAdminOptional();
  if (!supabase) return;

  try {
    const schemaDefs = await getSupabaseSchemaDefinitions(true);

    // 1. Sync department_directory (upsert so existing rows are updated cleanly without FK conflicts)
    if (schemaDefs.department_directory && snapshot.departments.length > 0) {
      const cols = new Set(schemaDefs.department_directory.columns);
      const idCol = cols.has('department_id') ? 'department_id' : 'id';
      const rows = snapshot.departments.map((d) => {
        const payload: Record<string, unknown> = {
          [idCol]: d.department_id,
          id: d.department_id,
          department_id: d.department_id,
          department: d.department_name,
          department_name: d.department_name,
          service_scope: d.service_scope || d.department_name,
          jurisdiction_type: d.taluka.toUpperCase() === 'ALL' ? 'District' : 'Taluka',
          taluka: d.taluka,
          jurisdiction_mapping: d.taluka,
          officer_name: d.officer_name,
          officer_email: d.officer_email,
          contact_email_demo: d.officer_email,
          officer_phone: d.officer_phone,
          contact_channel: d.officer_phone || d.officer_email || 'Control Room',
          supervisor_name: d.supervisor_name,
          supervisor_phone: d.supervisor_phone,
          mock_webhook_id: d.mock_webhook_id,
          is_real_contact: d.is_real_contact ?? false,
          escalation_hours: d.escalation_hours ?? null,
          notes: d.service_scope || d.officer_name || null,
        };
        return Object.fromEntries(Object.entries(payload).filter(([k]) => cols.has(k)));
      });
      const { error: deptSyncErr } = await supabase
        .from('department_directory')
        .upsert(rows, { onConflict: idCol });
      if (deptSyncErr) {
        console.warn('[policyStore] department_directory upsert error:', deptSyncErr.message);
      }
    }

    // 2. Sync grievance_category_master (upsert by id/category_id — avoids breaking active_grievances FK)
    if (schemaDefs.grievance_category_master && snapshot.categories.length > 0) {
      const cols = new Set(schemaDefs.grievance_category_master.columns);
      const idCol = cols.has('category_id') ? 'category_id' : 'id';
      const deptMap = new Map(snapshot.departments.map((d) => [d.department_id, d]));
      const rows = snapshot.categories.map((c) => {
        const nameParts = c.category_name.split(/\s*[—–]\s*/);
        const categoryPart = (nameParts[0] || c.category_name).trim();
        const subcategoryPart = (nameParts.slice(1).join(' — ') || c.category_name).trim();
        const matchedDept = deptMap.get(c.department_id);
        const payload: Record<string, unknown> = {
          [idCol]: c.category_id,
          id: c.category_id,
          category_id: c.category_id,
          category_name: c.category_name,
          name: c.category_name,
          category: categoryPart,
          subcategory: subcategoryPart,
          department: c.department,
          responsible_department: c.department,
          department_id: c.department_id,
          responsible_department_id: c.department_id,
          default_assignee: matchedDept?.officer_name || 'Duty Officer',
          default_priority: c.sensitive || c.sla_days <= 1 ? 'High' : 'Medium',
          sla_days: c.sla_days,
          escalation_hours: c.escalation_hours ?? null,
          sensitive: c.sensitive,
          identity_hiding: c.identity_hiding,
          auto_resolution_allowed: c.auto_resolution_allowed,
          description: c.description ?? null,
          policy_note: c.description ?? null,
        };
        return Object.fromEntries(Object.entries(payload).filter(([k]) => cols.has(k)));
      });
      const { error: catSyncErr } = await supabase
        .from('grievance_category_master')
        .upsert(rows, { onConflict: idCol });
      if (catSyncErr) {
        console.warn('[policyStore] grievance_category_master upsert error:', catSyncErr.message);
      }
    }

    // 3. Replace local_rules table rows if table exists
    if (schemaDefs.local_rules) {
      const lrCols = new Set(schemaDefs.local_rules.columns);
      await supabase.from('local_rules').delete().neq('id', '__none__');
      if (snapshot.localRules.length > 0) {
        const lrRows = snapshot.localRules.map((r) => {
          const payload: Record<string, unknown> = {
            id: `${r.category_id}::${r.taluka}`,
            category_id: r.category_id,
            taluka: r.taluka,
            department_id: r.department_id ?? null,
            sla_days: r.sla_days ?? null,
            escalation_hours: r.escalation_hours ?? null,
            escalation_hours_spec: r.escalation_hours_spec ?? null,
            require_review: r.require_review ?? null,
            auto_resolution_allowed: r.auto_resolution_allowed ?? null,
            evidence_mode: r.evidence_mode ?? null,
            required_fields: r.required_fields ?? null,
            notes: r.notes ?? null,
          };
          return Object.fromEntries(Object.entries(payload).filter(([k]) => lrCols.has(k)));
        });
        await supabase.from('local_rules').upsert(lrRows, { onConflict: 'id' });
      }
    }

    // 4. Replace policy_fields table rows if table exists
    if (schemaDefs.policy_fields) {
      const pfCols = new Set(schemaDefs.policy_fields.columns);
      await supabase.from('policy_fields').delete().neq('field_id', '__none__');
      if (snapshot.fields.length > 0) {
        const pfRows = snapshot.fields.map((f) =>
          Object.fromEntries(
            Object.entries(f as unknown as Record<string, unknown>).filter(([k]) => pfCols.has(k))
          )
        );
        await supabase.from('policy_fields').upsert(pfRows, { onConflict: 'field_id' });
      }
    }
  } catch (err) {
    console.warn('[policyStore] Non-fatal Supabase policy sync warning:', err);
  }
}

async function recordPolicyAuditAndVersion(
  entry: PolicyVersionLogEntry,
  snapshot?: ActivePolicySnapshot,
  reevaluationSummary?: PolicyReevaluationSummary | null
): Promise<void> {
  const supabase = getSupabaseAdminOptional();
  if (!supabase) return;

  try {
    const schemaDefs = await getSupabaseSchemaDefinitions(true);
    if (schemaDefs.policy_versions) {
      const cols = new Set(schemaDefs.policy_versions.columns);
      if (entry.status === 'ACTIVE' && entry.isCurrent) {
        await supabase
          .from('policy_versions')
          .update({ is_current: false })
          .eq('is_current', true);
      }

      const rawVersionRow: Record<string, unknown> = {
        id: entry.id,
        version_name: entry.versionName,
        version_number: entry.versionNumber ?? snapshot?.versionNumber ?? null,
        status: entry.status,
        is_current: entry.isCurrent,
        content_hash: entry.contentHash,
        row_counts: entry.rowCounts,
        error_details: entry.errorDetails ?? null,
        snapshot_payload: entry.status === 'ACTIVE' && snapshot ? snapshot : null,
        reevaluation_summary:
          entry.status === 'ACTIVE' ? (reevaluationSummary ?? entry.reevaluationSummary ?? null) : null,
        created_at: entry.timestamp,
      };
      const versionPayload = Object.fromEntries(
        Object.entries(rawVersionRow).filter(([k]) => cols.has(k))
      );

      const { error: verErr } = await supabase
        .from('policy_versions')
        .upsert(versionPayload, { onConflict: 'id' });
      if (verErr) {
        console.warn('[policyStore] policy_versions upsert error:', verErr.message);
        lastSupabasePolicySyncStatus = {
          synced: false,
          mode: 'server_file',
          message: `Failed saving policy_versions to Supabase: ${verErr.message}`,
        };
      } else {
        lastSupabasePolicySyncStatus = {
          synced: true,
          mode: 'supabase',
          message: null,
        };
        lastSupabaseHydrateMs = Date.now();
      }
    } else {
      lastSupabasePolicySyncStatus = {
        synced: false,
        mode: 'server_file',
        message: 'Supabase table "public.policy_versions" does not exist yet. Run the policy_versions SQL in Supabase SQL Editor to enable cross-device sync.',
      };
    }

    if (schemaDefs.audit_logs) {
      const cols = new Set(schemaDefs.audit_logs.columns);
      const isReset = entry.versionName === 'RESET_TO_V1';
      const reasonText = isReset
        ? `Reset active policy back to V0-BASELINE / V1 (${entry.rowCounts.departments} depts, ${entry.rowCounts.categories} categories, 0 local rules, 0 dynamic fields; hash ${entry.contentHash}). All 800 history rows and existing citizen tickets/work orders preserved.`
        : entry.status === 'ACTIVE'
        ? `Activated atomic policy snapshot ${entry.versionName} (${entry.rowCounts.departments} depts, ${entry.rowCounts.categories} categories, ${entry.rowCounts.localRules} local rules, ${entry.rowCounts.fields} fields; hash ${entry.contentHash}). 800 historical rows preserved.`
        : `Atomically REJECTED policy snapshot ${entry.versionName} at ${entry.errorDetails?.file} row ${entry.errorDetails?.row}: ${entry.errorDetails?.reason}`;
      const rawAudit: Record<string, unknown> = {
        actor: 'OFFICER_CMD',
        action: isReset
          ? 'POLICY_RESET_TO_V1'
          : entry.status === 'ACTIVE'
          ? 'POLICY_SNAPSHOT_ACTIVATED'
          : 'POLICY_SNAPSHOT_REJECTED',
        reasoning: reasonText,
        policy_rule_applied: `POLICY_LAB_${entry.versionName}_${entry.status}`,
        latency_ms: 15,
      };
      const auditPayload: Record<string, unknown> = Object.fromEntries(
        Object.entries(rawAudit).filter(([k]) => cols.size === 0 || cols.has(k))
      );
      await supabase.from('audit_logs').insert(auditPayload);
    }
  } catch (err) {
    console.warn('[policyStore] Audit/version log persistence warning:', err);
  }
}

export async function validateAndApplyPolicySnapshot(params: {
  versionName: string;
  files: SnapshotUploadFiles;
}): Promise<SnapshotImportOutcome> {
  await ensureBootstrappedFromSupabase();

  const cleanVersion = (params.versionName || '').trim() || `V-${Date.now()}`;
  const nowIso = new Date().toISOString();
  const currentActive = getActivePolicySnapshot();

  const rowCounts: PolicyRowCounts = {
    departments: 0,
    categories: 0,
    localRules: 0,
    fields: 0,
  };

  const buildFailure = async (
    err: PolicyValidationErrorDetail,
    rawHashInput?: string
  ): Promise<SnapshotImportOutcome> => {
    const contentHash = crypto
      .createHash('sha256')
      .update(rawHashInput || `${cleanVersion}|${err.file}|${err.row}|${err.reason}`)
      .digest('hex')
      .slice(0, 16);

    const rejectedEntry: PolicyVersionLogEntry = {
      id: `VER-${Date.now()}-${Math.floor(100 + Math.random() * 900)}`,
      versionName: cleanVersion,
      timestamp: nowIso,
      status: 'REJECTED',
      isCurrent: false,
      contentHash,
      rowCounts,
      errorDetails: err,
    };

    policyState.versionLog.unshift(rejectedEntry);
    if (policyState.versionLog.length > 60) policyState.versionLog.length = 60;
    persistPolicyStateAtomically();
    await recordPolicyAuditAndVersion(rejectedEntry);

    return {
      ok: false,
      activeSnapshot: currentActive,
      versionEntry: rejectedEntry,
      versionLog: getPolicyVersionLog(),
      validationError: err,
    };
  };

  try {
    // 0. Block policy_cases.csv anywhere in uploaded names
    const allNames = [
      ...(params.files.allUploadedNames ?? []),
      params.files.department_directory?.originalname ?? '',
      params.files.grievance_category_master?.originalname ?? '',
      params.files.local_rules?.originalname ?? '',
      params.files.fields?.originalname ?? '',
    ].filter(Boolean);

    for (const fname of allNames) {
      if (isBlockedPolicyCasesFilename(fname)) {
        return await buildFailure({
          file: path.basename(fname),
          row: 1,
          reason:
            'policy_cases.csv is strictly blocked from policy snapshot or history import.',
        });
      }
    }

    // Require all 4 CSV files as a complete replacement snapshot
    const requiredFiles: Array<{
      key: keyof Omit<SnapshotUploadFiles, 'allUploadedNames'>;
      expectedName: string;
    }> = [
      { key: 'department_directory', expectedName: 'department_directory.csv' },
      { key: 'grievance_category_master', expectedName: 'grievance_category_master.csv' },
      { key: 'local_rules', expectedName: 'local_rules.csv' },
      { key: 'fields', expectedName: 'fields.csv' },
    ];

    for (const reqFile of requiredFiles) {
      const f = params.files[reqFile.key];
      if (!f || !f.buffer || f.buffer.length === 0) {
        return await buildFailure({
          file: reqFile.expectedName,
          row: 1,
          reason: `Missing required snapshot CSV file "${reqFile.expectedName}". All 4 CSV files must be uploaded together.`,
        });
      }
    }

    const deptFile = params.files.department_directory!;
    const catFile = params.files.grievance_category_master!;
    const rulesFile = params.files.local_rules!;
    const fieldsFile = params.files.fields!;

    // 1. Parse all 4 CSV files strictly by header names (UTF-8 BOM safe)
    const parsedDept = parseCsvBufferStrict('department_directory.csv', deptFile.buffer);
    const parsedCat = parseCsvBufferStrict('grievance_category_master.csv', catFile.buffer);
    const parsedRules = parseCsvBufferStrict('local_rules.csv', rulesFile.buffer);
    const parsedFields = parseCsvBufferStrict('fields.csv', fieldsFile.buffer);

    rowCounts.departments = parsedDept.rows.length;
    rowCounts.categories = parsedCat.rows.length;
    rowCounts.localRules = parsedRules.rows.length;
    rowCounts.fields = parsedFields.rows.length;

    // 2. Validate department_directory.csv (key: department_id)
    if (!hasAnyHeader(parsedDept.headerMap, ['department_id'])) {
      throw {
        file: 'department_directory.csv',
        row: 1,
        reason: 'Missing required header column "department_id".',
      } satisfies PolicyValidationErrorDetail;
    }
    if (!hasAnyHeader(parsedDept.headerMap, ['department_name', 'department', 'name'])) {
      throw {
        file: 'department_directory.csv',
        row: 1,
        reason: 'Missing required header column "department_name" or "department".',
      } satisfies PolicyValidationErrorDetail;
    }
    if (parsedDept.rows.length === 0) {
      throw {
        file: 'department_directory.csv',
        row: 1,
        reason: 'department_directory.csv must contain at least one department row.',
      } satisfies PolicyValidationErrorDetail;
    }

    const departments: DepartmentDirectoryEntry[] = [];
    const deptById = new Map<string, DepartmentDirectoryEntry>();
    const deptIdByName = new Map<string, string>();

    for (const { rowNumber, record } of parsedDept.rows) {
      const departmentId = pickField(record, ['department_id']);
      if (!departmentId) {
        throw {
          file: 'department_directory.csv',
          row: rowNumber,
          reason: 'Missing required "department_id".',
        } satisfies PolicyValidationErrorDetail;
      }
      if (deptById.has(departmentId)) {
        throw {
          file: 'department_directory.csv',
          row: rowNumber,
          key: departmentId,
          reason: `Duplicate department_id "${departmentId}".`,
        } satisfies PolicyValidationErrorDetail;
      }

      const deptName = pickField(record, ['department_name', 'department', 'name']);
      if (!deptName) {
        throw {
          file: 'department_directory.csv',
          row: rowNumber,
          key: departmentId,
          reason: `Missing required department name for department_id "${departmentId}".`,
        } satisfies PolicyValidationErrorDetail;
      }

      const rawOfficerName = pickField(record, [
        'officer_name',
        'duty_officer',
        'nodal_officer',
        'default_assignee',
      ]);
      const officerName = rawOfficerName || `${deptName} Duty Officer`;

      const rawWebhookId = pickField(record, ['mock_webhook_id', 'webhook_id']);
      if (rawWebhookId && !/^[A-Za-z0-9_.:/-]+$/.test(rawWebhookId)) {
        throw {
          file: 'department_directory.csv',
          row: rowNumber,
          key: departmentId,
          reason: `Invalid mock_webhook_id "${rawWebhookId}" for department_id "${departmentId}".`,
        } satisfies PolicyValidationErrorDetail;
      }
      const mockWebhookId =
        rawWebhookId || `wh-${departmentId.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`;

      const officerEmail = pickField(record, ['officer_email', 'contact_email_demo', 'email']);
      if (officerEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(officerEmail)) {
        throw {
          file: 'department_directory.csv',
          row: rowNumber,
          key: departmentId,
          reason: `Invalid officer_email format "${officerEmail}" for department_id "${departmentId}".`,
        } satisfies PolicyValidationErrorDetail;
      }

      const serviceScope = pickField(record, ['service_scope']) || null;
      const isRealContact = parseStrictCsvBoolean(
        pickField(record, ['is_real_contact']),
        false,
        'department_directory.csv',
        rowNumber,
        'is_real_contact'
      );

      const rawSla = pickField(record, ['sla_days']);
      if (rawSla) {
        parseStrictPositiveNumber(
          rawSla,
          false,
          'department_directory.csv',
          rowNumber,
          'sla_days'
        );
      }

      const rawEsc = pickField(record, ['escalation_hours']);
      const parsedEsc = parseEscalationHoursSpec(
        rawEsc,
        'department_directory.csv',
        rowNumber,
        'escalation_hours'
      );

      const entry: DepartmentDirectoryEntry = {
        department_id: departmentId,
        department_name: deptName,
        taluka: pickField(record, ['taluka', 'jurisdiction_mapping']) || 'ALL',
        officer_name: officerName,
        officer_email:
          officerEmail || `${departmentId.toLowerCase().replace(/[^a-z0-9]+/g, '')}@nanded.gov.in`,
        officer_phone: pickField(record, ['officer_phone', 'phone', 'contact_phone']) || '+91 2462 235000',
        supervisor_name: pickField(record, ['supervisor_name']) || 'District Collectorate Control',
        supervisor_phone: pickField(record, ['supervisor_phone']) || '+91 2462 235001',
        mock_webhook_id: mockWebhookId,
        service_scope: serviceScope,
        is_real_contact: isRealContact,
        escalation_hours: parsedEsc.primaryHours,
        escalation_hours_spec: parsedEsc.spec,
      };

      departments.push(entry);
      deptById.set(departmentId, entry);
      if (!deptIdByName.has(deptName.toLowerCase())) {
        deptIdByName.set(deptName.toLowerCase(), departmentId);
      }
    }

    // 3. Validate grievance_category_master.csv (key: category_id)
    if (!hasAnyHeader(parsedCat.headerMap, ['category_id', 'id'])) {
      throw {
        file: 'grievance_category_master.csv',
        row: 1,
        reason: 'Missing required header column "category_id".',
      } satisfies PolicyValidationErrorDetail;
    }
    if (!hasAnyHeader(parsedCat.headerMap, ['category_name', 'name', 'category'])) {
      throw {
        file: 'grievance_category_master.csv',
        row: 1,
        reason: 'Missing required header column "category_name" (or category/name).',
      } satisfies PolicyValidationErrorDetail;
    }
    if (
      !hasAnyHeader(parsedCat.headerMap, [
        'department_id',
        'responsible_department_id',
        'department',
        'responsible_department',
      ])
    ) {
      throw {
        file: 'grievance_category_master.csv',
        row: 1,
        reason: 'Missing required header column "department_id".',
      } satisfies PolicyValidationErrorDetail;
    }
    for (const reqCol of ['sla_days', 'sensitive', 'identity_hiding', 'auto_resolution_allowed']) {
      if (!hasAnyHeader(parsedCat.headerMap, [reqCol])) {
        throw {
          file: 'grievance_category_master.csv',
          row: 1,
          reason: `Missing required header column "${reqCol}".`,
        } satisfies PolicyValidationErrorDetail;
      }
    }
    if (parsedCat.rows.length === 0) {
      throw {
        file: 'grievance_category_master.csv',
        row: 1,
        reason: 'grievance_category_master.csv must contain at least one category row.',
      } satisfies PolicyValidationErrorDetail;
    }

    const categories: PolicyCategoryEntry[] = [];
    const catById = new Map<string, PolicyCategoryEntry>();

    for (const { rowNumber, record } of parsedCat.rows) {
      const categoryId = pickField(record, ['category_id', 'id']);
      if (!categoryId) {
        throw {
          file: 'grievance_category_master.csv',
          row: rowNumber,
          reason: 'Missing required "category_id".',
        } satisfies PolicyValidationErrorDetail;
      }
      if (catById.has(categoryId)) {
        throw {
          file: 'grievance_category_master.csv',
          row: rowNumber,
          key: categoryId,
          reason: `Duplicate category_id "${categoryId}".`,
        } satisfies PolicyValidationErrorDetail;
      }

      const catNameMain = pickField(record, ['category_name', 'name']);
      const catMain = pickField(record, ['category']);
      const catSub = pickField(record, ['subcategory']);
      const categoryName =
        catNameMain || (catMain && catSub ? `${catMain} — ${catSub}` : catMain || catSub);
      if (!categoryName) {
        throw {
          file: 'grievance_category_master.csv',
          row: rowNumber,
          key: categoryId,
          reason: `Missing category_name for category_id "${categoryId}".`,
        } satisfies PolicyValidationErrorDetail;
      }

      const explicitDeptId = pickField(record, ['department_id', 'responsible_department_id']);
      const fallbackDeptName = pickField(record, ['department', 'responsible_department']);
      const resolvedDeptId =
        explicitDeptId ||
        (deptById.has(fallbackDeptName)
          ? fallbackDeptName
          : deptIdByName.get(fallbackDeptName.toLowerCase()) ?? '');

      if (!resolvedDeptId || !deptById.has(resolvedDeptId)) {
        const brokenVal = explicitDeptId || fallbackDeptName || '(empty)';
        throw {
          file: 'grievance_category_master.csv',
          row: rowNumber,
          key: categoryId,
          reason: `Broken department_id reference "${brokenVal}" for category "${categoryId}". Not present in department_directory.csv.`,
        } satisfies PolicyValidationErrorDetail;
      }

      const slaDays = parseStrictPositiveNumber(
        pickField(record, ['sla_days']),
        true,
        'grievance_category_master.csv',
        rowNumber,
        'sla_days'
      ) as number;

      const parsedEsc = parseEscalationHoursSpec(
        pickField(record, ['escalation_hours']),
        'grievance_category_master.csv',
        rowNumber,
        'escalation_hours'
      );

      const evidenceMode = parseEvidenceMode(
        pickField(record, ['evidence_mode']),
        'grievance_category_master.csv',
        rowNumber,
        'evidence_mode'
      );

      const requiredFieldsRaw = pickField(record, ['required_fields']);

      const sensitive = parseStrictCsvBoolean(
        pickField(record, ['sensitive']),
        true,
        'grievance_category_master.csv',
        rowNumber,
        'sensitive'
      ) as boolean;

      const identityHiding = parseStrictCsvBoolean(
        pickField(record, ['identity_hiding']),
        true,
        'grievance_category_master.csv',
        rowNumber,
        'identity_hiding'
      ) as boolean;

      const autoResolutionAllowed = parseStrictCsvBoolean(
        pickField(record, ['auto_resolution_allowed']),
        true,
        'grievance_category_master.csv',
        rowNumber,
        'auto_resolution_allowed'
      ) as boolean;

      // Protected category safeguard: reject auto_resolution_allowed=True on sensitive=True OR identity_hiding=True
      if ((sensitive || identityHiding) && autoResolutionAllowed) {
        throw {
          file: 'grievance_category_master.csv',
          row: rowNumber,
          key: categoryId,
          reason: `Policy violation: protected category "${categoryId}" (sensitive=${sensitive}, identity_hiding=${identityHiding}) cannot set auto_resolution_allowed=True.`,
        } satisfies PolicyValidationErrorDetail;
      }

      const matchedDept = deptById.get(resolvedDeptId)!;
      const catEntry: PolicyCategoryEntry = {
        id: categoryId,
        category_id: categoryId,
        category_name: categoryName,
        department: matchedDept.department_name,
        department_id: resolvedDeptId,
        sla_days: slaDays,
        escalation_hours: parsedEsc.primaryHours,
        escalation_hours_spec: parsedEsc.spec,
        evidence_mode: evidenceMode,
        required_fields: requiredFieldsRaw || null,
        sensitive,
        identity_hiding: identityHiding,
        auto_resolution_allowed: autoResolutionAllowed,
        description: pickField(record, ['description', 'policy_note']) || null,
      };

      categories.push(catEntry);
      catById.set(categoryId, catEntry);
    }

    // 4. Validate local_rules.csv (composite key: category_id + taluka)
    if (!hasAnyHeader(parsedRules.headerMap, ['category_id'])) {
      throw {
        file: 'local_rules.csv',
        row: 1,
        reason: 'Missing required header column "category_id".',
      } satisfies PolicyValidationErrorDetail;
    }
    if (!hasAnyHeader(parsedRules.headerMap, ['taluka'])) {
      throw {
        file: 'local_rules.csv',
        row: 1,
        reason: 'Missing required header column "taluka".',
      } satisfies PolicyValidationErrorDetail;
    }

    const localRules: LocalPolicyRule[] = [];
    const compositeKeys = new Set<string>();

    for (const { rowNumber, record } of parsedRules.rows) {
      const categoryId = pickField(record, ['category_id']);
      const taluka = pickField(record, ['taluka']);

      if (!categoryId) {
        throw {
          file: 'local_rules.csv',
          row: rowNumber,
          reason: 'Missing required "category_id".',
        } satisfies PolicyValidationErrorDetail;
      }
      if (!taluka) {
        throw {
          file: 'local_rules.csv',
          row: rowNumber,
          key: categoryId,
          reason: `Missing required "taluka" for category_id "${categoryId}".`,
        } satisfies PolicyValidationErrorDetail;
      }

      const compositeKey = `${categoryId}::${taluka.toLowerCase()}`;
      if (compositeKeys.has(compositeKey)) {
        throw {
          file: 'local_rules.csv',
          row: rowNumber,
          key: `${categoryId}+${taluka}`,
          reason: `Duplicate composite key (category_id="${categoryId}", taluka="${taluka}").`,
        } satisfies PolicyValidationErrorDetail;
      }
      compositeKeys.add(compositeKey);

      const masterCat = catById.get(categoryId);
      if (!masterCat) {
        throw {
          file: 'local_rules.csv',
          row: rowNumber,
          key: categoryId,
          reason: `Broken category_id reference "${categoryId}". Not present in grievance_category_master.csv.`,
        } satisfies PolicyValidationErrorDetail;
      }

      const overrideDeptId = pickField(record, [
        'department_id',
        'override_department_id',
        'responsible_department_id',
      ]);
      if (overrideDeptId && !deptById.has(overrideDeptId)) {
        throw {
          file: 'local_rules.csv',
          row: rowNumber,
          key: overrideDeptId,
          reason: `Broken department_id reference "${overrideDeptId}" in local_rules.csv for (${categoryId}, ${taluka}). Not present in department_directory.csv.`,
        } satisfies PolicyValidationErrorDetail;
      }

      const ruleSlaDays = parseStrictPositiveNumber(
        pickField(record, ['sla_days', 'override_sla_days']),
        false,
        'local_rules.csv',
        rowNumber,
        'sla_days'
      );

      const parsedRuleEsc = parseEscalationHoursSpec(
        pickField(record, ['escalation_hours']),
        'local_rules.csv',
        rowNumber,
        'escalation_hours'
      );

      const ruleEvidenceMode = parseEvidenceMode(
        pickField(record, ['evidence_mode']),
        'local_rules.csv',
        rowNumber,
        'evidence_mode'
      );

      const ruleRequiredFields = pickField(record, ['required_fields']);

      const requireReview = parseStrictCsvBoolean(
        pickField(record, ['require_review']),
        false,
        'local_rules.csv',
        rowNumber,
        'require_review'
      );

      const ruleAutoRes = parseStrictCsvBoolean(
        pickField(record, ['auto_resolution_allowed']),
        false,
        'local_rules.csv',
        rowNumber,
        'auto_resolution_allowed'
      );

      if ((masterCat.sensitive || masterCat.identity_hiding) && ruleAutoRes === true) {
        throw {
          file: 'local_rules.csv',
          row: rowNumber,
          key: `${categoryId}+${taluka}`,
          reason: `Policy violation: local rule for (${categoryId}, ${taluka}) cannot set auto_resolution_allowed=True on protected category "${categoryId}".`,
        } satisfies PolicyValidationErrorDetail;
      }

      localRules.push({
        category_id: categoryId,
        taluka,
        department_id: overrideDeptId || null,
        sla_days: ruleSlaDays,
        escalation_hours: parsedRuleEsc.primaryHours,
        escalation_hours_spec: parsedRuleEsc.spec,
        require_review: requireReview,
        auto_resolution_allowed: ruleAutoRes,
        evidence_mode: ruleEvidenceMode,
        required_fields: ruleRequiredFields || null,
        notes: pickField(record, ['notes', 'description', 'reason']) || null,
      });
    }

    // 5. Validate fields.csv (key: field_id; required headers: field_id, prompt, type, constraint)
    for (const reqHeader of ['field_id', 'prompt', 'type', 'constraint'] as const) {
      if (!parsedFields.headerMap.has(reqHeader)) {
        throw {
          file: 'fields.csv',
          row: 1,
          reason: `Missing required header column "${reqHeader}". Expected headers: field_id, prompt, type, constraint.`,
        } satisfies PolicyValidationErrorDetail;
      }
    }

    const fields: PolicyFieldSchema[] = [];
    const fieldById = new Set<string>();

    for (const { rowNumber, record } of parsedFields.rows) {
      const fieldId = pickField(record, ['field_id']);
      if (!fieldId) {
        throw {
          file: 'fields.csv',
          row: rowNumber,
          reason: 'Missing required "field_id".',
        } satisfies PolicyValidationErrorDetail;
      }
      if (fieldById.has(fieldId)) {
        throw {
          file: 'fields.csv',
          row: rowNumber,
          key: fieldId,
          reason: `Duplicate field_id "${fieldId}".`,
        } satisfies PolicyValidationErrorDetail;
      }
      fieldById.add(fieldId);

      const promptText = pickField(record, ['prompt', 'field_name', 'name', 'label']);
      const fieldName = promptText || fieldId;

      const rawType = pickField(record, ['type', 'field_type']);
      const normalizedType = rawType.toLowerCase();
      if (!rawType || !ALLOWED_FIELD_TYPES.has(normalizedType)) {
        throw {
          file: 'fields.csv',
          row: rowNumber,
          key: fieldId,
          reason: `Invalid field_type "${rawType}" for field_id "${fieldId}". Allowed types: text, number, boolean, select, date, phone, email, file, location, etc.`,
        } satisfies PolicyValidationErrorDetail;
      }

      const fCategoryId = pickField(record, ['category_id']);
      if (
        fCategoryId &&
        fCategoryId.toUpperCase() !== 'ALL' &&
        fCategoryId !== '*' &&
        !catById.has(fCategoryId)
      ) {
        throw {
          file: 'fields.csv',
          row: rowNumber,
          key: fieldId,
          reason: `Broken category_id reference "${fCategoryId}" in fields.csv for field_id "${fieldId}".`,
        } satisfies PolicyValidationErrorDetail;
      }

      const fDepartmentId = pickField(record, ['department_id']);
      if (
        fDepartmentId &&
        fDepartmentId.toUpperCase() !== 'ALL' &&
        fDepartmentId !== '*' &&
        !deptById.has(fDepartmentId)
      ) {
        throw {
          file: 'fields.csv',
          row: rowNumber,
          key: fieldId,
          reason: `Broken department_id reference "${fDepartmentId}" in fields.csv for field_id "${fieldId}".`,
        } satisfies PolicyValidationErrorDetail;
      }

      const fRequired =
        parseStrictCsvBoolean(
          pickField(record, ['required', 'is_required']),
          false,
          'fields.csv',
          rowNumber,
          'required'
        ) ?? false;
      const fSensitive =
        parseStrictCsvBoolean(
          pickField(record, ['sensitive', 'is_sensitive']),
          false,
          'fields.csv',
          rowNumber,
          'sensitive'
        ) ?? false;
      const fPii =
        parseStrictCsvBoolean(
          pickField(record, ['pii', 'is_pii']),
          false,
          'fields.csv',
          rowNumber,
          'pii'
        ) ?? false;
      const fVisible =
        parseStrictCsvBoolean(
          pickField(record, ['visible', 'enabled']),
          false,
          'fields.csv',
          rowNumber,
          'visible'
        ) ?? true;

      const fMinLen = parseOptionalNonNegInt(
        pickField(record, ['min_length']),
        'fields.csv',
        rowNumber,
        'min_length',
        false
      );
      const fMaxLen = parseOptionalNonNegInt(
        pickField(record, ['max_length']),
        'fields.csv',
        rowNumber,
        'max_length',
        true
      );
      if (fMinLen !== null && fMaxLen !== null && fMinLen > fMaxLen) {
        throw {
          file: 'fields.csv',
          row: rowNumber,
          key: fieldId,
          reason: `Invalid length constraints for field_id "${fieldId}": min_length (${fMinLen}) exceeds max_length (${fMaxLen}).`,
        } satisfies PolicyValidationErrorDetail;
      }

      const fDisplayOrder = parseOptionalNonNegInt(
        pickField(record, ['display_order', 'order']),
        'fields.csv',
        rowNumber,
        'display_order',
        false
      );

      const fSlaDays = parseStrictPositiveNumber(
        pickField(record, ['sla_days']),
        false,
        'fields.csv',
        rowNumber,
        'sla_days'
      );
      const fEscParsed = parseEscalationHoursSpec(
        pickField(record, ['escalation_hours']),
        'fields.csv',
        rowNumber,
        'escalation_hours'
      );

      const rawOptions = pickField(record, [
        'options',
        'enum_values',
        'choices',
        'allowed_values',
      ]);
      const rawConstraint = pickField(record, [
        'constraint',
        'constraints',
        'range',
        'validation',
      ]);

      let fMinValue = parseOptionalNumericBound(
        pickField(record, ['min_value', 'min']),
        'fields.csv',
        rowNumber,
        'min_value'
      );
      let fMaxValue = parseOptionalNumericBound(
        pickField(record, ['max_value', 'max']),
        'fields.csv',
        rowNumber,
        'max_value'
      );

      const isIntegerField = normalizedType === 'integer' || normalizedType === 'int';
      if (isIntegerField) {
        const rangeText = rawConstraint || rawOptions;
        if (rangeText) {
          const rangeMatch = rangeText.match(/^(-?\d+)\s*\.\.\s*(-?\d+)$/);
          if (rangeMatch) {
            const parsedRange = parseIntegerRangeFromConstraint(
              rangeText,
              'fields.csv',
              rowNumber,
              fieldId
            );
            if (fMinValue === null) fMinValue = parsedRange.minValue;
            if (fMaxValue === null) fMaxValue = parsedRange.maxValue;
          } else if (rawConstraint && !/^\d+$/.test(rawConstraint)) {
            throw {
              file: 'fields.csv',
              row: rowNumber,
              key: fieldId,
              reason: `Invalid integer constraint "${rawConstraint}" for field_id "${fieldId}" (expected inclusive range "a..b").`,
            } satisfies PolicyValidationErrorDetail;
          }
        }
      }

      if (fMinValue !== null && fMaxValue !== null && fMinValue > fMaxValue) {
        throw {
          file: 'fields.csv',
          row: rowNumber,
          key: fieldId,
          reason: `Invalid numeric range for field_id "${fieldId}": min_value (${fMinValue}) exceeds max_value (${fMaxValue}).`,
        } satisfies PolicyValidationErrorDetail;
      }

      const effectiveOptions = rawOptions || (!isIntegerField && rawConstraint.includes('|') ? rawConstraint : '');
      if (normalizedType === 'enum' && splitPipeList(effectiveOptions).length === 0) {
        throw {
          file: 'fields.csv',
          row: rowNumber,
          key: fieldId,
          reason: `Enum field_id "${fieldId}" must define "|" separated choices in options/constraint.`,
        } satisfies PolicyValidationErrorDetail;
      }

      fields.push({
        field_id: fieldId,
        field_name: fieldName,
        prompt: promptText || fieldId,
        field_type: normalizedType,
        category_id: fCategoryId || null,
        department_id: fDepartmentId || null,
        required: fRequired,
        sensitive: fSensitive,
        pii: fPii,
        visible: fVisible,
        min_length: fMinLen,
        max_length: fMaxLen,
        min_value: fMinValue,
        max_value: fMaxValue,
        constraint: rawConstraint || null,
        display_order: fDisplayOrder,
        sla_days: fSlaDays,
        escalation_hours: fEscParsed.primaryHours,
        escalation_hours_spec: fEscParsed.spec,
        options: effectiveOptions || null,
        description: pickField(record, ['description', 'help_text']) || null,
      });
    }

    // Validate that all required_fields listed in categories or local_rules exist in fields.csv
    for (const cat of categories) {
      for (const reqFieldId of splitPipeList(cat.required_fields)) {
        if (!fieldById.has(reqFieldId)) {
          throw {
            file: 'grievance_category_master.csv',
            row: 1,
            key: cat.category_id,
            reason: `Broken required_fields reference "${reqFieldId}" on category "${cat.category_id}". Not present in fields.csv.`,
          } satisfies PolicyValidationErrorDetail;
        }
      }
    }
    for (const lr of localRules) {
      for (const reqFieldId of splitPipeList(lr.required_fields)) {
        if (!fieldById.has(reqFieldId)) {
          throw {
            file: 'local_rules.csv',
            row: 1,
            key: `${lr.category_id}+${lr.taluka}`,
            reason: `Broken required_fields reference "${reqFieldId}" on local rule (${lr.category_id}, ${lr.taluka}). Not present in fields.csv.`,
          } satisfies PolicyValidationErrorDetail;
        }
      }
    }

    const snapVersionNum = parseVersionNumber(cleanVersion, {
      hasPipeEscalation:
        categories.some((c) => Boolean(c.escalation_hours_spec?.includes('|'))) ||
        localRules.some((r) => Boolean(r.escalation_hours_spec?.includes('|'))) ||
        departments.some((d) => Boolean(d.escalation_hours_spec?.includes('|'))),
      hasEvidenceMode:
        categories.some((c) => Boolean(c.evidence_mode && c.evidence_mode !== 'none')) ||
        localRules.some((r) => Boolean(r.evidence_mode && r.evidence_mode !== 'none')),
    });

    // All 4 files passed strict validation!
    const canonicalPayload = {
      departments,
      categories,
      localRules,
      fields,
    };
    const contentHash = computeCanonicalHash(canonicalPayload);
    const snapshotKey = `${cleanVersion}::${contentHash}`;

    // Idempotency check: exact version + exact contentHash already active
    if (
      currentActive.versionName === cleanVersion &&
      currentActive.contentHash === contentHash
    ) {
      const existingCurrentLog =
        policyState.versionLog.find((v) => v.isCurrent) ??
        ({
          id: `VER-${contentHash}`,
          versionName: cleanVersion,
          versionNumber: snapVersionNum,
          timestamp: currentActive.activatedAt,
          status: 'ACTIVE',
          isCurrent: true,
          contentHash,
          rowCounts,
          errorDetails: null,
          idempotentReplay: true,
          reevaluationSummary: policyState.lastReevaluationSummary ?? null,
        } satisfies PolicyVersionLogEntry);

      return {
        ok: true,
        idempotentReplay: true,
        activeSnapshot: currentActive,
        versionEntry: { ...existingCurrentLog, idempotentReplay: true },
        versionLog: getPolicyVersionLog(),
        reevaluationSummary: existingCurrentLog.reevaluationSummary ?? policyState.lastReevaluationSummary ?? null,
      };
    }

    // Check if re-importing an earlier identical (versionName, contentHash) snapshot
    const priorEntry = policyState.versionLog.find(
      (v) => v.status === 'ACTIVE' && v.versionName === cleanVersion && v.contentHash === contentHash
    );

    const newSnapshot: ActivePolicySnapshot = {
      versionName: cleanVersion,
      versionNumber: snapVersionNum,
      activatedAt: nowIso,
      contentHash,
      ...canonicalPayload,
    };

    // Atomically swap active snapshot in memory & disk
    policyState.activeSnapshot = newSnapshot;
    policyState.snapshotsByKey[snapshotKey] = newSnapshot;
    for (const v of policyState.versionLog) {
      v.isCurrent = false;
    }

    // Live Re-evaluation of ALL OPEN cases under the newly activated snapshot (using 2026-12-29 demo date)
    const reevaluationSummary = await reevaluateOpenCasesForSnapshot({
      fromVersion: currentActive.versionName,
      newSnapshot,
    });
    policyState.lastReevaluationSummary = reevaluationSummary;

    let activeEntry: PolicyVersionLogEntry;
    if (priorEntry) {
      priorEntry.isCurrent = true;
      priorEntry.idempotentReplay = true;
      priorEntry.versionNumber = snapVersionNum;
      priorEntry.reevaluationSummary = reevaluationSummary;
      activeEntry = priorEntry;
    } else {
      activeEntry = {
        id: `VER-${Date.now()}-${Math.floor(100 + Math.random() * 900)}`,
        versionName: cleanVersion,
        versionNumber: snapVersionNum,
        timestamp: nowIso,
        status: 'ACTIVE',
        isCurrent: true,
        contentHash,
        rowCounts,
        errorDetails: null,
        reevaluationSummary,
      };
      policyState.versionLog.unshift(activeEntry);
      if (policyState.versionLog.length > 60) policyState.versionLog.length = 60;
    }

    persistPolicyStateAtomically();
    await Promise.all([
      syncActiveSnapshotToSupabase(newSnapshot),
      recordPolicyAuditAndVersion(activeEntry, newSnapshot, reevaluationSummary),
    ]);

    return {
      ok: true,
      idempotentReplay: Boolean(priorEntry),
      activeSnapshot: newSnapshot,
      versionEntry: activeEntry,
      versionLog: getPolicyVersionLog(),
      reevaluationSummary,
    };
  } catch (err) {
    const valErr: PolicyValidationErrorDetail =
      err && typeof err === 'object' && 'file' in err && 'row' in err && 'reason' in err
        ? (err as PolicyValidationErrorDetail)
        : {
            file: 'snapshot',
            row: 1,
            reason: err instanceof Error ? err.message : 'Policy validation failed.',
          };

    return await buildFailure(valErr);
  }
}

/**
 * Restores the original baseline policy snapshot (V0-BASELINE / V1: original departments,
 * original categories, 0 local rules, 0 dynamic fields) as the active policy in both
 * local server state and Supabase policy_versions/tables without deleting or duplicating
 * any citizen tickets, work orders, or the 800 historical RAG rows.
 */
export async function resetPolicyToBaseline(): Promise<SnapshotImportOutcome> {
  await hydrateFromSupabasePolicyVersions(true);
  await ensureBootstrappedFromSupabase();

  const currentActive = getActivePolicySnapshot();
  const nowIso = new Date().toISOString();

  // Prefer the original saved V0-BASELINE / V1 baseline snapshot so IDs (e.g. C001, D001) match existing tickets.
  let baseDepartments: DepartmentDirectoryEntry[] | null = null;
  let baseCategories: PolicyCategoryEntry[] | null = null;

  // 1. Check Supabase policy_versions for earliest baseline snapshot payload
  const supabase = getSupabaseAdminOptional();
  if (supabase) {
    try {
      const schemaDefs = await getSupabaseSchemaDefinitions(false);
      if (schemaDefs.policy_versions) {
        const { data } = await supabase
          .from('policy_versions')
          .select('version_name, snapshot_payload, created_at')
          .eq('status', 'ACTIVE')
          .order('created_at', { ascending: true })
          .limit(30);
        const rows = (data as Array<Record<string, unknown>> | null) ?? [];
        const baselineRow =
          rows.find((r) => String(r.version_name ?? '').toUpperCase() === 'V0-BASELINE' && r.snapshot_payload) ??
          rows.find((r) => {
            const p = r.snapshot_payload as Partial<ActivePolicySnapshot> | null;
            return (
              p &&
              Array.isArray(p.departments) &&
              p.departments.length > 0 &&
              Array.isArray(p.categories) &&
              p.categories.length > 0 &&
              (!Array.isArray(p.localRules) || p.localRules.length === 0) &&
              (!Array.isArray(p.fields) || p.fields.length === 0)
            );
          }) ??
          rows.find((r) => {
            const p = r.snapshot_payload as Partial<ActivePolicySnapshot> | null;
            return (
              p &&
              Array.isArray(p.departments) &&
              p.departments.length > 0 &&
              Array.isArray(p.categories) &&
              p.categories.length > 0
            );
          });
        if (baselineRow?.snapshot_payload && typeof baselineRow.snapshot_payload === 'object') {
          const p = baselineRow.snapshot_payload as Partial<ActivePolicySnapshot>;
          if (Array.isArray(p.departments) && p.departments.length > 0 && Array.isArray(p.categories) && p.categories.length > 0) {
            baseDepartments = structuredClone(p.departments);
            baseCategories = structuredClone(p.categories);
          }
        }
      }
    } catch (err) {
      console.warn('[policyStore] Baseline lookup warning (falling back to local snapshot):', err);
    }
  }

  // 2. Check local snapshotsByKey cache for V0-BASELINE
  if (!baseDepartments || !baseCategories) {
    const cachedList = Object.values(policyState.snapshotsByKey ?? {});
    const cachedBaseline =
      cachedList.find((s) => s.versionName.toUpperCase() === 'V0-BASELINE') ??
      cachedList.find(
        (s) =>
          s.departments.length > 0 &&
          s.categories.length > 0 &&
          s.localRules.length === 0 &&
          s.fields.length === 0
      );
    if (cachedBaseline) {
      baseDepartments = structuredClone(cachedBaseline.departments);
      baseCategories = structuredClone(cachedBaseline.categories);
    }
  }

  // 3. Preserve current departments/categories if baseline was never cached, else hardcoded default
  if (!baseDepartments || !baseCategories) {
    if (currentActive.departments.length > 0 && currentActive.categories.length > 0) {
      baseDepartments = structuredClone(currentActive.departments);
      baseCategories = structuredClone(currentActive.categories);
    } else {
      const fallback = buildBaselineSnapshot();
      baseDepartments = fallback.departments;
      baseCategories = fallback.categories;
    }
  }

  const canonicalPayload = {
    departments: baseDepartments,
    categories: baseCategories,
    localRules: [] as LocalPolicyRule[],
    fields: [] as PolicyFieldSchema[],
  };
  const contentHash = computeCanonicalHash(canonicalPayload);
  const rowCounts: PolicyRowCounts = {
    departments: canonicalPayload.departments.length,
    categories: canonicalPayload.categories.length,
    localRules: 0,
    fields: 0,
  };

  const baselineSnapshot: ActivePolicySnapshot = {
    versionName: 'V0-BASELINE',
    versionNumber: 0,
    activatedAt: nowIso,
    contentHash,
    ...canonicalPayload,
  };

  // Swap active snapshot atomically in memory
  policyState.activeSnapshot = baselineSnapshot;
  policyState.snapshotsByKey[`V0-BASELINE::${contentHash}`] = baselineSnapshot;
  for (const v of policyState.versionLog) {
    v.isCurrent = false;
  }

  // Re-evaluate open cases against V0-BASELINE (never deletes/duplicates tickets or touches 800 history rows)
  const reevaluationSummary = await reevaluateOpenCasesForSnapshot({
    fromVersion: currentActive.versionName,
    newSnapshot: baselineSnapshot,
  });
  policyState.lastReevaluationSummary = reevaluationSummary;

  const resetEntry: PolicyVersionLogEntry = {
    id: `VER-RESET-${Date.now()}-${Math.floor(100 + Math.random() * 900)}`,
    versionName: 'RESET_TO_V1',
    versionNumber: 0,
    timestamp: nowIso,
    status: 'ACTIVE',
    isCurrent: true,
    contentHash,
    rowCounts,
    errorDetails: null,
    reevaluationSummary,
  };

  policyState.versionLog.unshift(resetEntry);
  if (policyState.versionLog.length > 60) policyState.versionLog.length = 60;

  persistPolicyStateAtomically();
  await Promise.all([
    syncActiveSnapshotToSupabase(baselineSnapshot),
    recordPolicyAuditAndVersion(resetEntry, baselineSnapshot, reevaluationSummary),
  ]);

  return {
    ok: true,
    idempotentReplay: false,
    activeSnapshot: baselineSnapshot,
    versionEntry: resetEntry,
    versionLog: getPolicyVersionLog(),
    reevaluationSummary,
  };
}

export function validateSingleFieldValue(
  value: unknown,
  fieldSchema?: PolicyFieldSchema | null
): string | null {
  if (!fieldSchema) {
    if (typeof value === 'string' && value.trim().length === 0) {
      return 'Must be a non-empty value.';
    }
    return null;
  }

  const fType = String(fieldSchema.field_type || 'text').trim().toLowerCase();

  if (fType === 'boolean' || fType === 'bool') {
    if (typeof value !== 'boolean') {
      return `Expected strict boolean true or false (received ${JSON.stringify(value)}).`;
    }
    return null;
  }

  if (fType === 'integer' || fType === 'int') {
    if (typeof value !== 'number' || !Number.isFinite(value) || !Number.isInteger(value)) {
      return `Expected whole JSON integer (received ${JSON.stringify(value)}).`;
    }
    if (
      fieldSchema.min_value !== null &&
      fieldSchema.min_value !== undefined &&
      value < fieldSchema.min_value
    ) {
      return `Integer ${value} is below minimum ${fieldSchema.min_value}.`;
    }
    if (
      fieldSchema.max_value !== null &&
      fieldSchema.max_value !== undefined &&
      value > fieldSchema.max_value
    ) {
      return `Integer ${value} exceeds maximum ${fieldSchema.max_value}.`;
    }
    return null;
  }

  if (fType === 'number' || fType === 'float' || fType === 'decimal') {
    if (typeof value !== 'number' || !Number.isFinite(value)) {
      return `Expected finite JSON number (received ${JSON.stringify(value)}).`;
    }
    if (
      fieldSchema.min_value !== null &&
      fieldSchema.min_value !== undefined &&
      value < fieldSchema.min_value
    ) {
      return `Number ${value} is below minimum ${fieldSchema.min_value}.`;
    }
    if (
      fieldSchema.max_value !== null &&
      fieldSchema.max_value !== undefined &&
      value > fieldSchema.max_value
    ) {
      return `Number ${value} exceeds maximum ${fieldSchema.max_value}.`;
    }
    return null;
  }

  if (fType === 'enum' || fType === 'select' || fType === 'dropdown') {
    const allowed = splitPipeList(fieldSchema.options || fieldSchema.constraint);
    if (typeof value !== 'string') {
      return `Expected string matching one of [${allowed.join('|')}].`;
    }
    if (allowed.length > 0 && !allowed.includes(value)) {
      return `Value "${value}" must match one of [${allowed.join('|')}].`;
    }
    return null;
  }

  // Default: text / textarea / string / date / phone / email / etc.
  if (typeof value !== 'string') {
    return `Expected non-empty text string (received ${typeof value}).`;
  }
  const trimmed = value.trim();
  if (trimmed.length === 0) {
    return 'Text must be non-empty after trimming.';
  }
  if (
    fieldSchema.min_length !== null &&
    fieldSchema.min_length !== undefined &&
    trimmed.length < fieldSchema.min_length
  ) {
    return `Text length ${trimmed.length} is shorter than min_length ${fieldSchema.min_length}.`;
  }
  if (
    fieldSchema.max_length !== null &&
    fieldSchema.max_length !== undefined &&
    trimmed.length > fieldSchema.max_length
  ) {
    return `Text length ${trimmed.length} exceeds max_length ${fieldSchema.max_length}.`;
  }
  return null;
}

export function parseAndValidateAnswersJson(params: {
  rawAnswers?: unknown;
  allFields: PolicyFieldSchema[];
  applicableFields: PolicyFieldSchema[];
  requiredFieldIds: string[];
}): DynamicFieldValidationResult {
  const { rawAnswers, allFields, applicableFields, requiredFieldIds } = params;

  let answersParsed: Record<string, unknown> = {};
  let answersParseError: string | null = null;

  if (rawAnswers !== undefined && rawAnswers !== null && rawAnswers !== '') {
    if (typeof rawAnswers === 'string') {
      try {
        const parsed = JSON.parse(rawAnswers);
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
          answersParsed = parsed as Record<string, unknown>;
        } else {
          answersParseError = 'answers_json must decode to a JSON object.';
        }
      } catch (err) {
        answersParseError =
          err instanceof Error ? `Invalid answers_json: ${err.message}` : 'Invalid answers_json JSON.';
      }
    } else if (typeof rawAnswers === 'object' && !Array.isArray(rawAnswers)) {
      answersParsed = rawAnswers as Record<string, unknown>;
    } else {
      answersParseError = 'answers_json must be a JSON object.';
    }
  }

  const schemaById = new Map<string, PolicyFieldSchema>();
  for (const f of allFields) schemaById.set(f.field_id, f);
  for (const f of applicableFields) schemaById.set(f.field_id, f);

  const missingFields: string[] = [];
  const invalidFields: InvalidFieldDetail[] = [];
  const checkedKeys = new Set<string>();

  if (answersParseError) {
    invalidFields.push({
      field: 'answers_json',
      value: typeof rawAnswers === 'string' ? rawAnswers.slice(0, 120) : undefined,
      reason: answersParseError,
    });
  }

  for (const reqId of requiredFieldIds) {
    checkedKeys.add(reqId);
    const hasProp = Object.prototype.hasOwnProperty.call(answersParsed, reqId);
    const val = hasProp ? answersParsed[reqId] : undefined;
    const isAbsent =
      !hasProp ||
      val === undefined ||
      val === null ||
      val === '';

    if (isAbsent) {
      missingFields.push(reqId);
      continue;
    }

    const fieldSchema = schemaById.get(reqId);
    const reason = validateSingleFieldValue(val, fieldSchema);
    if (reason) {
      invalidFields.push({
        field: reqId,
        value: val,
        reason,
      });
    }
  }

  // Also validate any optional/provided fields that match a fields.csv definition
  for (const [key, val] of Object.entries(answersParsed)) {
    if (checkedKeys.has(key)) continue;
    if (val === undefined || val === null || val === '') continue;
    const fieldSchema = schemaById.get(key);
    if (!fieldSchema) continue;
    const reason = validateSingleFieldValue(val, fieldSchema);
    if (reason) {
      invalidFields.push({
        field: key,
        value: val,
        reason,
      });
    }
  }

  return {
    answersParsed,
    answersParseError,
    requiredFieldIds,
    missingFields,
    invalidFields,
    followUpRequired: Boolean(answersParseError) || missingFields.length > 0 || invalidFields.length > 0,
  };
}

export function resolveEffectivePolicy(params: {
  categoryId: string;
  taluka: string;
  confidence?: number;
  answersJson?: unknown;
  promptInjectionFlagged?: boolean;
  complaintText?: string;
  fieldVerificationBucket?: FieldVerificationBucket | null;
  needsHumanIntervention?: boolean;
  humanInterventionReason?: string | null;
  escalationRole?: string | null;
  escalationLevel?: number | null;
  priority?: string | null;
  slaRisk?: string | null;
  slaDeadline?: string | null;
}): EffectivePolicyResolution {
  const snap = getActivePolicySnapshot();
  const cleanCatId = String(params.categoryId || '').trim();
  const cleanTaluka = String(params.taluka || DEFAULT_LOCATION_NAME).trim();
  const confidence = params.confidence ?? 0.9;

  const masterCat = snap.categories.find((c) => c.category_id === cleanCatId);
  if (!masterCat) {
    throw new Error(
      `Category '${cleanCatId}' not found in active policy snapshot '${snap.versionName}'.`
    );
  }

  const versionNumber =
    snap.versionNumber ??
    parseVersionNumber(snap.versionName, {
      hasPipeEscalation:
        snap.categories.some((c) => Boolean(c.escalation_hours_spec?.includes('|'))) ||
        snap.localRules.some((r) => Boolean(r.escalation_hours_spec?.includes('|'))),
      hasEvidenceMode:
        snap.categories.some((c) => Boolean(c.evidence_mode && c.evidence_mode !== 'none')) ||
        snap.localRules.some((r) => Boolean(r.evidence_mode && r.evidence_mode !== 'none')),
    });

  // Exact (category_id, taluka) composite key lookup in active local_rules.csv
  const localRule = snap.localRules.find(
    (r) =>
      r.category_id === masterCat.category_id &&
      r.taluka.trim().toLowerCase() === cleanTaluka.toLowerCase()
  );

  const overrideFields: string[] = [];
  let effectiveDepartmentId = masterCat.department_id;
  if (localRule?.department_id && localRule.department_id !== masterCat.department_id) {
    effectiveDepartmentId = localRule.department_id;
    overrideFields.push(`department_id=${effectiveDepartmentId}`);
  } else if (localRule?.department_id) {
    effectiveDepartmentId = localRule.department_id;
  }

  let effectiveSlaDays = masterCat.sla_days;
  if (localRule?.sla_days !== null && localRule?.sla_days !== undefined) {
    effectiveSlaDays = localRule.sla_days;
    overrideFields.push(`sla_days=${effectiveSlaDays}`);
  }

  // Match effective department strictly by effectiveDepartmentId first, before falling back to name
  const exactIdCandidates = snap.departments.filter(
    (d) => d.department_id === effectiveDepartmentId
  );
  const deptCandidates =
    exactIdCandidates.length > 0
      ? exactIdCandidates
      : snap.departments.filter(
          (d) => d.department_name.toLowerCase() === masterCat.department.toLowerCase()
        );
  const matchedDept =
    deptCandidates.find((d) =>
      d.taluka.toLowerCase().includes(cleanTaluka.toLowerCase())
    ) ??
    deptCandidates.find((d) => d.taluka.toUpperCase() === 'ALL') ??
    deptCandidates[0];

  const talukaMeta =
    TALUKA_METADATA[cleanTaluka as TalukaName] ?? TALUKA_METADATA[DEFAULT_LOCATION_NAME];
  const talukaSlug = talukaMeta.code.toLowerCase().replace(/[^a-z0-9-]+/g, '-');

  const effectiveDepartmentName = matchedDept?.department_name || masterCat.department;
  const effectiveEscalationHours =
    localRule?.escalation_hours ??
    matchedDept?.escalation_hours ??
    masterCat.escalation_hours ??
    effectiveSlaDays * 24;

  if (localRule?.escalation_hours !== null && localRule?.escalation_hours !== undefined) {
    overrideFields.push(`escalation_hours=${localRule.escalation_hours}`);
  }

  // V4+ tiered escalation_hours ("supervisor|senior", default "24|12" for earlier versions)
  const rawEscSpec =
    localRule?.escalation_hours_spec ??
    masterCat.escalation_hours_spec ??
    matchedDept?.escalation_hours_spec ??
    null;

  let supervisorEscalationHours = 24;
  let seniorEscalationHours = 12;
  let escalationHoursSpec = '24|12';

  if (versionNumber >= 4 || (rawEscSpec && rawEscSpec.includes('|'))) {
    if (rawEscSpec && rawEscSpec.includes('|')) {
      const [supStr, senStr] = rawEscSpec.split('|');
      const supNum = Number(supStr);
      const senNum = Number(senStr);
      if (Number.isFinite(supNum) && supNum > 0 && Number.isFinite(senNum) && senNum > 0) {
        supervisorEscalationHours = supNum;
        seniorEscalationHours = senNum;
        escalationHoursSpec = `${supNum}|${senNum}`;
      }
    } else if (rawEscSpec) {
      const single = Number(rawEscSpec);
      if (Number.isFinite(single) && single > 0) {
        supervisorEscalationHours = single;
        seniorEscalationHours = 12;
        escalationHoursSpec = `${single}|12`;
      }
    }
  }

  // V3+ evidence_mode (V2 and earlier follow original rules without blocking on evidence_mode)
  const rawEvidenceMode: EvidenceMode =
    localRule?.evidence_mode && localRule.evidence_mode !== 'none'
      ? localRule.evidence_mode
      : localRule?.evidence_mode === 'none'
      ? 'none'
      : masterCat.evidence_mode ?? 'none';

  const evidenceEnforced = versionNumber >= 3 && rawEvidenceMode !== 'none';
  const evidenceMode: EvidenceMode = versionNumber >= 3 ? rawEvidenceMode : 'none';

  if (localRule?.evidence_mode && localRule.evidence_mode !== masterCat.evidence_mode) {
    overrideFields.push(`evidence_mode=${localRule.evidence_mode}`);
  }

  // Safeguard: Human review is MANDATORY if ANY master protection, local review gate,
  // EXT-02 prompt injection, EXT-04 suspicious/uncertain evidence, or EXT-07 intervention applies.
  // A local_rules require_review=False MUST NEVER remove master protections.
  const masterSensitive = parsePolicyBoolean(masterCat.sensitive) === true;
  const masterIdentityHiding = parsePolicyBoolean(masterCat.identity_hiding) === true;
  const masterAutoResParsed = parsePolicyBoolean(masterCat.auto_resolution_allowed);
  const masterAutoResAllowed = masterAutoResParsed === null ? true : masterAutoResParsed;
  const localReqReview = parsePolicyBoolean(localRule?.require_review);
  const localAutoRes = parsePolicyBoolean(localRule?.auto_resolution_allowed);

  const hrEval = evaluateHumanReviewRequirement({
    sensitive: masterSensitive,
    identityHiding: masterIdentityHiding,
    autoResolutionAllowed: masterAutoResAllowed,
    localRequireReview: localReqReview,
    localAutoResolutionAllowed: localAutoRes,
    taluka: cleanTaluka,
    promptInjectionFlagged: params.promptInjectionFlagged,
    complaintText: params.complaintText,
    fieldVerificationBucket: params.fieldVerificationBucket,
    needsHumanIntervention: params.needsHumanIntervention,
    humanInterventionReason: params.humanInterventionReason,
    escalationRole: params.escalationRole,
    escalationLevel: params.escalationLevel,
    priority: params.priority,
    slaRisk: params.slaRisk,
    slaDeadline: params.slaDeadline,
    confidence,
  });

  const lockReasons = hrEval.reasons;
  const forceHumanReview = hrEval.requiresHumanReview;
  const mustMaskIdentity = masterSensitive || masterIdentityHiding;
  const routingMode: RoutingMode = forceHumanReview ? 'HUMAN_REVIEW' : 'AUTO_DISPATCH';
  // Eligibility alone never auto-closes a case
  const statusOnIntake: 'Human Review' | 'Open' = forceHumanReview ? 'Human Review' : 'Open';

  const applicableFields = snap.fields
    .filter((f) => {
      if (!f.visible) return false;
      const catMatch =
        !f.category_id ||
        f.category_id.toUpperCase() === 'ALL' ||
        f.category_id === '*' ||
        f.category_id === masterCat.category_id;
      const deptMatch =
        !f.department_id ||
        f.department_id.toUpperCase() === 'ALL' ||
        f.department_id === '*' ||
        f.department_id === effectiveDepartmentId;
      return catMatch && deptMatch;
    })
    .sort((a, b) => (a.display_order ?? 999) - (b.display_order ?? 999));

  // Merge required_fields from category master, local_rules, and required fields.csv rows
  const reqIdSet = new Set<string>();
  const requiredFieldIds: string[] = [];
  const pushReq = (id: string) => {
    const clean = id.trim();
    if (clean && !reqIdSet.has(clean)) {
      reqIdSet.add(clean);
      requiredFieldIds.push(clean);
    }
  };
  for (const id of splitPipeList(masterCat.required_fields)) pushReq(id);
  for (const id of splitPipeList(localRule?.required_fields)) pushReq(id);
  for (const f of applicableFields) {
    if (f.required) pushReq(f.field_id);
  }

  // Ensure any field referenced by required_fields is also included in applicableFields
  const appIdSet = new Set(applicableFields.map((f) => f.field_id));
  for (const reqId of requiredFieldIds) {
    if (!appIdSet.has(reqId)) {
      const found = snap.fields.find((f) => f.field_id === reqId);
      if (found) {
        applicableFields.push(found);
        appIdSet.add(reqId);
      }
    }
  }

  const fieldValidation = parseAndValidateAnswersJson({
    rawAnswers: params.answersJson,
    allFields: snap.fields,
    applicableFields,
    requiredFieldIds,
  });

  const overrideTag = localRule
    ? ` | local_rule(${masterCat.category_id}+${localRule.taluka}: ${overrideFields.join(', ') || 'matched'})`
    : '';
  const policyRuleApplied = forceHumanReview
    ? `[${snap.versionName}] FORCE_HUMAN_REVIEW (${lockReasons.join(', ')})${overrideTag}`
    : `[${snap.versionName}] AUTO_DISPATCH_OPEN (sla_days=${effectiveSlaDays}, confidence=${confidence})${overrideTag}`;

  return {
    categoryId: masterCat.category_id,
    categoryName: masterCat.category_name,
    taluka: cleanTaluka,
    activeVersion: snap.versionName,
    versionNumber,
    baseDepartmentId: masterCat.department_id,
    baseDepartmentName: masterCat.department,
    baseSlaDays: masterCat.sla_days,
    effectiveDepartmentId,
    effectiveDepartmentName,
    effectiveSlaDays,
    effectiveEscalationHours,
    escalationHoursSpec,
    supervisorEscalationHours,
    seniorEscalationHours,
    evidenceMode,
    evidenceEnforced,
    requiredFieldIds,
    fieldValidation,
    localRuleMatched: Boolean(localRule),
    localRuleOverrideFields: overrideFields,
    sensitive: masterSensitive,
    identityHiding: masterIdentityHiding,
    mustMaskIdentity,
    autoResolutionAllowed:
      localAutoRes === false ? false : masterAutoResAllowed,
    localRequireReview: localReqReview,
    forceHumanReview,
    routingMode,
    statusOnIntake,
    lockReasons,
    policyRuleApplied,
    assignedOfficer:
      matchedDept?.officer_name || `${effectiveDepartmentName} Duty Officer`,
    officerEmail: matchedDept?.officer_email || `${talukaSlug}.nodal@nanded.gov.in`,
    officerPhone: matchedDept?.officer_phone || '+91 2462 235000',
    supervisorName: matchedDept?.supervisor_name || 'District Collectorate Control',
    supervisorPhone: matchedDept?.supervisor_phone || '+91 2462 235001',
    mockWebhookId:
      matchedDept?.mock_webhook_id ||
      `wh-${talukaSlug}-${masterCat.category_id.toLowerCase()}`,
    applicableFields,
  };
}

// ============================================================================
// Runtime Case-Policy Sidecar (.data/policy-case-state.json)
// Holds V3/V4 per-case dynamic answers, validation flags, evidence_mode,
// tiered escalation level/timers, deadlineHistory, and human intervention flags.
// ============================================================================
export interface CaseRuntimePolicyState {
  grievanceId: string;
  policyVersion: string;
  categoryId?: string;
  taluka?: string;
  departmentId?: string;
  slaDays?: number;
  slaDueAt?: string;
  answersJson: Record<string, unknown>;
  missingFields: string[];
  invalidFields: InvalidFieldDetail[];
  followUpRequired: boolean;
  evidenceMode: EvidenceMode;
  evidenceEnforced: boolean;
  escalationHoursSpec: string;
  escalationLevel: number;
  escalationRole: EscalationRole;
  escalationTimerDeadline: string | null;
  deadlineHistory: DeadlineHistoryItem[];
  needsHumanIntervention: boolean;
  humanInterventionReason: string | null;
  forceHumanReview: boolean;
  promptInjectionFlagged?: boolean;
  fieldVerificationBucket?: FieldVerificationBucket | null;
  humanReviewReasons?: string[];
  updatedAt: string;
}

const caseRuntimeMap = new Map<string, CaseRuntimePolicyState>();

function loadCaseRuntimeStates(): void {
  try {
    if (fs.existsSync(CASE_RUNTIME_STATE_FILE)) {
      const raw = fs.readFileSync(CASE_RUNTIME_STATE_FILE, 'utf8');
      const parsed = JSON.parse(raw) as Record<string, CaseRuntimePolicyState>;
      if (parsed && typeof parsed === 'object') {
        for (const [k, v] of Object.entries(parsed)) {
          if (v && typeof v === 'object') {
            caseRuntimeMap.set(k, v);
          }
        }
      }
    }
  } catch (err) {
    console.warn('[policyStore] Unable to read case runtime state file:', err);
  }
}

function persistCaseRuntimeStates(): void {
  try {
    const dir = path.dirname(CASE_RUNTIME_STATE_FILE);
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
    const obj: Record<string, CaseRuntimePolicyState> = {};
    for (const [k, v] of caseRuntimeMap.entries()) {
      obj[k] = v;
    }
    const tmp = `${CASE_RUNTIME_STATE_FILE}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(obj, null, 2), 'utf8');
    fs.renameSync(tmp, CASE_RUNTIME_STATE_FILE);
  } catch (err) {
    console.warn('[policyStore] Failed to persist case runtime state file:', err);
  }
}

loadCaseRuntimeStates();

export function getCaseRuntimeState(grievanceId: string): CaseRuntimePolicyState | null {
  return caseRuntimeMap.get(grievanceId) ?? null;
}

export function upsertCaseRuntimeState(
  grievanceId: string,
  state: CaseRuntimePolicyState
): CaseRuntimePolicyState {
  caseRuntimeMap.set(grievanceId, state);
  persistCaseRuntimeStates();
  return state;
}

export function deleteCaseRuntimeState(grievanceId: string): void {
  if (caseRuntimeMap.delete(grievanceId)) {
    persistCaseRuntimeStates();
  }
}

export function roleForEscalationLevel(level: number): EscalationRole {
  if (level >= 2) return 'SENIOR';
  if (level === 1) return 'SUPERVISOR';
  return 'OFFICER';
}

export function applyRuntimePolicyToTicket(ticket: GrievanceTicket): GrievanceTicket {
  const runtime = caseRuntimeMap.get(ticket.id);
  let activeMeta: EffectivePolicyResolution | null = null;
  if (ticket.categoryId) {
    try {
      activeMeta = resolveEffectivePolicy({
        categoryId: ticket.categoryId,
        taluka: ticket.taluka,
        confidence: ticket.aiConfidence,
        answersJson: runtime?.answersJson ?? ticket.answersJson,
      });
    } catch {
      activeMeta = null;
    }
  }

  const evidenceMode: EvidenceMode =
    runtime?.evidenceMode ?? activeMeta?.evidenceMode ?? ticket.evidenceMode ?? 'none';
  const evidenceEnforced =
    runtime?.evidenceEnforced ?? activeMeta?.evidenceEnforced ?? ticket.evidenceEnforced ?? false;
  const escalationHoursSpec =
    runtime?.escalationHoursSpec ??
    activeMeta?.escalationHoursSpec ??
    ticket.escalationHoursSpec ??
    '24|12';
  const escalationLevel = runtime?.escalationLevel ?? ticket.escalationLevel ?? 0;
  const escalationRole: EscalationRole =
    runtime?.escalationRole ?? ticket.escalationRole ?? roleForEscalationLevel(escalationLevel);
  const deadlineHistory =
    runtime?.deadlineHistory && runtime.deadlineHistory.length > 0
      ? runtime.deadlineHistory
      : ticket.deadlineHistory && ticket.deadlineHistory.length > 0
      ? ticket.deadlineHistory
      : [
          {
            level: 0,
            role: 'OFFICER' as EscalationRole,
            deadline: ticket.slaDeadline,
            reason: 'Initial SLA deadline',
            recordedAt: ticket.createdAt,
          },
        ];

  const needsHumanIntervention =
    runtime?.needsHumanIntervention ?? ticket.needsHumanIntervention ?? false;
  const humanInterventionReason =
    runtime?.humanInterventionReason ?? ticket.humanInterventionReason ?? null;
  const promptInjectionFlagged =
    runtime?.promptInjectionFlagged ?? ticket.promptInjectionFlagged ?? false;
  const fieldVerificationBucket =
    runtime?.fieldVerificationBucket ?? ticket.fieldVerificationBucket ?? null;

  const sensitiveFlag =
    parsePolicyBoolean(activeMeta?.sensitive) === true ||
    parsePolicyBoolean(ticket.sensitiveFlag) === true;
  const identityHiding =
    parsePolicyBoolean(activeMeta?.identityHiding) === true ||
    parsePolicyBoolean(ticket.identityHiding) === true;
  const autoResolutionAllowed =
    parsePolicyBoolean(activeMeta?.autoResolutionAllowed) === false ||
    parsePolicyBoolean(ticket.autoResolutionAllowed) === false
      ? false
      : activeMeta?.autoResolutionAllowed ?? ticket.autoResolutionAllowed ?? true;
  const localRequireReview =
    activeMeta?.localRequireReview !== undefined
      ? activeMeta.localRequireReview
      : ticket.localRequireReview ?? null;

  const staleRuntimeSlaOnly = isStaleSlaRiskReasonOnly(runtime?.humanReviewReasons);
  const effectiveRuntimeForceReview = Boolean(runtime?.forceHumanReview) && !staleRuntimeSlaOnly;
  const effectiveTicketReasons =
    ticket.humanReviewReasons && ticket.humanReviewReasons.length > 0
      ? ticket.humanReviewReasons
      : runtime?.humanReviewReasons ?? null;
  const effectiveSlaRisk = computeEffectiveSlaRisk({
    slaDeadline: ticket.slaDeadline,
    status: ticket.status,
  });

  const hrEval = evaluateHumanReviewRequirement({
    sensitive: sensitiveFlag,
    identityHiding,
    identityMasked: ticket.identityMasked,
    autoResolutionAllowed,
    localRequireReview,
    taluka: ticket.taluka,
    priority: ticket.priority,
    slaRisk: effectiveSlaRisk,
    slaDeadline: ticket.slaDeadline,
    promptInjectionFlagged,
    complaintText: ticket.description,
    fieldVerificationBucket,
    visionVerificationNote: ticket.visionVerificationNote,
    needsHumanIntervention,
    humanInterventionReason,
    escalationRole,
    escalationLevel,
    confidence: ticket.aiConfidence,
    routingMode: effectiveRuntimeForceReview
      ? 'HUMAN_REVIEW'
      : staleRuntimeSlaOnly
      ? 'AUTO_DISPATCH'
      : ticket.routingMode,
    status:
      staleRuntimeSlaOnly && ticket.status === 'Human Review'
        ? 'Open'
        : ticket.status,
    requiresHumanReview: staleRuntimeSlaOnly
      ? false
      : effectiveRuntimeForceReview || ticket.requiresHumanReview || ticket.requires_human_review,
    humanReviewReasons: effectiveTicketReasons,
    policyRuleApplied: ticket.policyRuleApplied,
  });

  const mergedRoutingMode: RoutingMode = hrEval.requiresHumanReview
    ? 'HUMAN_REVIEW'
    : 'AUTO_DISPATCH';
  const mergedStatus: GrievanceTicket['status'] =
    hrEval.requiresHumanReview && ticket.status === 'Open'
      ? 'Human Review'
      : !hrEval.requiresHumanReview && staleRuntimeSlaOnly && ticket.status === 'Human Review'
      ? 'Open'
      : ticket.status;

  return {
    ...ticket,
    status: mergedStatus,
    slaRisk: computeEffectiveSlaRisk({
      slaDeadline: ticket.slaDeadline,
      status: mergedStatus,
    }),
    routingMode: mergedRoutingMode,
    requiresHumanReview: hrEval.requiresHumanReview,
    requires_human_review: hrEval.requiresHumanReview,
    humanReviewReasons: hrEval.reasons,
    sensitiveFlag,
    identityHiding,
    identityMasked: hrEval.mustMaskIdentity || Boolean(ticket.identityMasked),
    autoResolutionAllowed,
    localRequireReview,
    promptInjectionFlagged,
    fieldVerificationBucket,
    policyVersion:
      runtime?.policyVersion ?? activeMeta?.activeVersion ?? ticket.policyVersion,
    answersJson: runtime?.answersJson ?? ticket.answersJson ?? {},
    missingFields:
      runtime?.missingFields ??
      activeMeta?.fieldValidation?.missingFields ??
      ticket.missingFields ??
      [],
    invalidFields:
      runtime?.invalidFields ??
      activeMeta?.fieldValidation?.invalidFields ??
      ticket.invalidFields ??
      [],
    followUpRequired:
      runtime?.followUpRequired ??
      activeMeta?.fieldValidation?.followUpRequired ??
      ticket.followUpRequired ??
      false,
    evidenceMode,
    evidenceEnforced,
    escalationHoursSpec,
    escalationLevel,
    escalationRole,
    escalationTimerDeadline:
      runtime?.escalationTimerDeadline ?? ticket.escalationTimerDeadline ?? ticket.slaDeadline,
    deadlineHistory,
    needsHumanIntervention,
    humanInterventionReason,
  };
}

export function checkEvidenceModeRequirement(params: {
  ticket: GrievanceTicket;
  afterPhotoUrl?: string | null;
  resolutionNotes?: string | null;
}): { ok: true; evidenceMode: EvidenceMode } | { ok: false; evidenceMode: EvidenceMode; error: string } {
  const { ticket, afterPhotoUrl, resolutionNotes } = params;
  const runtime = caseRuntimeMap.get(ticket.id);

  let mode: EvidenceMode = runtime?.evidenceMode ?? ticket.evidenceMode ?? 'none';
  let enforced = runtime?.evidenceEnforced ?? ticket.evidenceEnforced ?? false;

  if (ticket.categoryId) {
    try {
      const eff = resolveEffectivePolicy({
        categoryId: ticket.categoryId,
        taluka: ticket.taluka,
        confidence: ticket.aiConfidence,
      });
      mode = eff.evidenceMode;
      enforced = eff.evidenceEnforced;
    } catch {
      // Keep ticket/runtime values if category absent
    }
  }

  if (!enforced || mode === 'none') {
    return { ok: true, evidenceMode: mode };
  }

  if (mode === 'before_after') {
    const hasBefore = Boolean(ticket.beforePhotoUrl && ticket.beforePhotoUrl.trim());
    const hasAfter = Boolean(
      (afterPhotoUrl && afterPhotoUrl.trim()) ||
        (ticket.afterPhotoUrl && ticket.afterPhotoUrl.trim())
    );
    if (!hasBefore || !hasAfter) {
      const missingParts = [!hasBefore ? 'Before-Issue photo' : '', !hasAfter ? 'After-Fix photo' : '']
        .filter(Boolean)
        .join(' and ');
      return {
        ok: false,
        evidenceMode: mode,
        error: `Policy evidence_mode="before_after" requires paired photos (${missingParts} missing) before closing ${ticket.id}.`,
      };
    }
  }

  if (mode === 'officer_note') {
    const effectiveNote = (resolutionNotes ?? ticket.resolutionNotes ?? '').trim();
    if (!effectiveNote || /^DISPUTED:/i.test(effectiveNote)) {
      return {
        ok: false,
        evidenceMode: mode,
        error: `Policy evidence_mode="officer_note" requires a written officer resolution/work note before closing ${ticket.id}.`,
      };
    }
  }

  return { ok: true, evidenceMode: mode };
}

export function advanceCaseEscalation(params: {
  ticket: GrievanceTicket;
  reason: string;
  isDispute?: boolean;
  nowOverride?: string | Date;
}): {
  runtimeState: CaseRuntimePolicyState;
  advancedToLevel: number;
  role: EscalationRole;
  timerHours: number;
  newTimerDeadline: string;
  flaggedHumanIntervention: boolean;
  humanInterventionReason: string | null;
} {
  const { ticket, reason, isDispute = false, nowOverride } = params;
  const nowDate = getPolicyDemoNow(nowOverride);
  const nowIso = nowDate.toISOString();

  let effective: EffectivePolicyResolution | null = null;
  if (ticket.categoryId) {
    try {
      effective = resolveEffectivePolicy({
        categoryId: ticket.categoryId,
        taluka: ticket.taluka,
        confidence: ticket.aiConfidence,
        answersJson: ticket.answersJson,
      });
    } catch {
      effective = null;
    }
  }

  const snap = getActivePolicySnapshot();
  const existing = caseRuntimeMap.get(ticket.id);
  const supervisorHours = effective?.supervisorEscalationHours ?? 24;
  const seniorHours = effective?.seniorEscalationHours ?? 12;
  const escalationHoursSpec =
    effective?.escalationHoursSpec ?? existing?.escalationHoursSpec ?? ticket.escalationHoursSpec ?? '24|12';

  const currentLevel = existing?.escalationLevel ?? ticket.escalationLevel ?? 0;
  const existingHistory: DeadlineHistoryItem[] =
    existing?.deadlineHistory && existing.deadlineHistory.length > 0
      ? [...existing.deadlineHistory]
      : ticket.deadlineHistory && ticket.deadlineHistory.length > 0
      ? [...ticket.deadlineHistory]
      : [
          {
            level: 0,
            role: 'OFFICER',
            deadline: ticket.slaDeadline,
            reason: 'Initial SLA deadline',
            recordedAt: ticket.createdAt,
          },
        ];

  let nextLevel = currentLevel;
  let nextRole: EscalationRole = roleForEscalationLevel(currentLevel);
  let timerHours = supervisorHours;
  let newTimerDeadline = existing?.escalationTimerDeadline ?? ticket.slaDeadline;
  let needsHumanIntervention = existing?.needsHumanIntervention ?? ticket.needsHumanIntervention ?? false;
  let humanInterventionReason =
    existing?.humanInterventionReason ?? ticket.humanInterventionReason ?? null;

  if (currentLevel === 0) {
    nextLevel = 1;
    nextRole = 'SUPERVISOR';
    timerHours = supervisorHours;
    newTimerDeadline = addHoursIso(nowIso, supervisorHours);
    existingHistory.push({
      level: 1,
      role: 'SUPERVISOR',
      deadline: newTimerDeadline,
      reason,
      recordedAt: nowIso,
    });
  } else if (currentLevel === 1) {
    nextLevel = 2;
    nextRole = 'SENIOR';
    timerHours = seniorHours;
    newTimerDeadline = addHoursIso(nowIso, seniorHours);
    existingHistory.push({
      level: 2,
      role: 'SENIOR',
      deadline: newTimerDeadline,
      reason,
      recordedAt: nowIso,
    });
  } else {
    // Already at top level (2 = SENIOR): flag overdue/escalated case for mandatory human intervention
    nextLevel = 2;
    nextRole = 'SENIOR';
    timerHours = seniorHours;
    needsHumanIntervention = true;
    humanInterventionReason = `Top-level SENIOR escalation breached (${reason}). Mandatory human intervention required.`;
    existingHistory.push({
      level: 2,
      role: 'SENIOR',
      deadline: newTimerDeadline,
      reason: `HUMAN_INTERVENTION_FLAGGED: ${reason}`,
      recordedAt: nowIso,
    });
  }

  const nextState: CaseRuntimePolicyState = {
    grievanceId: ticket.id,
    policyVersion: effective?.activeVersion ?? existing?.policyVersion ?? snap.versionName,
    categoryId: ticket.categoryId ?? existing?.categoryId,
    taluka: ticket.taluka ?? existing?.taluka,
    departmentId: effective?.effectiveDepartmentId ?? existing?.departmentId,
    slaDays: effective?.effectiveSlaDays ?? existing?.slaDays ?? ticket.slaDays,
    slaDueAt: existing?.slaDueAt ?? ticket.slaDeadline,
    answersJson: existing?.answersJson ?? ticket.answersJson ?? {},
    missingFields:
      effective?.fieldValidation?.missingFields ?? existing?.missingFields ?? ticket.missingFields ?? [],
    invalidFields:
      effective?.fieldValidation?.invalidFields ?? existing?.invalidFields ?? ticket.invalidFields ?? [],
    followUpRequired:
      effective?.fieldValidation?.followUpRequired ??
      existing?.followUpRequired ??
      ticket.followUpRequired ??
      false,
    evidenceMode: effective?.evidenceMode ?? existing?.evidenceMode ?? ticket.evidenceMode ?? 'none',
    evidenceEnforced:
      effective?.evidenceEnforced ?? existing?.evidenceEnforced ?? ticket.evidenceEnforced ?? false,
    escalationHoursSpec,
    escalationLevel: nextLevel,
    escalationRole: nextRole,
    escalationTimerDeadline: newTimerDeadline,
    deadlineHistory: existingHistory,
    needsHumanIntervention,
    humanInterventionReason,
    forceHumanReview:
      Boolean(isDispute) ||
      needsHumanIntervention ||
      Boolean(effective?.forceHumanReview ?? existing?.forceHumanReview),
    updatedAt: nowIso,
  };

  upsertCaseRuntimeState(ticket.id, nextState);

  return {
    runtimeState: nextState,
    advancedToLevel: nextLevel,
    role: nextRole,
    timerHours,
    newTimerDeadline,
    flaggedHumanIntervention: needsHumanIntervention,
    humanInterventionReason,
  };
}

// ============================================================================
// Live Open-Case Re-evaluation Engine (Activated on Snapshot Swap)
// ============================================================================
export interface OpenCaseAdapter {
  listFallbackTickets: () => GrievanceTicket[];
  onCaseUpdated?: (ticketId: string, patch: Partial<GrievanceTicket>) => void;
  onStateSync?: (payload: Record<string, unknown>) => void;
}

let openCaseAdapter: OpenCaseAdapter | null = null;

export function registerOpenCaseAdapter(adapter: OpenCaseAdapter): void {
  openCaseAdapter = adapter;
}

function sameStringArray(a: string[], b: string[]): boolean {
  if (a.length !== b.length) return false;
  return a.every((v, idx) => v === b[idx]);
}

function sameInvalidArray(a: InvalidFieldDetail[], b: InvalidFieldDetail[]): boolean {
  if (a.length !== b.length) return false;
  return a.every((v, idx) => v.field === b[idx]?.field && v.reason === b[idx]?.reason);
}

export async function reevaluateOpenCasesForSnapshot(params: {
  fromVersion: string;
  newSnapshot: ActivePolicySnapshot;
  nowOverride?: string | Date;
}): Promise<PolicyReevaluationSummary> {
  const demoNow = getPolicyDemoNow(params.nowOverride);
  const nowIso = demoNow.toISOString();
  const snap = params.newSnapshot;
  const supabase = getSupabaseAdminOptional();

  interface ReevalCandidate {
    ticketId: string;
    title: string;
    taluka: string;
    categoryId: string;
    createdAt: string;
    status: string;
    department: string;
    departmentId: string;
    slaDays: number;
    dueDate: string;
    slaRisk: string;
    routingMode: string;
    confidence: number;
    policyRuleApplied: string;
    assignedOfficer: string;
    source: 'supabase' | 'fallback';
  }

  const candidates: ReevalCandidate[] = [];

  if (supabase) {
    try {
      const { data: rows, error } = await supabase
        .from('active_grievances')
        .select('*')
        .order('created_at', { ascending: false });
      if (!error && Array.isArray(rows)) {
        for (const r of rows as Record<string, unknown>[]) {
          const st = String(r.status ?? 'Open');
          if (isClosedTicketStatus(st)) continue;
          const gid = String(r.grievance_id ?? r.id ?? '');
          if (!gid) continue;
          const catId = String(r.category_id ?? '');
          const runtime = caseRuntimeMap.get(gid);
          candidates.push({
            ticketId: gid,
            title: String(r.title ?? r.clean_description ?? r.raw_input ?? gid).slice(0, 76),
            taluka: String(r.taluka ?? DEFAULT_LOCATION_NAME),
            categoryId: catId,
            createdAt: String(r.created_at ?? nowIso),
            status: st,
            department: String(r.department ?? r.department_id ?? ''),
            departmentId: String(r.department_id ?? ''),
            slaDays: Number(runtime?.slaDays ?? r.sla_days ?? 2),
            dueDate: String(r.sla_due_at ?? runtime?.slaDueAt ?? nowIso),
            slaRisk: String(r.sla_risk ?? 'NORMAL'),
            routingMode: String(
              r.routing_mode ?? (st === 'Human Review' || st === 'DISPUTED_REOPENED' ? 'HUMAN_REVIEW' : 'AUTO_DISPATCH')
            ),
            confidence: Number(r.confidence ?? 0.9),
            policyRuleApplied: String(r.policy_rule_applied ?? r.policy_gate_reason ?? ''),
            assignedOfficer: String(r.assigned_officer ?? 'Duty Officer'),
            source: 'supabase',
          });
        }
      }
    } catch (err) {
      console.warn('[policyStore] Unable to read Supabase active_grievances for re-evaluation:', err);
    }
  }

  // Always check fallback tickets when Supabase isn't configured (or if any fallback-only rows exist)
  if (!supabase && openCaseAdapter) {
    for (const tk of openCaseAdapter.listFallbackTickets()) {
      if (isClosedTicketStatus(tk.status)) continue;
      if (candidates.some((c) => c.ticketId === tk.id)) continue;
      const runtime = caseRuntimeMap.get(tk.id);
      candidates.push({
        ticketId: tk.id,
        title: tk.title,
        taluka: tk.taluka,
        categoryId: tk.categoryId ?? '',
        createdAt: tk.createdAt,
        status: tk.status,
        department: String(tk.department),
        departmentId: runtime?.departmentId ?? '',
        slaDays: Number(runtime?.slaDays ?? tk.slaDays ?? 2),
        dueDate: tk.slaDeadline,
        slaRisk: tk.slaRisk ?? 'NORMAL',
        routingMode: tk.routingMode ?? 'AUTO_DISPATCH',
        confidence: tk.aiConfidence,
        policyRuleApplied: tk.policyRuleApplied ?? '',
        assignedOfficer: tk.assignedOfficer,
        source: 'fallback',
      });
    }
  }

  const schemaDefs = supabase ? await getSupabaseSchemaDefinitions() : {};
  const activeCols = schemaDefs.active_grievances?.columns
    ? new Set(schemaDefs.active_grievances.columns)
    : null;

  const diffs: PolicyCaseReevaluationDiff[] = [];
  let changedCasesCount = 0;
  let overdueCasesCount = 0;
  let humanInterventionCount = 0;

  for (const cand of candidates) {
    if (!cand.categoryId) continue;
    const runtime = caseRuntimeMap.get(cand.ticketId);

    const beforeDeptId = runtime?.departmentId || cand.departmentId || '';
    const beforeDeptObj = snap.departments.find((d) => d.department_id === beforeDeptId);
    const beforeDeptName = cand.department || beforeDeptObj?.department_name || beforeDeptId || 'Assigned Department';
    const beforeSlaDays = runtime?.slaDays ?? cand.slaDays;
    const beforeDueDate = cand.dueDate;
    const beforeReviewFlag =
      runtime?.forceHumanReview ??
      (cand.routingMode === 'HUMAN_REVIEW' ||
        cand.status === 'Human Review' ||
        cand.status === 'DISPUTED_REOPENED');
    const beforeMissing = runtime?.missingFields ?? [];
    const beforeInvalid = runtime?.invalidFields ?? [];
    const beforeEvidenceMode: EvidenceMode = runtime?.evidenceMode ?? 'none';
    const beforeEscalationHours = runtime?.escalationHoursSpec ?? '24|12';
    const beforeEscalationLevel = runtime?.escalationLevel ?? 0;
    const beforeNeedsIntervention = runtime?.needsHumanIntervention ?? false;

    let eff: EffectivePolicyResolution;
    try {
      eff = resolveEffectivePolicy({
        categoryId: cand.categoryId,
        taluka: cand.taluka,
        confidence: cand.confidence,
        answersJson: runtime?.answersJson ?? {},
        promptInjectionFlagged: runtime?.promptInjectionFlagged,
        fieldVerificationBucket: runtime?.fieldVerificationBucket,
        needsHumanIntervention: runtime?.needsHumanIntervention,
        humanInterventionReason: runtime?.humanInterventionReason,
      });
    } catch {
      continue;
    }

    // Recalculate dueDate strictly from ORIGINAL submission date (createdAt) + effective SLA calendar days
    const recalculatedDueDate = addCalendarDaysIso(cand.createdAt, eff.effectiveSlaDays);
    const isOverdue = new Date(recalculatedDueDate).getTime() < demoNow.getTime();
    if (isOverdue) overdueCasesCount += 1;

    // Preserve earlier dispute/injection/verification/intervention decisions; otherwise reflect new policy review gate
    const isDisputedOrEscalatedDecision =
      cand.status === 'DISPUTED_REOPENED' || cand.status === 'Disputed';
    let afterReviewFlag =
      isDisputedOrEscalatedDecision ||
      Boolean(runtime?.promptInjectionFlagged) ||
      runtime?.fieldVerificationBucket === 'SUSPICIOUS' ||
      runtime?.fieldVerificationBucket === 'UNCERTAIN'
        ? true
        : eff.forceHumanReview;

    // Preserve & never erase older deadlines
    const deadlineHistory: DeadlineHistoryItem[] =
      runtime?.deadlineHistory && runtime.deadlineHistory.length > 0
        ? [...runtime.deadlineHistory]
        : [
            {
              level: 0,
              role: 'OFFICER',
              deadline: beforeDueDate,
              reason: `Initial SLA deadline (${params.fromVersion})`,
              recordedAt: cand.createdAt,
            },
          ];

    if (recalculatedDueDate !== beforeDueDate) {
      deadlineHistory.push({
        level: beforeEscalationLevel,
        role: roleForEscalationLevel(beforeEscalationLevel),
        deadline: recalculatedDueDate,
        reason: `Policy ${eff.activeVersion} SLA recalculation (${cand.createdAt.slice(0, 10)} + ${eff.effectiveSlaDays}d)`,
        recordedAt: nowIso,
      });
    }

    let afterEscalationLevel = beforeEscalationLevel;
    let afterEscalationRole: EscalationRole = roleForEscalationLevel(afterEscalationLevel);
    let afterTimerDeadline =
      runtime?.escalationTimerDeadline ?? recalculatedDueDate;
    let afterNeedsIntervention = beforeNeedsIntervention;
    let afterInterventionReason = runtime?.humanInterventionReason ?? null;

    if (eff.versionNumber >= 4 && isOverdue) {
      if (afterEscalationLevel >= 2) {
        afterNeedsIntervention = true;
        afterReviewFlag = true;
        afterInterventionReason = `Overdue on ${DEMO_REFERENCE_DATE} at top SENIOR escalation level under ${eff.activeVersion}.`;
        deadlineHistory.push({
          level: 2,
          role: 'SENIOR',
          deadline: afterTimerDeadline,
          reason: `HUMAN_INTERVENTION_FLAGGED: Overdue under ${eff.activeVersion}`,
          recordedAt: nowIso,
        });
      } else {
        // Check if current tier timer is also overdue on demo date; if already at level 1 and timer expired, advance to 2
        if (afterEscalationLevel === 0) {
          afterEscalationLevel = 1;
          afterEscalationRole = 'SUPERVISOR';
          afterTimerDeadline = addHoursIso(nowIso, eff.supervisorEscalationHours);
          deadlineHistory.push({
            level: 1,
            role: 'SUPERVISOR',
            deadline: afterTimerDeadline,
            reason: `Auto-escalated on ${eff.activeVersion} activation (SLA overdue on ${DEMO_REFERENCE_DATE})`,
            recordedAt: nowIso,
          });
        } else if (afterEscalationLevel === 1) {
          afterEscalationLevel = 2;
          afterEscalationRole = 'SENIOR';
          afterTimerDeadline = addHoursIso(nowIso, eff.seniorEscalationHours);
          deadlineHistory.push({
            level: 2,
            role: 'SENIOR',
            deadline: afterTimerDeadline,
            reason: `Auto-escalated to SENIOR on ${eff.activeVersion} activation (SLA overdue on ${DEMO_REFERENCE_DATE})`,
            recordedAt: nowIso,
          });
        }
      }
    }

    if (afterNeedsIntervention) humanInterventionCount += 1;

    const afterRoutingMode: RoutingMode = afterReviewFlag ? 'HUMAN_REVIEW' : 'AUTO_DISPATCH';
    let afterStatus = cand.status;
    if (!isDisputedOrEscalatedDecision) {
      if (afterNeedsIntervention || afterEscalationLevel >= 2) {
        afterStatus = afterReviewFlag ? 'Human Review' : 'Escalated';
      } else if (afterReviewFlag && cand.status === 'Open') {
        afterStatus = 'Human Review';
      } else if (!afterReviewFlag && cand.status === 'Human Review' && !eff.forceHumanReview) {
        afterStatus = 'Open';
      }
    }

    const afterMissing = eff.fieldValidation?.missingFields ?? [];
    const afterInvalid = eff.fieldValidation?.invalidFields ?? [];
    const afterFollowUp = eff.fieldValidation?.followUpRequired ?? false;
    const afterEvidenceMode = eff.evidenceMode;
    const afterEscalationHours = eff.escalationHoursSpec;
    const afterSlaRisk = computeEffectiveSlaRisk({
      slaDeadline: recalculatedDueDate,
      status: afterStatus,
    });

    const updatedRuntime: CaseRuntimePolicyState = {
      grievanceId: cand.ticketId,
      policyVersion: eff.activeVersion,
      categoryId: cand.categoryId,
      taluka: cand.taluka,
      departmentId: eff.effectiveDepartmentId,
      slaDays: eff.effectiveSlaDays,
      slaDueAt: recalculatedDueDate,
      answersJson: runtime?.answersJson ?? {},
      missingFields: afterMissing,
      invalidFields: afterInvalid,
      followUpRequired: afterFollowUp,
      evidenceMode: afterEvidenceMode,
      evidenceEnforced: eff.evidenceEnforced,
      escalationHoursSpec: afterEscalationHours,
      escalationLevel: afterEscalationLevel,
      escalationRole: afterEscalationRole,
      escalationTimerDeadline: afterTimerDeadline,
      deadlineHistory,
      needsHumanIntervention: afterNeedsIntervention,
      humanInterventionReason: afterInterventionReason,
      forceHumanReview: afterReviewFlag,
      promptInjectionFlagged: runtime?.promptInjectionFlagged ?? false,
      fieldVerificationBucket: runtime?.fieldVerificationBucket ?? null,
      humanReviewReasons: eff.lockReasons,
      updatedAt: nowIso,
    };
    upsertCaseRuntimeState(cand.ticketId, updatedRuntime);

    // Update persistent store (preserving original created_at & citizen PII protections!)
    if (supabase && cand.source === 'supabase') {
      const rawPatch: Record<string, unknown> = {
        department_id: eff.effectiveDepartmentId,
        department: eff.effectiveDepartmentName,
        assigned_officer: eff.assignedOfficer,
        sla_days: eff.effectiveSlaDays,
        sla_due_at: recalculatedDueDate,
        sla_risk: afterSlaRisk,
        status: afterStatus,
        routing_mode: afterRoutingMode,
        policy_rule_applied: eff.policyRuleApplied,
        policy_gate_reason: eff.policyRuleApplied,
        updated_at: nowIso,
      };
      const filteredPatch = activeCols
        ? Object.fromEntries(Object.entries(rawPatch).filter(([k]) => activeCols.has(k)))
        : rawPatch;
      await supabase
        .from('active_grievances')
        .update(filteredPatch)
        .eq('grievance_id', cand.ticketId);
    }

    openCaseAdapter?.onCaseUpdated?.(cand.ticketId, {
      department: eff.effectiveDepartmentName,
      assignedOfficer: eff.assignedOfficer,
      slaDays: eff.effectiveSlaDays,
      slaHoursTotal: eff.effectiveSlaDays * 24,
      slaDeadline: recalculatedDueDate,
      slaRisk: afterSlaRisk,
      status: afterStatus as GrievanceTicket['status'],
      routingMode: afterRoutingMode,
      policyRuleApplied: eff.policyRuleApplied,
      policyVersion: eff.activeVersion,
      missingFields: afterMissing,
      invalidFields: afterInvalid,
      followUpRequired: afterFollowUp,
      evidenceMode: afterEvidenceMode,
      evidenceEnforced: eff.evidenceEnforced,
      escalationHoursSpec: afterEscalationHours,
      escalationLevel: afterEscalationLevel,
      escalationRole: afterEscalationRole,
      escalationTimerDeadline: afterTimerDeadline,
      deadlineHistory,
      needsHumanIntervention: afterNeedsIntervention,
      humanInterventionReason: afterInterventionReason,
      updatedAt: nowIso,
    });

    const changedFields: string[] = [];
    if (beforeDeptName !== eff.effectiveDepartmentName || (beforeDeptId && beforeDeptId !== eff.effectiveDepartmentId)) {
      changedFields.push('department');
    }
    if (beforeSlaDays !== eff.effectiveSlaDays || beforeDueDate !== recalculatedDueDate) {
      changedFields.push('sla_due_date');
    }
    if (beforeReviewFlag !== afterReviewFlag) {
      changedFields.push('review_flag');
    }
    if (!sameStringArray(beforeMissing, afterMissing) || !sameInvalidArray(beforeInvalid, afterInvalid)) {
      changedFields.push('missing_invalid_fields');
    }
    if (beforeEvidenceMode !== afterEvidenceMode) {
      changedFields.push('evidence_mode');
    }
    if (beforeEscalationHours !== afterEscalationHours) {
      changedFields.push('escalation_hours');
    }
    if (beforeEscalationLevel !== afterEscalationLevel || beforeNeedsIntervention !== afterNeedsIntervention) {
      changedFields.push('escalation_intervention');
    }

    if (changedFields.length > 0) changedCasesCount += 1;

    diffs.push({
      grievanceId: cand.ticketId,
      title: cand.title,
      taluka: cand.taluka,
      categoryId: cand.categoryId,
      originalCreatedAt: cand.createdAt,
      statusBefore: cand.status,
      statusAfter: afterStatus,
      isOverdue,
      changedFields,
      department: { before: beforeDeptName, after: eff.effectiveDepartmentName },
      departmentId: {
        before: beforeDeptId || cand.department,
        after: eff.effectiveDepartmentId,
      },
      slaDays: { before: beforeSlaDays, after: eff.effectiveSlaDays },
      dueDate: { before: beforeDueDate, after: recalculatedDueDate },
      reviewFlag: { before: beforeReviewFlag, after: afterReviewFlag },
      missingFields: { before: beforeMissing, after: afterMissing },
      invalidFields: { before: beforeInvalid, after: afterInvalid },
      evidenceMode: { before: beforeEvidenceMode, after: afterEvidenceMode },
      escalationHours: { before: beforeEscalationHours, after: afterEscalationHours },
      escalationLevel: { before: beforeEscalationLevel, after: afterEscalationLevel },
      needsHumanIntervention: {
        before: beforeNeedsIntervention,
        after: afterNeedsIntervention,
      },
    });
  }

  openCaseAdapter?.onStateSync?.({
    reevaluatedPolicyVersion: snap.versionName,
    totalOpenCases: candidates.length,
    changedCasesCount,
  });

  return {
    demoDate: DEMO_REFERENCE_DATE,
    evaluatedAt: nowIso,
    fromVersion: params.fromVersion,
    toVersion: snap.versionName,
    totalOpenCases: candidates.length,
    changedCasesCount,
    overdueCasesCount,
    humanInterventionCount,
    diffs,
  };
}

