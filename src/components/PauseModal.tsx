import React from 'react';
import { Play, RotateCcw, Shuffle, AlertOctagon } from 'lucide-react';
import type { AircraftState, AirportRunwaySpawn } from '../flight/types';

interface PauseModalProps {
  mode: 'paused' | 'gameover';
  activeRunway: AirportRunwaySpawn;
  telemetry: AircraftState;
  onResume: () => void;
  onRestartSameRunway: () => void;
  onNewRandomRunway: () => void;
}

export const PauseModal: React.FC<PauseModalProps> = ({
  mode,
  activeRunway,
  telemetry,
  onResume,
  onRestartSameRunway,
  onNewRandomRunway,
}) => {
  const mins = Math.floor(telemetry.flightTimeSec / 60);
  const secs = Math.floor(telemetry.flightTimeSec % 60);
  const isCrash = mode === 'gameover';
  const crash = telemetry.crashReport;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="pause-modal-title"
      className="fixed inset-0 z-40 flex items-center justify-center bg-[#080c12]/85 p-4"
    >
      <div
        className={`w-full max-w-lg rounded-2xl border p-6 shadow-2xl ${
          isCrash ? 'border-rose-500/70 bg-[#140d10]' : 'border-slate-700/80 bg-[#0d141f]'
        }`}
      >
        <div className="space-y-1.5">
          <p className={`font-mono text-xs font-medium ${isCrash ? 'text-rose-400' : 'text-amber-400'}`}>
            {activeRunway.icao} · {activeRunway.runwayId} · {activeRunway.name}
          </p>
          <div className="flex items-center gap-2.5">
            {isCrash && <AlertOctagon className="h-6 w-6 text-rose-500 shrink-0" />}
            <h2
              id="pause-modal-title"
              className="text-2xl font-bold text-white"
              style={{ fontFamily: 'var(--font-display)' }}
            >
              {isCrash ? crash?.title ?? 'AIRCRAFT LOST' : 'Flight Paused'}
            </h2>
          </div>
          {isCrash && crash?.detail && (
            <p className="text-xs leading-relaxed text-rose-200/90">{crash.detail}</p>
          )}
          {isCrash && crash?.rootFactor && (
            <div className="mt-2 rounded-lg border border-rose-500/35 bg-[#0a0608] px-3 py-2 font-mono text-[11px] text-rose-300">
              FDR ROOT CAUSE: {crash.rootFactor}
            </div>
          )}
        </div>

        <div className="mt-5 grid grid-cols-3 gap-2.5">
          <div className="rounded-xl border border-slate-800 bg-[#080c12] p-3">
            <div className="text-[11px] text-slate-400">Flight Time</div>
            <div className="mt-1 font-mono text-base font-semibold text-white tabular-nums">
              {mins}:{secs.toString().padStart(2, '0')}
            </div>
          </div>
          <div className="rounded-xl border border-slate-800 bg-[#080c12] p-3">
            <div className="text-[11px] text-slate-400">
              {isCrash ? 'Impact Spd' : 'Max Mach'}
            </div>
            <div className="mt-1 font-mono text-base font-semibold text-emerald-400 tabular-nums">
              {isCrash ? `${crash?.impactSpeedKts ?? 0} KT` : `M ${telemetry.maxMach.toFixed(2)}`}
            </div>
          </div>
          <div className="rounded-xl border border-slate-800 bg-[#080c12] p-3">
            <div className="text-[11px] text-slate-400">{isCrash ? 'Peak Load' : 'Distance'}</div>
            <div className="mt-1 font-mono text-base font-semibold text-amber-400 tabular-nums">
              {isCrash ? `${crash?.gLoad ?? 1.0} G` : `${telemetry.distanceNm.toFixed(1)} NM`}
            </div>
          </div>

          {isCrash && crash && (
            <>
              <div className="rounded-xl border border-slate-800 bg-[#080c12] p-3">
                <div className="text-[11px] text-slate-400">Pitch / Bank</div>
                <div className="mt-1 font-mono text-sm font-semibold text-slate-200 tabular-nums">
                  {crash.impactPitchDeg}° / {crash.impactRollDeg}°
                </div>
              </div>
              <div className="rounded-xl border border-slate-800 bg-[#080c12] p-3">
                <div className="text-[11px] text-slate-400">Impact AGL</div>
                <div className="mt-1 font-mono text-sm font-semibold text-slate-200 tabular-nums">
                  {crash.aglFt} FT
                </div>
              </div>
              <div className="rounded-xl border border-slate-800 bg-[#080c12] p-3">
                <div className="text-[11px] text-slate-400">Dist / Mach</div>
                <div className="mt-1 font-mono text-sm font-semibold text-sky-300 tabular-nums">
                  {telemetry.distanceNm.toFixed(1)} NM · M{telemetry.maxMach.toFixed(2)}
                </div>
              </div>
            </>
          )}
        </div>

        <div className="mt-6 flex flex-col gap-2.5">
          {!isCrash && (
            <button
              type="button"
              onClick={onResume}
              className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-amber-500 px-4 py-2.5 text-sm font-bold text-[#080c12] transition-colors hover:bg-amber-400 whitespace-nowrap"
            >
              <Play className="h-4 w-4" />
              Resume Sortie
            </button>
          )}
          <div className="grid grid-cols-2 gap-2.5">
            <button
              type="button"
              onClick={onNewRandomRunway}
              className={`inline-flex items-center justify-center gap-2 rounded-xl px-4 py-2.5 text-xs font-bold transition-colors whitespace-nowrap ${
                isCrash
                  ? 'bg-amber-500 text-[#080c12] hover:bg-amber-400'
                  : 'border border-slate-700 bg-[#111824] text-slate-200 hover:border-amber-500/70 hover:text-white'
              }`}
            >
              <Shuffle className="h-3.5 w-3.5 shrink-0" />
              New Random Runway
            </button>
            <button
              type="button"
              onClick={onRestartSameRunway}
              className="inline-flex items-center justify-center gap-2 rounded-xl border border-slate-700 bg-[#111824] px-4 py-2.5 text-xs font-semibold text-slate-200 transition-colors hover:border-slate-500 hover:text-white whitespace-nowrap"
            >
              <RotateCcw className="h-3.5 w-3.5 shrink-0" />
              Retry Same Runway
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
