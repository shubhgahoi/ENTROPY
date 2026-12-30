import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  Clock,
  History,
  Lock,
  RotateCcw,
  ShieldAlert,
  UserCheck,
} from 'lucide-react';
import { type GrievanceTicket } from '../types.ts';
import { safeFetchJson } from '../utils/api.ts';

type ClockRole = 'Duty Officer' | 'Supervisor' | 'Senior Officer' | 'Human Intervention Required';

interface EscalationTimelineEvent {
  id: string;
  step: number;
  simulatedClock: string;
  title: string;
  fromRole: ClockRole;
  toRole: ClockRole;
  newDeadline: string | null;
  reason: string;
  triggerCount: number;
  notifiedOwner: string;
}

interface EscalationClockDemoState {
  grievanceId: string;
  originalCreatedAt: string;
  originalEvidenceNote: string;
  activePolicyVersion: string;
  supervisorHours: number;
  seniorHours: number;
  currentRole: ClockRole;
  currentStageIndex: 0 | 1 | 2 | 3; // 0=Initial, 1=Reopened/Supervisor, 2=Senior, 3=Human Intervention
  simulatedClockIso: string;
  statusLabel: string;
  needsHumanIntervention: boolean;
  timeline: EscalationTimelineEvent[];
}

function parseHoursSpec(spec?: string | null): { supervisorHours: number; seniorHours: number } {
  const cleaned = String(spec || '24|12').trim();
  const [a, b] = cleaned.split('|').map((s) => Number(s.trim()));
  return {
    supervisorHours: Number.isFinite(a) && a > 0 ? a : 24,
    seniorHours: Number.isFinite(b) && b > 0 ? b : 12,
  };
}

function addHoursIso(baseIso: string, hours: number): string {
  const baseMs = Date.parse(baseIso);
  const valid = Number.isFinite(baseMs) ? baseMs : Date.parse('2026-12-29T09:00:00Z');
  return new Date(valid + hours * 3600000).toISOString();
}

function fmtShort(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toISOString().replace('T', ' ').slice(0, 16) + 'Z';
}

function buildInitialState(
  grievanceId: string,
  originalCreatedAt: string,
  policyVersion: string,
  supervisorHours: number,
  seniorHours: number,
  evidenceSummary: string
): EscalationClockDemoState {
  const initialDeadline = addHoursIso(originalCreatedAt, 48);
  const startClock = '2026-12-29T09:00:00.000Z';
  return {
    grievanceId,
    originalCreatedAt,
    originalEvidenceNote: evidenceSummary,
    activePolicyVersion: policyVersion,
    supervisorHours,
    seniorHours,
    currentRole: 'Duty Officer',
    currentStageIndex: 0,
    simulatedClockIso: startClock,
    statusLabel: 'Closed (Dispute Eligible)',
    needsHumanIntervention: false,
    timeline: [
      {
        id: `EVT-0-${grievanceId}`,
        step: 0,
        simulatedClock: originalCreatedAt,
        title: 'Original Grievance Filed & Assigned',
        fromRole: 'Duty Officer',
        toRole: 'Duty Officer',
        newDeadline: initialDeadline,
        reason: `Initial intake deadline recorded (${evidenceSummary}). Overall case age starts here and NEVER resets.`,
        triggerCount: 1,
        notifiedOwner: 'Duty Officer (Original Owner)',
      },
    ],
  };
}

interface EscalationClockDemoCardProps {
  ticket?: GrievanceTicket | null;
  compact?: boolean;
}

export const EscalationClockDemoCard: React.FC<EscalationClockDemoCardProps> = ({
  ticket,
  compact = false,
}) => {
  const grievanceId = ticket?.id || 'SRJ-2026-001';
  const originalCreatedAt = ticket?.createdAt || '2026-12-27T08:00:00.000Z';
  const evidenceSummary =
    ticket?.visionVerificationNote ||
    (ticket?.beforePhotoUrl ? 'Before photo attached & preserved' : 'Original field evidence preserved');

  const [policySpec, setPolicySpec] = useState<{ version: string; spec: string }>({
    version: ticket?.policyVersion || 'V4',
    spec: ticket?.escalationHoursSpec || '12|6',
  });

  // Pull active policy escalation_hours if available without touching PolicyUpdateLab
  useEffect(() => {
    if (ticket?.escalationHoursSpec) {
      const nextVersion = ticket.policyVersion || 'V4';
      const nextSpec = ticket.escalationHoursSpec;
      setPolicySpec((prev) =>
        prev.version === nextVersion && prev.spec === nextSpec
          ? prev
          : { version: nextVersion, spec: nextSpec }
      );
      return;
    }
    let cancelled = false;
    safeFetchJson<{
      activeVersion?: string;
      localRules?: Array<{ escalation_hours_spec?: string | null }>;
    }>('/api/policy/status')
      .then(({ data }) => {
        if (cancelled || !data) return;
        const specFromRule = data.localRules?.find((r) => r.escalation_hours_spec)?.escalation_hours_spec;
        if (data.activeVersion) {
          const nextVersion = data.activeVersion;
          const nextSpec = specFromRule || (data.activeVersion === 'V4' ? '12|6' : '24|12');
          setPolicySpec((prev) =>
            prev.version === nextVersion && prev.spec === nextSpec
              ? prev
              : { version: nextVersion, spec: nextSpec }
          );
        }
      })
      .catch(() => {
        // Use fallback V4 12|6
      });
    return () => {
      cancelled = true;
    };
  }, [ticket?.escalationHoursSpec, ticket?.policyVersion]);

  const { supervisorHours, seniorHours } = useMemo(
    () => parseHoursSpec(policySpec.spec),
    [policySpec.spec]
  );

  const storageKey = `surajya_ext07_clock_${grievanceId}`;

  const [state, setState] = useState<EscalationClockDemoState>(() =>
    buildInitialState(
      grievanceId,
      originalCreatedAt,
      policySpec.version,
      supervisorHours,
      seniorHours,
      evidenceSummary
    )
  );

  const loadedStorageKeyRef = useRef<string>(storageKey);

  useEffect(() => {
    if (loadedStorageKeyRef.current === storageKey) return;
    loadedStorageKeyRef.current = storageKey;
    try {
      const raw = window.localStorage.getItem(storageKey);
      if (raw) {
        const parsed = JSON.parse(raw) as EscalationClockDemoState;
        if (parsed && parsed.grievanceId === grievanceId && Array.isArray(parsed.timeline)) {
          setState(parsed);
          return;
        }
      }
    } catch {
      // Ignore invalid cache
    }
    setState(
      buildInitialState(
        grievanceId,
        originalCreatedAt,
        policySpec.version,
        supervisorHours,
        seniorHours,
        evidenceSummary
      )
    );
  }, [storageKey, grievanceId, originalCreatedAt, policySpec.version, supervisorHours, seniorHours, evidenceSummary]);

  useEffect(() => {
    if (state.grievanceId !== grievanceId) return;
    try {
      window.localStorage.setItem(storageKey, JSON.stringify(state));
    } catch {
      // Ignore quota
    }
  }, [storageKey, grievanceId, state]);

  const originalAgeHours = useMemo(() => {
    const startMs = Date.parse(state.originalCreatedAt);
    const nowMs = Date.parse(state.simulatedClockIso);
    if (!Number.isFinite(startMs) || !Number.isFinite(nowMs)) return 0;
    return Math.max(0, Math.round((nowMs - startMs) / 3600000));
  }, [state.originalCreatedAt, state.simulatedClockIso]);

  const handleCitizenDisputeReopen = () => {
    setState((prev) => {
      if (prev.currentStageIndex >= 1) return prev; // Count trigger once!
      const nextClock = prev.simulatedClockIso;
      const supDeadline = addHoursIso(nextClock, supervisorHours);
      const evt: EscalationTimelineEvent = {
        id: `EVT-1-${prev.grievanceId}`,
        step: 1,
        simulatedClock: nextClock,
        title: 'Citizen Dispute — Case Reopened (Same ID)',
        fromRole: 'Duty Officer',
        toRole: 'Supervisor',
        newDeadline: supDeadline,
        reason: `Citizen contested premature closure. Original age (${originalAgeHours}h) & evidence intact. Assigned Supervisor with +${supervisorHours}h deadline (${policySpec.version}: ${policySpec.spec}).`,
        triggerCount: 1,
        notifiedOwner: 'Taluka Supervisor (Notification Dispatched)',
      };
      return {
        ...prev,
        activePolicyVersion: policySpec.version,
        supervisorHours,
        seniorHours,
        currentRole: 'Supervisor',
        currentStageIndex: 1,
        statusLabel: 'DISPUTED_REOPENED (Supervisor Timer Active)',
        timeline: [...prev.timeline, evt],
      };
    });
  };

  const handleMissSupervisorDeadline = () => {
    setState((prev) => {
      if (prev.currentStageIndex !== 1) return prev; // Trigger once in sequence!
      const nextClock = addHoursIso(prev.simulatedClockIso, supervisorHours + 1);
      const seniorDeadline = addHoursIso(nextClock, seniorHours);
      const evt: EscalationTimelineEvent = {
        id: `EVT-2-${prev.grievanceId}`,
        step: 2,
        simulatedClock: nextClock,
        title: `Supervisor Deadline Missed (+${supervisorHours + 1}h Clock)`,
        fromRole: 'Supervisor',
        toRole: 'Senior Officer',
        newDeadline: seniorDeadline,
        reason: `Supervisor SLA breached without resolution. Trigger counted once. Previous deadline preserved; Senior Officer timer set to +${seniorHours}h.`,
        triggerCount: 1,
        notifiedOwner: 'Senior District Officer (Urgent Escalation Sent)',
      };
      return {
        ...prev,
        simulatedClockIso: nextClock,
        currentRole: 'Senior Officer',
        currentStageIndex: 2,
        statusLabel: 'ESCALATED (Senior Timer Active)',
        timeline: [...prev.timeline, evt],
      };
    });
  };

  const handleMissSeniorDeadline = () => {
    setState((prev) => {
      if (prev.currentStageIndex !== 2) return prev; // Trigger once!
      const nextClock = addHoursIso(prev.simulatedClockIso, seniorHours + 1);
      const evt: EscalationTimelineEvent = {
        id: `EVT-3-${prev.grievanceId}`,
        step: 3,
        simulatedClock: nextClock,
        title: `Senior Deadline Missed (+${seniorHours + 1}h Clock)`,
        fromRole: 'Senior Officer',
        toRole: 'Human Intervention Required',
        newDeadline: null,
        reason: `Top escalation tier breached. All previous deadlines and original evidence preserved. Case locked for mandatory Human Intervention.`,
        triggerCount: 1,
        notifiedOwner: 'District Collector / Human Intervention Desk',
      };
      return {
        ...prev,
        simulatedClockIso: nextClock,
        currentRole: 'Human Intervention Required',
        currentStageIndex: 3,
        statusLabel: 'MANDATORY HUMAN INTERVENTION',
        needsHumanIntervention: true,
        timeline: [...prev.timeline, evt],
      };
    });
  };

  const handleResetClock = () => {
    setState(
      buildInitialState(
        grievanceId,
        originalCreatedAt,
        policySpec.version,
        supervisorHours,
        seniorHours,
        evidenceSummary
      )
    );
  };

  return (
    <section
      aria-label="Simulated Clock and Escalation Demo"
      className={`animate-fade-lift rounded-2xl border border-[#1E2229]/12 dark:border-white/[0.12] bg-[#FFFDF5] dark:bg-[#000000] widget-shadow overflow-hidden ${
        compact ? 'text-xs' : ''
      }`}
    >
      {/* Header */}
      <div
        className={`${
          compact ? 'p-4' : 'p-5 sm:p-6'
        } border-b border-[#1E2229]/10 dark:border-white/[0.08] bg-[#FAF4E0]/75 dark:bg-[#09090B] flex flex-col lg:flex-row lg:items-center justify-between gap-3`}
      >
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2 text-[10px] font-mono">
            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-[#5B3E8C]/12 text-[#3F2968] dark:bg-[#FF9933]/15 dark:text-[#FFB700] font-semibold border border-[#5B3E8C]/20 dark:border-[#FF9933]/25">
              <Clock className="w-3 h-3" strokeWidth={2} />
              EXTENSION 07
            </span>
            <span className="text-[#1E2229]/60 dark:text-[#9CA3AF] tabular-nums">
              Policy {policySpec.version} · escalation_hours: {supervisorHours}|{seniorHours}h
            </span>
          </div>
          <h3 className={`font-display font-bold text-[#121417] dark:text-[#F9FAFB] ${compact ? 'text-base' : 'text-xl'}`}>
            Simulated Clock &amp; Escalation Demo — <span className="font-mono">{grievanceId}</span>
          </h3>
          <p className="text-xs text-[#1E2229]/75 dark:text-[#D1D5DB]">
            Reopens and escalates the <strong>same</strong> grievance ID across tiers while keeping
            original case age, evidence, and every previous deadline intact.
          </p>
        </div>

        <button
          type="button"
          onClick={handleResetClock}
          className="dark-btn-glow inline-flex items-center gap-1.5 min-h-[34px] px-3 rounded-lg border border-[#1E2229]/15 dark:border-white/[0.14] bg-white dark:bg-[#000000] text-xs font-medium text-[#1E2229]/75 dark:text-[#D1D5DB] hover:bg-[#FAF4E0] dark:hover:bg-[#18181B] self-start lg:self-center shrink-0"
        >
          <RotateCcw className="w-3.5 h-3.5" strokeWidth={1.75} />
          <span>Reset Demo Clock</span>
        </button>
      </div>

      <div className={`${compact ? 'p-4 space-y-4' : 'p-5 sm:p-6 space-y-5'}`}>
        {/* Live Telemetry Bar */}
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-2.5 text-xs">
          <div className="p-2.5 rounded-xl bg-white dark:bg-[#111111] border border-[#1E2229]/10 dark:border-white/[0.11]">
            <div className="text-[10px] font-mono opacity-55">Case Age (Never Reset)</div>
            <div className="font-mono font-bold tabular-nums text-[#121417] dark:text-[#F9FAFB]">
              {originalAgeHours}h total
            </div>
          </div>

          <div className="p-2.5 rounded-xl bg-white dark:bg-[#111111] border border-[#1E2229]/10 dark:border-white/[0.11]">
            <div className="text-[10px] font-mono opacity-55">Simulated Clock</div>
            <div className="font-mono font-semibold tabular-nums text-[#1E406B] dark:text-[#FFB700] truncate">
              {fmtShort(state.simulatedClockIso)}
            </div>
          </div>

          <div className="p-2.5 rounded-xl bg-white dark:bg-[#111111] border border-[#1E2229]/10 dark:border-white/[0.11]">
            <div className="text-[10px] font-mono opacity-55">Current Owner</div>
            <div className="font-semibold flex items-center gap-1 min-w-0 text-[#121417] dark:text-[#D1D5DB]">
              <UserCheck className="w-3.5 h-3.5 shrink-0 text-[#9A5D00] dark:text-[#FF9933]" strokeWidth={2} />
              <span className="truncate">{state.currentRole}</span>
            </div>
          </div>

          <div className="p-2.5 rounded-xl bg-white dark:bg-[#111111] border border-[#1E2229]/10 dark:border-white/[0.11]">
            <div className="text-[10px] font-mono opacity-55">Evidence Lock</div>
            <div className="font-semibold flex items-center gap-1 tabular-nums text-[#16794C] dark:text-[#34D399]">
              <Lock className="w-3 h-3 shrink-0" strokeWidth={2} />
              <span>Intact ({state.timeline.length} log)</span>
            </div>
          </div>
        </div>

        {/* Sequential 3-Button Controls */}
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={state.currentStageIndex >= 1}
            onClick={handleCitizenDisputeReopen}
            className="dark-btn-glow inline-flex items-center gap-1.5 min-h-[38px] px-3.5 rounded-xl bg-[#16794C] hover:bg-[#13653F] text-white dark:bg-[#10B981] dark:hover:bg-[#059669] dark:text-[#000000] text-xs font-semibold disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
          >
            <span>1) Citizen Dispute (Reopen)</span>
          </button>

          <button
            type="button"
            disabled={state.currentStageIndex !== 1}
            onClick={handleMissSupervisorDeadline}
            className="dark-btn-glow inline-flex items-center gap-1.5 min-h-[38px] px-3.5 rounded-xl bg-[#C26D1F] hover:bg-[#A65A16] text-white dark:bg-[#FF9933] dark:hover:bg-[#FF8C00] dark:text-[#000000] text-xs font-semibold disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
          >
            <span>2) Miss Supervisor Deadline (+Clock)</span>
          </button>

          <button
            type="button"
            disabled={state.currentStageIndex !== 2}
            onClick={handleMissSeniorDeadline}
            className="dark-btn-glow inline-flex items-center gap-1.5 min-h-[38px] px-3.5 rounded-xl bg-[#A63A24] hover:bg-[#8E2F1C] text-white dark:bg-[#EF4444] dark:hover:bg-[#DC2626] dark:text-white text-xs font-semibold disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
          >
            <span>3) Miss Senior Deadline (+Clock)</span>
          </button>
        </div>

        {/* Mandatory Human Intervention Banner */}
        {state.needsHumanIntervention && (
          <div
            role="alert"
            className="animate-fade-lift p-3.5 rounded-xl bg-[#FEF2F2] dark:bg-[#230E12]/90 border border-[#A63A24]/35 dark:border-[#EF4444]/35 text-xs text-[#7A2717] dark:text-[#FCA5A5] flex items-start gap-2.5 font-medium"
          >
            <ShieldAlert className="w-4 h-4 shrink-0 mt-0.5 dark:text-[#EF4444]" strokeWidth={2} />
            <div className="space-y-0.5">
              <div className="flex items-center gap-2 font-bold">
                <span
                  aria-hidden="true"
                  className="w-1.5 h-1.5 rounded-full bg-[#EF4444] animate-pulse shrink-0 opacity-0 dark:opacity-100"
                />
                <span>MANDATORY HUMAN INTERVENTION FLAGGED</span>
              </div>
              <p className="dark:text-[#D1D5DB] font-normal">
                Grievance <span className="font-mono font-semibold">{state.grievanceId}</span> reached
                the top escalation tier after missing both Supervisor and Senior deadlines. Overall
                age (<span className="font-mono tabular-nums">{originalAgeHours}h</span>) and all
                prior deadlines remain preserved.
              </p>
            </div>
          </div>
        )}

        {/* Complete Chronological Timeline */}
        <div className="space-y-2">
          <div className="flex items-center gap-1.5 text-[11px] font-mono text-[#1E2229]/65 dark:text-[#9CA3AF]">
            <History className="w-3.5 h-3.5" strokeWidth={1.75} />
            <span>
              Chronological Escalation Timeline · Same ID: {state.grievanceId} (All Prior Deadlines
              Preserved)
            </span>
          </div>

          <div className="rounded-xl border border-[#1E2229]/12 dark:border-white/[0.11] bg-white dark:bg-[#111111] divide-y divide-[#1E2229]/8 dark:divide-white/[0.08] overflow-hidden">
            {state.timeline.map((evt) => (
              <div key={evt.id} className="p-3.5 text-xs space-y-1">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-1.5 font-semibold text-[#121417] dark:text-[#F9FAFB]">
                    <span className="font-mono tabular-nums text-[10px] px-1.5 py-0.5 rounded bg-[#FAF4E0] dark:bg-[#000000] dark:text-[#FFB700]">
                      STEP {evt.step}
                    </span>
                    <span>{evt.title}</span>
                  </div>
                  <span className="font-mono tabular-nums text-[10px] text-[#1E2229]/55 dark:text-[#9CA3AF]">
                    Clock: {fmtShort(evt.simulatedClock)}
                  </span>
                </div>

                <div className="flex flex-wrap items-center gap-1.5 text-[11px] font-mono text-[#9A5D00] dark:text-[#D1D5DB]">
                  <span>{evt.fromRole}</span>
                  <ArrowRight className="w-3 h-3 opacity-60" strokeWidth={2} />
                  <span className="font-semibold text-[#121417] dark:text-[#F9FAFB]">{evt.toRole}</span>
                  <span className="text-[#1E2229]/50 dark:text-[#9CA3AF]">
                    · Trigger Count: {evt.triggerCount} (once)
                  </span>
                  {evt.newDeadline && (
                    <span className="text-[#9A5D00] dark:text-[#FFB700]">
                      · Deadline: {fmtShort(evt.newDeadline)}
                    </span>
                  )}
                </div>

                <p className="text-[11px] text-[#1E2229]/75 dark:text-[#9CA3AF] leading-relaxed">
                  {evt.reason}{' '}
                  <span className="font-medium text-[#16794C] dark:text-[#34D399]">
                    [{evt.notifiedOwner}]
                  </span>
                </p>
              </div>
            ))}
          </div>
        </div>

        {!compact && state.currentStageIndex < 3 && (
          <div className="flex items-center gap-1.5 text-[11px] text-[#1E2229]/60 dark:text-[#9CA3AF]">
            <AlertTriangle className="w-3.5 h-3.5 shrink-0 text-[#9A5D00] dark:text-[#FF9933]" strokeWidth={1.75} />
            <span>
              Click steps 1 → 2 → 3 in sequence to watch deadlines append without resetting the
              original case age.
            </span>
          </div>
        )}
      </div>
    </section>
  );
};
