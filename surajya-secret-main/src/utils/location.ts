import {
  DEFAULT_LOCATION_NAME,
  PRELOADED_16_TALUKAS,
  type Preloaded16TalukaName,
  type TalukaName,
} from '../types.ts';

export const DEFAULT_LOCATION_COORDS = {
  lat: 19.1128,
  lng: 77.293,
} as const;

export const PRELOADED_16_TALUKA_COORDS: Record<
  Preloaded16TalukaName,
  { lat: number; lng: number; radiusKm: number }
> = {
  Nanded: { lat: 19.1383, lng: 77.321, radiusKm: 13 },
  Ardhapur: { lat: 19.285, lng: 77.386, radiusKm: 12 },
  Mudkhed: { lat: 19.1667, lng: 77.5267, radiusKm: 11 },
  Bhokar: { lat: 19.225, lng: 77.69, radiusKm: 13 },
  Umri: { lat: 19.045, lng: 77.72, radiusKm: 12 },
  Loha: { lat: 18.96, lng: 77.1167, radiusKm: 14 },
  Kandhar: { lat: 18.8833, lng: 77.26, radiusKm: 14 },
  Kinwat: { lat: 19.6333, lng: 78.2, radiusKm: 18 },
  Mahur: { lat: 19.8333, lng: 77.9167, radiusKm: 14 },
  Hadgaon: { lat: 19.4833, lng: 77.6667, radiusKm: 15 },
  Himayatnagar: { lat: 19.4333, lng: 77.9333, radiusKm: 13 },
  Biloli: { lat: 18.7667, lng: 77.7333, radiusKm: 13 },
  Naigaon: { lat: 18.8667, lng: 77.5167, radiusKm: 12 },
  Dharmabad: { lat: 18.9, lng: 77.88, radiusKm: 11 },
  Degloor: { lat: 18.55, lng: 77.5833, radiusKm: 14 },
  Mukhed: { lat: 18.7, lng: 77.3667, radiusKm: 15 },
};

export function isValidLatLng(lat: unknown, lng: unknown): boolean {
  return (
    typeof lat === 'number' &&
    typeof lng === 'number' &&
    Number.isFinite(lat) &&
    Number.isFinite(lng) &&
    lat >= -90 &&
    lat <= 90 &&
    lng >= -180 &&
    lng <= 180
  );
}

export function haversineDistanceKm(
  lat1: number,
  lng1: number,
  lat2: number,
  lng2: number
): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const R = 6371;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) *
      Math.cos(toRad(lat2)) *
      Math.sin(dLng / 2) *
      Math.sin(dLng / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return R * c;
}

export function getCoordsForLocation(locationName: TalukaName): {
  lat: number;
  lng: number;
} {
  if (locationName === DEFAULT_LOCATION_NAME) {
    return { ...DEFAULT_LOCATION_COORDS };
  }
  const match = PRELOADED_16_TALUKA_COORDS[locationName as Preloaded16TalukaName];
  if (match) {
    return { lat: match.lat, lng: match.lng };
  }
  return { ...DEFAULT_LOCATION_COORDS };
}

/**
 * Resolves a standing or pinned coordinate pair against the 16 pre-loaded locations
 * plus Shri Guru Gobind Singhji Institute of Engineering and Technology.
 * - Always returns the exact standing/pinned coordinates (lat, lng).
 * - If right on campus (<= 2 km of SGGSIE&T), returns DEFAULT_LOCATION_NAME.
 * - If within one of the 16 pre-loaded location zones, returns the closest taluka.
 * - If outside all 16 pre-loaded locations, defaults the location label to
 *   "Shri Guru Gobind Singhji Institute of Engineering and Technology" while
 *   preserving the exact standing coordinates!
 */
export function resolveLocationFromCoordinates(
  lat: number,
  lng: number
): {
  taluka: TalukaName;
  lat: number;
  lng: number;
  matchedPreloaded16: boolean;
  matchedCampus: boolean;
} {
  const exactLat = Number(lat.toFixed(6));
  const exactLng = Number(lng.toFixed(6));

  const campusDist = haversineDistanceKm(
    exactLat,
    exactLng,
    DEFAULT_LOCATION_COORDS.lat,
    DEFAULT_LOCATION_COORDS.lng
  );
  if (campusDist <= 2.0) {
    return {
      taluka: DEFAULT_LOCATION_NAME,
      lat: exactLat,
      lng: exactLng,
      matchedPreloaded16: false,
      matchedCampus: true,
    };
  }

  let closestTaluka: Preloaded16TalukaName | null = null;
  let closestDistance = Infinity;

  for (const name of PRELOADED_16_TALUKAS) {
    const target = PRELOADED_16_TALUKA_COORDS[name];
    const dist = haversineDistanceKm(exactLat, exactLng, target.lat, target.lng);
    if (dist <= target.radiusKm && dist < closestDistance) {
      closestDistance = dist;
      closestTaluka = name;
    }
  }

  if (closestTaluka) {
    return {
      taluka: closestTaluka,
      lat: exactLat,
      lng: exactLng,
      matchedPreloaded16: true,
      matchedCampus: false,
    };
  }

  return {
    taluka: DEFAULT_LOCATION_NAME,
    lat: exactLat,
    lng: exactLng,
    matchedPreloaded16: false,
    matchedCampus: false,
  };
}

export function formatCoordinates(lat: number, lng: number): string {
  const latDir = lat >= 0 ? 'N' : 'S';
  const lngDir = lng >= 0 ? 'E' : 'W';
  return `${Math.abs(lat).toFixed(5)}° ${latDir}, ${Math.abs(lng).toFixed(5)}° ${lngDir}`;
}
