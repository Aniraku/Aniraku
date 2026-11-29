import { FC, useEffect, useMemo, useRef, useState } from 'react';
import styled from 'styled-components';
import { Link } from 'react-router-dom';
import { IoChevronBack, IoChevronForward } from 'react-icons/io5';
import { MdInfoOutline } from 'react-icons/md';
import { FaRegCirclePlay, FaRegClock, FaStar } from 'react-icons/fa6';
import { TbCards } from 'react-icons/tb';
import { Swiper, SwiperSlide, useSwiperSlide } from 'swiper/react';
import type { Swiper as SwiperClass } from 'swiper';
import { Autoplay, EffectFade, Keyboard } from 'swiper/modules';
import 'swiper/swiper-bundle.css';
import type { Anime } from '../../hooks/animeInterface';
import { resolveDisplayTitle } from '../../lib/displayLanguage';
import { useTitleLogo } from '../../lib/titleLogo';
import { infoPathFor, watchPathFor } from '../../utils/animePaths';

// Hero carousel — fade crossfade swiper with the action
// buttons, airing badge and ‹ n / N › pager rendered outside the swiper.
// Slide content block bottom-left with animated slide transforms; title uses
// the per-anime gradient (--home-carousel-title-*).

/* Cinematic full-bleed hero — edge-to-edge backdrop that runs under the
   floating chrome bar, left-aligned content column, crisp white primary
   CTA. Breaks out of the body's inline padding with the 50vw technique
   (html/body carry overflow-x: clip, so no scrollbar can appear). */
const Wrapper = styled.div`
  position: relative;
  width: 100vw;
  margin-left: calc(50% - 50vw);
  height: min(92svh, 62rem);
  min-height: 32rem;
  overflow: hidden;
  user-select: none;
  transition: 0.4s ease-in-out;

  /* The one ambient brand moment on the page: an ember glow rising from
     the content corner, painted by the compositor. */
  &::before {
    content: '';
    position: absolute;
    left: -12%;
    bottom: -35%;
    z-index: var(--z-index-sticky, 4);
    width: 62vw;
    height: 52vh;
    pointer-events: none;
    background: radial-gradient(
      50% 50% at 50% 50%,
      rgb(255 92 61 / 14%),
      transparent 70%
    );
    filter: blur(48px);
    will-change: transform;
  }

  @media (max-width: 1000px) {
    height: min(78svh, 44rem);
  }
  @media (max-width: 500px) {
    height: min(70svh, 36rem);
    min-height: 26rem;
  }
`;

const HeroSwiper = styled(Swiper)`
  height: 100%;
  touch-action: pan-y;
`;

const Slide = styled(SwiperSlide)`
  position: relative;
`;

const ImageContainer = styled.div`
  position: relative;
  width: 100%;
  height: 100%;
`;

const SlideImage = styled.img`
  position: absolute;
  width: 100%;
  height: 100%;
  object-fit: cover;
  background-color: transparent;
  transition: opacity 0.5s ease-in-out;
`;

const ContentContainer = styled.div`
  display: flex;
  flex-direction: column;
  justify-content: space-between;
  height: 100%;
  pointer-events: none;
`;

const DarkOverlay = styled.div`
  position: absolute;
  inset: 0;
  z-index: var(--z-index-above, 2);
  pointer-events: none;
  /* Two quiet scrims: bottom-up fade into the page background, and a soft
     left vignette behind the content column for text legibility. */
  background:
    linear-gradient(0deg, var(--global-primary-bg) 4%, transparent 55%),
    linear-gradient(
      90deg,
      rgb(0 0 0 / 42%) 0%,
      rgb(0 0 0 / 18%) 40%,
      transparent 65%
    );
`;

/* Shared cinematic side inset for the hero content column and CTAs. */
const ContentDetails = styled.div`
  position: absolute;
  bottom: 7rem;
  left: clamp(1.5rem, 4vw, 3.5rem);
  z-index: var(--z-index-sticky, 4);
  display: flex;
  flex-direction: column;
  gap: 0.7rem;
  max-width: min(40rem, 64%);
  padding: 0.5rem 0 0;
  overflow: hidden;
  transition:
    transform 0.4s ease-in-out,
    opacity 0.4s ease-in-out;

  @media (max-width: 1000px) {
    bottom: 5.5rem;
    max-width: min(34rem, 88%);
  }
  @media (max-width: 500px) {
    right: 1.25rem;
    /* mobile pass: the hero CTAs grow to 44px (ActionButton ≤500 block), so
       lift the details block to keep the 12px gap above them */
    bottom: 6rem;
    max-width: 100%;
    max-height: 18rem;
    padding: 0;
  }
`;

const DetailsRow = styled.div`
  display: flex;
  flex-wrap: wrap;
  gap: 0.35rem 0.75rem;
  justify-content: flex-start;
  align-items: center;
`;

/* Quiet plain-text meta (★ 8.4 · TV · 24 eps) — no chip chrome. */
const InfoItem = styled.span`
  display: flex;
  flex-shrink: 0;
  gap: 0.3rem;
  align-items: center;
  font-size: clamp(0.8rem, 1.2vw, 0.9rem);
  font-weight: 500;
  color: var(--global-text-muted-strong);

  svg {
    color: var(--primary-accent);
  }
`;

const TitleText = styled.div`
  font-size: clamp(2.1rem, 5vw, 4.2rem);
  font-weight: 800;
  letter-spacing: -0.03em;
  line-height: 1;
  color: var(--home-carousel-title-color, var(--global-text));
  text-align: left;
  text-shadow: 0 4px 40px rgb(0 0 0 / 55%);
`;

// TVDB clearlogo wordmark — replaces the text title when the artwork exists
// (like the big hero banners). Left-aligned, height-capped, with the plain
// text title restored on load failure.
const TitleImage = styled.img`
  display: block;
  align-self: flex-start;
  max-height: clamp(3.5rem, 9vw, 7.5rem);
  max-width: min(32rem, 100%);
  object-fit: contain;
  object-position: left center;
  filter: drop-shadow(0 2px 16px rgba(0, 0, 0, 0.6));
  animation: fadeIn 0.4s ease-in-out;

  @media (max-width: 500px) {
    max-height: 3rem;
  }
`;

const DescriptionText = styled.p`
  display: -webkit-box;
  margin: 0;
  overflow: hidden;
  font-size: clamp(0.85rem, 1.4vw, 0.95rem);
  line-height: 1.45;
  color: var(--global-text-muted-strong);
  text-align: left;
  text-overflow: ellipsis;
  white-space: normal;
  transition: 0.2s ease-in-out;
  -webkit-box-orient: vertical;
  line-clamp: 3;
  -webkit-line-clamp: 3;
  text-shadow: 0 1px 12px rgb(0 0 0 / 55%);

  @media (max-width: 1000px) {
    line-clamp: 2;
    -webkit-line-clamp: 2;
  }
  @media (max-width: 800px) {
    display: none;
  }
`;

const ActionButtons = styled.div`
  position: absolute;
  bottom: 1.25rem;
  left: clamp(1.5rem, 4vw, 3.5rem);
  z-index: var(--z-index-sticky, 4);
  display: flex;
  gap: 0.75rem;
  align-items: center;
  pointer-events: none;

  @media (max-width: 500px) {
    right: 1.25rem;
    gap: 0.5rem;
  }
`;

/* Primary = crisp white block with dark text (theatre Play), secondary =
   quiet glass square. 6px radius — the house button shape. */
const ActionButton = styled(Link)`
  display: flex;
  gap: 0.5rem;
  align-items: center;
  justify-content: center;
  height: 3.25rem;
  padding: 0 1.7rem;
  font-size: 1rem;
  font-weight: 700;
  color: var(--global-text);
  text-align: center;
  text-decoration: none;
  letter-spacing: 0.01em;
  pointer-events: auto;
  cursor: pointer;
  background: color-mix(in srgb, var(--global-div) 72%, transparent);
  border: 1px solid var(--global-border-color);
  border-radius: var(--radius-sm);
  transition: transform 0.2s ease-in-out;

  &:active {
    transform: scale(0.97);
  }
  /* Touch has no hover — gate the hover state behind a capability query so
     a tap never leaves the chip stuck (mobile-native). */
  @media (hover: hover) and (pointer: fine) {
    &:hover {
      border-color: var(--global-text-muted);
      transform: translateY(-1px);
    }
  }

  &[data-variant='primary'] {
    color: var(--primary-accent-contrast);
    background: var(--global-text);
    border-color: var(--global-text);
  }

  &[data-variant='primary']:active {
    transform: scale(0.97);
  }

  @media (hover: hover) and (pointer: fine) {
    &[data-variant='primary']:hover {
      border-color: var(--global-text);
      transform: translateY(-1px);
    }
  }

  @media (max-width: 500px) {
    flex: 1;
    /* mobile pass: → 44px tap target for the hero Watch/Info CTAs */
    height: 2.75rem;
    padding: 0 0.75rem;
    font-size: 0.85rem;
  }
`;

const BadgeWrapper = styled.div`
  position: absolute;
  top: 5.25rem;
  left: clamp(1.5rem, 4vw, 3.5rem);
  z-index: var(--z-index-sticky, 4);
  display: flex;
  gap: 0.5rem;
  align-items: center;
  pointer-events: none;

  @media (max-width: 500px) {
    top: 4.5rem;
    left: 1.25rem;
  }
`;

/* Airing countdown — the one ember accent in the hero. */
const Badge = styled.div`
  display: flex;
  gap: 0.4rem;
  align-items: center;
  padding: 0.45rem 0.7rem;
  font-size: 0.85rem;
  font-weight: 600;
  color: var(--primary-accent);
  background: color-mix(in srgb, var(--global-primary-bg) 80%, transparent);
  border: 1px solid var(--primary-accent);
  border-radius: var(--radius-pill);
`;

const Pagination = styled.div`
  position: absolute;
  right: clamp(1.5rem, 4vw, 3.5rem);
  bottom: 1.75rem;
  z-index: var(--z-index-sticky, 4);
  display: flex;
  gap: 0.6rem;
  align-items: center;

  @media (max-width: 500px) {
    right: 1.25rem;
    bottom: auto;
    top: 5.25rem;
  }
`;

/* Dash indicator row — the cinema-carousel signature. */
const Dashes = styled.div`
  display: flex;
  gap: 0.4rem;
  align-items: center;
`;

const NavButton = styled.div`
  display: flex;
  align-items: center;
  padding: 0.5rem;
  color: var(--global-text);
  cursor: pointer;
  background: color-mix(in srgb, var(--global-div) 72%, transparent);
  border: 1px solid var(--global-border-color);
  border-radius: var(--radius-sm);

  @media (hover: hover) and (pointer: fine) {
    &:hover {
      border-color: var(--global-text-muted);
      transform: scale(1.05);
    }
  }
  &:active {
    transform: scale(1);
  }

  @media (max-width: 500px) {
    display: none;
  }
`;



const Dash = styled.span<{ $active: boolean }>`
  width: ${({ $active }) => ($active ? '1.5rem' : '0.55rem')};
  height: 0.28rem;
  background: ${({ $active }) =>
    $active ? 'var(--global-text)' : 'rgb(255 255 255 / 34%)'};
  border-radius: var(--radius-pill);
  transition:
    width 0.25s var(--ease-out, cubic-bezier(0.16, 1, 0.3, 1)),
    background-color 0.25s ease-in-out;
`;

function stripHtml(html: string): string {
  return html
    .replace(/<[^>]+>/g, '')
    .replace(/\([^)]*\)/g, '')
    .trim();
}

// Fisher-Yates shuffle.
function shuffle<T>(input: T[]): T[] {
  const list = [...input];
  for (let i = list.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [list[i], list[j]] = [list[j], list[i]];
  }
  return list;
}

// Remaining-ms → "5D 3H" / "3H 5M" / "45s" / "Airing Now".
function formatCountdown(ms: number): string {
  if (ms <= 0) return 'Airing Now';
  const totalSeconds = Math.floor(ms / 1000);
  if (totalSeconds < 60) return `${totalSeconds}s`;
  const days = Math.floor(totalSeconds / 86400);
  const hours = Math.floor((totalSeconds % 86400) / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const parts: string[] = [];
  if (days) parts.push(`${days}D`);
  if (hours) parts.push(`${hours}H`);
  if (!days && minutes) parts.push(`${minutes}M`);
  return parts.join(' ');
}

const SlideDetails: FC<{ anime: Anime }> = ({ anime }) => {
  const slide = useSwiperSlide();
  // Title wordmark (backend /logo endpoint, AniZip fallback — lib/titleLogo)
  // falls back to the gradient text title when the artwork is missing.
  const clearlogo = useTitleLogo(anime.id);
  const [logoFailed, setLogoFailed] = useState(false);
  useEffect(() => setLogoFailed(false), [clearlogo]);
  const showLogo = !!clearlogo && !logoFailed;

  const transform = !slide
    ? 'scale(1)'
    : slide.isActive
      ? 'scale(1) translateX(0)'
      : slide.isNext
        ? 'scale(0.95) translateX(10px)'
        : slide.isPrev
          ? 'scale(1.05) translateX(-10px)'
          : 'scale(1)';
  const opacity = !slide || slide.isActive ? 1 : slide.isNext || slide.isPrev ? 0.5 : 1;

  const name = resolveDisplayTitle(anime.title);
  const colorVars = anime.color
    ? ({
        ['--home-carousel-title-color' as string]: anime.color,
      } as React.CSSProperties)
    : undefined;

  return (
    <ContentDetails style={{ transform, opacity }}>
      {/* Logo wordmark first, the small info row directly BELOW it */}
      {showLogo ? (
        <TitleImage
          src={clearlogo ?? undefined}
          alt={name}
          loading='lazy'
          decoding='async'
          onError={() => setLogoFailed(true)}
        />
      ) : (
        <TitleText style={colorVars}>{name}</TitleText>
      )}
      <DetailsRow>
        {anime.type && <InfoItem>{anime.type}</InfoItem>}
        {!!anime.totalEpisodes && (
          <InfoItem>
            <TbCards />
            {anime.totalEpisodes}
          </InfoItem>
        )}
        {!!anime.rating && (
          <InfoItem>
            <FaStar />
            {Math.round(anime.rating * 10)}
          </InfoItem>
        )}
        {!!anime.duration && (
          <InfoItem>
            <FaRegClock />
            {anime.duration} mins
          </InfoItem>
        )}
      </DetailsRow>
      {anime.description && (
        <DescriptionText>{stripHtml(anime.description)}</DescriptionText>
      )}
      <DetailsRow>
        {!!anime.genres?.length && (
          <InfoItem>{anime.genres.slice(0, 3).join(' · ')}</InfoItem>
        )}
        {!!anime.studios?.length && <InfoItem>{anime.studios[0]}</InfoItem>}
      </DetailsRow>
    </ContentDetails>
  );
};

interface HomeCarouselProps {
  data: Anime[];
  loading?: boolean;
  error?: string | null;
}

export const HomeCarousel: FC<HomeCarouselProps> = ({ data = [] }) => {
  const [activeIndex, setActiveIndex] = useState(0);
  const [loaded, setLoaded] = useState(false);
  const [isSmall, setIsSmall] = useState(false);
  const [, setTick] = useState(0);
  const swiperRef = useRef<SwiperClass | null>(null);

  // Badge ticks once a minute (countdown freshness).
  useEffect(() => {
    const t = setInterval(() => setTick((n) => n + 1), 60000);
    return () => clearInterval(t);
  }, []);

  // ≤500px uses the poster-first image selection.
  useEffect(() => {
    const mq = window.matchMedia('(max-width: 500px)');
    const update = () => setIsSmall(mq.matches);
    update();
    mq.addEventListener('change', update);
    return () => mq.removeEventListener('change', update);
  }, []);

  // Strict filter first, looser fallback so the hero never
  // disappears; then Fisher-Yates shuffle.
  const slides = useMemo(() => {
    const strict = data.filter(
      (a) =>
        !!a.title?.english &&
        !!a.description &&
        !!a.image &&
        !!a.cover &&
        a.cover !== a.image,
    );
    const base = strict.length
      ? strict
      : data.filter(
          (a) => !!(a.title?.english || a.title?.romaji) && !!(a.cover || a.image),
        );
    return shuffle(base);
  }, [data]);

  useEffect(() => {
    setActiveIndex(0);
  }, [slides.length]);

  const active = slides[activeIndex];
  const nextAiring = active?.nextAiringEpisode;
  let badgeDisplay: string | null = null;
  if (nextAiring?.episode != null && nextAiring.airingAt) {
    const diffMs = nextAiring.airingAt * 1000 - Date.now();
    badgeDisplay =
      diffMs <= 0
        ? `EP ${nextAiring.episode} Airing Now`
        : `EP ${nextAiring.episode} ${formatCountdown(diffMs)}`;
  }

  return (
    <Wrapper>
      <HeroSwiper
        modules={[Autoplay, EffectFade, Keyboard]}
        effect='fade'
        fadeEffect={{ crossFade: true }}
        speed={800}
        autoplay={{ delay: 15000, disableOnInteraction: false }}
        loop={slides.length > 1}
        keyboard={{ enabled: true }}
        slidesPerView='auto'
        watchSlidesProgress
        grabCursor
        onSwiper={(sw) => {
          swiperRef.current = sw;
          setActiveIndex(sw.realIndex ?? 0);
        }}
        onSlideChange={(sw) => setActiveIndex(sw.realIndex)}
      >
        {slides.map((anime, idx) => {
          const name = resolveDisplayTitle(anime.title);
          const src = isSmall
            ? anime.image || anime.cover
            : anime.cover || anime.image;
          return (
            <Slide key={`${anime.id}-${idx}`}>
              <ImageContainer>
                <SlideImage
                  src={src}
                  alt={name}
                  loading={idx === 0 ? 'eager' : 'lazy'}
                  onLoad={() => setLoaded(true)}
                  style={{ opacity: loaded ? 1 : 0 }}
                />
                <ContentContainer>
                  <SlideDetails anime={anime} />
                </ContentContainer>
                <DarkOverlay />
              </ImageContainer>
            </Slide>
          );
        })}
      </HeroSwiper>

      {active && (
        <ActionButtons>
          {/* Primary watch CTA first (cinema Play), details as the quiet
              ghost beside it — both slug-bearing per the shared helper. */}
          <ActionButton
            data-variant='primary'
            to={watchPathFor(active)}
            title={`Watch ${resolveDisplayTitle(active.title)}`}
          >
            <FaRegCirclePlay size={18} />
            <span>WATCH NOW</span>
          </ActionButton>
          <ActionButton
            to={infoPathFor(active)}
            title={`Details ${resolveDisplayTitle(active.title)}`}
          >
            <MdInfoOutline size={20} />
            <span>DETAILS</span>
          </ActionButton>
        </ActionButtons>
      )}

      {badgeDisplay && (
        <BadgeWrapper>
          <Badge title={badgeDisplay}>
            <FaRegClock size={14} />
            <span>{badgeDisplay}</span>
          </Badge>
        </BadgeWrapper>
      )}

      <Pagination>
        <NavButton onClick={() => swiperRef.current?.slidePrev()}>
          <IoChevronBack size={20} />
        </NavButton>
        {/* Dash indicators — clickable, the active dash stretches. */}
        <Dashes role='tablist' aria-label='Hero slides'>
          {slides.map((anime, idx) => (
            <Dash
              key={`${anime.id}-${idx}`}
              as='button'
              type='button'
              role='tab'
              aria-selected={idx === activeIndex}
              aria-label={`Slide ${idx + 1}: ${resolveDisplayTitle(anime.title)}`}
              $active={idx === activeIndex}
              onClick={() => swiperRef.current?.slideToLoop(idx)}
            />
          ))}
        </Dashes>
        <NavButton onClick={() => swiperRef.current?.slideNext()}>
          <IoChevronForward size={20} />
        </NavButton>
      </Pagination>
    </Wrapper>
  );
};
