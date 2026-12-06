import React from 'react';
import {
  Flame,
  Volume2,
  VolumeX,
  Pause,
  RotateCcw,
  Eye,
  Shuffle,
  CloudSun,
  Radio,
  Plane,
  Crosshair,
  AlertTriangle,
  X,
} from 'lucide-react';
import type {
  AircraftState,
  AirportRunwaySpawn,
  AtcRadioMessage,
  CameraViewMode,
  CockpitControlId,
  AutopilotMode,
  LiveAtmosphereState,
  LiveTrafficFlight,
} from '../flight/types';
import type { ScreenTrafficMarker } from '../flight/threeScene';
import { KNOTS_PER_MACH } from '../flight/physics';
import { OpenSatelliteRadar } from './OpenSatelliteRadar';

interface FlightHudProps {
  activeRunway: AirportRunwaySpawn;
  telemetry: AircraftState;
  cameraMode: CameraViewMode;
  autopilotMode: AutopilotMode;
  autopilotStatus: string;
  atmosphere: LiveAtmosphereState;
  muted: boolean;
  radarExpanded: boolean;
  isCrashing: boolean;
  liveTraffic: LiveTrafficFlight[];
  trafficMarkers: ScreenTrafficMarker[];
  atcLog: AtcRadioMessage[];
  hoveredControl: { controlId: CockpitControlId; label: string } | null;
  wakeBanner: string | null;
  runwayAlert: string | null;
  trafficDrawerOpen: boolean;
  horizonRef: React.RefObject<HTMLDivElement | null>;
  onTriggerAfterburner: () => void;
  onCockpitControl: (id: CockpitControlId) => void;
  onToggleAutopilot: (target: 'cruise' | 'land') => void;
  onToggleCamera: () => void;
  onToggleMute: () => void;
  onToggleRadar: () => void;
  onToggleTrafficDrawer: () => void;
  onInterceptFlight: (flight: LiveTrafficFlight) => void;
  onPause: () => void;
  onReset: () => void;
  onRollRunway: () => void;
}

export const FlightHud: React.FC<FlightHudProps> = ({
  activeRunway,
  telemetry,
  cameraMode,
  autopilotMode,
  autopilotStatus,
  atmosphere,
  muted,
  radarExpanded,
  isCrashing,
  liveTraffic,
  trafficMarkers,
  atcLog,
  hoveredControl,
  wakeBanner,
  runwayAlert,
  trafficDrawerOpen,
  horizonRef,
  onTriggerAfterburner,
  onCockpitControl,
  onToggleAutopilot,
  onToggleCamera,
  onToggleMute,
  onToggleRadar,
  onToggleTrafficDrawer,
  onInterceptFlight,
  onPause,
  onReset,
  onRollRunway,
}) => {
  const machNum = telemetry.speedKnots / KNOTS_PER_MACH;
  const mach = machNum.toFixed(2);
  const afterburnerActive = telemetry.afterburnerTimer > 0;
  const sys = telemetry.systems;
  const latestAtc = atcLog[0] ?? null;

  // Unobstructed Black-Box Crash Ticker during 3D cinematic crash sequence
  if (isCrashing) {
    const crash = telemetry.crashReport;
    return (
      <div className="pointer-events-none fixed inset-0 z-20 flex flex-col justify-between p-5 select-none">
        <div className="mx-auto flex items-center gap-2 rounded-lg border border-rose-500/80 bg-[#140a0d]/92 px-4 py-1.5 font-mono text-xs font-bold tracking-wider text-rose-200 shadow-2xl">
          <AlertTriangle className="h-4 w-4 text-rose-400" />
          MAYDAY · BLACK-BOX FLIGHT DATA RECORDER ACTIVE
        </div>

        <div className="mx-auto w-full max-w-2xl rounded-xl border border-rose-500/60 bg-[#080c12]/90 px-5 py-3 shadow-2xl">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <div
                className="text-base font-bold tracking-wide text-rose-300"
                style={{ fontFamily: 'var(--font-display)' }}
              >
                {crash?.title ?? 'AIRCRAFT IMPACT'}
              </div>
              <div className="font-mono text-xs text-slate-300">
                {crash?.rootFactor ?? crash?.detail}
              </div>
            </div>
            <div className="flex items-center gap-4 font-mono text-xs tabular-nums">
              <div className="text-right">
                <div className="text-[10px] text-slate-400">IMPACT SPD</div>
                <div className="font-bold text-amber-300">{crash?.impactSpeedKts ?? 0} KT</div>
              </div>
              <div className="text-right">
                <div className="text-[10px] text-slate-400">PEAK LOAD</div>
                <div className="font-bold text-rose-400">{crash?.gLoad ?? 1.0} G</div>
              </div>
              <div className="text-right">
                <div className="text-[10px] text-slate-400">ATTITUDE</div>
                <div className="font-bold text-slate-200">
                  {crash?.impactPitchDeg ?? 0}° / {crash?.impactRollDeg ?? 0}°
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
    );
  }

  // Military Master Caution / Warning Logic
  const stallSpeed = 138 - sys.flapsStep * 19;
  const pullUpAlert =
    !telemetry.onGround &&
    telemetry.aglFt < 320 &&
    telemetry.verticalSpeedFpm < -650 &&
    !sys.gearDown &&
    !sys.cautionSilenced;
  const stallAlert = !telemetry.onGround && telemetry.speedKnots < stallSpeed;
  const overspeedAlert = !telemetry.onGround && telemetry.speedKnots > 1380;
  const bingoFuelAlert = telemetry.fuelLbs < 1600;
  const gearWarnAlert =
    !telemetry.onGround &&
    telemetry.aglFt < 450 &&
    telemetry.speedKnots < 185 &&
    !sys.gearDown &&
    !sys.cautionSilenced;

  // High-G Physiological Vignette
  const highGAlpha =
    telemetry.gLoad > 7.2
      ? Math.min(0.65, (telemetry.gLoad - 7.2) * 0.28)
      : telemetry.gLoad < -1.4
        ? Math.min(0.5, (-1.4 - telemetry.gLoad) * 0.35)
        : 0;
  const isRedout = telemetry.gLoad < -1.4;

  const findFlightByHex = (hex: string) => liveTraffic.find((f) => f.hex === hex);

  return (
    <div className="pointer-events-none fixed inset-0 z-20 select-none">
      {/* High-G Tunnel Vision / Redout Overlay */}
      {highGAlpha > 0.01 && (
        <div
          className="pointer-events-none fixed inset-0 transition-opacity duration-150"
          style={{
            opacity: highGAlpha,
            background: isRedout
              ? 'radial-gradient(circle, rgba(185,28,28,0) 32%, rgba(153,27,27,0.88) 100%)'
              : 'radial-gradient(circle, rgba(0,0,0,0) 30%, rgba(2,6,14,0.92) 100%)',
          }}
        />
      )}

      {/* Live 3D Screen-Projected ADS-B Air Traffic Target Brackets */}
      {trafficMarkers.map((m) => {
        const flightObj = findFlightByHex(m.hex);
        return (
          <button
            key={m.hex}
            type="button"
            tabIndex={-1}
            onClick={(e) => {
              e.currentTarget.blur();
              if (flightObj) onInterceptFlight(flightObj);
            }}
            style={{
              left: `${m.screenX}px`,
              top: `${m.screenY}px`,
              transform: 'translate(-50%, -50%)',
            }}
            title={`Click to intercept ${m.callsign} (${m.aircraftType})`}
            className="pointer-events-auto fixed flex flex-col items-center group"
          >
            <span className="h-5 w-5 rounded-sm border border-sky-400/80 bg-sky-500/10 shadow-[0_0_8px_rgba(56,189,248,0.45)] group-hover:border-amber-400 group-hover:bg-amber-400/20" />
            <span className="mt-1 rounded bg-[#080c12]/80 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-sky-300 group-hover:text-amber-300 whitespace-nowrap">
              {m.callsign} · {m.distNm}NM · {Math.round(m.altitudeFt / 100)}FL
            </span>
          </button>
        );
      })}

      {/* 2D Artificial Horizon Reticle shown in Chase View */}
      <div
        className={`pointer-events-none fixed left-1/2 top-[44%] -translate-x-1/2 -translate-y-1/2 ${
          cameraMode === 'chase' ? 'block' : 'hidden'
        }`}
      >
        <div
          ref={horizonRef}
          className="relative flex h-40 w-40 items-center justify-center will-change-transform"
        >
          <svg viewBox="0 0 180 180" className="h-40 w-40 opacity-80">
            <line x1="42" y1="62" x2="72" y2="62" stroke="#10b981" strokeWidth="1.6" />
            <line x1="108" y1="62" x2="138" y2="62" stroke="#10b981" strokeWidth="1.6" />
            <line x1="28" y1="90" x2="68" y2="90" stroke="#f59e0b" strokeWidth="2.2" />
            <line x1="112" y1="90" x2="152" y2="90" stroke="#f59e0b" strokeWidth="2.2" />
            <line
              x1="42"
              y1="118"
              x2="72"
              y2="118"
              stroke="#10b981"
              strokeWidth="1.6"
              strokeDasharray="4 3"
            />
            <line
              x1="108"
              y1="118"
              x2="138"
              y2="118"
              stroke="#10b981"
              strokeWidth="1.6"
              strokeDasharray="4 3"
            />
          </svg>
        </div>

        <svg
          viewBox="0 0 36 36"
          className="pointer-events-none absolute left-1/2 top-1/2 h-9 w-9 -translate-x-1/2 -translate-y-1/2"
        >
          <circle cx="18" cy="18" r="2.2" fill="#f59e0b" />
          <path d="M4 18H12M24 18H32M18 4V12" stroke="#f59e0b" strokeWidth="1.6" />
        </svg>
      </div>

      {/* Top-Center Military Advisories, GPWS Alerts, Hover & Runway Rollout Cue */}
      <div className="pointer-events-none fixed left-1/2 top-4 -translate-x-1/2 flex flex-col items-center gap-1.5">
        {pullUpAlert && (
          <div className="flex items-center gap-2 rounded-lg border border-rose-500 bg-rose-950/95 px-4 py-1.5 font-mono text-xs font-bold tracking-wider text-rose-200 shadow-xl">
            <AlertTriangle className="h-4 w-4 text-rose-400" />
            TERRAIN · PULL UP
          </div>
        )}
        {stallAlert && (
          <div className="flex items-center gap-2 rounded-lg border border-rose-500 bg-rose-950/95 px-3.5 py-1 font-mono text-xs font-bold tracking-wider text-rose-200 shadow-xl">
            STALL WARNING · LOWER NOSE / ADD POWER
          </div>
        )}
        {overspeedAlert && (
          <div className="rounded-lg border border-amber-500 bg-[#231407]/95 px-3.5 py-1 font-mono text-xs font-bold tracking-wider text-amber-300 shadow-xl">
            MACH LIMIT · REDUCE THROTTLE / BRK [B]
          </div>
        )}
        {gearWarnAlert && !pullUpAlert && (
          <div className="rounded-lg border border-amber-500 bg-[#231407]/95 px-3.5 py-1 font-mono text-[11px] font-bold text-amber-300 shadow-xl">
            GEAR UP LOW ALTITUDE · PRESS [G]
          </div>
        )}
        {bingoFuelAlert && (
          <div className="rounded-lg border border-amber-500/80 bg-[#1c1306]/90 px-3 py-1 font-mono text-[11px] font-bold text-amber-300 shadow-lg">
            BINGO FUEL · {Math.round(telemetry.fuelLbs)} LBS
          </div>
        )}
        {runwayAlert && (
          <div
            data-testid="runway-incursion-alert"
            className="flex items-center gap-2 rounded-lg border-2 border-rose-500 bg-rose-950/95 px-4 py-1.5 font-mono text-xs font-bold tracking-wider text-rose-100 shadow-2xl animate-pulse"
          >
            <AlertTriangle className="h-4 w-4 text-rose-400 shrink-0" />
            <span>{runwayAlert}</span>
          </div>
        )}
        {autopilotMode !== 'off' && (
          <div
            data-testid="autopilot-status-badge"
            className="rounded-lg border border-sky-400/80 bg-[#081726]/92 px-3.5 py-1 font-mono text-[11px] font-bold tracking-wider text-sky-300 shadow-lg"
          >
            DFCS ACTIVE · {autopilotStatus}
          </div>
        )}
        {telemetry.onGround && !runwayAlert && autopilotMode === 'off' && (
          <div className="rounded-lg border border-emerald-500/60 bg-[#08120e]/90 px-3.5 py-1 font-mono text-[11px] font-semibold text-emerald-300 shadow-lg">
            {telemetry.speedKnots >= 115
              ? 'VR REACHED · PULL [W] TO ROTATE'
              : `${activeRunway.icao} ${activeRunway.runwayId} · THROTTLE [↑], AB [E], OR AP [U]`}
          </div>
        )}
        {wakeBanner && (
          <div className="rounded-lg border border-amber-400/70 bg-[#0d141f]/90 px-3.5 py-1 font-mono text-[11px] font-semibold text-amber-300 shadow-lg">
            {wakeBanner}
          </div>
        )}
        {hoveredControl && cameraMode === 'cockpit' && (
          <div
            data-testid="cockpit-hover-tooltip"
            className="rounded-lg border border-emerald-400/70 bg-[#080c12]/90 px-3 py-1 font-mono text-[11px] font-semibold text-emerald-300 shadow-lg"
          >
            [CLICK SWITCH] {hoveredControl.label}
          </div>
        )}
      </div>

      {/* Left Airspeed, Mach, G-Load & AoA Tape */}
      <div className="pointer-events-none fixed left-5 top-[42%] -translate-y-1/2 hidden sm:block">
        <div className="rounded-lg border border-slate-700/60 bg-[#080c12]/82 px-3.5 py-2.5 text-left">
          <div className="text-[10px] font-semibold tracking-wider text-slate-400">AIRSPEED</div>
          <div
            className="font-mono text-2xl font-bold text-emerald-400 tabular-nums hud-stroke"
            data-testid="hud-airspeed"
          >
            {Math.round(telemetry.speedKnots)}
          </div>
          <div className="font-mono text-xs text-slate-300 tabular-nums">
            KT · M {mach}
          </div>
          <div className="mt-1.5 flex items-center gap-2 border-t border-slate-800 pt-1.5 font-mono text-[11px] tabular-nums">
            <span className={telemetry.gLoad > 6.5 ? 'text-amber-400 font-bold' : 'text-slate-300'}>
              {telemetry.gLoad.toFixed(1)}G
            </span>
            <span className="text-slate-600">·</span>
            <span className="text-slate-300">α {telemetry.aoaDeg.toFixed(1)}°</span>
          </div>
        </div>
      </div>

      {/* Right Altitude, AGL, Heading & VSI Tape */}
      <div className="pointer-events-none fixed right-5 top-[42%] -translate-y-1/2 hidden sm:block">
        <div className="rounded-lg border border-slate-700/60 bg-[#080c12]/82 px-3.5 py-2.5 text-right">
          <div className="text-[10px] font-semibold tracking-wider text-slate-400">ALTITUDE</div>
          <div
            className="font-mono text-2xl font-bold text-amber-400 tabular-nums hud-stroke"
            data-testid="hud-altitude"
          >
            {Math.round(telemetry.altitudeFt)}
          </div>
          <div className="font-mono text-xs text-slate-300 tabular-nums">
            FT · HDG {Math.round(telemetry.headingDeg).toString().padStart(3, '0')}°
          </div>
          <div className="mt-1.5 flex items-center justify-end gap-2 border-t border-slate-800 pt-1.5 font-mono text-[11px] tabular-nums">
            <span
              className={
                telemetry.aglFt < 350 && !telemetry.onGround
                  ? 'text-amber-400 font-bold'
                  : 'text-slate-300'
              }
            >
              AGL {telemetry.aglFt}
            </span>
            <span className="text-slate-600">·</span>
            <span className={telemetry.verticalSpeedFpm < -800 ? 'text-rose-400' : 'text-slate-300'}>
              {telemetry.verticalSpeedFpm >= 0 ? '+' : ''}
              {telemetry.verticalSpeedFpm} FPM
            </span>
          </div>
        </div>
      </div>

      {/* Top-Left Cluster: Active Runway Origin, Distance/Fuel, Traffic, Weather & ATC COM1 */}
      <div className="pointer-events-auto fixed left-4 top-4 flex flex-col items-start gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-2.5 rounded-xl border border-slate-700/70 bg-[#0a0f17]/90 px-3.5 py-2 shadow-lg">
            <div className="min-w-0">
              <div
                className="truncate max-w-[205px] text-sm font-bold text-white"
                style={{ fontFamily: 'var(--font-display)' }}
              >
                {activeRunway.icao} · {activeRunway.runwayId}
              </div>
              <div className="font-mono text-[11px] text-slate-400 tabular-nums">
                {telemetry.distanceNm.toFixed(1)} NM · {Math.round(telemetry.fuelLbs)} LB FUEL
              </div>
            </div>

            <button
              type="button"
              tabIndex={-1}
              onClick={(e) => {
                e.currentTarget.blur();
                onRollRunway();
              }}
              title="Relocate to a new random global airport runway"
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-[#111824] px-2.5 py-1.5 text-xs font-medium text-slate-200 transition-colors hover:border-amber-500/70 hover:text-white whitespace-nowrap shrink-0"
            >
              <Shuffle className="h-3.5 w-3.5 text-amber-400" />
              New Runway
            </button>

            <button
              type="button"
              tabIndex={-1}
              data-testid="traffic-drawer-toggle"
              onClick={(e) => {
                e.currentTarget.blur();
                onToggleTrafficDrawer();
              }}
              className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                trafficDrawerOpen
                  ? 'border-sky-400 bg-sky-500/20 text-sky-200'
                  : 'border-slate-700 bg-[#111824] text-slate-200 hover:border-sky-400/70'
              }`}
            >
              <Plane className="h-3.5 w-3.5 text-sky-400" />
              Traffic ({liveTraffic.length})
            </button>
          </div>

          <div
            className="hidden lg:flex items-center gap-2 rounded-xl border border-slate-700/70 bg-[#0a0f17]/90 px-3 py-2 font-mono text-xs text-slate-200 shadow-lg tabular-nums"
            data-testid="hud-live-conditions"
          >
            <CloudSun className="h-3.5 w-3.5 text-emerald-400 shrink-0" />
            <span>
              {atmosphere.localTimeStr} {atmosphere.timezoneLabel}
            </span>
            <span className="text-slate-600">·</span>
            <span className="text-emerald-300">{atmosphere.weatherLabel}</span>
            {atmosphere.temperatureC !== null && (
              <>
                <span className="text-slate-600">·</span>
                <span>{Math.round(atmosphere.temperatureC)}°C</span>
              </>
            )}
            {atmosphere.windSpeedKts !== null && (
              <>
                <span className="text-slate-600">·</span>
                <span>{atmosphere.windSpeedKts} KT</span>
              </>
            )}
          </div>
        </div>

        {/* Live ATC Tower Radio COM1 Bar */}
        {latestAtc && (
          <button
            type="button"
            tabIndex={-1}
            data-testid="atc-radio-bar"
            onClick={(e) => {
              e.currentTarget.blur();
              onCockpitControl('atcTalk');
            }}
            title="Click or press [T] for ATC traffic vector"
            className={`flex max-w-2xl items-start gap-2 rounded-lg border px-3 py-1.5 text-left font-mono text-[11px] leading-snug shadow-md transition-colors ${
              latestAtc.urgent
                ? 'border-amber-500/80 bg-[#1c1409]/92 text-amber-200'
                : 'border-slate-700/70 bg-[#0a0f17]/88 text-emerald-300 hover:border-emerald-400/70'
            }`}
          >
            <Radio className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-400" />
            <span className="font-bold text-white shrink-0">[{latestAtc.station}]</span>
            <span className="line-clamp-2">{latestAtc.text}</span>
          </button>
        )}
      </div>

      {/* Live ADS-B Flight Interceptor Drawer */}
      {trafficDrawerOpen && (
        <div
          data-testid="live-traffic-drawer"
          className="pointer-events-auto fixed left-4 top-28 z-30 w-full max-w-sm rounded-2xl border border-slate-700/80 bg-[#0b111c]/95 p-3.5 shadow-2xl"
        >
          <div className="mb-2.5 flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Plane className="h-4 w-4 text-sky-400" />
              <h3
                className="text-sm font-bold text-white"
                style={{ fontFamily: 'var(--font-display)' }}
              >
                Live Airspace ({liveTraffic.length})
              </h3>
            </div>
            <button
              type="button"
              onClick={onToggleTrafficDrawer}
              aria-label="Close live traffic list"
              className="rounded p-1 text-slate-400 hover:bg-slate-800 hover:text-white"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
          {liveTraffic.length === 0 ? (
            <p className="py-4 text-center text-xs text-slate-400">
              Scanning live ADS-B transponders in sector...
            </p>
          ) : (
            <div className="max-h-64 space-y-1.5 overflow-y-auto pr-1">
              {liveTraffic.slice(0, 12).map((ac) => (
                <div
                  key={ac.hex}
                  className="flex items-center justify-between gap-2 rounded-lg border border-slate-800 bg-[#080c12] px-2.5 py-2"
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5 font-mono text-xs font-bold text-white">
                      <span>{ac.callsign}</span>
                      <span className="text-[10px] font-medium text-sky-400">
                        {ac.aircraftType}
                      </span>
                      <span className="text-[10px] text-slate-500">{ac.phase}</span>
                    </div>
                    <div className="font-mono text-[11px] text-slate-400 tabular-nums">
                      {ac.altitudeFt.toLocaleString()} FT · {Math.round(ac.speedKnots)} KT ·{' '}
                      {ac.distNm} NM
                    </div>
                  </div>
                  <button
                    type="button"
                    tabIndex={-1}
                    onClick={(e) => {
                      e.currentTarget.blur();
                      onInterceptFlight(ac);
                    }}
                    className="inline-flex shrink-0 items-center gap-1 rounded-md border border-amber-500/70 bg-amber-500/15 px-2.5 py-1 font-mono text-[11px] font-semibold text-amber-300 hover:bg-amber-500 hover:text-[#080c12] whitespace-nowrap"
                  >
                    <Crosshair className="h-3 w-3" />
                    Intercept
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Top-Right Cluster: Camera Toggle & Utility Controls */}
      <div className="pointer-events-auto fixed right-4 top-4 flex items-center gap-2">
        <button
          type="button"
          tabIndex={-1}
          onClick={(e) => {
            e.currentTarget.blur();
            onToggleCamera();
          }}
          data-testid="camera-mode-toggle"
          title="Toggle Cockpit / Chase Camera [V] · Drag in Cockpit to Look Around"
          className="inline-flex items-center gap-1.5 rounded-xl border border-slate-700/70 bg-[#0a0f17]/90 px-3 py-2 text-xs font-semibold text-slate-100 shadow-lg transition-colors hover:border-amber-500/70 hover:text-amber-400 whitespace-nowrap shrink-0"
        >
          <Eye className="h-3.5 w-3.5 text-amber-400" />
          {cameraMode === 'cockpit' ? 'Cockpit [V]' : 'Chase [V]'}
        </button>

        <div className="flex items-center gap-1.5 rounded-xl border border-slate-700/70 bg-[#0a0f17]/90 p-1.5 shadow-lg">
          <button
            type="button"
            tabIndex={-1}
            onClick={(e) => {
              e.currentTarget.blur();
              onToggleMute();
            }}
            aria-label={muted ? 'Unmute flight audio' : 'Mute flight audio'}
            title="Mute / Unmute [M]"
            className="flex h-8 w-8 items-center justify-center rounded-lg text-slate-200 transition-colors hover:bg-slate-800 hover:text-amber-400"
          >
            {muted ? <VolumeX className="h-4 w-4 text-rose-400" /> : <Volume2 className="h-4 w-4" />}
          </button>

          <button
            type="button"
            tabIndex={-1}
            onClick={(e) => {
              e.currentTarget.blur();
              onReset();
            }}
            aria-label="Reset to runway threshold"
            title="Reset Runway [R]"
            className="flex h-8 w-8 items-center justify-center rounded-lg text-slate-200 transition-colors hover:bg-slate-800 hover:text-amber-400"
          >
            <RotateCcw className="h-4 w-4" />
          </button>

          <button
            type="button"
            tabIndex={-1}
            onClick={(e) => {
              e.currentTarget.blur();
              onPause();
            }}
            aria-label="Pause sortie"
            title="Pause [P / Esc]"
            className="flex h-8 w-8 items-center justify-center rounded-lg bg-slate-800 text-amber-400 transition-colors hover:bg-amber-500 hover:text-[#080c12]"
          >
            <Pause className="h-4 w-4" />
          </button>
        </div>
      </div>

      {/* Bottom-Left Cluster: Aircraft Subsystems Deck */}
      <div className="pointer-events-auto fixed bottom-4 left-4 flex flex-wrap items-center gap-1.5">
        <button
          type="button"
          tabIndex={-1}
          onClick={(e) => {
            e.currentTarget.blur();
            onTriggerAfterburner();
          }}
          className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 font-mono text-xs font-semibold shadow-lg transition-colors whitespace-nowrap shrink-0 ${
            afterburnerActive
              ? 'border-amber-400 bg-amber-500 text-[#080c12]'
              : 'border-slate-700/70 bg-[#0a0f17]/90 text-slate-100 hover:border-amber-500/70'
          }`}
        >
          <Flame className="h-3.5 w-3.5" />
          AB [E]
        </button>

        <button
          type="button"
          tabIndex={-1}
          data-testid="sys-gear-btn"
          onClick={(e) => {
            e.currentTarget.blur();
            onCockpitControl('gear');
          }}
          className={`rounded-lg border px-2.5 py-1.5 font-mono text-xs font-semibold shadow-lg transition-colors whitespace-nowrap shrink-0 ${
            sys.gearDown
              ? 'border-emerald-400 bg-emerald-500/20 text-emerald-300'
              : 'border-slate-700/70 bg-[#0a0f17]/90 text-slate-300 hover:border-slate-500'
          }`}
        >
          GEAR [G] {sys.gearDown ? 'DN' : 'UP'}
        </button>

        <button
          type="button"
          tabIndex={-1}
          data-testid="sys-flaps-btn"
          onClick={(e) => {
            e.currentTarget.blur();
            onCockpitControl('flaps');
          }}
          className={`rounded-lg border px-2.5 py-1.5 font-mono text-xs font-semibold shadow-lg transition-colors whitespace-nowrap shrink-0 ${
            sys.flapsStep > 0
              ? 'border-amber-400 bg-amber-500/20 text-amber-300'
              : 'border-slate-700/70 bg-[#0a0f17]/90 text-slate-300 hover:border-slate-500'
          }`}
        >
          FLAPS [F] {sys.flapsStep === 0 ? 'UP' : sys.flapsStep === 1 ? 'TO' : 'LDG'}
        </button>

        <button
          type="button"
          tabIndex={-1}
          data-testid="sys-airbrake-btn"
          onClick={(e) => {
            e.currentTarget.blur();
            onCockpitControl('airbrake');
          }}
          className={`rounded-lg border px-2.5 py-1.5 font-mono text-xs font-semibold shadow-lg transition-colors whitespace-nowrap shrink-0 ${
            sys.airbrake
              ? 'border-amber-400 bg-amber-500/20 text-amber-300'
              : 'border-slate-700/70 bg-[#0a0f17]/90 text-slate-300 hover:border-slate-500'
          }`}
        >
          BRK [B]
        </button>

        <button
          type="button"
          tabIndex={-1}
          onClick={(e) => {
            e.currentTarget.blur();
            onCockpitControl('canopy');
          }}
          className={`hidden sm:inline-block rounded-lg border px-2.5 py-1.5 font-mono text-xs font-semibold shadow-lg transition-colors whitespace-nowrap shrink-0 ${
            sys.canopyOpen
              ? 'border-sky-400 bg-sky-500/20 text-sky-300'
              : 'border-slate-700/70 bg-[#0a0f17]/90 text-slate-300 hover:border-slate-500'
          }`}
        >
          CANOPY [C]
        </button>

        <button
          type="button"
          tabIndex={-1}
          data-testid="sys-autopilot-btn"
          onClick={(e) => {
            e.currentTarget.blur();
            onToggleAutopilot('cruise');
          }}
          title="Auto Takeoff & Cruise Hold [U]"
          className={`rounded-lg border px-2.5 py-1.5 font-mono text-xs font-semibold shadow-lg transition-colors whitespace-nowrap shrink-0 ${
            autopilotMode === 'takeoff' || autopilotMode === 'cruise'
              ? 'border-sky-400 bg-sky-500/25 text-sky-200'
              : 'border-slate-700/70 bg-[#0a0f17]/90 text-slate-300 hover:border-sky-400/70'
          }`}
        >
          AP [U]
        </button>

        <button
          type="button"
          tabIndex={-1}
          data-testid="sys-autoland-btn"
          onClick={(e) => {
            e.currentTarget.blur();
            onToggleAutopilot('land');
          }}
          title="ILS Autoland to Active Runway [L]"
          className={`rounded-lg border px-2.5 py-1.5 font-mono text-xs font-semibold shadow-lg transition-colors whitespace-nowrap shrink-0 ${
            autopilotMode === 'land'
              ? 'border-emerald-400 bg-emerald-500/25 text-emerald-200'
              : 'border-slate-700/70 bg-[#0a0f17]/90 text-slate-300 hover:border-emerald-400/70'
          }`}
        >
          LAND [L]
        </button>

        <button
          type="button"
          tabIndex={-1}
          onClick={(e) => {
            e.currentTarget.blur();
            onCockpitControl('atcTalk');
          }}
          className="hidden md:inline-block rounded-lg border border-slate-700/70 bg-[#0a0f17]/90 px-2.5 py-1.5 font-mono text-xs font-semibold text-emerald-300 shadow-lg transition-colors hover:border-emerald-400 whitespace-nowrap shrink-0"
        >
          ATC [T]
        </button>

        <button
          type="button"
          tabIndex={-1}
          onClick={(e) => {
            e.currentTarget.blur();
            onCockpitControl('hudDeclutter');
          }}
          className="hidden md:inline-block rounded-lg border border-slate-700/70 bg-[#0a0f17]/90 px-2.5 py-1.5 font-mono text-xs font-semibold text-slate-300 shadow-lg transition-colors hover:border-slate-500 whitespace-nowrap shrink-0"
        >
          HUD [H]
        </button>
      </div>

      {/* Bottom-Right Cluster: Live Open-Source Satellite Radar */}
      <div className="fixed bottom-4 right-4 hidden sm:block">
        <OpenSatelliteRadar
          lat={telemetry.lat}
          lng={telemetry.lng}
          headingDeg={telemetry.headingDeg}
          traffic={liveTraffic}
          expanded={radarExpanded}
          onToggleExpand={onToggleRadar}
        />
      </div>
    </div>
  );
};
