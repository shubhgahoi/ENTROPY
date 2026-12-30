import React, { useEffect, useMemo, useRef, useState } from 'react';
import Papa from 'papaparse';
import {
  Circle,
  CircleMarker,
  MapContainer,
  Polygon,
  Popup,
  TileLayer,
  Tooltip,
  useMap,
} from 'react-leaflet';
import {
  Bot,
  Check,
  ChevronDown,
  ChevronUp,
  Copy,
  Crosshair,
  Database,
  ExternalLink,
  Flame,
  Loader2,
  MapPin,
  Search,
  Shield,
  Upload,
  UserCheck,
  Users,
} from 'lucide-react';
import {
  AuditLogEntry,
  DEFAULT_LOCATION_NAME,
  GrievanceTicket,
  IntegrationStatus,
  NANDED_TALUKAS,
  TalukaMeta,
  TalukaName,
} from '../types.ts';
import { HotspotAnalysisDemoCard } from './HotspotAnalysisDemoCard.tsx';
import {
  buildMapHotspotOverlays,
  computeUnstackedTicketCoords,
} from '../utils/gisHotspots.ts';
import {
  formatClockTime,
  getSlaRemainingInfo,
  getStatusTextStyle,
  isDisputedStatus,
  isResolvedStatus,
} from '../utils/format.ts';
import { formatCoordinates } from '../utils/location.ts';
import { useLanguage } from '../i18n.tsx';

interface NandedGisAnalyticsProps {
  tickets: GrievanceTicket[];
  auditLogs: AuditLogEntry[];
  talukas: Record<TalukaName, TalukaMeta>;
  theme: 'light' | 'dark';
  integrationStatus: IntegrationStatus | null;
  onRefreshState: () => Promise<void>;
}

const NANDED_DISTRICT_CENTER: [number, number] = [19.1383, 77.321];

interface MapControllerProps {
  center: [number, number];
  zoom: number;
  nonce: number;
}

const MapController: React.FC<MapControllerProps> = ({ center, zoom, nonce }) => {
  const map = useMap();

  useEffect(() => {
    if (nonce === 0) return;
    map.flyTo(center, zoom, { duration: 0.6 });
  }, [map, center, zoom, nonce]);

  return null;
};

type AuditActorFilter = 'ALL' | 'AI_SYSTEM' | 'HUMAN_OFFICER' | 'CITIZEN' | 'OFFICER_CMD';

export const NandedGisAnalytics: React.FC<NandedGisAnalyticsProps> = ({
  tickets,
  auditLogs,
  talukas,
  theme,
  integrationStatus,
  onRefreshState,
}) => {
  const {
    t,
    translateStatus,
    translateTaluka,
    translateDepartment,
  } = useLanguage();

  const csvInputRef = useRef<HTMLInputElement | null>(null);

  const [selectedTaluka, setSelectedTaluka] = useState<TalukaName>(DEFAULT_LOCATION_NAME);
  const [mapView, setMapView] = useState<{
    center: [number, number];
    zoom: number;
    nonce: number;
  }>({
    center: NANDED_DISTRICT_CENTER,
    zoom: 9,
    nonce: 0,
  });

  const [actorFilter, setActorFilter] = useState<AuditActorFilter>('ALL');
  const [auditSearch, setAuditSearch] = useState('');
  const [showHotspots, setShowHotspots] = useState(true);
  const [isAuditExpanded, setIsAuditExpanded] = useState(true);
  const [showAllAudits, setShowAllAudits] = useState(false);

  const unstackedCoords = useMemo(
    () => computeUnstackedTicketCoords(tickets, talukas),
    [tickets, talukas]
  );

  const hotspotOverlays = useMemo(
    () => buildMapHotspotOverlays(tickets, talukas),
    [tickets, talukas]
  );

  // Historical Seed State
  const [isSeeding, setIsSeeding] = useState(false);
  const [seedProgress, setSeedProgress] = useState<{
    processedRows: number;
    totalRows: number;
    insertedRows: number;
  } | null>(null);
  const [seedMessage, setSeedMessage] = useState<string | null>(null);
  const [seedError, setSeedError] = useState<string | null>(null);
  const [copiedGrantSql, setCopiedGrantSql] = useState(false);

  const GRANT_SQL_FIX =
    'GRANT USAGE ON SCHEMA public TO postgres, anon, authenticated, service_role;\n' +
    'GRANT ALL ON ALL TABLES IN SCHEMA public TO postgres, service_role;\n' +
    'GRANT ALL ON ALL SEQUENCES IN SCHEMA public TO postgres, service_role;\n' +
    'GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA public TO postgres, anon, authenticated, service_role;';

  const talukaStats = useMemo(() => {
    const map = {} as Record<
      TalukaName,
      { total: number; active: number; breached: number; resolved: number; masked: number }
    >;
    for (const name of NANDED_TALUKAS) {
      map[name] = { total: 0, active: 0, breached: 0, resolved: 0, masked: 0 };
    }
    for (const tk of tickets) {
      const bucket = map[tk.taluka];
      if (!bucket) continue;
      bucket.total += 1;
      if (tk.identityMasked || tk.sensitiveFlag) bucket.masked += 1;
      if (isResolvedStatus(tk.status)) {
        bucket.resolved += 1;
      } else {
        bucket.active += 1;
        const slaInfo = getSlaRemainingInfo(tk.slaDeadline, tk.status);
        if (slaInfo.breached || slaInfo.hoursDelta < 12 || isDisputedStatus(tk.status)) {
          bucket.breached += 1;
        }
      }
    }
    return map;
  }, [tickets]);

  const handleFocusTaluka = (name: TalukaName) => {
    setSelectedTaluka(name);
    const meta = talukas[name];
    if (meta) {
      setMapView((prev) => ({
        center: [meta.lat, meta.lng],
        zoom: name === DEFAULT_LOCATION_NAME || name === 'Nanded' ? 12 : 11,
        nonce: prev.nonce + 1,
      }));
    }
  };

  const handleResetDistrictView = () => {
    setMapView((prev) => ({
      center: NANDED_DISTRICT_CENTER,
      zoom: 9,
      nonce: prev.nonce + 1,
    }));
  };

  const triggerSeed = async (file?: File) => {
    setIsSeeding(true);
    setSeedProgress({ processedRows: 0, totalRows: 800, insertedRows: 0 });
    setSeedMessage(null);
    setSeedError(null);

    try {
      let rawCsv = '';
      if (file) {
        if (file.name.toLowerCase().includes('policy_cases')) {
          throw new Error(
            `Blocked "${file.name}": policy_cases.csv cannot be imported as grievance history or policy configuration.`
          );
        }
        rawCsv = await file.text();
      } else {
        const defaultRes = await fetch('/data/mock_grievance_history.csv');
        if (defaultRes.ok) {
          rawCsv = await defaultRes.text();
        } else {
          const fallbackGet = await fetch('/api/admin/seed-history', { method: 'POST' });
          const fallbackData = await fallbackGet.json();
          if (!fallbackGet.ok) throw new Error(fallbackData.error || 'Failed to seed from server default CSV.');
          setSeedMessage(`Seeded historical rows successfully.`);
          await onRefreshState();
          setIsSeeding(false);
          setSeedProgress(null);
          return;
        }
      }

      const parsed = Papa.parse<Record<string, string>>(rawCsv, {
        header: true,
        skipEmptyLines: true,
      });

      const parsedHeaders = (parsed.meta?.fields ?? []).map((h) => h.trim().toLowerCase());
      if (
        parsedHeaders.includes('case_id') &&
        (parsedHeaders.includes('expected_routing') || parsedHeaders.includes('expected_sla_days'))
      ) {
        throw new Error(
          'Blocked: policy_cases.csv schema detected. policy_cases.csv cannot be imported into RAG history.'
        );
      }

      const rows = parsed.data ?? [];
      if (rows.length === 0) {
        throw new Error('CSV file contains zero rows.');
      }

      const CHUNK_SIZE = 100;
      let totalInserted = 0;
      let totalNewlyEmbedded = 0;
      let totalSkipped = 0;
      let totalBatches = 0;
      let modelName = 'gemini-embedding-001';
      let dimCount = 768;

      setSeedProgress({ processedRows: 0, totalRows: rows.length, insertedRows: 0 });

      for (let i = 0; i < rows.length; i += CHUNK_SIZE) {
        const chunk = rows.slice(i, i + CHUNK_SIZE);
        const chunkNum = Math.floor(i / CHUNK_SIZE) + 1;
        const totalChunks = Math.ceil(rows.length / CHUNK_SIZE);

        setSeedMessage(
          `Seeding batch ${chunkNum}/${totalChunks} (${Math.min(i + chunk.length, rows.length)} / ${rows.length} rows)…`
        );

        const res = await fetch('/api/admin/seed-history', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            fileName: file?.name ?? 'mock_grievance_history.csv',
            rows: chunk,
          }),
        });

        const data = await res.json();
        if (!res.ok) {
          throw new Error(data.error || `Chunk ${chunkNum} seeding failed.`);
        }

        totalInserted += Number(data.inserted ?? data.insertedCount ?? chunk.length);
        totalNewlyEmbedded += Number(data.newlyEmbedded ?? 0);
        totalSkipped += Number(data.skippedExisting ?? 0);
        totalBatches += Number(data.batchesProcessed ?? 1);
        if (data.model) modelName = data.model;
        if (data.dimensions) dimCount = data.dimensions;

        setSeedProgress({
          processedRows: Math.min(i + chunk.length, rows.length),
          totalRows: rows.length,
          insertedRows: totalInserted,
        });

        await onRefreshState();
      }

      const skippedText =
        totalSkipped > 0
          ? ` (${totalNewlyEmbedded} newly embedded, ${totalSkipped} already embedded & skipped)`
          : '';
      setSeedMessage(
        `Seeded ${totalInserted} historical rows${skippedText} (${dimCount}-dim ${modelName}) in ${totalBatches} chunks.`
      );
    } catch (err) {
      setSeedError(err instanceof Error ? err.message : 'Unable to seed historical CSV.');
    } finally {
      setIsSeeding(false);
      setSeedProgress(null);
    }
  };

  const selectedMeta = talukas[selectedTaluka];
  const selectedTalukaTickets = useMemo(
    () => tickets.filter((tk) => tk.taluka === selectedTaluka),
    [tickets, selectedTaluka]
  );

  const filteredAudits = useMemo(() => {
    const q = auditSearch.trim().toLowerCase();
    return auditLogs.filter((entry) => {
      if (actorFilter !== 'ALL' && entry.actor !== actorFilter) return false;
      if (!q) return true;
      return (
        entry.action.toLowerCase().includes(q) ||
        entry.details.toLowerCase().includes(q) ||
        (entry.ticketId?.toLowerCase().includes(q) ?? false) ||
        (entry.taluka?.toLowerCase().includes(q) ?? false) ||
        (entry.policyRuleApplied?.toLowerCase().includes(q) ?? false)
      );
    });
  }, [auditLogs, actorFilter, auditSearch]);

  const tileUrl = 'https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png';

  const supabaseConnected = Boolean(
    integrationStatus?.supabaseConfigured && !integrationStatus?.supabaseHealthError
  );

  const visibleAudits = showAllAudits ? filteredAudits : filteredAudits.slice(0, 5);

  return (
    <section className="space-y-8 pb-28">
      {/* Header + Vector RAG Seeder */}
      <div className="relative overflow-hidden rounded-2xl border border-[#1E2229]/12 dark:border-white/[0.11] bg-[#FFFDF5] dark:bg-[#09090B] px-5 sm:px-7 py-6 shadow-sm dark:shadow-none flex flex-col lg:flex-row lg:items-end justify-between gap-4">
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

        <div className="relative z-10 space-y-2 min-w-0">
          <p className="text-xs font-medium tracking-wide text-[#1E2229]/65 dark:text-[#9CA3AF]">
            {t.gis.kicker}
          </p>
          <h1 className="font-display text-3xl sm:text-4xl font-bold tracking-tight text-[#121417] dark:text-[#F9FAFB]">
            {t.gis.title}
          </h1>

          {/* Supabase Env & Table Row Counts Status Bar */}
          <div className="flex flex-wrap items-center gap-x-3 sm:gap-x-4 gap-y-1.5 pt-1 text-xs">
            <span
              className={`inline-flex items-center gap-1.5 font-medium break-words ${
                supabaseConnected
                  ? 'text-[#16794C] dark:text-[#34D399]'
                  : 'text-[#A63A24] dark:text-[#FCA5A5]'
              }`}
            >
              <span
                aria-hidden="true"
                className={`w-2 h-2 rounded-full shrink-0 ${
                  supabaseConnected ? 'bg-[#16794C] dark:bg-[#10B981]' : 'bg-[#A63A24] dark:bg-[#EF4444]'
                }`}
              />
              {integrationStatus?.supabaseHealthError
                ? `${t.gis.supabaseErrorPrefix} ${integrationStatus.supabaseHealthError}`
                : integrationStatus?.supabaseConfigured
                ? t.gis.supabaseConnected
                : t.gis.supabaseMissing}
            </span>

            <span aria-hidden="true" className="hidden sm:inline text-[#1E2229]/25 dark:text-white/20">
              |
            </span>

            <span className="font-mono tabular-nums text-[#1E2229]/75 dark:text-[#D1D5DB]">
              mock_grievance_history:{' '}
              <strong className="text-[#121417] dark:text-[#F9FAFB]">
                {integrationStatus?.historicalCount ?? 0}
              </strong>
            </span>
            <span className="font-mono tabular-nums text-[#1E2229]/75 dark:text-[#D1D5DB]">
              grievance_category_master:{' '}
              <strong className="text-[#121417] dark:text-[#F9FAFB]">
                {integrationStatus?.categoryCount ?? 0}
              </strong>
            </span>
            <span className="font-mono tabular-nums text-[#1E2229]/75 dark:text-[#D1D5DB]">
              department_directory:{' '}
              <strong className="text-[#121417] dark:text-[#F9FAFB]">
                {integrationStatus?.departmentCount ?? 0}
              </strong>
            </span>
          </div>
        </div>

        <div className="relative z-10 flex flex-wrap items-center gap-2.5 shrink-0">
          <input
            ref={csvInputRef}
            type="file"
            accept=".csv,text/csv"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) triggerSeed(f);
              e.target.value = '';
            }}
            className="hidden"
          />
          <button
            type="button"
            disabled={isSeeding}
            onClick={() => csvInputRef.current?.click()}
            className="dark-btn-glow inline-flex items-center gap-2 min-h-[40px] px-4 rounded-xl bg-[#FFFDF5] text-[#5B3E8C] dark:bg-[#111111] dark:text-[#FFB700] border border-[#1E2229]/15 dark:border-white/[0.14] text-xs font-medium hover:bg-[#FAF4E0] dark:hover:bg-[#18181B] disabled:opacity-75 transition-colors"
          >
            {isSeeding ? (
              <Loader2 className="w-4 h-4 animate-spin" strokeWidth={1.75} />
            ) : (
              <Upload className="w-4 h-4" strokeWidth={1.75} />
            )}
            <span className="tabular-nums">
              {isSeeding
                ? `${t.gis.seedingProgressPrefix} ${seedProgress?.insertedRows ?? 0} / ${seedProgress?.totalRows || 800} ${t.gis.rowsWord}…`
                : t.gis.uploadSeedCsv}
            </span>
          </button>

          <button
            type="button"
            disabled={isSeeding}
            onClick={() => triggerSeed()}
            className="dark-btn-glow inline-flex items-center gap-2 min-h-[40px] px-4 rounded-xl border border-[#1E2229]/15 dark:border-white/[0.14] bg-[#FFFDF5] dark:bg-[#111111] text-[#121417] dark:text-[#F9FAFB] text-xs font-medium hover:bg-[#FAF4E0] dark:hover:bg-[#18181B] disabled:opacity-60 transition-colors"
          >
            {isSeeding ? (
              <Loader2 className="w-4 h-4 animate-spin" strokeWidth={1.75} />
            ) : (
              <Database className="w-4 h-4 text-[#16794C] dark:text-[#34D399]" strokeWidth={1.75} />
            )}
            <span className="tabular-nums">
              {isSeeding
                ? `${t.gis.batchingPrefix} (${seedProgress?.processedRows ?? 0}/${seedProgress?.totalRows || 800})`
                : `${t.gis.seedDefaultCsv}${integrationStatus ? ` (${integrationStatus.historicalCount} ${t.gis.rowsWord})` : ''}`}
            </span>
          </button>

          <button
            type="button"
            onClick={handleResetDistrictView}
            className="dark-btn-glow inline-flex items-center gap-2 min-h-[40px] px-4 rounded-xl border border-[#1E2229]/15 dark:border-white/[0.14] bg-[#FFFDF5] dark:bg-[#111111] text-[#121417] dark:text-[#F9FAFB] text-xs font-medium hover:bg-[#FAF4E0] dark:hover:bg-[#18181B] transition-colors"
          >
            <Crosshair className="w-4 h-4" strokeWidth={1.75} />
            <span>{t.gis.resetMap}</span>
          </button>
        </div>
      </div>

      {seedMessage && (
        <div className="p-3.5 rounded-xl bg-[#ECFDF5] dark:bg-[#0D2018] border border-[#16794C]/25 dark:border-[#10B981]/30 text-xs text-[#16794C] dark:text-[#34D399]">
          {seedMessage}
        </div>
      )}
      {(seedError ||
        (integrationStatus?.supabaseHealthError &&
          integrationStatus.supabaseHealthError.toLowerCase().includes('permission denied'))) && (
        <div className="p-4 rounded-xl bg-[#FEF2F2] dark:bg-[#230E12]/90 border border-[#A63A24]/25 dark:border-[#EF4444]/35 text-xs text-[#A63A24] dark:text-[#FCA5A5] space-y-2.5">
          <p className="font-medium">
            {seedError || integrationStatus?.supabaseHealthError}
          </p>
          {(seedError?.toLowerCase().includes('permission denied') ||
            integrationStatus?.supabaseHealthError?.toLowerCase().includes('permission denied')) && (
            <div className="space-y-2 pt-1">
              <p className="text-[11px] opacity-90">{t.gis.permissionHint}</p>
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 p-2.5 rounded-lg bg-white dark:bg-[#000000] border border-[#A63A24]/20 dark:border-white/[0.11]">
                <pre className="font-mono text-[11px] whitespace-pre-wrap text-[#121417] dark:text-[#F9FAFB]">
                  {GRANT_SQL_FIX}
                </pre>
                <button
                  type="button"
                  onClick={() => {
                    navigator.clipboard?.writeText(GRANT_SQL_FIX);
                    setCopiedGrantSql(true);
                    window.setTimeout(() => setCopiedGrantSql(false), 2000);
                  }}
                  className="dark-btn-glow inline-flex items-center gap-1.5 shrink-0 px-3 py-1.5 rounded-lg bg-[#121417] text-[#FCF6DF] dark:bg-[#EF4444] dark:text-white text-[11px] font-medium hover:opacity-90"
                >
                  {copiedGrantSql ? (
                    <Check className="w-3.5 h-3.5" strokeWidth={1.75} />
                  ) : (
                    <Copy className="w-3.5 h-3.5" strokeWidth={1.75} />
                  )}
                  <span>{copiedGrantSql ? t.gis.copiedSql : t.gis.copySqlFix}</span>
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      {/* GIS Map + Taluka Inspector */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch">
        <div className="animate-fade-lift lg:col-span-8 rounded-2xl border border-[#1E2229]/12 dark:border-white/[0.11] bg-[#FFFDF5] dark:bg-[#09090B] shadow-sm dark:shadow-none overflow-hidden flex flex-col">
          <div className="px-4 sm:px-5 py-3.5 border-b border-[#1E2229]/10 dark:border-white/[0.09] bg-[#FAF4E0]/75 dark:bg-[#111111] flex flex-wrap items-center justify-between gap-2.5 sm:gap-3">
            <div className="flex items-center gap-2">
              <MapPin className="w-4 h-4 text-[#16794C] dark:text-[#34D399] shrink-0" strokeWidth={1.75} />
              <span className="font-display text-sm font-semibold text-[#121417] dark:text-[#F9FAFB]">
                {t.gis.mapTitle}
              </span>
            </div>
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 text-[11px] text-[#1E2229]/75 dark:text-[#D1D5DB]">
              <span className="inline-flex items-center gap-1.5">
                <span className="w-2.5 h-2.5 rounded-xs bg-[#B84A32]" />
                {t.gis.legendSlaRisk}
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="w-2.5 h-2.5 rounded-xs bg-[#C6882B]" />
                {t.gis.legendHighLoad}
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="w-2.5 h-2.5 rounded-xs bg-[#5B3E8C]" />
                {t.gis.legendIdentityMasked}
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="w-2.5 h-2.5 rounded-xs bg-[#4D7C5D]" />
                {t.gis.legendNominal}
              </span>
              <span className="inline-flex items-center gap-1.5 text-[#C2410C] dark:text-[#FFB700] font-medium">
                <span className="w-3 h-3 rounded-full border-2 border-dashed border-[#FF4D2E] bg-[#FF9933]/25" />
                Recurring Hotspot
              </span>
              <span className="inline-flex items-center gap-1.5 text-[#0E7490] dark:text-[#67E8F9] font-medium">
                <span className="w-3 h-3 rounded-full border-2 border-[#06B6D4] bg-[#38BDF8]/25" />
                48h Cluster
              </span>
              <label className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border border-[#1E2229]/15 dark:border-white/[0.14] bg-white dark:bg-[#000000] text-[#121417] dark:text-[#F9FAFB] font-semibold cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={showHotspots}
                  onChange={(e) => setShowHotspots(e.target.checked)}
                  className="accent-[#FF9933] w-3.5 h-3.5 rounded"
                />
                <Flame className="w-3.5 h-3.5 text-[#EA580C] dark:text-[#FF9933]" strokeWidth={2} />
                <span>Show Hotspots</span>
              </label>
            </div>
          </div>

          <div className="w-full h-[300px] sm:h-[440px] lg:h-[480px] relative z-0">
            <MapContainer
              center={NANDED_DISTRICT_CENTER}
              zoom={9}
              scrollWheelZoom={true}
              className="w-full h-full z-0"
            >
              <MapController center={mapView.center} zoom={mapView.zoom} nonce={mapView.nonce} />
              <TileLayer
                url={tileUrl}
                maxZoom={19}
                attribution="&copy; OpenStreetMap contributors"
              />

              {NANDED_TALUKAS.map((name) => {
                const meta = talukas[name];
                if (!meta) return null;
                const stat = talukaStats[name];
                const isSelected = selectedTaluka === name;

                let fillColor = '#4D7C5D';
                if (stat.breached > 0) {
                  fillColor = '#B84A32';
                } else if (stat.active >= 2) {
                  fillColor = '#C6882B';
                } else if (stat.active === 1 || stat.masked > 0) {
                  fillColor = '#6B5B95';
                }

                return (
                  <Polygon
                    key={name}
                    positions={meta.bounds}
                    pathOptions={{
                      color: isSelected
                        ? theme === 'dark'
                          ? '#F8F7F4'
                          : '#121417'
                        : fillColor,
                      weight: isSelected ? 2.5 : 1.25,
                      opacity: isSelected ? 0.95 : 0.65,
                      fillColor,
                      fillOpacity: isSelected ? 0.28 : 0.14,
                    }}
                    eventHandlers={{
                      click: () => setSelectedTaluka(name),
                    }}
                  >
                    <Tooltip sticky>
                      <div>
                        <strong>
                          {translateTaluka(meta.name)} ({meta.code})
                        </strong>
                        <br />
                        <span>
                          {stat.active} {t.gis.activeWord} · {stat.breached} {t.gis.slaRiskWord} ·{' '}
                          {stat.resolved} {t.gis.resolvedWord}
                        </span>
                      </div>
                    </Tooltip>
                  </Polygon>
                );
              })}

              {/* Extension 06: Recurring Hotspots & Same-Incident Cluster Overlays */}
              {showHotspots &&
                hotspotOverlays.map((hs) => {
                  const isRecurring = hs.kind === 'RECURRING_HOTSPOT';
                  const ringColor = isRecurring ? '#FF4D2E' : '#06B6D4';
                  const fillColor = isRecurring ? '#F59E0B' : '#38BDF8';
                  return (
                    <React.Fragment key={hs.id}>
                      {/* Outer translucent ring */}
                      <Circle
                        center={[hs.lat, hs.lng]}
                        radius={hs.radiusMeters}
                        pathOptions={{
                          color: ringColor,
                          weight: isRecurring ? 3 : 2.25,
                          opacity: isRecurring ? 0.95 : 0.85,
                          dashArray: isRecurring ? '8 6' : undefined,
                          fillColor,
                          fillOpacity: isRecurring ? 0.22 : 0.18,
                        }}
                      >
                        <Tooltip direction="top" offset={[0, -6]} opacity={0.96}>
                          <div className="space-y-0.5 text-[11px] max-w-[230px]">
                            <div className="font-bold">
                              {isRecurring ? '⚠ Recurring Hotspot' : '◉ Same-Incident Cluster'}:{' '}
                              {hs.locality}
                            </div>
                            <div>
                              {isRecurring
                                ? `${hs.reportCount} repairs across ${hs.windowLabel}`
                                : `${hs.reportCount} reports → ${hs.deduplicatedCount} incident (${hs.windowLabel})`}
                            </div>
                            <div className="opacity-85 leading-snug">{hs.proposedRootCause}</div>
                          </div>
                        </Tooltip>
                        <Popup>
                          <div className="min-w-[220px] space-y-1.5 text-xs">
                            <div
                              className={`font-mono text-[10px] font-bold uppercase ${
                                isRecurring ? 'text-[#C2410C]' : 'text-[#0E7490]'
                              }`}
                            >
                              {isRecurring ? 'Recurring Hotspot (Ext 06)' : 'Same-Incident Cluster (Ext 06)'}
                            </div>
                            <div className="font-semibold text-sm leading-snug">{hs.title}</div>
                            <div className="text-[11px] opacity-80">
                              {hs.locality} · {hs.category}
                            </div>
                            <div className="text-[11px] font-mono">
                              Cases: {hs.caseIds.join(', ')} ({hs.windowLabel})
                            </div>
                            <p className="text-[11px] leading-relaxed">
                              <strong>{isRecurring ? 'Proposed Root Cause:' : 'Deduplication:'}</strong>{' '}
                              {hs.proposedRootCause}
                            </p>
                            <p className="text-[10px] opacity-75 italic">{hs.uncertaintyNote}</p>
                          </div>
                        </Popup>
                      </Circle>

                      {/* Inner beacon ring for visual emphasis */}
                      <Circle
                        center={[hs.lat, hs.lng]}
                        radius={Math.round(hs.radiusMeters * 0.34)}
                        pathOptions={{
                          color: ringColor,
                          weight: 1.5,
                          opacity: 0.75,
                          fillColor: ringColor,
                          fillOpacity: 0.32,
                          interactive: false,
                        }}
                      />
                    </React.Fragment>
                  );
                })}

              {tickets.map((ticket) => {
                const sla = getSlaRemainingInfo(ticket.slaDeadline, ticket.status);
                const resolved = isResolvedStatus(ticket.status);
                const disputed = isDisputedStatus(ticket.status);

                const isMasked = Boolean(ticket.identityMasked || ticket.sensitiveFlag);
                const displayCoord = unstackedCoords[ticket.id];
                const markerLat = displayCoord?.lat ?? ticket.lat;
                const markerLng = displayCoord?.lng ?? ticket.lng;

                const markerColor = isMasked
                  ? '#5B3E8C'
                  : resolved
                  ? '#1E5631'
                  : sla.breached ||
                    sla.hoursDelta < 12 ||
                    disputed ||
                    ticket.status === 'Escalated'
                  ? '#A63A24'
                  : ticket.status === 'Human Review'
                  ? '#5B3E8C'
                  : '#B46E14';

                return (
                  <CircleMarker
                    key={ticket.id}
                    center={[markerLat, markerLng]}
                    radius={isMasked ? 8 : ticket.priority === 'Critical' ? 7.5 : 6.5}
                    pathOptions={{
                      color: isMasked
                        ? '#D5C6F3'
                        : theme === 'dark'
                        ? '#050507'
                        : '#F8F7F4',
                      weight: isMasked ? 2.5 : 2,
                      dashArray: isMasked ? '3 3' : undefined,
                      fillColor: markerColor,
                      fillOpacity: isMasked ? 0.85 : 0.96,
                    }}
                    eventHandlers={{
                      click: () => setSelectedTaluka(ticket.taluka),
                    }}
                  >
                    <Tooltip direction="top" offset={[0, -6]} opacity={0.95}>
                      <span className="font-mono text-[10px]">
                        {ticket.id}
                        {!isMasked && ticket.wardOrVillage ? ` · ${ticket.wardOrVillage}` : ''}
                      </span>
                    </Tooltip>
                    <Popup>
                      <div className="min-w-[205px] space-y-1 text-xs">
                        <div className="font-mono text-[11px] opacity-80">
                          {ticket.id} · {translateStatus(ticket.status)}
                        </div>
                        <div className="font-semibold leading-snug">{ticket.title}</div>
                        {isMasked ? (
                          <div className="text-[11px] text-[#5B3E8C] font-medium">
                            {t.gis.privacyMaskedPopup} — {translateTaluka(ticket.taluka)}
                          </div>
                        ) : (
                          <>
                            <div className="text-[11px] opacity-75">
                              {translateTaluka(ticket.taluka)} — {ticket.wardOrVillage}
                            </div>
                            <div className="font-mono text-[10px] text-[#1E5631] tabular-nums">
                              {formatCoordinates(markerLat, markerLng)}
                            </div>
                            {displayCoord?.wasSpread && displayCoord.spreadReason && (
                              <div className="text-[10px] opacity-65 italic">
                                {displayCoord.spreadReason}
                              </div>
                            )}
                          </>
                        )}
                      </div>
                    </Popup>
                  </CircleMarker>
                );
              })}
            </MapContainer>
          </div>

          <div className="p-2.5 sm:p-3 border-t border-[#1E2229]/10 dark:border-white/[0.09] bg-[#FAF4E0]/75 dark:bg-[#111111] flex flex-nowrap sm:flex-wrap gap-1.5 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
            {NANDED_TALUKAS.map((name) => {
              const stat = talukaStats[name];
              const active = selectedTaluka === name;
              return (
                <button
                  key={name}
                  type="button"
                  onClick={() => handleFocusTaluka(name)}
                  className={`dark-btn-glow shrink-0 max-w-full inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-medium transition-colors whitespace-nowrap ${
                    active
                      ? 'bg-[#121417] text-[#FCF6DF] dark:bg-[#FF9933] dark:text-[#000000]'
                      : 'bg-white dark:bg-[#000000] text-[#1E2229]/85 dark:text-[#D1D5DB] border border-[#1E2229]/12 dark:border-white/[0.12] hover:bg-[#FAF4E0] dark:hover:bg-[#18181B]'
                  }`}
                >
                  <span className="truncate max-w-[165px]">{translateTaluka(name)}</span>
                  <span className="font-mono tabular-nums opacity-70 shrink-0">({stat.total})</span>
                </button>
              );
            })}
          </div>
        </div>

        <div className="animate-fade-lift lg:col-span-4 rounded-2xl border border-[#1E2229]/12 dark:border-white/[0.11] bg-[#FFFDF5] dark:bg-[#09090B] shadow-sm dark:shadow-none p-5 sm:p-6 flex flex-col justify-between space-y-5">
          {selectedMeta && (
            <div className="space-y-4">
              <div className="pb-4 border-b border-[#1E2229]/10 dark:border-white/[0.09]">
                <div className="text-xs font-mono tabular-nums text-[#1E2229]/65 dark:text-[#9CA3AF]">
                  {selectedMeta.code} · {selectedMeta.lat.toFixed(3)}°N,{' '}
                  {selectedMeta.lng.toFixed(3)}°E
                </div>
                <h2 className="mt-1 font-display text-2xl font-bold text-[#121417] dark:text-[#F9FAFB]">
                  {translateTaluka(selectedMeta.name)} {t.gis.talukaSuffix}
                </h2>
              </div>

              <div className="space-y-2.5 text-xs">
                <div className="flex items-center justify-between gap-3">
                  <span className="inline-flex items-center gap-1.5 shrink-0 text-[#1E2229]/75 dark:text-[#9CA3AF]">
                    <Shield className="w-3.5 h-3.5" strokeWidth={1.75} />
                    {t.gis.nodalOfficer}
                  </span>
                  <span className="font-medium text-right text-[#121417] dark:text-[#F9FAFB] break-words min-w-0">
                    {selectedMeta.nodalOfficer}
                  </span>
                </div>
                <div className="flex items-center justify-between gap-3">
                  <span className="inline-flex items-center gap-1.5 shrink-0 text-[#1E2229]/75 dark:text-[#9CA3AF]">
                    <Users className="w-3.5 h-3.5" strokeWidth={1.75} />
                    {t.gis.censusPopulation}
                  </span>
                  <span className="font-mono tabular-nums font-medium text-right text-[#121417] dark:text-[#F9FAFB]">
                    {selectedMeta.population}
                  </span>
                </div>
              </div>

              <div className="grid grid-cols-3 gap-2 pt-2">
                <div className="p-2.5 sm:p-3 rounded-xl bg-white dark:bg-[#111111] border border-[#1E2229]/12 dark:border-white/[0.11]">
                  <div className="text-[11px] text-[#1E2229]/65 dark:text-[#9CA3AF]">
                    {t.gis.activeBox}
                  </div>
                  <div className="text-lg font-display font-bold tabular-nums text-[#121417] dark:text-[#FFB700]">
                    {talukaStats[selectedTaluka].active}
                  </div>
                </div>
                <div className="p-2.5 sm:p-3 rounded-xl bg-[#FEF2F2] dark:bg-[#111111] border border-[#A63A24]/20 dark:border-[#EF4444]/30">
                  <div className="text-[11px] text-[#A63A24] dark:text-[#FCA5A5]">
                    {t.gis.riskSlaBox}
                  </div>
                  <div className="text-lg font-display font-bold tabular-nums text-[#A63A24] dark:text-[#FCA5A5]">
                    {talukaStats[selectedTaluka].breached}
                  </div>
                </div>
                <div className="p-2.5 sm:p-3 rounded-xl bg-[#ECFDF5] dark:bg-[#111111] border border-[#16794C]/20 dark:border-[#10B981]/30">
                  <div className="text-[11px] text-[#16794C] dark:text-[#34D399]">
                    {t.gis.resolvedBox}
                  </div>
                  <div className="text-lg font-display font-bold tabular-nums text-[#16794C] dark:text-[#34D399]">
                    {talukaStats[selectedTaluka].resolved}
                  </div>
                </div>
              </div>

              <div className="space-y-2 pt-2">
                <h3 className="text-xs font-semibold text-[#121417] dark:text-[#F9FAFB]">
                  {t.gis.talukaIncidents} ({selectedTalukaTickets.length})
                </h3>
                <div className="divide-y divide-[#1E2229]/10 dark:divide-white/[0.08] max-h-[260px] overflow-y-auto pr-1">
                  {selectedTalukaTickets.length === 0 ? (
                    <p className="py-4 text-xs text-[#1E2229]/65 dark:text-[#9CA3AF]">
                      {t.gis.noTalukaGrievances} {translateTaluka(selectedTaluka)}.
                    </p>
                  ) : (
                    selectedTalukaTickets.map((tk) => {
                      const tkMasked = Boolean(tk.identityMasked || tk.sensitiveFlag);
                      return (
                        <button
                          key={tk.id}
                          type="button"
                          onClick={() => {
                            if (!tkMasked) {
                              const pos = unstackedCoords[tk.id];
                              setMapView((prev) => ({
                                center: [pos?.lat ?? tk.lat, pos?.lng ?? tk.lng],
                                zoom: 13,
                                nonce: prev.nonce + 1,
                              }));
                            }
                          }}
                          className="w-full text-left p-2.5 my-0.5 text-xs space-y-1 hover:bg-[#FAF4E0]/60 dark:hover:bg-[#111111] rounded-lg transition-colors"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-mono text-[#121417] dark:text-[#F9FAFB] inline-flex items-center gap-1">
                              {tkMasked && (
                                <Shield className="w-3 h-3 text-[#5B3E8C] dark:text-[#FFB700]" strokeWidth={1.75} />
                              )}
                              {tk.id}
                            </span>
                            <span className={`font-medium ${getStatusTextStyle(tk.status)}`}>
                              {translateStatus(tk.status)}
                            </span>
                          </div>
                          <p
                            title={tk.title}
                            className="font-medium leading-snug text-[#121417] dark:text-[#F9FAFB] line-clamp-2"
                          >
                            {tk.title}
                          </p>
                          <p className="text-[11px] leading-snug text-[#1E2229]/65 dark:text-[#9CA3AF] truncate">
                            {tkMasked
                              ? `${translateTaluka(tk.taluka)} (${t.officer.privacyZoneMasked})`
                              : tk.wardOrVillage}{' '}
                            · {translateDepartment(String(tk.department))}
                          </p>
                          {!tkMasked && (
                            <p className="font-mono text-[10px] text-[#16794C] dark:text-[#34D399] tabular-nums">
                              {formatCoordinates(tk.lat, tk.lng)}
                            </p>
                          )}
                        </button>
                      );
                    })
                  )}
                </div>
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Live Audit Log Table */}
      <div className="animate-fade-lift rounded-2xl border border-[#1E2229]/12 dark:border-white/[0.11] bg-[#FFFDF5] dark:bg-[#09090B] shadow-sm dark:shadow-none overflow-hidden">
        <div className="p-4 sm:px-6 sm:py-4 border-b border-[#1E2229]/10 dark:border-white/[0.09] bg-[#FAF4E0]/75 dark:bg-[#111111] space-y-3.5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-start sm:items-center gap-2.5 min-w-0">
              <Database className="w-4 h-4 text-[#5B3E8C] dark:text-[#FF9933] shrink-0 mt-0.5 sm:mt-0" strokeWidth={1.75} />
              <div className="min-w-0">
                <h2 className="font-display text-lg font-semibold text-[#121417] dark:text-[#F9FAFB]">
                  {t.gis.auditTitle}
                </h2>
                <p className="text-xs text-[#1E2229]/70 dark:text-[#9CA3AF]">
                  {t.gis.auditSubtitle}
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2 shrink-0">
              {isAuditExpanded && filteredAudits.length > 5 && (
                <button
                  type="button"
                  onClick={() => setShowAllAudits((prev) => !prev)}
                  className="dark-btn-glow inline-flex items-center gap-1.5 min-h-[36px] px-3 rounded-lg border border-[#1E2229]/15 dark:border-white/[0.14] bg-white dark:bg-[#000000] text-xs font-medium text-[#121417] dark:text-[#FFB700] hover:bg-[#FAF4E0] dark:hover:bg-[#18181B] transition-colors whitespace-nowrap"
                >
                  <span>
                    {showAllAudits
                      ? 'Show top 5'
                      : `Show all (${filteredAudits.length})`}
                  </span>
                </button>
              )}

              <button
                type="button"
                aria-expanded={isAuditExpanded}
                onClick={() => setIsAuditExpanded((prev) => !prev)}
                className="dark-btn-glow inline-flex items-center gap-1.5 min-h-[36px] px-3.5 rounded-lg bg-[#121417] text-[#FCF6DF] dark:bg-[#FF9933] dark:hover:bg-[#FF8C00] dark:text-[#000000] text-xs font-semibold transition-colors whitespace-nowrap"
              >
                {isAuditExpanded ? (
                  <>
                    <ChevronUp className="w-3.5 h-3.5" strokeWidth={2.2} />
                    <span>Collapse Ledger</span>
                  </>
                ) : (
                  <>
                    <ChevronDown className="w-3.5 h-3.5" strokeWidth={2.2} />
                    <span>Expand Ledger ({filteredAudits.length})</span>
                  </>
                )}
              </button>
            </div>
          </div>

          {isAuditExpanded && (
            <div className="flex flex-col sm:flex-row sm:flex-wrap items-stretch sm:items-center gap-2.5 w-full">
              <div className="relative w-full sm:w-60">
                <Search
                  className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-[#1E2229]/45 dark:text-[#9CA3AF]"
                  strokeWidth={1.75}
                />
                <input
                  type="text"
                  value={auditSearch}
                  onChange={(e) => setAuditSearch(e.target.value)}
                  placeholder={t.gis.filterAuditPlaceholder}
                  className="w-full min-h-[38px] pl-9 pr-3 rounded-lg bg-white dark:bg-[#000000] border border-[#1E2229]/15 dark:border-white/[0.14] text-xs text-[#121417] dark:text-[#F9FAFB] focus:outline-none focus:border-[#1E2229]/35 dark:focus:border-[#FF9933]/60"
                />
              </div>

              <div className="flex flex-wrap gap-1 p-1 rounded-lg bg-white dark:bg-[#000000] border border-[#1E2229]/15 dark:border-white/[0.12] w-full sm:w-auto">
                {(['ALL', 'AI_SYSTEM', 'HUMAN_OFFICER', 'CITIZEN', 'OFFICER_CMD'] as const).map(
                  (actor) => (
                    <button
                      key={actor}
                      type="button"
                      onClick={() => setActorFilter(actor)}
                      className={`px-2.5 py-1 rounded-md text-[11px] sm:text-xs font-medium transition-colors whitespace-nowrap ${
                        actorFilter === actor
                          ? 'bg-[#121417] text-[#FCF6DF] dark:bg-[#FF9933] dark:text-[#000000] shadow-xs'
                          : 'text-[#1E2229]/70 dark:text-[#D1D5DB] hover:text-[#121417] dark:hover:text-[#F9FAFB]'
                      }`}
                    >
                      {actor === 'ALL' ? t.gis.allActors : actor}
                    </button>
                  )
                )}
              </div>
            </div>
          )}
        </div>

        {isAuditExpanded && (
        <div className="p-4 sm:p-6">
          {/* Mobile / Android Card List for Audit Trail (no cropping or horizontal scroll) */}
          <div className="md:hidden space-y-3">
            {visibleAudits.map((entry) => (
              <div
                key={entry.id}
                className="rounded-xl bg-white dark:bg-[#111111] border border-[#1E2229]/12 dark:border-white/[0.11] p-3.5 space-y-2 text-xs"
              >
                <div className="flex items-center justify-between gap-2">
                  <div
                    className={`inline-flex items-center gap-1.5 font-mono text-[11px] ${
                      entry.actor === 'AI_SYSTEM'
                        ? 'text-[#5B3E8C] dark:text-[#FFB700] font-medium'
                        : entry.actor === 'HUMAN_OFFICER'
                        ? 'text-[#16794C] dark:text-[#34D399] font-medium'
                        : entry.actor === 'CITIZEN'
                        ? 'text-[#A63A24] dark:text-[#FCA5A5] font-medium'
                        : 'text-[#121417] dark:text-[#F9FAFB] font-medium'
                    }`}
                  >
                    {entry.actor === 'AI_SYSTEM' && (
                      <Bot className="w-3.5 h-3.5 shrink-0" strokeWidth={1.75} />
                    )}
                    {entry.actor === 'HUMAN_OFFICER' && (
                      <UserCheck className="w-3.5 h-3.5 shrink-0" strokeWidth={1.75} />
                    )}
                    <span>{entry.actor}</span>
                  </div>
                  <span className="font-mono text-[11px] tabular-nums text-[#1E2229]/60 dark:text-[#9CA3AF] shrink-0">
                    {formatClockTime(entry.timestamp)}
                  </span>
                </div>

                <div className="space-y-0.5 min-w-0">
                  <div className="font-mono text-xs font-semibold text-[#121417] dark:text-[#F9FAFB] break-words">
                    {entry.action}
                  </div>
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] font-mono text-[#1E2229]/65 dark:text-[#9CA3AF]">
                    <span className="break-words">
                      {entry.ticketId || t.gis.districtTarget}
                      {entry.taluka ? ` · ${translateTaluka(entry.taluka)}` : ''}
                    </span>
                    {entry.policyRuleApplied && (
                      <span className="break-words opacity-80">· {entry.policyRuleApplied}</span>
                    )}
                    {entry.model && <span className="opacity-80">· {entry.model}</span>}
                  </div>
                </div>

                {(entry.reasoning || entry.details) && (
                  <p className="text-xs leading-relaxed text-[#1E2229]/85 dark:text-[#D1D5DB] break-words">
                    {entry.reasoning || entry.details}
                  </p>
                )}

                {(entry.confidence !== undefined || entry.latencyMs || entry.langfuseTraceUrl) && (
                  <div className="pt-2 border-t border-[#1E2229]/10 dark:border-white/[0.08] flex items-center justify-between gap-2 font-mono text-[11px] text-[#1E2229]/70 dark:text-[#9CA3AF] tabular-nums">
                    <span>
                      {entry.confidence !== undefined
                        ? `${t.gis.traceConfidenceLabel} ${Math.round(entry.confidence * 100)}%`
                        : entry.latencyMs
                        ? `${t.gis.traceLatencyLabel} ${entry.latencyMs}ms`
                        : '—'}
                    </span>
                    {entry.langfuseTraceUrl && (
                      <a
                        href={entry.langfuseTraceUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 text-[#5B3E8C] dark:text-[#FFB700] underline"
                      >
                        Langfuse <ExternalLink className="w-3 h-3" strokeWidth={1.75} />
                      </a>
                    )}
                  </div>
                )}
              </div>
            ))}

            {filteredAudits.length === 0 && (
              <div className="rounded-xl bg-white dark:bg-[#111111] border border-[#1E2229]/12 dark:border-white/[0.11] py-8 px-4 text-center text-xs text-[#1E2229]/60 dark:text-[#9CA3AF]">
                {t.gis.noAuditRecords}
              </div>
            )}
          </div>

          {/* Desktop & Tablet Full Audit Table */}
          <div className="hidden md:block overflow-x-auto rounded-xl bg-white dark:bg-[#111111] border border-[#1E2229]/12 dark:border-white/[0.11] px-4">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-[#1E2229]/12 dark:border-white/[0.11] text-[11px] font-medium text-[#1E2229]/65 dark:text-[#9CA3AF]">
                  <th className="py-3 pr-4">{t.gis.colTime}</th>
                  <th className="py-3 pr-4">{t.gis.colActorModel}</th>
                  <th className="py-3 pr-4">{t.gis.colActionRule}</th>
                  <th className="py-3 pr-4">{t.gis.colTarget}</th>
                  <th className="py-3 pr-4">{t.gis.colReasoning}</th>
                  <th className="py-3 text-right">{t.gis.colTraceConf}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#1E2229]/8 dark:divide-white/[0.08] text-xs">
                {visibleAudits.map((entry) => (
                  <tr key={entry.id} className="hover:bg-[#FAF4E0]/55 dark:hover:bg-white/[0.03] transition-colors">
                    <td className="py-3 pr-4 font-mono tabular-nums whitespace-nowrap text-[#1E2229]/65 dark:text-[#9CA3AF]">
                      {formatClockTime(entry.timestamp)}
                    </td>
                    <td className="py-3 pr-4 whitespace-nowrap font-mono">
                      <div
                        className={`inline-flex items-center gap-1.5 ${
                          entry.actor === 'AI_SYSTEM'
                            ? 'text-[#5B3E8C] dark:text-[#FFB700] font-medium'
                            : entry.actor === 'HUMAN_OFFICER'
                            ? 'text-[#16794C] dark:text-[#34D399] font-medium'
                            : entry.actor === 'CITIZEN'
                            ? 'text-[#A63A24] dark:text-[#FCA5A5] font-medium'
                            : 'text-[#121417] dark:text-[#F9FAFB]'
                        }`}
                      >
                        {entry.actor === 'AI_SYSTEM' && (
                          <Bot className="w-3.5 h-3.5" strokeWidth={1.75} />
                        )}
                        {entry.actor === 'HUMAN_OFFICER' && (
                          <UserCheck className="w-3.5 h-3.5" strokeWidth={1.75} />
                        )}
                        {entry.actor}
                      </div>
                      {entry.model && (
                        <div className="text-[11px] opacity-60">{entry.model}</div>
                      )}
                    </td>
                    <td className="py-3 pr-4 font-mono text-[#121417] dark:text-[#F9FAFB]">
                      <div>{entry.action}</div>
                      {entry.policyRuleApplied && (
                        <div className="text-[11px] opacity-65">{entry.policyRuleApplied}</div>
                      )}
                    </td>
                    <td className="py-3 pr-4 whitespace-nowrap text-[#1E2229]/75 dark:text-[#D1D5DB]">
                      {entry.ticketId || t.gis.districtTarget}
                      {entry.taluka ? ` · ${translateTaluka(entry.taluka)}` : ''}
                    </td>
                    <td className="py-3 pr-4 text-[#1E2229]/80 dark:text-[#D1D5DB] max-w-md break-words">
                      {entry.reasoning || entry.details}
                    </td>
                    <td className="py-3 text-right font-mono tabular-nums whitespace-nowrap text-[#1E2229]/70 dark:text-[#9CA3AF]">
                      <div>
                        {entry.confidence !== undefined
                          ? `${t.gis.traceConfidenceLabel} ${Math.round(entry.confidence * 100)}%`
                          : entry.latencyMs
                          ? `${t.gis.traceLatencyLabel} ${entry.latencyMs}ms`
                          : '—'}
                      </div>
                      {entry.langfuseTraceUrl && (
                        <a
                          href={entry.langfuseTraceUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1 text-[11px] text-[#5B3E8C] dark:text-[#FFB700] underline"
                        >
                          Langfuse <ExternalLink className="w-3 h-3" strokeWidth={1.75} />
                        </a>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            {filteredAudits.length === 0 && (
              <div className="py-8 text-center text-xs text-[#1E2229]/60 dark:text-[#9CA3AF]">
                {t.gis.noAuditRecords}
              </div>
            )}
          </div>

          {filteredAudits.length > 5 && (
            <div className="mt-4 pt-3 border-t border-[#1E2229]/10 dark:border-white/[0.08] flex flex-wrap items-center gap-3 md:pr-44 text-xs">
              <span className="font-mono tabular-nums text-[#1E2229]/65 dark:text-[#9CA3AF]">
                Showing {visibleAudits.length} of {filteredAudits.length} entries
              </span>
              <button
                type="button"
                onClick={() => setShowAllAudits((prev) => !prev)}
                className="dark-btn-glow inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg border border-[#1E2229]/15 dark:border-white/[0.14] bg-white dark:bg-[#000000] text-[#121417] dark:text-[#FF9933] font-semibold hover:bg-[#FAF4E0] dark:hover:bg-[#18181B] transition-colors whitespace-nowrap"
              >
                {showAllAudits ? (
                  <>
                    <ChevronUp className="w-3.5 h-3.5" strokeWidth={2} />
                    <span>Show top 5</span>
                  </>
                ) : (
                  <>
                    <ChevronDown className="w-3.5 h-3.5" strokeWidth={2} />
                    <span>Show all {filteredAudits.length} entries</span>
                  </>
                )}
              </button>
            </div>
          )}
        </div>
        )}
      </div>

      {/* Extension 06 — Self-contained Recurring Hotspots & Root Cause Analysis */}
      <HotspotAnalysisDemoCard tickets={tickets} />
    </section>
  );
};
