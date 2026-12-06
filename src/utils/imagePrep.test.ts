import test from 'node:test';
import assert from 'node:assert/strict';
import { computeCenterCropRect, estimateBase64ByteLength } from './imagePrep';

test('computeCenterCropRect crops portrait photo to centered 16:9 region', () => {
  const rect = computeCenterCropRect(1080, 1920);
  assert.equal(rect.sx, 0);
  assert.equal(rect.sWidth, 1080);
  assert.equal(rect.sHeight, 608);
  assert.equal(rect.sy, Math.round((1920 - 608) / 2));
});

test('computeCenterCropRect crops ultra-wide photo horizontally to 16:9', () => {
  const rect = computeCenterCropRect(2560, 1080);
  assert.equal(rect.sy, 0);
  assert.equal(rect.sHeight, 1080);
  assert.equal(rect.sWidth, 1920);
  assert.equal(rect.sx, 320);
});

test('estimateBase64ByteLength handles padding accurately', () => {
  // "hello" -> "aGVsbG8=" -> 5 bytes
  assert.equal(estimateBase64ByteLength('aGVsbG8='), 5);
  // "hi" -> "aGk=" -> 2 bytes
  assert.equal(estimateBase64ByteLength('aGk='), 2);
});
