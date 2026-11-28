import { ChunkedWorld } from '../world/ChunkedWorld';
import { CellSnapshot } from '../world/types';

export interface CellDelta {
  wx: number;
  wz: number;
  before: CellSnapshot;
  after: CellSnapshot;
}

export interface WorldCommand {
  label: string;
  deltas: CellDelta[];
}

export class StrokeRecorder {
  private beforeSnapshots = new Map<string, { wx: number; wz: number; before: CellSnapshot }>();
  private world: ChunkedWorld;
  public readonly label: string;

  constructor(world: ChunkedWorld, label: string) {
    this.world = world;
    this.label = label;
  }

  public recordBefore(wx: number, wz: number): void {
    const key = `${wx},${wz}`;
    if (!this.beforeSnapshots.has(key)) {
      this.beforeSnapshots.set(key, {
        wx,
        wz,
        before: this.world.getCellSnapshot(wx, wz),
      });
    }
  }

  public finalize(): WorldCommand | null {
    const deltas: CellDelta[] = [];
    for (const entry of this.beforeSnapshots.values()) {
      const after = this.world.getCellSnapshot(entry.wx, entry.wz);
      if (
        after.height !== entry.before.height ||
        after.waterLevel !== entry.before.waterLevel ||
        after.material !== entry.before.material
      ) {
        deltas.push({
          wx: entry.wx,
          wz: entry.wz,
          before: entry.before,
          after,
        });
      }
    }
    return deltas.length > 0 ? { label: this.label, deltas } : null;
  }
}

export class CommandHistory {
  private undoStack: WorldCommand[] = [];
  private redoStack: WorldCommand[] = [];
  private readonly maxDepth: number;

  constructor(maxDepth = 30) {
    this.maxDepth = maxDepth;
  }

  public push(command: WorldCommand | null): void {
    if (!command || command.deltas.length === 0) return;
    this.undoStack.push(command);
    if (this.undoStack.length > this.maxDepth) {
      this.undoStack.shift();
    }
    this.redoStack.length = 0;
  }

  public canUndo(): boolean {
    return this.undoStack.length > 0;
  }

  public canRedo(): boolean {
    return this.redoStack.length > 0;
  }

  public undo(world: ChunkedWorld): boolean {
    const cmd = this.undoStack.pop();
    if (!cmd) return false;
    for (let i = cmd.deltas.length - 1; i >= 0; i--) {
      const d = cmd.deltas[i];
      world.setCell(d.wx, d.wz, d.before);
    }
    this.redoStack.push(cmd);
    return true;
  }

  public redo(world: ChunkedWorld): boolean {
    const cmd = this.redoStack.pop();
    if (!cmd) return false;
    for (const d of cmd.deltas) {
      world.setCell(d.wx, d.wz, d.after);
    }
    this.undoStack.push(cmd);
    return true;
  }

  public clear(): void {
    this.undoStack.length = 0;
    this.redoStack.length = 0;
  }
}
