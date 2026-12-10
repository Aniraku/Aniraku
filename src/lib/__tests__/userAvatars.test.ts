import { describe, expect, it } from 'vitest';
import {
  avatarUploadIsWithinLimit,
  AVATAR_MAX_BYTES,
  privateAvatarPath,
} from '../userAvatars';
// Pure contracts shared with the Android app (lib/user-avatar-paths.ts) —
// these tests pin the privacy/size rules so a website drift can't break the
// app's expectations (or vice versa).

describe('privateAvatarPath (shared with the app)', () => {
  it('scopes the object under the owner uid as a dated .jpg', () => {
    const path = privateAvatarPath('abc-123', 1700000000000);
    expect(path).toBe('abc-123/avatar-1700000000000.jpg');
  });

  it('rejects an empty uid — an upload requires a signed-in account', () => {
    expect(() => privateAvatarPath('')).toThrow(/signed-in account/i);
    expect(() => privateAvatarPath('   ')).toThrow(/signed-in account/i);
  });
});

describe('avatarUploadIsWithinLimit', () => {
  it('accepts positive bytes up to the shared 2 MB bucket ceiling', () => {
    expect(avatarUploadIsWithinLimit(1)).toBe(true);
    expect(avatarUploadIsWithinLimit(AVATAR_MAX_BYTES)).toBe(true);
    expect(AVATAR_MAX_BYTES).toBe(2 * 1024 * 1024);
  });

  it('rejects zero, negatives, and anything over the ceiling', () => {
    expect(avatarUploadIsWithinLimit(0)).toBe(false);
    expect(avatarUploadIsWithinLimit(-1)).toBe(false);
    expect(avatarUploadIsWithinLimit(AVATAR_MAX_BYTES + 1)).toBe(false);
    expect(avatarUploadIsWithinLimit(Number.NaN)).toBe(false);
    expect(avatarUploadIsWithinLimit(Number.POSITIVE_INFINITY)).toBe(false);
  });
});
