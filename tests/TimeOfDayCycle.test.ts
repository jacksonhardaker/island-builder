import { describe, expect, it } from 'vitest';
import {
  dialAngleRadToTime,
  evaluateLightingAtTime,
  TIME_PRESETS,
  timeToDialAngleDeg,
  wrapTimeOfDay,
} from '../src/render/lighting/TimeOfDayPresets';
import { renderWeatherIcon } from '../src/ui/WeatherIcons';

describe('Circular 6-Stage Time-of-Day Cycle', () => {
  it('defines Morning -> Midday -> Sunset -> Dusk -> Night -> Dawn clockwise from left-middle (180°)', () => {
    expect(TIME_PRESETS.map((p) => p.id)).toEqual([
      'morning',
      'midday',
      'sunset',
      'dusk',
      'night',
      'dawn',
    ]);
    expect(TIME_PRESETS.map((p) => p.dialAngleDeg)).toEqual([180, 240, 300, 0, 60, 120]);
    expect(TIME_PRESETS.map((p) => p.icon)).toEqual([
      'sunrise',
      'day-sunny',
      'sunset',
      'moonrise',
      'night-clear',
      'moonset',
    ]);

    for (const preset of TIME_PRESETS) {
      const svg = renderWeatherIcon(preset.icon);
      expect(svg).toContain('<svg');
      expect(svg).toContain('viewBox="0 0 30 30"');
    }
  });

  it('round-trips dial angles and normalized cycle time around 360°', () => {
    for (const preset of TIME_PRESETS) {
      expect(timeToDialAngleDeg(preset.t)).toBeCloseTo(preset.dialAngleDeg, 4);
      const rad = (preset.dialAngleDeg * Math.PI) / 180;
      expect(dialAngleRadToTime(rad)).toBeCloseTo(preset.t, 4);
    }

    expect(wrapTimeOfDay(-1 / 6)).toBeCloseTo(5 / 6, 5);
    expect(wrapTimeOfDay(1)).toBeCloseTo(0, 5);
  });

  it('wraps lighting smoothly across Dawn -> Morning with distinct Night and Midday moods', () => {
    const justBeforeMorning = evaluateLightingAtTime(0.999);
    const atMorning = evaluateLightingAtTime(0.0);
    expect(Math.abs(justBeforeMorning.sunIntensity - atMorning.sunIntensity)).toBeLessThan(0.03);
    expect(Math.abs(justBeforeMorning.lanternGlowStrength - atMorning.lanternGlowStrength)).toBeLessThan(0.03);

    const midday = evaluateLightingAtTime(1 / 6);
    const night = evaluateLightingAtTime(4 / 6);
    expect(midday.lanternGlowStrength).toBeCloseTo(0, 4);
    expect(night.lanternGlowStrength).toBeCloseTo(1, 4);
    expect(midday.sunIntensity).toBeGreaterThan(night.sunIntensity * 2);
  });
});
