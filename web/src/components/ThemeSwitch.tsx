import { useEffect, useRef, useState } from 'react';
import { readThemePref, saveThemePref, watchSystemTheme, type ThemePref } from '../theme';

const OPTIONS: { id: ThemePref; label: string; icon: JSX.Element }[] = [
  { id: 'light', label: 'Light', icon: <><circle cx="12" cy="12" r="4" /><path d="M12 3v2M12 19v2M3 12h2M19 12h2M5.6 5.6l1.4 1.4M17 17l1.4 1.4M5.6 18.4 7 17M17 7l1.4-1.4" /></> },
  { id: 'dark', label: 'Dark', icon: <path d="M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5Z" /> },
  { id: 'system', label: 'System', icon: <><rect x="3" y="4" width="18" height="12" rx="1.5" /><path d="M8 20h8M12 16v4" /></> },
];

/** Light / Dark / System, in the sidebar's settings area. Icons + labels; labels hide when the rail is collapsed. */
export default function ThemeSwitch({ labelledBy }: { labelledBy?: string }) {
  const [pref, setPref] = useState<ThemePref>(readThemePref);
  const prefRef = useRef(pref);
  prefRef.current = pref;
  useEffect(() => watchSystemTheme(() => prefRef.current), []);
  return (
    <div className="theme-switch" role="group" aria-label={labelledBy ? undefined : 'Theme'} aria-labelledby={labelledBy ? `${labelledBy} theme-label` : undefined} data-testid="theme-switch">
      <span id="theme-label" className="sr-only">Theme</span>
      {OPTIONS.map((o) => (
        <button
          key={o.id}
          type="button"
          aria-pressed={pref === o.id}
          aria-label={`${o.label} theme`}
          title={`${o.label} theme`}
          data-testid={`theme-${o.id}`}
          onClick={() => {
            setPref(o.id);
            saveThemePref(o.id);
          }}
        >
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden="true">{o.icon}</svg>
          <span className="theme-label">{o.label}</span>
          <span className="shell-tooltip" aria-hidden="true">{o.label} theme</span>
        </button>
      ))}
    </div>
  );
}
