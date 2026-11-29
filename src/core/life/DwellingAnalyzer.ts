import { getPrefabMetadata } from '../../render/prefabs/PrefabCatalog';
import { ChunkedWorld } from '../world/ChunkedWorld';
import { PlacedEntity, SEA_LEVEL_STEPS, SurfaceMaterial } from '../world/types';

export const MAX_ISLAND_VILLAGERS = 24;

export interface HabitableDwelling {
  id: string;
  kind: 'cottage' | 'landmark' | 'timber_construction';
  villagerCapacity: number;
  enclosedRoomCount: number;
  roofCount: number;
  spawnWx: number;
  spawnWz: number;
  doorYawRad: number;
}

export type VillagerPoiKind = 'pier' | 'pond' | 'social' | 'flora' | 'path';

export interface VillagerPointOfInterest {
  kind: VillagerPoiKind;
  wx: number;
  wz: number;
  lookAtWx: number;
  lookAtWz: number;
}

export interface IslandLivingCensus {
  dwellings: HabitableDwelling[];
  totalVillagerCapacity: number;
  pointsOfInterest: VillagerPointOfInterest[];
}

export function isWalkableVillagerCell(world: ChunkedWorld, wx: number, wz: number): boolean {
  if (!world.isWithinPlayableBounds(wx, wz)) return false;
  const h = world.getHeight(wx, wz);
  const w = world.getWaterLevel(wx, wz);

  // Check for walkable bridges, piers, or ground-level timber decks/arches
  const baseEnt = world.getEntityAt(wx, wz, 0);
  if (
    baseEnt &&
    (baseEnt.prefabId === 'wood_bridge' ||
      baseEnt.prefabId === 'wooden_pier' ||
      baseEnt.prefabId === 'timber_deck' ||
      baseEnt.prefabId === 'timber_arch')
  ) {
    return true;
  }

  // Also check 2x2 snapped anchor for modular decks/arches
  const snapEnt = world.getEntityAt(wx & ~1, wz & ~1, 0);
  if (snapEnt && (snapEnt.prefabId === 'timber_deck' || snapEnt.prefabId === 'timber_arch')) {
    return true;
  }

  if (h < SEA_LEVEL_STEPS || w > h) return false;

  // Avoid walking right through solid trees, boulders, or enclosed building footprints
  if (baseEnt) {
    const meta = getPrefabMetadata(baseEnt.prefabId);
    if (meta && !meta.isModularTimber && baseEnt.prefabId !== 'wildflowers' && baseEnt.prefabId !== 'lantern') {
      return false;
    }
  }
  if (snapEnt && (snapEnt.prefabId === 'timber_room' || snapEnt.prefabId === 'timber_door')) {
    return false;
  }

  return true;
}

function findNearestWalkableCell(
  world: ChunkedWorld,
  originWx: number,
  originWz: number,
  maxRadius = 5
): { wx: number; wz: number } | null {
  for (let r = 0; r <= maxRadius; r++) {
    for (let dz = -r; dz <= r; dz++) {
      for (let dx = -r; dx <= r; dx++) {
        if (Math.max(Math.abs(dx), Math.abs(dz)) !== r) continue;
        if (isWalkableVillagerCell(world, originWx + dx, originWz + dz)) {
          return { wx: originWx + dx, wz: originWz + dz };
        }
      }
    }
  }
  return null;
}

function roomCountToVillagers(enclosedRoomCount: number): number {
  if (enclosedRoomCount <= 0) return 0;
  if (enclosedRoomCount <= 2) return 1;
  if (enclosedRoomCount <= 4) return 2;
  if (enclosedRoomCount <= 7) return 3;
  if (enclosedRoomCount <= 11) return 4;
  return 5;
}

/**
 * Analyzes all standalone cottages, landmarks, and 3D-connected modular wooden structures
 * to compute habitable dwelling capacities and island-wide villager Points of Interest (POIs).
 */
export function analyzeIslandDwellingsAndPois(world: ChunkedWorld): IslandLivingCensus {
  const dwellings: HabitableDwelling[] = [];
  const pointsOfInterest: VillagerPointOfInterest[] = [];

  const allEntities = world.getAllEntities();
  const timberByKey = new Map<string, PlacedEntity>();

  for (const ent of allEntities) {
    const meta = getPrefabMetadata(ent.prefabId);
    if (!meta) continue;

    if (meta.isModularTimber) {
      const layer = ent.stackLevel ?? 0;
      timberByKey.set(`${ent.wx},${ent.wz},${layer}`, ent);
      continue;
    }

    const rotAngle = (ent.rotationQuarterTurns * Math.PI) / 2;
    const frontDx = Math.round(Math.sin(rotAngle) * 3);
    const frontDz = Math.round(Math.cos(rotAngle) * 3);

    if (ent.prefabId === 'cottage') {
      const step = findNearestWalkableCell(world, ent.wx + frontDx, ent.wz + frontDz, 5);
      if (step) {
        dwellings.push({
          id: `dwelling_${ent.id}`,
          kind: 'cottage',
          villagerCapacity: 2,
          enclosedRoomCount: 3,
          roofCount: 1,
          spawnWx: step.wx,
          spawnWz: step.wz,
          doorYawRad: rotAngle,
        });
        pointsOfInterest.push({
          kind: 'social',
          wx: step.wx,
          wz: step.wz,
          lookAtWx: ent.wx,
          lookAtWz: ent.wz,
        });
      }
    } else if (ent.prefabId === 'windmill' || ent.prefabId === 'lighthouse') {
      const step = findNearestWalkableCell(world, ent.wx + frontDx, ent.wz + frontDz, 5);
      if (step) {
        dwellings.push({
          id: `dwelling_${ent.id}`,
          kind: 'landmark',
          villagerCapacity: 1,
          enclosedRoomCount: 2,
          roofCount: 1,
          spawnWx: step.wx,
          spawnWz: step.wz,
          doorYawRad: rotAngle,
        });
      }
    } else if (ent.prefabId === 'wooden_pier') {
      pointsOfInterest.push({
        kind: 'pier',
        wx: ent.wx,
        wz: ent.wz,
        lookAtWx: ent.wx + frontDx,
        lookAtWz: ent.wz + frontDz,
      });
    } else if (ent.prefabId === 'gazebo' || ent.prefabId === 'lantern') {
      const spot = findNearestWalkableCell(world, ent.wx + 2, ent.wz + 2, 4);
      if (spot) {
        pointsOfInterest.push({
          kind: 'social',
          wx: spot.wx,
          wz: spot.wz,
          lookAtWx: ent.wx,
          lookAtWz: ent.wz,
        });
      }
    } else if (
      ent.prefabId === 'wildflowers' ||
      ent.prefabId === 'cherry_tree' ||
      ent.prefabId === 'willow_tree' ||
      ent.prefabId === 'oak_tree'
    ) {
      const spot = findNearestWalkableCell(world, ent.wx + 2, ent.wz, 3);
      if (spot && pointsOfInterest.length < 48) {
        pointsOfInterest.push({
          kind: 'flora',
          wx: spot.wx,
          wz: spot.wz,
          lookAtWx: ent.wx,
          lookAtWz: ent.wz,
        });
      }
    }
  }

  // 3D Flood-Fill Connected Modular Timber Structures
  const visitedTimber = new Set<string>();
  const neighborOffsets3D: ReadonlyArray<[number, number, number]> = [
    [2, 0, 0],
    [-2, 0, 0],
    [0, 2, 0],
    [0, -2, 0],
    [0, 0, 1],
    [0, 0, -1],
    // Diagonal/vertical roof-to-wall connectivity on stepped assemblies
    [2, 0, 1],
    [-2, 0, 1],
    [0, 2, 1],
    [0, -2, 1],
    [2, 0, -1],
    [-2, 0, -1],
    [0, 2, -1],
    [0, -2, -1],
  ];

  let timberClusterIdx = 1;
  for (const [startKey, startEnt] of timberByKey.entries()) {
    if (visitedTimber.has(startKey)) continue;

    const queue: PlacedEntity[] = [startEnt];
    visitedTimber.add(startKey);
    const component: PlacedEntity[] = [];

    while (queue.length > 0) {
      const cur = queue.pop()!;
      component.push(cur);
      const cl = cur.stackLevel ?? 0;

      for (const [dx, dz, dl] of neighborOffsets3D) {
        const nKey = `${cur.wx + dx},${cur.wz + dz},${cl + dl}`;
        if (visitedTimber.has(nKey)) continue;
        const nEnt = timberByKey.get(nKey);
        if (nEnt) {
          visitedTimber.add(nKey);
          queue.push(nEnt);
        }
      }
    }

    let enclosedRoomCount = 0;
    let roofCount = 0;
    let preferredEntry: PlacedEntity | null = null;

    for (const part of component) {
      const meta = getPrefabMetadata(part.prefabId);
      if (!meta) continue;
      if (meta.tags.includes('timber_room_unit')) {
        enclosedRoomCount++;
      }
      if (meta.tags.includes('timber_roof')) {
        roofCount++;
      }
      if (part.prefabId === 'timber_door' && (!preferredEntry || (part.stackLevel ?? 0) < (preferredEntry.stackLevel ?? 9))) {
        preferredEntry = part;
      } else if (part.prefabId === 'timber_stairs' && !preferredEntry) {
        preferredEntry = part;
      }
      if (part.prefabId === 'timber_deck' && (part.stackLevel ?? 0) === 0 && pointsOfInterest.length < 56) {
        pointsOfInterest.push({
          kind: 'pier',
          wx: part.wx,
          wz: part.wz,
          lookAtWx: part.wx + 2,
          lookAtWz: part.wz + 2,
        });
      }
    }

    // Habitable Dwelling Rule: at least 1 enclosed room AND at least 1 roof cap!
    if (enclosedRoomCount >= 1 && roofCount >= 1) {
      const anchor = preferredEntry ?? component[0];
      const rot = (anchor.rotationQuarterTurns * Math.PI) / 2;
      const fDx = Math.round(Math.sin(rot) * 2);
      const fDz = Math.round(Math.cos(rot) * 2);
      const step =
        findNearestWalkableCell(world, anchor.wx + fDx, anchor.wz + fDz, 5) ??
        findNearestWalkableCell(world, anchor.wx, anchor.wz, 6);

      if (step) {
        const cap = roomCountToVillagers(enclosedRoomCount);
        dwellings.push({
          id: `timber_dwelling_${timberClusterIdx++}_${anchor.wx}_${anchor.wz}`,
          kind: 'timber_construction',
          villagerCapacity: cap,
          enclosedRoomCount,
          roofCount,
          spawnWx: step.wx,
          spawnWz: step.wz,
          doorYawRad: rot,
        });
      }
    }
  }

  // Sample pond banks & cobblestone paths as scenic strolling POIs
  let sampledPondPois = 0;
  let sampledPathPois = 0;
  const b = world.getPlayableBounds();
  for (let wz = b.minZ + 4; wz <= b.maxZ - 4; wz += 5) {
    for (let wx = b.minX + 4; wx <= b.maxX - 4; wx += 5) {
      const h = world.getHeight(wx, wz);
      const w = world.getWaterLevel(wx, wz);
      const mat = world.getMaterial(wx, wz);

      if (sampledPathPois < 12 && h >= SEA_LEVEL_STEPS && w <= h && mat === SurfaceMaterial.CobblePath) {
        pointsOfInterest.push({
          kind: 'path',
          wx,
          wz,
          lookAtWx: wx + 1,
          lookAtWz: wz + 1,
        });
        sampledPathPois++;
      } else if (sampledPondPois < 8 && w > h && (w > SEA_LEVEL_STEPS || mat === SurfaceMaterial.PondBed)) {
        const bank = findNearestWalkableCell(world, wx, wz, 4);
        if (bank) {
          pointsOfInterest.push({
            kind: 'pond',
            wx: bank.wx,
            wz: bank.wz,
            lookAtWx: wx,
            lookAtWz: wz,
          });
          sampledPondPois++;
        }
      }
    }
  }

  let totalVillagerCapacity = 0;
  for (const d of dwellings) {
    totalVillagerCapacity += d.villagerCapacity;
  }
  totalVillagerCapacity = Math.min(MAX_ISLAND_VILLAGERS, totalVillagerCapacity);

  return {
    dwellings,
    totalVillagerCapacity,
    pointsOfInterest,
  };
}
