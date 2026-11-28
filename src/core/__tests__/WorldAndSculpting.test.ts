import { describe, expect, it } from 'vitest';
import { buildChunkTerrainGeometry } from '../../render/terrain/ChunkVoxelMesher';
import { CommandHistory } from '../tools/CommandHistory';
import { TerrainBrushSession } from '../tools/TerrainSculptor';
import { fillEnclosedBasin, reconcileWaterRegion } from '../tools/WaterBasinSolver';
import { ChunkedWorld } from '../world/ChunkedWorld';
import { MIN_HEIGHT_STEPS, SEA_LEVEL_STEPS, SurfaceMaterial } from '../world/types';
import { createStarterIsland } from '../world/WorldGenerator';

describe('Quarter-scale ChunkedWorld & deep-ocean culling', () => {
  it('culls deep seabed (height=0) from chunk geometry so open ocean has zero chunk border seams', () => {
    const world = new ChunkedWorld(64);
    const oceanChunk = world.getOrCreateChunk(0, 0);
    const emptyGeo = buildChunkTerrainGeometry(world, oceanChunk);
    expect(emptyGeo.index?.count ?? 0).toBe(0);

    // Raising one cell above deep seabed emits geometry cleanly
    world.setCell(2, 2, { height: SEA_LEVEL_STEPS, waterLevel: 0, material: SurfaceMaterial.Sand });
    const islandGeo = buildChunkTerrainGeometry(world, oceanChunk);
    expect((islandGeo.index?.count ?? 0)).toBeGreaterThan(0);
  });

  it('maps negative and positive world coordinates across chunk seams cleanly', () => {
    const world = new ChunkedWorld(64);
    world.consumeDirtyChunks();

    world.setCell(-1, -1, { height: 24, waterLevel: 0, material: SurfaceMaterial.Grass });
    expect(world.getHeight(-1, -1)).toBe(24);
    expect(world.getMaterial(-1, -1)).toBe(SurfaceMaterial.Grass);

    const dirtyKeys = world
      .consumeDirtyChunks()
      .map((c) => ChunkedWorld.chunkKey(c.cx, c.cz));
    expect(dirtyKeys).toContain('-1,-1');
    expect(dirtyKeys).toContain('0,-1');
    expect(dirtyKeys).toContain('-1,0');
    expect(dirtyKeys).toContain('0,0');
  });

  it('round-trips v2 high-fidelity world, perched ponds, and entities through JSON serialization', () => {
    const starter = createStarterIsland(42);
    const json = starter.toJSON();
    expect(json.version).toBe(2);

    const restored = ChunkedWorld.fromJSON(json);
    expect(restored.playableHalfExtent).toBe(64);
    expect(restored.getHeight(-14, -10)).toBe(starter.getHeight(-14, -10));
    expect(restored.getWaterLevel(-14, -10)).toBeGreaterThan(SEA_LEVEL_STEPS);
    expect(restored.getAllEntities().length).toBe(starter.getAllEntities().length);
  });
});

describe('Bell-curve radial sculpting, 5x5 smoothing, pond basins, and undo/redo', () => {
  it('sculpts a sloped coastal shoal & beach dome from deep water and supports undo/redo', () => {
    const world = new ChunkedWorld(64);
    const history = new CommandHistory();

    expect(world.getHeight(10, 10)).toBe(MIN_HEIGHT_STEPS);

    const session = new TerrainBrushSession(world, { tool: 'raise', radius: 4 });
    expect(session.applyAt(10, 10, true)).toBe(true);
    history.push(session.recorder.finalize());

    // Center rises highest (dry sand >= SEA_LEVEL_STEPS), outer edge slopes more gently!
    const centerH = world.getHeight(10, 10);
    const midSlopeH = world.getHeight(12, 10);
    expect(centerH).toBeGreaterThanOrEqual(SEA_LEVEL_STEPS);
    expect(centerH).toBeGreaterThan(midSlopeH);

    expect(history.undo(world)).toBe(true);
    expect(world.getHeight(10, 10)).toBe(MIN_HEIGHT_STEPS);

    expect(history.redo(world)).toBe(true);
    expect(world.getHeight(10, 10)).toBe(centerH);
  });

  it('smooths a sharp spike gradually toward neighboring micro-step terraces', () => {
    const world = new ChunkedWorld(64);
    for (let z = -4; z <= 4; z++) {
      for (let x = -4; x <= 4; x++) {
        world.setCell(x, z, { height: 22, waterLevel: 0, material: SurfaceMaterial.Grass });
      }
    }
    world.setCell(0, 0, { height: 42, waterLevel: 0, material: SurfaceMaterial.CliffStone });

    const smoothSession = new TerrainBrushSession(world, { tool: 'smooth', radius: 4 });
    smoothSession.applyAt(0, 0, true);

    expect(world.getHeight(0, 0)).toBeLessThan(42);
    expect(world.getHeight(0, 0)).toBeGreaterThanOrEqual(22);
  });

  it('fills an enclosed highland basin with perched water and drains when breached', () => {
    const world = new ChunkedWorld(64);
    for (let z = -3; z <= 3; z++) {
      for (let x = -3; x <= 3; x++) {
        world.setCell(x, z, { height: 28, waterLevel: 0, material: SurfaceMaterial.Grass });
      }
    }
    world.setCell(0, 0, { height: 23, waterLevel: 0, material: SurfaceMaterial.Grass });
    world.setCell(1, 0, { height: 24, waterLevel: 0, material: SurfaceMaterial.Grass });

    const filledLevel = fillEnclosedBasin(world, 0, 0);
    expect(filledLevel).toBe(28);
    expect(world.getWaterLevel(0, 0)).toBe(28);

    // Breach rim wall down to 20 -> perched pond drains naturally
    world.setCell(2, 0, { height: 20, waterLevel: 0 });
    world.setCell(3, 0, { height: 20, waterLevel: 0 });
    reconcileWaterRegion(world, -3, 4, -3, 3);
    expect(world.getWaterLevel(0, 0)).toBe(0);
  });
});
