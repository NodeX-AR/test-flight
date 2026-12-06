import * as THREE from 'three';
import type {
  AircraftState,
  AirportFeature,
  AtcRadioMessage,
  CockpitControlId,
  LiveAtmosphereState,
  LiveTrafficFlight,
} from './types';
import { KNOTS_PER_MACH } from './physics';

export interface CockpitInteractiveHit {
  controlId: CockpitControlId;
  label: string;
}

export interface CockpitAssembly {
  root: THREE.Group;
  interactiveTargets: THREE.Object3D[];
  updateInstruments: (
    aircraft: AircraftState,
    atmosphere: LiveAtmosphereState,
    aglMeters: number,
    elapsed: number,
    traffic: LiveTrafficFlight[],
    airports: AirportFeature[],
    atcLog: AtcRadioMessage[],
  ) => void;
  dispose: () => void;
}

function createCarbonPanelTexture(): { map: THREE.CanvasTexture; bump: THREE.CanvasTexture } {
  const mapCanvas = document.createElement('canvas');
  mapCanvas.width = 256;
  mapCanvas.height = 256;
  const mCtx = mapCanvas.getContext('2d');

  const bumpCanvas = document.createElement('canvas');
  bumpCanvas.width = 256;
  bumpCanvas.height = 256;
  const bCtx = bumpCanvas.getContext('2d');

  if (mCtx && bCtx) {
    mCtx.fillStyle = '#141923';
    mCtx.fillRect(0, 0, 256, 256);
    bCtx.fillStyle = '#808080';
    bCtx.fillRect(0, 0, 256, 256);

    for (let y = 0; y < 256; y += 4) {
      for (let x = 0; x < 256; x += 4) {
        const checker = ((x + y) / 4) % 2 === 0;
        mCtx.fillStyle = checker ? 'rgba(255,255,255,0.03)' : 'rgba(0,0,0,0.08)';
        mCtx.fillRect(x, y, 3, 3);
        bCtx.fillStyle = checker ? '#929292' : '#707070';
        bCtx.fillRect(x, y, 3, 3);
      }
    }

    mCtx.strokeStyle = 'rgba(0,0,0,0.65)';
    mCtx.lineWidth = 2;
    mCtx.strokeRect(4, 4, 248, 248);
    bCtx.strokeStyle = '#303030';
    bCtx.lineWidth = 2;
    bCtx.strokeRect(4, 4, 248, 248);

    const rivetCoords = [14, 72, 128, 184, 242];
    for (const rx of rivetCoords) {
      for (const ry of [14, 242]) {
        mCtx.fillStyle = '#2d3748';
        mCtx.beginPath();
        mCtx.arc(rx, ry, 2.5, 0, Math.PI * 2);
        mCtx.fill();
        bCtx.fillStyle = '#c8c8c8';
        bCtx.beginPath();
        bCtx.arc(rx, ry, 2.5, 0, Math.PI * 2);
        bCtx.fill();
      }
    }
  }

  const map = new THREE.CanvasTexture(mapCanvas);
  map.colorSpace = THREE.SRGBColorSpace;
  map.wrapS = THREE.RepeatWrapping;
  map.wrapT = THREE.RepeatWrapping;
  map.repeat.set(3, 2);

  const bump = new THREE.CanvasTexture(bumpCanvas);
  bump.wrapS = THREE.RepeatWrapping;
  bump.wrapT = THREE.RepeatWrapping;
  bump.repeat.set(3, 2);
  return { map, bump };
}

function createSideAvionicsTexture(side: 'left' | 'right'): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 512;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.fillStyle = '#0f141d';
    ctx.fillRect(0, 0, 256, 512);

    const labels =
      side === 'left'
        ? ['THROTTLE QUAD', 'FLAP / GEAR', 'COMM 1 / VHF', 'FUEL MASTER', 'AP / TRIM', 'ECS BLEED']
        : ['SENSOR PWR', 'RADAR MODE', 'HUD / HMD', 'OXYGEN SYS', 'HYDRAULICS', 'MASTER ARM'];

    labels.forEach((lbl, idx) => {
      const y = 16 + idx * 80;
      ctx.fillStyle = '#171e2b';
      ctx.fillRect(14, y, 228, 68);
      ctx.strokeStyle = '#334155';
      ctx.lineWidth = 2;
      ctx.strokeRect(14, y, 228, 68);

      ctx.fillStyle = '#94a3b8';
      ctx.font = 'bold 14px monospace';
      ctx.fillText(lbl, 24, y + 22);

      for (let s = 0; s < 4; s++) {
        const sx = 34 + s * 52;
        const sy = y + 44;
        ctx.fillStyle = '#070a0f';
        ctx.beginPath();
        ctx.arc(sx, sy, 10, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = s === 0 ? '#10b981' : s === 3 && idx === 5 ? '#f59e0b' : '#cbd5e1';
        ctx.beginPath();
        ctx.arc(sx, sy, 5, 0, Math.PI * 2);
        ctx.fill();
      }
    });
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function createUfcTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 128;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.fillStyle = '#0b1018';
    ctx.fillRect(0, 0, 256, 128);
    ctx.strokeStyle = '#2d3748';
    ctx.lineWidth = 3;
    ctx.strokeRect(3, 3, 250, 122);

    ctx.fillStyle = '#04120c';
    ctx.fillRect(12, 10, 232, 32);
    ctx.fillStyle = '#34d399';
    ctx.font = 'bold 15px monospace';
    ctx.fillText('COM1 124.85  ATC PTT', 16, 31);

    const keys = ['1', '2', '3', 'ATC', '4', '5', '6', 'ALT', '7', '8', '9', 'HUD'];
    keys.forEach((k, i) => {
      const col = i % 4;
      const row = Math.floor(i / 4);
      const kx = 14 + col * 58;
      const ky = 50 + row * 24;
      ctx.fillStyle = col === 3 ? '#0c271d' : '#1b2432';
      ctx.fillRect(kx, ky, 50, 19);
      ctx.strokeStyle = col === 3 ? '#10b981' : '#334155';
      ctx.lineWidth = 1;
      ctx.strokeRect(kx, ky, 50, 19);
      ctx.fillStyle = col === 3 ? '#34d399' : '#cbd5e1';
      ctx.font = 'bold 12px monospace';
      ctx.fillText(k, kx + 10, ky + 14);
    });
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function createCautionPodTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 64;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.fillStyle = '#080b10';
    ctx.fillRect(0, 0, 256, 64);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function createHazardStripeTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 64;
  canvas.height = 64;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.fillStyle = '#f59e0b';
    ctx.fillRect(0, 0, 64, 64);
    ctx.fillStyle = '#111827';
    for (let i = -64; i < 128; i += 16) {
      ctx.beginPath();
      ctx.moveTo(i, 0);
      ctx.lineTo(i + 8, 0);
      ctx.lineTo(i - 24, 64);
      ctx.lineTo(i - 32, 64);
      ctx.closePath();
      ctx.fill();
    }
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  return tex;
}

function tagInteractive(obj: THREE.Object3D, controlId: CockpitControlId, label: string, list: THREE.Object3D[]) {
  obj.userData.controlId = controlId;
  obj.userData.label = label;
  list.push(obj);
}

export function buildCockpitInterior(): CockpitAssembly {
  const root = new THREE.Group();
  const interactiveTargets: THREE.Object3D[] = [];

  const { map: carbonMap, bump: carbonBump } = createCarbonPanelTexture();
  const leftConsoleTex = createSideAvionicsTexture('left');
  const rightConsoleTex = createSideAvionicsTexture('right');
  const ufcTex = createUfcTexture();
  const leftCautionTex = createCautionPodTexture();
  const rightCautionTex = createCautionPodTexture();
  const hazardTex = createHazardStripeTexture();

  const carbonMat = new THREE.MeshStandardMaterial({
    map: carbonMap,
    bumpMap: carbonBump,
    bumpScale: 0.008,
    roughness: 0.72,
    metalness: 0.25,
  });

  const titaniumMat = new THREE.MeshStandardMaterial({
    color: 0x252f3f,
    bumpMap: carbonBump,
    bumpScale: 0.004,
    roughness: 0.36,
    metalness: 0.72,
  });

  const matteRubberMat = new THREE.MeshStandardMaterial({
    color: 0x0b0f16,
    roughness: 0.9,
    metalness: 0.08,
  });

  const stealthHullMat = new THREE.MeshStandardMaterial({
    color: 0x1e2634,
    bumpMap: carbonBump,
    bumpScale: 0.005,
    roughness: 0.48,
    metalness: 0.45,
  });

  const mirrorChromeMat = new THREE.MeshStandardMaterial({
    color: 0xcbd5e1,
    roughness: 0.06,
    metalness: 0.96,
  });

  const canopyGlassMat = new THREE.MeshPhysicalMaterial({
    color: 0xdbeafe,
    transparent: true,
    opacity: 0.05,
    roughness: 0.06,
    metalness: 0.1,
    reflectivity: 0.85,
    depthWrite: false,
    side: THREE.BackSide,
  });

  // ------------------------------------------------------------
  // 1. FORWARD STEALTH NOSE, CHINE STRAKES & PITOT PROBE
  // ------------------------------------------------------------
  const noseShape = new THREE.Shape();
  noseShape.moveTo(0, 0.24);
  noseShape.lineTo(0.46, 0.02);
  noseShape.lineTo(0.26, -0.14);
  noseShape.lineTo(-0.26, -0.14);
  noseShape.lineTo(-0.46, 0.02);
  noseShape.closePath();

  const noseGeo = new THREE.ExtrudeGeometry(noseShape, {
    depth: 3.4,
    bevelEnabled: true,
    bevelSegments: 2,
    bevelSize: 0.03,
    bevelThickness: 0.06,
  });
  const noseBody = new THREE.Mesh(noseGeo, stealthHullMat);
  noseBody.position.set(0, 0.68, -6.2);
  noseBody.rotation.x = 0.06;
  root.add(noseBody);

  const radomeTip = new THREE.Mesh(
    new THREE.ConeGeometry(0.24, 1.5, 8).rotateX(-Math.PI / 2),
    matteRubberMat,
  );
  radomeTip.position.set(0, 0.72, -6.85);
  root.add(radomeTip);

  const pitot = new THREE.Mesh(
    new THREE.CylinderGeometry(0.008, 0.015, 0.65, 6).rotateX(-Math.PI / 2),
    mirrorChromeMat,
  );
  pitot.position.set(0, 0.71, -7.8);
  root.add(pitot);

  const lexShape = new THREE.Shape();
  lexShape.moveTo(0.42, 0);
  lexShape.lineTo(1.25, 1.4);
  lexShape.lineTo(3.4, 2.35);
  lexShape.lineTo(3.4, 3.2);
  lexShape.lineTo(0.42, 3.1);
  lexShape.closePath();
  const lexGeo = new THREE.ExtrudeGeometry(lexShape, { depth: 0.06, bevelEnabled: false });
  lexGeo.rotateX(Math.PI / 2);

  const rightLex = new THREE.Mesh(lexGeo, stealthHullMat);
  rightLex.position.set(0, 0.72, -3.5);
  root.add(rightLex);

  const leftLex = new THREE.Mesh(lexGeo, stealthHullMat);
  leftLex.scale.x = -1;
  leftLex.position.set(0, 0.72, -3.5);
  root.add(leftLex);

  // ------------------------------------------------------------
  // 2. ARTICULATED CANOPY ARCH (TILTS OPEN WITH CANOPY DEPLOY)
  // ------------------------------------------------------------
  const canopyArchPivot = new THREE.Group();
  canopyArchPivot.position.set(0, 0.88, -1.55);
  root.add(canopyArchPivot);

  const localZ = (z: number) => z + 1.55;
  const localY = (y: number) => y - 0.88;

  const frontCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(-0.66, localY(0.88), localZ(-2.55)),
    new THREE.Vector3(-0.62, localY(1.32), localZ(-2.56)),
    new THREE.Vector3(-0.34, localY(1.58), localZ(-2.52)),
    new THREE.Vector3(0, localY(1.65), localZ(-2.48)),
    new THREE.Vector3(0.34, localY(1.58), localZ(-2.52)),
    new THREE.Vector3(0.62, localY(1.32), localZ(-2.56)),
    new THREE.Vector3(0.66, localY(0.88), localZ(-2.55)),
  ]);
  const frontBow = new THREE.Mesh(
    new THREE.TubeGeometry(frontCurve, 36, 0.022, 10, false),
    titaniumMat,
  );
  canopyArchPivot.add(frontBow);

  const sealBow = new THREE.Mesh(
    new THREE.TubeGeometry(frontCurve, 32, 0.013, 8, false),
    matteRubberMat,
  );
  sealBow.position.z = 0.014;
  canopyArchPivot.add(sealBow);

  const overheadSpine = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.032, 1.15), titaniumMat);
  overheadSpine.position.set(0, localY(1.66), localZ(-1.96));
  canopyArchPivot.add(overheadSpine);

  for (const sx of [-0.24, 0.24]) {
    const mirrorHousing = new THREE.Mesh(new THREE.BoxGeometry(0.135, 0.044, 0.032), carbonMat);
    mirrorHousing.position.set(sx, localY(1.56), localZ(-2.48));
    mirrorHousing.rotation.y = sx < 0 ? 0.22 : -0.22;
    mirrorHousing.rotation.x = 0.18;
    canopyArchPivot.add(mirrorHousing);

    const mirrorFace = new THREE.Mesh(new THREE.PlaneGeometry(0.118, 0.031), mirrorChromeMat);
    mirrorFace.position.set(sx, localY(1.56), localZ(-2.463));
    mirrorFace.rotation.y = sx < 0 ? 0.22 : -0.22;
    mirrorFace.rotation.x = 0.18;
    canopyArchPivot.add(mirrorFace);

    const sign = sx < 0 ? -1 : 1;
    const grabCurve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(sign * 0.56, localY(1.38), localZ(-2.54)),
      new THREE.Vector3(sign * 0.49, localY(1.36), localZ(-2.5)),
      new THREE.Vector3(sign * 0.45, localY(1.43), localZ(-2.49)),
      new THREE.Vector3(sign * 0.49, localY(1.48), localZ(-2.51)),
    ]);
    const grabLoop = new THREE.Mesh(
      new THREE.TubeGeometry(grabCurve, 14, 0.0065, 8, false),
      titaniumMat,
    );
    canopyArchPivot.add(grabLoop);
  }

  const compassBody = new THREE.Mesh(new THREE.BoxGeometry(0.068, 0.044, 0.05), matteRubberMat);
  compassBody.position.set(0, localY(1.605), localZ(-2.46));
  canopyArchPivot.add(compassBody);

  const boltGeo = new THREE.CylinderGeometry(0.005, 0.005, 0.012, 6).rotateX(Math.PI / 2);
  for (let i = 0; i <= 8; i++) {
    const pt = frontCurve.getPoint(i / 8);
    const bolt = new THREE.Mesh(boltGeo, mirrorChromeMat);
    bolt.position.set(pt.x, pt.y, pt.z + 0.016);
    canopyArchPivot.add(bolt);
  }

  const domeGeo = new THREE.SphereGeometry(0.88, 24, 16);
  domeGeo.scale(0.88, 0.9, 1.55);
  const canopyDome = new THREE.Mesh(domeGeo, canopyGlassMat);
  canopyDome.position.set(0, localY(1.16), localZ(-2.02));
  canopyArchPivot.add(canopyDome);

  // Closed Cockpit Tub Floor, Knee Bulkheads & Sill Rails
  const tubFloor = new THREE.Mesh(new THREE.BoxGeometry(1.36, 0.08, 2.2), matteRubberMat);
  tubFloor.position.set(0, 0.54, -2.15);
  root.add(tubFloor);

  const centerPedestal = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.24, 0.55), carbonMat);
  centerPedestal.position.set(0, 0.62, -2.62);
  root.add(centerPedestal);

  for (const sx of [-1, 1]) {
    const sillOuter = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.16, 2.0), carbonMat);
    sillOuter.position.set(sx * 0.66, 0.85, -2.18);
    root.add(sillOuter);

    const sideWall = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.34, 2.05), carbonMat);
    sideWall.position.set(sx * 0.56, 0.64, -2.18);
    root.add(sideWall);

    const sillLip = new THREE.Mesh(new THREE.BoxGeometry(0.042, 0.045, 1.95), titaniumMat);
    sillLip.position.set(sx * 0.59, 0.91, -2.18);
    root.add(sillLip);

    const sideDeck = new THREE.Mesh(
      new THREE.PlaneGeometry(0.21, 1.18).rotateX(-Math.PI / 2),
      new THREE.MeshBasicMaterial({ map: sx < 0 ? leftConsoleTex : rightConsoleTex }),
    );
    sideDeck.position.set(sx * 0.535, 0.812, -2.16);
    root.add(sideDeck);
  }

  // Port-side Interactive Canopy Latch & Emergency Jettison Handle
  const jettisonPocket = new THREE.Mesh(new THREE.BoxGeometry(0.022, 0.056, 0.065), matteRubberMat);
  jettisonPocket.position.set(-0.56, 0.885, -2.52);
  root.add(jettisonPocket);

  const jettisonHandle = new THREE.Mesh(
    new THREE.TorusGeometry(0.018, 0.005, 6, 14),
    new THREE.MeshStandardMaterial({ map: hazardTex, roughness: 0.45 }),
  );
  jettisonHandle.position.set(-0.542, 0.885, -2.52);
  jettisonHandle.rotation.y = Math.PI / 2.2;
  tagInteractive(jettisonHandle, 'canopy', 'CANOPY LATCH [C]', interactiveTargets);
  root.add(jettisonHandle);

  // ------------------------------------------------------------
  // 3. CURVED GLARE SHIELD, CLICKABLE CAUTION PODS & UFC
  // ------------------------------------------------------------
  const coamingCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(-0.62, 0.92, -2.66),
    new THREE.Vector3(-0.36, 1.005, -2.675),
    new THREE.Vector3(0, 1.035, -2.69),
    new THREE.Vector3(0.36, 1.005, -2.675),
    new THREE.Vector3(0.62, 0.92, -2.66),
  ]);
  const coamingLip = new THREE.Mesh(
    new THREE.TubeGeometry(coamingCurve, 28, 0.022, 10, false),
    matteRubberMat,
  );
  root.add(coamingLip);

  const coamingDeck = new THREE.Mesh(new THREE.BoxGeometry(1.16, 0.032, 0.34), carbonMat);
  coamingDeck.position.set(0, 0.985, -2.89);
  coamingDeck.rotation.x = 0.06;
  root.add(coamingDeck);

  const leftCautionPanel = new THREE.Mesh(
    new THREE.PlaneGeometry(0.22, 0.036),
    new THREE.MeshBasicMaterial({ map: leftCautionTex }),
  );
  leftCautionPanel.position.set(-0.265, 0.958, -2.65);
  leftCautionPanel.rotation.x = -0.14;
  tagInteractive(leftCautionPanel, 'cautionAck', 'MASTER CAUTION RESET', interactiveTargets);
  root.add(leftCautionPanel);

  const rightCautionPanel = new THREE.Mesh(
    new THREE.PlaneGeometry(0.22, 0.036),
    new THREE.MeshBasicMaterial({ map: rightCautionTex }),
  );
  rightCautionPanel.position.set(0.265, 0.958, -2.65);
  rightCautionPanel.rotation.x = -0.14;
  tagInteractive(rightCautionPanel, 'cautionAck', 'MASTER WARNING RESET', interactiveTargets);
  root.add(rightCautionPanel);

  const mipPanel = new THREE.Mesh(new THREE.BoxGeometry(1.24, 0.44, 0.16), carbonMat);
  mipPanel.position.set(0, 0.77, -2.79);
  mipPanel.rotation.x = -0.16;
  root.add(mipPanel);

  const ufcBezel = new THREE.Mesh(new THREE.BoxGeometry(0.225, 0.09, 0.03), titaniumMat);
  ufcBezel.position.set(0, 0.968, -2.635);
  ufcBezel.rotation.x = -0.2;
  root.add(ufcBezel);

  const ufcFace = new THREE.Mesh(
    new THREE.PlaneGeometry(0.208, 0.076),
    new THREE.MeshBasicMaterial({ map: ufcTex }),
  );
  ufcFace.position.set(0, 0.968, -2.618);
  ufcFace.rotation.x = -0.2;
  tagInteractive(ufcFace, 'atcTalk', 'COM1 ATC TOWER PTT [T]', interactiveTargets);
  root.add(ufcFace);

  // ------------------------------------------------------------
  // 4. INTERACTIVE LANDING GEAR LEVER, FLAPS, AIRBRAKE & MASTER ARM
  // ------------------------------------------------------------
  // Physical Landing Gear Lever + Wheel Knob on Left MIP
  const gearHousing = new THREE.Mesh(new THREE.BoxGeometry(0.056, 0.11, 0.025), matteRubberMat);
  gearHousing.position.set(-0.445, 0.84, -2.675);
  gearHousing.rotation.x = -0.16;
  root.add(gearHousing);

  const gearLightsMat = new THREE.MeshBasicMaterial({ color: 0x334155 });
  const gearStatusBar = new THREE.Mesh(new THREE.BoxGeometry(0.042, 0.022, 0.014), gearLightsMat);
  gearStatusBar.position.set(-0.445, 0.875, -2.658);
  gearStatusBar.rotation.x = -0.16;
  root.add(gearStatusBar);

  const gearLeverPivot = new THREE.Group();
  gearLeverPivot.position.set(-0.445, 0.825, -2.66);
  root.add(gearLeverPivot);

  const gearArm = new THREE.Mesh(
    new THREE.CylinderGeometry(0.005, 0.005, 0.055, 8).rotateX(Math.PI / 2),
    mirrorChromeMat,
  );
  gearArm.position.z = 0.028;
  gearLeverPivot.add(gearArm);

  const gearWheelKnob = new THREE.Mesh(
    new THREE.CylinderGeometry(0.015, 0.015, 0.016, 12).rotateZ(Math.PI / 2),
    new THREE.MeshStandardMaterial({ color: 0xf8fafc, roughness: 0.4 }),
  );
  gearWheelKnob.position.z = 0.056;
  tagInteractive(gearWheelKnob, 'gear', 'LANDING GEAR LEVER [G]', interactiveTargets);
  gearLeverPivot.add(gearWheelKnob);

  // Flaps 3-Position Lever on Left Console
  const flapsPivot = new THREE.Group();
  flapsPivot.position.set(-0.46, 0.825, -2.52);
  root.add(flapsPivot);
  const flapsBase = new THREE.Mesh(new THREE.BoxGeometry(0.036, 0.014, 0.048), matteRubberMat);
  flapsPivot.add(flapsBase);
  const flapsSwitch = new THREE.Mesh(new THREE.BoxGeometry(0.018, 0.036, 0.012), titaniumMat);
  flapsSwitch.position.y = 0.02;
  tagInteractive(flapsSwitch, 'flaps', 'FLAPS SELECTOR [F]', interactiveTargets);
  flapsPivot.add(flapsSwitch);

  // Speedbrake / Airbrake Switch (sleek dark titanium rocker with amber trim)
  const airbrakeSwitch = new THREE.Mesh(
    new THREE.BoxGeometry(0.022, 0.018, 0.024),
    new THREE.MeshStandardMaterial({ color: 0xb45309, roughness: 0.45, metalness: 0.5 }),
  );
  airbrakeSwitch.position.set(-0.39, 0.835, -2.52);
  tagInteractive(airbrakeSwitch, 'airbrake', 'SPEEDBRAKE [B]', interactiveTargets);
  root.add(airbrakeSwitch);

  // Guarded Red Master Arm Switch on Right MIP
  const masterArmBase = new THREE.Mesh(new THREE.BoxGeometry(0.044, 0.075, 0.022), matteRubberMat);
  masterArmBase.position.set(0.445, 0.84, -2.675);
  masterArmBase.rotation.x = -0.16;
  root.add(masterArmBase);

  const masterArmGuard = new THREE.Mesh(
    new THREE.BoxGeometry(0.026, 0.042, 0.028),
    new THREE.MeshStandardMaterial({ color: 0xdc2626, roughness: 0.35 }),
  );
  masterArmGuard.position.set(0.445, 0.84, -2.652);
  masterArmGuard.rotation.x = -0.16;
  tagInteractive(masterArmGuard, 'masterArm', 'MASTER ARM GUARD', interactiveTargets);
  root.add(masterArmGuard);

  // ------------------------------------------------------------
  // 5. WIDE-ANGLE HOLOGRAPHIC HUD PROJECTOR & COLLIMATED GLASS
  // ------------------------------------------------------------
  const hudHousing = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.055, 0.18), titaniumMat);
  hudHousing.position.set(0, 1.0, -2.79);
  root.add(hudHousing);

  const lensGeo = new THREE.CircleGeometry(0.068, 24);
  lensGeo.rotateX(-Math.PI / 2);
  const hudLens = new THREE.Mesh(
    lensGeo,
    new THREE.MeshBasicMaterial({ color: 0x10b981, transparent: true, opacity: 0.75 }),
  );
  hudLens.position.set(0, 1.029, -2.78);
  tagInteractive(hudLens, 'hudDeclutter', 'HUD DECLUTTER [H]', interactiveTargets);
  root.add(hudLens);

  for (const bx of [-0.155, 0.155]) {
    const pillar = new THREE.Mesh(new THREE.BoxGeometry(0.011, 0.19, 0.045), titaniumMat);
    pillar.position.set(bx, 1.11, -2.76);
    pillar.rotation.x = -0.36;
    root.add(pillar);
  }
  const topHudBar = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.01, 0.02), titaniumMat);
  topHudBar.position.set(0, 1.195, -2.8);
  root.add(topHudBar);

  const hudCanvas = document.createElement('canvas');
  hudCanvas.width = 512;
  hudCanvas.height = 384;
  const hudCtx = hudCanvas.getContext('2d');
  const hudTex = new THREE.CanvasTexture(hudCanvas);
  hudTex.colorSpace = THREE.SRGBColorSpace;

  const combinerMat = new THREE.MeshBasicMaterial({
    map: hudTex,
    transparent: true,
    opacity: 0.95,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
  const combinerGlass = new THREE.Mesh(new THREE.PlaneGeometry(0.305, 0.185), combinerMat);
  combinerGlass.position.set(0, 1.115, -2.765);
  combinerGlass.rotation.x = -0.36;
  root.add(combinerGlass);

  // ------------------------------------------------------------
  // 6. THREE INTERACTIVE 512x512 MFDs WITH PHYSICAL OSB BUTTONS
  // ------------------------------------------------------------
  const createMfdUnit = (
    x: number,
    y: number,
    w: number,
    h: number,
    controlId?: CockpitControlId,
    label?: string,
  ) => {
    const canvas = document.createElement('canvas');
    canvas.width = 512;
    canvas.height = 512;
    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    const mat = new THREE.MeshBasicMaterial({ map: tex });

    const group = new THREE.Group();
    group.position.set(x, y, -2.695);
    group.rotation.x = -0.16;
    root.add(group);

    const bezel = new THREE.Mesh(new THREE.BoxGeometry(w + 0.042, h + 0.042, 0.024), titaniumMat);
    group.add(bezel);

    const innerFrame = new THREE.Mesh(
      new THREE.BoxGeometry(w + 0.012, h + 0.012, 0.026),
      matteRubberMat,
    );
    group.add(innerFrame);

    const screen = new THREE.Mesh(new THREE.PlaneGeometry(w, h), mat);
    screen.position.z = 0.0145;
    if (controlId && label) {
      tagInteractive(screen, controlId, label, interactiveTargets);
    }
    group.add(screen);

    const osbGeo = new THREE.BoxGeometry(0.012, 0.012, 0.01);
    for (let i = -2; i <= 2; i++) {
      const topBtn = new THREE.Mesh(osbGeo, titaniumMat);
      topBtn.position.set(i * (w * 0.18), h * 0.5 + 0.013, 0.014);
      group.add(topBtn);

      const botBtn = new THREE.Mesh(osbGeo, titaniumMat);
      botBtn.position.set(i * (w * 0.18), -h * 0.5 - 0.013, 0.014);
      group.add(botBtn);

      const leftBtn = new THREE.Mesh(osbGeo, titaniumMat);
      leftBtn.position.set(-w * 0.5 - 0.013, i * (h * 0.18), 0.014);
      group.add(leftBtn);

      const rightBtn = new THREE.Mesh(osbGeo, titaniumMat);
      rightBtn.position.set(w * 0.5 + 0.013, i * (h * 0.18), 0.014);
      group.add(rightBtn);
    }

    return { canvas, ctx: canvas.getContext('2d'), tex, mat };
  };

  const leftMfd = createMfdUnit(-0.295, 0.808, 0.22, 0.19, 'leftMfd', 'CYCLE LEFT MFD (RADAR/TRAFFIC/ILS)');
  const centerMfd = createMfdUnit(0, 0.805, 0.235, 0.195);
  const rightMfd = createMfdUnit(0.295, 0.808, 0.22, 0.19, 'rightMfd', 'CYCLE RIGHT MFD (ENG/FCS/ATC)');

  // ------------------------------------------------------------
  // 7. HOTAS SIDE-STICK & INTERACTIVE DUAL SPLIT THROTTLE
  // ------------------------------------------------------------
  const stickPivot = new THREE.Group();
  stickPivot.position.set(0.47, 0.67, -2.32);
  root.add(stickPivot);

  const stickBoot = new THREE.Mesh(new THREE.ConeGeometry(0.048, 0.075, 10), matteRubberMat);
  stickBoot.position.y = 0.036;
  stickPivot.add(stickBoot);

  const stickShaft = new THREE.Mesh(
    new THREE.CylinderGeometry(0.015, 0.02, 0.14, 10),
    matteRubberMat,
  );
  stickShaft.position.y = 0.1;
  stickPivot.add(stickShaft);

  const stickGrip = new THREE.Mesh(new THREE.CylinderGeometry(0.021, 0.019, 0.1, 10), titaniumMat);
  stickGrip.position.set(0, 0.175, 0.01);
  stickGrip.rotation.x = 0.2;
  stickPivot.add(stickGrip);

  const stickHead = new THREE.Mesh(new THREE.BoxGeometry(0.046, 0.034, 0.046), matteRubberMat);
  stickHead.position.set(0, 0.22, 0.018);
  stickPivot.add(stickHead);

  const trimHat = new THREE.Mesh(
    new THREE.CylinderGeometry(0.008, 0.01, 0.012, 8).rotateX(Math.PI / 2),
    titaniumMat,
  );
  trimHat.position.set(0.012, 0.224, 0.042);
  stickPivot.add(trimHat);

  const pickleBtn = new THREE.Mesh(
    new THREE.CylinderGeometry(0.0065, 0.0065, 0.014, 8).rotateX(Math.PI / 2),
    new THREE.MeshBasicMaterial({ color: 0xef4444 }),
  );
  pickleBtn.position.set(-0.012, 0.224, 0.042);
  stickPivot.add(pickleBtn);

  const throttleTrack = new THREE.Mesh(new THREE.BoxGeometry(0.115, 0.032, 0.24), matteRubberMat);
  throttleTrack.position.set(-0.485, 0.822, -2.34);
  root.add(throttleTrack);

  const throttleHandle = new THREE.Group();
  throttleHandle.position.set(-0.485, 0.855, -2.34);
  root.add(throttleHandle);

  const leverCylGeo = new THREE.CylinderGeometry(0.022, 0.022, 0.046, 12).rotateZ(Math.PI / 2);
  const leftLever = new THREE.Mesh(leverCylGeo, titaniumMat);
  leftLever.position.x = -0.028;
  tagInteractive(leftLever, 'throttleDec', 'THROTTLE DOWN [-]', interactiveTargets);
  throttleHandle.add(leftLever);

  const rightLever = new THREE.Mesh(leverCylGeo, titaniumMat);
  rightLever.position.x = 0.028;
  tagInteractive(rightLever, 'throttleInc', 'THROTTLE UP [+]', interactiveTargets);
  throttleHandle.add(rightLever);

  let lastHudDrawTime = -1;
  let lastMfdDrawTime = -1;

  const updateInstruments = (
    aircraft: AircraftState,
    atmosphere: LiveAtmosphereState,
    aglMeters: number,
    elapsed: number,
    traffic: LiveTrafficFlight[],
    airports: AirportFeature[],
    atcLog: AtcRadioMessage[],
  ) => {
    // Physical cockpit actuators & switches
    stickPivot.rotation.x = THREE.MathUtils.clamp(-aircraft.pitchDeg * 0.0085, -0.35, 0.35);
    stickPivot.rotation.z = THREE.MathUtils.clamp(-aircraft.rollDeg * 0.0065, -0.35, 0.35);
    throttleHandle.position.z = -2.24 - aircraft.throttle * 0.18;

    canopyArchPivot.rotation.x = aircraft.systems.canopyDeploy * 0.42;
    gearLeverPivot.rotation.x = aircraft.systems.gearDown ? 0.55 : -0.45;
    if (aircraft.systems.gearDeploy > 0.95) gearLightsMat.color.setHex(0x10b981);
    else if (aircraft.systems.gearDeploy > 0.05) gearLightsMat.color.setHex(0xf59e0b);
    else gearLightsMat.color.setHex(0x1e293b);

    flapsSwitch.rotation.x = (aircraft.systems.flapsStep - 1) * 0.45;
    airbrakeSwitch.position.y = aircraft.systems.airbrake ? 0.844 : 0.832;
    masterArmGuard.rotation.x = aircraft.systems.masterArm ? -0.85 : -0.16;

    // 3D Collimated HUD Glass at ~20Hz
    if (hudCtx && (elapsed - lastHudDrawTime >= 0.05 || lastHudDrawTime < 0)) {
      lastHudDrawTime = elapsed;
      const c = hudCtx;
      c.clearRect(0, 0, 512, 384);
      c.fillStyle = 'rgba(4, 28, 18, 0.24)';
      c.fillRect(0, 0, 512, 384);

      c.shadowColor = 'rgba(0, 0, 0, 0.75)';
      c.shadowBlur = 4;
      c.strokeStyle = 'rgba(34, 255, 153, 0.96)';
      c.fillStyle = 'rgba(74, 255, 173, 0.98)';
      c.lineWidth = 2.6;

      const hdg = Math.round(aircraft.headingDeg).toString().padStart(3, '0');
      c.font = 'bold 22px monospace';
      c.textAlign = 'center';
      c.fillText(`${hdg}°`, 256, 38);
      c.strokeRect(218, 14, 76, 30);

      if (!aircraft.systems.hudDeclutter) {
        c.save();
        c.translate(256, 198);
        c.rotate((-aircraft.rollDeg * Math.PI) / 180);
        const pitchOff = aircraft.pitchDeg * 3.8;
        c.beginPath();
        c.moveTo(-130, pitchOff);
        c.lineTo(-32, pitchOff);
        c.moveTo(32, pitchOff);
        c.lineTo(130, pitchOff);
        c.stroke();

        c.font = 'bold 16px monospace';
        for (const deg of [-10, 10]) {
          const y = pitchOff - deg * 3.8;
          c.beginPath();
          if (deg < 0) c.setLineDash([7, 5]);
          c.moveTo(-76, y);
          c.lineTo(-26, y);
          c.moveTo(26, y);
          c.lineTo(76, y);
          c.stroke();
          c.setLineDash([]);
          c.fillText(`${deg}`, -96, y + 5);
        }
        c.restore();
      }

      // Flight path velocity vector
      c.beginPath();
      c.arc(256, 198, 10, 0, Math.PI * 2);
      c.moveTo(234, 198);
      c.lineTo(246, 198);
      c.moveTo(266, 198);
      c.lineTo(278, 198);
      c.moveTo(256, 178);
      c.lineTo(256, 188);
      c.stroke();

      const mach = (aircraft.speedKnots / KNOTS_PER_MACH).toFixed(2);
      c.textAlign = 'left';
      c.font = 'bold 22px monospace';
      c.fillText(`${Math.round(aircraft.speedKnots)}`, 24, 192);
      c.font = 'bold 14px monospace';
      c.fillText(`M ${mach}`, 24, 216);
      c.fillText(`G ${aircraft.gLoad.toFixed(1)}`, 24, 240);
      c.fillText(`α ${aircraft.aoaDeg.toFixed(1)}°`, 24, 264);

      c.textAlign = 'right';
      c.font = 'bold 22px monospace';
      c.fillText(`${Math.round(aircraft.altitudeFt)}`, 488, 192);
      c.font = 'bold 14px monospace';
      c.fillText(`AGL ${Math.round(aglMeters * 3.28084)}`, 488, 216);
      c.fillText(`VSI ${aircraft.verticalSpeedFpm}`, 488, 240);

      // Gear / Flaps / Brake status line at bottom of HUD
      c.textAlign = 'center';
      const gearTxt = aircraft.systems.gearDown ? 'GEAR DN' : 'GEAR UP';
      const flapTxt = aircraft.systems.flapsStep === 0 ? '' : aircraft.systems.flapsStep === 1 ? 'FLAPS 15' : 'FLAPS 35';
      const brkTxt = aircraft.systems.airbrake ? 'BRK' : '';
      c.fillText([gearTxt, flapTxt, brkTxt].filter(Boolean).join(' · '), 256, 358);

      // PULL UP warning chevron
      if (!aircraft.onGround && aglMeters < 110 && aircraft.verticalSpeedFpm < -650 && !aircraft.systems.gearDown) {
        c.fillStyle = Math.sin(elapsed * 12) > 0 ? '#ef4444' : '#f59e0b';
        c.font = 'bold 24px monospace';
        c.fillText('PULL UP!', 256, 118);
      }

      hudTex.needsUpdate = true;
    }

    // Redraw 3 MFDs & Caution Pods at ~6Hz
    if (elapsed - lastMfdDrawTime < 0.16 && lastMfdDrawTime >= 0) return;
    lastMfdDrawTime = elapsed;

    const ab = aircraft.afterburnerTimer > 0 || aircraft.throttle > 0.95;
    const lowAlt = !aircraft.onGround && aglMeters < 130 && !aircraft.systems.gearDown;
    const drawPod = (
      tex: THREE.CanvasTexture,
      items: Array<{ text: string; active: boolean; color: string }>,
    ) => {
      const cCanvas = tex.image as HTMLCanvasElement;
      const cc = cCanvas.getContext('2d');
      if (!cc) return;
      cc.fillStyle = '#070a0f';
      cc.fillRect(0, 0, 256, 64);
      items.forEach((b, i) => {
        const bx = 8 + i * 124;
        cc.fillStyle = b.active ? 'rgba(16,24,36,0.95)' : '#0d1117';
        cc.fillRect(bx, 10, 116, 44);
        cc.strokeStyle = b.active ? b.color : '#1e293b';
        cc.lineWidth = 2;
        cc.strokeRect(bx, 10, 116, 44);
        cc.fillStyle = b.active ? b.color : '#475569';
        cc.font = 'bold 16px monospace';
        cc.textAlign = 'center';
        cc.fillText(b.text, bx + 58, 38);
      });
      tex.needsUpdate = true;
    };

    drawPod(leftCautionTex, [
      { text: aircraft.systems.gearDown ? 'GEAR DOWN' : 'INS ALIGN', active: true, color: '#10b981' },
      { text: 'ADS-B LIVE', active: true, color: '#10b981' },
    ]);
    drawPod(rightCautionTex, [
      { text: ab ? 'A/B MAX' : 'FLAPS', active: ab || aircraft.systems.flapsStep > 0, color: '#f59e0b' },
      { text: 'LOW ALT', active: lowAlt, color: '#ef4444' },
    ]);

    // 1. Center MFD: Primary Flight Display (EADI)
    if (centerMfd.ctx) {
      const c = centerMfd.ctx;
      c.fillStyle = '#060c14';
      c.fillRect(0, 0, 512, 512);

      c.save();
      c.beginPath();
      c.rect(76, 62, 360, 360);
      c.clip();
      c.translate(256, 242);
      c.rotate((-aircraft.rollDeg * Math.PI) / 180);
      const pOff = aircraft.pitchDeg * 5.2;
      c.fillStyle = '#0c4a6e';
      c.fillRect(-320, -400 + pOff, 640, 400);
      c.fillStyle = '#451a03';
      c.fillRect(-320, pOff, 640, 400);
      c.strokeStyle = '#ffffff';
      c.lineWidth = 4;
      c.beginPath();
      c.moveTo(-260, pOff);
      c.lineTo(260, pOff);
      c.stroke();

      c.strokeStyle = 'rgba(255,255,255,0.75)';
      c.lineWidth = 2.5;
      for (const d of [-20, -10, 10, 20]) {
        const py = pOff - d * 5.2;
        c.beginPath();
        c.moveTo(-64, py);
        c.lineTo(64, py);
        c.stroke();
      }
      c.restore();

      c.strokeStyle = '#f59e0b';
      c.lineWidth = 5;
      c.beginPath();
      c.moveTo(204, 242);
      c.lineTo(240, 242);
      c.lineTo(256, 258);
      c.lineTo(272, 242);
      c.lineTo(308, 242);
      c.stroke();

      c.fillStyle = '#09121d';
      c.fillRect(10, 62, 62, 360);
      c.fillRect(440, 62, 62, 360);
      c.fillStyle = '#34d399';
      c.font = 'bold 24px monospace';
      c.textAlign = 'center';
      c.fillText(`${Math.round(aircraft.speedKnots)}`, 41, 246);
      c.fillStyle = '#fbbf24';
      c.fillText(`${Math.round(aircraft.altitudeFt)}`, 471, 246);

      c.fillStyle = '#cbd5e1';
      c.font = 'bold 20px monospace';
      c.fillText(`PFD · HDG ${Math.round(aircraft.headingDeg).toString().padStart(3, '0')}°`, 256, 38);
      c.fillStyle = '#94a3b8';
      c.fillText(
        `${aircraft.onGround ? 'ON GND' : `G ${aircraft.gLoad.toFixed(1)}`} · ${atmosphere.localTimeStr} ${atmosphere.timezoneLabel}`,
        256,
        476,
      );
      centerMfd.tex.needsUpdate = true;
    }

    // 2. Left MFD: Interactive Modes (RADAR / TRAFFIC / AIRPORT)
    if (leftMfd.ctx) {
      const c = leftMfd.ctx;
      const mode = aircraft.systems.leftMfdPage;
      c.fillStyle = '#050f16';
      c.fillRect(0, 0, 512, 512);

      if (mode === 'radar') {
        c.strokeStyle = 'rgba(16, 185, 129, 0.32)';
        c.lineWidth = 2;
        for (const r of [68, 136, 200]) {
          c.beginPath();
          c.arc(256, 268, r, 0, Math.PI * 2);
          c.stroke();
        }
        c.beginPath();
        c.moveTo(56, 268);
        c.lineTo(456, 268);
        c.moveTo(256, 68);
        c.lineTo(256, 468);
        c.stroke();

        // Plot live ADS-B traffic blips heading-up relative to aircraft!
        const hdgRad = (aircraft.headingDeg * Math.PI) / 180;
        const rangeM = 35000; // 35 km scope
        for (const ac of traffic.slice(0, 20)) {
          if (ac.x === undefined || ac.z === undefined) continue;
          const dx = ac.x - aircraft.x;
          const dz = ac.z - aircraft.z;
          // Rotate by aircraft heading so forward is UP
          const rx = dx * Math.cos(hdgRad) + dz * Math.sin(hdgRad);
          const rz = -dx * Math.sin(hdgRad) + dz * Math.cos(hdgRad);
          const sx = 256 + (rx / rangeM) * 200;
          const sy = 268 + (rz / rangeM) * 200;
          if (Math.hypot(sx - 256, sy - 268) > 195) continue;

          c.fillStyle = ac.phase === 'LANDING' || ac.phase === 'APPROACH' ? '#f59e0b' : '#34d399';
          c.fillRect(sx - 5, sy - 5, 10, 10);
          c.font = 'bold 13px monospace';
          c.textAlign = 'left';
          c.fillText(ac.callsign, sx + 8, sy + 4);
        }

        const sweep = (elapsed * 1.9) % (Math.PI * 2);
        c.strokeStyle = 'rgba(52, 211, 153, 0.65)';
        c.lineWidth = 2;
        c.beginPath();
        c.moveTo(256, 268);
        c.lineTo(256 + Math.cos(sweep) * 200, 268 + Math.sin(sweep) * 200);
        c.stroke();
      } else if (mode === 'traffic') {
        c.fillStyle = '#34d399';
        c.font = 'bold 19px monospace';
        c.textAlign = 'left';
        c.fillText('CALLSIGN   TYPE   ALT     SPD', 24, 96);
        c.strokeStyle = '#1e293b';
        c.beginPath();
        c.moveTo(20, 110);
        c.lineTo(492, 110);
        c.stroke();

        traffic.slice(0, 8).forEach((f, idx) => {
          const y = 148 + idx * 42;
          c.fillStyle = f.phase === 'LANDING' ? '#fbbf24' : '#e2e8f0';
          c.font = 'bold 18px monospace';
          c.fillText(
            `${f.callsign.padEnd(9)} ${f.aircraftType.padEnd(5)} ${String(f.altitudeFt).padStart(5)}FT ${String(f.speedKnots).padStart(3)}K`,
            24,
            y,
          );
        });
      } else {
        c.fillStyle = '#38bdf8';
        c.font = 'bold 20px monospace';
        c.textAlign = 'left';
        c.fillText('NEARBY AIRPORTS & ILS', 24, 96);
        if (airports.length === 0) {
          c.fillStyle = '#94a3b8';
          c.fillText('SCANNING SECTOR AERODROMES...', 24, 160);
        } else {
          airports.slice(0, 6).forEach((ap, idx) => {
            const y = 148 + idx * 52;
            const distNm = (Math.hypot(ap.x - aircraft.x, ap.z - aircraft.z) / 1852).toFixed(1);
            c.fillStyle = '#f8fafc';
            c.font = 'bold 18px monospace';
            c.fillText(`${ap.icao || ap.iata || 'APT'} · ${distNm} NM`, 24, y);
            c.fillStyle = '#94a3b8';
            c.font = '15px monospace';
            c.fillText(ap.name.slice(0, 34), 24, y + 22);
          });
        }
      }

      c.fillStyle = '#34d399';
      c.font = 'bold 21px monospace';
      c.textAlign = 'left';
      c.fillText(`MFD1 · ${mode.toUpperCase()} (${traffic.length})`, 22, 40);
      c.fillStyle = '#cbd5e1';
      c.font = 'bold 18px monospace';
      c.fillText(`${aircraft.lat.toFixed(3)}°, ${aircraft.lng.toFixed(3)}°`, 22, 488);
      c.textAlign = 'right';
      const wnd = atmosphere.windSpeedKts !== null ? `${atmosphere.windSpeedKts}KT` : '--';
      c.fillText(`WND ${wnd}`, 490, 488);
      leftMfd.tex.needsUpdate = true;
    }

    // 3. Right MFD: Interactive Modes (ENGINES / FCS / ATC LOG)
    if (rightMfd.ctx) {
      const c = rightMfd.ctx;
      const mode = aircraft.systems.rightMfdPage;
      c.fillStyle = '#070d16';
      c.fillRect(0, 0, 512, 512);

      if (mode === 'engines') {
        const pct = ab ? 1.0 : aircraft.throttle;
        c.fillStyle = '#cbd5e1';
        c.font = 'bold 21px monospace';
        c.textAlign = 'left';
        c.fillText('ENG L / R', 22, 40);
        c.textAlign = 'right';
        c.fillStyle = ab ? '#f59e0b' : '#10b981';
        c.fillText(ab ? 'A/B MAX' : `N1 ${Math.round(pct * 100)}%`, 490, 40);

        for (const [idx, cx] of [140, 372].entries()) {
          c.strokeStyle = '#1e293b';
          c.lineWidth = 18;
          c.beginPath();
          c.arc(cx, 178, 74, Math.PI * 0.75, Math.PI * 2.25);
          c.stroke();

          c.strokeStyle = ab ? '#f59e0b' : '#10b981';
          c.beginPath();
          c.arc(cx, 178, 74, Math.PI * 0.75, Math.PI * (0.75 + 1.5 * pct));
          c.stroke();

          c.fillStyle = '#f8fafc';
          c.font = 'bold 28px monospace';
          c.textAlign = 'center';
          c.fillText(`${Math.round(pct * 100)}`, cx, 188);
          c.fillStyle = '#94a3b8';
          c.font = 'bold 18px monospace';
          c.fillText(idx === 0 ? 'L N1' : 'R N1', cx, 232);
        }

        c.fillStyle = '#0d1624';
        c.fillRect(24, 304, 464, 176);
        c.strokeStyle = '#1e293b';
        c.lineWidth = 2;
        c.strokeRect(24, 304, 464, 176);

        c.textAlign = 'left';
        c.fillStyle = '#94a3b8';
        c.font = 'bold 18px monospace';
        const tempTxt = atmosphere.temperatureC !== null ? `${atmosphere.temperatureC.toFixed(1)}°C` : 'LIVE';
        c.fillText(`FUEL REM : ${Math.round(aircraft.fuelLbs)} LBS`, 44, 348);
        c.fillText(`SUN ELEV : ${atmosphere.elevationDeg.toFixed(1)}°`, 44, 386);
        c.fillText(`EXT TEMP : ${tempTxt} · CLD ${Math.round(atmosphere.cloudCoverPct)}%`, 44, 424);
        c.fillText(`DIST FLWN: ${aircraft.distanceNm.toFixed(1)} NM`, 44, 462);
      } else if (mode === 'fcs') {
        c.fillStyle = '#38bdf8';
        c.font = 'bold 21px monospace';
        c.textAlign = 'left';
        c.fillText('FCS & GEAR STATUS', 22, 40);

        c.fillStyle = '#f8fafc';
        c.font = 'bold 20px monospace';
        c.fillText(`GEAR     : ${aircraft.systems.gearDown ? 'DOWN & LOCKED' : 'UP'}`, 32, 118);
        c.fillText(`FLAPS    : ${aircraft.systems.flapsStep === 0 ? '0° UP' : aircraft.systems.flapsStep === 1 ? '15° T/O' : '35° LDG'}`, 32, 168);
        c.fillText(`SPEEDBRK : ${aircraft.systems.airbrake ? 'EXTENDED' : 'RETRACTED'}`, 32, 218);
        c.fillText(`CANOPY   : ${aircraft.systems.canopyOpen ? 'OPEN' : 'SEALED'}`, 32, 268);
        c.fillText(`G-LOAD   : ${aircraft.gLoad.toFixed(2)} G`, 32, 336);
        c.fillText(`AOA      : ${aircraft.aoaDeg.toFixed(1)}°`, 32, 386);
        c.fillText(`MAX MACH : ${aircraft.maxMach.toFixed(2)}`, 32, 436);
      } else {
        c.fillStyle = '#10b981';
        c.font = 'bold 21px monospace';
        c.textAlign = 'left';
        c.fillText('COM1 ATC RADIO LOG', 22, 40);

        atcLog.slice(-5).forEach((msg, idx) => {
          const y = 96 + idx * 78;
          c.fillStyle = msg.urgent ? '#f87171' : '#f59e0b';
          c.font = 'bold 16px monospace';
          c.fillText(`[${msg.timeStr}] ${msg.station}`, 24, y);
          c.fillStyle = '#cbd5e1';
          c.font = '15px monospace';
          c.fillText(msg.text.slice(0, 42), 24, y + 24);
          if (msg.text.length > 42) {
            c.fillText(msg.text.slice(42, 84), 24, y + 46);
          }
        });
      }

      rightMfd.tex.needsUpdate = true;
    }
  };

  const dispose = () => {
    leftMfd.tex.dispose();
    leftMfd.mat.dispose();
    centerMfd.tex.dispose();
    centerMfd.mat.dispose();
    rightMfd.tex.dispose();
    rightMfd.mat.dispose();
    hudTex.dispose();
    combinerMat.dispose();
    carbonMap.dispose();
    carbonBump.dispose();
    leftConsoleTex.dispose();
    rightConsoleTex.dispose();
    ufcTex.dispose();
    leftCautionTex.dispose();
    rightCautionTex.dispose();
    hazardTex.dispose();
    carbonMat.dispose();
    titaniumMat.dispose();
    matteRubberMat.dispose();
    stealthHullMat.dispose();
    mirrorChromeMat.dispose();
    canopyGlassMat.dispose();
    gearLightsMat.dispose();
  };

  return { root, interactiveTargets, updateInstruments, dispose };
}
