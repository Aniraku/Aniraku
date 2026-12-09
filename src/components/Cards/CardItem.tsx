import React, { memo, useEffect, useMemo, useRef } from 'react';
import { Link } from 'react-router-dom';
import { FaStar, FaClosedCaptioning, FaPlay } from 'react-icons/fa';
import { MdRecordVoiceOver } from 'react-icons/md';
import type { Anime } from '../../hooks/animeInterface';
import { SkeletonBox } from '../Skeletons/Skeletons';
import PosterBadges from './PosterBadges';
import { infoPathFor } from '../../utils/animePaths';
import { resolveDisplayTitle } from '../../lib/displayLanguage';
// Whole-anime sub/dub counts: the backend's fast /track endpoint cached
// locally (lib/audioTracks) — one cheap request per card, deduped, fired
// only once the card scrolls near the viewport.
import {
  ensureTrackCounts,
  useTrackCounts,
  type TrackCounts,
} from '../../lib/audioTracks';
import { ANIRAKU_API_BASE } from '../../hooks/useApi';

interface CardItemProps {
  anime: Anime;
  /** Collection-grid presentation: clean poster plus title/meta under it. */
  posterOnly?: boolean;
  /** Show a short synopsis under the title/meta (poster cards). */
  showSummary?: boolean;
}

const stripSummary = (value: string): string =>
  (value || '')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

const CardItem: React.FC<CardItemProps> = ({
  anime,
  posterOnly = false,
  showSummary = false,
}) => {
  const displayTitle = resolveDisplayTitle(anime.title);
  const summary = showSummary ? stripSummary(anime.description) : '';

  const year = anime.releaseDate || '?';
  const format = anime.type || '?';
  const rawScore = anime.rating;
  const score = rawScore ? Math.round(rawScore * 10) : '?';

  // Parity: show the aired episode count until airing finishes,
  // then switch to the final total.
  const currentEpisode = useMemo(() => {
    const Y = anime.totalEpisodes ?? 0;
    if (anime.nextAiringEpisode?.airingAt) {
      const airingAt = anime.nextAiringEpisode.airingAt;
      const ep = anime.nextAiringEpisode.episode;
      const J = airingAt > Math.floor(Date.now() / 1000) ? ep - 1 : ep;
      if (J > 0) return Y > 0 && J !== Y ? `${J} / ${Y}` : `${J}`;
    }
    return Y > 0 ? `${Y}` : '?';
  }, [anime.nextAiringEpisode, anime.totalEpisodes]);

  // Numeric aired count — the sub fallback when the /track endpoint has no
  // entry for this title (providers subtitle every aired episode).
  const airedCount = useMemo(() => {
    const Y = Math.floor(Number(anime.totalEpisodes) || 0);
    const next = anime.nextAiringEpisode;
    if (next?.airingAt && next.airingAt > Math.floor(Date.now() / 1000)) {
      return Math.max((next.episode ?? 1) - 1, 0);
    }
    return Y;
  }, [anime.totalEpisodes, anime.nextAiringEpisode]);

  // Fire the (cached, deduped) /track fetch only once the card scrolls near
  // the viewport — a grid mount shouldn't open a request per card for tiles
  // nobody has scrolled to. Falls back to fetch-on-mount without IO.
  const rootRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!anime.id) return;
    const id = String(anime.id);
    const el = rootRef.current;
    if (!el || typeof IntersectionObserver === 'undefined') {
      void ensureTrackCounts(id, ANIRAKU_API_BASE);
      return;
    }
    let fired = false;
    const io = new IntersectionObserver(
      (entries) => {
        if (!fired && entries.some((entry) => entry.isIntersecting)) {
          fired = true;
          io.disconnect();
          void ensureTrackCounts(id, ANIRAKU_API_BASE);
        }
      },
      { rootMargin: '400px 0px' },
    );
    io.observe(el);
    return () => io.disconnect();
  }, [anime.id]);
  const trackCounts: TrackCounts | null = useTrackCounts(String(anime.id));

  const subCount =
    trackCounts && !trackCounts.missing
      ? Math.max(trackCounts.sub, 0)
      : airedCount;
  const dubCount = trackCounts && !trackCounts.missing ? trackCounts.dub : 0;

  const hoverColor = anime.color
    ? ({ '--card-title-hover-color': anime.color } as React.CSSProperties)
    : undefined;

  return (
    <div
      className={`cardItem${posterOnly ? ' cardItem--poster' : ''}`}
      ref={rootRef}
    >
      <Link
        to={infoPathFor(anime)}
        className='card'
        aria-label={`Play ${displayTitle}`}
        style={hoverColor}
      >
        <div
          className='cardImgContainer'
          style={{ '--img-ratio': '133 / 184' } as React.CSSProperties}
        >
          <img
            src={anime.thumbnail || anime.image}
            alt={`Play ${displayTitle}`}
            loading='lazy'
            decoding='async'
            className='cardImg'
            onError={(event) => {
              // Ad-blockers/CDN failures should leave the quiet poster well,
              // not a broken-image glyph.
              event.currentTarget.style.visibility = 'hidden';
            }}
          />
          <div className='playIcon' aria-label='Play'>
            <FaPlay />
          </div>
          {!posterOnly && (
            <PosterBadges anime={anime} ep={airedCount || undefined} />
          )}
        </div>
        {posterOnly && (
          <div className='collectionCardMeta'>
            <span className='collectionCardTitle'>{displayTitle}</span>
            <span className='collectionCardSub'>
              <span>
                {format} · {year}
              </span>
              {!!anime.totalEpisodes && (
                <span>{anime.totalEpisodes} eps</span>
              )}
              {score !== '?' && (
                <span className='collectionCardScore'>
                  <FaStar aria-hidden='true' />
                  {score}
                </span>
              )}
            </span>
            {summary && (
              <span className='collectionCardSummary'>{summary}</span>
            )}
          </div>
        )}
        {!posterOnly && (
        <div className='titleContainer'>
          <div className='titleWrapper'>
            <span className='title'>{displayTitle}</span>
          </div>
          <div className='cardDetails'>
            <span className='cardDetail'>
              {format} · {year}
            </span>
            <span
              className='cardDetail'
              title={`${subCount} episodes with sub`}
            >
              <FaClosedCaptioning aria-hidden='true' />
              {subCount > 0 ? subCount : currentEpisode}
            </span>
            {dubCount > 0 && (
              <span
                className='cardDetail'
                title={`${dubCount} episodes with dub`}
              >
                <MdRecordVoiceOver aria-hidden='true' />
                {dubCount}
              </span>
            )}
            <span className='cardDetail score'>
              <FaStar aria-label='Score' />
              {score}
            </span>
          </div>
        </div>
        )}
      </Link>
    </div>
  );
};

export const CardItemSkeleton: React.FC = () => {
  return (
    <div className='cardItem'>
      <div className='card'>
        <div
          className='cardImgContainer'
          style={{ '--img-ratio': '133 / 184' } as React.CSSProperties}
        >
          <SkeletonBox style={{ width: '100%', height: '100%' }} />
        </div>
        <div className='titleContainer'>
          <div className='titleWrapper'>
            <SkeletonBox style={{ width: '80%', height: '1rem' }} />
          </div>
          <div className='cardDetails'>
            <SkeletonBox style={{ width: '2rem', height: '1rem' }} />
            <SkeletonBox style={{ width: '3rem', height: '1rem' }} />
            <SkeletonBox style={{ width: '4rem', height: '1rem' }} />
          </div>
        </div>
      </div>
    </div>
  );
};

export default memo(CardItem);
