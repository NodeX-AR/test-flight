import * as THREE from 'three';
import { latLngToLocalMeters, latLngToTileFloat, tileMetricsMeters } from './geoTiles';
import { createIconicLandmarksManager } from './iconicLandmarks';
import { addFootprintBuilding, createFootprintBuilder } from './footprintGeometry';
import type { AircraftState, AirportFeature, AirportRunwaySpawn, BuildingCollider } from './types';

interface FeatureTilePayload {
  buildings: Array<{
    cx: number;
    cz: number;
    halfW: number;
    halfD: number;
    angleRad: number;
    heightM: number;
    minHeightM: number;
    color: string;
    poly?: Array<[number, number]>;
  }>;
  runways: Array<{ ref: string; pts: Array<[number, number]> }>;
  airports: Array<{
    name: string;
    icao: string;
    iata: string;
    eleM: number;
    nx: number;
    nz: number;
  }>;
  aprons?: Array<{ kind: 'taxiway' | 'apron'; pts: Array<[number, number]> }>;
  roads?: Array<{ cls: string; bridge: boolean; pts: Array<[number, number]> }>;
  forests?: Array<[number, number, number]>;
  urbanZones?: Array<[number, number, number, number, number]>;
}

interface LoadedWorldFeatureTile {
  key: string;
  tx: number;
  ty: number;
  zoom: number;
  group: THREE.Group;
  colliders: BuildingCollider[];
  airports: AirportFeature[];
  disposed: boolean;
}

export interface WorldObjectsManager {
  setActiveRunway: (
    runway: AirportRunwaySpawn,
    originLat: number,
    originLng: number,
    sampleGroundY: (x: number, z: number) => number,
  ) => void;
  updateAirfield: (aircraft: AircraftState, elapsed: number) => void;
  isOnRunwaySurface: (x: number, z: number) => boolean;
  syncAround: (
    lat: number,
    lng: number,
    originLat: number,
    originLng: number,
    sampleGroundY: (x: number, z: number) => number,
    sampleRawElev?: (x: number, z: number) => number | null,
    sampleSatelliteRgb?: (x: number, z: number) => [number, number, number] | null,
  ) => void;
  setNightFactor: (nightRatio: number) => void;
  getColliders: () => BuildingCollider[];
  getAirports: () => AirportFeature[];
  clear: () => void;
  dispose: () => void;
}

interface FacadePbrSuite {
  dayTex: THREE.CanvasTexture;
  emissiveTex: THREE.CanvasTexture;
  bumpTex: THREE.CanvasTexture;
  roughTex: THREE.CanvasTexture;
}

function createCurtainWallGlassTextures(): FacadePbrSuite {
  const w = 512;
  const h = 512;
  const dayCanvas = document.createElement('canvas');
  dayCanvas.width = w;
  dayCanvas.height = h;
  const dCtx = dayCanvas.getContext('2d');

  const emCanvas = document.createElement('canvas');
  emCanvas.width = w;
  emCanvas.height = h;
  const eCtx = emCanvas.getContext('2d');

  const bumpCanvas = document.createElement('canvas');
  bumpCanvas.width = w;
  bumpCanvas.height = h;
  const bCtx = bumpCanvas.getContext('2d');

  const roughCanvas = document.createElement('canvas');
  roughCanvas.width = w;
  roughCanvas.height = h;
  const rCtx = roughCanvas.getContext('2d');

  if (dCtx && eCtx && bCtx && rCtx) {
    dCtx.fillStyle = '#243244';
    dCtx.fillRect(0, 0, w, h);
    eCtx.fillStyle = '#000000';
    eCtx.fillRect(0, 0, w, h);
    bCtx.fillStyle = '#b0b0b0';
    bCtx.fillRect(0, 0, w, h);
    rCtx.fillStyle = '#909090';
    rCtx.fillRect(0, 0, w, h);

    for (let row = 0; row < 32; row++) {
      const y = row * 16;
      // Structural spandrel aluminum band
      dCtx.fillStyle = '#182230';
      dCtx.fillRect(0, y, w, 4);
      bCtx.fillStyle = '#d4d4d4';
      bCtx.fillRect(0, y, w, 4);
      rCtx.fillStyle = '#828282';
      rCtx.fillRect(0, y, w, 4);

      for (let col = 0; col < 16; col++) {
        const x = col * 32 + 2;
        const hash = Math.abs(Math.sin(row * 17.1 + col * 41.3));
        // Realistic glass reflection variation + subtle interior ceiling gradient
        const grad = dCtx.createLinearGradient(x, y + 4, x, y + 15);
        if (hash > 0.65) {
          grad.addColorStop(0, '#93c5fd');
          grad.addColorStop(1, '#3b5978');
        } else if (hash > 0.3) {
          grad.addColorStop(0, '#60a5fa');
          grad.addColorStop(1, '#1e3a5f');
        } else {
          grad.addColorStop(0, '#475569');
          grad.addColorStop(1, '#1e293b');
        }
        dCtx.fillStyle = grad;
        dCtx.fillRect(x, y + 4, 28, 11);

        // Window glass is smooth/glossy, mullions are matte/rough
        rCtx.fillStyle = '#1e1e1e';
        rCtx.fillRect(x, y + 4, 28, 11);
        bCtx.fillStyle = '#585858';
        bCtx.fillRect(x, y + 4, 28, 11);

        if (hash > 0.52) {
          eCtx.fillStyle = hash > 0.85 ? '#fef08a' : hash > 0.68 ? '#fed7aa' : '#bae6fd';
          eCtx.fillRect(x + 2, y + 5, 24, 9);
        }
      }
    }
  }

  const dayTex = new THREE.CanvasTexture(dayCanvas);
  dayTex.colorSpace = THREE.SRGBColorSpace;
  dayTex.wrapS = THREE.RepeatWrapping;
  dayTex.wrapT = THREE.RepeatWrapping;

  const emissiveTex = new THREE.CanvasTexture(emCanvas);
  emissiveTex.colorSpace = THREE.SRGBColorSpace;
  emissiveTex.wrapS = THREE.RepeatWrapping;
  emissiveTex.wrapT = THREE.RepeatWrapping;

  const bumpTex = new THREE.CanvasTexture(bumpCanvas);
  bumpTex.wrapS = THREE.RepeatWrapping;
  bumpTex.wrapT = THREE.RepeatWrapping;

  const roughTex = new THREE.CanvasTexture(roughCanvas);
  roughTex.wrapS = THREE.RepeatWrapping;
  roughTex.wrapT = THREE.RepeatWrapping;

  return { dayTex, emissiveTex, bumpTex, roughTex };
}

function createSingleStoryHouseTextures(): FacadePbrSuite {
  const w = 128;
  const h = 128;
  const dayCanvas = document.createElement('canvas');
  dayCanvas.width = w;
  dayCanvas.height = h;
  const dCtx = dayCanvas.getContext('2d');

  const emCanvas = document.createElement('canvas');
  emCanvas.width = w;
  emCanvas.height = h;
  const eCtx = emCanvas.getContext('2d');

  const bumpCanvas = document.createElement('canvas');
  bumpCanvas.width = w;
  bumpCanvas.height = h;
  const bCtx = bumpCanvas.getContext('2d');

  const roughCanvas = document.createElement('canvas');
  roughCanvas.width = w;
  roughCanvas.height = h;
  const rCtx = roughCanvas.getContext('2d');

  if (dCtx && eCtx && bCtx && rCtx) {
    // Realistic 1-story stucco/siding wall
    dCtx.fillStyle = '#ddd6cc';
    dCtx.fillRect(0, 0, w, h);
    eCtx.fillStyle = '#000000';
    eCtx.fillRect(0, 0, w, h);
    bCtx.fillStyle = '#9c9c9c';
    bCtx.fillRect(0, 0, w, h);
    rCtx.fillStyle = '#d4d4d4';
    rCtx.fillRect(0, 0, w, h);

    // Subtle stone/brick foundation skirt & roofline fascia
    dCtx.fillStyle = '#8b837b';
    dCtx.fillRect(0, h - 18, w, 18);
    dCtx.fillStyle = '#f8fafc';
    dCtx.fillRect(0, 0, w, 10);

    // Central entry door
    dCtx.fillStyle = '#5c4033';
    dCtx.fillRect(52, 52, 24, 58);
    bCtx.fillStyle = '#505050';
    bCtx.fillRect(52, 52, 24, 58);

    // Two flanking residential windows with frames
    for (const wx of [14, 90]) {
      dCtx.fillStyle = '#f8fafc';
      dCtx.fillRect(wx - 2, 34, 28, 34);
      dCtx.fillStyle = '#1e293b';
      dCtx.fillRect(wx, 36, 24, 30);
      bCtx.fillStyle = '#404040';
      bCtx.fillRect(wx, 36, 24, 30);
      rCtx.fillStyle = '#282828';
      rCtx.fillRect(wx, 36, 24, 30);

      eCtx.fillStyle = '#fef3c7';
      eCtx.fillRect(wx + 2, 38, 20, 26);
    }
  }

  const dayTex = new THREE.CanvasTexture(dayCanvas);
  dayTex.colorSpace = THREE.SRGBColorSpace;
  const emissiveTex = new THREE.CanvasTexture(emCanvas);
  emissiveTex.colorSpace = THREE.SRGBColorSpace;
  const bumpTex = new THREE.CanvasTexture(bumpCanvas);
  const roughTex = new THREE.CanvasTexture(roughCanvas);
  return { dayTex, emissiveTex, bumpTex, roughTex };
}

function createCommercialPrecastTextures(): FacadePbrSuite {
  const w = 512;
  const h = 512;
  const dayCanvas = document.createElement('canvas');
  dayCanvas.width = w;
  dayCanvas.height = h;
  const dCtx = dayCanvas.getContext('2d');

  const emCanvas = document.createElement('canvas');
  emCanvas.width = w;
  emCanvas.height = h;
  const eCtx = emCanvas.getContext('2d');

  const bumpCanvas = document.createElement('canvas');
  bumpCanvas.width = w;
  bumpCanvas.height = h;
  const bCtx = bumpCanvas.getContext('2d');

  const roughCanvas = document.createElement('canvas');
  roughCanvas.width = w;
  roughCanvas.height = h;
  const rCtx = roughCanvas.getContext('2d');

  if (dCtx && eCtx && bCtx && rCtx) {
    dCtx.fillStyle = '#9ca3af';
    dCtx.fillRect(0, 0, w, h);
    eCtx.fillStyle = '#000000';
    eCtx.fillRect(0, 0, w, h);
    bCtx.fillStyle = '#a8a8a8';
    bCtx.fillRect(0, 0, w, h);
    rCtx.fillStyle = '#c8c8c8';
    rCtx.fillRect(0, 0, w, h);

    for (let row = 0; row < 24; row++) {
      const y = row * 21.3;
      // Precast concrete spandrel band with subtle weathering
      dCtx.fillStyle = row % 2 === 0 ? '#94a3b8' : '#8591a0';
      dCtx.fillRect(0, y, w, 9);
      dCtx.fillStyle = '#64748b';
      dCtx.fillRect(0, y + 8, w, 2);

      for (let col = 0; col < 16; col++) {
        const x = col * 32 + 3;
        const hash = Math.abs(Math.sin(row * 29.7 + col * 13.1));
        dCtx.fillStyle = hash > 0.55 ? '#334155' : '#1e293b';
        dCtx.fillRect(x, y + 10, 26, 10);

        // Recessed dark window glass
        bCtx.fillStyle = '#484848';
        bCtx.fillRect(x, y + 10, 26, 10);
        rCtx.fillStyle = '#282828';
        rCtx.fillRect(x, y + 10, 26, 10);

        if (hash > 0.6) {
          eCtx.fillStyle = hash > 0.88 ? '#fef08a' : '#fed7aa';
          eCtx.fillRect(x + 1, y + 11, 24, 8);
        }
      }
    }
  }

  const dayTex = new THREE.CanvasTexture(dayCanvas);
  dayTex.colorSpace = THREE.SRGBColorSpace;
  dayTex.wrapS = THREE.RepeatWrapping;
  dayTex.wrapT = THREE.RepeatWrapping;

  const emissiveTex = new THREE.CanvasTexture(emCanvas);
  emissiveTex.colorSpace = THREE.SRGBColorSpace;
  emissiveTex.wrapS = THREE.RepeatWrapping;
  emissiveTex.wrapT = THREE.RepeatWrapping;

  const bumpTex = new THREE.CanvasTexture(bumpCanvas);
  bumpTex.wrapS = THREE.RepeatWrapping;
  bumpTex.wrapT = THREE.RepeatWrapping;

  const roughTex = new THREE.CanvasTexture(roughCanvas);
  roughTex.wrapS = THREE.RepeatWrapping;
  roughTex.wrapT = THREE.RepeatWrapping;

  return { dayTex, emissiveTex, bumpTex, roughTex };
}

function createResidentialMasonryTextures(): FacadePbrSuite {
  const w = 256;
  const h = 256;
  const dayCanvas = document.createElement('canvas');
  dayCanvas.width = w;
  dayCanvas.height = h;
  const dCtx = dayCanvas.getContext('2d');

  const emCanvas = document.createElement('canvas');
  emCanvas.width = w;
  emCanvas.height = h;
  const eCtx = emCanvas.getContext('2d');

  const bumpCanvas = document.createElement('canvas');
  bumpCanvas.width = w;
  bumpCanvas.height = h;
  const bCtx = bumpCanvas.getContext('2d');

  const roughCanvas = document.createElement('canvas');
  roughCanvas.width = w;
  roughCanvas.height = h;
  const rCtx = roughCanvas.getContext('2d');

  if (dCtx && eCtx && bCtx && rCtx) {
    dCtx.fillStyle = '#a89f96';
    dCtx.fillRect(0, 0, w, h);
    eCtx.fillStyle = '#000000';
    eCtx.fillRect(0, 0, w, h);
    bCtx.fillStyle = '#9e9e9e';
    bCtx.fillRect(0, 0, w, h);
    rCtx.fillStyle = '#d6d6d6';
    rCtx.fillRect(0, 0, w, h);

    for (let row = 0; row < 8; row++) {
      const y = row * 32 + 7;
      dCtx.fillStyle = '#78716c';
      dCtx.fillRect(0, row * 32, w, 3);
      for (let col = 0; col < 8; col++) {
        const x = col * 32 + 7;
        const hash = Math.abs(Math.sin(row * 19.3 + col * 31.7));
        // White/stone window trim
        dCtx.fillStyle = '#d6d3d1';
        dCtx.fillRect(x - 2, y - 2, 22, 22);
        dCtx.fillStyle = hash > 0.5 ? '#1e293b' : '#0f172a';
        dCtx.fillRect(x, y, 18, 18);

        bCtx.fillStyle = '#404040';
        bCtx.fillRect(x, y, 18, 18);
        rCtx.fillStyle = '#303030';
        rCtx.fillRect(x, y, 18, 18);

        if (hash > 0.62) {
          eCtx.fillStyle = hash > 0.85 ? '#fde68a' : '#fed7aa';
          eCtx.fillRect(x + 1, y + 1, 16, 16);
        }
      }
    }
  }

  const dayTex = new THREE.CanvasTexture(dayCanvas);
  dayTex.colorSpace = THREE.SRGBColorSpace;
  dayTex.wrapS = THREE.RepeatWrapping;
  dayTex.wrapT = THREE.RepeatWrapping;

  const emissiveTex = new THREE.CanvasTexture(emCanvas);
  emissiveTex.colorSpace = THREE.SRGBColorSpace;
  emissiveTex.wrapS = THREE.RepeatWrapping;
  emissiveTex.wrapT = THREE.RepeatWrapping;

  const bumpTex = new THREE.CanvasTexture(bumpCanvas);
  bumpTex.wrapS = THREE.RepeatWrapping;
  bumpTex.wrapT = THREE.RepeatWrapping;

  const roughTex = new THREE.CanvasTexture(roughCanvas);
  roughTex.wrapS = THREE.RepeatWrapping;
  roughTex.wrapT = THREE.RepeatWrapping;

  return { dayTex, emissiveTex, bumpTex, roughTex };
}

function createHelipadTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 128;
  c.height = 128;
  const ctx = c.getContext('2d');
  if (ctx) {
    ctx.fillStyle = '#334155';
    ctx.fillRect(0, 0, 128, 128);
    ctx.strokeStyle = '#fbbf24';
    ctx.lineWidth = 8;
    ctx.beginPath();
    ctx.arc(64, 64, 50, 0, Math.PI * 2);
    ctx.stroke();

    ctx.fillStyle = '#f8fafc';
    ctx.fillRect(42, 32, 11, 64);
    ctx.fillRect(75, 32, 11, 64);
    ctx.fillRect(42, 58, 44, 12);
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function createDetailedRunwayTexture(runwayLabel = '31L'): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 2048;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.fillStyle = '#1b2028';
    ctx.fillRect(0, 0, 512, 2048);

    for (let y = 0; y < 2048; y += 64) {
      ctx.fillStyle = y % 128 === 0 ? 'rgba(255,255,255,0.018)' : 'rgba(0,0,0,0.06)';
      ctx.fillRect(0, y, 512, 2);
      for (let x = 0; x < 512; x += 64) {
        const n = Math.sin(x * 0.13 + y * 0.07) * 0.03;
        ctx.fillStyle = n > 0 ? 'rgba(255,255,255,0.025)' : 'rgba(0,0,0,0.035)';
        ctx.fillRect(x, y, 64, 64);
      }
    }

    ctx.fillStyle = '#151920';
    ctx.fillRect(0, 0, 26, 2048);
    ctx.fillRect(486, 0, 26, 2048);

    ctx.fillStyle = '#e2e8f0';
    ctx.fillRect(30, 36, 10, 1976);
    ctx.fillRect(472, 36, 10, 1976);

    ctx.strokeStyle = '#f59e0b';
    ctx.lineWidth = 6;
    for (const baseY of [18, 2030]) {
      for (let k = -3; k <= 3; k++) {
        ctx.beginPath();
        ctx.moveTo(256 + k * 56, baseY);
        ctx.lineTo(256 + k * 56 + 24, baseY === 18 ? 36 : 2012);
        ctx.stroke();
      }
    }

    ctx.fillStyle = '#f8fafc';
    for (let k = 0; k < 8; k++) {
      const kx = 64 + k * 50;
      ctx.fillRect(kx, 48, 28, 96);
      ctx.fillRect(kx, 1904, 28, 96);
    }

    const numStr = runwayLabel.replace(/^RWY\s*/i, '');
    ctx.fillStyle = '#f8fafc';
    ctx.font = 'bold 64px sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText(numStr, 256, 1890);

    ctx.save();
    ctx.translate(256, 175);
    ctx.rotate(Math.PI);
    ctx.fillText(numStr, 0, 0);
    ctx.restore();

    ctx.fillRect(108, 340, 48, 120);
    ctx.fillRect(356, 340, 48, 120);
    ctx.fillRect(108, 1588, 48, 120);
    ctx.fillRect(356, 1588, 48, 120);

    const skidGrad = ctx.createLinearGradient(0, 1480, 0, 1860);
    skidGrad.addColorStop(0, 'rgba(7,9,13,0)');
    skidGrad.addColorStop(0.5, 'rgba(7,9,13,0.58)');
    skidGrad.addColorStop(1, 'rgba(7,9,13,0)');
    ctx.fillStyle = skidGrad;
    ctx.fillRect(170, 1480, 172, 380);
    ctx.fillRect(170, 200, 172, 380);

    ctx.fillStyle = '#f8fafc';
    for (let y = 240; y < 1800; y += 72) {
      ctx.fillRect(250, y, 12, 42);
    }
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  return tex;
}

export function createWorldObjectsManager(
  scene: THREE.Scene,
  isSoftwareGl: boolean,
): WorldObjectsManager {
  const root = new THREE.Group();
  scene.add(root);

  const glassTex = createCurtainWallGlassTextures();
  const precastTex = createCommercialPrecastTextures();
  const masonryTex = createResidentialMasonryTextures();
  const houseTex = createSingleStoryHouseTextures();
  const helipadTex = createHelipadTexture();
  const defaultRunwayTex = createDetailedRunwayTexture('31L');

  const skyscraperMat = new THREE.MeshStandardMaterial({
    map: glassTex.dayTex,
    emissiveMap: glassTex.emissiveTex,
    bumpMap: glassTex.bumpTex,
    bumpScale: 0.35,
    roughnessMap: glassTex.roughTex,
    emissive: new THREE.Color(0xffedd5),
    emissiveIntensity: 0.12,
    roughness: 0.42,
    metalness: 0.45,
    envMapIntensity: 0.48,
  });

  const midriseMat = new THREE.MeshStandardMaterial({
    map: precastTex.dayTex,
    emissiveMap: precastTex.emissiveTex,
    bumpMap: precastTex.bumpTex,
    bumpScale: 0.45,
    roughnessMap: precastTex.roughTex,
    emissive: new THREE.Color(0xfef3c7),
    emissiveIntensity: 0.1,
    roughness: 0.84,
    metalness: 0.05,
    envMapIntensity: 0.2,
  });

  const lowriseMat = new THREE.MeshStandardMaterial({
    map: masonryTex.dayTex,
    emissiveMap: masonryTex.emissiveTex,
    bumpMap: masonryTex.bumpTex,
    bumpScale: 0.4,
    roughnessMap: masonryTex.roughTex,
    emissive: new THREE.Color(0xfde68a),
    emissiveIntensity: 0.08,
    roughness: 0.9,
    metalness: 0.0,
    envMapIntensity: 0.12,
  });

  const houseMat = new THREE.MeshStandardMaterial({
    map: houseTex.dayTex,
    emissiveMap: houseTex.emissiveTex,
    bumpMap: houseTex.bumpTex,
    bumpScale: 0.3,
    roughnessMap: houseTex.roughTex,
    emissive: new THREE.Color(0xfef3c7),
    emissiveIntensity: 0.08,
    roughness: 0.92,
    metalness: 0.0,
    envMapIntensity: 0.1,
  });

  // Vertex-coloured material for buildings extruded from their true OSM footprint
  const footprintMat = new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.9,
    metalness: 0.0,
    envMapIntensity: 0.1,
  });

  const pitchedRoofMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    roughness: 0.9,
    metalness: 0.0,
    envMapIntensity: 0.1,
  });

  const roofMechanicalMat = new THREE.MeshStandardMaterial({
    color: 0x334155,
    roughness: 0.78,
    metalness: 0.25,
    envMapIntensity: 0.25,
  });

  const helipadMat = new THREE.MeshStandardMaterial({
    map: helipadTex,
    roughness: 0.9,
    metalness: 0.0,
    envMapIntensity: 0.08,
    polygonOffset: true,
    polygonOffsetFactor: -1,
  });

  const spireMat = new THREE.MeshStandardMaterial({
    color: 0xcbd5e1,
    roughness: 0.38,
    metalness: 0.65,
    envMapIntensity: 0.45,
  });

  const roofBeaconMat = new THREE.MeshBasicMaterial({ color: 0xef4444, toneMapped: false });

  // Natural 3D Forest / Tree Materials (zero studio reflection)
  const treeTrunkMat = new THREE.MeshStandardMaterial({
    color: 0x4a3525,
    roughness: 0.96,
    metalness: 0.0,
    envMapIntensity: 0.0,
  });
  const treeFoliageMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    roughness: 0.95,
    metalness: 0.0,
    envMapIntensity: 0.05,
  });

  // Roads, Bridges & Night Highway Lights (matte asphalt, zero metallic glow)
  const roadMat = new THREE.MeshStandardMaterial({
    color: 0x262c36,
    roughness: 0.95,
    metalness: 0.0,
    envMapIntensity: 0.0,
    polygonOffset: true,
    polygonOffsetFactor: -2,
  });
  const bridgeConcreteMat = new THREE.MeshStandardMaterial({
    color: 0x64748b,
    roughness: 0.9,
    metalness: 0.0,
    envMapIntensity: 0.08,
  });
  const streetLampMat = new THREE.MeshBasicMaterial({
    color: 0xfde68a,
    transparent: true,
    opacity: 0.12,
    toneMapped: false,
  });

  const runwayMat = new THREE.MeshStandardMaterial({
    map: defaultRunwayTex,
    roughness: 0.94,
    metalness: 0.0,
    envMapIntensity: 0.0,
    polygonOffset: true,
    polygonOffsetFactor: -2,
  });
  const taxiApronMat = new THREE.MeshStandardMaterial({
    color: 0x272e39,
    roughness: 0.95,
    metalness: 0.0,
    envMapIntensity: 0.0,
    polygonOffset: true,
    polygonOffsetFactor: -1,
  });

  // Shared Reusable Unit Geometries (never disposed per tile)
  const unitBoxGeo = new THREE.BoxGeometry(1, 1, 1);
  const unitRoofGeo = new THREE.ConeGeometry(0.71, 1, 4);
  unitRoofGeo.rotateY(Math.PI / 4);
  const unitSpireGeo = new THREE.CylinderGeometry(0.18, 0.7, 1, 6);
  const helipadDiskGeo = new THREE.CircleGeometry(7.5, 16);
  helipadDiskGeo.rotateX(-Math.PI / 2);
  const beaconGeo = new THREE.SphereGeometry(2.3, 6, 6);
  const treeTrunkGeo = new THREE.CylinderGeometry(0.42, 0.72, 1, 6);
  const treeCrownLowerGeo = new THREE.ConeGeometry(2.8, 1, 7);
  const treeCrownUpperGeo = new THREE.ConeGeometry(2.1, 1, 7);
  const streetLampGeo = new THREE.SphereGeometry(1.1, 5, 5);

  const sharedGeometries = new Set<THREE.BufferGeometry>([
    unitBoxGeo,
    unitRoofGeo,
    unitSpireGeo,
    helipadDiskGeo,
    beaconGeo,
    treeTrunkGeo,
    treeCrownLowerGeo,
    treeCrownUpperGeo,
    streetLampGeo,
  ]);

  // Active Spawn Airfield 3D Complex
  const spawnAirfieldGroup = new THREE.Group();
  scene.add(spawnAirfieldGroup);
  let activeRunwayOrigin: {
    x: number;
    z: number;
    groundY: number;
    headingRad: number;
    lengthM: number;
    widthM: number;
  } | null = null;
  let activeRunwayTex: THREE.CanvasTexture | null = null;
  const papiMats: THREE.MeshBasicMaterial[] = [];
  const approachStrobeMats: THREE.MeshBasicMaterial[] = [];
  let towerRadarPivot: THREE.Group | null = null;
  let towerBeaconPivot: THREE.Group | null = null;
  let windsockMesh: THREE.Mesh | null = null;

  const iconicLandmarks = createIconicLandmarksManager(
    scene,
    skyscraperMat,
    pitchedRoofMat,
    spireMat,
    roofMechanicalMat,
    roofBeaconMat,
    isSoftwareGl,
  );

  const buildingTiles = new Map<string, LoadedWorldFeatureTile>();
  const runwayTiles = new Map<string, LoadedWorldFeatureTile>();

  let flatColliders: BuildingCollider[] = [];
  let flatAirports: AirportFeature[] = [];

  const rebuildFlatCaches = () => {
    const nextCols: BuildingCollider[] = [...iconicLandmarks.getColliders()];
    for (const t of buildingTiles.values()) {
      for (const c of t.colliders) nextCols.push(c);
    }
    flatColliders = nextCols;

    const nextAirports: AirportFeature[] = [];
    for (const t of runwayTiles.values()) {
      for (const a of t.airports) nextAirports.push(a);
    }
    flatAirports = nextAirports;
  };

  const clearSpawnAirfield = () => {
    while (spawnAirfieldGroup.children.length > 0) {
      const child = spawnAirfieldGroup.children[0];
      spawnAirfieldGroup.remove(child);
      child.traverse((obj) => {
        if (obj instanceof THREE.Mesh || obj instanceof THREE.InstancedMesh) {
          if (!sharedGeometries.has(obj.geometry)) obj.geometry.dispose();
          if (Array.isArray(obj.material)) obj.material.forEach((m) => m.dispose());
          else if (
            obj.material !== roofMechanicalMat &&
            obj.material !== skyscraperMat &&
            obj.material !== spireMat &&
            obj.material !== treeTrunkMat &&
            obj.material !== treeFoliageMat
          ) {
            obj.material.dispose();
          }
        }
      });
    }
    if (activeRunwayTex) {
      activeRunwayTex.dispose();
      activeRunwayTex = null;
    }
    papiMats.length = 0;
    approachStrobeMats.length = 0;
    towerRadarPivot = null;
    towerBeaconPivot = null;
    windsockMesh = null;
  };

  const setActiveRunway = (
    runway: AirportRunwaySpawn,
    originLat: number,
    originLng: number,
    sampleGroundY: (x: number, z: number) => number,
  ) => {
    clearSpawnAirfield();

    const { x: threshX, z: threshZ } = latLngToLocalMeters(
      runway.lat,
      runway.lng,
      originLat,
      originLng,
    );
    const headingRad = (runway.headingDeg * Math.PI) / 180;
    const fwdX = Math.sin(headingRad);
    const fwdZ = -Math.cos(headingRad);

    const midX = threshX + fwdX * (runway.lengthM * 0.5);
    const midZ = threshZ + fwdZ * (runway.lengthM * 0.5);
    const groundY = sampleGroundY(threshX, threshZ);

    activeRunwayOrigin = {
      x: threshX,
      z: threshZ,
      groundY,
      headingRad,
      lengthM: runway.lengthM,
      widthM: runway.widthM,
    };

    const padGroup = new THREE.Group();
    padGroup.position.set(midX, groundY + 0.35, midZ);
    padGroup.rotation.y = -headingRad;
    spawnAirfieldGroup.add(padGroup);

    // 1. Main High-Detail Runway Strip (matte grooved asphalt, zero metallic glow)
    activeRunwayTex = createDetailedRunwayTexture(runway.runwayId);
    const padMat = new THREE.MeshStandardMaterial({
      map: activeRunwayTex,
      roughness: 0.94,
      metalness: 0.0,
      envMapIntensity: 0.0,
      polygonOffset: true,
      polygonOffsetFactor: -3,
    });
    const padGeo = new THREE.PlaneGeometry(runway.widthM, runway.lengthM);
    padGeo.rotateX(-Math.PI / 2);
    const padMesh = new THREE.Mesh(padGeo, padMat);
    padMesh.receiveShadow = !isSoftwareGl;
    padGroup.add(padMesh);

    // 2. Parallel Taxiway, Holding Bays & Concrete Terminal Apron
    const taxiMat = new THREE.MeshStandardMaterial({
      color: 0x1f2631,
      roughness: 0.95,
      metalness: 0.0,
      envMapIntensity: 0.0,
      polygonOffset: true,
      polygonOffsetFactor: -2,
    });
    const apronMat = new THREE.MeshStandardMaterial({
      color: 0x333c4a,
      roughness: 0.93,
      metalness: 0.0,
      envMapIntensity: 0.04,
      polygonOffset: true,
      polygonOffsetFactor: -2,
    });
    const sideOffset = runway.widthM * 0.5 + 88;
    const taxiGeo = new THREE.PlaneGeometry(24, runway.lengthM * 0.9);
    taxiGeo.rotateX(-Math.PI / 2);
    const taxiMesh = new THREE.Mesh(taxiGeo, taxiMat);
    taxiMesh.position.set(sideOffset, -0.05, 0);
    taxiMesh.receiveShadow = !isSoftwareGl;
    padGroup.add(taxiMesh);

    const apronPadGeo = new THREE.PlaneGeometry(140, Math.min(480, runway.lengthM * 0.34));
    apronPadGeo.rotateX(-Math.PI / 2);
    const apronPad = new THREE.Mesh(apronPadGeo, apronMat);
    apronPad.position.set(sideOffset + 76, -0.06, -runway.lengthM * 0.05);
    apronPad.receiveShadow = !isSoftwareGl;
    padGroup.add(apronPad);

    // Taxiway connector fillets + blue taxiway edge lights
    const connGeo = new THREE.PlaneGeometry(90, 22);
    connGeo.rotateX(-Math.PI / 2);
    for (const cz of [-runway.lengthM * 0.38, -runway.lengthM * 0.14, runway.lengthM * 0.14, runway.lengthM * 0.38]) {
      const conn = new THREE.Mesh(connGeo, taxiMat);
      conn.position.set(runway.widthM * 0.5 + 45, -0.04, cz);
      padGroup.add(conn);
    }

    // 3. Detailed Control Tower with Rotating ASR Radar & Airport Beacon
    const towerBaseMat = new THREE.MeshStandardMaterial({ color: 0x64748b, roughness: 0.65 });
    const towerX = sideOffset + 165;
    const towerZ = -runway.lengthM * 0.16;

    const towerShaft = new THREE.Mesh(new THREE.CylinderGeometry(4.8, 7.2, 44, 8), towerBaseMat);
    towerShaft.position.set(towerX, 22, towerZ);
    towerShaft.castShadow = !isSoftwareGl;
    padGroup.add(towerShaft);

    const towerCabMat = new THREE.MeshPhysicalMaterial({
      color: 0x38bdf8,
      roughness: 0.12,
      metalness: 0.72,
      emissive: 0x0ea5e9,
      emissiveIntensity: 0.25,
    });
    const towerCab = new THREE.Mesh(new THREE.CylinderGeometry(10.2, 7.6, 8.2, 8), towerCabMat);
    towerCab.position.set(towerX, 47.5, towerZ);
    padGroup.add(towerCab);

    const towerCap = new THREE.Mesh(new THREE.CylinderGeometry(3.2, 11.2, 3.4, 8), roofMechanicalMat);
    towerCap.position.set(towerX, 53.0, towerZ);
    padGroup.add(towerCap);

    // Rotating Radar Dish on Control Tower Roof
    towerRadarPivot = new THREE.Group();
    towerRadarPivot.position.set(towerX - 3.5, 56.2, towerZ);
    const radarBar = new THREE.Mesh(new THREE.BoxGeometry(7.2, 1.8, 0.8), spireMat);
    towerRadarPivot.add(radarBar);
    padGroup.add(towerRadarPivot);

    // Rotating Green/White Aerodrome Beacon
    towerBeaconPivot = new THREE.Group();
    towerBeaconPivot.position.set(towerX + 3.5, 57.5, towerZ);
    const greenLens = new THREE.Mesh(
      new THREE.SphereGeometry(0.95, 8, 8),
      new THREE.MeshBasicMaterial({ color: 0x10b981 }),
    );
    greenLens.position.z = 1.2;
    const whiteLens = new THREE.Mesh(
      new THREE.SphereGeometry(0.95, 8, 8),
      new THREE.MeshBasicMaterial({ color: 0xf8fafc }),
    );
    whiteLens.position.z = -1.2;
    towerBeaconPivot.add(greenLens, whiteLens);
    padGroup.add(towerBeaconPivot);

    // 4. Glass Passenger Terminal Concourse + Articulated Jetway Bridges
    const termX = sideOffset + 158;
    const termZ = runway.lengthM * 0.04;
    const terminalMain = new THREE.Mesh(new THREE.BoxGeometry(52, 19, 210), skyscraperMat);
    terminalMain.position.set(termX, 9.5, termZ);
    terminalMain.castShadow = !isSoftwareGl;
    padGroup.add(terminalMain);

    const termRoof = new THREE.Mesh(
      new THREE.CylinderGeometry(30, 30, 216, 12, 1, false, -Math.PI * 0.35, Math.PI * 0.7).rotateX(
        Math.PI / 2,
      ),
      spireMat,
    );
    termRoof.scale.set(1.0, 0.25, 1.0);
    termRoof.position.set(termX, 17.5, termZ);
    padGroup.add(termRoof);

    // 4 Jetway Passenger Bridges extending onto apron
    const jetwayMat = new THREE.MeshStandardMaterial({ color: 0xe2e8f0, roughness: 0.45, metalness: 0.3 });
    for (let j = 0; j < 4; j++) {
      const jz = termZ - 72 + j * 48;
      const bridge = new THREE.Mesh(new THREE.BoxGeometry(28, 3.6, 4.2), jetwayMat);
      bridge.position.set(termX - 38, 6.2, jz);
      padGroup.add(bridge);
      const rotunda = new THREE.Mesh(new THREE.CylinderGeometry(3.2, 3.2, 6.5, 10), towerBaseMat);
      rotunda.position.set(termX - 25, 3.25, jz);
      padGroup.add(rotunda);
    }

    // 5. Vaulted Barrel-Arch Aircraft Hangars + Aviation Fuel Tank Farm
    const hangarMat = new THREE.MeshStandardMaterial({
      color: 0x334155,
      roughness: 0.55,
      metalness: 0.42,
    });
    const hangarArchGeo = new THREE.CylinderGeometry(24, 24, 58, 12, 1, false, 0, Math.PI).rotateZ(
      Math.PI / 2,
    );
    for (let h = 0; h < 3; h++) {
      const hz = -runway.lengthM * 0.34 + h * 76;
      const hx = sideOffset + 152;
      const hangarBase = new THREE.Mesh(new THREE.BoxGeometry(46, 10, 58), hangarMat);
      hangarBase.position.set(hx, 5, hz);
      hangarBase.castShadow = !isSoftwareGl;
      padGroup.add(hangarBase);

      const arch = new THREE.Mesh(hangarArchGeo, spireMat);
      arch.scale.set(1, 0.45, 0.96);
      arch.position.set(hx, 10, hz);
      arch.castShadow = !isSoftwareGl;
      padGroup.add(arch);
    }

    // White cylindrical fuel storage tanks
    const fuelTankMat = new THREE.MeshStandardMaterial({ color: 0xf1f5f9, roughness: 0.35, metalness: 0.3 });
    for (let t = 0; t < 3; t++) {
      const tank = new THREE.Mesh(new THREE.CylinderGeometry(9, 9, 13, 14), fuelTankMat);
      tank.position.set(sideOffset + 175, 6.5, runway.lengthM * 0.24 + t * 24);
      tank.castShadow = !isSoftwareGl;
      padGroup.add(tank);
    }

    // 6. Parked Static Airliners on Terminal Apron (adds unmistakable airport scale!)
    const parkedFuselageMat = new THREE.MeshStandardMaterial({ color: 0xf8fafc, roughness: 0.3, metalness: 0.28 });
    const parkedTailMat = new THREE.MeshStandardMaterial({ color: 0x1d4ed8, roughness: 0.38, metalness: 0.22 });
    for (let p = 0; p < 3; p++) {
      const pz = termZ - 72 + p * 72;
      const px = termX - 66;
      const pGroup = new THREE.Group();
      pGroup.position.set(px, 3.6, pz);
      pGroup.rotation.y = Math.PI / 2;

      const pFuse = new THREE.Mesh(
        new THREE.CapsuleGeometry(1.9, 26, 6, 12).rotateX(Math.PI / 2),
        parkedFuselageMat,
      );
      pGroup.add(pFuse);
      const pWing = new THREE.Mesh(new THREE.BoxGeometry(32, 0.4, 5.2), jetwayMat);
      pWing.position.set(0, -0.5, 1);
      pGroup.add(pWing);
      const pTail = new THREE.Mesh(new THREE.BoxGeometry(0.4, 6.4, 4.8), parkedTailMat);
      pTail.position.set(0, 3.2, 13);
      pGroup.add(pTail);
      const pHStab = new THREE.Mesh(new THREE.BoxGeometry(11, 0.3, 2.4), jetwayMat);
      pHStab.position.set(0, 0.6, 13.5);
      pGroup.add(pHStab);
      padGroup.add(pGroup);
    }

    // 7. Animated Windsock on Pole beside Threshold
    const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.22, 9, 8), spireMat);
    pole.position.set(-runway.widthM * 0.5 - 24, 4.5, runway.lengthM * 0.42);
    padGroup.add(pole);

    const sockGeo = new THREE.ConeGeometry(0.65, 3.8, 10, 1, true);
    sockGeo.rotateZ(Math.PI / 2);
    sockGeo.translate(1.9, 0, 0);
    windsockMesh = new THREE.Mesh(
      sockGeo,
      new THREE.MeshStandardMaterial({ color: 0xf97316, roughness: 0.7, side: THREE.DoubleSide }),
    );
    windsockMesh.position.set(-runway.widthM * 0.5 - 24, 8.7, runway.lengthM * 0.42);
    padGroup.add(windsockMesh);

    // 8. Runway Distance-Remaining Marker Signs (1, 2, 3, 4...)
    const signMat = new THREE.MeshStandardMaterial({ color: 0x0f172a, roughness: 0.6 });
    for (let s = 1; s <= 4; s++) {
      const sz = -runway.lengthM * 0.5 + (s / 5) * runway.lengthM;
      const sign = new THREE.Mesh(new THREE.BoxGeometry(0.6, 1.8, 2.6), signMat);
      sign.position.set(-runway.widthM * 0.5 - 12, 0.9, sz);
      padGroup.add(sign);
    }

    // 9. Runway Edge Lights (left & right rails) + Taxiway Blue Edge Lights + Threshold Bars
    const edgeCountPerSide = 28;
    const lightGeo = new THREE.SphereGeometry(0.65, 6, 6);
    const edgeLightMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(1.4, 1.32, 1.05), toneMapped: false });
    const edgeLights = new THREE.InstancedMesh(lightGeo, edgeLightMat, edgeCountPerSide * 2);
    const dummy = new THREE.Object3D();
    let idx = 0;
    for (let i = 0; i < edgeCountPerSide; i++) {
      const lz = -runway.lengthM * 0.48 + (i / (edgeCountPerSide - 1)) * (runway.lengthM * 0.96);
      for (const lx of [-runway.widthM * 0.52, runway.widthM * 0.52]) {
        dummy.position.set(lx, 0.45, lz);
        dummy.scale.set(1, 1, 1);
        dummy.updateMatrix();
        edgeLights.setMatrixAt(idx++, dummy.matrix);
      }
    }
    edgeLights.instanceMatrix.needsUpdate = true;
    padGroup.add(edgeLights);

    const blueTaxiMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(0.35, 1.05, 1.55), toneMapped: false });
    const taxiLights = new THREE.InstancedMesh(lightGeo, blueTaxiMat, 40);
    for (let i = 0; i < 20; i++) {
      const lz = -runway.lengthM * 0.44 + (i / 19) * (runway.lengthM * 0.88);
      dummy.position.set(sideOffset - 12.5, 0.4, lz);
      dummy.updateMatrix();
      taxiLights.setMatrixAt(i * 2, dummy.matrix);
      dummy.position.set(sideOffset + 12.5, 0.4, lz);
      dummy.updateMatrix();
      taxiLights.setMatrixAt(i * 2 + 1, dummy.matrix);
    }
    taxiLights.instanceMatrix.needsUpdate = true;
    padGroup.add(taxiLights);

    const threshMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(0.3, 1.4, 0.85), toneMapped: false });
    const endMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(1.5, 0.3, 0.3), toneMapped: false });
    for (let k = -4; k <= 4; k++) {
      const tl = new THREE.Mesh(lightGeo, threshMat);
      tl.position.set(k * (runway.widthM * 0.1), 0.45, runway.lengthM * 0.495);
      padGroup.add(tl);

      const el = new THREE.Mesh(lightGeo, endMat);
      el.position.set(k * (runway.widthM * 0.1), 0.45, -runway.lengthM * 0.495);
      padGroup.add(el);
    }

    // 4-Box PAPI Glideslope Lights inside Dark Visor Housings
    const papiBoxGeo = new THREE.SphereGeometry(1.15, 8, 8);
    const housingGeo = new THREE.BoxGeometry(3.6, 1.8, 2.2);
    for (let p = 0; p < 4; p++) {
      const px = -runway.widthM * 0.5 - 12 - p * 5.5;
      const pz = runway.lengthM * 0.34;
      const housing = new THREE.Mesh(housingGeo, roofMechanicalMat);
      housing.position.set(px, 0.9, pz);
      padGroup.add(housing);

      const pm = new THREE.MeshBasicMaterial({ color: p < 2 ? 0xffffff : 0xef4444, toneMapped: false });
      papiMats.push(pm);
      const pmMesh = new THREE.Mesh(papiBoxGeo, pm);
      pmMesh.position.set(px, 1.25, pz + 0.8);
      padGroup.add(pmMesh);
    }

    // Sequenced Flashing Approach Strobes (ALSF)
    const strobeGeo = new THREE.SphereGeometry(1.0, 6, 6);
    for (let s = 0; s < 8; s++) {
      const sm = new THREE.MeshBasicMaterial({ color: 0xe2e8f0, toneMapped: false });
      approachStrobeMats.push(sm);
      const st = new THREE.Mesh(strobeGeo, sm);
      st.position.set(0, 0.7, runway.lengthM * 0.5 + 65 + s * 75);
      padGroup.add(st);
    }
  };

  const updateAirfield = (aircraft: AircraftState, elapsed: number) => {
    // Pulse building obstruction beacons subtly in sync (HDR crimson glow)
    const beaconPulse = Math.sin(elapsed * 2.6) > 0.35;
    if (beaconPulse) {
      roofBeaconMat.color.setRGB(1.6, 0.25, 0.25);
    } else {
      roofBeaconMat.color.setHex(0x450a0a);
    }

    if (!activeRunwayOrigin) return;

    if (towerRadarPivot) {
      towerRadarPivot.rotation.y = elapsed * 1.35;
    }
    if (towerBeaconPivot) {
      towerBeaconPivot.rotation.y = elapsed * 2.8;
    }
    if (windsockMesh) {
      windsockMesh.rotation.y = Math.sin(elapsed * 2.4) * 0.16;
      windsockMesh.rotation.z = Math.cos(elapsed * 3.7) * 0.08 - 0.12;
    }

    const activeStrobe = 7 - (Math.floor(elapsed * 10) % 8);
    for (let i = 0; i < approachStrobeMats.length; i++) {
      if (i === activeStrobe) {
        approachStrobeMats[i].color.setRGB(1.85, 1.9, 2.0);
      } else {
        approachStrobeMats[i].color.setHex(0x1e293b);
      }
    }

    if (papiMats.length === 4) {
      const aimOffset = activeRunwayOrigin.lengthM * 0.16;
      const aimX = activeRunwayOrigin.x + Math.sin(activeRunwayOrigin.headingRad) * aimOffset;
      const aimZ = activeRunwayOrigin.z - Math.cos(activeRunwayOrigin.headingRad) * aimOffset;
      const horizDist = Math.max(40, Math.hypot(aircraft.x - aimX, aircraft.z - aimZ));
      const heightAboveRunway = Math.max(0, aircraft.y - activeRunwayOrigin.groundY);
      const slopeDeg = (Math.atan2(heightAboveRunway, horizDist) * 180) / Math.PI;

      const thresholds = [3.5, 3.17, 2.83, 2.5];
      for (let i = 0; i < 4; i++) {
        if (slopeDeg >= thresholds[i]) {
          papiMats[i].color.setRGB(1.5, 1.48, 1.4);
        } else {
          papiMats[i].color.setRGB(1.6, 0.25, 0.25);
        }
      }
    }
  };

  const isOnRunwaySurface = (x: number, z: number): boolean => {
    if (!activeRunwayOrigin) return false;
    const dx = x - activeRunwayOrigin.x;
    const dz = z - activeRunwayOrigin.z;
    const fwdX = Math.sin(activeRunwayOrigin.headingRad);
    const fwdZ = -Math.cos(activeRunwayOrigin.headingRad);
    const rightX = Math.cos(activeRunwayOrigin.headingRad);
    const rightZ = Math.sin(activeRunwayOrigin.headingRad);

    const along = dx * fwdX + dz * fwdZ;
    const lateral = dx * rightX + dz * rightZ;
    return (
      along >= -60 &&
      along <= activeRunwayOrigin.lengthM + 60 &&
      Math.abs(lateral) <= activeRunwayOrigin.widthM * 0.65
    );
  };

  const loadZ14BuildingTile = (
    tx: number,
    ty: number,
    originLat: number,
    originLng: number,
    sampleGroundY: (x: number, z: number) => number,
    sampleRawElev?: (x: number, z: number) => number | null,
    sampleSatelliteRgb?: (x: number, z: number) => [number, number, number] | null,
  ) => {
    const zoom = 14;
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

    const existing = buildingTiles.get(key);
    if (existing) {
      const dx = centerX - existing.group.position.x;
      const dz = centerZ - existing.group.position.z;
      if (Math.abs(dx) > 0.1 || Math.abs(dz) > 0.1) {
        existing.group.position.set(centerX, 0, centerZ);
        for (const c of existing.colliders) {
          c.minX += dx;
          c.maxX += dx;
          c.minZ += dz;
          c.maxZ += dz;
        }
        rebuildFlatCaches();
      }
      return;
    }

    const group = new THREE.Group();
    group.position.set(centerX, 0, centerZ);
    root.add(group);

    const entry: LoadedWorldFeatureTile = {
      key,
      tx: wrappedX,
      ty,
      zoom,
      group,
      colliders: [],
      airports: [],
      disposed: false,
    };
    buildingTiles.set(key, entry);

    fetch(`/api/world/features/${zoom}/${wrappedX}/${ty}`)
      .then((r) => (r.ok ? (r.json() as Promise<FeatureTilePayload>) : null))
      .then((data) => {
        if (entry.disposed || !data) return;

        const maxBuildings = isSoftwareGl ? 180 : 1500;
        const baseList = (data.buildings || []).slice(0, maxBuildings);
        const list = [...baseList];

        // Satellite-verified urban infill: populate realistic 3D structures where OSM landuse is marked
        // residential/commercial/industrial but individual building footprints were unmapped globally
        const urbanZones = data.urbanZones || [];
        if (urbanZones.length > 0 && list.length < maxBuildings) {
          const stepNorm = 46 / Math.max(400, tileSizeM);
          for (let zIdx = 0; zIdx < urbanZones.length && list.length < maxBuildings; zIdx++) {
            const [zcx, zcz, zHalfW, zHalfD, kindIdx] = urbanZones[zIdx];
            // Count existing OSM footprints inside this landuse block
            let existingInside = 0;
            for (const b of baseList) {
              if (Math.abs(b.cx - zcx) <= zHalfW && Math.abs(b.cz - zcz) <= zHalfD) {
                existingInside++;
                if (existingInside >= 14) break;
              }
            }
            if (existingInside >= 14) continue;

            const xMin = Math.max(0.03, zcx - zHalfW);
            const xMax = Math.min(0.97, zcx + zHalfW);
            const zMin = Math.max(0.03, zcz - zHalfD);
            const zMax = Math.min(0.97, zcz + zHalfD);

            for (let nz = zMin; nz <= zMax && list.length < maxBuildings; nz += stepNorm) {
              for (let nx = xMin; nx <= xMax && list.length < maxBuildings; nx += stepNorm) {
                const seed = Math.abs(Math.sin(nx * 197.3 + nz * 313.7 + zIdx * 17.1));
                if (seed < 0.24) continue; // Street / yard spacing

                const jx = nx + (Math.sin(nx * 91.1 + nz * 47.3) * 0.28) * stepNorm;
                const jz = nz + (Math.cos(nx * 63.7 + nz * 83.9) * 0.28) * stepNorm;
                const lx = (jx - 0.5) * tileSizeM;
                const lz = (jz - 0.5) * tileSizeM;
                const wx = centerX + lx;
                const wz = centerZ + lz;
                if (isOnRunwaySurface(wx, wz) || iconicLandmarks.isWithinExclusionZone(wx, wz)) continue;

                if (sampleRawElev) {
                  const rawE = sampleRawElev(wx, wz);
                  if (rawE !== null && rawE <= 1.2) continue;
                }

                if (sampleSatelliteRgb) {
                  const sat = sampleSatelliteRgb(wx, wz);
                  if (sat) {
                    const [sr, sg, sb] = sat;
                    const isWater = sb > sr + 10;
                    const isDeepForest = sg > sr + 15 && sg > sb + 12;
                    if (isWater || isDeepForest) continue;
                  }
                }

                const hM =
                  kindIdx === 1
                    ? Math.round(10 + seed * 18) // Commercial / retail mid-rise
                    : kindIdx === 2
                      ? Math.round(6 + seed * 8) // Industrial warehouse
                      : Math.round(4 + seed * 5.5); // Residential 1-2 story house
                const footW = kindIdx === 2 ? 22 + seed * 14 : kindIdx === 1 ? 16 + seed * 10 : 10 + seed * 6;
                const footD = kindIdx === 2 ? 18 + seed * 12 : kindIdx === 1 ? 14 + seed * 8 : 9 + seed * 5;

                list.push({
                  cx: jx,
                  cz: jz,
                  halfW: (footW * 0.5) / tileSizeM,
                  halfD: (footD * 0.5) / tileSizeM,
                  angleRad: ((seed * 3.14) % 1.57) - 0.78,
                  heightM: hM,
                  minHeightM: 0,
                  color: '',
                });
              }
            }
          }
        }

        const skyList: typeof list = [];
        const midList: typeof list = [];
        const lowList: typeof list = [];
        const houseList: typeof list = [];
        const polyLandmarks: typeof list = [];
        const footprintList: typeof list = [];

        for (const b of list) {
          const hM = Math.max(3.4, b.heightM - b.minHeightM);
          if (b.poly && b.poly.length >= 3 && hM >= 22 && polyLandmarks.length < (isSoftwareGl ? 10 : 32)) {
            polyLandmarks.push(b);
          } else if (b.poly && b.poly.length >= 3 && hM < 55 && !isSoftwareGl) {
            // Everything else with a mapped outline is built from its real shape
            footprintList.push(b);
          } else if (hM >= 55) {
            skyList.push(b);
          } else if (hM >= 18) {
            midList.push(b);
          } else if (hM >= 8.5) {
            lowList.push(b);
          } else {
            houseList.push(b);
          }
        }

        const dummy = new THREE.Object3D();
        const tint = new THREE.Color();
        const roofBeaconPositions: Array<[number, number, number]> = [];
        const penthousePositions: Array<[number, number, number, number, number]> = [];
        const spirePositions: Array<[number, number, number, number]> = [];
        const helipadPositions: Array<[number, number, number]> = [];
        const pitchedRoofList: Array<{ lx: number; py: number; lz: number; wM: number; dM: number; angle: number; idx: number }> = [];

        // 1. Extrude Exact OSM Footprint Polygons for Landmarks & Distinctive Urban Blocks
        for (let i = 0; i < polyLandmarks.length; i++) {
          const b = polyLandmarks[i];
          const lx = (b.cx - 0.5) * tileSizeM;
          const lz = (b.cz - 0.5) * tileSizeM;
          const wx = centerX + lx;
          const wz = centerZ + lz;
          if (isOnRunwaySurface(wx, wz) || iconicLandmarks.isWithinExclusionZone(wx, wz)) continue;

          const groundY = sampleGroundY(wx, wz);
          const hM = Math.max(10, b.heightM - b.minHeightM);
          const baseY = groundY + b.minHeightM;

          const shape = new THREE.Shape();
          b.poly!.forEach(([px, pz], idx) => {
            const vx = (px - 0.5) * tileSizeM - lx;
            const vz = -((pz - 0.5) * tileSizeM - lz);
            if (idx === 0) shape.moveTo(vx, vz);
            else shape.lineTo(vx, vz);
          });
          shape.closePath();

          // Stepped architectural crown for skyscrapers >= 72m
          const hasSetback = hM >= 72;
          const lowerH = hasSetback ? hM * 0.78 : hM;

          const extGeo = new THREE.ExtrudeGeometry(shape, {
            depth: lowerH,
            bevelEnabled: false,
          });
          extGeo.rotateX(-Math.PI / 2);

          const mesh = new THREE.Mesh(extGeo, hM >= 50 ? skyscraperMat : midriseMat);
          mesh.position.set(lx, baseY, lz);
          mesh.castShadow = !isSoftwareGl;
          mesh.receiveShadow = !isSoftwareGl;
          group.add(mesh);

          if (hasSetback) {
            const crownGeo = new THREE.ExtrudeGeometry(shape, {
              depth: hM * 0.22,
              bevelEnabled: false,
            });
            crownGeo.rotateX(-Math.PI / 2);
            crownGeo.scale(0.68, 1, 0.68);
            const crownMesh = new THREE.Mesh(crownGeo, skyscraperMat);
            crownMesh.position.set(lx, baseY + lowerH, lz);
            crownMesh.castShadow = !isSoftwareGl;
            group.add(crownMesh);
          }

          const wM = Math.max(6, b.halfW * 2 * tileSizeM);
          const dM = Math.max(6, b.halfD * 2 * tileSizeM);
          if (hM >= 80) {
            const spireH = 14 + (i % 12);
            spirePositions.push([lx, baseY + hM, lz, spireH]);
            roofBeaconPositions.push([lx, baseY + hM + spireH + 0.6, lz]);
          }
          if (hM >= 100 && Math.min(wM, dM) >= 22) {
            helipadPositions.push([lx, baseY + hM + 0.25, lz]);
          } else if (hM >= 45) {
            penthousePositions.push([lx, baseY + hM, lz, wM * 0.42, dM * 0.42]);
          }

          entry.colliders.push({
            id: `${key}:poly:${i}`,
            minX: wx - wM * 0.5,
            maxX: wx + wM * 0.5,
            minZ: wz - dM * 0.5,
            maxZ: wz + dM * 0.5,
            baseY,
            topY: baseY + hM,
          });
        }

        // 2. Instanced Architectural Building Tiers (True 1:1 Ratios: Skyscrapers, Midrises, Apartments, 1-Story Houses)
        const setbackCrowns: Array<{ lx: number; py: number; lz: number; wM: number; dM: number; hM: number; angle: number }> = [];

        const populateTier = (
          items: typeof list,
          mat: THREE.MeshStandardMaterial,
          tierTag: string,
          castShadows: boolean,
        ) => {
          if (items.length === 0) return;
          const inst = new THREE.InstancedMesh(unitBoxGeo, mat, items.length);
          inst.frustumCulled = false;
          inst.castShadow = castShadows && !isSoftwareGl;
          inst.receiveShadow = !isSoftwareGl;
          let count = 0;

          for (let i = 0; i < items.length; i++) {
            const b = items[i];
            const lx = (b.cx - 0.5) * tileSizeM;
            const lz = (b.cz - 0.5) * tileSizeM;
            const wx = centerX + lx;
            const wz = centerZ + lz;
            if (isOnRunwaySurface(wx, wz) || iconicLandmarks.isWithinExclusionZone(wx, wz)) continue;

            const groundY = sampleGroundY(wx, wz);
            // True 1:1 width/depth/height ratios down to single-story 3.4m houses
            const wM = Math.max(4.5, b.halfW * 2 * tileSizeM);
            const dM = Math.max(4.5, b.halfD * 2 * tileSizeM);
            const hM = Math.max(3.2, b.heightM - b.minHeightM);
            const baseY = groundY + b.minHeightM;

            // Tall skyscrapers get stepped setback upper tower
            const isSetbackSky = tierTag === 'sky' && hM >= 68;
            const mainH = isSetbackSky ? hM * 0.74 : hM;

            dummy.position.set(lx, baseY + mainH * 0.5, lz);
            dummy.rotation.set(0, -b.angleRad, 0);
            dummy.scale.set(wM, mainH, dM);
            dummy.updateMatrix();
            inst.setMatrixAt(count, dummy.matrix);

            if (b.color) {
              tint.set(b.color).lerp(new THREE.Color('#cbd5e1'), 0.22);
            } else if (tierTag === 'sky') {
              const s = 0.78 + ((i * 19) % 22) * 0.01;
              tint.setRGB(s * 0.92, s, s * 1.09);
            } else if (tierTag === 'mid') {
              const s = 0.72 + ((i * 23) % 24) * 0.01;
              tint.setRGB(s * 1.04, s, s * 0.95);
            } else if (tierTag === 'house') {
              const s = 0.76 + ((i * 37) % 22) * 0.01;
              tint.setRGB(s * 1.06, s * 0.99, s * 0.92);
            } else {
              const s = 0.68 + ((i * 31) % 28) * 0.01;
              tint.setRGB(s * 1.06, s * 0.98, s * 0.9);
            }
            inst.setColorAt(count, tint);

            if (isSetbackSky) {
              setbackCrowns.push({
                lx,
                py: baseY + mainH,
                lz,
                wM: wM * 0.66,
                dM: dM * 0.66,
                hM: hM * 0.26,
                angle: -b.angleRad,
              });
            }

            if (hM >= 80) {
              const spireH = 12 + (i % 10);
              spirePositions.push([lx, baseY + hM, lz, spireH]);
              roofBeaconPositions.push([lx, baseY + hM + spireH + 0.6, lz]);
            }
            if (hM >= 105 && Math.min(wM, dM) >= 22) {
              helipadPositions.push([lx, baseY + hM + 0.25, lz]);
            } else if (hM >= 36) {
              penthousePositions.push([lx, baseY + hM, lz, wM * 0.42, dM * 0.42]);
            } else if ((tierTag === 'house' || tierTag === 'low') && hM <= 14 && Math.max(wM, dM) <= 30) {
              pitchedRoofList.push({
                lx,
                py: baseY + hM,
                lz,
                wM: wM * 1.08,
                dM: dM * 1.08,
                angle: -b.angleRad,
                idx: i,
              });
            }

            entry.colliders.push({
              id: `${key}:${tierTag}:${i}`,
              minX: wx - wM * 0.5,
              maxX: wx + wM * 0.5,
              minZ: wz - dM * 0.5,
              maxZ: wz + dM * 0.5,
              baseY,
              topY: baseY + hM,
            });
            count++;
          }

          inst.count = count;
          inst.instanceMatrix.needsUpdate = true;
          if (inst.instanceColor) inst.instanceColor.needsUpdate = true;
          group.add(inst);
        };

        populateTier(skyList, skyscraperMat, 'sky', true);
        populateTier(midList, midriseMat, 'mid', true);
        populateTier(lowList, lowriseMat, 'low', false);
        populateTier(houseList, houseMat, 'house', false);

        // Real-outline buildings: walls follow the OSM polygon, compact houses get gabled roofs.
        if (footprintList.length > 0) {
          const fb = createFootprintBuilder();
          const wallPalette: Array<[number, number, number]> = [
            [0.86, 0.82, 0.74],
            [0.9, 0.88, 0.84],
            [0.78, 0.72, 0.64],
            [0.82, 0.8, 0.78],
            [0.88, 0.8, 0.68],
            [0.7, 0.68, 0.66],
          ];
          const roofPalette: Array<[number, number, number]> = [
            [0.58, 0.3, 0.22],
            [0.42, 0.4, 0.4],
            [0.5, 0.34, 0.27],
            [0.34, 0.32, 0.34],
            [0.62, 0.36, 0.26],
          ];
          for (let i = 0; i < footprintList.length; i++) {
            const b = footprintList[i];
            const lxC = (b.cx - 0.5) * tileSizeM;
            const lzC = (b.cz - 0.5) * tileSizeM;
            const wxC = centerX + lxC;
            const wzC = centerZ + lzC;
            if (isOnRunwaySurface(wxC, wzC) || iconicLandmarks.isWithinExclusionZone(wxC, wzC)) continue;

            const groundY = sampleGroundY(wxC, wzC);
            const hM = Math.max(3.2, b.heightM - b.minHeightM);
            const baseY = groundY + b.minHeightM;
            const isHouse = hM <= 10;
            const pts: Array<[number, number]> = b.poly!.map(([px, pz]) => [
              (px - 0.5) * tileSizeM,
              (pz - 0.5) * tileSizeM,
            ]);

            const hash = Math.abs(Math.sin(b.cx * 9301.7 + b.cz * 4973.3));
            let wall = wallPalette[Math.floor(hash * wallPalette.length) % wallPalette.length];
            if (b.color) {
              const tc = new THREE.Color(b.color).lerp(new THREE.Color('#cbd5e1'), 0.22);
              wall = [tc.r, tc.g, tc.b];
            }
            const roof = roofPalette[Math.floor(hash * 977) % roofPalette.length];

            const ok = addFootprintBuilding(fb, {
              pts,
              baseY,
              wallH: hM,
              skirt: 2.5,
              wallColor: wall,
              roofColor: isHouse ? roof : [0.46, 0.46, 0.48],
              allowGable: isHouse,
            });
            if (!ok) continue;

            let minPx = Infinity;
            let maxPx = -Infinity;
            let minPz = Infinity;
            let maxPz = -Infinity;
            for (const [x, z] of pts) {
              if (x < minPx) minPx = x;
              if (x > maxPx) maxPx = x;
              if (z < minPz) minPz = z;
              if (z > maxPz) maxPz = z;
            }
            entry.colliders.push({
              id: `${key}:fp:${i}`,
              minX: centerX + minPx,
              maxX: centerX + maxPx,
              minZ: centerZ + minPz,
              maxZ: centerZ + maxPz,
              baseY,
              topY: baseY + hM,
            });
          }
          if (fb.positions.length > 0) {
            const geo = new THREE.BufferGeometry();
            geo.setAttribute('position', new THREE.Float32BufferAttribute(fb.positions, 3));
            geo.setAttribute('normal', new THREE.Float32BufferAttribute(fb.normals, 3));
            geo.setAttribute('color', new THREE.Float32BufferAttribute(fb.colors, 3));
            geo.computeBoundingSphere();
            const fpMesh = new THREE.Mesh(geo, footprintMat);
            fpMesh.frustumCulled = false;
            fpMesh.castShadow = false;
            fpMesh.receiveShadow = !isSoftwareGl;
            group.add(fpMesh);
          }
        }

        // Stepped Upper Skyscraper Crowns
        if (setbackCrowns.length > 0) {
          const crownInst = new THREE.InstancedMesh(unitBoxGeo, skyscraperMat, setbackCrowns.length);
          crownInst.frustumCulled = false;
          crownInst.castShadow = !isSoftwareGl;
          crownInst.receiveShadow = !isSoftwareGl;
          for (let i = 0; i < setbackCrowns.length; i++) {
            const c = setbackCrowns[i];
            dummy.position.set(c.lx, c.py + c.hM * 0.5, c.lz);
            dummy.rotation.set(0, c.angle, 0);
            dummy.scale.set(c.wM, c.hM, c.dM);
            dummy.updateMatrix();
            crownInst.setMatrixAt(i, dummy.matrix);
          }
          crownInst.instanceMatrix.needsUpdate = true;
          group.add(crownInst);
        }

        // Pitched / Hipped Roofs on Residential Low-Rise Houses
        if (pitchedRoofList.length > 0) {
          const roofs = new THREE.InstancedMesh(unitRoofGeo, pitchedRoofMat, pitchedRoofList.length);
          roofs.frustumCulled = false;
          for (let i = 0; i < pitchedRoofList.length; i++) {
            const r = pitchedRoofList[i];
            const roofH = Math.min(5.2, Math.max(2.2, Math.min(r.wM, r.dM) * 0.28));
            dummy.position.set(r.lx, r.py + roofH * 0.5, r.lz);
            dummy.rotation.set(0, r.angle, 0);
            dummy.scale.set(r.wM, roofH, r.dM);
            dummy.updateMatrix();
            roofs.setMatrixAt(i, dummy.matrix);

            const pal = r.idx % 3;
            if (pal === 0) tint.setHex(0x8c4a38); // Terracotta shingle
            else if (pal === 1) tint.setHex(0x3f4956); // Charcoal slate
            else tint.setHex(0x645546); // Weathered cedar
            roofs.setColorAt(i, tint);
          }
          roofs.instanceMatrix.needsUpdate = true;
          if (roofs.instanceColor) roofs.instanceColor.needsUpdate = true;
          group.add(roofs);
        }

        // Rooftop Mechanical Penthouses & HVAC Units
        if (penthousePositions.length > 0) {
          const pentInst = new THREE.InstancedMesh(
            unitBoxGeo,
            roofMechanicalMat,
            penthousePositions.length,
          );
          pentInst.frustumCulled = false;
          for (let i = 0; i < penthousePositions.length; i++) {
            const [px, py, pz, pw, pd] = penthousePositions[i];
            const ph = 3.5 + (i % 5);
            dummy.position.set(px, py + ph * 0.5, pz);
            dummy.rotation.set(0, 0, 0);
            dummy.scale.set(pw, ph, pd);
            dummy.updateMatrix();
            pentInst.setMatrixAt(i, dummy.matrix);
          }
          pentInst.instanceMatrix.needsUpdate = true;
          group.add(pentInst);
        }

        // Tall Skyscraper Spires & Helipads
        if (spirePositions.length > 0) {
          const spires = new THREE.InstancedMesh(unitSpireGeo, spireMat, spirePositions.length);
          spires.frustumCulled = false;
          for (let i = 0; i < spirePositions.length; i++) {
            const [sx, sy, sz, sh] = spirePositions[i];
            dummy.position.set(sx, sy + sh * 0.5, sz);
            dummy.rotation.set(0, 0, 0);
            dummy.scale.set(1.2, sh, 1.2);
            dummy.updateMatrix();
            spires.setMatrixAt(i, dummy.matrix);
          }
          spires.instanceMatrix.needsUpdate = true;
          group.add(spires);
        }

        if (helipadPositions.length > 0) {
          const pads = new THREE.InstancedMesh(helipadDiskGeo, helipadMat, helipadPositions.length);
          pads.frustumCulled = false;
          for (let i = 0; i < helipadPositions.length; i++) {
            const [hx, hy, hz] = helipadPositions[i];
            dummy.position.set(hx, hy, hz);
            dummy.rotation.set(0, 0, 0);
            dummy.scale.set(1, 1, 1);
            dummy.updateMatrix();
            pads.setMatrixAt(i, dummy.matrix);
          }
          pads.instanceMatrix.needsUpdate = true;
          group.add(pads);
        }

        // Red aviation obstruction beacons
        if (roofBeaconPositions.length > 0) {
          const beacons = new THREE.InstancedMesh(
            beaconGeo,
            roofBeaconMat,
            roofBeaconPositions.length,
          );
          for (let i = 0; i < roofBeaconPositions.length; i++) {
            const [bx, by, bz] = roofBeaconPositions[i];
            dummy.position.set(bx, by, bz);
            dummy.rotation.set(0, 0, 0);
            dummy.scale.set(1, 1, 1);
            dummy.updateMatrix();
            beacons.setMatrixAt(i, dummy.matrix);
          }
          beacons.instanceMatrix.needsUpdate = true;
          group.add(beacons);
        }

        // 3. Instanced Real-World 3D Trees Verified Against Actual Satellite Pixel Colors
        const treeCoords: Array<{
          lx: number;
          gy: number;
          lz: number;
          scale: number;
          seed: number;
          satRgb: [number, number, number] | null;
        }> = [];
        const maxTrees = isSoftwareGl ? 90 : 280;
        const forests = data.forests || [];
        for (let fIdx = 0; fIdx < forests.length && treeCoords.length < maxTrees; fIdx++) {
          const [fnx, fnz, frad] = forests[fIdx];
          const treesInCluster = Math.min(16, Math.max(5, Math.round(frad * 85)));
          for (let k = 0; k < treesInCluster && treeCoords.length < maxTrees; k++) {
            const angle = (k * 2.39996 + fIdx * 1.7) % (Math.PI * 2);
            const rNorm = Math.sqrt((k + 0.5) / treesInCluster) * frad * 0.92;
            const nx = fnx + Math.cos(angle) * rNorm;
            const nz = fnz + Math.sin(angle) * rNorm;
            if (nx < 0.02 || nx > 0.98 || nz < 0.02 || nz > 0.98) continue;

            const lx = (nx - 0.5) * tileSizeM;
            const lz = (nz - 0.5) * tileSizeM;
            const wx = centerX + lx;
            const wz = centerZ + lz;
            if (isOnRunwaySurface(wx, wz) || iconicLandmarks.isWithinExclusionZone(wx, wz)) continue;
            if (sampleRawElev) {
              const rawE = sampleRawElev(wx, wz);
              if (rawE !== null && rawE <= 1.1) continue;
            }

            // Skip arid sand, bare gray concrete, or blue water based on real ESRI satellite image beneath
            const satRgb = sampleSatelliteRgb ? sampleSatelliteRgb(wx, wz) : null;
            if (satRgb) {
              const [sr, sg, sb] = satRgb;
              const isDesertSand = sr > sb + 18 && sr > 118 && sg < sr * 0.96;
              const isWater = sb > sr + 12;
              const isAsphalt = Math.max(sr, sg, sb) - Math.min(sr, sg, sb) < 12 && sr > 95;
              if (isDesertSand || isWater || isAsphalt) continue;
            }

            // Skip inside building footprints
            let insideBldg = false;
            for (const c of entry.colliders) {
              if (wx >= c.minX - 2 && wx <= c.maxX + 2 && wz >= c.minZ - 2 && wz <= c.maxZ + 2) {
                insideBldg = true;
                break;
              }
            }
            if (insideBldg) continue;

            const gy = sampleGroundY(wx, wz);
            const scale = 0.78 + ((k * 17 + fIdx * 31) % 45) * 0.01;
            treeCoords.push({ lx, gy, lz, scale, seed: k + fIdx, satRgb });
          }
        }

        if (treeCoords.length > 0) {
          const trunks = new THREE.InstancedMesh(treeTrunkGeo, treeTrunkMat, treeCoords.length);
          const lowerCrowns = new THREE.InstancedMesh(treeCrownLowerGeo, treeFoliageMat, treeCoords.length);
          const upperCrowns = new THREE.InstancedMesh(treeCrownUpperGeo, treeFoliageMat, treeCoords.length);
          trunks.frustumCulled = false;
          lowerCrowns.frustumCulled = false;
          upperCrowns.frustumCulled = false;

          const baseCanopyColor = new THREE.Color();
          for (let i = 0; i < treeCoords.length; i++) {
            const tr = treeCoords[i];
            const trunkH = 4.2 * tr.scale;
            const crownH1 = 7.4 * tr.scale;
            const crownH2 = 6.2 * tr.scale;

            dummy.position.set(tr.lx, tr.gy + trunkH * 0.5, tr.lz);
            dummy.rotation.set(0, tr.seed * 0.7, 0);
            dummy.scale.set(tr.scale, trunkH, tr.scale);
            dummy.updateMatrix();
            trunks.setMatrixAt(i, dummy.matrix);

            dummy.position.set(tr.lx, tr.gy + trunkH + crownH1 * 0.35, tr.lz);
            dummy.scale.set(tr.scale, crownH1, tr.scale);
            dummy.updateMatrix();
            lowerCrowns.setMatrixAt(i, dummy.matrix);

            dummy.position.set(tr.lx, tr.gy + trunkH + crownH1 * 0.78 + crownH2 * 0.25, tr.lz);
            dummy.scale.set(tr.scale, crownH2, tr.scale);
            dummy.updateMatrix();
            upperCrowns.setMatrixAt(i, dummy.matrix);

            const shade = tr.seed % 4;
            if (shade === 0) tint.setHex(0x2d5a37);
            else if (shade === 1) tint.setHex(0x3a6b3e);
            else if (shade === 2) tint.setHex(0x23492c);
            else tint.setHex(0x47733a);

            if (tr.satRgb) {
              baseCanopyColor.setRGB(tr.satRgb[0] / 255, tr.satRgb[1] / 255, tr.satRgb[2] / 255);
              tint.lerp(baseCanopyColor, 0.52);
            }
            lowerCrowns.setColorAt(i, tint);
            tint.offsetHSL(0, 0, 0.04);
            upperCrowns.setColorAt(i, tint);
          }
          trunks.instanceMatrix.needsUpdate = true;
          lowerCrowns.instanceMatrix.needsUpdate = true;
          upperCrowns.instanceMatrix.needsUpdate = true;
          if (lowerCrowns.instanceColor) lowerCrowns.instanceColor.needsUpdate = true;
          if (upperCrowns.instanceColor) upperCrowns.instanceColor.needsUpdate = true;
          group.add(trunks, lowerCrowns, upperCrowns);
        }

        // 4. Major OSM Bridges & Highway Streetlight Arteries
        const lampCoords: Array<[number, number, number]> = [];
        const roads = (data.roads || []).slice(0, isSoftwareGl ? 35 : 120);
        for (const rd of roads) {
          if (rd.pts.length < 2) continue;
          const roadWidth =
            rd.cls === 'motorway'
              ? 16
              : rd.cls === 'trunk'
                ? 13
                : rd.cls === 'primary'
                  ? 10.5
                  : rd.cls === 'secondary'
                    ? 8.5
                    : 7;
          for (let p = 0; p < rd.pts.length - 1; p++) {
            const p0 = rd.pts[p];
            const p1 = rd.pts[p + 1];
            const x0 = (p0[0] - 0.5) * tileSizeM;
            const z0 = (p0[1] - 0.5) * tileSizeM;
            const x1 = (p1[0] - 0.5) * tileSizeM;
            const z1 = (p1[1] - 0.5) * tileSizeM;
            const segLen = Math.hypot(x1 - x0, z1 - z0);
            if (segLen < 12) continue;

            const mx = (x0 + x1) * 0.5;
            const mz = (z0 + z1) * 0.5;
            const wx = centerX + mx;
            const wz = centerZ + mz;
            if (isOnRunwaySurface(wx, wz)) continue;

            const y0 = sampleGroundY(centerX + x0, centerZ + z0);
            const y1 = sampleGroundY(centerX + x1, centerZ + z1);
            const gy = rd.bridge ? Math.max(y0, y1) + 7.5 : (y0 + y1) * 0.5 + 0.55;
            const angle = Math.atan2(x1 - x0, z1 - z0);

            if (rd.bridge) {
              const deck = new THREE.Mesh(
                new THREE.BoxGeometry(roadWidth, 1.8, segLen + 2),
                bridgeConcreteMat,
              );
              deck.position.set(mx, gy, mz);
              deck.rotation.y = angle;
              group.add(deck);

              // Bridge support pier at midpoint if spanning long gap
              if (segLen > 35) {
                const pierH = Math.max(8, gy + 12);
                const pier = new THREE.Mesh(
                  new THREE.BoxGeometry(roadWidth * 0.55, pierH, 3.2),
                  bridgeConcreteMat,
                );
                pier.position.set(mx, gy - pierH * 0.5 - 0.9, mz);
                pier.rotation.y = angle;
                group.add(pier);
              }
            } else {
              const stripGeo = new THREE.PlaneGeometry(roadWidth, segLen);
              stripGeo.rotateX(-Math.PI / 2);
              const strip = new THREE.Mesh(stripGeo, roadMat);
              strip.position.set(mx, gy, mz);
              strip.rotation.y = angle;
              group.add(strip);
            }

            if (lampCoords.length < 180) {
              lampCoords.push([mx, gy + 4.5, mz]);
            }
          }
        }

        if (lampCoords.length > 0) {
          const lamps = new THREE.InstancedMesh(streetLampGeo, streetLampMat, lampCoords.length);
          lamps.frustumCulled = false;
          for (let i = 0; i < lampCoords.length; i++) {
            dummy.position.set(lampCoords[i][0], lampCoords[i][1], lampCoords[i][2]);
            dummy.rotation.set(0, 0, 0);
            dummy.scale.set(1, 1, 1);
            dummy.updateMatrix();
            lamps.setMatrixAt(i, dummy.matrix);
          }
          lamps.instanceMatrix.needsUpdate = true;
          group.add(lamps);
        }

        rebuildFlatCaches();
      })
      .catch(() => {
        // Ignore non-urban/ocean feature fetch gaps
      });
  };

  const loadZ13AirportTile = (
    tx: number,
    ty: number,
    originLat: number,
    originLng: number,
    sampleGroundY: (x: number, z: number) => number,
  ) => {
    const zoom = 13;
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

    const existing = runwayTiles.get(key);
    if (existing) {
      const dx = centerX - existing.group.position.x;
      const dz = centerZ - existing.group.position.z;
      if (Math.abs(dx) > 0.1 || Math.abs(dz) > 0.1) {
        existing.group.position.set(centerX, 0, centerZ);
        for (const a of existing.airports) {
          a.x += dx;
          a.z += dz;
        }
        rebuildFlatCaches();
      }
      return;
    }

    const group = new THREE.Group();
    group.position.set(centerX, 0, centerZ);
    root.add(group);

    const entry: LoadedWorldFeatureTile = {
      key,
      tx: wrappedX,
      ty,
      zoom,
      group,
      colliders: [],
      airports: [],
      disposed: false,
    };
    runwayTiles.set(key, entry);

    fetch(`/api/world/features/${zoom}/${wrappedX}/${ty}`)
      .then((r) => (r.ok ? (r.json() as Promise<FeatureTilePayload>) : null))
      .then((data) => {
        if (entry.disposed || !data) return;

        for (const a of data.airports || []) {
          const lx = (a.nx - 0.5) * tileSizeM;
          const lz = (a.nz - 0.5) * tileSizeM;
          entry.airports.push({
            name: a.name,
            icao: a.icao,
            iata: a.iata,
            eleM: a.eleM,
            x: centerX + lx,
            z: centerZ + lz,
          });
        }

        // Render OSM Taxiways & Concrete Aprons
        for (const ap of data.aprons || []) {
          if (ap.pts.length < 2) continue;
          for (let p = 0; p < ap.pts.length - 1; p++) {
            const p0 = ap.pts[p];
            const p1 = ap.pts[p + 1];
            const x0 = (p0[0] - 0.5) * tileSizeM;
            const z0 = (p0[1] - 0.5) * tileSizeM;
            const x1 = (p1[0] - 0.5) * tileSizeM;
            const z1 = (p1[1] - 0.5) * tileSizeM;
            const len = Math.hypot(x1 - x0, z1 - z0);
            if (len < 25) continue;

            const mx = (x0 + x1) * 0.5;
            const mz = (z0 + z1) * 0.5;
            const gy = sampleGroundY(centerX + mx, centerZ + mz) + 0.65;
            const angle = Math.atan2(x1 - x0, z1 - z0);

            const stripGeo = new THREE.PlaneGeometry(ap.kind === 'apron' ? 42 : 20, len);
            stripGeo.rotateX(-Math.PI / 2);
            const strip = new THREE.Mesh(stripGeo, taxiApronMat);
            strip.position.set(mx, gy, mz);
            strip.rotation.y = angle;
            group.add(strip);
          }
        }

        for (const rw of data.runways || []) {
          if (rw.pts.length < 2) continue;
          const p0 = rw.pts[0];
          const p1 = rw.pts[rw.pts.length - 1];
          const x0 = (p0[0] - 0.5) * tileSizeM;
          const z0 = (p0[1] - 0.5) * tileSizeM;
          const x1 = (p1[0] - 0.5) * tileSizeM;
          const z1 = (p1[1] - 0.5) * tileSizeM;
          const len = Math.hypot(x1 - x0, z1 - z0);
          if (len < 120) continue;

          const mx = (x0 + x1) * 0.5;
          const mz = (z0 + z1) * 0.5;
          const groundY = sampleGroundY(centerX + mx, centerZ + mz) + 0.9;
          const angle = Math.atan2(x1 - x0, z1 - z0);

          const stripGeo = new THREE.PlaneGeometry(48, len);
          stripGeo.rotateX(-Math.PI / 2);
          const strip = new THREE.Mesh(stripGeo, runwayMat);
          strip.position.set(mx, groundY, mz);
          strip.rotation.y = angle;
          strip.receiveShadow = !isSoftwareGl;
          group.add(strip);
        }

        rebuildFlatCaches();
      })
      .catch(() => {
        // Ignore
      });
  };

  const disposeTileGroup = (entry: LoadedWorldFeatureTile) => {
    entry.disposed = true;
    root.remove(entry.group);
    entry.group.traverse((obj) => {
      if (obj instanceof THREE.Mesh || obj instanceof THREE.InstancedMesh) {
        if (!sharedGeometries.has(obj.geometry)) {
          obj.geometry.dispose();
        }
      }
    });
  };

  const syncAround = (
    lat: number,
    lng: number,
    originLat: number,
    originLng: number,
    sampleGroundY: (x: number, z: number) => number,
    sampleRawElev?: (x: number, z: number) => number | null,
    sampleSatelliteRgb?: (x: number, z: number) => [number, number, number] | null,
  ) => {
    iconicLandmarks.syncOrigin(originLat, originLng, sampleGroundY);

    const bRadius = isSoftwareGl ? 1 : 2;
    const { tx: bTx, ty: bTy } = latLngToTileFloat(lat, lng, 14);
    const keepB = new Set<string>();
    const n14 = Math.pow(2, 14);
    for (let dy = -bRadius; dy <= bRadius; dy++) {
      for (let dx = -bRadius; dx <= bRadius; dx++) {
        const wx = (((bTx + dx) % n14) + n14) % n14;
        const wy = bTy + dy;
        if (wy >= 0 && wy < n14) {
          keepB.add(`14:${wx}:${wy}`);
          loadZ14BuildingTile(
            wx,
            wy,
            originLat,
            originLng,
            sampleGroundY,
            sampleRawElev,
            sampleSatelliteRgb,
          );
        }
      }
    }
    for (const [k, e] of buildingTiles.entries()) {
      if (!keepB.has(k)) {
        disposeTileGroup(e);
        buildingTiles.delete(k);
      }
    }

    const aRadius = isSoftwareGl ? 1 : 2;
    const { tx: aTx, ty: aTy } = latLngToTileFloat(lat, lng, 13);
    const keepA = new Set<string>();
    const n13 = Math.pow(2, 13);
    for (let dy = -aRadius; dy <= aRadius; dy++) {
      for (let dx = -aRadius; dx <= aRadius; dx++) {
        const wx = (((aTx + dx) % n13) + n13) % n13;
        const wy = aTy + dy;
        if (wy >= 0 && wy < n13) {
          keepA.add(`13:${wx}:${wy}`);
          loadZ13AirportTile(wx, wy, originLat, originLng, sampleGroundY);
        }
      }
    }
    for (const [k, e] of runwayTiles.entries()) {
      if (!keepA.has(k)) {
        disposeTileGroup(e);
        runwayTiles.delete(k);
      }
    }
  };

  const setNightFactor = (nightRatio: number) => {
    const n = Math.max(0, Math.min(1, nightRatio));
    skyscraperMat.emissiveIntensity = 0.08 + n * 1.45;
    midriseMat.emissiveIntensity = 0.06 + n * 1.2;
    lowriseMat.emissiveIntensity = 0.05 + n * 1.05;
    houseMat.emissiveIntensity = 0.05 + n * 0.95;
    streetLampMat.opacity = 0.06 + n * 0.88;
    streetLampMat.color.setRGB(1.0 + n * 0.55, 0.9 + n * 0.35, 0.55 + n * 0.15);
  };

  const clear = () => {
    for (const e of buildingTiles.values()) disposeTileGroup(e);
    buildingTiles.clear();
    for (const e of runwayTiles.values()) disposeTileGroup(e);
    runwayTiles.clear();
    flatColliders = [];
    flatAirports = [];
  };

  const dispose = () => {
    clear();
    clearSpawnAirfield();
    iconicLandmarks.dispose();
    for (const g of sharedGeometries) g.dispose();
    glassTex.dayTex.dispose();
    glassTex.emissiveTex.dispose();
    glassTex.bumpTex.dispose();
    glassTex.roughTex.dispose();
    precastTex.dayTex.dispose();
    precastTex.emissiveTex.dispose();
    precastTex.bumpTex.dispose();
    precastTex.roughTex.dispose();
    masonryTex.dayTex.dispose();
    masonryTex.emissiveTex.dispose();
    masonryTex.bumpTex.dispose();
    masonryTex.roughTex.dispose();
    houseTex.dayTex.dispose();
    houseTex.emissiveTex.dispose();
    houseTex.bumpTex.dispose();
    houseTex.roughTex.dispose();
    helipadTex.dispose();
    defaultRunwayTex.dispose();
    skyscraperMat.dispose();
    midriseMat.dispose();
    lowriseMat.dispose();
    houseMat.dispose();
    pitchedRoofMat.dispose();
    footprintMat.dispose();
    roofMechanicalMat.dispose();
    helipadMat.dispose();
    spireMat.dispose();
    roofBeaconMat.dispose();
    treeTrunkMat.dispose();
    treeFoliageMat.dispose();
    roadMat.dispose();
    bridgeConcreteMat.dispose();
    streetLampMat.dispose();
    runwayMat.dispose();
    taxiApronMat.dispose();
    scene.remove(root);
    scene.remove(spawnAirfieldGroup);
  };

  return {
    setActiveRunway,
    updateAirfield,
    isOnRunwaySurface,
    syncAround,
    setNightFactor,
    getColliders: () => flatColliders,
    getAirports: () => flatAirports,
    clear,
    dispose,
  };
}
