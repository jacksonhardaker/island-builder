import * as THREE from 'three';
import { CozyAudioEngine } from '../audio/CozyAudioEngine';
import { CommandHistory, StrokeRecorder } from '../core/tools/CommandHistory';
import { canPlacePrefabAt, placePrefabCommand } from '../core/tools/PlacementController';
import { SculptToolId, TerrainBrushSession } from '../core/tools/TerrainSculptor';
import { ChunkedWorld } from '../core/world/ChunkedWorld';
import { getPrefabMetadata } from '../render/prefabs/PrefabCatalog';
import { SceneManager } from '../render/SceneManager';

export type ViewportControlMode = 'orbit' | 'pan' | 'zoom';

interface ActivePointer {
  id: number;
  x: number;
  y: number;
}

export class GestureController {
  private readonly canvas: HTMLCanvasElement;
  private world: ChunkedWorld;
  private readonly sceneManager: SceneManager;
  private readonly history: CommandHistory;
  private readonly audio: CozyAudioEngine;
  private readonly onWorldChanged: () => void;

  public archipelagoMode = false;
  public mode: 'viewport' | 'brush' | 'place_prefab' = 'viewport';
  public viewportMode: ViewportControlMode = 'orbit';
  public activeTool: SculptToolId = 'raise';
  public activePrefabId: string | null = null;
  public placementRotation: 0 | 1 | 2 | 3 = 0;
  public brushRadius = 6;
  public onSelectArchipelagoIsland?: (slotId: string) => void;

  private pointers = new Map<number, ActivePointer>();
  private activeBrushSession: TerrainBrushSession | null = null;
  private activeFloraScatterRecorder: StrokeRecorder | null = null;
  private brushStartTimeMs = 0;
  private downPos = { x: 0, y: 0 };
  private draggedFar = false;
  private pendingBuildingTap = false;
  private singleOrbitMode = false;
  private singlePanMode = false;
  private singleZoomMode = false;
  private suppressSingleUntilAllUp = false;
  private lastSinglePos = { x: 0, y: 0 };
  private lastHoveredCell: { wx: number; wz: number } | null = null;

  private lastPinchDist = 0;
  private lastMidpoint = { x: 0, y: 0 };
  private lastThreeFingerMidpoint = { x: 0, y: 0 };

  constructor(params: {
    canvas: HTMLCanvasElement;
    world: ChunkedWorld;
    sceneManager: SceneManager;
    history: CommandHistory;
    audio: CozyAudioEngine;
    onWorldChanged: () => void;
  }) {
    this.canvas = params.canvas;
    this.world = params.world;
    this.sceneManager = params.sceneManager;
    this.history = params.history;
    this.audio = params.audio;
    this.onWorldChanged = params.onWorldChanged;

    this.bindEvents();
  }

  public setWorld(newWorld: ChunkedWorld): void {
    this.world = newWorld;
    this.activeBrushSession = null;
    this.activeFloraScatterRecorder = null;
    this.sceneManager.clearPlacementPreview();
    this.sceneManager.setBrushCursor(null, null, this.world, this.brushRadius);
  }

  public rotatePlacementClockwise(): 0 | 1 | 2 | 3 {
    this.placementRotation = ((this.placementRotation + 1) % 4) as 0 | 1 | 2 | 3;
    if (this.mode === 'place_prefab' && this.activePrefabId && this.lastHoveredCell) {
      this.sceneManager.setPlacementPreview(
        this.activePrefabId,
        this.lastHoveredCell.wx,
        this.lastHoveredCell.wz,
        this.placementRotation,
        this.world
      );
    }
    return this.placementRotation;
  }

  private toNdc(clientX: number, clientY: number): { x: number; y: number } {
    const rect = this.canvas.getBoundingClientRect();
    return {
      x: ((clientX - rect.left) / Math.max(1, rect.width)) * 2 - 1,
      y: -(((clientY - rect.top) / Math.max(1, rect.height)) * 2 - 1),
    };
  }

  private bindEvents(): void {
    this.canvas.addEventListener('contextmenu', (e) => e.preventDefault());

    this.canvas.addEventListener('pointerdown', (e) => {
      this.audio.unlockAndStart();
      this.canvas.setPointerCapture(e.pointerId);
      this.pointers.set(e.pointerId, { id: e.pointerId, x: e.clientX, y: e.clientY });

      if (this.archipelagoMode) {
        if (this.pointers.size === 1) {
          this.downPos = { x: e.clientX, y: e.clientY };
          this.draggedFar = false;
        } else {
          this.draggedFar = true;
        }
        return;
      }

      this.sceneManager.cancelCameraTween();

      if (this.pointers.size === 1) {
        this.downPos = { x: e.clientX, y: e.clientY };
        this.lastSinglePos = { x: e.clientX, y: e.clientY };
        this.draggedFar = false;
        this.pendingBuildingTap = false;
        this.suppressSingleUntilAllUp = false;

        const isRightOrMiddle = e.button === 2 || e.button === 1;
        const isShiftOrbit = e.shiftKey;

        if (e.button === 1 || (isRightOrMiddle && e.shiftKey)) {
          this.singlePanMode = true;
          this.singleOrbitMode = false;
          this.singleZoomMode = false;
          return;
        }

        if (isRightOrMiddle || isShiftOrbit) {
          this.singleOrbitMode = true;
          this.singlePanMode = false;
          this.singleZoomMode = false;
          this.sceneManager.setBrushCursor(null, null, this.world, this.brushRadius);
          return;
        }

        if (this.mode === 'viewport') {
          this.singleOrbitMode = this.viewportMode === 'orbit';
          this.singlePanMode = this.viewportMode === 'pan';
          this.singleZoomMode = this.viewportMode === 'zoom';
          this.sceneManager.setBrushCursor(null, null, this.world, this.brushRadius);
          this.sceneManager.clearPlacementPreview();
          return;
        }

        const ndc = this.toNdc(e.clientX, e.clientY);
        const activeMeta =
          this.mode === 'place_prefab' && this.activePrefabId ? getPrefabMetadata(this.activePrefabId) : undefined;
        const includeModularTops = Boolean(activeMeta?.isModularTimber) || (this.mode === 'brush' && this.activeTool === 'erase_prop');
        const picked = this.sceneManager.pickWorldCell(ndc.x, ndc.y, this.world, includeModularTops);
        if (!picked) {
          this.singleOrbitMode = true;
          this.singlePanMode = false;
          this.singleZoomMode = false;
          return;
        }

        if (this.mode === 'place_prefab' && this.activePrefabId) {
          const meta = getPrefabMetadata(this.activePrefabId);
          if (meta?.category === 'flora') {
            // Dragging flora scatters spaced trees/flowers smoothly in one undoable stroke!
            this.brushStartTimeMs = performance.now();
            this.activeFloraScatterRecorder = new StrokeRecorder(this.world, `scatter_${meta.id}`);
            this.tryScatterFloraAt(picked.wx, picked.wz);
          } else {
            // Buildings & watercraft: tap places cleanly; dragging orbits camera so you never stamp buildings by accident!
            this.pendingBuildingTap = true;
            this.sceneManager.setPlacementPreview(
              this.activePrefabId,
              picked.wx,
              picked.wz,
              this.placementRotation,
              this.world
            );
          }
          return;
        }

        this.singleOrbitMode = false;
        this.singlePanMode = false;
        this.singleZoomMode = false;
        this.brushStartTimeMs = performance.now();
        this.activeBrushSession = new TerrainBrushSession(this.world, {
          tool: this.activeTool,
          radius: this.brushRadius,
        });
        this.applyBrushAtPoint(e.clientX, e.clientY, true);
      } else if (this.pointers.size === 2) {
        this.pendingBuildingTap = false;
        this.suppressSingleUntilAllUp = true;
        this.cancelOrCommitActiveStrokeOnPinch();
        this.singleOrbitMode = false;
        this.singlePanMode = false;
        this.singleZoomMode = false;
        this.sceneManager.setBrushCursor(null, null, this.world, this.brushRadius);
        this.sceneManager.clearPlacementPreview();
        this.captureTwoFingerBaseline();
      } else if (this.pointers.size >= 3) {
        this.pendingBuildingTap = false;
        this.suppressSingleUntilAllUp = true;
        this.cancelOrCommitActiveStrokeOnPinch();
        this.singleOrbitMode = false;
        this.singlePanMode = false;
        this.singleZoomMode = false;
        this.sceneManager.setBrushCursor(null, null, this.world, this.brushRadius);
        this.sceneManager.clearPlacementPreview();
        this.captureThreeFingerBaseline();
      }
    });

    let lastHoverX = -99999;
    let lastHoverY = -99999;
    let lastHoverMode = '';
    let lastHoverTool = '';

    const handleMouseHover = (clientX: number, clientY: number) => {
      if (
        clientX === lastHoverX &&
        clientY === lastHoverY &&
        this.mode === lastHoverMode &&
        this.activeTool === lastHoverTool
      ) {
        return;
      }
      lastHoverX = clientX;
      lastHoverY = clientY;
      lastHoverMode = this.mode;
      lastHoverTool = this.activeTool;

      if (this.archipelagoMode) {
        const ndc = this.toNdc(clientX, clientY);
        const hitId = this.sceneManager.pickArchipelagoIslandAtNdc(ndc.x, ndc.y);
        this.canvas.style.cursor = hitId ? 'pointer' : 'default';
        return;
      }

      const ndc = this.toNdc(clientX, clientY);
      const activeMeta =
        this.mode === 'place_prefab' && this.activePrefabId ? getPrefabMetadata(this.activePrefabId) : undefined;
      const includeModularTops =
        Boolean(activeMeta?.isModularTimber) || (this.mode === 'brush' && this.activeTool === 'erase_prop');
      const hit = this.sceneManager.pickWorldPoint(ndc.x, ndc.y, this.world, includeModularTops);
      this.lastHoveredCell = hit ? { wx: hit.wx, wz: hit.wz } : null;

      if (this.mode === 'place_prefab' && this.activePrefabId) {
        this.sceneManager.setPlacementPreview(
          this.activePrefabId,
          hit ? hit.wx : null,
          hit ? hit.wz : null,
          this.placementRotation,
          this.world
        );
      } else if (this.mode === 'brush') {
        this.sceneManager.setBrushCursorWorld(
          hit ? hit.worldX : null,
          hit ? hit.worldZ : null,
          this.world,
          this.brushRadius,
          hit ? hit.worldY : undefined
        );
      } else {
        this.sceneManager.setBrushCursorWorld(null, null, this.world, this.brushRadius);
      }
    };

    if (typeof window !== 'undefined' && 'onpointerrawupdate' in window) {
      this.canvas.addEventListener('pointerrawupdate', ((e: PointerEvent) => {
        if (this.pointers.size === 0 && e.pointerType === 'mouse') {
          handleMouseHover(e.clientX, e.clientY);
        }
      }) as EventListener);
    }

    this.canvas.addEventListener('pointerleave', (e) => {
      if (this.pointers.size === 0 && e.pointerType === 'mouse') {
        lastHoverX = -99999;
        lastHoverY = -99999;
        this.sceneManager.setBrushCursorWorld(null, null, this.world, this.brushRadius);
        this.sceneManager.clearPlacementPreview();
      }
    });

    this.canvas.addEventListener('pointermove', (e) => {
      if (this.pointers.has(e.pointerId)) {
        this.pointers.set(e.pointerId, { id: e.pointerId, x: e.clientX, y: e.clientY });
      }

      if (this.archipelagoMode) {
        if (this.pointers.size === 1) {
          const p = Array.from(this.pointers.values())[0];
          if (Math.hypot(p.x - this.downPos.x, p.y - this.downPos.y) > 12) {
            this.draggedFar = true;
          }
        } else if (this.pointers.size === 0 && e.pointerType === 'mouse') {
          handleMouseHover(e.clientX, e.clientY);
        }
        return;
      }

      if (this.pointers.size === 0) {
        if (e.pointerType === 'mouse') {
          handleMouseHover(e.clientX, e.clientY);
        }
        return;
      }

      if (this.pointers.size === 1) {
        if (this.suppressSingleUntilAllUp) {
          return;
        }
        const p = Array.from(this.pointers.values())[0];
        const dx = p.x - this.lastSinglePos.x;
        const dy = p.y - this.lastSinglePos.y;
        this.lastSinglePos = { x: p.x, y: p.y };

        if (Math.hypot(p.x - this.downPos.x, p.y - this.downPos.y) > 9) {
          this.draggedFar = true;
          if (this.pendingBuildingTap) {
            this.pendingBuildingTap = false;
            this.singleOrbitMode = true;
            this.sceneManager.clearPlacementPreview();
          }
        }

        if (this.singleOrbitMode) {
          this.sceneManager.cameraAzimuth -= dx * 0.0075;
          this.sceneManager.cameraPolar -= dy * 0.0065;
          this.sceneManager.updateCameraTransform();
        } else if (this.singlePanMode) {
          this.panCameraByScreenDelta(dx, dy);
        } else if (this.singleZoomMode) {
          this.sceneManager.cameraDistance *= Math.exp(dy * 0.006);
          this.sceneManager.updateCameraTransform();
        } else if (this.activeFloraScatterRecorder) {
          const ndc = this.toNdc(p.x, p.y);
          const picked = this.sceneManager.pickWorldCell(ndc.x, ndc.y, this.world);
          if (picked) this.tryScatterFloraAt(picked.wx, picked.wz);
        } else if (this.activeBrushSession) {
          this.applyBrushAtPoint(p.x, p.y, false);
        }
      } else if (this.pointers.size === 2) {
        this.handleTwoFingerMove();
      } else if (this.pointers.size >= 3) {
        this.handleThreeFingerMove();
      }
    });

    const handleUpOrCancel = (e: PointerEvent) => {
      this.pointers.delete(e.pointerId);

      if (this.archipelagoMode) {
        if (this.pointers.size === 0 && e.type === 'pointerup' && !this.draggedFar) {
          const ndc = this.toNdc(e.clientX, e.clientY);
          const hitSlotId = this.sceneManager.pickArchipelagoIslandAtNdc(ndc.x, ndc.y);
          if (hitSlotId && this.onSelectArchipelagoIsland) {
            this.canvas.style.cursor = 'default';
            this.onSelectArchipelagoIsland(hitSlotId);
          }
        }
        return;
      }

      if (this.pointers.size === 0) {
        if (this.pendingBuildingTap && !this.draggedFar && this.mode === 'place_prefab' && this.activePrefabId) {
          const ndc = this.toNdc(e.clientX, e.clientY);
          const meta = getPrefabMetadata(this.activePrefabId);
          const picked = this.sceneManager.pickWorldCell(ndc.x, ndc.y, this.world, Boolean(meta?.isModularTimber));
          if (picked) {
            const cmd = placePrefabCommand(
              this.world,
              this.activePrefabId,
              picked.wx,
              picked.wz,
              this.placementRotation
            );
            if (cmd) {
              this.history.push(cmd);
              this.sceneManager.syncWorld(this.world);
              const meta = getPrefabMetadata(this.activePrefabId);
              this.audio.playPlacePropNote(meta?.surfaceRule === 'water_only');
              this.onWorldChanged();
            }
          }
        }
        this.pendingBuildingTap = false;

        if (this.activeFloraScatterRecorder) {
          const cmd = this.activeFloraScatterRecorder.finalize();
          this.history.push(cmd);
          this.activeFloraScatterRecorder = null;
          if (cmd) this.onWorldChanged();
        }

        if (this.activeBrushSession) {
          this.sceneManager.syncWorld(this.world);
          const cmd = this.activeBrushSession.recorder.finalize();
          this.history.push(cmd);
          this.activeBrushSession = null;
          if (cmd) this.onWorldChanged();
        }

        this.singleOrbitMode = false;
        this.singlePanMode = false;
        this.singleZoomMode = false;
        this.suppressSingleUntilAllUp = false;
        if (e.pointerType !== 'mouse') {
          this.sceneManager.setBrushCursor(null, null, this.world, this.brushRadius);
          this.sceneManager.clearPlacementPreview();
        }
      } else if (this.pointers.size === 2) {
        this.captureTwoFingerBaseline();
      } else if (this.pointers.size === 1) {
        const rem = Array.from(this.pointers.values())[0];
        this.lastSinglePos = { x: rem.x, y: rem.y };
        if (this.mode === 'viewport') {
          this.singleOrbitMode = this.viewportMode === 'orbit';
          this.singlePanMode = this.viewportMode === 'pan';
          this.singleZoomMode = this.viewportMode === 'zoom';
        }
      }
    };

    this.canvas.addEventListener('pointerup', handleUpOrCancel);
    this.canvas.addEventListener('pointercancel', handleUpOrCancel);

    this.canvas.addEventListener(
      'wheel',
      (e) => {
        e.preventDefault();
        if (this.archipelagoMode) return;
        this.sceneManager.cancelCameraTween();
        // Touchpad two-finger scroll up/down or trackpad pinch zooms smoothly
        const zoomScale = e.ctrlKey ? 0.01 : 0.003;
        this.sceneManager.cameraDistance *= Math.exp(e.deltaY * zoomScale);
        this.sceneManager.updateCameraTransform();
      },
      { passive: false }
    );
  }

  private tryScatterFloraAt(wx: number, wz: number): void {
    if (!this.activeFloraScatterRecorder || !this.activePrefabId) return;
    const meta = getPrefabMetadata(this.activePrefabId);
    if (!meta || !canPlacePrefabAt(this.world, meta, wx, wz)) return;

    this.activeFloraScatterRecorder.recordEntityBefore(wx, wz);
    const rot = (((wx * 31 + wz * 17) & 3) as 0 | 1 | 2 | 3);
    const scaleSeed = (((wx * 73856093) ^ (wz * 19349663)) >>> 0) / 4294967295;
    this.world.setEntityAt({
      id: `flora_${Date.now()}_${wx}_${wz}`,
      prefabId: meta.id,
      wx,
      wz,
      rotationQuarterTurns: rot,
      scaleSeed,
    });
    this.sceneManager.syncWorld(this.world);
    this.audio.playPlacePropNote(meta.surfaceRule === 'water_only');
  }

  private cancelOrCommitActiveStrokeOnPinch(): void {
    const rollbackIfAccidental = (recorder: StrokeRecorder) => {
      const cmd = recorder.finalize();
      if (cmd && performance.now() - this.brushStartTimeMs < 130) {
        for (let i = cmd.entityDeltas.length - 1; i >= 0; i--) {
          const ed = cmd.entityDeltas[i];
          if (ed.before) this.world.setEntityAt(ed.before);
          else this.world.removeEntityAt(ed.wx, ed.wz, ed.stackLevel);
        }
        for (let i = cmd.deltas.length - 1; i >= 0; i--) {
          const d = cmd.deltas[i];
          this.world.setCell(d.wx, d.wz, d.before);
        }
      } else if (cmd) {
        this.history.push(cmd);
      }
      this.sceneManager.syncWorld(this.world);
      this.onWorldChanged();
    };

    if (this.activeBrushSession) {
      rollbackIfAccidental(this.activeBrushSession.recorder);
      this.activeBrushSession = null;
    }
    if (this.activeFloraScatterRecorder) {
      rollbackIfAccidental(this.activeFloraScatterRecorder);
      this.activeFloraScatterRecorder = null;
    }
  }

  private applyBrushAtPoint(clientX: number, clientY: number, forceStamp = false): void {
    if (!this.activeBrushSession) return;
    const ndc = this.toNdc(clientX, clientY);
    const hit = this.sceneManager.pickWorldPoint(
      ndc.x,
      ndc.y,
      this.world,
      this.activeTool === 'erase_prop'
    );
    if (!hit) return;

    // Update GPU-composited cursor immediately so it stays 1:1 with the hardware mouse pointer
    this.sceneManager.setBrushCursorWorld(hit.worldX, hit.worldZ, this.world, this.brushRadius, hit.worldY);

    // Apply grid edit at the cell calculated from the smooth circle's continuous world center
    const changed = this.activeBrushSession.applyAt(hit.wx, hit.wz, forceStamp);
    if (changed) {
      if (forceStamp) {
        this.sceneManager.syncWorld(this.world, {
          interactiveStroke: true,
          paintOnly:
            this.activeTool === 'paint_grass' ||
            this.activeTool === 'paint_sand' ||
            this.activeTool === 'paint_stone',
        });
      } else {
        // Coalesce heavy mesh/water rebuilds to once per animation frame so high-rate mouse drags never trail!
        const paintOnly =
          this.activeTool === 'paint_grass' ||
          this.activeTool === 'paint_sand' ||
          this.activeTool === 'paint_stone';
        this.sceneManager.scheduleWorldSync(this.world, paintOnly);
      }
      const h = this.world.getHeight(hit.wx, hit.wz);
      const soundKind =
        this.activeTool === 'pond' ? 'water' : this.activeTool === 'smooth' ? 'smooth' : 'land';
      this.audio.playSculptNote(h, soundKind);
    }
  }

  private captureTwoFingerBaseline(): void {
    const pts = Array.from(this.pointers.values());
    if (pts.length < 2) return;
    const [a, b] = pts;
    this.lastPinchDist = Math.hypot(b.x - a.x, b.y - a.y);
    this.lastMidpoint = { x: (a.x + b.x) * 0.5, y: (a.y + b.y) * 0.5 };
  }

  private captureThreeFingerBaseline(): void {
    const pts = Array.from(this.pointers.values());
    if (pts.length < 3) return;
    const sx = (pts[0].x + pts[1].x + pts[2].x) / 3;
    const sy = (pts[0].y + pts[1].y + pts[2].y) / 3;
    this.lastThreeFingerMidpoint = { x: sx, y: sy };
  }

  private handleTwoFingerMove(): void {
    const pts = Array.from(this.pointers.values());
    if (pts.length < 2) return;
    const [a, b] = pts;

    const dist = Math.hypot(b.x - a.x, b.y - a.y);
    const mid = { x: (a.x + b.x) * 0.5, y: (a.y + b.y) * 0.5 };

    // 2-finger pinch = zoom
    if (this.lastPinchDist > 8) {
      const zoomRatio = this.lastPinchDist / Math.max(8, dist);
      this.sceneManager.cameraDistance *= zoomRatio;
    }

    // 2-finger push and move = orbit
    const moveDx = mid.x - this.lastMidpoint.x;
    const moveDy = mid.y - this.lastMidpoint.y;
    this.sceneManager.cameraAzimuth -= moveDx * 0.0075;
    this.sceneManager.cameraPolar -= moveDy * 0.0065;

    this.sceneManager.updateCameraTransform();

    this.lastPinchDist = dist;
    this.lastMidpoint = mid;
  }

  private handleThreeFingerMove(): void {
    const pts = Array.from(this.pointers.values());
    if (pts.length < 3) return;
    const mid = {
      x: (pts[0].x + pts[1].x + pts[2].x) / 3,
      y: (pts[0].y + pts[1].y + pts[2].y) / 3,
    };
    const panDx = mid.x - this.lastThreeFingerMidpoint.x;
    const panDy = mid.y - this.lastThreeFingerMidpoint.y;
    this.panCameraByScreenDelta(panDx, panDy);
    this.lastThreeFingerMidpoint = mid;
  }

  private panCameraByScreenDelta(dx: number, dy: number): void {
    const fovRad = THREE.MathUtils.degToRad(this.sceneManager.camera.fov);
    const visibleWorldHeight = 2 * this.sceneManager.cameraDistance * Math.tan(fovRad * 0.5);
    const worldPerPixel = visibleWorldHeight / Math.max(1, this.canvas.clientHeight || window.innerHeight);

    const forward = new THREE.Vector3();
    this.sceneManager.camera.getWorldDirection(forward);
    forward.y = 0;
    forward.normalize();

    const right = new THREE.Vector3().crossVectors(forward, new THREE.Vector3(0, 1, 0)).normalize();

    this.sceneManager.cameraTarget.addScaledVector(right, -dx * worldPerPixel);
    this.sceneManager.cameraTarget.addScaledVector(forward, dy * worldPerPixel);
    this.sceneManager.updateCameraTransform();
  }
}
