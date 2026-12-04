import { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import styled from 'styled-components';
import { Link } from 'react-router-dom';
import { FiChevronLeft, FiChevronRight } from 'react-icons/fi';
import { IoIosArrowForward } from 'react-icons/io';
import { FaStar } from 'react-icons/fa';
import { fetchAdvancedSearch } from '../index';
import CardItem from '../components/Cards/CardItem';
import { SkeletonCard } from '../components/Skeletons/Skeletons';
import { Anime } from '../index';
// NSFW gate — Aniraku shelf filtering: browse
// results run through filterAdult (Hentai-genre rule, default OFF → hidden).
import { filterAdult, useNsfw } from '../hooks/useNsfw';
import { useEdgeFade } from '../hooks/useEdgeFade';
import { edgeFadeCss } from '../components/shared/edgeFade';
import { infoPathFor } from '../utils/animePaths';
import { resolveDisplayTitle } from '../lib/displayLanguage';
import { useSeo, breadcrumbLd } from '../utils/seo';

// Season display order.
const SEASONS = ['WINTER', 'SPRING', 'SUMMER', 'FALL'] as const;
const PER_PAGE = 21;

const CURRENT_YEAR = new Date().getFullYear();

const YEAR_OPTIONS = Array.from(
  { length: CURRENT_YEAR - 1979 + 1 },
  (_, i) => CURRENT_YEAR - i,
); // current year down to 1980

// Season helper: months 1-3 Winter, 4-6 Spring, 7-9 Summer, 10-12 Fall.
const currentSeason = (): (typeof SEASONS)[number] => {
  const m = new Date().getMonth() + 1;
  if (m >= 1 && m <= 3) return 'WINTER';
  if (m >= 4 && m <= 6) return 'SPRING';
  if (m >= 7 && m <= 9) return 'SUMMER';
  return 'FALL';
};

// Leaderboard descriptions arrive with AniList markup — strip tags.
const stripDesc = (html: string): string =>
  html
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

const capitalizeSeason = (season: string) =>
  season.charAt(0) + season.slice(1).toLowerCase();

// Centers an item inside its rail scroller without moving the page
// (`scrollIntoView` also bubbles to every scrollable ancestor, which
// yanked the whole page on load/change with two stacked rails).
const centerRailItem = (
  rail: HTMLElement | null,
  el: HTMLElement | null,
): void => {
  if (!rail || !el) return;
  const railRect = rail.getBoundingClientRect();
  const elRect = el.getBoundingClientRect();
  rail.scrollTo({
    left:
      rail.scrollLeft +
      (elRect.left - railRect.left) -
      rail.clientWidth / 2 +
      elRect.width / 2,
    behavior: 'smooth',
  });
};

// Initial state from URL params (season, year, page).
const readUrlState = () => {
  const params = new URLSearchParams(window.location.search);
  const seasonParam = params.get('season')?.toUpperCase();
  return {
    season:
      seasonParam && (SEASONS as readonly string[]).includes(seasonParam)
        ? seasonParam
        : currentSeason(),
    year: Number(params.get('year')) || CURRENT_YEAR,
    page: Math.max(1, Number(params.get('page')) || 1),
  };
};

const Page = styled.div`
  display: flex;
  flex-direction: column;
  gap: clamp(1.35rem, 2.5vw, 2rem);
  width: 100%;
`;

/* Cinematic intro — house pageIntro rhythm with the season as a muted
   second line, so the page reads as an editorial chart, not a filter list. */
const Intro = styled.header`
  &.pageIntro {
    gap: 0.75rem;
    padding-top: clamp(1.5rem, 4.5vw, 3.5rem);
    padding-bottom: clamp(0.75rem, 2vw, 1.25rem);
  }

  .pageTitle {
    max-width: 30ch;
  }

  .pageTitle span {
    display: block;
    margin-top: 0.55rem;
    color: var(--global-text-muted);
    font-size: clamp(0.95rem, 1.6vw, 1.15rem);
    font-weight: 600;
    letter-spacing: 0.01em;
  }
`;

/* Season / year selector band — floating pill controls above a hairline. */
const ChartBar = styled.section`
  display: flex;
  flex-direction: column;
  gap: 0.7rem;
  padding: 0.9rem 0 1rem;
  border-block: 1px solid var(--line-soft);

  .filterPill {
    min-height: 2.75rem;
    padding: 0 1rem;
    font-size: 0.8rem;
    white-space: nowrap;
  }

  .filterPill[aria-pressed='true'] {
    color: var(--global-primary-bg);
    background: var(--global-text);
    border-color: var(--global-text);
  }
`;

const ChartRow = styled.div`
  display: flex;
  align-items: center;
  gap: 0.85rem;
  min-width: 0;

  @media (max-width: 640px) {
    flex-direction: column;
    align-items: stretch;
    gap: 0.35rem;
  }
`;

const ChartLabel = styled.span`
  flex: 0 0 auto;
  min-width: 3.4rem;
  color: var(--global-text-muted);
  font-size: 0.66rem;
  font-weight: 750;
  letter-spacing: 0.14em;
  text-transform: uppercase;

  @media (max-width: 640px) {
    min-width: 0;
  }
`;

const ChartRail = styled.div`
  display: flex;
  flex: 1 1 auto;
  gap: 0.4rem;
  min-width: 0;
  padding: 0.15rem 0;
  overflow-x: auto;
  scroll-padding-inline: 0.4rem;
  scrollbar-width: none;

  ${edgeFadeCss}

  &::-webkit-scrollbar {
    display: none;
  }
`;

/* #1 feature — the page's cinematic anchor. Whole card links to details. */
const FeatureCard = styled(Link)`
  position: relative;
  display: flex;
  align-items: flex-end;
  min-height: clamp(21rem, 42vw, 33rem);
  overflow: hidden;
  color: var(--global-text);
  text-decoration: none;
  isolation: isolate;
  background:
    radial-gradient(
      120% 160% at 85% 0%,
      var(--primary-accent-tr),
      transparent 60%
    ),
    var(--surface-2);
  border: 1px solid var(--line-soft);
  border-radius: clamp(0.9rem, 1.6vw, 1.4rem);

  img {
    position: absolute;
    inset: 0;
    z-index: -3;
    width: 100%;
    height: 100%;
    object-fit: cover;
    object-position: center 28%;
    filter: saturate(0.92);
    transition: transform 600ms var(--ease-out);
  }

  &::before {
    content: '';
    position: absolute;
    inset: 0;
    z-index: -2;
    background:
      linear-gradient(
        0deg,
        var(--global-primary-bg) 0%,
        color-mix(in srgb, var(--global-primary-bg) 84%, transparent) 30%,
        color-mix(in srgb, var(--global-primary-bg) 12%, transparent) 72%,
        transparent 100%
      ),
      linear-gradient(
        90deg,
        color-mix(in srgb, var(--global-primary-bg) 74%, transparent) 0%,
        transparent 70%
      );
  }

  @media (hover: hover) and (pointer: fine) {
    &:hover img {
      transform: scale(1.035);
    }
    &:hover {
      border-color: var(--line-strong);
    }
  }

  &:active img {
    transform: scale(1.02);
  }

  @media (max-width: 600px) {
    min-height: 23rem;
  }
`;

const FeatureRank = styled.span`
  position: absolute;
  top: clamp(0.9rem, 2.4vw, 1.75rem);
  right: clamp(1rem, 2.4vw, 2rem);
  color: color-mix(in srgb, var(--global-text) 16%, transparent);
  font-size: clamp(4.5rem, 11vw, 9.5rem);
  font-weight: 800;
  font-style: italic;
  letter-spacing: -0.07em;
  line-height: 0.8;
  font-variant-numeric: tabular-nums;
  pointer-events: none;
`;

const FeatureContent = styled.div`
  position: relative;
  z-index: 1;
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 0.6rem;
  width: min(48rem, 100%);
  padding: clamp(1.25rem, 3.5vw, 2.75rem);
`;

const FeatureKicker = styled.p`
  display: flex;
  align-items: center;
  gap: 0.4rem;
  margin: 0;
  color: var(--primary-accent);
  font-size: 0.7rem;
  font-weight: 800;
  letter-spacing: 0.16em;
  text-transform: uppercase;
`;

const FeatureTitle = styled.h2`
  margin: 0;
  color: var(--global-text);
  font-size: clamp(1.9rem, 4.5vw, 3.7rem);
  font-weight: 780;
  letter-spacing: -0.05em;
  line-height: 0.95;
  text-wrap: balance;
  text-shadow: 0 2px 30px var(--global-card-shadow);
`;

const FeatureMeta = styled.div`
  display: flex;
  flex-wrap: wrap;
  gap: 0.35rem 0.9rem;
  align-items: center;
  color: var(--global-text-muted-strong);
  font-size: 0.82rem;
  font-weight: 550;

  span {
    display: inline-flex;
    align-items: center;
    gap: 0.32rem;
  }

  svg {
    color: var(--primary-accent);
  }
`;

const FeatureCopy = styled.p`
  display: -webkit-box;
  max-width: 56ch;
  margin: 0;
  overflow: hidden;
  color: var(--ink-soft);
  font-size: clamp(0.86rem, 1.2vw, 0.98rem);
  line-height: 1.55;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 2;
  line-clamp: 2;
`;

const FeatureCta = styled.span`
  margin-top: 0.5rem;
`;

/* Ranks 2–5 — a two-up editorial shelf of poster + rank + metadata. */
const RankedSection = styled.section`
  display: flex;
  flex-direction: column;
  gap: 0.85rem;
`;

const RailNote = styled.span`
  color: var(--global-text-muted);
  font-size: 0.68rem;
  font-weight: 650;
  letter-spacing: 0.12em;
  text-transform: uppercase;
  white-space: nowrap;
`;

const RankedGrid = styled.div`
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 0.75rem;

  @media (max-width: 700px) {
    grid-template-columns: 1fr;
  }
`;

const RankCard = styled(Link)`
  display: grid;
  grid-template-columns: 2rem 4.6rem minmax(0, 1fr) 1.35rem;
  gap: 0.85rem;
  align-items: center;
  min-height: 6.9rem;
  padding: 0.7rem;
  color: var(--global-text);
  text-decoration: none;
  background: var(--surface-1);
  border: 1px solid var(--line-soft);
  border-radius: var(--radius-md);
  transition:
    background-color 160ms ease,
    border-color 160ms ease,
    transform 160ms ease;

  &:hover {
    background: var(--surface-2);
    border-color: var(--line-strong);
  }

  &:active {
    transform: scale(0.995);
  }

  @media (max-width: 480px) {
    grid-template-columns: 1.5rem 3.9rem minmax(0, 1fr);
    gap: 0.6rem;
    padding: 0.6rem;
  }
`;

const RankIndex = styled.span`
  color: var(--global-text);
  font-size: 1.6rem;
  font-weight: 800;
  font-style: italic;
  letter-spacing: -0.06em;
  line-height: 1;
  opacity: 0.85;
  font-variant-numeric: tabular-nums;
`;

const RankPoster = styled.span`
  display: block;
  aspect-ratio: 2 / 3;
  overflow: hidden;
  background: var(--surface-3);
  border-radius: 0.45rem;

  img {
    display: block;
    width: 100%;
    height: 100%;
    object-fit: cover;
  }
`;

const RankBody = styled.span`
  display: flex;
  flex-direction: column;
  gap: 0.3rem;
  min-width: 0;
`;

const RankTitle = styled.strong`
  display: -webkit-box;
  overflow: hidden;
  color: var(--global-text);
  font-size: 0.9rem;
  font-weight: 650;
  letter-spacing: -0.015em;
  line-height: 1.3;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 2;
  line-clamp: 2;
`;

const RankMeta = styled.span`
  display: flex;
  flex-wrap: wrap;
  gap: 0.25rem 0.65rem;
  align-items: center;
  color: var(--global-text-muted);
  font-size: 0.72rem;
  font-weight: 550;

  svg {
    color: var(--primary-accent);
  }
`;

const RankGenres = styled.span`
  overflow: hidden;
  color: var(--global-text-muted);
  font-size: 0.7rem;
  text-overflow: ellipsis;
  white-space: nowrap;

  @media (max-width: 480px) {
    display: none;
  }
`;

const RankArrow = styled.span`
  display: grid;
  place-items: center;
  color: var(--global-text-muted);

  @media (max-width: 480px) {
    display: none;
  }
`;

const ChartHeader = styled.div`
  &.collectionBar {
    gap: 0.75rem;
    padding-top: 0.4rem;
    padding-bottom: 0.85rem;
  }
`;

const ChartCount = styled.p`
  margin: 0;
  color: var(--global-text-muted);
  font-size: 0.78rem;
  font-weight: 600;
`;

const PaginationContainer = styled.div`
  display: flex;
  flex-wrap: wrap;
  gap: 0.85rem 1rem;
  align-items: center;
  justify-content: space-between;
  padding-top: 0.5rem;
`;

const PaginationInfo = styled.div`
  color: var(--global-text-muted);
  font-size: 0.78rem;

  strong {
    color: var(--global-text);
    font-weight: 700;
  }
`;

const PaginationControls = styled.div`
  margin-left: auto;
`;

// Pagination — floating pill controls, the active page is a bone block.
const PagerWrapper = styled.div`
  display: flex;
  flex-wrap: wrap;
  gap: 0.4rem;
  align-items: center;
  justify-content: flex-end;
`;

const PagerButton = styled.button`
  display: grid;
  place-items: center;
  min-width: 2.75rem;
  min-height: 2.75rem;
  padding: 0 0.8rem;
  color: var(--global-text-muted);
  cursor: pointer;
  background: transparent;
  border: 1px solid var(--line-soft);
  border-radius: var(--radius-pill);
  font-family: var(--app-font-family);
  font-size: 0.82rem;
  font-weight: 600;
  transition:
    color 160ms ease,
    background-color 160ms ease,
    border-color 160ms ease;

  &:disabled {
    cursor: not-allowed;
    opacity: 0.4;
  }

  @media (hover: hover) and (pointer: fine) {
    &:not(:disabled):hover {
      color: var(--global-text);
      background: var(--surface-2);
      border-color: var(--line-strong);
    }
  }

  &:active:not(:disabled) {
    transform: scale(0.96);
  }
`;

const PagerInput = styled.input`
  width: 2.9rem;
  min-height: 2.75rem;
  padding: 0;
  color: var(--global-primary-bg);
  text-align: center;
  background: var(--global-text);
  border: 1px solid var(--global-text);
  border-radius: var(--radius-pill);
  outline: none;
  font-family: var(--app-font-family);
  font-size: 0.82rem;
  font-weight: 750;

  &::placeholder {
    color: var(--global-text-muted);
  }

  &:focus {
    box-shadow: 0 0 0 4px var(--primary-accent-dk-tr);
  }
`;

const PagerEllipsis = styled.span`
  padding: 0 0.15rem;
  color: var(--global-text-muted);
  font-size: 0.82rem;
`;

const ErrorToast = styled.div`
  position: fixed;
  right: 1.5rem;
  bottom: 1.5rem;
  z-index: var(--z-index-modal);
  display: flex;
  flex-direction: column;
  gap: 0.25rem;
  max-width: 20rem;
  padding: 0.75rem 1rem;
  font-size: 0.9rem;
  color: var(--global-text);
  background-color: var(--global-card-bg);
  border: 1px solid var(--global-border-color);
  border-radius: 0.75rem;
  box-shadow: var(--global-card-shadow);
  animation: fadeIn 0.3s ease-in-out;
`;

const TOAST_DISMISS_MS = 4000;

interface PageInfoState {
  totalPages: number;
  totalResults: number;
  hasNextPage: boolean;
}

interface PagerProps {
  currentPage: number;
  totalPages: number;
  onPageChange: (page: number) => void;
}

// Numbered pagination with page input.
const Pagination: React.FC<PagerProps> = ({
  currentPage,
  totalPages,
  onPageChange,
}) => {
  const [inputValue, setInputValue] = useState(currentPage.toString());

  useEffect(() => {
    setInputValue(currentPage.toString());
  }, [currentPage]);

  const goTo = (target: number) => {
    if (target >= 1 && target <= totalPages) {
      onPageChange(target);
      setInputValue(target.toString());
    }
  };

  const handleInputChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    setInputValue(e.target.value.replace(/[^0-9]/g, ''));
  };

  const commitInput = () => {
    const target = parseInt(inputValue, 10);
    if (Number.isNaN(target)) setInputValue(currentPage.toString());
    else goTo(target);
  };

  const items: number[] = [];
  items.push(1);
  if (currentPage > 2) items.push(-1);
  if (currentPage > 1 && currentPage < totalPages) items.push(currentPage);
  if (currentPage < totalPages - 1) items.push(-1);
  if (totalPages > 1) items.push(totalPages);

  return (
    <PagerWrapper>
      <PagerButton
        type='button'
        onClick={() => goTo(currentPage - 1)}
        disabled={currentPage === 1}
        title='Previous Page'
        aria-label='Previous Page'
      >
        <FiChevronLeft />
      </PagerButton>
      {items.map((item, index) => {
        const key = `${item}-${index}`;
        if (item === -1) {
          return <PagerEllipsis key={key}>...</PagerEllipsis>;
        }
        if (item === currentPage) {
          return (
            <PagerInput
              key={key}
              type='text'
              inputMode='numeric'
              value={inputValue}
              onChange={handleInputChange}
              onBlur={commitInput}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  // IME safety: don't commit while a CJK composition is being
                  // confirmed (keyCode 229 covers Safari's ordering quirk).
                  if (e.nativeEvent.isComposing || e.keyCode === 229) return;
                  commitInput();
                }
              }}
              title='Go to page'
              aria-label='Go to page'
            />
          );
        }
        return (
          <PagerButton
            key={key}
            type='button'
            onClick={() => goTo(item)}
            disabled={item === currentPage}
          >
            {item}
          </PagerButton>
        );
      })}
      <PagerButton
        type='button'
        onClick={() => goTo(currentPage + 1)}
        disabled={currentPage === totalPages}
        title='Next Page'
        aria-label='Next Page'
      >
        <FiChevronRight />
      </PagerButton>
    </PagerWrapper>
  );
};

const Trending = () => {
  const [initial] = useState(readUrlState);
  const [season, setSeason] = useState<string>(initial.season);
  const [year, setYear] = useState<number>(initial.year);
  const [page, setPage] = useState<number>(initial.page);

  const [anime, setAnime] = useState<Anime[]>([]);
  const [pageInfo, setPageInfo] = useState<PageInfoState>({
    totalPages: 1,
    totalResults: 0,
    hasNextPage: false,
  });
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const seasonButtonsRef = useRef<Record<string, HTMLButtonElement | null>>({});
  const yearButtonsRef = useRef<Record<number, HTMLButtonElement | null>>({});
  const seasonRailRef = useRef<HTMLDivElement | null>(null);
  const yearRailRef = useRef<HTMLDivElement | null>(null);
  const didScrollToSeason = useRef(true);
  const fetchSeq = useRef(0);

  // Edge-fade scroll affordance (useEdgeFade + edgeFadeCss): the rails hide
  // their scrollbars, so clipped pill edges read as broken layout.
  const seasonFade = useEdgeFade(seasonRailRef);
  const yearFade = useEdgeFade(yearRailRef);

  // NSFW: filter at render derivation.
  const { nsfwEnabled } = useNsfw();
  const visibleAnime = useMemo(
    () => filterAdult(anime, nsfwEnabled),
    [anime, nsfwEnabled],
  );
  // Page 1 splits into the #1 feature, the ranks 2–5 shelf, and the compact
  // poster grid; deeper pages are grid-only.
  const leaderboard = useMemo(
    () => (page === 1 ? visibleAnime.slice(0, 5) : []),
    [visibleAnime, page],
  );
  const gridAnime = useMemo(
    () => (page === 1 ? visibleAnime.slice(5) : visibleAnime),
    [visibleAnime, page],
  );
  const feature = leaderboard[0];
  const ranked = useMemo(() => leaderboard.slice(1), [leaderboard]);

  useSeo({
    title: 'Trending Anime — Most Popular This Season | Aniraku',
    description:
      'Browse the top trending anime by season and year on Aniraku. Discover the most popular airing, upcoming, and classic titles — watch online free in HD with subtitles and dubs.',
    canonicalPath: '/trending',
    jsonLd: breadcrumbLd('Trending', '/trending'),
  });

  // Sync URL via replaceState (season/year/page only when non-default).
  useEffect(() => {
    const params = new URLSearchParams();
    if (season !== currentSeason()) params.set('season', season);
    if (year !== CURRENT_YEAR) params.set('year', String(year));
    if (page !== 1) params.set('page', String(page));
    const qs = params.toString();
    window.history.replaceState(
      null,
      '',
      qs ? `?${qs}` : window.location.pathname,
    );
  }, [season, year, page]);

  // Fetch the current season/year/page (replace, not append — paginated page).
  useEffect(() => {
    const seq = ++fetchSeq.current;
    setIsLoading(true);
    const load = async () => {
      try {
        const data = await fetchAdvancedSearch('', page, PER_PAGE, {
          season,
          year: String(year),
          sort: ['TRENDING_DESC'],
        });
        if (seq !== fetchSeq.current) return;
        setAnime(data.results);
        setPageInfo({
          totalPages: data.totalPages,
          totalResults: data.totalResults,
          hasNextPage: data.hasNextPage,
        });
        setError(null);
      } catch (e) {
        if (seq !== fetchSeq.current) return;
        console.error('Trending failed:', e);
        setError('Failed to load trending anime');
      } finally {
        if (seq === fetchSeq.current) setIsLoading(false);
      }
    };
    load();
  }, [season, year, page]);

  useEffect(() => {
    if (!error) return;
    const timeout = window.setTimeout(() => setError(null), TOAST_DISMISS_MS);
    return () => window.clearTimeout(timeout);
  }, [error]);

  // Keep the selected season button in view on first load.
  useEffect(() => {
    if (didScrollToSeason.current) {
      centerRailItem(seasonRailRef.current, seasonButtonsRef.current[season]);
      didScrollToSeason.current = false;
    }
  }, [season]);

  // The year rail is long — keep the selected year in view on mount and
  // whenever it changes (the 4-item season rail only needs first-load).
  useEffect(() => {
    centerRailItem(yearRailRef.current, yearButtonsRef.current[year]);
  }, [year]);

  const handleSeasonChange = useCallback(
    (next: string) => {
      if (next === season) return;
      setPage(1);
      setSeason(next);
    },
    [season],
  );

  const handleYearChange = useCallback(
    (next: number) => {
      if (next === year) return;
      setPage(1);
      setYear(next);
    },
    [year],
  );

  const handlePageChange = useCallback((next: number) => {
    window.scrollTo({ top: 0, behavior: 'smooth' });
    setPage(next);
  }, []);

  const showLoading = isLoading && anime.length === 0;
  const lastPage =
    pageInfo.totalPages || (pageInfo.hasNextPage ? page + 1 : page) || 1;
  const total = pageInfo.totalResults || 0;
  const rangeStart = total ? (page - 1) * PER_PAGE + 1 : 0;
  const rangeEnd = total ? Math.min(page * PER_PAGE, total) : anime.length;
  const featureTitle = feature ? resolveDisplayTitle(feature.title) : '';
  const featureScore =
    feature?.rating != null ? Math.round(feature.rating * 10) / 10 : null;
  const featureYear = feature?.releaseDate || feature?.startDate?.year;
  const emptyChart =
    !showLoading && !feature && gridAnime.length === 0;

  return (
    <Page className='pageShell animFadeIn'>
      <Intro className='pageIntro'>
        <p className='pageKicker'>Aniraku chart</p>
        <h1 className='pageTitle'>
          Trending
          <span>
            {capitalizeSeason(season)} {year}
          </span>
        </h1>
        <p className='pageLede'>
          What the community is watching most this season — the chart, ranked
          by momentum.
        </p>
      </Intro>

      <ChartBar aria-label='Chart filters'>
        <ChartRow>
          <ChartLabel>Season</ChartLabel>
          <ChartRail
            ref={seasonRailRef}
            data-fade={seasonFade}
            role='group'
            aria-label='Choose season'
          >
            {SEASONS.map((s) => (
              <button
                key={s}
                type='button'
                className='filterPill'
                ref={(el) => {
                  seasonButtonsRef.current[s] = el;
                }}
                aria-pressed={season === s}
                onClick={() => handleSeasonChange(s)}
              >
                {capitalizeSeason(s)}
              </button>
            ))}
          </ChartRail>
        </ChartRow>
        <ChartRow>
          <ChartLabel>Year</ChartLabel>
          <ChartRail
            ref={yearRailRef}
            data-fade={yearFade}
            role='group'
            aria-label='Choose year'
          >
            {YEAR_OPTIONS.map((y) => (
              <button
                key={y}
                type='button'
                className='filterPill'
                ref={(el) => {
                  yearButtonsRef.current[y] = el;
                }}
                aria-pressed={year === y}
                onClick={() => handleYearChange(y)}
              >
                {y}
              </button>
            ))}
          </ChartRail>
        </ChartRow>
      </ChartBar>

      {showLoading ? (
        <div className='cinemaGrid' aria-label='Loading trending titles'>
          {Array.from({ length: PER_PAGE }).map((_, i) => (
            <SkeletonCard key={i} />
          ))}
        </div>
      ) : emptyChart ? (
        <div className='emptyState'>
          <h2>
            {error ? 'Couldn’t load the chart' : 'Nothing trending here yet'}
          </h2>
          <p>
            {error
              ? 'Please refresh, or try another season in a moment.'
              : 'Try another season or year to see what was popular then.'}
          </p>
        </div>
      ) : (
        <>
          {/* #1 — full-width cinematic feature. */}
          {feature && (
            <FeatureCard
              to={infoPathFor(feature)}
              aria-label={`${featureTitle}, ranked number one this season`}
            >
              <img
                src={feature.bannerImage || feature.cover || feature.image}
                alt=''
                fetchPriority='high'
                decoding='async'
              />
              <FeatureRank aria-hidden='true'>01</FeatureRank>
              <FeatureContent>
                <FeatureKicker>
                  <IoIosArrowForward aria-hidden='true' />
                  #1 this season
                </FeatureKicker>
                <FeatureTitle>{featureTitle}</FeatureTitle>
                <FeatureMeta>
                  {featureScore != null && (
                    <span>
                      <FaStar aria-hidden='true' />
                      {featureScore}
                    </span>
                  )}
                  {feature.type && <span>{feature.type}</span>}
                  {!!feature.totalEpisodes && (
                    <span>{feature.totalEpisodes} eps</span>
                  )}
                  {featureYear ? <span>{featureYear}</span> : null}
                  {feature.genres?.length ? (
                    <span>{feature.genres.slice(0, 3).join(' · ')}</span>
                  ) : null}
                </FeatureMeta>
                {feature.description && (
                  <FeatureCopy>{stripDesc(feature.description)}</FeatureCopy>
                )}
                <FeatureCta className='primaryButton'>
                  View details
                  <FiChevronRight aria-hidden='true' />
                </FeatureCta>
              </FeatureContent>
            </FeatureCard>
          )}

          {/* Ranks 2–5 — editorial shelf, not another card wall. */}
          {ranked.length > 0 && (
            <RankedSection aria-label='Ranks two through five'>
              <div className='railHeader'>
                <h2 className='railTitle'>The rest of the top five</h2>
                <RailNote>Ranks 2–5</RailNote>
              </div>
              <RankedGrid>
                {ranked.map((item, index) => {
                  const name = resolveDisplayTitle(item.title);
                  return (
                    <RankCard key={item.id} to={infoPathFor(item)}>
                      <RankIndex aria-hidden='true'>
                        {String(index + 2).padStart(2, '0')}
                      </RankIndex>
                      <RankPoster>
                        <img
                          src={item.cover || item.image}
                          alt=''
                          loading='lazy'
                          decoding='async'
                        />
                      </RankPoster>
                      <RankBody>
                        <RankTitle>{name}</RankTitle>
                        <RankMeta>
                          {item.rating ? (
                            <span>
                              <FaStar aria-hidden='true' />{' '}
                              {Math.round(item.rating * 10) / 10}
                            </span>
                          ) : null}
                          {item.type && <span>{item.type}</span>}
                          {!!item.totalEpisodes && (
                            <span>{item.totalEpisodes} eps</span>
                          )}
                        </RankMeta>
                        {item.genres?.length ? (
                          <RankGenres>
                            {item.genres.slice(0, 2).join(' · ')}
                          </RankGenres>
                        ) : null}
                      </RankBody>
                      <RankArrow aria-hidden='true'>
                        <FiChevronRight />
                      </RankArrow>
                    </RankCard>
                  );
                })}
              </RankedGrid>
            </RankedSection>
          )}

          {/* The rest of the chart — poster-forward cinema grid. */}
          {gridAnime.length > 0 && (
            <section aria-label='All trending titles'>
              <ChartHeader className='collectionBar'>
                <h2>{page === 1 ? 'The full chart' : `Chart page ${page}`}</h2>
                {total > 0 && (
                  <ChartCount>
                    {rangeStart}–{rangeEnd} of {total.toLocaleString()}{' '}
                    {total === 1 ? 'title' : 'titles'}
                  </ChartCount>
                )}
              </ChartHeader>
              <div className='cinemaGrid'>
                {gridAnime.map((item) => (
                  <CardItem key={item.id} anime={item} posterOnly showSummary />
                ))}
              </div>
            </section>
          )}
        </>
      )}

      <PaginationContainer>
        {total > 0 ? (
          <PaginationInfo>
            Showing <strong>{rangeStart}</strong> to <strong>{rangeEnd}</strong>{' '}
            out of <strong>{total.toLocaleString()}</strong> results
          </PaginationInfo>
        ) : (
          <PaginationInfo>&nbsp;</PaginationInfo>
        )}
        {lastPage > 1 && (
          <PaginationControls>
            <Pagination
              currentPage={page}
              totalPages={lastPage}
              onPageChange={handlePageChange}
            />
          </PaginationControls>
        )}
      </PaginationContainer>

      {error && (
        <ErrorToast role='alert'>
          <strong>{error}</strong>
          <span>Please try again later.</span>
        </ErrorToast>
      )}
    </Page>
  );
};

export default Trending;
