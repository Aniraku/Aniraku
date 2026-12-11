import { useState, useEffect, useCallback, useMemo } from 'react';
import styled from 'styled-components';
import { FaBullhorn } from 'react-icons/fa';
import {
  fetchTrendingAnime,
  fetchPopularAnime,
  fetchTopAnime,
  fetchTopAiringAnime,
  fetchUpcomingSeasons,
  fetchRecentEpisodes,
  fetchAdvancedSearch,
  getCurrentSeason,
  getNextSeason,
  year,
  type Anime,
  type Paging,
} from '../index';
import { HomeCarousel } from '../components/Home/HomeCarousel';
import CardGrid, { StyledCardGrid } from '../components/Cards/CardGrid';
import {
  SkeletonSlide,
  SkeletonCard,
} from '../components/Skeletons/Skeletons';
import { EpisodeCard } from '../components/Home/EpisodeCard';
import { BrowseStrip } from '../components/Home/BrowseStrip';
import { HomeTabs } from '../components/Home/HomeTabs';
import { SidePanel } from '../components/Home/SidePanels';

import { useSeo } from '../utils/seo';
// NSFW gate: every browse row and the hero carousel run through filterAdult
// (Hentai-genre rule, default OFF → hidden). Sync payloads stay unfiltered.
import { filterAdult, useNsfw } from '../hooks/useNsfw';

//   sr-only h1 → simpleLayout [hero, genre rail, continue watching,
//   contentSidebarLayout [mainContent: tabs block (banner + tabs + grid),
//   sidelist row (JUST FINISHED / TOP MOVIES); side: TOP AIRING, ad slot,
//   UPCOMING (megaphone)]]

const SimpleLayout = styled.div`
  display: flex;
  flex-direction: column;
  gap: var(--section-gap);
  width: 100%;
  margin: 0 auto;

  @media (max-width: 500px) {
    gap: 2rem;
  }
`;

// Uses class `vh` (visually-hidden h1); can't edit shared CSS.
const VisuallyHidden = styled.h1`
  position: absolute;
  width: 1px;
  height: 1px;
  padding: 0;
  margin: -1px;
  overflow: hidden;
  clip: rect(0, 0, 0, 0);
  white-space: nowrap;
  border: 0;
`;

const TabsRoot = styled.div`
  display: flex;
  flex-direction: column;
  gap: 1.25rem;
`;

/* Title and sort tabs read as one control group. Phones stack them; from
   tablet up the tabs sit on the title's line and the pager takes the far
   edge, mirroring where "View all" sits on the rails above. */
const TabsHeader = styled.div`
  display: flex;
  flex-direction: column;
  gap: 0.15rem;

  @media (min-width: 768px) {
    flex-flow: row wrap;
    gap: 0.5rem 2rem;
    align-items: center;

    > div {
      flex: 1 1 18rem;
    }
  }
`;

const GridSection = styled.section`
  padding: 0;
  border-radius: var(--radius-md);
`;

/* Full-width single-column rail stack — no side rail, every section gets
   the page's whole width (cinema rails). */
const ContentSidebarLayout = styled.div`
  display: flex;
  flex-direction: column;
  gap: var(--section-gap);
  width: 100%;

  @media (max-width: 500px) {
    gap: 2rem;
  }
`;

const MainContent = styled.div`
  display: flex;
  flex: 1;
  flex-direction: column;
  gap: 1.5rem;
  min-width: 0;
`;

/* Just Finished / Top Movies: full-width stacked rails. */
const SideListRow = styled.div`
  display: flex;
  flex-direction: column;
  gap: var(--section-gap);
  width: 100%;
  /* Skip off-screen rail layout/paint on low-power phones. */
  content-visibility: auto;
  contain-intrinsic-size: auto 680px;
`;

/* Top Airing / Upcoming / Schedule: full-width stacked rails. */
const Side = styled.aside`
  display: flex;
  flex-direction: column;
  gap: var(--section-gap);
  width: 100%;
  min-width: 0;
  content-visibility: auto;
  contain-intrinsic-size: auto 720px;
`;

const MegaPhone = styled(FaBullhorn)`
  font-size: 1.2rem;
  transform: rotate(-25deg);
`;

// NEWEST tab = latest episodes (AniList airingSchedules, deduped by anime),
// Matching what the app shows; falls back to trending on failure.
const TAB_FETCHERS: Record<
  string,
  (page: number, perPage: number) => Promise<Paging>
> = {
  newest: async (page, perPage) => {
    try {
      return await fetchRecentEpisodes(page, perPage);
    } catch (e) {
      console.error('Newest failed, falling back to trending:', e);
      return fetchTrendingAnime(page, perPage);
    }
  },
  popular: (page, perPage) => fetchPopularAnime(page, perPage),
  topRated: (page, perPage) => fetchTopAnime(page, perPage),
};

const TAB_KEYS = ['newest', 'popular', 'topRated'];
const TAB_TTL = 900000; // live tab cache window: 15 minutes

// Below-fold rails + background loops never block first paint: idle
// first, 2.5s fallback (devices without rIC), cancelled on unmount.
// Mount fan-out drops from ~8 request chains to hero + tab grid.
function deferNonCritical(work: () => void): () => void {
  if (typeof window === 'undefined') return () => {};
  const ric = (
    window as unknown as {
      requestIdleCallback?: (
        cb: () => void,
        opts?: { timeout: number },
      ) => number;
    }
  ).requestIdleCallback;
  if (ric) {
    const id = ric(work, { timeout: 2500 });
    return () => {
      try {
        (
          window as unknown as {
            clearIdleCallback?: (id: number) => void;
          }
        ).clearIdleCallback?.(id);
      } catch {
        // scheduler unavailable — nothing to cancel
      }
    };
  }
  const id = window.setTimeout(work, 600);
  return () => window.clearTimeout(id);
}

const Home = () => {
  const perPage = window.innerWidth > 1604 ? 18 : 12;

  // JUST FINISHED season/year (shared by the panel query + its listPath so
  // the "view all" page shows the same just-finished season — not every
  // old FINISHED title).
  const justFinishedSeason = useMemo(() => {
    const SEASONS = ['WINTER', 'SPRING', 'SUMMER', 'FALL'];
    const cur = getCurrentSeason().toUpperCase();
    const curIdx = SEASONS.indexOf(cur);
    const prevSeason = curIdx <= 0 ? 'FALL' : SEASONS[curIdx - 1];
    const prevYear =
      prevSeason === 'FALL' && cur === 'WINTER'
        ? Number(year) - 1
        : Number(year);
    return { season: prevSeason, year: String(prevYear) };
  }, []);
  const justFinishedPath =
    `/search?status=FINISHED&sort=END_DATE_DESC`;

  // UPCOMING season/year (same treatment — the panel queries next season,
  // so its listPath must too instead of every NOT_YET_RELEASED title).
  const upcomingSeason = useMemo(() => {
    const season = getNextSeason().toUpperCase();
    const y =
      Number(year) +
      (season === 'WINTER' && getCurrentSeason().toUpperCase() === 'FALL'
        ? 1
        : 0);
    return { season, year: String(y) };
  }, []);
  const upcomingPath =
    `/search?season=${upcomingSeason.season}` +
    `&startDate_like=${upcomingSeason.year}%25` +
    `&status=NOT_YET_RELEASED&sort=START_DATE`;

  // NSFW: rows are filtered at render derivation.
  const { nsfwEnabled } = useNsfw();

  const [activeTab, setActiveTab] = useState<string>(() => {
    try {
      const saved = localStorage.getItem('home tab');
      if (saved) {
        const { tab, timestamp } = JSON.parse(saved);
        if (
          TAB_KEYS.includes(tab) &&
          Date.now() - timestamp < TAB_TTL
        ) {
          return tab;
        }
      }
    } catch {
      /* ignore corrupt entry */
    }
    return 'newest';
  });
  const [page, setPage] = useState(1);
  const [hasNextPage, setHasNextPage] = useState(false);

  // Tabbed grid.
  const [tabAnime, setTabAnime] = useState<Anime[]>([]);
  const [tabLoading, setTabLoading] = useState(true);
  const [tabError, setTabError] = useState(false);

  const [topAiring, setTopAiring] = useState<Anime[]>([]);
  const [topAiringLoading, setTopAiringLoading] = useState(true);
  const [topAiringError, setTopAiringError] = useState(false);
  const [upcoming, setUpcoming] = useState<Anime[]>([]);
  const [upcomingLoading, setUpcomingLoading] = useState(true);
  const [upcomingError, setUpcomingError] = useState(false);
  const [topMovies, setTopMovies] = useState<Anime[]>([]);
  const [topMoviesLoading, setTopMoviesLoading] = useState(true);
  const [topMoviesError, setTopMoviesError] = useState(false);
  const [justFinished, setJustFinished] = useState<Anime[]>([]);
  const [finishedLoading, setFinishedLoading] = useState(true);
  const [finishedError, setFinishedError] = useState(false);

  // Hero / TOP AIRING share one query (page 1, 12 per page).
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const data = await fetchTopAiringAnime(1, 12);
        if (!cancelled) setTopAiring(data.results);
      } catch {
        if (!cancelled) setTopAiringError(true);
      } finally {
        if (!cancelled) setTopAiringLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  // UPCOMING (below the fold — deferred).
  useEffect(() => {
    let cancelled = false;
    const cancelDeferred = deferNonCritical(() => {
      (async () => {
        try {
          const data = await fetchUpcomingSeasons(1, 12);
          if (!cancelled) setUpcoming(data.results);
        } catch {
          if (!cancelled) setUpcomingError(true);
        } finally {
          if (!cancelled) setUpcomingLoading(false);
        }
      })();
    });
    return () => {
      cancelled = true;
      cancelDeferred();
    };
  }, []);

  // TOP MOVIES (below the fold — deferred; format=MOVIE, sort=SCORE_DESC).
  useEffect(() => {
    let cancelled = false;
    const cancelDeferred = deferNonCritical(() => {
      (async () => {
        try {
          const data = await fetchAdvancedSearch('', 1, 12, {
            format: 'MOVIE',
            sort: ['SCORE_DESC'],
          });
          if (!cancelled) setTopMovies(data.results);
        } catch {
          if (!cancelled) setTopMoviesError(true);
        } finally {
          if (!cancelled) setTopMoviesLoading(false);
        }
      })();
    });
    return () => {
      cancelled = true;
      cancelDeferred();
    };
  }, []);

  // JUST FINISHED (below the fold — deferred) — the titles that ENDED most
  // recently (AniList END_DATE_DESC across all FINISHED shows), so the
  // panel reflects "just finished" literally instead of a popular show from
  // a season that may have ended months ago. ListPath shares the same sort
  // so "view all" matches the panel.
  useEffect(() => {
    let cancelled = false;
    const cancelDeferred = deferNonCritical(() => {
      (async () => {
        try {
          const data = await fetchAdvancedSearch('', 1, 12, {
            status: 'FINISHED',
            sort: ['END_DATE_DESC'],
          });
          if (!cancelled) setJustFinished(data.results);
        } catch {
          if (!cancelled) setFinishedError(true);
        } finally {
          if (!cancelled) setFinishedLoading(false);
        }
      })();
    });
    return () => {
      cancelled = true;
      cancelDeferred();
    };
  }, [justFinishedSeason]);

  // Tabbed grid — refetch on tab/page change.
  useEffect(() => {
    let cancelled = false;
    setTabLoading(true);
    setTabError(false);
    (async () => {
      try {
        const data = await TAB_FETCHERS[activeTab](page, perPage);
        if (cancelled) return;
        setTabAnime(data.results);
        setHasNextPage(data.hasNextPage);
      } catch {
        if (!cancelled) {
          setTabAnime([]);
          setTabError(true);
        }
      } finally {
        if (!cancelled) setTabLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [activeTab, page, perPage]);

  useSeo({
    title: 'Aniraku — Free Anime Streaming | Watch Sub & Dub Online',
    description:
      'Watch anime online for free on Aniraku. Stream the latest anime episodes in HD with subtitles and dubs. Browse top airing, most popular, and trending anime series and movies.',
    canonicalPath: '/',
    jsonLd: {
      '@context': 'https://schema.org',
      '@type': 'WebPage',
      name: 'Aniraku — Free Anime Streaming | Watch Sub & Dub Online',
      url: 'https://www.aniraku.tech/',
      inLanguage: 'en-US',
      isPartOf: {
        '@type': 'WebSite',
        name: 'Aniraku',
        url: 'https://www.aniraku.tech',
      },
    },
  });

  // Toast texts → console (no toast system locally; reported).
  useEffect(() => {
    if (topAiringError)
      console.error('Failed to load top airing anime', 'Please try again later.');
  }, [topAiringError]);
  useEffect(() => {
    if (upcomingError)
      console.error('Failed to load upcoming anime', 'Please try again later.');
  }, [upcomingError]);
  useEffect(() => {
    if (topMoviesError)
      console.error('Failed to load top movies', 'Please try again later.');
  }, [topMoviesError]);
  useEffect(() => {
    if (finishedError)
      console.error(
        'Failed to load just-finished anime',
        'Please try again later.',
      );
  }, [finishedError]);
  useEffect(() => {
    if (tabError)
      console.error('Failed to load anime list', 'Please try again later.');
  }, [tabError]);

  useEffect(() => {
    localStorage.setItem(
      'home tab',
      JSON.stringify({ tab: activeTab, timestamp: Date.now() }),
    );
  }, [activeTab]);

  const handleTabChange = useCallback((tab: string) => {
    setActiveTab(tab);
    setPage(1);
  }, []);

  // A failed request must not masquerade as "still loading": there is no
  // retry surface behind an endless skeleton. SidePanel hides empty rails;
  // the hero keeps its skeleton only until the request settles.
  const heroLoading = topAiringLoading;
  const upcomingPanelLoading = upcomingLoading;
  const moviesPanelLoading = topMoviesLoading;
  const finishedPanelLoading = finishedLoading;

  // NSFW-derived views (filterAdult per row and for the carousel): Hentai
  // titles drop out while the preference is OFF (default).
  const heroList = useMemo(
    () => filterAdult(topAiring, nsfwEnabled),
    [topAiring, nsfwEnabled],
  );
  const tabList = useMemo(
    () => filterAdult(tabAnime, nsfwEnabled),
    [tabAnime, nsfwEnabled],
  );
  const upcomingList = useMemo(
    () => filterAdult(upcoming, nsfwEnabled),
    [upcoming, nsfwEnabled],
  );
  const moviesList = useMemo(
    () => filterAdult(topMovies, nsfwEnabled),
    [topMovies, nsfwEnabled],
  );
  const finishedList = useMemo(
    () => filterAdult(justFinished, nsfwEnabled),
    [justFinished, nsfwEnabled],
  );

  return (
    <>
      <VisuallyHidden>Aniraku - Watch Anime Online Free</VisuallyHidden>
      {/* One container entrance (same utility Trending/Schedule use) so the
          skeleton→content swap isn't a hard cut on the most-visited page. */}
      <SimpleLayout className='animFadeIn'>
        {heroLoading ? (
          <SkeletonSlide />
        ) : (
          <HomeCarousel data={heroList} loading={heroLoading} />
        )}

        <BrowseStrip />

        {/* Live gates this on settings.watchOnHome === 'Show' (setting not
            available locally — always rendered, reported). */}
        <EpisodeCard />

        <ContentSidebarLayout>
          <Side>
            <SidePanel
              title='Top Airing'
              animeData={heroList}
              loading={heroLoading}
              listPath='/search?status=RELEASING&sort=POPULARITY_DESC'
            />
            <SidePanel
              title='Upcoming'
              animeData={upcomingList}
              loading={upcomingPanelLoading}
              icon={<MegaPhone />}
              listPath={upcomingPath}
            />
          </Side>

          <MainContent>
            <TabsRoot>
              <TabsHeader>
                <h2 className='railTitle'>Explore the catalog</h2>
                <HomeTabs
                  activeTab={activeTab}
                  onTabChange={handleTabChange}
                  page={page}
                  onPageChange={setPage}
                  hasNextPage={hasNextPage}
                />
              </TabsHeader>
              <GridSection>
                {tabLoading ? (
                  <StyledCardGrid>
                    {Array.from({ length: perPage }, (_, index) => (
                      <SkeletonCard key={index} />
                    ))}
                  </StyledCardGrid>
                ) : tabList.length > 0 ? (
                  <CardGrid
                    animeData={tabList}
                    hasNextPage={hasNextPage}
                    onLoadMore={() => {}}
                    posterOnly
                    showSummary
                  />
                ) : null}
              </GridSection>
            </TabsRoot>

            <SideListRow>
              <SidePanel
                title='Just Finished'
                animeData={finishedList}
                loading={finishedPanelLoading}
                listPath={justFinishedPath}
              />
              <SidePanel
                title='Top Movies'
                animeData={moviesList}
                loading={moviesPanelLoading}
                listPath='/search?format=MOVIE&sort=SCORE_DESC'
              />
            </SideListRow>
          </MainContent>
        </ContentSidebarLayout>
      </SimpleLayout>
    </>
  );
};

export default Home;
