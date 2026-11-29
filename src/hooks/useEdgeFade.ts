// Edge-fade scroll affordance for horizontal rails whose scrollbars are
// hidden (scrollbar-width: none): the clipped edges otherwise read as broken
// layout. Pairs with the edgeFadeCss fragment — the consumer renders
// data-fade onto the rail element and the fragment fades only the side(s)
// holding unreachable content.
//
// Measured on resize (ResizeObserver) AND scroll, so a rail resting at its
// scroll origin never fakes a left fade.
import { useEffect, useState, type RefObject } from 'react';

export type EdgeFade = 'left' | 'right' | 'both' | 'none';

export function fadeOf(el: HTMLElement | null): EdgeFade {
  if (!el || el.scrollWidth - el.clientWidth <= 1) return 'none';
  const atStart = el.scrollLeft < 1;
  const atEnd = el.scrollLeft + el.clientWidth >= el.scrollWidth - 1;
  if (atStart && atEnd) return 'none';
  if (atStart) return 'right';
  if (atEnd) return 'left';
  return 'both';
}

export function useEdgeFade(ref: RefObject<HTMLElement | null>): EdgeFade {
  const [fade, setFade] = useState<EdgeFade>('none');

  useEffect(() => {
    const el = ref.current;
    if (!el) return undefined;
    const measure = () => setFade(fadeOf(el));
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    el.addEventListener('scroll', measure, { passive: true });
    measure();
    return () => {
      ro.disconnect();
      el.removeEventListener('scroll', measure);
    };
  }, [ref]);

  return fade;
}
