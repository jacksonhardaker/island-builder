import {
  CHUNK_SIZE,
  MIN_HEIGHT_STEPS,
  PlacedEntity,
  SEA_LEVEL_STEPS,
  SerializedChunk,
  SurfaceMaterial,
} from './types';

export const MAX_STACK_LEVEL = 3;

export class IslandChunk {
  public readonly cx: number;
  public readonly cz: number;
  public readonly heights: Uint8Array;
  public readonly waterLevels: Uint8Array;
  public readonly materials: Uint8Array;
  /**
   * Keyed by `(stackLevel << 8) | localIndex` where `localIndex` is in `[0..255]` (`16x16`)
   * and `stackLevel` is in `[0..3]`. Ground-level entities (`stackLevel = 0`) use keys `0..255`!
   */
  public readonly entities: Map<number, PlacedEntity>;
  public dirty = true;

  constructor(cx: number, cz: number) {
    this.cx = cx;
    this.cz = cz;
    const count = CHUNK_SIZE * CHUNK_SIZE;
    this.heights = new Uint8Array(count).fill(MIN_HEIGHT_STEPS);
    this.waterLevels = new Uint8Array(count).fill(SEA_LEVEL_STEPS);
    this.materials = new Uint8Array(count).fill(SurfaceMaterial.Sand);
    this.entities = new Map();
  }

  public static localIndex(lx: number, lz: number): number {
    return lz * CHUNK_SIZE + lx;
  }

  public static entityKey(lx: number, lz: number, stackLevel = 0): number {
    const clampedLayer = Math.max(0, Math.min(MAX_STACK_LEVEL, stackLevel | 0));
    return (clampedLayer << 8) | (lz * CHUNK_SIZE + lx);
  }

  public toJSON(): SerializedChunk {
    return {
      cx: this.cx,
      cz: this.cz,
      heights: Array.from(this.heights),
      waterLevels: Array.from(this.waterLevels),
      materials: Array.from(this.materials),
      entities: Array.from(this.entities.values()),
    };
  }

  public static fromJSON(data: SerializedChunk): IslandChunk {
    const chunk = new IslandChunk(data.cx, data.cz);
    chunk.heights.set(data.heights);
    chunk.waterLevels.set(data.waterLevels);
    chunk.materials.set(data.materials);
    for (const ent of data.entities) {
      const lx = ((ent.wx % CHUNK_SIZE) + CHUNK_SIZE) % CHUNK_SIZE;
      const lz = ((ent.wz % CHUNK_SIZE) + CHUNK_SIZE) % CHUNK_SIZE;
      const layer = ent.stackLevel ?? 0;
      chunk.entities.set(IslandChunk.entityKey(lx, lz, layer), { ...ent });
    }
    chunk.dirty = true;
    return chunk;
  }
}
