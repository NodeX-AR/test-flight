import 'dotenv/config';
import express from 'express';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { VectorTile } from '@mapbox/vector-tile';
import { PbfReader } from 'pbf';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT || 3000);
const isProduction = process.env.NODE_ENV === 'production';

// Lightweight in-memory tile LRU cache so repeated flyovers feel instant
const TILE_CACHE_MAX = 320;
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
        res.json({ buildings: [], runways: [], airports: [] });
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
      const buildings: ParsedBuilding[] = [];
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

          const cx = (minX + maxX) * 0.5 / ext;
          const cz = (minY + maxY) * 0.5 / ext;
          const halfW = Math.max(0.002, (maxX - minX) * 0.5 / ext);
          const halfD = Math.max(0.002, (maxY - minY) * 0.5 / ext);
          const heightM = Math.max(4, Number(props.render_height ?? 8));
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

          let poly: Array<[number, number]> | undefined;
          if (heightM >= 28 && outer.length <= 18) {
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
        // Keep tallest landmarks + representative neighborhood buildings (cap 340 per z14 tile)
        buildings.sort((a, b) => b.heightM - a.heightM);
        if (buildings.length > 340) {
          buildings.length = 340;
        }
      }

      // Extract runways
      const runways: Array<{ ref: string; pts: Array<[number, number]> }> = [];
      const aeroLayer = vt.layers.aeroway;
      if (aeroLayer && aeroLayer.length > 0) {
        const ext = aeroLayer.extent || 4096;
        for (let i = 0; i < aeroLayer.length; i++) {
          const feat = aeroLayer.feature(i);
          const props = feat.properties as { class?: string; ref?: string };
          if (props.class !== 'runway') continue;
          const geom = feat.loadGeometry();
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

      const payload = { buildings, runways, airports };
      if (featureCache.size > 320) {
        const oldest = featureCache.keys().next().value;
        if (oldest) featureCache.delete(oldest);
      }
      featureCache.set(key, { ts: now, data: payload });
      res.setHeader('Cache-Control', 'public, max-age=3600');
      res.json(payload);
    } catch {
      res.json({ buildings: [], runways: [], airports: [] });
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
          const typeCode = String(a.t || 'B738').trim();
          const category =
            catCode === 'A7' || /^H\d/i.test(typeCode)
              ? 'heli'
              : catCode === 'A5' || /^(B74|B77|B78|A35|A38|A33|MD11)/i.test(typeCode)
                ? 'heavy'
                : catCode === 'A1' || /^(C1|SR2|PA2|DA4|P28)/i.test(typeCode)
                  ? 'ga'
                  : catCode === 'A2' || /^(CRJ|E17|E19|C56|GLF|PC12)/i.test(typeCode)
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
            callsign: String(a.flight || a.r || a.hex || 'TRAFFIC').trim(),
            registration: String(a.r || '').trim(),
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

  if (isProduction) {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  } else {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`AetherWing open-source server listening on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
