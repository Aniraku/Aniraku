import type { CSSProperties } from 'react';
import { Link } from 'react-router-dom';

// Genre collection strip under the hero. The structural role matches the
// familiar "browse by source" band on film/TV services, but the tiles are
// Aniraku's own genre fields rather than another site's provider branding.

const COLLECTIONS = [
  { label: 'Action', bg: '#2b1510', ink: '#ff9c82' },
  { label: 'Adventure', bg: '#1b2415', ink: '#d4ecb4' },
  { label: 'Comedy', bg: '#2b2312', ink: '#f2d48a' },
  { label: 'Drama', bg: '#211a25', ink: '#dcc2ee' },
  { label: 'Fantasy', bg: '#12262a', ink: '#a7e0e5' },
  { label: 'Horror', bg: '#241214', ink: '#f1a5aa' },
  { label: 'Mecha', bg: '#151f2b', ink: '#a7c6ea' },
  { label: 'Mystery', bg: '#1c2015', ink: '#d6dfa6' },
  { label: 'Romance', bg: '#29151d', ink: '#f0b0c6' },
  { label: 'Sci-Fi', bg: '#10221f', ink: '#9fe0ce' },
  { label: 'Slice of Life', bg: '#272114', ink: '#eed49a' },
  { label: 'Sports', bg: '#12231b', ink: '#9fd9b6' },
];

export const BrowseStrip = () => (
  <section className='browseStripSection' aria-labelledby='browse-genres'>
    <div className='browseStripHead'>
      <h2 id='browse-genres'>Browse by genre</h2>
      <Link to='/search?sort=POPULARITY_DESC'>View all</Link>
    </div>
    <div className='browseStripRow'>
      {COLLECTIONS.map((collection) => (
        <Link
          key={collection.label}
          to={`/search?genres=${encodeURIComponent(collection.label)}&sort=POPULARITY_DESC`}
          className='browseTile'
          style={
            {
              '--tile-bg': collection.bg,
              '--tile-ink': collection.ink,
            } as CSSProperties
          }
        >
          {collection.label}
        </Link>
      ))}
    </div>
  </section>
);

export default BrowseStrip;
