import React, {
  useState,
  useMemo,
  useCallback,
  useEffect,
  useRef,
} from 'react';
import styled from 'styled-components';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import {
  faPlay,
  faThList,
  faTh,
  faSearch,
  faImage,
  faEye,
  faEyeSlash,
} from '@fortawesome/free-solid-svg-icons';
import {
  FaClosedCaptioning,
  FaMicrophone,
} from 'react-icons/fa';
import type { Episode } from '../../hooks/animeInterface';
import { subscribeToWatchHistory } from '../../lib/watchHistory';
import ThemedSelect from '../ThemedSelect';

// "Hide Spoilers" preference — blocks episode images behind a HIDDEN SPOILER
// overlay. StoredSettings keeps it internal to the settings record (the
// public useSettings shape doesn't expose it), so EpisodeList reads and
// merge-writes `aniraku:settings` → .settings.hideSpoiler directly, using
// the same record and key the provider persists.
function readHideSpoilerPref(): boolean {
  try {
    const raw = localStorage.getItem('aniraku:settings');
    if (raw) {
      const record = JSON.parse(raw);
      const value = record?.settings?.hideSpoiler;
      if (typeof value === 'boolean') return value;
    }
  } catch {
    // Malformed record — fall through to the default.
  }
  return false; // LIVE_DEFAULTS.hideSpoiler = !1
}

function writeHideSpoilerPref(value: boolean): void {
  try {
    const raw = localStorage.getItem('aniraku:settings');
    const record = (raw ? JSON.parse(raw) : {}) || {};
    if (typeof record !== 'object') return;
    const settings =
      record.settings && typeof record.settings === 'object'
        ? record.settings
        : {};
    record.settings = { ...settings, hideSpoiler: value };
    localStorage.setItem('aniraku:settings', JSON.stringify(record));
    // Tell the rest of the watch page (episode title/description) so the
    // spoiler toggle hides text too, not just the thumbnails.
    window.dispatchEvent(
      new CustomEvent('aniraku:hide-spoiler', { detail: { value } }),
    );
  } catch {
    // Storage unavailable — the toggle still applies in-session.
  }
}

// Pause contract: the unified writer (lib/watchEvents) owns the
// history-paused check — checkmark state still updates in-session while
// paused, storage never does.

interface Props {
  animeId: string | undefined;
  episodes: Episode[];
  selectedEpisodeId: string;
  onEpisodeSelect: (id: string) => void;
  maxListHeight: string;
  /**
   * Authoritative SERIES total (AniList `episodes`), null when unknown.
   * Drives bookmark COMPLETED derivation — never pass the loaded-list
   * length: a truncated/ongoing list derives false COMPLETED statuses
   * that export to every provider as completed series.
   */
  seriesTotalEpisodes?: number | null;
  /**
   * Whole-anime dub high-water mark (lib/audioTracks): episodes 1..N are
   * PROVEN to have dub servers. Rows at/below the mark show the dub mic
   * icon; above it (or 0 = no dub knowledge) they show sub-only.
   */
  dubEpisodeCount?: number;
}

// Styled components for the episode list — the card language: landscape
// stills with EP chips, watched marks and a quiet meta line (cards mode),
// plus restyled list/number-tile fallbacks.
const ListContainer = styled.div<{ $maxHeight: string }>`
  background-color: transparent;
  color: var(--global-text);
  border: 0;
  border-radius: 0;
  overflow: hidden;
  flex: 1;
  min-height: 0;
  display: flex;
  flex-direction: column;
  max-height: ${({ $maxHeight }) => $maxHeight};
  @media (max-width: 1000px) {
    /* phones/tablets share the same bounded scroller: the old ≤500px block
       re-applied the measured player height here (~193px = 2.5 episodes,
       torn mid-item per the mobile screencast) */
    max-height: 18rem;
  }
`;

const EpisodeGrid = styled.div<{ $isRowLayout: boolean; $isCards: boolean }>`
  display: grid;
  grid-template-columns: ${({ $isRowLayout, $isCards }) =>
    $isRowLayout
      ? '1fr'
      : $isCards
        ? 'repeat(auto-fill, minmax(13rem, 1fr))'
        : 'repeat(auto-fill, minmax(4rem, 1fr))'};
  gap: ${({ $isCards }) => ($isCards ? '0.8rem' : '0.3rem')};
  padding: 0.75rem;
  overflow-x: hidden;
  overflow-y: auto;
  flex-grow: 1;
  min-width: 0;
  overscroll-behavior: contain;
  scrollbar-width: thin;
`;

/* Cards mode: the 16:9 still + overlay chips. */
const Still = styled.div`
  position: relative;
  aspect-ratio: 16 / 9;
  overflow: hidden;
  background-color: var(--surface-3);
  border-radius: 0.55rem;
`;

const StillImg = styled.img`
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  object-fit: cover;
  &.spoiler-hidden {
    filter: blur(8px) brightness(1.5);
  }
`;

const StillPlay = styled.span`
  position: absolute;
  top: 50%;
  left: 50%;
  z-index: var(--z-index-above);
  display: grid;
  place-items: center;
  width: 2.5rem;
  height: 2.5rem;
  font-size: 0.9rem;
  color: var(--global-primary-bg);
  background: var(--global-text);
  border-radius: var(--radius-pill);
  opacity: 0;
  transform: translate(-50%, -50%) scale(0.9);
  transition:
    opacity 0.2s ease-in-out,
    transform 0.2s ease-in-out;
`;

const EpisodeChip = styled.span<{ $selected: boolean }>`
  position: absolute;
  top: 0.4rem;
  left: 0.4rem;
  z-index: var(--z-index-above);
  display: inline-flex;
  align-items: center;
  padding: 0.2rem 0.5rem;
  font-size: 0.66rem;
  font-weight: 700;
  color: ${({ $selected }) =>
    $selected ? 'var(--primary-accent-contrast)' : '#fff'};
  background: ${({ $selected }) =>
    $selected ? 'var(--primary-accent)' : 'rgb(0 0 0 / 62%)'};
  border-radius: 999px;
  text-shadow: none;
`;

const WatchedChip = styled.span`
  position: absolute;
  top: 0.4rem;
  right: 0.4rem;
  z-index: var(--z-index-above);
  display: grid;
  place-items: center;
  width: 1.5rem;
  height: 1.5rem;
  font-size: 0.65rem;
  color: var(--ongoing);
  background: rgb(0 0 0 / 62%);
  border-radius: var(--radius-pill);
`;

const CardMeta = styled.div`
  display: flex;
  gap: 0.4rem;
  align-items: center;
  min-width: 0;
  padding: 0.55rem 0.15rem 0.15rem;
`;

const CardTitle = styled.span`
  min-width: 0;
  overflow: hidden;
  font-size: 0.82rem;
  font-weight: 600;
  letter-spacing: -0.01em;
  text-overflow: ellipsis;
  white-space: nowrap;
`;

const SpoilerOverlay = styled.div`
  position: absolute;
  inset: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  font-size: 0.8rem;
  font-weight: 700;
  color: #fff;
  pointer-events: none;
  background: transparent;
  mix-blend-mode: difference;
  opacity: 0;
  transition: opacity 0.3s ease-in-out;
  &.visible {
    opacity: 1;
  }
`;

const ListItem = styled.button<{
  $isSelected: boolean;
  $isRowLayout: boolean;
  $isWatched: boolean;
}>`
  position: relative;
  display: flex;
  flex-direction: ${({ $isRowLayout }) => ($isRowLayout ? 'row' : 'column')};
  gap: ${({ $isRowLayout }) => ($isRowLayout ? '0.6rem' : '0')};
  padding: ${({ $isRowLayout }) =>
    $isRowLayout ? '0.6rem 0.75rem' : '0.4rem 0'};
  text-align: ${({ $isRowLayout }) => ($isRowLayout ? 'left' : 'center')};
  cursor: pointer;
  justify-content: flex-start;
  align-items: center;
  width: 100%;
  min-width: 0;
  box-sizing: border-box;
  font-family: var(--app-font-family);
  transition:
    padding 0.3s ease-in-out,
    background-color 0.2s ease-in-out;
  animation: popIn 0.3s ease-in-out;
  background-color: ${({ $isSelected, $isWatched }) =>
    $isSelected
      ? $isWatched
        ? 'var(--primary-accent)' // Selected and watched
        : 'var(--primary-accent-bg)' // Selected but not watched
      : $isWatched
        ? 'var(--global-div)' // Not selected but watched
        : 'var(--global-tertiary-bg)'};
  border: none;
  border-radius: var(--radius-sm);
  color: ${({ $isSelected, $isWatched }) =>
    $isSelected
      ? 'var(--global-text)'
      : $isWatched
        ? 'var(--global-text-muted-strong)'
        : 'var(--global-text-muted)'};

  /* Cards mode: the ring is the selection language. */
  &:focus-visible {
    outline: 2px solid var(--primary-accent);
    outline-offset: 2px;
  }

  &[data-variant='card'] {
    padding: 0;
    background: transparent;
    color: var(--global-text);
    outline: 2px solid
      ${({ $isSelected }) => ($isSelected ? 'var(--primary-accent)' : 'transparent')};
    outline-offset: -2px;
    border-radius: 0.55rem;

    ${StillPlay} {
      opacity: ${({ $isSelected }) => ($isSelected ? 1 : 0)};
      transform: translate(-50%, -50%) scale(${({ $isSelected }) => ($isSelected ? 1 : 0.9)});
    }

    @media (hover: hover) and (pointer: fine) {
      &:hover {
        ${StillPlay} {
          opacity: 1;
          transform: translate(-50%, -50%) scale(1);
        }
        ${CardTitle} {
          color: var(--global-text);
        }
      }
    }
  }

  &:hover,
  &:active {
    ${({ $isSelected }) =>
      $isSelected
        ? 'filter: brightness(1.1)'
        : 'background-color: var(--global-button-hover-bg); color: var(--global-text)'};
    padding-left: ${({ $isRowLayout }) => ($isRowLayout ? '1rem' : '')};
  }
`;

// Episode controls bar: flex, gap .5rem, padding .5rem, div-tr background,
// border-bottom.
const ControlsContainer = styled.div`
  display: flex;
  align-items: center;
  gap: 0.55rem;
  background-color: transparent;
  border-bottom: 1px solid var(--line-soft);
  padding: 0.7rem 0.8rem;
`;

const LayoutToggle = styled.button`
  width: 2.35rem;
  height: 2.35rem;
  box-sizing: border-box;
  display: grid;
  place-items: center;
  padding: 0;
  background-color: transparent;
  border: 1px solid var(--global-border-color);
  cursor: pointer;
  color: var(--global-text);
  border-radius: 999px;
  transition:
    background-color 0.15s,
    color 0.15s;

  @media (hover: hover) and (pointer: fine) {
    &:hover {
      background-color: var(--global-button-hover-bg);
    }
  }
  &:active {
    transform: scale(0.9);
  }
`;

// Filter container: flex-1, gap .25rem, padding .5rem, secondary background,
// border, radius.
const SearchContainer = styled.div`
  display: flex;
  flex: 1;
  align-items: center;
  background-color: var(--surface-2);
  border: 1px solid var(--line-soft);
  padding: 0.55rem 0.8rem;
  gap: 0.25rem;
  border-radius: 999px;
`;

const SearchInput = styled.input`
  border: none;
  background-color: transparent;
  color: var(--global-text);
  outline: none;
  width: 100%;

  &::placeholder {
    color: var(--global-text-muted);
  }

  /* iOS Safari zooms the page when focusing text fields below 16px. */
  @media (pointer: coarse) {
    font-size: 16px;
  }
`;

const Icon = styled.div`
  color: var(--global-text);
  opacity: 0.5;
  font-size: 0.8rem;
  transition: opacity 0.2s;

  @media (max-width: 768px) {
    display: none; /* Hide on mobile */
  }
`;

const EpisodeNumber = styled.span`
  flex-shrink: 0;
  min-width: 1.6rem;
  font-variant-numeric: tabular-nums;
  opacity: 0.75;
`;
const EpisodeTitle = styled.span`
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
`;

// Per-episode audio badges (right edge of list/image rows): CC = the sub
// track every released episode carries; mic = the dub track, shown only for
// episodes the whole-anime dub count proves are dubbed.
const AudioBadges = styled.span`
  display: inline-flex;
  gap: 0.35rem;
  align-items: center;
  flex-shrink: 0;
  margin-left: auto;
  padding-right: 0.4rem;
  font-size: 0.8rem;
  opacity: 0.85;

  svg {
    display: block;
  }
`;

// The updated EpisodeList component
export const EpisodeList: React.FC<Props> = ({
  animeId,
  episodes,
  selectedEpisodeId,
  onEpisodeSelect,
  maxListHeight,
  dubEpisodeCount = 0,
}) => {
  // State for interval, layout, user layout preference, search term, and watched episodes
  const episodeGridRef = useRef<HTMLDivElement>(null);
  const episodeRefs = useRef<{ [key: string]: HTMLButtonElement | null }>({});
  const [interval, setInterval] = useState<[number, number]>([0, 99]);
  // Persisted user layout preference (listLayout-[{animeId}]) — read on
  // init, updated + persisted by toggleLayoutPreference below.
  const [userLayoutPreference, setUserLayoutPreference] = useState<
    boolean | null
  >(() => {
    const savedMode = animeId
      ? localStorage.getItem(`listLayout-[${animeId}]`)
      : null;
    if (savedMode === null) return null;
    return savedMode !== 'grid';
  });
  const [searchTerm, setSearchTerm] = useState('');
  const [watchedEpisodes, setWatchedEpisodes] = useState<Episode[]>([]);
  // Cards (imageList) lead when stills exist — the Cinejoy-style episode
  // grid; list rows for titled-but-imageless lists; number tiles otherwise.
  const defaultLayoutMode = episodes.some((episode) => episode.image)
    ? 'imageList'
    : episodes.every((episode) => episode.title)
      ? 'list'
      : 'grid';
  const [displayMode, setDisplayMode] = useState<'list' | 'grid' | 'imageList'>(
    () => {
      const savedMode = animeId
        ? localStorage.getItem(`listLayout-[${animeId}]`)
        : null;
      if (savedMode) return savedMode as 'list' | 'grid' | 'imageList';
      if (userLayoutPreference !== null) {
        return userLayoutPreference ? 'list' : 'grid';
      }
      return defaultLayoutMode;
    },
  );
  // Row vs grid view — the toggle is driven purely by displayMode (grid ⇄
  // everything else).
  const isRowLayout = displayMode !== 'grid';

  const [selectionInitiatedByUser, setSelectionInitiatedByUser] =
    useState(false);
  // Checkmarks reflect STORED watch truth (unified `watched-episodes`
  // record) — selecting/navigating an episode never marks it watched.
  // Only genuine playback records (Watch `handlePlaybackStarted` → the
  // unified writer) create entries. This effect re-reads on anime change
  // AND on every same-tab/cross-tab history write so checkmarks follow
  // playback without a click ever writing storage.
  useEffect(() => {
    if (!animeId) return;
    localStorage.setItem(`listLayout-[${animeId}]`, displayMode);
    const readStored = () => {
      try {
        const watched = localStorage.getItem('watched-episodes');
        if (watched) {
          const watchedEpisodesObject = JSON.parse(watched);
          const watchedEpisodesForAnime = watchedEpisodesObject[animeId];
          setWatchedEpisodes(
            Array.isArray(watchedEpisodesForAnime)
              ? watchedEpisodesForAnime
              : [],
          );
          return;
        }
      } catch {
        // corrupt store — checkmarks simply clear
      }
      setWatchedEpisodes([]);
    };
    readStored();
    return subscribeToWatchHistory(() => readStored());
  }, [animeId]);

  // Selecting an episode only navigates — watching is recorded by genuine
  // playback (Watch `handlePlaybackStarted`), never by clicks/navigation.
  const handleEpisodeSelect = useCallback(
    (id: string) => {
      setSelectionInitiatedByUser(true);
      onEpisodeSelect(id);
    },
    [onEpisodeSelect],
  );

  // Generate interval options
  const intervalOptions = useMemo(() => {
    return episodes.reduce<{ start: number; end: number }[]>(
      (options, _, index) => {
        if (index % 100 === 0) {
          const start = index;
          const end = Math.min(index + 99, episodes.length - 1);
          options.push({ start, end });
        }
        return options;
      },
      [],
    );
  }, [episodes]);

  // Handle interval change
  const handleIntervalChange = useCallback((value: string) => {
    const [start, end] = value.split('-').map(Number);
    setInterval([start, end]);
  }, []);

  // Controls-bar spoiler toggle (`title="Toggle Spoilers"`): blocks
  // episode images behind the HIDDEN SPOILER overlay.
  const [hideSpoiler, setHideSpoiler] = useState(readHideSpoilerPref);
  const toggleHideSpoiler = useCallback(() => {
    setHideSpoiler((prev) => {
      const next = !prev;
      writeHideSpoilerPref(next);
      return next;
    });
  }, []);

  // Toggle layout preference — persists both displayMode and the derived
  // boolean user preference under listLayout-[{animeId}].
  const toggleLayoutPreference = useCallback(() => {
    const nextMode =
      displayMode === 'list'
        ? 'grid'
        : displayMode === 'grid'
          ? 'imageList'
          : 'list';
    setDisplayMode(nextMode);
    setUserLayoutPreference(nextMode !== 'grid');
    if (animeId) {
      localStorage.setItem(`listLayout-[${animeId}]`, nextMode);
    }
  }, [displayMode, animeId]);

  // Filter episodes based on search input
  const filteredEpisodes = useMemo(() => {
    const searchQuery = searchTerm.toLowerCase();
    return episodes.filter(
      (episode) =>
        episode.title?.toLowerCase().includes(searchQuery) ||
        episode.number.toString().includes(searchQuery),
    );
  }, [episodes, searchTerm]);

  // Apply the interval to the filtered episodes
  const displayedEpisodes = useMemo(() => {
    if (!searchTerm) {
      // If there's no search term, apply interval to all episodes
      return episodes.slice(interval[0], interval[1] + 1);
    }
    // If there is a search term, display filtered episodes without applying interval
    return filteredEpisodes;
  }, [episodes, filteredEpisodes, interval, searchTerm]);

  // Determine the interval containing the selected episode
  useEffect(() => {
    if (!selectionInitiatedByUser) {
      const selectedEpisode = episodes.find(
        (episode) => episode.id === selectedEpisodeId,
      );
      if (selectedEpisode) {
        // Find the interval containing the selected episode
        for (let i = 0; i < intervalOptions.length; i++) {
          const { start, end } = intervalOptions[i];
          if (
            selectedEpisode.number >= start + 1 &&
            selectedEpisode.number <= end + 1
          ) {
            setInterval([start, end]);
            break;
          }
        }
      }
    }
  }, [episodes, selectedEpisodeId, intervalOptions, selectionInitiatedByUser]);

  useEffect(() => {
    const timer = setTimeout(() => {
      if (
        selectedEpisodeId &&
        episodeRefs.current[selectedEpisodeId] &&
        episodeGridRef.current &&
        !selectionInitiatedByUser
      ) {
        const episodeElement = episodeRefs.current[selectedEpisodeId];
        const container = episodeGridRef.current;

        // Ensure episodeElement is not null before proceeding
        if (episodeElement && container) {
          // Calculate episode's top position relative to the container
          const episodeTop =
            episodeElement.getBoundingClientRect().top -
            container.getBoundingClientRect().top;

          // Calculate the desired scroll position to center the episode in the container
          const episodeHeight = episodeElement.offsetHeight;
          const containerHeight = container.offsetHeight;
          const desiredScrollPosition =
            episodeTop + episodeHeight / 2 - containerHeight / 2;

          container.scrollTo({
            top: desiredScrollPosition,
            behavior: 'smooth',
          });

          setSelectionInitiatedByUser(false);
        }
      }
    }, 100); // A delay ensures the layout has stabilized, especially after dynamic content loading.

    return () => clearTimeout(timer);
  }, [selectedEpisodeId, episodes, displayMode, selectionInitiatedByUser]);

  // Render the EpisodeList component
  return (
    <ListContainer $maxHeight={maxListHeight}>
      <ControlsContainer>
        <ThemedSelect
          onChange={handleIntervalChange}
          value={`${interval[0]}-${interval[1]}`}
          ariaLabel='Episode range'
          options={intervalOptions.map(({ start, end }) => ({
            value: `${start}-${end}`,
            label: `${start + 1} - ${end + 1}`,
          }))}
        />

        <SearchContainer>
          <Icon>
            <FontAwesomeIcon icon={faSearch} />
          </Icon>
          <SearchInput
            type='text'
            placeholder='Filter episodes...'
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
          />
        </SearchContainer>
        <LayoutToggle
          onClick={toggleHideSpoiler}
          title='Toggle Spoilers'
          aria-label={hideSpoiler ? 'Show spoilers' : 'Hide spoilers'}
        >
          <FontAwesomeIcon icon={hideSpoiler ? faEyeSlash : faEye} />
        </LayoutToggle>
        <LayoutToggle
          onClick={toggleLayoutPreference}
          aria-label={
            displayMode === 'grid'
              ? 'Switch to list view'
              : 'Switch to grid view'
          }
        >
          {displayMode === 'list' && <FontAwesomeIcon icon={faThList} />}
          {displayMode === 'grid' && <FontAwesomeIcon icon={faTh} />}
          {displayMode === 'imageList' && <FontAwesomeIcon icon={faImage} />}
        </LayoutToggle>
      </ControlsContainer>
      <EpisodeGrid
        key={`episode-grid-${displayMode}`}
        $isRowLayout={isRowLayout}
        $isCards={displayMode === 'imageList'}
        ref={episodeGridRef}
      >
        {displayedEpisodes.map((episode) => {
          const $isSelected = episode.id === selectedEpisodeId;
          const $isWatched = watchedEpisodes.some((e) => e.id === episode.id);
          // List mode paints the episode thumbnail behind the title
          const thumbBg =
            displayMode === 'list' && episode.image && !hideSpoiler
              ? {
                  backgroundImage: `linear-gradient(rgba(8, 8, 8, 0.72), rgba(8, 8, 8, 0.72)), url("${episode.image}")`,
                  backgroundSize: 'cover',
                  backgroundPosition: 'center',
                }
              : undefined;
          const onThumbStyle =
            thumbBg !== undefined
              ? { color: '#fff', textShadow: '0 1px 3px #000' }
              : undefined;
          // Row audio badges: every listed episode has subs; the mic only
          // appears where the whole-anime dub count proves the dub exists.
          const audioBadges = (
            <AudioBadges style={onThumbStyle} aria-hidden='true'>
              <FaClosedCaptioning />
              {dubEpisodeCount >= Number(episode.number) && <FaMicrophone />}
            </AudioBadges>
          );

          return (
            <ListItem
              key={episode.id}
              data-variant={displayMode === 'imageList' ? 'card' : undefined}
              $isSelected={$isSelected}
              $isRowLayout={isRowLayout}
              $isWatched={$isWatched}
              onClick={() => handleEpisodeSelect(episode.id)}
              aria-selected={$isSelected}
              aria-label={`EP ${episode.number}: ${episode.title}`}
              title={`EP ${episode.number}: ${episode.title}`}
              style={thumbBg}
              ref={(el) => {
                // React 19 ref callbacks must not return a value.
                episodeRefs.current[episode.id] = el;
              }}
            >
              {displayMode === 'imageList' ? (
                <>
                  <Still>
                    <StillImg
                      className={hideSpoiler ? 'spoiler-hidden' : undefined}
                      src={episode.image}
                      loading='lazy'
                      decoding='async'
                      // Gate: hidden alt drops the title entirely.
                      alt={
                        hideSpoiler
                          ? `EP ${episode.number}`
                          : `EP ${episode.number} titled '${episode.title}'`
                      }
                    />
                    <EpisodeChip $selected={$isSelected}>
                      EP {episode.number}
                    </EpisodeChip>
                    {$isWatched && (
                      <WatchedChip>
                        <FontAwesomeIcon icon={faEye} />
                      </WatchedChip>
                    )}
                    <StillPlay>
                      <FontAwesomeIcon icon={faPlay} />
                    </StillPlay>
                    <SpoilerOverlay
                      className={hideSpoiler ? 'visible' : undefined}
                    >
                      HIDDEN SPOILER
                    </SpoilerOverlay>
                  </Still>
                  <CardMeta>
                    <CardTitle>
                      {episode.title || `Episode ${episode.number}`}
                    </CardTitle>
                    <AudioBadges aria-hidden='true'>
                      <FaClosedCaptioning />
                      {dubEpisodeCount >= Number(episode.number) && (
                        <FaMicrophone />
                      )}
                    </AudioBadges>
                  </CardMeta>
                </>
              ) : displayMode === 'grid' ? (
                <>
                  <div
                    style={{
                      display: 'flex',
                      flexDirection: 'column',
                      justifyContent: 'center',
                      alignItems: 'center',
                      height: '100%',
                    }}
                  >
                    {$isSelected ? (
                      <FontAwesomeIcon icon={faPlay} />
                    ) : (
                      <EpisodeNumber>{episode.number}</EpisodeNumber>
                    )}
                  </div>
                </>
              ) : (
                // Render for 'list' layout
                <>
                  <EpisodeNumber style={onThumbStyle}>
                    {episode.number}.{' '}
                  </EpisodeNumber>
                  <EpisodeTitle style={onThumbStyle}>
                    {episode.title}
                  </EpisodeTitle>
                  {audioBadges}
                  {$isSelected && <FontAwesomeIcon icon={faPlay} />}
                </>
              )}
            </ListItem>
          );
        })}
      </EpisodeGrid>
    </ListContainer>
  );
};
