import { clamp, normalizeHeadingDeg } from './physics';
import type {
  AircraftState,
  AirportRunwaySpawn,
  AutopilotMode,
  FlightInputState,
} from './types';

export interface AutopilotCommand {
  input: FlightInputState;
  nextMode: AutopilotMode;
  statusLabel: string;
  systemsPatch?: {
    gearDown?: boolean;
    flapsStep?: 0 | 1 | 2;
    airbrake?: boolean;
    canopyOpen?: boolean;
  };
}

const NEUTRAL: FlightInputState = {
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

function wrapAngle180(deg: number): number {
  let d = ((deg + 180) % 360 + 360) % 360 - 180;
  if (d < -180) d += 360;
  return d;
}

/**
 * Pure military Digital Flight Control System (DFCS) Autopilot:
 * - takeoff: runway alignment, full MIL/AB acceleration, Vr rotation at 128 KT, gear/flaps cleanup, climbs to 2,800 ft AGL -> cruise
 * - cruise: terrain-clearing altitude hold (min 3,600 ft MSL / 2,000 ft AGL) and 360 KT wings-level cruise
 * - land: 3-degree ILS glideslope vectoring to active runway, flaps/gear/airbrake scheduling, automatic flare & rollout braking
 */
export function computeAutopilotCommand(
  aircraft: AircraftState,
  mode: AutopilotMode,
  runway: AirportRunwaySpawn,
  terrainGroundY: number,
): AutopilotCommand {
  if (mode === 'off' || aircraft.crashed) {
    return { input: { ...NEUTRAL }, nextMode: 'off', statusLabel: 'MANUAL' };
  }

  const input: FlightInputState = { ...NEUTRAL };
  const systemsPatch: NonNullable<AutopilotCommand['systemsPatch']> = {};

  if (mode === 'takeoff') {
    systemsPatch.canopyOpen = false;
    systemsPatch.airbrake = false;

    const hdgErr = wrapAngle180(runway.headingDeg - aircraft.headingDeg);

    if (aircraft.onGround) {
      systemsPatch.gearDown = true;
      systemsPatch.flapsStep = 1;
      input.wheelBrake = false;
      input.throttleUp = aircraft.throttle < 0.98;
      input.afterburner = aircraft.speedKnots < 95 && aircraft.afterburnerTimer <= 0.1;

      if (hdgErr > 1.2) input.yawRight = true;
      else if (hdgErr < -1.2) input.yawLeft = true;

      if (aircraft.speedKnots >= 126) {
        input.pitchUp = true;
        return {
          input,
          nextMode: 'takeoff',
          statusLabel: `AP T/O ROTATE · ${Math.round(aircraft.speedKnots)} KT`,
          systemsPatch,
        };
      }
      return {
        input,
        nextMode: 'takeoff',
        statusLabel: `AP TAKEOFF ROLL · ${Math.round(aircraft.speedKnots)} KT`,
        systemsPatch,
      };
    }

    // Airborne initial climb-out
    if (aircraft.aglFt > 85 && aircraft.systems.gearDown) {
      systemsPatch.gearDown = false;
    }
    if (aircraft.aglFt > 480 && aircraft.speedKnots > 215 && aircraft.systems.flapsStep > 0) {
      systemsPatch.flapsStep = 0;
    }

    const desiredRoll = clamp(hdgErr * 1.4, -20, 20);
    const rollErr = desiredRoll - aircraft.rollDeg;
    if (rollErr > 2.2) input.bankRight = true;
    else if (rollErr < -2.2) input.bankLeft = true;

    const targetPitch = 13.5;
    if (aircraft.pitchDeg < targetPitch - 1.0) input.pitchUp = true;
    else if (aircraft.pitchDeg > targetPitch + 1.5) input.pitchDown = true;

    if (aircraft.speedKnots < 310) input.throttleUp = true;
    else if (aircraft.speedKnots > 350) input.throttleDown = true;

    if (aircraft.aglFt >= 2800 && aircraft.speedKnots >= 240) {
      return {
        input,
        nextMode: 'cruise',
        statusLabel: 'AP CRUISE · 360 KT',
        systemsPatch: { ...systemsPatch, gearDown: false, flapsStep: 0 },
      };
    }

    return {
      input,
      nextMode: 'takeoff',
      statusLabel: `AP CLIMB ${aircraft.aglFt} FT AGL`,
      systemsPatch,
    };
  }

  if (mode === 'cruise') {
    systemsPatch.gearDown = false;
    systemsPatch.flapsStep = 0;
    systemsPatch.airbrake = false;

    if (aircraft.onGround) {
      // If engaged while still on runway, perform automatic takeoff cleanly!
      return computeAutopilotCommand(aircraft, 'takeoff', runway, terrainGroundY);
    }

    // Wings level stability
    if (aircraft.rollDeg > 2.0) input.bankLeft = true;
    else if (aircraft.rollDeg < -2.0) input.bankRight = true;

    const minSafeAltFt = Math.max(3600, Math.round(terrainGroundY * 3.28084 + 2200));
    const altErrFt = minSafeAltFt - aircraft.altitudeFt;
    const targetPitch = clamp(altErrFt * 0.011 - aircraft.verticalSpeedFpm * 0.0028, -9, 14);
    const pitchErr = targetPitch - aircraft.pitchDeg;
    if (pitchErr > 0.9) input.pitchUp = true;
    else if (pitchErr < -0.9) input.pitchDown = true;

    if (aircraft.speedKnots < 348) input.throttleUp = true;
    else if (aircraft.speedKnots > 372) input.throttleDown = true;

    return {
      input,
      nextMode: 'cruise',
      statusLabel: `AP CRUISE · ${minSafeAltFt.toLocaleString()} FT`,
      systemsPatch,
    };
  }

  // mode === 'land': Full ILS Automatic Approach, Flare & Rollout
  const rwyHdgRad = (runway.headingDeg * Math.PI) / 180;
  const rwyFwdX = Math.sin(rwyHdgRad);
  const rwyFwdZ = -Math.cos(rwyHdgRad);
  const rwyRightX = Math.cos(rwyHdgRad);
  const rwyRightZ = Math.sin(rwyHdgRad);

  // Offset vector from runway threshold to aircraft in meters using geodetic coordinates
  const dNorthM = (aircraft.lat - runway.lat) * 111320;
  const dEastM =
    (aircraft.lng - runway.lng) *
    (111320 * Math.max(0.2, Math.cos((runway.lat * Math.PI) / 180)));
  const relX = dEastM;
  const relZ = -dNorthM;

  // Along-track (+ = down runway past threshold, - = approaching threshold from behind)
  const alongRunwayM = relX * rwyFwdX + relZ * rwyFwdZ;
  const lateralOffsetM = relX * rwyRightX + relZ * rwyRightZ;

  if (aircraft.onGround) {
    systemsPatch.gearDown = true;
    systemsPatch.flapsStep = 2;
    systemsPatch.airbrake = true;
    input.throttleDown = true;
    input.wheelBrake = true;

    const hdgErr = wrapAngle180(runway.headingDeg - aircraft.headingDeg);
    const steerCmd = clamp(hdgErr - lateralOffsetM * 0.18, -25, 25);
    if (steerCmd > 1.5) input.yawRight = true;
    else if (steerCmd < -1.5) input.yawLeft = true;

    if (aircraft.speedKnots <= 14) {
      return {
        input: { ...NEUTRAL, wheelBrake: true },
        nextMode: 'off',
        statusLabel: 'AUTOLAND COMPLETE',
        systemsPatch: { gearDown: true, flapsStep: 1, airbrake: false },
      };
    }

    return {
      input,
      nextMode: 'land',
      statusLabel: `AUTOLAND ROLLOUT · ${Math.round(aircraft.speedKnots)} KT`,
      systemsPatch,
    };
  }

  // Distance to touchdown aiming point (280m past runway threshold)
  const aimOffsetM = Math.min(300, runway.lengthM * 0.15);
  const distBeforeAimM = aimOffsetM - alongRunwayM;

  // Remain coupled down the entire approach & touchdown zone unless overshot past 55% runway length or far off-course
  const hdgToRunwayErr = Math.abs(wrapAngle180(runway.headingDeg - aircraft.headingDeg));
  const inApproachCorridor =
    distBeforeAimM >= -runway.lengthM * 0.55 &&
    Math.abs(lateralOffsetM) <= 1200 &&
    (distBeforeAimM > 450 || hdgToRunwayErr < 75);

  let targetX = rwyFwdX * (distBeforeAimM > 0 ? aimOffsetM : runway.lengthM * 0.75);
  let targetZ = rwyFwdZ * (distBeforeAimM > 0 ? aimOffsetM : runway.lengthM * 0.75);
  if (!inApproachCorridor) {
    // Steer to final approach intercept gate 4.2 km behind threshold
    targetX = -rwyFwdX * 4200;
    targetZ = -rwyFwdZ * 4200;
  }

  const toTargetDeg = normalizeHeadingDeg((Math.atan2(targetX - relX, -(targetZ - relZ)) * 180) / Math.PI);
  const onExtendedFinal = inApproachCorridor;

  let desiredHeadingDeg = toTargetDeg;
  if (onExtendedFinal) {
    // Localizer tracking: intercept smoothly onto runway heading
    const interceptAngle = clamp(-lateralOffsetM * 0.045, -32, 32);
    desiredHeadingDeg = normalizeHeadingDeg(runway.headingDeg + interceptAngle);
  }

  const hdgErr = wrapAngle180(desiredHeadingDeg - aircraft.headingDeg);
  const maxBank = aircraft.aglFt < 180 ? 12 : 28;
  const desiredRoll = clamp(hdgErr * 1.35, -maxBank, maxBank);
  const rollErr = desiredRoll - aircraft.rollDeg;
  if (rollErr > 1.8) input.bankRight = true;
  else if (rollErr < -1.8) input.bankLeft = true;

  // Configure gear, flaps, and approach airspeed
  const distToRunwayM = Math.hypot(relX - rwyFwdX * aimOffsetM, relZ - rwyFwdZ * aimOffsetM);
  const targetSpeedKts =
    distBeforeAimM > -400 && distBeforeAimM < 1400 && onExtendedFinal
      ? 144
      : distToRunwayM < 5500
        ? 170
        : 220;

  if (distToRunwayM < 6800 || aircraft.speedKnots < 235) {
    systemsPatch.gearDown = true;
    systemsPatch.flapsStep = 2;
  } else {
    systemsPatch.flapsStep = 1;
  }
  systemsPatch.airbrake = aircraft.speedKnots > targetSpeedKts + 26;

  // Short-final flare scheduling (< 40 ft AGL on runway centerline)
  const isFlare = onExtendedFinal && distBeforeAimM < 650 && aircraft.aglFt <= 40;
  if (isFlare) {
    // Smooth -0.9° to -1.3° flight-path settle (~ -160 to -260 FPM sink) for soft main-gear kiss
    const targetSinkFpm = aircraft.aglFt <= 14 ? -220 : -180;
    const flarePitch = clamp(-0.9 - (aircraft.verticalSpeedFpm - targetSinkFpm) * 0.004, -2.4, 0.2);
    const pitchErr = flarePitch - aircraft.pitchDeg;
    if (pitchErr > 0.4) input.pitchUp = true;
    else if (pitchErr < -0.4) input.pitchDown = true;
    input.throttleDown = true;
    return {
      input,
      nextMode: 'land',
      statusLabel: `AUTOLAND FLARE · ${aircraft.aglFt} FT`,
      systemsPatch,
    };
  }

  if (aircraft.speedKnots < targetSpeedKts - 8) input.throttleUp = true;
  else if (aircraft.speedKnots > targetSpeedKts + 8) input.throttleDown = true;

  const rwyEleM = Math.max(0, runway.elevationFt / 3.28084);
  const safeBaseM = distBeforeAimM < 700 ? terrainGroundY : Math.max(terrainGroundY, rwyEleM);
  let desiredAltM = safeBaseM + 480;
  if (onExtendedFinal) {
    const glideSlopeHeightM =
      distBeforeAimM > 0
        ? clamp(distBeforeAimM * Math.tan((3.0 * Math.PI) / 180), 2.0, 850)
        : 1.5;
    desiredAltM = safeBaseM + glideSlopeHeightM;
  } else {
    desiredAltM = Math.max(terrainGroundY + 260, safeBaseM + 420);
  }

  const altErrM = desiredAltM - aircraft.y;
  const vsMps = aircraft.verticalSpeedFpm / 196.85;
  const desiredPitch = clamp(altErrM * 0.26 - vsMps * 0.72, -8, 11);
  const pitchErr = desiredPitch - aircraft.pitchDeg;
  if (pitchErr > 0.65) input.pitchUp = true;
  else if (pitchErr < -0.65) input.pitchDown = true;

  const distNm = (distToRunwayM / 1852).toFixed(1);
  return {
    input,
    nextMode: 'land',
    statusLabel: `AUTOLAND ${runway.icao} ${runway.runwayId} · ${distNm} NM`,
    systemsPatch,
  };
}
