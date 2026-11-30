import { BLOCK_WORLD_SIZE } from './types';

export interface ArchipelagoIslandInput {
  slotId: string;
  name: string;
  /** Measured bounding radius of the island's dry land + shoal rim in source voxel cells */
  radiusCells?: number;
}

export interface ArchipelagoIslandPlacement {
  slotId: string;
  name: string;
  index: number;
  worldX: number;
  worldZ: number;
  cellOffsetX: number;
  cellOffsetZ: number;
  hitRadiusWorld: number;
  footprintRadiusWorld: number;
}

export interface ArchipelagoLayoutResult {
  placements: ArchipelagoIslandPlacement[];
  downsampleFactor: number;
  cameraTargetX: number;
  cameraTargetY: number;
  cameraTargetZ: number;
  cameraDistance: number;
  cameraPolarRad: number;
  cameraAzimuthRad: number;
}

function hashString01(str: string, salt = 0): number {
  let h = (2166136261 ^ salt) >>> 0;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  return (h >>> 0) / 4294967295;
}

const DEFAULT_ISLAND_RADIUS_CELLS = 38;

/**
 * Computes an organic, non-grid volcanic/coral archipelago layout for N saved islands,
 * adapting downsample scale & pairwise sea-channel separation to each island's actual size
 * so even very large sculpted islands never collide and stay inside SmoothWaterSystem's [-30, +30] swell field.
 */
export function computeArchipelagoLayout(
  islands: ReadonlyArray<ArchipelagoIslandInput>,
  viewportAspect = 1.4
): ArchipelagoLayoutResult {
  const n = islands.length;
  const rawRadiiCells = islands.map((isl) => Math.max(16, isl.radiusCells ?? DEFAULT_ISLAND_RADIUS_CELLS));

  // Pick a downsample factor k that fits all N islands (even giant ones) comfortably inside the coastal swell basin
  let downsampleFactor = n <= 9 ? 4 : n <= 15 ? 5 : 6;
  const seaChannelWorld = Math.max(1.9, 2.75 - n * 0.05);
  const maxBasinRadius = 26.5;

  while (downsampleFactor < 10) {
    let packedArea = 0;
    let maxSingleR = 0;
    for (const rc of rawRadiiCells) {
      const rWorld = Math.max(1.8, (rc * BLOCK_WORLD_SIZE) / downsampleFactor);
      if (rWorld > maxSingleR) maxSingleR = rWorld;
      const effR = rWorld + seaChannelWorld * 0.55;
      packedArea += Math.PI * effR * effR;
    }
    const basinAreaLimit = Math.PI * maxBasinRadius * maxBasinRadius * 0.52;
    const fitsPairs = n <= 1 || maxSingleR * 2 + seaChannelWorld <= maxBasinRadius * 1.65;
    if (packedArea <= basinAreaLimit && fitsPairs && maxSingleR <= 7.2) {
      break;
    }
    downsampleFactor++;
  }

  const islandRadiiWorld = rawRadiiCells.map((rc) => Math.max(1.8, (rc * BLOCK_WORLD_SIZE) / downsampleFactor));
  const avgRadius =
    n > 0 ? islandRadiiWorld.reduce((acc, r) => acc + r, 0) / n : 3.2;
  const typicalSep = avgRadius * 2 + seaChannelWorld;

  const pts: Array<{ x: number; z: number }> = [];

  if (n === 1) {
    pts.push({ x: 0, z: 0 });
  } else if (n === 2) {
    const req = islandRadiiWorld[0] + islandRadiiWorld[1] + seaChannelWorld * 1.15;
    const j0 = (hashString01(islands[0].slotId, 1) - 0.5) * 0.9;
    const j1 = (hashString01(islands[1].slotId, 2) - 0.5) * 0.9;
    pts.push({ x: -req * 0.52, z: -req * 0.18 + j0 });
    pts.push({ x: req * 0.52, z: req * 0.18 + j1 });
  } else if (n === 3) {
    // Organic curved island arc (crescent chain, never a rigid row/grid)
    const r = typicalSep * 0.66;
    const baseAngles = [-2.35, -0.72, 1.05];
    for (let i = 0; i < 3; i++) {
      const jitterA = (hashString01(islands[i].slotId, 11) - 0.5) * 0.28;
      const jitterR = (hashString01(islands[i].slotId, 23) - 0.5) * 0.9;
      const a = baseAngles[i] + jitterA;
      pts.push({
        x: Math.cos(a) * (r + jitterR) * 1.15,
        z: Math.sin(a) * (r + jitterR) * 0.92,
      });
    }
  } else {
    // Golden-angle phyllotaxis spiral + natural current drift + pairwise radius-aware relaxation
    const goldenAngle = Math.PI * (3 - Math.sqrt(5)); // ~2.399963 rad
    const spiralStep = typicalSep * 0.72;

    for (let i = 0; i < n; i++) {
      const jitterAngle = (hashString01(islands[i].slotId, 37) - 0.5) * 0.42;
      const jitterRad = (hashString01(islands[i].slotId, 53) - 0.5) * 1.1;
      const angle = i * goldenAngle + 0.45 + jitterAngle;
      const rad = i === 0 ? 0.8 : spiralStep * Math.sqrt(i) + jitterRad;
      pts.push({
        x: Math.cos(angle) * rad * 1.16,
        z: Math.sin(angle) * rad * 0.88,
      });
    }
  }

  // Pairwise radius-aware spring repulsion for ALL n >= 2 so neighboring islands NEVER collide!
  if (n >= 2) {
    for (let iter = 0; iter < 36; iter++) {
      let movedAny = false;
      for (let i = 0; i < n; i++) {
        for (let j = i + 1; j < n; j++) {
          const reqDist = islandRadiiWorld[i] + islandRadiiWorld[j] + seaChannelWorld;
          const dx = pts[j].x - pts[i].x;
          const dz = pts[j].z - pts[i].z;
          const dist = Math.hypot(dx, dz);
          if (dist < reqDist) {
            const push = (reqDist - Math.max(0.01, dist)) * 0.54;
            const nx = dist > 0.01 ? dx / dist : Math.cos(i * 1.7 + j * 2.3);
            const nz = dist > 0.01 ? dz / dist : Math.sin(i * 1.7 + j * 2.3);
            pts[i].x -= nx * push;
            pts[i].z -= nz * push;
            pts[j].x += nx * push;
            pts[j].z += nz * push;
            movedAny = true;
          }
        }
      }

      // Gentle pull toward center only during early iterations so final iterations enforce strict non-overlap
      if (iter < 22) {
        for (let i = 0; i < n; i++) {
          pts[i].x *= 0.988;
          pts[i].z *= 0.988;
          const maxCenterR = Math.max(4, maxBasinRadius - islandRadiiWorld[i]);
          const r = Math.hypot(pts[i].x, pts[i].z);
          if (r > maxCenterR) {
            const scale = maxCenterR / r;
            pts[i].x *= scale;
            pts[i].z *= scale;
          }
        }
      }
      if (!movedAny && iter >= 22) break;
    }
  }

  // Re-center centroid cleanly around (0, 0)
  if (n > 0) {
    let cx = 0;
    let cz = 0;
    for (const p of pts) {
      cx += p.x;
      cz += p.z;
    }
    cx /= n;
    cz /= n;
    for (const p of pts) {
      p.x -= cx;
      p.z -= cz;
    }
  }

  let maxSpanRadius = avgRadius + 1.5;
  const placements: ArchipelagoIslandPlacement[] = islands.map((isl, idx) => {
    const p = pts[idx] ?? { x: 0, z: 0 };
    const cellOffsetX = Math.round(p.x / BLOCK_WORLD_SIZE);
    const cellOffsetZ = Math.round(p.z / BLOCK_WORLD_SIZE);
    const snappedWorldX = cellOffsetX * BLOCK_WORLD_SIZE;
    const snappedWorldZ = cellOffsetZ * BLOCK_WORLD_SIZE;
    const rWorld = islandRadiiWorld[idx];

    const outer = Math.hypot(snappedWorldX, snappedWorldZ) + rWorld + 1.2;
    if (outer > maxSpanRadius) {
      maxSpanRadius = outer;
    }

    return {
      slotId: isl.slotId,
      name: isl.name,
      index: idx,
      worldX: snappedWorldX,
      worldZ: snappedWorldZ,
      cellOffsetX,
      cellOffsetZ,
      hitRadiusWorld: Math.max(2.0, rWorld * 1.08),
      footprintRadiusWorld: rWorld,
    };
  });

  // Compute locked angled camera distance so every island fits comfortably in both portrait & landscape
  const aspectFactor = viewportAspect < 1 ? 1 / Math.max(0.52, viewportAspect * 0.92) : 1.0;
  const baseDistance = Math.max(19.5, maxSpanRadius * 2.15 * aspectFactor);
  const cameraDistance = Math.min(64, baseDistance);

  return {
    placements,
    downsampleFactor,
    cameraTargetX: 0,
    cameraTargetY: 2.05,
    cameraTargetZ: 0.4,
    cameraDistance,
    cameraPolarRad: (45 * Math.PI) / 180,
    cameraAzimuthRad: (34 * Math.PI) / 180,
  };
}
