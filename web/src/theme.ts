// The selected appearance is remembered in this browser.
export type ThemePref = 'light' | 'dark';
const THEME_KEY = 'panel-review.theme';

export function readThemePref(): ThemePref {
  try {
    return localStorage.getItem(THEME_KEY) === 'dark' ? 'dark' : 'light';
  } catch {
    return 'light';
  }
}

export function saveThemePref(pref: ThemePref): void {
  try {
    localStorage.setItem(THEME_KEY, pref);
  } catch {
    /* The choice still applies for this visit. */
  }
  document.documentElement.dataset.theme = pref;
  document.documentElement.dataset.themePref = pref;
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', pref === 'dark' ? '#141716' : '#f7f8f8');
}
