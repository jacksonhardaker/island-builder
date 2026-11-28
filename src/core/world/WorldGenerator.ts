import { ChunkedWorld } from './ChunkedWorld';
import {
  BLOCK_WORLD_SIZE,
  MIN_HEIGHT_STEPS,
  SEA_LEVEL_STEPS,
  SurfaceMaterial,
} from './types';

function hash2D(x: number, z: number, seed: number): number {
  let n = Math.imul(x, 374761393) + Math.imul(z, 668265263) + Math.imul(seed, 1442695041);
  n = (n ^ (n >>> 13)) >>> 0;
  n = Math.imul(n, 1274126177) >>> 0;
  return ((n ^ (n >>> 16)) >>> 0) / 4294967295;
}

function valueNoise2D(x: number, z: number, seed: number): number {
  const ix = Math.floor(x);
  const iz = Math.floor(z);
  const fx = x - ix;
  const fz = z - iz;
  const ux = fx * fx * (3 - 2 * fx);
  const uz = fz * fz * (3 - 2 * fz);

  const a = hash2D(ix, iz, seed);
  const b = hash2D(ix + 1, iz, seed);
  const c = hash2D(ix, iz + 1, seed);
  const d = hash2D(ix + 1, iz + 1, seed);

  return a + (b - a) * ux + (c - a) * uz + (a - b - c + d) * ux * uz;
}

function fbm2D(x: number, z: number, seed: number): number {
  return (
    valueNoise2D(x, z, seed) * 0.55 +
    valueNoise2D(x * 2.03, z * 2.03, seed + 31) * 0.3 +
    valueNoise2D(x * 4.11, z * 4.11, seed + 79) * 0.15
  );
}

export function createStarterIsland(seed = 42): ChunkedWorld {
  const halfExtent = 64; // 128x128 fine 0.25-unit blocks = 32x32 world units
  const world = new ChunkedWorld(halfExtent);

  for (let wz = -halfExtent; wz < halfExtent; wz++) {
    for (let wx = -halfExtent; wx < halfExtent; wx++) {
      // World-space coordinates (-16..+16) so physical island scale stays cozy & consistent
      const px = (wx + 0.5) * BLOCK_WORLD_SIZE;
      const pz = (wz + 0.5) * BLOCK_WORLD_SIZE;

      // Smooth organic dual-lobe island with a sheltered turquoise lagoon cove
      const dMain = Math.hypot((px + 1.4) / 9.4, (pz + 0.8) / 8.6);
      const dSpit = Math.hypot((px - 5.6) / 5.4, (pz - 2.6) / 4.8);
      const dCove = Math.hypot((px - 2.1) / 3.5, (pz - 3.9) / 3.1);

      const nBroad = (fbm2D(px * 0.16, pz * 0.16, seed) - 0.5) * 14.0;
      const nFine = (valueNoise2D(px * 0.55, pz * 0.55, seed + 109) - 0.5) * 2.6;

      // Smooth bell-shaped elevation profile so beaches and hills rise gradually over dozens of micro-steps!
      const mainBell = Math.max(0, 1.24 - dMain);
      const spitBell = Math.max(0, 1.12 - dSpit);
      const landShape = Math.max(
        Math.pow(mainBell, 1.35) * 26.0,
        Math.pow(spitBell, 1.3) * 17.0
      );
      const coveDip = Math.pow(Math.max(0, 1.0 - dCove), 1.4) * 13.5;

      let rawSteps = 5.5 + landShape + nBroad + nFine - coveDip;

      // Outside the coastal shoal shelf, taper smoothly down to MIN_HEIGHT_STEPS (0) so outer ocean is 100% uniform!
      const outerRadial = Math.min(dMain, dSpit);
      if (outerRadial > 1.08) {
        const shelfFade = Math.max(0, 1.0 - (outerRadial - 1.08) / 0.28);
        rawSteps *= shelfFade;
      }

      let height = Math.max(MIN_HEIGHT_STEPS, Math.min(56, Math.round(rawSteps)));

      // Sculpt a gentle highland meadow basin around world (-3.6, -2.6) cradling a crystal perched pond!
      const dPond = Math.hypot(px + 3.6, pz + 2.6);
      const pondRimSteps = 29;
      const pondWaterSteps = 28;
      if (dPond < 1.85) {
        const bowlDepth = Math.cos((dPond / 1.85) * (Math.PI * 0.5)) * 5.2;
        height = Math.round(pondWaterSteps - 1.2 - bowlDepth);
      } else if (dPond < 3.4) {
        // Gentle rounded meadow rim enclosing the pond
        const rimBlend = Math.sin(((dPond - 1.85) / 1.55) * Math.PI);
        height = Math.max(height, Math.round(pondRimSteps + rimBlend * 2.4));
      }

      // Level a cozy 5x5 block cottage garden terrace near world (0.25, -0.75) -> cells (-1..3, -5..-1)
      const dCottagePlot = Math.hypot(px - 0.25, pz + 0.75);
      if (dCottagePlot < 1.15) {
        height = Math.max(height, 26);
      }

      let waterLevel = height < SEA_LEVEL_STEPS ? SEA_LEVEL_STEPS : 0;
      let material = SurfaceMaterial.Sand;

      if (dPond < 1.9 && height < pondWaterSteps) {
        waterLevel = pondWaterSteps;
        material = SurfaceMaterial.PondBed;
      } else if (height <= SEA_LEVEL_STEPS + 2) {
        material = SurfaceMaterial.Sand;
      } else if (height <= SEA_LEVEL_STEPS + 4) {
        // Organic sandy-to-grass transition fringe
        material = fbm2D(px * 0.9, pz * 0.9, seed + 211) > 0.44 ? SurfaceMaterial.Grass : SurfaceMaterial.Sand;
      } else if (dCottagePlot < 0.95 && dCottagePlot > 0.55 && pz > -0.6) {
        material = SurfaceMaterial.CobblePath;
      } else if (height >= 36) {
        material = fbm2D(px * 0.6, pz * 0.6, seed + 307) > 0.48 ? SurfaceMaterial.LushMeadow : SurfaceMaterial.CliffStone;
      } else {
        material = fbm2D(px * 0.5, pz * 0.5, seed + 401) > 0.62 ? SurfaceMaterial.LushMeadow : SurfaceMaterial.Grass;
      }

      world.setCell(wx, wz, { height, waterLevel, material });
    }
  }

  // Place multi-block proportioned props (coordinates in 0.25u fine cells)
  const starterProps: Array<{ prefabId: string; wx: number; wz: number; rot: 0 | 1 | 2 | 3 }> = [
    { prefabId: 'cottage', wx: 1, wz: -3, rot: 0 },
    { prefabId: 'palm_tree', wx: 24, wz: 9, rot: 0 },
    { prefabId: 'palm_tree', wx: 17, wz: 19, rot: 2 },
    { prefabId: 'palm_tree', wx: -23, wz: 16, rot: 1 },
    { prefabId: 'oak_tree', wx: -23, wz: -11, rot: 0 },
    { prefabId: 'oak_tree', wx: -7, wz: -22, rot: 3 },
    { prefabId: 'oak_tree', wx: 11, wz: -15, rot: 1 },
    { prefabId: 'pine_tree', wx: -19, wz: -19, rot: 1 },
    { prefabId: 'pine_tree', wx: -12, wz: -25, rot: 2 },
    { prefabId: 'coastal_rock', wx: -31, wz: 5, rot: 2 },
    { prefabId: 'coastal_rock', wx: 27, wz: 15, rot: 1 },
    { prefabId: 'lily_pad', wx: -15, wz: -11, rot: 0 },
    { prefabId: 'lily_pad', wx: -12, wz: -9, rot: 2 },
    { prefabId: 'lily_pad', wx: -16, wz: -8, rot: 1 },
  ];

  starterProps.forEach((p, idx) => {
    const h = world.getHeight(p.wx, p.wz);
    const w = world.getWaterLevel(p.wx, p.wz);
    if (p.prefabId === 'lily_pad') {
      if (w > h) {
        world.setEntityAt({
          id: `starter_${idx}`,
          prefabId: p.prefabId,
          wx: p.wx,
          wz: p.wz,
          rotationQuarterTurns: p.rot,
          scaleSeed: hash2D(p.wx, p.wz, seed + idx),
          autoGenerated: true,
        });
      }
    } else if (h >= SEA_LEVEL_STEPS && w <= h) {
      world.setEntityAt({
        id: `starter_${idx}`,
        prefabId: p.prefabId,
        wx: p.wx,
        wz: p.wz,
        rotationQuarterTurns: p.rot,
        scaleSeed: hash2D(p.wx, p.wz, seed + idx),
      });
    }
  });

  world.markAllChunksDirty();
  return world;
}
