import './styles/main.css';
import { CozyAudioEngine } from './audio/CozyAudioEngine';
import { ProgressionEngine } from './core/progression/ProgressionEngine';
import { CommandHistory } from './core/tools/CommandHistory';
import { ChunkedWorld } from './core/world/ChunkedWorld';
import { createStarterIsland } from './core/world/WorldGenerator';
import {
  applyBenchmarkPreset,
  BenchmarkPresetId,
  collectBenchmarkMetrics,
} from './debug/VisualBenchmarkScene';
import { GestureController } from './input/GestureController';
import { GraphicsQuality, SceneManager } from './render/SceneManager';
import { DEFAULT_SLOTS, IslandSaveStore, SavedIslandRecord } from './storage/IslandSaveStore';
import { HudController } from './ui/HudController';

const QUALITY_STORAGE_KEY = 'pocket_atoll_graphics_quality_v1';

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

async function bootstrap(): Promise<void> {
  const canvas = document.getElementById('island-canvas') as HTMLCanvasElement;
  const hudRoot = document.getElementById('hud-root') as HTMLElement;

  const saveStore = new IslandSaveStore();
  let activeSlotId = saveStore.getActiveSlotId();
  let slotSpec = DEFAULT_SLOTS.find((s) => s.slotId === activeSlotId) ?? DEFAULT_SLOTS[0];

  const existingRecord = await saveStore.loadSlot(activeSlotId);
  let world = existingRecord
    ? ChunkedWorld.fromJSON(existingRecord.world)
    : createStarterIsland(slotSpec.defaultSeed);

  const progression = new ProgressionEngine(
    existingRecord?.highestUnlockedTier ?? 0,
    existingRecord?.sandboxMode ?? false
  );
  progression.restoreState(progression.getHighestUnlockedTier(), progression.isSandboxMode(), world);

  const history = new CommandHistory(40);
  const audio = new CozyAudioEngine();
  const initialQuality = loadSavedQuality();
  const sceneManager = new SceneManager(canvas, initialQuality);
  if (existingRecord?.timeOfDay !== undefined) {
    sceneManager.setTimeOfDay(existingRecord.timeOfDay);
  }
  sceneManager.syncWorld(world);

  let saveTimer: number | null = null;
  const persistNow = async () => {
    const spec = DEFAULT_SLOTS.find((s) => s.slotId === activeSlotId) ?? DEFAULT_SLOTS[0];
    const record: SavedIslandRecord = {
      slotId: activeSlotId,
      name: spec.name,
      updatedAt: Date.now(),
      highestUnlockedTier: progression.getHighestUnlockedTier(),
      sandboxMode: progression.isSandboxMode(),
      timeOfDay: sceneManager.getTimeOfDay(),
      world: world.toJSON(),
    };
    await saveStore.saveSlot(record);
  };

  const evaluateAndScheduleSave = (celebrateUnlocks = true) => {
    hud.syncHistoryState(history.canUndo(), history.canRedo());
    const { status, newlyUnlocked } = progression.evaluateWorld(world);
    if (newlyUnlocked.length > 0) {
      sceneManager.syncWorld(world);
      if (celebrateUnlocks) {
        audio.playMilestoneChime();
      }
    }
    hud.syncProgression(status, celebrateUnlocks ? newlyUnlocked : []);

    if (saveTimer !== null) window.clearTimeout(saveTimer);
    saveTimer = window.setTimeout(() => {
      void persistNow();
    }, 350);
  };

  const gestures = new GestureController({
    canvas,
    world,
    sceneManager,
    history,
    audio,
    onWorldChanged: () => evaluateAndScheduleSave(true),
  });

  let customSeedCounter = 500;
  const hud = new HudController(hudRoot, progression, {
    onSelectViewportControl: (mode) => {
      gestures.mode = 'viewport';
      gestures.viewportMode = mode;
      gestures.activePrefabId = null;
      sceneManager.clearPlacementPreview();
      sceneManager.setBrushCursor(null, null, world, gestures.brushRadius);
    },
    onSelectBrushTool: (tool) => {
      gestures.mode = 'brush';
      gestures.activeTool = tool;
      gestures.activePrefabId = null;
      sceneManager.clearPlacementPreview();
    },
    onSelectPrefab: (prefabId) => {
      gestures.mode = 'place_prefab';
      gestures.activePrefabId = prefabId;
      sceneManager.setBrushCursor(null, null, world, gestures.brushRadius);
    },
    onSelectRadius: (radius) => {
      gestures.brushRadius = radius;
    },
    onRotatePlacement: () => gestures.rotatePlacementClockwise(),
    onToggleSandbox: () => {
      const next = !progression.isSandboxMode();
      progression.setSandboxMode(next, world);
      sceneManager.syncWorld(world);
      audio.playSculptNote(next ? 34 : 22, 'smooth');
      evaluateAndScheduleSave(false);
    },
    onUndo: () => {
      if (history.undo(world)) {
        sceneManager.syncWorld(world);
        audio.playSculptNote(20, 'smooth');
        evaluateAndScheduleSave(false);
      }
    },
    onRedo: () => {
      if (history.redo(world)) {
        sceneManager.syncWorld(world);
        audio.playSculptNote(26, 'smooth');
        evaluateAndScheduleSave(false);
      }
    },
    onToggleMute: () => audio.toggleMute(),
    onTimeOfDayChange: (t) => {
      sceneManager.setTimeOfDay(t);
      evaluateAndScheduleSave(false);
    },
    onSelectGraphicsQuality: (quality) => {
      saveQuality(quality);
      sceneManager.setGraphicsQuality(quality, world);
    },
    onSelectSaveSlot: async (slotId) => {
      await persistNow();
      activeSlotId = slotId;
      saveStore.setActiveSlotId(slotId);
      slotSpec = DEFAULT_SLOTS.find((s) => s.slotId === slotId) ?? DEFAULT_SLOTS[0];
      const loaded = await saveStore.loadSlot(slotId);
      world = loaded ? ChunkedWorld.fromJSON(loaded.world) : createStarterIsland(slotSpec.defaultSeed);
      progression.restoreState(loaded?.highestUnlockedTier ?? 0, loaded?.sandboxMode ?? false, world);
      const tod = loaded?.timeOfDay ?? 0.33;
      sceneManager.setTimeOfDay(tod);
      history.clear();
      gestures.setWorld(world);
      sceneManager.syncWorld(world);
      hud.setActiveSlotVisual(slotId, tod);
      evaluateAndScheduleSave(false);
    },
    onResetCurrentSlot: () => {
      customSeedCounter = (customSeedCounter * 1664525 + 1013904223) >>> 0;
      world = createStarterIsland(customSeedCounter % 10000);
      progression.restoreState(0, progression.isSandboxMode(), world);
      history.clear();
      gestures.setWorld(world);
      sceneManager.syncWorld(world);
      audio.playSculptNote(28, 'water');
      evaluateAndScheduleSave(false);
    },
    onExportIsland: () => {
      const spec = DEFAULT_SLOTS.find((s) => s.slotId === activeSlotId) ?? DEFAULT_SLOTS[0];
      saveStore.exportRecordAsJsonFile({
        slotId: activeSlotId,
        name: spec.name,
        updatedAt: Date.now(),
        highestUnlockedTier: progression.getHighestUnlockedTier(),
        sandboxMode: progression.isSandboxMode(),
        timeOfDay: sceneManager.getTimeOfDay(),
        world: world.toJSON(),
      });
    },
    onImportIslandFile: async (file) => {
      const text = await file.text();
      const spec = DEFAULT_SLOTS.find((s) => s.slotId === activeSlotId) ?? DEFAULT_SLOTS[0];
      const imported = IslandSaveStore.parseImportedJson(text, activeSlotId, spec.name);
      if (!imported) return;
      world = ChunkedWorld.fromJSON(imported.world);
      progression.restoreState(imported.highestUnlockedTier, imported.sandboxMode, world);
      sceneManager.setTimeOfDay(imported.timeOfDay);
      history.clear();
      gestures.setWorld(world);
      sceneManager.syncWorld(world);
      hud.setActiveSlotVisual(activeSlotId, imported.timeOfDay);
      evaluateAndScheduleSave(false);
    },
  });

  hud.setActiveSlotVisual(activeSlotId, sceneManager.getTimeOfDay());
  hud.setGraphicsQualityVisual(initialQuality);
  evaluateAndScheduleSave(false);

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
    const applied = applyBenchmarkPreset(benchPreset, sceneManager);
    world = applied.world;
    benchSyncMs = applied.syncWorldMs;
    gestures.setWorld(world);
    hud.setActiveSlotVisual(activeSlotId, sceneManager.getTimeOfDay());
    if (params.get('hidehud') === '1') {
      hudRoot.style.display = 'none';
    }
  }

  window.addEventListener('resize', () => sceneManager.handleResize());

  window.addEventListener('keydown', (e) => {
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'z') {
      e.preventDefault();
      if (e.shiftKey) {
        if (history.redo(world)) {
          sceneManager.syncWorld(world);
          evaluateAndScheduleSave(false);
        }
      } else if (history.undo(world)) {
        sceneManager.syncWorld(world);
        evaluateAndScheduleSave(false);
      }
    } else if (e.key.toLowerCase() === 'r' && !e.metaKey && !e.ctrlKey) {
      const q = gestures.rotatePlacementClockwise();
      hud.syncRotationAngle(q);
    }
  });

  const startTime = performance.now();
  let frameCounter = 0;
  const animate = (now: number) => {
    const elapsedSeconds = freezeTime ? 4.2 : (now - startTime) * 0.001;
    sceneManager.renderFrame(elapsedSeconds);
    frameCounter++;
    if (benchPreset && !benchLogged && frameCounter === 4) {
      benchLogged = true;
      const report = collectBenchmarkMetrics(benchPreset, world, sceneManager, benchSyncMs);
      console.info('[BENCH_METRICS]', JSON.stringify(report));
      let scriptTag = document.getElementById('bench-metrics') as HTMLScriptElement | null;
      if (!scriptTag) {
        scriptTag = document.createElement('script');
        scriptTag.id = 'bench-metrics';
        scriptTag.type = 'application/ld+json';
        document.head.appendChild(scriptTag);
      }
      scriptTag.textContent = JSON.stringify(report);
    }
    requestAnimationFrame(animate);
  };
  requestAnimationFrame(animate);
}

void bootstrap();
