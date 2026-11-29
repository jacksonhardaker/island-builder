import * as THREE from 'three';
import { SEA_LEVEL_STEPS, waterStepsToWorldY } from '../../core/world/types';
import { VoxelPrefabCatalog } from '../prefabs/VoxelPrefabBuilder';
import { SmoothWaterSystem } from '../water/SmoothWaterSystem';

interface FishSchoolState {
  centerX: number;
  centerZ: number;
  heading: number;
  speed: number;
  turnVel: number;
  phase: number;
}

interface DolphinPodState {
  active: boolean;
  cooldownSec: number;
  originX: number;
  originZ: number;
  heading: number;
  elapsed: number;
  duration: number;
}

interface SharkPatrolState {
  active: boolean;
  cooldownSec: number;
  centerAngle: number;
  radius: number;
  angularVel: number;
  elapsed: number;
  duration: number;
}

interface WhaleBreachState {
  active: boolean;
  cooldownSec: number;
  x: number;
  z: number;
  heading: number;
  elapsed: number;
  duration: number;
  splashedPeak: boolean;
}

interface SplashParticle {
  active: boolean;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  age: number;
  maxAge: number;
}

const SCHOOL_COUNT = 4;
const FISH_PER_SCHOOL = 7;
const TOTAL_FISH = SCHOOL_COUNT * FISH_PER_SCHOOL;
const DOLPHIN_COUNT = 3;
const SPLASH_POOL_SIZE = 28;

export class AquaticLifeSystem {
  public readonly group = new THREE.Group();

  private readonly fishBatch: THREE.InstancedMesh;
  private readonly dolphinBatch: THREE.InstancedMesh;
  private readonly sharkMesh: THREE.Mesh;
  private readonly whaleMesh: THREE.Mesh;
  private readonly splashBatch: THREE.InstancedMesh;

  private readonly schools: FishSchoolState[] = [];
  private readonly dolphinPod: DolphinPodState = {
    active: false,
    cooldownSec: 4.5,
    originX: 10,
    originZ: 8,
    heading: 0,
    elapsed: 0,
    duration: 4.8,
  };
  private readonly shark: SharkPatrolState = {
    active: false,
    cooldownSec: 11.0,
    centerAngle: 0.8,
    radius: 14.5,
    angularVel: 0.14,
    elapsed: 0,
    duration: 12.0,
  };
  private readonly whale: WhaleBreachState = {
    active: false,
    cooldownSec: 16.0,
    x: -18,
    z: 14,
    heading: 0.6,
    elapsed: 0,
    duration: 4.4,
    splashedPeak: false,
  };

  private readonly splashes: SplashParticle[] = [];
  private readonly dummy = new THREE.Object3D();

  constructor(catalog: VoxelPrefabCatalog, sharedMaterial: THREE.Material) {
    const fishGeo = catalog.getGeometry('fish_tropical')!;
    const dolphinGeo = catalog.getGeometry('dolphin')!;
    const sharkGeo = catalog.getGeometry('shark_fin')!;
    const whaleGeo = catalog.getGeometry('whale_humpback')!;
    const splashGeo = new THREE.BoxGeometry(0.08, 0.08, 0.08);
    const splashMat = new THREE.MeshBasicMaterial({
      color: '#f4fbff',
      transparent: true,
      opacity: 0.86,
    });

    this.fishBatch = new THREE.InstancedMesh(fishGeo, sharedMaterial, TOTAL_FISH);
    this.fishBatch.castShadow = false;
    this.fishBatch.receiveShadow = false;
    this.fishBatch.frustumCulled = false;
    // Render in opaque pass BEFORE oceanMesh (renderOrder = 2) so water naturally tints & occludes fish by depth!
    this.fishBatch.renderOrder = 0;

    // Subtle coral/gold color variation across individual fish
    const palette = ['#ff8c42', '#ffd166', '#ff6b6b', '#ffa62b', '#ffd97d'];
    const c = new THREE.Color();
    for (let i = 0; i < TOTAL_FISH; i++) {
      c.set(palette[i % palette.length]);
      this.fishBatch.setColorAt(i, c);
    }
    if (this.fishBatch.instanceColor) this.fishBatch.instanceColor.needsUpdate = true;

    this.dolphinBatch = new THREE.InstancedMesh(dolphinGeo, sharedMaterial, DOLPHIN_COUNT);
    this.dolphinBatch.castShadow = true;
    this.dolphinBatch.frustumCulled = false;

    this.sharkMesh = new THREE.Mesh(sharkGeo, sharedMaterial);
    this.sharkMesh.visible = false;
    this.sharkMesh.castShadow = true;

    this.whaleMesh = new THREE.Mesh(whaleGeo, sharedMaterial);
    this.whaleMesh.visible = false;
    this.whaleMesh.castShadow = true;

    this.splashBatch = new THREE.InstancedMesh(splashGeo, splashMat, SPLASH_POOL_SIZE);
    this.splashBatch.frustumCulled = false;
    this.splashBatch.renderOrder = 5;

    this.group.add(this.fishBatch, this.dolphinBatch, this.sharkMesh, this.whaleMesh, this.splashBatch);

    for (let s = 0; s < SCHOOL_COUNT; s++) {
      const a = (s / SCHOOL_COUNT) * Math.PI * 2 + 0.4;
      this.schools.push({
        centerX: Math.cos(a) * 6.2,
        centerZ: Math.sin(a) * 5.8,
        heading: a + Math.PI * 0.5,
        speed: 0.62 + (s % 2) * 0.14,
        turnVel: 0,
        phase: s * 1.7,
      });
    }

    for (let i = 0; i < SPLASH_POOL_SIZE; i++) {
      this.splashes.push({
        active: false,
        x: 0,
        y: -10,
        z: 0,
        vx: 0,
        vy: 0,
        vz: 0,
        age: 0,
        maxAge: 1,
      });
    }
  }

  private emitSplashRing(x: number, y: number, z: number, count: number, force: number): void {
    let spawned = 0;
    for (let i = 0; i < this.splashes.length && spawned < count; i++) {
      const sp = this.splashes[i];
      if (sp.active) continue;
      const angle = (spawned / count) * Math.PI * 2 + Math.random() * 0.5;
      const speed = force * (0.65 + Math.random() * 0.65);
      sp.active = true;
      sp.x = x + Math.cos(angle) * 0.15;
      sp.y = y + 0.03;
      sp.z = z + Math.sin(angle) * 0.15;
      sp.vx = Math.cos(angle) * speed;
      sp.vy = force * (1.25 + Math.random() * 0.85);
      sp.vz = Math.sin(angle) * speed;
      sp.age = 0;
      sp.maxAge = 0.55 + Math.random() * 0.35;
      spawned++;
    }
  }

  public update(dt: number, elapsedSeconds: number, waterSystem: SmoothWaterSystem, scaleFactor = 1.0): void {
    const seaY = waterStepsToWorldY(SEA_LEVEL_STEPS);

    // 1. Update Shallows Fish Schools
    for (let s = 0; s < SCHOOL_COUNT; s++) {
      const sc = this.schools[s];
      const lookX = sc.centerX + Math.sin(sc.heading) * 1.35;
      const lookZ = sc.centerZ + Math.cos(sc.heading) * 1.35;
      const aheadDepth = waterSystem.sampleOceanDepthStepsAtWorld(lookX, lookZ);
      const curDepth = waterSystem.sampleOceanDepthStepsAtWorld(sc.centerX, sc.centerZ);

      // Steer gently to stay inside sunlit turquoise shallows (depth 1.5..5.5 steps)
      if (aheadDepth < 1.6) {
        // Approaching dry beach -> bank away smoothly
        sc.heading += dt * 2.8;
      } else if (aheadDepth > 5.8) {
        // Drifting into deeper water -> curve back toward island shoals
        const toOrigin = Math.atan2(-sc.centerX, -sc.centerZ);
        let diff = toOrigin - sc.heading;
        while (diff > Math.PI) diff -= Math.PI * 2;
        while (diff < -Math.PI) diff += Math.PI * 2;
        sc.heading += Math.sign(diff) * dt * 2.1;
      } else {
        sc.heading += Math.sin(elapsedSeconds * 0.7 + sc.phase) * dt * 0.45;
      }

      sc.centerX += Math.sin(sc.heading) * sc.speed * dt;
      sc.centerZ += Math.cos(sc.heading) * sc.speed * dt;

      // If land was sculpted right over a school, relocate it outward to nearest water
      if (curDepth < 1.0) {
        const pushAngle = Math.atan2(sc.centerX || 1, sc.centerZ || 1);
        sc.centerX += Math.sin(pushAngle) * 1.2;
        sc.centerZ += Math.cos(pushAngle) * 1.2;
      }

      const visibleShallow = curDepth >= 1.1 && curDepth <= 6.2;
      for (let f = 0; f < FISH_PER_SCHOOL; f++) {
        const idx = s * FISH_PER_SCHOOL + f;
        if (!visibleShallow) {
          this.dummy.position.set(0, -20, 0);
          this.dummy.scale.setScalar(0.001);
          this.dummy.updateMatrix();
          this.fishBatch.setMatrixAt(idx, this.dummy.matrix);
          continue;
        }

        const rowOff = (f - 3) * 0.16;
        const lagOff = -Math.abs(f - 3) * 0.14 + Math.sin(elapsedSeconds * 3.8 + f + sc.phase) * 0.05;
        const cosH = Math.cos(sc.heading);
        const sinH = Math.sin(sc.heading);

        const fx = sc.centerX + sinH * lagOff + cosH * rowOff;
        const fz = sc.centerZ + cosH * lagOff - sinH * rowOff;
        const fy = seaY - 0.065 + Math.sin(elapsedSeconds * 2.5 + f) * 0.012;
        const wiggleYaw = sc.heading + Math.sin(elapsedSeconds * 9.5 + f * 1.3) * 0.18;

        this.dummy.position.set(fx, fy, fz);
        this.dummy.rotation.set(0, wiggleYaw, 0);
        this.dummy.scale.setScalar(scaleFactor);
        this.dummy.updateMatrix();
        this.fishBatch.setMatrixAt(idx, this.dummy.matrix);
      }
    }
    this.fishBatch.instanceMatrix.needsUpdate = true;

    // 2. Update Jumping Dolphin Pod
    if (!this.dolphinPod.active) {
      this.dolphinPod.cooldownSec -= dt;
      if (this.dolphinPod.cooldownSec <= 0) {
        // Pick a mid-depth ocean spot (r = 11..18u) clear of land
        for (let attempt = 0; attempt < 8; attempt++) {
          const ang = Math.random() * Math.PI * 2;
          const rad = 11.5 + Math.random() * 6.5;
          const ox = Math.cos(ang) * rad;
          const oz = Math.sin(ang) * rad;
          const tangent = ang + Math.PI * 0.5;
          const midCheck = waterSystem.sampleOceanDepthStepsAtWorld(
            ox + Math.sin(tangent) * 2.5,
            oz + Math.cos(tangent) * 2.5
          );
          if (waterSystem.sampleOceanDepthStepsAtWorld(ox, oz) >= 6 && midCheck >= 6) {
            this.dolphinPod.active = true;
            this.dolphinPod.originX = ox;
            this.dolphinPod.originZ = oz;
            this.dolphinPod.heading = tangent;
            this.dolphinPod.elapsed = 0;
            this.dolphinPod.duration = 4.6;
            break;
          }
        }
        if (!this.dolphinPod.active) this.dolphinPod.cooldownSec = 4.0;
      }

      for (let d = 0; d < DOLPHIN_COUNT; d++) {
        this.dummy.position.set(0, -20, 0);
        this.dummy.scale.setScalar(0.001);
        this.dummy.updateMatrix();
        this.dolphinBatch.setMatrixAt(d, this.dummy.matrix);
      }
    } else {
      this.dolphinPod.elapsed += dt;
      if (this.dolphinPod.elapsed >= this.dolphinPod.duration) {
        this.dolphinPod.active = false;
        this.dolphinPod.cooldownSec = 18 + Math.random() * 14;
      }

      const sinH = Math.sin(this.dolphinPod.heading);
      const cosH = Math.cos(this.dolphinPod.heading);

      for (let d = 0; d < DOLPHIN_COUNT; d++) {
        // Staggered double leap per dolphin
        const localT = this.dolphinPod.elapsed - d * 0.36;
        const leapCycle = 1.85;
        if (localT < 0 || localT > leapCycle * 2) {
          this.dummy.position.set(0, -20, 0);
          this.dummy.scale.setScalar(0.001);
          this.dummy.updateMatrix();
          this.dolphinBatch.setMatrixAt(d, this.dummy.matrix);
          continue;
        }

        const phase = (localT % leapCycle) / leapCycle; // 0..1
        const forwardDist = localT * 2.15;
        const sideOff = (d - 1) * 0.52;
        const dx = this.dolphinPod.originX + sinH * forwardDist + cosH * sideOff;
        const dz = this.dolphinPod.originZ + cosH * forwardDist - sinH * sideOff;

        // Parabolic arc above seaY during [0.12..0.88]
        const arc = Math.sin(phase * Math.PI);
        const dy = seaY - 0.18 + arc * 0.72 * scaleFactor;
        const pitch = -Math.cos(phase * Math.PI) * 0.68;

        if (Math.abs(phase - 0.14) < dt * 0.7 || Math.abs(phase - 0.86) < dt * 0.7) {
          this.emitSplashRing(dx, seaY, dz, 3, 0.7);
        }

        this.dummy.position.set(dx, dy, dz);
        this.dummy.rotation.set(pitch, this.dolphinPod.heading, 0);
        this.dummy.scale.setScalar(scaleFactor);
        this.dummy.updateMatrix();
        this.dolphinBatch.setMatrixAt(d, this.dummy.matrix);
      }
    }
    this.dolphinBatch.instanceMatrix.needsUpdate = true;

    // 3. Update Occasional Patrolling Dorsal Shark Fin
    if (!this.shark.active) {
      this.sharkMesh.visible = false;
      this.shark.cooldownSec -= dt;
      if (this.shark.cooldownSec <= 0) {
        const ang = Math.random() * Math.PI * 2;
        const rad = 13.5 + Math.random() * 6.0;
        if (waterSystem.sampleOceanDepthStepsAtWorld(Math.cos(ang) * rad, Math.sin(ang) * rad) >= 7) {
          this.shark.active = true;
          this.shark.centerAngle = ang;
          this.shark.radius = rad;
          this.shark.angularVel = (Math.random() > 0.5 ? 1 : -1) * 0.11;
          this.shark.elapsed = 0;
          this.shark.duration = 11.5;
        } else {
          this.shark.cooldownSec = 5.0;
        }
      }
    } else {
      this.shark.elapsed += dt;
      const u = this.shark.elapsed / this.shark.duration;
      if (u >= 1) {
        this.shark.active = false;
        this.shark.cooldownSec = 28 + Math.random() * 20;
        this.sharkMesh.visible = false;
      } else {
        const curAng = this.shark.centerAngle + this.shark.elapsed * this.shark.angularVel;
        const sx = Math.cos(curAng) * this.shark.radius;
        const sz = Math.sin(curAng) * this.shark.radius;
        if (waterSystem.sampleOceanDepthStepsAtWorld(sx, sz) < 5) {
          this.shark.active = false;
          this.shark.cooldownSec = 22;
          this.sharkMesh.visible = false;
        } else {
          // Smoothly surface and submerge at ends of patrol
          const emerge = Math.min(1, Math.sin(u * Math.PI) * 3.2);
          const heading =
            Math.atan2(-Math.sin(curAng) * this.shark.angularVel, Math.cos(curAng) * this.shark.angularVel);
          this.sharkMesh.visible = true;
          this.sharkMesh.position.set(sx, seaY - 0.14 + emerge * 0.14, sz);
          this.sharkMesh.rotation.set(0, heading, Math.sin(elapsedSeconds * 3.0) * 0.06);
          this.sharkMesh.scale.setScalar(scaleFactor);
        }
      }
    }

    // 4. Update Deep-Sea Breaching Whale
    if (!this.whale.active) {
      this.whaleMesh.visible = false;
      this.whale.cooldownSec -= dt;
      if (this.whale.cooldownSec <= 0) {
        const ang = Math.random() * Math.PI * 2;
        const rad = 18.0 + Math.random() * 7.5;
        const wx = Math.cos(ang) * rad;
        const wz = Math.sin(ang) * rad;
        if (waterSystem.sampleOceanDepthStepsAtWorld(wx, wz) >= 11) {
          this.whale.active = true;
          this.whale.x = wx;
          this.whale.z = wz;
          this.whale.heading = ang + Math.PI * 0.55;
          this.whale.elapsed = 0;
          this.whale.duration = 4.2;
          this.whale.splashedPeak = false;
          this.emitSplashRing(wx, seaY, wz, 7, 1.05);
        } else {
          this.whale.cooldownSec = 6.0;
        }
      }
    } else {
      this.whale.elapsed += dt;
      const u = this.whale.elapsed / this.whale.duration;
      if (u >= 1) {
        this.whale.active = false;
        this.whale.cooldownSec = 38 + Math.random() * 28;
        this.whaleMesh.visible = false;
      } else {
        const forward = u * 2.2;
        const wx = this.whale.x + Math.sin(this.whale.heading) * forward;
        const wz = this.whale.z + Math.cos(this.whale.heading) * forward;
        const breachArc = Math.sin(u * Math.PI);
        const wy = seaY - 0.65 + breachArc * 1.48 * scaleFactor;
        const pitch = -Math.cos(u * Math.PI) * 0.88;
        const roll = u * 0.65;

        if (!this.whale.splashedPeak && u >= 0.74) {
          this.whale.splashedPeak = true;
          this.emitSplashRing(wx, seaY, wz, 12, 1.55);
        }

        this.whaleMesh.visible = true;
        this.whaleMesh.position.set(wx, wy, wz);
        this.whaleMesh.rotation.set(pitch, this.whale.heading, roll);
        this.whaleMesh.scale.setScalar(scaleFactor);
      }
    }

    // 5. Update White Voxel Foam Splash Particles
    for (let i = 0; i < SPLASH_POOL_SIZE; i++) {
      const sp = this.splashes[i];
      if (!sp.active) {
        this.dummy.position.set(0, -20, 0);
        this.dummy.scale.setScalar(0.001);
        this.dummy.updateMatrix();
        this.splashBatch.setMatrixAt(i, this.dummy.matrix);
        continue;
      }

      sp.age += dt;
      if (sp.age >= sp.maxAge || sp.y < seaY - 0.12) {
        sp.active = false;
        this.dummy.position.set(0, -20, 0);
        this.dummy.scale.setScalar(0.001);
        this.dummy.updateMatrix();
        this.splashBatch.setMatrixAt(i, this.dummy.matrix);
        continue;
      }

      sp.vy -= 4.6 * dt;
      sp.x += sp.vx * dt;
      sp.y += sp.vy * dt;
      sp.z += sp.vz * dt;

      const lifeLeft = 1 - sp.age / sp.maxAge;
      this.dummy.position.set(sp.x, sp.y, sp.z);
      this.dummy.rotation.set(sp.age * 3, sp.age * 2, 0);
      this.dummy.scale.setScalar(Math.max(0.05, lifeLeft * 1.15 * scaleFactor));
      this.dummy.updateMatrix();
      this.splashBatch.setMatrixAt(i, this.dummy.matrix);
    }
    this.splashBatch.instanceMatrix.needsUpdate = true;
  }

  public dispose(): void {
    this.fishBatch.dispose();
    this.dolphinBatch.dispose();
    this.splashBatch.geometry.dispose();
    (this.splashBatch.material as THREE.Material).dispose();
    this.splashBatch.dispose();
  }
}
