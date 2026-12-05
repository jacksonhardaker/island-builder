import './styles/main.css';
import { CozyAudioEngine } from './audio/CozyAudioEngine';
import { MaterialPackId } from './core/packs/MaterialPackCatalog';
import { PackEntitlementManager } from './core/packs/PackEntitlementManager';
import { ProgressionEngine } from './core/progression/ProgressionEngine';
import {
  loadSeasonPreference,
  resolveActiveSeason,
  saveSeasonPreference,
  SeasonPreference,
  SeasonThemeId,
} from './core/seasons/SeasonalEventManager';
import {
  clearSeasonalPlaceablesAcrossIslands,
  clearSeasonalPlaceablesFromSerializedWorld,
  clearSeasonalPlaceablesFromWorld,
} from './core/seasons/SeasonalPlaceableCleaner';
import { CommandHistory } from './core/tools/CommandHistory';
import { DEFAULT_BIOME_ID, IslandBiomeId, WeatherType } from './core/world/BiomeDefinitions';
import { ChunkedWorld } from './core/world/ChunkedWorld';
import { createStarterIsland } from './core/world/WorldGenerator';
import {
  applyBenchmarkPreset,
  BenchmarkPresetId,
  collectBenchmarkMetrics,
} from './debug/VisualBenchmarkScene';
import { GestureController } from './input/GestureController';
import { initPwaUpdateManager } from './pwa/PwaUpdateManager';
import { getPrefabMetadata } from './render/prefabs/PrefabCatalog';
import { DEFAULT_MIDDAY_TIME, wrapTimeOfDay } from './render/lighting/TimeOfDayPresets';
import { GraphicsQuality, SceneManager } from './render/SceneManager';
import { IslandSaveStore, SavedIslandRecord } from './storage/IslandSaveStore';
import { AppViewMode, HudController } from './ui/HudController';

const QUALITY_STORAGE_KEY = 'pocket_atoll_graphics_quality_v1';
const TIME_OF_DAY_STORAGE_KEY = 'pocket_atoll_time_of_day_v1';
const FULL_DAY_CYCLE_SECONDS = 300; // 5 minutes per full 24h day/night cycle

function loadSavedQuality(): GraphicsQuality {
  try {
    const q = localStorage.getItem(QUALITY_STORAGE_KEY);
    if (q === 'performance' || q === 'high') return q;
  } catch {
    // ignore
  }
  return 'performance';
}

function saveQuality(quality: GraphicsQuality): void {
  try {
    localStorage.setItem(QUALITY_STORAGE_KEY, quality);
  } catch {
    // ignore
  }
}

function loadSavedTimeOfDay(fallback?: number): number {
  try {
    const raw = localStorage.getItem(TIME_OF_DAY_STORAGE_KEY);
    if (raw !== null) {
      const parsed = Number(raw);
      if (Number.isFinite(parsed)) {
        return wrapTimeOfDay(parsed);
      }
    }
  } catch {
    // ignore
  }
  return fallback !== undefined && Number.isFinite(fallback) ? wrapTimeOfDay(fallback) : DEFAULT_MIDDAY_TIME;
}

function saveTimeOfDay(t: number): void {
  try {
    localStorage.setItem(TIME_OF_DAY_STORAGE_KEY, String(wrapTimeOfDay(t)));
  } catch {
    // ignore
  }
}

async function bootstrap(): Promise<void> {
  const canvas = document.getElementById('island-canvas') as HTMLCanvasElement;
  const hudRoot = document.getElementById('hud-root') as HTMLElement;

  const saveStore = new IslandSaveStore();
  let islands = await saveStore.loadAllIslands();
  const sharedMeta = saveStore.loadArchipelagoMeta();

  let activeSlotId = saveStore.getActiveSlotId();
  let activeRecord = islands.find((s) => s.slotId === activeSlotId) ?? islands[0];
  if (activeRecord) {
    activeSlotId = activeRecord.slotId;
    saveStore.setActiveSlotId(activeSlotId);
  }

  let world = activeRecord
    ? ChunkedWorld.fromJSON(activeRecord.world)
    : createStarterIsland(42);

  const progression = new ProgressionEngine(
    sharedMeta.highestUnlockedTier,
    sharedMeta.sandboxMode
  );
  progression.restoreState(progression.getHighestUnlockedTier(), progression.isSandboxMode(), world);

  const packEntitlements = new PackEntitlementManager(
    {
      unlockedPackIds: sharedMeta.unlockedPackIds as MaterialPackId[] | undefined,
      purchasedPackIds: sharedMeta.purchasedPackIds,
    },
    sharedMeta.sandboxMode
  );

  const saveSharedArchipelagoMeta = () => {
    const packState = packEntitlements.serializeState();
    saveStore.saveArchipelagoMeta({
      highestUnlockedTier: progression.getHighestUnlockedTier(),
      sandboxMode: progression.isSandboxMode(),
      unlockedPackIds: packState.unlockedPackIds,
      purchasedPackIds: packState.purchasedPackIds,
    });
  };

  const history = new CommandHistory(40);
  const audio = new CozyAudioEngine();
  const initialQuality = loadSavedQuality();
  const sceneManager = new SceneManager(canvas, initialQuality);

  const initialTimeOfDay = loadSavedTimeOfDay(activeRecord?.timeOfDay);
  sceneManager.setTimeOfDay(initialTimeOfDay);

  let appViewMode: AppViewMode = 'archipelago';
  let saveTimer: number | null = null;

  const persistActiveIslandNow = async () => {
    if (saveTimer !== null) {
      window.clearTimeout(saveTimer);
      saveTimer = null;
    }
    if (!activeSlotId) return;
    const existing = islands.find((s) => s.slotId === activeSlotId);
    if (!existing) return;

    const updated: SavedIslandRecord = {
      slotId: existing.slotId,
      name: existing.name,
      biomeId: existing.biomeId ?? DEFAULT_BIOME_ID,
      createdAt: existing.createdAt ?? existing.updatedAt,
      updatedAt: Date.now(),
      highestUnlockedTier: progression.getHighestUnlockedTier(),
      sandboxMode: progression.isSandboxMode(),
      timeOfDay: sceneManager.getTimeOfDay(),
      world: world.toJSON(),
      residents: sceneManager.exportResidents(),
    };

    const idx = islands.findIndex((s) => s.slotId === activeSlotId);
    if (idx >= 0) islands[idx] = updated;
    await saveStore.saveSlot(updated);
    saveSharedArchipelagoMeta();
  };

  let hud!: HudController;

  const evaluateAndScheduleSave = (celebrateUnlocks = true) => {
    hud.syncHistoryState(history.canUndo(), history.canRedo());
    const { status, newlyUnlocked } = progression.evaluateWorld(world);
    const newlyUnlockedPacks = packEntitlements.evaluateGameplayUnlocks(status.metrics, world, {
      highestUnlockedTier: progression.getHighestUnlockedTier(),
      savedIslandCount: islands.length,
    });

    if (newlyUnlocked.length > 0 || newlyUnlockedPacks.length > 0) {
      saveSharedArchipelagoMeta();
      if (newlyUnlocked.length > 0 && appViewMode === 'island') {
        sceneManager.syncWorld(world);
      }
      if (celebrateUnlocks) {
        audio.playMilestoneChime();
      }
    }
    hud.syncProgression(status, celebrateUnlocks ? newlyUnlocked : []);
    if (celebrateUnlocks && newlyUnlocked.length === 0 && newlyUnlockedPacks.length > 0) {
      hud.showMaterialPackToast(newlyUnlockedPacks[newlyUnlockedPacks.length - 1]);
    }

    if (appViewMode === 'island') {
      if (saveTimer !== null) window.clearTimeout(saveTimer);
      saveTimer = window.setTimeout(() => {
        void persistActiveIslandNow();
      }, 350);
    }
  };

  const refreshArchipelagoSceneAndLabels = () => {
    sceneManager.showArchipelago(islands);
    hud.setIslandsList(islands, activeSlotId);
    hud.syncArchipelagoLabels(sceneManager.getArchipelagoScreenLabels());
  };

  const enterArchipelagoView = async () => {
    if (appViewMode === 'island') {
      await persistActiveIslandNow();
    }
    appViewMode = 'archipelago';
    gestures.archipelagoMode = true;
    hud.setViewMode('archipelago');
    refreshArchipelagoSceneAndLabels();
  };

  const enterIslandView = async (slotId: string) => {
    if (appViewMode === 'island' && activeSlotId && activeSlotId !== slotId) {
      await persistActiveIslandNow();
    }

    const target = islands.find((s) => s.slotId === slotId);
    if (!target) return;

    activeSlotId = target.slotId;
    saveStore.setActiveSlotId(activeSlotId);
    world = ChunkedWorld.fromJSON(target.world);
    const strippedOnEnter = clearSeasonalPlaceablesFromWorld(world, sceneManager.getActiveSeason());
    progression.restoreState(
      progression.getHighestUnlockedTier(),
      progression.isSandboxMode(),
      world
    );

    appViewMode = 'island';
    gestures.archipelagoMode = false;
    history.clear();
    gestures.setWorld(world);

    sceneManager.enterIslandEditMode(world, true, target.residents, target.biomeId ?? DEFAULT_BIOME_ID);
    hud.setWeatherVisual(sceneManager.getWeatherState().current);

    hud.setIslandsList(islands, activeSlotId);
    hud.setViewMode('island', target.name);
    hud.setActiveSlotVisual(activeSlotId, sceneManager.getTimeOfDay(), target.name);
    audio.playSculptNote(26, 'water');
    if (strippedOnEnter > 0) {
      await persistActiveIslandNow();
    }
    evaluateAndScheduleSave(false);
  };

  const applyActiveSeasonAndCleanup = async (nextSeason: SeasonThemeId) => {
    sceneManager.setActiveSeason(nextSeason);
    hud.setActiveSeasonVisual(nextSeason);

    const removedFromLive = clearSeasonalPlaceablesFromWorld(world, nextSeason);
    if (removedFromLive > 0) {
      history.clear();
      gestures.reconcileSelectionAfterWorldChange();
      if (appViewMode === 'island') {
        sceneManager.syncWorld(world);
        await persistActiveIslandNow();
        evaluateAndScheduleSave(false);
      }
    }

    const { modifiedSlotIds } = await clearSeasonalPlaceablesAcrossIslands(
      islands,
      nextSeason,
      (rec) => saveStore.saveSlot(rec)
    );
    if (modifiedSlotIds.length > 0) {
      hud.setIslandsList(islands, activeSlotId);
      if (appViewMode === 'archipelago') {
        refreshArchipelagoSceneAndLabels();
      }
    }
  };

  const gestures = new GestureController({
    canvas,
    world,
    sceneManager,
    history,
    audio,
    onWorldChanged: () => evaluateAndScheduleSave(true),
  });
  gestures.onSelectArchipelagoIsland = (slotId) => {
    void enterIslandView(slotId);
  };
  gestures.onHoverArchipelagoIsland = (slotId) => {
    hud.setHoveredArchipelagoIsland(slotId);
  };
  gestures.onSelectionChanged = (entity) => {
    const label = entity ? (getPrefabMetadata(entity.prefabId)?.label ?? entity.prefabId) : null;
    hud.updateSelectionHint(label);
  };

  hud = new HudController(hudRoot, progression, packEntitlements, {
    onSelectViewportControl: (mode) => {
      gestures.mode = 'viewport';
      gestures.viewportMode = mode;
      gestures.activePrefabId = null;
      gestures.selectEntity(null);
      sceneManager.clearPlacementPreview();
      sceneManager.setBrushCursor(null, null, world, gestures.brushRadius);
    },
    onSelectEntityMode: () => {
      gestures.mode = 'select';
      gestures.activePrefabId = null;
      sceneManager.clearPlacementPreview();
      sceneManager.setBrushCursor(null, null, world, gestures.brushRadius);
    },
    onSelectBrushTool: (tool) => {
      gestures.mode = 'brush';
      gestures.activeTool = tool;
      gestures.activePrefabId = null;
      gestures.selectEntity(null);
      sceneManager.clearPlacementPreview();
    },
    onSelectPrefab: (prefabId) => {
      gestures.mode = 'place_prefab';
      gestures.activePrefabId = prefabId;
      gestures.selectEntity(null);
      sceneManager.setBrushCursor(null, null, world, gestures.brushRadius);
    },
    onSelectMaterialPack: (packId) => {
      gestures.setActiveMaterialPack(packId);
    },
    onSelectRadius: (radius) => {
      gestures.brushRadius = radius;
      sceneManager.refreshCursorRadius(world, radius);
    },
    onToggleSandbox: () => {
      const next = !progression.isSandboxMode();
      progression.setSandboxMode(next, world);
      packEntitlements.setSandboxMode(next);
      saveSharedArchipelagoMeta();
      if (appViewMode === 'island') {
        sceneManager.syncWorld(world);
      }
      audio.playSculptNote(next ? 34 : 22, 'smooth');
      evaluateAndScheduleSave(false);
    },
    onUndo: () => {
      if (appViewMode === 'island' && history.undo(world)) {
        sceneManager.syncWorld(world);
        gestures.reconcileSelectionAfterWorldChange();
        audio.playSculptNote(20, 'smooth');
        evaluateAndScheduleSave(false);
      }
    },
    onRedo: () => {
      if (appViewMode === 'island' && history.redo(world)) {
        sceneManager.syncWorld(world);
        gestures.reconcileSelectionAfterWorldChange();
        audio.playSculptNote(26, 'smooth');
        evaluateAndScheduleSave(false);
      }
    },
    onToggleMute: () => audio.toggleMute(),
    onTimeOfDayChange: (t) => {
      saveTimeOfDay(t);
      sceneManager.setTimeOfDay(t);
      if (appViewMode === 'island') {
        evaluateAndScheduleSave(false);
      }
    },
    onSelectGraphicsQuality: (quality) => {
      saveQuality(quality);
      sceneManager.setGraphicsQuality(quality, appViewMode === 'island' ? world : undefined);
      if (appViewMode === 'archipelago') {
        hud.syncArchipelagoLabels(sceneManager.getArchipelagoScreenLabels());
      }
    },
    onSelectSeasonPreference: (pref: SeasonPreference) => {
      saveSeasonPreference(pref);
      const activeSeason = resolveActiveSeason(pref, new Date(), window.location.search);
      void applyActiveSeasonAndCleanup(activeSeason);
    },
    onEnterArchipelagoView: () => {
      void enterArchipelagoView();
    },
    onHoverArchipelagoIsland: (slotId) => {
      sceneManager.setHoveredArchipelagoIsland(slotId);
    },
    onSelectSaveSlot: (slotId) => {
      void enterIslandView(slotId);
    },
    onCreateNewIsland: async (biomeId: IslandBiomeId, customName?: string) => {
      if (appViewMode === 'island') {
        await persistActiveIslandNow();
      }
      const meta = {
        highestUnlockedTier: progression.getHighestUnlockedTier(),
        sandboxMode: progression.isSandboxMode(),
      };
      const created = IslandSaveStore.createNewIslandRecord(
        islands,
        meta,
        undefined,
        customName,
        biomeId
      );
      const freshWorld = ChunkedWorld.fromJSON(created.world);
      progression.restoreState(meta.highestUnlockedTier, meta.sandboxMode, freshWorld);
      created.world = freshWorld.toJSON();

      await saveStore.saveSlot(created);
      islands.push(created);
      hud.setIslandsList(islands, activeSlotId);
      audio.playSculptNote(30, 'water');

      if (appViewMode === 'archipelago') {
        refreshArchipelagoSceneAndLabels();
      } else {
        await enterIslandView(created.slotId);
      }
    },
    onDeleteIsland: async (slotId) => {
      await saveStore.deleteIsland(slotId);
      islands = islands.filter((s) => s.slotId !== slotId);
      audio.playSculptNote(18, 'smooth');

      if (islands.length === 0) {
        activeSlotId = '';
        await enterArchipelagoView();
        return;
      }

      if (activeSlotId === slotId) {
        activeSlotId = islands[0].slotId;
        saveStore.setActiveSlotId(activeSlotId);
        if (appViewMode === 'island') {
          await enterIslandView(activeSlotId);
          return;
        }
      }

      hud.setIslandsList(islands, activeSlotId);
      if (appViewMode === 'archipelago') {
        refreshArchipelagoSceneAndLabels();
      }
    },
    onExportIsland: () => {
      const current = islands.find((s) => s.slotId === activeSlotId) ?? islands[0];
      if (!current) return;
      saveStore.exportRecordAsJsonFile({
        ...current,
        updatedAt: Date.now(),
        highestUnlockedTier: progression.getHighestUnlockedTier(),
        sandboxMode: progression.isSandboxMode(),
        timeOfDay: sceneManager.getTimeOfDay(),
        world: appViewMode === 'island' ? world.toJSON() : current.world,
        residents: appViewMode === 'island' ? sceneManager.exportResidents() : current.residents,
      });
    },
    onImportIslandFile: async (file) => {
      const text = await file.text();
      const newId = `island_${Date.now()}_imp`;
      const fallbackName = IslandSaveStore.pickNextIslandName(islands);
      const imported = IslandSaveStore.parseImportedJson(text, newId, fallbackName);
      if (!imported) return;
      const { cleaned } = clearSeasonalPlaceablesFromSerializedWorld(
        imported.world,
        sceneManager.getActiveSeason()
      );
      imported.world = cleaned;

      if (imported.highestUnlockedTier > progression.getHighestUnlockedTier()) {
        progression.restoreState(imported.highestUnlockedTier, progression.isSandboxMode(), world);
        if (imported.sandboxMode) {
          progression.setSandboxMode(true, world);
          packEntitlements.setSandboxMode(true);
        }
        saveSharedArchipelagoMeta();
      }
      await saveStore.saveSlot(imported);
      islands.push(imported);
      await enterIslandView(imported.slotId);
    },
  });

  hud.setIslandsList(islands, activeSlotId);
  const initialSeasonPref = loadSeasonPreference();
  const initialActiveSeason = resolveActiveSeason(initialSeasonPref, new Date(), window.location.search);
  hud.setSeasonPreferenceVisual(initialSeasonPref);
  await applyActiveSeasonAndCleanup(initialActiveSeason);

  // Optional ?weather=clear|breezy|rain|storm|snow query override for testing
  const weatherParam = new URLSearchParams(window.location.search).get('weather') as WeatherType | null;
  if (
    weatherParam === 'clear' ||
    weatherParam === 'breezy' ||
    weatherParam === 'rain' ||
    weatherParam === 'storm' ||
    weatherParam === 'snow'
  ) {
    sceneManager.setForcedWeather(weatherParam);
  }

  sceneManager.onWeatherUpdate = (wState) => {
    hud.setWeatherVisual(wState.current);
    audio.setWeatherAmbience(wState.rainIntensity, wState.windStrength);
    if (wState.thunderTriggered) {
      audio.playDistantThunder();
    }
  };

  sceneManager.onSeasonalFlyby = (season) => {
    if (season === 'christmas') {
      audio.playSleighBells();
    } else if (season === 'halloween') {
      audio.playSpookyChime();
    }
  };

  hud.setGraphicsQualityVisual(initialQuality);
  hud.setActiveSlotVisual(activeSlotId, sceneManager.getTimeOfDay());
  evaluateAndScheduleSave(false);

  // Launch onto the angled Archipelago view by default!
  gestures.archipelagoMode = true;
  hud.setViewMode('archipelago');
  refreshArchipelagoSceneAndLabels();

  // Optional deterministic visual & performance benchmark hook (?bench=heavy_dusk&freeze=1&quality=high)
  const params = new URLSearchParams(window.location.search);
  const benchPreset = params.get('bench') as BenchmarkPresetId | null;
  const qualityParam = params.get('quality') as GraphicsQuality | null;
  if (qualityParam === 'high' || qualityParam === 'performance') {
    sceneManager.setGraphicsQuality(qualityParam, world);
    hud.setGraphicsQualityVisual(qualityParam);
  }
  const freezeTime = params.get('freeze') === '1';
  let benchSyncMs = 0;
  let benchLogged = false;

  if (benchPreset) {
    appViewMode = 'island';
    gestures.archipelagoMode = false;
    hud.setViewMode('island', 'Benchmark Atoll');
    const applied = applyBenchmarkPreset(benchPreset, sceneManager);
    world = applied.world;
    benchSyncMs = applied.syncWorldMs;
    gestures.setWorld(world);
    hud.setActiveSlotVisual(activeSlotId, sceneManager.getTimeOfDay(), 'Benchmark Atoll');
    if (params.get('hidehud') === '1') {
      hudRoot.style.display = 'none';
    }
  }

  const flushAutosaveSafely = async () => {
    if (!benchPreset && appViewMode === 'island') {
      await persistActiveIslandNow();
    } else if (!benchPreset) {
      saveSharedArchipelagoMeta();
    }
  };

  // Flush any debounced island edits when backgrounding on iPadOS / mobile PWA
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden' && saveTimer !== null) {
      void flushAutosaveSafely();
    }
  });
  window.addEventListener('pagehide', () => {
    if (saveTimer !== null) {
      void flushAutosaveSafely();
    }
  });

  // Register prompt-mode PWA service worker with foreground/periodic checks & safe autosave-before-reload
  initPwaUpdateManager({
    onUpdateAvailable: (applyUpdateAndReload) => {
      hud.showPwaUpdateToast(applyUpdateAndReload);
    },
    onBeforeReload: flushAutosaveSafely,
  });

  window.addEventListener('resize', () => {
    sceneManager.handleResize();
    if (appViewMode === 'archipelago') {
      refreshArchipelagoSceneAndLabels();
    }
  });

  window.addEventListener('keydown', (e) => {
    if (appViewMode !== 'island') return;
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'z') {
      e.preventDefault();
      if (e.shiftKey) {
        if (history.redo(world)) {
          sceneManager.syncWorld(world);
          gestures.reconcileSelectionAfterWorldChange();
          evaluateAndScheduleSave(false);
        }
      } else if (history.undo(world)) {
        sceneManager.syncWorld(world);
        gestures.reconcileSelectionAfterWorldChange();
        evaluateAndScheduleSave(false);
      }
    } else if (e.key.toLowerCase() === 'r') {
      gestures.rotatePlacementClockwise();
    } else if (e.key === 'Escape') {
      gestures.selectEntity(null);
    }
  });

  // Persist resident lifecycle changes (births, stage transitions, passing) via debounced autosave
  sceneManager.setOnResidentsChanged(() => {
    if (appViewMode !== 'island' || benchPreset) return;
    if (saveTimer !== null) window.clearTimeout(saveTimer);
    saveTimer = window.setTimeout(() => {
      void persistActiveIslandNow();
    }, 1200);
  });

  let frameCount = 0;
  let lastFrameMs = performance.now();
  let timePersistAccumSec = 0;
  let residentPersistAccumSec = 0;
  const animate = (nowMs: number) => {
    const frameDt = Math.min(0.1, Math.max(0, (nowMs - lastFrameMs) * 0.001));
    lastFrameMs = nowMs;

    if (!freezeTime && !hud.isTimeDialDragging()) {
      const nextTime = wrapTimeOfDay(sceneManager.getTimeOfDay() + frameDt / FULL_DAY_CYCLE_SECONDS);
      sceneManager.setTimeOfDay(nextTime);
      hud.setTimeOfDayVisual(nextTime);
      timePersistAccumSec += frameDt;
      if (timePersistAccumSec >= 5.0) {
        timePersistAccumSec = 0;
        saveTimeOfDay(nextTime);
      }
    }

    if (!freezeTime && !benchPreset && appViewMode === 'island') {
      residentPersistAccumSec += frameDt;
      if (residentPersistAccumSec >= 20.0) {
        residentPersistAccumSec = 0;
        void persistActiveIslandNow();
      }
    }

    const tSec = freezeTime ? 12.4 : nowMs * 0.001;
    sceneManager.renderFrame(tSec);

    if (benchPreset && !benchLogged) {
      frameCount++;
      if (frameCount === 12) {
        benchLogged = true;
        const metrics = collectBenchmarkMetrics(benchPreset, world, sceneManager, benchSyncMs);
        (window as unknown as Record<string, unknown>).__BENCH_RESULT__ = metrics;
        console.log('BENCH_RESULT_JSON:', JSON.stringify(metrics));
      }
    }
    requestAnimationFrame(animate);
  };
  requestAnimationFrame(animate);
}

void bootstrap();
