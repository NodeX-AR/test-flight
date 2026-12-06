import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createInitialAircraftState,
  createRunwayAircraftState,
  MAX_AFTERBURNER_KTS,
  METERS_PER_SECOND_PER_KNOT,
  normalizeHeadingDeg,
  recenterLocalFlightSpace,
  stepFlightPhysics,
} from './physics';
import { pickRandomAirportRunway } from './airports';
import type { FlightInputState } from './types';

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

test('normalizeHeadingDeg wraps negative and >=360 angles cleanly', () => {
  assert.equal(normalizeHeadingDeg(-15), 345);
  assert.equal(normalizeHeadingDeg(375), 15);
  assert.equal(normalizeHeadingDeg(360), 0);
});

test('aircraft cruises smoothly forward at true 1:1 speed without stalling', () => {
  const start = createInitialAircraftState({ lat: 46.5475, lng: 7.9851 });
  let curr = start;
  for (let i = 0; i < 30; i++) {
    curr = stepFlightPhysics(curr, NEUTRAL_INPUT, 0.033).state;
  }
  assert.ok(curr.flightTimeSec > 0.9);
  assert.ok(curr.distanceNm > 0.1);
  assert.equal(curr.crashed, false);
  const movedM = Math.hypot(curr.x - start.x, curr.z - start.z);
  const expectedApproxM = start.speedKnots * METERS_PER_SECOND_PER_KNOT * curr.flightTimeSec;
  assert.ok(Math.abs(movedM - expectedApproxM) < 60);
});

test('WASD banking, pitch, and afterburner modify heading, altitude, G-load, and speed', () => {
  const start = createInitialAircraftState({ lat: 40.708, lng: -74.015 });
  const input: FlightInputState = {
    ...NEUTRAL_INPUT,
    pitchUp: true,
    bankRight: true,
    afterburner: true,
  };
  let curr = start;
  for (let i = 0; i < 12; i++) {
    curr = stepFlightPhysics(curr, input, 0.05).state;
  }
  assert.ok(curr.headingDeg > start.headingDeg);
  assert.ok(curr.rollDeg > 35);
  assert.ok(curr.pitchDeg > 15);
  assert.ok(curr.altitudeFt > start.altitudeFt);
  assert.ok(curr.gLoad > 2.0);
  assert.ok(curr.speedKnots > start.speedKnots);
  assert.ok(curr.speedKnots <= MAX_AFTERBURNER_KTS);
});

test('dt clamping protects kinematics against huge frame spikes', () => {
  const start = createInitialAircraftState({ lat: 46.5475, lng: 7.9851 });
  const spiked = stepFlightPhysics(start, { ...NEUTRAL_INPUT, pitchDown: true }, 12.0).state;
  assert.ok(spiked.flightTimeSec <= 0.051);
  assert.equal(spiked.crashed, false);
});

test('gear-up impact triggers terrain crash while gear-down gentle touchdown lands safely', () => {
  const gearUpJet = createInitialAircraftState({ lat: 40.6413, lng: -73.7781 }, { y: 1.5 });
  const gearCrash = stepFlightPhysics(gearUpJet, NEUTRAL_INPUT, 0.03, { groundElevationM: 0 }).state;
  assert.equal(gearCrash.crashed, true);
  assert.equal(gearCrash.crashReport?.cause, 'terrain');

  const landingJet = createInitialAircraftState(
    { lat: 40.6413, lng: -73.7781 },
    { y: 2.0, speedKnots: 155 },
  );
  landingJet.systems.gearDown = true;
  landingJet.systems.gearDeploy = 1.0;
  const landed = stepFlightPhysics(landingJet, NEUTRAL_INPUT, 0.03, { groundElevationM: 0 });
  assert.equal(landed.state.crashed, false);
  assert.equal(landed.state.onGround, true);
  assert.equal(landed.justTouchedDown, true);
});

test('building collider and live traffic proximity trigger crash and wake turbulence events', () => {
  const jet = createInitialAircraftState({ lat: 40.708, lng: -74.015 }, { y: 180 });
  const hitBuilding = stepFlightPhysics(jet, NEUTRAL_INPUT, 0.03, {
    groundElevationM: 0,
    buildings: [{ id: 'b1', minX: -20, maxX: 60, minZ: -60, maxZ: 20, baseY: 0, topY: 300 }],
  }).state;
  assert.equal(hitBuilding.crashed, true);
  assert.equal(hitBuilding.crashReport?.cause, 'building');

  const flyby = stepFlightPhysics(jet, NEUTRAL_INPUT, 0.03, {
    groundElevationM: 0,
    traffic: [
      {
        hex: 'a1',
        callsign: 'DAL412',
        registration: 'N412DL',
        aircraftType: 'B77W',
        category: 'heavy',
        lat: 40.708,
        lng: -74.014,
        altitudeFt: 690,
        speedKnots: 250,
        headingDeg: 25,
        verticalRateFpm: 0,
        rollDeg: 0,
        squawk: '1200',
        phase: 'CRUISE',
        distNm: 0.1,
        x: 90,
        y: 180,
        z: 0,
      },
    ],
  });
  assert.equal(flyby.state.crashed, false);
  assert.ok(flyby.wakeEvent !== null);
  assert.equal(flyby.wakeEvent?.callsign, 'DAL412');
});

test('recenterLocalFlightSpace resets aircraft local coords to (0,0)', () => {
  const start = createInitialAircraftState({ lat: 35.6415, lng: 139.763 });
  const moved = { ...start, x: 14200, z: -9800 };
  const { state, shiftX, shiftZ } = recenterLocalFlightSpace(moved);
  assert.equal(state.x, 0);
  assert.equal(state.z, 0);
  assert.equal(shiftX, 14200);
  assert.equal(shiftZ, -9800);
});

test('runway spawn accelerates on afterburner and rotates cleanly into airborne climb', () => {
  const runway = pickRandomAirportRunway();
  let curr = createRunwayAircraftState(runway, 0);
  assert.equal(curr.onGround, true);
  assert.equal(curr.speedKnots, 0);

  let liftedOff = false;
  for (let i = 0; i < 65; i++) {
    const res = stepFlightPhysics(
      curr,
      {
        ...NEUTRAL_INPUT,
        afterburner: i === 0,
        throttleUp: true,
        pitchUp: curr.speedKnots >= 122,
      },
      0.05,
      { groundElevationM: 0, onRunwaySurface: true },
    );
    curr = res.state;
    if (res.justLiftedOff) liftedOff = true;
  }
  assert.equal(liftedOff, true);
  assert.equal(curr.onGround, false);
  assert.ok(curr.speedKnots > 130);
});

test('open water impact and high-bank hard landing trigger distinct crash reports', () => {
  const seaJet = createInitialAircraftState({ lat: 37.6, lng: -122.3 }, { y: 1.0, speedKnots: 320 });
  const seaCrash = stepFlightPhysics(seaJet, NEUTRAL_INPUT, 0.03, {
    groundElevationM: 0,
    isWater: true,
  }).state;
  assert.equal(seaCrash.crashed, true);
  assert.equal(seaCrash.crashReport?.cause, 'water-impact');

  const bankedJet = createInitialAircraftState({
    lat: 37.6,
    lng: -122.3,
  }, { y: 1.8, speedKnots: 165, rollDeg: 38 });
  bankedJet.systems.gearDown = true;
  bankedJet.systems.gearDeploy = 1.0;
  const hardCrash = stepFlightPhysics(bankedJet, NEUTRAL_INPUT, 0.03, {
    groundElevationM: 0,
    onRunwaySurface: true,
  }).state;
  assert.equal(hardCrash.crashed, true);
  assert.equal(hardCrash.crashReport?.cause, 'hard-landing');
});

test('landing airliner overtaking idle player on active runway triggers runway incursion crash', () => {
  const runway = pickRandomAirportRunway();
  const parkedOnRunway = createRunwayAircraftState(runway, 0);
  const res = stepFlightPhysics(parkedOnRunway, NEUTRAL_INPUT, 0.03, {
    groundElevationM: 0,
    onRunwaySurface: true,
    traffic: [
      {
        hex: 'rwy-inc-01',
        callsign: 'UAL902',
        registration: 'N772UA',
        aircraftType: 'B77W',
        category: 'heavy',
        lat: runway.lat,
        lng: runway.lng,
        altitudeFt: runway.elevationFt,
        speedKnots: 155,
        headingDeg: runway.headingDeg,
        verticalRateFpm: -850,
        rollDeg: 0,
        squawk: '1200',
        phase: 'LANDING',
        distNm: 0,
        x: 0,
        y: 3.0,
        z: 0,
      },
    ],
  });
  assert.equal(res.state.crashed, true);
  assert.equal(res.state.crashReport?.cause, 'aircraft');
  assert.equal(res.state.crashReport?.title, 'RUNWAY INCURSION COLLISION');
});

test('holding pitchUp performs full 360-degree vertical loop without getting stuck nose-high', () => {
  let curr = createInitialAircraftState({ lat: 46.5475, lng: 7.9851 }, { y: 1400, speedKnots: 460 });
  const startHeading = curr.headingDeg;
  let reachedInverted = false;
  let recoveredUpright = false;

  // Hold pitchUp + throttleUp continuously (~6.5s full vertical loop at ~56 deg/s)
  const loopInput: FlightInputState = { ...NEUTRAL_INPUT, pitchUp: true, throttleUp: true };
  for (let i = 0; i < 200; i++) {
    curr = stepFlightPhysics(curr, loopInput, 0.04).state;
    if (Math.abs(curr.rollDeg) > 120) {
      reachedInverted = true;
    }
    if (reachedInverted && Math.abs(curr.rollDeg) < 25 && Math.abs(curr.pitchDeg) < 25) {
      recoveredUpright = true;
      break;
    }
  }

  assert.equal(curr.crashed, false);
  assert.equal(reachedInverted, true, 'Jet should invert smoothly over the top of the loop');
  assert.equal(recoveredUpright, true, 'Jet should complete full 360° loop back to upright horizon');
  const hdgDiff = Math.abs((((curr.headingDeg - startHeading) + 540) % 360) - 180);
  assert.ok(hdgDiff < 25, `Heading drift after vertical loop should stay minimal (got ${hdgDiff.toFixed(1)}°)`);
});

test('gear-down flared touchdown settles smoothly onto runway rollout without snapping', () => {
  let curr = createInitialAircraftState(
    { lat: 40.6413, lng: -73.7781 },
    { y: 5.5, speedKnots: 150, pitchDeg: -2.8 },
  );
  curr.systems.gearDown = true;
  curr.systems.gearDeploy = 1.0;
  curr.systems.flapsStep = 2;

  let touchedDown = false;
  let touchdownPitch = 0;
  for (let i = 0; i < 140; i++) {
    const agl = curr.y;
    const flareStick = !curr.onGround && agl < 3.5 && curr.pitchDeg < -0.9;
    const res = stepFlightPhysics(
      curr,
      { ...NEUTRAL_INPUT, throttleDown: true, pitchUp: flareStick, wheelBrake: touchedDown },
      0.033,
      { groundElevationM: 0, onRunwaySurface: true },
    );
    curr = res.state;
    if (res.justTouchedDown) {
      touchedDown = true;
      touchdownPitch = curr.pitchDeg;
    }
  }

  assert.equal(curr.crashed, false);
  assert.equal(touchedDown, true);
  assert.equal(curr.onGround, true);
  assert.ok(touchdownPitch >= 0.6, 'Touchdown should preserve main-gear attitude without snapping');
  assert.ok(curr.pitchDeg <= touchdownPitch + 0.01 && curr.pitchDeg >= 0.59, 'Nosewheel should settle smoothly onto runway');
  assert.ok(curr.speedKnots < 140, 'Wheel braking & aerobraking should decelerate rollout');
});
