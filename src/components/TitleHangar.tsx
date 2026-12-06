import React from 'react';
import { Clock, CloudSun, Compass, Play, Shuffle, Wind } from 'lucide-react';
import type { AirportRunwaySpawn, LiveAtmosphereState } from '../flight/types';

interface TitleHangarProps {
  runway: AirportRunwaySpawn;
  atmosphere: LiveAtmosphereState;
  trafficCount: number;
  onLaunch: () => void;
  onRollRunway: () => void;
}

export const TitleHangar: React.FC<TitleHangarProps> = ({
  runway,
  atmosphere,
  trafficCount,
  onLaunch,
  onRollRunway,
}) => {
  const windStr =
    atmosphere.windSpeedKts !== null && atmosphere.windDirectionDeg !== null
      ? `${Math.round(atmosphere.windDirectionDeg).toString().padStart(3, '0')}° / ${atmosphere.windSpeedKts} KT`
      : 'CALM';

  return (
    <main className="pointer-events-none fixed inset-0 z-30 flex flex-col justify-between p-4 sm:p-7">
      {/* Top Bar: Minimal Identity + Active Global Runway Badge */}
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div className="pointer-events-auto flex items-center gap-3 rounded-xl border border-slate-700/80 bg-[#080c12]/90 px-4 py-2.5 shadow-xl">
          <svg viewBox="0 0 40 40" className="h-7 w-7 shrink-0" aria-hidden="true">
            <path
              d="M20 3L25 16L38 25L38 29L24 24.5L23.5 33L28 36.5V38.5L20 36L12 38.5V36.5L16.5 33L16 24.5L2 29L2 25L15 16Z"
              fill="#F59E0B"
            />
            <path d="M20 7L22.5 17L20 22L17.5 17Z" fill="#080C12" />
          </svg>
          <div>
            <div
              className="text-lg font-bold leading-none tracking-wide text-white"
              style={{ fontFamily: 'var(--font-display)' }}
            >
              AetherWing
            </div>
            <div className="mt-0.5 font-mono text-[11px] text-slate-400">
              GLOBAL TACTICAL FLIGHT SIMULATOR
            </div>
          </div>
        </div>

        <div className="pointer-events-auto flex flex-wrap items-center gap-2 rounded-xl border border-slate-700/80 bg-[#080c12]/90 px-3.5 py-2 font-mono text-xs text-slate-200 shadow-xl tabular-nums">
          <Compass className="h-3.5 w-3.5 text-amber-400 shrink-0" />
          <span className="font-bold text-white">
            {runway.lat.toFixed(4)}°, {runway.lng.toFixed(4)}°
          </span>
          <span className="text-slate-600">·</span>
          <span>ELEV {runway.elevationFt} FT</span>
          <span className="text-slate-600">·</span>
          <span className="text-sky-300">{trafficCount} LIVE ADS-B</span>
        </div>
      </header>

      {/* Bottom Runway Readiness Deck (Leaves Center 3D Cockpit & Runway Unobstructed) */}
      <section className="pointer-events-auto mx-auto w-full max-w-4xl rounded-2xl border border-slate-700/80 bg-[#080c12]/92 p-4 shadow-2xl sm:p-5">
        <div className="flex flex-col gap-4 md:flex-row md:items-center md:justify-between">
          <div className="min-w-0 space-y-1.5">
            <div className="flex flex-wrap items-center gap-2">
              <span className="rounded border border-emerald-500/60 bg-emerald-500/15 px-2 py-0.5 font-mono text-[11px] font-bold text-emerald-300">
                {runway.icao} · {runway.runwayId}
              </span>
              <span className="font-mono text-xs text-amber-300 tabular-nums">
                HDG {runway.headingDeg.toString().padStart(3, '0')}° · {runway.lengthM}M STRIP
              </span>
            </div>

            <h1
              className="truncate text-2xl font-bold text-white sm:text-3xl"
              style={{ fontFamily: 'var(--font-display)' }}
            >
              {runway.name}
            </h1>
            <p className="text-xs text-slate-300 sm:text-sm">
              {runway.city} — Live ESRI satellite imagery, Terrarium 3D terrain, OSM buildings &amp;
              real-world ADS-B airspace.
            </p>
          </div>

          <div className="flex shrink-0 flex-wrap items-center gap-2.5 sm:flex-nowrap">
            <button
              type="button"
              onClick={onRollRunway}
              className="inline-flex items-center justify-center gap-2 rounded-xl border border-slate-700 bg-[#111824] px-4 py-3 text-xs font-semibold text-slate-200 transition-colors hover:border-amber-500/70 hover:text-white whitespace-nowrap shrink-0"
            >
              <Shuffle className="h-4 w-4 text-amber-400" />
              New Random Runway
            </button>

            <button
              type="button"
              data-start="true"
              onClick={onLaunch}
              className="inline-flex items-center justify-center gap-2 rounded-xl bg-amber-500 px-6 py-3 text-sm font-bold text-[#080c12] shadow-lg transition-colors hover:bg-amber-400 whitespace-nowrap shrink-0"
              style={{ fontFamily: 'var(--font-display)' }}
            >
              <Play className="h-4 w-4 fill-current" />
              Take Controls &amp; Fly
            </button>
          </div>
        </div>

        {/* Live METAR Weather + Keybinds */}
        <div className="mt-4 flex flex-col gap-2.5 border-t border-slate-800 pt-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex flex-wrap items-center gap-3 font-mono text-xs text-slate-300 tabular-nums">
            <span className="inline-flex items-center gap-1.5">
              <Clock className="h-3.5 w-3.5 text-amber-400" />
              {atmosphere.localTimeStr} {atmosphere.timezoneLabel}
            </span>
            <span className="text-slate-600">·</span>
            <span className="inline-flex items-center gap-1.5 text-emerald-300">
              <CloudSun className="h-3.5 w-3.5 text-emerald-400" />
              {atmosphere.weatherLabel}
              {atmosphere.temperatureC !== null ? ` ${Math.round(atmosphere.temperatureC)}°C` : ''}
            </span>
            <span className="text-slate-600">·</span>
            <span className="inline-flex items-center gap-1.5 text-sky-300">
              <Wind className="h-3.5 w-3.5 text-sky-400" />
              WIND {windStr}
            </span>
          </div>

          <div className="text-[11px] font-mono text-slate-400">
            ↑/↓ Throttle · E Afterburner · W Rotate (~120 KT) · A/D Roll · G Gear · F Flaps · B
            Brake · V View
          </div>
        </div>
      </section>
    </main>
  );
};
