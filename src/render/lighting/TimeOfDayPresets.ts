import * as THREE from 'three';

export type TimePresetId = 'morning' | 'midday' | 'sunset' | 'dusk' | 'night' | 'dawn';

export type WeatherIconId =
  | 'sunrise'
  | 'day-sunny'
  | 'sunset'
  | 'moonrise'
  | 'night-clear'
  | 'moonset';

export interface LightingState {
  sunDirection: THREE.Vector3;
  sunColor: THREE.Color;
  sunIntensity: number;
  hemiSkyColor: THREE.Color;
  hemiGroundColor: THREE.Color;
  hemiIntensity: number;
  skyZenithColor: THREE.Color;
  skyHorizonColor: THREE.Color;
  waterShallowColor: THREE.Color;
  waterDeepColor: THREE.Color;
  foamColor: THREE.Color;
  lanternGlowStrength: number;
}

export interface PresetKeyframe {
  t: number;
  id: TimePresetId;
  label: string;
  icon: WeatherIconId;
  /** Clockwise dial angle in degrees (0° = right / 3 o'clock, 180° = left / 9 o'clock) */
  dialAngleDeg: number;
  sunAzimuthDeg: number;
  sunElevationDeg: number;
  sunColor: string;
  sunIntensity: number;
  hemiSky: string;
  hemiGround: string;
  hemiIntensity: number;
  skyZenith: string;
  skyHorizon: string;
  waterShallow: string;
  waterDeep: string;
  foamColor: string;
  lanternGlow: number;
}

export const DEFAULT_MIDDAY_TIME = 1 / 6;

/**
 * 6-station circular day/night cycle starting at left-middle (Morning, 180°)
 * and moving clockwise: Morning -> Midday -> Sunset -> Dusk -> Night -> Dawn.
 */
export const TIME_PRESETS: ReadonlyArray<PresetKeyframe> = [
  {
    t: 0 / 6,
    id: 'morning',
    label: 'Morning',
    icon: 'sunrise',
    dialAngleDeg: 180,
    sunAzimuthDeg: 58,
    sunElevationDeg: 26,
    sunColor: '#ffdfb8',
    sunIntensity: 2.3,
    hemiSky: '#a8dcff',
    hemiGround: '#82735c',
    hemiIntensity: 1.05,
    skyZenith: '#5ca9e6',
    skyHorizon: '#ffdcc8',
    waterShallow: '#48d6cc',
    waterDeep: '#1d698c',
    foamColor: '#fff8f2',
    lanternGlow: 0.12,
  },
  {
    t: 1 / 6,
    id: 'midday',
    label: 'Midday',
    icon: 'day-sunny',
    dialAngleDeg: 240,
    sunAzimuthDeg: 36,
    sunElevationDeg: 56,
    sunColor: '#fff6e3',
    sunIntensity: 2.75,
    hemiSky: '#9be0ff',
    hemiGround: '#8c7d65',
    hemiIntensity: 1.15,
    skyZenith: '#3f9be0',
    skyHorizon: '#bce8ff',
    waterShallow: '#3ce0d6',
    waterDeep: '#135c85',
    foamColor: '#ffffff',
    lanternGlow: 0.0,
  },
  {
    t: 2 / 6,
    id: 'sunset',
    label: 'Sunset',
    icon: 'sunset',
    dialAngleDeg: 300,
    sunAzimuthDeg: -42,
    sunElevationDeg: 18,
    sunColor: '#ff9e5e',
    sunIntensity: 2.45,
    hemiSky: '#ffb899',
    hemiGround: '#66493a',
    hemiIntensity: 0.95,
    skyZenith: '#3e548c',
    skyHorizon: '#ffb07c',
    waterShallow: '#3eb8b0',
    waterDeep: '#183f66',
    foamColor: '#ffe6d4',
    lanternGlow: 0.45,
  },
  {
    t: 3 / 6,
    id: 'dusk',
    label: 'Dusk',
    icon: 'moonrise',
    dialAngleDeg: 0,
    sunAzimuthDeg: -65,
    sunElevationDeg: 24,
    sunColor: '#8cb8ff',
    sunIntensity: 0.98,
    hemiSky: '#4a6299',
    hemiGround: '#292436',
    hemiIntensity: 0.72,
    skyZenith: '#182545',
    skyHorizon: '#3c4e7a',
    waterShallow: '#247380',
    waterDeep: '#0b223d',
    foamColor: '#bfd9f2',
    lanternGlow: 0.85,
  },
  {
    t: 4 / 6,
    id: 'night',
    label: 'Night',
    icon: 'night-clear',
    dialAngleDeg: 60,
    sunAzimuthDeg: -20,
    sunElevationDeg: 44,
    sunColor: '#7ca8f2',
    sunIntensity: 0.68,
    hemiSky: '#2c3d6b',
    hemiGround: '#181626',
    hemiIntensity: 0.56,
    skyZenith: '#0a1024',
    skyHorizon: '#182647',
    waterShallow: '#185266',
    waterDeep: '#071529',
    foamColor: '#95b6db',
    lanternGlow: 1.0,
  },
  {
    t: 5 / 6,
    id: 'dawn',
    label: 'Dawn',
    icon: 'moonset',
    dialAngleDeg: 120,
    sunAzimuthDeg: 72,
    sunElevationDeg: 15,
    sunColor: '#ffb8a8',
    sunIntensity: 1.48,
    hemiSky: '#9692c9',
    hemiGround: '#594a59',
    hemiIntensity: 0.85,
    skyZenith: '#303f73',
    skyHorizon: '#f2a99b',
    waterShallow: '#38a3a3',
    waterDeep: '#153b5e',
    foamColor: '#ffe5de',
    lanternGlow: 0.52,
  },
];

export function wrapTimeOfDay(tNormalized: number): number {
  if (!Number.isFinite(tNormalized)) return DEFAULT_MIDDAY_TIME;
  const wrapped = ((tNormalized % 1) + 1) % 1;
  return wrapped === 1 ? 0 : wrapped;
}

/**
 * Converts a dial screen angle in radians (atan2(dy, dx), 0 = right / 3 o'clock,
 * increasing clockwise in screen coordinates) to normalized cycle time t in [0, 1),
 * where Morning (left middle, π rad / 180°) is t = 0 and time advances clockwise.
 */
export function dialAngleRadToTime(angleRad: number): number {
  const shifted = angleRad - Math.PI;
  const normalized = ((shifted / (Math.PI * 2)) % 1 + 1) % 1;
  return normalized === 1 ? 0 : normalized;
}

/**
 * Converts normalized cycle time t in [0, 1) to dial angle in degrees
 * (0° = right / 3 o'clock, 180° = left / 9 o'clock, increasing clockwise).
 */
export function timeToDialAngleDeg(tNormalized: number): number {
  const t = wrapTimeOfDay(tNormalized);
  return (180 + t * 360) % 360;
}

function lerpAngleDeg(aDeg: number, bDeg: number, t: number): number {
  let diff = ((bDeg - aDeg + 540) % 360) - 180;
  return aDeg + diff * t;
}

export function evaluateLightingAtTime(tNormalized: number): LightingState {
  const t = wrapTimeOfDay(tNormalized);
  const count = TIME_PRESETS.length;
  const scaled = t * count;
  const idx0 = Math.floor(scaled) % count;
  const idx1 = (idx0 + 1) % count;
  const alpha = scaled - Math.floor(scaled);
  const smooth = alpha * alpha * (3 - 2 * alpha);

  const k0 = TIME_PRESETS[idx0];
  const k1 = TIME_PRESETS[idx1];

  const azDeg = lerpAngleDeg(k0.sunAzimuthDeg, k1.sunAzimuthDeg, smooth);
  const elDeg = THREE.MathUtils.lerp(k0.sunElevationDeg, k1.sunElevationDeg, smooth);
  const azRad = THREE.MathUtils.degToRad(azDeg);
  const elRad = THREE.MathUtils.degToRad(elDeg);

  const sunDirection = new THREE.Vector3(
    Math.cos(elRad) * Math.sin(azRad),
    Math.sin(elRad),
    Math.cos(elRad) * Math.cos(azRad)
  ).normalize();

  const lerpColor = (hexA: string, hexB: string) =>
    new THREE.Color(hexA).lerp(new THREE.Color(hexB), smooth);

  return {
    sunDirection,
    sunColor: lerpColor(k0.sunColor, k1.sunColor),
    sunIntensity: THREE.MathUtils.lerp(k0.sunIntensity, k1.sunIntensity, smooth),
    hemiSkyColor: lerpColor(k0.hemiSky, k1.hemiSky),
    hemiGroundColor: lerpColor(k0.hemiGround, k1.hemiGround),
    hemiIntensity: THREE.MathUtils.lerp(k0.hemiIntensity, k1.hemiIntensity, smooth),
    skyZenithColor: lerpColor(k0.skyZenith, k1.skyZenith),
    skyHorizonColor: lerpColor(k0.skyHorizon, k1.skyHorizon),
    waterShallowColor: lerpColor(k0.waterShallow, k1.waterShallow),
    waterDeepColor: lerpColor(k0.waterDeep, k1.waterDeep),
    foamColor: lerpColor(k0.foamColor, k1.foamColor),
    lanternGlowStrength: THREE.MathUtils.lerp(k0.lanternGlow, k1.lanternGlow, smooth),
  };
}
