import * as THREE from 'three';
import { ChunkedWorld } from '../../core/world/ChunkedWorld';
import { IslandChunk } from '../../core/world/IslandChunk';
import {
  BLOCK_WORLD_SIZE,
  CHUNK_SIZE,
  MIN_HEIGHT_STEPS,
  SEA_LEVEL_STEPS,
  stepsToWorldY,
  SurfaceMaterial,
} from '../../core/world/types';
import { AtlasTile, getAtlasTileUV } from '../textures/PixelAtlasGenerator';

interface MeshBuilders {
  positions: number[];
  normals: number[];
  uvs: number[];
  colors: number[];
  indices: number[];
}

function selectTopTile(
  world: ChunkedWorld,
  wx: number,
  wz: number,
  h: number,
  mat: SurfaceMaterial
): AtlasTile {
  switch (mat) {
    case SurfaceMaterial.Sand: {
      if (h <= SEA_LEVEL_STEPS + 1) {
        const nearWater =
          h < SEA_LEVEL_STEPS ||
          world.getWaterLevel(wx + 1, wz) > world.getHeight(wx + 1, wz) ||
          world.getWaterLevel(wx - 1, wz) > world.getHeight(wx - 1, wz) ||
          world.getWaterLevel(wx, wz + 1) > world.getHeight(wx, wz + 1) ||
          world.getWaterLevel(wx, wz - 1) > world.getHeight(wx, wz - 1);
        return nearWater ? AtlasTile.WetSandTop : AtlasTile.SandTop;
      }
      return AtlasTile.SandTop;
    }
    case SurfaceMaterial.Grass:
      return AtlasTile.GrassTop;
    case SurfaceMaterial.LushMeadow:
      return AtlasTile.MeadowTop;
    case SurfaceMaterial.Soil:
      return AtlasTile.SoilSide;
    case SurfaceMaterial.CliffStone:
      return AtlasTile.CliffTop;
    case SurfaceMaterial.CobblePath:
      return AtlasTile.CobbleTop;
    case SurfaceMaterial.WoodDeck:
      return AtlasTile.WoodDeck;
    case SurfaceMaterial.PondBed:
      return AtlasTile.PondBed;
    default:
      return AtlasTile.GrassTop;
  }
}

function selectSideTile(mat: SurfaceMaterial, depthFromTopSteps: number, totalExposedSteps: number): AtlasTile {
  if (mat === SurfaceMaterial.CliffStone || (totalExposedSteps >= 12 && depthFromTopSteps >= 5)) {
    return AtlasTile.CliffSide;
  }
  if (mat === SurfaceMaterial.Sand) {
    return depthFromTopSteps >= 8 ? AtlasTile.CliffSide : AtlasTile.WetSandTop;
  }
  if (mat === SurfaceMaterial.PondBed) {
    return AtlasTile.PondBed;
  }
  if (mat === SurfaceMaterial.CobblePath) {
    return AtlasTile.CliffSide;
  }
  if (mat === SurfaceMaterial.WoodDeck) {
    return AtlasTile.WoodDeck;
  }
  if (mat === SurfaceMaterial.Grass || mat === SurfaceMaterial.LushMeadow) {
    if (depthFromTopSteps === 0) return AtlasTile.GrassSide;
    if (depthFromTopSteps <= 6) return AtlasTile.SoilSide;
    return AtlasTile.CliffSide;
  }
  return AtlasTile.SoilSide;
}

function computeCornerAO(hCenter: number, hSide1: number, hSide2: number, hCorner: number): number {
  const s1 = hSide1 > hCenter ? Math.min(1.5, (hSide1 - hCenter) * 0.28) : 0;
  const s2 = hSide2 > hCenter ? Math.min(1.5, (hSide2 - hCenter) * 0.28) : 0;
  const c = hCorner > hCenter ? Math.min(1.2, (hCorner - hCenter) * 0.22) : 0;
  const occ = s1 + s2 + c;
  return Math.max(0.58, Math.min(1.0, 1.0 - occ * 0.14));
}

export function buildChunkTerrainGeometry(world: ChunkedWorld, chunk: IslandChunk): THREE.BufferGeometry {
  const b: MeshBuilders = {
    positions: [],
    normals: [],
    uvs: [],
    colors: [],
    indices: [],
  };

  const baseWx = chunk.cx * CHUNK_SIZE;
  const baseWz = chunk.cz * CHUNK_SIZE;

  for (let lz = 0; lz < CHUNK_SIZE; lz++) {
    for (let lx = 0; lx < CHUNK_SIZE; lx++) {
      const idx = IslandChunk.localIndex(lx, lz);
      const h = chunk.heights[idx];

      // Cull deep abyss seabed completely so empty ocean chunks emit 0 triangles
      // and the surrounding deep ocean has 100% uniform color without chunk border seams!
      if (h <= MIN_HEIGHT_STEPS) {
        continue;
      }

      const wx = baseWx + lx;
      const wz = baseWz + lz;
      const mat = chunk.materials[idx] as SurfaceMaterial;

      const x0 = wx * BLOCK_WORLD_SIZE;
      const x1 = (wx + 1) * BLOCK_WORLD_SIZE;
      const z0 = wz * BLOCK_WORLD_SIZE;
      const z1 = (wz + 1) * BLOCK_WORLD_SIZE;
      const yTop = stepsToWorldY(h);

      const hN = world.getHeight(wx, wz - 1);
      const hS = world.getHeight(wx, wz + 1);
      const hW = world.getHeight(wx - 1, wz);
      const hE = world.getHeight(wx + 1, wz);
      const hNW = world.getHeight(wx - 1, wz - 1);
      const hNE = world.getHeight(wx + 1, wz - 1);
      const hSW = world.getHeight(wx - 1, wz + 1);
      const hSE = world.getHeight(wx + 1, wz + 1);

      // Map each 0.25u micro-block to its seamless 16x16 quadrant inside the 64x64 pixel-art tile!
      const qx = ((wx % 4) + 4) % 4;
      const qz = ((wz % 4) + 4) % 4;
      const topTile = selectTopTile(world, wx, wz, h, mat);
      const topUV = getAtlasTileUV(
        topTile,
        qz * 0.25,
        (qz + 1) * 0.25,
        qx * 0.25,
        (qx + 1) * 0.25
      );

      const aoNW = computeCornerAO(h, hW, hN, hNW);
      const aoNE = computeCornerAO(h, hE, hN, hNE);
      const aoSE = computeCornerAO(h, hE, hS, hSE);
      const aoSW = computeCornerAO(h, hW, hS, hSW);

      const elevTint =
        h < SEA_LEVEL_STEPS
          ? 0.88
          : Math.min(1.06, 0.96 + (h - SEA_LEVEL_STEPS) * 0.0025);

      // Soft micro-bevel normal hint along terrace edges
      const bevel = 0.13;
      const bW = hW < h ? -bevel : 0;
      const bE = hE < h ? bevel : 0;
      const bN = hN < h ? -bevel : 0;
      const bS = hS < h ? bevel : 0;

      const vStart = b.positions.length / 3;
      b.positions.push(
        x0, yTop, z0,
        x0, yTop, z1,
        x1, yTop, z1,
        x1, yTop, z0
      );

      pushNormalizedNormal(b.normals, bW, 1, bN);
      pushNormalizedNormal(b.normals, bW, 1, bS);
      pushNormalizedNormal(b.normals, bE, 1, bS);
      pushNormalizedNormal(b.normals, bE, 1, bN);

      b.uvs.push(
        topUV.u0, topUV.v0,
        topUV.u0, topUV.v1,
        topUV.u1, topUV.v1,
        topUV.u1, topUV.v0
      );

      b.colors.push(
        aoNW * elevTint, aoNW * elevTint, aoNW * elevTint,
        aoSW * elevTint, aoSW * elevTint, aoSW * elevTint,
        aoSE * elevTint, aoSE * elevTint, aoSE * elevTint,
        aoNE * elevTint, aoNE * elevTint, aoNE * elevTint
      );

      if (aoNW + aoSE > aoSW + aoNE) {
        b.indices.push(vStart, vStart + 1, vStart + 2, vStart, vStart + 2, vStart + 3);
      } else {
        b.indices.push(vStart + 1, vStart + 2, vStart + 3, vStart + 1, vStart + 3, vStart);
      }

      // Emit exposed side strips (8 vertical micro-steps = 1.0 world unit = full 64px tile height!)
      if (h > hS) emitSideColumn(b, x0, z1, x1, z1, 0, 0, 1, h, hS, mat, qx);
      if (h > hN) emitSideColumn(b, x1, z0, x0, z0, 0, 0, -1, h, hN, mat, 3 - qx);
      if (h > hE) emitSideColumn(b, x1, z1, x1, z0, 1, 0, 0, h, hE, mat, qz);
      if (h > hW) emitSideColumn(b, x0, z0, x0, z1, -1, 0, 0, h, hW, mat, 3 - qz);
    }
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(b.positions, 3));
  geometry.setAttribute('normal', new THREE.Float32BufferAttribute(b.normals, 3));
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(b.uvs, 2));
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(b.colors, 3));
  geometry.setIndex(b.indices);
  geometry.computeBoundingSphere();
  return geometry;
}

function pushNormalizedNormal(arr: number[], nx: number, ny: number, nz: number): void {
  const len = Math.hypot(nx, ny, nz) || 1;
  arr.push(nx / len, ny / len, nz / len);
}

/**
 * Emits vertical side segments in up to 8-step (1.0 world unit) bands so texels remain 100% square
 * (64 texels per 1.0 world unit horizontally and vertically) while minimizing triangle count!
 */
function emitSideColumn(
  b: MeshBuilders,
  ax: number,
  az: number,
  bx: number,
  bz: number,
  nx: number,
  ny: number,
  nz: number,
  topStep: number,
  bottomStep: number,
  mat: SurfaceMaterial,
  uQuadrant: number
): void {
  const totalExposed = topStep - bottomStep;
  let curTop = topStep;
  const uLeft = uQuadrant * 0.25;
  const uRight = (uQuadrant + 1) * 0.25;

  while (curTop > bottomStep) {
    const depthFromTop = topStep - curTop;
    // Top grass overhang band spans up to 4 micro-steps (0.5u), deeper rock/soil spans up to 8 steps (1.0u)
    const maxBand = depthFromTop === 0 && (mat === SurfaceMaterial.Grass || mat === SurfaceMaterial.LushMeadow) ? 4 : 8;
    const spanSteps = Math.min(maxBand, curTop - bottomStep);
    const curBottom = curTop - spanSteps;

    const tile = selectSideTile(mat, depthFromTop, totalExposed);
    const vFracBottom = spanSteps / 8.0; // 8 micro-steps = 1.0 full 64px tile height!
    const uv = getAtlasTileUV(tile, 0.0, vFracBottom, uLeft, uRight);

    const y1 = stepsToWorldY(curTop);
    const y0 = stepsToWorldY(curBottom);

    const topShade = curTop === topStep ? 0.99 : 0.94;
    const bottomShade = curBottom === bottomStep ? 0.75 : 0.91;

    const vIdx = b.positions.length / 3;
    b.positions.push(
      ax, y1, az,
      ax, y0, az,
      bx, y0, bz,
      bx, y1, bz
    );

    b.normals.push(nx, ny, nz, nx, ny, nz, nx, ny, nz, nx, ny, nz);

    b.uvs.push(
      uv.u0, uv.v0,
      uv.u0, uv.v1,
      uv.u1, uv.v1,
      uv.u1, uv.v0
    );

    b.colors.push(
      topShade, topShade, topShade,
      bottomShade, bottomShade, bottomShade,
      bottomShade, bottomShade, bottomShade,
      topShade, topShade, topShade
    );

    b.indices.push(vIdx, vIdx + 1, vIdx + 2, vIdx, vIdx + 2, vIdx + 3);
    curTop = curBottom;
  }
}
