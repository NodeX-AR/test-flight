import * as THREE from 'three';
import type { AircraftCategory, LiveTrafficFlight } from './types';
import { latLngToLocalMeters } from './geoTiles';
import { METERS_PER_SECOND_PER_KNOT } from './physics';

interface TrafficMeshEntry {
  hex: string;
  group: THREE.Group;
  gearGroup: THREE.Group;
  landingBeam: THREE.Mesh;
  strobeMesh: THREE.Mesh;
  rotorMesh?: THREE.Mesh;
  data: LiveTrafficFlight;
  currentLat: number;
  currentLng: number;
  currentAltFt: number;
  lastServerSyncMs: number;
}

export interface LiveTrafficManager {
  updateTrafficList: (flights: LiveTrafficFlight[]) => void;
  stepAndRender: (
    dt: number,
    elapsed: number,
    originLat: number,
    originLng: number,
    baselineElevationM: number,
  ) => LiveTrafficFlight[];
  dispose: () => void;
}

function buildTrafficAircraftMesh(category: AircraftCategory): {
  group: THREE.Group;
  gearGroup: THREE.Group;
  landingBeam: THREE.Mesh;
  strobeMesh: THREE.Mesh;
  rotorMesh?: THREE.Mesh;
} {
  const group = new THREE.Group();

  const bodyMat = new THREE.MeshStandardMaterial({
    color: category === 'ga' ? 0xf8fafc : category === 'heli' ? 0x334155 : 0xe2e8f0,
    roughness: 0.35,
    metalness: 0.35,
  });
  const tailMat = new THREE.MeshStandardMaterial({
    color:
      category === 'heavy'
        ? 0x1d4ed8
        : category === 'narrowbody'
          ? 0xdc2626
          : category === 'regional'
            ? 0x0f766e
            : 0xf59e0b,
    roughness: 0.4,
    metalness: 0.25,
  });
  const glassMat = new THREE.MeshStandardMaterial({
    color: 0x0f172a,
    roughness: 0.1,
    metalness: 0.85,
  });
  const engineMat = new THREE.MeshStandardMaterial({
    color: 0x475569,
    roughness: 0.3,
    metalness: 0.75,
  });

  const scale =
    category === 'heavy'
      ? 1.55
      : category === 'narrowbody'
        ? 1.05
        : category === 'regional'
          ? 0.72
          : category === 'heli'
            ? 0.42
            : 0.38;

  let rotorMesh: THREE.Mesh | undefined;

  if (category === 'heli') {
    const pod = new THREE.Mesh(new THREE.SphereGeometry(2.2, 12, 10), bodyMat);
    pod.scale.set(0.75, 0.75, 2.2);
    group.add(pod);

    const boom = new THREE.Mesh(
      new THREE.CylinderGeometry(0.32, 0.55, 7.5, 8).rotateX(Math.PI / 2),
      tailMat,
    );
    boom.position.set(0, 0.3, 5.2);
    group.add(boom);

    rotorMesh = new THREE.Mesh(new THREE.BoxGeometry(11.5, 0.12, 0.45), engineMat);
    rotorMesh.position.set(0, 2.1, 0);
    group.add(rotorMesh);
  } else {
    // Cylindrical airline/jet fuselage + tapered nose & tail cone
    const fuseLen = 30 * scale;
    const fuseRad = 1.9 * scale;
    const fuse = new THREE.Mesh(
      new THREE.CylinderGeometry(fuseRad, fuseRad, fuseLen, 14).rotateX(Math.PI / 2),
      bodyMat,
    );
    group.add(fuse);

    const nose = new THREE.Mesh(
      new THREE.ConeGeometry(fuseRad, 5.5 * scale, 12).rotateX(-Math.PI / 2),
      bodyMat,
    );
    nose.position.z = -(fuseLen * 0.5 + 2.75 * scale);
    group.add(nose);

    const cockpitGlass = new THREE.Mesh(
      new THREE.BoxGeometry(fuseRad * 1.15, fuseRad * 0.48, 2.2 * scale),
      glassMat,
    );
    cockpitGlass.position.set(0, fuseRad * 0.52, -(fuseLen * 0.48 + 0.8 * scale));
    group.add(cockpitGlass);

    const tailCone = new THREE.Mesh(
      new THREE.ConeGeometry(fuseRad, 6.2 * scale, 12).rotateX(Math.PI / 2),
      bodyMat,
    );
    tailCone.position.z = fuseLen * 0.5 + 3.1 * scale;
    group.add(tailCone);

    // Swept Wings
    const span = (category === 'ga' ? 14 : 34) * scale;
    const wingShape = new THREE.Shape();
    wingShape.moveTo(0, -3.4 * scale);
    wingShape.lineTo(span * 0.5, 3.8 * scale);
    wingShape.lineTo(span * 0.5, 6.4 * scale);
    wingShape.lineTo(0, 4.2 * scale);
    wingShape.closePath();
    const wingGeo = new THREE.ExtrudeGeometry(wingShape, { depth: 0.42 * scale, bevelEnabled: false });
    wingGeo.rotateX(Math.PI / 2);

    const rWing = new THREE.Mesh(wingGeo, bodyMat);
    rWing.position.set(0, -0.35 * scale, -1.5 * scale);
    group.add(rWing);

    const lWing = new THREE.Mesh(wingGeo, bodyMat);
    lWing.scale.x = -1;
    lWing.position.set(0, -0.35 * scale, -1.5 * scale);
    group.add(lWing);

    // Vertical Tailfin & Horizontal Stabilizers
    const vFinShape = new THREE.Shape();
    vFinShape.moveTo(0, 0);
    vFinShape.lineTo(5.2 * scale, 0);
    vFinShape.lineTo(6.8 * scale, 6.2 * scale);
    vFinShape.lineTo(3.6 * scale, 6.2 * scale);
    vFinShape.closePath();
    const vFinGeo = new THREE.ExtrudeGeometry(vFinShape, { depth: 0.36 * scale, bevelEnabled: false });
    vFinGeo.rotateY(Math.PI / 2);
    const vFin = new THREE.Mesh(vFinGeo, tailMat);
    vFin.position.set(-0.18 * scale, fuseRad * 0.7, fuseLen * 0.48);
    group.add(vFin);

    const hStab = new THREE.Mesh(
      new THREE.BoxGeometry(span * 0.36, 0.25 * scale, 3.2 * scale),
      tailMat,
    );
    hStab.position.set(0, 0.3 * scale, fuseLen * 0.48);
    group.add(hStab);

    // Underwing Turbofan Nacelles
    if (category !== 'ga') {
      const engineOffsets =
        category === 'heavy' ? [-7.2, -12.5, 7.2, 12.5] : [-6.2, 6.2];
      const nacGeo = new THREE.CylinderGeometry(0.95 * scale, 0.85 * scale, 4.2 * scale, 10).rotateX(
        Math.PI / 2,
      );
      for (const ex of engineOffsets) {
        const nac = new THREE.Mesh(nacGeo, engineMat);
        nac.position.set(ex * scale, -1.6 * scale, -0.8 * scale);
        group.add(nac);
      }
    }
  }

  // Landing Gear deployed for approaching/landing commercial flights
  const gearGroup = new THREE.Group();
  const gearStrutGeo = new THREE.CylinderGeometry(0.18 * scale, 0.16 * scale, 2.8 * scale, 6);
  const wheelMat = new THREE.MeshStandardMaterial({ color: 0x090d14, roughness: 0.9 });
  const wheelGeo = new THREE.CylinderGeometry(0.55 * scale, 0.55 * scale, 0.45 * scale, 8).rotateZ(
    Math.PI / 2,
  );
  for (const [gx, gz] of [
    [0, -11 * scale],
    [-3.4 * scale, 2.5 * scale],
    [3.4 * scale, 2.5 * scale],
  ]) {
    const strut = new THREE.Mesh(gearStrutGeo, engineMat);
    strut.position.set(gx, -2.5 * scale, gz);
    gearGroup.add(strut);
    const w = new THREE.Mesh(wheelGeo, wheelMat);
    w.position.set(gx, -3.9 * scale, gz);
    gearGroup.add(w);
  }
  group.add(gearGroup);

  // Navigation Lights (Port Red, Starboard Green) + Strobe + Approach Headlight Cone
  const tipDist = (category === 'ga' ? 7 : 17.5) * scale;
  const portNav = new THREE.Mesh(
    new THREE.SphereGeometry(0.45 * scale, 6, 6),
    new THREE.MeshBasicMaterial({ color: 0xef4444 }),
  );
  portNav.position.set(-tipDist, 0, 3.2 * scale);
  group.add(portNav);

  const starNav = new THREE.Mesh(
    new THREE.SphereGeometry(0.45 * scale, 6, 6),
    new THREE.MeshBasicMaterial({ color: 0x10b981 }),
  );
  starNav.position.set(tipDist, 0, 3.2 * scale);
  group.add(starNav);

  const strobeMesh = new THREE.Mesh(
    new THREE.SphereGeometry(0.62 * scale, 6, 6),
    new THREE.MeshBasicMaterial({ color: 0xffffff }),
  );
  strobeMesh.position.set(0, 2.2 * scale, 0);
  group.add(strobeMesh);

  const beamGeo = new THREE.ConeGeometry(4.5 * scale, 48 * scale, 10, 1, true);
  beamGeo.rotateX(Math.PI / 2);
  beamGeo.translate(0, 0, -24 * scale);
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
  landingBeam.position.set(0, -1.2 * scale, -14 * scale);
  group.add(landingBeam);

  return { group, gearGroup, landingBeam, strobeMesh, rotorMesh };
}

export function createLiveTrafficManager(scene: THREE.Scene): LiveTrafficManager {
  const root = new THREE.Group();
  scene.add(root);

  const entries = new Map<string, TrafficMeshEntry>();

  const updateTrafficList = (flights: LiveTrafficFlight[]) => {
    const keep = new Set<string>();
    const now = performance.now();

    for (const f of flights) {
      keep.add(f.hex);
      const existing = entries.get(f.hex);
      if (existing) {
        existing.data = f;
        existing.currentLat = f.lat;
        existing.currentLng = f.lng;
        existing.currentAltFt = f.altitudeFt;
        existing.lastServerSyncMs = now;
      } else {
        const built = buildTrafficAircraftMesh(f.category);
        root.add(built.group);
        entries.set(f.hex, {
          hex: f.hex,
          group: built.group,
          gearGroup: built.gearGroup,
          landingBeam: built.landingBeam,
          strobeMesh: built.strobeMesh,
          rotorMesh: built.rotorMesh,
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
        root.remove(entry.group);
        entry.group.traverse((obj) => {
          if (obj instanceof THREE.Mesh) {
            obj.geometry.dispose();
            if (Array.isArray(obj.material)) obj.material.forEach((m) => m.dispose());
            else obj.material.dispose();
          }
        });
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
  ): LiveTrafficFlight[] => {
    const clampedDt = Math.min(dt, 0.05);
    const updatedList: LiveTrafficFlight[] = [];

    for (const entry of entries.values()) {
      const f = entry.data;
      // Smooth dead reckoning along real ADS-B heading, speed & climb/descent rate
      const mps = f.speedKnots * METERS_PER_SECOND_PER_KNOT;
      const hdgRad = (f.headingDeg * Math.PI) / 180;
      const dNorth = Math.cos(hdgRad) * mps * clampedDt;
      const dEast = Math.sin(hdgRad) * mps * clampedDt;
      entry.currentLat += dNorth / 111320;
      entry.currentLng +=
        dEast / (111320 * Math.max(0.2, Math.cos((entry.currentLat * Math.PI) / 180)));
      entry.currentAltFt = Math.max(120, entry.currentAltFt + (f.verticalRateFpm / 60) * clampedDt);

      const { x, z } = latLngToLocalMeters(entry.currentLat, entry.currentLng, originLat, originLng);
      const y = Math.max(60, entry.currentAltFt * 0.3048 - baselineElevationM);

      entry.group.position.set(x, y, z);
      const pitchRad = THREE.MathUtils.clamp((f.verticalRateFpm / 3200) * 0.16, -0.22, 0.24);
      const rollRad = (f.rollDeg * Math.PI) / 180;
      eulerScratch.set(pitchRad, -hdgRad, -rollRad, 'YXZ');
      entry.group.quaternion.setFromEuler(eulerScratch);

      const isApproaching = entry.currentAltFt < 4200 || f.phase === 'LANDING' || f.phase === 'APPROACH';
      entry.gearGroup.visible = isApproaching;
      entry.landingBeam.visible = isApproaching;

      // Asynchronous strobe flash per hex hash
      const phaseOffset = (entry.hex.charCodeAt(0) || 0) * 0.37;
      entry.strobeMesh.visible = Math.sin(elapsed * 6.5 + phaseOffset) > 0.85;
      if (entry.rotorMesh) {
        entry.rotorMesh.rotation.y += clampedDt * 24;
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

  const dispose = () => {
    updateTrafficList([]);
    scene.remove(root);
  };

  return { updateTrafficList, stepAndRender, dispose };
}
