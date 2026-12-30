import { useCallback, useEffect, useMemo, useState } from 'react';
import { AlertCircle, Bot, Loader2, WifiOff } from 'lucide-react';
import {
  AITraceEvent,
  AuditLogEntry,
  CategoryMasterRow,
  DuplicateCluster,
  GrievanceTicket,
  IntegrationStatus,
  SimulatedDispatch,
  TalukaMeta,
  TalukaName,
} from './types.ts';
import { Navbar, WorkspaceTab } from './components/Navbar.tsx';
import { CitizenPortal } from './components/CitizenPortal.tsx';
import { CivicChatbot } from './components/CivicChatbot.tsx';
import { OfficerCommandCenter } from './components/OfficerCommandCenter.tsx';
import { NandedGisAnalytics } from './components/NandedGisAnalytics.tsx';
import { PolicyUpdateLab } from './components/PolicyUpdateLab.tsx';
import { AITraceDrawer } from './components/AITraceDrawer.tsx';
import { useOnlineStatus } from './hooks/usePWA.ts';
import { safeFetchJson } from './utils/api.ts';
import { getSlaRemainingInfo, isResolvedStatus } from './utils/format.ts';
import { useLanguage } from './i18n.tsx';

export default function App() {
  const { t } = useLanguage();
  const [activeTab, setActiveTab] = useState<WorkspaceTab>('citizen');
  const [theme, setTheme] = useState<'light' | 'dark'>(() => {
    if (typeof window !== 'undefined') {
      const saved = window.localStorage.getItem('surajya-theme');
      if (saved === 'dark' || saved === 'light') return saved;
    }
    return 'light';
  });

  const [tickets, setTickets] = useState<GrievanceTicket[]>([]);
  const [clusters, setClusters] = useState<DuplicateCluster[]>([]);
  const [auditLogs, setAuditLogs] = useState<AuditLogEntry[]>([]);
  const [traces, setTraces] = useState<AITraceEvent[]>([]);
  const [categories, setCategories] = useState<CategoryMasterRow[]>([]);
  const [dispatches, setDispatches] = useState<SimulatedDispatch[]>([]);
  const [talukas, setTalukas] = useState<Record<TalukaName, TalukaMeta>>(
    {} as Record<TalukaName, TalukaMeta>
  );
  const [integrationStatus, setIntegrationStatus] = useState<IntegrationStatus | null>(null);

  const [isLoading, setIsLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [traceDrawerOpen, setTraceDrawerOpen] = useState(false);
  const [sseConnected, setSseConnected] = useState(false);

  const isOnline = useOnlineStatus();

  useEffect(() => {
    const root = document.documentElement;
    if (theme === 'dark') {
      root.classList.add('dark');
    } else {
      root.classList.remove('dark');
    }
    window.localStorage.setItem('surajya-theme', theme);
  }, [theme]);

  const fetchState = useCallback(async () => {
    try {
      const { res, data } = await safeFetchJson<Record<string, any>>('/api/state', {
        cache: 'no-store',
      });
      if (data.integrationStatus) {
        setIntegrationStatus(data.integrationStatus);
      }
      if (!res.ok) {
        throw new Error(data.error || 'Failed to load Surajya AI workspace state.');
      }
      setTickets(data.tickets ?? []);
      setClusters(data.clusters ?? []);
      setAuditLogs(data.auditLogs ?? []);
      setTraces(data.traces ?? []);
      setCategories(data.categories ?? []);
      setDispatches(data.dispatches ?? []);
      setTalukas(data.talukas ?? {});
      setLoadError(null);
    } catch (err) {
      setLoadError(
        err instanceof Error ? err.message : t.app.loadErrorFallback
      );
    } finally {
      setIsLoading(false);
    }
  }, [t.app.loadErrorFallback]);

  useEffect(() => {
    fetchState();
  }, [fetchState]);

  const purgeTicketFromState = useCallback((ticketId: string) => {
    setTickets((prev) => prev.filter((tk) => tk.id !== ticketId));
    setClusters((prev) =>
      prev
        .map((cl) => {
          if (!cl.ticketIds.includes(ticketId)) return cl;
          const nextIds = cl.ticketIds.filter((id) => id !== ticketId);
          return { ...cl, ticketIds: nextIds, reportCount: nextIds.length };
        })
        .filter((cl) => cl.ticketIds.length >= 2)
    );
    setAuditLogs((prev) => prev.filter((a) => a.ticketId !== ticketId));
    setDispatches((prev) => prev.filter((d) => d.grievance_id !== ticketId));
    setTraces((prev) =>
      prev.filter((tr) => {
        const payload = tr.payload as Record<string, unknown> | undefined;
        const matchesPayload =
          payload?.grievance_id === ticketId ||
          payload?.ticketId === ticketId ||
          payload?.id === ticketId;
        const matchesMeta =
          tr.title.includes(ticketId) || Boolean(tr.endpoint && tr.endpoint.includes(ticketId));
        return !matchesPayload && !matchesMeta;
      })
    );
    setIntegrationStatus((prev) =>
      prev
        ? {
            ...prev,
            activeGrievanceCount: Math.max(0, prev.activeGrievanceCount - 1),
          }
        : prev
    );
  }, []);

  useEffect(() => {
    const source = new EventSource('/api/trace/stream');

    source.addEventListener('connected', () => {
      setSseConnected(true);
    });

    source.addEventListener('trace', (event) => {
      try {
        const entry = JSON.parse((event as MessageEvent).data) as AITraceEvent;
        setTraces((prev) => [entry, ...prev.filter((t) => t.id !== entry.id)].slice(0, 80));
      } catch {
        // Ignore malformed event
      }
    });

    source.addEventListener('audit', (event) => {
      try {
        const entry = JSON.parse((event as MessageEvent).data) as AuditLogEntry;
        setAuditLogs((prev) => [entry, ...prev.filter((a) => a.id !== entry.id)].slice(0, 100));
      } catch {
        // Ignore malformed event
      }
    });

    source.addEventListener('ticket_deleted', (event) => {
      try {
        const data = JSON.parse((event as MessageEvent).data) as { ticketId?: string };
        if (data?.ticketId) {
          purgeTicketFromState(data.ticketId);
        }
      } catch {
        // Ignore malformed event
      }
    });

    source.onerror = () => {
      setSseConnected(false);
    };

    return () => {
      source.close();
    };
  }, [purgeTicketFromState]);

  const breachCount = useMemo(
    () =>
      tickets.filter((t) => {
        if (isResolvedStatus(t.status)) return false;
        const sla = getSlaRemainingInfo(t.slaDeadline, t.status);
        return sla.breached || sla.hoursDelta < 12;
      }).length,
    [tickets]
  );

  const handlePingWatchdog = async () => {
    await fetch('/api/webhooks/ping', { method: 'POST' });
    await fetchState();
  };

  return (
    <div className="relative min-h-screen flex flex-col overflow-x-clip bg-[#FCF6DF] text-[#1E2229] dark:bg-[#000000] dark:text-[#FAFAFA] transition-colors duration-200 pb-20 md:pb-0">
      <div
        aria-hidden="true"
        className="pointer-events-none fixed inset-0 z-0 opacity-0 dark:opacity-100 transition-opacity duration-300 bg-[radial-gradient(ellipse_75%_45%_at_18%_-10%,rgba(255,153,51,0.06),transparent_60%),radial-gradient(ellipse_70%_45%_at_85%_5%,rgba(255,183,0,0.035),transparent_60%),radial-gradient(ellipse_60%_40%_at_50%_105%,rgba(16,185,129,0.03),transparent_60%)]"
      />
      <Navbar
        activeTab={activeTab}
        onSelectTab={setActiveTab}
        theme={theme}
        onToggleTheme={() => setTheme((prev) => (prev === 'light' ? 'dark' : 'light'))}
        onOpenTraceDrawer={() => setTraceDrawerOpen(true)}
        traceCount={traces.length}
        breachCount={breachCount}
      />

      {!isOnline && (
        <div className="relative z-10 bg-[#FEF2F2] dark:bg-[#09090B] border-b border-[#A63A24]/25 dark:border-white/[0.11] px-4 py-2 text-xs text-center text-[#A63A24] dark:text-[#FCA5A5] flex items-center justify-center gap-2">
          <WifiOff className="w-3.5 h-3.5 shrink-0" strokeWidth={1.75} />
          <span>{t.app.offlineBanner}</span>
        </div>
      )}

      {integrationStatus && !integrationStatus.supabaseConfigured && (
        <div className="relative z-10 bg-[#FFF8EB] dark:bg-[#09090B] border-b border-[#C26D1F]/25 dark:border-white/[0.11] px-4 py-2 text-xs text-center text-[#8C4A0B] dark:text-[#FFB700] flex items-center justify-center gap-2">
          <AlertCircle className="w-3.5 h-3.5 shrink-0" strokeWidth={1.75} />
          <span>{t.app.missingConfigBanner}</span>
        </div>
      )}

      <main className="relative flex-1 min-w-0 max-w-[1440px] w-full mx-auto px-4 sm:px-6 lg:px-8 pt-7 sm:pt-9 pb-32">
        {isLoading ? (
          <div className="py-24 flex flex-col items-center justify-center gap-3 text-sm text-[#1E2229]/65 dark:text-[#A1A1AA]">
            <Loader2 className="w-5 h-5 animate-spin dark:text-[#FF9933]" strokeWidth={1.75} />
            <span>{t.app.loadingLedger}</span>
          </div>
        ) : loadError ? (
          <div className="max-w-lg mx-auto my-16 p-6 rounded-2xl border border-[#A63A24]/25 dark:border-white/[0.11] bg-[#FFFDF5] dark:bg-[#09090B] text-center space-y-3 shadow-sm">
            <p className="text-sm font-medium text-[#A63A24] dark:text-[#FCA5A5]">
              {loadError}
            </p>
            <button
              type="button"
              onClick={fetchState}
              className="dark-btn-glow px-4 py-2 rounded-lg bg-[#121417] text-[#FCF6DF] dark:bg-[#FF9933] dark:text-[#000000] dark:hover:bg-[#FF8C00] text-xs font-semibold"
            >
              {t.app.retryConnection}
            </button>
          </div>
        ) : (
          <>
            {activeTab === 'citizen' && (
              <CitizenPortal
                tickets={tickets}
                categories={categories}
                onRefreshState={fetchState}
                onTicketDeleted={purgeTicketFromState}
              />
            )}

            {activeTab === 'chatbot' && (
              <CivicChatbot
                tickets={tickets}
                categories={categories}
                onRefreshState={fetchState}
                onOpenCitizenPortal={() => setActiveTab('citizen')}
              />
            )}

            {activeTab === 'officer' && (
              <OfficerCommandCenter
                tickets={tickets}
                clusters={clusters}
                dispatches={dispatches}
                onRefreshState={fetchState}
              />
            )}

            {activeTab === 'gis' && (
              <NandedGisAnalytics
                tickets={tickets}
                auditLogs={auditLogs}
                talukas={talukas}
                theme={theme}
                integrationStatus={integrationStatus}
                onRefreshState={fetchState}
              />
            )}

            {activeTab === 'policy' && (
              <PolicyUpdateLab tickets={tickets} categories={categories} onPolicyUpdated={fetchState} />
            )}
          </>
        )}
      </main>

      <footer className="relative z-10 border-t border-[#1E2229]/12 dark:border-white/[0.10] bg-[#FAF1D4]/75 dark:bg-[#000000]/95 backdrop-blur-sm">
        <div className="max-w-[1440px] w-full mx-auto px-4 sm:px-6 lg:px-8 py-6 pb-8 md:pr-56 flex flex-col sm:flex-row items-center justify-between gap-2 text-xs text-[#1E2229]/75 dark:text-[#A1A1AA]">
          <span className="font-medium text-[#121417]/80 dark:text-[#FAFAFA]/85">
            {t.nav.brandName}
          </span>
          <p className="text-center sm:text-right">
            {t.app.footerCreditPrefix}{' '}
            <span className="font-display font-bold tracking-wide text-[#121417] dark:text-[#FF9933]">
              SHUBH GAHOI
            </span>
          </p>
        </div>
      </footer>

      {activeTab !== 'chatbot' && (
        <button
          type="button"
          onClick={() => setActiveTab('chatbot')}
          className="dark-btn-glow hidden md:inline-flex items-center gap-2 fixed bottom-6 right-6 z-30 min-h-[44px] px-4 rounded-full bg-[#16794C] hover:bg-[#13653F] text-white dark:bg-[#FF9933] dark:text-[#000000] dark:hover:bg-[#FF8C00] shadow-lg text-xs font-semibold transition-transform duration-150 hover:-translate-y-0.5 whitespace-nowrap"
        >
          <Bot className="w-4 h-4 shrink-0" strokeWidth={1.85} />
          <span>{t.nav.askBotFloating}</span>
        </button>
      )}

      <AITraceDrawer
        open={traceDrawerOpen}
        onClose={() => setTraceDrawerOpen(false)}
        traces={traces}
        sseConnected={sseConnected}
        onPingWatchdog={handlePingWatchdog}
      />
    </div>
  );
}
