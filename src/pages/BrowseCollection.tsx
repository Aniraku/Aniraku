import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { FaPlay, FaStar } from 'react-icons/fa';
import { FiInfo } from 'react-icons/fi';
import { fetchAdvancedSearch, type Anime } from '../index';
import CardItem from '../components/Cards/CardItem';
import { SkeletonCard } from '../components/Skeletons/Skeletons';
import { filterAdult, useNsfw } from '../hooks/useNsfw';
import { infoPathFor, watchPathFor } from '../utils/animePaths';
import { resolveDisplayTitle } from '../lib/displayLanguage';
import { useTitleLogo } from '../lib/titleLogo';
import { useSeo, breadcrumbLd } from '../utils/seo';

type CollectionMode = 'movies' | 'series';
type SortMode = 'popular' | 'top' | 'newest';

const PER_PAGE = 24;

const stripHtml = (value: string): string =>
  (value || '')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

const SORTS: Record<SortMode, { label: string; value: string }> = {
  popular: { label: 'Popular', value: 'POPULARITY_DESC' },
  top: { label: 'Top rated', value: 'SCORE_DESC' },
  newest: { label: 'Newest', value: 'START_DATE_DESC' },
};

interface BrowseCollectionProps {
  mode: CollectionMode;
}

const BrowseCollection = ({ mode }: BrowseCollectionProps) => {
  const isMovies = mode === 'movies';
  const pageTitle = isMovies ? 'Movies' : 'Shows';
  const pageLede = isMovies
    ? 'Feature films from the Aniraku catalog — hand-picked worlds, long-form stories, one sitting.'
    : 'Ongoing and complete series, ordered by what people are watching now.';
  const format = isMovies ? 'MOVIE' : 'TV';

  const [sortMode, setSortMode] = useState<SortMode>('popular');
  const [items, setItems] = useState<Anime[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState(false);
  const [retry, setRetry] = useState(0);
  const [heroIndex, setHeroIndex] = useState(0);
  const [page, setPage] = useState(1);
  const [hasNextPage, setHasNextPage] = useState(false);
  const [heroLogoFailed, setHeroLogoFailed] = useState(false);
  const loadMoreRef = useRef<HTMLDivElement | null>(null);
  const { nsfwEnabled } = useNsfw();

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(false);
    setPage(1);
    fetchAdvancedSearch('', 1, PER_PAGE, {
      format,
      sort: [SORTS[sortMode].value],
    })
      .then((data) => {
        if (cancelled) return;
        setItems(data.results ?? []);
        setHasNextPage(Boolean(data.hasNextPage));
      })
      .catch(() => {
        if (!cancelled) {
          setItems([]);
          setError(true);
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [format, sortMode, retry]);

  const visible = useMemo(
    () => filterAdult(items, nsfwEnabled),
    [items, nsfwEnabled],
  );
  const slides = useMemo(() => visible.slice(0, 6), [visible]);

  useEffect(() => {
    setHeroIndex(0);
  }, [sortMode, retry]);

  useEffect(() => {
    if (slides.length < 2) return;
    const timer = window.setInterval(
      () => setHeroIndex((index) => (index + 1) % slides.length),
      12000,
    );
    return () => window.clearInterval(timer);
  }, [slides.length]);

  const hero = slides[heroIndex] ?? visible[0];
  const heroLogo = useTitleLogo(hero?.id ?? '');

  useEffect(() => {
    setHeroLogoFailed(false);
  }, [heroLogo, hero?.id]);

  const loadMore = useCallback(async () => {
    if (loading || loadingMore || !hasNextPage) return;
    const nextPage = page + 1;
    setLoadingMore(true);
    try {
      const data = await fetchAdvancedSearch('', nextPage, PER_PAGE, {
        format,
        sort: [SORTS[sortMode].value],
      });
      setItems((previous) => {
        const seen = new Set(previous.map((item) => item.id));
        return [
          ...previous,
          ...(data.results ?? []).filter((item: Anime) => !seen.has(item.id)),
        ];
      });
      setPage(nextPage);
      setHasNextPage(Boolean(data.hasNextPage));
    } catch {
      setHasNextPage(false);
    } finally {
      setLoadingMore(false);
    }
  }, [format, hasNextPage, loading, loadingMore, page, sortMode]);

  useEffect(() => {
    const sentinel = loadMoreRef.current;
    if (!sentinel || !hasNextPage || loading) return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries[0]?.isIntersecting) void loadMore();
      },
      { rootMargin: '700px 0px' },
    );
    observer.observe(sentinel);
    return () => observer.disconnect();
  }, [hasNextPage, loadMore, loading]);

  // Title/description must match scripts/seo/pages.mjs exactly — the
  // prerendered document is what crawlers index first, and a different
  // runtime title made /series and /movies show up under the wrong name.
  useSeo({
    title: isMovies
      ? 'Anime Movies — Watch Anime Films Online Free | Aniraku'
      : 'Anime Series — Watch TV Anime Online Free | Aniraku',
    description: isMovies
      ? 'Browse anime films on Aniraku — feature-length stories from the AniList catalog, streaming free in HD with subtitles and dubs. Every film links to its synopsis and player.'
      : 'Browse ongoing and complete anime series on Aniraku. Ongoing shows and finished classics, ordered by popularity, score or release date, streaming free in HD with subtitles and dubs.',
    canonicalPath: `/${mode}`,
    jsonLd: breadcrumbLd(pageTitle, `/${mode}`),
  });

  const heroTitle = hero ? resolveDisplayTitle(hero.title) : pageTitle;
  const heroScore = hero?.rating ? Math.round(hero.rating * 10) : null;
  const heroYear = hero?.releaseDate || hero?.startDate?.year;

  return (
    <div className='pageShell'>
      <section className='browseHero' aria-label={`${pageTitle} spotlight`}>
        {slides.map((slide, index) => (
          <img
            key={slide.id}
            src={slide.bannerImage || slide.cover || slide.image}
            alt=''
            fetchPriority={index === 0 ? 'high' : 'low'}
            className={`browseHeroMedia${index === heroIndex ? ' is-active' : ''}`}
          />
        ))}
        <div className='browseHeroScrim' />
        <div className='browseHeroContent'>
          <p className='browseHeroEyebrow'>
            {pageTitle} · {isMovies ? 'Featured film' : 'Featured series'}
          </p>
          <h1 className='browseHeroTitle'>
            {heroLogo && !heroLogoFailed ? (
              <img
                src={heroLogo}
                alt={heroTitle}
                loading='eager'
                fetchPriority='high'
                decoding='async'
                onError={() => setHeroLogoFailed(true)}
              />
            ) : hero ? (
              heroTitle
            ) : (
              pageTitle
            )}
          </h1>
          {hero && (
            <div className='browseHeroMeta'>
              {heroScore != null && (
                <span>
                  <FaStar aria-hidden='true' />
                  {heroScore}
                </span>
              )}
              {heroYear ? <span>{heroYear}</span> : null}
              {hero.genres?.length ? (
                <span>{hero.genres.slice(0, 3).join(' · ')}</span>
              ) : null}
            </div>
          )}
          <p className='browseHeroCopy'>
            {hero?.description ? stripHtml(hero.description) : pageLede}
          </p>
          <div className='browseHeroActions'>
            {hero && (
              <>
                <Link
                  to={watchPathFor(hero)}
                  className='primaryButton'
                  aria-label={`Watch ${heroTitle}`}
                >
                  <FaPlay aria-hidden='true' />
                  Play
                </Link>
                <Link
                  to={infoPathFor(hero)}
                  className='iconButton'
                  aria-label={`More information about ${heroTitle}`}
                  title='More info'
                >
                  <FiInfo aria-hidden='true' />
                </Link>
              </>
            )}
          </div>
        </div>
        {slides.length > 1 && (
          <div className='browseHeroDots' role='tablist' aria-label={`${pageTitle} spotlight slides`}>
            {slides.map((slide, index) => (
              <button
                key={slide.id}
                type='button'
                role='tab'
                aria-selected={index === heroIndex}
                aria-label={`Show ${resolveDisplayTitle(slide.title)}`}
                className={index === heroIndex ? 'is-active' : ''}
                onClick={() => setHeroIndex(index)}
              />
            ))}
          </div>
        )}
      </section>

      <main className='collectionGrid'>
        <div className='collectionBar'>
          <h2>{sortMode === 'top' ? `Top rated ${pageTitle.toLowerCase()}` : `All ${pageTitle.toLowerCase()}`}</h2>
          <div className='collectionFilters' role='group' aria-label='Sort results'>
            {(Object.keys(SORTS) as SortMode[]).map((key) => (
              <button
                key={key}
                type='button'
                className='filterPill'
                aria-pressed={sortMode === key}
                onClick={() => setSortMode(key)}
              >
                {SORTS[key].label}
              </button>
            ))}
          </div>
        </div>

        {loading ? (
          <div className='cinemaGrid' aria-label='Loading titles'>
            {Array.from({ length: 18 }, (_, index) => (
              <SkeletonCard key={index} />
            ))}
          </div>
        ) : error ? (
          <div className='emptyState' style={{ marginTop: '1.5rem' }}>
            <h2>Couldn’t load this shelf</h2>
            <p>The AniList catalog did not answer. Try again in a moment.</p>
            <button
              type='button'
              className='primaryButton'
              onClick={() => setRetry((value) => value + 1)}
            >
              Try again
            </button>
          </div>
        ) : visible.length === 0 ? (
          <div className='emptyState' style={{ marginTop: '1.5rem' }}>
            <h2>No titles here yet</h2>
            <p>Try another sort or explore the full catalog.</p>
          </div>
        ) : (
          <>
            <div className='cinemaGrid'>
              {visible.map((anime) => (
                <CardItem key={anime.id} anime={anime} posterOnly showSummary />
              ))}
            </div>
            <div ref={loadMoreRef} className='browseLoadMore' aria-live='polite'>
              {loadingMore
                ? 'Loading more titles…'
                : hasNextPage
                  ? 'Scroll for more'
                  : 'End of the catalog'}
            </div>
          </>
        )}
      </main>
    </div>
  );
};

export default BrowseCollection;
