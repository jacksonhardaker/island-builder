export type SeasonThemeId = 'none' | 'christmas' | 'halloween';

export type SeasonPreference = 'auto' | 'christmas' | 'halloween' | 'off';

const SEASON_PREF_STORAGE_KEY = 'pocket_atoll_season_pref_v1';

export function parseSeasonQueryOverride(search: string): SeasonThemeId | null {
  try {
    const params = new URLSearchParams(search);
    const raw = (params.get('season') ?? '').trim().toLowerCase();
    if (raw === 'christmas' || raw === 'xmas' || raw === 'holiday' || raw === 'december') {
      return 'christmas';
    }
    if (raw === 'halloween' || raw === 'spooky' || raw === 'october') {
      return 'halloween';
    }
    if (raw === 'none' || raw === 'off') {
      return 'none';
    }
  } catch {
    // ignore
  }
  return null;
}

export function resolveActiveSeason(
  preference: SeasonPreference = 'auto',
  date: Date = new Date(),
  urlSearch = ''
): SeasonThemeId {
  // Query parameter override (?season=christmas | ?season=halloween | ?season=none) takes top priority
  const queryOverride = urlSearch ? parseSeasonQueryOverride(urlSearch) : null;
  if (queryOverride !== null) {
    return queryOverride;
  }

  if (preference === 'off') return 'none';
  if (preference === 'christmas') return 'christmas';
  if (preference === 'halloween') return 'halloween';

  // Auto mode: detect from calendar month (0-indexed: 9 = October, 11 = December)
  const month = date.getMonth();
  if (month === 11) return 'christmas';
  if (month === 9) return 'halloween';
  return 'none';
}

export function loadSeasonPreference(): SeasonPreference {
  try {
    const raw = localStorage.getItem(SEASON_PREF_STORAGE_KEY);
    if (raw === 'auto' || raw === 'christmas' || raw === 'halloween' || raw === 'off') {
      return raw;
    }
  } catch {
    // ignore
  }
  return 'auto';
}

export function saveSeasonPreference(pref: SeasonPreference): void {
  try {
    localStorage.setItem(SEASON_PREF_STORAGE_KEY, pref);
  } catch {
    // ignore
  }
}
