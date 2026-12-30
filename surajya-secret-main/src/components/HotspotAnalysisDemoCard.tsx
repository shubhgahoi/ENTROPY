import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  Calendar,
  CheckCircle2,
  ClipboardPlus,
  Flame,
  Layers,
  MapPin,
  Play,
  Sparkles,
} from 'lucide-react';
import { type GrievanceTicket } from '../types.ts';

interface HotspotReportRef {
  caseId: string;
  date: string;
  location: string;
  summary: string;
  status: string;
}

interface PreventiveProposal {
  id: string;
  locality: string;
  category: string;
  citedCaseIds: string[];
  createdAt: string;
  status: 'PENDING_OFFICER_REVIEW';
  note: string;
}

const PROPOSALS_STORAGE_KEY = 'surajya_ext06_proposals_v1';

const SAME_INCIDENT_CLUSTER: {
  label: string;
  windowLabel: string;
  locality: string;
  category: string;
  reports: HotspotReportRef[];
  verdict: string;
  action: string;
} = {
  label: 'Same-Incident Cluster (Deduplicated)',
  windowLabel: '48-hour burst window (14h span)',
  locality: 'Vazirabad Ward 14, Nanded',
  category: 'C003 — Water Pipeline Leak',
  reports: [
    {
      caseId: 'SRJ-2026-401',
      date: '2026-12-28 08:10',
      location: 'Vazirabad Ward 14 — Near Lane 3 Handpump',
      summary: 'Water pooling across road from cracked main joint.',
      status: 'Linked (Primary)',
    },
    {
      caseId: 'SRJ-2026-402',
      date: '2026-12-28 11:45',
      location: 'Vazirabad Ward 14 — Opposite Lane 3 Dairy',
      summary: 'Low tap pressure & water flowing outside dairy.',
      status: 'Deduplicated -> SRJ-2026-401',
    },
    {
      caseId: 'SRJ-2026-403',
      date: '2026-12-28 22:05',
      location: 'Vazirabad Ward 14 — Junction Box Corner',
      summary: 'Same burst pipe still leaking late evening.',
      status: 'Deduplicated -> SRJ-2026-401',
    },
  ],
  verdict: '1 physical incident reported by 3 citizens within 14 hours.',
  action: 'Deduplicate into 1 active work order — do NOT flag as systemic pipe failure yet.',
};

const RECURRING_HOTSPOT: {
  label: string;
  windowLabel: string;
  locality: string;
  category: string;
  reports: HotspotReportRef[];
  rootCauseHypothesis: string;
  uncertaintyStatement: string;
} = {
  label: 'Recurring Hotspot (Structural Pattern)',
  windowLabel: '6-month span (3 separate repairs)',
  locality: 'Vazirabad Ward 14, Nanded',
  category: 'C003 — Water Pipeline Leak',
  reports: [
    {
      caseId: 'H-2026-118',
      date: '2026-06-14',
      location: 'Vazirabad Ward 14 — Lane 3 Valve',
      summary: 'Pipe collar crack repaired with temporary clamp.',
      status: 'Closed (Temporary Patch)',
    },
    {
      caseId: 'H-2026-309',
      date: '2026-09-22',
      location: 'Vazirabad Ward 14 — Lane 3 East',
      summary: 'Seepage & pressure drop after monsoon surge.',
      status: 'Closed (Spot Seal)',
    },
    {
      caseId: 'SRJ-2026-401',
      date: '2026-12-28',
      location: 'Vazirabad Ward 14 — Lane 3 Handpump',
      summary: 'Main line joint burst again in same 120m segment.',
      status: 'Open (Active Event)',
    },
  ],
  rootCauseHypothesis:
    'Likely fatigued/corroded feeder pipe segment or pressure-surge stress along the 120m Lane 3 corridor rather than isolated accidental damage.',
  uncertaintyStatement:
    'Uncertainty Notice: Temporal clustering indicates correlation, NOT confirmed root cause. Soil subsidence, illegal tapping, or valve calibration defects could also explain repeated leaks — physical pressure test & excavation inspection are required before approving pipe replacement.',
};

interface HotspotAnalysisDemoCardProps {
  tickets: GrievanceTicket[];
}

export const HotspotAnalysisDemoCard: React.FC<HotspotAnalysisDemoCardProps> = ({ tickets }) => {
  const [comparisonActive, setComparisonActive] = useState(true);
  const [proposals, setProposals] = useState<PreventiveProposal[]>(() => {
    if (typeof window === 'undefined') return [];
    try {
      const raw = window.localStorage.getItem(PROPOSALS_STORAGE_KEY);
      return raw ? JSON.parse(raw) : [];
    } catch {
      return [];
    }
  });
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    try {
      window.localStorage.setItem(PROPOSALS_STORAGE_KEY, JSON.stringify(proposals));
    } catch {
      // Ignore quota
    }
  }, [proposals]);

  // Summarize any live locality + category pairs from active tickets
  const liveGroups = useMemo(() => {
    const map = new Map<
      string,
      { taluka: string; category: string; count: number; caseIds: string[]; spanHours: number }
    >();
    const grouped = new Map<string, GrievanceTicket[]>();
    for (const tk of tickets) {
      const key = `${tk.taluka}::${tk.categoryId || String(tk.department)}`;
      const list = grouped.get(key) ?? [];
      list.push(tk);
      grouped.set(key, list);
    }
    for (const [key, list] of grouped.entries()) {
      if (list.length < 2) continue;
      const times = list.map((t) => Date.parse(t.createdAt)).filter(Number.isFinite);
      const spanHours =
        times.length >= 2 ? Math.round((Math.max(...times) - Math.min(...times)) / 3600000) : 0;
      map.set(key, {
        taluka: list[0].taluka,
        category: list[0].categoryId || String(list[0].department),
        count: list.length,
        caseIds: list.slice(0, 4).map((t) => t.id),
        spanHours,
      });
    }
    return Array.from(map.values()).slice(0, 4);
  }, [tickets]);

  const handleRunComparison = () => {
    setComparisonActive(true);
    setNotice(
      'Compared Same-Incident Cluster (3 reports within 14h -> 1 event) vs Recurring Hotspot (3 separate repairs across Jun, Sep, Dec -> root-cause review suggested).'
    );
  };

  const handleProposeInspection = () => {
    const alreadyExists = proposals.some(
      (p) => p.locality === RECURRING_HOTSPOT.locality && p.category === RECURRING_HOTSPOT.category
    );
    if (alreadyExists) {
      setNotice(
        'Preventive inspection proposal for Vazirabad Ward 14 is already queued for Officer Review.'
      );
      return;
    }
    const proposal: PreventiveProposal = {
      id: `INSP-${Date.now().toString(36).toUpperCase().slice(-5)}`,
      locality: RECURRING_HOTSPOT.locality,
      category: RECURRING_HOTSPOT.category,
      citedCaseIds: RECURRING_HOTSPOT.reports.map((r) => r.caseId),
      createdAt: new Date().toISOString(),
      status: 'PENDING_OFFICER_REVIEW',
      note: 'Recommended: ultrasonic leak scan + pressure valve audit along 120m Lane 3 feeder segment before deciding on replacement.',
    };
    setProposals((prev) => [proposal, ...prev]);
    setNotice(
      `Preventive inspection ${proposal.id} submitted for Officer Review (human approval required before budget/excavation).`
    );
  };

  return (
    <section
      aria-label="Recurring Hotspots and Root Cause Analysis"
      className="animate-fade-lift rounded-2xl border border-[#1E2229]/12 dark:border-white/[0.11] bg-[#FFFDF5] dark:bg-[#09090B] widget-shadow overflow-hidden"
    >
      {/* Header */}
      <div className="p-5 sm:p-6 border-b border-[#1E2229]/10 dark:border-white/[0.08] bg-[#FAF4E0]/75 dark:bg-[#111111] flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="space-y-1.5">
          <div className="flex flex-wrap items-center gap-2 text-[11px] font-mono">
            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-[#9A5D00]/12 text-[#784900] dark:bg-[#FF9933]/15 dark:text-[#FFB700] font-semibold border border-[#9A5D00]/20 dark:border-[#FF9933]/25">
              <Flame className="w-3 h-3" strokeWidth={2} />
              EXTENSION 06
            </span>
            <span className="text-[#1E2229]/60 dark:text-[#9CA3AF]">
              Recurring Hotspots &amp; Root Cause Analysis
            </span>
          </div>
          <h2 className="font-display text-xl font-bold text-[#121417] dark:text-[#F9FAFB]">
            Same-Incident Deduplication vs Structural Hotspot Detection
          </h2>
          <p className="text-xs text-[#1E2229]/75 dark:text-[#D1D5DB] max-w-2xl">
            Analyzes grievances by locality and category over time so short-window bursts merge into
            one event while repeated repairs months apart prompt cautious, evidence-cited root-cause
            inspection.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={handleRunComparison}
            className="dark-btn-glow inline-flex items-center gap-1.5 min-h-[40px] px-4 rounded-xl bg-[#121417] hover:bg-[#1E2229] text-[#FCF6DF] dark:bg-[#FF9933] dark:hover:bg-[#FF8C00] dark:text-[#000000] text-xs font-semibold transition-colors shadow-sm"
          >
            <Play className="w-3.5 h-3.5 fill-current" strokeWidth={2} />
            <span>Compare Same Leak vs Recurring Leaks</span>
          </button>

          <button
            type="button"
            onClick={handleProposeInspection}
            className="dark-btn-glow inline-flex items-center gap-1.5 min-h-[40px] px-3.5 rounded-xl border border-[#1E2229]/15 dark:border-white/[0.14] bg-white dark:bg-[#111111] text-[#121417] dark:text-[#F9FAFB] text-xs font-semibold hover:bg-[#FAF4E0] dark:hover:bg-[#18181B]"
          >
            <ClipboardPlus className="w-3.5 h-3.5 text-[#9A5D00] dark:text-[#FF9933]" strokeWidth={2} />
            <span>Propose Preventive Inspection</span>
          </button>
        </div>
      </div>

      <div className="p-5 sm:p-6 space-y-5">
        {notice && (
          <div className="animate-fade-lift p-3 rounded-xl bg-[#ECFDF5] dark:bg-[#0B1E17]/90 border border-[#16794C]/30 dark:border-[#10B981]/35 text-xs text-[#115836] dark:text-[#34D399] flex items-start gap-2">
            <Sparkles className="w-4 h-4 shrink-0 mt-0.5 dark:text-[#34D399]" strokeWidth={2} />
            <span>{notice}</span>
          </div>
        )}

        {/* Side-by-Side Comparison */}
        {comparisonActive && (
          <div className="grid grid-cols-1 xl:grid-cols-2 gap-5">
            {/* Same-Incident Cluster */}
            <div className="rounded-xl border border-[#1E2229]/12 dark:border-white/[0.11] bg-white dark:bg-[#111111] p-4 space-y-3.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Layers className="w-4 h-4 text-[#16794C] dark:text-[#34D399]" strokeWidth={2} />
                  <h3 className="text-sm font-bold text-[#121417] dark:text-[#F9FAFB]">
                    {SAME_INCIDENT_CLUSTER.label}
                  </h3>
                </div>
                <span className="px-2 py-0.5 rounded-full text-[10px] font-semibold bg-[#ECFDF5] text-[#16794C] border border-[#16794C]/25 dark:bg-[#10B981]/15 dark:text-[#34D399] dark:border-[#10B981]/30">
                  ≤ 48 Hours → 1 Event
                </span>
              </div>

              <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] font-mono text-[#1E2229]/65 dark:text-[#9CA3AF]">
                <span className="inline-flex items-center gap-1">
                  <MapPin className="w-3 h-3" strokeWidth={1.75} />
                  {SAME_INCIDENT_CLUSTER.locality}
                </span>
                <span className="inline-flex items-center gap-1">
                  <Calendar className="w-3 h-3" strokeWidth={1.75} />
                  {SAME_INCIDENT_CLUSTER.windowLabel}
                </span>
              </div>

              <div className="divide-y divide-[#1E2229]/8 dark:divide-white/[0.08] rounded-lg border border-[#1E2229]/10 dark:border-white/[0.11] bg-[#FCF6DF]/40 dark:bg-[#000000] px-3">
                {SAME_INCIDENT_CLUSTER.reports.map((r) => (
                  <div key={r.caseId} className="py-2.5 text-xs space-y-0.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-mono font-bold text-[#121417] dark:text-[#F9FAFB]">
                        {r.caseId} · {r.date}
                      </span>
                      <span className="font-mono text-[10px] text-[#16794C] dark:text-[#34D399]">
                        {r.status}
                      </span>
                    </div>
                    <div className="text-[11px] text-[#1E2229]/70 dark:text-[#9CA3AF]">
                      {r.location} — {r.summary}
                    </div>
                  </div>
                ))}
              </div>

              <div className="p-3 rounded-lg bg-[#ECFDF5] dark:bg-[#000000] border border-[#16794C]/25 dark:border-[#10B981]/30 text-xs text-[#115836] dark:text-[#D1D5DB] space-y-0.5">
                <div className="font-semibold dark:text-[#34D399]">{SAME_INCIDENT_CLUSTER.verdict}</div>
                <p className="opacity-90">{SAME_INCIDENT_CLUSTER.action}</p>
              </div>
            </div>

            {/* Recurring Hotspot */}
            <div className="rounded-xl border border-[#1E2229]/12 dark:border-white/[0.11] bg-white dark:bg-[#111111] p-4 space-y-3.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Flame className="w-4 h-4 text-[#A63A24] dark:text-[#EF4444]" strokeWidth={2} />
                  <h3 className="text-sm font-bold text-[#121417] dark:text-[#F9FAFB]">
                    {RECURRING_HOTSPOT.label}
                  </h3>
                </div>
                <span className="px-2 py-0.5 rounded-full text-[10px] font-semibold bg-[#FEF2F2] text-[#A63A24] border border-[#A63A24]/25 dark:bg-[#EF4444]/15 dark:text-[#FCA5A5] dark:border-[#EF4444]/30">
                  Months Apart → Root Cause
                </span>
              </div>

              <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] font-mono text-[#1E2229]/65 dark:text-[#9CA3AF]">
                <span className="inline-flex items-center gap-1">
                  <MapPin className="w-3 h-3" strokeWidth={1.75} />
                  {RECURRING_HOTSPOT.locality}
                </span>
                <span className="inline-flex items-center gap-1">
                  <Calendar className="w-3 h-3" strokeWidth={1.75} />
                  {RECURRING_HOTSPOT.windowLabel}
                </span>
              </div>

              <div className="divide-y divide-[#1E2229]/8 dark:divide-white/[0.08] rounded-lg border border-[#1E2229]/10 dark:border-white/[0.11] bg-[#FCF6DF]/40 dark:bg-[#000000] px-3">
                {RECURRING_HOTSPOT.reports.map((r) => (
                  <div key={r.caseId} className="py-2.5 text-xs space-y-0.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-mono font-bold text-[#121417] dark:text-[#F9FAFB]">
                        {r.caseId} · {r.date}
                      </span>
                      <span className="font-mono text-[10px] text-[#A63A24] dark:text-[#FCA5A5]">
                        {r.status}
                      </span>
                    </div>
                    <div className="text-[11px] text-[#1E2229]/70 dark:text-[#9CA3AF]">
                      {r.location} — {r.summary}
                    </div>
                  </div>
                ))}
              </div>

              <div className="p-3 rounded-lg bg-[#FEF2F2] dark:bg-[#230E12]/90 border border-[#A63A24]/25 dark:border-[#EF4444]/35 text-xs text-[#7A2717] dark:text-[#FCA5A5] space-y-1">
                <div className="font-semibold">Suspected Root Cause:</div>
                <p className="leading-relaxed dark:text-[#D1D5DB]">{RECURRING_HOTSPOT.rootCauseHypothesis}</p>
              </div>

              <div className="p-2.5 rounded-lg bg-[#FFF8EB] dark:bg-[#000000] border border-[#9A5D00]/25 dark:border-[#FF9933]/30 text-[11px] text-[#784900] dark:text-[#FFB700] flex items-start gap-2">
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 dark:text-[#FF9933]" strokeWidth={2} />
                <span>{RECURRING_HOTSPOT.uncertaintyStatement}</span>
              </div>
            </div>
          </div>
        )}

        {/* Live Ticket Pattern Watchlist (when multiple active tickets share locality + category) */}
        {liveGroups.length > 0 && (
          <div className="rounded-xl border border-[#1E2229]/12 dark:border-white/[0.11] bg-white dark:bg-[#111111] p-4 space-y-2">
            <h3 className="text-xs font-semibold text-[#121417] dark:text-[#F9FAFB]">
              Live Workspace Locality + Category Signals
            </h3>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5 text-xs">
              {liveGroups.map((g, i) => (
                <div
                  key={i}
                  className="p-2.5 rounded-lg border border-[#1E2229]/10 dark:border-white/[0.11] dark:bg-[#000000] flex items-center justify-between gap-2"
                >
                  <div className="min-w-0">
                    <div className="font-semibold break-words dark:text-[#F9FAFB]">
                      {g.taluka} · {g.category}
                    </div>
                    <div className="font-mono tabular-nums text-[10px] opacity-65 break-words dark:text-[#9CA3AF]">
                      Cases: {g.caseIds.join(', ')} ({g.count} reports · {g.spanHours}h span)
                    </div>
                  </div>
                  <span
                    className={`px-2 py-0.5 rounded-full text-[10px] font-semibold shrink-0 ${
                      g.spanHours <= 48
                        ? 'bg-[#ECFDF5] text-[#16794C] dark:bg-[#10B981]/15 dark:text-[#34D399]'
                        : 'bg-[#FEF2F2] text-[#A63A24] dark:bg-[#EF4444]/15 dark:text-[#FCA5A5]'
                    }`}
                  >
                    {g.spanHours <= 48 ? 'Same-Incident' : 'Recurring'}
                  </span>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Saved Preventive Inspection Proposals */}
        {proposals.length > 0 && (
          <div className="animate-fade-lift rounded-xl border border-[#1E2229]/12 dark:border-[#FF9933]/30 bg-[#FAF4E0] dark:bg-[#111111] p-4 space-y-2">
            <div className="text-xs font-semibold text-[#121417] dark:text-[#FFB700] flex items-center gap-1.5">
              <CheckCircle2 className="w-4 h-4 text-[#9A5D00] dark:text-[#FF9933]" strokeWidth={2} />
              <span>Preventive Inspection Proposals Pending Officer Review ({proposals.length})</span>
            </div>
            {proposals.map((p) => (
              <div
                key={p.id}
                className="p-2.5 rounded-lg bg-white dark:bg-[#000000] border border-[#1E2229]/12 dark:border-white/[0.11] text-xs space-y-0.5"
              >
                <div className="flex flex-wrap items-center justify-between gap-2 font-mono text-[11px]">
                  <span className="font-bold text-[#121417] dark:text-[#F9FAFB]">
                    {p.id} · {p.locality}
                  </span>
                  <span className="px-2 py-0.5 rounded bg-[#FFF8EB] text-[#9A5D00] dark:bg-[#FF9933]/15 dark:text-[#FFB700] text-[10px] font-semibold">
                    {p.status}
                  </span>
                </div>
                <p className="text-[11px] text-[#1E2229]/75 dark:text-[#D1D5DB]">
                  Cited: {p.citedCaseIds.join(', ')} — {p.note}
                </p>
              </div>
            ))}
          </div>
        )}
      </div>
    </section>
  );
};
