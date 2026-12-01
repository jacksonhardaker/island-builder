import { DEFAULT_BIOME_ID, getBiomeSpec, IslandBiomeId, WeatherType } from '../world/BiomeDefinitions';
import { SeasonThemeId } from '../seasons/SeasonalEventManager';

export interface WeatherState {
  current: WeatherType;
  target: WeatherType;
  rainIntensity: number;    // 0..1
  snowIntensity: number;    // 0..1
  cloudCover: number;       // 0..1
  windStrength: number;     // 0.45..2.3
  lightningFlash: number;   // 0..1 transient flash pulse during storms
  thunderTriggered: boolean; // true on the exact frame a soft thunder rumble should trigger
}

interface WeatherTargetProfile {
  rain: number;
  snow: number;
  cloud: number;
  wind: number;
}

const WEATHER_PROFILES: Record<WeatherType, WeatherTargetProfile> = {
  clear: { rain: 0, snow: 0, cloud: 0.0, wind: 0.55 },
  breezy: { rain: 0, snow: 0, cloud: 0.25, wind: 1.35 },
  rain: { rain: 0.78, snow: 0, cloud: 0.65, wind: 1.25 },
  storm: { rain: 1.0, snow: 0, cloud: 0.88, wind: 2.1 },
  snow: { rain: 0, snow: 0.85, cloud: 0.48, wind: 0.85 },
};

const WEATHER_LABELS: Record<WeatherType, string> = {
  clear: 'Clear',
  breezy: 'Breezy',
  rain: 'Rain',
  storm: 'Storm',
  snow: 'Snow',
};

export function getWeatherLabel(type: WeatherType): string {
  return WEATHER_LABELS[type];
}

const TRANSITION_RATE = 1 / 8.0; // Smooth ~8-second transition between weather states

export class WeatherController {
  private biomeId: IslandBiomeId = DEFAULT_BIOME_ID;
  private season: SeasonThemeId = 'none';
  private lockedWeather: WeatherType | null = null;

  private current: WeatherType = 'clear';
  private target: WeatherType = 'clear';

  private rainIntensity = 0;
  private snowIntensity = 0;
  private cloudCover = 0;
  private windStrength = 0.55;

  private nextChangeTimerSec = 95;
  private lightningCooldownSec = 10;
  private lightningFlash = 0;
  private rngState = 1337;

  constructor(initialBiome: IslandBiomeId = DEFAULT_BIOME_ID, forcedWeather: WeatherType | null = null) {
    this.biomeId = initialBiome;
    if (forcedWeather) {
      this.lockedWeather = forcedWeather;
      this.snapToWeather(forcedWeather);
    } else {
      const start = initialBiome === 'alpine_snowcap' ? 'snow' : 'clear';
      this.snapToWeather(start);
    }
  }

  private nextRand(): number {
    this.rngState = (Math.imul(this.rngState, 1664525) + 1013904223) >>> 0;
    return this.rngState / 4294967296;
  }

  public setBiomeAndSeason(biomeId: IslandBiomeId, season: SeasonThemeId): void {
    const changedBiome = this.biomeId !== biomeId;
    this.biomeId = biomeId;
    this.season = season;

    if (this.lockedWeather) {
      this.snapToWeather(this.lockedWeather);
      return;
    }

    if (changedBiome) {
      // Pick an immediate fitting starting weather when entering a new biome island
      const initial = this.pickNextWeather(true);
      this.snapToWeather(initial);
      this.nextChangeTimerSec = 90 + this.nextRand() * 90;
    }
  }

  public snapToWeather(type: WeatherType): void {
    this.current = type;
    this.target = type;
    const p = WEATHER_PROFILES[type];
    this.rainIntensity = p.rain;
    this.snowIntensity = p.snow;
    this.cloudCover = p.cloud;
    this.windStrength = p.wind;
    this.lightningFlash = 0;
  }

  public setTargetWeather(type: WeatherType): void {
    this.target = type;
  }

  public pickNextWeather(allowSame = false): WeatherType {
    const spec = getBiomeSpec(this.biomeId);
    const weights: Record<WeatherType, number> = { ...spec.weatherWeights };

    // During December Christmas season, non-desert/non-volcanic temperate biomes can enjoy light winter snow!
    if (
      this.season === 'christmas' &&
      this.biomeId !== 'desert_oasis' &&
      this.biomeId !== 'volcanic_caldera'
    ) {
      weights.snow = Math.max(weights.snow, 0.24);
    }

    const types: WeatherType[] = ['clear', 'breezy', 'rain', 'storm', 'snow'];
    let total = 0;
    for (const t of types) {
      if (!allowSame && t === this.target) continue;
      total += Math.max(0, weights[t]);
    }
    if (total <= 0) return this.target;

    let r = this.nextRand() * total;
    for (const t of types) {
      if (!allowSame && t === this.target) continue;
      const w = Math.max(0, weights[t]);
      if (w <= 0) continue;
      r -= w;
      if (r <= 0) return t;
    }
    return 'clear';
  }

  public update(dt: number): WeatherState {
    const clampedDt = Math.max(0, Math.min(dt, 0.5));

    if (!this.lockedWeather) {
      this.nextChangeTimerSec -= clampedDt;
      if (this.nextChangeTimerSec <= 0) {
        this.target = this.pickNextWeather(false);
        this.nextChangeTimerSec = 135 + this.nextRand() * 105; // ~2.2 to 4 minutes per weather spell
      }
    }

    const goal = WEATHER_PROFILES[this.target];
    const step = Math.min(1, clampedDt * TRANSITION_RATE);
    this.rainIntensity += (goal.rain - this.rainIntensity) * step;
    this.snowIntensity += (goal.snow - this.snowIntensity) * step;
    this.cloudCover += (goal.cloud - this.cloudCover) * step;
    this.windStrength += (goal.wind - this.windStrength) * step;

    if (
      Math.abs(this.rainIntensity - goal.rain) < 0.05 &&
      Math.abs(this.snowIntensity - goal.snow) < 0.05 &&
      Math.abs(this.cloudCover - goal.cloud) < 0.05
    ) {
      this.current = this.target;
    }

    // Occasional soft distant lightning & thunder during storms
    let thunderTriggered = false;
    if (this.lightningFlash > 0) {
      this.lightningFlash = Math.max(0, this.lightningFlash - clampedDt * 2.8);
    }
    if (this.target === 'storm' && this.rainIntensity > 0.7) {
      this.lightningCooldownSec -= clampedDt;
      if (this.lightningCooldownSec <= 0) {
        this.lightningFlash = 0.85;
        thunderTriggered = true;
        this.lightningCooldownSec = 9 + this.nextRand() * 14;
      }
    } else {
      this.lightningCooldownSec = 8;
    }

    return {
      current: this.current,
      target: this.target,
      rainIntensity: this.rainIntensity,
      snowIntensity: this.snowIntensity,
      cloudCover: this.cloudCover,
      windStrength: this.windStrength,
      lightningFlash: this.lightningFlash,
      thunderTriggered,
    };
  }

  public getState(): WeatherState {
    return {
      current: this.current,
      target: this.target,
      rainIntensity: this.rainIntensity,
      snowIntensity: this.snowIntensity,
      cloudCover: this.cloudCover,
      windStrength: this.windStrength,
      lightningFlash: this.lightningFlash,
      thunderTriggered: false,
    };
  }
}
