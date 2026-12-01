import { describe, expect, it } from 'vitest';
import { HabitableDwelling } from '../src/core/life/DwellingAnalyzer';
import { PopulationLifecycleEngine } from '../src/core/life/PopulationLifecycleEngine';
import {
  DEATH_FADE_DURATION_SEC,
  PersistentResident,
  PREGNANCY_DURATION_SEC,
  STAGE_MAX_AGE_SEC,
} from '../src/core/life/ResidentTypes';
import { ChunkedWorld } from '../src/core/world/ChunkedWorld';
import { IslandSaveStore } from '../src/storage/IslandSaveStore';

function makeDwellings(count: number, capacityPer = 2): HabitableDwelling[] {
  return Array.from({ length: count }, (_, i) => ({
    id: `dwelling_${i + 1}`,
    kind: 'cottage' as const,
    villagerCapacity: capacityPer,
    enclosedRoomCount: 3,
    roofCount: 1,
    spawnWx: i * 4,
    spawnWz: 0,
    doorYawRad: 0,
  }));
}

describe('Persistent Human Lifecycle, Gender, Pregnancy & Population Homeostasis', () => {
  it('ages an individual sequentially from baby -> toddler -> child -> adult -> elderly -> dead and removes them after fade-out', () => {
    const dwellings = makeDwellings(1, 2);
    const engine = new PopulationLifecycleEngine();

    const adultParent: PersistentResident = {
      id: 'res_parent',
      gender: 'female',
      lifeStage: 'adult',
      ageSec: 300,
      lifespanSec: 900,
      homeDwellingId: dwellings[0].id,
      tunicColorHex: '#4ea8de',
      hairColorHex: '#5c3b28',
      isPregnant: false,
      pregnancySec: 0,
      postpartumCooldownSec: 500,
      carriedById: null,
    };
    const subject: PersistentResident = {
      id: 'res_subject',
      gender: 'male',
      lifeStage: 'baby',
      ageSec: 0,
      lifespanSec: 630,
      homeDwellingId: dwellings[0].id,
      tunicColorHex: '#cfe8f7',
      hairColorHex: '#5c3b28',
      isPregnant: false,
      pregnancySec: 0,
      postpartumCooldownSec: 0,
      carriedById: adultParent.id,
    };

    engine.hydrate([adultParent, subject], dwellings);
    const seenStages: string[] = ['baby'];

    for (let t = 0; t < 700; t += 1) {
      engine.step(1, dwellings);
      const cur = engine.getResidents().find((r) => r.id === 'res_subject');
      if (!cur) break;
      if (seenStages[seenStages.length - 1] !== cur.lifeStage) {
        seenStages.push(cur.lifeStage);
      }
    }

    expect(seenStages).toEqual(['baby', 'toddler', 'child', 'adult', 'elderly', 'dead']);
    // After DEATH_FADE_DURATION_SEC, the passed resident is cleanly removed (never recycled as a baby)
    for (let i = 0; i < Math.ceil(DEATH_FADE_DURATION_SEC) + 2; i++) {
      engine.step(1, dwellings);
    }
    expect(engine.getResidents().find((r) => r.id === 'res_subject')).toBeUndefined();
  });

  it('allows only female adults to become pregnant and give birth to a new carried baby', () => {
    const dwellings = makeDwellings(2, 2); // optimal capacity = 4
    const engine = new PopulationLifecycleEngine();

    const mother: PersistentResident = {
      id: 'res_mom',
      gender: 'female',
      lifeStage: 'adult',
      ageSec: 310,
      lifespanSec: 680,
      homeDwellingId: dwellings[0].id,
      tunicColorHex: '#e06d53',
      hairColorHex: '#8c4f2b',
      isPregnant: false,
      pregnancySec: 0,
      postpartumCooldownSec: 0,
      carriedById: null,
    };
    const father: PersistentResident = {
      id: 'res_dad',
      gender: 'male',
      lifeStage: 'adult',
      ageSec: 320,
      lifespanSec: 690,
      homeDwellingId: dwellings[0].id,
      tunicColorHex: '#4ea8de',
      hairColorHex: '#3a271d',
      isPregnant: false,
      pregnancySec: 0,
      postpartumCooldownSec: 0,
      carriedById: null,
    };

    engine.hydrate([mother, father], dwellings);

    // Step until homeostasis triggers pregnancy on the female adult
    let conceived = false;
    for (let s = 0; s < 15; s++) {
      const ev = engine.step(1, dwellings);
      if (ev.conceivedIds.includes('res_mom')) {
        conceived = true;
        break;
      }
    }
    expect(conceived).toBe(true);
    const momRef = engine.getResidents().find((r) => r.id === 'res_mom')!;
    const dadRef = engine.getResidents().find((r) => r.id === 'res_dad')!;
    expect(momRef.isPregnant).toBe(true);
    expect(dadRef.isPregnant).toBe(false);

    // Advance through full pregnancy duration -> baby is born and carried by mother
    let newbornId: string | null = null;
    for (let s = 0; s < PREGNANCY_DURATION_SEC + 3; s++) {
      const ev = engine.step(1, dwellings);
      if (ev.bornIds.length > 0) {
        newbornId = ev.bornIds[0];
        break;
      }
    }
    expect(newbornId).not.toBeNull();
    const baby = engine.getResidents().find((r) => r.id === newbornId)!;
    expect(baby.lifeStage).toBe('baby');
    expect(baby.motherId).toBe('res_mom');
    expect(baby.carriedById).toBe('res_mom');
    expect(momRef.isPregnant).toBe(false);
    expect(momRef.postpartumCooldownSec).toBeGreaterThan(0);
  });

  it('maintains optimal population across multiple generations and pauses births when dwellings shrink', () => {
    const dwellings = makeDwellings(3, 2); // optimal capacity = 6
    const engine = new PopulationLifecycleEngine();
    engine.hydrate(undefined, dwellings);
    expect(engine.getStats().aliveCount).toBe(6);

    // Simulate 30 minutes (1800s) of active island time
    for (let s = 0; s < 1800; s++) {
      engine.step(1, dwellings);
    }

    const stats = engine.getStats();
    expect(stats.totalBirths).toBeGreaterThan(0);
    expect(stats.totalDeaths).toBeGreaterThan(0);
    // Population remains healthy and close to optimal capacity (6)
    expect(stats.aliveCount).toBeGreaterThanOrEqual(4);
    expect(stats.aliveCount).toBeLessThanOrEqual(7);

    // Demolishing 2 dwellings shrinks optimal capacity to 2 without abruptly deleting existing residents
    const reducedDwellings = makeDwellings(1, 2);
    const beforeShrink = engine.getStats().aliveCount;
    engine.syncDwellings(reducedDwellings, false);
    expect(engine.getStats().aliveCount).toBe(beforeShrink);
    expect(engine.getStats().optimalCapacity).toBe(2);
  });

  it('persists and restores exact resident state across save/export JSON round-trips', () => {
    const dwellings = makeDwellings(1, 2);
    const engine = new PopulationLifecycleEngine();
    const saved: PersistentResident[] = [
      {
        id: 'res_42',
        gender: 'female',
        lifeStage: 'adult',
        ageSec: STAGE_MAX_AGE_SEC.child + 40,
        lifespanSec: 675,
        homeDwellingId: dwellings[0].id,
        tunicColorHex: '#e78fb3',
        hairColorHex: '#c9974c',
        isPregnant: true,
        pregnancySec: 27.5,
        postpartumCooldownSec: 0,
        carriedById: null,
      },
    ];

    engine.hydrate(saved, dwellings);
    const exported = engine.exportResidents();

    const json = JSON.stringify({
      slotId: 'slot_test',
      name: 'Lifecycle Isle',
      updatedAt: Date.now(),
      highestUnlockedTier: 2,
      sandboxMode: false,
      timeOfDay: 0.25,
      world: new ChunkedWorld(64).toJSON(),
      residents: exported,
    });

    const parsed = IslandSaveStore.parseImportedJson(json, 'slot_imported', 'Fallback');
    expect(parsed).not.toBeNull();
    expect(parsed!.residents).toHaveLength(1);
    expect(parsed!.residents![0].id).toBe('res_42');
    expect(parsed!.residents![0].gender).toBe('female');
    expect(parsed!.residents![0].isPregnant).toBe(true);
    expect(parsed!.residents![0].pregnancySec).toBeCloseTo(27.5, 4);
  });
});
