import { SeasonThemeId } from '../../core/seasons/SeasonalEventManager';
import { GameIconName } from '../../ui/GameIcons';

export type PlacementSurfaceRule = 'dry_land' | 'water_only' | 'shore_or_shallow' | 'any';

export type BuildSubCategory = 'structures' | 'timber';

export type PrefabTag =
  | 'tree'
  | 'flower'
  | 'pond_flora'
  | 'rock'
  | 'cottage'
  | 'building'
  | 'landmark'
  | 'watercraft'
  | 'pier'
  | 'bridge'
  | 'light'
  | 'timber_module'
  | 'timber_room_unit'
  | 'timber_roof';

export interface PrefabMetadata {
  id: string;
  label: string;
  icon: GameIconName;
  hint: string;
  category: 'flora' | 'buildings' | 'hidden';
  buildSubCategory?: BuildSubCategory;
  surfaceRule: PlacementSurfaceRule;
  clearanceRadiusCells: number;
  levelPadRadiusCells: number;
  rotatable: boolean;
  tags: PrefabTag[];
  unlockTier: number;
  /** True for 2x2-cell (0.50u x 0.50u) combinable/stackable wooden building blocks */
  isModularTimber?: boolean;
  /** Height contributed in 0.125u steps when another piece stacks on top of this module */
  stackHeightSteps?: number;
  /** Whether another modular piece can be stacked on top of this module */
  acceptsStackOnTop?: boolean;
  /** If set, this placeable is only available during the given season and is permanently cleared when the season changes. */
  seasonalTheme?: Exclude<SeasonThemeId, 'none'>;
}

export const PREFAB_CATALOG: ReadonlyArray<PrefabMetadata> = [
  // FLORA
  {
    id: 'palm_tree',
    label: 'Palm',
    icon: 'palm-tree',
    hint: 'Sunlit coastal palm tree',
    category: 'flora',
    surfaceRule: 'dry_land',
    clearanceRadiusCells: 2,
    levelPadRadiusCells: 0,
    rotatable: true,
    tags: ['tree'],
    unlockTier: 0,
  },
  {
    id: 'coastal_rock',
    label: 'Boulders',
    icon: 'stone-pile',
    hint: 'Moss-kissed coastal stone cluster',
    category: 'flora',
    surfaceRule: 'any',
    clearanceRadiusCells: 2,
    levelPadRadiusCells: 0,
    rotatable: true,
    tags: ['rock'],
    unlockTier: 0,
  },
  {
    id: 'oak_tree',
    label: 'Oak',
    icon: 'oak',
    hint: 'Lush rounded meadow oak',
    category: 'flora',
    surfaceRule: 'dry_land',
    clearanceRadiusCells: 3,
    levelPadRadiusCells: 0,
    rotatable: true,
    tags: ['tree'],
    unlockTier: 1,
  },
  {
    id: 'pine_tree',
    label: 'Pine',
    icon: 'pine-tree',
    hint: 'Layered highland spruce pine',
    category: 'flora',
    surfaceRule: 'dry_land',
    clearanceRadiusCells: 2,
    levelPadRadiusCells: 0,
    rotatable: true,
    tags: ['tree'],
    unlockTier: 1,
  },
  {
    id: 'wildflowers',
    label: 'Flowers',
    icon: 'flowers',
    hint: 'Blooming wildflower & berry shrub cluster',
    category: 'flora',
    surfaceRule: 'dry_land',
    clearanceRadiusCells: 1,
    levelPadRadiusCells: 0,
    rotatable: true,
    tags: ['flower'],
    unlockTier: 1,
  },
  {
    id: 'reeds',
    label: 'Reeds',
    icon: 'reed',
    hint: 'Cattail reeds for pond banks & shallows',
    category: 'flora',
    surfaceRule: 'shore_or_shallow',
    clearanceRadiusCells: 1,
    levelPadRadiusCells: 0,
    rotatable: true,
    tags: ['pond_flora', 'flower'],
    unlockTier: 1,
  },
  {
    id: 'lily_pad',
    label: 'Lily Pad',
    icon: 'lily-pads',
    hint: 'Floating lotus lily pad on ponds & coves',
    category: 'flora',
    surfaceRule: 'water_only',
    clearanceRadiusCells: 1,
    levelPadRadiusCells: 0,
    rotatable: true,
    tags: ['pond_flora', 'flower'],
    unlockTier: 1,
  },
  {
    id: 'cherry_tree',
    label: 'Cherry',
    icon: 'cherry',
    hint: 'Pink cherry blossom sanctuary tree',
    category: 'flora',
    surfaceRule: 'dry_land',
    clearanceRadiusCells: 3,
    levelPadRadiusCells: 0,
    rotatable: true,
    tags: ['tree', 'flower'],
    unlockTier: 4,
  },
  {
    id: 'willow_tree',
    label: 'Willow',
    icon: 'willow-tree',
    hint: 'Cascading weeping willow tree',
    category: 'flora',
    surfaceRule: 'dry_land',
    clearanceRadiusCells: 3,
    levelPadRadiusCells: 0,
    rotatable: true,
    tags: ['tree'],
    unlockTier: 4,
  },

  // PRESET BUILDINGS & STRUCTURES
  {
    id: 'cottage',
    label: 'Cottage',
    icon: 'house',
    hint: 'Cozy timber cottage with chimney puffs & dusk glow',
    category: 'buildings',
    buildSubCategory: 'structures',
    surfaceRule: 'dry_land',
    clearanceRadiusCells: 3,
    levelPadRadiusCells: 2,
    rotatable: true,
    tags: ['cottage', 'building', 'light'],
    unlockTier: 2,
  },
  {
    id: 'wooden_pier',
    label: 'Pier',
    icon: 'wooden-pier',
    hint: 'Cedar waterfront dock over shallow shores',
    category: 'buildings',
    buildSubCategory: 'structures',
    surfaceRule: 'shore_or_shallow',
    clearanceRadiusCells: 2,
    levelPadRadiusCells: 0,
    rotatable: true,
    tags: ['pier', 'building'],
    unlockTier: 2,
  },
  {
    id: 'lantern',
    label: 'Lantern',
    icon: 'lantern-flame',
    hint: 'Warm wooden post lantern for evening paths',
    category: 'buildings',
    buildSubCategory: 'structures',
    surfaceRule: 'dry_land',
    clearanceRadiusCells: 1,
    levelPadRadiusCells: 0,
    rotatable: false,
    tags: ['light', 'building'],
    unlockTier: 2,
  },
  {
    id: 'windmill',
    label: 'Windmill',
    icon: 'windmill',
    hint: 'Hilltop timber windmill with spinning sails',
    category: 'buildings',
    buildSubCategory: 'structures',
    surfaceRule: 'dry_land',
    clearanceRadiusCells: 3,
    levelPadRadiusCells: 2,
    rotatable: true,
    tags: ['landmark', 'building', 'light'],
    unlockTier: 3,
  },
  {
    id: 'lighthouse',
    label: 'Lighthouse',
    icon: 'lighthouse',
    hint: 'Striped coastal lighthouse with rotating warm beacon',
    category: 'buildings',
    buildSubCategory: 'structures',
    surfaceRule: 'dry_land',
    clearanceRadiusCells: 3,
    levelPadRadiusCells: 2,
    rotatable: true,
    tags: ['landmark', 'building', 'light'],
    unlockTier: 3,
  },
  {
    id: 'rowboat',
    label: 'Rowboat',
    icon: 'wood-canoe',
    hint: 'Wooden rowboat that gently bobs on coves & lakes',
    category: 'buildings',
    buildSubCategory: 'structures',
    surfaceRule: 'water_only',
    clearanceRadiusCells: 2,
    levelPadRadiusCells: 0,
    rotatable: true,
    tags: ['watercraft'],
    unlockTier: 3,
  },
  {
    id: 'gazebo',
    label: 'Gazebo',
    icon: 'pagoda',
    hint: 'Open-air sanctuary garden pavilion',
    category: 'buildings',
    buildSubCategory: 'structures',
    surfaceRule: 'dry_land',
    clearanceRadiusCells: 3,
    levelPadRadiusCells: 2,
    rotatable: true,
    tags: ['landmark', 'building', 'light'],
    unlockTier: 4,
  },
  {
    id: 'snowman',
    label: 'Snowman',
    icon: 'snowman',
    hint: 'Festive holiday snowman — melts away for good when the season changes!',
    category: 'buildings',
    buildSubCategory: 'structures',
    surfaceRule: 'dry_land',
    clearanceRadiusCells: 1,
    levelPadRadiusCells: 0,
    rotatable: true,
    tags: ['building'],
    unlockTier: 0,
    seasonalTheme: 'christmas',
  },

  // MODULAR WOODEN BUILDING BLOCKS (Phase 2 — Side-by-Side & Stackable)
  {
    id: 'timber_room',
    label: 'Room',
    icon: 'wood-cabin',
    hint: 'Cedar room block — combine side-by-side or stack multi-story!',
    category: 'buildings',
    buildSubCategory: 'timber',
    surfaceRule: 'dry_land',
    clearanceRadiusCells: 0,
    levelPadRadiusCells: 0,
    rotatable: true,
    tags: ['building', 'timber_module', 'timber_room_unit', 'light'],
    unlockTier: 2,
    isModularTimber: true,
    stackHeightSteps: 4,
    acceptsStackOnTop: true,
  },
  {
    id: 'timber_door',
    label: 'Doorway',
    icon: 'wooden-door',
    hint: 'Timber entry room with framed wooden door — stackable',
    category: 'buildings',
    buildSubCategory: 'timber',
    surfaceRule: 'dry_land',
    clearanceRadiusCells: 0,
    levelPadRadiusCells: 0,
    rotatable: true,
    tags: ['building', 'timber_module', 'timber_room_unit'],
    unlockTier: 2,
    isModularTimber: true,
    stackHeightSteps: 4,
    acceptsStackOnTop: true,
  },
  {
    id: 'timber_arch',
    label: 'Stilt Arch',
    icon: 'wood-beam',
    hint: 'Open timber stilt/arcade base — stack rooms above on land or shallows!',
    category: 'buildings',
    buildSubCategory: 'timber',
    surfaceRule: 'shore_or_shallow',
    clearanceRadiusCells: 0,
    levelPadRadiusCells: 0,
    rotatable: true,
    tags: ['building', 'timber_module', 'pier'],
    unlockTier: 2,
    isModularTimber: true,
    stackHeightSteps: 4,
    acceptsStackOnTop: true,
  },
  {
    id: 'timber_deck',
    label: 'Deck',
    icon: 'planks',
    hint: 'Wooden porch or rooftop balcony with auto-merging railings',
    category: 'buildings',
    buildSubCategory: 'timber',
    surfaceRule: 'shore_or_shallow',
    clearanceRadiusCells: 0,
    levelPadRadiusCells: 0,
    rotatable: false,
    tags: ['building', 'timber_module'],
    unlockTier: 2,
    isModularTimber: true,
    stackHeightSteps: 1,
    acceptsStackOnTop: true,
  },
  {
    id: 'timber_stairs',
    label: 'Stairs',
    icon: '3d-stairs',
    hint: 'Wooden steps linking ground to decks or upper stories',
    category: 'buildings',
    buildSubCategory: 'timber',
    surfaceRule: 'dry_land',
    clearanceRadiusCells: 0,
    levelPadRadiusCells: 0,
    rotatable: true,
    tags: ['building', 'timber_module'],
    unlockTier: 2,
    isModularTimber: true,
    stackHeightSteps: 4,
    acceptsStackOnTop: false,
  },
  {
    id: 'timber_roof_gable',
    label: 'Gable Roof',
    icon: 'barn',
    hint: 'Pitched cedar shingle roof — place in rows for long ridge roofs!',
    category: 'buildings',
    buildSubCategory: 'timber',
    surfaceRule: 'dry_land',
    clearanceRadiusCells: 0,
    levelPadRadiusCells: 0,
    rotatable: true,
    tags: ['building', 'timber_module', 'timber_roof'],
    unlockTier: 2,
    isModularTimber: true,
    stackHeightSteps: 4,
    acceptsStackOnTop: false,
  },
  {
    id: 'timber_roof_hip',
    label: 'Hip Roof',
    icon: 'hut',
    hint: 'Peaked 4-slope shingle roof cap for cabins & towers (roofs attract villagers!)',
    category: 'buildings',
    buildSubCategory: 'timber',
    surfaceRule: 'dry_land',
    clearanceRadiusCells: 0,
    levelPadRadiusCells: 0,
    rotatable: false,
    tags: ['building', 'timber_module', 'timber_roof'],
    unlockTier: 2,
    isModularTimber: true,
    stackHeightSteps: 4,
    acceptsStackOnTop: false,
  },

  // AUTO-GENERATED / SYSTEM PREFABS
  {
    id: 'wood_bridge',
    label: 'Footbridge',
    icon: 'arch-bridge',
    hint: 'Cedar footbridge segment over water',
    category: 'hidden',
    surfaceRule: 'water_only',
    clearanceRadiusCells: 0,
    levelPadRadiusCells: 0,
    rotatable: true,
    tags: ['bridge'],
    unlockTier: 0,
  },
];

export function getPrefabMetadata(id: string): PrefabMetadata | undefined {
  return PREFAB_CATALOG.find((p) => p.id === id);
}

export function isPrefabAvailableInSeason(
  prefab: PrefabMetadata,
  activeSeason: SeasonThemeId
): boolean {
  return !prefab.seasonalTheme || prefab.seasonalTheme === activeSeason;
}
