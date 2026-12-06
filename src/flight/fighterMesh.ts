import * as THREE from 'three';
import type { AircraftState, FlightInputState } from './types';

export interface FighterExteriorAssembly {
  root: THREE.Group;
  update: (aircraft: AircraftState, input: FlightInputState, elapsed: number) => void;
  dispose: () => void;
}

export function buildFighterJetExterior(): FighterExteriorAssembly {
  const root = new THREE.Group();

  const hullMat = new THREE.MeshStandardMaterial({
    color: 0x526072,
    roughness: 0.44,
    metalness: 0.42,
  });
  const darkTrimMat = new THREE.MeshStandardMaterial({
    color: 0x1a2230,
    roughness: 0.36,
    metalness: 0.52,
  });
  const titaniumMat = new THREE.MeshStandardMaterial({
    color: 0x94a3b8,
    roughness: 0.25,
    metalness: 0.85,
  });
  const tireMat = new THREE.MeshStandardMaterial({
    color: 0x0f131a,
    roughness: 0.88,
    metalness: 0.08,
  });
  const canopyMat = new THREE.MeshPhysicalMaterial({
    color: 0xf59e0b,
    roughness: 0.1,
    metalness: 0.25,
    reflectivity: 0.9,
    transparent: true,
    opacity: 0.78,
  });
  const flameMat = new THREE.MeshBasicMaterial({
    color: 0xf59e0b,
    transparent: true,
    opacity: 0.9,
  });

  // Main chined stealth fuselage
  const fuselageShape = new THREE.Shape();
  fuselageShape.moveTo(0, 0.56);
  fuselageShape.lineTo(1.28, 0.08);
  fuselageShape.lineTo(0.86, -0.44);
  fuselageShape.lineTo(-0.86, -0.44);
  fuselageShape.lineTo(-1.28, 0.08);
  fuselageShape.closePath();

  const fuselageGeo = new THREE.ExtrudeGeometry(fuselageShape, {
    depth: 9.2,
    bevelEnabled: true,
    bevelSegments: 2,
    bevelSize: 0.12,
    bevelThickness: 0.18,
  });
  fuselageGeo.center();
  root.add(new THREE.Mesh(fuselageGeo, hullMat));

  // Twin side engine intake ramps
  for (const sx of [-0.95, 0.95]) {
    const intake = new THREE.Mesh(new THREE.BoxGeometry(0.55, 0.48, 3.6), darkTrimMat);
    intake.position.set(sx, -0.08, -1.3);
    root.add(intake);
  }

  // Radome nose cone + pitot probe
  const noseGeo = new THREE.ConeGeometry(0.82, 4.4, 12);
  noseGeo.rotateX(-Math.PI / 2);
  const nose = new THREE.Mesh(noseGeo, darkTrimMat);
  nose.position.set(0, -0.04, -6.5);
  root.add(nose);

  const pitot = new THREE.Mesh(
    new THREE.CylinderGeometry(0.02, 0.04, 1.1, 6).rotateX(-Math.PI / 2),
    titaniumMat,
  );
  pitot.position.set(0, -0.04, -9.1);
  root.add(pitot);

  // Main Swept Delta Wings
  const wingShape = new THREE.Shape();
  wingShape.moveTo(0.8, 0.8);
  wingShape.lineTo(6.6, 3.2);
  wingShape.lineTo(6.6, 4.25);
  wingShape.lineTo(0.8, 4.45);
  wingShape.closePath();
  const wingGeo = new THREE.ExtrudeGeometry(wingShape, {
    depth: 0.14,
    bevelEnabled: true,
    bevelSegments: 1,
    bevelSize: 0.05,
    bevelThickness: 0.05,
  });
  wingGeo.rotateX(Math.PI / 2);

  const rightWing = new THREE.Mesh(wingGeo, hullMat);
  rightWing.position.set(0, 0.04, -2.0);
  root.add(rightWing);

  const leftWing = new THREE.Mesh(wingGeo, hullMat);
  leftWing.scale.x = -1;
  leftWing.position.set(0, 0.04, -2.0);
  root.add(leftWing);

  // Underwing Tactical Pylons & Wingtip Rails
  for (const sx of [-1, 1]) {
    const pylon = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.28, 1.4), darkTrimMat);
    pylon.position.set(sx * 3.1, -0.16, 1.1);
    root.add(pylon);

    const store = new THREE.Mesh(
      new THREE.CylinderGeometry(0.14, 0.11, 2.5, 10).rotateX(Math.PI / 2),
      titaniumMat,
    );
    store.position.set(sx * 3.1, -0.34, 1.15);
    root.add(store);

    const rail = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.09, 2.2), darkTrimMat);
    rail.position.set(sx * 6.62, 0.04, 1.75);
    root.add(rail);
  }

  // Animated Flaps & Ailerons
  const leftFlap = new THREE.Mesh(new THREE.BoxGeometry(2.1, 0.07, 0.55), darkTrimMat);
  leftFlap.position.set(-2.1, 0.02, 2.55);
  root.add(leftFlap);

  const rightFlap = new THREE.Mesh(new THREE.BoxGeometry(2.1, 0.07, 0.55), darkTrimMat);
  rightFlap.position.set(2.1, 0.02, 2.55);
  root.add(rightFlap);

  const leftAileron = new THREE.Mesh(new THREE.BoxGeometry(2.0, 0.06, 0.45), darkTrimMat);
  leftAileron.position.set(-4.6, 0.02, 2.45);
  root.add(leftAileron);

  const rightAileron = new THREE.Mesh(new THREE.BoxGeometry(2.0, 0.06, 0.45), darkTrimMat);
  rightAileron.position.set(4.6, 0.02, 2.45);
  root.add(rightAileron);

  // All-moving Horizontal Stabilators
  const stabShape = new THREE.Shape();
  stabShape.moveTo(0.7, 0);
  stabShape.lineTo(3.2, 1.35);
  stabShape.lineTo(3.1, 2.15);
  stabShape.lineTo(0.7, 2.05);
  stabShape.closePath();
  const stabGeo = new THREE.ExtrudeGeometry(stabShape, { depth: 0.1, bevelEnabled: false });
  stabGeo.rotateX(Math.PI / 2);

  const rightStab = new THREE.Mesh(stabGeo, darkTrimMat);
  rightStab.position.set(0, 0.02, 3.6);
  root.add(rightStab);

  const leftStab = new THREE.Mesh(stabGeo, darkTrimMat);
  leftStab.scale.x = -1;
  leftStab.position.set(0, 0.02, 3.6);
  root.add(leftStab);

  // Twin Canted Vertical Stabilizers + Articulated Rudders
  const finShape = new THREE.Shape();
  finShape.moveTo(0, 0);
  finShape.lineTo(2.1, 0);
  finShape.lineTo(2.5, 2.15);
  finShape.lineTo(1.2, 2.15);
  finShape.closePath();
  const finGeo = new THREE.ExtrudeGeometry(finShape, {
    depth: 0.1,
    bevelEnabled: true,
    bevelSize: 0.03,
    bevelThickness: 0.03,
  });
  finGeo.rotateY(Math.PI / 2);

  const rightFin = new THREE.Mesh(finGeo, hullMat);
  rightFin.position.set(0.95, 0.3, 4.9);
  rightFin.rotation.z = -0.32;
  root.add(rightFin);

  const leftFin = new THREE.Mesh(finGeo, hullMat);
  leftFin.position.set(-0.95, 0.3, 4.9);
  leftFin.rotation.z = 0.32;
  root.add(leftFin);

  const rudderGeo = new THREE.BoxGeometry(0.08, 1.75, 0.55);
  const leftRudder = new THREE.Mesh(rudderGeo, darkTrimMat);
  leftRudder.position.set(-1.35, 1.25, 4.95);
  leftRudder.rotation.z = 0.32;
  root.add(leftRudder);

  const rightRudder = new THREE.Mesh(rudderGeo, darkTrimMat);
  rightRudder.position.set(1.35, 1.25, 4.95);
  rightRudder.rotation.z = -0.32;
  root.add(rightRudder);

  // Dorsal Speedbrake Flap
  const airbrakePivot = new THREE.Group();
  airbrakePivot.position.set(0, 0.52, 1.2);
  root.add(airbrakePivot);
  const airbrakeDoor = new THREE.Mesh(new THREE.BoxGeometry(0.92, 0.08, 1.45), darkTrimMat);
  airbrakeDoor.position.set(0, 0, 0.72);
  airbrakePivot.add(airbrakeDoor);

  // Hinged Canopy Pivot
  const canopyPivot = new THREE.Group();
  canopyPivot.position.set(0, 0.54, -0.8);
  root.add(canopyPivot);
  const canopyGeo = new THREE.SphereGeometry(0.68, 18, 12);
  canopyGeo.scale(0.82, 0.72, 2.75);
  const canopyMesh = new THREE.Mesh(canopyGeo, canopyMat);
  canopyMesh.position.set(0, 0.08, -1.7);
  canopyPivot.add(canopyMesh);

  // Retractable Tricycle Landing Gear (Nose + Left Main + Right Main)
  const noseGearGroup = new THREE.Group();
  noseGearGroup.position.set(0, -0.36, -4.15);
  root.add(noseGearGroup);

  const noseStrut = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.05, 1.4, 8), titaniumMat);
  noseStrut.position.y = -0.65;
  noseGearGroup.add(noseStrut);

  const wheelGeoNose = new THREE.CylinderGeometry(0.24, 0.24, 0.16, 12).rotateZ(Math.PI / 2);
  for (const wx of [-0.14, 0.14]) {
    const w = new THREE.Mesh(wheelGeoNose, tireMat);
    w.position.set(wx, -1.32, 0);
    noseGearGroup.add(w);
  }
  const taxiLamp = new THREE.Mesh(
    new THREE.SphereGeometry(0.09, 8, 8),
    new THREE.MeshBasicMaterial({ color: 0xfef9c3 }),
  );
  taxiLamp.position.set(0, -0.85, -0.09);
  noseGearGroup.add(taxiLamp);

  const buildMainGear = (sx: number) => {
    const g = new THREE.Group();
    g.position.set(sx * 1.25, -0.34, 0.65);
    root.add(g);

    const strut = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.07, 1.45, 8), titaniumMat);
    strut.position.set(sx * 0.15, -0.68, 0);
    strut.rotation.z = sx * 0.14;
    g.add(strut);

    const tire = new THREE.Mesh(
      new THREE.CylinderGeometry(0.36, 0.36, 0.24, 14).rotateZ(Math.PI / 2),
      tireMat,
    );
    tire.position.set(sx * 0.32, -1.36, 0);
    g.add(tire);

    const door = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.85, 0.65), hullMat);
    door.position.set(sx * 0.48, -0.45, 0);
    g.add(door);
    return g;
  };
  const leftMainGear = buildMainGear(-1);
  const rightMainGear = buildMainGear(1);

  // Twin Afterburner Nozzles & Exhaust Plumes
  const nozzleGeo = new THREE.CylinderGeometry(0.42, 0.36, 1.0, 12);
  nozzleGeo.rotateX(Math.PI / 2);
  for (const nx of [-0.56, 0.56]) {
    const nozzle = new THREE.Mesh(nozzleGeo, darkTrimMat);
    nozzle.position.set(nx, -0.04, 4.9);
    root.add(nozzle);
  }

  const flameGeo = new THREE.ConeGeometry(0.34, 3.2, 10);
  flameGeo.rotateX(Math.PI / 2);
  flameGeo.translate(0, 0, 1.6);

  const leftFlame = new THREE.Mesh(flameGeo, flameMat);
  leftFlame.position.set(-0.56, -0.04, 5.2);
  root.add(leftFlame);

  const rightFlame = new THREE.Mesh(flameGeo, flameMat);
  rightFlame.position.set(0.56, -0.04, 5.2);
  root.add(rightFlame);

  // Wingtip Navigation & Dorsal Anti-Collision Strobe
  const navGeo = new THREE.SphereGeometry(0.11, 8, 8);
  const portLight = new THREE.Mesh(navGeo, new THREE.MeshBasicMaterial({ color: 0xef4444 }));
  portLight.position.set(-6.62, 0.06, 2.2);
  root.add(portLight);

  const starboardLight = new THREE.Mesh(navGeo, new THREE.MeshBasicMaterial({ color: 0x10b981 }));
  starboardLight.position.set(6.62, 0.06, 2.2);
  root.add(starboardLight);

  const strobeMat = new THREE.MeshBasicMaterial({ color: 0xffffff });
  const strobe = new THREE.Mesh(new THREE.SphereGeometry(0.12, 8, 8), strobeMat);
  strobe.position.set(0, 0.62, 1.8);
  root.add(strobe);

  const update = (aircraft: AircraftState, input: FlightInputState, elapsed: number) => {
    const g = aircraft.systems.gearDeploy;
    const gearVisible = g > 0.04;
    noseGearGroup.visible = gearVisible;
    leftMainGear.visible = gearVisible;
    rightMainGear.visible = gearVisible;

    // Retract nose gear forward/up, main gear inward/up
    noseGearGroup.rotation.x = (1 - g) * (Math.PI * 0.52);
    leftMainGear.rotation.z = -(1 - g) * (Math.PI * 0.5);
    rightMainGear.rotation.z = (1 - g) * (Math.PI * 0.5);

    // Flaps & Ailerons
    const flapAngle = -aircraft.systems.flapsStep * 0.28;
    leftFlap.rotation.x = flapAngle;
    rightFlap.rotation.x = flapAngle;

    const aileronCmd = (input.bankRight ? 1 : 0) - (input.bankLeft ? 1 : 0);
    leftAileron.rotation.x = aileronCmd * 0.35;
    rightAileron.rotation.x = -aileronCmd * 0.35;

    // Horizontal Stabilators & Rudders
    const pitchCmd = (input.pitchUp ? 1 : 0) - (input.pitchDown ? 1 : 0);
    leftStab.rotation.x = -pitchCmd * 0.24;
    rightStab.rotation.x = -pitchCmd * 0.24;

    const yawCmd = (input.yawRight ? 1 : 0) - (input.yawLeft ? 1 : 0);
    leftRudder.rotation.y = yawCmd * 0.32;
    rightRudder.rotation.y = yawCmd * 0.32;

    // Dorsal Airbrake & Canopy
    airbrakePivot.rotation.x = -aircraft.systems.airbrakeDeploy * 0.78;
    canopyPivot.rotation.x = aircraft.systems.canopyDeploy * 0.62;

    // Afterburner plumes
    const speedRatio = Math.max(0, (aircraft.speedKnots - 140) / 1340);
    const pulse = 0.9 + Math.sin(elapsed * 34) * 0.14;
    const abActive = aircraft.afterburnerTimer > 0 || aircraft.throttle > 0.95;
    const scaleZ = Math.max(0.05, (aircraft.throttle * 0.7 + speedRatio * 0.6 + (abActive ? 1.15 : 0)) * pulse);
    leftFlame.visible = aircraft.throttle > 0.15;
    rightFlame.visible = aircraft.throttle > 0.15;
    leftFlame.scale.set(1, 1, scaleZ);
    rightFlame.scale.set(1, 1, scaleZ);

    // Blinking anti-collision beacon
    const blink = Math.sin(elapsed * 7.5) > 0.84;
    strobeMat.color.setHex(blink ? 0xffffff : 0x334155);
  };

  const dispose = () => {
    root.traverse((obj) => {
      if (obj instanceof THREE.Mesh) {
        obj.geometry.dispose();
        if (Array.isArray(obj.material)) obj.material.forEach((m) => m.dispose());
        else obj.material.dispose();
      }
    });
  };

  return { root, update, dispose };
}
