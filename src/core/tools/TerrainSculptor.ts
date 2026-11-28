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
  radius: number; // Fine cell radius (e.g., 3 = Small 0.75u, 6 = Medium 1.5u, 10 = Large 2.5u)
}

/**
 * Smooth cosine-bell radial brush session for fine 0.25u blocks & 0.125u height steps.
 * Accumulates fractional height deltas across pointer movement so strokes sculpt soft, gradual rises and dips!
 */
export class TerrainBrushSession {
  private readonly world: ChunkedWorld;
  public readonly recorder: StrokeRecorder;
  private readonly options: BrushOptions;
  private readonly heightAccumulator = new Map<string, number>();
  private lastStampCenter: { wx: number; wz: number } | null = null;

  constructor(world: ChunkedWorld, options: BrushOptions) {
    this.world = world;
    this.options = options;
    this.recorder = new StrokeRecorder(world, options.tool);
  }

  public applyAt(centerX: number, centerZ: number, forceStamp = false): boolean {
    if (!this.world.isWithinPlayableBounds(centerX, centerZ)) {
      return false;
    }

    // Space stamps evenly along drag path (~1.2 fine cells) so holding still doesn't skyrocket spikes
    if (!forceStamp && this.lastStampCenter) {
      const moveDist = Math.hypot(centerX - this.lastStampCenter.wx, centerZ - this.lastStampCenter.wz);
      if (moveDist < 1.1) {
        return false;
      }
    }
    this.lastStampCenter = { wx: centerX, wz: centerZ };

    const r = Math.max(0, Math.min(14, Math.round(this.options.radius)));
    let editedAny = false;

    if (this.options.tool === 'smooth') {
      editedAny = this.applySmoothKernel(centerX, centerZ, Math.max(2, r));
    } else if (this.options.tool === 'pond') {
      editedAny = this.applyPondBowlAndFill(centerX, centerZ, Math.max(3, r));
    } else if (this.options.tool === 'paint_grass' || this.options.tool === 'paint_sand') {
      editedAny = this.applyPaintBrush(centerX, centerZ, r);
    } else if (this.options.tool === 'raise' || this.options.tool === 'lower') {
      editedAny = this.applyBellCurveSculpt(centerX, centerZ, r, this.options.tool === 'raise' ? 1 : -1);
    }

    if (editedAny) {
      reconcileWaterRegion(
        this.world,
        centerX - r - 2,
        centerX + r + 2,
        centerZ - r - 2,
        centerZ + r + 2,
        this.recorder
      );
    }
    return editedAny;
  }

  private applyBellCurveSculpt(centerX: number, centerZ: number, radius: number, dir: 1 | -1): boolean {
    if (radius === 0) {
      // Single-cell precision tap
      const h = this.world.getHeight(centerX, centerZ);
      let nextH = h + dir * 2;
      if (dir > 0 && h < SEA_LEVEL_STEPS) {
        nextH = SEA_LEVEL_STEPS;
      }
      nextH = Math.max(MIN_HEIGHT_STEPS, Math.min(MAX_HEIGHT_STEPS, nextH));
      if (nextH === h) return false;
      this.recorder.recordBefore(centerX, centerZ);
      this.world.setCell(centerX, centerZ, {
        height: nextH,
        waterLevel: nextH < SEA_LEVEL_STEPS ? SEA_LEVEL_STEPS : 0,
        material: this.pickNaturalMaterial(centerX, centerZ, nextH),
      });
      return true;
    }

    let changed = false;
    const rFloat = radius + 0.5;

    for (let dz = -radius; dz <= radius; dz++) {
      for (let dx = -radius; dx <= radius; dx++) {
        const dist = Math.hypot(dx, dz);
        if (dist > rFloat) continue;

        const wx = centerX + dx;
        const wz = centerZ + dz;
        if (!this.world.isWithinPlayableBounds(wx, wz)) continue;

        // Smooth cosine bell falloff: 1.0 at center -> 0.0 at radius edge
        const normDist = dist / rFloat;
        const weight = 0.5 * (1 + Math.cos(Math.PI * normDist));

        const curH = this.world.getHeight(wx, wz);

        // When raising deep ocean floor, gently bring up a sloped coastal shoal & beach dome effortlessly!
        let strength = dir > 0 ? 2.15 : -2.0;
        if (dir > 0 && curH < SEA_LEVEL_STEPS - 4 && weight > 0.22) {
          const targetShoal = Math.round(SEA_LEVEL_STEPS - 5 + weight * 7.5);
          if (targetShoal > curH) {
            this.recorder.recordBefore(wx, wz);
            this.world.setCell(wx, wz, {
              height: targetShoal,
              waterLevel: targetShoal < SEA_LEVEL_STEPS ? SEA_LEVEL_STEPS : 0,
              material: this.pickNaturalMaterial(wx, wz, targetShoal),
            });
            changed = true;
            continue;
          }
        }

        const key = `${wx},${wz}`;
        const acc = (this.heightAccumulator.get(key) ?? 0) + weight * strength;
        const wholeSteps = acc > 0 ? Math.floor(acc) : Math.ceil(acc);

        if (wholeSteps !== 0) {
          this.heightAccumulator.set(key, acc - wholeSteps);
          const nextH = Math.max(MIN_HEIGHT_STEPS, Math.min(MAX_HEIGHT_STEPS, curH + wholeSteps));
          if (nextH !== curH) {
            this.recorder.recordBefore(wx, wz);
            if (nextH < SEA_LEVEL_STEPS) {
              this.world.removeEntityAt(wx, wz);
            }
            this.world.setCell(wx, wz, {
              height: nextH,
              waterLevel: nextH < SEA_LEVEL_STEPS ? SEA_LEVEL_STEPS : 0,
              material: this.pickNaturalMaterial(wx, wz, nextH),
            });
            changed = true;
          }
        } else {
          this.heightAccumulator.set(key, acc);
        }
      }
    }

    return changed;
  }

  private pickNaturalMaterial(wx: number, wz: number, nextH: number): SurfaceMaterial {
    const existing = this.world.getMaterial(wx, wz);
    if (nextH <= SEA_LEVEL_STEPS + 2) {
      return SurfaceMaterial.Sand;
    }
    if (existing === SurfaceMaterial.CobblePath || existing === SurfaceMaterial.WoodDeck) {
      return existing;
    }
    if (nextH >= 38) {
      return SurfaceMaterial.CliffStone;
    }
    if (existing === SurfaceMaterial.Sand || existing === SurfaceMaterial.PondBed) {
      return SurfaceMaterial.Grass;
    }
    return existing;
  }

  private applySmoothKernel(centerX: number, centerZ: number, radius: number): boolean {
    const targets: Array<{ wx: number; wz: number; curH: number; avgH: number; falloff: number }> = [];
    const rFloat = radius + 0.5;

    for (let dz = -radius; dz <= radius; dz++) {
      for (let dx = -radius; dx <= radius; dx++) {
        const dist = Math.hypot(dx, dz);
        if (dist > rFloat) continue;
        const wx = centerX + dx;
        const wz = centerZ + dz;
        if (!this.world.isWithinPlayableBounds(wx, wz)) continue;

        // 5x5 wide Gaussian-style neighborhood average for ultra-soft gradual slopes
        let sum = 0;
        let wTotal = 0;
        for (let kz = -2; kz <= 2; kz++) {
          for (let kx = -2; kx <= 2; kx++) {
            const kw = Math.max(1, 6 - (Math.abs(kx) + Math.abs(kz)));
            sum += this.world.getHeight(wx + kx, wz + kz) * kw;
            wTotal += kw;
          }
        }
        const falloff = 0.5 * (1 + Math.cos((Math.PI * dist) / rFloat));
        targets.push({
          wx,
          wz,
          curH: this.world.getHeight(wx, wz),
          avgH: sum / wTotal,
          falloff,
        });
      }
    }

    let changed = false;
    for (const t of targets) {
      const diff = (t.avgH - t.curH) * t.falloff * 0.72;
      if (Math.abs(diff) < 0.15) continue;

      const key = `${t.wx},${t.wz}`;
      const acc = (this.heightAccumulator.get(key) ?? 0) + diff;
      const stepDelta = acc > 0 ? Math.floor(acc + 0.25) : Math.ceil(acc - 0.25);

      if (stepDelta !== 0) {
        this.heightAccumulator.set(key, acc - stepDelta);
        const nextH = Math.max(MIN_HEIGHT_STEPS, Math.min(MAX_HEIGHT_STEPS, t.curH + stepDelta));
        if (nextH !== t.curH) {
          this.recorder.recordBefore(t.wx, t.wz);
          this.world.setCell(t.wx, t.wz, {
            height: nextH,
            material: this.pickNaturalMaterial(t.wx, t.wz, nextH),
          });
          changed = true;
        }
      } else {
        this.heightAccumulator.set(key, acc);
      }
    }
    return changed;
  }

  private applyPondBowlAndFill(centerX: number, centerZ: number, radius: number): boolean {
    let changed = false;
    const rFloat = radius + 0.5;
    const centerH = this.world.getHeight(centerX, centerZ);

    for (let dz = -radius; dz <= radius; dz++) {
      for (let dx = -radius; dx <= radius; dx++) {
        const dist = Math.hypot(dx, dz);
        if (dist > rFloat) continue;
        const wx = centerX + dx;
        const wz = centerZ + dz;
        if (!this.world.isWithinPlayableBounds(wx, wz)) continue;

        const h = this.world.getHeight(wx, wz);
        const bowlFactor = Math.cos((dist / rFloat) * (Math.PI * 0.5));
        const carveSteps = Math.max(1, Math.round(bowlFactor * 3.2));

        if (h >= SEA_LEVEL_STEPS - 2 && h >= centerH - 2) {
          const nextH = Math.max(SEA_LEVEL_STEPS - 4, h - carveSteps);
          if (nextH !== h) {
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
    }

    const filledLevel = fillEnclosedBasin(this.world, centerX, centerZ, this.recorder);
    return changed || filledLevel > 0;
  }

  private applyPaintBrush(centerX: number, centerZ: number, radius: number): boolean {
    let changed = false;
    const rFloat = Math.max(0.5, radius + 0.35);

    for (let dz = -radius; dz <= radius; dz++) {
      for (let dx = -radius; dx <= radius; dx++) {
        if (Math.hypot(dx, dz) > rFloat) continue;
        const wx = centerX + dx;
        const wz = centerZ + dz;
        if (!this.world.isWithinPlayableBounds(wx, wz)) continue;

        const h = this.world.getHeight(wx, wz);
        if (h < SEA_LEVEL_STEPS) continue;
        const mat = this.world.getMaterial(wx, wz);

        if (this.options.tool === 'paint_grass') {
          const target =
            ((wx * 73856093) ^ (wz * 19349663)) % 5 === 0
              ? SurfaceMaterial.LushMeadow
              : SurfaceMaterial.Grass;
          if (mat !== target && mat !== SurfaceMaterial.LushMeadow) {
            this.recorder.recordBefore(wx, wz);
            this.world.setCell(wx, wz, { material: target });
            changed = true;
          }
        } else if (this.options.tool === 'paint_sand' && mat !== SurfaceMaterial.Sand) {
          this.recorder.recordBefore(wx, wz);
          this.world.setCell(wx, wz, { material: SurfaceMaterial.Sand });
          changed = true;
        }
      }
    }
    return changed;
  }
}
