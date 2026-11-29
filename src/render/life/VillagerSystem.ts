import * as THREE from 'three';
import {
  analyzeIslandDwellingsAndPois,
  HabitableDwelling,
  IslandLivingCensus,
  isWalkableVillagerCell,
  MAX_ISLAND_VILLAGERS,
  VillagerPoiKind,
} from '../../core/life/DwellingAnalyzer';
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

type VillagerActivity = 'walking' | 'interacting' | 'resting_indoors';

interface VillagerAgent {
  id: string;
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
  activity: VillagerActivity;
  activityKind: VillagerPoiKind | 'home';
  timerSec: number;
  tripsSinceHome: number;
  path: Array<{ wx: number; wz: number }>;
  pathIndex: number;
  walkPhase: number;
  limbSwingBlend: number;
  postureBlend: number; // Smoothly blends waist/limb interaction poses (bending at flora, peering at piers, waving)
  scaleVisibility: number; // 0 (indoors) .. 1 (outdoors)
}

const TUNIC_PALETTE: ReadonlyArray<string> = [
  '#e06d53', // Terracotta coral
  '#4ea8de', // Coastal sky blue
  '#6ab04c', // Meadow sage
  '#f0b429', // Sunlit marigold
  '#9b72cf', // Lavender berry
  '#e78fb3', // Blossom rose
  '#38a3a5', // Lagoon teal
  '#d9a05b', // Warm ochre
];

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

export class VillagerSystem {
  public readonly group = new THREE.Group();

  // 15-Bone Hierarchical Skeleton Instanced Batches
  private readonly pelvisBatch: THREE.InstancedMesh;
  private readonly chestBatch: THREE.InstancedMesh;
  private readonly headBatch: THREE.InstancedMesh;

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

  private readonly agents: VillagerAgent[] = [];
  private census: IslandLivingCensus = {
    dwellings: [],
    totalVillagerCapacity: 0,
    pointsOfInterest: [],
  };

  // Pre-allocated forward-kinematics scratch matrices (zero per-frame heap allocations!)
  private readonly pelvisMat = new THREE.Matrix4();
  private readonly chestMat = new THREE.Matrix4();
  private readonly jointMatA = new THREE.Matrix4();
  private readonly jointMatB = new THREE.Matrix4();
  private readonly jointMatC = new THREE.Matrix4();
  private readonly localScratch = new THREE.Matrix4();
  private readonly posVec = new THREE.Vector3();
  private readonly scaleVec = new THREE.Vector3();
  private readonly euler = new THREE.Euler();
  private readonly quat = new THREE.Quaternion();
  private readonly colorScratch = new THREE.Color();
  private agentCounter = 1;

  constructor(catalog: VoxelPrefabCatalog, sharedMaterial: THREE.Material) {
    const makeBatch = (geoKey: string): THREE.InstancedMesh => {
      const geo = catalog.getGeometry(geoKey)!;
      const batch = new THREE.InstancedMesh(geo, sharedMaterial, MAX_ISLAND_VILLAGERS);
      batch.castShadow = true;
      batch.receiveShadow = true;
      batch.frustumCulled = false;
      return batch;
    };

    this.pelvisBatch = makeBatch('villager_pelvis');
    this.chestBatch = makeBatch('villager_chest');
    this.headBatch = makeBatch('villager_head');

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
      this.headBatch,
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
      this.leftUpperArmBatch,
      this.leftForearmBatch,
      this.rightUpperArmBatch,
      this.rightForearmBatch,
    ];

    this.colorScratch.set('#ffffff');
    for (const batch of this.tunicTintedBatches) {
      for (let i = 0; i < MAX_ISLAND_VILLAGERS; i++) {
        batch.setColorAt(i, this.colorScratch);
      }
      if (batch.instanceColor) batch.instanceColor.needsUpdate = true;
    }

    this.group.add(...this.allBatches);
  }

  public getVillagerCount(): number {
    return this.agents.length;
  }

  public getCensus(): IslandLivingCensus {
    return this.census;
  }

  public syncFromWorld(world: ChunkedWorld, enabled = true): void {
    if (!enabled) {
      this.agents.length = 0;
      this.census = { dwellings: [], totalVillagerCapacity: 0, pointsOfInterest: [] };
      this.hideUnusedInstances(0);
      return;
    }

    this.census = analyzeIslandDwellingsAndPois(world);

    const desiredByDwelling = new Map<string, { dwelling: HabitableDwelling; count: number }>();
    let budgetLeft = MAX_ISLAND_VILLAGERS;
    for (const d of this.census.dwellings) {
      if (budgetLeft <= 0) break;
      const count = Math.min(budgetLeft, d.villagerCapacity);
      desiredByDwelling.set(d.id, { dwelling: d, count });
      budgetLeft -= count;
    }

    const keptCounts = new Map<string, number>();
    const nextAgents: VillagerAgent[] = [];

    for (const ag of this.agents) {
      const spec = desiredByDwelling.get(ag.homeDwellingId);
      const used = keptCounts.get(ag.homeDwellingId) ?? 0;
      if (spec && used < spec.count) {
        ag.homeWx = spec.dwelling.spawnWx;
        ag.homeWz = spec.dwelling.spawnWz;
        if (!isWalkableVillagerCell(world, ag.wx, ag.wz)) {
          ag.wx = ag.homeWx;
          ag.wz = ag.homeWz;
          ag.worldX = cellToWorldX(ag.wx) + BLOCK_WORLD_SIZE * 0.5;
          ag.worldZ = cellToWorldZ(ag.wz) + BLOCK_WORLD_SIZE * 0.5;
          ag.worldY = computeStandingWorldY(world, ag.wx, ag.wz);
          ag.path = [];
        }
        keptCounts.set(ag.homeDwellingId, used + 1);
        nextAgents.push(ag);
      }
    }

    for (const [dId, { dwelling, count }] of desiredByDwelling.entries()) {
      const existing = keptCounts.get(dId) ?? 0;
      for (let k = existing; k < count; k++) {
        const idx = this.agentCounter++;
        const wx = dwelling.spawnWx;
        const wz = dwelling.spawnWz;
        const worldX = cellToWorldX(wx) + BLOCK_WORLD_SIZE * 0.5 + (k % 2 === 0 ? 0.08 : -0.08);
        const worldZ = cellToWorldZ(wz) + BLOCK_WORLD_SIZE * 0.5;
        const worldY = computeStandingWorldY(world, wx, wz);

        nextAgents.push({
          id: `villager_${idx}`,
          homeDwellingId: dId,
          homeWx: wx,
          homeWz: wz,
          wx,
          wz,
          worldX,
          worldY,
          worldZ,
          yaw: dwelling.doorYawRad,
          targetYaw: dwelling.doorYawRad,
          tunicColorHex: TUNIC_PALETTE[idx % TUNIC_PALETTE.length],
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

    for (let i = 0; i < this.agents.length; i++) {
      this.colorScratch.set(this.agents[i].tunicColorHex);
      for (const batch of this.tunicTintedBatches) {
        batch.setColorAt(i, this.colorScratch);
      }
    }
    for (const batch of this.tunicTintedBatches) {
      if (batch.instanceColor) batch.instanceColor.needsUpdate = true;
    }

    this.hideUnusedInstances(this.agents.length);
  }

  private hideUnusedInstances(activeCount: number): void {
    this.posVec.set(0, -25, 0);
    this.quat.identity();
    this.scaleVec.setScalar(0.0001);
    this.localScratch.compose(this.posVec, this.quat, this.scaleVec);

    for (let i = activeCount; i < MAX_ISLAND_VILLAGERS; i++) {
      for (const b of this.allBatches) {
        b.setMatrixAt(i, this.localScratch);
      }
    }
    for (const b of this.allBatches) {
      b.instanceMatrix.needsUpdate = true;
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

    for (let attempt = 0; attempt < 10; attempt++) {
      const rx = ag.wx + Math.round((Math.random() - 0.5) * 24);
      const rz = ag.wz + Math.round((Math.random() - 0.5) * 24);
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
    rz: number
  ): void {
    this.posVec.set(lx, ly, lz);
    this.euler.set(rx, ry, rz, 'YXZ');
    this.quat.setFromEuler(this.euler);
    this.scaleVec.set(1, 1, 1);
    this.localScratch.compose(this.posVec, this.quat, this.scaleVec);
    out.multiplyMatrices(parent, this.localScratch);
  }

  public update(dt: number, elapsedSeconds: number, world: ChunkedWorld | null, timeOfDay: number): void {
    if (!world || this.agents.length === 0) return;

    const isEvening = timeOfDay >= 0.62 || timeOfDay <= 0.12;
    const baseFigureScale = 1.35;

    for (let i = 0; i < this.agents.length; i++) {
      const ag = this.agents[i];
      let chattingWithNeighbor = false;

      if (ag.activity === 'resting_indoors') {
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
            const speed = 0.68;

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

            ag.walkPhase += dt * 8.8;
            ag.limbSwingBlend = Math.min(1, ag.limbSwingBlend + dt * 7);
          }
        } else {
          ag.limbSwingBlend = Math.max(0, ag.limbSwingBlend - dt * 6);
          ag.postureBlend = Math.min(1, ag.postureBlend + dt * 3.5);
          ag.timerSec -= dt;

          for (let j = 0; j < this.agents.length; j++) {
            if (i === j) continue;
            const other = this.agents[j];
            if (other.activity === 'resting_indoors') continue;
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

      // -----------------------------------------------------------------------
      // Biomechanical 15-Bone Forward Kinematics
      // Sign convention (+Z forward, downward limb segments):
      //   Leg/Arm rx < 0 => swings FORWARD (+Z); rx > 0 => swings BACKWARD (-Z)
      //   Knee rx > 0    => bends knee backward; Elbow rx < 0 => bends elbow forward/up
      //   Waist rx > 0   => bends torso FORWARD (+Z)
      // -----------------------------------------------------------------------
      const pL = ag.walkPhase;
      const pR = ag.walkPhase + Math.PI;
      const wBlend = ag.limbSwingBlend;
      const iBlend = ag.postureBlend * (1 - wBlend);

      const sinL = Math.sin(pL);
      const cosL = Math.cos(pL);
      const sinR = Math.sin(pR);
      const cosR = Math.cos(pR);

      // 1. 3-Joint Leg Angles (Hip, Knee, Ankle)
      // Forward swing happens when sin > 0 (hipRx < 0); swing-through peak clearance when cos > 0
      let lHipRx = -sinL * 0.56 * wBlend;
      let rHipRx = -sinR * 0.56 * wBlend;

      let lKneeRx = (Math.max(0, cosL) * 0.78 + Math.max(0, -sinL) * 0.08) * wBlend;
      let rKneeRx = (Math.max(0, cosR) * 0.78 + Math.max(0, -sinR) * 0.08) * wBlend;

      // Ankle dorsiflexion (-rx lifts toes during swing/heel-strike) & plantarflexion (+rx push-off)
      let lAnkleRx = (-Math.max(0, cosL) * 0.28 + Math.max(0, -sinL) * 0.26) * wBlend;
      let rAnkleRx = (-Math.max(0, cosR) * 0.28 + Math.max(0, -sinR) * 0.26) * wBlend;

      // 2. Waist 3D Bend & Counter-Rotation (PitchX, YawY, RollZ)
      let pelvisYaw = sinL * 0.09 * wBlend;
      let pelvisRoll = sinL * 0.045 * wBlend;

      let waistPitch = 0.065 * wBlend; // Slight natural walk lean
      let waistYaw = -sinL * 0.17 * wBlend; // Counter-rotation of shoulders against hips!
      let waistRoll = -sinL * 0.05 * wBlend; // Contrapposto lateral sway

      // 3. 3-Joint Arm Angles (Shoulder, Elbow, Wrist)
      // Left arm swings forward (-rx) when Right leg swings forward (sinR > 0 => -sinR < 0 => +sinL)
      let lShoulderRx = sinL * 0.48 * wBlend;
      let rShoulderRx = -sinL * 0.48 * wBlend;
      let lShoulderRz = 0.08;
      let rShoulderRz = -0.08;

      // Elbows stay slightly relaxed (-0.22) and flex deeper (-0.64) on forward upswing!
      let lElbowRx = -0.18 - Math.max(0, -lShoulderRx) * 0.85 * wBlend;
      let rElbowRx = -0.18 - Math.max(0, -rShoulderRx) * 0.85 * wBlend;

      // Wrists articulate with subtle secondary follow-through
      let lWristRx = -cosL * 0.16 * wBlend;
      let rWristRx = cosL * 0.16 * wBlend;
      let lWristRz = 0;
      let rWristRz = 0;

      // 4. Neck / Head Angles
      let neckPitch = Math.sin(elapsedSeconds * 2.0 + i) * 0.05;
      let neckYaw = Math.sin(elapsedSeconds * 1.4 + i * 1.9) * 0.22 * (1 - wBlend * 0.7);
      let neckRoll = 0;

      // 5. Rich Contextual Waist & 3-Joint Limb Interaction Postures!
      if (iBlend > 0.01) {
        if (chattingWithNeighbor) {
          // Friendly twist at waist + raised bent elbow + articulated wrist wave!
          waistYaw += Math.sin(elapsedSeconds * 1.8 + i) * 0.18 * iBlend;
          waistRoll += 0.06 * iBlend;
          waistPitch += 0.04 * iBlend;
          neckRoll = Math.sin(elapsedSeconds * 2.4 + i) * 0.08 * iBlend;
          neckPitch = Math.sin(elapsedSeconds * 4.2 + i) * 0.09 * iBlend;

          rShoulderRx += -1.35 * iBlend;
          rShoulderRz += -0.22 * iBlend;
          rElbowRx += -1.05 * iBlend;
          rWristRz += Math.sin(elapsedSeconds * 8.2 + i) * 0.45 * iBlend;
          rWristRx += Math.cos(elapsedSeconds * 8.2 + i) * 0.18 * iBlend;

          // Left hand rests casually on hip
          lShoulderRx += 0.18 * iBlend;
          lShoulderRz += 0.34 * iBlend;
          lElbowRx += -0.85 * iBlend;
          lWristRz += -0.25 * iBlend;
        } else if (ag.activityKind === 'flora') {
          // Garden inspect: bend forward at the waist, crouch knees/hips/ankles, and reach hand out!
          const crouch = 0.32 * iBlend;
          lHipRx += -crouch;
          rHipRx += -crouch;
          lKneeRx += crouch * 1.85;
          rKneeRx += crouch * 1.85;
          lAnkleRx += -crouch * 0.85;
          rAnkleRx += -crouch * 0.85;

          waistPitch += (0.48 + Math.sin(elapsedSeconds * 2.1 + i) * 0.06) * iBlend;
          waistYaw += Math.sin(elapsedSeconds * 1.3 + i) * 0.16 * iBlend;
          neckPitch += -0.18 * iBlend;

          rShoulderRx += -0.78 * iBlend;
          rElbowRx += -0.62 * iBlend;
          rWristRx += (-0.25 + Math.sin(elapsedSeconds * 4.5 + i) * 0.22) * iBlend;
        } else if (ag.activityKind === 'pier' || ag.activityKind === 'pond') {
          // Waterside lookout: lean slightly forward at the waist, rotate to scan horizon, shade eyes / rest hands
          waistPitch += 0.22 * iBlend;
          waistYaw += Math.sin(elapsedSeconds * 0.95 + i) * 0.26 * iBlend;
          neckPitch += 0.12 * iBlend;

          lShoulderRx += -0.95 * iBlend;
          lShoulderRz += 0.18 * iBlend;
          lElbowRx += -1.25 * iBlend;
          lWristRx += 0.28 * iBlend;
        } else {
          // Relaxed breathing & gentle waist contrapposto look-around
          waistYaw += Math.sin(elapsedSeconds * 1.1 + i * 1.7) * 0.16 * iBlend;
          waistRoll += Math.cos(elapsedSeconds * 1.1 + i * 1.7) * 0.04 * iBlend;
        }
      }

      // Exact Foot-to-Ground Contact Elevation so planted feet never float or sink!
      const calcFootDrop = (hipRx: number, kneeRx: number): number => {
        const shinWorldRx = hipRx + kneeRx;
        return THIGH_LEN * Math.cos(hipRx) + SHIN_LEN * Math.cos(shinWorldRx) + FOOT_SOLE_H;
      };
      const maxLegReach = Math.max(calcFootDrop(lHipRx, lKneeRx), calcFootDrop(rHipRx, rKneeRx));
      const figScale = ag.scaleVisibility * baseFigureScale;

      // Pelvis root matrix
      this.posVec.set(ag.worldX, ag.worldY + maxLegReach * figScale, ag.worldZ);
      this.euler.set(0, ag.yaw + pelvisYaw, pelvisRoll, 'YXZ');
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

      // Neck -> Head matrix (rides on bent/rotated chest!)
      this.deriveChildMatrix(this.chestMat, this.jointMatA, 0, NECK_Y, 0, neckPitch, neckYaw, neckRoll);
      this.headBatch.setMatrixAt(i, this.jointMatA);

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

      // Left Arm: Shoulder -> Elbow -> Wrist (rides on bent/rotated chest!)
      this.deriveChildMatrix(
        this.chestMat,
        this.jointMatA,
        -SHOULDER_X,
        SHOULDER_Y,
        0,
        lShoulderRx,
        0,
        lShoulderRz
      );
      this.leftUpperArmBatch.setMatrixAt(i, this.jointMatA);
      this.deriveChildMatrix(this.jointMatA, this.jointMatB, 0, -UPPER_ARM_LEN, 0, lElbowRx, 0, 0);
      this.leftForearmBatch.setMatrixAt(i, this.jointMatB);
      this.deriveChildMatrix(this.jointMatB, this.jointMatC, 0, -FOREARM_LEN, 0, lWristRx, 0, lWristRz);
      this.leftHandBatch.setMatrixAt(i, this.jointMatC);

      // Right Arm: Shoulder -> Elbow -> Wrist (rides on bent/rotated chest!)
      this.deriveChildMatrix(
        this.chestMat,
        this.jointMatA,
        SHOULDER_X,
        SHOULDER_Y,
        0,
        rShoulderRx,
        0,
        rShoulderRz
      );
      this.rightUpperArmBatch.setMatrixAt(i, this.jointMatA);
      this.deriveChildMatrix(this.jointMatA, this.jointMatB, 0, -UPPER_ARM_LEN, 0, rElbowRx, 0, 0);
      this.rightForearmBatch.setMatrixAt(i, this.jointMatB);
      this.deriveChildMatrix(this.jointMatB, this.jointMatC, 0, -FOREARM_LEN, 0, rWristRx, 0, rWristRz);
      this.rightHandBatch.setMatrixAt(i, this.jointMatC);
    }

    for (const b of this.allBatches) {
      b.instanceMatrix.needsUpdate = true;
    }
  }

  public dispose(): void {
    for (const b of this.allBatches) {
      b.dispose();
    }
  }
}
