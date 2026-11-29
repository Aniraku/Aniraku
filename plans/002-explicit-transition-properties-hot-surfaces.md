# 002 — Replace implicit-all transitions on hot surfaces with explicit properties

- **Status**: DONE
- **Commit**: f8a9dee
- **Severity**: HIGH
- **Category**: Performance
- **Estimated scope**: 4 files, ~10 declarations

## Problem

A property-less `transition:` shorthand is `transition: all` — it animates every
animatable property change off-GPU. It sits on `body` (fires on theme switch for
every inherited property), on every poster card, and on the Info page's drag list.
`transition: all` was already swept from styled-components; these plain-CSS /
implicit forms remained.

Locations (current code):

```css
/* src/styles/globals.css:26 — current */
body {
  ...
  transition: 0.2s ease; /* Smooth transition for changes */
}
```

```css
/* src/styles/globals.css:1447 — current */
.cardItem {
  ...
  border-radius: var(--global-border-radius);
  transition: 0.2s ease-in-out;
  --animation-duration: 0.4s;
  --animation-easing: ease-in-out;
}
```

```css
/* src/pages/Info.tsx:2352, 2369, 2391, 2402 — current (DragList family) */
transition: 0.4s ease-in-out;   /* each of the four blocks uses an implicit-all form */
```

## Target

```css
/* globals.css body — theme switch only needs color + background-color */
transition: background-color 0.2s ease, color 0.2s ease;
```

```css
/* .cardItem — the card's own hover lift changes color/box-shadow/transform;
   keep exactly what visibly changes */
transition:
  color 0.2s ease-in-out,
  background-color 0.2s ease-in-out,
  box-shadow 0.2s ease-in-out,
  border-color 0.2s ease-in-out;
```

```css
/* Info.tsx drag-list family — the list animates position/size during drags;
   give each block the properties it actually animates. Verify per block with
   DevTools before choosing; the safe explicit set for the DragList containers is */
transition: transform 0.4s ease-in-out, opacity 0.4s ease-in-out;
```

## Repo conventions to follow

- Explicit-property idiom after the `transition: all` sweep:
  `src/components/Home/EpisodeCard.tsx:182` —
  `transition: color 0.2s ease-out, transform 0.2s ease-out;`

## Steps

1. `src/styles/globals.css:26` — body: replace with the two-property target.
2. `src/styles/globals.css:1447` — .cardItem: replace with the four-property target.
3. `src/pages/Info.tsx` — for each of the four implicit-all blocks (:2352, :2369,
   :2391, :2402), open the element's hover/active rules, list the properties they
   change, and write that exact list. If a block changes nothing on state, delete
   the transition entirely.

## Boundaries

- Do NOT touch the reduced-motion blocks or the drag handlers' logic.
- Do NOT touch Artplayer/Sonner third-party stylesheets.
- If any of the four Info blocks already lists properties (drift), skip it.

## Verification

- **Mechanical**: `npx tsc --noEmit -p tsconfig.json` exits 0; `npm run build` succeeds.
- **Feel check**: toggle themes (dark↔light) — background/text still crossfade;
  open DevTools Performance, hover a poster card row — no long purple "Recalculate
  Style" spikes per hover; drag an Info list item — motion unchanged.
