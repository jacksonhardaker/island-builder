import { describe, expect, it } from 'vitest';
import { computeArchipelagoLayout } from '../world/ArchipelagoLayout';
import { buildArchipelagoScene } from '../../render/ArchipelagoBuilder';
import { IslandSaveStore } from '../../storage/IslandSaveStore';
import { TerrainBrushSession } from '../tools/TerrainSculptor';
import { ChunkedWorld } from '../world/ChunkedWorld';

describe('Phase 1 — Archipelago Organic Layout, Miniature Builder & Dynamic Save Lifecycle', () => {
  it('lays out 1, 2, 3, 5, and 10 islands organically without overlaps or rigid grid alignment', () => {
    for (const count of [1, 2, 3, 5, 10]) {
      const specs = Array.from({ length: count }, (_, i) => ({
        slotId: `island_${i + 1}`,
        name: `Atoll ${i + 1}`,
      }));

      const layout = computeArchipelagoLayout(specs, 1.33);
      expect(layout.placements).toHaveLength(count);
      expect(layout.cameraDistance).toBeGreaterThanOrEqual(19.5);

      // Verify pairwise non-overlapping sea channels and SmoothWaterSystem bounds [-30, +30]
      for (let i = 0; i < count; i++) {
        const a = layout.placements[i];
        expect(Math.abs(a.worldX)).toBeLessThan(29);
        expect(Math.abs(a.worldZ)).toBeLessThan(29);

        for (let j = i + 1; j < count; j++) {
          const b = layout.placements[j];
          const dist = Math.hypot(b.worldX - a.worldX, b.worldZ - a.worldZ);
          expect(dist).toBeGreaterThan(a.hitRadiusWorld * 1.45);
        }
      }

      if (count >= 4) {
        // Confirm non-collinear organic layout (distinct X and Z coordinates)
        const uniqueZ = new Set(layout.placements.map((p) => Math.round(p.worldZ * 2)));
        expect(uniqueZ.size).toBeGreaterThanOrEqual(3);
      }
    }
  });

  it('builds downsampled 3D miniature islands reflecting actual sculpted island shape', () => {
    const recA = IslandSaveStore.createNewIslandRecord([], { highestUnlockedTier: 2, sandboxMode: false }, 42, 'Alpha Isle');
    const recB = IslandSaveStore.createNewIslandRecord([recA], { highestUnlockedTier: 2, sandboxMode: false }, 108, 'Beta Cove');

    // Expand recB significantly with Add Land so its miniature has measurably more dry cells!
    const worldB = ChunkedWorld.fromJSON(recB.world);
    const raise = new TerrainBrushSession(worldB, { tool: 'raise', radius: 12 });
    for (let x = -28; x <= 28; x += 8) {
      raise.applyAt(x, 22, true);
      raise.applyAt(x, -22, true);
    }
    recB.world = worldB.toJSON();

    const built = buildArchipelagoScene([recA, recB], 1.4);
    expect(built.markers).toHaveLength(2);
    expect(built.markers[0].dryCellCount).toBeGreaterThan(25);
    expect(built.markers[1].dryCellCount).toBeGreaterThan(built.markers[0].dryCellCount);
  });

  it('creates unique island names/records, persists shared progression, and deletes islands permanently', async () => {
    const store = new IslandSaveStore();
    store.saveArchipelagoMeta({ highestUnlockedTier: 3, sandboxMode: false });
    expect(store.loadArchipelagoMeta().highestUnlockedTier).toBe(3);

    const first = IslandSaveStore.createNewIslandRecord([], store.loadArchipelagoMeta(), 77);
    const second = IslandSaveStore.createNewIslandRecord([first], store.loadArchipelagoMeta(), 88);
    expect(second.name).not.toBe(first.name);
    expect(second.highestUnlockedTier).toBe(3);

    await store.saveSlot(first);
    await store.saveSlot(second);
    expect(await store.loadSlot(second.slotId)).not.toBeNull();

    await store.deleteIsland(second.slotId);
    expect(await store.loadSlot(second.slotId)).toBeNull();
  });

  it('prevents neighboring collisions even when multiple saved islands are very large or off-center', () => {
    const bigIslands = [];
    for (let i = 0; i < 5; i++) {
      const rec = IslandSaveStore.createNewIslandRecord(
        bigIslands,
        { highestUnlockedTier: 3, sandboxMode: true },
        500 + i * 17,
        `Giant Isle ${i + 1}`
      );
      const w = ChunkedWorld.fromJSON(rec.world);
      // Fill a huge 104x104 landmass (radius ~52 cells, shifted slightly off-center)
      const shiftX = i % 2 === 0 ? 6 : -6;
      for (let z = -48; z <= 48; z++) {
        for (let x = -48; x <= 48; x++) {
          if (Math.hypot(x, z) <= 50) {
            w.setCell(x + shiftX, z, {
              height: 12,
              waterLevel: 0,
              material: 1,
            });
          }
        }
      }
      rec.world = w.toJSON();
      bigIslands.push(rec);
    }

    const built = buildArchipelagoScene(bigIslands, 1.4);
    expect(built.markers).toHaveLength(5);

    // Every pair of giant islands must maintain strict non-overlapping separation!
    for (let i = 0; i < built.markers.length; i++) {
      const a = built.markers[i];
      for (let j = i + 1; j < built.markers.length; j++) {
        const b = built.markers[j];
        const dist = Math.hypot(b.worldX - a.worldX, b.worldZ - a.worldZ);
        expect(dist).toBeGreaterThan(a.footprintRadiusWorld + b.footprintRadiusWorld + 1.5);
      }
    }
  });
});
