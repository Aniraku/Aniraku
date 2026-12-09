// Unread-notification dot for the browser tab.
//
// A web page cannot style the tab title itself without rewriting the route's
// SEO title, so draw the dot onto a 64px favicon canvas and append it as the
// last <link rel="icon"> (the browser uses the last one). The original icon
// links are left untouched, so removing the badge restores the normal icon.

const BADGE_ID = 'aniraku-unread-favicon';
const BADGE_COLOR = '#ff5c3d';
const BADGE_RING = '#070908';

let wanted = false;
let badgeHref: string | null = null;
let loading = false;

function ensureBadgeLink(href: string): void {
  let link = document.getElementById(BADGE_ID) as HTMLLinkElement | null;
  if (!link) {
    link = document.createElement('link');
    link.id = BADGE_ID;
    link.rel = 'icon';
    link.type = 'image/png';
    link.setAttribute('sizes', '64x64');
    document.head.appendChild(link);
  }
  if (link.href !== href) link.href = href;
}

function drawBadge(image: HTMLImageElement): string {
  const size = 64;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) return '';
  ctx.clearRect(0, 0, size, size);
  ctx.drawImage(image, 0, 0, size, size);

  // Accent dot with a dark ring so it reads on light and dark tab bars.
  ctx.beginPath();
  ctx.arc(size - 13, 13, 10, 0, Math.PI * 2);
  ctx.fillStyle = BADGE_COLOR;
  ctx.fill();
  ctx.lineWidth = 3;
  ctx.strokeStyle = BADGE_RING;
  ctx.stroke();

  return canvas.toDataURL('image/png');
}

/** Toggle the tab badge. Safe to call on every unread-count change. */
export function setUnreadFavicon(unread: boolean): void {
  if (typeof document === 'undefined') return;
  wanted = unread;

  if (!unread) {
    document.getElementById(BADGE_ID)?.remove();
    return;
  }

  if (badgeHref) {
    ensureBadgeLink(badgeHref);
    return;
  }
  if (loading) return;
  loading = true;

  const image = new Image();
  image.decoding = 'async';
  image.onload = () => {
    loading = false;
    if (!wanted) return;
    badgeHref = drawBadge(image);
    if (badgeHref) ensureBadgeLink(badgeHref);
  };
  image.onerror = () => {
    loading = false;
  };
  image.src = '/favicon.svg';
}
