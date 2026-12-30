import React, { useEffect, useMemo, useState } from 'react';
import L from 'leaflet';
import {
  MapContainer,
  Marker,
  Polygon,
  TileLayer,
  Tooltip,
  useMap,
  useMapEvents,
} from 'react-leaflet';
import { Crosshair, Loader2, MapPin, RotateCcw, X } from 'lucide-react';
import { DEFAULT_LOCATION_NAME, NANDED_TALUKAS, type TalukaName } from '../types.ts';
import {
  DEFAULT_LOCATION_COORDS,
  formatCoordinates,
  getCoordsForLocation,
  resolveLocationFromCoordinates,
} from '../utils/location.ts';
import { useLanguage } from '../i18n.tsx';

interface LocationPinpointModalProps {
  open: boolean;
  initialLat: number;
  initialLng: number;
  onClose: () => void;
  onConfirm: (lat: number, lng: number) => void;
}

const pinIcon = L.divIcon({
  className: 'surajya-pin-marker',
  html: `<div style="display:flex;align-items:center;justify-content:center;width:32px;height:32px;transform:translate(-50%,-100%);">
    <svg xmlns="http://www.w3.org/2000/svg" width="32" height="32" viewBox="0 0 24 24" fill="#1E5631" stroke="#FFFFFF" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" style="filter:drop-shadow(0 3px 6px rgba(0,0,0,0.45));">
      <path d="M20 10c0 6-8 12-8 12s-8-6-8-12a8 8 0 0 1 16 0Z"/>
      <circle cx="12" cy="10" r="3" fill="#6EE7B7" stroke="#1E5631" stroke-width="1.5"/>
    </svg>
  </div>`,
  iconSize: [0, 0],
  iconAnchor: [0, 0],
});

const MapLifecycleController: React.FC<{
  center: [number, number];
  zoom: number;
  flyNonce: number;
}> = ({ center, zoom, flyNonce }) => {
  const map = useMap();

  useEffect(() => {
    const timer = window.setTimeout(() => {
      map.invalidateSize();
    }, 80);
    return () => window.clearTimeout(timer);
  }, [map]);

  useEffect(() => {
    if (flyNonce === 0) return;
    map.flyTo(center, zoom, { duration: 0.45 });
  }, [map, center, zoom, flyNonce]);

  return null;
};

const MapClickHandler: React.FC<{
  onPick: (lat: number, lng: number) => void;
}> = ({ onPick }) => {
  useMapEvents({
    click(e) {
      onPick(Number(e.latlng.lat.toFixed(6)), Number(e.latlng.lng.toFixed(6)));
    },
  });
  return null;
};

export const LocationPinpointModal: React.FC<LocationPinpointModalProps> = ({
  open,
  initialLat,
  initialLng,
  onClose,
  onConfirm,
}) => {
  const { t, translateTaluka } = useLanguage();

  const [pinLat, setPinLat] = useState(initialLat);
  const [pinLng, setPinLng] = useState(initialLng);
  const [flyState, setFlyState] = useState<{
    center: [number, number];
    zoom: number;
    nonce: number;
  }>({
    center: [initialLat, initialLng],
    zoom: 15,
    nonce: 0,
  });
  const [isLocating, setIsLocating] = useState(false);
  const [gpsWarning, setGpsWarning] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setPinLat(initialLat);
    setPinLng(initialLng);
    setFlyState((prev) => ({
      center: [initialLat, initialLng],
      zoom: 15,
      nonce: prev.nonce + 1,
    }));
    setGpsWarning(null);
  }, [open, initialLat, initialLng]);

  const resolved = useMemo(
    () => resolveLocationFromCoordinates(pinLat, pinLng),
    [pinLat, pinLng]
  );

  const isDarkTheme =
    typeof document !== 'undefined' && document.documentElement.classList.contains('dark');
  const tileUrl = isDarkTheme
    ? 'https://{s}.basemaps.cartocdn.com/dark_all/{z}/{x}/{y}{r}.png'
    : 'https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png';

  const campusOctagon = useMemo<[number, number][]>(
    () => [
      [DEFAULT_LOCATION_COORDS.lat + 0.004, DEFAULT_LOCATION_COORDS.lng - 0.004],
      [DEFAULT_LOCATION_COORDS.lat + 0.004, DEFAULT_LOCATION_COORDS.lng + 0.004],
      [DEFAULT_LOCATION_COORDS.lat - 0.004, DEFAULT_LOCATION_COORDS.lng + 0.004],
      [DEFAULT_LOCATION_COORDS.lat - 0.004, DEFAULT_LOCATION_COORDS.lng - 0.004],
    ],
    []
  );

  if (!open) return null;

  const handleUseGpsInModal = () => {
    if (!navigator.geolocation) {
      setPinLat(DEFAULT_LOCATION_COORDS.lat);
      setPinLng(DEFAULT_LOCATION_COORDS.lng);
      setFlyState((prev) => ({
        center: [DEFAULT_LOCATION_COORDS.lat, DEFAULT_LOCATION_COORDS.lng],
        zoom: 16,
        nonce: prev.nonce + 1,
      }));
      setGpsWarning(t.locationPicker.gpsFallbackNotice);
      return;
    }

    setIsLocating(true);
    setGpsWarning(null);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const nextLat = Number(pos.coords.latitude.toFixed(6));
        const nextLng = Number(pos.coords.longitude.toFixed(6));
        setPinLat(nextLat);
        setPinLng(nextLng);
        setFlyState((prev) => ({
          center: [nextLat, nextLng],
          zoom: 16,
          nonce: prev.nonce + 1,
        }));
        setIsLocating(false);
      },
      () => {
        setPinLat(DEFAULT_LOCATION_COORDS.lat);
        setPinLng(DEFAULT_LOCATION_COORDS.lng);
        setFlyState((prev) => ({
          center: [DEFAULT_LOCATION_COORDS.lat, DEFAULT_LOCATION_COORDS.lng],
          zoom: 16,
          nonce: prev.nonce + 1,
        }));
        setIsLocating(false);
        setGpsWarning(t.locationPicker.gpsFallbackNotice);
      },
      { enableHighAccuracy: true, timeout: 7000, maximumAge: 15_000 }
    );
  };

  const handleJumpLocation = (target: TalukaName) => {
    const coords = getCoordsForLocation(target);
    setPinLat(coords.lat);
    setPinLng(coords.lng);
    setFlyState((prev) => ({
      center: [coords.lat, coords.lng],
      zoom: target === DEFAULT_LOCATION_NAME ? 16 : 13,
      nonce: prev.nonce + 1,
    }));
    setGpsWarning(null);
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-black/75 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-label={t.locationPicker.modalTitle}
    >
      <div className="w-full max-w-2xl rounded-2xl border border-[#1E2229]/15 dark:border-white/[0.12] bg-[#FCF6DF] dark:bg-[#09090B] shadow-2xl overflow-hidden flex flex-col max-h-[92vh]">
        {/* Header */}
        <div className="flex items-center justify-between gap-3 px-4 sm:px-5 py-3.5 border-b border-[#1E2229]/12 dark:border-white/[0.08] bg-[#FAF4E0]/90 dark:bg-[#111111]">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-[#ECFDF5] dark:bg-[#0D2018] border border-[#16794C]/25 dark:border-[#10B981]/30 flex items-center justify-center text-[#16794C] dark:text-[#34D399] shrink-0">
              <MapPin className="w-4 h-4" strokeWidth={1.85} />
            </div>
            <div className="min-w-0">
              <h3 className="font-display text-sm sm:text-base font-bold text-[#121417] dark:text-[#F9FAFB] break-words">
                {t.locationPicker.modalTitle}
              </h3>
              <p className="text-[11px] text-[#1E2229]/65 dark:text-[#9CA3AF] break-words">
                {t.locationPicker.modalSubtitle}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={t.camera.closeBtn}
            className="min-h-[38px] min-w-[38px] rounded-xl border border-[#1E2229]/15 dark:border-white/[0.14] bg-white dark:bg-[#000000] flex items-center justify-center text-[#121417] dark:text-[#F9FAFB] hover:bg-black/5 dark:hover:bg-[#1A1A1F] shrink-0"
          >
            <X className="w-4 h-4" strokeWidth={1.75} />
          </button>
        </div>

        {/* Controls Bar */}
        <div className="px-4 sm:px-5 py-3 border-b border-[#1E2229]/10 dark:border-white/[0.08] bg-[#FFFDF5] dark:bg-[#000000] flex flex-wrap items-center justify-between gap-2.5">
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={handleUseGpsInModal}
              disabled={isLocating}
              className="dark-btn-glow inline-flex items-center gap-1.5 min-h-[38px] px-3 rounded-xl border border-[#16794C]/30 dark:border-[#10B981]/35 bg-white dark:bg-[#111111] text-[#16794C] dark:text-[#34D399] text-xs font-medium shadow-[0_0_10px_rgba(22,121,76,0.08)] dark:shadow-none whitespace-nowrap disabled:opacity-50"
            >
              {isLocating ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" strokeWidth={1.85} />
              ) : (
                <Crosshair className="w-3.5 h-3.5" strokeWidth={1.85} />
              )}
              <span>
                {isLocating ? t.locationPicker.detectingGps : t.locationPicker.useStandingGpsBtn}
              </span>
            </button>

            <button
              type="button"
              onClick={() => handleJumpLocation(DEFAULT_LOCATION_NAME)}
              className="dark-btn-glow inline-flex items-center gap-1.5 min-h-[38px] px-3 rounded-xl border border-[#1E2229]/15 dark:border-white/[0.14] bg-white dark:bg-[#111111] text-[#121417] dark:text-[#D1D5DB] text-xs font-medium hover:bg-black/5 dark:hover:bg-[#1A1A1F] whitespace-nowrap"
            >
              <RotateCcw className="w-3.5 h-3.5" strokeWidth={1.75} />
              <span>{t.locationPicker.resetDefaultBtn}</span>
            </button>
          </div>

          <select
            aria-label={t.locationPicker.jumpLocationAria}
            value={resolved.taluka}
            onChange={(e) => handleJumpLocation(e.target.value as TalukaName)}
            className="min-h-[38px] max-w-full sm:max-w-[270px] px-2.5 rounded-xl border border-[#1E2229]/15 dark:border-white/[0.14] bg-white dark:bg-[#111111] text-xs text-[#121417] dark:text-[#F9FAFB]"
          >
            {NANDED_TALUKAS.map((loc) => (
              <option key={loc} value={loc}>
                {translateTaluka(loc)}
              </option>
            ))}
          </select>
        </div>

        {/* Interactive Leaflet Map */}
        <div className="relative w-full h-[300px] sm:h-[360px] bg-[#E8E2CC] dark:bg-[#000000]">
          <MapContainer
            center={[pinLat, pinLng]}
            zoom={15}
            scrollWheelZoom={true}
            className="w-full h-full z-0"
          >
            <MapLifecycleController
              center={flyState.center}
              zoom={flyState.zoom}
              flyNonce={flyState.nonce}
            />
            <MapClickHandler
              onPick={(nextLat, nextLng) => {
                setPinLat(nextLat);
                setPinLng(nextLng);
                setGpsWarning(null);
              }}
            />
            <TileLayer
              url={tileUrl}
              maxZoom={19}
              attribution="&copy; OpenStreetMap contributors"
            />
            <Polygon
              positions={campusOctagon}
              pathOptions={{
                color: '#1E5631',
                weight: 1.5,
                fillColor: '#6EE7B7',
                fillOpacity: 0.16,
              }}
            >
              <Tooltip sticky>{DEFAULT_LOCATION_NAME}</Tooltip>
            </Polygon>
            <Marker
              position={[pinLat, pinLng]}
              icon={pinIcon}
              draggable={true}
              eventHandlers={{
                dragend: (event) => {
                  const marker = event.target as L.Marker;
                  const pos = marker.getLatLng();
                  setPinLat(Number(pos.lat.toFixed(6)));
                  setPinLng(Number(pos.lng.toFixed(6)));
                  setGpsWarning(null);
                },
              }}
            />
          </MapContainer>
        </div>

        {/* Footer Readout & Confirm */}
        <div className="px-4 sm:px-5 py-3.5 border-t border-[#1E2229]/12 dark:border-white/[0.08] bg-[#FAF4E0]/90 dark:bg-[#111111] space-y-2.5">
          {gpsWarning && (
            <div className="text-[11px] text-[#8C5A16] dark:text-[#FFB700]">
              {gpsWarning}
            </div>
          )}

          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="space-y-0.5 text-xs min-w-0">
              <div className="font-semibold text-[#121417] dark:text-[#F9FAFB] break-words">
                {translateTaluka(resolved.taluka)}
              </div>
              <div className="font-mono text-[11px] text-[#16794C] dark:text-[#34D399] tabular-nums">
                {formatCoordinates(pinLat, pinLng)}
                {!resolved.matchedPreloaded16 && !resolved.matchedCampus && (
                  <span className="ml-2 text-[#1E2229]/70 dark:text-[#9CA3AF]">
                    · {t.locationPicker.outside16CoordsKept}
                  </span>
                )}
              </div>
            </div>

            <div className="flex items-center justify-end gap-2 shrink-0">
              <button
                type="button"
                onClick={onClose}
                className="min-h-[40px] px-4 rounded-xl border border-[#1E2229]/15 dark:border-white/[0.14] bg-white dark:bg-[#000000] text-xs font-medium text-[#121417] dark:text-[#D1D5DB] hover:bg-black/5 dark:hover:bg-[#1A1A1F]"
              >
                {t.citizen.cancel}
              </button>
              <button
                type="button"
                onClick={() => {
                  onConfirm(pinLat, pinLng);
                  onClose();
                }}
                className="dark-btn-glow min-h-[40px] px-4 rounded-xl bg-[#16794C] text-white dark:bg-[#10B981] dark:text-[#000000] text-xs font-semibold hover:opacity-95"
              >
                {t.locationPicker.confirmPinBtn}
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
