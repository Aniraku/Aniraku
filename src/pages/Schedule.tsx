import {
  useState,
  useEffect,
  useMemo,
  useRef,
  Fragment,
  type CSSProperties,
  type TouchEvent,
} from 'react';
import styled, { keyframes, css } from 'styled-components';
import { Link } from 'react-router-dom';
import { FiChevronRight } from 'react-icons/fi';
import { IoCalendarOutline, IoListOutline } from 'react-icons/io5';
import { fetchAiringDay, type AiringEntry } from '../index';
import { useNsfw, filterAdult } from '../hooks/useNsfw';
import { useEdgeFade } from '../hooks/useEdgeFade';
import { edgeFadeCss } from '../components/shared/edgeFade';
import { watchPathFor } from '../utils/animePaths';
import { resolveDisplayTitle } from '../lib/displayLanguage';
import PageHero from '../components/shared/PageHero';
import { useSeo, breadcrumbLd } from '../utils/seo';

/* ============================================================
   Schedule — airing calendar.
   Two views over the same AniList airingSchedules data:
   • Calendar (default): a month grid — every day cell stacks the
     day's episode thumbnails with a +N overflow counter, today
     wears the white chip, and selecting a day opens its time-slot
     list below (Cinejoy-style calendar, Aniraku's own render).
   • List: the classic day-strip + time-slot board (preserved).
   ============================================================ */

const PageWrapper = styled.div`
  --animation-duration: 0.4s;
  --animation-timing: ease-in-out;
  --animation-easing: ease-in-out;
  display: flex;
  flex-direction: column;
  gap: 1.5rem;
  width: 100%;
  max-width: 125rem;
  margin: 0 auto;
`;

// Visually-hidden heading, consistent `.vh`.
const VisuallyHiddenH1 = styled.h1`
  position: absolute;
  width: 1px;
  height: 1px;
  padding: 0;
  margin: -1px;
  overflow: hidden;
  clip: rect(0, 0, 0, 0);
  clip-path: inset(50%);
  white-space: nowrap;
  border: 0;
`;

/* -------------------------------------------------------- page header --- */

const PageHeader = styled.div`
  display: flex;
  flex-wrap: wrap;
  gap: 1rem;
  align-items: center;
  justify-content: flex-end;
  margin-top: -0.75rem;
  padding-top: 0;
`;

const HeaderControls = styled.div`
  display: flex;
  flex-wrap: wrap;
  gap: 0.5rem;
  align-items: center;
`;

/* Month navigation (calendar view): ‹ November 2025 › + Today. */
const MonthNav = styled.div`
  display: flex;
  gap: 0.375rem;
  align-items: center;
`;

const MonthLabel = styled.span`
  min-width: 9.5rem;
  font-size: 1rem;
  font-weight: 700;
  color: var(--global-text);
  text-align: center;
`;

const NavButton = styled.button`
  display: inline-flex;
  gap: 0.4rem;
  align-items: center;
  justify-content: center;
  height: 2.25rem;
  padding: 0 0.65rem;
  font-size: 0.85rem;
  font-weight: 600;
  color: var(--global-text);
  cursor: pointer;
  background: var(--global-div);
  border: 1px solid var(--global-border-color);
  border-radius: var(--radius-sm);

  @media (hover: hover) and (pointer: fine) {
    &:hover {
      border-color: var(--global-text-muted);
    }
  }
  &:active {
    transform: scale(0.97);
  }
  &:disabled {
    cursor: default;
    opacity: 0.5;
    transform: none;
  }
`;

/* Calendar / List segmented toggle — active side is the white block. */
const ViewToggle = styled.div`
  display: flex;
  gap: 0.25rem;
  padding: 0.25rem;
  background: var(--global-div);
  border: 1px solid var(--global-border-color);
  border-radius: var(--radius-pill);
`;

const ViewToggleButton = styled.button<{ $active: boolean }>`
  display: inline-flex;
  gap: 0.4rem;
  align-items: center;
  padding: 0.4rem 0.85rem;
  font-size: 0.85rem;
  font-weight: 600;
  font-family: var(--app-font-family);
  color: ${({ $active }) =>
    $active ? 'var(--primary-accent-contrast)' : 'var(--global-text-muted)'};
  cursor: pointer;
  background: ${({ $active }) => ($active ? 'var(--global-text)' : 'transparent')};
  border: none;
  border-radius: var(--radius-pill);

  @media (max-width: 500px) {
    span {
      /* icons only on tight screens */
      display: none;
    }
  }
`;

/* ------------------------------------------------------- month calendar -- */

const CalendarGrid = styled.div`
  display: grid;
  grid-template-columns: repeat(7, minmax(0, 1fr));
  gap: 4px;
  width: 100%;
`;

const WeekdayHeader = styled.div`
  padding: 0.25rem 0 0.5rem;
  font-size: 0.72rem;
  font-weight: 600;
  color: var(--global-text-muted);
  text-align: center;
  text-transform: uppercase;
  letter-spacing: 0.04em;
`;

const DayCell = styled.button<{
  $selected: boolean;
  $isToday: boolean;
  $dim: boolean;
}>`
  position: relative;
  display: flex;
  flex-direction: column;
  gap: 0.3rem;
  min-height: 7rem;
  padding: 0.45rem;
  overflow: hidden;
  font-family: var(--app-font-family);
  text-align: left;
  cursor: pointer;
  background: ${({ $selected }) =>
    $selected ? 'var(--global-tertiary-bg)' : 'var(--global-div)'};
  border: 1px solid
    ${({ $selected, $isToday }) =>
      $selected
        ? 'var(--primary-accent)'
        : $isToday
          ? 'var(--global-text-muted)'
          : 'transparent'};
  border-radius: var(--radius-sm);
  opacity: ${({ $dim }) => ($dim ? 0.45 : 1)};
  transition:
    background-color 0.2s ease-in-out,
    border-color 0.2s ease-in-out,
    opacity 0.2s ease-in-out;

  @media (hover: hover) and (pointer: fine) {
    &:hover {
      border-color: var(--global-text-muted);
    }
  }
  &:active {
    transform: scale(0.98);
  }

  @media (max-width: 500px) {
    min-height: 4.5rem;
    padding: 0.3rem;
  }
`;

const DayNumber = styled.span<{ $isToday: boolean }>`
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-width: 1.5rem;
  height: 1.5rem;
  padding: 0 0.3rem;
  font-size: 0.78rem;
  font-weight: 700;
  color: ${({ $isToday }) =>
    $isToday ? 'var(--primary-accent-contrast)' : 'var(--global-text-muted)'};
  background: ${({ $isToday }) => ($isToday ? 'var(--global-text)' : 'transparent')};
  border-radius: var(--radius-sm);
`;

/* +N overflow counter, top-right (Cinejoy's "+4"). */
const DayCount = styled.span`
  position: absolute;
  top: 0.375rem;
  right: 0.375rem;
  font-size: 0.7rem;
  font-weight: 700;
  color: var(--global-text-muted-strong);
`;

/* Stacked episode thumbnails — up to three landscape crops, then the
   counter takes over. */
const DayThumbs = styled.span`
  display: flex;
  flex-direction: column;
  gap: 2px;
  width: 100%;
  min-height: 0;
  flex: 1;
  overflow: hidden;
`;

const DayThumb = styled.img`
  width: 100%;
  height: 1.9rem;
  object-fit: cover;
  background: var(--global-primary-skeleton);
  border-radius: var(--radius-xs);
  transition: transform 0.25s ease-in-out;

  /* Backward reference is safe: DayCell is declared above. */
  ${DayCell}:hover & {
    transform: scale(1.04);
  }

  @media (max-width: 500px) {
    height: 1.3rem;
  }
`;

/* --------------------------------------------------------- list view --- */
/* (The classic day-strip + time-slot board — preserved.) */

const QuickNav = styled.nav`
  display: flex;
  flex-wrap: wrap;
  gap: 0.5rem;
  justify-content: center;
  margin-top: 0.5rem;
`;

const QuickNavGroup = styled.div`
  display: flex;
  flex-wrap: wrap;
  gap: 0.5rem;
  justify-content: center;
`;

const QuickNavButton = styled.button`
  display: inline-flex;
  gap: 0.4rem;
  align-items: center;
  justify-content: center;
  padding: 0.35rem 0.7rem;
  font-size: 0.8rem;
  font-weight: 600;
  color: var(--global-text);
  cursor: pointer;
  background: var(--global-div);
  border: 1px solid var(--global-border-color);
  border-radius: var(--radius-sm);

  @media (hover: hover) and (pointer: fine) {
    &:hover {
      border-color: var(--global-text-muted);
    }
  }
  &:active {
    transform: scale(0.98);
  }
  &:disabled {
    cursor: default;
    opacity: 0.6;
  }
`;

const DayStripScroll = styled.div`
  display: flex;
  flex-direction: column;
  gap: 0.5rem;
  align-items: flex-start;
  justify-content: center;
  width: 100%;
  overflow: auto hidden;
  text-align: center;
  scrollbar-width: none;

  ${edgeFadeCss}

  &::-webkit-scrollbar {
    display: none;
  }
`;

const DayStripWrapper = styled.div`
  display: flex;
  gap: 1rem;
  align-items: center;
  justify-content: center;
  width: max-content;
  min-width: 100%;
  margin: 0 auto;
  font-size: 2rem;
  font-weight: 700;
  color: var(--global-text);
  text-align: center;
  user-select: none;
`;

const DayItem = styled.div`
  display: flex;
  flex-direction: column;
  align-items: center;
  width: max-content;
`;

const DayName = styled.p<{ $selected: boolean }>`
  margin: 0;
  font-size: 2.5rem;
  color: ${({ $selected }) =>
    $selected ? 'var(--global-text)' : 'var(--global-text-muted)'};
  cursor: pointer;

  @media (max-width: 700px) {
    font-size: 2rem;
  }
`;

const DaySeparator = styled.span`
  margin: 0;
  font-size: 2.5rem;
  color: var(--global-text-muted);
  cursor: default;

  @media (max-width: 700px) {
    font-size: 2rem;
  }
`;

const DaySub = styled.span`
  margin-top: -0.25rem;
  font-size: 1rem;
  font-weight: 400;
  line-height: 1;
  color: var(--global-text-muted);
`;

/* ------------------------------------------------------ airing slots --- */

const AiringContainer = styled.div`
  display: flex;
  flex-direction: column;
  gap: 2rem;
  width: 100%;
  border-radius: var(--radius-md);
`;

const SelectedDayHeading = styled.h3`
  margin: 0;
  font-size: 1.15rem;
  font-weight: 700;
  color: var(--global-text);
`;

const TimeSlot = styled.div`
  display: flex;
  flex-direction: column;
  gap: 0.5rem;
`;

const AiringTime = styled.div`
  display: flex;
  gap: 0.5rem;
  align-items: center;
  font-size: 1.1rem;
  font-weight: 700;
  color: var(--global-text);

  svg {
    color: var(--schedule-airing-color);
  }
`;

const EntriesContainer = styled.div`
  display: flex;
  flex-direction: row;
  gap: 1rem;
`;

const VerticalLine = styled.div`
  position: relative;
  flex-shrink: 0;
  width: 0.15rem;
  margin-left: 0.375rem;
  background-color: var(--schedule-airing-color);
  border-radius: 0.1rem;
`;

const CardsContainer = styled.div`
  display: flex;
  flex-wrap: wrap;
  gap: 1rem;
  width: 100%;
`;

const EmptyState = styled.div`
  color: var(--global-text);
`;

/* --------------------------------------------------------- slot card --- */
/* Schedule card. Slug/watch URL construction lives in the shared helpers. */

const SlotBanner = styled.div`
  position: absolute;
  top: 0;
  right: 0;
  z-index: var(--z-index-base);
  width: 80%;
  height: 100%;
  overflow: hidden;
`;

const SlotBannerImg = styled.img`
  width: 100%;
  height: 100%;
  object-fit: cover;
  filter: grayscale(100%);
  transition: filter 0.3s ease-in-out;
`;

const SlotTag = styled.div`
  position: absolute;
  z-index: var(--z-index-sticky);
  display: inline-flex;
  gap: 0.25rem;
  align-items: center;
  padding: 0.25rem 0.5rem;
  font-size: 0.7rem;
  font-weight: 700;
  color: var(--global-text);
  background-color: var(--global-div-tr);
  border: 1px solid var(--global-border-color);
  border-radius: var(--radius-xs);
  transition: color 0.1s ease-in-out;
`;

const SlotEpisodeTag = styled(SlotTag)`
  bottom: 0.25rem;
  left: 4rem;
`;

const SlotTimeTag = styled(SlotTag)`
  right: 0.25rem;
  bottom: 0.25rem;
`;

const SlotCardContainer = styled.div`
  position: relative;
  display: grid;
  flex-grow: 1;
  grid-template-columns: 3.5rem minmax(0, 1fr);
  gap: 0.5rem;
  align-items: stretch;
  overflow: hidden;
  color: var(--global-text);
  background-color: var(--global-div);
  border-radius: var(--radius-md);
  outline: 1px solid
    var(--schedule-card-base-outline-color, var(--global-border-color));
  transition:
    color 0.1s ease-in-out,
    margin-left 0.2s ease-in-out;
  --animation-duration: 0.6s;
  --animation-timing: ease-in-out;
  --animation-easing: ease-in-out;

  @media (hover: hover) and (pointer: fine) {
    &:hover {
      margin-left: 0.25rem;
      color: var(--schedule-card-hover-color, var(--primary-accent));
      outline: 1px solid
        var(
          --schedule-card-hover-outline-color,
          var(--schedule-card-hover-color, var(--global-text))
        );

      ${SlotTag} {
        color: var(--schedule-card-hover-color, var(--primary-accent));
      }
      ${SlotBannerImg} {
        filter: grayscale(0);
      }
    }
  }
`;

const SlotThumb = styled.div`
  position: relative;
  z-index: var(--z-index-above);
  align-self: stretch;
  width: 3.5rem;
  min-width: 3.5rem;
  height: 4.5rem;
  min-height: 4.5rem;
  overflow: hidden;
  border-radius: var(--radius-sm);
  box-shadow: 0 0 10px var(--global-shadow, rgba(0, 0, 0, 0.35));
`;

const SlotThumbImg = styled.img`
  width: 100%;
  height: 100%;
  object-fit: cover;
`;

const SlotDetails = styled.div`
  position: relative;
  z-index: var(--z-index-above);
  box-sizing: border-box;
  display: flex;
  flex-direction: column;
  gap: 0.5rem;
  align-content: flex-start;
  align-items: flex-start;
  justify-content: space-between;
  width: 100%;
  min-width: 0;
  min-height: 100%;
  padding: 0.5rem 0.25rem 0.25rem 0;
`;

const SlotTitle = styled.strong`
  display: -webkit-box;
  width: 100%;
  overflow: hidden;
  font-size: 0.95rem;
  -webkit-line-clamp: 1;
  -webkit-box-orient: vertical;
`;

const SlotWatchLink = styled(Link)`
  display: flex;
  flex-direction: column;
  gap: 1rem;
  width: 100%;
  text-decoration: none;
`;

const SlotWrapper = styled.div`
  flex: 1;
  min-width: 20rem;
  max-width: 50%;
  transition: width 0.4s ease-in-out;

  @media (max-width: 1000px) {
    width: 50%;
  }
  @media (max-width: 800px) {
    width: 100%;
    min-width: 0;
    max-width: unset;
  }
`;

const ScheduleSlotCard = ({ entry, index = 0 }: { entry: AiringEntry; index?: number }) => {
  const anime = entry.anime;
  const id = String(anime?.id ?? '');
  const title = anime?.title;
  const hoverStyle =
    anime?.color && anime.color !== '#999999'
      ? ({
          '--schedule-card-hover-color': anime.color,
          '--schedule-card-hover-outline-color': anime.color,
        } as CSSProperties)
      : undefined;
  // Normalized from the legacy 3-seg `/watch/{id}/{slug}/{ep}` to the
  // canonical slug+`?ep=` form (Watch reads ?ep first — trivially safe).
  const to = watchPathFor({ id, title }, entry.episode);
  const displayTitle = resolveDisplayTitle(title);
  const tooltip = [title?.english, title?.romaji, title?.native]
    .filter((value, index, list) => value && list.indexOf(value) === index)
    .join(' — ');
  return (
    <SlotWrapper>
      <SlotWatchLink to={to}>
        <SlotCardContainer
          className='animFadeIn'
          style={
            {
              ...hoverStyle,
              // Small 30ms stagger (capped so the last card is never held
              // long); purely decorative — cards are interactive while fading.
              '--animation-delay': `${Math.min(index, 8) * 30}ms`,
            } as CSSProperties
          }
        >
          {anime?.cover && (
            <SlotBanner>
              <SlotBannerImg src={anime.cover} alt='' />
              <SkeletonOverlay />
            </SlotBanner>
          )}
          <SlotEpisodeTag>{`EP ${entry.episode}`}</SlotEpisodeTag>
          <SlotTimeTag>
            {new Date(entry.airingAt * 1000).toLocaleTimeString([], {
              hour: '2-digit',
              minute: '2-digit',
            })}
          </SlotTimeTag>
          {anime?.image && (
            <SlotThumb>
              <SlotThumbImg src={anime.image} alt={resolveDisplayTitle(title)} />
            </SlotThumb>
          )}
          <SlotDetails>
            <SlotTitle title={tooltip}>{displayTitle}</SlotTitle>
          </SlotDetails>
        </SlotCardContainer>
      </SlotWatchLink>
    </SlotWrapper>
  );
};

/* ------------------------------------------------------------ skeleton -- */

const skeletonPulse = keyframes`
  0%,
  100% {
    background-color: var(--global-primary-skeleton);
  }
  25%,
  75% {
    background-color: var(--global-secondary-skeleton);
  }
  50% {
    background-color: var(--global-primary-skeleton);
  }
`;

const pulse = css`
  background-color: var(--global-primary-skeleton);
  animation: ${skeletonPulse} 2.5s ease-in-out infinite;
  @media (prefers-reduced-motion: reduce) {
    animation: none;
    background-color: var(--global-secondary-skeleton);
  }
`;

/* Calendar skeleton: pulsing cells in the same 7-col grid. */
const SkeletonCell = styled.div`
  min-height: 7rem;
  border-radius: var(--radius-sm);
  ${pulse}

  @media (max-width: 500px) {
    min-height: 4.5rem;
  }
`;

const SkeletonCardFlex = styled.div`
  flex: 1;
  min-width: 20rem;
  max-width: 50%;
  /* Gated + transform-based: no layout animation, no phantom hover on touch. */
  @media (hover: hover) and (pointer: fine) {
    &:hover {
      transform: translateX(0.25rem);
    }
  }

  @media (max-width: 1000px) {
    width: 50%;
  }
  @media (max-width: 800px) {
    width: 100%;
    max-width: unset;
  }
`;

const SkeletonSurface = styled.div`
  position: relative;
  display: flex;
  gap: 0.5rem;
  min-height: 4.5rem;
  overflow: hidden;
  background-color: var(--global-div);
  border-radius: var(--radius-md);
  outline: 1px solid var(--global-border-color);
`;

const SkeletonBanner = styled.div`
  position: absolute;
  top: 0;
  right: 0;
  width: 80%;
  height: 100%;
  opacity: 0.9;
  ${pulse}
`;

const SkeletonOverlay = styled.div`
  position: absolute;
  inset: 0;
  pointer-events: none;
  background: linear-gradient(-70deg, transparent -200%, var(--global-div) 80%);
`;

const SkeletonTag = styled.div`
  position: absolute;
  right: 0.25rem;
  bottom: 0.25rem;
  z-index: var(--z-index-sticky);
  width: 3.1rem;
  height: 1.25rem;
  border-radius: var(--radius-xs);
  ${pulse}
`;

const SkeletonThumb = styled.div`
  position: relative;
  z-index: var(--z-index-above);
  width: 3.5rem;
  min-width: 3.5rem;
  height: 4.5rem;
  min-height: 4.5rem;
  border-radius: var(--radius-sm);
  box-shadow: 0 0 10px var(--global-shadow, rgba(0, 0, 0, 0.35));
  ${pulse}
`;

const SkeletonDetails = styled.div`
  position: relative;
  z-index: var(--z-index-above);
  display: flex;
  flex: 1;
  flex-direction: column;
  gap: 0.45rem;
  justify-content: center;
`;

const SkeletonTitle = styled.div`
  width: 72%;
  height: 0.95rem;
  border-radius: var(--radius-xs);
  ${pulse}
`;

const SkeletonSubtitle = styled.div`
  width: 50%;
  height: 0.75rem;
  border-radius: var(--radius-xs);
  ${pulse}
`;

const ScheduleSkeletonCard = () => (
  <SkeletonCardFlex>
    <SkeletonSurface>
      <SkeletonBanner />
      <SkeletonOverlay />
      <SkeletonTag />
      <SkeletonThumb />
      <SkeletonDetails>
        <SkeletonTitle />
        <SkeletonSubtitle />
      </SkeletonDetails>
    </SkeletonSurface>
  </SkeletonCardFlex>
);

/* ---------------------------------------------------------------- toast -- */

// Inline error toast (title + description).
const ErrorToast = styled.div`
  position: fixed;
  right: 1.5rem;
  bottom: 1.5rem;
  z-index: var(--z-index-modal);
  display: flex;
  flex-direction: column;
  gap: 0.25rem;
  max-width: 20rem;
  padding: 0.75rem 1rem;
  font-size: 0.9rem;
  color: var(--global-text);
  background-color: var(--global-card-bg);
  border: 1px solid var(--global-border-color);
  border-radius: var(--radius-lg);
  box-shadow: var(--global-card-shadow);
  animation: fadeIn 0.3s ease-in-out;
`;

const TOAST_DISMISS_MS = 4000;
const HOME_TAB_STATE_KEY = 'HOME_TAB_STATE';
const VIEW_STATE_KEY = 'schedule view';

/* ------------------------------------------------------------- helpers --- */

interface HomeTabState {
  activeTab?: string;
  pages?: number;
  selectedDay?: string | null;
  timestamp?: number;
}

const readHomeTabState = (): HomeTabState | null => {
  try {
    const raw = sessionStorage.getItem(HOME_TAB_STATE_KEY);
    if (!raw) return null;
    const parsed: unknown = JSON.parse(raw);
    if (parsed && typeof parsed === 'object') return parsed as HomeTabState;
    return null;
  } catch {
    return null;
  }
};

const dayFromState = (state: HomeTabState | null): Date => {
  const stored = state?.selectedDay;
  if (typeof stored !== 'string') return new Date();
  const parsed = new Date(stored);
  return Number.isNaN(parsed.getTime()) ? new Date() : parsed;
};

// Parse a slot label like "07:00 PM" or "19:00" into minutes past midnight.
const parseTimeLabel = (label: string): number | null => {
  const match = label.match(/(\d{1,2})[:\s](\d{2})/);
  if (!match) return null;
  let hour = parseInt(match[1], 10);
  const minute = parseInt(match[2], 10);
  const isPM = /PM/i.test(label);
  if (isPM && hour !== 12) hour += 12;
  if (!isPM && hour === 12) hour = 0;
  return hour * 60 + minute;
};

const sortTimeLabels = (labels: string[]): string[] =>
  [...labels].sort((a, b) => {
    const minutesA = parseTimeLabel(a);
    const minutesB = parseTimeLabel(b);
    if (minutesA === null || minutesB === null) return a.localeCompare(b);
    return minutesA - minutesB;
  });

const timeLabelToDate = (label: string, day: Date): Date => {
  const [timePart, meridiem] = label.split(' ');
  const [hourStr, minuteStr] = (timePart ?? '').split(':');
  let hour = Number(hourStr);
  const minute = Number(minuteStr);
  if (Number.isNaN(hour) || Number.isNaN(minute)) return new Date(day);
  if (meridiem === 'PM' && hour !== 12) hour += 12;
  if (meridiem === 'AM' && hour === 12) hour = 0;
  const date = new Date(day);
  date.setHours(hour, minute, 0, 0);
  return date;
};

// Schedule renders 5 fake time slots while loading.
const generateFakeTimes = (count: number): string[] =>
  Array.from({ length: count }, () => {
    const hour = Math.floor(Math.random() * 12) + 1;
    const minute = Math.floor(Math.random() * 60);
    const meridiem = Math.random() < 0.5 ? 'AM' : 'PM';
    return `${hour}:${String(minute).padStart(2, '0')} ${meridiem}`;
  });

// The `--schedule-airing-color` custom property is set per slot (inline).
const airingColorVar = (value: string): CSSProperties =>
  ({ '--schedule-airing-color': value }) as CSSProperties;

// Midnight (local) of the month's first day containing `date`.
const monthStartOf = (date: Date): Date => {
  const start = new Date(date.getFullYear(), date.getMonth(), 1);
  start.setHours(0, 0, 0, 0);
  return start;
};

// 42 Sunday-start cells (6 rows) covering the month, with leading/trailing
// fill from adjacent months.
const calendarCellsOf = (monthStart: Date): Date[] => {
  const firstCell = new Date(monthStart);
  firstCell.setDate(firstCell.getDate() - firstCell.getDay());
  firstCell.setHours(0, 0, 0, 0);
  return Array.from({ length: 42 }, (_, index) => {
    const day = new Date(firstCell);
    day.setDate(day.getDate() + index);
    return day;
  });
};

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MAX_THUMBS_PER_CELL = 3;
// A month is ~600-900 schedules; one 50/page range query would need 12+
// sequential round-trips. Split the month into 4 quarter-windows and run
// them in parallel (each paginating up to 5 pages) — full coverage in the
// wall time of ~2 queries, and every window's range fits the session cache.
const MONTH_WINDOWS = 4;
const PAGES_PER_WINDOW = 5;

/* ------------------------------------------------------------- component - */

type ScheduleView = 'calendar' | 'list';

const Schedule = () => {
  const [initialState] = useState(readHomeTabState);
  const [selectedDay, setSelectedDay] = useState<Date>(() =>
    dayFromState(initialState),
  );
  const [view, setView] = useState<ScheduleView>(() => {
    try {
      const saved = localStorage.getItem(VIEW_STATE_KEY);
      return saved === 'list' ? 'list' : 'calendar';
    } catch {
      return 'calendar';
    }
  });

  /* --- calendar (month) data --- */
  const [viewMonth, setViewMonth] = useState<Date>(() =>
    monthStartOf(new Date()),
  );
  const [monthData, setMonthData] = useState<{
    key: string;
    entries: AiringEntry[];
  } | null>(null);
  const [monthLoading, setMonthLoading] = useState(true);
  const [monthError, setMonthError] = useState(false);

  /* --- list (week) data --- */
  const [weekData, setWeekData] = useState<{
    key: string;
    entries: AiringEntry[];
  } | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [toastVisible, setToastVisible] = useState(false);
  const [now, setNow] = useState(() => new Date());
  const [fakeTimes, setFakeTimes] = useState<string[]>([]);

  const fetchSeq = useRef(0);
  const dayRefs = useRef<Array<HTMLParagraphElement | null>>([]);
  const touchStartRef = useRef<{ x: number; y: number } | null>(null);
  const touchActiveRef = useRef(false);
  const dayStripRef = useRef<HTMLDivElement | null>(null);

  // Edge-fade scroll affordance (useEdgeFade + edgeFadeCss) for the
  // hidden-scrollbar day strip.
  const dayStripFade = useEdgeFade(dayStripRef);

  // NSFW gate: Hentai-genre titles are dropped
  // from the visible schedule while NSFW is off; flips live with the setting.
  const { nsfwEnabled } = useNsfw();

  useSeo({
    title: 'Anime Schedule — Airing Calendar | Aniraku',
    description:
      'Check the latest anime airing schedule on Aniraku. Find out what anime episodes are airing today and this season.',
    canonicalPath: '/schedule',
    jsonLd: breadcrumbLd('Schedule', '/schedule'),
  });

  const persistState = (overrides: Partial<HomeTabState>) => {
    const prev = readHomeTabState();
    const next: HomeTabState = {
      activeTab: prev?.activeTab ?? 'newest',
      pages: prev?.pages,
      selectedDay: prev?.selectedDay ?? null,
      timestamp: Date.now(),
      ...overrides,
    };
    try {
      sessionStorage.setItem(HOME_TAB_STATE_KEY, JSON.stringify(next));
    } catch {
      // sessionStorage unavailable — ignore.
    }
  };

  const selectDay = (day: Date) => {
    setSelectedDay(day);
    persistState({ selectedDay: day.toISOString() });
    // Selecting a day outside the visible month pans the calendar.
    const monthKey = monthStartOf(day).toDateString();
    if (monthKey !== viewMonth.toDateString()) setViewMonth(monthStartOf(day));
  };

  const switchView = (next: ScheduleView) => {
    setView(next);
    try {
      localStorage.setItem(VIEW_STATE_KEY, next);
    } catch {
      // storage unavailable — view just doesn't persist.
    }
  };

  // Rewrite an invalid stored day on mount.
  useEffect(() => {
    const stored = initialState?.selectedDay;
    if (typeof stored !== 'string') return;
    if (Number.isNaN(new Date(stored).getTime())) {
      persistState({ selectedDay: null });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Midnight rollover: if the selected day is today, advance it at midnight.
  useEffect(() => {
    const nowDate = new Date();
    const msUntilMidnight =
      new Date(
        nowDate.getFullYear(),
        nowDate.getMonth(),
        nowDate.getDate() + 1,
      ).getTime() - nowDate.getTime();
    const todayMidnight = new Date();
    todayMidnight.setHours(0, 0, 0, 0);
    const selectedMidnight = new Date(selectedDay);
    selectedMidnight.setHours(0, 0, 0, 0);
    const timer = window.setTimeout(() => {
      if (selectedMidnight.getTime() === todayMidnight.getTime()) {
        setSelectedDay(new Date());
      }
    }, Math.max(0, msUntilMidnight + 50));
    return () => window.clearTimeout(timer);
  }, [selectedDay]);

  // The ticker updates the current-time slot highlight every 60s.
  useEffect(() => {
    const interval = window.setInterval(() => setNow(new Date()), 60000);
    return () => window.clearInterval(interval);
  }, []);

  /* --- month fetch (calendar view) --- */
  const monthKey = monthStartOf(viewMonth).toDateString();
  useEffect(() => {
    if (monthData && monthData.key === monthKey) return; // cached month
    const seq = ++fetchSeq.current;
    const monthStartSec = Math.floor(viewMonth.getTime() / 1000);
    const monthEnd = new Date(
      viewMonth.getFullYear(),
      viewMonth.getMonth() + 1,
      1,
    );
    const monthEndSec = Math.floor(monthEnd.getTime() / 1000);
    const windowSpan = Math.ceil((monthEndSec - monthStartSec) / MONTH_WINDOWS);
    setMonthLoading(true);
    (async () => {
      try {
        // Quarter-windows in parallel; pages paginate within each window.
        const windows = Array.from({ length: MONTH_WINDOWS }, (_, w) => ({
          greater: monthStartSec + w * windowSpan,
          lesser: Math.min(monthStartSec + (w + 1) * windowSpan, monthEndSec),
        }));
        const settled = await Promise.all(
          windows.map(async (win) => {
            const entries: AiringEntry[] = [];
            for (let pageNum = 1; pageNum <= PAGES_PER_WINDOW; pageNum++) {
              const { entries: batch, hasNextPage } = await fetchAiringDay(
                win.greater,
                win.lesser,
                pageNum,
                50,
              );
              entries.push(...batch);
              if (!hasNextPage || batch.length === 0) break;
            }
            return entries;
          }),
        );
        if (seq !== fetchSeq.current) return; // stale response
        setMonthData({ key: monthKey, entries: settled.flat() });
        setMonthError(false);
      } catch (err) {
        if (seq !== fetchSeq.current) return;
        console.error('Schedule calendar failed:', err);
        setMonthError(true);
        setError('Failed to load airing schedule');
        setToastVisible(true);
      } finally {
        if (seq === fetchSeq.current) setMonthLoading(false);
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [monthKey]);

  /* --- week fetch (list view — unchanged behavior) --- */
  const weekStartOf = (day: Date): Date => {
    const start = new Date(day);
    start.setDate(start.getDate() - start.getDay());
    start.setHours(0, 0, 0, 0);
    return start;
  };

  const weekKey = weekStartOf(selectedDay).toDateString();
  useEffect(() => {
    if (view !== 'list') return; // calendar view doesn't need the week
    if (weekData && weekData.key === weekKey) return; // cached week
    const seq = ++fetchSeq.current;
    const start = weekStartOf(selectedDay);
    const startSec = Math.floor(start.getTime() / 1000);
    const endSec = startSec + 604800;
    setLoading(true);
    (async () => {
      try {
        const all: AiringEntry[] = [];
        for (let pageNum = 1; pageNum <= 40; pageNum++) {
          const { entries: batch, hasNextPage } = await fetchAiringDay(
            startSec,
            endSec,
            pageNum,
            50,
          );
          if (seq !== fetchSeq.current) return; // stale response
          all.push(...batch);
          if (!hasNextPage || batch.length === 0) break;
        }
        if (seq !== fetchSeq.current) return;
        setWeekData({ key: weekKey, entries: all });
        setError(null);
      } catch (err) {
        if (seq !== fetchSeq.current) return;
        console.error('Schedule failed:', err);
        setError('Failed to load airing schedule');
        setToastVisible(true);
      } finally {
        if (seq === fetchSeq.current) setLoading(false);
      }
    })();
  }, [weekKey, selectedDay, weekData, view]);

  // Hide the toast automatically, like a toast library would. The error
  // itself stays so the skeleton/empty-state logic matches the route.
  useEffect(() => {
    if (!toastVisible) return;
    const timeout = window.setTimeout(
      () => setToastVisible(false),
      TOAST_DISMISS_MS,
    );
    return () => window.clearTimeout(timeout);
  }, [toastVisible]);

  /* --- derived data --- */

  // NSFW-filtered anime id set shared by both views.
  const allowedAnimeIds = useMemo(() => {
    const entries =
      view === 'calendar'
        ? (monthData?.key === monthKey ? monthData.entries : [])
        : (weekData?.key === weekKey ? weekData.entries : []);
    return new Set(
      filterAdult(entries.map((entry) => entry.anime), nsfwEnabled).map(
        (anime) => anime?.id,
      ),
    );
  }, [view, monthData, monthKey, weekData, weekKey, nsfwEnabled]);

  // Calendar: per-day entry map over the visible month.
  const monthReady = !!monthData && monthData.key === monthKey;
  const entriesByDay = useMemo(() => {
    const map = new Map<string, AiringEntry[]>();
    if (!monthReady || !monthData) return map;
    for (const entry of monthData.entries) {
      if (!allowedAnimeIds.has(entry.anime?.id)) continue;
      const key = new Date(entry.airingAt * 1000).toDateString();
      const list = map.get(key);
      if (list) list.push(entry);
      else map.set(key, [entry]);
    }
    return map;
  }, [monthReady, monthData, allowedAnimeIds]);

  // List: entries of the selected day from the cached week (unchanged).
  const weekReady = !!weekData && weekData.key === weekKey;
  const dayEntries = useMemo(() => {
    if (!weekReady || !weekData) return [];
    return weekData.entries.filter(
      (entry) =>
        allowedAnimeIds.has(entry.anime?.id) &&
        new Date(entry.airingAt * 1000).toDateString() ===
          selectedDay.toDateString(),
    );
  }, [weekReady, weekData, selectedDay, allowedAnimeIds]);

  // Calendar view's day list comes from the month data.
  const calendarDayEntries = useMemo(
    () => entriesByDay.get(selectedDay.toDateString()) ?? [],
    [entriesByDay, selectedDay],
  );

  // Loading/error only show the skeleton while the day has no entries.
  const showSkeleton = error
    ? dayEntries.length === 0
    : (!weekReady || loading) && dayEntries.length === 0;

  useEffect(() => {
    if (view === 'list' && showSkeleton && fakeTimes.length === 0) {
      setFakeTimes(generateFakeTimes(5));
    }
  }, [view, showSkeleton, fakeTimes.length]);

  // Group entries by floored hour, e.g. "07:00 PM".
  const grouped = useMemo(() => {
    const map: Record<string, AiringEntry[]> = {};
    for (const entry of dayEntries) {
      const date = new Date(entry.airingAt * 1000);
      const floored = new Date(date);
      floored.setMinutes(0, 0, 0);
      const key = floored.toLocaleTimeString([], {
        hour: '2-digit',
        minute: '2-digit',
      });
      if (!map[key]) map[key] = [];
      map[key].push(entry);
    }
    return map;
  }, [dayEntries]);

  const sortedTimes = useMemo(
    () => sortTimeLabels(Object.keys(grouped)),
    [grouped],
  );

  // Accent when the slot's first airing has already started, else muted.
  const slotColor = (label: string): string => {
    const firstAiring = grouped[label]?.[0]?.airingAt;
    const time =
      firstAiring != null
        ? new Date(firstAiring * 1000)
        : timeLabelToDate(label, selectedDay);
    return time <= now ? 'var(--primary-accent)' : 'var(--global-text-muted)';
  };

  // Quick-nav targets are computed relative to *today*.
  const nav = useMemo(() => {
    const today = new Date();
    const yesterday = new Date(today);
    yesterday.setDate(yesterday.getDate() - 1);
    const tomorrow = new Date(today);
    tomorrow.setDate(tomorrow.getDate() + 1);
    const dow = today.getDay();
    const nextWeekend = new Date(today);
    const toSaturday = (6 - dow + 7) % 7;
    const isWeekend = dow === 6 || dow === 0;
    nextWeekend.setDate(
      nextWeekend.getDate() + toSaturday + (isWeekend ? 7 : 0),
    );
    const prevWeek = new Date(today);
    const mondayIndex = (dow + 6) % 7;
    prevWeek.setDate(prevWeek.getDate() - mondayIndex - 7);
    const selectedStr = selectedDay.toDateString();
    return {
      nextWeekend,
      isYesterday: selectedStr === yesterday.toDateString(),
      isToday: selectedStr === today.toDateString(),
      isTomorrow: selectedStr === tomorrow.toDateString(),
      isNextWeekend: selectedStr === nextWeekend.toDateString(),
      isPreviousWeek: selectedStr === prevWeek.toDateString(),
    };
  }, [selectedDay]);

  const goYesterday = () => {
    const day = new Date();
    day.setDate(day.getDate() - 1);
    selectDay(day);
  };
  const goTomorrow = () => {
    const day = new Date();
    day.setDate(day.getDate() + 1);
    selectDay(day);
  };
  const goPreviousWeek = () => {
    const day = new Date();
    const mondayIndex = (day.getDay() + 6) % 7;
    day.setDate(day.getDate() - mondayIndex - 7);
    selectDay(day);
  };
  const goNextWeekend = () => selectDay(new Date(nav.nextWeekend));

  const changeDay = (delta: number) => {
    const day = new Date(selectedDay);
    day.setDate(day.getDate() + delta);
    selectDay(day);
  };

  // Calendar month navigation.
  const changeMonth = (delta: number) => {
    const next = new Date(viewMonth);
    next.setMonth(next.getMonth() + delta);
    setViewMonth(monthStartOf(next));
  };

  // Touch swipe: horizontal swipes (|dx| > 60, dominant) change the day.
  const handleTouchStart = (e: TouchEvent<HTMLDivElement>) => {
    if (e.touches.length !== 1) return;
    const touch = e.touches[0];
    touchStartRef.current = { x: touch.clientX, y: touch.clientY };
    touchActiveRef.current = true;
  };
  const handleTouchMove = (e: TouchEvent<HTMLDivElement>) => {
    if (!touchActiveRef.current || !touchStartRef.current) return;
    const touch = e.touches[0];
    const dx = touch.clientX - touchStartRef.current.x;
    const dy = touch.clientY - touchStartRef.current.y;
    if (Math.abs(dy) > Math.abs(dx) * 1.2) touchActiveRef.current = false;
  };
  const handleTouchEnd = (e: TouchEvent<HTMLDivElement>) => {
    const start = touchStartRef.current;
    if (!touchActiveRef.current || !start) {
      touchActiveRef.current = false;
      touchStartRef.current = null;
      return;
    }
    const touch = e.changedTouches[0];
    touchActiveRef.current = false;
    touchStartRef.current = null;
    if (!touch) return;
    const dx = touch.clientX - start.x;
    const dy = touch.clientY - start.y;
    if (Math.abs(dx) > Math.abs(dy) && Math.abs(dx) > 60) {
      if (dx < 0) changeDay(1);
      else changeDay(-1);
    }
  };

  // Sunday-based week containing the selected day.
  const weekDays = useMemo(() => {
    const start = new Date(selectedDay);
    start.setDate(start.getDate() - start.getDay());
    start.setHours(0, 0, 0, 0);
    return Array.from({ length: 7 }, (_, index) => {
      const day = new Date(start);
      day.setDate(day.getDate() + index);
      return day;
    });
  }, [selectedDay]);

  // Keep the selected day visible in the strip (scroll into view, centered).
  useEffect(() => {
    if (view !== 'list') return;
    const index = weekDays.findIndex(
      (day) => day.toDateString() === selectedDay.toDateString(),
    );
    const element = dayRefs.current[index];
    element?.scrollIntoView({
      behavior: 'smooth',
      block: 'nearest',
      inline: 'center',
    });
  }, [weekDays, selectedDay, view]);

  const todayString = new Date().toDateString();
  const selectedString = selectedDay.toDateString();
  const cells = useMemo(() => calendarCellsOf(viewMonth), [viewMonth]);
  const monthLoadingCells = !monthReady && !monthError;

  // Detail panel below the grid shows the selected day's time-slot list —
  // same card language as the list view.
  const detailEntries =
    view === 'calendar' ? calendarDayEntries : dayEntries;
  const detailGrouped = useMemo(() => {
    if (view !== 'calendar') return null; // list view has its own grouping
    const map: Record<string, AiringEntry[]> = {};
    for (const entry of detailEntries) {
      const date = new Date(entry.airingAt * 1000);
      const floored = new Date(date);
      floored.setMinutes(0, 0, 0);
      const key = floored.toLocaleTimeString([], {
        hour: '2-digit',
        minute: '2-digit',
      });
      if (!map[key]) map[key] = [];
      map[key].push(entry);
    }
    return map;
  }, [view, detailEntries]);
  const detailTimes = useMemo(
    () => (detailGrouped ? sortTimeLabels(Object.keys(detailGrouped)) : []),
    [detailGrouped],
  );

  return (
    <PageWrapper className='animFadeIn'>
      <VisuallyHiddenH1>Anime Airing Schedule</VisuallyHiddenH1>

      <PageHero
        title='Airing Calendar'
        sub='Every episode landing this month — pick a day to see the exact air times.'
      />

      <PageHeader>
        <HeaderControls>
          {view === 'calendar' && (
            <MonthNav aria-label='Month navigation'>
              <NavButton
                onClick={() => changeMonth(-1)}
                aria-label='Previous month'
                title='Previous month'
              >
                ‹
              </NavButton>
              <MonthLabel aria-live='polite'>
                {viewMonth.toLocaleDateString('en-US', {
                  month: 'long',
                  year: 'numeric',
                })}
              </MonthLabel>
              <NavButton
                onClick={() => changeMonth(1)}
                aria-label='Next month'
                title='Next month'
              >
                ›
              </NavButton>
              <NavButton
                onClick={() => {
                  setViewMonth(monthStartOf(new Date()));
                  selectDay(new Date());
                }}
                aria-label='Jump to today'
                title='Today'
              >
                Today
              </NavButton>
            </MonthNav>
          )}
          <ViewToggle role='group' aria-label='Schedule view'>
            <ViewToggleButton
              $active={view === 'calendar'}
              onClick={() => switchView('calendar')}
              aria-pressed={view === 'calendar'}
            >
              <IoCalendarOutline aria-hidden='true' />
              <span>Calendar</span>
            </ViewToggleButton>
            <ViewToggleButton
              $active={view === 'list'}
              onClick={() => switchView('list')}
              aria-pressed={view === 'list'}
            >
              <IoListOutline aria-hidden='true' />
              <span>List</span>
            </ViewToggleButton>
          </ViewToggle>
        </HeaderControls>
      </PageHeader>

      {view === 'calendar' ? (
        <>
          <CalendarGrid role='grid' aria-label='Monthly airing calendar'>
            {WEEKDAYS.map((weekday) => (
              <WeekdayHeader key={weekday} role='columnheader'>
                {weekday}
              </WeekdayHeader>
            ))}
            {monthLoadingCells
              ? Array.from({ length: 35 }, (_, index) => (
                  <SkeletonCell key={index} aria-hidden='true' />
                ))
              : cells.map((day) => {
                  const dayString = day.toDateString();
                  const entries = entriesByDay.get(dayString) ?? [];
                  const inMonth = day.getMonth() === viewMonth.getMonth();
                  const isToday = dayString === todayString;
                  const selected = dayString === selectedString;
                  const thumbs = entries
                    .slice(0, MAX_THUMBS_PER_CELL)
                    .map((entry) => entry.anime?.cover || entry.anime?.image)
                    .filter(Boolean) as string[];
                  const overflow = Math.max(
                    0,
                    entries.length - MAX_THUMBS_PER_CELL,
                  );
                  return (
                    <DayCell
                      key={dayString}
                      role='gridcell'
                      $selected={selected}
                      $isToday={isToday}
                      $dim={!inMonth}
                      onClick={() => selectDay(day)}
                      aria-label={`${day.toLocaleDateString('en-US', {
                        weekday: 'long',
                        month: 'long',
                        day: 'numeric',
                      })}${entries.length ? `, ${entries.length} episodes` : ''}${selected ? ', selected' : ''}`}
                      aria-pressed={selected}
                    >
                      <DayNumber $isToday={isToday}>
                        {day.getDate()}
                      </DayNumber>
                      {overflow > 0 && <DayCount>+{overflow}</DayCount>}
                      {thumbs.length > 0 && (
                        <DayThumbs aria-hidden='true'>
                          {thumbs.map((src, thumbIndex) => (
                            <DayThumb
                              key={thumbIndex}
                              src={src}
                              alt=''
                              loading='lazy'
                              decoding='async'
                            />
                          ))}
                        </DayThumbs>
                      )}
                    </DayCell>
                  );
                })}
          </CalendarGrid>

          <section aria-label='Selected day airings'>
            <SelectedDayHeading aria-live='polite'>
              {selectedDay.toLocaleDateString('en-US', {
                weekday: 'long',
                month: 'long',
                day: 'numeric',
              })}
            </SelectedDayHeading>
            {monthLoading && calendarDayEntries.length === 0 ? (
              <AiringContainer>
                {Array.from({ length: 2 }, (_, index) => (
                  <ScheduleSkeletonCard key={index} />
                ))}
              </AiringContainer>
            ) : detailTimes.length > 0 ? (
              <AiringContainer>
                {detailTimes.map((label) => {
                  const color = slotColor(label);
                  return (
                    <TimeSlot key={label}>
                      <AiringTime style={airingColorVar(color)}>
                        <FiChevronRight />
                        {label}
                      </AiringTime>
                      <EntriesContainer>
                        <VerticalLine style={airingColorVar(color)} />
                        <CardsContainer>
                          {detailGrouped?.[label].map((entry, entryIndex) => (
                            <ScheduleSlotCard
                              key={`${entry.anime.id}-${entry.episode}-${entry.airingAt}`}
                              entry={entry}
                              index={entryIndex}
                            />
                          ))}
                        </CardsContainer>
                      </EntriesContainer>
                    </TimeSlot>
                  );
                })}
              </AiringContainer>
            ) : (
              <EmptyState>No anime airing on this day.</EmptyState>
            )}
          </section>
        </>
      ) : (
        <>
          <QuickNav aria-label='Schedule navigation'>
            <QuickNavGroup>
              <QuickNavButton
                onClick={goYesterday}
                disabled={nav.isYesterday}
                title='Yesterday'
              >
                Yesterday
              </QuickNavButton>
              <QuickNavButton
                onClick={() => selectDay(new Date())}
                disabled={nav.isToday}
                title='Today'
              >
                Today
              </QuickNavButton>
              <QuickNavButton
                onClick={goTomorrow}
                disabled={nav.isTomorrow}
                title='Tomorrow'
              >
                Tomorrow
              </QuickNavButton>
            </QuickNavGroup>
            <QuickNavGroup>
              <QuickNavButton
                onClick={goPreviousWeek}
                disabled={nav.isPreviousWeek}
                title='Previous week (Monday)'
              >
                Previous week
              </QuickNavButton>
              <QuickNavButton
                onClick={goNextWeekend}
                disabled={nav.isNextWeekend}
                title='Next weekend (Saturday)'
              >
                Next weekend
              </QuickNavButton>
            </QuickNavGroup>
          </QuickNav>

          <DayStripScroll ref={dayStripRef} data-fade={dayStripFade}>
            <DayStripWrapper>
              {weekDays.map((day, index) => {
                const selected =
                  day.toDateString() === selectedDay.toDateString();
                return (
                  <Fragment key={day.toISOString()}>
                    <DayItem>
                      <DayName
                        ref={(element) => {
                          dayRefs.current[index] = element;
                        }}
                        $selected={selected}
                        onClick={() => selectDay(day)}
                      >
                        {day.toLocaleDateString('en-US', { weekday: 'long' })}
                      </DayName>
                      {selected && (
                        <DaySub>
                          {day.toLocaleDateString('en-US', {
                            month: 'long',
                            day: 'numeric',
                          })}
                        </DaySub>
                      )}
                    </DayItem>
                    {index < weekDays.length - 1 && (
                      <DaySeparator aria-hidden>/</DaySeparator>
                    )}
                  </Fragment>
                );
              })}
            </DayStripWrapper>
          </DayStripScroll>

          <AiringContainer
            onTouchStart={handleTouchStart}
            onTouchMove={handleTouchMove}
            onTouchEnd={handleTouchEnd}
          >
            {showSkeleton ? (
              fakeTimes.map((label, index) => (
                <TimeSlot key={`${label}-${index}`}>
                  <AiringTime style={airingColorVar('var(--global-text-muted)')}>
                    <FiChevronRight />
                    {label}
                  </AiringTime>
                  <EntriesContainer>
                    <VerticalLine
                      style={airingColorVar('var(--global-text-muted)')}
                    />
                    <CardsContainer>
                      {Array.from({ length: 3 }).map((_, cardIndex) => (
                        <ScheduleSkeletonCard key={cardIndex} />
                      ))}
                    </CardsContainer>
                  </EntriesContainer>
                </TimeSlot>
              ))
            ) : sortedTimes.length > 0 ? (
              sortedTimes.map((label) => {
                const color = slotColor(label);
                return (
                  <TimeSlot key={label}>
                    <AiringTime style={airingColorVar(color)}>
                      <FiChevronRight />
                      {label}
                    </AiringTime>
                    <EntriesContainer>
                      <VerticalLine style={airingColorVar(color)} />
                      <CardsContainer>
                        {grouped[label].map((entry, entryIndex) => (
                          <ScheduleSlotCard
                            key={`${entry.anime.id}-${entry.episode}-${entry.airingAt}`}
                            entry={entry}
                            index={entryIndex}
                          />
                        ))}
                      </CardsContainer>
                    </EntriesContainer>
                  </TimeSlot>
                );
              })
            ) : (
              <EmptyState>No anime airing on this day.</EmptyState>
            )}
          </AiringContainer>
        </>
      )}

      {toastVisible && error && (
        <ErrorToast role='alert'>
          <strong>{error}</strong>
          <span>Please try again later.</span>
        </ErrorToast>
      )}
    </PageWrapper>
  );
};

export default Schedule;
