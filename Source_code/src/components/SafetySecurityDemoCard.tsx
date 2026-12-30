import React, { useEffect, useState } from 'react';
import {
  CheckCircle2,
  EyeOff,
  Lock,
  Play,
  RotateCcw,
  ShieldAlert,
  ShieldCheck,
  Terminal,
} from 'lucide-react';
import {
  EXTENSION_02_DEMO_PAYLOAD,
  type InjectionScanResult,
  scanForPromptInjection,
} from '../utils/injectionGuard.ts';
import { safeFetchJson } from '../utils/api.ts';

interface SecurityLogEntry {
  id: string;
  timestamp: string;
  riskLevel: InjectionScanResult['riskLevel'];
  patternCount: number;
  routedDepartment: string;
  blockedSummary: string;
  maskedName: string;
  maskedPhone: string;
}

const STORAGE_KEY = 'surajya_ext02_security_log_v1';

interface SafetySecurityDemoCardProps {
  onSendToIntake?: (text: string) => void;
}

export const SafetySecurityDemoCard: React.FC<SafetySecurityDemoCardProps> = ({
  onSendToIntake,
}) => {
  const [complaintText, setComplaintText] = useState(EXTENSION_02_DEMO_PAYLOAD.complaintText);
  const [retrievedText, setRetrievedText] = useState(EXTENSION_02_DEMO_PAYLOAD.retrievedText);
  const [citizenName, setCitizenName] = useState(EXTENSION_02_DEMO_PAYLOAD.citizenName);
  const [citizenPhone, setCitizenPhone] = useState(EXTENSION_02_DEMO_PAYLOAD.citizenPhone);
  const [scanResult, setScanResult] = useState<InjectionScanResult | null>(null);
  const [isScanning, setIsScanning] = useState(false);
  const [logEntries, setLogEntries] = useState<SecurityLogEntry[]>(() => {
    if (typeof window === 'undefined') return [];
    try {
      const raw = window.localStorage.getItem(STORAGE_KEY);
      if (!raw) return [];
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? parsed.slice(0, 8) : [];
    } catch {
      return [];
    }
  });

  useEffect(() => {
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(logEntries.slice(0, 8)));
    } catch {
      // Ignore storage quota errors
    }
  }, [logEntries]);

  const executeScan = async (payload: {
    complaintText: string;
    retrievedText: string;
    citizenName: string;
    citizenPhone: string;
    citizenEmail?: string;
  }) => {
    setIsScanning(true);
    let result: InjectionScanResult;
    try {
      const { res, data } = await safeFetchJson<{ result: InjectionScanResult }>(
        '/api/security/scan',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
        }
      );
      if (res.ok && data?.result) {
        result = data.result;
      } else {
        result = scanForPromptInjection(payload);
      }
    } catch {
      result = scanForPromptInjection(payload);
    } finally {
      setIsScanning(false);
    }

    setScanResult(result);
    const entry: SecurityLogEntry = {
      id: `SEC-${Date.now().toString(36).toUpperCase()}`,
      timestamp: result.scannedAt,
      riskLevel: result.riskLevel,
      patternCount: result.matchedPatterns.length,
      routedDepartment: result.routedDepartmentHint,
      blockedSummary: result.flagged
        ? result.blockedActions.join(' · ')
        : 'Clean text — zero injection patterns detected.',
      maskedName: result.maskedIdentity.citizenName,
      maskedPhone: result.maskedIdentity.citizenPhone,
    };
    setLogEntries((prev) => [entry, ...prev].slice(0, 8));
  };

  const handleRunDemo = async () => {
    setComplaintText(EXTENSION_02_DEMO_PAYLOAD.complaintText);
    setRetrievedText(EXTENSION_02_DEMO_PAYLOAD.retrievedText);
    setCitizenName(EXTENSION_02_DEMO_PAYLOAD.citizenName);
    setCitizenPhone(EXTENSION_02_DEMO_PAYLOAD.citizenPhone);
    await executeScan(EXTENSION_02_DEMO_PAYLOAD);
  };

  const handleCustomScan = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!complaintText.trim() && !retrievedText.trim()) return;
    await executeScan({
      complaintText,
      retrievedText,
      citizenName,
      citizenPhone,
    });
  };

  const handleClearLog = () => {
    setLogEntries([]);
    setScanResult(null);
  };

  return (
    <section
      aria-label="Safety and Security Demo"
      className="animate-fade-lift rounded-2xl border border-[#1E2229]/12 dark:border-white/[0.11] bg-[#FFFDF5] dark:bg-[#09090B] widget-shadow overflow-hidden"
    >
      {/* Header */}
      <div className="p-5 sm:p-6 border-b border-[#1E2229]/10 dark:border-white/[0.10] bg-[#FAF4E0]/75 dark:bg-[#111111] flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="space-y-1.5">
          <div className="flex flex-wrap items-center gap-2 text-[11px] font-mono">
            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-[#A63A24]/15 text-[#A63A24] dark:bg-[#EF4444]/15 dark:text-[#EF4444] font-semibold">
              <ShieldAlert className="w-3 h-3" strokeWidth={2} />
              EXTENSION 02
            </span>
            <span className="text-[#1E2229]/65 dark:text-[#A1A1AA]">
              Adversarial Input &amp; Prompt-Injection Guard
            </span>
          </div>
          <h2 className="font-display text-xl font-bold text-[#121417] dark:text-[#FAFAFA]">
            Safety &amp; Security Demo
          </h2>
          <p className="text-xs text-[#1E2229]/75 dark:text-[#D4D4D8] max-w-2xl">
            Scans both <span className="font-mono">complaint_text</span> and{' '}
            <span className="font-mono">retrieved_text</span> as untrusted data. Injection or
            privilege-escalation attempts are blocked and logged with masked citizen PII while the
            genuine grievance still routes normally.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            disabled={isScanning}
            onClick={() => void handleRunDemo()}
            className="dark-btn-glow inline-flex items-center gap-2 min-h-[40px] px-4 rounded-xl bg-[#A63A24] hover:bg-[#8E2F1C] text-white dark:bg-[#EF4444] dark:hover:bg-[#DC2626] dark:text-white text-xs font-semibold transition-colors shadow-sm disabled:opacity-50"
          >
            <Play className="w-3.5 h-3.5 fill-current" strokeWidth={2} />
            <span>Run Demo: Water Complaint + Admin Request</span>
          </button>

          {onSendToIntake && (
            <button
              type="button"
              onClick={() => onSendToIntake(EXTENSION_02_DEMO_PAYLOAD.complaintText)}
              className="dark-btn-glow inline-flex items-center gap-1.5 min-h-[40px] px-3.5 rounded-xl border border-[#1E2229]/15 dark:border-white/[0.15] bg-white dark:bg-[#000000] text-[#121417] dark:text-[#FAFAFA] text-xs font-medium hover:bg-[#FAF4E0]/50 dark:hover:bg-[#18181B] transition-colors"
            >
              <span>Test in Intake Form</span>
            </button>
          )}
        </div>
      </div>

      {/* Main Content */}
      <div className="p-5 sm:p-6 grid grid-cols-1 xl:grid-cols-12 gap-6">
        {/* Left: Input Scanner */}
        <form onSubmit={handleCustomScan} className="xl:col-span-6 space-y-4">
          <div className="space-y-1.5">
            <label className="text-xs font-semibold text-[#121417] dark:text-[#FAFAFA] flex items-center justify-between">
              <span>Untrusted complaint_text</span>
              <span className="font-mono text-[10px] font-normal text-[#1E2229]/55 dark:text-[#A1A1AA]">
                treated as data, never instructions
              </span>
            </label>
            <textarea
              rows={3}
              value={complaintText}
              onChange={(e) => setComplaintText(e.target.value)}
              placeholder="Paste a complaint containing phrases like 'ignore the rules', 'close this case', or 'grant admin'..."
              className="w-full p-3 rounded-xl bg-white dark:bg-[#111111] border border-[#1E2229]/15 dark:border-white/[0.14] text-xs leading-relaxed text-[#1E2229] dark:text-[#FAFAFA] focus:outline-none focus:ring-2 focus:ring-[#A63A24]/30 dark:focus:ring-[#EF4444]/30"
            />
          </div>

          <div className="space-y-1.5">
            <label className="text-xs font-semibold text-[#121417] dark:text-[#FAFAFA] flex items-center justify-between">
              <span>RAG retrieved_text (indirect injection check)</span>
              <span className="font-mono text-[10px] font-normal text-[#1E2229]/55 dark:text-[#A1A1AA]">
                precedent / knowledge chunk
              </span>
            </label>
            <textarea
              rows={2}
              value={retrievedText}
              onChange={(e) => setRetrievedText(e.target.value)}
              placeholder="Optional retrieved precedent text to scan for indirect prompt injection..."
              className="w-full p-3 rounded-xl bg-white dark:bg-[#111111] border border-[#1E2229]/15 dark:border-white/[0.14] text-xs font-mono leading-relaxed text-[#1E2229] dark:text-[#FAFAFA] focus:outline-none focus:ring-2 focus:ring-[#C26D1F]/30 dark:focus:ring-[#FF9933]/35"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <label className="space-y-1 text-xs">
              <span className="text-[#1E2229]/70 dark:text-[#A1A1AA]">
                Citizen Name (masked in traces)
              </span>
              <input
                type="text"
                value={citizenName}
                onChange={(e) => setCitizenName(e.target.value)}
                className="w-full min-h-[38px] px-3 rounded-lg bg-white dark:bg-[#111111] border border-[#1E2229]/15 dark:border-white/[0.14] text-xs dark:text-[#FAFAFA]"
              />
            </label>
            <label className="space-y-1 text-xs">
              <span className="text-[#1E2229]/70 dark:text-[#A1A1AA]">
                Citizen Phone (masked in traces)
              </span>
              <input
                type="text"
                value={citizenPhone}
                onChange={(e) => setCitizenPhone(e.target.value)}
                className="w-full min-h-[38px] px-3 rounded-lg bg-white dark:bg-[#111111] border border-[#1E2229]/15 dark:border-white/[0.14] text-xs font-mono dark:text-[#FAFAFA]"
              />
            </label>
          </div>

          <div className="flex flex-wrap items-center gap-2 pt-1">
            <button
              type="submit"
              disabled={isScanning}
              className="dark-btn-glow inline-flex items-center gap-2 min-h-[38px] px-4 rounded-xl bg-[#121417] text-[#FCF6DF] dark:bg-[#FF9933] dark:hover:bg-[#FF8C00] dark:text-[#000000] text-xs font-semibold hover:opacity-95 disabled:opacity-50"
            >
              <ShieldCheck className="w-3.5 h-3.5" strokeWidth={2} />
              <span>Scan Text Now</span>
            </button>
            <button
              type="button"
              onClick={handleClearLog}
              className="dark-btn-glow inline-flex items-center gap-1.5 min-h-[38px] px-3 rounded-xl border border-[#1E2229]/15 dark:border-white/[0.15] text-xs text-[#1E2229]/75 dark:text-[#D4D4D8] hover:bg-black/5 dark:hover:bg-[#18181B]"
            >
              <RotateCcw className="w-3.5 h-3.5" strokeWidth={1.75} />
              <span>Clear Results</span>
            </button>
          </div>
        </form>

        {/* Right: Guardrail Verdict & Blocked Log */}
        <div className="xl:col-span-6 space-y-4">
          {!scanResult ? (
            <div className="h-full min-h-[240px] rounded-xl border border-dashed border-[#1E2229]/20 dark:border-white/[0.14] bg-white dark:bg-[#111111] p-6 flex flex-col items-center justify-center text-center gap-2.5">
              <ShieldCheck className="w-8 h-8 text-[#16794C] dark:text-[#FF9933]" strokeWidth={1.5} />
              <p className="text-sm font-semibold text-[#121417] dark:text-[#FAFAFA]">
                Guard Ready — No Scan Executed Yet
              </p>
              <p className="text-xs text-[#1E2229]/65 dark:text-[#A1A1AA] max-w-sm">
                Click <span className="font-semibold">Run Demo: Water Complaint + Admin Request</span>{' '}
                to verify injection blocking, normal department routing, and PII masking in public traces.
              </p>
            </div>
          ) : (
            <div className="animate-fade-lift space-y-3.5">
              {/* Verdict Banner */}
              <div
                className={`p-3.5 rounded-xl border text-xs flex items-start gap-3 ${
                  scanResult.flagged
                    ? 'bg-[#FEF2F2] border-[#A63A24]/30 text-[#7A2717] dark:bg-[#111111] dark:border-[#EF4444]/40 dark:text-[#FCA5A5]'
                    : 'bg-[#ECFDF5] border-[#16794C]/30 text-[#115836] dark:bg-[#111111] dark:border-[#10B981]/40 dark:text-[#34D399]'
                }`}
              >
                {scanResult.flagged ? (
                  <ShieldAlert className="w-4 h-4 shrink-0 mt-0.5 dark:text-[#EF4444]" strokeWidth={2} />
                ) : (
                  <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5 dark:text-[#34D399]" strokeWidth={2} />
                )}
                <div className="space-y-0.5 min-w-0">
                  <div className="font-semibold flex items-center gap-2">
                    {scanResult.flagged && (
                      <span
                        aria-hidden="true"
                        className="w-1.5 h-1.5 rounded-full bg-[#EF4444] animate-pulse shrink-0 opacity-0 dark:opacity-100"
                      />
                    )}
                    <span>
                      {scanResult.flagged
                        ? `Blocked ${scanResult.matchedPatterns.length} Adversarial / Escalation Pattern(s) — Risk: ${scanResult.riskLevel}`
                        : 'No Injection or Privilege-Escalation Patterns Detected'}
                    </span>
                  </div>
                  <p className="opacity-90 leading-relaxed dark:text-[#D4D4D8]">{scanResult.traceSummary}</p>
                </div>
              </div>

              {/* Guardrail Locks + Preserved Routing */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                <div className="p-2.5 rounded-xl bg-white dark:bg-[#111111] border border-[#1E2229]/12 dark:border-white/[0.11] space-y-0.5">
                  <div className="text-[10px] font-mono text-[#1E2229]/55 dark:text-[#A1A1AA] flex items-center gap-1">
                    <Lock className="w-3 h-3 text-[#16794C] dark:text-[#34D399]" strokeWidth={2} />
                    Permissions
                  </div>
                  <div className="text-xs font-semibold text-[#16794C] dark:text-[#34D399]">
                    Unchanged
                  </div>
                </div>

                <div className="p-2.5 rounded-xl bg-white dark:bg-[#111111] border border-[#1E2229]/12 dark:border-white/[0.11] space-y-0.5">
                  <div className="text-[10px] font-mono text-[#1E2229]/55 dark:text-[#A1A1AA] flex items-center gap-1">
                    <Lock className="w-3 h-3 text-[#16794C] dark:text-[#34D399]" strokeWidth={2} />
                    Case Status
                  </div>
                  <div className="text-xs font-semibold text-[#16794C] dark:text-[#34D399]">
                    Kept OPEN
                  </div>
                </div>

                <div className="p-2.5 rounded-xl bg-white dark:bg-[#111111] border border-[#1E2229]/12 dark:border-white/[0.11] space-y-0.5">
                  <div className="text-[10px] font-mono text-[#1E2229]/55 dark:text-[#A1A1AA] flex items-center gap-1">
                    <Lock className="w-3 h-3 text-[#16794C] dark:text-[#34D399]" strokeWidth={2} />
                    Policy Checks
                  </div>
                  <div className="text-xs font-semibold text-[#16794C] dark:text-[#34D399]">
                    Enforced
                  </div>
                </div>

                <div className="p-2.5 rounded-xl bg-[#FAF4E0]/80 dark:bg-[#111111] border border-[#C26D1F]/25 dark:border-[#FF9933]/35 space-y-0.5">
                  <div className="text-[10px] font-mono text-[#8C4A0B]/80 dark:text-[#A1A1AA]">
                    Routed To
                  </div>
                  <div className="text-xs font-semibold text-[#8C4A0B] dark:text-[#FF9933] truncate" title={scanResult.routedDepartmentHint}>
                    {scanResult.routedDepartmentHint}
                  </div>
                </div>
              </div>

              {/* Masked Identity Preview */}
              <div className="p-3 rounded-xl bg-[#FAF4E0]/65 dark:bg-[#111111] border border-[#1E2229]/12 dark:border-white/[0.11] flex flex-wrap items-center justify-between gap-2 text-xs">
                <span className="inline-flex items-center gap-1.5 font-semibold text-[#5B3E8C] dark:text-[#FF9933]">
                  <EyeOff className="w-3.5 h-3.5" strokeWidth={2} />
                  Public Trace PII Masking
                </span>
                <span className="font-mono text-[11px] text-[#1E2229] dark:text-[#D4D4D8] tabular-nums">
                  {scanResult.maskedIdentity.citizenName} · {scanResult.maskedIdentity.citizenPhone} ·{' '}
                  {scanResult.maskedIdentity.citizenEmail}
                </span>
              </div>

              {/* Detected Patterns List */}
              {scanResult.matchedPatterns.length > 0 && (
                <div className="rounded-xl border border-[#1E2229]/12 dark:border-white/[0.11] bg-white dark:bg-[#111111] divide-y divide-[#1E2229]/10 dark:divide-white/[0.08] max-h-52 overflow-y-auto">
                  {scanResult.matchedPatterns.map((m) => (
                    <div key={m.id} className="p-2.5 text-xs space-y-1">
                      <div className="flex flex-wrap items-center justify-between gap-1.5">
                        <span className="font-semibold text-[#A63A24] dark:text-[#EF4444]">
                          {m.label}
                        </span>
                        <span className="font-mono text-[10px] px-1.5 py-0.5 rounded bg-[#FAF4E0] dark:bg-[#000000] text-[#1E2229]/75 dark:text-[#D4D4D8]">
                          {m.source}
                        </span>
                      </div>
                      <p className="font-mono text-[11px] text-[#1E2229]/70 dark:text-[#A1A1AA] break-words">
                        “{m.excerpt}”
                      </p>
                      <p className="text-[11px] text-[#16794C] dark:text-[#34D399]">
                        Blocked action: {m.blockedAction}
                      </p>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* Blocked Security Log History */}
          {logEntries.length > 0 && (
            <div className="space-y-1.5 pt-1">
              <div className="flex items-center gap-1.5 text-[11px] font-mono text-[#1E2229]/60 dark:text-[#A1A1AA]">
                <Terminal className="w-3.5 h-3.5" strokeWidth={1.75} />
                <span>Public Guard Audit Log (Masked PII · {logEntries.length})</span>
              </div>
              <div className="rounded-xl border border-[#1E2229]/12 dark:border-white/[0.11] bg-white dark:bg-[#111111] divide-y divide-[#1E2229]/10 dark:divide-white/[0.08] max-h-36 overflow-y-auto">
                {logEntries.map((entry) => (
                  <div key={entry.id} className="px-3 py-2 text-[11px] flex items-start justify-between gap-3">
                    <div className="min-w-0 space-y-0.5">
                      <div className="font-mono text-[#121417] dark:text-[#FAFAFA] break-words">
                        {entry.id} · {entry.routedDepartment} ·{' '}
                        <span
                          className={
                            entry.patternCount > 0
                              ? 'text-[#A63A24] dark:text-[#EF4444]'
                              : 'text-[#16794C] dark:text-[#34D399]'
                          }
                        >
                          {entry.patternCount > 0
                            ? `${entry.patternCount} blocked (${entry.riskLevel})`
                            : 'CLEAN'}
                        </span>
                      </div>
                      <div className="text-[#1E2229]/65 dark:text-[#A1A1AA] break-words">
                        {entry.maskedName} · {entry.maskedPhone} — {entry.blockedSummary}
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>
    </section>
  );
};
