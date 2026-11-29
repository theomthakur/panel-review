// Light / Dark / System. The choice is remembered in localStorage (per browser);
// "system" follows the OS setting live. index.html applies it before first paint.
export type ThemePref = 'light' | 'dark' | 'system';
export const THEME_KEY = 'panel-review.theme';

const media = () => window.matchMedia('(prefers-color-scheme: dark)');

export function readThemePref(): ThemePref {
  try {
    const v = localStorage.getItem(THEME_KEY);
    return v === 'light' || v === 'dark' || v === 'system' ? v : 'system';
  } catch {
    return 'system'; // storage blocked: fall back to the OS setting
  }
}

export function resolveTheme(pref: ThemePref): 'light' | 'dark' {
  return pref === 'system' ? (media().matches ? 'dark' : 'light') : pref;
}

export function applyTheme(pref: ThemePref): void {
  const resolved = resolveTheme(pref);
  const root = document.documentElement;
  root.dataset.theme = resolved;
  root.dataset.themePref = pref;
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', resolved === 'dark' ? '#141716' : '#f7f8f8');
}

export function saveThemePref(pref: ThemePref): void {
  try {
    localStorage.setItem(THEME_KEY, pref);
  } catch {
    /* storage blocked: the choice still applies for this visit */
  }
  applyTheme(pref);
}

/** Re-apply when the OS theme changes while "system" is selected. */
export function watchSystemTheme(getPref: () => ThemePref): () => void {
  const m = media();
  const onChange = () => getPref() === 'system' && applyTheme('system');
  m.addEventListener('change', onChange);
  return () => m.removeEventListener('change', onChange);
}
