import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { X } from 'lucide-react';
import type {
  AircraftState,
  AtcRadioMessage,
  CameraViewMode,
  CockpitControlId,
  DestinationScene,
  FlightInputState,
  GameState,
  LiveTrafficFlight,
  LiveWeatherTelemetry,
  UploadedPhotoSeed,
} from './flight/types';
import { PRESET_SCENES } from './flight/presets';
import { inferBiomeFromText } from './flight/geoTiles';
import {
  computeAtmosphereFromLive,
  parseOpenMeteoResponse,
} from './flight/geoSolar';
import {
  clamp,
  createInitialAircraftState,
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
import { OpenPlaceSearch, type SelectedRealPlace } from './components/OpenPlaceSearch';
import { flightAudio } from './utils/audioSynth';
import {
  atcRadio,
  formatInterceptVectorCall,
  formatTrafficTowerChatter,
  resolveTowerStationName,
} from './utils/atcAudio';
import { prepareSeedImage } from './utils/imagePrep';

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

  const [gameState, setGameState] = useState<GameState>(initialAutostart ? 'playing' : 'title');
  const [cameraMode, setCameraMode] = useState<CameraViewMode>('cockpit');
  const [selectedScene, setSelectedScene] = useState<DestinationScene>(PRESET_SCENES[0]);
  const [customPrompt, setCustomPrompt] = useState<string>(PRESET_SCENES[0].prompt);
  const [uploadedPhoto, setUploadedPhoto] = useState<UploadedPhotoSeed | null>(null);
  const [muted, setMuted] = useState(false);
  const [radarExpanded, setRadarExpanded] = useState(false);
  const [briefingDrawerOpen, setBriefingDrawerOpen] = useState(false);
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

  const [telemetry, setTelemetry] = useState<AircraftState>(() =>
    createInitialAircraftState(PRESET_SCENES[0].defaultCenter),
  );

  // Refs for 60Hz Three.js & physics decoupling
  const gameStateRef = useRef<GameState>(gameState);
  const aircraftRef = useRef<AircraftState>(createInitialAircraftState(PRESET_SCENES[0].defaultCenter));
  const inputRef = useRef<FlightInputState>({ ...NEUTRAL_INPUT });
  const keysHeldRef = useRef<Set<string>>(new Set());
  const mountRef = useRef<HTMLDivElement | null>(null);
  const threeRef = useRef<ThreeFlightController | null>(null);
  const horizonRef = useRef<HTMLDivElement | null>(null);
  const lastWeatherCoordRef = useRef<{ lat: number; lng: number } | null>(null);
  const liveTrafficRef = useRef<LiveTrafficFlight[]>([]);
  const atcLogRef = useRef<AtcRadioMessage[]>([]);
  const mutedRef = useRef<boolean>(muted);
  const selectedSceneRef = useRef<DestinationScene>(selectedScene);
  const wakeTimerRef = useRef<number>(0);
  const chatterIdxRef = useRef<number>(0);

  useEffect(() => {
    gameStateRef.current = gameState;
    document.body.dataset.state = gameState;
  }, [gameState]);

  useEffect(() => {
    mutedRef.current = muted;
  }, [muted]);

  useEffect(() => {
    selectedSceneRef.current = selectedScene;
  }, [selectedScene]);

  const pushAtcTransmission = useCallback(
    (station: string, text: string, urgent = false, forceSpeech = false) => {
      const entry = atcRadio.speakTransmission(station, text, {
        urgent,
        muted: mutedRef.current,
        forceSpeech,
      });
      const updated = [entry, ...atcLogRef.current].slice(0, 16);
      atcLogRef.current = updated;
      setAtcLog(updated);
    },
    [],
  );

  // Live 15-second UTC astronomical clock tick
  useEffect(() => {
    const timer = window.setInterval(() => {
      setUtcClock(new Date());
    }, 15_000);
    return () => window.clearInterval(timer);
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
      liveTrafficRef.current = flights;
      setLiveTraffic(flights);
      threeRef.current?.updateLiveTraffic(flights);
    } catch {
      // Keep last known contacts gracefully
    }
  }, []);

  useEffect(() => {
    fetchWeatherAt(selectedScene.defaultCenter.lat, selectedScene.defaultCenter.lng);
    fetchTrafficAt(selectedScene.defaultCenter.lat, selectedScene.defaultCenter.lng);
  }, [fetchTrafficAt, fetchWeatherAt, selectedScene.defaultCenter.lat, selectedScene.defaultCenter.lng]);

  // Poll live traffic every 8s during active flight
  useEffect(() => {
    if (gameState !== 'playing') return;
    const interval = window.setInterval(() => {
      const ac = aircraftRef.current;
      fetchTrafficAt(ac.lat, ac.lng);
    }, 8_000);
    return () => window.clearInterval(interval);
  }, [fetchTrafficAt, gameState]);

  // Periodic realistic ATC tower radio chatter referencing real airports & ADS-B traffic
  useEffect(() => {
    if (gameState !== 'playing') return;
    const interval = window.setInterval(() => {
      const list = liveTrafficRef.current;
      if (list.length === 0) return;
      const idx = chatterIdxRef.current % Math.min(list.length, 8);
      chatterIdxRef.current += 1;
      const flight = list[idx];
      const airports = threeRef.current?.getAirports() ?? [];
      const station = resolveTowerStationName(airports, selectedSceneRef.current.title);
      const text = formatTrafficTowerChatter(flight, station);
      pushAtcTransmission(station, text, false, false);
    }, 18_000);
    return () => window.clearInterval(interval);
  }, [gameState, pushAtcTransmission]);

  // Poll regional weather dynamically as jet travels (>0.25 deg ~28 km)
  useEffect(() => {
    if (gameState !== 'playing') return;
    const prev = lastWeatherCoordRef.current;
    if (
      !prev ||
      Math.abs(telemetry.lat - prev.lat) > 0.25 ||
      Math.abs(telemetry.lng - prev.lng) > 0.25
    ) {
      fetchWeatherAt(telemetry.lat, telemetry.lng);
    }
  }, [fetchWeatherAt, gameState, telemetry.lat, telemetry.lng]);

  const activeCoords =
    gameState === 'playing'
      ? { lat: telemetry.lat, lng: telemetry.lng }
      : selectedScene.defaultCenter;

  const liveAtmosphere = useMemo(
    () => computeAtmosphereFromLive(activeCoords.lat, activeCoords.lng, utcClock, liveWeather),
    [activeCoords.lat, activeCoords.lng, utcClock, liveWeather],
  );

  const activePalette = useMemo(
    () => uploadedPhoto?.palette ?? selectedScene.palette,
    [uploadedPhoto, selectedScene],
  );

  // Interactive 3D Cockpit + HUD Systems Switch Handler
  const handleCockpitControl = useCallback(
    (controlId: CockpitControlId) => {
      const prev = aircraftRef.current;
      const sys = { ...prev.systems };
      const airports = threeRef.current?.getAirports() ?? [];
      const station = resolveTowerStationName(airports, selectedSceneRef.current.title);

      switch (controlId) {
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
            pushAtcTransmission(station, msg, false, true);
          } else {
            pushAtcTransmission(
              station,
              `Aether One, ${station}, no hostile or commercial contacts inside 40 miles. Own navigation approved.`,
              false,
              true,
            );
          }
          return;
        }
      }

      aircraftRef.current = { ...prev, systems: sys };
      setTelemetry(aircraftRef.current);
    },
    [pushAtcTransmission],
  );

  const cockpitControlRef = useRef(handleCockpitControl);
  cockpitControlRef.current = handleCockpitControl;

  // Mount Three.js once for Real Satellite World + 3D Cockpit + Buildings + Traffic
  useEffect(() => {
    const container = mountRef.current;
    if (!container) return;

    const ctrl = createThreeFlightController(
      container,
      selectedScene.defaultCenter,
      selectedScene.biome,
      liveAtmosphere,
      {
        onCockpitHover: (hit) => setHoveredControl(hit),
        onCockpitClick: (controlId) => cockpitControlRef.current(controlId),
      },
    );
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

      const currentState = gameStateRef.current;
      let didRenderWebGL = false;

      if (currentState === 'playing') {
        const clampedDt = Math.min(rawDt, 0.05);
        const updatedTraffic = ctrl.stepTraffic(clampedDt);
        liveTrafficRef.current = updatedTraffic;

        const prevAircraft = aircraftRef.current;
        const groundElevationM = ctrl.sampleTerrainHeight(prevAircraft.x, prevAircraft.z);

        let {
          state: nextState,
          justTouchedDown,
          wakeEvent,
        } = stepFlightPhysics(prevAircraft, inputRef.current, clampedDt, {
          groundElevationM,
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

        if (justTouchedDown) {
          flightAudio.playTouchdownChirp();
          const airports = ctrl.getAirports();
          const station = resolveTowerStationName(airports, selectedSceneRef.current.title);
          pushAtcTransmission(
            station,
            'Aether One, touchdown confirmed. Apply wheel brakes [Space] and speedbrakes [B].',
            false,
            true,
          );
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

        if (nextState.crashed) {
          flightAudio.playCrashExplosion();
          flightAudio.stopTurbine();
          setTelemetry(nextState);
          setGameState('gameover');
        } else {
          flightAudio.updateTurbine(
            nextState.throttle,
            nextState.afterburnerTimer > 0,
            false,
          );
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
        }
      } else {
        flightAudio.updateTurbine(0.2, false, true);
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
    threeRef.current?.updateAtmosphere(
      liveAtmosphere,
      selectedScene.biome,
      uploadedPhoto ? activePalette : null,
    );
  }, [liveAtmosphere, selectedScene.biome, uploadedPhoto, activePalette]);

  useEffect(() => {
    threeRef.current?.setCameraMode(cameraMode);
  }, [cameraMode]);

  const resetSortiePosition = useCallback((center: { lat: number; lng: number }) => {
    threeRef.current?.setOrigin(center.lat, center.lng, true);
    const fresh = createInitialAircraftState(center);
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
    resetSortiePosition(selectedScene.defaultCenter);
    flightAudio.startTurbine();
    setBriefingDrawerOpen(false);
    setTrafficDrawerOpen(false);
    setGameState('playing');

    const airports = threeRef.current?.getAirports() ?? [];
    const station = resolveTowerStationName(airports, selectedScene.title);
    pushAtcTransmission(
      station,
      `Aether One, radar contact over ${selectedScene.title}. Live traffic active on scope. Press [T] for intercept vectors.`,
      false,
      true,
    );
  }, [pushAtcTransmission, resetSortiePosition, selectedScene.defaultCenter, selectedScene.title]);

  const handleInterceptFlight = useCallback(
    (flight: LiveTrafficFlight) => {
      if (document.activeElement instanceof HTMLElement) {
        document.activeElement.blur();
      }
      keysHeldRef.current.clear();
      inputRef.current = { ...NEUTRAL_INPUT };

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
      setBriefingDrawerOpen(false);
      setTrafficDrawerOpen(false);
      setGameState('playing');

      const airports = threeRef.current?.getAirports() ?? [];
      const station = resolveTowerStationName(airports, selectedSceneRef.current.title);
      pushAtcTransmission(
        station,
        `Intercept vector locked: ${flight.callsign} (${flight.aircraftType}) dead ahead 12 o'clock at ${altFt.toLocaleString()} feet, ${Math.round(flight.speedKnots)} knots.`,
        false,
        true,
      );
    },
    [pushAtcTransmission],
  );

  const handleSelectPreset = useCallback(
    (scene: DestinationScene) => {
      setSelectedScene(scene);
      setCustomPrompt(scene.prompt);
      resetSortiePosition(scene.defaultCenter);
    },
    [resetSortiePosition],
  );

  const handleSelectRealPlace = useCallback(
    (place: SelectedRealPlace) => {
      const nextScene: DestinationScene = {
        id: place.placeId,
        title: place.name,
        regionLabel: place.formattedAddress,
        prompt: `Live satellite sortie over ${place.name} (${place.formattedAddress}).`,
        biome: place.biome,
        previewImageUrl: selectedScene.previewImageUrl,
        defaultCenter: { lat: place.lat, lng: place.lng },
        palette: selectedScene.palette,
      };
      setSelectedScene(nextScene);
      setCustomPrompt(nextScene.prompt);
      resetSortiePosition(nextScene.defaultCenter);
    },
    [resetSortiePosition, selectedScene.palette, selectedScene.previewImageUrl],
  );

  const handleChangePrompt = useCallback(
    (nextPrompt: string) => {
      setCustomPrompt(nextPrompt);
      const biome = inferBiomeFromText(nextPrompt, selectedScene.biome);
      if (biome !== selectedScene.biome) {
        setSelectedScene((prev) => ({ ...prev, biome }));
      }
    },
    [selectedScene.biome],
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

      if (gameStateRef.current === 'title') {
        if (e.code === 'Enter' || e.code === 'Space') {
          e.preventDefault();
          launchSortie();
        }
        return;
      }

      if (e.code === 'KeyP' || e.code === 'Escape') {
        e.preventDefault();
        setGameState((prev) => (prev === 'playing' ? 'paused' : prev === 'paused' ? 'playing' : prev));
        return;
      }

      if (gameStateRef.current !== 'playing') return;

      if (e.code === 'Space' || e.code === 'ArrowUp' || e.code === 'ArrowDown') {
        e.preventDefault();
      }

      if (!e.repeat) {
        if (e.code === 'KeyE') triggerAfterburner();
        if (e.code === 'KeyG') cockpitControlRef.current('gear');
        if (e.code === 'KeyF') cockpitControlRef.current('flaps');
        if (e.code === 'KeyB') cockpitControlRef.current('airbrake');
        if (e.code === 'KeyC') cockpitControlRef.current('canopy');
        if (e.code === 'KeyT') cockpitControlRef.current('atcTalk');
        if (e.code === 'KeyH') cockpitControlRef.current('hudDeclutter');
        if (e.code === 'KeyV') setCameraMode((m) => (m === 'cockpit' ? 'chase' : 'cockpit'));
        if (e.code === 'KeyM') toggleMute();
        if (e.code === 'KeyR') resetSortiePosition(selectedSceneRef.current.defaultCenter);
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
  }, [launchSortie, resetSortiePosition, toggleMute, triggerAfterburner]);

  const handleQuickPhotoUpload = async (file: File | undefined) => {
    if (!file) return;
    const prepared = await prepareSeedImage(file);
    setUploadedPhoto(prepared);
  };

  return (
    <div className="relative h-screen w-screen overflow-hidden bg-[#080c12]">
      {/* Persistent WebGL 3D Real Satellite World + Interactive Cockpit Canvas */}
      <div
        ref={mountRef}
        data-testid="three-flight-canvas"
        className={`absolute inset-0 h-full w-full ${
          gameState !== 'title' ? 'block' : 'hidden'
        }`}
      />

      {/* Title / Hangar Briefing */}
      {gameState === 'title' && (
        <TitleHangar
          selectedScene={selectedScene}
          customPrompt={customPrompt}
          atmosphere={liveAtmosphere}
          liveTraffic={liveTraffic}
          uploadedPhoto={uploadedPhoto}
          onSelectPreset={handleSelectPreset}
          onSelectRealPlace={handleSelectRealPlace}
          onChangePrompt={handleChangePrompt}
          onSetUploadedPhoto={setUploadedPhoto}
          onLaunch={launchSortie}
          onInterceptFlight={handleInterceptFlight}
        />
      )}

      {/* Active HUD & Systems */}
      {gameState !== 'title' && (
        <FlightHud
          destinationTitle={selectedScene.title}
          telemetry={telemetry}
          cameraMode={cameraMode}
          atmosphere={liveAtmosphere}
          muted={muted}
          radarExpanded={radarExpanded}
          liveTraffic={liveTraffic}
          trafficMarkers={trafficMarkers}
          atcLog={atcLog}
          hoveredControl={hoveredControl}
          wakeBanner={wakeBanner}
          trafficDrawerOpen={trafficDrawerOpen}
          horizonRef={horizonRef}
          onTriggerAfterburner={triggerAfterburner}
          onCockpitControl={handleCockpitControl}
          onToggleCamera={() => setCameraMode((m) => (m === 'cockpit' ? 'chase' : 'cockpit'))}
          onToggleMute={toggleMute}
          onToggleRadar={() => setRadarExpanded((v) => !v)}
          onToggleTrafficDrawer={() => setTrafficDrawerOpen((v) => !v)}
          onInterceptFlight={handleInterceptFlight}
          onPause={() => setGameState('paused')}
          onReset={() => resetSortiePosition(selectedScene.defaultCenter)}
          onOpenBriefing={() => setBriefingDrawerOpen((o) => !o)}
        />
      )}

      {/* Mid-Flight Global Sector Switcher Drawer */}
      {gameState !== 'title' && briefingDrawerOpen && (
        <div className="fixed left-4 top-28 z-30 w-full max-w-sm rounded-2xl border border-slate-700/80 bg-[#0d141f] p-4 shadow-2xl">
          <div className="mb-3 flex items-center justify-between">
            <h3
              className="text-sm font-bold text-white"
              style={{ fontFamily: 'var(--font-display)' }}
            >
              Fly to New Sector
            </h3>
            <button
              type="button"
              onClick={() => setBriefingDrawerOpen(false)}
              aria-label="Close sector switcher"
              className="rounded p-1 text-slate-400 hover:bg-slate-800 hover:text-white"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
          <div className="space-y-3">
            <OpenPlaceSearch
              onSelectPlace={(p) => {
                handleSelectRealPlace(p);
                setBriefingDrawerOpen(false);
              }}
            />
            <div className="flex flex-wrap gap-1.5">
              {PRESET_SCENES.map((scene) => (
                <button
                  key={scene.id}
                  type="button"
                  onClick={() => {
                    handleSelectPreset(scene);
                    setBriefingDrawerOpen(false);
                  }}
                  className={`rounded-md border px-2.5 py-1 text-[11px] font-medium transition-colors ${
                    selectedScene.id === scene.id
                      ? 'border-amber-400 bg-amber-500/15 text-amber-300'
                      : 'border-slate-700 bg-[#111824] text-slate-300 hover:border-amber-500/60 hover:text-white'
                  }`}
                >
                  {scene.title}
                </button>
              ))}
            </div>
            <div className="flex items-center justify-between gap-2">
              <label className="cursor-pointer rounded-lg border border-slate-700 bg-[#111824] px-3 py-1.5 text-xs font-medium text-slate-200 hover:border-amber-500">
                Reference Photo
                <input
                  type="file"
                  accept="image/*"
                  className="hidden"
                  onChange={(e) => handleQuickPhotoUpload(e.target.files?.[0])}
                />
              </label>
              <button
                type="button"
                onClick={() => setBriefingDrawerOpen(false)}
                className="rounded-lg bg-amber-500 px-3.5 py-1.5 text-xs font-bold text-[#080c12] hover:bg-amber-400"
              >
                Done
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Pause OR Crash Debrief Modal */}
      {(gameState === 'paused' || gameState === 'gameover') && (
        <PauseModal
          mode={gameState === 'gameover' ? 'gameover' : 'paused'}
          destinationTitle={selectedScene.title}
          telemetry={telemetry}
          onResume={() => setGameState('playing')}
          onRestart={() => {
            resetSortiePosition(selectedScene.defaultCenter);
            flightAudio.startTurbine();
            setGameState('playing');
          }}
          onReturnToHangar={() => {
            flightAudio.stopTurbine();
            atcRadio.stop();
            setBriefingDrawerOpen(false);
            setTrafficDrawerOpen(false);
            setGameState('title');
          }}
        />
      )}
    </div>
  );
}
