import { useEffect } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { FiFilm, FiHome, FiList, FiTv, FiUser } from 'react-icons/fi';
import type { IconType } from 'react-icons';
import './BottomNav.css';

// Mobile primary navigation. The floating dock mirrors the public nav
// architecture on phones while the top island keeps search, notifications
// and settings one tap away.

const FOCUSED_ROUTES = new Set([
  '/login',
  '/signup',
  '/auth/forgot-password',
  '/auth/new-password',
  '/privacy',
  '/terms',
  '/dmca',
  '/license',
  '/cookies',
  '/community-guidelines',
]);

const isHiddenRoute = (path: string): boolean =>
  path === '/watch' || path.startsWith('/watch/') || FOCUSED_ROUTES.has(path);

interface BottomTab {
  key: string;
  label: string;
  icon: IconType;
  to: string;
}

const BottomNav = () => {
  const location = useLocation();
  const navigate = useNavigate();
  const path = location.pathname;
  const hidden = isHiddenRoute(path);

  useEffect(() => {
    document.body.classList.toggle('has-bottom-nav', !hidden);
    return () => {
      document.body.classList.remove('has-bottom-nav');
    };
  }, [hidden]);

  if (hidden) return null;

  const items: BottomTab[] = [
    { key: 'home', label: 'Home', icon: FiHome, to: '/' },
    { key: 'movies', label: 'Movies', icon: FiFilm, to: '/movies' },
    { key: 'shows', label: 'Shows', icon: FiTv, to: '/series' },
    { key: 'list', label: 'My List', icon: FiList, to: '/lists' },
    { key: 'profile', label: 'Profile', icon: FiUser, to: '/profile' },
  ];

  return (
    <nav className='bottomNav' aria-label='Mobile navigation'>
      {items.map(({ key, label, icon: Icon, to }) => {
        const active = Boolean(
          to === '/'
            ? path === '/'
            : path === to || path.startsWith(`${to}/`),
        );
        return (
          <button
            key={key}
            type='button'
            className='bottomNavTab'
            data-active={active}
            onClick={() => navigate(to)}
            aria-label={label}
            aria-current={active ? 'page' : undefined}
          >
            <Icon size={16} aria-hidden='true' />
            <span>{label}</span>
          </button>
        );
      })}
    </nav>
  );
};

export default BottomNav;
