// Scroll affordance for rails with hidden scrollbars: fade the edge(s) that
// hold unreachable content. Driven by the data-fade attribute, which the
// useEdgeFade hook (src/hooks/useEdgeFade.ts) keeps in sync with scroll
// position — a rail resting at its origin never fakes a fade.
import { css } from 'styled-components';

export const edgeFadeCss = css`
  &[data-fade='right'] {
    -webkit-mask-image: linear-gradient(to right, #000 0, #000 calc(100% - 28px), transparent 100%);
    mask-image: linear-gradient(to right, #000 0, #000 calc(100% - 28px), transparent 100%);
  }
  &[data-fade='left'] {
    -webkit-mask-image: linear-gradient(to right, transparent 0, #000 28px);
    mask-image: linear-gradient(to right, transparent 0, #000 28px);
  }
  &[data-fade='both'] {
    -webkit-mask-image: linear-gradient(
      to right,
      transparent 0,
      #000 28px,
      #000 calc(100% - 28px),
      transparent 100%
    );
    mask-image: linear-gradient(
      to right,
      transparent 0,
      #000 28px,
      #000 calc(100% - 28px),
      transparent 100%
    );
  }
`;
