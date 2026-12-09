# Animation improvement plans

Produced by the improve-animations audit of commit `f8a9dee` (2026-11-19). Executed 2026-11-19; all five applied + the deferred items + the structural refactors.
Plans are self-contained; execute with any agent, in this order.

| # | Plan | Severity | Category | Status |
| --- | --- | --- | --- | --- |
| 001 | Skeleton reduced-motion + stop scale-pulsing card containers | HIGH | Accessibility / Purpose | DONE |
| 002 | Explicit transition properties on hot surfaces (body, cards, Info drag list) | HIGH | Performance | DONE |
| 003 | Gate ungated hover transforms (section links, poster zoom, social icons, share) | HIGH | Accessibility / Touch | DONE |
| 004 | Select dropdown exits: ease-in → ease-out (+ curve consolidation) | MEDIUM | Easing / Cohesion | DONE |
| 005 | Notification row hover: 350ms spring lift → 150ms color change | MEDIUM | Purpose / Easing | DONE |

## Recommended execution order

1 → 2 → 3 (independent, each mechanical) → 4 → 5.

## Dependencies

None between plans; all touch disjoint files except 002 and 003 (disjoint
rules within globals.css — no conflicts).

## Deferred findings (not planned yet)

- Info.tsx DragListItem 0.5s ease-in-out over budget (fold into 002 when
  executed).
- Keyframe entrances on AnnouncementModal/SupportPrompt lack reduced-motion
  gates (add the standard gate when either component is next touched).
- Stagger for Schedule/Info group entrances (LOW; needs a design decision).
- Home/Search hard-swap entrances (LOW; additive, needs taste sign-off).
