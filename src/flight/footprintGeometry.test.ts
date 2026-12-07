import test from 'node:test';
import assert from 'node:assert/strict';
import { addFootprintBuilding, createFootprintBuilder, triangulatePolygon } from './footprintGeometry';

test('triangulates an L-shaped footprint with the exact area', () => {
  const L: Array<[number, number]> = [[0, 0], [20, 0], [20, 8], [8, 8], [8, 20], [0, 20]];
  const tris = triangulatePolygon(L);
  assert.equal(tris.length, 4);
  let area = 0;
  for (const [a, b, c] of tris) {
    area += Math.abs((L[b][0] - L[a][0]) * (L[c][1] - L[a][1]) - (L[c][0] - L[a][0]) * (L[b][1] - L[a][1])) / 2;
  }
  assert.ok(Math.abs(area - 256) < 1e-6);
});

test('builds walls plus a gabled roof for a compact house', () => {
  const b = createFootprintBuilder();
  const ok = addFootprintBuilding(b, {
    pts: [[0, 0], [12, 0], [12, 8], [0, 8]],
    baseY: 0,
    wallH: 3,
    skirt: 1,
    wallColor: [0.8, 0.8, 0.7],
    roofColor: [0.5, 0.3, 0.2],
    allowGable: true,
  });
  assert.equal(ok, true);
  assert.equal(b.positions.length / 9, 14); // 8 wall + 4 slope + 2 gable triangles
  for (let i = 1; i < b.normals.length; i += 3) assert.ok(b.normals[i] > -0.01);
});
