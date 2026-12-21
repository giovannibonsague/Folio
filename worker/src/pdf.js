/* © 2026 Fabliau. All rights reserved. Copying, modifying or redistributing this code or design without written permission is not allowed. */
// PDF export of a document: the HTML is cleaned here (this is the only copy that counts), laid out on a paper
// template, and printed by Cloudflare's headless Chrome (Browser Rendering), so the file has real, selectable text.
import { ApiError } from './util.js';
import { upgradeFor } from './quota.js';

export const MAX_HTML = 1_500_000;
const PAPER = { letter: 'letter', a4: 'a4' }; // the renderer only accepts these exact lowercase names

// What a document may contain. Everything else is removed; the text inside an unknown tag stays.
const TAGS = new Set(['p', 'br', 'h1', 'h2', 'h3', 'h4', 'strong', 'b', 'em', 'i', 'u', 's', 'ul', 'ol', 'li', 'blockquote', 'a', 'img', 'hr', 'pre', 'code', 'cite', 'sub', 'sup', 'span', 'table', 'thead', 'tbody', 'tr', 'th', 'td']);
const VOID = new Set(['br', 'hr', 'img']);
const CLASSES = new Set(['ta-c', 'ta-r', 'ta-j', 'doc-src', 'pb', 'tc-gold', 'tc-red', 'tc-green', 'tc-blue', 'tc-gray', 'f-serif', 'f-sans', 'f-mono']);
// These are removed together with everything inside them.
const DROP = 'script|style|iframe|frame|frameset|object|embed|noscript|template|svg|math|textarea|title|head|select|button|form|audio|video|canvas';

const escText = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
// Attribute values arrive already as HTML text (entities and all), so only the characters that could end the value are escaped.
const escAttr = s => String(s).replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

function attributes(tag, raw) {
  const out = [];
  const seen = new Set();
  for (const m of raw.matchAll(/([a-zA-Z_:][-a-zA-Z0-9_:.]*)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g)) {
    const name = m[1].toLowerCase(), value = m[2] ?? m[3] ?? m[4] ?? '';
    if (seen.has(name)) continue;
    seen.add(name);
    if (name === 'class') {
      const keep = value.split(/\s+/).filter(c => CLASSES.has(c));
      if (keep.length) out.push(`class="${keep.join(' ')}"`);
    } else if (tag === 'a' && name === 'href') {
      // Exact start only: anything dressed up (entities, spaces, odd casing of the scheme) is dropped.
      if (/^(https?:\/\/|mailto:)[^\s"'<>`\\]*$/i.test(value) && value.length < 2000) out.push(`href="${escAttr(value)}"`);
    } else if (tag === 'img' && name === 'src') {
      if (/^data:image\/(png|jpeg|gif|webp);base64,[A-Za-z0-9+/=]+$/.test(value)) out.push(`src="${value}"`);
    } else if (tag === 'img' && name === 'alt') out.push(`alt="${escAttr(value.slice(0, 300))}"`);
  }
  return out;
}

export function clean(input) {
  let html = String(input ?? '').replace(/\0/g, '');
  html = html.replace(/<!--[\s\S]*?(-->|$)/g, '');
  // Whole elements that are never kept, then any that were left open at the end.
  const closed = new RegExp(`<(${DROP})\\b[^>]*>[\\s\\S]*?<\\/\\1\\s*>`, 'gi');
  for (let prev; prev !== html;) { prev = html; html = html.replace(closed, ''); }
  html = html.replace(new RegExp(`<(${DROP})\\b[\\s\\S]*$`, 'i'), '');

  const out = [], stack = [];
  let hasImg = false;
  for (const m of html.matchAll(/<(\/?)([a-zA-Z][a-zA-Z0-9]*)((?:"[^"]*"|'[^']*'|[^'">])*)>|<|[^<]+/g)) {
    if (m[2] === undefined) { out.push(m[0] === '<' ? '&lt;' : m[0].replace(/>/g, '&gt;')); continue; }
    const tag = m[2].toLowerCase();
    if (!TAGS.has(tag)) continue;
    if (m[1]) {
      const at = stack.lastIndexOf(tag);
      if (at < 0 || VOID.has(tag)) continue;
      while (stack.length > at) out.push(`</${stack.pop()}>`);
      continue;
    }
    const attrs = attributes(tag, m[3]);
    if (tag === 'img') { if (!attrs.some(a => a.startsWith('src='))) continue; hasImg = true; }
    out.push(`<${tag}${attrs.length ? ' ' + attrs.join(' ') : ''}>`);
    if (!VOID.has(tag)) stack.push(tag);
  }
  while (stack.length) out.push(`</${stack.pop()}>`);
  return { html: out.join(''), hasImg };
}

const CSS = `
*{box-sizing:border-box}
html{-webkit-print-color-adjust:exact;print-color-adjust:exact}
body{margin:0;font:11.5pt/1.62 'Newsreader',Georgia,'Times New Roman',serif;color:#1c1a17;hyphens:auto;overflow-wrap:break-word;orphans:3;widows:3}
.doc-title{font-weight:500;font-size:27pt;line-height:1.18;letter-spacing:-.01em;margin:0 0 .35em}
.doc-rule{border:0;border-top:1px solid #cfc8bb;margin:0 0 1.4em}
h1,h2,h3,h4{font-weight:500;line-height:1.25;margin:1.5em 0 .45em;break-after:avoid}
h1{font-size:20pt}h2{font-size:16pt}h3{font-size:13pt}h4{font-size:11.5pt;font-style:italic}
p{margin:0 0 .85em}
ul,ol{margin:0 0 .9em;padding-left:1.5em}li{margin:.2em 0}
blockquote{margin:1.1em 0;padding:.2em 0 .2em 1.1em;border-left:2.5pt solid #b08a4a;font-style:italic;color:#3b372f;break-inside:avoid}
blockquote p{margin:0 0 .4em}
.doc-src{font-size:9.5pt;font-style:normal;color:#6c6558;letter-spacing:.02em}
a{color:#7a5a22;text-decoration:underline;text-decoration-thickness:.5pt}
img{max-width:100%;height:auto;break-inside:avoid;display:block;margin:1em auto}
pre,code{font-family:'JetBrains Mono',Consolas,'Courier New',monospace;font-size:9.5pt}
pre{background:#f4f0e8;padding:.8em 1em;border-radius:3pt;white-space:pre-wrap;break-inside:avoid}
hr{border:0;border-top:1px solid #cfc8bb;margin:1.6em 0}
.ta-c{text-align:center}.ta-r{text-align:right}.ta-j{text-align:justify}
.tc-gold{color:#9a6a14}.tc-red{color:#b3261e}.tc-green{color:#2e7d4f}.tc-blue{color:#2f5d9e}.tc-gray{color:#6c6558}
.f-serif{font-family:'Newsreader',Georgia,'Times New Roman',serif}
.f-sans{font-family:'Plus Jakarta Sans',Helvetica,Arial,sans-serif}
.f-mono{font-family:'JetBrains Mono',Consolas,'Courier New',monospace;font-size:.92em}
hr.pb{border:0;height:0;margin:0;break-after:page}
table{width:100%;border-collapse:collapse;margin:1em 0;font-size:10.5pt;line-height:1.5;break-inside:auto}
tr{break-inside:avoid}
th,td{border:.6pt solid #cfc8bb;padding:.4em .65em;vertical-align:top;text-align:left}
th{background:#f4f0e8;font-weight:600}
.cover{min-height:225mm;display:flex;flex-direction:column;justify-content:center;break-after:page}
.cover-rule{width:44pt;border:0;border-top:2.5pt solid #b08a4a;margin:0 0 22pt}
.cover-title{font-weight:500;font-size:38pt;line-height:1.12;letter-spacing:-.015em;margin:0 0 14pt}
.cover-sub{font-size:16pt;line-height:1.4;color:#4a463d;margin:0 0 30pt;font-style:italic}
.cover-meta{font-size:11pt;letter-spacing:.04em;color:#6c6558;margin:0}
.toc{break-after:page}
.toc h2{margin-top:0}
.toc ol{list-style:none;padding:0;margin:0}
.toc li{margin:.35em 0;font-size:11.5pt}
.toc li.l2{padding-left:1.4em;font-size:10.5pt}.toc li.l3{padding-left:2.8em;font-size:10pt;color:#4a463d}
.toc a{color:inherit;text-decoration:none}
`;

const decode = t => t.replace(/&nbsp;/g, ' ').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#0?39;/g, "'").replace(/&amp;/g, '&');
const plain = html => decode(html.replace(/<[^>]*>/g, '')).replace(/\s+/g, ' ').trim();
const short = (v, n) => (typeof v === 'string' ? v : '').replace(/[\u0000-\u001f]+/g, ' ').trim().slice(0, n);

// Gives the headings ids (so the contents list can link to them) and returns the entries.
export function headings(html) {
  const found = [];
  const out = html.replace(/<h([1-3])>([\s\S]*?)<\/h\1>/g, (_, level, inner) => {
    const text = plain(inner);
    if (!text) return `<h${level}>${inner}</h${level}>`;
    const id = 's' + (found.length + 1);
    found.push({ id, level: +level, text });
    return `<h${level} id="${id}">${inner}</h${level}>`;
  });
  return { html: out, found };
}

export function page(title, body, opts = {}) {
  const t = escText(String(title || 'Untitled document').slice(0, 200));
  let main = body, lead = '';
  const { cover } = opts;
  if (cover) {
    const meta = [cover.author, cover.date].filter(Boolean).map(escText).join('  ·  ');
    lead += `<section class="cover"><hr class="cover-rule"><h1 class="cover-title">${t}</h1>${cover.subtitle ? `<p class="cover-sub">${escText(cover.subtitle)}</p>` : ''}${meta ? `<p class="cover-meta">${meta}</p>` : ''}</section>`;
  }
  if (opts.toc) {
    const { html, found } = headings(body);
    main = html;
    if (found.length) lead += `<nav class="toc"><h2>Contents</h2><ol>${found.map(h => `<li class="l${h.level}"><a href="#${h.id}">${escText(h.text)}</a></li>`).join('')}</ol></nav>`;
  }
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${t}</title>
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Newsreader:ital,opsz,wght@0,6..72,400..600;1,6..72,400..500&family=Plus+Jakarta+Sans:wght@400;600&family=JetBrains+Mono:wght@400&display=swap">
<style>${CSS}</style></head><body>${lead}${cover ? '' : `<h1 class="doc-title">${t}</h1><hr class="doc-rule">`}${main}</body></html>`;
}

const fileName = title => (String(title || '').replace(/[^\p{L}\p{N} ._-]+/gu, '').trim().slice(0, 80) || 'Document') + '.pdf';

// `limit` is called once per export; it throws when the user has sent too many.
export async function renderPdf(env, account, body, limit = async () => {}) {
  if (account.tier === 'free')
    throw new ApiError(402, 'upgrade_required', 'PDF export is included with the Pro plan.', { upgrade: upgradeFor(account.tier) });
  if (!env.BROWSER?.quickAction) throw new ApiError(501, 'pdf_unavailable', 'PDF export is not set up on this server yet.');
  const { title, html, paper, options } = body || {};
  if (typeof html !== 'string' || !html.trim()) throw new ApiError(400, 'invalid_request', 'There is nothing to export.');
  if (html.length > MAX_HTML) throw new ApiError(413, 'too_large', 'That document is too large to export.');
  await limit();
  const o = options && typeof options === 'object' ? options : {};
  const cover = o.cover && typeof o.cover === 'object'
    ? { subtitle: short(o.cover.subtitle, 200), author: short(o.cover.author, 100), date: short(o.cover.date, 40) } : null;
  const doc = page(title, clean(html).html, { cover, toc: o.toc === true });
  const numbers = o.pageNumbers !== false, running = o.header === true;
  const res = await env.BROWSER.quickAction('pdf', {
    html: doc,
    setJavaScriptEnabled: false, // nothing in a document needs it, and then nothing in one can run
    // Only the page's own fonts may be fetched; every other address is refused, images are inline.
    rejectRequestPattern: ['^(?!data:|about:|https://fonts\\.(googleapis|gstatic)\\.com/).*'],
    gotoOptions: { waitUntil: 'networkidle0', timeout: 20000 },
    pdfOptions: {
      format: PAPER[paper] || PAPER.letter,
      margin: { top: '22mm', bottom: '24mm', left: '23mm', right: '23mm' },
      printBackground: true,
      displayHeaderFooter: numbers || running,
      headerTemplate: running
        ? `<div style="width:100%;box-sizing:border-box;padding:0 23mm;font:8pt Georgia,serif;color:#8a8478;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${escText(String(title || 'Untitled document').slice(0, 120))}</div>`
        : '<div></div>',
      footerTemplate: numbers
        ? '<div style="width:100%;text-align:center;font:8pt Georgia,serif;color:#8a8478"><span class="pageNumber"></span> / <span class="totalPages"></span></div>'
        : '<div></div>',
      outline: true, // bookmarks from the headings
      tagged: true,  // structure for screen readers
    },
  });
  if (res.status === 429) throw new ApiError(429, 'busy', 'PDF export is busy right now. Try again in a minute.');
  if (!res.ok) {
    console.error('PDF render failed', res.status, (await res.text()).slice(0, 300));
    throw new ApiError(502, 'pdf_failed', "Couldn't make the PDF. Try again in a moment.");
  }
  return new Response(res.body, { headers: {
    'content-type': 'application/pdf',
    'cache-control': 'no-store',
    'content-disposition': `attachment; filename*=UTF-8''${encodeURIComponent(fileName(title))}`,
  } });
}
