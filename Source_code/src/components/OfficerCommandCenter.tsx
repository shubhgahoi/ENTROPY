import React, { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  AlertTriangle,
  ArrowUpRight,
  BarChart3,
  Camera,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  ExternalLink,
  Eye,
  Image as ImageIcon,
  Layers,
  Loader2,
  Lock,
  Mail,
  MapPin,
  MessageSquare,
  PieChart,
  Search,
  Send,
  Shield,
  ShieldCheck,
  Sparkles,
  Trash2,
  UserCheck,
  X,
} from 'lucide-react';
import {
  DEPARTMENTS,
  DuplicateCluster,
  GrievanceTicket,
  NANDED_TALUKAS,
  SimulatedDispatch,
  TicketPriority,
  TicketStatus,
} from '../types.ts';
import {
  formatClockTime,
  getPriorityTextStyle,
  getSlaRemainingInfo,
  getStatusTextStyle,
  isDisputedStatus,
  isResolvedStatus,
} from '../utils/format.ts';
import { useLanguage } from '../i18n.tsx';
import { SignaturePad } from './SignaturePad.tsx';
import { CameraCaptureModal } from './CameraCaptureModal.tsx';
import { compressImageFileToDataUrl } from '../utils/image.ts';
import { safeFetchJson } from '../utils/api.ts';
import { WorkflowLoopDemoCard } from './WorkflowLoopDemoCard.tsx';
import { FieldVerificationDemoCard } from './FieldVerificationDemoCard.tsx';
import { EscalationClockDemoCard } from './EscalationClockDemoCard.tsx';
import {
  COMPULSORY_SIGNATURE_ERROR,
  computeEffectiveSlaRisk,
  evaluateRouting,
  validateOfficerSignatureInput,
  type ActivePolicySnapshotLike,
} from '../utils/humanReviewGuard.ts';
import { getClientPolicyStatus } from '../utils/clientPolicyEngine.ts';

function evaluateTicketHumanReview(
  ticket: GrievanceTicket,
  activePolicy?: ActivePolicySnapshotLike | null
) {
  return evaluateRouting(ticket, activePolicy);
}

function isTicketUnderHumanReview(
  ticket: GrievanceTicket,
  activePolicy?: ActivePolicySnapshotLike | null
): boolean {
  return evaluateRouting(ticket, activePolicy).requiresHumanReview;
}

function mapTicketToChartDepartment(ticket: GrievanceTicket): string {
  const raw = String(ticket.department ?? '').trim();
  const lower = raw.toLowerCase();
  const ctx = `${lower} ${String(ticket.title ?? '').toLowerCase()} ${String(ticket.categoryId ?? '').toLowerCase()}`;

  // Exact canonical match first
  if ((DEPARTMENTS as readonly string[]).includes(raw)) return raw;

  if (
    /(water|pipe|leak|tap|drinking|borewell|sewer|drain|storm|hydro|jal|water supply|sanitation)/.test(
      lower
    ) &&
    !/(health|hospital|clinic|medical|hygiene|garbage|waste|solid waste)/.test(lower)
  ) {
    return 'Water Supply & Sanitation';
  }
  if (/(road|pwd|public works|pothole|bridge|asphalt|highway|footpath|infra|traffic|construction|civil|building|encroach)/.test(lower)) {
    return 'Public Works & Roads';
  }
  if (/(electric|power|street\s*light|lamp|transformer|wire|grid|energy|lighting|msedcl)/.test(lower)) {
    return 'Electricity & Streetlights';
  }
  if (/(health|hygiene|hospital|clinic|medical|sanitation|garbage|waste|mosquito|fogging|pest|toilet|food|animal|dog|swachh)/.test(lower)) {
    return 'Health & Hygiene';
  }
  if (/(revenue|land|property|tax|record|certificate|patwari|ration|civic|admin|welfare|education|school|transport|park|garden|women|police|safety|security|complaint)/.test(lower)) {
    return 'Revenue & Land Records';
  }
  if (/(agri|farm|crop|irrigat|canal|seed|fertiliz|animal husbandry|veterinary)/.test(lower)) {
    return 'Agriculture & Irrigation';
  }

  // Fallback inspection using ticket title / category context (e.g. when dept is a code like D01 / D02)
  if (/(water|pipe|leak|drain|sewer|c003|c004)/.test(ctx)) return 'Water Supply & Sanitation';
  if (/(road|pothole|pwd|bridge|c001|c002)/.test(ctx)) return 'Public Works & Roads';
  if (/(light|electric|power|wire|c005|c006)/.test(ctx)) return 'Electricity & Streetlights';
  if (/(garbage|waste|health|clinic|c007|c008)/.test(ctx)) return 'Health & Hygiene';
  if (/(farm|crop|canal|irrigat|c014)/.test(ctx)) return 'Agriculture & Irrigation';
  if (/(land|tax|record|certificate|c019)/.test(ctx)) return 'Revenue & Land Records';

  return raw || 'Revenue & Land Records';
}

interface OfficerCommandCenterProps {
  tickets: GrievanceTicket[];
  clusters: DuplicateCluster[];
  dispatches: SimulatedDispatch[];
  onRefreshState: () => Promise<void>;
}

const PRIORITY_CHART_CONFIG: Array<{
  key: TicketPriority;
  color: string;
}> = [
  { key: 'Critical', color: '#D96B52' },
  { key: 'High', color: '#E59853' },
  { key: 'Low', color: '#9CB5A8' },
  { key: 'Medium', color: '#79A395' },
];

function polarToCartesian(cx: number, cy: number, radius: number, angleDeg: number) {
  const rad = ((angleDeg - 90) * Math.PI) / 180;
  return {
    x: cx + radius * Math.cos(rad),
    y: cy + radius * Math.sin(rad),
  };
}

function describeDonutArc(
  cx: number,
  cy: number,
  outerRadius: number,
  innerRadius: number,
  startAngle: number,
  endAngle: number
): string {
  const outerStart = polarToCartesian(cx, cy, outerRadius, startAngle);
  const outerEnd = polarToCartesian(cx, cy, outerRadius, endAngle);
  const innerEnd = polarToCartesian(cx, cy, innerRadius, endAngle);
  const innerStart = polarToCartesian(cx, cy, innerRadius, startAngle);
  const largeArcFlag = endAngle - startAngle > 180 ? 1 : 0;

  return [
    `M ${outerStart.x.toFixed(2)} ${outerStart.y.toFixed(2)}`,
    `A ${outerRadius} ${outerRadius} 0 ${largeArcFlag} 1 ${outerEnd.x.toFixed(2)} ${outerEnd.y.toFixed(2)}`,
    `L ${innerEnd.x.toFixed(2)} ${innerEnd.y.toFixed(2)}`,
    `A ${innerRadius} ${innerRadius} 0 ${largeArcFlag} 0 ${innerStart.x.toFixed(2)} ${innerStart.y.toFixed(2)}`,
    'Z',
  ].join(' ');
}

export const OfficerCommandCenter: React.FC<OfficerCommandCenterProps> = ({
  tickets,
  clusters,
  dispatches,
  onRefreshState,
}) => {
  const {
    t,
    translateStatus,
    translatePriority,
    translateTaluka,
    translateDepartment,
    formatRelativeLocalized,
    formatSlaLocalized,
  } = useLanguage();

  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<string>('All');
  const [talukaFilter, setTalukaFilter] = useState<string>('All');
  const [deptFilter, setDeptFilter] = useState<string>('All');
  const [isQueueExpanded, setIsQueueExpanded] = useState(true);
  const [showAllQueueRows, setShowAllQueueRows] = useState(false);
  const [showAllClusters, setShowAllClusters] = useState(false);

  const [selectedTicketId, setSelectedTicketId] = useState<string | null>(null);
  const [editStatus, setEditStatus] = useState<TicketStatus>('In Progress');
  const [editOfficer, setEditOfficer] = useState('');
  const [resolutionNotes, setResolutionNotes] = useState('');
  const [isSavingTicket, setIsSavingTicket] = useState(false);

  // Vision Verification & Bulk Cluster Resolution
  const [afterPhotoData, setAfterPhotoData] = useState<string | null>(null);
  const [afterPhotoName, setAfterPhotoName] = useState<string | null>(null);
  const [isAfterCameraOpen, setIsAfterCameraOpen] = useState(false);
  const [isCheckingVisionPreview, setIsCheckingVisionPreview] = useState(false);
  const [visionPreviewNote, setVisionPreviewNote] = useState<string | null>(null);
  const [resolveCluster, setResolveCluster] = useState(false);
  const [isResolvingVision, setIsResolvingVision] = useState(false);
  const [resolveFeedback, setResolveFeedback] = useState<string | null>(null);
  const [inspectorSignatureData, setInspectorSignatureData] = useState<string | null>(null);
  const [signatureMode, setSignatureMode] = useState<'canvas' | 'typed'>('canvas');
  const [signatureCleared, setSignatureCleared] = useState(false);
  const [typedOfficerName, setTypedOfficerName] = useState('');
  const [typedBadgeId, setTypedBadgeId] = useState('');
  const [typedConfirmed, setTypedConfirmed] = useState(false);
  const afterPhotoInputRef = useRef<HTMLInputElement | null>(null);

  const [isAnalyzing, setIsAnalyzing] = useState(false);
  const [isEscalating, setIsEscalating] = useState(false);
  const [analysisResult, setAnalysisResult] = useState<{
    actionPlan: string;
    verificationChecklist: string[];
    escalationAdvice: string;
  } | null>(null);
  const [drawerError, setDrawerError] = useState<string | null>(null);

  const [dispatchingClusterId, setDispatchingClusterId] = useState<string | null>(null);
  const [hoveredDept, setHoveredDept] = useState<string | null>(null);
  const [hoveredPriority, setHoveredPriority] = useState<TicketPriority | null>(null);

  const [activePolicy, setActivePolicy] = useState<ActivePolicySnapshotLike | null>(() => {
    try {
      return getClientPolicyStatus();
    } catch {
      return null;
    }
  });

  useEffect(() => {
    let cancelled = false;
    safeFetchJson<ActivePolicySnapshotLike>('/api/policy/status')
      .then(({ res, data }) => {
        if (
          !cancelled &&
          res.ok &&
          data &&
          (Array.isArray(data.categories) || Array.isArray(data.localRules))
        ) {
          setActivePolicy(data);
        }
      })
      .catch(() => {
        // Keep client snapshot fallback when backend policy endpoint is unreachable.
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const departmentChartData = useMemo(() => {
    const counts = new Map<string, number>();
    for (const dept of DEPARTMENTS) {
      counts.set(dept, 0);
    }
    const extras: string[] = [];
    for (const ticket of tickets) {
      const key = mapTicketToChartDepartment(ticket);
      if (!counts.has(key)) {
        counts.set(key, 0);
        extras.push(key);
      }
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }
    const base = DEPARTMENTS.map((dept) => ({
      department: dept,
      shortLabel: t.officer.shortDepartments[dept] || dept,
      count: counts.get(dept) ?? 0,
    }));
    const extraBars = extras.map((dept) => ({
      department: dept,
      shortLabel: dept.length > 13 ? `${dept.slice(0, 12)}…` : dept,
      count: counts.get(dept) ?? 0,
    }));
    return [...base, ...extraBars];
  }, [tickets, t.officer.shortDepartments]);

  const priorityChartData = useMemo(() => {
    const counts: Record<TicketPriority, number> = {
      Critical: 0,
      High: 0,
      Low: 0,
      Medium: 0,
    };
    for (const ticket of tickets) {
      if (ticket.priority in counts) {
        counts[ticket.priority] += 1;
      }
    }
    const total = tickets.length;
    let currentAngle = 0;
    return PRIORITY_CHART_CONFIG.map((cfg) => {
      const count = counts[cfg.key];
      const pct = total > 0 ? Math.round((count / total) * 100) : 0;
      const sweep = total > 0 ? (count / total) * 360 : 0;
      const startAngle = currentAngle;
      const endAngle = currentAngle + sweep;
      currentAngle = endAngle;
      return {
        ...cfg,
        count,
        pct,
        startAngle,
        endAngle,
      };
    });
  }, [tickets]);

  const activeHoveredPrioritySlice = useMemo(
    () => priorityChartData.find((item) => item.key === hoveredPriority) ?? null,
    [priorityChartData, hoveredPriority]
  );

  const activeHoveredDeptBar = useMemo(
    () => departmentChartData.find((item) => item.department === hoveredDept) ?? null,
    [departmentChartData, hoveredDept]
  );

  const selectedTicket = useMemo(
    () => tickets.find((tk) => tk.id === selectedTicketId) ?? null,
    [tickets, selectedTicketId]
  );

  const hadSelectedTicketRef = useRef(false);

  useEffect(() => {
    if (selectedTicket) {
      hadSelectedTicketRef.current = true;
      return;
    }
    if (!hadSelectedTicketRef.current) return;
    hadSelectedTicketRef.current = false;
    setAfterPhotoData(null);
    setAfterPhotoName(null);
    setVisionPreviewNote(null);
    setInspectorSignatureData(null);
    setSignatureCleared(false);
    setSignatureMode('canvas');
    setTypedOfficerName('');
    setTypedBadgeId('');
    setTypedConfirmed(false);
    setResolutionNotes('');
    setEditOfficer('');
    setAnalysisResult(null);
    setDrawerError(null);
    setResolveFeedback(null);
    setSelectedTicketId(null);
  }, [selectedTicket]);

  const selectedHumanReviewEval = useMemo(
    () =>
      selectedTicket
        ? evaluateTicketHumanReview(selectedTicket, activePolicy)
        : {
            routingMode: 'AUTO_DISPATCH' as const,
            requiresHumanReview: false,
            requires_human_review: false,
            reasons: [] as string[],
            mustMaskIdentity: false,
          },
    [selectedTicket, activePolicy]
  );

  const selectedRequiresHumanSignature = selectedHumanReviewEval.requiresHumanReview;
  const isSelectedDisputed =
    selectedTicket?.status === 'DISPUTED_REOPENED' || selectedTicket?.status === 'Disputed';

  const effectiveSignatureData = signatureCleared
    ? inspectorSignatureData
    : inspectorSignatureData ??
      (isSelectedDisputed ? null : selectedTicket?.inspectorSignatureUrl ?? null);

  const freshOfficerSignatureCheck = useMemo(
    () =>
      validateOfficerSignatureInput({
        signatureDataUrl: signatureMode === 'canvas' ? effectiveSignatureData : null,
        typedOfficerName: signatureMode === 'typed' ? typedOfficerName : editOfficer,
        typedBadgeId: signatureMode === 'typed' ? typedBadgeId : null,
        typedConfirmed: signatureMode === 'typed' ? typedConfirmed : false,
        fallbackOfficerName: editOfficer,
      }),
    [signatureMode, effectiveSignatureData, typedOfficerName, typedBadgeId, typedConfirmed, editOfficer]
  );

  const hasSavedTypedSignature = Boolean(
    !signatureCleared &&
      !isSelectedDisputed &&
      selectedTicket?.signatureMethod === 'typed_attestation' &&
      selectedTicket?.signedByOfficer &&
      selectedTicket?.signedOfficerBadgeId
  );

  const hasValidOfficerSignature = freshOfficerSignatureCheck.valid || hasSavedTypedSignature;

  const isResolveButtonBlocked = selectedRequiresHumanSignature && !hasValidOfficerSignature;

  const isBlockedByMissingSignature =
    selectedRequiresHumanSignature &&
    isResolvedStatus(editStatus) &&
    !hasValidOfficerSignature;

  const selectedClusterPeers = useMemo(() => {
    if (!selectedTicket?.clusterId) return [];
    return tickets.filter((tk) => tk.clusterId === selectedTicket.clusterId);
  }, [tickets, selectedTicket]);

  const selectedTicketDispatches = useMemo(() => {
    if (!selectedTicket) return [];
    return dispatches.filter((d) => d.grievance_id === selectedTicket.id);
  }, [dispatches, selectedTicket]);

  const slaAlerts = useMemo(() => {
    return tickets
      .filter((tk) => {
        if (isResolvedStatus(tk.status)) return false;
        const sla = getSlaRemainingInfo(tk.slaDeadline, tk.status);
        return (
          sla.breached ||
          sla.hoursDelta < 12 ||
          isDisputedStatus(tk.status)
        );
      })
      .sort(
        (a, b) => new Date(a.slaDeadline).getTime() - new Date(b.slaDeadline).getTime()
      );
  }, [tickets]);

  const filteredQueue = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return tickets.filter((tk) => {
      if (statusFilter !== 'All' && tk.status !== statusFilter) return false;
      if (talukaFilter !== 'All' && tk.taluka !== talukaFilter) return false;
      if (
        deptFilter !== 'All' &&
        String(tk.department) !== deptFilter &&
        mapTicketToChartDepartment(tk) !== deptFilter
      ) {
        return false;
      }
      if (!q) return true;
      return (
        tk.id.toLowerCase().includes(q) ||
        tk.title.toLowerCase().includes(q) ||
        tk.wardOrVillage.toLowerCase().includes(q) ||
        tk.assignedOfficer.toLowerCase().includes(q) ||
        translateTaluka(tk.taluka).toLowerCase().includes(q)
      );
    });
  }, [tickets, searchQuery, statusFilter, talukaFilter, deptFilter, translateTaluka]);

  const openInspector = (ticket: GrievanceTicket) => {
    setSelectedTicketId(ticket.id);
    setEditStatus(ticket.status);
    setEditOfficer(ticket.assignedOfficer);
    setResolutionNotes(ticket.resolutionNotes ?? '');
    setAfterPhotoData(null);
    setAfterPhotoName(null);
    setVisionPreviewNote(null);
    setResolveCluster(false);
    setResolveFeedback(null);
    setInspectorSignatureData(
      ticket.status === 'DISPUTED_REOPENED' || ticket.status === 'Disputed'
        ? null
        : ticket.inspectorSignatureUrl ?? null
    );
    setSignatureCleared(false);
    setSignatureMode(
      ticket.signatureMethod === 'typed_attestation' &&
        ticket.status !== 'DISPUTED_REOPENED' &&
        ticket.status !== 'Disputed'
        ? 'typed'
        : 'canvas'
    );
    setTypedOfficerName(
      ticket.status === 'DISPUTED_REOPENED' || ticket.status === 'Disputed'
        ? ''
        : ticket.signedByOfficer ?? ''
    );
    setTypedBadgeId(
      ticket.status === 'DISPUTED_REOPENED' || ticket.status === 'Disputed'
        ? ''
        : ticket.signedOfficerBadgeId ?? ''
    );
    setTypedConfirmed(false);
    setAnalysisResult(
      ticket.aiActionPlan
        ? {
            actionPlan: ticket.aiActionPlan,
            verificationChecklist: [
              'Verify site rectification with timestamped field log',
              'Confirm service pressure/restoration metrics',
              'Notify citizen reporter for closure sign-off',
            ],
            escalationAdvice: 'Monitor SLA window until closure confirmation.',
          }
        : null
    );
    setDrawerError(null);
  };

  const handleAfterPhotoChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    try {
      const compressed = await compressImageFileToDataUrl(file, 1280, 0.85);
      setAfterPhotoData(compressed);
      setAfterPhotoName(file.name);
      setVisionPreviewNote(null);
      setDrawerError(null);
    } catch (err) {
      setDrawerError(
        err instanceof Error ? err.message : 'After Fix Photo must be PNG, JPEG, or WebP.'
      );
    }
  };

  const handleRunVisionPreview = async () => {
    if (!selectedTicket || !afterPhotoData || isCheckingVisionPreview) return;
    setIsCheckingVisionPreview(true);
    setDrawerError(null);
    try {
      const { data } = await safeFetchJson<{
        verificationNote: string;
        durationMs: number;
      }>(`/api/grievances/${selectedTicket.id}/vision-check`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ after_photo_data: afterPhotoData }),
      });
      setVisionPreviewNote(data.verificationNote);
    } catch (err) {
      setDrawerError(
        err instanceof Error ? err.message : 'Unable to run Before/After AI Vision check.'
      );
    } finally {
      setIsCheckingVisionPreview(false);
    }
  };

  const handleResolveWithVision = async () => {
    if (!selectedTicket || isResolvingVision) return;

    if (isResolveButtonBlocked) {
      setDrawerError(COMPULSORY_SIGNATURE_ERROR);
      document
        .getElementById('officer-signature-section')
        ?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      return;
    }

    setIsResolvingVision(true);
    setDrawerError(null);
    setResolveFeedback(null);

    try {
      const { data } = await safeFetchJson<{
        clusterUpdatedCount: number;
      }>(`/api/grievances/${selectedTicket.id}/resolve`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          resolutionNotes,
          assignedOfficer: editOfficer,
          after_photo_data: afterPhotoData,
          resolve_cluster: resolveCluster,
          inspector_signature_data:
            signatureMode === 'canvas' ? effectiveSignatureData : null,
          typed_officer_name:
            signatureMode === 'typed' ? typedOfficerName : editOfficer,
          typed_badge_id: signatureMode === 'typed' ? typedBadgeId : null,
          typed_confirmed: signatureMode === 'typed' ? typedConfirmed : false,
          clear_signature: signatureCleared && !freshOfficerSignatureCheck.valid,
        }),
      });

      setEditStatus('RESOLVED');
      setAfterPhotoData(null);
      setAfterPhotoName(null);
      setVisionPreviewNote(null);
      setResolveFeedback(
        `${t.officer.resolveOfficerBtn}${
          data.clusterUpdatedCount > 1
            ? ` (${data.clusterUpdatedCount} · ${selectedTicket.clusterId})`
            : ''
        }.`
      );
      await onRefreshState();
    } catch (err) {
      setDrawerError(err instanceof Error ? err.message : 'Vision verification resolve failed.');
    } finally {
      setIsResolvingVision(false);
    }
  };

  const handleSaveCaseUpdate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedTicket || isSavingTicket) return;

    if (selectedRequiresHumanSignature && isResolvedStatus(editStatus) && !hasValidOfficerSignature) {
      setDrawerError(COMPULSORY_SIGNATURE_ERROR);
      document
        .getElementById('officer-signature-section')
        ?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      return;
    }

    setIsSavingTicket(true);
    setDrawerError(null);

    try {
      const res = await fetch(`/api/tickets/${selectedTicket.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          status: editStatus,
          assignedOfficer: editOfficer,
          resolutionNotes,
          inspectorSignatureData:
            signatureMode === 'canvas' ? effectiveSignatureData : null,
          typedOfficerName:
            signatureMode === 'typed' ? typedOfficerName : editOfficer,
          typedBadgeId: signatureMode === 'typed' ? typedBadgeId : null,
          typedConfirmed: signatureMode === 'typed' ? typedConfirmed : false,
          clearSignature: signatureCleared && !freshOfficerSignatureCheck.valid,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to update ticket.');
      await onRefreshState();
    } catch (err) {
      setDrawerError(err instanceof Error ? err.message : 'Update failed.');
    } finally {
      setIsSavingTicket(false);
    }
  };

  const handleAnalyzeCase = async () => {
    if (!selectedTicket || isAnalyzing) return;
    setIsAnalyzing(true);
    setDrawerError(null);

    try {
      const res = await fetch(`/api/tickets/${selectedTicket.id}/analyze`, {
        method: 'POST',
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'AI analysis failed.');
      setAnalysisResult(data.analysis);
      await onRefreshState();
    } catch (err) {
      setDrawerError(err instanceof Error ? err.message : 'Unable to run case analysis.');
    } finally {
      setIsAnalyzing(false);
    }
  };

  const handleAdvanceEscalation = async () => {
    if (!selectedTicket || isEscalating || isResolvedStatus(selectedTicket.status)) return;
    setIsEscalating(true);
    setDrawerError(null);
    setResolveFeedback(null);
    try {
      const { data } = await safeFetchJson<{
        ticket: GrievanceTicket;
        escalation: {
          advancedToLevel: number;
          role: string;
          timerHours: number;
          flaggedHumanIntervention: boolean;
        };
      }>(`/api/tickets/${selectedTicket.id}/escalate`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          reason: 'Missed SLA / tier timer deadline (Officer Command trigger)',
        }),
      });
      setResolveFeedback(
        data.escalation.flaggedHumanIntervention
          ? `${selectedTicket.id} flagged for mandatory Senior Human Intervention.`
          : `${selectedTicket.id} escalated to Level ${data.escalation.advancedToLevel} (${data.escalation.role}, +${data.escalation.timerHours}h timer).`
      );
      await onRefreshState();
    } catch (err) {
      setDrawerError(err instanceof Error ? err.message : 'Unable to escalate case.');
    } finally {
      setIsEscalating(false);
    }
  };

  const handleDispatchCluster = async (clusterId: string) => {
    setDispatchingClusterId(clusterId);
    try {
      const res = await fetch(`/api/clusters/${clusterId}/dispatch`, {
        method: 'POST',
      });
      if (!res.ok) throw new Error('Cluster dispatch failed.');
      await onRefreshState();
    } finally {
      setDispatchingClusterId(null);
    }
  };

  const visibleQueue = showAllQueueRows ? filteredQueue : filteredQueue.slice(0, 5);
  const visibleClusters = showAllClusters ? clusters : clusters.slice(0, 2);

  return (
    <section className="space-y-8">
      {/* Header */}
      <div className="relative overflow-hidden rounded-2xl border border-[#1E2229]/12 dark:border-white/[0.11] bg-[#FFFDF5] dark:bg-[#09090B] px-5 sm:px-7 py-6 shadow-sm flex flex-col lg:flex-row lg:items-end justify-between gap-6">
        {/* Subtle 24-spoke Ashoka Chakra (Light & Dark Mode, GPU-composited rotation) */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -right-12 -top-16 sm:right-6 sm:-top-14 w-64 h-64 sm:w-72 sm:h-72 opacity-[0.18] dark:opacity-[0.20] text-[#0D233E] dark:text-[#C8640A]"
        >
          <svg viewBox="0 0 200 200" fill="none" className="w-full h-full animate-chakra-spin">
            <circle cx="100" cy="100" r="88" stroke="currentColor" strokeWidth="3.5" />
            <circle
              cx="100"
              cy="100"
              r="78"
              className="stroke-[#8F4308] dark:stroke-[#9A4A0B]"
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
                    strokeWidth="2.3"
                    strokeLinecap="round"
                  />
                  <circle cx="100" cy="88" r="2.2" className="fill-[#8F4308] dark:fill-[#9A4A0B]" />
                </g>
              );
            })}
          </svg>
        </div>

        <div className="relative z-10 max-w-2xl">
          <p className="text-xs font-medium tracking-wide text-[#1E2229]/65 dark:text-[#9CA3AF]">
            {t.officer.kicker}
          </p>
          <h1 className="mt-1.5 font-display text-3xl sm:text-4xl font-bold tracking-tight text-[#121417] dark:text-[#F9FAFB]">
            {t.officer.title}
          </h1>
          <p className="mt-2 text-sm text-[#1E2229]/80 dark:text-[#D1D5DB] max-w-2xl">
            {t.officer.subtitle}
          </p>
        </div>

        <div className="relative z-10 grid grid-cols-3 gap-3 sm:gap-6 shrink-0">
          <div>
            <div className="text-[11px] sm:text-xs text-[#1E2229]/65 dark:text-[#9CA3AF]">
              {t.officer.slaDisputes}
            </div>
            <div className="mt-0.5 text-xl sm:text-2xl font-display font-bold tabular-nums text-[#A63A24] dark:text-[#FCA5A5]">
              {slaAlerts.length}
            </div>
          </div>
          <div className="border-l border-[#1E2229]/12 dark:border-white/[0.10] pl-3 sm:pl-5">
            <div className="text-[11px] sm:text-xs text-[#1E2229]/65 dark:text-[#9CA3AF]">
              {t.officer.humanReview}
            </div>
            <div className="mt-0.5 text-xl sm:text-2xl font-display font-bold tabular-nums text-[#9A5D00] dark:text-[#FFB700]">
              {
                tickets.filter((tk) => isTicketUnderHumanReview(tk, activePolicy)).length
              }
            </div>
          </div>
          <div className="border-l border-[#1E2229]/12 dark:border-white/[0.10] pl-3 sm:pl-5">
            <div className="text-[11px] sm:text-xs text-[#1E2229]/65 dark:text-[#9CA3AF]">
              {t.officer.activeClusters}
            </div>
            <div className="mt-0.5 text-xl sm:text-2xl font-display font-bold tabular-nums text-[#121417] dark:text-[#F9FAFB]">
              {clusters.filter((c) => c.mergedStatus === 'Active').length}
            </div>
          </div>
        </div>
      </div>

      {/* Analytics Charts Row: Department Bar Chart + Priority Distribution Matrix */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Work Orders / Grievances by Department */}
        <div className="animate-fade-lift lg:col-span-7 rounded-2xl border border-[#1E2229]/12 dark:border-white/[0.11] bg-[#FFFDF5] dark:bg-[#09090B] shadow-sm p-5 sm:p-6 flex flex-col justify-between gap-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <BarChart3
                className="w-4 h-4 text-[#2563EB] dark:text-[#FF9933]"
                strokeWidth={1.75}
              />
              <h2 className="font-display text-base font-semibold text-[#121417] dark:text-[#F9FAFB]">
                {t.officer.chartDeptTitle}
              </h2>
            </div>

            <div className="flex items-center gap-2 text-xs">
              {activeHoveredDeptBar ? (
                <span className="font-mono tabular-nums text-[#2563EB] dark:text-[#FFB700]">
                  {translateDepartment(activeHoveredDeptBar.department)}:{' '}
                  {activeHoveredDeptBar.count} {t.officer.casesWord}
                </span>
              ) : deptFilter !== 'All' ? (
                <button
                  type="button"
                  onClick={() => setDeptFilter('All')}
                  className="dark-btn-glow inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-[#FAF4E0] dark:bg-[#111111] border border-[#1E2229]/15 dark:border-white/[0.14] text-[#121417] dark:text-[#FFB700] font-medium hover:opacity-90 whitespace-nowrap"
                >
                  <span>{translateDepartment(deptFilter)}</span>
                  <X className="w-3 h-3" strokeWidth={2} />
                </button>
              ) : (
                <span className="font-mono tabular-nums text-[#1E2229]/60 dark:text-[#9CA3AF]">
                  {tickets.length} {t.officer.totalWord}
                </span>
              )}
            </div>
          </div>

          {(() => {
            const svgW = 600;
            const svgH = 250;
            const padLeft = 40;
            const padRight = 18;
            const padTop = 18;
            const padBottom = 38;
            const plotW = svgW - padLeft - padRight;
            const plotH = svgH - padTop - padBottom;

            const rawMax = Math.max(1, ...departmentChartData.map((d) => d.count));
            const step = rawMax <= 4 ? 1 : rawMax <= 8 ? 2 : Math.ceil(rawMax / 4 / 2) * 2;
            const yMax = Math.max(step * 4, Math.ceil(rawMax / step) * step);
            const yTicks: number[] = [];
            for (let v = 0; v <= yMax; v += step) {
              yTicks.push(v);
            }

            const slotW = plotW / departmentChartData.length;
            const barW = Math.min(54, slotW * 0.62);

            return (
              <div className="w-full">
                <svg
                  viewBox={`0 0 ${svgW} ${svgH}`}
                  className="w-full h-auto overflow-visible select-none"
                  role="img"
                  aria-label={t.officer.chartDeptTitle}
                >
                  {/* Horizontal gridlines + Y-axis labels */}
                  {yTicks.map((tick) => {
                    const y = padTop + plotH - (tick / yMax) * plotH;
                    return (
                      <g key={tick}>
                        {tick > 0 && (
                          <line
                            x1={padLeft}
                            x2={svgW - padRight}
                            y1={y}
                            y2={y}
                            stroke="currentColor"
                            strokeDasharray="3 4"
                            className="text-[#1E2229]/12 dark:text-white/[0.10]"
                          />
                        )}
                        <line
                          x1={padLeft - 4}
                          x2={padLeft}
                          y1={y}
                          y2={y}
                          stroke="currentColor"
                          className="text-[#1E2229]/35 dark:text-white/[0.25]"
                        />
                        <text
                          x={padLeft - 8}
                          y={y + 3.5}
                          textAnchor="end"
                          fontSize="11"
                          className="fill-[#1E2229]/65 dark:fill-[#9CA3AF] font-mono tabular-nums"
                        >
                          {tick}
                        </text>
                      </g>
                    );
                  })}

                  {/* Vertical dashed gridlines + bars + X-axis labels */}
                  {departmentChartData.map((item, idx) => {
                    const centerX = padLeft + idx * slotW + slotW / 2;
                    const barX = centerX - barW / 2;
                    const rawHeight = (item.count / yMax) * plotH;
                    const barHeight = item.count > 0 ? Math.max(4, rawHeight) : 0;
                    const barY = padTop + plotH - barHeight;
                    const r = Math.min(5, barHeight / 2, barW / 4);
                    const isSelected = deptFilter === item.department;
                    const isDimmed = deptFilter !== 'All' && !isSelected;
                    const isHovered = hoveredDept === item.department;

                    const barPath =
                      barHeight > 0
                        ? `M ${barX},${padTop + plotH} L ${barX},${barY + r} Q ${barX},${barY} ${barX + r},${barY} L ${barX + barW - r},${barY} Q ${barX + barW},${barY} ${barX + barW},${barY + r} L ${barX + barW},${padTop + plotH} Z`
                        : '';

                    return (
                      <g
                        key={item.department}
                        onMouseEnter={() => setHoveredDept(item.department)}
                        onMouseLeave={() => setHoveredDept(null)}
                        onClick={() =>
                          setDeptFilter((prev) =>
                            prev === item.department ? 'All' : item.department
                          )
                        }
                        className="cursor-pointer"
                      >
                        <line
                          x1={centerX}
                          x2={centerX}
                          y1={padTop}
                          y2={padTop + plotH}
                          stroke="currentColor"
                          strokeDasharray="3 4"
                          className="text-[#1E2229]/10 dark:text-white/[0.08]"
                        />

                        {/* Invisible hit column for easy hover/click */}
                        <rect
                          x={padLeft + idx * slotW}
                          y={padTop}
                          width={slotW}
                          height={plotH + padBottom}
                          fill="transparent"
                        />

                        {barHeight > 0 && (
                          <>
                            <path
                              d={barPath}
                              opacity={isDimmed ? 0.35 : 1}
                              className={`transition-all duration-200 ${
                                isHovered || isSelected
                                  ? 'fill-[#1D4ED8] dark:fill-[#FFB700]'
                                  : 'fill-[#3B82F6] dark:fill-[#FF9933]'
                              }`}
                            />
                            <text
                              x={centerX}
                              y={Math.max(padTop - 4, barY - 6)}
                              textAnchor="middle"
                              fontSize="11"
                              fontWeight="600"
                              className="fill-[#121417] dark:fill-[#F9FAFB] font-mono tabular-nums"
                            >
                              {item.count}
                            </text>
                          </>
                        )}

                        <line
                          x1={centerX}
                          x2={centerX}
                          y1={padTop + plotH}
                          y2={padTop + plotH + 4}
                          stroke="currentColor"
                          className="text-[#1E2229]/35 dark:text-white/[0.25]"
                        />

                        <text
                          x={centerX}
                          y={padTop + plotH + 19}
                          textAnchor="middle"
                          fontSize="11"
                          fontWeight={isSelected ? '600' : '400'}
                          className={
                            isSelected
                              ? 'fill-[#1D4ED8] dark:fill-[#FFB700]'
                              : 'fill-[#1E2229]/75 dark:fill-[#9CA3AF]'
                          }
                        >
                          {item.shortLabel}
                        </text>
                      </g>
                    );
                  })}

                  {/* Solid X & Y axes */}
                  <line
                    x1={padLeft}
                    x2={padLeft}
                    y1={padTop}
                    y2={padTop + plotH}
                    stroke="currentColor"
                    strokeWidth="1.25"
                    className="text-[#1E2229]/35 dark:text-white/[0.25]"
                  />
                  <line
                    x1={padLeft}
                    x2={svgW - padRight}
                    y1={padTop + plotH}
                    y2={padTop + plotH}
                    stroke="currentColor"
                    strokeWidth="1.25"
                    className="text-[#1E2229]/35 dark:text-white/[0.25]"
                  />
                </svg>
              </div>
            );
          })()}
        </div>

        {/* Priority Distribution Matrix */}
        <div className="animate-fade-lift lg:col-span-5 rounded-2xl border border-[#1E2229]/12 dark:border-white/[0.11] bg-[#FFFDF5] dark:bg-[#09090B] shadow-sm p-5 sm:p-6 flex flex-col justify-between gap-4">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <PieChart
                className="w-4 h-4 text-[#D96B52] dark:text-[#FF9933]"
                strokeWidth={1.75}
              />
              <h2 className="font-display text-base font-semibold text-[#121417] dark:text-[#F9FAFB]">
                {t.officer.chartPriorityTitle}
              </h2>
            </div>
            <span className="text-xs font-mono tabular-nums text-[#1E2229]/60 dark:text-[#9CA3AF]">
              {tickets.length} {t.officer.casesWord}
            </span>
          </div>

          <div className="relative flex items-center justify-center py-1">
            <svg
              viewBox="0 0 220 220"
              className="w-44 h-44 sm:w-48 sm:h-48 select-none"
              role="img"
              aria-label={t.officer.chartPriorityTitle}
            >
              {tickets.length === 0 ? (
                <circle
                  cx="110"
                  cy="110"
                  r="69"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="34"
                  className="text-[#1E2229]/10 dark:text-white/[0.08]"
                />
              ) : (
                priorityChartData.map((slice) => {
                  if (slice.count === 0) return null;
                  const isHovered = hoveredPriority === slice.key;
                  const isDimmed = hoveredPriority !== null && !isHovered;
                  const outerR = isHovered ? 90 : 86;
                  const innerR = 52;

                  if (slice.count === tickets.length) {
                    const ringR = (outerR + innerR) / 2;
                    return (
                      <circle
                        key={slice.key}
                        cx="110"
                        cy="110"
                        r={ringR}
                        fill="none"
                        stroke={slice.color}
                        strokeWidth={outerR - innerR}
                        onMouseEnter={() => setHoveredPriority(slice.key)}
                        onMouseLeave={() => setHoveredPriority(null)}
                        className="cursor-pointer transition-all duration-150"
                      />
                    );
                  }

                  return (
                    <path
                      key={slice.key}
                      d={describeDonutArc(
                        110,
                        110,
                        outerR,
                        innerR,
                        slice.startAngle,
                        slice.endAngle
                      )}
                      fill={slice.color}
                      stroke="currentColor"
                      strokeWidth="2.5"
                      opacity={isDimmed ? 0.45 : 1}
                      onMouseEnter={() => setHoveredPriority(slice.key)}
                      onMouseLeave={() => setHoveredPriority(null)}
                      className="text-[#FFFDF5] dark:text-[#09090B] cursor-pointer transition-all duration-150"
                    />
                  );
                })
              )}
            </svg>

            <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center text-center px-4">
              {activeHoveredPrioritySlice ? (
                <>
                  <span className="text-[11px] font-medium text-[#1E2229]/70 dark:text-[#9CA3AF]">
                    {translatePriority(activeHoveredPrioritySlice.key)}
                  </span>
                  <span className="font-display text-2xl font-bold tabular-nums text-[#121417] dark:text-[#F9FAFB] leading-tight">
                    {activeHoveredPrioritySlice.count}
                  </span>
                  <span className="text-[11px] font-mono tabular-nums text-[#1E2229]/60 dark:text-[#9CA3AF]">
                    {activeHoveredPrioritySlice.pct}%
                  </span>
                </>
              ) : (
                <>
                  <span className="font-display text-2xl font-bold tabular-nums text-[#121417] dark:text-[#F9FAFB] leading-tight">
                    {tickets.length}
                  </span>
                  <span className="text-[11px] font-medium text-[#1E2229]/65 dark:text-[#9CA3AF]">
                    {t.officer.casesWord}
                  </span>
                </>
              )}
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-center gap-x-4 gap-y-2 pt-1">
            {priorityChartData.map((slice) => (
              <button
                key={slice.key}
                type="button"
                onMouseEnter={() => setHoveredPriority(slice.key)}
                onMouseLeave={() => setHoveredPriority(null)}
                className="inline-flex items-center gap-1.5 text-xs text-[#1E2229]/80 dark:text-[#D1D5DB] hover:text-[#121417] dark:hover:text-[#F9FAFB] whitespace-nowrap"
              >
                <span
                  className="w-3 h-2.5 rounded-[2px] shrink-0"
                  style={{ backgroundColor: slice.color }}
                />
                <span>{translatePriority(slice.key)}</span>
                <span className="font-mono tabular-nums text-[11px] text-[#1E2229]/55 dark:text-[#9CA3AF]">
                  ({slice.count})
                </span>
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* SLA Breach Alerts & Duplicate Incident Clusters Split */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <div className="animate-fade-lift lg:col-span-5 rounded-2xl border border-[#1E2229]/12 dark:border-white/[0.11] bg-[#FFFDF5] dark:bg-[#09090B] shadow-sm overflow-hidden">
          <div className="px-5 py-4 border-b border-[#1E2229]/10 dark:border-white/[0.08] bg-[#FEF2F2]/70 dark:bg-[#111111] flex items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <AlertTriangle
                className="w-4 h-4 text-[#A63A24] dark:text-[#EF4444]"
                strokeWidth={1.75}
              />
              <h2 className="font-display text-base font-semibold text-[#121417] dark:text-[#F9FAFB]">
                {t.officer.slaAlertHeading}
              </h2>
            </div>
            <span className="inline-flex items-center gap-1.5 text-xs font-mono tabular-nums text-[#A63A24] dark:text-[#FCA5A5]">
              {slaAlerts.length > 0 && (
                <span
                  aria-hidden="true"
                  className="w-1.5 h-1.5 rounded-full bg-[#EF4444] animate-pulse shrink-0 opacity-0 dark:opacity-100"
                />
              )}
              {slaAlerts.length} {t.officer.urgentSuffix}
            </span>
          </div>

          <div className="p-5 sm:p-6 divide-y divide-[#1E2229]/10 dark:divide-white/[0.08]">
            {slaAlerts.length === 0 ? (
              <p className="py-6 text-xs text-[#1E2229]/70 dark:text-[#9CA3AF]">
                {t.officer.allWithinSla}
              </p>
            ) : (
              slaAlerts.slice(0, 5).map((ticket) => {
                const sla = formatSlaLocalized(ticket.slaDeadline, ticket.status);
                const isHighRisk =
                  computeEffectiveSlaRisk({ slaDeadline: ticket.slaDeadline, status: ticket.status }) === 'HIGH';
                return (
                  <div
                    key={ticket.id}
                    className="py-3 first:pt-0 last:pb-0 flex items-start justify-between gap-3"
                  >
                    <div className="space-y-1 flex-1 min-w-0">
                      <div className="flex flex-wrap items-center gap-2 text-xs">
                        <span className="font-mono font-medium text-[#121417] dark:text-[#F9FAFB]">
                          {ticket.id}
                        </span>
                        <span aria-hidden="true">·</span>
                        <span className="text-[#1E2229]/75 dark:text-[#D1D5DB] truncate max-w-[140px]">
                          {translateTaluka(ticket.taluka)}
                        </span>
                        <span aria-hidden="true">·</span>
                        <span className="inline-flex items-center gap-1.5 font-mono tabular-nums text-[#A63A24] dark:text-[#FCA5A5] font-medium">
                          {isHighRisk && (
                            <span
                              aria-hidden="true"
                              className="w-1.5 h-1.5 rounded-full bg-[#EF4444] animate-pulse shrink-0 opacity-0 dark:opacity-100"
                            />
                          )}
                          {isDisputedStatus(ticket.status)
                            ? `${translateStatus(ticket.status)} (${sla.label})`
                            : isHighRisk
                            ? `${t.officer.highRiskPrefix} (${sla.label})`
                            : sla.label}
                        </span>
                      </div>
                      <p className="text-sm font-medium text-[#121417] dark:text-[#F9FAFB] line-clamp-2">
                        {ticket.title}
                      </p>
                      <p className="text-xs text-[#1E2229]/70 dark:text-[#9CA3AF] truncate">
                        {ticket.supervisorAlert || ticket.assignedOfficer}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => openInspector(ticket)}
                      className="dark-btn-glow min-h-[36px] px-3 rounded-lg bg-[#FAF4E0] dark:bg-[#111111] border border-[#1E2229]/15 dark:border-white/[0.14] text-xs font-medium text-[#121417] dark:text-[#F9FAFB] hover:bg-[#121417] hover:text-[#FCF6DF] dark:hover:bg-[#FF9933] dark:hover:text-[#000000] whitespace-nowrap shrink-0 inline-flex items-center gap-1 transition-colors"
                    >
                      <span>{t.officer.inspect}</span>
                      <ArrowUpRight className="w-3.5 h-3.5" strokeWidth={1.75} />
                    </button>
                  </div>
                );
              })
            )}
          </div>
        </div>

        {/* Duplicate Incident Clusters */}
        <div className="animate-fade-lift lg:col-span-7 rounded-2xl border border-[#1E2229]/12 dark:border-white/[0.11] bg-[#FFFDF5] dark:bg-[#09090B] shadow-sm overflow-hidden flex flex-col">
          <div className="px-5 py-4 border-b border-[#1E2229]/10 dark:border-white/[0.08] bg-[#FAF4E0]/75 dark:bg-[#111111] flex items-center justify-between gap-3">
            <div className="flex items-center gap-2 min-w-0">
              <Layers
                className="w-4 h-4 text-[#9A5D00] dark:text-[#FF9933] shrink-0"
                strokeWidth={1.75}
              />
              <h2 className="font-display text-base font-semibold text-[#121417] dark:text-[#F9FAFB] truncate">
                {t.officer.clustersHeading}
              </h2>
            </div>
            <span className="text-xs text-[#1E2229]/70 dark:text-[#9CA3AF] whitespace-nowrap shrink-0">
              {t.officer.zeroSilentDrops}
            </span>
          </div>

          <div className="p-5 sm:p-6 divide-y divide-[#1E2229]/10 dark:divide-white/[0.08] max-h-[440px] overflow-y-auto">
            {clusters.length === 0 ? (
              <p className="py-6 text-xs text-[#1E2229]/70 dark:text-[#9CA3AF]">
                {t.officer.noClusters}
              </p>
            ) : (
              visibleClusters.map((cluster) => (
                <div key={cluster.id} className="py-4 first:pt-0 last:pb-0 space-y-2.5">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="space-y-1 flex-1 min-w-0">
                      <div className="flex flex-wrap items-center gap-2 text-xs text-[#1E2229]/70 dark:text-[#9CA3AF]">
                        <span className="font-mono font-medium text-[#121417] dark:text-[#F9FAFB]">
                          {cluster.id}
                        </span>
                        <span aria-hidden="true">·</span>
                        <span>{translateTaluka(cluster.taluka)}</span>
                        <span aria-hidden="true">·</span>
                        <span>{translateDepartment(String(cluster.department))}</span>
                        <span aria-hidden="true">·</span>
                        <span className="font-mono tabular-nums text-[#9A5D00] dark:text-[#FFB700] font-medium">
                          {cluster.reportCount ?? cluster.ticketIds.length}{' '}
                          {t.officer.reportsSuffix}
                        </span>
                      </div>
                      <h3 className="font-display text-sm sm:text-base font-semibold text-[#121417] dark:text-[#F9FAFB] line-clamp-2">
                        {cluster.title}
                      </h3>
                    </div>

                    {cluster.mergedStatus === 'Active' ? (
                      <button
                        type="button"
                        disabled={dispatchingClusterId === cluster.id}
                        onClick={() => handleDispatchCluster(cluster.id)}
                        className="dark-btn-glow inline-flex items-center gap-1.5 min-h-[38px] px-3.5 rounded-lg bg-[#121417] text-[#FCF6DF] dark:bg-[#FF9933] dark:hover:bg-[#FF8C00] dark:text-[#000000] text-xs font-semibold whitespace-nowrap shrink-0 disabled:opacity-50"
                      >
                        {dispatchingClusterId === cluster.id ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" strokeWidth={1.75} />
                        ) : (
                          <Send className="w-3.5 h-3.5" strokeWidth={1.75} />
                        )}
                        <span>{t.officer.dispatchUnifiedCrew}</span>
                      </button>
                    ) : (
                      <span className="inline-flex items-center gap-1.5 text-xs font-medium text-[#16794C] dark:text-[#34D399] shrink-0">
                        <CheckCircle2 className="w-4 h-4" strokeWidth={1.75} />
                        <span>
                          {cluster.mergedStatus === 'Resolved'
                            ? t.officer.clusterResolved
                            : t.officer.squadDispatched}
                        </span>
                      </span>
                    )}
                  </div>

                  <p className="text-xs leading-relaxed text-[#1E2229]/80 dark:text-[#D1D5DB] line-clamp-2">
                    {cluster.rootCauseSummary}
                  </p>

                  <div className="flex flex-wrap items-center gap-2 text-[11px] font-mono text-[#1E2229]/65 dark:text-[#9CA3AF]">
                    <span>{t.officer.linkedLabel}</span>
                    {cluster.ticketIds.map((tid) => {
                      const target = tickets.find((tk) => tk.id === tid);
                      return (
                        <button
                          key={tid}
                          type="button"
                          onClick={() => target && openInspector(target)}
                          className="underline decoration-[#1E2229]/30 dark:decoration-white/30 hover:text-[#121417] dark:hover:text-[#FFB700]"
                        >
                          {tid}
                        </button>
                      );
                    })}
                  </div>
                </div>
              ))
            )}
          </div>

          {clusters.length > 2 && (
            <div className="px-5 py-3 border-t border-[#1E2229]/10 dark:border-white/[0.08] bg-[#FAF4E0]/45 dark:bg-[#111111]/60 flex items-center justify-between gap-2 text-xs">
              <span className="font-mono tabular-nums text-[#1E2229]/65 dark:text-[#9CA3AF]">
                Showing {visibleClusters.length} of {clusters.length} clusters
              </span>
              <button
                type="button"
                onClick={() => setShowAllClusters((prev) => !prev)}
                className="dark-btn-glow inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-[#1E2229]/15 dark:border-white/[0.14] bg-white dark:bg-[#000000] text-[#121417] dark:text-[#FF9933] font-semibold hover:bg-[#FAF4E0] dark:hover:bg-[#18181B] transition-colors whitespace-nowrap"
              >
                {showAllClusters ? (
                  <>
                    <ChevronUp className="w-3.5 h-3.5" strokeWidth={2} />
                    <span>Show fewer clusters</span>
                  </>
                ) : (
                  <>
                    <ChevronDown className="w-3.5 h-3.5" strokeWidth={2} />
                    <span>Show all {clusters.length} clusters</span>
                  </>
                )}
              </button>
            </div>
          )}
        </div>
      </div>

      {/* Triage Queue Table */}
      <div className="animate-fade-lift rounded-2xl border border-[#1E2229]/12 dark:border-white/[0.11] bg-[#FFFDF5] dark:bg-[#09090B] shadow-sm overflow-hidden">
        <div className="p-4 sm:p-6 border-b border-[#1E2229]/10 dark:border-white/[0.08] bg-[#FAF4E0]/75 dark:bg-[#111111] space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="min-w-0">
              <h2 className="font-display text-lg font-semibold text-[#121417] dark:text-[#F9FAFB]">
                {t.officer.queueTitle}
              </h2>
              <p className="text-xs text-[#1E2229]/70 dark:text-[#9CA3AF]">
                {t.officer.queueSubtitle}
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2 shrink-0">
              {isQueueExpanded && filteredQueue.length > 5 && (
                <button
                  type="button"
                  onClick={() => setShowAllQueueRows((prev) => !prev)}
                  className="dark-btn-glow inline-flex items-center gap-1.5 min-h-[36px] px-3 rounded-lg border border-[#1E2229]/15 dark:border-white/[0.14] bg-white dark:bg-[#000000] text-xs font-medium text-[#121417] dark:text-[#FFB700] hover:bg-[#FAF4E0] dark:hover:bg-[#18181B] transition-colors whitespace-nowrap"
                >
                  <span>
                    {showAllQueueRows
                      ? 'Show Top 5'
                      : `Show All (${filteredQueue.length})`}
                  </span>
                </button>
              )}

              <button
                type="button"
                aria-expanded={isQueueExpanded}
                onClick={() => setIsQueueExpanded((prev) => !prev)}
                className="dark-btn-glow inline-flex items-center gap-1.5 min-h-[36px] px-3.5 rounded-lg bg-[#121417] text-[#FCF6DF] dark:bg-[#FF9933] dark:hover:bg-[#FF8C00] dark:text-[#000000] text-xs font-semibold transition-colors whitespace-nowrap"
              >
                {isQueueExpanded ? (
                  <>
                    <ChevronUp className="w-3.5 h-3.5" strokeWidth={2.2} />
                    <span>Collapse Queue</span>
                  </>
                ) : (
                  <>
                    <ChevronDown className="w-3.5 h-3.5" strokeWidth={2.2} />
                    <span>Show Queue ({filteredQueue.length})</span>
                  </>
                )}
              </button>
            </div>
          </div>

          {isQueueExpanded && (
            <div className="grid grid-cols-2 lg:flex lg:flex-nowrap items-center gap-2.5 w-full">
              <div className="relative col-span-2 lg:flex-1 lg:min-w-[200px]">
                <Search
                  className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-[#1E2229]/45 dark:text-[#9CA3AF]"
                  strokeWidth={1.75}
                />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder={t.officer.searchQueuePlaceholder}
                  className="w-full min-h-[38px] pl-9 pr-3 rounded-lg bg-white dark:bg-[#000000] border border-[#1E2229]/15 dark:border-white/[0.14] text-xs dark:text-[#F9FAFB]"
                />
              </div>

              <select
                aria-label="Filter by status"
                value={statusFilter}
                onChange={(e) => setStatusFilter(e.target.value)}
                className="w-full lg:w-[165px] lg:shrink-0 min-w-0 min-h-[38px] px-2.5 sm:px-3 rounded-lg bg-white dark:bg-[#000000] border border-[#1E2229]/15 dark:border-white/[0.14] text-xs dark:text-[#F9FAFB] truncate"
              >
                <option value="All">{t.officer.allStatuses}</option>
                <option value="Human Review">{translateStatus('Human Review')}</option>
                <option value="DISPUTED_REOPENED">{translateStatus('DISPUTED_REOPENED')}</option>
                <option value="Open">{translateStatus('Open')}</option>
                <option value="In Progress">{translateStatus('In Progress')}</option>
                <option value="Escalated">{translateStatus('Escalated')}</option>
                <option value="Disputed">{translateStatus('Disputed')}</option>
                <option value="RESOLVED">{translateStatus('RESOLVED')}</option>
                <option value="AI_AUTO_CLOSED">{translateStatus('AI_AUTO_CLOSED')}</option>
                <option value="Resolved">{translateStatus('Resolved')}</option>
              </select>

              <select
                aria-label="Filter by taluka"
                value={talukaFilter}
                onChange={(e) => setTalukaFilter(e.target.value)}
                className="w-full lg:w-[185px] lg:shrink-0 min-w-0 min-h-[38px] px-2.5 sm:px-3 rounded-lg bg-white dark:bg-[#000000] border border-[#1E2229]/15 dark:border-white/[0.14] text-xs dark:text-[#F9FAFB] truncate"
              >
                <option value="All">{t.officer.allTalukas}</option>
                {NANDED_TALUKAS.map((tal) => (
                  <option key={tal} value={tal}>
                    {translateTaluka(tal)}
                  </option>
                ))}
              </select>

              <select
                aria-label="Filter by department"
                value={deptFilter}
                onChange={(e) => setDeptFilter(e.target.value)}
                className="col-span-2 w-full lg:w-[195px] lg:shrink-0 min-w-0 min-h-[38px] px-2.5 sm:px-3 rounded-lg bg-white dark:bg-[#000000] border border-[#1E2229]/15 dark:border-white/[0.14] text-xs dark:text-[#F9FAFB] truncate"
              >
                <option value="All">{t.officer.allDepartments}</option>
                {DEPARTMENTS.map((d) => (
                  <option key={d} value={d}>
                    {translateDepartment(d)}
                  </option>
                ))}
              </select>
            </div>
          )}
        </div>

        {isQueueExpanded && (
        <div className="p-4 sm:p-6">
          {/* Mobile / Android Optimized Card Queue */}
          <div className="md:hidden space-y-3">
            {visibleQueue.map((ticket) => {
              const sla = formatSlaLocalized(ticket.slaDeadline, ticket.status);
              const routing = evaluateRouting(ticket, activePolicy);
              const isHumanReview = routing.routingMode === 'HUMAN_REVIEW';
              const isHighRisk =
                computeEffectiveSlaRisk({ slaDeadline: ticket.slaDeadline, status: ticket.status }) === 'HIGH';
              return (
                <div
                  key={ticket.id}
                  onClick={() => openInspector(ticket)}
                  className="rounded-xl bg-white dark:bg-[#111111] border border-[#1E2229]/12 dark:border-white/[0.11] p-3.5 space-y-2.5 cursor-pointer active:scale-[0.99] transition-transform"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-mono text-xs font-semibold tabular-nums text-[#121417] dark:text-[#F9FAFB]">
                      {ticket.id}
                    </span>
                    <div className="flex items-center gap-2 text-[11px] shrink-0">
                      <span className={`inline-flex items-center gap-1 ${getPriorityTextStyle(ticket.priority)}`}>
                        {ticket.priority === 'Critical' && (
                          <span
                            aria-hidden="true"
                            className="w-1.5 h-1.5 rounded-full bg-[#EF4444] animate-pulse shrink-0 opacity-0 dark:opacity-100"
                          />
                        )}
                        {translatePriority(ticket.priority)}
                      </span>
                      <span aria-hidden="true" className="text-[#1E2229]/25 dark:text-white/25">
                        ·
                      </span>
                      <span className={`font-medium ${getStatusTextStyle(ticket.status)}`}>
                        {translateStatus(ticket.status)}
                      </span>
                    </div>
                  </div>

                  <div className="space-y-1 min-w-0">
                    <h3 className="text-sm font-medium leading-snug text-[#121417] dark:text-[#F9FAFB] line-clamp-2">
                      {ticket.title}
                    </h3>
                    <p className="text-[11px] leading-relaxed text-[#1E2229]/70 dark:text-[#9CA3AF] truncate">
                      {ticket.identityMasked || ticket.sensitiveFlag
                        ? `${translateTaluka(ticket.taluka)} (${t.officer.privacyZone})`
                        : `${ticket.wardOrVillage} · ${translateTaluka(ticket.taluka)}`}{' '}
                      · {ticket.assignedOfficer}
                    </p>
                  </div>

                  <div className="pt-2 border-t border-[#1E2229]/10 dark:border-white/[0.08] flex items-center justify-between gap-2 text-[11px]">
                    <div className="min-w-0 space-y-0.5">
                      <div
                        className={`inline-flex items-center gap-1.5 font-mono tabular-nums break-words ${
                          isHighRisk
                            ? 'text-[#A63A24] dark:text-[#FCA5A5] font-semibold'
                            : 'text-[#1E2229]/75 dark:text-[#D1D5DB]'
                        }`}
                      >
                        {isHighRisk && (
                          <span
                            aria-hidden="true"
                            className="w-1.5 h-1.5 rounded-full bg-[#EF4444] animate-pulse shrink-0 opacity-0 dark:opacity-100"
                          />
                        )}
                        {isHighRisk
                          ? `${t.officer.highRiskPrefix} · ${sla.label}`
                          : sla.label}
                      </div>
                      <div className="pt-0.5">
                        <span
                          title={
                            isHumanReview
                              ? `Mandatory Human Review: ${routing.reasons.join(' · ')}`
                              : 'Eligible for Auto-Dispatch'
                          }
                          className={
                            isHumanReview
                              ? 'inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md font-mono text-[10px] font-semibold bg-[#FEF2F2] dark:bg-[#EF4444]/15 border border-[#DC2626]/35 dark:border-[#EF4444]/40 text-[#991B1B] dark:text-[#FCA5A5]'
                              : 'inline-flex items-center gap-1 px-2 py-0.5 rounded-md font-mono text-[10px] font-medium bg-[#ECFDF5] dark:bg-[#10B981]/15 border border-[#16794C]/25 dark:border-[#10B981]/30 text-[#16794C] dark:text-[#34D399]'
                          }
                        >
                          {isHumanReview && (
                            <>
                              <span
                                aria-hidden="true"
                                className="w-1.5 h-1.5 rounded-full bg-[#EF4444] animate-pulse shrink-0 opacity-0 dark:opacity-100"
                              />
                              <Lock className="w-2.5 h-2.5 shrink-0" strokeWidth={2.2} />
                            </>
                          )}
                          {routing.routingMode}
                        </span>
                      </div>
                    </div>

                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        openInspector(ticket);
                      }}
                      className="dark-btn-glow shrink-0 min-h-[36px] px-3.5 rounded-lg border border-[#1E2229]/15 dark:border-white/[0.14] bg-[#FAF4E0] dark:bg-[#000000] text-xs font-medium text-[#121417] dark:text-[#F9FAFB] hover:bg-[#121417] hover:text-[#FCF6DF] dark:hover:bg-[#FF9933] dark:hover:text-[#000000] transition-colors"
                    >
                      {t.officer.inspect}
                    </button>
                  </div>
                </div>
              );
            })}

            {filteredQueue.length === 0 && (
              <div className="rounded-xl bg-white dark:bg-[#111111] border border-[#1E2229]/12 dark:border-white/[0.11] py-10 px-4 text-center text-sm text-[#1E2229]/60 dark:text-[#9CA3AF]">
                {t.officer.noMatchingGrievances}
              </div>
            )}
          </div>

          {/* Desktop & Tablet Full Triage Table */}
          <div className="hidden md:block overflow-x-auto rounded-xl bg-white dark:bg-[#111111] border border-[#1E2229]/12 dark:border-white/[0.11] px-3 sm:px-4">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-[#1E2229]/12 dark:border-white/[0.10] text-[11px] font-medium text-[#1E2229]/65 dark:text-[#9CA3AF]">
                  <th className="py-3 pr-3 whitespace-nowrap">{t.officer.colTicket}</th>
                  <th className="py-3 pr-3">{t.officer.colGrievanceLocality}</th>
                  <th className="py-3 pr-3">{t.officer.colTaluka}</th>
                  <th className="py-3 pr-3 whitespace-nowrap">{t.officer.colRouting}</th>
                  <th className="py-3 pr-3 whitespace-nowrap">{t.officer.colPriority}</th>
                  <th className="py-3 pr-3 whitespace-nowrap">{t.officer.colStatus}</th>
                  <th className="py-3 pr-3 text-right whitespace-nowrap">{t.officer.colSlaWindow}</th>
                  <th className="py-3 text-right whitespace-nowrap">{t.officer.colAction}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#1E2229]/8 dark:divide-white/[0.08] text-xs">
                {visibleQueue.map((ticket) => {
                  const sla = formatSlaLocalized(ticket.slaDeadline, ticket.status);
                  const routing = evaluateRouting(ticket, activePolicy);
                  const isHumanReview = routing.routingMode === 'HUMAN_REVIEW';
                  const isHighRisk =
                    computeEffectiveSlaRisk({ slaDeadline: ticket.slaDeadline, status: ticket.status }) === 'HIGH';
                  return (
                    <tr
                      key={ticket.id}
                      onClick={() => openInspector(ticket)}
                      className="cursor-pointer hover:bg-[#FAF4E0]/60 dark:hover:bg-white/[0.03] transition-colors align-top"
                    >
                      <td className="py-3.5 pr-3 font-mono tabular-nums whitespace-nowrap text-[#121417] dark:text-[#F9FAFB]">
                        {ticket.id}
                      </td>
                      <td className="py-3.5 pr-3 min-w-[200px] max-w-[290px]">
                        <div className="font-medium leading-snug text-[#121417] dark:text-[#F9FAFB] break-words">
                          {ticket.title}
                        </div>
                        <div className="mt-0.5 text-[11px] leading-snug text-[#1E2229]/60 dark:text-[#9CA3AF] break-words">
                          {ticket.identityMasked || ticket.sensitiveFlag
                            ? `${translateTaluka(ticket.taluka)} (${t.officer.privacyZone})`
                            : ticket.wardOrVillage}{' '}
                          · {ticket.assignedOfficer}
                        </div>
                      </td>
                      <td className="py-3.5 pr-3 max-w-[175px] leading-snug break-words dark:text-[#D1D5DB]">
                        {translateTaluka(ticket.taluka)}
                      </td>
                      <td className="py-3.5 pr-3 whitespace-nowrap">
                        <span
                          title={
                            isHumanReview
                              ? `Mandatory Human Review: ${routing.reasons.join(' · ')}`
                              : 'Eligible for Auto-Dispatch'
                          }
                          className={
                            isHumanReview
                              ? 'inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md font-mono text-[10px] font-semibold bg-[#FEF2F2] dark:bg-[#EF4444]/15 border border-[#DC2626]/35 dark:border-[#EF4444]/40 text-[#991B1B] dark:text-[#FCA5A5]'
                              : 'inline-flex items-center gap-1 px-2 py-0.5 rounded-md font-mono text-[10px] font-medium bg-[#ECFDF5] dark:bg-[#10B981]/15 border border-[#16794C]/25 dark:border-[#10B981]/30 text-[#16794C] dark:text-[#34D399]'
                          }
                        >
                          {isHumanReview && (
                            <>
                              <span
                                aria-hidden="true"
                                className="w-1.5 h-1.5 rounded-full bg-[#EF4444] animate-pulse shrink-0 opacity-0 dark:opacity-100"
                              />
                              <Lock className="w-2.5 h-2.5 shrink-0" strokeWidth={2.2} />
                            </>
                          )}
                          {routing.routingMode}
                        </span>
                      </td>
                      <td className={`py-3.5 pr-3 whitespace-nowrap ${getPriorityTextStyle(ticket.priority)}`}>
                        <span className="inline-flex items-center gap-1.5">
                          {ticket.priority === 'Critical' && (
                            <span
                              aria-hidden="true"
                              className="w-1.5 h-1.5 rounded-full bg-[#EF4444] animate-pulse shrink-0 opacity-0 dark:opacity-100"
                            />
                          )}
                          {translatePriority(ticket.priority)}
                        </span>
                      </td>
                      <td className={`py-3.5 pr-3 whitespace-nowrap font-medium ${getStatusTextStyle(ticket.status)}`}>
                        {translateStatus(ticket.status)}
                      </td>
                      <td
                        className={`py-3.5 pr-3 whitespace-nowrap text-right font-mono tabular-nums ${
                          isHighRisk
                            ? 'text-[#A63A24] dark:text-[#FCA5A5] font-semibold'
                            : 'text-[#1E2229]/75 dark:text-[#D1D5DB]'
                        }`}
                      >
                        <span className="inline-flex items-center justify-end gap-1.5">
                          {isHighRisk && (
                            <span
                              aria-hidden="true"
                              className="w-1.5 h-1.5 rounded-full bg-[#EF4444] animate-pulse shrink-0 opacity-0 dark:opacity-100"
                            />
                          )}
                          {isHighRisk
                            ? `${t.officer.highRiskPrefix} · ${sla.label}`
                            : sla.label}
                        </span>
                      </td>
                      <td className="py-3.5 text-right whitespace-nowrap">
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            openInspector(ticket);
                          }}
                          className="dark-btn-glow px-2.5 py-1.5 rounded-md border border-[#1E2229]/15 dark:border-white/[0.14] bg-[#FAF4E0] dark:bg-[#000000] dark:text-[#F9FAFB] hover:bg-[#121417] hover:text-[#FCF6DF] dark:hover:bg-[#FF9933] dark:hover:text-[#000000] transition-colors font-medium"
                        >
                          {t.officer.inspect}
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
            {filteredQueue.length === 0 && (
              <div className="py-10 text-center text-sm text-[#1E2229]/60 dark:text-[#9CA3AF]">
                {t.officer.noMatchingGrievances}
              </div>
            )}
          </div>

          {filteredQueue.length > 5 && (
            <div className="mt-4 pt-3 border-t border-[#1E2229]/10 dark:border-white/[0.08] flex flex-wrap items-center gap-3 md:pr-44 text-xs">
              <span className="font-mono tabular-nums text-[#1E2229]/65 dark:text-[#9CA3AF]">
                Showing {visibleQueue.length} of {filteredQueue.length} tickets
              </span>
              <button
                type="button"
                onClick={() => setShowAllQueueRows((prev) => !prev)}
                className="dark-btn-glow inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg border border-[#1E2229]/15 dark:border-white/[0.14] bg-white dark:bg-[#000000] text-[#121417] dark:text-[#FF9933] font-semibold hover:bg-[#FAF4E0] dark:hover:bg-[#18181B] transition-colors whitespace-nowrap"
              >
                {showAllQueueRows ? (
                  <>
                    <ChevronUp className="w-3.5 h-3.5" strokeWidth={2} />
                    <span>Show Top 5</span>
                  </>
                ) : (
                  <>
                    <ChevronDown className="w-3.5 h-3.5" strokeWidth={2} />
                    <span>Show all {filteredQueue.length} tickets</span>
                  </>
                )}
              </button>
            </div>
          )}
        </div>
        )}
      </div>

      {/* Extension 03 — Self-contained Department Dependencies & Hand-off Loop Detector */}
      <WorkflowLoopDemoCard />

      {/* Extension 04 — Self-contained Field Verification & Anti-Spoofing */}
      <FieldVerificationDemoCard />

      {/* Extension 07 — Self-contained Simulated Clock & Escalation Demo */}
      <EscalationClockDemoCard ticket={tickets[0] ?? null} />

      {/* Case Inspection Slide-Over Drawer */}
      {selectedTicket &&
        (() => {
          const drawerOverlay = (
            <div
              role="dialog"
              aria-modal="true"
              aria-label={`${selectedTicket.id}`}
              className="fixed inset-0 z-[60] flex justify-end bg-[#121417]/45 dark:bg-black/80 backdrop-blur-xs"
              onClick={() => setSelectedTicketId(null)}
            >
              <div
                onClick={(e) => e.stopPropagation()}
                className="w-full max-w-xl h-full flex flex-col bg-[#FCF6DF] dark:bg-[#09090B] border-l border-[#1E2229]/15 dark:border-white/[0.11] shadow-2xl overflow-hidden"
              >
                <div className="shrink-0 flex items-start justify-between gap-4 px-6 py-4 sm:px-7 sm:py-5 border-b border-[#1E2229]/12 dark:border-white/[0.10] bg-[#FAF4E0] dark:bg-[#111111]">
                  <div className="space-y-1 min-w-0">
                    <div className="flex flex-wrap items-center gap-2 text-xs font-mono text-[#1E2229]/65 dark:text-[#9CA3AF]">
                      <span>{selectedTicket.id}</span>
                      <span aria-hidden="true">·</span>
                      <span>{translateTaluka(selectedTicket.taluka)}</span>
                      <span aria-hidden="true">·</span>
                      <span className={getStatusTextStyle(selectedTicket.status)}>
                        {translateStatus(selectedTicket.status)}
                      </span>
                    </div>
                    <h2 className="font-display text-xl font-bold text-[#121417] dark:text-[#F9FAFB] break-words">
                      {selectedTicket.title}
                    </h2>
                  </div>
                  <button
                    type="button"
                    onClick={() => setSelectedTicketId(null)}
                    aria-label={t.officer.closeDrawerAria}
                    className="dark-btn-glow shrink-0 min-h-[40px] min-w-[40px] flex items-center justify-center rounded-lg border border-[#1E2229]/15 dark:border-white/[0.14] bg-white dark:bg-[#000000] hover:bg-[#FAF4E0] dark:hover:bg-[#18181B]"
                  >
                    <X className="w-4 h-4" strokeWidth={1.75} />
                  </button>
                </div>

                <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain px-6 py-5 sm:px-7 pb-10 space-y-6">

            {/* Citizen, Identity Shield & Policy Metadata */}
            <div className="grid grid-cols-2 gap-4 text-xs">
              <div>
                <span className="text-[#1E2229]/60 dark:text-[#9CA3AF] block">
                  {t.officer.citizenLabel}{' '}
                  {selectedTicket.identityMasked || selectedTicket.sensitiveFlag
                    ? t.officer.maskedByPolicyTag
                    : ''}
                </span>
                <span className="font-medium text-[#121417] dark:text-[#F9FAFB] inline-flex items-center gap-1">
                  {(selectedTicket.identityMasked || selectedTicket.sensitiveFlag) && (
                    <Shield className="w-3.5 h-3.5 text-[#5B3E8C] dark:text-[#FF9933]" strokeWidth={1.75} />
                  )}
                  {selectedTicket.identityMasked || selectedTicket.sensitiveFlag
                    ? t.citizen.certPrivacyProtected
                    : `${selectedTicket.citizenName} · ${selectedTicket.citizenPhone}`}
                </span>
              </div>
              <div>
                <span className="text-[#1E2229]/60 dark:text-[#9CA3AF] block">
                  {t.officer.localityGisLabel}
                </span>
                <span className="font-medium text-[#121417] dark:text-[#F9FAFB] inline-flex items-center gap-1">
                  <MapPin className="w-3.5 h-3.5" strokeWidth={1.75} />
                  {selectedTicket.identityMasked || selectedTicket.sensitiveFlag
                    ? `${translateTaluka(selectedTicket.taluka)} (${t.officer.privacyZoneMasked})`
                    : `${selectedTicket.wardOrVillage} (${selectedTicket.lat}, ${selectedTicket.lng})`}
                </span>
              </div>
              <div>
                <span className="text-[#1E2229]/60 dark:text-[#9CA3AF] block">
                  {t.officer.filedLabel}
                </span>
                <span className="font-mono dark:text-[#D1D5DB]">
                  {formatRelativeLocalized(selectedTicket.createdAt)}
                </span>
              </div>
              <div>
                <span className="text-[#1E2229]/60 dark:text-[#9CA3AF] block">
                  {t.officer.slaStatusLabel}
                </span>
                <span className="font-mono inline-flex items-center gap-1 dark:text-[#D1D5DB]">
                  <Clock className="w-3.5 h-3.5" strokeWidth={1.75} />
                  {formatSlaLocalized(selectedTicket.slaDeadline, selectedTicket.status).label}
                  {computeEffectiveSlaRisk({
                    slaDeadline: selectedTicket.slaDeadline,
                    status: selectedTicket.status,
                  }) === 'HIGH'
                    ? ` (${t.officer.highRiskPrefix})`
                    : ''}
                </span>
              </div>
            </div>

            {/* Policy Gatekeeper Flags */}
            <div
              className={`p-3.5 rounded-xl border text-xs space-y-2 ${
                selectedHumanReviewEval.routingMode === 'HUMAN_REVIEW'
                  ? 'bg-[#FEF2F2] border-[#DC2626]/35 dark:bg-[#230E12]/90 dark:border-[#EF4444]/35'
                  : 'bg-[#ECFDF5] border-[#16794C]/25 dark:bg-[#0B1E17]/90 dark:border-[#10B981]/30'
              }`}
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="inline-flex flex-wrap items-center gap-2 font-semibold text-[#121417] dark:text-[#F9FAFB]">
                  <span>{t.officer.policyGatekeeperLabel}</span>
                  <span
                    className={
                      selectedHumanReviewEval.routingMode === 'HUMAN_REVIEW'
                        ? 'inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md font-mono text-[11px] font-semibold bg-[#FEE2E2] dark:bg-[#EF4444]/15 border border-[#DC2626]/40 dark:border-[#EF4444]/40 text-[#991B1B] dark:text-[#FCA5A5]'
                        : 'inline-flex items-center gap-1 px-2 py-0.5 rounded-md font-mono text-[11px] font-semibold bg-[#D8EFE0] dark:bg-[#10B981]/15 border border-[#16794C]/30 dark:border-[#10B981]/35 text-[#16794C] dark:text-[#34D399]'
                    }
                  >
                    {selectedHumanReviewEval.routingMode === 'HUMAN_REVIEW' && (
                      <>
                        <span
                          aria-hidden="true"
                          className="w-1.5 h-1.5 rounded-full bg-[#EF4444] animate-pulse shrink-0 opacity-0 dark:opacity-100"
                        />
                        <Lock className="w-3 h-3 shrink-0" strokeWidth={2.2} />
                      </>
                    )}
                    {selectedHumanReviewEval.routingMode}
                  </span>
                </div>
                <span className="font-mono text-[11px] tabular-nums text-[#1E2229]/70 dark:text-[#9CA3AF]">
                  {t.officer.confidenceLabel} {Math.round(selectedTicket.aiConfidence * 100)}%
                </span>
              </div>
              {selectedHumanReviewEval.requiresHumanReview &&
                selectedHumanReviewEval.reasons.length > 0 && (
                  <div className="text-[11px] text-[#991B1B] dark:text-[#FCA5A5] font-medium">
                    Triggers: {selectedHumanReviewEval.reasons.join(' · ')}
                  </div>
                )}
              <div className="flex flex-wrap gap-3 font-mono text-[11px] text-[#1E2229]/80 dark:text-[#D1D5DB]">
                <span>
                  identity_hiding={String(Boolean(selectedHumanReviewEval.mustMaskIdentity || selectedTicket.identityMasked))}
                </span>
                <span>
                  sensitive={String(Boolean(selectedTicket.sensitiveFlag))}
                </span>
                <span>
                  auto_resolution={String(selectedTicket.autoResolutionAllowed ?? true)}
                </span>
                {selectedTicket.evidenceMode && (
                  <span>
                    evidence_mode={selectedTicket.evidenceMode}
                    {selectedTicket.evidenceEnforced ? ' (enforced)' : ' (V2)'}
                  </span>
                )}
              </div>
              {selectedTicket.policyRuleApplied && (
                <div className="font-mono text-[11px] text-[#1E2229]/75 dark:text-[#9CA3AF]">
                  {selectedTicket.policyRuleApplied}
                </div>
              )}
              {selectedTicket.langfuseTraceUrl && (
                <a
                  href={selectedTicket.langfuseTraceUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 font-mono text-[#9A5D00] dark:text-[#FFB700] underline pt-0.5"
                >
                  {t.officer.openLangfuseTrace}{' '}
                  <ExternalLink className="w-3 h-3" strokeWidth={1.75} />
                </a>
              )}
            </div>

            {/* V3/V4 Dynamic Intake Fields & Follow-Up Flag */}
            {(selectedTicket.followUpRequired ||
              (selectedTicket.answersJson &&
                Object.keys(selectedTicket.answersJson).length > 0)) && (
              <div className="p-3.5 rounded-xl bg-[#FFFDF5] dark:bg-[#111111] border border-[#1E2229]/12 dark:border-white/[0.11] text-xs space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-semibold text-[#121417] dark:text-[#F9FAFB]">
                    Dynamic Intake Answers (fields.csv)
                  </span>
                  {selectedTicket.followUpRequired && (
                    <span className="px-2 py-0.5 rounded bg-[#FFF8EB] dark:bg-[#FF9933]/15 text-[#9A5D00] dark:text-[#FFB700] font-mono text-[10px] font-semibold">
                      FOLLOW-UP REQUIRED
                    </span>
                  )}
                </div>

                {selectedTicket.answersJson &&
                  Object.keys(selectedTicket.answersJson).length > 0 && (
                    <div className="flex flex-wrap gap-2 font-mono text-[11px]">
                      {Object.entries(selectedTicket.answersJson).map(([k, v]) => (
                        <span
                          key={k}
                          className="px-2 py-0.5 rounded bg-[#FAF4E0] dark:bg-[#000000] border border-[#1E2229]/10 dark:border-white/[0.12] dark:text-[#D1D5DB]"
                        >
                          {k}: <strong>{String(v)}</strong>
                        </span>
                      ))}
                    </div>
                  )}

                {selectedTicket.followUpRequired && (
                  <div className="text-[11px] text-[#9A5D00] dark:text-[#FFB700] space-y-0.5">
                    {(selectedTicket.missingFields?.length ?? 0) > 0 && (
                      <div className="font-mono">
                        Missing mandatory fields: {selectedTicket.missingFields?.join(', ')}
                      </div>
                    )}
                    {(selectedTicket.invalidFields?.length ?? 0) > 0 && (
                      <div className="font-mono">
                        Invalid fields:{' '}
                        {selectedTicket.invalidFields
                          ?.map((inv) => `${inv.field} (${inv.reason})`)
                          .join('; ')}
                      </div>
                    )}
                  </div>
                )}
              </div>
            )}

            {/* V4+ Tiered Escalation Ladder & Append-Only Deadline History */}
            <div className="p-3.5 rounded-xl bg-[#FFFDF5] dark:bg-[#111111] border border-[#1E2229]/12 dark:border-white/[0.11] text-xs space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <div className="font-semibold text-[#121417] dark:text-[#F9FAFB]">
                    Escalation Ladder: Level {selectedTicket.escalationLevel ?? 0} (
                    {selectedTicket.escalationRole ?? 'OFFICER'})
                  </div>
                  <div className="font-mono text-[10px] opacity-70 dark:text-[#9CA3AF]">
                    Policy Spec: {selectedTicket.escalationHoursSpec ?? '24|12'}h (Sup|Sr) ·
                    Submitted: {selectedTicket.createdAt.slice(0, 10)} (preserved)
                  </div>
                </div>
                {!isResolvedStatus(selectedTicket.status) && (
                  <button
                    type="button"
                    disabled={isEscalating}
                    onClick={handleAdvanceEscalation}
                    className="dark-btn-glow inline-flex items-center gap-1 min-h-[32px] px-2.5 rounded-lg bg-[#A63A24] text-white dark:bg-[#EF4444] dark:text-white text-[11px] font-semibold hover:opacity-90 disabled:opacity-50"
                  >
                    {isEscalating && <Loader2 className="w-3 h-3 animate-spin" />}
                    <span>
                      {(selectedTicket.escalationLevel ?? 0) >= 2
                        ? 'Flag Human Intervention'
                        : 'Advance Tier (Missed Deadline)'}
                    </span>
                  </button>
                )}
              </div>

              {selectedTicket.needsHumanIntervention && (
                <div className="p-2.5 rounded-lg bg-[#FEF2F2] dark:bg-[#EF4444]/15 border border-[#A63A24]/30 dark:border-[#EF4444]/35 text-[#A63A24] dark:text-[#FCA5A5] font-semibold text-[11px] flex items-center gap-1.5">
                  <span
                    aria-hidden="true"
                    className="w-1.5 h-1.5 rounded-full bg-[#EF4444] animate-pulse shrink-0 opacity-0 dark:opacity-100"
                  />
                  <span>
                    HUMAN INTERVENTION REQUIRED:{' '}
                    {selectedTicket.humanInterventionReason ||
                      'Overdue at top SENIOR escalation level.'}
                  </span>
                </div>
              )}

              {(selectedTicket.deadlineHistory?.length ?? 0) > 0 && (
                <div className="space-y-1">
                  <div className="text-[10px] font-semibold uppercase tracking-wider opacity-60 dark:text-[#9CA3AF]">
                    Append-Only Deadline History ({selectedTicket.deadlineHistory?.length})
                  </div>
                  <div className="max-h-28 overflow-y-auto space-y-1 font-mono text-[10px]">
                    {selectedTicket.deadlineHistory?.map((item, idx) => (
                      <div
                        key={`${item.recordedAt}-${idx}`}
                        className="flex flex-wrap items-center justify-between gap-2 px-2 py-1 rounded bg-[#FAF4E0] dark:bg-[#000000] border border-[#1E2229]/10 dark:border-white/[0.10] dark:text-[#D1D5DB]"
                      >
                        <span>
                          L{item.level} ({item.role}): {item.reason}
                        </span>
                        <span className="opacity-75">
                          Due {item.deadline.slice(0, 16).replace('T', ' ')}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>

            {selectedTicket.supervisorAlert && (
              <div className="p-3 rounded-xl bg-[#FEF2F2] dark:bg-[#230E12]/90 border border-[#A63A24]/25 dark:border-[#EF4444]/35 text-xs text-[#A63A24] dark:text-[#FCA5A5]">
                <strong>{t.officer.supervisorAlert}</strong> {selectedTicket.supervisorAlert}
              </div>
            )}

            <div className="space-y-1.5">
              <h3 className="text-xs font-semibold text-[#121417] dark:text-[#F9FAFB]">
                {t.officer.citizenNarrative}
              </h3>
              <p className="text-sm leading-relaxed text-[#1E2229]/85 dark:text-[#D1D5DB]">
                {selectedTicket.description}
              </p>
            </div>

            {selectedTicket.disputeReason && (
              <div className="p-3 rounded-xl bg-[#FFF8EB] dark:bg-[#111111] border border-[#9A5D00]/25 dark:border-[#FF9933]/30 text-xs text-[#784900] dark:text-[#FFB700]">
                <strong>{t.officer.citizenDisputeClaim}</strong> {selectedTicket.disputeReason}
              </div>
            )}

            {/* Duplicate Cluster Metadata */}
            {selectedTicket.clusterId && (
              <div className="p-3.5 rounded-xl bg-[#FFFDF5] dark:bg-[#111111] border border-[#1E2229]/12 dark:border-white/[0.11] text-xs space-y-1.5">
                <div className="flex items-center justify-between">
                  <span className="font-semibold text-[#121417] dark:text-[#F9FAFB] inline-flex items-center gap-1.5">
                    <Layers className="w-3.5 h-3.5 text-[#9A5D00] dark:text-[#FF9933]" strokeWidth={1.75} />
                    {t.officer.clusterPrefix} {selectedTicket.clusterId}
                  </span>
                  <span className="font-mono tabular-nums text-[#9A5D00] dark:text-[#FFB700]">
                    {selectedClusterPeers.length} {t.officer.linkedTicketsLabel} (
                    {selectedTicket.reportCount ?? selectedClusterPeers.length}{' '}
                    {t.officer.reportsSuffix})
                  </span>
                </div>
                {selectedClusterPeers.length > 1 && (
                  <div className="text-[11px] font-mono text-[#1E2229]/70 dark:text-[#9CA3AF]">
                    {t.officer.membersLabel} {selectedClusterPeers.map((p) => p.id).join(', ')}
                  </div>
                )}
              </div>
            )}

            {/* Before vs After Photos & Vision Verification */}
            <div className="rounded-xl border border-[#1E2229]/12 dark:border-white/[0.11] bg-[#FFFDF5] dark:bg-[#111111] p-4 space-y-3.5">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Eye className="w-4 h-4 text-[#16794C] dark:text-[#34D399]" strokeWidth={1.75} />
                  <h3 className="font-display text-sm font-semibold text-[#121417] dark:text-[#F9FAFB]">
                    {t.officer.visionTitle}
                  </h3>
                </div>
                <span className="text-[11px] font-mono text-[#1E2229]/65 dark:text-[#9CA3AF]">
                  gemini-3.5-flash-lite
                </span>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                <div className="space-y-1.5">
                  <span className="block text-[11px] font-medium text-[#1E2229]/75 dark:text-[#D1D5DB]">
                    {t.officer.beforePhotoLabel}
                  </span>
                  {selectedTicket.beforePhotoUrl ? (
                    <img
                      src={selectedTicket.beforePhotoUrl}
                      alt={t.officer.beforePhotoLabel}
                      className="w-full h-32 object-cover rounded-lg border border-[#1E2229]/15 dark:border-white/[0.14]"
                    />
                  ) : (
                    <div className="w-full h-32 rounded-lg bg-[#FAF4E0]/50 dark:bg-[#000000] border border-dashed border-[#1E2229]/20 dark:border-white/[0.16] flex items-center justify-center text-[11px] text-[#1E2229]/55 dark:text-[#9CA3AF] px-3 text-center">
                      {t.officer.noBeforePhoto}
                    </div>
                  )}
                </div>

                <div className="space-y-1.5">
                  <span className="block text-[11px] font-medium text-[#1E2229]/75 dark:text-[#D1D5DB]">
                    {t.officer.afterPhotoLabel}
                  </span>
                  {afterPhotoData || selectedTicket.afterPhotoUrl ? (
                    <div className="relative">
                      <img
                        src={afterPhotoData ?? selectedTicket.afterPhotoUrl ?? ''}
                        alt={t.officer.afterPhotoLabel}
                        className="w-full h-32 object-cover rounded-lg border border-[#1E2229]/15 dark:border-white/[0.14]"
                      />
                      {afterPhotoData && (
                        <button
                          type="button"
                          onClick={() => {
                            setAfterPhotoData(null);
                            setAfterPhotoName(null);
                          }}
                          aria-label="Remove staged After Fix Photo"
                          className="absolute top-1.5 right-1.5 p-1.5 rounded-md bg-black/85 text-white hover:bg-[#EF4444]"
                        >
                          <Trash2 className="w-3.5 h-3.5" strokeWidth={1.75} />
                        </button>
                      )}
                    </div>
                  ) : (
                    <div className="w-full h-32 rounded-lg bg-[#FAF4E0]/50 dark:bg-[#000000] border border-dashed border-[#1E2229]/20 dark:border-white/[0.16] flex items-center justify-center text-[11px] text-[#1E2229]/55 dark:text-[#9CA3AF] px-3 text-center">
                      {t.officer.uploadAfterPhotoHint}
                    </div>
                  )}
                </div>
              </div>

              <input
                ref={afterPhotoInputRef}
                type="file"
                accept="image/png,image/jpeg,image/webp"
                onChange={(e) => void handleAfterPhotoChange(e)}
                className="hidden"
              />

              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setIsAfterCameraOpen(true)}
                    disabled={isResolvingVision || isCheckingVisionPreview}
                    className="dark-btn-glow inline-flex items-center gap-1.5 min-h-[38px] px-3 rounded-lg border border-[#16794C]/30 dark:border-[#10B981]/35 bg-white dark:bg-[#000000] text-xs font-medium text-[#16794C] dark:text-[#34D399] hover:bg-[#ECFDF5] dark:hover:bg-[#18181B]"
                  >
                    <Camera className="w-3.5 h-3.5" strokeWidth={1.85} />
                    <span>{t.officer.clickAfterPhoto}</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => afterPhotoInputRef.current?.click()}
                    disabled={isResolvingVision || isCheckingVisionPreview}
                    className="dark-btn-glow inline-flex items-center gap-1.5 min-h-[38px] px-3 rounded-lg border border-[#1E2229]/15 dark:border-white/[0.14] bg-white dark:bg-[#000000] text-xs font-medium dark:text-[#F9FAFB] hover:bg-[#FAF4E0] dark:hover:bg-[#18181B]"
                  >
                    <ImageIcon className="w-3.5 h-3.5" strokeWidth={1.75} />
                    <span>
                      {afterPhotoName
                        ? `${t.officer.selectedPrefix} ${afterPhotoName.slice(0, 22)}`
                        : t.officer.uploadAfterFixPhoto}
                    </span>
                  </button>
                </div>

                {selectedClusterPeers.length > 1 && (
                  <label className="inline-flex items-center gap-2 text-xs text-[#1E2229]/85 dark:text-[#D1D5DB] cursor-pointer">
                    <input
                      type="checkbox"
                      checked={resolveCluster}
                      onChange={(e) => setResolveCluster(e.target.checked)}
                      className="rounded border-[#1E2229]/30 accent-[#10B981]"
                    />
                    <span>
                      {t.officer.bulkResolvePrefix} {selectedClusterPeers.length}{' '}
                      {t.officer.bulkResolveSuffix}
                    </span>
                  </label>
                )}
              </div>

              {afterPhotoData && (
                <button
                  type="button"
                  disabled={isCheckingVisionPreview || isResolvingVision}
                  onClick={() => void handleRunVisionPreview()}
                  className="dark-btn-glow w-full inline-flex items-center justify-center gap-2 min-h-[38px] px-3.5 rounded-xl border border-[#C26D1F]/35 dark:border-[#FF9933]/35 bg-white dark:bg-[#000000] text-xs font-semibold text-[#9A5D00] dark:text-[#FFB700] hover:bg-[#FAF4E0] dark:hover:bg-[#18181B] disabled:opacity-50"
                >
                  {isCheckingVisionPreview ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" strokeWidth={1.75} />
                  ) : (
                    <Sparkles className="w-3.5 h-3.5" strokeWidth={1.75} />
                  )}
                  <span>
                    {isCheckingVisionPreview
                      ? t.officer.runningVisionCheck
                      : t.officer.runVisionCheckBtn}
                  </span>
                </button>
              )}

              {(visionPreviewNote || selectedTicket.visionVerificationNote) && (
                <div className="p-3 rounded-lg bg-[#FFF8EB] dark:bg-[#000000] border border-[#9A5D00]/25 dark:border-[#FF9933]/30 text-xs space-y-1">
                  <div className="font-semibold text-[#9A5D00] dark:text-[#FFB700]">
                    {visionPreviewNote ? t.officer.visionPreviewReady : t.officer.aiRecHeading}
                  </div>
                  <p className="text-[#1E2229]/85 dark:text-[#D1D5DB] leading-relaxed">
                    {(visionPreviewNote || selectedTicket.visionVerificationNote || '').replace(
                      /^AI Recommendation — Not Verified Fact:\s*/i,
                      ''
                    )}
                  </p>
                </div>
              )}

              {resolveFeedback && (
                <div className="p-2.5 rounded-lg bg-[#ECFDF5] dark:bg-[#10B981]/15 border border-[#16794C]/25 dark:border-[#10B981]/30 text-xs text-[#16794C] dark:text-[#34D399]">
                  {resolveFeedback}
                </div>
              )}

              {isResolveButtonBlocked && (
                <div
                  role="alert"
                  className="p-2.5 rounded-lg bg-[#FEF2F2] dark:bg-[#EF4444]/15 border border-[#DC2626]/40 dark:border-[#EF4444]/40 text-[11px] text-[#991B1B] dark:text-[#FCA5A5] space-y-1"
                >
                  <div className="flex items-center gap-2 font-semibold">
                    <span
                      aria-hidden="true"
                      className="w-1.5 h-1.5 rounded-full bg-[#EF4444] animate-pulse shrink-0 opacity-0 dark:opacity-100"
                    />
                    <Lock className="w-3.5 h-3.5 shrink-0" strokeWidth={2} />
                    <span>{COMPULSORY_SIGNATURE_ERROR}</span>
                  </div>
                  {selectedHumanReviewEval.reasons.length > 0 && (
                    <div className="pl-5 text-[10px] opacity-90">
                      Triggers: {selectedHumanReviewEval.reasons.join(' · ')}
                    </div>
                  )}
                </div>
              )}

              {selectedTicket.evidenceEnforced &&
                selectedTicket.evidenceMode &&
                selectedTicket.evidenceMode !== 'none' && (
                  <div className="p-2.5 rounded-lg bg-[#FFF8EB] dark:bg-[#000000] border border-[#9A5D00]/25 dark:border-[#FF9933]/30 text-[11px] text-[#784900] dark:text-[#FFB700]">
                    <strong>V3+ Evidence Gate ({selectedTicket.evidenceMode}):</strong>{' '}
                    {selectedTicket.evidenceMode === 'before_after'
                      ? 'Paired Before-Issue and After-Fix photos are required before closure.'
                      : 'A written officer resolution/work note is required before closure.'}
                  </div>
                )}

              <button
                type="button"
                disabled={isResolvingVision || isResolveButtonBlocked}
                onClick={handleResolveWithVision}
                className="dark-btn-glow w-full inline-flex items-center justify-center gap-2 min-h-[42px] px-4 rounded-xl bg-[#16794C] hover:bg-[#13653F] text-white dark:bg-[#10B981] dark:hover:bg-[#059669] dark:text-[#000000] text-xs font-semibold disabled:opacity-45 disabled:cursor-not-allowed"
              >
                {isResolvingVision ? (
                  <Loader2 className="w-4 h-4 animate-spin" strokeWidth={1.75} />
                ) : (
                  <ShieldCheck className="w-4 h-4" strokeWidth={1.75} />
                )}
                <span>
                  {afterPhotoData ? t.officer.compareResolveBtn : t.officer.resolveOfficerBtn}
                </span>
              </button>
            </div>

            {/* RAG Historical Precedents */}
            {selectedTicket.precedentCases && selectedTicket.precedentCases.length > 0 && (
              <div className="space-y-2 text-xs">
                <h3 className="font-semibold text-[#121417] dark:text-[#F9FAFB]">
                  {t.officer.ragPrecedentsPrefix} ({selectedTicket.precedentCases.length})
                </h3>
                <div className="divide-y divide-[#1E2229]/10 dark:divide-white/[0.08] rounded-xl border border-[#1E2229]/12 dark:border-white/[0.11] bg-[#FFFDF5] dark:bg-[#111111] px-3.5">
                  {selectedTicket.precedentCases.map((p) => (
                    <div key={p.id} className="py-2.5 space-y-0.5">
                      <div className="flex items-center justify-between font-mono text-[11px] tabular-nums">
                        <span className="dark:text-[#F9FAFB]">
                          {p.id} · {translateTaluka(p.taluka)}
                        </span>
                        <span className="text-[#16794C] dark:text-[#34D399]">
                          {Math.round(p.similarity * 100)}% {t.officer.matchWord} ·{' '}
                          {p.resolution_hours ?? 24}h
                        </span>
                      </div>
                      <p className="text-[#1E2229]/80 dark:text-[#D1D5DB]">
                        {p.resolution_summary || p.clean_description}
                      </p>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* Simulated Dispatches */}
            {selectedTicketDispatches.length > 0 && (
              <div className="space-y-2 text-xs">
                <h3 className="font-semibold text-[#121417] dark:text-[#F9FAFB]">
                  {t.officer.simulatedDispatchesPrefix} ({selectedTicketDispatches.length})
                </h3>
                <div className="space-y-2">
                  {selectedTicketDispatches.map((d) => (
                    <div
                      key={d.id}
                      className="p-2.5 rounded-xl bg-[#FFFDF5] dark:bg-[#111111] border border-[#1E2229]/12 dark:border-white/[0.11] space-y-1"
                    >
                      <div className="flex items-center justify-between font-mono text-[11px] tabular-nums dark:text-[#F9FAFB]">
                        <span className="inline-flex items-center gap-1 font-semibold">
                          {d.channel === 'EMAIL' ? (
                            <Mail className="w-3 h-3" strokeWidth={1.75} />
                          ) : (
                            <MessageSquare className="w-3 h-3" strokeWidth={1.75} />
                          )}
                          {d.channel} &rarr; {d.recipient}
                        </span>
                        <span className="dark:text-[#9CA3AF]">{formatClockTime(d.created_at)}</span>
                      </div>
                      <p className="text-[#1E2229]/80 dark:text-[#D1D5DB]">{d.message}</p>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* Gemini AI Case Advisor */}
            <div className="rounded-xl border border-[#1E2229]/12 dark:border-white/[0.11] bg-[#FFFDF5] dark:bg-[#111111] p-4 space-y-3">
              <div className="flex items-center justify-between gap-3">
                <div className="flex items-center gap-2">
                  <Sparkles
                    className="w-4 h-4 text-[#9A5D00] dark:text-[#FF9933]"
                    strokeWidth={1.75}
                  />
                  <h3 className="font-display text-sm font-semibold text-[#121417] dark:text-[#F9FAFB]">
                    {t.officer.geminiAdvisorTitle}
                  </h3>
                </div>
                <button
                  type="button"
                  onClick={handleAnalyzeCase}
                  disabled={isAnalyzing}
                  className="dark-btn-glow inline-flex items-center gap-1.5 min-h-[34px] px-3 rounded-lg bg-[#121417] text-[#FCF6DF] dark:bg-[#FF9933] dark:hover:bg-[#FF8C00] dark:text-[#000000] text-xs font-semibold disabled:opacity-50"
                >
                  {isAnalyzing && <Loader2 className="w-3.5 h-3.5 animate-spin" strokeWidth={1.75} />}
                  <span>{analysisResult ? t.officer.refreshBrief : t.officer.generateBrief}</span>
                </button>
              </div>

              {analysisResult && (
                <div className="space-y-2.5 pt-2 border-t border-[#1E2229]/10 dark:border-white/[0.08] text-xs">
                  <p className="leading-relaxed text-[#121417] dark:text-[#F9FAFB]">
                    <strong>{t.officer.recommendedPlan}</strong> {analysisResult.actionPlan}
                  </p>
                  <div>
                    <strong className="block mb-1 text-[#1E2229]/70 dark:text-[#9CA3AF]">
                      {t.officer.verificationChecklist}
                    </strong>
                    <ul className="space-y-1 list-disc list-inside text-[#1E2229]/80 dark:text-[#D1D5DB]">
                      {analysisResult.verificationChecklist.map((item, idx) => (
                        <li key={idx}>{item}</li>
                      ))}
                    </ul>
                  </div>
                  <p className="text-[#9A5D00] dark:text-[#FFB700]">
                    <strong>{t.officer.slaGuidance}</strong> {analysisResult.escalationAdvice}
                  </p>
                </div>
              )}
            </div>

            {drawerError && (
              <div className="p-3 rounded-xl bg-[#FEF2F2] dark:bg-[#EF4444]/15 border border-[#A63A24]/30 dark:border-[#EF4444]/35 text-xs text-[#A63A24] dark:text-[#FCA5A5]">
                {drawerError}
              </div>
            )}

            {/* Officer Action Form */}
            <form
              onSubmit={handleSaveCaseUpdate}
              className="pt-4 border-t border-[#1E2229]/12 dark:border-white/[0.10] space-y-4"
            >
              <h3 className="font-display text-sm font-semibold text-[#121417] dark:text-[#F9FAFB] flex items-center gap-2">
                <UserCheck className="w-4 h-4 text-[#16794C] dark:text-[#34D399]" strokeWidth={1.75} />
                <span>{t.officer.updateAssignmentTitle}</span>
              </h3>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <label className="block space-y-1">
                  <span className="text-xs text-[#1E2229]/75 dark:text-[#9CA3AF]">
                    {t.officer.statusLabel}
                  </span>
                  <select
                    value={editStatus}
                    onChange={(e) => setEditStatus(e.target.value as TicketStatus)}
                    className="w-full min-h-[40px] px-3 rounded-lg bg-white dark:bg-[#000000] border border-[#1E2229]/15 dark:border-white/[0.14] text-xs dark:text-[#F9FAFB]"
                  >
                    <option value="Human Review">{translateStatus('Human Review')}</option>
                    <option value="DISPUTED_REOPENED">{translateStatus('DISPUTED_REOPENED')}</option>
                    <option value="Open">{translateStatus('Open')}</option>
                    <option value="In Progress">{translateStatus('In Progress')}</option>
                    <option value="Escalated">{translateStatus('Escalated')}</option>
                    <option value="Disputed">{translateStatus('Disputed')}</option>
                    <option value="RESOLVED">{translateStatus('RESOLVED')}</option>
                    <option value="Resolved">{translateStatus('Resolved')}</option>
                  </select>
                </label>

                <label className="block space-y-1">
                  <span className="text-xs text-[#1E2229]/75 dark:text-[#9CA3AF]">
                    {t.officer.assignedOfficerLabel}
                  </span>
                  <input
                    type="text"
                    value={editOfficer}
                    onChange={(e) => setEditOfficer(e.target.value)}
                    className="w-full min-h-[40px] px-3 rounded-lg bg-white dark:bg-[#000000] border border-[#1E2229]/15 dark:border-white/[0.14] text-xs dark:text-[#F9FAFB]"
                  />
                </label>
              </div>

              <label className="block space-y-1">
                <span className="text-xs text-[#1E2229]/75 dark:text-[#9CA3AF]">
                  {t.officer.inspectionNotesLabel}
                </span>
                <textarea
                  rows={3}
                  value={resolutionNotes}
                  onChange={(e) => setResolutionNotes(e.target.value)}
                  placeholder={t.officer.inspectionNotesPlaceholder}
                  className="w-full p-3 rounded-lg bg-white dark:bg-[#000000] border border-[#1E2229]/15 dark:border-white/[0.14] text-xs dark:text-[#F9FAFB]"
                />
              </label>

              {/* Extension 07 — Simulated Clock & Escalation Demo inside Case Inspector */}
              <EscalationClockDemoCard ticket={selectedTicket} compact />

              {/* Electronic Canvas Signature OR Typed Officer Attestation */}
              <div id="officer-signature-section" className="space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="inline-flex rounded-lg border border-[#1E2229]/15 dark:border-white/[0.14] bg-white dark:bg-[#111111] p-0.5 text-[11px]">
                    <button
                      type="button"
                      onClick={() => setSignatureMode('canvas')}
                      className={`px-2.5 py-1 rounded-md font-medium transition-colors ${
                        signatureMode === 'canvas'
                          ? 'bg-[#121417] text-[#FCF6DF] dark:bg-[#FF9933] dark:text-[#000000]'
                          : 'text-[#1E2229]/70 dark:text-[#D1D5DB]'
                      }`}
                    >
                      Draw Signature
                    </button>
                    <button
                      type="button"
                      onClick={() => setSignatureMode('typed')}
                      className={`px-2.5 py-1 rounded-md font-medium transition-colors ${
                        signatureMode === 'typed'
                          ? 'bg-[#121417] text-[#FCF6DF] dark:bg-[#FF9933] dark:text-[#000000]'
                          : 'text-[#1E2229]/70 dark:text-[#D1D5DB]'
                      }`}
                    >
                      Typed Name &amp; Badge ID
                    </button>
                  </div>
                  {selectedRequiresHumanSignature && hasValidOfficerSignature && (
                    <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#16794C] dark:text-[#34D399]">
                      <CheckCircle2 className="w-3.5 h-3.5" strokeWidth={2} />
                      <span>Signature Verified</span>
                    </span>
                  )}
                </div>

                {signatureMode === 'canvas' ? (
                  <SignaturePad
                    value={effectiveSignatureData}
                    onChange={(dataUrl) => {
                      setInspectorSignatureData(dataUrl);
                      setSignatureCleared(!dataUrl);
                      if (dataUrl) setDrawerError(null);
                    }}
                    officerName={editOfficer}
                    required={selectedRequiresHumanSignature}
                    disabled={isSavingTicket || isResolvingVision}
                    ledgerToken={selectedTicket.signatureLedgerToken}
                    signedAt={selectedTicket.signedAt}
                    signedByOfficer={selectedTicket.signedByOfficer}
                    labels={{
                      title: t.officer.signatureTitle,
                      optionalTag: t.officer.signatureOptionalTag,
                      requiredBadge: t.officer.signatureRequiredBadge,
                      capturedBadge: t.officer.signatureCapturedBadge,
                      autoSignBtn: t.officer.signatureAutoSignBtn,
                      clearBtn: t.officer.signatureClearBtn,
                      drawPrompt: t.officer.signatureDrawPrompt,
                      autoSignHint: t.officer.signatureAutoSignHint,
                      baselineLabel: t.officer.signatureBaselineLabel,
                      sealLabel: t.officer.signatureSealLabel,
                      ledgerNote: t.officer.signatureLedgerNote,
                      ledgerVerifiedPrefix: t.officer.signatureLedgerVerifiedPrefix,
                    }}
                  />
                ) : (
                  <div className={`rounded-xl border-2 p-3.5 bg-white dark:bg-[#111111] space-y-3 text-xs ${
                    selectedRequiresHumanSignature && !hasValidOfficerSignature
                      ? 'border-[#DC2626]/55 dark:border-[#EF4444]/55'
                      : hasValidOfficerSignature
                      ? 'border-[#15803D]/50 dark:border-[#10B981]/50'
                      : 'border-[#1E2229]/15 dark:border-white/[0.14]'
                  }`}>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                      <label className="block space-y-1">
                        <span className="text-[11px] font-medium text-[#1E2229]/75 dark:text-[#D1D5DB]">
                          Officer Full Name {selectedRequiresHumanSignature && <span className="text-[#DC2626] dark:text-[#EF4444]">*</span>}
                        </span>
                        <input
                          type="text"
                          value={typedOfficerName}
                          onChange={(e) => {
                            setTypedOfficerName(e.target.value);
                            setDrawerError(null);
                          }}
                          placeholder="e.g. Er. Prakash Deshmukh"
                          disabled={isSavingTicket || isResolvingVision}
                          className="w-full min-h-[38px] px-3 rounded-lg bg-white dark:bg-[#000000] border border-[#1E2229]/20 dark:border-white/[0.14] text-xs dark:text-[#F9FAFB]"
                        />
                      </label>
                      <label className="block space-y-1">
                        <span className="text-[11px] font-medium text-[#1E2229]/75 dark:text-[#D1D5DB]">
                          Officer Badge / Employee ID {selectedRequiresHumanSignature && <span className="text-[#DC2626] dark:text-[#EF4444]">*</span>}
                        </span>
                        <input
                          type="text"
                          value={typedBadgeId}
                          onChange={(e) => {
                            setTypedBadgeId(e.target.value);
                            setDrawerError(null);
                          }}
                          placeholder="e.g. MH-NND-2048"
                          disabled={isSavingTicket || isResolvingVision}
                          className="w-full min-h-[38px] px-3 rounded-lg bg-white dark:bg-[#000000] border border-[#1E2229]/20 dark:border-white/[0.14] text-xs font-mono dark:text-[#F9FAFB]"
                        />
                      </label>
                    </div>
                    <label className="flex items-start gap-2 cursor-pointer text-[11px] text-[#1E2229]/85 dark:text-[#D1D5DB]">
                      <input
                        type="checkbox"
                        checked={typedConfirmed}
                        onChange={(e) => {
                          setTypedConfirmed(e.target.checked);
                          if (e.target.checked) setDrawerError(null);
                        }}
                        disabled={isSavingTicket || isResolvingVision}
                        className="mt-0.5 rounded border-[#1E2229]/30 accent-[#10B981]"
                      />
                      <span>
                        I attest that I have personally reviewed the grievance evidence and authorize closure of case <span className="font-mono font-semibold">{selectedTicket.id}</span>.
                      </span>
                    </label>
                  </div>
                )}
              </div>

              {isBlockedByMissingSignature && (
                <div
                  role="alert"
                  className="p-2.5 rounded-lg bg-[#FEF2F2] dark:bg-[#EF4444]/15 border border-[#DC2626]/40 dark:border-[#EF4444]/40 text-[11px] text-[#991B1B] dark:text-[#FCA5A5] space-y-1"
                >
                  <div className="flex items-center gap-2 font-semibold">
                    <span
                      aria-hidden="true"
                      className="w-1.5 h-1.5 rounded-full bg-[#EF4444] animate-pulse shrink-0 opacity-0 dark:opacity-100"
                    />
                    <Lock className="w-3.5 h-3.5 shrink-0" strokeWidth={2} />
                    <span>{COMPULSORY_SIGNATURE_ERROR}</span>
                  </div>
                  {selectedHumanReviewEval.reasons.length > 0 && (
                    <div className="pl-5 text-[10px] opacity-90">
                      Triggers: {selectedHumanReviewEval.reasons.join(' · ')}
                    </div>
                  )}
                </div>
              )}

              <div className="flex items-center justify-end gap-3">
                <button
                  type="button"
                  onClick={() => setSelectedTicketId(null)}
                  className="min-h-[42px] px-4 rounded-xl text-xs font-medium text-[#1E2229]/75 dark:text-[#D1D5DB] hover:bg-[#FAF4E0] dark:hover:bg-white/[0.06]"
                >
                  {t.officer.closeBtn}
                </button>
                <button
                  type="submit"
                  disabled={isSavingTicket || isBlockedByMissingSignature}
                  className="dark-btn-glow inline-flex items-center gap-2 min-h-[42px] px-5 rounded-xl bg-[#121417] text-[#FCF6DF] dark:bg-[#FF9933] dark:hover:bg-[#FF8C00] dark:text-[#000000] text-xs font-semibold disabled:opacity-45 disabled:cursor-not-allowed"
                >
                  {isSavingTicket && <Loader2 className="w-3.5 h-3.5 animate-spin" strokeWidth={1.75} />}
                  <span>
                    {isResolvedStatus(editStatus) && selectedRequiresHumanSignature
                      ? 'Approve / Close Case'
                      : t.officer.saveStatusBtn}
                  </span>
                </button>
              </div>
                </form>
                </div>
              </div>
            </div>
          );

          return typeof document !== 'undefined'
            ? createPortal(drawerOverlay, document.body)
            : drawerOverlay;
        })()}

      <CameraCaptureModal
        isOpen={isAfterCameraOpen}
        mode="after"
        onCapture={(dataUrl, fileName) => {
          setAfterPhotoData(dataUrl);
          setAfterPhotoName(fileName);
          setVisionPreviewNote(null);
          setDrawerError(null);
        }}
        onClose={() => setIsAfterCameraOpen(false)}
      />
    </section>
  );
};
