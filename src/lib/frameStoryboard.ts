// Hover storyboard — a thumbnail for every segment of an HLS stream, built in
// the browser from the stream itself.
//
// YouTube-style scrubbing previews run off storyboard sprites the video host
// renders ahead of time. These streams ship none, so the storyboard makes its
// own: one keyframe per segment, fetched as a small ranged read, decoded once
// and kept as a bitmap. Two rules shape everything below — a thumbnail is free
// to revisit, and the thumbnail under the pointer always outranks the ones
// being warmed around it.

import {
  parseMasterPlaylist,
  parseMediaPlaylist,
  pickStoryboardVariant,
  segmentIndexAt,
  type HlsMediaPlaylist,
  type HlsSegment,
} from './hlsPlaylist';
import { extractFirstKeyframe } from './hlsKeyframe';
import type { KeyframeDecoder } from './keyframeDecoder';

const KIB = 1024;
/** Ranged reads grow geometrically; a 360p keyframe lands inside the first. */
const READ_SIZES = [64 * KIB, 128 * KIB, 256 * KIB, 512 * KIB];
const MAX_PARALLEL_READS = 3;
const FAILED_RETRY_MS = 5000;
/** Undecodable streams give up quietly and let the host switch to its fallback. */
const MAX_FORMAT_FAILURES = 2;
const DEFAULT_CACHE_BYTES = 32 * 1024 * KIB;

/** The stream can't be read as keyframes — as opposed to a network hiccup. */
export class KeyframeFormatError extends Error {}

export interface RangeRead {
  bytes: Uint8Array;
  /** Size of the whole resource, when the server reports it. */
  total: number | null;
}

export interface StoryboardDeps {
  fetchText: (url: string) => Promise<string>;
  /** Reads `bytes=start-end` (to the end when `end` is null) from a resource. */
  fetchRange: (
    url: string,
    start: number,
    end: number | null,
    signal: AbortSignal,
  ) => Promise<RangeRead>;
  decoder: KeyframeDecoder;
  /** Box a thumbnail must cover, in device pixels. */
  thumbnailSize: { width: number; height: number };
  extract?: typeof extractFirstKeyframe;
  maxCacheBytes?: number;
  /** Called once the stream proves undecodable. */
  onBroken?: () => void;
}

export interface FrameStoryboard {
  readonly segmentCount: number;
  /** Typical seconds between thumbnails (the stream's segment length). */
  readonly interval: number;
  /** Segment containing `time`, or -1 outside the timeline. */
  indexAt(time: number): number;
  /** Cached thumbnail for a segment, or null while it isn't loaded yet. */
  peek(index: number): ImageBitmap | null;
  /** Load a thumbnail now, ahead of any background work. Never rejects. */
  request(index: number): Promise<ImageBitmap | null>;
  /** Queue background loads, most important index first. */
  prefetch(indices: number[]): void;
  /** The window the pointer is in: keeps those cached, drops work outside it. */
  retain(indices: number[]): void;
  /** Closes every bitmap and the decoder. */
  dispose(): void;
}

type EntryState = 'idle' | 'loading' | 'ready' | 'failed';

interface Entry {
  index: number;
  state: EntryState;
  bitmap: ImageBitmap | null;
  promise: Promise<ImageBitmap | null> | null;
  abort: AbortController | null;
  /** Position in the wanted window; Infinity once the pointer moved on. */
  priority: number;
  failedAt: number;
  /** Identifies the load in flight, so a cancelled load can't settle a newer one. */
  loadId: number;
}

function bitmapBytes(bitmap: ImageBitmap): number {
  return bitmap.width * bitmap.height * 4;
}

function median(values: number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[sorted.length >> 1];
}

/**
 * Reads the stream's playlists and prepares a storyboard over them. Resolves
 * null when the stream can't serve keyframes: no segments, encrypted, or
 * nothing readable to decode.
 */
export async function loadStoryboard(
  masterUrl: string,
  deps: StoryboardDeps,
): Promise<FrameStoryboard | null> {
  const masterText = await deps.fetchText(masterUrl);
  let mediaUrl = masterUrl;
  let mediaText = masterText;
  const variants = parseMasterPlaylist(masterText, masterUrl);
  if (variants.length > 0) {
    const variant = pickStoryboardVariant(variants);
    if (!variant) return null;
    mediaUrl = variant.uri;
    mediaText = await deps.fetchText(mediaUrl);
  }
  const playlist = parseMediaPlaylist(mediaText, mediaUrl);
  if (playlist.segments.length === 0 || playlist.encrypted) return null;

  let initSegment: Uint8Array | null = null;
  if (playlist.initSegment) {
    const { uri, byteRange } = playlist.initSegment;
    const start = byteRange?.offset ?? 0;
    const end = byteRange ? byteRange.offset + byteRange.length - 1 : null;
    const read = await deps
      .fetchRange(uri, start, end, new AbortController().signal)
      .catch(() => null);
    if (!read) return null;
    initSegment = read.bytes;
  }
  return createFrameStoryboard(playlist, initSegment, deps);
}

function createFrameStoryboard(
  playlist: HlsMediaPlaylist,
  initSegment: Uint8Array | null,
  deps: StoryboardDeps,
): FrameStoryboard {
  const segments = playlist.segments;
  const entries: Entry[] = segments.map((_, index) => ({
    index,
    state: 'idle',
    bitmap: null,
    promise: null,
    abort: null,
    priority: Infinity,
    failedAt: 0,
    loadId: 0,
  }));
  const extract = deps.extract ?? extractFirstKeyframe;
  const maxCacheBytes = deps.maxCacheBytes ?? DEFAULT_CACHE_BYTES;
  // Oldest first; pinned thumbnails are skipped when evicting.
  const cached: number[] = [];
  const waiting: Entry[] = [];
  let pinned = new Set<number>();
  let cacheBytes = 0;
  let active = 0;
  let loadCounter = 0;
  let formatFailures = 0;
  let broken = false;
  let disposed = false;

  const remember = (entry: Entry) => {
    cached.push(entry.index);
    cacheBytes += bitmapBytes(entry.bitmap as ImageBitmap);
    while (cacheBytes > maxCacheBytes) {
      const victimAt = cached.findIndex((index) => !pinned.has(index));
      if (victimAt < 0) break;
      const [victimIndex] = cached.splice(victimAt, 1);
      const victim = entries[victimIndex];
      cacheBytes -= bitmapBytes(victim.bitmap as ImageBitmap);
      victim.bitmap?.close();
      victim.bitmap = null;
      victim.state = 'idle';
    }
  };

  /** Reads just enough of a segment for its first keyframe, then decodes it. */
  const load = async (
    entry: Entry,
    signal: AbortSignal,
  ): Promise<ImageBitmap | null> => {
    const segment: HlsSegment = segments[entry.index];
    const first = segment.byteRange?.offset ?? 0;
    const last = segment.byteRange
      ? segment.byteRange.offset + segment.byteRange.length - 1
      : null;
    const parts: Uint8Array[] = [];
    let received = 0;

    for (const readSize of READ_SIZES) {
      const from = first + received;
      const to =
        last === null
          ? from + readSize - 1
          : Math.min(last, from + readSize - 1);
      if (to < from) break;
      const { bytes, total } = await deps.fetchRange(
        segment.uri,
        from,
        to,
        signal,
      );
      parts.push(bytes);
      received += bytes.byteLength;
      // The segment end — the declared byte range, the server's total, or a
      // short read — is the only proof that nothing usable follows.
      const limit = last !== null ? last + 1 : total;
      const isWhole =
        limit !== null
          ? from + bytes.byteLength >= limit
          : bytes.byteLength < to - from + 1;
      const head = parts.length === 1 ? parts[0] : concat(parts);
      const extraction = await extract(head, {
        isWholeSegment: isWhole,
        initSegment,
      });
      if (extraction.kind === 'keyframe') {
        const bitmap = await deps.decoder.decode(
          extraction,
          deps.thumbnailSize,
        );
        if (!bitmap) throw new KeyframeFormatError('decoder produced no frame');
        return bitmap;
      }
      if (extraction.kind === 'unsupported') {
        throw new KeyframeFormatError(extraction.reason);
      }
      if (isWhole) throw new KeyframeFormatError('no readable keyframe');
      if (bytes.byteLength === 0) throw new Error('empty segment read');
    }
    throw new KeyframeFormatError('keyframe exceeds the read budget');
  };

  const settle = (entry: Entry, loadId: number, error: unknown) => {
    active -= 1;
    // A cancelled load that lost its slot to a newer one has nothing to settle.
    if (entry.loadId === loadId) {
      entry.abort = null;
      if (error !== null) {
        if (error instanceof KeyframeFormatError && !broken) {
          formatFailures += 1;
          if (formatFailures >= MAX_FORMAT_FAILURES) {
            broken = true;
            deps.onBroken?.();
          }
        }
        entry.state = 'failed';
        entry.failedAt = Date.now();
      }
    }
    pump();
  };

  /** A thumbnail that just failed isn't asked for again right away. */
  const inBackoff = (entry: Entry) =>
    entry.state === 'failed' && Date.now() - entry.failedAt < FAILED_RETRY_MS;

  const start = (entry: Entry): Promise<ImageBitmap | null> => {
    if (entry.state === 'ready') return Promise.resolve(entry.bitmap);
    if (entry.state === 'loading')
      return entry.promise ?? Promise.resolve(null);
    if (inBackoff(entry)) return Promise.resolve(null);
    const loadId = ++loadCounter;
    entry.loadId = loadId;
    entry.state = 'loading';
    entry.abort = new AbortController();
    active += 1;

    const promise = load(entry, entry.abort.signal).then(
      (bitmap) => {
        if (disposed || entry.loadId !== loadId) {
          bitmap?.close();
          settle(entry, loadId, null);
          return null;
        }
        entry.bitmap = bitmap;
        entry.state = 'ready';
        remember(entry);
        settle(entry, loadId, null);
        return bitmap;
      },
      (error: unknown) => {
        settle(entry, loadId, error);
        return null;
      },
    );
    entry.promise = promise;
    return promise;
  };

  const pump = () => {
    if (disposed) return;
    while (active < MAX_PARALLEL_READS && waiting.length > 0) {
      let best = 0;
      for (let at = 1; at < waiting.length; at += 1) {
        if (waiting[at].priority < waiting[best].priority) best = at;
      }
      const [entry] = waiting.splice(best, 1);
      void start(entry);
    }
  };

  const dispose = () => {
    if (disposed) return;
    disposed = true;
    waiting.length = 0;
    for (const entry of entries) {
      entry.abort?.abort();
      entry.bitmap?.close();
      entry.bitmap = null;
    }
    deps.decoder.dispose();
  };

  return {
    segmentCount: segments.length,
    interval: median(segments.map((segment) => segment.duration)),

    indexAt(time) {
      return segmentIndexAt(segments, time);
    },

    peek(index) {
      const entry = entries[index];
      return entry?.state === 'ready' ? entry.bitmap : null;
    },

    request(index) {
      const entry = entries[index];
      if (!entry || disposed) return Promise.resolve(null);
      return start(entry);
    },

    prefetch(indices) {
      if (disposed) return;
      indices.forEach((index, order) => {
        const entry = entries[index];
        if (!entry || entry.state === 'ready' || entry.state === 'loading')
          return;
        if (inBackoff(entry)) return;
        entry.priority = Math.min(entry.priority, order);
        if (!waiting.includes(entry)) waiting.push(entry);
      });
      pump();
    },

    retain(indices) {
      pinned = new Set(indices);
      for (let at = waiting.length - 1; at >= 0; at -= 1) {
        if (!pinned.has(waiting[at].index)) {
          waiting[at].priority = Infinity;
          waiting.splice(at, 1);
        }
      }
      // Loads for a window the pointer already left are still holding a read
      // slot and bandwidth — release them, however urgently they began.
      for (const entry of entries) {
        if (entry.state !== 'loading' || pinned.has(entry.index)) continue;
        entry.loadId = ++loadCounter;
        entry.state = 'idle';
        entry.promise = null;
        entry.priority = Infinity;
        entry.abort?.abort();
      }
    },

    dispose,
  };
}

function concat(parts: Uint8Array[]): Uint8Array {
  const joined = new Uint8Array(
    parts.reduce((sum, part) => sum + part.byteLength, 0),
  );
  let offset = 0;
  for (const part of parts) {
    joined.set(part, offset);
    offset += part.byteLength;
  }
  return joined;
}
