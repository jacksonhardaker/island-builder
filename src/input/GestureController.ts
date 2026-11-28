import * as THREE from 'three';
import { CozyAudioEngine } from '../audio/CozyAudioEngine';
import { CommandHistory } from '../core/tools/CommandHistory';
import { SculptToolId, TerrainBrushSession } from '../core/tools/TerrainSculptor';
import { ChunkedWorld } from '../core/world/ChunkedWorld';
import { SceneManager } from '../render/SceneManager';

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

  public activeTool: SculptToolId = 'raise';
  public brushRadius = 6; // Medium smooth bell-curve brush (1.5 world units)

  private pointers = new Map<number, ActivePointer>();
  private activeBrushSession: TerrainBrushSession | null = null;
  private brushStartTimeMs = 0;
  private singleOrbitMode = false;
  private singlePanMode = false;
  private lastSinglePos = { x: 0, y: 0 };

  // Two-finger state
  private lastPinchDist = 0;
  private lastMidpoint = { x: 0, y: 0 };
  private lastTwistAngle = 0;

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

      if (this.pointers.size === 1) {
        this.lastSinglePos = { x: e.clientX, y: e.clientY };
        const isRightOrMiddle = e.button === 2 || e.button === 1;
        const isShiftOrbit = e.shiftKey;

        if (e.button === 1 || (isRightOrMiddle && e.shiftKey)) {
          this.singlePanMode = true;
          this.singleOrbitMode = false;
          return;
        }

        if (this.activeTool === 'camera' || isRightOrMiddle || isShiftOrbit) {
          this.singleOrbitMode = true;
          this.singlePanMode = false;
          this.sceneManager.setBrushCursor(null, null, this.world, this.brushRadius);
          return;
        }

        const ndc = this.toNdc(e.clientX, e.clientY);
        const picked = this.sceneManager.pickWorldCell(ndc.x, ndc.y, this.world);
        if (!picked) {
          // Dragging open outer ocean/sky gently orbits camera!
          this.singleOrbitMode = true;
          this.singlePanMode = false;
          return;
        }

        this.singleOrbitMode = false;
        this.singlePanMode = false;
        this.brushStartTimeMs = performance.now();
        this.activeBrushSession = new TerrainBrushSession(this.world, {
          tool: this.activeTool,
          radius: this.brushRadius,
        });
        this.applyBrushAtPoint(e.clientX, e.clientY, true);
      } else if (this.pointers.size === 2) {
        // Second finger touched! Roll back any brief (<120ms) accidental single-finger poke before pinching
        if (this.activeBrushSession) {
          const cmd = this.activeBrushSession.recorder.finalize();
          if (cmd && performance.now() - this.brushStartTimeMs < 130) {
            for (let i = cmd.deltas.length - 1; i >= 0; i--) {
              const d = cmd.deltas[i];
              this.world.setCell(d.wx, d.wz, d.before);
            }
          } else if (cmd) {
            this.history.push(cmd);
          }
          this.activeBrushSession = null;
          this.sceneManager.syncWorld(this.world);
          this.onWorldChanged();
        }
        this.singleOrbitMode = false;
        this.singlePanMode = false;
        this.sceneManager.setBrushCursor(null, null, this.world, this.brushRadius);
        this.captureTwoFingerBaseline();
      }
    });

    this.canvas.addEventListener('pointermove', (e) => {
      if (this.pointers.has(e.pointerId)) {
        this.pointers.set(e.pointerId, { id: e.pointerId, x: e.clientX, y: e.clientY });
      }

      if (this.pointers.size === 0) {
        // Desktop hover preview ring
        if (this.activeTool !== 'camera' && e.pointerType === 'mouse') {
          const ndc = this.toNdc(e.clientX, e.clientY);
          const picked = this.sceneManager.pickWorldCell(ndc.x, ndc.y, this.world);
          this.sceneManager.setBrushCursor(
            picked ? picked.wx : null,
            picked ? picked.wz : null,
            this.world,
            this.brushRadius
          );
        } else {
          this.sceneManager.setBrushCursor(null, null, this.world, this.brushRadius);
        }
        return;
      }

      if (this.pointers.size === 1) {
        const p = Array.from(this.pointers.values())[0];
        const dx = p.x - this.lastSinglePos.x;
        const dy = p.y - this.lastSinglePos.y;
        this.lastSinglePos = { x: p.x, y: p.y };

        if (this.singleOrbitMode) {
          this.sceneManager.cameraAzimuth -= dx * 0.0075;
          this.sceneManager.cameraPolar -= dy * 0.0065;
          this.sceneManager.updateCameraTransform();
        } else if (this.singlePanMode) {
          this.panCameraByScreenDelta(dx, dy);
        } else if (this.activeBrushSession) {
          this.applyBrushAtPoint(p.x, p.y);
        }
      } else if (this.pointers.size >= 2) {
        this.handleTwoFingerMove();
      }
    });

    const handleUpOrCancel = (e: PointerEvent) => {
      this.pointers.delete(e.pointerId);

      if (this.activeBrushSession && this.pointers.size === 0) {
        const cmd = this.activeBrushSession.recorder.finalize();
        this.history.push(cmd);
        this.activeBrushSession = null;
        this.onWorldChanged();
      }

      if (this.pointers.size === 1) {
        const rem = Array.from(this.pointers.values())[0];
        this.lastSinglePos = { x: rem.x, y: rem.y };
        this.singleOrbitMode = true; // Smooth transition after releasing 1 of 2 fingers
      } else if (this.pointers.size === 0) {
        this.singleOrbitMode = false;
        this.singlePanMode = false;
        if (e.pointerType !== 'mouse') {
          this.sceneManager.setBrushCursor(null, null, this.world, this.brushRadius);
        }
      }
    };

    this.canvas.addEventListener('pointerup', handleUpOrCancel);
    this.canvas.addEventListener('pointercancel', handleUpOrCancel);

    this.canvas.addEventListener(
      'wheel',
      (e) => {
        e.preventDefault();
        this.sceneManager.cameraDistance += e.deltaY * 0.022;
        this.sceneManager.updateCameraTransform();
      },
      { passive: false }
    );
  }

  private applyBrushAtPoint(clientX: number, clientY: number, forceStamp = false): void {
    if (!this.activeBrushSession) return;
    const ndc = this.toNdc(clientX, clientY);
    const picked = this.sceneManager.pickWorldCell(ndc.x, ndc.y, this.world);
    if (!picked) return;

    const changed = this.activeBrushSession.applyAt(picked.wx, picked.wz, forceStamp);
    this.sceneManager.setBrushCursor(picked.wx, picked.wz, this.world, this.brushRadius);

    if (changed) {
      this.sceneManager.syncWorld(this.world);
      const h = this.world.getHeight(picked.wx, picked.wz);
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
    this.lastTwistAngle = Math.atan2(b.y - a.y, b.x - a.x);
  }

  private handleTwoFingerMove(): void {
    const pts = Array.from(this.pointers.values());
    if (pts.length < 2) return;
    const [a, b] = pts;

    const dist = Math.hypot(b.x - a.x, b.y - a.y);
    const mid = { x: (a.x + b.x) * 0.5, y: (a.y + b.y) * 0.5 };
    const angle = Math.atan2(b.y - a.y, b.x - a.x);

    if (this.lastPinchDist > 8) {
      const zoomRatio = this.lastPinchDist / Math.max(8, dist);
      this.sceneManager.cameraDistance *= zoomRatio;
    }

    const panDx = mid.x - this.lastMidpoint.x;
    const panDy = mid.y - this.lastMidpoint.y;
    this.panCameraByScreenDelta(panDx, panDy);

    let dAngle = angle - this.lastTwistAngle;
    while (dAngle > Math.PI) dAngle -= Math.PI * 2;
    while (dAngle < -Math.PI) dAngle += Math.PI * 2;
    this.sceneManager.cameraAzimuth += dAngle * 0.85;

    this.sceneManager.updateCameraTransform();

    this.lastPinchDist = dist;
    this.lastMidpoint = mid;
    this.lastTwistAngle = angle;
  }

  private panCameraByScreenDelta(dx: number, dy: number): void {
    const panSpeed = this.sceneManager.cameraDistance * 0.0016;
    const forward = new THREE.Vector3();
    this.sceneManager.camera.getWorldDirection(forward);
    forward.y = 0;
    forward.normalize();

    const right = new THREE.Vector3().crossVectors(forward, new THREE.Vector3(0, 1, 0)).normalize();

    this.sceneManager.cameraTarget.addScaledVector(right, -dx * panSpeed);
    this.sceneManager.cameraTarget.addScaledVector(forward, dy * panSpeed);
    this.sceneManager.updateCameraTransform();
  }
}
