// Cookie policy content.
import { Link } from 'react-router-dom';
import { useSeo, breadcrumbLd } from '../utils/seo';
import LegalPage from '../components/LegalPage';

const sections = [
  { id: 'summary', label: 'At a glance' },
  { id: 'cookie', label: 'The cookie we set' },
  { id: 'storage', label: 'Browser storage' },
  { id: 'third-party', label: 'Third-party services' },
  { id: 'no-tracking', label: 'No ads, no tracking' },
  { id: 'choices', label: 'Your choices' },
  { id: 'contact', label: 'Contact & changes' },
];

const Cookies = () => {
  useSeo({
    title: 'Cookie Policy | Aniraku',
    description:
      'What Aniraku stores in your browser: one cookie for player preferences, local storage for your library and settings, no advertising or tracking cookies, and how to clear it.',
    canonicalPath: '/cookies',
    jsonLd: breadcrumbLd('Cookie Policy', '/cookies'),
  });

  return (
    <LegalPage
      title='Cookie Policy'
      eyebrow='Cookies & browser storage'
      revision='December 13, 2026'
      intro='This page lists what Aniraku itself stores in your browser, why it is there, and how long it stays. In short: Aniraku sets a single cookie, it only remembers your player settings, and nothing on the site advertises to you or follows you around the web.'
      sections={sections}
    >
      <h2 id='summary'>1. At a glance</h2>
      <ul>
        <li>
          <strong>One cookie, and it is necessary.</strong> Aniraku’s own code
          sets a single cookie. It remembers player settings such as volume and
          playback speed.
        </li>
        <li>
          <strong>The rest is browser storage, not cookies.</strong> Bookmarks,
          watch history, episode progress, ratings and preferences are kept in
          your browser’s local storage. They stay on your device unless you sign
          in and sync.
        </li>
        <li>
          <strong>No ads and no tracking.</strong> Aniraku does not use
          advertising cookies, analytics cookies, cross-site trackers or
          fingerprinting.
        </li>
        <li>
          <strong>So there is no consent banner.</strong> Everything Aniraku
          itself stores is needed for a feature you are using. There is nothing
          optional to opt out of.
        </li>
        <li>
          <strong>One part of the page comes from a third party:</strong> the
          comments section. It is described in section 4 and can be switched off
          in Settings.
        </li>
      </ul>

      <h2 id='cookie'>2. The cookie Aniraku sets</h2>
      <ul>
        <li>
          <strong>Name:</strong> <code>aniraku-player-preferences-v1</code>
        </li>
        <li>
          <strong>Purpose:</strong> remembers how you like the player — volume,
          mute, playback speed, quality mode and chosen quality — so they are
          the same next time.
        </li>
        <li>
          <strong>Contents:</strong> those settings and nothing else. It holds
          no identifier that can tell who you are.
        </li>
        <li>
          <strong>Lifetime:</strong> one year, refreshed whenever the player
          saves your settings.
        </li>
        <li>
          <strong>Type:</strong> strictly necessary. The player cannot remember
          your settings without it or without the equivalent entry in local
          storage.
        </li>
      </ul>
      <p>
        It is set only once you use the player. Browsing, searching and reading
        about a title set no cookie at all.
      </p>

      <h2 id='storage'>3. Browser storage</h2>
      <p>
        Local storage, session storage and the browser’s cache hold more than
        any cookie could, and are never sent with requests the way cookies are.
        Aniraku uses them for:
      </p>
      <ul>
        <li>
          <strong>Keeping you signed in:</strong> your account session is held
          in local storage when you sign in.
        </li>
        <li>
          <strong>Your library:</strong> bookmarks, watch history, episode
          progress and episode ratings. While you are not signed in these exist
          only on this device.
        </li>
        <li>
          <strong>Your preferences:</strong> theme, language, subtitles, the
          adult-content setting, interface layout and the default server.
        </li>
        <li>
          <strong>Speed:</strong> cached responses, title artwork and the site’s
          own files. A service worker keeps the app shell so the site opens
          quickly; that copy is replaced on every new release.
        </li>
        <li>
          <strong>Housekeeping:</strong> which notices you have already
          dismissed, and the one-time flags that keep the app from reloading
          twice after an update.
        </li>
      </ul>
      <p>
        None of this is shared with advertisers, because there are none.
        Clearing site data removes all of it at once.
      </p>

      <h2 id='third-party'>4. Third-party services</h2>
      <p>
        Aniraku does not set third-party cookies itself. The services below are
        contacted by your browser or device, and each applies its own privacy
        policy:
      </p>
      <ul>
        <li>
          <strong>Comments.</strong> The comment section on title and episode
          pages is an embedded widget loaded from{' '}
          <code>theanimecommunity.com</code>. It runs in its own frame and may
          keep its own cookies or similar storage for its own service, such as a
          sign-in to that service. To stop it loading at all, set{' '}
          <strong>Comments</strong> to <strong>Disabled</strong> in Settings.
        </li>
        <li>
          <strong>Accounts and sync.</strong> Sign-in and account data are
          handled by Supabase.
        </li>
        <li>
          <strong>Anime information.</strong> Titles, artwork and airing dates
          come from AniList. Your browser asks AniList directly, so AniList
          receives the request and your IP address.
        </li>
        <li>
          <strong>Video.</strong> Episodes are served by third-party providers.
          When you press play, your device connects to their servers under their
          terms.
        </li>
        <li>
          <strong>Fonts.</strong> Font files are downloaded from Google’s font
          service.
        </li>
        <li>
          <strong>Hosting.</strong> The hosting provider that serves the site
          processes each request, including your IP address, as part of
          delivering it.
        </li>
      </ul>

      <h2 id='no-tracking'>5. No ads, no tracking</h2>
      <p>
        As of this revision, the site’s own code loads no advertising scripts,
        no analytics scripts and no trackers. Aniraku does not sell data, build
        advertising profiles, or read what you do on other sites. Watch history
        is used to show your own progress and nothing more.
      </p>
      <p>
        If that ever changes, this page will be updated first, and where the law
        requires it your consent will be asked before anything that is not
        necessary is loaded.
      </p>

      <h2 id='choices'>6. Your choices</h2>
      <p>
        Your browser can show, block and delete cookies and site data for{' '}
        <code>aniraku.tech</code> at any time, and private or incognito windows
        keep none of it after they close. Aniraku does not detect or work around
        those settings, so a consequence to know about:
      </p>
      <ul>
        <li>
          Blocking storage or cookies means the player forgets your settings
          between videos.
        </li>
        <li>Deleting site data signs you out and resets your preferences.</li>
        <li>
          Deleting site data also erases a library kept only on that device.
          Sign in first to keep it.
        </li>
        <li>
          Setting <strong>Comments</strong> to <strong>Disabled</strong> in
          Settings stops the comments widget from loading.
        </li>
      </ul>

      <h2 id='contact'>7. Contact and changes</h2>
      <p>
        Questions about this page can go to{' '}
        <a href='mailto:sho.islam0311@proton.me'>sho.islam0311@proton.me</a>.
        The wider picture, including account data and retention, is in the{' '}
        <Link to='/privacy'>Privacy Policy</Link>.
      </p>
      <p>
        We may revise this policy when the product, the services it embeds, or
        the law changes. The revision date at the top of this page indicates
        which version you are reading.
      </p>
    </LegalPage>
  );
};

export default Cookies;
