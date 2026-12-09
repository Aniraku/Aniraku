import { useState, useEffect, useRef, useCallback, useMemo } from 'react';
import styled from 'styled-components';
import { useSearchParams } from 'react-router-dom';
import { FiSearch, FiX } from 'react-icons/fi';
import {
  SearchFilters,
  defaultFilterValues,
  parseFilterValues,
  serializeFilterValues,
  type SearchFilterValues,
} from '../components/Navigation/SearchFilters';
import {
  fetchAdvancedSearch,
} from '../index';
import CardItem from '../components/Cards/CardItem';
import { SkeletonCard } from '../components/Skeletons/Skeletons';
import { Paging } from '../index';
import { Anime } from '../index';
// NSFW gate: browse results run through filterAdult (Hentai-genre rule,
// default OFF → hidden).
import { filterAdult, useNsfw } from '../hooks/useNsfw';
import { useSeo, breadcrumbLd } from '../utils/seo';

const Page = styled.div`
  display: flex;
  flex-direction: column;
  gap: clamp(1.25rem, 2.4vw, 1.9rem);
  width: 100%;

  @media (max-width: 380px) {
    gap: 0.9rem;
  }
`;

/* Search intro: the house pageIntro rhythm, tuned into a search landing.
   Empty state gets the big editorial question; a query becomes the title. */
const Intro = styled.header`
  &.pageIntro {
    gap: 0.85rem;
    padding-top: clamp(1.75rem, 4.5vw, 3.75rem);
    padding-bottom: clamp(0.75rem, 2vw, 1.35rem);
  }

  .pageTitle {
    max-width: 26ch;
    overflow-wrap: anywhere;
  }

  @media (max-width: 560px) {
    .pageTitle {
      font-size: clamp(1.9rem, 10vw, 2.85rem);
    }
  }

  @media (max-width: 380px) {
    &.pageIntro {
      gap: 0.6rem;
      padding-top: 1rem;
      padding-bottom: 0.45rem;
    }
  }
`;

const SearchField = styled.div`
  position: relative;
  display: flex;
  align-items: center;
  width: min(42rem, 100%);
  margin-top: 0.35rem;

  .searchGlyph {
    position: absolute;
    left: 1.1rem;
    z-index: 1;
    color: var(--global-text-muted);
    font-size: 1.1rem;
    pointer-events: none;
  }

  input {
    width: 100%;
    height: 3.5rem;
    padding: 0 3.5rem 0 3rem;
    color: var(--global-text);
    background: var(--global-div);
    border: 1px solid var(--line-soft);
    border-radius: var(--radius-pill);
    outline: none;
    font-family: var(--app-font-family);
    font-size: 1rem;
    transition:
      border-color 160ms ease,
      background-color 160ms ease,
      box-shadow 160ms ease;
  }

  input::placeholder {
    color: var(--global-text-muted);
  }

  input:hover {
    border-color: var(--line-strong);
  }

  input:focus {
    background: var(--surface-1);
    border-color: var(--primary-accent);
    box-shadow: 0 0 0 4px var(--primary-accent-dk-tr);
  }

  input::-webkit-search-cancel-button {
    -webkit-appearance: none;
    appearance: none;
  }

  @media (max-width: 500px) {
    input {
      height: 3.25rem;
      font-size: 0.95rem;
    }
  }
`;

const ClearSearchButton = styled.button`
  position: absolute;
  right: 0.42rem;
  display: grid;
  place-items: center;
  width: 2.75rem;
  height: 2.75rem;
  padding: 0;
  color: var(--global-text-muted);
  cursor: pointer;
  background: transparent;
  border: 0;
  border-radius: 50%;
  transition:
    color 160ms ease,
    background-color 160ms ease;

  &:hover {
    color: var(--global-text);
    background: var(--surface-3);
  }
  &:active {
    transform: scale(0.94);
  }
`;

const ResultsBar = styled.div`
  &.collectionBar {
    gap: 0.75rem;
    padding-top: 0.65rem;
    padding-bottom: 0.85rem;
  }
`;

const ResultCount = styled.p`
  margin: 0;
  color: var(--global-text-muted);
  font-size: 0.8rem;
  font-weight: 600;
  letter-spacing: 0.01em;
`;

const ResultsGrid = styled.div`
  display: flex;
  flex-direction: column;
  gap: 1rem;
`;

const LoadingMore = styled.p`
  margin: 0;
  padding: 1rem 0 0.25rem;
  color: var(--global-text-muted);
  font-size: 0.8rem;
  text-align: center;
`;

const LoadMoreSentinel = styled.div`
  width: 100%;
`;

// Inline error toast.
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

const Search = () => {
  const [searchParams, setSearchParams] = useSearchParams();

  // URL-driven state: every filter lives in the query string.
  const query = searchParams.get('query') || '';

  // Mobile wave: the navbar keyword box is display:none at ≤500px and this
  // page is exactly what the bottom-nav Search tab opens — so the page owns a
  // simple keyword input ("just simple search"). Local state + 350ms debounce
  // writes the same ?query= the navbar path uses; skipSync stops the echo-back
  // from clobbering mid-typing text; spRef keeps concurrent filter edits safe.
  const [inputValue, setInputValue] = useState(query);
  const queryRef = useRef(query);
  queryRef.current = query;
  const spRef = useRef(searchParams);
  spRef.current = searchParams;
  const skipSync = useRef(false);
  useEffect(() => {
    if (skipSync.current) {
      skipSync.current = false;
      return;
    }
    setInputValue(query);
  }, [query]);
  useEffect(() => {
    const timeout = window.setTimeout(() => {
      const trimmed = inputValue.trim();
      if (trimmed === queryRef.current) return;
      skipSync.current = true;
      const next = new URLSearchParams(spRef.current);
      if (trimmed) next.set('query', trimmed);
      else next.delete('query');
      setSearchParams(next, { replace: true });
    }, 350);
    return () => window.clearTimeout(timeout);
  }, [inputValue, setSearchParams]);
  const filters = useMemo(
    () => parseFilterValues(searchParams),
    [searchParams],
  );
  const filtersKey = JSON.stringify(filters);

  const [animeData, setAnimeData] = useState<Anime[]>([]);
  const [pageInfo, setPageInfo] = useState<Paging | null>(null);
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [isFetchingNextPage, setIsFetchingNextPage] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);
  const [page, setPage] = useState<number>(1);

  const fetchSeq = useRef(0);
  const loadingMoreRef = useRef(false);

  // NSFW: filter at render derivation.
  const { nsfwEnabled } = useNsfw();
  const visibleResults = useMemo(
    () => filterAdult(animeData, nsfwEnabled),
    [animeData, nsfwEnabled],
  );

  // SEO (based on the lib/seo.js setCatalogSEO search branch;
  // re-runs when the ?query= changes, jsonLD/meta replaced in place).
  useSeo({
    title: query
      ? `Search: ${query} — Anime Results | Aniraku`
      : 'Search Anime — Browse the Catalog | Aniraku',
    description: query
      ? `Search results for "${query}" on Aniraku. Find and watch anime online for free with subtitles and dubs.`
      : 'Search the Aniraku anime catalog by title, genre, season, and year. Watch anime online for free in HD with subtitles and dubs.',
    canonicalPath: '/search',
    // Query URLs are thin duplicates of the catalog; keep the clean landing
    // page indexable and every result state out of the index.
    noindex: Boolean(query),
    jsonLd: breadcrumbLd('Search', '/search'),
  });

  // Scroll to top when the query (or filters) change; reset pagination.
  useEffect(() => {
    setPage(1);
    const timeout = window.setTimeout(() => {
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }, 350);
    return () => window.clearTimeout(timeout);
  }, [query, filtersKey]);

  const initiateFetchAdvancedSearch = useCallback(async () => {
    const seq = ++fetchSeq.current;
    if (page === 1) setIsLoading(true);
    else setIsFetchingNextPage(true);
    try {
      const fetchedData = await fetchAdvancedSearch(query, page, 15, {
        genres: filters.genres,
        tags: filters.tags,
        year: filters.startDate_like
          ? String(filters.startDate_like).replace(/[^0-9]/g, '')
          : '',
        season: filters.season,
        format: filters.format,
        status: filters.status,
        source: filters.source,
        countryOfOrigin: filters.countryOfOrigin,
        isAdult: filters.isAdult,
        averageScoreMin: filters.averageScore.min,
        averageScoreMax: filters.averageScore.max,
        sort: filters.sort.length ? filters.sort : ['POPULARITY_DESC'],
        // dubLanguage remains URL-only: AniList has no Page.media filter
        // for it (the field exists on Media, not as an argument).
      });
      if (seq !== fetchSeq.current) return; // stale response
      setAnimeData((prev) =>
        page === 1 ? fetchedData.results : [...prev, ...fetchedData.results],
      );
      setPageInfo({
        currentPage: fetchedData.currentPage,
        hasNextPage: fetchedData.hasNextPage,
        totalPages: fetchedData.totalPages,
        totalResults: fetchedData.totalResults,
        results: fetchedData.results,
      });
      setError(null);
    } catch (err) {
      if (seq !== fetchSeq.current) return;
      console.error('Error fetching data:', err);
      setError('Failed to load search results');
    } finally {
      if (seq === fetchSeq.current) {
        setIsLoading(false);
        setIsFetchingNextPage(false);
      }
    }
  }, [query, page, filters]);

  // Hide the toast automatically, like a toast library would.
  useEffect(() => {
    if (!error) return;
    const timeout = window.setTimeout(
      () => setError(null),
      TOAST_DISMISS_MS,
    );
    return () => window.clearTimeout(timeout);
  }, [error]);

  useEffect(() => {
    initiateFetchAdvancedSearch();
  }, [initiateFetchAdvancedSearch]);

  // Infinite scroll: sentinel observed with IntersectionObserver (rootMargin
  // 20px, threshold 1) exactly like the Search route.
  const handleLoadMore = useCallback(() => {
    if (!pageInfo?.hasNextPage) return;
    if (isLoading || isFetchingNextPage) return;
    if (loadingMoreRef.current) return;
    loadingMoreRef.current = true;
    setPage((prevPage) => prevPage + 1);
  }, [pageInfo?.hasNextPage, isLoading, isFetchingNextPage]);

  useEffect(() => {
    loadingMoreRef.current = false;
  }, [page]);

  useEffect(() => {
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries[0]?.isIntersecting) handleLoadMore();
      },
      { root: null, rootMargin: '20px', threshold: 1 },
    );
    const sentinel = document.getElementById('load-more');
    if (sentinel) observer.observe(sentinel);
    return () => {
      if (sentinel) observer.unobserve(sentinel);
      observer.disconnect();
    };
  }, [handleLoadMore]);

  const handleFiltersChange = useCallback(
    (nextFilters: SearchFilterValues) => {
      setSearchParams(serializeFilterValues(query, nextFilters), {
        replace: true,
      });
    },
    [query, setSearchParams],
  );

  const handleClearSearch = useCallback(() => {
    setInputValue('');
    setSearchParams(serializeFilterValues('', defaultFilterValues()), {
      replace: true,
    });
  }, [setSearchParams]);

  const hasNextPage = !!pageInfo?.hasNextPage;
  const isInitialLoading = isLoading && page === 1;
  const showErrorState = !!error && animeData.length === 0;
  const showEmptyState =
    !isInitialLoading && !showErrorState && visibleResults.length === 0;

  const totalResults = pageInfo?.totalResults;
  const resultLabel = isInitialLoading
    ? 'Searching the catalog…'
    : totalResults != null
      ? `${totalResults.toLocaleString()} ${
          totalResults === 1 ? 'title' : 'titles'
        } found`
      : '';

  return (
    <Page className='pageShell animFadeIn'>
      <Intro className='pageIntro'>
        <p className='pageKicker'>
          {query ? 'Search results' : 'Search Aniraku'}
        </p>
        <h1 className='pageTitle'>
          {query ? `“${query}”` : 'Discover something new'}
        </h1>
        <p className='pageLede'>
          {query
            ? 'Refine the list below, or start a new search.'
            : 'Search the full catalog by title, then narrow it by genre, year, or format.'}
        </p>
        <SearchField>
          <FiSearch className='searchGlyph' aria-hidden='true' />
          <input
            type='search'
            value={inputValue}
            onChange={(e) => setInputValue(e.target.value)}
            placeholder='Search anime…'
            aria-label='Search anime'
          />
          {inputValue && (
            <ClearSearchButton
              type='button'
              onClick={() => setInputValue('')}
              aria-label='Clear search text'
            >
              <FiX size={18} aria-hidden='true' />
            </ClearSearchButton>
          )}
        </SearchField>
      </Intro>

      <ResultsBar className='collectionBar'>
        <h2>{query ? 'Refine results' : 'Browse the catalog'}</h2>
        <ResultCount aria-live='polite'>{resultLabel}</ResultCount>
      </ResultsBar>

      <SearchFilters
        currentFilters={filters}
        onFiltersChange={handleFiltersChange}
      />

      <ResultsGrid>
        {isInitialLoading ? (
          <div className='cinemaGrid' aria-label='Loading search results'>
            {Array.from({ length: 15 }).map((_, index) => (
              <SkeletonCard key={index} />
            ))}
          </div>
        ) : showErrorState ? (
          <div className='emptyState'>
            <h2>Search is taking a break</h2>
            <p>Please refresh, or try again in a moment.</p>
          </div>
        ) : showEmptyState ? (
          <div className='emptyState'>
            <h2>No titles found</h2>
            <p>
              {query
                ? `Nothing matched “${query}” with these filters. Try another spelling or a broader search.`
                : 'No titles match these filters. Try loosening them to widen the catalog.'}
            </p>
            <button
              type='button'
              className='ghostButton'
              onClick={handleClearSearch}
            >
              Reset search and filters
            </button>
          </div>
        ) : (
          <div className='cinemaGrid'>
            {visibleResults.map((anime) => (
              <CardItem key={anime.id} anime={anime} posterOnly showSummary />
            ))}
          </div>
        )}
        {hasNextPage && <LoadMoreSentinel id='load-more' />}
        {isFetchingNextPage && (
          <LoadingMore aria-live='polite'>Loading more titles…</LoadingMore>
        )}
      </ResultsGrid>

      {error && (
        <ErrorToast role='alert'>
          <strong>{error}</strong>
          <span>Please try again later.</span>
        </ErrorToast>
      )}
    </Page>
  );
};

export default Search;
