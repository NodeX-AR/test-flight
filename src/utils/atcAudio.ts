import type {
  AirportFeature,
  AirportRunwaySpawn,
  AtcRadioMessage,
  LiveMetarTelemetry,
  LiveTrafficFlight,
  LiveWeatherTelemetry,
} from '../flight/types';
import { resolveAircraftSpec, resolveAirlineLivery } from '../flight/aircraftSpecs';
import { latLngToLocalMeters } from '../flight/geoTiles';
import { flightAudio } from './audioSynth';

export interface RelativeTargetVector {
  bearingDeg: number;
  clockOClock: number;
  distanceNm: number;
}

const DIGIT_WORDS: Record<string, string> = {
  '0': 'zero',
  '1': 'one',
  '2': 'two',
  '3': 'three',
  '4': 'four',
  '5': 'five',
  '6': 'six',
  '7': 'seven',
  '8': 'eight',
  '9': 'niner',
  '.': 'decimal',
};

const NATO_LETTERS: Record<string, string> = {
  A: 'Alpha',
  B: 'Bravo',
  C: 'Charlie',
  D: 'Delta',
  E: 'Echo',
  F: 'Foxtrot',
  G: 'Golf',
  H: 'Hotel',
  I: 'India',
  J: 'Juliet',
  K: 'Kilo',
  L: 'Lima',
  M: 'Mike',
  N: 'November',
  O: 'Oscar',
  P: 'Papa',
  Q: 'Quebec',
  R: 'Romeo',
  S: 'Sierra',
  T: 'Tango',
  U: 'Uniform',
  V: 'Victor',
  W: 'Whiskey',
  X: 'X-ray',
  Y: 'Yankee',
  Z: 'Zulu',
};

export function toSpokenDigits(raw: string | number): string {
  return String(raw)
    .toUpperCase()
    .split('')
    .map((ch) => {
      if (DIGIT_WORDS[ch]) return DIGIT_WORDS[ch];
      if (ch === 'L') return 'left';
      if (ch === 'R') return 'right';
      if (ch === 'C') return 'center';
      if (NATO_LETTERS[ch]) return NATO_LETTERS[ch];
      return ch;
    })
    .join(' ');
}

export function formatSpokenRunway(runwayId: string): string {
  const cleaned = runwayId.replace(/^(RWY|RUNWAY)\s*/i, '').trim();
  const match = cleaned.match(/^(\d+)([LRC]?)$/i);
  if (!match) return `runway ${cleaned}`;
  const digits = toSpokenDigits(match[1]);
  const suffix =
    match[2] === 'L' ? ' left' : match[2] === 'R' ? ' right' : match[2] === 'C' ? ' center' : '';
  return `runway ${digits}${suffix}`;
}

export function formatSpokenHeading(deg: number): string {
  const padded = ((Math.round(deg) % 360) + 360) % 360;
  return toSpokenDigits(padded.toString().padStart(3, '0'));
}

export function formatSpokenCallsign(flight: LiveTrafficFlight): string {
  const livery = resolveAirlineLivery(flight.callsign, flight.hex, flight.airlineCode);
  const clean = flight.callsign.trim().toUpperCase();
  const m = clean.match(/^([A-Z]{3})(\d+[A-Z]*)$/);
  if (m && livery.radioName) {
    return `${livery.radioName} ${toSpokenDigits(m[2])}`;
  }
  return clean
    .split('')
    .map((ch) => DIGIT_WORDS[ch] ?? NATO_LETTERS[ch] ?? ch)
    .join(' ');
}

export function hpaToInHgNumber(hpa: number | null | undefined): string {
  const val = hpa && Number.isFinite(hpa) ? hpa : 1013.25;
  return (val * 0.02952998).toFixed(2).replace('.', '');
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
  playerLat?: number,
  playerLng?: number,
  playerHeadingDeg?: number,
): string {
  const altRounded = Math.max(400, Math.round(flight.altitudeFt / 100) * 100).toLocaleString();
  const hdg = Math.round(flight.headingDeg).toString().padStart(3, '0');
  const vecStr =
    playerLat !== undefined && playerLng !== undefined && playerHeadingDeg !== undefined
      ? (() => {
          const vec = computeClockBearingAndDistance(
            playerLat,
            playerLng,
            playerHeadingDeg,
            flight.lat,
            flight.lng,
          );
          return ` at ${vec.clockOClock} o'clock, ${vec.distanceNm} NM`;
        })()
      : '';

  if (flight.phase === 'LANDING' || flight.phase === 'APPROACH') {
    return `Aether One, ${station} traffic advisory: ${flight.callsign} (${flight.aircraftType})${vecStr}, descending through ${altRounded} feet heading ${hdg} on final approach. Report in sight.`;
  }
  if (flight.phase === 'TAKEOFF' || flight.phase === 'CLIMB') {
    return `Aether One, ${station} caution traffic: ${flight.callsign} (${flight.aircraftType})${vecStr}, departing climbing through ${altRounded} feet. Maintain separation.`;
  }
  return `Aether One, ${station} traffic advisory: ${flight.callsign} (${flight.aircraftType})${vecStr}, at ${altRounded} feet, ${Math.round(flight.speedKnots)} knots.`;
}

export function formatTrafficTowerSpeech(
  flight: LiveTrafficFlight,
  station: string,
  playerLat?: number,
  playerLng?: number,
  playerHeadingDeg?: number,
): string {
  const callsign = formatSpokenCallsign(flight);
  const spec = resolveAircraftSpec(flight.aircraftType, flight.category);
  const heavyPrefix = flight.category === 'heavy' ? 'heavy ' : '';
  const altRounded = Math.max(400, Math.round(flight.altitudeFt / 100) * 100);
  const stationSpoken = station.replace('TWR', 'Tower').replace('APP', 'Approach');
  const vecSpoken =
    playerLat !== undefined && playerLng !== undefined && playerHeadingDeg !== undefined
      ? (() => {
          const vec = computeClockBearingAndDistance(
            playerLat,
            playerLng,
            playerHeadingDeg,
            flight.lat,
            flight.lng,
          );
          return ` ${vec.clockOClock} o'clock, ${toSpokenDigits(vec.distanceNm)} miles,`;
        })()
      : '';

  if (flight.phase === 'LANDING' || flight.phase === 'APPROACH') {
    return `Aether One, ${stationSpoken}, caution traffic,${vecSpoken} ${callsign}, ${heavyPrefix}${spec.spokenName}, descending through ${altRounded} feet on final approach.`;
  }
  if (flight.phase === 'TAKEOFF' || flight.phase === 'CLIMB') {
    return `Aether One, ${stationSpoken}, traffic advisory,${vecSpoken} ${callsign}, ${heavyPrefix}${spec.spokenName}, climbing through ${altRounded} feet.`;
  }
  return `Aether One, ${stationSpoken}, traffic advisory,${vecSpoken} ${callsign}, ${heavyPrefix}${spec.spokenName}, at ${altRounded} feet, ${Math.round(flight.speedKnots)} knots.`;
}

export function formatRunwayIncursionWarning(
  station: string,
  runway: AirportRunwaySpawn,
  intruderCallsign: string,
  intruderType: string,
  distNm: number,
  stage: 1 | 2,
): { displayText: string; spokenText: string } {
  const stationSpoken = station.replace('TWR', 'Tower').replace('APP', 'Approach');
  const spokenRwy = formatSpokenRunway(runway.runwayId);
  const clean = intruderCallsign.trim().toUpperCase();
  const fakeFlight: LiveTrafficFlight = {
    hex: 'rwy-inc-01',
    callsign: clean,
    registration: clean,
    aircraftType: intruderType,
    category: 'heavy',
    lat: runway.lat,
    lng: runway.lng,
    altitudeFt: runway.elevationFt,
    speedKnots: 155,
    headingDeg: runway.headingDeg,
    verticalRateFpm: -850,
    rollDeg: 0,
    squawk: '1200',
    phase: 'LANDING',
    distNm,
  };
  const spokenCallsign = formatSpokenCallsign(fakeFlight);

  if (stage === 1) {
    return {
      displayText: `Aether One, ${station}: EXPEDITE TAKEOFF OR VACATE ${runway.runwayId} IMMEDIATELY! Heavy ${clean} (${intruderType}) on ${distNm.toFixed(1)} NM short final behind you!`,
      spokenText: `Aether One, ${stationSpoken}! Expedite takeoff or vacate ${spokenRwy} immediately! ${spokenCallsign} heavy on short final behind you!`,
    };
  }
  return {
    displayText: `AETHER ONE! EXPEDITE! EXPEDITE! ${clean} TOUCHING DOWN ${runway.runwayId} ON YOUR TAIL — FULL AFTERBURNER [E] NOW!`,
    spokenText: `Aether One! Expedite! Expedite! ${spokenCallsign} touching down on ${spokenRwy} right behind you! Full afterburner now!`,
  };
}

export function formatAtisBroadcast(
  runway: AirportRunwaySpawn,
  weather: LiveWeatherTelemetry | null,
  metar: LiveMetarTelemetry | null,
  infoCode = 'Alpha',
): { displayText: string; spokenText: string } {
  const windDir = metar?.windDirDeg ?? weather?.windDirectionDeg ?? runway.headingDeg;
  const windSpd = metar?.windSpdKts ?? weather?.windSpeedKts ?? 7;
  const gust = metar?.windGustKts;
  const windPad = (((Math.round(windDir) % 360) + 360) % 360).toString().padStart(3, '0');
  const qnhHpa = metar?.altimHpa ? Math.round(metar.altimHpa) : 1013;
  const altimInHg = hpaToInHgNumber(metar?.altimHpa);
  const fltCat = metar?.fltCat ?? 'VFR';
  const tempC = metar?.tempC ?? (weather ? Math.round(weather.temperatureC) : 16);
  const ceiling = metar?.clouds?.[0]
    ? `${metar.clouds[0].cover} ${metar.clouds[0].baseFt ?? 3500}ft`
    : weather?.weatherLabel ?? 'SKY CLEAR';

  const gustStr = gust ? `G${gust}` : '';
  const displayText = `${runway.icao} ATIS INFO ${infoCode.toUpperCase()}: ${fltCat}, WIND ${windPad}/${windSpd}${gustStr}KT, ${ceiling.toUpperCase()}, TEMP ${Math.round(tempC)}C, QNH ${qnhHpa} / A${altimInHg}, ACTIVE ${runway.runwayId}.`;

  const spokenWind = windSpd <= 2
    ? 'wind calm'
    : `wind ${formatSpokenHeading(windDir)} at ${toSpokenDigits(windSpd)}${gust ? ` gusting ${toSpokenDigits(gust)}` : ''} knots`;
  const spokenText = `${runway.name} automated weather information ${infoCode}. ${fltCat} conditions, ${spokenWind}, sky ${ceiling}, temperature ${Math.round(tempC)} degrees, altimeter ${toSpokenDigits(altimInHg)}, Q N H ${toSpokenDigits(qnhHpa)}. Departing ${formatSpokenRunway(runway.runwayId)}. Advise controller on initial contact you have information ${infoCode}.`;

  return { displayText, spokenText };
}

export function formatTakeoffClearance(
  station: string,
  runway: AirportRunwaySpawn,
  weather: LiveWeatherTelemetry | null,
  metar: LiveMetarTelemetry | null,
): { displayText: string; spokenText: string } {
  const windDir = metar?.windDirDeg ?? weather?.windDirectionDeg ?? runway.headingDeg;
  const windSpd = metar?.windSpdKts ?? weather?.windSpeedKts ?? 6;
  const windPad = (((Math.round(windDir) % 360) + 360) % 360).toString().padStart(3, '0');
  const qnhHpa = metar?.altimHpa ? Math.round(metar.altimHpa) : 1013;
  const altimInHg = hpaToInHgNumber(metar?.altimHpa);

  const displayText = `Aether One, ${runway.runwayId} wind ${windPad}/${windSpd}KT, QNH ${qnhHpa} (${fltCatLabel(metar)}), cleared for takeoff.`;
  const spokenWind =
    windSpd <= 2 ? 'wind calm' : `wind ${formatSpokenHeading(windDir)} at ${windSpd} knots`;
  const spokenText = `Aether One, ${station.replace('TWR', 'Tower')}, ${spokenWind}, altimeter ${toSpokenDigits(altimInHg)}, ${formatSpokenRunway(runway.runwayId)}, cleared for immediate takeoff.`;

  return { displayText, spokenText };
}

function fltCatLabel(metar: LiveMetarTelemetry | null): string {
  return metar?.fltCat || 'VFR';
}

export function formatDepartureHandover(
  runway: AirportRunwaySpawn,
  speedKts: number,
  altitudeFt: number,
): { displayText: string; spokenText: string } {
  const altRounded = Math.max(400, Math.round(altitudeFt / 100) * 100);
  const displayText = `Aether One, airborne off ${runway.runwayId} passing ${altRounded.toLocaleString()}ft (${Math.round(speedKts)}KT). Contact Departure 124.35, unrestricted climb approved.`;
  const spokenText = `Aether One, radar contact airborne off ${formatSpokenRunway(runway.runwayId)}, passing ${altRounded} feet. Contact Departure on one two four decimal three five, unrestricted military climb approved.`;
  return { displayText, spokenText };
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
  return `Aether One, ${station}: BRA ${vec.bearingDeg.toString().padStart(3, '0')} for ${vec.distanceNm} NM (${vec.clockOClock} o'clock), ${target.callsign} (${target.aircraftType}) at ${alt.toLocaleString()} feet. Turn heading ${vec.bearingDeg.toString().padStart(3, '0')} to intercept.`;
}

interface QueuedRadioItem {
  station: string;
  spokenText: string;
  urgent: boolean;
  isMilitaryUhf: boolean;
}

class AtcRadioController {
  private lastSpokenMs = 0;
  private isSpeaking = false;
  private queue: QueuedRadioItem[] = [];
  private safetyTimer: number | null = null;
  private cachedVoice: SpeechSynthesisVoice | null = null;

  private selectBestVoice(): SpeechSynthesisVoice | null {
    if (typeof window === 'undefined' || !('speechSynthesis' in window)) return null;
    if (this.cachedVoice) return this.cachedVoice;
    const voices = window.speechSynthesis.getVoices();
    if (!voices || voices.length === 0) return null;

    const english = voices.filter((v) => /^en[-_](US|GB|AU|CA)/i.test(v.lang));
    const preferred =
      english.find((v) => /Google US English|Daniel|Samantha|Alex|Natural/i.test(v.name)) ??
      english[0] ??
      voices[0];
    this.cachedVoice = preferred ?? null;
    return this.cachedVoice;
  }

  private pumpQueue(): void {
    if (
      this.isSpeaking ||
      this.queue.length === 0 ||
      typeof window === 'undefined' ||
      !('speechSynthesis' in window) ||
      typeof SpeechSynthesisUtterance === 'undefined'
    ) {
      return;
    }

    const item = this.queue.shift();
    if (!item) return;

    this.isSpeaking = true;
    this.lastSpokenMs = Date.now();

    const finish = () => {
      if (this.safetyTimer !== null) {
        window.clearTimeout(this.safetyTimer);
        this.safetyTimer = null;
      }
      flightAudio.stopRadioCarrier(false);
      this.isSpeaking = false;
      window.setTimeout(() => this.pumpQueue(), 220);
    };

    try {
      const utt = new SpeechSynthesisUtterance(item.spokenText);
      const voice = this.selectBestVoice();
      if (voice) utt.voice = voice;
      utt.rate = item.urgent ? 1.14 : 1.09;
      utt.pitch = item.isMilitaryUhf ? 0.91 : 0.96;
      utt.volume = 0.72;

      flightAudio.startRadioCarrier(item.isMilitaryUhf);

      utt.onend = finish;
      utt.onerror = finish;
      this.safetyTimer = window.setTimeout(finish, 11_000);
      window.speechSynthesis.speak(utt);
    } catch {
      finish();
    }
  }

  public speakTransmission(
    station: string,
    text: string,
    options?: {
      urgent?: boolean;
      muted?: boolean;
      forceSpeech?: boolean;
      spokenText?: string;
      isMilitaryUhf?: boolean;
    },
  ): AtcRadioMessage {
    const entry = createAtcLogEntry(station, text, options?.urgent ?? false);
    if (options?.muted) return entry;

    const nowMs = Date.now();
    const minIntervalMs = options?.forceSpeech ? 1200 : 7500;
    const isMilitary =
      options?.isMilitaryUhf ??
      /AWACS|OVERLORD|AETHER|JET SYS|GAR|AFB|AIR BASE|MAYDAY/i.test(`${station} ${text}`);

    const canSpeak =
      typeof window !== 'undefined' &&
      'speechSynthesis' in window &&
      typeof SpeechSynthesisUtterance !== 'undefined';

    if (!canSpeak || (!options?.forceSpeech && nowMs - this.lastSpokenMs < minIntervalMs)) {
      flightAudio.playRadioSquelch();
      return entry;
    }

    const spokenText = options?.spokenText || `${station.replace('TWR', 'Tower').replace('APP', 'Approach')}, ${text}`;

    if (options?.forceSpeech || options?.urgent) {
      if (this.isSpeaking) {
        try {
          window.speechSynthesis.cancel();
        } catch {
          // Ignore
        }
        flightAudio.stopRadioCarrier(true);
        if (this.safetyTimer !== null) {
          window.clearTimeout(this.safetyTimer);
          this.safetyTimer = null;
        }
        this.isSpeaking = false;
      }
      this.queue.unshift({ station, spokenText, urgent: Boolean(options?.urgent), isMilitaryUhf: isMilitary });
      if (this.queue.length > 3) this.queue.length = 3;
    } else if (this.queue.length < 3) {
      this.queue.push({ station, spokenText, urgent: false, isMilitaryUhf: isMilitary });
    }

    this.pumpQueue();
    return entry;
  }

  public stop(): void {
    this.queue = [];
    this.isSpeaking = false;
    if (this.safetyTimer !== null && typeof window !== 'undefined') {
      window.clearTimeout(this.safetyTimer);
      this.safetyTimer = null;
    }
    flightAudio.stopRadioCarrier(true);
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
