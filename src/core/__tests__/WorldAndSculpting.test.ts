import { describe, expect, it } from 'vitest';
import { CommandHistory } from '../tools/CommandHistory';
import { TerrainBrushSession } from '../tools/TerrainSculptor';
import { fillEnclosedBasin, reconcileWaterRegion } from '../tools/WaterBasinSolver';
import { ChunkedWorld } from '../world/ChunkedWorld';
import { SEA_LEVEL_STEPS, SurfaceMaterial } from '../world/types';
import { createStarterIsland } from '../world/WorldGenerator';

describe('ChunkedWorld spatial model', () => {
  it('maps negative and positive world coordinates across chunk seams cleanly', () => {
    const world = new ChunkedWorld(16);
    world.consumeDirtyChunks();

    // Edit (-1, -1) which sits on the SE corner (lx=15, lz=15) of chunk (-1, -1)
    world.setCell(-1, -1, { height: 7, waterLevel: 0, material: SurfaceMaterial.Grass });
    expect(world.getHeight(-1, -1)).toBe(7);
    expect(world.getMaterial(-1, -1)).toBe(SurfaceMaterial.Grass);

    // Adjacent chunks (0, -1), (-1, 0), and (0, 0) must also be marked dirty for seamless AO & side culling
    const dirtyKeys = world
      .consumeDirtyChunks()
      .map((c) => ChunkedWorld.chunkKey(c.cx, c.cz));
    expect(dirtyKeys).toContain('-1,-1');
    expect(dirtyKeys).toContain('0,-1');
    expect(dirtyKeys).toContain('-1,0');
    expect(dirtyKeys).toContain('0,0');
  });

  it('round-trips world terrain, perched ponds, and entities through JSON serialization', () => {
    const starter = createStarterIsland(42);
    const json = starter.toJSON();
    const restored = ChunkedWorld.fromJSON(json);

    expect(restored.playableHalfExtent).toBe(starter.playableHalfExtent);
    expect(restored.getHeight(-4, -3)).toBe(starter.getHeight(-4, -3));
    expect(restored.getWaterLevel(-4, -3)).toBe(8); // Starter highland pond!
    expect(restored.getAllEntities().length).toBe(starter.getAllEntities().length);
  });

  it('supports expanding playable bounds toward 64x64 pocket island & archipelago chunks', () => {
    const world = new ChunkedWorld(16);
    expect(world.isWithinPlayableBounds(24, 24)).toBe(false);
    world.expandPlayableHalfExtent(32);
    expect(world.isWithinPlayableBounds(24, 24)).toBe(true);
  });
});

describe('Terrain sculpting, smoothing, pond basins, and undo/redo', () => {
  it('lifts submerged seabed straight to dry sandbar on first raise stroke and supports undo/redo', () => {
    const world = new ChunkedWorld(16);
    const history = new CommandHistory();

    expect(world.getHeight(2, 2)).toBe(1);
    expect(world.getWaterLevel(2, 2)).toBe(SEA_LEVEL_STEPS);

    const session = new TerrainBrushSession(world, { tool: 'raise', radius: 0 });
    expect(session.applyAt(2, 2)).toBe(true);
    history.push(session.recorder.finalize());

    expect(world.getHeight(2, 2)).toBe(SEA_LEVEL_STEPS);
    expect(world.getWaterLevel(2, 2)).toBe(0);
    expect(world.getMaterial(2, 2)).toBe(SurfaceMaterial.Sand);

    expect(history.undo(world)).toBe(true);
    expect(world.getHeight(2, 2)).toBe(1);
    expect(world.getWaterLevel(2, 2)).toBe(SEA_LEVEL_STEPS);

    expect(history.redo(world)).toBe(true);
    expect(world.getHeight(2, 2)).toBe(SEA_LEVEL_STEPS);
  });

  it('smooths a sharp pillar downward toward neighboring terrace heights', () => {
    const world = new ChunkedWorld(16);
    for (let z = -2; z <= 2; z++) {
      for (let x = -2; x <= 2; x++) {
        world.setCell(x, z, { height: 6, waterLevel: 0, material: SurfaceMaterial.Grass });
      }
    }
    world.setCell(0, 0, { height: 12, waterLevel: 0, material: SurfaceMaterial.CliffStone });

    const smoothSession = new TerrainBrushSession(world, { tool: 'smooth', radius: 1 });
    smoothSession.applyAt(0, 0);
    smoothSession.applyAt(0, 0);

    expect(world.getHeight(0, 0)).toBeLessThan(12);
    expect(world.getHeight(0, 0)).toBeGreaterThanOrEqual(6);
  });

  it('fills an enclosed highland basin with perched water and drains it when the rim is breached', () => {
    const world = new ChunkedWorld(16);
    // Build a 5x5 plateau at height=8 with an enclosed center hollow at height=6
    for (let z = -2; z <= 2; z++) {
      for (let x = -2; x <= 2; x++) {
        world.setCell(x, z, { height: 8, waterLevel: 0, material: SurfaceMaterial.Grass });
      }
    }
    world.setCell(0, 0, { height: 6, waterLevel: 0, material: SurfaceMaterial.Grass });
    world.setCell(1, 0, { height: 6, waterLevel: 0, material: SurfaceMaterial.Grass });

    const filledLevel = fillEnclosedBasin(world, 0, 0);
    expect(filledLevel).toBe(8);
    expect(world.getWaterLevel(0, 0)).toBe(8);
    expect(world.getWaterLevel(1, 0)).toBe(8);

    // Breach the eastern rim at (2, 0) down to height=5 -> pond should drain!
    world.setCell(2, 0, { height: 5, waterLevel: 0 });
    reconcileWaterRegion(world, -2, 3, -2, 2);
    expect(world.getWaterLevel(0, 0)).toBe(0);
  });
});
