import * as THREE from 'three';
import { ChunkedWorld } from '../../core/world/ChunkedWorld';
import { IslandChunk } from '../../core/world/IslandChunk';
import {
  CHUNK_SIZE,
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
      if (h <= SEA_LEVEL_STEPS) {
        // Check if bordering water for wet sand shoreline band
        const touchesWater =
          world.getWaterLevel(wx + 1, wz) > world.getHeight(wx + 1, wz) ||
          world.getWaterLevel(wx - 1, wz) > world.getHeight(wx - 1, wz) ||
          world.getWaterLevel(wx, wz + 1) > world.getHeight(wx, wz + 1) ||
          world.getWaterLevel(wx, wz - 1) > world.getHeight(wx, wz - 1) ||
          h < SEA_LEVEL_STEPS;
        return touchesWater ? AtlasTile.WetSandTop : AtlasTile.SandTop;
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
  if (mat === SurfaceMaterial.CliffStone || totalExposedSteps >= 5 && depthFromTopSteps >= 2) {
    return AtlasTile.CliffSide;
  }
  if (mat === SurfaceMaterial.Sand) {
    return depthFromTopSteps >= 3 ? AtlasTile.CliffSide : AtlasTile.WetSandTop;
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
    if (depthFromTopSteps <= 2) return AtlasTile.SoilSide;
    return AtlasTile.CliffSide;
  }
  return AtlasTile.SoilSide;
}

function computeCornerAO(hCenter: number, hSide1: number, hSide2: number, hCorner: number): number {
  const s1 = hSide1 > hCenter ? Math.min(1.6, (hSide1 - hCenter) * 0.65) : 0;
  const s2 = hSide2 > hCenter ? Math.min(1.6, (hSide2 - hCenter) * 0.65) : 0;
  const c = hCorner > hCenter ? Math.min(1.2, (hCorner - hCenter) * 0.5) : 0;
  const occ = s1 + s2 + c;
  return Math.max(0.54, Math.min(1.0, 1.0 - occ * 0.15));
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
      const wx = baseWx + lx;
      const wz = baseWz + lz;
      const h = chunk.heights[idx];
      const mat = chunk.materials[idx] as SurfaceMaterial;

      const x0 = wx;
      const x1 = wx + 1;
      const z0 = wz;
      const z1 = wz + 1;
      const yTop = stepsToWorldY(h);

      // Sample 8 neighbors for AO, edge micro-bevel normals, and face culling
      const hN = world.getHeight(wx, wz - 1);
      const hS = world.getHeight(wx, wz + 1);
      const hW = world.getHeight(wx - 1, wz);
      const hE = world.getHeight(wx + 1, wz);
      const hNW = world.getHeight(wx - 1, wz - 1);
      const hNE = world.getHeight(wx + 1, wz - 1);
      const hSW = world.getHeight(wx - 1, wz + 1);
      const hSE = world.getHeight(wx + 1, wz + 1);

      // 1. TOP FACE (+Y) with 4-corner AO + subtle micro-bevel normals at drop-offs
      const topTile = selectTopTile(world, wx, wz, h, mat);
      const topUV = getAtlasTileUV(topTile);

      const aoNW = computeCornerAO(h, hW, hN, hNW);
      const aoNE = computeCornerAO(h, hE, hN, hNE);
      const aoSE = computeCornerAO(h, hE, hS, hSE);
      const aoSW = computeCornerAO(h, hW, hS, hSW);

      // Subtle height tint so higher meadows feel warm & sunlit while deep seabed dims naturally
      const elevTint = h < SEA_LEVEL_STEPS ? 0.86 : Math.min(1.05, 0.96 + (h - SEA_LEVEL_STEPS) * 0.009);

      const bevelStrength = 0.14;
      const bW = hW < h ? -bevelStrength : 0;
      const bE = hE < h ? bevelStrength : 0;
      const bN = hN < h ? -bevelStrength : 0;
      const bS = hS < h ? bevelStrength : 0;

      const vStart = b.positions.length / 3;
      // v0: NW (x0, z0), v1: SW (x0, z1), v2: SE (x1, z1), v3: NE (x1, z0)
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

      // Flip quad diagonal to avoid AO interpolation crease
      if (aoNW + aoSE > aoSW + aoNE) {
        b.indices.push(vStart, vStart + 1, vStart + 2, vStart, vStart + 2, vStart + 3);
      } else {
        b.indices.push(vStart + 1, vStart + 2, vStart + 3, vStart + 1, vStart + 3, vStart);
      }

      // 2. EXPOSED SIDE FACES (emitted in 2-step / 1.0-unit bands so pixel texels stay 100% square!)
      if (h > hS) emitSideColumn(b, x0, z1, x1, z1, 0, 0, 1, h, hS, mat);
      if (h > hN) emitSideColumn(b, x1, z0, x0, z0, 0, 0, -1, h, hN, mat);
      if (h > hE) emitSideColumn(b, x1, z1, x1, z0, 1, 0, 0, h, hE, mat);
      if (h > hW) emitSideColumn(b, x0, z0, x0, z1, -1, 0, 0, h, hW, mat);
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
 * Emits vertical side bands from topStep down to bottomStep in 1.0-unit (2 half-step) tiles,
 * using a 0.5-unit (half-tile V) slice when an odd half-step terrace occurs—keeping square texels everywhere!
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
  mat: SurfaceMaterial
): void {
  const totalExposed = topStep - bottomStep;
  let curTop = topStep;

  while (curTop > bottomStep) {
    const spanSteps = Math.min(2, curTop - bottomStep); // 2 steps = 1.0 unit, 1 step = 0.5 unit half-terrace
    const curBottom = curTop - spanSteps;
    const depthFromTop = topStep - curTop;

    const tile = selectSideTile(mat, depthFromTop, totalExposed);
    const vFracBottom = spanSteps === 2 ? 1.0 : 0.5;
    const uv = getAtlasTileUV(tile, 0.0, vFracBottom);

    const y1 = stepsToWorldY(curTop);
    const y0 = stepsToWorldY(curBottom);

    // Subtle crease AO at the base where the wall meets the lower terrace
    const topShade = curTop === topStep ? 0.98 : 0.93;
    const bottomShade = curBottom === bottomStep ? 0.72 : 0.91;

    const vIdx = b.positions.length / 3;
    // Counter-clockwise winding when viewed from outside normal (nx, 0, nz):
    // top-left (ax, y1, az), bottom-left (ax, y0, az), bottom-right (bx, y0, bz), top-right (bx, y1, bz)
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
