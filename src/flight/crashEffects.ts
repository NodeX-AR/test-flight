import * as THREE from 'three';
import type { AircraftState, CrashReport } from './types';

interface Particle {
  active: boolean;
  kind: 'smoke' | 'fire' | 'spark' | 'water' | 'debris';
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  rot: THREE.Euler;
  rotVel: THREE.Vector3;
  age: number;
  maxAge: number;
  startScale: number;
  endScale: number;
  gravity: number;
  bounce: number;
  color: THREE.Color;
}

export interface CrashEffectsController {
  isActive: () => boolean;
  getElapsed: () => number;
  getTimeScale: () => number;
  triggerCrash: (aircraft: AircraftState, report: CrashReport, groundY: number) => void;
  spawnTouchdownSmoke: (x: number, y: number, z: number, headingDeg: number) => void;
  step: (
    dt: number,
    sampleGroundY: (x: number, z: number) => number,
    camera: THREE.PerspectiveCamera,
    jetRig: THREE.Group,
  ) => void;
  reset: () => void;
  dispose: () => void;
}

function createSoftPuffTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 64;
  canvas.height = 64;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    const grad = ctx.createRadialGradient(32, 32, 2, 32, 32, 30);
    grad.addColorStop(0, 'rgba(255,255,255,1)');
    grad.addColorStop(0.42, 'rgba(255,255,255,0.68)');
    grad.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 64, 64);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

export function createCrashEffectsController(
  scene: THREE.Scene,
  isSoftwareGl: boolean,
): CrashEffectsController {
  const root = new THREE.Group();
  scene.add(root);

  const puffTex = createSoftPuffTexture();
  const MAX_PUFFS = isSoftwareGl ? 90 : 180;
  const MAX_DEBRIS = isSoftwareGl ? 24 : 48;

  // 1. Fireball / Smoke / Water Plume Billboard Spheres (Instanced)
  const puffGeo = new THREE.SphereGeometry(1, 10, 8);
  const puffMat = new THREE.MeshBasicMaterial({
    map: puffTex,
    transparent: true,
    opacity: 0.9,
    depthWrite: false,
  });
  const puffInst = new THREE.InstancedMesh(puffGeo, puffMat, MAX_PUFFS);
  puffInst.frustumCulled = false;
  puffInst.count = 0;
  root.add(puffInst);

  // 2. Tumbling Airframe Debris / Sparks (Instanced)
  const debrisGeo = new THREE.BoxGeometry(1, 0.25, 1.4);
  const debrisMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    roughness: 0.55,
    metalness: 0.65,
  });
  const debrisInst = new THREE.InstancedMesh(debrisGeo, debrisMat, MAX_DEBRIS);
  debrisInst.frustumCulled = false;
  debrisInst.count = 0;
  root.add(debrisInst);

  // 3. Expanding Blast / Splash Shockwave Ring
  const ringGeo = new THREE.RingGeometry(0.72, 1.0, 36);
  ringGeo.rotateX(-Math.PI / 2);
  const ringMat = new THREE.MeshBasicMaterial({
    color: 0xfbbf24,
    transparent: true,
    opacity: 0,
    side: THREE.DoubleSide,
    depthWrite: false,
  });
  const shockRing = new THREE.Mesh(ringGeo, ringMat);
  shockRing.visible = false;
  root.add(shockRing);

  // 4. Dynamic Explosion Flash Light
  const flashLight = new THREE.PointLight(0xff7b29, 0, 420, 1.6);
  root.add(flashLight);

  const puffs: Particle[] = [];
  const debris: Particle[] = [];

  for (let i = 0; i < MAX_PUFFS; i++) {
    puffs.push({
      active: false,
      kind: 'smoke',
      pos: new THREE.Vector3(),
      vel: new THREE.Vector3(),
      rot: new THREE.Euler(),
      rotVel: new THREE.Vector3(),
      age: 0,
      maxAge: 2,
      startScale: 1,
      endScale: 8,
      gravity: 0,
      bounce: 0,
      color: new THREE.Color(),
    });
  }

  for (let i = 0; i < MAX_DEBRIS; i++) {
    debris.push({
      active: false,
      kind: 'debris',
      pos: new THREE.Vector3(),
      vel: new THREE.Vector3(),
      rot: new THREE.Euler(),
      rotVel: new THREE.Vector3(),
      age: 0,
      maxAge: 3,
      startScale: 1,
      endScale: 1,
      gravity: -16,
      bounce: 0.35,
      color: new THREE.Color(),
    });
  }

  let crashActive = false;
  let crashElapsed = 0;
  let crashReport: CrashReport | null = null;
  const wreckPos = new THREE.Vector3();
  const wreckVel = new THREE.Vector3();
  const wreckRot = new THREE.Euler();
  const wreckRotVel = new THREE.Vector3();
  const impactOrigin = new THREE.Vector3();
  let skidPhase = false;
  let secondaryBlastDone = false;
  let continuousEmitTimer = 0;

  const dummy = new THREE.Object3D();
  const camTarget = new THREE.Vector3();
  const desiredCam = new THREE.Vector3();

  const spawnPuff = (
    kind: Particle['kind'],
    x: number,
    y: number,
    z: number,
    vx: number,
    vy: number,
    vz: number,
    startScale: number,
    endScale: number,
    maxAge: number,
    colorHex: number,
    gravity = 1.5,
  ) => {
    for (const p of puffs) {
      if (!p.active) {
        p.active = true;
        p.kind = kind;
        p.pos.set(x, y, z);
        p.vel.set(vx, vy, vz);
        p.age = 0;
        p.maxAge = maxAge;
        p.startScale = startScale;
        p.endScale = endScale;
        p.gravity = gravity;
        p.color.setHex(colorHex);
        return;
      }
    }
  };

  const spawnDebrisPiece = (
    x: number,
    y: number,
    z: number,
    vx: number,
    vy: number,
    vz: number,
    scale: number,
    colorHex: number,
    maxAge = 3.8,
  ) => {
    for (const d of debris) {
      if (!d.active) {
        d.active = true;
        d.kind = 'debris';
        d.pos.set(x, y, z);
        d.vel.set(vx, vy, vz);
        d.rot.set(Math.random() * 6, Math.random() * 6, Math.random() * 6);
        d.rotVel.set(
          (Math.random() - 0.5) * 11,
          (Math.random() - 0.5) * 11,
          (Math.random() - 0.5) * 11,
        );
        d.age = 0;
        d.maxAge = maxAge;
        d.startScale = scale;
        d.endScale = scale * 0.9;
        d.gravity = -18;
        d.bounce = 0.32;
        d.color.setHex(colorHex);
        return;
      }
    }
  };

  const emitFireballCluster = (cx: number, cy: number, cz: number, scaleMult = 1) => {
    flashLight.position.set(cx, cy + 6, cz);
    flashLight.intensity = 18 * scaleMult;

    shockRing.visible = true;
    shockRing.position.set(cx, Math.max(cy, 0.8), cz);
    shockRing.scale.setScalar(2);
    ringMat.color.setHex(0xfbbf24);
    ringMat.opacity = 0.85;

    for (let i = 0; i < 24; i++) {
      const ang = Math.random() * Math.PI * 2;
      const spd = (6 + Math.random() * 26) * scaleMult;
      spawnPuff(
        'fire',
        cx + (Math.random() - 0.5) * 4,
        cy + Math.random() * 3,
        cz + (Math.random() - 0.5) * 4,
        Math.cos(ang) * spd,
        (6 + Math.random() * 22) * scaleMult,
        Math.sin(ang) * spd,
        2.5 * scaleMult,
        11 * scaleMult,
        0.55 + Math.random() * 0.65,
        i % 3 === 0 ? 0xfef08a : i % 2 === 0 ? 0xf97316 : 0xef4444,
        2.2,
      );
    }

    for (let i = 0; i < 26; i++) {
      const ang = Math.random() * Math.PI * 2;
      const spd = (3 + Math.random() * 14) * scaleMult;
      spawnPuff(
        'smoke',
        cx + (Math.random() - 0.5) * 6,
        cy + 1 + Math.random() * 4,
        cz + (Math.random() - 0.5) * 6,
        Math.cos(ang) * spd,
        (9 + Math.random() * 19) * scaleMult,
        Math.sin(ang) * spd,
        3.5 * scaleMult,
        18 * scaleMult,
        1.8 + Math.random() * 2.2,
        i % 3 === 0 ? 0x1e293b : 0x0f172a,
        2.6,
      );
    }

    for (let i = 0; i < 28; i++) {
      const ang = Math.random() * Math.PI * 2;
      const spd = (14 + Math.random() * 48) * scaleMult;
      spawnDebrisPiece(
        cx,
        cy + 1.5,
        cz,
        Math.cos(ang) * spd,
        (10 + Math.random() * 34) * scaleMult,
        Math.sin(ang) * spd,
        0.7 + Math.random() * 1.6,
        i % 3 === 0 ? 0xf97316 : i % 2 === 0 ? 0x334155 : 0x1e293b,
      );
    }
  };

  const emitWaterSplashCluster = (cx: number, cy: number, cz: number, speedMps: number) => {
    const scaleMult = THREE.MathUtils.clamp(speedMps / 120, 0.9, 1.8);
    shockRing.visible = true;
    shockRing.position.set(cx, cy + 0.5, cz);
    shockRing.scale.setScalar(3);
    ringMat.color.setHex(0xe0f2fe);
    ringMat.opacity = 0.85;

    for (let i = 0; i < 38; i++) {
      const ang = Math.random() * Math.PI * 2;
      const spd = (4 + Math.random() * 22) * scaleMult;
      spawnPuff(
        'water',
        cx + (Math.random() - 0.5) * 6,
        cy + 1,
        cz + (Math.random() - 0.5) * 6,
        Math.cos(ang) * spd,
        (16 + Math.random() * 38) * scaleMult,
        Math.sin(ang) * spd,
        3.0 * scaleMult,
        14 * scaleMult,
        1.3 + Math.random() * 1.4,
        i % 3 === 0 ? 0xffffff : 0xbae6fd,
        -15,
      );
    }

    for (let i = 0; i < 16; i++) {
      const ang = Math.random() * Math.PI * 2;
      const spd = (8 + Math.random() * 26) * scaleMult;
      spawnDebrisPiece(
        cx,
        cy + 1,
        cz,
        Math.cos(ang) * spd,
        (8 + Math.random() * 20) * scaleMult,
        Math.sin(ang) * spd,
        0.9 + Math.random() * 1.3,
        0x475569,
      );
    }
  };

  const triggerCrash = (aircraft: AircraftState, report: CrashReport, groundY: number) => {
    crashActive = true;
    crashElapsed = 0;
    crashReport = report;
    secondaryBlastDone = false;
    continuousEmitTimer = 0;

    impactOrigin.set(aircraft.x, aircraft.y, aircraft.z);
    wreckPos.set(aircraft.x, aircraft.y, aircraft.z);

    const hdgRad = (aircraft.headingDeg * Math.PI) / 180;
    const pitchRad = (aircraft.pitchDeg * Math.PI) / 180;
    const speedMps = Math.max(40, aircraft.speedKnots * 0.514444);

    wreckVel.set(
      Math.sin(hdgRad) * Math.cos(pitchRad) * speedMps * 0.65,
      Math.sin(pitchRad) * speedMps * 0.45,
      -Math.cos(hdgRad) * Math.cos(pitchRad) * speedMps * 0.65,
    );
    wreckRot.set(pitchRad, -hdgRad, -(aircraft.rollDeg * Math.PI) / 180, 'YXZ');

    skidPhase =
      report.cause === 'hard-landing' ||
      (report.cause === 'terrain' && report.impactPitchDeg > -14 && aircraft.speedKnots > 85);

    if (report.cause === 'water-impact') {
      wreckVel.multiplyScalar(0.35);
      wreckVel.y = -3;
      wreckRotVel.set(1.2, 0.8, 2.4);
      emitWaterSplashCluster(aircraft.x, groundY + 0.5, aircraft.z, speedMps);
    } else if (report.cause === 'aircraft' || report.cause === 'over-g') {
      // Mid-air breakup or wing snap spiral
      wreckRotVel.set(
        (Math.random() > 0.5 ? 1 : -1) * 3.8,
        2.4,
        (Math.random() > 0.5 ? 1 : -1) * 6.5,
      );
      emitFireballCluster(aircraft.x, aircraft.y, aircraft.z, 1.15);
    } else if (skidPhase) {
      // Runway / terrain skid into asymmetric roll & breakup
      wreckVel.y = Math.max(1.5, Math.abs(wreckVel.y) * 0.25);
      wreckRotVel.set(0.35, (Math.random() - 0.5) * 1.4, (Math.random() > 0.5 ? 1 : -1) * 2.8);
      for (let i = 0; i < 20; i++) {
        spawnDebrisPiece(
          aircraft.x,
          groundY + 1.2,
          aircraft.z,
          wreckVel.x * 0.5 + (Math.random() - 0.5) * 24,
          6 + Math.random() * 14,
          wreckVel.z * 0.5 + (Math.random() - 0.5) * 24,
          0.5 + Math.random() * 0.8,
          0xfbbf24,
          1.4,
        );
      }
      flashLight.position.set(aircraft.x, groundY + 4, aircraft.z);
      flashLight.intensity = 9;
    } else {
      // High-energy building or steep terrain impact
      wreckVel.multiplyScalar(0.28);
      wreckVel.y = 8;
      wreckRotVel.set(2.8, 3.2, 4.5);
      emitFireballCluster(aircraft.x, aircraft.y, aircraft.z, report.cause === 'building' ? 1.4 : 1.2);
    }
  };

  const spawnTouchdownSmoke = (x: number, y: number, z: number, headingDeg: number) => {
    const hdgRad = (headingDeg * Math.PI) / 180;
    const rightX = Math.cos(hdgRad);
    const rightZ = Math.sin(hdgRad);
    for (const side of [-1.4, 1.4]) {
      for (let i = 0; i < 4; i++) {
        spawnPuff(
          'smoke',
          x + rightX * side + (Math.random() - 0.5) * 0.8,
          y + 0.3,
          z + rightZ * side + (Math.random() - 0.5) * 0.8,
          (Math.random() - 0.5) * 3.5,
          1.2 + Math.random() * 2.2,
          (Math.random() - 0.5) * 3.5,
          0.9,
          4.2,
          0.9 + Math.random() * 0.5,
          0xe2e8f0,
          0.4,
        );
      }
    }
  };

  const step = (
    rawDt: number,
    sampleGroundY: (x: number, z: number) => number,
    camera: THREE.PerspectiveCamera,
    jetRig: THREE.Group,
  ) => {
    const dt = Math.min(rawDt, 0.05);

    if (crashActive && crashReport) {
      crashElapsed += dt;
      const simDt = dt * (crashElapsed < 0.85 ? 0.42 : 1.0);

      // Update tumbling wreck physics
      if (crashReport.cause === 'water-impact') {
        wreckPos.addScaledVector(wreckVel, simDt);
        wreckVel.multiplyScalar(Math.exp(-2.4 * simDt));
        wreckVel.y = -2.2; // sink below waves
      } else {
        wreckVel.y -= 16 * simDt;
        wreckPos.addScaledVector(wreckVel, simDt);
        const gY = sampleGroundY(wreckPos.x, wreckPos.z);

        if (wreckPos.y <= gY + 1.4) {
          wreckPos.y = gY + 1.4;
          if (skidPhase && crashElapsed < 1.3) {
            wreckVel.y = Math.abs(wreckVel.y) * 0.25;
            wreckVel.x *= Math.exp(-1.1 * simDt);
            wreckVel.z *= Math.exp(-1.1 * simDt);
          } else {
            wreckVel.y = Math.abs(wreckVel.y) * 0.22;
            wreckVel.x *= Math.exp(-2.8 * simDt);
            wreckVel.z *= Math.exp(-2.8 * simDt);
            wreckRotVel.multiplyScalar(Math.exp(-1.8 * simDt));
            if (!secondaryBlastDone && crashElapsed > 0.35) {
              secondaryBlastDone = true;
              emitFireballCluster(wreckPos.x, gY + 1.5, wreckPos.z, 1.25);
            }
          }
        }
      }

      wreckRot.x += wreckRotVel.x * simDt;
      wreckRot.y += wreckRotVel.y * simDt;
      wreckRot.z += wreckRotVel.z * simDt;
      jetRig.position.copy(wreckPos);
      jetRig.quaternion.setFromEuler(wreckRot);

      // Continuous smoke / spark / fire trail from wreck
      continuousEmitTimer += simDt;
      if (continuousEmitTimer >= 0.045) {
        continuousEmitTimer = 0;
        if (crashReport.cause === 'water-impact') {
          if (crashElapsed < 1.8) {
            const gY = sampleGroundY(wreckPos.x, wreckPos.z);
            spawnPuff(
              'water',
              wreckPos.x + (Math.random() - 0.5) * 4,
              gY + 1,
              wreckPos.z + (Math.random() - 0.5) * 4,
              (Math.random() - 0.5) * 6,
              6 + Math.random() * 10,
              (Math.random() - 0.5) * 6,
              2.5,
              8.5,
              1.1,
              0xe0f2fe,
              -8,
            );
          }
        } else {
          // Rising black smoke + ember fire from wreckage
          spawnPuff(
            'smoke',
            wreckPos.x + (Math.random() - 0.5) * 2.5,
            wreckPos.y + 1.2,
            wreckPos.z + (Math.random() - 0.5) * 2.5,
            (Math.random() - 0.5) * 4,
            7 + Math.random() * 9,
            (Math.random() - 0.5) * 4,
            2.4,
            15,
            2.6,
            0x0f172a,
            2.2,
          );
          if (crashElapsed < 2.8) {
            spawnPuff(
              'fire',
              wreckPos.x + (Math.random() - 0.5) * 1.8,
              wreckPos.y + 0.8,
              wreckPos.z + (Math.random() - 0.5) * 1.8,
              (Math.random() - 0.5) * 5,
              4 + Math.random() * 7,
              (Math.random() - 0.5) * 5,
              1.8,
              6.5,
              0.48,
              Math.random() > 0.4 ? 0xf97316 : 0xfef08a,
              2.0,
            );
          }
          if (skidPhase && crashElapsed < 1.25) {
            spawnDebrisPiece(
              wreckPos.x,
              wreckPos.y,
              wreckPos.z,
              -wreckVel.x * 0.25 + (Math.random() - 0.5) * 18,
              4 + Math.random() * 10,
              -wreckVel.z * 0.25 + (Math.random() - 0.5) * 18,
              0.45,
              0xfbbf24,
              0.9,
            );
          }
        }
      }

      // Dynamic orbiting cinematic witness camera with decaying impact shake
      const orbitAngle = crashElapsed * 0.52 + 0.65;
      const camDist = 26 + crashElapsed * 11;
      const gCam = sampleGroundY(wreckPos.x, wreckPos.z);
      const shakeAmt = Math.max(0, 1.4 - crashElapsed * 0.75);
      const shakeX = Math.sin(crashElapsed * 58) * shakeAmt;
      const shakeY = Math.cos(crashElapsed * 47) * shakeAmt * 0.7;

      desiredCam.set(
        wreckPos.x + Math.sin(orbitAngle) * camDist + shakeX,
        Math.max(gCam + 8, wreckPos.y + 10 + crashElapsed * 4.5 + shakeY),
        wreckPos.z + Math.cos(orbitAngle) * camDist,
      );
      camera.position.lerp(desiredCam, 1 - Math.exp(-7 * dt));
      camTarget.copy(wreckPos).add(new THREE.Vector3(0, 2.5, 0));
      camera.up.set(0, 1, 0);
      camera.lookAt(camTarget);
      camera.fov += (66 - camera.fov) * (1 - Math.exp(-5 * dt));
      camera.updateProjectionMatrix();
    }

    // Decay explosion flash & shockwave ring
    if (flashLight.intensity > 0.05) {
      flashLight.intensity *= Math.exp(-3.4 * dt);
    } else {
      flashLight.intensity = 0;
    }

    if (shockRing.visible) {
      shockRing.scale.addScalar(65 * dt);
      ringMat.opacity -= 0.95 * dt;
      if (ringMat.opacity <= 0.02) {
        shockRing.visible = false;
      }
    }

    // Step all puffs
    let puffCount = 0;
    for (const p of puffs) {
      if (!p.active) continue;
      p.age += dt;
      if (p.age >= p.maxAge) {
        p.active = false;
        continue;
      }
      p.vel.y += p.gravity * dt;
      p.vel.multiplyScalar(Math.exp(-0.9 * dt));
      p.pos.addScaledVector(p.vel, dt);

      const t = p.age / p.maxAge;
      const scale = p.startScale + (p.endScale - p.startScale) * t;
      dummy.position.copy(p.pos);
      dummy.rotation.set(0, 0, 0);
      dummy.scale.setScalar(scale * (1 - t * 0.15));
      dummy.updateMatrix();
      puffInst.setMatrixAt(puffCount, dummy.matrix);
      puffInst.setColorAt(puffCount, p.color);
      puffCount++;
    }
    puffInst.count = puffCount;
    puffInst.instanceMatrix.needsUpdate = true;
    if (puffInst.instanceColor) puffInst.instanceColor.needsUpdate = true;

    // Step all debris fragments
    let debrisCount = 0;
    for (const d of debris) {
      if (!d.active) continue;
      d.age += dt;
      if (d.age >= d.maxAge) {
        d.active = false;
        continue;
      }
      d.vel.y += d.gravity * dt;
      d.pos.addScaledVector(d.vel, dt);
      const gY = sampleGroundY(d.pos.x, d.pos.z);
      if (d.pos.y < gY + 0.3) {
        d.pos.y = gY + 0.3;
        d.vel.y = Math.abs(d.vel.y) * d.bounce;
        d.vel.x *= 0.65;
        d.vel.z *= 0.65;
      }
      d.rot.x += d.rotVel.x * dt;
      d.rot.y += d.rotVel.y * dt;
      d.rot.z += d.rotVel.z * dt;

      dummy.position.copy(d.pos);
      dummy.rotation.copy(d.rot);
      dummy.scale.setScalar(d.startScale);
      dummy.updateMatrix();
      debrisInst.setMatrixAt(debrisCount, dummy.matrix);
      debrisInst.setColorAt(debrisCount, d.color);
      debrisCount++;
    }
    debrisInst.count = debrisCount;
    debrisInst.instanceMatrix.needsUpdate = true;
    if (debrisInst.instanceColor) debrisInst.instanceColor.needsUpdate = true;
  };

  const reset = () => {
    crashActive = false;
    crashElapsed = 0;
    crashReport = null;
    skidPhase = false;
    secondaryBlastDone = false;
    flashLight.intensity = 0;
    shockRing.visible = false;
    for (const p of puffs) p.active = false;
    for (const d of debris) d.active = false;
    puffInst.count = 0;
    debrisInst.count = 0;
  };

  const dispose = () => {
    reset();
    puffGeo.dispose();
    puffMat.dispose();
    puffTex.dispose();
    debrisGeo.dispose();
    debrisMat.dispose();
    ringGeo.dispose();
    ringMat.dispose();
    scene.remove(root);
  };

  return {
    isActive: () => crashActive,
    getElapsed: () => crashElapsed,
    getTimeScale: () => (crashActive && crashElapsed < 0.85 ? 0.42 : 1.0),
    triggerCrash,
    spawnTouchdownSmoke,
    step,
    reset,
    dispose,
  };
}
