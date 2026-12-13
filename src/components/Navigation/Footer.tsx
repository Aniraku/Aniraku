import { Link } from 'react-router-dom';
import { FaDiscord, FaGithub, FaTelegram } from 'react-icons/fa';
import { BRAND_LOGO } from '../../lib/brand';
import { useTheme } from '../ThemeContext';

const THEMES = ['dark', 'anilist', 'catppuccin'] as const;
type ThemeName = (typeof THEMES)[number];

const THEME_LABELS: Record<ThemeName, string> = {
  dark: 'Dark',
  anilist: 'AniList',
  catppuccin: 'Catppuccin',
};

const Footer = () => {
  const { theme, setTheme } = useTheme();

  return (
    <footer className='siteFooter'>
      <Link to='/' className='footerBrand' aria-label='Aniraku home'>
        <img src={BRAND_LOGO} alt='' width='40' height='40' />
        <span>Aniraku</span>
      </Link>

      <p className='footerDisclaimer'>
        Aniraku does not host, store, or distribute media files. All content is
        linked from third-party providers. Open-source anime catalog and watch
        client.
      </p>

      <nav className='footerNav' aria-label='Footer'>
        <Link to='/about'>About</Link>
        <Link to='/faq'>FAQ</Link>
        <Link to='/privacy'>Privacy</Link>
        <Link to='/cookies'>Cookies</Link>
        <Link to='/terms'>Terms</Link>
        <Link to='/dmca'>DMCA</Link>
        <Link to='/license'>AGPL License</Link>
        <Link to='/community-guidelines'>Community Guidelines</Link>
      </nav>

      <div className='footerMeta'>
        <span>© 2026 Aniraku Contributors · AGPL-3.0 · v2.1.0</span>
        <a href='mailto:sho.islam0311@proton.me'>Contact</a>
        <a
          href='https://discord.com/invite/kFajq9R9Ft'
          target='_blank'
          rel='noopener noreferrer'
        >
          <FaDiscord aria-hidden='true' />
          Discord
        </a>
        <a
          href='https://t.me/aniraku_updates'
          target='_blank'
          rel='noopener noreferrer'
        >
          <FaTelegram aria-hidden='true' />
          Telegram
        </a>
        <a
          href='https://github.com/Aniraku/Aniraku'
          target='_blank'
          rel='noreferrer'
        >
          <FaGithub aria-hidden='true' />
          GitHub
        </a>
        <a
          href='https://github.com/Aniraku/Aniraku/issues'
          target='_blank'
          rel='noreferrer'
        >
          Report an issue
        </a>
        <details className='footerTheme'>
          <summary>Theme</summary>
          <div className='footerThemeOptions'>
            {THEMES.map((name) => (
              <button
                key={name}
                type='button'
                onClick={() => setTheme(name as never)}
                data-current={theme === name}
                aria-pressed={theme === name}
              >
                {THEME_LABELS[name]}
              </button>
            ))}
          </div>
        </details>
      </div>

      <p className='footerAttribution'>
        This product uses TMDB and the TMDB APIs but is not endorsed, certified,
        or otherwise approved by TMDB. Not affiliated with AniList or any
        studio.
      </p>
    </footer>
  );
};

export default Footer;
