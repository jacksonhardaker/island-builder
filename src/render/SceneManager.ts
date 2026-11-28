import * as THREE from 'three';
import { canPlacePrefabAt } from '../core/tools/PlacementController';
import { ChunkedWorld } from '../core/world/ChunkedWorld';
import {
  BLOCK_WORLD_SIZE,
  cellToWorldX,
  cellToWorldZ,
  SEA_LEVEL_STEPS,
  stepsToWorldY,
  waterStepsToWorldY,
  worldToCellCoord,
} from '../core/world/types';
import { evaluateLightingAtTime, LightingState } from './lighting/TimeOfDayPresets';
import { TiltShiftComposer } from './postfx/TiltShiftComposer';
import { getPrefabMetadata } from './prefabs/PrefabCatalog';
import { VoxelPrefabCatalog } from './prefabs/VoxelPrefabBuilder';
import { buildChunkTerrainGeometry } from './terrain/ChunkVoxelMesher';
import { createPixelAtlasTexture } from './textures/PixelAtlasGenerator';
import { SmoothWaterSystem } from './water/SmoothWaterSystem';

interface SmokePuff {
  mesh: THREE.Mesh;
  origin: THREE.Vector3;
  age: number;
  lifetime: number;
}

export class SceneManager {
  public readonly renderer: THREE.WebGLRenderer;
  public readonly scene: THREE.Scene;
  public readonly camera: THREE.PerspectiveCamera;
  private readonly composer: TiltShiftComposer;
  private readonly atlasTexture: THREE.DataTexture;
  private readonly terrainMaterial: THREE.MeshStandardMaterial;
  private readonly propMaterial: THREE.MeshStandardMaterial;
  private readonly ghostMaterial: THREE.MeshBasicMaterial;
  private readonly chunkMeshes = new Map<string, THREE.Mesh>();
  private readonly chunkGroup = new THREE.Group();
  private readonly propGroup = new THREE.Group();
  private readonly ambientGroup = new THREE.Group();
  private readonly propCatalog = new VoxelPrefabCatalog();
  private readonly waterSystem = new SmoothWaterSystem();

  private readonly sunLight: THREE.DirectionalLight;
  private readonly hemiLight: THREE.HemisphereLight;
  private readonly eveningPointLights: THREE.PointLight[] = [];
  private readonly skyDomeMesh: THREE.Mesh;
  private readonly skyDomeMaterial: THREE.ShaderMaterial;
  private readonly brushCursorGroup = new THREE.Group();
  private readonly brushRingMesh: THREE.Mesh;
  private ghostPreviewMesh: THREE.Mesh | null = null;
  private ghostPrefabId = '';

  private readonly seagullMeshes: THREE.Mesh[] = [];
  private readonly smokePuffs: SmokePuff[] = [];
  private chimneyOrigins: THREE.Vector3[] = [];
  private lastFrameTime = 0;

  private timeOfDay = 0.33;
  private currentLighting: LightingState;
  private lastSyncedWorldVersion = -1;
  private animatedPropMeshes: Array<{
    mesh: THREE.Object3D;
    kind: 'tree' | 'float' | 'boat' | 'rotor' | 'static';
    phase: number;
    baseY: number;
  }> = [];

  public readonly cameraTarget = new THREE.Vector3(0, 2.2, 0);
  public cameraDistance = 23.5;
  public cameraPolar = THREE.MathUtils.degToRad(50);
  public cameraAzimuth = THREE.MathUtils.degToRad(38);

  constructor(canvas: HTMLCanvasElement) {
    this.renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: false,
      powerPreference: 'high-performance',
    });
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.renderer.setPixelRatio(dpr);
    this.renderer.setSize(window.innerWidth, window.innerHeight, false);
    this.renderer.toneMapping = THREE.NoToneMapping;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;

    this.scene = new THREE.Scene();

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
    this.ghostMaterial = new THREE.MeshBasicMaterial({
      color: '#9effb8',
      transparent: true,
      opacity: 0.58,
      depthWrite: false,
    });

    this.scene.add(this.chunkGroup);
    this.scene.add(this.propGroup);
    this.scene.add(this.ambientGroup);
    this.scene.add(this.waterSystem.group);

    this.hemiLight = new THREE.HemisphereLight('#9be0ff', '#8c7d65', 1.15);
    this.scene.add(this.hemiLight);

    this.sunLight = new THREE.DirectionalLight('#fff6e3', 2.75);
    this.sunLight.castShadow = true;
    this.sunLight.shadow.mapSize.set(1536, 1536);
    this.sunLight.shadow.camera.near = 2;
    this.sunLight.shadow.camera.far = 110;
    const shadowBound = 28;
    this.sunLight.shadow.camera.left = -shadowBound;
    this.sunLight.shadow.camera.right = shadowBound;
    this.sunLight.shadow.camera.top = shadowBound;
    this.sunLight.shadow.camera.bottom = -shadowBound;
    this.sunLight.shadow.bias = -0.0006;
    this.sunLight.shadow.normalBias = 0.018;
    this.scene.add(this.sunLight);
    this.scene.add(this.sunLight.target);

    const ringGeo = new THREE.RingGeometry(0.92, 1.0, 36);
    ringGeo.rotateX(-Math.PI / 2);
    const ringMat = new THREE.MeshBasicMaterial({
      color: '#fff7d6',
      transparent: true,
      opacity: 0.85,
      side: THREE.DoubleSide,
      depthTest: false,
    });
    this.brushRingMesh = new THREE.Mesh(ringGeo, ringMat);
    this.brushRingMesh.renderOrder = 10;
    this.brushCursorGroup.add(this.brushRingMesh);
    this.brushCursorGroup.visible = false;
    this.scene.add(this.brushCursorGroup);

    this.initAmbientLife();

    this.currentLighting = evaluateLightingAtTime(this.timeOfDay);
    this.applyLightingState(this.currentLighting);
    this.updateCameraTransform();
  }

  private initAmbientLife(): void {
    // 3 gentle circling miniature seagulls
    const gullGeo = this.propCatalog.getGeometry('seagull');
    if (gullGeo) {
      for (let i = 0; i < 3; i++) {
        const gull = new THREE.Mesh(gullGeo, this.propMaterial);
        gull.castShadow = false;
        this.seagullMeshes.push(gull);
        this.ambientGroup.add(gull);
      }
    }

    // Reusable pool of 15 tiny voxel chimney smoke puffs
    const puffGeo = new THREE.BoxGeometry(0.09, 0.09, 0.09);
    for (let i = 0; i < 15; i++) {
      const mat = new THREE.MeshBasicMaterial({
        color: '#f8fafc',
        transparent: true,
        opacity: 0,
        depthWrite: false,
      });
      const puffMesh = new THREE.Mesh(puffGeo, mat);
      // Render after transparent ocean (renderOrder=2) and ponds (renderOrder=3)
      // so smoke depth-tests cleanly in front of water instead of being overwritten by water!
      puffMesh.renderOrder = 6;
      puffMesh.visible = false;
      this.ambientGroup.add(puffMesh);
      this.smokePuffs.push({
        mesh: puffMesh,
        origin: new THREE.Vector3(),
        age: (i / 15) * 3.2,
        lifetime: 3.2,
      });
    }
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
    this.sunLight.position.copy(this.cameraTarget).addScaledVector(l.sunDirection, 46);
    this.sunLight.target.position.copy(this.cameraTarget);
    this.sunLight.target.updateMatrixWorld();

    this.hemiLight.color.copy(l.hemiSkyColor);
    this.hemiLight.groundColor.copy(l.hemiGroundColor);
    this.hemiLight.intensity = l.hemiIntensity;

    this.skyDomeMaterial.uniforms.uZenith.value.copy(l.skyZenithColor);
    this.skyDomeMaterial.uniforms.uHorizon.value.copy(l.skyHorizonColor);

    for (const pl of this.eveningPointLights) {
      pl.intensity = l.lanternGlowStrength * (pl.userData.maxIntensity ?? 3.4);
    }
  }

  public updateCameraTransform(): void {
    this.cameraDistance = THREE.MathUtils.clamp(this.cameraDistance, 8, 64);
    this.cameraPolar = THREE.MathUtils.clamp(
      this.cameraPolar,
      THREE.MathUtils.degToRad(24),
      THREE.MathUtils.degToRad(68)
    );
    this.cameraTarget.x = THREE.MathUtils.clamp(this.cameraTarget.x, -34, 34);
    this.cameraTarget.z = THREE.MathUtils.clamp(this.cameraTarget.z, -34, 34);

    const sinP = Math.sin(this.cameraPolar);
    const cosP = Math.cos(this.cameraPolar);
    this.camera.position.set(
      this.cameraTarget.x + this.cameraDistance * sinP * Math.sin(this.cameraAzimuth),
      this.cameraTarget.y + this.cameraDistance * cosP,
      this.cameraTarget.z + this.cameraDistance * sinP * Math.cos(this.cameraAzimuth)
    );
    this.camera.lookAt(this.cameraTarget);

    const zoomFactor = 1.0 - THREE.MathUtils.clamp((this.cameraDistance - 10) / 48, 0, 1) * 0.35;
    this.composer.setTiltShiftParams(0.49, 0.94 * zoomFactor);

    if (this.currentLighting) {
      this.sunLight.position.copy(this.cameraTarget).addScaledVector(this.currentLighting.sunDirection, 46);
      this.sunLight.target.position.copy(this.cameraTarget);
    }
  }

  public setBrushCursor(wx: number | null, wz: number | null, world: ChunkedWorld, radiusCells: number): void {
    this.clearPlacementPreview();
    if (wx === null || wz === null || !world.isWithinPlayableBounds(wx, wz)) {
      this.brushCursorGroup.visible = false;
      return;
    }
    const h = world.getHeight(wx, wz);
    const w = world.getWaterLevel(wx, wz);
    const surfaceY = Math.max(stepsToWorldY(h), w > h ? waterStepsToWorldY(w) : 0);

    const worldX = cellToWorldX(wx) + BLOCK_WORLD_SIZE * 0.5;
    const worldZ = cellToWorldZ(wz) + BLOCK_WORLD_SIZE * 0.5;
    this.brushCursorGroup.position.set(worldX, surfaceY + 0.06, worldZ);

    const worldRadius = Math.max(0.2, (radiusCells + 0.5) * BLOCK_WORLD_SIZE);
    this.brushRingMesh.scale.set(worldRadius, 1, worldRadius);
    this.brushCursorGroup.visible = true;
  }

  public setPlacementPreview(
    prefabId: string | null,
    wx: number | null,
    wz: number | null,
    rotationQuarterTurns: 0 | 1 | 2 | 3,
    world: ChunkedWorld
  ): void {
    this.brushCursorGroup.visible = false;
    if (!prefabId || wx === null || wz === null || !world.isWithinPlayableBounds(wx, wz)) {
      this.clearPlacementPreview();
      return;
    }

    const meta = getPrefabMetadata(prefabId);
    const geo = this.propCatalog.getGeometry(prefabId);
    if (!meta || !geo) {
      this.clearPlacementPreview();
      return;
    }

    if (!this.ghostPreviewMesh || this.ghostPrefabId !== prefabId) {
      this.clearPlacementPreview();
      this.ghostPreviewMesh = new THREE.Mesh(geo, this.ghostMaterial);
      this.ghostPreviewMesh.renderOrder = 9;
      this.ghostPrefabId = prefabId;
      this.scene.add(this.ghostPreviewMesh);
    }

    const valid = canPlacePrefabAt(world, meta, wx, wz);
    this.ghostMaterial.color.set(valid ? '#9effb8' : '#ff857a');

    const h = world.getHeight(wx, wz);
    const w = world.getWaterLevel(wx, wz);
    const onWater = w > h && (meta.surfaceRule === 'water_only' || meta.surfaceRule === 'shore_or_shallow');
    const baseY = onWater ? waterStepsToWorldY(w) + 0.02 : stepsToWorldY(h);

    this.ghostPreviewMesh.position.set(
      cellToWorldX(wx) + BLOCK_WORLD_SIZE * 0.5,
      baseY,
      cellToWorldZ(wz) + BLOCK_WORLD_SIZE * 0.5
    );
    this.ghostPreviewMesh.rotation.y = (rotationQuarterTurns * Math.PI) / 2;
    this.ghostPreviewMesh.visible = true;
  }

  public clearPlacementPreview(): void {
    if (this.ghostPreviewMesh) {
      this.scene.remove(this.ghostPreviewMesh);
      this.ghostPreviewMesh = null;
      this.ghostPrefabId = '';
    }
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
        existing.visible = newGeo.index !== null && newGeo.index.count > 0;
      } else {
        const mesh = new THREE.Mesh(newGeo, this.terrainMaterial);
        mesh.castShadow = true;
        mesh.receiveShadow = true;
        mesh.visible = newGeo.index !== null && newGeo.index.count > 0;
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
    this.chimneyOrigins = [];

    for (const light of this.eveningPointLights) {
      this.scene.remove(light);
      light.dispose();
    }
    this.eveningPointLights.length = 0;

    for (const ent of world.getAllEntities()) {
      const geo = this.propCatalog.getGeometry(ent.prefabId);
      if (!geo) continue;

      const mesh = new THREE.Mesh(geo, this.propMaterial);
      mesh.castShadow = ent.prefabId !== 'lily_pad';
      mesh.receiveShadow = true;

      const h = world.getHeight(ent.wx, ent.wz);
      const w = world.getWaterLevel(ent.wx, ent.wz);
      const overWater = w > h;

      let baseY = stepsToWorldY(h);
      if (ent.prefabId === 'lily_pad' || ent.prefabId === 'rowboat') {
        baseY = overWater ? waterStepsToWorldY(w) + 0.01 : stepsToWorldY(h);
      } else if (ent.prefabId === 'wood_bridge' || ent.prefabId === 'wooden_pier') {
        baseY = overWater ? waterStepsToWorldY(w) + 0.04 : stepsToWorldY(h);
      }

      const worldX = cellToWorldX(ent.wx) + BLOCK_WORLD_SIZE * 0.5;
      const worldZ = cellToWorldZ(ent.wz) + BLOCK_WORLD_SIZE * 0.5;
      const rotY = (ent.rotationQuarterTurns * Math.PI) / 2;

      mesh.position.set(worldX, baseY, worldZ);
      mesh.rotation.y = rotY;
      const fixedScale =
        ent.prefabId === 'cottage' ||
        ent.prefabId === 'windmill' ||
        ent.prefabId === 'lighthouse' ||
        ent.prefabId === 'gazebo' ||
        ent.prefabId === 'wood_bridge' ||
        ent.prefabId === 'wooden_pier';
      const s = fixedScale ? 1.0 : 0.9 + ent.scaleSeed * 0.18;
      mesh.scale.set(s, s, s);

      // Attach spinning rotor sails to Windmill!
      if (ent.prefabId === 'windmill') {
        const rotorGeo = this.propCatalog.getGeometry('windmill_rotor');
        if (rotorGeo) {
          const rotorMesh = new THREE.Mesh(rotorGeo, this.propMaterial);
          rotorMesh.castShadow = true;
          rotorMesh.position.set(0, 1.28, 0.36);
          mesh.add(rotorMesh);
          this.animatedPropMeshes.push({
            mesh: rotorMesh,
            kind: 'rotor',
            phase: ent.scaleSeed * Math.PI * 2,
            baseY: 1.28,
          });
        }
      }

      this.propGroup.add(mesh);

      const isTree = ent.prefabId.endsWith('_tree') || ent.prefabId === 'reeds';
      const kind = isTree
        ? 'tree'
        : ent.prefabId === 'lily_pad'
        ? 'float'
        : ent.prefabId === 'rowboat'
        ? 'boat'
        : 'static';

      if (kind !== 'static') {
        this.animatedPropMeshes.push({
          mesh,
          kind,
          phase: worldX * 0.8 + worldZ * 1.1,
          baseY,
        });
      }

      if (ent.prefabId === 'cottage') {
        const chimneyOffset = new THREE.Vector3(0.3, 1.44, -0.22).applyAxisAngle(
          new THREE.Vector3(0, 1, 0),
          rotY
        );
        this.chimneyOrigins.push(new THREE.Vector3(worldX, baseY, worldZ).add(chimneyOffset));
        this.addEveningGlowLight(worldX, baseY + 0.82, worldZ, '#ffaa4c', 3.4, 7.5);
      } else if (ent.prefabId === 'lantern') {
        this.addEveningGlowLight(worldX, baseY + 0.55, worldZ, '#ffbe5c', 2.4, 5.5);
      } else if (ent.prefabId === 'lighthouse') {
        this.addEveningGlowLight(worldX, baseY + 1.98, worldZ, '#ffe28a', 5.5, 13.0);
      }
    }
  }

  private addEveningGlowLight(
    x: number,
    y: number,
    z: number,
    hex: string,
    maxInt: number,
    dist: number
  ): void {
    const pl = new THREE.PointLight(hex, this.currentLighting.lanternGlowStrength * maxInt, dist, 1.5);
    pl.position.set(x, y, z);
    pl.userData.maxIntensity = maxInt;
    this.scene.add(pl);
    this.eveningPointLights.push(pl);
  }

  public pickWorldCell(ndcX: number, ndcY: number, world: ChunkedWorld): { wx: number; wz: number } | null {
    const raycaster = new THREE.Raycaster();
    raycaster.setFromCamera(new THREE.Vector2(ndcX, ndcY), this.camera);

    const visibleMeshes: THREE.Object3D[] = [];
    for (const m of this.chunkMeshes.values()) {
      if (m.visible) visibleMeshes.push(m);
    }

    const hits = raycaster.intersectObjects(visibleMeshes, false);
    if (hits.length > 0) {
      const hit = hits[0];
      const p = hit.point.clone().addScaledVector(hit.face?.normal ?? new THREE.Vector3(0, 1, 0), -0.04);
      const wx = worldToCellCoord(p.x);
      const wz = worldToCellCoord(p.z);
      if (world.isWithinPlayableBounds(wx, wz)) {
        return { wx, wz };
      }
    }

    const seaPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), -waterStepsToWorldY(SEA_LEVEL_STEPS));
    const target = new THREE.Vector3();
    if (raycaster.ray.intersectPlane(seaPlane, target)) {
      const wx = worldToCellCoord(target.x);
      const wz = worldToCellCoord(target.z);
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
    const dt = Math.min(0.1, Math.max(0.001, elapsedSeconds - this.lastFrameTime));
    this.lastFrameTime = elapsedSeconds;

    for (const item of this.animatedPropMeshes) {
      if (item.kind === 'tree') {
        item.mesh.rotation.z = Math.sin(elapsedSeconds * 1.45 + item.phase) * 0.028;
        item.mesh.rotation.x = Math.cos(elapsedSeconds * 1.15 + item.phase) * 0.02;
      } else if (item.kind === 'float') {
        item.mesh.position.y = item.baseY + Math.sin(elapsedSeconds * 1.8 + item.phase) * 0.016;
      } else if (item.kind === 'boat') {
        item.mesh.position.y = item.baseY + Math.sin(elapsedSeconds * 1.7 + item.phase) * 0.028;
        item.mesh.rotation.z = Math.sin(elapsedSeconds * 1.3 + item.phase) * 0.055;
      } else if (item.kind === 'rotor') {
        item.mesh.rotation.z = -elapsedSeconds * 1.1 + item.phase;
      }
    }

    // Animate circling coastal seagulls
    for (let i = 0; i < this.seagullMeshes.length; i++) {
      const gull = this.seagullMeshes[i];
      const speed = 0.28 + i * 0.05;
      const angle = elapsedSeconds * speed + i * 2.1;
      const radius = 8.5 + i * 2.4;
      const gx = Math.cos(angle) * radius;
      const gz = Math.sin(angle) * (radius * 0.82);
      const gy = 6.2 + i * 0.75 + Math.sin(elapsedSeconds * 1.4 + i) * 0.25;
      gull.position.set(gx, gy, gz);
      gull.rotation.y = -angle;
      gull.rotation.z = 0.18 + Math.sin(elapsedSeconds * 4.5 + i) * 0.08;
    }

    // Animate cottage chimney voxel smoke puffs
    if (this.chimneyOrigins.length > 0) {
      for (let i = 0; i < this.smokePuffs.length; i++) {
        const puff = this.smokePuffs[i];
        puff.age += dt;
        if (puff.age >= puff.lifetime) {
          puff.age = 0;
          const origin = this.chimneyOrigins[i % this.chimneyOrigins.length];
          puff.origin.copy(origin);
        }
        const t = puff.age / puff.lifetime;
        puff.mesh.visible = true;
        puff.mesh.position.set(
          puff.origin.x + t * 0.45 + Math.sin(elapsedSeconds * 1.5 + i) * 0.04,
          puff.origin.y + t * 1.05,
          puff.origin.z - t * 0.25
        );
        const s = 0.65 + t * 1.15;
        puff.mesh.scale.set(s, s, s);
        const puffMat = puff.mesh.material as THREE.MeshBasicMaterial;
        puffMat.color.set('#ffffff').lerp(this.currentLighting.skyHorizonColor, 0.28);
        puffMat.opacity = Math.sin(t * Math.PI) * 0.46;
      }
    } else {
      for (const puff of this.smokePuffs) {
        puff.mesh.visible = false;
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
    this.ghostMaterial.dispose();
    this.waterSystem.dispose();
    this.composer.dispose();
    this.renderer.dispose();
  }
}
