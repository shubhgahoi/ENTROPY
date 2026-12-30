import { type GrievanceTicket } from '../types.ts';

export type MapHotspotKind = 'RECURRING_HOTSPOT' | 'SAME_INCIDENT_CLUSTER';

export interface MapHotspotOverlay {
  id: string;
  kind: MapHotspotKind;
  title: string;
  locality: string;
  category: string;
  lat: number;
  lng: number;
  radiusMeters: number;
  reportCount: number;
  deduplicatedCount: number;
  windowLabel: string;
  caseIds: string[];
  proposedRootCause: string;
  uncertaintyNote: string;
}

export interface UnstackedTicketCoordinate {
  lat: number;
  lng: number;
  wasSpread: boolean;
  spreadReason: string | null;
}

const NANDED_FALLBACK_LAT = 19.1383;
const NANDED_FALLBACK_LNG = 77.321;

// Known Nanded localities around the city center for realistic separation of fallback pins
const KNOWN_LOCALITY_COORDS: Array<{ match: RegExp; label: string; lat: number; lng: number }> = [
  { match: /vazirabad|wazirabad/i, label: 'Vazirabad', lat: 19.1525, lng: 77.3135 },
  { match: /vishnupuri/i, label: 'Vishnupuri', lat: 19.1155, lng: 77.2925 },
  { match: /sggs|hostel|institute|campus/i, label: 'SGGS Hostel / Campus', lat: 19.1128, lng: 77.2975 },
  { match: /college\s*road|shivaji\s*nagar/i, label: 'College Road', lat: 19.1605, lng: 77.3268 },
  { match: /degloor\s*naka/i, label: 'Degloor Naka', lat: 19.1292, lng: 77.3342 },
  { match: /taroda/i, label: 'Taroda', lat: 19.1745, lng: 77.3095 },
  { match: /cidco/i, label: 'CIDCO', lat: 19.1235, lng: 77.3455 },
  { match: /workshop/i, label: 'Workshop Corner', lat: 19.1658, lng: 77.3012 },
  { match: /gokul\s*nagar|subhash\s*chowk/i, label: 'Gokul Nagar', lat: 19.1462, lng: 77.3375 },
  { match: /midc|industrial/i, label: 'MIDC Area', lat: 19.1255, lng: 77.2845 },
];

function stableHash(str: string): number {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return Math.abs(h >>> 0);
}

function isNearFallback(lat: number, lng: number): boolean {
  return (
    !Number.isFinite(lat) ||
    !Number.isFinite(lng) ||
    (Math.abs(lat - NANDED_FALLBACK_LAT) < 0.0006 && Math.abs(lng - NANDED_FALLBACK_LNG) < 0.0006)
  );
}

/**
 * Computes deterministic, unstacked display coordinates for every ticket on the map
 * without mutating database records or exposing masked citizen locations.
 */
export function computeUnstackedTicketCoords(
  tickets: GrievanceTicket[],
  talukas: Record<string, { lat: number; lng: number }>
): Record<string, UnstackedTicketCoordinate> {
  // Pass 1: Assign base display coordinates (masked -> taluka center; known fallback localities -> distinct neighborhood)
  const prelim = new Map<
    string,
    { lat: number; lng: number; isMasked: boolean; reason: string | null; key: string }
  >();

  for (const tk of tickets) {
    const isMasked = Boolean(tk.identityMasked || tk.sensitiveFlag);
    const meta = talukas[tk.taluka];

    if (isMasked && meta) {
      prelim.set(tk.id, {
        lat: meta.lat,
        lng: meta.lng,
        isMasked: true,
        reason: 'Privacy-masked zone',
        key: `MASKED:${meta.lat.toFixed(4)},${meta.lng.toFixed(4)}`,
      });
      continue;
    }

    let baseLat = Number.isFinite(tk.lat) ? tk.lat : meta?.lat ?? NANDED_FALLBACK_LAT;
    let baseLng = Number.isFinite(tk.lng) ? tk.lng : meta?.lng ?? NANDED_FALLBACK_LNG;
    let reason: string | null = null;

    if (isNearFallback(baseLat, baseLng)) {
      const searchText = `${tk.wardOrVillage || ''} ${tk.title || ''}`;
      const matched = KNOWN_LOCALITY_COORDS.find((loc) => loc.match.test(searchText));
      if (matched) {
        baseLat = matched.lat;
        baseLng = matched.lng;
        reason = `Mapped locality (${matched.label})`;
      }
    }

    prelim.set(tk.id, {
      lat: baseLat,
      lng: baseLng,
      isMasked: false,
      reason,
      key: `${baseLat.toFixed(4)},${baseLng.toFixed(4)}`,
    });
  }

  // Pass 2: Group identical rounded coordinates so any stacked pins spread out deterministically
  const buckets = new Map<string, string[]>();
  for (const [id, info] of prelim.entries()) {
    const list = buckets.get(info.key) ?? [];
    list.push(id);
    buckets.set(info.key, list);
  }

  const output: Record<string, UnstackedTicketCoordinate> = {};
  const goldenAngle = 2.399963229728653; // ~137.5° golden angle for even non-overlapping distribution

  for (const ids of buckets.values()) {
    // Sort deterministically so pin positions never jump across renders
    ids.sort();
    const needsSpread = ids.length >= 2;

    ids.forEach((id, idx) => {
      const info = prelim.get(id)!;
      if (!needsSpread) {
        output[id] = {
          lat: info.lat,
          lng: info.lng,
          wasSpread: Boolean(info.reason),
          spreadReason: info.reason,
        };
        return;
      }

      // Deterministic offset roughly ±0.008 to ±0.025 deg for normal pins; tighter privacy jitter for masked pins
      const h = stableHash(id);
      const angle = idx * goldenAngle + ((h % 360) * Math.PI) / 1800;
      const frac = ids.length > 1 ? idx / Math.max(1, ids.length - 1) : 0;
      const radiusDeg = info.isMasked
        ? 0.007 + frac * 0.006
        : 0.009 + frac * 0.015; // ~1.0 km to ~2.6 km visible spread on district/city zoom

      const dLat = Math.sin(angle) * radiusDeg;
      const dLng = Math.cos(angle) * radiusDeg * 1.06; // adjust slightly for Nanded latitude

      output[id] = {
        lat: Number((info.lat + dLat).toFixed(6)),
        lng: Number((info.lng + dLng).toFixed(6)),
        wasSpread: true,
        spreadReason: info.isMasked
          ? 'Privacy-zone spread (exact location hidden)'
          : `Unstacked from shared fallback coord (${ids.length} cases)`,
      };
    });
  }

  return output;
}

/**
 * Shared Extension 06 Hotspot overlays for Leaflet rendering.
 * Combines the canonical Extension 06 demo findings (Vazirabad recurring vs same-incident cluster)
 * with any live locality + category groupings from active tickets.
 */
export function buildMapHotspotOverlays(
  tickets: GrievanceTicket[],
  talukas: Record<string, { lat: number; lng: number }>
): MapHotspotOverlay[] {
  const overlays: MapHotspotOverlay[] = [
    {
      id: 'EXT06-RECURRING-VAZIRABAD',
      kind: 'RECURRING_HOTSPOT',
      title: 'Recurring Pipeline Hotspot',
      locality: 'Vazirabad Ward 14, Nanded',
      category: 'C003 — Water Pipeline Leak',
      lat: 19.1538,
      lng: 77.3142,
      radiusMeters: 920,
      reportCount: 3,
      deduplicatedCount: 3,
      windowLabel: '6-month span (Jun · Sep · Dec 2026)',
      caseIds: ['H-2026-118', 'H-2026-309', 'SRJ-2026-401'],
      proposedRootCause:
        'Fatigued/corroded feeder pipe segment or pressure-surge stress along 120m Lane 3 corridor.',
      uncertaintyNote:
        'Correlation only — pressure test & excavation inspection required before replacement.',
    },
    {
      id: 'EXT06-CLUSTER-COLLEGE',
      kind: 'SAME_INCIDENT_CLUSTER',
      title: 'Same-Incident Burst Cluster',
      locality: 'College Road / Gokul Nagar, Nanded',
      category: 'C003 — Water Main Joint Leak',
      lat: 19.1462,
      lng: 77.3375,
      radiusMeters: 700,
      reportCount: 3,
      deduplicatedCount: 1,
      windowLabel: '14-hour burst window (≤ 48h)',
      caseIds: ['SRJ-2026-401', 'SRJ-2026-402', 'SRJ-2026-403'],
      proposedRootCause: 'Single burst event reported by 3 nearby citizens (deduplicated to 1 work order).',
      uncertaintyNote: 'Merged automatically to prevent duplicate field dispatches.',
    },
  ];

  // Add live hotspot overlays detected directly from tickets (when >= 2 share taluka + category)
  const grouped = new Map<string, GrievanceTicket[]>();
  for (const tk of tickets) {
    const key = `${tk.taluka}::${tk.categoryId || String(tk.department)}`;
    const list = grouped.get(key) ?? [];
    list.push(tk);
    grouped.set(key, list);
  }

  for (const [key, list] of grouped.entries()) {
    if (list.length < 2) continue;
    const sample = list[0];
    const times = list.map((t) => Date.parse(t.createdAt)).filter(Number.isFinite);
    const spanHours =
      times.length >= 2 ? Math.round((Math.max(...times) - Math.min(...times)) / 3600000) : 0;
    const isRecurring = spanHours > 48;

    const meta = talukas[sample.taluka];
    const baseLat =
      !sample.identityMasked && !sample.sensitiveFlag && Number.isFinite(sample.lat)
        ? sample.lat
        : meta?.lat ?? NANDED_FALLBACK_LAT;
    const baseLng =
      !sample.identityMasked && !sample.sensitiveFlag && Number.isFinite(sample.lng)
        ? sample.lng
        : meta?.lng ?? NANDED_FALLBACK_LNG;

    // Slight offset so live overlay doesn't cover canonical Vazirabad/College Road demo rings
    const h = stableHash(key);
    const lat = isNearFallback(baseLat, baseLng)
      ? 19.1292 + (((h % 7) - 3) * 0.004)
      : baseLat;
    const lng = isNearFallback(baseLat, baseLng)
      ? 77.3195 + ((((h >> 3) % 7) - 3) * 0.004)
      : baseLng;

    overlays.push({
      id: `LIVE-${stableHash(key).toString(36).toUpperCase()}`,
      kind: isRecurring ? 'RECURRING_HOTSPOT' : 'SAME_INCIDENT_CLUSTER',
      title: isRecurring
        ? `Live Recurring Hotspot (${sample.taluka})`
        : `Live Same-Incident Cluster (${sample.taluka})`,
      locality: sample.taluka,
      category: sample.categoryId || String(sample.department),
      lat,
      lng,
      radiusMeters: isRecurring ? 880 : 620,
      reportCount: list.length,
      deduplicatedCount: isRecurring ? list.length : 1,
      windowLabel: isRecurring ? `${Math.max(3, Math.round(spanHours / 24))}d span (> 48h)` : `${spanHours}h span (≤ 48h)`,
      caseIds: list.slice(0, 5).map((t) => t.id),
      proposedRootCause: isRecurring
        ? `Repeated ${sample.department} issues in ${sample.taluka} — preventive inspection recommended.`
        : `Multiple reports within 48h in ${sample.taluka} — deduplicated as 1 incident.`,
      uncertaintyNote: isRecurring
        ? 'Requires field inspection to verify underlying structural cause.'
        : 'Short-window burst deduplicated for dispatch efficiency.',
    });
  }

  return overlays;
}
