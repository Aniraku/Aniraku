import React, { createContext, useContext, useEffect, useState } from 'react';

type Theme = 'dark' | 'anilist' | 'catppuccin';

interface ThemeContextType {
  theme: Theme;
  setTheme: (theme: Theme) => void;
  toggleTheme: () => void;
}

const THEME_META_COLORS: Record<string, string> = {
  dark: '#070908',
  anilist: '#0b1622',
  catppuccin: '#1e1e2e',
};

const ThemeContext = createContext<ThemeContextType | undefined>(undefined);

// Storage consistency
//
// The theme lives in the unified record written by both this context and
// SettingsProvider (merge-writes, so neither clobbers the other):
//
//   localStorage['aniraku:settings'] = { schemaVersion, theme, settings }
//
// Read chain (presence-based, matching the pre-paint bootstrap):
//   1. record field `theme`       (aniraku:settings JSON)
//   2. legacy key                 (aniraku:settings:theme, JSON-encoded)
//   3. legacy local key           (themePreference, {"mode": ...})
//
// Valid values: dark | anilist | catppuccin. The old 'light' and 'system'
// values are retired; existing profiles migrate to dark on the next load.

const SETTINGS_RECORD = 'aniraku:settings';
const LEGACY_LIVE_THEME_KEY = 'aniraku:settings:theme';
const LEGACY_LOCAL_THEME_KEY = 'themePreference';
const DEFAULT_THEME: Theme = 'dark';
const VALID_THEMES: string[] = ['dark', 'anilist', 'catppuccin'];

function readRecordTheme(): string | undefined {
  try {
    const raw = localStorage.getItem(SETTINGS_RECORD);
    if (!raw) return undefined;
    const parsed = JSON.parse(raw);
    const value =
      parsed && typeof parsed === 'object' && !Array.isArray(parsed)
        ? parsed.theme
        : undefined;
    return typeof value === 'string' && value ? value : undefined;
  } catch {
    return undefined;
  }
}

function readLegacyTheme(): string | undefined {
  try {
    // Legacy key: JSON-encoded string, e.g. `"dark"`.
    const raw = localStorage.getItem(LEGACY_LIVE_THEME_KEY);
    if (raw !== null) {
      const value = JSON.parse(raw);
      if (typeof value === 'string' && value) return value;
    }
  } catch {
    // ignore malformed legacy value
  }
  try {
    // local legacy key: {"mode":"dark"}
    const raw = localStorage.getItem(LEGACY_LOCAL_THEME_KEY);
    if (raw !== null) {
      const parsed = JSON.parse(raw);
      const mode =
        parsed && typeof parsed === 'object' && !Array.isArray(parsed)
          ? parsed.mode
          : undefined;
      if (typeof mode === 'string' && mode) return mode;
    }
  } catch {
    // ignore malformed legacy value
  }
  return undefined;
}

/** Presence chain first, then the validity check with the default. */
function resolveStoredTheme(): Theme {
  const candidate = readRecordTheme() ?? readLegacyTheme();
  if (candidate === 'light' || candidate === 'system') return DEFAULT_THEME;
  return candidate && VALID_THEMES.includes(candidate)
    ? (candidate as Theme)
    : DEFAULT_THEME;
}

/** Merge-write `theme` into `aniraku:settings`, preserving settings/schemaVersion. */
function writeRecordTheme(theme: Theme) {
  try {
    let record: Record<string, unknown> = {};
    try {
      const raw = localStorage.getItem(SETTINGS_RECORD);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
          record = parsed;
        }
      }
    } catch {
      // corrupt record — start clean
    }
    record.theme = theme;
    localStorage.setItem(SETTINGS_RECORD, JSON.stringify(record));
  } catch {
    // storage unavailable
  }
}

export const ThemeProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [theme, setThemeState] = useState<Theme>(resolveStoredTheme);

  useEffect(() => {
    const applyTheme = (t: Theme) => {
      const root = document.documentElement;
      root.setAttribute('data-theme', t);
      root.classList.toggle('dark-mode', t === 'dark');
      root.classList.remove(
        'light-mode',
        'dark-mode-lit',
        'anilist-mode',
        'catppuccin-mode',
      );
      root.classList.add(`${t}-mode`);

      const meta = document.querySelector('meta[name="theme-color"]');
      if (meta) {
        meta.setAttribute('content', THEME_META_COLORS[t] || '#070908');
      }
    };

    applyTheme(theme);
    // Persist on every change (and on mount), so legacy-only values
    // (themePreference / flat keys) land in the record for the pre-paint
    // bootstrap to read next load.
    writeRecordTheme(theme);
  }, [theme]);

  const setTheme = (t: Theme) => {
    setThemeState(t);
  };

  const toggleTheme = () => {
    const order: Theme[] = ['dark', 'anilist', 'catppuccin'];
    const next = order[(order.indexOf(theme) + 1) % order.length];
    setTheme(next);
  };

  return (
    <ThemeContext.Provider value={{ theme, setTheme, toggleTheme }}>
      {children}
    </ThemeContext.Provider>
  );
};

export const useTheme = (): ThemeContextType => {
  const context = useContext(ThemeContext);
  if (!context) {
    throw new Error('useTheme must be used within a ThemeProvider');
  }
  return context;
};
