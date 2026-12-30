import Papa from 'papaparse';
import {
  type CategoryMasterRow,
  DEFAULT_LOCATION_NAME,
  type DepartmentDirectoryEntry,
  type DynamicFieldValidationResult,
  type EffectivePolicyResolution,
  type EvidenceMode,
  type GrievanceTicket,
  type InvalidFieldDetail,
  type LocalPolicyRule,
  NANDED_TALUKAS,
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
} from '../types.ts';
import { isResolvedStatus } from './format.ts';
import {
  evaluateHumanReviewRequirement,
  parsePolicyBoolean,
} from './humanReviewGuard.ts';

const STORAGE_KEY = 'surajya-policy-lab-client-v1';
const DEMO_REFERENCE_DATE = '2026-12-29';

const ALLOWED_FIELD_TYPES = new Set([
  'text',
  'textarea',
  'string',
  'number',
  'integer',
  'int',
  'boolean',
  'bool',
  'enum',
  'select',
  'dropdown',
  'date',
  'datetime',
  'phone',
  'email',
  'file',
  'photo',
  'location',
]);

interface ClientPolicyStoreState {
  activeVersion: string;
  activeVersionNumber: number;
  activeTimestamp: string;
  contentHash: string;
  departments: DepartmentDirectoryEntry[];
  categories: PolicyCategoryEntry[];
  localRules: LocalPolicyRule[];
  fields: PolicyFieldSchema[];
  versionLog: PolicyVersionLogEntry[];
  lastReevaluationSummary: PolicyReevaluationSummary | null;
}

const DEFAULT_CATEGORIES_FALLBACK: PolicyCategoryEntry[] = [
  {
    id: 'C001',
    category_id: 'C001',
    category_name: 'Roads and Infrastructure — Potholes / damaged roads',
    department: 'Public Works Department',
    department_id: 'D001',
    sla_days: 5,
    escalation_hours: 24,
    escalation_hours_spec: '24|12',
    evidence_mode: 'none',
    required_fields: null,
    sensitive: false,
    identity_hiding: false,
    auto_resolution_allowed: true,
    description: null,
  },
  {
    id: 'C002',
    category_id: 'C002',
    category_name: 'Roads and Infrastructure — Footpath / sidewalk damage',
    department: 'Public Works Department',
    department_id: 'D001',
    sla_days: 7,
    escalation_hours: 24,
    escalation_hours_spec: '24|12',
    evidence_mode: 'none',
    required_fields: null,
    sensitive: false,
    identity_hiding: false,
    auto_resolution_allowed: true,
    description: null,
  },
  {
    id: 'C003',
    category_id: 'C003',
    category_name: 'Water Supply — Pipeline leakage',
    department: 'Water Supply Department',
    department_id: 'D002',
    sla_days: 3,
    escalation_hours: 24,
    escalation_hours_spec: '24|12',
    evidence_mode: 'none',
    required_fields: null,
    sensitive: false,
    identity_hiding: false,
    auto_resolution_allowed: true,
    description: null,
  },
  {
    id: 'C010',
    category_id: 'C010',
    category_name: 'Sanitation & Safety — Protected / sensitive complaint',
    department: 'Women Safety & Vigilance Cell',
    department_id: 'D005',
    sla_days: 1,
    escalation_hours: 24,
    escalation_hours_spec: '24|12',
    evidence_mode: 'none',
    required_fields: null,
    sensitive: true,
    identity_hiding: true,
    auto_resolution_allowed: false,
    description: null,
  },
];

function computeDeterministicHash(input: unknown): string {
  const json = typeof input === 'string' ? input : JSON.stringify(input);
  let h1 = 0xdeadbeef ^ json.length;
  let h2 = 0x41c6ce57 ^ json.length;
  for (let i = 0; i < json.length; i += 1) {
    const ch = json.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  const p1 = (h1 >>> 0).toString(16).padStart(8, '0');
  const p2 = (h2 >>> 0).toString(16).padStart(8, '0');
  return `${p1}${p2}`;
}

function parseVersionNumber(
  versionName: string,
  hints?: { hasPipeEscalation?: boolean; hasEvidenceMode?: boolean }
): number {
  const m = String(versionName || '').match(/v(\d+)/i);
  if (m) {
    const num = Number(m[1]);
    if (Number.isFinite(num) && num >= 0) return num;
  }
  if (hints?.hasPipeEscalation) return 4;
  if (hints?.hasEvidenceMode) return 3;
  return 2;
}

function buildBaselineState(seedCategories?: CategoryMasterRow[]): ClientPolicyStoreState {
  const nowIso = new Date().toISOString();
  const baseCatsRaw =
    seedCategories && seedCategories.length > 0
      ? seedCategories
      : DEFAULT_CATEGORIES_FALLBACK;

  const deptMap = new Map<string, DepartmentDirectoryEntry>();
  const categories: PolicyCategoryEntry[] = baseCatsRaw.map((c, idx) => {
    const anyRow = c as Partial<PolicyCategoryEntry>;
    const catId = String(anyRow.category_id ?? c.id ?? `C${String(idx + 1).padStart(3, '0')}`);
    const deptName = String(c.department || 'Public Works Department');
    const deptId =
      anyRow.department_id ||
      `D${String((Array.from(deptMap.keys()).indexOf(deptName) + 1) || deptMap.size + 1).padStart(3, '0')}`;
    if (!deptMap.has(deptId)) {
      deptMap.set(deptId, {
        department_id: deptId,
        department_name: deptName,
        taluka: 'ALL',
        officer_name: `${deptName} Duty Officer`,
        officer_email: `${deptId.toLowerCase()}@nanded.gov.in`,
        officer_phone: '+91 2462 235000',
        supervisor_name: 'District Collectorate Control',
        supervisor_phone: '+91 2462 235001',
        mock_webhook_id: `MOCK-WEBHOOK-${deptId}`,
        escalation_hours: 24,
        escalation_hours_spec: '24|12',
      });
    }
    return {
      ...c,
      id: catId,
      category_id: catId,
      department_id: deptId,
      escalation_hours: anyRow.escalation_hours ?? 24,
      escalation_hours_spec: anyRow.escalation_hours_spec ?? '24|12',
      evidence_mode: anyRow.evidence_mode ?? 'none',
      required_fields: anyRow.required_fields ?? null,
    };
  });

  const departments = Array.from(deptMap.values());
  const contentHash = computeDeterministicHash({
    departments,
    categories,
    localRules: [],
    fields: [],
  });

  return {
    activeVersion: 'V0-BASELINE',
    activeVersionNumber: 0,
    activeTimestamp: nowIso,
    contentHash,
    departments,
    categories,
    localRules: [],
    fields: [],
    versionLog: [
      {
        id: 'VER-BASELINE',
        versionName: 'V0-BASELINE',
        versionNumber: 0,
        timestamp: nowIso,
        status: 'ACTIVE',
        isCurrent: true,
        contentHash,
        rowCounts: {
          departments: departments.length,
          categories: categories.length,
          localRules: 0,
          fields: 0,
        },
        errorDetails: null,
      },
    ],
    lastReevaluationSummary: null,
  };
}

function loadClientPolicyState(seedCategories?: CategoryMasterRow[]): ClientPolicyStoreState {
  if (typeof window !== 'undefined') {
    try {
      const raw = window.localStorage.getItem(STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as ClientPolicyStoreState;
        if (parsed && parsed.activeVersion && Array.isArray(parsed.categories)) {
          return parsed;
        }
      }
    } catch {
      // Ignore corrupt localStorage and re-seed baseline
    }
  }
  const seeded = buildBaselineState(seedCategories);
  saveClientPolicyState(seeded);
  return seeded;
}

function saveClientPolicyState(state: ClientPolicyStoreState): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  } catch {
    // Ignore storage quota errors
  }
}

export function isBlockedPolicyCasesName(filename?: string | null): boolean {
  if (!filename) return false;
  return filename.trim().toLowerCase().includes('policy_cases');
}

function hasBlockedPolicyCasesHeaders(headers: string[]): boolean {
  const lower = new Set(headers.map((h) => h.trim().toLowerCase()));
  if (lower.has('case_id') || lower.has('grievance_id')) return true;
  if (lower.has('submitted_at') && (lower.has('raw_text') || lower.has('description'))) {
    return true;
  }
  return false;
}

function parseCsvTextStrict(
  fileLabel: string,
  rawText: string
): {
  headers: string[];
  headerMap: Map<string, string>;
  rows: Array<{ rowNumber: number; record: Record<string, string> }>;
} {
  const cleanText = rawText.replace(/^\uFEFF/, '');
  if (!cleanText.trim()) {
    throw {
      file: fileLabel,
      row: 1,
      reason: `File "${fileLabel}" is empty.`,
    } satisfies PolicyValidationErrorDetail;
  }

  const headerRes = Papa.parse<string[]>(cleanText, {
    header: false,
    preview: 1,
    skipEmptyLines: true,
  });

  if (headerRes.errors && headerRes.errors.length > 0 && !headerRes.data?.[0]?.length) {
    const firstErr = headerRes.errors[0];
    throw {
      file: fileLabel,
      row: (firstErr.row ?? 0) + 1,
      reason: `CSV syntax error in "${fileLabel}": ${firstErr.message}`,
    } satisfies PolicyValidationErrorDetail;
  }

  const capturedHeaders = (headerRes.data?.[0] ?? []).map((h) =>
    String(h ?? '').replace(/^\uFEFF/, '').trim()
  );

  if (capturedHeaders.length === 0) {
    throw {
      file: fileLabel,
      row: 1,
      reason: `No header row detected in "${fileLabel}".`,
    } satisfies PolicyValidationErrorDetail;
  }

  if (hasBlockedPolicyCasesHeaders(capturedHeaders)) {
    throw {
      file: fileLabel,
      row: 1,
      reason: `Blocked: "${fileLabel}" matches policy_cases test-case schema and cannot be imported as policy configuration.`,
    } satisfies PolicyValidationErrorDetail;
  }

  const dataRes = Papa.parse<Record<string, unknown>>(cleanText, {
    header: true,
    skipEmptyLines: 'greedy',
    transformHeader: (h) => String(h ?? '').replace(/^\uFEFF/, '').trim(),
  });

  const nonEmptyErrors = (dataRes.errors ?? []).filter(
    (e) => e.code !== 'TooFewFields' || !String(e.message || '').includes('empty')
  );
  if (nonEmptyErrors.length > 0) {
    const firstErr = nonEmptyErrors[0];
    throw {
      file: fileLabel,
      row: typeof firstErr.row === 'number' ? firstErr.row + 2 : 1,
      reason: `Malformed CSV in "${fileLabel}": ${firstErr.message}`,
    } satisfies PolicyValidationErrorDetail;
  }

  const headerMap = new Map<string, string>();
  for (const h of capturedHeaders) {
    headerMap.set(h.toLowerCase(), h);
  }

  const rows = (dataRes.data ?? [])
    .filter((rec) =>
      Object.values(rec).some((v) => v !== undefined && v !== null && String(v).trim() !== '')
    )
    .map((rec, idx) => {
      const normalizedRec: Record<string, string> = {};
      for (const h of capturedHeaders) {
        normalizedRec[h.toLowerCase()] =
          rec[h] !== undefined && rec[h] !== null ? String(rec[h]).trim() : '';
      }
      return {
        rowNumber: idx + 2,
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

function parseEscalationHoursSpec(
  raw: string,
  file: string,
  row: number,
  columnName = 'escalation_hours'
): {
  spec: string | null;
  primaryHours: number | null;
  supervisorHours: number;
  seniorHours: number;
} {
  if (!raw || !raw.trim()) {
    return { spec: null, primaryHours: null, supervisorHours: 24, seniorHours: 12 };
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
    return { spec: `${sup}|${sen}`, primaryHours: sup, supervisorHours: sup, seniorHours: sen };
  }
  const single = parseStrictPositiveNumber(trimmed, true, file, row, columnName) as number;
  return { spec: String(single), primaryHours: single, supervisorHours: single, seniorHours: 12 };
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

function validateSingleFieldValue(value: unknown, fieldSchema?: PolicyFieldSchema): string | null {
  if (!fieldSchema) return null;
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
    if (fieldSchema.min_value !== null && fieldSchema.min_value !== undefined && value < fieldSchema.min_value) {
      return `Integer ${value} is below minimum ${fieldSchema.min_value}.`;
    }
    if (fieldSchema.max_value !== null && fieldSchema.max_value !== undefined && value > fieldSchema.max_value) {
      return `Integer ${value} exceeds maximum ${fieldSchema.max_value}.`;
    }
    return null;
  }

  if (fType === 'number') {
    if (typeof value !== 'number' || !Number.isFinite(value)) {
      return `Expected finite JSON number (received ${JSON.stringify(value)}).`;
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

  if (typeof value !== 'string') {
    return `Expected non-empty text string (received ${typeof value}).`;
  }
  const trimmed = value.trim();
  if (trimmed.length === 0) {
    return 'Text must be non-empty after trimming.';
  }
  if (fieldSchema.min_length !== null && fieldSchema.min_length !== undefined && trimmed.length < fieldSchema.min_length) {
    return `Text length ${trimmed.length} is shorter than min_length ${fieldSchema.min_length}.`;
  }
  if (fieldSchema.max_length !== null && fieldSchema.max_length !== undefined && trimmed.length > fieldSchema.max_length) {
    return `Text length ${trimmed.length} exceeds max_length ${fieldSchema.max_length}.`;
  }
  return null;
}

function parseAndValidateAnswersJsonClient(params: {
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
        answersParseError = err instanceof Error ? `Invalid answers_json: ${err.message}` : 'Invalid answers_json JSON.';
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
    if (!hasProp || val === undefined || val === null || val === '') {
      missingFields.push(reqId);
      continue;
    }
    const reason = validateSingleFieldValue(val, schemaById.get(reqId));
    if (reason) invalidFields.push({ field: reqId, value: val, reason });
  }

  for (const [key, val] of Object.entries(answersParsed)) {
    if (checkedKeys.has(key)) continue;
    if (val === undefined || val === null || val === '') continue;
    const schema = schemaById.get(key);
    if (!schema) continue;
    const reason = validateSingleFieldValue(val, schema);
    if (reason) invalidFields.push({ field: key, value: val, reason });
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

export function getClientPolicyStatus(seedCategories?: CategoryMasterRow[]): PolicyLabStatusResponse {
  const st = loadClientPolicyState(seedCategories);
  return {
    activeVersion: st.activeVersion,
    activeVersionNumber: st.activeVersionNumber,
    activeTimestamp: st.activeTimestamp,
    contentHash: st.contentHash,
    rowCounts: {
      departments: st.departments.length,
      categories: st.categories.length,
      localRules: st.localRules.length,
      fields: st.fields.length,
    },
    departments: st.departments,
    categories: st.categories,
    localRules: st.localRules,
    fields: st.fields,
    versionLog: st.versionLog,
    historicalCount: 800,
    lastReevaluationSummary: st.lastReevaluationSummary,
  };
}

export function evaluateClientEffectivePolicy(
  params: {
    categoryId: string;
    taluka: string;
    confidence?: number;
    answersJson?: unknown;
  },
  seedCategories?: CategoryMasterRow[]
): EffectivePolicyResolution {
  const st = loadClientPolicyState(seedCategories);
  const cleanCatId = String(params.categoryId || '').trim();
  const cleanTaluka = String(params.taluka || DEFAULT_LOCATION_NAME).trim();
  const confidence = params.confidence ?? 0.9;

  const masterCat = st.categories.find((c) => c.category_id === cleanCatId) ?? st.categories[0];
  if (!masterCat) {
    throw new Error(`Category '${cleanCatId}' not found in active policy snapshot '${st.activeVersion}'.`);
  }

  const versionNumber = st.activeVersionNumber;
  const localRule = st.localRules.find(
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

  const matchedDept =
    st.departments.find((d) => d.department_id === effectiveDepartmentId) ??
    st.departments.find((d) => d.department_name.toLowerCase() === masterCat.department.toLowerCase()) ??
    st.departments[0];

  const effectiveDepartmentName = matchedDept?.department_name || masterCat.department;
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

  const rawEvidenceMode: EvidenceMode =
    localRule?.evidence_mode && localRule.evidence_mode !== 'none'
      ? localRule.evidence_mode
      : localRule?.evidence_mode === 'none'
      ? 'none'
      : masterCat.evidence_mode ?? 'none';

  const evidenceEnforced = versionNumber >= 3 && rawEvidenceMode !== 'none';
  const evidenceMode: EvidenceMode = versionNumber >= 3 ? rawEvidenceMode : 'none';

  const masterSensitive = parsePolicyBoolean(masterCat.sensitive) === true;
  const masterIdentityHiding = parsePolicyBoolean(masterCat.identity_hiding) === true;
  const masterAutoRes = parsePolicyBoolean(masterCat.auto_resolution_allowed);
  const effectiveMasterAutoRes = masterAutoRes === null ? true : masterAutoRes;
  const localReqReview = parsePolicyBoolean(localRule?.require_review);
  const localAutoRes = parsePolicyBoolean(localRule?.auto_resolution_allowed);

  const hrEval = evaluateHumanReviewRequirement({
    sensitive: masterSensitive,
    identityHiding: masterIdentityHiding,
    autoResolutionAllowed: effectiveMasterAutoRes,
    localRequireReview: localReqReview,
    localAutoResolutionAllowed: localAutoRes,
    taluka: cleanTaluka,
    confidence,
  });

  const lockReasons = hrEval.reasons;
  const forceHumanReview = hrEval.requiresHumanReview;
  const mustMaskIdentity = masterSensitive || masterIdentityHiding;
  const routingMode: RoutingMode = forceHumanReview ? 'HUMAN_REVIEW' : 'AUTO_DISPATCH';
  const statusOnIntake: 'Human Review' | 'Open' = forceHumanReview ? 'Human Review' : 'Open';

  const applicableFields = st.fields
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

  const reqSet = new Set<string>();
  const requiredFieldIds: string[] = [];
  for (const id of [
    ...splitPipeList(masterCat.required_fields),
    ...splitPipeList(localRule?.required_fields),
    ...applicableFields.filter((f) => f.required).map((f) => f.field_id),
  ]) {
    if (!reqSet.has(id)) {
      reqSet.add(id);
      requiredFieldIds.push(id);
    }
  }

  const fieldValidation = parseAndValidateAnswersJsonClient({
    rawAnswers: params.answersJson,
    allFields: st.fields,
    applicableFields,
    requiredFieldIds,
  });

  const safeTaluka = (NANDED_TALUKAS.includes(cleanTaluka as TalukaName)
    ? cleanTaluka
    : DEFAULT_LOCATION_NAME) as TalukaName;
  const talukaSlug = safeTaluka.toLowerCase().replace(/[^a-z0-9]+/g, '-');

  return {
    categoryId: masterCat.category_id,
    categoryName: masterCat.category_name,
    taluka: cleanTaluka,
    activeVersion: st.activeVersion,
    versionNumber,
    baseDepartmentId: masterCat.department_id,
    baseDepartmentName: masterCat.department,
    baseSlaDays: masterCat.sla_days,
    effectiveDepartmentId,
    effectiveDepartmentName,
    effectiveSlaDays,
    effectiveEscalationHours: localRule?.escalation_hours ?? matchedDept?.escalation_hours ?? supervisorEscalationHours,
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
      localAutoRes === false ? false : effectiveMasterAutoRes,
    localRequireReview: localReqReview,
    forceHumanReview,
    routingMode,
    statusOnIntake,
    lockReasons,
    policyRuleApplied: forceHumanReview
      ? `[${st.activeVersion}] FORCE_HUMAN_REVIEW (${lockReasons.join(', ')})`
      : `[${st.activeVersion}] AUTO_DISPATCH_OPEN (sla_days=${effectiveSlaDays}, confidence=${confidence})`,
    assignedOfficer: matchedDept?.officer_name || `${effectiveDepartmentName} Duty Officer`,
    officerEmail: matchedDept?.officer_email || `${talukaSlug}.nodal@nanded.gov.in`,
    officerPhone: matchedDept?.officer_phone || '+91 2462 235000',
    supervisorName: matchedDept?.supervisor_name || 'District Collectorate Control',
    supervisorPhone: matchedDept?.supervisor_phone || '+91 2462 235001',
    mockWebhookId: matchedDept?.mock_webhook_id || `wh-${talukaSlug}-${masterCat.category_id.toLowerCase()}`,
    applicableFields,
  };
}

function addCalendarDaysIso(createdAtIso: string, slaDays: number): string {
  const baseMs = Date.parse(createdAtIso);
  const safeBase = Number.isFinite(baseMs) ? baseMs : Date.parse(`${DEMO_REFERENCE_DATE}T09:00:00.000Z`);
  return new Date(safeBase + Math.max(1, slaDays) * 86_400_000).toISOString();
}

export async function validateAndApplyClientPolicySnapshot(params: {
  versionName: string;
  files: {
    department_directory: File;
    grievance_category_master: File;
    local_rules: File;
    fields: File;
  };
  openTickets?: GrievanceTicket[];
  seedCategories?: CategoryMasterRow[];
}): Promise<{
  ok: boolean;
  idempotentReplay?: boolean;
  error?: string;
  validationError?: PolicyValidationErrorDetail;
  versionEntry: PolicyVersionLogEntry;
  reevaluationSummary?: PolicyReevaluationSummary;
  policyStatus: PolicyLabStatusResponse;
}> {
  const st = loadClientPolicyState(params.seedCategories);
  const cleanVersion = (params.versionName || '').trim() || 'V1';
  const nowIso = new Date().toISOString();

  const rowCounts: PolicyRowCounts = {
    departments: 0,
    categories: 0,
    localRules: 0,
    fields: 0,
  };

  const buildRejectedOutcome = (err: PolicyValidationErrorDetail) => {
    const rejectedEntry: PolicyVersionLogEntry = {
      id: `VER-${Date.now()}-${Math.floor(100 + Math.random() * 900)}`,
      versionName: cleanVersion,
      timestamp: nowIso,
      status: 'REJECTED',
      isCurrent: false,
      contentHash: computeDeterministicHash(`${cleanVersion}|${err.file}|${err.row}|${err.reason}`),
      rowCounts,
      errorDetails: err,
    };
    st.versionLog.unshift(rejectedEntry);
    if (st.versionLog.length > 60) st.versionLog.length = 60;
    saveClientPolicyState(st);

    return {
      ok: false,
      error: `${err.file} row ${err.row}: ${err.reason}`,
      validationError: err,
      versionEntry: rejectedEntry,
      policyStatus: getClientPolicyStatus(params.seedCategories),
    };
  };

  try {
    const fileEntries = [
      params.files.department_directory,
      params.files.grievance_category_master,
      params.files.local_rules,
      params.files.fields,
    ];
    for (const f of fileEntries) {
      if (isBlockedPolicyCasesName(f.name)) {
        return buildRejectedOutcome({
          file: f.name,
          row: 1,
          reason: 'policy_cases.csv is strictly blocked from policy snapshot or history import.',
        });
      }
    }

    const [deptText, catText, rulesText, fieldsText] = await Promise.all([
      params.files.department_directory.text(),
      params.files.grievance_category_master.text(),
      params.files.local_rules.text(),
      params.files.fields.text(),
    ]);

    const parsedDept = parseCsvTextStrict('department_directory.csv', deptText);
    const parsedCat = parseCsvTextStrict('grievance_category_master.csv', catText);
    const parsedRules = parseCsvTextStrict('local_rules.csv', rulesText);
    const parsedFields = parseCsvTextStrict('fields.csv', fieldsText);

    rowCounts.departments = parsedDept.rows.length;
    rowCounts.categories = parsedCat.rows.length;
    rowCounts.localRules = parsedRules.rows.length;
    rowCounts.fields = parsedFields.rows.length;

    // 1. department_directory.csv
    if (!hasAnyHeader(parsedDept.headerMap, ['department_id'])) {
      throw { file: 'department_directory.csv', row: 1, reason: 'Missing required header column "department_id".' };
    }
    if (!hasAnyHeader(parsedDept.headerMap, ['department_name', 'department', 'name'])) {
      throw { file: 'department_directory.csv', row: 1, reason: 'Missing required header column "department_name" or "department".' };
    }
    if (parsedDept.rows.length === 0) {
      throw { file: 'department_directory.csv', row: 1, reason: 'department_directory.csv must contain at least one department row.' };
    }

    const departments: DepartmentDirectoryEntry[] = [];
    const deptById = new Map<string, DepartmentDirectoryEntry>();
    const deptIdByName = new Map<string, string>();

    for (const { rowNumber, record } of parsedDept.rows) {
      const departmentId = pickField(record, ['department_id']);
      if (!departmentId) {
        throw { file: 'department_directory.csv', row: rowNumber, reason: 'Missing required "department_id".' };
      }
      if (deptById.has(departmentId)) {
        throw { file: 'department_directory.csv', row: rowNumber, key: departmentId, reason: `Duplicate department_id "${departmentId}".` };
      }
      const deptName = pickField(record, ['department_name', 'department', 'name']);
      if (!deptName) {
        throw { file: 'department_directory.csv', row: rowNumber, key: departmentId, reason: `Missing required department name for department_id "${departmentId}".` };
      }
      const rawOfficerName = pickField(record, ['officer_name', 'duty_officer', 'nodal_officer', 'default_assignee']);
      const officerName = rawOfficerName || `${deptName} Duty Officer`;

      const rawWebhookId = pickField(record, ['mock_webhook_id', 'webhook_id']);
      if (rawWebhookId && !/^[A-Za-z0-9_.:/-]+$/.test(rawWebhookId)) {
        throw { file: 'department_directory.csv', row: rowNumber, key: departmentId, reason: `Invalid mock_webhook_id "${rawWebhookId}" for department_id "${departmentId}".` };
      }
      const mockWebhookId =
        rawWebhookId || `wh-${departmentId.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`;

      const officerEmail = pickField(record, ['officer_email', 'contact_email_demo', 'email']);
      if (officerEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(officerEmail)) {
        throw { file: 'department_directory.csv', row: rowNumber, key: departmentId, reason: `Invalid officer_email format "${officerEmail}" for department_id "${departmentId}".` };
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
      if (rawSla) parseStrictPositiveNumber(rawSla, false, 'department_directory.csv', rowNumber, 'sla_days');
      const parsedEsc = parseEscalationHoursSpec(pickField(record, ['escalation_hours']), 'department_directory.csv', rowNumber, 'escalation_hours');

      const entry: DepartmentDirectoryEntry = {
        department_id: departmentId,
        department_name: deptName,
        taluka: pickField(record, ['taluka', 'jurisdiction_mapping']) || 'ALL',
        officer_name: officerName,
        officer_email: officerEmail || `${departmentId.toLowerCase().replace(/[^a-z0-9]+/g, '')}@nanded.gov.in`,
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

    // 2. grievance_category_master.csv
    if (!hasAnyHeader(parsedCat.headerMap, ['category_id', 'id'])) {
      throw { file: 'grievance_category_master.csv', row: 1, reason: 'Missing required header column "category_id".' };
    }
    if (!hasAnyHeader(parsedCat.headerMap, ['category_name', 'name', 'category'])) {
      throw { file: 'grievance_category_master.csv', row: 1, reason: 'Missing required header column "category_name" (or category/name).' };
    }
    if (!hasAnyHeader(parsedCat.headerMap, ['department_id', 'responsible_department_id', 'department', 'responsible_department'])) {
      throw { file: 'grievance_category_master.csv', row: 1, reason: 'Missing required header column "department_id".' };
    }
    for (const reqCol of ['sla_days', 'sensitive', 'identity_hiding', 'auto_resolution_allowed']) {
      if (!hasAnyHeader(parsedCat.headerMap, [reqCol])) {
        throw { file: 'grievance_category_master.csv', row: 1, reason: `Missing required header column "${reqCol}".` };
      }
    }
    if (parsedCat.rows.length === 0) {
      throw { file: 'grievance_category_master.csv', row: 1, reason: 'grievance_category_master.csv must contain at least one category row.' };
    }

    const categories: PolicyCategoryEntry[] = [];
    const catById = new Map<string, PolicyCategoryEntry>();

    for (const { rowNumber, record } of parsedCat.rows) {
      const categoryId = pickField(record, ['category_id', 'id']);
      if (!categoryId) {
        throw { file: 'grievance_category_master.csv', row: rowNumber, reason: 'Missing required "category_id".' };
      }
      if (catById.has(categoryId)) {
        throw { file: 'grievance_category_master.csv', row: rowNumber, key: categoryId, reason: `Duplicate category_id "${categoryId}".` };
      }
      const catNameMain = pickField(record, ['category_name', 'name']);
      const catMain = pickField(record, ['category']);
      const catSub = pickField(record, ['subcategory']);
      const categoryName = catNameMain || (catMain && catSub ? `${catMain} — ${catSub}` : catMain || catSub);
      if (!categoryName) {
        throw { file: 'grievance_category_master.csv', row: rowNumber, key: categoryId, reason: `Missing category_name for category_id "${categoryId}".` };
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
        throw { file: 'grievance_category_master.csv', row: rowNumber, key: categoryId, reason: `Broken department_id reference "${brokenVal}" for category "${categoryId}". Not present in department_directory.csv.` };
      }
      const slaDays = parseStrictPositiveNumber(pickField(record, ['sla_days']), true, 'grievance_category_master.csv', rowNumber, 'sla_days') as number;
      const parsedEsc = parseEscalationHoursSpec(pickField(record, ['escalation_hours']), 'grievance_category_master.csv', rowNumber, 'escalation_hours');
      const evidenceMode = parseEvidenceMode(pickField(record, ['evidence_mode']), 'grievance_category_master.csv', rowNumber, 'evidence_mode');
      const requiredFieldsRaw = pickField(record, ['required_fields']);
      const sensitive = parseStrictCsvBoolean(pickField(record, ['sensitive']), true, 'grievance_category_master.csv', rowNumber, 'sensitive') as boolean;
      const identityHiding = parseStrictCsvBoolean(pickField(record, ['identity_hiding']), true, 'grievance_category_master.csv', rowNumber, 'identity_hiding') as boolean;
      const autoResolutionAllowed = parseStrictCsvBoolean(pickField(record, ['auto_resolution_allowed']), true, 'grievance_category_master.csv', rowNumber, 'auto_resolution_allowed') as boolean;

      if ((sensitive || identityHiding) && autoResolutionAllowed) {
        throw {
          file: 'grievance_category_master.csv',
          row: rowNumber,
          key: categoryId,
          reason: `Policy violation: protected category "${categoryId}" (sensitive=${sensitive}, identity_hiding=${identityHiding}) cannot set auto_resolution_allowed=True.`,
        };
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

    // 3. local_rules.csv
    if (!hasAnyHeader(parsedRules.headerMap, ['category_id'])) {
      throw { file: 'local_rules.csv', row: 1, reason: 'Missing required header column "category_id".' };
    }
    if (!hasAnyHeader(parsedRules.headerMap, ['taluka'])) {
      throw { file: 'local_rules.csv', row: 1, reason: 'Missing required header column "taluka".' };
    }

    const localRules: LocalPolicyRule[] = [];
    const compositeKeys = new Set<string>();

    for (const { rowNumber, record } of parsedRules.rows) {
      const categoryId = pickField(record, ['category_id']);
      const taluka = pickField(record, ['taluka']);
      if (!categoryId) {
        throw { file: 'local_rules.csv', row: rowNumber, reason: 'Missing required "category_id".' };
      }
      if (!taluka) {
        throw { file: 'local_rules.csv', row: rowNumber, key: categoryId, reason: `Missing required "taluka" for category_id "${categoryId}".` };
      }
      const compositeKey = `${categoryId}::${taluka.toLowerCase()}`;
      if (compositeKeys.has(compositeKey)) {
        throw { file: 'local_rules.csv', row: rowNumber, key: `${categoryId}+${taluka}`, reason: `Duplicate composite key (category_id="${categoryId}", taluka="${taluka}").` };
      }
      compositeKeys.add(compositeKey);

      const masterCat = catById.get(categoryId);
      if (!masterCat) {
        throw { file: 'local_rules.csv', row: rowNumber, key: categoryId, reason: `Broken category_id reference "${categoryId}". Not present in grievance_category_master.csv.` };
      }
      const overrideDeptId = pickField(record, ['department_id', 'override_department_id', 'responsible_department_id']);
      if (overrideDeptId && !deptById.has(overrideDeptId)) {
        throw { file: 'local_rules.csv', row: rowNumber, key: overrideDeptId, reason: `Broken department_id reference "${overrideDeptId}" in local_rules.csv for (${categoryId}, ${taluka}). Not present in department_directory.csv.` };
      }
      const ruleSlaDays = parseStrictPositiveNumber(pickField(record, ['sla_days', 'override_sla_days']), false, 'local_rules.csv', rowNumber, 'sla_days');
      const parsedRuleEsc = parseEscalationHoursSpec(pickField(record, ['escalation_hours']), 'local_rules.csv', rowNumber, 'escalation_hours');
      const ruleEvidenceMode = parseEvidenceMode(pickField(record, ['evidence_mode']), 'local_rules.csv', rowNumber, 'evidence_mode');
      const ruleRequiredFields = pickField(record, ['required_fields']);
      const requireReview = parseStrictCsvBoolean(pickField(record, ['require_review']), false, 'local_rules.csv', rowNumber, 'require_review');
      const ruleAutoRes = parseStrictCsvBoolean(pickField(record, ['auto_resolution_allowed']), false, 'local_rules.csv', rowNumber, 'auto_resolution_allowed');

      if ((masterCat.sensitive || masterCat.identity_hiding) && ruleAutoRes === true) {
        throw {
          file: 'local_rules.csv',
          row: rowNumber,
          key: `${categoryId}+${taluka}`,
          reason: `Policy violation: local rule for (${categoryId}, ${taluka}) cannot set auto_resolution_allowed=True on protected category "${categoryId}".`,
        };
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

    // 4. fields.csv (required headers: field_id, prompt, type, constraint)
    for (const reqHeader of ['field_id', 'prompt', 'type', 'constraint'] as const) {
      if (!parsedFields.headerMap.has(reqHeader)) {
        throw {
          file: 'fields.csv',
          row: 1,
          reason: `Missing required header column "${reqHeader}". Expected headers: field_id, prompt, type, constraint.`,
        };
      }
    }

    const fields: PolicyFieldSchema[] = [];
    const fieldById = new Set<string>();

    for (const { rowNumber, record } of parsedFields.rows) {
      const fieldId = pickField(record, ['field_id']);
      if (!fieldId) {
        throw { file: 'fields.csv', row: rowNumber, reason: 'Missing required "field_id".' };
      }
      if (fieldById.has(fieldId)) {
        throw { file: 'fields.csv', row: rowNumber, key: fieldId, reason: `Duplicate field_id "${fieldId}".` };
      }
      fieldById.add(fieldId);

      const promptText = pickField(record, ['prompt', 'field_name', 'name', 'label']);
      const fieldName = promptText || fieldId;
      const rawType = pickField(record, ['type', 'field_type']);
      const normalizedType = rawType.toLowerCase();
      if (!rawType || !ALLOWED_FIELD_TYPES.has(normalizedType)) {
        throw { file: 'fields.csv', row: rowNumber, key: fieldId, reason: `Invalid field_type "${rawType}" for field_id "${fieldId}". Allowed types: text, integer, boolean, enum, number, date, phone, email, file, location.` };
      }
      const fCategoryId = pickField(record, ['category_id']);
      if (fCategoryId && fCategoryId.toUpperCase() !== 'ALL' && fCategoryId !== '*' && !catById.has(fCategoryId)) {
        throw { file: 'fields.csv', row: rowNumber, key: fieldId, reason: `Broken category_id reference "${fCategoryId}" in fields.csv for field_id "${fieldId}".` };
      }
      const fDepartmentId = pickField(record, ['department_id']);
      if (fDepartmentId && fDepartmentId.toUpperCase() !== 'ALL' && fDepartmentId !== '*' && !deptById.has(fDepartmentId)) {
        throw { file: 'fields.csv', row: rowNumber, key: fieldId, reason: `Broken department_id reference "${fDepartmentId}" in fields.csv for field_id "${fieldId}".` };
      }

      const fRequired = parseStrictCsvBoolean(pickField(record, ['required', 'is_required']), false, 'fields.csv', rowNumber, 'required') ?? false;
      const fSensitive = parseStrictCsvBoolean(pickField(record, ['sensitive', 'is_sensitive']), false, 'fields.csv', rowNumber, 'sensitive') ?? false;
      const fPii = parseStrictCsvBoolean(pickField(record, ['pii', 'is_pii']), false, 'fields.csv', rowNumber, 'pii') ?? false;
      const fVisible = parseStrictCsvBoolean(pickField(record, ['visible', 'enabled']), false, 'fields.csv', rowNumber, 'visible') ?? true;

      const fMinLen = parseOptionalNonNegInt(pickField(record, ['min_length']), 'fields.csv', rowNumber, 'min_length', false);
      const fMaxLen = parseOptionalNonNegInt(pickField(record, ['max_length']), 'fields.csv', rowNumber, 'max_length', true);
      if (fMinLen !== null && fMaxLen !== null && fMinLen > fMaxLen) {
        throw { file: 'fields.csv', row: rowNumber, key: fieldId, reason: `Invalid length constraints for field_id "${fieldId}": min_length (${fMinLen}) exceeds max_length (${fMaxLen}).` };
      }
      const fDisplayOrder = parseOptionalNonNegInt(pickField(record, ['display_order', 'order']), 'fields.csv', rowNumber, 'display_order', false);
      const fSlaDays = parseStrictPositiveNumber(pickField(record, ['sla_days']), false, 'fields.csv', rowNumber, 'sla_days');
      const fEscParsed = parseEscalationHoursSpec(pickField(record, ['escalation_hours']), 'fields.csv', rowNumber, 'escalation_hours');

      const rawOptions = pickField(record, ['options', 'enum_values', 'choices', 'allowed_values']);
      const rawConstraint = pickField(record, ['constraint', 'constraints', 'range', 'validation']);
      let fMinValue = parseOptionalNumericBound(pickField(record, ['min_value', 'min']), 'fields.csv', rowNumber, 'min_value');
      let fMaxValue = parseOptionalNumericBound(pickField(record, ['max_value', 'max']), 'fields.csv', rowNumber, 'max_value');

      const isIntegerField = normalizedType === 'integer' || normalizedType === 'int';
      if (isIntegerField) {
        const rangeText = rawConstraint || rawOptions;
        if (rangeText) {
          const rangeMatch = rangeText.match(/^(-?\d+)\s*\.\.\s*(-?\d+)$/);
          if (rangeMatch) {
            const parsedRange = parseIntegerRangeFromConstraint(rangeText, 'fields.csv', rowNumber, fieldId);
            if (fMinValue === null) fMinValue = parsedRange.minValue;
            if (fMaxValue === null) fMaxValue = parsedRange.maxValue;
          } else if (rawConstraint && !/^\d+$/.test(rawConstraint)) {
            throw { file: 'fields.csv', row: rowNumber, key: fieldId, reason: `Invalid integer constraint "${rawConstraint}" for field_id "${fieldId}" (expected inclusive range "a..b").` };
          }
        }
      }
      if (fMinValue !== null && fMaxValue !== null && fMinValue > fMaxValue) {
        throw { file: 'fields.csv', row: rowNumber, key: fieldId, reason: `Invalid numeric range for field_id "${fieldId}": min_value (${fMinValue}) exceeds max_value (${fMaxValue}).` };
      }
      const effectiveOptions = rawOptions || (!isIntegerField && rawConstraint.includes('|') ? rawConstraint : '');
      if (normalizedType === 'enum' && splitPipeList(effectiveOptions).length === 0) {
        throw { file: 'fields.csv', row: rowNumber, key: fieldId, reason: `Enum field_id "${fieldId}" must define "|" separated choices in options/constraint.` };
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

    // 5. Cross-check required_fields foreign keys
    for (const cat of categories) {
      for (const reqFieldId of splitPipeList(cat.required_fields)) {
        if (!fieldById.has(reqFieldId)) {
          throw { file: 'grievance_category_master.csv', row: 1, key: cat.category_id, reason: `Broken required_fields reference "${reqFieldId}" on category "${cat.category_id}". Not present in fields.csv.` };
        }
      }
    }
    for (const lr of localRules) {
      for (const reqFieldId of splitPipeList(lr.required_fields)) {
        if (!fieldById.has(reqFieldId)) {
          throw { file: 'local_rules.csv', row: 1, key: `${lr.category_id}+${lr.taluka}`, reason: `Broken required_fields reference "${reqFieldId}" on local rule (${lr.category_id}, ${lr.taluka}). Not present in fields.csv.` };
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

    const contentHash = computeDeterministicHash({ departments, categories, localRules, fields });

    // Idempotency check
    if (st.activeVersion === cleanVersion && st.contentHash === contentHash) {
      const currentEntry = st.versionLog.find((v) => v.isCurrent) ?? {
        id: `VER-${contentHash}`,
        versionName: cleanVersion,
        versionNumber: snapVersionNum,
        timestamp: st.activeTimestamp,
        status: 'ACTIVE' as const,
        isCurrent: true,
        contentHash,
        rowCounts,
        errorDetails: null,
        idempotentReplay: true,
        reevaluationSummary: st.lastReevaluationSummary,
      };
      return {
        ok: true,
        idempotentReplay: true,
        versionEntry: { ...currentEntry, idempotentReplay: true },
        reevaluationSummary: currentEntry.reevaluationSummary ?? st.lastReevaluationSummary ?? undefined,
        policyStatus: getClientPolicyStatus(params.seedCategories),
      };
    }

    const fromVersion = st.activeVersion;
    st.activeVersion = cleanVersion;
    st.activeVersionNumber = snapVersionNum;
    st.activeTimestamp = nowIso;
    st.contentHash = contentHash;
    st.departments = departments;
    st.categories = categories;
    st.localRules = localRules;
    st.fields = fields;
    for (const v of st.versionLog) v.isCurrent = false;
    saveClientPolicyState(st);

    // Re-evaluate open tickets cleanly against DEMO_REFERENCE_DATE
    const openList = (params.openTickets ?? []).filter((t) => !isResolvedStatus(t.status));
    const demoMs = Date.parse(`${DEMO_REFERENCE_DATE}T23:59:59.000Z`);
    const diffs: PolicyCaseReevaluationDiff[] = [];
    let changedCasesCount = 0;
    let overdueCasesCount = 0;
    let humanInterventionCount = 0;

    for (const tk of openList) {
      const catId = tk.categoryId || 'C001';
      const eff = evaluateClientEffectivePolicy({
        categoryId: catId,
        taluka: tk.taluka,
        confidence: tk.aiConfidence,
        answersJson: tk.answersJson ?? {},
      });
      const dueDate = addCalendarDaysIso(tk.createdAt, eff.effectiveSlaDays);
      const isOverdue = Date.parse(dueDate) < demoMs;
      if (isOverdue) overdueCasesCount += 1;

      const beforeDept = String(tk.department);
      const beforeSla = tk.slaDays ?? 5;
      const beforeDue = tk.slaDeadline;
      const beforeReview = tk.routingMode === 'HUMAN_REVIEW' || tk.status === 'Human Review';
      const beforeEvidence = tk.evidenceMode ?? 'none';
      const beforeEscHours = tk.escalationHoursSpec ?? '24|12';
      const beforeLevel = tk.escalationLevel ?? 0;

      const afterLevel = eff.versionNumber >= 4 && isOverdue && beforeLevel < 2 ? beforeLevel + 1 : beforeLevel;
      const afterIntervention = eff.versionNumber >= 4 && isOverdue && beforeLevel >= 2 ? true : Boolean(tk.needsHumanIntervention);
      if (afterIntervention) humanInterventionCount += 1;

      const changedFields: string[] = [];
      if (beforeDept !== eff.effectiveDepartmentName) changedFields.push('department');
      if (beforeSla !== eff.effectiveSlaDays || beforeDue.slice(0, 10) !== dueDate.slice(0, 10)) changedFields.push('sla_due_date');
      if (beforeReview !== eff.forceHumanReview) changedFields.push('review_flag');
      if (beforeEvidence !== eff.evidenceMode) changedFields.push('evidence_mode');
      if (beforeEscHours !== eff.escalationHoursSpec) changedFields.push('escalation_hours');
      if (changedFields.length > 0) changedCasesCount += 1;

      diffs.push({
        grievanceId: tk.id,
        title: tk.title,
        taluka: tk.taluka,
        categoryId: catId,
        originalCreatedAt: tk.createdAt,
        statusBefore: tk.status,
        statusAfter: eff.forceHumanReview ? 'Human Review' : tk.status,
        isOverdue,
        changedFields,
        department: { before: beforeDept, after: eff.effectiveDepartmentName },
        departmentId: { before: 'D001', after: eff.effectiveDepartmentId },
        slaDays: { before: beforeSla, after: eff.effectiveSlaDays },
        dueDate: { before: beforeDue, after: dueDate },
        reviewFlag: { before: beforeReview, after: eff.forceHumanReview },
        missingFields: { before: tk.missingFields ?? [], after: eff.fieldValidation?.missingFields ?? [] },
        invalidFields: { before: tk.invalidFields ?? [], after: eff.fieldValidation?.invalidFields ?? [] },
        evidenceMode: { before: beforeEvidence, after: eff.evidenceMode },
        escalationHours: { before: beforeEscHours, after: eff.escalationHoursSpec },
        escalationLevel: { before: beforeLevel, after: afterLevel },
        needsHumanIntervention: { before: Boolean(tk.needsHumanIntervention), after: afterIntervention },
      });
    }

    const reevaluationSummary: PolicyReevaluationSummary = {
      demoDate: DEMO_REFERENCE_DATE,
      evaluatedAt: nowIso,
      fromVersion,
      toVersion: cleanVersion,
      totalOpenCases: openList.length,
      changedCasesCount,
      overdueCasesCount,
      humanInterventionCount,
      diffs,
    };

    const activeEntry: PolicyVersionLogEntry = {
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
    st.lastReevaluationSummary = reevaluationSummary;
    st.versionLog.unshift(activeEntry);
    if (st.versionLog.length > 60) st.versionLog.length = 60;
    saveClientPolicyState(st);

    return {
      ok: true,
      idempotentReplay: false,
      versionEntry: activeEntry,
      reevaluationSummary,
      policyStatus: getClientPolicyStatus(params.seedCategories),
    };
  } catch (err) {
    const detail: PolicyValidationErrorDetail =
      err &&
      typeof err === 'object' &&
      'file' in err &&
      'row' in err &&
      'reason' in err
        ? (err as PolicyValidationErrorDetail)
        : {
            file: 'snapshot',
            row: 1,
            reason: err instanceof Error ? err.message : 'Invalid policy CSV snapshot.',
          };
    return buildRejectedOutcome(detail);
  }
}

export function resetClientPolicyToBaseline(params?: {
  seedCategories?: CategoryMasterRow[];
}): {
  ok: true;
  idempotentReplay: false;
  versionEntry: PolicyVersionLogEntry;
  reevaluationSummary: PolicyReevaluationSummary;
  policyStatus: PolicyLabStatusResponse;
} {
  const prev = loadClientPolicyState(params?.seedCategories);
  const nowIso = new Date().toISOString();

  // Preserve original seeded departments & categories when available; always clear local rules & dynamic fields.
  const baseline = buildBaselineState(params?.seedCategories);
  const departments =
    prev.departments.length > 0 ? prev.departments : baseline.departments;
  const categories =
    prev.categories.length > 0 ? prev.categories : baseline.categories;

  const contentHash = computeDeterministicHash({
    departments,
    categories,
    localRules: [],
    fields: [],
  });

  const reevaluationSummary: PolicyReevaluationSummary = {
    demoDate: DEMO_REFERENCE_DATE,
    evaluatedAt: nowIso,
    fromVersion: prev.activeVersion,
    toVersion: 'V0-BASELINE',
    totalOpenCases: 0,
    changedCasesCount: 0,
    overdueCasesCount: 0,
    humanInterventionCount: 0,
    diffs: [],
  };

  const resetEntry: PolicyVersionLogEntry = {
    id: `VER-RESET-${Date.now()}-${Math.floor(100 + Math.random() * 900)}`,
    versionName: 'RESET_TO_V1',
    versionNumber: 0,
    timestamp: nowIso,
    status: 'ACTIVE',
    isCurrent: true,
    contentHash,
    rowCounts: {
      departments: departments.length,
      categories: categories.length,
      localRules: 0,
      fields: 0,
    },
    errorDetails: null,
    reevaluationSummary,
  };

  const updatedLog: PolicyVersionLogEntry[] = [
    resetEntry,
    ...prev.versionLog.map((v) => ({ ...v, isCurrent: false })),
  ].slice(0, 60);

  const nextState: ClientPolicyStoreState = {
    activeVersion: 'V0-BASELINE',
    activeVersionNumber: 0,
    activeTimestamp: nowIso,
    contentHash,
    departments,
    categories,
    localRules: [],
    fields: [],
    versionLog: updatedLog,
    lastReevaluationSummary: reevaluationSummary,
  };
  saveClientPolicyState(nextState);

  return {
    ok: true,
    idempotentReplay: false,
    versionEntry: resetEntry,
    reevaluationSummary,
    policyStatus: getClientPolicyStatus(params?.seedCategories),
  };
}

