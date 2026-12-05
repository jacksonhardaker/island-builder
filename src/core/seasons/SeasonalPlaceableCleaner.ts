import { getPrefabMetadata, isPrefabAvailableInSeason } from '../../render/prefabs/PrefabCatalog';
import { SavedIslandRecord } from '../../storage/IslandSaveStore';
import { ChunkedWorld } from '../world/ChunkedWorld';
import { SerializedWorld } from '../world/types';
import { SeasonThemeId } from './SeasonalEventManager';

/**
 * Returns true if the prefab is either non-seasonal or matches the currently active season.
 */
export function isSeasonalPlaceableAllowed(
  prefabId: string,
  activeSeason: SeasonThemeId
): boolean {
  const meta = getPrefabMetadata(prefabId);
  if (!meta) return true;
  return isPrefabAvailableInSeason(meta, activeSeason);
}

/**
 * Permanently removes all placed seasonal entities from a live ChunkedWorld whose
 * seasonalTheme does not match activeSeason. Returns the number of removed entities.
 */
export function clearSeasonalPlaceablesFromWorld(
  world: ChunkedWorld,
  activeSeason: SeasonThemeId
): number {
  const snapshot = world.getAllEntities().slice();
  let removed = 0;

  for (const ent of snapshot) {
    if (!isSeasonalPlaceableAllowed(ent.prefabId, activeSeason)) {
      if (world.removeEntityAt(ent.wx, ent.wz, ent.stackLevel ?? 0)) {
        removed++;
      }
    }
  }

  return removed;
}

/**
 * Permanently strips incompatible seasonal placeables from a SerializedWorld snapshot.
 */
export function clearSeasonalPlaceablesFromSerializedWorld(
  serialized: SerializedWorld,
  activeSeason: SeasonThemeId
): { cleaned: SerializedWorld; removedCount: number } {
  let removedCount = 0;
  let anyChunkChanged = false;

  const nextChunks = serialized.chunks.map((chunk) => {
    if (!chunk.entities || chunk.entities.length === 0) return chunk;
    const filtered = chunk.entities.filter((ent) => {
      const keep = isSeasonalPlaceableAllowed(ent.prefabId, activeSeason);
      if (!keep) removedCount++;
      return keep;
    });
    if (filtered.length === chunk.entities.length) return chunk;
    anyChunkChanged = true;
    return {
      ...chunk,
      entities: filtered,
    };
  });

  if (!anyChunkChanged) {
    return { cleaned: serialized, removedCount: 0 };
  }

  return {
    cleaned: {
      ...serialized,
      chunks: nextChunks,
    },
    removedCount,
  };
}

/**
 * Cleanup job that runs whenever the active season changes (or on boot/import):
 * permanently clears all incompatible seasonal placeables from every saved island
 * and persists the updated island records so switching back to that season later
 * will never bring the cleared seasonal placeables back.
 */
export async function clearSeasonalPlaceablesAcrossIslands(
  islands: SavedIslandRecord[],
  activeSeason: SeasonThemeId,
  saveSlot: (record: SavedIslandRecord) => Promise<void>
): Promise<{ totalRemoved: number; modifiedSlotIds: string[] }> {
  let totalRemoved = 0;
  const modifiedSlotIds: string[] = [];

  for (let i = 0; i < islands.length; i++) {
    const rec = islands[i];
    const { cleaned, removedCount } = clearSeasonalPlaceablesFromSerializedWorld(
      rec.world,
      activeSeason
    );
    if (removedCount > 0) {
      const updated: SavedIslandRecord = {
        ...rec,
        updatedAt: Date.now(),
        world: cleaned,
      };
      islands[i] = updated;
      await saveSlot(updated);
      totalRemoved += removedCount;
      modifiedSlotIds.push(rec.slotId);
    }
  }

  return { totalRemoved, modifiedSlotIds };
}
