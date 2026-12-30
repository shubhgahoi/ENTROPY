import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  Award,
  Camera,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  Crosshair,
  ExternalLink,
  Eye,
  FileCheck2,
  Image as ImageIcon,
  Languages,
  Loader2,
  MapPin,
  MessageSquareWarning,
  Mic,
  Search,
  Send,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Square,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import {
  BeforePhotoVisionResult,
  CategoryMasterRow,
  DEFAULT_LOCATION_NAME,
  DynamicFieldValidationResult,
  EffectivePolicyResolution,
  GrievanceTicket,
  HistoricalPrecedent,
  IntakeLanguage,
  IntakeParseDraft,
  NANDED_TALUKAS,
  SimulatedDispatch,
  TalukaName,
  TicketPriority,
} from '../types.ts';
import {
  getStatusTextStyle,
  isDisputedStatus,
  isResolvedStatus,
} from '../utils/format.ts';
import { useLanguage } from '../i18n.tsx';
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
import { scanForPromptInjection } from '../utils/injectionGuard.ts';
import {
  computeEffectiveSlaRisk,
  evaluateHumanReviewRequirement,
  evaluateRouting,
} from '../utils/humanReviewGuard.ts';
import { SafetySecurityDemoCard } from './SafetySecurityDemoCard.tsx';
import { SilentCitizenOfflineCard } from './SilentCitizenOfflineCard.tsx';

const INTAKE_DRAFT_STORAGE_KEY = 'surajya_ext05_draft_v1';

interface CitizenPortalProps {
  tickets: GrievanceTicket[];
  categories: CategoryMasterRow[];
  onRefreshState: () => Promise<void>;
  onTicketDeleted?: (ticketId: string) => void;
}

const LANGUAGES: IntakeLanguage[] = ['English', 'हिंदी', 'मराठी'];

const STARTER_PROMPTS: { lang: IntakeLanguage; text: string }[] = [
  {
    lang: 'मराठी',
    text: 'वाझिराबाद प्रभाग १४, नांदेड येथे दोन दिवसांपासून पिण्याचे पाणी येत नाही.',
  },
  {
    lang: 'हिंदी',
    text: 'किनवट तहसील के गोकुंडा प्राथमिक स्वास्थ्य केंद्र के पास ट्रांसफार्मर से चिंगारी निकल रही है।',
  },
  {
    lang: 'English',
    text: 'Storm drain silted and overflowing near Subhash Chowk, Loha affecting 12 shops.',
  },
];

type TrackerFilter = 'All' | 'Active' | 'Resolved' | 'Disputed';

interface SubmissionReceipt {
  ticket: GrievanceTicket;
  routingMode: string;
  policyRuleApplied: string;
  precedentCases: HistoricalPrecedent[];
  cluster: {
    clusterId: string;
    matchedExisting: boolean;
    cosineSimilarity: number;
    reportCount: number;
  };
  slaPrediction: {
    slaDays: number;
    slaDueAt: string;
    historicalAvgDays: number;
    slaRisk: string;
    supervisorAlert: string | null;
  };
  dispatches: SimulatedDispatch[];
  langfuseTraceUrl: string | null;
  fieldValidation?: DynamicFieldValidationResult;
}

export const CitizenPortal: React.FC<CitizenPortalProps> = ({
  tickets,
  categories,
  onRefreshState,
  onTicketDeleted,
}) => {
  const {
    language: appLanguage,
    t,
    translateStatus,
    translatePriority,
    translateTaluka,
    translateDepartment,
    formatRelativeLocalized,
    formatSlaLocalized,
  } = useLanguage();

  const [selectedLanguage, setSelectedLanguage] = useState<IntakeLanguage>(appLanguage);
  const [inputText, setInputText] = useState('');
  const [savedDraftText, setSavedDraftText] = useState<string>(() => {
    if (typeof window === 'undefined') return '';
    try {
      return window.localStorage.getItem(INTAKE_DRAFT_STORAGE_KEY) || '';
    } catch {
      return '';
    }
  });
  const [showDraftBanner, setShowDraftBanner] = useState<boolean>(() => {
    if (typeof window === 'undefined') return false;
    try {
      return Boolean((window.localStorage.getItem(INTAKE_DRAFT_STORAGE_KEY) || '').trim());
    } catch {
      return false;
    }
  });
  const [isParsing, setIsParsing] = useState(false);
  const [parseError, setParseError] = useState<string | null>(null);
  const [draft, setDraft] = useState<IntakeParseDraft | null>(null);
  const [draftLangfuseUrl, setDraftLangfuseUrl] = useState<string | null>(null);

  useEffect(() => {
    setSelectedLanguage(appLanguage);
  }, [appLanguage]);

  // Extension 05: Auto-save unfinished complaint draft in localStorage (no setState inside effect)
  useEffect(() => {
    if (!inputText.trim()) return;
    try {
      window.localStorage.setItem(INTAKE_DRAFT_STORAGE_KEY, inputText);
    } catch {
      // Ignore quota errors
    }
  }, [inputText]);

  // Before Issue Photo Capture, Upload & Computer Vision
  const [beforePhotoData, setBeforePhotoData] = useState<string | null>(null);
  const [beforePhotoName, setBeforePhotoName] = useState<string | null>(null);
  const [isBeforeCameraOpen, setIsBeforeCameraOpen] = useState(false);
  const [isVisionScanning, setIsVisionScanning] = useState(false);
  const [visionResult, setVisionResult] = useState<BeforePhotoVisionResult | null>(null);
  const beforePhotoInputRef = useRef<HTMLInputElement | null>(null);

  // Standing GPS & Interactive Location Pinpointing (opt-in on click)
  const {
    location: pinnedLoc,
    fetchStandingGps,
    applyManualPin,
    applyTalukaSelection,
    clearLocationOverride,
  } = useStandingLocation(false);
  const [isPinpointModalOpen, setIsPinpointModalOpen] = useState(false);

  useEffect(() => {
    if (!pinnedLoc.activated || pinnedLoc.gpsState === 'fetching') return;
    if (pinnedLoc.source !== 'gps' && pinnedLoc.gpsState !== 'fallback') return;
    setDraft((prev) => {
      if (!prev) return prev;
      const nextTaluka =
        pinnedLoc.source === 'gps' && prev.taluka !== DEFAULT_LOCATION_NAME
          ? prev.taluka
          : pinnedLoc.taluka;
      if (
        prev.taluka === nextTaluka &&
        prev.lat === pinnedLoc.lat &&
        prev.lng === pinnedLoc.lng &&
        prev.locationSource === pinnedLoc.source
      ) {
        return prev;
      }
      return {
        ...prev,
        taluka: nextTaluka,
        lat: pinnedLoc.lat,
        lng: pinnedLoc.lng,
        locationSource: pinnedLoc.source,
      };
    });
  }, [
    pinnedLoc.activated,
    pinnedLoc.gpsState,
    pinnedLoc.source,
    pinnedLoc.taluka,
    pinnedLoc.lat,
    pinnedLoc.lng,
  ]);

  // Real Audio Recording (MediaRecorder -> audio/webm blob -> POST /api/intake/parse)
  const [isRecording, setIsRecording] = useState(false);
  const [recordingSeconds, setRecordingSeconds] = useState(0);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const audioChunksRef = useRef<Blob[]>([]);
  const timerRef = useRef<number | null>(null);
  const audioFileInputRef = useRef<HTMLInputElement | null>(null);

  // Explicit Citizen Confirmation & Dynamic Fields (fields.csv / answers_json)
  const [citizenName, setCitizenName] = useState('');
  const [citizenContact, setCitizenContact] = useState('');
  const [draftPolicy, setDraftPolicy] = useState<EffectivePolicyResolution | null>(null);
  const [fieldAnswers, setFieldAnswers] = useState<Record<string, string>>({});
  const [rawAnswersJsonInput, setRawAnswersJsonInput] = useState('');
  const submitIdempotencyKeyRef = useRef<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [receipt, setReceipt] = useState<SubmissionReceipt | null>(null);

  useEffect(() => {
    if (!draft?.suggested_category_id) {
      setDraftPolicy(null);
      return;
    }
    let cancelled = false;
    safeFetchJson<{ resolution: EffectivePolicyResolution }>('/api/policy/evaluate', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        categoryId: draft.suggested_category_id,
        taluka: draft.taluka || DEFAULT_LOCATION_NAME,
        confidence: draft.confidence ?? 0.9,
      }),
    })
      .then(({ data }) => {
        if (!cancelled) setDraftPolicy(data.resolution);
      })
      .catch(() => {
        if (!cancelled) setDraftPolicy(null);
      });
    return () => {
      cancelled = true;
    };
  }, [draft?.suggested_category_id, draft?.taluka, draft?.confidence]);

  // Tracker & Dispute State
  const [trackerFilter, setTrackerFilter] = useState<TrackerFilter>('All');
  const [searchQuery, setSearchQuery] = useState('');
  const [expandedTicketId, setExpandedTicketId] = useState<string | null>(null);
  const [disputeTicketId, setDisputeTicketId] = useState<string | null>(null);
  const [disputeReason, setDisputeReason] = useState('');
  const [isSubmittingDispute, setIsSubmittingDispute] = useState(false);
  const [confirmingTicketId, setConfirmingTicketId] = useState<string | null>(null);
  const [disputeFeedback, setDisputeFeedback] = useState<string | null>(null);
  const [certificateTicketId, setCertificateTicketId] = useState<string | null>(null);
  const [confirmDeleteTicketId, setConfirmDeleteTicketId] = useState<string | null>(null);
  const [deletingTicketId, setDeletingTicketId] = useState<string | null>(null);

  const certificateTicket = useMemo(
    () => tickets.find((tk) => tk.id === certificateTicketId) ?? null,
    [tickets, certificateTicketId]
  );

  const stats = useMemo(() => {
    const active = tickets.filter((tk) => !isResolvedStatus(tk.status)).length;
    const resolved = tickets.filter((tk) => isResolvedStatus(tk.status)).length;
    const disputed = tickets.filter((tk) => isDisputedStatus(tk.status)).length;
    return { total: tickets.length, active, resolved, disputed };
  }, [tickets]);

  const liveIntakeGuard = useMemo(() => {
    if (!inputText.trim()) return null;
    const res = scanForPromptInjection({
      complaintText: inputText,
      citizenName,
      citizenPhone: citizenContact,
    });
    return res.flagged ? res : null;
  }, [inputText, citizenName, citizenContact]);

  const filteredTickets = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return tickets.filter((tk) => {
      if (trackerFilter === 'Active' && isResolvedStatus(tk.status)) return false;
      if (trackerFilter === 'Resolved' && !isResolvedStatus(tk.status)) return false;
      if (trackerFilter === 'Disputed' && !isDisputedStatus(tk.status)) return false;
      if (!q) return true;
      return (
        tk.id.toLowerCase().includes(q) ||
        tk.title.toLowerCase().includes(q) ||
        tk.taluka.toLowerCase().includes(q) ||
        translateTaluka(tk.taluka).toLowerCase().includes(q) ||
        tk.wardOrVillage.toLowerCase().includes(q) ||
        String(tk.department).toLowerCase().includes(q) ||
        translateDepartment(String(tk.department)).toLowerCase().includes(q)
      );
    });
  }, [tickets, trackerFilter, searchQuery, translateTaluka, translateDepartment]);

  const analyzeBeforePhotoWithVision = async (dataUrl: string) => {
    setIsVisionScanning(true);
    setParseError(null);
    try {
      const { data } = await safeFetchJson<{ vision: BeforePhotoVisionResult }>(
        '/api/intake/vision',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            imageDataUrl: dataUrl,
            language: selectedLanguage,
          }),
        }
      );
      setVisionResult(data.vision);

      if (!draft && !inputText.trim() && data.vision) {
        submitIdempotencyKeyRef.current =
          typeof crypto !== 'undefined' && crypto.randomUUID
            ? crypto.randomUUID()
            : `draft-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
        setDraft({
          detected_language: selectedLanguage,
          clean_description: data.vision.summary,
          before_vision_summary: data.vision.summary,
          suggested_category_id: data.vision.suggestedCategoryId,
          suggested_category_name: data.vision.suggestedCategoryName,
          department: data.vision.department,
          sla_days: data.vision.slaDays,
          sensitive: data.vision.sensitive,
          identity_hiding: data.vision.identityHiding,
          auto_resolution_allowed: data.vision.autoResolutionAllowed,
          taluka: pinnedLoc.activated ? pinnedLoc.taluka : DEFAULT_LOCATION_NAME,
          locality: 'Pending locality confirmation',
          ...(pinnedLoc.activated
            ? {
                lat: pinnedLoc.lat,
                lng: pinnedLoc.lng,
                locationSource: pinnedLoc.source,
              }
            : {
                ...getCoordsForLocation(DEFAULT_LOCATION_NAME),
                locationSource: 'default' as const,
              }),
          urgency: data.vision.urgency,
          sentiment: 'Informative',
          confidence: data.vision.confidence,
          missing_info_prompt: '',
        });
      }
    } catch (err) {
      setParseError(err instanceof Error ? err.message : 'Vision inspection failed.');
    } finally {
      setIsVisionScanning(false);
    }
  };

  const handleBeforePhotoChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    try {
      const compressed = await compressImageFileToDataUrl(file, 1280, 0.85);
      setBeforePhotoData(compressed);
      setBeforePhotoName(file.name);
      setVisionResult(null);
      setParseError(null);
      void analyzeBeforePhotoWithVision(compressed);
    } catch (err) {
      setParseError(err instanceof Error ? err.message : 'Unable to process selected photo.');
    }
  };

  const parseWithBackend = async (payload: {
    text?: string;
    audioBlob?: Blob;
    fileName?: string;
    languageOverride?: IntakeLanguage;
    photoOverride?: string | null;
  }) => {
    setIsParsing(true);
    setParseError(null);
    setReceipt(null);

    const lang = payload.languageOverride ?? selectedLanguage;
    const attachedPhoto =
      payload.photoOverride !== undefined ? payload.photoOverride : beforePhotoData;

    try {
      let data: { draft: IntakeParseDraft; langfuseTraceUrl?: string | null };
      if (payload.audioBlob) {
        const form = new FormData();
        form.append('audio', payload.audioBlob, payload.fileName || 'grievance.webm');
        form.append('language', lang);
        if (payload.text) form.append('text', payload.text);
        if (attachedPhoto) form.append('beforePhotoData', attachedPhoto);
        const result = await safeFetchJson<{
          draft: IntakeParseDraft;
          langfuseTraceUrl?: string | null;
        }>('/api/intake/parse', {
          method: 'POST',
          body: form,
        });
        data = result.data;
      } else {
        const result = await safeFetchJson<{
          draft: IntakeParseDraft;
          langfuseTraceUrl?: string | null;
        }>('/api/intake/parse', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            text: payload.text,
            language: lang,
            beforePhotoData: attachedPhoto,
          }),
        });
        data = result.data;
      }

      const parsedDraft = data.draft;
      const hasUserLocation =
        pinnedLoc.activated && (pinnedLoc.source === 'gps' || pinnedLoc.source === 'pin');
      const shouldUsePinnedTaluka =
        pinnedLoc.activated &&
        (pinnedLoc.source === 'pin' ||
          (pinnedLoc.source === 'gps' && parsedDraft.taluka === DEFAULT_LOCATION_NAME));
      const effectiveTaluka: TalukaName = shouldUsePinnedTaluka
        ? pinnedLoc.taluka
        : parsedDraft.taluka;
      const effectiveCoords = hasUserLocation
        ? { lat: pinnedLoc.lat, lng: pinnedLoc.lng, locationSource: pinnedLoc.source }
        : {
            ...getCoordsForLocation(effectiveTaluka),
            locationSource: 'default' as const,
          };

      submitIdempotencyKeyRef.current =
        typeof crypto !== 'undefined' && crypto.randomUUID
          ? crypto.randomUUID()
          : `draft-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
      setDraft({
        ...parsedDraft,
        taluka: effectiveTaluka,
        lat: effectiveCoords.lat,
        lng: effectiveCoords.lng,
        locationSource: effectiveCoords.locationSource,
      });
      setDraftLangfuseUrl(data.langfuseTraceUrl ?? null);
    } catch (err) {
      setParseError(err instanceof Error ? err.message : 'Unable to parse grievance.');
    } finally {
      setIsParsing(false);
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
      setParseError(
        'Microphone recording is unavailable in this browser. Upload an audio file or type below.'
      );
      return;
    }

    try {
      setParseError(null);
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const mimeType = MediaRecorder.isTypeSupported('audio/webm') ? 'audio/webm' : 'audio/mp4';
      const recorder = new MediaRecorder(stream, { mimeType });
      audioChunksRef.current = [];

      recorder.ondataavailable = (ev) => {
        if (ev.data.size > 0) audioChunksRef.current.push(ev.data);
      };

      recorder.onstop = async () => {
        stream.getTracks().forEach((track) => track.stop());
        const blob = new Blob(audioChunksRef.current, { type: mimeType });
        if (blob.size > 0) {
          await parseWithBackend({
            audioBlob: blob,
            fileName: mimeType === 'audio/webm' ? 'voice.webm' : 'voice.mp4',
            text: inputText.trim() || undefined,
          });
        }
      };

      mediaRecorderRef.current = recorder;
      setRecordingSeconds(0);
      setIsRecording(true);
      timerRef.current = window.setInterval(() => {
        setRecordingSeconds((s) => s + 1);
      }, 1000);
      recorder.start();
    } catch {
      setParseError(
        'Microphone permission denied. You can upload an audio clip or type your grievance.'
      );
    }
  };

  const handleAudioFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    await parseWithBackend({
      audioBlob: file,
      fileName: file.name,
      text: inputText.trim() || undefined,
    });
    e.target.value = '';
  };

  const handleConfirmAndSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!draft || isSubmitting) return;
    setIsSubmitting(true);
    setParseError(null);

    try {
      const idempotencyKey =
        submitIdempotencyKeyRef.current ||
        (typeof crypto !== 'undefined' && crypto.randomUUID
          ? crypto.randomUUID()
          : `draft-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`);
      submitIdempotencyKeyRef.current = idempotencyKey;
      const mustMaskPii = Boolean(draft.identity_hiding || draft.sensitive);

      let answersJsonPayload: unknown = undefined;
      if (rawAnswersJsonInput.trim()) {
        answersJsonPayload = rawAnswersJsonInput.trim();
      } else if (draftPolicy && draftPolicy.applicableFields.length > 0) {
        const obj: Record<string, unknown> = {};
        for (const f of draftPolicy.applicableFields) {
          const rawVal = fieldAnswers[f.field_id];
          if (rawVal === undefined || rawVal === '') continue;
          if (f.field_type === 'integer') {
            const num = Number(rawVal);
            obj[f.field_id] = Number.isNaN(num) ? rawVal : num;
          } else if (f.field_type === 'boolean') {
            if (rawVal === 'true') obj[f.field_id] = true;
            else if (rawVal === 'false') obj[f.field_id] = false;
            else obj[f.field_id] = rawVal;
          } else {
            obj[f.field_id] = rawVal;
          }
        }
        answersJsonPayload = obj;
      }

      const res = await fetch('/api/grievances', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          idempotency_key: idempotencyKey,
          clean_description: draft.clean_description,
          category_id: draft.suggested_category_id,
          taluka: draft.taluka,
          locality: mustMaskPii ? draft.taluka : draft.locality,
          lat: draft.lat ?? (pinnedLoc.activated ? pinnedLoc.lat : undefined),
          lng: draft.lng ?? (pinnedLoc.activated ? pinnedLoc.lng : undefined),
          urgency: draft.urgency,
          sentiment: draft.sentiment,
          confidence: draft.confidence,
          citizen_name: mustMaskPii ? '' : citizenName.trim() || 'Nanded Citizen',
          citizen_contact: mustMaskPii ? '' : citizenContact.trim() || '+91 98XXX XXXXX',
          before_photo_data: beforePhotoData,
          ...(answersJsonPayload !== undefined ? { answers_json: answersJsonPayload } : {}),
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'Autonomous submission pipeline failed.');
      }

      setReceipt(data as SubmissionReceipt);
      setExpandedTicketId(data.ticket.id);
      submitIdempotencyKeyRef.current = null;
      setDraft(null);
      setInputText('');
      setSavedDraftText('');
      setShowDraftBanner(false);
      try {
        window.localStorage.removeItem(INTAKE_DRAFT_STORAGE_KEY);
      } catch {
        // Ignore storage errors
      }
      setCitizenName('');
      setCitizenContact('');
      setFieldAnswers({});
      setRawAnswersJsonInput('');
      setBeforePhotoData(null);
      setBeforePhotoName(null);
      setVisionResult(null);
      clearLocationOverride();
      await onRefreshState();
    } catch (err) {
      setParseError(err instanceof Error ? err.message : 'Failed to submit grievance.');
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleConfirmResolution = async (ticketId: string) => {
    if (confirmingTicketId) return;
    setConfirmingTicketId(ticketId);
    setDisputeFeedback(null);

    try {
      const res = await fetch(`/api/grievances/${ticketId}/confirm-resolution`, {
        method: 'POST',
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to confirm resolution.');

      setDisputeFeedback(
        `${ticketId} — ${t.citizen.citizenConfirmedClosure}.`
      );
      await onRefreshState();
    } catch (err) {
      setDisputeFeedback(
        err instanceof Error ? err.message : 'Unable to confirm resolution.'
      );
    } finally {
      setConfirmingTicketId(null);
    }
  };

  const handleSubmitDispute = async (ticketId: string) => {
    if (!disputeReason.trim() || isSubmittingDispute) return;
    setIsSubmittingDispute(true);
    setDisputeFeedback(null);

    try {
      const res = await fetch(`/api/grievances/${ticketId}/dispute`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          disputeReason: disputeReason.trim(),
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to reopen disputed grievance.');

      setDisputeFeedback(
        `${ticketId} · DISPUTED_REOPENED · HUMAN_REVIEW (${data.recommendedSlaHours}h SLA).`
      );
      setDisputeTicketId(null);
      setDisputeReason('');
      await onRefreshState();
    } catch (err) {
      setDisputeFeedback(err instanceof Error ? err.message : 'Unable to submit dispute.');
    } finally {
      setIsSubmittingDispute(false);
    }
  };

  const handleDeleteComplaint = async (ticketId: string) => {
    if (deletingTicketId) return;
    setDeletingTicketId(ticketId);
    setDisputeFeedback(null);

    try {
      const res = await fetch(`/api/grievances/${encodeURIComponent(ticketId)}`, {
        method: 'DELETE',
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to delete complaint.');

      // Release all local references holding text/image buffers for this ticket
      if (receipt?.ticket.id === ticketId) setReceipt(null);
      if (expandedTicketId === ticketId) setExpandedTicketId(null);
      if (disputeTicketId === ticketId) {
        setDisputeTicketId(null);
        setDisputeReason('');
      }
      if (certificateTicketId === ticketId) setCertificateTicketId(null);
      setConfirmDeleteTicketId(null);

      onTicketDeleted?.(ticketId);
      setDisputeFeedback(t.citizen.deleteSuccessNotice);
      await onRefreshState();
    } catch (err) {
      setDisputeFeedback(
        err instanceof Error ? err.message : 'Unable to delete complaint.'
      );
    } finally {
      setDeletingTicketId(null);
    }
  };

  const categoryChoices = categories.length > 0 ? categories : null;

  const trackerLabels: Record<TrackerFilter, string> = {
    All: t.citizen.filterAll,
    Active: t.citizen.filterActive,
    Resolved: t.citizen.filterResolved,
    Disputed: t.citizen.filterDisputed,
  };

  return (
    <section className="portal-bold space-y-8">
      {/* Editorial Masthead */}
      <div className="relative overflow-hidden rounded-2xl border border-[#1E2229]/12 dark:border-white/[0.11] bg-[#FFFDF5] dark:bg-[#09090B] px-5 sm:px-7 py-6 widget-shadow flex flex-col lg:flex-row lg:items-end justify-between gap-6">
        {/* Subtle 24-spoke Ashoka Chakra (Light & Dark Mode, GPU-composited rotation) */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -right-12 -top-16 sm:right-6 sm:-top-14 w-64 h-64 sm:w-72 sm:h-72 opacity-[0.22] dark:opacity-[0.24] text-[#0D233E] dark:text-[#C8640A]"
        >
          <svg viewBox="0 0 200 200" fill="none" className="w-full h-full animate-chakra-spin">
            <circle cx="100" cy="100" r="88" stroke="currentColor" strokeWidth="3.5" />
            <circle
              cx="100"
              cy="100"
              r="78"
              className="stroke-[#8F4308] dark:stroke-[#9A4A0B]"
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
                    strokeWidth="2.3"
                    strokeLinecap="round"
                  />
                  <circle cx="100" cy="88" r="2.2" className="fill-[#8F4308] dark:fill-[#9A4A0B]" />
                </g>
              );
            })}
          </svg>
        </div>

        <div className="relative z-10 max-w-2xl">
          <p className="text-xs font-medium tracking-wide text-[#1E2229]/65 dark:text-[#A1A1AA]">
            {t.citizen.kicker}
          </p>
          <h1 className="mt-1.5 font-display text-3xl sm:text-4xl font-bold tracking-tight text-[#121417] dark:text-[#FAFAFA]">
            {t.citizen.headline}
          </h1>
          <p className="mt-2.5 text-sm sm:text-base leading-relaxed text-[#1E2229]/80 dark:text-[#D4D4D8]">
            {t.citizen.subtitle}
          </p>
        </div>

        <div className="relative z-10 grid grid-cols-4 gap-4 sm:gap-8 pt-2 lg:pt-0 shrink-0">
          <div>
            <div className="text-xs text-[#1E2229]/65 dark:text-[#A1A1AA]">
              {t.citizen.totalFiled}
            </div>
            <div className="mt-0.5 text-2xl font-display font-bold tabular-nums text-[#121417] dark:text-[#FAFAFA]">
              {stats.total}
            </div>
          </div>
          <div className="border-l border-[#1E2229]/12 dark:border-white/[0.11] pl-4">
            <div className="text-xs text-[#1E2229]/65 dark:text-[#A1A1AA]">
              {t.citizen.active}
            </div>
            <div className="mt-0.5 text-2xl font-display font-bold tabular-nums text-[#B45309] dark:text-[#FF9933]">
              {stats.active}
            </div>
          </div>
          <div className="border-l border-[#1E2229]/12 dark:border-white/[0.11] pl-4">
            <div className="text-xs text-[#1E2229]/65 dark:text-[#A1A1AA]">
              {t.citizen.resolved}
            </div>
            <div className="mt-0.5 text-2xl font-display font-bold tabular-nums text-[#1E5631] dark:text-[#34D399]">
              {stats.resolved}
            </div>
          </div>
          <div className="border-l border-[#1E2229]/12 dark:border-white/[0.11] pl-4">
            <div className="text-xs text-[#1E2229]/65 dark:text-[#A1A1AA]">
              {t.citizen.disputed}
            </div>
            <div className="mt-0.5 text-2xl font-display font-bold tabular-nums text-[#5B3E8C] dark:text-[#D4D4D8]">
              {stats.disputed}
            </div>
          </div>
        </div>
      </div>

      {/* Main 2-Column Workspace */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
        {/* Left 7 cols: File a Complaint + Explicit Confirmation */}
        <div className="animate-fade-lift lg:col-span-7 rounded-2xl border border-[#1E2229]/12 dark:border-white/[0.11] bg-[#FFFDF5] dark:bg-[#09090B] widget-shadow overflow-hidden">
          <div className="flex flex-wrap items-center justify-between gap-3 px-5 sm:px-6 py-4 sm:py-5 border-b border-[#1E2229]/10 dark:border-white/[0.10] bg-[#FAF4E0]/75 dark:bg-[#111111]">
            <div className="flex items-center gap-3.5 min-w-0">
              <button
                type="button"
                onClick={handleToggleRecording}
                disabled={isParsing}
                aria-pressed={isRecording}
                aria-label={
                  isRecording
                    ? `${t.citizen.stopRecording} (${recordingSeconds}s)`
                    : t.citizen.recordVoice
                }
                title={
                  isRecording
                    ? `${t.citizen.stopRecording} (${recordingSeconds}s)`
                    : t.citizen.recordVoice
                }
                className={`relative w-12 h-12 sm:w-14 sm:h-14 rounded-full flex items-center justify-center shrink-0 transition-transform duration-200 hover:scale-105 active:scale-95 focus:outline-none focus-visible:ring-4 focus-visible:ring-[#16794C]/40 dark:focus-visible:ring-[#FF9933]/50 disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer ${
                  isRecording
                    ? 'mic-logo-recording bg-[#A63A24] dark:bg-[#EF4444] text-white'
                    : 'mic-logo-glow bg-[#121417] text-[#FCF6DF] dark:bg-[#FF9933] dark:text-[#000000]'
                }`}
              >
                {isRecording ? (
                  <Square className="w-5 h-5 sm:w-6 sm:h-6 fill-current" strokeWidth={2} />
                ) : (
                  <Mic className="w-6 h-6 sm:w-7 sm:h-7" strokeWidth={2.25} />
                )}
              </button>
              <div className="min-w-0">
                <h2 className="font-display text-xl sm:text-2xl font-bold tracking-tight text-[#121417] dark:text-[#FAFAFA]">
                  {t.citizen.intakeTitle}
                </h2>
                <p className="text-xs text-[#1E2229]/70 dark:text-[#A1A1AA] mt-0.5">
                  {t.citizen.intakeSubtitle}
                </p>
              </div>
            </div>

            {/* Intake Language Selector */}
            <div
              role="group"
              aria-label="Intake language selector"
              className="inline-flex items-center gap-1 p-1 rounded-xl bg-white dark:bg-[#000000] border border-[#1E2229]/12 dark:border-white/[0.14]"
            >
              <Languages
                className="w-3.5 h-3.5 ml-2 mr-1 text-[#1E5631] dark:text-[#FF9933]"
                strokeWidth={1.75}
              />
              {LANGUAGES.map((lang) => (
                <button
                  key={lang}
                  type="button"
                  onClick={() => setSelectedLanguage(lang)}
                  className={`px-2.5 py-1 rounded-lg text-xs font-medium transition-colors whitespace-nowrap ${
                    selectedLanguage === lang
                      ? 'bg-[#121417] text-[#FCF6DF] dark:bg-[#FF9933] dark:text-[#000000] font-semibold'
                      : 'text-[#1E2229]/75 dark:text-[#D4D4D8] hover:text-[#121417] dark:hover:text-[#FAFAFA]'
                  }`}
                >
                  {lang}
                </button>
              ))}
            </div>
          </div>

          <div className="p-5 sm:p-6 space-y-5">
            {/* Starter Prompts */}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
              {STARTER_PROMPTS.map((sample, idx) => (
                <button
                  key={idx}
                  type="button"
                  onClick={() => {
                    setSelectedLanguage(sample.lang);
                    setInputText(sample.text);
                    parseWithBackend({ text: sample.text, languageOverride: sample.lang });
                  }}
                  disabled={isParsing}
                  className="dark-btn-glow text-left text-xs p-3 rounded-xl border border-[#1E2229]/12 dark:border-white/[0.12] bg-white dark:bg-[#111111] text-[#1E2229]/90 dark:text-[#D4D4D8] shadow-sm hover:shadow-md hover:border-[#1E2229]/30 dark:hover:bg-[#18181B] transition-all flex flex-col gap-1.5"
                >
                  <span className="inline-flex w-fit px-2 py-0.5 rounded-md bg-[#FAF4E0] dark:bg-[#000000] border border-[#1E2229]/10 dark:border-white/[0.10] text-[10px] font-semibold text-[#1E2229]/75 dark:text-[#FF9933]">
                    {sample.lang}
                  </span>
                  <span className="leading-snug break-words">“{sample.text}”</span>
                </button>
              ))}
            </div>

            {/* Extension 05: Resume Auto-Saved Unfinished Draft Banner */}
            {showDraftBanner && savedDraftText.trim() && !inputText.trim() && (
              <div className="animate-fade-lift flex flex-wrap items-center justify-between gap-2 p-3 rounded-xl bg-[#FFF8EB] dark:bg-[#111111] border border-[#C26D1F]/25 dark:border-[#FF9933]/35 text-xs text-[#8C4A0B] dark:text-[#FFB700]">
                <span className="min-w-0 flex-1 break-words">
                  Unfinished draft saved locally: “{savedDraftText}”
                </span>
                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() => {
                      setInputText(savedDraftText);
                      setShowDraftBanner(false);
                    }}
                    className="dark-btn-glow px-2.5 py-1 rounded-lg bg-[#16794C] text-white dark:bg-[#FF9933] dark:text-[#000000] font-semibold"
                  >
                    Resume Draft
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setSavedDraftText('');
                      setShowDraftBanner(false);
                      try {
                        window.localStorage.removeItem(INTAKE_DRAFT_STORAGE_KEY);
                      } catch {
                        // Ignore
                      }
                    }}
                    className="px-2.5 py-1 rounded-lg border border-current/25 hover:opacity-80"
                  >
                    Discard
                  </button>
                </div>
              </div>
            )}

            {/* Voice + Text + Before Photo Composer */}
            <form
              onSubmit={(e) => {
                e.preventDefault();
                if (inputText.trim() || beforePhotoData) {
                  void parseWithBackend({ text: inputText.trim() || undefined });
                }
              }}
              className="space-y-3"
            >
              <textarea
                rows={3}
                value={inputText}
                onChange={(e) => setInputText(e.target.value)}
                placeholder={t.citizen.textareaPlaceholder.replace('{lang}', selectedLanguage)}
                className="w-full p-3.5 rounded-xl bg-white dark:bg-[#111111] border border-[#1E2229]/15 dark:border-white/[0.14] text-sm text-[#1E2229] dark:text-[#FAFAFA] placeholder:text-[#1E2229]/45 dark:placeholder:text-[#71717A] focus:outline-none focus:ring-2 focus:ring-[#1E5631]/25 dark:focus:ring-[#FF9933]/35"
              />

              <input
                ref={beforePhotoInputRef}
                type="file"
                accept="image/png,image/jpeg,image/webp"
                onChange={(e) => void handleBeforePhotoChange(e)}
                className="hidden"
              />

              {beforePhotoData && (
                <div className="rounded-xl bg-white dark:bg-[#111111] border border-[#1E2229]/12 dark:border-white/[0.12] p-3 space-y-2.5">
                  <div className="flex items-center justify-between gap-3">
                    <div className="flex items-center gap-3 min-w-0">
                      <img
                        src={beforePhotoData}
                        alt={t.citizen.beforeIssue}
                        className="w-14 h-14 rounded-lg object-cover border border-[#1E2229]/15 dark:border-white/[0.12] shrink-0"
                      />
                      <div className="min-w-0 text-xs">
                        <div className="font-medium text-[#121417] dark:text-[#FAFAFA] truncate">
                          {t.citizen.beforePhotoAttached}
                        </div>
                        <div className="text-[11px] text-[#1E2229]/60 dark:text-[#A1A1AA] truncate">
                          {beforePhotoName}
                        </div>
                      </div>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        disabled={isVisionScanning}
                        onClick={() => void analyzeBeforePhotoWithVision(beforePhotoData)}
                        className="dark-btn-glow inline-flex items-center gap-1.5 min-h-[34px] px-2.5 rounded-lg border border-[#1E406B]/25 dark:border-white/[0.15] bg-[#FAF4E0] dark:bg-[#000000] text-[11px] font-medium text-[#1E406B] dark:text-[#FF9933] disabled:opacity-50"
                      >
                        {isVisionScanning ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" strokeWidth={1.75} />
                        ) : (
                          <Eye className="w-3.5 h-3.5" strokeWidth={1.75} />
                        )}
                        <span>{t.citizen.visionScanBtn}</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setBeforePhotoData(null);
                          setBeforePhotoName(null);
                          setVisionResult(null);
                        }}
                        aria-label={t.citizen.removePhotoLabel}
                        className="p-2 rounded-lg text-[#A63A24] dark:text-[#EF4444] hover:bg-[#FEF2F2] dark:hover:bg-[#18181B]"
                      >
                        <Trash2 className="w-4 h-4" strokeWidth={1.75} />
                      </button>
                    </div>
                  </div>

                  {isVisionScanning && (
                    <div className="flex items-center gap-2 text-xs text-[#1E406B] dark:text-[#D4D4D8] pt-1">
                      <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0 dark:text-[#FF9933]" strokeWidth={1.75} />
                      <span>{t.citizen.visionScanning}</span>
                    </div>
                  )}

                  {visionResult && !isVisionScanning && (
                    <div className="rounded-lg bg-[#FAF4E0]/70 dark:bg-[#000000] border border-[#1E2229]/12 dark:border-white/[0.12] p-2.5 text-xs space-y-1">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="inline-flex items-center gap-1.5 font-semibold text-[#1E406B] dark:text-[#FF9933]">
                          <Sparkles className="w-3.5 h-3.5" strokeWidth={1.75} />
                          {t.citizen.visionDetectedTitle}
                        </span>
                        <span className="font-mono text-[11px] text-[#1E2229]/70 dark:text-[#D4D4D8] tabular-nums">
                          {translatePriority(visionResult.urgency)} ·{' '}
                          {Math.round(visionResult.confidence * 100)}% {t.citizen.confSuffix}
                        </span>
                      </div>
                      <p className="text-[#121417] dark:text-[#FAFAFA] leading-relaxed">
                        {visionResult.summary}
                      </p>
                      <div className="text-[11px] text-[#1E2229]/75 dark:text-[#A1A1AA]">
                        <strong>{t.citizen.visionHazardPrefix}</strong> {visionResult.safetyHazard}
                        {visionResult.visualIndicators.length > 0 && (
                          <span> · {visionResult.visualIndicators.join(' · ')}</span>
                        )}
                      </div>
                    </div>
                  )}
                </div>
              )}

              {pinnedLoc.activated && pinnedLoc.gpsState !== 'fetching' && (
                <div className="rounded-xl bg-white dark:bg-[#111111] border border-[#1E5631]/25 dark:border-[#10B981]/35 px-3 py-2 flex items-center justify-between gap-2 text-xs">
                  <div className="min-w-0 flex flex-wrap items-center gap-x-2 gap-y-0.5">
                    <MapPin className="w-3.5 h-3.5 text-[#1E5631] dark:text-[#34D399] shrink-0" strokeWidth={1.85} />
                    <span className="font-semibold text-[#121417] dark:text-[#FAFAFA] break-words">
                      {translateTaluka(pinnedLoc.taluka)}
                    </span>
                    <span className="font-mono text-[11px] tabular-nums text-[#1E5631] dark:text-[#34D399]">
                      {formatCoordinates(pinnedLoc.lat, pinnedLoc.lng)}
                    </span>
                    <span className="text-[11px] text-[#1E2229]/60 dark:text-[#A1A1AA]">
                      ·{' '}
                      {pinnedLoc.source === 'gps'
                        ? t.locationPicker.standingGpsTag
                        : pinnedLoc.source === 'pin'
                        ? t.locationPicker.manualPinTag
                        : t.locationPicker.defaultFallbackTag}
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      clearLocationOverride();
                      if (draft) {
                        const c = getCoordsForLocation(draft.taluka);
                        setDraft({
                          ...draft,
                          lat: c.lat,
                          lng: c.lng,
                          locationSource: 'default',
                        });
                      }
                    }}
                    aria-label="Clear location override"
                    className="p-1 rounded hover:bg-black/5 dark:hover:bg-white/[0.06] text-[#1E2229]/60 dark:text-[#A1A1AA] shrink-0"
                  >
                    <X className="w-3.5 h-3.5" strokeWidth={1.75} />
                  </button>
                </div>
              )}

              <div className="space-y-2.5">
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                  <button
                    type="button"
                    onClick={handleToggleRecording}
                    disabled={isParsing}
                    className={`dark-btn-glow inline-flex items-center justify-center gap-2 min-h-[42px] px-3 rounded-xl border text-xs font-medium transition-colors ${
                      isRecording
                        ? 'bg-[#A63A24] text-white border-[#A63A24]'
                        : 'bg-white dark:bg-[#111111] border-[#1E5631]/25 dark:border-white/[0.15] text-[#1E5631] dark:text-[#FF9933] hover:bg-[#FAF4E0]/50 dark:hover:bg-[#18181B]'
                    }`}
                  >
                    {isRecording ? (
                      <>
                        <Square className="w-3.5 h-3.5 fill-current" strokeWidth={1.75} />
                        <span className="font-mono tabular-nums">
                          {t.citizen.stopRecording} ({recordingSeconds}s)
                        </span>
                      </>
                    ) : (
                      <>
                        <Mic className="w-4 h-4 shrink-0" strokeWidth={1.85} />
                        <span className="truncate">{t.citizen.recordVoice}</span>
                      </>
                    )}
                  </button>

                  <input
                    ref={audioFileInputRef}
                    type="file"
                    accept="audio/webm,audio/mp3,audio/mpeg,audio/wav,audio/ogg"
                    onChange={handleAudioFileUpload}
                    className="hidden"
                  />
                  <button
                    type="button"
                    onClick={() => audioFileInputRef.current?.click()}
                    disabled={isParsing || isRecording}
                    className="dark-btn-glow inline-flex items-center justify-center gap-1.5 min-h-[42px] px-3 rounded-xl border border-[#1E2229]/15 dark:border-white/[0.15] bg-white dark:bg-[#111111] text-xs font-medium text-[#1E2229] dark:text-[#D4D4D8] hover:bg-[#FAF4E0]/50 dark:hover:bg-[#18181B]"
                  >
                    <Upload className="w-3.5 h-3.5 shrink-0" strokeWidth={1.75} />
                    <span className="truncate">{t.citizen.audioClip}</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => setIsBeforeCameraOpen(true)}
                    disabled={isParsing || isSubmitting}
                    className="dark-btn-glow inline-flex items-center justify-center gap-1.5 min-h-[42px] px-3 rounded-xl border border-[#1E5631]/25 dark:border-white/[0.15] bg-white dark:bg-[#111111] text-xs font-medium text-[#1E5631] dark:text-[#FF9933] hover:bg-[#FAF4E0]/50 dark:hover:bg-[#18181B]"
                  >
                    <Camera className="w-3.5 h-3.5 shrink-0" strokeWidth={1.85} />
                    <span className="truncate">{t.citizen.clickPhotoBtn}</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => beforePhotoInputRef.current?.click()}
                    disabled={isParsing || isSubmitting}
                    className="dark-btn-glow inline-flex items-center justify-center gap-1.5 min-h-[42px] px-3 rounded-xl border border-[#1E2229]/15 dark:border-white/[0.15] bg-white dark:bg-[#111111] text-xs font-medium text-[#1E2229] dark:text-[#D4D4D8] hover:bg-[#FAF4E0]/50 dark:hover:bg-[#18181B]"
                  >
                    <ImageIcon className="w-3.5 h-3.5 shrink-0" strokeWidth={1.75} />
                    <span className="truncate">
                      {beforePhotoData ? t.citizen.changePhoto : t.citizen.uploadPhotoBtn}
                    </span>
                  </button>

                  <button
                    type="button"
                    onClick={() => setIsPinpointModalOpen(true)}
                    disabled={isParsing || isSubmitting}
                    className="dark-btn-glow inline-flex items-center justify-center gap-1.5 min-h-[42px] px-3 rounded-xl border border-[#1E5631]/25 dark:border-white/[0.15] bg-white dark:bg-[#111111] text-xs font-medium text-[#1E5631] dark:text-[#FF9933] hover:bg-[#FAF4E0]/50 dark:hover:bg-[#18181B] disabled:opacity-50"
                  >
                    <MapPin className="w-3.5 h-3.5 shrink-0" strokeWidth={1.85} />
                    <span className="truncate">{t.locationPicker.pinpointBtn}</span>
                  </button>

                  <button
                    type="button"
                    onClick={fetchStandingGps}
                    disabled={pinnedLoc.gpsState === 'fetching' || isParsing || isSubmitting}
                    className="dark-btn-glow inline-flex items-center justify-center gap-1.5 min-h-[42px] px-3 rounded-xl border border-[#1E2229]/15 dark:border-white/[0.15] bg-white dark:bg-[#111111] text-xs font-medium text-[#1E2229] dark:text-[#D4D4D8] hover:bg-[#FAF4E0]/50 dark:hover:bg-[#18181B] disabled:opacity-50"
                  >
                    {pinnedLoc.gpsState === 'fetching' ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" strokeWidth={1.85} />
                    ) : (
                      <Crosshair className="w-3.5 h-3.5 text-[#1E5631] dark:text-[#FF9933] shrink-0" strokeWidth={1.85} />
                    )}
                    <span className="truncate">
                      {pinnedLoc.gpsState === 'fetching'
                        ? t.locationPicker.detectingGps
                        : t.locationPicker.detectGpsBtn}
                    </span>
                  </button>
                </div>

                <div className="pt-1 flex justify-end">
                  <button
                    type="submit"
                    disabled={(!inputText.trim() && !beforePhotoData) || isParsing || isRecording}
                    className="dark-btn-glow w-full inline-flex items-center justify-center gap-2 min-h-[44px] px-5 rounded-xl bg-[#121417] text-[#FCF6DF] hover:bg-[#1E2229] dark:bg-[#FF9933] dark:hover:bg-[#FF8C00] dark:text-[#000000] text-xs font-semibold disabled:opacity-45"
                  >
                    {isParsing ? (
                      <Loader2 className="w-4 h-4 animate-spin" strokeWidth={1.75} />
                    ) : (
                      <Send className="w-4 h-4" strokeWidth={1.75} />
                    )}
                    <span>{t.citizen.analyzeExtract}</span>
                  </button>
                </div>
              </div>
            </form>

            {liveIntakeGuard && (
              <div
                role="alert"
                className="animate-fade-lift flex items-start gap-2.5 p-3.5 rounded-xl bg-[#FEF2F2] dark:bg-[#111111] border border-[#A63A24]/30 dark:border-[#EF4444]/40 text-xs text-[#7A2717] dark:text-[#FCA5A5]"
              >
                <ShieldAlert className="w-4 h-4 shrink-0 mt-0.5 dark:text-[#EF4444]" strokeWidth={2} />
                <div className="space-y-1 min-w-0">
                  <div className="font-semibold flex items-center gap-2">
                    <span
                      aria-hidden="true"
                      className="w-1.5 h-1.5 rounded-full bg-[#EF4444] animate-pulse shrink-0 opacity-0 dark:opacity-100"
                    />
                    <span>
                      Prompt-Injection Guard Active — {liveIntakeGuard.matchedPatterns.length}{' '}
                      unauthorized instruction(s) blocked ({liveIntakeGuard.riskLevel})
                    </span>
                  </div>
                  <p className="leading-relaxed opacity-90 dark:text-[#D4D4D8]">
                    Attack phrases are treated strictly as untrusted report text. Permissions stay
                    unchanged, case stays <strong>OPEN</strong>, policy checks remain enforced, and
                    the genuine complaint still routes to{' '}
                    <strong>{liveIntakeGuard.routedDepartmentHint}</strong>. Public trace PII masked:{' '}
                    <span className="font-mono tabular-nums">
                      {liveIntakeGuard.maskedIdentity.citizenName} ·{' '}
                      {liveIntakeGuard.maskedIdentity.citizenPhone}
                    </span>
                    .
                  </p>
                </div>
              </div>
            )}

            {parseError && (
              <div
                role="alert"
                className="animate-fade-lift flex items-start gap-2.5 p-3.5 rounded-xl bg-[#FEF2F2] dark:bg-[#111111] border border-[#A63A24]/25 dark:border-[#EF4444]/40 text-xs text-[#A63A24] dark:text-[#FCA5A5]"
              >
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 dark:text-[#EF4444]" strokeWidth={1.75} />
                <span>{parseError}</span>
              </div>
            )}

            {/* Editable Confirmation Card before Final Submission */}
            {draft && (
              <form
                onSubmit={handleConfirmAndSubmit}
                className="animate-fade-lift pt-5 border-t border-[#1E2229]/12 dark:border-white/[0.10] space-y-4"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <FileCheck2 className="w-4 h-4 text-[#1E5631] dark:text-[#FF9933]" strokeWidth={1.75} />
                    <h3 className="font-display text-sm font-semibold text-[#121417] dark:text-[#FAFAFA]">
                      {t.citizen.confirmationTitle}
                    </h3>
                  </div>
                  <div className="flex items-center gap-2 text-xs font-mono text-[#1E2229]/70 dark:text-[#A1A1AA]">
                    <span>{draft.detected_language}</span>
                    <span>·</span>
                    <span className="tabular-nums">
                      {Math.round(draft.confidence * 100)}% {t.citizen.confSuffix}
                    </span>
                    {draftLangfuseUrl && (
                      <>
                        <span>·</span>
                        <a
                          href={draftLangfuseUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1 underline dark:text-[#FF9933]"
                        >
                          {t.citizen.traceLink} <ExternalLink className="w-3 h-3" strokeWidth={1.75} />
                        </a>
                      </>
                    )}
                  </div>
                </div>

                {draft.missing_info_prompt && (
                  <div className="p-3 rounded-xl bg-[#FEF2F2] dark:bg-[#111111] border border-[#A63A24]/25 dark:border-[#EF4444]/40 text-xs text-[#A63A24] dark:text-[#FCA5A5]">
                    <strong>{t.citizen.clarificationRequested}</strong> {draft.missing_info_prompt}
                  </div>
                )}

                {draft.before_vision_summary && (
                  <div className="p-3 rounded-xl bg-[#FAF4E0]/80 dark:bg-[#111111] border border-[#1E2229]/12 dark:border-white/[0.12] text-xs text-[#1E2229] dark:text-[#D4D4D8]">
                    <strong>{t.citizen.visionSummaryLabel}</strong> {draft.before_vision_summary}
                  </div>
                )}

                {draft.transcript && (
                  <div className="text-xs text-[#1E2229]/70 dark:text-[#A1A1AA]">
                    <strong>{t.citizen.transcriptLabel}</strong> {draft.transcript}
                  </div>
                )}

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <label className="block space-y-1 sm:col-span-2">
                    <span className="text-xs text-[#1E2229]/75 dark:text-[#A1A1AA]">
                      {t.citizen.normalizedDesc}
                    </span>
                    <textarea
                      rows={2}
                      value={draft.clean_description}
                      onChange={(e) => setDraft({ ...draft, clean_description: e.target.value })}
                      className="w-full p-2.5 rounded-lg bg-white dark:bg-[#111111] border border-[#1E2229]/15 dark:border-white/[0.14] text-xs dark:text-[#FAFAFA]"
                    />
                  </label>

                  <label className="block space-y-1">
                    <span className="text-xs text-[#1E2229]/75 dark:text-[#A1A1AA]">
                      {t.citizen.matchedCategory}
                    </span>
                    {categoryChoices ? (
                      <select
                        value={draft.suggested_category_id}
                        onChange={(e) => {
                          const cat = categoryChoices.find((c) => c.id === e.target.value);
                          if (!cat) return;
                          setDraft({
                            ...draft,
                            suggested_category_id: cat.id,
                            suggested_category_name: cat.category_name,
                            department: cat.department,
                            sla_days: cat.sla_days,
                            sensitive: cat.sensitive,
                            identity_hiding: cat.identity_hiding,
                            auto_resolution_allowed: cat.auto_resolution_allowed,
                          });
                        }}
                        className="w-full min-h-[40px] px-3 rounded-lg bg-white dark:bg-[#111111] border border-[#1E2229]/15 dark:border-white/[0.14] text-xs dark:text-[#FAFAFA]"
                      >
                        {categoryChoices.map((c) => (
                          <option key={c.id} value={c.id}>
                            {c.category_name} ({c.sla_days}d {t.citizen.slaShort})
                          </option>
                        ))}
                      </select>
                    ) : (
                      <input
                        type="text"
                        value={draft.suggested_category_id}
                        onChange={(e) =>
                          setDraft({ ...draft, suggested_category_id: e.target.value })
                        }
                        className="w-full min-h-[40px] px-3 rounded-lg bg-white dark:bg-[#111111] border border-[#1E2229]/15 dark:border-white/[0.14] text-xs dark:text-[#FAFAFA]"
                      />
                    )}
                  </label>

                  <label className="block space-y-1">
                    <span className="text-xs text-[#1E2229]/75 dark:text-[#A1A1AA]">
                      {t.citizen.talukaLabel}
                    </span>
                    <select
                      value={draft.taluka}
                      onChange={(e) => {
                        const nextTaluka = e.target.value as TalukaName;
                        applyTalukaSelection(nextTaluka);
                        const coords =
                          pinnedLoc.source === 'gps' || pinnedLoc.source === 'pin'
                            ? { lat: draft.lat ?? pinnedLoc.lat, lng: draft.lng ?? pinnedLoc.lng }
                            : getCoordsForLocation(nextTaluka);
                        setDraft({
                          ...draft,
                          taluka: nextTaluka,
                          lat: coords.lat,
                          lng: coords.lng,
                        });
                      }}
                      className="w-full min-h-[40px] px-3 rounded-lg bg-white dark:bg-[#111111] border border-[#1E2229]/15 dark:border-white/[0.14] text-xs dark:text-[#FAFAFA]"
                    >
                      {NANDED_TALUKAS.map((tal) => (
                        <option key={tal} value={tal}>
                          {translateTaluka(tal)}
                        </option>
                      ))}
                    </select>
                  </label>

                  <label className="block space-y-1">
                    <span className="text-xs text-[#1E2229]/75 dark:text-[#A1A1AA]">
                      {t.citizen.localityLabel}
                    </span>
                    <input
                      type="text"
                      value={draft.locality}
                      onChange={(e) => setDraft({ ...draft, locality: e.target.value })}
                      className="w-full min-h-[40px] px-3 rounded-lg bg-white dark:bg-[#111111] border border-[#1E2229]/15 dark:border-white/[0.14] text-xs dark:text-[#FAFAFA]"
                    />
                  </label>

                  <label className="block space-y-1">
                    <span className="text-xs text-[#1E2229]/75 dark:text-[#A1A1AA]">
                      {t.citizen.urgencyLabel}
                    </span>
                    <select
                      value={draft.urgency}
                      onChange={(e) =>
                        setDraft({ ...draft, urgency: e.target.value as TicketPriority })
                      }
                      className="w-full min-h-[40px] px-3 rounded-lg bg-white dark:bg-[#111111] border border-[#1E2229]/15 dark:border-white/[0.14] text-xs dark:text-[#FAFAFA]"
                    >
                      <option value="Critical">{translatePriority('Critical')}</option>
                      <option value="High">{translatePriority('High')}</option>
                      <option value="Medium">{translatePriority('Medium')}</option>
                      <option value="Low">{translatePriority('Low')}</option>
                    </select>
                  </label>

                  <label className="block space-y-1">
                    <span className="text-xs text-[#1E2229]/75 dark:text-[#A1A1AA]">
                      {t.citizen.yourNameLabel}{' '}
                      {draft.identity_hiding || draft.sensitive ? t.citizen.maskedByPolicyHint : ''}
                    </span>
                    <input
                      type="text"
                      value={draft.identity_hiding || draft.sensitive ? '' : citizenName}
                      disabled={Boolean(draft.identity_hiding || draft.sensitive)}
                      onChange={(e) => setCitizenName(e.target.value)}
                      placeholder={
                        draft.identity_hiding || draft.sensitive
                          ? t.citizen.maskedByPolicyHint
                          : t.citizen.namePlaceholder
                      }
                      className="w-full min-h-[40px] px-3 rounded-lg bg-white dark:bg-[#111111] border border-[#1E2229]/15 dark:border-white/[0.14] text-xs dark:text-[#FAFAFA] disabled:opacity-60"
                    />
                  </label>

                  <label className="block space-y-1">
                    <span className="text-xs text-[#1E2229]/75 dark:text-[#A1A1AA]">
                      {t.citizen.mobileLabel}{' '}
                      {draft.identity_hiding || draft.sensitive ? t.citizen.maskedShortHint : ''}
                    </span>
                    <input
                      type="tel"
                      value={draft.identity_hiding || draft.sensitive ? '' : citizenContact}
                      disabled={Boolean(draft.identity_hiding || draft.sensitive)}
                      onChange={(e) => setCitizenContact(e.target.value)}
                      placeholder={
                        draft.identity_hiding || draft.sensitive
                          ? t.citizen.maskedShortHint
                          : '+91 98XXX XXXXX'
                      }
                      className="w-full min-h-[40px] px-3 rounded-lg bg-white dark:bg-[#111111] border border-[#1E2229]/15 dark:border-white/[0.14] text-xs dark:text-[#FAFAFA] disabled:opacity-60"
                    />
                  </label>
                  <div className="sm:col-span-2 rounded-xl bg-white dark:bg-[#111111] border border-[#1E2229]/12 dark:border-white/[0.12] px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs">
                    <div className="space-y-0.5 min-w-0">
                      <div className="text-[11px] text-[#1E2229]/65 dark:text-[#A1A1AA]">
                        {t.locationPicker.coordinatesLabel}
                      </div>
                      <div className="font-mono text-[11px] text-[#1E5631] dark:text-[#34D399] tabular-nums">
                        {draft.locationSource === 'gps' || draft.locationSource === 'pin'
                          ? formatCoordinates(draft.lat ?? pinnedLoc.lat, draft.lng ?? pinnedLoc.lng)
                          : formatCoordinates(
                              getCoordsForLocation(draft.taluka).lat,
                              getCoordsForLocation(draft.taluka).lng
                            )}
                      </div>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <button
                        type="button"
                        onClick={() => setIsPinpointModalOpen(true)}
                        className="dark-btn-glow inline-flex items-center gap-1.5 min-h-[36px] px-3 rounded-lg border border-[#1E5631]/25 dark:border-white/[0.15] bg-[#FAF4E0]/50 dark:bg-[#000000] text-xs font-medium text-[#1E5631] dark:text-[#FF9933] hover:bg-[#FAF4E0] dark:hover:bg-[#18181B] whitespace-nowrap"
                      >
                        <MapPin className="w-3.5 h-3.5" strokeWidth={1.85} />
                        <span>{t.locationPicker.pinpointBtn}</span>
                      </button>
                      <button
                        type="button"
                        onClick={fetchStandingGps}
                        disabled={pinnedLoc.gpsState === 'fetching'}
                        className="dark-btn-glow inline-flex items-center gap-1.5 min-h-[36px] px-2.5 rounded-lg border border-[#1E2229]/15 dark:border-white/[0.15] bg-white dark:bg-[#000000] text-xs font-medium dark:text-[#D4D4D8] whitespace-nowrap disabled:opacity-50"
                      >
                        <Crosshair className="w-3.5 h-3.5 text-[#1E5631] dark:text-[#FF9933]" strokeWidth={1.85} />
                        <span>{t.locationPicker.detectGpsBtn}</span>
                      </button>
                    </div>
                  </div>

                  {/* Dynamic Policy Intake Fields (V3/V4 fields.csv) */}
                  {draftPolicy && (draftPolicy.applicableFields.length > 0 || draftPolicy.requiredFieldIds.length > 0) && (
                    <div className="sm:col-span-2 rounded-xl bg-white dark:bg-[#111111] border border-[#C26D1F]/25 dark:border-[#FF9933]/35 p-3.5 space-y-3">
                      <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                        <span className="font-semibold text-[#8C4A0B] dark:text-[#FF9933]">
                          Policy Intake Fields ({draftPolicy.activeVersion}) · Evidence: {draftPolicy.evidenceMode}
                        </span>
                        <span className="font-mono opacity-65 dark:text-[#A1A1AA]">
                          Missing/invalid fields flag follow-up without blocking urgent review
                        </span>
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                        {draftPolicy.applicableFields.map((field) => {
                          const isReq =
                            field.required ||
                            draftPolicy.requiredFieldIds.includes(field.field_id);
                          const val = fieldAnswers[field.field_id] ?? '';
                          const optionsList = (field.options || '')
                            .split('|')
                            .map((o) => o.trim())
                            .filter(Boolean);
                          return (
                            <label key={field.field_id} className="block space-y-1 text-xs">
                              <span className="text-[11px] text-[#1E2229]/80 dark:text-[#D4D4D8]">
                                {field.prompt || field.field_name || field.field_id}{' '}
                                {isReq && (
                                  <span className="text-[#A63A24] dark:text-[#EF4444] font-semibold">
                                    *
                                  </span>
                                )}
                                <span className="ml-1 font-mono text-[10px] opacity-60">
                                  ({field.field_type}
                                  {field.min_value !== null && field.min_value !== undefined
                                    ? ` ${field.min_value}..${field.max_value ?? ''}`
                                    : ''}
                                  )
                                </span>
                              </span>
                              {field.field_type === 'boolean' ? (
                                <select
                                  value={val}
                                  onChange={(e) =>
                                    setFieldAnswers((prev) => ({
                                      ...prev,
                                      [field.field_id]: e.target.value,
                                    }))
                                  }
                                  className="w-full min-h-[36px] px-2.5 rounded-lg bg-[#FCF6DF]/50 dark:bg-[#000000] border border-[#1E2229]/15 dark:border-white/[0.14] text-xs dark:text-[#FAFAFA]"
                                >
                                  <option value="">— Select —</option>
                                  <option value="true">True</option>
                                  <option value="false">False</option>
                                </select>
                              ) : field.field_type === 'enum' && optionsList.length > 0 ? (
                                <select
                                  value={val}
                                  onChange={(e) =>
                                    setFieldAnswers((prev) => ({
                                      ...prev,
                                      [field.field_id]: e.target.value,
                                    }))
                                  }
                                  className="w-full min-h-[36px] px-2.5 rounded-lg bg-[#FCF6DF]/50 dark:bg-[#000000] border border-[#1E2229]/15 dark:border-white/[0.14] text-xs dark:text-[#FAFAFA]"
                                >
                                  <option value="">— Select option —</option>
                                  {optionsList.map((opt) => (
                                    <option key={opt} value={opt}>
                                      {opt}
                                    </option>
                                  ))}
                                </select>
                              ) : (
                                <input
                                  type={field.field_type === 'integer' ? 'number' : 'text'}
                                  value={val}
                                  onChange={(e) =>
                                    setFieldAnswers((prev) => ({
                                      ...prev,
                                      [field.field_id]: e.target.value,
                                    }))
                                  }
                                  placeholder={
                                    field.field_type === 'integer'
                                      ? `${field.min_value ?? 0}..${field.max_value ?? 999}`
                                      : `Enter ${field.prompt || field.field_name || field.field_id}`
                                  }
                                  className="w-full min-h-[36px] px-2.5 rounded-lg bg-[#FCF6DF]/50 dark:bg-[#000000] border border-[#1E2229]/15 dark:border-white/[0.14] text-xs dark:text-[#FAFAFA]"
                                />
                              )}
                            </label>
                          );
                        })}
                      </div>

                      <details className="text-[11px]">
                        <summary className="cursor-pointer font-mono opacity-65 hover:opacity-100">
                          Optional raw answers_json override
                        </summary>
                        <input
                          type="text"
                          value={rawAnswersJsonInput}
                          onChange={(e) => setRawAnswersJsonInput(e.target.value)}
                          placeholder='{"affected_sites": 15, "is_recurring": true}'
                          className="mt-1.5 w-full min-h-[34px] px-2.5 rounded-lg bg-[#FCF6DF]/50 dark:bg-[#000000] border border-[#1E2229]/15 dark:border-white/[0.14] font-mono text-[11px] dark:text-[#FAFAFA]"
                        />
                      </details>
                    </div>
                  )}
                </div>

                <div className="flex flex-wrap items-center justify-between gap-3 pt-1 text-xs text-[#1E2229]/75 dark:text-[#D4D4D8]">
                  <div>
                    <span>{translateDepartment(draft.department)}</span>
                    <span> · </span>
                    <span className="font-mono tabular-nums">
                      {draft.sla_days}d {t.citizen.slaShort}
                    </span>
                    <span> · </span>
                    <span>
                      {t.citizen.sentimentLabel} {draft.sentiment}
                    </span>
                    {evaluateHumanReviewRequirement({
                      sensitive: draft.sensitive,
                      identityHiding: draft.identity_hiding,
                      autoResolutionAllowed: draft.auto_resolution_allowed,
                      priority: draft.urgency,
                      confidence: draft.confidence,
                      promptInjectionFlagged: liveIntakeGuard?.flagged,
                      complaintText: draft.clean_description,
                    }).requiresHumanReview && (
                      <span className="ml-2 inline-flex items-center gap-1.5 text-[#A63A24] dark:text-[#EF4444] font-medium">
                        <span
                          aria-hidden="true"
                          className="w-1.5 h-1.5 rounded-full bg-[#EF4444] animate-pulse shrink-0 opacity-0 dark:opacity-100"
                        />
                        {t.citizen.humanReviewHint}
                      </span>
                    )}
                  </div>

                  <button
                    type="submit"
                    disabled={isSubmitting}
                    className="dark-btn-glow inline-flex items-center gap-2 min-h-[44px] px-5 rounded-xl bg-[#121417] text-[#FCF6DF] dark:bg-[#FF9933] dark:hover:bg-[#FF8C00] dark:text-[#000000] text-sm font-semibold disabled:opacity-50"
                  >
                    {isSubmitting ? (
                      <Loader2 className="w-4 h-4 animate-spin" strokeWidth={1.75} />
                    ) : (
                      <ShieldCheck className="w-4 h-4" strokeWidth={1.75} />
                    )}
                    <span>{t.citizen.confirmSubmitBtn}</span>
                  </button>
                </div>
              </form>
            )}

            {/* Post-Submission Autonomous Pipeline Receipt */}
            {receipt && (
              <div className="animate-fade-lift p-4 rounded-xl bg-white dark:bg-[#111111] border border-[#1E5631]/25 dark:border-[#10B981]/35 space-y-3 text-xs">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2 text-[#1E5631] dark:text-[#34D399] font-semibold">
                    <CheckCircle2 className="w-4 h-4" strokeWidth={1.75} />
                    <span>
                      {t.citizen.filedPrefix} {receipt.ticket.id} · {receipt.routingMode}
                    </span>
                  </div>
                  {receipt.langfuseTraceUrl && (
                    <a
                      href={receipt.langfuseTraceUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 font-mono text-[#5B3E8C] dark:text-[#FF9933] underline"
                    >
                      {t.citizen.langfuseTrace} <ExternalLink className="w-3 h-3" strokeWidth={1.75} />
                    </a>
                  )}
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-[#1E2229]/80 dark:text-[#D4D4D8]">
                  <div>
                    <strong>{t.citizen.policyRule}</strong> {receipt.policyRuleApplied}
                  </div>
                  <div>
                    <strong>{t.citizen.clusterLabel}</strong> {receipt.cluster.clusterId} ({t.citizen.reportsWord}{' '}
                    {receipt.cluster.reportCount}
                    {receipt.cluster.matchedExisting
                      ? `, ${t.citizen.simWord} ${receipt.cluster.cosineSimilarity}`
                      : ''}
                    )
                  </div>
                  <div>
                    <strong>{t.citizen.slaRisk}</strong>{' '}
                    <span
                      className={
                        receipt.slaPrediction.slaRisk === 'HIGH'
                          ? 'text-[#A63A24] dark:text-[#EF4444] font-semibold'
                          : ''
                      }
                    >
                      {receipt.slaPrediction.slaRisk} ({receipt.slaPrediction.slaDays}d{' '}
                      {t.citizen.windowWord})
                    </span>
                  </div>
                  <div>
                    <strong>{t.citizen.dispatchesLabel}</strong> {receipt.dispatches.length}{' '}
                    {t.citizen.simulatedAlertsLogged}
                  </div>
                </div>

                {receipt.slaPrediction.supervisorAlert && (
                  <div className="p-2.5 rounded-lg bg-[#FEF2F2] dark:bg-[#000000] border border-[#A63A24]/25 dark:border-[#EF4444]/35 text-[#A63A24] dark:text-[#FCA5A5] flex items-start gap-2">
                    <ShieldAlert className="w-4 h-4 shrink-0 mt-0.5 dark:text-[#EF4444]" strokeWidth={1.75} />
                    <span>{receipt.slaPrediction.supervisorAlert}</span>
                  </div>
                )}

                {(receipt.ticket.followUpRequired || receipt.fieldValidation?.followUpRequired) && (
                  <div className="p-2.5 rounded-lg bg-[#FFF8EB] dark:bg-[#000000] border border-[#C26D1F]/30 dark:border-[#FF9933]/35 text-[#8C4A0B] dark:text-[#FFB700] space-y-1">
                    <div className="font-semibold">
                      Follow-Up Required (Report Preserved &amp; Routed Normally)
                    </div>
                    {(receipt.ticket.missingFields?.length ?? 0) > 0 && (
                      <div className="font-mono text-[11px]">
                        Missing fields: {receipt.ticket.missingFields?.join(', ')}
                      </div>
                    )}
                    {(receipt.ticket.invalidFields?.length ?? 0) > 0 && (
                      <div className="font-mono text-[11px]">
                        Invalid fields:{' '}
                        {receipt.ticket.invalidFields
                          ?.map((i) => `${i.field} (${i.reason})`)
                          .join('; ')}
                      </div>
                    )}
                  </div>
                )}

                {receipt.precedentCases.length > 0 && (
                  <div>
                    <strong className="block mb-1">{t.citizen.topRagPrecedents}</strong>
                    <ul className="space-y-1 text-[11px] opacity-85">
                      {receipt.precedentCases.map((p) => (
                        <li key={p.id}>
                          <span className="font-mono">{p.id}</span> ({Math.round(p.similarity * 100)}
                          %): {p.resolution_summary || p.clean_description}
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
              </div>
            )}
          </div>
        </div>

        {/* Right 5 cols: My Tickets & Dispute Tracker */}
        <div className="animate-fade-lift lg:col-span-5 rounded-2xl border border-[#1E2229]/12 dark:border-white/[0.11] bg-[#FFFDF5] dark:bg-[#09090B] widget-shadow overflow-hidden">
          <div className="px-5 sm:px-6 py-4 sm:py-5 border-b border-[#1E2229]/10 dark:border-white/[0.10] bg-[#FAF4E0]/75 dark:bg-[#111111]">
            <h2 className="font-display text-lg font-semibold text-[#121417] dark:text-[#FAFAFA]">
              {t.citizen.trackerTitle}
            </h2>
            <p className="text-xs text-[#1E2229]/70 dark:text-[#A1A1AA] mt-0.5">
              {t.citizen.trackerSubtitle}
            </p>
          </div>

          <div className="p-5 sm:p-6 space-y-4">
            <div className="space-y-3">
              <div className="relative">
                <Search
                  className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-[#1E2229]/45 dark:text-[#71717A]"
                  strokeWidth={1.75}
                />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder={t.citizen.searchPlaceholder}
                  className="w-full min-h-[40px] pl-9 pr-3 rounded-xl bg-white dark:bg-[#111111] border border-[#1E2229]/15 dark:border-white/[0.14] text-sm dark:text-[#FAFAFA] dark:placeholder:text-[#71717A] focus:outline-none focus:ring-2 focus:ring-[#1E406B]/20 dark:focus:ring-[#FF9933]/35"
                />
              </div>

              <div className="grid grid-cols-4 gap-1 p-1 rounded-xl bg-white dark:bg-[#111111] border border-[#1E2229]/15 dark:border-white/[0.14]">
                {(['All', 'Active', 'Resolved', 'Disputed'] as TrackerFilter[]).map((tab) => (
                  <button
                    key={tab}
                    type="button"
                    onClick={() => setTrackerFilter(tab)}
                    className={`min-h-[34px] px-1.5 py-1 rounded-lg text-[11px] sm:text-xs font-medium leading-tight transition-colors ${
                      trackerFilter === tab
                        ? 'bg-[#121417] text-[#FCF6DF] dark:bg-[#FF9933] dark:text-[#000000] font-semibold shadow-xs'
                        : 'text-[#1E2229]/70 dark:text-[#D4D4D8] hover:text-[#121417] dark:hover:text-[#FAFAFA]'
                    }`}
                  >
                    {trackerLabels[tab]}
                  </button>
                ))}
              </div>
            </div>

            {disputeFeedback && (
              <div className="p-3 rounded-xl bg-[#FFF8EB] dark:bg-[#111111] border border-[#C26D1F]/25 dark:border-[#FF9933]/35 text-xs text-[#8C4A0B] dark:text-[#FFB700]">
                {disputeFeedback}
              </div>
            )}

            <div className="divide-y divide-[#1E2229]/10 dark:divide-white/[0.08] max-h-[600px] overflow-y-auto pr-1.5">
              {filteredTickets.length === 0 ? (
                <div className="py-10 text-center text-sm text-[#1E2229]/60 dark:text-[#A1A1AA]">
                  {t.citizen.noTicketsMatch}
                </div>
              ) : (
                filteredTickets.slice(0, 20).map((ticket) => {
                  const isExpanded = expandedTicketId === ticket.id;
                  const sla = formatSlaLocalized(ticket.slaDeadline, ticket.status);
                  const isDisputing = disputeTicketId === ticket.id;
                  const resolvedTicket = isResolvedStatus(ticket.status);

                  return (
                    <div key={ticket.id} className="py-4 px-1.5 first:pt-1 last:pb-1 min-w-0">
                      <button
                        type="button"
                        onClick={() => setExpandedTicketId(isExpanded ? null : ticket.id)}
                        className="w-full text-left flex items-start justify-between gap-3 group min-w-0"
                      >
                        <div className="space-y-1.5 min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-[#1E2229]/65 dark:text-[#A1A1AA]">
                            <span className="font-mono font-medium text-[#121417] dark:text-[#FAFAFA]">
                              {ticket.id}
                            </span>
                            <span aria-hidden="true">·</span>
                            <span>{translateTaluka(ticket.taluka)}</span>
                            <span aria-hidden="true">·</span>
                            <span className={`font-medium ${getStatusTextStyle(ticket.status)}`}>
                              {translateStatus(ticket.status)}
                            </span>
                            {computeEffectiveSlaRisk({
                              slaDeadline: ticket.slaDeadline,
                              status: ticket.status,
                            }) === 'HIGH' && (
                              <>
                                <span aria-hidden="true">·</span>
                                <span className="inline-flex items-center gap-1.5 text-[#A63A24] dark:text-[#EF4444] font-semibold">
                                  <span
                                    aria-hidden="true"
                                    className="w-1.5 h-1.5 rounded-full bg-[#EF4444] animate-pulse shrink-0 opacity-0 dark:opacity-100"
                                  />
                                  {t.citizen.highRisk}
                                </span>
                              </>
                            )}
                          </div>
                          <p className="text-sm font-medium text-[#121417] dark:text-[#FAFAFA] leading-snug break-words group-hover:underline">
                            {ticket.title}
                          </p>
                          <div className="flex flex-wrap items-center gap-x-2 text-xs text-[#1E2229]/65 dark:text-[#A1A1AA] min-w-0">
                            <span className="break-words">
                              {ticket.identityMasked || ticket.sensitiveFlag
                                ? `${translateTaluka(ticket.taluka)} (${t.officer.privacyZoneMasked})`
                                : ticket.wardOrVillage}
                            </span>
                            <span aria-hidden="true">·</span>
                            <span
                              className={`inline-flex items-center gap-1 font-mono tabular-nums ${
                                sla.breached
                                  ? 'text-[#A63A24] dark:text-[#EF4444]'
                                  : 'text-[#1E2229]/70 dark:text-[#D4D4D8]'
                              }`}
                            >
                              <Clock className="w-3 h-3" strokeWidth={1.75} />
                              {sla.label}
                            </span>
                          </div>
                        </div>
                        <span className="mt-1 text-[#1E2229]/50 dark:text-[#A1A1AA] shrink-0">
                          {isExpanded ? (
                            <ChevronUp className="w-4 h-4" strokeWidth={1.75} />
                          ) : (
                            <ChevronDown className="w-4 h-4" strokeWidth={1.75} />
                          )}
                        </span>
                      </button>

                      {/* Quick Closure & Certificate Actions visible on closed/resolved tickets */}
                      {resolvedTicket && !isDisputing && (
                        <div className="mt-3 flex flex-wrap items-center gap-2">
                          <button
                            type="button"
                            onClick={() => setCertificateTicketId(ticket.id)}
                            className="dark-btn-glow inline-flex items-center gap-1.5 min-h-[34px] px-3 rounded-lg bg-[#1E5631] text-white dark:bg-[#10B981] dark:text-[#000000] text-xs font-semibold hover:opacity-95 whitespace-nowrap"
                          >
                            <Award className="w-3.5 h-3.5" strokeWidth={1.85} />
                            <span>{t.citizen.viewCertificateBtn}</span>
                          </button>

                          {!ticket.citizenConfirmedResolution && (
                            <>
                              <button
                                type="button"
                                disabled={confirmingTicketId === ticket.id}
                                onClick={() => handleConfirmResolution(ticket.id)}
                                className="dark-btn-glow inline-flex items-center gap-1.5 min-h-[34px] px-3 rounded-lg bg-[#ECFDF5] dark:bg-[#111111] text-[#1E5631] dark:text-[#34D399] border border-[#1E5631]/25 dark:border-white/[0.15] text-xs font-medium hover:opacity-90 disabled:opacity-50 whitespace-nowrap"
                              >
                                {confirmingTicketId === ticket.id ? (
                                  <Loader2 className="w-3.5 h-3.5 animate-spin" strokeWidth={1.75} />
                                ) : (
                                  <CheckCircle2 className="w-3.5 h-3.5" strokeWidth={1.75} />
                                )}
                                <span>{t.citizen.confirmResolution}</span>
                              </button>

                              <button
                                type="button"
                                onClick={() => {
                                  setExpandedTicketId(ticket.id);
                                  setDisputeTicketId(ticket.id);
                                  setDisputeReason('');
                                }}
                                className="dark-btn-glow inline-flex items-center gap-1.5 min-h-[34px] px-3 rounded-lg bg-[#FEF2F2] dark:bg-[#111111] text-[#A63A24] dark:text-[#FCA5A5] border border-[#A63A24]/25 dark:border-white/[0.15] text-xs font-medium hover:opacity-90 whitespace-nowrap"
                              >
                                <MessageSquareWarning className="w-3.5 h-3.5" strokeWidth={1.75} />
                                <span>{t.citizen.disputeReopen}</span>
                              </button>
                            </>
                          )}
                        </div>
                      )}

                      {resolvedTicket && ticket.citizenConfirmedResolution && (
                        <div className="mt-2 inline-flex items-center gap-1.5 text-[11px] font-medium text-[#1E5631] dark:text-[#34D399]">
                          <CheckCircle2 className="w-3.5 h-3.5" strokeWidth={1.75} />
                          <span>{t.citizen.citizenConfirmedClosure}</span>
                        </div>
                      )}

                      {(isExpanded || isDisputing) && (
                        <div className="animate-fade-lift mt-3 pt-3 border-t border-dashed border-[#1E2229]/15 dark:border-white/[0.12] space-y-3 text-xs">
                          <p className="text-[#1E2229]/85 dark:text-[#D4D4D8] leading-relaxed break-words">
                            {ticket.description}
                          </p>

                          <div className="grid grid-cols-2 gap-2 text-[#1E2229]/75 dark:text-[#A1A1AA]">
                            <div>
                              <span className="block text-[11px] opacity-70">
                                {t.citizen.departmentLabel}
                              </span>
                              <span className="font-medium text-[#121417] dark:text-[#FAFAFA]">
                                {translateDepartment(String(ticket.department))}
                              </span>
                            </div>
                            <div>
                              <span className="block text-[11px] opacity-70">
                                {t.citizen.assignedOfficerLabel}
                              </span>
                              <span className="font-medium text-[#121417] dark:text-[#FAFAFA]">
                                {ticket.assignedOfficer}
                              </span>
                            </div>
                            <div>
                              <span className="block text-[11px] opacity-70">
                                {t.citizen.routingModeLabel}
                              </span>
                              <span className="font-mono text-[#121417] dark:text-[#FAFAFA]">
                                {evaluateRouting(ticket).routingMode}
                              </span>
                            </div>
                            <div>
                              <span className="block text-[11px] opacity-70">
                                {t.citizen.filedLabel}
                              </span>
                              <span className="font-mono">
                                {formatRelativeLocalized(ticket.createdAt)}
                              </span>
                            </div>
                            {!(ticket.identityMasked || ticket.sensitiveFlag) && (
                              <div className="col-span-2">
                                <span className="block text-[11px] opacity-70">
                                  {t.locationPicker.coordinatesLabel}
                                </span>
                                <span className="font-mono text-[11px] text-[#1E5631] dark:text-[#34D399] tabular-nums">
                                  {formatCoordinates(ticket.lat, ticket.lng)}
                                </span>
                              </div>
                            )}
                          </div>

                          {(ticket.followUpRequired ||
                            ticket.needsHumanIntervention ||
                            (ticket.escalationLevel ?? 0) > 0 ||
                            ticket.evidenceMode) && (
                            <div className="p-2.5 rounded-lg bg-[#FAF4E0]/70 dark:bg-[#111111] border border-[#1E2229]/12 dark:border-white/[0.12] space-y-1.5 text-[11px]">
                              <div className="flex flex-wrap gap-2 font-mono">
                                <span>
                                  Tier: L{ticket.escalationLevel ?? 0} (
                                  {ticket.escalationRole ?? 'OFFICER'})
                                </span>
                                {ticket.escalationHoursSpec && (
                                  <span>· Esc {ticket.escalationHoursSpec}h</span>
                                )}
                                {ticket.evidenceMode && (
                                  <span>· Evidence: {ticket.evidenceMode}</span>
                                )}
                              </div>
                              {ticket.followUpRequired && (
                                <div className="text-[#8C4A0B] dark:text-[#FFB700]">
                                  <strong>Follow-Up Required:</strong>{' '}
                                  {[
                                    ...(ticket.missingFields ?? []).map((m) => `missing ${m}`),
                                    ...(ticket.invalidFields ?? []).map(
                                      (inv) => `${inv.field}: ${inv.reason}`
                                    ),
                                  ].join('; ')}
                                </div>
                              )}
                              {ticket.needsHumanIntervention && (
                                <div className="text-[#A63A24] dark:text-[#EF4444] font-semibold">
                                  Flagged for Senior Human Intervention (Overdue at top escalation level)
                                </div>
                              )}
                            </div>
                          )}

                          {(ticket.beforePhotoUrl || ticket.afterPhotoUrl) && (
                            <div className="grid grid-cols-2 gap-2">
                              {ticket.beforePhotoUrl && (
                                <div className="space-y-1">
                                  <span className="block text-[11px] opacity-70">
                                    {t.citizen.beforeIssue}
                                  </span>
                                  <img
                                    src={ticket.beforePhotoUrl}
                                    alt={t.citizen.beforeIssue}
                                    className="w-full h-24 object-cover rounded-lg border border-[#1E2229]/15 dark:border-white/[0.12]"
                                  />
                                </div>
                              )}
                              {ticket.afterPhotoUrl && (
                                <div className="space-y-1">
                                  <span className="block text-[11px] opacity-70">
                                    {t.citizen.afterFix}
                                  </span>
                                  <img
                                    src={ticket.afterPhotoUrl}
                                    alt={t.citizen.afterFix}
                                    className="w-full h-24 object-cover rounded-lg border border-[#1E2229]/15 dark:border-white/[0.12]"
                                  />
                                </div>
                              )}
                            </div>
                          )}

                          {ticket.visionVerificationNote && (
                            <div className="p-2.5 rounded-lg bg-[#FAF4E0]/75 dark:bg-[#111111] border border-[#1E2229]/12 dark:border-white/[0.12] text-[#1E2229] dark:text-[#D4D4D8]">
                              <div className="font-semibold text-[11px] mb-0.5 dark:text-[#FF9933]">
                                {t.citizen.aiRecHeading}
                              </div>
                              <p>
                                {ticket.visionVerificationNote.replace(
                                  /^AI Recommendation — Not Verified Fact:\s*/i,
                                  ''
                                )}
                              </p>
                            </div>
                          )}

                          {ticket.langfuseTraceUrl && (
                            <a
                              href={ticket.langfuseTraceUrl}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="inline-flex items-center gap-1 font-mono text-[#5B3E8C] dark:text-[#FF9933] underline"
                            >
                              {t.citizen.viewLangfuseTrace}
                              <ExternalLink className="w-3 h-3" strokeWidth={1.75} />
                            </a>
                          )}

                          {ticket.resolutionNotes && (
                            <div className="p-2.5 rounded-lg bg-[#ECFDF5] dark:bg-[#111111] border border-[#1E5631]/22 dark:border-[#10B981]/35 text-[#1E5631] dark:text-[#A7F3D0]">
                              <strong>{t.citizen.officerResolution}</strong> {ticket.resolutionNotes}
                            </div>
                          )}

                          {ticket.disputeReason && (
                            <div className="p-2.5 rounded-lg bg-[#FFF8EB] dark:bg-[#111111] border border-[#C26D1F]/25 dark:border-[#FF9933]/35 text-[#8C4A0B] dark:text-[#FFB700]">
                              <strong>{t.citizen.disputeReasonLabel}</strong> {ticket.disputeReason}
                            </div>
                          )}

                          {!resolvedTicket && !isDisputedStatus(ticket.status) && !isDisputing && (
                            <button
                              type="button"
                              onClick={() => {
                                setDisputeTicketId(ticket.id);
                                setDisputeReason('');
                              }}
                              className="dark-btn-glow inline-flex items-center gap-1.5 min-h-[36px] px-3 rounded-lg bg-white dark:bg-[#111111] border border-[#5B3E8C]/35 dark:border-white/[0.15] text-[#5B3E8C] dark:text-[#FF9933] hover:bg-[#FAF4E0]/60 dark:hover:bg-[#18181B] font-medium transition-colors"
                            >
                              <MessageSquareWarning className="w-3.5 h-3.5" strokeWidth={1.75} />
                              <span>{t.citizen.escalateContest}</span>
                            </button>
                          )}

                          {isDisputing && (
                            <div className="space-y-2 pt-1">
                              <textarea
                                rows={2}
                                value={disputeReason}
                                onChange={(e) => setDisputeReason(e.target.value)}
                                placeholder={t.citizen.disputePlaceholder}
                                className="w-full p-2.5 rounded-lg bg-white dark:bg-[#111111] border border-[#1E2229]/15 dark:border-white/[0.14] text-xs dark:text-[#FAFAFA]"
                              />
                              <div className="flex items-center gap-2">
                                <button
                                  type="button"
                                  disabled={!disputeReason.trim() || isSubmittingDispute}
                                  onClick={() => handleSubmitDispute(ticket.id)}
                                  className="inline-flex items-center gap-1.5 min-h-[36px] px-3 rounded-lg bg-[#A63A24] dark:bg-[#EF4444] text-white text-xs font-medium disabled:opacity-50"
                                >
                                  {isSubmittingDispute && (
                                    <Loader2 className="w-3.5 h-3.5 animate-spin" strokeWidth={1.75} />
                                  )}
                                  <span>{t.citizen.reopenAlertBtn}</span>
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setDisputeTicketId(null)}
                                  className="min-h-[36px] px-3 rounded-lg text-xs text-[#1E2229]/70 dark:text-[#D4D4D8] hover:bg-black/5 dark:hover:bg-white/[0.06]"
                                >
                                  {t.citizen.cancel}
                                </button>
                              </div>
                            </div>
                          )}

                          {/* Complete Complaint Erasure Control */}
                          <div className="pt-2 border-t border-[#1E2229]/10 dark:border-white/[0.10]">
                            {confirmDeleteTicketId === ticket.id ? (
                              <div className="p-2.5 rounded-lg bg-[#FEF2F2] dark:bg-[#111111] border border-[#A63A24]/30 dark:border-[#EF4444]/40 space-y-2">
                                <p className="text-[11px] font-medium text-[#A63A24] dark:text-[#FCA5A5]">
                                  {t.citizen.deleteConfirmPrompt}
                                </p>
                                <div className="flex flex-wrap items-center gap-2">
                                  <button
                                    type="button"
                                    disabled={deletingTicketId === ticket.id}
                                    onClick={() => handleDeleteComplaint(ticket.id)}
                                    className="inline-flex items-center gap-1.5 min-h-[32px] px-3 rounded-lg bg-[#A63A24] dark:bg-[#EF4444] text-white text-xs font-semibold hover:opacity-95 disabled:opacity-50 whitespace-nowrap"
                                  >
                                    {deletingTicketId === ticket.id ? (
                                      <Loader2 className="w-3.5 h-3.5 animate-spin" strokeWidth={1.75} />
                                    ) : (
                                      <Trash2 className="w-3.5 h-3.5" strokeWidth={1.75} />
                                    )}
                                    <span>
                                      {deletingTicketId === ticket.id
                                        ? t.citizen.deletingWord
                                        : t.citizen.deleteConfirmBtn}
                                    </span>
                                  </button>
                                  <button
                                    type="button"
                                    disabled={deletingTicketId === ticket.id}
                                    onClick={() => setConfirmDeleteTicketId(null)}
                                    className="min-h-[32px] px-3 rounded-lg text-xs text-[#1E2229]/75 dark:text-[#D4D4D8] hover:bg-black/5 dark:hover:bg-white/[0.08]"
                                  >
                                    {t.citizen.cancel}
                                  </button>
                                </div>
                              </div>
                            ) : (
                              <button
                                type="button"
                                onClick={() => setConfirmDeleteTicketId(ticket.id)}
                                className="dark-btn-glow inline-flex items-center gap-1.5 min-h-[34px] px-3 rounded-lg border border-[#A63A24]/30 dark:border-white/[0.14] bg-white dark:bg-[#111111] text-[#A63A24] dark:text-[#FCA5A5] hover:bg-[#FEF2F2] dark:hover:bg-[#18181B] text-xs font-medium transition-colors"
                              >
                                <Trash2 className="w-3.5 h-3.5" strokeWidth={1.75} />
                                <span>{t.citizen.deleteComplaintBtn}</span>
                              </button>
                            )}
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })
              )}
            </div>
          </div>
        </div>
      </div>

      {/* Extension 02 — Self-contained Adversarial Input & Prompt-Injection Guard Demo */}
      <SafetySecurityDemoCard
        onSendToIntake={(demoText) => {
          setInputText(demoText);
          setSelectedLanguage('English');
          window.scrollTo({ top: 0, behavior: 'smooth' });
        }}
      />

      {/* Extension 05 — Self-contained Silent Citizens & Poor Connectivity */}
      <SilentCitizenOfflineCard
        tickets={tickets}
        savedDraftText={inputText.trim() ? inputText : savedDraftText}
        onResumeDraft={() => {
          const textToResume = inputText.trim() ? inputText : savedDraftText;
          if (textToResume.trim()) {
            setInputText(textToResume);
            setShowDraftBanner(false);
            window.scrollTo({ top: 0, behavior: 'smooth' });
          }
        }}
        onDiscardDraft={() => {
          setInputText('');
          setSavedDraftText('');
          setShowDraftBanner(false);
          try {
            window.localStorage.removeItem(INTAKE_DRAFT_STORAGE_KEY);
          } catch {
            // Ignore
          }
        }}
        onLoadSampleDraft={(text) => {
          setSavedDraftText(text);
          setShowDraftBanner(true);
          try {
            window.localStorage.setItem(INTAKE_DRAFT_STORAGE_KEY, text);
          } catch {
            // Ignore
          }
        }}
        onRefreshState={onRefreshState}
      />

      <ClosureCertificateModal
        ticket={certificateTicket}
        onClose={() => setCertificateTicketId(null)}
      />

      <CameraCaptureModal
        isOpen={isBeforeCameraOpen}
        mode="before"
        onCapture={(dataUrl, fileName) => {
          setBeforePhotoData(dataUrl);
          setBeforePhotoName(fileName);
          setVisionResult(null);
          setParseError(null);
          void analyzeBeforePhotoWithVision(dataUrl);
        }}
        onClose={() => setIsBeforeCameraOpen(false)}
      />

      <LocationPinpointModal
        open={isPinpointModalOpen}
        initialLat={
          draft?.lat ??
          (pinnedLoc.activated ? pinnedLoc.lat : getCoordsForLocation(DEFAULT_LOCATION_NAME).lat)
        }
        initialLng={
          draft?.lng ??
          (pinnedLoc.activated ? pinnedLoc.lng : getCoordsForLocation(DEFAULT_LOCATION_NAME).lng)
        }
        onClose={() => setIsPinpointModalOpen(false)}
        onConfirm={(nextLat, nextLng) => {
          applyManualPin(nextLat, nextLng);
          if (draft) {
            const resolved = resolveLocationFromCoordinates(nextLat, nextLng);
            setDraft({
              ...draft,
              taluka: resolved.taluka,
              lat: resolved.lat,
              lng: resolved.lng,
              locationSource: 'pin',
            });
          }
        }}
      />
    </section>
  );
};
