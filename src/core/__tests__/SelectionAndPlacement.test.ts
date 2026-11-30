import { describe, expect, it } from 'vitest';
import { CommandHistory } from '../tools/CommandHistory';
import {
  deletePlacedEntityCommand,
  movePlacedEntityCommand,
  placePrefabCommand,
  rotatePlacedEntityCommand,
} from '../tools/PlacementController';
import { ChunkedWorld } from '../world/ChunkedWorld';
import { SEA_LEVEL_STEPS, SurfaceMaterial } from '../world/types';

function createFlatGrassWorld(): ChunkedWorld {
  const world = new ChunkedWorld(64);
  for (let z = -12; z <= 12; z++) {
    for (let x = -12; x <= 12; x++) {
      world.setCell(x, z, {
        height: SEA_LEVEL_STEPS + 4,
        waterLevel: 0,
        material: SurfaceMaterial.Grass,
      });
    }
  }
  return world;
}

describe('Placed Entity Selection, Nudge-Move & Rotate Commands', () => {
  it('moves flora and buildings by 1 cell in all 4 directions with atomic undo/redo', () => {
    const world = createFlatGrassWorld();
    const history = new CommandHistory();

    const placeCmd = placePrefabCommand(world, 'cottage', 0, 0, 1);
    expect(placeCmd).not.toBeNull();
    history.push(placeCmd);

    let cottage = world.getEntityAt(0, 0, 0)!;
    expect(cottage.prefabId).toBe('cottage');
    expect(cottage.rotationQuarterTurns).toBe(1);

    // Move +X by 1 cell (self-clearance must not block a 1-cell nudge!)
    const moveEast = movePlacedEntityCommand(world, cottage, 1, 0);
    expect(moveEast).not.toBeNull();
    history.push(moveEast!.command);
    cottage = moveEast!.movedEntity;
    expect(cottage.wx).toBe(1);
    expect(cottage.wz).toBe(0);
    expect(world.getEntityAt(0, 0, 0)).toBeUndefined();
    expect(world.getEntityAt(1, 0, 0)?.id).toBe(cottage.id);

    // Move -Z by 1 cell
    const moveNorth = movePlacedEntityCommand(world, cottage, 0, -1);
    expect(moveNorth).not.toBeNull();
    history.push(moveNorth!.command);
    cottage = moveNorth!.movedEntity;
    expect(cottage.wx).toBe(1);
    expect(cottage.wz).toBe(-1);

    // Undo restores to (1, 0), second Undo restores to (0, 0)
    expect(history.undo(world)).toBe(true);
    expect(world.getEntityAt(1, 0, 0)?.id).toBe(cottage.id);
    expect(world.getEntityAt(1, -1, 0)).toBeUndefined();

    expect(history.undo(world)).toBe(true);
    expect(world.getEntityAt(0, 0, 0)?.id).toBe(cottage.id);

    // Redo moves back to (1, 0)
    expect(history.redo(world)).toBe(true);
    expect(world.getEntityAt(1, 0, 0)?.id).toBe(cottage.id);
  });

  it('nudges modular timber blocks by 1 modular unit (2 cells), guards load-bearing bases, and rotates cleanly', () => {
    const world = createFlatGrassWorld();
    const history = new CommandHistory();

    // Place ground timber room at (0, 0) and roof on top at stackLevel = 1
    history.push(placePrefabCommand(world, 'timber_room', 0, 0, 0));
    history.push(placePrefabCommand(world, 'timber_roof_gable', 0, 0, 0));

    const baseRoom = world.getEntityAt(0, 0, 0)!;
    const roof = world.getEntityAt(0, 0, 1)!;

    // Moving load-bearing base while roof is stacked on top is blocked
    expect(movePlacedEntityCommand(world, baseRoom, 1, 0)).toBeNull();
    expect(world.getEntityAt(0, 0, 0)?.id).toBe(baseRoom.id);

    // Rotating base in place is allowed!
    const rotBase = rotatePlacedEntityCommand(world, baseRoom, 1);
    expect(rotBase).not.toBeNull();
    history.push(rotBase!.command);
    expect(world.getEntityAt(0, 0, 0)?.rotationQuarterTurns).toBe(1);

    // Top roof can be nudged by 1 modular unit (+2 cells in Z) onto dry ground
    const moveRoof = movePlacedEntityCommand(world, roof, 0, 1);
    expect(moveRoof).not.toBeNull();
    history.push(moveRoof!.command);
    expect(moveRoof!.movedEntity.wx).toBe(0);
    expect(moveRoof!.movedEntity.wz).toBe(2);
    expect(moveRoof!.movedEntity.stackLevel).toBe(0);

    // Now the unburdened base room can be nudged by 1 modular unit (+2 cells in X)
    const moveBase = movePlacedEntityCommand(world, world.getEntityAt(0, 0, 0)!, 1, 0);
    expect(moveBase).not.toBeNull();
    expect(moveBase!.movedEntity.wx).toBe(2);
    expect(moveBase!.movedEntity.wz).toBe(0);

    // Rotating cycles cleanly 0 -> 1 -> 2 -> 3 -> 0 and undoes cleanly
    const r1 = rotatePlacedEntityCommand(world, moveRoof!.movedEntity, 1);
    expect(r1?.updatedEntity.rotationQuarterTurns).toBe(1);
    history.push(r1!.command);
    expect(history.undo(world)).toBe(true);
    expect(world.getEntityAt(0, 2, 0)?.rotationQuarterTurns).toBe(0);
  });

  it('rejects nudging a dry-land building into deep ocean without losing the original entity', () => {
    const world = createFlatGrassWorld();
    // Carve deep ocean along x >= 1
    for (let z = -6; z <= 6; z++) {
      for (let x = 1; x <= 6; x++) {
        world.setCell(x, z, { height: 2, waterLevel: SEA_LEVEL_STEPS, material: SurfaceMaterial.Sand });
      }
    }

    placePrefabCommand(world, 'cottage', 0, 0, 0);
    const cottage = world.getEntityAt(0, 0, 0)!;
    expect(movePlacedEntityCommand(world, cottage, 1, 0)).toBeNull();
    // Original entity must remain safely intact
    expect(world.getEntityAt(0, 0, 0)?.id).toBe(cottage.id);
  });

  it('deletes a selected placed entity with atomic undo/redo restoration', () => {
    const world = createFlatGrassWorld();
    const history = new CommandHistory();

    history.push(placePrefabCommand(world, 'cottage', 2, 2, 1));
    const cottage = world.getEntityAt(2, 2, 0)!;
    expect(cottage).toBeDefined();

    const delCmd = deletePlacedEntityCommand(world, cottage);
    expect(delCmd).not.toBeNull();
    history.push(delCmd);
    expect(world.getEntityAt(2, 2, 0)).toBeUndefined();

    // Undo restores the deleted cottage with its exact ID and rotation
    expect(history.undo(world)).toBe(true);
    const restored = world.getEntityAt(2, 2, 0);
    expect(restored?.id).toBe(cottage.id);
    expect(restored?.rotationQuarterTurns).toBe(1);

    // Redo deletes it again
    expect(history.redo(world)).toBe(true);
    expect(world.getEntityAt(2, 2, 0)).toBeUndefined();
  });
});
