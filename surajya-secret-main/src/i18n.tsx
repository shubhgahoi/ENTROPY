import React, { createContext, useContext, useEffect, useState } from 'react';
import type { IntakeLanguage, TicketPriority, TicketStatus } from './types.ts';

export type AppLanguage = IntakeLanguage; // 'English' | 'हिंदी' | 'मराठी'

export const APP_LANGUAGES: {
  id: AppLanguage;
  label: string;
  nativeLabel: string;
  htmlLang: string;
}[] = [
  { id: 'English', label: 'English', nativeLabel: 'English', htmlLang: 'en' },
  { id: 'हिंदी', label: 'Hindi', nativeLabel: 'हिंदी', htmlLang: 'hi' },
  { id: 'मराठी', label: 'Marathi', nativeLabel: 'मराठी', htmlLang: 'mr' },
];

export interface TranslationBundle {
  nav: {
    brandName: string;
    citizenPortal: string;
    citizenShort: string;
    officerCommand: string;
    commandShort: string;
    gisAudit: string;
    gisShort: string;
    policyLab: string;
    policyShort: string;
    chatbotTab: string;
    chatbotShort: string;
    askBotFloating: string;
    installApp: string;
    installIos: string;
    switchToLight: string;
    switchToDark: string;
    traceButton: string;
    traceShort: string;
    languageLabel: string;
    iosInstallTitle: string;
    iosStep1Prefix: string;
    iosStep1Bold: string;
    iosStep1Suffix: string;
    iosStep2Prefix: string;
    iosStep2Bold: string;
    iosGotIt: string;
  };
  app: {
    offlineBanner: string;
    missingConfigBanner: string;
    loadingLedger: string;
    retryConnection: string;
    loadErrorFallback: string;
    footerCreditPrefix: string;
  };
  citizen: {
    kicker: string;
    headline: string;
    subtitle: string;
    totalFiled: string;
    active: string;
    resolved: string;
    disputed: string;
    intakeTitle: string;
    intakeSubtitle: string;
    textareaPlaceholder: string;
    beforePhotoAttached: string;
    removePhotoLabel: string;
    recordVoice: string;
    stopRecording: string;
    audioClip: string;
    changePhoto: string;
    beforeIssuePhoto: string;
    analyzeExtract: string;
    confirmationTitle: string;
    confSuffix: string;
    traceLink: string;
    clarificationRequested: string;
    transcriptLabel: string;
    normalizedDesc: string;
    matchedCategory: string;
    slaShort: string;
    talukaLabel: string;
    localityLabel: string;
    urgencyLabel: string;
    yourNameLabel: string;
    maskedByPolicyHint: string;
    namePlaceholder: string;
    mobileLabel: string;
    maskedShortHint: string;
    sentimentLabel: string;
    humanReviewHint: string;
    confirmSubmitBtn: string;
    filedPrefix: string;
    langfuseTrace: string;
    policyRule: string;
    clusterLabel: string;
    reportsWord: string;
    simWord: string;
    slaRisk: string;
    windowWord: string;
    dispatchesLabel: string;
    simulatedAlertsLogged: string;
    topRagPrecedents: string;
    trackerTitle: string;
    trackerSubtitle: string;
    searchPlaceholder: string;
    filterAll: string;
    filterActive: string;
    filterResolved: string;
    filterDisputed: string;
    noTicketsMatch: string;
    highRisk: string;
    confirmResolution: string;
    disputeReopen: string;
    citizenConfirmedClosure: string;
    departmentLabel: string;
    assignedOfficerLabel: string;
    routingModeLabel: string;
    filedLabel: string;
    beforeIssue: string;
    afterFix: string;
    aiRecHeading: string;
    viewLangfuseTrace: string;
    officerResolution: string;
    disputeReasonLabel: string;
    escalateContest: string;
    disputePlaceholder: string;
    reopenAlertBtn: string;
    cancel: string;
    viewCertificateBtn: string;
    certModalTitle: string;
    certModalSubtitle: string;
    certDownloadPngBtn: string;
    certDownloading: string;
    certCloseBtn: string;
    certStatusLabel: string;
    certCitizenLabel: string;
    certPriorityLabel: string;
    certClosedDateLabel: string;
    certPolicyLabel: string;
    certIssueSummary: string;
    certResolutionNotes: string;
    certEvidenceTitle: string;
    certSignatureTitle: string;
    certHumanSignedSubtitle: string;
    certAutoClosedSubtitle: string;
    certLedgerToken: string;
    certSignedByLabel: string;
    certSignedAtLabel: string;
    certPrivacyProtected: string;
    deleteComplaintBtn: string;
    deleteConfirmPrompt: string;
    deleteConfirmBtn: string;
    deletingWord: string;
    deleteSuccessNotice: string;
    clickPhotoBtn: string;
    uploadPhotoBtn: string;
    visionScanning: string;
    visionScanBtn: string;
    visionDetectedTitle: string;
    visionHazardPrefix: string;
    visionSummaryLabel: string;
  };
  officer: {
    kicker: string;
    title: string;
    subtitle: string;
    slaDisputes: string;
    humanReview: string;
    activeClusters: string;
    chartDeptTitle: string;
    chartPriorityTitle: string;
    casesWord: string;
    totalWord: string;
    shortDepartments: Record<string, string>;
    slaAlertHeading: string;
    urgentSuffix: string;
    allWithinSla: string;
    highRiskPrefix: string;
    inspect: string;
    clustersHeading: string;
    zeroSilentDrops: string;
    noClusters: string;
    reportsSuffix: string;
    dispatchUnifiedCrew: string;
    clusterResolved: string;
    squadDispatched: string;
    linkedLabel: string;
    queueTitle: string;
    queueSubtitle: string;
    searchQueuePlaceholder: string;
    allStatuses: string;
    allTalukas: string;
    allDepartments: string;
    colTicket: string;
    colGrievanceLocality: string;
    colTaluka: string;
    colRouting: string;
    colPriority: string;
    colStatus: string;
    colSlaWindow: string;
    colAction: string;
    privacyZone: string;
    noMatchingGrievances: string;
    closeDrawerAria: string;
    citizenLabel: string;
    maskedByPolicyTag: string;
    localityGisLabel: string;
    privacyZoneMasked: string;
    filedLabel: string;
    slaStatusLabel: string;
    policyGatekeeperLabel: string;
    confidenceLabel: string;
    openLangfuseTrace: string;
    supervisorAlert: string;
    citizenNarrative: string;
    citizenDisputeClaim: string;
    clusterPrefix: string;
    linkedTicketsLabel: string;
    membersLabel: string;
    visionTitle: string;
    beforePhotoLabel: string;
    noBeforePhoto: string;
    afterPhotoLabel: string;
    uploadAfterPhotoHint: string;
    selectedPrefix: string;
    uploadAfterFixPhoto: string;
    clickAfterPhoto: string;
    runVisionCheckBtn: string;
    runningVisionCheck: string;
    visionPreviewReady: string;
    bulkResolvePrefix: string;
    bulkResolveSuffix: string;
    aiRecHeading: string;
    compareResolveBtn: string;
    resolveOfficerBtn: string;
    ragPrecedentsPrefix: string;
    matchWord: string;
    simulatedDispatchesPrefix: string;
    geminiAdvisorTitle: string;
    refreshBrief: string;
    generateBrief: string;
    recommendedPlan: string;
    verificationChecklist: string;
    slaGuidance: string;
    updateAssignmentTitle: string;
    statusLabel: string;
    assignedOfficerLabel: string;
    inspectionNotesLabel: string;
    inspectionNotesPlaceholder: string;
    signatureTitle: string;
    signatureOptionalTag: string;
    signatureRequiredBadge: string;
    signatureCapturedBadge: string;
    signatureAutoSignBtn: string;
    signatureClearBtn: string;
    signatureDrawPrompt: string;
    signatureAutoSignHint: string;
    signatureBaselineLabel: string;
    signatureSealLabel: string;
    signatureLedgerNote: string;
    signatureLedgerVerifiedPrefix: string;
    signatureMandatoryError: string;
    signatureMandatoryNotice: string;
    closeBtn: string;
    saveStatusBtn: string;
  };
  gis: {
    kicker: string;
    title: string;
    supabaseErrorPrefix: string;
    supabaseConnected: string;
    supabaseMissing: string;
    uploadSeedCsv: string;
    seedingProgressPrefix: string;
    rowsWord: string;
    seedDefaultCsv: string;
    batchingPrefix: string;
    resetMap: string;
    permissionHint: string;
    copiedSql: string;
    copySqlFix: string;
    mapTitle: string;
    legendSlaRisk: string;
    legendHighLoad: string;
    legendIdentityMasked: string;
    legendNominal: string;
    activeWord: string;
    slaRiskWord: string;
    resolvedWord: string;
    privacyMaskedPopup: string;
    talukaSuffix: string;
    nodalOfficer: string;
    censusPopulation: string;
    activeBox: string;
    riskSlaBox: string;
    resolvedBox: string;
    talukaIncidents: string;
    noTalukaGrievances: string;
    auditTitle: string;
    auditSubtitle: string;
    filterAuditPlaceholder: string;
    allActors: string;
    colTime: string;
    colActorModel: string;
    colActionRule: string;
    colTarget: string;
    colReasoning: string;
    colTraceConf: string;
    traceConfidenceLabel: string;
    traceLatencyLabel: string;
    districtTarget: string;
    noAuditRecords: string;
  };
  trace: {
    sseConnected: string;
    sseReconnecting: string;
    title: string;
    closeAria: string;
    filterAll: string;
    filterWebhooks: string;
    filterAi: string;
    filterWatchdog: string;
    runSlaSweep: string;
    emptyState: string;
    stages: {
      INTAKE_TRIAGE: string;
      POLICY_GATEKEEPER: string;
      VECTOR_RAG: string;
      CLUSTER_DETECT: string;
      SLA_WATCHDOG: string;
      WEBHOOK_DISPATCH: string;
      DISPUTE_REVIEW: string;
      VISION_VERIFY: string;
    };
  };
    common: {
    justNow: string;
    slaMet: string;
    overduePrefix: string;
    leftSuffix: string;
    statuses: Record<TicketStatus, string>;
    priorities: Record<TicketPriority, string>;
    talukas: Record<string, string>;
    departments: Record<string, string>;
  };
  chatbot: {
    headerTitle: string;
    headerBadge: string;
    headerSubtitle: string;
    resetBtnAria: string;
    guardrailLabel: string;
    guardrailText: string;
    greeting: string;
    sourceLedger: string;
    sourceGemini: string;
    inputPlaceholder: string;
    voiceBtn: string;
    stopVoiceBtn: string;
    uploadAudioAria: string;
    attachPhotoAria: string;
    photoAttachedTag: string;
    sendBtnAria: string;
    recordingBanner: string;
    thinkingLabel: string;
    micUnavailable: string;
    starterSubmitPrompt: string;
    starterTrackPrompt: string;
    starterInfoPrompt: string;
    draftCardTitle: string;
    draftCategory: string;
    draftDepartment: string;
    draftSla: string;
    draftDaysSuffix: string;
    draftTaluka: string;
    draftLocality: string;
    draftUrgency: string;
    draftDescription: string;
    draftNameLabel: string;
    draftPhoneLabel: string;
    draftIdentityMaskedNotice: string;
    draftConfirmSubmitBtn: string;
    draftSubmitting: string;
    draftFiledSuccess: string;
    draftFiledPolicy: string;
    draftViewInPortal: string;
    trackedResultsTitle: string;
    trackedNoMatch: string;
    trackedOfficerLabel: string;
    trackedSlaLabel: string;
    trackedCertBtn: string;
    trackedConfirmBtn: string;
    trackedOpenPortalBtn: string;
    clickPhotoAria: string;
    clickPhotoBtn: string;
    uploadPhotoBtn: string;
  };
  camera: {
    titleBefore: string;
    titleAfter: string;
    subtitle: string;
    switchCameraBtn: string;
    captureBtn: string;
    retakeBtn: string;
    usePhotoBtn: string;
    closeBtn: string;
    startingCamera: string;
    fallbackNotice: string;
    openDeviceCamera: string;
    chooseGallery: string;
    readyPreview: string;
  };
  locationPicker: {
    barLabel: string;
    detectGpsBtn: string;
    detectingGps: string;
    pinpointBtn: string;
    standingGpsTag: string;
    manualPinTag: string;
    defaultFallbackTag: string;
    outside16Hint: string;
    outside16CoordsKept: string;
    gpsFallbackNotice: string;
    modalTitle: string;
    modalSubtitle: string;
    useStandingGpsBtn: string;
    resetDefaultBtn: string;
    jumpLocationAria: string;
    confirmPinBtn: string;
    coordinatesLabel: string;
  };
  policy: {
    kicker: string;
    title: string;
    subtitle: string;
    refreshBtn: string;
    activeVersion: string;
    departments: string;
    categories: string;
    localRules: string;
    fields: string;
    historicalRag: string;
    untouched: string;
    syncNoticeFallback: string;
    uploaderTitle: string;
    uploaderSubtitle: string;
    selectFourBtn: string;
    snapshotVersionLabel: string;
    versionPlaceholder: string;
    hintDept: string;
    hintCat: string;
    hintRules: string;
    hintFields: string;
    replayVerifiedTitle: string;
    activatedTitle: string;
    rejectedTitlePrefix: string;
    rejectedTitleSuffix: string;
    failingFile: string;
    rowNum: string;
    reason: string;
    safeguardFoot: string;
    validatingBtn: string;
    activateBtn: string;
    inspectorKicker: string;
    inspectorTitle: string;
    inspectorSubtitle: string;
    selectCaseAria: string;
    nandedLiveOption: string;
    statusWord: string;
    submittedWord: string;
    colDimension: string;
    colPrevious: string;
    colBeforePrefix: string;
    colCurrentPrefix: string;
    rowDept: string;
    rowDueDate: string;
    rowHumanReview: string;
    rowIdentityMasking: string;
    rowMissingInvalid: string;
    rowEvidenceMode: string;
    rowEscalationHours: string;
    baselineInitial: string;
    reviewRequired: string;
    autoDispatch: string;
    humanReview: string;
    masked: string;
    identityMasked: string;
    standard: string;
    complete: string;
    completeValid: string;
    missingWord: string;
    invalidWord: string;
    enforcedWord: string;
    legacyWord: string;
    loadingEval: string;
    reEvaluateBtn: string;
    answersPlaceholder: string;
    reevalKicker: string;
    reevalDemoDate: string;
    reevalTitle: string;
    reevalOpen: string;
    reevalChanged: string;
    reevalOverdue: string;
    reevalIntervention: string;
    reevalEmpty: string;
    colCaseSubmitted: string;
    colDepartment: string;
    colSlaDue: string;
    colEscTier: string;
    logTitle: string;
    tabVersionLog: string;
    colVersion: string;
    colTimestamp: string;
    colOutcome: string;
    colCounts: string;
    colIdempotency: string;
    colHashReject: string;
    logEmpty: string;
    currentTag: string;
    zeroDupReplay: string;
    zeroDup: string;
    localRulesEmpty: string;
    fieldsEmpty: string;
    dutyOfficerCol: string;
    protectedWord: string;
    standardWord: string;
  };
}

const EN_BUNDLE: TranslationBundle = {
  nav: {
    brandName: 'Surajya AI',
    citizenPortal: 'Citizen Portal',
    citizenShort: 'Citizen',
    officerCommand: 'Officer Command',
    commandShort: 'Command',
    gisAudit: 'Nanded GIS & Audit',
    gisShort: 'GIS & Audit',
    policyLab: 'Policy Update Lab',
    policyShort: 'Policy Lab',
    chatbotTab: 'Surajya Sathi',
    chatbotShort: 'CivicBot',
    askBotFloating: 'Ask Surajya Sathi',
    installApp: 'Install App',
    installIos: 'Install iOS',
    switchToLight: 'Switch to Light Mode',
    switchToDark: 'Switch to Dark Mode',
    traceButton: 'AI Trace & Webhooks',
    traceShort: 'Trace',
    languageLabel: 'Select app language',
    iosInstallTitle: 'Install Surajya AI',
    iosStep1Prefix: '1. Tap the ',
    iosStep1Bold: 'Share',
    iosStep1Suffix: ' icon in your Safari toolbar.',
    iosStep2Prefix: '2. Scroll down and select ',
    iosStep2Bold: 'Add to Home Screen',
    iosGotIt: 'Got it',
  },
  app: {
    offlineBanner: 'Offline Mode — Displaying cached Nanded district data.',
    missingConfigBanner:
      'Configure SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, GEMINI_API_KEY, and LANGFUSE_* in Settings > Secrets to enable live database persistence and tracing.',
    loadingLedger: 'Loading Nanded civic grievance ledger…',
    retryConnection: 'Retry Connection',
    loadErrorFallback: 'Unable to connect to Surajya AI backend.',
    footerCreditPrefix: 'Made and handled by',
  },
  citizen: {
    kicker: 'Nanded District Civic Redressal · Marathi / Hindi / English Voice & Text',
    headline: 'Report a public grievance or contest a closure',
    subtitle:
      'Speak or type in English, हिंदी, or मराठी and optionally attach a Before Issue Photo. Gemini extracts policy metadata for your confirmation before running our autonomous triage pipeline.',
    totalFiled: 'Total Filed',
    active: 'Active',
    resolved: 'Resolved',
    disputed: 'Disputed',
    intakeTitle: 'File a Complaint',
    intakeSubtitle: 'Select language, record microphone audio, or upload site evidence',
    textareaPlaceholder: 'Describe your grievance in {lang} (include taluka and ward/village)…',
    beforePhotoAttached: 'Before Issue Photo Attached',
    removePhotoLabel: 'Remove Before Issue Photo',
    recordVoice: 'Record Voice',
    stopRecording: 'Stop',
    audioClip: 'Audio Clip',
    changePhoto: 'Change Photo',
    beforeIssuePhoto: 'Before Issue Photo',
    analyzeExtract: 'Analyze & Extract Draft',
    confirmationTitle: 'Confirmation Card — Review & Edit Before Filing',
    confSuffix: 'conf',
    traceLink: 'Trace',
    clarificationRequested: 'Clarification requested:',
    transcriptLabel: 'Transcript:',
    normalizedDesc: 'Normalized Description',
    matchedCategory: 'Matched Category (Live Master)',
    slaShort: 'SLA',
    talukaLabel: 'Taluka',
    localityLabel: 'Locality / Ward / Village',
    urgencyLabel: 'Urgency',
    yourNameLabel: 'Your Name',
    maskedByPolicyHint: '(Will be Masked by Policy)',
    namePlaceholder: 'e.g., Suresh Deshmukh',
    mobileLabel: 'Mobile / Contact',
    maskedShortHint: '(Will be Masked)',
    sentimentLabel: 'Sentiment:',
    humanReviewHint: '· Policy Gatekeeper will route to HUMAN_REVIEW',
    confirmSubmitBtn: 'Confirm & Submit Pipeline',
    filedPrefix: 'Filed',
    langfuseTrace: 'Langfuse Trace',
    policyRule: 'Policy Rule:',
    clusterLabel: 'Cluster:',
    reportsWord: 'reports:',
    simWord: 'sim',
    slaRisk: 'SLA Risk:',
    windowWord: 'window',
    dispatchesLabel: 'Dispatches:',
    simulatedAlertsLogged: 'simulated alerts logged',
    topRagPrecedents: 'Top Vector RAG Precedents:',
    trackerTitle: 'My Tickets & Dispute Tracker',
    trackerSubtitle:
      'Confirm closures or reopen unsatisfactory resolutions with mandatory supervisor review',
    searchPlaceholder: 'Search ID, taluka, or ward…',
    filterAll: 'All',
    filterActive: 'Active',
    filterResolved: 'Resolved',
    filterDisputed: 'Disputed',
    noTicketsMatch: 'No tickets match this filter.',
    highRisk: 'HIGH RISK',
    confirmResolution: 'Confirm Resolution',
    disputeReopen: 'Dispute & Reopen',
    citizenConfirmedClosure: 'Citizen confirmed closure',
    departmentLabel: 'Department',
    assignedOfficerLabel: 'Assigned Officer',
    routingModeLabel: 'Routing Mode',
    filedLabel: 'Filed',
    beforeIssue: 'Before Issue',
    afterFix: 'After Fix',
    aiRecHeading: 'AI Recommendation — Not Verified Fact',
    viewLangfuseTrace: 'View Langfuse Pipeline Trace',
    officerResolution: 'Officer Resolution:',
    disputeReasonLabel: 'Dispute Reason:',
    escalateContest: 'Escalate / Contest Handling',
    disputePlaceholder:
      'Explain why the issue remains unresolved or requires supervisor re-inspection…',
    reopenAlertBtn: 'Reopen & Alert Supervisor',
    cancel: 'Cancel',
    viewCertificateBtn: 'Closure Certificate',
    certModalTitle: 'Official Civic Grievance Closure Certificate',
    certModalSubtitle: 'Surajya AI · District Collectorate Nanded Redressal Ledger',
    certDownloadPngBtn: 'Download Certificate (PNG)',
    certDownloading: 'Rendering Certificate…',
    certCloseBtn: 'Close',
    certStatusLabel: 'Complaint Status',
    certCitizenLabel: 'Citizen Reporter',
    certPriorityLabel: 'Priority',
    certClosedDateLabel: 'Closed On',
    certPolicyLabel: 'Policy Rule',
    certIssueSummary: 'Grievance Details',
    certResolutionNotes: 'Field Inspection & Resolution Summary',
    certEvidenceTitle: 'Photographic Evidence (Before & After)',
    certSignatureTitle: 'Inspector Digital Signature & Audit Seal',
    certHumanSignedSubtitle: 'Verified Human Inspector Sign-Off',
    certAutoClosedSubtitle:
      'Closed via Autonomous AI Pipeline (No manual inspector intervention required)',
    certLedgerToken: 'SHA-256 Ledger Token',
    certSignedByLabel: 'Signed By',
    certSignedAtLabel: 'Signed At',
    certPrivacyProtected: 'Identity & Exact Location Protected (Policy Shield)',
    deleteComplaintBtn: 'Delete Complaint',
    deleteConfirmPrompt:
      'Permanently erase this complaint, all photos, and records from all ends?',
    deleteConfirmBtn: 'Confirm Erase',
    deletingWord: 'Erasing…',
    deleteSuccessNotice: 'Complaint and all associated data permanently erased.',
    clickPhotoBtn: 'Click Photo',
    uploadPhotoBtn: 'Upload Photo',
    visionScanning: 'Running Gemini Computer Vision…',
    visionScanBtn: 'Scan Photo',
    visionDetectedTitle: 'Computer Vision Inspection',
    visionHazardPrefix: 'Safety / Hazard:',
    visionSummaryLabel: 'Vision Note:',
  },
  officer: {
    kicker: 'Collectorate Triage, Policy Gatekeeper & Vision Audit',
    title: 'Officer Command Center',
    subtitle:
      'Inspect RAG precedents, policy flags, and 72-hour duplicate clusters; compare Before vs After Fix Photos with Gemini Vision; and resolve cases or clusters under HUMAN_OFFICER audit accountability.',
    slaDisputes: 'SLA / Disputes',
    humanReview: 'Human Review',
    activeClusters: 'Active Clusters',
    chartDeptTitle: 'Work Orders by Department',
    chartPriorityTitle: 'Priority Distribution Matrix',
    casesWord: 'cases',
    totalWord: 'total',
    shortDepartments: {
      'Water Supply & Sanitation': 'Water Supply',
      'Public Works & Roads': 'Roads',
      'Electricity & Streetlights': 'Electrical',
      'Health & Hygiene': 'Health',
      'Revenue & Land Records': 'Revenue',
      'Agriculture & Irrigation': 'Agriculture',
    },
    slaAlertHeading: 'SLA Breach, Risk & Reopened Disputes',
    urgentSuffix: 'urgent',
    allWithinSla: 'All active grievances are within SLA thresholds.',
    highRiskPrefix: 'HIGH RISK',
    inspect: 'Inspect',
    clustersHeading: 'Duplicate Incident Clusters (72h · Cosine ≥ 0.82)',
    zeroSilentDrops: 'Zero silent drops',
    noClusters: 'No multi-report duplicate clusters detected in the current 72-hour window.',
    reportsSuffix: 'reports',
    dispatchUnifiedCrew: 'Dispatch Unified Crew',
    clusterResolved: 'Cluster Resolved',
    squadDispatched: 'Squad Dispatched',
    linkedLabel: 'Linked:',
    queueTitle: 'District Grievance Triage Queue',
    queueSubtitle:
      'Select any case to inspect Policy Gatekeeper flags, RAG precedents, duplicate clusters, and Gemini Vision verification',
    searchQueuePlaceholder: 'Search queue…',
    allStatuses: 'All Statuses',
    allTalukas: 'All 17 Locations',
    allDepartments: 'All Departments',
    colTicket: 'Ticket',
    colGrievanceLocality: 'Grievance & Locality',
    colTaluka: 'Taluka',
    colRouting: 'Routing',
    colPriority: 'Priority',
    colStatus: 'Status',
    colSlaWindow: 'SLA Window',
    colAction: 'Action',
    privacyZone: 'Privacy Zone',
    noMatchingGrievances: 'No grievances match the selected filters.',
    closeDrawerAria: 'Close case inspection drawer',
    citizenLabel: 'Citizen',
    maskedByPolicyTag: '(Masked by Policy)',
    localityGisLabel: 'Locality & GIS',
    privacyZoneMasked: 'Privacy Zone Masked',
    filedLabel: 'Filed',
    slaStatusLabel: 'SLA Status',
    policyGatekeeperLabel: 'Policy Gatekeeper:',
    confidenceLabel: 'Confidence:',
    openLangfuseTrace: 'Open Langfuse Pipeline Trace',
    supervisorAlert: 'Supervisor Alert:',
    citizenNarrative: 'Citizen Narrative',
    citizenDisputeClaim: 'Citizen Dispute Claim:',
    clusterPrefix: 'Cluster',
    linkedTicketsLabel: 'linked tickets',
    membersLabel: 'Members:',
    visionTitle: 'Before vs After Vision Verification & Closure',
    beforePhotoLabel: 'Before Issue Photo (Citizen)',
    noBeforePhoto: 'No Before photo uploaded by citizen',
    afterPhotoLabel: 'After Fix Photo (Field Officer)',
    uploadAfterPhotoHint: 'Upload After Fix Photo below to run AI visual comparison',
    selectedPrefix: 'Selected:',
    uploadAfterFixPhoto: 'Upload After Fix Photo',
    clickAfterPhoto: 'Click After Photo',
    runVisionCheckBtn: 'Run AI Vision Comparison',
    runningVisionCheck: 'Comparing Before vs After…',
    visionPreviewReady: 'AI Vision Verification Preview Ready',
    bulkResolvePrefix: 'Bulk-resolve all',
    bulkResolveSuffix: 'tickets in cluster',
    aiRecHeading: 'AI Recommendation — Not Verified Fact',
    compareResolveBtn: 'Compare Before/After & Resolve (HUMAN_OFFICER)',
    resolveOfficerBtn: 'Resolve Case under HUMAN_OFFICER',
    ragPrecedentsPrefix: 'Vector RAG Precedents',
    matchWord: 'match',
    simulatedDispatchesPrefix: 'Simulated Dispatches',
    geminiAdvisorTitle: 'Gemini Officer Advisor',
    refreshBrief: 'Refresh Brief',
    generateBrief: 'Generate Action Brief',
    recommendedPlan: 'Recommended Plan:',
    verificationChecklist: 'Closure Verification Checklist:',
    slaGuidance: 'SLA Guidance:',
    updateAssignmentTitle: 'Update Case Assignment & Notes',
    statusLabel: 'Status',
    assignedOfficerLabel: 'Assigned Officer',
    inspectionNotesLabel: 'Field Inspection / Resolution Notes',
    inspectionNotesPlaceholder: 'Enter verified inspection remarks or field crew order…',
    signatureTitle: 'Inspector Digital Signature Capture',
    signatureOptionalTag: '(Optional)',
    signatureRequiredBadge: 'Signature Required to Close',
    signatureCapturedBadge: 'Signature Captured',
    signatureAutoSignBtn: 'Auto-Sign',
    signatureClearBtn: 'Clear',
    signatureDrawPrompt: 'Draw your signature with finger, mouse, or stylus',
    signatureAutoSignHint: '(or click "Auto-Sign" for instant official script)',
    signatureBaselineLabel: 'Sign here (finger / mouse / stylus)',
    signatureSealLabel: 'SURAJYA AUDIT SEAL',
    signatureLedgerNote:
      'A 256-bit cryptographic tamper-proof ledger token will be issued with this sign-off.',
    signatureLedgerVerifiedPrefix: 'Verified SHA-256 Ledger Token:',
    signatureMandatoryError:
      'Human inspector signature is mandatory to close a ticket under Human Review. Please sign with pen, mouse, or touch.',
    signatureMandatoryNotice:
      'Human Review Gate: Digital signature below is required before closing this case.',
    closeBtn: 'Close',
    saveStatusBtn: 'Save Status Update',
  },
  gis: {
    kicker: 'Spatial Governance (19.1383° N, 77.3210° E), Privacy Shield & Agent Audit',
    title: 'Nanded District GIS & Audit Analytics',
    supabaseErrorPrefix: 'Supabase Error:',
    supabaseConnected: 'Supabase Connected',
    supabaseMissing: 'Supabase: Missing Env Vars',
    uploadSeedCsv: 'Upload & Seed History CSV',
    seedingProgressPrefix: 'Seeding',
    rowsWord: 'rows',
    seedDefaultCsv: 'Seed ./data CSV',
    batchingPrefix: 'Batching',
    resetMap: 'Reset Map',
    permissionHint:
      "Supabase's service_role requires table grants on custom-created tables. Run this in your Supabase SQL Editor, then refresh:",
    copiedSql: 'Copied SQL',
    copySqlFix: 'Copy SQL Fix',
    mapTitle: '16-Taluka Grievance Choropleth & Privacy-Masked Incident Pins',
    legendSlaRisk: 'SLA / High Risk',
    legendHighLoad: 'High Load',
    legendIdentityMasked: 'Identity Masked / Review',
    legendNominal: 'Nominal / Resolved',
    activeWord: 'active',
    slaRiskWord: 'SLA/risk',
    resolvedWord: 'resolved',
    privacyMaskedPopup: 'Identity & Exact Location Masked',
    talukaSuffix: 'Taluka',
    nodalOfficer: 'Nodal Officer',
    censusPopulation: 'Census Population',
    activeBox: 'Active',
    riskSlaBox: 'Risk/SLA',
    resolvedBox: 'Resolved',
    talukaIncidents: 'Taluka Incidents',
    noTalukaGrievances: 'No grievances logged in',
    auditTitle: 'Live System & Governance Audit Ledger',
    auditSubtitle:
      'Immutable ledger of AI_SYSTEM decisions, HUMAN_OFFICER vision verifications, and CITIZEN dispute/confirmation events',
    filterAuditPlaceholder: 'Filter audit log…',
    allActors: 'All Actors',
    colTime: 'Time',
    colActorModel: 'Actor & Model',
    colActionRule: 'Action & Rule',
    colTarget: 'Target',
    colReasoning: 'Reasoning',
    colTraceConf: 'Trace / Conf',
    traceConfidenceLabel: 'Trace Confidence:',
    traceLatencyLabel: 'Latency:',
    districtTarget: 'District',
    noAuditRecords: 'No audit records match your filter.',
  },
  trace: {
    sseConnected: 'SSE Live Stream Connected',
    sseReconnecting: 'Stream Reconnecting',
    title: 'Live AI Trace & Webhook Feed',
    closeAria: 'Close trace drawer',
    filterAll: 'All',
    filterWebhooks: 'Webhooks',
    filterAi: 'Pipeline',
    filterWatchdog: 'Watchdog',
    runSlaSweep: 'Run SLA Sweep',
    emptyState: 'No trace events recorded for this filter yet.',
    stages: {
      INTAKE_TRIAGE: 'Intake Parse',
      POLICY_GATEKEEPER: 'Policy Gatekeeper',
      VECTOR_RAG: 'Vector RAG',
      CLUSTER_DETECT: 'Cluster Sync',
      SLA_WATCHDOG: 'SLA Predictor',
      WEBHOOK_DISPATCH: 'Webhook Dispatch',
      DISPUTE_REVIEW: 'Dispute Review',
      VISION_VERIFY: 'Vision Verify',
    },
  },
  common: {
    justNow: 'Just now',
    slaMet: 'SLA Met',
    overduePrefix: 'Overdue',
    leftSuffix: 'left',
    statuses: {
      Open: 'Open',
      'Human Review': 'Human Review',
      'In Progress': 'In Progress',
      Escalated: 'Escalated',
      Resolved: 'Resolved',
      RESOLVED: 'RESOLVED',
      AI_AUTO_CLOSED: 'AI_AUTO_CLOSED',
      DISPUTED_REOPENED: 'DISPUTED_REOPENED',
      Disputed: 'Disputed',
    },
    priorities: {
      Critical: 'Critical',
      High: 'High',
      Medium: 'Medium',
      Low: 'Low',
    },
    talukas: {
      Nanded: 'Nanded',
      Ardhapur: 'Ardhapur',
      Mudkhed: 'Mudkhed',
      Bhokar: 'Bhokar',
      Umri: 'Umri',
      Loha: 'Loha',
      Kandhar: 'Kandhar',
      Kinwat: 'Kinwat',
      Mahur: 'Mahur',
      Hadgaon: 'Hadgaon',
      Himayatnagar: 'Himayatnagar',
      Biloli: 'Biloli',
      Naigaon: 'Naigaon',
      Dharmabad: 'Dharmabad',
      Degloor: 'Degloor',
      Mukhed: 'Mukhed',
      'Shri Guru Gobind Singhji Institute of Engineering and Technology':
        'Shri Guru Gobind Singhji Institute of Engineering and Technology',
    },
    departments: {
      'Water Supply & Sanitation': 'Water Supply & Sanitation',
      'Public Works & Roads': 'Public Works & Roads',
      'Electricity & Streetlights': 'Electricity & Streetlights',
      'Health & Hygiene': 'Health & Hygiene',
      'Revenue & Land Records': 'Revenue & Land Records',
      'Agriculture & Irrigation': 'Agriculture & Irrigation',
    },
  },
  chatbot: {
    headerTitle: 'Surajya Sathi (सुराज्य साथी)',
    headerBadge: 'AI Civic Assistant',
    headerSubtitle: 'Nanded District Civic Intelligence Guide · Verified Ledger',
    resetBtnAria: 'Start new conversation',
    guardrailLabel: 'Verified Governance Guardrails:',
    guardrailText:
      'Surajya Sathi never invents ticket IDs or unverified rules. Supports English, हिंदी, and मराठी voice or text, with Identity Shield privacy protection for sensitive reports.',
    greeting:
      'Namaskar! I am **Surajya Sathi**, your AI Civic Assistant for Nanded District. Speak or type in **English, हिंदी, or मराठी** to submit a complaint, track a ticket status, or ask about SLAs, Identity Shield, and Closure Certificates.',
    sourceLedger: 'Verified District Ledger',
    sourceGemini: 'Gemini AI · Grounded',
    inputPlaceholder: 'Type or use voice in {lang} to report, track a ticket, or ask a question…',
    voiceBtn: 'Voice',
    stopVoiceBtn: 'Stop',
    uploadAudioAria: 'Upload audio recording',
    attachPhotoAria: 'Attach Before Issue Photo',
    photoAttachedTag: 'Photo attached',
    sendBtnAria: 'Send message',
    recordingBanner: 'Listening in {lang}… Click Stop to send voice message.',
    thinkingLabel: 'Checking Nanded District ledger…',
    micUnavailable: 'Microphone recording is unavailable in this browser. Upload an audio clip or type below.',
    starterSubmitPrompt: 'Report broken water pipeline in Vazirabad Ward 14, Nanded since 2 days',
    starterTrackPrompt: 'Track status of my active complaints in Nanded',
    starterInfoPrompt: 'How does Identity Shield work and how do I get a Closure Certificate?',
    draftCardTitle: 'Complaint Draft Extracted — Review & File',
    draftCategory: 'Category',
    draftDepartment: 'Department',
    draftSla: 'SLA Window',
    draftDaysSuffix: 'days',
    draftTaluka: 'Taluka',
    draftLocality: 'Ward / Village / Locality',
    draftUrgency: 'Urgency',
    draftDescription: 'Normalized Description',
    draftNameLabel: 'Your Name (optional)',
    draftPhoneLabel: 'Mobile (optional)',
    draftIdentityMaskedNotice: 'Identity Shield active — name, phone & exact location will be redacted.',
    draftConfirmSubmitBtn: 'Confirm & File Complaint',
    draftSubmitting: 'Running Triage Pipeline…',
    draftFiledSuccess: 'Complaint filed successfully:',
    draftFiledPolicy: 'Policy:',
    draftViewInPortal: 'Open in Citizen Portal',
    trackedResultsTitle: 'Live Ticket Matches',
    trackedNoMatch: 'No matching complaints were found in the current ledger. Try a Ticket ID like SRJ-2026-1087 or ask to view all active complaints.',
    trackedOfficerLabel: 'Officer:',
    trackedSlaLabel: 'SLA:',
    trackedCertBtn: 'Closure Certificate',
    trackedConfirmBtn: 'Confirm Closure',
    trackedOpenPortalBtn: 'Manage in Portal',
    clickPhotoAria: 'Click problem photo with camera',
    clickPhotoBtn: 'Click Photo',
    uploadPhotoBtn: 'Upload Photo',
  },
  camera: {
    titleBefore: 'Click Before Issue Photo',
    titleAfter: 'Click After Fix Photo',
    subtitle: 'Frame the civic site condition for Gemini Computer Vision inspection',
    switchCameraBtn: 'Flip Camera',
    captureBtn: 'Click Photo',
    retakeBtn: 'Retake',
    usePhotoBtn: 'Use This Photo',
    closeBtn: 'Close',
    startingCamera: 'Starting camera viewfinder…',
    fallbackNotice:
      'Live browser camera preview is unavailable or permission was declined. Use your phone camera or choose a photo below.',
    openDeviceCamera: 'Open Device Camera',
    chooseGallery: 'Choose from Gallery',
    readyPreview: 'Captured Photo Preview',
  },
  locationPicker: {
    barLabel: 'Exact Location Pinpoint',
    detectGpsBtn: 'Detect GPS',
    detectingGps: 'Fetching GPS…',
    pinpointBtn: 'Pinpoint on Map',
    standingGpsTag: 'Standing GPS',
    manualPinTag: 'Map Pin',
    defaultFallbackTag: 'Default Location',
    outside16Hint: 'Outside 16 Nanded talukas · Defaulted to SGGSIE&T with your standing coordinates',
    outside16CoordsKept: 'Outside 16 locations (standing/pinned coords preserved)',
    gpsFallbackNotice:
      'Could not fetch live GPS coordinates. Defaulted to Shri Guru Gobind Singhji Institute of Engineering and Technology.',
    modalTitle: 'Pinpoint Exact Complaint Location',
    modalSubtitle: 'Tap anywhere on the map, drag the marker, or detect your standing GPS coordinates',
    useStandingGpsBtn: 'Use Standing GPS',
    resetDefaultBtn: 'Default (SGGSIE&T)',
    jumpLocationAria: 'Jump map to location',
    confirmPinBtn: 'Confirm Exact Location',
    coordinatesLabel: 'Coordinates',
  },
  policy: {
    kicker: 'HackFusion 4.0 · Atomic Versioned Policy Engine',
    title: 'Policy Update Lab',
    subtitle:
      'Validate and activate complete 4-table CSV policy snapshots atomically while preserving active state on error, masking protected citizen identities, and re-evaluating open cases live.',
    refreshBtn: 'Refresh Status',
    activeVersion: 'Active Version',
    departments: 'Departments',
    categories: 'Categories',
    localRules: 'Local Rules',
    fields: 'Fields',
    historicalRag: 'Historical RAG',
    untouched: 'untouched',
    syncNoticeFallback:
      'Cross-device sync is not active yet. Create the public.policy_versions table in Supabase SQL Editor to share snapshots across laptop, phone, and incognito.',
    uploaderTitle: 'Snapshot Uploader',
    uploaderSubtitle:
      'Upload all 4 CSV files together (UTF-8 BOM, header-mapped, atomic validation).',
    selectFourBtn: 'Select 4 CSVs Together',
    snapshotVersionLabel: 'Snapshot Version:',
    versionPlaceholder: 'Version tag',
    hintDept: 'department_id, department_name (optional: service_scope, contact_email_demo, mock_webhook_id)',
    hintCat: 'Default dept, sla_days, sensitive, identity_hiding, auto_resolution_allowed',
    hintRules: 'Taluka overrides for department_id, sla_days & require_review',
    hintFields: 'field_id, prompt, type, constraint',
    replayVerifiedTitle: 'Idempotent Snapshot Replay Verified',
    activatedTitle: 'Atomic Snapshot Activated',
    rejectedTitlePrefix: 'Import Rejected — Active Version',
    rejectedTitleSuffix: 'Untouched',
    failingFile: 'Failing File:',
    rowNum: 'Row #:',
    reason: 'Reason:',
    safeguardFoot:
      'Blocks policy_cases.csv, duplicate keys, broken FKs & unsafe auto-resolution.',
    validatingBtn: 'Validating & Activating…',
    activateBtn: 'Validate & Activate Snapshot',
    inspectorKicker: 'Live Side-by-Side Policy Evaluation',
    inspectorTitle: 'Case Inspector · Open Nanded C001 Pothole',
    inspectorSubtitle:
      'Tracks real-time department, due date, safeguards, dynamic fields, evidence_mode & escalation_hours across version upgrades.',
    selectCaseAria: 'Select grievance case to inspect',
    nandedLiveOption: 'Nanded C001 Pothole (Live)',
    statusWord: 'Status:',
    submittedWord: 'Submitted',
    colDimension: 'Policy Dimension',
    colPrevious: 'Previous',
    colBeforePrefix: 'Before',
    colCurrentPrefix: 'Current',
    rowDept: 'Effective Dept',
    rowDueDate: 'Due Date & SLA',
    rowHumanReview: 'Human Review',
    rowIdentityMasking: 'Identity Masking',
    rowMissingInvalid: 'Missing / Invalid Fields',
    rowEvidenceMode: 'evidence_mode',
    rowEscalationHours: 'escalation_hours',
    baselineInitial: 'Baseline / Initial',
    reviewRequired: 'Review Required',
    autoDispatch: 'Auto-Dispatch',
    humanReview: 'Human Review',
    masked: 'Masked',
    identityMasked: 'Identity Masked',
    standard: 'Standard',
    complete: 'Complete',
    completeValid: 'Complete · Valid',
    missingWord: 'Missing:',
    invalidWord: 'Invalid:',
    enforcedWord: 'enforced',
    legacyWord: 'legacy',
    loadingEval: 'Loading effective policy resolution for Nanded C001…',
    reEvaluateBtn: 'Re-Evaluate Rule',
    answersPlaceholder: 'Optional answers_json test: {"affected_sites": 12, "is_emergency": true}',
    reevalKicker: 'Live Re-Evaluation',
    reevalDemoDate: 'Demo Date',
    reevalTitle: 'Open Cases Before vs. After Snapshot Activation',
    reevalOpen: 'Open:',
    reevalChanged: 'Changed:',
    reevalOverdue: 'Overdue:',
    reevalIntervention: 'Intervention:',
    reevalEmpty: 'No open grievances required re-evaluation during this snapshot activation.',
    colCaseSubmitted: 'Case / Submitted',
    colDepartment: 'Department',
    colSlaDue: 'SLA & Due Date',
    colEscTier: 'escalation_hours / Tier',
    logTitle: 'Policy Version Log',
    tabVersionLog: 'Version Log',
    colVersion: 'Version',
    colTimestamp: 'Timestamp',
    colOutcome: 'Outcome',
    colCounts: 'Counts (Dept / Cat / Rules / Fields)',
    colIdempotency: 'Work-Order Idempotency',
    colHashReject: 'Hash / Rejection Details',
    logEmpty: 'No policy import attempts logged yet.',
    currentTag: 'Current',
    zeroDupReplay: 'Replay · 0 duplicate work orders',
    zeroDup: '0 duplicate work orders',
    localRulesEmpty: 'No local_rules.csv overrides in the active snapshot.',
    fieldsEmpty: 'No custom field schemas in the active snapshot.',
    dutyOfficerCol: 'duty officer',
    protectedWord: 'Protected',
    standardWord: 'Standard',
  },
};

const HI_BUNDLE: TranslationBundle = {
  nav: {
    brandName: 'सुराज्य AI',
    citizenPortal: 'नागरिक पोर्टल',
    citizenShort: 'नागरिक',
    officerCommand: 'अधिकारी कमांड',
    commandShort: 'कमांड',
    gisAudit: 'नांदेड GIS व ऑडिट',
    gisShort: 'GIS व ऑडिट',
    policyLab: 'पॉलिसी अपडेट लैब',
    policyShort: 'पॉलिसी लैब',
    chatbotTab: 'सुराज्य साथी',
    chatbotShort: 'चैटबॉट',
    askBotFloating: 'सुराज्य साथी से पूछें',
    installApp: 'ऐप इंस्टॉल करें',
    installIos: 'iOS इंस्टॉल',
    switchToLight: 'लाइट मोड में बदलें',
    switchToDark: 'डार्क मोड में बदलें',
    traceButton: 'AI ट्रेस व वेबहुक',
    traceShort: 'ट्रेस',
    languageLabel: 'ऐप की भाषा चुनें',
    iosInstallTitle: 'सुराज्य AI इंस्टॉल करें',
    iosStep1Prefix: '1. अपने Safari टूलबार में ',
    iosStep1Bold: 'Share',
    iosStep1Suffix: ' आइकन पर टैप करें।',
    iosStep2Prefix: '2. नीचे स्क्रॉल करें और चुनें ',
    iosStep2Bold: 'Add to Home Screen',
    iosGotIt: 'समझ गया',
  },
  app: {
    offlineBanner: 'ऑफ़लाइन मोड — नांदेड जिले का कैश्ड डेटा दिखाया जा रहा है।',
    missingConfigBanner:
      'लाइव डेटाबेस और ट्रेसिंग सक्षम करने के लिए Settings > Secrets में SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, GEMINI_API_KEY और LANGFUSE_* सेट करें।',
    loadingLedger: 'नांदेड नागरिक शिकायत रजिस्टर लोड हो रहा है…',
    retryConnection: 'पुनः प्रयास करें',
    loadErrorFallback: 'सुराज्य AI सर्वर से कनेक्ट करने में असमर्थ।',
    footerCreditPrefix: 'इस वेबसाइट का निर्माण एवं संचालन:',
  },
  citizen: {
    kicker: 'नांदेड जिला नागरिक शिकायत निवारण · मराठी / हिंदी / अंग्रेज़ी आवाज़ व टेक्स्ट',
    headline: 'जन शिकायत दर्ज करें या समाधान को चुनौती दें',
    subtitle:
      'अंग्रेज़ी, हिंदी या मराठी में बोलें या लिखें और चाहें तो समस्या की फोटो अपलोड करें। स्वायत्त ट्राएज पाइपलाइन चलाने से पहले Gemini आपकी पुष्टि के लिए नीति मेटाडेटा तैयार करता है।',
    totalFiled: 'कुल दर्ज',
    active: 'सक्रिय',
    resolved: 'निराकृत',
    disputed: 'विवादित',
    intakeTitle: 'शिकायत दर्ज करें',
    intakeSubtitle: 'भाषा चुनें, माइक्रोफ़ोन से रिकॉर्ड करें, या साइट की फोटो अपलोड करें',
    textareaPlaceholder: '{lang} में अपनी शिकायत लिखें (तालुका और वार्ड/गाँव शामिल करें)…',
    beforePhotoAttached: 'समस्या की फोटो संलग्न है',
    removePhotoLabel: 'समस्या की फोटो हटाएं',
    recordVoice: 'आवाज़ रिकॉर्ड करें',
    stopRecording: 'रोकें',
    audioClip: 'ऑडियो क्लिप',
    changePhoto: 'फोटो बदलें',
    beforeIssuePhoto: 'समस्या की फोटो',
    analyzeExtract: 'विश्लेषण करें व ड्राफ्ट बनाएं',
    confirmationTitle: 'पुष्टिकरण कार्ड — दर्ज करने से पहले जांचें व संपादित करें',
    confSuffix: 'विश्वास',
    traceLink: 'ट्रेस',
    clarificationRequested: 'स्पष्टीकरण आवश्यक:',
    transcriptLabel: 'प्रतिलेख:',
    normalizedDesc: 'स्पष्ट शिकायत विवरण',
    matchedCategory: 'संबंधित श्रेणी (लाइव मास्टर)',
    slaShort: 'SLA',
    talukaLabel: 'तालुका',
    localityLabel: 'स्थान / वार्ड / गाँव',
    urgencyLabel: 'तात्कालिकता',
    yourNameLabel: 'आपका नाम',
    maskedByPolicyHint: '(नीति के तहत गोपनीय रखा जाएगा)',
    namePlaceholder: 'उदा., सुरेश देशमुख',
    mobileLabel: 'मोबाइल / संपर्क',
    maskedShortHint: '(गोपनीय रखा जाएगा)',
    sentimentLabel: 'भावना:',
    humanReviewHint: '· नीति गेटकीपर इसे HUMAN_REVIEW पर भेजेगा',
    confirmSubmitBtn: 'पुष्टि करें और पाइपलाइन सबमिट करें',
    filedPrefix: 'दर्ज:',
    langfuseTrace: 'Langfuse ट्रेस',
    policyRule: 'नीति नियम:',
    clusterLabel: 'क्लस्टर:',
    reportsWord: 'रिपोर्ट:',
    simWord: 'समानता',
    slaRisk: 'SLA जोखिम:',
    windowWord: 'अवधि',
    dispatchesLabel: 'सूचनाएं:',
    simulatedAlertsLogged: 'अलर्ट लॉग किए गए',
    topRagPrecedents: 'शीर्ष ऐतिहासिक उदाहरण (Vector RAG):',
    trackerTitle: 'मेरी शिकायतें व विवाद ट्रैकर',
    trackerSubtitle:
      'निराकरण की पुष्टि करें या अनिवार्य पर्यवेक्षक समीक्षा के साथ असंतोषजनक मामले पुनः खोलें',
    searchPlaceholder: 'टिकट ID, तालुका या वार्ड खोजें…',
    filterAll: 'सभी',
    filterActive: 'सक्रिय',
    filterResolved: 'निराकृत',
    filterDisputed: 'विवादित',
    noTicketsMatch: 'इस फ़िल्टर से कोई शिकायत नहीं मिली।',
    highRisk: 'उच्च जोखिम',
    confirmResolution: 'निराकरण की पुष्टि करें',
    disputeReopen: 'विवाद दर्ज कर पुनः खोलें',
    citizenConfirmedClosure: 'नागरिक द्वारा निराकरण की पुष्टि हो चुकी है',
    departmentLabel: 'विभाग',
    assignedOfficerLabel: 'नामित अधिकारी',
    routingModeLabel: 'रूटिंग मोड',
    filedLabel: 'दर्ज समय',
    beforeIssue: 'समस्या से पहले',
    afterFix: 'सुधार के बाद',
    aiRecHeading: 'AI सुझाव — सत्यापित तथ्य नहीं',
    viewLangfuseTrace: 'Langfuse पाइपलाइन ट्रेस देखें',
    officerResolution: 'अधिकारी का समाधान:',
    disputeReasonLabel: 'विवाद का कारण:',
    escalateContest: 'असंतुष्ट / उच्च अधिकारी को भेजें',
    disputePlaceholder: 'बताएं कि समस्या अभी भी क्यों बनी हुई है या पुनः जांच क्यों आवश्यक है…',
    reopenAlertBtn: 'पुनः खोलें और पर्यवेक्षक को सूचित करें',
    cancel: 'रद्द करें',
    viewCertificateBtn: 'समापन प्रमाणपत्र',
    certModalTitle: 'आधिकारिक नागरिक शिकायत समापन प्रमाणपत्र',
    certModalSubtitle: 'सुराज्य AI · जिला कलेक्टरेट नांदेड निवारण रजिस्टर',
    certDownloadPngBtn: 'प्रमाणपत्र डाउनलोड करें (PNG)',
    certDownloading: 'प्रमाणपत्र तैयार हो रहा है…',
    certCloseBtn: 'बंद करें',
    certStatusLabel: 'शिकायत की स्थिति',
    certCitizenLabel: 'नागरिक नाम',
    certPriorityLabel: 'प्राथमिकता',
    certClosedDateLabel: 'निराकरण तिथि',
    certPolicyLabel: 'नीति नियम',
    certIssueSummary: 'शिकायत विवरण',
    certResolutionNotes: 'फ़ील्ड निरीक्षण व समाधान सारांश',
    certEvidenceTitle: 'फोटोग्राफ़िक साक्ष्य (पहले और बाद)',
    certSignatureTitle: 'निरीक्षक डिजिटल हस्ताक्षर व ऑडिट मुहर',
    certHumanSignedSubtitle: 'सत्यापित मानव निरीक्षक हस्ताक्षर',
    certAutoClosedSubtitle:
      'स्वायत्त AI पाइपलाइन द्वारा बंद (मानवीय हस्तक्षेप की आवश्यकता नहीं)',
    certLedgerToken: 'SHA-256 लेजर टोकन',
    certSignedByLabel: 'हस्ताक्षरकर्ता',
    certSignedAtLabel: 'हस्ताक्षर समय',
    certPrivacyProtected: 'पहचान और सटीक स्थान सुरक्षित (नीति कवच)',
    deleteComplaintBtn: 'शिकायत हटाएं',
    deleteConfirmPrompt:
      'क्या इस शिकायत, सभी फोटो और रिकॉर्ड को हर जगह से स्थायी रूप से मिटा दें?',
    deleteConfirmBtn: 'स्थायी रूप से हटाएं',
    deletingWord: 'हटाया जा रहा है…',
    deleteSuccessNotice: 'शिकायत और उससे जुड़ा सारा डेटा स्थायी रूप से हटा दिया गया है।',
    clickPhotoBtn: 'फोटो क्लिक करें',
    uploadPhotoBtn: 'फोटो अपलोड करें',
    visionScanning: 'Gemini कंप्यूटर विज़न विश्लेषण जारी…',
    visionScanBtn: 'फोटो स्कैन करें',
    visionDetectedTitle: 'कंप्यूटर विज़न पहचान',
    visionHazardPrefix: 'सुरक्षा जोखिम:',
    visionSummaryLabel: 'विज़न टिप्पणी:',
  },
  officer: {
    kicker: 'कलेक्टरेट ट्राएज, नीति गेटकीपर व विज़न ऑडिट',
    title: 'अधिकारी कमांड सेंटर',
    subtitle:
      'RAG उदाहरण, नीति ध्वज और 72-घंटे के डुप्लिकेट क्लस्टर जांचें; Gemini Vision से पहले और बाद की फोटो की तुलना करें; और HUMAN_OFFICER जवाबदेही के तहत मामले हल करें।',
    slaDisputes: 'SLA / विवाद',
    humanReview: 'मानवीय समीक्षा',
    activeClusters: 'सक्रिय क्लस्टर',
    chartDeptTitle: 'विभागवार कार्य आदेश व शिकायतें',
    chartPriorityTitle: 'प्राथमिकता वितरण मैट्रिक्स',
    casesWord: 'मामले',
    totalWord: 'कुल',
    shortDepartments: {
      'Water Supply & Sanitation': 'जल आपूर्ति',
      'Public Works & Roads': 'सड़कें',
      'Electricity & Streetlights': 'विद्युत',
      'Health & Hygiene': 'स्वास्थ्य',
      'Revenue & Land Records': 'राजस्व',
      'Agriculture & Irrigation': 'कृषि',
    },
    slaAlertHeading: 'SLA उल्लंघन, जोखिम और पुनः खुले विवाद',
    urgentSuffix: 'अत्यावश्यक',
    allWithinSla: 'सभी सक्रिय शिकायतें SLA समय-सीमा के भीतर हैं।',
    highRiskPrefix: 'उच्च जोखिम',
    inspect: 'जांचें',
    clustersHeading: 'डुप्लिकेट घटना क्लस्टर (72h · Cosine ≥ 0.82)',
    zeroSilentDrops: 'शून्य मूक विलोपन',
    noClusters: 'वर्तमान 72-घंटे की अवधि में कोई डुप्लिकेट क्लस्टर नहीं मिला।',
    reportsSuffix: 'रिपोर्ट',
    dispatchUnifiedCrew: 'एकीकृत दल भेजें',
    clusterResolved: 'क्लस्टर निराकृत',
    squadDispatched: 'दल भेजा गया',
    linkedLabel: 'संबद्ध:',
    queueTitle: 'जिला शिकायत ट्राएज कतार',
    queueSubtitle:
      'नीति गेटकीपर ध्वज, RAG उदाहरण, डुप्लिकेट क्लस्टर और Gemini Vision सत्यापन देखने के लिए कोई भी मामला चुनें',
    searchQueuePlaceholder: 'कतार में खोजें…',
    allStatuses: 'सभी स्थितियां',
    allTalukas: 'सभी 17 स्थान',
    allDepartments: 'सभी विभाग',
    colTicket: 'टिकट',
    colGrievanceLocality: 'शिकायत व स्थान',
    colTaluka: 'तालुका',
    colRouting: 'रूटिंग',
    colPriority: 'प्राथमिकता',
    colStatus: 'स्थिति',
    colSlaWindow: 'SLA अवधि',
    colAction: 'कार्रवाई',
    privacyZone: 'गोपनीयता क्षेत्र',
    noMatchingGrievances: 'चुने गए फ़िल्टर से कोई शिकायत नहीं मिली।',
    closeDrawerAria: 'मामला निरीक्षण पैनल बंद करें',
    citizenLabel: 'नागरिक',
    maskedByPolicyTag: '(नीति द्वारा गोपनीय)',
    localityGisLabel: 'स्थान व GIS',
    privacyZoneMasked: 'गोपनीयता क्षेत्र (मास्क्ड)',
    filedLabel: 'दर्ज समय',
    slaStatusLabel: 'SLA स्थिति',
    policyGatekeeperLabel: 'नीति गेटकीपर:',
    confidenceLabel: 'विश्वास:',
    openLangfuseTrace: 'Langfuse पाइपलाइन ट्रेस खोलें',
    supervisorAlert: 'पर्यवेक्षक अलर्ट:',
    citizenNarrative: 'नागरिक विवरण',
    citizenDisputeClaim: 'नागरिक विवाद दावा:',
    clusterPrefix: 'क्लस्टर',
    linkedTicketsLabel: 'संबद्ध टिकट',
    membersLabel: 'सदस्य:',
    visionTitle: 'पहले बनाम बाद विज़न सत्यापन और समापन',
    beforePhotoLabel: 'समस्या से पहले की फोटो (नागरिक)',
    noBeforePhoto: 'नागरिक द्वारा कोई फोटो अपलोड नहीं की गई',
    afterPhotoLabel: 'सुधार के बाद की फोटो (फ़ील्ड अधिकारी)',
    uploadAfterPhotoHint: 'AI तुलना चलाने के लिए नीचे सुधार के बाद की फोटो अपलोड करें',
    selectedPrefix: 'चयनित:',
    uploadAfterFixPhoto: 'सुधार के बाद की फोटो अपलोड करें',
    clickAfterPhoto: 'सुधार फोटो क्लिक करें',
    runVisionCheckBtn: 'AI विज़न तुलना जांचें',
    runningVisionCheck: 'पहले व बाद की तुलना जारी…',
    visionPreviewReady: 'AI विज़न सत्यापन पूर्वावलोकन तैयार',
    bulkResolvePrefix: 'क्लस्टर के सभी',
    bulkResolveSuffix: 'टिकट एक साथ हल करें',
    aiRecHeading: 'AI सुझाव — सत्यापित तथ्य नहीं',
    compareResolveBtn: 'पहले/बाद की तुलना करें व हल करें (HUMAN_OFFICER)',
    resolveOfficerBtn: 'HUMAN_OFFICER के तहत मामला हल करें',
    ragPrecedentsPrefix: 'वेक्टर RAG उदाहरण',
    matchWord: 'मिलान',
    simulatedDispatchesPrefix: 'भेजे गए अलर्ट',
    geminiAdvisorTitle: 'Gemini अधिकारी सलाहकार',
    refreshBrief: 'सारांश रीफ़्रेश करें',
    generateBrief: 'कार्य योजना बनाएं',
    recommendedPlan: 'सुझाई गई योजना:',
    verificationChecklist: 'समापन सत्यापन चेकलिस्ट:',
    slaGuidance: 'SLA मार्गदर्शन:',
    updateAssignmentTitle: 'मामला आवंटन व टिप्पणियां अपडेट करें',
    statusLabel: 'स्थिति',
    assignedOfficerLabel: 'नामित अधिकारी',
    inspectionNotesLabel: 'फ़ील्ड निरीक्षण / समाधान टिप्पणियां',
    inspectionNotesPlaceholder: 'सत्यापित निरीक्षण टिप्पणी या फ़ील्ड दल आदेश दर्ज करें…',
    signatureTitle: 'निरीक्षक डिजिटल हस्ताक्षर कैप्चर',
    signatureOptionalTag: '(वैकल्पिक)',
    signatureRequiredBadge: 'बंद करने के लिए हस्ताक्षर आवश्यक',
    signatureCapturedBadge: 'हस्ताक्षर दर्ज',
    signatureAutoSignBtn: 'ऑटो-साइन',
    signatureClearBtn: 'साफ़ करें',
    signatureDrawPrompt: 'उंगली, माउस या स्टाइलस से अपना हस्ताक्षर करें',
    signatureAutoSignHint: '(या त्वरित आधिकारिक हस्ताक्षर के लिए "ऑटो-साइन" चुनें)',
    signatureBaselineLabel: 'यहाँ हस्ताक्षर करें (उंगली / माउस / स्टाइलस)',
    signatureSealLabel: 'SURAJYA AUDIT SEAL',
    signatureLedgerNote:
      'इस स्वीकृति के साथ 256-बिट क्रिप्टोग्राफ़िक टैम्पर-प्रूफ़ लेजर टोकन जारी किया जाएगा।',
    signatureLedgerVerifiedPrefix: 'सत्यापित SHA-256 लेजर टोकन:',
    signatureMandatoryError:
      'मानव समीक्षा के अंतर्गत टिकट बंद करने के लिए निरीक्षक का डिजिटल हस्ताक्षर अनिवार्य है। कृपया पेन, माउस या टच से हस्ताक्षर करें।',
    signatureMandatoryNotice:
      'मानव समीक्षा नियम: इस मामले को बंद करने के लिए नीचे डिजिटल हस्ताक्षर आवश्यक है।',
    closeBtn: 'बंद करें',
    saveStatusBtn: 'स्थिति अपडेट सहेजें',
  },
  gis: {
    kicker: 'स्थानिक प्रशासन (19.1383° N, 77.3210° E), गोपनीयता कवच व एजेंट ऑडिट',
    title: 'नांदेड जिला GIS व ऑडिट एनालिटिक्स',
    supabaseErrorPrefix: 'Supabase त्रुटि:',
    supabaseConnected: 'Supabase कनेक्टेड',
    supabaseMissing: 'Supabase: Env Vars अनुपस्थित',
    uploadSeedCsv: 'इतिहास CSV अपलोड व सीड करें',
    seedingProgressPrefix: 'सीड हो रहा है',
    rowsWord: 'पंक्तियाँ',
    seedDefaultCsv: './data CSV सीड करें',
    batchingPrefix: 'बैच प्रक्रिया',
    resetMap: 'मैप रीसेट करें',
    permissionHint:
      'Supabase के service_role को कस्टम तालिकाओं पर अनुमतियों की आवश्यकता है। इसे अपने Supabase SQL संपादक में चलाएं और रीफ़्रेश करें:',
    copiedSql: 'SQL कॉपी किया गया',
    copySqlFix: 'SQL फिक्स कॉपी करें',
    mapTitle: '16-तालुका शिकायत मानचित्र व गोपनीयता-मास्क्ड घटना पिन',
    legendSlaRisk: 'SLA / उच्च जोखिम',
    legendHighLoad: 'उच्च भार',
    legendIdentityMasked: 'गोपनीय / समीक्षा',
    legendNominal: 'सामान्य / निराकृत',
    activeWord: 'सक्रिय',
    slaRiskWord: 'SLA/जोखिम',
    resolvedWord: 'निराकृत',
    privacyMaskedPopup: 'पहचान और सटीक स्थान गोपनीय',
    talukaSuffix: 'तालुका',
    nodalOfficer: 'नोडल अधिकारी',
    censusPopulation: 'जनगणना आबादी',
    activeBox: 'सक्रिय',
    riskSlaBox: 'जोखिम/SLA',
    resolvedBox: 'निराकृत',
    talukaIncidents: 'तालुका की शिकायतें',
    noTalukaGrievances: 'इस तालुका में कोई शिकायत दर्ज नहीं है:',
    auditTitle: 'लाइव सिस्टम व गवर्नेंस ऑडिट लेज़र',
    auditSubtitle:
      'AI_SYSTEM निर्णयों, HUMAN_OFFICER विज़न सत्यापनों और CITIZEN विवाद/पुष्टि घटनाओं का अपरिवर्तनीय रिकॉर्ड',
    filterAuditPlaceholder: 'ऑडिट लॉग खोजें…',
    allActors: 'सभी अभिनेता',
    colTime: 'समय',
    colActorModel: 'अभिनेता व मॉडल',
    colActionRule: 'कार्रवाई व नियम',
    colTarget: 'लक्ष्य',
    colReasoning: 'तर्क',
    colTraceConf: 'ट्रेस / विश्वास',
    traceConfidenceLabel: 'ट्रेस विश्वास:',
    traceLatencyLabel: 'विलंब:',
    districtTarget: 'जिला',
    noAuditRecords: 'आपके फ़िल्टर से कोई ऑडिट रिकॉर्ड नहीं मिला।',
  },
  trace: {
    sseConnected: 'SSE लाइव स्ट्रीम कनेक्टेड',
    sseReconnecting: 'स्ट्रीम पुनः जुड़ रही है',
    title: 'लाइव AI ट्रेस व वेबहुक फ़ीड',
    closeAria: 'ट्रेस पैनल बंद करें',
    filterAll: 'सभी',
    filterWebhooks: 'वेबहुक',
    filterAi: 'पाइपलाइन',
    filterWatchdog: 'वॉचडॉग',
    runSlaSweep: 'SLA स्वीप चलाएं',
    emptyState: 'इस फ़िल्टर के लिए अभी कोई ट्रेस घटना दर्ज नहीं है।',
    stages: {
      INTAKE_TRIAGE: 'शिकायत विश्लेषण',
      POLICY_GATEKEEPER: 'नीति गेटकीपर',
      VECTOR_RAG: 'वेक्टर RAG',
      CLUSTER_DETECT: 'क्लस्टर सिंक',
      SLA_WATCHDOG: 'SLA पूर्वानुमान',
      WEBHOOK_DISPATCH: 'वेबहुक प्रेषण',
      DISPUTE_REVIEW: 'विवाद समीक्षा',
      VISION_VERIFY: 'विज़न सत्यापन',
    },
  },
  common: {
    justNow: 'अभी-अभी',
    slaMet: 'SLA पूर्ण',
    overduePrefix: 'विलंबित',
    leftSuffix: 'शेष',
    statuses: {
      Open: 'खुला',
      'Human Review': 'मानवीय समीक्षा',
      'In Progress': 'प्रगति पर',
      Escalated: 'उच्च स्तर पर भेजा',
      Resolved: 'निराकृत',
      RESOLVED: 'निराकृत',
      AI_AUTO_CLOSED: 'AI स्वतः बंद',
      DISPUTED_REOPENED: 'विवादित (पुनः खुला)',
      Disputed: 'विवादित',
    },
    priorities: {
      Critical: 'अत्यावश्यक',
      High: 'उच्च',
      Medium: 'मध्यम',
      Low: 'कम',
    },
    talukas: {
      Nanded: 'नांदेड',
      Ardhapur: 'अर्धापूर',
      Mudkhed: 'मुदखेड',
      Bhokar: 'भोकर',
      Umri: 'उमरी',
      Loha: 'लोहा',
      Kandhar: 'कंधार',
      Kinwat: 'किनवट',
      Mahur: 'माहूर',
      Hadgaon: 'हदगाव',
      Himayatnagar: 'हिमायतनगर',
      Biloli: 'बिलोली',
      Naigaon: 'नायगाव',
      Dharmabad: 'धर्माबाद',
      Degloor: 'देगलूर',
      Mukhed: 'मुखेड',
      'Shri Guru Gobind Singhji Institute of Engineering and Technology':
        'Shri Guru Gobind Singhji Institute of Engineering and Technology',
    },
    departments: {
      'Water Supply & Sanitation': 'जल आपूर्ति व स्वच्छता',
      'Public Works & Roads': 'लोक निर्माण व सड़कें',
      'Electricity & Streetlights': 'विद्युत व स्ट्रीटलाइट',
      'Health & Hygiene': 'स्वास्थ्य व स्वच्छता',
      'Revenue & Land Records': 'राजस्व व भूमि अभिलेख',
      'Agriculture & Irrigation': 'कृषि व सिंचाई',
    },
  },
  chatbot: {
    headerTitle: 'सुराज्य साथी (Surajya Sathi)',
    headerBadge: 'AI नागरिक सहायक',
    headerSubtitle: 'नांदेड जिला नागरिक बुद्धिमत्ता मार्गदर्शक · सत्यापित रजिस्टर',
    resetBtnAria: 'नई बातचीत शुरू करें',
    guardrailLabel: 'सत्यापित शासन सुरक्षा नियम:',
    guardrailText:
      'सुराज्य साथी कभी भी गलत टिकट ID या अप्रमाणित नियम नहीं बनाता। यह अंग्रेज़ी, हिंदी और मराठी आवाज़ व टेक्स्ट का समर्थन करता है और संवेदनशील शिकायतों की पहचान सुरक्षित रखता है।',
    greeting:
      'नमस्कार! मैं **सुराज्य साथी** हूँ, नांदेड जिले के लिए आपका AI नागरिक सहायक। आप **अंग्रेज़ी, हिंदी या मराठी** में बोलकर या लिखकर नई शिकायत दर्ज कर सकते हैं, शिकायत की स्थिति ट्रैक कर सकते हैं, या SLA व क्लोजर सर्टिफिकेट के बारे में पूछ सकते हैं।',
    sourceLedger: 'सत्यापित जिला रजिस्टर',
    sourceGemini: 'Gemini AI · सत्यापित',
    inputPlaceholder: '{lang} में बोलें या लिखें — शिकायत दर्ज करें, ट्रैक करें, या प्रश्न पूछें…',
    voiceBtn: 'आवाज़',
    stopVoiceBtn: 'रोकें',
    uploadAudioAria: 'ऑडियो रिकॉर्डिंग अपलोड करें',
    attachPhotoAria: 'समस्या की फोटो जोड़ें',
    photoAttachedTag: 'फोटो जुड़ी है',
    sendBtnAria: 'संदेश भेजें',
    recordingBanner: '{lang} में सुन रहे हैं… भेजने के लिए "रोकें" दबाएँ।',
    thinkingLabel: 'नांदेड जिला रजिस्टर की जाँच हो रही है…',
    micUnavailable: 'इस ब्राउज़र में माइक्रोफ़ोन उपलब्ध नहीं है। नीचे ऑडियो फ़ाइल अपलोड करें या टाइप करें।',
    starterSubmitPrompt: 'किनवट तहसील में गोकुंडा प्राथमिक स्वास्थ्य केंद्र के पास ट्रांसफार्मर से चिंगारी निकल रही है',
    starterTrackPrompt: 'नांदेड में मेरी सक्रिय शिकायतों की स्थिति दिखाएँ',
    starterInfoPrompt: 'पहचान सुरक्षा (Identity Shield) कैसे काम करती है और क्लोजर सर्टिफिकेट कैसे मिलेगा?',
    draftCardTitle: 'शिकायत ड्राफ्ट तैयार — समीक्षा कर दर्ज करें',
    draftCategory: 'श्रेणी',
    draftDepartment: 'विभाग',
    draftSla: 'SLA समय सीमा',
    draftDaysSuffix: 'दिन',
    draftTaluka: 'तहसील',
    draftLocality: 'वार्ड / गाँव / स्थान',
    draftUrgency: 'प्राथमिकता',
    draftDescription: 'मानकीकृत विवरण',
    draftNameLabel: 'आपका नाम (वैकल्पिक)',
    draftPhoneLabel: 'मोबाइल नंबर (वैकल्पिक)',
    draftIdentityMaskedNotice: 'पहचान सुरक्षा सक्रिय — नाम, मोबाइल और सटीक पता गोपनीय रखा जाएगा।',
    draftConfirmSubmitBtn: 'पुष्टि करें और शिकायत दर्ज करें',
    draftSubmitting: 'पाइपलाइन चल रही है…',
    draftFiledSuccess: 'शिकायत सफलतापूर्वक दर्ज हो गई:',
    draftFiledPolicy: 'नीति:',
    draftViewInPortal: 'नागरिक पोर्टल में देखें',
    trackedResultsTitle: 'लाइव टिकट परिणाम',
    trackedNoMatch: 'वर्तमान रजिस्टर में कोई मिलती-जुलती शिकायत नहीं मिली। कृपया टिकट ID (जैसे SRJ-2026-1087) लिखें या सभी सक्रिय शिकायतें पूछें।',
    trackedOfficerLabel: 'अधिकारी:',
    trackedSlaLabel: 'SLA:',
    trackedCertBtn: 'क्लोजर सर्टिफिकेट',
    trackedConfirmBtn: 'समाधान की पुष्टि करें',
    trackedOpenPortalBtn: 'पोर्टल में खोलें',
    clickPhotoAria: 'कैमरे से समस्या की फोटो खींचें',
    clickPhotoBtn: 'फोटो क्लिक',
    uploadPhotoBtn: 'फोटो अपलोड',
  },
  camera: {
    titleBefore: 'समस्या से पहले की फोटो क्लिक करें',
    titleAfter: 'सुधार के बाद की फोटो क्लिक करें',
    subtitle: 'Gemini कंप्यूटर विज़न जांच के लिए समस्या वाले स्थान की स्पष्ट फोटो लें',
    switchCameraBtn: 'कैमरा बदलें',
    captureBtn: 'फोटो खींचें',
    retakeBtn: 'दोबारा लें',
    usePhotoBtn: 'यह फोटो उपयोग करें',
    closeBtn: 'बंद करें',
    startingCamera: 'कैमरा व्यूफ़ाइंडर शुरू हो रहा है…',
    fallbackNotice:
      'लाइव ब्राउज़र कैमरा प्रीव्यू उपलब्ध नहीं है या अनुमति अस्वीकार की गई है। नीचे फ़ोन कैमरा खोलें या गैलरी से फोटो चुनें।',
    openDeviceCamera: 'फ़ोन कैमरा खोलें',
    chooseGallery: 'गैलरी से चुनें',
    readyPreview: 'कैप्चर की गई फोटो',
  },
  locationPicker: {
    barLabel: 'सटीक स्थान पिनपॉइंट',
    detectGpsBtn: 'GPS से खोजें',
    detectingGps: 'GPS प्राप्त हो रहा है…',
    pinpointBtn: 'मैप पर पिन करें',
    standingGpsTag: 'वर्तमान GPS',
    manualPinTag: 'मैप पिन',
    defaultFallbackTag: 'डिफ़ॉल्ट स्थान',
    outside16Hint: '16 नांदेड स्थानों से बाहर · आपके वर्तमान निर्देशांक के साथ SGGSIE&T डिफ़ॉल्ट सेट',
    outside16CoordsKept: '16 स्थानों से बाहर (वर्तमान/पिन निर्देशांक सुरक्षित)',
    gpsFallbackNotice:
      'लाइव GPS निर्देशांक प्राप्त नहीं हो सके। डिफ़ॉल्ट स्थान Shri Guru Gobind Singhji Institute of Engineering and Technology सेट किया गया।',
    modalTitle: 'शिकायत का सटीक स्थान पिनपॉइंट करें',
    modalSubtitle: 'मैप पर कहीं भी टैप करें, पिन खींचें या अपने वर्तमान GPS निर्देशांक प्राप्त करें',
    useStandingGpsBtn: 'वर्तमान GPS उपयोग करें',
    resetDefaultBtn: 'डिफ़ॉल्ट (SGGSIE&T)',
    jumpLocationAria: 'मैप को स्थान पर ले जाएं',
    confirmPinBtn: 'सटीक स्थान की पुष्टि करें',
    coordinatesLabel: 'निर्देशांक',
  },
  policy: {
    kicker: 'HackFusion 4.0 · परमाणु संस्करणीय पॉलिसी इंजन',
    title: 'पॉलिसी अपडेट लैब',
    subtitle:
      'त्रुटि होने पर सक्रिय स्थिति सुरक्षित रखते हुए 4-टेबल CSV पॉलिसी स्नैपशॉट को परमाणु रूप से सत्यापित और सक्रिय करें, संवेदनशील नागरिक पहचान छुपाएं और खुले मामलों का लाइव पुनः मूल्यांकन करें।',
    refreshBtn: 'स्थिति रीफ़्रेश करें',
    activeVersion: 'सक्रिय संस्करण',
    departments: 'विभाग',
    categories: 'श्रेणियां',
    localRules: 'स्थानीय नियम',
    fields: 'फ़ील्ड्स',
    historicalRag: 'ऐतिहासिक RAG',
    untouched: 'अपरिवर्तित',
    syncNoticeFallback:
      'क्रॉस-डिवाइस सिंक अभी सक्रिय नहीं है। लैपटॉप, फोन और इनकॉग्निटो में स्नैपशॉट साझा करने के लिए Supabase SQL Editor में public.policy_versions तालिका बनाएं।',
    uploaderTitle: 'स्नैपशॉट अपलोडर',
    uploaderSubtitle:
      'सभी 4 CSV फ़ाइलें एक साथ अपलोड करें (UTF-8 BOM, हेडर-मैप्ड, परमाणु सत्यापन)।',
    selectFourBtn: '4 CSV एक साथ चुनें',
    snapshotVersionLabel: 'स्नैपशॉट संस्करण:',
    versionPlaceholder: 'संस्करण टैग',
    hintDept: 'department_id, department_name (वैकल्पिक: service_scope, contact_email_demo, mock_webhook_id)',
    hintCat: 'डिफ़ॉल्ट विभाग, sla_days, sensitive, identity_hiding, auto_resolution_allowed',
    hintRules: 'department_id, sla_days व require_review के लिए तालुका ओवरराइड',
    hintFields: 'field_id, prompt, type, constraint',
    replayVerifiedTitle: 'आईडेम्पोटेंट स्नैपशॉट रिप्ले सत्यापित',
    activatedTitle: 'परमाणु स्नैपशॉट सक्रिय हुआ',
    rejectedTitlePrefix: 'आयात अस्वीकृत — सक्रिय संस्करण',
    rejectedTitleSuffix: 'अपरिवर्तित',
    failingFile: 'विफल फ़ाइल:',
    rowNum: 'पंक्ति #:',
    reason: 'कारण:',
    safeguardFoot:
      'policy_cases.csv, डुप्लिकेट कुंजी, टूटे FK व असुरक्षित ऑटो-रिज़ॉल्यूशन को रोकता है।',
    validatingBtn: 'सत्यापन और सक्रियण…',
    activateBtn: 'स्नैपशॉट सत्यापित व सक्रिय करें',
    inspectorKicker: 'लाइव साइड-बाय-साइड पॉलिसी मूल्यांकन',
    inspectorTitle: 'केस इंस्पेक्टर · खुला नांदेड C001 गड्ढा मामला',
    inspectorSubtitle:
      'संस्करण अपग्रेड में विभाग, नियत तिथि, सुरक्षा नियम, डायनेमिक फ़ील्ड्स, evidence_mode व escalation_hours को लाइव ट्रैक करता है।',
    selectCaseAria: 'निरीक्षण हेतु शिकायत चुनें',
    nandedLiveOption: 'नांदेड C001 गड्ढा (लाइव)',
    statusWord: 'स्थिति:',
    submittedWord: 'प्रस्तुत',
    colDimension: 'पॉलिसी आयाम',
    colPrevious: 'पिछला',
    colBeforePrefix: 'पहले',
    colCurrentPrefix: 'वर्तमान',
    rowDept: 'प्रभावी विभाग',
    rowDueDate: 'नियत तिथि व SLA',
    rowHumanReview: 'मानव समीक्षा',
    rowIdentityMasking: 'पहचान मास्किंग',
    rowMissingInvalid: 'अनुपस्थित / अमान्य फ़ील्ड',
    rowEvidenceMode: 'evidence_mode',
    rowEscalationHours: 'escalation_hours',
    baselineInitial: 'बेसलाइन / प्रारंभिक',
    reviewRequired: 'समीक्षा आवश्यक',
    autoDispatch: 'ऑटो-डिस्पैच',
    humanReview: 'मानव समीक्षा',
    masked: 'छुपाया गया',
    identityMasked: 'पहचान सुरक्षित',
    standard: 'सामान्य',
    complete: 'पूर्ण',
    completeValid: 'पूर्ण · मान्य',
    missingWord: 'अनुपस्थित:',
    invalidWord: 'अमान्य:',
    enforcedWord: 'लागू',
    legacyWord: 'लिगेसी',
    loadingEval: 'नांदेड C001 के लिए प्रभावी पॉलिसी लोड हो रही है…',
    reEvaluateBtn: 'नियम पुनः जाँचें',
    answersPlaceholder: 'वैकल्पिक answers_json परीक्षण: {"affected_sites": 12, "is_emergency": true}',
    reevalKicker: 'लाइव पुनः मूल्यांकन',
    reevalDemoDate: 'डेमो तिथि',
    reevalTitle: 'स्नैपशॉट सक्रियण से पहले बनाम बाद में खुले मामले',
    reevalOpen: 'खुले:',
    reevalChanged: 'बदले:',
    reevalOverdue: 'अतिदेय:',
    reevalIntervention: 'हस्तक्षेप:',
    reevalEmpty: 'इस सक्रियण के दौरान किसी खुले मामले के पुनः मूल्यांकन की आवश्यकता नहीं पड़ी।',
    colCaseSubmitted: 'मामला / प्रस्तुत',
    colDepartment: 'विभाग',
    colSlaDue: 'SLA व नियत तिथि',
    colEscTier: 'escalation_hours / स्तर',
    logTitle: 'पॉलिसी संस्करण लॉग',
    tabVersionLog: 'संस्करण लॉग',
    colVersion: 'संस्करण',
    colTimestamp: 'समय',
    colOutcome: 'परिणाम',
    colCounts: 'संख्या (विभाग / श्रेणी / नियम / फ़ील्ड)',
    colIdempotency: 'वर्क-ऑर्डर आईडेम्पोटेंसी',
    colHashReject: 'हैश / अस्वीकृति विवरण',
    logEmpty: 'अभी तक कोई पॉलिसी आयात प्रयास दर्ज नहीं हुआ है।',
    currentTag: 'वर्तमान',
    zeroDupReplay: 'रिप्ले · 0 डुप्लिकेट वर्क ऑर्डर',
    zeroDup: '0 डुप्लिकेट वर्क ऑर्डर',
    localRulesEmpty: 'सक्रिय स्नैपशॉट में कोई local_rules.csv ओवरराइड नहीं है।',
    fieldsEmpty: 'सक्रिय स्नैपशॉट में कोई कस्टम फ़ील्ड स्कीमा नहीं है।',
    dutyOfficerCol: 'ड्यूटी अधिकारी',
    protectedWord: 'संरक्षित',
    standardWord: 'सामान्य',
  },
};

const MR_BUNDLE: TranslationBundle = {
  nav: {
    brandName: 'सुराज्य AI',
    citizenPortal: 'नागरिक पोर्टल',
    citizenShort: 'नागरिक',
    officerCommand: 'अधिकारी कमांड',
    commandShort: 'कमांड',
    gisAudit: 'नांदेड GIS व ऑडिट',
    gisShort: 'GIS व ऑडिट',
    policyLab: 'पॉलिसी अपडेट लॅब',
    policyShort: 'पॉलिसी लॅब',
    chatbotTab: 'सुराज्य साथी',
    chatbotShort: 'चॅटबॉट',
    askBotFloating: 'सुराज्य साथीला विचारा',
    installApp: 'ॲप इन्स्टॉल करा',
    installIos: 'iOS इन्स्टॉल',
    switchToLight: 'लाइट मोड सुरू करा',
    switchToDark: 'डार्क मोड सुरू करा',
    traceButton: 'AI ट्रेस व वेबहुक',
    traceShort: 'ट्रेस',
    languageLabel: 'ॲपची भाषा निवडा',
    iosInstallTitle: 'सुराज्य AI इन्स्टॉल करा',
    iosStep1Prefix: '1. तुमच्या Safari टूलबारमधील ',
    iosStep1Bold: 'Share',
    iosStep1Suffix: ' चिन्हावर टॅप करा.',
    iosStep2Prefix: '2. खाली स्क्रोल करून निवडा ',
    iosStep2Bold: 'Add to Home Screen',
    iosGotIt: 'समजले',
  },
  app: {
    offlineBanner: 'ऑफलाइन मोड — नांदेड जिल्ह्याचा जतन केलेला डेटा दाखवला जात आहे.',
    missingConfigBanner:
      'लाइव्ह डेटाबेस आणि ट्रेसिंग सुरू करण्यासाठी Settings > Secrets मध्ये SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, GEMINI_API_KEY आणि LANGFUSE_* सेट करा.',
    loadingLedger: 'नांदेड नागरी तक्रार नोंदवही लोड होत आहे…',
    retryConnection: 'पुन्हा प्रयत्न करा',
    loadErrorFallback: 'सुराज्य AI सर्व्हरशी संपर्क साधता आला नाही.',
    footerCreditPrefix: 'ही वेबसाइट तयार व संचालित करणारे:',
  },
  citizen: {
    kicker: 'नांदेड जिल्हा नागरी तक्रार निवारण · मराठी / हिंदी / इंग्रजी आवाज व मजकूर',
    headline: 'सार्वजनिक तक्रार नोंदवा किंवा निराकरणावर आक्षेप घ्या',
    subtitle:
      'मराठी, हिंदी किंवा इंग्रजीमध्ये बोला किंवा लिहा आणि हवे असल्यास समस्येचा फोटो जोडा. स्वायत्त ट्राएज पाइपलाइन सुरू करण्यापूर्वी Gemini तुमच्या खात्रीसाठी मेटाडेटा तयार करते.',
    totalFiled: 'एकूण तक्रारी',
    active: 'सक्रिय',
    resolved: 'सोडवलेल्या',
    disputed: 'वादग्रस्त',
    intakeTitle: 'तक्रार नोंदवा',
    intakeSubtitle: 'भाषा निवडा, मायक्रोफोनवरून रेकॉर्ड करा किंवा जागेचा फोटो अपलोड करा',
    textareaPlaceholder: '{lang} मध्ये तुमची तक्रार लिहा (तालुका आणि प्रभाग/गाव नमूद करा)…',
    beforePhotoAttached: 'समस्येचा फोटो जोडला आहे',
    removePhotoLabel: 'समस्येचा फोटो काढा',
    recordVoice: 'आवाज रेकॉर्ड करा',
    stopRecording: 'थांबवा',
    audioClip: 'ऑडिओ क्लिप',
    changePhoto: 'फोटो बदला',
    beforeIssuePhoto: 'समस्येचा फोटो',
    analyzeExtract: 'विश्लेषण करा व मसुदा तयार करा',
    confirmationTitle: 'खात्री कार्ड — नोंदवण्यापूर्वी तपासा व बदला',
    confSuffix: 'अचूकता',
    traceLink: 'ट्रेस',
    clarificationRequested: 'स्पष्टीकरण आवश्यक:',
    transcriptLabel: 'लिपीबद्ध मजकूर:',
    normalizedDesc: 'स्पष्ट तक्रार तपशील',
    matchedCategory: 'जुळणारा प्रवर्ग (लाइव्ह मास्टर)',
    slaShort: 'SLA',
    talukaLabel: 'तालुका',
    localityLabel: 'ठिकाण / प्रभाग / गाव',
    urgencyLabel: 'तातडी',
    yourNameLabel: 'तुमचे नाव',
    maskedByPolicyHint: '(धोरणानुसार गोपनीय ठेवले जाईल)',
    namePlaceholder: 'उदा., सुरेश देशमुख',
    mobileLabel: 'मोबाईल / संपर्क',
    maskedShortHint: '(गोपनीय ठेवले जाईल)',
    sentimentLabel: 'भावना:',
    humanReviewHint: '· धोरण गेटकीपर हे प्रकरण HUMAN_REVIEW कडे पाठवेल',
    confirmSubmitBtn: 'खात्री करा आणि तक्रार नोंदवा',
    filedPrefix: 'नोंदवली:',
    langfuseTrace: 'Langfuse ट्रेस',
    policyRule: 'धोरण नियम:',
    clusterLabel: 'क्लस्टर:',
    reportsWord: 'अहवाल:',
    simWord: 'समानता',
    slaRisk: 'SLA धोका:',
    windowWord: 'कालावधी',
    dispatchesLabel: 'सूचना:',
    simulatedAlertsLogged: 'अलर्ट नोंदवले गेले',
    topRagPrecedents: 'प्रमुख मागील दाखले (Vector RAG):',
    trackerTitle: 'माझ्या तक्रारी व आक्षेप ट्रॅकर',
    trackerSubtitle:
      'निराकरणाची खात्री करा किंवा असमाधानकारक प्रकरणे वरिष्ठ निरीक्षणासह पुन्हा उघडा',
    searchPlaceholder: 'तिकीट ID, तालुका किंवा प्रभाग शोधा…',
    filterAll: 'सर्व',
    filterActive: 'सक्रिय',
    filterResolved: 'सोडवलेले',
    filterDisputed: 'वादग्रस्त',
    noTicketsMatch: 'या फिल्टरशी जुळणारी कोणतीही तक्रार नाही.',
    highRisk: 'उच्च धोका',
    confirmResolution: 'निराकरणाची खात्री करा',
    disputeReopen: 'आक्षेप नोंदवून पुन्हा उघडा',
    citizenConfirmedClosure: 'नागरिकाने निराकरणाची खात्री केली आहे',
    departmentLabel: 'विभाग',
    assignedOfficerLabel: 'नेमलेले अधिकारी',
    routingModeLabel: 'रूटिंग पद्धत',
    filedLabel: 'नोंदणी वेळ',
    beforeIssue: 'कामापूर्वीचा फोटो',
    afterFix: 'दुरुस्तीनंतरचा फोटो',
    aiRecHeading: 'AI शिफारस — पडताळलेले सत्य नाही',
    viewLangfuseTrace: 'Langfuse पाइपलाइन ट्रेस पहा',
    officerResolution: 'अधिकाऱ्याचे निराकरण:',
    disputeReasonLabel: 'आक्षेपाचे कारण:',
    escalateContest: 'वरिष्ठांकडे पाठवा / आक्षेप घ्या',
    disputePlaceholder: 'समस्या अद्याप का सुटली नाही किंवा पुन्हा तपासणी का हवी आहे ते लिहा…',
    reopenAlertBtn: 'पुन्हा उघडा व पर्यवेक्षकाला कळवा',
    cancel: 'रद्द करा',
    viewCertificateBtn: 'समापन प्रमाणपत्र',
    certModalTitle: 'अधिकृत नागरी तक्रार समापन प्रमाणपत्र',
    certModalSubtitle: 'सुराज्य AI · जिल्हाधिकारी कार्यालय नांदेड निवारण नोंदवही',
    certDownloadPngBtn: 'प्रमाणपत्र डाउनलोड करा (PNG)',
    certDownloading: 'प्रमाणपत्र तयार होत आहे…',
    certCloseBtn: 'बंद करा',
    certStatusLabel: 'तक्रारीची स्थिती',
    certCitizenLabel: 'तक्रारदार नागरिक',
    certPriorityLabel: 'प्राधान्य',
    certClosedDateLabel: 'निराकरण दिनांक',
    certPolicyLabel: 'धोरण नियम',
    certIssueSummary: 'तक्रारीचा तपशील',
    certResolutionNotes: 'क्षेत्रीय तपासणी व निराकरण सारांश',
    certEvidenceTitle: 'छायाचित्र पुरावे (कामापूर्वी व नंतर)',
    certSignatureTitle: 'तपासणी अधिकारी डिजिटल स्वाक्षरी व ऑडिट शिक्का',
    certHumanSignedSubtitle: 'पडताळलेली मानवी अधिकारी स्वाक्षरी',
    certAutoClosedSubtitle:
      'स्वायत्त AI प्रणालीद्वारे निकाली (मानवी हस्तक्षेपाची आवश्यकता नाही)',
    certLedgerToken: 'SHA-256 लेजर टोकन',
    certSignedByLabel: 'स्वाक्षरीकर्ता',
    certSignedAtLabel: 'स्वाक्षरी वेळ',
    certPrivacyProtected: 'ओळख आणि अचूक ठिकाण सुरक्षित (गोपनीयता धोरण)',
    deleteComplaintBtn: 'तक्रार हटवा',
    deleteConfirmPrompt:
      'ही तक्रार, सर्व फोटो आणि नोंदी सर्व ठिकाणांहून कायमस्वरूपी पुसून टाकायच्या का?',
    deleteConfirmBtn: 'कायमस्वरूपी पुसा',
    deletingWord: 'पुसले जात आहे…',
    deleteSuccessNotice: 'तक्रार आणि संबंधित सर्व डेटा कायमस्वरूपी हटवला आहे.',
    clickPhotoBtn: 'फोटो काढा',
    uploadPhotoBtn: 'फोटो अपलोड करा',
    visionScanning: 'Gemini कॉम्प्युटर व्हिजन तपासणी सुरू आहे…',
    visionScanBtn: 'फोटो स्कॅन करा',
    visionDetectedTitle: 'कॉम्प्युटर व्हिजन तपासणी',
    visionHazardPrefix: 'सुरक्षा धोका:',
    visionSummaryLabel: 'व्हिजन नोंद:',
  },
  officer: {
    kicker: 'जिल्हाधिकारी कार्यालय ट्राएज, धोरण गेटकीपर व व्हिजन ऑडिट',
    title: 'अधिकारी कमांड सेंटर',
    subtitle:
      'RAG दाखले, धोरण ध्वज आणि 72-तासांचे डुप्लिकेट क्लस्टर तपासा; Gemini Vision ने कामापूर्वी व नंतरचे फोटो तुलना करा; आणि HUMAN_OFFICER जबाबदारीखाली प्रकरणे निकाली काढा.',
    slaDisputes: 'SLA / आक्षेप',
    humanReview: 'मानवी तपासणी',
    activeClusters: 'सक्रिय क्लस्टर',
    chartDeptTitle: 'विभागनिहाय कार्य आदेश व तक्रारी',
    chartPriorityTitle: 'प्राधान्य वितरण मॅट्रिक्स',
    casesWord: 'प्रकरणे',
    totalWord: 'एकूण',
    shortDepartments: {
      'Water Supply & Sanitation': 'पाणीपुरवठा',
      'Public Works & Roads': 'रस्ते',
      'Electricity & Streetlights': 'विद्युत',
      'Health & Hygiene': 'आरोग्य',
      'Revenue & Land Records': 'महसूल',
      'Agriculture & Irrigation': 'कृषी',
    },
    slaAlertHeading: 'SLA उल्लंघन, धोका व पुन्हा उघडलेले आक्षेप',
    urgentSuffix: 'तातडीचे',
    allWithinSla: 'सर्व सक्रिय तक्रारी SLA वेळेच्या मर्यादेत आहेत.',
    highRiskPrefix: 'उच्च धोका',
    inspect: 'तपासा',
    clustersHeading: 'डुप्लिकेट तक्रार क्लस्टर (72h · Cosine ≥ 0.82)',
    zeroSilentDrops: 'शून्य मूक वगळणे',
    noClusters: 'सध्याच्या 72-तासांच्या कालावधीत कोणतेही डुप्लिकेट क्लस्टर आढळले नाहीत.',
    reportsSuffix: 'अहवाल',
    dispatchUnifiedCrew: 'एकत्रित पथक पाठवा',
    clusterResolved: 'क्लस्टर निकाली',
    squadDispatched: 'पथक रवाना झाले',
    linkedLabel: 'संलग्न:',
    queueTitle: 'जिल्हा तक्रार ट्राएज रांग',
    queueSubtitle:
      'धोरण गेटकीपर ध्वज, RAG दाखले, डुप्लिकेट क्लस्टर आणि Gemini Vision पडताळणी पाहण्यासाठी कोणतेही प्रकरण निवडा',
    searchQueuePlaceholder: 'रांगेत शोधा…',
    allStatuses: 'सर्व स्थिती',
    allTalukas: 'सर्व 17 ठिकाणे',
    allDepartments: 'सर्व विभाग',
    colTicket: 'तिकीट',
    colGrievanceLocality: 'तक्रार व ठिकाण',
    colTaluka: 'तालुका',
    colRouting: 'रूटिंग',
    colPriority: 'प्राधान्य',
    colStatus: 'स्थिती',
    colSlaWindow: 'SLA कालावधी',
    colAction: 'कृती',
    privacyZone: 'गोपनीयता क्षेत्र',
    noMatchingGrievances: 'निवडलेल्या फिल्टरनुसार कोणत्याही तक्रारी आढळल्या नाहीत.',
    closeDrawerAria: 'प्रकरण तपासणी पॅनेल बंद करा',
    citizenLabel: 'नागरिक',
    maskedByPolicyTag: '(धोरणानुसार गोपनीय)',
    localityGisLabel: 'ठिकाण व GIS',
    privacyZoneMasked: 'गोपनीयता क्षेत्र (मास्क्ड)',
    filedLabel: 'नोंदवले',
    slaStatusLabel: 'SLA स्थिती',
    policyGatekeeperLabel: 'धोरण गेटकीपर:',
    confidenceLabel: 'अचूकता:',
    openLangfuseTrace: 'Langfuse पाइपलाइन ट्रेस उघडा',
    supervisorAlert: 'पर्यवेक्षक सूचना:',
    citizenNarrative: 'नागरिकाचे निवेदन',
    citizenDisputeClaim: 'नागरिकाचा आक्षेप दावा:',
    clusterPrefix: 'क्लस्टर',
    linkedTicketsLabel: 'संलग्न तिकिटे',
    membersLabel: 'सदस्य:',
    visionTitle: 'कामापूर्वी व नंतरची व्हिजन पडताळणी आणि समापन',
    beforePhotoLabel: 'समस्येपूर्वीचा फोटो (नागरिक)',
    noBeforePhoto: 'नागरिकाने कोणताही फोटो अपलोड केलेला नाही',
    afterPhotoLabel: 'दुरुस्तीनंतरचा फोटो (क्षेत्रीय अधिकारी)',
    uploadAfterPhotoHint: 'AI दृश्य तुलना करण्यासाठी खाली दुरुस्तीनंतरचा फोटो अपलोड करा',
    selectedPrefix: 'निवडलेला:',
    uploadAfterFixPhoto: 'दुरुस्तीनंतरचा फोटो अपलोड करा',
    clickAfterPhoto: 'दुरुस्ती फोटो काढा',
    runVisionCheckBtn: 'AI व्हिजन तुलना तपासा',
    runningVisionCheck: 'कामापूर्वी व नंतरची तुलना सुरू…',
    visionPreviewReady: 'AI व्हिजन पडताळणी पूर्वावलोकन तयार',
    bulkResolvePrefix: 'क्लस्टरमधील सर्व',
    bulkResolveSuffix: 'तिकिटे एकत्र निकाली काढा',
    aiRecHeading: 'AI शिफारस — पडताळलेले सत्य नाही',
    compareResolveBtn: 'तुलना करून निकाली काढा (HUMAN_OFFICER)',
    resolveOfficerBtn: 'HUMAN_OFFICER अंतर्गत निकाली काढा',
    ragPrecedentsPrefix: 'वेक्टर RAG दाखले',
    matchWord: 'जुळणूक',
    simulatedDispatchesPrefix: 'पाठवलेल्या सूचना',
    geminiAdvisorTitle: 'Gemini अधिकारी सल्लागार',
    refreshBrief: 'आराखडा ताजा करा',
    generateBrief: 'कृती आराखडा तयार करा',
    recommendedPlan: 'शिफारस केलेली योजना:',
    verificationChecklist: 'समापन पडताळणी यादी:',
    slaGuidance: 'SLA मार्गदर्शन:',
    updateAssignmentTitle: 'प्रकरण नेमणूक व नोंदी अद्ययावत करा',
    statusLabel: 'स्थिती',
    assignedOfficerLabel: 'नेमलेले अधिकारी',
    inspectionNotesLabel: 'क्षेत्रीय तपासणी / निराकरण नोंदी',
    inspectionNotesPlaceholder: 'पडताळलेली तपासणी नोंद किंवा पथक आदेश लिहा…',
    signatureTitle: 'तपासणी अधिकारी डिजिटल स्वाक्षरी',
    signatureOptionalTag: '(ऐच्छिक)',
    signatureRequiredBadge: 'बंद करण्यासाठी स्वाक्षरी आवश्यक',
    signatureCapturedBadge: 'स्वाक्षरी नोंदवली',
    signatureAutoSignBtn: 'ऑटो-साइन',
    signatureClearBtn: 'पुसून टाका',
    signatureDrawPrompt: 'बोट, माउस किंवा स्टायलसने तुमची स्वाक्षरी काढा',
    signatureAutoSignHint: '(किंवा त्वरित अधिकृत स्वाक्षरीसाठी "ऑटो-साइन" क्लिक करा)',
    signatureBaselineLabel: 'येथे स्वाक्षरी करा (बोट / माउस / स्टायलस)',
    signatureSealLabel: 'SURAJYA AUDIT SEAL',
    signatureLedgerNote:
      'या प्रमाणपत्रासह 256-बिट क्रिप्टोग्राफिक छेडछाड-रोधक लेजर टोकन जारी केले जाईल.',
    signatureLedgerVerifiedPrefix: 'पडताळलेले SHA-256 लेजर टोकन:',
    signatureMandatoryError:
      'मानवी पुनरावलोकन (Human Review) प्रकरणाचे निराकरण बंद करण्यासाठी तपासणी अधिकाऱ्याची डिजिटल स्वाक्षरी अनिवार्य आहे. कृपया पेन, माउस किंवा स्पर्शाने स्वाक्षरी करा.',
    signatureMandatoryNotice:
      'मानवी पुनरावलोकन नियम: हे प्रकरण बंद करण्यासाठी खालील डिजिटल स्वाक्षरी आवश्यक आहे.',
    closeBtn: 'बंद करा',
    saveStatusBtn: 'स्थिती जतन करा',
  },
  gis: {
    kicker: 'स्थानिक प्रशासन (19.1383° N, 77.3210° E), गोपनीयता कवच व एजंट ऑडिट',
    title: 'नांदेड जिल्हा GIS व ऑडिट विश्लेषण',
    supabaseErrorPrefix: 'Supabase त्रुटी:',
    supabaseConnected: 'Supabase जोडलेले आहे',
    supabaseMissing: 'Supabase: Env Vars गहाळ आहेत',
    uploadSeedCsv: 'इतिहास CSV अपलोड व सीड करा',
    seedingProgressPrefix: 'सीड होत आहे',
    rowsWord: 'ओळी',
    seedDefaultCsv: './data CSV सीड करा',
    batchingPrefix: 'बॅच प्रक्रिया',
    resetMap: 'नकाशा रीसेट करा',
    permissionHint:
      'Supabase च्या service_role ला कस्टम टेबल्सवर परवानग्या आवश्यक आहेत. हे तुमच्या Supabase SQL एडिटरमध्ये चालवा आणि रिफ्रेश करा:',
    copiedSql: 'SQL कॉपी केले',
    copySqlFix: 'SQL उपाय कॉपी करा',
    mapTitle: '16-तालुका तक्रार नकाशा व गोपनीयता-मास्क्ड घटना चिन्हे',
    legendSlaRisk: 'SLA / उच्च धोका',
    legendHighLoad: 'जास्त भार',
    legendIdentityMasked: 'गोपनीय / तपासणी',
    legendNominal: 'सामान्य / सोडवलेले',
    activeWord: 'सक्रिय',
    slaRiskWord: 'SLA/धोका',
    resolvedWord: 'सोडवलेले',
    privacyMaskedPopup: 'ओळख आणि अचूक ठिकाण गोपनीय',
    talukaSuffix: 'तालुका',
    nodalOfficer: 'नोडल अधिकारी',
    censusPopulation: 'जनगणना लोकसंख्या',
    activeBox: 'सक्रिय',
    riskSlaBox: 'धोका/SLA',
    resolvedBox: 'सोडवलेले',
    talukaIncidents: 'तालुक्यातील तक्रारी',
    noTalukaGrievances: 'या तालुक्यात अद्याप तक्रारी नाहीत:',
    auditTitle: 'लाइव्ह प्रणाली व प्रशासन ऑडिट नोंदवही',
    auditSubtitle:
      'AI_SYSTEM निर्णय, HUMAN_OFFICER व्हिजन पडताळणी आणि CITIZEN आक्षेप/खात्री नोंदींचा अपरिवर्तनीय लेखाजोखा',
    filterAuditPlaceholder: 'ऑडिट नोंद शोधा…',
    allActors: 'सर्व घटक',
    colTime: 'वेळ',
    colActorModel: 'घटक व मॉडेल',
    colActionRule: 'कृती व नियम',
    colTarget: 'लक्ष्य',
    colReasoning: 'कारणे',
    colTraceConf: 'ट्रेस / अचूकता',
    traceConfidenceLabel: 'ट्रेस अचूकता:',
    traceLatencyLabel: 'विलंब:',
    districtTarget: 'जिल्हा',
    noAuditRecords: 'तुमच्या फिल्टरशी जुळणाऱ्या ऑडिट नोंदी नाहीत.',
  },
  trace: {
    sseConnected: 'SSE लाइव्ह स्ट्रीम जोडलेली आहे',
    sseReconnecting: 'स्ट्रीम पुन्हा जोडत आहे',
    title: 'लाइव्ह AI ट्रेस व वेबहुक फीड',
    closeAria: 'ट्रेस पॅनेल बंद करा',
    filterAll: 'सर्व',
    filterWebhooks: 'वेबहुक',
    filterAi: 'पाइपलाइन',
    filterWatchdog: 'वॉचडॉग',
    runSlaSweep: 'SLA तपासणी चालवा',
    emptyState: 'या फिल्टरसाठी अद्याप कोणतीही ट्रेस नोंद नाही.',
    stages: {
      INTAKE_TRIAGE: 'तक्रार विश्लेषण',
      POLICY_GATEKEEPER: 'धोरण गेटकीपर',
      VECTOR_RAG: 'वेक्टर RAG',
      CLUSTER_DETECT: 'क्लस्टर समन्वय',
      SLA_WATCHDOG: 'SLA अंदाज',
      WEBHOOK_DISPATCH: 'वेबहुक प्रेषण',
      DISPUTE_REVIEW: 'आक्षेप तपासणी',
      VISION_VERIFY: 'व्हिजन पडताळणी',
    },
  },
  common: {
    justNow: 'आत्ताच',
    slaMet: 'SLA पूर्ण',
    overduePrefix: 'विलंबित',
    leftSuffix: 'शिल्लक',
    statuses: {
      Open: 'खुले',
      'Human Review': 'मानवी तपासणी',
      'In Progress': 'प्रगतीपथावर',
      Escalated: 'वरिष्ठांकडे पाठवले',
      Resolved: 'निराकृत',
      RESOLVED: 'निराकृत',
      AI_AUTO_CLOSED: 'AI स्वयंचलित बंद',
      DISPUTED_REOPENED: 'आक्षेप (पुन्हा उघडले)',
      Disputed: 'वादग्रस्त',
    },
    priorities: {
      Critical: 'अत्यंत तातडीचे',
      High: 'उच्च',
      Medium: 'मध्यम',
      Low: 'कमी',
    },
    talukas: {
      Nanded: 'नांदेड',
      Ardhapur: 'अर्धापूर',
      Mudkhed: 'मुदखेड',
      Bhokar: 'भोकर',
      Umri: 'उमरी',
      Loha: 'लोहा',
      Kandhar: 'कंधार',
      Kinwat: 'किनवट',
      Mahur: 'माहूर',
      Hadgaon: 'हदगाव',
      Himayatnagar: 'हिमायतनगर',
      Biloli: 'बिलोली',
      Naigaon: 'नायगाव',
      Dharmabad: 'धर्माबाद',
      Degloor: 'देगलूर',
      Mukhed: 'मुखेड',
      'Shri Guru Gobind Singhji Institute of Engineering and Technology':
        'Shri Guru Gobind Singhji Institute of Engineering and Technology',
    },
    departments: {
      'Water Supply & Sanitation': 'पाणीपुरवठा व स्वच्छता',
      'Public Works & Roads': 'सार्वजनिक बांधकाम व रस्ते',
      'Electricity & Streetlights': 'विद्युत व पथदिवे',
      'Health & Hygiene': 'आरोग्य व स्वच्छता',
      'Revenue & Land Records': 'महसूल व भूमी अभिलेख',
      'Agriculture & Irrigation': 'कृषी व सिंचन',
    },
  },
  chatbot: {
    headerTitle: 'सुराज्य साथी (Surajya Sathi)',
    headerBadge: 'AI नागरी सहाय्यक',
    headerSubtitle: 'नांदेड जिल्हा नागरी बुद्धिमत्ता मार्गदर्शक · सत्यापित नोंदवही',
    resetBtnAria: 'नवीन संवाद सुरू करा',
    guardrailLabel: 'सत्यापित शासन सुरक्षा नियम:',
    guardrailText:
      'सुराज्य साथी कधीही बनावट तिकीट क्रमांक किंवा अप्रमाणित नियम तयार करत नाही. मराठी, हिंदी आणि इंग्रजी आवाज व मजकुरास समर्थन आणि संवेदनशील तक्रारींसाठी ओळख संरक्षण कवच उपलब्ध आहे.',
    greeting:
      'नमस्कार! मी **सुराज्य साथी**, नांदेड जिल्ह्यासाठी तुमचा AI नागरी सहाय्यक आहे. नवीन तक्रार नोंदवण्यासाठी, तक्रारीची स्थिती तपासण्यासाठी किंवा SLA व क्लोजर प्रमाणपत्राबद्दल माहिती मिळवण्यासाठी **मराठी, हिंदी किंवा इंग्रजीमध्ये** बोला किंवा टाइप करा.',
    sourceLedger: 'सत्यापित जिल्हा नोंदवही',
    sourceGemini: 'Gemini AI · प्रमाणित',
    inputPlaceholder: '{lang} मध्ये बोला किंवा लिहा — तक्रार नोंदवा, स्थिती तपासा किंवा प्रश्न विचारा…',
    voiceBtn: 'आवाज',
    stopVoiceBtn: 'थांबवा',
    uploadAudioAria: 'ऑडिओ रेकॉर्डिंग अपलोड करा',
    attachPhotoAria: 'समस्येचा फोटो जोडा',
    photoAttachedTag: 'फोटो जोडला',
    sendBtnAria: 'संदेश पाठवा',
    recordingBanner: '{lang} मध्ये ऐकत आहोत… पाठवण्यासाठी "थांबवा" दाबा.',
    thinkingLabel: 'नांदेड जिल्हा नोंदवही तपासत आहे…',
    micUnavailable: 'या ब्राउझरमध्ये मायक्रोफोन उपलब्ध नाही. खाली ऑडिओ फाइल अपलोड करा किंवा टाइप करा.',
    starterSubmitPrompt: 'वाझिराबाद प्रभाग १४, नांदेड येथे दोन दिवसांपासून पिण्याचे पाणी येत नाही',
    starterTrackPrompt: 'नांदेडमधील माझ्या सक्रिय तक्रारींची स्थिती दाखवा',
    starterInfoPrompt: 'ओळख संरक्षण (Identity Shield) कसे काम करते आणि क्लोजर प्रमाणपत्र कसे मिळते?',
    draftCardTitle: 'तक्रार मसुदा तयार — तपासून नोंदवा',
    draftCategory: 'प्रवर्ग',
    draftDepartment: 'विभाग',
    draftSla: 'SLA कालावधी',
    draftDaysSuffix: 'दिवस',
    draftTaluka: 'तालुका',
    draftLocality: 'प्रभाग / गाव / ठिकाण',
    draftUrgency: 'तातडीची पातळी',
    draftDescription: 'प्रमाणित तपशील',
    draftNameLabel: 'तुमचे नाव (ऐच्छिक)',
    draftPhoneLabel: 'मोबाईल क्रमांक (ऐच्छिक)',
    draftIdentityMaskedNotice: 'ओळख संरक्षण सक्रिय — नाव, मोबाईल आणि नेमके ठिकाण गोपनीय ठेवले जाईल.',
    draftConfirmSubmitBtn: 'पुष्टी करा व तक्रार नोंदवा',
    draftSubmitting: 'पाइपलाइन सुरू आहे…',
    draftFiledSuccess: 'तक्रार यशस्वीरित्या नोंदवली गेली:',
    draftFiledPolicy: 'धोरण:',
    draftViewInPortal: 'नागरिक पोर्टलमध्ये पहा',
    trackedResultsTitle: 'लाइव्ह तिकीट नोंदी',
    trackedNoMatch: 'सध्याच्या नोंदवहीत जुळणारी तक्रार सापडली नाही. कृपया तिकीट क्रमांक (उदा. SRJ-2026-1087) लिहा किंवा सर्व सक्रिय तक्रारी विचारा.',
    trackedOfficerLabel: 'अधिकारी:',
    trackedSlaLabel: 'SLA:',
    trackedCertBtn: 'क्लोजर प्रमाणपत्र',
    trackedConfirmBtn: 'निराकरण पुष्टी करा',
    trackedOpenPortalBtn: 'पोर्टलमध्ये उघडा',
    clickPhotoAria: 'कॅमेऱ्याने समस्येचा फोटो काढा',
    clickPhotoBtn: 'फोटो काढा',
    uploadPhotoBtn: 'फोटो अपलोड',
  },
  camera: {
    titleBefore: 'समस्येपूर्वीचा फोटो काढा',
    titleAfter: 'दुरुस्तीनंतरचा फोटो काढा',
    subtitle: 'Gemini कॉम्प्युटर व्हिजन तपासणीसाठी ठिकाणाचा स्पष्ट फोटो घ्या',
    switchCameraBtn: 'कॅमेरा बदला',
    captureBtn: 'फोटो काढा',
    retakeBtn: 'पुन्हा काढा',
    usePhotoBtn: 'हा फोटो वापरा',
    closeBtn: 'बंद करा',
    startingCamera: 'कॅमेरा सुरू होत आहे…',
    fallbackNotice:
      'ब्राउझरमधील थेट कॅमेरा उपलब्ध नाही किंवा परवानगी नाकारली आहे. खालील बटणावरून डिव्हाइस कॅमेरा उघडा किंवा गॅलरीतून फोटो निवडा.',
    openDeviceCamera: 'डिव्हाइस कॅमेरा उघडा',
    chooseGallery: 'गॅलरीतून निवडा',
    readyPreview: 'काढलेला फोटो पूर्वावलोकन',
  },
  locationPicker: {
    barLabel: 'अचूक ठिकाण पिनपॉइंट',
    detectGpsBtn: 'GPS शोधा',
    detectingGps: 'GPS घेत आहे…',
    pinpointBtn: 'नकाशावर पिन करा',
    standingGpsTag: 'सध्याचे GPS',
    manualPinTag: 'नकाशा पिन',
    defaultFallbackTag: 'डीफॉल्ट ठिकाण',
    outside16Hint: '16 नांदेड ठिकाणांबाहेर · तुमच्या सध्याच्या निर्देशांकांसह SGGSIE&T डीफॉल्ट सेट',
    outside16CoordsKept: '16 ठिकाणांबाहेर (सध्याचे/पिन निर्देशांक जतन)',
    gpsFallbackNotice:
      'थेट GPS निर्देशांक मिळू शकले नाहीत. डीफॉल्ट ठिकाण Shri Guru Gobind Singhji Institute of Engineering and Technology निवडले आहे.',
    modalTitle: 'तक्रारीचे अचूक ठिकाण पिनपॉइंट करा',
    modalSubtitle: 'नकाशावर कुठेही टॅप करा, पिन ड्रॅग करा किंवा तुमचे सध्याचे GPS निर्देशांक घ्या',
    useStandingGpsBtn: 'सध्याचे GPS वापरा',
    resetDefaultBtn: 'डीफॉल्ट (SGGSIE&T)',
    jumpLocationAria: 'नकाशा ठिकाणावर न्या',
    confirmPinBtn: 'अचूक ठिकाण निश्चित करा',
    coordinatesLabel: 'निर्देशांक',
  },
  policy: {
    kicker: 'HackFusion 4.0 · अणु-स्तरीय संस्करणीय धोरण इंजिन',
    title: 'पॉलिसी अपडेट लॅब',
    subtitle:
      'त्रुटी आल्यास सक्रिय आवृत्ती सुरक्षित ठेवून 4-टेबल CSV धोरण स्नॅपशॉट अणु-स्तरावर सत्यापित व सक्रिय करा, संवेदनशील नागरिकांची ओळख लपवा आणि उघड्या प्रकरणांचे थेट पुनर्मुल्यांकन करा.',
    refreshBtn: 'स्थिती रिफ्रेश करा',
    activeVersion: 'सक्रिय आवृत्ती',
    departments: 'विभाग',
    categories: 'श्रेण्या',
    localRules: 'स्थानिक नियम',
    fields: 'फील्ड्स',
    historicalRag: 'ऐतिहासिक RAG',
    untouched: 'अपरिवर्तित',
    syncNoticeFallback:
      'क्रॉस-डिव्हाइस सिंक अद्याप सक्रिय नाही. लॅपटॉप, फोन आणि इनकॉग्निटोमध्ये स्नॅपशॉट शेअर करण्यासाठी Supabase SQL Editor मध्ये public.policy_versions टेबल तयार करा.',
    uploaderTitle: 'स्नॅपशॉट अपलोडर',
    uploaderSubtitle:
      'सर्व 4 CSV फाइल्स एकत्र अपलोड करा (UTF-8 BOM, हेडर-मॅप्ड, अणु पडताळणी).',
    selectFourBtn: '4 CSV एकत्र निवडा',
    snapshotVersionLabel: 'स्नॅपशॉट आवृत्ती:',
    versionPlaceholder: 'आवृत्ती टॅग',
    hintDept: 'department_id, department_name (पर्यायी: service_scope, contact_email_demo, mock_webhook_id)',
    hintCat: 'डीफॉल्ट विभाग, sla_days, sensitive, identity_hiding, auto_resolution_allowed',
    hintRules: 'department_id, sla_days व require_review साठी तालुका ओव्हरराइड्स',
    hintFields: 'field_id, prompt, type, constraint',
    replayVerifiedTitle: 'आयडेम्पोटंट स्नॅपशॉट रिप्ले सत्यापित',
    activatedTitle: 'अणु स्नॅपशॉट सक्रिय झाला',
    rejectedTitlePrefix: 'आयात नाकारली — सक्रिय आवृत्ती',
    rejectedTitleSuffix: 'अपरिवर्तित',
    failingFile: 'अयशस्वी फाइल:',
    rowNum: 'ओळ #:',
    reason: 'कारण:',
    safeguardFoot:
      'policy_cases.csv, डुप्लिकेट की, तुटलेले FK व असुरक्षित ऑटो-रिझोल्यूशन रोखते.',
    validatingBtn: 'पडताळणी व सक्रियण…',
    activateBtn: 'स्नॅपशॉट सत्यापित व सक्रिय करा',
    inspectorKicker: 'थेट बाजू-बाजूने धोरण मूल्यमापन',
    inspectorTitle: 'केस इंस्पेक्टर · उघडे नांदेड C001 खड्डा प्रकरण',
    inspectorSubtitle:
      'आवृत्ती अपग्रेडमध्ये विभाग, मुदत तारीख, सुरक्षा नियम, डायनॅमिक फील्ड्स, evidence_mode व escalation_hours थेट ट्रॅक करते.',
    selectCaseAria: 'तपासणीसाठी तक्रार निवडा',
    nandedLiveOption: 'नांदेड C001 खड्डा (थेट)',
    statusWord: 'स्थिती:',
    submittedWord: 'सादर',
    colDimension: 'धोरण पैलू',
    colPrevious: 'मागील',
    colBeforePrefix: 'आधी',
    colCurrentPrefix: 'सध्या',
    rowDept: 'प्रभावी विभाग',
    rowDueDate: 'मुदत तारीख व SLA',
    rowHumanReview: 'मानवी पुनरावलोकन',
    rowIdentityMasking: 'ओळख लपवणे',
    rowMissingInvalid: 'गहाळ / अवैध फील्ड्स',
    rowEvidenceMode: 'evidence_mode',
    rowEscalationHours: 'escalation_hours',
    baselineInitial: 'बेसलाइन / प्रारंभिक',
    reviewRequired: 'पुनरावलोकन आवश्यक',
    autoDispatch: 'ऑटो-डिस्पॅच',
    humanReview: 'मानवी पुनरावलोकन',
    masked: 'लपवलेली',
    identityMasked: 'ओळख सुरक्षित',
    standard: 'सामान्य',
    complete: 'पूर्ण',
    completeValid: 'पूर्ण · वैध',
    missingWord: 'गहाळ:',
    invalidWord: 'अवैध:',
    enforcedWord: 'लागू',
    legacyWord: 'लिगसी',
    loadingEval: 'नांदेड C001 साठी प्रभावी धोरण लोड होत आहे…',
    reEvaluateBtn: 'नियम पुन्हा तपासा',
    answersPlaceholder: 'पर्यायी answers_json चाचणी: {"affected_sites": 12, "is_emergency": true}',
    reevalKicker: 'थेट पुनर्मुल्यांकन',
    reevalDemoDate: 'डेमो तारीख',
    reevalTitle: 'स्नॅपशॉट सक्रियतेपूर्वी विरुद्ध नंतर उघडी प्रकरणे',
    reevalOpen: 'उघडी:',
    reevalChanged: 'बदललेली:',
    reevalOverdue: 'थकीत:',
    reevalIntervention: 'हस्तक्षेप:',
    reevalEmpty: 'या सक्रियतेदरम्यान कोणत्याही उघड्या प्रकरणाचे पुनर्मुल्यांकन आवश्यक नव्हते.',
    colCaseSubmitted: 'प्रकरण / सादर',
    colDepartment: 'विभाग',
    colSlaDue: 'SLA व मुदत तारीख',
    colEscTier: 'escalation_hours / स्तर',
    logTitle: 'पॉलिसी आवृत्ती लॉग',
    tabVersionLog: 'आवृत्ती लॉग',
    colVersion: 'आवृत्ती',
    colTimestamp: 'वेळ',
    colOutcome: 'निकाल',
    colCounts: 'संख्या (विभाग / श्रेणी / नियम / फील्ड)',
    colIdempotency: 'वर्क-ऑर्डर आयडेम्पोटन्सी',
    colHashReject: 'हॅश / नकार तपशील',
    logEmpty: 'अद्याप कोणताही धोरण आयात प्रयत्न नोंदवला नाही.',
    currentTag: 'सध्याचे',
    zeroDupReplay: 'रिप्ले · 0 डुप्लिकेट वर्क ऑर्डर',
    zeroDup: '0 डुप्लिकेट वर्क ऑर्डर',
    localRulesEmpty: 'सक्रिय स्नॅपशॉटमध्ये कोणतेही local_rules.csv ओव्हरराइड्स नाहीत.',
    fieldsEmpty: 'सक्रिय स्नॅपशॉटमध्ये कोणतीही कस्टम फील्ड स्कीमा नाही.',
    dutyOfficerCol: 'ड्यूटी अधिकारी',
    protectedWord: 'संरक्षित',
    standardWord: 'सामान्य',
  },
};

const BUNDLES: Record<AppLanguage, TranslationBundle> = {
  English: EN_BUNDLE,
  'हिंदी': HI_BUNDLE,
  'मराठी': MR_BUNDLE,
};

interface LanguageContextValue {
  language: AppLanguage;
  setLanguage: (lang: AppLanguage) => void;
  t: TranslationBundle;
  translateStatus: (status: TicketStatus) => string;
  translatePriority: (priority: TicketPriority) => string;
  translateTaluka: (taluka: string) => string;
  translateDepartment: (dept: string) => string;
  formatRelativeLocalized: (iso: string) => string;
  formatSlaLocalized: (slaDeadline: string, status: TicketStatus) => {
    breached: boolean;
    label: string;
    hoursDelta: number;
  };
}

const LanguageContext = createContext<LanguageContextValue | null>(null);

export const LanguageProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [language, setLanguageState] = useState<AppLanguage>(() => {
    if (typeof window !== 'undefined') {
      const saved = window.localStorage.getItem('surajya-lang');
      if (saved === 'English' || saved === 'हिंदी' || saved === 'मराठी') {
        return saved;
      }
    }
    return 'English';
  });

  const setLanguage = (lang: AppLanguage) => {
    setLanguageState(lang);
    if (typeof window !== 'undefined') {
      window.localStorage.setItem('surajya-lang', lang);
    }
  };

  useEffect(() => {
    const meta = APP_LANGUAGES.find((l) => l.id === language);
    if (meta && typeof document !== 'undefined') {
      document.documentElement.lang = meta.htmlLang;
    }
  }, [language]);

  const t = BUNDLES[language];

  const translateStatus = (status: TicketStatus): string =>
    t.common.statuses[status] ?? status;

  const translatePriority = (priority: TicketPriority): string =>
    t.common.priorities[priority] ?? priority;

  const translateTaluka = (taluka: string): string =>
    t.common.talukas[taluka] ?? taluka;

  const translateDepartment = (dept: string): string =>
    t.common.departments[dept] ?? dept;

  const formatRelativeLocalized = (iso: string): string => {
    const diffMs = Date.now() - new Date(iso).getTime();
    const absMins = Math.round(Math.abs(diffMs) / 60_000);
    if (absMins < 1) return t.common.justNow;
    if (language === 'हिंदी') {
      if (absMins < 60) return diffMs >= 0 ? `${absMins} मि. पहले` : `${absMins} मि. में`;
      const hrs = Math.round((absMins / 60) * 10) / 10;
      if (hrs < 48) return diffMs >= 0 ? `${hrs} घं. पहले` : `${hrs} घं. में`;
      const days = Math.round(hrs / 24);
      return diffMs >= 0 ? `${days} दिन पहले` : `${days} दिन में`;
    }
    if (language === 'मराठी') {
      if (absMins < 60) return diffMs >= 0 ? `${absMins} मि. पूर्वी` : `${absMins} मि. मध्ये`;
      const hrs = Math.round((absMins / 60) * 10) / 10;
      if (hrs < 48) return diffMs >= 0 ? `${hrs} ता. पूर्वी` : `${hrs} ता. मध्ये`;
      const days = Math.round(hrs / 24);
      return diffMs >= 0 ? `${days} दि. पूर्वी` : `${days} दि. मध्ये`;
    }
    if (absMins < 60) return diffMs >= 0 ? `${absMins}m ago` : `in ${absMins}m`;
    const hrs = Math.round((absMins / 60) * 10) / 10;
    if (hrs < 48) return diffMs >= 0 ? `${hrs}h ago` : `in ${hrs}h`;
    const days = Math.round(hrs / 24);
    return diffMs >= 0 ? `${days}d ago` : `in ${days}d`;
  };

  const formatSlaLocalized = (
    slaDeadline: string,
    status: TicketStatus
  ): { breached: boolean; label: string; hoursDelta: number } => {
    if (status === 'Resolved' || status === 'RESOLVED' || status === 'AI_AUTO_CLOSED') {
      return { breached: false, label: t.common.slaMet, hoursDelta: 0 };
    }
    const diffMs = new Date(slaDeadline).getTime() - Date.now();
    const hoursDelta = Math.round((diffMs / 3600_000) * 10) / 10;
    const hUnit = language === 'हिंदी' ? 'घं.' : language === 'मराठी' ? 'ता.' : 'h';
    if (diffMs < 0) {
      return {
        breached: true,
        label: `${t.common.overduePrefix} ${Math.abs(hoursDelta)}${hUnit}`,
        hoursDelta,
      };
    }
    return {
      breached: false,
      label: `${hoursDelta}${hUnit} ${t.common.leftSuffix}`,
      hoursDelta,
    };
  };

  return (
    <LanguageContext.Provider
      value={{
        language,
        setLanguage,
        t,
        translateStatus,
        translatePriority,
        translateTaluka,
        translateDepartment,
        formatRelativeLocalized,
        formatSlaLocalized,
      }}
    >
      {children}
    </LanguageContext.Provider>
  );
};

export function useLanguage(): LanguageContextValue {
  const ctx = useContext(LanguageContext);
  if (!ctx) {
    throw new Error('useLanguage must be used within a LanguageProvider');
  }
  return ctx;
}
