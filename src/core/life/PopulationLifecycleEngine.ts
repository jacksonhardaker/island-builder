import { HabitableDwelling, MAX_ISLAND_VILLAGERS } from './DwellingAnalyzer';
import {
  BABY_SWADDLE_PALETTE,
  DEATH_FADE_DURATION_SEC,
  HAIR_PALETTE,
  PersistentResident,
  PopulationStats,
  POSTPARTUM_COOLDOWN_SEC,
  PREGNANCY_DURATION_SEC,
  ResidentGender,
  ResidentLifeStage,
  SKIN_TONE_PALETTE,
  STAGE_MAX_AGE_SEC,
  TUNIC_PALETTE,
} from './ResidentTypes';

const INITIAL_STAGE_PATTERN: ReadonlyArray<Exclude<ResidentLifeStage, 'dead'>> = [
  'adult',
  'adult',
  'child',
  'elderly',
  'toddler',
  'baby',
  'adult',
  'elderly',
  'baby',
  'toddler',
  'child',
];

const HOMEOSTASIS_CHECK_INTERVAL_SEC = 6.0;
const SETTLER_ARRIVAL_COOLDOWN_SEC = 12.0;

export interface LifecycleStepEvents {
  bornIds: string[];
  diedIds: string[];
  removedIds: string[];
  arrivedIds: string[];
  stageChangedIds: string[];
  conceivedIds: string[];
  dirty: boolean;
}

function defaultAgeForStage(stage: Exclude<ResidentLifeStage, 'dead'>, seed: number): number {
  const frac = 0.14 + (((seed * 73) % 100) / 100) * 0.62;
  switch (stage) {
    case 'baby':
      return STAGE_MAX_AGE_SEC.baby * frac;
    case 'toddler':
      return STAGE_MAX_AGE_SEC.baby + (STAGE_MAX_AGE_SEC.toddler - STAGE_MAX_AGE_SEC.baby) * frac;
    case 'child':
      return STAGE_MAX_AGE_SEC.toddler + (STAGE_MAX_AGE_SEC.child - STAGE_MAX_AGE_SEC.toddler) * frac;
    case 'adult':
      return STAGE_MAX_AGE_SEC.child + (STAGE_MAX_AGE_SEC.adult - STAGE_MAX_AGE_SEC.child) * frac;
    case 'elderly':
      return STAGE_MAX_AGE_SEC.adult + (STAGE_MAX_AGE_SEC.elderly - STAGE_MAX_AGE_SEC.adult) * frac;
  }
}

function computeIndividualLifespan(seed: number): number {
  // Natural variation around 600s..730s so elders don't all pass simultaneously
  const jitter = ((seed * 97 + 31) % 131);
  return 600 + jitter;
}

function sanitizeResident(raw: Partial<PersistentResident>, fallbackIndex: number): PersistentResident | null {
  if (!raw || typeof raw.id !== 'string' || raw.id.length === 0) return null;
  const legacyStage = (raw.lifeStage as string) === 'kid' ? 'child' : raw.lifeStage;
  const validStages: ResidentLifeStage[] = ['baby', 'toddler', 'child', 'adult', 'elderly', 'dead'];
  const lifeStage: ResidentLifeStage = validStages.includes(legacyStage as ResidentLifeStage)
    ? (legacyStage as ResidentLifeStage)
    : 'adult';
  if (lifeStage === 'dead') return null; // Don't resurrect mid-fade dead residents on reload

  const gender: ResidentGender = raw.gender === 'female' || raw.gender === 'male'
    ? raw.gender
    : fallbackIndex % 2 === 0
    ? 'female'
    : 'male';

  const ageSec = typeof raw.ageSec === 'number' && Number.isFinite(raw.ageSec)
    ? Math.max(0, raw.ageSec)
    : defaultAgeForStage(lifeStage, fallbackIndex * 37);

  const lifespanSec = typeof raw.lifespanSec === 'number' && Number.isFinite(raw.lifespanSec)
    ? Math.max(STAGE_MAX_AGE_SEC.adult + 60, raw.lifespanSec)
    : computeIndividualLifespan(fallbackIndex + 1);

  return {
    id: raw.id,
    gender,
    lifeStage,
    ageSec,
    lifespanSec,
    homeDwellingId: typeof raw.homeDwellingId === 'string' ? raw.homeDwellingId : '',
    tunicColorHex:
      typeof raw.tunicColorHex === 'string' && raw.tunicColorHex.startsWith('#')
        ? raw.tunicColorHex
        : lifeStage === 'baby'
        ? BABY_SWADDLE_PALETTE[fallbackIndex % BABY_SWADDLE_PALETTE.length]
        : TUNIC_PALETTE[fallbackIndex % TUNIC_PALETTE.length],
    hairColorHex:
      typeof raw.hairColorHex === 'string' && raw.hairColorHex.startsWith('#')
        ? raw.hairColorHex
        : HAIR_PALETTE[fallbackIndex % HAIR_PALETTE.length],
    skinToneHex:
      typeof raw.skinToneHex === 'string' && raw.skinToneHex.startsWith('#')
        ? raw.skinToneHex
        : SKIN_TONE_PALETTE[fallbackIndex % SKIN_TONE_PALETTE.length],
    isPregnant: gender === 'female' && lifeStage === 'adult' ? Boolean(raw.isPregnant) : false,
    pregnancySec:
      gender === 'female' && lifeStage === 'adult' && raw.isPregnant && typeof raw.pregnancySec === 'number'
        ? Math.max(0, Math.min(PREGNANCY_DURATION_SEC, raw.pregnancySec))
        : 0,
    postpartumCooldownSec:
      typeof raw.postpartumCooldownSec === 'number' && Number.isFinite(raw.postpartumCooldownSec)
        ? Math.max(0, raw.postpartumCooldownSec)
        : 0,
    carriedById: typeof raw.carriedById === 'string' ? raw.carriedById : null,
    motherId: typeof raw.motherId === 'string' ? raw.motherId : undefined,
    fatherId: typeof raw.fatherId === 'string' ? raw.fatherId : undefined,
    deathFadeSec: 0,
  };
}

export class PopulationLifecycleEngine {
  private residents: PersistentResident[] = [];
  private idCounter = 1;
  private homeostasisTimerSec = 0;
  private settlerCooldownSec = 0;
  private totalBirths = 0;
  private totalDeaths = 0;
  private lastOptimalCapacity = 0;

  public hydrate(savedResidents: ReadonlyArray<PersistentResident> | undefined, dwellings: ReadonlyArray<HabitableDwelling>): void {
    this.residents.length = 0;
    this.homeostasisTimerSec = 0;
    this.settlerCooldownSec = 0;

    let maxNum = 0;
    if (savedResidents && savedResidents.length > 0) {
      for (let i = 0; i < savedResidents.length; i++) {
        const clean = sanitizeResident(savedResidents[i], i);
        if (!clean) continue;
        this.residents.push(clean);
        const match = /(\d+)$/.exec(clean.id);
        if (match) {
          maxNum = Math.max(maxNum, Number(match[1]));
        }
      }
      this.idCounter = Math.max(this.idCounter, maxNum + 1);
      this.syncDwellings(dwellings, false);
    } else {
      // Fresh or legacy island without saved residents: bootstrap balanced multi-generational roster
      this.syncDwellings(dwellings, true);
    }
  }

  public getResidents(): ReadonlyArray<PersistentResident> {
    return this.residents;
  }

  public exportResidents(): PersistentResident[] {
    return this.residents
      .filter((r) => r.lifeStage !== 'dead')
      .map((r) => ({ ...r, deathFadeSec: undefined }));
  }

  public getStats(optimalCapacity = this.lastOptimalCapacity): PopulationStats {
    const byStage: Record<ResidentLifeStage, number> = {
      baby: 0,
      toddler: 0,
      child: 0,
      adult: 0,
      elderly: 0,
      dead: 0,
    };
    let aliveCount = 0;
    let pregnantCount = 0;
    let femaleCount = 0;
    let maleCount = 0;

    for (const r of this.residents) {
      byStage[r.lifeStage]++;
      if (r.lifeStage !== 'dead') {
        aliveCount++;
        if (r.isPregnant) pregnantCount++;
        if (r.gender === 'female') femaleCount++;
        else maleCount++;
      }
    }

    return {
      aliveCount,
      optimalCapacity,
      pregnantCount,
      femaleCount,
      maleCount,
      byStage,
      totalBirths: this.totalBirths,
      totalDeaths: this.totalDeaths,
    };
  }

  private computeTargetPopulation(dwellings: ReadonlyArray<HabitableDwelling>): number {
    let cap = 0;
    for (const d of dwellings) cap += d.villagerCapacity;
    const target = Math.min(MAX_ISLAND_VILLAGERS, cap);
    this.lastOptimalCapacity = target;
    return target;
  }

  private pickBalancedGender(): ResidentGender {
    let females = 0;
    let males = 0;
    for (const r of this.residents) {
      if (r.lifeStage === 'dead') continue;
      if (r.gender === 'female') females++;
      else males++;
    }
    if (females < males) return 'female';
    if (males < females) return 'male';
    return this.idCounter % 2 === 0 ? 'female' : 'male';
  }

  private isCarryingAnyBaby(adultId: string): boolean {
    return this.residents.some((r) => r.lifeStage === 'baby' && r.carriedById === adultId);
  }

  private findFreeAdultCarrier(preferredDwellingId?: string): PersistentResident | null {
    if (preferredDwellingId) {
      for (const r of this.residents) {
        if (
          r.lifeStage === 'adult' &&
          !r.isPregnant &&
          r.homeDwellingId === preferredDwellingId &&
          !this.isCarryingAnyBaby(r.id)
        ) {
          return r;
        }
      }
    }
    for (const r of this.residents) {
      if (r.lifeStage === 'adult' && !r.isPregnant && !this.isCarryingAnyBaby(r.id)) {
        return r;
      }
    }
    return null;
  }

  private pickDwellingWithSpace(dwellings: ReadonlyArray<HabitableDwelling>): HabitableDwelling | null {
    if (dwellings.length === 0) return null;
    const counts = new Map<string, number>();
    for (const r of this.residents) {
      if (r.lifeStage === 'dead') continue;
      counts.set(r.homeDwellingId, (counts.get(r.homeDwellingId) ?? 0) + 1);
    }
    for (const d of dwellings) {
      if ((counts.get(d.id) ?? 0) < d.villagerCapacity) {
        return d;
      }
    }
    return dwellings[0];
  }

  private reconcileBabies(): boolean {
    let changed = false;
    const byId = new Map<string, PersistentResident>();
    for (const r of this.residents) byId.set(r.id, r);

    for (const r of this.residents) {
      if (r.lifeStage !== 'baby') {
        if (r.carriedById !== null) {
          r.carriedById = null;
          changed = true;
        }
        continue;
      }
      const parent = r.carriedById ? byId.get(r.carriedById) : undefined;
      if (parent && parent.lifeStage === 'adult' && !parent.isPregnant) {
        continue;
      }
      const freeParent = this.findFreeAdultCarrier(r.homeDwellingId);
      if (freeParent) {
        r.carriedById = freeParent.id;
        changed = true;
      } else {
        // No free adult available: graduate cleanly to a crawling toddler
        r.carriedById = null;
        r.lifeStage = 'toddler';
        r.ageSec = Math.max(r.ageSec, STAGE_MAX_AGE_SEC.baby + 1);
        r.tunicColorHex = TUNIC_PALETTE[this.idCounter % TUNIC_PALETTE.length];
        changed = true;
      }
    }
    return changed;
  }

  /**
   * Reconciles resident home dwellings when structures are built or demolished.
   * When allowBootstrap is true (initial island population or brand-new dwellings on an empty island),
   * populates up to targetPopulation with a balanced multi-generational mix.
   * When dwellings are demolished, existing residents are NOT abruptly deleted unless capacity hits 0.
   */
  public syncDwellings(dwellings: ReadonlyArray<HabitableDwelling>, allowBootstrap = false): boolean {
    const targetPop = this.computeTargetPopulation(dwellings);
    let changed = false;

    if (targetPop === 0) {
      if (this.residents.length > 0) {
        this.residents.length = 0;
        changed = true;
      }
      return changed;
    }

    const validIds = new Set(dwellings.map((d) => d.id));
    for (const r of this.residents) {
      if (!validIds.has(r.homeDwellingId)) {
        const fallback = this.pickDwellingWithSpace(dwellings);
        if (fallback) {
          r.homeDwellingId = fallback.id;
          changed = true;
        }
      }
    }

    const aliveCount = this.residents.filter((r) => r.lifeStage !== 'dead').length;
    if (allowBootstrap && aliveCount < targetPop) {
      for (let k = aliveCount; k < targetPop; k++) {
        const dwelling = this.pickDwellingWithSpace(dwellings);
        if (!dwelling) break;
        const idx = this.idCounter++;
        let stage = INITIAL_STAGE_PATTERN[k % INITIAL_STAGE_PATTERN.length];
        let gender: ResidentGender = this.pickBalancedGender();
        let carrier: PersistentResident | null = null;

        // Ensure first two residents on a new island are a balanced adult pair (1 female, 1 male)
        if (k === 0) {
          stage = 'adult';
          gender = 'female';
        } else if (k === 1) {
          stage = 'adult';
          gender = 'male';
        } else if (stage === 'baby') {
          carrier = this.findFreeAdultCarrier(dwelling.id);
          if (!carrier) {
            stage = 'toddler';
          }
        }

        const resident: PersistentResident = {
          id: `res_${idx}`,
          gender,
          lifeStage: stage,
          ageSec: defaultAgeForStage(stage, idx * 37),
          lifespanSec: computeIndividualLifespan(idx),
          homeDwellingId: dwelling.id,
          tunicColorHex:
            stage === 'baby'
              ? BABY_SWADDLE_PALETTE[idx % BABY_SWADDLE_PALETTE.length]
              : TUNIC_PALETTE[idx % TUNIC_PALETTE.length],
          hairColorHex: HAIR_PALETTE[idx % HAIR_PALETTE.length],
          skinToneHex: SKIN_TONE_PALETTE[(idx * 5) % SKIN_TONE_PALETTE.length],
          isPregnant: false,
          pregnancySec: 0,
          postpartumCooldownSec: 0,
          carriedById: carrier ? carrier.id : null,
          deathFadeSec: 0,
        };
        this.residents.push(resident);
        changed = true;
      }
    }

    if (this.reconcileBabies()) {
      changed = true;
    }

    return changed;
  }

  public step(dt: number, dwellings: ReadonlyArray<HabitableDwelling>): LifecycleStepEvents {
    const events: LifecycleStepEvents = {
      bornIds: [],
      diedIds: [],
      removedIds: [],
      arrivedIds: [],
      stageChangedIds: [],
      conceivedIds: [],
      dirty: false,
    };

    const clampedDt = Math.max(0, Math.min(dt, 5));
    const targetPop = this.computeTargetPopulation(dwellings);
    if (targetPop === 0) {
      if (this.residents.length > 0) {
        for (const r of this.residents) events.removedIds.push(r.id);
        this.residents.length = 0;
        events.dirty = true;
      }
      return events;
    }

    const newborns: PersistentResident[] = [];

    // 1. Advance independent age, pregnancy, postpartum cooldown, and death fade
    for (const r of this.residents) {
      if (r.lifeStage === 'dead') {
        r.deathFadeSec = (r.deathFadeSec ?? 0) + clampedDt;
        continue;
      }

      r.ageSec += clampedDt;
      if (r.postpartumCooldownSec > 0) {
        r.postpartumCooldownSec = Math.max(0, r.postpartumCooldownSec - clampedDt);
      }

      // Pregnancy progression & childbirth
      if (r.isPregnant && r.gender === 'female' && r.lifeStage === 'adult') {
        r.pregnancySec += clampedDt;
        if (r.pregnancySec >= PREGNANCY_DURATION_SEC) {
          r.isPregnant = false;
          r.pregnancySec = 0;
          r.postpartumCooldownSec = POSTPARTUM_COOLDOWN_SEC;

          const babyIdx = this.idCounter++;
          const babyGender = this.pickBalancedGender();
          const father = this.residents.find((m) => m.lifeStage === 'adult' && m.gender === 'male');
          const inheritedHair =
            babyIdx % 3 === 0
              ? r.hairColorHex
              : father && babyIdx % 3 === 1
              ? father.hairColorHex
              : HAIR_PALETTE[babyIdx % HAIR_PALETTE.length];
          const inheritedSkin =
            babyIdx % 2 === 0
              ? r.skinToneHex ?? SKIN_TONE_PALETTE[babyIdx % SKIN_TONE_PALETTE.length]
              : father?.skinToneHex ?? SKIN_TONE_PALETTE[(babyIdx * 5) % SKIN_TONE_PALETTE.length];

          const baby: PersistentResident = {
            id: `res_${babyIdx}`,
            gender: babyGender,
            lifeStage: 'baby',
            ageSec: 0,
            lifespanSec: computeIndividualLifespan(babyIdx),
            homeDwellingId: r.homeDwellingId,
            tunicColorHex: BABY_SWADDLE_PALETTE[babyIdx % BABY_SWADDLE_PALETTE.length],
            hairColorHex: inheritedHair,
            skinToneHex: inheritedSkin,
            isPregnant: false,
            pregnancySec: 0,
            postpartumCooldownSec: 0,
            carriedById: r.id,
            motherId: r.id,
            fatherId: father?.id,
            deathFadeSec: 0,
          };
          newborns.push(baby);
          events.bornIds.push(baby.id);
          this.totalBirths++;
          events.dirty = true;
        }
      }

      // Independent life-stage transitions: baby -> toddler -> child -> adult -> elderly -> dead
      if (r.lifeStage === 'baby' && r.ageSec >= STAGE_MAX_AGE_SEC.baby) {
        r.lifeStage = 'toddler';
        r.carriedById = null;
        r.tunicColorHex = TUNIC_PALETTE[(this.idCounter++) % TUNIC_PALETTE.length];
        events.stageChangedIds.push(r.id);
        events.dirty = true;
      } else if (r.lifeStage === 'toddler' && r.ageSec >= STAGE_MAX_AGE_SEC.toddler) {
        r.lifeStage = 'child';
        events.stageChangedIds.push(r.id);
        events.dirty = true;
      } else if (r.lifeStage === 'child' && r.ageSec >= STAGE_MAX_AGE_SEC.child) {
        r.lifeStage = 'adult';
        events.stageChangedIds.push(r.id);
        events.dirty = true;
      } else if (r.lifeStage === 'adult' && !r.isPregnant && r.ageSec >= STAGE_MAX_AGE_SEC.adult) {
        r.lifeStage = 'elderly';
        events.stageChangedIds.push(r.id);
        events.dirty = true;
      } else if (r.lifeStage === 'elderly' && r.ageSec >= r.lifespanSec) {
        r.lifeStage = 'dead';
        r.deathFadeSec = 0;
        r.isPregnant = false;
        events.diedIds.push(r.id);
        this.totalDeaths++;
        events.dirty = true;
      }
    }

    if (newborns.length > 0) {
      this.residents.push(...newborns);
    }

    // 2. Remove residents whose peaceful death fade-out has finished
    for (let i = this.residents.length - 1; i >= 0; i--) {
      const r = this.residents[i];
      if (r.lifeStage === 'dead' && (r.deathFadeSec ?? 0) >= DEATH_FADE_DURATION_SEC) {
        events.removedIds.push(r.id);
        this.residents.splice(i, 1);
        events.dirty = true;
      }
    }

    if (this.reconcileBabies()) {
      events.dirty = true;
    }

    // 3. Demographic homeostasis: maintain optimal population organically via pregnancy + settler fallback
    this.homeostasisTimerSec += clampedDt;
    if (this.settlerCooldownSec > 0) {
      this.settlerCooldownSec = Math.max(0, this.settlerCooldownSec - clampedDt);
    }

    if (this.homeostasisTimerSec >= HOMEOSTASIS_CHECK_INTERVAL_SEC) {
      this.homeostasisTimerSec = 0;
      this.evaluateHomeostasis(dwellings, targetPop, events);
    }

    return events;
  }

  private evaluateHomeostasis(
    dwellings: ReadonlyArray<HabitableDwelling>,
    targetPop: number,
    events: LifecycleStepEvents
  ): void {
    let aliveCount = 0;
    let pregnantCount = 0;
    let dyingSoonElderly = 0;
    let adultMaleCount = 0;
    const eligibleMothers: PersistentResident[] = [];

    for (const r of this.residents) {
      if (r.lifeStage === 'dead') continue;
      aliveCount++;
      if (r.isPregnant) pregnantCount++;
      if (r.lifeStage === 'elderly' && r.lifespanSec - r.ageSec <= PREGNANCY_DURATION_SEC + 20) {
        dyingSoonElderly++;
      }
      if (r.lifeStage === 'adult') {
        if (r.gender === 'male') {
          adultMaleCount++;
        } else if (
          r.gender === 'female' &&
          !r.isPregnant &&
          r.postpartumCooldownSec <= 0 &&
          !this.isCarryingAnyBaby(r.id)
        ) {
          eligibleMothers.push(r);
        }
      }
    }

    // Anticipate upcoming elder passings so births overlap naturally with aging
    const projectedPop = aliveCount + pregnantCount - dyingSoonElderly;
    const hardCapOk = aliveCount + pregnantCount < MAX_ISLAND_VILLAGERS;

    if (projectedPop < targetPop && hardCapOk) {
      const canConceiveNaturally = eligibleMothers.length > 0 && (adultMaleCount > 0 || targetPop === 1);
      if (canConceiveNaturally) {
        const mother = eligibleMothers[0];
        mother.isPregnant = true;
        mother.pregnancySec = 0;
        events.conceivedIds.push(mother.id);
        events.dirty = true;
        return;
      }

      // Settler arrival fallback: when an island has spare capacity & cannot reproduce right now
      // (e.g. newly built dwelling, or all current adults are same-gender / elderly)
      if (aliveCount + pregnantCount < targetPop && this.settlerCooldownSec <= 0) {
        const dwelling = this.pickDwellingWithSpace(dwellings);
        if (dwelling) {
          const idx = this.idCounter++;
          // Prefer whichever adult gender is missing to restore natural reproduction
          const hasAdultFemale = this.residents.some(
            (r) => r.lifeStage === 'adult' && r.gender === 'female'
          );
          const hasAdultMale = adultMaleCount > 0;
          const gender: ResidentGender = !hasAdultFemale
            ? 'female'
            : !hasAdultMale
            ? 'male'
            : this.pickBalancedGender();

          const settler: PersistentResident = {
            id: `res_${idx}`,
            gender,
            lifeStage: 'adult',
            ageSec: defaultAgeForStage('adult', idx * 29),
            lifespanSec: computeIndividualLifespan(idx),
            homeDwellingId: dwelling.id,
            tunicColorHex: TUNIC_PALETTE[idx % TUNIC_PALETTE.length],
            hairColorHex: HAIR_PALETTE[idx % HAIR_PALETTE.length],
            skinToneHex: SKIN_TONE_PALETTE[(idx * 5) % SKIN_TONE_PALETTE.length],
            isPregnant: false,
            pregnancySec: 0,
            postpartumCooldownSec: 0,
            carriedById: null,
            deathFadeSec: 0,
          };
          this.residents.push(settler);
          this.settlerCooldownSec = SETTLER_ARRIVAL_COOLDOWN_SEC;
          events.arrivedIds.push(settler.id);
          events.dirty = true;
        }
      }
    }
  }
}
