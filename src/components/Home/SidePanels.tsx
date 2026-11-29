import React from 'react';
import styled from 'styled-components';
import { Link } from 'react-router-dom';
import { IoChevronForward, IoChevronDown } from 'react-icons/io5';
import { TbCards } from 'react-icons/tb';
import { resolveDisplayTitle } from '../../lib/displayLanguage';
import { FaStar } from 'react-icons/fa';
import type { Anime } from '../../hooks/animeInterface';
import StatusIndicator from '../shared/StatusIndicator';
import { infoPathFor } from '../../utils/animePaths';

// SidePanels — side-list sections: TOP AIRING, UPCOMING, JUST FINISHED, TOP
// MOVIES. Bordered wrapper contains the header, the 6rem cards (poster +
// title/status + a plain meta line), and a boxed chevron-down link at the
// bottom that navigates to the full list page (`listPath`) rather than
// expanding in place. Renders nothing when empty.

// Same format whitelist as the side list (matched case-insensitively
// because the API may report "Movie" rather than "MOVIE").
const FORMATS = ['OVA', 'SPECIAL', 'TV', 'TV_SHORT', 'MOVIE', 'ONA', 'MUSIC'];
const DEFAULT_VISIBLE = 5;

const Panel = styled.section`
  display: flex;
  flex-direction: column;
  gap: 0.75rem;
  min-width: 0;
  overflow: hidden;
`;

/* Rails sit directly on the page ground — no boxed wrapper. */
const PanelWrapper = styled.div`
  display: flex;
  flex-direction: column;
  padding: 0;
  background-color: transparent;
  border: none;
  border-radius: 0;
`;

const PanelHeader = styled.header`
  display: flex;
  gap: 0.4rem;
  align-items: center;
  padding: 0 0 0.75rem;
  font-size: 1.25rem;
  font-weight: 700;
  letter-spacing: -0.01em;
  color: var(--global-text);

  svg {
    font-size: 1.1rem;
    color: var(--primary-accent);
    flex-shrink: 0;
  }
`;

const CardList = styled.div`
  display: flex;
  flex-direction: column;
  gap: 0.4rem;
  scrollbar-width: none;
  border-radius: var(--radius-md);

  &::-webkit-scrollbar {
    display: none;
  }
`;

const Card = styled(Link)`
  position: relative;
  display: flex;
  gap: 0.6rem;
  align-items: center;
  height: 5.5rem;
  overflow: hidden;
  cursor: pointer;
  color: inherit;
  text-decoration: none;
  background-color: var(--global-card-bg);
  border-radius: var(--radius-md);
  transition:
    background-color 0.2s ease-in-out,
    transform 0.2s ease-in-out;

  &:hover,
  &:active,
  &:focus {
    color: var(--side-list-accent, var(--global-text));
    background-color: var(--global-button-hover-bg);
    transform: translateX(2px);
  }
`;

const CardImage = styled.div`
  position: relative;
  z-index: var(--z-index-above, 1);
  width: 4rem;
  min-width: 4rem;
  height: 5.5rem;
  overflow: hidden;
  background-color: var(--global-primary-skeleton);
  border-radius: var(--radius-sm) 0 0 var(--radius-sm);

  img {
    width: 4rem;
    height: 5.5rem;
    object-fit: cover;
  }
`;

const CardContent = styled.div`
  position: relative;
  z-index: var(--z-index-above, 1);
  min-width: 0;
  flex: 1;
`;

const TitleRow = styled.div`
  display: flex;
  gap: 0.5rem;
  align-items: center;
  padding: 0.5rem;
  cursor: pointer;
  border-radius: var(--global-border-radius);
`;

const Title = styled.span`
  display: -webkit-box;
  overflow: hidden;
  font-size: 0.95rem;
  font-weight: 600;
  letter-spacing: 0.01em;
  line-height: 1.25;
  line-clamp: 2;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
`;

// Big rank numeral over the poster's bottom-left corner (Re:Anime's
// Top-Trending look) — index+1 of the visible list.
const RankNumeral = styled.span`
  position: absolute;
  bottom: -0.2rem;
  left: 0.15rem;
  z-index: var(--z-index-above, 2);
  font-size: 1.9rem;
  font-weight: 800;
  font-style: italic;
  line-height: 1;
  color: #fff;
  pointer-events: none;
  text-shadow: 0 1px 3px rgba(0, 0, 0, 0.85);
`;

const Details = styled.div`
  display: flex;
  gap: 0.3rem;
  align-items: center;
  margin: 0.2rem 1.25rem 0 0.5rem;
  font-size: 0.75rem;
  color: var(--global-text-muted);

  svg {
    color: var(--side-list-accent, var(--primary-accent));
  }
`;

// Plain muted meta segments — no chip chrome; the row reads as one quiet
// "★ 85 · TV · 12" line.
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

/* Quiet "View all" text link that closes the rail — no boxed chrome. */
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

// 96px skeleton rows matching the content-loader rects.
const SkeletonRow = styled.div`
  height: 5.5rem;
  overflow: hidden;
  background-color: var(--global-card-bg);
  border-radius: var(--radius-md);

  svg {
    display: block;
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
  /** Full-list page the bottom chevron opens (e.g. `/search?status=...`). */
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
          {icon ?? <IoChevronForward />}
          {title}
        </PanelHeader>
        <CardList>
          {loading
            ? Array.from({ length: DEFAULT_VISIBLE }, (_, i) => (
                <SkeletonRow key={i}>
                  <svg
                    width='100%'
                    height='96'
                    viewBox='0 0 400 96'
                    preserveAspectRatio='xMinYMin slice'
                  >
                    <rect x='0' y='0' width='68' height='96' rx='5' ry='5' />
                    <rect x='85' y='23' width='220' height='13' rx='5' ry='5' />
                    <rect x='95' y='45' width='180' height='10' rx='5' ry='5' />
                    <rect x='95' y='65' width='140' height='10' rx='5' ry='5' />
                  </svg>
                </SkeletonRow>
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
                        animationDelay: `${index * 0.1}s`,
                      } as React.CSSProperties
                    }
                  >
                    <CardImage>
                      <img
                        src={anime.thumbnail || anime.image}
                        alt={name}
                        loading='lazy'
                        decoding='async'
                      />
                      <StatusIndicator
                        status={anime.status}
                        className='statusBadge'
                      />
                      <RankNumeral>{index + 1}</RankNumeral>
                    </CardImage>
                    <CardContent>
                      <TitleRow>
                        <Title>{name}</Title>
                      </TitleRow>
                      <Details>
                        {!!anime.rating && (
                          <Detail>
                            <FaStar />
                            {Math.round(anime.rating * 10)}
                          </Detail>
                        )}
                        {anime.type && <Detail>{anime.type}</Detail>}
                        {eps != null && eps > 0 && (
                          <Detail>
                            <TbCards />
                            {isPartial
                              ? `${anime.currentEpisode} / ${eps}`
                              : ` ${eps}`}
                          </Detail>
                        )}
                      </Details>
                    </CardContent>
                  </Card>
                );
              })}
        </CardList>
        <ViewMoreButton
          to={listPath}
          aria-label={`View all ${title.toLowerCase()}`}
          title={`View all ${title.toLowerCase()}`}
        >
          View all
          <IoChevronDown size={16} />
        </ViewMoreButton>
      </PanelWrapper>
    </Panel>
  );
};
