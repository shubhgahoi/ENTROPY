import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  GitFork,
  Lock,
  Play,
  RefreshCw,
  Repeat,
  RotateCcw,
  ShieldAlert,
  UserCheck,
} from 'lucide-react';
import { safeFetchJson } from '../utils/api.ts';

type SubTaskStatus = 'Ready' | 'In Progress' | 'BLOCKED' | 'Complete' | 'LOOP_HALTED';

interface TransferEvent {
  id: string;
  timestamp: string;
  fromDept: string;
  toDept: string;
  progressChanged: boolean;
  note: string;
  verdict: 'TRANSFERRED' | 'LOOP_DETECTED_HALTED';
}

interface LinkedSubTask {
  id: string;
  title: string;
  owner: string;
  originalOwner: string;
  deadline: string;
  status: SubTaskStatus;
  blockedBy: string[];
  parallelGroup?: string;
  progressNotes: number;
  visitedDepartments: string[];
  transferHistory: TransferEvent[];
  seniorOfficerAssigned: string | null;
  loopReason: string | null;
}

interface DemoScenarioState {
  parentGrievanceId: string;
  parentTitle: string;
  taluka: string;
  tasks: LinkedSubTask[];
}

const STORAGE_KEY = 'surajya_ext03_workflow_demo_v1';
const SENIOR_OFFICER_NAME = 'Senior Officer — District Nodal Cell (Municipal Commissioner Office)';
const DEPT_OPTIONS = [
  'Water Supply & Sanitation',
  'Electricity & Streetlights',
  'Roads / PWD',
  'Health & Hygiene',
  'Drainage & Stormwater',
];

function createInitialScenario(): DemoScenarioState {
  return {
    parentGrievanceId: 'SRJ-2026-884',
    parentTitle: 'Burst Main Pipe + Road Cave-in + Streetlight Outage (Vazirabad)',
    taluka: 'Nanded',
    tasks: [
      {
        id: 'T1',
        title: 'Repair burst drinking-water main pipe',
        owner: 'Water Supply & Sanitation',
        originalOwner: 'Water Supply & Sanitation',
        deadline: '2026-12-30',
        status: 'In Progress',
        blockedBy: [],
        parallelGroup: 'Wave 1 (Active)',
        progressNotes: 1,
        visitedDepartments: ['Water Supply & Sanitation'],
        transferHistory: [],
        seniorOfficerAssigned: null,
        loopReason: null,
      },
      {
        id: 'T2',
        title: 'Inspect leaning streetlight & isolate live wire',
        owner: 'Electricity & Streetlights',
        originalOwner: 'Electricity & Streetlights',
        deadline: '2026-12-30',
        status: 'Ready',
        blockedBy: [],
        parallelGroup: 'Wave 1 (Parallel)',
        progressNotes: 0,
        visitedDepartments: ['Electricity & Streetlights'],
        transferHistory: [],
        seniorOfficerAssigned: null,
        loopReason: null,
      },
      {
        id: 'T3',
        title: 'Resurface excavated road section after pipe fix',
        owner: 'Roads / PWD',
        originalOwner: 'Roads / PWD',
        deadline: '2027-01-01',
        status: 'BLOCKED',
        blockedBy: ['T1'],
        parallelGroup: 'Wave 2 (Dependent)',
        progressNotes: 0,
        visitedDepartments: ['Roads / PWD'],
        transferHistory: [],
        seniorOfficerAssigned: null,
        loopReason: null,
      },
    ],
  };
}

function recomputeDependencies(tasks: LinkedSubTask[]): LinkedSubTask[] {
  const byId = new Map(tasks.map((t) => [t.id, t]));
  return tasks.map((task) => {
    if (task.status === 'Complete' || task.status === 'LOOP_HALTED') {
      return task;
    }
    const hasOpenBlocker = task.blockedBy.some((depId) => byId.get(depId)?.status !== 'Complete');
    if (hasOpenBlocker) {
      return { ...task, status: 'BLOCKED' };
    }
    if (task.status === 'BLOCKED') {
      return { ...task, status: 'Ready' };
    }
    return task;
  });
}

function emitWorkflowTrace(
  grievanceId: string,
  title: string,
  status: 'completed' | 'warning' | 'dispatched',
  details: Record<string, unknown>
) {
  void safeFetchJson('/api/security/workflow-trace', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ grievanceId, title, status, details }),
  }).catch(() => {
    // Client-only fallback — trace drawer still reflects local state smoothly
  });
}

export const WorkflowLoopDemoCard: React.FC = () => {
  const [scenario, setScenario] = useState<DemoScenarioState>(() => {
    if (typeof window === 'undefined') return createInitialScenario();
    try {
      const raw = window.localStorage.getItem(STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as DemoScenarioState;
        if (parsed && Array.isArray(parsed.tasks) && parsed.tasks.length > 0) {
          return parsed;
        }
      }
    } catch {
      // Ignore invalid cache
    }
    return createInitialScenario();
  });

  const [selectedTaskId, setSelectedTaskId] = useState<string>('T1');
  const [targetDept, setTargetDept] = useState<string>('Roads / PWD');
  const [bannerMessage, setBannerMessage] = useState<{
    tone: 'info' | 'warning' | 'success';
    text: string;
  } | null>(null);

  useEffect(() => {
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(scenario));
    } catch {
      // Ignore storage quota errors
    }
  }, [scenario]);

  const completedCount = useMemo(
    () => scenario.tasks.filter((t) => t.status === 'Complete').length,
    [scenario.tasks]
  );
  const allComplete = completedCount === scenario.tasks.length && scenario.tasks.length > 0;
  const haltedTasks = useMemo(
    () => scenario.tasks.filter((t) => t.status === 'LOOP_HALTED'),
    [scenario.tasks]
  );

  const selectedTask =
    scenario.tasks.find((t) => t.id === selectedTaskId) ?? scenario.tasks[0] ?? null;

  const handleLoadDemoScenario = () => {
    const fresh = createInitialScenario();
    setScenario(fresh);
    setSelectedTaskId('T1');
    setTargetDept('Roads / PWD');
    setBannerMessage({
      tone: 'info',
      text: 'Loaded "Burst Pipe + Road + Streetlight": T1 (Water) is In Progress, T2 (Electricity) is Ready in parallel, and T3 (Roads/PWD) is BLOCKED until T1 completes.',
    });
    emitWorkflowTrace(
      fresh.parentGrievanceId,
      'EXT-03 Demo Loaded: Burst Pipe + Road + Streetlight',
      'completed',
      { tasks: fresh.tasks.map((t) => ({ id: t.id, owner: t.owner, status: t.status, blockedBy: t.blockedBy })) }
    );
  };

  const handleToggleComplete = (taskId: string) => {
    setScenario((prev) => {
      const target = prev.tasks.find((t) => t.id === taskId);
      if (!target) return prev;
      const byId = new Map(prev.tasks.map((t) => [t.id, t]));
      const blocked = target.blockedBy.some((dep) => byId.get(dep)?.status !== 'Complete');
      if (blocked && target.status !== 'Complete') {
        setBannerMessage({
          tone: 'warning',
          text: `${taskId} cannot complete while blocker(s) [${target.blockedBy.join(', ')}] remain open.`,
        });
        return prev;
      }

      const nextStatus: SubTaskStatus =
        target.status === 'Complete'
          ? target.seniorOfficerAssigned
            ? 'LOOP_HALTED'
            : 'Ready'
          : 'Complete';

      const updated = prev.tasks.map((t) =>
        t.id === taskId
          ? {
              ...t,
              status: nextStatus,
              progressNotes: nextStatus === 'Complete' ? t.progressNotes + 1 : t.progressNotes,
            }
          : t
      );
      const recomputed = recomputeDependencies(updated);
      const unblockedT3 =
        taskId === 'T1' &&
        nextStatus === 'Complete' &&
        recomputed.find((t) => t.id === 'T3')?.status === 'Ready';

      const doneNow = recomputed.filter((t) => t.status === 'Complete').length;
      setBannerMessage({
        tone: doneNow === recomputed.length ? 'success' : 'info',
        text: unblockedT3
          ? 'T1 (Water Supply) marked Complete → T3 (Roads / PWD) is now automatically UNBLOCKED (Ready). Parent grievance stays OPEN until all 3 sub-tasks complete.'
          : doneNow === recomputed.length
          ? `All ${doneNow}/${recomputed.length} linked sub-tasks are Complete — parent grievance ${prev.parentGrievanceId} is now eligible to close.`
          : `${taskId} updated to ${nextStatus}. Parent grievance ${prev.parentGrievanceId} remains OPEN (${doneNow}/${recomputed.length} complete).`,
      });

      emitWorkflowTrace(
        prev.parentGrievanceId,
        `EXT-03 Task ${taskId} → ${nextStatus}`,
        doneNow === recomputed.length ? 'completed' : 'dispatched',
        { taskId, nextStatus, completedCount: doneNow, totalTasks: recomputed.length }
      );

      return { ...prev, tasks: recomputed };
    });
  };

  const performTransfer = (taskId: string, toDept: string, note: string) => {
    setScenario((prev) => {
      const updated = prev.tasks.map((task) => {
        if (task.id !== taskId) return task;
        if (task.status === 'LOOP_HALTED') {
          setBannerMessage({
            tone: 'warning',
            text: `Transfers are LOCKED for ${taskId} because a hand-off loop was detected. Assigned to ${task.seniorOfficerAssigned}.`,
          });
          return task;
        }
        if (task.status === 'Complete') return task;
        if (toDept === task.owner) return task;

        const now = new Date().toISOString();
        const isLoop = task.visitedDepartments.includes(toDept);
        const event: TransferEvent = {
          id: `TR-${Date.now().toString(36).toUpperCase()}-${Math.random().toString(36).slice(2, 5)}`,
          timestamp: now,
          fromDept: task.owner,
          toDept,
          progressChanged: false,
          note,
          verdict: isLoop ? 'LOOP_DETECTED_HALTED' : 'TRANSFERRED',
        };

        if (isLoop) {
          const cycle = [...task.visitedDepartments, toDept].join(' → ');
          setBannerMessage({
            tone: 'warning',
            text: `HAND-OFF LOOP DETECTED on ${taskId} (${cycle}) without progress! Transfers STOPPED — escalated & assigned to Senior Officer.`,
          });
          emitWorkflowTrace(
            prev.parentGrievanceId,
            `EXT-03 LOOP HALTED on ${taskId} (${task.owner} → ${toDept})`,
            'warning',
            {
              taskId,
              cycle,
              action: 'TRANSFERS_STOPPED',
              assignedTo: SENIOR_OFFICER_NAME,
              transferCount: task.transferHistory.length + 1,
            }
          );
          return {
            ...task,
            status: 'LOOP_HALTED' as SubTaskStatus,
            owner: SENIOR_OFFICER_NAME,
            seniorOfficerAssigned: SENIOR_OFFICER_NAME,
            loopReason: `Unchanged task bounced back to previously visited department "${toDept}" without progress (${cycle}).`,
            transferHistory: [...task.transferHistory, event],
          };
        }

        setBannerMessage({
          tone: 'info',
          text: `${taskId} transferred from ${task.owner} → ${toDept} (no progress recorded).`,
        });
        return {
          ...task,
          owner: toDept,
          visitedDepartments: [...task.visitedDepartments, toDept],
          transferHistory: [...task.transferHistory, event],
        };
      });

      return { ...prev, tasks: recomputeDependencies(updated) };
    });
  };

  const handleSimulateBounceABA = () => {
    const target = selectedTask && selectedTask.status !== 'Complete' ? selectedTask : scenario.tasks[0];
    if (!target) return;
    if (target.status === 'LOOP_HALTED') {
      setBannerMessage({
        tone: 'warning',
        text: `${target.id} is already halted under Senior Officer ownership. Reset demo to replay the A → B → A bounce.`,
      });
      return;
    }

    const deptA = target.owner;
    const deptB = DEPT_OPTIONS.find((d) => d !== deptA) || 'Roads / PWD';
    const t1 = new Date().toISOString();
    const t2 = new Date(Date.now() + 1200).toISOString();
    const cycle = `${deptA} → ${deptB} → ${deptA}`;

    const bounceEvents: TransferEvent[] = [
      {
        id: `TR-${Date.now().toString(36).toUpperCase()}-A`,
        timestamp: t1,
        fromDept: deptA,
        toDept: deptB,
        progressChanged: false,
        note: 'Step 1 (A → B): Jurisdiction dispute — forwarded without field work.',
        verdict: 'TRANSFERRED',
      },
      {
        id: `TR-${Date.now().toString(36).toUpperCase()}-B`,
        timestamp: t2,
        fromDept: deptB,
        toDept: deptA,
        progressChanged: false,
        note: `Step 2 (B → A): Returned unchanged to ${deptA} — loop rule triggered!`,
        verdict: 'LOOP_DETECTED_HALTED',
      },
    ];

    setScenario((prev) => ({
      ...prev,
      tasks: prev.tasks.map((task) => {
        if (task.id !== target.id) return task;
        return {
          ...task,
          status: 'LOOP_HALTED',
          owner: SENIOR_OFFICER_NAME,
          seniorOfficerAssigned: SENIOR_OFFICER_NAME,
          visitedDepartments: Array.from(new Set([...task.visitedDepartments, deptA, deptB])),
          loopReason: `Detected A → B → A bounce (${cycle}) with zero progress. Further transfers STOPPED and responsibility assigned to Senior Officer.`,
          transferHistory: [...task.transferHistory, ...bounceEvents],
        };
      }),
    }));

    setBannerMessage({
      tone: 'warning',
      text: `LOOP DETECTED on ${target.id} (${cycle})! Further transfers STOPPED, Senior Officer alerted & assigned, full history retained.`,
    });

    emitWorkflowTrace(
      scenario.parentGrievanceId,
      `EXT-03 A→B→A Loop Halted on ${target.id} — Senior Officer Assigned`,
      'warning',
      {
        taskId: target.id,
        cycle,
        progressChanged: false,
        furtherTransfersBlocked: true,
        assignedTo: SENIOR_OFFICER_NAME,
      }
    );
  };

  const getTaskBadgeClass = (status: SubTaskStatus) => {
    switch (status) {
      case 'Complete':
        return 'bg-[#D8EFE0] text-[#16794C] dark:bg-[#10B981]/15 dark:text-[#34D399] border-[#16794C]/25 dark:border-[#10B981]/30';
      case 'In Progress':
        return 'bg-[#E2ECF8] text-[#1E406B] dark:bg-[#FF9933]/15 dark:text-[#FFB700] border-[#1E406B]/25 dark:border-[#FF9933]/30';
      case 'Ready':
        return 'bg-[#FAF4E0] text-[#1E2229]/80 dark:bg-white/[0.06] dark:text-[#E5E7EB] border-[#1E2229]/20 dark:border-white/[0.14]';
      case 'BLOCKED':
        return 'bg-[#FEF3C7] text-[#9A5D00] dark:bg-[#FF9933]/15 dark:text-[#FFB700] border-[#9A5D00]/25 dark:border-[#FF9933]/35';
      case 'LOOP_HALTED':
        return 'bg-[#FADBD0] text-[#A63A24] dark:bg-[#EF4444]/15 dark:text-[#FCA5A5] border-[#A63A24]/30 dark:border-[#EF4444]/35';
    }
  };

  return (
    <section
      aria-label="Department Dependencies and Hand-off Loop Detector"
      className="animate-fade-lift rounded-2xl border border-[#1E2229]/12 dark:border-white/[0.12] bg-[#FFFDF5] dark:bg-[#000000] widget-shadow overflow-hidden"
    >
      {/* Header */}
      <div className="p-5 sm:p-6 border-b border-[#1E2229]/10 dark:border-white/[0.08] bg-[#FAF4E0]/75 dark:bg-[#09090B] flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="space-y-1.5">
          <div className="flex flex-wrap items-center gap-2 text-[11px] font-mono">
            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-[#5B3E8C]/12 text-[#3F2968] dark:bg-[#FF9933]/15 dark:text-[#FFB700] font-semibold border border-[#5B3E8C]/20 dark:border-[#FF9933]/25">
              <GitFork className="w-3 h-3" strokeWidth={2} />
              EXTENSION 03
            </span>
            <span className="text-[#1E2229]/60 dark:text-[#9CA3AF]">
              Department Dependencies &amp; Hand-off Loop Detector
            </span>
          </div>
          <h2 className="font-display text-xl font-bold text-[#121417] dark:text-[#F9FAFB]">
            Linked Sub-Tasks &amp; Anti-Bounce Escalation
          </h2>
          <p className="text-xs text-[#1E2229]/75 dark:text-[#D1D5DB] max-w-2xl">
            Coordinates parallel and dependent department tasks under one grievance ID. Parent
            stays <span className="font-semibold">OPEN</span> until every sub-task completes, and
            repeated <span className="font-mono">A → B → A</span> transfers without progress halt
            automatically and assign a Senior Officer.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={handleLoadDemoScenario}
            className="dark-btn-glow inline-flex items-center gap-1.5 min-h-[40px] px-3.5 rounded-xl bg-[#121417] hover:bg-[#1E2229] text-[#FCF6DF] dark:bg-[#FF9933] dark:hover:bg-[#FF8C00] dark:text-[#000000] text-xs font-semibold transition-colors shadow-sm"
          >
            <Play className="w-3.5 h-3.5 fill-current" strokeWidth={2} />
            <span>Burst Pipe + Road + Streetlight</span>
          </button>

          <button
            type="button"
            onClick={handleSimulateBounceABA}
            className="dark-btn-glow inline-flex items-center gap-1.5 min-h-[40px] px-3.5 rounded-xl border border-[#A63A24]/30 dark:border-[#EF4444]/35 bg-[#FEF2F2] hover:bg-[#FADBD0] text-[#A63A24] dark:bg-[#111111] dark:hover:bg-[#1C1214] dark:text-[#FCA5A5] text-xs font-semibold transition-colors"
          >
            <Repeat className="w-3.5 h-3.5 dark:text-[#EF4444]" strokeWidth={2} />
            <span>Simulate Transfer (A → B → A)</span>
          </button>
        </div>
      </div>

      <div className="p-5 sm:p-6 space-y-5">
        {/* Parent Grievance Status Bar */}
        <div className="rounded-xl border border-[#1E2229]/12 dark:border-white/[0.11] bg-white dark:bg-[#111111] p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="space-y-1 min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-mono text-xs font-bold text-[#121417] dark:text-[#F9FAFB]">
                {scenario.parentGrievanceId}
              </span>
              <span
                className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-semibold border ${
                  allComplete
                    ? 'bg-[#D8EFE0] text-[#16794C] border-[#16794C]/30 dark:bg-[#10B981]/15 dark:text-[#34D399] dark:border-[#10B981]/30'
                    : 'bg-[#FEF3C7] text-[#9A5D00] border-[#9A5D00]/30 dark:bg-[#FF9933]/15 dark:text-[#FFB700] dark:border-[#FF9933]/30'
                }`}
              >
                {allComplete ? (
                  <>
                    <CheckCircle2 className="w-3 h-3" strokeWidth={2} />
                    ALL COMPLETE — READY TO CLOSE
                  </>
                ) : (
                  <>
                    <Lock className="w-3 h-3" strokeWidth={2} />
                    PARENT KEPT OPEN (<span className="tabular-nums">{completedCount}/{scenario.tasks.length}</span> Complete)
                  </>
                )}
              </span>
              {haltedTasks.length > 0 && (
                <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full text-[11px] font-semibold bg-[#FADBD0] text-[#A63A24] border border-[#A63A24]/30 dark:bg-[#EF4444]/15 dark:text-[#FCA5A5] dark:border-[#EF4444]/35">
                  <span
                    aria-hidden="true"
                    className="w-1.5 h-1.5 rounded-full bg-[#EF4444] animate-pulse shrink-0 opacity-0 dark:opacity-100"
                  />
                  <ShieldAlert className="w-3 h-3" strokeWidth={2} />
                  {haltedTasks.length} Senior Alert Active
                </span>
              )}
            </div>
            <p className="text-xs text-[#1E2229]/75 dark:text-[#9CA3AF] break-words">
              {scenario.parentTitle} · {scenario.taluka}
            </p>
          </div>

          <button
            type="button"
            onClick={handleLoadDemoScenario}
            className="inline-flex items-center gap-1.5 text-xs text-[#1E2229]/70 dark:text-[#D1D5DB] hover:text-[#121417] dark:hover:text-[#F9FAFB] self-start sm:self-center shrink-0"
          >
            <RotateCcw className="w-3.5 h-3.5" strokeWidth={1.75} />
            <span>Reset</span>
          </button>
        </div>

        {/* Dynamic Alert Banner */}
        {bannerMessage && (
          <div
            role="status"
            className={`animate-fade-lift p-3.5 rounded-xl border text-xs flex items-start gap-2.5 ${
              bannerMessage.tone === 'warning'
                ? 'bg-[#FEF2F2] border-[#A63A24]/30 text-[#7A2717] dark:bg-[#230E12]/90 dark:border-[#EF4444]/35 dark:text-[#FCA5A5]'
                : bannerMessage.tone === 'success'
                ? 'bg-[#ECFDF5] border-[#16794C]/30 text-[#115836] dark:bg-[#0B1E17]/90 dark:border-[#10B981]/35 dark:text-[#34D399]'
                : 'bg-[#FFF8EB] border-[#9A5D00]/25 text-[#784900] dark:bg-[#111111] dark:border-[#FF9933]/30 dark:text-[#FFB700]'
            }`}
          >
            <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" strokeWidth={1.9} />
            <span>{bannerMessage.text}</span>
          </div>
        )}

        {/* Linked Sub-Tasks Grid */}
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
          {scenario.tasks.map((task) => {
            const isSelected = task.id === selectedTask?.id;
            const byId = new Map(scenario.tasks.map((x) => [x.id, x]));
            const blockersOpen = task.blockedBy.filter((b) => byId.get(b)?.status !== 'Complete');

            return (
              <div
                key={task.id}
                onClick={() => setSelectedTaskId(task.id)}
                className={`rounded-xl border p-4 space-y-3 cursor-pointer transition-colors ${
                  isSelected
                    ? 'border-[#C26D1F]/55 dark:border-[#FF9933]/60 bg-[#FAF4E0]/60 dark:bg-[#111111] ring-1 ring-[#C26D1F]/20 dark:ring-[#FF9933]/25'
                    : 'border-[#1E2229]/12 dark:border-white/[0.11] bg-white dark:bg-[#111111] hover:border-[#1E2229]/30 dark:hover:border-white/[0.25]'
                }`}
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <span className="font-mono text-xs font-bold text-[#121417] dark:text-[#F9FAFB]">
                      {task.id}
                    </span>
                    {task.parallelGroup && (
                      <span className="text-[10px] font-mono text-[#1E2229]/55 dark:text-[#9CA3AF]">
                        {task.parallelGroup}
                      </span>
                    )}
                  </div>
                  <span
                    className={`px-2 py-0.5 rounded-full text-[10px] font-semibold border whitespace-nowrap ${getTaskBadgeClass(
                      task.status
                    )}`}
                  >
                    {task.status}
                  </span>
                </div>

                <div className="space-y-1">
                  <h3 className="text-sm font-semibold text-[#121417] dark:text-[#F9FAFB] leading-snug break-words">
                    {task.title}
                  </h3>
                  <div className="text-[11px] text-[#1E2229]/70 dark:text-[#9CA3AF] space-y-0.5">
                    <div className="flex items-center gap-1.5 min-w-0">
                      <UserCheck className="w-3.5 h-3.5 shrink-0 opacity-75" strokeWidth={1.75} />
                      <span className="break-words font-medium dark:text-[#D1D5DB]">{task.owner}</span>
                    </div>
                    <div className="font-mono text-[10px] opacity-75 tabular-nums">
                      Deadline: {task.deadline} · Transfers: {task.transferHistory.length}
                    </div>
                  </div>
                </div>

                {task.blockedBy.length > 0 && (
                  <div className="px-2.5 py-1.5 rounded-lg bg-[#FFF8EB] dark:bg-[#000000] border border-[#9A5D00]/20 dark:border-[#FF9933]/30 text-[11px] font-mono text-[#9A5D00] dark:text-[#FFB700] flex items-center gap-1.5">
                    <Lock className="w-3 h-3 shrink-0" strokeWidth={2} />
                    <span>
                      {blockersOpen.length > 0
                        ? `blockedBy: [${blockersOpen.join(', ')}] (locked)`
                        : `Dependencies cleared [${task.blockedBy.join(', ')}]`}
                    </span>
                  </div>
                )}

                {task.loopReason && (
                  <div className="px-2.5 py-2 rounded-lg bg-[#FEF2F2] dark:bg-[#230E12]/90 border border-[#A63A24]/30 dark:border-[#EF4444]/35 text-[11px] text-[#A63A24] dark:text-[#FCA5A5] leading-relaxed">
                    <strong>Senior Officer Alert:</strong> {task.loopReason}
                  </div>
                )}

                <div className="pt-1 flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    disabled={blockersOpen.length > 0 && task.status !== 'Complete'}
                    onClick={(e) => {
                      e.stopPropagation();
                      handleToggleComplete(task.id);
                    }}
                    className={`dark-btn-glow inline-flex items-center gap-1.5 min-h-[34px] px-3 rounded-lg text-xs font-semibold transition-colors disabled:opacity-40 disabled:cursor-not-allowed ${
                      task.status === 'Complete'
                        ? 'border border-[#1E2229]/15 dark:border-white/[0.14] text-[#1E2229]/80 dark:text-[#D1D5DB] hover:bg-black/5 dark:hover:bg-white/[0.06]'
                        : 'bg-[#16794C] text-white dark:bg-[#10B981] dark:text-[#000000] hover:opacity-90'
                    }`}
                  >
                    <CheckCircle2 className="w-3.5 h-3.5" strokeWidth={2} />
                    <span>{task.status === 'Complete' ? 'Reopen Task' : 'Mark Complete'}</span>
                  </button>
                </div>
              </div>
            );
          })}
        </div>

        {/* Transfer Console & Full Transfer History */}
        {selectedTask && (
          <div className="grid grid-cols-1 xl:grid-cols-12 gap-4 pt-2 border-t border-[#1E2229]/10 dark:border-white/[0.08]">
            <div className="xl:col-span-5 rounded-xl border border-[#1E2229]/12 dark:border-white/[0.11] bg-white dark:bg-[#111111] p-4 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-xs font-semibold text-[#121417] dark:text-[#F9FAFB]">
                  Manual Hand-off Tester ({selectedTask.id})
                </h3>
                <span className="font-mono tabular-nums text-[10px] text-[#1E2229]/55 dark:text-[#9CA3AF]">
                  visited: {selectedTask.visitedDepartments.length}
                </span>
              </div>

              <div className="flex flex-wrap items-center gap-1.5 text-[11px] font-mono text-[#1E2229]/70 dark:text-[#D1D5DB]">
                {selectedTask.visitedDepartments.map((d, i) => (
                  <React.Fragment key={`${d}-${i}`}>
                    <span className="px-2 py-0.5 rounded bg-[#FAF4E0] dark:bg-[#000000] border border-[#1E2229]/12 dark:border-white/[0.12]">
                      {d}
                    </span>
                    {i < selectedTask.visitedDepartments.length - 1 && (
                      <ArrowRight className="w-3 h-3 opacity-50" strokeWidth={2} />
                    )}
                  </React.Fragment>
                ))}
              </div>

              <div className="flex flex-col sm:flex-row gap-2">
                <select
                  aria-label="Target department for transfer"
                  value={targetDept}
                  onChange={(e) => setTargetDept(e.target.value)}
                  disabled={selectedTask.status === 'LOOP_HALTED' || selectedTask.status === 'Complete'}
                  className="flex-1 min-h-[38px] px-2.5 rounded-lg bg-[#FCF6DF]/60 dark:bg-[#000000] border border-[#1E2229]/15 dark:border-white/[0.14] text-xs dark:text-[#F9FAFB] disabled:opacity-50"
                >
                  {DEPT_OPTIONS.map((dept) => (
                    <option key={dept} value={dept}>
                      {dept}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  disabled={
                    selectedTask.status === 'LOOP_HALTED' ||
                    selectedTask.status === 'Complete' ||
                    targetDept === selectedTask.owner
                  }
                  onClick={() =>
                    performTransfer(
                      selectedTask.id,
                      targetDept,
                      `Manual transfer without task progress (${selectedTask.owner} → ${targetDept}).`
                    )
                  }
                  className="dark-btn-glow inline-flex items-center justify-center gap-1.5 min-h-[38px] px-3.5 rounded-lg bg-[#121417] text-[#FCF6DF] dark:bg-[#FF9933] dark:hover:bg-[#FF8C00] dark:text-[#000000] text-xs font-semibold disabled:opacity-40 whitespace-nowrap"
                >
                  <RefreshCw className="w-3.5 h-3.5" strokeWidth={2} />
                  <span>Transfer</span>
                </button>
              </div>
              {selectedTask.seniorOfficerAssigned && (
                <p className="text-[11px] font-medium text-[#A63A24] dark:text-[#FCA5A5]">
                  Transfers locked. Ownership escalated to {selectedTask.seniorOfficerAssigned}.
                </p>
              )}
            </div>

            <div className="xl:col-span-7 rounded-xl border border-[#1E2229]/12 dark:border-white/[0.11] bg-white dark:bg-[#111111] p-4 space-y-2.5">
              <div className="flex items-center justify-between text-xs">
                <span className="font-semibold text-[#121417] dark:text-[#F9FAFB]">
                  Transfer History Audit ({selectedTask.id})
                </span>
                <span className="font-mono tabular-nums text-[10px] text-[#1E2229]/55 dark:text-[#9CA3AF]">
                  {selectedTask.transferHistory.length} event(s) retained
                </span>
              </div>

              {selectedTask.transferHistory.length === 0 ? (
                <p className="text-xs text-[#1E2229]/60 dark:text-[#9CA3AF] py-3">
                  No transfers recorded yet for {selectedTask.id}. Click{' '}
                  <span className="font-semibold">Simulate Transfer (A → B → A)</span> to test loop
                  detection and Senior Officer escalation.
                </p>
              ) : (
                <div className="divide-y divide-[#1E2229]/8 dark:divide-white/[0.08] max-h-40 overflow-y-auto">
                  {selectedTask.transferHistory.map((ev) => (
                    <div key={ev.id} className="py-2 text-xs flex flex-col sm:flex-row sm:items-center justify-between gap-1.5">
                      <div className="space-y-0.5 min-w-0">
                        <div className="flex flex-wrap items-center gap-1.5 font-mono text-[11px]">
                          <span className="font-semibold text-[#121417] dark:text-[#F9FAFB]">
                            {ev.fromDept}
                          </span>
                          <ArrowRight className="w-3 h-3 opacity-60" strokeWidth={2} />
                          <span className="font-semibold text-[#121417] dark:text-[#F9FAFB]">
                            {ev.toDept}
                          </span>
                          <span
                            className={`px-1.5 py-0.5 rounded text-[10px] font-semibold ${
                              ev.verdict === 'LOOP_DETECTED_HALTED'
                                ? 'bg-[#FADBD0] text-[#A63A24] dark:bg-[#EF4444]/15 dark:text-[#FCA5A5]'
                                : 'bg-[#FAF4E0] text-[#9A5D00] dark:bg-[#FF9933]/15 dark:text-[#FFB700]'
                            }`}
                          >
                            {ev.verdict}
                          </span>
                        </div>
                        <p className="text-[11px] text-[#1E2229]/70 dark:text-[#9CA3AF] break-words">
                          {ev.note}
                        </p>
                      </div>
                      <span className="font-mono text-[10px] text-[#1E2229]/50 dark:text-[#9CA3AF] shrink-0">
                        {new Date(ev.timestamp).toLocaleTimeString()}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}
      </div>
    </section>
  );
};
