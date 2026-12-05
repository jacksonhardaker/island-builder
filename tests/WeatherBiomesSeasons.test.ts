import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import {
  parseSeasonQueryOverride,
  resolveActiveSeason,
} from '../src/core/seasons/SeasonalEventManager';
import {
  clearSeasonalPlaceablesAcrossIslands,
  clearSeasonalPlaceablesFromWorld,
} from '../src/core/seasons/SeasonalPlaceableCleaner';
import { placePrefabCommand } from '../src/core/tools/PlacementController';
import { WeatherController } from '../src/core/weather/WeatherController';
import {
  BIOME_CATALOG,
  DEFAULT_BIOME_ID,
  getBiomeSpec,
} from '../src/core/world/BiomeDefinitions';
import { ChunkedWorld } from '../src/core/world/ChunkedWorld';
import { createIslandForBiome } from '../src/core/world/WorldGenerator';
import { buildArchipelagoScene } from '../src/render/ArchipelagoBuilder';
import { VillagerSystem } from '../src/render/life/VillagerSystem';
import { getPrefabMetadata, isPrefabAvailableInSeason } from '../src/render/prefabs/PrefabCatalog';
import { VoxelPrefabCatalog } from '../src/render/prefabs/VoxelPrefabBuilder';
import { SeasonalDecorationSystem } from '../src/render/seasons/SeasonalDecorationSystem';
import { SeasonalSkyAndLifeSystem } from '../src/render/seasons/SeasonalSkyAndLifeSystem';
import { buildChunkTerrainGeometry } from '../src/render/terrain/ChunkVoxelMesher';
import { IslandSaveStore } from '../src/storage/IslandSaveStore';
import { renderBiomeIcon } from '../src/ui/BiomeIcons';

describe('Island Biomes, Dynamic Weather & Epic Seasonal Spectacles', () => {
  it('defines 7 distinct biomes including Misty Bayou and generates valid islands for each', () => {
    expect(BIOME_CATALOG.length).toBe(7);
    expect(BIOME_CATALOG.map((b) => b.id)).toContain('misty_swamp');
    expect(BIOME_CATALOG.map((b) => b.id)).toContain('alpine_snowcap');
    expect(BIOME_CATALOG.map((b) => b.id)).toContain('desert_oasis');

    for (const biome of BIOME_CATALOG) {
      const world = createIslandForBiome(biome.id, 101);
      expect(world.getAllEntities().length).toBeGreaterThan(0);

      const rec = IslandSaveStore.createNewIslandRecord(
        [],
        { highestUnlockedTier: 2, sandboxMode: false },
        101,
        undefined,
        biome.id
      );
      expect(rec.biomeId).toBe(biome.id);

      const roundTripped = IslandSaveStore.parseImportedJson(JSON.stringify(rec), 'imp_1', 'Fallback');
      expect(roundTripped?.biomeId).toBe(biome.id);
    }

    expect(getBiomeSpec('unknown_biome').id).toBe(DEFAULT_BIOME_ID);
  });

  it('transitions dynamic weather smoothly and respects biome weather probabilities', () => {
    const desertWeather = new WeatherController('desert_oasis');
    for (let i = 0; i < 40; i++) {
      expect(desertWeather.pickNextWeather(true)).not.toBe('snow');
    }

    const stormWeather = new WeatherController('misty_swamp');
    stormWeather.setTargetWeather('storm');
    let sawLightning = false;
    for (let s = 0; s < 120; s++) {
      const state = stormWeather.update(0.5);
      expect(state.rainIntensity).toBeGreaterThanOrEqual(0);
      expect(state.rainIntensity).toBeLessThanOrEqual(1);
      expect(state.windStrength).toBeGreaterThan(0);
      if (state.lightningFlash > 0) sawLightning = true;
    }
    expect(stormWeather.getState().current).toBe('storm');
    expect(sawLightning).toBe(true);
  });

  it('resolves December Christmas and October Halloween automatically and honors ?season= query overrides', () => {
    const decDate = new Date(2026, 11, 1); // December 1
    const octDate = new Date(2026, 9, 20); // October 20
    const julDate = new Date(2026, 6, 15); // July 15

    expect(resolveActiveSeason('auto', decDate, '')).toBe('christmas');
    expect(resolveActiveSeason('auto', octDate, '')).toBe('halloween');
    expect(resolveActiveSeason('auto', julDate, '')).toBe('none');

    expect(parseSeasonQueryOverride('?season=christmas')).toBe('christmas');
    expect(parseSeasonQueryOverride('?season=halloween')).toBe('halloween');
    expect(parseSeasonQueryOverride('?season=none')).toBe('none');

    expect(resolveActiveSeason('off', julDate, '?season=christmas')).toBe('christmas');
    expect(resolveActiveSeason('auto', julDate, '?season=halloween')).toBe('halloween');
    expect(resolveActiveSeason('christmas', decDate, '?season=none')).toBe('none');
  });

  it('decorates trees, houses & landmarks across biomes with wind-synced ornaments, gifts, snowmen, pumpkins, ghosts & colored light emitters', () => {
    const catalog = new VoxelPrefabCatalog();
    const mat = new THREE.MeshStandardMaterial();
    const deco = new SeasonalDecorationSystem(catalog, mat);

    const alpineWorld = createIslandForBiome('alpine_snowcap', 42);
    deco.syncFromWorld(alpineWorld, 'christmas', true, 'alpine_snowcap');
    const alpineXmas = deco.getCounts();
    expect(alpineXmas.bulbs).toBeGreaterThan(100);
    expect(alpineXmas.stars).toBeGreaterThan(0);
    expect(alpineXmas.wreaths).toBeGreaterThan(0);
    expect(alpineXmas.gifts).toBeGreaterThan(0);
    expect(alpineXmas.candyCanes).toBeGreaterThan(0);
    expect(alpineXmas.roofSnow).toBeGreaterThan(0);
    expect(alpineXmas.snowmen).toBeGreaterThan(0);
    expect(alpineXmas.lightEmitters).toBeGreaterThan(0);
    deco.update(4.2, 0.85, 1.4);

    // Hot desert biome gets palm candy spirals, wreaths & gifts, while skipping snow caps & snowmen
    const desertWorld = createIslandForBiome('desert_oasis', 42);
    deco.syncFromWorld(desertWorld, 'christmas', true, 'desert_oasis');
    const desertXmas = deco.getCounts();
    expect(desertXmas.bulbs).toBeGreaterThan(60);
    expect(desertXmas.wreaths).toBeGreaterThan(0);
    expect(desertXmas.gifts).toBeGreaterThan(0);
    expect(desertXmas.roofSnow).toBe(0);
    expect(desertXmas.snowmen).toBe(0);

    // Halloween populates grinning pumpkins, hanging ghosts, cobwebs, gravestones & spooky light emitters
    const swampWorld = createIslandForBiome('misty_swamp', 42);
    deco.syncFromWorld(swampWorld, 'halloween', true, 'misty_swamp');
    const swampHw = deco.getCounts();
    expect(swampHw.pumpkins).toBeGreaterThanOrEqual(3);
    expect(swampHw.ghosts).toBeGreaterThan(0);
    expect(swampHw.cobwebs).toBeGreaterThan(0);
    expect(swampHw.gravestones).toBeGreaterThan(0);
    expect(swampHw.lightEmitters).toBeGreaterThan(0);
    deco.update(7.1, 1.0, 1.2);

    // Turning season off cleanly clears everything
    deco.syncFromWorld(swampWorld, 'none', true, 'misty_swamp');
    expect(deco.getCounts().bulbs).toBe(0);
    expect(deco.getCounts().pumpkins).toBe(0);
    expect(deco.getLightEmitters().length).toBe(0);

    deco.dispose();
    catalog.dispose();
    mat.dispose();
  });

  it('triggers flying Santa sleigh / Halloween witch sky set-pieces and dresses villagers in seasonal hats', () => {
    const catalog = new VoxelPrefabCatalog();
    const mat = new THREE.MeshStandardMaterial();
    const sky = new SeasonalSkyAndLifeSystem(catalog, mat);
    const villagers = new VillagerSystem(catalog, mat);
    const world = createIslandForBiome('tropical_atoll', 42);

    let sleighEvents = 0;
    let spookyEvents = 0;
    sky.onSleighFlyby = () => {
      sleighEvents++;
    };
    sky.onSpookyFlyby = () => {
      spookyEvents++;
    };

    sky.syncFromWorld(world, 'christmas', true);
    for (let i = 0; i < 80; i++) sky.update(0.1, i * 0.1, 0.9);
    expect(sleighEvents).toBeGreaterThanOrEqual(1);

    sky.syncFromWorld(world, 'halloween', true);
    for (let i = 0; i < 80; i++) sky.update(0.1, i * 0.1, 0.9);
    expect(spookyEvents).toBeGreaterThanOrEqual(1);

    villagers.hydrateFromWorld(world, undefined, true);
    villagers.setActiveSeason('christmas');
    expect(villagers.getActiveSeason()).toBe('christmas');
    villagers.update(0.1, 1.0, world, 0.65);

    villagers.setActiveSeason('halloween');
    expect(villagers.getActiveSeason()).toBe('halloween');
    villagers.update(0.1, 2.0, world, 0.65);

    villagers.setActiveSeason('none');
    expect(villagers.getActiveSeason()).toBe('none');

    sky.dispose();
    villagers.dispose();
    catalog.dispose();
    mat.dispose();
  });

  it('renders custom pixel-art SVG icons for all biomes and uses snow tiles on Alpine Snowcap terrain', () => {
    const rendered = new Set<string>();
    for (const biome of BIOME_CATALOG) {
      const svg = renderBiomeIcon(biome.id);
      expect(svg).toContain('<svg');
      expect(svg).toContain('viewBox="0 0 24 24"');
      expect(svg).toContain('<rect');
      rendered.add(svg);
    }
    expect(rendered.size).toBe(BIOME_CATALOG.length);

    const alpineWorld = createIslandForBiome('alpine_snowcap', 42);
    const centerChunk = alpineWorld.getChunk(0, 0);
    expect(centerChunk).toBeDefined();

    const alpineGeo = buildChunkTerrainGeometry(alpineWorld, centerChunk!, 'alpine_snowcap');
    const tropicalGeo = buildChunkTerrainGeometry(alpineWorld, centerChunk!, 'tropical_atoll');

    const alpineUv = alpineGeo.getAttribute('uv');
    const tropicalUv = tropicalGeo.getAttribute('uv');
    expect(alpineUv.count).toBeGreaterThan(0);

    // Alpine Snowcap swaps MeadowTop/GrassTop/GrassSide for WhitewashWall snow tiles, so UVs must differ
    let diffUvCount = 0;
    const minCount = Math.min(alpineUv.count, tropicalUv.count);
    for (let i = 0; i < minCount; i++) {
      if (
        Math.abs(alpineUv.getX(i) - tropicalUv.getX(i)) > 0.01 ||
        Math.abs(alpineUv.getY(i) - tropicalUv.getY(i)) > 0.01
      ) {
        diffUvCount++;
      }
    }
    expect(diffUvCount).toBeGreaterThan(20);

    alpineGeo.dispose();
    tropicalGeo.dispose();
  });

  it('preserves per-island biomes in the archipelago view and meshes each miniature island with its own biome', () => {
    const tropRec = IslandSaveStore.createNewIslandRecord(
      [],
      { highestUnlockedTier: 2, sandboxMode: false },
      42,
      'Sunlit Atoll',
      'tropical_atoll'
    );
    const alpineRec = IslandSaveStore.createNewIslandRecord(
      [tropRec],
      { highestUnlockedTier: 2, sandboxMode: false },
      43,
      'Frostpeak Isle',
      'alpine_snowcap'
    );
    const autumnRec = IslandSaveStore.createNewIslandRecord(
      [tropRec, alpineRec],
      { highestUnlockedTier: 2, sandboxMode: false },
      44,
      'Maple Cove',
      'autumn_maple'
    );

    const built = buildArchipelagoScene([tropRec, alpineRec, autumnRec], 1.5);
    expect(built.markers.map((m) => m.biomeId)).toEqual([
      'tropical_atoll',
      'alpine_snowcap',
      'autumn_maple',
    ]);

    const alpineMarker = built.markers[1];
    const tropMarker = built.markers[0];
    expect(built.resolveBiomeAt(tropMarker.cellOffsetX, tropMarker.cellOffsetZ)).toBe('tropical_atoll');
    expect(built.resolveBiomeAt(alpineMarker.cellOffsetX, alpineMarker.cellOffsetZ)).toBe('alpine_snowcap');

    // Meshing the Alpine island's chunk with built.resolveBiomeAt must differ from undefined (un-biomed)
    const alpineCx = Math.floor(alpineMarker.cellOffsetX / 16);
    const alpineCz = Math.floor(alpineMarker.cellOffsetZ / 16);
    const alpineChunk = built.world.getChunk(alpineCx, alpineCz);
    expect(alpineChunk).toBeDefined();

    const biomedGeo = buildChunkTerrainGeometry(built.world, alpineChunk!, built.resolveBiomeAt);
    const fallbackGeo = buildChunkTerrainGeometry(built.world, alpineChunk!, undefined);
    const biomedUv = biomedGeo.getAttribute('uv');
    const fallbackUv = fallbackGeo.getAttribute('uv');
    expect(biomedUv.count).toBeGreaterThan(0);

    let uvDiffs = 0;
    const n = Math.min(biomedUv.count, fallbackUv.count);
    for (let i = 0; i < n; i++) {
      if (
        Math.abs(biomedUv.getX(i) - fallbackUv.getX(i)) > 0.01 ||
        Math.abs(biomedUv.getY(i) - fallbackUv.getY(i)) > 0.01
      ) {
        uvDiffs++;
      }
    }
    expect(uvDiffs).toBeGreaterThan(10);

    biomedGeo.dispose();
    fallbackGeo.dispose();
  });

  it('allows placing snowmen only during Christmas and permanently clears them across all islands when the season changes', async () => {
    const snowmanMeta = getPrefabMetadata('snowman');
    expect(snowmanMeta).toBeDefined();
    expect(snowmanMeta!.seasonalTheme).toBe('christmas');
    expect(isPrefabAvailableInSeason(snowmanMeta!, 'christmas')).toBe(true);
    expect(isPrefabAvailableInSeason(snowmanMeta!, 'halloween')).toBe(false);
    expect(isPrefabAvailableInSeason(snowmanMeta!, 'none')).toBe(false);

    const catalog = new VoxelPrefabCatalog();
    expect(catalog.getGeometry('snowman')).toBeDefined();
    catalog.dispose();

    const world = new ChunkedWorld(24);
    for (let z = -6; z <= 6; z++) {
      for (let x = -6; x <= 6; x++) {
        world.setCell(x, z, { height: 20, waterLevel: 0 });
      }
    }

    // Cannot place snowman outside Christmas season
    expect(placePrefabCommand(world, 'snowman', 0, 0, 0, undefined, 'none')).toBeNull();
    expect(placePrefabCommand(world, 'snowman', 0, 0, 0, undefined, 'halloween')).toBeNull();

    // Can place snowman during Christmas season alongside permanent props
    expect(placePrefabCommand(world, 'snowman', 0, 0, 0, undefined, 'christmas')).not.toBeNull();
    expect(placePrefabCommand(world, 'lantern', 3, 0, 0, undefined, 'christmas')).not.toBeNull();
    expect(world.getEntityAt(0, 0, 0)?.prefabId).toBe('snowman');
    expect(world.getEntityAt(3, 0, 0)?.prefabId).toBe('lantern');

    // Staying in Christmas keeps the snowman
    expect(clearSeasonalPlaceablesFromWorld(world, 'christmas')).toBe(0);
    expect(world.getEntityAt(0, 0, 0)?.prefabId).toBe('snowman');

    // Save two island records containing placed snowmen
    const islands = [
      {
        slotId: 'slot_a',
        name: 'Winter Isle',
        updatedAt: 1,
        highestUnlockedTier: 1,
        sandboxMode: false,
        timeOfDay: 0.5,
        world: world.toJSON(),
      },
      {
        slotId: 'slot_b',
        name: 'Frost Cove',
        updatedAt: 1,
        highestUnlockedTier: 1,
        sandboxMode: false,
        timeOfDay: 0.5,
        world: world.toJSON(),
      },
    ];

    // Season changes away from Christmas -> live world and all saved islands are permanently cleared
    expect(clearSeasonalPlaceablesFromWorld(world, 'none')).toBe(1);
    expect(world.getEntityAt(0, 0, 0)).toBeUndefined();
    expect(world.getEntityAt(3, 0, 0)?.prefabId).toBe('lantern');

    const persistedIds: string[] = [];
    const sweep = await clearSeasonalPlaceablesAcrossIslands(islands, 'halloween', async (rec) => {
      persistedIds.push(rec.slotId);
    });
    expect(sweep.totalRemoved).toBe(2);
    expect(sweep.modifiedSlotIds).toEqual(['slot_a', 'slot_b']);
    expect(persistedIds).toEqual(['slot_a', 'slot_b']);

    // Switching back to Christmas later does NOT resurrect cleared snowmen
    const reloaded = ChunkedWorld.fromJSON(islands[0].world);
    expect(clearSeasonalPlaceablesFromWorld(reloaded, 'christmas')).toBe(0);
    expect(reloaded.getAllEntities().some((e) => e.prefabId === 'snowman')).toBe(false);
    expect(reloaded.getAllEntities().some((e) => e.prefabId === 'lantern')).toBe(true);
  });
});
