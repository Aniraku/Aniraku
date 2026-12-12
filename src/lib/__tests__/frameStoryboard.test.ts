import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  loadStoryboard,
  type RangeRead,
  type StoryboardDeps,
} from '../frameStoryboard';
import type { KeyframeDecoder } from '../keyframeDecoder';

// The storyboard runs against the same synthetic streams as hlsKeyframe.test.ts
// (see there for the ffmpeg commands), served from an in-memory origin that
// honours Range requests the way the real proxy does.
const KIB = 1024;
const FIRST_READ = 64 * KIB;
const fixtures = join(dirname(fileURLToPath(import.meta.url)), 'fixtures');
const fixture = (name: string) =>
  new Uint8Array(readFileSync(join(fixtures, name)));

const TS_360P = fixture('storyboard-360p.mpegts');
const TS_720P_BIG_GOP = fixture('storyboard-720p-big-gop.mpegts');
const ORIGIN = 'https://cdn.example';
const MASTER = [
  '#EXTM3U',
  '#EXT-X-STREAM-INF:BANDWIDTH=9000000,RESOLUTION=1920x1080,CODECS="avc1.640032"',
  '1080p.m3u8',
  '#EXT-X-STREAM-INF:BANDWIDTH=700000,RESOLUTION=640x360,CODECS="avc1.64001e"',
  '360p.m3u8',
].join('\n');
const mediaPlaylist = (uris: string[], duration = 6) =>
  [
    '#EXTM3U',
    ...uris.map((uri) => `#EXTINF:${duration},\n${uri}`),
    '#EXT-X-ENDLIST',
  ].join('\n');

class FakeBitmap {
  width = 320;
  height = 180;
  closed = false;
  close() {
    this.closed = true;
  }
}

interface PendingRead {
  url: string;
  start: number;
  end: number | null;
  signal: AbortSignal;
  resolve: (read: RangeRead) => void;
  reject: (error: unknown) => void;
}

interface Harness {
  files: Map<string, Uint8Array>;
  texts: Map<string, string>;
  reads: Array<{ url: string; start: number; end: number | null }>;
  /** Ranged reads that were started but not answered yet. */
  pending: PendingRead[];
  decoder: KeyframeDecoder & { disposed: boolean };
  bitmaps: FakeBitmap[];
  broken: () => void;
}

function createHarness(): Harness {
  const harness: Harness = {
    files: new Map(),
    texts: new Map(),
    reads: [],
    pending: [],
    broken: vi.fn(),
    bitmaps: [],
    // A bitmap per decode; the fake decoder never says no.
    decoder: {
      disposed: false,
      decode: vi.fn(async () => {
        const bitmap = new FakeBitmap();
        harness.bitmaps.push(bitmap);
        return bitmap;
      }),
      dispose() {
        this.disposed = true;
      },
    },
  };
  return harness;
}

function depsFor(
  harness: Harness,
  overrides: Partial<StoryboardDeps> = {},
): StoryboardDeps {
  return {
    thumbnailSize: { width: 320, height: 180 },
    decoder: harness.decoder,
    onBroken: harness.broken,
    fetchText: async (url) => {
      const text = harness.texts.get(url);
      if (text === undefined) throw new Error(`no text for ${url}`);
      return text;
    },
    fetchRange: (url, start, end, signal) =>
      new Promise<RangeRead>((resolve, reject) => {
        harness.reads.push({ url, start, end });
        harness.pending.push({ url, start, end, signal, resolve, reject });
      }),
    ...overrides,
  };
}

/** Answers every pending read with the bytes a Range-honouring origin would send. */
function flushReads(harness: Harness) {
  const reads = harness.pending;
  harness.pending = [];
  for (const read of reads) {
    const file = harness.files.get(read.url);
    if (!file) {
      read.reject(new Error(`404 for ${read.url}`));
      continue;
    }
    if (read.signal.aborted) {
      read.reject(new DOMException('aborted', 'AbortError'));
      continue;
    }
    const last = Math.min(file.length - 1, read.end ?? file.length - 1);
    read.resolve({
      bytes: file.subarray(read.start, last + 1),
      total: file.length,
    });
  }
}

async function load(harness: Harness, overrides: Partial<StoryboardDeps> = {}) {
  const storyboard = await loadStoryboard(
    `${ORIGIN}/master.m3u8`,
    depsFor(harness, overrides),
  );
  if (!storyboard) throw new Error('expected a storyboard');
  return storyboard;
}

/** Lets the engine run everything it has queued up to its next read or answer. */
function settle() {
  return vi.advanceTimersByTimeAsync(0);
}

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

describe('loadStoryboard', () => {
  it('reads the cheapest rendition and lays its segments out', async () => {
    const harness = createHarness();
    harness.texts.set(`${ORIGIN}/master.m3u8`, MASTER);
    harness.texts.set(
      `${ORIGIN}/360p.m3u8`,
      mediaPlaylist(['seg-0.ts', 'seg-1.ts', 'seg-2.ts'], 5),
    );
    harness.texts.set(`${ORIGIN}/1080p.m3u8`, mediaPlaylist(['hd-0.ts']));

    const storyboard = await load(harness);
    expect(storyboard.segmentCount).toBe(3);
    expect(storyboard.interval).toBe(5);
    expect(storyboard.indexAt(0)).toBe(0);
    expect(storyboard.indexAt(5)).toBe(1);
    expect(storyboard.indexAt(10.5)).toBe(2);
    expect(storyboard.indexAt(-3)).toBe(-1);
    expect(storyboard.peek(0)).toBeNull();
    storyboard.dispose();
  });

  it('accepts a bare media playlist as the source', async () => {
    const harness = createHarness();
    harness.texts.set(`${ORIGIN}/media.m3u8`, mediaPlaylist(['seg-0.ts']));
    const storyboard = await loadStoryboard(
      `${ORIGIN}/media.m3u8`,
      depsFor(harness),
    );
    expect(storyboard?.segmentCount).toBe(1);
    storyboard?.dispose();
  });

  it('refuses streams it cannot cut into keyframes', async () => {
    const harness = createHarness();
    harness.texts.set(`${ORIGIN}/master.m3u8`, MASTER);
    harness.texts.set(
      `${ORIGIN}/360p.m3u8`,
      '#EXTM3U\n#EXT-X-KEY:METHOD=AES-128,URI="key.bin"\n#EXTINF:6,\nseg-0.ts',
    );
    expect(
      await loadStoryboard(`${ORIGIN}/master.m3u8`, depsFor(harness)),
    ).toBeNull();

    harness.texts.set(`${ORIGIN}/360p.m3u8`, '<html>upstream timeout</html>');
    expect(
      await loadStoryboard(`${ORIGIN}/master.m3u8`, depsFor(harness)),
    ).toBeNull();
  });

  it('gives up when the init segment cannot be read', async () => {
    const harness = createHarness();
    harness.texts.set(
      `${ORIGIN}/media.m3u8`,
      '#EXTM3U\n#EXT-X-MAP:URI="init.mp4"\n#EXTINF:6,\nseg-0.m4s',
    );
    const opening = loadStoryboard(`${ORIGIN}/media.m3u8`, depsFor(harness));
    await settle();
    flushReads(harness);
    expect(await opening).toBeNull();
  });
});

describe('request', () => {
  it('reads one chunk for a small keyframe and caches the result', async () => {
    const harness = createHarness();
    harness.texts.set(`${ORIGIN}/master.m3u8`, MASTER);
    harness.texts.set(`${ORIGIN}/360p.m3u8`, mediaPlaylist(['seg-0.ts']));
    harness.files.set(`${ORIGIN}/seg-0.ts`, TS_360P);
    const storyboard = await load(harness);

    const first = storyboard.request(0);
    await settle();
    expect(harness.reads).toEqual([
      { url: `${ORIGIN}/seg-0.ts`, start: 0, end: FIRST_READ - 1 },
    ]);
    flushReads(harness);
    const bitmap = await first;
    expect(bitmap?.width).toBe(320);
    expect(storyboard.peek(0)).toBe(bitmap);

    // A cached thumbnail is free, and the request never touches the network.
    expect(await storyboard.request(0)).toBe(bitmap);
    expect(harness.reads).toHaveLength(1);

    storyboard.dispose();
  });

  it('keeps reading until a keyframe larger than one chunk is complete', async () => {
    const harness = createHarness();
    harness.texts.set(`${ORIGIN}/master.m3u8`, MASTER);
    harness.texts.set(`${ORIGIN}/360p.m3u8`, mediaPlaylist(['seg-0.ts']));
    harness.files.set(`${ORIGIN}/seg-0.ts`, TS_720P_BIG_GOP);
    const storyboard = await load(harness);

    const opening = storyboard.request(0);
    await settle();
    expect(harness.reads[0]).toMatchObject({ start: 0, end: FIRST_READ - 1 });
    flushReads(harness);
    await settle();
    // The next read picks up exactly where the first one stopped.
    expect(harness.reads[1]).toMatchObject({
      start: FIRST_READ,
      end: 3 * FIRST_READ - 1,
    });
    flushReads(harness);

    expect(await opening).not.toBeNull();
    expect(harness.reads).toHaveLength(2);
    storyboard.dispose();
  });

  it('resolves null instead of rejecting when a read fails, then retries later', async () => {
    const harness = createHarness();
    harness.texts.set(`${ORIGIN}/master.m3u8`, MASTER);
    harness.texts.set(`${ORIGIN}/360p.m3u8`, mediaPlaylist(['seg-0.ts']));
    harness.files.set(`${ORIGIN}/seg-0.ts`, TS_360P);
    const storyboard = await load(harness);

    const failing = storyboard.request(0);
    harness.pending[0].reject(new Error('502 bad gateway'));
    harness.pending = [];
    expect(await failing).toBeNull();
    expect(harness.broken).not.toHaveBeenCalled();

    // A failed thumbnail isn't hammered, whether by the pointer or by prefetch.
    expect(await storyboard.request(0)).toBeNull();
    storyboard.prefetch([0]);
    expect(harness.reads).toHaveLength(1);

    await vi.advanceTimersByTimeAsync(5000);
    const retry = storyboard.request(0);
    expect(harness.reads).toHaveLength(2);
    flushReads(harness);
    expect(await retry).not.toBeNull();
    storyboard.dispose();
  });

  it('reports the stream broken after repeated decode failures', async () => {
    const harness = createHarness();
    harness.texts.set(`${ORIGIN}/master.m3u8`, MASTER);
    harness.texts.set(
      `${ORIGIN}/360p.m3u8`,
      mediaPlaylist(['seg-0.ts', 'seg-1.ts']),
    );
    harness.files.set(`${ORIGIN}/seg-0.ts`, new Uint8Array(4096).fill(0x5a));
    harness.files.set(`${ORIGIN}/seg-1.ts`, new Uint8Array(4096).fill(0x5a));
    const storyboard = await load(harness);

    for (const index of [0, 1]) {
      const opening = storyboard.request(index);
      await settle();
      flushReads(harness);
      expect(await opening).toBeNull();
    }
    expect(harness.broken).toHaveBeenCalledTimes(1);
    storyboard.dispose();
  });

  it('switches to the fallback decoder when one is injected', async () => {
    const harness = createHarness();
    harness.texts.set(`${ORIGIN}/master.m3u8`, MASTER);
    harness.texts.set(`${ORIGIN}/360p.m3u8`, mediaPlaylist(['seg-0.ts']));
    harness.files.set(`${ORIGIN}/seg-0.ts`, TS_360P);
    const noFrames = { decode: vi.fn(async () => null), dispose: vi.fn() };
    const storyboard = await load(harness, { decoder: noFrames });
    const opening = storyboard.request(0);
    await settle();
    flushReads(harness);
    expect(await opening).toBeNull();
    expect(noFrames.decode).toHaveBeenCalledTimes(1);
    storyboard.dispose();
  });
});

describe('prefetch', () => {
  function fiveSegmentHarness() {
    const harness = createHarness();
    harness.texts.set(`${ORIGIN}/master.m3u8`, MASTER);
    harness.texts.set(
      `${ORIGIN}/360p.m3u8`,
      mediaPlaylist([
        'seg-0.ts',
        'seg-1.ts',
        'seg-2.ts',
        'seg-3.ts',
        'seg-4.ts',
      ]),
    );
    for (let index = 0; index < 5; index += 1) {
      harness.files.set(`${ORIGIN}/seg-${index}.ts`, TS_360P);
    }
    return harness;
  }

  it('never runs more than three background reads at once', async () => {
    const harness = fiveSegmentHarness();
    const storyboard = await load(harness);

    storyboard.prefetch([0, 1, 2, 3, 4]);
    await settle();
    expect(harness.pending.map((read) => read.url.slice(-8))).toEqual([
      'seg-0.ts',
      'seg-1.ts',
      'seg-2.ts',
    ]);

    // A finishing read hands its slot to the next thumbnail in line.
    harness.pending.shift()!.resolve({ bytes: TS_360P, total: TS_360P.length });
    harness.pending.shift()!.resolve({ bytes: TS_360P, total: TS_360P.length });
    harness.pending.shift()!.resolve({ bytes: TS_360P, total: TS_360P.length });
    harness.pending = [];
    await settle();
    expect(harness.pending.map((read) => read.url.slice(-8))).toEqual([
      'seg-3.ts',
      'seg-4.ts',
    ]);

    storyboard.dispose();
  });

  it('lets the thumbnail under the pointer jump the queue', async () => {
    const harness = fiveSegmentHarness();
    const storyboard = await load(harness);

    storyboard.prefetch([0, 1, 2, 3, 4]);
    await settle();
    const urgent = storyboard.request(4);
    await settle();
    // Four in flight: three background plus the urgent one.
    expect(harness.pending.map((read) => read.url.slice(-8))).toEqual([
      'seg-0.ts',
      'seg-1.ts',
      'seg-2.ts',
      'seg-4.ts',
    ]);
    harness.pending = harness.pending.filter((read) =>
      read.url.endsWith('seg-4.ts'),
    );
    harness.pending[0].resolve({ bytes: TS_360P, total: TS_360P.length });
    harness.pending = [];
    expect(await urgent).not.toBeNull();
    expect(storyboard.peek(4)).not.toBeNull();
    expect(storyboard.peek(0)).toBeNull();
    storyboard.dispose();
  });

  it('cancels every read outside the retained window, however urgently it began', async () => {
    const harness = fiveSegmentHarness();
    const storyboard = await load(harness);

    storyboard.retain([0, 1, 2]);
    storyboard.prefetch([0, 1, 2, 3, 4]);
    // The pointer sits on segment 0, then jumps to segment 4 — which moves
    // the whole window, exactly as the controller does on a new position.
    const abandoned = storyboard.request(0);
    storyboard.retain([4]);
    storyboard.prefetch([4]);
    const landing = storyboard.request(4);

    const aborted = harness.pending.filter((read) => read.signal.aborted);
    expect(aborted.map((read) => read.url.slice(-8))).toEqual([
      'seg-0.ts',
      'seg-1.ts',
      'seg-2.ts',
    ]);

    // A real fetch rejects as soon as it is aborted; those slots go to segment 4.
    harness.pending = harness.pending.filter((read) => !aborted.includes(read));
    aborted.forEach((read) =>
      read.reject(new DOMException('aborted', 'AbortError')),
    );
    await settle();
    expect(harness.pending.map((read) => read.url.slice(-8))).toEqual([
      'seg-4.ts',
    ]);

    harness.pending[0].resolve({ bytes: TS_360P, total: TS_360P.length });
    harness.pending = [];
    expect(await abandoned).toBeNull();
    expect(await landing).not.toBeNull();
    expect(storyboard.peek(4)).not.toBeNull();
    expect(storyboard.peek(0)).toBeNull();
    storyboard.dispose();
  });

  it('drops queued thumbnails that fell out of the window', async () => {
    const harness = fiveSegmentHarness();
    const storyboard = await load(harness);

    storyboard.prefetch([0, 1, 2, 3, 4]);
    await settle();
    storyboard.retain([0]);
    harness.pending
      .splice(0)
      .forEach((read) =>
        read.resolve({ bytes: TS_360P, total: TS_360P.length }),
      );
    await settle();
    // Slots freed, but 3 and 4 are no longer wanted.
    expect(harness.pending).toHaveLength(0);
    expect(storyboard.peek(3)).toBeNull();
    storyboard.dispose();
  });
});

describe('cache', () => {
  it('evicts the oldest thumbnail that is not under the pointer', async () => {
    const harness = createHarness();
    harness.texts.set(`${ORIGIN}/master.m3u8`, MASTER);
    harness.texts.set(
      `${ORIGIN}/360p.m3u8`,
      mediaPlaylist(['seg-0.ts', 'seg-1.ts', 'seg-2.ts']),
    );
    for (let index = 0; index < 3; index += 1) {
      harness.files.set(`${ORIGIN}/seg-${index}.ts`, TS_360P);
    }
    // Room for exactly two 320x180 thumbnails.
    const storyboard = await load(harness, {
      maxCacheBytes: 2 * 320 * 180 * 4,
    });
    storyboard.retain([0]);

    for (const index of [0, 1, 2]) {
      const opening = storyboard.request(index);
      await settle();
      flushReads(harness);
      await opening;
    }
    // Segment 0 is pinned, so 1 is the one that goes.
    expect(storyboard.peek(0)).not.toBeNull();
    expect(storyboard.peek(1)).toBeNull();
    expect(storyboard.peek(2)).not.toBeNull();
    expect(harness.bitmaps.find((bitmap) => bitmap.closed)).toBe(
      harness.bitmaps[1],
    );
    storyboard.dispose();
  });

  it('closes every thumbnail and the decoder on dispose', async () => {
    const harness = createHarness();
    harness.texts.set(`${ORIGIN}/master.m3u8`, MASTER);
    harness.texts.set(`${ORIGIN}/360p.m3u8`, mediaPlaylist(['seg-0.ts']));
    harness.files.set(`${ORIGIN}/seg-0.ts`, TS_360P);
    const storyboard = await load(harness);

    const opening = storyboard.request(0);
    storyboard.dispose();
    expect(harness.pending[0].signal.aborted).toBe(true);
    // The read was already in the air and lands anyway: its thumbnail must be
    // closed, not leaked, and the caller gets nothing.
    harness.pending[0].resolve({ bytes: TS_360P, total: TS_360P.length });
    harness.pending = [];
    expect(await opening).toBeNull();
    expect(harness.bitmaps).toHaveLength(1);
    expect(harness.bitmaps[0].closed).toBe(true);
    expect(harness.decoder.disposed).toBe(true);
  });
});
