import * as THREE from 'three';

export const TILE_PX = 64; // 64x64 texels per tile (16x higher area fidelity than 16x16!)
export const ATLAS_COLS = 8;
export const ATLAS_ROWS = 8;
export const ATLAS_WIDTH = TILE_PX * ATLAS_COLS; // 512
export const ATLAS_HEIGHT = TILE_PX * ATLAS_ROWS; // 512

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
  TimberBeam = 20,
  FoliageCherry = 21,
  LighthouseStripe = 22,
  SailCanvas = 23,

  WoodPlankWall = 24,
  WoodWindowWarm = 25,
  WoodDoorPanel = 26,
  WoodShingleRoof = 27,
  MarineSlate = 28,
  CoralFish = 29,
  VillagerSkin = 30,
  VillagerCloth = 31,

  // Row 4: Whitewash & Terracotta + Weathered Driftwood
  WhitewashWall = 32,
  WhitewashWindow = 33,
  WhitewashDoor = 34,
  TerracottaBarrelRoof = 35,
  DriftwoodWall = 36,
  DriftwoodWindow = 37,
  DriftwoodDoor = 38,
  DriftwoodRoof = 39,

  // Row 5: Island Limestone + Red Clay Brick
  LimestoneWall = 40,
  LimestoneWindow = 41,
  LimestoneDoor = 42,
  SlateShingleRoof = 43,
  BrickWall = 44,
  BrickWindow = 45,
  BrickDoor = 46,
  CharcoalSlateRoof = 47,

  // Row 6: Bamboo & Palm Thatch + Shoji & Charred Cedar
  BambooWall = 48,
  BambooWindow = 49,
  BambooDoor = 50,
  PalmThatchRoof = 51,
  ShojiWall = 52,
  ShojiWindow = 53,
  ShojiDoor = 54,
  CharredTileRoof = 55,

  // Row 7: Volcanic Basalt & Copper + Nordic Painted Timber
  BasaltWall = 56,
  BasaltWindow = 57,
  BasaltDoor = 58,
  VerdigrisCopperRoof = 59,
  NordicWall = 60,
  NordicWindow = 61,
  NordicDoor = 62,
  DarkPineRoof = 63,
}

export interface TileUVRect {
  u0: number;
  v0: number;
  u1: number;
  v1: number;
}

/**
 * Returns UV rect for the full 64x64 tile or a specific sub-slice [uFrac0..uFrac1, vFrac0..vFrac1].
 * Inset by 0.25 texels to guarantee zero NearestFilter seam bleed.
 */
export function getAtlasTileUV(
  tile: AtlasTile,
  vFractionTop = 0,
  vFractionBottom = 1,
  uFractionLeft = 0,
  uFractionRight = 1
): TileUVRect {
  const col = tile % ATLAS_COLS;
  const row = Math.floor(tile / ATLAS_COLS);
  const padU = 0.22 / ATLAS_WIDTH;
  const padV = 0.22 / ATLAS_HEIGHT;

  const tileUMin = (col * TILE_PX) / ATLAS_WIDTH;
  const tileUSpan = TILE_PX / ATLAS_WIDTH;
  const tileVMin = (row * TILE_PX) / ATLAS_HEIGHT;
  const tileVSpan = TILE_PX / ATLAS_HEIGHT;

  return {
    u0: tileUMin + tileUSpan * uFractionLeft + padU,
    u1: tileUMin + tileUSpan * uFractionRight - padU,
    v0: tileVMin + tileVSpan * vFractionTop + padV,
    v1: tileVMin + tileVSpan * vFractionBottom - padV,
  };
}

function pixelHash(x: number, y: number, seed: number): number {
  // Wrap modulo 64 so 4x4 micro-block quadrants tile seamlessly across world units!
  const wx = ((x % TILE_PX) + TILE_PX) % TILE_PX;
  const wy = ((y % TILE_PX) + TILE_PX) % TILE_PX;
  let h = Math.imul(wx + 17, 374761393) ^ Math.imul(wy + 29, 668265263) ^ Math.imul(seed, 2246822519);
  h = Math.imul(h ^ (h >>> 13), 3266489917);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967295;
}

function tileableNoise(x: number, y: number, period: number, seed: number): number {
  const gx = (x / TILE_PX) * period;
  const gy = (y / TILE_PX) * period;
  const ix = Math.floor(gx);
  const iy = Math.floor(gy);
  const fx = gx - ix;
  const fy = gy - iy;
  const ux = fx * fx * (3 - 2 * fx);
  const uy = fy * fy * (3 - 2 * fy);

  const wrap = (v: number) => ((v % period) + period) % period;
  const a = pixelHash(wrap(ix), wrap(iy), seed);
  const b = pixelHash(wrap(ix + 1), wrap(iy), seed);
  const c = pixelHash(wrap(ix), wrap(iy + 1), seed);
  const d = pixelHash(wrap(ix + 1), wrap(iy + 1), seed);

  return a + (b - a) * ux + (c - a) * uy + (a - b - c + d) * ux * uy;
}

function hexToRgb(hex: string): [number, number, number] {
  const clean = hex.replace('#', '');
  const n = parseInt(clean, 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function mixRgb(a: [number, number, number], b: [number, number, number], t: number): [number, number, number] {
  return [
    Math.round(a[0] + (b[0] - a[0]) * t),
    Math.round(a[1] + (b[1] - a[1]) * t),
    Math.round(a[2] + (b[2] - a[2]) * t),
  ];
}

export function createPixelAtlasTexture(): THREE.DataTexture {
  const data = new Uint8Array(ATLAS_WIDTH * ATLAS_HEIGHT * 4);

  const setRgb = (tile: AtlasTile, lx: number, ly: number, rgb: [number, number, number], jitter = 0) => {
    if (lx < 0 || lx >= TILE_PX || ly < 0 || ly >= TILE_PX) return;
    const col = tile % ATLAS_COLS;
    const row = Math.floor(tile / ATLAS_COLS);
    const gx = col * TILE_PX + lx;
    const gy = row * TILE_PX + ly;
    const idx = (gy * ATLAS_WIDTH + gx) * 4;
    const delta = jitter !== 0 ? Math.round((pixelHash(lx, ly, tile * 37 + 11) - 0.5) * 2 * jitter) : 0;
    data[idx] = Math.max(0, Math.min(255, rgb[0] + delta));
    data[idx + 1] = Math.max(0, Math.min(255, rgb[1] + delta));
    data[idx + 2] = Math.max(0, Math.min(255, rgb[2] + delta));
    data[idx + 3] = 255;
  };

  const setHex = (tile: AtlasTile, lx: number, ly: number, hex: string, jitter = 0) => {
    setRgb(tile, lx, ly, hexToRgb(hex), jitter);
  };

  // 0 & 1: High-res wind-rippled sunlit sand & damp shoreline sand with tiny shells
  const sandLight = hexToRgb('#fbf0c9');
  const sandMid = hexToRgb('#f3df9e');
  const sandWarm = hexToRgb('#e7cc82');
  const wetLight = hexToRgb('#ecd391');
  const wetDark = hexToRgb('#d7b76e');

  for (let y = 0; y < TILE_PX; y++) {
    for (let x = 0; x < TILE_PX; x++) {
      const ripple = Math.sin(((x + y * 0.5) / TILE_PX) * Math.PI * 8 + tileableNoise(x, y, 8, 12) * 2.2) * 0.5 + 0.5;
      const fine = tileableNoise(x, y, 16, 19);
      const t = ripple * 0.55 + fine * 0.45;
      const sCol = t > 0.62 ? mixRgb(sandMid, sandLight, (t - 0.62) / 0.38) : mixRgb(sandWarm, sandMid, t / 0.62);
      setRgb(AtlasTile.SandTop, x, y, sCol, 3);

      const wCol = mixRgb(wetDark, wetLight, t);
      setRgb(AtlasTile.WetSandTop, x, y, wCol, 3);

      if (pixelHash(x, y, 901) > 0.993) {
        setHex(AtlasTile.SandTop, x, y, '#fffdf5', 0);
        setHex(AtlasTile.SandTop, (x + 1) % TILE_PX, y, '#f5d5c8', 0);
      }
    }
  }

  // 2 & 4: High-res lush clover grass & wildflower meadow (64x64)
  const grassDark = hexToRgb('#59a83b');
  const grassMid = hexToRgb('#72c24e');
  const grassBright = hexToRgb('#8ad863');
  const meadowDark = hexToRgb('#4f9e36');
  const meadowMid = hexToRgb('#67b947');
  const meadowBright = hexToRgb('#7fd15b');

  for (let y = 0; y < TILE_PX; y++) {
    for (let x = 0; x < TILE_PX; x++) {
      const patch = tileableNoise(x, y, 8, 41);
      const blade = pixelHash(x, Math.floor(y / 2), 43);
      const t = patch * 0.65 + blade * 0.35;
      const gCol = t > 0.58 ? mixRgb(grassMid, grassBright, (t - 0.58) / 0.42) : mixRgb(grassDark, grassMid, t / 0.58);
      setRgb(AtlasTile.GrassTop, x, y, gCol, 3);

      const mCol = t > 0.58 ? mixRgb(meadowMid, meadowBright, (t - 0.58) / 0.42) : mixRgb(meadowDark, meadowMid, t / 0.58);
      setRgb(AtlasTile.MeadowTop, x, y, mCol, 3);
    }
  }

  // Paint crisp multi-pixel wildflowers onto MeadowTop (petals + center!)
  const flowers: Array<[number, number, string, string]> = [
    [9, 11, '#ffffff', '#ffd54f'],
    [26, 8, '#ff8a80', '#fff59d'],
    [47, 14, '#fff176', '#f57f17'],
    [15, 31, '#80d8ff', '#fff9c4'],
    [36, 28, '#ffffff', '#ffd54f'],
    [54, 37, '#ffab91', '#fff59d'],
    [8, 51, '#fff176', '#fbc02d'],
    [29, 49, '#f48fb1', '#fff9c4'],
    [46, 55, '#ffffff', '#ffd54f'],
  ];
  for (const [fx, fy, petal, center] of flowers) {
    setHex(AtlasTile.MeadowTop, fx, fy, center, 0);
    setHex(AtlasTile.MeadowTop, fx - 1, fy, petal, 0);
    setHex(AtlasTile.MeadowTop, fx + 1, fy, petal, 0);
    setHex(AtlasTile.MeadowTop, fx, fy - 1, petal, 0);
    setHex(AtlasTile.MeadowTop, fx, fy + 1, petal, 0);
  }

  // 3 & 5: High-res GrassSide (organic pixel grass blades overhanging pebbled terracotta earth) & SoilSide
  const soilDark = hexToRgb('#784d31');
  const soilMid = hexToRgb('#946240');
  const soilLight = hexToRgb('#ab7652');

  for (let y = 0; y < TILE_PX; y++) {
    for (let x = 0; x < TILE_PX; x++) {
      const nSoil = tileableNoise(x, y, 12, 67);
      const pebble = tileableNoise(x, y, 24, 71);
      const sCol = pebble > 0.78 ? soilLight : mixRgb(soilDark, soilMid, nSoil);
      setRgb(AtlasTile.SoilSide, x, y, sCol, 4);

      const overhang =
        6 +
        Math.round(tileableNoise(x, 0, 12, 83) * 4) +
        (pixelHash(x, 1, 89) > 0.65 ? 2 : 0);
      if (y < overhang) {
        const bladeShade = y >= overhang - 2 ? grassDark : pixelHash(x, y, 93) > 0.55 ? grassBright : grassMid;
        setRgb(AtlasTile.GrassSide, x, y, bladeShade, 3);
      } else if (y === overhang) {
        setHex(AtlasTile.GrassSide, x, y, '#633e26', 3);
      } else {
        setRgb(AtlasTile.GrassSide, x, y, sCol, 4);
      }
    }
  }

  // 6 & 7: High-res Limestone CliffTop & Stratified CliffSide
  const rockDark = hexToRgb('#737d82');
  const rockLight = hexToRgb('#adb6ba');

  for (let y = 0; y < TILE_PX; y++) {
    const strata = Math.sin((y / TILE_PX) * Math.PI * 10) * 0.5 + 0.5;
    const seamLine = y % 11 === 0 || y % 17 === 0;
    for (let x = 0; x < TILE_PX; x++) {
      const rTop = tileableNoise(x, y, 12, 105);
      setRgb(AtlasTile.CliffTop, x, y, mixRgb(rockDark, rockLight, rTop), 3);

      const crack = tileableNoise(x, y * 0.5, 16, 113);
      const baseRock = seamLine
        ? rockDark
        : mixRgb(rockDark, rockLight, strata * 0.55 + crack * 0.45);
      setRgb(AtlasTile.CliffSide, x, y, baseRock, 3);
    }
  }

  // 8: Mossy PondBed pebbles
  const pondA = hexToRgb('#5a7d66');
  const pondB = hexToRgb('#7ea184');
  for (let y = 0; y < TILE_PX; y++) {
    for (let x = 0; x < TILE_PX; x++) {
      const p = tileableNoise(x, y, 16, 131);
      setRgb(AtlasTile.PondBed, x, y, mixRgb(pondA, pondB, p), 4);
    }
  }

  // 9: Rounded Cobblestone Path
  for (let y = 0; y < TILE_PX; y++) {
    for (let x = 0; x < TILE_PX; x++) {
      const rowShift = Math.floor(y / 8) % 2 === 0 ? 0 : 5;
      const mortar = y % 8 === 0 || (x + rowShift) % 10 === 0;
      if (mortar) {
        setHex(AtlasTile.CobbleTop, x, y, '#7f8576', 3);
      } else {
        const stoneTone = pixelHash(Math.floor((x + rowShift) / 10), Math.floor(y / 8), 149);
        setRgb(
          AtlasTile.CobbleTop,
          x,
          y,
          mixRgb(hexToRgb('#9e988e'), hexToRgb('#c9c3b8'), stoneTone),
          3
        );
      }
    }
  }

  // 10: Warm Cedar Wood Planks
  for (let y = 0; y < TILE_PX; y++) {
    const seam = y % 8 === 0;
    for (let x = 0; x < TILE_PX; x++) {
      const grain = tileableNoise(x * 0.4, y, 16, 163);
      setRgb(
        AtlasTile.WoodDeck,
        x,
        y,
        seam ? hexToRgb('#6e462a') : mixRgb(hexToRgb('#a36d43'), hexToRgb('#c4895a'), grain),
        3
      );
    }
  }

  // 11, 12, 13: Crisp 64x64 Voxel Leaf Clusters (Oak, Palm, Pine)
  const paintFoliage = (tile: AtlasTile, dark: string, mid: string, light: string, seed: number) => {
    const cD = hexToRgb(dark);
    const cM = hexToRgb(mid);
    const cL = hexToRgb(light);
    for (let y = 0; y < TILE_PX; y++) {
      for (let x = 0; x < TILE_PX; x++) {
        const cluster = tileableNoise(x, y, 14, seed);
        const crisp = pixelHash(Math.floor(x / 2), Math.floor(y / 2), seed + 5);
        const v = cluster * 0.65 + crisp * 0.35;
        setRgb(tile, x, y, v > 0.6 ? mixRgb(cM, cL, (v - 0.6) / 0.4) : mixRgb(cD, cM, v / 0.6), 3);
      }
    }
  };
  paintFoliage(AtlasTile.FoliageOak, '#3d8f2c', '#5cb844', '#80d862', 201);
  paintFoliage(AtlasTile.FoliagePalm, '#499c26', '#6ec943', '#96e667', 211);
  paintFoliage(AtlasTile.FoliagePine, '#265e30', '#398546', '#53a660', 223);
  paintFoliage(AtlasTile.FoliageCherry, '#e07a9a', '#f7a8c0', '#ffd6e5', 229);

  // 22 & 23: Lighthouse red/white painted masonry & warm linen windmill sail / lantern glow
  for (let y = 0; y < TILE_PX; y++) {
    const redBand = y < 32;
    for (let x = 0; x < TILE_PX; x++) {
      const brick = tileableNoise(x, y, 14, 311);
      setRgb(
        AtlasTile.LighthouseStripe,
        x,
        y,
        redBand
          ? mixRgb(hexToRgb('#bf3b30'), hexToRgb('#de5447'), brick)
          : mixRgb(hexToRgb('#e6e9ec'), hexToRgb('#ffffff'), brick),
        2
      );

      const weave = ((x + y) % 4 === 0) ? 0.92 : 1.0;
      const sail = mixRgb(hexToRgb('#f2e8cf'), hexToRgb('#fffdf5'), brick * weave);
      setRgb(AtlasTile.SailCanvas, x, y, sail, 2);
    }
  }

  // 14 & 19 & 20: Cream Plaster Cottage Wall, Framed Glowing Window, and Timber Beam
  for (let y = 0; y < TILE_PX; y++) {
    for (let x = 0; x < TILE_PX; x++) {
      const plaster = mixRgb(hexToRgb('#efe3ca'), hexToRgb('#faf2e1'), tileableNoise(x, y, 10, 241));
      const frame = x < 5 || x >= 59 || y < 5 || y >= 59;
      setRgb(AtlasTile.CottageWall, x, y, frame ? hexToRgb('#784e30') : plaster, 2);
      setRgb(AtlasTile.TimberBeam, x, y, mixRgb(hexToRgb('#6b4428'), hexToRgb('#855736'), tileableNoise(x, y, 12, 251)), 2);

      // Detailed 4-pane glowing window with shutters & flower sill
      const inWindowOuter = x >= 16 && x <= 47 && y >= 14 && y <= 45;
      const mullion = (x >= 30 && x <= 33) || (y >= 28 && y <= 31);
      const borderFrame =
        inWindowOuter && (x <= 19 || x >= 44 || y <= 17 || y >= 42 || mullion);
      const flowerBox = x >= 14 && x <= 49 && y >= 46 && y <= 52;

      if (flowerBox) {
        const flower = y <= 48 && pixelHash(x, y, 263) > 0.55;
        setHex(AtlasTile.CottageWindow, x, y, flower ? '#ff7961' : '#559e38', 3);
      } else if (borderFrame) {
        setHex(AtlasTile.CottageWindow, x, y, '#694226', 2);
      } else if (inWindowOuter) {
        const glow = mixRgb(hexToRgb('#ffd56b'), hexToRgb('#fff0b3'), (64 - y) / 64);
        setRgb(AtlasTile.CottageWindow, x, y, glow, 2);
      } else {
        setRgb(AtlasTile.CottageWindow, x, y, frame ? hexToRgb('#784e30') : plaster, 2);
      }
    }
  }

  // 15: Scalloped Terracotta Roof Shingles
  for (let y = 0; y < TILE_PX; y++) {
    const course = Math.floor(y / 8);
    const localY = y % 8;
    const shift = (course % 2) * 5;
    for (let x = 0; x < TILE_PX; x++) {
      const localX = (x + shift) % 10;
      const shadowLip = localY === 0 || (localY === 1 && (localX === 0 || localX === 9));
      const verticalGroove = localX === 0;
      const baseHex = shadowLip ? '#9e412c' : verticalGroove ? '#b54f38' : '#db6d51';
      setHex(AtlasTile.RoofTerracotta, x, y, baseHex, 4);
    }
  }

  // 16: Segmented Tree Bark
  for (let y = 0; y < TILE_PX; y++) {
    for (let x = 0; x < TILE_PX; x++) {
      const groove = (x + Math.round(tileableNoise(x, y, 8, 281) * 3)) % 7 === 0;
      setHex(AtlasTile.TrunkBark, x, y, groove ? '#664127' : '#8a5b3a', 4);
    }
  }

  // 17: Moss-kissed Coastal Stone Boulder
  for (let y = 0; y < TILE_PX; y++) {
    for (let x = 0; x < TILE_PX; x++) {
      const m = tileableNoise(x, y, 10, 293);
      setRgb(
        AtlasTile.StoneBoulder,
        x,
        y,
        m > 0.72 ? hexToRgb('#6d9458') : mixRgb(hexToRgb('#7d868a'), hexToRgb('#a6afb3'), m),
        3
      );
    }
  }

  // 18: Detailed Pond Lily Pad with pink lotus
  for (let y = 0; y < TILE_PX; y++) {
    for (let x = 0; x < TILE_PX; x++) {
      const d = Math.hypot(x - 32, y - 32);
      if (d < 8) {
        setHex(AtlasTile.LilyPad, x, y, d < 3 ? '#ffe082' : '#ff9eb5', 2);
      } else {
        const vein = Math.abs(x - 32) <= 1 || Math.abs(y - 32) <= 1;
        setHex(AtlasTile.LilyPad, x, y, vein ? '#469641' : '#5ec258', 3);
      }
    }
  }

  // 24, 25, 26: Warm Cedar Clapboard Wall, Mullioned Timber Window, and Framed Wooden Door
  for (let y = 0; y < TILE_PX; y++) {
    const plankIdx = Math.floor(y / 8);
    const localY = y % 8;
    const buttJointX = (plankIdx * 23 + 11) % TILE_PX;
    for (let x = 0; x < TILE_PX; x++) {
      const grain = tileableNoise(x * 0.5, y * 2.0, 10, 401);
      const isSeam = localY === 0 || (Math.abs(x - buttJointX) <= 0 && localY < 7);
      const isTrim = x <= 2 || x >= 61;
      const plankBase = mixRgb(hexToRgb('#a66e3f'), hexToRgb('#c48852'), grain);
      const wallRgb = isTrim
        ? hexToRgb('#6e4627')
        : isSeam
        ? hexToRgb('#7a4e2c')
        : plankBase;

      setRgb(AtlasTile.WoodPlankWall, x, y, wallRgb, 2);

      // 25: Warm glowing 4-pane timber window
      const inWin = x >= 15 && x <= 48 && y >= 14 && y <= 46;
      const winMullion = (x >= 30 && x <= 33) || (y >= 29 && y <= 32);
      const winFrame = inWin && (x <= 18 || x >= 45 || y <= 17 || y >= 43 || winMullion);
      const winSill = x >= 12 && x <= 51 && y >= 47 && y <= 51;
      if (winSill) {
        setHex(AtlasTile.WoodWindowWarm, x, y, '#633d22', 2);
      } else if (winFrame) {
        setHex(AtlasTile.WoodWindowWarm, x, y, '#5c381e', 2);
      } else if (inWin) {
        const glow = mixRgb(hexToRgb('#ffd166'), hexToRgb('#fff2bd'), (64 - y) / 64);
        setRgb(AtlasTile.WoodWindowWarm, x, y, glow, 2);
      } else {
        setRgb(AtlasTile.WoodWindowWarm, x, y, wallRgb, 2);
      }

      // 26: Framed cedar doorway with brass latch
      const inDoor = x >= 16 && x <= 47 && y >= 10;
      const doorFrame = inDoor && (x <= 19 || x >= 44 || y <= 13);
      const doorLatch = x >= 39 && x <= 41 && y >= 35 && y <= 38;
      const doorPlankGroove = inDoor && (x === 26 || x === 32 || x === 38);
      if (doorLatch) {
        setHex(AtlasTile.WoodDoorPanel, x, y, '#f4c552', 1);
      } else if (doorFrame) {
        setHex(AtlasTile.WoodDoorPanel, x, y, '#59361d', 2);
      } else if (inDoor) {
        setHex(AtlasTile.WoodDoorPanel, x, y, doorPlankGroove ? '#663f23' : '#825230', 2);
      } else {
        setRgb(AtlasTile.WoodDoorPanel, x, y, wallRgb, 2);
      }
    }
  }

  // 27: Layered Weathered Cedar Roof Shingles
  for (let y = 0; y < TILE_PX; y++) {
    const course = Math.floor(y / 8);
    const localY = y % 8;
    const shift = (course % 2) * 6;
    for (let x = 0; x < TILE_PX; x++) {
      const localX = (x + shift) % 12;
      const shadowLip = localY === 0;
      const sideGap = localX === 0;
      const tone = tileableNoise(x, y, 8, 433);
      const shingleRgb = shadowLip
        ? hexToRgb('#4f311c')
        : sideGap
        ? hexToRgb('#613d24')
        : mixRgb(hexToRgb('#7c5032'), hexToRgb('#996643'), tone);
      setRgb(AtlasTile.WoodShingleRoof, x, y, shingleRgb, 3);
    }
  }

  // 28, 29, 30, 31: Marine Slate, Shimmering Coral Fish, Villager Skin & Neutral Tunic
  for (let y = 0; y < TILE_PX; y++) {
    for (let x = 0; x < TILE_PX; x++) {
      const nMarine = tileableNoise(x, y, 8, 457);
      setRgb(AtlasTile.MarineSlate, x, y, mixRgb(hexToRgb('#48657a'), hexToRgb('#6e90a8'), nMarine), 2);

      const nFish = tileableNoise(x, y, 10, 479);
      setRgb(AtlasTile.CoralFish, x, y, mixRgb(hexToRgb('#ff8c42'), hexToRgb('#ffd166'), nFish), 3);

      setRgb(AtlasTile.VillagerSkin, x, y, mixRgb(hexToRgb('#f0bfa0'), hexToRgb('#f7cfb6'), nMarine * 0.5), 1);

      const weave = ((x + y) & 3) === 0 ? 0.95 : 1.0;
      const clothBase = mixRgb(hexToRgb('#e6e2d8'), hexToRgb('#f7f4eb'), nFish * 0.5);
      setRgb(
        AtlasTile.VillagerCloth,
        x,
        y,
        [Math.round(clothBase[0] * weave), Math.round(clothBase[1] * weave), Math.round(clothBase[2] * weave)],
        1
      );
    }
  }

  // Helper to stamp a cozy framed window & doorway onto any pack's wall pixel
  const paintWindowAndDoor = (
    winTile: AtlasTile,
    doorTile: AtlasTile,
    x: number,
    y: number,
    wallRgb: [number, number, number],
    frameHex: string,
    sillHex: string,
    doorPanelHex: string,
    doorGrooveHex: string,
    glowBotHex = '#ffd166',
    glowTopHex = '#fff2bd',
    latchHex = '#f4c552'
  ) => {
    const inWin = x >= 15 && x <= 48 && y >= 14 && y <= 46;
    const winMullion = (x >= 30 && x <= 33) || (y >= 29 && y <= 32);
    const winFrame = inWin && (x <= 18 || x >= 45 || y <= 17 || y >= 43 || winMullion);
    const winSill = x >= 12 && x <= 51 && y >= 47 && y <= 51;
    if (winSill) {
      setHex(winTile, x, y, sillHex, 2);
    } else if (winFrame) {
      setHex(winTile, x, y, frameHex, 2);
    } else if (inWin) {
      const glow = mixRgb(hexToRgb(glowBotHex), hexToRgb(glowTopHex), (64 - y) / 64);
      setRgb(winTile, x, y, glow, 2);
    } else {
      setRgb(winTile, x, y, wallRgb, 2);
    }

    const inDoor = x >= 16 && x <= 47 && y >= 10;
    const doorFrame = inDoor && (x <= 19 || x >= 44 || y <= 13);
    const doorLatch = x >= 39 && x <= 41 && y >= 35 && y <= 38;
    const doorPlankGroove = inDoor && (x === 26 || x === 32 || x === 38);
    if (doorLatch) {
      setHex(doorTile, x, y, latchHex, 1);
    } else if (doorFrame) {
      setHex(doorTile, x, y, frameHex, 2);
    } else if (inDoor) {
      setHex(doorTile, x, y, doorPlankGroove ? doorGrooveHex : doorPanelHex, 2);
    } else {
      setRgb(doorTile, x, y, wallRgb, 2);
    }
  };

  // Row 4A (32..35): Whitewash & Terracotta (Mediterranean)
  for (let y = 0; y < TILE_PX; y++) {
    for (let x = 0; x < TILE_PX; x++) {
      const plaster = tileableNoise(x, y, 8, 501) * 0.7 + tileableNoise(x, y, 16, 509) * 0.3;
      const isBasePlinth = y >= 58;
      const wallRgb = isBasePlinth
        ? mixRgb(hexToRgb('#cfc5b4'), hexToRgb('#ddd5c6'), plaster)
        : mixRgb(hexToRgb('#e5ded0'), hexToRgb('#f4efe4'), plaster);
      setRgb(AtlasTile.WhitewashWall, x, y, wallRgb, 2);
      paintWindowAndDoor(
        AtlasTile.WhitewashWindow,
        AtlasTile.WhitewashDoor,
        x,
        y,
        wallRgb,
        '#3f7499',
        '#d4cab8',
        '#4e87ad',
        '#396787',
        '#ffd678',
        '#fff5cc'
      );

      // Curved terracotta barrel tiles
      const colSpan = x % 12;
      const rowSpan = y % 16;
      const ridge = colSpan === 0 || colSpan === 11;
      const lip = rowSpan === 0 || rowSpan === 1;
      const nClay = tileableNoise(x, y, 8, 521);
      const roofRgb = lip
        ? hexToRgb('#8a3c24')
        : ridge
        ? hexToRgb('#a84d30')
        : mixRgb(hexToRgb('#c45f3d'), hexToRgb('#de7a54'), nClay);
      setRgb(AtlasTile.TerracottaBarrelRoof, x, y, roofRgb, 3);
    }
  }

  // Row 4B (36..39): Weathered Driftwood (Coastal Pier)
  for (let y = 0; y < TILE_PX; y++) {
    const plankIdx = Math.floor(y / 8);
    const localY = y % 8;
    const buttJointX = (plankIdx * 19 + 7) % TILE_PX;
    const course = Math.floor(y / 8);
    const shift = (course % 2) * 6;
    for (let x = 0; x < TILE_PX; x++) {
      const grain = tileableNoise(x * 0.5, y * 2.0, 10, 541);
      const isSeam = localY === 0 || (Math.abs(x - buttJointX) <= 0 && localY < 7);
      const isTrim = x <= 2 || x >= 61;
      const wallRgb = isTrim
        ? hexToRgb('#6d685e')
        : isSeam
        ? hexToRgb('#7a756b')
        : mixRgb(hexToRgb('#9d978b'), hexToRgb('#bbb5a8'), grain);
      setRgb(AtlasTile.DriftwoodWall, x, y, wallRgb, 2);
      paintWindowAndDoor(
        AtlasTile.DriftwoodWindow,
        AtlasTile.DriftwoodDoor,
        x,
        y,
        wallRgb,
        '#625e55',
        '#757065',
        '#898478',
        '#6c685e'
      );

      const localX = (x + shift) % 12;
      const tone = tileableNoise(x, y, 8, 557);
      const roofRgb =
        localY === 0
          ? hexToRgb('#5d5a52')
          : localX === 0
          ? hexToRgb('#706c63')
          : mixRgb(hexToRgb('#8b867b'), hexToRgb('#a6a094'), tone);
      setRgb(AtlasTile.DriftwoodRoof, x, y, roofRgb, 3);
    }
  }

  // Row 5A (40..43): Island Limestone (Highland Masonry)
  for (let y = 0; y < TILE_PX; y++) {
    const rowIdx = Math.floor(y / 12);
    const localY = y % 12;
    const rowOff = (rowIdx % 2) * 10;
    const shCourse = Math.floor(y / 8);
    const shLocalY = y % 8;
    const shShift = (shCourse % 2) * 6;
    for (let x = 0; x < TILE_PX; x++) {
      const localX = (x + rowOff) % 20;
      const mortar = localY === 0 || localX === 0;
      const blockSeed = (rowIdx * 13 + Math.floor((x + rowOff) / 20) * 7) % 11;
      const stoneVar = tileableNoise(x, y, 10, 571) * 0.6 + (blockSeed / 11) * 0.4;
      const wallRgb = mortar
        ? hexToRgb('#9c9380')
        : mixRgb(hexToRgb('#cbc1aa'), hexToRgb('#e2dac6'), stoneVar);
      setRgb(AtlasTile.LimestoneWall, x, y, wallRgb, 2);
      paintWindowAndDoor(
        AtlasTile.LimestoneWindow,
        AtlasTile.LimestoneDoor,
        x,
        y,
        wallRgb,
        '#7b7364',
        '#9c9380',
        '#6d5039',
        '#543c29'
      );

      const shLocalX = (x + shShift) % 12;
      const tone = tileableNoise(x, y, 8, 587);
      const roofRgb =
        shLocalY === 0
          ? hexToRgb('#3d4852')
          : shLocalX === 0
          ? hexToRgb('#4a5763')
          : mixRgb(hexToRgb('#596774'), hexToRgb('#728290'), tone);
      setRgb(AtlasTile.SlateShingleRoof, x, y, roofRgb, 3);
    }
  }

  // Row 5B (44..47): Red Clay Brick (Harbor Town)
  for (let y = 0; y < TILE_PX; y++) {
    const rowIdx = Math.floor(y / 8);
    const localY = y % 8;
    const rowOff = (rowIdx % 2) * 8;
    const shCourse = Math.floor(y / 8);
    const shShift = (shCourse % 2) * 6;
    for (let x = 0; x < TILE_PX; x++) {
      const localX = (x + rowOff) % 16;
      const isQuoin = (x <= 4 || x >= 59) && rowIdx % 2 === 0;
      const mortar = localY === 0 || localX === 0;
      const brickNoise = tileableNoise(x, y, 12, 601);
      const wallRgb = isQuoin
        ? mixRgb(hexToRgb('#cfc2a8'), hexToRgb('#dfd3bc'), brickNoise)
        : mortar
        ? hexToRgb('#c9beab')
        : mixRgb(hexToRgb('#994333'), hexToRgb('#bd5944'), brickNoise);
      setRgb(AtlasTile.BrickWall, x, y, wallRgb, 2);
      paintWindowAndDoor(
        AtlasTile.BrickWindow,
        AtlasTile.BrickDoor,
        x,
        y,
        wallRgb,
        '#dcd3c2',
        '#bfb49e',
        '#5e3b27',
        '#472c1c'
      );

      const shLocalX = (x + shShift) % 12;
      const tone = tileableNoise(x, y, 8, 617);
      const roofRgb =
        localY === 0
          ? hexToRgb('#2a3038')
          : shLocalX === 0
          ? hexToRgb('#363d47')
          : mixRgb(hexToRgb('#424a56'), hexToRgb('#586270'), tone);
      setRgb(AtlasTile.CharcoalSlateRoof, x, y, roofRgb, 3);
    }
  }

  // Row 6A (48..51): Bamboo & Palm Thatch (Tropical Tiki)
  for (let y = 0; y < TILE_PX; y++) {
    const nodeRing = y % 16 === 0 || y % 16 === 1;
    const thatchTier = y % 10;
    for (let x = 0; x < TILE_PX; x++) {
      const stalkX = x % 8;
      const stalkGap = stalkX === 0;
      const bambooNoise = tileableNoise(x * 2, y * 0.5, 10, 631);
      const wallRgb = stalkGap
        ? hexToRgb('#7d6332')
        : nodeRing
        ? hexToRgb('#94773d')
        : mixRgb(hexToRgb('#bfa15b'), hexToRgb('#d9be76'), bambooNoise);
      setRgb(AtlasTile.BambooWall, x, y, wallRgb, 2);
      paintWindowAndDoor(
        AtlasTile.BambooWindow,
        AtlasTile.BambooDoor,
        x,
        y,
        wallRgb,
        '#75592b',
        '#8f6f39',
        '#9c7c41',
        '#7d6130'
      );

      // Layered woven palm thatch
      const reedStreak = ((x + Math.floor(y / 10) * 3) % 4) === 0;
      const thatchNoise = tileableNoise(x * 2, y, 12, 647);
      const roofRgb =
        thatchTier === 9
          ? hexToRgb('#7a5b28')
          : reedStreak
          ? mixRgb(hexToRgb('#9c7736'), hexToRgb('#b38b42'), thatchNoise)
          : mixRgb(hexToRgb('#ba9247'), hexToRgb('#d4ad5d'), thatchNoise);
      setRgb(AtlasTile.PalmThatchRoof, x, y, roofRgb, 3);
    }
  }

  // Row 6B (52..55): Shoji & Charred Cedar (Japanese Sanctuary)
  for (let y = 0; y < TILE_PX; y++) {
    const shojiHoriz = y <= 3 || y >= 60 || y % 16 === 0 || y % 16 === 1;
    const tileRow = y % 12;
    for (let x = 0; x < TILE_PX; x++) {
      const shojiVert = x <= 3 || x >= 60 || x % 16 === 0 || x % 16 === 1;
      const paperGrain = tileableNoise(x, y, 8, 661);
      const isFrame = shojiHoriz || shojiVert;
      const wallRgb = isFrame
        ? mixRgb(hexToRgb('#2d2826'), hexToRgb('#3f3835'), paperGrain)
        : mixRgb(hexToRgb('#e8dec4'), hexToRgb('#f5edd6'), paperGrain);
      setRgb(AtlasTile.ShojiWall, x, y, wallRgb, 2);

      // Backlit warm shoji window & sliding shoji door
      paintWindowAndDoor(
        AtlasTile.ShojiWindow,
        AtlasTile.ShojiDoor,
        x,
        y,
        wallRgb,
        '#2b2624',
        '#38322f',
        '#ebe0c5',
        '#3a3431',
        '#ffdf85',
        '#fff6d6',
        '#3a3431'
      );

      // Curved dark ceramic kawara roof tiles
      const col = x % 10;
      const nKawara = tileableNoise(x, y, 8, 677);
      const roofRgb =
        tileRow === 0
          ? hexToRgb('#1e2329')
          : col === 0
          ? hexToRgb('#282e36')
          : mixRgb(hexToRgb('#323a44'), hexToRgb('#46505d'), nKawara);
      setRgb(AtlasTile.CharredTileRoof, x, y, roofRgb, 3);
    }
  }

  // Row 7A (56..59): Volcanic Basalt & Copper (Lighthouse Forge)
  for (let y = 0; y < TILE_PX; y++) {
    const rowIdx = Math.floor(y / 12);
    const localY = y % 12;
    const rowOff = (rowIdx % 2) * 8;
    for (let x = 0; x < TILE_PX; x++) {
      const localX = (x + rowOff) % 16;
      const joint = localY === 0 || localX === 0;
      const nStone = tileableNoise(x, y, 12, 701);
      const wallRgb = joint
        ? hexToRgb('#2b2d32')
        : mixRgb(hexToRgb('#44474e'), hexToRgb('#5c6068'), nStone);
      setRgb(AtlasTile.BasaltWall, x, y, wallRgb, 2);
      paintWindowAndDoor(
        AtlasTile.BasaltWindow,
        AtlasTile.BasaltDoor,
        x,
        y,
        wallRgb,
        '#25272b',
        '#383b42',
        '#3d332c',
        '#2a221d',
        '#ffb84d',
        '#ffe59e'
      );

      // Standing-seam patinated verdigris copper roof
      const seam = x % 12 === 0 || x % 12 === 1;
      const patina = tileableNoise(x, y, 8, 719);
      const roofRgb = seam
        ? hexToRgb('#346e60')
        : mixRgb(hexToRgb('#458f7c'), hexToRgb('#67b59f'), patina);
      setRgb(AtlasTile.VerdigrisCopperRoof, x, y, roofRgb, 3);
    }
  }

  // Row 7B (60..63): Nordic Painted Timber (Fjord Village)
  for (let y = 0; y < TILE_PX; y++) {
    const plankIdx = Math.floor(y / 8);
    const localY = y % 8;
    const buttJointX = (plankIdx * 21 + 9) % TILE_PX;
    const shCourse = Math.floor(y / 8);
    const shShift = (shCourse % 2) * 6;
    for (let x = 0; x < TILE_PX; x++) {
      const grain = tileableNoise(x * 0.5, y * 2.0, 10, 733);
      const isSeam = localY === 0 || (Math.abs(x - buttJointX) <= 0 && localY < 7);
      const isWhiteTrim = x <= 3 || x >= 60;
      const wallRgb = isWhiteTrim
        ? hexToRgb('#edf0ea')
        : isSeam
        ? hexToRgb('#7c2822')
        : mixRgb(hexToRgb('#9e352d'), hexToRgb('#b8443b'), grain);
      setRgb(AtlasTile.NordicWall, x, y, wallRgb, 2);
      paintWindowAndDoor(
        AtlasTile.NordicWindow,
        AtlasTile.NordicDoor,
        x,
        y,
        wallRgb,
        '#eef0eb',
        '#dfe3dc',
        '#395c6b',
        '#2b4652'
      );

      const shLocalX = (x + shShift) % 12;
      const tone = tileableNoise(x, y, 8, 751);
      const roofRgb =
        localY === 0
          ? hexToRgb('#262d35')
          : shLocalX === 0
          ? hexToRgb('#303943')
          : mixRgb(hexToRgb('#3a4550'), hexToRgb('#4d5a67'), tone);
      setRgb(AtlasTile.DarkPineRoof, x, y, roofRgb, 3);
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
