import * as THREE from 'three';
import { getBiomeSpec, IslandBiomeId } from '../../core/world/BiomeDefinitions';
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
  h: number,
  mat: SurfaceMaterial,
  wN: number, hN: number,
  wS: number, hS: number,
  wW: number, hW: number,
  wE: number, hE: number,
  biomeId?: IslandBiomeId
): AtlasTile {
  switch (mat) {
    case SurfaceMaterial.Sand: {
      if (biomeId === 'alpine_snowcap') {
        return h <= SEA_LEVEL_STEPS ? AtlasTile.CliffTop : AtlasTile.WhitewashWall;
      }
      if (h <= SEA_LEVEL_STEPS + 1) {
        const nearWater =
          h < SEA_LEVEL_STEPS || wN > hN || wS > hS || wW > hW || wE > hE;
        return nearWater ? AtlasTile.WetSandTop : AtlasTile.SandTop;
      }
      return AtlasTile.SandTop;
    }
    case SurfaceMaterial.Grass:
      if (biomeId === 'alpine_snowcap') return AtlasTile.WhitewashWall;
      if (biomeId === 'autumn_maple') return AtlasTile.SandTop;
      return AtlasTile.GrassTop;
    case SurfaceMaterial.LushMeadow:
      if (biomeId === 'alpine_snowcap') return AtlasTile.WhitewashWall;
      if (biomeId === 'autumn_maple') return AtlasTile.SandTop;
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
      return biomeId === 'alpine_snowcap' ? AtlasTile.WhitewashWall : AtlasTile.GrassTop;
  }
}

function selectSideTile(
  mat: SurfaceMaterial,
  depthFromTopSteps: number,
  totalExposedSteps: number,
  biomeId?: IslandBiomeId
): AtlasTile {
  if (mat === SurfaceMaterial.CliffStone || (totalExposedSteps >= 12 && depthFromTopSteps >= 5)) {
    return AtlasTile.CliffSide;
  }
  if (mat === SurfaceMaterial.Sand) {
    if (biomeId === 'alpine_snowcap') {
      return depthFromTopSteps === 0 ? AtlasTile.WhitewashWall : AtlasTile.CliffSide;
    }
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
    if (biomeId === 'alpine_snowcap') {
      return depthFromTopSteps === 0 ? AtlasTile.WhitewashWall : AtlasTile.CliffSide;
    }
    if (biomeId === 'autumn_maple') {
      if (depthFromTopSteps === 0) return AtlasTile.SandTop;
      if (depthFromTopSteps <= 6) return AtlasTile.SoilSide;
      return AtlasTile.CliffSide;
    }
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

const PADDED = CHUNK_SIZE + 2;
const padHeights = new Uint8Array(PADDED * PADDED);
const padWaters = new Uint8Array(PADDED * PADDED);
const topMergeVisited = new Uint8Array(CHUNK_SIZE * CHUNK_SIZE);
const cellTopTile = new Int16Array(CHUNK_SIZE * CHUNK_SIZE);
const cellBevelMask = new Uint8Array(CHUNK_SIZE * CHUNK_SIZE);
const cellUniformAO = new Float32Array(CHUNK_SIZE * CHUNK_SIZE); // > 0 when all 4 corners share identical AO!
const cellBiomeIds: (IslandBiomeId | undefined)[] = new Array(CHUNK_SIZE * CHUNK_SIZE);

export type BiomeSource =
  | IslandBiomeId
  | ((wx: number, wz: number) => IslandBiomeId | undefined);

const DEFAULT_TINT: [number, number, number] = [1, 1, 1];

function tintForBiome(
  biomeId: IslandBiomeId | undefined,
  mat: SurfaceMaterial
): [number, number, number] {
  if (!biomeId) return DEFAULT_TINT;
  const surfaceTints = getBiomeSpec(biomeId).surfaceTints;
  return (surfaceTints && surfaceTints[mat]) || DEFAULT_TINT;
}

function fillPaddedNeighborhood(world: ChunkedWorld, chunk: IslandChunk): boolean {
  let hasAnyVisible = false;
  for (let lz = 0; lz < CHUNK_SIZE; lz++) {
    for (let lx = 0; lx < CHUNK_SIZE; lx++) {
      const h = chunk.heights[lz * CHUNK_SIZE + lx];
      if (h > MIN_HEIGHT_STEPS) hasAnyVisible = true;
      const pIdx = (lz + 1) * PADDED + (lx + 1);
      padHeights[pIdx] = h;
      padWaters[pIdx] = chunk.waterLevels[lz * CHUNK_SIZE + lx];
    }
  }
  if (!hasAnyVisible) return false;

  const baseWx = chunk.cx * CHUNK_SIZE;
  const baseWz = chunk.cz * CHUNK_SIZE;

  for (let i = -1; i <= CHUNK_SIZE; i++) {
    padHeights[0 * PADDED + (i + 1)] = world.getHeight(baseWx + i, baseWz - 1);
    padWaters[0 * PADDED + (i + 1)] = world.getWaterLevel(baseWx + i, baseWz - 1);

    padHeights[(CHUNK_SIZE + 1) * PADDED + (i + 1)] = world.getHeight(baseWx + i, baseWz + CHUNK_SIZE);
    padWaters[(CHUNK_SIZE + 1) * PADDED + (i + 1)] = world.getWaterLevel(baseWx + i, baseWz + CHUNK_SIZE);

    padHeights[(i + 1) * PADDED + 0] = world.getHeight(baseWx - 1, baseWz + i);
    padWaters[(i + 1) * PADDED + 0] = world.getWaterLevel(baseWx - 1, baseWz + i);

    padHeights[(i + 1) * PADDED + (CHUNK_SIZE + 1)] = world.getHeight(baseWx + CHUNK_SIZE, baseWz + i);
    padWaters[(i + 1) * PADDED + (CHUNK_SIZE + 1)] = world.getWaterLevel(baseWx + CHUNK_SIZE, baseWz + i);
  }
  return true;
}

export function buildChunkTerrainGeometry(
  world: ChunkedWorld,
  chunk: IslandChunk,
  biomeSource?: BiomeSource
): THREE.BufferGeometry {
  const b: MeshBuilders = {
    positions: [],
    normals: [],
    uvs: [],
    colors: [],
    indices: [],
  };

  if (!fillPaddedNeighborhood(world, chunk)) {
    const emptyGeo = new THREE.BufferGeometry();
    emptyGeo.setAttribute('position', new THREE.Float32BufferAttribute([], 3));
    emptyGeo.setIndex([]);
    return emptyGeo;
  }

  const isResolver = typeof biomeSource === 'function';
  const staticBiome = isResolver ? undefined : biomeSource;

  topMergeVisited.fill(0);
  cellUniformAO.fill(0);

  const baseWx = chunk.cx * CHUNK_SIZE;
  const baseWz = chunk.cz * CHUNK_SIZE;

  // Pass 1: Classify top cells (deferring uniform-normal/uniform-AO cells for greedy merging)
  for (let lz = 0; lz < CHUNK_SIZE; lz++) {
    for (let lx = 0; lx < CHUNK_SIZE; lx++) {
      const idx = lz * CHUNK_SIZE + lx;
      const h = chunk.heights[idx];
      if (h <= MIN_HEIGHT_STEPS) {
        topMergeVisited[idx] = 1;
        cellBiomeIds[idx] = undefined;
        continue;
      }

      const mat = chunk.materials[idx] as SurfaceMaterial;
      const cellBiome = isResolver ? biomeSource(baseWx + lx, baseWz + lz) : staticBiome;
      cellBiomeIds[idx] = cellBiome;
      const pIdx = (lz + 1) * PADDED + (lx + 1);

      const hN = padHeights[pIdx - PADDED];
      const hS = padHeights[pIdx + PADDED];
      const hW = padHeights[pIdx - 1];
      const hE = padHeights[pIdx + 1];
      const hNW = padHeights[pIdx - PADDED - 1];
      const hNE = padHeights[pIdx - PADDED + 1];
      const hSW = padHeights[pIdx + PADDED - 1];
      const hSE = padHeights[pIdx + PADDED + 1];

      const wN = padWaters[pIdx - PADDED];
      const wS = padWaters[pIdx + PADDED];
      const wW = padWaters[pIdx - 1];
      const wE = padWaters[pIdx + 1];

      const topTile = selectTopTile(h, mat, wN, hN, wS, hS, wW, hW, wE, hE, cellBiome);
      cellTopTile[idx] = topTile;

      const aoNW = computeCornerAO(h, hW, hN, hNW);
      const aoNE = computeCornerAO(h, hE, hN, hNE);
      const aoSE = computeCornerAO(h, hE, hS, hSE);
      const aoSW = computeCornerAO(h, hW, hS, hSW);

      const mask =
        (hW < h ? 1 : 0) |
        (hE < h ? 2 : 0) |
        (hN < h ? 4 : 0) |
        (hS < h ? 8 : 0);
      cellBevelMask[idx] = mask;

      const uniformAO =
        Math.abs(aoNW - aoNE) < 0.001 &&
        Math.abs(aoNW - aoSE) < 0.001 &&
        Math.abs(aoNW - aoSW) < 0.001;

      if (uniformAO) {
        cellUniformAO[idx] = aoNW;
      } else {
        topMergeVisited[idx] = 1;
        const wx = baseWx + lx;
        const wz = baseWz + lz;
        const x0 = wx * BLOCK_WORLD_SIZE;
        const x1 = (wx + 1) * BLOCK_WORLD_SIZE;
        const z0 = wz * BLOCK_WORLD_SIZE;
        const z1 = (wz + 1) * BLOCK_WORLD_SIZE;
        const yTop = stepsToWorldY(h);

        const qx = lx & 3;
        const qz = lz & 3;
        const topUV = getAtlasTileUV(topTile, qz * 0.25, (qz + 1) * 0.25, qx * 0.25, (qx + 1) * 0.25);
        const elevTint =
          h < SEA_LEVEL_STEPS ? 0.88 : Math.min(1.06, 0.96 + (h - SEA_LEVEL_STEPS) * 0.0025);

        const bevel = 0.13;
        const bW = mask & 1 ? -bevel : 0;
        const bE = mask & 2 ? bevel : 0;
        const bN = mask & 4 ? -bevel : 0;
        const bS = mask & 8 ? bevel : 0;

        const vStart = b.positions.length / 3;
        b.positions.push(x0, yTop, z0, x0, yTop, z1, x1, yTop, z1, x1, yTop, z0);

        pushNormalizedNormal(b.normals, bW, 1, bN);
        pushNormalizedNormal(b.normals, bW, 1, bS);
        pushNormalizedNormal(b.normals, bE, 1, bS);
        pushNormalizedNormal(b.normals, bE, 1, bN);

        b.uvs.push(topUV.u0, topUV.v0, topUV.u0, topUV.v1, topUV.u1, topUV.v1, topUV.u1, topUV.v0);

        const [tr, tg, tb] = tintForBiome(cellBiome, mat);
        b.colors.push(
          aoNW * elevTint * tr, aoNW * elevTint * tg, aoNW * elevTint * tb,
          aoSW * elevTint * tr, aoSW * elevTint * tg, aoSW * elevTint * tb,
          aoSE * elevTint * tr, aoSE * elevTint * tg, aoSE * elevTint * tb,
          aoNE * elevTint * tr, aoNE * elevTint * tg, aoNE * elevTint * tb
        );

        if (aoNW + aoSE > aoSW + aoNE) {
          b.indices.push(vStart, vStart + 1, vStart + 2, vStart, vStart + 2, vStart + 3);
        } else {
          b.indices.push(vStart + 1, vStart + 2, vStart + 3, vStart + 1, vStart + 3, vStart);
        }
      }
    }
  }

  // Pass 2: Tile-aligned 2D Greedy Top Merging (merges both flat interiors AND straight beveled terrace strips!)
  const bevel = 0.13;
  for (let macroZ = 0; macroZ < CHUNK_SIZE; macroZ += 4) {
    for (let macroX = 0; macroX < CHUNK_SIZE; macroX += 4) {
      for (let dz = 0; dz < 4; dz++) {
        for (let dx = 0; dx < 4; dx++) {
          const lx = macroX + dx;
          const lz = macroZ + dz;
          const idx = lz * CHUNK_SIZE + lx;
          const aoVal = cellUniformAO[idx];
          if (topMergeVisited[idx] || aoVal <= 0) continue;

          const h = chunk.heights[idx];
          const mat = chunk.materials[idx] as SurfaceMaterial;
          const cellBiome = cellBiomeIds[idx];
          const tile = cellTopTile[idx] as AtlasTile;
          const mask = cellBevelMask[idx];

          let spanX = 1;
          while (dx + spanX < 4) {
            const nIdx = lz * CHUNK_SIZE + (lx + spanX);
            if (
              !topMergeVisited[nIdx] &&
              chunk.heights[nIdx] === h &&
              chunk.materials[nIdx] === mat &&
              cellBiomeIds[nIdx] === cellBiome &&
              cellTopTile[nIdx] === tile &&
              cellBevelMask[nIdx] === mask &&
              Math.abs(cellUniformAO[nIdx] - aoVal) < 0.001
            ) {
              spanX++;
            } else {
              break;
            }
          }

          let spanZ = 1;
          outerZ: while (dz + spanZ < 4) {
            for (let sx = 0; sx < spanX; sx++) {
              const nIdx = (lz + spanZ) * CHUNK_SIZE + (lx + sx);
              if (
                topMergeVisited[nIdx] ||
                chunk.heights[nIdx] !== h ||
                chunk.materials[nIdx] !== mat ||
                cellBiomeIds[nIdx] !== cellBiome ||
                cellTopTile[nIdx] !== tile ||
                cellBevelMask[nIdx] !== mask ||
                Math.abs(cellUniformAO[nIdx] - aoVal) >= 0.001
              ) {
                break outerZ;
              }
            }
            spanZ++;
          }

          for (let sz = 0; sz < spanZ; sz++) {
            for (let sx = 0; sx < spanX; sx++) {
              topMergeVisited[(lz + sz) * CHUNK_SIZE + (lx + sx)] = 1;
            }
          }

          const wx0 = baseWx + lx;
          const wz0 = baseWz + lz;
          const x0 = wx0 * BLOCK_WORLD_SIZE;
          const x1 = (wx0 + spanX) * BLOCK_WORLD_SIZE;
          const z0 = wz0 * BLOCK_WORLD_SIZE;
          const z1 = (wz0 + spanZ) * BLOCK_WORLD_SIZE;
          const yTop = stepsToWorldY(h);

          const topUV = getAtlasTileUV(
            tile,
            dz * 0.25,
            (dz + spanZ) * 0.25,
            dx * 0.25,
            (dx + spanX) * 0.25
          );
          const elevTint =
            (h < SEA_LEVEL_STEPS ? 0.88 : Math.min(1.06, 0.96 + (h - SEA_LEVEL_STEPS) * 0.0025)) * aoVal;

          const bW = mask & 1 ? -bevel : 0;
          const bE = mask & 2 ? bevel : 0;
          const bN = mask & 4 ? -bevel : 0;
          const bS = mask & 8 ? bevel : 0;

          const vStart = b.positions.length / 3;
          b.positions.push(x0, yTop, z0, x0, yTop, z1, x1, yTop, z1, x1, yTop, z0);
          pushNormalizedNormal(b.normals, bW, 1, bN);
          pushNormalizedNormal(b.normals, bW, 1, bS);
          pushNormalizedNormal(b.normals, bE, 1, bS);
          pushNormalizedNormal(b.normals, bE, 1, bN);
          b.uvs.push(topUV.u0, topUV.v0, topUV.u0, topUV.v1, topUV.u1, topUV.v1, topUV.u1, topUV.v0);
          const [tr, tg, tb] = tintForBiome(cellBiome, mat);
          b.colors.push(
            elevTint * tr, elevTint * tg, elevTint * tb,
            elevTint * tr, elevTint * tg, elevTint * tb,
            elevTint * tr, elevTint * tg, elevTint * tb,
            elevTint * tr, elevTint * tg, elevTint * tb
          );
          b.indices.push(vStart, vStart + 1, vStart + 2, vStart, vStart + 2, vStart + 3);
        }
      }
    }
  }

  // Pass 3: Horizontal Greedy Side-Wall Merging within 4-block tile repeats!
  // Merges contiguous terrace & cliff side strips along X (+Z/-Z faces) and along Z (+X/-X faces)!
  for (let lz = 0; lz < CHUNK_SIZE; lz++) {
    const wz = baseWz + lz;
    const z0 = wz * BLOCK_WORLD_SIZE;
    const z1 = (wz + 1) * BLOCK_WORLD_SIZE;

    // South (+Z) faces merged along X
    for (let macroX = 0; macroX < CHUNK_SIZE; macroX += 4) {
      let dx = 0;
      while (dx < 4) {
        const lx = macroX + dx;
        const idx = lz * CHUNK_SIZE + lx;
        const h = chunk.heights[idx];
        const hS = padHeights[(lz + 2) * PADDED + (lx + 1)];
        if (h <= MIN_HEIGHT_STEPS || h <= hS) {
          dx++;
          continue;
        }
        const mat = chunk.materials[idx] as SurfaceMaterial;
        const cellBiome = cellBiomeIds[idx];
        let span = 1;
        while (dx + span < 4) {
          const nLx = lx + span;
          const nIdx = lz * CHUNK_SIZE + nLx;
          if (
            chunk.heights[nIdx] === h &&
            padHeights[(lz + 2) * PADDED + (nLx + 1)] === hS &&
            chunk.materials[nIdx] === mat &&
            cellBiomeIds[nIdx] === cellBiome
          ) {
            span++;
          } else {
            break;
          }
        }
        const x0 = (baseWx + lx) * BLOCK_WORLD_SIZE;
        const x1 = (baseWx + lx + span) * BLOCK_WORLD_SIZE;
        emitSideColumnSpan(b, x0, z1, x1, z1, 0, 0, 1, h, hS, mat, dx * 0.25, (dx + span) * 0.25, cellBiome);
        dx += span;
      }
    }

    // North (-Z) faces merged along X
    for (let macroX = 0; macroX < CHUNK_SIZE; macroX += 4) {
      let dx = 0;
      while (dx < 4) {
        const lx = macroX + dx;
        const idx = lz * CHUNK_SIZE + lx;
        const h = chunk.heights[idx];
        const hN = padHeights[lz * PADDED + (lx + 1)];
        if (h <= MIN_HEIGHT_STEPS || h <= hN) {
          dx++;
          continue;
        }
        const mat = chunk.materials[idx] as SurfaceMaterial;
        const cellBiome = cellBiomeIds[idx];
        let span = 1;
        while (dx + span < 4) {
          const nLx = lx + span;
          const nIdx = lz * CHUNK_SIZE + nLx;
          if (
            chunk.heights[nIdx] === h &&
            padHeights[lz * PADDED + (nLx + 1)] === hN &&
            chunk.materials[nIdx] === mat &&
            cellBiomeIds[nIdx] === cellBiome
          ) {
            span++;
          } else {
            break;
          }
        }
        const x0 = (baseWx + lx) * BLOCK_WORLD_SIZE;
        const x1 = (baseWx + lx + span) * BLOCK_WORLD_SIZE;
        const uStart = (4 - (dx + span)) * 0.25;
        const uEnd = (4 - dx) * 0.25;
        emitSideColumnSpan(b, x1, z0, x0, z0, 0, 0, -1, h, hN, mat, uStart, uEnd, cellBiome);
        dx += span;
      }
    }
  }

  for (let lx = 0; lx < CHUNK_SIZE; lx++) {
    const wx = baseWx + lx;
    const x0 = wx * BLOCK_WORLD_SIZE;
    const x1 = (wx + 1) * BLOCK_WORLD_SIZE;

    // East (+X) faces merged along Z
    for (let macroZ = 0; macroZ < CHUNK_SIZE; macroZ += 4) {
      let dz = 0;
      while (dz < 4) {
        const lz = macroZ + dz;
        const idx = lz * CHUNK_SIZE + lx;
        const h = chunk.heights[idx];
        const hE = padHeights[(lz + 1) * PADDED + (lx + 2)];
        if (h <= MIN_HEIGHT_STEPS || h <= hE) {
          dz++;
          continue;
        }
        const mat = chunk.materials[idx] as SurfaceMaterial;
        const cellBiome = cellBiomeIds[idx];
        let span = 1;
        while (dz + span < 4) {
          const nLz = lz + span;
          const nIdx = nLz * CHUNK_SIZE + lx;
          if (
            chunk.heights[nIdx] === h &&
            padHeights[(nLz + 1) * PADDED + (lx + 2)] === hE &&
            chunk.materials[nIdx] === mat &&
            cellBiomeIds[nIdx] === cellBiome
          ) {
            span++;
          } else {
            break;
          }
        }
        const z0 = (baseWz + lz) * BLOCK_WORLD_SIZE;
        const z1 = (baseWz + lz + span) * BLOCK_WORLD_SIZE;
        const uStart = (4 - (dz + span)) * 0.25;
        const uEnd = (4 - dz) * 0.25;
        emitSideColumnSpan(b, x1, z1, x1, z0, 1, 0, 0, h, hE, mat, uStart, uEnd, cellBiome);
        dz += span;
      }
    }

    // West (-X) faces merged along Z
    for (let macroZ = 0; macroZ < CHUNK_SIZE; macroZ += 4) {
      let dz = 0;
      while (dz < 4) {
        const lz = macroZ + dz;
        const idx = lz * CHUNK_SIZE + lx;
        const h = chunk.heights[idx];
        const hW = padHeights[(lz + 1) * PADDED + lx];
        if (h <= MIN_HEIGHT_STEPS || h <= hW) {
          dz++;
          continue;
        }
        const mat = chunk.materials[idx] as SurfaceMaterial;
        const cellBiome = cellBiomeIds[idx];
        let span = 1;
        while (dz + span < 4) {
          const nLz = lz + span;
          const nIdx = nLz * CHUNK_SIZE + lx;
          if (
            chunk.heights[nIdx] === h &&
            padHeights[(nLz + 1) * PADDED + lx] === hW &&
            chunk.materials[nIdx] === mat &&
            cellBiomeIds[nIdx] === cellBiome
          ) {
            span++;
          } else {
            break;
          }
        }
        const z0 = (baseWz + lz) * BLOCK_WORLD_SIZE;
        const z1 = (baseWz + lz + span) * BLOCK_WORLD_SIZE;
        emitSideColumnSpan(b, x0, z0, x0, z1, -1, 0, 0, h, hW, mat, dz * 0.25, (dz + span) * 0.25, cellBiome);
        dz += span;
      }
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

function emitSideColumnSpan(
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
  uLeft: number,
  uRight: number,
  biomeId: IslandBiomeId | undefined
): void {
  const totalExposed = topStep - bottomStep;
  let curTop = topStep;

  while (curTop > bottomStep) {
    const depthFromTop = topStep - curTop;
    const maxBand =
      depthFromTop === 0 && (mat === SurfaceMaterial.Grass || mat === SurfaceMaterial.LushMeadow) ? 4 : 8;
    const spanSteps = Math.min(maxBand, curTop - bottomStep);
    const curBottom = curTop - spanSteps;

    const tile = selectSideTile(mat, depthFromTop, totalExposed, biomeId);
    const vFracBottom = spanSteps / 8.0;
    const uv = getAtlasTileUV(tile, 0.0, vFracBottom, uLeft, uRight);

    const sideMat =
      tile === AtlasTile.CliffSide
        ? SurfaceMaterial.CliffStone
        : tile === AtlasTile.SoilSide
          ? SurfaceMaterial.Soil
          : mat;
    const [tr, tg, tb] = tintForBiome(biomeId, sideMat);

    const y1 = stepsToWorldY(curTop);
    const y0 = stepsToWorldY(curBottom);

    const topShade = curTop === topStep ? 0.99 : 0.94;
    const bottomShade = curBottom === bottomStep ? 0.75 : 0.91;

    const vIdx = b.positions.length / 3;
    b.positions.push(ax, y1, az, ax, y0, az, bx, y0, bz, bx, y1, bz);
    b.normals.push(nx, ny, nz, nx, ny, nz, nx, ny, nz, nx, ny, nz);
    b.uvs.push(uv.u0, uv.v0, uv.u0, uv.v1, uv.u1, uv.v1, uv.u1, uv.v0);
    b.colors.push(
      topShade * tr, topShade * tg, topShade * tb,
      bottomShade * tr, bottomShade * tg, bottomShade * tb,
      bottomShade * tr, bottomShade * tg, bottomShade * tb,
      topShade * tr, topShade * tg, topShade * tb
    );
    b.indices.push(vIdx, vIdx + 1, vIdx + 2, vIdx, vIdx + 2, vIdx + 3);
    curTop = curBottom;
  }
}
