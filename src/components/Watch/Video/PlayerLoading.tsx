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

/**
 * The real player's frame while the source list is still being fetched.
 *
 * It intentionally mirrors ArtPlayer's dimensions and chrome (16:9 stage +
 * the 2.1rem action row) so the switch to the live player has no layout
 * shift. The episode still is the first frame; the timer reads 0:00 / 0:00
 * until the stream actually arrives.
 */
export const PlayerLoading = ({ poster }: { poster?: string }) => (
  <div
    className='watchPlayerLoading'
    role='status'
    aria-label='Loading video player'
  >
    <div className='watchPlayerLoadingStage'>
      {poster ? (
        <img
          className='watchPlayerLoadingPoster'
          src={poster}
          alt=''
          decoding='async'
        />
      ) : null}
      <div className='watchPlayerLoadingScrim' aria-hidden='true' />
      <div className='watchPlayerLoadingSpinner' aria-hidden='true' />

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

export default PlayerLoading;
