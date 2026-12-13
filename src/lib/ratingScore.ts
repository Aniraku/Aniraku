// Episode rating arithmetic, and what the viewer is told when an episode
// rating pushes a series score to a connected provider. MyAnimeList and
// AniList each take one whole-number score per anime, so the score sent is
// the average of the viewer's episode ratings, rounded.

type Ratings = Record<number | string, number>;

function validScores(ratings: Ratings): number[] {
  return Object.values(ratings)
    .map((s) => Math.round(Number(s)))
    .filter((s) => Number.isInteger(s) && s >= 1 && s <= 10);
}

/** Mean of the episode ratings, or null when there are none. */
export function meanRating(ratings: Ratings): number | null {
  const scores = validScores(ratings);
  if (!scores.length) return null;
  return scores.reduce((total, score) => total + score, 0) / scores.length;
}

/** Mean rounded to a whole number: the score a provider is given. */
export function roundedRating(ratings: Ratings): number | null {
  const mean = meanRating(ratings);
  return mean === null ? null : Math.round(mean);
}

/**
 * The confirmation shown after an episode is rated: the rating just given,
 * and the series score that went to `providers`. Where the average rounds to
 * something other than the episode's own rating it says so, since "10/10
 * synced" after rating an episode 8 reads as though the wrong score was sent.
 */
export function syncedScoreMessage(
  ratings: Ratings,
  episode: number,
  score: number,
  providers: readonly string[],
): string {
  const mean = meanRating(ratings);
  if (mean === null || !providers.length)
    return `Episode ${episode} rated ${score}/10.`;
  const sent = Math.round(mean);
  const rated = `Episode ${episode} rated ${score}/10`;

  const to = providers.join(' & ');
  // 9.96 reads as 10.0 once trimmed to a decimal, so it is a whole number.
  if (mean === sent || Math.round(mean * 10) / 10 === sent) {
    return `${rated} · series score ${sent}/10 synced to ${to}`;
  }
  const average = Math.round(mean * 10) / 10;
  return `${rated} · series average ${average}, synced as ${sent}/10 to ${to}`;
}
