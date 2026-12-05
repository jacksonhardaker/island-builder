import * as THREE from 'three';
import { CozyAudioEngine } from '../audio/CozyAudioEngine';
import { DEFAULT_MATERIAL_PACK_ID, MaterialPackId } from '../core/packs/MaterialPackCatalog';
import { CommandHistory, StrokeRecorder } from '../core/tools/CommandHistory';
import {
  canPlacePrefabAt,
  deletePlacedEntityCommand,
  movePlacedEntityCommand,
  placePrefabCommand,
  rotatePlacedEntityCommand,
} from '../core/tools/PlacementController';
import { SculptToolId, TerrainBrushSession } from '../core/tools/TerrainSculptor';
import { ChunkedWorld } from '../core/world/ChunkedWorld';
import { PlacedEntity } from '../core/world/types';
import { getPrefabMetadata } from '../render/prefabs/PrefabCatalog';
import { SceneManager } from '../render/SceneManager';

export type ViewportControlMode = 'orbit' | 'pan' | 'zoom';

interface ActivePointer {
  id: number;
  x: number;
  y: number;
}

interface PendingPlacementState {
  prefabId: string;
  wx: number;
  wz: number;
  isFlora: boolean;
  worldAnchor: THREE.Vector3;
  activeQuarterTurns: 0 | 1 | 2 | 3;
  holdActive: boolean;
}

const HOLD_ROTATE_DELAY_MS = 220;

export class GestureController {
  private readonly canvas: HTMLCanvasElement;
  private world: ChunkedWorld;
  private readonly sceneManager: SceneManager;
  private readonly history: CommandHistory;
  private readonly audio: CozyAudioEngine;
  private readonly onWorldChanged: () => void;

  public archipelagoMode = false;
  public mode: 'viewport' | 'brush' | 'place_prefab' | 'select' = 'viewport';
  public viewportMode: ViewportControlMode = 'orbit';
  public activeTool: SculptToolId = 'raise';
  public activePrefabId: string | null = null;
  public placementRotation: 0 | 1 | 2 | 3 = 0;
  public activeMaterialPackId: MaterialPackId = DEFAULT_MATERIAL_PACK_ID;
  public brushRadius = 6;
  public onSelectArchipelagoIsland?: (slotId: string) => void;
  public onHoverArchipelagoIsland?: (slotId: string | null) => void;
  public onSelectionChanged?: (entity: PlacedEntity | null) => void;

  private pointers = new Map<number, ActivePointer>();
  private activeBrushSession: TerrainBrushSession | null = null;
  private activeFloraScatterRecorder: StrokeRecorder | null = null;
  private pendingPlacement: PendingPlacementState | null = null;
  private holdRotateTimer: number | null = null;
  private pendingSelectTap = false;
  private selectedEntity: PlacedEntity | null = null;
  private brushStartTimeMs = 0;
  private downPos = { x: 0, y: 0 };
  private draggedFar = false;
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

    this.sceneManager.onGizmoMove = (dx, dz) => this.nudgeSelectedEntity(dx, dz);
    this.sceneManager.onGizmoRotate = () => this.rotateSelectedEntity();
    this.sceneManager.onGizmoDelete = () => this.deleteSelectedEntity();

    this.bindEvents();
  }

  public setWorld(newWorld: ChunkedWorld): void {
    this.world = newWorld;
    this.activeBrushSession = null;
    this.activeFloraScatterRecorder = null;
    this.cancelPendingPlacement();
    this.selectEntity(null);
    this.sceneManager.clearPlacementPreview();
    this.sceneManager.setBrushCursor(null, null, this.world, this.brushRadius);
  }

  public selectEntity(entity: PlacedEntity | null): void {
    this.selectedEntity = entity ? { ...entity } : null;
    this.sceneManager.setSelectedEntity(this.selectedEntity, this.world);
    this.onSelectionChanged?.(this.selectedEntity);
  }

  public getSelectedEntity(): PlacedEntity | null {
    return this.selectedEntity;
  }

  public reconcileSelectionAfterWorldChange(): void {
    if (!this.selectedEntity) return;
    const match = this.world.getAllEntities().find((e) => e.id === this.selectedEntity!.id) ?? null;
    this.selectEntity(match);
  }

  public nudgeSelectedEntity(dx: number, dz: number): boolean {
    if (!this.selectedEntity) return false;
    const result = movePlacedEntityCommand(this.world, this.selectedEntity, dx, dz);
    if (!result) {
      this.audio.playSculptNote(10, 'smooth');
      return false;
    }
    this.history.push(result.command);
    this.sceneManager.syncWorld(this.world);
    this.selectEntity(result.movedEntity);
    this.audio.playSculptNote(24, 'land');
    this.onWorldChanged();
    return true;
  }

  public rotateSelectedEntity(): boolean {
    if (!this.selectedEntity) return false;
    const result = rotatePlacedEntityCommand(this.world, this.selectedEntity, 1);
    if (!result) return false;
    this.history.push(result.command);
    this.sceneManager.syncWorld(this.world);
    this.selectEntity(result.updatedEntity);
    this.audio.playSculptNote(28, 'smooth');
    this.onWorldChanged();
    return true;
  }

  public deleteSelectedEntity(): boolean {
    if (!this.selectedEntity) return false;
    const cmd = deletePlacedEntityCommand(this.world, this.selectedEntity);
    if (!cmd) return false;
    this.history.push(cmd);
    this.sceneManager.syncWorld(this.world);
    this.selectEntity(null);
    this.audio.playSculptNote(16, 'smooth');
    this.onWorldChanged();
    return true;
  }

  private cancelPendingPlacement(): void {
    if (this.holdRotateTimer !== null) {
      window.clearTimeout(this.holdRotateTimer);
      this.holdRotateTimer = null;
    }
    this.pendingPlacement = null;
    this.sceneManager.setHoldRotateOverlay(null);
  }

  public rotatePlacementClockwise(): 0 | 1 | 2 | 3 {
    if (this.mode === 'select' && this.selectedEntity) {
      this.rotateSelectedEntity();
      return this.selectedEntity.rotationQuarterTurns;
    }
    this.placementRotation = ((this.placementRotation + 1) % 4) as 0 | 1 | 2 | 3;
    if (this.mode === 'place_prefab' && this.activePrefabId && this.lastHoveredCell) {
      this.sceneManager.setPlacementPreview(
        this.activePrefabId,
        this.lastHoveredCell.wx,
        this.lastHoveredCell.wz,
        this.placementRotation,
        this.world,
        this.activeMaterialPackId
      );
    }
    return this.placementRotation;
  }

  public setActiveMaterialPack(packId: MaterialPackId): void {
    this.activeMaterialPackId = packId;
    if (this.mode === 'place_prefab' && this.activePrefabId && this.lastHoveredCell) {
      this.sceneManager.setPlacementPreview(
        this.activePrefabId,
        this.lastHoveredCell.wx,
        this.lastHoveredCell.wz,
        this.placementRotation,
        this.world,
        this.activeMaterialPackId
      );
    }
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
        this.pendingSelectTap = false;
        this.cancelPendingPlacement();
        this.suppressSingleUntilAllUp = false;

        if (e.shiftKey || e.button === 1) {
          this.singlePanMode = true;
          this.singleOrbitMode = false;
          this.singleZoomMode = false;
          this.sceneManager.setBrushCursor(null, null, this.world, this.brushRadius);
          this.sceneManager.clearPlacementPreview();
          return;
        }

        if (e.button === 2) {
          this.singleOrbitMode = true;
          this.singlePanMode = false;
          this.singleZoomMode = false;
          this.sceneManager.setBrushCursor(null, null, this.world, this.brushRadius);
          this.sceneManager.clearPlacementPreview();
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

        if (this.mode === 'select') {
          this.pendingSelectTap = true;
          this.singleOrbitMode = false;
          this.singlePanMode = false;
          this.singleZoomMode = false;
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

        if (this.mode === 'place_prefab' && this.activePrefabId && activeMeta) {
          const anchor = this.sceneManager.getPlacementWorldPos(this.world, this.activePrefabId, picked.wx, picked.wz);
          this.sceneManager.setPlacementPreview(
            this.activePrefabId,
            picked.wx,
            picked.wz,
            this.placementRotation,
            this.world,
            this.activeMaterialPackId
          );
          if (anchor) {
            const state: PendingPlacementState = {
              prefabId: this.activePrefabId,
              wx: picked.wx,
              wz: picked.wz,
              isFlora: activeMeta.category === 'flora',
              worldAnchor: anchor,
              activeQuarterTurns: this.placementRotation,
              holdActive: false,
            };
            this.pendingPlacement = state;
            this.holdRotateTimer = window.setTimeout(() => {
              this.holdRotateTimer = null;
              if (this.pendingPlacement === state && this.pointers.size === 1 && !this.draggedFar) {
                state.holdActive = true;
                this.sceneManager.setHoldRotateOverlay(state.worldAnchor, state.activeQuarterTurns);
                this.audio.playSculptNote(24, 'smooth');
              }
            }, HOLD_ROTATE_DELAY_MS);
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
        this.pendingSelectTap = false;
        this.cancelPendingPlacement();
        this.suppressSingleUntilAllUp = true;
        this.cancelOrCommitActiveStrokeOnPinch();
        this.singleOrbitMode = false;
        this.singlePanMode = false;
        this.singleZoomMode = false;
        this.sceneManager.setBrushCursor(null, null, this.world, this.brushRadius);
        this.sceneManager.clearPlacementPreview();
        this.captureTwoFingerBaseline();
      } else if (this.pointers.size >= 3) {
        this.pendingSelectTap = false;
        this.cancelPendingPlacement();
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
        this.sceneManager.setHoveredArchipelagoIsland(hitId);
        this.onHoverArchipelagoIsland?.(hitId);
        return;
      }

      if (this.mode === 'select') {
        const ndc = this.toNdc(clientX, clientY);
        const hitEnt = this.sceneManager.pickPlacedEntityAtNdc(ndc.x, ndc.y);
        this.canvas.style.cursor = hitEnt ? 'pointer' : 'default';
        this.sceneManager.clearPlacementPreview();
        this.sceneManager.setBrushCursorWorld(null, null, this.world, this.brushRadius);
        return;
      }

      this.canvas.style.cursor = 'default';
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
          this.world,
          this.activeMaterialPackId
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
        if (this.archipelagoMode) {
          this.sceneManager.setHoveredArchipelagoIsland(null);
          this.onHoverArchipelagoIsland?.(null);
        }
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

        if (this.pendingPlacement?.holdActive) {
          if (Math.hypot(p.x - this.downPos.x, p.y - this.downPos.y) >= 16) {
            const nextQ = this.sceneManager.getBestQuarterTurnTowardScreenPoint(
              this.pendingPlacement.worldAnchor,
              p.x,
              p.y
            );
            if (nextQ !== this.pendingPlacement.activeQuarterTurns) {
              this.pendingPlacement.activeQuarterTurns = nextQ;
              this.sceneManager.setPlacementPreview(
                this.pendingPlacement.prefabId,
                this.pendingPlacement.wx,
                this.pendingPlacement.wz,
                nextQ,
                this.world,
                this.activeMaterialPackId
              );
              this.sceneManager.setHoldRotateOverlay(this.pendingPlacement.worldAnchor, nextQ);
              this.audio.playSculptNote(20 + nextQ * 3, 'smooth');
            }
          }
          return;
        }

        if (Math.hypot(p.x - this.downPos.x, p.y - this.downPos.y) > 9) {
          this.draggedFar = true;
          if (this.pendingSelectTap) {
            this.pendingSelectTap = false;
            this.singleOrbitMode = true;
          }
          if (this.pendingPlacement && !this.pendingPlacement.holdActive) {
            const pp = this.pendingPlacement;
            this.cancelPendingPlacement();
            if (pp.isFlora) {
              // Fast drag in flora mode scatters trees/flowers using the current default rotation!
              this.brushStartTimeMs = performance.now();
              this.activeFloraScatterRecorder = new StrokeRecorder(this.world, `scatter_${pp.prefabId}`);
              this.tryScatterFloraAt(pp.wx, pp.wz);
            } else {
              this.singleOrbitMode = true;
              this.sceneManager.clearPlacementPreview();
            }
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
        if (this.pendingSelectTap && !this.draggedFar && e.type === 'pointerup' && this.mode === 'select') {
          const ndc = this.toNdc(e.clientX, e.clientY);
          const hit = this.sceneManager.pickPlacedEntityAtNdc(ndc.x, ndc.y);
          if (hit && this.selectedEntity && hit.id === this.selectedEntity.id) {
            // Clicking the already-selected element deselects it
            this.selectEntity(null);
            this.audio.playSculptNote(18, 'smooth');
          } else if (hit) {
            this.selectEntity(hit);
            this.audio.playSculptNote(26, 'smooth');
          } else {
            this.selectEntity(null);
          }
        }
        this.pendingSelectTap = false;

        if (this.pendingPlacement && e.type === 'pointerup') {
          const pp = this.pendingPlacement;
          this.cancelPendingPlacement();
          // Save the final chosen rotation as the new default rotation for subsequent placements!
          this.placementRotation = pp.activeQuarterTurns;
          const cmd = placePrefabCommand(
            this.world,
            pp.prefabId,
            pp.wx,
            pp.wz,
            this.placementRotation,
            this.activeMaterialPackId,
            this.sceneManager.getActiveSeason()
          );
          if (cmd) {
            this.history.push(cmd);
            this.sceneManager.syncWorld(this.world);
            const meta = getPrefabMetadata(pp.prefabId);
            this.audio.playPlacePropNote(meta?.surfaceRule === 'water_only');
            this.onWorldChanged();
          }
        } else {
          this.cancelPendingPlacement();
        }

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
    const scaleSeed = (((wx * 73856093) ^ (wz * 19349663)) >>> 0) / 4294967295;
    this.world.setEntityAt({
      id: `flora_${Date.now()}_${wx}_${wz}`,
      prefabId: meta.id,
      wx,
      wz,
      rotationQuarterTurns: this.placementRotation,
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
