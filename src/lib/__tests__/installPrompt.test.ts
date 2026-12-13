import { describe, expect, it } from 'vitest';
import {
  FIRST_VISIT_DELAY_SECONDS,
  type InstallHistory,
  RETURNING_DELAY_SECONDS,
  dayKey,
  installPromptAllowedOn,
  installPromptDelay,
  readInstallHistory,
  withDismissal,
  withVisit,
} from '../installPrompt';

const DAY = 24 * 60 * 60 * 1000;
const NOW = Date.UTC(2026, 11, 13, 18);
const TODAY = '2026-12-13';
const returning: InstallHistory = {
  days: ['2026-12-01'],
  dismissals: 0,
  dismissedAt: null,
};
const firstEver: InstallHistory = {
  days: [],
  dismissals: 0,
  dismissedAt: null,
};

describe('dayKey', () => {
  it('pads the month and day', () => {
    expect(dayKey(new Date(2026, 0, 5))).toBe('2026-01-05');
    expect(dayKey(new Date(2026, 11, 13))).toBe(TODAY);
  });
});

describe('installPromptDelay', () => {
  it('leaves a first visit alone until it has lasted a while', () => {
    expect(installPromptDelay(firstEver, TODAY, NOW)).toBe(
      FIRST_VISIT_DELAY_SECONDS,
    );
    expect(FIRST_VISIT_DELAY_SECONDS).toBeGreaterThan(60);
  });

  it('offers early to someone who has been here before', () => {
    expect(installPromptDelay(returning, TODAY, NOW)).toBe(
      RETURNING_DELAY_SECONDS,
    );
  });

  it('counts the first visit as over only on a later day', () => {
    const earlierToday = withVisit(firstEver, TODAY);
    expect(installPromptDelay(earlierToday, TODAY, NOW)).toBe(
      FIRST_VISIT_DELAY_SECONDS,
    );
  });

  it('waits two weeks after the card was closed', () => {
    const closed = withDismissal(returning, NOW - 3 * DAY);
    expect(installPromptDelay(closed, TODAY, NOW)).toBeNull();
    expect(installPromptDelay(closed, TODAY, NOW + 14 * DAY)).toBe(
      RETURNING_DELAY_SECONDS,
    );
  });

  it('gives up once it has been closed a few times', () => {
    let history = returning;
    for (let i = 0; i < 3; i += 1) history = withDismissal(history, NOW);
    expect(installPromptDelay(history, TODAY, NOW + 400 * DAY)).toBeNull();
  });

  it('is not held up by a clock that has moved backwards', () => {
    const closed = withDismissal(returning, NOW + 5 * DAY);
    expect(installPromptDelay(closed, TODAY, NOW)).toBe(
      RETURNING_DELAY_SECONDS,
    );
  });
});

describe('withVisit', () => {
  it('notes the day once', () => {
    const once = withVisit(firstEver, TODAY);
    expect(withVisit(once, TODAY)).toBe(once);
  });

  it('keeps only the most recent days', () => {
    let history = firstEver;
    for (let i = 1; i <= 40; i += 1) {
      const date = i <= 31 ? i : i - 31;
      const month = i <= 31 ? '01' : '02';
      history = withVisit(
        history,
        `2026-${month}-${String(date).padStart(2, '0')}`,
      );
    }
    expect(history.days).toHaveLength(30);
    expect(history.days[history.days.length - 1]).toBe('2026-02-09');
  });
});

describe('readInstallHistory', () => {
  it('starts over from nothing or an unreadable save', () => {
    for (const raw of [null, '', '{not json', '42', '"text"', '[]', 'null']) {
      expect(readInstallHistory(raw)).toEqual(firstEver);
    }
  });

  it('reads a save back', () => {
    const saved = JSON.stringify(withDismissal(withVisit(returning, TODAY), 7));
    expect(readInstallHistory(saved)).toEqual({
      days: ['2026-12-01', TODAY],
      dismissals: 1,
      dismissedAt: 7,
    });
  });

  it('drops whatever is malformed instead of trusting it', () => {
    expect(
      readInstallHistory(
        JSON.stringify({
          days: ['yesterday', TODAY, 5],
          dismissals: -3,
          dismissedAt: 'soon',
        }),
      ),
    ).toEqual({ days: [TODAY], dismissals: 0, dismissedAt: null });
  });
});

describe('installPromptAllowedOn', () => {
  it('keeps the card off the player and the sign-in screens', () => {
    for (const path of ['/', '/movies', '/search?q=naruto', '/info/123']) {
      expect(installPromptAllowedOn(path)).toBe(true);
    }
    for (const path of [
      '/watch',
      '/watch/123',
      '/login',
      '/signup',
      '/auth/new-password',
    ]) {
      expect(installPromptAllowedOn(path)).toBe(false);
    }
  });
});
