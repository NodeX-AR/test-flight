import test from 'node:test';
import assert from 'node:assert/strict';
import {
  computeAtmosphereFromLive,
  computeSolarPosition,
  decodeWmoWeather,
  formatLocalClock,
} from './geoSolar';

test('computeSolarPosition gives positive sun elevation at local solar noon and negative at midnight', () => {
  // June 21 12:00 UTC near Prime Meridian -> high midday sun in Europe
  const noonUtc = new Date(Date.UTC(2026, 5, 21, 12, 0, 0));
  const parisNoon = computeSolarPosition(48.85, 2.35, noonUtc);
  assert.ok(parisNoon.elevationDeg > 55, `Expected >55 deg, got ${parisNoon.elevationDeg}`);

  // Same UTC instant at 180° longitude (local midnight) -> sun well below horizon
  const pacificMidnight = computeSolarPosition(20, 179, noonUtc);
  assert.ok(pacificMidnight.elevationDeg < -30, `Expected <-30 deg, got ${pacificMidnight.elevationDeg}`);
});

test('antipodal cities (New York vs Tokyo) reflect opposing day/night lighting at same UTC time', () => {
  const utc = new Date(Date.UTC(2026, 11, 6, 15, 30, 0)); // 15:30 UTC -> morning in NY, midnight night in Tokyo
  const ny = computeAtmosphereFromLive(40.71, -74.01, utc, null);
  const tokyo = computeAtmosphereFromLive(35.68, 139.76, utc, null);

  assert.ok(ny.elevationDeg > tokyo.elevationDeg + 30);
  assert.ok(tokyo.starOpacity > ny.starOpacity);
  assert.ok(ny.sunIntensity > tokyo.sunIntensity * 3, `Expected NY day (${ny.sunIntensity}) >> Tokyo night (${tokyo.sunIntensity})`);
  assert.ok(tokyo.sunIntensity >= 0.2 && tokyo.sunIntensity <= 0.45);
});

test('decodeWmoWeather classifies clear, fog, rain, snow, and storm codes', () => {
  assert.equal(decodeWmoWeather(0).kind, 'clear');
  assert.equal(decodeWmoWeather(45).kind, 'fog');
  assert.equal(decodeWmoWeather(61).kind, 'rain');
  assert.equal(decodeWmoWeather(73).kind, 'snow');
  assert.equal(decodeWmoWeather(95).kind, 'storm');
});

test('formatLocalClock applies live UTC offset or longitude fallback cleanly', () => {
  const utc = new Date(Date.UTC(2026, 11, 6, 12, 30, 0));
  const zurich = formatLocalClock(utc, 8.0, {
    temperatureC: -2,
    cloudCoverPct: 10,
    precipitationMm: 0,
    weatherCode: 0,
    weatherKind: 'clear',
    weatherLabel: 'Clear Sky',
    windSpeedKts: 5,
    windDirectionDeg: 210,
    utcOffsetSeconds: 3600,
    timezoneAbbr: 'CET',
    timezoneName: 'Europe/Zurich',
    fetchedAtMs: 0,
  });
  assert.equal(zurich.localTimeStr, '13:30');
  assert.equal(zurich.timezoneLabel, 'CET');
});
