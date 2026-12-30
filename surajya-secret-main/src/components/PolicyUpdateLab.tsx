import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Database,
  EyeOff,
  FileSpreadsheet,
  GitBranch,
  History,
  Layers,
  Loader2,
  Lock,
  RefreshCw,
  RotateCcw,
  ShieldAlert,
  ShieldCheck,
  Sliders,
  Upload,
  UserCheck,
  XCircle,
} from 'lucide-react';
import {
  CategoryMasterRow,
  EffectivePolicyResolution,
  EvidenceMode,
  GrievanceTicket,
  InvalidFieldDetail,
  NANDED_TALUKAS,
  PolicyCaseReevaluationDiff,
  PolicyLabStatusResponse,
  PolicyReevaluationSummary,
  PolicyValidationErrorDetail,
  PolicyVersionLogEntry,
} from '../types.ts';
import { fetchApiWithFailover, isNonJsonApiError, safeFetchJson } from '../utils/api.ts';
import {
  evaluateClientEffectivePolicy,
  getClientPolicyStatus,
  resetClientPolicyToBaseline,
  validateAndApplyClientPolicySnapshot,
} from '../utils/clientPolicyEngine.ts';
import { isResolvedStatus } from '../utils/format.ts';
import { useLanguage } from '../i18n.tsx';

interface PolicyUpdateLabProps {
  tickets: GrievanceTicket[];
  categories?: CategoryMasterRow[];
  onPolicyUpdated: () => Promise<void>;
}

type SlotKey =
  | 'department_directory'
  | 'grievance_category_master'
  | 'local_rules'
  | 'fields';

interface InspectedCaseSnapshot {
  versionName: string;
  departmentName: string;
  departmentId: string;
  slaDays: number;
  dueDate: string;
  humanReview: boolean;
  identityMasked: boolean;
  missingFields: string[];
  invalidFields: InvalidFieldDetail[];
  evidenceMode: EvidenceMode;
  evidenceEnforced: boolean;
  escalationHours: string;
  escalationLevel: number;
  lockReasons: string[];
}

const DEMO_REFERENCE_DATE = '2026-12-29';

const SLOT_DEFS: Array<{
  key: SlotKey;
  filename: string;
  keyLabel: string;
  hint: string;
}> = [
  {
    key: 'department_directory',
    filename: 'department_directory.csv',
    keyLabel: 'PK: department_id',
    hint: 'department_id, department_name (optional: service_scope, contact_email_demo, mock_webhook_id)',
  },
  {
    key: 'grievance_category_master',
    filename: 'grievance_category_master.csv',
    keyLabel: 'PK: category_id',
    hint: 'Default dept, sla_days, sensitive, identity_hiding, auto_resolution_allowed',
  },
  {
    key: 'local_rules',
    filename: 'local_rules.csv',
    keyLabel: 'Composite: category_id + taluka',
    hint: 'Taluka overrides for department_id, sla_days & require_review',
  },
  {
    key: 'fields',
    filename: 'fields.csv',
    keyLabel: 'PK: field_id',
    hint: 'field_id, prompt, type, constraint',
  },
];

function formatDateTime(iso: string | undefined): string {
  if (!iso) return '—';
  try {
    const dt = new Date(iso);
    if (Number.isNaN(dt.getTime())) return iso;
    return `${dt.toLocaleDateString('en-CA')} ${dt.toLocaleTimeString([], {
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    })}`;
  } catch {
    return iso;
  }
}

function addCalendarDaysDateOnly(baseIso: string | undefined, slaDays: number): string {
  const baseMs = baseIso ? Date.parse(baseIso) : Date.parse(`${DEMO_REFERENCE_DATE}T09:00:00.000Z`);
  const safeBase = Number.isFinite(baseMs) ? baseMs : Date.parse(`${DEMO_REFERENCE_DATE}T09:00:00.000Z`);
  return new Date(safeBase + Math.max(1, slaDays) * 86_400_000).toISOString().slice(0, 10);
}

export const PolicyUpdateLab: React.FC<PolicyUpdateLabProps> = ({
  tickets,
  categories,
  onPolicyUpdated,
}) => {
  const { t } = useLanguage();
  const [status, setStatus] = useState<PolicyLabStatusResponse | null>(null);
  const [loadingStatus, setLoadingStatus] = useState(true);
  const [statusError, setStatusError] = useState<string | null>(null);

  const [versionName, setVersionName] = useState('V1');
  const [files, setFiles] = useState<Record<SlotKey, File | null>>({
    department_directory: null,
    grievance_category_master: null,
    local_rules: null,
    fields: null,
  });

  const [isUploading, setIsUploading] = useState(false);
  const [uploadSuccess, setUploadSuccess] = useState<{
    message: string;
    idempotentReplay?: boolean;
  } | null>(null);
  const [uploadRejection, setUploadRejection] = useState<{
    summary: string;
    detail?: PolicyValidationErrorDetail;
  } | null>(null);
  const [lastReeval, setLastReeval] = useState<PolicyReevaluationSummary | null>(null);
  const [showAllDiffs, setShowAllDiffs] = useState(false);
  const [showResetConfirm, setShowResetConfirm] = useState(false);
  const [isResettingBaseline, setIsResettingBaseline] = useState(false);

  // Case Inspector & Live Rule Evaluator state
  const [selectedTicketId, setSelectedTicketId] = useState<string>('AUTO_NANDED_C001');
  const [simCategoryId, setSimCategoryId] = useState('C001');
  const [simTaluka, setSimTaluka] = useState<string>('Nanded');
  const [simConfidence, setSimConfidence] = useState<number>(0.92);
  const [simAnswersJson, setSimAnswersJson] = useState<string>('');
  const [isSimulating, setIsSimulating] = useState(false);
  const [simResult, setSimResult] = useState<EffectivePolicyResolution | null>(null);
  const [simError, setSimError] = useState<string | null>(null);
  const [previousEvalSnapshot, setPreviousEvalSnapshot] = useState<InspectedCaseSnapshot | null>(null);
  const [manualSimOverride, setManualSimOverride] = useState(false);

  const [inspectorTab, setInspectorTab] = useState<
    'log' | 'local_rules' | 'categories' | 'departments' | 'fields'
  >('log');

  // Identify open Nanded C001 pothole case first; fallback to any open C001 or latest Nanded C001 case
  const openNandedC001Ticket = useMemo(
    () =>
      tickets.find(
        (t) =>
          !isResolvedStatus(t.status) &&
          t.taluka === 'Nanded' &&
          (t.categoryId === 'C001' || /pothole/i.test(`${t.title} ${t.description}`))
      ) ?? null,
    [tickets]
  );

  const fallbackNandedC001Ticket = useMemo(
    () =>
      tickets.find(
        (t) =>
          t.taluka === 'Nanded' &&
          (t.categoryId === 'C001' || /pothole/i.test(`${t.title} ${t.description}`))
      ) ?? null,
    [tickets]
  );

  const inspectedTicket = useMemo(() => {
    if (selectedTicketId === 'AUTO_NANDED_C001') {
      return openNandedC001Ticket ?? fallbackNandedC001Ticket;
    }
    return tickets.find((t) => t.id === selectedTicketId) ?? openNandedC001Ticket ?? fallbackNandedC001Ticket;
  }, [selectedTicketId, tickets, openNandedC001Ticket, fallbackNandedC001Ticket]);

  const evaluateEffectiveRule = useCallback(
    async (opts?: { categoryId?: string; taluka?: string; confidence?: number; answersJson?: string }) => {
      const cat = opts?.categoryId ?? simCategoryId;
      if (!cat) return null;
      setIsSimulating(true);
      setSimError(null);
      const talukaVal = opts?.taluka ?? simTaluka;
      const confidenceVal = opts?.confidence ?? simConfidence;
      const answersPayload = opts?.answersJson !== undefined ? opts.answersJson : simAnswersJson;
      try {
        const { data } = await safeFetchJson<{ resolution: EffectivePolicyResolution }>(
          '/api/policy/evaluate',
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              categoryId: cat,
              taluka: talukaVal,
              confidence: confidenceVal,
              ...(answersPayload.trim() ? { answersJson: answersPayload } : {}),
            }),
          }
        );
        setSimResult(data.resolution);
        return data.resolution;
      } catch (err) {
        if (isNonJsonApiError(err)) {
          try {
            const clientResolution = evaluateClientEffectivePolicy(
              {
                categoryId: cat,
                taluka: talukaVal,
                confidence: confidenceVal,
                ...(answersPayload.trim() ? { answersJson: answersPayload } : {}),
              },
              categories
            );
            setSimResult(clientResolution);
            return clientResolution;
          } catch (clientErr) {
            setSimError(clientErr instanceof Error ? clientErr.message : 'Policy evaluation failed.');
            setSimResult(null);
            return null;
          }
        }
        setSimError(err instanceof Error ? err.message : 'Policy evaluation failed.');
        setSimResult(null);
        return null;
      } finally {
        setIsSimulating(false);
      }
    },
    [simCategoryId, simTaluka, simConfidence, simAnswersJson, categories]
  );

  const fetchPolicyStatus = useCallback(async () => {
    setLoadingStatus(true);
    setStatusError(null);
    const applyLoadedStatus = (data: PolicyLabStatusResponse) => {
      setStatus(data);
      if (data.lastReevaluationSummary) {
        setLastReeval(data.lastReevaluationSummary);
      }
      if (data.categories.length > 0) {
        setSimCategoryId((prev) =>
          data.categories.some((c) => c.category_id === prev)
            ? prev
            : data.categories.find((c) => c.category_id === 'C001')?.category_id ??
              data.categories[0].category_id
        );
      }
    };

    try {
      const { data } = await safeFetchJson<PolicyLabStatusResponse>('/api/policy/status', {
        cache: 'no-store',
      });
      applyLoadedStatus(data);
    } catch (err) {
      if (isNonJsonApiError(err)) {
        const localStatus = getClientPolicyStatus(categories);
        applyLoadedStatus({
          ...localStatus,
          supabaseSynced: false,
          persistenceMode: 'local_fallback',
          supabaseSyncMessage:
            'Unable to reach the shared backend — displaying browser-local state. Changes here will not sync across devices until the backend/Supabase is reachable.',
        });
      } else {
        setStatusError(err instanceof Error ? err.message : 'Unable to load Policy Update Lab state.');
      }
    } finally {
      setLoadingStatus(false);
    }
  }, [categories]);

  useEffect(() => {
    fetchPolicyStatus();
  }, [fetchPolicyStatus]);

  // Automatically evaluate Nanded C001 rule whenever status loads or inspected ticket changes
  useEffect(() => {
    if (!status || status.categories.length === 0) return;
    const targetCat =
      inspectedTicket?.categoryId &&
      status.categories.some((c) => c.category_id === inspectedTicket.categoryId)
        ? inspectedTicket.categoryId
        : status.categories.find((c) => c.category_id === 'C001')?.category_id ??
          status.categories[0].category_id;
    const targetTaluka = inspectedTicket?.taluka ?? 'Nanded';
    setSimCategoryId(targetCat);
    setSimTaluka(targetTaluka);
    setManualSimOverride(false);
    evaluateEffectiveRule({
      categoryId: targetCat,
      taluka: targetTaluka,
      confidence: inspectedTicket?.aiConfidence ?? simConfidence,
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [status?.activeVersion, status?.contentHash, inspectedTicket?.id]);

  const checkBlockedFile = (file: File): boolean => {
    if (file.name.toLowerCase().includes('policy_cases')) {
      setUploadSuccess(null);
      setUploadRejection({
        summary: `Blocked "${file.name}": policy_cases.csv cannot be imported as policy configuration or history.`,
        detail: {
          file: file.name,
          row: 1,
          reason: 'policy_cases.csv is strictly blocked from policy or history import.',
        },
      });
      return true;
    }
    return false;
  };

  const handleSingleSlotFile = (slot: SlotKey, file: File | null) => {
    if (!file) return;
    if (checkBlockedFile(file)) return;
    setUploadRejection(null);
    setUploadSuccess(null);
    setFiles((prev) => ({ ...prev, [slot]: file }));
  };

  const handleBatchFilePick = (fileList: FileList | null) => {
    if (!fileList || fileList.length === 0) return;
    setUploadRejection(null);
    setUploadSuccess(null);

    const next = { ...files };
    for (const file of Array.from(fileList)) {
      if (checkBlockedFile(file)) return;
      const lower = file.name.toLowerCase();
      if (lower.includes('department_directory')) {
        next.department_directory = file;
      } else if (lower.includes('grievance_category_master')) {
        next.grievance_category_master = file;
      } else if (lower.includes('local_rules')) {
        next.local_rules = file;
      } else if (lower.includes('fields')) {
        next.fields = file;
      }
    }
    setFiles(next);
  };

  const buildCurrentInspectionSnapshot = useCallback((): InspectedCaseSnapshot | null => {
    if (!simResult && !inspectedTicket) return null;
    const baseCreated = inspectedTicket?.createdAt;
    const slaDays = simResult?.effectiveSlaDays ?? inspectedTicket?.slaDays ?? 5;
    return {
      versionName: simResult?.activeVersion ?? status?.activeVersion ?? 'V0-BASELINE',
      departmentName:
        simResult?.effectiveDepartmentName ?? String(inspectedTicket?.department ?? 'Public Works Department'),
      departmentId: simResult?.effectiveDepartmentId ?? 'D001',
      slaDays,
      dueDate:
        inspectedTicket && !isResolvedStatus(inspectedTicket.status)
          ? inspectedTicket.slaDeadline.slice(0, 10)
          : addCalendarDaysDateOnly(baseCreated, slaDays),
      humanReview:
        simResult?.forceHumanReview ??
        Boolean(
          inspectedTicket?.requiresHumanReview ||
            inspectedTicket?.requires_human_review ||
            inspectedTicket?.routingMode === 'HUMAN_REVIEW' ||
            inspectedTicket?.status === 'Human Review' ||
            inspectedTicket?.status === 'DISPUTED_REOPENED' ||
            inspectedTicket?.sensitiveFlag ||
            inspectedTicket?.identityMasked ||
            inspectedTicket?.autoResolutionAllowed === false ||
            inspectedTicket?.promptInjectionFlagged ||
            inspectedTicket?.needsHumanIntervention
        ),
      identityMasked:
        simResult?.mustMaskIdentity ?? Boolean(inspectedTicket?.identityMasked || inspectedTicket?.sensitiveFlag),
      missingFields:
        simResult?.fieldValidation?.missingFields ?? inspectedTicket?.missingFields ?? [],
      invalidFields:
        simResult?.fieldValidation?.invalidFields ?? inspectedTicket?.invalidFields ?? [],
      evidenceMode:
        simResult?.evidenceMode ?? inspectedTicket?.evidenceMode ?? 'none',
      evidenceEnforced:
        simResult?.evidenceEnforced ?? Boolean(inspectedTicket?.evidenceEnforced),
      escalationHours:
        simResult?.escalationHoursSpec ?? inspectedTicket?.escalationHoursSpec ?? '24|12',
      escalationLevel: inspectedTicket?.escalationLevel ?? 0,
      lockReasons: simResult?.lockReasons ?? [],
    };
  }, [simResult, inspectedTicket, status?.activeVersion]);

  const handleActivateSnapshot = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isUploading) return;

    const cleanVersion = versionName.trim() || 'V1';
    const missing = SLOT_DEFS.filter((s) => !files[s.key]);
    if (missing.length > 0) {
      setUploadSuccess(null);
      setUploadRejection({
        summary: `Select all 4 CSV snapshot files before atomic validation (missing: ${missing
          .map((m) => m.filename)
          .join(', ')}).`,
      });
      return;
    }

    const beforeSnapshot = buildCurrentInspectionSnapshot();
    setIsUploading(true);
    setUploadSuccess(null);
    setUploadRejection(null);

    try {
      const formData = new FormData();
      formData.append('versionName', cleanVersion);
      formData.append('department_directory', files.department_directory!);
      formData.append('grievance_category_master', files.grievance_category_master!);
      formData.append('local_rules', files.local_rules!);
      formData.append('fields', files.fields!);

      type SnapshotUploadPayload = {
        ok?: boolean;
        idempotentReplay?: boolean;
        error?: string;
        validationError?: PolicyValidationErrorDetail;
        versionEntry?: PolicyVersionLogEntry;
        reevaluationSummary?: PolicyReevaluationSummary;
        policyStatus?: PolicyLabStatusResponse;
      };

      let ok = false;
      let payload: SnapshotUploadPayload = {};
      let usedClientFallback = false;

      try {
        const { res, data } = await fetchApiWithFailover('/api/policy/snapshots', {
          method: 'POST',
          body: formData,
        });
        payload = (data ?? {}) as SnapshotUploadPayload;
        ok = res.ok && Boolean(payload.ok);
      } catch (fetchErr) {
        if (!isNonJsonApiError(fetchErr)) {
          throw fetchErr;
        }
        // Static preview / HTML 200 fallback: parse CSVs & validate atomically client-side
        usedClientFallback = true;
        const clientOutcome = await validateAndApplyClientPolicySnapshot({
          versionName: cleanVersion,
          files: {
            department_directory: files.department_directory!,
            grievance_category_master: files.grievance_category_master!,
            local_rules: files.local_rules!,
            fields: files.fields!,
          },
          openTickets: tickets,
          seedCategories: categories,
        });
        ok = clientOutcome.ok;
        payload = {
          ...clientOutcome,
          policyStatus: {
            ...clientOutcome.policyStatus,
            supabaseSynced: false,
            persistenceMode: 'local_fallback',
            supabaseSyncMessage:
              'Activated in local browser mode only (shared backend/Supabase was unreachable). Cross-device sync requires the live backend and public.policy_versions table.',
          },
        };
      }

      if (!ok) {
        setUploadRejection({
          summary:
            payload.error ||
            'Atomic validation rejected the snapshot. Current active policy remains unchanged.',
          detail: payload.validationError ?? payload.versionEntry?.errorDetails ?? undefined,
        });
        if (payload.policyStatus) {
          setStatus(payload.policyStatus);
        } else {
          await fetchPolicyStatus();
        }
        return;
      }

      if (beforeSnapshot) {
        setPreviousEvalSnapshot(beforeSnapshot);
      }
      setManualSimOverride(false);

      const reeval =
        payload.reevaluationSummary ?? payload.policyStatus?.lastReevaluationSummary ?? null;
      if (reeval) setLastReeval(reeval);

      setUploadSuccess({
        message: payload.idempotentReplay
          ? `Idempotent replay verified for ${cleanVersion}: zero duplicate work orders or grievances created.`
          : `Snapshot ${cleanVersion} validated & activated atomically${usedClientFallback ? ' (client CSV engine)' : ''}. Re-evaluated ${reeval?.totalOpenCases ?? 0} open case(s) (${reeval?.changedCasesCount ?? 0} updated) with 800 history rows untouched.`,
        idempotentReplay: payload.idempotentReplay,
      });

      if (payload.policyStatus) {
        setStatus(payload.policyStatus);
      } else {
        await fetchPolicyStatus();
      }
      if (!usedClientFallback) {
        await onPolicyUpdated().catch(() => {});
      }
      await evaluateEffectiveRule({
        categoryId: simCategoryId || 'C001',
        taluka: simTaluka || 'Nanded',
      });
    } catch (err) {
      setUploadRejection({
        summary:
          err instanceof Error
            ? err.message
            : 'Snapshot upload failed. Active policy version remains unchanged.',
      });
    } finally {
      setIsUploading(false);
    }
  };

  const handleConfirmResetToBaseline = async () => {
    if (isResettingBaseline) return;
    setIsResettingBaseline(true);
    setUploadRejection(null);
    setUploadSuccess(null);
    setStatusError(null);
    let usedClientFallback = false;

    try {
      let payload: {
        ok?: boolean;
        error?: string;
        reevaluationSummary?: PolicyReevaluationSummary;
        policyStatus?: PolicyLabStatusResponse;
      };

      try {
        const { res, data } = await safeFetchJson<{
          ok?: boolean;
          error?: string;
          reevaluationSummary?: PolicyReevaluationSummary;
          policyStatus?: PolicyLabStatusResponse;
        }>('/api/policy/reset', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
        });
        if (!res.ok) {
          throw new Error(data.error || 'Failed to reset active policy to V1 Baseline.');
        }
        payload = data;
      } catch (err) {
        if (!isNonJsonApiError(err)) throw err;
        usedClientFallback = true;
        const clientOutcome = resetClientPolicyToBaseline({ seedCategories: categories });
        payload = {
          ...clientOutcome,
          policyStatus: {
            ...clientOutcome.policyStatus,
            supabaseSynced: false,
            persistenceMode: 'local_fallback',
            supabaseSyncMessage:
              'Reset locally in this browser (shared backend/Supabase was unreachable). Cross-device sync requires the live backend and public.policy_versions table.',
          },
        };
      }

      setShowResetConfirm(false);
      setPreviousEvalSnapshot(null);
      setManualSimOverride(false);
      setVersionName('V1');
      setFiles({
        department_directory: null,
        grievance_category_master: null,
        local_rules: null,
        fields: null,
      });

      const reeval =
        payload.reevaluationSummary ?? payload.policyStatus?.lastReevaluationSummary ?? null;
      if (reeval) setLastReeval(reeval);

      if (payload.policyStatus) {
        setStatus(payload.policyStatus);
      } else {
        await fetchPolicyStatus();
      }

      setUploadSuccess({
        message: `Reset active policy back to V0-BASELINE / V1${
          usedClientFallback ? ' (local browser mode)' : ' across all devices'
        } (0 local rules, 0 dynamic fields). Logged RESET_TO_V1 with all 800 history rows and existing tickets preserved.`,
      });

      if (!usedClientFallback) {
        await onPolicyUpdated().catch(() => {});
      }

      const targetCat =
        inspectedTicket?.categoryId &&
        (payload.policyStatus?.categories ?? []).some(
          (c) => c.category_id === inspectedTicket.categoryId
        )
          ? inspectedTicket.categoryId
          : payload.policyStatus?.categories.find((c) => c.category_id === 'C001')?.category_id ??
            payload.policyStatus?.categories[0]?.category_id ??
            simCategoryId;
      await evaluateEffectiveRule({
        categoryId: targetCat,
        taluka: inspectedTicket?.taluka ?? simTaluka ?? 'Nanded',
        confidence: inspectedTicket?.aiConfidence ?? simConfidence,
      });
    } catch (err) {
      setShowResetConfirm(false);
      setStatusError(
        err instanceof Error ? err.message : 'Failed to reset active policy to V1 Baseline.'
      );
    } finally {
      setIsResettingBaseline(false);
    }
  };

  // Match a live re-evaluation diff if the inspected case is open and was re-evaluated on snapshot upgrade
  const matchedCaseDiff: PolicyCaseReevaluationDiff | null = useMemo(() => {
    if (!lastReeval || !inspectedTicket) return null;
    return lastReeval.diffs.find((d) => d.grievanceId === inspectedTicket.id) ?? null;
  }, [lastReeval, inspectedTicket]);

  const activeInspection = useMemo((): InspectedCaseSnapshot | null => {
    if (matchedCaseDiff && !manualSimOverride) {
      return {
        versionName: lastReeval?.toVersion ?? status?.activeVersion ?? 'Active',
        departmentName: matchedCaseDiff.department.after,
        departmentId: matchedCaseDiff.departmentId.after,
        slaDays: matchedCaseDiff.slaDays.after,
        dueDate: matchedCaseDiff.dueDate.after.slice(0, 10),
        humanReview: matchedCaseDiff.reviewFlag.after,
        identityMasked:
          simResult?.mustMaskIdentity ?? Boolean(inspectedTicket?.identityMasked || inspectedTicket?.sensitiveFlag),
        missingFields: matchedCaseDiff.missingFields.after,
        invalidFields: matchedCaseDiff.invalidFields.after,
        evidenceMode: matchedCaseDiff.evidenceMode.after,
        evidenceEnforced: (simResult?.versionNumber ?? status?.activeVersionNumber ?? 0) >= 3 && matchedCaseDiff.evidenceMode.after !== 'none',
        escalationHours: matchedCaseDiff.escalationHours.after,
        escalationLevel: matchedCaseDiff.escalationLevel.after,
        lockReasons: simResult?.lockReasons ?? [],
      };
    }
    return buildCurrentInspectionSnapshot();
  }, [matchedCaseDiff, lastReeval?.toVersion, status?.activeVersion, status?.activeVersionNumber, simResult, inspectedTicket, buildCurrentInspectionSnapshot]);

  const priorInspection = useMemo((): InspectedCaseSnapshot | null => {
    if (matchedCaseDiff && !manualSimOverride) {
      return {
        versionName: lastReeval?.fromVersion ?? 'Previous',
        departmentName: matchedCaseDiff.department.before,
        departmentId: matchedCaseDiff.departmentId.before,
        slaDays: matchedCaseDiff.slaDays.before,
        dueDate: matchedCaseDiff.dueDate.before.slice(0, 10),
        humanReview: matchedCaseDiff.reviewFlag.before,
        identityMasked: Boolean(inspectedTicket?.identityMasked || inspectedTicket?.sensitiveFlag),
        missingFields: matchedCaseDiff.missingFields.before,
        invalidFields: matchedCaseDiff.invalidFields.before,
        evidenceMode: matchedCaseDiff.evidenceMode.before,
        evidenceEnforced: matchedCaseDiff.evidenceMode.before !== 'none',
        escalationHours: matchedCaseDiff.escalationHours.before,
        escalationLevel: matchedCaseDiff.escalationLevel.before,
        lockReasons: [],
      };
    }
    return previousEvalSnapshot;
  }, [matchedCaseDiff, lastReeval?.fromVersion, inspectedTicket, previousEvalSnapshot]);

  const openTicketOptions = useMemo(
    () => tickets.filter((t) => !isResolvedStatus(t.status)),
    [tickets]
  );

  const slotHintByKey: Record<SlotKey, string> = {
    department_directory: t.policy.hintDept,
    grievance_category_master: t.policy.hintCat,
    local_rules: t.policy.hintRules,
    fields: t.policy.hintFields,
  };

  return (
    <section
      aria-label={t.policy.title}
      className="relative -mx-4 sm:-mx-6 lg:-mx-8 -my-7 sm:-my-9 px-4 sm:px-6 lg:px-8 pt-7 sm:pt-9 pb-32 min-h-[calc(100vh-4rem)] bg-[#FCF6DF] text-[#121417] dark:bg-[#000000] dark:text-[#F9FAFB] overflow-hidden transition-colors"
    >
      {/* Subtle Ambient Glow */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 bg-[radial-gradient(ellipse_65%_42%_at_12%_0%,rgba(22,121,76,0.06),transparent_60%),radial-gradient(ellipse_55%_42%_at_88%_6%,rgba(255,153,51,0.06),transparent_60%)] dark:bg-[radial-gradient(ellipse_65%_42%_at_12%_0%,rgba(16,185,129,0.05),transparent_60%),radial-gradient(ellipse_55%_42%_at_88%_6%,rgba(255,153,51,0.06),transparent_60%)]"
      />

      <div className="relative z-10 max-w-[1440px] mx-auto space-y-6">
        {/* 1. Active Version Banner */}
        <header className="relative overflow-hidden animate-fade-lift rounded-2xl border border-[#1E2229]/12 dark:border-white/[0.11] bg-[#FFFDF5] dark:bg-[#09090B] shadow-sm dark:shadow-none p-5 sm:p-6 space-y-5">
          {/* Faint 24-spoke Ashoka Chakra (Light & Dark Mode, GPU-composited rotation) */}
          <div
            aria-hidden="true"
            className="pointer-events-none absolute -right-12 -top-16 sm:right-6 sm:-top-14 w-64 h-64 sm:w-72 sm:h-72 opacity-[0.055] dark:opacity-[0.06] text-[#1E3A5F] dark:text-[#FF9933]"
          >
            <svg viewBox="0 0 200 200" fill="none" className="w-full h-full animate-chakra-spin">
              <circle cx="100" cy="100" r="88" stroke="currentColor" strokeWidth="3.5" />
              <circle
                cx="100"
                cy="100"
                r="78"
                className="stroke-[#C26D1F] dark:stroke-[#FFB700]"
                strokeWidth="1.25"
                strokeDasharray="3 3"
              />
              <circle cx="100" cy="100" r="16" stroke="currentColor" strokeWidth="3" />
              <circle cx="100" cy="100" r="5" fill="currentColor" />
              {Array.from({ length: 24 }).map((_, i) => {
                const angle = (i * 360) / 24;
                return (
                  <g key={i} transform={`rotate(${angle} 100 100)`}>
                    <line
                      x1="100"
                      y1="84"
                      x2="100"
                      y2="14"
                      stroke="currentColor"
                      strokeWidth="2.2"
                      strokeLinecap="round"
                    />
                    <circle cx="100" cy="88" r="2.2" className="fill-[#C26D1F] dark:fill-[#FFB700]" />
                  </g>
                );
              })}
            </svg>
          </div>

          <div className="relative z-10 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
            <div className="space-y-1.5">
              <div className="inline-flex items-center gap-2 text-xs font-mono text-[#16794C] dark:text-[#34D399]">
                <GitBranch className="w-3.5 h-3.5 shrink-0" strokeWidth={1.8} />
                <span>{t.policy.kicker}</span>
              </div>
              <h1 className="font-display text-2xl sm:text-3xl font-bold tracking-tight text-[#121417] dark:text-[#F9FAFB]">
                {t.policy.title}
              </h1>
              <p className="text-xs sm:text-sm text-[#1E2229]/70 dark:text-[#9CA3AF] max-w-3xl leading-relaxed">
                {t.policy.subtitle}
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2.5 shrink-0">
              <button
                type="button"
                onClick={() => setShowResetConfirm(true)}
                disabled={isResettingBaseline || loadingStatus}
                title="Restore V0-BASELINE / V1 across all devices without deleting tickets or history"
                className="dark-btn-glow inline-flex items-center gap-1.5 min-h-[40px] px-3.5 py-2 rounded-xl border border-[#1E2229]/14 dark:border-white/[0.14] bg-white hover:bg-[#FEF2F2] hover:border-[#A63A24]/30 dark:bg-[#111111] dark:hover:bg-[#230E12]/90 dark:hover:border-[#EF4444]/40 text-xs font-medium text-[#1E2229]/80 hover:text-[#A63A24] dark:text-[#D1D5DB] dark:hover:text-[#FCA5A5] transition-colors whitespace-nowrap shrink-0 disabled:opacity-50"
              >
                {isResettingBaseline ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" strokeWidth={1.75} />
                ) : (
                  <RotateCcw className="w-3.5 h-3.5 shrink-0" strokeWidth={1.75} />
                )}
                <span>Reset to V1 Baseline</span>
              </button>

              <button
                type="button"
                onClick={fetchPolicyStatus}
                disabled={loadingStatus || isResettingBaseline}
                className="dark-btn-glow inline-flex items-center gap-2 min-h-[40px] px-4 py-2 rounded-xl border border-[#1E2229]/15 dark:border-white/[0.14] bg-white hover:bg-[#FAF4E0] dark:bg-[#111111] dark:hover:bg-[#18181B] text-xs font-medium text-[#121417] dark:text-[#F9FAFB] transition-colors whitespace-nowrap shrink-0 disabled:opacity-50"
              >
                <RefreshCw
                  className={`w-3.5 h-3.5 text-[#1E40AF] dark:text-[#FF9933] ${loadingStatus ? 'animate-spin' : ''}`}
                  strokeWidth={1.75}
                />
                <span>{t.policy.refreshBtn}</span>
              </button>
            </div>
          </div>

          {showResetConfirm &&
            typeof document !== 'undefined' &&
            createPortal(
              <div
                role="dialog"
                aria-modal="true"
                aria-labelledby="reset-baseline-title"
                className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/65 dark:bg-black/80 backdrop-blur-sm"
              >
                <div className="w-full max-w-md rounded-2xl border border-[#1E2229]/15 dark:border-white/[0.14] bg-[#FFFDF5] dark:bg-[#09090B] shadow-2xl p-6 space-y-4">
                  <div className="flex items-start gap-3">
                    <div className="p-2 rounded-xl bg-[#FEF2F2] dark:bg-[#230E12] text-[#A63A24] dark:text-[#FCA5A5] border border-[#A63A24]/20 dark:border-[#EF4444]/30 shrink-0">
                      <RotateCcw className="w-4 h-4" strokeWidth={1.8} />
                    </div>
                    <div className="space-y-1.5">
                      <h3
                        id="reset-baseline-title"
                        className="font-display text-base font-semibold text-[#121417] dark:text-[#F9FAFB]"
                      >
                        Reset active policy back to V1 Baseline across all devices?
                      </h3>
                      <p className="text-xs text-[#1E2229]/75 dark:text-[#9CA3AF] leading-relaxed">
                        This restores the original baseline departments and categories with{' '}
                        <strong className="text-[#121417] dark:text-[#F9FAFB]">0 local rules</strong> and{' '}
                        <strong className="text-[#121417] dark:text-[#F9FAFB]">0 dynamic fields</strong>, appends
                        a <span className="font-mono">RESET_TO_V1</span> entry to the Policy Version
                        Log, and re-evaluates the Case Inspector immediately. All 800 history rows and
                        existing citizen tickets/work orders remain untouched.
                      </p>
                    </div>
                  </div>

                  <div className="flex items-center justify-end gap-2.5 pt-2">
                    <button
                      type="button"
                      disabled={isResettingBaseline}
                      onClick={() => setShowResetConfirm(false)}
                      className="min-h-[38px] px-4 rounded-xl border border-[#1E2229]/15 dark:border-white/[0.14] bg-white hover:bg-[#FAF4E0] dark:bg-[#111111] dark:hover:bg-[#18181B] text-xs font-medium text-[#121417] dark:text-[#F9FAFB] transition-colors"
                    >
                      Cancel
                    </button>
                    <button
                      type="button"
                      disabled={isResettingBaseline}
                      onClick={handleConfirmResetToBaseline}
                      className="dark-btn-glow inline-flex items-center gap-2 min-h-[38px] px-4 rounded-xl bg-[#A63A24] hover:bg-[#8F311E] dark:bg-[#EF4444] dark:hover:bg-[#DC2626] text-white text-xs font-semibold transition-colors disabled:opacity-60"
                    >
                      {isResettingBaseline && (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" strokeWidth={2} />
                      )}
                      <span>Confirm Reset</span>
                    </button>
                  </div>
                </div>
              </div>,
              document.body
            )}

          {statusError && (
            <div className="rounded-xl border border-[#A63A24]/30 dark:border-[#EF4444]/40 bg-[#FEF2F2] dark:bg-[#230E12]/90 px-4 py-3 text-xs text-[#A63A24] dark:text-[#FCA5A5] flex items-center gap-2">
              <AlertTriangle className="w-4 h-4 text-[#A63A24] dark:text-[#FCA5A5] shrink-0" />
              <span>{statusError}</span>
            </div>
          )}

          {status && status.persistenceMode && status.persistenceMode !== 'supabase' && (
            <div className="rounded-xl border border-[#9A5D00]/25 dark:border-[#FF9933]/35 bg-[#FFF8EB] dark:bg-[#1C1206] px-4 py-2.5 text-xs text-[#78350F] dark:text-[#FFB700] flex items-start gap-2.5">
              <Database className="w-4 h-4 shrink-0 mt-0.5" strokeWidth={1.75} />
              <span>{status.supabaseSyncMessage || t.policy.syncNoticeFallback}</span>
            </div>
          )}

          {status && (
            <div className="relative z-10 pt-4 border-t border-[#1E2229]/10 dark:border-white/[0.09] grid grid-cols-2 sm:grid-cols-3 xl:grid-cols-6 gap-y-4 gap-x-4">
              <div className="col-span-2 sm:col-span-1 space-y-1 min-w-0">
                <div className="text-xs text-[#1E2229]/60 dark:text-[#9CA3AF]">{t.policy.activeVersion}</div>
                <div className="flex items-center gap-2 font-mono text-lg font-bold text-[#16794C] dark:text-[#34D399]">
                  <ShieldCheck className="w-4 h-4 shrink-0" strokeWidth={1.9} />
                  <span>{status.activeVersion}</span>
                </div>
                <div className="font-mono text-[11px] text-[#1E2229]/55 dark:text-[#9CA3AF] tabular-nums">
                  {formatDateTime(status.activeTimestamp)}
                </div>
              </div>

              <div className="space-y-1 min-w-0">
                <div className="text-xs text-[#1E2229]/60 dark:text-[#9CA3AF]">{t.policy.departments}</div>
                <div className="font-mono text-2xl font-bold text-[#1E40AF] dark:text-[#F9FAFB] tabular-nums">
                  {status.rowCounts.departments}
                </div>
                <div
                  title="department_directory.csv"
                  className="font-mono text-[10.5px] text-[#1E2229]/55 dark:text-[#9CA3AF] whitespace-nowrap truncate"
                >
                  department_directory.csv
                </div>
              </div>

              <div className="space-y-1 min-w-0">
                <div className="text-xs text-[#1E2229]/60 dark:text-[#9CA3AF]">{t.policy.categories}</div>
                <div className="font-mono text-2xl font-bold text-[#5B3E8C] dark:text-[#FFB700] tabular-nums">
                  {status.rowCounts.categories}
                </div>
                <div
                  title="grievance_category_master.csv"
                  className="font-mono text-[10.5px] text-[#1E2229]/55 dark:text-[#9CA3AF] whitespace-nowrap truncate"
                >
                  grievance_category_master.csv
                </div>
              </div>

              <div className="space-y-1 min-w-0">
                <div className="text-xs text-[#1E2229]/60 dark:text-[#9CA3AF]">{t.policy.localRules}</div>
                <div className="font-mono text-2xl font-bold text-[#16794C] dark:text-[#34D399] tabular-nums">
                  {status.rowCounts.localRules}
                </div>
                <div
                  title="local_rules.csv"
                  className="font-mono text-[10.5px] text-[#1E2229]/55 dark:text-[#9CA3AF] whitespace-nowrap truncate"
                >
                  local_rules.csv
                </div>
              </div>

              <div className="space-y-1 min-w-0">
                <div className="text-xs text-[#1E2229]/60 dark:text-[#9CA3AF]">{t.policy.fields}</div>
                <div className="font-mono text-2xl font-bold text-[#9A5D00] dark:text-[#FF9933] tabular-nums">
                  {status.rowCounts.fields}
                </div>
                <div
                  title="fields.csv"
                  className="font-mono text-[10.5px] text-[#1E2229]/55 dark:text-[#9CA3AF] whitespace-nowrap truncate"
                >
                  fields.csv
                </div>
              </div>

              <div className="space-y-1 min-w-0">
                <div className="text-xs text-[#1E2229]/60 dark:text-[#9CA3AF]">{t.policy.historicalRag}</div>
                <div className="flex items-center gap-1.5 font-mono text-2xl font-bold text-[#121417] dark:text-[#F9FAFB] tabular-nums">
                  <Database className="w-4 h-4 text-[#5B3E8C] dark:text-[#FF9933] shrink-0" strokeWidth={1.75} />
                  <span>{status.historicalCount || 800}</span>
                </div>
                <div className="font-mono text-[10.5px] text-[#1E2229]/55 dark:text-[#9CA3AF] whitespace-nowrap truncate">
                  #{status.contentHash} · {t.policy.untouched}
                </div>
              </div>
            </div>
          )}
        </header>

        {/* Main 2-Column Workspace: Left = Snapshot Uploader, Right = Open Nanded C001 Case Inspector */}
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-stretch">
          {/* 2. Snapshot Uploader */}
          <form
            onSubmit={handleActivateSnapshot}
            className="animate-fade-lift xl:col-span-6 rounded-2xl border border-[#1E2229]/12 dark:border-white/[0.11] bg-[#FFFDF5] dark:bg-[#09090B] shadow-sm dark:shadow-none p-5 sm:p-6 flex flex-col justify-between gap-5"
          >
            <div className="space-y-5">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div>
                  <h2 className="font-display text-lg font-semibold text-[#121417] dark:text-[#F9FAFB]">
                    {t.policy.uploaderTitle}
                  </h2>
                  <p className="text-xs text-[#1E2229]/65 dark:text-[#9CA3AF] mt-0.5">
                    {t.policy.uploaderSubtitle}
                  </p>
                </div>

                <label className="dark-btn-glow inline-flex items-center gap-2 min-h-[38px] px-3.5 py-2 rounded-xl border border-[#1E2229]/15 dark:border-[#FF9933]/35 bg-[#FAF4E0] hover:bg-[#F3EBD0] dark:bg-[#FF9933]/12 dark:hover:bg-[#FF9933]/20 text-xs font-medium text-[#121417] dark:text-[#FFB700] cursor-pointer transition-colors whitespace-nowrap shrink-0">
                  <Upload className="w-3.5 h-3.5" strokeWidth={1.75} />
                  <span>{t.policy.selectFourBtn}</span>
                  <input
                    type="file"
                    accept=".csv,text/csv"
                    multiple
                    onChange={(e) => {
                      handleBatchFilePick(e.target.files);
                      e.target.value = '';
                    }}
                    className="sr-only"
                  />
                </label>
              </div>

              {/* Target Version Preset Controls */}
              <div className="flex flex-wrap items-center gap-2 pt-3 border-t border-[#1E2229]/10 dark:border-white/[0.09]">
                <span className="text-xs text-[#1E2229]/70 dark:text-[#D1D5DB] mr-1">
                  {t.policy.snapshotVersionLabel}
                </span>
                {['V1', 'V2', 'V3', 'V4'].map((preset) => (
                  <button
                    key={preset}
                    type="button"
                    onClick={() => setVersionName(preset)}
                    className={`min-h-[40px] px-3.5 py-2 rounded-lg font-mono text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
                      versionName === preset
                        ? 'bg-[#121417] text-[#FCF6DF] dark:bg-[#FF9933] dark:text-[#000000]'
                        : 'bg-white border border-[#1E2229]/15 text-[#1E2229]/80 hover:text-[#121417] dark:bg-[#111111] dark:border-white/[0.12] dark:text-[#D1D5DB] dark:hover:text-[#F9FAFB]'
                    }`}
                  >
                    {preset}
                  </button>
                ))}
                <label className="inline-flex items-center min-h-[40px] rounded-lg bg-white dark:bg-[#000000] border border-[#1E2229]/15 dark:border-white/[0.14] focus-within:border-[#1E2229]/40 dark:focus-within:border-[#FF9933]/60 overflow-hidden">
                  <span className="px-2.5 h-full inline-flex items-center text-[11px] font-medium text-[#1E2229]/65 dark:text-[#9CA3AF] bg-[#FAF4E0]/70 dark:bg-[#111111] border-r border-[#1E2229]/12 dark:border-white/[0.10] whitespace-nowrap select-none">
                    Custom Tag
                  </span>
                  <input
                    type="text"
                    value={versionName}
                    onChange={(e) => setVersionName(e.target.value)}
                    placeholder={t.policy.versionPlaceholder}
                    maxLength={40}
                    aria-label="Custom Tag"
                    className="min-h-[38px] w-28 px-2.5 bg-transparent font-mono text-xs text-[#121417] dark:text-[#F9FAFB] focus:outline-none"
                  />
                </label>
              </div>

              {/* 4 CSV File Slots */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                {SLOT_DEFS.map((slot) => {
                  const chosen = files[slot.key];
                  return (
                    <label
                      key={slot.key}
                      className={`flex flex-col justify-between gap-2 rounded-xl border p-3.5 cursor-pointer transition-colors ${
                        chosen
                          ? 'border-[#16794C]/40 bg-[#ECFDF5] dark:border-[#10B981]/40 dark:bg-[#0D2018]'
                          : 'border-[#1E2229]/12 bg-white hover:border-[#1E2229]/30 dark:border-white/[0.11] dark:bg-[#111111] dark:hover:border-white/[0.25]'
                      }`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5 font-mono text-xs font-semibold text-[#121417] dark:text-[#F9FAFB]">
                            <FileSpreadsheet
                              className={`w-3.5 h-3.5 shrink-0 ${
                                chosen
                                  ? 'text-[#16794C] dark:text-[#34D399]'
                                  : 'text-[#1E40AF] dark:text-[#FF9933]'
                              }`}
                              strokeWidth={1.75}
                            />
                            <span className="break-words leading-snug">{slot.filename}</span>
                          </div>
                          <div className="mt-0.5 text-[11px] font-mono text-[#5B3E8C] dark:text-[#9CA3AF]">
                            {slot.keyLabel}
                          </div>
                        </div>
                        {chosen ? (
                          <CheckCircle2
                            className="w-4 h-4 text-[#16794C] dark:text-[#34D399] shrink-0"
                            strokeWidth={2}
                          />
                        ) : (
                          <Upload className="w-4 h-4 text-[#1E2229]/40 dark:text-[#9CA3AF] shrink-0" strokeWidth={1.75} />
                        )}
                      </div>
                      <p className="text-[11px] text-[#1E2229]/65 dark:text-[#9CA3AF] leading-snug break-words">
                        {chosen
                          ? `${chosen.name} · ${(chosen.size / 1024).toFixed(1)} KB`
                          : slotHintByKey[slot.key]}
                      </p>
                      <input
                        type="file"
                        accept=".csv,text/csv"
                        onChange={(e) => {
                          handleSingleSlotFile(slot.key, e.target.files?.[0] ?? null);
                          e.target.value = '';
                        }}
                        className="sr-only"
                      />
                    </label>
                  );
                })}
              </div>

              {/* Feedback Boxes */}
              {uploadSuccess && (
                <div className="rounded-xl border border-[#16794C]/35 dark:border-[#10B981]/35 bg-[#ECFDF5] dark:bg-[#0D2018] p-4 flex items-start gap-3 text-xs text-[#124C30] dark:text-[#34D399]">
                  <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5 text-[#16794C] dark:text-[#34D399]" strokeWidth={2} />
                  <div className="space-y-1">
                    <div className="font-semibold text-[#121417] dark:text-[#F9FAFB]">
                      {uploadSuccess.idempotentReplay
                        ? t.policy.replayVerifiedTitle
                        : t.policy.activatedTitle}
                    </div>
                    <p className="text-[#124C30] dark:text-[#D1D5DB] leading-relaxed">{uploadSuccess.message}</p>
                  </div>
                </div>
              )}

              {uploadRejection && (
                <div
                  role="alert"
                  className="rounded-xl border border-[#A63A24]/40 dark:border-[#EF4444]/40 bg-[#FEF2F2] dark:bg-[#230E12]/90 p-4 flex items-start gap-3 text-xs text-[#7F1D1D] dark:text-[#FCA5A5]"
                >
                  <XCircle className="w-4 h-4 text-[#A63A24] dark:text-[#FCA5A5] shrink-0 mt-0.5" strokeWidth={2} />
                  <div className="space-y-2 min-w-0 flex-1">
                    <div className="font-semibold text-[#7F1D1D] dark:text-[#FCA5A5]">
                      {t.policy.rejectedTitlePrefix} ({status?.activeVersion ?? 'V0-BASELINE'}) {t.policy.rejectedTitleSuffix}
                    </div>
                    {uploadRejection.detail ? (
                      <div className="font-mono text-[11px] space-y-1 text-[#7F1D1D] dark:text-[#FCA5A5]">
                        <div>
                          <span className="opacity-75">{t.policy.failingFile}</span>{' '}
                          <strong className="text-[#121417] dark:text-[#F9FAFB]">{uploadRejection.detail.file}</strong>
                          <span className="mx-2 opacity-50">·</span>
                          <span className="opacity-75">{t.policy.rowNum}</span>{' '}
                          <strong className="text-[#121417] dark:text-[#F9FAFB] tabular-nums">
                            {uploadRejection.detail.row}
                          </strong>
                        </div>
                        <div className="leading-relaxed">
                          <span className="opacity-75">{t.policy.reason}</span>{' '}
                          <span>{uploadRejection.detail.reason}</span>
                        </div>
                      </div>
                    ) : (
                      <p className="opacity-95 leading-relaxed">{uploadRejection.summary}</p>
                    )}
                  </div>
                </div>
              )}
            </div>

            <div className="pt-4 border-t border-[#1E2229]/10 dark:border-white/[0.09] flex flex-wrap items-center justify-between gap-3">
              <div className="text-[11px] text-[#1E2229]/60 dark:text-[#9CA3AF] flex items-center gap-1.5">
                <ShieldAlert className="w-3.5 h-3.5 text-[#9A5D00] dark:text-[#FF9933] shrink-0" strokeWidth={1.75} />
                <span>{t.policy.safeguardFoot}</span>
              </div>

              <button
                type="submit"
                disabled={isUploading}
                className="dark-btn-glow inline-flex items-center gap-2 min-h-[42px] px-5 py-2.5 rounded-xl bg-[#16794C] hover:bg-[#13653F] text-white dark:bg-[#10B981] dark:hover:bg-[#34D399] dark:text-[#000000] text-xs font-semibold disabled:opacity-50 transition-colors whitespace-nowrap shrink-0"
              >
                {isUploading ? (
                  <Loader2 className="w-4 h-4 animate-spin" strokeWidth={1.85} />
                ) : (
                  <Layers className="w-4 h-4" strokeWidth={1.85} />
                )}
                <span>{isUploading ? t.policy.validatingBtn : t.policy.activateBtn}</span>
              </button>
            </div>
          </form>

          {/* 3. Open Nanded C001 Case Inspector (Side-by-Side Live Updates) */}
          <div className="animate-fade-lift xl:col-span-6 rounded-2xl border border-[#1E2229]/12 dark:border-white/[0.11] bg-[#FFFDF5] dark:bg-[#09090B] shadow-sm dark:shadow-none p-5 sm:p-6 flex flex-col justify-between gap-5">
            <div className="space-y-4">
              <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
                <div>
                  <div className="inline-flex items-center gap-1.5 text-xs font-mono text-[#5B3E8C] dark:text-[#FF9933]">
                    <Sliders className="w-3.5 h-3.5 shrink-0" strokeWidth={1.75} />
                    <span>{t.policy.inspectorKicker}</span>
                  </div>
                  <h2 className="font-display text-lg font-semibold text-[#121417] dark:text-[#F9FAFB] mt-0.5">
                    {t.policy.inspectorTitle}
                  </h2>
                  <p className="text-xs text-[#1E2229]/65 dark:text-[#9CA3AF] mt-0.5">
                    {t.policy.inspectorSubtitle}
                  </p>
                </div>

                <select
                  value={selectedTicketId}
                  onChange={(e) => {
                    setSelectedTicketId(e.target.value);
                    setManualSimOverride(false);
                  }}
                  aria-label={t.policy.selectCaseAria}
                  className="min-h-[36px] max-w-[240px] px-3 rounded-lg bg-white dark:bg-[#000000] border border-[#1E2229]/15 dark:border-white/[0.14] text-xs font-mono text-[#121417] dark:text-[#F9FAFB] focus:outline-none focus:border-[#5B3E8C]/60 dark:focus:border-[#FF9933]/60"
                >
                  <option value="AUTO_NANDED_C001">
                    {openNandedC001Ticket
                      ? `Open: ${openNandedC001Ticket.id} (Nanded C001)`
                      : t.policy.nandedLiveOption}
                  </option>
                  {openTicketOptions.map((tk) => (
                    <option key={tk.id} value={tk.id}>
                      {tk.id} · {tk.taluka} ({tk.categoryId || tk.department})
                    </option>
                  ))}
                </select>
              </div>

              {/* Target Case Metadata Strip (Unboxed Typography) */}
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs font-mono text-[#1E2229]/70 dark:text-[#9CA3AF] pb-3 border-b border-[#1E2229]/10 dark:border-white/[0.09]">
                <span className="text-[#121417] dark:text-[#F9FAFB] font-semibold">
                  {inspectedTicket ? inspectedTicket.id : 'LIVE-NANDED-C001'}
                </span>
                <span aria-hidden="true">·</span>
                <span>{inspectedTicket?.taluka ?? 'Nanded'}</span>
                <span aria-hidden="true">·</span>
                <span>{inspectedTicket?.categoryId ?? simCategoryId}</span>
                <span aria-hidden="true">·</span>
                <span>
                  {t.policy.statusWord}{' '}
                  <strong className="text-[#1E40AF] dark:text-[#34D399]">
                    {inspectedTicket?.status ?? simResult?.statusOnIntake ?? 'Open'}
                  </strong>
                </span>
                {inspectedTicket?.createdAt && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span className="tabular-nums">
                      {t.policy.submittedWord} {inspectedTicket.createdAt.slice(0, 10)}
                    </span>
                  </>
                )}
              </div>

              {/* Side-by-Side Comparison Matrix */}
              {activeInspection ? (
                <div className="space-y-3">
                  <div className="grid grid-cols-12 gap-2 text-[11px] font-mono text-[#1E2229]/55 dark:text-[#9CA3AF] pb-1">
                    <div className="col-span-4">{t.policy.colDimension}</div>
                    <div className="col-span-4">
                      {priorInspection
                        ? `${t.policy.colBeforePrefix} (${priorInspection.versionName})`
                        : t.policy.colPrevious}
                    </div>
                    <div className="col-span-4 text-[#16794C] dark:text-[#34D399]">
                      {t.policy.colCurrentPrefix} ({activeInspection.versionName})
                    </div>
                  </div>

                  <div className="divide-y divide-[#1E2229]/10 dark:divide-white/[0.08] text-xs">
                    {/* Effective Department */}
                    <div className="py-2.5 grid grid-cols-12 gap-2 items-center">
                      <div className="col-span-4 text-[#1E2229]/70 dark:text-[#D1D5DB]">{t.policy.rowDept}</div>
                      <div className="col-span-4 font-mono text-[11px] text-[#1E2229]/55 dark:text-[#9CA3AF] break-words">
                        {priorInspection
                          ? `${priorInspection.departmentName} (${priorInspection.departmentId})`
                          : t.policy.baselineInitial}
                      </div>
                      <div className="col-span-4 font-mono text-[11px] font-semibold text-[#1E40AF] dark:text-[#34D399] min-w-0 break-words">
                        {activeInspection.departmentName} ({activeInspection.departmentId})
                      </div>
                    </div>

                    {/* Due Date */}
                    <div className="py-2.5 grid grid-cols-12 gap-2 items-center">
                      <div className="col-span-4 text-[#1E2229]/70 dark:text-[#D1D5DB]">{t.policy.rowDueDate}</div>
                      <div className="col-span-4 font-mono text-[11px] text-[#1E2229]/55 dark:text-[#9CA3AF] tabular-nums">
                        {priorInspection
                          ? `${priorInspection.dueDate} (${priorInspection.slaDays}d)`
                          : '—'}
                      </div>
                      <div className="col-span-4 font-mono text-[11px] font-semibold text-[#121417] dark:text-[#F9FAFB] tabular-nums flex items-center gap-1.5">
                        <span>{activeInspection.dueDate}</span>
                        <span className="text-[#9A5D00] dark:text-[#FFB700]">({activeInspection.slaDays}d)</span>
                      </div>
                    </div>

                    {/* Human-Review Badge */}
                    <div className="py-2.5 grid grid-cols-12 gap-2 items-center">
                      <div className="col-span-4 text-[#1E2229]/70 dark:text-[#D1D5DB]">{t.policy.rowHumanReview}</div>
                      <div className="col-span-4 text-[11px] font-mono text-[#1E2229]/55 dark:text-[#9CA3AF]">
                        {priorInspection
                          ? priorInspection.humanReview
                            ? t.policy.reviewRequired
                            : t.policy.autoDispatch
                          : '—'}
                      </div>
                      <div className="col-span-4">
                        <span
                          className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md font-mono text-[11px] font-semibold ${
                            activeInspection.humanReview
                              ? 'bg-[#FEF2F2] border border-[#A63A24]/30 text-[#A63A24] dark:bg-[#230E12] dark:border-[#EF4444]/35 dark:text-[#FCA5A5]'
                              : 'bg-[#ECFDF5] border border-[#16794C]/30 text-[#16794C] dark:bg-[#0D2018] dark:border-[#10B981]/35 dark:text-[#34D399]'
                          }`}
                        >
                          {activeInspection.humanReview && (
                            <span
                              aria-hidden="true"
                              className="w-1.5 h-1.5 rounded-full bg-[#EF4444] animate-pulse shrink-0 opacity-0 dark:opacity-100"
                            />
                          )}
                          <UserCheck className="w-3 h-3 shrink-0" />
                          <span>
                            {activeInspection.humanReview ? t.policy.humanReview : t.policy.autoDispatch}
                          </span>
                        </span>
                      </div>
                    </div>

                    {/* Identity-Masking Badge */}
                    <div className="py-2.5 grid grid-cols-12 gap-2 items-center">
                      <div className="col-span-4 text-[#1E2229]/70 dark:text-[#D1D5DB]">{t.policy.rowIdentityMasking}</div>
                      <div className="col-span-4 text-[11px] font-mono text-[#1E2229]/55 dark:text-[#9CA3AF]">
                        {priorInspection
                          ? priorInspection.identityMasked
                            ? t.policy.masked
                            : t.policy.standard
                          : '—'}
                      </div>
                      <div className="col-span-4">
                        <span
                          className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md font-mono text-[11px] font-semibold ${
                            activeInspection.identityMasked
                              ? 'bg-[#FFF8EB] border border-[#9A5D00]/30 text-[#9A5D00] dark:bg-[#1C1206] dark:border-[#FF9933]/35 dark:text-[#FFB700]'
                              : 'bg-[#FAF4E0] border border-[#1E2229]/12 text-[#1E2229]/75 dark:bg-[#111111] dark:border-white/[0.12] dark:text-[#D1D5DB]'
                          }`}
                        >
                          {activeInspection.identityMasked ? (
                            <EyeOff className="w-3 h-3 shrink-0" />
                          ) : (
                            <Lock className="w-3 h-3 shrink-0 opacity-60" />
                          )}
                          <span>
                            {activeInspection.identityMasked ? t.policy.identityMasked : t.policy.standard}
                          </span>
                        </span>
                      </div>
                    </div>

                    {/* Missing / Invalid Fields */}
                    <div className="py-3 grid grid-cols-12 gap-2 items-start leading-relaxed">
                      <div className="col-span-4 text-[#1E2229]/70 dark:text-[#D1D5DB] pt-0.5">{t.policy.rowMissingInvalid}</div>
                      <div className="col-span-4 font-mono text-[11px] text-[#1E2229]/55 dark:text-[#9CA3AF] pt-0.5">
                        {priorInspection
                          ? priorInspection.missingFields.length + priorInspection.invalidFields.length === 0
                            ? t.policy.complete
                            : `${priorInspection.missingFields.length}m / ${priorInspection.invalidFields.length}inv`
                          : '—'}
                      </div>
                      <div className="col-span-4 font-mono text-[11px] min-w-0 leading-relaxed">
                        {activeInspection.missingFields.length === 0 &&
                        activeInspection.invalidFields.length === 0 ? (
                          <span className="text-[#16794C] dark:text-[#34D399]">{t.policy.completeValid}</span>
                        ) : (
                          <div className="space-y-1 text-[#9A5D00] dark:text-[#FFB700]">
                            {activeInspection.missingFields.length > 0 && (
                              <div className="break-words">
                                {t.policy.missingWord} {activeInspection.missingFields.join(', ')}
                              </div>
                            )}
                            {activeInspection.invalidFields.length > 0 && (
                              <div className="text-[#A63A24] dark:text-[#FCA5A5] break-words">
                                {t.policy.invalidWord}{' '}
                                {activeInspection.invalidFields
                                  .map((i) => `${i.field} (${i.reason})`)
                                  .join('; ')}
                              </div>
                            )}
                          </div>
                        )}
                      </div>
                    </div>

                    {/* evidence_mode */}
                    <div className="py-2.5 grid grid-cols-12 gap-2 items-center">
                      <div className="col-span-4 text-[#1E2229]/70 dark:text-[#D1D5DB]">{t.policy.rowEvidenceMode}</div>
                      <div className="col-span-4 font-mono text-[11px] text-[#1E2229]/55 dark:text-[#9CA3AF]">
                        {priorInspection ? priorInspection.evidenceMode : '—'}
                      </div>
                      <div className="col-span-4 font-mono text-[11px] font-semibold text-[#1E40AF] dark:text-[#F9FAFB]">
                        {activeInspection.evidenceMode}{' '}
                        <span className="text-[#1E2229]/50 dark:text-[#9CA3AF] font-normal">
                          ({activeInspection.evidenceEnforced ? t.policy.enforcedWord : t.policy.legacyWord})
                        </span>
                      </div>
                    </div>

                    {/* escalation_hours */}
                    <div className="py-2.5 grid grid-cols-12 gap-2 items-center">
                      <div className="col-span-4 text-[#1E2229]/70 dark:text-[#D1D5DB]">{t.policy.rowEscalationHours}</div>
                      <div className="col-span-4 font-mono text-[11px] text-[#1E2229]/55 dark:text-[#9CA3AF] tabular-nums">
                        {priorInspection ? `${priorInspection.escalationHours}h` : '—'}
                      </div>
                      <div className="col-span-4 font-mono text-[11px] font-semibold text-[#5B3E8C] dark:text-[#FF9933] tabular-nums">
                        {activeInspection.escalationHours}h{' '}
                        <span className="text-[#1E2229]/50 dark:text-[#9CA3AF] font-normal">
                          (Tier L{activeInspection.escalationLevel})
                        </span>
                      </div>
                    </div>
                  </div>
                </div>
              ) : (
                <div className="py-8 text-center text-xs text-[#1E2229]/55 dark:text-[#9CA3AF]">
                  {t.policy.loadingEval}
                </div>
              )}
            </div>

            {/* Interactive Evaluator Controls (Category / Taluka / Answers JSON) */}
            <div className="pt-4 border-t border-[#1E2229]/10 dark:border-white/[0.09] space-y-3">
              <div className="grid grid-cols-1 sm:grid-cols-12 gap-2.5">
                <select
                  value={simCategoryId}
                  onChange={(e) => setSimCategoryId(e.target.value)}
                  aria-label="Category ID"
                  className="sm:col-span-5 min-w-0 min-h-[40px] px-2.5 rounded-lg bg-white dark:bg-[#000000] border border-[#1E2229]/15 dark:border-white/[0.14] text-xs font-mono text-[#121417] dark:text-[#F9FAFB] focus:outline-none focus:border-[#1E2229]/40 dark:focus:border-[#FF9933]/60"
                >
                  {(status?.categories ?? []).map((cat) => (
                    <option key={cat.category_id} value={cat.category_id}>
                      {cat.category_id} — {cat.category_name}
                    </option>
                  ))}
                </select>

                <select
                  value={simTaluka}
                  onChange={(e) => setSimTaluka(e.target.value)}
                  aria-label="Taluka"
                  className="sm:col-span-4 min-w-0 min-h-[40px] px-2.5 rounded-lg bg-white dark:bg-[#000000] border border-[#1E2229]/15 dark:border-white/[0.14] text-xs text-[#121417] dark:text-[#F9FAFB] focus:outline-none focus:border-[#1E2229]/40 dark:focus:border-[#FF9933]/60"
                >
                  {NANDED_TALUKAS.map((tl) => (
                    <option key={tl} value={tl}>
                      {tl}
                    </option>
                  ))}
                </select>

                <button
                  type="button"
                  onClick={() => {
                    setManualSimOverride(true);
                    evaluateEffectiveRule();
                  }}
                  disabled={isSimulating || !simCategoryId}
                  className="sm:col-span-3 dark-btn-glow inline-flex items-center justify-center gap-1.5 min-h-[40px] px-3 rounded-lg border border-[#1E2229]/15 dark:border-[#FF9933]/40 bg-[#FAF4E0] hover:bg-[#F3EBD0] dark:bg-[#FF9933]/15 dark:hover:bg-[#FF9933]/25 text-xs font-semibold text-[#121417] dark:text-[#FFB700] disabled:opacity-50 transition-colors whitespace-nowrap"
                >
                  {isSimulating ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
                  ) : (
                    <ArrowRight className="w-3.5 h-3.5 shrink-0" />
                  )}
                  <span>{t.policy.reEvaluateBtn}</span>
                </button>
              </div>

              <input
                type="text"
                value={simAnswersJson}
                onChange={(e) => setSimAnswersJson(e.target.value)}
                placeholder={t.policy.answersPlaceholder}
                aria-label="Optional answers JSON input"
                className="w-full min-h-[40px] px-3 rounded-lg bg-white dark:bg-[#000000] border border-[#1E2229]/15 dark:border-white/[0.14] font-mono text-[11px] text-[#121417] dark:text-[#F9FAFB] placeholder:text-[#1E2229]/40 dark:placeholder:text-[#9CA3AF]/60 focus:outline-none focus:border-[#1E2229]/40 dark:focus:border-[#FF9933]/60"
              />

              {simError && (
                <div className="text-xs text-[#A63A24] dark:text-[#FCA5A5] font-mono">{simError}</div>
              )}
            </div>
          </div>
        </div>

        {/* Live Open-Case Re-evaluation Diff Table */}
        {lastReeval && (
          <div className="animate-fade-lift rounded-2xl border border-[#1E2229]/12 dark:border-white/[0.11] bg-[#FFFDF5] dark:bg-[#09090B] shadow-sm dark:shadow-none p-5 sm:p-6 space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <div className="text-xs font-mono text-[#1E40AF] dark:text-[#FF9933]">
                  {t.policy.reevalKicker} · {lastReeval.fromVersion} &rarr; {lastReeval.toVersion} · {t.policy.reevalDemoDate} {lastReeval.demoDate}
                </div>
                <h2 className="font-display text-lg font-semibold text-[#121417] dark:text-[#F9FAFB] mt-0.5">
                  {t.policy.reevalTitle}
                </h2>
              </div>
              <div className="flex flex-wrap items-center gap-3 font-mono text-xs text-[#1E2229]/75 dark:text-[#D1D5DB] tabular-nums">
                <span>
                  {t.policy.reevalOpen}{' '}
                  <strong className="text-[#121417] dark:text-[#F9FAFB]">{lastReeval.totalOpenCases}</strong>
                </span>
                <span aria-hidden="true">·</span>
                <span>
                  {t.policy.reevalChanged}{' '}
                  <strong className="text-[#16794C] dark:text-[#34D399]">{lastReeval.changedCasesCount}</strong>
                </span>
                <span aria-hidden="true">·</span>
                <span>
                  {t.policy.reevalOverdue}{' '}
                  <strong className="text-[#9A5D00] dark:text-[#FFB700]">{lastReeval.overdueCasesCount}</strong>
                </span>
                {lastReeval.humanInterventionCount > 0 && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span>
                      {t.policy.reevalIntervention}{' '}
                      <strong className="text-[#A63A24] dark:text-[#FCA5A5]">{lastReeval.humanInterventionCount}</strong>
                    </span>
                  </>
                )}
                {lastReeval.diffs.length > 5 && (
                  <button
                    type="button"
                    onClick={() => setShowAllDiffs((prev) => !prev)}
                    className="dark-btn-glow inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-[#1E2229]/15 dark:border-white/[0.14] bg-white dark:bg-[#000000] font-sans text-xs font-semibold text-[#121417] dark:text-[#FFB700] hover:bg-[#FAF4E0] dark:hover:bg-[#18181B] transition-colors whitespace-nowrap"
                  >
                    {showAllDiffs ? (
                      <>
                        <ChevronUp className="w-3.5 h-3.5" strokeWidth={2} />
                        <span>Show top 5</span>
                      </>
                    ) : (
                      <>
                        <ChevronDown className="w-3.5 h-3.5" strokeWidth={2} />
                        <span>Show all ({lastReeval.diffs.length})</span>
                      </>
                    )}
                  </button>
                )}
              </div>
            </div>

            <div className="overflow-x-auto border-t border-[#1E2229]/10 dark:border-white/[0.09] pt-2">
              {lastReeval.diffs.length === 0 ? (
                <div className="py-6 text-center text-xs text-[#1E2229]/55 dark:text-[#9CA3AF]">
                  {t.policy.reevalEmpty}
                </div>
              ) : (
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="border-b border-[#1E2229]/12 dark:border-white/[0.11] text-[11px] text-[#1E2229]/60 dark:text-[#9CA3AF]">
                      <th className="py-2.5 pr-4">{t.policy.colCaseSubmitted}</th>
                      <th className="py-2.5 pr-4">{t.policy.colDepartment}</th>
                      <th className="py-2.5 pr-4">{t.policy.colSlaDue}</th>
                      <th className="py-2.5 pr-4">{t.policy.rowHumanReview}</th>
                      <th className="py-2.5 pr-4">{t.policy.rowMissingInvalid}</th>
                      <th className="py-2.5 pr-4">{t.policy.rowEvidenceMode}</th>
                      <th className="py-2.5">{t.policy.colEscTier}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#1E2229]/[0.08] dark:divide-white/[0.08] font-mono text-[11px] tabular-nums">
                    {(showAllDiffs ? lastReeval.diffs : lastReeval.diffs.slice(0, 5)).map((d) => (
                      <tr
                        key={d.grievanceId}
                        className="hover:bg-[#FAF4E0]/55 dark:hover:bg-white/[0.03] transition-colors align-top"
                      >
                        <td className="py-2.5 pr-4 whitespace-nowrap">
                          <div className="font-bold text-[#121417] dark:text-[#F9FAFB]">{d.grievanceId}</div>
                          <div className="text-[10px] text-[#1E2229]/60 dark:text-[#9CA3AF]">
                            {d.taluka} · {d.originalCreatedAt.slice(0, 10)}
                            {d.isOverdue ? ' · Overdue' : ''}
                          </div>
                        </td>
                        <td className="py-2.5 pr-4 font-sans">
                          {d.department.before === d.department.after ? (
                            <span className="text-[#1E2229]/85 dark:text-[#D1D5DB]">{d.department.after}</span>
                          ) : (
                            <div className="space-y-0.5">
                              <div className="line-through text-[#1E2229]/45 dark:text-[#9CA3AF]/60">{d.department.before}</div>
                              <div className="font-semibold text-[#16794C] dark:text-[#34D399]">
                                &rarr; {d.department.after}
                              </div>
                            </div>
                          )}
                        </td>
                        <td className="py-2.5 pr-4 whitespace-nowrap">
                          <div>
                            {d.slaDays.before}d &rarr; <strong className="text-[#121417] dark:text-[#F9FAFB]">{d.slaDays.after}d</strong>
                          </div>
                          <div className="text-[10px] text-[#1E2229]/60 dark:text-[#9CA3AF]">
                            {d.dueDate.before.slice(0, 10)} &rarr;{' '}
                            <span className="text-[#5B3E8C] dark:text-[#FFB700] font-semibold">
                              {d.dueDate.after.slice(0, 10)}
                            </span>
                          </div>
                        </td>
                        <td className="py-2.5 pr-4 whitespace-nowrap">
                          <span className="text-[#1E2229]/55 dark:text-[#9CA3AF]">{String(d.reviewFlag.before)}</span> &rarr;{' '}
                          <strong
                            className={
                              d.reviewFlag.after
                                ? 'text-[#A63A24] dark:text-[#FCA5A5]'
                                : 'text-[#16794C] dark:text-[#34D399]'
                            }
                          >
                            {String(d.reviewFlag.after)}
                          </strong>
                        </td>
                        <td className="py-2.5 pr-4 max-w-[220px]">
                          {d.missingFields.after.length === 0 &&
                          d.invalidFields.after.length === 0 ? (
                            <span className="text-[#16794C] dark:text-[#34D399]">{t.policy.complete}</span>
                          ) : (
                            <div className="space-y-0.5 text-[#9A5D00] dark:text-[#FFB700]">
                              {d.missingFields.after.length > 0 && (
                                <div>
                                  {t.policy.missingWord} {d.missingFields.after.join(', ')}
                                </div>
                              )}
                              {d.invalidFields.after.length > 0 && (
                                <div className="text-[#A63A24] dark:text-[#FCA5A5]">
                                  {t.policy.invalidWord}{' '}
                                  {d.invalidFields.after
                                    .map((inv) => `${inv.field} (${inv.reason})`)
                                    .join(', ')}
                                </div>
                              )}
                            </div>
                          )}
                        </td>
                        <td className="py-2.5 pr-4 whitespace-nowrap text-[#1E40AF] dark:text-[#F9FAFB]">
                          {d.evidenceMode.before === d.evidenceMode.after
                            ? d.evidenceMode.after
                            : `${d.evidenceMode.before} -> ${d.evidenceMode.after}`}
                        </td>
                        <td className="py-2.5 whitespace-nowrap">
                          <div className="text-[#5B3E8C] dark:text-[#FF9933]">
                            {d.escalationHours.before} &rarr; <strong>{d.escalationHours.after}</strong>h
                          </div>
                          <div className="text-[10px] text-[#1E2229]/60 dark:text-[#9CA3AF]">
                            Tier L{d.escalationLevel.before} &rarr; L{d.escalationLevel.after}
                            {d.needsHumanIntervention.after ? ' · Intervention' : ''}
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>

            {lastReeval.diffs.length > 5 && (
              <div className="pt-2 border-t border-[#1E2229]/10 dark:border-white/[0.08] flex flex-wrap items-center gap-3 md:pr-44 text-xs">
                <span className="font-mono tabular-nums text-[#1E2229]/65 dark:text-[#9CA3AF]">
                  Showing {showAllDiffs ? lastReeval.diffs.length : Math.min(5, lastReeval.diffs.length)} of {lastReeval.diffs.length} cases
                </span>
                <button
                  type="button"
                  onClick={() => setShowAllDiffs((prev) => !prev)}
                  className="dark-btn-glow inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-[#1E2229]/15 dark:border-white/[0.14] bg-white dark:bg-[#000000] text-[#121417] dark:text-[#FF9933] font-semibold hover:bg-[#FAF4E0] dark:hover:bg-[#18181B] transition-colors whitespace-nowrap"
                >
                  {showAllDiffs ? (
                    <>
                      <ChevronUp className="w-3.5 h-3.5" strokeWidth={2} />
                      <span>Show top 5</span>
                    </>
                  ) : (
                    <>
                      <ChevronDown className="w-3.5 h-3.5" strokeWidth={2} />
                      <span>Show all ({lastReeval.diffs.length})</span>
                    </>
                  )}
                </button>
              </div>
            )}
          </div>
        )}

        {/* 4. Policy Version Log & Active Table Inspector */}
        <div className="animate-fade-lift rounded-2xl border border-[#1E2229]/12 dark:border-white/[0.11] bg-[#FFFDF5] dark:bg-[#09090B] shadow-sm dark:shadow-none p-5 sm:p-6 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <History className="w-4 h-4 text-[#5B3E8C] dark:text-[#FF9933]" strokeWidth={1.75} />
              <h2 className="font-display text-lg font-semibold text-[#121417] dark:text-[#F9FAFB]">
                {t.policy.logTitle}
              </h2>
            </div>

            <div className="flex flex-wrap gap-1 p-1 rounded-xl bg-white dark:bg-[#000000] border border-[#1E2229]/12 dark:border-white/[0.12]">
              {(
                [
                  { id: 'log', label: `${t.policy.tabVersionLog} (${status?.versionLog.length ?? 0})` },
                  { id: 'local_rules', label: `local_rules (${status?.localRules.length ?? 0})` },
                  { id: 'categories', label: `categories (${status?.categories.length ?? 0})` },
                  { id: 'departments', label: `departments (${status?.departments.length ?? 0})` },
                  { id: 'fields', label: `fields (${status?.fields.length ?? 0})` },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setInspectorTab(tab.id)}
                  className={`px-3 py-1.5 rounded-lg text-xs font-medium transition-colors whitespace-nowrap shrink-0 tabular-nums ${
                    inspectorTab === tab.id
                      ? 'bg-[#121417] text-[#FCF6DF] dark:bg-[#FF9933] dark:text-[#000000] font-semibold'
                      : 'text-[#1E2229]/70 hover:text-[#121417] dark:text-[#9CA3AF] dark:hover:text-[#F9FAFB]'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>
          </div>

          <div className="overflow-x-auto border-t border-[#1E2229]/10 dark:border-white/[0.09] pt-2">
            {inspectorTab === 'log' && (
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="border-b border-[#1E2229]/12 dark:border-white/[0.11] text-[11px] font-medium text-[#1E2229]/60 dark:text-[#9CA3AF]">
                    <th className="py-2.5 pr-4">{t.policy.colVersion}</th>
                    <th className="py-2.5 pr-4">{t.policy.colTimestamp}</th>
                    <th className="py-2.5 pr-4">{t.policy.colOutcome}</th>
                    <th className="py-2.5 pr-4">{t.policy.colCounts}</th>
                    <th className="py-2.5 pr-4">{t.policy.colIdempotency}</th>
                    <th className="py-2.5">{t.policy.colHashReject}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#1E2229]/[0.08] dark:divide-white/[0.08] tabular-nums">
                  {(status?.versionLog ?? []).length === 0 ? (
                    <tr>
                      <td colSpan={6} className="py-6 text-center text-[#1E2229]/55 dark:text-[#9CA3AF]">
                        {t.policy.logEmpty}
                      </td>
                    </tr>
                  ) : (
                    (status?.versionLog ?? []).map((entry) => (
                      <tr
                        key={entry.id}
                        className="hover:bg-[#FAF4E0]/55 dark:hover:bg-white/[0.03] transition-colors"
                      >
                        <td className="py-2.5 pr-4 font-mono font-semibold text-[#121417] dark:text-[#F9FAFB] whitespace-nowrap">
                          <span>{entry.versionName}</span>
                          {entry.isCurrent && (
                            <span className="ml-2 text-[10px] font-mono text-[#16794C] dark:text-[#34D399]">
                              · {t.policy.currentTag}
                            </span>
                          )}
                        </td>
                        <td className="py-2.5 pr-4 font-mono text-[11px] text-[#1E2229]/70 dark:text-[#9CA3AF] whitespace-nowrap">
                          {formatDateTime(entry.timestamp)}
                        </td>
                        <td className="py-2.5 pr-4 whitespace-nowrap">
                          <span
                            className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md font-mono text-[11px] font-semibold ${
                              entry.status === 'ACTIVE'
                                ? 'bg-[#ECFDF5] text-[#16794C] dark:bg-[#0D2018] dark:text-[#34D399]'
                                : 'bg-[#FEF2F2] text-[#A63A24] dark:bg-[#230E12] dark:text-[#FCA5A5]'
                            }`}
                          >
                            {entry.status === 'ACTIVE' ? (
                              <CheckCircle2 className="w-3 h-3" />
                            ) : (
                              <AlertTriangle className="w-3 h-3" />
                            )}
                            {entry.status}
                          </span>
                        </td>
                        <td className="py-2.5 pr-4 font-mono text-[#1E2229]/85 dark:text-[#D1D5DB] whitespace-nowrap">
                          {entry.rowCounts.departments} / {entry.rowCounts.categories} /{' '}
                          {entry.rowCounts.localRules} / {entry.rowCounts.fields}
                        </td>
                        <td className="py-2.5 pr-4 font-mono text-[11px] text-[#1E40AF] dark:text-[#34D399] whitespace-nowrap">
                          {entry.idempotentReplay ? t.policy.zeroDupReplay : t.policy.zeroDup}
                        </td>
                        <td className="py-2.5">
                          {entry.errorDetails ? (
                            <span className="text-[#A63A24] dark:text-[#FCA5A5] font-mono text-[11px]">
                              {entry.errorDetails.file} row {entry.errorDetails.row}:{' '}
                              {entry.errorDetails.reason}
                            </span>
                          ) : (
                            <span className="font-mono text-[11px] text-[#1E2229]/55 dark:text-[#9CA3AF]">
                              sha256:{entry.contentHash}
                            </span>
                          )}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            )}

            {inspectorTab === 'local_rules' && (
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="border-b border-[#1E2229]/12 dark:border-white/[0.11] text-[11px] text-[#1E2229]/60 dark:text-[#9CA3AF]">
                    <th className="py-2.5 pr-4">category_id</th>
                    <th className="py-2.5 pr-4">taluka</th>
                    <th className="py-2.5 pr-4">override department_id</th>
                    <th className="py-2.5 pr-4">sla_days</th>
                    <th className="py-2.5 pr-4">escalation_hours</th>
                    <th className="py-2.5 pr-4">evidence_mode</th>
                    <th className="py-2.5 pr-4">required_fields</th>
                    <th className="py-2.5">require_review</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#1E2229]/[0.08] dark:divide-white/[0.08] font-mono tabular-nums">
                  {(status?.localRules ?? []).length === 0 ? (
                    <tr>
                      <td colSpan={8} className="py-6 text-center text-[#1E2229]/55 dark:text-[#9CA3AF] font-sans">
                        {t.policy.localRulesEmpty}
                      </td>
                    </tr>
                  ) : (
                    (status?.localRules ?? []).map((r) => (
                      <tr
                        key={`${r.category_id}::${r.taluka}`}
                        className="hover:bg-[#FAF4E0]/55 dark:hover:bg-white/[0.03]"
                      >
                        <td className="py-2.5 pr-4 font-semibold text-[#121417] dark:text-[#F9FAFB]">{r.category_id}</td>
                        <td className="py-2.5 pr-4 dark:text-[#D1D5DB]">{r.taluka}</td>
                        <td className="py-2.5 pr-4 text-[#1E40AF] dark:text-[#34D399]">{r.department_id || '—'}</td>
                        <td className="py-2.5 pr-4 dark:text-[#D1D5DB]">{r.sla_days ?? '—'}</td>
                        <td className="py-2.5 pr-4 text-[#5B3E8C] dark:text-[#FF9933]">
                          {r.escalation_hours_spec ?? r.escalation_hours ?? '—'}
                        </td>
                        <td className="py-2.5 pr-4 dark:text-[#D1D5DB]">{r.evidence_mode || '—'}</td>
                        <td className="py-2.5 pr-4 text-[#9A5D00] dark:text-[#FFB700]">{r.required_fields || '—'}</td>
                        <td className="py-2.5 dark:text-[#D1D5DB]">
                          {r.require_review === null || r.require_review === undefined
                            ? '—'
                            : r.require_review
                            ? 'True'
                            : 'False'}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            )}

            {inspectorTab === 'categories' && (
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="border-b border-[#1E2229]/12 dark:border-white/[0.11] text-[11px] text-[#1E2229]/60 dark:text-[#9CA3AF]">
                    <th className="py-2.5 pr-4">category_id</th>
                    <th className="py-2.5 pr-4">category_name</th>
                    <th className="py-2.5 pr-4">department_id</th>
                    <th className="py-2.5 pr-4">sla / esc</th>
                    <th className="py-2.5 pr-4">evidence_mode</th>
                    <th className="py-2.5 pr-4">required_fields</th>
                    <th className="py-2.5 pr-4">sensitive</th>
                    <th className="py-2.5 pr-4">identity_hiding</th>
                    <th className="py-2.5">auto_resolution_allowed</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#1E2229]/[0.08] dark:divide-white/[0.08] tabular-nums">
                  {(status?.categories ?? []).map((c) => (
                    <tr
                      key={c.category_id}
                      className="hover:bg-[#FAF4E0]/55 dark:hover:bg-white/[0.03]"
                    >
                      <td className="py-2.5 pr-4 font-mono font-semibold text-[#121417] dark:text-[#F9FAFB]">{c.category_id}</td>
                      <td className="py-2.5 pr-4 dark:text-[#D1D5DB]">{c.category_name}</td>
                      <td className="py-2.5 pr-4 font-mono text-[#1E40AF] dark:text-[#34D399]">{c.department_id}</td>
                      <td className="py-2.5 pr-4 font-mono whitespace-nowrap text-[#5B3E8C] dark:text-[#FF9933]">
                        {c.sla_days}d · {c.escalation_hours_spec ?? c.escalation_hours ?? '24|12'}h
                      </td>
                      <td className="py-2.5 pr-4 font-mono dark:text-[#D1D5DB]">{c.evidence_mode ?? 'none'}</td>
                      <td className="py-2.5 pr-4 font-mono text-[11px] text-[#9A5D00] dark:text-[#FFB700]">
                        {c.required_fields || '—'}
                      </td>
                      <td className="py-2.5 pr-4 font-mono dark:text-[#D1D5DB]">{c.sensitive ? 'True' : 'False'}</td>
                      <td className="py-2.5 pr-4 font-mono dark:text-[#D1D5DB]">{c.identity_hiding ? 'True' : 'False'}</td>
                      <td className="py-2.5 font-mono dark:text-[#D1D5DB]">
                        {c.auto_resolution_allowed ? 'True' : 'False'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}

            {inspectorTab === 'departments' && (
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="border-b border-[#1E2229]/12 dark:border-white/[0.11] text-[11px] text-[#1E2229]/60 dark:text-[#9CA3AF]">
                    <th className="py-2.5 pr-4">department_id</th>
                    <th className="py-2.5 pr-4">department_name</th>
                    <th className="py-2.5 pr-4">{t.policy.dutyOfficerCol}</th>
                    <th className="py-2.5 pr-4">taluka</th>
                    <th className="py-2.5 pr-4">escalation</th>
                    <th className="py-2.5">mock_webhook_id</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#1E2229]/[0.08] dark:divide-white/[0.08] tabular-nums">
                  {(status?.departments ?? []).map((d) => (
                    <tr
                      key={d.department_id}
                      className="hover:bg-[#FAF4E0]/55 dark:hover:bg-white/[0.03]"
                    >
                      <td className="py-2.5 pr-4 font-mono font-semibold text-[#121417] dark:text-[#F9FAFB]">{d.department_id}</td>
                      <td className="py-2.5 pr-4 dark:text-[#D1D5DB]">{d.department_name}</td>
                      <td className="py-2.5 pr-4 text-[#1E2229]/80 dark:text-[#D1D5DB]">
                        {d.officer_name || `${d.department_name} Duty Officer`}
                      </td>
                      <td className="py-2.5 pr-4 font-mono text-[#1E2229]/70 dark:text-[#9CA3AF]">{d.taluka}</td>
                      <td className="py-2.5 pr-4 font-mono text-[#5B3E8C] dark:text-[#FF9933]">
                        {d.escalation_hours_spec ?? d.escalation_hours ?? '—'}
                      </td>
                      <td className="py-2.5 font-mono text-[#16794C] dark:text-[#34D399]">
                        {d.mock_webhook_id}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}

            {inspectorTab === 'fields' && (
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="border-b border-[#1E2229]/12 dark:border-white/[0.11] text-[11px] text-[#1E2229]/60 dark:text-[#9CA3AF]">
                    <th className="py-2.5 pr-4">field_id</th>
                    <th className="py-2.5 pr-4">prompt</th>
                    <th className="py-2.5 pr-4">type</th>
                    <th className="py-2.5 pr-4">constraint</th>
                    <th className="py-2.5 pr-4">category_id</th>
                    <th className="py-2.5 pr-4">required</th>
                    <th className="py-2.5">sensitive / pii</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#1E2229]/[0.08] dark:divide-white/[0.08] tabular-nums">
                  {(status?.fields ?? []).length === 0 ? (
                    <tr>
                      <td colSpan={7} className="py-6 text-center text-[#1E2229]/55 dark:text-[#9CA3AF]">
                        {t.policy.fieldsEmpty}
                      </td>
                    </tr>
                  ) : (
                    (status?.fields ?? []).map((f) => (
                      <tr
                        key={f.field_id}
                        className="hover:bg-[#FAF4E0]/55 dark:hover:bg-white/[0.03]"
                      >
                        <td className="py-2.5 pr-4 font-mono font-semibold text-[#121417] dark:text-[#F9FAFB]">{f.field_id}</td>
                        <td className="py-2.5 pr-4 dark:text-[#D1D5DB]">{f.prompt || f.field_name || f.field_id}</td>
                        <td className="py-2.5 pr-4 font-mono text-[#1E40AF] dark:text-[#34D399]">{f.field_type}</td>
                        <td className="py-2.5 pr-4 font-mono text-[11px] text-[#9A5D00] dark:text-[#FFB700]">
                          {f.constraint ||
                            (f.min_value !== null && f.min_value !== undefined
                              ? `${f.min_value}..${f.max_value ?? ''}`
                              : '') ||
                            f.options ||
                            '—'}
                        </td>
                        <td className="py-2.5 pr-4 font-mono dark:text-[#D1D5DB]">{f.category_id || 'ALL'}</td>
                        <td className="py-2.5 pr-4 font-mono dark:text-[#D1D5DB]">{f.required ? 'True' : 'False'}</td>
                        <td className="py-2.5 font-mono dark:text-[#D1D5DB]">
                          {f.sensitive || f.pii ? t.policy.protectedWord : t.policy.standardWord}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            )}
          </div>
        </div>
      </div>
    </section>
  );
};
