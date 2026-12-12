import { describe, expect, it } from 'vitest';
import {
  parseMasterPlaylist,
  parseMediaPlaylist,
  pickStoryboardVariant,
  segmentIndexAt,
} from '../hlsPlaylist';

// Shape of the backend's real master playlist: three renditions behind a
// subtitle group, every URI an absolute signed link.
const MASTER = `#EXTM3U
#EXT-X-VERSION:3

#EXT-X-MEDIA:TYPE=SUBTITLES,GROUP-ID="s1",NAME="English",LANGUAGE="eng",DEFAULT=YES,AUTOSELECT=YES,URI="https://cdn.example/sub/en.vtt"
#EXT-X-STREAM-INF:BANDWIDTH=1132382,AVERAGE-BANDWIDTH=727965,RESOLUTION=640x360,CODECS="avc1.64001e,mp4a.40.2",SUBTITLES="s1",X-R-BITRATE="measured"
https://cdn.example/api/v1/proxy?k=low
#EXT-X-STREAM-INF:BANDWIDTH=5982324,RESOLUTION=1920x1080,CODECS="avc1.640032,mp4a.40.2",SUBTITLES="s1"
https://cdn.example/api/v1/proxy?k=high
#EXT-X-STREAM-INF:BANDWIDTH=2759086,RESOLUTION=1280x720,CODECS="avc1.64001f,mp4a.40.2",SUBTITLES="s1"
https://cdn.example/api/v1/proxy?k=mid
`;

const MEDIA = `#EXTM3U
#EXT-X-VERSION:3
#EXT-X-TARGETDURATION:6
#EXT-X-MEDIA-SEQUENCE:0
#EXT-X-PLAYLIST-TYPE:VOD
#EXTINF:6.006000,
https://cdn.example/seg-0.ts
#EXTINF:6.006000,
seg-1.ts?token=a
#EXTINF:0.875933,
../other/seg-2.ts
#EXT-X-ENDLIST
`;

describe('parseMasterPlaylist', () => {
  it('reads every rendition with its bandwidth, resolution and codecs', () => {
    const variants = parseMasterPlaylist(
      MASTER,
      'https://cdn.example/master.m3u8?k=abc',
    );
    expect(variants.map((variant) => variant.bandwidth)).toEqual([
      1132382, 5982324, 2759086,
    ]);
    expect(variants[0]).toEqual({
      uri: 'https://cdn.example/api/v1/proxy?k=low',
      bandwidth: 1132382,
      width: 640,
      height: 360,
      codecs: ['avc1.64001e', 'mp4a.40.2'],
      iframeOnly: false,
    });
    expect(variants[2].codecs).toEqual(['avc1.64001f', 'mp4a.40.2']);
    // The subtitle rendition is not a variant.
    expect(variants).toHaveLength(3);
  });

  it('resolves relative variant URIs against the playlist', () => {
    const variants = parseMasterPlaylist(
      '#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=1\n720p/index.m3u8\n',
      'https://cdn.example/show/master.m3u8?k=abc',
    );
    expect(variants[0].uri).toBe('https://cdn.example/show/720p/index.m3u8');
  });

  it('flags I-frame variants and tolerates attributes quoted with commas', () => {
    const variants = parseMasterPlaylist(
      [
        '#EXTM3U',
        '#EXT-X-I-FRAME-STREAM-INF:BANDWIDTH=90000,CODECS="avc1.64001e",URI="iframes.m3u8"',
        '#EXT-X-STREAM-INF:BANDWIDTH=500000,VIDEO-RANGE="PQ, SDR"\nvideo.m3u8',
      ].join('\n'),
      'https://cdn.example/master.m3u8',
    );
    expect(variants.map((variant) => variant.iframeOnly)).toEqual([
      true,
      false,
    ]);
    expect(variants[0].uri).toBe('https://cdn.example/iframes.m3u8');
  });
});

describe('pickStoryboardVariant', () => {
  const master = (text: string) =>
    parseMasterPlaylist(text, 'https://cdn.example/m.m3u8');

  it('picks the lowest-bandwidth rendition', () => {
    const variant = pickStoryboardVariant(master(MASTER));
    expect(variant?.uri).toBe('https://cdn.example/api/v1/proxy?k=low');
  });

  it('prefers an I-frame playlist over cheaper full renditions', () => {
    const variant = pickStoryboardVariant(
      master(
        '#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=1000,RESOLUTION=320x180\nv.m3u8\n#EXT-X-I-FRAME-STREAM-INF:BANDWIDTH=90000,URI="i.m3u8"',
      ),
    );
    expect(variant?.uri).toBe('https://cdn.example/i.m3u8');
  });

  it('skips renditions that only carry audio', () => {
    const variant = pickStoryboardVariant(
      master(
        '#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=64000,CODECS="mp4a.40.2"\naudio.m3u8\n#EXT-X-STREAM-INF:BANDWIDTH=800000,RESOLUTION=640x360\nvideo.m3u8',
      ),
    );
    expect(variant?.uri).toBe('https://cdn.example/video.m3u8');
  });

  it('resolves null when nothing has picture', () => {
    expect(
      pickStoryboardVariant(
        master(
          '#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=64000,CODECS="mp4a.40.2"\na.m3u8',
        ),
      ),
    ).toBeNull();
    expect(pickStoryboardVariant([])).toBeNull();
  });
});

describe('parseMediaPlaylist', () => {
  it('lays the segments out on the timeline and resolves their URIs', () => {
    const playlist = parseMediaPlaylist(
      MEDIA,
      'https://cdn.example/ep/media.m3u8?k=abc',
    );
    expect(playlist.segments.map((segment) => segment.start)).toEqual([
      0, 6.006, 12.012,
    ]);
    expect(playlist.segments.map((segment) => segment.duration)).toEqual([
      6.006, 6.006, 0.875933,
    ]);
    // A relative URI never inherits the playlist's query.
    expect(playlist.segments[1].uri).toBe(
      'https://cdn.example/ep/seg-1.ts?token=a',
    );
    expect(playlist.segments[2].uri).toBe('https://cdn.example/other/seg-2.ts');
    expect(playlist.duration).toBeCloseTo(12.887933, 6);
    expect(playlist.encrypted).toBe(false);
    expect(playlist.initSegment).toBeNull();
  });

  it('chains byte ranges that leave the offset implicit', () => {
    const playlist = parseMediaPlaylist(
      [
        '#EXTM3U',
        '#EXTINF:4,\n#EXT-X-BYTERANGE:1000\nmedia.ts',
        '#EXTINF:4,\n#EXT-X-BYTERANGE:500\nmedia.ts',
        '#EXTINF:4,\n#EXT-X-BYTERANGE:300@9000\nmedia.ts',
      ].join('\n'),
      'https://cdn.example/m.m3u8',
    );
    expect(playlist.segments.map((segment) => segment.byteRange)).toEqual([
      { length: 1000, offset: 0 },
      { length: 500, offset: 1000 },
      { length: 300, offset: 9000 },
    ]);
  });

  it('carries the init segment for fMP4 streams', () => {
    const playlist = parseMediaPlaylist(
      '#EXTM3U\n#EXT-X-MAP:URI="init.mp4",BYTERANGE="720@0"\n#EXTINF:6,\nseg-1.m4s',
      'https://cdn.example/ep/m.m3u8',
    );
    expect(playlist.initSegment).toEqual({
      uri: 'https://cdn.example/ep/init.mp4',
      byteRange: { length: 720, offset: 0 },
    });
    expect(playlist.iframeOnly).toBe(false);
  });

  it('marks playlists that need a key, but not an explicit METHOD=NONE', () => {
    const encrypted = parseMediaPlaylist(
      '#EXTM3U\n#EXT-X-KEY:METHOD=AES-128,URI="key.bin",IV=0x1\n#EXTINF:6,\nseg-0.ts',
      'https://cdn.example/m.m3u8',
    );
    const clear = parseMediaPlaylist(
      '#EXTM3U\n#EXT-X-KEY:METHOD=NONE\n#EXTINF:6,\nseg-0.ts',
      'https://cdn.example/m.m3u8',
    );
    expect(encrypted.encrypted).toBe(true);
    expect(clear.encrypted).toBe(false);
  });

  it('returns an empty playlist for anything that is not a media playlist', () => {
    expect(
      parseMediaPlaylist(MASTER, 'https://cdn.example/m.m3u8').segments,
    ).toEqual([]);
    expect(
      parseMediaPlaylist(
        '<html>gateway timeout</html>',
        'https://cdn.example/m.m3u8',
      ).segments,
    ).toEqual([]);
  });
});

describe('segmentIndexAt', () => {
  const segments = parseMediaPlaylist(
    MEDIA,
    'https://cdn.example/m.m3u8',
  ).segments;

  it('finds the segment a time falls in, start edge included', () => {
    expect(segmentIndexAt(segments, 0)).toBe(0);
    expect(segmentIndexAt(segments, 6.005)).toBe(0);
    expect(segmentIndexAt(segments, 6.006)).toBe(1);
    expect(segmentIndexAt(segments, 12.5)).toBe(2);
  });

  it('clamps to the last segment and rejects times before the stream', () => {
    expect(segmentIndexAt(segments, 9999)).toBe(2);
    expect(segmentIndexAt(segments, -1)).toBe(-1);
    expect(segmentIndexAt(segments, Number.NaN)).toBe(-1);
    expect(segmentIndexAt([], 5)).toBe(-1);
  });
});
