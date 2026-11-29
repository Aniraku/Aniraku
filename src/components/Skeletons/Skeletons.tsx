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

/** Player placeholder (16:9) shown while the embed loads. */
export const SkeletonPlayer: React.FC = () => (
  <SkeletonBox
    style={{
      width: "100%",
      aspectRatio: "16 / 9",
    }}
  />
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
