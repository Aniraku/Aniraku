import { describe, expect, it } from 'vitest';
import {
  syncProviderStatus,
  TOKEN_EXPIRED_MESSAGE,
  tokenHealth,
  tokenIsExpired,
} from '../providerTokenHealth';

const DAY = 86400;

describe('syncProviderStatus', () => {
  it('normalizes every unset field', () => {
    expect(syncProviderStatus(undefined)).toEqual({
      connected: false,
      username: '',
      reason: '',
      expiresAt: 0,
    });
    expect(
      syncProviderStatus({
        connected: true,
        username: 'ichigo',
        expires_at: 12345,
      }),
    ).toEqual({
      connected: true,
      username: 'ichigo',
      reason: '',
      expiresAt: 12345,
    });
  });
});

describe('tokenIsExpired', () => {
  it('is false when the backend reported no expiry', () => {
    expect(tokenIsExpired(0)).toBe(false);
  });

  it('is true once past expiry, false while time remains', () => {
    const nowSec = Date.now() / 1000;
    expect(tokenIsExpired(nowSec - 60)).toBe(true);
    expect(tokenIsExpired(nowSec + DAY)).toBe(false);
  });
});

describe('tokenHealth (Settings/Library parity line)', () => {
  it('reports months when far out', () => {
    expect(tokenHealth(Date.now() / 1000 + 45 * DAY)).toBe('token valid ~1mo');
  });

  it('reports days while counting down', () => {
    expect(tokenHealth(Date.now() / 1000 + 3 * DAY)).toBe(
      'token expires in 3d',
    );
  });

  it('uses the exact expired copy users saw in Settings', () => {
    expect(tokenHealth(Date.now() / 1000 - 60)).toBe(TOKEN_EXPIRED_MESSAGE);
    expect(TOKEN_EXPIRED_MESSAGE).toContain('token expired');
  });

  it('is empty when no expiry was reported', () => {
    expect(tokenHealth(0)).toBe('');
  });
});
