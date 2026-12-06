import * as THREE from 'three';
import { latLngToLocalMeters } from './geoTiles';
import type { BuildingCollider } from './types';

export interface IconicLandmarkDef {
  id: string;
  name: string;
  lat: number;
  lng: number;
  exclusionRadiusM: number;
  maxHeightM: number;
  colliderHalfExtentM: number;
  build: (
    glassMat: THREE.MeshStandardMaterial,
    stoneMat: THREE.MeshStandardMaterial,
    steelMat: THREE.MeshStandardMaterial,
    accentMat: THREE.MeshStandardMaterial,
    beaconMat: THREE.MeshBasicMaterial,
    isSoftwareGl: boolean,
  ) => THREE.Group;
}

const ICONIC_LANDMARKS: IconicLandmarkDef[] = [
  {
    id: 'burj-khalifa',
    name: 'Burj Khalifa (828m)',
    lat: 25.1972,
    lng: 55.2744,
    exclusionRadiusM: 175,
    maxHeightM: 828,
    colliderHalfExtentM: 68,
    build: (glassMat, _stoneMat, steelMat, _accentMat, beaconMat, isSoftwareGl) => {
      const g = new THREE.Group();
      const burjGlass = glassMat.clone();
      burjGlass.color.setHex(0xbcd4e6);
      burjGlass.metalness = 0.82;
      burjGlass.roughness = 0.22;

      // Central hexagonal core shaft rising to 585m
      const coreMesh = new THREE.Mesh(
        new THREE.CylinderGeometry(7.5, 19, 585, 6),
        burjGlass,
      );
      coreMesh.position.y = 292.5;
      coreMesh.castShadow = !isSoftwareGl;
      g.add(coreMesh);

      // 3-lobed Y-plan spiraling stepped wings (26 tiers scaled seamlessly to 584m!)
      const wingLengths = [64, 56, 48, 40, 33, 27, 21, 16];
      const wingHeights = [110, 175, 240, 310, 380, 445, 510, 565];
      for (let tier = 0; tier < wingHeights.length; tier++) {
        const h = wingHeights[tier];
        const rad = wingLengths[tier];
        for (let w = 0; w < 3; w++) {
          const ang = (w * Math.PI * 2) / 3 + tier * 0.04;
          const lobeH = h;
          const lobeW = Math.max(8, 22 - tier * 1.6);
          const lobeD = rad;
          const lobe = new THREE.Mesh(
            new THREE.CylinderGeometry(lobeW * 0.44, lobeW * 0.56, lobeH, 8),
            burjGlass,
          );
          lobe.scale.set(1, 1, lobeD / lobeW);
          const dist = lobeD * 0.45;
          lobe.position.set(Math.sin(ang) * dist, lobeH * 0.5, Math.cos(ang) * dist);
          lobe.rotation.y = ang;
          lobe.castShadow = !isSoftwareGl;
          g.add(lobe);
        }
      }

      // Telescoping Spire Crown (585m -> 828m)
      const upperSpireBase = new THREE.Mesh(
        new THREE.CylinderGeometry(4.2, 8.2, 115, 8),
        steelMat,
      );
      upperSpireBase.position.y = 585 + 57.5;
      g.add(upperSpireBase);

      const needle = new THREE.Mesh(
        new THREE.CylinderGeometry(0.45, 4.0, 128, 8),
        steelMat,
      );
      needle.position.y = 700 + 64;
      g.add(needle);

      const beacon = new THREE.Mesh(new THREE.SphereGeometry(2.6, 8, 8), beaconMat);
      beacon.position.y = 829;
      g.add(beacon);

      return g;
    },
  },
  {
    id: 'burj-al-arab',
    name: 'Burj Al Arab (321m)',
    lat: 25.1412,
    lng: 55.1852,
    exclusionRadiusM: 120,
    maxHeightM: 321,
    colliderHalfExtentM: 48,
    build: (_glassMat, stoneMat, steelMat, _accentMat, beaconMat, isSoftwareGl) => {
      const g = new THREE.Group();
      const whiteSail = stoneMat.clone();
      whiteSail.color.setHex(0xf8fafc);

      const atriumGlass = _glassMat.clone();
      atriumGlass.color.setHex(0x60a5fa);

      const island = new THREE.Mesh(new THREE.CylinderGeometry(72, 80, 6, 16), stoneMat);
      island.position.y = 3;
      g.add(island);

      const sailBody = new THREE.Mesh(new THREE.CylinderGeometry(18, 42, 260, 12), whiteSail);
      sailBody.scale.set(0.55, 1, 1.35);
      sailBody.position.y = 132;
      sailBody.castShadow = !isSoftwareGl;
      g.add(sailBody);

      const glassCurve = new THREE.Mesh(new THREE.BoxGeometry(28, 240, 26), atriumGlass);
      glassCurve.position.set(14, 125, 0);
      g.add(glassCurve);

      // Iconic Exoskeleton V-Struts & Rooftop Helipad
      for (const sz of [-22, 22]) {
        const strut = new THREE.Mesh(new THREE.BoxGeometry(8, 265, 6), steelMat);
        strut.position.set(0, 134, sz);
        strut.rotation.x = sz < 0 ? 0.12 : -0.12;
        g.add(strut);
      }

      const helipad = new THREE.Mesh(new THREE.CylinderGeometry(13, 10, 3, 16), steelMat);
      helipad.position.set(28, 212, 0);
      g.add(helipad);

      const mast = new THREE.Mesh(new THREE.CylinderGeometry(0.6, 2.2, 62, 8), steelMat);
      mast.position.set(0, 290, 0);
      g.add(mast);

      const beacon = new THREE.Mesh(new THREE.SphereGeometry(2, 6, 6), beaconMat);
      beacon.position.y = 321;
      g.add(beacon);
      return g;
    },
  },
  {
    id: 'one-wtc',
    name: 'One World Trade Center (541m)',
    lat: 40.7127,
    lng: -74.0134,
    exclusionRadiusM: 120,
    maxHeightM: 541,
    colliderHalfExtentM: 36,
    build: (glassMat, _stoneMat, steelMat, _accentMat, beaconMat, isSoftwareGl) => {
      const g = new THREE.Group();
      const wtcMat = glassMat.clone();
      wtcMat.color.setHex(0x93c5fd);
      wtcMat.metalness = 0.85;

      const podium = new THREE.Mesh(new THREE.BoxGeometry(62, 56, 62), steelMat);
      podium.position.y = 28;
      podium.castShadow = !isSoftwareGl;
      g.add(podium);

      const shaft = new THREE.Mesh(new THREE.CylinderGeometry(22, 32, 360, 8), wtcMat);
      shaft.position.y = 56 + 180;
      shaft.rotation.y = Math.PI / 8;
      shaft.castShadow = !isSoftwareGl;
      g.add(shaft);

      const ring = new THREE.Mesh(new THREE.CylinderGeometry(23, 23, 12, 16), steelMat);
      ring.position.y = 417;
      g.add(ring);

      const spire = new THREE.Mesh(new THREE.CylinderGeometry(0.6, 3.2, 124, 8), steelMat);
      spire.position.y = 417 + 62;
      g.add(spire);

      const beacon = new THREE.Mesh(new THREE.SphereGeometry(2.4, 8, 8), beaconMat);
      beacon.position.y = 541;
      g.add(beacon);
      return g;
    },
  },
  {
    id: 'empire-state',
    name: 'Empire State Building (443m)',
    lat: 40.7484,
    lng: -73.9857,
    exclusionRadiusM: 115,
    maxHeightM: 443,
    colliderHalfExtentM: 46,
    build: (_glassMat, stoneMat, steelMat, _accentMat, beaconMat, isSoftwareGl) => {
      const g = new THREE.Group();
      const limestone = stoneMat.clone();
      limestone.color.setHex(0xc8c3ba);

      const base = new THREE.Mesh(new THREE.BoxGeometry(92, 32, 58), limestone);
      base.position.y = 16;
      g.add(base);

      const mid = new THREE.Mesh(new THREE.BoxGeometry(58, 260, 44), limestone);
      mid.position.y = 32 + 130;
      mid.castShadow = !isSoftwareGl;
      g.add(mid);

      const upper = new THREE.Mesh(new THREE.BoxGeometry(34, 88, 32), limestone);
      upper.position.y = 292 + 44;
      g.add(upper);

      const mast = new THREE.Mesh(new THREE.CylinderGeometry(1.2, 8.5, 62, 10), steelMat);
      mast.position.y = 381 + 31;
      g.add(mast);

      const beacon = new THREE.Mesh(new THREE.SphereGeometry(2.2, 8, 8), beaconMat);
      beacon.position.y = 443;
      g.add(beacon);
      return g;
    },
  },
  {
    id: 'eiffel-tower',
    name: 'Eiffel Tower (330m)',
    lat: 48.8584,
    lng: 2.2945,
    exclusionRadiusM: 120,
    maxHeightM: 330,
    colliderHalfExtentM: 58,
    build: (_glassMat, _stoneMat, steelMat, _accentMat, beaconMat, isSoftwareGl) => {
      const g = new THREE.Group();
      const ironMat = steelMat.clone();
      ironMat.color.setHex(0x6b5b4e);

      // 4 Curved Corner Lattice Legs + 3 Observation Decks
      for (const sx of [-1, 1]) {
        for (const sz of [-1, 1]) {
          const lowerLeg = new THREE.Mesh(new THREE.BoxGeometry(16, 128, 16), ironMat);
          lowerLeg.position.set(sx * 36, 56, sz * 36);
          lowerLeg.rotation.z = sx * 0.34;
          lowerLeg.rotation.x = -sz * 0.34;
          lowerLeg.castShadow = !isSoftwareGl;
          g.add(lowerLeg);
        }
      }
      const deck1 = new THREE.Mesh(new THREE.BoxGeometry(68, 8, 68), ironMat);
      deck1.position.y = 58;
      g.add(deck1);

      const deck2 = new THREE.Mesh(new THREE.BoxGeometry(40, 8, 40), ironMat);
      deck2.position.y = 116;
      g.add(deck2);

      const upperShaft = new THREE.Mesh(new THREE.CylinderGeometry(6, 19, 175, 4), ironMat);
      upperShaft.rotation.y = Math.PI / 4;
      upperShaft.position.y = 118 + 87.5;
      upperShaft.castShadow = !isSoftwareGl;
      g.add(upperShaft);

      const spire = new THREE.Mesh(new THREE.CylinderGeometry(0.5, 4.5, 38, 6), ironMat);
      spire.position.y = 311;
      g.add(spire);

      const beacon = new THREE.Mesh(new THREE.SphereGeometry(2, 6, 6), beaconMat);
      beacon.position.y = 330;
      g.add(beacon);
      return g;
    },
  },
  {
    id: 'tokyo-skytree',
    name: 'Tokyo Skytree (634m)',
    lat: 35.7101,
    lng: 139.8107,
    exclusionRadiusM: 120,
    maxHeightM: 634,
    colliderHalfExtentM: 38,
    build: (_glassMat, _stoneMat, steelMat, _accentMat, beaconMat, isSoftwareGl) => {
      const g = new THREE.Group();
      const skySilver = steelMat.clone();
      skySilver.color.setHex(0xdbeafe);

      const base = new THREE.Mesh(new THREE.CylinderGeometry(20, 36, 120, 3), skySilver);
      base.position.y = 60;
      base.castShadow = !isSoftwareGl;
      g.add(base);

      const shaft = new THREE.Mesh(new THREE.CylinderGeometry(8.5, 20, 375, 12), skySilver);
      shaft.position.y = 120 + 187.5;
      shaft.castShadow = !isSoftwareGl;
      g.add(shaft);

      const tembo1 = new THREE.Mesh(new THREE.CylinderGeometry(24, 22, 22, 16), _glassMat);
      tembo1.position.y = 350;
      g.add(tembo1);

      const tembo2 = new THREE.Mesh(new THREE.CylinderGeometry(16, 16, 16, 16), _glassMat);
      tembo2.position.y = 450;
      g.add(tembo2);

      const antenna = new THREE.Mesh(new THREE.CylinderGeometry(0.8, 7.5, 140, 8), skySilver);
      antenna.position.y = 495 + 70;
      g.add(antenna);

      const beacon = new THREE.Mesh(new THREE.SphereGeometry(2.4, 8, 8), beaconMat);
      beacon.position.y = 635;
      g.add(beacon);
      return g;
    },
  },
  {
    id: 'tokyo-tower',
    name: 'Tokyo Tower (333m)',
    lat: 35.6586,
    lng: 139.7454,
    exclusionRadiusM: 110,
    maxHeightM: 333,
    colliderHalfExtentM: 42,
    build: (_glassMat, _stoneMat, steelMat, _accentMat, beaconMat, isSoftwareGl) => {
      const g = new THREE.Group();
      const orangeMat = steelMat.clone();
      orangeMat.color.setHex(0xea580c);
      const whiteMat = steelMat.clone();
      whiteMat.color.setHex(0xf8fafc);

      const segHeights = [100, 75, 75, 83];
      const rads = [
        [28, 42],
        [17, 28],
        [10, 17],
        [1.5, 10],
      ];
      let curY = 0;
      for (let i = 0; i < 4; i++) {
        const h = segHeights[i];
        const seg = new THREE.Mesh(
          new THREE.CylinderGeometry(rads[i][0], rads[i][1], h, 4),
          i % 2 === 0 ? orangeMat : whiteMat,
        );
        seg.rotation.y = Math.PI / 4;
        seg.position.y = curY + h * 0.5;
        seg.castShadow = !isSoftwareGl;
        g.add(seg);
        curY += h;
      }
      const deck = new THREE.Mesh(new THREE.BoxGeometry(30, 12, 30), whiteMat);
      deck.position.y = 150;
      g.add(deck);

      const beacon = new THREE.Mesh(new THREE.SphereGeometry(2, 6, 6), beaconMat);
      beacon.position.y = 333;
      g.add(beacon);
      return g;
    },
  },
  {
    id: 'golden-gate',
    name: 'Golden Gate Bridge (227m)',
    lat: 37.8199,
    lng: -122.4783,
    exclusionRadiusM: 180,
    maxHeightM: 227,
    colliderHalfExtentM: 60,
    build: (_glassMat, _stoneMat, steelMat, _accentMat, beaconMat, isSoftwareGl) => {
      const g = new THREE.Group();
      const intlOrange = steelMat.clone();
      intlOrange.color.setHex(0xc2410c);

      // Oriented across the Golden Gate strait (~N-S bearing 348 deg)
      g.rotation.y = -THREE.MathUtils.degToRad(348);

      const deck = new THREE.Mesh(new THREE.BoxGeometry(28, 5, 2200), intlOrange);
      deck.position.y = 67;
      deck.receiveShadow = !isSoftwareGl;
      g.add(deck);

      for (const tz of [-640, 640]) {
        for (const tx of [-13, 13]) {
          const leg = new THREE.Mesh(new THREE.BoxGeometry(6, 227, 8), intlOrange);
          leg.position.set(tx, 113.5, tz);
          leg.castShadow = !isSoftwareGl;
          g.add(leg);
        }
        for (const cy of [120, 172, 222]) {
          const cross = new THREE.Mesh(new THREE.BoxGeometry(28, 6, 6), intlOrange);
          cross.position.set(0, cy, tz);
          g.add(cross);
        }
        const beacon = new THREE.Mesh(new THREE.SphereGeometry(2, 6, 6), beaconMat);
        beacon.position.set(0, 229, tz);
        g.add(beacon);
      }
      return g;
    },
  },
];

export interface IconicLandmarksManager {
  syncOrigin: (
    originLat: number,
    originLng: number,
    sampleGroundY: (x: number, z: number) => number,
  ) => void;
  isWithinExclusionZone: (wx: number, wz: number) => boolean;
  getColliders: () => BuildingCollider[];
  dispose: () => void;
}

export function createIconicLandmarksManager(
  scene: THREE.Scene,
  glassMat: THREE.MeshStandardMaterial,
  stoneMat: THREE.MeshStandardMaterial,
  steelMat: THREE.MeshStandardMaterial,
  accentMat: THREE.MeshStandardMaterial,
  beaconMat: THREE.MeshBasicMaterial,
  isSoftwareGl: boolean,
): IconicLandmarksManager {
  const root = new THREE.Group();
  scene.add(root);

  const built = new Map<
    string,
    {
      def: IconicLandmarkDef;
      group: THREE.Group;
      wx: number;
      wz: number;
      collider: BuildingCollider;
    }
  >();

  const syncOrigin = (
    originLat: number,
    originLng: number,
    sampleGroundY: (x: number, z: number) => number,
  ) => {
    for (const def of ICONIC_LANDMARKS) {
      const { x, z } = latLngToLocalMeters(def.lat, def.lng, originLat, originLng);
      const dist = Math.hypot(x, z);
      const existing = built.get(def.id);

      if (dist <= 32_000) {
        const gy = def.id === 'golden-gate' ? 0 : sampleGroundY(x, z);
        if (existing) {
          existing.wx = x;
          existing.wz = z;
          existing.group.position.set(x, gy, z);
          existing.collider.minX = x - def.colliderHalfExtentM;
          existing.collider.maxX = x + def.colliderHalfExtentM;
          existing.collider.minZ = z - def.colliderHalfExtentM;
          existing.collider.maxZ = z + def.colliderHalfExtentM;
          existing.collider.baseY = gy;
          existing.collider.topY = gy + def.maxHeightM;
        } else {
          const group = def.build(glassMat, stoneMat, steelMat, accentMat, beaconMat, isSoftwareGl);
          group.position.set(x, gy, z);
          root.add(group);
          built.set(def.id, {
            def,
            group,
            wx: x,
            wz: z,
            collider: {
              id: `landmark:${def.id}`,
              minX: x - def.colliderHalfExtentM,
              maxX: x + def.colliderHalfExtentM,
              minZ: z - def.colliderHalfExtentM,
              maxZ: z + def.colliderHalfExtentM,
              baseY: gy,
              topY: gy + def.maxHeightM,
            },
          });
        }
      } else if (existing) {
        root.remove(existing.group);
        existing.group.traverse((obj) => {
          if (obj instanceof THREE.Mesh) obj.geometry.dispose();
        });
        built.delete(def.id);
      }
    }
  };

  const isWithinExclusionZone = (wx: number, wz: number): boolean => {
    for (const item of built.values()) {
      if (Math.hypot(wx - item.wx, wz - item.wz) < item.def.exclusionRadiusM) {
        return true;
      }
    }
    return false;
  };

  const getColliders = (): BuildingCollider[] => {
    const res: BuildingCollider[] = [];
    for (const item of built.values()) {
      res.push(item.collider);
    }
    return res;
  };

  const dispose = () => {
    for (const item of built.values()) {
      root.remove(item.group);
      item.group.traverse((obj) => {
        if (obj instanceof THREE.Mesh) obj.geometry.dispose();
      });
    }
    built.clear();
    scene.remove(root);
  };

  return { syncOrigin, isWithinExclusionZone, getColliders, dispose };
}
