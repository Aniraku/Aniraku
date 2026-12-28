import { describe, expect, it } from 'vitest';
import { alignTs } from '../hlsDownload';

// A fake MPEG-TS body: packets of 188 bytes, each led by the 0x47 sync byte.
function tsPackets(count: number): Uint8Array {
  const buf = new Uint8Array(count * 188);
  for (let i = 0; i < count; i += 1) buf[i * 188] = 0x47;
  return buf;
}

describe('alignTs', () => {
  it('accepts a clean 188-byte grid', () => {
    const buf = tsPackets(4);
    expect(alignTs(buf)).toEqual(buf);
  });

  it('trims a partial trailing packet', () => {
    const buf = new Uint8Array(4 * 188 + 17);
    buf.set(tsPackets(4));
    const aligned = alignTs(buf);
    expect(aligned?.length).toBe(4 * 188);
  });

  it('re-aligns a body shifted by a stray leading byte', () => {
    const shifted = new Uint8Array(4 * 188 + 5);
    shifted.set(tsPackets(4), 5);
    const aligned = alignTs(shifted);
    expect(aligned?.length).toBe(4 * 188);
    expect(aligned?.[0]).toBe(0x47);
    expect(aligned?.[188]).toBe(0x47);
  });

  it('rejects a body with no packet grid', () => {
    expect(alignTs(new Uint8Array(1000))).toBeNull();
    expect(alignTs(new Uint8Array(0))).toBeNull();
  });
});
