import * as THREE from 'three';

export const TILE_PX = 16;
export const ATLAS_COLS = 8;
export const ATLAS_ROWS = 4;
export const ATLAS_WIDTH = TILE_PX * ATLAS_COLS; // 128
export const ATLAS_HEIGHT = TILE_PX * ATLAS_ROWS; // 64

export enum AtlasTile {
  SandTop = 0,
  WetSandTop = 1,
  GrassTop = 2,
  GrassSide = 3,
  MeadowTop = 4,
  SoilSide = 5,
  CliffTop = 6,
  CliffSide = 7,

  PondBed = 8,
  CobbleTop = 9,
  WoodDeck = 10,
  FoliageOak = 11,
  FoliagePalm = 12,
  FoliagePine = 13,
  CottageWall = 14,
  RoofTerracotta = 15,

  TrunkBark = 16,
  StoneBoulder = 17,
  LilyPad = 18,
  CottageWindow = 19,
}

export interface TileUVRect {
  u0: number;
  v0: number;
  u1: number;
  v1: number;
}

export function getAtlasTileUV(tile: AtlasTile, vFractionTop = 0, vFractionBottom = 1): TileUVRect {
  const col = tile % ATLAS_COLS;
  const row = Math.floor(tile / ATLAS_COLS);
  const padU = 0.28 / ATLAS_WIDTH;
  const padV = 0.28 / ATLAS_HEIGHT;

  const uMin = (col * TILE_PX) / ATLAS_WIDTH + padU;
  const uMax = ((col + 1) * TILE_PX) / ATLAS_WIDTH - padU;

  // Canvas Y=0 is top; Three.js flipY=false DataTexture Y=0 is top row when mapped directly,
  // so let's use DataTexture with flipY = false so canvas row 0 maps cleanly to v in [0, 1/ATLAS_ROWS].
  const rowVTop = (row * TILE_PX) / ATLAS_HEIGHT;
  const rowVBottom = ((row + 1) * TILE_PX) / ATLAS_HEIGHT;
  const span = rowVBottom - rowVTop;

  const v0 = rowVTop + span * vFractionTop + padV;
  const v1 = rowVTop + span * vFractionBottom - padV;

  return { u0: uMin, v0, u1: uMax, v1 };
}

function pixelHash(x: number, y: number, seed: number): number {
  let h = Math.imul(x + 11, 374761393) ^ Math.imul(y + 23, 668265263) ^ Math.imul(seed, 2246822519);
  h = Math.imul(h ^ (h >>> 13), 3266489917);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967295;
}

function hexToRgb(hex: string): [number, number, number] {
  const clean = hex.replace('#', '');
  const n = parseInt(clean, 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

export function createPixelAtlasTexture(): THREE.DataTexture {
  const data = new Uint8Array(ATLAS_WIDTH * ATLAS_HEIGHT * 4);

  const setPx = (tile: AtlasTile, lx: number, ly: number, hex: string, jitter = 0) => {
    const col = tile % ATLAS_COLS;
    const row = Math.floor(tile / ATLAS_COLS);
    const gx = col * TILE_PX + lx;
    const gy = row * TILE_PX + ly;
    const idx = (gy * ATLAS_WIDTH + gx) * 4;
    const [r, g, b] = hexToRgb(hex);
    const delta = jitter !== 0 ? Math.round((pixelHash(lx, ly, tile * 31 + 7) - 0.5) * 2 * jitter) : 0;
    data[idx] = Math.max(0, Math.min(255, r + delta));
    data[idx + 1] = Math.max(0, Math.min(255, g + delta));
    data[idx + 2] = Math.max(0, Math.min(255, b + delta));
    data[idx + 3] = 255;
  };

  const fillTile = (tile: AtlasTile, palette: string[], weights: number[], jitter = 5) => {
    for (let y = 0; y < TILE_PX; y++) {
      for (let x = 0; x < TILE_PX; x++) {
        const r = pixelHash(x, y, tile * 97 + 13);
        let acc = 0;
        let chosen = palette[0];
        for (let i = 0; i < palette.length; i++) {
          acc += weights[i];
          if (r <= acc) {
            chosen = palette[i];
            break;
          }
        }
        setPx(tile, x, y, chosen, jitter);
      }
    }
  };

  // 0: Warm sunlit cream-gold beach sand
  fillTile(AtlasTile.SandTop, ['#faeab4', '#f4df9d', '#fff2c6', '#ebd188'], [0.55, 0.25, 0.15, 0.05], 3);
  // 1: Sunlit damp shoreline sand
  fillTile(AtlasTile.WetSandTop, ['#eed592', '#e5ca82', '#f5dfa2', '#daba70'], [0.55, 0.25, 0.14, 0.06], 3);
  // 2: Cozy grass top
  fillTile(AtlasTile.GrassTop, ['#7bc954', '#6ebc48', '#89d662', '#61ad3d'], [0.52, 0.26, 0.15, 0.07], 4);

  // 3: Blocky grass overhang over warm terracotta-earth
  for (let y = 0; y < TILE_PX; y++) {
    for (let x = 0; x < TILE_PX; x++) {
      const overhangDepth = 3 + (pixelHash(x, 0, 501) > 0.52 ? 1 : 0) + (pixelHash(x, 1, 709) > 0.8 ? 1 : 0);
      if (y < overhangDepth) {
        const shade = y === overhangDepth - 1 ? '#5aa638' : pixelHash(x, y, 33) > 0.6 ? '#85d35e' : '#73c14d';
        setPx(AtlasTile.GrassSide, x, y, shade, 3);
      } else if (y === overhangDepth) {
        setPx(AtlasTile.GrassSide, x, y, '#7f5539', 4); // subtle lip shadow
      } else {
        const dirt = pixelHash(x, y, 88) > 0.78 ? '#a87651' : pixelHash(x, y, 91) > 0.22 ? '#966542' : '#855737';
        setPx(AtlasTile.GrassSide, x, y, dirt, 4);
      }
    }
  }

  // 4: Lush wildflower meadow
  fillTile(AtlasTile.MeadowTop, ['#65bd49', '#58ae3e', '#76cc58'], [0.55, 0.28, 0.17], 3);
  const flowerSpots: Array<[number, number, string]> = [
    [3, 4, '#fff176'],
    [4, 4, '#ffd54f'],
    [11, 3, '#ff8a80'],
    [7, 10, '#ffffff'],
    [8, 10, '#fff59d'],
    [13, 12, '#80d8ff'],
    [2, 13, '#ffab91'],
  ];
  for (const [fx, fy, col] of flowerSpots) {
    setPx(AtlasTile.MeadowTop, fx, fy, col, 0);
  }

  // 5: Warm earthy soil side
  fillTile(AtlasTile.SoilSide, ['#966542', '#875838', '#a6744f', '#784c2f'], [0.5, 0.25, 0.17, 0.08], 4);

  // 6: Limestone cliff top
  fillTile(AtlasTile.CliffTop, ['#9ea6a9', '#8f989c', '#adb5b8', '#7f888c'], [0.5, 0.25, 0.18, 0.07], 4);

  // 7: Stratified blocky cliff side
  for (let y = 0; y < TILE_PX; y++) {
    const strataBand = y % 5 === 0 ? '#798287' : y % 3 === 0 ? '#99a2a6' : '#8b9499';
    for (let x = 0; x < TILE_PX; x++) {
      const crack = pixelHash(x, Math.floor(y / 2), 404) > 0.88 ? '#70797e' : strataBand;
      setPx(AtlasTile.CliffSide, x, y, crack, 4);
    }
  }

  // 8: Mossy pond bed
  fillTile(AtlasTile.PondBed, ['#6d8c74', '#5c7c65', '#7e9b82', '#8ca47e'], [0.45, 0.28, 0.17, 0.1], 5);

  // 9: Cobblestone path
  fillTile(AtlasTile.CobbleTop, ['#b8b2a6', '#a39d91', '#cbc5b9', '#8d877c'], [0.4, 0.3, 0.2, 0.1], 4);

  // 10: Cedar wood deck
  for (let y = 0; y < TILE_PX; y++) {
    const seam = y % 4 === 0;
    for (let x = 0; x < TILE_PX; x++) {
      setPx(AtlasTile.WoodDeck, x, y, seam ? '#7d5233' : '#b57c50', seam ? 2 : 5);
    }
  }

  // 11, 12, 13: Crisp voxel tree foliage
  fillTile(AtlasTile.FoliageOak, ['#5eb846', '#4ea338', '#74cc59', '#418f2d'], [0.42, 0.28, 0.2, 0.1], 4);
  fillTile(AtlasTile.FoliagePalm, ['#76cc46', '#61b535', '#8cde59', '#4f9e28'], [0.45, 0.28, 0.19, 0.08], 4);
  fillTile(AtlasTile.FoliagePine, ['#3d8a49', '#31753c', '#4ca159', '#276130'], [0.45, 0.28, 0.18, 0.09], 4);

  // 14: Cozy cream plaster & timber cottage wall
  for (let y = 0; y < TILE_PX; y++) {
    for (let x = 0; x < TILE_PX; x++) {
      const border = x <= 1 || x >= 14 || y <= 1 || y >= 14;
      setPx(AtlasTile.CottageWall, x, y, border ? '#7d5335' : '#f5ebd6', border ? 3 : 3);
    }
  }

  // 15: Terracotta roof shingles
  for (let y = 0; y < TILE_PX; y++) {
    const rowDark = y % 3 === 0;
    for (let x = 0; x < TILE_PX; x++) {
      setPx(AtlasTile.RoofTerracotta, x, y, rowDark ? '#b8533c' : '#d96b4f', 4);
    }
  }

  // 16: Tree trunk bark
  for (let y = 0; y < TILE_PX; y++) {
    for (let x = 0; x < TILE_PX; x++) {
      setPx(AtlasTile.TrunkBark, x, y, x % 3 === 0 ? '#734b2f' : '#8c5d3c', 4);
    }
  }

  // 17: Coastal stone boulder
  fillTile(AtlasTile.StoneBoulder, ['#939b9e', '#828a8d', '#a5adaf', '#728c69'], [0.45, 0.28, 0.19, 0.08], 4);

  // 18: Lily pad
  fillTile(AtlasTile.LilyPad, ['#57b552', '#489e43', '#6bc965'], [0.55, 0.28, 0.17], 3);
  setPx(AtlasTile.LilyPad, 7, 7, '#ff9eb5', 0);
  setPx(AtlasTile.LilyPad, 8, 7, '#ffc2d1', 0);

  // 19: Warm cottage window
  for (let y = 0; y < TILE_PX; y++) {
    for (let x = 0; x < TILE_PX; x++) {
      const inPane = x >= 4 && x <= 11 && y >= 4 && y <= 11;
      const frame = (x === 3 || x === 12 || x === 7 || x === 8) && y >= 3 && y <= 12 ||
                    (y === 3 || y === 12 || y === 7 || y === 8) && x >= 3 && x <= 12;
      if (frame) {
        setPx(AtlasTile.CottageWindow, x, y, '#6e472b', 2);
      } else if (inPane) {
        setPx(AtlasTile.CottageWindow, x, y, '#ffe082', 3);
      } else {
        setPx(AtlasTile.CottageWindow, x, y, '#f5ebd6', 3);
      }
    }
  }

  const texture = new THREE.DataTexture(data, ATLAS_WIDTH, ATLAS_HEIGHT, THREE.RGBAFormat);
  texture.magFilter = THREE.NearestFilter;
  texture.minFilter = THREE.NearestFilter;
  texture.generateMipmaps = false;
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.flipY = false;
  texture.needsUpdate = true;
  return texture;
}
