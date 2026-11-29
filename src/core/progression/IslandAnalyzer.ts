import { getPrefabMetadata, PrefabTag } from '../../render/prefabs/PrefabCatalog';
import { ChunkedWorld } from '../world/ChunkedWorld';
import {
  BLOCK_WORLD_SIZE,
  CHUNK_SIZE,
  HEIGHT_STEP_UNIT,
  SEA_LEVEL_STEPS,
  SurfaceMaterial,
} from '../world/types';

export interface NumericIslandMetrics {
  landAreaUnits: number;          // Dry land area in 1x1 world-unit squares
  pondAreaUnits: number;          // Perched freshwater pond area in 1x1 world-unit squares
  pathAndBridgeUnits: number;     // Cobblestone path + wooden footbridge coverage
  maxElevationUnits: number;      // Highest terrain peak above sea level (world units)
  natureCount: number;            // Trees + flowers + rocks + pond flora
  buildingCount: number;          // Cottages + piers + lanterns + landmarks
  landmarkCount: number;          // Windmills + lighthouses + gazebos
  watercraftCount: number;        // Rowboats
}

export interface IslandSnapshotMetrics extends NumericIslandMetrics {
  tagCounts: Record<PrefabTag, number>;
  hasHilltopBuilding: boolean;
  hasWaterfrontPier: boolean;
  hasPondFlora: boolean;
}

const CELL_AREA = BLOCK_WORLD_SIZE * BLOCK_WORLD_SIZE; // 0.0625 world sq units per 0.25u block

export function analyzeIsland(world: ChunkedWorld): IslandSnapshotMetrics {
  let dryCells = 0;
  let pondCells = 0;
  let pathCells = 0;
  let maxHeightSteps = SEA_LEVEL_STEPS;

  for (const chunk of world.getAllChunks()) {
    const len = CHUNK_SIZE * CHUNK_SIZE;
    for (let i = 0; i < len; i++) {
      const h = chunk.heights[i];
      const w = chunk.waterLevels[i];
      const m = chunk.materials[i] as SurfaceMaterial;

      if (h > maxHeightSteps) {
        maxHeightSteps = h;
      }
      if (h >= SEA_LEVEL_STEPS && w <= h) {
        dryCells++;
        if (m === SurfaceMaterial.CobblePath || m === SurfaceMaterial.WoodDeck) {
          pathCells++;
        }
      } else if (w > h && (w > SEA_LEVEL_STEPS || m === SurfaceMaterial.PondBed)) {
        pondCells++;
      }
    }
  }

  const tagCounts: Record<PrefabTag, number> = {
    tree: 0,
    flower: 0,
    pond_flora: 0,
    rock: 0,
    cottage: 0,
    building: 0,
    landmark: 0,
    watercraft: 0,
    pier: 0,
    bridge: 0,
    light: 0,
    timber_module: 0,
    timber_room_unit: 0,
    timber_roof: 0,
  };

  let hasHilltopBuilding = false;
  let hasWaterfrontPier = false;
  let hasPondFlora = false;

  for (const ent of world.getAllEntities()) {
    const meta = getPrefabMetadata(ent.prefabId);
    if (!meta) continue;
    for (const tag of meta.tags) {
      tagCounts[tag] = (tagCounts[tag] ?? 0) + 1;
    }

    const h = world.getHeight(ent.wx, ent.wz);
    const w = world.getWaterLevel(ent.wx, ent.wz);
    if (meta.tags.includes('building') && h >= SEA_LEVEL_STEPS + 18) {
      hasHilltopBuilding = true;
    }
    if (meta.tags.includes('pier')) {
      hasWaterfrontPier = true;
    }
    if (
      meta.tags.includes('pond_flora') &&
      w > h &&
      (w > SEA_LEVEL_STEPS || world.getMaterial(ent.wx, ent.wz) === SurfaceMaterial.PondBed)
    ) {
      hasPondFlora = true;
    }
  }

  const natureCount = tagCounts.tree + tagCounts.flower + tagCounts.rock;
  const buildingCount = tagCounts.building;
  const landmarkCount = tagCounts.landmark;
  const watercraftCount = tagCounts.watercraft;
  const bridgeUnits = tagCounts.bridge * 0.25;

  return {
    landAreaUnits: Number((dryCells * CELL_AREA).toFixed(1)),
    pondAreaUnits: Number((pondCells * CELL_AREA).toFixed(1)),
    pathAndBridgeUnits: Number((pathCells * CELL_AREA + bridgeUnits).toFixed(1)),
    maxElevationUnits: Number(((maxHeightSteps - SEA_LEVEL_STEPS) * HEIGHT_STEP_UNIT).toFixed(2)),
    natureCount,
    buildingCount,
    landmarkCount,
    watercraftCount,
    tagCounts,
    hasHilltopBuilding,
    hasWaterfrontPier,
    hasPondFlora,
  };
}
