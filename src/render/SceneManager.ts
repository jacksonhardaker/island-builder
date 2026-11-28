import * as THREE from 'three';
import { ChunkedWorld } from '../core/world/ChunkedWorld';
import {
  SEA_LEVEL_STEPS,
  stepsToWorldY,
  waterStepsToWorldY,
} from '../core/world/types';
import { evaluateLightingAtTime, LightingState } from './lighting/TimeOfDayPresets';
import { TiltShiftComposer } from './postfx/TiltShiftComposer';
import { VoxelPrefabCatalog } from './prefabs/VoxelPrefabBuilder';
import { buildChunkTerrainGeometry } from './terrain/ChunkVoxelMesher';
import { createPixelAtlasTexture } from './textures/PixelAtlasGenerator';
import { SmoothWaterSystem } from './water/SmoothWaterSystem';

export class SceneManager {
  public readonly renderer: THREE.WebGLRenderer;
  public readonly scene: THREE.Scene;
  public readonly camera: THREE.PerspectiveCamera;
  private readonly composer: TiltShiftComposer;
  private readonly atlasTexture: THREE.DataTexture;
  private readonly terrainMaterial: THREE.MeshStandardMaterial;
  private readonly propMaterial: THREE.MeshStandardMaterial;
  private readonly chunkMeshes = new Map<string, THREE.Mesh>();
  private readonly chunkGroup = new THREE.Group();
  private readonly propGroup = new THREE.Group();
  private readonly propCatalog = new VoxelPrefabCatalog();
  private readonly waterSystem = new SmoothWaterSystem();

  private readonly sunLight: THREE.DirectionalLight;
  private readonly hemiLight: THREE.HemisphereLight;
  private readonly cottageLanternLights: THREE.PointLight[] = [];
  private readonly skyDomeMesh: THREE.Mesh;
  private readonly skyDomeMaterial: THREE.ShaderMaterial;
  private readonly brushCursorGroup = new THREE.Group();
  private readonly brushRingMesh: THREE.Mesh;

  private timeOfDay = 0.33; // Default Sunny Midday
  private currentLighting: LightingState;
  private lastSyncedWorldVersion = -1;
  private animatedPropMeshes: Array<{
    mesh: THREE.Object3D;
    kind: 'tree' | 'float' | 'static';
    phase: number;
    baseY: number;
  }> = [];

  // Camera spherical orbit around focal point
  public readonly cameraTarget = new THREE.Vector3(0, 2.2, 0);
  public cameraDistance = 24;
  public cameraPolar = THREE.MathUtils.degToRad(50); // Tilt-shift miniature angle!
  public cameraAzimuth = THREE.MathUtils.degToRad(38);

  constructor(canvas: HTMLCanvasElement) {
    this.renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: false, // Post-FX composer manages targets; crisp pixel art stays sharp
      powerPreference: 'high-performance',
    });
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.renderer.setPixelRatio(dpr);
    this.renderer.setSize(window.innerWidth, window.innerHeight, false);
    this.renderer.toneMapping = THREE.NoToneMapping; // Handled explicitly in TiltShiftComposer
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;

    this.scene = new THREE.Scene();

    // Slightly narrower miniature FOV (36 deg) sells the macro tilt-shift diorama lens!
    this.camera = new THREE.PerspectiveCamera(
      36,
      window.innerWidth / Math.max(1, window.innerHeight),
      0.5,
      450
    );

    this.composer = new TiltShiftComposer(
      this.renderer,
      window.innerWidth * dpr,
      window.innerHeight * dpr
    );

    // Sky horizon dome
    this.skyDomeMaterial = new THREE.ShaderMaterial({
      side: THREE.BackSide,
      depthWrite: false,
      uniforms: {
        uZenith: { value: new THREE.Color('#3f9be0') },
        uHorizon: { value: new THREE.Color('#bce8ff') },
      },
      vertexShader: /* glsl */ `
        varying vec3 vWorldDir;
        void main() {
          vec4 wp = modelMatrix * vec4(position, 1.0);
          vWorldDir = normalize(wp.xyz);
          gl_Position = projectionMatrix * viewMatrix * wp;
        }
      `,
      fragmentShader: /* glsl */ `
        uniform vec3 uZenith;
        uniform vec3 uHorizon;
        varying vec3 vWorldDir;
        void main() {
          float h = clamp(vWorldDir.y * 1.45 + 0.08, 0.0, 1.0);
          vec3 col = mix(uHorizon, uZenith, pow(h, 0.75));
          gl_FragColor = vec4(col, 1.0);
        }
      `,
    });
    this.skyDomeMesh = new THREE.Mesh(new THREE.SphereGeometry(320, 24, 16), this.skyDomeMaterial);
    this.scene.add(this.skyDomeMesh);

    // Crisp pixel-art materials
    this.atlasTexture = createPixelAtlasTexture();
    this.terrainMaterial = new THREE.MeshStandardMaterial({
      map: this.atlasTexture,
      vertexColors: true,
      roughness: 0.88,
      metalness: 0.02,
    });
    this.propMaterial = new THREE.MeshStandardMaterial({
      map: this.atlasTexture,
      vertexColors: true,
      roughness: 0.82,
      metalness: 0.03,
    });

    this.scene.add(this.chunkGroup);
    this.scene.add(this.propGroup);
    this.scene.add(this.waterSystem.group);

    // Sun & sky hemisphere lights
    this.hemiLight = new THREE.HemisphereLight('#9be0ff', '#8c7d65', 1.15);
    this.scene.add(this.hemiLight);

    this.sunLight = new THREE.DirectionalLight('#fff6e3', 2.75);
    this.sunLight.castShadow = true;
    this.sunLight.shadow.mapSize.set(1024, 1024);
    this.sunLight.shadow.camera.near = 2;
    this.sunLight.shadow.camera.far = 95;
    const shadowBound = 24;
    this.sunLight.shadow.camera.left = -shadowBound;
    this.sunLight.shadow.camera.right = shadowBound;
    this.sunLight.shadow.camera.top = shadowBound;
    this.sunLight.shadow.camera.bottom = -shadowBound;
    this.sunLight.shadow.bias = -0.0008;
    this.sunLight.shadow.normalBias = 0.025;
    this.scene.add(this.sunLight);
    this.scene.add(this.sunLight.target);

    // Elevated brush selection ring
    const ringGeo = new THREE.RingGeometry(0.42, 0.54, 28);
    ringGeo.rotateX(-Math.PI / 2);
    const ringMat = new THREE.MeshBasicMaterial({
      color: '#fff7d6',
      transparent: true,
      opacity: 0.88,
      side: THREE.DoubleSide,
      depthTest: false,
    });
    this.brushRingMesh = new THREE.Mesh(ringGeo, ringMat);
    this.brushRingMesh.renderOrder = 10;
    this.brushCursorGroup.add(this.brushRingMesh);
    this.brushCursorGroup.visible = false;
    this.scene.add(this.brushCursorGroup);

    this.currentLighting = evaluateLightingAtTime(this.timeOfDay);
    this.applyLightingState(this.currentLighting);
    this.updateCameraTransform();
  }

  public setTimeOfDay(tNormalized: number): void {
    this.timeOfDay = Math.max(0, Math.min(1, tNormalized));
    this.currentLighting = evaluateLightingAtTime(this.timeOfDay);
    this.applyLightingState(this.currentLighting);
    this.updateCameraTransform();
  }

  public getTimeOfDay(): number {
    return this.timeOfDay;
  }

  private applyLightingState(l: LightingState): void {
    this.sunLight.color.copy(l.sunColor);
    this.sunLight.intensity = l.sunIntensity;
    this.sunLight.position.copy(this.cameraTarget).addScaledVector(l.sunDirection, 42);
    this.sunLight.target.position.copy(this.cameraTarget);
    this.sunLight.target.updateMatrixWorld();

    this.hemiLight.color.copy(l.hemiSkyColor);
    this.hemiLight.groundColor.copy(l.hemiGroundColor);
    this.hemiLight.intensity = l.hemiIntensity;

    this.skyDomeMaterial.uniforms.uZenith.value.copy(l.skyZenithColor);
    this.skyDomeMaterial.uniforms.uHorizon.value.copy(l.skyHorizonColor);

    for (const pl of this.cottageLanternLights) {
      pl.intensity = l.lanternGlowStrength * 3.2;
    }
  }

  public updateCameraTransform(): void {
    this.cameraDistance = THREE.MathUtils.clamp(this.cameraDistance, 11, 52);
    this.cameraPolar = THREE.MathUtils.clamp(
      this.cameraPolar,
      THREE.MathUtils.degToRad(26),
      THREE.MathUtils.degToRad(66)
    );
    this.cameraTarget.x = THREE.MathUtils.clamp(this.cameraTarget.x, -26, 26);
    this.cameraTarget.z = THREE.MathUtils.clamp(this.cameraTarget.z, -26, 26);

    const sinP = Math.sin(this.cameraPolar);
    const cosP = Math.cos(this.cameraPolar);
    this.camera.position.set(
      this.cameraTarget.x + this.cameraDistance * sinP * Math.sin(this.cameraAzimuth),
      this.cameraTarget.y + this.cameraDistance * cosP,
      this.cameraTarget.z + this.cameraDistance * sinP * Math.cos(this.cameraAzimuth)
    );
    this.camera.lookAt(this.cameraTarget);

    // Zooming in strengthens the miniature macro tilt-shift blur; zooming out softens it slightly
    const zoomFactor = 1.0 - THREE.MathUtils.clamp((this.cameraDistance - 12) / 38, 0, 1) * 0.35;
    this.composer.setTiltShiftParams(0.49, 0.95 * zoomFactor);

    if (this.currentLighting) {
      this.sunLight.position.copy(this.cameraTarget).addScaledVector(this.currentLighting.sunDirection, 42);
      this.sunLight.target.position.copy(this.cameraTarget);
    }
  }

  public setBrushCursor(wx: number | null, wz: number | null, world: ChunkedWorld, radius: number): void {
    if (wx === null || wz === null || !world.isWithinPlayableBounds(wx, wz)) {
      this.brushCursorGroup.visible = false;
      return;
    }
    const h = world.getHeight(wx, wz);
    const w = world.getWaterLevel(wx, wz);
    const surfaceY = Math.max(stepsToWorldY(h), w > h ? waterStepsToWorldY(w) : 0);

    this.brushCursorGroup.position.set(wx + 0.5, surfaceY + 0.08, wz + 0.5);
    const scale = radius <= 0 ? 1.0 : radius * 2.05;
    this.brushRingMesh.scale.set(scale, 1, scale);
    this.brushCursorGroup.visible = true;
  }

  public syncWorld(world: ChunkedWorld): void {
    if (world.versionCounter === this.lastSyncedWorldVersion && this.chunkMeshes.size > 0) {
      return;
    }
    const dirtyChunks = world.consumeDirtyChunks();
    if (dirtyChunks.length === 0 && world.versionCounter === this.lastSyncedWorldVersion) {
      return;
    }

    for (const chunk of dirtyChunks) {
      const key = ChunkedWorld.chunkKey(chunk.cx, chunk.cz);
      const existing = this.chunkMeshes.get(key);
      const newGeo = buildChunkTerrainGeometry(world, chunk);

      if (existing) {
        existing.geometry.dispose();
        existing.geometry = newGeo;
      } else {
        const mesh = new THREE.Mesh(newGeo, this.terrainMaterial);
        mesh.castShadow = true;
        mesh.receiveShadow = true;
        this.chunkMeshes.set(key, mesh);
        this.chunkGroup.add(mesh);
      }
    }

    this.rebuildProps(world);
    this.waterSystem.syncFromWorld(world);
    this.lastSyncedWorldVersion = world.versionCounter;
  }

  private rebuildProps(world: ChunkedWorld): void {
    this.propGroup.clear();
    this.animatedPropMeshes = [];
    for (const light of this.cottageLanternLights) {
      this.scene.remove(light);
      light.dispose();
    }
    this.cottageLanternLights.length = 0;

    for (const ent of world.getAllEntities()) {
      const geo = this.propCatalog.getGeometry(ent.prefabId);
      if (!geo) continue;

      const mesh = new THREE.Mesh(geo, this.propMaterial);
      mesh.castShadow = ent.prefabId !== 'lily_pad';
      mesh.receiveShadow = true;

      const h = world.getHeight(ent.wx, ent.wz);
      const w = world.getWaterLevel(ent.wx, ent.wz);
      const isFloating = ent.prefabId === 'lily_pad';
      const baseY = isFloating && w > h ? waterStepsToWorldY(w) + 0.01 : stepsToWorldY(h);

      mesh.position.set(ent.wx + 0.5, baseY, ent.wz + 0.5);
      mesh.rotation.y = (ent.rotationQuarterTurns * Math.PI) / 2;
      const s = 0.92 + ent.scaleSeed * 0.16;
      mesh.scale.set(s, s, s);

      this.propGroup.add(mesh);

      const isTree = ent.prefabId.endsWith('_tree');
      this.animatedPropMeshes.push({
        mesh,
        kind: isTree ? 'tree' : isFloating ? 'float' : 'static',
        phase: ent.wx * 0.7 + ent.wz * 1.1,
        baseY,
      });

      if (ent.prefabId === 'cottage') {
        const warmLight = new THREE.PointLight('#ffaa4c', this.currentLighting.lanternGlowStrength * 3.2, 6.5, 1.6);
        warmLight.position.set(ent.wx + 0.5, baseY + 0.85, ent.wz + 0.5);
        this.scene.add(warmLight);
        this.cottageLanternLights.push(warmLight);
      }
    }
  }

  /**
   * Raycasts normalized device coordinates (-1..1) onto the voxel island or sea-level sculpting plane.
   */
  public pickWorldCell(ndcX: number, ndcY: number, world: ChunkedWorld): { wx: number; wz: number } | null {
    const raycaster = new THREE.Raycaster();
    raycaster.setFromCamera(new THREE.Vector2(ndcX, ndcY), this.camera);

    const hits = raycaster.intersectObjects(Array.from(this.chunkMeshes.values()), false);
    if (hits.length > 0) {
      const hit = hits[0];
      // Step slightly inward from face normal so clicking a cliff side selects that block cleanly
      const p = hit.point.clone().addScaledVector(hit.face?.normal ?? new THREE.Vector3(0, 1, 0), -0.08);
      const wx = Math.floor(p.x);
      const wz = Math.floor(p.z);
      if (world.isWithinPlayableBounds(wx, wz)) {
        return { wx, wz };
      }
    }

    // Fallback: intersect sea-level horizontal plane so players can tap open water to raise new sandbars!
    const seaPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), -waterStepsToWorldY(SEA_LEVEL_STEPS));
    const target = new THREE.Vector3();
    if (raycaster.ray.intersectPlane(seaPlane, target)) {
      const wx = Math.floor(target.x);
      const wz = Math.floor(target.z);
      if (world.isWithinPlayableBounds(wx, wz)) {
        return { wx, wz };
      }
    }
    return null;
  }

  public handleResize(): void {
    const w = window.innerWidth;
    const h = Math.max(1, window.innerHeight);
    const dpr = Math.min(window.devicePixelRatio || 1, 2);

    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setPixelRatio(dpr);
    this.renderer.setSize(w, h, false);
    this.composer.setSize(w * dpr, h * dpr);
  }

  public renderFrame(elapsedSeconds: number): void {
    // Gentle cozy breeze sway on voxel trees & water bobbing on lily pads
    for (const item of this.animatedPropMeshes) {
      if (item.kind === 'tree') {
        item.mesh.rotation.z = Math.sin(elapsedSeconds * 1.5 + item.phase) * 0.035;
        item.mesh.rotation.x = Math.cos(elapsedSeconds * 1.2 + item.phase) * 0.025;
      } else if (item.kind === 'float') {
        item.mesh.position.y = item.baseY + Math.sin(elapsedSeconds * 1.8 + item.phase) * 0.022;
      }
    }

    this.skyDomeMesh.position.copy(this.camera.position);
    this.waterSystem.update(elapsedSeconds, this.camera, this.currentLighting);
    this.composer.render(this.scene, this.camera);
  }

  public dispose(): void {
    for (const m of this.chunkMeshes.values()) {
      m.geometry.dispose();
    }
    this.chunkMeshes.clear();
    this.propCatalog.dispose();
    this.atlasTexture.dispose();
    this.terrainMaterial.dispose();
    this.propMaterial.dispose();
    this.waterSystem.dispose();
    this.composer.dispose();
    this.renderer.dispose();
  }
}
