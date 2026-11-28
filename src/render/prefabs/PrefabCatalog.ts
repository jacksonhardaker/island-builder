import { GameIconName } from '../../ui/GameIcons';

export type PlacementSurfaceRule = 'dry_land' | 'water_only' | 'shore_or_shallow' | 'any';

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
  | 'light';

export interface PrefabMetadata {
  id: string;
  label: string;
  icon: GameIconName;
  hint: string;
  category: 'flora' | 'buildings' | 'hidden';
  surfaceRule: PlacementSurfaceRule;
  clearanceRadiusCells: number;
  levelPadRadiusCells: number;
  rotatable: boolean;
  tags: PrefabTag[];
  unlockTier: number;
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

  // BUILDINGS & STRUCTURES
  {
    id: 'cottage',
    label: 'Cottage',
    icon: 'house',
    hint: 'Cozy timber cottage with chimney puffs & dusk glow',
    category: 'buildings',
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
    surfaceRule: 'dry_land',
    clearanceRadiusCells: 3,
    levelPadRadiusCells: 2,
    rotatable: true,
    tags: ['landmark', 'building', 'light'],
    unlockTier: 4,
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
    unlockTier: 2,
  },
];

const PREFAB_MAP = new Map<string, PrefabMetadata>(PREFAB_CATALOG.map((p) => [p.id, p]));

export function getPrefabMetadata(prefabId: string): PrefabMetadata | undefined {
  return PREFAB_MAP.get(prefabId);
}
