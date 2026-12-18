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
    return html.match(/rel="canonical" href="([^"]+)"/)[1];
  });
  assert.deepEqual([...read('sitemap.xml').matchAll(/<loc>([^<]+)<\/loc>/g)].map(m => m[1]), urls);
  assert.ok(existsSync(new URL('../../icons/icon-512.png', import.meta.url)));
  assert.match(read('robots.txt'), /Sitemap: https:\/\/fabliau\.app\/sitemap\.xml/);
});
