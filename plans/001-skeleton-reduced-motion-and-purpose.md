# 001 — Gate infinite loading loops behind reduced motion; stop scale-pulsing whole skeleton cards

- **Status**: DONE
- **Commit**: f8a9dee
- **Severity**: HIGH
- **Category**: Accessibility + Purpose & frequency
- **Estimated scope**: 3 files, ~30 lines

## Problem

Every loading state on the site pulses forever, and none of the loops respect
`prefers-reduced-motion`. Loading appears on every data load (the highest-frequency
surface in the app), so reduced-motion users get endless oscillation. One loop also
scale-pulses the whole card container — decorative motion on a status indicator.

Locations (current code):

```tsx
// src/components/Skeletons/Skeletons.tsx:21-28 — keyframes (opacity-free bg pulse: fine)
const skeletonPulse = keyframes`
  0%, 100% { background-color: var(--global-primary-skeleton); }
  50% { background-color: var(--global-secondary-skeleton); }
`;

// src/components/Skeletons/Skeletons.tsx:9-18 + 49-54 — whole-card scale loop, runs forever
const popInSk = keyframes`
  0% { opacity: 0; transform: scale(0.96); }
  100% { opacity: 1; transform: scale(1); }
`;
const CardSkeletonContainer = styled.div`
  animation: ${popInSk} 2s ease-in-out infinite alternate;   // ← scale loop on the container
  ...
`;

// src/styles/globals.css:1414 — loading dots
.loadingDot {
  ...
  animation: loadingDotPulse 1.2s ease-in-out infinite;
}

// src/App.tsx:103 + 107 — route fallback dots (inline <style> block)
animation: 'routeFallbackPulse 1s ease-in-out infinite',
<style>{`@keyframes routeFallbackPulse { 0%,100% { opacity:.3; transform:scale(.85); } 50% { opacity:1; transform:scale(1); } }`}</style>
```

## Target

1. Whole-card container: one-shot entrance, no loop — the loop lives on the box
   backgrounds (status), not the container (decoration).
2. Every infinite loop wrapped so reduced-motion users see a static mid-tone
   skeleton (comprehension preserved, oscillation removed):

```tsx
// Skeletons.tsx target
const CardSkeletonContainer = styled.div`
  @media (prefers-reduced-motion: no-preference) {
    animation: ${popInSk} 0.2s ease-out 1;   // one-shot entrance, no alternate, no infinite
  }
  display: flex;
  flex-direction: column;
  width: 100%;
`;

// Every styled skeleton box with `animation: ${skeletonPulse} 2.5s ease-in-out infinite;`
// gains:
  @media (prefers-reduced-motion: reduce) {
    animation: none;
    background-color: var(--global-secondary-skeleton);
  }
```

```css
/* globals.css target — .loadingDot */
.loadingDot { animation: loadingDotPulse 1.2s ease-in-out infinite; }
@media (prefers-reduced-motion: reduce) {
  .loadingDot { animation: none; opacity: 0.6; }
}
```

```tsx
// App.tsx target — wrap the inline style with the media query in the <style> block:
@media (prefers-reduced-motion: reduce) { .routeFallbackDot { animation: none; opacity: 0.6; } }
// and give each dot className="routeFallbackDot" instead of relying on inline animation only
// (keep the inline animation + delay for the no-preference case).
```

## Repo conventions to follow

- Reduced-motion gating idiom: `src/components/notifications.css:69-71` —
  `@media(prefers-reduced-motion:no-preference){ .notifEmptyIcon{animation:notifBellSway …} }`
- Styled-components keyframes import already exists in Skeletons.tsx.

## Steps

1. `src/components/Skeletons/Skeletons.tsx:49-54` — replace the container animation
   line with the one-shot gated version above.
2. `src/components/Skeletons/Skeletons.tsx` — to each of the three styled boxes that
   use `${skeletonPulse} 2.5s ease-in-out infinite` (SkeletonBox :33, SkeletonImage :66,
   and any sibling), append the reduce-block from Target.
3. `src/styles/globals.css:1414` — append the reduce-block for `.loadingDot`.
4. `src/App.tsx:96-108` — add `className: 'routeFallbackDot'` to each dot's style
   object and extend the inline `<style>` string with the reduce rule from Target.

## Boundaries

- Do NOT touch artplayer/hls player styles or the toaster (third-party).
- Do NOT change skeleton markup/structure — animation properties + one className only.
- Do NOT touch Schedule.tsx's own skeleton block in this plan (it re-uses the same
  pulse keyframe; it is covered if it imports from Skeletons.tsx — if it defines its
  own copy at src/pages/Schedule.tsx:462, apply the same reduce-block there too).

## Verification

- **Mechanical**: `npx tsc --noEmit -p tsconfig.json` exits 0; `npm run build` succeeds.
- **Feel check**: DevTools → Rendering → Emulate `prefers-reduced-motion: reduce`;
  load /trending and /schedule — skeletons must be static mid-tone blocks, no
  pulsing, dots static. Toggle back to no-preference: one-shot card entrance,
  gentle background pulse only.
