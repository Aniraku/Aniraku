// AniList files every title under the season it starts in: WINTER Jan–Mar,
// SPRING Apr–Jun, SUMMER Jul–Sep, FALL Oct–Dec. Winter is the season that
// opens the calendar, so the season after a FALL one always belongs to the
// next year (FALL 2026 → WINTER 2027). December is a FALL month here even
// though the site's own calendar calls it winter.

export type AniListSeason = 'WINTER' | 'SPRING' | 'SUMMER' | 'FALL';

const SEASONS: readonly AniListSeason[] = [
  'WINTER',
  'SPRING',
  'SUMMER',
  'FALL',
];

export interface UpcomingSeason {
  season: AniListSeason;
  year: number;
}

/** The season after the one `date` falls in, and the year it starts in. */
export function getUpcomingSeason(date: Date = new Date()): UpcomingSeason {
  const current = Math.floor(date.getMonth() / 3);
  const next = (current + 1) % SEASONS.length;
  return {
    season: SEASONS[next],
    year: date.getFullYear() + (next === 0 ? 1 : 0),
  };
}
