import type { AirportFeature, AtcRadioMessage, LiveTrafficFlight } from '../flight/types';
import { latLngToLocalMeters } from '../flight/geoTiles';
import { flightAudio } from './audioSynth';

export interface RelativeTargetVector {
  bearingDeg: number;
  clockOClock: number;
  distanceNm: number;
}

export function computeClockBearingAndDistance(
  fromLat: number,
  fromLng: number,
  ownHeadingDeg: number,
  toLat: number,
  toLng: number,
): RelativeTargetVector {
  const { x, z } = latLngToLocalMeters(toLat, toLng, fromLat, fromLng);
  const distM = Math.hypot(x, z);
  const distanceNm = Number((distM / 1852).toFixed(1));
  // North is -z, East is +x
  let bearingDeg = (Math.atan2(x, -z) * 180) / Math.PI;
  if (bearingDeg < 0) bearingDeg += 360;

  let rel = (bearingDeg - ownHeadingDeg) % 360;
  if (rel < 0) rel += 360;
  let clockOClock = Math.round(rel / 30);
  if (clockOClock === 0 || clockOClock > 12) clockOClock = 12;

  return {
    bearingDeg: Math.round(bearingDeg),
    clockOClock,
    distanceNm,
  };
}

export function formatZuluTimestamp(date: Date = new Date()): string {
  const h = date.getUTCHours().toString().padStart(2, '0');
  const m = date.getUTCMinutes().toString().padStart(2, '0');
  const s = date.getUTCSeconds().toString().padStart(2, '0');
  return `${h}:${m}:${s}Z`;
}

export function createAtcLogEntry(
  station: string,
  text: string,
  urgent = false,
  date: Date = new Date(),
): AtcRadioMessage {
  return {
    id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    station,
    text,
    timeStr: formatZuluTimestamp(date),
    urgent,
  };
}

export function resolveTowerStationName(airports: AirportFeature[], fallbackRegion: string): string {
  if (airports.length > 0) {
    const ap = airports[0];
    const code = ap.icao || ap.iata || ap.name;
    if (code) return `${code.toUpperCase()} TWR`;
  }
  const token = fallbackRegion.split(/[·,(]/)[0]?.trim() || 'SECTOR';
  return `${token.slice(0, 12).toUpperCase()} APP`;
}

export function formatTrafficTowerChatter(
  flight: LiveTrafficFlight,
  station: string,
): string {
  const altRounded = Math.max(500, Math.round(flight.altitudeFt / 100) * 100).toLocaleString();
  const hdg = Math.round(flight.headingDeg).toString().padStart(3, '0');

  if (flight.phase === 'LANDING' || flight.phase === 'APPROACH') {
    return `${flight.callsign}, ${flight.aircraftType}, descending through ${altRounded} feet heading ${hdg}, cleared final approach.`;
  }
  if (flight.phase === 'TAKEOFF' || flight.phase === 'CLIMB') {
    return `${flight.callsign}, radar contact passing ${altRounded} feet, climb and maintain flight level one-niner-zero.`;
  }
  return `${flight.callsign}, ${station} radar contact at ${altRounded} feet, ${Math.round(flight.speedKnots)} knots, squawk ${flight.squawk}.`;
}

export function formatInterceptVectorCall(
  playerHeadingDeg: number,
  playerLat: number,
  playerLng: number,
  target: LiveTrafficFlight,
  station: string,
): string {
  const vec = computeClockBearingAndDistance(
    playerLat,
    playerLng,
    playerHeadingDeg,
    target.lat,
    target.lng,
  );
  const alt = Math.round(target.altitudeFt / 100) * 100;
  return `Aether One, ${station}: traffic ${vec.clockOClock} o'clock, ${vec.distanceNm} miles, ${target.callsign} (${target.aircraftType}) at ${alt.toLocaleString()} feet. Turn heading ${vec.bearingDeg.toString().padStart(3, '0')} to intercept.`;
}

class AtcRadioController {
  private lastSpokenMs = 0;

  public speakTransmission(
    station: string,
    text: string,
    options?: { urgent?: boolean; muted?: boolean; forceSpeech?: boolean },
  ): AtcRadioMessage {
    const entry = createAtcLogEntry(station, text, options?.urgent ?? false);
    if (options?.muted) return entry;

    flightAudio.playRadioSquelch();

    const nowMs = Date.now();
    const minIntervalMs = options?.forceSpeech ? 1800 : 8500;
    if (
      typeof window !== 'undefined' &&
      'speechSynthesis' in window &&
      typeof SpeechSynthesisUtterance !== 'undefined' &&
      nowMs - this.lastSpokenMs >= minIntervalMs
    ) {
      this.lastSpokenMs = nowMs;
      try {
        if (options?.forceSpeech) {
          window.speechSynthesis.cancel();
        }
        const utt = new SpeechSynthesisUtterance(`${station}. ${text}`);
        utt.rate = 1.08;
        utt.pitch = 0.92;
        utt.volume = 0.65;
        window.speechSynthesis.speak(utt);
      } catch {
        // Ignore headless or blocked synthesis
      }
    }

    return entry;
  }

  public stop(): void {
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      try {
        window.speechSynthesis.cancel();
      } catch {
        // Ignore
      }
    }
  }
}

export const atcRadio = new AtcRadioController();
