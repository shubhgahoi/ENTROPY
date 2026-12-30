import React, { useCallback, useEffect, useRef, useState } from 'react';
import { CheckCircle2, Lock, PenTool, RotateCcw, ShieldCheck, Sparkles } from 'lucide-react';

interface SignaturePadProps {
  value: string | null;
  onChange: (dataUrl: string | null) => void;
  officerName: string;
  required: boolean;
  disabled?: boolean;
  ledgerToken?: string | null;
  signedAt?: string | null;
  signedByOfficer?: string | null;
  labels: {
    title: string;
    optionalTag: string;
    requiredBadge: string;
    capturedBadge: string;
    autoSignBtn: string;
    clearBtn: string;
    drawPrompt: string;
    autoSignHint: string;
    baselineLabel: string;
    sealLabel: string;
    ledgerNote: string;
    ledgerVerifiedPrefix: string;
  };
}

interface StrokePoint {
  x: number;
  y: number;
  pressure: number;
}

export const SignaturePad: React.FC<SignaturePadProps> = ({
  value,
  onChange,
  officerName,
  required,
  disabled = false,
  ledgerToken,
  signedAt,
  signedByOfficer,
  labels,
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const activePointerIdRef = useRef<number | null>(null);
  const pointsRef = useRef<StrokePoint[]>([]);
  const lastMidRef = useRef<{ x: number; y: number } | null>(null);
  const hasInkRef = useRef<boolean>(Boolean(value));
  const [isDrawing, setIsDrawing] = useState(false);

  const paintDataUrlToCanvas = useCallback((dataUrl: string | null) => {
    const canvas = canvasRef.current;
    const container = containerRef.current;
    if (!canvas || !container) return;

    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const width = Math.max(240, container.clientWidth);
    const height = Math.max(136, container.clientHeight);

    canvas.width = Math.round(width * dpr);
    canvas.height = Math.round(height * dpr);
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, width, height);

    if (!dataUrl) {
      hasInkRef.current = false;
      return;
    }

    const img = new Image();
    img.onload = () => {
      const targetCtx = canvas.getContext('2d');
      if (!targetCtx) return;
      targetCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
      targetCtx.clearRect(0, 0, width, height);
      targetCtx.drawImage(img, 0, 0, width, height);
      hasInkRef.current = true;
    };
    img.src = dataUrl;
  }, []);

  useEffect(() => {
    paintDataUrlToCanvas(value);
  }, [value, paintDataUrlToCanvas]);

  useEffect(() => {
    const container = containerRef.current;
    if (!container || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(() => {
      if (activePointerIdRef.current === null) {
        paintDataUrlToCanvas(value);
      }
    });
    observer.observe(container);
    return () => observer.disconnect();
  }, [value, paintDataUrlToCanvas]);

  const getPoint = (e: React.PointerEvent<HTMLCanvasElement>): StrokePoint => {
    const canvas = canvasRef.current!;
    const rect = canvas.getBoundingClientRect();
    const rawPressure = e.pointerType === 'pen' && e.pressure > 0 ? e.pressure : 0.5;
    return {
      x: e.clientX - rect.left,
      y: e.clientY - rect.top,
      pressure: Math.min(1, Math.max(0.2, rawPressure)),
    };
  };

  const drawSegment = (p1: StrokePoint, p2: StrokePoint) => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.strokeStyle = '#0F172A';

    const mid = { x: (p1.x + p2.x) / 2, y: (p1.y + p2.y) / 2 };
    const prevMid = lastMidRef.current ?? p1;
    const width = 1.8 + p2.pressure * 1.4;

    ctx.lineWidth = width;
    ctx.beginPath();
    ctx.moveTo(prevMid.x, prevMid.y);
    ctx.quadraticCurveTo(p1.x, p1.y, mid.x, mid.y);
    ctx.stroke();

    lastMidRef.current = mid;
  };

  const exportCanvas = () => {
    const canvas = canvasRef.current;
    if (!canvas || !hasInkRef.current) return;
    onChange(canvas.toDataURL('image/png'));
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (disabled) return;
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    e.preventDefault();
    e.stopPropagation();

    const canvas = canvasRef.current;
    if (!canvas) return;

    try {
      canvas.setPointerCapture(e.pointerId);
    } catch {
      // Ignore if pointer capture unsupported
    }

    activePointerIdRef.current = e.pointerId;
    setIsDrawing(true);

    const pt = getPoint(e);
    pointsRef.current = [pt];
    lastMidRef.current = { x: pt.x, y: pt.y };
    hasInkRef.current = true;

    // Draw initial dot for taps/clicks
    const ctx = canvas.getContext('2d');
    if (ctx) {
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.fillStyle = '#0F172A';
      ctx.beginPath();
      ctx.arc(pt.x, pt.y, 1.35, 0, Math.PI * 2);
      ctx.fill();
    }
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (disabled || activePointerIdRef.current !== e.pointerId) return;
    e.preventDefault();

    const nativeEvt = e.nativeEvent as PointerEvent;
    const coalesced =
      typeof nativeEvt.getCoalescedEvents === 'function'
        ? nativeEvt.getCoalescedEvents()
        : null;

    const canvas = canvasRef.current;
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();

    const eventsToProcess: StrokePoint[] =
      coalesced && coalesced.length > 0
        ? coalesced.map((ce) => ({
            x: ce.clientX - rect.left,
            y: ce.clientY - rect.top,
            pressure:
              ce.pointerType === 'pen' && ce.pressure > 0
                ? Math.min(1, Math.max(0.2, ce.pressure))
                : 0.5,
          }))
        : [getPoint(e)];

    for (const nextPt of eventsToProcess) {
      const pts = pointsRef.current;
      const prevPt = pts[pts.length - 1];
      if (!prevPt) {
        pts.push(nextPt);
        continue;
      }
      const dx = nextPt.x - prevPt.x;
      const dy = nextPt.y - prevPt.y;
      if (dx * dx + dy * dy < 1.5) continue;
      drawSegment(prevPt, nextPt);
      pts.push(nextPt);
    }
  };

  const finishStroke = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (activePointerIdRef.current !== e.pointerId) return;
    const canvas = canvasRef.current;
    if (canvas) {
      try {
        if (canvas.hasPointerCapture(e.pointerId)) {
          canvas.releasePointerCapture(e.pointerId);
        }
      } catch {
        // Ignore
      }
    }
    activePointerIdRef.current = null;
    lastMidRef.current = null;
    pointsRef.current = [];
    setIsDrawing(false);
    exportCanvas();
  };

  const handleClear = () => {
    if (disabled) return;
    const canvas = canvasRef.current;
    const container = containerRef.current;
    if (canvas && container) {
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const width = Math.max(240, container.clientWidth);
      const height = Math.max(136, container.clientHeight);
      const ctx = canvas.getContext('2d');
      if (ctx) {
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        ctx.clearRect(0, 0, width, height);
      }
    }
    hasInkRef.current = false;
    onChange(null);
  };

  const handleAutoSign = () => {
    if (disabled) return;
    const canvas = canvasRef.current;
    const container = containerRef.current;
    if (!canvas || !container) return;

    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const width = Math.max(240, container.clientWidth);
    const height = Math.max(136, container.clientHeight);

    canvas.width = Math.round(width * dpr);
    canvas.height = Math.round(height * dpr);

    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, width, height);

    const signerLabel = (officerName || 'Duty Officer').trim().slice(0, 28);

    // Draw cursive-style signature text + official flourish stroke
    ctx.save();
    ctx.fillStyle = '#0F172A';
    ctx.strokeStyle = '#0F172A';
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';

    const fontSize = Math.max(22, Math.min(30, width * 0.065));
    ctx.font = `italic 600 ${fontSize}px "Georgia", "Times New Roman", cursive, serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';

    const centerX = width / 2;
    const textY = height * 0.45;
    ctx.translate(centerX, textY);
    ctx.rotate(-0.04);
    ctx.fillText(signerLabel, 0, 0);

    // Expressive ink flourish underline beneath name
    const flourishW = Math.min(width * 0.64, Math.max(140, signerLabel.length * 10.5));
    ctx.beginPath();
    ctx.lineWidth = 2.1;
    ctx.moveTo(-flourishW * 0.48, fontSize * 0.62);
    ctx.quadraticCurveTo(0, fontSize * 0.34, flourishW * 0.5, fontSize * 0.58);
    ctx.stroke();

    ctx.beginPath();
    ctx.lineWidth = 1.3;
    ctx.moveTo(-flourishW * 0.25, fontSize * 0.8);
    ctx.quadraticCurveTo(flourishW * 0.1, fontSize * 0.68, flourishW * 0.38, fontSize * 0.78);
    ctx.stroke();
    ctx.restore();

    hasInkRef.current = true;
    onChange(canvas.toDataURL('image/png'));
  };

  return (
    <div id="officer-signature-pad" className="space-y-2.5">
      {/* Top Status & Action Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 text-xs font-semibold text-[#121417] dark:text-[#F9FAFB]">
          <PenTool className="w-3.5 h-3.5 text-[#16794C] dark:text-[#34D399]" strokeWidth={1.85} />
          <span>{labels.title}</span>
          {required ? (
            <span className="text-[#DC2626] dark:text-[#FCA5A5]" aria-hidden="true">
              *
            </span>
          ) : (
            <span className="font-normal text-[#1E2229]/55 dark:text-[#9CA3AF]">
              {labels.optionalTag}
            </span>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {required && !value && (
            <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full border border-[#B45309]/40 bg-[#FFF8EB] text-[#92400E] dark:border-[#FF9933]/40 dark:bg-[#FF9933]/15 dark:text-[#FFB700] text-[11px] font-semibold whitespace-nowrap">
              <Lock className="w-3 h-3" strokeWidth={2} />
              <span>{labels.requiredBadge}</span>
            </span>
          )}

          {value && (
            <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full border border-[#16794C]/35 bg-[#ECFDF5] text-[#166534] dark:border-[#10B981]/35 dark:bg-[#0D2018] dark:text-[#34D399] text-[11px] font-semibold whitespace-nowrap">
              <CheckCircle2 className="w-3 h-3" strokeWidth={2} />
              <span>{labels.capturedBadge}</span>
            </span>
          )}

          {value && (
            <button
              type="button"
              disabled={disabled}
              onClick={handleClear}
              className="dark-btn-glow inline-flex items-center gap-1 min-h-[30px] px-2.5 rounded-lg border border-[#1E2229]/20 dark:border-white/[0.14] bg-white dark:bg-[#111111] text-[11px] font-medium text-[#1E2229] dark:text-[#F9FAFB] hover:bg-black/5 dark:hover:bg-[#1A1A1F] disabled:opacity-50 whitespace-nowrap"
            >
              <RotateCcw className="w-3 h-3" strokeWidth={1.75} />
              <span>{labels.clearBtn}</span>
            </button>
          )}

          <button
            type="button"
            disabled={disabled}
            onClick={handleAutoSign}
            className="dark-btn-glow inline-flex items-center gap-1.5 min-h-[30px] px-3 rounded-lg border border-[#16794C]/40 dark:border-[#10B981]/40 bg-[#ECFDF5] dark:bg-[#0D2018] text-[#166534] dark:text-[#34D399] hover:bg-[#D1FAE5] dark:hover:bg-[#10B981]/20 text-[11px] font-semibold disabled:opacity-50 whitespace-nowrap transition-colors"
          >
            <Sparkles className="w-3 h-3" strokeWidth={1.85} />
            <span>{labels.autoSignBtn}</span>
          </button>
        </div>
      </div>

      {/* Crisp White Signature Drawing Canvas (Mouse, Stylus/Pen, Touch) */}
      <div
        ref={containerRef}
        className={`relative w-full h-36 sm:h-40 rounded-xl bg-white border-2 transition-colors overflow-hidden shadow-inner ${
          required && !value
            ? 'border-[#D97706]/55 dark:border-[#FF9933]/60'
            : value
            ? 'border-[#16794C]/45 dark:border-[#10B981]/50'
            : 'border-[#1E2229]/20 dark:border-white/25'
        }`}
      >
        <canvas
          ref={canvasRef}
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={finishStroke}
          onPointerCancel={finishStroke}
          style={{ touchAction: 'none' }}
          className="relative z-10 w-full h-full block cursor-crosshair touch-none select-none"
        />

        {/* Empty-state guidance & baseline seal */}
        {!value && !isDrawing && (
          <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center px-4 pb-5 text-center">
            <div className="flex items-center gap-1.5 text-xs sm:text-[13px] font-medium text-[#334155]">
              <PenTool className="w-3.5 h-3.5 text-[#10B981]" strokeWidth={1.85} />
              <span>{labels.drawPrompt}</span>
            </div>
            <span className="mt-0.5 text-[11px] text-[#64748B]">
              {labels.autoSignHint}
            </span>
          </div>
        )}

        <div className="pointer-events-none absolute left-3.5 right-3.5 bottom-2.5 flex items-center justify-between gap-2 border-t border-dashed border-[#CBD5E1] pt-1">
          <span className="text-[11px] italic text-[#64748B] truncate">
            × {labels.baselineLabel}
          </span>
          <span className="text-[9px] sm:text-[10px] font-mono tracking-[0.16em] text-[#94A3B8] uppercase shrink-0">
            {labels.sealLabel}
          </span>
        </div>
      </div>

      {/* Cryptographic Ledger Token Footer */}
      {ledgerToken ? (
        <div className="flex flex-wrap items-center gap-1.5 text-[11px] font-mono text-[#166534] dark:text-[#34D399] bg-[#ECFDF5] dark:bg-[#0D2018] border border-[#16794C]/25 dark:border-[#34D399]/25 rounded-lg px-2.5 py-1.5">
          <ShieldCheck className="w-3.5 h-3.5 shrink-0" strokeWidth={1.85} />
          <span className="font-semibold">{labels.ledgerVerifiedPrefix}</span>
          <span className="break-all">{ledgerToken}</span>
          {signedByOfficer && signedAt && (
            <span className="text-[#1E2229]/65 dark:text-[#9CA3AF]">
              · {signedByOfficer}
            </span>
          )}
        </div>
      ) : (
        <p className="text-[11px] text-[#1E2229]/65 dark:text-[#9CA3AF]">
          {labels.ledgerNote}
        </p>
      )}
    </div>
  );
};
