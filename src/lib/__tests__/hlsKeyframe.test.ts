import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { extractFirstKeyframe, findTsSync } from '../hlsKeyframe';

// Synthetic streams (ffmpeg test patterns, no real content), trimmed to the
// head of one segment. Regenerate with:
//   ffmpeg -f lavfi -i testsrc2=size=640x360:rate=30000/1001 -t 6 -c:v libx264 \
//     -preset veryfast -g 60 -bf 2 -pix_fmt yuv420p -b:v 700k \
//     -x264-params aud=1:repeat-headers=1 -an -f mpegts full.ts
//   ffmpeg -f lavfi -i mandelbrot=size=1280x720:rate=30 -t 3 -c:v libx264 \
//     -preset veryfast -g 90 -bf 2 -pix_fmt yuv420p -crf 14 \
//     -x264-params aud=1:repeat-headers=1 -an -f mpegts full.ts
// and, for the fMP4 pair, the first command with
//   -hls_time 2 -hls_segment_type fmp4 -hls_list_size 0
// followed by `head -c 49152` (98304 for the 720p stream).
const fixtures = join(dirname(fileURLToPath(import.meta.url)), 'fixtures');
const fixture = (name: string) =>
  new Uint8Array(readFileSync(join(fixtures, name)));

const TS_360P = fixture('storyboard-360p.mpegts');
const TS_720P_BIG_GOP = fixture('storyboard-720p-big-gop.mpegts');
const FMP4_INIT = fixture('storyboard-fmp4-init.mp4');
const FMP4_HEAD = fixture('storyboard-fmp4.m4s');

const WHOLE = { isWholeSegment: true, initSegment: null };
const PARTIAL = { isWholeSegment: false, initSegment: null };

/** NAL unit types of an Annex B access unit, in order. */
function annexBNalTypes(data: Uint8Array): number[] {
  const types: number[] = [];
  for (let index = 0; index + 3 < data.length; index += 1) {
    if (data[index] === 0 && data[index + 1] === 0 && data[index + 2] === 1) {
      types.push(data[index + 3] & 31);
      index += 2;
    }
  }
  return types;
}

describe('findTsSync', () => {
  it('locks onto the packet grid from the first byte', () => {
    expect(findTsSync(TS_360P)).toEqual({ offset: 0, packetSize: 188 });
  });

  it('resyncs past a short leading packet', () => {
    // Drop the trailing stuffing of packet 0: the stream now starts with a
    // 182-byte packet, shifting the whole grid by -6 — as some packagers emit.
    const shifted = new Uint8Array(TS_360P.length - 6);
    shifted.set(TS_360P.subarray(0, 182), 0);
    shifted.set(TS_360P.subarray(188), 182);
    expect(shifted[0]).toBe(0x47);
    expect(shifted[188]).not.toBe(0x47);
    expect(findTsSync(shifted)).toEqual({ offset: 182, packetSize: 188 });
  });

  it('gives up on bytes that are not a transport stream', () => {
    expect(findTsSync(new Uint8Array(4096))).toBeNull();
    expect(findTsSync(FMP4_HEAD)).toBeNull();
  });
});

describe('extractFirstKeyframe', () => {
  it('pulls a self-contained keyframe and its decoder config out of a TS head', async () => {
    const result = await extractFirstKeyframe(TS_360P, PARTIAL);
    expect(result.kind).toBe('keyframe');
    if (result.kind !== 'keyframe') return;
    // AUD, SPS, PPS, the x264 SEI, then the IDR — parameter sets included,
    // so the access unit decodes on its own.
    expect(annexBNalTypes(result.data).slice(0, 5)).toEqual([9, 7, 8, 6, 5]);
    expect(result.config.codec).toBe('avc1.64001e');
    expect(result.config.codedWidth).toBe(640);
    expect(result.config.codedHeight).toBe(360);
    expect(result.config.description).toBeUndefined();
  });

  it('asks for more bytes while the keyframe may run past the head', async () => {
    // Cuts the access unit in half.
    const cut = TS_360P.subarray(0, 4000);
    expect(await extractFirstKeyframe(cut, PARTIAL)).toEqual({
      kind: 'need-more',
    });
    // Declared as the whole segment, a keyframe reaching its end is complete
    // by definition — the extractor trusts the caller's word.
    expect((await extractFirstKeyframe(cut, WHOLE)).kind).toBe('keyframe');
  });

  it('grows the read until a keyframe larger than one chunk is complete', async () => {
    const firstChunk = 64 * 1024;
    expect(TS_720P_BIG_GOP.byteLength).toBeGreaterThan(firstChunk);
    expect(
      await extractFirstKeyframe(
        TS_720P_BIG_GOP.subarray(0, firstChunk),
        PARTIAL,
      ),
    ).toEqual({
      kind: 'need-more',
    });
    const result = await extractFirstKeyframe(TS_720P_BIG_GOP, PARTIAL);
    expect(result.kind).toBe('keyframe');
    if (result.kind !== 'keyframe') return;
    expect(result.config.codedWidth).toBe(1280);
    expect(result.data.byteLength).toBeGreaterThan(70 * 1024);
  });

  it('still finds the keyframe behind a short leading packet', async () => {
    const shifted = new Uint8Array(TS_360P.length - 6);
    shifted.set(TS_360P.subarray(0, 182), 0);
    shifted.set(TS_360P.subarray(188), 182);
    const result = await extractFirstKeyframe(shifted, PARTIAL);
    expect(result.kind).toBe('keyframe');
    if (result.kind !== 'keyframe') return;
    expect(annexBNalTypes(result.data).slice(0, 5)).toEqual([9, 7, 8, 6, 5]);
  });

  it('returns a keyframe that no longer aliases the demuxer buffers', async () => {
    const head = TS_360P.slice();
    const result = await extractFirstKeyframe(head, PARTIAL);
    if (result.kind !== 'keyframe') throw new Error('expected a keyframe');
    const original = result.data[100];
    head.fill(0);
    expect(result.data[100]).toBe(original);
  });

  it('reads fMP4 fragments together with their init segment', async () => {
    const result = await extractFirstKeyframe(FMP4_HEAD, {
      isWholeSegment: false,
      initSegment: FMP4_INIT,
    });
    expect(result.kind).toBe('keyframe');
    if (result.kind !== 'keyframe') return;
    expect(result.config.codec).toBe('avc1.64001e');
    // avcC description in the config, length-prefixed sample in the data.
    expect(result.config.description?.byteLength).toBe(44);
    const view = new DataView(
      result.data.buffer,
      result.data.byteOffset,
      result.data.byteLength,
    );
    const firstLength = view.getUint32(0);
    expect(firstLength).toBeLessThan(result.data.byteLength);
    expect(result.data[4] & 31).toBe(6); // SEI leads the access unit
  });

  it('cannot read an fMP4 fragment without its init segment', async () => {
    const result = await extractFirstKeyframe(FMP4_HEAD, {
      isWholeSegment: false,
      initSegment: null,
    });
    expect(result.kind).not.toBe('keyframe');
  });

  it('holds judgement on bytes too short to identify', async () => {
    expect(await extractFirstKeyframe(new Uint8Array(16), PARTIAL)).toEqual({
      kind: 'need-more',
    });
    expect((await extractFirstKeyframe(new Uint8Array(16), WHOLE)).kind).toBe(
      'unsupported',
    );
  });

  it('gives up on data that is no container it knows', async () => {
    const junk = new Uint8Array(4096).fill(0x5a);
    expect((await extractFirstKeyframe(junk, PARTIAL)).kind).toBe(
      'unsupported',
    );
    expect((await extractFirstKeyframe(junk, WHOLE)).kind).toBe('unsupported');
  });
});
