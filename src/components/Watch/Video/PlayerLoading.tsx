import { useEffect, useState } from 'react';

/** What the shell is waiting on — drives the visible phase line. */
export type PlayerLoadingPhase = 'episodes' | 'sources' | 'playback';

const PHASE_HINT: Record<PlayerLoadingPhase, string> = {
  episodes: 'Loading episodes…',
  sources: 'Finding the best source…',
  playback: 'Preparing playback…',
};

/**
 * The player's holding frame while episodes and sources are resolved.
 *
 * It keeps the real player's 16:9 footprint (so the switch to ArtPlayer
 * does not move the page) but drops the fake control chrome: a blurred
 * episode still, one ember ring, the current phase in plain language, and
 * an indeterminate hairline. There is no invented percentage and no
 * countdown, because the source fan-out cannot report either honestly.
 */
export const PlayerLoading = ({
  poster,
  phase = 'playback',
}: {
  poster?: string;
  phase?: PlayerLoadingPhase;
}) => {
  const [posterLoaded, setPosterLoaded] = useState(false);

  // Poster changes (episode switch) re-arm the fade — a stale loaded flag
  // must not reveal a not-yet-decoded new image.
  useEffect(() => {
    setPosterLoaded(false);
  }, [poster]);

  const hint = PHASE_HINT[phase];

  return (
    <div
      className='watchPlayerLoading'
      role='status'
      aria-live='polite'
      aria-label={hint}
    >
      <div className='watchPlayerLoadingStage'>
        {poster ? (
          <img
            className={`watchPlayerLoadingPoster${
              posterLoaded ? ' is-loaded' : ''
            }`}
            src={poster}
            alt=''
            decoding='async'
            fetchPriority='high'
            onLoad={() => setPosterLoaded(true)}
          />
        ) : null}
        <div className='watchPlayerLoadingVeil' aria-hidden='true' />
        <div className='watchPlayerLoadingCenter'>
          <span className='watchPlayerLoadingSpinner' aria-hidden='true' />
          <span className='watchPlayerLoadingHint'>{hint}</span>
        </div>
        <div className='watchPlayerLoadingTrack' aria-hidden='true'>
          <span className='watchPlayerLoadingFill' />
        </div>
      </div>
    </div>
  );
};

export default PlayerLoading;
