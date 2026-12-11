import { useEffect, useState } from 'react';

/** Which phase of the boot the shell is describing. The visible treatment
 * never changes between phases: the shell is meant to look like the player
 * itself, not like a loading screen announcing phases. */
export type PlayerLoadingPhase = 'episodes' | 'sources' | 'playback';

const PHASE_HINT: Record<PlayerLoadingPhase, string> = {
  episodes: 'Loading episodes…',
  sources: 'Connecting to a source…',
  playback: 'Preparing playback…',
};

/**
 * Posters already decoded this session (warmed by Watch or shown by an
 * earlier shell). A remounted shell must render the still at full opacity
 * immediately, never replay the fade-in over a picture already on screen.
 */
const decodedPosters = new Set<string>();

/** Watch warms the still ahead of time; registering it here lets the next
 * shell render it at full opacity on first paint (no fade, no flash). */
export function markPosterDecoded(src: string | undefined): void {
  if (src) decodedPosters.add(src);
}

/**
 * The player's holding frame while episodes and sources are resolved.
 *
 * One instance, mounted for the whole boot: it renders as the stage
 * OVER the live player (pointer-events: none), so the gate → player
 * transition is a mount underneath it, not a component swap. The still
 * is full-frame and unfiltered — the SAME treatment as the native
 * poster it replaces (that layer is suppressed while the shell lives,
 * so exactly one copy of the still is ever on screen) — and the only
 * other element is one small status line in the bottom-left corner,
 * where the player's own chrome sits. No title card, no centred
 * loader, no progress bar, and no episode number in the copy: the
 * status says only what the boot is waiting on, in that phase's words.
 *
 * Geometry is owned by the caller: this shell fills its container
 * (100% width, aspect-ratio stage) and the caller reserves the player's
 * action-menu row below the stage. That keeps one DOM node from "finding
 * sources" through first frame, so nothing remounts, re-decodes or
 * re-fades mid-boot.
 */
export const PlayerLoading = ({
  poster,
  phase = 'playback',
  title,
  aspectRatio,
}: {
  poster?: string;
  phase?: PlayerLoadingPhase;
  title?: string;
  /** Live viewport ratio ('16 / 9' / '21 / 9') — keeps the frame identical. */
  aspectRatio?: string;
}) => {
  const [posterLoaded, setPosterLoaded] = useState(
    () => !!poster && decodedPosters.has(poster),
  );

  // Poster changes (episode switch) re-arm the fade ONLY when the new
  // still has not been decoded yet — a warmed still swaps in instantly,
  // with no black flash and no repeated fade.
  useEffect(() => {
    setPosterLoaded(!!poster && decodedPosters.has(poster));
  }, [poster]);

  const hint = PHASE_HINT[phase];
  const status = hint;
  const label = title ? `${title}: ${status}` : status;

  return (
    <div className='watchPlayerLoading' role='status' aria-label={label}>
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
            decoding='sync'
            fetchPriority='high'
            onLoad={() => {
              if (poster) decodedPosters.add(poster);
              setPosterLoaded(true);
            }}
          />
        ) : null}
        <div className='watchPlayerLoadingStatus' aria-hidden='true'>
          <span className='watchPlayerLoadingSpinner' />
          <span className='watchPlayerLoadingHint'>{status}</span>
        </div>
      </div>
    </div>
  );
};

export default PlayerLoading;
