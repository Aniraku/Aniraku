import React from 'react';
import styled from 'styled-components';
import { Link } from 'react-router-dom';
import { TbCards } from 'react-icons/tb';
import { FaStar } from 'react-icons/fa';
import type { Anime } from '../../hooks/animeInterface';
import StatusIndicator from '../shared/StatusIndicator';
import { infoPathFor } from '../../utils/animePaths';
import { filterAdult, useNsfw } from '../../hooks/useNsfw';
import { resolveDisplayTitle } from '../../lib/displayLanguage';

/* Related / Recommendations rails — same language as the home rails:
   title-case section header, unboxed panel, quiet hover cards, plain meta
   line instead of pill chips. */

const Sidebar = styled.div`
  display: flex;
  flex-direction: column;
  gap: 1.75rem;
  width: 100%;
  min-width: 0;

  .Section-Title {
    display: flex;
    gap: 0.4rem;
    align-items: center;
    margin: 0 0 0.85rem;
    padding: 0;
    color: var(--global-text);
    font-size: clamp(1.1rem, 1.8vw, 1.35rem);
    font-weight: 700;
    letter-spacing: -0.03em;
  }
`;

/* Recommendations read as a poster-card grid, matching the rest of the
   site, instead of a narrow stacked sidebar list. */
const SidebarContainer = styled.div`
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(15rem, 1fr));
  gap: 0.75rem;
  padding: 0;
  background-color: transparent;
  border: none;
  border-radius: 0;

  .Section-Title {
    grid-column: 1 / -1;
  }

  @media (max-width: 640px) {
    grid-template-columns: 1fr;
  }
`;

// Rail card: poster + quiet meta, hover lifts the surface — no margin
// slide, no brightness filters, no pill chips.
const Card = styled.div`
  position: relative;
  display: flex;
  align-items: stretch;
  min-height: 5.5rem;
  background-color: var(--global-card-bg);
  border-radius: var(--radius-md);
  align-items: center;
  overflow: hidden;
  gap: 0.6rem;
  cursor: pointer;
  animation: slideUp 0.5s ease-in-out;
  animation-fill-mode: backwards;
  transition:
    background-color 0.2s ease-in-out,
    transform 0.2s ease-in-out;

  @media (hover: hover) and (pointer: fine) {
    &:hover {
      background-color: var(--global-button-hover-bg);
      transform: translateX(2px);
    }
  }
  &:active {
    transform: translateX(2px);
  }
`;

const AnimeImage = styled.img`
  width: 4rem;
  align-self: stretch;
  object-fit: cover;
  border-radius: var(--radius-sm) 0 0 var(--radius-sm);
`;

const Info = styled.div`
  min-width: 0;
  flex: 1;
`;

const Title = styled.p`
  display: -webkit-box;
  margin: 0 0 0.3rem;
  overflow: hidden;
  font-size: 0.9rem;
  font-weight: 600;
  line-height: 1.3;
  line-clamp: 2;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
`;

const Summary = styled.p`
  display: -webkit-box;
  margin: 0.15rem 0 0.3rem;
  overflow: hidden;
  color: var(--global-text-muted);
  font-size: 0.7rem;
  line-height: 1.45;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 2;
`;

const Details = styled.p`
  display: flex;
  flex-wrap: wrap;
  gap: 0.45rem;
  align-items: center;
  margin: 0;
  padding-left: 0.5rem;
  font-size: 0.75rem;
  font-weight: 500;
  color: var(--global-text-muted);

  svg {
    color: var(--global-text-muted);
  }
`;

// Plain muted meta segment — no chip chrome.
const DetailSegment = styled.span`
  display: inline-flex;
  align-items: center;
  gap: 0.25rem;
`;

const stripSummary = (value?: string): string =>
  (value || '')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

export const AnimeDataList: React.FC<{ animeData: Anime }> = ({
  animeData,
}) => {
  // NSFW gate: adult relations/recommendations drop while the preference
  // is off (same Hentai-genre rule as every browse surface).
  const { nsfwEnabled } = useNsfw();
  const filteredRecommendations = filterAdult(
    animeData.recommendations.filter((rec) =>
      ['OVA', 'SPECIAL', 'TV', 'TV_SHORT', 'MOVIE', 'ONA', 'MUSIC'].includes(
        rec.type || '',
      ),
    ),
    nsfwEnabled,
  );

  const filteredRelations = filterAdult(
    animeData.relations.filter((rel) =>
      ['OVA', 'SPECIAL', 'TV', 'TV_SHORT', 'MOVIE', 'ONA', 'MUSIC'].includes(
        rel.type || '',
      ),
    ),
    nsfwEnabled,
  );

  return (
    <Sidebar>
      {filteredRelations.length > 0 && (
        <SidebarContainer>
          <>
            <p className='Section-Title'>Related</p>
            {filteredRelations
              .slice(0, window.innerWidth > 500 ? 5 : 3)
              .map((relation, index) => (
                <Link
                  to={infoPathFor(relation)}
                  key={relation.id}
                  style={{ textDecoration: 'none', color: 'inherit' }}
                  title={`Watch ${resolveDisplayTitle(relation.title)}`}
                  aria-label={`Watch ${resolveDisplayTitle(relation.title)}`}
                >
                  <Card style={{ animationDelay: `${index * 0.1}s` }}>
                    <AnimeImage
                      src={relation.image}
                      alt={resolveDisplayTitle(relation.title)}
                      loading='lazy'
                      decoding='async'
                    />
                    <StatusIndicator
                      status={relation.status}
                      className='statusBadge'
                    />
                    <Info>
                      <Title>
                        {resolveDisplayTitle(relation.title)}
                      </Title>
                      {stripSummary((relation as { description?: string }).description) && (
                        <Summary>
                          {stripSummary((relation as { description?: string }).description)}
                        </Summary>
                      )}
                      <Details
                        aria-label={`Details about ${resolveDisplayTitle(relation.title)}`}
                      >
                        {relation.type && (
                          <DetailSegment>{relation.type}</DetailSegment>
                        )}
                        {relation.episodes && (
                          <DetailSegment>
                            <TbCards aria-hidden='true' />
                            {`${relation.episodes}`}
                          </DetailSegment>
                        )}
                        {relation.rating && (
                          <DetailSegment>
                            <FaStar aria-hidden='true' />
                            {`${relation.rating}`}
                          </DetailSegment>
                        )}
                      </Details>
                    </Info>
                  </Card>
                </Link>
              ))}
          </>
        </SidebarContainer>
      )}
      {filteredRecommendations.length > 0 && (
        <SidebarContainer>
          <>
            <p className='Section-Title'>Recommendations</p>
            {filteredRecommendations
              .slice(0, window.innerWidth > 500 ? 5 : 3)
              .map((recommendation, index) => (
                <Link
                  to={infoPathFor(recommendation)}
                  key={recommendation.id}
                  style={{ textDecoration: 'none', color: 'inherit' }}
                  title={`Watch ${resolveDisplayTitle(recommendation.title)}`}
                  aria-label={`Watch ${resolveDisplayTitle(recommendation.title)}`}
                >
                  <Card style={{ animationDelay: `${index * 0.1}s` }}>
                    <AnimeImage
                      src={recommendation.image}
                      alt={resolveDisplayTitle(recommendation.title)}
                      loading='lazy'
                      decoding='async'
                    />
                    <Info>
                      <Title>
                        {resolveDisplayTitle(recommendation.title)}
                      </Title>
                      {stripSummary((recommendation as { description?: string }).description) && (
                        <Summary>
                          {stripSummary((recommendation as { description?: string }).description)}
                        </Summary>
                      )}
                      <Details
                        aria-label={`Details about ${resolveDisplayTitle(recommendation.title)}`}
                      >
                        {recommendation.type && (
                          <DetailSegment>{recommendation.type}</DetailSegment>
                        )}
                        {recommendation.episodes && (
                          <DetailSegment>
                            <TbCards aria-hidden='true' />
                            {`${recommendation.episodes}`}
                          </DetailSegment>
                        )}
                        {recommendation.rating && (
                          <DetailSegment>
                            <FaStar aria-hidden='true' />
                            {`${recommendation.rating}`}
                          </DetailSegment>
                        )}
                      </Details>
                    </Info>
                  </Card>
                </Link>
              ))}
          </>
        </SidebarContainer>
      )}
    </Sidebar>
  );
};
