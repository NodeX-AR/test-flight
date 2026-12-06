import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { Sky } from 'three/addons/objects/Sky.js';
import type {
  AircraftState,
  AirportFeature,
  AtcRadioMessage,
  BiomeKind,
  BuildingCollider,
  CameraViewMode,
  CockpitControlId,
  FlightInputState,
  LiveAtmosphereState,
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

const TILE_ZOOM = 13;
const TILE_RADIUS = 3; // 7x7 grid around aircraft

interface LoadedTileEntry {
  key: string;
  tx: number;
  ty: number;
  mesh: THREE.Mesh;
  geometry: THREE.PlaneGeometry;
  material: THREE.MeshStandardMaterial;
  satTexture: THREE.Texture | null;
  elevGrid: Float32Array | null;
  elevSize: number;
  centerX: number;
  centerZ: number;
  tileSizeM: number;
  disposed: boolean;
}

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
  const canvas = document.createElement('canvas');
  canvas.width = 128;
  canvas.height = 128;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    const img = ctx.createImageData(128, 128);
    for (let y = 0; y < 128; y++) {
      for (let x = 0; x < 128; x++) {
        const n =
          Math.sin(x * 0.37 + y * 0.23) * 28 +
          Math.cos(x * 0.71 - y * 0.59) * 22 +
          Math.sin(x * 1.13 + y * 1.37) * 14;
        const v = Math.max(0, Math.min(255, Math.round(128 + n)));
        const idx = (y * 128 + x) * 4;
        img.data[idx] = v;
        img.data[idx + 1] = v;
        img.data[idx + 2] = v;
        img.data[idx + 3] = 255;
      }
    }
    ctx.putImageData(img, 0, 0);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(16, 16);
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
  renderer.shadowMap.enabled = false;
  container.appendChild(renderer.domElement);

  const scene = new THREE.Scene();
  const pmremGenerator = new THREE.PMREMGenerator(renderer);
  const envRT = pmremGenerator.fromScene(new RoomEnvironment(), 0.04);
  scene.environment = envRT.texture;
  pmremGenerator.dispose();

  const camera = new THREE.PerspectiveCamera(
    68,
    (container.clientWidth || 1280) / (container.clientHeight || 720),
    0.06,
    42000,
  );

  // Physical atmospheric sky shader (Three.js Sky.js)
  const sky = new Sky();
  sky.scale.setScalar(48000);
  scene.add(sky);

  const sunVector = new THREE.Vector3();

  // Starfield visible at twilight / night
  const STAR_COUNT = 380;
  const starGeo = new THREE.BufferGeometry();
  const starPositions = new Float32Array(STAR_COUNT * 3);
  for (let i = 0; i < STAR_COUNT; i++) {
    const theta = ((i * 137.5) % 360) * (Math.PI / 180);
    const phi = Math.acos(0.12 + ((i * 29) % 88) / 100);
    const r = 18000;
    starPositions[i * 3] = r * Math.sin(phi) * Math.cos(theta);
    starPositions[i * 3 + 1] = r * Math.cos(phi);
    starPositions[i * 3 + 2] = r * Math.sin(phi) * Math.sin(theta);
  }
  starGeo.setAttribute('position', new THREE.BufferAttribute(starPositions, 3));
  const starMat = new THREE.PointsMaterial({
    color: 0xe2e8f0,
    size: 42,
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
  scene.add(sunLight);

  // Seamless ocean/horizon skirt
  const skirtGeo = new THREE.PlaneGeometry(160000, 160000, 1, 1);
  skirtGeo.rotateX(-Math.PI / 2);
  const skirtMat = new THREE.MeshStandardMaterial({
    color: 0x1e293b,
    roughness: 0.94,
    metalness: 0.05,
  });
  const skirtMesh = new THREE.Mesh(skirtGeo, skirtMat);
  skirtMesh.position.y = -18;
  scene.add(skirtMesh);

  // Satellite DEM terrain group
  const terrainGroup = new THREE.Group();
  scene.add(terrainGroup);

  const DEM_SEGMENTS = isSoftwareGl ? 16 : 26;
  const loadedTiles = new Map<string, LoadedTileEntry>();
  const demCanvas = document.createElement('canvas');
  demCanvas.width = 256;
  demCanvas.height = 256;
  const demCtx = demCanvas.getContext('2d', { willReadFrequently: true });

  let originLat = initialOrigin.lat;
  let originLng = initialOrigin.lng;
  let baselineElevationM: number | null = null;
  let currentAtmosphere: LiveAtmosphereState = initialAtmosphere;
  const placeholderTex = createPlaceholderTerrainTexture('#1e293b');
  const microBumpTex = createTerrainMicroBumpTexture();

  const applyElevGridToTile = (entry: LoadedTileEntry) => {
    if (!entry.elevGrid || entry.disposed) return;
    const base = baselineElevationM ?? 0;
    const pos = entry.geometry.attributes.position as THREE.BufferAttribute;
    const count = pos.count;
    for (let i = 0; i < count; i++) {
      const rawElev = entry.elevGrid[i] ?? 0;
      pos.setY(i, Math.max(0, rawElev - base));
    }
    pos.needsUpdate = true;
    entry.geometry.computeVertexNormals();
    entry.geometry.computeBoundingBox();
    entry.geometry.computeBoundingSphere();
  };

  const ensureTileLoaded = (tx: number, ty: number) => {
    const n = Math.pow(2, TILE_ZOOM);
    const wrappedX = ((tx % n) + n) % n;
    if (ty < 0 || ty >= n) return;
    const key = `${TILE_ZOOM}:${wrappedX}:${ty}`;

    const { tileSizeM, centerX, centerZ } = tileMetricsMeters(
      wrappedX,
      ty,
      TILE_ZOOM,
      originLat,
      originLng,
    );

    const existing = loadedTiles.get(key);
    if (existing) {
      existing.centerX = centerX;
      existing.centerZ = centerZ;
      existing.mesh.position.set(centerX, 0, centerZ);
      return;
    }

    const geometry = new THREE.PlaneGeometry(
      tileSizeM * 1.008,
      tileSizeM * 1.008,
      DEM_SEGMENTS,
      DEM_SEGMENTS,
    );
    geometry.rotateX(-Math.PI / 2);

    const material = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      map: placeholderTex,
      bumpMap: microBumpTex,
      bumpScale: 1.4,
      roughness: 0.92,
      metalness: 0.04,
    });

    const mesh = new THREE.Mesh(geometry, material);
    mesh.position.set(centerX, 0, centerZ);
    mesh.frustumCulled = false;
    terrainGroup.add(mesh);

    const entry: LoadedTileEntry = {
      key,
      tx: wrappedX,
      ty,
      mesh,
      geometry,
      material,
      satTexture: null,
      elevGrid: null,
      elevSize: DEM_SEGMENTS + 1,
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
      const tex = new THREE.Texture(satImg);
      tex.colorSpace = THREE.SRGBColorSpace;
      tex.wrapS = THREE.ClampToEdgeWrapping;
      tex.wrapT = THREE.ClampToEdgeWrapping;
      if (!isSoftwareGl) {
        tex.anisotropy = Math.min(4, renderer.capabilities.getMaxAnisotropy());
      }
      tex.needsUpdate = true;
      entry.satTexture = tex;
      entry.material.map = tex;
      entry.material.needsUpdate = true;
    };
    satImg.src = `/api/tiles/satellite/${TILE_ZOOM}/${ty}/${wrappedX}`;

    const demImg = new Image();
    demImg.crossOrigin = 'anonymous';
    demImg.onload = () => {
      if (entry.disposed || !demCtx) return;
      demCtx.clearRect(0, 0, 256, 256);
      demCtx.drawImage(demImg, 0, 0, 256, 256);
      const data = demCtx.getImageData(0, 0, 256, 256).data;
      const side = DEM_SEGMENTS + 1;
      const elevGrid = new Float32Array(side * side);
      let minElev = Infinity;

      for (let row = 0; row < side; row++) {
        const py = Math.min(255, Math.round((row / DEM_SEGMENTS) * 255));
        for (let col = 0; col < side; col++) {
          const px = Math.min(255, Math.round((col / DEM_SEGMENTS) * 255));
          const idx = (py * 256 + px) * 4;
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
    };
    demImg.src = `/api/tiles/elevation/${TILE_ZOOM}/${wrappedX}/${ty}`;
  };

  const sampleTerrainHeight = (x: number, z: number): number => {
    const base = baselineElevationM ?? 0;
    for (const entry of loadedTiles.values()) {
      if (!entry.elevGrid) continue;
      const half = entry.tileSizeM * 0.5;
      const dx = x - entry.centerX;
      const dz = z - entry.centerZ;
      if (Math.abs(dx) <= half && Math.abs(dz) <= half) {
        const u = (dx + half) / entry.tileSizeM;
        const v = (dz + half) / entry.tileSizeM;
        const side = entry.elevSize;
        const col = Math.max(0, Math.min(side - 1, Math.round(u * (side - 1))));
        const row = Math.max(0, Math.min(side - 1, Math.round(v * (side - 1))));
        const rawElev = entry.elevGrid[row * side + col] ?? 0;
        return Math.max(0, rawElev - base);
      }
    }
    return 0;
  };

  const worldObjects = createWorldObjectsManager(scene, isSoftwareGl);
  const trafficManager = createLiveTrafficManager(scene);

  const updateVisibleTiles = (lat: number, lng: number) => {
    const { tx: centerTx, ty: centerTy } = latLngToTileFloat(lat, lng, TILE_ZOOM);
    const keepKeys = new Set<string>();
    const n = Math.pow(2, TILE_ZOOM);

    for (let dy = -TILE_RADIUS; dy <= TILE_RADIUS; dy++) {
      for (let dx = -TILE_RADIUS; dx <= TILE_RADIUS; dx++) {
        const tx = centerTx + dx;
        const ty = centerTy + dy;
        const wrappedX = ((tx % n) + n) % n;
        if (ty >= 0 && ty < n) {
          keepKeys.add(`${TILE_ZOOM}:${wrappedX}:${ty}`);
          ensureTileLoaded(tx, ty);
        }
      }
    }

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

    worldObjects.syncAround(lat, lng, originLat, originLng, sampleTerrainHeight);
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

  // Soft cumulus cloud layer
  const cloudCanvas = document.createElement('canvas');
  cloudCanvas.width = 128;
  cloudCanvas.height = 128;
  const cCtx = cloudCanvas.getContext('2d');
  if (cCtx) {
    const grad = cCtx.createRadialGradient(64, 64, 6, 64, 64, 62);
    grad.addColorStop(0, 'rgba(255,255,255,0.85)');
    grad.addColorStop(0.45, 'rgba(255,255,255,0.38)');
    grad.addColorStop(1, 'rgba(255,255,255,0)');
    cCtx.fillStyle = grad;
    cCtx.fillRect(0, 0, 128, 128);
  }
  const cloudTex = new THREE.CanvasTexture(cloudCanvas);
  cloudTex.colorSpace = THREE.SRGBColorSpace;

  const CLOUD_COUNT = 54;
  const cloudGeo = new THREE.PlaneGeometry(1, 1);
  cloudGeo.rotateX(-Math.PI / 2);
  const cloudMat = new THREE.MeshBasicMaterial({
    color: 0xf8fafc,
    map: cloudTex,
    transparent: true,
    opacity: initialAtmosphere.cloudOpacity,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
  const cloudsMesh = new THREE.InstancedMesh(cloudGeo, cloudMat, CLOUD_COUNT);
  cloudsMesh.frustumCulled = false;
  scene.add(cloudsMesh);

  const cloudSeeds: Array<{ ox: number; oy: number; oz: number; sx: number; sz: number }> = [];
  for (let i = 0; i < CLOUD_COUNT; i++) {
    cloudSeeds.push({
      ox: ((i * 1193) % 18000) - 9000,
      oy: 2900 + ((i * 149) % 1500),
      oz: ((i * 1613) % 18000) - 9000,
      sx: 700 + ((i * 97) % 1100),
      sz: 550 + ((i * 103) % 900),
    });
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

  // Player Fighter Exterior & Interactive 3D Cockpit
  const fighter = buildFighterJetExterior();
  const cockpit = buildCockpitInterior();
  const jetRig = new THREE.Group();
  jetRig.add(fighter.root);
  jetRig.add(cockpit.root);
  jetRig.add(precipPoints);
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
    if (cameraMode !== 'cockpit') return null;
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
        headYawRad = THREE.MathUtils.clamp(headYawRad - dx * 0.0045, -1.75, 1.75);
        headPitchRad = THREE.MathUtils.clamp(headPitchRad - dy * 0.0045, -0.75, 1.15);
      }
      return;
    }
    const hit = raycastCockpit();
    renderer.domElement.style.cursor = hit ? 'pointer' : cameraMode === 'cockpit' ? 'grab' : 'default';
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

    for (let i = 0; i < CLOUD_COUNT; i++) {
      const c = cloudSeeds[i];
      dummy.position.set(snapX + c.ox, c.oy, snapZ + c.oz);
      dummy.scale.set(c.sx, 1, c.sz);
      dummy.rotation.set(0, i * 0.4, 0);
      dummy.updateMatrix();
      cloudsMesh.setMatrixAt(i, dummy.matrix);
    }
    cloudsMesh.instanceMatrix.needsUpdate = true;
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

    sunLight.position.copy(sunVector).multiplyScalar(4000);
    sunLight.color.set(atmosphere.sunColor);
    if (palette?.accentLight) {
      tintScratch.set(palette.accentLight);
      sunLight.color.lerp(tintScratch, 0.12);
    }
    sunLight.intensity = atmosphere.sunIntensity;

    hemiLight.color.set(atmosphere.hemiSky);
    hemiLight.groundColor.set(atmosphere.hemiGround);
    hemiLight.intensity = atmosphere.hemiIntensity;

    renderer.toneMappingExposure = atmosphere.exposure;

    if (scene.fog instanceof THREE.FogExp2) {
      scene.fog.color.set(atmosphere.fogColor);
      scene.fog.density = atmosphere.fogDensity;
    }

    tintScratch.set(atmosphere.fogColor);
    skirtMat.color.set(biome === 'coastal' ? '#163452' : atmosphere.hemiGround);
    skirtMat.color.lerp(tintScratch, biome === 'coastal' ? 0.52 : 0.72);
    cloudMat.color.set(atmosphere.cloudTint);
    cloudMat.opacity = atmosphere.cloudOpacity;
    starMat.opacity = atmosphere.starOpacity;
    worldObjects.setNightFactor(atmosphere.starOpacity);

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

  const setOrigin = (lat: number, lng: number, clearTiles = true) => {
    originLat = lat;
    originLng = lng;
    if (clearTiles) {
      clearAllTiles();
      lastCloudSnapX = Number.NaN;
      lastCloudSnapZ = Number.NaN;
    }
    updateVisibleTiles(lat, lng);
  };

  updateAtmosphere(initialAtmosphere, initialBiome, null);
  updateVisibleTiles(originLat, originLng);
  updateCloudsAround(0, 0);

  if (!isSoftwareGl) {
    renderer.compile(scene, camera);
  }

  const renderFrame = (
    aircraft: AircraftState,
    input: FlightInputState,
    dt: number,
    traffic: LiveTrafficFlight[],
    atcLog: AtcRadioMessage[],
  ): ScreenTrafficMarker[] => {
    const clampedDt = Math.min(dt, 0.05);
    elapsed += clampedDt;
    wakeShakeIntensity = Math.max(0, wakeShakeIntensity - clampedDt * 1.4);

    updateVisibleTiles(aircraft.lat, aircraft.lng);
    updateCloudsAround(aircraft.x, aircraft.z);

    sky.position.set(aircraft.x, 0, aircraft.z);
    starField.position.set(aircraft.x, 0, aircraft.z);
    skirtMesh.position.set(aircraft.x, -18, aircraft.z);

    const groundY = sampleTerrainHeight(aircraft.x, aircraft.z);
    const aglMeters = Math.max(0, aircraft.y - groundY);

    const headingRad = (aircraft.headingDeg * Math.PI) / 180;
    const pitchRad = (aircraft.pitchDeg * Math.PI) / 180;
    const rollRad = (aircraft.rollDeg * Math.PI) / 180;

    jetRig.position.set(aircraft.x, aircraft.y, aircraft.z);
    eulerScratch.set(pitchRad, -headingRad, -rollRad, 'YXZ');
    jetRig.quaternion.setFromEuler(eulerScratch);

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

    const isCockpit = cameraMode === 'cockpit';
    fighter.root.visible = !isCockpit;
    cockpit.root.visible = isCockpit;

    if (isCockpit) {
      cockpit.updateInstruments(
        aircraft,
        currentAtmosphere,
        aglMeters,
        elapsed,
        traffic,
        worldObjects.getAirports(),
        atcLog,
      );
    } else {
      fighter.update(aircraft, input, elapsed);
    }

    jetForward.set(0, 0, -1).applyQuaternion(jetRig.quaternion);
    jetUp.set(0, 1, 0).applyQuaternion(jetRig.quaternion);
    jetRight.set(1, 0, 0).applyQuaternion(jetRig.quaternion);

    const speedRatio = Math.max(0, (aircraft.speedKnots - 140) / 1340);

    if (isCockpit) {
      const abBuffet =
        aircraft.afterburnerTimer > 0
          ? Math.sin(elapsed * 46) * 0.007
          : Math.sin(elapsed * 8) * 0.0012;
      const wakeBuffetX = wakeShakeIntensity > 0 ? Math.sin(elapsed * 55) * 0.035 * wakeShakeIntensity : 0;
      const wakeBuffetY = wakeShakeIntensity > 0 ? Math.cos(elapsed * 48) * 0.025 * wakeShakeIntensity : 0;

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
      camOffset
        .copy(jetForward)
        .multiplyScalar(-24 - speedRatio * 5)
        .addScaledVector(jetUp, 5.5);
      desiredCamPos.copy(jetRig.position).add(camOffset);
      desiredCamPos.y = Math.max(groundY + 12, desiredCamPos.y);

      const camBlend = 1 - Math.exp(-8.5 * clampedDt);
      if (camera.position.distanceToSquared(desiredCamPos) > 400000) {
        camera.position.copy(desiredCamPos);
      } else {
        camera.position.lerp(desiredCamPos, camBlend);
      }
      lookTarget.copy(jetRig.position).addScaledVector(jetForward, 50).addScaledVector(jetUp, 1.8);
      camera.up.set(0, 1, 0);
      camera.lookAt(lookTarget);

      const targetFov = 60 + speedRatio * 12 + (aircraft.afterburnerTimer > 0 ? 7 : 0);
      camera.fov += (targetFov - camera.fov) * (1 - Math.exp(-6 * clampedDt));
      camera.updateProjectionMatrix();
    }

    renderer.render(scene, camera);

    // Project closest visible live ADS-B traffic onto viewport for tactical HUD lock markers
    const markers: ScreenTrafficMarker[] = [];
    if (!aircraft.systems.hudDeclutter) {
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
    worldObjects.dispose();
    trafficManager.dispose();
    fighter.dispose();
    cockpit.dispose();
    placeholderTex.dispose();
    microBumpTex.dispose();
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
    renderer.dispose();
    if (renderer.domElement.parentElement === container) {
      container.removeChild(renderer.domElement);
    }
  };

  return {
    isSoftwareGl,
    afterDraw,
    setOrigin,
    updateAtmosphere,
    updateLiveTraffic: (flights) => trafficManager.updateTrafficList(flights),
    stepTraffic: (dt) =>
      trafficManager.stepAndRender(dt, elapsed, originLat, originLng, baselineElevationM ?? 0),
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
    renderFrame,
    resize,
    dispose,
  };
}
