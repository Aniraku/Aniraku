import React from "react";
import styled, { css, keyframes } from "styled-components";

/**
 * Loading skeletons — the premium language: solid tone blocks with a soft
 * light sweep (transform-only, compositor-friendly), pop-in entrance, and a
 * static mid-tone fallback for reduced-motion users.
 */

// Pop-in entrance
const popInSk = keyframes`
  0% {
    opacity: 0;
    transform: scale(0.96);
  }
  100% {
    opacity: 1;
    transform: scale(1);
  }
`;

/* The sweep: a soft diagonal light band travels across the block once every
   1.6s. Transform/opacity only — no repaint of the block itself. */
const shimmerSweep = keyframes`
  0% {
    transform: translateX(-120%);
  }
  100% {
    transform: translateX(220%);
  }
`;

/* Shared skeleton surface: tone block + sweeping highlight. Wrapped in the
   css helper — keyframes interpolated in a plain string throw SC error #12. */
const skeletonSurface = css`
  position: relative;
  overflow: hidden;
  background-color: var(--global-primary-skeleton);

  &::after {
    content: '';
    position: absolute;
    top: 0;
    bottom: 0;
    left: 0;
    width: 45%;
    background: linear-gradient(
      100deg,
      transparent 0%,
      var(--global-secondary-skeleton) 45%,
      var(--global-secondary-skeleton) 55%,
      transparent 100%
    );
    transform: translateX(-120%);
    animation: ${shimmerSweep} 1.6s ease-in-out infinite;
  }

  @media (prefers-reduced-motion: reduce) {
    &::after {
      animation: none;
      opacity: 0;
    }
    background-color: var(--global-secondary-skeleton);
  }
`;

export const SkeletonBox = styled.div`
  ${skeletonSurface}
  border-radius: var(--radius-md);
`;

export const SkeletonImageBox = styled(SkeletonBox)`
  width: 100%;
  aspect-ratio: 133 / 184;
`;

export const SkeletonTextLine = styled(SkeletonBox)<{
  width?: string;
  height?: string;
}>`
  width: ${(props) => props.width ?? "100%"};
  height: ${(props) => props.height ?? "1rem"};
  border-radius: var(--radius-pill);
`;

const CardSkeletonContainer = styled.div`
  /* One-shot entrance — the sweep belongs to the box surfaces (status),
     not the whole card. */
  @media (prefers-reduced-motion: no-preference) {
    animation: ${popInSk} 0.2s ease-out 1;
  }
  display: flex;
  flex-direction: column;
  width: 100%;
`;

/* Poster placeholder — pure aspect-ratio box (the old % padding hack
   resolved against the wrong base in grid contexts). */
const SkeletonImage = styled.div`
  ${skeletonSurface}
  width: 100%;
  aspect-ratio: 133 / 184;
  border-radius: var(--radius-md);
`;

const SkeletonTextBlock = styled.div`
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 0.5rem;
  margin-top: 0.5rem;
  padding: 0.5rem 0;
  height: 3.75rem;
`;

const SpinnerContainer = styled.div`
  display: flex;
  justify-content: center;
  align-items: center;
  width: 100%;
  padding: 2rem;
`;

const Spinner = styled.div`
  width: 2rem;
  height: 2rem;
  border: 3px solid var(--global-border-color);
  border-top-color: var(--primary-accent);
  border-radius: 50%;
  animation: spin 0.8s linear infinite;

  @keyframes spin {
    to {
      transform: rotate(360deg);
    }
  }

  @media (prefers-reduced-motion: reduce) {
    animation-duration: 2.4s;
  }
`;

const InlineLoaderContainer = styled.div`
  display: flex;
  justify-content: center;
  align-items: center;
  gap: 0.5rem;
  width: 100%;
  padding: 1rem;
  color: var(--global-text-muted);
  font-size: 0.875rem;
`;

/** Card placeholder shown while anime lists load. */
export const SkeletonCard: React.FC = () => (
  <CardSkeletonContainer>
    <SkeletonImage />
    <SkeletonTextBlock>
      <SkeletonTextLine height="1.25rem" />
      <SkeletonTextLine width="55%" height="0.75rem" />
    </SkeletonTextBlock>
  </CardSkeletonContainer>
);

/** Home hero slide placeholder. */
export const SkeletonSlide: React.FC = () => (
  <SkeletonBox
    style={{
      width: "100%",
      height: "100%",
      minHeight: "20rem",
    }}
  />
);

/** Player placeholder (16:9) shaped like the real player: black frame,
    center play disc, and a skeleton control bar + progress line. */
const PlayerSkeletonFrame = styled.div`
  position: relative;
  display: grid;
  place-items: center;
  width: 100%;
  aspect-ratio: 16 / 9;
  overflow: hidden;
  background: #050706;
  border: 1px solid var(--line-soft);
  border-radius: 1rem;
`;

const PlayerSkeletonDisc = styled.span`
  display: grid;
  place-items: center;
  width: 4.2rem;
  height: 4.2rem;
  border: 1px solid rgba(244, 241, 234, 0.24);
  border-radius: 50%;
  background: rgba(244, 241, 234, 0.08);

  &::before {
    content: '';
    width: 0;
    height: 0;
    margin-left: 0.25rem;
    border-top: 0.62rem solid transparent;
    border-bottom: 0.62rem solid transparent;
    border-left: 0.95rem solid rgba(244, 241, 234, 0.9);
  }

  @media (prefers-reduced-motion: no-preference) {
    animation: ${popInSk} 0.4s ease-out 1;
  }
`;

const PlayerSkeletonBar = styled.div`
  position: absolute;
  right: 0.9rem;
  bottom: 0.9rem;
  left: 0.9rem;
  display: flex;
  flex-direction: column;
  gap: 0.6rem;
`;

const PlayerSkeletonProgress = styled(SkeletonBox)`
  height: 0.3rem;
  border-radius: 999px;
  background: rgba(244, 241, 234, 0.14);
`;

const PlayerSkeletonControls = styled.div`
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 0.6rem;
`;

const PlayerSkeletonPill = styled(SkeletonBox)`
  height: 2.2rem;
  border-radius: 999px;
  background: rgba(244, 241, 234, 0.1);
`;

const EpisodeSkeletonList = styled.div`
  display: flex;
  flex-direction: column;
  gap: 0.35rem;
  padding: 0.75rem;
`;

const EpisodeSkeletonRow = styled.div`
  display: flex;
  gap: 0.6rem;
  align-items: center;
  padding: 0.55rem 0.7rem;
  background: var(--global-tertiary-bg);
  border-radius: var(--radius-sm);
`;

const EpisodeSkeletonThumb = styled(SkeletonBox)`
  flex: 0 0 auto;
  width: 3.4rem;
  height: 2rem;
  border-radius: 0.4rem;
`;

const EpisodeSkeletonCopy = styled.div`
  display: flex;
  flex: 1;
  flex-direction: column;
  gap: 0.4rem;
  min-width: 0;
`;

/** Episode-list skeleton: thumbnail + title/meta rows, matching the real
    list so the rail never flashes the player skeleton or number tiles. */
export const EpisodeListSkeleton: React.FC<{ rows?: number }> = ({
  rows = 8,
}) => (
  <EpisodeSkeletonList role='status' aria-label='Loading episodes'>
    {Array.from({ length: rows }, (_, index) => (
      <EpisodeSkeletonRow key={index}>
        <EpisodeSkeletonThumb />
        <EpisodeSkeletonCopy>
          <SkeletonTextLine width='72%' height='0.68rem' />
          <SkeletonTextLine width='42%' height='0.52rem' />
        </EpisodeSkeletonCopy>
      </EpisodeSkeletonRow>
    ))}
  </EpisodeSkeletonList>
);

export const SkeletonPlayer: React.FC = () => (
  <PlayerSkeletonFrame role='status' aria-label='Loading player'>
    <PlayerSkeletonDisc aria-hidden='true' />
    <PlayerSkeletonBar aria-hidden='true'>
      <PlayerSkeletonProgress />
      <PlayerSkeletonControls>
        <PlayerSkeletonPill style={{ width: '9rem' }} />
        <PlayerSkeletonPill style={{ width: '12rem' }} />
      </PlayerSkeletonControls>
    </PlayerSkeletonBar>
  </PlayerSkeletonFrame>
);

/** Info-page placeholder: banner + poster/title/meta + synopsis. Mirrors the
    real detail hero so loading never shows a player/play-button. */
const InfoSkeletonWrap = styled.div`
  display: flex;
  flex-direction: column;
  gap: 1.25rem;
  width: 100%;
`;

const InfoSkeletonBanner = styled(SkeletonBox)`
  width: 100%;
  height: 16rem;
  border-radius: 1rem;
`;

const InfoSkeletonRow = styled.div`
  display: flex;
  gap: 1.5rem;
  align-items: flex-start;

  @media (max-width: 640px) {
    flex-direction: column;
  }
`;

const InfoSkeletonPoster = styled(SkeletonBox)`
  flex: 0 0 auto;
  width: 11rem;
  aspect-ratio: 2 / 3;
  border-radius: 0.75rem;
`;

const InfoSkeletonBody = styled.div`
  display: flex;
  flex: 1;
  flex-direction: column;
  gap: 0.7rem;
  min-width: 0;
  padding-top: 0.5rem;
`;

export const InfoSkeleton: React.FC = () => (
  <InfoSkeletonWrap role='status' aria-label='Loading title'>
    <InfoSkeletonBanner />
    <InfoSkeletonRow>
      <InfoSkeletonPoster />
      <InfoSkeletonBody>
        <SkeletonTextLine width='60%' height='2rem' />
        <SkeletonTextLine width='40%' height='0.9rem' />
        <SkeletonTextLine width='80%' height='0.8rem' />
        <SkeletonTextLine width='100%' height='0.8rem' />
        <SkeletonTextLine width='90%' height='0.8rem' />
        <SkeletonTextLine width='30%' height='2.4rem' />
      </InfoSkeletonBody>
    </InfoSkeletonRow>
  </InfoSkeletonWrap>
);

/** Centered spinner used for page-level loading states. */
export const LoadingSpinner: React.FC = () => (
  <SpinnerContainer>
    <Spinner />
  </SpinnerContainer>
);

/** Small inline loader used inside lists/sections. */
export const InlineLoader: React.FC<{ text?: string }> = ({
  text = "Loading...",
}) => (
  <InlineLoaderContainer>
    <Spinner style={{ width: "1rem", height: "1rem", borderWidth: "2px" }} />
    {text}
  </InlineLoaderContainer>
);

export default SkeletonCard;
