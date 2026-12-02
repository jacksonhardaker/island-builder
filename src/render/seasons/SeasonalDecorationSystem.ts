import * as THREE from 'three';
import { SeasonThemeId } from '../../core/seasons/SeasonalEventManager';
import { DEFAULT_BIOME_ID, IslandBiomeId } from '../../core/world/BiomeDefinitions';
import { ChunkedWorld } from '../../core/world/ChunkedWorld';
import {
  BLOCK_WORLD_SIZE,
  cellToWorldX,
  cellToWorldZ,
  SEA_LEVEL_STEPS,
  stepsToWorldY,
  waterStepsToWorldY,
} from '../../core/world/types';
import { getPrefabMetadata } from '../prefabs/PrefabCatalog';
import { VoxelPrefabCatalog } from '../prefabs/VoxelPrefabBuilder';

const MAX_BULBS = 1800;
const MAX_STARS = 128;
const MAX_WREATHS = 160;
const MAX_GIFTS = 160;
const MAX_SNOWMEN = 48;
const MAX_CANDY_CANES = 192;
const MAX_ROOF_SNOW_COTTAGE = 64;
const MAX_ROOF_SNOW_MODULAR = 192;

const MAX_PUMPKINS = 192;
const MAX_GHOSTS = 128;
const MAX_COBWEBS = 192;
const MAX_GRAVESTONES = 96;

const XMAS_BULB_PALETTE = ['#ff3b4e', '#ffd447', '#3ce874', '#4ec4ff', '#fff4cc'];
const CANDY_SPIRAL_PALETTE = ['#ff3344', '#ffffff', '#ffd447', '#ff3344', '#ffffff'];
const HALLOWEEN_BULB_PALETTE = ['#ff7b1c', '#b54cff', '#ffb833', '#52f28a'];

export interface SeasonalLightEmitter {
  x: number;
  y: number;
  z: number;
  r: number;
  g: number;
  b: number;
  hex: string;
  radius: number;
  cutoff: number;
  strength: number;
  maxInt: number;
  priorityBoost: number;
}

interface TreeSwayAnchor {
  swayPhase: number;
  heightMask: number;
  cosR: number;
  sinR: number;
  scale: number;
}

interface BulbRecord {
  x: number;
  y: number;
  z: number;
  scale: number;
  baseColor: THREE.Color;
  phase: number;
  chaseIndex: number;
  sway?: TreeSwayAnchor;
}

interface SwayInstanceRecord {
  baseX: number;
  baseY: number;
  baseZ: number;
  rotY: number;
  scale: number;
  bobPhase: number;
  sway: TreeSwayAnchor;
}

export interface SeasonalDecorationCounts {
  bulbs: number;
  stars: number;
  wreaths: number;
  gifts: number;
  snowmen: number;
  candyCanes: number;
  roofSnow: number;
  pumpkins: number;
  ghosts: number;
  cobwebs: number;
  gravestones: number;
  lightEmitters: number;
}

/**
 * Full-island seasonal decoration system using multi-voxel handcrafted geometries,
 * exact exterior surface coordinates, wind-synced tree ornaments, and real colored night light emitters.
 */
export class SeasonalDecorationSystem {
  public readonly group = new THREE.Group();

  private activeSeason: SeasonThemeId = 'none';
  private bulbs: BulbRecord[] = [];
  private swayingStars: SwayInstanceRecord[] = [];
  private swayingGhosts: SwayInstanceRecord[] = [];
  private lightEmitters: SeasonalLightEmitter[] = [];
  private counts: SeasonalDecorationCounts = {
    bulbs: 0,
    stars: 0,
    wreaths: 0,
    gifts: 0,
    snowmen: 0,
    candyCanes: 0,
    roofSnow: 0,
    pumpkins: 0,
    ghosts: 0,
    cobwebs: 0,
    gravestones: 0,
    lightEmitters: 0,
  };

  private readonly bulbGeo: THREE.BoxGeometry;
  private readonly bulbMat: THREE.MeshBasicMaterial;
  private readonly bulbBatch: THREE.InstancedMesh;

  private readonly starMat: THREE.MeshBasicMaterial;
  private readonly starBatch: THREE.InstancedMesh;

  private readonly wreathBatch: THREE.InstancedMesh;
  private readonly giftBatch: THREE.InstancedMesh;
  private readonly snowmanBatch: THREE.InstancedMesh;
  private readonly candyCaneBatch: THREE.InstancedMesh;
  private readonly roofSnowCottageBatch: THREE.InstancedMesh;
  private readonly roofSnowModularBatch: THREE.InstancedMesh;

  private readonly pumpkinBatch: THREE.InstancedMesh;
  private readonly pumpkinGlowMat: THREE.MeshBasicMaterial;
  private readonly pumpkinGlowBatch: THREE.InstancedMesh;
  private readonly ghostMat: THREE.MeshBasicMaterial;
  private readonly ghostBatch: THREE.InstancedMesh;
  private readonly cobwebMat: THREE.MeshBasicMaterial;
  private readonly cobwebBatch: THREE.InstancedMesh;
  private readonly gravestoneBatch: THREE.InstancedMesh;

  private readonly allBatches: THREE.InstancedMesh[];
  private readonly dummy = new THREE.Object3D();
  private readonly colorScratch = new THREE.Color();
  private readonly hiddenMat = new THREE.Matrix4();

  constructor(catalog: VoxelPrefabCatalog, litMaterial: THREE.Material) {
    this.hiddenMat.makeScale(0.0001, 0.0001, 0.0001);
    this.hiddenMat.setPosition(0, -100, 0);

    this.bulbGeo = new THREE.BoxGeometry(0.062, 0.062, 0.062);
    this.bulbMat = new THREE.MeshBasicMaterial({ color: '#ffffff' });
    this.bulbBatch = new THREE.InstancedMesh(this.bulbGeo, this.bulbMat, MAX_BULBS);
    this.bulbBatch.frustumCulled = false;

    this.starMat = new THREE.MeshBasicMaterial({ color: '#ffe566' });
    this.starBatch = new THREE.InstancedMesh(catalog.getGeometry('xmas_star_topper')!, this.starMat, MAX_STARS);
    this.starBatch.frustumCulled = false;

    const makeLitBatch = (geoKey: string, max: number): THREE.InstancedMesh => {
      const mesh = new THREE.InstancedMesh(catalog.getGeometry(geoKey)!, litMaterial, max);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      mesh.frustumCulled = false;
      return mesh;
    };

    this.wreathBatch = makeLitBatch('xmas_wreath', MAX_WREATHS);
    this.giftBatch = makeLitBatch('xmas_gift_cluster', MAX_GIFTS);
    this.snowmanBatch = makeLitBatch('xmas_snowman', MAX_SNOWMEN);
    this.candyCaneBatch = makeLitBatch('xmas_candy_cane', MAX_CANDY_CANES);
    this.roofSnowCottageBatch = makeLitBatch('xmas_roof_snow_cottage', MAX_ROOF_SNOW_COTTAGE);
    this.roofSnowModularBatch = makeLitBatch('xmas_roof_snow_modular', MAX_ROOF_SNOW_MODULAR);

    this.pumpkinBatch = makeLitBatch('hw_jack_o_lantern', MAX_PUMPKINS);
    this.pumpkinGlowMat = new THREE.MeshBasicMaterial({ color: '#ffbe3b' });
    this.pumpkinGlowBatch = new THREE.InstancedMesh(
      catalog.getGeometry('hw_jack_o_lantern_glow')!,
      this.pumpkinGlowMat,
      MAX_PUMPKINS
    );
    this.pumpkinGlowBatch.frustumCulled = false;

    this.ghostMat = new THREE.MeshBasicMaterial({
      color: '#e8f4ff',
      transparent: true,
      opacity: 0.88,
    });
    this.ghostBatch = new THREE.InstancedMesh(catalog.getGeometry('hw_hanging_ghost')!, this.ghostMat, MAX_GHOSTS);
    this.ghostBatch.frustumCulled = false;

    this.cobwebMat = new THREE.MeshBasicMaterial({
      color: '#e6eef8',
      transparent: true,
      opacity: 0.78,
    });
    this.cobwebBatch = new THREE.InstancedMesh(catalog.getGeometry('hw_cobweb')!, this.cobwebMat, MAX_COBWEBS);
    this.cobwebBatch.frustumCulled = false;

    this.gravestoneBatch = makeLitBatch('hw_gravestone', MAX_GRAVESTONES);

    this.allBatches = [
      this.bulbBatch,
      this.starBatch,
      this.wreathBatch,
      this.giftBatch,
      this.snowmanBatch,
      this.candyCaneBatch,
      this.roofSnowCottageBatch,
      this.roofSnowModularBatch,
      this.pumpkinBatch,
      this.pumpkinGlowBatch,
      this.ghostBatch,
      this.cobwebBatch,
      this.gravestoneBatch,
    ];

    this.group.add(...this.allBatches);
    this.clearAll();
  }

  public getActiveSeason(): SeasonThemeId {
    return this.activeSeason;
  }

  public getLightEmitters(): ReadonlyArray<SeasonalLightEmitter> {
    return this.lightEmitters;
  }

  public getCounts(): SeasonalDecorationCounts {
    return { ...this.counts };
  }

  private clearAll(): void {
    this.bulbs.length = 0;
    this.swayingStars.length = 0;
    this.swayingGhosts.length = 0;
    this.lightEmitters.length = 0;
    this.counts = {
      bulbs: 0,
      stars: 0,
      wreaths: 0,
      gifts: 0,
      snowmen: 0,
      candyCanes: 0,
      roofSnow: 0,
      pumpkins: 0,
      ghosts: 0,
      cobwebs: 0,
      gravestones: 0,
      lightEmitters: 0,
    };
    for (const batch of this.allBatches) {
      batch.visible = false;
    }
  }

  private addLightEmitter(
    x: number,
    y: number,
    z: number,
    hex: string,
    radius: number,
    strength: number,
    maxInt: number,
    priorityBoost = 0
  ): void {
    this.colorScratch.set(hex);
    this.lightEmitters.push({
      x,
      y,
      z,
      r: this.colorScratch.r,
      g: this.colorScratch.g,
      b: this.colorScratch.b,
      hex,
      radius,
      cutoff: radius * 1.4,
      strength,
      maxInt,
      priorityBoost,
    });
  }

  public syncFromWorld(
    world: ChunkedWorld | null,
    season: SeasonThemeId,
    enabled = true,
    biomeId: IslandBiomeId = DEFAULT_BIOME_ID
  ): void {
    this.activeSeason = season;
    if (!enabled || !world || season === 'none') {
      this.clearAll();
      return;
    }

    this.bulbs.length = 0;
    this.swayingStars.length = 0;
    this.swayingGhosts.length = 0;
    this.lightEmitters.length = 0;

    let wreathCount = 0;
    let giftCount = 0;
    let snowmanCount = 0;
    let candyCaneCount = 0;
    let roofSnowCottageCount = 0;
    let roofSnowModularCount = 0;
    let pumpkinCount = 0;
    let cobwebCount = 0;
    let gravestoneCount = 0;

    const allowSnowCaps =
      season === 'christmas' && biomeId !== 'desert_oasis' && biomeId !== 'volcanic_caldera';
    const defaultPalette = season === 'christmas' ? XMAS_BULB_PALETTE : HALLOWEEN_BULB_PALETTE;

    const pushBulb = (
      x: number,
      y: number,
      z: number,
      colorHex: string,
      phase: number,
      chaseIndex: number,
      scale = 1.0,
      sway?: TreeSwayAnchor
    ) => {
      if (this.bulbs.length >= MAX_BULBS) return;
      this.bulbs.push({
        x,
        y,
        z,
        scale,
        baseColor: new THREE.Color(colorHex),
        phase,
        chaseIndex,
        sway,
      });
    };

    const placeStaticInstance = (
      batch: THREE.InstancedMesh,
      idx: number,
      x: number,
      y: number,
      z: number,
      rotY: number,
      scale = 1.0,
      rotX = 0,
      rotZ = 0
    ) => {
      this.dummy.position.set(x, y, z);
      this.dummy.rotation.set(rotX, rotY, rotZ);
      this.dummy.scale.setScalar(scale);
      this.dummy.updateMatrix();
      batch.setMatrixAt(idx, this.dummy.matrix);
    };

    const placePumpkin = (x: number, y: number, z: number, rotY: number, scale: number) => {
      if (pumpkinCount >= MAX_PUMPKINS) return;
      placeStaticInstance(this.pumpkinBatch, pumpkinCount, x, y, z, rotY, scale);
      placeStaticInstance(this.pumpkinGlowBatch, pumpkinCount, x, y, z, rotY, scale);
      pumpkinCount++;
    };

    const entities = world.getAllEntities();
    for (let eIdx = 0; eIdx < entities.length; eIdx++) {
      const ent = entities[eIdx];
      if (ent.autoGenerated) continue;
      const meta = getPrefabMetadata(ent.prefabId);
      const isModular = Boolean(meta?.isModularTimber);
      const offset = isModular ? BLOCK_WORLD_SIZE : BLOCK_WORLD_SIZE * 0.5;
      const wx = cellToWorldX(ent.wx) + offset;
      const wz = cellToWorldZ(ent.wz) + offset;
      const hSteps = world.getHeight(ent.wx, ent.wz);
      const wSteps = world.getWaterLevel(ent.wx, ent.wz);
      const overWater = wSteps > hSteps;

      let baseY = stepsToWorldY(hSteps);
      if (isModular && ent.baseYSteps !== undefined) {
        baseY = stepsToWorldY(ent.baseYSteps);
      } else if (ent.prefabId === 'wood_bridge' || ent.prefabId === 'wooden_pier') {
        baseY = overWater ? waterStepsToWorldY(wSteps) + 0.04 : stepsToWorldY(hSteps);
      }

      const rotY = (ent.rotationQuarterTurns * Math.PI) / 2;
      const cosR = Math.cos(rotY);
      const sinR = Math.sin(rotY);
      const localToWorld = (lx: number, ly: number, lz: number, s = 1.0): [number, number, number] => [
        wx + (lx * cosR + lz * sinR) * s,
        baseY + ly * s,
        wz + (-lx * sinR + lz * cosR) * s,
      ];

      const treeScale = 0.9 + ent.scaleSeed * 0.18;
      const treeSwayPhase = wx * 0.8 + wz * 1.1;
      const makeSway = (localY: number): TreeSwayAnchor => ({
        swayPhase: treeSwayPhase,
        heightMask: Math.max(0, localY),
        cosR,
        sinR,
        scale: treeScale,
      });

      // -----------------------------------------------------------------------
      // 1. TREES (Pine, Palm, Oak, Cherry, Willow) — Wind-Synced!
      // -----------------------------------------------------------------------
      if (ent.prefabId === 'pine_tree') {
        if (season === 'christmas') {
          // 18 exterior baubles perched outside all 4 square bough tiers (0.86, 0.70, 0.52, 0.34)
          const tiers: ReadonlyArray<[number, number, number]> = [
            [0.42, 0.49, 6],
            [0.66, 0.40, 5],
            [0.90, 0.31, 4],
            [1.14, 0.22, 3],
          ];
          let cIdx = 0;
          for (const [ly, radius, count] of tiers) {
            for (let k = 0; k < count; k++) {
              const ang = (k / count) * Math.PI * 2 + ly * 2.1 + eIdx * 0.5;
              const lx = Math.cos(ang) * radius;
              const lz = Math.sin(ang) * radius;
              const [bx, by, bz] = localToWorld(lx, ly, lz, treeScale);
              pushBulb(
                bx,
                by,
                bz,
                defaultPalette[(eIdx + cIdx) % defaultPalette.length],
                eIdx * 0.7 + cIdx * 0.65,
                cIdx,
                1.18,
                makeSway(ly)
              );
              cIdx++;
            }
          }

          // Wind-synced 3D Bethlehem Star topper
          if (this.swayingStars.length < MAX_STARS) {
            const starLy = 1.56;
            const [sx, sy, sz] = localToWorld(0, starLy, 0, treeScale);
            this.swayingStars.push({
              baseX: sx,
              baseY: sy,
              baseZ: sz,
              rotY,
              scale: treeScale * 1.15,
              bobPhase: eIdx * 1.3,
              sway: makeSway(starLy),
            });
          }

          // Wrapped Christmas gifts nestled under the pine boughs
          if (giftCount < MAX_GIFTS && !overWater) {
            const [gx, gy, gz] = localToWorld(0.32, 0.0, 0.28, 1.0);
            placeStaticInstance(this.giftBatch, giftCount++, gx, gy, gz, rotY + 0.5, 0.92);
          }

          this.addLightEmitter(wx, baseY + 0.85 * treeScale, wz, '#ffd275', 2.6, 0.55, 1.35, 0.5);
        } else {
          // Halloween haunted pine: eerie violet/orange orbs + hanging sheet-ghost
          for (let k = 0; k < 8; k++) {
            const frac = k / 8;
            const ly = 0.44 + frac * 0.76;
            const r = 0.48 - frac * 0.24;
            const ang = frac * Math.PI * 3.2 + eIdx;
            const [bx, by, bz] = localToWorld(Math.cos(ang) * r, ly, Math.sin(ang) * r, treeScale);
            pushBulb(bx, by, bz, defaultPalette[(eIdx + k) % defaultPalette.length], eIdx + k, k, 1.05, makeSway(ly));
          }
          if (this.swayingGhosts.length < MAX_GHOSTS && eIdx % 2 === 0) {
            const [gx, gy, gz] = localToWorld(0.42, 0.52, 0.12, treeScale);
            this.swayingGhosts.push({
              baseX: gx,
              baseY: gy,
              baseZ: gz,
              rotY: rotY + eIdx,
              scale: 0.95,
              bobPhase: eIdx * 1.7,
              sway: makeSway(0.52),
            });
          }
          this.addLightEmitter(wx, baseY + 0.75 * treeScale, wz, '#a855f7', 2.4, 0.45, 1.1);
        }
      } else if (ent.prefabId === 'palm_tree') {
        if (season === 'christmas') {
          // Tropical Island Christmas: candy-cane spiral up the curved palm trunk + glowing frond stars!
          for (let k = 0; k < 12; k++) {
            const t = k / 11;
            const ly = 0.16 + t * 1.04;
            const trunkCurveX = 0.02 + t * 0.14;
            const trunkCurveZ = t * 0.05;
            const ang = t * Math.PI * 5.0 + eIdx;
            const lx = trunkCurveX + Math.cos(ang) * 0.12;
            const lz = trunkCurveZ + Math.sin(ang) * 0.12;
            const [bx, by, bz] = localToWorld(lx, ly, lz, treeScale);
            pushBulb(
              bx,
              by,
              bz,
              CANDY_SPIRAL_PALETTE[k % CANDY_SPIRAL_PALETTE.length],
              eIdx * 0.5 + k * 0.4,
              k,
              0.92,
              makeSway(ly)
            );
          }
          const frondTips: ReadonlyArray<[number, number, number]> = [
            [0.62, 1.12, 0.05],
            [-0.32, 1.12, 0.05],
            [0.16, 1.12, 0.52],
            [0.16, 1.12, -0.42],
          ];
          frondTips.forEach(([fx, fy, fz], fIdx) => {
            const [bx, by, bz] = localToWorld(fx, fy, fz, treeScale);
            pushBulb(bx, by, bz, defaultPalette[(eIdx + fIdx) % defaultPalette.length], eIdx + fIdx, fIdx, 1.28, makeSway(fy));
          });
          if (giftCount < MAX_GIFTS && eIdx % 2 === 0 && !overWater) {
            const [gx, gy, gz] = localToWorld(0.26, 0.0, 0.22, 1.0);
            placeStaticInstance(this.giftBatch, giftCount++, gx, gy, gz, rotY + 1.1, 0.85);
          }
          this.addLightEmitter(wx, baseY + 1.05 * treeScale, wz, '#ffd470', 2.4, 0.45, 1.15);
        } else {
          // Halloween palm: hanging ghost under palm fronds + eerie orbs
          if (this.swayingGhosts.length < MAX_GHOSTS && eIdx % 2 === 0) {
            const [gx, gy, gz] = localToWorld(0.48, 1.14, 0.05, treeScale);
            this.swayingGhosts.push({
              baseX: gx,
              baseY: gy,
              baseZ: gz,
              rotY: rotY + 0.6,
              scale: 0.95,
              bobPhase: eIdx * 2.1,
              sway: makeSway(1.14),
            });
          }
          for (let k = 0; k < 5; k++) {
            const t = k / 4;
            const ly = 0.35 + t * 0.82;
            const ang = t * Math.PI * 3.0 + eIdx;
            const [bx, by, bz] = localToWorld(0.08 + Math.cos(ang) * 0.13, ly, Math.sin(ang) * 0.13, treeScale);
            pushBulb(bx, by, bz, defaultPalette[(eIdx + k) % defaultPalette.length], eIdx + k, k, 0.95, makeSway(ly));
          }
        }
      } else if (
        ent.prefabId === 'oak_tree' ||
        ent.prefabId === 'cherry_tree' ||
        ent.prefabId === 'willow_tree'
      ) {
        // Crown constellation bulbs around outer foliage (w ~ 0.90 -> outer radius 0.48)
        const crownCount = season === 'christmas' ? 12 : 8;
        for (let k = 0; k < crownCount; k++) {
          const ang = (k / crownCount) * Math.PI * 2 + eIdx * 0.6;
          const tierY = 0.58 + (k % 3) * 0.2;
          const r = k % 3 === 2 ? 0.34 : 0.48;
          const [bx, by, bz] = localToWorld(Math.cos(ang) * r, tierY, Math.sin(ang) * r, treeScale);
          pushBulb(
            bx,
            by,
            bz,
            defaultPalette[(eIdx + k) % defaultPalette.length],
            eIdx * 0.8 + k * 0.7,
            k,
            1.1,
            makeSway(tierY)
          );
        }
        if (season === 'halloween' && this.swayingGhosts.length < MAX_GHOSTS) {
          const [gx, gy, gz] = localToWorld(0.42, 0.58, 0.2, treeScale);
          this.swayingGhosts.push({
            baseX: gx,
            baseY: gy,
            baseZ: gz,
            rotY: rotY + eIdx * 0.9,
            scale: 1.05,
            bobPhase: eIdx * 1.5,
            sway: makeSway(0.58),
          });
          this.addLightEmitter(wx, baseY + 0.65 * treeScale, wz, '#9d4edd', 2.5, 0.48, 1.15);
        } else if (season === 'christmas' && eIdx % 2 === 0) {
          this.addLightEmitter(wx, baseY + 0.75 * treeScale, wz, '#ffcf70', 2.3, 0.42, 1.05);
        }
      }

      // -----------------------------------------------------------------------
      // 2. COTTAGES (Exact exterior walls z = ±0.43, eaves z = ±0.54, x = ±0.61)
      // -----------------------------------------------------------------------
      else if (ent.prefabId === 'cottage') {
        // Side eave catenary swags (left x = -0.61, right x = +0.61)
        for (let k = 0; k <= 6; k++) {
          const u = k / 6;
          const lz = -0.5 + u * 1.0;
          const sag = Math.sin(u * Math.PI * 2) * 0.03;
          const [lx, ly, lzz] = localToWorld(-0.61, 0.75 - Math.abs(sag), lz);
          const [rx, ry, rzz] = localToWorld(0.61, 0.75 - Math.abs(sag), lz);
          pushBulb(lx, ly, lzz, defaultPalette[(eIdx + k) % defaultPalette.length], eIdx + k * 0.4, k, 1.08);
          pushBulb(rx, ry, rzz, defaultPalette[(eIdx + k + 2) % defaultPalette.length], eIdx + k * 0.4 + 1, k, 1.08);
        }

        // Front (+Z = +0.53) & Back (-Z = -0.53) Gable Peak Light Outlines!
        const gableSteps: ReadonlyArray<[number, number]> = [
          [-0.56, 0.76],
          [-0.4, 0.92],
          [-0.22, 1.08],
          [0.0, 1.25],
          [0.22, 1.08],
          [0.4, 0.92],
          [0.56, 0.76],
        ];
        gableSteps.forEach(([gx, gy], gIdx) => {
          const [fx, fy, fz] = localToWorld(gx, gy, 0.52);
          const [bx, by, bz] = localToWorld(gx, gy, -0.5);
          pushBulb(fx, fy, fz, defaultPalette[(eIdx + gIdx) % defaultPalette.length], eIdx + gIdx * 0.5, gIdx, 1.12);
          pushBulb(bx, by, bz, defaultPalette[(eIdx + gIdx + 3) % defaultPalette.length], eIdx + gIdx * 0.5 + 1.2, gIdx, 1.12);
        });

        if (season === 'christmas') {
          if (wreathCount < MAX_WREATHS) {
            const [rx, ry, rz] = localToWorld(0, 0.56, 0.46);
            placeStaticInstance(this.wreathBatch, wreathCount++, rx, ry, rz, rotY, 1.15);
          }
          if (candyCaneCount + 1 < MAX_CANDY_CANES) {
            const [c1x, c1y, c1z] = localToWorld(-0.24, 0.0, 0.62);
            const [c2x, c2y, c2z] = localToWorld(0.24, 0.0, 0.62);
            placeStaticInstance(this.candyCaneBatch, candyCaneCount++, c1x, c1y, c1z, rotY + 0.3, 1.0);
            placeStaticInstance(this.candyCaneBatch, candyCaneCount++, c2x, c2y, c2z, rotY + Math.PI - 0.3, 1.0);
          }
          if (giftCount < MAX_GIFTS) {
            const [gx, gy, gz] = localToWorld(-0.36, 0.0, 0.52);
            placeStaticInstance(this.giftBatch, giftCount++, gx, gy, gz, rotY + 0.4, 0.95);
          }
          if (allowSnowCaps && roofSnowCottageCount < MAX_ROOF_SNOW_COTTAGE) {
            placeStaticInstance(this.roofSnowCottageBatch, roofSnowCottageCount++, wx, baseY, wz, rotY, 1.0);
          }
          // Place a friendly yard snowman on nearby dry flat land!
          if (allowSnowCaps && snowmanCount < MAX_SNOWMEN) {
            const yardCellX = Math.round(ent.wx + (cosR * 4 + sinR * 5));
            const yardCellZ = Math.round(ent.wz + (-sinR * 4 + cosR * 5));
            const yh = world.getHeight(yardCellX, yardCellZ);
            const yw = world.getWaterLevel(yardCellX, yardCellZ);
            if (yh >= SEA_LEVEL_STEPS && yw <= yh && !world.getEntityAt(yardCellX, yardCellZ, 0)) {
              placeStaticInstance(
                this.snowmanBatch,
                snowmanCount++,
                cellToWorldX(yardCellX) + BLOCK_WORLD_SIZE * 0.5,
                stepsToWorldY(yh),
                cellToWorldZ(yardCellZ) + BLOCK_WORLD_SIZE * 0.5,
                rotY - 0.35,
                1.05
              );
            }
          }
          const [lx, ly, lz] = localToWorld(0, 0.65, 0.65);
          this.addLightEmitter(lx, ly, lz, '#ff6e7f', 3.2, 0.65, 1.5, 1.0);
        } else {
          // Halloween cottage: grinning jack-o'-lantern trio on stoop + eave cobwebs + pumpkin light pool!
          const [p1x, p1y, p1z] = localToWorld(0.27, 0.0, 0.58);
          const [p2x, p2y, p2z] = localToWorld(-0.27, 0.0, 0.56);
          const [p3x, p3y, p3z] = localToWorld(0.4, 0.0, 0.46);
          placePumpkin(p1x, p1y, p1z, rotY - 0.25, 1.12);
          placePumpkin(p2x, p2y, p2z, rotY + 0.3, 0.92);
          placePumpkin(p3x, p3y, p3z, rotY - 0.5, 0.76);

          if (cobwebCount + 1 < MAX_COBWEBS) {
            const [w1x, w1y, w1z] = localToWorld(-0.46, 0.74, 0.45);
            const [w2x, w2y, w2z] = localToWorld(0.46, 0.74, 0.45);
            placeStaticInstance(this.cobwebBatch, cobwebCount++, w1x, w1y, w1z, rotY, 1.1, 0, 0.35);
            placeStaticInstance(this.cobwebBatch, cobwebCount++, w2x, w2y, w2z, rotY, 1.1, 0, -0.35);
          }
          // Crooked spooky yard gravestone + candle near the cottage
          if (gravestoneCount < MAX_GRAVESTONES) {
            const yardCellX = Math.round(ent.wx + (-cosR * 4 + sinR * 4));
            const yardCellZ = Math.round(ent.wz + (sinR * 4 + cosR * 4));
            const yh = world.getHeight(yardCellX, yardCellZ);
            const yw = world.getWaterLevel(yardCellX, yardCellZ);
            if (yh >= SEA_LEVEL_STEPS && yw <= yh && !world.getEntityAt(yardCellX, yardCellZ, 0)) {
              placeStaticInstance(
                this.gravestoneBatch,
                gravestoneCount++,
                cellToWorldX(yardCellX) + BLOCK_WORLD_SIZE * 0.5,
                stepsToWorldY(yh),
                cellToWorldZ(yardCellZ) + BLOCK_WORLD_SIZE * 0.5,
                rotY + 0.3,
                1.0,
                0,
                0.08
              );
            }
          }
          const [lx, ly, lz] = localToWorld(0, 0.35, 0.65);
          this.addLightEmitter(lx, ly, lz, '#ff7b1c', 3.4, 0.78, 1.8, 1.2);
        }
      }

      // -----------------------------------------------------------------------
      // 3. MODULAR BLOCKS (Roofs, Doors, Arches, Decks)
      // -----------------------------------------------------------------------
      else if (ent.prefabId === 'timber_roof_gable' || ent.prefabId === 'timber_roof_hip') {
        for (let k = -2; k <= 2; k++) {
          const off = k * 0.11;
          const [lx, ly, lz] = localToWorld(-0.29, 0.03, off);
          const [rx, ry, rz] = localToWorld(0.29, 0.03, off);
          pushBulb(lx, ly, lz, defaultPalette[(eIdx + k + 2) % defaultPalette.length], eIdx + k * 0.5, k + 2, 0.96);
          pushBulb(rx, ry, rz, defaultPalette[(eIdx + k + 4) % defaultPalette.length], eIdx + k * 0.5 + 1, k + 2, 0.96);
        }
        // Ridge peak bulbs
        const [pk1x, pk1y, pk1z] = localToWorld(0, 0.45, -0.18);
        const [pk2x, pk2y, pk2z] = localToWorld(0, 0.45, 0.18);
        pushBulb(pk1x, pk1y, pk1z, defaultPalette[eIdx % defaultPalette.length], eIdx, 0, 1.05);
        pushBulb(pk2x, pk2y, pk2z, defaultPalette[(eIdx + 1) % defaultPalette.length], eIdx + 1, 1, 1.05);

        if (allowSnowCaps && ent.prefabId === 'timber_roof_gable' && roofSnowModularCount < MAX_ROOF_SNOW_MODULAR) {
          placeStaticInstance(this.roofSnowModularBatch, roofSnowModularCount++, wx, baseY, wz, rotY, 1.0);
        }
      } else if (ent.prefabId === 'timber_door') {
        if (season === 'christmas') {
          if (wreathCount < MAX_WREATHS) {
            const [rx, ry, rz] = localToWorld(0, 0.36, 0.27);
            placeStaticInstance(this.wreathBatch, wreathCount++, rx, ry, rz, rotY, 0.9);
          }
          if ((ent.stackLevel ?? 0) === 0 && candyCaneCount + 1 < MAX_CANDY_CANES) {
            const [c1x, c1y, c1z] = localToWorld(-0.19, 0.0, 0.31);
            const [c2x, c2y, c2z] = localToWorld(0.19, 0.0, 0.31);
            placeStaticInstance(this.candyCaneBatch, candyCaneCount++, c1x, c1y, c1z, rotY + 0.3, 0.85);
            placeStaticInstance(this.candyCaneBatch, candyCaneCount++, c2x, c2y, c2z, rotY + Math.PI - 0.3, 0.85);
          }
        } else {
          const [px, py, pz] = localToWorld(0.19, 0.0, 0.32);
          placePumpkin(px, py, pz, rotY - 0.2, 0.9);
          if (cobwebCount < MAX_COBWEBS) {
            const [cx, cy, cz] = localToWorld(-0.18, 0.42, 0.26);
            placeStaticInstance(this.cobwebBatch, cobwebCount++, cx, cy, cz, rotY, 0.82, 0, 0.3);
          }
          this.addLightEmitter(px, py + 0.2, pz, '#ff7b1c', 2.4, 0.55, 1.3);
        }
      } else if (ent.prefabId === 'timber_arch' || ent.prefabId === 'timber_deck') {
        if (season === 'christmas') {
          const [b1x, b1y, b1z] = localToWorld(-0.23, 0.26, 0.23);
          const [b2x, b2y, b2z] = localToWorld(0.23, 0.26, 0.23);
          pushBulb(b1x, b1y, b1z, defaultPalette[eIdx % defaultPalette.length], eIdx, 0, 0.9);
          pushBulb(b2x, b2y, b2z, defaultPalette[(eIdx + 2) % defaultPalette.length], eIdx + 1, 1, 0.9);
        } else if (ent.prefabId === 'timber_arch' && cobwebCount < MAX_COBWEBS) {
          const [cx, cy, cz] = localToWorld(-0.15, 0.42, 0.22);
          placeStaticInstance(this.cobwebBatch, cobwebCount++, cx, cy, cz, rotY, 0.85, 0, 0.4);
        }
      }

      // -----------------------------------------------------------------------
      // 4. LANDMARKS, PIERS, BRIDGES, LANTERNS & ROCKS
      // -----------------------------------------------------------------------
      else if (ent.prefabId === 'lighthouse') {
        // Spiral 28 glowing bulbs up the lighthouse tower + gallery railing lights!
        const spiralPalette = season === 'christmas' ? CANDY_SPIRAL_PALETTE : HALLOWEEN_BULB_PALETTE;
        for (let k = 0; k < 28; k++) {
          const t = k / 27;
          const ly = 0.22 + t * 1.48;
          const r = 0.42 - t * 0.11;
          const ang = t * Math.PI * 5.5 + rotY;
          pushBulb(
            wx + Math.cos(ang) * r,
            baseY + ly,
            wz + Math.sin(ang) * r,
            spiralPalette[k % spiralPalette.length],
            eIdx + k * 0.3,
            k,
            1.15
          );
        }
        for (let k = 0; k < 8; k++) {
          const ang = (k / 8) * Math.PI * 2;
          pushBulb(
            wx + Math.cos(ang) * 0.38,
            baseY + 1.8,
            wz + Math.sin(ang) * 0.38,
            defaultPalette[k % defaultPalette.length],
            eIdx + k,
            k,
            1.1
          );
        }
        if (season === 'christmas') {
          if (wreathCount < MAX_WREATHS) {
            const [rx, ry, rz] = localToWorld(0, 0.55, 0.41);
            placeStaticInstance(this.wreathBatch, wreathCount++, rx, ry, rz, rotY, 1.25);
          }
          if (this.swayingStars.length < MAX_STARS) {
            this.swayingStars.push({
              baseX: wx,
              baseY: baseY + 2.48,
              baseZ: wz,
              rotY,
              scale: 1.4,
              bobPhase: eIdx,
              sway: { swayPhase: 0, heightMask: 0, cosR: 1, sinR: 0, scale: 1 },
            });
          }
          this.addLightEmitter(wx, baseY + 1.2, wz, '#ff5969', 4.2, 0.7, 1.8, 1.5);
        } else {
          const [px, py, pz] = localToWorld(0.28, 0.0, 0.48);
          placePumpkin(px, py, pz, rotY - 0.2, 1.2);
          this.addLightEmitter(wx, baseY + 1.85, wz, '#52f28a', 5.2, 0.85, 2.2, 2.0);
        }
      } else if (ent.prefabId === 'windmill' || ent.prefabId === 'gazebo') {
        const ringR = ent.prefabId === 'gazebo' ? 0.6 : 0.46;
        const ringY = ent.prefabId === 'gazebo' ? 0.72 : 1.18;
        for (let k = 0; k < 12; k++) {
          const ang = (k / 12) * Math.PI * 2;
          pushBulb(
            wx + Math.cos(ang) * ringR,
            baseY + ringY,
            wz + Math.sin(ang) * ringR,
            defaultPalette[(eIdx + k) % defaultPalette.length],
            eIdx + k * 0.5,
            k,
            1.08
          );
        }
        if (season === 'christmas' && wreathCount < MAX_WREATHS) {
          const [rx, ry, rz] = localToWorld(0, 0.55, ent.prefabId === 'gazebo' ? 0.58 : 0.47);
          placeStaticInstance(this.wreathBatch, wreathCount++, rx, ry, rz, rotY, 1.1);
        } else if (season === 'halloween') {
          const [px, py, pz] = localToWorld(0.32, 0.0, 0.56);
          placePumpkin(px, py, pz, rotY, 1.05);
          if (cobwebCount < MAX_COBWEBS) {
            const [cx, cy, cz] = localToWorld(-0.36, 0.68, 0.38);
            placeStaticInstance(this.cobwebBatch, cobwebCount++, cx, cy, cz, rotY, 1.05, 0, 0.3);
          }
        }
      } else if (ent.prefabId === 'wooden_pier' || ent.prefabId === 'wood_bridge') {
        const halfD = ent.prefabId === 'wooden_pier' ? 0.58 : 0.24;
        const halfW = ent.prefabId === 'wooden_pier' ? 0.28 : 0.24;
        const corners: ReadonlyArray<[number, number]> = [
          [-halfW, halfD],
          [halfW, halfD],
          [-halfW, -halfD],
          [halfW, -halfD],
        ];
        corners.forEach(([cx, cz], cIdx) => {
          const [bx, by, bz] = localToWorld(cx, 0.22, cz);
          pushBulb(bx, by, bz, defaultPalette[(eIdx + cIdx) % defaultPalette.length], eIdx + cIdx, cIdx, 0.95);
        });
        if (ent.prefabId === 'wooden_pier' && season === 'halloween') {
          const [px, py, pz] = localToWorld(0.2, 0.14, 0.56);
          placePumpkin(px, py, pz, rotY + Math.PI, 0.85);
        }
      } else if (ent.prefabId === 'lantern') {
        if (season === 'christmas' && wreathCount < MAX_WREATHS) {
          placeStaticInstance(this.wreathBatch, wreathCount++, wx, baseY + 0.42, wz + 0.06, 0, 0.62);
        } else if (season === 'halloween') {
          placePumpkin(wx + 0.16, baseY, wz + 0.1, eIdx, 0.78);
        }
      } else if (ent.prefabId === 'coastal_rock' && season === 'halloween' && !overWater && hSteps >= SEA_LEVEL_STEPS) {
        if (gravestoneCount < MAX_GRAVESTONES) {
          const [gx, gy, gz] = localToWorld(0.28, 0.0, 0.22);
          placeStaticInstance(
            this.gravestoneBatch,
            gravestoneCount++,
            gx,
            gy,
            gz,
            rotY + 0.25,
            0.95,
            0,
            (eIdx % 3 - 1) * 0.08
          );
          this.addLightEmitter(gx, gy + 0.2, gz, '#ff9e2c', 1.8, 0.38, 0.9);
        }
      }
    }

    // Upload initial matrices & hide unused slots
    for (let i = 0; i < MAX_BULBS; i++) {
      if (i < this.bulbs.length) {
        const b = this.bulbs[i];
        placeStaticInstance(this.bulbBatch, i, b.x, b.y, b.z, 0, b.scale);
        this.bulbBatch.setColorAt(i, b.baseColor);
      } else {
        this.bulbBatch.setMatrixAt(i, this.hiddenMat);
      }
    }
    this.bulbBatch.instanceMatrix.needsUpdate = true;
    if (this.bulbBatch.instanceColor) this.bulbBatch.instanceColor.needsUpdate = true;
    this.bulbBatch.visible = this.bulbs.length > 0;

    for (let i = 0; i < MAX_STARS; i++) {
      if (i < this.swayingStars.length) {
        const st = this.swayingStars[i];
        placeStaticInstance(this.starBatch, i, st.baseX, st.baseY, st.baseZ, st.rotY, st.scale);
      } else {
        this.starBatch.setMatrixAt(i, this.hiddenMat);
      }
    }
    this.starBatch.instanceMatrix.needsUpdate = true;
    this.starBatch.visible = this.swayingStars.length > 0;

    for (let i = 0; i < MAX_GHOSTS; i++) {
      if (i < this.swayingGhosts.length) {
        const gh = this.swayingGhosts[i];
        placeStaticInstance(this.ghostBatch, i, gh.baseX, gh.baseY, gh.baseZ, gh.rotY, gh.scale);
      } else {
        this.ghostBatch.setMatrixAt(i, this.hiddenMat);
      }
    }
    this.ghostBatch.instanceMatrix.needsUpdate = true;
    this.ghostBatch.visible = this.swayingGhosts.length > 0;

    const finalizeStaticBatch = (batch: THREE.InstancedMesh, count: number, max: number) => {
      for (let i = count; i < max; i++) {
        batch.setMatrixAt(i, this.hiddenMat);
      }
      batch.instanceMatrix.needsUpdate = true;
      batch.visible = count > 0;
    };

    finalizeStaticBatch(this.wreathBatch, wreathCount, MAX_WREATHS);
    finalizeStaticBatch(this.giftBatch, giftCount, MAX_GIFTS);
    finalizeStaticBatch(this.snowmanBatch, snowmanCount, MAX_SNOWMEN);
    finalizeStaticBatch(this.candyCaneBatch, candyCaneCount, MAX_CANDY_CANES);
    finalizeStaticBatch(this.roofSnowCottageBatch, roofSnowCottageCount, MAX_ROOF_SNOW_COTTAGE);
    finalizeStaticBatch(this.roofSnowModularBatch, roofSnowModularCount, MAX_ROOF_SNOW_MODULAR);
    finalizeStaticBatch(this.pumpkinBatch, pumpkinCount, MAX_PUMPKINS);
    finalizeStaticBatch(this.pumpkinGlowBatch, pumpkinCount, MAX_PUMPKINS);
    finalizeStaticBatch(this.cobwebBatch, cobwebCount, MAX_COBWEBS);
    finalizeStaticBatch(this.gravestoneBatch, gravestoneCount, MAX_GRAVESTONES);

    this.counts = {
      bulbs: this.bulbs.length,
      stars: this.swayingStars.length,
      wreaths: wreathCount,
      gifts: giftCount,
      snowmen: snowmanCount,
      candyCanes: candyCaneCount,
      roofSnow: roofSnowCottageCount + roofSnowModularCount,
      pumpkins: pumpkinCount,
      ghosts: this.swayingGhosts.length,
      cobwebs: cobwebCount,
      gravestones: gravestoneCount,
      lightEmitters: this.lightEmitters.length,
    };
  }

  private computeTreeSwayWorldOffset(
    sway: TreeSwayAnchor,
    elapsedSec: number,
    windStrength: number
  ): [number, number] {
    if (sway.heightMask <= 0) return [0, 0];
    const windAmp = Math.max(0.35, Math.min(2.4, windStrength));
    const dxLocal =
      Math.sin(elapsedSec * (1.25 + windAmp * 0.45) + sway.swayPhase) * sway.heightMask * (0.022 * windAmp);
    const dzLocal =
      Math.cos(elapsedSec * (1.0 + windAmp * 0.35) + sway.swayPhase) * sway.heightMask * (0.016 * windAmp);
    return [
      sway.scale * (dxLocal * sway.cosR + dzLocal * sway.sinR),
      sway.scale * (-dxLocal * sway.sinR + dzLocal * sway.cosR),
    ];
  }

  public update(elapsedSec: number, lanternGlowStrength: number, windStrength = 0.55): void {
    if (this.activeSeason === 'none') return;

    // 1. Chasing & twinkling bulbs + exact wind-sway sync for tree ornaments!
    if (this.bulbBatch.visible && this.bulbs.length > 0) {
      const nightBoost = 0.78 + lanternGlowStrength * 0.55;
      let anySway = false;
      for (let i = 0; i < this.bulbs.length; i++) {
        const b = this.bulbs[i];
        const chaseWave = 0.7 + 0.3 * Math.sin(elapsedSec * 3.6 - b.chaseIndex * 0.55 + b.phase * 0.35);
        this.colorScratch.copy(b.baseColor).multiplyScalar(chaseWave * nightBoost);
        this.bulbBatch.setColorAt(i, this.colorScratch);

        if (b.sway) {
          const [ox, oz] = this.computeTreeSwayWorldOffset(b.sway, elapsedSec, windStrength);
          this.dummy.position.set(b.x + ox, b.y, b.z + oz);
          this.dummy.rotation.set(0, 0, 0);
          this.dummy.scale.setScalar(b.scale * (0.92 + chaseWave * 0.14));
          this.dummy.updateMatrix();
          this.bulbBatch.setMatrixAt(i, this.dummy.matrix);
          anySway = true;
        }
      }
      if (this.bulbBatch.instanceColor) this.bulbBatch.instanceColor.needsUpdate = true;
      if (anySway) this.bulbBatch.instanceMatrix.needsUpdate = true;
    }

    // 2. Wind-synced rotating/shimmering star toppers
    if (this.starBatch.visible && this.swayingStars.length > 0) {
      this.starMat.color.setRGB(
        1.0,
        0.88 + lanternGlowStrength * 0.1,
        0.42 + lanternGlowStrength * 0.2
      );
      for (let i = 0; i < this.swayingStars.length; i++) {
        const st = this.swayingStars[i];
        const [ox, oz] = this.computeTreeSwayWorldOffset(st.sway, elapsedSec, windStrength);
        const pulse = 1.0 + Math.sin(elapsedSec * 3.2 + st.bobPhase) * 0.06;
        this.dummy.position.set(st.baseX + ox, st.baseY, st.baseZ + oz);
        this.dummy.rotation.set(0, st.rotY + Math.sin(elapsedSec * 1.4 + st.bobPhase) * 0.25, 0);
        this.dummy.scale.setScalar(st.scale * pulse);
        this.dummy.updateMatrix();
        this.starBatch.setMatrixAt(i, this.dummy.matrix);
      }
      this.starBatch.instanceMatrix.needsUpdate = true;
    }

    // 3. Swaying & bobbing hanging Halloween ghosts + flickering jack-o'-lantern grins
    if (this.ghostBatch.visible && this.swayingGhosts.length > 0) {
      for (let i = 0; i < this.swayingGhosts.length; i++) {
        const gh = this.swayingGhosts[i];
        const [ox, oz] = this.computeTreeSwayWorldOffset(gh.sway, elapsedSec, windStrength);
        const bobY = Math.sin(elapsedSec * 2.2 + gh.bobPhase) * 0.04;
        const swingZ = Math.sin(elapsedSec * 1.8 + gh.bobPhase) * 0.14;
        this.dummy.position.set(gh.baseX + ox, gh.baseY + bobY, gh.baseZ + oz);
        this.dummy.rotation.set(0, gh.rotY + Math.sin(elapsedSec * 0.9 + gh.bobPhase) * 0.35, swingZ);
        this.dummy.scale.setScalar(gh.scale);
        this.dummy.updateMatrix();
        this.ghostBatch.setMatrixAt(i, this.dummy.matrix);
      }
      this.ghostBatch.instanceMatrix.needsUpdate = true;
    }

    if (this.pumpkinGlowBatch.visible) {
      const flicker = 0.88 + 0.12 * Math.sin(elapsedSec * 7.5);
      const glowLevel = (0.48 + lanternGlowStrength * 0.7) * flicker;
      this.pumpkinGlowMat.color.setRGB(1.0 * glowLevel, 0.72 * glowLevel, 0.18 * glowLevel);
    }
  }

  public dispose(): void {
    for (const b of this.allBatches) {
      b.dispose();
    }
    this.bulbGeo.dispose();
    this.bulbMat.dispose();
    this.starMat.dispose();
    this.pumpkinGlowMat.dispose();
    this.ghostMat.dispose();
    this.cobwebMat.dispose();
  }
}
