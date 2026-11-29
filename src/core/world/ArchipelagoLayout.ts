import { BLOCK_WORLD_SIZE } from './types';

export interface ArchipelagoIslandPlacement {
  slotId: string;
  name: string;
  index: number;
  worldX: number;
  worldZ: number;
  cellOffsetX: number;
  cellOffsetZ: number;
  hitRadiusWorld: number;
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

/**
 * Computes an organic, non-grid volcanic/coral archipelago layout for N saved islands,
 * keeping all miniature islands comfortably inside SmoothWaterSystem's [-32, +32] coastal swell field.
 */
export function computeArchipelagoLayout(
  islands: ReadonlyArray<{ slotId: string; name: string }>,
  viewportAspect = 1.4
): ArchipelagoLayoutResult {
  const n = islands.length;
  const downsampleFactor = n <= 9 ? 4 : n <= 15 ? 5 : 6;
  const islandRadiusWorld = 15.5 / downsampleFactor; // ~3.88u for 4x downsample
  const minSeparation = islandRadiusWorld * 2.38; // ~9.2u center-to-center sea channel

  const pts: Array<{ x: number; z: number }> = [];

  if (n === 1) {
    pts.push({ x: 0, z: 0 });
  } else if (n === 2) {
    const j0 = (hashString01(islands[0].slotId, 1) - 0.5) * 0.9;
    const j1 = (hashString01(islands[1].slotId, 2) - 0.5) * 0.9;
    pts.push({ x: -minSeparation * 0.52, z: -minSeparation * 0.2 + j0 });
    pts.push({ x: minSeparation * 0.52, z: minSeparation * 0.2 + j1 });
  } else if (n === 3) {
    // Organic curved island arc (crescent chain, never a rigid row/grid)
    const r = minSeparation * 0.64;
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
    // Golden-angle phyllotaxis spiral + natural current drift + pairwise channel relaxation
    const goldenAngle = Math.PI * (3 - Math.sqrt(5)); // ~2.399963 rad
    const spiralStep = minSeparation * 0.68;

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

    // Spring-repulsion relaxation so no two islands ever collide or line up artificially
    const maxBound = 24.0;
    for (let iter = 0; iter < 16; iter++) {
      for (let i = 0; i < n; i++) {
        for (let j = i + 1; j < n; j++) {
          const dx = pts[j].x - pts[i].x;
          const dz = pts[j].z - pts[i].z;
          const dist = Math.hypot(dx, dz);
          if (dist < minSeparation) {
            const push = (minSeparation - Math.max(0.01, dist)) * 0.52;
            const nx = dist > 0.01 ? dx / dist : Math.cos(i + j);
            const nz = dist > 0.01 ? dz / dist : Math.sin(i + j);
            pts[i].x -= nx * push;
            pts[i].z -= nz * push;
            pts[j].x += nx * push;
            pts[j].z += nz * push;
          }
        }
      }
      // Gentle pull toward center & stay inside [-24, +24] coastal swell bounds
      for (let i = 0; i < n; i++) {
        pts[i].x *= 0.985;
        pts[i].z *= 0.985;
        const r = Math.hypot(pts[i].x, pts[i].z);
        if (r > maxBound) {
          const scale = maxBound / r;
          pts[i].x *= scale;
          pts[i].z *= scale;
        }
      }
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

  let maxSpanRadius = islandRadiusWorld + 1.5;
  const placements: ArchipelagoIslandPlacement[] = islands.map((isl, idx) => {
    const p = pts[idx] ?? { x: 0, z: 0 };
    const cellOffsetX = Math.round(p.x / BLOCK_WORLD_SIZE);
    const cellOffsetZ = Math.round(p.z / BLOCK_WORLD_SIZE);
    const snappedWorldX = cellOffsetX * BLOCK_WORLD_SIZE;
    const snappedWorldZ = cellOffsetZ * BLOCK_WORLD_SIZE;

    const outer = Math.hypot(snappedWorldX, snappedWorldZ) + islandRadiusWorld + 1.2;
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
      hitRadiusWorld: islandRadiusWorld * 1.08,
    };
  });

  // Compute locked angled camera distance so every island fits comfortably in both portrait & landscape
  const aspectFactor = viewportAspect < 1 ? 1 / Math.max(0.52, viewportAspect * 0.92) : 1.0;
  const baseDistance = Math.max(19.5, maxSpanRadius * 2.15 * aspectFactor);
  const cameraDistance = Math.min(62, baseDistance);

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
