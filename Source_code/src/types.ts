export const DEFAULT_LOCATION_NAME =
  'Shri Guru Gobind Singhji Institute of Engineering and Technology' as const;

export const PRELOADED_16_TALUKAS = [
  'Nanded',
  'Ardhapur',
  'Mudkhed',
  'Bhokar',
  'Umri',
  'Loha',
  'Kandhar',
  'Kinwat',
  'Mahur',
  'Hadgaon',
  'Himayatnagar',
  'Biloli',
  'Naigaon',
  'Dharmabad',
  'Degloor',
  'Mukhed',
] as const;

export const NANDED_TALUKAS = [
  ...PRELOADED_16_TALUKAS,
  DEFAULT_LOCATION_NAME,
] as const;

export type Preloaded16TalukaName = (typeof PRELOADED_16_TALUKAS)[number];
export type TalukaName = (typeof NANDED_TALUKAS)[number];

export const DEPARTMENTS = [
  'Water Supply & Sanitation',
  'Public Works & Roads',
  'Electricity & Streetlights',
  'Health & Hygiene',
  'Revenue & Land Records',
  'Agriculture & Irrigation',
] as const;

export type Department = (typeof DEPARTMENTS)[number];

export type IntakeLanguage = 'English' | 'हिंदी' | 'मराठी';

export type TicketStatus =
  | 'Open'
  | 'Human Review'
  | 'In Progress'
  | 'Escalated'
  | 'Resolved'
  | 'RESOLVED'
  | 'AI_AUTO_CLOSED'
  | 'DISPUTED_REOPENED'
  | 'Disputed';

export type TicketPriority = 'Critical' | 'High' | 'Medium' | 'Low';
export type RoutingMode = 'AUTO_DISPATCH' | 'HUMAN_REVIEW';
export type SlaRiskLevel = 'NORMAL' | 'HIGH';

export interface CategoryMasterRow {
  id: string;
  category_name: string;
  department: string;
  sla_days: number;
  sensitive: boolean;
  identity_hiding: boolean;
  auto_resolution_allowed: boolean;
  description?: string | null;
}

export interface HistoricalPrecedent {
  id: string;
  taluka: string;
  locality?: string | null;
  category_id?: string | null;
  department?: string | null;
  clean_description: string;
  resolution_summary?: string | null;
  resolution_hours?: number | null;
  similarity: number;
}

export interface SimulatedDispatch {
  id: string;
  grievance_id: string;
  channel: 'WHATSAPP' | 'EMAIL' | 'WEBHOOK';
  recipient: string;
  subject?: string | null;
  message: string;
  webhook_id?: string | null;
  delivery_status: string;
  payload?: Record<string, unknown>;
  created_at: string;
}

export interface DisputeHistoryItem {
  id: string;
  timestamp: string;
  actor: 'Citizen' | 'CITIZEN' | 'Officer' | 'HUMAN_OFFICER' | 'AI_SYSTEM';
  note: string;
}

export type EvidenceMode = 'none' | 'before_after' | 'officer_note';
export type EscalationRole = 'OFFICER' | 'SUPERVISOR' | 'SENIOR';

export interface DeadlineHistoryItem {
  level: number;
  role: EscalationRole;
  deadline: string;
  reason: string;
  recordedAt: string;
}

export interface InvalidFieldDetail {
  field: string;
  value?: unknown;
  reason: string;
}

export interface DynamicFieldValidationResult {
  answersParsed: Record<string, unknown>;
  answersParseError: string | null;
  requiredFieldIds: string[];
  missingFields: string[];
  invalidFields: InvalidFieldDetail[];
  followUpRequired: boolean;
}

export interface GrievanceTicket {
  id: string;
  title: string;
  description: string;
  citizenName: string;
  citizenPhone: string;
  taluka: TalukaName;
  wardOrVillage: string;
  lat: number;
  lng: number;
  categoryId?: string;
  department: Department | string;
  priority: TicketPriority;
  sentiment?: string;
  status: TicketStatus;
  routingMode?: RoutingMode;
  requiresHumanReview?: boolean;
  requires_human_review?: boolean;
  humanReviewReasons?: string[];
  identityMasked?: boolean;
  identityHiding?: boolean;
  sensitiveFlag?: boolean;
  autoResolutionAllowed?: boolean;
  localRequireReview?: boolean | null;
  promptInjectionFlagged?: boolean;
  fieldVerificationBucket?: 'MATCHED' | 'SUSPICIOUS' | 'UNCERTAIN' | null;
  assignedOfficer: string;
  slaHoursTotal: number;
  slaDays?: number;
  slaDeadline: string;
  slaRisk?: SlaRiskLevel;
  supervisorAlert?: string | null;
  createdAt: string;
  updatedAt: string;
  clusterId?: string;
  reportCount?: number;
  aiSummary: string;
  aiConfidence: number;
  aiActionPlan?: string;
  policyRuleApplied?: string;
  langfuseTraceUrl?: string | null;
  precedentCases?: HistoricalPrecedent[];
  beforePhotoUrl?: string | null;
  afterPhotoUrl?: string | null;
  visionVerificationNote?: string | null;
  citizenConfirmedResolution?: boolean;
  disputeReason?: string;
  disputeHistory: DisputeHistoryItem[];
  resolutionNotes?: string;
  inspectorSignatureUrl?: string | null;
  signatureLedgerToken?: string | null;
  signedByOfficer?: string | null;
  signedOfficerBadgeId?: string | null;
  signatureMethod?: 'canvas' | 'typed_attestation' | null;
  signedAt?: string | null;
  policyVersion?: string;
  answersJson?: Record<string, unknown>;
  missingFields?: string[];
  invalidFields?: InvalidFieldDetail[];
  followUpRequired?: boolean;
  evidenceMode?: EvidenceMode;
  evidenceEnforced?: boolean;
  escalationHoursSpec?: string;
  escalationLevel?: number;
  escalationRole?: EscalationRole;
  escalationTimerDeadline?: string | null;
  deadlineHistory?: DeadlineHistoryItem[];
  needsHumanIntervention?: boolean;
  humanInterventionReason?: string | null;
}

export interface DuplicateCluster {
  id: string;
  title: string;
  taluka: TalukaName;
  department: string;
  ticketIds: string[];
  reportCount?: number;
  rootCauseSummary: string;
  recommendedAction: string;
  severity: TicketPriority;
  mergedStatus: 'Active' | 'Dispatched' | 'Resolved';
  detectedAt: string;
}

export interface AuditLogEntry {
  id: string;
  timestamp: string;
  actor: 'AI_SYSTEM' | 'OFFICER_CMD' | 'HUMAN_OFFICER' | 'CITIZEN_PORTAL' | 'CITIZEN';
  action: string;
  ticketId?: string;
  taluka?: TalukaName | string;
  details: string;
  reasoning?: string;
  policyRuleApplied?: string;
  confidence?: number;
  langfuseTraceUrl?: string;
  latencyMs?: number;
  model?: string;
}

export interface AITraceEvent {
  id: string;
  timestamp: string;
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

export interface TalukaMeta {
  name: TalukaName;
  code: string;
  lat: number;
  lng: number;
  population: string;
  nodalOfficer: string;
  bounds: [number, number][];
}

export interface IntakeParseDraft {
  transcript?: string;
  detected_language: string;
  clean_description: string;
  suggested_category_id: string;
  suggested_category_name: string;
  department: string;
  sla_days: number;
  sensitive: boolean;
  identity_hiding: boolean;
  auto_resolution_allowed: boolean;
  taluka: TalukaName;
  locality: string;
  lat?: number;
  lng?: number;
  locationSource?: 'gps' | 'pin' | 'default';
  urgency: TicketPriority;
  sentiment: string;
  confidence: number;
  missing_info_prompt: string;
  before_vision_summary?: string;
}

export interface BeforePhotoVisionResult {
  issueDetected: boolean;
  summary: string;
  suggestedCategoryId: string;
  suggestedCategoryName: string;
  department: string;
  slaDays: number;
  sensitive: boolean;
  identityHiding: boolean;
  autoResolutionAllowed: boolean;
  urgency: TicketPriority;
  safetyHazard: string;
  confidence: number;
  visualIndicators: string[];
  durationMs: number;
}

export interface IntegrationStatus {
  geminiConfigured: boolean;
  supabaseConfigured: boolean;
  langfuseConfigured: boolean;
  categoryCount: number;
  departmentCount: number;
  historicalCount: number;
  activeGrievanceCount: number;
  activePolicyVersion?: string;
  localRuleCount?: number;
  fieldCount?: number;
  supabaseKeyRole?: string;
  supabaseHealthError?: string | null;
}

export interface DepartmentDirectoryEntry {
  department_id: string;
  department_name: string;
  taluka: string;
  officer_name: string;
  officer_email: string;
  officer_phone: string;
  supervisor_name: string;
  supervisor_phone: string;
  mock_webhook_id: string;
  service_scope?: string | null;
  is_real_contact?: boolean | null;
  escalation_hours?: number | null;
  escalation_hours_spec?: string | null;
}

export interface PolicyCategoryEntry extends CategoryMasterRow {
  category_id: string;
  department_id: string;
  escalation_hours?: number | null;
  escalation_hours_spec?: string | null;
  evidence_mode?: EvidenceMode | null;
  required_fields?: string | null;
}

export interface LocalPolicyRule {
  category_id: string;
  taluka: string;
  department_id?: string | null;
  sla_days?: number | null;
  escalation_hours?: number | null;
  escalation_hours_spec?: string | null;
  require_review?: boolean | null;
  auto_resolution_allowed?: boolean | null;
  evidence_mode?: EvidenceMode | null;
  required_fields?: string | null;
  notes?: string | null;
}

export interface PolicyFieldSchema {
  field_id: string;
  field_name: string;
  prompt?: string | null;
  field_type: string;
  category_id?: string | null;
  department_id?: string | null;
  required: boolean;
  sensitive: boolean;
  pii: boolean;
  visible: boolean;
  min_length?: number | null;
  max_length?: number | null;
  min_value?: number | null;
  max_value?: number | null;
  constraint?: string | null;
  display_order?: number | null;
  sla_days?: number | null;
  escalation_hours?: number | null;
  escalation_hours_spec?: string | null;
  options?: string | null;
  description?: string | null;
}

export interface PolicyValidationErrorDetail {
  file: string;
  row: number;
  reason: string;
  key?: string;
}

export interface PolicyRowCounts {
  departments: number;
  categories: number;
  localRules: number;
  fields: number;
}

export interface PolicyCaseReevaluationDiff {
  grievanceId: string;
  title: string;
  taluka: string;
  categoryId: string;
  originalCreatedAt: string;
  statusBefore: string;
  statusAfter: string;
  isOverdue: boolean;
  changedFields: string[];
  department: { before: string; after: string };
  departmentId: { before: string; after: string };
  slaDays: { before: number; after: number };
  dueDate: { before: string; after: string };
  reviewFlag: { before: boolean; after: boolean };
  missingFields: { before: string[]; after: string[] };
  invalidFields: { before: InvalidFieldDetail[]; after: InvalidFieldDetail[] };
  evidenceMode: { before: EvidenceMode; after: EvidenceMode };
  escalationHours: { before: string; after: string };
  escalationLevel: { before: number; after: number };
  needsHumanIntervention: { before: boolean; after: boolean };
}

export interface PolicyReevaluationSummary {
  demoDate: string;
  evaluatedAt: string;
  fromVersion: string;
  toVersion: string;
  totalOpenCases: number;
  changedCasesCount: number;
  overdueCasesCount: number;
  humanInterventionCount: number;
  diffs: PolicyCaseReevaluationDiff[];
}

export interface PolicyVersionLogEntry {
  id: string;
  versionName: string;
  versionNumber?: number;
  timestamp: string;
  status: 'ACTIVE' | 'REJECTED';
  isCurrent: boolean;
  contentHash: string;
  rowCounts: PolicyRowCounts;
  errorDetails?: PolicyValidationErrorDetail | null;
  idempotentReplay?: boolean;
  reevaluationSummary?: PolicyReevaluationSummary | null;
}

export interface EffectivePolicyResolution {
  categoryId: string;
  categoryName: string;
  taluka: string;
  activeVersion: string;
  versionNumber: number;
  baseDepartmentId: string;
  baseDepartmentName: string;
  baseSlaDays: number;
  effectiveDepartmentId: string;
  effectiveDepartmentName: string;
  effectiveSlaDays: number;
  effectiveEscalationHours: number;
  escalationHoursSpec: string;
  supervisorEscalationHours: number;
  seniorEscalationHours: number;
  evidenceMode: EvidenceMode;
  evidenceEnforced: boolean;
  requiredFieldIds: string[];
  fieldValidation?: DynamicFieldValidationResult;
  localRuleMatched: boolean;
  localRuleOverrideFields: string[];
  sensitive: boolean;
  identityHiding: boolean;
  mustMaskIdentity: boolean;
  autoResolutionAllowed: boolean;
  localRequireReview: boolean | null;
  forceHumanReview: boolean;
  routingMode: RoutingMode;
  statusOnIntake: 'Human Review' | 'Open';
  lockReasons: string[];
  policyRuleApplied: string;
  assignedOfficer: string;
  officerEmail: string;
  officerPhone: string;
  supervisorName: string;
  supervisorPhone: string;
  mockWebhookId: string;
  applicableFields: PolicyFieldSchema[];
}

export interface PolicyLabStatusResponse {
  activeVersion: string;
  activeVersionNumber?: number;
  activeTimestamp: string;
  contentHash: string;
  rowCounts: PolicyRowCounts;
  departments: DepartmentDirectoryEntry[];
  categories: PolicyCategoryEntry[];
  localRules: LocalPolicyRule[];
  fields: PolicyFieldSchema[];
  versionLog: PolicyVersionLogEntry[];
  historicalCount: number;
  lastReevaluationSummary?: PolicyReevaluationSummary | null;
  supabaseSynced?: boolean;
  persistenceMode?: 'supabase' | 'server_file' | 'local_fallback';
  supabaseSyncMessage?: string | null;
}

export type ChatbotIntent = 'SUBMIT_COMPLAINT' | 'TRACK_COMPLAINT' | 'GENERAL_CIVIC_QA';

export interface ChatbotHistoryItem {
  role: 'user' | 'assistant';
  text: string;
}

export interface ChatbotApiResponse {
  userTranscript: string;
  detectedLanguage: IntakeLanguage;
  intent: ChatbotIntent;
  replyText: string;
  complaintDraft: IntakeParseDraft | null;
  needsMoreDetails: boolean;
  matchedTickets: GrievanceTicket[];
  durationMs: number;
}


