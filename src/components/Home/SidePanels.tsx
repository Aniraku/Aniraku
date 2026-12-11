import React from 'react';
import styled from 'styled-components';
import { Link } from 'react-router-dom';
import { IoChevronForward } from 'react-icons/io5';
import { TbCards } from 'react-icons/tb';
import { resolveDisplayTitle } from '../../lib/displayLanguage';
import { FaStar } from 'react-icons/fa';
import type { Anime } from '../../hooks/animeInterface';
import StatusIndicator from '../shared/StatusIndicator';
import { infoPathFor } from '../../utils/animePaths';

// SidePanels — horizontal poster-card rails (Top Airing, Upcoming, Just
// Finished, Top Movies). Each rail: ember-chevron header, a scroll-snap row
// of portrait cards with rank badges, and a "View all" pill. Renders nothing
// when empty.

// Same format whitelist as the old side list (matched case-insensitively
// because the API may report "Movie" rather than "MOVIE").
const FORMATS = ['OVA', 'SPECIAL', 'TV', 'TV_SHORT', 'MOVIE', 'ONA', 'MUSIC'];
const DEFAULT_VISIBLE = 14;

const Panel = styled.section`
  display: flex;
  flex-direction: column;
  gap: 0.9rem;
  min-width: 0;
  overflow: hidden;
`;

const PanelWrapper = styled.div`
  display: flex;
  flex-direction: column;
`;

const PanelHeader = styled.header`
  display: flex;
  gap: 0.5rem;
  align-items: center;
  justify-content: space-between;
  padding: 0 0 0.75rem;

  > span {
    display: flex;
    gap: 0.5rem;
    align-items: center;
    font-size: clamp(1.25rem, 2vw, 1.65rem);
    font-weight: 700;
    letter-spacing: -0.035em;
    color: var(--global-text);

    svg {
      font-size: 1.1rem;
      color: var(--primary-accent);
      flex-shrink: 0;
    }
  }
`;

/* Horizontal scroll-snap row of portrait cards. */
const CardList = styled.div`
  display: flex;
  flex-direction: row;
  gap: 0.9rem;
  width: 100%;
  overflow-x: auto;
  overscroll-behavior-x: contain;
  scroll-snap-type: x proximity;
  padding-bottom: 0.5rem;
  scrollbar-width: none;

  &::-webkit-scrollbar {
    display: none;
  }
`;

const Card = styled(Link)`
  position: relative;
  display: flex;
  flex-direction: column;
  flex: 0 0 auto;
  width: clamp(9.25rem, 15vw, 13rem);
  scroll-snap-align: start;
  overflow: hidden;
  cursor: pointer;
  color: inherit;
  text-decoration: none;
  background-color: transparent;
  border-radius: var(--radius-md);
  transition: transform 0.2s ease-in-out;

  @media (hover: hover) and (pointer: fine) {
    &:hover {
      transform: translateY(-3px);
    }
  }
  &:active {
    transform: translateY(-1px) scale(0.98);
  }
`;

const CardImage = styled.div`
  position: relative;
  z-index: var(--z-index-above, 1);
  aspect-ratio: 2 / 3;
  overflow: hidden;
  background-color: var(--global-primary-skeleton);
  border-radius: var(--radius-md);

  img {
    width: 100%;
    height: 100%;
    object-fit: cover;
    transition: transform 0.45s var(--ease-out, cubic-bezier(0.16, 1, 0.3, 1)),
      filter 0.25s ease;
  }

  ${Card}:hover & {
    img {
      transform: scale(1.055);
      filter: brightness(0.78);
    }
  }
`;

const CardContent = styled.div`
  position: relative;
  z-index: var(--z-index-above, 1);
  display: flex;
  flex-direction: column;
  gap: 0.28rem;
  min-width: 0;
  padding: 0.65rem 0.05rem 0;
`;

const Title = styled.span`
  overflow: hidden;
  font-size: 0.88rem;
  font-weight: 620;
  line-height: 1.32;
  letter-spacing: -0.015em;
  color: var(--global-text);
  text-overflow: ellipsis;
  white-space: nowrap;
`;

// Rank chip flush with the poster's top-left corner: a flat ember square
// whose outer corner is clipped by the poster's own radius, so it reads as
// part of the frame. It sits clear of the card copy below the artwork.
const RankNumeral = styled.span`
  position: absolute;
  top: 0;
  left: 0;
  z-index: var(--z-index-above, 2);
  display: grid;
  place-items: center;
  min-width: 1.9rem;
  height: 1.9rem;
  padding: 0 0.3rem;
  font-size: 0.9rem;
  font-weight: 800;
  font-variant-numeric: tabular-nums;
  line-height: 1;
  color: var(--primary-accent-contrast);
  pointer-events: none;
  background-color: var(--primary-accent);
  border-radius: 0 0 0.6rem 0;
`;

const Details = styled.div`
  display: flex;
  flex-wrap: wrap;
  gap: 0.32rem 0.6rem;
  align-items: center;
  font-size: 0.73rem;
  font-weight: 500;
  color: var(--global-text-muted);
  font-variant-numeric: tabular-nums;

  svg {
    color: var(--global-text-muted);
  }
`;

const Summary = styled.span`
  display: -webkit-box;
  overflow: hidden;
  color: var(--global-text-muted);
  font-size: 0.74rem;
  font-weight: 450;
  line-height: 1.45;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 2;
`;

const Detail = styled.span`
  display: flex;
  flex-shrink: 0;
  gap: 0.15rem;
  align-items: center;
  font-weight: 500;

  svg {
    color: var(--global-text-muted);
  }
`;

/* Quiet "View all" pill that closes the rail. */
const ViewMoreButton = styled(Link)`
  display: flex;
  gap: 0.3rem;
  align-items: center;
  justify-content: center;
  width: fit-content;
  padding: 0.45rem 0.75rem;
  font-size: 0.85rem;
  font-weight: 600;
  color: var(--global-text-muted);
  text-align: center;
  cursor: pointer;
  background-color: transparent;
  border: 1px solid var(--global-border-color);
  border-radius: var(--radius-pill);
  font-family: var(--app-font-family);
  text-decoration: none;
  transition: 0.15s ease;

  @media (hover: hover) and (pointer: fine) {
    &:hover {
      color: var(--global-text);
      border-color: var(--global-text-muted);
    }
  }
  &:active {
    transform: scale(0.96);
  }
`;

/* Portrait skeleton cards for the rail's loading state. */
const SkeletonCard = styled.div`
  flex: 0 0 auto;
  width: clamp(8.5rem, 13vw, 10.5rem);
  aspect-ratio: 133 / 184;
  overflow: hidden;
  background-color: var(--global-card-bg);
  border-radius: var(--radius-md);

  svg {
    display: block;
    width: 100%;
    height: 100%;
    background-color: var(--global-primary-skeleton);
  }

  rect {
    fill: var(--global-secondary-skeleton);
  }
`;

export const SidePanel: React.FC<{
  title: string;
  animeData: Anime[];
  defaultVisible?: number;
  loading?: boolean;
  icon?: React.ReactNode;
  /** Full-list page the "View all" pill opens (e.g. `/search?status=...`). */
  listPath: string;
}> = ({
  title,
  animeData,
  defaultVisible = DEFAULT_VISIBLE,
  loading = false,
  icon,
  listPath,
}) => {
  const filtered = animeData.filter((a) =>
    FORMATS.includes((a.type || '').toUpperCase()),
  );

  // Renders the whole panel only when loading or non-empty.
  if (!loading && filtered.length === 0) return null;

  const visible = filtered.slice(0, defaultVisible);

  return (
    <Panel>
      <PanelWrapper>
        <PanelHeader>
          <span>
            {icon ?? <IoChevronForward aria-hidden='true' />}
            {title}
          </span>
          <ViewMoreButton
            to={listPath}
            aria-label={`View all ${title.toLowerCase()}`}
            title={`View all ${title.toLowerCase()}`}
          >
            View all
          </ViewMoreButton>
        </PanelHeader>
        <CardList aria-label={`${title} rail`}>
          {loading
            ? Array.from({ length: 6 }, (_, i) => (
                <SkeletonCard key={i} aria-hidden='true'>
                  <svg viewBox='0 0 170 235' preserveAspectRatio='none'>
                    <rect x='0' y='0' width='170' height='235' rx='10' ry='10' />
                  </svg>
                </SkeletonCard>
              ))
            : visible.map((anime, index) => {
                const name = resolveDisplayTitle(anime.title) || 'Untitled';
                const eps =
                  anime.totalEpisodes || Number(anime.episodes) || null;
                const isPartial =
                  anime.currentEpisode != null &&
                  eps != null &&
                  anime.currentEpisode > 0 &&
                  anime.currentEpisode < eps;
                return (
                  <Card
                    key={anime.id}
                    to={infoPathFor(anime)}
                    title={name}
                    aria-label={`Watch ${name}`}
                    style={
                      {
                        ['--side-list-accent' as string]:
                          anime.color || undefined,
                      } as React.CSSProperties
                    }
                  >
                    <CardImage>
                      <img
                        src={anime.thumbnail || anime.image}
                        alt={name}
                        loading='lazy'
                        decoding='async'
                        onError={(event) => {
                          event.currentTarget.style.visibility = 'hidden';
                        }}
                      />
                      <StatusIndicator
                        status={anime.status}
                        className='statusBadge'
                      />
                      <RankNumeral>{index + 1}</RankNumeral>
                    </CardImage>
                    <CardContent>
                      <Title>{name}</Title>
                      {anime.description && (
                        <Summary>
                          {anime.description
                            .replace(/<[^>]+>/g, ' ')
                            .replace(/\s+/g, ' ')
                            .trim()}
                        </Summary>
                      )}
                      <Details>
                        {!!anime.rating && (
                          <Detail>
                            <FaStar aria-hidden='true' />
                            {Math.round(anime.rating * 10)}
                          </Detail>
                        )}
                        {anime.type && <Detail>{anime.type}</Detail>}
                        {eps != null && eps > 0 && (
                          <Detail>
                            <TbCards aria-hidden='true' />
                            {isPartial
                              ? `${anime.currentEpisode}/${eps}`
                              : eps}
                          </Detail>
                        )}
                      </Details>
                    </CardContent>
                  </Card>
                );
              })}
        </CardList>
      </PanelWrapper>
    </Panel>
  );
};

export default SidePanel;
