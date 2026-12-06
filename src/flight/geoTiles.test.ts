import test from 'node:test';
import assert from 'node:assert/strict';
import {
  decodeTerrariumElevationMeters,
  inferBiomeFromText,
  latLngToLocalMeters,
  latLngToTileFloat,
  tileMetricsMeters,
} from './geoTiles';

test('latLngToTileFloat maps equator prime meridian to center tile at zoom 13', () => {
  const { tx, ty } = latLngToTileFloat(0, 0, 13);
  assert.equal(tx, 4096);
  assert.equal(ty, 4096);
});

test('decodeTerrariumElevationMeters decodes sea level and high alpine elevation accurately', () => {
  assert.ok(Math.abs(decodeTerrariumElevationMeters(128, 0, 0) - 0) < 0.01);
  assert.ok(Math.abs(decodeTerrariumElevationMeters(139, 172, 0) - 2988) < 1);
});

test('tileMetricsMeters aligns origin tile near (0,0) and wraps cleanly across anti-meridian', () => {
  const lat = 35.6415;
  const lng = 139.763;
  const { tx, ty } = latLngToTileFloat(lat, lng, 13);
  const here = tileMetricsMeters(tx, ty, 13, lat, lng);
  assert.ok(Math.abs(here.centerX) < here.tileSizeM);
  assert.ok(Math.abs(here.centerZ) < here.tileSizeM);

  const east = tileMetricsMeters(tx + 1, ty, 13, lat, lng);
  assert.ok(east.centerX > here.centerX);

  const north = tileMetricsMeters(tx, ty - 1, 13, lat, lng);
  assert.ok(north.centerZ < here.centerZ);

  // Anti-meridian wrap check: origin at +179.99 deg, tile at tx=0 (-179.99 deg) should sit immediately East
  const n = Math.pow(2, 13);
  const edgeWrap = tileMetricsMeters(0, 4096, 13, 0, 179.99);
  assert.ok(edgeWrap.centerX > 0 && edgeWrap.centerX < (40075017 / n) * 2);
});

test('latLngToLocalMeters computes accurate East/North meters and anti-meridian wrapping', () => {
  const ne = latLngToLocalMeters(0.01, 0.01, 0, 0);
  assert.ok(ne.x > 1000 && ne.x < 1200);
  assert.ok(ne.z < -1000 && ne.z > -1200);

  const wrap = latLngToLocalMeters(0, -179.99, 0, 179.99);
  assert.ok(wrap.x > 2000 && wrap.x < 2500);
});

test('inferBiomeFromText extracts terrain biome from natural language', () => {
  assert.equal(inferBiomeFromText('Snowy ridge flight above Mount Fuji'), 'alpine');
  assert.equal(inferBiomeFromText('Tokyo harbor waterfront towers'), 'metropolis');
  assert.equal(inferBiomeFromText('Grand Canyon red rock gorge'), 'canyon');
});
