export type GameState = 'ready' | 'playing' | 'paused' | 'crashing' | 'gameover';

export type CameraViewMode = 'cockpit' | 'chase';

export type BiomeKind = 'metropolis' | 'alpine' | 'coastal' | 'canyon';

export type WeatherKind = 'clear' | 'cloudy' | 'fog' | 'rain' | 'snow' | 'storm';

export type AircraftCategory = 'heavy' | 'narrowbody' | 'regional' | 'ga' | 'heli' | 'fighter';

export type FlightPhase = 'CRUISE' | 'CLIMB' | 'APPROACH' | 'LANDING' | 'TAKEOFF';

export type CrashCause =
  | 'terrain'
  | 'building'
  | 'aircraft'
  | 'hard-landing'
  | 'water-impact'
  | 'over-g';

export interface CrashReport {
  cause: CrashCause;
  title: string;
  detail: string;
  rootFactor: string;
  impactSpeedKts: number;
  gLoad: number;
  impactPitchDeg: number;
  impactRollDeg: number;
  aglFt: number;
}

export interface AirportRunwaySpawn {
  icao: string;
  name: string;
  city: string;
  runwayId: string;
  lat: number;
  lng: number;
  headingDeg: number;
  lengthM: number;
  widthM: number;
  elevationFt: number;
  biome: BiomeKind;
}

export interface ScenePalette {
  skyTop: string;
  horizon: string;
  groundTint: string;
  accentLight: string;
}

export interface DestinationScene {
  id: string;
  title: string;
  regionLabel: string;
  prompt: string;
  biome: BiomeKind;
  previewImageUrl: string;
  defaultCenter: { lat: number; lng: number };
  palette: ScenePalette;
}

export interface UploadedPhotoSeed {
  fileName: string;
  base64Jpeg: string;
  dataUrl: string;
  byteLength: number;
  width: number;
  height: number;
  palette: ScenePalette;
}

export interface LiveWeatherTelemetry {
  temperatureC: number;
  cloudCoverPct: number;
  precipitationMm: number;
  weatherCode: number;
  weatherKind: WeatherKind;
  weatherLabel: string;
  windSpeedKts: number;
  windDirectionDeg: number;
  utcOffsetSeconds: number;
  timezoneAbbr: string;
  timezoneName: string;
  fetchedAtMs: number;
}

export interface LiveMetarCloudLayer {
  cover: string;
  baseFt: number | null;
}

export interface LiveMetarTelemetry {
  icaoId: string;
  name: string;
  rawOb: string;
  fltCat: string;
  tempC: number | null;
  dewpointC: number | null;
  windDirDeg: number | null;
  windSpdKts: number | null;
  windGustKts: number | null;
  visibilitySm: number | string | null;
  altimHpa: number | null;
  clouds: LiveMetarCloudLayer[];
}

export interface LiveAtmosphereState {
  elevationDeg: number;
  azimuthDeg: number;
  turbidity: number;
  rayleigh: number;
  mieCoefficient: number;
  mieDirectionalG: number;
  exposure: number;
  sunColor: string;
  sunIntensity: number;
  hemiSky: string;
  hemiGround: string;
  hemiIntensity: number;
  fogColor: string;
  fogDensity: number;
  cloudOpacity: number;
  cloudTint: string;
  starOpacity: number;
  weatherKind: WeatherKind;
  weatherLabel: string;
  localTimeStr: string;
  timezoneLabel: string;
  temperatureC: number | null;
  windSpeedKts: number | null;
  windDirectionDeg: number | null;
  cloudCoverPct: number;
}

export interface FlightInputState {
  pitchUp: boolean;
  pitchDown: boolean;
  bankLeft: boolean;
  bankRight: boolean;
  yawLeft: boolean;
  yawRight: boolean;
  throttleUp: boolean;
  throttleDown: boolean;
  afterburner: boolean;
  wheelBrake: boolean;
}

export type LeftMfdPage = 'radar' | 'traffic' | 'airport';
export type RightMfdPage = 'engines' | 'fcs' | 'atc';

export type AutopilotMode = 'off' | 'takeoff' | 'cruise' | 'land';

export type CockpitControlId =
  | 'gear'
  | 'flaps'
  | 'airbrake'
  | 'canopy'
  | 'masterArm'
  | 'autopilot'
  | 'hudDeclutter'
  | 'leftMfd'
  | 'rightMfd'
  | 'cautionAck'
  | 'atcTalk'
  | 'throttleInc'
  | 'throttleDec';

export interface AircraftSystemsState {
  gearDown: boolean;
  gearDeploy: number; // 0 = retracted, 1 = locked down
  flapsStep: 0 | 1 | 2; // 0 = UP, 1 = 15 deg TO, 2 = 35 deg LDG
  airbrake: boolean;
  airbrakeDeploy: number; // 0..1
  canopyOpen: boolean;
  canopyDeploy: number; // 0 = sealed, 1 = raised open
  wheelBrake: boolean;
  masterArm: boolean;
  hudDeclutter: boolean;
  cautionSilenced: boolean;
  leftMfdPage: LeftMfdPage;
  rightMfdPage: RightMfdPage;
}

export interface AircraftState {
  lat: number;
  lng: number;
  altitudeFt: number;
  aglFt: number;
  headingDeg: number;
  pitchDeg: number;
  rollDeg: number;
  aoaDeg: number;
  gLoad: number;
  verticalSpeedFpm: number;
  speedKnots: number;
  throttle: number;
  afterburnerTimer: number;
  fuelLbs: number;
  onGround: boolean;
  crashed: boolean;
  crashReport: CrashReport | null;
  distanceNm: number;
  flightTimeSec: number;
  maxMach: number;
  x: number;
  y: number;
  z: number;
  quat?: [number, number, number, number];
  systems: AircraftSystemsState;
}

export interface LiveTrafficFlight {
  hex: string;
  callsign: string;
  registration: string;
  aircraftType: string;
  category: AircraftCategory;
  lat: number;
  lng: number;
  altitudeFt: number;
  speedKnots: number;
  headingDeg: number;
  verticalRateFpm: number;
  rollDeg: number;
  squawk: string;
  phase: FlightPhase;
  distNm: number;
  iasKnots?: number;
  tasKnots?: number;
  mach?: number;
  navAltFt?: number;
  navQnh?: number;
  emergency?: string;
  airlineCode?: string;
  photoUrl?: string;
  photoCredit?: string;
  x?: number;
  y?: number;
  z?: number;
}

export interface BuildingCollider {
  id: string;
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
  baseY: number;
  topY: number;
}

export interface AirportFeature {
  name: string;
  icao: string;
  iata: string;
  eleM: number;
  x: number;
  z: number;
}

export interface AtcRadioMessage {
  id: string;
  station: string;
  text: string;
  timeStr: string;
  urgent?: boolean;
}
