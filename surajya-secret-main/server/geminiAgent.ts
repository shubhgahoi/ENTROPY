import { Type } from '@google/genai';
import { getGeminiClient } from './clients.ts';
import {
  type CategoryMasterRow,
  type ChatbotHistoryItem,
  type ChatbotIntent,
  DEFAULT_LOCATION_NAME,
  type DuplicateCluster,
  type GrievanceTicket,
  type IntakeLanguage,
  type IntakeParseDraft,
  NANDED_TALUKAS,
  type TalukaMeta,
  type TalukaName,
  type TicketPriority,
} from '../src/types.ts';

const AGENT_MODEL = 'gemini-3.5-flash-lite';
const EMBEDDING_MODEL = 'gemini-embedding-001';

export async function generateBatchEmbeddings(texts: string[]): Promise<number[][]> {
  if (texts.length === 0) return [];
  const ai = getGeminiClient();
  const response = await ai.models.embedContent({
    model: EMBEDDING_MODEL,
    contents: texts,
    config: { outputDimensionality: 768 },
  });
  const embeddings = response.embeddings ?? [];
  if (embeddings.length !== texts.length) {
    throw new Error(
      `Batch embedding length mismatch: expected ${texts.length}, received ${embeddings.length}.`
    );
  }
  return embeddings.map((e) => e.values ?? []);
}

export async function analyzeCaseForOfficer(
  ticket: GrievanceTicket,
  cluster?: DuplicateCluster
): Promise<{
  actionPlan: string;
  verificationChecklist: string[];
  escalationAdvice: string;
  durationMs: number;
}> {
  const started = Date.now();
  const ai = getGeminiClient();

  const precedentContext =
    ticket.precedentCases && ticket.precedentCases.length > 0
      ? `Historical RAG Precedents:\n${ticket.precedentCases
          .map(
            (p) =>
              `- ${p.id} (sim ${Math.round(p.similarity * 100)}%): ${p.clean_description} -> Resolution: ${p.resolution_summary || 'Resolved'} (${p.resolution_hours || 24}h)`
          )
          .join('\n')}`
      : '';

  const response = await ai.models.generateContent({
    model: AGENT_MODEL,
    contents: `Prepare an actionable field-redressal brief for the Nanded District Nodal Officer inspecting ticket ${ticket.id}.
Title: ${ticket.title}
Taluka: ${ticket.taluka} (${ticket.wardOrVillage})
Department: ${ticket.department}
Priority: ${ticket.priority}
Status: ${ticket.status}
Routing Mode: ${ticket.routingMode || 'AUTO_DISPATCH'}
Policy Rule: ${ticket.policyRuleApplied || 'Standard SLA'}
Description: ${ticket.description}
${ticket.disputeReason ? `Citizen Dispute Reason: ${ticket.disputeReason}` : ''}
${cluster ? `Linked Incident Cluster (${cluster.id}, ${cluster.ticketIds.length} tickets): ${cluster.rootCauseSummary}` : ''}
${precedentContext}`,
    config: {
      systemInstruction:
        'You are the Surajya AI Officer Command Advisor for Nanded District. Provide concrete, grounded field inspection steps, equipment/crew dispatch notes, and citizen verification criteria.',
      responseMimeType: 'application/json',
      responseSchema: {
        type: Type.OBJECT,
        properties: {
          actionPlan: {
            type: Type.STRING,
            description: '2-3 sentence concrete field redressal plan tailored to the taluka and department.',
          },
          verificationChecklist: {
            type: Type.ARRAY,
            items: { type: Type.STRING },
            description: '3 concise verification items required before closing the case.',
          },
          escalationAdvice: {
            type: Type.STRING,
            description: '1 sentence guidance on SLA risk or cluster coordination.',
          },
        },
        required: ['actionPlan', 'verificationChecklist', 'escalationAdvice'],
      },
    },
  });

  const parsed = JSON.parse((response.text ?? '{}').trim());
  return {
    actionPlan:
      parsed.actionPlan ||
      'Dispatch taluka field engineer for physical site inspection and photo-verified rectification.',
    verificationChecklist: Array.isArray(parsed.verificationChecklist)
      ? parsed.verificationChecklist
      : ['Inspect site', 'Upload geo-tagged proof', 'Confirm citizen sign-off'],
    escalationAdvice: parsed.escalationAdvice || 'Monitor SLA countdown closely.',
    durationMs: Date.now() - started,
  };
}

export async function evaluateDisputeClaim(
  ticket: GrievanceTicket,
  disputeReason: string
): Promise<{
  validDispute: boolean;
  reviewNote: string;
  recommendedSlaHours: number;
  durationMs: number;
}> {
  const started = Date.now();
  const ai = getGeminiClient();

  const response = await ai.models.generateContent({
    model: AGENT_MODEL,
    contents: `Evaluate a citizen dispute on ticket ${ticket.id}.
Original Grievance: ${ticket.title} — ${ticket.description}
Officer Resolution Notes: ${ticket.resolutionNotes || 'Marked resolved'}
Citizen Dispute Statement: ${disputeReason}`,
    config: {
      systemInstruction:
        'You are the Surajya AI Ombudsman Reviewer. Determine whether the citizen dispute warrants reopening for field re-verification and assign a short turnaround SLA.',
      responseMimeType: 'application/json',
      responseSchema: {
        type: Type.OBJECT,
        properties: {
          validDispute: { type: Type.BOOLEAN },
          reviewNote: {
            type: Type.STRING,
            description: '1-2 sentence neutral ombudsman assessment.',
          },
          recommendedSlaHours: {
            type: Type.INTEGER,
            description: 'Recommended re-inspection SLA in hours (6, 12, or 24).',
          },
        },
        required: ['validDispute', 'reviewNote', 'recommendedSlaHours'],
      },
    },
  });

  const parsed = JSON.parse((response.text ?? '{}').trim());
  return {
    validDispute: parsed.validDispute !== false,
    reviewNote:
      parsed.reviewNote ||
      'Dispute accepted for independent taluka re-verification with mandatory citizen sign-off.',
    recommendedSlaHours: Number(parsed.recommendedSlaHours) || 12,
    durationMs: Date.now() - started,
  };
}

export interface CivicChatbotTurnResult {
  userTranscript: string;
  detectedLanguage: IntakeLanguage;
  intent: ChatbotIntent;
  replyText: string;
  complaintDraft: IntakeParseDraft | null;
  needsMoreDetails: boolean;
  trackingTicketId: string;
  trackingStatusFilter: 'ALL' | 'ACTIVE' | 'RESOLVED' | 'DISPUTED';
  trackingKeywords: string;
  durationMs: number;
}

function normalizeLanguageTag(raw: unknown, fallback: IntakeLanguage): IntakeLanguage {
  const s = String(raw ?? '').toLowerCase();
  if (s.includes('मराठी') || s.includes('marathi') || s === 'mr') return 'मराठी';
  if (s.includes('हिंदी') || s.includes('हिन्दी') || s.includes('hindi') || s === 'hi') {
    return 'हिंदी';
  }
  if (s.includes('english') || s === 'en') return 'English';
  return fallback;
}

export async function runCivicChatbotTurn(params: {
  message?: string;
  language: IntakeLanguage;
  history: ChatbotHistoryItem[];
  audioBuffer?: Buffer;
  audioMimeType?: string;
  imageBuffer?: Buffer;
  imageMimeType?: string;
  categories: CategoryMasterRow[];
  tickets: GrievanceTicket[];
  talukas: Record<TalukaName, TalukaMeta>;
}): Promise<CivicChatbotTurnResult> {
  const started = Date.now();
  const ai = getGeminiClient();

  const categoryCatalog = params.categories
    .map(
      (c) =>
        `- ID: "${c.id}" | Name: "${c.category_name}" | Dept: "${c.department}" | SLA: ${c.sla_days}d | Sensitive: ${c.sensitive} | IdentityHiding: ${c.identity_hiding}`
    )
    .join('\n');

  const talukaList = Object.values(params.talukas)
    .map((tk) => `${tk.name} (${tk.code}, Nodal Officer: ${tk.nodalOfficer})`)
    .join('; ');

  const liveTicketsSummary = params.tickets
    .slice(0, 35)
    .map((tk) => {
      const safeLoc =
        tk.identityMasked || tk.sensitiveFlag
          ? `${tk.taluka} (Privacy Zone Masked)`
          : `${tk.taluka} · ${tk.wardOrVillage}`;
      return `- ${tk.id} | Status: ${tk.status} | Priority: ${tk.priority} | Dept: ${tk.department} | Location: ${safeLoc} | Officer: ${tk.assignedOfficer} | Title: ${tk.title}`;
    })
    .join('\n');

  const historyText = params.history
    .slice(-8)
    .map((h) => `${h.role === 'user' ? 'Citizen' : 'Surajya Sathi'}: ${h.text}`)
    .join('\n');

  const hasPhoto = Boolean(params.imageBuffer && params.imageBuffer.length > 0);

  const systemInstruction = `You are Surajya Sathi (सुराज्य साथी), the official multilingual AI Civic Assistant & Computer Vision Inspector for Surajya AI (Nanded District Civic Grievance Redressal Portal, Maharashtra, India).

SUPPORTED LANGUAGES: English, हिंदी (Hindi), and मराठी (Marathi).
- Respond in the language the citizen used in their text/audio (or match preferred language "${params.language}" if only a photo is provided or language is ambiguous).
- If audio is attached, first transcribe the citizen's speech accurately into userTranscript in the spoken language, then answer naturally in that language.
- If a site photo is attached, inspect the image using Computer Vision: identify civic infrastructure issues (potholes, broken road, water pipe leak, overflowing drain, garbage pile, sparking/damaged transformer, broken streetlight, etc.) and hazards.
- Never fabricate ticket IDs, fees, government rules, or officer names outside the grounded Nanded District data below.
- Respect Identity Shield privacy: if a ticket's location says "(Privacy Zone Masked)", NEVER reveal private citizen identity or exact address.

CAPABILITIES & INTENTS:
1. "SUBMIT_COMPLAINT": The citizen wants to report or file a civic grievance OR sent a photo of a civic issue (water, roads/potholes, electricity/transformer/streetlights, sanitation/drainage/health, revenue/land records, agriculture/irrigation, bribery/corruption/harassment).
   - If they described the problem OR attached a photo clearly showing a civic issue, set needsMoreDetails=false and populate extractedDraft with:
     * clean_description: clear English normalized summary combining what is typed/spoken AND what is visually detected in the attached photo (preserving exact ward/village/street names if mentioned)
     * suggested_category_id: MUST match one live ID from the Category Master below
     * taluka: MUST match one of the ${NANDED_TALUKAS.length} Nanded District locations (${NANDED_TALUKAS.join(', ')}). Default strictly to "${DEFAULT_LOCATION_NAME}" if no taluka/location is mentioned or if outside the 16 talukas.
     * locality: extracted ward, colony, village, or landmark (or "Pending locality confirmation" if not yet provided)
     * urgency: "Critical" | "High" | "Medium" | "Low" (elevate to High/Critical if photo shows live wires, deep pit, flooding, or open manhole)
     * sentiment: "Distressed" | "Urgent" | "Frustrated" | "Neutral" | "Informative"
     * confidence: 0.1 to 0.99
   - In replyText, confirm what you understood (including visual findings if a photo was inspected) in their language and tell them they can review/edit the Taluka, Ward/Locality, and Grievance Draft Card below and click "Confirm & File Complaint".
   - If the citizen ONLY sent vague text with NO photo like "I want to file a complaint" / "मला तक्रार नोंदवायची आहे" / "मुझे शिकायत दर्ज करनी है" without stating any issue, set needsMoreDetails=true and ask politely in their language what the issue is and which taluka/ward it occurred in.

2. "TRACK_COMPLAINT": The citizen wants to check status, track a complaint, verify SLA, or download a closure certificate.
   - Populate trackingTicketId if an ID or partial number (e.g. "SRJ-2026-1087" or "1087") is mentioned; otherwise "".
   - Populate trackingStatusFilter ("ALL" | "ACTIVE" | "RESOLVED" | "DISPUTED").
   - Populate trackingKeywords ONLY with specific English filter terms (such as a Nanded taluka name in English like "Nanded", "Kinwat", "Loha", or an issue keyword like "water", "transformer", "bribe", "drain"). Leave trackingKeywords as "" if the user only asks generally for "my complaints" or "all tickets", and NEVER put Hindi/Marathi words or generic words like "complaint", "ticket", "status" in trackingKeywords.
   - Summarize matching live tickets concisely from the Live District Ledger below (do NOT reveal masked identities). Mention that resolved tickets include a downloadable Closure Certificate directly on the tracking card.

3. "GENERAL_CIVIC_QA": Questions about Nanded civic services, SLA timelines, how Identity Shield protects whistleblowers/sensitive reports, duplicate incident clustering (72h cosine >= 0.82), disputing an unsatisfactory closure, downloading closure certificates, permanently deleting a complaint, or taluka nodal officers.
   - Answer helpfully, accurately, and concisely in English, हिंदी, or मराठी using the grounded reference below.

GROUNDED NANDED CATEGORY MASTER (Live Policies & SLAs):
${categoryCatalog || 'Standard categories across Water Supply & Sanitation, Public Works & Roads, Electricity & Streetlights, Health & Hygiene, Revenue & Land Records, Agriculture & Irrigation.'}

NANDED DISTRICT TALUKAS & NODAL OFFICERS:
${talukaList}

KEY PORTAL PROCEDURES:
- Sensitive / Bribery / Harassment complaints automatically trigger Identity Shield (citizen identity & exact coordinates redacted) and mandatory HUMAN_REVIEW with electronic inspector signature required to close.
- Duplicate reports within 72 hours sharing >= 0.82 semantic similarity are grouped into Incident Clusters with zero silent drops.
- Citizens can confirm closures, dispute & reopen unsatisfactory fixes (triggering supervisor alert & 12h SLA), download an official PNG Closure Certificate after resolution, or permanently delete their complaint data.

LIVE DISTRICT TICKETS SNAPSHOT:
${liveTicketsSummary || 'No active tickets currently in ledger.'}`;

  const parts: Array<
    { text: string } | { inlineData: { mimeType: string; data: string } }
  > = [];

  if (params.audioBuffer && params.audioBuffer.length > 0) {
    parts.push({
      inlineData: {
        mimeType: params.audioMimeType || 'audio/webm',
        data: params.audioBuffer.toString('base64'),
      },
    });
  }

  if (hasPhoto && params.imageBuffer) {
    parts.push({
      inlineData: {
        mimeType: params.imageMimeType || 'image/jpeg',
        data: params.imageBuffer.toString('base64'),
      },
    });
  }

  const attachmentNotes: string[] = [];
  if (params.audioBuffer && params.audioBuffer.length > 0) {
    attachmentNotes.push('Voice audio attached — transcribe accurately and respond in the spoken language.');
  }
  if (hasPhoto) {
    attachmentNotes.push('Before-Issue photo attached — inspect visually with Computer Vision to detect the civic issue and hazard.');
  }

  const promptText = [
    `Preferred UI Language: ${params.language}`,
    historyText ? `Recent Conversation:\n${historyText}` : '',
    params.message?.trim()
      ? `Current Citizen Message: ${params.message.trim()}${attachmentNotes.length ? ` [${attachmentNotes.join(' ')}]` : ''}`
      : `Current Citizen Message: [${attachmentNotes.join(' ')}]`,
  ]
    .filter(Boolean)
    .join('\n\n');

  parts.push({ text: promptText });

  const response = await ai.models.generateContent({
    model: AGENT_MODEL,
    contents: { parts },
    config: {
      systemInstruction,
      responseMimeType: 'application/json',
      responseSchema: {
        type: Type.OBJECT,
        properties: {
          userTranscript: { type: Type.STRING },
          detectedLanguage: { type: Type.STRING },
          intent: { type: Type.STRING },
          replyText: { type: Type.STRING },
          needsMoreDetails: { type: Type.BOOLEAN },
          missingInfoPrompt: { type: Type.STRING },
          trackingTicketId: { type: Type.STRING },
          trackingStatusFilter: { type: Type.STRING },
          trackingKeywords: { type: Type.STRING },
          extractedDraft: {
            type: Type.OBJECT,
            properties: {
              clean_description: { type: Type.STRING },
              suggested_category_id: { type: Type.STRING },
              taluka: { type: Type.STRING },
              locality: { type: Type.STRING },
              urgency: { type: Type.STRING },
              sentiment: { type: Type.STRING },
              confidence: { type: Type.NUMBER },
            },
          },
        },
        required: [
          'userTranscript',
          'detectedLanguage',
          'intent',
          'replyText',
          'needsMoreDetails',
        ],
      },
    },
  });

  const parsed = JSON.parse((response.text ?? '{}').trim()) as Record<string, unknown>;
  const detectedLanguage = normalizeLanguageTag(parsed.detectedLanguage, params.language);
  const rawIntent = String(parsed.intent ?? 'GENERAL_CIVIC_QA').toUpperCase();
  const intent: ChatbotIntent =
    rawIntent === 'SUBMIT_COMPLAINT' || rawIntent === 'TRACK_COMPLAINT'
      ? (rawIntent as ChatbotIntent)
      : 'GENERAL_CIVIC_QA';

  const needsMoreDetails = Boolean(parsed.needsMoreDetails);
  const userTranscript = String(parsed.userTranscript || params.message || '').trim();

  let complaintDraft: IntakeParseDraft | null = null;
  const rawDraft = parsed.extractedDraft as Record<string, unknown> | undefined;
  if (intent === 'SUBMIT_COMPLAINT' && !needsMoreDetails && rawDraft && params.categories.length > 0) {
    const matchedCategory =
      params.categories.find((c) => c.id === String(rawDraft.suggested_category_id ?? '')) ??
      params.categories[0];
    const talukaCandidate = String(rawDraft.taluka ?? DEFAULT_LOCATION_NAME) as TalukaName;
    const safeTaluka: TalukaName = NANDED_TALUKAS.includes(talukaCandidate)
      ? talukaCandidate
      : DEFAULT_LOCATION_NAME;
    const urgencyCandidate = String(rawDraft.urgency ?? 'Medium') as TicketPriority;
    const safeUrgency: TicketPriority = ['Critical', 'High', 'Medium', 'Low'].includes(
      urgencyCandidate
    )
      ? urgencyCandidate
      : 'Medium';
    const confidence = Math.min(0.99, Math.max(0.1, Number(rawDraft.confidence) || 0.88));

    complaintDraft = {
      transcript: userTranscript,
      detected_language: detectedLanguage,
      clean_description:
        String(rawDraft.clean_description || '').trim() ||
        userTranscript ||
        'Civic grievance report',
      suggested_category_id: matchedCategory.id,
      suggested_category_name: matchedCategory.category_name,
      department: matchedCategory.department,
      sla_days: matchedCategory.sla_days,
      sensitive: matchedCategory.sensitive,
      identity_hiding: matchedCategory.identity_hiding,
      auto_resolution_allowed: matchedCategory.auto_resolution_allowed,
      taluka: safeTaluka,
      locality: String(rawDraft.locality || '').trim() || 'Pending locality confirmation',
      urgency: safeUrgency,
      sentiment: String(rawDraft.sentiment || 'Neutral'),
      confidence,
      missing_info_prompt: String(parsed.missingInfoPrompt || ''),
    };
  }

  const rawStatusFilter = String(parsed.trackingStatusFilter ?? 'ALL').toUpperCase();
  const trackingStatusFilter: 'ALL' | 'ACTIVE' | 'RESOLVED' | 'DISPUTED' =
    rawStatusFilter === 'ACTIVE' ||
    rawStatusFilter === 'RESOLVED' ||
    rawStatusFilter === 'DISPUTED'
      ? rawStatusFilter
      : 'ALL';

  return {
    userTranscript,
    detectedLanguage,
    intent,
    replyText: String(parsed.replyText || '').trim(),
    complaintDraft,
    needsMoreDetails,
    trackingTicketId: String(parsed.trackingTicketId || '').trim(),
    trackingStatusFilter,
    trackingKeywords: String(parsed.trackingKeywords || '').trim(),
    durationMs: Date.now() - started,
  };
}

