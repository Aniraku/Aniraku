import { describe, expect, it } from 'vitest';
import { meanRating, roundedRating, syncedScoreMessage } from '../ratingScore';

describe('meanRating', () => {
  it('is the mean of every episode rated so far', () => {
    expect(meanRating({ 1: 10, 2: 10, 3: 10, 4: 8 })).toBe(9.5);
    expect(meanRating({ 1: 7, 2: 8 })).toBe(7.5);
  });

  it('skips values that are not a rating', () => {
    expect(meanRating({ 1: 8, 2: 0, 3: 11, 4: Number.NaN })).toBe(8);
  });

  it('is nothing before an episode is rated', () => {
    expect(meanRating({})).toBeNull();
    expect(meanRating({ 1: 0 })).toBeNull();
  });
});

describe('roundedRating', () => {
  it('rounds to the whole number a provider accepts', () => {
    expect(roundedRating({ 1: 10, 2: 10, 3: 10, 4: 8 })).toBe(10);
    expect(roundedRating({ 1: 7, 2: 8 })).toBe(8);
    expect(roundedRating({})).toBeNull();
  });
});

describe('syncedScoreMessage', () => {
  it('names the rating just given, not only the series score', () => {
    expect(syncedScoreMessage({ 1: 8 }, 1, 8, ['MyAnimeList'])).toBe(
      'Episode 1 rated 8/10 · series score 8/10 synced to MyAnimeList',
    );
  });

  it('explains a series score that differs from the episode rating', () => {
    expect(
      syncedScoreMessage({ 1: 10, 2: 10, 3: 10, 4: 8 }, 4, 8, ['MyAnimeList']),
    ).toBe(
      'Episode 4 rated 8/10 · series average 9.5, synced as 10/10 to MyAnimeList',
    );
  });

  it('trims the average to one decimal', () => {
    expect(syncedScoreMessage({ 1: 7, 2: 8, 3: 8 }, 3, 8, ['AniList'])).toBe(
      'Episode 3 rated 8/10 · series average 7.7, synced as 8/10 to AniList',
    );
  });

  it('does not dress a whole number up as a fraction', () => {
    // Twenty tens and a nine average 9.95: a 10 once rounded, and 10.0 at
    // one decimal, so there is no fraction worth spelling out.
    const ratings = Object.fromEntries(
      Array.from({ length: 21 }, (_, i) => [i + 1, i === 20 ? 9 : 10]),
    );
    expect(meanRating(ratings)).toBeGreaterThan(9.95);
    expect(syncedScoreMessage(ratings, 21, 9, ['MyAnimeList'])).toBe(
      'Episode 21 rated 9/10 · series score 10/10 synced to MyAnimeList',
    );
  });

  it('joins both providers', () => {
    expect(syncedScoreMessage({ 1: 8 }, 1, 8, ['MyAnimeList', 'AniList'])).toBe(
      'Episode 1 rated 8/10 · series score 8/10 synced to MyAnimeList & AniList',
    );
  });

  it('still confirms the rating with nothing to sync to', () => {
    expect(syncedScoreMessage({ 1: 8 }, 1, 8, [])).toBe(
      'Episode 1 rated 8/10.',
    );
  });
});
