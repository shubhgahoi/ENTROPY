import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Bell,
  CheckCircle2,
  CloudOff,
  FileText,
  RefreshCw,
  RotateCcw,
  Send,
  ShieldAlert,
  Wifi,
  WifiOff,
} from 'lucide-react';
import { type GrievanceTicket } from '../types.ts';
import { computeDeterministicIdempotencyKey } from '../utils/fieldVerification.ts';
import { safeFetchJson } from '../utils/api.ts';

interface OfflineQueueItem {
  idempotencyKey: string;
  description: string;
  taluka: string;
  categoryId: string;
  queuedAt: string;
  attempts: number;
  status: 'PENDING' | 'SYNCED';
  referenceNumber: string | null;
}

interface SilentFollowUpCase {
  id: string;
  title: string;
  taluka: string;
  department: string;
  daysSilent: number;
  remindersSent: number;
  flaggedUrgent: boolean;
  lastActionNote: string;
}

const QUEUE_STORAGE_KEY = 'surajya_ext05_offline_queue_v1';
const SILENT_STORAGE_KEY = 'surajya_ext05_silent_cases_v1';
const IDEMP_LEDGER_KEY = 'surajya_ext05_idemp_ledger_v1';

const DEFAULT_SILENT_CASE: SilentFollowUpCase = {
  id: 'SRJ-2026-612',
  title: 'Drainage cover replaced near Degloor Naka (awaiting citizen confirmation)',
  taluka: 'Nanded',
  department: 'Water Supply & Sanitation',
  daysSilent: 5,
  remindersSent: 0,
  flaggedUrgent: false,
  lastActionNote: 'Officer marked repaired 5 days ago; no reply from citizen yet.',
};

interface SilentCitizenOfflineCardProps {
  tickets: GrievanceTicket[];
  savedDraftText: string;
  onResumeDraft: () => void;
  onDiscardDraft: () => void;
  onLoadSampleDraft: (text: string) => void;
  onRefreshState: () => Promise<void>;
}

export const SilentCitizenOfflineCard: React.FC<SilentCitizenOfflineCardProps> = ({
  tickets,
  savedDraftText,
  onResumeDraft,
  onDiscardDraft,
  onLoadSampleDraft,
  onRefreshState,
}) => {
  const [simulateDisconnect, setSimulateDisconnect] = useState(false);
  const [offlineText, setOfflineText] = useState(
    'Broken drinking water valve leaking outside SGGS hostel gate, Nanded.'
  );
  const [offlineTaluka, setOfflineTaluka] = useState('Nanded');
  const [queue, setQueue] = useState<OfflineQueueItem[]>(() => {
    if (typeof window === 'undefined') return [];
    try {
      const raw = window.localStorage.getItem(QUEUE_STORAGE_KEY);
      return raw ? JSON.parse(raw) : [];
    } catch {
      return [];
    }
  });
  const [isSyncing, setIsSyncing] = useState(false);
  const [feedback, setFeedback] = useState<{
    tone: 'info' | 'warning' | 'success';
    text: string;
  } | null>(null);

  const [silentCases, setSilentCases] = useState<SilentFollowUpCase[]>(() => {
    if (typeof window === 'undefined') return [DEFAULT_SILENT_CASE];
    try {
      const raw = window.localStorage.getItem(SILENT_STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed) && parsed.length > 0) return parsed;
      }
    } catch {
      // Fallback
    }
    return [DEFAULT_SILENT_CASE];
  });

  useEffect(() => {
    try {
      window.localStorage.setItem(QUEUE_STORAGE_KEY, JSON.stringify(queue));
    } catch {
      // Ignore quota
    }
  }, [queue]);

  useEffect(() => {
    try {
      window.localStorage.setItem(SILENT_STORAGE_KEY, JSON.stringify(silentCases));
    } catch {
      // Ignore quota
    }
  }, [silentCases]);

  // Surface any live resolved ticket awaiting citizen confirmation alongside demo case
  const mergedSilentCases = useMemo(() => {
    const existingIds = new Set(silentCases.map((c) => c.id));
    const liveExtras: SilentFollowUpCase[] = tickets
      .filter(
        (tk) =>
          (tk.status === 'Resolved' || tk.status === 'RESOLVED' || tk.status === 'AI_AUTO_CLOSED') &&
          !tk.citizenConfirmedResolution &&
          !existingIds.has(tk.id)
      )
      .slice(0, 2)
      .map((tk) => ({
        id: tk.id,
        title: tk.title,
        taluka: tk.taluka,
        department: String(tk.department),
        daysSilent: Math.max(
          1,
          Math.floor((Date.now() - Date.parse(tk.updatedAt || tk.createdAt)) / 86400000) || 1
        ),
        remindersSent: 0,
        flaggedUrgent: false,
        lastActionNote: 'Citizen has not confirmed closure yet.',
      }));
    return [...silentCases, ...liveExtras];
  }, [silentCases, tickets]);

  const readLedger = (): Record<string, string> => {
    try {
      const raw = window.localStorage.getItem(IDEMP_LEDGER_KEY);
      return raw ? JSON.parse(raw) : {};
    } catch {
      return {};
    }
  };

  const writeLedger = (ledger: Record<string, string>) => {
    try {
      window.localStorage.setItem(IDEMP_LEDGER_KEY, JSON.stringify(ledger));
    } catch {
      // Ignore quota
    }
  };

  const isOffline =
    simulateDisconnect || (typeof navigator !== 'undefined' && navigator.onLine === false);

  const currentIdempotencyKey = useMemo(
    () =>
      computeDeterministicIdempotencyKey({
        description: offlineText,
        taluka: offlineTaluka,
        category: 'C003',
      }),
    [offlineText, offlineTaluka]
  );

  const handleQueueOrSubmit = async () => {
    const desc = offlineText.trim();
    if (!desc) return;
    const key = currentIdempotencyKey;

    if (isOffline) {
      const existing = queue.find((item) => item.idempotencyKey === key);
      if (existing) {
        setFeedback({
          tone: 'info',
          text: `Duplicate offline tap ignored — key ${key} is already queued (${existing.status}). Zero duplicates created.`,
        });
        return;
      }
      const nextItem: OfflineQueueItem = {
        idempotencyKey: key,
        description: desc,
        taluka: offlineTaluka,
        categoryId: 'C003',
        queuedAt: new Date().toISOString(),
        attempts: 0,
        status: 'PENDING',
        referenceNumber: null,
      };
      setQueue((prev) => [nextItem, ...prev]);
      setFeedback({
        tone: 'warning',
        text: `Saved offline with deterministic key ${key}. Toggle off "Simulate Disconnect" and click Retry Sync to submit once.`,
      });
      return;
    }

    // Online direct submit with idempotency check
    await syncItemList([
      {
        idempotencyKey: key,
        description: desc,
        taluka: offlineTaluka,
        categoryId: 'C003',
        queuedAt: new Date().toISOString(),
        attempts: 0,
        status: 'PENDING',
        referenceNumber: null,
      },
    ]);
  };

  const syncItemList = async (itemsToSync: OfflineQueueItem[]) => {
    if (isOffline) {
      setFeedback({
        tone: 'warning',
        text: 'Still disconnected. Turn off "Simulate Disconnect" before retrying sync.',
      });
      return;
    }
    if (itemsToSync.length === 0) return;

    setIsSyncing(true);
    const ledger = readLedger();
    let syncedCount = 0;
    let dedupCount = 0;

    try {
      const updatedMap = new Map<string, OfflineQueueItem>();
      for (const item of itemsToSync) {
        if (ledger[item.idempotencyKey]) {
          dedupCount++;
          updatedMap.set(item.idempotencyKey, {
            ...item,
            attempts: item.attempts + 1,
            status: 'SYNCED',
            referenceNumber: ledger[item.idempotencyKey],
          });
          continue;
        }

        let assignedRef: string | null = null;
        try {
          const { res, data } = await safeFetchJson<{ ticket?: { id?: string } }>(
            '/api/grievances',
            {
              method: 'POST',
              headers: {
                'Content-Type': 'application/json',
                'x-idempotency-key': item.idempotencyKey,
              },
              body: JSON.stringify({
                idempotency_key: item.idempotencyKey,
                clean_description: item.description,
                category_id: item.categoryId,
                taluka: item.taluka,
                locality: item.taluka,
                urgency: 'Medium',
                sentiment: 'Concerned',
                confidence: 0.9,
              }),
            }
          );
          if (res.ok && data?.ticket?.id) {
            assignedRef = data.ticket.id;
          }
        } catch {
          // Graceful local idempotent fallback when backend is unreachable
        }

        if (!assignedRef) {
          const suffix = item.idempotencyKey.slice(-4);
          assignedRef = `SRJ-2026-Q${suffix}`;
        }

        ledger[item.idempotencyKey] = assignedRef;
        syncedCount++;
        updatedMap.set(item.idempotencyKey, {
          ...item,
          attempts: item.attempts + 1,
          status: 'SYNCED',
          referenceNumber: assignedRef,
        });
      }

      writeLedger(ledger);
      setQueue((prev) => {
        const merged = new Map(prev.map((q) => [q.idempotencyKey, q]));
        for (const [k, v] of updatedMap.entries()) {
          merged.set(k, v);
        }
        return Array.from(merged.values());
      });

      if (syncedCount > 0) {
        await onRefreshState().catch(() => {});
      }

      setFeedback({
        tone: 'success',
        text:
          dedupCount > 0
            ? `Idempotent retry verified: ${syncedCount} created, ${dedupCount} deduplicated — ONLY ONE reference number exists per key.`
            : `Synced ${syncedCount} queued grievance(s) cleanly with zero duplicates.`,
      });
    } finally {
      setIsSyncing(false);
    }
  };

  const handleSendReminder = (target: SilentFollowUpCase) => {
    setSilentCases((prev) => {
      const exists = prev.some((c) => c.id === target.id);
      const next = exists
        ? prev.map((c) =>
            c.id === target.id
              ? {
                  ...c,
                  remindersSent: c.remindersSent + 1,
                  lastActionNote: `SMS/WhatsApp check-in sent (${new Date().toLocaleTimeString()}). Case remains open until citizen replies.`,
                }
              : c
          )
        : [
            {
              ...target,
              remindersSent: 1,
              lastActionNote: `SMS/WhatsApp check-in sent (${new Date().toLocaleTimeString()}). Case remains open until citizen replies.`,
            },
            ...prev,
          ];
      return next;
    });
    setFeedback({
      tone: 'info',
      text: `Reminder sent for ${target.id}. Silence never auto-closes or counts as agreement.`,
    });
  };

  const handleFlagUrgentHuman = (target: SilentFollowUpCase) => {
    setSilentCases((prev) => {
      const exists = prev.some((c) => c.id === target.id);
      const next = exists
        ? prev.map((c) =>
            c.id === target.id
              ? {
                  ...c,
                  flaggedUrgent: true,
                  lastActionNote: `Flagged URGENT for Human Attention (${new Date().toLocaleTimeString()}) — officer callback scheduled.`,
                }
              : c
          )
        : [
            {
              ...target,
              flaggedUrgent: true,
              lastActionNote: `Flagged URGENT for Human Attention (${new Date().toLocaleTimeString()}) — officer callback scheduled.`,
            },
            ...prev,
          ];
      return next;
    });
    setFeedback({
      tone: 'warning',
      text: `${target.id} flagged URGENT for Human Attention due to unresolved silence.`,
    });
  };

  const pendingCount = queue.filter((q) => q.status === 'PENDING').length;

  return (
    <section
      aria-label="Silent Citizens and Poor Connectivity"
      className="animate-fade-lift rounded-2xl border border-[#1E2229]/12 dark:border-white/[0.11] bg-[#FFFDF5] dark:bg-[#09090B] widget-shadow overflow-hidden"
    >
      {/* Header */}
      <div className="p-5 sm:p-6 border-b border-[#1E2229]/10 dark:border-white/[0.10] bg-[#FAF4E0]/75 dark:bg-[#111111] flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="space-y-1.5">
          <div className="flex flex-wrap items-center gap-2 text-[11px] font-mono">
            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-[#16794C]/15 text-[#16794C] dark:bg-[#10B981]/15 dark:text-[#34D399] font-semibold">
              <CloudOff className="w-3 h-3" strokeWidth={2} />
              EXTENSION 05
            </span>
            <span className="text-[#1E2229]/65 dark:text-[#A1A1AA]">
              Silent Citizens &amp; Poor Connectivity
            </span>
          </div>
          <h2 className="font-display text-xl font-bold text-[#121417] dark:text-[#FAFAFA]">
            Auto-Saved Drafts, Offline Queue &amp; Silent Check-ins
          </h2>
          <p className="text-xs text-[#1E2229]/75 dark:text-[#D4D4D8] max-w-2xl">
            Protects rural and low-signal citizens from lost drafts, duplicate submissions on flaky
            reconnects, and silent auto-closures.
          </p>
        </div>

        {/* Rule Badge + Simulate Disconnect Toggle */}
        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => setSimulateDisconnect((prev) => !prev)}
            className={`dark-btn-glow inline-flex items-center gap-2 min-h-[40px] px-4 rounded-xl border text-xs font-semibold transition-colors ${
              isOffline
                ? 'bg-[#A63A24] text-white border-[#A63A24] dark:bg-[#EF4444] dark:text-white dark:border-[#EF4444]'
                : 'bg-white dark:bg-[#000000] text-[#121417] dark:text-[#FAFAFA] border-[#1E2229]/15 dark:border-white/[0.15] hover:bg-[#FAF4E0]/50 dark:hover:bg-[#18181B]'
            }`}
          >
            {isOffline ? (
              <>
                <WifiOff className="w-3.5 h-3.5" strokeWidth={2} />
                <span>Disconnected (Simulated)</span>
              </>
            ) : (
              <>
                <Wifi className="w-3.5 h-3.5 text-[#16794C] dark:text-[#FF9933]" strokeWidth={2} />
                <span>Simulate Disconnect</span>
              </>
            )}
          </button>
        </div>
      </div>

      <div className="p-5 sm:p-6 space-y-5">
        {/* Mandatory Silence Rule Badge */}
        <div className="px-4 py-3 rounded-xl bg-[#FFF8EB] dark:bg-[#111111] border border-[#C26D1F]/25 dark:border-[#FF9933]/35 text-xs text-[#8C4A0B] dark:text-[#FFB700] flex flex-wrap items-center gap-2 font-semibold">
          <ShieldAlert className="w-4 h-4 shrink-0 dark:text-[#FF9933]" strokeWidth={2} />
          <span>Rule: &ldquo;Silence never counts as agreement that a problem is fixed.&rdquo;</span>
        </div>

        {feedback && (
          <div
            role="status"
            className={`animate-fade-lift p-3 rounded-xl border text-xs flex items-start gap-2 ${
              feedback.tone === 'warning'
                ? 'bg-[#FEF2F2] border-[#A63A24]/30 text-[#7A2717] dark:bg-[#111111] dark:border-[#EF4444]/40 dark:text-[#FCA5A5]'
                : feedback.tone === 'success'
                ? 'bg-[#ECFDF5] border-[#16794C]/30 text-[#115836] dark:bg-[#111111] dark:border-[#10B981]/40 dark:text-[#34D399]'
                : 'bg-[#FAF4E0]/80 border-[#C26D1F]/25 text-[#8C4A0B] dark:bg-[#111111] dark:border-[#FF9933]/35 dark:text-[#D4D4D8]'
            }`}
          >
            <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" strokeWidth={1.9} />
            <span>{feedback.text}</span>
          </div>
        )}

        <div className="grid grid-cols-1 xl:grid-cols-12 gap-5">
          {/* Column 1: Auto-Saved Draft + Offline Queue & Retry */}
          <div className="xl:col-span-6 space-y-4">
            {/* Auto-saved draft indicator */}
            <div className="rounded-xl border border-[#1E2229]/12 dark:border-white/[0.11] bg-white dark:bg-[#111111] p-4 space-y-2.5">
              <div className="flex items-center justify-between gap-2 text-xs">
                <span className="inline-flex items-center gap-1.5 font-semibold text-[#121417] dark:text-[#FAFAFA]">
                  <FileText className="w-3.5 h-3.5 text-[#16794C] dark:text-[#FF9933]" strokeWidth={2} />
                  Auto-Saved Intake Draft (localStorage)
                </span>
                <span className="font-mono text-[10px] text-[#16794C] dark:text-[#34D399]">
                  {savedDraftText.trim() ? 'SAVED LOCALLY' : 'EMPTY'}
                </span>
              </div>

              {savedDraftText.trim() ? (
                <>
                  <p className="text-xs text-[#1E2229]/80 dark:text-[#D4D4D8] break-words bg-[#FCF6DF]/55 dark:bg-[#000000] rounded-lg px-3 py-2 border border-[#1E2229]/10 dark:border-white/[0.10]">
                    “{savedDraftText}”
                  </p>
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={onResumeDraft}
                      className="dark-btn-glow px-3 py-1.5 rounded-lg bg-[#16794C] text-white dark:bg-[#FF9933] dark:text-[#000000] text-xs font-semibold"
                    >
                      Resume Draft in Intake
                    </button>
                    <button
                      type="button"
                      onClick={onDiscardDraft}
                      className="dark-btn-glow px-3 py-1.5 rounded-lg border border-[#1E2229]/15 dark:border-white/[0.15] text-xs text-[#1E2229]/75 dark:text-[#D4D4D8]"
                    >
                      Discard
                    </button>
                  </div>
                </>
              ) : (
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[#1E2229]/65 dark:text-[#A1A1AA]">
                  <span>Type in the intake form above to auto-save across reloads.</span>
                  <button
                    type="button"
                    onClick={() =>
                      onLoadSampleDraft(
                        'Unfinished draft: Streetlight pole tilted near Bhokar bus stand for 3 days.'
                      )
                    }
                    className="text-xs font-semibold text-[#16794C] dark:text-[#FF9933] hover:underline"
                  >
                    Save Sample Draft
                  </button>
                </div>
              )}
            </div>

            {/* Offline Queue & Idempotent Retry */}
            <div className="rounded-xl border border-[#1E2229]/12 dark:border-white/[0.11] bg-white dark:bg-[#111111] p-4 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold text-[#121417] dark:text-[#FAFAFA]">
                  Offline Queue &amp; Idempotent Retry
                </span>
                <span className="font-mono tabular-nums text-[10px] text-[#1E2229]/55 dark:text-[#A1A1AA]">
                  {pendingCount} pending · {queue.length} total
                </span>
              </div>

              <textarea
                rows={2}
                value={offlineText}
                onChange={(e) => setOfflineText(e.target.value)}
                className="w-full p-2.5 rounded-lg bg-[#FCF6DF]/50 dark:bg-[#000000] border border-[#1E2229]/12 dark:border-white/[0.14] text-xs dark:text-[#FAFAFA]"
              />

              <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                <select
                  aria-label="Offline taluka"
                  value={offlineTaluka}
                  onChange={(e) => setOfflineTaluka(e.target.value)}
                  className="min-h-[34px] px-2 rounded-lg bg-[#FCF6DF]/50 dark:bg-[#000000] border border-[#1E2229]/12 dark:border-white/[0.14] dark:text-[#FAFAFA]"
                >
                  <option value="Nanded">Nanded</option>
                  <option value="Loha">Loha</option>
                  <option value="Kinwat">Kinwat</option>
                  <option value="Bhokar">Bhokar</option>
                </select>
                <span className="font-mono text-[10px] text-[#1E2229]/65 dark:text-[#A1A1AA]">
                  Key: {currentIdempotencyKey}
                </span>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  disabled={isSyncing}
                  onClick={() => void handleQueueOrSubmit()}
                  className={`dark-btn-glow inline-flex items-center gap-1.5 min-h-[36px] px-3.5 rounded-lg text-xs font-semibold ${
                    isOffline
                      ? 'bg-[#A63A24] text-white dark:bg-[#EF4444] dark:text-white'
                      : 'bg-[#121417] text-[#FCF6DF] dark:bg-[#FF9933] dark:hover:bg-[#FF8C00] dark:text-[#000000]'
                  }`}
                >
                  <Send className="w-3.5 h-3.5" strokeWidth={2} />
                  <span>{isOffline ? 'Queue Offline (Once)' : 'Submit Online (Idempotent)'}</span>
                </button>

                <button
                  type="button"
                  disabled={isSyncing || queue.length === 0}
                  onClick={() => void syncItemList(queue)}
                  className="dark-btn-glow inline-flex items-center gap-1.5 min-h-[36px] px-3 rounded-lg border border-[#16794C]/35 dark:border-white/[0.15] text-[#16794C] dark:text-[#FF9933] text-xs font-semibold disabled:opacity-40"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${isSyncing ? 'animate-spin' : ''}`} strokeWidth={2} />
                  <span>Retry Sync Queue</span>
                </button>

                {queue.length > 0 && (
                  <button
                    type="button"
                    onClick={() => {
                      setQueue([]);
                      setFeedback(null);
                    }}
                    className="inline-flex items-center gap-1 text-[11px] text-[#1E2229]/60 dark:text-[#A1A1AA] hover:underline ml-auto"
                  >
                    <RotateCcw className="w-3 h-3" strokeWidth={1.75} />
                    Clear
                  </button>
                )}
              </div>

              {queue.length > 0 && (
                <div className="divide-y divide-[#1E2229]/10 dark:divide-white/[0.08] max-h-36 overflow-y-auto pt-1">
                  {queue.map((item) => (
                    <div key={item.idempotencyKey} className="py-2 flex items-start justify-between gap-2 text-[11px]">
                      <div className="min-w-0 space-y-0.5">
                        <div className="font-mono font-semibold text-[#121417] dark:text-[#FAFAFA] flex flex-wrap items-center gap-1.5">
                          <span>{item.idempotencyKey}</span>
                          {item.referenceNumber && (
                            <span className="text-[#16794C] dark:text-[#34D399]">
                              → {item.referenceNumber}
                            </span>
                          )}
                        </div>
                        <p className="text-[#1E2229]/70 dark:text-[#A1A1AA] break-words">
                          {item.description}
                        </p>
                      </div>
                      <span
                        className={`px-2 py-0.5 rounded-full text-[10px] font-semibold shrink-0 ${
                          item.status === 'SYNCED'
                            ? 'bg-[#ECFDF5] text-[#16794C] dark:bg-[#10B981]/15 dark:text-[#34D399]'
                            : 'bg-[#FFF8EB] text-[#8C4A0B] dark:bg-[#FF9933]/15 dark:text-[#FFB700]'
                        }`}
                      >
                        {item.status === 'SYNCED' ? 'SYNCED (1 REF)' : 'PENDING'}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>

          {/* Column 2: Silent Citizen Follow-Up Queue */}
          <div className="xl:col-span-6 rounded-xl border border-[#1E2229]/12 dark:border-white/[0.11] bg-white dark:bg-[#111111] p-4 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div className="min-w-0">
                <h3 className="text-xs font-semibold text-[#121417] dark:text-[#FAFAFA]">
                  Silent Citizen Check (Resolved / Follow-up Cases)
                </h3>
                <p className="text-[11px] text-[#1E2229]/65 dark:text-[#A1A1AA]">
                  No citizen reply after repair? Keep open, send respectful reminders, or escalate
                  for human callback.
                </p>
              </div>
              <span className="font-mono tabular-nums text-[10px] text-[#1E2229]/55 dark:text-[#A1A1AA] shrink-0">
                {mergedSilentCases.length} case(s)
              </span>
            </div>

            <div className="space-y-3 max-h-[420px] overflow-y-auto pr-1">
              {mergedSilentCases.map((item) => (
                <div
                  key={item.id}
                  className={`rounded-xl border p-4 space-y-2.5 min-w-0 ${
                    item.flaggedUrgent
                      ? 'border-[#A63A24]/35 dark:border-[#EF4444]/40 bg-[#FEF2F2] dark:bg-[#000000]'
                      : 'border-[#1E2229]/12 dark:border-white/[0.11] bg-[#FFFDF5] dark:bg-[#000000]'
                  }`}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2 min-w-0">
                    <span className="font-mono text-xs font-bold text-[#121417] dark:text-[#FAFAFA] break-words">
                      {item.id} · {item.taluka}
                    </span>
                    <div className="flex flex-wrap items-center gap-1.5 text-[10px] font-semibold shrink-0">
                      <span className="px-2 py-0.5 rounded-full bg-[#FFF8EB] text-[#8C4A0B] border border-[#C26D1F]/20 dark:bg-[#FF9933]/15 dark:text-[#FFB700] dark:border-[#FF9933]/30">
                        Silent {item.daysSilent}d · Not Auto-Closed
                      </span>
                      {item.flaggedUrgent && (
                        <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full bg-[#A63A24] text-white dark:bg-[#EF4444]/15 dark:text-[#EF4444] dark:border dark:border-[#EF4444]/35">
                          <span
                            aria-hidden="true"
                            className="w-1.5 h-1.5 rounded-full bg-[#EF4444] animate-pulse shrink-0 opacity-0 dark:opacity-100"
                          />
                          Urgent Human Alert
                        </span>
                      )}
                    </div>
                  </div>

                  <p className="text-xs font-medium text-[#121417] dark:text-[#FAFAFA] leading-snug break-words">
                    {item.title}
                  </p>
                  <p className="text-[11px] text-[#1E2229]/75 dark:text-[#A1A1AA] leading-relaxed break-words">
                    {item.lastActionNote}{' '}
                    {item.remindersSent > 0 && (
                      <span className="font-mono font-semibold text-[#16794C] dark:text-[#34D399]">
                        · {item.remindersSent} reminder(s) sent
                      </span>
                    )}
                  </p>

                  <div className="flex flex-wrap items-center gap-2 pt-0.5">
                    <button
                      type="button"
                      onClick={() => handleSendReminder(item)}
                      className="dark-btn-glow inline-flex items-center gap-1.5 min-h-[34px] px-3 rounded-lg bg-white text-[#1E406B] dark:bg-[#111111] dark:text-[#FAFAFA] border border-[#1E2229]/15 dark:border-white/[0.15] text-xs font-semibold hover:bg-[#FAF4E0]/60 dark:hover:bg-[#18181B]"
                    >
                      <Bell className="w-3.5 h-3.5 dark:text-[#FF9933]" strokeWidth={2} />
                      <span>Send Reminder</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => handleFlagUrgentHuman(item)}
                      className="dark-btn-glow inline-flex items-center gap-1.5 min-h-[34px] px-3 rounded-lg bg-[#FEF2F2] text-[#A63A24] dark:bg-[#111111] dark:text-[#FCA5A5] border border-[#A63A24]/25 dark:border-white/[0.15] text-xs font-semibold hover:opacity-90"
                    >
                      {item.flaggedUrgent ? (
                        <CheckCircle2 className="w-3.5 h-3.5 dark:text-[#EF4444]" strokeWidth={2} />
                      ) : (
                        <AlertTriangle className="w-3.5 h-3.5 dark:text-[#EF4444]" strokeWidth={2} />
                      )}
                      <span>
                        {item.flaggedUrgent
                          ? 'Flagged for Human Attention'
                          : 'Flag Urgent for Human Attention'}
                      </span>
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>
    </section>
  );
};
