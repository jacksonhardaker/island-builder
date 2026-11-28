import * as THREE from 'three';
import { placePrefabCommand } from '../core/tools/PlacementController';
import { TerrainBrushSession } from '../core/tools/TerrainSculptor';
import { ChunkedWorld } from '../core/world/ChunkedWorld';
import { createStarterIsland } from '../core/world/WorldGenerator';
import { SceneManager } from '../render/SceneManager';

export type BenchmarkPresetId =
  | 'starter_midday'
  | 'heavy_midday'
  | 'heavy_sunset'
  | 'heavy_dusk'
  | 'closeup_dusk';

export interface BenchmarkMetricsReport {
  preset: string;
  entityCount: number;
  fullFrameDrawCalls: number;
  fullFrameTriangles: number;
  orbitFrameDrawCalls: number;
  orbitFrameTriangles: number;
  avgOrbitCpuMs: number;
  geometries: number;
  textures: number;
  pointLightsInScene: number;
  terrainVertices: number;
  terrainTriangles: number;
  syncWorldMs: number;
  avgPickCellMs: number;
  pixelRatio: number;
  canvasWidth: number;
  canvasHeight: number;
}

export function buildHeavyStressWorld(): ChunkedWorld {
  const world = createStarterIsland(42);
  world.expandPlayableHalfExtent(112);

  // Deterministically sculpt 3 expanded peninsulas, rolling highlands, and 2 extra ponds
  const raise = new TerrainBrushSession(world, { tool: 'raise', radius: 12 });
  const expansionCenters: Array<[number, number]> = [
    [34, 10], [42, 14], [48, 8], [38, -8], [44, -18],
    [-34, 16], [-42, 22], [-48, 12], [-38, -22], [-46, -12],
    [8, 34], [16, 42], [-10, 36], [-20, 42],
    [12, -32], [22, -38], [-8, -36],
    // Build a tall breezy highland ridge on the east peninsula
    [38, 6], [38, 6], [40, 8], [40, 8], [36, 4],
  ];
  for (const [wx, wz] of expansionCenters) {
    raise.applyAt(wx, wz, true);
  }

  const smooth = new TerrainBrushSession(world, { tool: 'smooth', radius: 8 });
  for (const [wx, wz] of [
    [32, 8], [40, 10], [-34, 16], [10, 34], [14, -32],
  ]) {
    smooth.applyAt(wx, wz, true);
  }

  const pond = new TerrainBrushSession(world, { tool: 'pond', radius: 6 });
  pond.applyAt(38, 12, true);
  pond.applyAt(-38, 18, true);

  // Paint winding cobblestone paths & wooden bridges
  const path = new TerrainBrushSession(world, { tool: 'paint_path', radius: 6 });
  for (let s = -24; s <= 40; s += 3) {
    path.applyAt(s, Math.round(Math.sin(s * 0.12) * 8), true);
    path.applyAt(Math.round(Math.cos(s * 0.1) * 10), s - 6, true);
  }

  // Place buildings & landmarks (cottages, lanterns, windmills, lighthouses, piers, gazebos, rowboats)
  const buildingSpots: Array<[string, number, number, 0 | 1 | 2 | 3]> = [
    ['windmill', -8, -16, 0],
    ['windmill', 38, 4, 3],
    ['windmill', -36, -14, 1],
    ['lighthouse', 24, -12, 1],
    ['lighthouse', 50, 8, 2],
    ['lighthouse', -48, 14, 0],
    ['gazebo', 14, -22, 0],
    ['gazebo', -24, 20, 2],
    ['cottage', 10, -6, 0],
    ['cottage', -12, 8, 1],
    ['cottage', 18, 8, 2],
    ['cottage', 32, -6, 3],
    ['cottage', 42, -16, 0],
    ['cottage', -32, 12, 1],
    ['cottage', -40, 22, 2],
    ['cottage', 8, 30, 0],
    ['cottage', 16, 38, 3],
    ['cottage', -14, 34, 1],
    ['cottage', 14, -30, 2],
    ['cottage', -18, -28, 0],
    ['wooden_pier', 26, 18, 0],
    ['wooden_pier', -28, 26, 1],
    ['wooden_pier', 54, 12, 1],
    ['rowboat', 12, 22, 1],
    ['rowboat', 32, 26, 2],
    ['rowboat', -22, 32, 0],
    ['rowboat', 58, 14, 3],
  ];
  for (const [id, wx, wz, rot] of buildingSpots) {
    placePrefabCommand(world, id, wx, wz, rot);
  }

  // Scatter warm path lanterns along roads & around cottages (~26 lanterns)
  for (let wx = -44; wx <= 48; wx += 6) {
    for (let wz = -36; wz <= 40; wz += 8) {
      if (((wx * 17 + wz * 31) & 3) === 0) {
        placePrefabCommand(world, 'lantern', wx, wz, 0);
      }
    }
  }

  // Densely decorate with diverse flora across the whole island (~320+ flora items)
  const floraCycle = [
    'oak_tree',
    'pine_tree',
    'palm_tree',
    'cherry_tree',
    'willow_tree',
    'wildflowers',
    'wildflowers',
    'coastal_rock',
    'reeds',
    'lily_pad',
  ];
  let idx = 0;
  for (let wz = -52; wz <= 52; wz += 3) {
    for (let wx = -56; wx <= 58; wx += 3) {
      const prefab = floraCycle[idx % floraCycle.length];
      const rot = (idx % 4) as 0 | 1 | 2 | 3;
      idx++;
      placePrefabCommand(world, prefab, wx, wz, rot);
    }
  }

  world.markAllChunksDirty();
  return world;
}

export function applyBenchmarkPreset(
  preset: BenchmarkPresetId,
  sceneManager: SceneManager
): { world: ChunkedWorld; syncWorldMs: number } {
  const isStarter = preset === 'starter_midday';
  const world = isStarter ? createStarterIsland(42) : buildHeavyStressWorld();

  if (preset === 'starter_midday') {
    sceneManager.setTimeOfDay(0.33);
    sceneManager.cameraTarget.set(0, 2.2, 0);
    sceneManager.cameraDistance = 23.5;
    sceneManager.cameraPolar = THREE.MathUtils.degToRad(50);
    sceneManager.cameraAzimuth = THREE.MathUtils.degToRad(38);
  } else if (preset === 'closeup_dusk') {
    sceneManager.setTimeOfDay(0.92);
    sceneManager.cameraTarget.set(0.4, 2.8, -0.7);
    sceneManager.cameraDistance = 12.2;
    sceneManager.cameraPolar = THREE.MathUtils.degToRad(52);
    sceneManager.cameraAzimuth = THREE.MathUtils.degToRad(30);
  } else {
    const tod = preset === 'heavy_sunset' ? 0.67 : preset === 'heavy_dusk' ? 1.0 : 0.33;
    sceneManager.setTimeOfDay(tod);
    sceneManager.cameraTarget.set(1.2, 2.2, 0.8);
    sceneManager.cameraDistance = 35.0;
    sceneManager.cameraPolar = THREE.MathUtils.degToRad(49);
    sceneManager.cameraAzimuth = THREE.MathUtils.degToRad(36);
  }
  sceneManager.updateCameraTransform();

  const t0 = performance.now();
  sceneManager.syncWorld(world);
  const syncWorldMs = Number((performance.now() - t0).toFixed(2));

  return { world, syncWorldMs };
}

export function collectBenchmarkMetrics(
  preset: string,
  world: ChunkedWorld,
  sceneManager: SceneManager,
  syncWorldMs: number
): BenchmarkMetricsReport {
  let pointLightsInScene = 0;
  let terrainVertices = 0;
  let terrainTriangles = 0;

  sceneManager.scene.traverse((obj) => {
    if (obj instanceof THREE.PointLight && obj.visible && obj.intensity > 0) {
      pointLightsInScene++;
    }
    if (obj instanceof THREE.Mesh && obj.parent && obj.material && !Array.isArray(obj.material)) {
      // Count chunk terrain vertices specifically (terrain meshes sit inside the first group added to scene)
      if (obj.receiveShadow && obj.castShadow && obj.geometry.attributes.position && obj.parent.children.length >= 16 && !(obj instanceof THREE.InstancedMesh)) {
        // Distinguish chunkGroup meshes from propGroup by checking absence of rotation/position offset
        if (obj.position.x === 0 && obj.position.y === 0 && obj.position.z === 0) {
          terrainVertices += obj.geometry.attributes.position.count;
          terrainTriangles += (obj.geometry.index?.count ?? 0) / 3;
        }
      }
    }
  });

  // Measure average pickWorldCell latency across 25 screen sample points
  const p0 = performance.now();
  const samples = 25;
  for (let i = 0; i < samples; i++) {
    const nx = ((i % 5) / 4) * 1.2 - 0.6;
    const ny = (Math.floor(i / 5) / 4) * 1.2 - 0.6;
    sceneManager.pickWorldCell(nx, ny, world);
  }
  const avgPickCellMs = Number(((performance.now() - p0) / samples).toFixed(4));

  const renderer = sceneManager.renderer;
  const prevAutoReset = renderer.info.autoReset;
  renderer.info.autoReset = false;

  // 1. Measure full frame (including shadow pass when dirty)
  renderer.shadowMap.needsUpdate = true;
  renderer.info.reset();
  sceneManager.renderFrame(4.2);
  const fullFrameDrawCalls = renderer.info.render.calls;
  const fullFrameTriangles = renderer.info.render.triangles;

  // 2. Measure camera-orbit frame (moving camera without editing terrain)
  const savedAzimuth = sceneManager.cameraAzimuth;
  const orbitIterations = 12;
  let lastOrbitCalls = 0;
  let lastOrbitTris = 0;
  const o0 = performance.now();
  for (let i = 0; i < orbitIterations; i++) {
    sceneManager.cameraAzimuth = savedAzimuth + (i + 1) * 0.015;
    sceneManager.updateCameraTransform();
    renderer.info.reset();
    sceneManager.renderFrame(4.2);
    lastOrbitCalls = renderer.info.render.calls;
    lastOrbitTris = renderer.info.render.triangles;
  }
  const avgOrbitCpuMs = Number(((performance.now() - o0) / orbitIterations).toFixed(3));

  // Restore exact preset camera angle & re-render clean frame for screenshot!
  sceneManager.cameraAzimuth = savedAzimuth;
  sceneManager.updateCameraTransform();
  renderer.shadowMap.needsUpdate = true;
  sceneManager.renderFrame(4.2);
  renderer.info.autoReset = prevAutoReset;

  return {
    preset,
    entityCount: world.getAllEntities().length,
    fullFrameDrawCalls,
    fullFrameTriangles,
    orbitFrameDrawCalls: lastOrbitCalls,
    orbitFrameTriangles: lastOrbitTris,
    avgOrbitCpuMs,
    geometries: renderer.info.memory.geometries,
    textures: renderer.info.memory.textures,
    pointLightsInScene,
    terrainVertices,
    terrainTriangles,
    syncWorldMs,
    avgPickCellMs,
    pixelRatio: renderer.getPixelRatio(),
    canvasWidth: renderer.domElement.width,
    canvasHeight: renderer.domElement.height,
  };
}
