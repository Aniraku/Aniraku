import { FC } from 'react';
import styled from 'styled-components';

/* Browse header band — the full-bleed page header: deep gradient field with
   an ember glow, huge title, optional sub. The Cinejoy browse-page pattern
   rebuilt in Aniraku's language (no photo, no glass). */
const Band = styled.div`
  position: relative;
  width: 100vw;
  margin-left: calc(50% - 50vw);
  padding: clamp(1.5rem, 4vw, 3rem) 0 clamp(1rem, 2vw, 1.5rem);
  background: transparent;
  border-bottom: 1px solid var(--line-soft);
`;

const Inner = styled.div`
  max-width: 122rem;
  margin: 0 auto;
  padding: 0 1rem;
`;

const Title = styled.h1`
  margin: 0;
  font-size: clamp(2.2rem, 5.2vw, 4.4rem);
  font-weight: 760;
  letter-spacing: -0.06em;
  line-height: 0.98;
  color: var(--global-text);

  span {
    display: inline-block;
    margin-left: 0.75rem;
    font-size: clamp(0.95rem, 1.6vw, 1.15rem);
    font-weight: 600;
    letter-spacing: 0;
    color: var(--global-text-muted);
  }
`;

const Sub = styled.p`
  margin: 0.7rem 0 0;
  max-width: 56ch;
  font-size: 0.95rem;
  line-height: 1.5;
  color: var(--global-text-muted);
`;

interface PageHeroProps {
  title: string;
  /** Muted suffix inside the title line (season, year, count…). */
  titleSuffix?: string;
  sub?: string;
}

export const PageHero: FC<PageHeroProps> = ({ title, titleSuffix, sub }) => (
  <Band>
    <Inner>
      <Title>
        {title}
        {titleSuffix ? <span>{titleSuffix}</span> : null}
      </Title>
      {sub ? <Sub>{sub}</Sub> : null}
    </Inner>
  </Band>
);

export default PageHero;
