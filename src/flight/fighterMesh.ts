import * as THREE from 'three';
import type { AircraftState, FlightInputState } from './types';

export interface FighterExteriorAssembly {
  root: THREE.Group;
  update: (
    aircraft: AircraftState,
    input: FlightInputState,
    elapsed: number,
    nightFactor?: number,
  ) => void;
  dispose: () => void;
}

function createAirframeSkinTextures(): {
  map: THREE.CanvasTexture;
  bumpMap: THREE.CanvasTexture;
  roughnessMap: THREE.CanvasTexture;
} {
  const size = 512;
  const mapCanvas = document.createElement('canvas');
  mapCanvas.width = size;
  mapCanvas.height = size;
  const mCtx = mapCanvas.getContext('2d');

  const bumpCanvas = document.createElement('canvas');
  bumpCanvas.width = size;
  bumpCanvas.height = size;
  const bCtx = bumpCanvas.getContext('2d');

  const roughCanvas = document.createElement('canvas');
  roughCanvas.width = size;
  roughCanvas.height = size;
  const rCtx = roughCanvas.getContext('2d');

  if (mCtx && bCtx && rCtx) {
    // Have-Glass V radar-absorbent slate-titanium composite coating
    mCtx.fillStyle = '#4e5b6c';
    mCtx.fillRect(0, 0, size, size);

    bCtx.fillStyle = '#808080';
    bCtx.fillRect(0, 0, size, size);

    // Metallic composite sheen variation
    rCtx.fillStyle = '#747474';
    rCtx.fillRect(0, 0, size, size);

    for (let y = 0; y < size; y += 64) {
      for (let x = 0; x < size; x += 64) {
        const hash = Math.sin(x * 0.17 + y * 0.31);
        mCtx.fillStyle = hash > 0.2 ? 'rgba(255,255,255,0.045)' : 'rgba(12,18,28,0.075)';
        mCtx.fillRect(x + 2, y + 2, 60, 60);

        rCtx.fillStyle = hash > 0.1 ? '#626262' : '#8e8e8e';
        rCtx.fillRect(x + 2, y + 2, 60, 60);
      }
    }

    // Precision panel seams & RAM sawtooth stealth trim
    mCtx.strokeStyle = 'rgba(18, 25, 36, 0.62)';
    mCtx.lineWidth = 2;
    bCtx.strokeStyle = '#383838';
    bCtx.lineWidth = 2;
    for (let p = 64; p < size; p += 64) {
      mCtx.beginPath();
      mCtx.moveTo(0, p);
      mCtx.lineTo(size, p);
      mCtx.moveTo(p, 0);
      mCtx.lineTo(p, size);
      mCtx.stroke();

      bCtx.beginPath();
      bCtx.moveTo(0, p);
      bCtx.lineTo(size, p);
      bCtx.moveTo(p, 0);
      bCtx.lineTo(p, size);
      bCtx.stroke();
    }

    // Diagonal RAM stealth sawtooth tape across avionics bays
    mCtx.strokeStyle = 'rgba(203, 213, 225, 0.24)';
    mCtx.lineWidth = 4;
    mCtx.beginPath();
    for (let x = 0; x < size; x += 24) {
      mCtx.lineTo(x, x % 48 === 0 ? 186 : 198);
    }
    mCtx.stroke();

    // Flush rivet lines
    for (let y = 12; y < size; y += 64) {
      for (let x = 10; x < size; x += 16) {
        mCtx.fillStyle = 'rgba(15,23,42,0.36)';
        mCtx.fillRect(x, y, 2, 2);
        bCtx.fillStyle = '#a8a8a8';
        bCtx.fillRect(x, y, 2, 2);
      }
    }

    // Low-vis tactical stencils, walkway lines & rescue arrow accents
    mCtx.fillStyle = 'rgba(226, 232, 240, 0.34)';
    mCtx.fillRect(190, 212, 54, 10);
    mCtx.fillRect(268, 212, 54, 10);
    mCtx.fillStyle = 'rgba(245, 158, 11, 0.55)';
    mCtx.fillRect(18, 250, 26, 5);
  }

  const map = new THREE.CanvasTexture(mapCanvas);
  map.colorSpace = THREE.SRGBColorSpace;
  map.wrapS = THREE.RepeatWrapping;
  map.wrapT = THREE.RepeatWrapping;
  map.repeat.set(2, 2);

  const bumpMap = new THREE.CanvasTexture(bumpCanvas);
  bumpMap.wrapS = THREE.RepeatWrapping;
  bumpMap.wrapT = THREE.RepeatWrapping;
  bumpMap.repeat.set(2, 2);

  const roughnessMap = new THREE.CanvasTexture(roughCanvas);
  roughnessMap.wrapS = THREE.RepeatWrapping;
  roughnessMap.wrapT = THREE.RepeatWrapping;
  roughnessMap.repeat.set(2, 2);

  return { map, bumpMap, roughnessMap };
}

function createPlumeFadeTexture(
  stops: Array<[number, string]>,
): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 64;
  c.height = 256;
  const ctx = c.getContext('2d');
  if (ctx) {
    const grad = ctx.createLinearGradient(0, 256, 0, 0);
    for (const [offset, col] of stops) {
      grad.addColorStop(offset, col);
    }
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 64, 256);
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

export function buildFighterJetExterior(): FighterExteriorAssembly {
  const root = new THREE.Group();
  const skin = createAirframeSkinTextures();

  // Smooth vertical gradients for additive afterburner & subtle wingtip vapor trails
  const outerPlumeTex = createPlumeFadeTexture([
    [0.0, 'rgba(255, 240, 200, 0.95)'],
    [0.24, 'rgba(251, 146, 60, 0.78)'],
    [0.65, 'rgba(234, 88, 12, 0.28)'],
    [1.0, 'rgba(234, 88, 12, 0.0)'],
  ]);
  const innerCoreTex = createPlumeFadeTexture([
    [0.0, 'rgba(255, 255, 255, 1.0)'],
    [0.35, 'rgba(186, 230, 253, 0.92)'],
    [0.75, 'rgba(96, 165, 250, 0.35)'],
    [1.0, 'rgba(59, 130, 246, 0.0)'],
  ]);
  const vortexFadeTex = createPlumeFadeTexture([
    [0.0, 'rgba(241, 245, 249, 0.75)'],
    [0.35, 'rgba(226, 232, 240, 0.35)'],
    [1.0, 'rgba(226, 232, 240, 0.0)'],
  ]);

  const hullMat = new THREE.MeshStandardMaterial({
    color: 0xd4dce6,
    map: skin.map,
    bumpMap: skin.bumpMap,
    bumpScale: 0.018,
    roughnessMap: skin.roughnessMap,
    roughness: 0.44,
    metalness: 0.52,
    envMapIntensity: 1.25,
  });
  const darkTrimMat = new THREE.MeshStandardMaterial({
    color: 0x1b2432,
    bumpMap: skin.bumpMap,
    bumpScale: 0.01,
    roughness: 0.42,
    metalness: 0.56,
    envMapIntensity: 1.1,
  });
  const intakeInnerMat = new THREE.MeshStandardMaterial({
    color: 0x070b11,
    roughness: 0.9,
    metalness: 0.1,
  });
  const titaniumMat = new THREE.MeshStandardMaterial({
    color: 0xa2b0c2,
    roughness: 0.22,
    metalness: 0.9,
    envMapIntensity: 1.35,
  });
  const exhaustPetalMat = new THREE.MeshStandardMaterial({
    color: 0x3b4454,
    roughness: 0.28,
    metalness: 0.86,
  });
  const missileBodyMat = new THREE.MeshStandardMaterial({
    color: 0xe2e8f0,
    roughness: 0.36,
    metalness: 0.28,
  });
  const tireMat = new THREE.MeshStandardMaterial({
    color: 0x0d1117,
    roughness: 0.9,
    metalness: 0.06,
  });
  const canopyMat = new THREE.MeshPhysicalMaterial({
    color: 0xf4b942,
    roughness: 0.05,
    metalness: 0.22,
    reflectivity: 1.0,
    clearcoat: 1.0,
    clearcoatRoughness: 0.04,
    iridescence: 0.55,
    iridescenceIOR: 1.35,
    transparent: true,
    opacity: 0.58,
  });
  const burnerRingMat = new THREE.MeshBasicMaterial({
    color: new THREE.Color(1.9, 1.05, 0.35),
    toneMapped: false,
  });
  const flameMat = new THREE.MeshBasicMaterial({
    map: outerPlumeTex,
    color: new THREE.Color(1.8, 1.15, 0.65),
    transparent: true,
    opacity: 0.9,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    toneMapped: false,
    side: THREE.DoubleSide,
  });
  const coreMat = new THREE.MeshBasicMaterial({
    map: innerCoreTex,
    color: new THREE.Color(1.5, 1.85, 2.2),
    transparent: true,
    opacity: 0.95,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    toneMapped: false,
    side: THREE.DoubleSide,
  });
  const slimeLightMat = new THREE.MeshBasicMaterial({
    color: 0x166534,
    toneMapped: false,
  });
  const taxiLampMat = new THREE.MeshBasicMaterial({
    color: new THREE.Color(2.2, 2.1, 1.75),
    toneMapped: false,
  });

  // 1. Sculpted Radome, Forward Chines & IRST Electro-Optical Targeting Sensor
  const radomePts = [
    new THREE.Vector2(0.0, 0.0),
    new THREE.Vector2(0.14, 0.55),
    new THREE.Vector2(0.37, 1.45),
    new THREE.Vector2(0.6, 2.55),
    new THREE.Vector2(0.78, 3.65),
    new THREE.Vector2(0.86, 4.45),
  ];
  const noseGeo = new THREE.LatheGeometry(radomePts, 24);
  noseGeo.rotateX(Math.PI / 2);
  noseGeo.scale(1.08, 0.7, 1);
  const nose = new THREE.Mesh(noseGeo, darkTrimMat);
  nose.position.set(0, -0.04, -8.88);
  root.add(nose);

  const pitot = new THREE.Mesh(
    new THREE.CylinderGeometry(0.014, 0.036, 1.15, 8).rotateX(-Math.PI / 2),
    titaniumMat,
  );
  pitot.position.set(0, -0.04, -9.45);
  root.add(pitot);

  // Chin/Nose IRST optical sensor ball ahead of canopy windscreen
  const irstHousing = new THREE.Mesh(
    new THREE.SphereGeometry(0.11, 12, 10),
    new THREE.MeshPhysicalMaterial({
      color: 0x0f172a,
      roughness: 0.08,
      metalness: 0.85,
      clearcoat: 1.0,
    }),
  );
  irstHousing.position.set(0, 0.45, -4.65);
  root.add(irstHousing);

  // Chined Stealth Main Fuselage + Blended Area-Ruled Dorsal Spine
  const fuselageShape = new THREE.Shape();
  fuselageShape.moveTo(0, 0.58);
  fuselageShape.lineTo(0.7, 0.45);
  fuselageShape.lineTo(1.38, 0.08);
  fuselageShape.lineTo(0.94, -0.44);
  fuselageShape.lineTo(-0.94, -0.44);
  fuselageShape.lineTo(-1.38, 0.08);
  fuselageShape.lineTo(-0.7, 0.45);
  fuselageShape.closePath();

  const fuselageGeo = new THREE.ExtrudeGeometry(fuselageShape, {
    depth: 9.25,
    bevelEnabled: true,
    bevelSegments: 2,
    bevelSize: 0.14,
    bevelThickness: 0.22,
  });
  fuselageGeo.center();
  root.add(new THREE.Mesh(fuselageGeo, hullMat));

  // Contoured dorsal spine + Aerial Refueling Receptacle marking
  const spineGeo = new THREE.CylinderGeometry(0.28, 0.5, 5.5, 14).rotateX(Math.PI / 2);
  spineGeo.scale(1.16, 0.65, 1);
  const dorsalSpine = new THREE.Mesh(spineGeo, hullMat);
  dorsalSpine.position.set(0, 0.56, 1.6);
  root.add(dorsalSpine);

  const aarDoor = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.04, 0.72), darkTrimMat);
  aarDoor.position.set(0, 0.78, 0.25);
  root.add(aarDoor);

  // Twin Blended Engine Nacelle Bulges on rear deck
  for (const sx of [-0.56, 0.56]) {
    const engineFairing = new THREE.Mesh(
      new THREE.CylinderGeometry(0.46, 0.52, 6.0, 14).rotateX(Math.PI / 2),
      hullMat,
    );
    engineFairing.position.set(sx, 0.06, 1.75);
    root.add(engineFairing);
  }

  // 2. Twin Diverterless Supersonic Inlet (DSI) Caret Ducts + Spinning Compressor Fans
  const engineFans: THREE.Mesh[] = [];
  const fanBladeGeo = new THREE.CylinderGeometry(0.32, 0.32, 0.08, 12).rotateX(Math.PI / 2);
  const intakeShape = new THREE.Shape();
  intakeShape.moveTo(-0.32, 0.26);
  intakeShape.lineTo(0.28, 0.26);
  intakeShape.lineTo(0.34, -0.26);
  intakeShape.lineTo(-0.26, -0.26);
  intakeShape.closePath();
  const intakeDuctGeo = new THREE.ExtrudeGeometry(intakeShape, {
    depth: 4.1,
    bevelEnabled: true,
    bevelSegments: 1,
    bevelSize: 0.03,
    bevelThickness: 0.04,
  });

  for (const sx of [-0.98, 0.98]) {
    const cowling = new THREE.Mesh(intakeDuctGeo, hullMat);
    cowling.scale.x = sx < 0 ? 1 : -1;
    cowling.position.set(sx, -0.06, -3.4);
    root.add(cowling);

    const lip = new THREE.Mesh(new THREE.BoxGeometry(0.68, 0.58, 0.2), darkTrimMat);
    lip.position.set(sx, -0.06, -3.44);
    lip.rotation.y = sx < 0 ? 0.18 : -0.18;
    root.add(lip);

    const cavity = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.4, 0.6), intakeInnerMat);
    cavity.position.set(sx, -0.06, -3.22);
    root.add(cavity);

    const fan = new THREE.Mesh(fanBladeGeo, titaniumMat);
    fan.position.set(sx, -0.06, -2.96);
    root.add(fan);
    engineFans.push(fan);
  }

  // 3. Swept Delta Wings + Leading Edge Extensions (LERX) + Wingtip Rails
  const lerxShape = new THREE.Shape();
  lerxShape.moveTo(0.55, -3.55);
  lerxShape.lineTo(1.58, -1.65);
  lerxShape.lineTo(1.88, 0.35);
  lerxShape.lineTo(0.75, 0.35);
  lerxShape.closePath();
  const lerxGeo = new THREE.ExtrudeGeometry(lerxShape, { depth: 0.12, bevelEnabled: false });
  lerxGeo.rotateX(Math.PI / 2);

  for (const sx of [-1, 1]) {
    const lerx = new THREE.Mesh(lerxGeo, hullMat);
    lerx.scale.x = sx;
    lerx.position.set(0, 0.1, -0.5);
    root.add(lerx);
  }

  const wingShape = new THREE.Shape();
  wingShape.moveTo(0.82, 0.65);
  wingShape.lineTo(6.75, 3.25);
  wingShape.lineTo(6.75, 4.35);
  wingShape.lineTo(0.82, 4.55);
  wingShape.closePath();
  const wingGeo = new THREE.ExtrudeGeometry(wingShape, {
    depth: 0.15,
    bevelEnabled: true,
    bevelSegments: 2,
    bevelSize: 0.05,
    bevelThickness: 0.05,
  });
  wingGeo.rotateX(Math.PI / 2);

  const rightWing = new THREE.Mesh(wingGeo, hullMat);
  rightWing.position.set(0, 0.05, -2.0);
  root.add(rightWing);

  const leftWing = new THREE.Mesh(wingGeo, hullMat);
  leftWing.scale.x = -1;
  leftWing.position.set(0, 0.05, -2.0);
  root.add(leftWing);

  // Underwing Tactical Pylons, Fuel Drop Tanks, AMRAAM & Wingtip AIM-9X Missiles
  const buildMissile = (x: number, y: number, z: number, scale: number) => {
    const mGroup = new THREE.Group();
    mGroup.position.set(x, y, z);

    const tube = new THREE.Mesh(
      new THREE.CylinderGeometry(0.085 * scale, 0.085 * scale, 2.55 * scale, 10).rotateX(Math.PI / 2),
      missileBodyMat,
    );
    mGroup.add(tube);

    const seeker = new THREE.Mesh(
      new THREE.ConeGeometry(0.085 * scale, 0.34 * scale, 10).rotateX(-Math.PI / 2),
      darkTrimMat,
    );
    seeker.position.z = -1.44 * scale;
    mGroup.add(seeker);

    const finH = new THREE.BoxGeometry(0.42 * scale, 0.02, 0.28 * scale);
    const finV = new THREE.BoxGeometry(0.02, 0.42 * scale, 0.28 * scale);
    for (const fz of [-0.92 * scale, 0.98 * scale]) {
      const fh = new THREE.Mesh(finH, darkTrimMat);
      fh.position.z = fz;
      mGroup.add(fh);
      const fv = new THREE.Mesh(finV, darkTrimMat);
      fv.position.z = fz;
      mGroup.add(fv);
    }
    root.add(mGroup);
  };

  for (const sx of [-1, 1]) {
    const rail = new THREE.Mesh(new THREE.BoxGeometry(0.09, 0.1, 2.35), darkTrimMat);
    rail.position.set(sx * 6.78, 0.04, 1.8);
    root.add(rail);
    buildMissile(sx * 6.86, 0.04, 1.75, 0.85);

    const pylon = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.3, 1.45), darkTrimMat);
    pylon.position.set(sx * 3.15, -0.15, 1.05);
    root.add(pylon);
    buildMissile(sx * 3.15, -0.35, 1.1, 1.1);

    const inPylon = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.28, 1.55), darkTrimMat);
    inPylon.position.set(sx * 1.95, -0.15, 0.65);
    root.add(inPylon);
    const tank = new THREE.Mesh(
      new THREE.CapsuleGeometry(0.21, 2.35, 6, 12).rotateX(Math.PI / 2),
      hullMat,
    );
    tank.position.set(sx * 1.95, -0.4, 0.65);
    root.add(tank);

    // Electroluminescent Tactical Formation "Slime" Strip Lights (forward fuse & wingtip)
    const fuseSlime = new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.09, 1.15), slimeLightMat);
    fuseSlime.position.set(sx * 1.24, 0.12, -3.65);
    root.add(fuseSlime);

    const tipSlime = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.04, 0.72), slimeLightMat);
    tipSlime.position.set(sx * 6.76, 0.11, 1.3);
    root.add(tipSlime);
  }

  // Animated Flaps & Ailerons
  const leftFlap = new THREE.Mesh(new THREE.BoxGeometry(2.15, 0.075, 0.56), darkTrimMat);
  leftFlap.position.set(-2.15, 0.02, 2.65);
  root.add(leftFlap);

  const rightFlap = new THREE.Mesh(new THREE.BoxGeometry(2.15, 0.075, 0.56), darkTrimMat);
  rightFlap.position.set(2.15, 0.02, 2.65);
  root.add(rightFlap);

  const leftAileron = new THREE.Mesh(new THREE.BoxGeometry(2.05, 0.065, 0.46), darkTrimMat);
  leftAileron.position.set(-4.65, 0.02, 2.52);
  root.add(leftAileron);

  const rightAileron = new THREE.Mesh(new THREE.BoxGeometry(2.05, 0.065, 0.46), darkTrimMat);
  rightAileron.position.set(4.65, 0.02, 2.52);
  root.add(rightAileron);

  // All-moving Horizontal Stabilators
  const stabShape = new THREE.Shape();
  stabShape.moveTo(0.75, 0);
  stabShape.lineTo(3.35, 1.4);
  stabShape.lineTo(3.2, 2.25);
  stabShape.lineTo(0.75, 2.15);
  stabShape.closePath();
  const stabGeo = new THREE.ExtrudeGeometry(stabShape, {
    depth: 0.1,
    bevelEnabled: true,
    bevelSize: 0.03,
    bevelThickness: 0.03,
  });
  stabGeo.rotateX(Math.PI / 2);

  const rightStab = new THREE.Mesh(stabGeo, hullMat);
  rightStab.position.set(0, 0.03, 3.65);
  root.add(rightStab);

  const leftStab = new THREE.Mesh(stabGeo, hullMat);
  leftStab.scale.x = -1;
  leftStab.position.set(0, 0.03, 3.65);
  root.add(leftStab);

  // Twin Canted Vertical Stabilizers + Articulated Rudders + Tail RWR Pods + Fin Slime Lights
  const finShape = new THREE.Shape();
  finShape.moveTo(0, 0);
  finShape.lineTo(2.25, 0);
  finShape.lineTo(2.65, 2.25);
  finShape.lineTo(1.28, 2.25);
  finShape.closePath();
  const finGeo = new THREE.ExtrudeGeometry(finShape, {
    depth: 0.1,
    bevelEnabled: true,
    bevelSize: 0.03,
    bevelThickness: 0.03,
  });
  finGeo.rotateY(Math.PI / 2);

  const rightFin = new THREE.Mesh(finGeo, hullMat);
  rightFin.position.set(0.95, 0.3, 4.95);
  rightFin.rotation.z = -0.32;
  root.add(rightFin);

  const leftFin = new THREE.Mesh(finGeo, hullMat);
  leftFin.position.set(-0.95, 0.3, 4.95);
  leftFin.rotation.z = 0.32;
  root.add(leftFin);

  for (const sx of [-1, 1]) {
    const rwr = new THREE.Mesh(
      new THREE.CylinderGeometry(0.06, 0.075, 0.72, 8).rotateX(Math.PI / 2),
      darkTrimMat,
    );
    rwr.position.set(sx * 1.62, 2.48, 3.65);
    root.add(rwr);

    const tailSlime = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.92, 0.06), slimeLightMat);
    tailSlime.position.set(sx * 1.32, 1.48, 3.9);
    tailSlime.rotation.z = -sx * 0.32;
    root.add(tailSlime);
  }

  const rudderGeo = new THREE.BoxGeometry(0.085, 1.85, 0.56);
  const leftRudder = new THREE.Mesh(rudderGeo, darkTrimMat);
  leftRudder.position.set(-1.38, 1.28, 5.0);
  leftRudder.rotation.z = 0.32;
  root.add(leftRudder);

  const rightRudder = new THREE.Mesh(rudderGeo, darkTrimMat);
  rightRudder.position.set(1.38, 1.28, 5.0);
  rightRudder.rotation.z = -0.32;
  root.add(rightRudder);

  // Ventral twin stability strakes
  for (const sx of [-0.72, 0.72]) {
    const strake = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.38, 1.85), darkTrimMat);
    strake.position.set(sx, -0.5, 4.05);
    strake.rotation.z = sx < 0 ? -0.25 : 0.25;
    root.add(strake);
  }

  // Dorsal Speedbrake Flap
  const airbrakePivot = new THREE.Group();
  airbrakePivot.position.set(0, 0.58, 1.15);
  root.add(airbrakePivot);
  const airbrakeDoor = new THREE.Mesh(new THREE.BoxGeometry(0.94, 0.08, 1.5), darkTrimMat);
  airbrakeDoor.position.set(0, 0, 0.75);
  airbrakePivot.add(airbrakeDoor);

  // 4. Cockpit Tub, Ejection Seat, Pilot Helmet & Gold-Tinted Hinged Stealth Canopy
  const seatBack = new THREE.Mesh(new THREE.BoxGeometry(0.38, 0.72, 0.2), darkTrimMat);
  seatBack.position.set(0, 0.62, -2.02);
  seatBack.rotation.x = -0.18;
  root.add(seatBack);

  const headrest = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.22, 0.16), darkTrimMat);
  headrest.position.set(0, 0.96, -1.96);
  root.add(headrest);

  const pilotHelmet = new THREE.Mesh(
    new THREE.SphereGeometry(0.145, 14, 12),
    new THREE.MeshStandardMaterial({ color: 0x334155, roughness: 0.32, metalness: 0.45 }),
  );
  pilotHelmet.position.set(0, 0.9, -2.2);
  root.add(pilotHelmet);

  const pilotVisor = new THREE.Mesh(
    new THREE.SphereGeometry(0.148, 12, 10, 0, Math.PI, 0.2, 1.1),
    new THREE.MeshStandardMaterial({ color: 0x090d14, roughness: 0.06, metalness: 0.96 }),
  );
  pilotVisor.rotation.y = Math.PI;
  pilotVisor.position.set(0, 0.91, -2.21);
  root.add(pilotVisor);

  const hudGlassMini = new THREE.Mesh(
    new THREE.PlaneGeometry(0.24, 0.16),
    new THREE.MeshBasicMaterial({
      color: new THREE.Color(0.25, 1.35, 0.85),
      transparent: true,
      opacity: 0.65,
      side: THREE.DoubleSide,
      toneMapped: false,
    }),
  );
  hudGlassMini.position.set(0, 0.88, -2.92);
  hudGlassMini.rotation.x = -0.36;
  root.add(hudGlassMini);

  const canopyPivot = new THREE.Group();
  canopyPivot.position.set(0, 0.56, -0.82);
  root.add(canopyPivot);
  const canopyGeo = new THREE.SphereGeometry(0.7, 24, 16);
  canopyGeo.scale(0.84, 0.74, 2.85);
  const canopyMesh = new THREE.Mesh(canopyGeo, canopyMat);
  canopyMesh.position.set(0, 0.08, -1.78);
  canopyPivot.add(canopyMesh);

  const archFrame = new THREE.Mesh(
    new THREE.TorusGeometry(0.56, 0.032, 8, 18, Math.PI),
    darkTrimMat,
  );
  archFrame.scale.set(0.95, 0.85, 1);
  archFrame.position.set(0, 0.02, -2.42);
  canopyPivot.add(archFrame);

  // 5. Multi-Part Retractable Tricycle Landing Gear with Spinning Wheels
  const spinningWheels: THREE.Mesh[] = [];
  const noseGearGroup = new THREE.Group();
  noseGearGroup.position.set(0, -0.36, -4.25);
  root.add(noseGearGroup);

  const noseOuterStrut = new THREE.Mesh(
    new THREE.CylinderGeometry(0.068, 0.062, 0.92, 10),
    titaniumMat,
  );
  noseOuterStrut.position.y = -0.42;
  noseGearGroup.add(noseOuterStrut);

  const noseChromePiston = new THREE.Mesh(
    new THREE.CylinderGeometry(0.044, 0.044, 0.55, 10),
    new THREE.MeshStandardMaterial({ color: 0xe2e8f0, roughness: 0.12, metalness: 0.96 }),
  );
  noseChromePiston.position.y = -1.04;
  noseGearGroup.add(noseChromePiston);

  const wheelGeoNose = new THREE.CylinderGeometry(0.24, 0.24, 0.16, 14).rotateZ(Math.PI / 2);
  const hubGeoNose = new THREE.CylinderGeometry(0.12, 0.12, 0.175, 10).rotateZ(Math.PI / 2);
  for (const wx of [-0.145, 0.145]) {
    const w = new THREE.Mesh(wheelGeoNose, tireMat);
    w.position.set(wx, -1.32, 0);
    noseGearGroup.add(w);
    spinningWheels.push(w);
    const hub = new THREE.Mesh(hubGeoNose, titaniumMat);
    hub.position.set(wx, -1.32, 0);
    noseGearGroup.add(hub);
  }
  const taxiLamp = new THREE.Mesh(new THREE.SphereGeometry(0.09, 8, 8), taxiLampMat);
  taxiLamp.position.set(0, -0.82, -0.1);
  noseGearGroup.add(taxiLamp);

  const buildMainGear = (sx: number) => {
    const g = new THREE.Group();
    g.position.set(sx * 1.28, -0.34, 0.65);
    root.add(g);

    const strut = new THREE.Mesh(new THREE.CylinderGeometry(0.088, 0.078, 1.15, 10), titaniumMat);
    strut.position.set(sx * 0.14, -0.52, 0);
    strut.rotation.z = sx * 0.14;
    g.add(strut);

    const piston = new THREE.Mesh(
      new THREE.CylinderGeometry(0.056, 0.056, 0.52, 10),
      new THREE.MeshStandardMaterial({ color: 0xe2e8f0, roughness: 0.14, metalness: 0.96 }),
    );
    piston.position.set(sx * 0.28, -1.14, 0);
    g.add(piston);

    const tire = new THREE.Mesh(
      new THREE.CylinderGeometry(0.37, 0.37, 0.24, 16).rotateZ(Math.PI / 2),
      tireMat,
    );
    tire.position.set(sx * 0.33, -1.38, 0);
    g.add(tire);
    spinningWheels.push(tire);

    const rim = new THREE.Mesh(
      new THREE.CylinderGeometry(0.19, 0.19, 0.255, 12).rotateZ(Math.PI / 2),
      titaniumMat,
    );
    rim.position.set(sx * 0.33, -1.38, 0);
    g.add(rim);

    const door = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.88, 0.68), hullMat);
    door.position.set(sx * 0.5, -0.45, 0);
    g.add(door);
    return g;
  };
  const leftMainGear = buildMainGear(-1);
  const rightMainGear = buildMainGear(1);

  // 6. Articulated Titanium Turkey-Feather Afterburner Nozzles, Burner Rings & Gradient Plumes
  const nozzleRings: THREE.Group[] = [];
  const burnerRings: THREE.Mesh[] = [];
  const petalGeo = new THREE.BoxGeometry(0.11, 0.055, 0.68);
  const burnerRingGeo = new THREE.TorusGeometry(0.28, 0.045, 8, 16);
  for (const nx of [-0.56, 0.56]) {
    const collar = new THREE.Mesh(
      new THREE.CylinderGeometry(0.45, 0.43, 0.55, 16).rotateX(Math.PI / 2),
      titaniumMat,
    );
    collar.position.set(nx, -0.04, 4.72);
    root.add(collar);

    const bRing = new THREE.Mesh(burnerRingGeo, burnerRingMat);
    bRing.position.set(nx, -0.04, 5.08);
    root.add(bRing);
    burnerRings.push(bRing);

    const petalGroup = new THREE.Group();
    petalGroup.position.set(nx, -0.04, 5.12);
    for (let p = 0; p < 12; p++) {
      const a = (p / 12) * Math.PI * 2;
      const petal = new THREE.Mesh(petalGeo, exhaustPetalMat);
      petal.position.set(Math.cos(a) * 0.37, Math.sin(a) * 0.37, 0.15);
      petal.rotation.z = a + Math.PI / 2;
      petal.rotation.x = 0.12;
      petalGroup.add(petal);
    }
    root.add(petalGroup);
    nozzleRings.push(petalGroup);
  }

  // Open-ended tapered exhaust tubes with gradient alpha texture for silky afterburner look
  const flameGeo = new THREE.CylinderGeometry(0.35, 0.06, 3.8, 16, 1, true);
  flameGeo.rotateX(Math.PI / 2);
  flameGeo.translate(0, 0, 1.9);

  const leftFlame = new THREE.Mesh(flameGeo, flameMat);
  leftFlame.position.set(-0.56, -0.04, 5.22);
  root.add(leftFlame);

  const rightFlame = new THREE.Mesh(flameGeo, flameMat);
  rightFlame.position.set(0.56, -0.04, 5.22);
  root.add(rightFlame);

  // Inner blue-white core + crisp Mach shock diamond discs
  const coreGeo = new THREE.CylinderGeometry(0.21, 0.03, 2.8, 12, 1, true);
  coreGeo.rotateX(Math.PI / 2);
  coreGeo.translate(0, 0, 1.4);

  const leftCore = new THREE.Mesh(coreGeo, coreMat);
  leftCore.position.set(-0.56, -0.04, 5.24);
  root.add(leftCore);

  const rightCore = new THREE.Mesh(coreGeo, coreMat);
  rightCore.position.set(0.56, -0.04, 5.24);
  root.add(rightCore);

  const diamondGeo = new THREE.ConeGeometry(0.14, 0.32, 10);
  diamondGeo.rotateX(-Math.PI / 2);
  const shockDiamonds: THREE.Mesh[] = [];
  for (const nx of [-0.56, 0.56]) {
    for (let d = 0; d < 3; d++) {
      const dm = new THREE.Mesh(diamondGeo, coreMat);
      dm.position.set(nx, -0.04, 5.75 + d * 0.72);
      dm.scale.setScalar(1 - d * 0.22);
      root.add(dm);
      shockDiamonds.push(dm);
    }
  }

  // Smoothly Fading High-G Wingtip Condensation Vortex Ribbons
  const vortexMat = new THREE.MeshBasicMaterial({
    map: vortexFadeTex,
    color: 0xf1f5f9,
    transparent: true,
    opacity: 0,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
  const vortexGeo = new THREE.CylinderGeometry(0.05, 0.22, 13, 8, 1, true);
  vortexGeo.rotateX(Math.PI / 2);
  vortexGeo.translate(0, 0, 6.5);

  const leftVortex = new THREE.Mesh(vortexGeo, vortexMat);
  leftVortex.position.set(-6.86, 0.06, 2.4);
  root.add(leftVortex);

  const rightVortex = new THREE.Mesh(vortexGeo, vortexMat);
  rightVortex.position.set(6.86, 0.06, 2.4);
  root.add(rightVortex);

  // Prandtl-Glauert Transonic Vapor Cone (Mach 0.96 - 1.05)
  const machConeMat = new THREE.MeshBasicMaterial({
    map: vortexFadeTex,
    color: 0xf8fafc,
    transparent: true,
    opacity: 0,
    side: THREE.DoubleSide,
    depthWrite: false,
  });
  const machConeGeo = new THREE.ConeGeometry(4.6, 3.8, 24, 1, true);
  machConeGeo.rotateX(-Math.PI / 2);
  const machCone = new THREE.Mesh(machConeGeo, machConeMat);
  machCone.position.set(0, 0.05, 1.1);
  machCone.visible = false;
  root.add(machCone);

  // HDR Wingtip Navigation & Dorsal Anti-Collision Strobe
  const navGeo = new THREE.SphereGeometry(0.11, 8, 8);
  const portLight = new THREE.Mesh(
    navGeo,
    new THREE.MeshBasicMaterial({ color: new THREE.Color(1.75, 0.25, 0.25), toneMapped: false }),
  );
  portLight.position.set(-6.86, 0.06, 2.15);
  root.add(portLight);

  const starboardLight = new THREE.Mesh(
    navGeo,
    new THREE.MeshBasicMaterial({ color: new THREE.Color(0.25, 1.75, 0.9), toneMapped: false }),
  );
  starboardLight.position.set(6.86, 0.06, 2.15);
  root.add(starboardLight);

  const strobeMat = new THREE.MeshBasicMaterial({ color: 0xffffff, toneMapped: false });
  const strobe = new THREE.Mesh(new THREE.SphereGeometry(0.12, 8, 8), strobeMat);
  strobe.position.set(0, 0.72, 1.85);
  root.add(strobe);

  // Enable real shadow casting on structural airframe meshes
  const noShadowSet = new Set<THREE.Object3D>([
    leftFlame,
    rightFlame,
    leftCore,
    rightCore,
    leftVortex,
    rightVortex,
    machCone,
    canopyMesh,
    hudGlassMini,
    ...burnerRings,
    ...shockDiamonds,
  ]);
  root.traverse((obj) => {
    if (obj instanceof THREE.Mesh && !noShadowSet.has(obj)) {
      obj.castShadow = true;
      obj.receiveShadow = true;
    }
  });

  const update = (
    aircraft: AircraftState,
    input: FlightInputState,
    elapsed: number,
    nightFactor = 0,
  ) => {
    const g = aircraft.systems.gearDeploy;
    const gearVisible = g > 0.04;
    noseGearGroup.visible = gearVisible;
    leftMainGear.visible = gearVisible;
    rightMainGear.visible = gearVisible;

    noseGearGroup.rotation.x = (1 - g) * (Math.PI * 0.52);
    leftMainGear.rotation.z = -(1 - g) * (Math.PI * 0.5);
    rightMainGear.rotation.z = (1 - g) * (Math.PI * 0.5);
    taxiLamp.visible = aircraft.systems.gearDown && g > 0.75;

    if (aircraft.onGround && gearVisible) {
      const wheelRot = -(elapsed * aircraft.speedKnots * 0.35) % (Math.PI * 2);
      for (const w of spinningWheels) {
        w.rotation.x = wheelRot;
      }
    }

    const flapAngle = -aircraft.systems.flapsStep * 0.28;
    leftFlap.rotation.x = flapAngle;
    rightFlap.rotation.x = flapAngle;

    const aileronCmd = (input.bankRight ? 1 : 0) - (input.bankLeft ? 1 : 0);
    leftAileron.rotation.x = aileronCmd * 0.35;
    rightAileron.rotation.x = -aileronCmd * 0.35;

    const pitchCmd = (input.pitchUp ? 1 : 0) - (input.pitchDown ? 1 : 0);
    leftStab.rotation.x = -pitchCmd * 0.24;
    rightStab.rotation.x = -pitchCmd * 0.24;

    const yawCmd = (input.yawRight ? 1 : 0) - (input.yawLeft ? 1 : 0);
    leftRudder.rotation.y = yawCmd * 0.32;
    rightRudder.rotation.y = yawCmd * 0.32;

    airbrakePivot.rotation.x = -aircraft.systems.airbrakeDeploy * 0.78;
    canopyPivot.rotation.x = aircraft.systems.canopyDeploy * 0.62;

    // Spin intake compressor fans smoothly with throttle
    const fanSpin = elapsed * (18 + aircraft.throttle * 42);
    for (const f of engineFans) {
      f.rotation.z = fanSpin;
    }

    // Nozzle iris expands with afterburner & contracts at idle
    const abActive = aircraft.afterburnerTimer > 0 || aircraft.throttle > 0.95;
    const irisScale = abActive ? 1.09 : 0.88 + aircraft.throttle * 0.14;
    for (const nr of nozzleRings) {
      nr.scale.set(irisScale, irisScale, 1);
    }
    const burnerGlow = abActive ? 1.85 : aircraft.throttle * 0.95;
    burnerRingMat.color.setRGB(1.15 * burnerGlow, 0.55 * burnerGlow, 0.16 * burnerGlow);
    for (const br of burnerRings) {
      br.visible = aircraft.throttle > 0.18 || abActive;
    }

    const speedRatio = Math.max(0, (aircraft.speedKnots - 140) / 1340);
    const pulse = 0.9 + Math.sin(elapsed * 34) * 0.13;
    const scaleZ = Math.max(
      0.06,
      (aircraft.throttle * 0.65 + speedRatio * 0.55 + (abActive ? 1.25 : 0)) * pulse,
    );
    leftFlame.visible = aircraft.throttle > 0.15 || abActive;
    rightFlame.visible = aircraft.throttle > 0.15 || abActive;
    leftFlame.scale.set(1, 1, scaleZ);
    rightFlame.scale.set(1, 1, scaleZ);
    flameMat.opacity = abActive ? 0.94 : 0.38 + aircraft.throttle * 0.35;

    leftCore.visible = abActive;
    rightCore.visible = abActive;
    for (let i = 0; i < shockDiamonds.length; i++) {
      shockDiamonds[i].visible = abActive;
      if (abActive) {
        const dScale = 0.88 + Math.sin(elapsed * 46 + i) * 0.16;
        shockDiamonds[i].scale.set(dScale, dScale, scaleZ * 0.65);
      }
    }
    if (abActive) {
      const diamondPulse = 0.88 + Math.cos(elapsed * 42) * 0.16;
      leftCore.scale.set(1, 1, scaleZ * 0.88 * diamondPulse);
      rightCore.scale.set(1, 1, scaleZ * 0.88 * diamondPulse);
    }

    const vortexStrength = Math.max(
      0,
      Math.min(
        0.55,
        ((Math.abs(aircraft.gLoad) - 2.4) * 0.13 + (aircraft.aoaDeg - 8.5) * 0.04) *
          (aircraft.onGround ? 0 : 1),
      ),
    );
    vortexMat.opacity = vortexStrength;
    leftVortex.visible = vortexStrength > 0.03;
    rightVortex.visible = vortexStrength > 0.03;
    const vortexLen = 0.75 + vortexStrength * 1.9;
    leftVortex.scale.set(1, 1, vortexLen);
    rightVortex.scale.set(1, 1, vortexLen);

    const mach = aircraft.speedKnots / 661.47;
    const transonicProximity = Math.max(0, 1 - Math.abs(mach - 1.0) / 0.055);
    machCone.visible = !aircraft.onGround && transonicProximity > 0.08;
    if (machCone.visible) {
      machConeMat.opacity = transonicProximity * 0.38;
      const coneScale = 0.86 + Math.sin(elapsed * 24) * 0.04;
      machCone.scale.set(coneScale, coneScale, 1);
    }

    // Electroluminescent formation "slime" strips come alive at dusk/night
    const n = THREE.MathUtils.clamp(nightFactor, 0, 1);
    slimeLightMat.color.setRGB(0.1 + n * 0.35, 0.36 + n * 1.25, 0.18 + n * 0.48);

    const blink = Math.sin(elapsed * 7.5) > 0.84;
    if (blink) {
      strobeMat.color.setRGB(2.0, 2.0, 2.0);
    } else {
      strobeMat.color.setHex(0x1e293b);
    }
  };

  const dispose = () => {
    skin.map.dispose();
    skin.bumpMap.dispose();
    skin.roughnessMap.dispose();
    outerPlumeTex.dispose();
    innerCoreTex.dispose();
    vortexFadeTex.dispose();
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
