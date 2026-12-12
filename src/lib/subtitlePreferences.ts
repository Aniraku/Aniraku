// The viewer's subtitle preferences: the defaults, how a saved set is read
// back, and how it becomes CSS.
//
// The defaults used to be one fixed preset for everyone — 20px text floating
// 100px above the player's bottom edge. On a phone held upright, where the
// video is a strip barely 200px tall, that is oversized text in the middle of
// the picture; on a TV it is tiny. New viewers now start on their device's
// profile (phone, tablet, desktop, TV) and their captions scale with the
// player's height, so they stay proportional when it goes fullscreen or the
// device is turned. Viewers who personalised captions before keep their set,
// pixel for pixel.

import {
  type DeviceClass,
  detectDeviceClass,
  readDeviceSignals,
} from './deviceClass';

export const SUBTITLE_PREFERENCES_LS_KEY = 'aniraku-subtitle-preferences-v1';

// size             → in `auto`, a percent of the fitted caption size; in `fixed`, of the 20px base (50%–200%)
// position         → in `auto`, a percent of the player's height; in `fixed`, pixels above its bottom (0–400px)
// color            → text color, one of SUBTITLE_COLOR_OPTIONS
// outlineThickness → 0–4 stroke weight
// outlineColor     → stroke color, one of SUBTITLE_COLOR_OPTIONS
// background       → caption box style
// font             → font family key, one of SUBTITLE_FONT_OPTIONS
export interface SubtitlePreferences {
  /** The chosen track's URL, `off`, or `auto` for the default track. */
  track: string;
  /**
   * What `size` and `position` mean. `auto` fits captions to the player;
   * `fixed` keeps the original units for everyone who saved a set before
   * captions scaled.
   */
  scale: string;
  size: string;
  color: string;
  outlineThickness: string;
  outlineColor: string;
  background: string;
  position: string;
  font: string;
  weight: string;
  opacity: string;
}

/** Every preference that styles the captions, i.e. all but the track and the scale. */
export type SubtitleStyleKey = Exclude<
  keyof SubtitlePreferences,
  'track' | 'scale'
>;

export const SUBTITLE_COLOR_OPTIONS = [
  { value: '#ffffff', label: 'White' },
  { value: '#d4d4d4', label: 'Light Gray' },
  { value: '#a3a3a3', label: 'Gray' },
  { value: '#5f5f5f', label: 'Dark Gray' },
  { value: '#000000', label: 'Black' },
  { value: '#ffe14d', label: 'Yellow' },
  { value: '#ffd700', label: 'Gold' },
  { value: '#ffa500', label: 'Orange' },
  { value: '#ff4d4d', label: 'Red' },
  { value: '#ff85a2', label: 'Pink' },
  { value: '#b57edc', label: 'Purple' },
  { value: '#61a5ff', label: 'Blue' },
  { value: '#4dd9ff', label: 'Cyan' },
  { value: '#4ade80', label: 'Green' },
];

export const SUBTITLE_BACKGROUND_OPTIONS = [
  { value: 'transparent', label: 'Transparent' },
  { value: 'dark', label: 'Dark' },
  { value: 'light', label: 'Light' },
];

export const SUBTITLE_FONT_OPTIONS = [
  { value: 'helvetica', label: 'Helvetica' },
  { value: 'arial', label: 'Arial' },
  { value: 'verdana', label: 'Verdana' },
  { value: 'tahoma', label: 'Tahoma' },
  { value: 'times-new-roman', label: 'Times New Roman' },
  { value: 'georgia', label: 'Georgia' },
  { value: 'courier-new', label: 'Courier New' },
  { value: 'homemade-apple', label: 'Homemade Apple' },
  { value: 'butterfly-kids', label: 'Butterfly Kids' },
];

/** A slider's value, lower and upper bound, and step. */
export type SubtitleRange = readonly [
  value: number,
  min: number,
  max: number,
  step: number,
];

export const SUBTITLE_SIZE_RANGE: SubtitleRange = [100, 50, 200, 5];
/** `position` in `fixed` mode: pixels above the player's bottom edge. */
export const SUBTITLE_POSITION_RANGE: SubtitleRange = [100, 0, 400, 10];
/** `position` in `auto` mode: a share of the player's height. */
export const SUBTITLE_POSITION_PERCENT_RANGE: SubtitleRange = [6, 0, 60, 1];
export const SUBTITLE_OUTLINE_RANGE: SubtitleRange = [4, 0, 4, 1];

/** The one-size preset every viewer got before captions were fitted to the device. */
export const LEGACY_SUBTITLE_DEFAULTS: Readonly<
  Record<SubtitleStyleKey, string>
> = Object.freeze({
  size: '100',
  color: '#ffffff',
  outlineThickness: '4',
  outlineColor: '#000000',
  background: 'transparent',
  position: '100',
  font: 'helvetica',
  weight: '600',
  opacity: '100',
});

const STYLE_KEYS = Object.keys(LEGACY_SUBTITLE_DEFAULTS) as SubtitleStyleKey[];

/**
 * How captions look on a kind of device when the viewer has not personalised
 * them. Sizes are shares of the player's height with pixel limits, so one
 * profile reads well in a phone's portrait strip and in fullscreen alike.
 */
export interface SubtitleProfile {
  /** Caption text as a share of the player's height, kept within these pixels. */
  fontShare: number;
  fontPx: readonly [number, number];
  /** How far captions rest above the player's bottom edge: a percent of its height, within these pixels. */
  bottomPercent: number;
  bottomPx: readonly [number, number];
}

export const SUBTITLE_DEVICE_PROFILES: Readonly<
  Record<DeviceClass, Readonly<SubtitleProfile>>
> = Object.freeze({
  // A portrait phone shows the video in a strip barely 220px tall: the share
  // alone would fall below readable, hence the 13px floor.
  phone: {
    fontShare: 0.05,
    fontPx: [13, 30],
    bottomPercent: 7,
    bottomPx: [10, 40],
  },
  tablet: {
    fontShare: 0.047,
    fontPx: [16, 44],
    bottomPercent: 6,
    bottomPx: [14, 60],
  },
  desktop: {
    fontShare: 0.045,
    fontPx: [18, 96],
    bottomPercent: 6,
    bottomPx: [18, 120],
  },
  // Read from across the room, and kept clear of the overscan that trims a TV's edges.
  tv: {
    fontShare: 0.048,
    fontPx: [28, 120],
    bottomPercent: 9,
    bottomPx: [40, 160],
  },
});

/** The set a viewer starts from on `device`: the house style, sized for that screen. */
export function deviceSubtitleDefaults(
  device: DeviceClass,
): SubtitlePreferences {
  return {
    ...LEGACY_SUBTITLE_DEFAULTS,
    track: 'auto',
    scale: 'auto',
    position: String(SUBTITLE_DEVICE_PROFILES[device].bottomPercent),
  };
}

/** Where fitted captions sit and how large they are, in CSS pixels. */
export interface SubtitleFit {
  fontSizePx: number;
  /** Resting offset above the player's bottom edge; the control bar lifts them further while it shows. */
  bottomPx: number;
}

const clamp = (value: number, min: number, max: number) =>
  Math.min(max, Math.max(min, value));

/** Sizes a profile's captions for a player `playerHeight` CSS pixels tall. */
export function fitSubtitles(
  profile: SubtitleProfile,
  playerHeight: number,
  preferences: Pick<SubtitlePreferences, 'size' | 'position'>,
): SubtitleFit {
  const height = Number.isFinite(playerHeight) ? Math.max(0, playerHeight) : 0;
  const [, sizeMin, sizeMax] = SUBTITLE_SIZE_RANGE;
  const [, positionMin, positionMax] = SUBTITLE_POSITION_PERCENT_RANGE;
  const size = clamp(Number(preferences.size) || 100, sizeMin, sizeMax) / 100;
  const position = clamp(
    Number(preferences.position) || 0,
    positionMin,
    positionMax,
  );
  return {
    fontSizePx: Math.round(
      clamp(height * profile.fontShare * size, ...profile.fontPx),
    ),
    bottomPx: Math.round(clamp((height * position) / 100, ...profile.bottomPx)),
  };
}

/** The fit for a player of `playerHeight`; null unless the set is scaled to it. */
export function measureSubtitleFit(
  preferences: SubtitlePreferences,
  playerHeight: number,
  device: DeviceClass,
): SubtitleFit | null {
  if (preferences.scale !== 'auto') return null;
  return fitSubtitles(
    SUBTITLE_DEVICE_PROFILES[device],
    playerHeight,
    preferences,
  );
}

const writtenFit = new WeakMap<HTMLElement, string>();

/**
 * Publishes a fit through ArtPlayer's own caption variables on the player
 * root, which its stylesheet reads — including the rule that lifts captions
 * over the control bar while it is showing. Skips the write when nothing
 * changed, since captions are restyled on every cue.
 */
export function writeSubtitleFit(
  player: HTMLElement,
  fit: SubtitleFit | null,
): void {
  const next = fit ? `${fit.fontSizePx}|${fit.bottomPx}` : '';
  if (writtenFit.get(player) === next) return;
  if (fit) {
    player.style.setProperty('--art-subtitle-font-size', `${fit.fontSizePx}px`);
    // A fullscreen player's bottom edge is under the home indicator on
    // notched phones and tablets.
    player.style.setProperty(
      '--art-subtitle-bottom',
      `calc(${fit.bottomPx}px + env(safe-area-inset-bottom, 0px))`,
    );
  } else {
    player.style.removeProperty('--art-subtitle-font-size');
    player.style.removeProperty('--art-subtitle-bottom');
  }
  writtenFit.set(player, next);
}

// Preference keys (pre–player redesign) were named/valued differently.
// Migrate them in-place so old saves keep their intent. `key` is where the
// old word lived — `outlineThickness` was simply `outline` back then.
const LEGACY_WORDS: Partial<
  Record<SubtitleStyleKey, { key: string; values: Record<string, string> }>
> = {
  size: {
    key: 'size',
    values: { small: '80', medium: '100', large: '130', xl: '160' },
  },
  position: {
    key: 'position',
    values: { bottom: '100', middle: '200', top: '300' },
  },
  outlineThickness: {
    key: 'outline',
    values: { soft: '3', strong: '4', none: '0' },
  },
  background: {
    key: 'background',
    values: { none: 'transparent', solid: 'dark' },
  },
  font: {
    key: 'font',
    values: {
      system: 'helvetica',
      serif: 'georgia',
      mono: 'courier-new',
      rounded: 'verdana',
    },
  },
};
const BACKGROUNDS: readonly string[] = ['transparent', 'dark', 'light'];

type Saved = Record<string, unknown>;

const asSaved = (value: unknown): Saved =>
  value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Saved)
    : {};

const numeric = (
  value: unknown,
  fallback: string,
  min: number,
  max: number,
): string => {
  const parsed = Number(value);
  return Number.isFinite(parsed)
    ? String(Math.min(max, Math.max(min, parsed)))
    : fallback;
};

const isHex = (value: unknown) =>
  /^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i.test(String(value || ''));

/** Validates the style keys of a save and fills the missing ones from `defaults`. */
function normaliseStyle(
  saved: Saved,
  defaults: Record<SubtitleStyleKey, string>,
  scale: 'auto' | 'fixed',
): Record<SubtitleStyleKey, string> {
  // The old word values only occur in saves that predate the redesign, and
  // those keep the fixed units they were chosen in.
  const word = (key: SubtitleStyleKey): string | undefined => {
    if (scale !== 'fixed') return undefined;
    const legacy = LEGACY_WORDS[key];
    return legacy?.values[String(saved[legacy.key])];
  };
  const within = (range: SubtitleRange, value: unknown, fallback: string) =>
    numeric(value, fallback, range[1], range[2]);
  const { background, font } = saved;
  return {
    size:
      word('size') || within(SUBTITLE_SIZE_RANGE, saved.size, defaults.size),
    position:
      word('position') ||
      within(
        scale === 'auto'
          ? SUBTITLE_POSITION_PERCENT_RANGE
          : SUBTITLE_POSITION_RANGE,
        saved.position,
        defaults.position,
      ),
    outlineThickness:
      word('outlineThickness') ||
      within(
        SUBTITLE_OUTLINE_RANGE,
        saved.outlineThickness,
        defaults.outlineThickness,
      ),
    outlineColor: isHex(saved.outlineColor)
      ? String(saved.outlineColor)
      : defaults.outlineColor,
    color: isHex(saved.color) ? String(saved.color) : defaults.color,
    background:
      word('background') ||
      (typeof background === 'string' && BACKGROUNDS.includes(background)
        ? background
        : defaults.background),
    font:
      word('font') ||
      (SUBTITLE_FONT_OPTIONS.some((option) => option.value === font)
        ? String(font)
        : defaults.font),
    weight:
      typeof saved.weight === 'string' && saved.weight
        ? saved.weight
        : defaults.weight,
    opacity:
      typeof saved.opacity === 'string' && saved.opacity
        ? saved.opacity
        : defaults.opacity,
  };
}

/**
 * The preferences a viewer plays with, given whatever is saved. A set that was
 * personalised — or that says it is `fixed` — comes back exactly as saved. A
 * save that still reads as the old one-size preset, or no save at all, means
 * the viewer never chose captions: they start on `device`'s profile.
 */
export function resolveSubtitlePreferences(
  stored: unknown,
  device: DeviceClass,
): SubtitlePreferences {
  const saved = asSaved(stored);
  const track =
    typeof saved.track === 'string' && saved.track ? saved.track : 'auto';

  if (saved.scale === 'auto') {
    const defaults = deviceSubtitleDefaults(device);
    return { ...defaults, track, ...normaliseStyle(saved, defaults, 'auto') };
  }

  const asLegacy = normaliseStyle(saved, LEGACY_SUBTITLE_DEFAULTS, 'fixed');
  const untouched = STYLE_KEYS.every(
    (key) => asLegacy[key] === LEGACY_SUBTITLE_DEFAULTS[key],
  );
  if (saved.scale !== 'fixed' && untouched) {
    return { ...deviceSubtitleDefaults(device), track };
  }
  return { ...asLegacy, track, scale: 'fixed' };
}

/** Both `size` modes are a percent of a 20px caption; it is also the text the stroke is drawn for. */
const BASE_FONT_PX = 20;

const clampNumber = (
  value: unknown,
  fallback: number,
  min: number,
  max: number,
) => {
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.min(max, Math.max(min, parsed));
};

/** Whole numbers stay whole, as in the fixed-pixel styles; fractions keep two decimals. */
const px = (value: number) => `${Number(value.toFixed(2))}px`;

/**
 * The CSS for ArtPlayer's caption layer. Without a `fit` the set is in its
 * own units — fixed pixels, or a fitted set before the player can be measured,
 * whose size and offset then come from `writeSubtitleFit`.
 */
export function getSubtitleStyle(
  preferences: SubtitlePreferences,
  fit: SubtitleFit | null = null,
): Record<string, string> {
  const sizePercent = clampNumber(preferences?.size, 100, 50, 200);
  const positionPx = clampNumber(preferences?.position, 100, 0, 400);
  const thickness = clampNumber(preferences?.outlineThickness, 4, 0, 4);
  const outlineColor = preferences?.outlineColor || '#000000';
  const color = preferences?.color || '#ffffff';
  const background =
    (
      {
        dark: 'rgba(0, 0, 0, 0.72)',
        light: 'rgba(255, 255, 255, 0.92)',
        transparent: 'transparent',
      } as Record<string, string>
    )[preferences?.background] || 'transparent';
  const fontFamily =
    (
      {
        helvetica: 'Helvetica, "Helvetica Neue", Arial, sans-serif',
        arial: 'Arial, "Helvetica Neue", sans-serif',
        verdana: 'Verdana, Geneva, sans-serif',
        tahoma: 'Tahoma, Geneva, sans-serif',
        'times-new-roman': '"Times New Roman", Times, serif',
        georgia: 'Georgia, "Times New Roman", serif',
        'courier-new': '"Courier New", Courier, monospace',
        'homemade-apple': '"Homemade Apple", cursive',
        'butterfly-kids': '"Butterfly Kids", cursive',
      } as Record<string, string>
    )[preferences?.font] || 'Helvetica, "Helvetica Neue", Arial, sans-serif';
  // Outline renders like the reference player: a solid colored stroke built
  // from -webkit-text-stroke plus layered shadows so non-WebKit browsers keep
  // a visible edge. Thickness 0 disables both.
  //
  // The stroke and its shadows are drawn for 20px text, so fitted captions
  // scale them with their own text: as heavy on a TV as they are fine on a phone.
  const scaled = preferences?.scale === 'auto';
  const unit = fit && scaled ? fit.fontSizePx / BASE_FONT_PX : 1;
  const edge = px(unit);
  const strokeWidth =
    thickness > 0 ? (thickness * 0.45 * unit).toFixed(2) : null;
  const textShadow =
    thickness > 0
      ? [
          `0 0 ${px(thickness * unit)} ${outlineColor}`,
          `0 0 ${px(thickness * 2 * unit)} ${outlineColor}`,
          `${edge} ${edge} ${outlineColor}`,
          `-${edge} -${edge} ${outlineColor}`,
          `${edge} -${edge} ${outlineColor}`,
          `-${edge} ${edge} ${outlineColor}`,
        ].join(', ')
      : 'none';
  return {
    top: 'auto',
    left: '4%',
    right: '4%',
    width: '92%',
    color,
    fontFamily,
    fontWeight: preferences?.weight || '600',
    lineHeight: '1.35',
    backgroundColor: background,
    boxSizing: 'border-box',
    textAlign: 'center',
    letterSpacing: ['homemade-apple', 'butterfly-kids'].includes(
      preferences?.font,
    )
      ? '0.015em'
      : 'normal',
    // A fitted set takes its size and offset from the player root instead,
    // which lets ArtPlayer's stylesheet lift it over the control bar.
    bottom: scaled ? '' : `${positionPx}px`,
    fontSize: scaled
      ? ''
      : `${Math.round((BASE_FONT_PX * sizePercent) / 100)}px`,
    borderRadius: background === 'transparent' ? '0' : px(5 * unit),
    padding:
      background === 'transparent'
        ? `${px(2 * unit)} 0`
        : `${px(4 * unit)} ${px(10 * unit)}`,
    WebkitTextStroke: strokeWidth
      ? `${strokeWidth}px ${outlineColor}`
      : 'unset',
    textShadow,
    opacity: `${clampNumber(preferences?.opacity, 100, 0, 100) / 100}`,
  };
}

/** The viewer's preferences for `device`, with its profile standing in for whatever was never personalised. */
export function readSubtitlePreferences(
  device: DeviceClass = detectDeviceClass(readDeviceSignals()),
): SubtitlePreferences {
  try {
    const stored = JSON.parse(
      localStorage.getItem(SUBTITLE_PREFERENCES_LS_KEY) || '{}',
    );
    return resolveSubtitlePreferences(stored, device);
  } catch {
    // Storage can be disabled in private browsing; captions must still work.
    return deviceSubtitleDefaults(device);
  }
}

export function persistSubtitlePreferences(
  preferences: SubtitlePreferences,
): void {
  try {
    localStorage.setItem(
      SUBTITLE_PREFERENCES_LS_KEY,
      JSON.stringify(preferences),
    );
  } catch {
    // Storage can be disabled in private browsing; captions must still work.
  }
}
