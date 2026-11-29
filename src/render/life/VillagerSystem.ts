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

/**
 * Bounded path-biased A* search (prefers CobblePath, WoodDeck, bridges & piers 3x!).
 */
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
    // Pop lowest f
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

  private readonly bodyBatch: THREE.InstancedMesh;
  private readonly headBatch: THREE.InstancedMesh;
  private readonly agents: VillagerAgent[] = [];
  private census: IslandLivingCensus = {
    dwellings: [],
    totalVillagerCapacity: 0,
    pointsOfInterest: [],
  };

  private readonly dummy = new THREE.Object3D();
  private readonly colorScratch = new THREE.Color();
  private agentCounter = 1;

  constructor(catalog: VoxelPrefabCatalog, sharedMaterial: THREE.Material) {
    const bodyGeo = catalog.getGeometry('villager_body')!;
    const headGeo = catalog.getGeometry('villager_head')!;

    this.bodyBatch = new THREE.InstancedMesh(bodyGeo, sharedMaterial, MAX_ISLAND_VILLAGERS);
    this.bodyBatch.castShadow = true;
    this.bodyBatch.receiveShadow = true;
    this.bodyBatch.frustumCulled = false;

    this.headBatch = new THREE.InstancedMesh(headGeo, sharedMaterial, MAX_ISLAND_VILLAGERS);
    this.headBatch.castShadow = true;
    this.headBatch.receiveShadow = true;
    this.headBatch.frustumCulled = false;

    // Initialize instanceColor buffer on bodyBatch
    this.colorScratch.set('#ffffff');
    for (let i = 0; i < MAX_ISLAND_VILLAGERS; i++) {
      this.bodyBatch.setColorAt(i, this.colorScratch);
    }
    if (this.bodyBatch.instanceColor) this.bodyBatch.instanceColor.needsUpdate = true;

    this.group.add(this.bodyBatch, this.headBatch);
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

    // Reconcile per-dwelling villager counts smoothly without resetting existing villagers!
    const desiredByDwelling = new Map<string, { dwelling: HabitableDwelling; count: number }>();
    let budgetLeft = MAX_ISLAND_VILLAGERS;
    for (const d of this.census.dwellings) {
      if (budgetLeft <= 0) break;
      const count = Math.min(budgetLeft, d.villagerCapacity);
      desiredByDwelling.set(d.id, { dwelling: d, count });
      budgetLeft -= count;
    }

    // Keep valid existing villagers up to each dwelling's capacity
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

    // Spawn new villagers for newly completed / expanded dwellings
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
          scaleVisibility: 1.0,
        });
      }
    }

    this.agents.length = 0;
    this.agents.push(...nextAgents);

    // Sync tunic colors
    for (let i = 0; i < this.agents.length; i++) {
      this.colorScratch.set(this.agents[i].tunicColorHex);
      this.bodyBatch.setColorAt(i, this.colorScratch);
    }
    if (this.bodyBatch.instanceColor) this.bodyBatch.instanceColor.needsUpdate = true;
    this.hideUnusedInstances(this.agents.length);
  }

  private hideUnusedInstances(activeCount: number): void {
    this.dummy.position.set(0, -25, 0);
    this.dummy.scale.setScalar(0.0001);
    this.dummy.updateMatrix();
    for (let i = activeCount; i < MAX_ISLAND_VILLAGERS; i++) {
      this.bodyBatch.setMatrixAt(i, this.dummy.matrix);
      this.headBatch.setMatrixAt(i, this.dummy.matrix);
    }
    this.bodyBatch.instanceMatrix.needsUpdate = true;
    this.headBatch.instanceMatrix.needsUpdate = true;
  }

  private chooseNextDestination(ag: VillagerAgent, world: ChunkedWorld, isEvening: boolean): void {
    // Every 3–4 outings, stroll back home for a cozy rest indoors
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
      // Weight social lanterns/gazebos higher in the evening!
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

    // Fallback: pleasant nearby island stroll within 14 cells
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
    ag.timerSec = 3.0 + Math.random() * 3.0;
  }

  public update(dt: number, elapsedSeconds: number, world: ChunkedWorld | null, timeOfDay: number): void {
    if (!world || this.agents.length === 0) return;

    const isEvening = timeOfDay >= 0.62 || timeOfDay <= 0.12;

    for (let i = 0; i < this.agents.length; i++) {
      const ag = this.agents[i];
      let walkBobY = 0;
      let walkRollZ = 0;
      let headTurnOffset = 0;

      if (ag.activity === 'resting_indoors') {
        ag.scaleVisibility = Math.max(0.001, ag.scaleVisibility - dt * 2.8);
        ag.timerSec -= dt;
        if (ag.timerSec <= 0) {
          ag.activity = 'interacting';
          ag.timerSec = 1.2;
        }
      } else {
        ag.scaleVisibility = Math.min(1.0, ag.scaleVisibility + dt * 2.8);

        if (ag.activity === 'walking') {
          if (ag.pathIndex >= ag.path.length) {
            if (ag.activityKind === 'home') {
              ag.activity = 'resting_indoors';
              ag.timerSec = 5.5 + Math.random() * 3.5;
            } else {
              ag.activity = 'interacting';
              ag.timerSec = 4.0 + Math.random() * 4.5;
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

            ag.walkPhase += dt * 10.5;
            walkBobY = Math.abs(Math.sin(ag.walkPhase)) * 0.032;
            walkRollZ = Math.sin(ag.walkPhase) * 0.085;
          }
        } else {
          // Interacting at pier, pond, flora, or social spot!
          ag.timerSec -= dt;

          // If another villager is within 0.85u, turn toward each other for a friendly chat!
          for (let j = 0; j < this.agents.length; j++) {
            if (i === j) continue;
            const other = this.agents[j];
            if (other.activity === 'resting_indoors') continue;
            const odx = other.worldX - ag.worldX;
            const odz = other.worldZ - ag.worldZ;
            const od = Math.hypot(odx, odz);
            if (od > 0.12 && od < 0.85) {
              ag.targetYaw = Math.atan2(odx, odz);
              walkBobY = Math.max(0, Math.sin(elapsedSeconds * 5.2 + i * 2.1)) * 0.018;
              break;
            }
          }

          headTurnOffset = Math.sin(elapsedSeconds * 1.6 + i * 1.9) * 0.22;

          if (ag.timerSec <= 0) {
            this.chooseNextDestination(ag, world, isEvening);
          }
        }
      }

      // Smoothly interpolate yaw
      let yawDiff = ag.targetYaw - ag.yaw;
      while (yawDiff > Math.PI) yawDiff -= Math.PI * 2;
      while (yawDiff < -Math.PI) yawDiff += Math.PI * 2;
      ag.yaw += yawDiff * Math.min(1, dt * 8.0);

      const s = ag.scaleVisibility * 1.38;
      this.dummy.position.set(ag.worldX, ag.worldY + walkBobY, ag.worldZ);
      this.dummy.rotation.set(0, ag.yaw, walkRollZ);
      this.dummy.scale.setScalar(s);
      this.dummy.updateMatrix();
      this.bodyBatch.setMatrixAt(i, this.dummy.matrix);

      this.dummy.rotation.set(0, ag.yaw + headTurnOffset, walkRollZ * 0.5);
      this.dummy.updateMatrix();
      this.headBatch.setMatrixAt(i, this.dummy.matrix);
    }

    this.bodyBatch.instanceMatrix.needsUpdate = true;
    this.headBatch.instanceMatrix.needsUpdate = true;
  }

  public dispose(): void {
    this.bodyBatch.dispose();
    this.headBatch.dispose();
  }
}
