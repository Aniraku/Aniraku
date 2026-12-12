// Hover frame preview for the seek bar — the scrubbing thumbnail above the
// timeline, YouTube-style.
//
// The thumbnail comes from a FrameSource. Normally the storyboard
// (lib/frameStoryboard), which holds one keyframe per segment of the stream;
// for streams it can't read, a hidden second video that seeks instead. Either
// way this controller owns the rules that make the preview feel instant:
//
//   - a thumbnail that's already cached paints on the pointer event itself;
//   - the position under the pointer always loads first, and a load only
//     starts once the pointer has slowed, so a fast sweep costs one request;
//   - while a frame loads, the previous one stays up — but only briefly, so a
//     slow network shows the time alone rather than a frame from elsewhere;
//   - nothing that completes late can outlive the hover that asked for it.

import { createWebCodecsKeyframeDecoder } from '../../../lib/keyframeDecoder';
import {
  loadStoryboard,
  type FrameStoryboard,
  type RangeRead,
} from '../../../lib/frameStoryboard';

type Drawable = ImageBitmap | HTMLVideoElement;

interface PaintedFrame {
  drawable: Drawable;
  /** Identity of the thumbnail: its segment, or for the seek fallback its second. */
  key: number;
}

interface FrameSource {
  /** Resolves false once the source knows it will never produce frames. */
  readonly ready: Promise<boolean>;
  /** The thumbnail for `time`, if it is already loaded. */
  peek(time: number): Drawable | null;
  /** Identity of the thumbnail `time` maps to. */
  keyAt(time: number): number;
  /** Loads that thumbnail; resolves null when it failed or was superseded. */
  load(time: number): Promise<PaintedFrame | null>;
  /**
   * Warms the thumbnails around `time` — `radius` on each side, the side the
   * pointer is moving toward (`direction`, -1 / 0 / 1) first.
   */
  prefetch(time: number, direction: number, radius: number): void;
  dispose(): void;
}

/** The frame's box in CSS pixels, matching the reference player's sprite size. */
const FRAME_CSS_WIDTH = 160;
const FRAME_CSS_HEIGHT = 90;

/** Device pixels the frame is stored at: sharp on dense displays, never past 2×. */
export function hoverFrameSize(): { width: number; height: number } {
  const scale = Math.min(2, Math.max(1, window.devicePixelRatio || 1));
  return {
    width: Math.round(FRAME_CSS_WIDTH * scale),
    height: Math.round(FRAME_CSS_HEIGHT * scale),
  };
}

/** A cached frame paints on the pointer event; a load waits for the pointer to slow. */
const COMMIT_DELAY_MS = 40;
/**
 * How long a frame for another position may stand in for the one being
 * loaded. Past it, the old frame makes way for a placeholder — a slow network
 * then shows that a frame is coming instead of a picture from elsewhere.
 */
const WAIT_HINT_MS = 250;
/** Thumbnails kept warm on each side of the pointer while it moves. */
const PREFETCH_RADIUS = 2;
/** A pointer resting on the bar keeps widening its warm window by this much… */
const EXPAND_STEP = 3;
/** …at this pace… */
const EXPAND_DELAY_MS = 500;
/** …up to here, so scrubbing out from a landing point doesn't wait. */
const MAX_PREFETCH_RADIUS = 12;
/** While the pointer is over the player, the playhead's neighbourhood is re-checked this often. */
const PLAYHEAD_WARM_INTERVAL_MS = 1200;

const seekKey = (time: number) => Math.round(time);

function storyboardSource(storyboard: FrameStoryboard): FrameSource {
  return {
    ready: Promise.resolve(true),

    peek(time) {
      return storyboard.peek(storyboard.indexAt(time));
    },

    keyAt: (time) => storyboard.indexAt(time),

    async load(time) {
      const index = storyboard.indexAt(time);
      if (index < 0) return null;
      const bitmap = await storyboard.request(index);
      return bitmap ? { drawable: bitmap, key: index } : null;
    },

    prefetch(time, direction, radius) {
      const center = storyboard.indexAt(time);
      if (center < 0) return;
      const offsets = [0];
      for (let step = 1; step <= radius; step += 1) offsets.push(step, -step);
      const indices = offsets
        .map((offset) => center + (direction < 0 ? -offset : offset))
        .filter((index) => index >= 0 && index < storyboard.segmentCount);
      storyboard.retain(indices);
      storyboard.prefetch(indices);
    },

    dispose() {
      storyboard.dispose();
    },
  };
}

export interface SeekFrameSourceOptions {
  /** The playing video; the fallback warms its position. */
  video: HTMLVideoElement;
  /** Player root the hidden video is mounted in. */
  root: Element;
  src: string;
  isHls: boolean;
  hlsLoader: Promise<unknown> | null;
  buildUrl: (url: string) => string;
}

/** Space seeks out, but never drop the last hovered position. */
const SEEK_SPACING_MS = 120;
/** A seek into unbuffered territory loads a whole fragment first — the first one especially. */
const SEEK_TIMEOUT_MS = 8000;

/**
 * Fallback source: a hidden second video that seeks to the hovered time and
 * hands its frame to the canvas. Every new position costs a seek through a
 * second stream, so it is only used where the storyboard can't run (no
 * WebCodecs, or a stream that proves undecodable).
 */
export function createSeekFrameSource(
  options: SeekFrameSourceOptions,
): FrameSource {
  const { video, root, src, isHls, hlsLoader, buildUrl } = options;
  const preview = document.createElement('video');
  preview.className = 'watch-hover-preview-video';
  preview.muted = true;
  preview.playsInline = true;
  // Some data buffered up front so the first hover paints without a round trip.
  preview.preload = 'auto';
  preview.setAttribute('aria-hidden', 'true');
  preview.setAttribute('disablepictureinpicture', 'true');
  root.appendChild(preview);

  let hlsInstance: {
    destroy: () => void;
    startLoad: (time?: number) => void;
  } | null = null;
  let hlsStarted = false;
  let pendingSeekTime: number | null = null;
  let waiter: {
    resolve: (frame: PaintedFrame | null) => void;
    timer: number;
  } | null = null;
  let lastSeekAt = -Infinity;
  let queuedSeekTime = 0;
  let seekTimer: number | null = null;

  const resolveWaiter = (frame: PaintedFrame | null) => {
    if (!waiter) return;
    const current = waiter;
    waiter = null;
    window.clearTimeout(current.timer);
    current.resolve(frame);
  };

  // `seeked` can arrive while the frame at the new position is still being
  // decoded; the later readiness events are what guarantee a paintable frame.
  const FRAME_READY_EVENTS = ['seeked', 'loadeddata', 'canplay'];
  const onFrameReady = () => {
    if (preview.readyState < 2 || !preview.videoWidth) return;
    resolveWaiter({ drawable: preview, key: seekKey(preview.currentTime) });
  };
  FRAME_READY_EVENTS.forEach((event) =>
    preview.addEventListener(event, onFrameReady),
  );

  const applySeek = (time: number) => {
    lastSeekAt = performance.now();
    seekTimer = null;
    try {
      if (hlsInstance) {
        if (!hlsStarted) {
          hlsStarted = true;
          hlsInstance.startLoad(time);
        }
        preview.currentTime = time;
      } else if (isHls) {
        // Engine still loading — remembered and replayed the moment it exists.
        pendingSeekTime = time;
      } else {
        preview.currentTime = time;
      }
    } catch {
      // Metadata not ready yet — the next move reapplies.
    }
  };

  if (isHls && hlsLoader) {
    void hlsLoader.then((mod) => {
      // The prewarm promise resolves to the hls.js CLASS itself
      // (import('hls.js').then(m => m.default ?? null)) — but cover the
      // raw-module shape too, or the constructor lookup stays undefined.
      const HlsModule = mod as {
        default?: unknown;
        isSupported?: () => boolean;
      };
      const HlsCtor = (HlsModule.default ?? mod ?? null) as
        | (new (config: Record<string, unknown>) => {
            destroy: () => void;
            startLoad: (t?: number) => void;
            loadSource: (u: string) => void;
            attachMedia: (v: HTMLMediaElement) => void;
          })
        | null;
      if (!HlsCtor || (HlsModule.isSupported && !HlsModule.isSupported()))
        return;
      const hls = new HlsCtor({
        autoStartLoad: false,
        // Lowest rendition: a 160×90 canvas needs nothing more, and small
        // fragments are the difference between a snappy and a sluggish seek.
        startFragPrefetch: true,
        startLevel: 0,
        maxBufferLength: 12,
        maxMaxBufferLength: 16,
        backBufferLength: 8,
      });
      // ABR would climb back to HD after the start level.
      (hls as unknown as { autoLevelCapping: number }).autoLevelCapping = 0;
      hls.loadSource(buildUrl(src));
      hls.attachMedia(preview);
      hlsInstance = hls;
      hlsStarted = true;
      // A seek requested before the engine existed, else the playhead: the
      // position a hover is most likely to start from.
      const seedTime =
        pendingSeekTime ?? Math.max(0, Number(video.currentTime) || 0);
      pendingSeekTime = null;
      hls.startLoad(seedTime);
      try {
        preview.currentTime = seedTime;
      } catch {
        // Metadata not ready yet — the next move reapplies.
      }
    });
  } else {
    preview.src = src;
  }

  return {
    ready: Promise.resolve(true),
    peek: () => null,
    keyAt: seekKey,

    load(time) {
      return new Promise((resolve) => {
        // The pointer moved on: the earlier request is superseded.
        resolveWaiter(null);
        waiter = {
          resolve,
          timer: window.setTimeout(() => resolveWaiter(null), SEEK_TIMEOUT_MS),
        };
        const sinceLastSeek = performance.now() - lastSeekAt;
        if (sinceLastSeek >= SEEK_SPACING_MS) {
          applySeek(time);
          return;
        }
        queuedSeekTime = time;
        if (seekTimer !== null) window.clearTimeout(seekTimer);
        seekTimer = window.setTimeout(
          () => applySeek(queuedSeekTime),
          SEEK_SPACING_MS - sinceLastSeek,
        );
      });
    },

    prefetch() {
      // Seeking has nothing to warm that playback hasn't.
    },

    dispose() {
      resolveWaiter(null);
      if (seekTimer !== null) window.clearTimeout(seekTimer);
      FRAME_READY_EVENTS.forEach((event) =>
        preview.removeEventListener(event, onFrameReady),
      );
      hlsInstance?.destroy();
      preview.remove();
    },
  };
}

// ── Network glue ────────────────────────────────────────────────────────────

/** `bytes 0-65535/512112` → 512112; `*` (range not satisfiable) → null. */
function contentRangeTotal(header: string | null): number | null {
  const total = header?.match(/\/(\d+)$/)?.[1];
  return total ? Number(total) : null;
}

function headerLength(header: string | null): number | null {
  if (header === null) return null;
  const length = Number(header);
  return Number.isFinite(length) && length > 0 ? length : null;
}

/** Reads at most `limit` bytes from a response body, then stops the download. */
async function readUpTo(
  response: Response,
  limit: number,
): Promise<Uint8Array> {
  const reader = response.body?.getReader();
  if (!reader) {
    return new Uint8Array(await response.arrayBuffer()).subarray(0, limit);
  }
  const parts: Uint8Array[] = [];
  let received = 0;
  try {
    while (received < limit) {
      const { done, value } = await reader.read();
      if (done || !value) break;
      parts.push(value);
      received += value.byteLength;
    }
  } finally {
    void reader.cancel().catch(() => {});
  }
  const bytes = new Uint8Array(Math.min(limit, received));
  let offset = 0;
  for (const part of parts) {
    bytes.set(part.subarray(0, Math.max(0, bytes.length - offset)), offset);
    offset += part.byteLength;
  }
  return bytes;
}

/**
 * A `bytes=start-end` read against the media proxy, which honours Range
 * end-to-end. An origin that ignores the header still works: the body is cut
 * to the window and the download cancelled.
 */
export async function readMediaRange(
  url: string,
  start: number,
  end: number | null,
  signal: AbortSignal,
): Promise<RangeRead> {
  const response = await fetch(url, {
    headers: { Range: `bytes=${start}-${end ?? ''}` },
    signal,
    cache: 'default',
  });
  if (!response.ok) throw new Error(`segment read ${response.status}`);
  const limit = end === null ? null : end - start + 1;
  const total =
    contentRangeTotal(response.headers.get('content-range')) ??
    headerLength(response.headers.get('content-length'));
  if (response.status === 206 || limit === null) {
    const bytes = new Uint8Array(await response.arrayBuffer());
    return { bytes: limit === null ? bytes : bytes.subarray(0, limit), total };
  }
  const bytes = await readUpTo(response, limit);
  return { bytes, total };
}

async function fetchPlaylist(url: string): Promise<string> {
  const response = await fetch(url, { cache: 'default' });
  if (!response.ok) throw new Error(`playlist ${response.status}`);
  return response.text();
}

/**
 * The storyboard for the stream playing from `src`: every segment's first
 * keyframe, decoded on demand. HLS only — and null, with nothing left
 * running, wherever the browser has no WebCodecs decoder to run it.
 */
export function createHoverStoryboard(
  src: string,
  isHls: boolean,
  buildUrl: (url: string) => string,
  onBroken: () => void,
): Promise<FrameStoryboard | null> {
  const decoder = isHls ? createWebCodecsKeyframeDecoder() : null;
  if (!decoder) return Promise.resolve(null);
  return loadStoryboard(buildUrl(src), {
    decoder,
    onBroken,
    thumbnailSize: hoverFrameSize(),
    fetchText: fetchPlaylist,
    fetchRange: readMediaRange,
  }).catch(() => null);
}

// ── Controller ──────────────────────────────────────────────────────────────

export interface HoverFramePreviewOptions {
  video: HTMLVideoElement;
  /** Seek-bar hit area; the frame follows the pointer over it. */
  control: Element;
  playerRoot: Element;
  /** Element inside the timeline tooltip that the frame canvas mounts into. */
  frameSlot: HTMLElement;
  /** Builds the keyframe storyboard for the stream; null when it can't serve one. */
  createStoryboard?: (hooks: {
    onBroken: () => void;
  }) => Promise<FrameStoryboard | null>;
  /** Fallback for streams without a storyboard: a hidden video that seeks. */
  createFallback?: () => FrameSource | null;
  /** Called whenever the frame box appears or disappears (the tooltip re-seats). */
  onFrameToggled?: () => void;
}

/** Widening the warm window costs data; nobody on a constrained link pays for it. */
const expansionAllowed = (): boolean => {
  const connection = (
    navigator as Navigator & {
      connection?: { saveData?: boolean; effectiveType?: string };
    }
  ).connection;
  return (
    !connection?.saveData &&
    !/^(slow-2g|2g)$/.test(connection?.effectiveType ?? '')
  );
};

/**
 * Wires the hover frame to the seek bar. Returns the cleanup, called from the
 * player teardown alongside the other progress-bar layers.
 */
export function createHoverFramePreview(
  options: HoverFramePreviewOptions,
): () => void {
  const { video, control, playerRoot, frameSlot } = options;
  // Touch scrubbing never builds a preview: mobile bandwidth and memory
  // stay untouched.
  if (
    typeof window.matchMedia !== 'function' ||
    !window.matchMedia('(hover: hover) and (pointer: fine)').matches
  ) {
    return () => {};
  }

  const canvas = document.createElement('canvas');
  const size = hoverFrameSize();
  canvas.width = size.width;
  canvas.height = size.height;
  canvas.setAttribute('aria-hidden', 'true');
  const context = canvas.getContext('2d');
  frameSlot.appendChild(canvas);

  let source: FrameSource | null = null;
  let disposed = false;
  let pointerActive = false;
  let pointerTime = 0;
  let wantedKey: number | null = null;
  let paintedKey: number | null = null;
  let lastCommitKey: number | null = null;
  let direction = 0;
  let radius = PREFETCH_RADIUS;
  let commitTimer: number | null = null;
  let hintTimer: number | null = null;
  let expandTimer: number | null = null;
  let shown = false;
  const mayExpand = expansionAllowed();

  const chromeVisible = () => playerRoot.classList.contains('art-control-show');

  /**
   * `frame`: a picture for the position under the pointer. `pending`: no
   * picture yet, a placeholder holds its place. `empty`: no box at all.
   */
  const present = (state: 'frame' | 'pending' | 'empty') => {
    frameSlot.classList.toggle('is-visible', state === 'frame');
    frameSlot.classList.toggle('is-pending', state === 'pending');
    // Frame and placeholder share one box, so only appearing/disappearing
    // changes the tooltip's height.
    const nextShown = state !== 'empty';
    if (nextShown !== shown) {
      shown = nextShown;
      options.onFrameToggled?.();
    }
  };

  const paint = (frame: PaintedFrame) => {
    if (!context) return;
    const { drawable } = frame;
    const isVideo = 'videoWidth' in drawable;
    const width = isVideo ? drawable.videoWidth : drawable.width;
    const height = isVideo ? drawable.videoHeight : drawable.height;
    if (!width || !height || (isVideo && drawable.readyState < 2)) return;
    // Centre-crop the frame to the canvas box (cover), like a thumbnail sprite.
    const boxRatio = canvas.width / canvas.height;
    const ratio = width / height;
    let sx = 0;
    let sy = 0;
    let sw = width;
    let sh = height;
    if (ratio > boxRatio) {
      sw = height * boxRatio;
      sx = (width - sw) / 2;
    } else {
      sh = width / boxRatio;
      sy = (height - sh) / 2;
    }
    context.drawImage(
      drawable,
      sx,
      sy,
      sw,
      sh,
      0,
      0,
      canvas.width,
      canvas.height,
    );
    paintedKey = frame.key;
    if (frame.key === wantedKey && hintTimer !== null) {
      window.clearTimeout(hintTimer);
      hintTimer = null;
    }
    present('frame');
  };

  const armHint = () => {
    if (hintTimer !== null || paintedKey === wantedKey) return;
    hintTimer = window.setTimeout(() => {
      hintTimer = null;
      if (disposed || !pointerActive || paintedKey === wantedKey) return;
      // The frame for this position is taking too long: whatever is on the
      // canvas belongs somewhere else on the timeline.
      paintedKey = null;
      present('pending');
    }, WAIT_HINT_MS);
  };

  /** A pointer resting on the bar widens its warm window step by step. */
  const armExpand = () => {
    if (expandTimer !== null) window.clearTimeout(expandTimer);
    if (!mayExpand) return;
    expandTimer = window.setTimeout(() => {
      expandTimer = null;
      if (
        disposed ||
        !pointerActive ||
        !source ||
        radius >= MAX_PREFETCH_RADIUS
      )
        return;
      radius = Math.min(MAX_PREFETCH_RADIUS, radius + EXPAND_STEP);
      source.prefetch(pointerTime, direction, radius);
      armExpand();
    }, EXPAND_DELAY_MS);
  };

  const commit = () => {
    commitTimer = null;
    if (disposed || !pointerActive || !source) return;
    const time = pointerTime;
    const key = source.keyAt(time);
    if (lastCommitKey !== null && key !== lastCommitKey) {
      direction = Math.sign(key - lastCommitKey);
    }
    lastCommitKey = key;
    source.prefetch(time, direction, radius);
    armExpand();
    // Already on screen through the cached path — nothing to load.
    if (source.peek(time)) return;
    void source.load(time).then((frame) => {
      // Late frames are fine while the pointer is still on the bar — the
      // hint timer decides whether they get to stay — never after it left.
      if (disposed || !pointerActive) return;
      if (frame) {
        paint(frame);
      } else if (paintedKey === null) {
        // Nothing can be shown for this position: drop the placeholder too.
        present('empty');
      }
    });
  };

  const onPointerMove = (event: Event) => {
    const pointer = event as PointerEvent;
    if (pointer.pointerType === 'touch') return;
    const duration = Number(video.duration);
    const rect = control.getBoundingClientRect();
    if (!(duration > 0) || !rect.width) return;
    const ratio = Math.min(
      1,
      Math.max(0, (pointer.clientX - rect.left) / rect.width),
    );
    const wasActive = pointerActive;
    pointerActive = true;
    pointerTime = ratio * duration;
    if (!source) return;
    const key = source.keyAt(pointerTime);
    // A new position starts from the narrow window; only resting widens it.
    if (key !== wantedKey) radius = PREFETCH_RADIUS;
    wantedKey = key;
    // The fast path: a cached thumbnail paints right here, inside the event.
    // (Enter and move both land here for the same position — paint it once.)
    if (paintedKey !== key && source.peek(pointerTime)) {
      paint({ drawable: source.peek(pointerTime) as Drawable, key });
    }
    armHint();
    // First contact loads at once; while the pointer keeps moving, commits
    // are spaced out so a fast sweep costs a single request.
    if (!wasActive) commit();
    else if (commitTimer === null) {
      commitTimer = window.setTimeout(commit, COMMIT_DELAY_MS);
    }
  };

  const onPointerLeave = () => {
    pointerActive = false;
    wantedKey = null;
    lastCommitKey = null;
    for (const timer of [commitTimer, hintTimer, expandTimer]) {
      if (timer !== null) window.clearTimeout(timer);
    }
    commitTimer = null;
    hintTimer = null;
    expandTimer = null;
    // Forget the canvas so the next hover never opens on an unrelated frame.
    paintedKey = null;
    present('empty');
  };

  const adopt = (next: FrameSource | null) => {
    source?.dispose();
    source = next;
    paintedKey = null;
    present('empty');
    if (!next) return;
    void next.ready.then((usable) => {
      if (disposed || source !== next) return;
      if (!usable) {
        adopt(options.createFallback?.() ?? null);
        return;
      }
      if (pointerActive) {
        wantedKey = next.keyAt(pointerTime);
        armHint();
        commit();
      } else {
        // Warm the neighbourhood of the playhead: the first hover usually
        // lands close to it, and should not wait.
        next.prefetch(video.currentTime, 0, PREFETCH_RADIUS);
      }
    });
  };

  // Thumbnails around the playhead are the ones a hover starts from. The
  // playhead moves on its own (the resume position after startup, every seek,
  // then playback), so the neighbourhood is re-checked whenever it can have
  // moved: on those events, and while the pointer is over the player — the
  // moment before someone reaches for the bar.
  let lastPlayheadWarmAt = -Infinity;
  const warmPlayhead = () => {
    if (disposed || pointerActive || !source) return;
    lastPlayheadWarmAt = performance.now();
    source.prefetch(video.currentTime, 0, PREFETCH_RADIUS);
  };
  const onPlayerPointerMove = (event: Event) => {
    if ((event as PointerEvent).pointerType === 'touch') return;
    if (performance.now() - lastPlayheadWarmAt < PLAYHEAD_WARM_INTERVAL_MS)
      return;
    warmPlayhead();
  };

  control.addEventListener('pointerenter', onPointerMove);
  control.addEventListener('pointermove', onPointerMove);
  control.addEventListener('pointerleave', onPointerLeave);
  video.addEventListener('seeked', warmPlayhead);
  video.addEventListener('playing', warmPlayhead);
  playerRoot.addEventListener('pointermove', onPlayerPointerMove);
  // The auto-hidden chrome (idle) fades the whole bottom bar out — never
  // leave a frame hanging over it.
  const chromeObserver = new MutationObserver(() => {
    if (chromeVisible() || !pointerActive) return;
    paintedKey = null;
    present('empty');
  });
  chromeObserver.observe(playerRoot, {
    attributes: true,
    attributeFilter: ['class'],
  });

  if (options.createStoryboard) {
    void options
      .createStoryboard({
        // The stream proved undecodable: hand over to the seek fallback.
        onBroken: () => {
          if (!disposed) adopt(options.createFallback?.() ?? null);
        },
      })
      .then(
        (storyboard) => {
          if (disposed) {
            storyboard?.dispose();
            return;
          }
          adopt(
            storyboard
              ? storyboardSource(storyboard)
              : (options.createFallback?.() ?? null),
          );
        },
        () => {
          if (!disposed) adopt(options.createFallback?.() ?? null);
        },
      );
  } else {
    adopt(options.createFallback?.() ?? null);
  }

  return () => {
    disposed = true;
    control.removeEventListener('pointerenter', onPointerMove);
    control.removeEventListener('pointermove', onPointerMove);
    control.removeEventListener('pointerleave', onPointerLeave);
    video.removeEventListener('seeked', warmPlayhead);
    video.removeEventListener('playing', warmPlayhead);
    playerRoot.removeEventListener('pointermove', onPlayerPointerMove);
    chromeObserver.disconnect();
    onPointerLeave();
    source?.dispose();
    source = null;
    canvas.remove();
  };
}
