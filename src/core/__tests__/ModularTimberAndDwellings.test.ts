import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { analyzeIslandDwellingsAndPois } from '../life/DwellingAnalyzer';
import { CommandHistory } from '../tools/CommandHistory';
import { placePrefabCommand } from '../tools/PlacementController';
import { TerrainBrushSession } from '../tools/TerrainSculptor';
import { ChunkedWorld } from '../world/ChunkedWorld';
import { SEA_LEVEL_STEPS, SurfaceMaterial } from '../world/types';
import { VillagerSystem } from '../../render/life/VillagerSystem';
import { VoxelPrefabCatalog } from '../../render/prefabs/VoxelPrefabBuilder';

describe('Phases 2 & 3 — Stackable Modular Timber Blocks & Autonomous Dwelling Villager Rules', () => {
  it('snaps modular wooden blocks to 2x2 grid, stacks up to 4 levels, pops topmost on Clear, and undoes/redoes atomically', () => {
    const world = new ChunkedWorld(64);
    const history = new CommandHistory();

    // Prepare dry grassy terrace across (-6..10, -6..10)
    for (let z = -6; z <= 10; z++) {
      for (let x = -6; x <= 10; x++) {
        world.setCell(x, z, {
          height: SEA_LEVEL_STEPS + 6,
          waterLevel: 0,
          material: SurfaceMaterial.Grass,
        });
      }
    }

    // Odd coordinates (3, 5) snap cleanly to even 2x2 grid (2, 4)
    const groundCmd = placePrefabCommand(world, 'timber_door', 3, 5, 0);
    expect(groundCmd).not.toBeNull();
    history.push(groundCmd);
    expect(world.getEntityAt(2, 4, 0)?.prefabId).toBe('timber_door');

    // Stack 2nd-story Timber Room directly on top of (2, 4)
    const secondFloorCmd = placePrefabCommand(world, 'timber_room', 2, 4, 0);
    expect(secondFloorCmd).not.toBeNull();
    history.push(secondFloorCmd);
    expect(world.getEntityAt(2, 4, 1)?.prefabId).toBe('timber_room');
    expect(world.getEntityAt(2, 4, 1)?.baseYSteps).toBe((SEA_LEVEL_STEPS + 6) + 4);

    // Cap with a Hip Roof at stackLevel = 2
    const roofCmd = placePrefabCommand(world, 'timber_roof_hip', 2, 4, 0);
    expect(roofCmd).not.toBeNull();
    history.push(roofCmd);
    expect(world.getEntityAt(2, 4, 2)?.prefabId).toBe('timber_roof_hip');

    // Roof caps the stack: attempting to stack another room on top of a roof is rejected!
    expect(placePrefabCommand(world, 'timber_room', 2, 4, 0)).toBeNull();

    // Serialization preserves all 3 stacked layers cleanly
    const rehydrated = ChunkedWorld.fromJSON(world.toJSON());
    expect(rehydrated.getEntitiesAt(2, 4)).toHaveLength(3);

    // Clear brush pops ONLY the topmost layer (roof) first, preserving the 2 rooms below!
    const clearSession = new TerrainBrushSession(world, { tool: 'erase_prop', radius: 2 });
    expect(clearSession.applyAt(2, 4, true)).toBe(true);
    history.push(clearSession.recorder.finalize());
    expect(world.getEntityAt(2, 4, 2)).toBeUndefined();
    expect(world.getEntityAt(2, 4, 1)?.prefabId).toBe('timber_room');
    expect(world.getEntityAt(2, 4, 0)?.prefabId).toBe('timber_door');

    // Undo restores the popped roof!
    expect(history.undo(world)).toBe(true);
    expect(world.getEntityAt(2, 4, 2)?.prefabId).toBe('timber_roof_hip');
  });

  it('spawns villagers only once modular wooden rooms are roofed, and scales villager count with dwelling size', () => {
    const world = new ChunkedWorld(64);
    for (let z = -12; z <= 12; z++) {
      for (let x = -12; x <= 12; x++) {
        world.setCell(x, z, {
          height: SEA_LEVEL_STEPS + 4,
          waterLevel: 0,
          material: SurfaceMaterial.Grass,
        });
      }
    }

    // 1. Unroofed rooms alone attract 0 villagers
    expect(placePrefabCommand(world, 'timber_door', 0, 0, 0)).not.toBeNull();
    expect(placePrefabCommand(world, 'timber_room', 2, 0, 0)).not.toBeNull();
    expect(analyzeIslandDwellingsAndPois(world).totalVillagerCapacity).toBe(0);

    // 2. Adding a Gable Roof completes the cozy 2-room cabin -> 1 villager!
    expect(placePrefabCommand(world, 'timber_roof_gable', 0, 0, 0)).not.toBeNull();
    const smallCabinCensus = analyzeIslandDwellingsAndPois(world);
    expect(smallCabinCensus.totalVillagerCapacity).toBe(1);

    // 3. Expanding the connected wooden house side-by-side & upstairs (4 rooms total) increases capacity to 2 villagers!
    expect(placePrefabCommand(world, 'timber_room', 4, 0, 0)).not.toBeNull();
    expect(placePrefabCommand(world, 'timber_room', 2, 0, 0)).not.toBeNull(); // Stacks upstairs at (2, 0, level 1)!
    const mediumHouseCensus = analyzeIslandDwellingsAndPois(world);
    expect(mediumHouseCensus.totalVillagerCapacity).toBe(2);

    // 4. Adding a standalone Cottage elsewhere adds +2 more villagers!
    expect(placePrefabCommand(world, 'cottage', -8, -6, 0)).not.toBeNull();
    expect(analyzeIslandDwellingsAndPois(world).totalVillagerCapacity).toBe(4);
  });

  it('spawns all 5 human life stages with parent-carried babies and ages cleanly through the lifecycle', () => {
    const world = new ChunkedWorld(64);
    for (let z = -18; z <= 18; z++) {
      for (let x = -18; x <= 18; x++) {
        world.setCell(x, z, {
          height: SEA_LEVEL_STEPS + 4,
          waterLevel: 0,
          material: SurfaceMaterial.Grass,
        });
      }
    }

    // 3 cottages -> 6 villagers (covers adult, kid, elderly, toddler, baby, adult)
    expect(placePrefabCommand(world, 'cottage', -10, -6, 0)).not.toBeNull();
    expect(placePrefabCommand(world, 'cottage', 0, -6, 0)).not.toBeNull();
    expect(placePrefabCommand(world, 'cottage', 10, -6, 0)).not.toBeNull();

    const catalog = new VoxelPrefabCatalog();
    const mat = new THREE.MeshStandardMaterial();
    const villagers = new VillagerSystem(catalog, mat);

    villagers.syncFromWorld(world, true);
    expect(villagers.getVillagerCount()).toBe(6);

    const initialCounts = villagers.getLifeStageCounts();
    expect(initialCounts.baby).toBeGreaterThanOrEqual(1);
    expect(initialCounts.toddler).toBeGreaterThanOrEqual(1);
    expect(initialCounts.child).toBeGreaterThanOrEqual(1);
    expect(initialCounts.adult).toBeGreaterThanOrEqual(1);
    expect(initialCounts.elderly).toBeGreaterThanOrEqual(1);

    // Every baby must be attached to an adult parent
    expect(villagers.getParentBabyLinks()).toHaveLength(initialCounts.baby);

    // Simulate 120 seconds in 0.5s increments: babies graduate to toddlers & lifecycle stays valid
    let t = 0;
    for (let step = 0; step < 240; step++) {
      t += 0.5;
      villagers.update(0.5, t, world, 0.33);
      const counts = villagers.getLifeStageCounts();
      expect(villagers.getParentBabyLinks()).toHaveLength(counts.baby);
    }

    villagers.dispose();
    catalog.dispose();
    mat.dispose();
  });
});
