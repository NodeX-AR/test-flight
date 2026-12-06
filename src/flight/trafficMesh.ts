import * as THREE from 'three';
import type { LiveTrafficFlight } from './types';
import { latLngToLocalMeters } from './geoTiles';
import { METERS_PER_SECOND_PER_KNOT } from './physics';
import {
  resolveAircraftSpec,
  resolveAirlineLivery,
  type AircraftTypeSpec,
  type AirlineLiverySpec,
} from './aircraftSpecs';

interface TrafficMeshEntry {
  hex: string;
  specIcao: string;
  liveryCode: string;
  group: THREE.Group;
  gearGroup: THREE.Group;
  landingBeam: THREE.Mesh;
  strobeMesh: THREE.Mesh;
  beaconMesh: THREE.Mesh;
  contrailMesh?: THREE.Mesh;
  rotorMesh?: THREE.Group;
  tailRotorMesh?: THREE.Group;
  propMeshes: THREE.Group[];
  fanSpinners: THREE.Mesh[];
  data: LiveTrafficFlight;
  currentLat: number;
  currentLng: number;
  currentAltFt: number;
  lastServerSyncMs: number;
}

export interface LiveTrafficManager {
  updateTrafficList: (flights: LiveTrafficFlight[]) => void;
  setNightFactor?: (nightRatio: number) => void;
  stepAndRender: (
    dt: number,
    elapsed: number,
    originLat: number,
    originLng: number,
    baselineElevationM: number,
    sampleGroundY?: (x: number, z: number) => number,
  ) => LiveTrafficFlight[];
  dispose: () => void;
}

interface LiveryMaterialSet {
  bodyMat: THREE.MeshStandardMaterial;
  tailMat: THREE.MeshStandardMaterial;
  accentMat: THREE.MeshStandardMaterial;
}

function drawTailEmblem(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  livery: AirlineLiverySpec,
) {
  ctx.fillStyle = livery.tailHex;
  ctx.fillRect(0, 0, w, h);

  ctx.save();
  switch (livery.motif) {
    case 'mandala': {
      // Ornate Air India crimson/gold Mandala sun-wheel / arch motif
      ctx.fillStyle = livery.secondaryHex;
      ctx.fillRect(0, h * 0.72, w, h * 0.28);
      ctx.strokeStyle = livery.tailAccentHex;
      ctx.lineWidth = 6;
      ctx.beginPath();
      ctx.arc(w * 0.54, h * 0.44, 52, 0, Math.PI * 2);
      ctx.stroke();
      ctx.lineWidth = 3;
      for (let i = 0; i < 12; i++) {
        const ang = (i * Math.PI) / 6;
        ctx.beginPath();
        ctx.moveTo(w * 0.54, h * 0.44);
        ctx.lineTo(w * 0.54 + Math.cos(ang) * 48, h * 0.44 + Math.sin(ang) * 48);
        ctx.stroke();
      }
      break;
    }
    case 'uaeflag': {
      // Emirates sweeping UAE national flag tail
      ctx.fillStyle = '#047857';
      ctx.fillRect(0, 0, w, h * 0.34);
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, h * 0.34, w, h * 0.32);
      ctx.fillStyle = '#0f172a';
      ctx.fillRect(0, h * 0.66, w, h * 0.34);
      ctx.fillStyle = '#dc2626';
      ctx.fillRect(0, 0, w * 0.3, h);
      break;
    }
    case 'speedbird': {
      ctx.fillStyle = livery.tailAccentHex;
      ctx.beginPath();
      ctx.moveTo(0, h * 0.8);
      ctx.lineTo(w, h * 0.15);
      ctx.lineTo(w, h * 0.38);
      ctx.lineTo(0, h);
      ctx.closePath();
      ctx.fill();
      ctx.fillStyle = '#ffffff';
      ctx.beginPath();
      ctx.moveTo(0, h * 0.55);
      ctx.lineTo(w, h * 0.05);
      ctx.lineTo(w, h * 0.14);
      ctx.lineTo(0, h * 0.66);
      ctx.closePath();
      ctx.fill();
      break;
    }
    case 'crane': {
      ctx.strokeStyle = livery.tailAccentHex;
      ctx.lineWidth = 8;
      ctx.beginPath();
      ctx.arc(w * 0.5, h * 0.48, 48, 0, Math.PI * 2);
      ctx.stroke();
      ctx.fillStyle = livery.tailAccentHex;
      ctx.beginPath();
      ctx.moveTo(w * 0.25, h * 0.55);
      ctx.lineTo(w * 0.78, h * 0.34);
      ctx.lineTo(w * 0.54, h * 0.58);
      ctx.closePath();
      ctx.fill();
      break;
    }
    case 'cross': {
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(w * 0.42, h * 0.24, w * 0.16, h * 0.52);
      ctx.fillRect(w * 0.24, h * 0.42, w * 0.52, h * 0.16);
      break;
    }
    case 'tricolor': {
      ctx.fillStyle = livery.tailAccentHex;
      ctx.fillRect(0, 0, w * 0.36, h);
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(w * 0.36, 0, w * 0.28, h);
      ctx.fillStyle = livery.secondaryHex;
      ctx.fillRect(w * 0.64, 0, w * 0.36, h);
      break;
    }
    case 'widget': {
      ctx.fillStyle = livery.tailAccentHex;
      ctx.beginPath();
      ctx.moveTo(w * 0.5, h * 0.18);
      ctx.lineTo(w * 0.82, h * 0.78);
      ctx.lineTo(w * 0.18, h * 0.78);
      ctx.closePath();
      ctx.fill();
      break;
    }
    case 'globe': {
      ctx.strokeStyle = livery.tailAccentHex;
      ctx.lineWidth = 4;
      for (let i = -2; i <= 2; i++) {
        ctx.beginPath();
        ctx.arc(w * 0.5, h * 0.5, 22 + Math.abs(i) * 14, 0, Math.PI * 2);
        ctx.stroke();
      }
      break;
    }
    case 'maple': {
      ctx.fillStyle = livery.tailAccentHex;
      ctx.beginPath();
      ctx.arc(w * 0.5, h * 0.48, 42, 0, Math.PI * 2);
      ctx.fill();
      break;
    }
    case 'tulip':
    case 'kris':
    case 'kangaroo': {
      ctx.fillStyle = livery.tailAccentHex;
      ctx.beginPath();
      ctx.moveTo(w * 0.22, h * 0.72);
      ctx.quadraticCurveTo(w * 0.5, h * 0.16, w * 0.82, h * 0.32);
      ctx.quadraticCurveTo(w * 0.54, h * 0.55, w * 0.44, h * 0.82);
      ctx.closePath();
      ctx.fill();
      break;
    }
    default: {
      ctx.fillStyle = livery.tailAccentHex;
      ctx.beginPath();
      ctx.moveTo(0, h * 0.65);
      ctx.lineTo(w, h * 0.18);
      ctx.lineTo(w, h * 0.42);
      ctx.lineTo(0, h * 0.88);
      ctx.closePath();
      ctx.fill();
    }
  }
  ctx.restore();
}

function createAirlineLiveryTextures(
  livery: AirlineLiverySpec,
  raccoonMask: boolean,
): {
  map: THREE.CanvasTexture;
  emissiveMap: THREE.CanvasTexture;
  tailMap: THREE.CanvasTexture;
} {
  const w = 512;
  const h = 256;
  const mapCanvas = document.createElement('canvas');
  mapCanvas.width = w;
  mapCanvas.height = h;
  const ctx = mapCanvas.getContext('2d');

  const emCanvas = document.createElement('canvas');
  emCanvas.width = w;
  emCanvas.height = h;
  const eCtx = emCanvas.getContext('2d');

  const tailCanvas = document.createElement('canvas');
  tailCanvas.width = 256;
  tailCanvas.height = 256;
  const tCtx = tailCanvas.getContext('2d');

  if (ctx && eCtx) {
    // Remember LatheGeometry rotated onto Z maps U around circumference & V nose(0)->tail(h)
    ctx.fillStyle = livery.topHex;
    ctx.fillRect(0, 0, w, h);

    // Lower belly wrap on port/starboard lower quadrants
    ctx.fillStyle = livery.bellyHex;
    ctx.fillRect(0, 0, w * 0.27, h);
    ctx.fillRect(w * 0.73, 0, w * 0.27, h);

    // Signature dual airline cheatlines
    ctx.fillStyle = livery.accentHex;
    ctx.fillRect(w * 0.245, h * 0.09, 10, h * 0.83);
    ctx.fillRect(w * 0.735, h * 0.09, 10, h * 0.83);

    ctx.fillStyle = livery.secondaryHex;
    ctx.fillRect(w * 0.23, h * 0.12, 5, h * 0.78);
    ctx.fillRect(w * 0.76, h * 0.12, 5, h * 0.78);

    // Metallic panel seams
    ctx.strokeStyle = 'rgba(15,23,42,0.12)';
    ctx.lineWidth = 1;
    for (let y = 16; y < h; y += 26) {
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(w, y);
      ctx.stroke();
    }

    // Nose radome tip
    ctx.fillStyle = '#1e293b';
    ctx.fillRect(0, 0, w, h * 0.038);

    eCtx.fillStyle = '#000000';
    eCtx.fillRect(0, 0, w, h);

    // Airline title billboard above forward passenger windows (rendered along both sides)
    if (livery.name !== 'International Jet') {
      ctx.save();
      ctx.fillStyle = livery.titleTextColor;
      ctx.font = 'bold 14px sans-serif';
      ctx.translate(w * 0.41, h * 0.16);
      ctx.rotate(Math.PI / 2);
      ctx.fillText(livery.name.toUpperCase(), 0, 0);
      ctx.restore();

      ctx.save();
      ctx.fillStyle = livery.titleTextColor;
      ctx.font = 'bold 14px sans-serif';
      ctx.translate(w * 0.59, h * 0.42);
      ctx.rotate(-Math.PI / 2);
      ctx.fillText(livery.name.toUpperCase(), 0, 0);
      ctx.restore();
    }

    // Passenger windows & cabin doors
    for (let y = Math.round(h * 0.13); y < Math.round(h * 0.86); y += 9) {
      for (const uBase of [w * 0.31, w * 0.675]) {
        const isDoor =
          Math.abs(y - h * 0.14) < 5 ||
          Math.abs(y - h * 0.48) < 5 ||
          Math.abs(y - h * 0.82) < 5;
        if (isDoor) {
          ctx.strokeStyle = '#64748b';
          ctx.lineWidth = 2;
          ctx.strokeRect(uBase - 2, y - 4, 11, 13);
        } else {
          ctx.fillStyle = '#0f172a';
          ctx.fillRect(uBase, y, 7, 4);
          if ((y * 17) % 9 !== 0) {
            eCtx.fillStyle = '#fde68a';
            eCtx.fillRect(uBase, y, 7, 4);
          }
        }
      }
    }

    // Cockpit wraparound windshield (+ A350/A320neo black raccoon mask)
    if (raccoonMask) {
      ctx.fillStyle = '#090d14';
      ctx.fillRect(w * 0.34, h * 0.054, w * 0.32, 18);
    }
    ctx.fillStyle = '#0f172a';
    ctx.fillRect(w * 0.37, h * 0.06, w * 0.26, 11);
    eCtx.fillStyle = '#38bdf8';
    eCtx.fillRect(w * 0.42, h * 0.064, w * 0.16, 4);
  }

  if (tCtx) {
    drawTailEmblem(tCtx, 256, 256, livery);
  }

  const map = new THREE.CanvasTexture(mapCanvas);
  map.colorSpace = THREE.SRGBColorSpace;
  map.wrapS = THREE.RepeatWrapping;
  map.wrapT = THREE.ClampToEdgeWrapping;

  const emissiveMap = new THREE.CanvasTexture(emCanvas);
  emissiveMap.colorSpace = THREE.SRGBColorSpace;
  emissiveMap.wrapS = THREE.RepeatWrapping;
  emissiveMap.wrapT = THREE.ClampToEdgeWrapping;

  const tailMap = new THREE.CanvasTexture(tailCanvas);
  tailMap.colorSpace = THREE.SRGBColorSpace;

  return { map, emissiveMap, tailMap };
}

export function createLiveTrafficManager(scene: THREE.Scene): LiveTrafficManager {
  const root = new THREE.Group();
  scene.add(root);

  const entries = new Map<string, TrafficMeshEntry>();
  const disposableTextures: THREE.Texture[] = [];
  const liveryMaterialCache = new Map<string, LiveryMaterialSet>();

  const getLiveryMaterials = (
    livery: AirlineLiverySpec,
    raccoonMask: boolean,
  ): LiveryMaterialSet => {
    const cacheKey = `${livery.code}:${raccoonMask ? 'rm' : 'std'}`;
    const existing = liveryMaterialCache.get(cacheKey);
    if (existing) return existing;

    const tex = createAirlineLiveryTextures(livery, raccoonMask);
    disposableTextures.push(tex.map, tex.emissiveMap, tex.tailMap);

    const set: LiveryMaterialSet = {
      bodyMat: new THREE.MeshStandardMaterial({
        map: tex.map,
        emissiveMap: tex.emissiveMap,
        emissive: new THREE.Color(0xfef3c7),
        emissiveIntensity: 0.28,
        roughness: 0.28,
        metalness: 0.24,
      }),
      tailMat: new THREE.MeshStandardMaterial({
        map: tex.tailMap,
        roughness: 0.34,
        metalness: 0.2,
      }),
      accentMat: new THREE.MeshStandardMaterial({
        color: new THREE.Color(livery.accentHex),
        roughness: 0.32,
        metalness: 0.25,
      }),
    };
    liveryMaterialCache.set(cacheKey, set);
    return set;
  };

  const wingMat = new THREE.MeshStandardMaterial({
    color: 0xdbe2ea,
    roughness: 0.32,
    metalness: 0.4,
  });
  const engineCowlingMat = new THREE.MeshStandardMaterial({
    color: 0xe2e8f0,
    roughness: 0.24,
    metalness: 0.56,
  });
  const chromeLipMat = new THREE.MeshStandardMaterial({
    color: 0xcbd5e1,
    roughness: 0.14,
    metalness: 0.92,
  });
  const intakeDarkMat = new THREE.MeshStandardMaterial({
    color: 0x0f172a,
    roughness: 0.82,
    metalness: 0.18,
  });
  const exhaustConeMat = new THREE.MeshStandardMaterial({
    color: 0x475569,
    roughness: 0.28,
    metalness: 0.85,
  });
  const glassMat = new THREE.MeshPhysicalMaterial({
    color: 0x0f172a,
    roughness: 0.08,
    metalness: 0.25,
    clearcoat: 1.0,
    reflectivity: 0.95,
  });
  const fighterHullMat = new THREE.MeshStandardMaterial({
    color: 0x475569,
    roughness: 0.38,
    metalness: 0.62,
  });
  const gaBodyMat = new THREE.MeshStandardMaterial({
    color: 0xf8fafc,
    roughness: 0.32,
    metalness: 0.2,
  });
  const heliBodyMat = new THREE.MeshStandardMaterial({
    color: 0x1e293b,
    roughness: 0.38,
    metalness: 0.45,
  });
  const propBlurMat = new THREE.MeshBasicMaterial({
    color: 0xcbd5e1,
    transparent: true,
    opacity: 0.28,
    side: THREE.DoubleSide,
    depthWrite: false,
  });
  const wheelMat = new THREE.MeshStandardMaterial({
    color: 0x090d14,
    roughness: 0.9,
    metalness: 0.06,
  });
  const contrailMat = new THREE.MeshBasicMaterial({
    color: 0xf8fafc,
    transparent: true,
    opacity: 0.24,
    depthWrite: false,
  });

  function buildExactAircraftMesh(
    spec: AircraftTypeSpec,
    livery: AirlineLiverySpec,
  ): {
    group: THREE.Group;
    gearGroup: THREE.Group;
    landingBeam: THREE.Mesh;
    strobeMesh: THREE.Mesh;
    beaconMesh: THREE.Mesh;
    contrailMesh?: THREE.Mesh;
    rotorMesh?: THREE.Group;
    tailRotorMesh?: THREE.Group;
    propMeshes: THREE.Group[];
    fanSpinners: THREE.Mesh[];
  } {
    const group = new THREE.Group();
    const fanSpinners: THREE.Mesh[] = [];
    const propMeshes: THREE.Group[] = [];
    const L = spec.lengthM;
    const span = spec.wingspanM;
    const R = spec.fuselageRadiusM;

    const mats = getLiveryMaterials(livery, spec.raccoonMask);

    let rotorMesh: THREE.Group | undefined;
    let tailRotorMesh: THREE.Group | undefined;
    let contrailMesh: THREE.Mesh | undefined;

    if (spec.deckProfile === 'heli') {
      const s = L / 12;
      const podPts = [
        new THREE.Vector2(0.0, 0.0),
        new THREE.Vector2(0.75 * s, 0.75 * s),
        new THREE.Vector2(1.22 * s, 1.9 * s),
        new THREE.Vector2(1.28 * s, 3.6 * s),
        new THREE.Vector2(0.95 * s, 5.2 * s),
        new THREE.Vector2(0.32 * s, 6.4 * s),
      ];
      const podGeo = new THREE.LatheGeometry(podPts, 16);
      podGeo.rotateX(Math.PI / 2);
      podGeo.scale(0.92, 1.05, 1);
      const pod = new THREE.Mesh(podGeo, heliBodyMat);
      pod.position.set(0, 0, -2.6 * s);
      group.add(pod);

      const chinGlass = new THREE.Mesh(
        new THREE.SphereGeometry(1.15 * s, 14, 10, 0, Math.PI * 2, 0.15, 1.25),
        glassMat,
      );
      chinGlass.scale.set(0.95, 0.9, 1.45);
      chinGlass.position.set(0, 0.15 * s, -1.65 * s);
      group.add(chinGlass);

      for (const sx of [-0.45 * s, 0.45 * s]) {
        const eng = new THREE.Mesh(
          new THREE.CylinderGeometry(0.32 * s, 0.38 * s, 2.6 * s, 10).rotateX(Math.PI / 2),
          exhaustConeMat,
        );
        eng.position.set(sx, 1.05 * s, 0.4 * s);
        group.add(eng);
      }

      const boom = new THREE.Mesh(
        new THREE.CylinderGeometry(0.22 * s, 0.42 * s, 6.8 * s, 10).rotateX(Math.PI / 2),
        mats.accentMat,
      );
      boom.position.set(0, 0.35 * s, 5.1 * s);
      group.add(boom);

      const vFin = new THREE.Mesh(new THREE.BoxGeometry(0.14 * s, 1.85 * s, 0.9 * s), mats.tailMat);
      vFin.position.set(0, 1.1 * s, 8.2 * s);
      vFin.rotation.x = -0.35;
      group.add(vFin);

      for (const sx of [-1.05 * s, 1.05 * s]) {
        const skid = new THREE.Mesh(
          new THREE.CylinderGeometry(0.08 * s, 0.08 * s, 4.8 * s, 8).rotateX(Math.PI / 2),
          chromeLipMat,
        );
        skid.position.set(sx, -1.45 * s, 0.2 * s);
        group.add(skid);
      }

      rotorMesh = new THREE.Group();
      rotorMesh.position.set(0, 1.72 * s, 0);
      const bladeGeo = new THREE.BoxGeometry(span, 0.07, 0.38);
      for (let b = 0; b < 2; b++) {
        const bladePair = new THREE.Mesh(bladeGeo, exhaustConeMat);
        bladePair.rotation.y = (b * Math.PI) / 2;
        bladePair.position.y = 0.22 * s;
        rotorMesh.add(bladePair);
      }
      const rotorBlur = new THREE.Mesh(
        new THREE.CircleGeometry(span * 0.5, 24).rotateX(-Math.PI / 2),
        propBlurMat,
      );
      rotorBlur.position.y = 0.22 * s;
      rotorMesh.add(rotorBlur);
      group.add(rotorMesh);

      tailRotorMesh = new THREE.Group();
      tailRotorMesh.position.set(0.24 * s, 1.45 * s, 8.35 * s);
      const tBladeGeo = new THREE.BoxGeometry(0.05, 1.9 * s, 0.18);
      for (let b = 0; b < 2; b++) {
        const tb = new THREE.Mesh(tBladeGeo, chromeLipMat);
        tb.rotation.x = (b * Math.PI) / 2;
        tailRotorMesh.add(tb);
      }
      group.add(tailRotorMesh);
    } else if (spec.deckProfile === 'ga') {
      const gaPts = [
        new THREE.Vector2(0.0, 0.0),
        new THREE.Vector2(R * 0.65, L * 0.06),
        new THREE.Vector2(R * 0.96, L * 0.21),
        new THREE.Vector2(R, L * 0.41),
        new THREE.Vector2(R * 0.78, L * 0.62),
        new THREE.Vector2(R * 0.3, L * 0.9),
        new THREE.Vector2(R * 0.1, L),
      ];
      const gaFuseGeo = new THREE.LatheGeometry(gaPts, 16);
      gaFuseGeo.rotateX(Math.PI / 2);
      gaFuseGeo.translate(0, 0, -L * 0.5);
      const fuse = new THREE.Mesh(gaFuseGeo, gaBodyMat);
      group.add(fuse);

      const canopyGlass = new THREE.Mesh(new THREE.SphereGeometry(R * 0.9, 12, 10), glassMat);
      canopyGlass.scale.set(0.92, 0.72, 1.95);
      canopyGlass.position.set(0, R * 0.6, -L * 0.15);
      group.add(canopyGlass);

      const wing = new THREE.Mesh(new THREE.BoxGeometry(span, 0.18, L * 0.19), gaBodyMat);
      wing.position.set(0, R * 0.95, -L * 0.1);
      group.add(wing);

      const vFin = new THREE.Mesh(new THREE.BoxGeometry(0.14, L * 0.2, L * 0.16), mats.accentMat);
      vFin.position.set(0, R * 0.95, L * 0.42);
      vFin.rotation.x = -0.35;
      group.add(vFin);

      const hStab = new THREE.Mesh(new THREE.BoxGeometry(span * 0.31, 0.12, L * 0.11), gaBodyMat);
      hStab.position.set(0, R * 0.25, L * 0.44);
      group.add(hStab);

      const propGrp = new THREE.Group();
      propGrp.position.set(0, 0, -L * 0.51);
      propGrp.add(
        new THREE.Mesh(new THREE.ConeGeometry(R * 0.26, 0.55, 10).rotateX(-Math.PI / 2), chromeLipMat),
      );
      propGrp.add(new THREE.Mesh(new THREE.BoxGeometry(R * 2.5, 0.16, 0.04), intakeDarkMat));
      propGrp.add(new THREE.Mesh(new THREE.CircleGeometry(R * 1.25, 18), propBlurMat));
      group.add(propGrp);
      propMeshes.push(propGrp);
    } else if (spec.deckProfile === 'fighter') {
      // Exact Tactical Fighter Airframe (F-16 / F-35 / F-18)
      const fPts = [
        new THREE.Vector2(0.0, 0.0),
        new THREE.Vector2(R * 0.35, L * 0.06),
        new THREE.Vector2(R * 0.82, L * 0.18),
        new THREE.Vector2(R, L * 0.36),
        new THREE.Vector2(R * 0.96, L * 0.78),
        new THREE.Vector2(R * 0.68, L * 0.96),
        new THREE.Vector2(0.0, L),
      ];
      const fGeo = new THREE.LatheGeometry(fPts, 16);
      fGeo.rotateX(Math.PI / 2);
      fGeo.translate(0, 0, -L * 0.5);
      fGeo.scale(1.18, 0.78, 1);
      group.add(new THREE.Mesh(fGeo, fighterHullMat));

      const bubble = new THREE.Mesh(new THREE.SphereGeometry(R * 0.68, 14, 10), glassMat);
      bubble.scale.set(0.82, 0.72, 2.5);
      bubble.position.set(0, R * 0.62, -L * 0.18);
      group.add(bubble);

      const wingShape = new THREE.Shape();
      wingShape.moveTo(R * 0.85, -L * 0.12);
      wingShape.lineTo(span * 0.5, L * 0.18);
      wingShape.lineTo(span * 0.5, L * 0.26);
      wingShape.lineTo(R * 0.85, L * 0.28);
      wingShape.closePath();
      const wingGeo = new THREE.ExtrudeGeometry(wingShape, { depth: 0.16, bevelEnabled: false });
      wingGeo.rotateX(Math.PI / 2);
      for (const sx of [-1, 1]) {
        const wMesh = new THREE.Mesh(wingGeo, fighterHullMat);
        wMesh.scale.x = sx;
        group.add(wMesh);

        const hStab = new THREE.Mesh(new THREE.BoxGeometry(span * 0.24, 0.1, L * 0.14), fighterHullMat);
        hStab.position.set(sx * (span * 0.18), 0, L * 0.4);
        group.add(hStab);
      }

      if (spec.twinTail) {
        for (const sx of [-1, 1]) {
          const fin = new THREE.Mesh(new THREE.BoxGeometry(0.14, L * 0.18, L * 0.16), fighterHullMat);
          fin.position.set(sx * R * 0.78, R * 1.15, L * 0.36);
          fin.rotation.z = -sx * 0.28;
          fin.rotation.x = -0.35;
          group.add(fin);
        }
      } else {
        const fin = new THREE.Mesh(new THREE.BoxGeometry(0.14, L * 0.21, L * 0.18), fighterHullMat);
        fin.position.set(0, R * 1.25, L * 0.36);
        fin.rotation.x = -0.38;
        group.add(fin);
      }

      const exhaustOffsets = spec.engines === '2-fighter' ? [-R * 0.45, R * 0.45] : [0];
      for (const ex of exhaustOffsets) {
        const nozzle = new THREE.Mesh(
          new THREE.CylinderGeometry(R * 0.46, R * 0.36, 1.3, 12).rotateX(Math.PI / 2),
          exhaustConeMat,
        );
        nozzle.position.set(ex, 0, L * 0.49);
        group.add(nozzle);
      }
    } else {
      // Exact 1:1 Commercial Airliner / Regional Jet / High-Wing Turboprop
      const profile: THREE.Vector2[] = [
        new THREE.Vector2(0.0, 0.0),
        new THREE.Vector2(R * 0.3, L * 0.025),
        new THREE.Vector2(R * 0.66, L * 0.068),
        new THREE.Vector2(R * 0.94, L * 0.125),
        new THREE.Vector2(R, L * 0.19),
        new THREE.Vector2(R, L * 0.74),
        new THREE.Vector2(R * 0.82, L * 0.85),
        new THREE.Vector2(R * 0.46, L * 0.94),
        new THREE.Vector2(R * 0.15, L * 0.995),
        new THREE.Vector2(0.0, L),
      ];
      const fuseGeo = new THREE.LatheGeometry(profile, 24);
      fuseGeo.rotateX(Math.PI / 2);
      fuseGeo.translate(0, 0, -L * 0.5);
      // A380 has taller oval double-deck cross-section
      if (spec.deckProfile === 'a380') {
        fuseGeo.scale(0.95, 1.24, 1);
      }
      const fuseMesh = new THREE.Mesh(fuseGeo, mats.bodyMat);
      group.add(fuseMesh);

      // Iconic Boeing 747 Upper-Deck Hump
      if (spec.deckProfile === 'b747') {
        const humpPts = [
          new THREE.Vector2(0.0, 0.0),
          new THREE.Vector2(R * 0.58, L * 0.05),
          new THREE.Vector2(R * 0.74, L * 0.14),
          new THREE.Vector2(R * 0.72, L * 0.28),
          new THREE.Vector2(R * 0.42, L * 0.36),
          new THREE.Vector2(0.0, L * 0.4),
        ];
        const humpGeo = new THREE.LatheGeometry(humpPts, 16);
        humpGeo.rotateX(Math.PI / 2);
        humpGeo.scale(0.92, 0.78, 1);
        const humpMesh = new THREE.Mesh(humpGeo, mats.bodyMat);
        humpMesh.position.set(0, R * 0.64, -L * 0.44);
        group.add(humpMesh);
      }

      // Belly wingbox fairing
      const fairing = new THREE.Mesh(
        new THREE.CapsuleGeometry(R * 0.82, L * 0.26, 6, 12).rotateX(Math.PI / 2),
        wingMat,
      );
      fairing.scale.set(1.12, 0.52, 1);
      fairing.position.set(0, spec.highWing ? R * 0.68 : -R * 0.68, -L * 0.02);
      group.add(fairing);

      // True Wingspan + Authentic Sweep/Taper + Wingtip Geometry
      const wingRootZ = spec.highWing ? -L * 0.14 : -L * 0.13;
      const wingSweepBack = spec.highWing ? L * 0.06 : L * 0.23;
      const rootChord = L * (spec.deckProfile === 'widebody' || spec.deckProfile === 'a380' || spec.deckProfile === 'b747' ? 0.21 : 0.18);
      const tipChord = rootChord * (spec.wingtip === 'raked' ? 0.24 : 0.34);

      const wingShape = new THREE.Shape();
      wingShape.moveTo(R * 0.72, wingRootZ);
      wingShape.lineTo(span * 0.5, wingRootZ + wingSweepBack);
      wingShape.lineTo(span * 0.5, wingRootZ + wingSweepBack + tipChord);
      wingShape.lineTo(R * 0.72, wingRootZ + rootChord);
      wingShape.closePath();

      const wingThick = Math.max(0.28, R * 0.22);
      const wingGeo = new THREE.ExtrudeGeometry(wingShape, {
        depth: wingThick,
        bevelEnabled: true,
        bevelSegments: 1,
        bevelSize: wingThick * 0.16,
        bevelThickness: wingThick * 0.16,
      });
      wingGeo.rotateX(Math.PI / 2);

      const wingY = spec.highWing ? R * 0.88 : -R * 0.38;
      const dihedral = spec.highWing ? 0.015 : 0.05;
      const tipY = wingY + span * 0.5 * Math.sin(dihedral);

      for (const sx of [-1, 1]) {
        const wMesh = new THREE.Mesh(wingGeo, wingMat);
        wMesh.scale.x = sx;
        wMesh.position.set(0, wingY, 0);
        wMesh.rotation.z = sx * dihedral;
        group.add(wMesh);

        if (spec.wingtip === 'sharklet' || spec.wingtip === 'winglets') {
          const wlH = spec.wingtip === 'sharklet' ? R * 1.35 : R * 1.15;
          const winglet = new THREE.Mesh(
            new THREE.BoxGeometry(0.18, wlH, tipChord * 0.92),
            mats.accentMat,
          );
          winglet.position.set(
            sx * (span * 0.5 + 0.18),
            tipY + wlH * 0.45,
            wingRootZ + wingSweepBack + tipChord * 0.5,
          );
          winglet.rotation.z = -sx * 0.32;
          winglet.rotation.y = sx * 0.14;
          group.add(winglet);
        } else if (spec.wingtip === 'raked') {
          const raked = new THREE.Mesh(
            new THREE.BoxGeometry(R * 1.4, wingThick * 0.6, tipChord * 0.65),
            wingMat,
          );
          raked.position.set(
            sx * (span * 0.5 + R * 0.5),
            tipY + 0.1,
            wingRootZ + wingSweepBack + tipChord * 0.72,
          );
          raked.rotation.y = -sx * 0.58;
          group.add(raked);
        }
      }

      // Vertical Tailfin Painted with Exact Airline Emblem Texture!
      const vFinHeight = R * (spec.tTail ? 2.85 : 3.25);
      const vFinChord = L * 0.17;
      const vFinGeo = new THREE.PlaneGeometry(vFinChord, vFinHeight);
      // Skew/taper fin vertices cleanly so UVs stretch cleanly across the painted airline emblem!
      const posAttr = vFinGeo.attributes.position as THREE.BufferAttribute;
      for (let i = 0; i < posAttr.count; i++) {
        const vx = posAttr.getX(i);
        const vy = posAttr.getY(i);
        if (vy > 0) {
          posAttr.setX(i, vx * 0.62 + vFinChord * 0.36);
        }
      }
      vFinGeo.computeVertexNormals();
      vFinGeo.rotateY(Math.PI / 2);

      // Extruded thin double-sided tail fin slab carrying airline tail livery
      const finMatDouble = mats.tailMat.clone();
      finMatDouble.side = THREE.DoubleSide;
      const vFin = new THREE.Mesh(vFinGeo, finMatDouble);
      vFin.position.set(0, R * 0.7 + vFinHeight * 0.48, L * 0.41);
      group.add(vFin);

      // Horizontal Stabilizer (conventional OR T-tail top mounted)
      const hStabSpan = span * 0.36;
      const hStabShape = new THREE.Shape();
      hStabShape.moveTo(R * 0.25, 0);
      hStabShape.lineTo(hStabSpan * 0.5, L * 0.065);
      hStabShape.lineTo(hStabSpan * 0.5, L * 0.105);
      hStabShape.lineTo(R * 0.25, L * 0.085);
      hStabShape.closePath();
      const hStabGeo = new THREE.ExtrudeGeometry(hStabShape, { depth: 0.22, bevelEnabled: false });
      hStabGeo.rotateX(Math.PI / 2);

      const hStabY = spec.tTail ? R * 0.7 + vFinHeight * 0.94 : R * 0.32;
      const hStabZ = spec.tTail ? L * 0.44 : L * 0.41;
      for (const sx of [-1, 1]) {
        const hs = new THREE.Mesh(hStabGeo, wingMat);
        hs.scale.x = sx;
        hs.position.set(0, hStabY, hStabZ);
        hs.rotation.z = sx * (spec.tTail ? -0.04 : 0.06);
        group.add(hs);
      }

      // Engines: 4-wing, 2-wing (w/ optional 787/MAX chevrons), 2-rear, or 2-prop turboprops!
      if (spec.engines === '2-prop') {
        const engRad = R * 0.38;
        const cowlGeo = new THREE.CylinderGeometry(engRad, engRad * 0.85, L * 0.16, 12).rotateX(
          Math.PI / 2,
        );
        for (const sx of [-1, 1]) {
          const ex = sx * span * 0.17;
          const eng = new THREE.Mesh(cowlGeo, mats.accentMat);
          eng.position.set(ex, wingY - 0.15, wingRootZ - L * 0.01);
          group.add(eng);

          const propGrp = new THREE.Group();
          propGrp.position.set(ex, wingY - 0.15, wingRootZ - L * 0.1);
          propGrp.add(
            new THREE.Mesh(new THREE.ConeGeometry(engRad * 0.45, 0.65, 10).rotateX(-Math.PI / 2), chromeLipMat),
          );
          propGrp.add(new THREE.Mesh(new THREE.BoxGeometry(3.8, 0.2, 0.05), intakeDarkMat));
          propGrp.add(new THREE.Mesh(new THREE.BoxGeometry(0.2, 3.8, 0.05), intakeDarkMat));
          propGrp.add(new THREE.Mesh(new THREE.CircleGeometry(1.9, 18), propBlurMat));
          group.add(propGrp);
          propMeshes.push(propGrp);
        }
      } else {
        const enginePositions: Array<[number, number, number]> =
          spec.engines === '4-wing'
            ? [
                [-span * 0.21, wingY - R * 0.52, wingRootZ + L * 0.04],
                [-span * 0.36, wingY - R * 0.36, wingRootZ + L * 0.11],
                [span * 0.21, wingY - R * 0.52, wingRootZ + L * 0.04],
                [span * 0.36, wingY - R * 0.36, wingRootZ + L * 0.11],
              ]
            : spec.engines === '2-rear'
              ? [
                  [-R * 1.42, R * 0.28, L * 0.28],
                  [R * 1.42, R * 0.28, L * 0.28],
                ]
              : [
                  [-span * 0.19, wingY - R * 0.52, wingRootZ + L * 0.03],
                  [span * 0.19, wingY - R * 0.52, wingRootZ + L * 0.03],
                ];

        const engRad =
          spec.deckProfile === 'regional'
            ? R * 0.52
            : spec.deckProfile === 'widebody' || spec.deckProfile === 'a380' || spec.deckProfile === 'b747'
              ? R * 0.56
              : R * 0.58;
        const engLen = engRad * 3.6;
        const cowlGeo = new THREE.CylinderGeometry(engRad, engRad * 0.88, engLen, 14).rotateX(
          Math.PI / 2,
        );
        const lipGeo = new THREE.TorusGeometry(engRad * 0.96, engRad * 0.11, 8, 16);
        const coreGeo = new THREE.ConeGeometry(engRad * 0.54, engLen * 0.42, 12).rotateX(Math.PI / 2);
        const fanGeo = new THREE.CircleGeometry(engRad * 0.88, 12);
        const spinnerGeo = new THREE.ConeGeometry(engRad * 0.26, engLen * 0.18, 10).rotateX(
          -Math.PI / 2,
        );

        for (const [ex, ey, ez] of enginePositions) {
          const engGroup = new THREE.Group();
          engGroup.position.set(ex, ey, ez);

          const pylon = new THREE.Mesh(
            new THREE.BoxGeometry(0.28, engRad * 0.95, engLen * 0.65),
            wingMat,
          );
          pylon.position.set(
            spec.engines === '2-rear' ? (ex < 0 ? engRad * 0.6 : -engRad * 0.6) : 0,
            spec.engines === '2-rear' ? 0 : engRad * 0.68,
            engLen * 0.1,
          );
          engGroup.add(pylon);

          engGroup.add(new THREE.Mesh(cowlGeo, spec.chevronNacelles ? mats.accentMat : engineCowlingMat));

          const lip = new THREE.Mesh(lipGeo, chromeLipMat);
          lip.position.z = -engLen * 0.5;
          engGroup.add(lip);

          const darkFan = new THREE.Mesh(fanGeo, intakeDarkMat);
          darkFan.position.z = -engLen * 0.46;
          engGroup.add(darkFan);

          const spinner = new THREE.Mesh(spinnerGeo, chromeLipMat);
          spinner.position.z = -engLen * 0.5;
          engGroup.add(spinner);
          fanSpinners.push(spinner);

          const core = new THREE.Mesh(coreGeo, exhaustConeMat);
          core.position.z = engLen * 0.56;
          engGroup.add(core);

          group.add(engGroup);
        }
      }

      // High-altitude Twin Condensation Contrails
      const trailGeo = new THREE.CylinderGeometry(0.32, 2.8, 260, 6, 1, true).rotateX(Math.PI / 2);
      trailGeo.translate(0, 0, 130 + L * 0.55);
      contrailMesh = new THREE.Mesh(trailGeo, contrailMat);
      contrailMesh.visible = false;
      group.add(contrailMesh);
    }

    // Retractable Tricycle Landing Gear proportional to true fuselage radius
    const gearGroup = new THREE.Group();
    const strutH = Math.max(1.2, R * 1.15);
    const gearStrutGeo = new THREE.CylinderGeometry(0.14, 0.12, strutH, 6);
    const wheelRad = Math.max(0.3, R * 0.25);
    const wheelGeo = new THREE.CylinderGeometry(wheelRad, wheelRad, wheelRad * 0.72, 10).rotateZ(
      Math.PI / 2,
    );
    const gearPositions: Array<[number, number]> =
      spec.deckProfile === 'heli'
        ? []
        : [
            [0, -L * 0.36],
            [-R * 1.5, L * 0.04],
            [R * 1.5, L * 0.04],
          ];
    for (const [gx, gz] of gearPositions) {
      const strut = new THREE.Mesh(gearStrutGeo, chromeLipMat);
      strut.position.set(gx, -R * 0.85 - strutH * 0.45, gz);
      gearGroup.add(strut);
      const w = new THREE.Mesh(wheelGeo, wheelMat);
      w.position.set(gx, -R * 0.85 - strutH, gz);
      gearGroup.add(w);
    }
    group.add(gearGroup);

    // Nav lights at exact wingtips + Anti-collision strobe/beacon + Landing Beam
    const tipZ = spec.deckProfile === 'ga' || spec.highWing ? -L * 0.08 : L * 0.14;
    if (spec.deckProfile !== 'heli') {
      const navRad = Math.max(0.24, span * 0.011);
      const portNav = new THREE.Mesh(
        new THREE.SphereGeometry(navRad, 6, 6),
        new THREE.MeshBasicMaterial({ color: 0xef4444 }),
      );
      portNav.position.set(-span * 0.5, 0.2, tipZ);
      group.add(portNav);

      const starNav = new THREE.Mesh(
        new THREE.SphereGeometry(navRad, 6, 6),
        new THREE.MeshBasicMaterial({ color: 0x10b981 }),
      );
      starNav.position.set(span * 0.5, 0.2, tipZ);
      group.add(starNav);
    }

    const strobeMesh = new THREE.Mesh(
      new THREE.SphereGeometry(Math.max(0.3, R * 0.22), 6, 6),
      new THREE.MeshBasicMaterial({ color: 0xffffff }),
    );
    strobeMesh.position.set(0, R * 1.2, 0);
    group.add(strobeMesh);

    const beaconMesh = new THREE.Mesh(
      new THREE.SphereGeometry(Math.max(0.26, R * 0.2), 6, 6),
      new THREE.MeshBasicMaterial({ color: 0xef4444 }),
    );
    beaconMesh.position.set(0, -R * 1.08, 0);
    group.add(beaconMesh);

    const beamGeo = new THREE.ConeGeometry(Math.max(2.2, R * 1.8), 68, 10, 1, true);
    beamGeo.rotateX(Math.PI / 2);
    beamGeo.translate(0, 0, -34);
    const landingBeam = new THREE.Mesh(
      beamGeo,
      new THREE.MeshBasicMaterial({
        color: 0xfef3c7,
        transparent: true,
        opacity: 0.22,
        depthWrite: false,
        side: THREE.DoubleSide,
      }),
    );
    landingBeam.position.set(0, -R * 0.7, -L * 0.46);
    group.add(landingBeam);

    return {
      group,
      gearGroup,
      landingBeam,
      strobeMesh,
      beaconMesh,
      contrailMesh,
      rotorMesh,
      tailRotorMesh,
      propMeshes,
      fanSpinners,
    };
  }

  const sharedMats = new Set<THREE.Material>([
    wingMat,
    engineCowlingMat,
    chromeLipMat,
    intakeDarkMat,
    exhaustConeMat,
    glassMat,
    fighterHullMat,
    gaBodyMat,
    heliBodyMat,
    propBlurMat,
    wheelMat,
    contrailMat,
  ]);

  const disposeEntry = (entry: TrafficMeshEntry) => {
    root.remove(entry.group);
    entry.group.traverse((obj) => {
      if (obj instanceof THREE.Mesh) {
        obj.geometry.dispose();
        const isLiveryMat = Array.from(liveryMaterialCache.values()).some(
          (lm) => lm.bodyMat === obj.material || lm.tailMat === obj.material || lm.accentMat === obj.material,
        );
        if (!Array.isArray(obj.material) && !sharedMats.has(obj.material) && !isLiveryMat) {
          obj.material.dispose();
        }
      }
    });
  };

  const updateTrafficList = (flights: LiveTrafficFlight[]) => {
    const keep = new Set<string>();
    const now = performance.now();

    for (const f of flights) {
      keep.add(f.hex);
      const spec = resolveAircraftSpec(f.aircraftType, f.category);
      const livery = resolveAirlineLivery(f.callsign, f.hex, f.airlineCode);
      const existing = entries.get(f.hex);

      if (existing && existing.specIcao === spec.icao && existing.liveryCode === livery.code) {
        existing.data = f;
        existing.currentLat = f.lat;
        existing.currentLng = f.lng;
        existing.currentAltFt = f.altitudeFt;
        existing.lastServerSyncMs = now;
      } else {
        if (existing) {
          disposeEntry(existing);
          entries.delete(f.hex);
        }
        const built = buildExactAircraftMesh(spec, livery);
        root.add(built.group);
        entries.set(f.hex, {
          hex: f.hex,
          specIcao: spec.icao,
          liveryCode: livery.code,
          group: built.group,
          gearGroup: built.gearGroup,
          landingBeam: built.landingBeam,
          strobeMesh: built.strobeMesh,
          beaconMesh: built.beaconMesh,
          contrailMesh: built.contrailMesh,
          rotorMesh: built.rotorMesh,
          tailRotorMesh: built.tailRotorMesh,
          propMeshes: built.propMeshes,
          fanSpinners: built.fanSpinners,
          data: f,
          currentLat: f.lat,
          currentLng: f.lng,
          currentAltFt: f.altitudeFt,
          lastServerSyncMs: now,
        });
      }
    }

    for (const [hex, entry] of entries.entries()) {
      if (!keep.has(hex)) {
        disposeEntry(entry);
        entries.delete(hex);
      }
    }
  };

  const eulerScratch = new THREE.Euler(0, 0, 0, 'YXZ');

  const stepAndRender = (
    dt: number,
    elapsed: number,
    originLat: number,
    originLng: number,
    baselineElevationM: number,
    sampleGroundY?: (x: number, z: number) => number,
  ): LiveTrafficFlight[] => {
    const clampedDt = Math.min(dt, 0.05);
    const updatedList: LiveTrafficFlight[] = [];

    for (const entry of entries.values()) {
      const f = entry.data;
      const mps = f.speedKnots * METERS_PER_SECOND_PER_KNOT;
      const hdgRad = (f.headingDeg * Math.PI) / 180;
      const dNorth = Math.cos(hdgRad) * mps * clampedDt;
      const dEast = Math.sin(hdgRad) * mps * clampedDt;
      entry.currentLat += dNorth / 111320;
      entry.currentLng +=
        dEast / (111320 * Math.max(0.2, Math.cos((entry.currentLat * Math.PI) / 180)));

      const isLanding = f.phase === 'LANDING' || f.hex.startsWith('rwy-inc-');
      entry.currentAltFt = Math.max(
        isLanding ? 0 : 120,
        entry.currentAltFt + (f.verticalRateFpm / 60) * clampedDt,
      );

      const { x, z } = latLngToLocalMeters(entry.currentLat, entry.currentLng, originLat, originLng);
      const localGroundY = sampleGroundY ? sampleGroundY(x, z) : 0;
      const minY = isLanding ? localGroundY + 2.8 : localGroundY + 60;
      const y = Math.max(minY, entry.currentAltFt * 0.3048 - baselineElevationM);

      entry.group.position.set(x, y, z);
      const pitchRad =
        isLanding && y <= localGroundY + 3.5
          ? 0.02
          : THREE.MathUtils.clamp((f.verticalRateFpm / 3200) * 0.16, -0.22, 0.24);
      const rollRad = (f.rollDeg * Math.PI) / 180;
      eulerScratch.set(pitchRad, -hdgRad, -rollRad, 'YXZ');
      entry.group.quaternion.setFromEuler(eulerScratch);

      const isApproaching =
        entry.currentAltFt < 4200 || f.phase === 'LANDING' || f.phase === 'APPROACH';
      entry.gearGroup.visible = isApproaching;
      entry.landingBeam.visible = isApproaching;

      if (entry.contrailMesh) {
        entry.contrailMesh.visible = entry.currentAltFt >= 18500;
      }

      const phaseOffset = (entry.hex.charCodeAt(0) || 0) * 0.37;
      entry.strobeMesh.visible = Math.sin(elapsed * 6.5 + phaseOffset) > 0.85;
      entry.beaconMesh.visible = Math.sin(elapsed * 3.8 + phaseOffset * 1.4) > 0.65;

      if (entry.rotorMesh) {
        entry.rotorMesh.rotation.y += clampedDt * 26;
      }
      if (entry.tailRotorMesh) {
        entry.tailRotorMesh.rotation.x += clampedDt * 38;
      }
      for (const p of entry.propMeshes) {
        p.rotation.z += clampedDt * 45;
      }
      for (const s of entry.fanSpinners) {
        s.rotation.z += clampedDt * 32;
      }

      updatedList.push({
        ...f,
        lat: entry.currentLat,
        lng: entry.currentLng,
        altitudeFt: Math.round(entry.currentAltFt),
        x,
        y,
        z,
      });
    }

    return updatedList;
  };

  const setNightFactor = (nightRatio: number) => {
    const n = THREE.MathUtils.clamp(nightRatio, 0, 1);
    for (const lm of liveryMaterialCache.values()) {
      lm.bodyMat.emissiveIntensity = 0.14 + n * 1.25;
    }
  };

  const dispose = () => {
    updateTrafficList([]);
    for (const t of disposableTextures) t.dispose();
    for (const lm of liveryMaterialCache.values()) {
      lm.bodyMat.dispose();
      lm.tailMat.dispose();
      lm.accentMat.dispose();
    }
    liveryMaterialCache.clear();
    for (const m of sharedMats) m.dispose();
    scene.remove(root);
  };

  return { updateTrafficList, setNightFactor, stepAndRender, dispose };
}
