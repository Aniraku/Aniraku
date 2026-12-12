import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createWebCodecsKeyframeDecoder } from '../keyframeDecoder';

// A scriptable stand-in for WebCodecs: frames come out on flush, keyed by the
// timestamp of the chunk that produced them, like the real decoder.
class FakeEncodedVideoChunk {
  readonly type: 'key' | 'delta';
  readonly timestamp: number;
  readonly data: Uint8Array;

  constructor(init: {
    type: 'key' | 'delta';
    timestamp: number;
    data: Uint8Array;
  }) {
    this.type = init.type;
    this.timestamp = init.timestamp;
    this.data = init.data;
  }
}

class FakeVideoDecoder {
  static instances: FakeVideoDecoder[] = [];
  static supported = true;
  static dropFrames = false;
  static failFlush = false;
  state: 'unconfigured' | 'configured' | 'closed' = 'unconfigured';
  config: VideoDecoderConfig | null = null;
  queue: FakeEncodedVideoChunk[] = [];

  private readonly output: (frame: VideoFrame) => void;
  private readonly error: (error: DOMException) => void;

  constructor(init: {
    output: (frame: VideoFrame) => void;
    error: (error: DOMException) => void;
  }) {
    this.output = init.output;
    this.error = init.error;
    FakeVideoDecoder.instances.push(this);
  }

  static isConfigSupported(_config: VideoDecoderConfig) {
    return Promise.resolve({ supported: FakeVideoDecoder.supported });
  }

  configure(config: VideoDecoderConfig) {
    this.config = config;
    this.state = 'configured';
  }

  decode(chunk: FakeEncodedVideoChunk) {
    if (this.state !== 'configured')
      throw new Error('decoder is not configured');
    this.queue.push(chunk);
  }

  async flush() {
    await Promise.resolve();
    if (FakeVideoDecoder.failFlush) {
      this.state = 'closed';
      this.error(new DOMException('decode failed'));
      throw new DOMException('decoder is closed');
    }
    if (!FakeVideoDecoder.dropFrames) {
      for (const chunk of this.queue) {
        this.output({
          timestamp: chunk.timestamp,
          displayWidth: this.sourceWidth,
          displayHeight: this.sourceHeight,
          close: () => {
            FakeVideoDecoder.closedFrames += 1;
          },
        } as unknown as VideoFrame);
      }
    }
    this.queue = [];
  }

  close() {
    this.state = 'closed';
  }

  static sourceWidth = 640;
  static sourceHeight = 360;
  static closedFrames = 0;
  get sourceWidth() {
    return FakeVideoDecoder.sourceWidth;
  }
  get sourceHeight() {
    return FakeVideoDecoder.sourceHeight;
  }
}

const AVC_360P: VideoDecoderConfig = {
  codec: 'avc1.64001e',
  codedWidth: 640,
  codedHeight: 360,
  colorSpace: { fullRange: false },
};
const BOX = { width: 320, height: 180 };

let bitmaps: Array<{ width: number; height: number; closed: boolean }>;

beforeEach(() => {
  FakeVideoDecoder.instances = [];
  FakeVideoDecoder.supported = true;
  FakeVideoDecoder.dropFrames = false;
  FakeVideoDecoder.failFlush = false;
  FakeVideoDecoder.sourceWidth = 640;
  FakeVideoDecoder.sourceHeight = 360;
  FakeVideoDecoder.closedFrames = 0;
  bitmaps = [];
  vi.stubGlobal('VideoDecoder', FakeVideoDecoder);
  vi.stubGlobal('EncodedVideoChunk', FakeEncodedVideoChunk);
  vi.stubGlobal(
    'createImageBitmap',
    vi.fn(async (_frame: VideoFrame, options: ImageBitmapOptions) => {
      const bitmap = {
        width: options.resizeWidth ?? 0,
        height: options.resizeHeight ?? 0,
        closed: false,
      };
      bitmaps.push(bitmap);
      return bitmap as unknown as ImageBitmap;
    }),
  );
});

afterEach(() => {
  vi.unstubAllGlobals();
});

const keyframe = (config: VideoDecoderConfig = AVC_360P, byte = 1) => ({
  config,
  data: new Uint8Array([0, 0, 0, 1, byte]),
});

describe('createWebCodecsKeyframeDecoder', () => {
  it('returns null where WebCodecs is missing', () => {
    vi.stubGlobal('VideoDecoder', undefined);
    expect(createWebCodecsKeyframeDecoder()).toBeNull();
  });

  it('decodes a keyframe into a bitmap that covers the box and closes the frame', async () => {
    const decoder = createWebCodecsKeyframeDecoder()!;
    const bitmap = await decoder.decode(keyframe(), BOX);
    expect(bitmap).toMatchObject({ width: 320, height: 180 });
    expect(bitmaps[0].closed).toBe(false);
    expect(FakeVideoDecoder.closedFrames).toBe(1);
  });

  it('never upscales a smaller source and keeps aspect on taller ones', async () => {
    const decoder = createWebCodecsKeyframeDecoder()!;
    FakeVideoDecoder.sourceWidth = 240;
    FakeVideoDecoder.sourceHeight = 135;
    expect(await decoder.decode(keyframe(), BOX)).toMatchObject({
      width: 240,
      height: 135,
    });
    FakeVideoDecoder.sourceWidth = 480;
    FakeVideoDecoder.sourceHeight = 640;
    expect(await decoder.decode(keyframe(AVC_360P), BOX)).toMatchObject({
      width: 320,
      height: 427,
    });
  });

  it('configures one decoder, complete colour space, software, low latency', async () => {
    const decoder = createWebCodecsKeyframeDecoder()!;
    await decoder.decode(keyframe(), BOX);
    await decoder.decode(keyframe(), BOX);
    expect(FakeVideoDecoder.instances).toHaveLength(1);
    expect(FakeVideoDecoder.instances[0].config).toMatchObject({
      codec: 'avc1.64001e',
      codedWidth: 640,
      codedHeight: 360,
      hardwareAcceleration: 'prefer-software',
      optimizeForLatency: true,
      colorSpace: {
        primaries: 'bt709',
        matrix: 'bt709',
        transfer: 'bt709',
        fullRange: false,
      },
    });
  });

  it('reconfigures when the stream changes codec, size or description', async () => {
    const decoder = createWebCodecsKeyframeDecoder()!;
    await decoder.decode(keyframe(), BOX);
    await decoder.decode(
      keyframe({
        ...AVC_360P,
        codec: 'avc1.640032',
        codedWidth: 1920,
        codedHeight: 1080,
      }),
      BOX,
    );
    await decoder.decode(
      keyframe({ ...AVC_360P, description: new Uint8Array([1, 100]) }),
      BOX,
    );
    expect(FakeVideoDecoder.instances).toHaveLength(3);
    expect(
      FakeVideoDecoder.instances.map((instance) => instance.state),
    ).toEqual(['closed', 'closed', 'configured']);
  });

  it('rejects a config the platform cannot decode', async () => {
    const decoder = createWebCodecsKeyframeDecoder()!;
    FakeVideoDecoder.supported = false;
    await expect(
      decoder.decode(keyframe({ ...AVC_360P, codec: 'hvc1.1.6.L120.B0' }), BOX),
    ).rejects.toThrow(/hvc1/);
  });

  it('resolves null when no frame comes out, without losing the decoder', async () => {
    const decoder = createWebCodecsKeyframeDecoder()!;
    FakeVideoDecoder.dropFrames = true;
    expect(await decoder.decode(keyframe(), BOX)).toBeNull();
    FakeVideoDecoder.dropFrames = false;
    expect(await decoder.decode(keyframe(), BOX)).not.toBeNull();
    expect(FakeVideoDecoder.instances).toHaveLength(1);
  });

  it('recovers from a decoder error by rebuilding it on the next decode', async () => {
    const decoder = createWebCodecsKeyframeDecoder()!;
    FakeVideoDecoder.failFlush = true;
    await expect(decoder.decode(keyframe(), BOX)).rejects.toThrow();
    FakeVideoDecoder.failFlush = false;
    expect(await decoder.decode(keyframe(), BOX)).not.toBeNull();
    expect(FakeVideoDecoder.instances).toHaveLength(2);
  });

  it('pairs each frame with its own chunk while decodes take turns', async () => {
    const decoder = createWebCodecsKeyframeDecoder()!;
    const results = await Promise.all([
      decoder.decode(keyframe(AVC_360P, 1), BOX),
      decoder.decode(keyframe(AVC_360P, 2), BOX),
      decoder.decode(keyframe(AVC_360P, 3), BOX),
    ]);
    expect(results.every((bitmap) => bitmap !== null)).toBe(true);
    // Every decode flushed before the next one was submitted: nothing is left
    // queued, and each of the three frames was released exactly once.
    expect(FakeVideoDecoder.instances[0].queue).toHaveLength(0);
    expect(FakeVideoDecoder.closedFrames).toBe(3);
    expect(results.map((bitmap) => bitmap?.width)).toEqual([320, 320, 320]);
  });

  it('ignores decodes after dispose', async () => {
    const decoder = createWebCodecsKeyframeDecoder()!;
    await decoder.decode(keyframe(), BOX);
    decoder.dispose();
    expect(FakeVideoDecoder.instances[0].state).toBe('closed');
    expect(await decoder.decode(keyframe(), BOX)).toBeNull();
    expect(FakeVideoDecoder.instances).toHaveLength(1);
  });
});
