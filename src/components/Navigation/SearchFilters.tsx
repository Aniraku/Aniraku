import React, { useState, useEffect, useRef } from 'react';
import styled from 'styled-components';
import Select from 'react-select';
import { FiCheck, FiChevronDown, FiSliders, FiX } from 'react-icons/fi';
import { FaUndo } from 'react-icons/fa';

// Filter value model — mirrors the Search route.
// URL params written/read: query (handled by the page), tags, genres, format,
// status, countryOfOrigin, season, startDate_like, source, isAdult,
// averageScoreMin, averageScoreMax, sort, type, dubLanguage.

export interface SearchFilterValues {
  tags: string[];
  genres: string[];
  sort: string[];
  type: string;
  format?: string;
  status?: string;
  countryOfOrigin?: string;
  season?: string;
  startDate_like?: string;
  source?: string;
  isAdult?: boolean;
  averageScore: { min: number; max: number };
  dubLanguage?: string;
}

export const defaultFilterValues = (): SearchFilterValues => ({
  tags: [],
  genres: [],
  sort: ['POPULARITY_DESC'],
  type: 'ANIME',
  averageScore: { min: 0, max: 100 },
});

export const parseFilterValues = (
  params: URLSearchParams,
): SearchFilterValues => ({
  tags: params.get('tags')?.split(',').filter(Boolean) || [],
  genres: params.get('genres')?.split(',').filter(Boolean) || [],
  sort: params.get('sort')?.split(',').filter(Boolean) || [],
  type: params.get('type') || 'ANIME',
  format: params.get('format') || undefined,
  status: params.get('status') || undefined,
  countryOfOrigin: params.get('countryOfOrigin') || undefined,
  isAdult:
    params.get('isAdult') === 'true'
      ? true
      : params.get('isAdult') !== 'false'
        ? undefined
        : false,
  season: params.get('season') || undefined,
  startDate_like: params.get('startDate_like') || undefined,
  source: params.get('source') || undefined,
  averageScore: {
    min: parseInt(params.get('averageScoreMin') || '0', 10),
    max: parseInt(params.get('averageScoreMax') || '100', 10),
  },
  dubLanguage: params.get('dubLanguage') || undefined,
});

export const serializeFilterValues = (
  query: string,
  filters: SearchFilterValues,
): URLSearchParams => {
  const params = new URLSearchParams();
  if (query) params.set('query', query);
  if (filters.tags.length) params.set('tags', filters.tags.join(','));
  if (filters.genres.length) params.set('genres', filters.genres.join(','));
  if (filters.format) params.set('format', filters.format);
  if (filters.status) params.set('status', filters.status);
  if (filters.countryOfOrigin)
    params.set('countryOfOrigin', filters.countryOfOrigin);
  if (filters.season) params.set('season', filters.season);
  if (filters.startDate_like)
    params.set('startDate_like', filters.startDate_like);
  if (filters.source) params.set('source', filters.source);
  if (filters.isAdult != null)
    params.set('isAdult', filters.isAdult.toString());
  if (filters.averageScore.min !== 0)
    params.set('averageScoreMin', filters.averageScore.min.toString());
  if (filters.averageScore.max !== 100)
    params.set('averageScoreMax', filters.averageScore.max.toString());
  if (filters.sort.length) params.set('sort', filters.sort.join(','));
  if (filters.type) params.set('type', filters.type);
  if (filters.dubLanguage) params.set('dubLanguage', filters.dubLanguage);
  return params;
};

// Option lists — exact labels/order from the bundle.

interface SelOption {
  label: string;
  value: string | number | boolean | undefined;
}

export const genreOptionsList: string[] = [
  'Action',
  'Adventure',
  'Comedy',
  'Drama',
  'Ecchi',
  'Fantasy',
  'Hentai',
  'Horror',
  'Mahou Shoujo',
  'Mecha',
  'Music',
  'Mystery',
  'Psychological',
  'Romance',
  'Sci-Fi',
  'Slice of Life',
  'Sports',
  'Supernatural',
  'Thriller',
];

export const tagOptionsList: string[] = [
  'Achromatic', 'Achronological Order', 'Acrobatics', 'Acting', 'Adoption', 'Advertisement',
  'Afterlife', 'Age Gap', 'Age Regression', 'Agender', 'Agriculture', 'Airsoft', 'Alchemy',
  'Aliens', 'Alternate Universe', 'American Football', 'Amnesia', 'Anachronism',
  'Ancient China', 'Angels', 'Animals', 'Anthology', 'Anthropomorphism', 'Anti-Hero', 'Archery',
  'Aromantic', 'Arranged Marriage', 'Artificial Intelligence', 'Assassins', 'Astronomy',
  'Athletics', 'Augmented Reality', 'Autobiographical', 'Aviation', 'Badminton', 'Band', 'Bar',
  'Baseball', 'Basketball', 'Battle Royale', 'Biographical', 'Board Game', 'Boarding School',
  'Body Horror', 'Body Swapping', 'Bowling', 'Boxing', 'Boys Love', 'Bullying', 'Butler',
  'Calligraphy', 'Cannibalism', 'Card Battle', 'Cars', 'Centaur', 'CGI', 'Cheerleading',
  'Chibi', 'Chimera', 'Chuunibyou', 'Circus', 'Class Struggle', 'Classic Literature',
  'Classical Music', 'Clone', 'Coastal', 'College', 'Coming of Age', 'Conspiracy',
  'Cosmic Horror', 'Cosplay', 'Cowboys', 'Crime', 'Criminal Organization', 'Crossdressing',
  'Crossover', 'Cult', 'Cultivation', 'Cute Boys Doing Cute Things',
  'Cute Girls Doing Cute Things', 'Cyberpunk', 'Cyborg', 'Cycling', 'Dancing', 'Death Game',
  'Delinquents', 'Demons', 'Denpa', 'Desert', 'Detective', 'Dinosaurs', 'Disability',
  'Dissociative Identities', 'Dragons', 'Drawing', 'Drugs', 'Dullahan', 'Dungeon', 'Dystopian',
  'E-Sports', 'Eco-Horror', 'Economics', 'Educational', 'Elderly Protagonist', 'Elf',
  'Ensemble Cast', 'Environmental', 'Episodic', 'Ero Guro', 'Espionage', 'Estranged Family',
  'Fairy', 'Fairy Tale', 'Fake Relationship', 'Family Life', 'Fashion', 'Female Harem',
  'Female Protagonist', 'Femboy', 'Fencing', 'Filmmaking', 'Firefighters', 'Fishing', 'Fitness',
  'Flash', 'Food', 'Football', 'Foreign', 'Found Family', 'Fugitive', 'Full CGI', 'Full Color',
  'Gambling', 'Gangs', 'Gender Bending', 'Ghost', 'Go', 'Goblin', 'Gods', 'Golf', 'Gore',
  'Guns', 'Gyaru', 'Handball', 'Henshin', 'Hikikomori', 'Hip-hop Music', 'Historical',
  'Homeless', 'Horticulture', 'Ice Skating', 'Idol', 'Inn', 'Isekai', 'Iyashikei', 'Jazz Music',
  'Josei', 'Judo', 'Kaiju', 'Karuta', 'Kemonomimi', 'Kids', 'Kingdom Management', 'Konbini',
  'Kuudere', 'Lacrosse', 'Language Barrier', 'Lost Civilization', 'Love Triangle', 'Mafia',
  'Magic', 'Mahjong', 'Maids', 'Makeup', 'Male Harem', 'Male Protagonist', 'Marriage',
  'Martial Arts', 'Matchmaking', 'Matriarchy', 'Medicine', 'Memory Manipulation', 'Mermaid',
  'Meta', 'Metal Music', 'Military', 'Mixed Gender Harem', 'Monster Boy', 'Monster Girl',
  'Mopeds', 'Motorcycles', 'Mountaineering', 'Musical Theater', 'Mythology', 'Natural Disaster',
  'Necromancy', 'Nekomimi', 'Ninja', 'No Dialogue', 'Noir', 'Non-fiction', 'Nudity', 'Nun',
  'Office', 'Office Lady', 'Oiran', 'Ojou-sama', 'Orphan', 'Otaku Culture', 'Outdoor',
  'Pandemic', 'Parenthood', 'Parkour', 'Parody', 'Philosophy', 'Photography', 'Pirates',
  'Poker', 'Police', 'Politics', 'Polyamorous', 'Post-Apocalyptic', 'POV',
  'Primarily Adult Cast', 'Primarily Animal Cast', 'Primarily Child Cast',
  'Primarily Female Cast', 'Primarily Male Cast', 'Primarily Teen Cast', 'Prison',
  'Proxy Battle', 'Puppetry', 'Rakugo', 'Real Robot', 'Rehabilitation', 'Reincarnation',
  'Religion', 'Restaurant', 'Revenge', 'Robots', 'Rock Music', 'Rotoscoping', 'Royal Affairs',
  'Rugby', 'Rural', 'Samurai', 'Satire', 'School', 'School Club', 'Scuba Diving', 'Seinen',
  'Shapeshifting', 'Ships', 'Shogi', 'Shoujo', 'Shounen', 'Shrine Maiden', 'Skateboarding',
  'Skeleton', 'Slapstick', 'Slavery', 'Snowscape', 'Software Development', 'Space',
  'Space Opera', 'Spearplay', 'Steampunk', 'Stop Motion', 'Succubus', 'Suicide', 'Sumo',
  'Super Power', 'Super Robot', 'Superhero', 'Surfing', 'Surreal Comedy', 'Survival',
  'Swimming', 'Swordplay', 'Table Tennis', 'Tanks', 'Tanned Skin', 'Teacher', 'Teens Love',
  'Tennis', 'Terrorism', 'Time Loop', 'Time Manipulation', 'Time Skip', 'Tokusatsu', 'Tomboy',
  'Torture', 'Tragedy', 'Trains', 'Transgender', 'Travel', 'Triads', 'Tsundere', 'Twins',
  'Unrequited Love', 'Urban', 'Urban Fantasy', 'Vampire', 'Veterinarian', 'Video Games',
  'Vikings', 'Villainess', 'Virtual World', 'Volleyball', 'VTuber', 'War', 'Werewolf', 'Witch',
  'Work', 'Wrestling', 'Writing', 'Wuxia', 'Yakuza', 'Yandere', 'Youkai', 'Yuri', 'Zombie',
];

export const statusOptionsList: string[] = [
  'FINISHED',
  'RELEASING',
  'NOT_YET_RELEASED',
  'CANCELLED',
  'HIATUS',
];

export const formatOptionsList: string[] = [
  'TV',
  'TV_SHORT',
  'MOVIE',
  'SPECIAL',
  'OVA',
  'ONA',
  'MUSIC',
];

export const seasonOptionsList: string[] = [
  'WINTER',
  'SPRING',
  'SUMMER',
  'FALL',
];

export const sourceOptionsList: string[] = [
  'ORIGINAL',
  'MANGA',
  'LIGHT_NOVEL',
  'VISUAL_NOVEL',
  'VIDEO_GAME',
  'OTHER',
  'NOVEL',
  'DOUJINSHI',
  'ANIME',
  'WEB_NOVEL',
  'LIVE_ACTION',
  'GAME',
  'COMIC',
  'MULTIMEDIA_PROJECT',
  'PICTURE_BOOK',
];

export const countryNameMap: Record<string, string> = {
  JP: 'Japan',
  KR: 'South Korea',
  CN: 'China',
  TW: 'Taiwan',
};

export const dubLanguageOptionsList: string[] = [
  'Japanese',
  'English',
  'Korean',
  'Italian',
  'Spanish',
  'Portuguese',
  'French',
  'German',
  'Hebrew',
  'Hungarian',
  'Chinese',
  'Arabic',
  'Filipino',
  'Catalan',
  'Finnish',
  'Turkish',
  'Dutch',
  'Swedish',
  'Thai',
  'Tagalog',
  'Malaysian',
  'Indonesian',
  'Vietnamese',
  'Nepali',
  'Hindi',
  'Urdu',
];

// Full MediaSort enum used by the "Sort By" multi-select.
export const sortOptionsList: string[] = [
  'ID',
  'ID_DESC',
  'ANILIST_ID',
  'ANILIST_ID_DESC',
  'TITLE_ROMAJI',
  'TITLE_ROMAJI_DESC',
  'TITLE_ENGLISH',
  'TITLE_ENGLISH_DESC',
  'TITLE_NATIVE',
  'TITLE_NATIVE_DESC',
  'MEAN_SCORE',
  'MEAN_SCORE_DESC',
  'AVERAGE_SCORE',
  'AVERAGE_SCORE_DESC',
  'POPULARITY',
  'POPULARITY_DESC',
  'FAVOURITES',
  'FAVOURITES_DESC',
  'EPISODES',
  'EPISODES_DESC',
  'SEASON_YEAR',
  'SEASON_YEAR_DESC',
  'START_DATE',
  'START_DATE_DESC',
  'END_DATE',
  'END_DATE_DESC',
  'UPDATED_AT',
  'UPDATED_AT_DESC',
  'CHAPTERS',
  'CHAPTERS_DESC',
  'DURATION',
  'DURATION_DESC',
  'FORMAT',
  'FORMAT_DESC',
  'STATUS',
  'STATUS_DESC',
  'TYPE',
  'TYPE_DESC',
  'VOLUMES',
  'VOLUMES_DESC',
  'SEARCH_MATCH',
];

const CURRENT_YEAR = new Date().getFullYear();

const toOptions = (values: string[]): SelOption[] =>
  values.map((v) => ({ label: v, value: v }));

const ANY_FORMAT: SelOption = { label: 'Any Format', value: '' };
const ANY_STATUS: SelOption = { label: 'Any Status', value: '' };
const ANY_COUNTRY: SelOption = { label: 'Any Country', value: '' };
const ANY_SEASON: SelOption = { label: 'Any Season', value: '' };
const ANY_SOURCE: SelOption = { label: 'Any Source', value: '' };
const ANY_YEAR: SelOption = { label: 'Any year', value: '' };
const ANY_CONTENT: SelOption = { label: 'Any Content', value: '' };
const ANY_DUB: SelOption = { label: 'Any Dub', value: '' };

const genreOptions: SelOption[] = toOptions(genreOptionsList);
const tagOptions: SelOption[] = toOptions(tagOptionsList);
const statusOptions: SelOption[] = [
  ANY_STATUS,
  ...toOptions(statusOptionsList),
];
const formatOptions: SelOption[] = [
  ANY_FORMAT,
  ...toOptions(formatOptionsList),
];
const seasonOptions: SelOption[] = [
  ANY_SEASON,
  ...toOptions(seasonOptionsList),
];
const sourceOptions: SelOption[] = [
  ANY_SOURCE,
  ...toOptions(sourceOptionsList),
];
const countryOptions: SelOption[] = [
  ANY_COUNTRY,
  ...Object.keys(countryNameMap).map((code) => ({
    label: countryNameMap[code],
    value: code,
  })),
];
const dubOptions: SelOption[] = [ANY_DUB, ...toOptions(dubLanguageOptionsList)];
const adultOptions: SelOption[] = [
  ANY_CONTENT,
  { label: 'Adult', value: true },
  { label: 'Non-Adult', value: false },
];
const sortOptions: SelOption[] = toOptions(sortOptionsList);
const yearOptions: SelOption[] = [
  ANY_YEAR,
  ...Array.from({ length: CURRENT_YEAR + 1 - 1939 }, (_, i) => ({
    label: String(CURRENT_YEAR + 1 - i),
    value: `${CURRENT_YEAR + 1 - i}%`,
  })),
];

// Styles for the filter toolbar + expanded panel.

/* Obsidian Ember filter toolbar: compact pill triggers that wrap freely,
   then a quiet action cluster. The labelled fields keep their semantic
   labels visually hidden; the chip's own text carries the meaning. */
const FilterShell = styled.section`
  display: flex;
  flex-direction: column;
  gap: 0.7rem;
  width: 100%;

  /* House classes bring the sizing; enforce the 44px touch target. */
  .filterPill,
  .ghostButton,
  .primaryButton {
    min-height: 2.75rem;
  }
`;

const FilterToolbar = styled.div`
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 0.5rem;
  width: 100%;
`;

const FilterField = styled.div`
  flex: 1 1 8.5rem;
  min-width: 0;
  max-width: 16rem;

  @media (max-width: 620px) {
    flex-basis: calc(50% - 0.25rem);
    max-width: none;
  }
`;

const VisuallyHiddenLabel = styled.label`
  position: absolute;
  width: 1px;
  height: 1px;
  padding: 0;
  margin: -1px;
  overflow: hidden;
  clip: rect(0, 0, 0, 0);
  clip-path: inset(50%);
  white-space: nowrap;
  border: 0;
`;

const FilterActions = styled.div`
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 0.45rem;
  margin-left: auto;

  .filterMoreShort {
    display: none;
  }

  @media (max-width: 620px) {
    width: 100%;
    margin-left: 0;
    gap: 0.35rem;

    > button {
      flex: 1 1 0;
      padding-inline: 0.85rem;
      white-space: nowrap;
    }

    .filterMoreLong {
      display: none;
    }

    .filterMoreShort {
      display: inline;
    }
  }

  @media (max-width: 380px) {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 0.45rem;

    > button {
      min-width: 0;
      padding-inline: 0.7rem;
    }

    .primaryButton {
      grid-column: 1 / -1;
      order: -1;
    }
  }
`;

const FilterBadge = styled.span`
  display: grid;
  place-items: center;
  min-width: 1.3rem;
  height: 1.3rem;
  padding: 0 0.3rem;
  color: var(--primary-accent-contrast);
  background: var(--primary-accent);
  border-radius: var(--radius-pill);
  font-size: 0.64rem;
  font-weight: 800;
  line-height: 1;
`;

const ExtraPanel = styled.div`
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(min(100%, 12rem), 1fr));
  gap: 0.95rem 1rem;
  padding: clamp(0.95rem, 2.4vw, 1.35rem);
  background:
    radial-gradient(
      90% 140% at 100% 0%,
      var(--primary-accent-dk-tr),
      transparent 62%
    ),
    var(--surface-1);
  border: 1px solid var(--line-soft);
  border-radius: var(--radius-lg);
  animation: fadeIn 0.22s ease;
`;

const PanelHead = styled.div`
  display: flex;
  grid-column: 1 / -1;
  align-items: flex-start;
  justify-content: space-between;
  gap: 1rem;
  padding-bottom: 0.6rem;
  border-bottom: 1px solid var(--line-soft);

  h3 {
    margin: 0;
    font-size: 0.9rem;
    font-weight: 700;
    letter-spacing: -0.015em;
    color: var(--global-text);
  }

  p {
    margin: 0.2rem 0 0;
    font-size: 0.74rem;
    line-height: 1.4;
    color: var(--global-text-muted);
  }
`;

const PanelClose = styled.button`
  display: grid;
  flex: 0 0 auto;
  place-items: center;
  width: 2.75rem;
  height: 2.75rem;
  padding: 0;
  color: var(--global-text-muted);
  cursor: pointer;
  background: transparent;
  border: 1px solid var(--line-soft);
  border-radius: 50%;
  transition:
    color 160ms ease,
    background-color 160ms ease,
    border-color 160ms ease;

  &:hover {
    color: var(--global-text);
    background: var(--global-div);
    border-color: var(--line-strong);
  }
  &:active {
    transform: scale(0.94);
  }
`;

const PanelField = styled.div`
  display: flex;
  flex-direction: column;
  gap: 0.4rem;
  min-width: 0;
`;

const PanelLabel = styled.label`
  color: var(--global-text-muted);
  font-size: 0.66rem;
  font-weight: 750;
  letter-spacing: 0.13em;
  text-transform: uppercase;
`;

const ScoreControl = styled.div`
  display: flex;
  flex-direction: column;
  gap: 0.15rem;
  padding: 0.55rem 0.9rem 0.65rem;
  background: var(--global-div);
  border: 1px solid var(--line-soft);
  border-radius: var(--radius-md);
  transition: border-color 160ms ease;

  &:hover {
    border-color: var(--line-strong);
  }

  input[type='range'] {
    width: 100%;
    min-height: 2rem;
    accent-color: var(--primary-accent);
    cursor: pointer;
  }
`;

const ScoreRange = styled.div`
  display: flex;
  justify-content: space-between;
  gap: 1rem;
  color: var(--global-text-muted);
  font-size: 0.76rem;

  b {
    color: var(--global-text);
    font-weight: 700;
  }
`;

const isNeutralOption = (label: unknown): boolean =>
  typeof label === 'string' &&
  (label.startsWith('Any') || label === 'Popularity');

const selectStyles: any = {
  control: (provided: object, state: { isFocused: boolean }) => ({
    ...provided,
    width: '100%',
    minHeight: '2.75rem',
    backgroundColor: state.isFocused
      ? 'var(--surface-2)'
      : 'var(--global-div)',
    borderColor: state.isFocused
      ? 'var(--primary-accent)'
      : 'var(--line-soft)',
    borderRadius: 'var(--radius-pill)',
    color: 'var(--global-text)',
    boxShadow: 'none',
    cursor: 'pointer',
    transition: 'border-color 160ms ease, background-color 160ms ease',
    '&:hover': {
      borderColor: 'var(--line-strong)',
    },
  }),
  valueContainer: (provided: object) => ({
    ...provided,
    gap: '0.25rem',
    padding: '0.15rem 0.45rem 0.15rem 0.85rem',
  }),
  placeholder: (provided: object) => ({
    ...provided,
    margin: 0,
    color: 'var(--global-text-muted)',
    fontSize: '0.82rem',
    fontWeight: 550,
  }),
  singleValue: (provided: object, state: { data: SelOption }) => ({
    ...provided,
    margin: 0,
    color: isNeutralOption(state.data?.label)
      ? 'var(--global-text-muted)'
      : 'var(--global-text)',
    fontSize: '0.82rem',
    fontWeight: 600,
  }),
  indicatorsContainer: (provided: object) => ({
    ...provided,
    gap: 0,
  }),
  indicatorSeparator: () => ({ display: 'none' }),
  dropdownIndicator: (provided: object) => ({
    ...provided,
    padding: '0.35rem',
    color: 'var(--global-text-muted)',
  }),
  clearIndicator: (provided: object) => ({
    ...provided,
    padding: '0.35rem',
    color: 'var(--global-text-muted)',
    '&:hover': {
      color: 'var(--primary-accent)',
    },
  }),
  menu: (provided: object) => ({
    ...provided,
    zIndex: 40,
    marginTop: '0.4rem',
    overflow: 'hidden',
    background: 'var(--surface-2)',
    border: '1px solid var(--line-strong)',
    borderRadius: '0.9rem',
    boxShadow: '0 20px 48px var(--global-card-shadow)',
    color: 'var(--global-text)',
  }),
  menuList: (provided: object) => ({
    ...provided,
    maxHeight: '17rem',
    padding: '0.35rem',
  }),
  option: (
    provided: object,
    state: { isSelected: boolean; isFocused: boolean },
  ) => ({
    ...provided,
    marginBottom: '0.15rem',
    borderRadius: 'var(--radius-sm)',
    backgroundColor: state.isSelected
      ? 'var(--surface-3)'
      : state.isFocused
        ? 'var(--global-div)'
        : 'transparent',
    color: state.isSelected
      ? 'var(--primary-accent)'
      : 'var(--global-text)',
    fontSize: '0.82rem',
    cursor: 'pointer',
    '&:hover': {
      backgroundColor: 'var(--global-div)',
      color: 'var(--global-text)',
    },
    '&:active': {
      backgroundColor: 'var(--primary-accent-tr)',
    },
  }),
  multiValue: (provided: object) => ({
    ...provided,
    backgroundColor: 'var(--global-tertiary-bg)',
    borderRadius: 'var(--radius-pill)',
  }),
  multiValueLabel: (provided: object) => ({
    ...provided,
    padding: '0.1rem 0.2rem 0.1rem 0.45rem',
    color: 'var(--global-text)',
    fontSize: '0.76rem',
  }),
  multiValueRemove: (provided: object) => ({
    ...provided,
    borderRadius: 'var(--radius-pill)',
    color: 'var(--global-text-muted)',
    '&:hover': {
      backgroundColor: 'var(--primary-accent)',
      color: 'var(--primary-accent-contrast)',
    },
  }),
  input: (provided: object) => ({
    ...provided,
    color: 'var(--global-text)',
    fontSize: '0.82rem',
  }),
  menuPortal: (provided: object) => ({
    ...provided,
    zIndex: 60,
  }),
};

// react-select with dynamic isMulti — type it as any to keep JSX simple.
const AnySelect: React.ComponentType<any> = Select as any;

interface FilterFieldProps {
  id: string;
  label: string;
  children: React.ReactNode;
}

const QuickFilter: React.FC<FilterFieldProps> = ({ id, label, children }) => (
  <FilterField>
    <VisuallyHiddenLabel htmlFor={id}>{label}</VisuallyHiddenLabel>
    {children}
  </FilterField>
);

const countActiveFilters = (filters: SearchFilterValues): number => {
  let count = 0;
  if (filters.genres.length) count += 1;
  if (filters.tags.length) count += 1;
  if (filters.format) count += 1;
  if (filters.status) count += 1;
  if (filters.countryOfOrigin) count += 1;
  if (filters.season) count += 1;
  if (filters.startDate_like) count += 1;
  if (filters.source) count += 1;
  if (filters.isAdult != null) count += 1;
  if (filters.dubLanguage) count += 1;
  if (filters.averageScore.min !== 0 || filters.averageScore.max !== 100)
    count += 1;
  const sortIsDefault =
    filters.sort.length === 0 ||
    (filters.sort.length === 1 && filters.sort[0] === 'POPULARITY_DESC');
  if (!sortIsDefault) count += 1;
  return count;
};

// Filter form state; the expanded section applies on "Apply".

interface FilterForm {
  selectedTags: SelOption[];
  selectedGenres: SelOption[];
  selectedSort: SelOption[];
  selectedType: SelOption;
  selectedFormat: SelOption;
  selectedStatus: SelOption;
  selectedCountry: SelOption;
  selectedSeason: SelOption;
  selectedYear: SelOption;
  selectedSource: SelOption;
  selectedAdult: SelOption;
  averageScoreRange: [number, number];
  selectedDubLanguage: SelOption;
}

const typeOptions: SelOption[] = [
  { label: 'Any Type', value: '', isDisabled: true } as SelOption,
  { label: 'ANIME', value: 'ANIME' },
  { label: 'MANGA', value: 'MANGA', isDisabled: true } as SelOption,
];

const findOption = (
  options: SelOption[],
  value: string | boolean | undefined,
  fallback: SelOption,
): SelOption =>
  options.find((o) => o.value === (value ?? '')) ?? fallback;

const valuesToForm = (values: SearchFilterValues): FilterForm => ({
  selectedTags: values.tags.map((v) => ({ label: v, value: v })),
  selectedGenres: values.genres.map((v) => ({ label: v, value: v })),
  selectedSort: values.sort.map((v) => ({ label: v, value: v })),
  selectedType: findOption(typeOptions, values.type, typeOptions[1]),
  selectedFormat: findOption(formatOptions, values.format, ANY_FORMAT),
  selectedStatus: findOption(statusOptions, values.status, ANY_STATUS),
  selectedCountry: findOption(
    countryOptions,
    values.countryOfOrigin,
    ANY_COUNTRY,
  ),
  selectedSeason: findOption(seasonOptions, values.season, ANY_SEASON),
  selectedYear: findOption(yearOptions, values.startDate_like, ANY_YEAR),
  selectedSource: findOption(sourceOptions, values.source, ANY_SOURCE),
  selectedAdult: findOption(
    adultOptions,
    values.isAdult === undefined ? undefined : values.isAdult,
    ANY_CONTENT,
  ),
  averageScoreRange: [values.averageScore.min, values.averageScore.max],
  selectedDubLanguage: findOption(
    dubOptions,
    values.dubLanguage,
    ANY_DUB,
  ),
});

const defaultForm = (): FilterForm => valuesToForm(defaultFilterValues());

const formToValues = (form: FilterForm): SearchFilterValues => {
  const asString = (v: SelOption['value']): string | undefined =>
    typeof v === 'string' && v !== '' ? v : undefined;
  return {
    tags: form.selectedTags.map((o) => String(o.value)),
    genres: form.selectedGenres.map((o) => String(o.value)),
    sort: form.selectedSort.map((o) => String(o.value)),
    type: asString(form.selectedType.value) || 'ANIME',
    format: asString(form.selectedFormat.value),
    status: asString(form.selectedStatus.value),
    countryOfOrigin: asString(form.selectedCountry.value),
    season: asString(form.selectedSeason.value),
    startDate_like: asString(form.selectedYear.value),
    source: asString(form.selectedSource.value),
    isAdult:
      typeof form.selectedAdult.value === 'boolean'
        ? form.selectedAdult.value
        : undefined,
    averageScore: {
      min: form.averageScoreRange[0],
      max: form.averageScoreRange[1],
    },
    dubLanguage: asString(form.selectedDubLanguage.value),
  };
};

export const SearchFilters: React.FC<{
  currentFilters: SearchFilterValues;
  onFiltersChange: (filters: SearchFilterValues) => void;
}> = ({ currentFilters, onFiltersChange }) => {
  const [showExtraFilters, setShowExtraFilters] = useState(false);
  const [interacting, setInteracting] = useState(false);
  const [formState, setFormState] = useState<FilterForm>(() =>
    valuesToForm(currentFilters),
  );
  const moreButtonRef = useRef<HTMLButtonElement>(null);

  // Behavior: resizing collapses the expanded section unless the user
  // just toggled it (protected while interacting).
  useEffect(() => {
    const onResize = () => {
      if (!interacting) setShowExtraFilters(false);
    };
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, [interacting]);

  const toggleExtraFilters = () => {
    setShowExtraFilters((prev) => !prev);
    setInteracting(true);
  };

  const closeExtraFilters = () => {
    setShowExtraFilters(false);
    setInteracting(true);
    window.requestAnimationFrame(() => moreButtonRef.current?.focus());
  };

  const activeFilterCount = countActiveFilters(currentFilters);

  const resetFilters = () => {
    setFormState(defaultForm());
    onFiltersChange(defaultFilterValues());
  };

  const handleApplyFilters = () => {
    onFiltersChange(formToValues(formState));
  };

  const handleSingle =
    (key: keyof FilterForm, fallback: SelOption) => (value: any) => {
      setFormState((prev) => ({
        ...prev,
        [key]: value ?? fallback,
      }));
    };

  const handleMulti =
    (key: 'selectedTags' | 'selectedGenres' | 'selectedSort') =>
    (value: any) => {
      setFormState((prev) => ({ ...prev, [key]: value ?? [] }));
    };

  const handleScore = (index: 0 | 1, raw: number) => {
    setFormState((prev) => {
      const next: [number, number] = [
        prev.averageScoreRange[0],
        prev.averageScoreRange[1],
      ];
      next[index] = raw;
      if (next[0] > next[1]) {
        if (index === 0) next[1] = next[0];
        else next[0] = next[1];
      }
      return { ...prev, averageScoreRange: next };
    });
  };

  return (
    <FilterShell aria-label='Search filters'>
      <FilterToolbar>
        {/* Basic group — order matches live: Genres, Tags, Year, Status,
            Format. Each trigger is a compact pill; selections apply on
            Apply, exactly as before. */}
        <QuickFilter id='filter-genres' label='Genres'>
          <AnySelect
            inputId='filter-genres'
            isMulti
            options={genreOptions}
            value={formState.selectedGenres}
            onChange={handleMulti('selectedGenres')}
            placeholder='Genre'
            isClearable
            closeMenuOnSelect={false}
            styles={selectStyles}
          />
        </QuickFilter>
        <QuickFilter id='filter-tags' label='Tags'>
          <AnySelect
            inputId='filter-tags'
            isMulti
            options={tagOptions}
            value={formState.selectedTags}
            onChange={handleMulti('selectedTags')}
            placeholder='Tag'
            isClearable
            closeMenuOnSelect={false}
            styles={selectStyles}
          />
        </QuickFilter>
        <QuickFilter id='filter-year' label='Year'>
          <AnySelect
            inputId='filter-year'
            options={yearOptions}
            value={formState.selectedYear}
            onChange={handleSingle('selectedYear', ANY_YEAR)}
            placeholder='Year'
            styles={selectStyles}
          />
        </QuickFilter>
        <QuickFilter id='filter-status' label='Status'>
          <AnySelect
            inputId='filter-status'
            options={statusOptions}
            value={formState.selectedStatus}
            onChange={handleSingle('selectedStatus', ANY_STATUS)}
            placeholder='Status'
            styles={selectStyles}
          />
        </QuickFilter>
        <QuickFilter id='filter-format' label='Format'>
          <AnySelect
            inputId='filter-format'
            options={formatOptions}
            value={formState.selectedFormat}
            onChange={handleSingle('selectedFormat', ANY_FORMAT)}
            placeholder='Format'
            styles={selectStyles}
          />
        </QuickFilter>

        {/* Action cluster — Reset / disclosure / Apply. */}
        <FilterActions>
          <button
            type='button'
            className='ghostButton'
            onClick={resetFilters}
            aria-label='Reset filters'
          >
            <FaUndo size={14} aria-hidden='true' />
            Reset
          </button>
          <button
            ref={moreButtonRef}
            type='button'
            className='filterPill'
            aria-expanded={showExtraFilters}
            aria-controls='search-extra-filters'
            onClick={toggleExtraFilters}
          >
            <FiSliders size={15} aria-hidden='true' />
            <span className='filterMoreLong'>
              {showExtraFilters ? 'Fewer filters' : 'More filters'}
            </span>
            <span className='filterMoreShort'>
              {showExtraFilters ? 'Less' : 'Filters'}
            </span>
            {activeFilterCount > 0 && (
              <FilterBadge aria-label={`${activeFilterCount} active filters`}>
                {activeFilterCount}
              </FilterBadge>
            )}
            <FiChevronDown
              size={15}
              aria-hidden='true'
              style={{
                transform: showExtraFilters ? 'rotate(180deg)' : undefined,
                transition: 'transform 160ms ease',
              }}
            />
          </button>
          <button
            type='button'
            className='primaryButton'
            onClick={handleApplyFilters}
          >
            <FiCheck size={16} aria-hidden='true' />
            Apply
          </button>
        </FilterActions>
      </FilterToolbar>

      {/* Expanded panel — the live "Expand Filters" set, now a proper
          disclosure region with visible labels and a close affordance. */}
      {showExtraFilters && (
        <ExtraPanel
          id='search-extra-filters'
          role='region'
          aria-labelledby='search-extra-filters-title'
        >
          <PanelHead>
            <div>
              <h3 id='search-extra-filters-title'>Fine-tune the search</h3>
              <p>Selections apply when you press Apply.</p>
            </div>
            <PanelClose
              type='button'
              onClick={closeExtraFilters}
              aria-label='Close additional filters'
            >
              <FiX size={17} aria-hidden='true' />
            </PanelClose>
          </PanelHead>

          <PanelField style={{ gridColumn: '1 / -1' }}>
            <PanelLabel as='span'>Average score</PanelLabel>
            <ScoreControl>
              <input
                type='range'
                min={0}
                max={100}
                value={formState.averageScoreRange[0]}
                onChange={(e) => handleScore(0, Number(e.target.value))}
                aria-label='Minimum average score'
              />
              <input
                type='range'
                min={0}
                max={100}
                value={formState.averageScoreRange[1]}
                onChange={(e) => handleScore(1, Number(e.target.value))}
                aria-label='Maximum average score'
              />
              <ScoreRange>
                <span>
                  Min <b>{formState.averageScoreRange[0]}</b>
                </span>
                <span>
                  Max <b>{formState.averageScoreRange[1]}</b>
                </span>
              </ScoreRange>
            </ScoreControl>
          </PanelField>

          <PanelField>
            <PanelLabel htmlFor='filter-season'>Season</PanelLabel>
            <AnySelect
              inputId='filter-season'
              options={seasonOptions}
              value={formState.selectedSeason}
              onChange={handleSingle('selectedSeason', ANY_SEASON)}
              placeholder='Any season'
              styles={selectStyles}
            />
          </PanelField>
          <PanelField>
            <PanelLabel htmlFor='filter-source'>Source material</PanelLabel>
            <AnySelect
              inputId='filter-source'
              options={sourceOptions}
              value={formState.selectedSource}
              onChange={handleSingle('selectedSource', ANY_SOURCE)}
              placeholder='Any source'
              styles={selectStyles}
            />
          </PanelField>
          <PanelField>
            <PanelLabel htmlFor='filter-country'>Country of origin</PanelLabel>
            <AnySelect
              inputId='filter-country'
              options={countryOptions}
              value={formState.selectedCountry}
              onChange={handleSingle('selectedCountry', ANY_COUNTRY)}
              placeholder='Any country'
              styles={selectStyles}
            />
          </PanelField>
          <PanelField>
            <PanelLabel htmlFor='filter-dub'>Dub language</PanelLabel>
            <AnySelect
              inputId='filter-dub'
              options={dubOptions}
              value={formState.selectedDubLanguage}
              onChange={handleSingle('selectedDubLanguage', ANY_DUB)}
              placeholder='Any dub'
              styles={selectStyles}
            />
          </PanelField>
          <PanelField>
            <PanelLabel htmlFor='filter-adult'>Adult content</PanelLabel>
            <AnySelect
              inputId='filter-adult'
              options={adultOptions}
              value={formState.selectedAdult}
              onChange={handleSingle('selectedAdult', ANY_CONTENT)}
              placeholder='Any content'
              styles={selectStyles}
            />
          </PanelField>
          <PanelField>
            <PanelLabel htmlFor='filter-sort'>Sort by</PanelLabel>
            <AnySelect
              inputId='filter-sort'
              isMulti
              options={sortOptions}
              value={formState.selectedSort}
              onChange={handleMulti('selectedSort')}
              placeholder='Popularity'
              closeMenuOnSelect={false}
              styles={selectStyles}
            />
          </PanelField>
        </ExtraPanel>
      )}
    </FilterShell>
  );
};
