import * as THREE from 'three';

export type TimePresetId = 'morning' | 'midday' | 'sunset' | 'dusk';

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

interface PresetKeyframe {
  t: number;
  id: TimePresetId;
  label: string;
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

export const TIME_PRESETS: PresetKeyframe[] = [
  {
    t: 0.0,
    id: 'morning',
    label: 'Morning',
    sunAzimuthDeg: 52,
    sunElevationDeg: 28,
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
    lanternGlow: 0.1,
  },
  {
    t: 0.33,
    id: 'midday',
    label: 'Midday',
    sunAzimuthDeg: 38,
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
    t: 0.67,
    id: 'sunset',
    label: 'Sunset',
    sunAzimuthDeg: -42,
    sunElevationDeg: 18,
    sunColor: '#ff9e5e',
    sunIntensity: 2.5,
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
    t: 1.0,
    id: 'dusk',
    label: 'Dusk',
    sunAzimuthDeg: -65,
    sunElevationDeg: 24, // soft moon angle
    sunColor: '#8cb8ff',
    sunIntensity: 0.95,
    hemiSky: '#4a6299',
    hemiGround: '#292436',
    hemiIntensity: 0.72,
    skyZenith: '#141e38',
    skyHorizon: '#2f456e',
    waterShallow: '#247380',
    waterDeep: '#0b223d',
    foamColor: '#bfd9f2',
    lanternGlow: 1.0,
  },
];

export function evaluateLightingAtTime(tNormalized: number): LightingState {
  const t = Math.max(0, Math.min(1, tNormalized));
  let k0 = TIME_PRESETS[0];
  let k1 = TIME_PRESETS[TIME_PRESETS.length - 1];

  for (let i = 0; i < TIME_PRESETS.length - 1; i++) {
    if (t >= TIME_PRESETS[i].t && t <= TIME_PRESETS[i + 1].t) {
      k0 = TIME_PRESETS[i];
      k1 = TIME_PRESETS[i + 1];
      break;
    }
  }

  const span = Math.max(0.0001, k1.t - k0.t);
  const alpha = Math.max(0, Math.min(1, (t - k0.t) / span));
  const smooth = alpha * alpha * (3 - 2 * alpha);

  const azDeg = THREE.MathUtils.lerp(k0.sunAzimuthDeg, k1.sunAzimuthDeg, smooth);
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
