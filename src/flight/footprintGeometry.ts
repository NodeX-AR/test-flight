/**
 * Builds real building shapes from OSM footprint polygons: vertical walls following the true outline
 * plus either a gabled roof (compact, near-rectangular houses) or a flat roof (everything else).
 * Pure math, no three.js dependency, so it can be unit tested. Everything for a tile is merged
 * into a single buffer, which keeps draw calls low even with thousands of buildings.
 */

export interface FootprintBuilder {
  positions: number[];
  normals: number[];
  colors: number[];
}

export function createFootprintBuilder(): FootprintBuilder {
  return { positions: [], normals: [], colors: [] };
}

export interface FootprintSpec {
  /** Footprint vertices in local meters: [x, z] (no repeated closing vertex). */
  pts: Array<[number, number]>;
  /** Y of the wall base (ground) in local space. */
  baseY: number;
  /** Wall height above baseY. */
  wallH: number;
  /** Extra wall length buried below baseY so slopes never show gaps. */
  skirt: number;
  wallColor: [number, number, number];
  roofColor: [number, number, number];
  /** Allow a gabled roof when the footprint is compact and roughly rectangular. */
  allowGable: boolean;
}

type V3 = [number, number, number];

function pushTri(b: FootprintBuilder, p0: V3, p1: V3, p2: V3, n: V3, c: [number, number, number]): void {
  // Orient the triangle so its geometric normal agrees with the intended normal
  const e1: V3 = [p1[0] - p0[0], p1[1] - p0[1], p1[2] - p0[2]];
  const e2: V3 = [p2[0] - p0[0], p2[1] - p0[1], p2[2] - p0[2]];
  const cx = e1[1] * e2[2] - e1[2] * e2[1];
  const cy = e1[2] * e2[0] - e1[0] * e2[2];
  const cz = e1[0] * e2[1] - e1[1] * e2[0];
  const flip = cx * n[0] + cy * n[1] + cz * n[2] < 0;
  const a = p0;
  const bb = flip ? p2 : p1;
  const cc = flip ? p1 : p2;
  for (const p of [a, bb, cc]) {
    b.positions.push(p[0], p[1], p[2]);
    b.normals.push(n[0], n[1], n[2]);
    b.colors.push(c[0], c[1], c[2]);
  }
}

function signedArea(pts: Array<[number, number]>): number {
  let a = 0;
  for (let i = 0; i < pts.length; i++) {
    const [x0, z0] = pts[i];
    const [x1, z1] = pts[(i + 1) % pts.length];
    a += x0 * z1 - x1 * z0;
  }
  return a * 0.5;
}

/** Ear clipping triangulation for a simple polygon. Returns index triples into pts. */
export function triangulatePolygon(input: Array<[number, number]>): Array<[number, number, number]> {
  const n = input.length;
  if (n < 3) return [];
  const idx: number[] = [];
  const ccw = signedArea(input) > 0;
  for (let i = 0; i < n; i++) idx.push(ccw ? i : n - 1 - i);

  const tris: Array<[number, number, number]> = [];
  const cross = (a: number, b: number, c: number): number =>
    (input[b][0] - input[a][0]) * (input[c][1] - input[a][1]) -
    (input[b][1] - input[a][1]) * (input[c][0] - input[a][0]);
  const inside = (p: number, a: number, b: number, c: number): boolean => {
    const d1 = cross(a, b, p);
    const d2 = cross(b, c, p);
    const d3 = cross(c, a, p);
    return d1 >= -1e-9 && d2 >= -1e-9 && d3 >= -1e-9;
  };

  let guard = 0;
  while (idx.length > 3 && guard++ < n * n) {
    let clipped = false;
    for (let i = 0; i < idx.length; i++) {
      const ia = idx[(i + idx.length - 1) % idx.length];
      const ib = idx[i];
      const ic = idx[(i + 1) % idx.length];
      if (cross(ia, ib, ic) <= 1e-9) continue; // reflex or degenerate corner
      let ear = true;
      for (const other of idx) {
        if (other === ia || other === ib || other === ic) continue;
        if (inside(other, ia, ib, ic)) {
          ear = false;
          break;
        }
      }
      if (!ear) continue;
      tris.push([ia, ib, ic]);
      idx.splice(i, 1);
      clipped = true;
      break;
    }
    if (!clipped) {
      // Degenerate / self-intersecting outline: fall back to a fan so something still renders
      for (let i = 1; i < idx.length - 1; i++) tris.push([idx[0], idx[i], idx[i + 1]]);
      return tris;
    }
  }
  if (idx.length === 3) tris.push([idx[0], idx[1], idx[2]]);
  return tris;
}

/** Appends one extruded building to the builder. Returns false if the outline was unusable. */
export function addFootprintBuilding(b: FootprintBuilder, spec: FootprintSpec): boolean {
  // Drop consecutive duplicates
  const pts: Array<[number, number]> = [];
  for (const p of spec.pts) {
    const last = pts[pts.length - 1];
    if (!last || Math.abs(last[0] - p[0]) > 0.05 || Math.abs(last[1] - p[1]) > 0.05) pts.push(p);
  }
  if (pts.length > 1) {
    const f = pts[0];
    const l = pts[pts.length - 1];
    if (Math.abs(f[0] - l[0]) <= 0.05 && Math.abs(f[1] - l[1]) <= 0.05) pts.pop();
  }
  if (pts.length < 3) return false;
  const area = Math.abs(signedArea(pts));
  if (area < 4) return false;

  const yBottom = spec.baseY - spec.skirt;
  const yEave = spec.baseY + spec.wallH;
  const wc = spec.wallColor;

  // Outward wall normals: for a positive-area polygon the outward normal of edge d is (dz, -dx)
  const sign = signedArea(pts) > 0 ? 1 : -1;
  for (let i = 0; i < pts.length; i++) {
    const [x0, z0] = pts[i];
    const [x1, z1] = pts[(i + 1) % pts.length];
    const dx = x1 - x0;
    const dz = z1 - z0;
    const len = Math.hypot(dx, dz);
    if (len < 0.05) continue;
    const n: V3 = [(sign * dz) / len, 0, (-sign * dx) / len];
    const shade = 0.88 + 0.12 * Math.abs(n[0]); // cheap baked side shading variation
    const c: [number, number, number] = [wc[0] * shade, wc[1] * shade, wc[2] * shade];
    const a: V3 = [x0, yBottom, z0];
    const bq: V3 = [x1, yBottom, z1];
    const cq: V3 = [x1, yEave, z1];
    const dq: V3 = [x0, yEave, z0];
    pushTri(b, a, bq, cq, n, c);
    pushTri(b, a, cq, dq, n, c);
  }

  // Oriented bounding rectangle from the longest edge
  let bestLen = 0;
  let ang = 0;
  for (let i = 0; i < pts.length; i++) {
    const [x0, z0] = pts[i];
    const [x1, z1] = pts[(i + 1) % pts.length];
    const l = Math.hypot(x1 - x0, z1 - z0);
    if (l > bestLen) {
      bestLen = l;
      ang = Math.atan2(z1 - z0, x1 - x0);
    }
  }
  const ca = Math.cos(ang);
  const sa = Math.sin(ang);
  let minU = Infinity;
  let maxU = -Infinity;
  let minV = Infinity;
  let maxV = -Infinity;
  for (const [x, z] of pts) {
    const u = x * ca + z * sa;
    const v = -x * sa + z * ca;
    if (u < minU) minU = u;
    if (u > maxU) maxU = u;
    if (v < minV) minV = v;
    if (v > maxV) maxV = v;
  }
  const lenU = maxU - minU;
  const lenV = maxV - minV;
  const rectArea = lenU * lenV;
  const fill = rectArea > 0 ? area / rectArea : 0;
  const shortSide = Math.min(lenU, lenV);
  const longSide = Math.max(lenU, lenV);
  const rc = spec.roofColor;

  const gable =
    spec.allowGable &&
    fill >= 0.86 &&
    shortSide >= 4 &&
    shortSide <= 20 &&
    longSide <= 45 &&
    longSide / shortSide >= 1.08 &&
    spec.wallH <= 14;

  if (gable) {
    // Ridge runs along the longer side of the oriented rectangle
    const overhang = 0.35;
    const uAxisIsLong = lenU >= lenV;
    const uMin = minU - overhang;
    const uMax = maxU + overhang;
    const vMin = minV - overhang;
    const vMax = maxV + overhang;
    const shortLen = (uAxisIsLong ? vMax - vMin : uMax - uMin) * 1;
    const ridgeH = Math.min(4.6, Math.max(1.4, shortLen * 0.26));
    const toWorld = (u: number, v: number, y: number): V3 => [u * ca - v * sa, y, u * sa + v * ca];
    const eave = yEave - 0.15;
    const top = eave + ridgeH;

    // Corners (u,v) at eave height and the two ridge ends
    let r0: V3;
    let r1: V3;
    const c00 = toWorld(uMin, vMin, eave);
    const c10 = toWorld(uMax, vMin, eave);
    const c11 = toWorld(uMax, vMax, eave);
    const c01 = toWorld(uMin, vMax, eave);
    const midU = (uMin + uMax) * 0.5;
    const midV = (vMin + vMax) * 0.5;
    const centre: [number, number] = [midU * ca - midV * sa, midU * sa + midV * ca];
    if (uAxisIsLong) {
      r0 = toWorld(uMin, midV, top);
      r1 = toWorld(uMax, midV, top);
      // Two long slopes
      slope(b, c00, c10, r1, r0, rc, 0.92);
      slope(b, c11, c01, r0, r1, rc, 1.0);
      // Gable ends
      pushTri(b, c00, c01, r0, outwardNormal(c00, c01, r0, centre), shadeColor(rc, 0.85));
      pushTri(b, c10, c11, r1, outwardNormal(c10, c11, r1, centre), shadeColor(rc, 0.85));
    } else {
      r0 = toWorld(midU, vMin, top);
      r1 = toWorld(midU, vMax, top);
      slope(b, c00, c01, r1, r0, rc, 0.92);
      slope(b, c11, c10, r0, r1, rc, 1.0);
      pushTri(b, c00, c10, r0, outwardNormal(c00, c10, r0, centre), shadeColor(rc, 0.85));
      pushTri(b, c01, c11, r1, outwardNormal(c01, c11, r1, centre), shadeColor(rc, 0.85));
    }
    return true;
  }

  // Flat roof (slightly darker so it reads as a roof slab) with a small parapet-height cap
  const tris = triangulatePolygon(pts);
  const up: V3 = [0, 1, 0];
  for (const [i0, i1, i2] of tris) {
    pushTri(
      b,
      [pts[i0][0], yEave, pts[i0][1]],
      [pts[i1][0], yEave, pts[i1][1]],
      [pts[i2][0], yEave, pts[i2][1]],
      up,
      rc,
    );
  }
  return true;
}

function shadeColor(c: [number, number, number], k: number): [number, number, number] {
  return [c[0] * k, c[1] * k, c[2] * k];
}

function rawNormal(a: V3, b: V3, c: V3): V3 {
  const e1: V3 = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
  const e2: V3 = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
  const x = e1[1] * e2[2] - e1[2] * e2[1];
  const y = e1[2] * e2[0] - e1[0] * e2[2];
  const z = e1[0] * e2[1] - e1[1] * e2[0];
  const l = Math.hypot(x, y, z) || 1;
  return [x / l, y / l, z / l];
}

/** Normal of a gable-end triangle, flipped (if needed) to point away from the roof centre. */
function outwardNormal(a: V3, b: V3, c: V3, centre: [number, number]): V3 {
  const n = rawNormal(a, b, c);
  const gx = (a[0] + b[0] + c[0]) / 3 - centre[0];
  const gz = (a[2] + b[2] + c[2]) / 3 - centre[1];
  return n[0] * gx + n[2] * gz < 0 ? [-n[0], -n[1], -n[2]] : n;
}

function slope(
  b: FootprintBuilder,
  a0: V3,
  a1: V3,
  r1: V3,
  r0: V3,
  color: [number, number, number],
  shade: number,
): void {
  const n = rawNormal(a0, a1, r1);
  // Slope faces must point upward; flip when the winding gave a downward normal
  const nn: V3 = n[1] < 0 ? [-n[0], -n[1], -n[2]] : n;
  const c = shadeColor(color, shade);
  pushTri(b, a0, a1, r1, nn, c);
  pushTri(b, a0, r1, r0, nn, c);
}
