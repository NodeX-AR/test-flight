import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type {
  AircraftState,
  AirportRunwaySpawn,
  AtcRadioMessage,
  AutopilotMode,
  CameraViewMode,
  CockpitControlId,
  FlightInputState,
  GameState,
  LiveMetarTelemetry,
  LiveTrafficFlight,
  LiveWeatherTelemetry,
} from './flight/types';
import { pickRandomAirportRunway } from './flight/airports';
import { computeAutopilotCommand } from './flight/autopilot';
import {
  computeAtmosphereFromLive,
  parseOpenMeteoResponse,
} from './flight/geoSolar';
import {
  GEAR_HEIGHT_M,
  clamp,
  createInitialAircraftState,
  createRunwayAircraftState,
  recenterLocalFlightSpace,
  stepFlightPhysics,
} from './flight/physics';
import {
  createThreeFlightController,
  type ScreenTrafficMarker,
  type ThreeFlightController,
} from './flight/threeScene';
import { TitleHangar } from './components/TitleHangar';
import { FlightHud } from './components/FlightHud';
import { PauseModal } from './components/PauseModal';
import { flightAudio } from './utils/audioSynth';
import {
  atcRadio,
  formatAtisBroadcast,
  formatDepartureHandover,
  formatInterceptVectorCall,
  formatRunwayIncursionWarning,
  formatTakeoffClearance,
  formatTrafficTowerChatter,
  formatTrafficTowerSpeech,
  resolveTowerStationName,
} from './utils/atcAudio';

const NEUTRAL_INPUT: FlightInputState = {
  pitchUp: false,
  pitchDown: false,
  bankLeft: false,
  bankRight: false,
  yawLeft: false,
  yawRight: false,
  throttleUp: false,
  throttleDown: false,
  afterburner: false,
  wheelBrake: false,
};

export default function App() {
  const initialAutostart = useMemo(() => {
    if (typeof window === 'undefined') return false;
    return new URLSearchParams(window.location.search).get('autostart') === '1';
  }, []);

  const [activeRunway, setActiveRunway] = useState<AirportRunwaySpawn>(() =>
    pickRandomAirportRunway(),
  );
  const [gameState, setGameState] = useState<GameState>(initialAutostart ? 'playing' : 'ready');
  const [cameraMode, setCameraMode] = useState<CameraViewMode>('cockpit');
  const [muted, setMuted] = useState(false);
  const [radarExpanded, setRadarExpanded] = useState(false);
  const [trafficDrawerOpen, setTrafficDrawerOpen] = useState(false);
  const [utcClock, setUtcClock] = useState<Date>(() => new Date());
  const [liveWeather, setLiveWeather] = useState<LiveWeatherTelemetry | null>(null);
  const [liveTraffic, setLiveTraffic] = useState<LiveTrafficFlight[]>([]);
  const [trafficMarkers, setTrafficMarkers] = useState<ScreenTrafficMarker[]>([]);
  const [atcLog, setAtcLog] = useState<AtcRadioMessage[]>([]);
  const [hoveredControl, setHoveredControl] = useState<{
    controlId: CockpitControlId;
    label: string;
  } | null>(null);
  const [wakeBanner, setWakeBanner] = useState<string | null>(null);
  const [runwayAlert, setRunwayAlert] = useState<string | null>(null);
  const [autopilotMode, setAutopilotMode] = useState<AutopilotMode>('off');
  const [autopilotStatus, setAutopilotStatus] = useState<string>('MANUAL');

  const [telemetry, setTelemetry] = useState<AircraftState>(() =>
    createRunwayAircraftState(activeRunway, 0),
  );

  // Refs for 60Hz Three.js & physics decoupling
  const gameStateRef = useRef<GameState>(gameState);
  const activeRunwayRef = useRef<AirportRunwaySpawn>(activeRunway);
  const autopilotModeRef = useRef<AutopilotMode>('off');
  const autopilotStatusRef = useRef<string>('MANUAL');
  const aircraftRef = useRef<AircraftState>(createRunwayAircraftState(activeRunway, 0));
  const inputRef = useRef<FlightInputState>({ ...NEUTRAL_INPUT });
  const keysHeldRef = useRef<Set<string>>(new Set());
  const mountRef = useRef<HTMLDivElement | null>(null);
  const threeRef = useRef<ThreeFlightController | null>(null);
  const horizonRef = useRef<HTMLDivElement | null>(null);
  const lastWeatherCoordRef = useRef<{ lat: number; lng: number } | null>(null);
  const liveWeatherRef = useRef<LiveWeatherTelemetry | null>(null);
  const liveMetarRef = useRef<LiveMetarTelemetry | null>(null);
  const liveTrafficRef = useRef<LiveTrafficFlight[]>([]);
  const atcLogRef = useRef<AtcRadioMessage[]>([]);
  const mutedRef = useRef<boolean>(muted);
  const wakeTimerRef = useRef<number>(0);
  const chatterIdxRef = useRef<number>(0);
  const eltPlayedRef = useRef<boolean>(false);
  const departureHandoverSentRef = useRef<boolean>(false);
  const runwayIncursionRef = useRef<{
    occupancySec: number;
    stage: 0 | 1 | 2;
    intruderHex: string | null;
    callsign: string;
  }>({
    occupancySec: 0,
    stage: 0,
    intruderHex: null,
    callsign: 'UAL902',
  });

  useEffect(() => {
    gameStateRef.current = gameState;
    document.body.dataset.state = gameState;
  }, [gameState]);

  useEffect(() => {
    activeRunwayRef.current = activeRunway;
  }, [activeRunway]);

  useEffect(() => {
    mutedRef.current = muted;
  }, [muted]);

  useEffect(() => {
    liveWeatherRef.current = liveWeather;
  }, [liveWeather]);

  const pushAtcTransmission = useCallback(
    (
      station: string,
      text: string,
      urgent = false,
      forceSpeech = false,
      spokenText?: string,
      isMilitaryUhf?: boolean,
    ) => {
      const entry = atcRadio.speakTransmission(station, text, {
        urgent,
        muted: mutedRef.current,
        forceSpeech,
        spokenText,
        isMilitaryUhf,
      });
      const updated = [entry, ...atcLogRef.current].slice(0, 16);
      atcLogRef.current = updated;
      setAtcLog(updated);
    },
    [],
  );

  // Real-time 1-second astronomical UTC clock tick for continuous live Earth lighting
  useEffect(() => {
    const timer = window.setInterval(() => {
      setUtcClock(new Date());
    }, 1_000);
    return () => window.clearInterval(timer);
  }, []);

  // Fetch live aviation METAR from open aviationweather.gov proxy
  const fetchMetarAt = useCallback(async (icao: string | undefined, lat: number, lng: number) => {
    try {
      const params = new URLSearchParams({
        lat: lat.toFixed(4),
        lng: lng.toFixed(4),
      });
      if (icao) params.set('ids', icao);
      const res = await fetch(`/api/aviation/metar?${params.toString()}`);
      if (!res.ok) return;
      const json = (await res.json()) as { metar?: LiveMetarTelemetry | null };
      if (json.metar) {
        liveMetarRef.current = json.metar;
        threeRef.current?.setLiveMetar(json.metar);
      }
    } catch {
      // Keep weather telemetry fallback gracefully
    }
  }, []);

  // Fetch real live Open-Meteo weather & timezone for any coordinate on Earth
  const fetchWeatherAt = useCallback(async (lat: number, lng: number) => {
    lastWeatherCoordRef.current = { lat, lng };
    try {
      const res = await fetch(`/api/weather?lat=${lat.toFixed(4)}&lng=${lng.toFixed(4)}`);
      if (!res.ok) return;
      const json = await res.json();
      const parsed = parseOpenMeteoResponse(json);
      if (parsed) {
        setLiveWeather(parsed);
      }
    } catch {
      // Astronomical solar fallback continues seamlessly if offline
    }
  }, []);

  // Fetch real live ADS-B 3D traffic around any coordinate on Earth
  const fetchTrafficAt = useCallback(async (lat: number, lng: number) => {
    try {
      const res = await fetch(
        `/api/traffic?lat=${lat.toFixed(4)}&lng=${lng.toFixed(4)}&dist=95`,
      );
      if (!res.ok) return;
      const json = (await res.json()) as { flights?: LiveTrafficFlight[] };
      const flights = Array.isArray(json.flights) ? json.flights : [];
      const activeIntruderHex = runwayIncursionRef.current.intruderHex;
      const activeIntruder = activeIntruderHex
        ? liveTrafficRef.current.find((f) => f.hex === activeIntruderHex)
        : undefined;
      const merged = activeIntruder
        ? [activeIntruder, ...flights.filter((f) => f.hex !== activeIntruder.hex)]
        : flights;
      liveTrafficRef.current = merged;
      setLiveTraffic(merged);
      threeRef.current?.updateLiveTraffic(merged);
    } catch {
      // Keep last known contacts gracefully
    }
  }, []);

  useEffect(() => {
    fetchWeatherAt(activeRunway.lat, activeRunway.lng);
    fetchMetarAt(activeRunway.icao, activeRunway.lat, activeRunway.lng);
    fetchTrafficAt(activeRunway.lat, activeRunway.lng);
  }, [fetchTrafficAt, fetchWeatherAt, fetchMetarAt, activeRunway.icao, activeRunway.lat, activeRunway.lng]);

  // Poll live traffic every 8s and refresh live regional weather/METAR every 3m during flight
  useEffect(() => {
    if (gameState !== 'playing') return;
    const trafficInterval = window.setInterval(() => {
      const ac = aircraftRef.current;
      fetchTrafficAt(ac.lat, ac.lng);
    }, 8_000);
    const weatherInterval = window.setInterval(() => {
      const ac = aircraftRef.current;
      fetchWeatherAt(ac.lat, ac.lng);
      fetchMetarAt(undefined, ac.lat, ac.lng);
    }, 180_000);
    return () => {
      window.clearInterval(trafficInterval);
      window.clearInterval(weatherInterval);
    };
  }, [fetchMetarAt, fetchTrafficAt, fetchWeatherAt, gameState]);

  // Periodic realistic ATC radio advisories addressed exclusively to Aether One
  useEffect(() => {
    if (gameState !== 'playing') return;
    const interval = window.setInterval(() => {
      if (runwayIncursionRef.current.stage > 0) return;

      const idx = chatterIdxRef.current;
      chatterIdxRef.current += 1;
      const airports = threeRef.current?.getAirports() ?? [];
      const station = resolveTowerStationName(airports, activeRunwayRef.current.name);

      if (idx % 4 === 2) {
        const atis = formatAtisBroadcast(
          activeRunwayRef.current,
          liveWeatherRef.current,
          liveMetarRef.current,
        );
        pushAtcTransmission(
          `${activeRunwayRef.current.icao} ATIS`,
          atis.displayText,
          false,
          false,
          atis.spokenText,
          false,
        );
        return;
      }

      const list = liveTrafficRef.current;
      if (list.length === 0) return;
      const flight = list[idx % Math.min(list.length, 8)];
      const ac = aircraftRef.current;
      const text = formatTrafficTowerChatter(flight, station, ac.lat, ac.lng, ac.headingDeg);
      const spokenText = formatTrafficTowerSpeech(flight, station, ac.lat, ac.lng, ac.headingDeg);
      pushAtcTransmission(station, text, false, false, spokenText, flight.category === 'fighter');
    }, 18_000);
    return () => window.clearInterval(interval);
  }, [gameState, pushAtcTransmission]);

  // Poll regional weather & METAR dynamically as jet travels (>0.25 deg ~28 km)
  useEffect(() => {
    if (gameState !== 'playing') return;
    const prev = lastWeatherCoordRef.current;
    if (
      !prev ||
      Math.abs(telemetry.lat - prev.lat) > 0.25 ||
      Math.abs(telemetry.lng - prev.lng) > 0.25
    ) {
      fetchWeatherAt(telemetry.lat, telemetry.lng);
      fetchMetarAt(undefined, telemetry.lat, telemetry.lng);
    }
  }, [fetchWeatherAt, fetchMetarAt, gameState, telemetry.lat, telemetry.lng]);

  const activeCoords =
    gameState === 'playing' || gameState === 'crashing'
      ? { lat: telemetry.lat, lng: telemetry.lng }
      : { lat: activeRunway.lat, lng: activeRunway.lng };

  const liveAtmosphere = useMemo(
    () => computeAtmosphereFromLive(activeCoords.lat, activeCoords.lng, utcClock, liveWeather),
    [activeCoords.lat, activeCoords.lng, utcClock, liveWeather],
  );

  const toggleAutopilot = useCallback(
    (requested: 'cruise' | 'land') => {
      const ac = aircraftRef.current;
      const airports = threeRef.current?.getAirports() ?? [];
      const station = resolveTowerStationName(airports, activeRunwayRef.current.name);
      flightAudio.playSwitchClick();

      if (requested === 'land') {
        if (autopilotModeRef.current === 'land') {
          autopilotModeRef.current = 'off';
          autopilotStatusRef.current = 'MANUAL';
          setAutopilotMode('off');
          setAutopilotStatus('MANUAL');
          pushAtcTransmission('AETHER-1', 'Autoland disengaged, manual approach.', false, true);
          return;
        }
        autopilotModeRef.current = 'land';
        autopilotStatusRef.current = `ILS ${activeRunwayRef.current.runwayId}`;
        setAutopilotMode('land');
        setAutopilotStatus(autopilotStatusRef.current);
        pushAtcTransmission(
          station,
          `Aether One, coupled ILS autoland to ${activeRunwayRef.current.icao} runway ${activeRunwayRef.current.runwayId}.`,
          false,
          true,
        );
        return;
      }

      if (autopilotModeRef.current !== 'off') {
        autopilotModeRef.current = 'off';
        autopilotStatusRef.current = 'MANUAL';
        setAutopilotMode('off');
        setAutopilotStatus('MANUAL');
        pushAtcTransmission('AETHER-1', 'Autopilot disengaged, manual controls.', false, true);
      } else {
        const nextAp: AutopilotMode = ac.onGround ? 'takeoff' : 'cruise';
        autopilotModeRef.current = nextAp;
        autopilotStatusRef.current = nextAp === 'takeoff' ? 'AUTO TAKEOFF' : 'CRUISE HOLD';
        setAutopilotMode(nextAp);
        setAutopilotStatus(autopilotStatusRef.current);
        pushAtcTransmission(
          'AETHER-1',
          nextAp === 'takeoff'
            ? `DFCS autopilot engaged for automatic takeoff and climb off ${activeRunwayRef.current.runwayId}.`
            : 'DFCS autopilot engaged, holding terrain-clear cruise altitude and speed.',
          false,
          true,
        );
      }
    },
    [pushAtcTransmission],
  );

  // Interactive 3D Cockpit + HUD Systems Switch Handler
  const handleCockpitControl = useCallback(
    (controlId: CockpitControlId) => {
      const prev = aircraftRef.current;
      const sys = { ...prev.systems };
      const airports = threeRef.current?.getAirports() ?? [];
      const station = resolveTowerStationName(airports, activeRunwayRef.current.name);

      switch (controlId) {
        case 'autopilot': {
          toggleAutopilot('cruise');
          return;
        }
        case 'gear': {
          sys.gearDown = !sys.gearDown;
          flightAudio.playGearCycle();
          pushAtcTransmission(
            'AETHER-1',
            sys.gearDown ? 'Landing gear selected down, three green.' : 'Gear up and locked.',
            false,
            false,
          );
          break;
        }
        case 'flaps': {
          sys.flapsStep = ((sys.flapsStep + 1) % 3) as 0 | 1 | 2;
          flightAudio.playSwitchClick();
          break;
        }
        case 'airbrake': {
          sys.airbrake = !sys.airbrake;
          flightAudio.playSwitchClick();
          break;
        }
        case 'canopy': {
          if (prev.speedKnots < 60) {
            sys.canopyOpen = !sys.canopyOpen;
            flightAudio.playSwitchClick();
          } else {
            flightAudio.playSwitchClick();
            pushAtcTransmission(
              'JET SYS',
              'Canopy lock safety engaged above 60 KT.',
              true,
              false,
            );
          }
          break;
        }
        case 'masterArm': {
          sys.masterArm = !sys.masterArm;
          flightAudio.playSwitchClick();
          break;
        }
        case 'hudDeclutter': {
          sys.hudDeclutter = !sys.hudDeclutter;
          flightAudio.playSwitchClick();
          break;
        }
        case 'cautionAck': {
          sys.cautionSilenced = !sys.cautionSilenced;
          flightAudio.playSwitchClick();
          break;
        }
        case 'leftMfd': {
          const order: Array<typeof sys.leftMfdPage> = ['radar', 'traffic', 'airport'];
          sys.leftMfdPage = order[(order.indexOf(sys.leftMfdPage) + 1) % order.length];
          flightAudio.playSwitchClick();
          break;
        }
        case 'rightMfd': {
          const order: Array<typeof sys.rightMfdPage> = ['engines', 'fcs', 'atc'];
          sys.rightMfdPage = order[(order.indexOf(sys.rightMfdPage) + 1) % order.length];
          flightAudio.playSwitchClick();
          break;
        }
        case 'throttleInc': {
          aircraftRef.current = { ...prev, throttle: clamp(prev.throttle + 0.14, 0, 1) };
          flightAudio.playSwitchClick();
          setTelemetry(aircraftRef.current);
          return;
        }
        case 'throttleDec': {
          aircraftRef.current = { ...prev, throttle: clamp(prev.throttle - 0.14, 0, 1) };
          flightAudio.playSwitchClick();
          setTelemetry(aircraftRef.current);
          return;
        }
        case 'atcTalk': {
          flightAudio.playSwitchClick();
          const target = liveTrafficRef.current[0];
          if (target) {
            const msg = formatInterceptVectorCall(
              prev.headingDeg,
              prev.lat,
              prev.lng,
              target,
              station,
            );
            pushAtcTransmission('OVERLORD AWACS', msg, false, true, msg, true);
          } else {
            const clearMsg = `Aether One, ${station}, picture clean, no contacts inside 40 miles. Cleared own navigation.`;
            pushAtcTransmission(
              station,
              clearMsg,
              false,
              true,
              clearMsg,
              true,
            );
          }
          return;
        }
      }

      aircraftRef.current = { ...prev, systems: sys };
      setTelemetry(aircraftRef.current);
    },
    [pushAtcTransmission, toggleAutopilot],
  );

  const cockpitControlRef = useRef(handleCockpitControl);
  cockpitControlRef.current = handleCockpitControl;
  const toggleAutopilotRef = useRef(toggleAutopilot);
  toggleAutopilotRef.current = toggleAutopilot;

  // Mount Three.js once for Real Satellite World + 3D Cockpit + Buildings + Runway + Crashes
  useEffect(() => {
    const container = mountRef.current;
    if (!container) return;

    const ctrl = createThreeFlightController(
      container,
      { lat: activeRunway.lat, lng: activeRunway.lng },
      activeRunway.biome,
      liveAtmosphere,
      {
        onCockpitHover: (hit) => setHoveredControl(hit),
        onCockpitClick: (controlId) => cockpitControlRef.current(controlId),
      },
    );
    ctrl.setActiveRunway(activeRunway);
    threeRef.current = ctrl;

    const ro = new ResizeObserver((entries) => {
      for (const entry of entries) {
        const { width, height } = entry.contentRect;
        ctrl.resize(width, height);
      }
    });
    ro.observe(container);

    let rafId = 0;
    let timerId = 0;
    let disposed = false;
    let lastTime = performance.now();
    let lastHudSync = 0;

    const scheduleNext = (didRenderWebGL: boolean) => {
      if (disposed) return;
      if (didRenderWebGL && ctrl.isSoftwareGl) {
        timerId = ctrl.afterDraw(tick);
      } else {
        rafId = window.requestAnimationFrame(tick);
      }
    };

    const tick = () => {
      if (disposed) return;
      const now = performance.now();
      const rawDt = (now - lastTime) / 1000;
      lastTime = now;
      const clampedDt = Math.min(rawDt, 0.05);

      const currentState = gameStateRef.current;
      let didRenderWebGL = false;

      if (currentState === 'ready') {
        // Live 3D runway cockpit preview while waiting for pilot to take controls
        const groundY = ctrl.sampleTerrainHeight(0, 0);
        if (Math.abs(aircraftRef.current.y - (groundY + GEAR_HEIGHT_M)) > 0.1) {
          aircraftRef.current = {
            ...aircraftRef.current,
            y: groundY + GEAR_HEIGHT_M,
          };
        }
        const updatedTraffic = ctrl.stepTraffic(clampedDt);
        liveTrafficRef.current = updatedTraffic;
        ctrl.renderFrame(
          aircraftRef.current,
          NEUTRAL_INPUT,
          clampedDt,
          updatedTraffic,
          atcLogRef.current,
        );
        didRenderWebGL = true;
      } else if (currentState === 'playing') {
        const updatedTraffic = ctrl.stepTraffic(clampedDt);
        liveTrafficRef.current = updatedTraffic;

        let prevAircraft = aircraftRef.current;
        const groundElevationM = ctrl.sampleTerrainHeight(prevAircraft.x, prevAircraft.z);
        const onRunwaySurface = ctrl.isOnRunwaySurface(prevAircraft.x, prevAircraft.z);
        const isWater = ctrl.isWaterAt(prevAircraft.x, prevAircraft.z);
        const w = liveWeatherRef.current;

        let effectiveInput = inputRef.current;
        const apMode = autopilotModeRef.current;
        if (apMode !== 'off') {
          const apCmd = computeAutopilotCommand(
            prevAircraft,
            apMode,
            activeRunwayRef.current,
            groundElevationM,
          );
          effectiveInput = apCmd.input;
          autopilotStatusRef.current = apCmd.statusLabel;

          if (apCmd.systemsPatch) {
            prevAircraft = {
              ...prevAircraft,
              systems: {
                ...prevAircraft.systems,
                gearDown: apCmd.systemsPatch.gearDown ?? prevAircraft.systems.gearDown,
                flapsStep: apCmd.systemsPatch.flapsStep ?? prevAircraft.systems.flapsStep,
                airbrake: apCmd.systemsPatch.airbrake ?? prevAircraft.systems.airbrake,
                canopyOpen: apCmd.systemsPatch.canopyOpen ?? prevAircraft.systems.canopyOpen,
              },
            };
          }

          if (apCmd.nextMode !== apMode) {
            autopilotModeRef.current = apCmd.nextMode;
            setAutopilotMode(apCmd.nextMode);
            if (apCmd.nextMode === 'cruise') {
              pushAtcTransmission(
                'AETHER-1',
                'Takeoff climb complete, autopilot coupled cruise hold.',
                false,
                true,
              );
            } else if (apCmd.nextMode === 'off') {
              pushAtcTransmission(
                'AETHER-1',
                'Autoland complete, full stop on runway.',
                false,
                true,
              );
            }
          }
        }

        let {
          state: nextState,
          justTouchedDown,
          justLiftedOff,
          wakeEvent,
        } = stepFlightPhysics(prevAircraft, effectiveInput, clampedDt, {
          groundElevationM,
          onRunwaySurface,
          isWater,
          windSpeedKts: w?.windSpeedKts,
          windDirectionDeg: w?.windDirectionDeg,
          buildings: ctrl.getBuildingColliders(),
          traffic: updatedTraffic,
        });

        // Consume one-shot triggers
        inputRef.current.afterburner = false;

        // Floating-origin recentering across the globe
        if (Math.hypot(nextState.x, nextState.z) > 10_000) {
          const recentered = recenterLocalFlightSpace(nextState);
          nextState = recentered.state;
          ctrl.setOrigin(nextState.lat, nextState.lng, false);
        }

        aircraftRef.current = nextState;

        if (justLiftedOff) {
          const airports = ctrl.getAirports();
          const station = resolveTowerStationName(airports, activeRunwayRef.current.name);
          const liftoffMsg = `Aether One, airborne off ${activeRunwayRef.current.runwayId}, gear cycle approved, climb runway heading.`;
          pushAtcTransmission(station, liftoffMsg, false, true, liftoffMsg, true);
        }

        if (!nextState.onGround && !departureHandoverSentRef.current && nextState.aglFt >= 1200) {
          departureHandoverSentRef.current = true;
          const airports = ctrl.getAirports();
          const station = resolveTowerStationName(airports, activeRunwayRef.current.name);
          const handover = formatDepartureHandover(
            activeRunwayRef.current,
            nextState.speedKnots,
            nextState.altitudeFt,
          );
          pushAtcTransmission(station, handover.displayText, false, false, handover.spokenText, false);
        }

        if (justTouchedDown) {
          ctrl.spawnTouchdownSmoke(nextState);
          flightAudio.playTouchdownChirp();
          const airports = ctrl.getAirports();
          const station = resolveTowerStationName(airports, activeRunwayRef.current.name);
          const ldgMsg = 'Aether One, touchdown confirmed. Apply wheel brakes [Space] and speedbrakes [B].';
          pushAtcTransmission(station, ldgMsg, false, true, 'Aether One, touchdown confirmed, roll out to clear.', false);
        }

        if (wakeEvent) {
          ctrl.setWakeShake(wakeEvent.intensity);
          flightAudio.playFlybyPass(wakeEvent.intensity, wakeEvent.panStereo);
          setWakeBanner(`JET WASH · PASSING ${wakeEvent.callsign} (${wakeEvent.distM}m)`);
          window.clearTimeout(wakeTimerRef.current);
          wakeTimerRef.current = window.setTimeout(() => setWakeBanner(null), 2100);
        }

        // GPWS Terrain audio warning
        if (
          !nextState.onGround &&
          nextState.aglFt < 300 &&
          nextState.verticalSpeedFpm < -650 &&
          !nextState.systems.gearDown &&
          !nextState.systems.cautionSilenced &&
          !nextState.crashed
        ) {
          flightAudio.playPullUpAlarm();
        }

        if (nextState.crashed && nextState.crashReport) {
          eltPlayedRef.current = false;
          autopilotModeRef.current = 'off';
          autopilotStatusRef.current = 'MANUAL';
          setAutopilotMode('off');
          setAutopilotStatus('MANUAL');
          runwayIncursionRef.current.occupancySec = 0;
          runwayIncursionRef.current.stage = 0;
          setRunwayAlert(null);
          ctrl.triggerCrashEffect(nextState, nextState.crashReport);
          flightAudio.playCrashExplosion(nextState.crashReport.cause);
          flightAudio.stopTurbine();
          setTelemetry(nextState);
          setTrafficMarkers([]);
          const airports = ctrl.getAirports();
          const station = resolveTowerStationName(airports, activeRunwayRef.current.name);
          pushAtcTransmission(
            station,
            `MAYDAY MAYDAY — Aether One ${nextState.crashReport.title} at ${nextState.crashReport.impactSpeedKts} KT!`,
            true,
            true,
          );
          setGameState('crashing');
        } else {
          // Runway Incursion Escalation: sitting slow/idle on an active runway triggers an inbound landing jet
          const inc = runwayIncursionRef.current;
          const slowOnRunway = nextState.onGround && onRunwaySurface && nextState.speedKnots < 95;
          const airborneOrClear = (!nextState.onGround && nextState.aglFt > 38) || !onRunwaySurface;

          if (airborneOrClear) {
            if (inc.stage > 0) {
              const airports = ctrl.getAirports();
              const station = resolveTowerStationName(airports, activeRunwayRef.current.name);
              const clearMsg = `Aether One, clear of ${activeRunwayRef.current.runwayId} — ${inc.callsign} safely landing behind you.`;
              pushAtcTransmission(station, clearMsg, false, true, clearMsg, false);
              setRunwayAlert(null);
            }
            inc.occupancySec = 0;
            inc.stage = 0;
            inc.intruderHex = null;
          } else if (slowOnRunway || inc.stage > 0) {
            inc.occupancySec += clampedDt;

            if (inc.stage === 0 && inc.occupancySec >= 7.0) {
              inc.stage = 1;
              inc.intruderHex = 'rwy-inc-01';
              const rwy = activeRunwayRef.current;
              const hdgRad = (rwy.headingDeg * Math.PI) / 180;
              const distBackM = 1950;
              const dNorthM = -Math.cos(hdgRad) * distBackM;
              const dEastM = -Math.sin(hdgRad) * distBackM;
              const intruderLat = clamp(nextState.lat + dNorthM / 111320, -85, 85);
              const intruderLng =
                nextState.lng +
                dEastM / (111320 * Math.max(0.2, Math.cos((nextState.lat * Math.PI) / 180)));
              const intruderAltFt = Math.max(200, Math.round(rwy.elevationFt + 365));
              const callsignPool = ['UAL902', 'DAL184', 'BAW217', 'AFR068', 'ANA105'];
              const callsign =
                callsignPool[Math.abs(Math.round(rwy.lat * 100)) % callsignPool.length];
              inc.callsign = callsign;

              const intruderFlight: LiveTrafficFlight = {
                hex: 'rwy-inc-01',
                callsign,
                registration: 'N772UA',
                aircraftType: 'B77W',
                category: 'heavy',
                lat: intruderLat,
                lng: intruderLng,
                altitudeFt: intruderAltFt,
                speedKnots: 155,
                headingDeg: rwy.headingDeg,
                verticalRateFpm: -860,
                rollDeg: 0,
                squawk: '1200',
                phase: 'LANDING',
                distNm: Number((distBackM / 1852).toFixed(1)),
              };

              const nextList = [
                intruderFlight,
                ...liveTrafficRef.current.filter((f) => f.hex !== 'rwy-inc-01'),
              ];
              liveTrafficRef.current = nextList;
              setLiveTraffic(nextList);
              ctrl.updateLiveTraffic(nextList);

              const airports = ctrl.getAirports();
              const station = resolveTowerStationName(airports, rwy.name);
              const warn = formatRunwayIncursionWarning(station, rwy, callsign, 'B77W', 1.1, 1);
              pushAtcTransmission(station, warn.displayText, true, true, warn.spokenText, false);
              setRunwayAlert(
                `TRAFFIC SHORT FINAL · ${callsign} (B77W) INBOUND ${rwy.runwayId} — TAKE OFF NOW!`,
              );
            } else if (inc.stage === 1 && inc.occupancySec >= 16.5) {
              inc.stage = 2;
              const rwy = activeRunwayRef.current;
              const airports = ctrl.getAirports();
              const station = resolveTowerStationName(airports, rwy.name);
              const warn = formatRunwayIncursionWarning(station, rwy, inc.callsign, 'B77W', 0.4, 2);
              pushAtcTransmission(station, warn.displayText, true, true, warn.spokenText, true);
              flightAudio.playPullUpAlarm();
              setRunwayAlert(
                `EXPEDITE! ${inc.callsign} TOUCHING DOWN BEHIND YOU — FULL AFTERBURNER [E]!`,
              );
            }
          }

          flightAudio.updateTurbine(
            nextState.throttle,
            nextState.afterburnerTimer > 0,
            false,
          );
          flightAudio.updateRolloutRumble(nextState.speedKnots, nextState.onGround, false);
        }

        if (horizonRef.current) {
          const pitchPx = nextState.pitchDeg * 1.1;
          horizonRef.current.style.transform = `rotate(${(-nextState.rollDeg).toFixed(2)}deg) translateY(${pitchPx.toFixed(1)}px)`;
        }

        const markers = ctrl.renderFrame(
          aircraftRef.current,
          inputRef.current,
          clampedDt,
          updatedTraffic,
          atcLogRef.current,
        );
        didRenderWebGL = true;

        if (now - lastHudSync > 95) {
          lastHudSync = now;
          setTelemetry(nextState);
          setTrafficMarkers(markers);
          if (autopilotModeRef.current !== 'off') {
            setAutopilotStatus(autopilotStatusRef.current);
          }
        }
      } else if (currentState === 'crashing') {
        const updatedTraffic = ctrl.stepTraffic(clampedDt);
        liveTrafficRef.current = updatedTraffic;
        ctrl.renderFrame(
          aircraftRef.current,
          NEUTRAL_INPUT,
          clampedDt,
          updatedTraffic,
          atcLogRef.current,
        );
        didRenderWebGL = true;

        const crashElapsed = ctrl.getCrashElapsed();
        if (crashElapsed >= 2.2 && !eltPlayedRef.current) {
          eltPlayedRef.current = true;
          flightAudio.playEltBeacon();
        }
        if (crashElapsed >= 3.5) {
          setGameState('gameover');
        }
      } else {
        flightAudio.updateTurbine(0.2, false, true);
        flightAudio.updateRolloutRumble(0, false, true);
      }

      scheduleNext(didRenderWebGL);
    };

    rafId = window.requestAnimationFrame(tick);

    return () => {
      disposed = true;
      window.cancelAnimationFrame(rafId);
      window.clearTimeout(timerId);
      window.clearTimeout(wakeTimerRef.current);
      ro.disconnect();
      ctrl.dispose();
      threeRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Sync live solar/weather atmosphere into Three.js
  useEffect(() => {
    threeRef.current?.updateAtmosphere(liveAtmosphere, activeRunway.biome, null);
  }, [liveAtmosphere, activeRunway.biome]);

  useEffect(() => {
    threeRef.current?.setCameraMode(cameraMode);
  }, [cameraMode]);

  const placeAircraftOnRunway = useCallback((runway: AirportRunwaySpawn, clearTiles: boolean) => {
    departureHandoverSentRef.current = false;
    autopilotModeRef.current = 'off';
    autopilotStatusRef.current = 'MANUAL';
    setAutopilotMode('off');
    setAutopilotStatus('MANUAL');
    runwayIncursionRef.current = {
      occupancySec: 0,
      stage: 0,
      intruderHex: null,
      callsign: 'UAL902',
    };
    setRunwayAlert(null);
    const cleanedTraffic = liveTrafficRef.current.filter((f) => f.hex !== 'rwy-inc-01');
    liveTrafficRef.current = cleanedTraffic;
    setLiveTraffic(cleanedTraffic);
    threeRef.current?.updateLiveTraffic(cleanedTraffic);
    threeRef.current?.resetCrashEffect();
    if (clearTiles) {
      threeRef.current?.setOrigin(runway.lat, runway.lng, true);
    }
    threeRef.current?.setActiveRunway(runway);
    if (liveMetarRef.current) {
      threeRef.current?.setLiveMetar(liveMetarRef.current);
    }
    const groundY = threeRef.current?.sampleTerrainHeight(0, 0) ?? 0;
    const fresh = createRunwayAircraftState(runway, groundY);
    aircraftRef.current = fresh;
    setTelemetry(fresh);
    setTrafficMarkers([]);
  }, []);

  const launchSortie = useCallback(() => {
    if (document.activeElement instanceof HTMLElement) {
      document.activeElement.blur();
    }
    keysHeldRef.current.clear();
    inputRef.current = { ...NEUTRAL_INPUT };
    placeAircraftOnRunway(activeRunwayRef.current, false);
    flightAudio.startTurbine();
    setTrafficDrawerOpen(false);
    setGameState('playing');

    const airports = threeRef.current?.getAirports() ?? [];
    const station = resolveTowerStationName(airports, activeRunwayRef.current.name);
    const clearance = formatTakeoffClearance(
      station,
      activeRunwayRef.current,
      liveWeatherRef.current,
      liveMetarRef.current,
    );
    pushAtcTransmission(
      station,
      clearance.displayText,
      false,
      true,
      clearance.spokenText,
      false,
    );
  }, [placeAircraftOnRunway, pushAtcTransmission]);

  const rollNewRandomRunway = useCallback(
    (startPlayingImmediately: boolean) => {
      if (document.activeElement instanceof HTMLElement) {
        document.activeElement.blur();
      }
      keysHeldRef.current.clear();
      inputRef.current = { ...NEUTRAL_INPUT };

      const nextRunway = pickRandomAirportRunway(activeRunwayRef.current.icao);
      activeRunwayRef.current = nextRunway;
      liveMetarRef.current = null;
      threeRef.current?.setLiveMetar(null);
      setActiveRunway(nextRunway);
      setTrafficDrawerOpen(false);
      setCameraMode('cockpit');
      threeRef.current?.setCameraMode('cockpit');
      placeAircraftOnRunway(nextRunway, true);

      if (startPlayingImmediately) {
        flightAudio.startTurbine();
        setGameState('playing');
        const station = `${nextRunway.icao} TWR`;
        const clearance = formatTakeoffClearance(
          station,
          nextRunway,
          liveWeatherRef.current,
          null,
        );
        pushAtcTransmission(
          station,
          clearance.displayText,
          false,
          true,
          clearance.spokenText,
          false,
        );
      } else {
        setGameState('ready');
      }
    },
    [placeAircraftOnRunway, pushAtcTransmission],
  );

  const handleInterceptFlight = useCallback(
    (flight: LiveTrafficFlight) => {
      if (document.activeElement instanceof HTMLElement) {
        document.activeElement.blur();
      }
      keysHeldRef.current.clear();
      inputRef.current = { ...NEUTRAL_INPUT };
      threeRef.current?.resetCrashEffect();

      // Position fighter ~2.1 km behind and 130m left of live target along matching track
      const hdgRad = (flight.headingDeg * Math.PI) / 180;
      const offsetNorthM = -Math.cos(hdgRad) * 2100 + Math.sin(hdgRad) * 130;
      const offsetEastM = -Math.sin(hdgRad) * 2100 - Math.cos(hdgRad) * 130;

      const spawnLat = clamp(flight.lat + offsetNorthM / 111320, -85, 85);
      const spawnLng =
        flight.lng +
        offsetEastM / (111320 * Math.max(0.2, Math.cos((flight.lat * Math.PI) / 180)));

      const altFt = clamp(flight.altitudeFt, 950, 48000);
      const yMeters = clamp(altFt / 3.28084, 240, 14500);
      const overtakeSpeed = clamp(flight.speedKnots + 85, 290, 660);

      threeRef.current?.setOrigin(spawnLat, spawnLng, true);
      threeRef.current?.updateLiveTraffic(liveTrafficRef.current);

      const interceptState = createInitialAircraftState(
        { lat: spawnLat, lng: spawnLng },
        {
          headingDeg: flight.headingDeg,
          altitudeFt: altFt,
          y: yMeters,
          speedKnots: overtakeSpeed,
        },
      );
      aircraftRef.current = interceptState;
      setTelemetry(interceptState);
      setTrafficMarkers([]);
      setCameraMode('cockpit');
      threeRef.current?.setCameraMode('cockpit');
      flightAudio.startTurbine();
      setTrafficDrawerOpen(false);
      setGameState('playing');

      const airports = threeRef.current?.getAirports() ?? [];
      const station = resolveTowerStationName(airports, activeRunwayRef.current.name);
      pushAtcTransmission(
        station,
        `Intercept vector locked: ${flight.callsign} (${flight.aircraftType}) dead ahead 12 o'clock at ${altFt.toLocaleString()} feet, ${Math.round(flight.speedKnots)} knots.`,
        false,
        true,
      );
    },
    [pushAtcTransmission],
  );

  const triggerAfterburner = useCallback(() => {
    inputRef.current.afterburner = true;
    flightAudio.playAfterburnerKick();
  }, []);

  const toggleMute = useCallback(() => {
    setMuted((prev) => {
      const next = !prev;
      flightAudio.setMuted(next);
      if (next) atcRadio.stop();
      return next;
    });
  }, []);

  // Unified Military Flight Keyboard Controls
  useEffect(() => {
    const syncHeldInputs = () => {
      const held = keysHeldRef.current;
      inputRef.current.pitchUp = held.has('KeyW');
      inputRef.current.pitchDown = held.has('KeyS');
      inputRef.current.bankLeft = held.has('KeyA') || held.has('ArrowLeft');
      inputRef.current.bankRight = held.has('KeyD') || held.has('ArrowRight');
      inputRef.current.yawLeft = held.has('KeyZ');
      inputRef.current.yawRight = held.has('KeyX');
      inputRef.current.throttleUp = held.has('ArrowUp');
      inputRef.current.throttleDown = held.has('ArrowDown');
      inputRef.current.wheelBrake = held.has('Space');
    };

    const onKeyDown = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName;
      const typing = tag === 'INPUT' || tag === 'TEXTAREA';
      if (typing) return;

      if (gameStateRef.current === 'ready') {
        if (e.code === 'Enter' || e.code === 'Space') {
          e.preventDefault();
          launchSortie();
        }
        return;
      }

      if (e.code === 'KeyP' || e.code === 'Escape') {
        e.preventDefault();
        setGameState((prev) =>
          prev === 'playing' ? 'paused' : prev === 'paused' ? 'playing' : prev,
        );
        return;
      }

      if (gameStateRef.current !== 'playing') return;

      if (e.code === 'Space' || e.code === 'ArrowUp' || e.code === 'ArrowDown') {
        e.preventDefault();
      }

      if (!e.repeat) {
        if (e.code === 'KeyU') toggleAutopilotRef.current('cruise');
        if (e.code === 'KeyL') toggleAutopilotRef.current('land');
        if (
          (e.code === 'KeyW' || e.code === 'KeyS' || e.code === 'KeyA' || e.code === 'KeyD') &&
          autopilotModeRef.current !== 'off'
        ) {
          autopilotModeRef.current = 'off';
          autopilotStatusRef.current = 'MANUAL';
          setAutopilotMode('off');
          setAutopilotStatus('MANUAL');
        }
        if (e.code === 'KeyE') triggerAfterburner();
        if (e.code === 'KeyG') cockpitControlRef.current('gear');
        if (e.code === 'KeyF') cockpitControlRef.current('flaps');
        if (e.code === 'KeyB') cockpitControlRef.current('airbrake');
        if (e.code === 'KeyC') cockpitControlRef.current('canopy');
        if (e.code === 'KeyT') cockpitControlRef.current('atcTalk');
        if (e.code === 'KeyH') cockpitControlRef.current('hudDeclutter');
        if (e.code === 'KeyV') setCameraMode((m) => (m === 'cockpit' ? 'chase' : 'cockpit'));
        if (e.code === 'KeyM') toggleMute();
        if (e.code === 'KeyR') placeAircraftOnRunway(activeRunwayRef.current, true);
      }

      keysHeldRef.current.add(e.code);
      syncHeldInputs();
    };

    const onKeyUp = (e: KeyboardEvent) => {
      keysHeldRef.current.delete(e.code);
      syncHeldInputs();
    };

    const releaseAll = () => {
      keysHeldRef.current.clear();
      syncHeldInputs();
    };

    const onVisibilityChange = () => {
      if (document.hidden) releaseAll();
    };

    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    window.addEventListener('blur', releaseAll);
    document.addEventListener('visibilitychange', onVisibilityChange);

    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('blur', releaseAll);
      document.removeEventListener('visibilitychange', onVisibilityChange);
    };
  }, [launchSortie, placeAircraftOnRunway, toggleMute, triggerAfterburner]);

  return (
    <div className="relative h-screen w-screen overflow-hidden bg-[#080c12]">
      {/* Persistent Live 3D WebGL World + Interactive Cockpit + Runway */}
      <div
        ref={mountRef}
        data-testid="three-flight-canvas"
        className="absolute inset-0 h-full w-full block"
      />

      {/* Live Runway Readiness Overlay (Zero Place Selector) */}
      {gameState === 'ready' && (
        <TitleHangar
          runway={activeRunway}
          atmosphere={liveAtmosphere}
          trafficCount={liveTraffic.length}
          onLaunch={launchSortie}
          onRollRunway={() => rollNewRandomRunway(false)}
        />
      )}

      {/* Active HUD & Systems + Unobstructed Crash Black-Box Bar */}
      {(gameState === 'playing' || gameState === 'paused' || gameState === 'crashing') && (
        <FlightHud
          activeRunway={activeRunway}
          telemetry={telemetry}
          cameraMode={cameraMode}
          autopilotMode={autopilotMode}
          autopilotStatus={autopilotStatus}
          atmosphere={liveAtmosphere}
          muted={muted}
          radarExpanded={radarExpanded}
          isCrashing={gameState === 'crashing'}
          liveTraffic={liveTraffic}
          trafficMarkers={trafficMarkers}
          atcLog={atcLog}
          hoveredControl={hoveredControl}
          wakeBanner={wakeBanner}
          runwayAlert={runwayAlert}
          trafficDrawerOpen={trafficDrawerOpen}
          horizonRef={horizonRef}
          onTriggerAfterburner={triggerAfterburner}
          onCockpitControl={handleCockpitControl}
          onToggleAutopilot={toggleAutopilot}
          onToggleCamera={() => setCameraMode((m) => (m === 'cockpit' ? 'chase' : 'cockpit'))}
          onToggleMute={toggleMute}
          onToggleRadar={() => setRadarExpanded((v) => !v)}
          onToggleTrafficDrawer={() => setTrafficDrawerOpen((v) => !v)}
          onInterceptFlight={handleInterceptFlight}
          onPause={() => setGameState('paused')}
          onReset={() => placeAircraftOnRunway(activeRunway, true)}
          onRollRunway={() => rollNewRandomRunway(true)}
        />
      )}

      {/* Pause OR Black-Box Mishap Debrief Modal */}
      {(gameState === 'paused' || gameState === 'gameover') && (
        <PauseModal
          mode={gameState === 'gameover' ? 'gameover' : 'paused'}
          activeRunway={activeRunway}
          telemetry={telemetry}
          onResume={() => setGameState('playing')}
          onRestartSameRunway={() => {
            placeAircraftOnRunway(activeRunway, true);
            setCameraMode('cockpit');
            threeRef.current?.setCameraMode('cockpit');
            flightAudio.startTurbine();
            setGameState('playing');
          }}
          onNewRandomRunway={() => rollNewRandomRunway(true)}
        />
      )}
    </div>
  );
}
