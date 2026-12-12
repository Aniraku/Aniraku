// Keyframe decoder for the hover storyboard.
//
// One VideoDecoder for the whole session. A fresh decoder per thumbnail costs
// ~50ms in create/configure/teardown alone; kept warm, a decode is a few
// milliseconds. The catch: streams with B-frames park a lone keyframe in the
// decoder's reorder buffer and emit nothing until it is flushed, so every
// decode here is decode + flush.

export interface KeyframeDecoder {
  /**
   * Decodes one self-contained keyframe into a bitmap that covers `size`
   * (aspect preserved, never upscaled past the source). Resolves null when the
   * decoder produced no frame for the keyframe.
   */
  decode(
    keyframe: { data: Uint8Array; config: VideoDecoderConfig },
    size: { width: number; height: number },
  ): Promise<ImageBitmap | null>;
  dispose(): void;
}

function configKey(config: VideoDecoderConfig): string {
  const description = config.description;
  let descriptionKey = '';
  if (description) {
    const view = ArrayBuffer.isView(description)
      ? new Uint8Array(
          description.buffer,
          description.byteOffset,
          description.byteLength,
        )
      : new Uint8Array(description);
    descriptionKey = `${view.byteLength}:${String.fromCharCode(...view.subarray(0, 16))}`;
  }
  return `${config.codec}|${config.codedWidth}x${config.codedHeight}|${descriptionKey}`;
}

/**
 * Chromium drops colour metadata that is only partly filled in, which shifts
 * the picture; Mediabunny fills the same gaps with the same defaults.
 */
function withCompleteColorSpace(
  config: VideoDecoderConfig,
): VideoDecoderConfig {
  const space = config.colorSpace ?? {};
  return {
    ...config,
    colorSpace: {
      primaries: space.primaries ?? 'bt709',
      matrix: space.matrix ?? 'bt709',
      transfer: space.transfer ?? 'bt709',
      fullRange: space.fullRange ?? false,
    },
  };
}

function bitmapSize(
  frame: VideoFrame,
  size: { width: number; height: number },
) {
  const width = frame.displayWidth || frame.codedWidth || size.width;
  const height = frame.displayHeight || frame.codedHeight || size.height;
  const scale = Math.min(1, Math.max(size.width / width, size.height / height));
  return {
    resizeWidth: Math.max(1, Math.round(width * scale)),
    resizeHeight: Math.max(1, Math.round(height * scale)),
  };
}

/** Null when this browser has no WebCodecs video decoder to hand out. */
export function createWebCodecsKeyframeDecoder(): KeyframeDecoder | null {
  const VideoDecoderClass = (
    globalThis as { VideoDecoder?: typeof VideoDecoder }
  ).VideoDecoder;
  const EncodedVideoChunkClass = (
    globalThis as { EncodedVideoChunk?: typeof EncodedVideoChunk }
  ).EncodedVideoChunk;
  if (
    !VideoDecoderClass ||
    !EncodedVideoChunkClass ||
    typeof VideoDecoderClass.isConfigSupported !== 'function'
  ) {
    return null;
  }

  let decoder: VideoDecoder | null = null;
  let frames: VideoFrame[] = [];
  let configuredKey = '';
  let disposed = false;
  let nextTimestamp = 1;
  // Decodes share one decoder, so they take turns.
  let turn: Promise<unknown> = Promise.resolve();

  const release = () => {
    try {
      decoder?.close();
    } catch {
      // already closed by a decode error
    }
    for (const frame of frames) frame.close();
    frames = [];
    decoder = null;
    configuredKey = '';
  };

  const configure = async (
    config: VideoDecoderConfig,
  ): Promise<VideoDecoder> => {
    const key = configKey(config);
    if (decoder?.state === 'configured' && key === configuredKey)
      return decoder;
    release();
    const full = withCompleteColorSpace(config);
    const support = await VideoDecoderClass.isConfigSupported(full);
    if (!support.supported) throw new Error(`decoder rejects ${config.codec}`);
    const instance = new VideoDecoderClass({
      output: (frame) => frames.push(frame),
      error: () => {
        // The decoder closes itself; the failing decode sees flush() reject.
      },
    });
    // Software is the faster path for a single small frame and leaves the
    // hardware decoder to playback.
    instance.configure({
      ...full,
      optimizeForLatency: true,
      hardwareAcceleration: 'prefer-software',
    });
    decoder = instance;
    configuredKey = key;
    return instance;
  };

  const decodeOne = async (
    instance: VideoDecoder,
    data: Uint8Array,
    size: { width: number; height: number },
  ): Promise<ImageBitmap | null> => {
    for (const frame of frames) frame.close();
    frames = [];
    // Timestamps pair the frame with its chunk, and must keep rising.
    const timestamp = nextTimestamp;
    nextTimestamp += 1_000_000;
    instance.decode(
      new EncodedVideoChunkClass({ type: 'key', timestamp, data }),
    );
    await instance.flush();
    const frame =
      frames.find((candidate) => candidate.timestamp === timestamp) ?? null;
    for (const other of frames) {
      if (other !== frame) other.close();
    }
    frames = [];
    if (!frame) return null;
    try {
      return await createImageBitmap(frame, {
        ...bitmapSize(frame, size),
        resizeQuality: 'low',
      });
    } finally {
      frame.close();
    }
  };

  return {
    decode(keyframe, size) {
      const run = async () => {
        if (disposed) return null;
        const instance = await configure(keyframe.config);
        if (disposed) return null;
        try {
          return await decodeOne(instance, keyframe.data, size);
        } catch (error) {
          release();
          throw error;
        }
      };
      const result = turn.then(run);
      turn = result.then(
        () => undefined,
        () => undefined,
      );
      return result;
    },
    dispose() {
      disposed = true;
      release();
    },
  };
}
