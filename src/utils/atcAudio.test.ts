import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  computeClockBearingAndDistance,
  formatAtisBroadcast,
  formatDepartureHandover,
  formatInterceptVectorCall,
  formatRunwayIncursionWarning,
  formatSpokenCallsign,
  formatSpokenRunway,
  formatTakeoffClearance,
  formatTrafficTowerChatter,
  formatTrafficTowerSpeech,
  resolveTowerStationName,
} from './atcAudio.ts';
import type { AirportRunwaySpawn, LiveMetarTelemetry, LiveTrafficFlight } from '../flight/types.ts';

describe('ATC Radio Formatting & Intercept Vectors', () => {
  it('computes accurate 12-hour clock position and NM distance to live traffic', () => {
    // Target ~10km straight North of JFK on heading 360 => 12 o'clock
    const vNorth = computeClockBearingAndDistance(40.6413, -73.7781, 0, 40.7313, -73.7781);
    assert.equal(vNorth.clockOClock, 12);
    assert.ok(vNorth.distanceNm > 4.5 && vNorth.distanceNm < 6.5);

    // Target straight East while flying North (0 deg) => 3 o'clock
    const vEast = computeClockBearingAndDistance(40.6413, -73.7781, 0, 40.6413, -73.66);
    assert.equal(vEast.clockOClock, 3);
  });

  it('formats player-only tower advisories, speech telephony, runway incursion warnings, and BRA vectors', () => {
    const sample: LiveTrafficFlight = {
      hex: 'a12345',
      callsign: 'DAL418',
      registration: 'N418DX',
      aircraftType: 'B763',
      category: 'heavy',
      lat: 40.68,
      lng: -73.72,
      altitudeFt: 2450,
      speedKnots: 158,
      headingDeg: 224,
      verticalRateFpm: -750,
      rollDeg: -2,
      squawk: '1421',
      phase: 'APPROACH',
      distNm: 4.1,
    };

    const chatter = formatTrafficTowerChatter(sample, 'KJFK TWR', 40.6413, -73.7781, 304);
    assert.ok(chatter.startsWith('Aether One,'));
    assert.ok(chatter.includes('DAL418'));
    assert.ok(chatter.includes('B763'));
    assert.ok(chatter.includes('final approach'));

    const speech = formatTrafficTowerSpeech(sample, 'KJFK TWR', 40.6413, -73.7781, 304);
    assert.ok(speech.startsWith('Aether One,'));
    assert.ok(speech.toLowerCase().includes('delta'));
    assert.ok(speech.toLowerCase().includes('heavy'));
    assert.equal(formatSpokenCallsign(sample), 'Delta four one eight');

    const rwy: AirportRunwaySpawn = {
      icao: 'KJFK',
      name: 'John F. Kennedy Intl',
      city: 'New York, USA',
      runwayId: 'RWY 31L',
      lat: 40.6254,
      lng: -73.7634,
      headingDeg: 304,
      lengthM: 4423,
      widthM: 60,
      elevationFt: 13,
      biome: 'metropolis',
    };
    const incursion = formatRunwayIncursionWarning('KJFK TWR', rwy, 'UAL902', 'B77W', 0.9, 1);
    assert.ok(incursion.displayText.includes('Aether One'));
    assert.ok(incursion.displayText.includes('EXPEDITE TAKEOFF'));
    assert.ok(incursion.spokenText.includes('United niner zero two'));

    const vectorCall = formatInterceptVectorCall(45, 40.6413, -73.7781, sample, 'KJFK TWR');
    assert.ok(vectorCall.includes('Aether One'));
    assert.ok(vectorCall.includes('DAL418'));
    assert.ok(vectorCall.includes("o'clock"));
  });

  it('formats ATIS broadcast, METAR takeoff clearance, spoken runway, and departure handover', () => {
    const rwy: AirportRunwaySpawn = {
      icao: 'KJFK',
      name: 'John F. Kennedy Intl',
      city: 'New York, USA',
      runwayId: 'RWY 31L',
      lat: 40.6254,
      lng: -73.7634,
      headingDeg: 304,
      lengthM: 4423,
      widthM: 60,
      elevationFt: 13,
      biome: 'metropolis',
    };
    const metar: LiveMetarTelemetry = {
      icaoId: 'KJFK',
      name: 'Kennedy Intl',
      rawOb: 'KJFK 061351Z 31014G22KT 10SM FEW045 14/02 A3012',
      fltCat: 'VFR',
      tempC: 14,
      dewpointC: 2,
      windDirDeg: 310,
      windSpdKts: 14,
      windGustKts: 22,
      visibilitySm: 10,
      altimHpa: 1020,
      clouds: [{ cover: 'FEW', baseFt: 4500 }],
    };

    assert.equal(formatSpokenRunway('RWY 31L'), 'runway three one left');

    const atis = formatAtisBroadcast(rwy, null, metar, 'Bravo');
    assert.ok(atis.displayText.includes('QNH 1020'));
    assert.ok(atis.displayText.includes('310/14G22KT'));
    assert.ok(atis.spokenText.includes('Bravo'));

    const clearance = formatTakeoffClearance('KJFK TWR', rwy, null, metar);
    assert.ok(clearance.displayText.includes('QNH 1020'));
    assert.ok(clearance.spokenText.includes('runway three one left'));

    const handover = formatDepartureHandover(rwy, 285, 1650);
    assert.ok(handover.displayText.includes('124.35'));
    assert.ok(handover.spokenText.includes('one two four decimal three five'));
  });

  it('resolves station label from nearby OSM airport or region fallback', () => {
    assert.equal(
      resolveTowerStationName(
        [{ name: 'Kennedy Intl', icao: 'KJFK', iata: 'JFK', eleM: 4, x: 0, z: 0 }],
        'New York',
      ),
      'KJFK TWR',
    );
    assert.equal(resolveTowerStationName([], 'Bernese Alps'), 'BERNESE ALPS APP');
  });
});
