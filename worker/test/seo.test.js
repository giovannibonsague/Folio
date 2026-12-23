import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';

const read = f => readFileSync(new URL('../../' + f, import.meta.url), 'utf8');

test('every public page has share tags, and the sitemap lists exactly those pages', () => {
  const urls = ['welcome', 'pricing', 'login', 'terms', 'privacy'].map(name => {
    const html = read(name + '.html');
    for (const tag of ['<title>', 'name="description"', 'property="og:title"', 'property="og:description"', 'property="og:image"', 'name="twitter:card"'])
      assert.ok(html.includes(tag), `${name}.html lacks ${tag}`);
    assert.ok(!html.includes('noindex'));
    // A real share card, not just the app icon: a 1200x630 image with its dimensions declared and the
    // large-image Twitter card that makes use of them.
    assert.ok(html.includes('og:image" content="https://fabliau.app/icons/og-image.png"'), `${name}.html lacks the share-card image`);
    assert.ok(html.includes('og:image:width" content="1200"') && html.includes('og:image:height" content="630"'), `${name}.html lacks share-card dimensions`);
    assert.ok(html.includes('twitter:card" content="summary_large_image"'), `${name}.html isn't set to the large Twitter card`);
    assert.ok(html.includes('<script src="js/errors.js">'), `${name}.html doesn't report client errors`);
    return html.match(/rel="canonical" href="([^"]+)"/)[1];
  });
  assert.deepEqual([...read('sitemap.xml').matchAll(/<loc>([^<]+)<\/loc>/g)].map(m => m[1]), urls);
  assert.ok(existsSync(new URL('../../icons/icon-512.png', import.meta.url)));
  assert.ok(existsSync(new URL('../../icons/og-image.png', import.meta.url)));
  assert.match(read('robots.txt'), /Sitemap: https:\/\/fabliau\.app\/sitemap\.xml/);
});
