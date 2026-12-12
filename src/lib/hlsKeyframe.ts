// First-keyframe extraction for the hover storyboard.
//
// A thumbnail is one keyframe, and in an HLS segment the first keyframe sits
// at the very start. So instead of downloading a whole segment, the storyboard
// reads only its head (lib/frameStoryboard) and asks this module for that one
// access unit. Mediabunny does the demuxing — it already knows the container
// quirks (missing keyframe flags, truncated tails, fMP4) — and hands back the
// keyframe plus the WebCodecs config needed to decode it.

type Mediabunny = typeof import('mediabunny');
/** An opened media file — `import('mediabunny').Input` is the class's instance type. */
type MediabunnyInput = import('mediabunny').Input;

let mediabunnyModule: Promise<Mediabunny> | null = null;

/** Loaded on first use, exactly like the download path in lib/hlsDownload. */
function loadMediabunny(): Promise<Mediabunny> {
  mediabunnyModule ??= import('mediabunny');
  return mediabunnyModule;
}

export type KeyframeExtraction =
  | { kind: 'keyframe'; data: Uint8Array; config: VideoDecoderConfig }
  | { kind: 'need-more' }
  | { kind: 'unsupported'; reason: string };

const TS_SYNC_BYTE = 0x47;
const TS_PACKET_SIZES = [188, 192];
const TS_SYNC_PACKETS = 3;
const BMFF_BOX_TYPES = new Set([
  'ftyp',
  'styp',
  'moov',
  'moof',
  'free',
  'skip',
  'mdat',
  'sidx',
  'emsg',
  'prft',
]);

const needMore: KeyframeExtraction = { kind: 'need-more' };

function unsupported(reason: string): KeyframeExtraction {
  return { kind: 'unsupported', reason };
}

/**
 * Where the 188/192-byte packet grid starts in a transport stream. Usually 0,
 * but some packagers emit a short leading packet, which shifts every packet
 * after it — a demuxer that assumes offset 0 sees only garbage.
 */
export function findTsSync(
  bytes: Uint8Array,
): { offset: number; packetSize: number } | null {
  for (const packetSize of TS_PACKET_SIZES) {
    const reach = packetSize * TS_SYNC_PACKETS;
    if (bytes.length < reach) continue;
    const limit = Math.min(packetSize * 2, bytes.length - reach);
    for (let offset = 0; offset <= limit; offset += 1) {
      let aligned = true;
      for (let packet = 0; packet < TS_SYNC_PACKETS; packet += 1) {
        if (bytes[offset + packet * packetSize] !== TS_SYNC_BYTE) {
          aligned = false;
          break;
        }
      }
      if (aligned) return { offset, packetSize };
    }
  }
  return null;
}

function isIsoBmff(bytes: Uint8Array): boolean {
  if (bytes.length < 8) return false;
  const size = (bytes[0] << 24) | (bytes[1] << 16) | (bytes[2] << 8) | bytes[3];
  const type = String.fromCharCode(bytes[4], bytes[5], bytes[6], bytes[7]);
  return size >= 8 && BMFF_BOX_TYPES.has(type);
}

async function extractWithMediabunny(
  mediabunny: Mediabunny,
  formats: Mediabunny['ALL_FORMATS'],
  bytes: Uint8Array,
  initSegment: Uint8Array | null,
  isWholeSegment: boolean,
): Promise<KeyframeExtraction> {
  const inputOptions: ConstructorParameters<typeof mediabunny.Input>[0] = {
    formats,
    source: new mediabunny.BufferSource(bytes),
  };
  let initInput: MediabunnyInput | null = null;
  if (initSegment) {
    initInput = new mediabunny.Input({
      formats,
      source: new mediabunny.BufferSource(initSegment),
    });
    inputOptions.initInput = initInput;
  }
  const input = new mediabunny.Input(inputOptions);

  try {
    const track = await input.getPrimaryVideoTrack();
    if (!track)
      return isWholeSegment ? unsupported('no video track') : needMore;

    const packets = new mediabunny.EncodedPacketSink(track);
    const keyframe = await packets.getFirstKeyPacket({
      verifyKeyPackets: true,
    });
    if (!keyframe) {
      return isWholeSegment ? unsupported('no keyframe in segment') : needMore;
    }
    // A keyframe running past the end of the buffer can't be trusted: only a
    // following packet — or knowing the head IS the whole segment — proves the
    // keyframe is complete.
    const next = await packets.getNextPacket(keyframe, { metadataOnly: true });
    if (!next && !isWholeSegment) return needMore;

    const config = await track.getDecoderConfig();
    if (!config?.codec) return unsupported('no decoder configuration');

    // Mediabunny pairs a decoder description (avcC/hvcC) with length-prefixed
    // packet data and no description with Annex B — exactly what WebCodecs
    // expects either way. The copy keeps the description valid after dispose.
    const description = config.description
      ? new Uint8Array(config.description as ArrayBufferLike).slice()
      : undefined;
    return {
      kind: 'keyframe',
      data: keyframe.data.slice(),
      config: { ...config, description },
    };
  } catch (error) {
    return isWholeSegment
      ? unsupported(error instanceof Error ? error.message : 'demux failed')
      : needMore;
  } finally {
    input.dispose();
    initInput?.dispose();
  }
}

/**
 * Pull the first keyframe out of the head of a segment.
 *
 * `isWholeSegment` tells the extractor whether `head` is everything the
 * segment has to offer; until it is, "nothing usable yet" reads as `need-more`
 * rather than a failure, so the caller can simply read further.
 */
export async function extractFirstKeyframe(
  head: Uint8Array,
  options: { isWholeSegment: boolean; initSegment: Uint8Array | null },
): Promise<KeyframeExtraction> {
  const { isWholeSegment, initSegment } = options;
  if (head.length < 8) {
    return isWholeSegment ? unsupported('empty segment') : needMore;
  }

  const ts = findTsSync(head);
  const bmff = !ts && isIsoBmff(head);
  if (!ts && !bmff) {
    // Too little to even identify the container: give it another read before
    // calling the stream unsupported.
    if (head.length < TS_PACKET_SIZES[0] && !isWholeSegment) return needMore;
    return unsupported('unrecognized segment format');
  }

  const mediabunny = await loadMediabunny().catch(() => null);
  if (!mediabunny) return unsupported('demuxer unavailable');
  return ts
    ? extractWithMediabunny(
        mediabunny,
        [mediabunny.MPEG_TS],
        head.subarray(ts.offset),
        null,
        isWholeSegment,
      )
    : extractWithMediabunny(
        mediabunny,
        [mediabunny.MP4],
        head,
        initSegment,
        isWholeSegment,
      );
}
