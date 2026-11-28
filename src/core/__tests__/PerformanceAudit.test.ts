import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { buildHeavyStressWorld } from '../../debug/VisualBenchmarkScene';
import { VoxelPrefabCatalog } from '../../render/prefabs/VoxelPrefabBuilder';
import { buildChunkTerrainGeometry } from '../../render/terrain/ChunkVoxelMesher';
import { SmoothWaterSystem } from '../../render/water/SmoothWaterSystem';
import {
  MAX_HEIGHT_STEPS,
  SEA_LEVEL_STEPS,
  stepsToWorldY,
  waterStepsToWorldY,
  worldToCellCoord,
} from '../world/types';
import { createStarterIsland } from '../world/WorldGenerator';

describe('Performance & Geometry Audit', () => {
  it('measures exact terrain vertices, triangles, prop draw calls, lights, meshing & picking cost', () => {
    const starter = createStarterIsland(42);
    let starterVerts = 0;
    let starterTris = 0;
    let starterActiveChunks = 0;
    for (const chunk of starter.consumeDirtyChunks()) {
      const geo = buildChunkTerrainGeometry(starter, chunk);
      const v = geo.attributes.position.count;
      const t = (geo.index?.count ?? 0) / 3;
      starterVerts += v;
      starterTris += t;
      if (t > 0) starterActiveChunks++;
      geo.dispose();
    }

    const heavy = buildHeavyStressWorld();
    const m0 = performance.now();
    let heavyVerts = 0;
    let heavyTris = 0;
    let heavyActiveChunks = 0;
    const chunkMeshes: THREE.Mesh[] = [];
    const dummyMat = new THREE.MeshBasicMaterial();

    for (const chunk of heavy.consumeDirtyChunks()) {
      const geo = buildChunkTerrainGeometry(heavy, chunk);
      const v = geo.attributes.position.count;
      const t = (geo.index?.count ?? 0) / 3;
      heavyVerts += v;
      heavyTris += t;
      if (t > 0) {
        heavyActiveChunks++;
        chunkMeshes.push(new THREE.Mesh(geo, dummyMat));
      } else {
        geo.dispose();
      }
    }
    const meshBuildMs = Number((performance.now() - m0).toFixed(2));

    const water = new SmoothWaterSystem();
    water.syncFromWorld(starter); // JIT warmup
    const w0 = performance.now();
    water.syncFromWorld(heavy);
    const waterSyncMs = Number((performance.now() - w0).toFixed(2));

    // Measure triangle-mesh raycasting cost across 50 rays (baseline before heightfield DDA)
    const cam = new THREE.PerspectiveCamera(36, 1280 / 800, 0.5, 450);
    cam.position.set(22, 24, 26);
    cam.lookAt(1.2, 2.2, 0.8);
    cam.updateMatrixWorld();
    const raycaster = new THREE.Raycaster();
    const r0 = performance.now();
    for (let i = 0; i < 50; i++) {
      const nx = ((i % 10) / 9) * 1.4 - 0.7;
      const ny = (Math.floor(i / 10) / 4) * 1.4 - 0.7;
      raycaster.setFromCamera(new THREE.Vector2(nx, ny), cam);
      raycaster.intersectObjects(chunkMeshes, false);
    }
    const meshRayAvgMs = Number(((performance.now() - r0) / 50).toFixed(4));

    // Measure analytical heightfield DDA raymarching cost across the exact same 50 camera rays
    const d0 = performance.now();
    const maxTerrainY = stepsToWorldY(MAX_HEIGHT_STEPS);
    const seaY = waterStepsToWorldY(SEA_LEVEL_STEPS);
    for (let i = 0; i < 50; i++) {
      const nx = ((i % 10) / 9) * 1.4 - 0.7;
      const ny = (Math.floor(i / 10) / 4) * 1.4 - 0.7;
      const farPoint = new THREE.Vector3(nx, ny, 0.5).unproject(cam);
      const dir = farPoint.sub(cam.position).normalize();
      const tStart = cam.position.y > maxTerrainY ? (maxTerrainY - cam.position.y) / dir.y : 0;
      const tMax = Math.min(180, (0 - cam.position.y) / dir.y);
      for (let t = Math.max(0, tStart); t <= tMax; t += 0.16) {
        const wx = worldToCellCoord(cam.position.x + dir.x * t);
        const wz = worldToCellCoord(cam.position.z + dir.z * t);
        if (!heavy.isWithinPlayableBounds(wx, wz)) continue;
        const h = heavy.getHeight(wx, wz);
        if (h > 0 && cam.position.y + dir.y * t <= stepsToWorldY(h)) break;
      }
      void seaY;
    }
    const ddaRayAvgMs = Number(((performance.now() - d0) / 50).toFixed(4));

    const entities = heavy.getAllEntities();
    const uniquePrefabs = new Set(entities.map((e) => e.prefabId));
    const lightBearingEntities = entities.filter(
      (e) => e.prefabId === 'cottage' || e.prefabId === 'lantern' || e.prefabId === 'lighthouse'
    );

    const catalog = new VoxelPrefabCatalog();
    let totalPropTris = 0;
    for (const e of entities) {
      const g = catalog.getGeometry(e.prefabId);
      if (g) totalPropTris += (g.index?.count ?? 0) / 3;
      if (e.prefabId === 'windmill') {
        const rg = catalog.getGeometry('windmill_rotor');
        if (rg) totalPropTris += (rg.index?.count ?? 0) / 3;
      }
    }

    console.log(
      'AUDIT_SUMMARY_JSON:',
      JSON.stringify({
        starter: { starterActiveChunks, starterVerts, starterTris },
        heavy: {
          heavyActiveChunks,
          heavyVerts,
          heavyTris,
          meshBuildMs,
          waterSyncMs,
          meshRayAvgMs,
          ddaRayAvgMs,
          entityCount: entities.length,
          uniquePrefabBatches: uniquePrefabs.size,
          lightBearingCount: lightBearingEntities.length,
          totalPropTris,
        },
      })
    );

    for (const m of chunkMeshes) m.geometry.dispose();
    dummyMat.dispose();
    water.dispose();
    catalog.dispose();
    expect(heavyTris).toBeGreaterThan(0);
  });
});
