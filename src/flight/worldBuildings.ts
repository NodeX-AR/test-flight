import * as THREE from 'three';
import { latLngToTileFloat, tileMetricsMeters } from './geoTiles';
import type { AirportFeature, BuildingCollider } from './types';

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
  syncAround: (
    lat: number,
    lng: number,
    originLat: number,
    originLng: number,
    sampleGroundY: (x: number, z: number) => number,
  ) => void;
  setNightFactor: (nightRatio: number) => void;
  getColliders: () => BuildingCollider[];
  getAirports: () => AirportFeature[];
  clear: () => void;
  dispose: () => void;
}

function createBuildingFacadeTextures(): {
  dayTex: THREE.CanvasTexture;
  emissiveTex: THREE.CanvasTexture;
} {
  const dayCanvas = document.createElement('canvas');
  dayCanvas.width = 128;
  dayCanvas.height = 256;
  const dCtx = dayCanvas.getContext('2d');

  const emCanvas = document.createElement('canvas');
  emCanvas.width = 128;
  emCanvas.height = 256;
  const eCtx = emCanvas.getContext('2d');

  if (dCtx && eCtx) {
    dCtx.fillStyle = '#64748b';
    dCtx.fillRect(0, 0, 128, 256);
    eCtx.fillStyle = '#000000';
    eCtx.fillRect(0, 0, 128, 256);

    for (let row = 0; row < 32; row++) {
      const y = row * 8 + 2;
      // Floor slab mullion band
      dCtx.fillStyle = '#475569';
      dCtx.fillRect(0, row * 8, 128, 2);

      for (let col = 0; col < 16; col++) {
        const x = col * 8 + 1;
        const hash = Math.abs(Math.sin(row * 19.3 + col * 37.7));
        dCtx.fillStyle = hash > 0.55 ? '#94a3b8' : '#334155';
        dCtx.fillRect(x, y, 6, 5);

        if (hash > 0.58) {
          eCtx.fillStyle = hash > 0.85 ? '#fef3c7' : '#bae6fd';
          eCtx.fillRect(x, y, 6, 5);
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

  return { dayTex, emissiveTex };
}

function createRunwaySurfaceTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 128;
  canvas.height = 512;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.fillStyle = '#1e242d';
    ctx.fillRect(0, 0, 128, 512);
    // Edge white lines
    ctx.fillStyle = '#e2e8f0';
    ctx.fillRect(6, 0, 4, 512);
    ctx.fillRect(118, 0, 4, 512);
    // Centerline dashed stripe
    for (let y = 12; y < 500; y += 36) {
      ctx.fillRect(61, y, 6, 20);
    }
    // Threshold piano keys at both ends
    for (let k = 0; k < 6; k++) {
      ctx.fillRect(16 + k * 17, 10, 9, 28);
      ctx.fillRect(16 + k * 17, 474, 9, 28);
    }
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  return tex;
}

export function createWorldObjectsManager(
  scene: THREE.Scene,
  isSoftwareGl: boolean,
): WorldObjectsManager {
  const root = new THREE.Group();
  scene.add(root);

  const { dayTex, emissiveTex } = createBuildingFacadeTextures();
  const runwayTex = createRunwaySurfaceTexture();

  const buildingMat = new THREE.MeshStandardMaterial({
    map: dayTex,
    emissiveMap: emissiveTex,
    emissive: new THREE.Color(0xffeedd),
    emissiveIntensity: 0.15,
    roughness: 0.42,
    metalness: 0.35,
  });

  const roofBeaconMat = new THREE.MeshBasicMaterial({ color: 0xef4444 });
  const runwayMat = new THREE.MeshStandardMaterial({
    map: runwayTex,
    roughness: 0.85,
    metalness: 0.05,
    polygonOffset: true,
    polygonOffsetFactor: -2,
  });
  const unitBoxGeo = new THREE.BoxGeometry(1, 1, 1);

  const buildingTiles = new Map<string, LoadedWorldFeatureTile>();
  const runwayTiles = new Map<string, LoadedWorldFeatureTile>();

  let flatColliders: BuildingCollider[] = [];
  let flatAirports: AirportFeature[] = [];

  const rebuildFlatCaches = () => {
    const nextCols: BuildingCollider[] = [];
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

  const loadZ14BuildingTile = (
    tx: number,
    ty: number,
    originLat: number,
    originLng: number,
    sampleGroundY: (x: number, z: number) => number,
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
        if (entry.disposed || !data || !data.buildings.length) return;

        const maxBuildings = isSoftwareGl ? 120 : 280;
        const list = data.buildings.slice(0, maxBuildings);
        const inst = new THREE.InstancedMesh(unitBoxGeo, buildingMat, list.length);
        inst.frustumCulled = false;

        const dummy = new THREE.Object3D();
        const tint = new THREE.Color();
        const roofBeaconPositions: Array<[number, number, number]> = [];

        for (let i = 0; i < list.length; i++) {
          const b = list[i];
          const lx = (b.cx - 0.5) * tileSizeM;
          const lz = (b.cz - 0.5) * tileSizeM;
          const wx = centerX + lx;
          const wz = centerZ + lz;
          const groundY = sampleGroundY(wx, wz);

          const wM = Math.max(8, b.halfW * 2 * tileSizeM);
          const dM = Math.max(8, b.halfD * 2 * tileSizeM);
          const hM = Math.max(6, b.heightM - b.minHeightM);
          const baseY = groundY + b.minHeightM;

          dummy.position.set(lx, baseY + hM * 0.5, lz);
          dummy.rotation.set(0, -b.angleRad, 0);
          dummy.scale.set(wM, hM, dM);
          dummy.updateMatrix();
          inst.setMatrixAt(i, dummy.matrix);

          if (b.color) {
            tint.set(b.color).lerp(new THREE.Color('#cbd5e1'), 0.35);
          } else {
            const shade = 0.72 + ((i * 17) % 28) * 0.01;
            tint.setRGB(shade, shade * 1.02, shade * 1.06);
          }
          inst.setColorAt(i, tint);

          if (hM >= 85) {
            roofBeaconPositions.push([lx, baseY + hM + 1.5, lz]);
          }

          entry.colliders.push({
            id: `${key}:${i}`,
            minX: wx - wM * 0.5,
            maxX: wx + wM * 0.5,
            minZ: wz - dM * 0.5,
            maxZ: wz + dM * 0.5,
            baseY,
            topY: baseY + hM,
          });
        }

        inst.instanceMatrix.needsUpdate = true;
        if (inst.instanceColor) inst.instanceColor.needsUpdate = true;
        group.add(inst);

        if (roofBeaconPositions.length > 0) {
          const beaconGeo = new THREE.SphereGeometry(2.2, 6, 6);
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

        for (const a of data.airports) {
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

        for (const rw of data.runways) {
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
          const groundY = sampleGroundY(centerX + mx, centerZ + mz) + 1.2;
          const angle = Math.atan2(x1 - x0, z1 - z0);

          const stripGeo = new THREE.PlaneGeometry(46, len);
          stripGeo.rotateX(-Math.PI / 2);
          const strip = new THREE.Mesh(stripGeo, runwayMat);
          strip.position.set(mx, groundY, mz);
          strip.rotation.y = angle;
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
        if (obj.geometry !== unitBoxGeo) {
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
  ) => {
    // 3x3 z14 tile grid (~7km x 7km) for dense real-world 3D OSM skyscrapers & blocks
    const { tx: bTx, ty: bTy } = latLngToTileFloat(lat, lng, 14);
    const keepB = new Set<string>();
    const n14 = Math.pow(2, 14);
    for (let dy = -1; dy <= 1; dy++) {
      for (let dx = -1; dx <= 1; dx++) {
        const wx = ((bTx + dx) % n14 + n14) % n14;
        const wy = bTy + dy;
        if (wy >= 0 && wy < n14) {
          keepB.add(`14:${wx}:${wy}`);
          loadZ14BuildingTile(wx, wy, originLat, originLng, sampleGroundY);
        }
      }
    }
    for (const [k, e] of buildingTiles.entries()) {
      if (!keepB.has(k)) {
        disposeTileGroup(e);
        buildingTiles.delete(k);
      }
    }

    // 3x3 z13 tile grid for global airport labels & runways
    const { tx: aTx, ty: aTy } = latLngToTileFloat(lat, lng, 13);
    const keepA = new Set<string>();
    const n13 = Math.pow(2, 13);
    for (let dy = -1; dy <= 1; dy++) {
      for (let dx = -1; dx <= 1; dx++) {
        const wx = ((aTx + dx) % n13 + n13) % n13;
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
    buildingMat.emissiveIntensity = 0.08 + Math.max(0, Math.min(1, nightRatio)) * 0.95;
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
    unitBoxGeo.dispose();
    dayTex.dispose();
    emissiveTex.dispose();
    runwayTex.dispose();
    buildingMat.dispose();
    roofBeaconMat.dispose();
    runwayMat.dispose();
    scene.remove(root);
  };

  return {
    syncAround,
    setNightFactor,
    getColliders: () => flatColliders,
    getAirports: () => flatAirports,
    clear,
    dispose,
  };
}
