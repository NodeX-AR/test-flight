import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { Sky } from 'three/addons/objects/Sky.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import type {
  AircraftState,
  AirportFeature,
  AirportRunwaySpawn,
  AtcRadioMessage,
  BiomeKind,
  BuildingCollider,
  CameraViewMode,
  CockpitControlId,
  CrashReport,
  FlightInputState,
  LiveAtmosphereState,
  LiveMetarTelemetry,
  LiveTrafficFlight,
  ScenePalette,
} from './types';
import {
  decodeTerrariumElevationMeters,
  latLngToTileFloat,
  tileMetricsMeters,
} from './geoTiles';
import { buildCockpitInterior } from './cockpitMesh';
import { buildFighterJetExterior } from './fighterMesh';
import { createLiveTrafficManager } from './trafficMesh';
import { createWorldObjectsManager } from './worldBuildings';
import { createCrashEffectsController } from './crashEffects';

export interface ScreenTrafficMarker {
  hex: string;
  callsign: string;
  aircraftType: string;
  phase: LiveTrafficFlight['phase'];
  altitudeFt: number;
  distNm: number;
  screenX: number;
  screenY: number;
}

export interface ThreeCockpitCallbacks {
  onCockpitHover?: (hit: { controlId: CockpitControlId; label: string } | null) => void;
  onCockpitClick?: (controlId: CockpitControlId) => void;
}

export interface ThreeFlightController {
  isSoftwareGl: boolean;
  afterDraw: (cb: () => void) => number;
  setOrigin: (lat: number, lng: number, clearTiles?: boolean) => void;
  setActiveRunway: (runway: AirportRunwaySpawn) => void;
  setLiveMetar: (metar: LiveMetarTelemetry | null) => void;
  isOnRunwaySurface: (x: number, z: number) => boolean;
  isWaterAt: (x: number, z: number) => boolean;
  updateAtmosphere: (
    atmosphere: LiveAtmosphereState,
    biome: BiomeKind,
    palette?: ScenePalette | null,
  ) => void;
  updateLiveTraffic: (flights: LiveTrafficFlight[]) => void;
  stepTraffic: (dt: number) => LiveTrafficFlight[];
  setCameraMode: (mode: CameraViewMode) => void;
  resetCockpitLook: () => void;
  sampleTerrainHeight: (x: number, z: number) => number;
  getBuildingColliders: () => BuildingCollider[];
  getAirports: () => AirportFeature[];
  setWakeShake: (intensity: number) => void;
  triggerCrashEffect: (aircraft: AircraftState, report: CrashReport) => void;
  spawnTouchdownSmoke: (aircraft: AircraftState) => void;
  resetCrashEffect: () => void;
  getCrashElapsed: () => number;
  renderFrame: (
    aircraft: AircraftState,
    input: FlightInputState,
    dt: number,
    traffic: LiveTrafficFlight[],
    atcLog: AtcRadioMessage[],
  ) => ScreenTrafficMarker[];
  resize: (width: number, height: number) => void;
  dispose: () => void;
}

const TILE_ZOOM = 14;
const TILE_RADIUS = 3; // 7x7 high-detail z14 core (~17km x 17km)
const FAR_ZOOM = 12;
const HORIZON_ZOOM = 10;

interface LoadedTileEntry {
  key: string;
  zoom: number;
  tx: number;
  ty: number;
  yOffset: number;
  mesh: THREE.Mesh;
  geometry: THREE.PlaneGeometry;
  material: THREE.MeshStandardMaterial;
  satTexture: THREE.Texture | null;
  satImage: HTMLImageElement | null;
  satRgbGrid: Uint8ClampedArray | null;
  hiResZoom: number;
  elevGrid: Float32Array | null;
  elevSize: number;
  segments: number;
  centerX: number;
  centerZ: number;
  tileSizeM: number;
  disposed: boolean;
}

const AerialGradeShader = {
  uniforms: {
    tDiffuse: { value: null },
    uVignette: { value: 0.3 },
    uGLoadRed: { value: 0.0 },
    uContrast: { value: 1.13 },
    uSaturation: { value: 1.03 },
  },
  vertexShader: `
    varying vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }
  `,
  fragmentShader: `
    uniform sampler2D tDiffuse;
    uniform float uVignette;
    uniform float uGLoadRed;
    uniform float uContrast;
    uniform float uSaturation;
    varying vec2 vUv;

    void main() {
      vec4 tex = texture2D(tDiffuse, vUv);
      vec3 col = tex.rgb;
      float luma = dot(col, vec3(0.2126, 0.7152, 0.0722));
      col = mix(vec3(luma), col, uSaturation);
      col = (col - 0.5) * uContrast + 0.5;

      float dist = distance(vUv, vec2(0.5));
      float vig = smoothstep(0.38, 0.92, dist);
      col *= (1.0 - vig * uVignette);
      col = mix(col, vec3(0.55, 0.06, 0.06), vig * uGLoadRed);

      gl_FragColor = vec4(clamp(col, 0.0, 1.0), tex.a);
    }
  `,
};

function probeSoftwareGl(): boolean {
  try {
    const canvas = document.createElement('canvas');
    const gl = canvas.getContext('webgl2');
    if (!gl) return true;
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    const param = ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER;
    const gpu = String(gl.getParameter(param));
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu);
  } catch {
    return true;
  }
}

function createPlaceholderTerrainTexture(tintHex: string): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 128;
  canvas.height = 128;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.fillStyle = tintHex || '#1e293b';
    ctx.fillRect(0, 0, 128, 128);
    for (let y = 0; y < 128; y += 8) {
      for (let x = 0; x < 128; x += 8) {
        const shade = Math.sin(x * 0.27 + y * 0.41) * 10;
        ctx.fillStyle = shade > 0 ? 'rgba(255,255,255,0.03)' : 'rgba(0,0,0,0.06)';
        ctx.fillRect(x, y, 8, 8);
      }
    }
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function createTerrainMicroBumpTexture(): THREE.CanvasTexture {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    const img = ctx.createImageData(size, size);
    const tau = Math.PI * 2;
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        const u = (x / size) * tau;
        const v = (y / size) * tau;
        const n =
          Math.sin(u * 3 + v * 2) * 32 +
          Math.cos(u * 7 - v * 5) * 24 +
          Math.sin(u * 13 + v * 11) * 16 +
          Math.cos(u * 23 - v * 19) * 10;
        const val = Math.max(0, Math.min(255, Math.round(128 + n)));
        const idx = (y * size + x) * 4;
        img.data[idx] = val;
        img.data[idx + 1] = val;
        img.data[idx + 2] = val;
        img.data[idx + 3] = 255;
      }
    }
    ctx.putImageData(img, 0, 0);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(56, 56);
  return tex;
}

function createOceanWaveBumpTexture(): THREE.CanvasTexture {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    const img = ctx.createImageData(size, size);
    const tau = Math.PI * 2;
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        const u = (x / size) * tau;
        const v = (y / size) * tau;
        const wave =
          Math.sin(u * 4 + v * 2) * 32 +
          Math.cos(u * 7 - v * 5) * 20 +
          Math.sin(u * 13 + v * 11) * 12;
        const val = Math.max(0, Math.min(255, Math.round(128 + wave)));
        const idx = (y * size + x) * 4;
        img.data[idx] = val;
        img.data[idx + 1] = val;
        img.data[idx + 2] = val;
        img.data[idx + 3] = 255;
      }
    }
    ctx.putImageData(img, 0, 0);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(540, 540);
  return tex;
}

function createSolarGlareTexture(): THREE.CanvasTexture {
  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    const grad = ctx.createRadialGradient(64, 64, 2, 64, 64, 64);
    grad.addColorStop(0, 'rgba(255, 252, 240, 1.0)');
    grad.addColorStop(0.18, 'rgba(255, 224, 165, 0.72)');
    grad.addColorStop(0.45, 'rgba(255, 190, 110, 0.22)');
    grad.addColorStop(1, 'rgba(255, 160, 80, 0.0)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, size, size);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

export function createThreeFlightController(
  container: HTMLElement,
  initialOrigin: { lat: number; lng: number },
  initialBiome: BiomeKind,
  initialAtmosphere: LiveAtmosphereState,
  callbacks?: ThreeCockpitCallbacks,
): ThreeFlightController {
  const isSoftwareGl = probeSoftwareGl();
  const renderer = new THREE.WebGLRenderer({
    antialias: !isSoftwareGl,
    powerPreference: 'high-performance',
  });

  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.setPixelRatio(isSoftwareGl ? 1 : Math.min(window.devicePixelRatio, 2));
  renderer.setSize(container.clientWidth || 1280, container.clientHeight || 720);
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = initialAtmosphere.exposure;
  renderer.shadowMap.enabled = !isSoftwareGl;
  if (!isSoftwareGl) {
    renderer.shadowMap.type = THREE.PCFShadowMap;
  }
  container.appendChild(renderer.domElement);

  const scene = new THREE.Scene();
  const pmremGenerator = new THREE.PMREMGenerator(renderer);
  const envRT = pmremGenerator.fromScene(new RoomEnvironment(), 0.04);
  scene.environment = envRT.texture;
  pmremGenerator.dispose();

  const initW = container.clientWidth || 1280;
  const initH = container.clientHeight || 720;

  let composer: EffectComposer | null = null;
  let bloomPass: UnrealBloomPass | null = null;
  let aerialPass: ShaderPass | null = null;

  const camera = new THREE.PerspectiveCamera(
    68,
    (container.clientWidth || 1280) / (container.clientHeight || 720),
    0.06,
    160000,
  );

  // Physical atmospheric sky shader (Three.js Sky.js)
  const sky = new Sky();
  sky.scale.setScalar(175000);
  scene.add(sky);

  const sunVector = new THREE.Vector3();
  const moonVector = new THREE.Vector3();
  const keyLightDir = new THREE.Vector3();

  // Subtle Restrained Atmospheric Solar Corona
  const sunGlowTex = createSolarGlareTexture();
  const sunGlowMat = new THREE.SpriteMaterial({
    map: sunGlowTex,
    color: 0xffd79b,
    transparent: true,
    opacity: 0.16,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    toneMapped: false,
  });
  const sunGlowSprite = new THREE.Sprite(sunGlowMat);
  sunGlowSprite.scale.set(9500, 9500, 1);
  sunGlowSprite.frustumCulled = false;
  scene.add(sunGlowSprite);

  // Starfield visible at twilight / night / stratosphere
  const STAR_COUNT = 520;
  const starGeo = new THREE.BufferGeometry();
  const starPositions = new Float32Array(STAR_COUNT * 3);
  for (let i = 0; i < STAR_COUNT; i++) {
    const theta = ((i * 137.5) % 360) * (Math.PI / 180);
    const phi = Math.acos(0.08 + ((i * 29) % 92) / 100);
    const r = 110000;
    starPositions[i * 3] = r * Math.sin(phi) * Math.cos(theta);
    starPositions[i * 3 + 1] = r * Math.cos(phi);
    starPositions[i * 3 + 2] = r * Math.sin(phi) * Math.sin(theta);
  }
  starGeo.setAttribute('position', new THREE.BufferAttribute(starPositions, 3));
  const starMat = new THREE.PointsMaterial({
    color: 0xe2e8f0,
    size: 190,
    sizeAttenuation: true,
    transparent: true,
    opacity: initialAtmosphere.starOpacity,
  });
  const starField = new THREE.Points(starGeo, starMat);
  scene.add(starField);

  scene.fog = new THREE.FogExp2(initialAtmosphere.fogColor, initialAtmosphere.fogDensity);

  const hemiLight = new THREE.HemisphereLight(
    initialAtmosphere.hemiSky,
    initialAtmosphere.hemiGround,
    initialAtmosphere.hemiIntensity,
  );
  scene.add(hemiLight);

  const sunLight = new THREE.DirectionalLight(
    initialAtmosphere.sunColor,
    initialAtmosphere.sunIntensity,
  );
  sunLight.position.set(1200, 900, -1400);
  if (!isSoftwareGl) {
    sunLight.castShadow = true;
    sunLight.shadow.mapSize.set(2048, 2048);
    sunLight.shadow.camera.near = 200;
    sunLight.shadow.camera.far = 11000;
    sunLight.shadow.camera.left = -2200;
    sunLight.shadow.camera.right = 2200;
    sunLight.shadow.camera.top = 2200;
    sunLight.shadow.camera.bottom = -2200;
    sunLight.shadow.bias = -0.00045;
  }
  scene.add(sunLight);
  scene.add(sunLight.target);

  // Secondary Sky-Bounce / Rim Light for subtle natural shadow separation
  const rimLight = new THREE.DirectionalLight(0x8ec5ff, 0.22);
  rimLight.position.set(-1200, 650, 1400);
  scene.add(rimLight);
  scene.add(rimLight.target);

  // Natural matte-specular ocean/horizon skirt (no liquid chrome glare)
  const waterBumpTex = createOceanWaveBumpTexture();
  const skirtGeo = new THREE.PlaneGeometry(400000, 400000, 1, 1);
  skirtGeo.rotateX(-Math.PI / 2);
  const skirtMat = new THREE.MeshStandardMaterial({
    color: 0x16324f,
    bumpMap: waterBumpTex,
    bumpScale: 2.2,
    roughness: 0.48,
    metalness: 0.16,
    envMapIntensity: 0.28,
  });
  const skirtMesh = new THREE.Mesh(skirtGeo, skirtMat);
  skirtMesh.position.y = -42;
  skirtMesh.receiveShadow = !isSoftwareGl;
  scene.add(skirtMesh);

  // Satellite DEM terrain group (3-ring perpetual LOD: z14/z15 core + z12 mid-far + z10 horizon)
  const terrainGroup = new THREE.Group();
  scene.add(terrainGroup);

  const DEM_SEGMENTS = isSoftwareGl ? 18 : 88;
  const FAR_RADIUS = isSoftwareGl ? 2 : 4; // 9x9 z12 (~86km x 86km)
  const FAR_SEGMENTS = isSoftwareGl ? 10 : 28;
  const HORIZON_RADIUS = isSoftwareGl ? 1 : 2; // 5x5 z10 (~195km x 195km)
  const HORIZON_SEGMENTS = isSoftwareGl ? 8 : 16;

  const loadedTiles = new Map<string, LoadedTileEntry>();
  const demCanvas = document.createElement('canvas');
  demCanvas.width = 256;
  demCanvas.height = 256;
  const demCtx = demCanvas.getContext('2d', { willReadFrequently: true });

  const satSampleCanvas = document.createElement('canvas');
  satSampleCanvas.width = 64;
  satSampleCanvas.height = 64;
  const satSampleCtx = satSampleCanvas.getContext('2d', { willReadFrequently: true });

  let originLat = initialOrigin.lat;
  let originLng = initialOrigin.lng;
  let baselineElevationM: number | null = null;
  let currentAtmosphere: LiveAtmosphereState = initialAtmosphere;
  let currentMetar: LiveMetarTelemetry | null = null;
  let activeRunway: AirportRunwaySpawn | null = null;
  const placeholderTex = createPlaceholderTerrainTexture('#1e293b');
  const microBumpTex = createTerrainMicroBumpTexture();

  const terrainTimeUniform = { value: 0 };

  const applyElevGridToTile = (entry: LoadedTileEntry) => {
    if (!entry.elevGrid || entry.disposed) return;
    const base = baselineElevationM ?? 0;
    const pos = entry.geometry.attributes.position as THREE.BufferAttribute;
    const count = pos.count;
    const side = entry.elevSize;
    const planeSize = entry.tileSizeM * 1.008;
    for (let i = 0; i < count; i++) {
      const rawElev = entry.elevGrid[i] ?? 0;
      const baseH = Math.max(0, rawElev - base);
      let relief = 0;
      if (entry.zoom === TILE_ZOOM && baseH > 12) {
        const col = i % side;
        const row = Math.floor(i / side);
        const wx = entry.centerX + (col / entry.segments - 0.5) * planeSize;
        const wz = entry.centerZ + (row / entry.segments - 0.5) * planeSize;
        const hillBlend = Math.min(1, (baseH - 12) / 36);
        relief =
          (Math.sin(wx * 0.017 + wz * 0.013) * 1.3 +
            Math.cos(wx * 0.041 - wz * 0.037) * 0.75) *
          hillBlend;
      }
      pos.setY(i, baseH + relief + entry.yOffset);
    }
    pos.needsUpdate = true;
    entry.geometry.computeVertexNormals();
    entry.geometry.computeBoundingBox();
    entry.geometry.computeBoundingSphere();
  };

  // Create cropped parent texture fallback so moving tiles never flash navy blue
  const tryCreateParentCroppedTexture = (
    zoom: number,
    tx: number,
    ty: number,
  ): THREE.CanvasTexture | null => {
    if (zoom <= HORIZON_ZOOM) return null;
    const parentZoom = zoom - 2;
    const parentTx = tx >> 2;
    const parentTy = ty >> 2;
    const nParent = Math.pow(2, parentZoom);
    const parentKey = `${parentZoom}:${((parentTx % nParent) + nParent) % nParent}:${parentTy}`;
    const parentEntry = loadedTiles.get(parentKey);
    const parentImg = parentEntry?.satImage;
    if (!parentImg) return null;

    const subX = tx & 3;
    const subY = ty & 3;
    const sx = (subX / 4) * (parentImg.width || 256);
    const sy = (subY / 4) * (parentImg.height || 256);
    const sw = (parentImg.width || 256) / 4;
    const sh = (parentImg.height || 256) / 4;

    const c = document.createElement('canvas');
    c.width = 256;
    c.height = 256;
    const ctx = c.getContext('2d');
    if (!ctx) return null;
    ctx.drawImage(parentImg, sx, sy, sw, sh, 0, 0, 256, 256);
    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.wrapS = THREE.ClampToEdgeWrapping;
    tex.wrapT = THREE.ClampToEdgeWrapping;
    tex.needsUpdate = true;
    return tex;
  };

  // Sample raw MSL elevation (bilinearly interpolated) falling back cleanly z14 -> z12 -> z10
  const sampleRawElevationFromZoom = (x: number, z: number, zoom: number): number | null => {
    for (const entry of loadedTiles.values()) {
      if (entry.zoom !== zoom || !entry.elevGrid) continue;
      const half = entry.tileSizeM * 0.5;
      const dx = x - entry.centerX;
      const dz = z - entry.centerZ;
      if (Math.abs(dx) <= half && Math.abs(dz) <= half) {
        const u = THREE.MathUtils.clamp((dx + half) / entry.tileSizeM, 0, 1);
        const v = THREE.MathUtils.clamp((dz + half) / entry.tileSizeM, 0, 1);
        const side = entry.elevSize;
        const fx = u * (side - 1);
        const fy = v * (side - 1);
        const c0 = Math.min(side - 1, Math.floor(fx));
        const r0 = Math.min(side - 1, Math.floor(fy));
        const c1 = Math.min(side - 1, c0 + 1);
        const r1 = Math.min(side - 1, r0 + 1);
        const tx = fx - c0;
        const ty = fy - r0;

        const h00 = entry.elevGrid[r0 * side + c0] ?? 0;
        const h10 = entry.elevGrid[r0 * side + c1] ?? 0;
        const h01 = entry.elevGrid[r1 * side + c0] ?? 0;
        const h11 = entry.elevGrid[r1 * side + c1] ?? 0;
        const h0 = h00 + (h10 - h00) * tx;
        const h1 = h01 + (h11 - h01) * tx;
        return h0 + (h1 - h0) * ty;
      }
    }
    return null;
  };

  const sampleRawElevationAt = (x: number, z: number): number | null => {
    return (
      sampleRawElevationFromZoom(x, z, TILE_ZOOM) ??
      sampleRawElevationFromZoom(x, z, FAR_ZOOM) ??
      sampleRawElevationFromZoom(x, z, HORIZON_ZOOM)
    );
  };

  const sampleTerrainHeight = (x: number, z: number): number => {
    const rawElev = sampleRawElevationAt(x, z);
    if (rawElev === null) return 0;
    const base = baselineElevationM ?? 0;
    return Math.max(0, rawElev - base);
  };

  const worldObjects = createWorldObjectsManager(scene, isSoftwareGl);
  const trafficManager = createLiveTrafficManager(scene);
  const crashEffects = createCrashEffectsController(scene, isSoftwareGl);

  const isWaterAt = (x: number, z: number): boolean => {
    if (worldObjects.isOnRunwaySurface(x, z)) return false;
    const rawElev = sampleRawElevationAt(x, z);
    if (rawElev === null) return false;
    return rawElev <= 0.6;
  };

  const sampleSatelliteRgbAt = (x: number, z: number): [number, number, number] | null => {
    for (const entry of loadedTiles.values()) {
      if (entry.zoom !== TILE_ZOOM || !entry.satRgbGrid) continue;
      const half = entry.tileSizeM * 0.5;
      const dx = x - entry.centerX;
      const dz = z - entry.centerZ;
      if (Math.abs(dx) <= half && Math.abs(dz) <= half) {
        const u = THREE.MathUtils.clamp((dx + half) / entry.tileSizeM, 0, 1);
        const v = THREE.MathUtils.clamp((dz + half) / entry.tileSizeM, 0, 1);
        const px = Math.min(63, Math.floor(u * 63));
        const py = Math.min(63, Math.floor(v * 63));
        const idx = (py * 64 + px) * 4;
        return [entry.satRgbGrid[idx], entry.satRgbGrid[idx + 1], entry.satRgbGrid[idx + 2]];
      }
    }
    return null;
  };

  const upgradeTileToMosaic = (entry: LoadedTileEntry, targetZoom: 15 | 16) => {
    if (isSoftwareGl || entry.zoom !== TILE_ZOOM || entry.hiResZoom >= targetZoom || entry.disposed) {
      return;
    }
    entry.hiResZoom = targetZoom;

    const factor = targetZoom === 16 ? 4 : 2;
    const baseX = entry.tx * factor;
    const baseY = entry.ty * factor;
    const nTiles = Math.pow(2, targetZoom);
    const totalCount = factor * factor;

    const mosaicCanvas = document.createElement('canvas');
    mosaicCanvas.width = factor * 256;
    mosaicCanvas.height = factor * 256;
    const mCtx = mosaicCanvas.getContext('2d');
    if (!mCtx) return;

    let loadedSubtiles = 0;
    for (let qy = 0; qy < factor; qy++) {
      for (let qx = 0; qx < factor; qx++) {
        const subX = (((baseX + qx) % nTiles) + nTiles) % nTiles;
        const subY = baseY + qy;
        const img = new Image();
        img.crossOrigin = 'anonymous';
        img.onload = () => {
          if (entry.disposed || entry.hiResZoom > targetZoom) return;
          mCtx.drawImage(img, qx * 256, qy * 256, 256, 256);
          loadedSubtiles++;
          if (loadedSubtiles === totalCount) {
            const hiTex = new THREE.CanvasTexture(mosaicCanvas);
            hiTex.colorSpace = THREE.SRGBColorSpace;
            hiTex.wrapS = THREE.ClampToEdgeWrapping;
            hiTex.wrapT = THREE.ClampToEdgeWrapping;
            hiTex.anisotropy = Math.min(16, renderer.capabilities.getMaxAnisotropy());
            hiTex.needsUpdate = true;
            const prevTex = entry.satTexture;
            entry.satTexture = hiTex;
            entry.material.map = hiTex;
            entry.material.needsUpdate = true;
            if (prevTex) prevTex.dispose();
          }
        };
        img.src = `/api/tiles/satellite/${targetZoom}/${subY}/${subX}`;
      }
    }
  };

  const upgradeDemToZ15 = (entry: LoadedTileEntry) => {
    if (isSoftwareGl || entry.zoom !== TILE_ZOOM || entry.disposed) return;
    const baseX = entry.tx * 2;
    const baseY = entry.ty * 2;
    const nTiles = Math.pow(2, 15);
    const mosaicCanvas = document.createElement('canvas');
    mosaicCanvas.width = 512;
    mosaicCanvas.height = 512;
    const mCtx = mosaicCanvas.getContext('2d', { willReadFrequently: true });
    if (!mCtx) return;

    let loadedSubs = 0;
    let failed = false;
    for (let qy = 0; qy < 2; qy++) {
      for (let qx = 0; qx < 2; qx++) {
        const subX = (((baseX + qx) % nTiles) + nTiles) % nTiles;
        const subY = baseY + qy;
        const img = new Image();
        img.crossOrigin = 'anonymous';
        img.onerror = () => {
          failed = true;
        };
        img.onload = () => {
          if (entry.disposed || failed) return;
          mCtx.drawImage(img, qx * 256, qy * 256, 256, 256);
          loadedSubs++;
          if (loadedSubs === 4) {
            const data = mCtx.getImageData(0, 0, 512, 512).data;
            const side = entry.segments + 1;
            const elevGrid = new Float32Array(side * side);
            let minElev = Infinity;

            for (let row = 0; row < side; row++) {
              const py = Math.min(511, Math.round((row / entry.segments) * 511));
              for (let col = 0; col < side; col++) {
                const px = Math.min(511, Math.round((col / entry.segments) * 511));
                const idx = (py * 512 + px) * 4;
                const elev = decodeTerrariumElevationMeters(data[idx], data[idx + 1], data[idx + 2]);
                elevGrid[row * side + col] = elev;
                if (elev < minElev) minElev = elev;
              }
            }

            entry.elevGrid = elevGrid;
            const candidateBase = Math.max(0, minElev - 10);
            if (baselineElevationM === null || candidateBase < baselineElevationM) {
              baselineElevationM = candidateBase;
              for (const sibling of loadedTiles.values()) {
                applyElevGridToTile(sibling);
              }
            } else {
              applyElevGridToTile(entry);
            }
            if (activeRunway && entry.tx === latLngToTileFloat(originLat, originLng, TILE_ZOOM).tx) {
              worldObjects.setActiveRunway(activeRunway, originLat, originLng, sampleTerrainHeight);
            }
          }
        };
        img.src = `/api/tiles/elevation/15/${subX}/${subY}`;
      }
    }
  };

  const ensureTileLoaded = (
    zoom: number,
    tx: number,
    ty: number,
    distFromCenter: number,
    segments: number,
    yOffset: number,
  ) => {
    const n = Math.pow(2, zoom);
    const wrappedX = ((tx % n) + n) % n;
    if (ty < 0 || ty >= n) return;
    const key = `${zoom}:${wrappedX}:${ty}`;

    const { tileSizeM, centerX, centerZ } = tileMetricsMeters(
      wrappedX,
      ty,
      zoom,
      originLat,
      originLng,
    );

    const existing = loadedTiles.get(key);
    if (existing) {
      existing.centerX = centerX;
      existing.centerZ = centerZ;
      existing.mesh.position.set(centerX, 0, centerZ);
      if (zoom === TILE_ZOOM) {
        if (distFromCenter === 0 && existing.hiResZoom < 16) {
          upgradeTileToMosaic(existing, 16);
        } else if (distFromCenter === 1 && existing.hiResZoom < 15) {
          upgradeTileToMosaic(existing, 15);
        }
      }
      return;
    }

    const geometry = new THREE.PlaneGeometry(
      tileSizeM * 1.008,
      tileSizeM * 1.008,
      segments,
      segments,
    );
    geometry.rotateX(-Math.PI / 2);

    const croppedParentTex = tryCreateParentCroppedTexture(zoom, wrappedX, ty);
    // Matte natural Earth material: envMapIntensity = 0 & metalness = 0 kills studio metallic sheen completely
    const material = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      map: croppedParentTex ?? placeholderTex,
      bumpMap: zoom === TILE_ZOOM ? microBumpTex : null,
      bumpScale: zoom === TILE_ZOOM ? 4.2 : 0,
      roughness: 0.96,
      metalness: 0.0,
      envMapIntensity: 0.0,
    });
    if (!isSoftwareGl && zoom >= FAR_ZOOM) {
      material.onBeforeCompile = (shader) => {
        shader.uniforms.uTerrainTime = terrainTimeUniform;
        shader.vertexShader = shader.vertexShader
          .replace(
            '#include <common>',
            `#include <common>\nvarying vec3 vWorldTerrainPos;`,
          )
          .replace(
            '#include <worldpos_vertex>',
            `#include <worldpos_vertex>\nvWorldTerrainPos = (modelMatrix * vec4(transformed, 1.0)).xyz;`,
          );
        shader.fragmentShader = shader.fragmentShader
          .replace(
            '#include <common>',
            `#include <common>
            uniform float uTerrainTime;
            varying vec3 vWorldTerrainPos;
            float terrainHash(vec2 p) {
              return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123);
            }
            float terrainNoise(vec2 p) {
              vec2 i = floor(p);
              vec2 f = fract(p);
              vec2 u = f * f * (3.0 - 2.0 * f);
              return mix(
                mix(terrainHash(i + vec2(0.0, 0.0)), terrainHash(i + vec2(1.0, 0.0)), u.x),
                mix(terrainHash(i + vec2(0.0, 1.0)), terrainHash(i + vec2(1.0, 1.0)), u.x),
                u.y
              );
            }
            float terrainFbm(vec2 p) {
              float v = 0.0;
              float a = 0.5;
              for (int i = 0; i < 3; i++) {
                v += a * terrainNoise(p);
                p *= 2.07;
                a *= 0.5;
              }
              return v;
            }`,
          )
          .replace(
            '#include <color_fragment>',
            `
            #include <color_fragment>
            float terrainWaterMask = (1.0 - smoothstep(0.0, 2.2, vWorldTerrainPos.y))
              * smoothstep(0.035, 0.14, diffuseColor.b - diffuseColor.r)
              * smoothstep(0.12, 0.25, diffuseColor.b);
            float grain = terrainFbm(vWorldTerrainPos.xz * 0.025);
            float micro = terrainFbm(vWorldTerrainPos.xz * 0.16);
            float slopeRock = 1.0 - smoothstep(0.62, 0.91, abs(vNormal.y));
            float strata = sin(vWorldTerrainPos.y * 0.2 + grain * 4.5) * 0.5 + 0.5;
            vec3 rockCol = mix(vec3(0.22, 0.20, 0.18), vec3(0.35, 0.32, 0.29), strata);
            diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * 0.62 + rockCol * 0.4, slopeRock * 0.8);
            float landMod = 0.84 + grain * 0.24 + micro * 0.11;
            float wavePattern = sin(vWorldTerrainPos.x * 0.085 + uTerrainTime * 1.4 + vWorldTerrainPos.z * 0.06)
              * cos(vWorldTerrainPos.z * 0.095 - uTerrainTime * 1.15);
            vec3 waterColor = diffuseColor.rgb * vec3(0.76, 0.88, 0.98) + vec3(0.02, 0.04, 0.06) * max(0.0, wavePattern);
            diffuseColor.rgb = mix(diffuseColor.rgb * landMod, waterColor, terrainWaterMask);
            float snowBand = smoothstep(1850.0, 2650.0, vWorldTerrainPos.y) * smoothstep(0.58, 0.88, abs(vNormal.y));
            diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.88, 0.91, 0.95), snowBand * 0.72);
            `,
          )
          .replace(
            '#include <roughnessmap_fragment>',
            `
            #include <roughnessmap_fragment>
            roughnessFactor = mix(roughnessFactor, 0.24, terrainWaterMask);
            `,
          )
          .replace(
            '#include <normal_fragment_maps>',
            `
            #include <normal_fragment_maps>
            float eps = 3.5;
            float hC = terrainFbm(vWorldTerrainPos.xz * 0.06);
            float hX = terrainFbm((vWorldTerrainPos.xz + vec2(eps, 0.0)) * 0.06);
            float hZ = terrainFbm((vWorldTerrainPos.xz + vec2(0.0, eps)) * 0.06);
            float waveGradX = sin(vWorldTerrainPos.x * 0.14 + uTerrainTime * 1.7) * 0.16;
            float waveGradZ = cos(vWorldTerrainPos.z * 0.16 - uTerrainTime * 1.35) * 0.16;
            vec3 reliefWorld = vec3(
              mix((hC - hX) * 0.62, waveGradX, terrainWaterMask),
              0.0,
              mix((hC - hZ) * 0.62, waveGradZ, terrainWaterMask)
            );
            vec3 reliefView = normalize((viewMatrix * vec4(reliefWorld, 0.0)).xyz + normal * 0.0001);
            normal = normalize(normal + reliefView * 0.42);
            `,
          );
      };
    }

    const mesh = new THREE.Mesh(geometry, material);
    mesh.position.set(centerX, 0, centerZ);
    mesh.frustumCulled = false;
    mesh.receiveShadow = !isSoftwareGl && zoom === TILE_ZOOM;
    terrainGroup.add(mesh);

    const entry: LoadedTileEntry = {
      key,
      zoom,
      tx: wrappedX,
      ty,
      yOffset,
      mesh,
      geometry,
      material,
      satTexture: croppedParentTex,
      satImage: null,
      satRgbGrid: null,
      hiResZoom: zoom,
      elevGrid: null,
      elevSize: segments + 1,
      segments,
      centerX,
      centerZ,
      tileSizeM,
      disposed: false,
    };
    loadedTiles.set(key, entry);

    const satImg = new Image();
    satImg.crossOrigin = 'anonymous';
    satImg.onload = () => {
      if (entry.disposed) return;
      entry.satImage = satImg;
      if (zoom === TILE_ZOOM && satSampleCtx) {
        satSampleCtx.clearRect(0, 0, 64, 64);
        satSampleCtx.drawImage(satImg, 0, 0, 64, 64);
        entry.satRgbGrid = satSampleCtx.getImageData(0, 0, 64, 64).data;
      }
      if (!entry.satTexture || entry.hiResZoom === zoom) {
        const tex = new THREE.Texture(satImg);
        tex.colorSpace = THREE.SRGBColorSpace;
        tex.wrapS = THREE.ClampToEdgeWrapping;
        tex.wrapT = THREE.ClampToEdgeWrapping;
        if (!isSoftwareGl && zoom === TILE_ZOOM) {
          tex.anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy());
        }
        tex.needsUpdate = true;
        const prev = entry.satTexture;
        entry.satTexture = tex;
        entry.material.map = tex;
        entry.material.needsUpdate = true;
        if (prev) prev.dispose();
      }
      if (zoom === TILE_ZOOM) {
        if (distFromCenter === 0) {
          upgradeTileToMosaic(entry, 16);
        } else if (distFromCenter === 1) {
          upgradeTileToMosaic(entry, 15);
        }
      }
    };
    satImg.src = `/api/tiles/satellite/${zoom}/${ty}/${wrappedX}`;

    const demImg = new Image();
    demImg.crossOrigin = 'anonymous';
    demImg.onload = () => {
      if (entry.disposed || !demCtx) return;
      demCtx.clearRect(0, 0, 256, 256);
      demCtx.drawImage(demImg, 0, 0, 256, 256);
      const data = demCtx.getImageData(0, 0, 256, 256).data;
      const side = segments + 1;
      const elevGrid = new Float32Array(side * side);
      let minElev = Infinity;

      for (let row = 0; row < side; row++) {
        const py = Math.min(255, Math.round((row / segments) * 255));
        for (let col = 0; col < side; col++) {
          const px = Math.min(255, Math.round((col / segments) * 255));
          const idx = (py * 256 + px) * 4;
          const elev = decodeTerrariumElevationMeters(data[idx], data[idx + 1], data[idx + 2]);
          elevGrid[row * side + col] = elev;
          if (elev < minElev) minElev = elev;
        }
      }

      entry.elevGrid = elevGrid;
      if (zoom === TILE_ZOOM) {
        const candidateBase = Math.max(0, minElev - 10);
        if (baselineElevationM === null || candidateBase < baselineElevationM) {
          baselineElevationM = candidateBase;
          for (const sibling of loadedTiles.values()) {
            applyElevGridToTile(sibling);
          }
        } else {
          applyElevGridToTile(entry);
        }
        if (activeRunway && distFromCenter === 0) {
          worldObjects.setActiveRunway(activeRunway, originLat, originLng, sampleTerrainHeight);
        }
      } else {
        applyElevGridToTile(entry);
      }
    };
    demImg.src = `/api/tiles/elevation/${zoom}/${wrappedX}/${ty}`;
    if (zoom === TILE_ZOOM && distFromCenter <= 1 && !isSoftwareGl) {
      upgradeDemToZ15(entry);
    }
  };

  const syncTileRing = (
    zoom: number,
    radius: number,
    segments: number,
    yOffset: number,
    lat: number,
    lng: number,
    keepKeys: Set<string>,
  ) => {
    const { tx: centerTx, ty: centerTy } = latLngToTileFloat(lat, lng, zoom);
    const n = Math.pow(2, zoom);
    for (let dy = -radius; dy <= radius; dy++) {
      for (let dx = -radius; dx <= radius; dx++) {
        const tx = centerTx + dx;
        const ty = centerTy + dy;
        const wrappedX = ((tx % n) + n) % n;
        if (ty >= 0 && ty < n) {
          keepKeys.add(`${zoom}:${wrappedX}:${ty}`);
          ensureTileLoaded(zoom, tx, ty, Math.max(Math.abs(dx), Math.abs(dy)), segments, yOffset);
        }
      }
    }
  };

  const updateVisibleTiles = (lat: number, lng: number) => {
    const keepKeys = new Set<string>();
    // Load outer horizon rings first so z14 tiles can crop from z12 parent textures immediately
    syncTileRing(HORIZON_ZOOM, HORIZON_RADIUS, HORIZON_SEGMENTS, -28, lat, lng, keepKeys);
    syncTileRing(FAR_ZOOM, FAR_RADIUS, FAR_SEGMENTS, -10, lat, lng, keepKeys);
    syncTileRing(TILE_ZOOM, TILE_RADIUS, DEM_SEGMENTS, 0, lat, lng, keepKeys);

    for (const [key, entry] of loadedTiles.entries()) {
      if (!keepKeys.has(key)) {
        entry.disposed = true;
        terrainGroup.remove(entry.mesh);
        entry.geometry.dispose();
        entry.material.dispose();
        if (entry.satTexture) entry.satTexture.dispose();
        loadedTiles.delete(key);
      }
    }

    worldObjects.syncAround(
      lat,
      lng,
      originLat,
      originLng,
      sampleTerrainHeight,
      sampleRawElevationAt,
      sampleSatelliteRgbAt,
    );
  };

  const clearAllTiles = () => {
    for (const entry of loadedTiles.values()) {
      entry.disposed = true;
      terrainGroup.remove(entry.mesh);
      entry.geometry.dispose();
      entry.material.dispose();
      if (entry.satTexture) entry.satTexture.dispose();
    }
    loadedTiles.clear();
    worldObjects.clear();
    baselineElevationM = null;
  };

  // Volumetric 3D Multi-Puff Cumulus Formations + High-Altitude Cirrus Deck
  const cloudCanvas = document.createElement('canvas');
  cloudCanvas.width = 128;
  cloudCanvas.height = 128;
  const cCtx = cloudCanvas.getContext('2d');
  if (cCtx) {
    const grad = cCtx.createRadialGradient(64, 64, 6, 64, 64, 62);
    grad.addColorStop(0, 'rgba(255,255,255,0.84)');
    grad.addColorStop(0.45, 'rgba(255,255,255,0.34)');
    grad.addColorStop(1, 'rgba(255,255,255,0)');
    cCtx.fillStyle = grad;
    cCtx.fillRect(0, 0, 128, 128);
  }
  const cloudTex = new THREE.CanvasTexture(cloudCanvas);
  cloudTex.colorSpace = THREE.SRGBColorSpace;

  // High-altitude cirrus wisps
  const CIRRUS_COUNT = 28;
  const cloudGeo = new THREE.PlaneGeometry(1, 1);
  cloudGeo.rotateX(-Math.PI / 2);
  const cloudMat = new THREE.MeshBasicMaterial({
    color: 0xf8fafc,
    map: cloudTex,
    transparent: true,
    opacity: initialAtmosphere.cloudOpacity * 0.72,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
  const cloudsMesh = new THREE.InstancedMesh(cloudGeo, cloudMat, CIRRUS_COUNT);
  cloudsMesh.frustumCulled = false;
  scene.add(cloudsMesh);

  const cloudSeeds: Array<{ ox: number; oy: number; oz: number; sx: number; sz: number }> = [];
  for (let i = 0; i < CIRRUS_COUNT; i++) {
    cloudSeeds.push({
      ox: ((i * 1493) % 24000) - 12000,
      oy: 6800 + ((i * 211) % 2400),
      oz: ((i * 1813) % 24000) - 12000,
      sx: 1500 + ((i * 127) % 1800),
      sz: 950 + ((i * 139) % 1400),
    });
  }

  // 3D Sculpted Cumulus Puffs (48 clusters x 4 overlapping puffs = 192 instanced puffs)
  const CUMULUS_CLUSTERS = 48;
  const PUFFS_PER_CLUSTER = 4;
  const CUMULUS_PUFF_COUNT = CUMULUS_CLUSTERS * PUFFS_PER_CLUSTER;
  const puffGeo = new THREE.IcosahedronGeometry(1, 1);
  const puffMat = new THREE.MeshLambertMaterial({
    color: 0xf8fafc,
    transparent: true,
    opacity: Math.min(0.86, initialAtmosphere.cloudOpacity + 0.14),
    depthWrite: false,
  });
  const cumulusMesh = new THREE.InstancedMesh(puffGeo, puffMat, CUMULUS_PUFF_COUNT);
  cumulusMesh.frustumCulled = false;
  scene.add(cumulusMesh);

  const cumulusPuffSeeds: Array<{
    ox: number;
    oy: number;
    oz: number;
    sx: number;
    sy: number;
    sz: number;
    shade: number;
  }> = [];
  for (let c = 0; c < CUMULUS_CLUSTERS; c++) {
    const cx = ((c * 1193) % 24000) - 12000;
    const cy = 2250 + ((c * 149) % 1750);
    const cz = ((c * 1613) % 24000) - 12000;
    const baseScale = 340 + ((c * 97) % 420);
    for (let p = 0; p < PUFFS_PER_CLUSTER; p++) {
      const ang = p * 1.65 + c * 0.7;
      const dist = p === 0 ? 0 : baseScale * (0.48 + (p % 2) * 0.22);
      const lift = p === 0 ? baseScale * 0.18 : ((p % 3) - 1) * baseScale * 0.12;
      const sc = p === 0 ? 1.0 : 0.62 + (p % 3) * 0.14;
      cumulusPuffSeeds.push({
        ox: cx + Math.cos(ang) * dist,
        oy: cy + lift,
        oz: cz + Math.sin(ang) * dist,
        sx: baseScale * sc * 1.25,
        sy: baseScale * sc * 0.52,
        sz: baseScale * sc,
        shade: p === 0 ? 1.0 : 0.88 + (p % 2) * 0.06,
      });
    }
  }

  // Live 3D Weather Precipitation Particles
  const PRECIP_COUNT = 220;
  const precipGeo = new THREE.BufferGeometry();
  const precipPositions = new Float32Array(PRECIP_COUNT * 3);
  for (let i = 0; i < PRECIP_COUNT; i++) {
    precipPositions[i * 3] = (Math.random() - 0.5) * 80;
    precipPositions[i * 3 + 1] = (Math.random() - 0.5) * 45;
    precipPositions[i * 3 + 2] = -Math.random() * 90;
  }
  precipGeo.setAttribute('position', new THREE.BufferAttribute(precipPositions, 3));
  const precipMat = new THREE.PointsMaterial({
    color: 0xcbd5e1,
    size: 0.35,
    transparent: true,
    opacity: 0,
    depthWrite: false,
  });
  const precipPoints = new THREE.Points(precipGeo, precipMat);
  precipPoints.frustumCulled = false;

  // Player Fighter Exterior, Interactive 3D Cockpit & Active Tactile Jet Lights
  const fighter = buildFighterJetExterior();
  const cockpit = buildCockpitInterior();
  const jetRig = new THREE.Group();
  jetRig.add(fighter.root);
  jetRig.add(cockpit.root);
  jetRig.add(precipPoints);

  const landingSpotLight = new THREE.SpotLight(0xfff4d6, 0, 380, Math.PI / 8, 0.45, 1.35);
  landingSpotLight.position.set(0, 0.48, -5.2);
  landingSpotLight.target.position.set(0, -14, -140);
  jetRig.add(landingSpotLight);
  jetRig.add(landingSpotLight.target);

  const afterburnerPointLight = new THREE.PointLight(0xff7722, 0, 95, 1.6);
  afterburnerPointLight.position.set(0, 0.75, 5.8);
  jetRig.add(afterburnerPointLight);

  const cockpitFloodLight = new THREE.PointLight(0x10b981, 0, 3.2, 1.4);
  cockpitFloodLight.position.set(0, 1.48, -2.28);
  jetRig.add(cockpitFloodLight);

  scene.add(jetRig);

  // Interactive Cockpit Raycasting & Pilot Free-Look Camera Control
  const raycaster = new THREE.Raycaster();
  const pointerNdc = new THREE.Vector2();
  let headYawRad = 0;
  let headPitchRad = 0;
  let dragging = false;
  let dragDistance = 0;
  let lastPointerX = 0;
  let lastPointerY = 0;
  let wakeShakeIntensity = 0;

  const updatePointerNdc = (e: MouseEvent) => {
    const rect = renderer.domElement.getBoundingClientRect();
    pointerNdc.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
    pointerNdc.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
  };

  const raycastCockpit = (): { controlId: CockpitControlId; label: string } | null => {
    if (cameraMode !== 'cockpit' || crashEffects.isActive()) return null;
    raycaster.setFromCamera(pointerNdc, camera);
    const hits = raycaster.intersectObjects(cockpit.interactiveTargets, false);
    if (hits.length === 0) return null;
    const ud = hits[0].object.userData as { controlId?: CockpitControlId; label?: string };
    if (!ud.controlId || !ud.label) return null;
    return { controlId: ud.controlId, label: ud.label };
  };

  const onMouseDown = (e: MouseEvent) => {
    if (e.button !== 0) return;
    dragging = true;
    dragDistance = 0;
    lastPointerX = e.clientX;
    lastPointerY = e.clientY;
  };

  const onMouseMove = (e: MouseEvent) => {
    updatePointerNdc(e);
    if (dragging) {
      const dx = e.clientX - lastPointerX;
      const dy = e.clientY - lastPointerY;
      dragDistance += Math.hypot(dx, dy);
      lastPointerX = e.clientX;
      lastPointerY = e.clientY;
      if (dragDistance > 4) {
        headYawRad = THREE.MathUtils.clamp(headYawRad - dx * 0.0052, -2.68, 2.68);
        headPitchRad = THREE.MathUtils.clamp(headPitchRad - dy * 0.0045, -0.85, 1.25);
      }
      return;
    }
    const hit = raycastCockpit();
    renderer.domElement.style.cursor = hit
      ? 'pointer'
      : cameraMode === 'cockpit'
        ? 'grab'
        : 'default';
    callbacks?.onCockpitHover?.(hit);
  };

  const onMouseUp = (e: MouseEvent) => {
    if (!dragging) return;
    dragging = false;
    updatePointerNdc(e);
    if (dragDistance < 6) {
      const hit = raycastCockpit();
      if (hit) {
        callbacks?.onCockpitClick?.(hit.controlId);
      }
    }
  };

  const onDblClick = () => {
    headYawRad = 0;
    headPitchRad = 0;
  };

  renderer.domElement.addEventListener('mousedown', onMouseDown);
  window.addEventListener('mousemove', onMouseMove);
  window.addEventListener('mouseup', onMouseUp);
  renderer.domElement.addEventListener('dblclick', onDblClick);

  const dummy = new THREE.Object3D();
  const desiredCamPos = new THREE.Vector3();
  const lookTarget = new THREE.Vector3();
  const lookDirLocal = new THREE.Vector3();
  const lookQuat = new THREE.Quaternion();
  const jetForward = new THREE.Vector3();
  const jetUp = new THREE.Vector3();
  const jetRight = new THREE.Vector3();
  const camOffset = new THREE.Vector3();
  const eulerScratch = new THREE.Euler(0, 0, 0, 'YXZ');
  const tintScratch = new THREE.Color();
  const projVec = new THREE.Vector3();

  let cameraMode: CameraViewMode = 'cockpit';
  let lastCloudSnapX = Number.NaN;
  let lastCloudSnapZ = Number.NaN;
  let elapsed = 0;

  const updateCloudsAround = (centerX: number, centerZ: number) => {
    const snapX = Math.round(centerX / 5000) * 5000;
    const snapZ = Math.round(centerZ / 5000) * 5000;
    if (snapX === lastCloudSnapX && snapZ === lastCloudSnapZ) return;
    lastCloudSnapX = snapX;
    lastCloudSnapZ = snapZ;

    for (let i = 0; i < CIRRUS_COUNT; i++) {
      const c = cloudSeeds[i];
      dummy.position.set(snapX + c.ox, c.oy, snapZ + c.oz);
      dummy.scale.set(c.sx, 1, c.sz);
      dummy.rotation.set(0, i * 0.4, 0);
      dummy.updateMatrix();
      cloudsMesh.setMatrixAt(i, dummy.matrix);
    }
    cloudsMesh.instanceMatrix.needsUpdate = true;

    for (let i = 0; i < CUMULUS_PUFF_COUNT; i++) {
      const p = cumulusPuffSeeds[i];
      dummy.position.set(snapX + p.ox, p.oy, snapZ + p.oz);
      dummy.scale.set(p.sx, p.sy, p.sz);
      dummy.rotation.set(0, i * 0.25, 0);
      dummy.updateMatrix();
      cumulusMesh.setMatrixAt(i, dummy.matrix);
      tintScratch.setScalar(p.shade);
      cumulusMesh.setColorAt(i, tintScratch);
    }
    cumulusMesh.instanceMatrix.needsUpdate = true;
    if (cumulusMesh.instanceColor) cumulusMesh.instanceColor.needsUpdate = true;
  };

  const updateAtmosphere = (
    atmosphere: LiveAtmosphereState,
    biome: BiomeKind,
    palette?: ScenePalette | null,
  ) => {
    currentAtmosphere = atmosphere;

    const uniforms = sky.material.uniforms;
    uniforms['turbidity'].value = atmosphere.turbidity;
    uniforms['rayleigh'].value = atmosphere.rayleigh;
    uniforms['mieCoefficient'].value = atmosphere.mieCoefficient;
    uniforms['mieDirectionalG'].value = atmosphere.mieDirectionalG;

    const phi = THREE.MathUtils.degToRad(90 - atmosphere.elevationDeg);
    const theta = THREE.MathUtils.degToRad(atmosphere.azimuthDeg);
    sunVector.setFromSphericalCoords(1, phi, theta);
    uniforms['sunPosition'].value.copy(sunVector);

    const moonPhi = THREE.MathUtils.degToRad(90 - 42);
    const moonTheta = THREE.MathUtils.degToRad((atmosphere.azimuthDeg + 180) % 360);
    moonVector.setFromSphericalCoords(1, moonPhi, moonTheta);

    const nightBlend = THREE.MathUtils.clamp((-atmosphere.elevationDeg - 0.5) / 6.5, 0, 1);
    keyLightDir.copy(sunVector);
    if (keyLightDir.y < 0.06 && nightBlend < 0.99) {
      keyLightDir.y = 0.06;
      keyLightDir.normalize();
    }
    keyLightDir.lerp(moonVector, nightBlend).normalize();

    sunLight.color.set(atmosphere.sunColor);
    if (palette?.accentLight) {
      tintScratch.set(palette.accentLight);
      sunLight.color.lerp(tintScratch, 0.12);
    }
    sunLight.intensity = atmosphere.sunIntensity;
    if (!isSoftwareGl) {
      sunLight.castShadow = nightBlend <= 0.72;
    }

    const overcastFactor = THREE.MathUtils.clamp(atmosphere.cloudCoverPct / 100, 0, 1);
    const glareVis =
      THREE.MathUtils.smoothstep(atmosphere.elevationDeg, -2, 18) * (1 - overcastFactor * 0.78);
    sunGlowMat.opacity = glareVis * 0.16;
    sunGlowSprite.visible = glareVis > 0.02;

    // Keep RoomEnvironment subtle on reflective metal/glass while zeroed on terrain
    scene.environmentIntensity = THREE.MathUtils.lerp(0.24, 0.08, nightBlend);

    // Sky-bounce / rim directional fill (subdued moody fill)
    rimLight.color.set(atmosphere.hemiSky).lerp(tintScratch.set('#7aaee6'), 0.4);
    rimLight.intensity = THREE.MathUtils.lerp(0.14, 0.06, nightBlend);

    hemiLight.color.set(atmosphere.hemiSky);
    hemiLight.groundColor.set(atmosphere.hemiGround);
    hemiLight.intensity = atmosphere.hemiIntensity;

    renderer.toneMappingExposure = atmosphere.exposure;

    if (scene.fog instanceof THREE.FogExp2) {
      scene.fog.color.set(atmosphere.fogColor);
      scene.fog.density = atmosphere.fogDensity;
    }

    tintScratch.set(atmosphere.fogColor);
    skirtMat.color.set(biome === 'coastal' ? '#122f4c' : '#1b3552');
    skirtMat.color.lerp(tintScratch, biome === 'coastal' ? 0.42 : 0.62);
    cloudMat.color.set(atmosphere.cloudTint);
    cloudMat.opacity = atmosphere.cloudOpacity * 0.72;
    puffMat.color.set(atmosphere.cloudTint);
    puffMat.opacity = Math.min(0.86, atmosphere.cloudOpacity * 1.15);
    starMat.opacity = atmosphere.starOpacity;
    worldObjects.setNightFactor(atmosphere.starOpacity);
    trafficManager.setNightFactor?.(atmosphere.starOpacity);

    if (atmosphere.weatherKind === 'rain' || atmosphere.weatherKind === 'storm') {
      precipMat.color.setHex(0xcbd5e1);
      precipMat.size = 0.28;
      precipMat.opacity = 0.55;
    } else if (atmosphere.weatherKind === 'snow') {
      precipMat.color.setHex(0xf8fafc);
      precipMat.size = 0.45;
      precipMat.opacity = 0.65;
    } else {
      precipMat.opacity = 0;
    }
  };

  const setActiveRunway = (runway: AirportRunwaySpawn) => {
    activeRunway = runway;
    worldObjects.setActiveRunway(runway, originLat, originLng, sampleTerrainHeight);
  };

  const setOrigin = (lat: number, lng: number, clearTiles = true) => {
    originLat = lat;
    originLng = lng;
    if (clearTiles) {
      clearAllTiles();
      lastCloudSnapX = Number.NaN;
      lastCloudSnapZ = Number.NaN;
    }
    updateVisibleTiles(lat, lng);
    if (activeRunway) {
      worldObjects.setActiveRunway(activeRunway, originLat, originLng, sampleTerrainHeight);
    }
  };

  updateAtmosphere(initialAtmosphere, initialBiome, null);
  updateVisibleTiles(originLat, originLng);
  updateCloudsAround(0, 0);

  if (!isSoftwareGl) {
    composer = new EffectComposer(renderer);
    composer.addPass(new RenderPass(scene, camera));
    bloomPass = new UnrealBloomPass(new THREE.Vector2(initW, initH), 0.14, 0.36, 1.18);
    composer.addPass(bloomPass);
    aerialPass = new ShaderPass(AerialGradeShader);
    composer.addPass(aerialPass);
    composer.addPass(new OutputPass());
    renderer.compile(scene, camera);
  }

  const chaseUp = new THREE.Vector3(0, 1, 0);

  const renderFrame = (
    aircraft: AircraftState,
    input: FlightInputState,
    dt: number,
    traffic: LiveTrafficFlight[],
    atcLog: AtcRadioMessage[],
  ): ScreenTrafficMarker[] => {
    const clampedDt = Math.min(dt, 0.05);
    elapsed += clampedDt;
    terrainTimeUniform.value = elapsed;
    wakeShakeIntensity = Math.max(0, wakeShakeIntensity - clampedDt * 1.4);

    updateVisibleTiles(aircraft.lat, aircraft.lng);
    updateCloudsAround(aircraft.x, aircraft.z);
    worldObjects.updateAirfield(aircraft, elapsed);

    sky.position.set(aircraft.x, 0, aircraft.z);
    starField.position.set(aircraft.x, 0, aircraft.z);
    skirtMesh.position.set(aircraft.x, -42, aircraft.z);
    waterBumpTex.offset.x = (elapsed * 0.015) % 1;
    waterBumpTex.offset.y = (elapsed * 0.011) % 1;

    sunGlowSprite.position.set(
      aircraft.x + sunVector.x * 95000,
      aircraft.y + sunVector.y * 95000,
      aircraft.z + sunVector.z * 95000,
    );

    // Move directional sun/moonlight shadow frustum cleanly along keyLightDir
    sunLight.position.set(
      aircraft.x + keyLightDir.x * 4600,
      aircraft.y + keyLightDir.y * 4600,
      aircraft.z + keyLightDir.z * 4600,
    );
    sunLight.target.position.set(aircraft.x, aircraft.y * 0.35, aircraft.z);
    sunLight.target.updateMatrixWorld();

    // Rim light positioned opposite & elevated relative to key light
    rimLight.position.set(
      aircraft.x - keyLightDir.x * 2400,
      aircraft.y + 1400,
      aircraft.z - keyLightDir.z * 2400,
    );
    rimLight.target.position.set(aircraft.x, aircraft.y, aircraft.z);
    rimLight.target.updateMatrixWorld();

    // High-altitude Stratosphere darkening & fog thinning
    const stratFactor = THREE.MathUtils.clamp((aircraft.altitudeFt - 15000) / 40000, 0, 1);
    const skyUniforms = sky.material.uniforms;
    skyUniforms['rayleigh'].value = Math.max(0.18, currentAtmosphere.rayleigh * (1 - stratFactor * 0.62));
    skyUniforms['turbidity'].value = Math.max(0.6, currentAtmosphere.turbidity * (1 - stratFactor * 0.55));
    starMat.opacity = Math.max(currentAtmosphere.starOpacity, stratFactor * 0.65);

    if (scene.fog instanceof THREE.FogExp2) {
      const altThin = THREE.MathUtils.clamp(1 - aircraft.altitudeFt / 56000, 0.25, 1.0);
      scene.fog.density = currentAtmosphere.fogDensity * altThin;
    }

    const groundY = sampleTerrainHeight(aircraft.x, aircraft.z);
    const aglMeters = Math.max(0, aircraft.y - groundY);
    const nightFactor = THREE.MathUtils.clamp(currentAtmosphere.starOpacity, 0, 1);

    if (precipMat.opacity > 0.01) {
      const posAttr = precipGeo.attributes.position as THREE.BufferAttribute;
      const speedZ = currentAtmosphere.weatherKind === 'snow' ? 60 : 140;
      const dropY = currentAtmosphere.weatherKind === 'snow' ? 18 : 42;
      for (let i = 0; i < PRECIP_COUNT; i++) {
        let pz = posAttr.getZ(i) + speedZ * clampedDt;
        let py = posAttr.getY(i) - dropY * clampedDt;
        if (pz > 4 || py < -20) {
          pz = -85 - Math.random() * 15;
          py = 12 + Math.random() * 25;
        }
        posAttr.setZ(i, pz);
        posAttr.setY(i, py);
      }
      posAttr.needsUpdate = true;
    }

    const crashingNow = crashEffects.isActive();
    if (crashingNow) {
      // Cinematic witness camera + tumbling jet wreck + smoke/fire/water/debris
      fighter.root.visible = true;
      cockpit.root.visible = false;
      landingSpotLight.intensity = 0;
      afterburnerPointLight.intensity = 0;
      cockpitFloodLight.intensity = 0;
      fighter.update(aircraft, input, elapsed, nightFactor);
      crashEffects.step(clampedDt, sampleTerrainHeight, camera, jetRig);
    } else {
      jetRig.position.set(aircraft.x, aircraft.y, aircraft.z);
      if (aircraft.quat) {
        jetRig.quaternion.set(aircraft.quat[0], aircraft.quat[1], aircraft.quat[2], aircraft.quat[3]);
      } else {
        const headingRad = (aircraft.headingDeg * Math.PI) / 180;
        const pitchRad = (aircraft.pitchDeg * Math.PI) / 180;
        const rollRad = (aircraft.rollDeg * Math.PI) / 180;
        eulerScratch.set(pitchRad, -headingRad, -rollRad, 'YXZ');
        jetRig.quaternion.setFromEuler(eulerScratch);
      }

      const isCockpit = cameraMode === 'cockpit';
      fighter.root.visible = !isCockpit;
      cockpit.root.visible = isCockpit;

      // Active tactile jet lights
      const abActive = aircraft.afterburnerTimer > 0 || aircraft.throttle > 0.95;
      const taxiOn = !isSoftwareGl && aircraft.systems.gearDown && aircraft.systems.gearDeploy > 0.75;
      landingSpotLight.intensity = taxiOn ? THREE.MathUtils.lerp(4.5, 11.5, nightFactor) : 0;
      afterburnerPointLight.intensity =
        !isCockpit && abActive ? 6.5 + Math.sin(elapsed * 42) * 1.4 : !isCockpit && aircraft.throttle > 0.75 ? 1.4 : 0;
      cockpitFloodLight.intensity = isCockpit ? 0.4 + nightFactor * 1.1 : 0;

      const yawCmd = (input.yawRight ? 1 : 0) - (input.yawLeft ? 1 : 0);

      if (isCockpit) {
        cockpit.updateInstruments(
          aircraft,
          currentAtmosphere,
          aglMeters,
          elapsed,
          traffic,
          worldObjects.getAirports(),
          atcLog,
          {
            metar: currentMetar,
            nightFactor,
            yawInput: yawCmd,
          },
        );
      } else {
        fighter.update(aircraft, input, elapsed, nightFactor);
      }

      // Advance non-crash transient particles (like landing touchdown tire smoke)
      crashEffects.step(clampedDt, sampleTerrainHeight, camera, jetRig);

      jetForward.set(0, 0, -1).applyQuaternion(jetRig.quaternion);
      jetUp.set(0, 1, 0).applyQuaternion(jetRig.quaternion);
      jetRight.set(1, 0, 0).applyQuaternion(jetRig.quaternion);

      const speedRatio = Math.max(0, (aircraft.speedKnots - 140) / 1340);

      if (isCockpit) {
        const abBuffet =
          aircraft.afterburnerTimer > 0
            ? Math.sin(elapsed * 46) * 0.007
            : aircraft.onGround && aircraft.speedKnots > 25
              ? Math.sin(elapsed * 32) * 0.004 * Math.min(1, aircraft.speedKnots / 130)
              : Math.sin(elapsed * 8) * 0.0012;
        const wakeBuffetX =
          wakeShakeIntensity > 0 ? Math.sin(elapsed * 55) * 0.035 * wakeShakeIntensity : 0;
        const wakeBuffetY =
          wakeShakeIntensity > 0 ? Math.cos(elapsed * 48) * 0.025 * wakeShakeIntensity : 0;

        const leanX = -aircraft.rollDeg * 0.0007 + wakeBuffetX;
        const leanY = 1.24 - aircraft.pitchDeg * 0.0005 + abBuffet + wakeBuffetY;

        desiredCamPos
          .copy(jetRig.position)
          .addScaledVector(jetForward, 1.78)
          .addScaledVector(jetUp, leanY)
          .addScaledVector(jetRight, leanX);
        camera.position.copy(desiredCamPos);

        // Apply pilot head free-look (yaw/pitch around forward HUD sightline)
        lookQuat.setFromEuler(eulerScratch.set(headPitchRad - 0.058, headYawRad, 0, 'YXZ'));
        lookDirLocal.set(0, 0, -1).applyQuaternion(lookQuat).applyQuaternion(jetRig.quaternion);
        lookTarget.copy(desiredCamPos).addScaledVector(lookDirLocal, 180);

        camera.up.copy(jetUp);
        camera.lookAt(lookTarget);

        const targetFov = 68 + speedRatio * 10 + (aircraft.afterburnerTimer > 0 ? 6 : 0);
        camera.fov += (targetFov - camera.fov) * (1 - Math.exp(-6 * clampedDt));
        camera.updateProjectionMatrix();
      } else {
        const gPullBack = Math.min(7.5, Math.max(0, (aircraft.gLoad - 1) * 0.85));
        const bankLagRight = THREE.MathUtils.clamp(aircraft.rollDeg * 0.035, -3.2, 3.2);
        camOffset
          .copy(jetForward)
          .multiplyScalar(-24 - speedRatio * 5 - gPullBack)
          .addScaledVector(jetUp, 5.5)
          .addScaledVector(jetRight, bankLagRight);
        desiredCamPos.copy(jetRig.position).add(camOffset);
        desiredCamPos.y = Math.max(groundY + 6, desiredCamPos.y);

        const camBlend = 1 - Math.exp(-8.5 * clampedDt);
        if (camera.position.distanceToSquared(desiredCamPos) > 400000) {
          camera.position.copy(desiredCamPos);
        } else {
          camera.position.lerp(desiredCamPos, camBlend);
        }
        lookTarget
          .copy(jetRig.position)
          .addScaledVector(jetForward, 50)
          .addScaledVector(jetUp, 1.8);
        chaseUp.lerp(jetUp, 1 - Math.exp(-5.5 * clampedDt)).normalize();
        camera.up.copy(chaseUp);
        camera.lookAt(lookTarget);

        const targetFov = 60 + speedRatio * 12 + (aircraft.afterburnerTimer > 0 ? 7 : 0);
        camera.fov += (targetFov - camera.fov) * (1 - Math.exp(-6 * clampedDt));
        camera.updateProjectionMatrix();
      }
    }

    if (composer && aerialPass && bloomPass) {
      const gVig =
        aircraft.gLoad > 6.8
          ? Math.min(0.45, (aircraft.gLoad - 6.8) * 0.16)
          : 0;
      aerialPass.uniforms['uVignette'].value = 0.22 + gVig + (aircraft.afterburnerTimer > 0 ? 0.08 : 0);
      aerialPass.uniforms['uGLoadRed'].value =
        aircraft.gLoad < -1.2 ? Math.min(0.65, (-1.2 - aircraft.gLoad) * 0.3) : 0;
      bloomPass.strength =
        aircraft.afterburnerTimer > 0
          ? 0.34
          : 0.16 + nightFactor * 0.14;
      composer.render();
    } else {
      renderer.render(scene, camera);
    }

    // Project closest visible live ADS-B traffic onto viewport for tactical HUD lock markers
    const markers: ScreenTrafficMarker[] = [];
    if (!aircraft.systems.hudDeclutter && !crashingNow) {
      const w = container.clientWidth || 1280;
      const h = container.clientHeight || 720;
      for (const ac of traffic.slice(0, 14)) {
        if (ac.x === undefined || ac.y === undefined || ac.z === undefined) continue;
        const distM = Math.hypot(ac.x - aircraft.x, ac.y - aircraft.y, ac.z - aircraft.z);
        if (distM > 28000) continue;
        projVec.set(ac.x, ac.y, ac.z).project(camera);
        if (projVec.z > 1 || projVec.z < -1) continue;
        const sx = (projVec.x * 0.5 + 0.5) * w;
        const sy = (-projVec.y * 0.5 + 0.5) * h;
        if (sx < 115 || sx > w - 135 || sy < 80 || sy > h - 85) continue;
        markers.push({
          hex: ac.hex,
          callsign: ac.callsign,
          aircraftType: ac.aircraftType,
          phase: ac.phase,
          altitudeFt: ac.altitudeFt,
          distNm: Number((distM / 1852).toFixed(1)),
          screenX: Math.round(sx),
          screenY: Math.round(sy),
        });
      }
    }
    return markers;
  };

  const resize = (width: number, height: number) => {
    if (width <= 0 || height <= 0) return;
    camera.aspect = width / height;
    camera.updateProjectionMatrix();
    renderer.setSize(width, height);
    if (composer) {
      composer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
      composer.setSize(width, height);
    }
  };

  const afterDraw = (cb: () => void): number => {
    const gl = renderer.getContext() as WebGL2RenderingContext;
    if (typeof gl.fenceSync === 'function') {
      const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
      gl.flush();
      const poll = () => {
        const state = sync && gl.getSyncParameter(sync, gl.SYNC_STATUS);
        if (state === gl.UNSIGNALED) {
          window.setTimeout(poll, 5);
        } else {
          if (sync) gl.deleteSync(sync);
          window.setTimeout(cb, 80);
        }
      };
      return window.setTimeout(poll, 5);
    }
    return window.setTimeout(cb, 80);
  };

  const dispose = () => {
    renderer.domElement.removeEventListener('mousedown', onMouseDown);
    window.removeEventListener('mousemove', onMouseMove);
    window.removeEventListener('mouseup', onMouseUp);
    renderer.domElement.removeEventListener('dblclick', onDblClick);
    clearAllTiles();
    crashEffects.dispose();
    worldObjects.dispose();
    trafficManager.dispose();
    fighter.dispose();
    cockpit.dispose();
    landingSpotLight.dispose();
    afterburnerPointLight.dispose();
    cockpitFloodLight.dispose();
    sunLight.dispose();
    rimLight.dispose();
    hemiLight.dispose();
    sunGlowTex.dispose();
    sunGlowMat.dispose();
    placeholderTex.dispose();
    microBumpTex.dispose();
    waterBumpTex.dispose();
    cloudTex.dispose();
    envRT.dispose();
    starGeo.dispose();
    starMat.dispose();
    precipGeo.dispose();
    precipMat.dispose();
    skirtGeo.dispose();
    skirtMat.dispose();
    cloudGeo.dispose();
    cloudMat.dispose();
    puffGeo.dispose();
    puffMat.dispose();
    if (composer) composer.dispose();
    renderer.dispose();
    if (renderer.domElement.parentElement === container) {
      container.removeChild(renderer.domElement);
    }
  };

  return {
    isSoftwareGl,
    afterDraw,
    setOrigin,
    setActiveRunway,
    setLiveMetar: (metar: LiveMetarTelemetry | null) => {
      currentMetar = metar;
    },
    isOnRunwaySurface: (x, z) => worldObjects.isOnRunwaySurface(x, z),
    isWaterAt,
    updateAtmosphere,
    updateLiveTraffic: (flights) => trafficManager.updateTrafficList(flights),
    stepTraffic: (dt) =>
      trafficManager.stepAndRender(
        dt,
        elapsed,
        originLat,
        originLng,
        baselineElevationM ?? 0,
        sampleTerrainHeight,
      ),
    setCameraMode: (mode: CameraViewMode) => {
      cameraMode = mode;
      if (mode === 'cockpit') {
        headYawRad = 0;
        headPitchRad = 0;
      }
    },
    resetCockpitLook: () => {
      headYawRad = 0;
      headPitchRad = 0;
    },
    sampleTerrainHeight,
    getBuildingColliders: () => worldObjects.getColliders(),
    getAirports: () => worldObjects.getAirports(),
    setWakeShake: (intensity) => {
      wakeShakeIntensity = Math.max(wakeShakeIntensity, intensity);
    },
    triggerCrashEffect: (aircraft, report) => {
      const groundY = sampleTerrainHeight(aircraft.x, aircraft.z);
      crashEffects.triggerCrash(aircraft, report, groundY);
    },
    spawnTouchdownSmoke: (aircraft) => {
      const groundY = sampleTerrainHeight(aircraft.x, aircraft.z);
      crashEffects.spawnTouchdownSmoke(aircraft.x, groundY + 0.25, aircraft.z, aircraft.headingDeg);
    },
    resetCrashEffect: () => crashEffects.reset(),
    getCrashElapsed: () => crashEffects.getElapsed(),
    renderFrame,
    resize,
    dispose,
  };
}
