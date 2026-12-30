export type VerificationBucket = 'MATCHED' | 'SUSPICIOUS' | 'UNCERTAIN';

export interface FieldVerificationInput {
  beforeDataUrl: string | null;
  afterDataUrl: string | null;
  beforeTimestamp: string;
  afterTimestamp: string;
  beforeLocation: string;
  afterLocation: string;
  officerNote?: string;
}

export interface FieldVerificationReport {
  bucket: VerificationBucket;
  headline: string;
  explanation: string;
  reasons: string[];
  beforeHash: string | null;
  afterHash: string | null;
  exactDuplicateHash: boolean;
  perceptualDistance: number | null;
  locationDistanceMeters: number | null;
  timeDeltaMinutes: number | null;
  requiresHumanReviewer: true;
  aiCanAutoVerify: false;
  accusesOfCheating: false;
  evaluatedAt: string;
}

function fnv1aHex(str: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(16).padStart(8, '0');
}

export async function computeContentHash(dataUrl: string | null): Promise<string | null> {
  if (!dataUrl) return null;
  const trimmed = dataUrl.trim();
  if (!trimmed) return null;
  try {
    if (typeof crypto !== 'undefined' && crypto.subtle && typeof TextEncoder !== 'undefined') {
      const encoded = new TextEncoder().encode(trimmed);
      const digest = await crypto.subtle.digest('SHA-256', encoded);
      return Array.from(new Uint8Array(digest))
        .slice(0, 8)
        .map((b) => b.toString(16).padStart(2, '0'))
        .join('');
    }
  } catch {
    // Fallback below
  }
  return `${fnv1aHex(trimmed)}${fnv1aHex(trimmed.split('').reverse().join(''))}`;
}

export function computeDeterministicIdempotencyKey(parts: {
  description: string;
  taluka: string;
  category?: string;
  dateBucket?: string;
}): string {
  const norm = [
    parts.description.trim().toLowerCase().replace(/\s+/g, ' '),
    parts.taluka.trim().toLowerCase(),
    (parts.category || 'general').trim().toLowerCase(),
    parts.dateBucket || new Date().toISOString().slice(0, 10),
  ].join('|');
  return `IDEMP-${fnv1aHex(norm)}-${fnv1aHex(`v1:${norm}`)}`.toUpperCase();
}

export function parseLatLng(raw: string): { lat: number; lng: number } | null {
  const cleaned = raw.trim();
  if (!cleaned) return null;
  const parts = cleaned.split(/[,\s]+/).map(Number);
  if (parts.length < 2 || !Number.isFinite(parts[0]) || !Number.isFinite(parts[1])) {
    return null;
  }
  const [lat, lng] = parts;
  if (Math.abs(lat) > 90 || Math.abs(lng) > 180) return null;
  return { lat, lng };
}

export function haversineMeters(
  a: { lat: number; lng: number },
  b: { lat: number; lng: number }
): number {
  const R = 6371000;
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const x =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(a.lat)) *
      Math.cos(toRad(b.lat)) *
      Math.sin(dLng / 2) *
      Math.sin(dLng / 2);
  return Math.round(R * 2 * Math.atan2(Math.sqrt(x), Math.sqrt(1 - x)));
}

async function computeAverageHash(dataUrl: string): Promise<string | null> {
  if (typeof document === 'undefined' || typeof Image === 'undefined') return null;
  return new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    const timer = window.setTimeout(() => resolve(null), 1500);
    img.onload = () => {
      window.clearTimeout(timer);
      try {
        const size = 8;
        const canvas = document.createElement('canvas');
        canvas.width = size;
        canvas.height = size;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          resolve(null);
          return;
        }
        ctx.drawImage(img, 0, 0, size, size);
        const data = ctx.getImageData(0, 0, size, size).data;
        const grays: number[] = [];
        for (let i = 0; i < data.length; i += 4) {
          grays.push(0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2]);
        }
        const avg = grays.reduce((acc, v) => acc + v, 0) / grays.length;
        resolve(grays.map((g) => (g >= avg ? '1' : '0')).join(''));
      } catch {
        resolve(null);
      }
    };
    img.onerror = () => {
      window.clearTimeout(timer);
      resolve(null);
    };
    img.src = dataUrl;
  });
}

function hammingDistance(a: string, b: string): number {
  const len = Math.min(a.length, b.length);
  let dist = 0;
  for (let i = 0; i < len; i++) {
    if (a[i] !== b[i]) dist++;
  }
  return dist;
}

export function evaluateFieldVerificationSync(params: {
  beforeHash: string | null;
  afterHash: string | null;
  perceptualDistance: number | null;
  beforeTimestamp: string;
  afterTimestamp: string;
  beforeLocation: string;
  afterLocation: string;
}): FieldVerificationReport {
  const suspiciousReasons: string[] = [];
  const uncertainReasons: string[] = [];

  if (!params.beforeHash || !params.afterHash) {
    uncertainReasons.push('Before or After photo is missing — please attach both images.');
  }

  const exactDuplicateHash = Boolean(
    params.beforeHash && params.afterHash && params.beforeHash === params.afterHash
  );
  if (exactDuplicateHash) {
    suspiciousReasons.push(
      `Identical image hash detected (${params.beforeHash}) — same photo reused for Before and After.`
    );
  } else if (params.perceptualDistance !== null && params.perceptualDistance <= 3) {
    suspiciousReasons.push(
      `Near-duplicate visual fingerprint (Hamming distance ${params.perceptualDistance}/64) — possible cropped or re-saved reuse.`
    );
  }

  let locationDistanceMeters: number | null = null;
  const beforeCoords = parseLatLng(params.beforeLocation);
  const afterCoords = parseLatLng(params.afterLocation);
  if (!beforeCoords || !afterCoords) {
    uncertainReasons.push('Missing or incomplete GPS location — more location evidence requested.');
  } else {
    locationDistanceMeters = haversineMeters(beforeCoords, afterCoords);
    if (locationDistanceMeters > 500) {
      suspiciousReasons.push(
        `Location mismatch: After photo is ${locationDistanceMeters}m away from Before location (> 500m threshold).`
      );
    }
  }

  let timeDeltaMinutes: number | null = null;
  const beforeMs = params.beforeTimestamp ? Date.parse(params.beforeTimestamp) : NaN;
  const afterMs = params.afterTimestamp ? Date.parse(params.afterTimestamp) : NaN;
  if (!Number.isFinite(beforeMs) || !Number.isFinite(afterMs)) {
    uncertainReasons.push(
      'Missing timestamp on Before/After evidence — please upload dated photo metadata or field log.'
    );
  } else {
    timeDeltaMinutes = Math.round((afterMs - beforeMs) / 60000);
    if (timeDeltaMinutes < 0) {
      suspiciousReasons.push(
        `After timestamp is ${Math.abs(timeDeltaMinutes)} min earlier than Before timestamp.`
      );
    } else if (timeDeltaMinutes === 0 && !exactDuplicateHash) {
      uncertainReasons.push(
        'Before and After timestamps are identical (0 min apart) — confirm capture sequence.'
      );
    }
  }

  let bucket: VerificationBucket = 'MATCHED';
  let headline = 'Matched — Consistent Evidence (Awaiting Human Reviewer)';
  let explanation =
    'Before/After hashes differ, timestamps move forward, and GPS coordinates align within tolerance. AI never auto-verifies repairs; route to a Human Reviewer for final sign-off.';
  let reasons = [
    'Distinct image content hashes & visual change detected.',
    locationDistanceMeters !== null
      ? `GPS delta ${locationDistanceMeters}m (within 500m tolerance).`
      : 'GPS check complete.',
    timeDeltaMinutes !== null
      ? `Elapsed repair time: ${timeDeltaMinutes} min.`
      : 'Timestamp sequence valid.',
  ];

  if (suspiciousReasons.length > 0) {
    bucket = 'SUSPICIOUS';
    headline = 'Suspicious — Escalated to Human Reviewer';
    explanation =
      'Duplicate/reused image hash or mismatched location/timestamp detected. Automated verification is blocked and the case is routed to a Human Reviewer.';
    reasons = suspiciousReasons;
  } else if (uncertainReasons.length > 0) {
    bucket = 'UNCERTAIN';
    headline = 'Uncertain — Additional Evidence Requested (No Accusation)';
    explanation =
      'Evidence metadata is incomplete or unclear. This does NOT accuse the officer of cheating — please request clearer photos/timestamps and let a Human Reviewer decide.';
    reasons = uncertainReasons;
  }

  return {
    bucket,
    headline,
    explanation,
    reasons,
    beforeHash: params.beforeHash,
    afterHash: params.afterHash,
    exactDuplicateHash,
    perceptualDistance: params.perceptualDistance,
    locationDistanceMeters,
    timeDeltaMinutes,
    requiresHumanReviewer: true,
    aiCanAutoVerify: false,
    accusesOfCheating: false,
    evaluatedAt: new Date().toISOString(),
  };
}

export async function analyzeFieldVerification(
  input: FieldVerificationInput
): Promise<FieldVerificationReport> {
  const [beforeHash, afterHash, beforeAHash, afterAHash] = await Promise.all([
    computeContentHash(input.beforeDataUrl),
    computeContentHash(input.afterDataUrl),
    input.beforeDataUrl ? computeAverageHash(input.beforeDataUrl) : Promise.resolve(null),
    input.afterDataUrl ? computeAverageHash(input.afterDataUrl) : Promise.resolve(null),
  ]);

  const perceptualDistance =
    beforeAHash && afterAHash ? hammingDistance(beforeAHash, afterAHash) : null;

  return evaluateFieldVerificationSync({
    beforeHash,
    afterHash,
    perceptualDistance,
    beforeTimestamp: input.beforeTimestamp,
    afterTimestamp: input.afterTimestamp,
    beforeLocation: input.beforeLocation,
    afterLocation: input.afterLocation,
  });
}

function svgToDataUrl(svg: string): string {
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg.trim())}`;
}

export const DEMO_BEFORE_POTHOLE_IMG = svgToDataUrl(`
<svg xmlns="http://www.w3.org/2000/svg" width="480" height="300" viewBox="0 0 480 300">
  <rect width="480" height="300" fill="#1e242b"/>
  <rect y="110" width="480" height="190" fill="#3a3f46"/>
  <rect y="198" width="60" height="10" fill="#e5c158" opacity="0.65"/>
  <rect x="120" y="198" width="60" height="10" fill="#e5c158" opacity="0.65"/>
  <rect x="300" y="198" width="60" height="10" fill="#e5c158" opacity="0.65"/>
  <ellipse cx="240" cy="208" rx="92" ry="42" fill="#141619" stroke="#7c5a44" stroke-width="5"/>
  <ellipse cx="240" cy="212" rx="64" ry="26" fill="#2c495d" opacity="0.88"/>
  <circle cx="215" cy="204" r="7" fill="#525a63"/>
  <circle cx="268" cy="216" r="9" fill="#464d55"/>
  <rect x="18" y="18" width="146" height="30" rx="8" fill="#a63a24"/>
  <text x="91" y="38" fill="#ffffff" font-family="monospace" font-size="13" font-weight="bold" text-anchor="middle">BEFORE · DAMAGE</text>
  <text x="20" y="280" fill="#e2e8f0" font-family="monospace" font-size="11">Nanded · Vazirabad Ward 14</text>
</svg>
`);

export const DEMO_AFTER_REPAIRED_IMG = svgToDataUrl(`
<svg xmlns="http://www.w3.org/2000/svg" width="480" height="300" viewBox="0 0 480 300">
  <rect width="480" height="300" fill="#183229"/>
  <rect y="110" width="480" height="190" fill="#2e353d"/>
  <rect y="198" width="60" height="10" fill="#f5d76e" opacity="0.88"/>
  <rect x="120" y="198" width="60" height="10" fill="#f5d76e" opacity="0.88"/>
  <rect x="240" y="198" width="60" height="10" fill="#f5d76e" opacity="0.88"/>
  <rect x="360" y="198" width="60" height="10" fill="#f5d76e" opacity="0.88"/>
  <ellipse cx="240" cy="208" rx="92" ry="42" fill="#20252b" stroke="#6ee7b7" stroke-width="3" stroke-dasharray="6 4"/>
  <text x="240" y="213" fill="#6ee7b7" font-family="monospace" font-size="12" text-anchor="middle">RESURFACED ASPHALT</text>
  <rect x="18" y="18" width="146" height="30" rx="8" fill="#16794c"/>
  <text x="91" y="38" fill="#ffffff" font-family="monospace" font-size="13" font-weight="bold" text-anchor="middle">AFTER · PATCHED</text>
  <text x="20" y="280" fill="#d1fae5" font-family="monospace" font-size="11">Nanded · Vazirabad Ward 14 (+18m GPS)</text>
</svg>
`);
