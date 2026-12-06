import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createInitialAircraftState,
  MAX_AFTERBURNER_KTS,
  METERS_PER_SECOND_PER_KNOT,
  normalizeHeadingDeg,
  recenterLocalFlightSpace,
  stepFlightPhysics,
} from './physics';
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
  for (let i = 0; i < 20; i++) {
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
