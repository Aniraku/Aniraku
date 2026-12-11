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
 * It keeps the real player's footprint — the same aspect ratio as the live
 * viewport, plus the 2.1rem action-menu row the player renders below it —
 * so mounting ArtPlayer underneath never moves the page. During the
 * hand-off the shell covers only the video frame (never the menu), freezes
 * its poster still, and dissolves while the first frame is already PAINTED
 * behind it, so the poster → video switch reads as one continuous picture:
 * no flash, no scale pop, no late layout shift.
 *
 * It carries no invented percentage or countdown, because the source
 * fan-out cannot report either honestly.
 */
export const PlayerLoading = ({
  poster,
  phase = 'playback',
  title,
  episodeLabel,
  aspectRatio,
  menuSpacer = false,
}: {
  poster?: string;
  phase?: PlayerLoadingPhase;
  title?: string;
  episodeLabel?: string;
  /** Live viewport ratio ('16 / 9' / '21 / 9') — keeps the frame identical. */
  aspectRatio?: string;
  /** Reserve the player's 2.1rem action-menu row below the stage. */
  menuSpacer?: boolean;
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
      <div
        className='watchPlayerLoadingStage'
        style={aspectRatio ? { aspectRatio } : undefined}
      >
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
      {menuSpacer ? (
        <div className='watchPlayerLoadingMenuSpacer' aria-hidden='true' />
      ) : null}
    </div>
  );
};

export default PlayerLoading;
