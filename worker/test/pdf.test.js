import test from 'node:test';
import assert from 'node:assert/strict';
import { setup } from './helpers.js';
import { clean, page } from '../src/pdf.js';

const fake = () => {
  const seen = [];
  return { seen, binding: { quickAction: async (kind, opts) => { seen.push({ kind, opts }); return new Response('%PDF-1.7 fake'); } } };
};
const DOC = { title: 'My notes', html: '<h1>Heading</h1><p>Hello <strong>world</strong></p>' };

test('free accounts are told to upgrade; nothing is rendered', async () => {
  const b = fake(), s = await setup({ BROWSER: b.binding });
  const r = await s.call('/api/pdf', { body: DOC });
  assert.equal(r.status, 402);
  assert.equal(r.body.error, 'upgrade_required');
  assert.equal(r.body.upgrade.tier, 'pro');
  assert.equal(b.seen.length, 0);
});

test('pro accounts get a PDF built from the cleaned page', async () => {
  const b = fake(), s = await setup({ BROWSER: b.binding });
  await s.setTier('alice', 'pro');
  const r = await s.call('/api/pdf', { body: { ...DOC, paper: 'a4' } });
  assert.equal(r.status, 200);
  assert.equal(r.headers.get('content-type'), 'application/pdf');
  assert.match(r.headers.get('content-disposition'), /My%20notes\.pdf/);
  assert.equal(r.headers.get('access-control-allow-origin'), 'https://site.test');
  assert.equal(new TextDecoder().decode(r.body), '%PDF-1.7 fake');
  const { kind, opts } = b.seen[0];
  assert.equal(kind, 'pdf');
  assert.equal(opts.pdfOptions.format, 'a4');
  assert.equal(opts.setJavaScriptEnabled, false);
  assert.match(opts.html, /<h1 class="doc-title">My notes<\/h1>/);
  assert.match(opts.html, /<p>Hello <strong>world<\/strong><\/p>/);
  // Everything but fonts is refused.
  const refuse = new RegExp(opts.rejectRequestPattern[0]);
  assert.ok(refuse.test('https://evil.test/x.png') && refuse.test('http://169.254.169.254/'));
  assert.ok(!refuse.test('https://fonts.gstatic.com/s/a.woff2') && !refuse.test('data:image/png;base64,AAAA'));
});

test('signed-out, empty, oversized and unconfigured requests are refused', async () => {
  const b = fake(), s = await setup({ BROWSER: b.binding });
  await s.setTier('alice', 'ultra');
  assert.equal((await s.call('/api/pdf', { body: DOC, auth: 'Bearer nope' })).status, 401);
  assert.equal((await s.call('/api/pdf', { body: { title: 'x', html: '  ' } })).status, 400);
  assert.equal((await s.call('/api/pdf', { body: { title: 'x', html: 'a'.repeat(1_500_001) } })).status, 413);
  assert.equal(b.seen.length, 0);
  const none = await setup();
  await none.setTier('alice', 'pro');
  assert.equal((await none.call('/api/pdf', { body: DOC })).status, 501);
});

test('too many exports in a minute get 429, and a failed render is a 502', async () => {
  const s = await setup({ BROWSER: fake().binding });
  await s.setTier('alice', 'pro'); s.clearRate();
  let last;
  for (let i = 0; i < 11; i++) last = await s.call('/api/pdf', { body: DOC });
  assert.equal(last.status, 429);
  const bad = await setup({ BROWSER: { quickAction: async () => new Response('boom', { status: 500 }) } });
  await bad.setTier('alice', 'pro');
  assert.equal((await bad.call('/api/pdf', { body: DOC })).status, 502);
});

test('clean() keeps formatting and removes everything that could run or load', () => {
  const ok = '<h2>T</h2><p class="ta-c">a <em>b</em> <a href="https://x.test/p?q=1&amp;r=2">l</a></p><ul><li>1</li></ul><blockquote><p>q</p><p class="doc-src">src</p></blockquote>';
  assert.equal(clean(ok).html, ok);
  const bad = [
    ['<script>alert(1)</script>x', 'x'],
    ['<p onclick="a()">x</p>', '<p>x</p>'],
    ['<img src="x" onerror="a()">y', 'y'],
    ['<img src="https://evil.test/p.png">y', 'y'],
    ['<a href="javascript:alert(1)">x</a>', '<a>x</a>'],
    ['<a href="JaVaScRiPt:alert(1)">x</a>', '<a>x</a>'],
    ['<a href="&#106;avascript:alert(1)">x</a>', '<a>x</a>'],
    ['<a href=" https://x.test">x</a>', '<a>x</a>'],
    ['<iframe src="https://evil.test"></iframe>x', 'x'],
    ['<style>p{background:url(https://evil.test)}</style>x', 'x'],
    ['<p style="background:url(https://evil.test)">x</p>', '<p>x</p>'],
    ['<svg onload="a()"><circle/></svg>x', 'x'],
    ['<script>unclosed', ''],
    ['<scr<script>ipt>alert(1)</script>', '&lt;scr'],
    ['<!-- <script> -->x', 'x'],
    ['<link rel="stylesheet" href="https://evil.test/a.css">x', 'x'],
    ['<p class="evil ta-r">x</p>', '<p class="ta-r">x</p>'],
    ['a < b', 'a &lt; b'],
  ];
  for (const [input, want] of bad) assert.equal(clean(input).html, want, input);
  const png = 'data:image/png;base64,iVBORw0KGgo=';
  assert.equal(clean(`<img src="${png}" alt='a "b"'>`).html, `<img src="${png}" alt="a &quot;b&quot;">`);
  assert.equal(clean('<img src="data:image/svg+xml;base64,PHN2Zz4=">').html, '');
  assert.equal(clean('<p>open <b>never closed').html, '<p>open <b>never closed</b></p>');
  assert.equal(clean('</div></p>stray').html, 'stray');
});

test('the page escapes the title', () => {
  const html = page('<script>x</script> & co', '<p>x</p>');
  assert.ok(!html.includes('<script>x'));
  assert.match(html, /&lt;script&gt;x&lt;\/script&gt; &amp; co/);
});

test('documents are saved like notes: one row each, counted in storage, removable', async () => {
  const s = await setup();
  const doc = { title: 'A', html: '<p>hello</p>', updatedAt: 1 };
  assert.equal((await s.call('/api/db', { body: { op: 'set', path: 'documents/d1', value: doc } })).status, 200);
  assert.deepEqual((await s.call('/api/db', { body: { op: 'get', path: 'documents' } })).body.value, { d1: doc });
  const rows = s.env.DB.sql.prepare("SELECT path FROM data WHERE user_id = 'alice'").all().map(r => r.path);
  assert.deepEqual(rows, ['documents/d1']);
  const big = { title: 'B', html: 'x'.repeat(2_000_000) };
  assert.equal((await s.call('/api/db', { body: { op: 'set', path: 'documents/d2', value: big } })).status, 413);
  await s.call('/api/db', { body: { op: 'remove', path: 'documents/d1' } });
  assert.equal((await s.call('/api/db', { body: { op: 'get', path: 'documents' } })).body.value, null);
});

test('tables, colors, fonts and page breaks survive; their loopholes do not', () => {
  const ok = '<table><thead><tr><th>A</th></tr></thead><tbody><tr><td class="tc-red">1</td></tr></tbody></table><p><span class="f-mono tc-blue">x</span></p><hr class="pb">';
  assert.equal(clean(ok).html, ok);
  assert.equal(clean('<table onclick="a()" style="width:9px" background="https://evil.test/a.png"><tr><td colspan="9999" style="x:y">1</td></tr></table>').html, '<table><tr><td>1</td></tr></table>');
  assert.equal(clean('<span style="color:red" class="evil f-sans">x</span>').html, '<span class="f-sans">x</span>');
  assert.equal(clean('<td>cell</td>').html, '<td>cell</td>'); // stray cells are harmless text-level markup
});

test('cover page, contents list and header/footer follow the options', async () => {
  const b = fake(), s = await setup({ BROWSER: b.binding });
  await s.setTier('alice', 'pro');
  const body = { title: 'Fox <Book>', html: '<h1>One</h1><p>a</p><h2>Two &amp; <em>more</em></h2><h3></h3><p>b</p>',
    options: { cover: { subtitle: 'A <study>', author: 'Ana', date: 'December 20, 2026', junk: 1 }, toc: true, header: true, pageNumbers: false } };
  assert.equal((await s.call('/api/pdf', { body })).status, 200);
  const { opts } = b.seen[0];
  assert.match(opts.html, /<section class="cover">[\s\S]*<h1 class="cover-title">Fox &lt;Book&gt;<\/h1>/);
  assert.match(opts.html, /A &lt;study&gt;/);
  assert.match(opts.html, /Ana {2}·\s{2}December 20, 2026/);
  assert.ok(!opts.html.includes('class="doc-title"'), 'the cover replaces the plain title');
  assert.match(opts.html, /<nav class="toc"><h2>Contents<\/h2><ol><li class="l1"><a href="#s1">One<\/a><\/li><li class="l2"><a href="#s2">Two &amp; more<\/a><\/li><\/ol><\/nav>/);
  assert.match(opts.html, /<h1 id="s1">One<\/h1>/);
  assert.match(opts.html, /<h2 id="s2">Two &amp; <em>more<\/em><\/h2>/);
  assert.match(opts.pdfOptions.headerTemplate, /Fox &lt;Book&gt;/);
  assert.ok(!opts.pdfOptions.footerTemplate.includes('pageNumber'));
  assert.equal(opts.pdfOptions.displayHeaderFooter, true);
});

test('with no options: plain title, page numbers, no header, no contents', async () => {
  const b = fake(), s = await setup({ BROWSER: b.binding });
  await s.setTier('alice', 'pro');
  await s.call('/api/pdf', { body: DOC });
  const { opts } = b.seen[0];
  assert.match(opts.html, /class="doc-title"/);
  assert.ok(!opts.html.includes('class="toc"') && !opts.html.includes('class="cover"'));
  assert.match(opts.pdfOptions.footerTemplate, /pageNumber/);
  assert.equal(opts.pdfOptions.headerTemplate, '<div></div>');
  const off = fake(), t = await setup({ BROWSER: off.binding });
  await t.setTier('alice', 'pro');
  await t.call('/api/pdf', { body: { ...DOC, options: { pageNumbers: false } } });
  assert.equal(off.seen[0].opts.pdfOptions.displayHeaderFooter, false);
  // junk options are ignored, not trusted
  const bad = fake(), u = await setup({ BROWSER: bad.binding });
  await u.setTier('alice', 'pro');
  assert.equal((await u.call('/api/pdf', { body: { ...DOC, options: 'x' } })).status, 200);
  assert.equal((await u.call('/api/pdf', { body: { ...DOC, options: { cover: 5, toc: 'yes' } } })).status, 200);
  assert.ok(!bad.seen[1].opts.html.includes('class="toc"') && !bad.seen[1].opts.html.includes('class="cover"'));
});

test('paper names are the lowercase ones the renderer accepts', async () => {
  const b = fake(), s = await setup({ BROWSER: b.binding });
  await s.setTier('alice', 'pro'); s.clearRate();
  await s.call('/api/pdf', { body: DOC });                          // no choice: letter
  await s.call('/api/pdf', { body: { ...DOC, paper: 'a4' } });
  await s.call('/api/pdf', { body: { ...DOC, paper: 'Tabloid!' } }); // unknown: letter
  assert.deepEqual(b.seen.map(x => x.opts.pdfOptions.format), ['letter', 'a4', 'letter']);
});

test('when the renderer itself is rate limited the user is told to wait', async () => {
  const s = await setup({ BROWSER: { quickAction: async () => new Response('slow down', { status: 429 }) } });
  await s.setTier('alice', 'pro');
  const r = await s.call('/api/pdf', { body: DOC });
  assert.equal(r.status, 429);
  assert.equal(r.body.error, 'busy');
});
