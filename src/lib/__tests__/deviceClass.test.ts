import { describe, expect, it } from 'vitest';
import {
  type DeviceSignals,
  detectDeviceClass,
  readDeviceSignals,
} from '../deviceClass';

// Reference devices. Screen sizes are the short side in CSS pixels, whichever
// way the device is turned — the classifier must not depend on orientation.
const DESKTOP: DeviceSignals = {
  userAgent:
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
  screenShortSide: 1080,
  maxTouchPoints: 0,
  coarsePointer: false,
};
const withSignals = (patch: Partial<DeviceSignals>): DeviceSignals => ({
  ...DESKTOP,
  ...patch,
});

const IPHONE_SAFARI =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1';
const ANDROID_PHONE =
  'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36';
const ANDROID_TABLET =
  'Mozilla/5.0 (Linux; Android 13; SM-X700) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const IPAD_CLASSIC =
  'Mozilla/5.0 (iPad; CPU OS 16_6 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/16.6 Mobile/15E148 Safari/604.1';
// iPadOS, and iOS with "Request Desktop Website", both answer with a Mac's
// user agent and no phone or tablet token.
const DESKTOP_SITE_APPLE =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Safari/605.1.15';
const DESKTOP_SITE_ANDROID =
  'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const TELEVISIONS: [string, string][] = [
  [
    'Samsung Tizen',
    'Mozilla/5.0 (Linux; Tizen 7.0; SmartHub; SMART-TV; SmartTV; U; Tizen_7_0_0) AppleWebKit/537.36 (KHTML, like Gecko) 76.0.3809.146/7.0 TV Safari/537.36',
  ],
  [
    'LG webOS',
    'Mozilla/5.0 (Web0S; Linux/SmartTV) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/108.0.0.0 Safari/537.36 WebAppManager',
  ],
  [
    'Sony Android TV',
    'Mozilla/5.0 (Linux; Android 9; BRAVIA 4K VH21 Build/PTT1.190318.001; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/74.0.3729.136 Mobile Safari/537.36',
  ],
  [
    'Chromecast',
    'Mozilla/5.0 (Linux; Android 12; Chromecast) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.6778.135 Safari/537.36',
  ],
  [
    'Fire TV stick',
    'Mozilla/5.0 (Linux; Android 9; AFTMM Build/PS7264.3691N; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/74.0.3729.136 Mobile Safari/537.36',
  ],
  [
    'PlayStation 5',
    'Mozilla/5.0 (PlayStation; PlayStation 5; 9.60) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Safari/605.1.15',
  ],
  [
    'Roku',
    'Mozilla/5.0 (Roku; LPCVC) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/108.0.0.0 Safari/537.36 Roku/13.0.0',
  ],
  [
    'Apple TV',
    'AppleTV6,2; U; CPU OS 15_3 like Mac OS X; en_us) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/15.3 Safari/605.1.15',
  ],
];

describe('detectDeviceClass', () => {
  it.each(TELEVISIONS)(
    'knows a %s from its user agent, whatever else it claims',
    (_name, userAgent) => {
      expect(detectDeviceClass(withSignals({ userAgent }))).toBe('tv');
    },
  );

  it('treats a set-top box that kept a plain user agent as a TV: remote-driven, so no touch and no precise pointer', () => {
    expect(detectDeviceClass(withSignals({ coarsePointer: true }))).toBe('tv');
  });

  it('reads phones from the user agent, or from a small touch screen when they hide it', () => {
    expect(
      detectDeviceClass(
        withSignals({
          userAgent: IPHONE_SAFARI,
          screenShortSide: 393,
          maxTouchPoints: 5,
        }),
      ),
    ).toBe('phone');
    expect(
      detectDeviceClass(
        withSignals({
          userAgent: ANDROID_PHONE,
          screenShortSide: 412,
          maxTouchPoints: 5,
        }),
      ),
    ).toBe('phone');
    expect(
      detectDeviceClass(
        withSignals({
          userAgent: DESKTOP_SITE_ANDROID,
          screenShortSide: 412,
          maxTouchPoints: 5,
        }),
      ),
    ).toBe('phone');
    expect(
      detectDeviceClass(
        withSignals({
          userAgent: DESKTOP_SITE_APPLE,
          screenShortSide: 390,
          maxTouchPoints: 5,
        }),
      ),
    ).toBe('phone');
  });

  it('tells tablets from phones by screen size where the user agent cannot', () => {
    expect(
      detectDeviceClass(
        withSignals({
          userAgent: IPAD_CLASSIC,
          screenShortSide: 820,
          maxTouchPoints: 5,
        }),
      ),
    ).toBe('tablet');
    expect(
      detectDeviceClass(
        withSignals({
          userAgent: DESKTOP_SITE_APPLE,
          screenShortSide: 820,
          maxTouchPoints: 5,
        }),
      ),
    ).toBe('tablet');
    expect(
      detectDeviceClass(
        withSignals({
          userAgent: ANDROID_TABLET,
          screenShortSide: 800,
          maxTouchPoints: 10,
        }),
      ),
    ).toBe('tablet');
    // Older tablets kept the phone's "Mobile" token; the screen overrules it.
    const oldTablet = ANDROID_PHONE.replace('Pixel 8', 'SM-T590');
    expect(
      detectDeviceClass(
        withSignals({
          userAgent: oldTablet,
          screenShortSide: 800,
          maxTouchPoints: 10,
        }),
      ),
    ).toBe('tablet');
  });

  it('leaves computers as desktops, touch screen or not', () => {
    expect(detectDeviceClass(DESKTOP)).toBe('desktop');
    expect(detectDeviceClass(withSignals({ maxTouchPoints: 10 }))).toBe(
      'desktop',
    );
    expect(
      detectDeviceClass(
        withSignals({ userAgent: DESKTOP_SITE_APPLE, screenShortSide: 1080 }),
      ),
    ).toBe('desktop');
    expect(
      detectDeviceClass(
        withSignals({ screenShortSide: 533, maxTouchPoints: 8 }),
      ),
    ).toBe('desktop');
  });

  it('does not call a small coarse-pointer screen a TV', () => {
    expect(
      detectDeviceClass(
        withSignals({ coarsePointer: true, screenShortSide: 500 }),
      ),
    ).toBe('desktop');
  });

  it('reads sane signals where there is no browser', () => {
    const signals = readDeviceSignals();
    expect(signals).toEqual({
      userAgent: expect.any(String),
      screenShortSide: 0,
      maxTouchPoints: 0,
      coarsePointer: false,
    });
    expect(detectDeviceClass(signals)).toBe('desktop');
  });
});
