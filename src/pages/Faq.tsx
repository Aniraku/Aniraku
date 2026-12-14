// src/pages/Faq.tsx — Aniraku FAQ (SEO/GEO page).
//
// Why this page exists: AI answer engines (AI Overviews, Perplexity,
// ChatGPT Search, Gemini) quote definitional sentences and Q/A pairs
// almost, and they can only quote what they can fetch. This
// page is the site's canonical Q/A surface:
//   * one H1 + a short intro that restates the entity definition,
//   * each question is its own H2 with an id (anchor = internal link
//     target for the on-page contents list and for future deep links),
//   * every answer opens with the answer itself, so a 1-sentence
//     extraction is already complete and self-contained,
//   * FAQPage JSON-LD mirrors the visible question/answer pairs.
// The wording is grounded in the project's own Privacy / Terms / DMCA
// pages so the schema and the visible copy can never contradict policy.
import styled from 'styled-components';
import { Link } from 'react-router-dom';
import { useSeo, breadcrumbLd } from '../utils/seo';
// Donation methods shared with the navbar-heart SupportPrompt modal.
import { PATREON_URL } from '../lib/support';
// Single source of truth: the build-time prerenderer reads this same file,
// so the visible Q/A pairs and the FAQPage JSON-LD can never drift apart.
import faqs from '../data/faqs.json';

const GITHUB_URL = 'https://github.com/Aniraku/Aniraku';
const GITHUB_ISSUES_URL = 'https://github.com/Aniraku/Aniraku/issues';

interface FaqItem {
  id: string;
  question: string;
  answer: string;
}

const FAQS = faqs as FaqItem[];

const Page = styled.main`
  width: min(100%, 62rem);
  margin: 0 auto;
  padding: clamp(1rem, 3vw, 2.5rem) 0 4rem;
  color: var(--global-text);
`;

const HeaderCard = styled.header`
  padding: clamp(1.4rem, 3vw, 2.4rem);
  border: 1px solid var(--line-soft);
  border-radius: 1.1rem;
  background: var(--surface-1);

  h1 {
    margin: 0 0 0.7rem;
    font-size: clamp(2rem, 4.5vw, 3.4rem);
    letter-spacing: -0.055em;
    line-height: 1;
  }
  p {
    max-width: 68ch;
    margin: 0;
    color: var(--global-text-muted-strong);
    font-size: 14px;
    line-height: 1.7;

    /* Bare anchors otherwise fall back to browser-blue, off every theme. */
    a {
      color: var(--primary-accent);
      font-weight: 600;
      text-decoration: none;
      &:hover {
        text-decoration: underline;
      }
    }
  }

  @media (max-width: 480px) {
    padding: 18px 16px;
  }
`;

const Contents = styled.nav`
  display: flex;
  flex-wrap: wrap;
  gap: 6px 8px;
  margin-top: 16px;

  a {
    padding: 5px 10px;
    border: 1px solid var(--global-border-color);
    border-radius: 9999px;
    background: var(--global-primary-bg);
    color: var(--global-text-muted-strong);
    font-size: 11.5px;
    font-weight: 600;
    text-decoration: none;

    &:hover {
      border-color: var(--primary-accent);
      color: var(--global-text);
    }
  }
`;

const FaqList = styled.div`
  display: flex;
  flex-direction: column;
  gap: 14px;
  margin-top: 18px;
`;

const FaqItemCard = styled.section`
  padding: clamp(1rem, 2.5vw, 1.6rem);
  border: 1px solid var(--line-soft);
  border-radius: 0.9rem;
  background: var(--surface-1);

  h2 {
    margin: 0 0 0.45rem;
    color: var(--global-text);
    font-size: clamp(1rem, 2vw, 1.18rem);
    letter-spacing: -0.02em;
    line-height: 1.35;
    scroll-margin-top: 6rem;
  }
  p {
    margin: 0;
    color: var(--global-text-muted-strong);
    font-size: 14px;
    line-height: 1.75;

    a {
      color: var(--primary-accent);
    }
  }
`;

const Support = styled.footer`
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  margin-top: 18px;
  padding: clamp(1rem, 2.5vw, 1.6rem);
  border: 1px solid var(--line-soft);
  border-radius: 0.9rem;
  background: var(--surface-2);

  p {
    width: 100%;
    margin: 0 0 4px;
    color: var(--global-text-muted-strong);
    font-size: 13.5px;
    line-height: 1.7;
  }
  a {
    display: inline-flex;
    min-height: 38px;
    align-items: center;
    padding: 0 12px;
    border: 1px solid var(--global-border-color);
    border-radius: 8px;
    color: var(--global-text-muted-strong);
    font-size: 12px;
    font-weight: 700;
    text-decoration: none;

    &:hover {
      border-color: var(--primary-accent);
      color: var(--global-text);
    }
  }
`;

const Faq = () => {
  useSeo({
    title: 'Frequently Asked Questions — Aniraku',
    description:
      'Answers to common questions about Aniraku: what it is, whether it is free and safe, English sub and dub support, where the data comes from, devices, privacy and how to report a broken video.',
    canonicalPath: '/faq',
    jsonLd: [
      breadcrumbLd('Frequently Asked Questions', '/faq'),
      {
        '@context': 'https://schema.org',
        '@type': 'FAQPage',
        mainEntity: FAQS.map((item) => ({
          '@type': 'Question',
          name: item.question,
          acceptedAnswer: {
            '@type': 'Answer',
            text: item.answer,
          },
        })),
      },
    ],
  });

  return (
    <Page>
      <HeaderCard>
        <h1>Frequently Asked Questions</h1>
        <p>
          Quick answers about Aniraku — what the site is, how it stays free,
          which languages it streams, where the data comes from and how to
          report a problem. Everything below applies to the whole site; the
          <Link to='/about'> About page</Link> has the longer version.
        </p>
        <Contents aria-label='FAQ contents'>
          {FAQS.map((item) => (
            <a key={item.id} href={`#${item.id}`}>
              {item.question}
            </a>
          ))}
        </Contents>
      </HeaderCard>

      <FaqList>
        {FAQS.map((item) => (
          <FaqItemCard key={item.id} id={item.id}>
            <h2>{item.question}</h2>
            <p>{item.answer}</p>
          </FaqItemCard>
        ))}
      </FaqList>

      <Support>
        <p>
          Still stuck? Product bugs and broken sources are tracked publicly, and
          copyright notices have their own process.
        </p>
        <a href={GITHUB_ISSUES_URL} target='_blank' rel='noreferrer'>
          Report a product issue
        </a>
        <Link to='/dmca'>DMCA &amp; copyright</Link>
        <Link to='/privacy'>Privacy policy</Link>
        <Link to='/terms'>Terms</Link>
        <a href={PATREON_URL} target='_blank' rel='noreferrer'>
          Support Aniraku
        </a>
        <a href={GITHUB_URL} target='_blank' rel='noreferrer'>
          Source code
        </a>
      </Support>
    </Page>
  );
};

export default Faq;
