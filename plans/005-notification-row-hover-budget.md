# 005 — Notification row hover: springy 350ms transform → quiet 150ms color change

- **Status**: DONE
- **Commit**: f8a9dee
- **Severity**: MEDIUM
- **Category**: Purpose & frequency + Easing & duration
- **Estimated scope**: 1 file, 2 declarations

## Problem

Notification rows are a list users sweep across (tens of hovers/day). Hovering
one animates a 350ms springy scale transform and a 350ms box-shadow — over the
300ms UI budget on a high-frequency surface, with shadow (paint) animating too.
The existing color/border change already signals the hover; the lift is noise.

Location (current code):

```css
/* src/components/notifications.css:31 — current */
.notifRow{...transition:border-color .15s ease,background-color .15s ease,transform .35s cubic-bezier(.34,1.56,.64,1),box-shadow .35s ease}
.notifRow:hover{border-color:var(--primary-accent);box-shadow:0 4px 14px rgb(0 0 0 / 25%)}
.notifRow:active{transform:scale(.985)}
```

## Target

```css
.notifRow{...transition:border-color .15s ease,background-color .15s ease}
.notifRow:hover{border-color:var(--primary-accent);background-color:var(--global-div)}
.notifRow:active{transform:scale(.985)}
```

- Drop `transform` and `box-shadow` from the transition and the hover rule.
- The hover keeps a visible state change (border + background tint).
- `:active` press feedback stays untouched (global layer idiom).

## Repo conventions to follow

- Reduced-list-hover treatment precedent: the `remove-animations` pass left the
  card grid's color-only hovers in place; list rows should match that restraint.
- The 350ms spring value `cubic-bezier(.34,1.56,.64,1)` duplicates the
  `--ease-spring` token (`src/styles/interactions.css:12`) — do not re-reference
  it here since the transform it served is being removed.

## Steps

1. `src/components/notifications.css:31` — replace the transition list with the
   two-property target; remove `transform .35s` and `box-shadow .35s`.
2. Same line's `:hover` rule — remove the `box-shadow` declaration, add
   `background-color:var(--global-div)`.

## Boundaries

- Do NOT touch the unread-row styling (`[data-read="false"]`), the mark-all
  button, or the bell sway (documented empty-state delight).
- Do NOT change `:active`.

## Verification

- **Mechanical**: `npm run build` succeeds (plain CSS — no typecheck impact).
- **Feel check**: open the notifications drawer, sweep the cursor down the list —
  rows highlight instantly with no bounce; unread rows still visibly distinct.
