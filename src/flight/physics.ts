import type {
  AircraftState,
  AircraftSystemsState,
  BuildingCollider,
  FlightInputState,
  LiveTrafficFlight,
} from './types';

export const MIN_SPEED_KTS = 0;
export const MAX_MIL_KTS = 920;
export const MAX_AFTERBURNER_KTS = 1480;
export const MAX_ALTITUDE_FT = 52000;
export const KNOTS_PER_MACH = 661.47;
export const METERS_PER_SECOND_PER_KNOT = 0.514444;
export const GEAR_HEIGHT_M = 2.4;

export interface WakeProximityEvent {
  callsign: string;
  distM: number;
  intensity: number; // 0..1
  panStereo: number; // -1 left .. +1 right
}

export interface StepPhysicsEnvironment {
  groundElevationM?: number;
  buildings?: BuildingCollider[];
  traffic?: LiveTrafficFlight[];
}

export interface StepPhysicsResult {
  state: AircraftState;
  justTouchedDown: boolean;
  wakeEvent: WakeProximityEvent | null;
}

export function clamp(val: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, val));
}

export function normalizeHeadingDeg(deg: number): number {
  const mod = deg % 360;
  return mod < 0 ? mod + 360 : mod;
}

export function normalizeRollDeg(deg: number): number {
  let r = ((deg + 180) % 360);
  if (r < 0) r += 360;
  return r - 180;
}

export function createDefaultSystems(): AircraftSystemsState {
  return {
    gearDown: false,
    gearDeploy: 0,
    flapsStep: 0,
    airbrake: false,
    airbrakeDeploy: 0,
    canopyOpen: false,
    canopyDeploy: 0,
    wheelBrake: false,
    masterArm: true,
    hudDeclutter: false,
    cautionSilenced: false,
    leftMfdPage: 'radar',
    rightMfdPage: 'engines',
  };
}

export function createInitialAircraftState(
  center: { lat: number; lng: number },
  overrides?: Partial<Pick<AircraftState, 'headingDeg' | 'altitudeFt' | 'speedKnots' | 'y'>>,
): AircraftState {
  const y = overrides?.y ?? 480;
  const speedKnots = overrides?.speedKnots ?? 440;
  const altitudeFt = overrides?.altitudeFt ?? Math.round(y * 3.28084 + 100);
  return {
    lat: center.lat,
    lng: center.lng,
    altitudeFt,
    aglFt: Math.round(y * 3.28084),
    headingDeg: normalizeHeadingDeg(overrides?.headingDeg ?? 25),
    pitchDeg: 0,
    rollDeg: 0,
    aoaDeg: 2.2,
    gLoad: 1.0,
    verticalSpeedFpm: 0,
    speedKnots,
    throttle: 0.65,
    afterburnerTimer: 0,
    fuelLbs: 11800,
    onGround: false,
    crashed: false,
    crashReport: null,
    distanceNm: 0,
    flightTimeSec: 0,
    maxMach: speedKnots / KNOTS_PER_MACH,
    x: 0,
    y,
    z: 0,
    systems: createDefaultSystems(),
  };
}

/**
 * Floating-origin shift: subtracts (aircraft.x, aircraft.z) so local 3D world stays centered
 * around (0, y, 0) with zero WebGL floating-point jitter across global flights.
 */
export function recenterLocalFlightSpace(
  aircraft: AircraftState,
): { state: AircraftState; shiftX: number; shiftZ: number } {
  const shiftX = aircraft.x;
  const shiftZ = aircraft.z;
  return {
    state: {
      ...aircraft,
      x: 0,
      z: 0,
    },
    shiftX,
    shiftZ,
  };
}

export function stepFlightPhysics(
  prev: AircraftState,
  input: FlightInputState,
  rawDt: number,
  env?: StepPhysicsEnvironment,
): StepPhysicsResult {
  const dt = clamp(rawDt, 0, 0.05);
  if (dt <= 0 || prev.crashed) {
    return { state: prev, justTouchedDown: false, wakeEvent: null };
  }

  const groundElevationM = env?.groundElevationM ?? 0;

  // Animate mechanical actuators smoothly (gear ~2.4s, airbrake ~0.9s, canopy ~1.6s)
  const systems: AircraftSystemsState = {
    ...prev.systems,
    wheelBrake: input.wheelBrake,
    gearDeploy: clamp(
      prev.systems.gearDeploy + (prev.systems.gearDown ? 1 : -1) * 0.42 * dt,
      0,
      1,
    ),
    airbrakeDeploy: clamp(
      prev.systems.airbrakeDeploy + (prev.systems.airbrake ? 1 : -1) * 1.2 * dt,
      0,
      1,
    ),
    canopyDeploy: clamp(
      prev.systems.canopyDeploy +
        (prev.systems.canopyOpen && prev.speedKnots < 60 ? 1 : -1) * 0.7 * dt,
      0,
      1,
    ),
    canopyOpen: prev.speedKnots > 60 ? false : prev.systems.canopyOpen,
  };

  let throttle = prev.throttle;
  if (input.throttleUp) throttle += 0.42 * dt;
  if (input.throttleDown) throttle -= 0.42 * dt;
  throttle = clamp(throttle, 0.0, 1.0);

  let afterburnerTimer = Math.max(0, prev.afterburnerTimer - dt);
  if (input.afterburner && afterburnerTimer <= 0.1) {
    afterburnerTimer = 3.2;
    throttle = Math.max(throttle, 0.92);
  }
  const abActive = afterburnerTimer > 0 || throttle > 0.95;

  // Aerodynamic drag from gear, flaps, speedbrake, and high-G induced drag
  const gearDrag = systems.gearDeploy * 0.14;
  const flapDrag = systems.flapsStep * 0.07;
  const brakeDrag = systems.airbrakeDeploy * 0.34;
  const gDrag = Math.max(0, (Math.abs(prev.gLoad) - 1.5) * 0.045);
  const totalDragPenalty = clamp(gearDrag + flapDrag + brakeDrag + gDrag, 0, 0.62);

  const thrustMaxKts = abActive ? MAX_AFTERBURNER_KTS : 140 + throttle * (MAX_MIL_KTS - 140);
  const targetAirspeed = Math.max(
    prev.onGround ? 0 : 95,
    thrustMaxKts * (1 - totalDragPenalty),
  );

  // Fuel consumption in lbs/sec
  const fuelBurnRate = abActive ? 14.5 : 2.1 + throttle * 4.2;
  const fuelLbs = Math.max(0, prev.fuelLbs - fuelBurnRate * dt);

  const stallSpeedKts = 138 - systems.flapsStep * 18;
  let speedKnots = prev.speedKnots;
  let pitchDeg = prev.pitchDeg;
  let rollDeg = prev.rollDeg;
  let headingDeg = prev.headingDeg;
  let onGround = prev.onGround;
  let gLoad = 1.0;
  let aoaDeg = 2.0;
  let justTouchedDown = false;

  if (onGround) {
    // Ground rollout / taxi / takeoff physics
    const groundAccel = abActive ? 115 : throttle * 65 - 12 - (input.wheelBrake ? 125 : 0);
    speedKnots = clamp(speedKnots + groundAccel * dt, 0, MAX_AFTERBURNER_KTS);
    rollDeg = rollDeg * Math.exp(-8 * dt);

    // Nosewheel steering on runway via bankLeft/bankRight or yawLeft/yawRight
    const steer = (input.bankRight || input.yawRight ? 1 : 0) - (input.bankLeft || input.yawLeft ? 1 : 0);
    headingDeg = normalizeHeadingDeg(headingDeg + steer * Math.min(28, speedKnots * 0.35) * dt);

    // Rotate nose for takeoff when speed >= takeoff threshold
    if (input.pitchUp && speedKnots >= 115 - systems.flapsStep * 12) {
      pitchDeg = clamp(pitchDeg + 22 * dt, 0, 18);
      if (pitchDeg >= 5) {
        onGround = false;
      }
    } else {
      pitchDeg = clamp(pitchDeg - 18 * dt, 0, 12);
    }
    aoaDeg = clamp(pitchDeg, 0, 14);
    gLoad = 1.0;
  } else {
    // Full 6-DOF airborne aerodynamics
    const speedBlend = 1 - Math.exp(-(input.wheelBrake || systems.airbrake ? 1.8 : 1.35) * dt);
    // Gravity accelerates dives and decelerates steep climbs
    const climbEnergyKts = -Math.sin((prev.pitchDeg * Math.PI) / 180) * 62 * dt;
    speedKnots = clamp(
      prev.speedKnots + (targetAirspeed - prev.speedKnots) * speedBlend + climbEnergyKts,
      75,
      MAX_AFTERBURNER_KTS,
    );

    const authority = clamp((speedKnots - 65) / 160, 0.25, 1.0);
    // Pitch rate: W = pitch up, S = pitch down
    const pitchInput = (input.pitchUp ? 1 : 0) - (input.pitchDown ? 1 : 0);
    const pitchRate = pitchInput * 52 * authority;
    pitchDeg += pitchRate * dt;

    // Stall nose-drop if airspeed drops below flap-adjusted stall speed
    if (speedKnots < stallSpeedKts && pitchDeg > -12) {
      pitchDeg -= ((stallSpeedKts - speedKnots) * 0.45) * dt;
    } else if (pitchInput === 0) {
      // Gentle trim damping near level flight
      pitchDeg *= Math.exp(-0.22 * dt);
    }
    pitchDeg = clamp(pitchDeg, -82, 82);

    // Full continuous 360-degree aileron roll (A = roll left, D = roll right)
    const rollInput = (input.bankRight ? 1 : 0) - (input.bankLeft ? 1 : 0);
    if (rollInput !== 0) {
      rollDeg = normalizeRollDeg(rollDeg + rollInput * 135 * authority * dt);
    } else if (Math.abs(rollDeg) < 14) {
      // Subtle dihedral self-stabilization only at shallow wings-level bank
      rollDeg *= Math.exp(-1.2 * dt);
    }

    // Lift-based coordinated turn + rudder pedals (Z / X)
    const rollRad = (rollDeg * Math.PI) / 180;
    const yawInput = (input.yawRight ? 1 : 0) - (input.yawLeft ? 1 : 0);
    const turnRate = Math.sin(rollRad) * (34 + systems.flapsStep * 4) + yawInput * 22;
    headingDeg = normalizeHeadingDeg(prev.headingDeg + turnRate * dt);

    // G-load & AoA computation
    const pitchG = pitchInput * 3.8 * authority;
    const turnG = Math.abs(Math.sin(rollRad)) * 2.8;
    gLoad = clamp(Math.cos(rollRad) + Math.abs(pitchG) + turnG, -2.5, 9.5);
    aoaDeg = clamp(
      2.2 + (pitchInput > 0 ? 7.5 : pitchInput < 0 ? -3.5 : 0) + Math.max(0, stallSpeedKts - speedKnots) * 0.25,
      -6,
      26,
    );
  }

  const headingRad = (headingDeg * Math.PI) / 180;
  const pitchRad = (pitchDeg * Math.PI) / 180;
  const metersPerSec = speedKnots * METERS_PER_SECOND_PER_KNOT;
  const horizontalSpeed = metersPerSec * Math.cos(pitchRad);

  const dx = Math.sin(headingRad) * horizontalSpeed * dt;
  const dz = -Math.cos(headingRad) * horizontalSpeed * dt;
  const dy = onGround ? 0 : Math.sin(pitchRad) * metersPerSec * dt;

  const x = prev.x + dx;
  const z = prev.z + dz;
  let y = onGround ? groundElevationM + GEAR_HEIGHT_M : clamp(prev.y + dy, -50, 16000);

  const verticalSpeedFpm = Math.round((dy / dt) * 196.85);
  const aglMeters = y - groundElevationM;
  let aglFt = Math.max(0, Math.round(aglMeters * 3.28084));
  let altitudeFt = clamp(Math.round(y * 3.28084 + 100), 0, MAX_ALTITUDE_FT);

  const metersNorth = -dz;
  const metersEast = dx;
  const latScale = 1 / 111320;
  const lngScale = 1 / (111320 * Math.max(0.2, Math.cos((prev.lat * Math.PI) / 180)));
  const lat = clamp(prev.lat + metersNorth * latScale, -85, 85);
  let lng = prev.lng + metersEast * lngScale;
  if (lng > 180) lng -= 360;
  if (lng < -180) lng += 360;

  let crashed = false;
  let crashReport = prev.crashReport;

  // 1. Check 3D OSM Building Collisions (real skyscrapers & structures!)
  if (env?.buildings && env.buildings.length > 0) {
    for (const b of env.buildings) {
      if (
        x >= b.minX - 6 &&
        x <= b.maxX + 6 &&
        z >= b.minZ - 6 &&
        z <= b.maxZ + 6 &&
        y >= b.baseY - 4 &&
        y <= b.topY + 2
      ) {
        crashed = true;
        crashReport = {
          cause: 'building',
          title: 'STRUCTURAL COLLISION',
          detail: `Airframe impacted ${Math.round(b.topY - b.baseY)}m urban structure at ${Math.round(speedKnots)} KT.`,
          impactSpeedKts: Math.round(speedKnots),
          gLoad: Number(gLoad.toFixed(1)),
        };
        break;
      }
    }
  }

  // 2. Check Live Air Traffic Collisions & Wake Turbulence Flyby Envelope
  let wakeEvent: WakeProximityEvent | null = null;
  if (!crashed && env?.traffic && env.traffic.length > 0) {
    const rightX = Math.cos(headingRad);
    const rightZ = Math.sin(headingRad);
    let closestWakeDist = Infinity;

    for (const ac of env.traffic) {
      if (ac.x === undefined || ac.y === undefined || ac.z === undefined) continue;
      const rx = ac.x - x;
      const ry = ac.y - y;
      const rz = ac.z - z;
      const distSq = rx * rx + ry * ry + rz * rz;
      if (distSq <= 24 * 24) {
        crashed = true;
        crashReport = {
          cause: 'aircraft',
          title: 'MID-AIR COLLISION',
          detail: `Mid-air impact with ${ac.callsign} (${ac.aircraftType}) at ${ac.altitudeFt.toLocaleString()} FT.`,
          impactSpeedKts: Math.round(speedKnots),
          gLoad: Number(gLoad.toFixed(1)),
        };
        break;
      }
      if (distSq <= 260 * 260) {
        const dist = Math.sqrt(distSq);
        if (dist < closestWakeDist) {
          closestWakeDist = dist;
          const dotRight = (rx * rightX + rz * rightZ) / Math.max(1, dist);
          wakeEvent = {
            callsign: ac.callsign,
            distM: Math.round(dist),
            intensity: clamp(1 - dist / 260, 0.05, 1),
            panStereo: clamp(dotRight, -1, 1),
          };
        }
      }
    }
  }

  // 3. Check Terrain Contact / Landing / Hard-Landing Crash
  if (!crashed && !onGround && aglMeters <= GEAR_HEIGHT_M) {
    if (systems.gearDeploy < 0.75) {
      crashed = true;
      crashReport = {
        cause: 'terrain',
        title: 'TERRAIN IMPACT — GEAR UP',
        detail: `Impacted terrain at ${Math.round(speedKnots)} KT without landing gear deployed.`,
        impactSpeedKts: Math.round(speedKnots),
        gLoad: Number(gLoad.toFixed(1)),
      };
      y = groundElevationM + 1.5;
    } else if (verticalSpeedFpm < -900 || Math.abs(rollDeg) > 22) {
      crashed = true;
      crashReport = {
        cause: 'hard-landing',
        title: 'HARD LANDING FAILURE',
        detail: `Touchdown exceeded structural limits (${verticalSpeedFpm} FPM sink, ${Math.round(Math.abs(rollDeg))}° bank).`,
        impactSpeedKts: Math.round(speedKnots),
        gLoad: Number(gLoad.toFixed(1)),
      };
      y = groundElevationM + GEAR_HEIGHT_M;
    } else {
      // Clean landing touchdown!
      onGround = true;
      justTouchedDown = true;
      y = groundElevationM + GEAR_HEIGHT_M;
      pitchDeg = 0;
      rollDeg = 0;
      aglFt = 0;
    }
  }

  const distanceNm = prev.distanceNm + (speedKnots * dt) / 3600;
  const flightTimeSec = prev.flightTimeSec + dt;
  const maxMach = Math.max(prev.maxMach, speedKnots / KNOTS_PER_MACH);

  return {
    state: {
      lat,
      lng,
      altitudeFt,
      aglFt,
      headingDeg,
      pitchDeg,
      rollDeg,
      aoaDeg,
      gLoad,
      verticalSpeedFpm,
      speedKnots,
      throttle,
      afterburnerTimer,
      fuelLbs,
      onGround,
      crashed,
      crashReport,
      distanceNm,
      flightTimeSec,
      maxMach,
      x,
      y,
      z,
      systems,
    },
    justTouchedDown,
    wakeEvent,
  };
}
