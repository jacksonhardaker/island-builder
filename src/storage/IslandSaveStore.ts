import { PersistentResident } from '../core/life/ResidentTypes';
import { DEFAULT_BIOME_ID, getBiomeSpec, IslandBiomeId, isValidBiomeId } from '../core/world/BiomeDefinitions';
import { createIslandForBiome } from '../core/world/WorldGenerator';
import { SerializedWorld } from '../core/world/types';
import { DEFAULT_MIDDAY_TIME } from '../render/lighting/TimeOfDayPresets';

export interface SavedIslandRecord {
  slotId: string;
  name: string;
  biomeId?: IslandBiomeId;
  createdAt?: number;
  updatedAt: number;
  highestUnlockedTier: number;
  sandboxMode: boolean;
  timeOfDay: number;
  world: SerializedWorld;
  residents?: PersistentResident[];
}

export interface ArchipelagoMeta {
  highestUnlockedTier: number;
  sandboxMode: boolean;
  unlockedPackIds?: string[];
  purchasedPackIds?: string[];
}

export const DEFAULT_SLOTS: ReadonlyArray<{ slotId: string; name: string; defaultSeed: number }> = [
  { slotId: 'slot_1', name: 'Sunlit Atoll', defaultSeed: 42 },
  { slotId: 'slot_2', name: 'Coral Lagoon', defaultSeed: 108 },
  { slotId: 'slot_3', name: 'Breezy Bluff', defaultSeed: 277 },
];

export const ISLAND_NAME_POOL: ReadonlyArray<string> = [
  'Sunlit Atoll',
  'Coral Lagoon',
  'Breezy Bluff',
  'Whispering Cove',
  'Cedar Cay',
  'Lantern Shoal',
  'Misty Haven',
  'Starlight Reef',
  'Driftwood Key',
  'Amber Sandbar',
  'Seaglass Isle',
  'Willow Atoll',
  'Pebble Reach',
  'Clover Holm',
  'Halcyon Spit',
  'Saffron Skerry',
];

const DB_NAME = 'pocket_atoll_db_v2';
const STORE_NAME = 'island_slots';
const ACTIVE_SLOT_KEY = 'pocket_atoll_active_slot_v2';
const FALLBACK_INDEX_KEY = 'pocket_atoll_slot_ids_v3';
const ARCHIPELAGO_META_KEY = 'pocket_atoll_archipelago_meta_v1';

const memoryStorageFallback = new Map<string, string>();

function storageGet(key: string): string | null {
  try {
    if (typeof localStorage !== 'undefined') {
      return localStorage.getItem(key);
    }
  } catch {
    // ignore
  }
  return memoryStorageFallback.get(key) ?? null;
}

function storageSet(key: string, value: string): void {
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(key, value);
      return;
    }
  } catch {
    // ignore
  }
  memoryStorageFallback.set(key, value);
}

function storageRemove(key: string): void {
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.removeItem(key);
      return;
    }
  } catch {
    // ignore
  }
  memoryStorageFallback.delete(key);
}

export class IslandSaveStore {
  private dbPromise: Promise<IDBDatabase | null> | null = null;

  public getActiveSlotId(): string {
    const saved = storageGet(ACTIVE_SLOT_KEY);
    if (saved && saved.trim().length > 0) {
      return saved;
    }
    return DEFAULT_SLOTS[0].slotId;
  }

  public setActiveSlotId(slotId: string): void {
    storageSet(ACTIVE_SLOT_KEY, slotId);
  }

  public loadArchipelagoMeta(): ArchipelagoMeta {
    try {
      const raw = storageGet(ARCHIPELAGO_META_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as Partial<ArchipelagoMeta>;
        return {
          highestUnlockedTier:
            typeof parsed.highestUnlockedTier === 'number'
              ? Math.max(0, Math.min(4, Math.floor(parsed.highestUnlockedTier)))
              : 0,
          sandboxMode: Boolean(parsed.sandboxMode),
          unlockedPackIds: Array.isArray(parsed.unlockedPackIds)
            ? parsed.unlockedPackIds.filter((x): x is string => typeof x === 'string')
            : ['cedar_wood'],
          purchasedPackIds: Array.isArray(parsed.purchasedPackIds)
            ? parsed.purchasedPackIds.filter((x): x is string => typeof x === 'string')
            : [],
        };
      }
    } catch {
      // ignore
    }
    return {
      highestUnlockedTier: 0,
      sandboxMode: false,
      unlockedPackIds: ['cedar_wood'],
      purchasedPackIds: [],
    };
  }

  public saveArchipelagoMeta(meta: ArchipelagoMeta): void {
    storageSet(
      ARCHIPELAGO_META_KEY,
      JSON.stringify({
        highestUnlockedTier: Math.max(0, Math.min(4, Math.floor(meta.highestUnlockedTier))),
        sandboxMode: Boolean(meta.sandboxMode),
        unlockedPackIds: Array.isArray(meta.unlockedPackIds)
          ? Array.from(new Set(['cedar_wood', ...meta.unlockedPackIds]))
          : ['cedar_wood'],
        purchasedPackIds: Array.isArray(meta.purchasedPackIds)
          ? Array.from(new Set(meta.purchasedPackIds))
          : [],
      })
    );
  }

  private getFallbackSlotIds(): string[] {
    try {
      const raw = storageGet(FALLBACK_INDEX_KEY);
      if (raw) {
        const arr = JSON.parse(raw);
        if (Array.isArray(arr)) {
          return arr.filter((x): x is string => typeof x === 'string');
        }
      }
    } catch {
      // ignore
    }
    return DEFAULT_SLOTS.map((s) => s.slotId);
  }

  private setFallbackSlotIds(ids: string[]): void {
    storageSet(FALLBACK_INDEX_KEY, JSON.stringify(Array.from(new Set(ids))));
  }

  private openDb(): Promise<IDBDatabase | null> {
    if (this.dbPromise) return this.dbPromise;
    if (typeof indexedDB === 'undefined') {
      this.dbPromise = Promise.resolve(null);
      return this.dbPromise;
    }

    this.dbPromise = new Promise((resolve) => {
      try {
        const req = indexedDB.open(DB_NAME, 1);
        req.onupgradeneeded = () => {
          const db = req.result;
          if (!db.objectStoreNames.contains(STORE_NAME)) {
            db.createObjectStore(STORE_NAME, { keyPath: 'slotId' });
          }
        };
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => resolve(null);
      } catch {
        resolve(null);
      }
    });
    return this.dbPromise;
  }

  public async loadAllIslands(): Promise<SavedIslandRecord[]> {
    const byId = new Map<string, SavedIslandRecord>();
    const db = await this.openDb();

    if (db) {
      const dbRecords = await new Promise<SavedIslandRecord[]>((resolve) => {
        try {
          const tx = db.transaction(STORE_NAME, 'readonly');
          const req = tx.objectStore(STORE_NAME).getAll();
          req.onsuccess = () => resolve((req.result as SavedIslandRecord[]) ?? []);
          req.onerror = () => resolve([]);
        } catch {
          resolve([]);
        }
      });
      for (const rec of dbRecords) {
        if (rec && rec.slotId && rec.world?.version === 2) {
          byId.set(rec.slotId, rec);
        }
      }
    }

    // Merge any localStorage fallback records (including legacy slot_1..3)
    const candidateIds = new Set<string>([
      ...this.getFallbackSlotIds(),
      ...DEFAULT_SLOTS.map((s) => s.slotId),
    ]);
    for (const id of candidateIds) {
      if (byId.has(id)) continue;
      try {
        const raw = storageGet(`pocket_atoll_fallback_${id}`);
        if (raw) {
          const parsed = JSON.parse(raw) as SavedIslandRecord;
          if (parsed?.slotId && parsed.world?.version === 2) {
            byId.set(parsed.slotId, parsed);
          }
        }
      } catch {
        // ignore
      }
    }

    let list = Array.from(byId.values());

    // Normalize createdAt so island archipelago positions stay stable across edits
    list.forEach((rec, idx) => {
      if (typeof rec.createdAt !== 'number') {
        const legacyIdx = DEFAULT_SLOTS.findIndex((s) => s.slotId === rec.slotId);
        rec.createdAt = legacyIdx >= 0 ? 1000 + legacyIdx : rec.updatedAt - (list.length - idx);
      }
    });

    list.sort((a, b) => (a.createdAt ?? a.updatedAt) - (b.createdAt ?? b.updatedAt));

    // Sync shared archipelago progression across any pre-existing islands
    const meta = this.loadArchipelagoMeta();
    let maxTier = meta.highestUnlockedTier;
    let anySandbox = meta.sandboxMode;
    for (const rec of list) {
      if (rec.highestUnlockedTier > maxTier) maxTier = rec.highestUnlockedTier;
      if (rec.sandboxMode) anySandbox = true;
    }
    if (maxTier !== meta.highestUnlockedTier || anySandbox !== meta.sandboxMode) {
      this.saveArchipelagoMeta({ highestUnlockedTier: maxTier, sandboxMode: anySandbox });
    }

    // First-ever launch: seed 1 starter island so the archipelago has a welcoming home atoll
    if (list.length === 0) {
      const starter = IslandSaveStore.createNewIslandRecord([], {
        highestUnlockedTier: maxTier,
        sandboxMode: anySandbox,
      }, 42);
      starter.slotId = 'slot_1';
      starter.name = 'Sunlit Atoll';
      await this.saveSlot(starter);
      list = [starter];
    }

    this.setFallbackSlotIds(list.map((r) => r.slotId));
    return list;
  }

  public static pickNextIslandName(
    existingIslands: ReadonlyArray<{ name: string }>,
    biomeId?: IslandBiomeId
  ): string {
    const used = new Set(existingIslands.map((i) => i.name.toLowerCase()));
    const pool = biomeId ? [...getBiomeSpec(biomeId).namePool, ...ISLAND_NAME_POOL] : ISLAND_NAME_POOL;
    for (const candidate of pool) {
      if (!used.has(candidate.toLowerCase())) {
        return candidate;
      }
    }
    const cycle = pool[existingIslands.length % pool.length];
    const num = Math.floor(existingIslands.length / pool.length) + 2;
    return `${cycle} ${num}`;
  }

  public static createNewIslandRecord(
    existingIslands: ReadonlyArray<{ name: string }>,
    sharedMeta: ArchipelagoMeta,
    customSeed?: number,
    customName?: string,
    biomeId: IslandBiomeId = DEFAULT_BIOME_ID
  ): SavedIslandRecord {
    const now = Date.now();
    const randSuffix = Math.floor(Math.random() * 1_000_000)
      .toString(36)
      .padStart(4, '0');
    const seed =
      customSeed ??
      (((now * 1664525 + existingIslands.length * 1013904223 + Math.floor(Math.random() * 99991)) >>> 0) % 99991) + 17;
    const safeBiome = isValidBiomeId(biomeId) ? biomeId : DEFAULT_BIOME_ID;
    const name = customName?.trim() || IslandSaveStore.pickNextIslandName(existingIslands, safeBiome);
    const world = createIslandForBiome(safeBiome, seed);

    return {
      slotId: `island_${now}_${randSuffix}`,
      name,
      biomeId: safeBiome,
      createdAt: now,
      updatedAt: now,
      highestUnlockedTier: sharedMeta.highestUnlockedTier,
      sandboxMode: sharedMeta.sandboxMode,
      timeOfDay: DEFAULT_MIDDAY_TIME,
      world: world.toJSON(),
    };
  }

  public async loadSlot(slotId: string): Promise<SavedIslandRecord | null> {
    const db = await this.openDb();
    if (db) {
      const record = await new Promise<SavedIslandRecord | null>((resolve) => {
        try {
          const tx = db.transaction(STORE_NAME, 'readonly');
          const req = tx.objectStore(STORE_NAME).get(slotId);
          req.onsuccess = () => resolve((req.result as SavedIslandRecord | undefined) ?? null);
          req.onerror = () => resolve(null);
        } catch {
          resolve(null);
        }
      });
      if (record && record.world?.version === 2) {
        return record;
      }
    }

    try {
      const raw = storageGet(`pocket_atoll_fallback_${slotId}`);
      if (raw) {
        const parsed = JSON.parse(raw) as SavedIslandRecord;
        if (parsed?.world?.version === 2) return parsed;
      }
    } catch {
      // ignore
    }
    return null;
  }

  public async saveSlot(record: SavedIslandRecord): Promise<void> {
    const normalized: SavedIslandRecord = {
      ...record,
      createdAt: record.createdAt ?? record.updatedAt,
    };
    const ids = this.getFallbackSlotIds();
    if (!ids.includes(normalized.slotId)) {
      ids.push(normalized.slotId);
      this.setFallbackSlotIds(ids);
    }

    const db = await this.openDb();
    if (db) {
      await new Promise<void>((resolve) => {
        try {
          const tx = db.transaction(STORE_NAME, 'readwrite');
          tx.objectStore(STORE_NAME).put(normalized);
          tx.oncomplete = () => resolve();
          tx.onerror = () => resolve();
        } catch {
          resolve();
        }
      });
      return;
    }

    storageSet(`pocket_atoll_fallback_${normalized.slotId}`, JSON.stringify(normalized));
  }

  public async deleteIsland(slotId: string): Promise<void> {
    const ids = this.getFallbackSlotIds().filter((id) => id !== slotId);
    this.setFallbackSlotIds(ids);

    storageRemove(`pocket_atoll_fallback_${slotId}`);

    const db = await this.openDb();
    if (db) {
      await new Promise<void>((resolve) => {
        try {
          const tx = db.transaction(STORE_NAME, 'readwrite');
          tx.objectStore(STORE_NAME).delete(slotId);
          tx.oncomplete = () => resolve();
          tx.onerror = () => resolve();
        } catch {
          resolve();
        }
      });
    }
  }

  public exportRecordAsJsonFile(record: SavedIslandRecord): void {
    const blob = new Blob([JSON.stringify(record, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    const safeName = record.name.toLowerCase().replace(/[^a-z0-9]+/g, '-');
    a.href = url;
    a.download = `pocket-atoll-${safeName}.json`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  public static parseImportedJson(
    rawJson: string,
    targetSlotId: string,
    fallbackName: string
  ): SavedIslandRecord | null {
    try {
      const parsed = JSON.parse(rawJson) as Partial<SavedIslandRecord> & {
        version?: number;
        chunks?: unknown[];
      };
      if (parsed.world && parsed.world.version === 2 && Array.isArray(parsed.world.chunks)) {
        const now = Date.now();
        return {
          slotId: targetSlotId,
          name: typeof parsed.name === 'string' && parsed.name.trim() ? parsed.name.trim() : fallbackName,
          biomeId: isValidBiomeId(parsed.biomeId) ? parsed.biomeId : DEFAULT_BIOME_ID,
          createdAt: typeof parsed.createdAt === 'number' ? parsed.createdAt : now,
          updatedAt: now,
          highestUnlockedTier:
            typeof parsed.highestUnlockedTier === 'number' ? parsed.highestUnlockedTier : 0,
          sandboxMode: Boolean(parsed.sandboxMode),
          timeOfDay: typeof parsed.timeOfDay === 'number' ? parsed.timeOfDay : DEFAULT_MIDDAY_TIME,
          world: parsed.world,
          residents: Array.isArray(parsed.residents) ? parsed.residents : undefined,
        };
      }
      if (parsed.version === 2 && Array.isArray(parsed.chunks)) {
        const now = Date.now();
        return {
          slotId: targetSlotId,
          name: fallbackName,
          createdAt: now,
          updatedAt: now,
          highestUnlockedTier: 0,
          sandboxMode: false,
          timeOfDay: DEFAULT_MIDDAY_TIME,
          world: parsed as unknown as SerializedWorld,
        };
      }
    } catch {
      // Invalid JSON
    }
    return null;
  }
}
