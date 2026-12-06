import test from 'node:test';
import assert from 'node:assert/strict';
import { computeAutopilotCommand } from './autopilot';
import { GLOBAL_AIRPORT_RUNWAYS } from './airports';
import { createInitialAircraftState, createRunwayAircraftState, stepFlightPhysics } from './physics';

test('autopilot takeoff accelerates on runway, lifts off, cleans gear/flaps, and transitions to cruise', () => {
  const runway = GLOBAL_AIRPORT_RUNWAYS[0]; // KJFK
  const groundM = runway.elevationFt / 3.28084;
  let aircraft = createRunwayAircraftState(runway, groundM);
  let mode: 'off' | 'takeoff' | 'cruise' | 'land' = 'takeoff';
  let liftedOff = false;

  for (let i = 0; i < 900; i++) {
    const cmd = computeAutopilotCommand(aircraft, mode, runway, groundM);
    if (cmd.systemsPatch) {
      aircraft = {
        ...aircraft,
        systems: {
          ...aircraft.systems,
          ...cmd.systemsPatch,
        },
      };
    }
    mode = cmd.nextMode;
    const step = stepFlightPhysics(aircraft, cmd.input, 0.05, {
      groundElevationM: groundM,
      onRunwaySurface: aircraft.onGround,
    });
    aircraft = step.state;
    if (step.justLiftedOff) liftedOff = true;
    if (mode === 'cruise') break;
  }

  assert.equal(aircraft.crashed, false);
  assert.equal(liftedOff, true);
  assert.equal(mode, 'cruise');
  assert.equal(aircraft.systems.gearDown, false);
  assert.equal(aircraft.systems.flapsStep, 0);
  assert.ok(aircraft.aglFt >= 2800);
});

test('autopilot cruise holds wings-level terrain-safe altitude and airspeed', () => {
  const runway = GLOBAL_AIRPORT_RUNWAYS[1]; // RJTT
  const groundM = runway.elevationFt / 3.28084;
  let aircraft = createInitialAircraftState(
    { lat: runway.lat, lng: runway.lng },
    { headingDeg: runway.headingDeg, y: groundM + 1200, speedKnots: 310, rollDeg: 18 },
  );

  for (let i = 0; i < 240; i++) {
    const cmd = computeAutopilotCommand(aircraft, 'cruise', runway, groundM);
    if (cmd.systemsPatch) {
      aircraft = { ...aircraft, systems: { ...aircraft.systems, ...cmd.systemsPatch } };
    }
    aircraft = stepFlightPhysics(aircraft, cmd.input, 0.05, { groundElevationM: groundM }).state;
  }

  assert.equal(aircraft.crashed, false);
  assert.ok(Math.abs(aircraft.rollDeg) < 5);
  assert.ok(aircraft.altitudeFt >= 3200);
  assert.ok(aircraft.speedKnots > 325 && aircraft.speedKnots < 395);
});

test('autopilot land intercepts ILS glideslope, deploys gear & flaps, flares, and completes rollout', () => {
  const runway = GLOBAL_AIRPORT_RUNWAYS[0]; // KJFK
  const groundM = runway.elevationFt / 3.28084;
  const rwyRad = (runway.headingDeg * Math.PI) / 180;
  // Spawn 3.0 km behind threshold on extended centerline at ~180m AGL (~3.4 deg glideslope)
  const behindDistM = 3000;
  const startLat = runway.lat - (Math.cos(rwyRad) * behindDistM) / 111320;
  const startLng =
    runway.lng -
    (Math.sin(rwyRad) * behindDistM) / (111320 * Math.max(0.2, Math.cos((runway.lat * Math.PI) / 180)));

  let aircraft = createInitialAircraftState(
    { lat: startLat, lng: startLng },
    { headingDeg: runway.headingDeg, y: groundM + 180, speedKnots: 195 },
  );
  let mode: 'off' | 'takeoff' | 'cruise' | 'land' = 'land';
  let sawGearDeploy = false;
  let sawFlare = false;
  let touchedDown = false;

  for (let i = 0; i < 1600; i++) {
    const cmd = computeAutopilotCommand(aircraft, mode, runway, groundM);
    if (cmd.systemsPatch) {
      aircraft = { ...aircraft, systems: { ...aircraft.systems, ...cmd.systemsPatch } };
    }
    if (aircraft.systems.gearDown && aircraft.systems.flapsStep === 2) {
      sawGearDeploy = true;
    }
    if (cmd.statusLabel.includes('FLARE')) {
      sawFlare = true;
    }
    mode = cmd.nextMode;

    const res = stepFlightPhysics(aircraft, cmd.input, 0.04, {
      groundElevationM: groundM,
      onRunwaySurface: true,
    });
    aircraft = res.state;
    if (res.justTouchedDown) touchedDown = true;
    if (mode === 'off') break;
  }

  assert.equal(aircraft.crashed, false);
  assert.equal(sawGearDeploy, true);
  assert.equal(sawFlare, true);
  assert.equal(touchedDown, true);
  assert.equal(aircraft.onGround, true);
  assert.equal(mode, 'off');
  assert.ok(aircraft.speedKnots <= 15);
});
