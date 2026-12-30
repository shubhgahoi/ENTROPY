import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  Award,
  Bot,
  Camera,
  CheckCircle2,
  Crosshair,
  ExternalLink,
  FileAudio,
  Image as ImageIcon,
  Loader2,
  MapPin,
  Mic,
  RotateCcw,
  Send,
  Shield,
  Square,
  Trash2,
  User,
  X,
} from 'lucide-react';
import {
  CategoryMasterRow,
  ChatbotApiResponse,
  ChatbotHistoryItem,
  ChatbotIntent,
  DEFAULT_LOCATION_NAME,
  GrievanceTicket,
  IntakeLanguage,
  IntakeParseDraft,
  NANDED_TALUKAS,
  TalukaName,
  TicketPriority,
} from '../types.ts';
import { useLanguage } from '../i18n.tsx';
import { getStatusTextStyle, isResolvedStatus } from '../utils/format.ts';
import { ClosureCertificateModal } from './ClosureCertificateModal.tsx';
import { CameraCaptureModal } from './CameraCaptureModal.tsx';
import { LocationPinpointModal } from './LocationPinpointModal.tsx';
import { useStandingLocation } from '../hooks/useStandingLocation.ts';
import {
  formatCoordinates,
  getCoordsForLocation,
  resolveLocationFromCoordinates,
} from '../utils/location.ts';
import { compressImageFileToDataUrl } from '../utils/image.ts';
import { safeFetchJson } from '../utils/api.ts';

interface CivicChatbotProps {
  tickets: GrievanceTicket[];
  categories: CategoryMasterRow[];
  onRefreshState: () => Promise<void>;
  onOpenCitizenPortal: () => void;
}

interface ChatDraftState extends IntakeParseDraft {
  idempotencyKey?: string;
  citizenName: string;
  citizenContact: string;
  beforePhotoData: string | null;
  beforePhotoName: string | null;
}

interface FiledReceipt {
  ticket: GrievanceTicket;
  policyRuleApplied: string;
  clusterId?: string;
  reportCount?: number;
  langfuseTraceUrl?: string | null;
}

interface ChatMessageItem {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  timestamp: string;
  sourceLabel?: string;
  intent?: ChatbotIntent;
  attachedPhotoUrl?: string | null;
  draft?: ChatDraftState | null;
  draftError?: string | null;
  isSubmittingDraft?: boolean;
  filedReceipt?: FiledReceipt | null;
  matchedTickets?: GrievanceTicket[];
}

const LANGUAGES: IntakeLanguage[] = ['English', 'हिंदी', 'मराठी'];

function formatMessageTime(iso: string): string {
  try {
    return new Date(iso).toLocaleTimeString([], {
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return '';
  }
}

function renderFormattedText(text: string): React.ReactNode {
  const paragraphs = text.split(/\n+/);
  return paragraphs.map((para, pIdx) => {
    const tokens = para.split(/(\*\*[^*]+\*\*)/g);
    return (
      <p key={pIdx} className={pIdx > 0 ? 'mt-2' : undefined}>
        {tokens.map((tok, tIdx) => {
          if (tok.startsWith('**') && tok.endsWith('**') && tok.length > 4) {
            return (
              <strong key={tIdx} className="font-semibold">
                {tok.slice(2, -2)}
              </strong>
            );
          }
          return <React.Fragment key={tIdx}>{tok}</React.Fragment>;
        })}
      </p>
    );
  });
}

export const CivicChatbot: React.FC<CivicChatbotProps> = ({
  tickets,
  categories,
  onRefreshState,
  onOpenCitizenPortal,
}) => {
  const {
    language,
    setLanguage,
    t,
    translateStatus,
    translatePriority,
    translateTaluka,
    translateDepartment,
    formatSlaLocalized,
  } = useLanguage();

  const makeInitialGreeting = (greetingText: string, sourceLabel: string): ChatMessageItem => ({
    id: 'msg-greeting',
    role: 'assistant',
    text: greetingText,
    timestamp: new Date().toISOString(),
    sourceLabel,
  });

  const [messages, setMessages] = useState<ChatMessageItem[]>(() => [
    makeInitialGreeting(t.chatbot.greeting, t.chatbot.sourceLedger),
  ]);
  const [inputText, setInputText] = useState('');
  const [isSending, setIsSending] = useState(false);
  const [chatError, setChatError] = useState<string | null>(null);

  // Voice recording state
  const [isRecording, setIsRecording] = useState(false);
  const [recordingSeconds, setRecordingSeconds] = useState(0);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const audioChunksRef = useRef<Blob[]>([]);
  const timerRef = useRef<number | null>(null);
  const audioFileInputRef = useRef<HTMLInputElement | null>(null);

  // Staged photo attachment & live camera target ('composer' or draft message id)
  const [stagedPhotoData, setStagedPhotoData] = useState<string | null>(null);
  const [stagedPhotoName, setStagedPhotoName] = useState<string | null>(null);
  const [cameraTarget, setCameraTarget] = useState<'composer' | string | null>(null);
  const photoInputRef = useRef<HTMLInputElement | null>(null);
  const draftPhotoMessageIdRef = useRef<string | null>(null);
  const draftPhotoInputRef = useRef<HTMLInputElement | null>(null);

  // Certificate modal + inline resolution confirmation
  const [certificateTicketId, setCertificateTicketId] = useState<string | null>(null);
  const [confirmingTicketId, setConfirmingTicketId] = useState<string | null>(null);

  // Standing GPS & Location Pinpointing (opt-in on click)
  const {
    location: pinnedLoc,
    fetchStandingGps,
    applyManualPin,
    applyTalukaSelection,
  } = useStandingLocation(false);
  const [pinpointDraftMsgId, setPinpointDraftMsgId] = useState<string | null>(null);

  const messagesEndRef = useRef<HTMLDivElement | null>(null);

  // Keep greeting synced if user hasn't sent any message yet when switching UI language
  useEffect(() => {
    setMessages((prev) => {
      if (prev.length === 1 && prev[0].id === 'msg-greeting') {
        return [makeInitialGreeting(t.chatbot.greeting, t.chatbot.sourceLedger)];
      }
      return prev;
    });
  }, [t.chatbot.greeting, t.chatbot.sourceLedger]);

  // Auto-scroll to latest message
  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [messages, isSending]);

  useEffect(() => {
    return () => {
      if (timerRef.current) window.clearInterval(timerRef.current);
      if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
        try {
          mediaRecorderRef.current.stop();
        } catch {
          // Ignore cleanup errors
        }
      }
    };
  }, []);

  const certificateTicket = useMemo(
    () => tickets.find((tk) => tk.id === certificateTicketId) ?? null,
    [tickets, certificateTicketId]
  );

  // Sync live ticket updates into any rendered tracking cards
  const liveTicketMap = useMemo(() => new Map(tickets.map((tk) => [tk.id, tk])), [tickets]);

  const handleResetChat = () => {
    setMessages([makeInitialGreeting(t.chatbot.greeting, t.chatbot.sourceLedger)]);
    setInputText('');
    setChatError(null);
    setStagedPhotoData(null);
    setStagedPhotoName(null);
  };

  const sendChatMessage = async (opts: {
    text?: string;
    audioBlob?: Blob;
    audioFileName?: string;
    langOverride?: IntakeLanguage;
  }) => {
    const trimmedText = (opts.text ?? '').trim();
    const activeLang = opts.langOverride ?? language;
    const photoForDraft = stagedPhotoData;
    const photoNameForDraft = stagedPhotoName;

    if (!trimmedText && !opts.audioBlob && !photoForDraft) return;
    if (isSending) return;

    setChatError(null);
    setIsSending(true);
    if (!opts.audioBlob) {
      setInputText('');
    }
    setStagedPhotoData(null);
    setStagedPhotoName(null);

    const optimisticUserId = `user-${Date.now()}`;
    const userMsg: ChatMessageItem = {
      id: optimisticUserId,
      role: 'user',
      text: opts.audioBlob
        ? trimmedText || `[Voice message (${activeLang})]`
        : trimmedText || photoNameForDraft || t.chatbot.photoAttachedTag,
      timestamp: new Date().toISOString(),
      attachedPhotoUrl: photoForDraft,
    };

    const historyPayload: ChatbotHistoryItem[] = messages
      .filter((m) => m.id !== 'msg-greeting')
      .slice(-8)
      .map((m) => ({ role: m.role, text: m.text }));

    setMessages((prev) => [...prev, userMsg]);

    try {
      let data: ChatbotApiResponse & { error?: string };
      if (opts.audioBlob) {
        const form = new FormData();
        form.append('audio', opts.audioBlob, opts.audioFileName || 'voice-message.webm');
        form.append('language', activeLang);
        form.append('history', JSON.stringify(historyPayload));
        if (trimmedText) form.append('message', trimmedText);
        if (photoForDraft) {
          const photoBlob = await (await fetch(photoForDraft)).blob();
          form.append('photo', photoBlob, photoNameForDraft || 'before-issue.jpg');
        }
        const resObj = await safeFetchJson<ChatbotApiResponse & { error?: string }>(
          '/api/chatbot',
          {
            method: 'POST',
            body: form,
          }
        );
        data = resObj.data;
      } else {
        const resObj = await safeFetchJson<ChatbotApiResponse & { error?: string }>(
          '/api/chatbot',
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              message: trimmedText,
              language: activeLang,
              history: historyPayload,
              imageDataUrl: photoForDraft,
            }),
          }
        );
        data = resObj.data;
      }

      // Replace placeholder audio transcript label with actual Gemini transcription
      if (opts.audioBlob && data.userTranscript) {
        setMessages((prev) =>
          prev.map((m) =>
            m.id === optimisticUserId ? { ...m, text: data.userTranscript } : m
          )
        );
      }

      const draftState: ChatDraftState | null = data.complaintDraft
        ? (() => {
            const rawDraft = data.complaintDraft;
            const hasUserLocation =
              pinnedLoc.activated && (pinnedLoc.source === 'gps' || pinnedLoc.source === 'pin');
            const usePinnedTaluka =
              pinnedLoc.activated &&
              (pinnedLoc.source === 'pin' ||
                (pinnedLoc.source === 'gps' && rawDraft.taluka === DEFAULT_LOCATION_NAME));
            const effectiveTaluka: TalukaName = usePinnedTaluka
              ? pinnedLoc.taluka
              : rawDraft.taluka;
            const effectiveCoords = hasUserLocation
              ? { lat: pinnedLoc.lat, lng: pinnedLoc.lng, locationSource: pinnedLoc.source }
              : {
                  ...getCoordsForLocation(effectiveTaluka),
                  locationSource: 'default' as const,
                };
            return {
              ...rawDraft,
              idempotencyKey:
                typeof crypto !== 'undefined' && crypto.randomUUID
                  ? crypto.randomUUID()
                  : `chat-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
              taluka: effectiveTaluka,
              lat: effectiveCoords.lat,
              lng: effectiveCoords.lng,
              locationSource: effectiveCoords.locationSource,
              citizenName: '',
              citizenContact: '',
              beforePhotoData: photoForDraft,
              beforePhotoName: photoNameForDraft,
            };
          })()
        : null;

      const assistantMsg: ChatMessageItem = {
        id: `bot-${Date.now()}`,
        role: 'assistant',
        text: data.replyText || t.chatbot.greeting,
        timestamp: new Date().toISOString(),
        sourceLabel: `${t.chatbot.sourceGemini} · ${data.durationMs}ms`,
        intent: data.intent,
        draft: draftState,
        matchedTickets: data.intent === 'TRACK_COMPLAINT' ? data.matchedTickets ?? [] : undefined,
      };

      setMessages((prev) => [...prev, assistantMsg]);
    } catch (err) {
      setChatError(
        err instanceof Error ? err.message : 'Unable to reach Surajya Sathi assistant.'
      );
    } finally {
      setIsSending(false);
    }
  };

  const handleToggleRecording = async () => {
    if (isRecording && mediaRecorderRef.current) {
      mediaRecorderRef.current.stop();
      setIsRecording(false);
      if (timerRef.current) {
        window.clearInterval(timerRef.current);
        timerRef.current = null;
      }
      return;
    }

    if (!navigator.mediaDevices?.getUserMedia) {
      setChatError(t.chatbot.micUnavailable);
      return;
    }

    try {
      setChatError(null);
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const mimeType = MediaRecorder.isTypeSupported('audio/webm') ? 'audio/webm' : 'audio/mp4';
      const recorder = new MediaRecorder(stream, { mimeType });
      audioChunksRef.current = [];

      recorder.ondataavailable = (ev) => {
        if (ev.data.size > 0) audioChunksRef.current.push(ev.data);
      };

      recorder.onstop = () => {
        stream.getTracks().forEach((track) => track.stop());
        const blob = new Blob(audioChunksRef.current, { type: mimeType });
        if (blob.size > 0) {
          void sendChatMessage({
            audioBlob: blob,
            audioFileName: mimeType.includes('mp4') ? 'voice.mp4' : 'voice.webm',
          });
        }
      };

      mediaRecorderRef.current = recorder;
      recorder.start();
      setIsRecording(true);
      setRecordingSeconds(0);
      timerRef.current = window.setInterval(() => {
        setRecordingSeconds((s) => s + 1);
      }, 1000);
    } catch {
      setChatError(t.chatbot.micUnavailable);
    }
  };

  const handleAudioFileUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    void sendChatMessage({ audioBlob: file, audioFileName: file.name });
    e.target.value = '';
  };

  const handleComposerPhotoChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      const compressed = await compressImageFileToDataUrl(file, 1280, 0.85);
      setStagedPhotoData(compressed);
      setStagedPhotoName(file.name);
      setChatError(null);
    } catch (err) {
      setChatError(err instanceof Error ? err.message : 'Photo must be PNG, JPEG, or WebP.');
    }
  };

  const handleDraftPhotoChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    const targetMsgId = draftPhotoMessageIdRef.current;
    e.target.value = '';
    if (!file || !targetMsgId) return;
    try {
      const compressed = await compressImageFileToDataUrl(file, 1280, 0.85);
      setMessages((prev) =>
        prev.map((m) =>
          m.id === targetMsgId && m.draft
            ? {
                ...m,
                draft: {
                  ...m.draft,
                  beforePhotoData: compressed,
                  beforePhotoName: file.name,
                },
              }
            : m
        )
      );
      setChatError(null);
    } catch (err) {
      setChatError(err instanceof Error ? err.message : 'Photo must be PNG, JPEG, or WebP.');
    }
  };

  const updateMessageDraft = (msgId: string, patch: Partial<ChatDraftState>) => {
    setMessages((prev) =>
      prev.map((m) =>
        m.id === msgId && m.draft ? { ...m, draft: { ...m.draft, ...patch } } : m
      )
    );
  };

  const handleSubmitDraftFromChat = async (msgId: string) => {
    const target = messages.find((m) => m.id === msgId);
    if (!target?.draft || target.isSubmittingDraft) return;

    const d = target.draft;
    const mustMaskDraft = Boolean(d.identity_hiding || d.sensitive);
    const idempotencyKey =
      d.idempotencyKey ||
      (typeof crypto !== 'undefined' && crypto.randomUUID
        ? crypto.randomUUID()
        : `chat-${Date.now()}-${msgId}`);
    setMessages((prev) =>
      prev.map((m) =>
        m.id === msgId ? { ...m, isSubmittingDraft: true, draftError: null } : m
      )
    );

    try {
      const res = await fetch('/api/grievances', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          idempotency_key: idempotencyKey,
          clean_description: d.clean_description,
          category_id: d.suggested_category_id,
          taluka: d.taluka,
          locality: mustMaskDraft ? d.taluka : d.locality,
          lat: d.lat ?? (pinnedLoc.activated ? pinnedLoc.lat : undefined),
          lng: d.lng ?? (pinnedLoc.activated ? pinnedLoc.lng : undefined),
          urgency: d.urgency,
          sentiment: d.sentiment,
          confidence: d.confidence,
          citizen_name: mustMaskDraft ? '' : d.citizenName,
          citizen_contact: mustMaskDraft ? '' : d.citizenContact,
          before_photo_data: d.beforePhotoData,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'Failed to file complaint.');
      }

      setMessages((prev) =>
        prev.map((m) =>
          m.id === msgId
            ? {
                ...m,
                isSubmittingDraft: false,
                draft: null,
                filedReceipt: {
                  ticket: data.ticket as GrievanceTicket,
                  policyRuleApplied: data.policyRuleApplied || data.ticket?.policyRuleApplied || '',
                  clusterId: data.cluster?.clusterId,
                  reportCount: data.cluster?.reportCount,
                  langfuseTraceUrl: data.langfuseTraceUrl ?? null,
                },
              }
            : m
        )
      );
      await onRefreshState();
    } catch (err) {
      setMessages((prev) =>
        prev.map((m) =>
          m.id === msgId
            ? {
                ...m,
                isSubmittingDraft: false,
                draftError:
                  err instanceof Error ? err.message : 'Unable to submit grievance.',
              }
            : m
        )
      );
    }
  };

  const handleConfirmTicketResolution = async (ticketId: string) => {
    setConfirmingTicketId(ticketId);
    try {
      const res = await fetch(`/api/grievances/${ticketId}/confirm-resolution`, {
        method: 'POST',
      });
      if (res.ok) {
        await onRefreshState();
      }
    } finally {
      setConfirmingTicketId(null);
    }
  };

  const starterPrompts = [
    t.chatbot.starterSubmitPrompt,
    t.chatbot.starterTrackPrompt,
    t.chatbot.starterInfoPrompt,
  ];

  return (
    <section className="space-y-4 max-w-5xl mx-auto">
      {/* Assistant Header Banner */}
      <div className="animate-fade-lift rounded-2xl bg-[#22332B] dark:bg-[#09090B] border border-[#16794C]/30 dark:border-white/[0.11] px-5 py-4 sm:px-6 sm:py-5 text-white shadow-sm flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-3.5 min-w-0">
          <div className="w-11 h-11 rounded-xl bg-white/10 dark:bg-[#111111] border border-white/15 dark:border-white/[0.12] flex items-center justify-center shrink-0 text-[#A7F3D0] dark:text-[#FF9933]">
            <Bot className="w-6 h-6" strokeWidth={1.75} />
          </div>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2.5">
              <h1 className="font-display text-lg sm:text-xl font-bold tracking-tight text-white dark:text-[#F9FAFB]">
                {t.chatbot.headerTitle}
              </h1>
              <span className="px-2 py-0.5 rounded-md bg-white/12 dark:bg-[#111111] dark:border dark:border-[#10B981]/30 text-[11px] font-medium text-[#D1FAE5] dark:text-[#34D399] whitespace-nowrap">
                {t.chatbot.headerBadge}
              </span>
            </div>
            <p className="text-xs text-white/75 dark:text-[#9CA3AF] mt-0.5 break-words">
              {t.chatbot.headerSubtitle}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <div
            role="group"
            aria-label={t.nav.languageLabel}
            className="inline-flex items-center rounded-xl bg-black/25 dark:bg-[#000000] border border-white/15 dark:border-white/[0.12] p-1 gap-0.5"
          >
            {LANGUAGES.map((langOption) => {
              const active = language === langOption;
              return (
                <button
                  key={langOption}
                  type="button"
                  onClick={() => setLanguage(langOption)}
                  className={`min-h-[32px] px-3 rounded-lg text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                    active
                      ? 'bg-white text-[#121417] dark:bg-[#FF9933] dark:text-[#000000] font-semibold shadow-xs'
                      : 'text-white/80 hover:text-white dark:text-[#9CA3AF] dark:hover:text-[#F9FAFB]'
                  }`}
                >
                  {langOption}
                </button>
              );
            })}
          </div>

          <button
            type="button"
            onClick={handleResetChat}
            aria-label={t.chatbot.resetBtnAria}
            title={t.chatbot.resetBtnAria}
            className="dark-btn-glow min-h-[40px] min-w-[40px] rounded-xl bg-black/25 dark:bg-[#111111] border border-white/15 dark:border-white/[0.14] text-white/85 hover:text-white hover:bg-black/35 dark:hover:bg-[#18181B] flex items-center justify-center transition-colors shrink-0"
          >
            <RotateCcw className="w-4 h-4" strokeWidth={1.75} />
          </button>
        </div>
      </div>

      {/* Verified Governance Guardrails Banner */}
      <div className="rounded-xl border border-[#9A5D00]/25 dark:border-[#FF9933]/30 bg-[#FFF8EB] dark:bg-[#111111] px-4 py-3 flex items-start gap-2.5 text-xs text-[#78350F] dark:text-[#FFB700]">
        <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" strokeWidth={1.85} />
        <p className="leading-relaxed">
          <strong className="font-semibold">{t.chatbot.guardrailLabel}</strong>{' '}
          {t.chatbot.guardrailText}
        </p>
      </div>

      {/* Main Conversational Surface */}
      <div className="animate-fade-lift rounded-2xl border border-[#1E2229]/12 dark:border-white/[0.11] bg-[#FFFDF5] dark:bg-[#09090B] shadow-sm flex flex-col overflow-hidden">
        {/* Scrollable Chat Stream */}
        <div className="max-h-[60vh] sm:max-h-[65vh] min-h-[400px] overflow-y-auto touch-pan-y p-4 sm:p-6 space-y-5">
          {messages.map((msg) => {
            if (msg.role === 'user') {
              return (
                <div key={msg.id} className="flex justify-end items-start gap-2.5">
                  <div className="max-w-[85%] sm:max-w-[75%] space-y-1.5">
                    <div className="rounded-2xl rounded-tr-sm bg-[#16794C] text-white dark:bg-[#FF9933] dark:text-[#000000] px-4 py-3 text-sm leading-relaxed shadow-xs">
                      {msg.attachedPhotoUrl && (
                        <img
                          src={msg.attachedPhotoUrl}
                          alt={t.citizen.beforeIssue}
                          className="w-44 h-28 object-cover rounded-lg mb-2 border border-white/25 dark:border-black/15"
                        />
                      )}
                      <div className="break-words">{msg.text}</div>
                      <div className="mt-1.5 text-[10px] font-mono opacity-75 text-right tabular-nums">
                        {formatMessageTime(msg.timestamp)}
                      </div>
                    </div>
                  </div>
                  <div className="w-8 h-8 rounded-full bg-[#FAF4E0] dark:bg-[#111111] border border-[#1E2229]/12 dark:border-white/[0.14] flex items-center justify-center shrink-0 text-[#121417] dark:text-[#F9FAFB]">
                    <User className="w-4 h-4" strokeWidth={1.75} />
                  </div>
                </div>
              );
            }

            return (
              <div key={msg.id} className="flex items-start gap-3">
                <div className="w-8 h-8 rounded-full bg-[#ECFDF5] dark:bg-[#111111] border border-[#16794C]/25 dark:border-[#10B981]/30 flex items-center justify-center shrink-0 text-[#16794C] dark:text-[#34D399]">
                  <Bot className="w-4 h-4" strokeWidth={1.85} />
                </div>

                <div className="flex-1 min-w-0 max-w-[92%] sm:max-w-[82%] space-y-3">
                  {/* Bot Text Bubble */}
                  <div className="rounded-2xl rounded-tl-sm bg-[#FAF4E0]/85 dark:bg-[#111111] border border-[#1E2229]/10 dark:border-white/[0.11] px-4 py-3.5 text-sm leading-relaxed text-[#121417] dark:text-[#F9FAFB] break-words">
                    <div>{renderFormattedText(msg.text)}</div>
                    <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono text-[#1E2229]/55 dark:text-[#9CA3AF]">
                      <span className="tabular-nums">{formatMessageTime(msg.timestamp)}</span>
                      {msg.sourceLabel && <span>{msg.sourceLabel}</span>}
                    </div>
                  </div>

                  {/* Interactive Complaint Submission Draft Card */}
                  {msg.draft && (
                    <div className="rounded-2xl border border-[#1E2229]/12 dark:border-white/[0.11] bg-[#FAF4E0]/60 dark:bg-[#111111] p-4 sm:p-5 space-y-3.5 text-xs">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="font-display text-sm font-semibold text-[#121417] dark:text-[#F9FAFB]">
                          {t.chatbot.draftCardTitle}
                        </div>
                        <span className="font-mono text-[11px] text-[#16794C] dark:text-[#34D399] tabular-nums">
                          {Math.round(msg.draft.confidence * 100)}% {t.citizen.confSuffix}
                        </span>
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        <div className="p-2.5 rounded-lg bg-white dark:bg-[#000000] border border-[#1E2229]/12 dark:border-white/[0.12]">
                          <span className="block text-[10px] text-[#1E2229]/60 dark:text-[#9CA3AF] mb-1">
                            {t.chatbot.draftCategory}
                          </span>
                          {categories.length > 0 ? (
                            <select
                              value={msg.draft.suggested_category_id}
                              onChange={(e) => {
                                const chosen = categories.find((c) => c.id === e.target.value);
                                if (!chosen) return;
                                updateMessageDraft(msg.id, {
                                  suggested_category_id: chosen.id,
                                  suggested_category_name: chosen.category_name,
                                  department: chosen.department,
                                  sla_days: chosen.sla_days,
                                  sensitive: chosen.sensitive,
                                  identity_hiding: chosen.identity_hiding,
                                  auto_resolution_allowed: chosen.auto_resolution_allowed,
                                });
                              }}
                              className="w-full font-semibold text-xs text-[#121417] dark:text-[#F9FAFB] bg-transparent focus:outline-none"
                            >
                              {categories.map((cat) => (
                                <option
                                  key={cat.id}
                                  value={cat.id}
                                  className="bg-white dark:bg-[#000000]"
                                >
                                  {cat.category_name}
                                </option>
                              ))}
                            </select>
                          ) : (
                            <span className="font-semibold text-[#121417] dark:text-[#F9FAFB]">
                              {msg.draft.suggested_category_name}
                            </span>
                          )}
                        </div>

                        <div className="p-2.5 rounded-lg bg-white dark:bg-[#000000] border border-[#1E2229]/12 dark:border-white/[0.12]">
                          <span className="block text-[10px] text-[#1E2229]/60 dark:text-[#9CA3AF]">
                            {t.chatbot.draftDepartment} · {t.chatbot.draftSla}
                          </span>
                          <span className="font-semibold text-[#121417] dark:text-[#F9FAFB]">
                            {translateDepartment(msg.draft.department)} · {msg.draft.sla_days}{' '}
                            {t.chatbot.draftDaysSuffix}
                          </span>
                        </div>
                      </div>

                      {(msg.draft.identity_hiding || msg.draft.sensitive) && (
                        <div className="p-2.5 rounded-lg bg-[#FFF8EB] dark:bg-[#1C1206] border border-[#9A5D00]/25 dark:border-[#FF9933]/35 text-[#78350F] dark:text-[#FFB700] flex items-center gap-2">
                          <Shield className="w-4 h-4 shrink-0" strokeWidth={1.75} />
                          <span>{t.chatbot.draftIdentityMaskedNotice}</span>
                        </div>
                      )}

                      <div className="space-y-1">
                        <label className="block text-[11px] font-medium text-[#1E2229]/75 dark:text-[#D1D5DB]">
                          {t.chatbot.draftDescription}
                        </label>
                        <textarea
                          rows={2}
                          value={msg.draft.clean_description}
                          onChange={(e) =>
                            updateMessageDraft(msg.id, { clean_description: e.target.value })
                          }
                          className="w-full p-2.5 rounded-lg bg-white dark:bg-[#000000] border border-[#1E2229]/15 dark:border-white/[0.14] text-xs text-[#121417] dark:text-[#F9FAFB] focus:outline-none focus:border-[#1E2229]/40 dark:focus:border-[#FF9933]/60"
                        />
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                        <label className="block space-y-1">
                          <span className="text-[11px] text-[#1E2229]/70 dark:text-[#9CA3AF]">
                            {t.chatbot.draftTaluka}
                          </span>
                          <select
                            value={msg.draft.taluka}
                            onChange={(e) => {
                              const nextTaluka = e.target.value as TalukaName;
                              applyTalukaSelection(nextTaluka);
                              const coords =
                                pinnedLoc.source === 'gps' || pinnedLoc.source === 'pin'
                                  ? {
                                      lat: msg.draft?.lat ?? pinnedLoc.lat,
                                      lng: msg.draft?.lng ?? pinnedLoc.lng,
                                    }
                                  : getCoordsForLocation(nextTaluka);
                              updateMessageDraft(msg.id, {
                                taluka: nextTaluka,
                                lat: coords.lat,
                                lng: coords.lng,
                              });
                            }}
                            className="w-full min-h-[38px] px-2.5 rounded-lg bg-white dark:bg-[#000000] border border-[#1E2229]/15 dark:border-white/[0.14] text-[#121417] dark:text-[#F9FAFB] text-xs"
                          >
                            {NANDED_TALUKAS.map((tk) => (
                              <option key={tk} value={tk}>
                                {translateTaluka(tk)}
                              </option>
                            ))}
                          </select>
                        </label>

                        <label className="block space-y-1">
                          <span className="text-[11px] text-[#1E2229]/70 dark:text-[#9CA3AF]">
                            {t.chatbot.draftLocality}
                          </span>
                          <input
                            type="text"
                            value={msg.draft.locality}
                            onChange={(e) =>
                              updateMessageDraft(msg.id, { locality: e.target.value })
                            }
                            className="w-full min-h-[38px] px-2.5 rounded-lg bg-white dark:bg-[#000000] border border-[#1E2229]/15 dark:border-white/[0.14] text-[#121417] dark:text-[#F9FAFB] text-xs"
                          />
                        </label>

                        <label className="block space-y-1">
                          <span className="text-[11px] text-[#1E2229]/70 dark:text-[#9CA3AF]">
                            {t.chatbot.draftUrgency}
                          </span>
                          <select
                            value={msg.draft.urgency}
                            onChange={(e) =>
                              updateMessageDraft(msg.id, {
                                urgency: e.target.value as TicketPriority,
                              })
                            }
                            className="w-full min-h-[38px] px-2.5 rounded-lg bg-white dark:bg-[#000000] border border-[#1E2229]/15 dark:border-white/[0.14] text-[#121417] dark:text-[#F9FAFB] text-xs"
                          >
                            {(['Critical', 'High', 'Medium', 'Low'] as TicketPriority[]).map(
                              (u) => (
                                <option key={u} value={u}>
                                  {translatePriority(u)}
                                </option>
                              )
                            )}
                          </select>
                        </label>
                      </div>

                      <div className="rounded-lg bg-white dark:bg-[#000000] border border-[#1E2229]/12 dark:border-white/[0.12] px-3 py-2 flex flex-wrap items-center justify-between gap-2">
                        <div className="space-y-0.5 min-w-0">
                          <div className="text-[10px] text-[#1E2229]/60 dark:text-[#9CA3AF]">
                            {t.locationPicker.coordinatesLabel}
                          </div>
                          <div className="font-mono text-[11px] text-[#16794C] dark:text-[#34D399] tabular-nums">
                            {msg.draft.locationSource === 'gps' || msg.draft.locationSource === 'pin'
                              ? formatCoordinates(
                                  msg.draft.lat ?? pinnedLoc.lat,
                                  msg.draft.lng ?? pinnedLoc.lng
                                )
                              : formatCoordinates(
                                  getCoordsForLocation(msg.draft.taluka).lat,
                                  getCoordsForLocation(msg.draft.taluka).lng
                                )}
                          </div>
                        </div>
                        <div className="flex items-center gap-1.5 shrink-0">
                          <button
                            type="button"
                            onClick={() => setPinpointDraftMsgId(msg.id)}
                            className="dark-btn-glow inline-flex items-center gap-1 min-h-[34px] px-2.5 rounded-lg border border-[#16794C]/30 dark:border-[#10B981]/35 bg-white dark:bg-[#111111] text-[11px] font-medium text-[#16794C] dark:text-[#34D399] hover:bg-[#FAF4E0] dark:hover:bg-[#18181B]"
                          >
                            <MapPin className="w-3.5 h-3.5" strokeWidth={1.85} />
                            <span>{t.locationPicker.pinpointBtn}</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              fetchStandingGps();
                              if (typeof navigator !== 'undefined' && navigator.geolocation) {
                                navigator.geolocation.getCurrentPosition(
                                  (pos) => {
                                    const resolved = resolveLocationFromCoordinates(
                                      pos.coords.latitude,
                                      pos.coords.longitude
                                    );
                                    updateMessageDraft(msg.id, {
                                      taluka: resolved.taluka,
                                      lat: resolved.lat,
                                      lng: resolved.lng,
                                      locationSource: 'gps',
                                    });
                                  },
                                  () => {
                                    const fallback = getCoordsForLocation(DEFAULT_LOCATION_NAME);
                                    updateMessageDraft(msg.id, {
                                      taluka: DEFAULT_LOCATION_NAME,
                                      lat: fallback.lat,
                                      lng: fallback.lng,
                                      locationSource: 'default',
                                    });
                                  },
                                  { enableHighAccuracy: true, timeout: 7000, maximumAge: 15_000 }
                                );
                              }
                            }}
                            className="dark-btn-glow inline-flex items-center gap-1 min-h-[34px] px-2.5 rounded-lg border border-[#1E2229]/15 dark:border-white/[0.14] bg-white dark:bg-[#111111] text-[#121417] dark:text-[#D1D5DB] hover:bg-[#FAF4E0] dark:hover:bg-[#18181B] text-[11px] font-medium"
                          >
                            <Crosshair className="w-3.5 h-3.5 text-[#16794C] dark:text-[#34D399]" strokeWidth={1.85} />
                            <span>{t.locationPicker.detectGpsBtn}</span>
                          </button>
                        </div>
                      </div>

                      {!(msg.draft.identity_hiding || msg.draft.sensitive) && (
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                          <input
                            type="text"
                            value={msg.draft.citizenName}
                            onChange={(e) =>
                              updateMessageDraft(msg.id, { citizenName: e.target.value })
                            }
                            placeholder={t.chatbot.draftNameLabel}
                            className="min-h-[38px] px-2.5 rounded-lg bg-white dark:bg-[#000000] border border-[#1E2229]/15 dark:border-white/[0.14] text-[#121417] dark:text-[#F9FAFB] text-xs"
                          />
                          <input
                            type="text"
                            value={msg.draft.citizenContact}
                            onChange={(e) =>
                              updateMessageDraft(msg.id, { citizenContact: e.target.value })
                            }
                            placeholder={t.chatbot.draftPhoneLabel}
                            className="min-h-[38px] px-2.5 rounded-lg bg-white dark:bg-[#000000] border border-[#1E2229]/15 dark:border-white/[0.14] text-[#121417] dark:text-[#F9FAFB] text-xs"
                          />
                        </div>
                      )}

                      {msg.draft.beforePhotoData && (
                        <div className="flex items-center gap-3 p-2 rounded-lg bg-white dark:bg-[#000000] border border-[#1E2229]/12 dark:border-white/[0.12]">
                          <img
                            src={msg.draft.beforePhotoData}
                            alt={t.citizen.beforeIssue}
                            className="w-12 h-12 rounded object-cover"
                          />
                          <span className="flex-1 break-words font-medium text-[#121417] dark:text-[#F9FAFB]">
                            {msg.draft.beforePhotoName || t.chatbot.photoAttachedTag}
                          </span>
                          <button
                            type="button"
                            onClick={() =>
                              updateMessageDraft(msg.id, {
                                beforePhotoData: null,
                                beforePhotoName: null,
                              })
                            }
                            className="p-1.5 text-[#A63A24] dark:text-[#FCA5A5] hover:bg-black/5 dark:hover:bg-white/[0.06] rounded"
                            aria-label={t.citizen.removePhotoLabel}
                          >
                            <Trash2 className="w-3.5 h-3.5" strokeWidth={1.75} />
                          </button>
                        </div>
                      )}

                      {msg.draftError && (
                        <div className="p-2.5 rounded-lg bg-[#FEF2F2] dark:bg-[#230E12]/90 border border-[#A63A24]/30 dark:border-[#EF4444]/40 text-[#A63A24] dark:text-[#FCA5A5]">
                          {msg.draftError}
                        </div>
                      )}

                      <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <button
                            type="button"
                            onClick={() => setCameraTarget(msg.id)}
                            className="dark-btn-glow inline-flex items-center gap-1.5 min-h-[38px] px-3 rounded-lg border border-[#16794C]/30 dark:border-[#10B981]/35 bg-white dark:bg-[#000000] text-xs font-medium text-[#16794C] dark:text-[#34D399] hover:bg-[#FAF4E0] dark:hover:bg-[#18181B]"
                          >
                            <Camera className="w-3.5 h-3.5" strokeWidth={1.85} />
                            <span>{t.chatbot.clickPhotoBtn}</span>
                          </button>

                          <button
                            type="button"
                            onClick={() => {
                              draftPhotoMessageIdRef.current = msg.id;
                              draftPhotoInputRef.current?.click();
                            }}
                            className="dark-btn-glow inline-flex items-center gap-1.5 min-h-[38px] px-3 rounded-lg border border-[#1E2229]/15 dark:border-white/[0.14] bg-white dark:bg-[#000000] text-[#121417] dark:text-[#D1D5DB] text-xs font-medium hover:bg-[#FAF4E0] dark:hover:bg-[#18181B]"
                          >
                            <ImageIcon className="w-3.5 h-3.5" strokeWidth={1.75} />
                            <span>
                              {msg.draft.beforePhotoData
                                ? t.citizen.changePhoto
                                : t.chatbot.uploadPhotoBtn}
                            </span>
                          </button>
                        </div>

                        <button
                          type="button"
                          disabled={msg.isSubmittingDraft}
                          onClick={() => void handleSubmitDraftFromChat(msg.id)}
                          className="dark-btn-glow inline-flex items-center gap-2 min-h-[40px] px-4 rounded-xl bg-[#16794C] text-white dark:bg-[#FF9933] dark:text-[#000000] text-xs font-semibold hover:opacity-95 disabled:opacity-50"
                        >
                          {msg.isSubmittingDraft ? (
                            <Loader2 className="w-3.5 h-3.5 animate-spin" strokeWidth={1.75} />
                          ) : (
                            <Send className="w-3.5 h-3.5" strokeWidth={1.75} />
                          )}
                          <span>
                            {msg.isSubmittingDraft
                              ? t.chatbot.draftSubmitting
                              : t.chatbot.draftConfirmSubmitBtn}
                          </span>
                        </button>
                      </div>
                    </div>
                  )}

                  {/* Filed Grievance Receipt Card */}
                  {msg.filedReceipt && (
                    <div className="rounded-2xl border border-[#16794C]/30 dark:border-[#10B981]/30 bg-[#ECFDF5] dark:bg-[#0D2018] p-4 space-y-2 text-xs">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="inline-flex items-center gap-1.5 font-semibold text-[#16794C] dark:text-[#34D399]">
                          <CheckCircle2 className="w-4 h-4" strokeWidth={1.85} />
                          <span>
                            {t.chatbot.draftFiledSuccess} {msg.filedReceipt.ticket.id}
                          </span>
                        </div>
                        {msg.filedReceipt.langfuseTraceUrl && (
                          <a
                            href={msg.filedReceipt.langfuseTraceUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1 font-mono text-[11px] text-[#5B3E8C] dark:text-[#FFB700] underline"
                          >
                            {t.citizen.langfuseTrace}
                            <ExternalLink className="w-3 h-3" strokeWidth={1.75} />
                          </a>
                        )}
                      </div>

                      <div className="text-[#121417] dark:text-[#D1D5DB] font-mono text-[11px] space-y-1">
                        <div>
                          {t.chatbot.draftFiledPolicy} {msg.filedReceipt.policyRuleApplied}
                        </div>
                        <div>
                          {translateTaluka(msg.filedReceipt.ticket.taluka)} ·{' '}
                          {translateStatus(msg.filedReceipt.ticket.status)} ·{' '}
                          {msg.filedReceipt.ticket.assignedOfficer}
                        </div>
                        {msg.filedReceipt.clusterId && (
                          <div>
                            {t.citizen.clusterLabel} {msg.filedReceipt.clusterId} (
                            {msg.filedReceipt.reportCount ?? 1} {t.citizen.reportsWord})
                          </div>
                        )}
                      </div>

                      <div className="pt-1">
                        <button
                          type="button"
                          onClick={onOpenCitizenPortal}
                          className="dark-btn-glow inline-flex items-center gap-1.5 min-h-[34px] px-3 rounded-lg bg-white dark:bg-[#000000] border border-[#1E2229]/15 dark:border-white/[0.14] text-xs font-medium text-[#121417] dark:text-[#F9FAFB]"
                        >
                          <span>{t.chatbot.draftViewInPortal}</span>
                        </button>
                      </div>
                    </div>
                  )}

                  {/* Live Tracked Tickets Cards */}
                  {msg.intent === 'TRACK_COMPLAINT' && msg.matchedTickets && (
                    <div className="space-y-2.5">
                      {msg.matchedTickets.length === 0 ? (
                        <div className="rounded-xl border border-[#1E2229]/12 dark:border-white/[0.11] bg-white dark:bg-[#111111] px-4 py-3 text-xs text-[#1E2229]/70 dark:text-[#9CA3AF]">
                          {t.chatbot.trackedNoMatch}
                        </div>
                      ) : (
                        <>
                          <div className="text-[11px] font-mono text-[#1E2229]/60 dark:text-[#9CA3AF]">
                            {t.chatbot.trackedResultsTitle} ({msg.matchedTickets.length})
                          </div>
                          {msg.matchedTickets.map((snapTk) => {
                            const tk = liveTicketMap.get(snapTk.id) ?? snapTk;
                            const resolved = isResolvedStatus(tk.status);
                            const slaInfo = formatSlaLocalized(tk.slaDeadline, tk.status);
                            return (
                              <div
                                key={tk.id}
                                className="rounded-xl border border-[#1E2229]/12 dark:border-white/[0.11] bg-white dark:bg-[#111111] p-3.5 space-y-2 text-xs shadow-2xs"
                              >
                                <div className="flex flex-wrap items-center justify-between gap-2">
                                  <div className="flex flex-wrap items-center gap-2 font-mono text-[11px]">
                                    <span className="font-semibold text-[#121417] dark:text-[#F9FAFB]">
                                      {tk.id}
                                    </span>
                                    <span aria-hidden="true">·</span>
                                    <span className="text-[#1E2229]/70 dark:text-[#9CA3AF]">
                                      {translateTaluka(tk.taluka)}
                                    </span>
                                    <span aria-hidden="true">·</span>
                                    <span className="text-[#1E2229]/70 dark:text-[#9CA3AF]">
                                      {translatePriority(tk.priority)}
                                    </span>
                                  </div>
                                  <span
                                    className={`text-[11px] font-semibold ${getStatusTextStyle(
                                      tk.status
                                    )}`}
                                  >
                                    {translateStatus(tk.status)}
                                  </span>
                                </div>

                                <div className="font-medium text-sm text-[#121417] dark:text-[#F9FAFB] break-words">
                                  {tk.title}
                                </div>

                                <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-[#1E2229]/70 dark:text-[#9CA3AF]">
                                  <span>{translateDepartment(String(tk.department))}</span>
                                  <span>
                                    {t.chatbot.trackedOfficerLabel} {tk.assignedOfficer}
                                  </span>
                                  <span className="font-mono tabular-nums">
                                    {t.chatbot.trackedSlaLabel} {slaInfo.label}
                                  </span>
                                  {(tk.identityMasked || tk.sensitiveFlag) && (
                                    <span className="inline-flex items-center gap-1 text-[#5B3E8C] dark:text-[#FFB700] font-medium">
                                      <Shield className="w-3 h-3" strokeWidth={1.75} />
                                      {t.officer.privacyZoneMasked}
                                    </span>
                                  )}
                                </div>

                                {tk.resolutionNotes && (
                                  <p className="text-[11px] text-[#16794C] dark:text-[#34D399] bg-[#ECFDF5] dark:bg-[#0D2018] border border-[#16794C]/20 dark:border-[#10B981]/25 rounded-lg px-2.5 py-1.5 break-words">
                                    {tk.resolutionNotes}
                                  </p>
                                )}

                                <div className="flex flex-wrap items-center gap-2 pt-1">
                                  {resolved && (
                                    <button
                                      type="button"
                                      onClick={() => setCertificateTicketId(tk.id)}
                                      className="dark-btn-glow inline-flex items-center gap-1.5 min-h-[34px] px-3 rounded-lg bg-[#FFF8EB] text-[#78350F] dark:bg-[#000000] dark:text-[#FFB700] border border-[#9A5D00]/25 dark:border-[#FF9933]/30 text-[11px] font-semibold"
                                    >
                                      <Award className="w-3.5 h-3.5" strokeWidth={1.75} />
                                      <span>{t.chatbot.trackedCertBtn}</span>
                                    </button>
                                  )}

                                  {resolved && !tk.citizenConfirmedResolution && (
                                    <button
                                      type="button"
                                      disabled={confirmingTicketId === tk.id}
                                      onClick={() => void handleConfirmTicketResolution(tk.id)}
                                      className="dark-btn-glow inline-flex items-center gap-1.5 min-h-[34px] px-3 rounded-lg bg-[#ECFDF5] text-[#16794C] dark:bg-[#0D2018] dark:text-[#34D399] border border-[#16794C]/25 dark:border-[#10B981]/30 text-[11px] font-semibold disabled:opacity-50"
                                    >
                                      {confirmingTicketId === tk.id ? (
                                        <Loader2
                                          className="w-3 h-3 animate-spin"
                                          strokeWidth={1.75}
                                        />
                                      ) : (
                                        <CheckCircle2 className="w-3.5 h-3.5" strokeWidth={1.75} />
                                      )}
                                      <span>{t.chatbot.trackedConfirmBtn}</span>
                                    </button>
                                  )}

                                  <button
                                    type="button"
                                    onClick={onOpenCitizenPortal}
                                    className="dark-btn-glow inline-flex items-center gap-1 min-h-[34px] px-3 rounded-lg border border-[#1E2229]/15 dark:border-white/[0.14] text-[#121417] dark:text-[#D1D5DB] text-[11px] font-medium hover:bg-[#FAF4E0] dark:hover:bg-[#18181B]"
                                  >
                                    <span>{t.chatbot.trackedOpenPortalBtn}</span>
                                  </button>
                                </div>
                              </div>
                            );
                          })}
                        </>
                      )}
                    </div>
                  )}
                </div>
              </div>
            );
          })}

          {isSending && (
            <div className="flex items-start gap-3">
              <div className="w-8 h-8 rounded-full bg-[#ECFDF5] dark:bg-[#111111] border border-[#16794C]/25 dark:border-[#10B981]/30 flex items-center justify-center shrink-0 text-[#16794C] dark:text-[#34D399]">
                <Loader2 className="w-4 h-4 animate-spin" strokeWidth={1.85} />
              </div>
              <div className="rounded-2xl rounded-tl-sm bg-[#FAF4E0]/80 dark:bg-[#111111] border border-[#1E2229]/10 dark:border-white/[0.11] px-4 py-3 text-xs text-[#1E2229]/75 dark:text-[#D1D5DB]">
                {t.chatbot.thinkingLabel}
              </div>
            </div>
          )}

          {chatError && (
            <div className="rounded-xl bg-[#FEF2F2] dark:bg-[#230E12]/90 border border-[#A63A24]/30 dark:border-[#EF4444]/40 px-4 py-2.5 text-xs text-[#A63A24] dark:text-[#FCA5A5] flex items-center justify-between gap-2">
              <span>{chatError}</span>
              <button
                type="button"
                onClick={() => setChatError(null)}
                aria-label={t.citizen.certCloseBtn}
                className="p-1 hover:bg-black/5 dark:hover:bg-white/[0.06] rounded"
              >
                <X className="w-3.5 h-3.5" strokeWidth={1.75} />
              </button>
            </div>
          )}

          <div ref={messagesEndRef} />
        </div>

        {/* Bottom Starter Prompts + Voice & Text Composer */}
        <div className="border-t border-[#1E2229]/10 dark:border-white/[0.09] bg-[#FAF4E0]/75 dark:bg-[#111111] p-3.5 sm:p-4 space-y-3">
          {/* Quick Starter Chips */}
          <div className="flex flex-wrap gap-2">
            {starterPrompts.map((prompt, idx) => (
              <button
                key={idx}
                type="button"
                disabled={isSending || isRecording}
                onClick={() => void sendChatMessage({ text: prompt })}
                className="text-left text-xs px-3 py-1.5 rounded-lg border border-[#1E2229]/12 dark:border-white/[0.12] bg-white dark:bg-[#000000] text-[#1E2229]/85 dark:text-[#D1D5DB] hover:bg-[#FAF4E0] dark:hover:bg-[#18181B] transition-colors break-words disabled:opacity-50"
              >
                {prompt}
              </button>
            ))}
          </div>

          {/* Staged Photo or Recording Indicator */}
          {stagedPhotoData && (
            <div className="flex items-center gap-2.5 px-3 py-2 rounded-xl bg-white dark:bg-[#000000] border border-[#16794C]/25 dark:border-[#10B981]/35 text-xs w-fit">
              <img
                src={stagedPhotoData}
                alt={t.citizen.beforeIssue}
                className="w-8 h-8 rounded object-cover"
              />
              <span className="max-w-[180px] truncate font-medium text-[#121417] dark:text-[#F9FAFB]">
                {stagedPhotoName || t.chatbot.photoAttachedTag}
              </span>
              <button
                type="button"
                onClick={() => {
                  setStagedPhotoData(null);
                  setStagedPhotoName(null);
                }}
                aria-label={t.citizen.removePhotoLabel}
                className="p-1 text-[#A63A24] dark:text-[#FCA5A5]"
              >
                <X className="w-3.5 h-3.5" strokeWidth={1.75} />
              </button>
            </div>
          )}

          {isRecording && (
            <div className="flex items-center justify-between gap-3 px-3.5 py-2 rounded-xl bg-[#FEF2F2] dark:bg-[#230E12]/90 border border-[#A63A24]/30 dark:border-[#EF4444]/40 text-xs text-[#A63A24] dark:text-[#FCA5A5]">
              <span className="font-medium">
                {t.chatbot.recordingBanner.replace('{lang}', language)} (
                <span className="font-mono tabular-nums">{recordingSeconds}s</span>)
              </span>
              <button
                type="button"
                onClick={handleToggleRecording}
                className="inline-flex items-center gap-1.5 px-3 py-1 rounded-lg bg-[#A63A24] dark:bg-[#EF4444] text-white font-semibold"
              >
                <Square className="w-3 h-3" strokeWidth={2} />
                <span>{t.chatbot.stopVoiceBtn}</span>
              </button>
            </div>
          )}

          {/* Hidden File Inputs */}
          <input
            ref={audioFileInputRef}
            type="file"
            accept="audio/*"
            onChange={handleAudioFileUpload}
            className="hidden"
          />
          <input
            ref={photoInputRef}
            type="file"
            accept="image/png,image/jpeg,image/webp"
            onChange={handleComposerPhotoChange}
            className="hidden"
          />
          <input
            ref={draftPhotoInputRef}
            type="file"
            accept="image/png,image/jpeg,image/webp"
            onChange={handleDraftPhotoChange}
            className="hidden"
          />

          {/* Composer Row */}
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void sendChatMessage({ text: inputText });
            }}
            className="flex flex-wrap sm:flex-nowrap items-center gap-2"
          >
            <input
              type="text"
              value={inputText}
              onChange={(e) => setInputText(e.target.value)}
              disabled={isSending || isRecording}
              placeholder={t.chatbot.inputPlaceholder.replace('{lang}', language)}
              className="w-full sm:flex-1 min-h-[44px] px-4 rounded-xl bg-white dark:bg-[#000000] border border-[#1E2229]/15 dark:border-white/[0.14] text-sm text-[#121417] dark:text-[#F9FAFB] placeholder:text-[#1E2229]/45 dark:placeholder:text-[#9CA3AF]/60 focus:outline-none focus:border-[#16794C] dark:focus:border-[#FF9933]"
            />

            <div className="flex items-center gap-1.5 w-full sm:w-auto justify-end shrink-0">
              <button
                type="button"
                onClick={handleToggleRecording}
                disabled={isSending}
                className={`dark-btn-glow inline-flex items-center gap-1.5 min-h-[44px] px-3 rounded-xl border text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                  isRecording
                    ? 'bg-[#A63A24] dark:bg-[#EF4444] text-white border-[#A63A24] dark:border-[#EF4444]'
                    : 'bg-white dark:bg-[#000000] border-[#16794C]/30 dark:border-[#10B981]/35 text-[#16794C] dark:text-[#34D399] hover:bg-[#FAF4E0] dark:hover:bg-[#18181B]'
                }`}
              >
                {isRecording ? (
                  <Square className="w-3.5 h-3.5" strokeWidth={1.85} />
                ) : (
                  <Mic className="w-4 h-4" strokeWidth={1.85} />
                )}
                <span>{isRecording ? t.chatbot.stopVoiceBtn : t.chatbot.voiceBtn}</span>
              </button>

              <button
                type="button"
                onClick={() => audioFileInputRef.current?.click()}
                disabled={isSending || isRecording}
                aria-label={t.chatbot.uploadAudioAria}
                title={t.chatbot.uploadAudioAria}
                className="dark-btn-glow min-h-[44px] min-w-[44px] rounded-xl border border-[#1E2229]/15 dark:border-white/[0.14] bg-white dark:bg-[#000000] text-[#121417] dark:text-[#D1D5DB] hover:bg-[#FAF4E0] dark:hover:bg-[#18181B] flex items-center justify-center shrink-0 disabled:opacity-50"
              >
                <FileAudio className="w-4 h-4" strokeWidth={1.75} />
              </button>

              <button
                type="button"
                onClick={() => setCameraTarget('composer')}
                disabled={isSending || isRecording}
                aria-label={t.chatbot.clickPhotoAria}
                title={t.chatbot.clickPhotoAria}
                className="dark-btn-glow min-h-[44px] px-2.5 rounded-xl border border-[#16794C]/30 dark:border-[#10B981]/35 bg-white dark:bg-[#000000] text-[#16794C] dark:text-[#34D399] hover:bg-[#FAF4E0] dark:hover:bg-[#18181B] inline-flex items-center justify-center gap-1.5 text-xs font-medium shrink-0 disabled:opacity-50"
              >
                <Camera className="w-4 h-4" strokeWidth={1.85} />
                <span className="hidden sm:inline">{t.chatbot.clickPhotoBtn}</span>
              </button>

              <button
                type="button"
                onClick={() => photoInputRef.current?.click()}
                disabled={isSending || isRecording}
                aria-label={t.chatbot.attachPhotoAria}
                title={t.chatbot.attachPhotoAria}
                className="dark-btn-glow min-h-[44px] min-w-[44px] rounded-xl border border-[#1E2229]/15 dark:border-white/[0.14] bg-white dark:bg-[#000000] text-[#121417] dark:text-[#D1D5DB] hover:bg-[#FAF4E0] dark:hover:bg-[#18181B] flex items-center justify-center shrink-0 disabled:opacity-50"
              >
                <ImageIcon className="w-4 h-4" strokeWidth={1.75} />
              </button>

              <button
                type="submit"
                disabled={isSending || isRecording || (!inputText.trim() && !stagedPhotoData)}
                aria-label={t.chatbot.sendBtnAria}
                className="dark-btn-glow inline-flex items-center justify-center min-h-[44px] px-4 rounded-xl bg-[#16794C] text-white dark:bg-[#FF9933] dark:text-[#000000] text-xs font-semibold hover:opacity-95 disabled:opacity-45 whitespace-nowrap shrink-0"
              >
                <Send className="w-4 h-4" strokeWidth={1.85} />
              </button>
            </div>
          </form>
        </div>
      </div>

      {/* Downloadable Closure Certificate Modal directly from Chat Tracking Cards */}
      <ClosureCertificateModal
        ticket={certificateTicket}
        onClose={() => setCertificateTicketId(null)}
      />

      <CameraCaptureModal
        isOpen={Boolean(cameraTarget)}
        mode="before"
        onCapture={(dataUrl, fileName) => {
          if (cameraTarget === 'composer') {
            setStagedPhotoData(dataUrl);
            setStagedPhotoName(fileName);
            setChatError(null);
          } else if (cameraTarget) {
            setMessages((prev) =>
              prev.map((m) =>
                m.id === cameraTarget && m.draft
                  ? {
                      ...m,
                      draft: {
                        ...m.draft,
                        beforePhotoData: dataUrl,
                        beforePhotoName: fileName,
                      },
                    }
                  : m
              )
            );
          }
          setCameraTarget(null);
        }}
        onClose={() => setCameraTarget(null)}
      />

      <LocationPinpointModal
        open={Boolean(pinpointDraftMsgId)}
        initialLat={
          messages.find((m) => m.id === pinpointDraftMsgId)?.draft?.lat ?? pinnedLoc.lat
        }
        initialLng={
          messages.find((m) => m.id === pinpointDraftMsgId)?.draft?.lng ?? pinnedLoc.lng
        }
        onClose={() => setPinpointDraftMsgId(null)}
        onConfirm={(nextLat, nextLng) => {
          applyManualPin(nextLat, nextLng);
          if (pinpointDraftMsgId) {
            const resolved = resolveLocationFromCoordinates(nextLat, nextLng);
            updateMessageDraft(pinpointDraftMsgId, {
              taluka: resolved.taluka,
              lat: resolved.lat,
              lng: resolved.lng,
              locationSource: 'pin',
            });
          }
          setPinpointDraftMsgId(null);
        }}
      />
    </section>
  );
};
