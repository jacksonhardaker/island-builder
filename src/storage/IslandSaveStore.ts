import { SerializedWorld } from '../core/world/types';

export interface SavedIslandRecord {
  slotId: string;
  name: string;
  updatedAt: number;
  highestUnlockedTier: number;
  sandboxMode: boolean;
  timeOfDay: number;
  world: SerializedWorld;
}

export const DEFAULT_SLOTS: ReadonlyArray<{ slotId: string; name: string; defaultSeed: number }> = [
  { slotId: 'slot_1', name: 'Sunlit Atoll', defaultSeed: 42 },
  { slotId: 'slot_2', name: 'Coral Lagoon', defaultSeed: 108 },
  { slotId: 'slot_3', name: 'Breezy Bluff', defaultSeed: 277 },
];

const DB_NAME = 'pocket_atoll_db_v2';
const STORE_NAME = 'island_slots';
const ACTIVE_SLOT_KEY = 'pocket_atoll_active_slot_v2';

export class IslandSaveStore {
  private dbPromise: Promise<IDBDatabase | null> | null = null;

  public getActiveSlotId(): string {
    try {
      const saved = localStorage.getItem(ACTIVE_SLOT_KEY);
      if (saved && DEFAULT_SLOTS.some((s) => s.slotId === saved)) {
        return saved;
      }
    } catch {
      // ignore
    }
    return DEFAULT_SLOTS[0].slotId;
  }

  public setActiveSlotId(slotId: string): void {
    try {
      localStorage.setItem(ACTIVE_SLOT_KEY, slotId);
    } catch {
      // ignore
    }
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

    // Fallback to localStorage
    try {
      const raw = localStorage.getItem(`pocket_atoll_fallback_${slotId}`);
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
    const db = await this.openDb();
    if (db) {
      await new Promise<void>((resolve) => {
        try {
          const tx = db.transaction(STORE_NAME, 'readwrite');
          tx.objectStore(STORE_NAME).put(record);
          tx.oncomplete = () => resolve();
          tx.onerror = () => resolve();
        } catch {
          resolve();
        }
      });
      return;
    }

    try {
      localStorage.setItem(`pocket_atoll_fallback_${record.slotId}`, JSON.stringify(record));
    } catch {
      // ignore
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

  public static parseImportedJson(rawJson: string, targetSlotId: string, fallbackName: string): SavedIslandRecord | null {
    try {
      const parsed = JSON.parse(rawJson) as Partial<SavedIslandRecord> & { version?: number; chunks?: unknown[] };
      if (parsed.world && parsed.world.version === 2 && Array.isArray(parsed.world.chunks)) {
        return {
          slotId: targetSlotId,
          name: typeof parsed.name === 'string' && parsed.name.trim() ? parsed.name.trim() : fallbackName,
          updatedAt: Date.now(),
          highestUnlockedTier: typeof parsed.highestUnlockedTier === 'number' ? parsed.highestUnlockedTier : 0,
          sandboxMode: Boolean(parsed.sandboxMode),
          timeOfDay: typeof parsed.timeOfDay === 'number' ? parsed.timeOfDay : 0.33,
          world: parsed.world,
        };
      }
      // Also accept bare SerializedWorld JSON
      if (parsed.version === 2 && Array.isArray(parsed.chunks)) {
        return {
          slotId: targetSlotId,
          name: fallbackName,
          updatedAt: Date.now(),
          highestUnlockedTier: 0,
          sandboxMode: false,
          timeOfDay: 0.33,
          world: parsed as unknown as SerializedWorld,
        };
      }
    } catch {
      // Invalid JSON
    }
    return null;
  }
}
