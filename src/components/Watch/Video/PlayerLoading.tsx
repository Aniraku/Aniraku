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
 * does not move the page), but the stage is a designed moment rather than a
 * placeholder: the episode still drifts slowly behind a cinematic scrim,
 * the title and current phase sit under a branded ember loader, and one
 * indeterminate hairline runs along the bottom. No invented percentage, no
 * countdown, no fake control chrome.
 */
export const PlayerLoading = ({
  poster,
  phase = 'playback',
  title,
  episodeLabel,
}: {
  poster?: string;
  phase?: PlayerLoadingPhase;
  title?: string;
  episodeLabel?: string;
}) => {
  const [posterLoaded, setPosterLoaded] = useState(false);

  // Poster changes (episode switch) re-arm the fade — a stale loaded flag
  // must not reveal a not-yet-decoded new image.
  useEffect(() => {
    setPosterLoaded(false);
  }, [poster]);

  const hint = PHASE_HINT[phase];
  const status = [episodeLabel, hint].filter(Boolean).join(' · ');

  return (
    <div
      className='watchPlayerLoading'
      role='status'
      aria-live='polite'
      aria-label={title ? `${title}: ${status}` : status}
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
          <span className='watchPlayerLoadingMark' aria-hidden='true'>
            <span className='watchPlayerLoadingRing' />
            <span className='watchPlayerLoadingCore' />
          </span>
          {title ? (
            <span className='watchPlayerLoadingTitle'>{title}</span>
          ) : null}
          <span className='watchPlayerLoadingHint'>{status}</span>
        </div>
        <div className='watchPlayerLoadingTrack' aria-hidden='true'>
          <span className='watchPlayerLoadingFill' />
        </div>
      </div>
    </div>
  );
};

export default PlayerLoading;
