import 'dotenv/config';
import express from 'express';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { VectorTile } from '@mapbox/vector-tile';
import { PbfReader } from 'pbf';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT || 3000);
const isProduction = process.env.NODE_ENV === 'production';

// Lightweight in-memory tile LRU cache so repeated flyovers & multi-LOD horizon rings feel instant
const TILE_CACHE_MAX = 1200;
const tileCache = new Map<string, { contentType: string; buf: Buffer }>();
const featureCache = new Map<string, { ts: number; data: unknown }>();
const trafficCache = new Map<string, { ts: number; data: unknown }>();

let openFreeMapTileTemplate: { ts: number; tmpl: string } = {
  ts: 0,
  tmpl: 'https://tiles.openfreemap.org/planet/20261122_124456_pt/{z}/{x}/{y}.pbf',
};

async function getOpenFreeMapTemplate(): Promise<string> {
  const now = Date.now();
  if (now - openFreeMapTileTemplate.ts < 1_800_000) {
    return openFreeMapTileTemplate.tmpl;
  }
  try {
    const res = await fetch('https://tiles.openfreemap.org/planet');
    if (res.ok) {
      const json = (await res.json()) as { tiles?: string[] };
      if (json.tiles?.[0]) {
        openFreeMapTileTemplate = { ts: now, tmpl: json.tiles[0] };
      }
    }
  } catch {
    // Keep cached fallback template
  }
  return openFreeMapTileTemplate.tmpl;
}

function cacheSet(key: string, val: { contentType: string; buf: Buffer }) {
  if (tileCache.size >= TILE_CACHE_MAX) {
    const oldest = tileCache.keys().next().value;
    if (oldest) tileCache.delete(oldest);
  }
  tileCache.set(key, val);
}

async function startServer() {
  const app = express();

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true, service: 'aetherwing', mode: 'open-source-satellite' });
  });

  // Zero-API-key CORS-clean proxy for AWS/Mapzen Terrarium DEM elevation PNGs
  app.get('/api/tiles/elevation/:z/:x/:y', async (req, res) => {
    const z = Number(req.params.z);
    const x = Number(req.params.x);
    const y = Number(req.params.y);
    if (!Number.isInteger(z) || !Number.isInteger(x) || !Number.isInteger(y) || z < 0 || z > 15) {
      res.status(400).json({ error: 'Invalid tile coordinates' });
      return;
    }

    const cacheKey = `dem:${z}:${x}:${y}`;
    const cached = tileCache.get(cacheKey);
    if (cached) {
      res.setHeader('Content-Type', cached.contentType);
      res.setHeader('Cache-Control', 'public, max-age=86400');
      res.send(cached.buf);
      return;
    }

    try {
      const upstream = await fetch(
        `https://s3.amazonaws.com/elevation-tiles-prod/terrarium/${z}/${x}/${y}.png`,
      );
      if (!upstream.ok) {
        res.status(upstream.status).end();
        return;
      }
      const arr = await upstream.arrayBuffer();
      const buf = Buffer.from(arr);
      cacheSet(cacheKey, { contentType: 'image/png', buf });
      res.setHeader('Content-Type', 'image/png');
      res.setHeader('Cache-Control', 'public, max-age=86400');
      res.send(buf);
    } catch {
      res.status(502).end();
    }
  });

  // Zero-API-key proxy & cache for ESRI World Imagery satellite tiles
  app.get('/api/tiles/satellite/:z/:y/:x', async (req, res) => {
    const z = Number(req.params.z);
    const y = Number(req.params.y);
    const x = Number(req.params.x);
    if (!Number.isInteger(z) || !Number.isInteger(x) || !Number.isInteger(y) || z < 0 || z > 18) {
      res.status(400).json({ error: 'Invalid tile coordinates' });
      return;
    }

    const cacheKey = `sat:${z}:${y}:${x}`;
    const cached = tileCache.get(cacheKey);
    if (cached) {
      res.setHeader('Content-Type', cached.contentType);
      res.setHeader('Cache-Control', 'public, max-age=86400');
      res.send(cached.buf);
      return;
    }

    try {
      const upstream = await fetch(
        `https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/${z}/${y}/${x}`,
      );
      if (!upstream.ok) {
        res.status(upstream.status).end();
        return;
      }
      const arr = await upstream.arrayBuffer();
      const buf = Buffer.from(arr);
      cacheSet(cacheKey, { contentType: 'image/jpeg', buf });
      res.setHeader('Content-Type', 'image/jpeg');
      res.setHeader('Cache-Control', 'public, max-age=86400');
      res.send(buf);
    } catch {
      res.status(502).end();
    }
  });

  // Global OpenStreetMap 3D Building Heights, Runways & Airports via OpenFreeMap Planet Vector Tiles
  app.get('/api/world/features/:z/:x/:y', async (req, res) => {
    const z = Number(req.params.z);
    const x = Number(req.params.x);
    const y = Number(req.params.y);
    if (!Number.isInteger(z) || !Number.isInteger(x) || !Number.isInteger(y) || z < 11 || z > 14) {
      res.status(400).json({ error: 'Invalid feature tile coordinates (z 11-14 supported)' });
      return;
    }

    const key = `feat:${z}:${x}:${y}`;
    const now = Date.now();
    const cached = featureCache.get(key);
    if (cached && now - cached.ts < 3_600_000) {
      res.setHeader('Cache-Control', 'public, max-age=3600');
      res.json(cached.data);
      return;
    }

    try {
      const tmpl = await getOpenFreeMapTemplate();
      const tileUrl = tmpl
        .replace('{z}', String(z))
        .replace('{x}', String(x))
        .replace('{y}', String(y));
      const upstream = await fetch(tileUrl);
      if (!upstream.ok) {
        res.json({
          buildings: [],
          runways: [],
          airports: [],
          aprons: [],
          roads: [],
          forests: [],
          urbanZones: [],
        });
        return;
      }

      const buf = new Uint8Array(await upstream.arrayBuffer());
      const vt = new VectorTile(new PbfReader(buf));

      // Extract buildings (mostly populated at z=14)
      interface ParsedBuilding {
        cx: number;
        cz: number;
        halfW: number;
        halfD: number;
        angleRad: number;
        heightM: number;
        minHeightM: number;
        color: string;
        poly?: Array<[number, number]>;
      }
      let buildings: ParsedBuilding[] = [];
      const bLayer = vt.layers.building;
      if (bLayer && bLayer.length > 0) {
        const ext = bLayer.extent || 4096;
        for (let i = 0; i < bLayer.length; i++) {
          const feat = bLayer.feature(i);
          const props = feat.properties as {
            hide_3d?: boolean;
            render_height?: number;
            render_min_height?: number;
            colour?: string;
          };
          if (props.hide_3d) continue;
          const rings = feat.loadGeometry();
          const outer = rings[0];
          if (!outer || outer.length < 3) continue;

          let minX = Infinity;
          let maxX = -Infinity;
          let minY = Infinity;
          let maxY = -Infinity;
          for (const pt of outer) {
            if (pt.x < minX) minX = pt.x;
            if (pt.x > maxX) maxX = pt.x;
            if (pt.y < minY) minY = pt.y;
            if (pt.y > maxY) maxY = pt.y;
          }
          // Skip clipped tiny edge slivers outside [0, ext]
          if (maxX < 0 || minX > ext || maxY < 0 || minY > ext) continue;

          const heightM = Math.max(3.4, Number(props.render_height ?? 5.0));
          const minHeightM = Math.max(0, Number(props.render_min_height ?? 0));

          // Dominant orientation from longest outer edge
          let angleRad = 0;
          let bestLenSq = 0;
          for (let p = 0; p < outer.length - 1; p++) {
            const dx = outer[p + 1].x - outer[p].x;
            const dy = outer[p + 1].y - outer[p].y;
            const lSq = dx * dx + dy * dy;
            if (lSq > bestLenSq) {
              bestLenSq = lSq;
              angleRad = Math.atan2(dy, dx);
            }
          }

          // Oriented bounding box: measure the footprint in the rotated frame so the box
          // matches the real building instead of the (larger) axis-aligned bounding box.
          const cosA = Math.cos(angleRad);
          const sinA = Math.sin(angleRad);
          let minU = Infinity;
          let maxU = -Infinity;
          let minV = Infinity;
          let maxV = -Infinity;
          for (const pt of outer) {
            const u = pt.x * cosA + pt.y * sinA;
            const v = -pt.x * sinA + pt.y * cosA;
            if (u < minU) minU = u;
            if (u > maxU) maxU = u;
            if (v < minV) minV = v;
            if (v > maxV) maxV = v;
          }
          const midU = (minU + maxU) * 0.5;
          const midV = (minV + maxV) * 0.5;
          const cx = (midU * cosA - midV * sinA) / ext;
          const cz = (midU * sinA + midV * cosA) / ext;
          const halfW = Math.max(0.0005, (maxU - minU) * 0.5 / ext);
          const halfD = Math.max(0.0005, (maxV - minV) * 0.5 / ext);

          // Keep the true footprint polygon for every building with a reasonable vertex count
          let poly: Array<[number, number]> | undefined;
          if (outer.length >= 4 && outer.length <= 29) {
            poly = outer.slice(0, -1).map((pt) => [
              Number((pt.x / ext).toFixed(4)),
              Number((pt.y / ext).toFixed(4)),
            ]);
          }

          buildings.push({
            cx: Number(cx.toFixed(4)),
            cz: Number(cz.toFixed(4)),
            halfW: Number(halfW.toFixed(4)),
            halfD: Number(halfD.toFixed(4)),
            angleRad: Number(angleRad.toFixed(3)),
            heightM: Math.round(heightM),
            minHeightM: Math.round(minHeightM),
            color: typeof props.colour === 'string' && props.colour.startsWith('#') ? props.colour : '',
            poly,
          });
        }
        // Preserve tallest landmarks AND uniformly sample low-rise neighborhoods across the entire tile (cap 1600)
        if (buildings.length > 1600) {
          const tall = buildings.filter((b) => b.heightM >= 18).sort((a, b) => b.heightM - a.heightM);
          const low = buildings.filter((b) => b.heightM < 18);
          const keptTall = tall.slice(0, 500);
          const lowBudget = 1600 - keptTall.length;
          const keptLow: ParsedBuilding[] = [];
          if (low.length <= lowBudget) {
            keptLow.push(...low);
          } else {
            const stride = low.length / lowBudget;
            for (let k = 0; k < lowBudget; k++) {
              keptLow.push(low[Math.floor(k * stride)]);
            }
          }
          buildings = [...keptTall, ...keptLow];
        } else {
          buildings.sort((a, b) => b.heightM - a.heightM);
        }
      }

      // Extract runways, taxiways & aprons
      const runways: Array<{ ref: string; pts: Array<[number, number]> }> = [];
      const aprons: Array<{ kind: 'taxiway' | 'apron'; pts: Array<[number, number]> }> = [];
      const aeroLayer = vt.layers.aeroway;
      if (aeroLayer && aeroLayer.length > 0) {
        const ext = aeroLayer.extent || 4096;
        for (let i = 0; i < aeroLayer.length; i++) {
          const feat = aeroLayer.feature(i);
          const props = feat.properties as { class?: string; ref?: string };
          const geom = feat.loadGeometry();
          if (props.class === 'runway') {
            for (const line of geom) {
              if (line.length < 2) continue;
              runways.push({
                ref: String(props.ref || ''),
                pts: line.slice(0, 8).map((pt) => [
                  Number((pt.x / ext).toFixed(4)),
                  Number((pt.y / ext).toFixed(4)),
                ]),
              });
            }
          } else if ((props.class === 'taxiway' || props.class === 'apron') && aprons.length < 60) {
            for (const ring of geom) {
              if (ring.length < 2) continue;
              aprons.push({
                kind: props.class === 'apron' ? 'apron' : 'taxiway',
                pts: ring.slice(0, 10).map((pt) => [
                  Number((pt.x / ext).toFixed(4)),
                  Number((pt.y / ext).toFixed(4)),
                ]),
              });
              if (aprons.length >= 60) break;
            }
          }
        }
      }

      // Extract airport labels
      const airports: Array<{
        name: string;
        icao: string;
        iata: string;
        eleM: number;
        nx: number;
        nz: number;
      }> = [];
      const labelLayer = vt.layers.aerodrome_label;
      if (labelLayer && labelLayer.length > 0) {
        const ext = labelLayer.extent || 4096;
        for (let i = 0; i < labelLayer.length; i++) {
          const feat = labelLayer.feature(i);
          const props = feat.properties as {
            name?: string;
            name_en?: string;
            icao?: string;
            iata?: string;
            ele?: number;
          };
          const geom = feat.loadGeometry();
          const pt = geom[0]?.[0];
          if (!pt) continue;
          airports.push({
            name: String(props.name_en || props.name || 'Airport'),
            icao: String(props.icao || ''),
            iata: String(props.iata || ''),
            eleM: Number(props.ele ?? 0),
            nx: Number((pt.x / ext).toFixed(4)),
            nz: Number((pt.y / ext).toFixed(4)),
          });
        }
      }

      // Extract major & arterial roads + bridges from transportation layer (z14)
      const roads: Array<{ cls: string; bridge: boolean; pts: Array<[number, number]> }> = [];
      const transLayer = vt.layers.transportation;
      if (z === 14 && transLayer && transLayer.length > 0) {
        const ext = transLayer.extent || 4096;
        for (let i = 0; i < transLayer.length && roads.length < 140; i++) {
          const feat = transLayer.feature(i);
          const props = feat.properties as { class?: string; brunnel?: string };
          const cls = props.class || '';
          if (
            cls !== 'motorway' &&
            cls !== 'trunk' &&
            cls !== 'primary' &&
            cls !== 'secondary' &&
            cls !== 'tertiary' &&
            props.brunnel !== 'bridge'
          ) {
            continue;
          }
          const geom = feat.loadGeometry();
          for (const line of geom) {
            if (line.length < 2) continue;
            const step = Math.max(1, Math.floor(line.length / 8));
            const sampled: Array<[number, number]> = [];
            for (let k = 0; k < line.length; k += step) {
              sampled.push([
                Number((line[k].x / ext).toFixed(4)),
                Number((line[k].y / ext).toFixed(4)),
              ]);
            }
            const last = line[line.length - 1];
            const lastPt: [number, number] = [
              Number((last.x / ext).toFixed(4)),
              Number((last.y / ext).toFixed(4)),
            ];
            if (
              sampled.length === 0 ||
              sampled[sampled.length - 1][0] !== lastPt[0] ||
              sampled[sampled.length - 1][1] !== lastPt[1]
            ) {
              sampled.push(lastPt);
            }
            roads.push({
              cls,
              bridge: props.brunnel === 'bridge',
              pts: sampled.slice(0, 10),
            });
            if (roads.length >= 140) break;
          }
        }
      }

      // Extract forest / woodland / park anchors & urban landuse zones (z14)
      const forests: Array<[number, number, number]> = [];
      const urbanZones: Array<[number, number, number, number, number]> = [];
      if (z === 14) {
        const extractVegetation = (layerName: 'landcover' | 'park') => {
          const lyr = vt.layers[layerName];
          if (!lyr || lyr.length === 0) return;
          const ext = lyr.extent || 4096;
          for (let i = 0; i < lyr.length && forests.length < 120; i++) {
            const feat = lyr.feature(i);
            const props = feat.properties as { class?: string };
            const cls = props.class || '';
            if (layerName === 'landcover' && cls !== 'wood' && cls !== 'forest') {
              continue;
            }
            const rings = feat.loadGeometry();
            const outer = rings[0];
            if (!outer || outer.length < 3) continue;
            let minX = Infinity;
            let maxX = -Infinity;
            let minY = Infinity;
            let maxY = -Infinity;
            for (const pt of outer) {
              if (pt.x < minX) minX = pt.x;
              if (pt.x > maxX) maxX = pt.x;
              if (pt.y < minY) minY = pt.y;
              if (pt.y > maxY) maxY = pt.y;
            }
            if (maxX < 0 || minX > ext || maxY < 0 || minY > ext) continue;
            const wNorm = (maxX - minX) / ext;
            const hNorm = (maxY - minY) / ext;
            const rad = Math.min(0.28, Math.max(0.018, Math.hypot(wNorm, hNorm) * 0.35));
            if (rad < 0.018) continue;
            const cx = Math.max(0.02, Math.min(0.98, (minX + maxX) * 0.5 / ext));
            const cz = Math.max(0.02, Math.min(0.98, (minY + maxY) * 0.5 / ext));
            forests.push([Number(cx.toFixed(4)), Number(cz.toFixed(4)), Number(rad.toFixed(4))]);
          }
        };
        extractVegetation('landcover');
        extractVegetation('park');

        const landuseLyr = vt.layers.landuse;
        if (landuseLyr && landuseLyr.length > 0) {
          const ext = landuseLyr.extent || 4096;
          for (let i = 0; i < landuseLyr.length && urbanZones.length < 48; i++) {
            const feat = landuseLyr.feature(i);
            const props = feat.properties as { class?: string };
            const cls = props.class || '';
            const kindIdx =
              cls === 'residential'
                ? 0
                : cls === 'commercial' || cls === 'retail'
                  ? 1
                  : cls === 'industrial'
                    ? 2
                    : -1;
            if (kindIdx < 0) continue;
            const rings = feat.loadGeometry();
            const outer = rings[0];
            if (!outer || outer.length < 3) continue;
            let minX = Infinity;
            let maxX = -Infinity;
            let minY = Infinity;
            let maxY = -Infinity;
            for (const pt of outer) {
              if (pt.x < minX) minX = pt.x;
              if (pt.x > maxX) maxX = pt.x;
              if (pt.y < minY) minY = pt.y;
              if (pt.y > maxY) maxY = pt.y;
            }
            if (maxX < 0 || minX > ext || maxY < 0 || minY > ext) continue;
            const halfW = Math.min(0.45, Math.max(0.018, ((maxX - minX) * 0.5) / ext));
            const halfD = Math.min(0.45, Math.max(0.018, ((maxY - minY) * 0.5) / ext));
            const cx = Math.max(0.02, Math.min(0.98, ((minX + maxX) * 0.5) / ext));
            const cz = Math.max(0.02, Math.min(0.98, ((minY + maxY) * 0.5) / ext));
            urbanZones.push([
              Number(cx.toFixed(4)),
              Number(cz.toFixed(4)),
              Number(halfW.toFixed(4)),
              Number(halfD.toFixed(4)),
              kindIdx,
            ]);
          }
        }
      }

      const payload = { buildings, runways, airports, aprons, roads, forests, urbanZones };
      if (featureCache.size > 320) {
        const oldest = featureCache.keys().next().value;
        if (oldest) featureCache.delete(oldest);
      }
      featureCache.set(key, { ts: now, data: payload });
      res.setHeader('Cache-Control', 'public, max-age=3600');
      res.json(payload);
    } catch {
      res.json({ buildings: [], runways: [], airports: [], aprons: [], roads: [], forests: [] });
    }
  });

  // Live Global ADS-B Real Air Traffic Proxy (api.adsb.lol — zero API key)
  app.get('/api/traffic', async (req, res) => {
    const lat = Number(req.query.lat);
    const lng = Number(req.query.lng);
    const distNm = Math.max(20, Math.min(200, Number(req.query.dist) || 120));
    if (!Number.isFinite(lat) || !Number.isFinite(lng) || lat < -90 || lat > 90 || lng < -180 || lng > 180) {
      res.status(400).json({ error: 'Invalid coordinates' });
      return;
    }

    const cellKey = `${lat.toFixed(2)}:${lng.toFixed(2)}:${Math.round(distNm)}`;
    const now = Date.now();
    const cached = trafficCache.get(cellKey);
    if (cached && now - cached.ts < 6000) {
      res.json(cached.data);
      return;
    }

    try {
      const url = `https://api.adsb.lol/v2/lat/${lat.toFixed(4)}/lon/${lng.toFixed(4)}/dist/${Math.round(distNm)}`;
      const upstream = await fetch(url, {
        headers: { 'User-Agent': 'AetherWingFlightSim/1.0' },
      });
      if (!upstream.ok) {
        res.status(upstream.status).json({ flights: [] });
        return;
      }
      const raw = (await upstream.json()) as {
        ac?: Array<{
          hex?: string;
          flight?: string;
          r?: string;
          t?: string;
          alt_baro?: number | string;
          alt_geom?: number;
          gs?: number;
          track?: number;
          true_heading?: number;
          baro_rate?: number;
          roll?: number;
          squawk?: string;
          category?: string;
          lat?: number;
          lon?: number;
          dst?: number;
          ias?: number;
          tas?: number;
          mach?: number;
          nav_altitude_mcp?: number;
          nav_qnh?: number;
          emergency?: string;
        }>;
      };

      const flights = (raw.ac ?? [])
        .filter(
          (a) =>
            typeof a.lat === 'number' &&
            typeof a.lon === 'number' &&
            a.alt_baro !== 'ground' &&
            Number.isFinite(Number(a.alt_baro ?? a.alt_geom)),
        )
        .map((a) => {
          const altFt = Math.max(250, Number(a.alt_baro ?? a.alt_geom ?? 5000));
          const gsKts = Math.max(40, Number(a.gs ?? 240));
          const vsFpm = Number(a.baro_rate ?? 0);
          const headingDeg = Number(a.true_heading ?? a.track ?? 0);
          const catCode = String(a.category || '');
          const typeCode = String(a.t || 'B738').trim().toUpperCase();
          const callsignClean = String(a.flight || a.r || a.hex || 'TRAFFIC').trim().toUpperCase();
          const airlineMatch = callsignClean.match(/^([A-Z]{3})\d/);
          const airlineCode = airlineMatch ? airlineMatch[1] : undefined;

          const isFighter =
            /^(F14|F15|F16|F18|F22|F35|EUFI|RFAL|T38|T45|HAWK|M346|L39|SU27|SU30|SU35|MIG|JAS3|MIR2|K8|J10|FA50|TEX2)/i.test(
              typeCode,
            );
          const category = isFighter
            ? 'fighter'
            : catCode === 'A7' || /^(H\d|R22|R44|EC35|EC45|S76|S92|AW1|B06|B407|MD50)/i.test(typeCode)
              ? 'heli'
              : catCode === 'A5' || /^(B74|B77|B78|A35|A38|A33|A34|MD11|B76)/i.test(typeCode)
                ? 'heavy'
                : catCode === 'A1' || /^(C1\d|SR2|PA2|DA4|P28|C208|PC12|BE36|M20)/i.test(typeCode)
                  ? 'ga'
                  : catCode === 'A2' || /^(CRJ|E17|E19|C56|GLF|GLEX|CL3|CL6|FA7|LJ|AT7|AT4|DH8)/i.test(typeCode)
                    ? 'regional'
                    : 'narrowbody';

          const phase =
            altFt < 3200 && vsFpm < -250
              ? 'LANDING'
              : altFt < 3200 && vsFpm > 350
                ? 'TAKEOFF'
                : vsFpm > 400
                  ? 'CLIMB'
                  : vsFpm < -400
                    ? 'APPROACH'
                    : 'CRUISE';

          return {
            hex: String(a.hex || ''),
            callsign: callsignClean,
            registration: String(a.r || '').trim().toUpperCase(),
            aircraftType: typeCode || 'JET',
            category,
            lat: a.lat!,
            lng: a.lon!,
            altitudeFt: Math.round(altFt),
            speedKnots: Math.round(gsKts),
            headingDeg: Math.round(((headingDeg % 360) + 360) % 360),
            verticalRateFpm: Math.round(vsFpm),
            rollDeg: Number((a.roll ?? 0).toFixed(1)),
            squawk: String(a.squawk || '1200'),
            phase,
            distNm: Number((a.dst ?? 0).toFixed(1)),
            iasKnots: Number.isFinite(a.ias) ? Math.round(Number(a.ias)) : undefined,
            tasKnots: Number.isFinite(a.tas) ? Math.round(Number(a.tas)) : undefined,
            mach: Number.isFinite(a.mach) ? Number(Number(a.mach).toFixed(2)) : undefined,
            navAltFt: Number.isFinite(a.nav_altitude_mcp) ? Math.round(Number(a.nav_altitude_mcp)) : undefined,
            navQnh: Number.isFinite(a.nav_qnh) ? Number(a.nav_qnh) : undefined,
            emergency: a.emergency && a.emergency !== 'none' ? String(a.emergency) : undefined,
            airlineCode,
          };
        })
        .sort((a, b) => a.distNm - b.distNm)
        .slice(0, 48);

      const payload = { flights, updatedAtMs: now };
      if (trafficCache.size > 80) {
        const oldest = trafficCache.keys().next().value;
        if (oldest) trafficCache.delete(oldest);
      }
      trafficCache.set(cellKey, { ts: now, data: payload });
      res.json(payload);
    } catch {
      res.status(502).json({ flights: [] });
    }
  });

  // Live Global AviationWeather.gov METAR Proxy (zero API key)
  const metarCache = new Map<string, { ts: number; data: unknown }>();
  app.get('/api/aviation/metar', async (req, res) => {
    const idsRaw = String(req.query.ids || '')
      .trim()
      .toUpperCase()
      .replace(/[^A-Z0-9,]/g, '');
    const lat = Number(req.query.lat);
    const lng = Number(req.query.lng);
    const hasCoords =
      Number.isFinite(lat) && Number.isFinite(lng) && lat >= -90 && lat <= 90 && lng >= -180 && lng <= 180;

    if (!idsRaw && !hasCoords) {
      res.status(400).json({ error: 'Provide ids or lat/lng' });
      return;
    }

    const key = idsRaw ? `ids:${idsRaw}` : `geo:${lat.toFixed(1)}:${lng.toFixed(1)}`;
    const now = Date.now();
    const cached = metarCache.get(key);
    if (cached && now - cached.ts < 300_000) {
      res.json(cached.data);
      return;
    }

    const normalizeMetar = (m: Record<string, unknown>) => ({
      icaoId: String(m.icaoId || ''),
      name: String(m.name || ''),
      rawOb: String(m.rawOb || ''),
      fltCat: String(m.fltCat || 'VFR'),
      tempC: typeof m.temp === 'number' ? m.temp : null,
      dewpointC: typeof m.dewp === 'number' ? m.dewp : null,
      windDirDeg: typeof m.wdir === 'number' ? m.wdir : null,
      windSpdKts: typeof m.wspd === 'number' ? m.wspd : null,
      windGustKts: typeof m.wgst === 'number' ? m.wgst : null,
      visibilitySm: (typeof m.visib === 'number' || typeof m.visib === 'string') ? m.visib : null,
      altimHpa: typeof m.altim === 'number' ? m.altim : null,
      clouds: Array.isArray(m.clouds)
        ? m.clouds.map((c: Record<string, unknown>) => ({
            cover: String(c.cover || ''),
            baseFt: typeof c.base === 'number' ? c.base : null,
          }))
        : [],
    });

    try {
      let metar: ReturnType<typeof normalizeMetar> | null = null;
      if (idsRaw) {
        const up = await fetch(
          `https://aviationweather.gov/api/data/metar?ids=${encodeURIComponent(idsRaw)}&format=json`,
          { headers: { 'User-Agent': 'AetherWingFlightSim/1.0' } },
        );
        if (up.ok) {
          const arr = (await up.json()) as Array<Record<string, unknown>>;
          if (Array.isArray(arr) && arr.length > 0 && arr[0].rawOb) {
            metar = normalizeMetar(arr[0]);
          }
        }
      }

      if (!metar && hasCoords) {
        const dLat = 0.75;
        const dLng = 0.85;
        const bbox = `${(lat - dLat).toFixed(3)},${(lng - dLng).toFixed(3)},${(lat + dLat).toFixed(3)},${(lng + dLng).toFixed(3)}`;
        const up = await fetch(
          `https://aviationweather.gov/api/data/metar?bbox=${bbox}&format=json`,
          { headers: { 'User-Agent': 'AetherWingFlightSim/1.0' } },
        );
        if (up.ok) {
          const arr = (await up.json()) as Array<Record<string, unknown>>;
          if (Array.isArray(arr) && arr.length > 0) {
            let best = arr[0];
            let bestDist = Infinity;
            for (const item of arr) {
              const ilat = Number(item.lat);
              const ilng = Number(item.lon);
              if (Number.isFinite(ilat) && Number.isFinite(ilng)) {
                const d = Math.hypot(ilat - lat, ilng - lng);
                if (d < bestDist) {
                  bestDist = d;
                  best = item;
                }
              }
            }
            if (best && best.rawOb) {
              metar = normalizeMetar(best);
            }
          }
        }
      }

      const payload = { metar };
      if (metarCache.size > 120) {
        const oldest = metarCache.keys().next().value;
        if (oldest) metarCache.delete(oldest);
      }
      metarCache.set(key, { ts: now, data: payload });
      res.json(payload);
    } catch {
      res.json({ metar: null });
    }
  });

  // Real Aircraft Photo Lookup via Planespotters.net public API (zero API key)
  const photoCache = new Map<string, { ts: number; data: unknown }>();
  app.get('/api/aircraft/photo', async (req, res) => {
    const hex = String(req.query.hex || '')
      .trim()
      .toLowerCase()
      .replace(/[^a-f0-9]/g, '');
    const reg = String(req.query.reg || '')
      .trim()
      .toUpperCase()
      .replace(/[^A-Z0-9-]/g, '');

    if (!hex && !reg) {
      res.status(400).json({ error: 'Provide hex or reg' });
      return;
    }

    const key = `photo:${hex}:${reg}`;
    const now = Date.now();
    const cached = photoCache.get(key);
    if (cached && now - cached.ts < 3_600_000) {
      res.json(cached.data);
      return;
    }

    const fetchPs = async (endpoint: string) => {
      const up = await fetch(endpoint, {
        headers: { 'User-Agent': 'AetherWingFlightSim/1.0' },
      });
      if (!up.ok) return null;
      const json = (await up.json()) as {
        photos?: Array<{
          thumbnail_large?: { src?: string };
          thumbnail?: { src?: string };
          photographer?: string;
          link?: string;
        }>;
      };
      const first = json.photos?.[0];
      if (!first) return null;
      const photoUrl = first.thumbnail_large?.src || first.thumbnail?.src || null;
      if (!photoUrl) return null;
      return {
        photoUrl,
        photographer: first.photographer || 'Planespotters.net',
        link: first.link || null,
      };
    };

    try {
      let result = hex ? await fetchPs(`https://api.planespotters.net/pub/photos/hex/${hex}`) : null;
      if (!result && reg) {
        result = await fetchPs(`https://api.planespotters.net/pub/photos/reg/${encodeURIComponent(reg)}`);
      }
      const payload = result ?? { photoUrl: null, photographer: null, link: null };
      if (photoCache.size > 300) {
        const oldest = photoCache.keys().next().value;
        if (oldest) photoCache.delete(oldest);
      }
      photoCache.set(key, { ts: now, data: payload });
      res.json(payload);
    } catch {
      res.json({ photoUrl: null, photographer: null, link: null });
    }
  });

  // Open-source city & landmark geocoding via Komoot Photon (OSM)
  app.get('/api/places', async (req, res) => {
    const q = String(req.query.q || '').trim();
    if (q.length < 2) {
      res.json({ features: [] });
      return;
    }
    try {
      const upstream = await fetch(
        `https://photon.komoot.io/api/?q=${encodeURIComponent(q)}&limit=8&lang=en`,
      );
      if (!upstream.ok) {
        res.status(upstream.status).json({ features: [] });
        return;
      }
      const json = await upstream.json();
      res.json(json);
    } catch {
      res.status(502).json({ features: [] });
    }
  });

  // Open-source live weather & timezone data via Open-Meteo (no API key)
  const weatherCache = new Map<string, { ts: number; data: unknown }>();
  app.get('/api/weather', async (req, res) => {
    const lat = Number(req.query.lat);
    const lng = Number(req.query.lng);
    if (!Number.isFinite(lat) || !Number.isFinite(lng) || lat < -90 || lat > 90 || lng < -180 || lng > 180) {
      res.status(400).json({ error: 'Invalid coordinates' });
      return;
    }

    const cellKey = `${lat.toFixed(1)}:${lng.toFixed(1)}`;
    const now = Date.now();
    const cached = weatherCache.get(cellKey);
    if (cached && now - cached.ts < 300_000) {
      res.json(cached.data);
      return;
    }

    try {
      const url = `https://api.open-meteo.com/v1/forecast?latitude=${lat.toFixed(4)}&longitude=${lng.toFixed(4)}&current=temperature_2m,cloud_cover,precipitation,rain,snowfall,weather_code,wind_speed_10m,wind_direction_10m&timezone=auto`;
      const upstream = await fetch(url);
      if (!upstream.ok) {
        res.status(upstream.status).json({ error: 'Weather service unavailable' });
        return;
      }
      const json = await upstream.json();
      if (weatherCache.size > 200) {
        const oldest = weatherCache.keys().next().value;
        if (oldest) weatherCache.delete(oldest);
      }
      weatherCache.set(cellKey, { ts: now, data: json });
      res.json(json);
    } catch {
      res.status(502).json({ error: 'Weather fetch failed' });
    }
  });

  const httpServer = http.createServer(app);

  if (isProduction) {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  } else {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: process.env.DISABLE_HMR === 'true' ? false : { server: httpServer },
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  }

  httpServer.listen(PORT, '0.0.0.0', () => {
    console.log(`AetherWing open-source server listening on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
