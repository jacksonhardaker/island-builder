import { ChunkedWorld } from '../world/ChunkedWorld';
import { MAX_HEIGHT_STEPS, SEA_LEVEL_STEPS, SurfaceMaterial } from '../world/types';
import { StrokeRecorder } from './CommandHistory';

const DIRS_4: ReadonlyArray<[number, number]> = [
  [1, 0],
  [-1, 0],
  [0, 1],
  [0, -1],
];

/**
 * Finds the highest enclosed water surface level around (seedX, seedZ) up to maxBasinCells.
 * If the depression is bounded by higher terrain, fills the enclosed basin with smooth perched pond water!
 */
export function fillEnclosedBasin(
  world: ChunkedWorld,
  seedX: number,
  seedZ: number,
  recorder?: StrokeRecorder,
  maxBasinCells = 128
): number {
  const startH = world.getHeight(seedX, seedZ);
  if (startH < SEA_LEVEL_STEPS) {
    recorder?.recordBefore(seedX, seedZ);
    world.setCell(seedX, seedZ, { waterLevel: SEA_LEVEL_STEPS });
    return SEA_LEVEL_STEPS;
  }

  // Test candidate water levels starting from startH + 1 upward to find highest valid enclosed rim
  let bestWaterLevel = 0;
  let bestBasinCells: Array<[number, number]> = [];

  for (let candidateLevel = startH + 1; candidateLevel <= Math.min(MAX_HEIGHT_STEPS, startH + 4); candidateLevel++) {
    const visited = new Set<string>();
    const queue: Array<[number, number]> = [[seedX, seedZ]];
    visited.add(`${seedX},${seedZ}`);
    let leaked = false;

    while (queue.length > 0) {
      if (visited.size > maxBasinCells) {
        leaked = true;
        break;
      }
      const [cx, cz] = queue.shift()!;
      if (!world.isWithinPlayableBounds(cx, cz)) {
        leaked = true;
        break;
      }

      for (const [dx, dz] of DIRS_4) {
        const nx = cx + dx;
        const nz = cz + dz;
        const nKey = `${nx},${nz}`;
        if (visited.has(nKey)) continue;

        const nh = world.getHeight(nx, nz);
        if (nh < candidateLevel) {
          if (nh < SEA_LEVEL_STEPS) {
            leaked = true;
            break;
          }
          visited.add(nKey);
          queue.push([nx, nz]);
        }
      }
      if (leaked) break;
    }

    if (!leaked) {
      bestWaterLevel = candidateLevel;
      bestBasinCells = Array.from(visited).map((k) => {
        const [xs, zs] = k.split(',');
        return [Number(xs), Number(zs)];
      });
    } else {
      break;
    }
  }

  if (bestWaterLevel > startH && bestBasinCells.length > 0) {
    for (const [bx, bz] of bestBasinCells) {
      recorder?.recordBefore(bx, bz);
      world.setCell(bx, bz, {
        waterLevel: bestWaterLevel,
        material: SurfaceMaterial.PondBed,
      });
    }
    return bestWaterLevel;
  }

  return 0;
}

/**
 * Reconciles water levels in and around edited terrain cells so raised blocks displace water,
 * carved ocean coves fill to sea level, and breached highland ponds drain naturally to their new rim.
 */
export function reconcileWaterRegion(
  world: ChunkedWorld,
  minX: number,
  maxX: number,
  minZ: number,
  maxZ: number,
  recorder?: StrokeRecorder
): void {
  const checkedPondSeeds = new Set<string>();

  for (let wz = minZ - 1; wz <= maxZ + 1; wz++) {
    for (let wx = minX - 1; wx <= maxX + 1; wx++) {
      const h = world.getHeight(wx, wz);
      const w = world.getWaterLevel(wx, wz);

      if (h < SEA_LEVEL_STEPS && w < SEA_LEVEL_STEPS) {
        recorder?.recordBefore(wx, wz);
        world.setCell(wx, wz, { waterLevel: SEA_LEVEL_STEPS });
      } else if (h >= SEA_LEVEL_STEPS && w <= h && w !== 0) {
        recorder?.recordBefore(wx, wz);
        world.setCell(wx, wz, { waterLevel: 0 });
      } else if (w > SEA_LEVEL_STEPS && w > h) {
        const key = `${wx},${wz}`;
        if (!checkedPondSeeds.has(key)) {
          validateOrDrainPerchedPond(world, wx, wz, w, checkedPondSeeds, recorder);
        }
      }
    }
  }
}

function validateOrDrainPerchedPond(
  world: ChunkedWorld,
  startX: number,
  startZ: number,
  pondLevel: number,
  globalVisited: Set<string>,
  recorder?: StrokeRecorder
): void {
  const pondCells: Array<[number, number]> = [];
  const queue: Array<[number, number]> = [[startX, startZ]];
  const localVisited = new Set<string>([`${startX},${startZ}`]);
  let minRimHeight = pondLevel;

  while (queue.length > 0 && localVisited.size <= 200) {
    const [cx, cz] = queue.shift()!;
    globalVisited.add(`${cx},${cz}`);
    pondCells.push([cx, cz]);

    for (const [dx, dz] of DIRS_4) {
      const nx = cx + dx;
      const nz = cz + dz;
      const nKey = `${nx},${nz}`;
      if (localVisited.has(nKey)) continue;

      const nh = world.getHeight(nx, nz);
      const nw = world.getWaterLevel(nx, nz);

      if (nw === pondLevel && nh < pondLevel) {
        localVisited.add(nKey);
        queue.push([nx, nz]);
      } else if (nh < minRimHeight) {
        // Rim was lowered below pondLevel! Check if there's an un-watered cell inside a newly expanded basin or a leak
        minRimHeight = Math.min(minRimHeight, nh);
      }
    }
  }

  if (minRimHeight < pondLevel) {
    const targetLevel = minRimHeight > SEA_LEVEL_STEPS ? minRimHeight : 0;
    for (const [px, pz] of pondCells) {
      const ph = world.getHeight(px, pz);
      recorder?.recordBefore(px, pz);
      if (targetLevel > ph) {
        world.setCell(px, pz, { waterLevel: targetLevel });
      } else {
        world.setCell(px, pz, {
          waterLevel: ph < SEA_LEVEL_STEPS ? SEA_LEVEL_STEPS : 0,
          material: ph <= SEA_LEVEL_STEPS ? SurfaceMaterial.Sand : SurfaceMaterial.Grass,
        });
      }
    }
  }
}
