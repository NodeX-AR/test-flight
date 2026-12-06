import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  computeClockBearingAndDistance,
  formatInterceptVectorCall,
  formatTrafficTowerChatter,
  resolveTowerStationName,
} from './atcAudio.ts';
import type { LiveTrafficFlight } from '../flight/types.ts';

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

  it('formats authentic tower traffic and intercept calls using real callsigns', () => {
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

    const chatter = formatTrafficTowerChatter(sample, 'KJFK TWR');
    assert.ok(chatter.includes('DAL418'));
    assert.ok(chatter.includes('B763'));
    assert.ok(chatter.includes('final approach'));

    const vectorCall = formatInterceptVectorCall(45, 40.6413, -73.7781, sample, 'KJFK TWR');
    assert.ok(vectorCall.includes('Aether One'));
    assert.ok(vectorCall.includes('DAL418'));
    assert.ok(vectorCall.includes("o'clock"));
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
