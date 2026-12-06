import type { BiomeKind } from './types';

export interface TileCoord {
  z: number;
  x: number;
  y: number;
}

const EARTH_CIRCUMFERENCE_M = 40075016.686;

export function latLngToTileFloat(
  lat: number,
  lng: number,
  zoom: number,
): { fx: number; fy: number; tx: number; ty: number } {
  const n = Math.pow(2, zoom);
  const clampedLat = Math.max(-85.0511, Math.min(85.0511, lat));
  const latRad = (clampedLat * Math.PI) / 180;
  const normalizedLng = ((((lng + 180) % 360) + 360) % 360);
  const fx = (normalizedLng / 360) * n;
  const fy =
    ((1 - Math.log(Math.tan(latRad) + 1 / Math.cos(latRad)) / Math.PI) / 2) * n;
  const tx = Math.floor(fx);
  const ty = Math.floor(fy);
  return { fx, fy, tx, ty };
}

export function tileTopLeftLatLng(tx: number, ty: number, zoom: number): { lat: number; lng: number } {
  const n = Math.pow(2, zoom);
  const lng = (tx / n) * 360 - 180;
  const latRad = Math.atan(Math.sinh(Math.PI * (1 - (2 * ty) / n)));
  const lat = (latRad * 180) / Math.PI;
  return { lat, lng };
}

/**
 * Computes physical tile width/height in meters and center offset in local 3D world space
 * relative to originLat/originLng, handling anti-meridian (+/-180 deg) wrapping seamlessly.
 */
export function tileMetricsMeters(
  tx: number,
  ty: number,
  zoom: number,
  originLat: number,
  originLng: number,
): {
  tileSizeM: number;
  centerX: number;
  centerZ: number;
} {
  const n = Math.pow(2, zoom);
  const originLatRad = (originLat * Math.PI) / 180;
  const tileSizeM = (EARTH_CIRCUMFERENCE_M * Math.cos(originLatRad)) / n;

  const { fx: originFx, fy: originFy } = latLngToTileFloat(originLat, originLng, zoom);
  const tileCenterFx = tx + 0.5;
  const tileCenterFy = ty + 0.5;

  // Shortest wrapped horizontal tile delta across 180/-180 dateline
  let deltaTx = tileCenterFx - originFx;
  if (deltaTx > n / 2) deltaTx -= n;
  if (deltaTx < -n / 2) deltaTx += n;

  const centerX = deltaTx * tileSizeM;
  const centerZ = (tileCenterFy - originFy) * tileSizeM;

  return { tileSizeM, centerX, centerZ };
}

/**
 * Decodes Mapzen/AWS Terrarium PNG RGB pixel into elevation in meters.
 * Formula: (R * 256 + G + B / 256) - 32768
 */
export function decodeTerrariumElevationMeters(r: number, g: number, b: number): number {
  const elev = r * 256 + g + b / 256 - 32768;
  return Math.max(0, elev);
}

/**
 * Interprets a free-text place/terrain description into a biome hint.
 */
export function inferBiomeFromText(
  prompt: string,
  fallbackBiome: BiomeKind = 'alpine',
): BiomeKind {
  const lower = prompt.toLowerCase();
  if (/\b(mountain|alps|peak|glacier|snow|ridge|everest|fuji)\b/.test(lower)) {
    return 'alpine';
  }
  if (/\b(canyon|desert|mesa|gorge|red rock|valley)\b/.test(lower)) {
    return 'canyon';
  }
  if (/\b(city|skyline|tower|towers|skyscraper|downtown|urban|tokyo|manhattan|paris|london)\b/.test(lower)) {
    return 'metropolis';
  }
  if (/\b(ocean|bay|island|coast|harbor|bridge|river|beach)\b/.test(lower)) {
    return 'coastal';
  }
  return fallbackBiome;
}

/**
 * Converts a target (lat, lng) into local 3D world offsets (meters East = +x, meters South = +z)
 * relative to origin (originLat, originLng), wrapping seamlessly across the anti-meridian.
 */
export function latLngToLocalMeters(
  lat: number,
  lng: number,
  originLat: number,
  originLng: number,
): { x: number; z: number } {
  let dLng = lng - originLng;
  if (dLng > 180) dLng -= 360;
  if (dLng < -180) dLng += 360;
  const dLat = lat - originLat;
  const metersPerDegLat = 111320;
  const metersPerDegLng = 111320 * Math.max(0.2, Math.cos((originLat * Math.PI) / 180));
  return {
    x: dLng * metersPerDegLng,
    z: -dLat * metersPerDegLat,
  };
}

