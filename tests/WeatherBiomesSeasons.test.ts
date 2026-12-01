import { describe, expect, it } from 'vitest';
import {
  parseSeasonQueryOverride,
  resolveActiveSeason,
} from '../src/core/seasons/SeasonalEventManager';
import { WeatherController } from '../src/core/weather/WeatherController';
import {
  BIOME_CATALOG,
  DEFAULT_BIOME_ID,
  getBiomeSpec,
} from '../src/core/world/BiomeDefinitions';
import { createIslandForBiome } from '../src/core/world/WorldGenerator';
import { IslandSaveStore } from '../src/storage/IslandSaveStore';

describe('Island Biomes, Dynamic Weather & Seasonal Decorations', () => {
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

    // Query parameter override takes top priority over calendar and saved preference
    expect(parseSeasonQueryOverride('?season=christmas')).toBe('christmas');
    expect(parseSeasonQueryOverride('?season=halloween')).toBe('halloween');
    expect(parseSeasonQueryOverride('?season=none')).toBe('none');

    expect(resolveActiveSeason('off', julDate, '?season=christmas')).toBe('christmas');
    expect(resolveActiveSeason('auto', julDate, '?season=halloween')).toBe('halloween');
    expect(resolveActiveSeason('christmas', decDate, '?season=none')).toBe('none');
  });
});
