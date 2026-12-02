import * as THREE from 'three';
import {
  analyzeIslandDwellingsAndPois,
  HabitableDwelling,
  IslandLivingCensus,
  isWalkableVillagerCell,
  MAX_ISLAND_VILLAGERS,
  VillagerPoiKind,
} from '../../core/life/DwellingAnalyzer';
import { PopulationLifecycleEngine } from '../../core/life/PopulationLifecycleEngine';
import { SeasonThemeId } from '../../core/seasons/SeasonalEventManager';
import {
  DEATH_FADE_DURATION_SEC,
  ELDERLY_HAIR_HEX,
  PersistentResident,
  PopulationStats,
  PREGNANCY_DURATION_SEC,
  ResidentGender,
  ResidentLifeStage,
  STAGE_MAX_AGE_SEC,
} from '../../core/life/ResidentTypes';
import { ChunkedWorld } from '../../core/world/ChunkedWorld';
import {
  BLOCK_WORLD_SIZE,
  cellToWorldX,
  cellToWorldZ,
  SEA_LEVEL_STEPS,
  stepsToWorldY,
  SurfaceMaterial,
  waterStepsToWorldY,
} from '../../core/world/types';
import { VoxelPrefabCatalog } from '../prefabs/VoxelPrefabBuilder';

export type VillagerLifeStage = ResidentLifeStage;
export { STAGE_MAX_AGE_SEC };

type VillagerActivity = 'walking' | 'interacting' | 'resting_indoors';

interface VillagerAgent {
  id: string;
  gender: ResidentGender;
  homeDwellingId: string;
  homeWx: number;
  homeWz: number;
  wx: number;
  wz: number;
  worldX: number;
  worldY: number;
  worldZ: number;
  yaw: number;
  targetYaw: number;
  tunicColorHex: string;
  hairColorHex: string;
  lifeStage: VillagerLifeStage;
  ageSec: number;
  isPregnant: boolean;
  pregnancyProgress: number;
  deathFadeProgress: number;
  carriedByAgentId: string | null;
  carryingBabyId: string | null;
  blinkTimerSec: number;
  blinkDurationSec: number;
  activity: VillagerActivity;
  activityKind: VillagerPoiKind | 'home';
  timerSec: number;
  tripsSinceHome: number;
  path: Array<{ wx: number; wz: number }>;
  pathIndex: number;
  walkPhase: number;
  limbSwingBlend: number;
  postureBlend: number; // Smoothly blends waist/limb interaction poses (bending at flora, peering at piers, waving, toddler sit-up)
  scaleVisibility: number; // 0 (indoors) .. 1 (outdoors)
}

// Anatomical segment lengths (local character units before baseFigureScale)
const THIGH_LEN = 0.056;
const SHIN_LEN = 0.052;
const FOOT_SOLE_H = 0.016;
const WAIST_Y = 0.028;
const NECK_Y = 0.086;
const SHOULDER_X = 0.044;
const SHOULDER_Y = 0.076;
const HIP_X = 0.018;
const UPPER_ARM_LEN = 0.046;
const FOREARM_LEN = 0.042;

function computeStandingWorldY(world: ChunkedWorld, wx: number, wz: number): number {
  const h = world.getHeight(wx, wz);
  const w = world.getWaterLevel(wx, wz);
  const baseEnt = world.getEntityAt(wx, wz, 0);
  const snapEnt = world.getEntityAt(wx & ~1, wz & ~1, 0);

  if (snapEnt && snapEnt.prefabId === 'timber_deck') {
    const steps = snapEnt.baseYSteps ?? Math.max(h, w);
    return stepsToWorldY(steps) + 0.125;
  }
  if (baseEnt && (baseEnt.prefabId === 'wood_bridge' || baseEnt.prefabId === 'wooden_pier')) {
    return (w > h ? waterStepsToWorldY(w) : stepsToWorldY(h)) + 0.12;
  }
  return stepsToWorldY(Math.max(SEA_LEVEL_STEPS, h));
}

function findCozyWalkPath(
  world: ChunkedWorld,
  startWx: number,
  startWz: number,
  goalWx: number,
  goalWz: number,
  maxExpanded = 220
): Array<{ wx: number; wz: number }> {
  if (startWx === goalWx && startWz === goalWz) return [];

  interface Node {
    wx: number;
    wz: number;
    g: number;
    f: number;
    parent: Node | null;
  }

  const keyOf = (x: number, z: number) => `${x},${z}`;
  const open: Node[] = [
    {
      wx: startWx,
      wz: startWz,
      g: 0,
      f: Math.hypot(goalWx - startWx, goalWz - startWz),
      parent: null,
    },
  ];
  const bestG = new Map<string, number>([[keyOf(startWx, startWz), 0]]);
  let closestNode: Node = open[0];
  let closestDist = open[0].f;
  let expanded = 0;

  const dirs: ReadonlyArray<[number, number, number]> = [
    [1, 0, 1.0],
    [-1, 0, 1.0],
    [0, 1, 1.0],
    [0, -1, 1.0],
    [1, 1, 1.414],
    [-1, 1, 1.414],
    [1, -1, 1.414],
    [-1, -1, 1.414],
  ];

  while (open.length > 0 && expanded < maxExpanded) {
    let bestIdx = 0;
    for (let i = 1; i < open.length; i++) {
      if (open[i].f < open[bestIdx].f) bestIdx = i;
    }
    const cur = open[bestIdx];
    open[bestIdx] = open[open.length - 1];
    open.pop();
    expanded++;

    const distToGoal = Math.hypot(goalWx - cur.wx, goalWz - cur.wz);
    if (distToGoal < closestDist) {
      closestDist = distToGoal;
      closestNode = cur;
    }
    if (distToGoal <= 1.1) {
      closestNode = cur;
      break;
    }

    const curH = world.getHeight(cur.wx, cur.wz);
    for (const [dx, dz, stepDist] of dirs) {
      const nx = cur.wx + dx;
      const nz = cur.wz + dz;
      if (!isWalkableVillagerCell(world, nx, nz)) continue;

      const nh = world.getHeight(nx, nz);
      const stepDelta = Math.abs(nh - curH);
      const hasBridge =
        world.getEntityAt(nx, nz, 0)?.prefabId === 'wood_bridge' ||
        world.getEntityAt(nx, nz, 0)?.prefabId === 'wooden_pier' ||
        world.getEntityAt(nx & ~1, nz & ~1, 0)?.prefabId === 'timber_deck';
      if (!hasBridge && stepDelta > 3) continue;

      const mat = world.getMaterial(nx, nz);
      const onPath = mat === SurfaceMaterial.CobblePath || mat === SurfaceMaterial.WoodDeck || hasBridge;
      const terrainWeight = onPath ? 0.36 : 1.0 + stepDelta * 0.25;
      const nextG = cur.g + stepDist * terrainWeight;

      const nKey = keyOf(nx, nz);
      if (nextG < (bestG.get(nKey) ?? Infinity)) {
        bestG.set(nKey, nextG);
        open.push({
          wx: nx,
          wz: nz,
          g: nextG,
          f: nextG + Math.hypot(goalWx - nx, goalWz - nz) * 0.55,
          parent: cur,
        });
      }
    }
  }

  const out: Array<{ wx: number; wz: number }> = [];
  let trace: Node | null = closestNode;
  while (trace && trace.parent) {
    out.push({ wx: trace.wx, wz: trace.wz });
    trace = trace.parent;
  }
  out.reverse();
  return out;
}

function buildPairedCheeksGeometry(): THREE.BufferGeometry {
  const left = new THREE.BoxGeometry(0.0085, 0.0052, 0.0022);
  left.translate(-0.0205, 0.0345, 0.0312);
  const right = new THREE.BoxGeometry(0.0085, 0.0052, 0.0022);
  right.translate(0.0205, 0.0345, 0.0312);

  const lPos = left.attributes.position.array as Float32Array;
  const rPos = right.attributes.position.array as Float32Array;
  const lNorm = left.attributes.normal.array as Float32Array;
  const rNorm = right.attributes.normal.array as Float32Array;
  const lIdx = left.index!.array;
  const rIdx = right.index!.array;

  const pos = new Float32Array(lPos.length + rPos.length);
  pos.set(lPos, 0);
  pos.set(rPos, lPos.length);

  const norm = new Float32Array(lNorm.length + rNorm.length);
  norm.set(lNorm, 0);
  norm.set(rNorm, lNorm.length);

  const vertOffset = lPos.length / 3;
  const indices = new Uint16Array(lIdx.length + rIdx.length);
  indices.set(lIdx, 0);
  for (let i = 0; i < rIdx.length; i++) {
    indices[lIdx.length + i] = rIdx[i] + vertOffset;
  }

  left.dispose();
  right.dispose();

  const merged = new THREE.BufferGeometry();
  merged.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  merged.setAttribute('normal', new THREE.BufferAttribute(norm, 3));
  merged.setIndex(new THREE.BufferAttribute(indices, 1));
  return merged;
}

function stageMetrics(stage: VillagerLifeStage): {
  bodyScale: number;
  headScale: number;
  walkSpeed: number;
  phaseRate: number;
} {
  switch (stage) {
    case 'baby':
      return { bodyScale: 0.44, headScale: 1.32, walkSpeed: 0, phaseRate: 0 };
    case 'toddler':
      return { bodyScale: 0.56, headScale: 1.24, walkSpeed: 0.34, phaseRate: 7.4 };
    case 'child':
      return { bodyScale: 0.72, headScale: 1.14, walkSpeed: 0.9, phaseRate: 12.0 };
    case 'adult':
      return { bodyScale: 1.0, headScale: 1.0, walkSpeed: 0.68, phaseRate: 8.8 };
    case 'elderly':
    case 'dead':
      return { bodyScale: 0.92, headScale: 1.02, walkSpeed: 0.44, phaseRate: 6.0 };
  }
}

export class VillagerSystem {
  public readonly group = new THREE.Group();
  public onResidentsChanged?: () => void;

  // 15-Bone Hierarchical Skeleton + Hair (Short/Long) + Pregnancy Belly + Floating Spirit + Elderly Cane + Face
  private readonly pelvisBatch: THREE.InstancedMesh;
  private readonly chestBatch: THREE.InstancedMesh;
  private readonly bellyBatch: THREE.InstancedMesh;
  private readonly headBatch: THREE.InstancedMesh;
  private readonly hairBatch: THREE.InstancedMesh;
  private readonly femaleHairBatch: THREE.InstancedMesh;
  private readonly santaHatBatch: THREE.InstancedMesh;
  private readonly witchHatBatch: THREE.InstancedMesh;
  private readonly pumpkinHatBatch: THREE.InstancedMesh;
  private readonly spiritBatch: THREE.InstancedMesh;

  private readonly leftEyeBatch: THREE.InstancedMesh;
  private readonly rightEyeBatch: THREE.InstancedMesh;
  private readonly mouthBatch: THREE.InstancedMesh;
  private readonly cheeksBatch: THREE.InstancedMesh;
  private readonly caneBatch: THREE.InstancedMesh;

  private readonly leftThighBatch: THREE.InstancedMesh;
  private readonly leftShinBatch: THREE.InstancedMesh;
  private readonly leftFootBatch: THREE.InstancedMesh;

  private readonly rightThighBatch: THREE.InstancedMesh;
  private readonly rightShinBatch: THREE.InstancedMesh;
  private readonly rightFootBatch: THREE.InstancedMesh;

  private readonly leftUpperArmBatch: THREE.InstancedMesh;
  private readonly leftForearmBatch: THREE.InstancedMesh;
  private readonly leftHandBatch: THREE.InstancedMesh;

  private readonly rightUpperArmBatch: THREE.InstancedMesh;
  private readonly rightForearmBatch: THREE.InstancedMesh;
  private readonly rightHandBatch: THREE.InstancedMesh;

  private readonly allBatches: THREE.InstancedMesh[];
  private readonly tunicTintedBatches: THREE.InstancedMesh[];

  // Dedicated crisp facial geometries & materials (disposed on teardown)
  private readonly eyeGeo: THREE.BufferGeometry;
  private readonly mouthGeo: THREE.BufferGeometry;
  private readonly cheeksGeo: THREE.BufferGeometry;
  private readonly eyeMaterial: THREE.MeshStandardMaterial;
  private readonly mouthMaterial: THREE.MeshStandardMaterial;
  private readonly cheeksMaterial: THREE.MeshStandardMaterial;
  private readonly spiritMaterial: THREE.MeshBasicMaterial;

  private readonly lifecycle = new PopulationLifecycleEngine();
  private readonly agents: VillagerAgent[] = [];
  private activeSeason: SeasonThemeId = 'none';
  private census: IslandLivingCensus = {
    dwellings: [],
    totalVillagerCapacity: 0,
    pointsOfInterest: [],
  };

  // Pre-allocated forward-kinematics scratch matrices (zero per-frame heap allocations!)
  private readonly pelvisMat = new THREE.Matrix4();
  private readonly chestMat = new THREE.Matrix4();
  private readonly headMat = new THREE.Matrix4();
  private readonly jointMatA = new THREE.Matrix4();
  private readonly jointMatB = new THREE.Matrix4();
  private readonly jointMatC = new THREE.Matrix4();
  private readonly localScratch = new THREE.Matrix4();
  private readonly hiddenMatrix = new THREE.Matrix4();
  private readonly cachedChestMats: THREE.Matrix4[];
  private readonly posVec = new THREE.Vector3();
  private readonly scaleVec = new THREE.Vector3();
  private readonly euler = new THREE.Euler();
  private readonly quat = new THREE.Quaternion();
  private readonly colorScratch = new THREE.Color();
  private agentCounter = 1;
  private colorsDirty = true;

  constructor(catalog: VoxelPrefabCatalog, sharedMaterial: THREE.Material) {
    const makeBatch = (geoKey: string): THREE.InstancedMesh => {
      const geo = catalog.getGeometry(geoKey)!;
      const batch = new THREE.InstancedMesh(geo, sharedMaterial, MAX_ISLAND_VILLAGERS);
      batch.castShadow = true;
      batch.receiveShadow = true;
      batch.frustumCulled = false;
      return batch;
    };

    this.eyeGeo = new THREE.BoxGeometry(0.0085, 0.0095, 0.0028);
    this.mouthGeo = new THREE.BoxGeometry(0.014, 0.0044, 0.0028);
    this.cheeksGeo = buildPairedCheeksGeometry();

    this.eyeMaterial = new THREE.MeshStandardMaterial({
      color: '#231916',
      roughness: 0.72,
      metalness: 0.0,
    });
    this.mouthMaterial = new THREE.MeshStandardMaterial({
      color: '#8e3d35',
      roughness: 0.85,
      metalness: 0.0,
    });
    this.cheeksMaterial = new THREE.MeshStandardMaterial({
      color: '#ec8b85',
      roughness: 0.92,
      metalness: 0.0,
    });
    this.spiritMaterial = new THREE.MeshBasicMaterial({
      color: '#d9f1ff',
      transparent: true,
      opacity: 0.78,
      depthWrite: false,
    });

    const makeFaceBatch = (geo: THREE.BufferGeometry, mat: THREE.Material): THREE.InstancedMesh => {
      const batch = new THREE.InstancedMesh(geo, mat, MAX_ISLAND_VILLAGERS);
      batch.castShadow = false;
      batch.receiveShadow = false;
      batch.frustumCulled = false;
      return batch;
    };

    this.pelvisBatch = makeBatch('villager_pelvis');
    this.chestBatch = makeBatch('villager_chest');
    this.bellyBatch = makeBatch('villager_belly');
    this.headBatch = makeBatch('villager_head');
    this.hairBatch = makeBatch('villager_hair');
    this.femaleHairBatch = makeBatch('villager_hair_long');
    this.santaHatBatch = makeBatch('villager_hat_santa');
    this.witchHatBatch = makeBatch('villager_hat_witch');
    this.pumpkinHatBatch = makeBatch('villager_hat_pumpkin');
    this.spiritBatch = makeFaceBatch(catalog.getGeometry('villager_spirit')!, this.spiritMaterial);
    this.caneBatch = makeBatch('villager_cane');

    this.leftEyeBatch = makeFaceBatch(this.eyeGeo, this.eyeMaterial);
    this.rightEyeBatch = makeFaceBatch(this.eyeGeo, this.eyeMaterial);
    this.mouthBatch = makeFaceBatch(this.mouthGeo, this.mouthMaterial);
    this.cheeksBatch = makeFaceBatch(this.cheeksGeo, this.cheeksMaterial);

    this.leftThighBatch = makeBatch('villager_thigh');
    this.leftShinBatch = makeBatch('villager_shin');
    this.leftFootBatch = makeBatch('villager_foot');

    this.rightThighBatch = makeBatch('villager_thigh');
    this.rightShinBatch = makeBatch('villager_shin');
    this.rightFootBatch = makeBatch('villager_foot');

    this.leftUpperArmBatch = makeBatch('villager_upper_arm');
    this.leftForearmBatch = makeBatch('villager_forearm');
    this.leftHandBatch = makeBatch('villager_hand');

    this.rightUpperArmBatch = makeBatch('villager_upper_arm');
    this.rightForearmBatch = makeBatch('villager_forearm');
    this.rightHandBatch = makeBatch('villager_hand');

    this.allBatches = [
      this.pelvisBatch,
      this.chestBatch,
      this.bellyBatch,
      this.headBatch,
      this.hairBatch,
      this.femaleHairBatch,
      this.santaHatBatch,
      this.witchHatBatch,
      this.pumpkinHatBatch,
      this.spiritBatch,
      this.leftEyeBatch,
      this.rightEyeBatch,
      this.mouthBatch,
      this.cheeksBatch,
      this.caneBatch,
      this.leftThighBatch,
      this.leftShinBatch,
      this.leftFootBatch,
      this.rightThighBatch,
      this.rightShinBatch,
      this.rightFootBatch,
      this.leftUpperArmBatch,
      this.leftForearmBatch,
      this.leftHandBatch,
      this.rightUpperArmBatch,
      this.rightForearmBatch,
      this.rightHandBatch,
    ];

    this.tunicTintedBatches = [
      this.pelvisBatch,
      this.chestBatch,
      this.bellyBatch,
      this.leftUpperArmBatch,
      this.leftForearmBatch,
      this.rightUpperArmBatch,
      this.rightForearmBatch,
    ];

    this.cachedChestMats = Array.from({ length: MAX_ISLAND_VILLAGERS }, () => new THREE.Matrix4());
    this.posVec.set(0, -25, 0);
    this.quat.identity();
    this.scaleVec.setScalar(0.0001);
    this.hiddenMatrix.compose(this.posVec, this.quat, this.scaleVec);

    this.colorScratch.set('#ffffff');
    for (const batch of [...this.tunicTintedBatches, this.hairBatch, this.femaleHairBatch]) {
      for (let i = 0; i < MAX_ISLAND_VILLAGERS; i++) {
        batch.setColorAt(i, this.colorScratch);
      }
      if (batch.instanceColor) batch.instanceColor.needsUpdate = true;
    }

    this.group.add(...this.allBatches);
  }

  public getVillagerCount(): number {
    return this.agents.filter((a) => a.lifeStage !== 'dead').length;
  }

  public getLifeStageCounts(): Record<VillagerLifeStage, number> {
    return this.lifecycle.getStats(this.census.totalVillagerCapacity).byStage;
  }

  public getPopulationStats(): PopulationStats {
    return this.lifecycle.getStats(this.census.totalVillagerCapacity);
  }

  public exportResidents(): PersistentResident[] {
    return this.lifecycle.exportResidents();
  }

  public getParentBabyLinks(): Array<{ parentId: string; babyId: string }> {
    const links: Array<{ parentId: string; babyId: string }> = [];
    for (const ag of this.agents) {
      if (ag.lifeStage === 'baby' && ag.carriedByAgentId) {
        links.push({ parentId: ag.carriedByAgentId, babyId: ag.id });
      }
    }
    return links;
  }

  public getCensus(): IslandLivingCensus {
    return this.census;
  }

  public setActiveSeason(season: SeasonThemeId): void {
    this.activeSeason = season;
    if (season === 'none') {
      for (let i = 0; i < MAX_ISLAND_VILLAGERS; i++) {
        this.santaHatBatch.setMatrixAt(i, this.hiddenMatrix);
        this.witchHatBatch.setMatrixAt(i, this.hiddenMatrix);
        this.pumpkinHatBatch.setMatrixAt(i, this.hiddenMatrix);
      }
      this.santaHatBatch.instanceMatrix.needsUpdate = true;
      this.witchHatBatch.instanceMatrix.needsUpdate = true;
      this.pumpkinHatBatch.instanceMatrix.needsUpdate = true;
    }
  }

  public getActiveSeason(): SeasonThemeId {
    return this.activeSeason;
  }

  private syncInstanceColors(): void {
    for (let i = 0; i < this.agents.length; i++) {
      const ag = this.agents[i];
      this.colorScratch.set(ag.tunicColorHex);
      for (const batch of this.tunicTintedBatches) {
        batch.setColorAt(i, this.colorScratch);
      }
      this.colorScratch.set(
        ag.lifeStage === 'elderly' || ag.lifeStage === 'dead' ? ELDERLY_HAIR_HEX : ag.hairColorHex
      );
      this.hairBatch.setColorAt(i, this.colorScratch);
      this.femaleHairBatch.setColorAt(i, this.colorScratch);
    }
    for (const batch of [...this.tunicTintedBatches, this.hairBatch, this.femaleHairBatch]) {
      if (batch.instanceColor) batch.instanceColor.needsUpdate = true;
    }
    this.colorsDirty = false;
  }

  private rebuildAgentsFromLifecycle(world: ChunkedWorld): void {
    const dwellingById = new Map<string, HabitableDwelling>();
    for (const d of this.census.dwellings) {
      dwellingById.set(d.id, d);
    }
    const existingById = new Map<string, VillagerAgent>();
    for (const ag of this.agents) {
      existingById.set(ag.id, ag);
    }

    const residents = this.lifecycle.getResidents();
    const carriedByMap = new Map<string, string>();
    for (const r of residents) {
      if (r.lifeStage === 'baby' && r.carriedById) {
        carriedByMap.set(r.carriedById, r.id);
      }
    }

    const nextAgents: VillagerAgent[] = [];
    for (let k = 0; k < residents.length; k++) {
      const r = residents[k];
      const dwelling = dwellingById.get(r.homeDwellingId) ?? this.census.dwellings[0];
      if (!dwelling) continue;

      const prev = existingById.get(r.id);
      if (prev) {
        const wasBaby = prev.lifeStage === 'baby';
        const prevParent = prev.carriedByAgentId ? existingById.get(prev.carriedByAgentId) : undefined;
        prev.gender = r.gender;
        prev.homeDwellingId = r.homeDwellingId;
        prev.homeWx = dwelling.spawnWx;
        prev.homeWz = dwelling.spawnWz;
        prev.lifeStage = r.lifeStage;
        prev.ageSec = r.ageSec;
        prev.tunicColorHex = r.tunicColorHex;
        prev.hairColorHex = r.hairColorHex;
        prev.isPregnant = r.isPregnant;
        prev.pregnancyProgress = r.isPregnant
          ? Math.max(0, Math.min(1, r.pregnancySec / PREGNANCY_DURATION_SEC))
          : 0;
        prev.deathFadeProgress =
          r.lifeStage === 'dead'
            ? Math.max(0, Math.min(1, (r.deathFadeSec ?? 0) / DEATH_FADE_DURATION_SEC))
            : 0;
        prev.carriedByAgentId = r.carriedById;
        prev.carryingBabyId = carriedByMap.get(r.id) ?? null;

        // If baby just graduated to toddler, place safely at parent's feet
        if (wasBaby && r.lifeStage === 'toddler' && prevParent) {
          prev.wx = prevParent.wx;
          prev.wz = prevParent.wz;
          prev.worldX = prevParent.worldX;
          prev.worldZ = prevParent.worldZ;
          prev.worldY = prevParent.worldY;
          prev.yaw = prevParent.yaw;
          prev.targetYaw = prevParent.yaw;
          prev.activity = 'interacting';
          prev.timerSec = 1.6;
          prev.path = [];
        } else if (r.lifeStage !== 'baby' && !isWalkableVillagerCell(world, prev.wx, prev.wz)) {
          prev.wx = prev.homeWx;
          prev.wz = prev.homeWz;
          prev.worldX = cellToWorldX(prev.wx) + BLOCK_WORLD_SIZE * 0.5;
          prev.worldZ = cellToWorldZ(prev.wz) + BLOCK_WORLD_SIZE * 0.5;
          prev.worldY = computeStandingWorldY(world, prev.wx, prev.wz);
          prev.path = [];
        }
        nextAgents.push(prev);
      } else {
        const idx = this.agentCounter++;
        const motherAgent = r.carriedById ? existingById.get(r.carriedById) : undefined;
        const wx = motherAgent ? motherAgent.wx : dwelling.spawnWx;
        const wz = motherAgent ? motherAgent.wz : dwelling.spawnWz;
        const worldX = motherAgent
          ? motherAgent.worldX
          : cellToWorldX(wx) + BLOCK_WORLD_SIZE * 0.5 + (k % 2 === 0 ? 0.08 : -0.08);
        const worldZ = motherAgent ? motherAgent.worldZ : cellToWorldZ(wz) + BLOCK_WORLD_SIZE * 0.5;
        const worldY = motherAgent ? motherAgent.worldY : computeStandingWorldY(world, wx, wz);

        nextAgents.push({
          id: r.id,
          gender: r.gender,
          homeDwellingId: r.homeDwellingId,
          homeWx: dwelling.spawnWx,
          homeWz: dwelling.spawnWz,
          wx,
          wz,
          worldX,
          worldY,
          worldZ,
          yaw: dwelling.doorYawRad,
          targetYaw: dwelling.doorYawRad,
          tunicColorHex: r.tunicColorHex,
          hairColorHex: r.hairColorHex,
          lifeStage: r.lifeStage,
          ageSec: r.ageSec,
          isPregnant: r.isPregnant,
          pregnancyProgress: r.isPregnant
            ? Math.max(0, Math.min(1, r.pregnancySec / PREGNANCY_DURATION_SEC))
            : 0,
          deathFadeProgress:
            r.lifeStage === 'dead'
              ? Math.max(0, Math.min(1, (r.deathFadeSec ?? 0) / DEATH_FADE_DURATION_SEC))
              : 0,
          carriedByAgentId: r.carriedById,
          carryingBabyId: carriedByMap.get(r.id) ?? null,
          blinkTimerSec: 1.2 + ((idx * 17) % 30) * 0.12,
          blinkDurationSec: 0,
          activity: 'interacting',
          activityKind: 'home',
          timerSec: 0.15 + (k % 3) * 0.35,
          tripsSinceHome: 0,
          path: [],
          pathIndex: 0,
          walkPhase: idx * 1.3,
          limbSwingBlend: 0,
          postureBlend: 0,
          scaleVisibility: 1.0,
        });
      }
    }

    this.agents.length = 0;
    this.agents.push(...nextAgents);
    this.syncInstanceColors();
    this.hideUnusedInstances(this.agents.length);
  }

  public hydrateFromWorld(
    world: ChunkedWorld,
    savedResidents?: ReadonlyArray<PersistentResident>,
    enabled = true
  ): void {
    if (!enabled) {
      this.agents.length = 0;
      this.census = { dwellings: [], totalVillagerCapacity: 0, pointsOfInterest: [] };
      this.lifecycle.hydrate([], []);
      this.hideUnusedInstances(0);
      return;
    }

    this.census = analyzeIslandDwellingsAndPois(world);
    this.agents.length = 0;
    this.lifecycle.hydrate(savedResidents, this.census.dwellings);
    this.rebuildAgentsFromLifecycle(world);
  }

  public syncFromWorld(world: ChunkedWorld, enabled = true): void {
    if (!enabled) {
      this.agents.length = 0;
      this.census = { dwellings: [], totalVillagerCapacity: 0, pointsOfInterest: [] };
      this.hideUnusedInstances(0);
      return;
    }

    this.census = analyzeIslandDwellingsAndPois(world);
    const shouldBootstrap = this.lifecycle.getResidents().length === 0;
    this.lifecycle.syncDwellings(this.census.dwellings, shouldBootstrap);
    this.rebuildAgentsFromLifecycle(world);
  }

  private hideUnusedInstances(activeCount: number): void {
    for (let i = activeCount; i < MAX_ISLAND_VILLAGERS; i++) {
      for (const b of this.allBatches) {
        b.setMatrixAt(i, this.hiddenMatrix);
      }
    }
    for (const b of this.allBatches) {
      b.instanceMatrix.needsUpdate = true;
    }
  }

  private advanceLifeCycle(dt: number, world: ChunkedWorld): void {
    const events = this.lifecycle.step(dt, this.census.dwellings);

    // Always sync live progress timers (pregnancyProgress, deathFadeProgress, ageSec)
    if (events.dirty) {
      this.rebuildAgentsFromLifecycle(world);
      this.onResidentsChanged?.();
      return;
    }

    const residents = this.lifecycle.getResidents();
    for (let i = 0; i < this.agents.length && i < residents.length; i++) {
      const ag = this.agents[i];
      const r = residents[i];
      if (ag.id !== r.id) continue;
      ag.ageSec = r.ageSec;
      ag.isPregnant = r.isPregnant;
      ag.pregnancyProgress = r.isPregnant
        ? Math.max(0, Math.min(1, r.pregnancySec / PREGNANCY_DURATION_SEC))
        : 0;
      ag.deathFadeProgress =
        r.lifeStage === 'dead'
          ? Math.max(0, Math.min(1, (r.deathFadeSec ?? 0) / DEATH_FADE_DURATION_SEC))
          : 0;
    }
  }

  private chooseNextDestination(ag: VillagerAgent, world: ChunkedWorld, isEvening: boolean): void {
    if (ag.tripsSinceHome >= 3) {
      ag.tripsSinceHome = 0;
      const homePath = findCozyWalkPath(world, ag.wx, ag.wz, ag.homeWx, ag.homeWz);
      if (homePath.length > 0) {
        ag.path = homePath;
        ag.pathIndex = 0;
        ag.activity = 'walking';
        ag.activityKind = 'home';
        return;
      }
      ag.activity = 'resting_indoors';
      ag.timerSec = 5.5 + Math.random() * 3.5;
      return;
    }

    ag.tripsSinceHome++;
    const pois = this.census.pointsOfInterest;

    // Crawling toddlers prefer shorter, cozy excursions close to home or nearby flowers!
    if (ag.lifeStage === 'toddler') {
      for (let attempt = 0; attempt < 10; attempt++) {
        const rx = ag.homeWx + Math.round((Math.random() - 0.5) * 12);
        const rz = ag.homeWz + Math.round((Math.random() - 0.5) * 12);
        if (isWalkableVillagerCell(world, rx, rz)) {
          const path = findCozyWalkPath(world, ag.wx, ag.wz, rx, rz, 120);
          if (path.length > 0) {
            ag.path = path;
            ag.pathIndex = 0;
            ag.activity = 'walking';
            ag.activityKind = 'flora';
            return;
          }
        }
      }
      ag.activity = 'interacting';
      ag.timerSec = 3.2 + Math.random() * 2.5;
      return;
    }

    if (pois.length > 0 && Math.random() < 0.76) {
      let chosen = pois[Math.floor(Math.random() * pois.length)];
      if (isEvening) {
        const socialPois = pois.filter((p) => p.kind === 'social');
        if (socialPois.length > 0 && Math.random() < 0.65) {
          chosen = socialPois[Math.floor(Math.random() * socialPois.length)];
        }
      }
      const path = findCozyWalkPath(world, ag.wx, ag.wz, chosen.wx, chosen.wz);
      if (path.length > 0) {
        ag.path = path;
        ag.pathIndex = 0;
        ag.activity = 'walking';
        ag.activityKind = chosen.kind;
        ag.targetYaw = Math.atan2(chosen.lookAtWx - chosen.wx, chosen.lookAtWz - chosen.wz);
        return;
      }
    }

    const wanderRange = ag.lifeStage === 'elderly' ? 16 : 24;
    for (let attempt = 0; attempt < 10; attempt++) {
      const rx = ag.wx + Math.round((Math.random() - 0.5) * wanderRange);
      const rz = ag.wz + Math.round((Math.random() - 0.5) * wanderRange);
      if (isWalkableVillagerCell(world, rx, rz)) {
        const path = findCozyWalkPath(world, ag.wx, ag.wz, rx, rz);
        if (path.length > 0) {
          ag.path = path;
          ag.pathIndex = 0;
          ag.activity = 'walking';
          ag.activityKind = 'path';
          return;
        }
      }
    }

    ag.activity = 'interacting';
    ag.timerSec = 3.5 + Math.random() * 3.5;
  }

  private deriveChildMatrix(
    parent: THREE.Matrix4,
    out: THREE.Matrix4,
    lx: number,
    ly: number,
    lz: number,
    rx: number,
    ry: number,
    rz: number,
    sx = 1,
    sy = 1,
    sz = 1
  ): void {
    this.posVec.set(lx, ly, lz);
    this.euler.set(rx, ry, rz, 'YXZ');
    this.quat.setFromEuler(this.euler);
    this.scaleVec.set(sx, sy, sz);
    this.localScratch.compose(this.posVec, this.quat, this.scaleVec);
    out.multiplyMatrices(parent, this.localScratch);
  }

  private updateAnimatedFace(
    i: number,
    ag: VillagerAgent,
    headMat: THREE.Matrix4,
    dt: number,
    elapsedSeconds: number,
    chattingWithNeighbor: boolean
  ): void {
    // 1. Natural blinking timer
    if (ag.blinkDurationSec > 0) {
      ag.blinkDurationSec = Math.max(0, ag.blinkDurationSec - dt);
    } else {
      ag.blinkTimerSec -= dt;
      if (ag.blinkTimerSec <= 0) {
        ag.blinkDurationSec = ag.lifeStage === 'elderly' ? 0.18 : 0.14;
        ag.blinkTimerSec = 2.4 + Math.random() * 3.0;
      }
    }

    let eyeScaleY = 1.0;
    if (ag.blinkDurationSec > 0) {
      const total = ag.lifeStage === 'elderly' ? 0.18 : 0.14;
      const phase = Math.sin((ag.blinkDurationSec / total) * Math.PI);
      eyeScaleY = 1.0 - phase * 0.88;
    }
    const eyeSizeScale = ag.lifeStage === 'baby' ? 1.18 : ag.lifeStage === 'toddler' ? 1.12 : 1.0;

    // 2. Subtle animated gaze (looks around gently, glances down at flowers, or focuses on neighbor)
    let gazeX = Math.sin(elapsedSeconds * 1.15 + i * 2.3) * 0.0022;
    let gazeY = Math.cos(elapsedSeconds * 0.85 + i * 1.7) * 0.0012;
    if (chattingWithNeighbor) {
      gazeX *= 0.25;
      gazeY = 0.001;
    } else if (ag.activity === 'interacting' && ag.activityKind === 'flora') {
      gazeY = -0.0024;
    }

    this.deriveChildMatrix(
      headMat,
      this.jointMatB,
      -0.0125 + gazeX,
      0.0445 + gazeY,
      0.0316,
      0,
      0,
      0,
      eyeSizeScale,
      eyeScaleY * eyeSizeScale,
      1
    );
    this.leftEyeBatch.setMatrixAt(i, this.jointMatB);

    this.deriveChildMatrix(
      headMat,
      this.jointMatB,
      0.0125 + gazeX,
      0.0445 + gazeY,
      0.0316,
      0,
      0,
      0,
      eyeSizeScale,
      eyeScaleY * eyeSizeScale,
      1
    );
    this.rightEyeBatch.setMatrixAt(i, this.jointMatB);

    // 3. Expressive animated mouth (smiling, chatting/talking, baby cooing, wonder at flora/water)
    let mouthScaleX = 0.95;
    let mouthScaleY = 0.72;
    let mouthY = 0.028;

    if (ag.lifeStage === 'baby') {
      const coo = Math.max(0, Math.sin(elapsedSeconds * 4.8 + i * 1.9));
      mouthScaleX = 0.58 + coo * 0.25;
      mouthScaleY = 0.7 + coo * 1.05;
    } else if (chattingWithNeighbor) {
      const talk = 0.5 + 0.5 * Math.sin(elapsedSeconds * 10.5 + i * 2.1);
      mouthScaleX = 0.95 + talk * 0.25;
      mouthScaleY = 0.65 + talk * 1.25;
      mouthY = 0.0275 - talk * 0.001;
    } else if (ag.lifeStage === 'child' || ag.lifeStage === 'toddler') {
      const giggle = Math.max(0, Math.sin(elapsedSeconds * 3.2 + i * 1.4));
      mouthScaleX = 1.05 + giggle * 0.18;
      mouthScaleY = 0.8 + giggle * 0.55;
    } else if (ag.activity === 'interacting' && (ag.activityKind === 'flora' || ag.activityKind === 'pond' || ag.activityKind === 'pier')) {
      mouthScaleX = 0.85;
      mouthScaleY = 1.15;
    }

    this.deriveChildMatrix(
      headMat,
      this.jointMatB,
      0,
      mouthY,
      0.0316,
      0,
      0,
      0,
      mouthScaleX,
      mouthScaleY,
      1
    );
    this.mouthBatch.setMatrixAt(i, this.jointMatB);

    // 4. Soft rosy cheeks (brighter/rounder on babies, toddlers & kids)
    const cheekScale =
      ag.lifeStage === 'baby'
        ? 1.22
        : ag.lifeStage === 'toddler'
        ? 1.15
        : ag.lifeStage === 'child'
        ? 1.05
        : 0.78;
    this.deriveChildMatrix(headMat, this.jointMatB, 0, 0, 0, 0, 0, 0, cheekScale, cheekScale, 1);
    this.cheeksBatch.setMatrixAt(i, this.jointMatB);
  }

  public update(dt: number, elapsedSeconds: number, world: ChunkedWorld | null, timeOfDay: number): void {
    if (!world || this.agents.length === 0) return;

    this.advanceLifeCycle(dt, world);
    if (this.colorsDirty) {
      this.syncInstanceColors();
    }

    // Dusk -> Night -> Dawn spans roughly 0.45 .. 0.90 in the 6-stage circular cycle
    const isEvening = timeOfDay >= 0.45 && timeOfDay <= 0.9;
    const baseFigureScale = 1.35;

    const indexById = new Map<string, number>();
    for (let i = 0; i < this.agents.length; i++) {
      indexById.set(this.agents[i].id, i);
    }

    // -------------------------------------------------------------------------
    // PASS 1: Update & Pose all independent agents (toddler, kid, adult, elderly)
    // -------------------------------------------------------------------------
    for (let i = 0; i < this.agents.length; i++) {
      const ag = this.agents[i];
      if (ag.lifeStage === 'baby') continue;

      const metrics = stageMetrics(ag.lifeStage);
      let chattingWithNeighbor = false;
      const isDead = ag.lifeStage === 'dead';

      if (isDead) {
        // Elder peacefully fades out while a subtle luminous floating spirit rises above
        ag.scaleVisibility = Math.max(0.001, 1.0 - ag.deathFadeProgress * 1.15);
        ag.limbSwingBlend = Math.max(0, ag.limbSwingBlend - dt * 6);
        ag.postureBlend = Math.max(0, ag.postureBlend - dt * 5);
      } else if (ag.activity === 'resting_indoors') {
        ag.scaleVisibility = Math.max(0.001, ag.scaleVisibility - dt * 2.8);
        ag.limbSwingBlend = Math.max(0, ag.limbSwingBlend - dt * 6);
        ag.postureBlend = Math.max(0, ag.postureBlend - dt * 5);
        ag.timerSec -= dt;
        if (ag.timerSec <= 0) {
          ag.activity = 'interacting';
          ag.timerSec = 1.0;
        }
      } else {
        ag.scaleVisibility = Math.min(1.0, ag.scaleVisibility + dt * 2.8);

        if (ag.activity === 'walking') {
          ag.postureBlend = Math.max(0, ag.postureBlend - dt * 5);
          if (ag.pathIndex >= ag.path.length) {
            if (ag.activityKind === 'home') {
              ag.activity = 'resting_indoors';
              ag.timerSec = 5.5 + Math.random() * 3.5;
            } else {
              ag.activity = 'interacting';
              ag.timerSec = 4.2 + Math.random() * 4.5;
            }
          } else {
            const wp = ag.path[ag.pathIndex];
            const tx = cellToWorldX(wp.wx) + BLOCK_WORLD_SIZE * 0.5;
            const tz = cellToWorldZ(wp.wz) + BLOCK_WORLD_SIZE * 0.5;
            const ty = computeStandingWorldY(world, wp.wx, wp.wz);

            const dx = tx - ag.worldX;
            const dz = tz - ag.worldZ;
            const dist = Math.hypot(dx, dz);
            const speed = ag.isPregnant ? metrics.walkSpeed * 0.82 : metrics.walkSpeed;

            if (dist <= speed * dt + 0.02) {
              ag.worldX = tx;
              ag.worldZ = tz;
              ag.worldY = ty;
              ag.wx = wp.wx;
              ag.wz = wp.wz;
              ag.pathIndex++;
            } else {
              ag.worldX += (dx / dist) * speed * dt;
              ag.worldZ += (dz / dist) * speed * dt;
              ag.worldY += (ty - ag.worldY) * Math.min(1, dt * 10);
              ag.targetYaw = Math.atan2(dx, dz);
            }

            ag.walkPhase += dt * metrics.phaseRate;
            ag.limbSwingBlend = Math.min(1, ag.limbSwingBlend + dt * 7);
          }
        } else {
          ag.limbSwingBlend = Math.max(0, ag.limbSwingBlend - dt * 6);
          ag.postureBlend = Math.min(1, ag.postureBlend + dt * 3.5);
          ag.timerSec -= dt;

          for (let j = 0; j < this.agents.length; j++) {
            if (i === j) continue;
            const other = this.agents[j];
            if (other.activity === 'resting_indoors' || other.lifeStage === 'baby') continue;
            const odx = other.worldX - ag.worldX;
            const odz = other.worldZ - ag.worldZ;
            const od = Math.hypot(odx, odz);
            if (od > 0.12 && od < 0.88) {
              ag.targetYaw = Math.atan2(odx, odz);
              chattingWithNeighbor = true;
              break;
            }
          }

          if (ag.timerSec <= 0) {
            this.chooseNextDestination(ag, world, isEvening);
          }
        }
      }

      // Smoothly rotate character heading
      let yawDiff = ag.targetYaw - ag.yaw;
      while (yawDiff > Math.PI) yawDiff -= Math.PI * 2;
      while (yawDiff < -Math.PI) yawDiff += Math.PI * 2;
      ag.yaw += yawDiff * Math.min(1, dt * 8.0);

      const pL = ag.walkPhase;
      const pR = ag.walkPhase + Math.PI;
      const wBlend = ag.limbSwingBlend;
      const iBlend = ag.postureBlend * (1 - wBlend);

      const sinL = Math.sin(pL);
      const cosL = Math.cos(pL);
      const sinR = Math.sin(pR);
      const cosR = Math.cos(pR);

      const figScale = ag.scaleVisibility * baseFigureScale * metrics.bodyScale;
      const isCarryingBaby = ag.lifeStage === 'adult' && ag.carryingBabyId !== null;
      const isElderly = ag.lifeStage === 'elderly' || ag.lifeStage === 'dead';
      const isToddler = ag.lifeStage === 'toddler';
      const isKid = ag.lifeStage === 'child';
      const isFemaleLongHair =
        ag.gender === 'female' &&
        (ag.lifeStage === 'child' || ag.lifeStage === 'adult' || ag.lifeStage === 'elderly' || ag.lifeStage === 'dead');

      // Default joint angles
      let pelvisPitch = 0;
      let pelvisYaw = sinL * 0.09 * wBlend;
      let pelvisRoll = sinL * 0.045 * wBlend;
      let pelvisLiftY = 0;

      let waistPitch = 0.065 * wBlend;
      let waistYaw = -sinL * 0.17 * wBlend;
      let waistRoll = -sinL * 0.05 * wBlend;

      let lHipRx = -sinL * 0.56 * wBlend;
      let rHipRx = -sinR * 0.56 * wBlend;
      let lKneeRx = (Math.max(0, cosL) * 0.78 + Math.max(0, -sinL) * 0.08) * wBlend;
      let rKneeRx = (Math.max(0, cosR) * 0.78 + Math.max(0, -sinR) * 0.08) * wBlend;
      let lAnkleRx = (-Math.max(0, cosL) * 0.28 + Math.max(0, -sinL) * 0.26) * wBlend;
      let rAnkleRx = (-Math.max(0, cosR) * 0.28 + Math.max(0, -sinR) * 0.26) * wBlend;

      let lShoulderRx = sinL * 0.48 * wBlend;
      let rShoulderRx = -sinL * 0.48 * wBlend;
      let lShoulderRz = 0.08;
      let rShoulderRz = -0.08;
      let lElbowRx = -0.18 - Math.max(0, -lShoulderRx) * 0.85 * wBlend;
      let rElbowRx = -0.18 - Math.max(0, -rShoulderRx) * 0.85 * wBlend;
      let lWristRx = -cosL * 0.16 * wBlend;
      let rWristRx = cosL * 0.16 * wBlend;
      let lWristRz = 0;
      let rWristRz = 0;

      let neckPitch = Math.sin(elapsedSeconds * 2.0 + i) * 0.05;
      let neckYaw = Math.sin(elapsedSeconds * 1.4 + i * 1.9) * 0.22 * (1 - wBlend * 0.7);
      let neckRoll = 0;

      if (isToddler) {
        // ---------------------------------------------------------------------
        // TODDLER: Quadrupedal Hands-and-Knees Crawl when moving + Cute Sit-Up Idle!
        // ---------------------------------------------------------------------
        const crawlWeight = 1 - iBlend * 0.92;
        const sitWeight = 1 - crawlWeight;

        // Horizontal crawl torso vs sitting upright on bottom
        pelvisPitch = 1.36 * crawlWeight + 0.06 * sitWeight;
        pelvisYaw = sinL * 0.12 * wBlend * crawlWeight;
        pelvisRoll = Math.cos(pL) * 0.08 * wBlend * crawlWeight;

        waistPitch = 0.16 * crawlWeight + 0.08 * sitWeight;
        waistYaw = -sinL * 0.14 * wBlend * crawlWeight + Math.sin(elapsedSeconds * 1.5 + i) * 0.16 * sitWeight;
        waistRoll = 0;

        // Head lifted up to look forward while crawling!
        neckPitch = -1.16 * crawlWeight + Math.sin(elapsedSeconds * 2.4 + i) * 0.08 * sitWeight;
        neckYaw = Math.sin(elapsedSeconds * 1.9 + i) * 0.28;
        neckRoll = Math.sin(elapsedSeconds * 2.6 + i) * 0.1 * sitWeight;

        // Contralateral crawl limbs (Left arm & Right knee advance together)
        const crawlArmL = -1.42 + sinL * 0.44 * wBlend;
        const crawlArmR = -1.42 + sinR * 0.44 * wBlend;
        const crawlElbowL = -0.16 - Math.max(0, -cosL) * 0.48 * wBlend;
        const crawlElbowR = -0.16 - Math.max(0, -cosR) * 0.48 * wBlend;

        const sitArmL = -0.45 + Math.sin(elapsedSeconds * 4.5 + i) * 0.28;
        const sitArmR = -0.52 + Math.cos(elapsedSeconds * 4.5 + i) * 0.28;

        lShoulderRx = crawlArmL * crawlWeight + sitArmL * sitWeight;
        rShoulderRx = crawlArmR * crawlWeight + sitArmR * sitWeight;
        lShoulderRz = 0.12 * crawlWeight + 0.25 * sitWeight;
        rShoulderRz = -0.12 * crawlWeight - 0.25 * sitWeight;
        lElbowRx = crawlElbowL * crawlWeight - 0.42 * sitWeight;
        rElbowRx = crawlElbowR * crawlWeight - 0.42 * sitWeight;
        lWristRx = 0.65 * crawlWeight;
        rWristRx = 0.65 * crawlWeight;

        // Knees tucked under hips for hands-and-knees crawl vs legs stretched forward when sitting!
        lHipRx = (-1.22 - sinL * 0.36 * wBlend) * crawlWeight + -1.36 * sitWeight;
        rHipRx = (-1.22 - sinR * 0.36 * wBlend) * crawlWeight + -1.36 * sitWeight;
        lKneeRx = 1.48 * crawlWeight + 0.26 * sitWeight;
        rKneeRx = 1.48 * crawlWeight + 0.26 * sitWeight;
        lAnkleRx = 0.25 * crawlWeight - 0.15 * sitWeight;
        rAnkleRx = 0.25 * crawlWeight - 0.15 * sitWeight;

        pelvisLiftY = (0.056 + Math.abs(sinL) * 0.004 * wBlend) * crawlWeight + 0.025 * sitWeight;
      } else {
        // Bipedal stages: Kid, Adult, Elderly
        if (isKid) {
          // Bouncy, energetic kid stride & bigger playful arm swing
          lHipRx *= 1.18;
          rHipRx *= 1.18;
          lShoulderRx *= 1.3;
          rShoulderRx *= 1.3;
          waistPitch = 0.1 * wBlend;
        } else if (isElderly) {
          // Stooped elderly posture: bent forward at waist, softer knees, head tilted up to look ahead
          lHipRx = lHipRx * 0.68 - 0.14;
          rHipRx = rHipRx * 0.68 - 0.14;
          lKneeRx = lKneeRx * 0.68 + 0.24;
          rKneeRx = rKneeRx * 0.68 + 0.24;
          lAnkleRx = lAnkleRx * 0.65 - 0.08;
          rAnkleRx = rAnkleRx * 0.65 - 0.08;

          waistPitch = 0.44 + 0.04 * wBlend;
          waistYaw *= 0.6;
          neckPitch = -0.28 + Math.sin(elapsedSeconds * 1.5 + i) * 0.04;

          // Left arm swings gently; right arm holds the wooden walking cane forward!
          lShoulderRx *= 0.6;
          rShoulderRx = -0.42 - sinL * 0.18 * wBlend;
          rShoulderRz = -0.14;
          rElbowRx = -0.34;
          rWristRx = 0.56; // Angles cane shaft vertically to meet the ground
        }

        // Contextual waist & 3-joint limb interactions (unless cradling a baby or holding cane on right arm)
        if (iBlend > 0.01) {
          if (chattingWithNeighbor) {
            waistYaw += Math.sin(elapsedSeconds * 1.8 + i) * 0.18 * iBlend;
            waistRoll += 0.05 * iBlend;
            waistPitch += 0.04 * iBlend;
            neckRoll = Math.sin(elapsedSeconds * 2.4 + i) * 0.08 * iBlend;
            neckPitch += Math.sin(elapsedSeconds * 4.2 + i) * 0.08 * iBlend;

            if (!isCarryingBaby && !isElderly) {
              rShoulderRx += -1.35 * iBlend;
              rShoulderRz += -0.22 * iBlend;
              rElbowRx += -1.05 * iBlend;
              rWristRz += Math.sin(elapsedSeconds * 8.2 + i) * 0.45 * iBlend;
              rWristRx += Math.cos(elapsedSeconds * 8.2 + i) * 0.18 * iBlend;

              lShoulderRx += 0.18 * iBlend;
              lShoulderRz += 0.34 * iBlend;
              lElbowRx += -0.85 * iBlend;
              lWristRz += -0.25 * iBlend;
            } else if (isElderly) {
              // Elder waves warmly with free left hand while leaning on right-hand cane!
              lShoulderRx += -1.15 * iBlend;
              lShoulderRz += 0.22 * iBlend;
              lElbowRx += -0.95 * iBlend;
              lWristRz += Math.sin(elapsedSeconds * 6.5 + i) * 0.35 * iBlend;
            }
          } else if (ag.activityKind === 'flora' && !isCarryingBaby) {
            const crouch = (isElderly ? 0.16 : 0.32) * iBlend;
            lHipRx += -crouch;
            rHipRx += -crouch;
            lKneeRx += crouch * 1.85;
            rKneeRx += crouch * 1.85;
            lAnkleRx += -crouch * 0.85;
            rAnkleRx += -crouch * 0.85;

            waistPitch += (isElderly ? 0.22 : 0.48 + Math.sin(elapsedSeconds * 2.1 + i) * 0.06) * iBlend;
            waistYaw += Math.sin(elapsedSeconds * 1.3 + i) * 0.16 * iBlend;
            neckPitch += -0.18 * iBlend;

            if (!isElderly) {
              rShoulderRx += -0.78 * iBlend;
              rElbowRx += -0.62 * iBlend;
              rWristRx += (-0.25 + Math.sin(elapsedSeconds * 4.5 + i) * 0.22) * iBlend;
            } else {
              lShoulderRx += -0.68 * iBlend;
              lElbowRx += -0.52 * iBlend;
            }
          } else if (ag.activityKind === 'pier' || ag.activityKind === 'pond') {
            waistPitch += (isElderly ? 0.12 : 0.22) * iBlend;
            waistYaw += Math.sin(elapsedSeconds * 0.95 + i) * 0.24 * iBlend;
            neckPitch += 0.1 * iBlend;
            if (!isCarryingBaby) {
              lShoulderRx += -0.95 * iBlend;
              lShoulderRz += 0.18 * iBlend;
              lElbowRx += -1.25 * iBlend;
              lWristRx += 0.28 * iBlend;
            }
          } else {
            waistYaw += Math.sin(elapsedSeconds * 1.1 + i * 1.7) * 0.15 * iBlend;
            waistRoll += Math.cos(elapsedSeconds * 1.1 + i * 1.7) * 0.04 * iBlend;
          }
        }

        // Parent cradling a baby: override both arms into a cozy two-arm cradle + gentle rocking sway!
        if (isCarryingBaby) {
          const rock = Math.sin(elapsedSeconds * 2.4 + i) * 0.06 * (1 - wBlend * 0.5);
          waistPitch = Math.max(-0.04, waistPitch - 0.04); // Slight reassuring counter-lean
          waistRoll += rock;
          lShoulderRx = -0.62;
          rShoulderRx = -0.62;
          lShoulderRz = -0.22 + rock;
          rShoulderRz = 0.22 + rock;
          lElbowRx = -1.12;
          rElbowRx = -1.12;
          lWristRx = 0.12;
          rWristRx = 0.12;
          lWristRz = -0.35;
          rWristRz = 0.35;
        }

        // Exact Foot-to-Ground Contact Elevation so planted feet never float or sink!
        const calcFootDrop = (hipRx: number, kneeRx: number): number => {
          const shinWorldRx = hipRx + kneeRx;
          return THIGH_LEN * Math.cos(hipRx) + SHIN_LEN * Math.cos(shinWorldRx) + FOOT_SOLE_H;
        };
        const kidBounce = isKid ? Math.abs(sinL) * 0.008 * wBlend : 0;
        pelvisLiftY = Math.max(calcFootDrop(lHipRx, lKneeRx), calcFootDrop(rHipRx, rKneeRx)) + kidBounce;
      }

      // Pelvis root matrix
      this.posVec.set(ag.worldX, ag.worldY + pelvisLiftY * figScale, ag.worldZ);
      this.euler.set(pelvisPitch, ag.yaw + pelvisYaw, pelvisRoll, 'YXZ');
      this.quat.setFromEuler(this.euler);
      this.scaleVec.setScalar(figScale);
      this.pelvisMat.compose(this.posVec, this.quat, this.scaleVec);
      this.pelvisBatch.setMatrixAt(i, this.pelvisMat);

      // Waist -> Chest matrix (3D waist bend & twist!)
      const breath = Math.sin(elapsedSeconds * 2.5 + i) * 0.0025 * (1 - wBlend);
      this.deriveChildMatrix(
        this.pelvisMat,
        this.chestMat,
        0,
        WAIST_Y + breath,
        0,
        waistPitch,
        waistYaw,
        waistRoll
      );
      this.chestBatch.setMatrixAt(i, this.chestMat);
      this.cachedChestMats[i].copy(this.chestMat);

      // Pregnant adult female maternity belly bump (grows smoothly over pregnancy)
      if (ag.isPregnant && ag.lifeStage === 'adult') {
        const bScale = 0.42 + ag.pregnancyProgress * 0.68;
        this.deriveChildMatrix(this.chestMat, this.jointMatA, 0, 0, 0, 0, 0, 0, bScale, bScale, bScale);
        this.bellyBatch.setMatrixAt(i, this.jointMatA);
      } else {
        this.bellyBatch.setMatrixAt(i, this.hiddenMatrix);
      }

      // Neck -> Head + Hair (Short vs Female Long Hair) + Animated Face
      const hs = metrics.headScale;
      this.deriveChildMatrix(this.chestMat, this.headMat, 0, NECK_Y, 0, neckPitch, neckYaw, neckRoll, hs, hs, hs);
      this.headBatch.setMatrixAt(i, this.headMat);
      const hairScaleY = isToddler ? 0.72 : 1.0;
      this.deriveChildMatrix(this.headMat, this.jointMatA, 0, isToddler ? 0.014 : 0, 0, 0, 0, 0, 1, hairScaleY, 1);
      if (isFemaleLongHair) {
        this.femaleHairBatch.setMatrixAt(i, this.jointMatA);
        this.hairBatch.setMatrixAt(i, this.hiddenMatrix);
      } else {
        this.hairBatch.setMatrixAt(i, this.jointMatA);
        this.femaleHairBatch.setMatrixAt(i, this.hiddenMatrix);
      }

      // Festive & Spooky Seasonal Villager Hats (parented directly to headMat!)
      if (!isDead && this.activeSeason === 'christmas') {
        this.deriveChildMatrix(this.headMat, this.jointMatB, 0, 0, 0, 0, 0, 0);
        this.santaHatBatch.setMatrixAt(i, this.jointMatB);
        this.witchHatBatch.setMatrixAt(i, this.hiddenMatrix);
        this.pumpkinHatBatch.setMatrixAt(i, this.hiddenMatrix);
      } else if (!isDead && this.activeSeason === 'halloween') {
        this.deriveChildMatrix(this.headMat, this.jointMatB, 0, 0, 0, 0, 0, 0);
        this.santaHatBatch.setMatrixAt(i, this.hiddenMatrix);
        if (isToddler || isKid) {
          this.pumpkinHatBatch.setMatrixAt(i, this.jointMatB);
          this.witchHatBatch.setMatrixAt(i, this.hiddenMatrix);
        } else {
          this.witchHatBatch.setMatrixAt(i, this.jointMatB);
          this.pumpkinHatBatch.setMatrixAt(i, this.hiddenMatrix);
        }
      } else {
        this.santaHatBatch.setMatrixAt(i, this.hiddenMatrix);
        this.witchHatBatch.setMatrixAt(i, this.hiddenMatrix);
        this.pumpkinHatBatch.setMatrixAt(i, this.hiddenMatrix);
      }

      this.updateAnimatedFace(i, ag, this.headMat, dt, elapsedSeconds, chattingWithNeighbor);

      // Subtle floating luminous spirit when an elder naturally passes away
      if (isDead) {
        const f = ag.deathFadeProgress;
        const spiritScale = Math.sin(Math.min(1, f) * Math.PI) * baseFigureScale * 1.15;
        const riseY = 0.24 + f * 0.58;
        const driftX = Math.sin(elapsedSeconds * 2.8 + i) * 0.045;
        const driftZ = Math.cos(elapsedSeconds * 2.4 + i) * 0.045;
        this.posVec.set(ag.worldX + driftX, ag.worldY + riseY, ag.worldZ + driftZ);
        this.euler.set(0, elapsedSeconds * 1.6 + i, 0, 'YXZ');
        this.quat.setFromEuler(this.euler);
        this.scaleVec.setScalar(Math.max(0.001, spiritScale));
        this.jointMatA.compose(this.posVec, this.quat, this.scaleVec);
        this.spiritBatch.setMatrixAt(i, this.jointMatA);
      } else {
        this.spiritBatch.setMatrixAt(i, this.hiddenMatrix);
      }

      // Left Leg: Hip -> Knee -> Ankle
      this.deriveChildMatrix(this.pelvisMat, this.jointMatA, -HIP_X, 0, 0, lHipRx, 0, 0.02);
      this.leftThighBatch.setMatrixAt(i, this.jointMatA);
      this.deriveChildMatrix(this.jointMatA, this.jointMatB, 0, -THIGH_LEN, 0, lKneeRx, 0, 0);
      this.leftShinBatch.setMatrixAt(i, this.jointMatB);
      this.deriveChildMatrix(this.jointMatB, this.jointMatC, 0, -SHIN_LEN, 0, lAnkleRx, 0, 0);
      this.leftFootBatch.setMatrixAt(i, this.jointMatC);

      // Right Leg: Hip -> Knee -> Ankle
      this.deriveChildMatrix(this.pelvisMat, this.jointMatA, HIP_X, 0, 0, rHipRx, 0, -0.02);
      this.rightThighBatch.setMatrixAt(i, this.jointMatA);
      this.deriveChildMatrix(this.jointMatA, this.jointMatB, 0, -THIGH_LEN, 0, rKneeRx, 0, 0);
      this.rightShinBatch.setMatrixAt(i, this.jointMatB);
      this.deriveChildMatrix(this.jointMatB, this.jointMatC, 0, -SHIN_LEN, 0, rAnkleRx, 0, 0);
      this.rightFootBatch.setMatrixAt(i, this.jointMatC);

      // Left Arm: Shoulder -> Elbow -> Wrist
      this.deriveChildMatrix(this.chestMat, this.jointMatA, -SHOULDER_X, SHOULDER_Y, 0, lShoulderRx, 0, lShoulderRz);
      this.leftUpperArmBatch.setMatrixAt(i, this.jointMatA);
      this.deriveChildMatrix(this.jointMatA, this.jointMatB, 0, -UPPER_ARM_LEN, 0, lElbowRx, 0, 0);
      this.leftForearmBatch.setMatrixAt(i, this.jointMatB);
      this.deriveChildMatrix(this.jointMatB, this.jointMatC, 0, -FOREARM_LEN, 0, lWristRx, 0, lWristRz);
      this.leftHandBatch.setMatrixAt(i, this.jointMatC);

      // Right Arm: Shoulder -> Elbow -> Wrist (+ Elderly Walking Cane!)
      this.deriveChildMatrix(this.chestMat, this.jointMatA, SHOULDER_X, SHOULDER_Y, 0, rShoulderRx, 0, rShoulderRz);
      this.rightUpperArmBatch.setMatrixAt(i, this.jointMatA);
      this.deriveChildMatrix(this.jointMatA, this.jointMatB, 0, -UPPER_ARM_LEN, 0, rElbowRx, 0, 0);
      this.rightForearmBatch.setMatrixAt(i, this.jointMatB);
      this.deriveChildMatrix(this.jointMatB, this.jointMatC, 0, -FOREARM_LEN, 0, rWristRx, 0, rWristRz);
      this.rightHandBatch.setMatrixAt(i, this.jointMatC);

      if (isElderly) {
        this.deriveChildMatrix(this.jointMatC, this.jointMatA, 0, -0.012, 0.004, 0, 0, 0);
        this.caneBatch.setMatrixAt(i, this.jointMatA);
      } else {
        this.caneBatch.setMatrixAt(i, this.hiddenMatrix);
      }
    }

    // -------------------------------------------------------------------------
    // PASS 2: Pose Babies nestled snugly in their Parent's cradling arms!
    // -------------------------------------------------------------------------
    for (let i = 0; i < this.agents.length; i++) {
      const ag = this.agents[i];
      if (ag.lifeStage !== 'baby') continue;

      const parentIdx = ag.carriedByAgentId ? indexById.get(ag.carriedByAgentId) : undefined;
      if (parentIdx === undefined) {
        for (const b of this.allBatches) b.setMatrixAt(i, this.hiddenMatrix);
        continue;
      }

      const parent = this.agents[parentIdx];
      ag.wx = parent.wx;
      ag.wz = parent.wz;
      ag.worldX = parent.worldX;
      ag.worldY = parent.worldY;
      ag.worldZ = parent.worldZ;
      ag.yaw = parent.yaw;
      ag.scaleVisibility = parent.scaleVisibility;

      const parentChest = this.cachedChestMats[parentIdx];
      const rock = Math.sin(elapsedSeconds * 2.4 + parentIdx) * 0.08;
      const babyRelScale = 0.44;

      // Cradle baby across parent's chest inside bent forearms
      this.deriveChildMatrix(
        parentChest,
        this.pelvisMat,
        0.01,
        0.032,
        0.058,
        0.24,
        -0.25,
        0.98 + rock,
        babyRelScale,
        babyRelScale,
        babyRelScale
      );
      this.pelvisBatch.setMatrixAt(i, this.pelvisMat);

      this.deriveChildMatrix(this.pelvisMat, this.chestMat, 0, WAIST_Y, 0, 0.08, 0, 0);
      this.chestBatch.setMatrixAt(i, this.chestMat);

      // Baby head turns gently outward with blinking/cooing animated face!
      const bhs = 1.32;
      const headLook = Math.sin(elapsedSeconds * 1.9 + i * 2.1) * 0.24;
      this.deriveChildMatrix(this.chestMat, this.headMat, 0, NECK_Y, 0, -0.18, 0.35 + headLook, -0.45, bhs, bhs, bhs);
      this.headBatch.setMatrixAt(i, this.headMat);
      // Soft tiny baby hair tuft
      this.deriveChildMatrix(this.headMat, this.jointMatA, 0, 0.024, 0, 0, 0, 0, 0.62, 0.52, 0.62);
      this.hairBatch.setMatrixAt(i, this.jointMatA);
      this.updateAnimatedFace(i, ag, this.headMat, dt, elapsedSeconds, false);

      // Cute tiny baby leg kicks & arm wiggles!
      const kick = Math.sin(elapsedSeconds * 5.2 + i) * 0.28;
      const wiggle = Math.cos(elapsedSeconds * 4.4 + i) * 0.32;

      this.deriveChildMatrix(this.pelvisMat, this.jointMatA, -HIP_X, 0, 0, -0.45 + kick, 0, 0.12);
      this.leftThighBatch.setMatrixAt(i, this.jointMatA);
      this.deriveChildMatrix(this.jointMatA, this.jointMatB, 0, -THIGH_LEN, 0, 0.55 - kick * 0.4, 0, 0);
      this.leftShinBatch.setMatrixAt(i, this.jointMatB);
      this.deriveChildMatrix(this.jointMatB, this.jointMatC, 0, -SHIN_LEN, 0, 0, 0, 0);
      this.leftFootBatch.setMatrixAt(i, this.jointMatC);

      this.deriveChildMatrix(this.pelvisMat, this.jointMatA, HIP_X, 0, 0, -0.45 - kick, 0, -0.12);
      this.rightThighBatch.setMatrixAt(i, this.jointMatA);
      this.deriveChildMatrix(this.jointMatA, this.jointMatB, 0, -THIGH_LEN, 0, 0.55 + kick * 0.4, 0, 0);
      this.rightShinBatch.setMatrixAt(i, this.jointMatB);
      this.deriveChildMatrix(this.jointMatB, this.jointMatC, 0, -SHIN_LEN, 0, 0, 0, 0);
      this.rightFootBatch.setMatrixAt(i, this.jointMatC);

      this.deriveChildMatrix(this.chestMat, this.jointMatA, -SHOULDER_X, SHOULDER_Y, 0, -0.65 + wiggle, 0, 0.25);
      this.leftUpperArmBatch.setMatrixAt(i, this.jointMatA);
      this.deriveChildMatrix(this.jointMatA, this.jointMatB, 0, -UPPER_ARM_LEN, 0, -0.65, 0, 0);
      this.leftForearmBatch.setMatrixAt(i, this.jointMatB);
      this.deriveChildMatrix(this.jointMatB, this.jointMatC, 0, -FOREARM_LEN, 0, 0, 0, 0);
      this.leftHandBatch.setMatrixAt(i, this.jointMatC);

      this.deriveChildMatrix(this.chestMat, this.jointMatA, SHOULDER_X, SHOULDER_Y, 0, -0.65 - wiggle, 0, -0.25);
      this.rightUpperArmBatch.setMatrixAt(i, this.jointMatA);
      this.deriveChildMatrix(this.jointMatA, this.jointMatB, 0, -UPPER_ARM_LEN, 0, -0.65, 0, 0);
      this.rightForearmBatch.setMatrixAt(i, this.jointMatB);
      this.deriveChildMatrix(this.jointMatB, this.jointMatC, 0, -FOREARM_LEN, 0, 0, 0, 0);
      this.rightHandBatch.setMatrixAt(i, this.jointMatC);

      this.caneBatch.setMatrixAt(i, this.hiddenMatrix);
      this.bellyBatch.setMatrixAt(i, this.hiddenMatrix);
      this.femaleHairBatch.setMatrixAt(i, this.hiddenMatrix);
      this.santaHatBatch.setMatrixAt(i, this.hiddenMatrix);
      this.witchHatBatch.setMatrixAt(i, this.hiddenMatrix);
      this.pumpkinHatBatch.setMatrixAt(i, this.hiddenMatrix);
      this.spiritBatch.setMatrixAt(i, this.hiddenMatrix);
    }

    for (const b of this.allBatches) {
      b.instanceMatrix.needsUpdate = true;
    }
  }

  public dispose(): void {
    for (const b of this.allBatches) {
      b.dispose();
    }
    this.eyeGeo.dispose();
    this.mouthGeo.dispose();
    this.cheeksGeo.dispose();
    this.eyeMaterial.dispose();
    this.mouthMaterial.dispose();
    this.cheeksMaterial.dispose();
    this.spiritMaterial.dispose();
  }
}
