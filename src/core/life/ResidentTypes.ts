export type ResidentGender = 'female' | 'male';

export type ResidentLifeStage =
  | 'baby'
  | 'toddler'
  | 'child'
  | 'adult'
  | 'elderly'
  | 'dead';

export interface PersistentResident {
  id: string;
  gender: ResidentGender;
  lifeStage: ResidentLifeStage;
  ageSec: number;
  /** Individual randomized lifespan so elders pass naturally at different times */
  lifespanSec: number;
  homeDwellingId: string;
  tunicColorHex: string;
  hairColorHex: string;
  /** Female adult pregnancy tracking */
  isPregnant: boolean;
  pregnancySec: number;
  postpartumCooldownSec: number;
  /** Parent carrying this baby (persisted so parent-baby bonds survive save/load) */
  carriedById: string | null;
  motherId?: string;
  fatherId?: string;
  /** Progress (0..DEATH_FADE_DURATION_SEC) while playing the peaceful floating spirit fade-out */
  deathFadeSec?: number;
}

export interface PopulationStats {
  aliveCount: number;
  optimalCapacity: number;
  pregnantCount: number;
  femaleCount: number;
  maleCount: number;
  byStage: Record<ResidentLifeStage, number>;
  totalBirths: number;
  totalDeaths: number;
}

export const TUNIC_PALETTE: ReadonlyArray<string> = [
  '#e06d53', // Terracotta coral
  '#4ea8de', // Coastal sky blue
  '#6ab04c', // Meadow sage
  '#f0b429', // Sunlit marigold
  '#9b72cf', // Lavender berry
  '#e78fb3', // Blossom rose
  '#38a3a5', // Lagoon teal
  '#d9a05b', // Warm ochre
];

export const BABY_SWADDLE_PALETTE: ReadonlyArray<string> = [
  '#f7d6e0', // Soft blossom pink
  '#cfe8f7', // Powder sky
  '#fdf0c2', // Buttercream yellow
  '#d5f0d8', // Mint swaddle
];

export const HAIR_PALETTE: ReadonlyArray<string> = [
  '#5c3b28', // Warm chestnut
  '#3a271d', // Dark espresso
  '#8c4f2b', // Auburn copper
  '#c9974c', // Golden honey
  '#4f3a2c', // Soft walnut
  '#704229', // Cinnamon brown
];

export const ELDERLY_HAIR_HEX = '#e4e8ee';

export const STAGE_MAX_AGE_SEC: Record<Exclude<ResidentLifeStage, 'dead'>, number> = {
  baby: 75,
  toddler: 165,
  child: 285,
  adult: 500,
  elderly: 640,
};

export const PREGNANCY_DURATION_SEC = 55;
export const POSTPARTUM_COOLDOWN_SEC = 90;
export const DEATH_FADE_DURATION_SEC = 2.8;
