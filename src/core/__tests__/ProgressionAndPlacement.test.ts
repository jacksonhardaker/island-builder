import { describe, expect, it } from 'vitest';
import { IslandSaveStore } from '../../storage/IslandSaveStore';
import { analyzeIsland } from '../progression/IslandAnalyzer';
import { CozyPromptCard } from '../progression/MilestoneDefinitions';
import { ProgressionEngine } from '../progression/ProgressionEngine';
import { CommandHistory } from '../tools/CommandHistory';
import { placePrefabCommand } from '../tools/PlacementController';
import { TerrainBrushSession } from '../tools/TerrainSculptor';
import { ChunkedWorld } from '../world/ChunkedWorld';
import { SEA_LEVEL_STEPS, SurfaceMaterial } from '../world/types';
import { createStarterIsland } from '../world/WorldGenerator';

describe('Phase 2 — Prefab placement, auto-bridges, and atomic entity Undo/Redo', () => {
  it('validates land vs water surface rules and undoes/redoes building + pad leveling atomically', () => {
    const world = new ChunkedWorld(64);
    const history = new CommandHistory();

    // Prepare dry sloped meadow around (10, 10)
    for (let z = 6; z <= 14; z++) {
      for (let x = 6; x <= 14; x++) {
        world.setCell(x, z, {
          height: x === 10 && z === 10 ? 24 : 22,
          waterLevel: 0,
          material: SurfaceMaterial.Grass,
        });
      }
    }

    // Water-only rowboat should reject dry land
    expect(placePrefabCommand(world, 'rowboat', 10, 10, 0)).toBeNull();
    // Rowboat should succeed on open water at (-20, -20)
    const boatCmd = placePrefabCommand(world, 'rowboat', -20, -20, 1);
    expect(boatCmd).not.toBeNull();

    // Place a Windmill at (10, 10): levels surrounding pad to 24 and places entity
    const millCmd = placePrefabCommand(world, 'windmill', 10, 10, 2);
    expect(millCmd).not.toBeNull();
    history.push(millCmd);

    expect(world.getEntityAt(10, 10)?.prefabId).toBe('windmill');
    expect(world.getHeight(11, 10)).toBe(24); // Leveled pad!

    // Overlapping placement within clearanceRadiusCells is rejected
    expect(placePrefabCommand(world, 'cottage', 11, 10, 0)).toBeNull();

    // Atomic Undo restores both entity removal AND original sloped height=22!
    expect(history.undo(world)).toBe(true);
    expect(world.getEntityAt(10, 10)).toBeUndefined();
    expect(world.getHeight(11, 10)).toBe(22);

    // Redo restores both pad and windmill
    expect(history.redo(world)).toBe(true);
    expect(world.getEntityAt(10, 10)?.prefabId).toBe('windmill');
  });

  it('paints cobblestone paths on land and auto-builds wooden footbridges over shallow water without draining ponds', () => {
    const world = new ChunkedWorld(64);
    for (let x = -6; x <= 6; x++) {
      for (let z = -3; z <= 3; z++) {
        const inChannel = x >= -2 && x <= 2;
        world.setCell(x, z, {
          height: inChannel ? 20 : 26,
          waterLevel: inChannel ? 26 : 0,
          material: inChannel ? SurfaceMaterial.PondBed : SurfaceMaterial.Grass,
        });
      }
    }

    const pathSession = new TerrainBrushSession(world, { tool: 'paint_path', radius: 6 });
    expect(pathSession.applyAt(-4, 0, true)).toBe(true);
    expect(pathSession.applyAt(0, 0, true)).toBe(true);
    expect(pathSession.applyAt(4, 0, true)).toBe(true);

    // Land got CobblePath
    expect(world.getMaterial(-4, 0)).toBe(SurfaceMaterial.CobblePath);
    expect(world.getMaterial(4, 0)).toBe(SurfaceMaterial.CobblePath);

    // Pond water stayed intact at 26 AND gained auto-generated wood_bridge segments!
    expect(world.getWaterLevel(0, 0)).toBe(26);
    expect(world.getEntityAt(0, 0)?.prefabId).toBe('wood_bridge');
  });
});

describe('Phase 3 — Cozy Ecosystem Milestones, Sandbox Mode, Prompt Cards & Save Import', () => {
  it('starts at Tier 0 and naturally unlocks Tier 1 (Sprouting Grove) as palms/boulders are added', () => {
    const world = createStarterIsland(42);
    const engine = new ProgressionEngine(0, false);

    const initial = engine.evaluateWorld(world);
    expect(initial.status.highestUnlockedTier).toBe(0);
    expect(engine.isPrefabUnlocked('palm_tree')).toBe(true);
    expect(engine.isPrefabUnlocked('cherry_tree')).toBe(false);

    // Expand beach landmass & plant palms to reach Tier 1 thresholds
    const sculpt = new TerrainBrushSession(world, { tool: 'raise', radius: 12 });
    for (let step = -24; step <= 24; step += 8) {
      sculpt.applyAt(step, 24, true);
      sculpt.applyAt(26, step, true);
    }

    let planted = 0;
    for (let wx = -20; wx <= 24 && planted < 8; wx += 4) {
      for (let wz = -16; wz <= 24 && planted < 8; wz += 4) {
        if (placePrefabCommand(world, 'palm_tree', wx, wz, 0)) {
          planted++;
        }
      }
    }

    const afterPlanting = engine.evaluateWorld(world);
    expect(afterPlanting.status.highestUnlockedTier).toBeGreaterThanOrEqual(1);
    expect(afterPlanting.newlyUnlocked.some((t) => t.id === 'sprouting_grove')).toBe(true);
    expect(engine.isPrefabUnlocked('oak_tree')).toBe(true);
    expect(engine.isToolUnlocked('pond')).toBe(true);
    expect(world.playableHalfExtent).toBeGreaterThanOrEqual(80);
  });

  it('carves freshwater ponds reliably on sloped hillsides, starter pond rims, and coastal lowlands to unlock Tier 2 (Cozy Hamlet)', () => {
    // 1. Sloped hillside pond + Tier 2 unlock
    const worldSlope = createStarterIsland(42);
    const engine = new ProgressionEngine(1, false);
    const history = new CommandHistory();

    const beforeMetrics = analyzeIsland(worldSlope);
    expect(beforeMetrics.pondAreaUnits).toBeLessThan(12);

    // Plant flora to satisfy the 18+ natureCount condition
    let planted = 0;
    for (let wx = -24; wx <= 24 && planted < 12; wx += 4) {
      for (let wz = -20; wz <= 22 && planted < 12; wz += 4) {
        if (placePrefabCommand(worldSlope, 'oak_tree', wx, wz, 0)) {
          planted++;
        }
      }
    }
    expect(analyzeIsland(worldSlope).natureCount).toBeGreaterThanOrEqual(18);

    // Single Pond brush stamp on a sloped hillside around (10, -8)
    const slopePond = new TerrainBrushSession(worldSlope, { tool: 'pond', radius: 6 });
    expect(slopePond.applyAt(10, -8, true)).toBe(true);
    history.push(slopePond.recorder.finalize());

    const afterSlopeMetrics = analyzeIsland(worldSlope);
    expect(afterSlopeMetrics.pondAreaUnits).toBeGreaterThan(12);
    expect(worldSlope.getWaterLevel(10, -8)).toBeGreaterThan(worldSlope.getHeight(10, -8));

    const evalTier2 = engine.evaluateWorld(worldSlope);
    expect(evalTier2.status.highestUnlockedTier).toBeGreaterThanOrEqual(2);
    expect(evalTier2.newlyUnlocked.some((t) => t.id === 'cozy_hamlet')).toBe(true);

    // Atomic undo restores exact starter pond area
    expect(history.undo(worldSlope)).toBe(true);
    expect(analyzeIsland(worldSlope).pondAreaUnits).toBe(beforeMetrics.pondAreaUnits);

    // 2. Dragging across the starter hilltop pond's rim expands it instead of draining it
    const worldExpand = createStarterIsland(42);
    const basePondArea = analyzeIsland(worldExpand).pondAreaUnits;
    const expandSession = new TerrainBrushSession(worldExpand, { tool: 'pond', radius: 6 });
    expect(expandSession.applyAt(-9, -9, true)).toBe(true);
    expect(analyzeIsland(worldExpand).pondAreaUnits).toBeGreaterThan(12);
    expect(analyzeIsland(worldExpand).pondAreaUnits).toBeGreaterThan(basePondArea);

    // 3. Carving a pond on low coastal beach/meadow (near sea level) also counts toward pondAreaUnits
    const worldLowland = createStarterIsland(42);
    const lowlandSession = new TerrainBrushSession(worldLowland, { tool: 'pond', radius: 6 });
    expect(lowlandSession.applyAt(18, 12, true)).toBe(true);
    expect(analyzeIsland(worldLowland).pondAreaUnits).toBeGreaterThan(12);
  });

  it('unlocks all tools, landmarks, and 256x256 sanctuary sea immediately when Sandbox Mode is enabled', () => {
    const world = createStarterIsland(42);
    const engine = new ProgressionEngine(0, false);

    engine.setSandboxMode(true, world);
    expect(engine.isPrefabUnlocked('windmill')).toBe(true);
    expect(engine.isPrefabUnlocked('lighthouse')).toBe(true);
    expect(engine.isPrefabUnlocked('cherry_tree')).toBe(true);
    expect(engine.isToolUnlocked('paint_path')).toBe(true);
    expect(world.playableHalfExtent).toBe(128);
  });

  it('evaluates future-ready CozyPromptCard spatial & tag conditions cleanly', () => {
    const world = new ChunkedWorld(64);
    for (let z = -3; z <= 3; z++) {
      for (let x = -3; x <= 3; x++) {
        world.setCell(x, z, {
          height: SEA_LEVEL_STEPS + 20, // High cliff!
          waterLevel: 0,
          material: SurfaceMaterial.CliffStone,
        });
      }
    }
    placePrefabCommand(world, 'lighthouse', 0, 0, 0);

    const engine = new ProgressionEngine(0, true);
    const { status } = engine.evaluateWorld(world);

    const card: CozyPromptCard = {
      id: 'cliff_beacon',
      title: 'Cliffside Beacon',
      promptText: 'Build a lighthouse high on a breezy cliff',
      conditions: [
        { type: 'entity_tag_count', tag: 'landmark', target: 1, description: '1 Landmark' },
        { type: 'spatial_feature', feature: 'hasHilltopBuilding', description: 'Building on hilltop' },
      ],
      rewardPackId: 'pack_lanterns',
    };

    const allCardConditionsMet = card.conditions.every(
      (c) => ProgressionEngine.evaluateCondition(c, status.metrics).met
    );
    expect(allCardConditionsMet).toBe(true);
  });

  it('validates and parses exported island JSON records cleanly', () => {
    const world = createStarterIsland(42);
    const raw = JSON.stringify({
      slotId: 'slot_1',
      name: 'My Custom Isle',
      updatedAt: 12345,
      highestUnlockedTier: 3,
      sandboxMode: true,
      timeOfDay: 0.67,
      world: world.toJSON(),
    });

    const parsed = IslandSaveStore.parseImportedJson(raw, 'slot_2', 'Fallback');
    expect(parsed).not.toBeNull();
    expect(parsed?.slotId).toBe('slot_2');
    expect(parsed?.name).toBe('My Custom Isle');
    expect(parsed?.highestUnlockedTier).toBe(3);
    expect(parsed?.sandboxMode).toBe(true);
    expect(IslandSaveStore.parseImportedJson('{bad json', 'slot_2', 'Fallback')).toBeNull();
  });
});
