import { useCallback, useEffect, useState } from 'react';
import { DEFAULT_LOCATION_NAME, type TalukaName } from '../types.ts';
import {
  DEFAULT_LOCATION_COORDS,
  getCoordsForLocation,
  resolveLocationFromCoordinates,
} from '../utils/location.ts';

export type LocationSource = 'gps' | 'pin' | 'default';
export type GpsFetchState = 'idle' | 'fetching' | 'ready' | 'fallback';
export type LocationResolutionHint =
  | 'default_fallback'
  | 'gps_campus'
  | 'gps_matched_16'
  | 'gps_outside_16'
  | 'pin_campus'
  | 'pin_matched_16'
  | 'pin_outside_16';

export interface PinnedLocationState {
  activated: boolean;
  taluka: TalukaName;
  lat: number;
  lng: number;
  source: LocationSource;
  gpsState: GpsFetchState;
  hint: LocationResolutionHint;
}

export function useStandingLocation(autoFetchOnMount = false) {
  const [location, setLocation] = useState<PinnedLocationState>({
    activated: false,
    taluka: DEFAULT_LOCATION_NAME,
    lat: DEFAULT_LOCATION_COORDS.lat,
    lng: DEFAULT_LOCATION_COORDS.lng,
    source: 'default',
    gpsState: 'idle',
    hint: 'default_fallback',
  });

  const fetchStandingGps = useCallback(() => {
    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      setLocation({
        activated: true,
        taluka: DEFAULT_LOCATION_NAME,
        lat: DEFAULT_LOCATION_COORDS.lat,
        lng: DEFAULT_LOCATION_COORDS.lng,
        source: 'default',
        gpsState: 'fallback',
        hint: 'default_fallback',
      });
      return;
    }

    setLocation((prev) => ({ ...prev, gpsState: 'fetching' }));

    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const resolved = resolveLocationFromCoordinates(
          pos.coords.latitude,
          pos.coords.longitude
        );
        const hint: LocationResolutionHint = resolved.matchedCampus
          ? 'gps_campus'
          : resolved.matchedPreloaded16
          ? 'gps_matched_16'
          : 'gps_outside_16';

        setLocation({
          activated: true,
          taluka: resolved.taluka,
          lat: resolved.lat,
          lng: resolved.lng,
          source: 'gps',
          gpsState: 'ready',
          hint,
        });
      },
      () => {
        setLocation((prev) => {
          // If the user already manually placed a pin, keep their pin; otherwise default strictly to SGGSIE&T
          if (prev.source === 'pin') {
            return { ...prev, activated: true, gpsState: 'fallback' };
          }
          return {
            activated: true,
            taluka: DEFAULT_LOCATION_NAME,
            lat: DEFAULT_LOCATION_COORDS.lat,
            lng: DEFAULT_LOCATION_COORDS.lng,
            source: 'default',
            gpsState: 'fallback',
            hint: 'default_fallback',
          };
        });
      },
      {
        enableHighAccuracy: true,
        timeout: 7000,
        maximumAge: 30_000,
      }
    );
  }, []);

  useEffect(() => {
    if (autoFetchOnMount) {
      fetchStandingGps();
    }
  }, [autoFetchOnMount, fetchStandingGps]);

  const applyManualPin = useCallback((lat: number, lng: number) => {
    const resolved = resolveLocationFromCoordinates(lat, lng);
    const hint: LocationResolutionHint = resolved.matchedCampus
      ? 'pin_campus'
      : resolved.matchedPreloaded16
      ? 'pin_matched_16'
      : 'pin_outside_16';

    setLocation((prev) => ({
      ...prev,
      activated: true,
      taluka: resolved.taluka,
      lat: resolved.lat,
      lng: resolved.lng,
      source: 'pin',
      hint,
    }));
  }, []);

  const applyTalukaSelection = useCallback((taluka: TalukaName) => {
    setLocation((prev) => {
      // Preserve exact standing/pinned coordinates in any case when GPS or manual pin was captured
      if (prev.activated && (prev.source === 'gps' || prev.source === 'pin')) {
        return { ...prev, taluka };
      }
      const center = getCoordsForLocation(taluka);
      return {
        ...prev,
        taluka,
        lat: center.lat,
        lng: center.lng,
      };
    });
  }, []);

  const clearLocationOverride = useCallback(() => {
    setLocation({
      activated: false,
      taluka: DEFAULT_LOCATION_NAME,
      lat: DEFAULT_LOCATION_COORDS.lat,
      lng: DEFAULT_LOCATION_COORDS.lng,
      source: 'default',
      gpsState: 'idle',
      hint: 'default_fallback',
    });
  }, []);

  return {
    location,
    fetchStandingGps,
    applyManualPin,
    applyTalukaSelection,
    clearLocationOverride,
  };
}
