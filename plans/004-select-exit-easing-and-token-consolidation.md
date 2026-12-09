# 004 — Select/MediaSource dropdown exits: ease-in → ease-out, consolidate the duplicated block

- **Status**: DONE
- **Commit**: f8a9dee
- **Severity**: MEDIUM
- **Category**: Easing & duration + Cohesion
- **Estimated scope**: 2 files, 2 declarations

## Problem

Two trigger-anchored dropdowns (theme select and the player's media-source
select) share a byte-identical styled block. Their exit uses `ease-in`, which
starts slow — the exact moment the user is watching. The enter curve
`cubic-bezier(.16,1,.3,1)` is hand-typed in both files instead of living once.

Locations (current code — identical in both files):

```tsx
// src/components/ThemedSelect.tsx:108-111 and src/components/Watch/Video/MediaSource.tsx:461-464
  transition: ${({ $open }) =>
    $open
      ? 'opacity .16s cubic-bezier(.16,1,.3,1), transform .16s cubic-bezier(.16,1,.3,1)'
      : 'opacity .12s ease-in, transform .12s ease-in'};
```

## Target

```tsx
  transition: ${({ $open }) =>
    $open
      ? 'opacity .16s cubic-bezier(.16,1,.3,1), transform .16s cubic-bezier(.16,1,.3,1)'
      : 'opacity .12s cubic-bezier(.16,1,.3,1), transform .12s cubic-bezier(.16,1,.3,1)'};
```

Rationale: the exit keeps its faster .12s (exits faster than enter — correct
asymmetric pattern), but gets the same strong ease-out curve the enter uses.
Nothing else changes; `transform-origin` is already set from `$align` in both
(correct — these are trigger-anchored).

## Repo conventions to follow

- Token curves live in `src/styles/interactions.css:12-13`
  (`--ease-spring`, `--ease-snap`). If consolidating further, add
  `--ease-out: cubic-bezier(.16,1,.3,1);` there and reference
  `var(--ease-out)` in both files — one curve, one definition.

## Steps

1. `src/components/ThemedSelect.tsx:108-111` — swap the closed-state curve to
   `cubic-bezier(.16,1,.3,1)`.
2. `src/components/Watch/Video/MediaSource.tsx:461-464` — same swap.
3. Optional (same commit): add `--ease-out: cubic-bezier(.16,1,.3,1);` to
   `src/styles/interactions.css:12-13` and use `var(--ease-out)` in both.

## Boundaries

- Do NOT change durations, markup, or the open-state curve.
- Do NOT merge the two components into one — they render different menus; only
  the transition strings are shared.

## Verification

- **Mechanical**: `npx tsc --noEmit -p tsconfig.json` exits 0; `npm run build` succeeds.
- **Feel check**: open and close the theme dropdown and the player's source
  dropdown — the close should feel as crisp as the open, no sluggish start
  (scrub at 0.25× speed if unsure).
