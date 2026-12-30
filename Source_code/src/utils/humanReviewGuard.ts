import { scanForPromptInjection } from './injectionGuard.ts';

export const COMPULSORY_SIGNATURE_ERROR =
  'Compulsory officer signature required for human-review cases';

export type FieldVerificationBucket = 'MATCHED' | 'SUSPICIOUS' | 'UNCERTAIN';
export type OfficerSignatureMethod = 'canvas' | 'typed_attestation';

export const SLA_HIGH_RISK_THRESHOLD_HOURS = 12;

export function isResolvedTicketStatus(status?: string | null): boolean {
  const s = String(status ?? '').trim();
  return s === 'Resolved' || s === 'RESOLVED' || s === 'AI_AUTO_CLOSED';
}

export function getSlaDeadlineStatus(
  slaDeadline?: string | null,
  status?: string | null,
  nowMs: number = Date.now()
): {
  isResolved: boolean;
  isOverdue: boolean;
  isNearBreach: boolean;
  hoursRemaining: number | null;
} {
  if (isResolvedTicketStatus(status)) {
    return { isResolved: true, isOverdue: false, isNearBreach: false, hoursRemaining: null };
  }
  if (!slaDeadline) {
    return { isResolved: false, isOverdue: false, isNearBreach: false, hoursRemaining: null };
  }
  const deadlineMs = new Date(slaDeadline).getTime();
  if (!Number.isFinite(deadlineMs)) {
    return { isResolved: false, isOverdue: false, isNearBreach: false, hoursRemaining: null };
  }
  const hoursRemaining = Math.round(((deadlineMs - nowMs) / 3600_000) * 10) / 10;
  return {
    isResolved: false,
    isOverdue: hoursRemaining < 0,
    isNearBreach: hoursRemaining >= 0 && hoursRemaining < SLA_HIGH_RISK_THRESHOLD_HOURS,
    hoursRemaining,
  };
}

/**
 * Only flags a ticket HIGH RISK when it is overdue or has < 12h remaining on its SLA deadline.
 * Freshly filed tickets with e.g. 48h (100% of SLA) left always return 'NORMAL'.
 */
export function computeEffectiveSlaRisk(params: {
  slaDeadline?: string | null;
  status?: string | null;
  nowMs?: number;
}): 'HIGH' | 'NORMAL' {
  const s = getSlaDeadlineStatus(params.slaDeadline, params.status, params.nowMs);
  return s.isOverdue || s.isNearBreach ? 'HIGH' : 'NORMAL';
}

export function isStaleSlaRiskReasonOnly(reasons?: string[] | null): boolean {
  if (!Array.isArray(reasons) || reasons.length === 0) return false;
  return reasons.every((r) => /^HIGH RISK \(sla_risk=HIGH\)$/i.test(String(r ?? '').trim()));
}

function stripStaleSlaPolicyGate(policyRuleApplied?: string | null): string {
  if (!policyRuleApplied) return '';
  return String(policyRuleApplied)
    .replace(/\s*\|\s*FORCE_HUMAN_REVIEW\s*\(HIGH RISK sla_risk=HIGH\)/gi, '')
    .trim();
}

/**
 * Safely parses CSV strings ("True"/"False", case-insensitive), numbers (1/0),
 * and native JS booleans so that "False" is never treated as truthy.
 */
export function parsePolicyBoolean(value: unknown): boolean | null {
  if (typeof value === 'boolean') return value;
  if (typeof value === 'number') {
    if (value === 1) return true;
    if (value === 0) return false;
    return null;
  }
  if (typeof value === 'string') {
    const normalized = value.trim().toLowerCase();
    if (!normalized) return null;
    if (normalized === 'true' || normalized === '1' || normalized === 'yes' || normalized === 'y') {
      return true;
    }
    if (normalized === 'false' || normalized === '0' || normalized === 'no' || normalized === 'n') {
      return false;
    }
    return null;
  }
  return null;
}

export interface HumanReviewEvaluationInput {
  // (a) Active grievance_category_master.csv protections
  sensitive?: unknown;
  identityHiding?: unknown;
  identity_hiding?: unknown;
  identityMasked?: unknown;
  autoResolutionAllowed?: unknown;
  auto_resolution_allowed?: unknown;
  // (b) Active local_rules.csv override (matching category_id + taluka)
  localRequireReview?: unknown;
  require_review?: unknown;
  localAutoResolutionAllowed?: unknown;
  taluka?: string | null;
  // (c) Extension 02 — adversarial / prompt-injection flag
  promptInjectionFlagged?: unknown;
  complaintText?: string | null;
  // (d) Extension 04 — field verification evidence bucket
  fieldVerificationBucket?: string | null;
  visionVerificationNote?: string | null;
  // (e) Extension 07 — escalated to senior & overdue / human intervention
  needsHumanIntervention?: unknown;
  humanInterventionReason?: string | null;
  escalationRole?: string | null;
  escalationLevel?: number | null;
  // Priority & SLA deadline risk gates
  priority?: string | null;
  slaRisk?: string | null;
  slaDeadline?: string | null;
  // Existing routing / status / confidence safeguards
  confidence?: number | null;
  routingMode?: string | null;
  status?: string | null;
  requiresHumanReview?: unknown;
  requires_human_review?: unknown;
  humanReviewReasons?: string[] | null;
  policyRuleApplied?: string | null;
}

export interface HumanReviewEvaluationResult {
  requiresHumanReview: boolean;
  reasons: string[];
  mustMaskIdentity: boolean;
}

export function detectVerificationBucketFromNote(
  note?: string | null
): FieldVerificationBucket | null {
  if (!note) return null;
  const text = String(note).trim().toLowerCase();
  if (!text) return null;
  if (/\bsuspicious\b|\breused\/identical\b|\bmismatched location\b|\bduplicate hash\b/.test(text)) {
    return 'SUSPICIOUS';
  }
  if (/\buncertain\b|\bmissing timestamp\b|\bunclear image\b|\bneeds more evidence\b/.test(text)) {
    return 'UNCERTAIN';
  }
  if (/\bmatched\b/.test(text)) {
    return 'MATCHED';
  }
  return null;
}

/**
 * Single source of truth for mandatory Human Review routing.
 *
 * Returns `requiresHumanReview = true` if ANY of (a)-(e) or active dispute/safety locks apply.
 * `local_rules.require_review === false` MUST NEVER override master protections.
 */
export function evaluateHumanReviewRequirement(
  input: HumanReviewEvaluationInput
): HumanReviewEvaluationResult {
  const reasons: string[] = [];
  const pushReason = (r: string) => {
    if (r && !reasons.includes(r)) reasons.push(r);
  };

  // (a) Active grievance_category_master.csv protections
  const sensitiveBool = parsePolicyBoolean(input.sensitive) === true;
  const identityHidingBool =
    parsePolicyBoolean(input.identityHiding) === true ||
    parsePolicyBoolean(input.identity_hiding) === true;
  const autoResParsed =
    input.autoResolutionAllowed !== undefined && input.autoResolutionAllowed !== null
      ? parsePolicyBoolean(input.autoResolutionAllowed)
      : input.auto_resolution_allowed !== undefined && input.auto_resolution_allowed !== null
      ? parsePolicyBoolean(input.auto_resolution_allowed)
      : null;

  if (sensitiveBool) pushReason('sensitive=True');
  if (identityHidingBool) pushReason('identity_hiding=True');
  if (parsePolicyBoolean(input.identityMasked) === true && !identityHidingBool && !sensitiveBool) {
    pushReason('identity_masked=True');
  }
  if (autoResParsed === false) pushReason('auto_resolution_allowed=False');

  // (b) Active local_rules.csv (only adds restrictions; false NEVER overrides master above)
  const localReqReviewParsed =
    input.localRequireReview !== undefined && input.localRequireReview !== null
      ? parsePolicyBoolean(input.localRequireReview)
      : input.require_review !== undefined && input.require_review !== null
      ? parsePolicyBoolean(input.require_review)
      : null;
  const talukaSuffix = input.taluka ? ` (${String(input.taluka).trim()})` : '';
  if (localReqReviewParsed === true) {
    pushReason(`local_rules.require_review=True${talukaSuffix}`);
  }
  if (parsePolicyBoolean(input.localAutoResolutionAllowed) === false) {
    pushReason(`local_rules.auto_resolution_allowed=False${talukaSuffix}`);
  }

  // (c) Extension 02 — adversarial / prompt-injection detection
  let injectionDetected = parsePolicyBoolean(input.promptInjectionFlagged) === true;
  if (!injectionDetected && typeof input.complaintText === 'string' && input.complaintText.trim()) {
    const scan = scanForPromptInjection({ complaintText: input.complaintText });
    if (scan.flagged) {
      injectionDetected = true;
    }
  }
  if (injectionDetected) {
    pushReason('EXT-02 prompt-injection/adversarial pattern detected');
  }

  // (d) Extension 04 — field verification flagged Suspicious or Uncertain
  const rawBucket = String(input.fieldVerificationBucket ?? '').trim().toUpperCase();
  const bucket: FieldVerificationBucket | null =
    rawBucket === 'SUSPICIOUS' || rawBucket === 'UNCERTAIN' || rawBucket === 'MATCHED'
      ? (rawBucket as FieldVerificationBucket)
      : detectVerificationBucketFromNote(input.visionVerificationNote);
  if (bucket === 'SUSPICIOUS') {
    pushReason('EXT-04 field verification flagged Suspicious');
  } else if (bucket === 'UNCERTAIN') {
    pushReason('EXT-04 field verification flagged Uncertain');
  }

  const slaStatus = getSlaDeadlineStatus(input.slaDeadline, input.status);

  // (e) Extension 07 — escalated to senior officer and overdue / human intervention required
  if (parsePolicyBoolean(input.needsHumanIntervention) === true) {
    pushReason(
      input.humanInterventionReason?.trim()
        ? `EXT-07 human intervention required (${input.humanInterventionReason.trim()})`
        : 'EXT-07 escalated to senior officer and overdue / human intervention required'
    );
  }
  const escRoleNorm = String(input.escalationRole ?? '').trim().toUpperCase();
  const isEscalatedToSenior =
    escRoleNorm === 'SENIOR' ||
    (typeof input.escalationLevel === 'number' &&
      Number.isFinite(input.escalationLevel) &&
      input.escalationLevel >= 2);
  if (isEscalatedToSenior && (slaStatus.hoursRemaining === null || slaStatus.isOverdue)) {
    pushReason('EXT-07 escalated to Senior Officer and overdue');
  }

  // Priority gate: Critical always requires review; High requires review only if NOT a routine auto-resolution category
  const priorityNorm = String(input.priority ?? '').trim().toLowerCase();
  if (priorityNorm === 'critical') {
    pushReason(`priority=${input.priority}`);
  } else if (priorityNorm === 'high' && autoResParsed !== true) {
    pushReason(`priority=${input.priority} (non-routine category)`);
  }

  // SLA deadline gate: only force HUMAN_REVIEW when actually overdue or < 12h remaining
  // (NEVER solely because a stale sla_risk='HIGH' label was saved at filing on a 48h SLA).
  if (!slaStatus.isResolved) {
    if (slaStatus.isOverdue && slaStatus.hoursRemaining !== null) {
      pushReason(`SLA overdue (${Math.abs(slaStatus.hoursRemaining).toFixed(1)}h past deadline)`);
    } else if (slaStatus.isNearBreach && slaStatus.hoursRemaining !== null) {
      pushReason(
        `SLA nearly breached (${slaStatus.hoursRemaining.toFixed(1)}h left < ${SLA_HIGH_RISK_THRESHOLD_HOURS}h)`
      );
    }
  }

  // Existing protective routing, dispute, and confidence safeguards
  if (typeof input.confidence === 'number' && Number.isFinite(input.confidence) && input.confidence < 0.85) {
    pushReason(`confidence=${input.confidence.toFixed(2)}<0.85`);
  }

  const staleSlaRiskOnly = isStaleSlaRiskReasonOnly(input.humanReviewReasons);
  const cleanedPolicyRule = stripStaleSlaPolicyGate(input.policyRuleApplied);

  const statusNorm = String(input.status ?? '').trim();
  if (statusNorm === 'DISPUTED_REOPENED' || statusNorm === 'Disputed') {
    pushReason(`status=${statusNorm} (dispute reopened)`);
  } else if (statusNorm === 'Human Review' && !staleSlaRiskOnly) {
    pushReason('status=Human Review');
  }

  if (String(input.routingMode ?? '').trim().toUpperCase() === 'HUMAN_REVIEW' && !staleSlaRiskOnly) {
    if (reasons.length === 0) {
      pushReason('routing_mode=HUMAN_REVIEW');
    }
  }

  if (
    !staleSlaRiskOnly &&
    (parsePolicyBoolean(input.requiresHumanReview) === true ||
      parsePolicyBoolean(input.requires_human_review) === true)
  ) {
    if (reasons.length === 0) {
      pushReason('requires_human_review=True');
    }
  }

  if (
    !staleSlaRiskOnly &&
    cleanedPolicyRule &&
    /FORCE_HUMAN_REVIEW|HUMAN_INTERVENTION|DISPUTE_FORCE_HUMAN_REVIEW|PROMPT_INJECTION/i.test(
      cleanedPolicyRule
    )
  ) {
    if (reasons.length === 0) {
      pushReason('policy_gate=FORCE_HUMAN_REVIEW');
    }
  }

  const mustMaskIdentity =
    sensitiveBool || identityHidingBool || parsePolicyBoolean(input.identityMasked) === true;

  return {
    requiresHumanReview: reasons.length > 0,
    reasons,
    mustMaskIdentity,
  };
}

export interface ActivePolicySnapshotLike {
  categories?: Array<{
    category_id?: string;
    id?: string;
    department?: string;
    sensitive?: unknown;
    identity_hiding?: unknown;
    auto_resolution_allowed?: unknown;
  }>;
  localRules?: Array<{
    category_id?: string;
    taluka?: string;
    require_review?: unknown;
    auto_resolution_allowed?: unknown;
  }>;
}

export interface EvaluatableTicketLike {
  categoryId?: string | null;
  taluka?: string | null;
  priority?: string | null;
  slaRisk?: string | null;
  slaDeadline?: string | null;
  sensitiveFlag?: unknown;
  identityHiding?: unknown;
  identityMasked?: unknown;
  autoResolutionAllowed?: unknown;
  localRequireReview?: unknown;
  promptInjectionFlagged?: unknown;
  description?: string | null;
  fieldVerificationBucket?: string | null;
  visionVerificationNote?: string | null;
  needsHumanIntervention?: unknown;
  humanInterventionReason?: string | null;
  escalationRole?: string | null;
  escalationLevel?: number | null;
  aiConfidence?: number | null;
  routingMode?: string | null;
  status?: string | null;
  requiresHumanReview?: unknown;
  requires_human_review?: unknown;
  humanReviewReasons?: string[] | null;
  policyRuleApplied?: string | null;
}

export interface RoutingEvaluationResult {
  routingMode: 'HUMAN_REVIEW' | 'AUTO_DISPATCH';
  requiresHumanReview: boolean;
  requires_human_review: boolean;
  reasons: string[];
  mustMaskIdentity: boolean;
}

/**
 * Single source of truth for resolving a ticket's live routing mode against the active policy.
 * Never trusts a stale saved 'AUTO_DISPATCH' string when any Human Review trigger is active.
 */
export function evaluateRouting(
  ticket: EvaluatableTicketLike,
  activePolicy?: ActivePolicySnapshotLike | null
): RoutingEvaluationResult {
  const catId = String(ticket.categoryId ?? '').trim();
  const taluka = String(ticket.taluka ?? '').trim();

  const masterCat = catId
    ? activePolicy?.categories?.find(
        (c) => String(c.category_id ?? c.id ?? '').trim() === catId
      )
    : undefined;

  const localRule =
    catId && taluka
      ? activePolicy?.localRules?.find(
          (r) =>
            String(r.category_id ?? '').trim() === catId &&
            String(r.taluka ?? '').trim().toLowerCase() === taluka.toLowerCase()
        )
      : undefined;

  const sensitive =
    parsePolicyBoolean(masterCat?.sensitive) === true ||
    parsePolicyBoolean(ticket.sensitiveFlag) === true;

  const identityHiding =
    parsePolicyBoolean(masterCat?.identity_hiding) === true ||
    parsePolicyBoolean(ticket.identityHiding) === true;

  const masterAutoRes = parsePolicyBoolean(masterCat?.auto_resolution_allowed);
  const ticketAutoRes = parsePolicyBoolean(ticket.autoResolutionAllowed);
  const autoResolutionAllowed =
    masterAutoRes === false || ticketAutoRes === false
      ? false
      : masterAutoRes ?? ticketAutoRes ?? null;

  const localRequireReview =
    parsePolicyBoolean(localRule?.require_review) === true ||
    parsePolicyBoolean(ticket.localRequireReview) === true
      ? true
      : parsePolicyBoolean(localRule?.require_review) ?? parsePolicyBoolean(ticket.localRequireReview);

  const localAutoResolutionAllowed = parsePolicyBoolean(localRule?.auto_resolution_allowed);

  const evaluation = evaluateHumanReviewRequirement({
    sensitive,
    identityHiding,
    identityMasked: ticket.identityMasked,
    autoResolutionAllowed,
    localRequireReview,
    localAutoResolutionAllowed,
    taluka,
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
    routingMode:
      String(ticket.routingMode ?? '').trim().toUpperCase() === 'HUMAN_REVIEW' &&
      !isStaleSlaRiskReasonOnly(ticket.humanReviewReasons)
        ? 'HUMAN_REVIEW'
        : null,
    status: ticket.status,
    requiresHumanReview: ticket.requiresHumanReview ?? ticket.requires_human_review,
    humanReviewReasons: ticket.humanReviewReasons,
    policyRuleApplied: ticket.policyRuleApplied,
  });

  return {
    routingMode: evaluation.requiresHumanReview ? 'HUMAN_REVIEW' : 'AUTO_DISPATCH',
    requiresHumanReview: evaluation.requiresHumanReview,
    requires_human_review: evaluation.requiresHumanReview,
    reasons: evaluation.reasons,
    mustMaskIdentity: evaluation.mustMaskIdentity,
  };
}

export interface OfficerSignatureValidationInput {
  signatureDataUrl?: string | null;
  typedOfficerName?: string | null;
  typedBadgeId?: string | null;
  typedConfirmed?: boolean | string | null;
  fallbackOfficerName?: string | null;
}

export interface OfficerSignatureValidationResult {
  valid: boolean;
  method: OfficerSignatureMethod | null;
  signerName: string;
  badgeId: string | null;
  canvasDataUrl: string | null;
  error: string | null;
}

const VALID_CANVAS_DATA_URL_RE =
  /^data:(image\/(?:jpeg|jpg|png|webp));base64,([A-Za-z0-9+/=]+)$/i;

/**
 * Validates that a human-review case has either:
 *   1. A non-empty valid drawn canvas signature image data URL, OR
 *   2. Typed officer name + badge ID + explicit confirmation checkbox.
 */
export function validateOfficerSignatureInput(
  input: OfficerSignatureValidationInput
): OfficerSignatureValidationResult {
  const rawCanvas = typeof input.signatureDataUrl === 'string' ? input.signatureDataUrl.trim() : '';
  if (rawCanvas) {
    const match = rawCanvas.match(VALID_CANVAS_DATA_URL_RE);
    // Reject stub/empty payloads
    if (match && match[2].length >= 100 && rawCanvas.length <= 8 * 1024 * 1024) {
      return {
        valid: true,
        method: 'canvas',
        signerName:
          String(input.typedOfficerName ?? input.fallbackOfficerName ?? 'Duty Officer').trim() ||
          'Duty Officer',
        badgeId: input.typedBadgeId ? String(input.typedBadgeId).trim() || null : null,
        canvasDataUrl: rawCanvas,
        error: null,
      };
    }
  }

  const typedName = typeof input.typedOfficerName === 'string' ? input.typedOfficerName.trim() : '';
  const typedBadge = typeof input.typedBadgeId === 'string' ? input.typedBadgeId.trim() : '';
  const confirmed = parsePolicyBoolean(input.typedConfirmed) === true;

  if (typedName.length >= 2 && typedBadge.length >= 2 && confirmed) {
    return {
      valid: true,
      method: 'typed_attestation',
      signerName: typedName,
      badgeId: typedBadge,
      canvasDataUrl: null,
      error: null,
    };
  }

  return {
    valid: false,
    method: null,
    signerName: '',
    badgeId: null,
    canvasDataUrl: null,
    error: COMPULSORY_SIGNATURE_ERROR,
  };
}
