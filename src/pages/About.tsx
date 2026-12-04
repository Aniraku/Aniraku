import { useState } from 'react';
import { FaCheckCircle, FaCopy } from 'react-icons/fa';
import {
  BINANCE_PAY_LABEL,
  BINANCE_PAY_UID,
  BINANCE_PAY_USERNAME,
  BINANCE_QR_SRC,
  PATREON_URL,
} from '../lib/support';
import { useSeo, breadcrumbLd } from '../utils/seo';

const FEATURES = [
  {
    title: 'A deep catalog',
    body: 'Old classics and current seasons sit on the same shelf, powered by AniList metadata.',
  },
  {
    title: 'Sub and dub',
    body: 'Choose the audio track and subtitle language that fit the way you watch.',
  },
  {
    title: 'Built for the couch',
    body: 'A cinematic desktop layout and a thumb-friendly phone layout, from the same source.',
  },
  {
    title: 'Your list follows you',
    body: 'Sign in only when you want to sync bookmarks, history and ratings across devices.',
  },
  {
    title: 'No account required',
    body: 'Browse, search and watch as a guest. An account is optional, not a toll gate.',
  },
  {
    title: 'Open source',
    body: 'The client is public on GitHub under AGPL-3.0. Read it, run it, improve it.',
  },
];

function DonateBlock() {
  const [copied, setCopied] = useState(false);
  const [qrOk, setQrOk] = useState(true);
  const copy = async () => {
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(BINANCE_PAY_UID);
      }
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      setCopied(false);
    }
  };

  return (
    <div className='supportPanel'>
      <div className='supportQr'>
        {qrOk ? (
          <img
            src={BINANCE_QR_SRC}
            alt='Binance Pay QR code'
            loading='lazy'
            decoding='async'
            onError={() => setQrOk(false)}
          />
        ) : null}
      </div>
      <div className='supportCopy'>
        <p className='supportMethod'>
          {BINANCE_PAY_LABEL} · {BINANCE_PAY_USERNAME}
        </p>
        <div className='supportUid'>
          <code>UID {BINANCE_PAY_UID}</code>
          <button type='button' onClick={() => void copy()}>
            <FaCopy aria-hidden='true' />
            {copied ? 'Copied' : 'Copy UID'}
          </button>
        </div>
        <p>
          Scan the QR in Binance Pay, or support on{' '}
          <a href={PATREON_URL} target='_blank' rel='noreferrer'>
            Patreon
          </a>
          .
        </p>
        <p>
          Want a title added?{' '}
          <a href='mailto:sho.islam0311@proton.me'>Send a request</a>.
        </p>
      </div>
    </div>
  );
}

const About = () => {
  useSeo({
    title: 'About Aniraku — Open-Source Anime Streaming',
    description:
      'What Aniraku is, how it works, and the open-source project behind it. A free anime streaming client powered by AniList metadata.',
    canonicalPath: '/about',
    jsonLd: breadcrumbLd('About', '/about'),
  });

  return (
    <div className='pageShell editorialPage'>
      <header className='pageIntro editorialIntro'>
        <p className='pageKicker'>About Aniraku</p>
        <h1 className='pageTitle'>A quieter place to watch anime.</h1>
        <p className='pageLede'>
          Aniraku is a free, open-source client for finding and watching anime.
          It is built around the catalog, not the clutter: one clear shelf, a
          player that stays out of the way, and an account you only need when
          you want one.
        </p>
      </header>

      <div className='editorialSplit'>
        <section className='editorialCard'>
          <h2>What this is</h2>
          <p>
            Aniraku is an anime streaming site where you can watch in HD with
            English subtitles or dubbing, and download titles without creating
            an account. Titles, artwork, scores and airing data come from
            AniList; playback comes from third-party sources.
          </p>
          <h2>Is it safe?</h2>
          <p>
            No payment details, no identity documents and no advertising. The
            player runs embeds with popup blocking, and guest activity stays in
            your browser. If something looks wrong, report it through the issue
            tracker or the contact address on the DMCA page.
          </p>
          <h2>Why it exists</h2>
          <p>
            The project started as a cleaner way to browse and watch anime.
            Everything you see is the public client — the interface, the
            catalog, and the open-source code behind it.
          </p>
        </section>

        <aside className='editorialCard supportCard'>
          <p className='pageKicker'>Support the project</p>
          <h2>Keep the lights on</h2>
          <p>
            Hosting, streaming and sync run on paid infrastructure. If you want
            Aniraku to stay online, a small contribution goes directly to the
            monthly bill.
          </p>
          <DonateBlock />
        </aside>
      </div>

      <section className='editorialCard featureSection'>
        <h2>What you get</h2>
        <div className='featureGrid'>
          {FEATURES.map((feature) => (
            <div className='featureRow' key={feature.title}>
              <FaCheckCircle aria-hidden='true' />
              <div>
                <strong>{feature.title}</strong>
                <p>{feature.body}</p>
              </div>
            </div>
          ))}
        </div>
      </section>
    </div>
  );
};

export default About;
