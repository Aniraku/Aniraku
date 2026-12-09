import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { FaBookmark, FaStar, FaTv } from 'react-icons/fa';
import { useBookmarks } from '../hooks/useBookmarks';
import { fetchAnimeInfoBatch, type Anime } from '../index';
import {
  LIST_STATUSES,
  LIST_STATUS_LABELS,
  normalizeListStatus,
  type ListStatus,
} from '../lib/listStatus';
import { useSeo, breadcrumbLd } from '../utils/seo';
import { showToast } from '../components/Toaster';

const MyList = () => {
  const { bookmarks, toggleBookmark } = useBookmarks();
  const [details, setDetails] = useState<Record<string, Anime>>({});
  const [statusFilter, setStatusFilter] = useState<ListStatus | 'ALL'>('ALL');

  useSeo({
    title: 'My List — Saved Anime | Aniraku',
    description:
      'Your saved anime, films and series on Aniraku. Keep a watchlist and pick up where you left off.',
    canonicalPath: '/lists',
    // Personal saved-list state — no unique content for crawlers.
    noindex: true,
    jsonLd: breadcrumbLd('My List', '/lists'),
  });

  const sorted = useMemo(
    () => [...bookmarks].sort((a, b) => (b.added_at || 0) - (a.added_at || 0)),
    [bookmarks],
  );

  const statusOf = (item: { status?: string | null }): ListStatus =>
    normalizeListStatus(item.status) ?? 'CURRENT';

  const visible = useMemo(
    () =>
      statusFilter === 'ALL'
        ? sorted
        : sorted.filter((item) => statusOf(item) === statusFilter),
    [sorted, statusFilter],
  );

  const idsKey = sorted.map((item) => String(item.id)).join(',');
  useEffect(() => {
    if (!idsKey) return;
    let cancelled = false;
    const ids = idsKey.split(',').filter(Boolean);
    // Bookmarks can settle in two passes (local mirror → server rows).
    // Coalesce those into one batch instead of firing overlapping shelves.
    const timer = window.setTimeout(() => {
      void fetchAnimeInfoBatch(ids).then((next: Record<string, Anime>) => {
        if (!cancelled) setDetails(next);
      });
    }, 250);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [idsKey]);

  return (
    <div className='pageShell'>
      <header className='pageIntro'>
        <p className='pageKicker'>Your library</p>
        <h1 className='pageTitle'>My List</h1>
        <p className='pageLede'>
          Everything you saved, in one place. Add titles from any poster or
          detail page; your list follows you when you sign in.
        </p>
        <p className='libraryMeta'>
          {sorted.length === 0
            ? 'Nothing saved yet'
            : `${sorted.length} title${sorted.length === 1 ? '' : 's'} saved`}
        </p>
      </header>

      {sorted.length === 0 ? (
        <div className='emptyState'>
          <FaBookmark size={26} aria-hidden='true' style={{ color: 'var(--primary-accent)' }} />
          <h2>Your list is waiting</h2>
          <p>
            Save a title with the bookmark control on any poster. It will stay
            here across visits and sync to your account.
          </p>
          <Link to='/movies' className='primaryButton'>
            Browse movies
          </Link>
          <Link to='/series' className='ghostButton'>
            <FaTv aria-hidden='true' />
            Browse shows
          </Link>
        </div>
      ) : (
        <>
        <div className='collectionBar' style={{ paddingTop: 0 }}>
          <div className='collectionFilters' role='group' aria-label='Filter by list status'>
            {(['ALL', ...LIST_STATUSES] as const).map((status) => {
              const count =
                status === 'ALL'
                  ? sorted.length
                  : sorted.filter((item) => statusOf(item) === status).length;
              if (status !== 'ALL' && count === 0) return null;
              return (
                <button
                  key={status}
                  type='button'
                  className='filterPill'
                  aria-pressed={statusFilter === status}
                  onClick={() => setStatusFilter(status)}
                >
                  {status === 'ALL' ? 'All' : LIST_STATUS_LABELS[status]} · {count}
                </button>
              );
            })}
          </div>
        </div>
        <div className='libraryGrid'>
          {visible.map((item) => (
            <div key={item.id} className='libraryCard'>
              <Link
                to={`/info/${item.id}`}
                className='libraryPoster'
                aria-label={`Open ${item.title || 'saved title'}`}
              >
                {item.image ? (
                  <img
                    src={item.image}
                    alt=''
                    loading='lazy'
                    decoding='async'
                  />
                ) : null}
                <span className='libraryStatusBadge'>
                  {LIST_STATUS_LABELS[statusOf(item)]}
                </span>
              </Link>
              <button
                type='button'
                className='libraryRemove'
                aria-label={`Remove ${item.title || 'title'} from My List`}
                title='Remove from My List'
                onClick={() => {
                  void toggleBookmark({
                    id: item.id,
                    title: item.title,
                    image: item.image,
                  }).then(() => {
                    showToast(`Removed ${item.title || 'title'} from My List`, {
                      type: 'success',
                    });
                  });
                }}
              >
                <FaBookmark size={12} aria-hidden='true' />
              </button>
              <Link to={`/info/${item.id}`} className='libraryTitle'>
                {item.title || 'Untitled'}
              </Link>
              {(() => {
                const detail = details[String(item.id)];
                const summary = (detail?.description || '')
                  .replace(/<[^>]+>/g, ' ')
                  .replace(/\s+/g, ' ')
                  .trim();
                return summary ? (
                  <span className='librarySummary'>{summary}</span>
                ) : null;
              })()}
              <span className='libraryMeta'>
                {details[String(item.id)]?.type && (
                  <span>{details[String(item.id)].type}</span>
                )}
                {details[String(item.id)]?.releaseDate && (
                  <span>{details[String(item.id)].releaseDate}</span>
                )}
                {details[String(item.id)]?.totalEpisodes ? (
                  <span>{details[String(item.id)].totalEpisodes} eps</span>
                ) : null}
                {details[String(item.id)]?.rating ? (
                  <span className='libraryScore'>
                    <FaStar aria-hidden='true' />
                    {Math.round(details[String(item.id)].rating * 10)}
                  </span>
                ) : null}
              </span>
            </div>
          ))}
        </div>
        </>
      )}
    </div>
  );
};

export default MyList;
