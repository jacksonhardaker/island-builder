import { ChunkedWorld } from '../world/ChunkedWorld';
import {
  MAX_HEIGHT_STEPS,
  MIN_HEIGHT_STEPS,
  SEA_LEVEL_STEPS,
  SurfaceMaterial,
} from '../world/types';
import { StrokeRecorder } from './CommandHistory';
import { fillEnclosedBasin, reconcileWaterRegion } from './WaterBasinSolver';

export type SculptToolId =
  | 'raise'
  | 'lower'
  | 'smooth'
  | 'pond'
  | 'paint_grass'
  | 'paint_sand'
  | 'camera';

export interface BrushOptions {
  tool: SculptToolId;
  radius: number; // 0 = single block, 1 = 3x3 soft circle, 2 = 5x5 circle
}

/**
 * Stateful brush session for a single pointer-down -> pointer-move -> pointer-up stroke.
 * Tracks per-cell cooldowns/accumulators so dragging across the island feels calm, even, and predictable.
 */
export class TerrainBrushSession {
  private readonly world: ChunkedWorld;
  public readonly recorder: StrokeRecorder;
  private readonly options: BrushOptions;
  private readonly visitedCooldown = new Map<string, number>();
  private readonly smoothAccumulator = new Map<string, number>();
  private stepCount = 0;

  constructor(world: ChunkedWorld, options: BrushOptions) {
    this.world = world;
    this.options = options;
    this.recorder = new StrokeRecorder(world, options.tool);
  }

  public applyAt(centerX: number, centerZ: number): boolean {
    if (!this.world.isWithinPlayableBounds(centerX, centerZ)) {
      return false;
    }
    this.stepCount++;
    const r = Math.max(0, Math.min(3, Math.round(this.options.radius)));
    let editedAny = false;

    if (this.options.tool === 'smooth') {
      editedAny = this.applySmoothKernel(centerX, centerZ, Math.max(1, r));
    } else if (this.options.tool === 'pond') {
      editedAny = this.applyPondCarveAndFill(centerX, centerZ, r);
    } else {
      for (let dz = -r; dz <= r; dz++) {
        for (let dx = -r; dx <= r; dx++) {
          if (dx * dx + dz * dz > r * r + 0.35) continue;
          const wx = centerX + dx;
          const wz = centerZ + dz;
          if (!this.world.isWithinPlayableBounds(wx, wz)) continue;

          const key = `${wx},${wz}`;
          const lastStep = this.visitedCooldown.get(key) ?? -999;
          // Prevent skyrocketing pillars when holding finger still on one tile
          if (this.stepCount - lastStep < 6) continue;

          if (this.applySingleCellTool(wx, wz)) {
            this.visitedCooldown.set(key, this.stepCount);
            editedAny = true;
          }
        }
      }
    }

    if (editedAny) {
      reconcileWaterRegion(
        this.world,
        centerX - r - 1,
        centerX + r + 1,
        centerZ - r - 1,
        centerZ + r + 1,
        this.recorder
      );
    }
    return editedAny;
  }

  private applySingleCellTool(wx: number, wz: number): boolean {
    const h = this.world.getHeight(wx, wz);
    const mat = this.world.getMaterial(wx, wz);

    switch (this.options.tool) {
      case 'raise': {
        if (h >= MAX_HEIGHT_STEPS) return false;
        this.recorder.recordBefore(wx, wz);
        // Gentle beach building: submerged seabed lifts straight to dry sandbar (SEA_LEVEL_STEPS) on first touch!
        const nextH = h < SEA_LEVEL_STEPS ? SEA_LEVEL_STEPS : h + 1;
        let nextMat = mat;
        if (nextH === SEA_LEVEL_STEPS) {
          nextMat = SurfaceMaterial.Sand;
        } else if (nextH === SEA_LEVEL_STEPS + 1 && mat === SurfaceMaterial.Sand) {
          nextMat = SurfaceMaterial.Grass;
        } else if (nextH >= 11 && mat !== SurfaceMaterial.CobblePath) {
          nextMat = SurfaceMaterial.CliffStone;
        }
        this.world.setCell(wx, wz, {
          height: nextH,
          waterLevel: 0,
          material: nextMat,
        });
        return true;
      }

      case 'lower': {
        if (h <= MIN_HEIGHT_STEPS) return false;
        this.recorder.recordBefore(wx, wz);
        const nextH = h - 1;
        let nextMat = mat;
        if (nextH <= SEA_LEVEL_STEPS) {
          nextMat = SurfaceMaterial.Sand;
        }
        if (nextH < SEA_LEVEL_STEPS) {
          this.world.removeEntityAt(wx, wz);
        }
        this.world.setCell(wx, wz, {
          height: nextH,
          waterLevel: nextH < SEA_LEVEL_STEPS ? SEA_LEVEL_STEPS : 0,
          material: nextMat,
        });
        return true;
      }

      case 'paint_grass': {
        if (h < SEA_LEVEL_STEPS || mat === SurfaceMaterial.LushMeadow) return false;
        this.recorder.recordBefore(wx, wz);
        this.world.setCell(wx, wz, {
          material: mat === SurfaceMaterial.Grass ? SurfaceMaterial.LushMeadow : SurfaceMaterial.Grass,
        });
        return true;
      }

      case 'paint_sand': {
        if (mat === SurfaceMaterial.Sand) return false;
        this.recorder.recordBefore(wx, wz);
        this.world.setCell(wx, wz, { material: SurfaceMaterial.Sand });
        return true;
      }

      default:
        return false;
    }
  }

  private applySmoothKernel(centerX: number, centerZ: number, radius: number): boolean {
    const targets: Array<{ wx: number; wz: number; currentH: number; avgH: number }> = [];

    for (let dz = -radius; dz <= radius; dz++) {
      for (let dx = -radius; dx <= radius; dx++) {
        if (dx * dx + dz * dz > radius * radius + 0.5) continue;
        const wx = centerX + dx;
        const wz = centerZ + dz;
        if (!this.world.isWithinPlayableBounds(wx, wz)) continue;

        let weightedSum = 0;
        let weightTotal = 0;
        for (let kz = -1; kz <= 1; kz++) {
          for (let kx = -1; kx <= 1; kx++) {
            const weight = kx === 0 && kz === 0 ? 4 : kx === 0 || kz === 0 ? 2 : 1;
            weightedSum += this.world.getHeight(wx + kx, wz + kz) * weight;
            weightTotal += weight;
          }
        }
        targets.push({
          wx,
          wz,
          currentH: this.world.getHeight(wx, wz),
          avgH: weightedSum / weightTotal,
        });
      }
    }

    let changed = false;
    for (const t of targets) {
      const diff = t.avgH - t.currentH;
      if (Math.abs(diff) < 0.32) continue;

      const key = `${t.wx},${t.wz}`;
      const prevAcc = this.smoothAccumulator.get(key) ?? 0;
      const nextAcc = prevAcc + diff * 0.55;

      if (Math.abs(nextAcc) >= 0.5) {
        const step = nextAcc > 0 ? 1 : -1;
        const nextH = Math.max(MIN_HEIGHT_STEPS, Math.min(MAX_HEIGHT_STEPS, t.currentH + step));
        if (nextH !== t.currentH) {
          this.recorder.recordBefore(t.wx, t.wz);
          const nextMat =
            nextH <= SEA_LEVEL_STEPS
              ? SurfaceMaterial.Sand
              : this.world.getMaterial(t.wx, t.wz) === SurfaceMaterial.CliffStone && nextH < 10
              ? SurfaceMaterial.Grass
              : this.world.getMaterial(t.wx, t.wz);
          this.world.setCell(t.wx, t.wz, { height: nextH, material: nextMat });
          this.smoothAccumulator.set(key, 0);
          changed = true;
        }
      } else {
        this.smoothAccumulator.set(key, nextAcc);
      }
    }
    return changed;
  }

  private applyPondCarveAndFill(centerX: number, centerZ: number, radius: number): boolean {
    const key = `${centerX},${centerZ}`;
    const lastStep = this.visitedCooldown.get(key) ?? -999;
    if (this.stepCount - lastStep < 5) return false;
    this.visitedCooldown.set(key, this.stepCount);

    let changed = false;
    const effectiveR = Math.max(1, radius);

    // Ensure a gentle rim around single-tile flatland clicks, or carve interior by 1 step so a pond forms effortlessly
    const centerH = this.world.getHeight(centerX, centerZ);
    for (let dz = -effectiveR; dz <= effectiveR; dz++) {
      for (let dx = -effectiveR; dx <= effectiveR; dx++) {
        const distSq = dx * dx + dz * dz;
        if (distSq > effectiveR * effectiveR) continue;
        const wx = centerX + dx;
        const wz = centerZ + dz;
        if (!this.world.isWithinPlayableBounds(wx, wz)) continue;

        const h = this.world.getHeight(wx, wz);
        if (h >= SEA_LEVEL_STEPS && h >= centerH) {
          const nextH = Math.max(SEA_LEVEL_STEPS - 1, h - 1);
          this.recorder.recordBefore(wx, wz);
          this.world.removeEntityAt(wx, wz);
          this.world.setCell(wx, wz, {
            height: nextH,
            material: nextH < SEA_LEVEL_STEPS ? SurfaceMaterial.Sand : SurfaceMaterial.PondBed,
          });
          changed = true;
        }
      }
    }

    const filledLevel = fillEnclosedBasin(this.world, centerX, centerZ, this.recorder);
    return changed || filledLevel > 0;
  }
}
