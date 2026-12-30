import React, { useRef, useState } from 'react';
import {
  AlertTriangle,
  Camera,
  CheckCircle2,
  Clock,
  HelpCircle,
  Lock,
  MapPin,
  ShieldCheck,
  Upload,
  UserCheck,
} from 'lucide-react';
import {
  analyzeFieldVerification,
  DEMO_AFTER_REPAIRED_IMG,
  DEMO_BEFORE_POTHOLE_IMG,
  type FieldVerificationReport,
} from '../utils/fieldVerification.ts';

function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('Failed to read image file.'));
    reader.readAsDataURL(file);
  });
}

export const FieldVerificationDemoCard: React.FC = () => {
  const [beforeImg, setBeforeImg] = useState<string | null>(null);
  const [afterImg, setAfterImg] = useState<string | null>(null);
  const [beforeTs, setBeforeTs] = useState('');
  const [afterTs, setAfterTs] = useState('');
  const [beforeLoc, setBeforeLoc] = useState('');
  const [afterLoc, setAfterLoc] = useState('');
  const [officerNote, setOfficerNote] = useState('');
  const [isAnalyzing, setIsAnalyzing] = useState(false);
  const [report, setReport] = useState<FieldVerificationReport | null>(null);
  const [humanReviewState, setHumanReviewState] = useState<
    'IDLE' | 'ROUTED_TO_HUMAN' | 'HUMAN_APPROVED' | 'EVIDENCE_REQUESTED'
  >('IDLE');

  const beforeRef = useRef<HTMLInputElement | null>(null);
  const afterRef = useRef<HTMLInputElement | null>(null);

  const runAnalysis = async (override?: {
    beforeImg: string | null;
    afterImg: string | null;
    beforeTs: string;
    afterTs: string;
    beforeLoc: string;
    afterLoc: string;
  }) => {
    setIsAnalyzing(true);
    setHumanReviewState('IDLE');
    try {
      const payload = override ?? { beforeImg, afterImg, beforeTs, afterTs, beforeLoc, afterLoc };
      const res = await analyzeFieldVerification({
        beforeDataUrl: payload.beforeImg,
        afterDataUrl: payload.afterImg,
        beforeTimestamp: payload.beforeTs,
        afterTimestamp: payload.afterTs,
        beforeLocation: payload.beforeLoc,
        afterLocation: payload.afterLoc,
        officerNote,
      });
      setReport(res);
      if (res.bucket !== 'MATCHED') {
        setHumanReviewState('ROUTED_TO_HUMAN');
      }
    } finally {
      setIsAnalyzing(false);
    }
  };

  const applyPlausiblePreset = async () => {
    const preset = {
      beforeImg: DEMO_BEFORE_POTHOLE_IMG,
      afterImg: DEMO_AFTER_REPAIRED_IMG,
      beforeTs: '2026-12-29T09:15',
      afterTs: '2026-12-29T13:40',
      beforeLoc: '19.1383, 77.3210',
      afterLoc: '19.1384, 77.3211',
    };
    setBeforeImg(preset.beforeImg);
    setAfterImg(preset.afterImg);
    setBeforeTs(preset.beforeTs);
    setAfterTs(preset.afterTs);
    setBeforeLoc(preset.beforeLoc);
    setAfterLoc(preset.afterLoc);
    setOfficerNote('Cold-mix asphalt patch completed and compacted across Ward 14 lane.');
    await runAnalysis(preset);
  };

  const applySuspiciousPreset = async () => {
    const preset = {
      beforeImg: DEMO_BEFORE_POTHOLE_IMG,
      afterImg: DEMO_BEFORE_POTHOLE_IMG, // Reused exact image hash!
      beforeTs: '2026-12-29T09:15',
      afterTs: '2026-12-29T09:50',
      beforeLoc: '19.1383, 77.3210',
      afterLoc: '19.1680, 77.3420', // ~3.9 km away mismatch!
    };
    setBeforeImg(preset.beforeImg);
    setAfterImg(preset.afterImg);
    setBeforeTs(preset.beforeTs);
    setAfterTs(preset.afterTs);
    setBeforeLoc(preset.beforeLoc);
    setAfterLoc(preset.afterLoc);
    setOfficerNote('Marked repaired — submitted reused file from another ward.');
    await runAnalysis(preset);
  };

  const applyUncertainPreset = async () => {
    const preset = {
      beforeImg: DEMO_BEFORE_POTHOLE_IMG,
      afterImg: DEMO_AFTER_REPAIRED_IMG,
      beforeTs: '2026-12-29T09:15',
      afterTs: '', // Missing timestamp -> Uncertain (no accusation!)
      beforeLoc: '19.1383, 77.3210',
      afterLoc: '',
    };
    setBeforeImg(preset.beforeImg);
    setAfterImg(preset.afterImg);
    setBeforeTs(preset.beforeTs);
    setAfterTs(preset.afterTs);
    setBeforeLoc(preset.beforeLoc);
    setAfterLoc(preset.afterLoc);
    setOfficerNote('Low-network upload without GPS or timestamp metadata.');
    await runAnalysis(preset);
  };

  const handleUpload = async (
    e: React.ChangeEvent<HTMLInputElement>,
    side: 'before' | 'after'
  ) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const dataUrl = await readFileAsDataUrl(file);
    if (side === 'before') {
      setBeforeImg(dataUrl);
      if (file.lastModified && !beforeTs) {
        setBeforeTs(new Date(file.lastModified).toISOString().slice(0, 16));
      }
    } else {
      setAfterImg(dataUrl);
      if (file.lastModified && !afterTs) {
        setAfterTs(new Date(file.lastModified).toISOString().slice(0, 16));
      }
    }
    e.target.value = '';
  };

  const bucketStyle = (bucket: FieldVerificationReport['bucket']) => {
    if (bucket === 'MATCHED') {
      return {
        wrap: 'bg-[#ECFDF5] border-[#16794C]/30 text-[#115836] dark:bg-[#0B1E17]/90 dark:border-[#10B981]/35 dark:text-[#34D399]',
        badge: 'MATCHED',
        icon: <CheckCircle2 className="w-5 h-5 shrink-0" strokeWidth={2} />,
      };
    }
    if (bucket === 'SUSPICIOUS') {
      return {
        wrap: 'bg-[#FEF2F2] border-[#A63A24]/30 text-[#7A2717] dark:bg-[#230E12]/90 dark:border-[#EF4444]/35 dark:text-[#FCA5A5]',
        badge: 'SUSPICIOUS',
        icon: <AlertTriangle className="w-5 h-5 shrink-0" strokeWidth={2} />,
      };
    }
    return {
      wrap: 'bg-[#FFF8EB] border-[#9A5D00]/30 text-[#784900] dark:bg-[#111111] dark:border-[#FF9933]/35 dark:text-[#FFB700]',
      badge: 'UNCERTAIN',
      icon: <HelpCircle className="w-5 h-5 shrink-0 dark:text-[#FF9933]" strokeWidth={2} />,
    };
  };

  return (
    <section
      aria-label="Field Verification and Anti-Spoofing"
      className="animate-fade-lift rounded-2xl border border-[#1E2229]/12 dark:border-white/[0.12] bg-[#FFFDF5] dark:bg-[#000000] widget-shadow overflow-hidden"
    >
      {/* Header */}
      <div className="p-5 sm:p-6 border-b border-[#1E2229]/10 dark:border-white/[0.08] bg-[#FAF4E0]/75 dark:bg-[#09090B] flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="space-y-1.5">
          <div className="flex flex-wrap items-center gap-2 text-[11px] font-mono">
            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-[#1E406B]/12 text-[#1E406B] dark:bg-[#FF9933]/15 dark:text-[#FFB700] font-semibold border border-[#1E406B]/20 dark:border-[#FF9933]/25">
              <Camera className="w-3 h-3" strokeWidth={2} />
              EXTENSION 04
            </span>
            <span className="text-[#1E2229]/60 dark:text-[#9CA3AF]">
              Field Verification &amp; Anti-Spoofing
            </span>
          </div>
          <h2 className="font-display text-xl font-bold text-[#121417] dark:text-[#F9FAFB]">
            Before / After Photo Integrity Check
          </h2>
          <p className="text-xs text-[#1E2229]/75 dark:text-[#D1D5DB] max-w-2xl">
            Compares client-side image hashes, visual fingerprint, timestamps, and GPS coordinates
            into <span className="font-semibold">Matched</span>,{' '}
            <span className="font-semibold">Suspicious</span>, or{' '}
            <span className="font-semibold">Uncertain</span>. AI alone never verifies a repair —
            human reviewers decide final closure.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            disabled={isAnalyzing}
            onClick={() => void applyPlausiblePreset()}
            className="dark-btn-glow inline-flex items-center gap-1.5 min-h-[38px] px-3.5 rounded-xl bg-[#16794C] hover:bg-[#13653F] text-white dark:bg-[#FF9933] dark:hover:bg-[#FF8C00] dark:text-[#000000] text-xs font-semibold transition-colors duration-150 disabled:opacity-50"
          >
            <CheckCircle2 className="w-3.5 h-3.5" strokeWidth={2} />
            <span>Plausible Repair</span>
          </button>

          <button
            type="button"
            disabled={isAnalyzing}
            onClick={() => void applySuspiciousPreset()}
            className="dark-btn-glow inline-flex items-center gap-1.5 min-h-[38px] px-3.5 rounded-xl bg-[#A63A24] hover:bg-[#8E2F1C] text-white dark:bg-[#EF4444] dark:hover:bg-[#DC2626] dark:text-white text-xs font-semibold transition-colors disabled:opacity-50"
          >
            <AlertTriangle className="w-3.5 h-3.5" strokeWidth={2} />
            <span>Reused / Mismatched Photo</span>
          </button>

          <button
            type="button"
            disabled={isAnalyzing}
            onClick={() => void applyUncertainPreset()}
            className="dark-btn-glow inline-flex items-center gap-1.5 min-h-[38px] px-3 rounded-xl border border-[#9A5D00]/30 dark:border-[#FF9933]/30 bg-[#FFF8EB] dark:bg-[#111111] text-[#784900] dark:text-[#FFB700] text-xs font-medium transition-colors disabled:opacity-50"
          >
            <HelpCircle className="w-3.5 h-3.5" strokeWidth={2} />
            <span>Missing Metadata</span>
          </button>
        </div>
      </div>

      <div className="p-5 sm:p-6 grid grid-cols-1 xl:grid-cols-12 gap-6">
        {/* Left: Evidence Submission Inputs */}
        <div className="xl:col-span-6 space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
            {/* Before Photo */}
            <div className="rounded-xl border border-[#1E2229]/12 dark:border-white/[0.11] bg-white dark:bg-[#111111] p-3 space-y-2.5">
              <div className="flex items-center justify-between text-xs">
                <span className="font-semibold text-[#121417] dark:text-[#F9FAFB]">Before Photo</span>
                <input
                  ref={beforeRef}
                  type="file"
                  accept="image/*"
                  className="hidden"
                  onChange={(e) => void handleUpload(e, 'before')}
                />
                <button
                  type="button"
                  onClick={() => beforeRef.current?.click()}
                  className="inline-flex items-center gap-1 text-[11px] font-medium text-[#1E406B] dark:text-[#FFB700] hover:underline"
                >
                  <Upload className="w-3 h-3" strokeWidth={2} />
                  Upload
                </button>
              </div>
              {beforeImg ? (
                <img
                  src={beforeImg}
                  alt="Before repair evidence"
                  className="w-full h-32 object-cover rounded-lg border border-[#1E2229]/10 dark:border-white/[0.11]"
                />
              ) : (
                <div className="w-full h-32 rounded-lg border border-dashed border-[#1E2229]/20 dark:border-white/[0.16] flex items-center justify-center text-[11px] text-[#1E2229]/50 dark:text-[#9CA3AF]">
                  No Before photo yet
                </div>
              )}
              <label className="block space-y-1 text-[11px]">
                <span className="text-[#1E2229]/65 dark:text-[#9CA3AF] flex items-center gap-1">
                  <Clock className="w-3 h-3" strokeWidth={1.75} /> Timestamp (optional)
                </span>
                <input
                  type="datetime-local"
                  value={beforeTs}
                  onChange={(e) => setBeforeTs(e.target.value)}
                  className="w-full min-h-[34px] px-2 rounded-lg bg-[#FCF6DF]/60 dark:bg-[#000000] border border-[#1E2229]/15 dark:border-white/[0.14] font-mono text-[11px] dark:text-[#F9FAFB]"
                />
              </label>
              <label className="block space-y-1 text-[11px]">
                <span className="text-[#1E2229]/65 dark:text-[#9CA3AF] flex items-center gap-1">
                  <MapPin className="w-3 h-3" strokeWidth={1.75} /> Location (lat, lng)
                </span>
                <input
                  type="text"
                  value={beforeLoc}
                  onChange={(e) => setBeforeLoc(e.target.value)}
                  placeholder="19.1383, 77.3210"
                  className="w-full min-h-[34px] px-2 rounded-lg bg-[#FCF6DF]/60 dark:bg-[#000000] border border-[#1E2229]/15 dark:border-white/[0.14] font-mono text-[11px] dark:text-[#F9FAFB]"
                />
              </label>
            </div>

            {/* After Photo */}
            <div className="rounded-xl border border-[#1E2229]/12 dark:border-white/[0.11] bg-white dark:bg-[#111111] p-3 space-y-2.5">
              <div className="flex items-center justify-between text-xs">
                <span className="font-semibold text-[#121417] dark:text-[#F9FAFB]">After Photo</span>
                <input
                  ref={afterRef}
                  type="file"
                  accept="image/*"
                  className="hidden"
                  onChange={(e) => void handleUpload(e, 'after')}
                />
                <button
                  type="button"
                  onClick={() => afterRef.current?.click()}
                  className="inline-flex items-center gap-1 text-[11px] font-medium text-[#1E406B] dark:text-[#FFB700] hover:underline"
                >
                  <Upload className="w-3 h-3" strokeWidth={2} />
                  Upload
                </button>
              </div>
              {afterImg ? (
                <img
                  src={afterImg}
                  alt="After repair evidence"
                  className="w-full h-32 object-cover rounded-lg border border-[#1E2229]/10 dark:border-white/[0.11]"
                />
              ) : (
                <div className="w-full h-32 rounded-lg border border-dashed border-[#1E2229]/20 dark:border-white/[0.16] flex items-center justify-center text-[11px] text-[#1E2229]/50 dark:text-[#9CA3AF]">
                  No After photo yet
                </div>
              )}
              <label className="block space-y-1 text-[11px]">
                <span className="text-[#1E2229]/65 dark:text-[#9CA3AF] flex items-center gap-1">
                  <Clock className="w-3 h-3" strokeWidth={1.75} /> Timestamp (optional)
                </span>
                <input
                  type="datetime-local"
                  value={afterTs}
                  onChange={(e) => setAfterTs(e.target.value)}
                  className="w-full min-h-[34px] px-2 rounded-lg bg-[#FCF6DF]/60 dark:bg-[#000000] border border-[#1E2229]/15 dark:border-white/[0.14] font-mono text-[11px] dark:text-[#F9FAFB]"
                />
              </label>
              <label className="block space-y-1 text-[11px]">
                <span className="text-[#1E2229]/65 dark:text-[#9CA3AF] flex items-center gap-1">
                  <MapPin className="w-3 h-3" strokeWidth={1.75} /> Location (lat, lng)
                </span>
                <input
                  type="text"
                  value={afterLoc}
                  onChange={(e) => setAfterLoc(e.target.value)}
                  placeholder="19.1384, 77.3211"
                  className="w-full min-h-[34px] px-2 rounded-lg bg-[#FCF6DF]/60 dark:bg-[#000000] border border-[#1E2229]/15 dark:border-white/[0.14] font-mono text-[11px] dark:text-[#F9FAFB]"
                />
              </label>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <input
              type="text"
              value={officerNote}
              onChange={(e) => setOfficerNote(e.target.value)}
              placeholder="Optional field repair note..."
              className="flex-1 min-w-[180px] min-h-[38px] px-3 rounded-xl bg-white dark:bg-[#000000] border border-[#1E2229]/15 dark:border-white/[0.14] text-xs dark:text-[#F9FAFB]"
            />
            <button
              type="button"
              disabled={isAnalyzing}
              onClick={() => void runAnalysis()}
              className="dark-btn-glow inline-flex items-center gap-2 min-h-[38px] px-4 rounded-xl bg-[#121417] text-[#FCF6DF] dark:bg-[#FF9933] dark:hover:bg-[#FF8C00] dark:text-[#000000] text-xs font-semibold hover:opacity-90 disabled:opacity-50"
            >
              <ShieldCheck className="w-3.5 h-3.5" strokeWidth={2} />
              <span>Run Anti-Spoof Check</span>
            </button>
          </div>
        </div>

        {/* Right: Three-Bucket Verdict & Human Reviewer Gate */}
        <div className="xl:col-span-6 space-y-4">
          {!report ? (
            <div className="h-full min-h-[250px] rounded-xl border border-dashed border-[#1E2229]/20 dark:border-white/[0.16] bg-[#FCF6DF]/40 dark:bg-[#111111]/70 p-6 flex flex-col items-center justify-center text-center gap-2.5">
              <Camera className="w-8 h-8 text-[#1E406B] dark:text-[#FF9933]" strokeWidth={1.5} />
              <p className="text-sm font-semibold text-[#121417] dark:text-[#F9FAFB]">
                Submit Photos or Choose a Preset
              </p>
              <p className="text-xs text-[#1E2229]/65 dark:text-[#9CA3AF] max-w-sm">
                Compare <span className="font-semibold">Plausible Repair</span> vs{' '}
                <span className="font-semibold">Reused / Mismatched Photo</span> or{' '}
                <span className="font-semibold">Missing Metadata</span>. Every case requires Human
                Reviewer confirmation.
              </p>
            </div>
          ) : (
            (() => {
              const style = bucketStyle(report.bucket);
              return (
                <div className="animate-fade-lift space-y-3.5">
                  {/* Three-Bucket Visual Indicator */}
                  <div className="grid grid-cols-3 gap-2 text-[11px] font-semibold">
                    {(['MATCHED', 'SUSPICIOUS', 'UNCERTAIN'] as const).map((b) => {
                      const active = report.bucket === b;
                      return (
                        <div
                          key={b}
                          className={`py-1.5 px-2 rounded-lg text-center border transition-colors ${
                            active
                              ? b === 'MATCHED'
                                ? 'bg-[#16794C] text-white border-[#16794C] dark:bg-[#10B981] dark:text-[#000000] dark:border-[#10B981]'
                                : b === 'SUSPICIOUS'
                                ? 'bg-[#A63A24] text-white border-[#A63A24] dark:bg-[#EF4444] dark:text-white dark:border-[#EF4444]'
                                : 'bg-[#9A5D00] text-white border-[#9A5D00] dark:bg-[#FF9933] dark:text-[#000000] dark:border-[#FF9933]'
                              : 'bg-white dark:bg-[#111111] text-[#1E2229]/45 dark:text-[#9CA3AF] border-[#1E2229]/10 dark:border-white/[0.11]'
                          }`}
                        >
                          {b === 'MATCHED' ? 'Matched' : b === 'SUSPICIOUS' ? 'Suspicious' : 'Uncertain'}
                        </div>
                      );
                    })}
                  </div>

                  {/* Verdict Card */}
                  <div className={`p-4 rounded-xl border space-y-1.5 text-xs ${style.wrap}`}>
                    <div className="flex items-start gap-2.5">
                      {style.icon}
                      <div className="space-y-1">
                        <div className="font-bold text-sm">{report.headline}</div>
                        <p className="leading-relaxed opacity-95 dark:text-[#D1D5DB]">{report.explanation}</p>
                      </div>
                    </div>
                  </div>

                  {/* Hash & Telemetry Summary */}
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs">
                    <div className="p-2.5 rounded-xl bg-white dark:bg-[#111111] border border-[#1E2229]/10 dark:border-white/[0.11]">
                      <div className="text-[10px] font-mono opacity-55">Before Hash</div>
                      <div className="font-mono font-semibold truncate">{report.beforeHash || '—'}</div>
                    </div>
                    <div className="p-2.5 rounded-xl bg-white dark:bg-[#111111] border border-[#1E2229]/10 dark:border-white/[0.11]">
                      <div className="text-[10px] font-mono opacity-55">After Hash</div>
                      <div
                        className={`font-mono font-semibold truncate ${
                          report.exactDuplicateHash ? 'text-[#A63A24] dark:text-[#EF4444]' : ''
                        }`}
                      >
                        {report.afterHash || '—'}
                      </div>
                    </div>
                    <div className="p-2.5 rounded-xl bg-white dark:bg-[#111111] border border-[#1E2229]/10 dark:border-white/[0.11]">
                      <div className="text-[10px] font-mono opacity-55">GPS Delta</div>
                      <div className="font-mono font-semibold tabular-nums">
                        {report.locationDistanceMeters !== null
                          ? `${report.locationDistanceMeters}m`
                          : 'Missing'}
                      </div>
                    </div>
                    <div className="p-2.5 rounded-xl bg-white dark:bg-[#111111] border border-[#1E2229]/10 dark:border-white/[0.11]">
                      <div className="text-[10px] font-mono opacity-55">Time Delta</div>
                      <div className="font-mono font-semibold tabular-nums">
                        {report.timeDeltaMinutes !== null
                          ? `${report.timeDeltaMinutes} min`
                          : 'Missing'}
                      </div>
                    </div>
                  </div>

                  {/* Detailed Reasons */}
                  <ul className="rounded-xl bg-white dark:bg-[#111111] border border-[#1E2229]/10 dark:border-white/[0.11] p-3 space-y-1.5 text-xs">
                    {report.reasons.map((r, i) => (
                      <li key={i} className="flex items-start gap-2 text-[#1E2229]/85 dark:text-[#D1D5DB]">
                        <span className="mt-1.5 w-1.5 h-1.5 rounded-full bg-current shrink-0 opacity-60" />
                        <span>{r}</span>
                      </li>
                    ))}
                  </ul>

                  {/* Mandatory Human Reviewer Gate */}
                  <div className="p-3 rounded-xl bg-[#FAF4E0] dark:bg-[#111111] border border-[#1E2229]/12 dark:border-[#FF9933]/30 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs">
                    <div className="flex items-center gap-2 text-[#121417] dark:text-[#FFB700]">
                      <Lock className="w-4 h-4 shrink-0 text-[#9A5D00] dark:text-[#FF9933]" strokeWidth={2} />
                      <span>
                        <strong>AI Auto-Verify Disabled:</strong> Human Reviewer sign-off required.
                      </span>
                    </div>

                    <div className="flex flex-wrap items-center gap-2 shrink-0">
                      {report.bucket === 'SUSPICIOUS' || report.bucket === 'UNCERTAIN' ? (
                        <button
                          type="button"
                          onClick={() =>
                            setHumanReviewState(
                              report.bucket === 'UNCERTAIN' ? 'EVIDENCE_REQUESTED' : 'ROUTED_TO_HUMAN'
                            )
                          }
                          className="dark-btn-glow inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#121417] text-[#FCF6DF] dark:bg-[#EF4444] dark:text-white font-semibold"
                        >
                          <UserCheck className="w-3.5 h-3.5" strokeWidth={2} />
                          <span>
                            {report.bucket === 'UNCERTAIN'
                              ? humanReviewState === 'EVIDENCE_REQUESTED'
                                ? 'Evidence Requested'
                                : 'Request More Evidence'
                              : 'Routed to Human Reviewer'}
                          </span>
                        </button>
                      ) : (
                        <button
                          type="button"
                          onClick={() => setHumanReviewState('HUMAN_APPROVED')}
                          className="dark-btn-glow inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#16794C] text-white dark:bg-[#10B981] dark:text-[#000000] font-semibold"
                        >
                          <UserCheck className="w-3.5 h-3.5" strokeWidth={2} />
                          <span>
                            {humanReviewState === 'HUMAN_APPROVED'
                              ? 'Human Reviewer Signed Off'
                              : 'Approve as Human Reviewer'}
                          </span>
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              );
            })()
          )}
        </div>
      </div>
    </section>
  );
};
