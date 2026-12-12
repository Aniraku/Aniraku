import { afterEach, describe, expect, it, vi } from 'vitest';
import { type DeviceClass } from '../deviceClass';
import {
  LEGACY_SUBTITLE_DEFAULTS,
  SUBTITLE_DEVICE_PROFILES,
  type SubtitleFit,
  type SubtitlePreferences,
  deviceSubtitleDefaults,
  fitSubtitles,
  getSubtitleStyle,
  measureSubtitleFit,
  persistSubtitlePreferences,
  readSubtitlePreferences,
  resolveSubtitlePreferences,
  writeSubtitleFit,
} from '../subtitlePreferences';

// Reference player heights, in CSS pixels.
const PHONE_PORTRAIT = 221; // 393×221 strip at the top of the page
const PHONE_LANDSCAPE = 390; // fullscreen, on its side
const DESKTOP_EMBEDDED = 501; // beside the episode list
const FULL_HD = 1080;

const fitted = (
  device: DeviceClass,
  patch: Partial<SubtitlePreferences> = {},
) => ({
  ...deviceSubtitleDefaults(device),
  ...patch,
});
const fixed = (patch: Partial<SubtitlePreferences> = {}) => ({
  ...LEGACY_SUBTITLE_DEFAULTS,
  track: 'auto',
  scale: 'fixed',
  ...patch,
});
/** A player root that records what is written to its inline style. */
const playerRoot = () =>
  ({
    style: { setProperty: vi.fn(), removeProperty: vi.fn() },
  }) as unknown as HTMLElement;

describe('deviceSubtitleDefaults', () => {
  it.each(['phone', 'tablet', 'desktop', 'tv'] as const)(
    'starts a %s on the house style, scaled to the player',
    (device) => {
      const defaults = deviceSubtitleDefaults(device);
      expect(defaults).toMatchObject({
        track: 'auto',
        scale: 'auto',
        size: '100',
      });
      // Everything but the resting height is the look viewers already know.
      const { position: _legacyPosition, ...houseStyle } =
        LEGACY_SUBTITLE_DEFAULTS;
      const { position: _position, ...style } = defaults;
      expect(style).toMatchObject(houseStyle);
    },
  );

  it('rests captions higher on a TV than on a phone', () => {
    expect(Number(deviceSubtitleDefaults('tv').position)).toBeGreaterThan(
      Number(deviceSubtitleDefaults('phone').position),
    );
  });
});

describe('fitSubtitles', () => {
  it('scales the caption size with the player height', () => {
    const desktop = SUBTITLE_DEVICE_PROFILES.desktop;
    expect(fitSubtitles(desktop, DESKTOP_EMBEDDED, fitted('desktop'))).toEqual({
      fontSizePx: 23,
      bottomPx: 30,
    });
    expect(fitSubtitles(desktop, FULL_HD, fitted('desktop'))).toEqual({
      fontSizePx: 49,
      bottomPx: 65,
    });
  });

  it('keeps a portrait phone readable where the share alone would be tiny', () => {
    const phone = SUBTITLE_DEVICE_PROFILES.phone;
    expect(fitSubtitles(phone, PHONE_PORTRAIT, fitted('phone'))).toEqual({
      fontSizePx: 13,
      bottomPx: 15,
    });
    expect(fitSubtitles(phone, PHONE_LANDSCAPE, fitted('phone'))).toEqual({
      fontSizePx: 20,
      bottomPx: 27,
    });
  });

  it('gives a TV large captions well clear of its bottom edge', () => {
    expect(
      fitSubtitles(SUBTITLE_DEVICE_PROFILES.tv, FULL_HD, fitted('tv')),
    ).toEqual({
      fontSizePx: 52,
      bottomPx: 97,
    });
  });

  it('applies the chosen size and position as percents', () => {
    expect(
      fitSubtitles(
        SUBTITLE_DEVICE_PROFILES.desktop,
        DESKTOP_EMBEDDED,
        fitted('desktop', { size: '150', position: '12' }),
      ),
    ).toEqual({ fontSizePx: 34, bottomPx: 60 });
  });

  it('clamps size and position to what the sliders can reach', () => {
    expect(
      fitSubtitles(
        SUBTITLE_DEVICE_PROFILES.desktop,
        FULL_HD,
        fitted('desktop', { size: '900', position: '95' }),
      ),
    ).toEqual({ fontSizePx: 96, bottomPx: 120 });
  });

  it('falls back to the smallest readable captions before the player has a height', () => {
    expect(
      fitSubtitles(SUBTITLE_DEVICE_PROFILES.phone, 0, fitted('phone')),
    ).toEqual({
      fontSizePx: 13,
      bottomPx: 10,
    });
    expect(
      fitSubtitles(SUBTITLE_DEVICE_PROFILES.tv, Number.NaN, fitted('tv')),
    ).toEqual({
      fontSizePx: 28,
      bottomPx: 40,
    });
  });
});

describe('measureSubtitleFit', () => {
  it('is only for a set scaled to the player', () => {
    expect(
      measureSubtitleFit(fitted('desktop'), DESKTOP_EMBEDDED, 'desktop'),
    ).toEqual({
      fontSizePx: 23,
      bottomPx: 30,
    });
    expect(measureSubtitleFit(fixed(), DESKTOP_EMBEDDED, 'desktop')).toBeNull();
  });
});

describe('writeSubtitleFit', () => {
  it("publishes the fit through ArtPlayer's caption variables", () => {
    const player = playerRoot();
    const fit: SubtitleFit = { fontSizePx: 23, bottomPx: 30 };
    writeSubtitleFit(player, fit);
    expect(player.style.setProperty).toHaveBeenNthCalledWith(
      1,
      '--art-subtitle-font-size',
      '23px',
    );
    // Clear of the home indicator under a fullscreen player.
    expect(player.style.setProperty).toHaveBeenNthCalledWith(
      2,
      '--art-subtitle-bottom',
      'calc(30px + env(safe-area-inset-bottom, 0px))',
    );
  });

  it('skips the write while the fit is unchanged, since captions restyle on every cue', () => {
    const player = playerRoot();
    const fit: SubtitleFit = { fontSizePx: 23, bottomPx: 30 };
    writeSubtitleFit(player, fit);
    writeSubtitleFit(player, { ...fit });
    expect(player.style.setProperty).toHaveBeenCalledTimes(2);
  });

  it('clears the variables again for a set in fixed pixels', () => {
    const player = playerRoot();
    writeSubtitleFit(player, { fontSizePx: 23, bottomPx: 30 });
    writeSubtitleFit(player, null);
    expect(player.style.removeProperty).toHaveBeenCalledWith(
      '--art-subtitle-font-size',
    );
    expect(player.style.removeProperty).toHaveBeenCalledWith(
      '--art-subtitle-bottom',
    );
  });
});

describe('resolveSubtitlePreferences', () => {
  it.each([null, {}, 'nothing', [], 42])(
    'starts a new viewer on their device: %j',
    (stored) => {
      expect(resolveSubtitlePreferences(stored, 'tv')).toEqual(fitted('tv'));
      expect(resolveSubtitlePreferences(stored, 'phone')).toEqual(
        fitted('phone'),
      );
    },
  );

  it('moves a save that still reads as the old preset onto the device, track included', () => {
    // A save from before captions scaled carries no scale of its own.
    const stored = {
      ...LEGACY_SUBTITLE_DEFAULTS,
      track: 'https://cdn.example/en.vtt',
    };
    expect(resolveSubtitlePreferences(stored, 'phone')).toEqual({
      ...fitted('phone'),
      track: 'https://cdn.example/en.vtt',
    });
  });

  it('reads the pre-redesign words as the old preset too', () => {
    const stored = {
      size: 'medium',
      position: 'bottom',
      outline: 'strong',
      background: 'none',
      font: 'system',
    };
    expect(resolveSubtitlePreferences(stored, 'tablet')).toEqual(
      fitted('tablet'),
    );
  });

  it('treats a save of nothing but invalid values as never personalised', () => {
    const stored = {
      size: 'huge',
      color: 'red',
      font: 'comic',
      background: 'plaid',
    };
    expect(resolveSubtitlePreferences(stored, 'desktop')).toEqual(
      fitted('desktop'),
    );
  });

  it('keeps a personalised set exactly as saved', () => {
    const stored = fixed({ size: '150', color: '#ffe14d', track: 'off' });
    expect(resolveSubtitlePreferences(stored, 'phone')).toEqual(stored);
  });

  it('keeps a set on fixed pixels even at the old defaults once it says so', () => {
    expect(resolveSubtitlePreferences(fixed(), 'tv')).toEqual(fixed());
  });

  it('keeps migrating the pre-redesign words for a personalised set', () => {
    // The outline was chosen under its old key as well as its old values.
    const stored = {
      size: 'large',
      position: 'middle',
      outline: 'soft',
      font: 'serif',
      background: 'solid',
    };
    expect(resolveSubtitlePreferences(stored, 'desktop')).toEqual(
      fixed({
        size: '130',
        position: '200',
        outlineThickness: '3',
        font: 'georgia',
        background: 'dark',
      }),
    );
  });

  it('fills missing and invalid values from the preset the set plays with', () => {
    const stored = {
      size: 'huge',
      color: 'red',
      font: 'comic',
      background: 'plaid',
      weight: '700',
    };
    expect(resolveSubtitlePreferences(stored, 'phone')).toEqual(
      fixed({ weight: '700' }),
    );

    const scaled = {
      scale: 'auto',
      size: 'huge',
      position: '95',
      font: 'comic',
    };
    expect(resolveSubtitlePreferences(scaled, 'tv')).toEqual({
      ...fitted('tv'),
      position: '60',
    });
  });

  it('reads a set scaled to the player back unchanged on any device', () => {
    const stored = fitted('desktop', {
      size: '130',
      position: '14',
      color: '#ffe14d',
    });
    expect(resolveSubtitlePreferences(stored, 'phone')).toEqual(stored);
  });
});

describe('getSubtitleStyle', () => {
  it('leaves a set in fixed pixels exactly as it was before captions scaled', () => {
    expect(getSubtitleStyle(fixed())).toEqual({
      top: 'auto',
      bottom: '100px',
      left: '4%',
      right: '4%',
      width: '92%',
      color: '#ffffff',
      fontSize: '20px',
      fontFamily: 'Helvetica, "Helvetica Neue", Arial, sans-serif',
      fontWeight: '600',
      lineHeight: '1.35',
      backgroundColor: 'transparent',
      borderRadius: '0',
      padding: '2px 0',
      WebkitTextStroke: '1.80px #000000',
      textShadow:
        '0 0 4px #000000, 0 0 8px #000000, 1px 1px #000000, -1px -1px #000000, 1px -1px #000000, -1px 1px #000000',
      opacity: '1',
      boxSizing: 'border-box',
      textAlign: 'center',
      letterSpacing: 'normal',
    });
  });

  it('takes the size and offset of a scaled set from the player instead', () => {
    const style = getSubtitleStyle(fitted('desktop'), {
      fontSizePx: 23,
      bottomPx: 30,
    });
    expect(style.bottom).toBe('');
    expect(style.fontSize).toBe('');
    // …before the player can be measured, so nothing fixed-sized flashes first.
    expect(getSubtitleStyle(fitted('desktop')).bottom).toBe('');
    expect(getSubtitleStyle(fitted('desktop')).fontSize).toBe('');
  });

  it('scales the stroke with the fitted text', () => {
    const style = getSubtitleStyle(fitted('desktop'), {
      fontSizePx: 49,
      bottomPx: 65,
    });
    expect(style.WebkitTextStroke).toBe('4.41px #000000');
    expect(style.textShadow).toBe(
      '0 0 9.8px #000000, 0 0 19.6px #000000, 2.45px 2.45px #000000, -2.45px -2.45px #000000, 2.45px -2.45px #000000, -2.45px 2.45px #000000',
    );
  });

  it('leaves the stroke off when the thickness is', () => {
    const style = getSubtitleStyle(
      fitted('desktop', { outlineThickness: '0' }),
      {
        fontSizePx: 49,
        bottomPx: 65,
      },
    );
    expect(style.WebkitTextStroke).toBe('unset');
    expect(style.textShadow).toBe('none');
  });

  it('scales a caption box with its text', () => {
    const dark = fitted('desktop', { background: 'dark' });
    expect(
      getSubtitleStyle(dark, { fontSizePx: 23, bottomPx: 30 }),
    ).toMatchObject({
      padding: '4.6px 11.5px',
      borderRadius: '5.75px',
    });
    expect(getSubtitleStyle(fixed({ background: 'dark' }))).toMatchObject({
      padding: '4px 10px',
      borderRadius: '5px',
    });
  });
});

describe('readSubtitlePreferences', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  /** A localStorage stand-in; vitest's node environment has none. */
  const stubStorage = () => {
    const data = new Map<string, string>();
    vi.stubGlobal('localStorage', {
      getItem: (key: string) => data.get(key) ?? null,
      setItem: (key: string, value: string) => void data.set(key, value),
    });
    return data;
  };

  it('falls back to the device profile when storage is unavailable', () => {
    expect(readSubtitlePreferences('tv')).toEqual(fitted('tv'));
  });

  it('falls back the same way when the saved set is unreadable', () => {
    const data = stubStorage();
    data.set('aniraku-subtitle-preferences-v1', '{not json');
    expect(readSubtitlePreferences('tablet')).toEqual(fitted('tablet'));
  });

  it('plays back whatever was personalised, in either mode', () => {
    stubStorage();
    const scaled = fitted('desktop', { size: '130', color: '#ffe14d' });
    persistSubtitlePreferences(scaled);
    expect(readSubtitlePreferences('phone')).toEqual(scaled);

    const pixels = fixed({ position: '240' });
    persistSubtitlePreferences(pixels);
    expect(readSubtitlePreferences('phone')).toEqual(pixels);
  });
});
