import * as THREE from 'three';
import {
  ArchipelagoIslandPlacement,
  ArchipelagoLayoutResult,
  computeArchipelagoLayout,
} from '../core/world/ArchipelagoLayout';
import { DEFAULT_BIOME_ID, IslandBiomeId } from '../core/world/BiomeDefinitions';
import { ChunkedWorld } from '../core/world/ChunkedWorld';
import {
  SEA_LEVEL_STEPS,
  stepsToWorldY,
  SurfaceMaterial,
} from '../core/world/types';
import { getPrefabMetadata } from './prefabs/PrefabCatalog';
import { SavedIslandRecord } from '../storage/IslandSaveStore';

export interface ArchipelagoIslandMarker extends ArchipelagoIslandPlacement {
  biomeId: IslandBiomeId;
  highestUnlockedTier: number;
  labelAnchorWorldY: number;
  dryCellCount: number;
}

export interface BuiltArchipelagoScene {
  world: ChunkedWorld;
  layout: ArchipelagoLayoutResult;
  markers: ArchipelagoIslandMarker[];
  propMiniatureScale: number;
  resolveBiomeAt: (wx: number, wz: number) => IslandBiomeId;
}

function entityPriority(prefabId: string): number {
  if (prefabId === 'lighthouse' || prefabId === 'windmill' || prefabId === 'gazebo') return 100;
  if (prefabId === 'cottage') return 90;
  if (prefabId.startsWith('timber_')) return 80;
  if (prefabId === 'wooden_pier' || prefabId === 'rowboat') return 65;
  if (prefabId === 'lantern') return 55;
  if (prefabId.endsWith('_tree')) return 40;
  return 15;
}

interface MeasuredIslandSource {
  rec: SavedIslandRecord;
  src: ChunkedWorld;
  centerX: number;
  centerZ: number;
  radiusCells: number;
}

function measureIslandFootprint(rec: SavedIslandRecord): MeasuredIslandSource {
  const src = ChunkedWorld.fromJSON(rec.world);
  const half = src.playableHalfExtent;
  let minX = Infinity;
  let maxX = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;

  // Coarse 2-cell scan finds exact landmass bounds quickly
  for (let wz = -half; wz <= half; wz += 2) {
    for (let wx = -half; wx <= half; wx += 2) {
      const h = src.getHeight(wx, wz);
      const w = src.getWaterLevel(wx, wz);
      if (h >= SEA_LEVEL_STEPS || (w > SEA_LEVEL_STEPS && w > h)) {
        if (wx < minX) minX = wx;
        if (wx > maxX) maxX = wx;
        if (wz < minZ) minZ = wz;
        if (wz > maxZ) maxZ = wz;
      }
    }
  }

  if (!Number.isFinite(minX)) {
    return { rec, src, centerX: 0, centerZ: 0, radiusCells: 22 };
  }

  const centerX = Math.round((minX + maxX) * 0.5);
  const centerZ = Math.round((minZ + maxZ) * 0.5);
  let maxDistSq = 0;

  for (let wz = minZ; wz <= maxZ; wz += 2) {
    for (let wx = minX; wx <= maxX; wx += 2) {
      const h = src.getHeight(wx, wz);
      const w = src.getWaterLevel(wx, wz);
      if (h >= SEA_LEVEL_STEPS || (w > SEA_LEVEL_STEPS && w > h)) {
        const dSq = (wx - centerX) * (wx - centerX) + (wz - centerZ) * (wz - centerZ);
        if (dSq > maxDistSq) maxDistSq = dSq;
      }
    }
  }

  // Include +4 source cells for coastal shoal & sand rim
  const radiusCells = Math.max(18, Math.ceil(Math.sqrt(maxDistSq)) + 4);
  return { rec, src, centerX, centerZ, radiusCells };
}

/**
 * Synthesizes a single composite ChunkedWorld containing faithful downsampled 3D voxel miniatures
 * of every saved island in the player's archipelago, complete with beaches, hills, ponds, landmarks,
 * modular timber buildings, and animated SmoothWaterSystem coastal surf rings!
 */
export function buildArchipelagoScene(
  islands: ReadonlyArray<SavedIslandRecord>,
  viewportAspect = 1.4
): BuiltArchipelagoScene {
  const measured = islands.map((rec) => measureIslandFootprint(rec));
  const layout = computeArchipelagoLayout(
    measured.map((m) => ({
      slotId: m.rec.slotId,
      name: m.rec.name,
      radiusCells: m.radiusCells,
    })),
    viewportAspect
  );
  const k = layout.downsampleFactor;
  const world = new ChunkedWorld(128);
  const propMiniatureScale = Math.max(0.2, 1.32 / k); // ~0.33x at k=4
  const elevCompress = k * 0.72;

  const markers: ArchipelagoIslandMarker[] = [];
  const cellBiomes = new Map<number, IslandBiomeId>();
  const biomeCellKey = (x: number, z: number): number => ((x + 512) << 11) | (z + 512);

  for (let idx = 0; idx < measured.length; idx++) {
    const { rec, src, centerX, centerZ, radiusCells } = measured[idx];
    const pl = layout.placements[idx];
    const biomeId: IslandBiomeId = rec.biomeId ?? DEFAULT_BIOME_ID;

    const coarseHalf = Math.ceil((radiusCells + k) / k);
    let maxMiniSteps = SEA_LEVEL_STEPS + 4;
    let dryCellCount = 0;

    for (let dz = -coarseHalf; dz <= coarseHalf; dz++) {
      for (let dx = -coarseHalf; dx <= coarseHalf; dx++) {
        const tx = pl.cellOffsetX + dx;
        const tz = pl.cellOffsetZ + dz;
        if (!world.isWithinPlayableBounds(tx, tz)) continue;

        let maxDryH = 0;
        let maxShoalH = 0;
        let drySamples = 0;
        let pondSamples = 0;
        let maxPondW = 0;
        const matCounts = new Int16Array(8);

        const baseSx = centerX + dx * k;
        const baseSz = centerZ + dz * k;
        for (let sz = 0; sz < k; sz++) {
          for (let sx = 0; sx < k; sx++) {
            const wx = baseSx + sx;
            const wz = baseSz + sz;
            const h = src.getHeight(wx, wz);
            const w = src.getWaterLevel(wx, wz);
            const m = src.getMaterial(wx, wz);

            if (w > SEA_LEVEL_STEPS && w > h) {
              pondSamples++;
              if (w > maxPondW) maxPondW = w;
            } else if (h >= SEA_LEVEL_STEPS && w <= h) {
              drySamples++;
              if (h > maxDryH) maxDryH = h;
              matCounts[m] += m === SurfaceMaterial.CobblePath ? 3 : 1;
            } else if (h > maxShoalH) {
              maxShoalH = h;
            }
          }
        }

        const threshold = Math.max(2, Math.floor((k * k) * 0.3));
        if (pondSamples >= threshold && maxPondW > SEA_LEVEL_STEPS) {
          const miniW =
            SEA_LEVEL_STEPS + Math.max(2, Math.round((maxPondW - SEA_LEVEL_STEPS) / elevCompress));
          const miniH = miniW - 2;
          if (miniW > maxMiniSteps) maxMiniSteps = miniW;
          world.setCell(tx, tz, {
            height: miniH,
            waterLevel: miniW,
            material: SurfaceMaterial.PondBed,
          });
          cellBiomes.set(biomeCellKey(tx, tz), biomeId);
          dryCellCount++;
        } else if (drySamples >= threshold && maxDryH >= SEA_LEVEL_STEPS) {
          const miniH =
            SEA_LEVEL_STEPS + Math.round((maxDryH - SEA_LEVEL_STEPS) / elevCompress);
          if (miniH > maxMiniSteps) maxMiniSteps = miniH;

          let bestMat = SurfaceMaterial.Grass;
          let bestScore = -1;
          for (let m = 0; m < 8; m++) {
            if (matCounts[m] > bestScore) {
              bestScore = matCounts[m];
              bestMat = m as SurfaceMaterial;
            }
          }
          if (miniH === SEA_LEVEL_STEPS && bestMat === SurfaceMaterial.Grass && drySamples < k * k * 0.65) {
            bestMat = SurfaceMaterial.Sand;
          }

          world.setCell(tx, tz, {
            height: miniH,
            waterLevel: 0,
            material: bestMat,
          });
          cellBiomes.set(biomeCellKey(tx, tz), biomeId);
          dryCellCount++;
        } else if (maxDryH >= SEA_LEVEL_STEPS || maxShoalH > 2) {
          const refShoal = maxDryH >= SEA_LEVEL_STEPS ? SEA_LEVEL_STEPS - 1 : maxShoalH;
          const miniShoal = Math.max(
            2,
            SEA_LEVEL_STEPS - Math.max(1, Math.round((SEA_LEVEL_STEPS - refShoal) * 0.65))
          );
          if (miniShoal > world.getHeight(tx, tz)) {
            world.setCell(tx, tz, {
              height: miniShoal,
              waterLevel: SEA_LEVEL_STEPS,
              material: SurfaceMaterial.Sand,
            });
            cellBiomes.set(biomeCellKey(tx, tz), biomeId);
          }
        }
      }
    }

    // Populate miniature landmarks, modular cabins & trees sorted by visual importance
    const entities = src
      .getAllEntities()
      .slice()
      .sort((a, b) => {
        const pa = entityPriority(a.prefabId);
        const pb = entityPriority(b.prefabId);
        if (pb !== pa) return pb - pa;
        return (a.stackLevel ?? 0) - (b.stackLevel ?? 0);
      });

    let miniEntCounter = 1;
    for (const ent of entities) {
      if (ent.prefabId === 'wildflowers' || ent.prefabId === 'lily_pad' || ent.prefabId === 'reeds') {
        continue; // Keep miniature islands crisp & uncluttered at archipelago zoom
      }
      const meta = getPrefabMetadata(ent.prefabId);
      if (!meta) continue;

      const tx = pl.cellOffsetX + Math.round((ent.wx - centerX) / k);
      const tz = pl.cellOffsetZ + Math.round((ent.wz - centerZ) / k);
      if (!world.isWithinPlayableBounds(tx, tz)) continue;

      const th = world.getHeight(tx, tz);
      const tw = world.getWaterLevel(tx, tz);
      if (meta.surfaceRule === 'dry_land' && (th < SEA_LEVEL_STEPS || tw > th)) continue;
      if (meta.surfaceRule === 'water_only' && tw <= th) continue;

      const layer = ent.stackLevel ?? 0;
      if (world.getEntityAt(tx, tz, layer)) continue;

      // Avoid packing two non-modular props into the exact same coarse cell
      if (!meta.isModularTimber && layer === 0 && world.getEntityAt(tx, tz)) continue;

      world.setEntityAt({
        id: `arch_${idx}_${miniEntCounter++}`,
        prefabId: ent.prefabId,
        wx: tx,
        wz: tz,
        rotationQuarterTurns: ent.rotationQuarterTurns,
        scaleSeed: ent.scaleSeed,
        stackLevel: layer,
        baseYSteps: meta.isModularTimber ? th + layer * 1.35 : undefined,
        materialPackId: ent.materialPackId,
      });
    }

    markers.push({
      ...pl,
      biomeId,
      highestUnlockedTier: rec.highestUnlockedTier,
      labelAnchorWorldY: stepsToWorldY(maxMiniSteps) + 0.85,
      dryCellCount,
    });
  }

  const resolveBiomeAt = (wx: number, wz: number): IslandBiomeId => {
    const direct = cellBiomes.get(biomeCellKey(wx, wz));
    if (direct) return direct;
    let bestBiome: IslandBiomeId = DEFAULT_BIOME_ID;
    let bestDistSq = Infinity;
    for (const m of markers) {
      const dx = wx - m.cellOffsetX;
      const dz = wz - m.cellOffsetZ;
      const dSq = dx * dx + dz * dz;
      if (dSq < bestDistSq) {
        bestDistSq = dSq;
        bestBiome = m.biomeId;
      }
    }
    return bestBiome;
  };

  return {
    world,
    layout,
    markers,
    propMiniatureScale,
    resolveBiomeAt,
  };
}

/**
 * Raycasts a pointer ray against the archipelago islands (terrain heightfield + generous shoreline disc).
 */
export function pickArchipelagoIsland(
  rayOrigin: THREE.Vector3,
  rayDir: THREE.Vector3,
  built: BuiltArchipelagoScene
): string | null {
  if (Math.abs(rayDir.y) < 0.0001 || rayDir.y >= 0) return null;

  const targetY = stepsToWorldY(SEA_LEVEL_STEPS) + 0.12;
  const t = (targetY - rayOrigin.y) / rayDir.y;
  if (t <= 0) return null;

  const hitX = rayOrigin.x + rayDir.x * t;
  const hitZ = rayOrigin.z + rayDir.z * t;

  let bestSlotId: string | null = null;
  let bestDist = Infinity;

  for (const m of built.markers) {
    const dist = Math.hypot(hitX - m.worldX, hitZ - m.worldZ);
    if (dist <= m.hitRadiusWorld && dist < bestDist) {
      bestDist = dist;
      bestSlotId = m.slotId;
    }
  }

  return bestSlotId;
}
