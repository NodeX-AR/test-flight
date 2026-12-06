import type {
  LiveAtmosphereState,
  LiveWeatherTelemetry,
  WeatherKind,
} from './types';

const DEG2RAD = Math.PI / 180;
const RAD2DEG = 180 / Math.PI;

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * clamp(t, 0, 1);
}

function lerpHex(hexA: string, hexB: string, t: number): string {
  const c = clamp(t, 0, 1);
  const pa = parseInt(hexA.slice(1), 16);
  const pb = parseInt(hexB.slice(1), 16);
  const ar = (pa >> 16) & 255;
  const ag = (pa >> 8) & 255;
  const ab = pa & 255;
  const br = (pb >> 16) & 255;
  const bg = (pb >> 8) & 255;
  const bb = pb & 255;
  const r = Math.round(lerp(ar, br, c));
  const g = Math.round(lerp(ag, bg, c));
  const b = Math.round(lerp(ab, bb, c));
  return '#' + [r, g, b].map((x) => x.toString(16).padStart(2, '0')).join('');
}

/**
 * Pure astronomical NOAA solar position calculator for any Earth (lat, lng) and UTC Date.
 * Zero API keys required; returns true solar elevation (-90..+90 deg) and compass azimuth (0..360 deg).
 */
export function computeSolarPosition(
  lat: number,
  lng: number,
  utcDate: Date = new Date(),
): { elevationDeg: number; azimuthDeg: number } {
  const startOfYear = Date.UTC(utcDate.getUTCFullYear(), 0, 1, 0, 0, 0);
  const dayOfYear = Math.floor((utcDate.getTime() - startOfYear) / 86_400_000) + 1;
  const utcHours =
    utcDate.getUTCHours() +
    utcDate.getUTCMinutes() / 60 +
    utcDate.getUTCSeconds() / 3600;

  // Fractional year in radians
  const gamma = ((2 * Math.PI) / 365) * (dayOfYear - 1 + (utcHours - 12) / 24);

  // Equation of time (minutes) and solar declination (radians)
  const eqTime =
    229.18 *
    (0.000075 +
      0.001868 * Math.cos(gamma) -
      0.032077 * Math.sin(gamma) -
      0.014615 * Math.cos(2 * gamma) -
      0.040849 * Math.sin(2 * gamma));

  const decl =
    0.006918 -
    0.399912 * Math.cos(gamma) +
    0.070257 * Math.sin(gamma) -
    0.006758 * Math.cos(2 * gamma) +
    0.000907 * Math.sin(2 * gamma) -
    0.002697 * Math.cos(3 * gamma) +
    0.00148 * Math.sin(3 * gamma);

  const trueSolarTimeMin = ((utcHours * 60 + eqTime + 4 * lng) % 1440 + 1440) % 1440;
  const hourAngleDeg = trueSolarTimeMin / 4 - 180;
  const haRad = hourAngleDeg * DEG2RAD;
  const latRad = clamp(lat, -89.9, 89.9) * DEG2RAD;

  const cosZenith = clamp(
    Math.sin(latRad) * Math.sin(decl) + Math.cos(latRad) * Math.cos(decl) * Math.cos(haRad),
    -1,
    1,
  );
  const zenithRad = Math.acos(cosZenith);
  const elevationDeg = 90 - zenithRad * RAD2DEG;

  const sinZenith = Math.sin(zenithRad);
  let azimuthDeg = 180;
  if (sinZenith > 1e-4) {
    const cosAz = clamp(
      (Math.sin(latRad) * cosZenith - Math.sin(decl)) / (Math.cos(latRad) * sinZenith),
      -1,
      1,
    );
    const azBase = Math.acos(cosAz) * RAD2DEG;
    azimuthDeg = hourAngleDeg > 0 ? (azBase + 180) % 360 : (540 - azBase) % 360;
  }

  return { elevationDeg, azimuthDeg };
}

export function decodeWmoWeather(code: number): { kind: WeatherKind; label: string } {
  if (code === 0) return { kind: 'clear', label: 'Clear Sky' };
  if (code === 1) return { kind: 'clear', label: 'Mainly Clear' };
  if (code === 2) return { kind: 'cloudy', label: 'Partly Cloudy' };
  if (code === 3) return { kind: 'cloudy', label: 'Overcast' };
  if (code === 45 || code === 48) return { kind: 'fog', label: 'Fog' };
  if ((code >= 51 && code <= 67) || (code >= 80 && code <= 82)) {
    return { kind: 'rain', label: code >= 63 || code >= 81 ? 'Heavy Rain' : 'Rain' };
  }
  if ((code >= 71 && code <= 77) || (code >= 85 && code <= 86)) {
    return { kind: 'snow', label: 'Snow Showers' };
  }
  if (code >= 95) return { kind: 'storm', label: 'Thunderstorm' };
  return { kind: 'cloudy', label: 'Variable Clouds' };
}

export function formatLocalClock(
  utcDate: Date,
  lng: number,
  liveWeather?: LiveWeatherTelemetry | null,
): { localTimeStr: string; timezoneLabel: string } {
  const offsetSec =
    liveWeather?.utcOffsetSeconds ?? Math.round(lng / 15) * 3600;
  const shifted = new Date(utcDate.getTime() + offsetSec * 1000);
  const hh = shifted.getUTCHours().toString().padStart(2, '0');
  const mm = shifted.getUTCMinutes().toString().padStart(2, '0');

  let tzLabel = liveWeather?.timezoneAbbr;
  if (!tzLabel) {
    const hrs = Math.round(offsetSec / 3600);
    tzLabel = hrs === 0 ? 'UTC' : `UTC${hrs > 0 ? '+' : ''}${hrs}`;
  }
  return { localTimeStr: `${hh}:${mm}`, timezoneLabel: tzLabel };
}

export function parseOpenMeteoResponse(raw: unknown): LiveWeatherTelemetry | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as {
    utc_offset_seconds?: number;
    timezone?: string;
    timezone_abbreviation?: string;
    current?: {
      temperature_2m?: number;
      cloud_cover?: number;
      precipitation?: number;
      weather_code?: number;
      wind_speed_10m?: number;
      wind_direction_10m?: number;
    };
  };
  if (!obj.current) return null;
  const code = Number(obj.current.weather_code ?? 0);
  const decoded = decodeWmoWeather(code);
  const windKmh = Number(obj.current.wind_speed_10m ?? 0);
  return {
    temperatureC: Number(obj.current.temperature_2m ?? 15),
    cloudCoverPct: clamp(Number(obj.current.cloud_cover ?? 15), 0, 100),
    precipitationMm: Number(obj.current.precipitation ?? 0),
    weatherCode: code,
    weatherKind: decoded.kind,
    weatherLabel: decoded.label,
    windSpeedKts: Math.round(windKmh * 0.539957),
    windDirectionDeg: Number(obj.current.wind_direction_10m ?? 0),
    utcOffsetSeconds: Number(obj.utc_offset_seconds ?? 0),
    timezoneAbbr: String(obj.timezone_abbreviation || 'LOC'),
    timezoneName: String(obj.timezone || 'Local'),
    fetchedAtMs: Date.now(),
  };
}

/**
 * Computes full realistic Three.js Sky.js, DirectionalLight, Fog, and Cloud parameters
 * strictly from live astronomical solar elevation + real-time Open-Meteo weather.
 */
export function computeAtmosphereFromLive(
  lat: number,
  lng: number,
  utcDate: Date,
  liveWeather?: LiveWeatherTelemetry | null,
): LiveAtmosphereState {
  const { elevationDeg, azimuthDeg } = computeSolarPosition(lat, lng, utcDate);
  const { localTimeStr, timezoneLabel } = formatLocalClock(utcDate, lng, liveWeather);

  const weatherKind: WeatherKind = liveWeather?.weatherKind ?? 'clear';
  const weatherLabel = liveWeather?.weatherLabel ?? 'Live Solar';
  const cloudCoverPct = liveWeather?.cloudCoverPct ?? 18;
  const overcastFactor =
    weatherKind === 'storm'
      ? 0.92
      : weatherKind === 'fog'
        ? 0.85
        : weatherKind === 'rain' || weatherKind === 'snow'
          ? 0.78
          : clamp(cloudCoverPct / 100, 0, 1);

  // Day/golden/twilight/night continuous blend driven by true solar elevation
  const dayFactor = clamp((elevationDeg + 4) / 22, 0, 1); // 0 below -4 deg, 1 above +18 deg
  const goldenFactor = clamp(1 - Math.abs(elevationDeg - 3) / 11, 0, 1);
  const nightFactor = clamp((-elevationDeg - 2) / 10, 0, 1);

  // Base astronomical Sky.js curves (deep moody atmospheric scatter, restrained glare)
  let turbidity = lerp(2.4, 4.2, dayFactor) + goldenFactor * 5.2 + overcastFactor * 6.8;
  let rayleigh = lerp(0.45, 1.55, dayFactor) + goldenFactor * 1.6 - overcastFactor * 0.55;
  rayleigh = Math.max(0.32, rayleigh);
  const mieCoefficient = 0.0055 + goldenFactor * 0.0085 + overcastFactor * 0.014;
  const mieDirectionalG = lerp(0.76, 0.68, overcastFactor);

  // Sun -> Golden Hour -> Twilight -> Silver Moonlight directional lighting (moody contrast, zero washout)
  let sunColor = lerpHex('#6a91cc', '#eddcc5', dayFactor);
  sunColor = lerpHex(sunColor, '#ff8b38', goldenFactor * 0.9);
  sunColor = lerpHex(sunColor, '#729de0', nightFactor * 0.9);
  sunColor = lerpHex(sunColor, '#a4b2c4', overcastFactor * 0.52);

  const solarDirect = lerp(0.0, 1.04, dayFactor) * (1 - overcastFactor * 0.56);
  const moonFill = lerp(0.0, 0.23, nightFactor) * (1 - overcastFactor * 0.52);
  const sunIntensity = Math.max(0.21, solarDirect + moonFill);

  let hemiSky = lerpHex('#091324', '#5c93ba', dayFactor);
  hemiSky = lerpHex(hemiSky, '#9f5d3e', goldenFactor * 0.34);
  hemiSky = lerpHex(hemiSky, '#3b485c', overcastFactor * 0.7);

  const hemiGround = lerpHex('#03060b', '#121a26', dayFactor);
  const hemiIntensity = lerp(0.18, 0.42, dayFactor) * (1 - overcastFactor * 0.2);

  let fogColor = lerpHex('#060b14', '#82a3c2', dayFactor);
  fogColor = lerpHex(fogColor, '#ad6848', goldenFactor * 0.56);
  fogColor = lerpHex(fogColor, '#46566b', overcastFactor * 0.68);

  const fogDensity =
    weatherKind === 'fog'
      ? 0.00017
      : weatherKind === 'storm' || weatherKind === 'rain'
        ? 0.000118
        : 0.000056 + overcastFactor * 0.000038;

  const exposure = lerp(0.52, 0.64, dayFactor) * (1 - overcastFactor * 0.14);
  const cloudOpacity = clamp(0.18 + (cloudCoverPct / 100) * 0.68, 0.18, 0.86);

  let cloudTint = lerpHex('#1a2433', '#cfd9e6', dayFactor);
  cloudTint = lerpHex(cloudTint, '#e8a876', goldenFactor * 0.72);
  cloudTint = lerpHex(cloudTint, '#758599', overcastFactor * 0.56);

  return {
    elevationDeg,
    azimuthDeg,
    turbidity,
    rayleigh,
    mieCoefficient,
    mieDirectionalG,
    exposure,
    sunColor,
    sunIntensity,
    hemiSky,
    hemiGround,
    hemiIntensity,
    fogColor,
    fogDensity,
    cloudOpacity,
    cloudTint,
    starOpacity: nightFactor * (1 - overcastFactor * 0.8),
    weatherKind,
    weatherLabel,
    localTimeStr,
    timezoneLabel,
    temperatureC: liveWeather ? liveWeather.temperatureC : null,
    windSpeedKts: liveWeather ? liveWeather.windSpeedKts : null,
    windDirectionDeg: liveWeather ? liveWeather.windDirectionDeg : null,
    cloudCoverPct,
  };
}
