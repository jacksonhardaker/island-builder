import { SurfaceMaterial } from './types';

export type IslandBiomeId =
  | 'tropical_atoll'
  | 'nordic_fjord'
  | 'alpine_snowcap'
  | 'autumn_maple'
  | 'desert_oasis'
  | 'volcanic_caldera'
  | 'misty_swamp';

export type WeatherType = 'clear' | 'breezy' | 'rain' | 'storm' | 'snow';

export const DEFAULT_BIOME_ID: IslandBiomeId = 'tropical_atoll';

export interface BiomeSpec {
  id: IslandBiomeId;
  name: string;
  tagline: string;
  /** [terrainHex, foliageHex, waterHex] for New Island picker swatch */
  swatchColors: [string, string, string];
  /** Optional RGB vertex-color multipliers per SurfaceMaterial (default [1, 1, 1]) */
  surfaceTints: Partial<Record<SurfaceMaterial, [number, number, number]>>;
  /** Optional water tint multipliers blended onto lighting shallow/deep water colors */
  waterShallowTint: [number, number, number];
  waterDeepTint: [number, number, number];
  /** Relative probability weights for dynamic weather transitions */
  weatherWeights: Record<WeatherType, number>;
  /** Biome-flavored default island names */
  namePool: ReadonlyArray<string>;
}

export const BIOME_CATALOG: ReadonlyArray<BiomeSpec> = [
  {
    id: 'tropical_atoll',
    name: 'Tropical Atoll',
    tagline: 'Turquoise lagoons, golden beaches & swaying palms',
    swatchColors: ['#69b84c', '#e6cb85', '#3ecdc4'],
    surfaceTints: {},
    waterShallowTint: [1.0, 1.0, 1.0],
    waterDeepTint: [1.0, 1.0, 1.0],
    weatherWeights: { clear: 0.48, breezy: 0.24, rain: 0.20, storm: 0.08, snow: 0.0 },
    namePool: ['Sunlit Atoll', 'Coral Lagoon', 'Starlight Reef', 'Amber Sandbar', 'Seaglass Isle'],
  },
  {
    id: 'nordic_fjord',
    name: 'Nordic Fjord',
    tagline: 'Slate coastal cliffs, deep pines & cool fjord waters',
    swatchColors: ['#4d7c52', '#707b85', '#2a6b8c'],
    surfaceTints: {
      [SurfaceMaterial.Grass]: [0.78, 0.9, 0.8],
      [SurfaceMaterial.LushMeadow]: [0.74, 0.88, 0.78],
      [SurfaceMaterial.Sand]: [0.82, 0.83, 0.84],
      [SurfaceMaterial.CliffStone]: [0.84, 0.88, 0.95],
    },
    waterShallowTint: [0.72, 0.9, 1.04],
    waterDeepTint: [0.76, 0.88, 1.08],
    weatherWeights: { clear: 0.26, breezy: 0.28, rain: 0.26, storm: 0.08, snow: 0.12 },
    namePool: ['Fjord Haven', 'Pine Reach', 'Skagerrak Holm', 'Coldwater Cove', 'Misty Skerry'],
  },
  {
    id: 'alpine_snowcap',
    name: 'Alpine Snowcap',
    tagline: 'Crisp snowy peaks, frosty pines & glacial blue sea',
    swatchColors: ['#edf4fa', '#5c7f72', '#4ba5cc'],
    surfaceTints: {
      [SurfaceMaterial.Grass]: [0.92, 0.96, 1.03],
      [SurfaceMaterial.LushMeadow]: [0.98, 1.0, 1.06],
      [SurfaceMaterial.Sand]: [0.85, 0.91, 0.99],
      [SurfaceMaterial.CliffStone]: [0.86, 0.93, 1.04],
      [SurfaceMaterial.Soil]: [0.82, 0.88, 0.96],
    },
    waterShallowTint: [0.78, 0.98, 1.15],
    waterDeepTint: [0.74, 0.92, 1.16],
    weatherWeights: { clear: 0.34, breezy: 0.2, rain: 0.0, storm: 0.0, snow: 0.46 },
    namePool: ['Frostpeak Isle', 'Glacier Tarn', 'Snowdrift Cay', 'Winterholm', 'Icicle Bluff'],
  },
  {
    id: 'autumn_maple',
    name: 'Autumn Maple',
    tagline: 'Warm amber meadows, golden hillsides & crisp coves',
    swatchColors: ['#c97b36', '#e0a943', '#3b99a3'],
    surfaceTints: {
      [SurfaceMaterial.Grass]: [1.05, 0.72, 0.36],
      [SurfaceMaterial.LushMeadow]: [1.08, 0.56, 0.28],
      [SurfaceMaterial.Sand]: [1.04, 0.92, 0.78],
    },
    waterShallowTint: [0.88, 0.94, 0.96],
    waterDeepTint: [0.86, 0.9, 1.0],
    weatherWeights: { clear: 0.36, breezy: 0.32, rain: 0.24, storm: 0.08, snow: 0.0 },
    namePool: ['Maple Cove', 'Amber Hollow', 'Cider Bluff', 'Harvest Key', 'Copper Ridge'],
  },
  {
    id: 'desert_oasis',
    name: 'Desert Oasis',
    tagline: 'Sunbaked golden dunes cradling an emerald oasis',
    swatchColors: ['#e8be74', '#b87a4b', '#33bfae'],
    surfaceTints: {
      [SurfaceMaterial.Sand]: [1.08, 0.96, 0.82],
      [SurfaceMaterial.Grass]: [1.18, 1.02, 0.68],
      [SurfaceMaterial.LushMeadow]: [0.94, 1.04, 0.72],
      [SurfaceMaterial.CliffStone]: [1.26, 0.94, 0.72],
      [SurfaceMaterial.Soil]: [1.22, 0.92, 0.68],
    },
    waterShallowTint: [0.92, 1.06, 0.98],
    waterDeepTint: [0.88, 1.02, 1.0],
    weatherWeights: { clear: 0.62, breezy: 0.32, rain: 0.06, storm: 0.0, snow: 0.0 },
    namePool: ['Dune Oasis', 'Saffron Spit', 'Mirage Cay', 'Sunstone Mesa', 'Palmyra Shoal'],
  },
  {
    id: 'volcanic_caldera',
    name: 'Volcanic Caldera',
    tagline: 'Dark basalt ridges ringing a sapphire crater lagoon',
    swatchColors: ['#4d5059', '#3d7d4d', '#24689c'],
    surfaceTints: {
      [SurfaceMaterial.Sand]: [0.46, 0.46, 0.5],
      [SurfaceMaterial.CliffStone]: [0.54, 0.55, 0.6],
      [SurfaceMaterial.Soil]: [0.58, 0.54, 0.56],
      [SurfaceMaterial.Grass]: [0.72, 0.88, 0.74],
      [SurfaceMaterial.LushMeadow]: [0.68, 0.9, 0.72],
    },
    waterShallowTint: [0.7, 0.88, 1.1],
    waterDeepTint: [0.65, 0.78, 1.12],
    weatherWeights: { clear: 0.28, breezy: 0.24, rain: 0.26, storm: 0.22, snow: 0.0 },
    namePool: ['Basalt Caldera', 'Obsidian Ring', 'Cinder Cove', 'Ashfall Atoll', 'Ember Shoal'],
  },
  {
    id: 'misty_swamp',
    name: 'Misty Bayou',
    tagline: 'Mossy hummocks, willow marshes & calm lily lagoons',
    swatchColors: ['#5f7842', '#706347', '#4c7a66'],
    surfaceTints: {
      [SurfaceMaterial.Grass]: [0.78, 0.86, 0.58],
      [SurfaceMaterial.LushMeadow]: [0.7, 0.82, 0.54],
      [SurfaceMaterial.Sand]: [0.76, 0.74, 0.6],
      [SurfaceMaterial.Soil]: [0.74, 0.7, 0.56],
      [SurfaceMaterial.PondBed]: [0.72, 0.78, 0.62],
    },
    waterShallowTint: [0.76, 0.86, 0.72],
    waterDeepTint: [0.68, 0.82, 0.72],
    weatherWeights: { clear: 0.2, breezy: 0.26, rain: 0.38, storm: 0.16, snow: 0.0 },
    namePool: ['Willow Bayou', 'Mossy Fen', 'Cypress Shoal', 'Boglight Key', 'Reedwater Isle'],
  },
];

const BIOME_MAP = new Map<IslandBiomeId, BiomeSpec>(BIOME_CATALOG.map((b) => [b.id, b]));

export function isValidBiomeId(id: string | undefined | null): id is IslandBiomeId {
  return typeof id === 'string' && BIOME_MAP.has(id as IslandBiomeId);
}

export function getBiomeSpec(id: string | undefined | null): BiomeSpec {
  if (id && BIOME_MAP.has(id as IslandBiomeId)) {
    return BIOME_MAP.get(id as IslandBiomeId)!;
  }
  return BIOME_MAP.get(DEFAULT_BIOME_ID)!;
}
