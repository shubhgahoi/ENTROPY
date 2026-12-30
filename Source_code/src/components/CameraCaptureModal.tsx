import React, { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  Camera,
  Check,
  Image as ImageIcon,
  Loader2,
  RefreshCw,
  RotateCcw,
  X,
} from 'lucide-react';
import { useLanguage } from '../i18n.tsx';
import {
  captureVideoFrameToDataUrl,
  compressImageFileToDataUrl,
} from '../utils/image.ts';

interface CameraCaptureModalProps {
  isOpen: boolean;
  mode: 'before' | 'after';
  onCapture: (dataUrl: string, fileName: string) => void;
  onClose: () => void;
}

export const CameraCaptureModal: React.FC<CameraCaptureModalProps> = ({
  isOpen,
  mode,
  onCapture,
  onClose,
}) => {
  const { t } = useLanguage();
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const nativeCameraInputRef = useRef<HTMLInputElement | null>(null);
  const galleryInputRef = useRef<HTMLInputElement | null>(null);

  const [facingMode, setFacingMode] = useState<'environment' | 'user'>('environment');
  const [isStarting, setIsStarting] = useState(false);
  const [cameraUnavailable, setCameraUnavailable] = useState(false);
  const [capturedDataUrl, setCapturedDataUrl] = useState<string | null>(null);
  const [capturedFileName, setCapturedFileName] = useState<string>('captured-photo.jpg');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const stopStream = useCallback(() => {
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((track) => {
        try {
          track.stop();
        } catch {
          // Ignore track cleanup error
        }
      });
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
  }, []);

  const startStream = useCallback(
    async (requestedFacing: 'environment' | 'user') => {
      stopStream();
      setErrorMsg(null);
      setCameraUnavailable(false);

      if (
        typeof navigator === 'undefined' ||
        !navigator.mediaDevices ||
        !navigator.mediaDevices.getUserMedia
      ) {
        setCameraUnavailable(true);
        return;
      }

      setIsStarting(true);
      try {
        let stream: MediaStream;
        try {
          stream = await navigator.mediaDevices.getUserMedia({
            video: {
              facingMode: { ideal: requestedFacing },
              width: { ideal: 1280 },
              height: { ideal: 720 },
            },
            audio: false,
          });
        } catch {
          stream = await navigator.mediaDevices.getUserMedia({
            video: true,
            audio: false,
          });
        }

        streamRef.current = stream;
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          try {
            await videoRef.current.play();
          } catch {
            // Autoplay fallback handled by playsInline + muted
          }
        }
      } catch {
        setCameraUnavailable(true);
      } finally {
        setIsStarting(false);
      }
    },
    [stopStream]
  );

  useEffect(() => {
    if (!isOpen) {
      stopStream();
      setCapturedDataUrl(null);
      setErrorMsg(null);
      return;
    }

    if (!capturedDataUrl) {
      void startStream(facingMode);
    }

    return () => {
      stopStream();
    };
  }, [isOpen, facingMode, capturedDataUrl, startStream, stopStream]);

  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, onClose]);

  if (!isOpen || typeof document === 'undefined') return null;

  const handleClickShutter = () => {
    if (!videoRef.current) return;
    const dataUrl = captureVideoFrameToDataUrl(videoRef.current, 1280, 0.86);
    if (!dataUrl) {
      setErrorMsg(t.camera.fallbackNotice);
      setCameraUnavailable(true);
      return;
    }
    const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
    setCapturedFileName(`${mode}-site-${stamp}.jpg`);
    setCapturedDataUrl(dataUrl);
    stopStream();
  };

  const handleFallbackFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      setErrorMsg(null);
      const compressed = await compressImageFileToDataUrl(file, 1280, 0.85);
      setCapturedFileName(file.name || `${mode}-photo.jpg`);
      setCapturedDataUrl(compressed);
      stopStream();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to process image.');
    }
  };

  const handleConfirmUsePhoto = () => {
    if (!capturedDataUrl) return;
    onCapture(capturedDataUrl, capturedFileName);
    stopStream();
    onClose();
  };

  const title = mode === 'before' ? t.camera.titleBefore : t.camera.titleAfter;

  return createPortal(
    <div
      className="fixed inset-0 z-[70] flex items-center justify-center p-3 sm:p-5 bg-[#121417]/65 dark:bg-black/80 backdrop-blur-md"
      role="dialog"
      aria-modal="true"
      aria-labelledby="camera-modal-title"
    >
      <div className="w-full max-w-xl rounded-2xl border border-[#1E2229]/15 dark:border-white/[0.12] bg-[#FCF6DF] dark:bg-[#09090B] text-[#121417] dark:text-[#F9FAFB] shadow-2xl overflow-hidden flex flex-col max-h-[92vh]">
        {/* Header */}
        <div className="flex items-center justify-between gap-3 px-4 py-3.5 sm:px-5 border-b border-[#1E2229]/12 dark:border-white/[0.08] bg-[#FAF4E0]/90 dark:bg-[#111111]">
          <div className="min-w-0">
            <h2
              id="camera-modal-title"
              className="font-display text-base font-semibold flex items-center gap-2"
            >
              <Camera className="w-4 h-4 text-[#16794C] dark:text-[#34D399] shrink-0" strokeWidth={1.85} />
              <span className="break-words">{title}</span>
            </h2>
            <p className="text-[11px] text-[#1E2229]/65 dark:text-[#9CA3AF] mt-0.5 break-words">
              {t.camera.subtitle}
            </p>
          </div>
          <button
            type="button"
            onClick={() => {
              stopStream();
              onClose();
            }}
            aria-label={t.camera.closeBtn}
            className="min-h-[40px] min-w-[40px] rounded-xl border border-[#1E2229]/15 dark:border-white/[0.14] bg-white dark:bg-[#000000] flex items-center justify-center hover:bg-black/5 dark:hover:bg-[#1A1A1F] shrink-0"
          >
            <X className="w-4 h-4" strokeWidth={1.85} />
          </button>
        </div>

        {/* Viewport / Preview */}
        <div className="p-4 sm:p-5 space-y-4 overflow-y-auto">
          <input
            ref={nativeCameraInputRef}
            type="file"
            accept="image/*"
            capture="environment"
            onChange={(e) => void handleFallbackFileChange(e)}
            className="hidden"
          />
          <input
            ref={galleryInputRef}
            type="file"
            accept="image/png,image/jpeg,image/webp"
            onChange={(e) => void handleFallbackFileChange(e)}
            className="hidden"
          />

          {capturedDataUrl ? (
            <div className="space-y-3">
              <div className="text-xs font-medium text-[#16794C] dark:text-[#34D399]">
                {t.camera.readyPreview} · {capturedFileName}
              </div>
              <div className="relative rounded-xl overflow-hidden border border-[#1E2229]/15 dark:border-white/[0.14] bg-black aspect-[4/3]">
                <img
                  src={capturedDataUrl}
                  alt={t.camera.readyPreview}
                  className="w-full h-full object-contain"
                />
              </div>
            </div>
          ) : cameraUnavailable ? (
            <div className="rounded-xl border border-[#1E2229]/12 dark:border-white/[0.10] bg-[#FFFDF5] dark:bg-[#111111] p-5 text-center space-y-4">
              <div className="w-12 h-12 rounded-2xl bg-[#ECFDF5] dark:bg-[#0D2018] text-[#16794C] dark:text-[#34D399] mx-auto flex items-center justify-center">
                <Camera className="w-6 h-6" strokeWidth={1.75} />
              </div>
              <p className="text-xs sm:text-sm text-[#1E2229]/80 dark:text-[#D1D5DB] leading-relaxed max-w-md mx-auto">
                {t.camera.fallbackNotice}
              </p>
              <div className="flex flex-wrap items-center justify-center gap-2.5">
                <button
                  type="button"
                  onClick={() => nativeCameraInputRef.current?.click()}
                  className="dark-btn-glow inline-flex items-center gap-2 min-h-[44px] px-4 rounded-xl bg-[#16794C] text-white dark:bg-[#10B981] dark:text-[#000000] text-xs font-semibold hover:opacity-95"
                >
                  <Camera className="w-4 h-4" strokeWidth={1.85} />
                  <span>{t.camera.openDeviceCamera}</span>
                </button>
                <button
                  type="button"
                  onClick={() => galleryInputRef.current?.click()}
                  className="dark-btn-glow inline-flex items-center gap-2 min-h-[44px] px-4 rounded-xl border border-[#1E2229]/18 dark:border-white/[0.14] bg-white dark:bg-[#000000] text-xs font-medium hover:bg-black/5 dark:hover:bg-[#1A1A1F]"
                >
                  <ImageIcon className="w-4 h-4" strokeWidth={1.75} />
                  <span>{t.camera.chooseGallery}</span>
                </button>
              </div>
            </div>
          ) : (
            <div className="relative rounded-xl overflow-hidden border border-[#1E2229]/20 dark:border-white/[0.14] bg-[#000000] aspect-[4/3]">
              <video
                ref={videoRef}
                autoPlay
                playsInline
                muted
                className="w-full h-full object-cover"
              />
              {/* Viewfinder framing corners */}
              <div className="pointer-events-none absolute inset-4 border border-white/25 rounded-lg" />
              {isStarting && (
                <div className="absolute inset-0 bg-[#000000]/80 flex flex-col items-center justify-center gap-2 text-white text-xs">
                  <Loader2 className="w-6 h-6 animate-spin text-[#34D399]" strokeWidth={1.75} />
                  <span>{t.camera.startingCamera}</span>
                </div>
              )}
            </div>
          )}

          {errorMsg && (
            <div className="p-2.5 rounded-lg bg-[#FEF2F2] dark:bg-[#230E12]/90 border border-[#A63A24]/30 dark:border-[#EF4444]/40 text-xs text-[#A63A24] dark:text-[#FCA5A5]">
              {errorMsg}
            </div>
          )}
        </div>

        {/* Footer Controls */}
        <div className="flex flex-wrap items-center justify-between gap-2.5 px-4 py-3.5 sm:px-5 border-t border-[#1E2229]/12 dark:border-white/[0.08] bg-[#FAF4E0]/90 dark:bg-[#111111]">
          {capturedDataUrl ? (
            <>
              <button
                type="button"
                onClick={() => setCapturedDataUrl(null)}
                className="dark-btn-glow inline-flex items-center gap-1.5 min-h-[44px] px-4 rounded-xl border border-[#1E2229]/18 dark:border-white/[0.14] bg-white dark:bg-[#000000] text-xs font-medium hover:bg-black/5 dark:hover:bg-[#1A1A1F]"
              >
                <RotateCcw className="w-4 h-4" strokeWidth={1.75} />
                <span>{t.camera.retakeBtn}</span>
              </button>
              <button
                type="button"
                onClick={handleConfirmUsePhoto}
                className="dark-btn-glow inline-flex items-center gap-2 min-h-[44px] px-5 rounded-xl bg-[#16794C] text-white dark:bg-[#10B981] dark:text-[#000000] text-xs font-semibold hover:opacity-95"
              >
                <Check className="w-4 h-4" strokeWidth={2} />
                <span>{t.camera.usePhotoBtn}</span>
              </button>
            </>
          ) : (
            <>
              <div className="flex items-center gap-2">
                {!cameraUnavailable && (
                  <button
                    type="button"
                    onClick={() =>
                      setFacingMode((prev) =>
                        prev === 'environment' ? 'user' : 'environment'
                      )
                    }
                    className="dark-btn-glow inline-flex items-center gap-1.5 min-h-[44px] px-3.5 rounded-xl border border-[#1E2229]/18 dark:border-white/[0.14] bg-white dark:bg-[#000000] text-xs font-medium hover:bg-black/5 dark:hover:bg-[#1A1A1F]"
                  >
                    <RefreshCw className="w-3.5 h-3.5" strokeWidth={1.75} />
                    <span>{t.camera.switchCameraBtn}</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => galleryInputRef.current?.click()}
                  className="dark-btn-glow inline-flex items-center gap-1.5 min-h-[44px] px-3.5 rounded-xl border border-[#1E2229]/18 dark:border-white/[0.14] bg-white dark:bg-[#000000] text-xs font-medium hover:bg-black/5 dark:hover:bg-[#1A1A1F]"
                >
                  <ImageIcon className="w-3.5 h-3.5" strokeWidth={1.75} />
                  <span>{t.camera.chooseGallery}</span>
                </button>
              </div>

              {!cameraUnavailable && (
                <button
                  type="button"
                  disabled={isStarting}
                  onClick={handleClickShutter}
                  className="dark-btn-glow inline-flex items-center gap-2 min-h-[44px] px-5 rounded-xl bg-[#16794C] text-white dark:bg-[#10B981] dark:text-[#000000] text-xs font-semibold hover:opacity-95 disabled:opacity-50"
                >
                  <Camera className="w-4 h-4" strokeWidth={1.85} />
                  <span>{t.camera.captureBtn}</span>
                </button>
              )}
            </>
          )}
        </div>
      </div>
    </div>,
    document.body
  );
};
