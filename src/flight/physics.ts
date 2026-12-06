import type {
  AircraftState,
  AircraftSystemsState,
  AirportRunwaySpawn,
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
  onRunwaySurface?: boolean;
  isWater?: boolean;
  windSpeedKts?: number | null;
  windDirectionDeg?: number | null;
  buildings?: BuildingCollider[];
  traffic?: LiveTrafficFlight[];
}

export interface StepPhysicsResult {
  state: AircraftState;
  justTouchedDown: boolean;
  justLiftedOff: boolean;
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

const DEG2RAD = Math.PI / 180;
const RAD2DEG = 180 / Math.PI;

type Quat4 = [number, number, number, number]; // [x, y, z, w]

function quatNormalize(q: Quat4): Quat4 {
  const len = Math.hypot(q[0], q[1], q[2], q[3]) || 1;
  return [q[0] / len, q[1] / len, q[2] / len, q[3] / len];
}

function quatMultiply(a: Quat4, b: Quat4): Quat4 {
  const [ax, ay, az, aw] = a;
  const [bx, by, bz, bw] = b;
  return [
    aw * bx + ax * bw + ay * bz - az * by,
    aw * by - ax * bz + ay * bw + az * bx,
    aw * bz + ax * by - ay * bx + az * bw,
    aw * bw - ax * bx - ay * by - az * bz,
  ];
}

function quatFromAxisAngle(axis: [number, number, number], rad: number): Quat4 {
  const half = rad * 0.5;
  const s = Math.sin(half);
  return [axis[0] * s, axis[1] * s, axis[2] * s, Math.cos(half)];
}

function quatRotateVec(q: Quat4, v: [number, number, number]): [number, number, number] {
  const [qx, qy, qz, qw] = q;
  const [vx, vy, vz] = v;
  const ix = qw * vx + qy * vz - qz * vy;
  const iy = qw * vy + qz * vx - qx * vz;
  const iz = qw * vz + qx * vy - qy * vx;
  const iw = -qx * vx - qy * vy - qz * vz;
  return [
    ix * qw + iw * -qx + iy * -qz - iz * -qy,
    iy * qw + iw * -qy + iz * -qx - ix * -qz,
    iz * qw + iw * -qz + ix * -qy - iy * -qx,
  ];
}

export function quatFromEulerYXZ(headingDeg: number, pitchDeg: number, rollDeg: number): Quat4 {
  const qYaw = quatFromAxisAngle([0, 1, 0], -headingDeg * DEG2RAD);
  const qPitch = quatFromAxisAngle([1, 0, 0], pitchDeg * DEG2RAD);
  const qRoll = quatFromAxisAngle([0, 0, 1], -rollDeg * DEG2RAD);
  return quatNormalize(quatMultiply(quatMultiply(qYaw, qPitch), qRoll));
}

function extractEulerFromQuat(
  q: Quat4,
  fallbackHeadingDeg: number,
): { headingDeg: number; pitchDeg: number; rollDeg: number } {
  const fwd = quatRotateVec(q, [0, 0, -1]);
  const up = quatRotateVec(q, [0, 1, 0]);

  const pitchDeg = Math.asin(clamp(fwd[1], -1, 1)) * RAD2DEG;
  const horizLen = Math.hypot(fwd[0], fwd[2]);
  const headingDeg =
    horizLen > 0.04
      ? normalizeHeadingDeg(Math.atan2(fwd[0], -fwd[2]) * RAD2DEG)
      : normalizeHeadingDeg(fallbackHeadingDeg);

  let rollDeg = 0;
  if (horizLen > 0.04) {
    const hRight: [number, number, number] = [-fwd[2] / horizLen, 0, fwd[0] / horizLen];
    const hUp: [number, number, number] = [
      hRight[1] * fwd[2] - hRight[2] * fwd[1],
      hRight[2] * fwd[0] - hRight[0] * fwd[2],
      hRight[0] * fwd[1] - hRight[1] * fwd[0],
    ];
    const sinRoll = up[0] * hRight[0] + up[1] * hRight[1] + up[2] * hRight[2];
    const cosRoll = up[0] * hUp[0] + up[1] * hUp[1] + up[2] * hUp[2];
    rollDeg = Math.atan2(sinRoll, cosRoll) * RAD2DEG;
  }

  return { headingDeg, pitchDeg, rollDeg };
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
  overrides?: Partial<Pick<AircraftState, 'headingDeg' | 'pitchDeg' | 'rollDeg' | 'altitudeFt' | 'speedKnots' | 'y'>>,
): AircraftState {
  const y = overrides?.y ?? 480;
  const speedKnots = overrides?.speedKnots ?? 440;
  const altitudeFt = overrides?.altitudeFt ?? Math.round(y * 3.28084 + 100);
  const headingDeg = normalizeHeadingDeg(overrides?.headingDeg ?? 25);
  const pitchDeg = overrides?.pitchDeg ?? 0;
  const rollDeg = overrides?.rollDeg ?? 0;
  return {
    lat: center.lat,
    lng: center.lng,
    altitudeFt,
    aglFt: Math.round(y * 3.28084),
    headingDeg,
    pitchDeg,
    rollDeg,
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
    quat: quatFromEulerYXZ(headingDeg, pitchDeg, rollDeg),
    systems: createDefaultSystems(),
  };
}

export function createRunwayAircraftState(
  runway: AirportRunwaySpawn,
  groundElevationM = 0,
): AircraftState {
  const y = groundElevationM + GEAR_HEIGHT_M;
  const altitudeFt = Math.max(runway.elevationFt, Math.round(groundElevationM * 3.28084));
  const headingDeg = normalizeHeadingDeg(runway.headingDeg);
  return {
    lat: runway.lat,
    lng: runway.lng,
    altitudeFt,
    aglFt: 0,
    headingDeg,
    pitchDeg: 0.6,
    rollDeg: 0,
    aoaDeg: 0.6,
    gLoad: 1.0,
    verticalSpeedFpm: 0,
    speedKnots: 0,
    throttle: 0.0,
    afterburnerTimer: 0,
    fuelLbs: 12400,
    onGround: true,
    crashed: false,
    crashReport: null,
    distanceNm: 0,
    flightTimeSec: 0,
    maxMach: 0,
    x: 0,
    y,
    z: 0,
    quat: quatFromEulerYXZ(headingDeg, 0.6, 0),
    systems: {
      ...createDefaultSystems(),
      gearDown: true,
      gearDeploy: 1,
      flapsStep: 1, // 15 deg takeoff flaps preset
      canopyOpen: false,
      canopyDeploy: 0,
    },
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
    return { state: prev, justTouchedDown: false, justLiftedOff: false, wakeEvent: null };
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
  if (input.throttleUp) throttle += 0.46 * dt;
  if (input.throttleDown) throttle -= 0.46 * dt;
  throttle = clamp(throttle, 0.0, 1.0);

  let afterburnerTimer = Math.max(0, prev.afterburnerTimer - dt);
  if (input.afterburner && afterburnerTimer <= 0.1) {
    afterburnerTimer = 3.2;
    throttle = Math.max(throttle, 0.94);
  }
  const abActive = afterburnerTimer > 0 || throttle > 0.95;

  // Altitude air-density lapse (higher max TAS in thin upper air, lower climb authority above 38k ft)
  const altDensity = clamp(1 - prev.altitudeFt / 65000, 0.28, 1.0);

  // Aerodynamic drag from gear, flaps, speedbrake, and high-G induced drag
  const gearDrag = systems.gearDeploy * 0.15;
  const flapDrag = systems.flapsStep * 0.075;
  const brakeDrag = systems.airbrakeDeploy * 0.36;
  const gDrag = Math.max(0, (Math.abs(prev.gLoad) - 1.5) * 0.052);
  const totalDragPenalty = clamp(gearDrag + flapDrag + brakeDrag + gDrag, 0, 0.68);

  const thrustMaxKts = abActive
    ? MAX_AFTERBURNER_KTS
    : 140 + throttle * (MAX_MIL_KTS - 140);
  const targetAirspeed = Math.max(
    prev.onGround ? 0 : 95,
    thrustMaxKts * (1 - totalDragPenalty),
  );

  // Fuel consumption in lbs/sec (dry idle ~0.8, mil ~6.2, afterburner ~16.5)
  const fuelBurnRate = prev.fuelLbs <= 0 ? 0 : abActive ? 16.5 : 0.9 + throttle * 5.2;
  const fuelLbs = Math.max(0, prev.fuelLbs - fuelBurnRate * dt);
  const effectiveMaxSpeed = fuelLbs <= 0 ? 110 : targetAirspeed;

  const stallSpeedKts = 138 - systems.flapsStep * 19;
  let speedKnots = prev.speedKnots;
  let pitchDeg = prev.pitchDeg;
  let rollDeg = prev.rollDeg;
  let headingDeg = prev.headingDeg;
  let quat: Quat4 = prev.quat
    ? quatNormalize(prev.quat)
    : quatFromEulerYXZ(prev.headingDeg, prev.pitchDeg, prev.rollDeg);
  let onGround = prev.onGround;
  let gLoad = 1.0;
  let aoaDeg = 2.0;
  let justTouchedDown = false;
  let justLiftedOff = false;

  let dx = 0;
  let dy = 0;
  let dz = 0;

  if (onGround) {
    // Ground rollout / taxi / takeoff physics with smooth nosewheel settle & aerobraking
    const rollingResistance = env?.onRunwaySurface === false && speedKnots > 45 ? 30 : 9.5;
    const thrustAccel = fuelLbs <= 0 ? -15 : abActive ? 124 : throttle * 74;
    const brakeDecel = input.wheelBrake ? 142 : 0;
    const aeroBrakeDecel =
      systems.airbrakeDeploy * (speedKnots * 0.34) + Math.max(0, pitchDeg - 2) * 1.4;
    const groundAccel = thrustAccel - rollingResistance - brakeDecel - aeroBrakeDecel;
    speedKnots = clamp(speedKnots + groundAccel * dt, 0, MAX_AFTERBURNER_KTS);
    rollDeg = rollDeg * Math.exp(-8.5 * dt);

    // Nosewheel steering + rudder authority on runway
    const steer =
      (input.bankRight || input.yawRight ? 1 : 0) - (input.bankLeft || input.yawLeft ? 1 : 0);
    const steerAuthority = speedKnots > 4 ? clamp(speedKnots * 0.34, 6, 26) : 0;
    headingDeg = normalizeHeadingDeg(headingDeg + steer * steerAuthority * dt);

    // Vr rotation speed depends on flap setting (120 KT w/ flaps TO, 134 KT flaps UP)
    const vrSpeed = 134 - systems.flapsStep * 14;
    if (input.pitchUp && speedKnots >= vrSpeed) {
      pitchDeg = clamp(pitchDeg + 20 * dt, 0, 18);
      if (pitchDeg >= 5.2) {
        onGround = false;
        justLiftedOff = true;
      }
    } else if (input.pitchUp && speedKnots >= 85) {
      // Aerobraking / partial nose lighten above 85 KT
      pitchDeg = clamp(pitchDeg + 7.5 * dt, 0.6, 5.0);
    } else {
      // Smoothly lower nosewheel onto runway after main-gear touchdown
      const settleRate = 0.6 + (pitchDeg - 0.6) * Math.exp(-4.8 * dt);
      pitchDeg = clamp(settleRate, 0.5, 16);
    }
    quat = quatFromEulerYXZ(headingDeg, pitchDeg, rollDeg);
    aoaDeg = clamp(pitchDeg, 0, 15);
    gLoad = 1.0;

    const headingRad = headingDeg * DEG2RAD;
    const metersPerSec = speedKnots * METERS_PER_SECOND_PER_KNOT;
    dx = Math.sin(headingRad) * metersPerSec * dt;
    dz = -Math.cos(headingRad) * metersPerSec * dt;
    dy = justLiftedOff ? Math.sin(pitchDeg * DEG2RAD) * metersPerSec * dt : 0;
  } else {
    // True 3D Body-Axis Quaternion 6-DOF Aerodynamics (unlimited 360-degree pitch loops & rolls!)
    const prevFwd = quatRotateVec(quat, [0, 0, -1]);
    const prevUp = quatRotateVec(quat, [0, 1, 0]);

    const speedBlend = 1 - Math.exp(-(input.wheelBrake || systems.airbrake ? 1.85 : 1.32) * dt);
    const climbEnergyKts = -prevFwd[1] * 62 * dt;
    speedKnots = clamp(
      prev.speedKnots + (effectiveMaxSpeed - prev.speedKnots) * speedBlend + climbEnergyKts,
      72,
      MAX_AFTERBURNER_KTS,
    );

    const authority = clamp((speedKnots - 65) / 160, 0.28, 1.0) * (0.65 + 0.35 * altDensity);
    const pitchInput = (input.pitchUp ? 1 : 0) - (input.pitchDown ? 1 : 0);
    const rollInput = (input.bankRight ? 1 : 0) - (input.bankLeft ? 1 : 0);
    const yawInput = (input.yawRight ? 1 : 0) - (input.yawLeft ? 1 : 0);

    // Body-axis angular rates (deg/s -> rad): pitch around local +X, roll around -Z, yaw around -Y
    let bodyPitchRateDeg = pitchInput * 56 * authority;
    let bodyRollRateDeg = rollInput * 142 * authority;
    const bodyYawRateDeg = yawInput * 24;

    // Stall buffet & gentle nose-drop below flap-adjusted stall speed
    if (speedKnots < stallSpeedKts) {
      const stallDepth = (stallSpeedKts - speedKnots) * 0.45;
      if (prevFwd[1] > -0.25) {
        bodyPitchRateDeg -= stallDepth * Math.max(0.25, prevUp[1]);
      }
      bodyRollRateDeg += Math.sin(prev.flightTimeSec * 4.3) * 14;
    }

    // Apply pure body-axis rotations — zero Euler gimbal-lock clamps! Holding [W] executes clean 360° loops
    if (Math.abs(bodyPitchRateDeg) > 1e-4) {
      quat = quatMultiply(quat, quatFromAxisAngle([1, 0, 0], bodyPitchRateDeg * DEG2RAD * dt));
    }
    if (Math.abs(bodyRollRateDeg) > 1e-4) {
      quat = quatMultiply(quat, quatFromAxisAngle([0, 0, 1], -bodyRollRateDeg * DEG2RAD * dt));
    }
    if (Math.abs(bodyYawRateDeg) > 1e-4) {
      quat = quatMultiply(quat, quatFromAxisAngle([0, 1, 0], -bodyYawRateDeg * DEG2RAD * dt));
    }

    // Extract current orientation for turn coordination, stability & HUD
    let euler = extractEulerFromQuat(quat, prev.headingDeg);

    // Subtle stability trim only when wings-near-level & horizontal & no pitch/roll stick held
    const uprightCheck = quatRotateVec(quat, [0, 1, 0])[1];
    if (uprightCheck > 0.72) {
      let changed = false;
      if (pitchInput === 0 && speedKnots >= stallSpeedKts && Math.abs(euler.pitchDeg) < 28) {
        euler.pitchDeg *= Math.exp(-0.18 * dt);
        changed = true;
      }
      if (rollInput === 0 && Math.abs(euler.rollDeg) < 14) {
        euler.rollDeg *= Math.exp(-1.15 * dt);
        changed = true;
      }
      if (changed) {
        quat = quatFromEulerYXZ(euler.headingDeg, euler.pitchDeg, euler.rollDeg);
      }
    }

    // Coordinated gravity-banked horizontal turn (scales smoothly to zero near straight-vertical climbs/dives)
    const fwdAfter = quatRotateVec(quat, [0, 0, -1]);
    const horizAuthority = clamp(Math.hypot(fwdAfter[0], fwdAfter[2]), 0, 1);
    const turnWorldRateDeg = Math.sin(euler.rollDeg * DEG2RAD) * (34 + systems.flapsStep * 4) * horizAuthority;
    if (Math.abs(turnWorldRateDeg) > 1e-4) {
      quat = quatMultiply(quatFromAxisAngle([0, 1, 0], -turnWorldRateDeg * DEG2RAD * dt), quat);
    }

    quat = quatNormalize(quat);
    euler = extractEulerFromQuat(quat, prev.headingDeg);
    headingDeg = euler.headingDeg;
    pitchDeg = euler.pitchDeg;
    rollDeg = euler.rollDeg;

    const rollRad = rollDeg * DEG2RAD;
    const pitchG = pitchInput * 4.2 * authority;
    const turnG = Math.abs(Math.sin(rollRad)) * 2.8 * horizAuthority;
    gLoad = clamp(Math.cos(rollRad) + pitchG + turnG, -3.2, 11.4);
    aoaDeg = clamp(
      2.2 +
        (pitchInput > 0 ? 7.8 : pitchInput < 0 ? -3.5 : 0) +
        Math.max(0, stallSpeedKts - speedKnots) * 0.25,
      -6,
      26,
    );

    const bodyFwd = quatRotateVec(quat, [0, 0, -1]);
    const metersPerSec = speedKnots * METERS_PER_SECOND_PER_KNOT;

    // Live Open-Meteo wind advection when airborne
    let windDx = 0;
    let windDz = 0;
    if (env?.windSpeedKts && env?.windDirectionDeg != null) {
      const windToRad = (((env.windDirectionDeg + 180) % 360) * Math.PI) / 180;
      const windMps = env.windSpeedKts * METERS_PER_SECOND_PER_KNOT * 0.45;
      windDx = Math.sin(windToRad) * windMps * dt;
      windDz = -Math.cos(windToRad) * windMps * dt;
    }

    dx = bodyFwd[0] * metersPerSec * dt + windDx;
    dz = bodyFwd[2] * metersPerSec * dt + windDz;

    // Ground-effect flare cushion below 12m AGL when gear down (smooth realistic flare kiss!)
    const prevAglM = prev.y - groundElevationM;
    let vyMps = bodyFwd[1] * metersPerSec;
    if (prevAglM > 0 && prevAglM < 12 && systems.gearDeploy >= 0.7 && vyMps < 0) {
      const groundEffect = clamp(1 - prevAglM / 12, 0, 1);
      const flareLiftBoost = pitchDeg > 1 ? 1 + clamp(pitchDeg * 0.08, 0, 0.55) : 0.75;
      const cushion = 1 - groundEffect * 0.42 * flareLiftBoost;
      vyMps = vyMps * clamp(cushion, 0.35, 1.0);
    }
    dy = vyMps * dt;
  }

  const x = prev.x + dx;
  const z = prev.z + dz;
  let y = onGround ? groundElevationM + GEAR_HEIGHT_M : clamp(prev.y + dy, -50, 16500);

  const verticalSpeedFpm = onGround ? 0 : Math.round((dy / dt) * 196.85);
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
  const headingRad = headingDeg * DEG2RAD;

  // 1. Check Over-G Airframe Structural Failure (> 11.1 G sustained load)
  if (!onGround && gLoad >= 11.1 && speedKnots > 420) {
    crashed = true;
    crashReport = {
      cause: 'over-g',
      title: 'STRUCTURAL OVER-G FAILURE',
      detail: `Wing spar & flight surfaces failed under ${gLoad.toFixed(1)}G maneuver load at ${Math.round(speedKnots)} KT.`,
      rootFactor: `Exceeded +11.0G airframe design limit at Mach ${(speedKnots / KNOTS_PER_MACH).toFixed(2)}.`,
      impactSpeedKts: Math.round(speedKnots),
      gLoad: Number(gLoad.toFixed(1)),
      impactPitchDeg: Number(pitchDeg.toFixed(1)),
      impactRollDeg: Number(rollDeg.toFixed(1)),
      aglFt,
    };
  }

  // 2. Check 3D OSM Building Collisions (real skyscrapers & structures)
  if (!crashed && env?.buildings && env.buildings.length > 0) {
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
          rootFactor: `Low-altitude urban flight path intersected ${Math.round(b.topY - b.baseY)}m structure.`,
          impactSpeedKts: Math.round(speedKnots),
          gLoad: Number(gLoad.toFixed(1)),
          impactPitchDeg: Number(pitchDeg.toFixed(1)),
          impactRollDeg: Number(rollDeg.toFixed(1)),
          aglFt,
        };
        break;
      }
    }
  }

  // 3. Check Live Air Traffic Collisions & Wake Turbulence Flyby Envelope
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
      const hitRadius = ac.category === 'heavy' ? 30 : 24;
      if (distSq <= hitRadius * hitRadius) {
        const isRunwayIncursion = onGround && Boolean(env.onRunwaySurface);
        crashed = true;
        crashReport = {
          cause: 'aircraft',
          title: isRunwayIncursion ? 'RUNWAY INCURSION COLLISION' : 'MID-AIR COLLISION',
          detail: isRunwayIncursion
            ? `Struck on active runway by landing ${ac.callsign} (${ac.aircraftType}) after failing to vacate threshold.`
            : `Mid-air impact with ${ac.callsign} (${ac.aircraftType}) at ${ac.altitudeFt.toLocaleString()} FT.`,
          rootFactor: isRunwayIncursion
            ? `Occupied active runway during short-final approach of ${ac.callsign} (${ac.aircraftType}).`
            : `Loss of separation inside controlled airspace with ${ac.callsign}.`,
          impactSpeedKts: Math.round(Math.max(speedKnots, isRunwayIncursion ? ac.speedKnots : 0)),
          gLoad: Number(gLoad.toFixed(1)),
          impactPitchDeg: Number(pitchDeg.toFixed(1)),
          impactRollDeg: Number(rollDeg.toFixed(1)),
          aglFt,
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

  // 4. Check Terrain / Water Contact / Landing / Hard-Landing Crash
  if (!crashed && !onGround && aglMeters <= GEAR_HEIGHT_M) {
    const isWater = Boolean(env?.isWater) && !env?.onRunwaySurface;
    if (isWater && (systems.gearDeploy < 0.75 || speedKnots > 130 || verticalSpeedFpm < -700)) {
      crashed = true;
      crashReport = {
        cause: 'water-impact',
        title: 'OPEN WATER IMPACT',
        detail: `Aircraft struck water surface at ${Math.round(speedKnots)} KT (${verticalSpeedFpm} FPM sink).`,
        rootFactor: `High-energy water ditching / uncontrolled descent over sea level.`,
        impactSpeedKts: Math.round(speedKnots),
        gLoad: Number(gLoad.toFixed(1)),
        impactPitchDeg: Number(pitchDeg.toFixed(1)),
        impactRollDeg: Number(rollDeg.toFixed(1)),
        aglFt: 0,
      };
      y = groundElevationM + 0.5;
    } else if (systems.gearDeploy < 0.75) {
      crashed = true;
      crashReport = {
        cause: 'terrain',
        title: 'TERRAIN IMPACT — GEAR UP',
        detail: `Impacted terrain at ${Math.round(speedKnots)} KT without landing gear deployed.`,
        rootFactor: `Landing gear retracted (${Math.round(systems.gearDeploy * 100)}%) at ground contact.`,
        impactSpeedKts: Math.round(speedKnots),
        gLoad: Number(gLoad.toFixed(1)),
        impactPitchDeg: Number(pitchDeg.toFixed(1)),
        impactRollDeg: Number(rollDeg.toFixed(1)),
        aglFt: 0,
      };
      y = groundElevationM + 1.5;
    } else if (verticalSpeedFpm < -1180 || Math.abs(rollDeg) > 26 || pitchDeg < -8 || pitchDeg > 22) {
      crashed = true;
      crashReport = {
        cause: 'hard-landing',
        title: 'HARD LANDING GEAR COLLAPSE',
        detail: `Touchdown exceeded structural limits (${verticalSpeedFpm} FPM sink, ${Math.round(Math.abs(rollDeg))}° bank, ${pitchDeg.toFixed(1)}° pitch).`,
        rootFactor:
          verticalSpeedFpm < -1180
            ? `Excessive sink rate (${verticalSpeedFpm} FPM) collapsed main struts.`
            : Math.abs(rollDeg) > 26
              ? `Wingtip strike (${Math.round(Math.abs(rollDeg))}° bank angle) on touchdown.`
              : `Improper pitch attitude (${pitchDeg.toFixed(1)}°) caused nose gear / tail strike.`,
        impactSpeedKts: Math.round(speedKnots),
        gLoad: Number(gLoad.toFixed(1)),
        impactPitchDeg: Number(pitchDeg.toFixed(1)),
        impactRollDeg: Number(rollDeg.toFixed(1)),
        aglFt: 0,
      };
      y = groundElevationM + GEAR_HEIGHT_M;
    } else {
      // Smooth fighter touchdown onto main wheels (nose lowers gracefully during rollout!)
      onGround = true;
      justTouchedDown = true;
      y = groundElevationM + GEAR_HEIGHT_M;
      pitchDeg = clamp(pitchDeg, 0.6, 12.5);
      rollDeg = rollDeg * 0.35;
      quat = quatFromEulerYXZ(headingDeg, pitchDeg, rollDeg);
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
      quat,
      systems,
    },
    justTouchedDown,
    justLiftedOff,
    wakeEvent,
  };
}
