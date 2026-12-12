// Which kind of device the viewer is holding.
//
// The player already splits the world into "mobile" and "TV" by user agent for
// its controls. This is the finer split the caption defaults need (see
// lib/subtitlePreferences): a phone held upright shows the video in a strip
// barely 200px tall, a tablet sits in between, and a TV is read from across
// the room — each wants captions of a different size for it. Everything the
// classifier reads is passed in, so it never touches the browser itself and
// stays testable.

export type DeviceClass = 'phone' | 'tablet' | 'desktop' | 'tv';

/** What the classifier needs to know about the device. */
export interface DeviceSignals {
  userAgent: string;
  /** Short side of the screen in CSS pixels, whichever way it is turned. */
  screenShortSide: number;
  maxTouchPoints: number;
  /** `(pointer: coarse)`: the primary pointer is a finger, not a mouse or trackpad. */
  coarsePointer: boolean;
}

/** A touch screen smaller than this on its short side is a phone, not a tablet. */
const PHONE_MAX_SHORT_SIDE = 600;
/** No precise pointer, no touch and a screen at least this large: a television set. */
const TV_MIN_SHORT_SIDE = 720;

// Set-top boxes and consoles name themselves in the user agent. This covers
// the tokens the player's own `IS_TV` check knows plus the consoles, sticks
// and older vendors it does not.
const TV_USER_AGENT =
  /Smart ?-?TV|Apple ?TV|Google ?TV|Android ?TV|HbbTV|NetCast|NetTV|VIERA|BRAVIA|SonyDTV|CrKey|Chromecast|Roku|AFT[A-Z]{1,3}|PlayStation|Xbox|Nintendo|Netgear|DuneHD/i;

export function detectDeviceClass(signals: DeviceSignals): DeviceClass {
  const { userAgent, screenShortSide, maxTouchPoints } = signals;
  if (TV_USER_AGENT.test(userAgent)) return 'tv';

  const touch = maxTouchPoints > 0;
  const bigScreen = screenShortSide >= PHONE_MAX_SHORT_SIDE;

  // iPadOS answers with a Mac's user agent, but a Mac has no multi-touch
  // screen. The screen size then tells an iPad from an iPhone that asked for
  // the desktop site, which drops its phone tokens the same way.
  if (/Macintosh/.test(userAgent) && maxTouchPoints > 1) {
    return bigScreen ? 'tablet' : 'phone';
  }
  // Android says "Mobile" for phones and nothing for tablets. The screen
  // settles it either way, since older tablets kept the "Mobile" token.
  if (/Android/.test(userAgent)) {
    return bigScreen || !/Mobile/.test(userAgent) ? 'tablet' : 'phone';
  }
  if (/iPad/.test(userAgent)) return 'tablet';
  // A touch screen too small to be a tablet is a phone, whatever the user
  // agent claims (browsers offering "desktop site" drop the phone tokens).
  // Windows is left alone: its touch laptops are desktops.
  if (touch && !bigScreen && !/Windows/.test(userAgent)) return 'phone';
  if (
    /iPhone|iPod|IEMobile|Windows Phone|BlackBerry|Opera (?:Mini|Mobi)|Mobile/.test(
      userAgent,
    )
  ) {
    return 'phone';
  }
  // A set-top box or TV that kept a plain user agent still gives itself away:
  // it is driven by a remote, so it has neither a precise pointer nor touch.
  if (!touch && signals.coarsePointer && screenShortSide >= TV_MIN_SHORT_SIDE)
    return 'tv';
  return 'desktop';
}

/** Reads the signals from the running browser; yields an empty set where there is none (tests, prerender). */
export function readDeviceSignals(): DeviceSignals {
  if (typeof navigator === 'undefined') {
    return {
      userAgent: '',
      screenShortSide: 0,
      maxTouchPoints: 0,
      coarsePointer: false,
    };
  }
  const screen = typeof window !== 'undefined' ? window.screen : undefined;
  const width = Number(screen?.width) || 0;
  const height = Number(screen?.height) || 0;
  return {
    userAgent: navigator.userAgent || '',
    screenShortSide: Math.min(width, height),
    maxTouchPoints: Number(navigator.maxTouchPoints) || 0,
    coarsePointer:
      typeof window !== 'undefined' &&
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(pointer: coarse)').matches,
  };
}
