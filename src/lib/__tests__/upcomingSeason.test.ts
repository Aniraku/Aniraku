import { describe, expect, it } from 'vitest';
import { getUpcomingSeason } from '../upcomingSeason';

// The season that follows each month of 2026, on AniList's calendar.
const AFTER_MONTH = [
  ['SPRING', 2026],
  ['SPRING', 2026],
  ['SPRING', 2026],
  ['SUMMER', 2026],
  ['SUMMER', 2026],
  ['SUMMER', 2026],
  ['FALL', 2026],
  ['FALL', 2026],
  ['FALL', 2026],
  ['WINTER', 2027],
  ['WINTER', 2027],
  ['WINTER', 2027],
] as const;

describe('getUpcomingSeason', () => {
  it.each(AFTER_MONTH.map((expected, month) => ({ month, expected })))(
    'asks for $expected after month $month',
    ({ month, expected }) => {
      expect(getUpcomingSeason(new Date(2026, month, 15))).toEqual({
        season: expected[0],
        year: expected[1],
      });
    },
  );

  it('rolls the year over at the season that opens the next one', () => {
    expect(getUpcomingSeason(new Date(2027, 11, 31))).toEqual({
      season: 'WINTER',
      year: 2028,
    });
    expect(getUpcomingSeason(new Date(2027, 0, 1))).toEqual({
      season: 'SPRING',
      year: 2027,
    });
  });
});
