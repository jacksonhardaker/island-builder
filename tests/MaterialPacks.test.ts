import { describe, expect, it } from 'vitest';
import {
  DEFAULT_MATERIAL_PACK_ID,
  getMaterialPack,
  MATERIAL_PACKS,
} from '../src/core/packs/MaterialPackCatalog';
import {
  BUNDLE_ALL_MATERIALS_SKU,
  PackEntitlementManager,
} from '../src/core/packs/PackEntitlementManager';
import { analyzeIsland } from '../src/core/progression/IslandAnalyzer';
import { CommandHistory } from '../src/core/tools/CommandHistory';
import { placePrefabCommand } from '../src/core/tools/PlacementController';
import { ChunkedWorld } from '../src/core/world/ChunkedWorld';
import { SEA_LEVEL_STEPS, SurfaceMaterial } from '../src/core/world/types';
import { VoxelPrefabCatalog } from '../src/render/prefabs/VoxelPrefabBuilder';
import { ATLAS_COLS, ATLAS_ROWS } from '../src/render/textures/PixelAtlasGenerator';
import { IslandSaveStore } from '../src/storage/IslandSaveStore';
import { renderMaterialPackIcon } from '../src/ui/MaterialPackIcons';

function createFlatDryWorld(): ChunkedWorld {
  const world = new ChunkedWorld(64);
  for (let wz = -10; wz <= 10; wz++) {
    for (let wx = -10; wx <= 10; wx++) {
      world.setCell(wx, wz, {
        height: SEA_LEVEL_STEPS + 2,
        waterLevel: 0,
        material: SurfaceMaterial.Grass,
      });
    }
  }
  return world;
}

describe('Material Packs Catalog, Entitlements & Rendering', () => {
  it('defines 9 material packs with all atlas tiles inside the 8x8 atlas bounds', () => {
    expect(MATERIAL_PACKS.length).toBe(9);
    const maxTile = ATLAS_COLS * ATLAS_ROWS - 1;
    expect(maxTile).toBe(63);

    for (const pack of MATERIAL_PACKS) {
      const tiles = [
        pack.visual.wallTile,
        pack.visual.windowTile,
        pack.visual.doorTile,
        pack.visual.roofTile,
        pack.visual.trimTile,
        pack.visual.deckTile,
      ];
      for (const tile of tiles) {
        expect(tile).toBeGreaterThanOrEqual(0);
        expect(tile).toBeLessThanOrEqual(maxTile);
      }
      expect(pack.swatchColors).toHaveLength(3);
    }

    // Fallback for unknown or missing pack IDs
    expect(getMaterialPack(undefined).id).toBe(DEFAULT_MATERIAL_PACK_ID);
    expect(getMaterialPack('nonexistent_pack').id).toBe(DEFAULT_MATERIAL_PACK_ID);
  });

  it('unlocks packs via regular gameplay milestones and supports Sandbox & future purchase hooks', () => {
    const world = createFlatDryWorld();
    const mgr = new PackEntitlementManager();

    expect(mgr.isPackUnlocked('cedar_wood')).toBe(true);
    expect(mgr.isPackUnlocked('whitewash_terracotta')).toBe(false);
    expect(mgr.isPackUnlocked('red_clay_brick')).toBe(false);
    expect(mgr.isPackUnlocked('nordic_painted')).toBe(false);

    // Place 4 modular blocks (including a 2-story stack!)
    expect(placePrefabCommand(world, 'timber_room', 0, 0, 0, 'cedar_wood')).not.toBeNull();
    expect(placePrefabCommand(world, 'timber_room', 0, 0, 0, 'cedar_wood')).not.toBeNull(); // stackLevel 1
    expect(placePrefabCommand(world, 'timber_room', 2, 0, 0, 'cedar_wood')).not.toBeNull();
    expect(placePrefabCommand(world, 'timber_roof_gable', 2, 0, 0, 'cedar_wood')).not.toBeNull();

    const metrics = analyzeIsland(world);
    const newly = mgr.evaluateGameplayUnlocks(metrics, world, {
      highestUnlockedTier: 2,
      savedIslandCount: 1,
    });
    const newlyIds = newly.map((p) => p.id);
    expect(newlyIds).toContain('whitewash_terracotta');
    expect(newlyIds).toContain('red_clay_brick');
    expect(mgr.isPackUnlocked('whitewash_terracotta')).toBe(true);
    expect(mgr.isPackUnlocked('red_clay_brick')).toBe(true);
    expect(mgr.isPackUnlocked('nordic_painted')).toBe(false);

    // Growing archipelago to 2+ islands unlocks Nordic Painted Timber
    const newly2 = mgr.evaluateGameplayUnlocks(metrics, world, {
      highestUnlockedTier: 2,
      savedIslandCount: 2,
    });
    expect(newly2.map((p) => p.id)).toContain('nordic_painted');
    expect(mgr.isPackUnlocked('nordic_painted')).toBe(true);

    // Sandbox temporarily unlocks all gameplay-eligible packs
    expect(mgr.isPackUnlocked('basalt_copper')).toBe(false);
    mgr.setSandboxMode(true);
    expect(mgr.isPackUnlocked('basalt_copper')).toBe(true);
    mgr.setSandboxMode(false);
    expect(mgr.isPackUnlocked('basalt_copper')).toBe(false);

    // Future purchase hook unlocks by SKU or bundle even without gameplay unlock
    mgr.grantPurchasedPack('pack_basalt_copper');
    expect(mgr.isPackUnlocked('basalt_copper')).toBe(true);

    const mgrBundle = new PackEntitlementManager();
    mgrBundle.grantPurchasedPack(BUNDLE_ALL_MATERIALS_SKU);
    expect(mgrBundle.getUnlockedPackIds().length).toBe(MATERIAL_PACKS.length);
  });

  it('preserves mixed-material stacked blocks across serialization and Undo/Redo', () => {
    const world = createFlatDryWorld();
    const history = new CommandHistory(20);

    const cmd1 = placePrefabCommand(world, 'timber_room', 0, 0, 0, 'island_limestone');
    const cmd2 = placePrefabCommand(world, 'timber_room', 0, 0, 1, 'cedar_wood');
    const cmd3 = placePrefabCommand(world, 'timber_roof_gable', 0, 0, 1, 'whitewash_terracotta');
    expect(cmd1 && cmd2 && cmd3).toBeTruthy();
    history.push(cmd1);
    history.push(cmd2);
    history.push(cmd3);

    const stack = world.getEntitiesAt(0, 0);
    expect(stack).toHaveLength(3);
    expect(stack[0].materialPackId).toBe('island_limestone');
    expect(stack[1].materialPackId).toBeUndefined(); // default cedar_wood stays compact
    expect(stack[2].materialPackId).toBe('whitewash_terracotta');

    // JSON round-trip preserves materialPackId
    const restored = ChunkedWorld.fromJSON(world.toJSON());
    const restoredStack = restored.getEntitiesAt(0, 0);
    expect(restoredStack[0].materialPackId).toBe('island_limestone');
    expect(restoredStack[2].materialPackId).toBe('whitewash_terracotta');

    // Undo/Redo preserves materialPackId
    expect(history.undo(world)).toBe(true);
    expect(world.getEntitiesAt(0, 0)).toHaveLength(2);
    expect(history.redo(world)).toBe(true);
    expect(world.getEntitiesAt(0, 0)[2].materialPackId).toBe('whitewash_terracotta');
  });

  it('persists unlocked & purchased pack IDs in ArchipelagoMeta', () => {
    const store = new IslandSaveStore();
    store.saveArchipelagoMeta({
      highestUnlockedTier: 3,
      sandboxMode: false,
      unlockedPackIds: ['cedar_wood', 'island_limestone', 'shoji_charred_cedar'],
      purchasedPackIds: ['pack_basalt_copper'],
    });

    const loaded = store.loadArchipelagoMeta();
    expect(loaded.highestUnlockedTier).toBe(3);
    expect(loaded.unlockedPackIds).toContain('cedar_wood');
    expect(loaded.unlockedPackIds).toContain('island_limestone');
    expect(loaded.unlockedPackIds).toContain('shoji_charred_cedar');
    expect(loaded.purchasedPackIds).toContain('pack_basalt_copper');
  });

  it('lazily builds and caches distinct parameterized geometries per material pack', () => {
    const catalog = new VoxelPrefabCatalog();
    const cedarRoom = catalog.getGeometry('timber_room');
    const terracottaRoom = catalog.getGeometry('timber_room@whitewash_terracotta');
    const terracottaRoomAgain = catalog.getGeometry('timber_room@whitewash_terracotta');
    const shojiDeck = catalog.getGeometry('timber_deck_5@shoji_charred_cedar');
    const basaltRoof = catalog.getGeometry('timber_roof_hip@basalt_copper');

    expect(cedarRoom).toBeDefined();
    expect(terracottaRoom).toBeDefined();
    expect(terracottaRoomAgain).toBe(terracottaRoom); // cached instance
    expect(shojiDeck).toBeDefined();
    expect(basaltRoof).toBeDefined();

    // UV coordinates should differ between Cedar and Whitewash & Terracotta
    const cedarUv = cedarRoom!.getAttribute('uv');
    const terraUv = terracottaRoom!.getAttribute('uv');
    let uvDiffCount = 0;
    for (let i = 0; i < Math.min(cedarUv.count, terraUv.count); i++) {
      if (
        Math.abs(cedarUv.getX(i) - terraUv.getX(i)) > 1e-4 ||
        Math.abs(cedarUv.getY(i) - terraUv.getY(i)) > 1e-4
      ) {
        uvDiffCount++;
      }
    }
    expect(uvDiffCount).toBeGreaterThan(0);
    catalog.dispose();
  });

  it('renders distinct pixel-art SVG icons for all 9 building material packs', () => {
    const uniqueSvgs = new Set<string>();
    for (const pack of MATERIAL_PACKS) {
      const svg = renderMaterialPackIcon(pack.id);
      expect(svg).toContain('<svg');
      expect(svg).toContain('viewBox="0 0 24 24"');
      expect(svg).toContain('<rect');
      uniqueSvgs.add(svg);
    }
    expect(uniqueSvgs.size).toBe(MATERIAL_PACKS.length);
  });
});
