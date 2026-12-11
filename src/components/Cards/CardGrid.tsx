import React from "react";
import styled from "styled-components";
import CardItem from "./CardItem";
import { Anime } from "../../hooks/animeInterface";

// Grid container matching the card grid metrics.
// Exported as StyledCardGrid so pages can wrap grid + skeletons in one
// centered container (matches original app pattern).
export const StyledCardGrid = styled.div`
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(10.5rem, 1fr));
  /* Rows breathe more than columns: each card carries a two-line title and
     meta under the poster. */
  gap: 2.25rem 1.5rem;
  width: 100%;
  padding: 0 0 2rem;
  margin-inline: auto;

  @media (max-width: 1350px) {
    grid-template-columns: repeat(auto-fill, minmax(10rem, 1fr));
    gap: 1.75rem 1.25rem;
  }

  @media (max-width: 800px) {
    grid-template-columns: repeat(auto-fill, minmax(8rem, 1fr));
    gap: 1.4rem 0.9rem;
  }

  @media (max-width: 450px) {
    grid-template-columns: repeat(auto-fill, minmax(6.5rem, 1fr));
    gap: 1.15rem 0.7rem;
  }
`;

interface CardGridProps {
  /** Anime array (new API-style call sites pass animeData) */
  animeData?: Anime[];
  /** Alias kept for legacy call sites (WatchingAnilist etc.) */
  animeList?: Anime[];
  /** Whether more pages are available (infinite scroll) */
  hasNextPage?: boolean;
  /** Callback fired when the sentinel enters the viewport */
  onLoadMore?: () => void;
  /** Optional children (skeletons) rendered inside the grid container */
  children?: React.ReactNode;
  /** Collection presentation with visible title/meta under the poster. */
  posterOnly?: boolean;
  /** Include a short synopsis under the title/meta. */
  showSummary?: boolean;
}

/**
 * Renders a responsive grid of CardItems. Infinite scrolling is handled
 * by the caller (Trending/Home already set up IntersectionObserver sentinels).
 */
const CardGrid: React.FC<CardGridProps> = ({
  animeData,
  animeList,
  children,
  posterOnly = false,
  showSummary = false,
}) => {
  const list = animeData ?? animeList ?? [];

  return (
    <StyledCardGrid>
      {list.map((anime) => (
        <CardItem
          key={anime.id}
          anime={anime}
          posterOnly={posterOnly}
          showSummary={showSummary}
        />
      ))}
      {children}
    </StyledCardGrid>
  );
};

export default CardGrid;
