import * as THREE from 'three';
import { SeasonThemeId } from '../../core/seasons/SeasonalEventManager';
import { ChunkedWorld } from '../../core/world/ChunkedWorld';
import {
  BLOCK_WORLD_SIZE,
  cellToWorldX,
  cellToWorldZ,
  SEA_LEVEL_STEPS,
  stepsToWorldY,
  waterStepsToWorldY,
} from '../../core/world/types';
import { VoxelPrefabCatalog } from '../prefabs/VoxelPrefabBuilder';

const BAT_COUNT = 12;
const WISP_COUNT = 26;
const TRAIL_MOTE_COUNT = 48;

interface WispAnchor {
  x: number;
  y: number;
  z: number;
  phase: number;
  isEmerald: boolean;
}

interface TrailMote {
  x: number;
  y: number;
  z: number;
  age: number;
  lifetime: number;
  active: boolean;
}

/**
 * Animated seasonal sky & ambient life set-pieces:
 * - December ('christmas'): Santa's Sleigh & bounding Reindeer flybys trailing golden stardust!
 * - October ('halloween'): Swooping voxel bat flocks, floating emerald/amber Will-o'-Wisps over water & marshes,
 *   and a playful Witch on a Broomstick streaking across the sky!
 */
export class SeasonalSkyAndLifeSystem {
  public readonly group = new THREE.Group();
  public onSleighFlyby?: () => void;
  public onSpookyFlyby?: () => void;

  private activeSeason: SeasonThemeId = 'none';

  private readonly sleighMesh: THREE.Mesh;
  private readonly witchMesh: THREE.Mesh;

  private readonly batBatch: THREE.InstancedMesh;
  private readonly wispGeo: THREE.BoxGeometry;
  private readonly wispMat: THREE.MeshBasicMaterial;
  private readonly wispBatch: THREE.InstancedMesh;

  private readonly trailGeo: THREE.BoxGeometry;
  private readonly trailMat: THREE.MeshBasicMaterial;
  private readonly trailBatch: THREE.InstancedMesh;

  private wisps: WispAnchor[] = [];
  private readonly trailMotes: TrailMote[] = [];
  private trailSpawnAccum = 0;
  private trailCursor = 0;

  private flybyTimerSec = 6.5;
  private flybyActive = false;
  private flybyProgress = 0;
  private flybyDuration = 13.0;
  private flybyHeadingRad = 0.55;

  private readonly dummy = new THREE.Object3D();
  private readonly colorScratch = new THREE.Color();
  private readonly hiddenMat = new THREE.Matrix4();

  constructor(catalog: VoxelPrefabCatalog, litMaterial: THREE.Material) {
    this.hiddenMat.makeScale(0.0001, 0.0001, 0.0001);
    this.hiddenMat.setPosition(0, -100, 0);

    this.sleighMesh = new THREE.Mesh(catalog.getGeometry('xmas_sleigh_reindeer')!, litMaterial);
    this.sleighMesh.scale.setScalar(1.35);
    this.sleighMesh.visible = false;
    this.sleighMesh.castShadow = false;

    this.witchMesh = new THREE.Mesh(catalog.getGeometry('hw_flying_witch')!, litMaterial);
    this.witchMesh.scale.setScalar(1.35);
    this.witchMesh.visible = false;
    this.witchMesh.castShadow = false;

    this.batBatch = new THREE.InstancedMesh(catalog.getGeometry('hw_bat')!, litMaterial, BAT_COUNT);
    this.batBatch.frustumCulled = false;
    this.batBatch.visible = false;

    this.wispGeo = new THREE.BoxGeometry(0.065, 0.065, 0.065);
    this.wispMat = new THREE.MeshBasicMaterial({
      color: '#ffffff',
      transparent: true,
      opacity: 0.88,
      depthWrite: false,
    });
    this.wispBatch = new THREE.InstancedMesh(this.wispGeo, this.wispMat, WISP_COUNT);
    this.wispBatch.frustumCulled = false;
    this.wispBatch.visible = false;

    this.trailGeo = new THREE.BoxGeometry(0.068, 0.068, 0.068);
    this.trailMat = new THREE.MeshBasicMaterial({
      color: '#ffe57f',
      transparent: true,
      opacity: 0.9,
      depthWrite: false,
    });
    this.trailBatch = new THREE.InstancedMesh(this.trailGeo, this.trailMat, TRAIL_MOTE_COUNT);
    this.trailBatch.frustumCulled = false;
    this.trailBatch.visible = false;

    for (let i = 0; i < TRAIL_MOTE_COUNT; i++) {
      this.trailMotes.push({ x: 0, y: -100, z: 0, age: 0, lifetime: 1.5, active: false });
      this.trailBatch.setMatrixAt(i, this.hiddenMat);
    }

    this.group.add(this.sleighMesh, this.witchMesh, this.batBatch, this.wispBatch, this.trailBatch);
  }

  public syncFromWorld(world: ChunkedWorld | null, season: SeasonThemeId, enabled = true): void {
    const seasonChanged = this.activeSeason !== season;
    this.activeSeason = season;

    if (!enabled || !world || season === 'none') {
      this.sleighMesh.visible = false;
      this.witchMesh.visible = false;
      this.batBatch.visible = false;
      this.wispBatch.visible = false;
      this.trailBatch.visible = false;
      this.flybyActive = false;
      return;
    }

    if (seasonChanged) {
      // Trigger first magical flyby within ~6 seconds so players immediately experience it!
      this.flybyActive = false;
      this.flybyTimerSec = 5.5;
      for (const m of this.trailMotes) m.active = false;
      this.trailMat.color.set(season === 'christmas' ? '#ffe885' : '#c06cff');
    }

    // Populate Halloween Will-o'-Wisps over ponds, marsh shallows & mystical groves
    this.wisps = [];
    if (season === 'halloween') {
      const half = Math.min(48, world.playableHalfExtent - 4);
      let seed = 91;
      for (let attempt = 0; attempt < 240 && this.wisps.length < WISP_COUNT; attempt++) {
        seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
        const wx = ((seed % (half * 2)) - half);
        seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
        const wz = ((seed % (half * 2)) - half);
        const h = world.getHeight(wx, wz);
        const w = world.getWaterLevel(wx, wz);
        const isPondOrShallow = w > h && h >= SEA_LEVEL_STEPS - 6;
        const isLowShore = w <= h && h >= SEA_LEVEL_STEPS && h <= SEA_LEVEL_STEPS + 6;
        if (isPondOrShallow || (isLowShore && attempt > 90)) {
          const surfaceY = w > h ? waterStepsToWorldY(w) : stepsToWorldY(h);
          this.wisps.push({
            x: cellToWorldX(wx) + BLOCK_WORLD_SIZE * 0.5,
            y: surfaceY + 0.28,
            z: cellToWorldZ(wz) + BLOCK_WORLD_SIZE * 0.5,
            phase: this.wisps.length * 1.37,
            isEmerald: this.wisps.length % 3 !== 0,
          });
        }
      }
      for (let i = 0; i < WISP_COUNT; i++) {
        if (i < this.wisps.length) {
          this.colorScratch.set(this.wisps[i].isEmerald ? '#57f29c' : '#ff9e2c');
          this.wispBatch.setColorAt(i, this.colorScratch);
        } else {
          this.wispBatch.setMatrixAt(i, this.hiddenMat);
        }
      }
      if (this.wispBatch.instanceColor) this.wispBatch.instanceColor.needsUpdate = true;
      this.wispBatch.visible = this.wisps.length > 0;
      this.batBatch.visible = true;
    } else {
      this.wispBatch.visible = false;
      this.batBatch.visible = false;
    }
  }

  private spawnTrailMote(x: number, y: number, z: number): void {
    const m = this.trailMotes[this.trailCursor];
    this.trailCursor = (this.trailCursor + 1) % TRAIL_MOTE_COUNT;
    m.x = x + (Math.random() - 0.5) * 0.35;
    m.y = y + (Math.random() - 0.5) * 0.25;
    m.z = z + (Math.random() - 0.5) * 0.35;
    m.age = 0;
    m.lifetime = 1.2 + Math.random() * 0.7;
    m.active = true;
  }

  public update(dt: number, elapsedSec: number, lanternGlowStrength: number): void {
    if (this.activeSeason === 'none') return;
    const clampedDt = Math.min(dt, 0.1);

    // 1. Sky Flyby (Santa's Sleigh in Dec, Witch on Broomstick in Oct)
    if (!this.flybyActive) {
      this.flybyTimerSec -= clampedDt;
      if (this.flybyTimerSec <= 0) {
        this.flybyActive = true;
        this.flybyProgress = 0;
        this.flybyDuration = 13.5;
        this.flybyHeadingRad = (this.flybyHeadingRad + 1.15) % (Math.PI * 2);
        if (this.activeSeason === 'christmas') {
          this.onSleighFlyby?.();
        } else {
          this.onSpookyFlyby?.();
        }
      }
    } else {
      this.flybyProgress += clampedDt / this.flybyDuration;
      if (this.flybyProgress >= 1) {
        this.flybyActive = false;
        this.flybyTimerSec = 34 + ((Math.sin(elapsedSec) + 1) * 8);
        this.sleighMesh.visible = false;
        this.witchMesh.visible = false;
      } else {
        const u = this.flybyProgress;
        const span = 27.0;
        const dist = (u - 0.5) * span * 2;
        const dirX = Math.sin(this.flybyHeadingRad);
        const dirZ = Math.cos(this.flybyHeadingRad);
        const curveSide = Math.sin(u * Math.PI) * 3.2;
        const px = dirX * dist - dirZ * curveSide;
        const pz = dirZ * dist + dirX * curveSide;
        const archY = 8.4 + Math.sin(u * Math.PI) * 2.8 + Math.sin(elapsedSec * 5.2) * 0.14;
        const pitch = -Math.cos(u * Math.PI) * 0.16 + Math.cos(elapsedSec * 5.2) * 0.05;

        const activeMesh = this.activeSeason === 'christmas' ? this.sleighMesh : this.witchMesh;
        this.sleighMesh.visible = this.activeSeason === 'christmas';
        this.witchMesh.visible = this.activeSeason === 'halloween';

        activeMesh.position.set(px, archY, pz);
        activeMesh.rotation.set(pitch, this.flybyHeadingRad, Math.sin(elapsedSec * 2.2) * 0.08, 'YXZ');

        this.trailSpawnAccum += clampedDt;
        while (this.trailSpawnAccum >= 0.045) {
          this.trailSpawnAccum -= 0.045;
          this.spawnTrailMote(px - dirX * 0.9, archY + 0.05, pz - dirZ * 0.9);
        }
      }
    }

    // Update sparkling stardust / magic trail motes
    let anyTrail = false;
    for (let i = 0; i < TRAIL_MOTE_COUNT; i++) {
      const m = this.trailMotes[i];
      if (!m.active) {
        this.trailBatch.setMatrixAt(i, this.hiddenMat);
        continue;
      }
      m.age += clampedDt;
      if (m.age >= m.lifetime) {
        m.active = false;
        this.trailBatch.setMatrixAt(i, this.hiddenMat);
        continue;
      }
      anyTrail = true;
      const frac = 1 - m.age / m.lifetime;
      m.y -= clampedDt * 0.35;
      this.dummy.position.set(m.x, m.y, m.z);
      this.dummy.rotation.set(elapsedSec * 3 + i, elapsedSec * 2 + i, 0);
      this.dummy.scale.setScalar(Math.max(0.01, frac * 1.25));
      this.dummy.updateMatrix();
      this.trailBatch.setMatrixAt(i, this.dummy.matrix);
    }
    this.trailBatch.visible = anyTrail;
    if (anyTrail) this.trailBatch.instanceMatrix.needsUpdate = true;

    // 2. Halloween Swooping Bats & Floating Will-o'-Wisps
    if (this.activeSeason === 'halloween') {
      for (let i = 0; i < BAT_COUNT; i++) {
        const speed = 0.55 + (i % 4) * 0.12;
        const ang = elapsedSec * speed + i * 0.95;
        const r = 5.5 + (i % 5) * 1.9;
        const bx = Math.cos(ang) * r + Math.sin(elapsedSec * 1.3 + i) * 0.8;
        const bz = Math.sin(ang) * (r * 0.86);
        const by = 4.2 + (i % 3) * 0.95 + Math.sin(elapsedSec * 3.8 + i * 1.7) * 0.35;
        const flapScaleY = 0.65 + Math.abs(Math.sin(elapsedSec * 14.0 + i * 1.3)) * 0.75;

        this.dummy.position.set(bx, by, bz);
        this.dummy.rotation.set(0, -ang, 0.25 + Math.sin(elapsedSec * 6 + i) * 0.15);
        this.dummy.scale.set(1.15, flapScaleY, 1.15);
        this.dummy.updateMatrix();
        this.batBatch.setMatrixAt(i, this.dummy.matrix);
      }
      this.batBatch.instanceMatrix.needsUpdate = true;

      if (this.wispBatch.visible && this.wisps.length > 0) {
        const nightVis = 0.45 + lanternGlowStrength * 0.55;
        this.wispMat.opacity = nightVis;
        for (let i = 0; i < this.wisps.length; i++) {
          const w = this.wisps[i];
          const pulse = 0.65 + 0.45 * Math.sin(elapsedSec * 2.6 + w.phase);
          this.dummy.position.set(
            w.x + Math.sin(elapsedSec * 0.9 + w.phase) * 0.22,
            w.y + Math.sin(elapsedSec * 1.7 + w.phase) * 0.14,
            w.z + Math.cos(elapsedSec * 0.8 + w.phase) * 0.22
          );
          this.dummy.rotation.set(elapsedSec + w.phase, elapsedSec * 0.7, 0);
          this.dummy.scale.setScalar(pulse);
          this.dummy.updateMatrix();
          this.wispBatch.setMatrixAt(i, this.dummy.matrix);
        }
        this.wispBatch.instanceMatrix.needsUpdate = true;
      }
    }
  }

  public dispose(): void {
    this.batBatch.dispose();
    this.wispBatch.dispose();
    this.trailBatch.dispose();
    this.wispGeo.dispose();
    this.wispMat.dispose();
    this.trailGeo.dispose();
    this.trailMat.dispose();
  }
}
