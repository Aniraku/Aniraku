# 003 — Gate every ungated hover transform behind hover-capable pointers

- **Status**: DONE
- **Commit**: f8a9dee
- **Severity**: HIGH
- **Category**: Accessibility (touch fires phantom hovers)
- **Estimated scope**: 4 files, 4 rules

## Problem

The interaction layer gates its hovers, but four hover rules with `transform`
still fire on touch: a tap applies `:hover` and it sticks until the user taps
elsewhere. One of these was introduced by the recent section-link change
(translateX), the rest pre-date it.

Locations (current code):

```css
/* src/components/Home/EpisodeCard.tsx:184-188 and src/components/Home/MiniSchedule.tsx:41-45 — identical */
  &:hover {
    transform: translateX(0.25rem);
    color: var(--primary-accent);
  }
```

```css
/* src/styles/globals.css:2347-2349 — poster image zoom */
.cardImgContainer:hover .cardImg {
  transform: scale(1.06);
}
```

```css
/* src/styles/globals.css:1127-1130 — footer social icons */
.socialLinksContainer a:hover {
  color: var(--global-button-text);
  transform: scale(1.15);
}
```

```css
/* src/components/global-chrome.css:124-128 — footer share button */
.shareButton:hover {
  color: var(--global-button-text);
  text-decoration: underline;
  transform: scale(1.15);
}
```

## Target

Wrap each `:hover` rule in the capability query (keep any non-motion properties
inside too — color changes are harmless on touch but belong behind the same gate
for consistency):

```css
@media (hover: hover) and (pointer: fine) {
  &:hover {
    transform: translateX(0.25rem);
    color: var(--primary-accent);
  }
}
```

(Touch users keep press feedback via the global `:active` layer in
`src/styles/interactions.css` — no per-rule `:active` needed.)

## Repo conventions to follow

- Existing gated example: `src/components/Home/HomeCarousel.tsx:232-238` —
  `@media (hover: hover) and (pointer: fine) { &:hover { … } }`

## Steps

1. `src/components/Home/EpisodeCard.tsx:184-188` — wrap the `&:hover` block.
2. `src/components/Home/MiniSchedule.tsx:41-45` — wrap the identical block.
3. `src/styles/globals.css:2347-2349` — wrap `.cardImgContainer:hover .cardImg`.
4. `src/styles/globals.css:1127-1130` — wrap `.socialLinksContainer a:hover`.
5. `src/components/global-chrome.css:124-128` — wrap `.shareButton:hover`.

## Boundaries

- Do NOT gate `:active` rules — press feedback must work on touch.
- Do NOT change the transform values or timing.
- Do NOT reformat surrounding rules.

## Verification

- **Mechanical**: `npx tsc --noEmit -p tsconfig.json` exits 0 (TSX files changed);
  `npm run build` succeeds.
- **Feel check**: device emulation with a coarse pointer — tap a section link,
  poster card, social icon, share button: none of them stay transformed after
  the tap. With a mouse: all four hovers still animate.
