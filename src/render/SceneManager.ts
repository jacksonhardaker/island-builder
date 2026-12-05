import * as THREE from 'three';
import { PersistentResident, PopulationStats } from '../core/life/ResidentTypes';
import { DEFAULT_MATERIAL_PACK_ID, MaterialPackId } from '../core/packs/MaterialPackCatalog';
import { SeasonThemeId } from '../core/seasons/SeasonalEventManager';
import { resolvePlacementTarget } from '../core/tools/PlacementController';
import { WeatherController, WeatherState } from '../core/weather/WeatherController';
import { DEFAULT_BIOME_ID, getBiomeSpec, IslandBiomeId, WeatherType } from '../core/world/BiomeDefinitions';
import { ChunkedWorld } from '../core/world/ChunkedWorld';
import {
  BLOCK_WORLD_SIZE,
  cellToWorldX,
  cellToWorldZ,
  CHUNK_SIZE,
  MAX_HEIGHT_STEPS,
  PlacedEntity,
  SEA_LEVEL_STEPS,
  stepsToWorldY,
  waterStepsToWorldY,
  worldToCellCoord,
} from '../core/world/types';
import { SavedIslandRecord } from '../storage/IslandSaveStore';
import {
  ArchipelagoIslandMarker,
  buildArchipelagoScene,
  BuiltArchipelagoScene,
  pickArchipelagoIsland,
} from './ArchipelagoBuilder';
import { AquaticLifeSystem } from './life/AquaticLifeSystem';
import { VillagerSystem } from './life/VillagerSystem';
import {
  DEFAULT_MIDDAY_TIME,
  evaluateLightingAtTime,
  LightingState,
  wrapTimeOfDay,
} from './lighting/TimeOfDayPresets';
import { TiltShiftComposer } from './postfx/TiltShiftComposer';
import { getPrefabMetadata } from './prefabs/PrefabCatalog';
import { VoxelPrefabCatalog } from './prefabs/VoxelPrefabBuilder';
import { SeasonalDecorationSystem } from './seasons/SeasonalDecorationSystem';
import { SeasonalSkyAndLifeSystem } from './seasons/SeasonalSkyAndLifeSystem';
import { buildChunkTerrainGeometry } from './terrain/ChunkVoxelMesher';
import { createPixelAtlasTexture } from './textures/PixelAtlasGenerator';
import { SmoothWaterSystem } from './water/SmoothWaterSystem';
import { WeatherRenderer } from './weather/WeatherRenderer';

export type GraphicsQuality = 'high' | 'performance';

interface SmokePuff {
  mesh: THREE.Mesh;
  origin: THREE.Vector3;
  age: number;
  lifetime: number;
}

interface RotorInstanceState {
  baseMatrix: THREE.Matrix4;
  phase: number;
}

interface LightEmitterSpec {
  x: number;
  y: number;
  z: number;
  hex: string;
  r: number;
  g: number;
  b: number;
  maxInt: number;
  cutoff: number;
  priorityBoost: number;
  isHighBeacon?: boolean;
}

const LANTERN_TEX_SIZE = 256;
const HALF_LANTERN_CELLS = LANTERN_TEX_SIZE / 2;
const LANTERN_HDR_RANGE = 4.5;
const POINT_LIGHT_POOL_SIZE = 24;
const HIGH_PIXEL_BUDGET = 4_500_000;
const PERF_PIXEL_BUDGET = 1_950_000; // ~1.25-1.4 DPR on large iPad Retina for silky 60fps

export class SceneManager {
  public readonly renderer: THREE.WebGLRenderer;
  public readonly scene: THREE.Scene;
  public readonly camera: THREE.PerspectiveCamera;
  private readonly composer: TiltShiftComposer;
  private readonly atlasTexture: THREE.DataTexture;

  private graphicsQuality: GraphicsQuality = 'performance';

  // Fixed pool of real 3D PointLights for High Quality mode (constant count avoids shader recompilation!)
  private readonly pointLightPool: THREE.PointLight[] = [];
  private baseLightEmitters: LightEmitterSpec[] = [];
  private lightEmitters: LightEmitterSpec[] = [];
  private lastLightSortTarget = new THREE.Vector3(999, 999, 999);
  private cachedWorldRef: ChunkedWorld | null = null;

  // Baked O(1) Lantern Lightmap (used for all lights in Performance mode, and distant >24 overflow in High mode!)
  private readonly lanternTexData = new Uint8Array(LANTERN_TEX_SIZE * LANTERN_TEX_SIZE * 4);
  private readonly lanternFloatAccum = new Float32Array(LANTERN_TEX_SIZE * LANTERN_TEX_SIZE * 3);
  private readonly lanternSourceYAccum = new Float32Array(LANTERN_TEX_SIZE * LANTERN_TEX_SIZE);
  private readonly lanternWeightAccum = new Float32Array(LANTERN_TEX_SIZE * LANTERN_TEX_SIZE);
  private readonly lanternHeightCache = new Uint8Array(LANTERN_TEX_SIZE * LANTERN_TEX_SIZE);
  private readonly smoothCursorRaw = new Float32Array(LANTERN_TEX_SIZE * LANTERN_TEX_SIZE);
  private readonly smoothCursorTemp = new Float32Array(LANTERN_TEX_SIZE * LANTERN_TEX_SIZE);
  private readonly smoothCursorGrid = new Float32Array(LANTERN_TEX_SIZE * LANTERN_TEX_SIZE);
  private smoothCursorWorldRef: ChunkedWorld | null = null;
  private readonly lanternTexture: THREE.DataTexture;
  private readonly sharedShaderUniforms = {
    uTime: { value: 0 },
    uWindStrength: { value: 0.55 },
    uLanternTex: { value: null as THREE.DataTexture | null },
    uLanternStrength: { value: 0 },
  };

  private readonly terrainMaterial: THREE.MeshStandardMaterial;
  private readonly staticPropMaterial: THREE.MeshStandardMaterial;
  private readonly swayPropMaterial: THREE.MeshStandardMaterial;
  private readonly floatPropMaterial: THREE.MeshStandardMaterial;
  private readonly boatPropMaterial: THREE.MeshStandardMaterial;
  private readonly beaconMaterial: THREE.MeshBasicMaterial;
  private readonly ghostMaterial: THREE.MeshBasicMaterial;

  private readonly chunkMeshes = new Map<string, THREE.Mesh>();
  private readonly chunkGroup = new THREE.Group();
  private readonly propGroup = new THREE.Group();
  private readonly instancedBatches: THREE.InstancedMesh[] = [];
  private readonly pickablePropBatches: Array<{ mesh: THREE.InstancedMesh; entities: PlacedEntity[] }> = [];
  private readonly entityRaycaster = new THREE.Raycaster();
  private readonly ndcScratch = new THREE.Vector2();
  private rotorBatch: THREE.InstancedMesh | null = null;
  private beaconBatch: THREE.InstancedMesh | null = null;
  private rotorStates: RotorInstanceState[] = [];

  private readonly ambientGroup = new THREE.Group();
  private readonly propCatalog = new VoxelPrefabCatalog();
  private readonly waterSystem = new SmoothWaterSystem();

  private readonly sunLight: THREE.DirectionalLight;
  private readonly hemiLight: THREE.HemisphereLight;
  private readonly skyDomeMesh: THREE.Mesh;
  private readonly skyDomeMaterial: THREE.ShaderMaterial;
  private cursorOverlayEl: HTMLDivElement | null = null;
  private cursorAnchorEl: HTMLDivElement | null = null;
  private cursorShapeGroupEl: SVGGElement | null = null;
  private cursorVisible = false;
  private lastCursorMatrix: [number, number, number, number] = [0, 0, 0, 0];
  private lastCursorWorldPos: { x: number; y: number; z: number; radiusCells: number } | null = null;
  private readonly cursorProjScratch = new THREE.Vector3();

  // In-scene Selection Gizmo (4 directional move arrows + 90° rotate button + 3D ground ring)
  private gizmoOverlayEl: HTMLDivElement | null = null;
  private gizmoRingAnchorEl: HTMLDivElement | null = null;
  private gizmoRingShapeEl: SVGGElement | null = null;
  private gizmoArrowEls: Array<{ el: HTMLButtonElement; dx: number; dz: number }> = [];
  private gizmoRotateEl: HTMLButtonElement | null = null;
  private gizmoDeleteEl: HTMLButtonElement | null = null;
  private selectedEntity: PlacedEntity | null = null;
  private selectedEntityWorld: ChunkedWorld | null = null;
  public onGizmoMove?: (dx: number, dz: number) => void;
  public onGizmoRotate?: () => void;
  public onGizmoDelete?: () => void;

  // Placement Hold-to-Rotate radial 0/90/180/270 compass overlay
  private holdCompassEl: HTMLDivElement | null = null;
  private holdCompassPointerEl: SVGGElement | null = null;
  private holdCompassLabelEl: HTMLSpanElement | null = null;
  private holdCompassState: { worldPos: THREE.Vector3; quarterTurns: 0 | 1 | 2 | 3 } | null = null;

  private pendingWorldSync: ChunkedWorld | null = null;
  private pendingSyncPaintOnly = false;
  private deferredStrokeFinalization = false;
  private ghostPreviewMesh: THREE.Mesh | null = null;
  private ghostPrefabId = '';

  private readonly seagullMeshes: THREE.Mesh[] = [];
  private readonly smokePuffs: SmokePuff[] = [];
  private chimneyOrigins: THREE.Vector3[] = [];
  private aquaticLife!: AquaticLifeSystem;
  private villagerSystem!: VillagerSystem;
  private weatherController!: WeatherController;
  private weatherRenderer!: WeatherRenderer;
  private seasonalDecorations!: SeasonalDecorationSystem;
  private seasonalSkyLife!: SeasonalSkyAndLifeSystem;
  private activeBiomeId: IslandBiomeId = DEFAULT_BIOME_ID;
  private activeSeason: SeasonThemeId = 'none';
  private lastWeatherType: WeatherType = 'clear';
  public onWeatherUpdate?: (state: WeatherState) => void;
  public onSeasonalFlyby?: (season: SeasonThemeId) => void;
  private readonly overcastSkyColor = new THREE.Color('#64768a');
  private readonly overcastHorizonColor = new THREE.Color('#8e9fae');
  private readonly lightningColor = new THREE.Color('#e8f2ff');
  private readonly waterLightingScratch: LightingState = {
    sunDirection: new THREE.Vector3(0, 1, 0),
    sunColor: new THREE.Color(),
    sunIntensity: 1,
    hemiSkyColor: new THREE.Color(),
    hemiGroundColor: new THREE.Color(),
    hemiIntensity: 1,
    skyZenithColor: new THREE.Color(),
    skyHorizonColor: new THREE.Color(),
    waterShallowColor: new THREE.Color(),
    waterDeepColor: new THREE.Color(),
    foamColor: new THREE.Color(),
    lanternGlowStrength: 0,
  };
  private archipelagoScene: BuiltArchipelagoScene | null = null;
  private readonly archHoverHaloMesh: THREE.Mesh;
  private readonly archHoverHaloMaterial: THREE.ShaderMaterial;
  private hoveredArchIslandId: string | null = null;
  private archHoverOpacity = 0;
  private propScaleMultiplier = 1.0;
  private cameraArrivalTween: {
    elapsed: number;
    duration: number;
    fromDist: number;
    toDist: number;
    fromPolar: number;
    toPolar: number;
  } | null = null;
  private lastFrameTime = 0;

  private timeOfDay = DEFAULT_MIDDAY_TIME;
  private currentLighting: LightingState;
  private lastSyncedWorldVersion = -1;

  public readonly cameraTarget = new THREE.Vector3(0, 2.2, 0);
  public cameraDistance = 23.5;
  public cameraPolar = THREE.MathUtils.degToRad(50);
  public cameraAzimuth = THREE.MathUtils.degToRad(38);

  constructor(canvas: HTMLCanvasElement, initialQuality: GraphicsQuality = 'performance') {
    this.graphicsQuality = initialQuality;

    this.renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: false,
      powerPreference: 'high-performance',
    });

    const dpr = this.computeOptimalDpr(window.innerWidth, window.innerHeight);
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
        uTime: { value: 0 },
        uSeason: { value: 0 }, // 0 = none, 1 = christmas, 2 = halloween
        uNightAmount: { value: 0 },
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
        uniform float uTime;
        uniform float uSeason;
        uniform float uNightAmount;
        varying vec3 vWorldDir;

        float skyHash(vec2 p) {
          return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123);
        }

        void main() {
          vec3 dir = normalize(vWorldDir);
          float h = clamp(dir.y * 1.45 + 0.08, 0.0, 1.0);
          vec3 col = mix(uHorizon, uZenith, pow(h, 0.75));

          if (uNightAmount > 0.04 && dir.y > 0.03) {
            // Subtle twinkling starfield at Dusk / Night / Dawn
            vec2 starCell = floor(dir.xz / max(0.18, dir.y + 0.25) * 42.0);
            float rnd = skyHash(starCell);
            if (rnd > 0.986) {
              float tw = 0.55 + 0.45 * sin(uTime * 2.6 + rnd * 90.0);
              col += vec3(0.85, 0.92, 1.0) * tw * uNightAmount * smoothstep(0.03, 0.28, dir.y) * 0.55;
            }

            if (uSeason > 0.5 && uSeason < 1.5) {
              // December Aurora Borealis: undulating emerald, cyan & rose curtains!
              float az = atan(dir.z, dir.x);
              float wave1 = sin(az * 4.0 + uTime * 0.28 + sin(az * 2.0 - uTime * 0.17) * 1.6);
              float wave2 = sin(az * 7.0 - uTime * 0.36 + 1.4);
              float bandCenter = 0.34 + wave1 * 0.08 + wave2 * 0.03;
              float curtain = exp(-pow((dir.y - bandCenter) / 0.13, 2.0));
              float shimmer = 0.55 + 0.45 * sin(az * 13.0 + uTime * 0.85);
              vec3 auroraCol = mix(vec3(0.16, 0.92, 0.62), vec3(0.24, 0.72, 0.98), 0.5 + 0.5 * wave2);
              auroraCol = mix(auroraCol, vec3(0.76, 0.44, 0.96), clamp((dir.y - bandCenter) * 3.5, 0.0, 1.0));
              col += auroraCol * curtain * shimmer * uNightAmount * 0.42;
            } else if (uSeason > 1.5) {
              // October Halloween: eerie mystic violet & harvest-amber horizon mist!
              float az = atan(dir.z, dir.x);
              float mist = exp(-pow(max(0.0, dir.y - 0.06) / 0.16, 2.0));
              float swirl = 0.5 + 0.5 * sin(az * 3.0 + uTime * 0.24);
              vec3 spookyGlow = mix(vec3(0.56, 0.22, 0.85), vec3(0.95, 0.45, 0.14), swirl);
              col += spookyGlow * mist * uNightAmount * 0.32;
            }
          }

          gl_FragColor = vec4(col, 1.0);
        }
      `,
    });
    this.skyDomeMesh = new THREE.Mesh(new THREE.SphereGeometry(320, 24, 16), this.skyDomeMaterial);
    this.scene.add(this.skyDomeMesh);

    this.lanternTexture = new THREE.DataTexture(
      this.lanternTexData,
      LANTERN_TEX_SIZE,
      LANTERN_TEX_SIZE,
      THREE.RGBAFormat
    );
    this.lanternTexture.magFilter = THREE.LinearFilter;
    this.lanternTexture.minFilter = THREE.LinearFilter;
    this.lanternTexture.wrapS = THREE.ClampToEdgeWrapping;
    this.lanternTexture.wrapT = THREE.ClampToEdgeWrapping;
    this.lanternTexture.flipY = false;
    this.sharedShaderUniforms.uLanternTex.value = this.lanternTexture;

    this.atlasTexture = createPixelAtlasTexture();

    this.terrainMaterial = this.createLitVoxelMaterial(0.88, 0.02, 'none');
    this.staticPropMaterial = this.createLitVoxelMaterial(0.82, 0.03, 'none');
    this.swayPropMaterial = this.createLitVoxelMaterial(0.82, 0.03, 'sway');
    this.floatPropMaterial = this.createLitVoxelMaterial(0.82, 0.03, 'float');
    this.boatPropMaterial = this.createLitVoxelMaterial(0.82, 0.03, 'boat');
    this.beaconMaterial = new THREE.MeshBasicMaterial({
      color: '#ffe999',
      transparent: true,
      opacity: 0,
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
    this.sunLight.shadow.camera.far = 115;
    this.sunLight.shadow.bias = -0.0006;
    this.sunLight.shadow.normalBias = 0.018;
    this.scene.add(this.sunLight);
    this.scene.add(this.sunLight.target);

    // Pre-allocate pooled 3D PointLights (hidden at Midday and in Performance mode!)
    for (let i = 0; i < POINT_LIGHT_POOL_SIZE; i++) {
      const pl = new THREE.PointLight('#ffaa4c', 0, 0.01, 1.5);
      pl.visible = false;
      this.scene.add(pl);
      this.pointLightPool.push(pl);
    }

    // Direct GPU-composited SVG 3D perspective brush cursor (zero WebGL swap-chain lag & zero Tilt-Shift blur!)
    if (typeof document !== 'undefined' && canvas.parentElement) {
      const overlay = document.createElement('div');
      overlay.className = 'brush-cursor-overlay';
      overlay.setAttribute('aria-hidden', 'true');
      overlay.innerHTML = `
        <div class="brush-cursor-anchor">
          <svg class="brush-cursor-svg" width="900" height="900" viewBox="-450 -450 900 900">
            <g class="brush-cursor-shape">
              <circle cx="0" cy="0" r="100" fill="rgba(255, 247, 214, 0.045)" stroke="rgba(10, 24, 36, 0.34)" stroke-width="4.2" vector-effect="non-scaling-stroke" />
              <circle cx="0" cy="0" r="100" fill="none" stroke="#fff7d6" stroke-width="2.2" stroke-opacity="0.92" vector-effect="non-scaling-stroke" />
            </g>
          </svg>
        </div>
      `;
      canvas.insertAdjacentElement('afterend', overlay);
      this.cursorOverlayEl = overlay;
      this.cursorAnchorEl = overlay.querySelector<HTMLDivElement>('.brush-cursor-anchor');
      this.cursorShapeGroupEl = overlay.querySelector<SVGGElement>('.brush-cursor-shape');

      // In-scene Selection & Manipulation Gizmo overlay (above canvas, below HUD modals/dock)
      const gizmo = document.createElement('div');
      gizmo.className = 'selection-gizmo-overlay';
      gizmo.innerHTML = `
        <div class="gizmo-ring-anchor">
          <svg class="gizmo-ring-svg" width="320" height="320" viewBox="-160 -160 320 320">
            <g class="gizmo-ring-shape">
              <circle cx="0" cy="0" r="100" fill="rgba(255, 224, 158, 0.1)" stroke="rgba(10, 24, 36, 0.45)" stroke-width="5" vector-effect="non-scaling-stroke" />
              <circle cx="0" cy="0" r="100" fill="none" stroke="#ffe09e" stroke-width="2.6" vector-effect="non-scaling-stroke" />
            </g>
          </svg>
        </div>
        <button type="button" class="gizmo-arrow-btn" data-dx="1" data-dz="0" title="Move +X" aria-label="Move East">
          <svg viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M5 11h10.2l-3.6-3.6L13 6l6 6-6 6-1.4-1.4 3.6-3.6H5z"/></svg>
        </button>
        <button type="button" class="gizmo-arrow-btn" data-dx="-1" data-dz="0" title="Move -X" aria-label="Move West">
          <svg viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M5 11h10.2l-3.6-3.6L13 6l6 6-6 6-1.4-1.4 3.6-3.6H5z"/></svg>
        </button>
        <button type="button" class="gizmo-arrow-btn" data-dx="0" data-dz="1" title="Move +Z" aria-label="Move South">
          <svg viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M5 11h10.2l-3.6-3.6L13 6l6 6-6 6-1.4-1.4 3.6-3.6H5z"/></svg>
        </button>
        <button type="button" class="gizmo-arrow-btn" data-dx="0" data-dz="-1" title="Move -Z" aria-label="Move North">
          <svg viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M5 11h10.2l-3.6-3.6L13 6l6 6-6 6-1.4-1.4 3.6-3.6H5z"/></svg>
        </button>
        <button type="button" class="gizmo-rotate-btn" title="Rotate 90°" aria-label="Rotate 90 degrees">
          <svg viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M17.65 6.35A7.96 7.96 0 0 0 12 4a8 8 0 1 0 7.73 10h-2.08A6 6 0 1 1 12 6c1.66 0 3.14.69 4.22 1.78L13 11h7V4l-2.35 2.35z"/></svg>
        </button>
        <button type="button" class="gizmo-delete-btn" title="Delete" aria-label="Delete selected element">
          <svg viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M9 3h6l1 2h4v2H4V5h4l1-2zm1 6h2v9h-2V9zm4 0h2v9h-2V9zM6 7h12l-1 13a2 2 0 0 1-2 2H9a2 2 0 0 1-2-2L6 7z"/></svg>
        </button>
      `;
      overlay.insertAdjacentElement('afterend', gizmo);
      this.gizmoOverlayEl = gizmo;
      this.gizmoRingAnchorEl = gizmo.querySelector<HTMLDivElement>('.gizmo-ring-anchor');
      this.gizmoRingShapeEl = gizmo.querySelector<SVGGElement>('.gizmo-ring-shape');
      this.gizmoRotateEl = gizmo.querySelector<HTMLButtonElement>('.gizmo-rotate-btn');
      this.gizmoDeleteEl = gizmo.querySelector<HTMLButtonElement>('.gizmo-delete-btn');
      this.gizmoArrowEls = Array.from(gizmo.querySelectorAll<HTMLButtonElement>('.gizmo-arrow-btn')).map((el) => ({
        el,
        dx: Number(el.dataset.dx ?? 0),
        dz: Number(el.dataset.dz ?? 0),
      }));

      for (const item of this.gizmoArrowEls) {
        item.el.addEventListener('pointerdown', (e) => e.stopPropagation());
        item.el.addEventListener('click', (e) => {
          e.stopPropagation();
          this.onGizmoMove?.(item.dx, item.dz);
        });
      }
      if (this.gizmoRotateEl) {
        this.gizmoRotateEl.addEventListener('pointerdown', (e) => e.stopPropagation());
        this.gizmoRotateEl.addEventListener('click', (e) => {
          e.stopPropagation();
          this.onGizmoRotate?.();
        });
      }
      if (this.gizmoDeleteEl) {
        this.gizmoDeleteEl.addEventListener('pointerdown', (e) => e.stopPropagation());
        this.gizmoDeleteEl.addEventListener('click', (e) => {
          e.stopPropagation();
          this.onGizmoDelete?.();
        });
      }

      // Placement Hold-to-Rotate radial 0/90/180/270 compass overlay
      const compass = document.createElement('div');
      compass.className = 'hold-rotate-compass';
      compass.setAttribute('aria-hidden', 'true');
      compass.innerHTML = `
        <svg class="hold-compass-svg" width="112" height="112" viewBox="-56 -56 112 112">
          <circle cx="0" cy="0" r="42" fill="rgba(16, 32, 46, 0.42)" stroke="rgba(255, 224, 158, 0.48)" stroke-width="2" />
          <line x1="0" y1="-48" x2="0" y2="-36" stroke="rgba(255,255,255,0.55)" stroke-width="2" stroke-linecap="round" />
          <line x1="48" y1="0" x2="36" y2="0" stroke="rgba(255,255,255,0.55)" stroke-width="2" stroke-linecap="round" />
          <line x1="0" y1="48" x2="0" y2="36" stroke="rgba(255,255,255,0.55)" stroke-width="2" stroke-linecap="round" />
          <line x1="-48" y1="0" x2="-36" y2="0" stroke="rgba(255,255,255,0.55)" stroke-width="2" stroke-linecap="round" />
          <g class="hold-compass-pointer">
            <path d="M 38 0 L 24 -7 L 24 7 Z" fill="#ffe09e" />
            <circle cx="0" cy="0" r="42" fill="none" stroke="#ffe09e" stroke-width="3" stroke-dasharray="32 232" stroke-dashoffset="16" />
          </g>
        </svg>
        <span class="hold-compass-label">0°</span>
      `;
      gizmo.insertAdjacentElement('afterend', compass);
      this.holdCompassEl = compass;
      this.holdCompassPointerEl = compass.querySelector<SVGGElement>('.hold-compass-pointer');
      this.holdCompassLabelEl = compass.querySelector<HTMLSpanElement>('.hold-compass-label');
    }

    this.initAmbientLife();
    this.aquaticLife = new AquaticLifeSystem(this.propCatalog, this.staticPropMaterial);
    this.villagerSystem = new VillagerSystem(this.propCatalog, this.staticPropMaterial);
    this.weatherController = new WeatherController(DEFAULT_BIOME_ID);
    this.weatherRenderer = new WeatherRenderer();
    this.seasonalDecorations = new SeasonalDecorationSystem(this.propCatalog, this.staticPropMaterial);
    this.seasonalSkyLife = new SeasonalSkyAndLifeSystem(this.propCatalog, this.staticPropMaterial);
    this.seasonalSkyLife.onSleighFlyby = () => this.onSeasonalFlyby?.('christmas');
    this.seasonalSkyLife.onSpookyFlyby = () => this.onSeasonalFlyby?.('halloween');
    this.ambientGroup.add(this.aquaticLife.group);
    this.ambientGroup.add(this.villagerSystem.group);
    this.ambientGroup.add(this.weatherRenderer.group);
    this.ambientGroup.add(this.seasonalDecorations.group);
    this.ambientGroup.add(this.seasonalSkyLife.group);

    // Soft additive sunlit glow halo shown under the hovered island in Archipelago View
    const haloGeo = new THREE.PlaneGeometry(2, 2);
    haloGeo.rotateX(-Math.PI / 2);
    this.archHoverHaloMaterial = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      uniforms: {
        uTime: this.sharedShaderUniforms.uTime,
        uOpacity: { value: 0 },
      },
      vertexShader: `
        varying vec2 vUv;
        void main() {
          vUv = uv * 2.0 - 1.0;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: `
        uniform float uTime;
        uniform float uOpacity;
        varying vec2 vUv;
        void main() {
          float r = length(vUv);
          if (r > 1.0) discard;
          float pulse = 0.92 + 0.08 * sin(uTime * 3.4);
          // Soft warm sunlit radial aura + luminous outer shoreline ring
          float coreGlow = exp(-r * r * 2.8) * 0.42;
          float ring = smoothstep(0.56, 0.74, r) * (1.0 - smoothstep(0.74, 0.94, r)) * 0.78;
          float outerMist = (1.0 - smoothstep(0.62, 1.0, r)) * 0.24;
          float alpha = (coreGlow + ring + outerMist) * pulse * uOpacity;
          vec3 warmGold = vec3(1.0, 0.90, 0.62);
          vec3 seaGlow = vec3(0.55, 0.94, 0.95);
          vec3 col = mix(seaGlow, warmGold, smoothstep(0.25, 0.82, r));
          gl_FragColor = vec4(col, alpha);
        }
      `,
    });
    this.archHoverHaloMesh = new THREE.Mesh(haloGeo, this.archHoverHaloMaterial);
    this.archHoverHaloMesh.renderOrder = 5;
    this.archHoverHaloMesh.visible = false;
    this.scene.add(this.archHoverHaloMesh);

    this.currentLighting = evaluateLightingAtTime(this.timeOfDay);
    this.configureShadowFrustumForQuality();
    this.applyLightingState(this.currentLighting);
    this.updateCameraTransform();
  }

  public getGraphicsQuality(): GraphicsQuality {
    return this.graphicsQuality;
  }

  public setGraphicsQuality(quality: GraphicsQuality, world?: ChunkedWorld): void {
    this.graphicsQuality = quality;
    if (world) this.cachedWorldRef = world;
    this.configureShadowFrustumForQuality();
    this.handleResize();
    this.updateCameraTransform();
    this.refreshLightsForQualityAndView(true);
    this.renderer.shadowMap.needsUpdate = true;
  }

  private configureShadowFrustumForQuality(): void {
    const isHigh = this.graphicsQuality === 'high';
    // High mode: tight camera-following dynamic shadow frustum (crispest voxel edges & swaying tree shadows!)
    // Performance mode: static island-wide shadow frustum (0 shadow draw calls during camera orbit!)
    this.renderer.shadowMap.autoUpdate = isHigh;
    const shadowBound = isHigh ? 26 : 33;
    this.sunLight.shadow.mapSize.set(isHigh ? 2048 : 1536, isHigh ? 2048 : 1536);
    if (this.sunLight.shadow.map) {
      this.sunLight.shadow.map.dispose();
      this.sunLight.shadow.map = null;
    }
    this.sunLight.shadow.camera.left = -shadowBound;
    this.sunLight.shadow.camera.right = shadowBound;
    this.sunLight.shadow.camera.top = shadowBound;
    this.sunLight.shadow.camera.bottom = -shadowBound;
    this.sunLight.shadow.camera.updateProjectionMatrix();
    this.renderer.shadowMap.needsUpdate = true;
  }

  private computeOptimalDpr(cssWidth: number, cssHeight: number): number {
    const rawDpr = Math.min(window.devicePixelRatio || 1, 2);
    const budget = this.graphicsQuality === 'high' ? HIGH_PIXEL_BUDGET : PERF_PIXEL_BUDGET;
    const area = Math.max(1, cssWidth * cssHeight);
    const budgetCapDpr = Math.sqrt(budget / area);
    return Math.max(1.0, Math.min(rawDpr, budgetCapDpr));
  }

  private createLitVoxelMaterial(
    roughness: number,
    metalness: number,
    animKind: 'none' | 'sway' | 'float' | 'boat'
  ): THREE.MeshStandardMaterial {
    const mat = new THREE.MeshStandardMaterial({
      map: this.atlasTexture,
      vertexColors: true,
      roughness,
      metalness,
    });

    mat.customProgramCacheKey = () => `voxel_lit_${animKind}`;
    mat.onBeforeCompile = (shader) => {
      shader.uniforms.uTime = this.sharedShaderUniforms.uTime;
      shader.uniforms.uWindStrength = this.sharedShaderUniforms.uWindStrength;
      shader.uniforms.uLanternTex = this.sharedShaderUniforms.uLanternTex;
      shader.uniforms.uLanternStrength = this.sharedShaderUniforms.uLanternStrength;

      shader.vertexShader = shader.vertexShader.replace(
        '#include <common>',
        /* glsl */ `
        #include <common>
        uniform float uTime;
        uniform float uWindStrength;
        varying vec3 vLanternWorldPos;
        varying vec3 vLanternWorldNormal;
        `
      );

      if (animKind === 'sway') {
        shader.vertexShader = shader.vertexShader.replace(
          '#include <begin_vertex>',
          /* glsl */ `
          #include <begin_vertex>
          #ifdef USE_INSTANCING
            float swayPhase = instanceMatrix[3][0] * 0.8 + instanceMatrix[3][2] * 1.1;
          #else
            float swayPhase = 0.0;
          #endif
          float heightMask = max(0.0, transformed.y);
          float windAmp = clamp(uWindStrength, 0.35, 2.4);
          transformed.x += sin(uTime * (1.25 + windAmp * 0.45) + swayPhase) * heightMask * (0.022 * windAmp);
          transformed.z += cos(uTime * (1.0 + windAmp * 0.35) + swayPhase) * heightMask * (0.016 * windAmp);
          `
        );
      } else if (animKind === 'float') {
        shader.vertexShader = shader.vertexShader.replace(
          '#include <begin_vertex>',
          /* glsl */ `
          #include <begin_vertex>
          #ifdef USE_INSTANCING
            float floatPhase = instanceMatrix[3][0] * 0.8 + instanceMatrix[3][2] * 1.1;
          #else
            float floatPhase = 0.0;
          #endif
          transformed.y += sin(uTime * 1.8 + floatPhase) * 0.016;
          `
        );
      } else if (animKind === 'boat') {
        shader.vertexShader = shader.vertexShader.replace(
          '#include <begin_vertex>',
          /* glsl */ `
          #include <begin_vertex>
          #ifdef USE_INSTANCING
            float boatPhase = instanceMatrix[3][0] * 0.8 + instanceMatrix[3][2] * 1.1;
          #else
            float boatPhase = 0.0;
          #endif
          float roll = sin(uTime * 1.3 + boatPhase) * 0.055;
          float cr = cos(roll);
          float sr = sin(roll);
          vec2 rolledXY = vec2(transformed.x * cr - transformed.y * sr, transformed.x * sr + transformed.y * cr);
          transformed.x = rolledXY.x;
          transformed.y = rolledXY.y + sin(uTime * 1.7 + boatPhase) * 0.028;
          `
        );
      }

      shader.vertexShader = shader.vertexShader.replace(
        '#include <worldpos_vertex>',
        /* glsl */ `
        vec4 lanternWp = vec4( transformed, 1.0 );
        #ifdef USE_INSTANCING
          lanternWp = instanceMatrix * lanternWp;
        #endif
        lanternWp = modelMatrix * lanternWp;
        vLanternWorldPos = lanternWp.xyz;
        vec3 lanternWn = objectNormal;
        #ifdef USE_INSTANCING
          lanternWn = mat3( instanceMatrix ) * lanternWn;
        #endif
        vLanternWorldNormal = normalize( mat3( modelMatrix ) * lanternWn );
        #include <worldpos_vertex>
        `
      );

      shader.fragmentShader = shader.fragmentShader.replace(
        '#include <common>',
        /* glsl */ `
        #include <common>
        uniform sampler2D uLanternTex;
        uniform float uLanternStrength;
        varying vec3 vLanternWorldPos;
        varying vec3 vLanternWorldNormal;
        `
      );

      shader.fragmentShader = shader.fragmentShader.replace(
        '#include <lights_fragment_end>',
        /* glsl */ `
        #include <lights_fragment_end>
        if (uLanternStrength > 0.005) {
          vec2 lUv = (vLanternWorldPos.xz + 32.0) / 64.0;
          if (lUv.x > 0.002 && lUv.x < 0.998 && lUv.y > 0.002 && lUv.y < 0.998) {
            vec4 lSample = texture2D(uLanternTex, lUv);
            vec3 bakedIrr = lSample.rgb * ${LANTERN_HDR_RANGE.toFixed(1)} * uLanternStrength;
            float sourceY = lSample.a * 16.0;
            float aboveSource = max(0.0, vLanternWorldPos.y - sourceY);
            float belowSource = max(0.0, sourceY - vLanternWorldPos.y);
            float verticalFalloff = exp(-max(0.0, aboveSource - 0.18) * 2.3) * exp(-max(0.0, belowSource - 2.2) * 0.55);
            float roofMask = 1.0 - smoothstep(0.18, 0.55, aboveSource) * max(0.0, vLanternWorldNormal.y) * 0.88;
            float sideBoost = mix(1.28, 0.92, abs(vLanternWorldNormal.y));
            reflectedLight.directDiffuse += bakedIrr * verticalFalloff * roofMask * sideBoost * BRDF_Lambert( material.diffuseColor );
          }
        }
        `
      );
    };

    return mat;
  }

  private initAmbientLife(): void {
    const gullGeo = this.propCatalog.getGeometry('seagull');
    if (gullGeo) {
      for (let i = 0; i < 3; i++) {
        const gull = new THREE.Mesh(gullGeo, this.staticPropMaterial);
        gull.castShadow = false;
        this.seagullMeshes.push(gull);
        this.ambientGroup.add(gull);
      }
    }

    const puffGeo = new THREE.BoxGeometry(0.09, 0.09, 0.09);
    for (let i = 0; i < 15; i++) {
      const mat = new THREE.MeshBasicMaterial({
        color: '#f8fafc',
        transparent: true,
        opacity: 0,
        depthWrite: false,
      });
      const puffMesh = new THREE.Mesh(puffGeo, mat);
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
    this.timeOfDay = wrapTimeOfDay(tNormalized);
    this.currentLighting = evaluateLightingAtTime(this.timeOfDay);
    this.applyLightingState(this.currentLighting);
    this.refreshLightsForQualityAndView(false);
    this.renderer.shadowMap.needsUpdate = true;
  }

  public getTimeOfDay(): number {
    return this.timeOfDay;
  }

  private applyLightingState(l: LightingState): void {
    const w = this.weatherController?.getState();
    const cloud = w ? w.cloudCover : 0;
    const flash = w ? w.lightningFlash : 0;

    this.sunLight.color.copy(l.sunColor).lerp(this.overcastHorizonColor, cloud * 0.32);
    if (flash > 0.01) {
      this.sunLight.color.lerp(this.lightningColor, flash * 0.6);
    }
    this.sunLight.intensity = l.sunIntensity * (1 - cloud * 0.36) + flash * 1.5;
    this.updateSunShadowPosition();

    this.hemiLight.color.copy(l.hemiSkyColor).lerp(this.overcastSkyColor, cloud * 0.38);
    this.hemiLight.groundColor.copy(l.hemiGroundColor);
    this.hemiLight.intensity = l.hemiIntensity * (1 - cloud * 0.14) + flash * 0.45;

    this.skyDomeMaterial.uniforms.uZenith.value
      .copy(l.skyZenithColor)
      .lerp(this.overcastSkyColor, cloud * 0.48)
      .lerp(this.lightningColor, flash * 0.35);
    this.skyDomeMaterial.uniforms.uHorizon.value
      .copy(l.skyHorizonColor)
      .lerp(this.overcastHorizonColor, cloud * 0.45)
      .lerp(this.lightningColor, flash * 0.35);
    this.skyDomeMaterial.uniforms.uSeason.value =
      this.activeSeason === 'christmas' ? 1.0 : this.activeSeason === 'halloween' ? 2.0 : 0.0;
    this.skyDomeMaterial.uniforms.uNightAmount.value = l.lanternGlowStrength * (1 - cloud * 0.45);
  }

  private updateSunShadowPosition(): void {
    if (!this.currentLighting) return;
    if (this.graphicsQuality === 'high') {
      this.sunLight.position.copy(this.cameraTarget).addScaledVector(this.currentLighting.sunDirection, 46);
      this.sunLight.target.position.copy(this.cameraTarget);
    } else {
      this.sunLight.position.set(0, 1.8, 0).addScaledVector(this.currentLighting.sunDirection, 48);
      this.sunLight.target.position.set(0, 1.8, 0);
    }
    this.sunLight.target.updateMatrixWorld();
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
    this.camera.updateMatrixWorld();

    const zoomFactor = 1.0 - THREE.MathUtils.clamp((this.cameraDistance - 10) / 48, 0, 1) * 0.35;
    this.composer.setTiltShiftParams(0.49, 0.94 * zoomFactor);

    if (this.cursorVisible && this.lastCursorWorldPos) {
      this.projectBrushCursorToScreen(
        this.lastCursorWorldPos.x,
        this.lastCursorWorldPos.y,
        this.lastCursorWorldPos.z,
        this.lastCursorWorldPos.radiusCells,
        true
      );
    }
    this.updateSelectionGizmoOverlay();
    this.updateHoldCompassOverlay();

    if (this.graphicsQuality === 'high') {
      this.updateSunShadowPosition();
      // If the island has >24 lights and the user pans >7 units, smoothly re-center the 24 real 3D PointLights!
      if (
        this.lightEmitters.length > POINT_LIGHT_POOL_SIZE &&
        this.currentLighting?.lanternGlowStrength > 0.005 &&
        this.cameraTarget.distanceToSquared(this.lastLightSortTarget) > 49
      ) {
        this.refreshLightsForQualityAndView(true);
      }
    }
  }

  private bakeSmoothCursorHeightfield(world: ChunkedWorld): void {
    this.smoothCursorWorldRef = world;
    const seaY = waterStepsToWorldY(SEA_LEVEL_STEPS);
    this.smoothCursorRaw.fill(seaY);

    for (const chunk of world.getAllChunks()) {
      const baseTx = chunk.cx * CHUNK_SIZE + HALF_LANTERN_CELLS;
      const baseTz = chunk.cz * CHUNK_SIZE + HALF_LANTERN_CELLS;
      if (
        baseTx + CHUNK_SIZE <= 0 ||
        baseTx >= LANTERN_TEX_SIZE ||
        baseTz + CHUNK_SIZE <= 0 ||
        baseTz >= LANTERN_TEX_SIZE
      ) {
        continue;
      }
      for (let lz = 0; lz < CHUNK_SIZE; lz++) {
        const tz = baseTz + lz;
        if (tz < 0 || tz >= LANTERN_TEX_SIZE) continue;
        const dstRow = tz * LANTERN_TEX_SIZE;
        const srcRow = lz * CHUNK_SIZE;
        for (let lx = 0; lx < CHUNK_SIZE; lx++) {
          const tx = baseTx + lx;
          if (tx < 0 || tx >= LANTERN_TEX_SIZE) continue;
          const h = chunk.heights[srcRow + lx];
          const w = chunk.waterLevels[srcRow + lx];
          const surfY = w > h ? waterStepsToWorldY(w) : h > 0 ? stepsToWorldY(h) : seaY;
          this.smoothCursorRaw[dstRow + tx] = Math.max(seaY, surfY);
        }
      }
    }

    // Separable [1, 4, 6, 4, 1] / 16 Gaussian smooth so cursor surface has zero 0.25u staircase facets!
    for (let z = 0; z < LANTERN_TEX_SIZE; z++) {
      const row = z * LANTERN_TEX_SIZE;
      for (let x = 0; x < LANTERN_TEX_SIZE; x++) {
        const xm2 = Math.max(0, x - 2);
        const xm1 = Math.max(0, x - 1);
        const xp1 = Math.min(LANTERN_TEX_SIZE - 1, x + 1);
        const xp2 = Math.min(LANTERN_TEX_SIZE - 1, x + 2);
        this.smoothCursorTemp[row + x] =
          (this.smoothCursorRaw[row + xm2] +
            4 * this.smoothCursorRaw[row + xm1] +
            6 * this.smoothCursorRaw[row + x] +
            4 * this.smoothCursorRaw[row + xp1] +
            this.smoothCursorRaw[row + xp2]) *
          0.0625;
      }
    }

    for (let z = 0; z < LANTERN_TEX_SIZE; z++) {
      const zm2 = Math.max(0, z - 2) * LANTERN_TEX_SIZE;
      const zm1 = Math.max(0, z - 1) * LANTERN_TEX_SIZE;
      const z0 = z * LANTERN_TEX_SIZE;
      const zp1 = Math.min(LANTERN_TEX_SIZE - 1, z + 1) * LANTERN_TEX_SIZE;
      const zp2 = Math.min(LANTERN_TEX_SIZE - 1, z + 2) * LANTERN_TEX_SIZE;
      for (let x = 0; x < LANTERN_TEX_SIZE; x++) {
        this.smoothCursorGrid[z0 + x] =
          (this.smoothCursorTemp[zm2 + x] +
            4 * this.smoothCursorTemp[zm1 + x] +
            6 * this.smoothCursorTemp[z0 + x] +
            4 * this.smoothCursorTemp[zp1 + x] +
            this.smoothCursorTemp[zp2 + x]) *
          0.0625;
      }
    }
  }

  /**
   * Evaluates a C2-continuous Uniform Cubic B-Spline over the Gaussian-smoothed heightfield.
   * Preserves linear slopes identically (zero 0.25u periodic wobble) and has continuous 1st & 2nd derivatives!
   */
  private sampleMacroSmoothSurfaceY(world: ChunkedWorld, worldX: number, worldZ: number): number {
    if (this.smoothCursorWorldRef !== world) {
      this.bakeSmoothCursorHeightfield(world);
    }

    const gx = worldX / BLOCK_WORLD_SIZE + HALF_LANTERN_CELLS - 0.5;
    const gz = worldZ / BLOCK_WORLD_SIZE + HALF_LANTERN_CELLS - 0.5;
    const ix = Math.floor(gx);
    const iz = Math.floor(gz);
    const tx = gx - ix;
    const tz = gz - iz;

    const maxIdx = LANTERN_TEX_SIZE - 1;
    const x0 = Math.max(0, Math.min(maxIdx, ix - 1));
    const x1 = Math.max(0, Math.min(maxIdx, ix));
    const x2 = Math.max(0, Math.min(maxIdx, ix + 1));
    const x3 = Math.max(0, Math.min(maxIdx, ix + 2));

    const z0 = Math.max(0, Math.min(maxIdx, iz - 1)) * LANTERN_TEX_SIZE;
    const z1 = Math.max(0, Math.min(maxIdx, iz)) * LANTERN_TEX_SIZE;
    const z2 = Math.max(0, Math.min(maxIdx, iz + 1)) * LANTERN_TEX_SIZE;
    const z3 = Math.max(0, Math.min(maxIdx, iz + 2)) * LANTERN_TEX_SIZE;

    const tx2 = tx * tx;
    const tx3 = tx2 * tx;
    const omx = 1 - tx;
    const wx0 = (omx * omx * omx) / 6;
    const wx1 = (3 * tx3 - 6 * tx2 + 4) / 6;
    const wx2 = (-3 * tx3 + 3 * tx2 + 3 * tx + 1) / 6;
    const wx3 = tx3 / 6;

    const tz2 = tz * tz;
    const tz3 = tz2 * tz;
    const omz = 1 - tz;
    const wz0 = (omz * omz * omz) / 6;
    const wz1 = (3 * tz3 - 6 * tz2 + 4) / 6;
    const wz2 = (-3 * tz3 + 3 * tz2 + 3 * tz + 1) / 6;
    const wz3 = tz3 / 6;

    const g = this.smoothCursorGrid;
    const r0 = g[z0 + x0] * wx0 + g[z0 + x1] * wx1 + g[z0 + x2] * wx2 + g[z0 + x3] * wx3;
    const r1 = g[z1 + x0] * wx0 + g[z1 + x1] * wx1 + g[z1 + x2] * wx2 + g[z1 + x3] * wx3;
    const r2 = g[z2 + x0] * wx0 + g[z2 + x1] * wx1 + g[z2 + x2] * wx2 + g[z2 + x3] * wx3;
    const r3 = g[z3 + x0] * wx0 + g[z3 + x1] * wx1 + g[z3 + x2] * wx2 + g[z3 + x3] * wx3;

    return r0 * wz0 + r1 * wz1 + r2 * wz2 + r3 * wz3;
  }

  private hideBrushCursorOverlay(): void {
    this.lastCursorWorldPos = null;
    if (this.cursorVisible) {
      this.cursorVisible = false;
      if (this.cursorOverlayEl) {
        this.cursorOverlayEl.style.display = 'none';
      }
    }
  }

  private projectPointToScreen(x: number, y: number, z: number, width: number, height: number): { sx: number; sy: number } {
    this.cursorProjScratch.set(x, y, z).project(this.camera);
    return {
      sx: (this.cursorProjScratch.x * 0.5 + 0.5) * width,
      sy: (-this.cursorProjScratch.y * 0.5 + 0.5) * height,
    };
  }

  private projectBrushCursorToScreen(
    worldX: number,
    worldY: number,
    worldZ: number,
    radiusCells: number,
    forceShapeUpdate = false
  ): void {
    if (!this.cursorOverlayEl || !this.cursorAnchorEl || !this.cursorShapeGroupEl) return;

    const w = this.renderer.domElement.clientWidth || window.innerWidth;
    const h = this.renderer.domElement.clientHeight || window.innerHeight;
    const outerR = Math.max(0.2, (radiusCells + 0.5) * BLOCK_WORLD_SIZE);

    const center = this.projectPointToScreen(worldX, worldY, worldZ, w, h);
    const pxPlus = this.projectPointToScreen(worldX + outerR, worldY, worldZ, w, h);
    const pxMinus = this.projectPointToScreen(worldX - outerR, worldY, worldZ, w, h);
    const pzPlus = this.projectPointToScreen(worldX, worldY, worldZ + outerR, w, h);
    const pzMinus = this.projectPointToScreen(worldX, worldY, worldZ - outerR, w, h);

    // Sub-pixel GPU compositor translation (zero layout, zero paint, zero WebGL swap-chain delay!)
    this.cursorAnchorEl.style.transform = `translate3d(${center.sx.toFixed(2)}px, ${center.sy.toFixed(2)}px, 0)`;

    const a = (pxPlus.sx - pxMinus.sx) * 0.005; // 0.5 / 100 (SVG base circle r=100)
    const b = (pxPlus.sy - pxMinus.sy) * 0.005;
    const c = (pzPlus.sx - pzMinus.sx) * 0.005;
    const d = (pzPlus.sy - pzMinus.sy) * 0.005;

    const [la, lb, lc, ld] = this.lastCursorMatrix;
    if (
      forceShapeUpdate ||
      !this.cursorVisible ||
      Math.abs(a - la) + Math.abs(b - lb) + Math.abs(c - lc) + Math.abs(d - ld) > 0.006
    ) {
      this.lastCursorMatrix = [a, b, c, d];
      this.cursorShapeGroupEl.setAttribute(
        'transform',
        `matrix(${a.toFixed(4)} ${b.toFixed(4)} ${c.toFixed(4)} ${d.toFixed(4)} 0 0)`
      );
    }

    if (!this.cursorVisible) {
      this.cursorVisible = true;
      this.cursorOverlayEl.style.display = 'block';
    }
  }

  public setBrushCursor(wx: number | null, wz: number | null, world: ChunkedWorld, radiusCells: number): void {
    if (wx === null || wz === null) {
      this.setBrushCursorWorld(null, null, world, radiusCells);
      return;
    }
    this.setBrushCursorWorld(
      cellToWorldX(wx) + BLOCK_WORLD_SIZE * 0.5,
      cellToWorldZ(wz) + BLOCK_WORLD_SIZE * 0.5,
      world,
      radiusCells
    );
  }

  public setBrushCursorWorld(
    worldX: number | null,
    worldZ: number | null,
    world: ChunkedWorld,
    radiusCells: number,
    worldYOverride?: number
  ): void {
    this.clearPlacementPreview();
    if (worldX === null || worldZ === null) {
      this.hideBrushCursorOverlay();
      return;
    }
    const wx = worldToCellCoord(worldX);
    const wz = worldToCellCoord(worldZ);
    if (!world.isWithinPlayableBounds(wx, wz)) {
      this.hideBrushCursorOverlay();
      return;
    }

    const hitY = worldYOverride ?? this.sampleMacroSmoothSurfaceY(world, worldX, worldZ);
    this.lastCursorWorldPos = { x: worldX, y: hitY, z: worldZ, radiusCells };
    this.projectBrushCursorToScreen(worldX, hitY, worldZ, radiusCells, false);
  }

  public refreshCursorRadius(world: ChunkedWorld, radiusCells: number): void {
    if (this.cursorVisible && this.lastCursorWorldPos) {
      this.lastCursorWorldPos.radiusCells = radiusCells;
      this.projectBrushCursorToScreen(
        this.lastCursorWorldPos.x,
        this.lastCursorWorldPos.y,
        this.lastCursorWorldPos.z,
        radiusCells,
        true
      );
    } else {
      void world;
    }
  }

  public scheduleWorldSync(world: ChunkedWorld, paintOnly = false): void {
    if (this.pendingWorldSync === world) {
      this.pendingSyncPaintOnly = this.pendingSyncPaintOnly && paintOnly;
    } else {
      this.pendingWorldSync = world;
      this.pendingSyncPaintOnly = paintOnly;
    }
  }

  public setPlacementPreview(
    prefabId: string | null,
    wx: number | null,
    wz: number | null,
    rotationQuarterTurns: 0 | 1 | 2 | 3,
    world: ChunkedWorld,
    materialPackId?: MaterialPackId
  ): void {
    this.hideBrushCursorOverlay();
    if (!prefabId || wx === null || wz === null || !world.isWithinPlayableBounds(wx, wz)) {
      this.clearPlacementPreview();
      return;
    }

    const meta = getPrefabMetadata(prefabId);
    if (!meta) {
      this.clearPlacementPreview();
      return;
    }

    const resolved = resolvePlacementTarget(world, meta, wx, wz, this.activeSeason);
    const baseVariantId =
      meta.isModularTimber && resolved.stackLevel > 0 && this.propCatalog.getGeometry(`${prefabId}_upper`)
        ? `${prefabId}_upper`
        : prefabId;
    const packSuffix =
      meta.isModularTimber && materialPackId && materialPackId !== DEFAULT_MATERIAL_PACK_ID
        ? `@${materialPackId}`
        : '';
    const previewVariantId = `${baseVariantId}${packSuffix}`;
    const geo = this.propCatalog.getGeometry(previewVariantId) ?? this.propCatalog.getGeometry(prefabId);
    if (!geo) {
      this.clearPlacementPreview();
      return;
    }

    if (!this.ghostPreviewMesh || this.ghostPrefabId !== previewVariantId) {
      this.clearPlacementPreview();
      this.ghostPreviewMesh = new THREE.Mesh(geo, this.ghostMaterial);
      this.ghostPreviewMesh.renderOrder = 9;
      this.ghostPrefabId = previewVariantId;
      this.scene.add(this.ghostPreviewMesh);
    }

    this.ghostMaterial.color.set(resolved.valid ? '#9effb8' : '#ff857a');

    if (meta.isModularTimber) {
      const baseY = stepsToWorldY(resolved.baseYSteps);
      this.ghostPreviewMesh.position.set(
        cellToWorldX(resolved.wx) + BLOCK_WORLD_SIZE,
        baseY,
        cellToWorldZ(resolved.wz) + BLOCK_WORLD_SIZE
      );
    } else {
      const h = world.getHeight(resolved.wx, resolved.wz);
      const w = world.getWaterLevel(resolved.wx, resolved.wz);
      const onWater = w > h && (meta.surfaceRule === 'water_only' || meta.surfaceRule === 'shore_or_shallow');
      const baseY = onWater ? waterStepsToWorldY(w) + 0.02 : stepsToWorldY(h);
      this.ghostPreviewMesh.position.set(
        cellToWorldX(resolved.wx) + BLOCK_WORLD_SIZE * 0.5,
        baseY,
        cellToWorldZ(resolved.wz) + BLOCK_WORLD_SIZE * 0.5
      );
    }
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

  public getEntityAnchorWorldPos(world: ChunkedWorld, entity: PlacedEntity): THREE.Vector3 {
    const meta = getPrefabMetadata(entity.prefabId);
    const h = world.getHeight(entity.wx, entity.wz);
    const w = world.getWaterLevel(entity.wx, entity.wz);
    const overWater = w > h;

    let baseY = stepsToWorldY(h);
    if (meta?.isModularTimber && entity.baseYSteps !== undefined) {
      baseY = stepsToWorldY(entity.baseYSteps);
    } else if (entity.prefabId === 'lily_pad' || entity.prefabId === 'rowboat') {
      baseY = overWater ? waterStepsToWorldY(w) + 0.01 : stepsToWorldY(h);
    } else if (entity.prefabId === 'wood_bridge' || entity.prefabId === 'wooden_pier') {
      baseY = overWater ? waterStepsToWorldY(w) + 0.04 : stepsToWorldY(h);
    }

    const offset = meta?.isModularTimber ? BLOCK_WORLD_SIZE : BLOCK_WORLD_SIZE * 0.5;
    return new THREE.Vector3(cellToWorldX(entity.wx) + offset, baseY, cellToWorldZ(entity.wz) + offset);
  }

  public getPlacementWorldPos(
    world: ChunkedWorld,
    prefabId: string,
    wx: number,
    wz: number
  ): THREE.Vector3 | null {
    const meta = getPrefabMetadata(prefabId);
    if (!meta) return null;
    const resolved = resolvePlacementTarget(world, meta, wx, wz, this.activeSeason);
    if (meta.isModularTimber) {
      return new THREE.Vector3(
        cellToWorldX(resolved.wx) + BLOCK_WORLD_SIZE,
        stepsToWorldY(resolved.baseYSteps),
        cellToWorldZ(resolved.wz) + BLOCK_WORLD_SIZE
      );
    }
    const h = world.getHeight(resolved.wx, resolved.wz);
    const w = world.getWaterLevel(resolved.wx, resolved.wz);
    const onWater = w > h && (meta.surfaceRule === 'water_only' || meta.surfaceRule === 'shore_or_shallow');
    const baseY = onWater ? waterStepsToWorldY(w) + 0.02 : stepsToWorldY(h);
    return new THREE.Vector3(
      cellToWorldX(resolved.wx) + BLOCK_WORLD_SIZE * 0.5,
      baseY,
      cellToWorldZ(resolved.wz) + BLOCK_WORLD_SIZE * 0.5
    );
  }

  public pickPlacedEntityAtNdc(ndcX: number, ndcY: number): PlacedEntity | null {
    if (this.isArchipelagoMode() || this.pickablePropBatches.length === 0) return null;
    this.ndcScratch.set(ndcX, ndcY);
    this.entityRaycaster.setFromCamera(this.ndcScratch, this.camera);

    let closestDist = Infinity;
    let closestEnt: PlacedEntity | null = null;

    for (const entry of this.pickablePropBatches) {
      const hits = this.entityRaycaster.intersectObject(entry.mesh, false);
      if (hits.length > 0 && hits[0].instanceId !== undefined && hits[0].distance < closestDist) {
        const ent = entry.entities[hits[0].instanceId];
        if (ent && !ent.autoGenerated) {
          closestDist = hits[0].distance;
          closestEnt = ent;
        }
      }
    }
    return closestEnt;
  }

  public setSelectedEntity(entity: PlacedEntity | null, world: ChunkedWorld | null = null): void {
    this.selectedEntity = entity ? { ...entity } : null;
    this.selectedEntityWorld = entity ? (world ?? this.cachedWorldRef) : null;
    this.updateSelectionGizmoOverlay();
  }

  public getSelectedEntity(): PlacedEntity | null {
    return this.selectedEntity;
  }

  public updateSelectionGizmoOverlay(): void {
    if (!this.gizmoOverlayEl) return;
    if (!this.selectedEntity || !this.selectedEntityWorld || this.isArchipelagoMode()) {
      this.gizmoOverlayEl.style.display = 'none';
      return;
    }

    const w = this.renderer.domElement.clientWidth || window.innerWidth;
    const h = this.renderer.domElement.clientHeight || window.innerHeight;
    const anchor = this.getEntityAnchorWorldPos(this.selectedEntityWorld, this.selectedEntity);

    // Project 3D perspective ring around the selected entity's base
    const meta = getPrefabMetadata(this.selectedEntity.prefabId);
    const ringR = meta?.isModularTimber
      ? 0.42
      : Math.max(0.28, (meta?.clearanceRadiusCells ?? 1) * BLOCK_WORLD_SIZE * 0.72);
    const baseScreen = this.projectPointToScreen(anchor.x, anchor.y + 0.03, anchor.z, w, h);
    const pxPlus = this.projectPointToScreen(anchor.x + ringR, anchor.y + 0.03, anchor.z, w, h);
    const pxMinus = this.projectPointToScreen(anchor.x - ringR, anchor.y + 0.03, anchor.z, w, h);
    const pzPlus = this.projectPointToScreen(anchor.x, anchor.y + 0.03, anchor.z + ringR, w, h);
    const pzMinus = this.projectPointToScreen(anchor.x, anchor.y + 0.03, anchor.z - ringR, w, h);

    if (this.gizmoRingAnchorEl && this.gizmoRingShapeEl) {
      this.gizmoRingAnchorEl.style.transform = `translate3d(${baseScreen.sx.toFixed(1)}px, ${baseScreen.sy.toFixed(1)}px, 0)`;
      const a = (pxPlus.sx - pxMinus.sx) * 0.005;
      const b = (pxPlus.sy - pxMinus.sy) * 0.005;
      const c = (pzPlus.sx - pzMinus.sx) * 0.005;
      const d = (pzPlus.sy - pzMinus.sy) * 0.005;
      this.gizmoRingShapeEl.setAttribute(
        'transform',
        `matrix(${a.toFixed(4)} ${b.toFixed(4)} ${c.toFixed(4)} ${d.toFixed(4)} 0 0)`
      );
    }

    const projectedRingPx = Math.max(
      Math.hypot(pxPlus.sx - pxMinus.sx, pxPlus.sy - pxMinus.sy) * 0.5,
      Math.hypot(pzPlus.sx - pzMinus.sx, pzPlus.sy - pzMinus.sy) * 0.5
    );
    const arrowDistPx = Math.max(46, Math.min(76, projectedRingPx + 24));
    const center = this.projectPointToScreen(anchor.x, anchor.y + 0.22, anchor.z, w, h);

    const arrowAngles: number[] = [];
    for (const item of this.gizmoArrowEls) {
      const tip = this.projectPointToScreen(
        anchor.x + item.dx * 0.6,
        anchor.y + 0.22,
        anchor.z + item.dz * 0.6,
        w,
        h
      );
      const vx = tip.sx - center.sx;
      const vy = tip.sy - center.sy;
      const len = Math.max(0.001, Math.hypot(vx, vy));
      const ux = vx / len;
      const uy = vy / len;
      const angleRad = Math.atan2(uy, ux);
      arrowAngles.push(angleRad);
      const deg = (angleRad * 180) / Math.PI;
      const bx = center.sx + ux * arrowDistPx;
      const by = center.sy + uy * arrowDistPx;
      item.el.style.transform = `translate3d(${bx.toFixed(1)}px, ${by.toFixed(1)}px, 0) translate(-50%, -50%)`;
      const svg = item.el.firstElementChild as HTMLElement | null;
      if (svg) svg.style.transform = `rotate(${deg.toFixed(1)}deg)`;
    }

    // Place Rotate along the topmost bisector and Delete along the bottommost bisector so neither overlaps arrows
    if ((this.gizmoRotateEl || this.gizmoDeleteEl) && arrowAngles.length === 4) {
      const sorted = [...arrowAngles].sort((a, b) => a - b);
      let bestBisector = -Math.PI / 2;
      let bestScore = Infinity;
      for (let i = 0; i < 4; i++) {
        const a0 = sorted[i];
        const a1 = i < 3 ? sorted[i + 1] : sorted[0] + Math.PI * 2;
        const mid = (a0 + a1) * 0.5;
        // Prefer the bisector closest to straight up (-PI/2)
        let diff = mid - -Math.PI / 2;
        while (diff > Math.PI) diff -= Math.PI * 2;
        while (diff < -Math.PI) diff += Math.PI * 2;
        if (Math.abs(diff) < bestScore) {
          bestScore = Math.abs(diff);
          bestBisector = mid;
        }
      }
      const rotDistPx = arrowDistPx + 12;
      if (this.gizmoRotateEl) {
        const rx = center.sx + Math.cos(bestBisector) * rotDistPx;
        const ry = center.sy + Math.sin(bestBisector) * rotDistPx;
        this.gizmoRotateEl.style.transform = `translate3d(${rx.toFixed(1)}px, ${ry.toFixed(1)}px, 0) translate(-50%, -50%)`;
      }
      if (this.gizmoDeleteEl) {
        const opp = bestBisector + Math.PI;
        const dx = center.sx + Math.cos(opp) * rotDistPx;
        const dy = center.sy + Math.sin(opp) * rotDistPx;
        this.gizmoDeleteEl.style.transform = `translate3d(${dx.toFixed(1)}px, ${dy.toFixed(1)}px, 0) translate(-50%, -50%)`;
      }
    }

    this.gizmoOverlayEl.style.display = 'block';
  }

  public setHoldRotateOverlay(worldPos: THREE.Vector3 | null, quarterTurns: 0 | 1 | 2 | 3 = 0): void {
    this.holdCompassState = worldPos ? { worldPos: worldPos.clone(), quarterTurns } : null;
    this.updateHoldCompassOverlay();
  }

  public getBestQuarterTurnTowardScreenPoint(
    worldPos: THREE.Vector3,
    clientX: number,
    clientY: number
  ): 0 | 1 | 2 | 3 {
    const w = this.renderer.domElement.clientWidth || window.innerWidth;
    const h = this.renderer.domElement.clientHeight || window.innerHeight;
    const center = this.projectPointToScreen(worldPos.x, worldPos.y + 0.16, worldPos.z, w, h);
    const dx = clientX - center.sx;
    const dy = clientY - center.sy;
    const dLen = Math.max(0.001, Math.hypot(dx, dy));
    const ux = dx / dLen;
    const uy = dy / dLen;

    let bestQ: 0 | 1 | 2 | 3 = 0;
    let bestDot = -Infinity;
    for (let q = 0; q < 4; q++) {
      const rotY = (q * Math.PI) / 2;
      const tip = this.projectPointToScreen(
        worldPos.x + Math.sin(rotY) * 0.7,
        worldPos.y + 0.16,
        worldPos.z + Math.cos(rotY) * 0.7,
        w,
        h
      );
      const tx = tip.sx - center.sx;
      const ty = tip.sy - center.sy;
      const tLen = Math.max(0.001, Math.hypot(tx, ty));
      const dot = (tx / tLen) * ux + (ty / tLen) * uy;
      if (dot > bestDot) {
        bestDot = dot;
        bestQ = q as 0 | 1 | 2 | 3;
      }
    }
    return bestQ;
  }

  private updateHoldCompassOverlay(): void {
    if (!this.holdCompassEl) return;
    if (!this.holdCompassState || this.isArchipelagoMode()) {
      this.holdCompassEl.style.display = 'none';
      return;
    }

    const w = this.renderer.domElement.clientWidth || window.innerWidth;
    const h = this.renderer.domElement.clientHeight || window.innerHeight;
    const { worldPos, quarterTurns } = this.holdCompassState;
    const center = this.projectPointToScreen(worldPos.x, worldPos.y + 0.16, worldPos.z, w, h);

    // Project the piece's actual 3D forward vector (+Z rotated by quarterTurns * 90°) to screen space!
    const rotY = (quarterTurns * Math.PI) / 2;
    const fx = Math.sin(rotY);
    const fz = Math.cos(rotY);
    const tip = this.projectPointToScreen(worldPos.x + fx * 0.7, worldPos.y + 0.16, worldPos.z + fz * 0.7, w, h);
    const deg = (Math.atan2(tip.sy - center.sy, tip.sx - center.sx) * 180) / Math.PI;

    this.holdCompassEl.style.transform = `translate3d(${center.sx.toFixed(1)}px, ${center.sy.toFixed(1)}px, 0) translate(-50%, -50%)`;
    if (this.holdCompassPointerEl) {
      this.holdCompassPointerEl.setAttribute('transform', `rotate(${deg.toFixed(1)})`);
    }
    if (this.holdCompassLabelEl) {
      this.holdCompassLabelEl.textContent = `${quarterTurns * 90}°`;
    }
    this.holdCompassEl.style.display = 'block';
  }

  private clearChunkMeshes(): void {
    for (const m of this.chunkMeshes.values()) {
      this.chunkGroup.remove(m);
      m.geometry.dispose();
    }
    this.chunkMeshes.clear();
  }

  public isArchipelagoMode(): boolean {
    return this.archipelagoScene !== null;
  }

  public showArchipelago(islands: ReadonlyArray<SavedIslandRecord>): ArchipelagoIslandMarker[] {
    this.clearPlacementPreview();
    this.hideBrushCursorOverlay();
    this.setSelectedEntity(null);
    this.setHoldRotateOverlay(null);
    this.hoveredArchIslandId = null;
    this.archHoverOpacity = 0;
    this.archHoverHaloMesh.visible = false;
    this.cameraArrivalTween = null;

    const aspect = window.innerWidth / Math.max(1, window.innerHeight);
    const built = buildArchipelagoScene(islands, aspect);
    this.archipelagoScene = built;
    this.propScaleMultiplier = built.propMiniatureScale;

    this.cameraTarget.set(
      built.layout.cameraTargetX,
      built.layout.cameraTargetY,
      built.layout.cameraTargetZ
    );
    this.cameraDistance = built.layout.cameraDistance;
    this.cameraPolar = built.layout.cameraPolarRad;
    this.cameraAzimuth = built.layout.cameraAzimuthRad;
    this.updateCameraTransform();

    this.clearChunkMeshes();
    built.world.markAllChunksDirty();
    this.syncWorld(built.world);
    this.applyLightingState(this.currentLighting);
    return built.markers;
  }

  public enterIslandEditMode(
    world: ChunkedWorld,
    animateArrival = true,
    savedResidents?: ReadonlyArray<PersistentResident>,
    biomeId: IslandBiomeId = DEFAULT_BIOME_ID
  ): void {
    this.archipelagoScene = null;
    this.activeBiomeId = biomeId;
    this.weatherController.setBiomeAndSeason(this.activeBiomeId, this.activeSeason);
    this.hoveredArchIslandId = null;
    this.archHoverOpacity = 0;
    this.archHoverHaloMesh.visible = false;
    this.propScaleMultiplier = 1.0;
    this.clearPlacementPreview();
    this.hideBrushCursorOverlay();
    this.setSelectedEntity(null);
    this.setHoldRotateOverlay(null);

    this.cameraTarget.set(0, 2.2, 0);
    this.cameraAzimuth = THREE.MathUtils.degToRad(38);
    if (animateArrival) {
      this.cameraDistance = 32.5;
      this.cameraPolar = THREE.MathUtils.degToRad(42);
      this.cameraArrivalTween = {
        elapsed: 0,
        duration: 0.58,
        fromDist: 32.5,
        toDist: 23.5,
        fromPolar: THREE.MathUtils.degToRad(42),
        toPolar: THREE.MathUtils.degToRad(50),
      };
    } else {
      this.cameraArrivalTween = null;
      this.cameraDistance = 23.5;
      this.cameraPolar = THREE.MathUtils.degToRad(50);
    }
    this.updateCameraTransform();
    this.clearChunkMeshes();
    world.markAllChunksDirty();
    this.syncWorld(world);
    this.villagerSystem.hydrateFromWorld(world, savedResidents, true);
    this.applyLightingState(this.currentLighting);
  }

  private rebuildCombinedLightEmitters(): void {
    const seasonal = this.isArchipelagoMode() ? [] : this.seasonalDecorations.getLightEmitters();
    this.lightEmitters = [...this.baseLightEmitters, ...seasonal];
    this.beaconMaterial.color.set(this.activeSeason === 'halloween' ? '#67f5a3' : '#ffe999');
  }

  public getActiveSeason(): SeasonThemeId {
    return this.activeSeason;
  }

  public setActiveSeason(season: SeasonThemeId): void {
    this.activeSeason = season;
    this.weatherController.setBiomeAndSeason(this.activeBiomeId, season);
    this.villagerSystem.setActiveSeason(season);
    const inIsland = !this.isArchipelagoMode();
    this.seasonalDecorations.syncFromWorld(this.cachedWorldRef, this.activeSeason, inIsland, this.activeBiomeId);
    this.seasonalSkyLife.syncFromWorld(this.cachedWorldRef, this.activeSeason, inIsland);
    this.rebuildCombinedLightEmitters();
    this.refreshLightsForQualityAndView(true);
    this.applyLightingState(this.currentLighting);
  }

  public getWeatherState(): WeatherState {
    return this.weatherController.getState();
  }

  public setForcedWeather(weather: WeatherType | null): void {
    if (weather) {
      this.weatherController = new WeatherController(this.activeBiomeId, weather);
      this.weatherController.setBiomeAndSeason(this.activeBiomeId, this.activeSeason);
      this.applyLightingState(this.currentLighting);
    }
  }

  public exportResidents(): PersistentResident[] {
    return this.villagerSystem?.exportResidents() ?? [];
  }

  public getPopulationStats(): PopulationStats {
    return this.villagerSystem.getPopulationStats();
  }

  public setOnResidentsChanged(cb: (() => void) | undefined): void {
    if (this.villagerSystem) {
      this.villagerSystem.onResidentsChanged = cb;
    }
  }

  public cancelCameraTween(): void {
    this.cameraArrivalTween = null;
  }

  public pickArchipelagoIslandAtNdc(ndcX: number, ndcY: number): string | null {
    if (!this.archipelagoScene) return null;
    const rayOrigin = this.camera.position;
    const farPoint = new THREE.Vector3(ndcX, ndcY, 0.5).unproject(this.camera);
    const dir = farPoint.sub(rayOrigin).normalize();
    return pickArchipelagoIsland(rayOrigin, dir, this.archipelagoScene);
  }

  public setHoveredArchipelagoIsland(slotId: string | null): void {
    if (!this.archipelagoScene) {
      this.hoveredArchIslandId = null;
      return;
    }
    this.hoveredArchIslandId = slotId;
    if (slotId) {
      const marker = this.archipelagoScene.markers.find((m) => m.slotId === slotId);
      if (marker) {
        const seaY = waterStepsToWorldY(SEA_LEVEL_STEPS);
        this.archHoverHaloMesh.position.set(marker.worldX, seaY + 0.055, marker.worldZ);
        const radius = Math.max(2.6, marker.hitRadiusWorld * 1.42);
        this.archHoverHaloMesh.scale.set(radius, 1, radius);
      }
    }
  }

  public getArchipelagoScreenLabels(): Array<{
    slotId: string;
    name: string;
    highestUnlockedTier: number;
    xPx: number;
    yPx: number;
    visible: boolean;
  }> {
    if (!this.archipelagoScene) return [];
    const w = this.renderer.domElement.clientWidth || window.innerWidth;
    const h = this.renderer.domElement.clientHeight || window.innerHeight;
    const proj = new THREE.Vector3();

    return this.archipelagoScene.markers.map((m) => {
      proj.set(m.worldX, m.labelAnchorWorldY, m.worldZ).project(this.camera);
      const visible = proj.z >= -1 && proj.z <= 1;
      return {
        slotId: m.slotId,
        name: m.name,
        highestUnlockedTier: m.highestUnlockedTier,
        xPx: (proj.x * 0.5 + 0.5) * w,
        yPx: (-proj.y * 0.5 + 0.5) * h,
        visible,
      };
    });
  }

  public getVillagerCount(): number {
    return this.villagerSystem?.getVillagerCount() ?? 0;
  }

  public syncWorld(
    world: ChunkedWorld,
    options?: { interactiveStroke?: boolean; paintOnly?: boolean }
  ): void {
    const interactiveStroke = Boolean(options?.interactiveStroke);
    const paintOnly = Boolean(options?.paintOnly);

    if (this.cachedWorldRef !== world) {
      this.clearChunkMeshes();
      world.markAllChunksDirty();
      this.lastSyncedWorldVersion = -1;
      this.deferredStrokeFinalization = false;
      this.cachedWorldRef = world;
    }

    const alreadySyncedVersion =
      world.versionCounter === this.lastSyncedWorldVersion && this.chunkMeshes.size > 0;
    if (alreadySyncedVersion && (!this.deferredStrokeFinalization || interactiveStroke)) {
      return;
    }

    const dirtyChunks = world.consumeDirtyChunks();
    if (
      dirtyChunks.length === 0 &&
      alreadySyncedVersion &&
      (!this.deferredStrokeFinalization || interactiveStroke)
    ) {
      return;
    }

    for (const chunk of dirtyChunks) {
      const key = ChunkedWorld.chunkKey(chunk.cx, chunk.cz);
      const existing = this.chunkMeshes.get(key);
      const newGeo = buildChunkTerrainGeometry(
        world,
        chunk,
        this.archipelagoScene ? this.archipelagoScene.resolveBiomeAt : this.activeBiomeId
      );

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

    if (interactiveStroke) {
      // Fast mid-drag path: skip heavy O(N) lightmap/villager rebuilds until pointerup so Large brushes stay 120fps!
      if (!paintOnly) {
        this.rebuildInstancedProps(world);
        this.waterSystem.syncFromWorld(world);
        this.bakeSmoothCursorHeightfield(world);
      }
      this.deferredStrokeFinalization = true;
    } else {
      const inIsland = !this.isArchipelagoMode();
      this.rebuildInstancedProps(world);
      this.villagerSystem.setActiveSeason(this.activeSeason);
      this.seasonalDecorations.syncFromWorld(world, this.activeSeason, inIsland, this.activeBiomeId);
      this.seasonalSkyLife.syncFromWorld(world, this.activeSeason, inIsland);
      this.rebuildCombinedLightEmitters();
      this.refreshLightsForQualityAndView(true);
      this.waterSystem.syncFromWorld(world);
      this.bakeSmoothCursorHeightfield(world);
      this.villagerSystem.syncFromWorld(world, inIsland);
      this.renderer.shadowMap.needsUpdate = true;
      this.deferredStrokeFinalization = false;
    }

    this.lastSyncedWorldVersion = world.versionCounter;
    if (this.pendingWorldSync === world) {
      this.pendingWorldSync = null;
      this.pendingSyncPaintOnly = false;
    }
  }

  private rebuildInstancedProps(world: ChunkedWorld): void {
    for (const batch of this.instancedBatches) {
      this.propGroup.remove(batch);
      batch.dispose();
    }
    this.instancedBatches.length = 0;
    this.pickablePropBatches.length = 0;
    this.rotorBatch = null;
    this.beaconBatch = null;
    this.rotorStates = [];
    this.chimneyOrigins = [];
    this.baseLightEmitters = [];
    this.lightEmitters = [];
    const beaconMatrices: THREE.Matrix4[] = [];

    const byGeometryKey = new Map<string, PlacedEntity[]>();
    const colorScratch = new THREE.Color();
    const isMiniature = this.propScaleMultiplier < 0.99;

    const resolveGeoKeyForEntity = (ent: PlacedEntity): string => {
      const layer = ent.stackLevel ?? 0;
      if (!isMiniature && ent.prefabId === 'timber_deck') {
        const curBase = ent.baseYSteps ?? world.getHeight(ent.wx, ent.wz);
        let mask = 0;
        const dirs: ReadonlyArray<[number, number, number]> = [
          [0, -2, 1], // N (-Z)
          [2, 0, 2],  // E (+X)
          [0, 2, 4],  // S (+Z)
          [-2, 0, 8], // W (-X)
        ];
        for (const [dx, dz, bit] of dirs) {
          const stackN = world.getEntitiesAt(ent.wx + dx, ent.wz + dz);
          for (const nEnt of stackN) {
            const nMeta = getPrefabMetadata(nEnt.prefabId);
            if (!nMeta?.isModularTimber) continue;
            const nBase = nEnt.baseYSteps ?? world.getHeight(nEnt.wx, nEnt.wz);
            if (Math.abs(nBase - curBase) <= 2) {
              mask |= bit;
              break;
            }
          }
        }
        const baseDeckKey = layer > 0 ? `timber_deck_upper_${mask}` : `timber_deck_${mask}`;
        return ent.materialPackId && ent.materialPackId !== DEFAULT_MATERIAL_PACK_ID
          ? `${baseDeckKey}@${ent.materialPackId}`
          : baseDeckKey;
      }
      let baseKey = ent.prefabId;
      if (
        layer > 0 &&
        (ent.prefabId === 'timber_room' || ent.prefabId === 'timber_door' || ent.prefabId === 'timber_arch')
      ) {
        baseKey = `${ent.prefabId}_upper`;
      }
      const meta = getPrefabMetadata(ent.prefabId);
      if (meta?.isModularTimber && ent.materialPackId && ent.materialPackId !== DEFAULT_MATERIAL_PACK_ID) {
        return `${baseKey}@${ent.materialPackId}`;
      }
      return baseKey;
    };

    for (const ent of world.getAllEntities()) {
      const geoKey = resolveGeoKeyForEntity(ent);
      let bucket = byGeometryKey.get(geoKey);
      if (!bucket) {
        bucket = [];
        byGeometryKey.set(geoKey, bucket);
      }
      bucket.push(ent);
    }

    const dummy = new THREE.Object3D();

    for (const [geoKey, list] of byGeometryKey.entries()) {
      const geo = this.propCatalog.getGeometry(geoKey);
      if (!geo || list.length === 0) continue;

      const samplePrefabId = list[0].prefabId;
      const sampleMeta = getPrefabMetadata(samplePrefabId);
      const isTree = samplePrefabId.endsWith('_tree') || samplePrefabId === 'reeds';
      const mat = isTree
        ? this.swayPropMaterial
        : samplePrefabId === 'lily_pad'
        ? this.floatPropMaterial
        : samplePrefabId === 'rowboat'
        ? this.boatPropMaterial
        : this.staticPropMaterial;

      const instMesh = new THREE.InstancedMesh(geo, mat, list.length);
      instMesh.castShadow = samplePrefabId !== 'lily_pad';
      instMesh.receiveShadow = true;

      const fixedScale =
        Boolean(sampleMeta?.isModularTimber) ||
        samplePrefabId === 'cottage' ||
        samplePrefabId === 'windmill' ||
        samplePrefabId === 'lighthouse' ||
        samplePrefabId === 'gazebo' ||
        samplePrefabId === 'wood_bridge' ||
        samplePrefabId === 'wooden_pier';

      for (let i = 0; i < list.length; i++) {
        const ent = list[i];
        const prefabId = ent.prefabId;
        const h = world.getHeight(ent.wx, ent.wz);
        const w = world.getWaterLevel(ent.wx, ent.wz);
        const overWater = w > h;

        let baseY = stepsToWorldY(h);
        if (sampleMeta?.isModularTimber && ent.baseYSteps !== undefined) {
          baseY = stepsToWorldY(ent.baseYSteps);
        } else if (prefabId === 'lily_pad' || prefabId === 'rowboat') {
          baseY = overWater ? waterStepsToWorldY(w) + 0.01 : stepsToWorldY(h);
        } else if (prefabId === 'wood_bridge' || prefabId === 'wooden_pier') {
          baseY = overWater ? waterStepsToWorldY(w) + 0.04 : stepsToWorldY(h);
        }

        const cellCenterOffset =
          sampleMeta?.isModularTimber && !isMiniature ? BLOCK_WORLD_SIZE : BLOCK_WORLD_SIZE * 0.5;
        const worldX = cellToWorldX(ent.wx) + cellCenterOffset;
        const worldZ = cellToWorldZ(ent.wz) + cellCenterOffset;
        const rotY = (ent.rotationQuarterTurns * Math.PI) / 2;
        const s = (fixedScale ? 1.0 : 0.9 + ent.scaleSeed * 0.18) * this.propScaleMultiplier;

        dummy.position.set(worldX, baseY, worldZ);
        dummy.rotation.set(0, rotY, 0);
        dummy.scale.set(s, s, s);
        dummy.updateMatrix();
        instMesh.setMatrixAt(i, dummy.matrix);

        if (prefabId === 'windmill') {
          const rotorBase = new THREE.Matrix4().copy(dummy.matrix);
          const localOffset = new THREE.Matrix4().makeTranslation(0, 1.28, 0.36);
          rotorBase.multiply(localOffset);
          this.rotorStates.push({
            baseMatrix: rotorBase,
            phase: ent.scaleSeed * Math.PI * 2,
          });
        } else if (prefabId === 'cottage') {
          const chimneyOffset = new THREE.Vector3(0.3, 1.44, -0.22)
            .multiplyScalar(this.propScaleMultiplier)
            .applyAxisAngle(new THREE.Vector3(0, 1, 0), rotY);
          this.chimneyOrigins.push(new THREE.Vector3(worldX, baseY, worldZ).add(chimneyOffset));
          colorScratch.set('#ffaa4c');
          this.baseLightEmitters.push({
            x: worldX,
            y: baseY + 0.82 * this.propScaleMultiplier,
            z: worldZ,
            hex: '#ffaa4c',
            r: colorScratch.r,
            g: colorScratch.g,
            b: colorScratch.b,
            maxInt: 3.4 * (isMiniature ? 0.65 : 1),
            cutoff: 7.5 * (isMiniature ? 0.55 : 1),
            priorityBoost: 2,
          });
        } else if (prefabId === 'timber_room') {
          colorScratch.set('#ffb454');
          this.baseLightEmitters.push({
            x: worldX,
            y: baseY + 0.32 * this.propScaleMultiplier,
            z: worldZ,
            hex: '#ffb454',
            r: colorScratch.r,
            g: colorScratch.g,
            b: colorScratch.b,
            maxInt: 1.75 * (isMiniature ? 0.55 : 1),
            cutoff: 4.8 * (isMiniature ? 0.55 : 1),
            priorityBoost: 1,
          });
        } else if (prefabId === 'lantern') {
          colorScratch.set('#ffbe5c');
          this.baseLightEmitters.push({
            x: worldX,
            y: baseY + 0.55 * this.propScaleMultiplier,
            z: worldZ,
            hex: '#ffbe5c',
            r: colorScratch.r,
            g: colorScratch.g,
            b: colorScratch.b,
            maxInt: 2.4 * (isMiniature ? 0.6 : 1),
            cutoff: 5.5 * (isMiniature ? 0.55 : 1),
            priorityBoost: 0,
          });
        } else if (prefabId === 'lighthouse') {
          beaconMatrices.push(new THREE.Matrix4().copy(dummy.matrix));
          const bHex = this.activeSeason === 'halloween' ? '#52f28a' : '#ffe28a';
          colorScratch.set(bHex);
          this.baseLightEmitters.push({
            x: worldX,
            y: baseY + 1.98 * this.propScaleMultiplier,
            z: worldZ,
            hex: bHex,
            r: colorScratch.r,
            g: colorScratch.g,
            b: colorScratch.b,
            maxInt: 6.2 * (isMiniature ? 0.7 : 1),
            cutoff: 13.5 * (isMiniature ? 0.6 : 1),
            priorityBoost: 8,
            isHighBeacon: true,
          });
        }
      }

      instMesh.instanceMatrix.needsUpdate = true;
      instMesh.computeBoundingSphere();
      this.propGroup.add(instMesh);
      this.instancedBatches.push(instMesh);
      this.pickablePropBatches.push({ mesh: instMesh, entities: list });
    }

    if (beaconMatrices.length > 0) {
      const beaconGeo = this.propCatalog.getGeometry('lighthouse_beacon');
      if (beaconGeo) {
        const bBatch = new THREE.InstancedMesh(beaconGeo, this.beaconMaterial, beaconMatrices.length);
        bBatch.castShadow = false;
        bBatch.receiveShadow = false;
        bBatch.renderOrder = 4;
        for (let i = 0; i < beaconMatrices.length; i++) {
          bBatch.setMatrixAt(i, beaconMatrices[i]);
        }
        bBatch.instanceMatrix.needsUpdate = true;
        this.propGroup.add(bBatch);
        this.instancedBatches.push(bBatch);
        this.beaconBatch = bBatch;
      }
    }

    if (this.rotorStates.length > 0) {
      const rotorGeo = this.propCatalog.getGeometry('windmill_rotor');
      if (rotorGeo) {
        const rBatch = new THREE.InstancedMesh(rotorGeo, this.staticPropMaterial, this.rotorStates.length);
        rBatch.castShadow = true;
        rBatch.receiveShadow = true;
        for (let i = 0; i < this.rotorStates.length; i++) {
          rBatch.setMatrixAt(i, this.rotorStates[i].baseMatrix);
        }
        rBatch.instanceMatrix.needsUpdate = true;
        this.propGroup.add(rBatch);
        this.instancedBatches.push(rBatch);
        this.rotorBatch = rBatch;
      }
    }
  }

  /**
   * Coordinates High Quality (real 3D PointLights + distant overflow lightmap, auto-disabled at Midday!)
   * vs Performance Mode (0 PointLights, 100% O(1) baked lightmap).
   */
  private refreshLightsForQualityAndView(forceRebake: boolean): void {
    const glow = this.currentLighting?.lanternGlowStrength ?? 0;

    // Update top lighthouse lantern prism glow so the light visibly originates from the beacon room!
    this.beaconMaterial.opacity = glow > 0.01 ? Math.min(0.96, 0.25 + glow * 0.75) : 0.0;
    if (this.beaconBatch) {
      this.beaconBatch.visible = glow > 0.01;
    }

    // Daytime optimization (both modes!): 0 visible PointLights and 0 lightmap lookups when glow is off!
    if (glow <= 0.005 || this.lightEmitters.length === 0) {
      for (const pl of this.pointLightPool) {
        pl.visible = false;
      }
      this.sharedShaderUniforms.uLanternStrength.value = 0;
      return;
    }

    if (this.graphicsQuality === 'performance') {
      for (const pl of this.pointLightPool) {
        pl.visible = false;
      }
      if (forceRebake && this.cachedWorldRef) {
        this.bakeLanternLightmap(this.cachedWorldRef, this.lightEmitters);
      }
      this.sharedShaderUniforms.uLanternStrength.value = glow;
      return;
    }

    // HIGH QUALITY MODE: Assign up to 24 real 3D PointLights closest to cameraTarget!
    this.lastLightSortTarget.copy(this.cameraTarget);
    const tx = this.cameraTarget.x;
    const tz = this.cameraTarget.z;

    const sorted = [...this.lightEmitters].sort((a, b) => {
      const da = Math.hypot(a.x - tx, a.z - tz) - a.priorityBoost;
      const db = Math.hypot(b.x - tx, b.z - tz) - b.priorityBoost;
      return da - db;
    });

    const activeCount = Math.min(POINT_LIGHT_POOL_SIZE, sorted.length);
    for (let i = 0; i < POINT_LIGHT_POOL_SIZE; i++) {
      const pl = this.pointLightPool[i];
      pl.visible = true; // Keep fixed pool size visible during Dusk so WebGL never recompiles shaders!
      if (i < activeCount) {
        const em = sorted[i];
        pl.color.set(em.hex);
        pl.intensity = glow * em.maxInt;
        pl.distance = em.cutoff;
        pl.position.set(em.x, em.y, em.z);
      } else {
        pl.intensity = 0;
        pl.distance = 0.01;
        pl.position.set(0, -100, 0);
      }
    }

    // If >24 emitters exist on a huge island, bake ONLY the distant overflow emitters (#25+) into the lightmap!
    if (sorted.length > POINT_LIGHT_POOL_SIZE && this.cachedWorldRef) {
      if (forceRebake) {
        this.bakeLanternLightmap(this.cachedWorldRef, sorted.slice(POINT_LIGHT_POOL_SIZE));
      }
      this.sharedShaderUniforms.uLanternStrength.value = glow;
    } else {
      this.sharedShaderUniforms.uLanternStrength.value = 0;
    }
  }

  private bakeLanternLightmap(world: ChunkedWorld, emitters: LightEmitterSpec[]): void {
    this.lanternTexData.fill(0);
    if (emitters.length === 0) {
      this.lanternTexture.needsUpdate = true;
      return;
    }

    this.lanternFloatAccum.fill(0);
    this.lanternSourceYAccum.fill(0);
    this.lanternWeightAccum.fill(0);
    this.lanternHeightCache.fill(0);

    for (const chunk of world.getAllChunks()) {
      const baseTx = chunk.cx * CHUNK_SIZE + HALF_LANTERN_CELLS;
      const baseTz = chunk.cz * CHUNK_SIZE + HALF_LANTERN_CELLS;
      if (
        baseTx + CHUNK_SIZE <= 0 ||
        baseTx >= LANTERN_TEX_SIZE ||
        baseTz + CHUNK_SIZE <= 0 ||
        baseTz >= LANTERN_TEX_SIZE
      ) {
        continue;
      }
      for (let lz = 0; lz < CHUNK_SIZE; lz++) {
        const tz = baseTz + lz;
        if (tz < 0 || tz >= LANTERN_TEX_SIZE) continue;
        const dstRow = tz * LANTERN_TEX_SIZE;
        const srcRow = lz * CHUNK_SIZE;
        for (let lx = 0; lx < CHUNK_SIZE; lx++) {
          const tx = baseTx + lx;
          if (tx < 0 || tx >= LANTERN_TEX_SIZE) continue;
          this.lanternHeightCache[dstRow + tx] = chunk.heights[srcRow + lx];
        }
      }
    }

    for (const em of emitters) {
      const radCells = Math.ceil(em.cutoff / BLOCK_WORLD_SIZE);
      const centerTx = Math.floor(em.x / BLOCK_WORLD_SIZE) + HALF_LANTERN_CELLS;
      const centerTz = Math.floor(em.z / BLOCK_WORLD_SIZE) + HALF_LANTERN_CELLS;

      const minTx = Math.max(0, centerTx - radCells);
      const maxTx = Math.min(LANTERN_TEX_SIZE - 1, centerTx + radCells);
      const minTz = Math.max(0, centerTz - radCells);
      const maxTz = Math.min(LANTERN_TEX_SIZE - 1, centerTz + radCells);

      const cutoffSq = em.cutoff * em.cutoff;
      const invCutoff4 = 1 / (cutoffSq * cutoffSq);

      for (let tz = minTz; tz <= maxTz; tz++) {
        const wzWorld = (tz - HALF_LANTERN_CELLS + 0.5) * BLOCK_WORLD_SIZE;
        const dz = wzWorld - em.z;
        const dzSq = dz * dz;
        if (dzSq >= cutoffSq) continue;

        const row = tz * LANTERN_TEX_SIZE;
        for (let tx = minTx; tx <= maxTx; tx++) {
          const wxWorld = (tx - HALF_LANTERN_CELLS + 0.5) * BLOCK_WORLD_SIZE;
          const dx = wxWorld - em.x;
          const horizSq = dx * dx + dzSq;
          if (horizSq >= cutoffSq) continue;

          const surfaceY = stepsToWorldY(this.lanternHeightCache[row + tx]);
          const lightHeightDelta = em.y - surfaceY;
          const dy = Math.max(0.45, Math.abs(lightHeightDelta));
          const d3Sq = horizSq + dy * dy;
          if (d3Sq >= cutoffSq) continue;

          const d3 = Math.sqrt(d3Sq);
          const cosIncidence =
            lightHeightDelta > -0.35
              ? Math.max(0.06, Math.min(1.0, Math.max(0.35, lightHeightDelta) / d3))
              : 0.05;
          const rangeFactor = Math.max(0, 1.0 - d3Sq * d3Sq * invCutoff4);
          let atten = ((rangeFactor * rangeFactor) / Math.pow(Math.max(d3, 0.55), 1.5)) * cosIncidence * 1.35;

          if (em.isHighBeacon) {
            // The lighthouse's solid stone gallery deck casts an umbrella shadow right under its own base!
            const horizDist = Math.sqrt(horizSq);
            const galleryShadow = Math.min(1, Math.max(0, (horizDist - 0.55) / 1.05));
            atten *= galleryShadow;
          }

          const cellIdx = row + tx;
          const accIdx = cellIdx * 3;
          const strength = em.maxInt * atten;
          if (strength > 0.0001) {
            this.lanternFloatAccum[accIdx] += em.r * strength;
            this.lanternFloatAccum[accIdx + 1] += em.g * strength;
            this.lanternFloatAccum[accIdx + 2] += em.b * strength;
            this.lanternSourceYAccum[cellIdx] += em.y * strength;
            this.lanternWeightAccum[cellIdx] += strength;
          }
        }
      }
    }

    const scaleToByte = 255 / LANTERN_HDR_RANGE;
    const count = LANTERN_TEX_SIZE * LANTERN_TEX_SIZE;
    for (let i = 0; i < count; i++) {
      const fIdx = i * 3;
      const tIdx = i * 4;
      const wSum = this.lanternWeightAccum[i];
      const sourceY =
        wSum > 0.0001
          ? this.lanternSourceYAccum[i] / wSum
          : stepsToWorldY(this.lanternHeightCache[i]) + 0.55;
      const sourceNorm = Math.min(1, Math.max(0, sourceY / 16.0));
      this.lanternTexData[tIdx] = Math.min(255, Math.round(this.lanternFloatAccum[fIdx] * scaleToByte));
      this.lanternTexData[tIdx + 1] = Math.min(255, Math.round(this.lanternFloatAccum[fIdx + 1] * scaleToByte));
      this.lanternTexData[tIdx + 2] = Math.min(255, Math.round(this.lanternFloatAccum[fIdx + 2] * scaleToByte));
      this.lanternTexData[tIdx + 3] = Math.round(sourceNorm * 255);
    }
    this.lanternTexture.needsUpdate = true;
  }

  private samplePickSurfaceY(world: ChunkedWorld, wx: number, wz: number, includeModularTops: boolean): number {
    const h = world.getHeight(wx, wz);
    const w = world.getWaterLevel(wx, wz);
    let surfY = w > SEA_LEVEL_STEPS && w > h ? waterStepsToWorldY(w) : h > 0 ? stepsToWorldY(h) : -999;

    if (includeModularTops) {
      const topEnt = world.getEntityAt(wx & ~1, wz & ~1);
      if (topEnt) {
        const meta = getPrefabMetadata(topEnt.prefabId);
        if (meta?.isModularTimber && meta.acceptsStackOnTop) {
          const baseSteps = topEnt.baseYSteps ?? h;
          const topY = stepsToWorldY(baseSteps + (meta.stackHeightSteps ?? 4));
          if (topY > surfY) surfY = topY;
        }
      }
    }
    return surfY;
  }

  public pickWorldPoint(
    ndcX: number,
    ndcY: number,
    world: ChunkedWorld,
    includeModularTops = false
  ): { worldX: number; worldY: number; worldZ: number; wx: number; wz: number } | null {
    const rayOrigin = this.camera.position;
    const farPoint = new THREE.Vector3(ndcX, ndcY, 0.5).unproject(this.camera);
    const dir = farPoint.sub(rayOrigin).normalize();

    if (Math.abs(dir.y) < 0.0001) return null;

    const maxTerrainY = stepsToWorldY(MAX_HEIGHT_STEPS) + 2.5;
    let tStart = 0;
    if (rayOrigin.y > maxTerrainY) {
      if (dir.y >= 0) return null;
      tStart = (maxTerrainY - rayOrigin.y) / dir.y;
    }

    const seaY = waterStepsToWorldY(SEA_LEVEL_STEPS);
    const tMax = dir.y < 0 ? Math.min(180, (0 - rayOrigin.y) / dir.y) : 180;

    // Continuous C2 Cubic B-Spline heightfield raycast for sculpt/paint brushes (zero grid quantization!)
    if (!includeModularTops) {
      const stepSize = 0.06;
      let prevT = Math.max(0, tStart);
      for (let t = prevT; t <= tMax; t += stepSize) {
        const px = rayOrigin.x + dir.x * t;
        const py = rayOrigin.y + dir.y * t;
        const pz = rayOrigin.z + dir.z * t;
        const wx = worldToCellCoord(px);
        const wz = worldToCellCoord(pz);
        if (!world.isWithinPlayableBounds(wx, wz)) {
          prevT = t;
          continue;
        }

        const surfY = this.sampleMacroSmoothSurfaceY(world, px, pz);
        if (py <= surfY) {
          let lo = prevT;
          let hi = t;
          for (let iter = 0; iter < 10; iter++) {
            const mid = (lo + hi) * 0.5;
            const mx = rayOrigin.x + dir.x * mid;
            const my = rayOrigin.y + dir.y * mid;
            const mz = rayOrigin.z + dir.z * mid;
            if (my <= this.sampleMacroSmoothSurfaceY(world, mx, mz)) {
              hi = mid;
            } else {
              lo = mid;
            }
          }
          const hitT = (lo + hi) * 0.5;
          const hx = rayOrigin.x + dir.x * hitT;
          const hy = rayOrigin.y + dir.y * hitT;
          const hz = rayOrigin.z + dir.z * hitT;
          const hwx = worldToCellCoord(hx);
          const hwz = worldToCellCoord(hz);
          if (world.isWithinPlayableBounds(hwx, hwz)) {
            return { worldX: hx, worldY: hy, worldZ: hz, wx: hwx, wz: hwz };
          }
        }
        prevT = t;
      }
    } else {
      const stepSize = 0.14;
      for (let t = Math.max(0, tStart); t <= tMax; t += stepSize) {
        const px = rayOrigin.x + dir.x * t;
        const py = rayOrigin.y + dir.y * t;
        const pz = rayOrigin.z + dir.z * t;

        const wx = worldToCellCoord(px);
        const wz = worldToCellCoord(pz);
        if (!world.isWithinPlayableBounds(wx, wz)) continue;

        const surfY = this.samplePickSurfaceY(world, wx, wz, true);
        if (surfY > -100 && py <= surfY) {
          const tMid = Math.max(0, t - stepSize * 0.5);
          const mx = rayOrigin.x + dir.x * tMid;
          const my = rayOrigin.y + dir.y * tMid;
          const mz = rayOrigin.z + dir.z * tMid;
          const mwx = worldToCellCoord(mx);
          const mwz = worldToCellCoord(mz);
          if (world.isWithinPlayableBounds(mwx, mwz) && my <= this.samplePickSurfaceY(world, mwx, mwz, true)) {
            return { worldX: mx, worldY: my, worldZ: mz, wx: mwx, wz: mwz };
          }
          return { worldX: px, worldY: py, worldZ: pz, wx, wz };
        }
      }
    }

    if (dir.y < 0 && rayOrigin.y > seaY) {
      const tSea = (seaY - rayOrigin.y) / dir.y;
      const hx = rayOrigin.x + dir.x * tSea;
      const hz = rayOrigin.z + dir.z * tSea;
      const wx = worldToCellCoord(hx);
      const wz = worldToCellCoord(hz);
      if (world.isWithinPlayableBounds(wx, wz)) {
        return { worldX: hx, worldY: seaY, worldZ: hz, wx, wz };
      }
    }

    return null;
  }

  public pickWorldCell(
    ndcX: number,
    ndcY: number,
    world: ChunkedWorld,
    includeModularTops = false
  ): { wx: number; wz: number } | null {
    const hit = this.pickWorldPoint(ndcX, ndcY, world, includeModularTops);
    return hit ? { wx: hit.wx, wz: hit.wz } : null;
  }

  public handleResize(): void {
    const w = window.innerWidth;
    const h = Math.max(1, window.innerHeight);
    const dpr = this.computeOptimalDpr(w, h);

    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setPixelRatio(dpr);
    this.renderer.setSize(w, h, false);
    this.composer.setSize(w * dpr, h * dpr);

    if (this.cursorVisible && this.lastCursorWorldPos) {
      this.projectBrushCursorToScreen(
        this.lastCursorWorldPos.x,
        this.lastCursorWorldPos.y,
        this.lastCursorWorldPos.z,
        this.lastCursorWorldPos.radiusCells,
        true
      );
    }
    this.updateSelectionGizmoOverlay();
    this.updateHoldCompassOverlay();
  }

  public renderFrame(elapsedSeconds: number): void {
    const rawDtSec = elapsedSeconds - this.lastFrameTime;
    const dt = Math.min(0.1, Math.max(0.001, rawDtSec));
    this.lastFrameTime = elapsedSeconds;

    if (this.pendingWorldSync) {
      const targetWorld = this.pendingWorldSync;
      const paintOnly = this.pendingSyncPaintOnly;
      this.pendingWorldSync = null;
      this.pendingSyncPaintOnly = false;
      this.syncWorld(targetWorld, { interactiveStroke: true, paintOnly });
    }

    if (this.cameraArrivalTween) {
      this.cameraArrivalTween.elapsed += dt;
      const u = Math.min(1, this.cameraArrivalTween.elapsed / this.cameraArrivalTween.duration);
      const ease = 1 - Math.pow(1 - u, 3);
      this.cameraDistance =
        this.cameraArrivalTween.fromDist +
        (this.cameraArrivalTween.toDist - this.cameraArrivalTween.fromDist) * ease;
      this.cameraPolar =
        this.cameraArrivalTween.fromPolar +
        (this.cameraArrivalTween.toPolar - this.cameraArrivalTween.fromPolar) * ease;
      this.updateCameraTransform();
      if (u >= 1) {
        this.cameraArrivalTween = null;
      }
    }

    this.sharedShaderUniforms.uTime.value = elapsedSeconds;
    this.skyDomeMaterial.uniforms.uTime.value = elapsedSeconds;

    if (this.isArchipelagoMode()) {
      const targetOp = this.hoveredArchIslandId ? 1.0 : 0.0;
      const rate = targetOp > this.archHoverOpacity ? 8.5 : 6.5;
      this.archHoverOpacity += (targetOp - this.archHoverOpacity) * Math.min(1, dt * rate);
      this.archHoverHaloMaterial.uniforms.uOpacity.value = this.archHoverOpacity;
      this.archHoverHaloMesh.visible = this.archHoverOpacity > 0.01;
    } else if (this.archHoverHaloMesh.visible) {
      this.archHoverOpacity = 0;
      this.archHoverHaloMesh.visible = false;
    }

    if (this.rotorBatch && this.rotorStates.length > 0) {
      const rotMat = new THREE.Matrix4();
      const outMat = new THREE.Matrix4();
      for (let i = 0; i < this.rotorStates.length; i++) {
        const st = this.rotorStates[i];
        rotMat.makeRotationZ(-elapsedSeconds * 1.1 + st.phase);
        outMat.multiplyMatrices(st.baseMatrix, rotMat);
        this.rotorBatch.setMatrixAt(i, outMat);
      }
      this.rotorBatch.instanceMatrix.needsUpdate = true;
    }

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
        const baseSmokeHex =
          this.activeSeason === 'halloween' && this.currentLighting.lanternGlowStrength > 0.2
            ? '#d9b8ff'
            : '#ffffff';
        puffMat.color.set(baseSmokeHex).lerp(this.currentLighting.skyHorizonColor, 0.28);
        puffMat.opacity = Math.sin(t * Math.PI) * 0.46;
      }
    } else {
      for (const puff of this.smokePuffs) {
        puff.mesh.visible = false;
      }
    }

    this.aquaticLife.update(
      dt,
      elapsedSeconds,
      this.waterSystem,
      this.isArchipelagoMode() ? 0.58 : 1.0
    );
    if (!this.isArchipelagoMode()) {
      this.villagerSystem.update(dt, elapsedSeconds, this.cachedWorldRef, this.timeOfDay);
      const weatherState = this.weatherController.update(dt);
      this.sharedShaderUniforms.uWindStrength.value = weatherState.windStrength;
      this.weatherRenderer.update(dt, elapsedSeconds, this.cameraTarget, weatherState);
      this.seasonalDecorations.update(
        elapsedSeconds,
        this.currentLighting.lanternGlowStrength,
        weatherState.windStrength
      );
      this.seasonalSkyLife.update(dt, elapsedSeconds, this.currentLighting.lanternGlowStrength);
      this.applyLightingState(this.currentLighting);
      if (
        weatherState.current !== this.lastWeatherType ||
        weatherState.thunderTriggered
      ) {
        this.lastWeatherType = weatherState.current;
      }
      this.onWeatherUpdate?.(weatherState);
    } else {
      this.sharedShaderUniforms.uWindStrength.value = 0.55;
      this.weatherRenderer.group.visible = false;
    }
    if (!this.isArchipelagoMode()) {
      this.weatherRenderer.group.visible = true;
    }

    // Apply biome water tinting when viewing an individual island
    const biome = this.isArchipelagoMode() ? null : getBiomeSpec(this.activeBiomeId);
    const wLight = this.waterLightingScratch;
    wLight.sunDirection.copy(this.currentLighting.sunDirection);
    wLight.sunColor.copy(this.currentLighting.sunColor);
    wLight.sunIntensity = this.currentLighting.sunIntensity;
    wLight.hemiSkyColor.copy(this.currentLighting.hemiSkyColor);
    wLight.hemiGroundColor.copy(this.currentLighting.hemiGroundColor);
    wLight.hemiIntensity = this.currentLighting.hemiIntensity;
    wLight.skyZenithColor.copy(this.skyDomeMaterial.uniforms.uZenith.value);
    wLight.skyHorizonColor.copy(this.skyDomeMaterial.uniforms.uHorizon.value);
    wLight.waterShallowColor.copy(this.currentLighting.waterShallowColor);
    wLight.waterDeepColor.copy(this.currentLighting.waterDeepColor);
    wLight.foamColor.copy(this.currentLighting.foamColor);
    wLight.lanternGlowStrength = this.currentLighting.lanternGlowStrength;
    if (biome) {
      wLight.waterShallowColor.setRGB(
        Math.min(1, wLight.waterShallowColor.r * biome.waterShallowTint[0]),
        Math.min(1, wLight.waterShallowColor.g * biome.waterShallowTint[1]),
        Math.min(1, wLight.waterShallowColor.b * biome.waterShallowTint[2])
      );
      wLight.waterDeepColor.setRGB(
        Math.min(1, wLight.waterDeepColor.r * biome.waterDeepTint[0]),
        Math.min(1, wLight.waterDeepColor.g * biome.waterDeepTint[1]),
        Math.min(1, wLight.waterDeepColor.b * biome.waterDeepTint[2])
      );
    }

    this.skyDomeMesh.position.copy(this.camera.position);
    this.waterSystem.update(elapsedSeconds, this.camera, wLight);
    this.composer.render(this.scene, this.camera);
  }

  public dispose(): void {
    this.clearChunkMeshes();
    for (const b of this.instancedBatches) {
      b.dispose();
    }
    this.instancedBatches.length = 0;
    for (const pl of this.pointLightPool) {
      pl.dispose();
    }
    this.aquaticLife.dispose();
    this.villagerSystem.dispose();
    this.weatherRenderer.dispose();
    this.seasonalDecorations.dispose();
    this.seasonalSkyLife.dispose();
    this.propCatalog.dispose();
    this.atlasTexture.dispose();
    this.lanternTexture.dispose();
    this.terrainMaterial.dispose();
    this.staticPropMaterial.dispose();
    this.swayPropMaterial.dispose();
    this.floatPropMaterial.dispose();
    this.boatPropMaterial.dispose();
    this.beaconMaterial.dispose();
    this.ghostMaterial.dispose();
    this.archHoverHaloMesh.geometry.dispose();
    this.archHoverHaloMaterial.dispose();
    this.waterSystem.dispose();
    this.composer.dispose();
    this.renderer.dispose();
    if (this.cursorOverlayEl) {
      this.cursorOverlayEl.remove();
      this.cursorOverlayEl = null;
    }
    if (this.gizmoOverlayEl) {
      this.gizmoOverlayEl.remove();
      this.gizmoOverlayEl = null;
    }
    if (this.holdCompassEl) {
      this.holdCompassEl.remove();
      this.holdCompassEl = null;
    }
  }
}
