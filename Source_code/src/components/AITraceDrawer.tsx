import React, { useMemo, useState } from 'react';
import {
  Activity,
  ChevronDown,
  ChevronUp,
  ExternalLink,
  Loader2,
  Play,
  Radio,
  Webhook,
  X,
} from 'lucide-react';
import { AITraceEvent } from '../types.ts';
import { formatClockTime } from '../utils/format.ts';
import { useLanguage } from '../i18n.tsx';

interface AITraceDrawerProps {
  open: boolean;
  onClose: () => void;
  traces: AITraceEvent[];
  sseConnected: boolean;
  onPingWatchdog: () => Promise<void>;
}

type TraceFilter = 'ALL' | 'WEBHOOK' | 'AI' | 'WATCHDOG';

export const AITraceDrawer: React.FC<AITraceDrawerProps> = ({
  open,
  onClose,
  traces,
  sseConnected,
  onPingWatchdog,
}) => {
  const { t } = useLanguage();
  const [filter, setFilter] = useState<TraceFilter>('ALL');
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [isPinging, setIsPinging] = useState(false);

  const filteredTraces = useMemo(() => {
    return traces.filter((tr) => {
      if (filter === 'WEBHOOK') return tr.stage === 'WEBHOOK_DISPATCH';
      if (filter === 'AI') {
        return (
          tr.stage === 'INTAKE_TRIAGE' ||
          tr.stage === 'POLICY_GATEKEEPER' ||
          tr.stage === 'VECTOR_RAG' ||
          tr.stage === 'CLUSTER_DETECT' ||
          tr.stage === 'DISPUTE_REVIEW' ||
          tr.stage === 'VISION_VERIFY'
        );
      }
      if (filter === 'WATCHDOG') return tr.stage === 'SLA_WATCHDOG';
      return true;
    });
  }, [traces, filter]);

  if (!open) return null;

  const handleRunPing = async () => {
    setIsPinging(true);
    try {
      await onPingWatchdog();
    } finally {
      setIsPinging(false);
    }
  };

  const getStageLabel = (stage: AITraceEvent['stage']) => {
    return t.trace.stages[stage] ?? stage;
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={t.trace.title}
      className="fixed inset-0 z-50 flex justify-end bg-[#121417]/45 dark:bg-black/75 backdrop-blur-xs"
      onClick={onClose}
    >
      <aside
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-lg h-full flex flex-col bg-[#FCF6DF] dark:bg-[#09090B] border-l border-[#1E2229]/12 dark:border-white/[0.11] shadow-2xl"
      >
        <div className="p-5 sm:p-6 border-b border-[#1E2229]/10 dark:border-white/[0.09] bg-[#FAF4E0]/85 dark:bg-[#111111] space-y-4">
          <div className="flex items-start justify-between gap-4">
            <div className="space-y-1">
              <div className="flex items-center gap-2 text-xs">
                <Radio
                  className={`w-3.5 h-3.5 ${
                    sseConnected
                      ? 'text-[#16794C] dark:text-[#34D399]'
                      : 'text-[#8C5A16] dark:text-[#FFB700]'
                  }`}
                  strokeWidth={1.75}
                />
                <span className="font-mono text-[#1E2229]/70 dark:text-[#9CA3AF]">
                  {sseConnected ? t.trace.sseConnected : t.trace.sseReconnecting}
                </span>
              </div>
              <h2 className="font-display text-xl font-bold text-[#121417] dark:text-[#F9FAFB]">
                {t.trace.title}
              </h2>
            </div>
            <button
              type="button"
              onClick={onClose}
              aria-label={t.trace.closeAria}
              className="dark-btn-glow min-h-[40px] min-w-[40px] flex items-center justify-center rounded-lg border border-[#1E2229]/15 dark:border-white/[0.14] bg-white dark:bg-[#000000] text-[#121417] dark:text-[#F9FAFB] hover:bg-[#FAF4E0] dark:hover:bg-[#18181B]"
            >
              <X className="w-4 h-4" strokeWidth={1.75} />
            </button>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="inline-flex p-1 rounded-lg bg-white dark:bg-[#000000] border border-[#1E2229]/15 dark:border-white/[0.12]">
              {(['ALL', 'WEBHOOK', 'AI', 'WATCHDOG'] as TraceFilter[]).map((tab) => (
                <button
                  key={tab}
                  type="button"
                  onClick={() => setFilter(tab)}
                  className={`px-2.5 py-1 rounded-md text-xs font-medium transition-colors whitespace-nowrap ${
                    filter === tab
                      ? 'bg-[#121417] text-[#FCF6DF] dark:bg-[#FF9933] dark:text-[#000000]'
                      : 'text-[#1E2229]/70 dark:text-[#D1D5DB] hover:text-[#121417] dark:hover:text-[#F9FAFB]'
                  }`}
                >
                  {tab === 'ALL'
                    ? t.trace.filterAll
                    : tab === 'WEBHOOK'
                    ? t.trace.filterWebhooks
                    : tab === 'AI'
                    ? t.trace.filterAi
                    : t.trace.filterWatchdog}
                </button>
              ))}
            </div>

            <button
              type="button"
              onClick={handleRunPing}
              disabled={isPinging}
              className="dark-btn-glow inline-flex items-center gap-1.5 min-h-[34px] px-3 rounded-lg bg-[#FFFDF5] text-[#5B3E8C] dark:bg-[#000000] dark:text-[#FFB700] border border-[#1E2229]/15 dark:border-white/[0.14] text-xs font-medium hover:bg-[#FAF4E0] dark:hover:bg-[#18181B] disabled:opacity-50 transition-colors"
            >
              {isPinging ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" strokeWidth={1.75} />
              ) : (
                <Play className="w-3.5 h-3.5" strokeWidth={1.75} />
              )}
              <span>{t.trace.runSlaSweep}</span>
            </button>
          </div>
        </div>

        <div className="flex-1 overflow-y-auto p-5 sm:p-6 space-y-3">
          {filteredTraces.length === 0 ? (
            <div className="py-12 text-center text-xs text-[#1E2229]/60 dark:text-[#9CA3AF]">
              {t.trace.emptyState}
            </div>
          ) : (
            filteredTraces.map((trace) => {
              const isOpen = expandedId === trace.id;
              return (
                <div
                  key={trace.id}
                  className="p-3.5 rounded-xl bg-[#FFFDF5] dark:bg-[#111111] border border-[#1E2229]/12 dark:border-white/[0.11] space-y-2"
                >
                  <div className="flex items-start justify-between gap-3">
                    <button
                      type="button"
                      onClick={() => setExpandedId(isOpen ? null : trace.id)}
                      className="flex-1 text-left space-y-1 min-w-0 group"
                    >
                      <div className="flex flex-wrap items-center gap-x-2 text-[11px] font-mono text-[#1E2229]/65 dark:text-[#9CA3AF]">
                        <span className="inline-flex items-center gap-1 text-[#121417] dark:text-[#F9FAFB] font-medium">
                          {trace.stage === 'WEBHOOK_DISPATCH' ? (
                            <Webhook className="w-3 h-3 text-[#5B3E8C] dark:text-[#FF9933]" strokeWidth={1.75} />
                          ) : (
                            <Activity className="w-3 h-3 text-[#16794C] dark:text-[#34D399]" strokeWidth={1.75} />
                          )}
                          {getStageLabel(trace.stage)}
                        </span>
                        <span aria-hidden="true">·</span>
                        <span>{formatClockTime(trace.timestamp)}</span>
                        <span aria-hidden="true">·</span>
                        <span className="tabular-nums">{trace.durationMs}ms</span>
                      </div>

                      <p className="text-sm font-medium text-[#121417] dark:text-[#F9FAFB] group-hover:underline break-words">
                        {trace.title}
                      </p>

                      {trace.endpoint && (
                        <p className="text-[11px] font-mono text-[#1E2229]/65 dark:text-[#9CA3AF] break-all">
                          {trace.endpoint}
                        </p>
                      )}
                    </button>

                    <div className="flex items-center gap-1 shrink-0 mt-1">
                      {trace.langfuseUrl && (
                        <a
                          href={trace.langfuseUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          aria-label="Open Langfuse trace"
                          className="p-1.5 rounded-md text-[#5B3E8C] dark:text-[#FFB700] hover:bg-[#FAF4E0] dark:hover:bg-[#18181B]"
                        >
                          <ExternalLink className="w-3.5 h-3.5" strokeWidth={1.75} />
                        </a>
                      )}
                      <button
                        type="button"
                        onClick={() => setExpandedId(isOpen ? null : trace.id)}
                        aria-label="Toggle trace payload"
                        className="p-1 text-[#1E2229]/55 dark:text-[#9CA3AF]"
                      >
                        {isOpen ? (
                          <ChevronUp className="w-4 h-4" strokeWidth={1.75} />
                        ) : (
                          <ChevronDown className="w-4 h-4" strokeWidth={1.75} />
                        )}
                      </button>
                    </div>
                  </div>

                  {isOpen && (
                    <pre className="p-3 rounded-xl bg-[#121417] text-[#E8EFEA] dark:bg-[#000000] text-[11px] overflow-x-auto leading-relaxed border border-[#1E2229]/15 dark:border-white/[0.11]">
                      {JSON.stringify(trace.payload, null, 2)}
                    </pre>
                  )}
                </div>
              );
            })
          )}
        </div>
      </aside>
    </div>
  );
};
