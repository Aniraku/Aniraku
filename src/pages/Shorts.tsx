import { useEffect, useMemo, useRef, useState } from 'react';
import { FaTimes } from 'react-icons/fa';
import { fetchTrendingAnime, type Anime } from '../index';
import { filterAdult, useNsfw } from '../hooks/useNsfw';
import { resolveDisplayTitle } from '../lib/displayLanguage';
import { useSeo, breadcrumbLd } from '../utils/seo';

const Shorts = () => {
  const [items, setItems] = useState<Anime[]>([]);
  const [loading, setLoading] = useState(true);
  const [activeId, setActiveId] = useState<string | null>(null);
  const itemRefs = useRef<Map<string, HTMLElement>>(new Map());
  const { nsfwEnabled } = useNsfw();

  useEffect(() => {
    let cancelled = false;
    fetchTrendingAnime(1, 30)
      .then((data) => {
        if (!cancelled) setItems(data.results ?? []);
      })
      .catch(() => {
        if (!cancelled) setItems([]);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const trailers = useMemo(
    () =>
      filterAdult(items, nsfwEnabled).filter((anime) => {
        const site = anime.trailer?.site?.toLowerCase();
        return Boolean(anime.trailer?.id) && (!site || site === 'youtube');
      }),
    [items, nsfwEnabled],
  );

  // Autoplay the first trailer as soon as the feed has data.
  useEffect(() => {
    if (!loading && trailers.length > 0) {
      setActiveId((current) => current ?? String(trailers[0].id));
    }
  }, [loading, trailers]);

  // Whichever card is centered in the feed becomes the playing one, so
  // scrolling autoplay-advances through the trailers (one iframe at a time).
  useEffect(() => {
    if (loading || trailers.length === 0) return;
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting && entry.intersectionRatio >= 0.6) {
            const id = (entry.target as HTMLElement).dataset.shortId;
            if (id) setActiveId(id);
          }
        }
      },
      { threshold: [0.6] },
    );
    itemRefs.current.forEach((el) => observer.observe(el));
    return () => observer.disconnect();
  }, [loading, trailers]);

  useEffect(() => {
    if (!activeId) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setActiveId(null);
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [activeId]);

  useSeo({
    title: 'Shorts — Anime Trailers | Aniraku',
    description:
      'Watch anime trailers and teasers in a fast vertical feed on Aniraku. Swipe through upcoming and airing series, then open the full title page to watch.',
    canonicalPath: '/shorts',
    jsonLd: breadcrumbLd('Shorts', '/shorts'),
  });

  return (
    <div className='pageShell shortsFeedPage'>
      <header className='shortsHead'>
        <div>
          <p className='pageKicker'>Trailers</p>
          <h1>Shorts</h1>
        </div>
        <p>Scroll to autoplay the next trailer.</p>
      </header>

      {loading ? (
        <div className='shortsFeed' aria-label='Loading trailers'>
          {Array.from({ length: 2 }, (_, index) => (
            <div key={index} className='shortFeedItem shortFeedSkeleton' />
          ))}
        </div>
      ) : trailers.length === 0 ? (
        <div className='emptyState'>
          <h2>No trailers in this frame</h2>
          <p>Trailer data is unavailable right now. Try again shortly.</p>
        </div>
      ) : (
        <div className='shortsFeed'>
          {trailers.map((anime) => {
            const title = resolveDisplayTitle(anime.title);
            const id = String(anime.id);
            const active = activeId === id;
            return (
              <article
                key={anime.id}
                data-short-id={id}
                ref={(el) => {
                  if (el) itemRefs.current.set(id, el);
                  else itemRefs.current.delete(id);
                }}
                className={`shortFeedItem${active ? ' is-playing' : ''}`}
              >
                {active ? (
                  <div className='shortInlineVideo'>
                    <iframe
                      src={`https://www.youtube-nocookie.com/embed/${anime.trailer.id}?autoplay=1&mute=1&loop=1&playlist=${anime.trailer.id}&rel=0&playsinline=1&modestbranding=1`}
                      title={`${title} trailer`}
                      allow='autoplay; encrypted-media; picture-in-picture'
                      allowFullScreen
                    />
                    <button
                      type='button'
                      className='shortInlineClose'
                      onClick={() => setActiveId(null)}
                      aria-label='Pause trailer'
                    >
                      <FaTimes />
                    </button>
                    <a
                      className='shortInlineExternal'
                      href={`https://www.youtube.com/watch?v=${anime.trailer.id}`}
                      target='_blank'
                      rel='noreferrer'
                    >
                      YouTube
                    </a>
                  </div>
                ) : (
                  <img
                    src={`https://i.ytimg.com/vi/${anime.trailer.id}/maxresdefault.jpg`}
                    alt=''
                    loading='lazy'
                    decoding='async'
                    onError={(event) => {
                      const img = event.currentTarget;
                      if (img.dataset.fallback) return;
                      img.dataset.fallback = '1';
                      img.src = `https://i.ytimg.com/vi/${anime.trailer.id}/mqdefault.jpg`;
                    }}
                  />
                )}
                <div className='shortFeedCopy'>
                  <strong>{title}</strong>
                  <span>
                    {anime.releaseDate || anime.startDate?.year || ''}
                    {anime.genres?.[0] ? ` · ${anime.genres[0]}` : ''}
                  </span>
                </div>
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
};

export default Shorts;
