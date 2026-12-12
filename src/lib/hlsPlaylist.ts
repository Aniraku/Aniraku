// HLS playlist parsing for the hover storyboard.
//
// The hover frame preview needs two things from a stream's playlists: which
// rendition is the cheapest source of keyframes, and where each segment starts
// on the timeline. Both are plain M3U text, so they live here as pure
// functions; the fetching belongs to the caller (lib/frameStoryboard).

export interface HlsByteRange {
  length: number;
  /** Byte offset of the range inside the segment resource. */
  offset: number;
}

export interface HlsVariant {
  /** Absolute URL of the variant's media playlist. */
  uri: string;
  bandwidth: number;
  /** 0 when the playlist doesn't declare a resolution. */
  width: number;
  height: number;
  codecs: string[];
  /** True for `#EXT-X-I-FRAME-STREAM-INF` entries (keyframes only). */
  iframeOnly: boolean;
}

export interface HlsSegment {
  uri: string;
  duration: number;
  /** Timeline position of the segment's first frame, in seconds. */
  start: number;
  /** `#EXT-X-BYTERANGE`, when the segment is a slice of a larger resource. */
  byteRange: HlsByteRange | null;
}

export interface HlsMediaPlaylist {
  segments: HlsSegment[];
  /** Total running time, in seconds. */
  duration: number;
  /** `#EXT-X-MAP` — the init segment fMP4 segments can't be read without. */
  initSegment: { uri: string; byteRange: HlsByteRange | null } | null;
  /** True when any `#EXT-X-KEY` other than `METHOD=NONE` is in effect. */
  encrypted: boolean;
  iframeOnly: boolean;
}

const AUDIO_CODEC_PREFIXES = [
  'mp4a',
  'opus',
  'vorbis',
  'flac',
  'ac-3',
  'ec-3',
  'dtsc',
  'dtsh',
];

function playlistLines(text: string): string[] {
  return text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0);
}

/** `BANDWIDTH=123,CODECS="a,b"` → `{ BANDWIDTH: '123', CODECS: 'a,b' }`. */
function parseAttributes(source: string): Record<string, string> {
  const attributes: Record<string, string> = {};
  for (const match of source.matchAll(/([A-Z0-9-]+)=("[^"]*"|[^,]*)/g)) {
    const value = match[2];
    attributes[match[1]] =
      value.length >= 2 && value.startsWith('"') && value.endsWith('"')
        ? value.slice(1, -1)
        : value;
  }
  return attributes;
}

function resolveUri(uri: string, playlistUrl: string): string {
  try {
    return new URL(uri, playlistUrl).href;
  } catch {
    return uri;
  }
}

/** The first URI line at or after `from`. */
function nextUri(lines: string[], from: number): string | null {
  for (let index = from; index < lines.length; index += 1) {
    if (!lines[index].startsWith('#')) return lines[index];
  }
  return null;
}

function toNumber(value: string | undefined, fallback = 0): number {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : fallback;
}

/** `#EXT-X-BYTERANGE:<n>[@<o>]` with the offset filled in from `previousEnd`. */
function parseByteRange(
  source: string,
  previousEnd: number | null,
): HlsByteRange | null {
  const [lengthPart, offsetPart] = source.split('@');
  const length = toNumber(lengthPart, -1);
  if (length < 0) return null;
  const offset =
    offsetPart !== undefined
      ? Math.max(0, toNumber(offsetPart))
      : (previousEnd ?? 0);
  return { length, offset };
}

function toVariant(
  attributes: Record<string, string>,
  uri: string,
  iframeOnly: boolean,
  playlistUrl: string,
): HlsVariant {
  const resolution = (attributes.RESOLUTION ?? '').split('x');
  return {
    uri: resolveUri(uri, playlistUrl),
    bandwidth: toNumber(
      attributes.BANDWIDTH,
      toNumber(attributes.AVERAGE_BANDWIDTH),
    ),
    width: toNumber(resolution[0]),
    height: toNumber(resolution[1]),
    codecs: (attributes.CODECS ?? '')
      .split(',')
      .map((codec) => codec.trim().toLowerCase())
      .filter(Boolean),
    iframeOnly,
  };
}

export function parseMasterPlaylist(
  text: string,
  playlistUrl: string,
): HlsVariant[] {
  const lines = playlistLines(text);
  const variants: HlsVariant[] = [];
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index];
    if (line.startsWith('#EXT-X-STREAM-INF:')) {
      const uri = nextUri(lines, index + 1);
      if (uri) {
        variants.push(
          toVariant(
            parseAttributes(line.slice('#EXT-X-STREAM-INF:'.length)),
            uri,
            false,
            playlistUrl,
          ),
        );
      }
    } else if (line.startsWith('#EXT-X-I-FRAME-STREAM-INF:')) {
      const attributes = parseAttributes(
        line.slice('#EXT-X-I-FRAME-STREAM-INF:'.length),
      );
      if (attributes.URI) {
        variants.push(toVariant(attributes, attributes.URI, true, playlistUrl));
      }
    }
  }
  return variants;
}

export function parseMediaPlaylist(
  text: string,
  playlistUrl: string,
): HlsMediaPlaylist {
  const segments: HlsSegment[] = [];
  let cursor = 0;
  // Negative until an EXTINF announces the next URI as a segment, so URI lines
  // that belong to something else (a master playlist's renditions) are skipped.
  let pendingDuration = -1;
  let pendingByteRange: HlsByteRange | null = null;
  let previousRangeEnd: number | null = null;
  let initSegment: HlsMediaPlaylist['initSegment'] = null;
  let encrypted = false;
  let iframeOnly = false;

  for (const line of playlistLines(text)) {
    if (line.startsWith('#EXTINF:')) {
      pendingDuration = Math.max(
        0,
        toNumber(line.slice('#EXTINF:'.length).split(',')[0]),
      );
    } else if (line.startsWith('#EXT-X-BYTERANGE:')) {
      pendingByteRange = parseByteRange(
        line.slice('#EXT-X-BYTERANGE:'.length),
        previousRangeEnd,
      );
    } else if (line.startsWith('#EXT-X-MAP:')) {
      const attributes = parseAttributes(line.slice('#EXT-X-MAP:'.length));
      initSegment = attributes.URI
        ? {
            uri: resolveUri(attributes.URI, playlistUrl),
            byteRange: attributes.BYTERANGE
              ? parseByteRange(attributes.BYTERANGE, null)
              : null,
          }
        : null;
    } else if (line.startsWith('#EXT-X-KEY:')) {
      const method = parseAttributes(line.slice('#EXT-X-KEY:'.length)).METHOD;
      if (method && method.toUpperCase() !== 'NONE') encrypted = true;
    } else if (line === '#EXT-X-I-FRAMES-ONLY') {
      iframeOnly = true;
    } else if (!line.startsWith('#')) {
      if (pendingDuration < 0) continue;
      segments.push({
        uri: resolveUri(line, playlistUrl),
        duration: pendingDuration,
        start: cursor,
        byteRange: pendingByteRange,
      });
      cursor += pendingDuration;
      previousRangeEnd = pendingByteRange
        ? pendingByteRange.offset + pendingByteRange.length
        : null;
      pendingDuration = -1;
      pendingByteRange = null;
    }
  }

  return { segments, duration: cursor, initSegment, encrypted, iframeOnly };
}

function hasVideo(variant: HlsVariant): boolean {
  if (variant.width > 0 && variant.height > 0) return true;
  if (variant.codecs.length === 0) return true;
  return variant.codecs.some(
    (codec) => !AUDIO_CODEC_PREFIXES.some((prefix) => codec.startsWith(prefix)),
  );
}

/**
 * The rendition the storyboard should read keyframes from: an I-frame
 * playlist when the stream has one (keyframes only, by far the smallest),
 * otherwise the lowest-bandwidth rendition that carries picture.
 */
export function pickStoryboardVariant(
  variants: HlsVariant[],
): HlsVariant | null {
  const iframeVariants = variants.filter(
    (variant) => variant.iframeOnly && hasVideo(variant),
  );
  const pool =
    iframeVariants.length > 0
      ? iframeVariants
      : variants.filter((variant) => !variant.iframeOnly && hasVideo(variant));
  let best: HlsVariant | null = null;
  for (const variant of pool) {
    if (
      !best ||
      variant.bandwidth < best.bandwidth ||
      (variant.bandwidth === best.bandwidth && variant.height < best.height)
    ) {
      best = variant;
    }
  }
  return best;
}

/** Index of the segment containing `time`; -1 before the first segment. */
export function segmentIndexAt(
  segments: Pick<HlsSegment, 'start'>[],
  time: number,
): number {
  if (segments.length === 0 || !(time >= 0)) return -1;
  let low = 0;
  let high = segments.length - 1;
  while (low < high) {
    const middle = (low + high + 1) >> 1;
    if (segments[middle].start <= time) low = middle;
    else high = middle - 1;
  }
  return low;
}
