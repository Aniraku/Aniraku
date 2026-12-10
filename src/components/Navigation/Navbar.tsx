import { useEffect, useRef, useState } from 'react';
import { Link, NavLink, useLocation, useNavigate } from 'react-router-dom';
import {
  FiBell,
  FiCalendar,
  FiClock,
  FiHeart,
  FiList,
  FiLogIn,
  FiSearch,
  FiSettings,
  FiShuffle,
  FiUser,
  FiUserPlus,
  FiVideo,
} from 'react-icons/fi';
import { FaDiscord, FaTelegram } from 'react-icons/fa';
import Notifications, { useNotifications } from '../Notifications';
import { useAuth } from '../../client/useAuth';
import { useAuth as useSupabaseAuth } from '../../hooks/useAuth';
import { avatarUrl, defaultAvatar } from '../../lib/avatars';
import { BRAND_LOGO } from '../../lib/brand';
import { pickRandomAnime, warmRandomPool } from '../../lib/randomAnime';
import { setUnreadFavicon } from '../../lib/faviconBadge';
import { infoPathFor } from '../../utils/animePaths';
import { showToast } from '../Toaster';

// Public-facing chrome: a brand lockup on the left and one floating nav
// island on the right. The island mirrors the page architecture users
// expect from a modern film/TV service while keeping Aniraku's routes,
// account state and notification drawer intact.

const PRIMARY_LINKS = [
  { to: '/', label: 'Home', end: true },
  { to: '/movies', label: 'Movies' },
  { to: '/series', label: 'Shows' },
];

const LIST_LINK = { to: '/lists', label: 'My List' };

const Navbar = () => {
  const navigate = useNavigate();
  const location = useLocation();
  const [scrolled, setScrolled] = useState(false);
  const [showSettings, setShowSettings] = useState(false);
  const [showNotifications, setShowNotifications] = useState(false);
  const [pickingRandom, setPickingRandom] = useState(false);
  const settingsRef = useRef<HTMLDivElement>(null);

  const { isLoggedIn, userData } = useAuth();
  const supabaseAuth = useSupabaseAuth();
  const supabaseUser = supabaseAuth?.user ?? null;
  const supabaseProfile = supabaseAuth?.profile ?? null;
  const { unreadCount, refresh: refreshUnread } = useNotifications();

  // Mirror unread state onto the browser-tab favicon.
  useEffect(() => {
    setUnreadFavicon(unreadCount > 0);
  }, [unreadCount]);

  const displayName =
    supabaseProfile?.display_name ||
    supabaseProfile?.username ||
    userData?.name ||
    'Aniraku member';
  const displayEmail = supabaseUser?.email || '';
  const avatar =
    (supabaseUser &&
      (supabaseAuth?.uploadedAvatarUrl ||
        avatarUrl(supabaseProfile?.avatar_url) ||
        defaultAvatar(supabaseUser.id).url)) ||
    userData?.avatar?.large ||
    null;
  const signedIn = Boolean(supabaseUser || isLoggedIn);

  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 12);
    onScroll();
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, []);

  const handleRandom = async () => {
    if (pickingRandom) return;
    setPickingRandom(true);
    try {
      const anime = await pickRandomAnime();
      if (!anime) {
        showToast('Could not pick a random title. Try again.', {
          type: 'error',
        });
        return;
      }
      setShowSettings(false);
      navigate(infoPathFor(anime));
    } catch {
      showToast('Could not pick a random title. Try again.', {
        type: 'error',
      });
    } finally {
      setPickingRandom(false);
    }
  };

  useEffect(() => {
    setShowSettings(false);
    setShowNotifications(false);
  }, [location.pathname, location.search]);

  useEffect(() => {
    const onPointerDown = (event: MouseEvent) => {
      if (
        settingsRef.current &&
        !settingsRef.current.contains(event.target as Node)
      ) {
        setShowSettings(false);
      }
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setShowSettings(false);
        setShowNotifications(false);
      }
    };
    document.addEventListener('mousedown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, []);

  useEffect(() => {
    const openNotifications = () => {
      refreshUnread();
      setShowNotifications(true);
    };
    window.addEventListener('global-shortcuts:open-notifications', openNotifications);
    return () =>
      window.removeEventListener(
        'global-shortcuts:open-notifications',
        openNotifications,
      );
  }, [refreshUnread]);

  useEffect(() => {
    const focusSearch = () => navigate('/search');
    window.addEventListener('global-shortcuts:focus-search', focusSearch);
    return () =>
      window.removeEventListener('global-shortcuts:focus-search', focusSearch);
  }, [navigate]);

  return (
    <>
      <header className={`topBar${scrolled ? ' scrolled' : ''}`}>
        <Link to='/' className='brandLockup' aria-label='Aniraku home'>
          <img src={BRAND_LOGO} alt='' width='35' height='35' />
          <span>Aniraku</span>
        </Link>

        <div className='navIsland'>
          <nav className='navPrimary' aria-label='Primary'>
            {PRIMARY_LINKS.map((link) => (
              <NavLink
                key={link.to}
                to={link.to}
                end={link.end}
                className={({ isActive }) =>
                  `navLink${isActive ? ' active' : ''}`
                }
              >
                {link.label}
              </NavLink>
            ))}
            <button
              type='button'
              className='navLink navRandom'
              onClick={() => void handleRandom()}
              onPointerEnter={() => void warmRandomPool().catch(() => {})}
              onFocus={() => void warmRandomPool().catch(() => {})}
              disabled={pickingRandom}
              title='Pick a random anime'
            >
              <FiShuffle
                aria-hidden='true'
                className={pickingRandom ? 'is-spinning' : undefined}
              />
              Random
            </button>
            <NavLink
              to={LIST_LINK.to}
              end
              className={({ isActive }) =>
                `navLink${isActive ? ' active' : ''}`
              }
            >
              {LIST_LINK.label}
            </NavLink>
          </nav>

          <div className='navActions'>
            <button
              type='button'
              className='navIconButton navRandomMobile'
              aria-label='Pick a random anime'
              title='Pick a random anime'
              onClick={() => void handleRandom()}
              onPointerEnter={() => void warmRandomPool().catch(() => {})}
              onFocus={() => void warmRandomPool().catch(() => {})}
              disabled={pickingRandom}
            >
              <FiShuffle
                aria-hidden='true'
                className={pickingRandom ? 'is-spinning' : undefined}
              />
            </button>
            <button
              type='button'
              className='navIconButton'
              aria-label='Search'
              onClick={() => navigate('/search')}
            >
              <FiSearch aria-hidden='true' />
            </button>
            <a
              className='navIconButton navDiscordIcon'
              href='https://discord.com/invite/kFajq9R9Ft'
              target='_blank'
              rel='noopener noreferrer'
              aria-label='Join the Aniraku Discord'
              title='Join the Aniraku Discord'
            >
              <FaDiscord aria-hidden='true' />
            </a>
            <a
              className='navIconButton navTelegramIcon'
              href='https://t.me/aniraku_updates'
              target='_blank'
              rel='noopener noreferrer'
              aria-label='Join Aniraku on Telegram'
              title='Join Aniraku on Telegram'
            >
              <FaTelegram aria-hidden='true' />
            </a>


            <div className='settingsWrap' ref={settingsRef}>
              <button
                type='button'
                className='navIconButton'
                aria-label={
                  unreadCount > 0
                    ? `Settings — ${unreadCount} unread notification${
                        unreadCount === 1 ? '' : 's'
                      }`
                    : 'Settings'
                }
                aria-expanded={showSettings}
                aria-controls='global-settings-menu'
                onClick={() => setShowSettings((open) => !open)}
              >
                <FiSettings aria-hidden='true' />
                {unreadCount > 0 && (
                  <span className='navNotifDot' aria-hidden='true' />
                )}
              </button>

              <div
                id='global-settings-menu'
                className={`settingsMenu${showSettings ? ' show' : ''}`}
                role='menu'
                aria-label='Account and site menu'
              >
                <div className='menuAccount'>
                  {avatar ? (
                    <img
                      src={avatar}
                      alt=''
                      referrerPolicy='no-referrer'
                      className='menuAvatar'
                    />
                  ) : (
                    <span className='menuAvatar' aria-hidden='true'>
                      <FiUser size={16} />
                    </span>
                  )}
                  <div className='menuAccountText'>
                    <strong>{signedIn ? displayName : 'Welcome to Aniraku'}</strong>
                    <span>
                      {signedIn
                        ? displayEmail || 'Signed in'
                        : 'Sign in to sync your list'}
                    </span>
                  </div>
                </div>

                {signedIn ? (
                  <Link to='/profile' className='menuItem' role='menuitem'>
                    <FiUser aria-hidden='true' />
                    Profile
                  </Link>
                ) : (
                  <>
                    <Link
                      to='/login'
                      className='menuItem'
                      role='menuitem'
                    >
                      <FiLogIn aria-hidden='true' />
                      Login
                    </Link>
                    <Link
                      to='/signup'
                      className='menuItem'
                      role='menuitem'
                    >
                      <FiUserPlus aria-hidden='true' />
                      Create account
                    </Link>
                  </>
                )}

                <Link to='/lists' className='menuItem' role='menuitem'>
                  <FiList aria-hidden='true' />
                  My List
                </Link>
                <button
                  type='button'
                  className='menuItem'
                  role='menuitem'
                  onClick={() => void handleRandom()}
                >
                  <FiShuffle aria-hidden='true' />
                  Random anime
                </button>
                <button
                  type='button'
                  className='menuItem'
                  role='menuitem'
                  onClick={() => {
                    setShowSettings(false);
                    refreshUnread();
                    setShowNotifications(true);
                  }}
                >
                  <FiBell aria-hidden='true' />
                  Notifications
                  {unreadCount > 0 && (
                    <span className='menuCount'>
                      {unreadCount > 99 ? '99+' : unreadCount}
                    </span>
                  )}
                </button>
                <a
                  href='https://discord.com/invite/kFajq9R9Ft'
                  className='menuItem menuDiscord'
                  role='menuitem'
                  target='_blank'
                  rel='noopener noreferrer'
                >
                  <FaDiscord aria-hidden='true' />
                  Join our Discord
                </a>
                <a
                  href='https://t.me/aniraku_updates'
                  className='menuItem menuTelegram'
                  role='menuitem'
                  target='_blank'
                  rel='noopener noreferrer'
                >
                  <FaTelegram aria-hidden='true' />
                  Join Aniraku on Telegram
                </a>
                <div className='menuDivider' />
                <Link to='/settings' className='menuItem' role='menuitem'>
                  <FiSettings aria-hidden='true' />
                  Settings
                </Link>
                <Link to='/history' className='menuItem' role='menuitem'>
                  <FiClock aria-hidden='true' />
                  Watch History
                </Link>
                <Link to='/schedule' className='menuItem' role='menuitem'>
                  <FiCalendar aria-hidden='true' />
                  Calendar
                </Link>
                <Link to='/shorts' className='menuItem' role='menuitem'>
                  <FiVideo aria-hidden='true' />
                  Shorts
                </Link>
                <div className='menuDivider' />
                <button
                  type='button'
                  className='menuItem'
                  role='menuitem'
                  onClick={() => {
                    setShowSettings(false);
                    window.dispatchEvent(new Event('aniraku:open-support'));
                  }}
                >
                  <FiHeart aria-hidden='true' />
                  Support Aniraku
                </button>
              </div>
            </div>
          </div>
        </div>
      </header>

      <Notifications
        isOpen={showNotifications}
        onClose={() => setShowNotifications(false)}
      />
    </>
  );
};

export default Navbar;
