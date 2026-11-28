import { ChunkedWorld } from '../world/ChunkedWorld';
import { CellSnapshot, PlacedEntity } from '../world/types';

export interface CellDelta {
  wx: number;
  wz: number;
  before: CellSnapshot;
  after: CellSnapshot;
}

export interface EntityDelta {
  wx: number;
  wz: number;
  before: PlacedEntity | undefined;
  after: PlacedEntity | undefined;
}

export interface WorldCommand {
  label: string;
  deltas: CellDelta[];
  entityDeltas: EntityDelta[];
}

function cloneEntity(ent: PlacedEntity | undefined): PlacedEntity | undefined {
  return ent ? { ...ent } : undefined;
}

function entitiesEqual(a: PlacedEntity | undefined, b: PlacedEntity | undefined): boolean {
  if (!a && !b) return true;
  if (!a || !b) return false;
  return (
    a.id === b.id &&
    a.prefabId === b.prefabId &&
    a.wx === b.wx &&
    a.wz === b.wz &&
    a.rotationQuarterTurns === b.rotationQuarterTurns
  );
}

export class StrokeRecorder {
  private beforeCells = new Map<string, { wx: number; wz: number; before: CellSnapshot }>();
  private beforeEntities = new Map<string, { wx: number; wz: number; before: PlacedEntity | undefined }>();
  private world: ChunkedWorld;
  public readonly label: string;

  constructor(world: ChunkedWorld, label: string) {
    this.world = world;
    this.label = label;
  }

  public recordBefore(wx: number, wz: number): void {
    const key = `${wx},${wz}`;
    if (!this.beforeCells.has(key)) {
      this.beforeCells.set(key, {
        wx,
        wz,
        before: this.world.getCellSnapshot(wx, wz),
      });
    }
  }

  public recordEntityBefore(wx: number, wz: number): void {
    const key = `${wx},${wz}`;
    if (!this.beforeEntities.has(key)) {
      this.beforeEntities.set(key, {
        wx,
        wz,
        before: cloneEntity(this.world.getEntityAt(wx, wz)),
      });
    }
  }

  public finalize(): WorldCommand | null {
    const deltas: CellDelta[] = [];
    for (const entry of this.beforeCells.values()) {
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

    const entityDeltas: EntityDelta[] = [];
    for (const entry of this.beforeEntities.values()) {
      const after = cloneEntity(this.world.getEntityAt(entry.wx, entry.wz));
      if (!entitiesEqual(entry.before, after)) {
        entityDeltas.push({
          wx: entry.wx,
          wz: entry.wz,
          before: entry.before,
          after,
        });
      }
    }

    return deltas.length > 0 || entityDeltas.length > 0
      ? { label: this.label, deltas, entityDeltas }
      : null;
  }
}

export class CommandHistory {
  private undoStack: WorldCommand[] = [];
  private redoStack: WorldCommand[] = [];
  private readonly maxDepth: number;

  constructor(maxDepth = 40) {
    this.maxDepth = maxDepth;
  }

  public push(command: WorldCommand | null): void {
    if (!command || (command.deltas.length === 0 && command.entityDeltas.length === 0)) return;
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

    for (let i = cmd.entityDeltas.length - 1; i >= 0; i--) {
      const ed = cmd.entityDeltas[i];
      if (ed.before) {
        world.setEntityAt(ed.before);
      } else {
        world.removeEntityAt(ed.wx, ed.wz);
      }
    }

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

    for (const ed of cmd.entityDeltas) {
      if (ed.after) {
        world.setEntityAt(ed.after);
      } else {
        world.removeEntityAt(ed.wx, ed.wz);
      }
    }

    this.undoStack.push(cmd);
    return true;
  }

  public clear(): void {
    this.undoStack.length = 0;
    this.redoStack.length = 0;
  }
}
