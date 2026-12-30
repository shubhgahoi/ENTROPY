import React, { useState } from 'react';
import { createPortal } from 'react-dom';
import {
  Award,
  CheckCircle2,
  Download,
  FileCheck2,
  Loader2,
  ShieldCheck,
  X,
} from 'lucide-react';
import { GrievanceTicket } from '../types.ts';
import { useLanguage } from '../i18n.tsx';

interface ClosureCertificateModalProps {
  ticket: GrievanceTicket | null;
  onClose: () => void;
}

function loadImageSafe(src: string | null | undefined): Promise<HTMLImageElement | null> {
  if (!src) return Promise.resolve(null);
  return new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    const timer = window.setTimeout(() => resolve(null), 4000);
    img.onload = () => {
      window.clearTimeout(timer);
      resolve(img);
    };
    img.onerror = () => {
      window.clearTimeout(timer);
      resolve(null);
    };
    img.src = src;
  });
}

function wrapTextLines(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number
): string[] {
  const cleaned = text.replace(/\s+/g, ' ').trim();
  if (!cleaned) return ['—'];
  const words = cleaned.split(' ');
  const lines: string[] = [];
  let current = '';

  for (const word of words) {
    const candidate = current ? `${current} ${word}` : word;
    if (ctx.measureText(candidate).width <= maxWidth) {
      current = candidate;
    } else {
      if (current) lines.push(current);
      if (ctx.measureText(word).width > maxWidth) {
        let slice = '';
        for (const ch of word) {
          if (ctx.measureText(slice + ch).width > maxWidth) {
            lines.push(slice);
            slice = ch;
          } else {
            slice += ch;
          }
        }
        current = slice;
      } else {
        current = word;
      }
    }
  }
  if (current) lines.push(current);
  return lines;
}

function drawRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
) {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.lineTo(x + w - radius, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + radius);
  ctx.lineTo(x + w, y + h - radius);
  ctx.quadraticCurveTo(x + w, y + h, x + w - radius, y + h);
  ctx.lineTo(x + radius, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - radius);
  ctx.lineTo(x, y + radius);
  ctx.quadraticCurveTo(x, y, x + radius, y);
  ctx.closePath();
}

function drawImageContain(
  ctx: CanvasRenderingContext2D,
  img: HTMLImageElement,
  x: number,
  y: number,
  w: number,
  h: number
) {
  const scale = Math.min(w / img.naturalWidth, h / img.naturalHeight);
  const dw = img.naturalWidth * scale;
  const dh = img.naturalHeight * scale;
  const dx = x + (w - dw) / 2;
  const dy = y + (h - dh) / 2;
  ctx.drawImage(img, dx, dy, dw, dh);
}

export const ClosureCertificateModal: React.FC<ClosureCertificateModalProps> = ({
  ticket,
  onClose,
}) => {
  const {
    t,
    translateStatus,
    translatePriority,
    translateTaluka,
    translateDepartment,
  } = useLanguage();
  const [isDownloading, setIsDownloading] = useState(false);

  if (!ticket) return null;

  const isIdentityProtected = Boolean(ticket.identityMasked || ticket.sensitiveFlag);
  const citizenDisplay = isIdentityProtected
    ? t.citizen.certPrivacyProtected
    : ticket.citizenName;
  const localityDisplay = isIdentityProtected
    ? `${translateTaluka(ticket.taluka)} (${t.officer.privacyZoneMasked})`
    : `${translateTaluka(ticket.taluka)} · ${ticket.wardOrVillage}`;
  const hasPhotos = Boolean(ticket.beforePhotoUrl || ticket.afterPhotoUrl);
  const hasSignature = Boolean(ticket.inspectorSignatureUrl);
  const isHumanClosed =
    hasSignature || ticket.routingMode === 'HUMAN_REVIEW' || ticket.status === 'RESOLVED';

  const filedFormatted = new Date(ticket.createdAt).toLocaleString();
  const closedFormatted = new Date(ticket.updatedAt).toLocaleString();

  const handleDownloadPng = async () => {
    if (isDownloading) return;
    setIsDownloading(true);

    try {
      const [logoImg, beforeImg, afterImg, sigImg] = await Promise.all([
        loadImageSafe('/logo-transparent.png'),
        loadImageSafe(ticket.beforePhotoUrl),
        loadImageSafe(ticket.afterPhotoUrl),
        loadImageSafe(ticket.inspectorSignatureUrl),
      ]);

      const width = 1240;
      const pad = 64;
      const contentW = width - pad * 2;

      const measureCanvas = document.createElement('canvas');
      const mCtx = measureCanvas.getContext('2d')!;

      mCtx.font = '600 22px system-ui, -apple-system, sans-serif';
      const titleLines = wrapTextLines(mCtx, ticket.title, contentW - 40);

      mCtx.font = '400 18px system-ui, -apple-system, sans-serif';
      const descLines = wrapTextLines(mCtx, ticket.description, contentW - 40);

      const resolutionText =
        ticket.resolutionNotes ||
        (ticket.visionVerificationNote
          ? ticket.visionVerificationNote.replace(/^AI Recommendation — Not Verified Fact:\s*/i, '')
          : 'Grievance addressed and marked closed under Surajya AI district redressal ledger.');
      const resLines = wrapTextLines(mCtx, resolutionText, contentW - 40);

      const headerH = 148;
      const metaGridH = 276;
      const descBoxH = 74 + titleLines.length * 28 + descLines.length * 25 + 24;
      const resBoxH = 66 + resLines.length * 25 + 22;
      const photosBoxH = beforeImg || afterImg ? 320 : 0;
      const signatureBoxH = sigImg ? 245 : 120;
      const footerH = 70;

      const totalHeight =
        pad +
        headerH +
        24 +
        metaGridH +
        24 +
        descBoxH +
        20 +
        resBoxH +
        (photosBoxH ? 24 + photosBoxH : 0) +
        24 +
        signatureBoxH +
        footerH +
        pad;

      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = totalHeight;
      const ctx = canvas.getContext('2d')!;

      // Cream archival certificate paper background
      ctx.fillStyle = '#FCF9EE';
      ctx.fillRect(0, 0, width, totalHeight);

      // Outer & inner decorative frame
      ctx.strokeStyle = '#1E5631';
      ctx.lineWidth = 4;
      drawRoundedRect(ctx, 20, 20, width - 40, totalHeight - 40, 18);
      ctx.stroke();

      ctx.strokeStyle = '#C9B789';
      ctx.lineWidth = 1.5;
      drawRoundedRect(ctx, 30, 30, width - 60, totalHeight - 60, 14);
      ctx.stroke();

      let cursorY = pad;

      // Header Banner
      ctx.fillStyle = '#121820';
      drawRoundedRect(ctx, pad, cursorY, contentW, headerH, 16);
      ctx.fill();

      if (logoImg) {
        drawImageContain(ctx, logoImg, pad + 24, cursorY + 26, 92, 92);
      }

      const headerTextX = logoImg ? pad + 136 : pad + 28;
      ctx.fillStyle = '#A7F3D0';
      ctx.font = '600 14px system-ui, -apple-system, sans-serif';
      ctx.fillText(t.citizen.certModalSubtitle.toUpperCase(), headerTextX, cursorY + 46);

      ctx.fillStyle = '#FFFFFF';
      ctx.font = '700 28px system-ui, -apple-system, sans-serif';
      ctx.fillText(t.citizen.certModalTitle, headerTextX, cursorY + 86);

      ctx.fillStyle = '#CBD5E1';
      ctx.font = '500 16px monospace';
      ctx.fillText(`${ticket.id}  ·  ${translateStatus(ticket.status)}`, headerTextX, cursorY + 118);

      // Verified status pill on top right of header
      const statusBadgeText = ticket.citizenConfirmedResolution
        ? `${translateStatus(ticket.status)} · ${t.citizen.citizenConfirmedClosure}`
        : translateStatus(ticket.status);
      ctx.font = '600 14px system-ui, -apple-system, sans-serif';
      const badgeW = Math.min(340, ctx.measureText(statusBadgeText).width + 32);
      ctx.fillStyle = '#1E5631';
      drawRoundedRect(ctx, pad + contentW - badgeW - 24, cursorY + 24, badgeW, 34, 17);
      ctx.fill();
      ctx.fillStyle = '#ECFDF5';
      ctx.fillText(
        statusBadgeText.slice(0, 42),
        pad + contentW - badgeW - 8,
        cursorY + 46
      );

      cursorY += headerH + 24;

      // Metadata Grid Box
      ctx.fillStyle = '#FFFFFF';
      ctx.strokeStyle = '#D9D3C1';
      ctx.lineWidth = 1.5;
      drawRoundedRect(ctx, pad, cursorY, contentW, metaGridH, 14);
      ctx.fill();
      ctx.stroke();

      const metaItems: Array<[string, string]> = [
        [t.citizen.certStatusLabel, translateStatus(ticket.status)],
        [t.citizen.certCitizenLabel, citizenDisplay],
        [t.citizen.departmentLabel, translateDepartment(String(ticket.department))],
        [t.citizen.talukaLabel, localityDisplay],
        [t.citizen.certPriorityLabel, translatePriority(ticket.priority)],
        [t.citizen.assignedOfficerLabel, ticket.assignedOfficer],
        [t.citizen.routingModeLabel, ticket.routingMode || 'AUTO_DISPATCH'],
        [t.citizen.filedLabel, filedFormatted],
        [t.citizen.certClosedDateLabel, closedFormatted],
      ];

      const colW = (contentW - 48) / 3;
      metaItems.forEach(([label, val], idx) => {
        const col = idx % 3;
        const row = Math.floor(idx / 3);
        const mx = pad + 24 + col * colW;
        const my = cursorY + 34 + row * 82;

        ctx.fillStyle = '#64748B';
        ctx.font = '600 13px system-ui, -apple-system, sans-serif';
        ctx.fillText(label.toUpperCase(), mx, my);

        ctx.fillStyle = '#0F172A';
        ctx.font = '600 17px system-ui, -apple-system, sans-serif';
        const valLines = wrapTextLines(ctx, val, colW - 18);
        ctx.fillText(valLines[0] || '—', mx, my + 24);
        if (valLines[1]) {
          ctx.font = '500 15px system-ui, -apple-system, sans-serif';
          ctx.fillText(valLines[1], mx, my + 45);
        }
      });

      cursorY += metaGridH + 24;

      // Grievance Details Box
      ctx.fillStyle = '#FFFFFF';
      ctx.strokeStyle = '#D9D3C1';
      drawRoundedRect(ctx, pad, cursorY, contentW, descBoxH, 14);
      ctx.fill();
      ctx.stroke();

      ctx.fillStyle = '#1E5631';
      ctx.font = '700 14px system-ui, -apple-system, sans-serif';
      ctx.fillText(t.citizen.certIssueSummary.toUpperCase(), pad + 22, cursorY + 32);

      let textY = cursorY + 62;
      ctx.fillStyle = '#0F172A';
      ctx.font = '700 22px system-ui, -apple-system, sans-serif';
      for (const line of titleLines) {
        ctx.fillText(line, pad + 22, textY);
        textY += 28;
      }

      textY += 6;
      ctx.fillStyle = '#334155';
      ctx.font = '400 18px system-ui, -apple-system, sans-serif';
      for (const line of descLines) {
        ctx.fillText(line, pad + 22, textY);
        textY += 25;
      }

      cursorY += descBoxH + 20;

      // Resolution Notes Box
      ctx.fillStyle = '#EDF7F0';
      ctx.strokeStyle = '#A7D7B8';
      drawRoundedRect(ctx, pad, cursorY, contentW, resBoxH, 14);
      ctx.fill();
      ctx.stroke();

      ctx.fillStyle = '#166534';
      ctx.font = '700 14px system-ui, -apple-system, sans-serif';
      ctx.fillText(t.citizen.certResolutionNotes.toUpperCase(), pad + 22, cursorY + 32);

      let resY = cursorY + 60;
      ctx.fillStyle = '#14532D';
      ctx.font = '500 18px system-ui, -apple-system, sans-serif';
      for (const line of resLines) {
        ctx.fillText(line, pad + 22, resY);
        resY += 25;
      }

      cursorY += resBoxH + 24;

      // Before & After Evidence Photos
      if (beforeImg || afterImg) {
        ctx.fillStyle = '#FFFFFF';
        ctx.strokeStyle = '#D9D3C1';
        drawRoundedRect(ctx, pad, cursorY, contentW, photosBoxH, 14);
        ctx.fill();
        ctx.stroke();

        ctx.fillStyle = '#1E406B';
        ctx.font = '700 14px system-ui, -apple-system, sans-serif';
        ctx.fillText(t.citizen.certEvidenceTitle.toUpperCase(), pad + 22, cursorY + 32);

        const photoSlots: Array<{ label: string; img: HTMLImageElement }> = [];
        if (beforeImg) photoSlots.push({ label: t.citizen.beforeIssue, img: beforeImg });
        if (afterImg) photoSlots.push({ label: t.citizen.afterFix, img: afterImg });

        const slotGap = 24;
        const slotW =
          photoSlots.length === 2 ? (contentW - 44 - slotGap) / 2 : contentW - 44;
        const slotH = 225;

        photoSlots.forEach((slot, idx) => {
          const sx = pad + 22 + idx * (slotW + slotGap);
          const sy = cursorY + 52;

          ctx.fillStyle = '#475569';
          ctx.font = '600 14px system-ui, -apple-system, sans-serif';
          ctx.fillText(slot.label, sx, sy + 12);

          ctx.save();
          ctx.fillStyle = '#F8FAFC';
          drawRoundedRect(ctx, sx, sy + 22, slotW, slotH, 10);
          ctx.fill();
          ctx.clip();
          drawImageContain(ctx, slot.img, sx + 4, sy + 26, slotW - 8, slotH - 8);
          ctx.restore();

          ctx.strokeStyle = '#CBD5E1';
          ctx.lineWidth = 1;
          drawRoundedRect(ctx, sx, sy + 22, slotW, slotH, 10);
          ctx.stroke();
        });

        cursorY += photosBoxH + 24;
      }

      // Human Inspector Digital Signature / Autonomous Verification Block
      ctx.fillStyle = '#FFFFFF';
      ctx.strokeStyle = sigImg ? '#15803D' : '#CBD5E1';
      ctx.lineWidth = sigImg ? 2 : 1.5;
      drawRoundedRect(ctx, pad, cursorY, contentW, signatureBoxH, 14);
      ctx.fill();
      ctx.stroke();

      ctx.fillStyle = '#0F172A';
      ctx.font = '700 14px system-ui, -apple-system, sans-serif';
      ctx.fillText(t.citizen.certSignatureTitle.toUpperCase(), pad + 24, cursorY + 34);

      if (sigImg) {
        // Signature image box
        ctx.fillStyle = '#FFFFFF';
        ctx.strokeStyle = '#CBD5E1';
        ctx.lineWidth = 1.5;
        drawRoundedRect(ctx, pad + 24, cursorY + 54, 420, 152, 10);
        ctx.fill();
        ctx.stroke();

        drawImageContain(ctx, sigImg, pad + 32, cursorY + 62, 404, 136);

        const infoX = pad + 472;
        ctx.fillStyle = '#15803D';
        ctx.font = '700 18px system-ui, -apple-system, sans-serif';
        ctx.fillText(t.citizen.certHumanSignedSubtitle, infoX, cursorY + 78);

        ctx.fillStyle = '#0F172A';
        ctx.font = '600 16px system-ui, -apple-system, sans-serif';
        ctx.fillText(
          `${t.citizen.certSignedByLabel}: ${ticket.signedByOfficer || ticket.assignedOfficer}`,
          infoX,
          cursorY + 112
        );

        if (ticket.signedAt) {
          ctx.fillStyle = '#475569';
          ctx.font = '400 15px system-ui, -apple-system, sans-serif';
          ctx.fillText(
            `${t.citizen.certSignedAtLabel}: ${new Date(ticket.signedAt).toLocaleString()}`,
            infoX,
            cursorY + 140
          );
        }

        if (ticket.signatureLedgerToken) {
          ctx.fillStyle = '#334155';
          ctx.font = '600 13px monospace';
          ctx.fillText(t.citizen.certLedgerToken, infoX, cursorY + 174);
          ctx.font = '400 13px monospace';
          ctx.fillText(ticket.signatureLedgerToken, infoX, cursorY + 196);
        }
      } else {
        ctx.fillStyle = '#334155';
        ctx.font = '500 17px system-ui, -apple-system, sans-serif';
        ctx.fillText(t.citizen.certAutoClosedSubtitle, pad + 24, cursorY + 76);
      }

      cursorY += signatureBoxH + 34;

      // Footer
      ctx.fillStyle = '#64748B';
      ctx.font = '500 13px monospace';
      ctx.fillText(
        `SURAJYA AI · NANDED DISTRICT · POLICY: ${ticket.policyRuleApplied || 'STANDARD_CIVIC_SLA'}`,
        pad,
        cursorY
      );

      // Export to PNG Blob and trigger download safely without window.open
      await new Promise<void>((resolve) => {
        canvas.toBlob((blob) => {
          if (blob) {
            const url = URL.createObjectURL(blob);
            const link = document.createElement('a');
            link.href = url;
            link.download = `Surajya-Closure-Certificate-${ticket.id}.png`;
            document.body.appendChild(link);
            link.click();
            document.body.removeChild(link);
            window.setTimeout(() => URL.revokeObjectURL(url), 1000);
          }
          resolve();
        }, 'image/png');
      });
    } finally {
      setIsDownloading(false);
    }
  };

  const modalContent = (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={t.citizen.certModalTitle}
      className="fixed inset-0 z-[60] flex items-center justify-center p-3 sm:p-6 bg-[#121417]/60 dark:bg-black/80 backdrop-blur-xs"
      onClick={onClose}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-3xl max-h-[92vh] flex flex-col rounded-2xl border border-[#1E2229]/15 dark:border-white/[0.12] bg-[#FCF6DF] dark:bg-[#09090B] shadow-2xl overflow-hidden"
      >
        {/* Modal Top Toolbar */}
        <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-4 border-b border-[#1E2229]/12 dark:border-white/[0.08] bg-[#FAF4E0]/90 dark:bg-[#111111]">
          <div className="flex items-center gap-2.5 min-w-0">
            <Award className="w-5 h-5 text-[#16794C] dark:text-[#34D399] shrink-0" strokeWidth={1.85} />
            <div className="min-w-0">
              <h2 className="font-display text-sm sm:text-base font-bold text-[#121417] dark:text-[#F9FAFB] break-words">
                {t.citizen.certModalTitle}
              </h2>
              <p className="text-[11px] font-mono text-[#1E2229]/65 dark:text-[#9CA3AF] break-words">
                {ticket.id} · {translateStatus(ticket.status)}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={isDownloading}
              onClick={handleDownloadPng}
              className="dark-btn-glow inline-flex items-center gap-1.5 min-h-[38px] px-4 rounded-xl bg-[#16794C] text-white dark:bg-[#10B981] dark:text-[#000000] text-xs font-semibold hover:opacity-95 disabled:opacity-50 whitespace-nowrap"
            >
              {isDownloading ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" strokeWidth={1.85} />
              ) : (
                <Download className="w-3.5 h-3.5" strokeWidth={1.85} />
              )}
              <span>
                {isDownloading ? t.citizen.certDownloading : t.citizen.certDownloadPngBtn}
              </span>
            </button>

            <button
              type="button"
              onClick={onClose}
              aria-label={t.citizen.certCloseBtn}
              className="min-h-[38px] min-w-[38px] flex items-center justify-center rounded-xl border border-[#1E2229]/15 dark:border-white/[0.14] bg-white dark:bg-[#000000] text-[#121417] dark:text-[#F9FAFB] hover:bg-black/5 dark:hover:bg-[#1A1A1F]"
            >
              <X className="w-4 h-4" strokeWidth={1.75} />
            </button>
          </div>
        </div>

        {/* Archival Certificate Sheet Preview */}
        <div className="overflow-y-auto p-4 sm:p-6">
          <div className="rounded-2xl border-2 border-[#1E5631]/65 bg-[#FCF9EE] text-[#121417] p-5 sm:p-7 shadow-md space-y-5">
            {/* Certificate Header */}
            <div className="rounded-xl bg-[#121820] text-white p-4 sm:p-5 flex flex-wrap items-center justify-between gap-4">
              <div className="flex items-center gap-3.5">
                <img
                  src="/logo-transparent.png"
                  alt="Surajya AI"
                  className="w-12 h-12 object-contain shrink-0"
                />
                <div>
                  <p className="text-[10px] font-mono uppercase tracking-widest text-[#A7F3D0]">
                    {t.citizen.certModalSubtitle}
                  </p>
                  <h3 className="font-display text-lg sm:text-xl font-bold text-white leading-snug">
                    {t.citizen.certModalTitle}
                  </h3>
                  <p className="text-xs font-mono text-white/75 mt-0.5">{ticket.id}</p>
                </div>
              </div>

              <span className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-[#1E5631] text-[#ECFDF5] text-xs font-semibold whitespace-nowrap">
                <CheckCircle2 className="w-3.5 h-3.5" strokeWidth={2} />
                <span>{translateStatus(ticket.status)}</span>
              </span>
            </div>

            {/* Metadata Grid */}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 rounded-xl bg-white border border-[#D9D3C1] p-4 text-xs">
              <div>
                <span className="block text-[10px] font-semibold uppercase tracking-wide text-[#64748B]">
                  {t.citizen.certStatusLabel}
                </span>
                <span className="font-semibold text-[#1E5631]">
                  {translateStatus(ticket.status)}
                  {ticket.citizenConfirmedResolution ? ` (${t.citizen.citizenConfirmedClosure})` : ''}
                </span>
              </div>
              <div>
                <span className="block text-[10px] font-semibold uppercase tracking-wide text-[#64748B]">
                  {t.citizen.certCitizenLabel}
                </span>
                <span className="font-semibold text-[#0F172A]">{citizenDisplay}</span>
              </div>
              <div>
                <span className="block text-[10px] font-semibold uppercase tracking-wide text-[#64748B]">
                  {t.citizen.departmentLabel}
                </span>
                <span className="font-semibold text-[#0F172A]">
                  {translateDepartment(String(ticket.department))}
                </span>
              </div>
              <div>
                <span className="block text-[10px] font-semibold uppercase tracking-wide text-[#64748B]">
                  {t.citizen.talukaLabel}
                </span>
                <span className="font-semibold text-[#0F172A]">{localityDisplay}</span>
              </div>
              <div>
                <span className="block text-[10px] font-semibold uppercase tracking-wide text-[#64748B]">
                  {t.citizen.certPriorityLabel}
                </span>
                <span className="font-semibold text-[#0F172A]">
                  {translatePriority(ticket.priority)}
                </span>
              </div>
              <div>
                <span className="block text-[10px] font-semibold uppercase tracking-wide text-[#64748B]">
                  {t.citizen.assignedOfficerLabel}
                </span>
                <span className="font-semibold text-[#0F172A]">{ticket.assignedOfficer}</span>
              </div>
              <div>
                <span className="block text-[10px] font-semibold uppercase tracking-wide text-[#64748B]">
                  {t.citizen.routingModeLabel}
                </span>
                <span className="font-mono font-medium text-[#0F172A]">
                  {ticket.routingMode || 'AUTO_DISPATCH'}
                </span>
              </div>
              <div>
                <span className="block text-[10px] font-semibold uppercase tracking-wide text-[#64748B]">
                  {t.citizen.filedLabel}
                </span>
                <span className="font-mono text-[#0F172A]">{filedFormatted}</span>
              </div>
              <div>
                <span className="block text-[10px] font-semibold uppercase tracking-wide text-[#64748B]">
                  {t.citizen.certClosedDateLabel}
                </span>
                <span className="font-mono text-[#0F172A]">{closedFormatted}</span>
              </div>
            </div>

            {/* Grievance Title & Description */}
            <div className="rounded-xl bg-white border border-[#D9D3C1] p-4 space-y-1.5">
              <div className="text-[11px] font-bold uppercase tracking-wide text-[#1E5631]">
                {t.citizen.certIssueSummary}
              </div>
              <h4 className="font-display text-base font-bold text-[#0F172A]">
                {ticket.title}
              </h4>
              <p className="text-xs sm:text-sm leading-relaxed text-[#334155]">
                {ticket.description}
              </p>
            </div>

            {/* Resolution Summary */}
            <div className="rounded-xl bg-[#EDF7F0] border border-[#A7D7B8] p-4 space-y-1.5">
              <div className="text-[11px] font-bold uppercase tracking-wide text-[#166534] flex items-center gap-1.5">
                <FileCheck2 className="w-3.5 h-3.5" strokeWidth={2} />
                <span>{t.citizen.certResolutionNotes}</span>
              </div>
              <p className="text-xs sm:text-sm leading-relaxed text-[#14532D]">
                {ticket.resolutionNotes ||
                  (ticket.visionVerificationNote
                    ? ticket.visionVerificationNote.replace(
                        /^AI Recommendation — Not Verified Fact:\s*/i,
                        ''
                      )
                    : t.citizen.certAutoClosedSubtitle)}
              </p>
            </div>

            {/* Before & After Photos */}
            {hasPhotos && (
              <div className="rounded-xl bg-white border border-[#D9D3C1] p-4 space-y-3">
                <div className="text-[11px] font-bold uppercase tracking-wide text-[#1E406B]">
                  {t.citizen.certEvidenceTitle}
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  {ticket.beforePhotoUrl && (
                    <div className="space-y-1">
                      <span className="block text-xs font-semibold text-[#475569]">
                        {t.citizen.beforeIssue}
                      </span>
                      <img
                        src={ticket.beforePhotoUrl}
                        alt={t.citizen.beforeIssue}
                        className="w-full h-44 object-contain rounded-lg border border-[#CBD5E1] bg-[#F8FAFC]"
                      />
                    </div>
                  )}
                  {ticket.afterPhotoUrl && (
                    <div className="space-y-1">
                      <span className="block text-xs font-semibold text-[#475569]">
                        {t.citizen.afterFix}
                      </span>
                      <img
                        src={ticket.afterPhotoUrl}
                        alt={t.citizen.afterFix}
                        className="w-full h-44 object-contain rounded-lg border border-[#CBD5E1] bg-[#F8FAFC]"
                      />
                    </div>
                  )}
                </div>
              </div>
            )}

            {/* Inspector Digital Signature & Seal */}
            <div
              className={`rounded-xl bg-white p-4 space-y-3 ${
                hasSignature
                  ? 'border-2 border-[#15803D]/70'
                  : 'border border-[#CBD5E1]'
              }`}
            >
              <div className="flex items-center gap-2 text-[11px] font-bold uppercase tracking-wide text-[#0F172A]">
                <ShieldCheck className="w-4 h-4 text-[#15803D]" strokeWidth={2} />
                <span>{t.citizen.certSignatureTitle}</span>
              </div>

              {hasSignature ? (
                <div className="grid grid-cols-1 sm:grid-cols-12 gap-4 items-center">
                  <div className="sm:col-span-5 rounded-lg border border-[#CBD5E1] bg-white p-2 flex items-center justify-center">
                    <img
                      src={ticket.inspectorSignatureUrl!}
                      alt={t.citizen.certHumanSignedSubtitle}
                      className="max-h-28 w-auto object-contain"
                    />
                  </div>
                  <div className="sm:col-span-7 space-y-1.5 text-xs">
                    <div className="font-bold text-sm text-[#15803D]">
                      {t.citizen.certHumanSignedSubtitle}
                    </div>
                    <div className="text-[#0F172A]">
                      <strong>{t.citizen.certSignedByLabel}:</strong>{' '}
                      {ticket.signedByOfficer || ticket.assignedOfficer}
                    </div>
                    {ticket.signedAt && (
                      <div className="text-[#475569]">
                        <strong>{t.citizen.certSignedAtLabel}:</strong>{' '}
                        {new Date(ticket.signedAt).toLocaleString()}
                      </div>
                    )}
                    {ticket.signatureLedgerToken && (
                      <div className="pt-1 font-mono text-[11px] text-[#334155] break-all">
                        <span className="font-semibold block">{t.citizen.certLedgerToken}:</span>
                        {ticket.signatureLedgerToken}
                      </div>
                    )}
                  </div>
                </div>
              ) : (
                <p className="text-xs text-[#475569]">
                  {isHumanClosed
                    ? `${t.citizen.certSignedByLabel}: ${ticket.assignedOfficer}`
                    : t.citizen.certAutoClosedSubtitle}
                </p>
              )}
            </div>

            <div className="text-[11px] font-mono text-[#64748B] flex flex-wrap items-center justify-between gap-2 pt-1">
              <span>
                {t.citizen.certPolicyLabel}: {ticket.policyRuleApplied || 'STANDARD_CIVIC_SLA'}
              </span>
              <span>SURAJYA AI · NANDED DISTRICT</span>
            </div>
          </div>
        </div>
      </div>
    </div>
  );

  return typeof document !== 'undefined'
    ? createPortal(modalContent, document.body)
    : modalContent;
};
