import { IslandChunk } from './IslandChunk';
import {
  CellSnapshot,
  CHUNK_SIZE,
  MAX_HEIGHT_STEPS,
  MIN_HEIGHT_STEPS,
  PlacedEntity,
  SEA_LEVEL_STEPS,
  SerializedWorld,
  SurfaceMaterial,
  WorldBounds,
} from './types';

export class ChunkedWorld {
  private chunks = new Map<string, IslandChunk>();
  public playableHalfExtent: number;
  public versionCounter = 0;

  constructor(playableHalfExtent = 16) {
    this.playableHalfExtent = playableHalfExtent;
    this.ensurePlayableChunksAllocated();
  }

  public static chunkKey(cx: number, cz: number): string {
    return `${cx},${cz}`;
  }

  public static worldToChunkCoords(wx: number, wz: number): {
    cx: number;
    cz: number;
    lx: number;
    lz: number;
    index: number;
  } {
    const cx = Math.floor(wx / CHUNK_SIZE);
    const cz = Math.floor(wz / CHUNK_SIZE);
    const lx = ((wx % CHUNK_SIZE) + CHUNK_SIZE) % CHUNK_SIZE;
    const lz = ((wz % CHUNK_SIZE) + CHUNK_SIZE) % CHUNK_SIZE;
    return {
      cx,
      cz,
      lx,
      lz,
      index: lz * CHUNK_SIZE + lx,
    };
  }

  public getPlayableBounds(): WorldBounds {
    return {
      minX: -this.playableHalfExtent,
      maxX: this.playableHalfExtent - 1,
      minZ: -this.playableHalfExtent,
      maxZ: this.playableHalfExtent - 1,
    };
  }

  public isWithinPlayableBounds(wx: number, wz: number): boolean {
    const b = this.getPlayableBounds();
    return wx >= b.minX && wx <= b.maxX && wz >= b.minZ && wz <= b.maxZ;
  }

  public expandPlayableHalfExtent(newHalfExtent: number): void {
    if (newHalfExtent > this.playableHalfExtent) {
      this.playableHalfExtent = newHalfExtent;
      this.ensurePlayableChunksAllocated();
      this.versionCounter++;
    }
  }

  public ensurePlayableChunksAllocated(): void {
    const b = this.getPlayableBounds();
    // Allocate 1 extra ring of ocean floor chunks so shoreline meshes and terrain data textures blend seamlessly
    const minCx = Math.floor((b.minX - 4) / CHUNK_SIZE);
    const maxCx = Math.floor((b.maxX + 4) / CHUNK_SIZE);
    const minCz = Math.floor((b.minZ - 4) / CHUNK_SIZE);
    const maxCz = Math.floor((b.maxZ + 4) / CHUNK_SIZE);

    for (let cz = minCz; cz <= maxCz; cz++) {
      for (let cx = minCx; cx <= maxCx; cx++) {
        this.getOrCreateChunk(cx, cz);
      }
    }
  }

  public getChunk(cx: number, cz: number): IslandChunk | undefined {
    return this.chunks.get(ChunkedWorld.chunkKey(cx, cz));
  }

  public getOrCreateChunk(cx: number, cz: number): IslandChunk {
    const key = ChunkedWorld.chunkKey(cx, cz);
    let chunk = this.chunks.get(key);
    if (!chunk) {
      chunk = new IslandChunk(cx, cz);
      this.chunks.set(key, chunk);
    }
    return chunk;
  }

  public getAllChunks(): IterableIterator<IslandChunk> {
    return this.chunks.values();
  }

  public getHeight(wx: number, wz: number): number {
    const { cx, cz, index } = ChunkedWorld.worldToChunkCoords(wx, wz);
    const chunk = this.chunks.get(ChunkedWorld.chunkKey(cx, cz));
    return chunk ? chunk.heights[index] : MIN_HEIGHT_STEPS;
  }

  public getWaterLevel(wx: number, wz: number): number {
    const { cx, cz, index } = ChunkedWorld.worldToChunkCoords(wx, wz);
    const chunk = this.chunks.get(ChunkedWorld.chunkKey(cx, cz));
    return chunk ? chunk.waterLevels[index] : SEA_LEVEL_STEPS;
  }

  public getMaterial(wx: number, wz: number): SurfaceMaterial {
    const { cx, cz, index } = ChunkedWorld.worldToChunkCoords(wx, wz);
    const chunk = this.chunks.get(ChunkedWorld.chunkKey(cx, cz));
    return chunk ? (chunk.materials[index] as SurfaceMaterial) : SurfaceMaterial.Sand;
  }

  public getCellSnapshot(wx: number, wz: number): CellSnapshot {
    const { cx, cz, index } = ChunkedWorld.worldToChunkCoords(wx, wz);
    const chunk = this.chunks.get(ChunkedWorld.chunkKey(cx, cz));
    if (!chunk) {
      return {
        height: MIN_HEIGHT_STEPS,
        waterLevel: SEA_LEVEL_STEPS,
        material: SurfaceMaterial.Sand,
      };
    }
    return {
      height: chunk.heights[index],
      waterLevel: chunk.waterLevels[index],
      material: chunk.materials[index] as SurfaceMaterial,
    };
  }

  public setCell(wx: number, wz: number, patch: Partial<CellSnapshot>): void {
    const { cx, cz, lx, lz, index } = ChunkedWorld.worldToChunkCoords(wx, wz);
    const chunk = this.getOrCreateChunk(cx, cz);

    let changed = false;
    if (patch.height !== undefined) {
      const clamped = Math.max(MIN_HEIGHT_STEPS, Math.min(MAX_HEIGHT_STEPS, Math.round(patch.height)));
      if (chunk.heights[index] !== clamped) {
        chunk.heights[index] = clamped;
        changed = true;
      }
    }
    if (patch.waterLevel !== undefined) {
      const clampedW = Math.max(0, Math.min(MAX_HEIGHT_STEPS, Math.round(patch.waterLevel)));
      if (chunk.waterLevels[index] !== clampedW) {
        chunk.waterLevels[index] = clampedW;
        changed = true;
      }
    }
    if (patch.material !== undefined) {
      if (chunk.materials[index] !== patch.material) {
        chunk.materials[index] = patch.material;
        changed = true;
      }
    }

    if (changed) {
      chunk.dirty = true;
      this.versionCounter++;
      // Mark neighboring chunks dirty on border edits so cross-chunk faces & AO stay seamless
      if (lx === 0) this.markChunkDirty(cx - 1, cz);
      if (lx === CHUNK_SIZE - 1) this.markChunkDirty(cx + 1, cz);
      if (lz === 0) this.markChunkDirty(cx, cz - 1);
      if (lz === CHUNK_SIZE - 1) this.markChunkDirty(cx, cz + 1);
      if (lx === 0 && lz === 0) this.markChunkDirty(cx - 1, cz - 1);
      if (lx === CHUNK_SIZE - 1 && lz === 0) this.markChunkDirty(cx + 1, cz - 1);
      if (lx === 0 && lz === CHUNK_SIZE - 1) this.markChunkDirty(cx - 1, cz + 1);
      if (lx === CHUNK_SIZE - 1 && lz === CHUNK_SIZE - 1) this.markChunkDirty(cx + 1, cz + 1);
    }
  }

  public getEntityAt(wx: number, wz: number): PlacedEntity | undefined {
    const { cx, cz, index } = ChunkedWorld.worldToChunkCoords(wx, wz);
    const chunk = this.chunks.get(ChunkedWorld.chunkKey(cx, cz));
    return chunk?.entities.get(index);
  }

  public setEntityAt(entity: PlacedEntity): void {
    const { cx, cz, index } = ChunkedWorld.worldToChunkCoords(entity.wx, entity.wz);
    const chunk = this.getOrCreateChunk(cx, cz);
    chunk.entities.set(index, { ...entity });
    chunk.dirty = true;
    this.versionCounter++;
  }

  public removeEntityAt(wx: number, wz: number): PlacedEntity | undefined {
    const { cx, cz, index } = ChunkedWorld.worldToChunkCoords(wx, wz);
    const chunk = this.chunks.get(ChunkedWorld.chunkKey(cx, cz));
    if (!chunk) return undefined;
    const existing = chunk.entities.get(index);
    if (existing) {
      chunk.entities.delete(index);
      chunk.dirty = true;
      this.versionCounter++;
    }
    return existing;
  }

  public getAllEntities(): PlacedEntity[] {
    const result: PlacedEntity[] = [];
    for (const chunk of this.chunks.values()) {
      for (const ent of chunk.entities.values()) {
        result.push(ent);
      }
    }
    return result;
  }

  private markChunkDirty(cx: number, cz: number): void {
    const neighbor = this.chunks.get(ChunkedWorld.chunkKey(cx, cz));
    if (neighbor) {
      neighbor.dirty = true;
    }
  }

  public consumeDirtyChunks(): IslandChunk[] {
    const dirtyList: IslandChunk[] = [];
    for (const chunk of this.chunks.values()) {
      if (chunk.dirty) {
        chunk.dirty = false;
        dirtyList.push(chunk);
      }
    }
    return dirtyList;
  }

  public markAllChunksDirty(): void {
    for (const chunk of this.chunks.values()) {
      chunk.dirty = true;
    }
  }

  public toJSON(): SerializedWorld {
    const chunks = Array.from(this.chunks.values()).map((c) => c.toJSON());
    return {
      version: 1,
      playableHalfExtent: this.playableHalfExtent,
      chunks,
    };
  }

  public static fromJSON(data: SerializedWorld): ChunkedWorld {
    const world = new ChunkedWorld(data.playableHalfExtent);
    world.chunks.clear();
    for (const cData of data.chunks) {
      const chunk = IslandChunk.fromJSON(cData);
      world.chunks.set(ChunkedWorld.chunkKey(chunk.cx, chunk.cz), chunk);
    }
    world.ensurePlayableChunksAllocated();
    world.markAllChunksDirty();
    return world;
  }
}
