import { getPrefabMetadata } from '../../render/prefabs/PrefabCatalog';
import { SculptToolId } from '../tools/TerrainSculptor';
import { ChunkedWorld } from '../world/ChunkedWorld';
import { analyzeIsland, IslandSnapshotMetrics } from './IslandAnalyzer';
import { ECOSYSTEM_MILESTONES, IslandCondition, MilestoneTier } from './MilestoneDefinitions';

export interface ConditionProgress {
  description: string;
  current: number;
  target: number;
  met: boolean;
}

export interface ProgressionStatus {
  highestUnlockedTier: number;
  currentMilestone: MilestoneTier;
  nextMilestone: MilestoneTier | null;
  nextConditions: ConditionProgress[];
  overallNextFraction: number;
  sandboxMode: boolean;
  metrics: IslandSnapshotMetrics;
}

export class ProgressionEngine {
  private highestUnlockedTier = 0;
  private sandboxMode = false;
  private lastStatus: ProgressionStatus | null = null;

  constructor(initialUnlockedTier = 0, sandboxMode = false) {
    this.highestUnlockedTier = Math.max(0, Math.min(ECOSYSTEM_MILESTONES.length - 1, initialUnlockedTier));
    this.sandboxMode = sandboxMode;
  }

  public getHighestUnlockedTier(): number {
    return this.highestUnlockedTier;
  }

  public isSandboxMode(): boolean {
    return this.sandboxMode;
  }

  public setSandboxMode(enabled: boolean, world: ChunkedWorld): void {
    this.sandboxMode = enabled;
    if (enabled) {
      world.expandPlayableHalfExtent(128);
    }
  }

  public restoreState(highestTier: number, sandbox: boolean, world: ChunkedWorld): void {
    this.highestUnlockedTier = Math.max(0, Math.min(ECOSYSTEM_MILESTONES.length - 1, highestTier));
    this.sandboxMode = sandbox;
    const tierSpec = ECOSYSTEM_MILESTONES[this.highestUnlockedTier];
    world.expandPlayableHalfExtent(sandbox ? 128 : tierSpec.expandedHalfExtent);
  }

  public isToolUnlocked(tool: SculptToolId): boolean {
    if (this.sandboxMode) return true;
    for (let t = 0; t <= this.highestUnlockedTier; t++) {
      if (ECOSYSTEM_MILESTONES[t].unlockTools.includes(tool)) {
        return true;
      }
    }
    return false;
  }

  public getToolUnlockTierTitle(tool: SculptToolId): string | null {
    for (const m of ECOSYSTEM_MILESTONES) {
      if (m.unlockTools.includes(tool)) return m.title;
    }
    return null;
  }

  public isPrefabUnlocked(prefabId: string): boolean {
    if (this.sandboxMode) return true;
    const meta = getPrefabMetadata(prefabId);
    if (!meta) return false;
    return meta.unlockTier <= this.highestUnlockedTier;
  }

  public getPrefabUnlockTierTitle(prefabId: string): string {
    const meta = getPrefabMetadata(prefabId);
    if (!meta) return '';
    return ECOSYSTEM_MILESTONES[meta.unlockTier]?.title ?? '';
  }

  public static evaluateCondition(cond: IslandCondition, metrics: IslandSnapshotMetrics): ConditionProgress {
    switch (cond.type) {
      case 'min_metric': {
        const cur = metrics[cond.metric];
        return {
          description: cond.description,
          current: cur,
          target: cond.target,
          met: cur >= cond.target,
        };
      }
      case 'entity_tag_count': {
        const cur = metrics.tagCounts[cond.tag] ?? 0;
        return {
          description: cond.description,
          current: cur,
          target: cond.target,
          met: cur >= cond.target,
        };
      }
      case 'spatial_feature': {
        const met = Boolean(metrics[cond.feature]);
        return {
          description: cond.description,
          current: met ? 1 : 0,
          target: 1,
          met,
        };
      }
    }
  }

  /**
   * Analyzes the island, advances any newly satisfied Ecosystem Milestones, expands playable sea bounds,
   * and returns any newly unlocked tiers so the UI can play a gentle celebratory toast + chime.
   */
  public evaluateWorld(world: ChunkedWorld): {
    status: ProgressionStatus;
    newlyUnlocked: MilestoneTier[];
  } {
    const metrics = analyzeIsland(world);
    const newlyUnlocked: MilestoneTier[] = [];

    while (this.highestUnlockedTier + 1 < ECOSYSTEM_MILESTONES.length) {
      const candidate = ECOSYSTEM_MILESTONES[this.highestUnlockedTier + 1];
      const allMet = candidate.conditions.every(
        (c) => ProgressionEngine.evaluateCondition(c, metrics).met
      );
      if (allMet) {
        this.highestUnlockedTier = candidate.tier;
        world.expandPlayableHalfExtent(candidate.expandedHalfExtent);
        newlyUnlocked.push(candidate);
      } else {
        break;
      }
    }

    if (this.sandboxMode) {
      world.expandPlayableHalfExtent(128);
    } else {
      world.expandPlayableHalfExtent(ECOSYSTEM_MILESTONES[this.highestUnlockedTier].expandedHalfExtent);
    }

    const currentMilestone = ECOSYSTEM_MILESTONES[this.highestUnlockedTier];
    const nextMilestone =
      this.highestUnlockedTier + 1 < ECOSYSTEM_MILESTONES.length
        ? ECOSYSTEM_MILESTONES[this.highestUnlockedTier + 1]
        : null;

    const nextConditions = nextMilestone
      ? nextMilestone.conditions.map((c) => ProgressionEngine.evaluateCondition(c, metrics))
      : [];

    let overallNextFraction = 1;
    if (nextConditions.length > 0) {
      const sum = nextConditions.reduce(
        (acc, c) => acc + Math.min(1, c.current / Math.max(0.001, c.target)),
        0
      );
      overallNextFraction = sum / nextConditions.length;
    }

    const status: ProgressionStatus = {
      highestUnlockedTier: this.highestUnlockedTier,
      currentMilestone,
      nextMilestone,
      nextConditions,
      overallNextFraction,
      sandboxMode: this.sandboxMode,
      metrics,
    };

    this.lastStatus = status;
    return { status, newlyUnlocked };
  }

  public getLastStatus(): ProgressionStatus | null {
    return this.lastStatus;
  }
}
