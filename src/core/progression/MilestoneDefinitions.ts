import { PrefabTag } from '../../render/prefabs/PrefabCatalog';
import { GameIconName } from '../../ui/GameIcons';
import { SculptToolId } from '../tools/TerrainSculptor';
import { NumericIslandMetrics } from './IslandAnalyzer';

export type IslandCondition =
  | {
      type: 'min_metric';
      metric: keyof NumericIslandMetrics;
      target: number;
      description: string;
    }
  | {
      type: 'entity_tag_count';
      tag: PrefabTag;
      target: number;
      description: string;
    }
  | {
      type: 'spatial_feature';
      feature: 'hasHilltopBuilding' | 'hasWaterfrontPier' | 'hasPondFlora';
      description: string;
    };

export interface MilestoneTier {
  tier: number;
  id: string;
  title: string;
  badgeIcon: GameIconName;
  celebrationText: string;
  conditions: IslandCondition[];
  unlockTools: SculptToolId[];
  expandedHalfExtent: number;
}

export interface CozyPromptCard {
  id: string;
  title: string;
  promptText: string;
  conditions: IslandCondition[];
  rewardPackId: string;
}

export const ECOSYSTEM_MILESTONES: ReadonlyArray<MilestoneTier> = [
  {
    tier: 0,
    id: 'sunlit_sandbar',
    title: 'Sunlit Sandbar',
    badgeIcon: 'island',
    celebrationText: 'Your sunlit pocket island awaits.',
    conditions: [],
    unlockTools: ['raise', 'smooth', 'lower', 'paint_grass', 'paint_sand', 'erase_prop', 'camera'],
    expandedHalfExtent: 64,
  },
  {
    tier: 1,
    id: 'sprouting_grove',
    title: 'Sprouting Grove',
    badgeIcon: 'sprout',
    celebrationText: 'Unlocked Pond tool, Oaks, Pines, Wildflowers, Reeds & Lily Pads!',
    conditions: [
      {
        type: 'min_metric',
        metric: 'natureCount',
        target: 12,
        description: 'Place 12 palms or coastal boulders',
      },
      {
        type: 'min_metric',
        metric: 'landAreaUnits',
        target: 115,
        description: 'Grow island to 115+ land area',
      },
    ],
    unlockTools: ['pond'],
    expandedHalfExtent: 80,
  },
  {
    tier: 2,
    id: 'cozy_hamlet',
    title: 'Cozy Hamlet',
    badgeIcon: 'village',
    celebrationText: 'Unlocked Cottages, Timber Blocks, Piers, Lanterns, Stone Terraces & Auto-Bridge Paths!',
    conditions: [
      {
        type: 'min_metric',
        metric: 'natureCount',
        target: 18,
        description: 'Grow 18 trees, flowers, or rocks',
      },
      {
        type: 'min_metric',
        metric: 'pondAreaUnits',
        target: 12,
        description: 'Carve 12+ area of freshwater ponds',
      },
    ],
    unlockTools: ['paint_path', 'paint_stone'],
    expandedHalfExtent: 96,
  },
  {
    tier: 3,
    id: 'breezy_highlands',
    title: 'Breezy Highlands',
    badgeIcon: 'windmill',
    celebrationText: 'Unlocked Spinning Windmill, Lighthouse & Bobbing Rowboat!',
    conditions: [
      {
        type: 'min_metric',
        metric: 'buildingCount',
        target: 3,
        description: 'Build 3 cottages, timber blocks, piers, or lanterns',
      },
      {
        type: 'min_metric',
        metric: 'maxElevationUnits',
        target: 2.4,
        description: 'Sculpt a hill 2.4m+ above sea level',
      },
    ],
    unlockTools: [],
    expandedHalfExtent: 112,
  },
  {
    tier: 4,
    id: 'flourishing_sanctuary',
    title: 'Flourishing Sanctuary',
    badgeIcon: 'lotus-flower',
    celebrationText: 'Unlocked Cherry Blossoms, Weeping Willows, Gazebo & Full Sanctuary Sea!',
    conditions: [
      {
        type: 'min_metric',
        metric: 'landmarkCount',
        target: 1,
        description: 'Build a Windmill or Lighthouse',
      },
      {
        type: 'min_metric',
        metric: 'natureCount',
        target: 25,
        description: 'Nurture 25 flora & boulders',
      },
      {
        type: 'min_metric',
        metric: 'pathAndBridgeUnits',
        target: 4,
        description: 'Lay 4+ cobblestone paths or footbridges',
      },
    ],
    unlockTools: [],
    expandedHalfExtent: 128,
  },
];
