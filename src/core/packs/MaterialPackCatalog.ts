import { AtlasTile } from '../../render/textures/PixelAtlasGenerator';

export type MaterialPackId =
  | 'cedar_wood'
  | 'whitewash_terracotta'
  | 'weathered_driftwood'
  | 'island_limestone'
  | 'red_clay_brick'
  | 'bamboo_thatch'
  | 'shoji_charred_cedar'
  | 'basalt_copper'
  | 'nordic_painted';

export const DEFAULT_MATERIAL_PACK_ID: MaterialPackId = 'cedar_wood';

/**
 * Future-monetizable access policy for each material pack.
 * Flipping a pack from 'gameplay' to 'gameplay_or_paid' or 'paid_only'
 * immediately enforces purchase checks without touching rendering, save files, or HUD plumbing.
 */
export type PackAccessMode = 'free' | 'gameplay' | 'gameplay_or_paid' | 'paid_only';

export interface PackMonetizationMeta {
  accessMode: PackAccessMode;
  skuId?: string;
  suggestedPriceLabel?: string;
}

export type PackUnlockRule =
  | { type: 'always'; description: string }
  | { type: 'min_modular_blocks'; count: number; description: string }
  | { type: 'waterfront_or_pier'; description: string }
  | { type: 'milestone_tier_or_elevation'; tier: number; elevation: number; description: string }
  | { type: 'stacked_building'; minStackLevel: number; description: string }
  | { type: 'pond_and_flora'; minPondArea: number; minFlora: number; description: string }
  | { type: 'milestone_tier_or_sanctuary_prop'; tier: number; description: string }
  | { type: 'has_landmark'; description: string }
  | { type: 'archipelago_islands_or_blocks'; minIslands: number; minBlocks: number; description: string };

export interface PackVisualSpec {
  wallTile: AtlasTile;
  windowTile: AtlasTile;
  doorTile: AtlasTile;
  roofTile: AtlasTile;
  trimTile: AtlasTile;
  deckTile: AtlasTile;
  /** Optional RGB multiplier (0..1+) applied to trim/posts/pilings/railings */
  trimTint?: [number, number, number];
  /** Optional RGB multiplier (0..1+) applied to decks/floors/stairs */
  deckTint?: [number, number, number];
}

export interface MaterialPackSpec {
  id: MaterialPackId;
  name: string;
  shortName: string;
  tagline: string;
  /** [wallHex, trimHex, roofHex] for the 3-stripe HUD swatch pill */
  swatchColors: [string, string, string];
  visual: PackVisualSpec;
  unlockRule: PackUnlockRule;
  monetization: PackMonetizationMeta;
}

export const MATERIAL_PACKS: ReadonlyArray<MaterialPackSpec> = [
  {
    id: 'cedar_wood',
    name: 'Warm Cedar',
    shortName: 'Cedar',
    tagline: 'Honey cedar planks, dark timber beams & warm shingles',
    swatchColors: ['#b98450', '#6e4a2b', '#8f4830'],
    visual: {
      wallTile: AtlasTile.WoodPlankWall,
      windowTile: AtlasTile.WoodWindowWarm,
      doorTile: AtlasTile.WoodDoorPanel,
      roofTile: AtlasTile.WoodShingleRoof,
      trimTile: AtlasTile.TimberBeam,
      deckTile: AtlasTile.WoodDeck,
    },
    unlockRule: {
      type: 'always',
      description: 'Included with Modular Blocks',
    },
    monetization: {
      accessMode: 'free',
    },
  },
  {
    id: 'whitewash_terracotta',
    name: 'Whitewash & Terracotta',
    shortName: 'Terracotta',
    tagline: 'Sun-baked lime stucco, coastal-blue trim & clay barrel tiles',
    swatchColors: ['#ece6d8', '#4e84a8', '#c96242'],
    visual: {
      wallTile: AtlasTile.WhitewashWall,
      windowTile: AtlasTile.WhitewashWindow,
      doorTile: AtlasTile.WhitewashDoor,
      roofTile: AtlasTile.TerracottaBarrelRoof,
      trimTile: AtlasTile.CottageWall,
      deckTile: AtlasTile.LimestoneWall,
      trimTint: [0.92, 0.9, 0.86],
    },
    unlockRule: {
      type: 'min_modular_blocks',
      count: 4,
      description: 'Place 4+ modular blocks to build your first cabin',
    },
    monetization: {
      accessMode: 'gameplay',
      skuId: 'pack_whitewash_terracotta',
    },
  },
  {
    id: 'weathered_driftwood',
    name: 'Weathered Driftwood',
    shortName: 'Driftwood',
    tagline: 'Salt-bleached silver planks & pale coastal shingles',
    swatchColors: ['#a8a296', '#736b5e', '#8d887d'],
    visual: {
      wallTile: AtlasTile.DriftwoodWall,
      windowTile: AtlasTile.DriftwoodWindow,
      doorTile: AtlasTile.DriftwoodDoor,
      roofTile: AtlasTile.DriftwoodRoof,
      trimTile: AtlasTile.DriftwoodWall,
      deckTile: AtlasTile.DriftwoodWall,
      trimTint: [0.76, 0.75, 0.72],
      deckTint: [0.96, 0.95, 0.92],
    },
    unlockRule: {
      type: 'waterfront_or_pier',
      description: 'Place a Pier or 2+ waterfront blocks over water',
    },
    monetization: {
      accessMode: 'gameplay',
      skuId: 'pack_weathered_driftwood',
    },
  },
  {
    id: 'island_limestone',
    name: 'Island Limestone',
    shortName: 'Limestone',
    tagline: 'Carved cream masonry blocks & highland slate roofs',
    swatchColors: ['#d8cfb8', '#a69c84', '#5a6875'],
    visual: {
      wallTile: AtlasTile.LimestoneWall,
      windowTile: AtlasTile.LimestoneWindow,
      doorTile: AtlasTile.LimestoneDoor,
      roofTile: AtlasTile.SlateShingleRoof,
      trimTile: AtlasTile.LimestoneWall,
      deckTile: AtlasTile.CobbleTop,
      trimTint: [0.85, 0.83, 0.78],
      deckTint: [1.04, 1.02, 0.96],
    },
    unlockRule: {
      type: 'milestone_tier_or_elevation',
      tier: 3,
      elevation: 2.4,
      description: 'Reach Breezy Highlands or sculpt a 2.4m+ hill',
    },
    monetization: {
      accessMode: 'gameplay',
      skuId: 'pack_island_limestone',
    },
  },
  {
    id: 'red_clay_brick',
    name: 'Red Clay Brick',
    shortName: 'Brick',
    tagline: 'Kiln-fired brick walls, sandstone quoins & charcoal slate',
    swatchColors: ['#a94f3c', '#d5c7ab', '#434b56'],
    visual: {
      wallTile: AtlasTile.BrickWall,
      windowTile: AtlasTile.BrickWindow,
      doorTile: AtlasTile.BrickDoor,
      roofTile: AtlasTile.CharcoalSlateRoof,
      trimTile: AtlasTile.LimestoneWall,
      deckTile: AtlasTile.WoodDeck,
      trimTint: [0.95, 0.92, 0.86],
      deckTint: [0.84, 0.78, 0.72],
    },
    unlockRule: {
      type: 'stacked_building',
      minStackLevel: 1,
      description: 'Build a 2-story stacked modular structure',
    },
    monetization: {
      accessMode: 'gameplay',
      skuId: 'pack_red_clay_brick',
      suggestedPriceLabel: '$0.99',
    },
  },
  {
    id: 'bamboo_thatch',
    name: 'Bamboo & Palm Thatch',
    shortName: 'Bamboo',
    tagline: 'Lashed golden bamboo stalks & woven palm-frond roofs',
    swatchColors: ['#c8ab66', '#8a6d38', '#b68d46'],
    visual: {
      wallTile: AtlasTile.BambooWall,
      windowTile: AtlasTile.BambooWindow,
      doorTile: AtlasTile.BambooDoor,
      roofTile: AtlasTile.PalmThatchRoof,
      trimTile: AtlasTile.BambooWall,
      deckTile: AtlasTile.BambooWall,
      trimTint: [0.78, 0.72, 0.58],
      deckTint: [0.98, 0.94, 0.84],
    },
    unlockRule: {
      type: 'pond_and_flora',
      minPondArea: 8,
      minFlora: 15,
      description: 'Carve a freshwater pond & nurture 15+ flora',
    },
    monetization: {
      accessMode: 'gameplay',
      skuId: 'pack_bamboo_thatch',
      suggestedPriceLabel: '$0.99',
    },
  },
  {
    id: 'shoji_charred_cedar',
    name: 'Shoji & Charred Cedar',
    shortName: 'Shoji',
    tagline: 'Dark shou sugi ban frames, warm paper shoji & curved tiles',
    swatchColors: ['#3b3532', '#efe5cc', '#2f3640'],
    visual: {
      wallTile: AtlasTile.ShojiWall,
      windowTile: AtlasTile.ShojiWindow,
      doorTile: AtlasTile.ShojiDoor,
      roofTile: AtlasTile.CharredTileRoof,
      trimTile: AtlasTile.TimberBeam,
      deckTile: AtlasTile.WoodDeck,
      trimTint: [0.48, 0.44, 0.42],
      deckTint: [0.68, 0.62, 0.56],
    },
    unlockRule: {
      type: 'milestone_tier_or_sanctuary_prop',
      tier: 4,
      description: 'Reach Flourishing Sanctuary or place a Cherry Blossom / Gazebo',
    },
    monetization: {
      accessMode: 'gameplay',
      skuId: 'pack_shoji_charred_cedar',
      suggestedPriceLabel: '$1.99',
    },
  },
  {
    id: 'basalt_copper',
    name: 'Volcanic Basalt & Copper',
    shortName: 'Basalt',
    tagline: 'Dark volcanic masonry & oxidized verdigris copper roofs',
    swatchColors: ['#4b4e54', '#2d3036', '#4e9a86'],
    visual: {
      wallTile: AtlasTile.BasaltWall,
      windowTile: AtlasTile.BasaltWindow,
      doorTile: AtlasTile.BasaltDoor,
      roofTile: AtlasTile.VerdigrisCopperRoof,
      trimTile: AtlasTile.BasaltWall,
      deckTile: AtlasTile.BasaltWall,
      trimTint: [0.76, 0.78, 0.82],
      deckTint: [0.92, 0.94, 0.96],
    },
    unlockRule: {
      type: 'has_landmark',
      description: 'Build a Lighthouse or Windmill landmark',
    },
    monetization: {
      accessMode: 'gameplay',
      skuId: 'pack_basalt_copper',
      suggestedPriceLabel: '$1.99',
    },
  },
  {
    id: 'nordic_painted',
    name: 'Nordic Painted Timber',
    shortName: 'Nordic',
    tagline: 'Falu barn-red clapboard, bright white trim & dark pine roofs',
    swatchColors: ['#a83b32', '#eef0eb', '#38424d'],
    visual: {
      wallTile: AtlasTile.NordicWall,
      windowTile: AtlasTile.NordicWindow,
      doorTile: AtlasTile.NordicDoor,
      roofTile: AtlasTile.DarkPineRoof,
      trimTile: AtlasTile.SailCanvas,
      deckTile: AtlasTile.WoodDeck,
      trimTint: [0.96, 0.97, 0.95],
      deckTint: [0.78, 0.74, 0.7],
    },
    unlockRule: {
      type: 'archipelago_islands_or_blocks',
      minIslands: 2,
      minBlocks: 12,
      description: 'Own 2+ islands in your archipelago or place 12+ modular blocks',
    },
    monetization: {
      accessMode: 'gameplay',
      skuId: 'pack_nordic_painted',
      suggestedPriceLabel: '$1.99',
    },
  },
];

const PACK_MAP = new Map<MaterialPackId, MaterialPackSpec>(
  MATERIAL_PACKS.map((p) => [p.id, p])
);

export function isValidMaterialPackId(id: string | undefined | null): id is MaterialPackId {
  return typeof id === 'string' && PACK_MAP.has(id as MaterialPackId);
}

export function getMaterialPack(id: string | undefined | null): MaterialPackSpec {
  if (id && PACK_MAP.has(id as MaterialPackId)) {
    return PACK_MAP.get(id as MaterialPackId)!;
  }
  return PACK_MAP.get(DEFAULT_MATERIAL_PACK_ID)!;
}
