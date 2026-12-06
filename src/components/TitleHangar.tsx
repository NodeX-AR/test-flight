import React, { useRef, useState } from 'react';
import { Upload, X, Compass, Clock, CloudSun, Sun, Crosshair, Plane } from 'lucide-react';
import type {
  DestinationScene,
  LiveAtmosphereState,
  LiveTrafficFlight,
  UploadedPhotoSeed,
} from '../flight/types';
import { PRESET_SCENES, QUICK_CITIES, TITLE_HERO_IMAGE } from '../flight/presets';
import { OpenPlaceSearch, type SelectedRealPlace } from './OpenPlaceSearch';
import { prepareSeedImage } from '../utils/imagePrep';

interface TitleHangarProps {
  selectedScene: DestinationScene;
  customPrompt: string;
  atmosphere: LiveAtmosphereState;
  liveTraffic: LiveTrafficFlight[];
  uploadedPhoto: UploadedPhotoSeed | null;
  onSelectPreset: (scene: DestinationScene) => void;
  onSelectRealPlace: (place: SelectedRealPlace) => void;
  onChangePrompt: (prompt: string) => void;
  onSetUploadedPhoto: (photo: UploadedPhotoSeed | null) => void;
  onLaunch: () => void;
  onInterceptFlight: (flight: LiveTrafficFlight) => void;
}

export const TitleHangar: React.FC<TitleHangarProps> = ({
  selectedScene,
  customPrompt,
  atmosphere,
  liveTraffic,
  uploadedPhoto,
  onSelectPreset,
  onSelectRealPlace,
  onChangePrompt,
  onSetUploadedPhoto,
  onLaunch,
  onInterceptFlight,
}) => {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [isCompressing, setIsCompressing] = useState(false);

  const handleFileChange = async (file: File | undefined) => {
    if (!file) return;
    setUploadError(null);
    setIsCompressing(true);
    try {
      const prepared = await prepareSeedImage(file);
      onSetUploadedPhoto(prepared);
    } catch (err) {
      setUploadError(err instanceof Error ? err.message : 'Unable to process image.');
    } finally {
      setIsCompressing(false);
    }
  };

  const featuredFlights = liveTraffic.slice(0, 3);

  return (
    <main className="relative min-h-dvh w-full overflow-x-hidden overflow-y-auto bg-[#080c12] lg:h-dvh lg:overflow-hidden">
      {/* Full-bleed atmospheric backdrop */}
      <div className="pointer-events-none fixed inset-0">
        <img
          src={uploadedPhoto ? uploadedPhoto.dataUrl : TITLE_HERO_IMAGE}
          alt="Fighter cockpit canopy overlooking sunlit mountain ridges and coastline"
          referrerPolicy="no-referrer"
          className="h-full w-full object-cover object-center opacity-75"
        />
        <div
          className="absolute inset-0"
          style={{
            background:
              'linear-gradient(90deg, rgba(8,12,18,0.96) 0%, rgba(8,12,18,0.86) 44%, rgba(8,12,18,0.34) 100%)',
          }}
        />
        <div
          className="absolute inset-0"
          style={{
            background:
              'linear-gradient(180deg, rgba(8,12,18,0.4) 0%, rgba(8,12,18,0) 35%, rgba(8,12,18,0.92) 100%)',
          }}
        />
      </div>

      {/* Single-viewport combat simulator briefing */}
      <div className="relative z-10 mx-auto flex min-h-dvh max-w-[1400px] flex-col justify-between px-5 py-4 lg:h-dvh lg:px-10 lg:py-5">
        <header className="flex items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <svg viewBox="0 0 40 40" className="h-8 w-8 shrink-0" aria-hidden="true">
              <path
                d="M20 3L25 16L38 25L38 29L24 24.5L23.5 33L28 36.5V38.5L20 36L12 38.5V36.5L16.5 33L16 24.5L2 29L2 25L15 16Z"
                fill="#F59E0B"
              />
              <path d="M20 7L22.5 17L20 22L17.5 17Z" fill="#080C12" />
            </svg>
            <span
              className="text-xl font-bold tracking-wide text-white whitespace-nowrap sm:text-2xl"
              style={{ fontFamily: 'var(--font-display)' }}
            >
              AetherWing
            </span>
          </div>

          <span className="hidden text-xs font-medium text-slate-400 sm:inline whitespace-nowrap">
            Full-Globe Military Flight Simulator · Live 3D Airspace &amp; ATC
          </span>
        </header>

        {/* Left-anchored Mission Briefing Split */}
        <div className="my-3 grid grid-cols-1 items-end gap-5 lg:my-0 lg:grid-cols-12 lg:gap-7">
          <section className="space-y-3 lg:col-span-6">
            <div className="space-y-1.5">
              <h1
                className="max-w-xl text-3xl font-bold leading-[1.06] tracking-tight text-white sm:text-4xl lg:text-[40px]"
                style={{ fontFamily: 'var(--font-display)', textWrap: 'balance' }}
              >
                Full-globe tactical flight simulator.
              </h1>
              <p className="max-w-lg text-xs leading-relaxed text-slate-300 sm:text-sm">
                Clickable 3D cockpit systems, crashable OpenStreetMap skyscrapers &amp; runways,
                live ADS-B aircraft you can fly beside, and real-time ATC radio.
              </p>
            </div>

            {/* Mission Control Panel */}
            <div className="space-y-2.5 rounded-xl border border-slate-800 bg-[#0c121b]/95 p-3.5 shadow-2xl">
              <div className="space-y-1.5">
                <label
                  htmlFor="city-search-input"
                  className="flex items-center gap-1.5 text-xs font-medium text-slate-300"
                >
                  <Compass className="h-3.5 w-3.5 text-amber-400" />
                  Any Airport, City, Peak, or Coordinates
                </label>
                <OpenPlaceSearch onSelectPlace={onSelectRealPlace} />

                <div className="flex flex-wrap gap-1.5">
                  {QUICK_CITIES.map((city) => (
                    <button
                      key={city.name}
                      type="button"
                      onClick={() =>
                        onSelectRealPlace({
                          placeId: `quick-${city.name.toLowerCase().replace(/\s+/g, '-')}`,
                          name: city.name,
                          formattedAddress: city.region,
                          lat: city.lat,
                          lng: city.lng,
                          biome: city.biome,
                        })
                      }
                      className="rounded-md border border-slate-800 bg-[#080c12] px-2.5 py-1 text-[11px] font-medium text-slate-300 transition-colors hover:border-amber-500/60 hover:text-white"
                    >
                      {city.name}
                    </button>
                  ))}
                </div>
              </div>

              {/* Live Local Time, Weather & Solar Elevation Readout */}
              <div className="grid grid-cols-3 gap-2 rounded-lg border border-slate-800 bg-[#080c12] p-2">
                <div className="min-w-0">
                  <div className="flex items-center gap-1 text-[10px] font-medium text-slate-400">
                    <Clock className="h-3 w-3 shrink-0 text-amber-400" />
                    Local Time
                  </div>
                  <div className="mt-0.5 truncate font-mono text-[11px] font-semibold text-white tabular-nums sm:text-xs">
                    {atmosphere.localTimeStr} {atmosphere.timezoneLabel}
                  </div>
                </div>
                <div className="min-w-0">
                  <div className="flex items-center gap-1 text-[10px] font-medium text-slate-400">
                    <CloudSun className="h-3 w-3 shrink-0 text-emerald-400" />
                    Live Weather
                  </div>
                  <div className="mt-0.5 truncate font-mono text-[11px] font-semibold text-emerald-300 sm:text-xs">
                    {atmosphere.weatherLabel}
                    {atmosphere.temperatureC !== null ? ` ${Math.round(atmosphere.temperatureC)}°C` : ''}
                  </div>
                </div>
                <div className="min-w-0">
                  <div className="flex items-center gap-1 text-[10px] font-medium text-slate-400">
                    <Sun className="h-3 w-3 shrink-0 text-amber-400" />
                    Sun Angle
                  </div>
                  <div className="mt-0.5 truncate font-mono text-[11px] font-semibold text-amber-300 tabular-nums sm:text-xs">
                    {atmosphere.elevationDeg.toFixed(1)}° Elev
                  </div>
                </div>
              </div>

              <div className="space-y-1">
                <label
                  htmlFor="scene-prompt-input"
                  className="block text-xs font-medium text-slate-300"
                >
                  Sortie Briefing Notes
                </label>
                <textarea
                  id="scene-prompt-input"
                  rows={2}
                  value={customPrompt}
                  onChange={(e) => onChangePrompt(e.target.value)}
                  placeholder="Flight plan callouts or approach notes..."
                  className="w-full resize-none rounded-lg border border-slate-700/80 bg-[#080c12] px-3 py-1.5 text-xs leading-snug text-slate-100 placeholder:text-slate-500 focus:border-amber-500/80 focus:outline-none"
                />
              </div>

              {/* Reference Photo + Launch Sortie */}
              <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                <input
                  ref={fileInputRef}
                  type="file"
                  accept="image/*"
                  aria-label="Upload photo for cockpit atmospheric tint"
                  className="hidden"
                  onChange={(e) => handleFileChange(e.target.files?.[0])}
                />
                {uploadedPhoto ? (
                  <div className="flex flex-1 items-center justify-between gap-2 rounded-lg border border-slate-700/80 bg-[#080c12] px-2.5 py-1.5">
                    <div className="flex items-center gap-2.5 min-w-0">
                      <img
                        src={uploadedPhoto.dataUrl}
                        alt="Uploaded reference"
                        className="h-7 w-12 shrink-0 rounded object-cover"
                      />
                      <p className="truncate text-xs font-medium text-slate-100">
                        {uploadedPhoto.fileName}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => onSetUploadedPhoto(null)}
                      aria-label="Remove uploaded photo"
                      className="rounded p-1 text-slate-400 hover:bg-slate-800 hover:text-white"
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    disabled={isCompressing}
                    className="inline-flex items-center justify-center gap-2 rounded-lg border border-slate-700/80 bg-[#080c12] px-3.5 py-2 text-xs font-medium text-slate-200 transition-colors hover:border-amber-500/60 hover:text-white whitespace-nowrap shrink-0"
                  >
                    <Upload className="h-3.5 w-3.5 text-amber-400" />
                    {isCompressing ? 'Loading...' : 'Reference Photo'}
                  </button>
                )}

                <button
                  type="button"
                  data-start="true"
                  onClick={onLaunch}
                  className="inline-flex items-center justify-center gap-2 rounded-lg bg-amber-500 px-7 py-2.5 text-sm font-bold text-[#080c12] shadow-lg transition-colors hover:bg-amber-400 whitespace-nowrap shrink-0"
                  style={{ fontFamily: 'var(--font-display)' }}
                >
                  Launch Sortie
                </button>
              </div>
              {uploadError && (
                <p className="text-xs text-rose-400" role="alert">
                  {uploadError}
                </p>
              )}
            </div>
          </section>

          {/* Right Column: Real Corridors + Live Airspace Flights to Intercept */}
          <section className="space-y-3 lg:col-span-6">
            <div className="space-y-2">
              <div className="flex items-baseline justify-between">
                <h2 className="text-xs font-semibold text-slate-300">
                  Real Satellite Corridors
                </h2>
                <span className="font-mono text-xs text-slate-400 tabular-nums">
                  {selectedScene.title} · {selectedScene.defaultCenter.lat.toFixed(2)},{' '}
                  {selectedScene.defaultCenter.lng.toFixed(2)}
                </span>
              </div>

              <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
                {PRESET_SCENES.map((scene) => {
                  const isSelected = selectedScene.id === scene.id;
                  return (
                    <button
                      key={scene.id}
                      type="button"
                      onClick={() => onSelectPreset(scene)}
                      className={`group overflow-hidden rounded-xl border text-left transition-all ${
                        isSelected
                          ? 'border-amber-500 bg-[#111824] shadow-lg'
                          : 'border-slate-800 bg-[#0b1018]/90 hover:border-slate-600'
                      }`}
                    >
                      <div className="aspect-[16/9] w-full overflow-hidden bg-slate-900">
                        <img
                          src={scene.previewImageUrl}
                          alt={scene.title}
                          referrerPolicy="no-referrer"
                          className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-105"
                        />
                      </div>
                      <div className="p-2">
                        <p className="truncate text-xs font-semibold text-white">{scene.title}</p>
                        <p className="mt-0.5 truncate text-[11px] text-slate-400">
                          {scene.regionLabel}
                        </p>
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Live ADS-B Flights Active in Selected Airspace Right Now */}
            <div className="rounded-xl border border-slate-800 bg-[#0b1018]/92 p-3 shadow-xl">
              <div className="mb-2 flex items-center justify-between">
                <div className="flex items-center gap-1.5 text-xs font-semibold text-sky-300">
                  <Plane className="h-3.5 w-3.5 text-sky-400" />
                  Live Flights in Sector ({liveTraffic.length})
                </div>
                <span className="font-mono text-[10px] text-slate-400">ADS-B REAL TIME</span>
              </div>

              {featuredFlights.length === 0 ? (
                <p className="py-2 text-xs text-slate-400">
                  Acquiring live commercial &amp; general aviation transponders around{' '}
                  {selectedScene.title}...
                </p>
              ) : (
                <div className="space-y-1.5">
                  {featuredFlights.map((ac) => (
                    <div
                      key={ac.hex}
                      className="flex items-center justify-between gap-2 rounded-lg border border-slate-800/90 bg-[#080c12] px-2.5 py-1.5"
                    >
                      <div className="min-w-0 font-mono text-[11px]">
                        <span className="font-bold text-white">{ac.callsign}</span>
                        <span className="mx-1.5 text-sky-400">{ac.aircraftType}</span>
                        <span className="text-slate-400">
                          {ac.altitudeFt.toLocaleString()} FT · {Math.round(ac.speedKnots)} KT ·{' '}
                          {ac.phase}
                        </span>
                      </div>
                      <button
                        type="button"
                        onClick={() => onInterceptFlight(ac)}
                        className="inline-flex shrink-0 items-center gap-1 rounded border border-amber-500/60 bg-amber-500/15 px-2 py-0.5 font-mono text-[11px] font-semibold text-amber-300 transition-colors hover:bg-amber-500 hover:text-[#080c12]"
                      >
                        <Crosshair className="h-3 w-3" />
                        Fly Beside
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </section>
        </div>

        {/* Clean Control Bar */}
        <footer className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-800/80 pt-2.5 text-xs text-slate-400">
          <span>
            W/S Pitch · A/D Roll · Z/X Rudder · ↑/↓ Throttle · E Afterburner · G Gear · F Flaps · B
            Brake · T ATC · V Camera
          </span>
          <span className="text-slate-500">Drag inside cockpit to look around</span>
        </footer>
      </div>
    </main>
  );
};
