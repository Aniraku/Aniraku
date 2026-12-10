import { useEffect, useState } from 'react';
import {
  MdCheck,
  MdCheckBoxOutlineBlank,
  MdFullscreen,
  MdPhotoCamera,
  MdPictureInPictureAlt,
  MdPlayArrow,
  MdSettings,
  MdSkipNext,
  MdSkipPrevious,
  MdTheaters,
  MdVolumeUp,
} from 'react-icons/md';

/** What the shell is waiting on — drives the delayed reassurance hint. */
export type PlayerLoadingPhase = 'episodes' | 'sources' | 'playback';

const PHASE_HINT: Record<PlayerLoadingPhase, string> = {
  episodes: 'Loading episodes…',
  sources: 'Finding sources…',
  playback: 'Preparing playback…',
};

/**
 * The real player's frame while the source list is still being fetched.
 *
 * It intentionally mirrors ArtPlayer's dimensions and chrome (16:9 stage +
 * the 2.1rem action row) so the switch to the live player has no layout
 * shift. The episode still fades in once decoded (a raw <img> pop on a slow
 * thumbnail reads as a broken stage), and a CSS-delayed phase hint reassures
 * the viewer after a few seconds that waiting is expected — no JS timers,
 * so reduced-motion still shows the hint statically.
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

  return (
    <div
      className='watchPlayerLoading'
      role='status'
      aria-label='Loading video player'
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
        <div className='watchPlayerLoadingScrim' aria-hidden='true' />
        <div className='watchPlayerLoadingSpinner' aria-hidden='true' />
        <span className='watchPlayerLoadingHint' aria-hidden='true'>
          {PHASE_HINT[phase]}
        </span>

        <div className='watchPlayerLoadingBottom' aria-hidden='true'>
          <div className='watchPlayerLoadingProgress'>
            <span className='watchPlayerLoadingProgressFill' />
          </div>
          <div className='watchPlayerLoadingControls'>
            <div className='watchPlayerLoadingPill watchPlayerLoadingPill--left'>
              <span className='watchPlayerLoadingPlay'>
                <MdPlayArrow />
              </span>
              <MdSkipPrevious className='watchPlayerLoadingIcon' />
              <MdSkipNext className='watchPlayerLoadingIcon' />
              <MdVolumeUp className='watchPlayerLoadingIcon' />
              <span className='watchPlayerLoadingTime'>0:00 / 0:00</span>
            </div>
            <div className='watchPlayerLoadingPill watchPlayerLoadingPill--right'>
              <MdPictureInPictureAlt className='watchPlayerLoadingIcon' />
              <MdPhotoCamera className='watchPlayerLoadingIcon' />
              <MdSettings className='watchPlayerLoadingIcon' />
              <MdTheaters className='watchPlayerLoadingIcon' />
              <MdFullscreen className='watchPlayerLoadingIcon' />
            </div>
          </div>
        </div>
      </div>

      <div className='player-menu watchPlayerLoadingMenu' aria-hidden='true'>
        <span className='watchPlayerLoadingMenuChip'>
          <MdCheck /> Autoplay
        </span>
        <span className='watchPlayerLoadingMenuChip'>
          <MdCheck /> Auto Skip
        </span>
        <span className='watchPlayerLoadingMenuChip'>
          <MdCheck /> Auto Next
        </span>
        <span className='watchPlayerLoadingMenuChip'>
          <MdCheckBoxOutlineBlank /> Lights On
        </span>
      </div>
    </div>
  );
};

export default PlayerLoading;
