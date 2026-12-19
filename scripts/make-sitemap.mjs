// Regenerates sitemap.xml. Run from the repo root:  node scripts/make-sitemap.mjs
// <lastmod> is the date git last changed that page's file, so it only moves when the page really changed.
// Only list pages that are public AND indexable (no noindex, canonical = the URL below).
import { execFileSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';

const SITE = 'https://fabliau.app';

// [URL path, file that backs it]   "/" is served from welcome.html by the Worker
const PAGES = [
  ['/', 'welcome.html'],
  ['/pricing.html', 'pricing.html'],
  ['/login.html', 'login.html'],
  ['/terms.html', 'terms.html'],
  ['/privacy.html', 'privacy.html'],
];

const lastmod = (file) => {
  try {
    return execFileSync('git', ['log', '-1', '--format=%cs', '--', file], { encoding: 'utf8' }).trim();
  } catch { return ''; }
};

const urls = PAGES.map(([path, file]) => {
  const d = lastmod(file);
  return `  <url>\n    <loc>${SITE}${path}</loc>${d ? `\n    <lastmod>${d}</lastmod>` : ''}\n  </url>`;
});

writeFileSync('sitemap.xml',
  `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls.join('\n')}\n</urlset>\n`);
console.log(`sitemap.xml written with ${PAGES.length} URLs`);
