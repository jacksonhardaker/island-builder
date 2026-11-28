import './styles/main.css';
import { CozyAudioEngine } from './audio/CozyAudioEngine';
import { CommandHistory } from './core/tools/CommandHistory';
import { ChunkedWorld } from './core/world/ChunkedWorld';
import { SerializedWorld } from './core/world/types';
import { createStarterIsland } from './core/world/WorldGenerator';
import { GestureController } from './input/GestureController';
import { SceneManager } from './render/SceneManager';
import { HudController } from './ui/HudController';

const LOCAL_SAVE_KEY = 'pocket_atoll_phase1_world_v1';

function loadOrCreateWorld(): ChunkedWorld {
  try {
    const raw = localStorage.getItem(LOCAL_SAVE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as SerializedWorld;
      if (parsed && parsed.version === 1 && Array.isArray(parsed.chunks)) {
        return ChunkedWorld.fromJSON(parsed);
      }
    }
  } catch {
    // Fall back to clean starter island
  }
  return createStarterIsland(42);
}

function saveWorldDebounced(world: ChunkedWorld): void {
  try {
    localStorage.setItem(LOCAL_SAVE_KEY, JSON.stringify(world.toJSON()));
  } catch {
    // Ignore storage quota errors in private browsing
  }
}

function bootstrap(): void {
  const canvas = document.getElementById('island-canvas') as HTMLCanvasElement;
  const hudRoot = document.getElementById('hud-root') as HTMLElement;

  let world = loadOrCreateWorld();
  const history = new CommandHistory(30);
  const audio = new CozyAudioEngine();
  const sceneManager = new SceneManager(canvas);
  sceneManager.syncWorld(world);

  let saveTimer: number | null = null;
  const scheduleSaveAndSyncUi = () => {
    hud.syncHistoryState(history.canUndo(), history.canRedo());
    if (saveTimer !== null) window.clearTimeout(saveTimer);
    saveTimer = window.setTimeout(() => saveWorldDebounced(world), 350);
  };

  const gestures = new GestureController({
    canvas,
    world,
    sceneManager,
    history,
    audio,
    onWorldChanged: scheduleSaveAndSyncUi,
  });

  let islandSeed = 42;
  const hud = new HudController(hudRoot, {
    onSelectTool: (tool) => {
      gestures.activeTool = tool;
      if (tool === 'camera') {
        sceneManager.setBrushCursor(null, null, world, gestures.brushRadius);
      }
    },
    onSelectRadius: (radius) => {
      gestures.brushRadius = radius;
    },
    onUndo: () => {
      if (history.undo(world)) {
        sceneManager.syncWorld(world);
        audio.playSculptNote(5, 'smooth');
        scheduleSaveAndSyncUi();
      }
    },
    onRedo: () => {
      if (history.redo(world)) {
        sceneManager.syncWorld(world);
        audio.playSculptNote(7, 'smooth');
        scheduleSaveAndSyncUi();
      }
    },
    onToggleMute: () => audio.toggleMute(),
    onTimeOfDayChange: (t) => sceneManager.setTimeOfDay(t),
    onResetIsland: () => {
      islandSeed = (islandSeed * 1664525 + 1013904223) >>> 0;
      world = createStarterIsland(islandSeed % 10000);
      history.clear();
      gestures.setWorld(world);
      sceneManager.syncWorld(world);
      audio.playSculptNote(8, 'water');
      scheduleSaveAndSyncUi();
    },
  });

  window.addEventListener('resize', () => sceneManager.handleResize());

  // Keyboard shortcuts for desktop comfort (Ctrl/Cmd+Z, Ctrl/Cmd+Shift+Z)
  window.addEventListener('keydown', (e) => {
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'z') {
      e.preventDefault();
      if (e.shiftKey) {
        if (history.redo(world)) {
          sceneManager.syncWorld(world);
          scheduleSaveAndSyncUi();
        }
      } else if (history.undo(world)) {
        sceneManager.syncWorld(world);
        scheduleSaveAndSyncUi();
      }
    }
  });

  const startTime = performance.now();
  const animate = (now: number) => {
    const elapsedSeconds = (now - startTime) * 0.001;
    sceneManager.renderFrame(elapsedSeconds);
    requestAnimationFrame(animate);
  };
  requestAnimationFrame(animate);
}

bootstrap();
