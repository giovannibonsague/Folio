/* © 2026 Fabliau. All rights reserved. Copying, modifying or redistributing this code or design without written permission is not allowed. */
// Reader extras for PDFs: highlights that snap to text, and translation drawn over the page.
(() => {
const wrapOf = n => document.getElementById('page-wrap-' + n);
function layer(wrap, cls, before) {
  let l = wrap.querySelector('.' + cls);
  if (!l) {
    l = document.createElement('div');
    l.className = cls;
    wrap.insertBefore(l, wrap.querySelector(before));
  }
  return l;
}

// ── Highlights ──
const listOf = n => Object.values(annotations?.[n]?.highlights || {});
const modeLang = n => wrapOf(n)?.classList.contains('translated') ? tr.lang : '';
function drawHighlights(n) {
  const wrap = wrapOf(n);
  if (!wrap) return;
  const l = layer(wrap, 'pdf-hl-layer', '.pdf-page-draw');
  wrap.insertBefore(l, wrap.querySelector('.pdf-page-draw')); // stays above any translated text
  l.replaceChildren(...listOf(n).filter(h => (h.lang || '') === modeLang(n)).flatMap(h => h.rects.map(r => {
    const box = document.createElement('i');
    box.style.cssText = `left:${r.x * 100}%;top:${r.y * 100}%;width:${r.w * 100}%;height:${r.h * 100}%;background:${h.color}`;
    return box;
  })));
}
// Pass keep=false while an eraser drag is still going; the drag is recorded once at the end.
function savePage(n, list, keep = true) {
  window.FolioHistory?.ensure(n);
  annotations[n] = { ...(annotations[n] || {}), highlights: list };
  drawHighlights(n);
  if (keep) window.FolioHistory?.commit(n);
}
const sameLine = (a, b) => Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > Math.min(a.bottom - a.top, b.bottom - b.top) * .5;
// Highlight boxes are stored as fractions of the page; the geometry is done in pixels.
const toPx = (r, box) => ({ left: r.x * box.width, right: (r.x + r.w) * box.width, top: r.y * box.height, bottom: (r.y + r.h) * box.height });
const toPart = (l, box) => ({ x: l.left / box.width, y: l.top / box.height, w: (l.right - l.left) / box.width, h: (l.bottom - l.top) / box.height });
const touching = (a, b) => sameLine(a, b) && Math.max(a.left, b.left) - Math.min(a.right, b.right) <= (a.bottom - a.top) * .9;
// Removes the covered parts from a set of boxes, dropping slivers.
function subtract(boxes, covers) {
  for (const c of covers) {
    boxes = boxes.flatMap(b => {
      if (!sameLine(b, c) || c.right <= b.left || c.left >= b.right) return [b];
      return [{ ...b, right: c.left }, { ...b, left: c.right }].filter(p => p.right - p.left > (b.bottom - b.top) * .35);
    });
  }
  return boxes;
}
// Joins boxes that overlap or sit side by side on the same line.
function join(boxes) {
  const out = [];
  for (let box of boxes.slice().sort((a, b) => a.top - b.top || a.left - b.left)) {
    for (let i = out.findIndex(o => touching(o, box)); i >= 0; i = out.findIndex(o => touching(o, box))) {
      const o = out.splice(i, 1)[0];
      box = { left: Math.min(o.left, box.left), right: Math.max(o.right, box.right), top: Math.min(o.top, box.top), bottom: Math.max(o.bottom, box.bottom) };
    }
    out.push(box);
  }
  return out;
}
const textRoot = wrap => wrap.querySelector(wrap.classList.contains('translated') ? '.pdf-trans-layer' : '.pdf-text-layer');
function words(root) {
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT), found = [];
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    for (const m of node.data.matchAll(/\S+/g)) {
      const range = document.createRange();
      range.setStart(node, m.index); range.setEnd(node, m.index + m[0].length);
      found.push({ text: m[0], rects: [...range.getClientRects()] });
    }
  }
  return found;
}
// The text sitting under a highlight's boxes, in reading order.
function textUnder(wrap, boxes) {
  const page = wrap.getBoundingClientRect(), root = textRoot(wrap);
  if (!root) return '';
  return words(root).filter(w => w.rects.some(r => {
    const x = r.left + r.width / 2 - page.left, y = r.top + r.height / 2 - page.top;
    return boxes.some(b => x >= b.left && x <= b.right && y >= b.top && y <= b.bottom);
  })).map(w => w.text).join(' ').slice(0, 2000);
}
function addHighlight(wrap, rects, text, color) {
  const n = +wrap.dataset.page, box = wrap.getBoundingClientRect(), lang = modeLang(n);
  const list = listOf(n), here = list.filter(h => (h.lang || '') === lang);
  const wanted = rects.map(r => ({ left: r.left - box.left, right: r.right - box.left, top: r.top - box.top, bottom: r.bottom - box.top }));
  // Another colour already there stays as it is; only the unmarked parts are added.
  let fresh = subtract(wanted, here.filter(h => h.color !== color).flatMap(h => h.rects.map(r => toPx(r, box))));
  const same = here.filter(h => h.color === color);
  if (!subtract(fresh, same.flatMap(h => h.rects.map(r => toPx(r, box)))).length) { toast('Already highlighted'); return false; }
  const joined = new Set();
  let boxes = fresh;
  for (let grew = true; grew;) {
    grew = false;
    for (const h of same) {
      if (joined.has(h)) continue;
      const theirs = h.rects.map(r => toPx(r, box));
      if (theirs.some(t => boxes.some(b => touching(t, b)))) { joined.add(h); boxes = boxes.concat(theirs); grew = true; }
    }
  }
  boxes = join(boxes);
  const whole = joined.size || boxes.length !== wanted.length ? textUnder(wrap, boxes) || text : text;
  const highlight = { id: [...joined][0]?.id || 'h' + Date.now() + n, text: whole.slice(0, 2000), color, rects: boxes.map(b => toPart(b, box)), createdAt: Date.now(), ...(lang ? { lang } : {}) };
  const notes = [...joined].map(h => h.note).filter(Boolean);
  if (notes.length) highlight.note = notes.join('\n');
  savePage(n, [...list.filter(h => !joined.has(h)), highlight]);
  return true;
}
// Rubs out the highlighted word under the pointer.
function eraseAt(x, y) {
  const wrap = document.elementsFromPoint(x, y).find(e => e.classList.contains('pdf-page-wrap'));
  if (!wrap) return null;
  const n = +wrap.dataset.page, box = wrap.getBoundingClientRect(), lang = modeLang(n);
  const px = x - box.left, py = y - box.top, reach = 6;
  const hit = listOf(n).find(h => (h.lang || '') === lang && h.rects.map(r => toPx(r, box)).some(r => px >= r.left - reach && px <= r.right + reach && py >= r.top - 2 && py <= r.bottom + 2));
  if (!hit) return null;
  const root = textRoot(wrap);
  const word = root && words(root).flatMap(w => w.rects).find(r => x >= r.left - reach && x <= r.right + reach && y >= r.top && y <= r.bottom);
  const cut = word ? { left: word.left - box.left - 1, right: word.right - box.left + 1, top: word.top - box.top, bottom: word.bottom - box.top }
    : { left: px - 12, right: px + 12, top: py - 2, bottom: py + 2 };
  const left = subtract(hit.rects.map(r => toPx(r, box)), [cut]);
  const rest = listOf(n).filter(h => h !== hit);
  if (left.length) rest.push({ ...hit, rects: left.map(b => toPart(b, box)), text: textUnder(wrap, left) || hit.text });
  savePage(n, rest, false);
  return n;
}
// Joins the pieces of a selection into one box per line of text.
function mergeLines(rects) {
  const lines = [];
  for (const r of rects.sort((a, b) => a.top - b.top || a.left - b.left)) {
    const line = lines.find(l => Math.abs((l.top + l.bottom) / 2 - (r.top + r.bottom) / 2) < Math.min(l.bottom - l.top, r.height) * .6
      && r.left - l.right < r.height * 2 && l.left - r.right < r.height * 2);
    if (!line) lines.push({ left: r.left, right: r.right, top: r.top, bottom: r.bottom });
    else Object.assign(line, { left: Math.min(line.left, r.left), right: Math.max(line.right, r.right), top: Math.min(line.top, r.top), bottom: Math.max(line.bottom, r.bottom) });
  }
  return lines;
}
function readSelection(range, root) {
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT);
  const rects = [];
  let text = '';
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    if (!range.intersectsNode(node)) continue;
    if (node.nodeType === 1) { if (node.matches('br,.tr-block')) text += ' '; continue; }
    const from = node === range.startContainer ? range.startOffset : 0;
    const to = node === range.endContainer ? range.endOffset : node.length;
    if (to <= from) continue;
    const part = document.createRange();
    part.setStart(node, from); part.setEnd(node, to);
    text += part.toString();
    if (part.toString().trim()) rects.push(...[...part.getClientRects()].filter(r => r.width > 1 && r.height > 1));
  }
  return { rects, text: text.replace(/\s+/g, ' ').trim() };
}
// Widens a selection to whole words, so highlights never start or stop mid-word.
function wholeWords(selected) {
  const range = selected.cloneRange(), inWord = c => c !== undefined && /[\p{L}\p{N}'’-]/u.test(c);
  const { startContainer: a, endContainer: b } = range;
  if (a.nodeType === 3) { let i = range.startOffset; while (i > 0 && inWord(a.data[i]) && inWord(a.data[i - 1])) i--; range.setStart(a, i); }
  if (b.nodeType === 3) { let i = range.endOffset; while (i > 0 && i < b.length && inWord(b.data[i - 1]) && inWord(b.data[i])) i++; range.setEnd(b, i); }
  return range;
}
function highlightSelection() {
  const sel = getSelection();
  if (!sel?.rangeCount || sel.isCollapsed || activeFileType !== 'pdf') return false;
  const range = wholeWords(sel.getRangeAt(0));
  let made = 0, handled = 0;
  for (const wrap of document.querySelectorAll('#vca .pdf-page-wrap')) {
    if (!range.intersectsNode(wrap)) continue;
    const root = wrap.querySelector(wrap.classList.contains('translated') ? '.pdf-trans-layer' : '.pdf-text-layer');
    if (!root) continue;
    const { rects, text } = readSelection(range, root);
    if (!rects.length || !text) continue;
    if (addHighlight(wrap, mergeLines(rects), text, drawColor || '#ffd632')) made++;
    handled++;
  }
  return handled > 0;
}
doTextHighlight = () => {
  if (activeFileType !== 'pdf') toast('Highlighting selected text works on PDFs');
  else if (!highlightSelection()) toast('Select some text first');
  dismissSelToolbar();
};
const basicToolbar = showSelectionToolbar;
showSelectionToolbar = sel => {
  if (activeTool !== 'highlight') return basicToolbar(sel);
  highlightSelection();
  dismissSelToolbar();
};
const allHighlights = () => Object.keys(annotations || {}).map(Number).filter(Boolean)
  .flatMap(n => listOf(n).map(h => ({ ...h, page: n }))).sort((a, b) => a.page - b.page || a.rects[0].y - b.rects[0].y);

function closePop() { document.getElementById('hl-pop')?.remove(); }
// A margin note kept on a highlight; an empty one removes it, Cancel leaves it alone.
const askNote = old => prompt('Margin note for this highlight', old || '')?.trim().slice(0, 2000) ?? null;
const withNote = ({ note: _, ...h }, note) => note ? { ...h, note } : h;
document.getElementById('vca').addEventListener('click', e => {
  closePop();
  const wrap = e.target.closest('.pdf-page-wrap');
  if (!wrap || !getSelection().isCollapsed || (activeTool && activeTool !== 'highlight')) return;
  const box = wrap.getBoundingClientRect(), x = (e.clientX - box.left) / box.width, y = (e.clientY - box.top) / box.height;
  const n = +wrap.dataset.page;
  const hit = listOf(n).find(h => (h.lang || '') === modeLang(n) && h.rects.some(r => x >= r.x && x <= r.x + r.w && y >= r.y && y <= r.y + r.h));
  if (!hit) return;
  const pop = document.createElement('div');
  pop.id = 'hl-pop';
  const button = (label, act) => { const b = document.createElement('button'); b.textContent = label; b.onclick = () => { closePop(); act(); }; pop.append(b); };
  button('Ask AI', () => window.FolioAI?.attach({ ...hit, page: n }));
  button(hit.note ? 'Edit note' : 'Note', () => {
    const note = askNote(hit.note);
    if (note !== null) savePage(n, listOf(n).map(h => h.id === hit.id ? withNote(h, note) : h));
  });
  button('Copy', () => navigator.clipboard?.writeText(hit.text).then(() => toast('Copied')).catch(() => {}));
  button('Remove', () => savePage(n, listOf(n).filter(h => h.id !== hit.id)));
  document.body.append(pop);
  pop.style.left = Math.max(8, Math.min(e.clientX - pop.offsetWidth / 2, innerWidth - pop.offsetWidth - 8)) + 'px';
  pop.style.top = Math.max(8, e.clientY - pop.offsetHeight - 12) + 'px';
});
document.getElementById('vca').addEventListener('scroll', closePop);
const basicClear = clearAnnos;
clearAnnos = async () => { const n = pdfPage; await basicClear(); if (activeFileType === 'pdf') drawHighlights(n); };

// ── Translation over the page ──
const tr = { on: false, lang: 'es', run: 0, translate: null, queue: Promise.resolve(), pending: new Set(), cache: new Map() };

// Groups pdf.js text pieces into lines, then paragraphs, measured at 100% zoom.
function paragraphs(content, viewport) {
  const pieces = content.items.filter(i => i.str).map(i => {
    const t = pdfjsLib.Util.transform(viewport.transform, i.transform);
    return { str: i.str, x: t[4], y: t[5], w: i.width, size: Math.hypot(t[2], t[3]), font: i.fontName, flat: Math.abs(t[1]) < .01 && t[0] > 0 };
  }).filter(p => p.flat && p.size > 1).sort((a, b) => a.y - b.y || a.x - b.x);
  const rows = [];
  for (const p of pieces) {
    let row = rows.find(r => Math.abs(r.y - p.y) < p.size * .45);
    if (!row) rows.push(row = { y: p.y, pieces: [] });
    row.pieces.push(p);
  }
  const lines = [];
  for (const row of rows) {
    let line = null;
    for (const p of row.pieces.sort((a, b) => a.x - b.x)) {
      const blank = !p.str.trim();
      if (line && p.x - line.right < p.size * 2.5) {
        if (p.x - line.right > p.size * .18 && !/\s$/.test(line.text) && !/^\s/.test(p.str)) line.text += ' ';
        line.text += p.str;
        if (!blank) { line.right = Math.max(line.right, p.x + p.w); line.size = Math.max(line.size, p.size); }
      } else if (!blank) lines.push(line = { text: p.str, x: p.x, right: p.x + p.w, y: row.y, size: p.size, font: p.font });
    }
  }
  const blocks = [];
  for (const l of lines) {
    const b = blocks.find(b => {
      const last = b.lines[b.lines.length - 1], gap = l.y - last.y;
      if (gap <= 0 || gap > l.size * 1.75 || Math.abs(l.size - last.size) > l.size * .15) return false;
      if (l.x > b.right || l.right < b.x) return false;
      if (l.x > b.x + l.size * .9 && l.x > last.x + l.size * .9) return false; // indented: new paragraph
      return !(last.right < b.right - l.size * 4 && /[.!?:"”’]\s*$/.test(last.text));
    });
    if (b) { b.lines.push(l); b.x = Math.min(b.x, l.x); b.right = Math.max(b.right, l.right); }
    else blocks.push({ lines: [l], x: l.x, right: l.right });
  }
  return blocks.map(b => {
    const first = b.lines[0], last = b.lines[b.lines.length - 1], size = first.size;
    const text = b.lines.reduce((all, l) => /\p{L}-$/u.test(all) ? all.slice(0, -1) + l.text.trim() : `${all} ${l.text.trim()}`, '').replace(/\s+/g, ' ').trim();
    const center = b.lines.length === 1 && Math.abs((b.x + b.right) / 2 - viewport.width / 2) < size && b.x > viewport.width * .18;
    return { text, size, font: first.font, center, count: b.lines.length,
      x: b.x - size * .12, w: b.right - b.x + size * .24, y: first.y - size * .95, h: last.y - first.y + size * 1.32,
      leading: b.lines.length > 1 ? (last.y - first.y) / (b.lines.length - 1) / size : 1.2 };
  }).filter(b => /\p{L}/u.test(b.text));
}

// Closest widely available font to the one used in the PDF.
const FONTS = [
  [/times|tinos|nimbusrom|liberationserif/, 'Tinos', '"Times New Roman",Tinos,serif'],
  [/arial|helvetica|nimbussan|liberationsans|arimo/, 'Arimo', 'Arial,Arimo,Helvetica,sans-serif'],
  [/calibri|carlito/, 'Carlito', 'Calibri,Carlito,sans-serif'],
  [/cambria|caladea/, 'Caladea', 'Cambria,Caladea,serif'],
  [/courier|consol|mono|cousine|typewriter/, 'Cousine', '"Courier New",Cousine,monospace'],
  [/garamond/, 'EB Garamond', 'Garamond,"EB Garamond",serif'],
  [/georgia|gelasio/, 'Gelasio', 'Georgia,Gelasio,serif'],
  [/verdana|tahoma|dejavusans|opensans|segoe/, 'Open Sans', 'Verdana,"Open Sans",sans-serif'],
  [/minion|crimson|sabon|palatino|pagella/, 'Crimson Text', '"Palatino Linotype","Crimson Text",serif'],
  [/baskerville|century|bookman|caslon/, 'Libre Baskerville', '"Libre Baskerville",serif'],
  [/cmr|cmbx|cmti|lmroman|computermodern|stix/, 'STIX Two Text', '"STIX Two Text",serif'],
  [/roboto/, 'Roboto', 'Roboto,sans-serif'], [/lato/, 'Lato', 'Lato,sans-serif'],
  [/montserrat|gotham/, 'Montserrat', 'Montserrat,sans-serif'], [/merriweather/, 'Merriweather', 'Merriweather,serif'],
  [/lora/, 'Lora', 'Lora,serif'], [/sourcesans|myriad|frutiger/, 'Source Sans 3', '"Source Sans 3",sans-serif'],
];
const requested = new Set();
function matchFont(page, content, id) {
  let name = '';
  try { name = page.commonObjs.get(id)?.name || ''; } catch { /* font details not ready */ }
  const key = name.replace(/^[A-Z]{6}\+/, '').toLowerCase().replace(/[\s_]/g, '');
  const generic = content.styles[id]?.fontFamily || 'serif';
  const found = FONTS.find(f => f[0].test(key)) || (generic === 'monospace' ? FONTS[4] : generic === 'sans-serif' ? FONTS[1] : FONTS[0]);
  if (!requested.has(found[1])) {
    requested.add(found[1]);
    const link = document.createElement('link');
    link.rel = 'stylesheet';
    link.href = `https://fonts.googleapis.com/css2?family=${encodeURIComponent(found[1])}:ital,wght@0,400;0,700;1,400;1,700&display=swap`;
    document.head.append(link);
  }
  return { family: found[2], weight: /bold|black|heavy|semib|demi|cmbx/.test(key) ? 700 : 400, style: /italic|oblique|cmti/.test(key) ? 'italic' : 'normal' };
}

// Reads the paper and ink colours from the rendered page.
function colours(canvas, wrap, box) {
  const k = canvas.width / parseFloat(wrap.style.width);
  const x = Math.max(0, Math.floor(box.x * k)), y = Math.max(0, Math.floor(box.y * k));
  const w = Math.max(1, Math.min(canvas.width - x, Math.ceil(box.w * k))), h = Math.max(1, Math.min(canvas.height - y, Math.ceil(box.h * k)));
  const data = canvas.getContext('2d').getImageData(x, y, w, h).data;
  const step = 4 * Math.max(1, Math.floor(w * h / 4000)), buckets = new Map(), pixels = [];
  for (let i = 0; i < data.length; i += step) {
    const p = [data[i], data[i + 1], data[i + 2]], key = (p[0] >> 4) << 8 | (p[1] >> 4) << 4 | p[2] >> 4;
    const b = buckets.get(key) || buckets.set(key, { n: 0, sum: [0, 0, 0] }).get(key);
    b.n++; p.forEach((v, c) => b.sum[c] += v); pixels.push(p);
  }
  const top = [...buckets.values()].sort((a, b) => b.n - a.n)[0];
  const bg = top.sum.map(v => Math.round(v / top.n));
  const far = pixels.map(p => ({ p, d: Math.hypot(p[0] - bg[0], p[1] - bg[1], p[2] - bg[2]) })).filter(q => q.d > 70).sort((a, b) => b.d - a.d);
  const ink = far.slice(0, Math.ceil(far.length / 3));
  const fg = ink.length ? [0, 1, 2].map(c => Math.round(ink.reduce((s, q) => s + q.p[c], 0) / ink.length))
    : bg[0] * .3 + bg[1] * .6 + bg[2] * .1 > 128 ? [20, 20, 20] : [235, 235, 235];
  return { bg: `rgb(${bg})`, fg: `rgb(${fg})` };
}

// The browser's own translator is free and unlimited where it exists; otherwise MyMemory.
async function translator(lang) {
  const pair = { sourceLanguage: 'en', targetLanguage: lang };
  try {
    if ('Translator' in self && await Translator.availability(pair) !== 'unavailable') {
      const t = await Translator.create(pair);
      return text => t.translate(text);
    }
  } catch { /* fall back to the web service */ }
  return async text => {
    const parts = [];
    let part = '';
    for (const word of text.split(' ')) {
      if (new TextEncoder().encode(`${part} ${word}`).length > 480) { parts.push(part); part = word; }
      else part = part ? `${part} ${word}` : word;
    }
    parts.push(part);
    const out = [];
    for (const p of parts) {
      const res = await fetch(`https://api.mymemory.translated.net/get?q=${encodeURIComponent(p)}&langpair=en|${lang === 'zh' ? 'zh-CN' : lang}`);
      const json = await res.json();
      const t = json?.responseData?.translatedText;
      if (Number(json?.responseStatus) !== 200 || !t || t.startsWith('MYMEMORY WARNING')) throw new Error('The free translation limit may be used up for today. Try again tomorrow, or use Chrome on a computer.');
      out.push(new DOMParser().parseFromString(t, 'text/html').documentElement.textContent);
    }
    return out.join(' ');
  };
}

const note = (message, bad) => { const o = document.getElementById('trans-output'); o.textContent = message; o.style.color = bad ? 'var(--danger)' : 'var(--text2)'; };
async function translated(text) {
  const key = tr.lang + '|' + text;
  if (!tr.cache.has(key)) tr.cache.set(key, await tr.translate(text));
  return tr.cache.get(key);
}
async function paint(n, run) {
  const doc = pdfDoc;
  if (!doc || run !== tr.run || !tr.on) return;
  const page = await doc.getPage(n), content = await page.getTextContent();
  const wrap = wrapOf(n), canvas = wrap?.querySelector('.pdf-page-canvas');
  if (!wrap || !canvas?.width || !wrap.querySelector('.pdf-text-layer')?.childElementCount) return;
  if (wrap.querySelector('.pdf-trans-layer')) return;
  const scale = pdfScale, blocks = paragraphs(content, page.getViewport({ scale: 1 }));
  if (!blocks.length) return note(`Page ${n} has no text to translate. Scanned pages are pictures.`);
  note(`Translating page ${n}…`);
  const done = [];
  for (const b of blocks) {
    done.push({ b, text: await translated(b.text) });
    if (run !== tr.run) return;
  }
  const fonts = done.map(d => matchFont(page, content, d.b.font));
  await Promise.race([Promise.all(fonts.map(f => document.fonts.load(`${f.style} ${f.weight} 16px ${f.family}`).catch(() => {}))), new Promise(r => setTimeout(r, 1500))]);
  if (run !== tr.run || !wrap.isConnected || wrap.querySelector('.pdf-trans-layer')) return;
  const sheet = layer(wrap, 'pdf-trans-layer', '.pdf-page-draw');
  wrap.classList.add('translated');
  done.forEach(({ b, text }, i) => {
    const box = { x: b.x * scale, y: b.y * scale, w: b.w * scale, h: b.h * scale };
    const paper = colours(canvas, wrap, box), font = fonts[i], single = b.count === 1;
    const el = document.createElement('div'), inner = document.createElement('div');
    el.className = 'tr-block'; el.dir = 'auto';
    inner.textContent = text;
    el.style.cssText = `left:${box.x}px;top:${box.y}px;height:${box.h}px;background:${paper.bg};color:${paper.fg};font-family:${font.family};font-weight:${font.weight};font-style:${font.style};line-height:${b.leading};text-align:${b.center ? 'center' : 'left'}`;
    el.style[single ? 'minWidth' : 'width'] = box.w + 'px';
    if (single) { inner.style.whiteSpace = 'nowrap'; inner.style.width = 'max-content'; inner.style.margin = b.center ? '0 auto' : '0'; }
    el.append(inner);
    sheet.append(el);
    // Shrink until the new text fits where the old text was.
    let size = b.size * scale;
    const room = Math.min(box.w * 1.08, parseFloat(wrap.style.width) - box.x);
    const tooBig = () => single ? inner.offsetWidth > room : inner.offsetHeight > box.h + 1;
    el.style.fontSize = size + 'px';
    while (tooBig() && size > b.size * scale * .5) el.style.fontSize = (size *= .95) + 'px';
  });
  drawHighlights(n);
  note('Translated. You can select the text on the page.');
}
function queue(n) {
  const run = tr.run, key = run + ':' + n;
  if (!tr.on || tr.pending.has(key)) return;
  tr.pending.add(key);
  tr.queue = tr.queue.then(() => paint(n, run)).catch(e => {
    if (run !== tr.run) return;
    showOriginal();
    note(e.message || 'Translation failed.', true);
  }).finally(() => tr.pending.delete(key));
}
const queueVisible = () => { if (tr.on) getVisiblePages().forEach(queue); };
function clearPages() {
  document.querySelectorAll('.pdf-trans-layer').forEach(l => { const w = l.parentElement; l.remove(); w.classList.remove('translated'); drawHighlights(+w.dataset.page); });
}
showOriginal = () => {
  tr.on = false; tr.run++;
  clearPages();
  document.getElementById('trans-original').style.display = 'none';
  note('Showing the original text.');
};
const textPanelTranslate = translatePage;
translatePage = async () => {
  if (activeFileType !== 'pdf') return textPanelTranslate();
  tr.lang = document.getElementById('trans-lang').value;
  tr.run++; tr.on = true;
  const run = tr.run;
  clearPages();
  document.getElementById('trans-original').style.display = '';
  note('Starting translation…');
  const t = await translator(tr.lang);
  if (run !== tr.run) return;
  tr.translate = t;
  tr.cache.clear();
  queue(pdfPage);
  queueVisible();
};
document.getElementById('trans-lang').addEventListener('change', () => { if (tr.on) translatePage(); });
let scrollTimer;
document.getElementById('vca').addEventListener('scroll', () => { clearTimeout(scrollTimer); scrollTimer = setTimeout(queueVisible, 250); });
window.onPageRendered = n => {
  window.FolioHistory?.forget(n);
  drawHighlights(n);
  if (tr.on && tr.translate && getVisiblePages().includes(n)) queue(n);
};
const basicClose = closeViewer;
closeViewer = () => {
  if (tr.on) showOriginal();
  document.getElementById('trans-output').textContent = 'Translate a page or selected text above.';
  closePop();
  basicClose();
};
window.FolioReader = { highlights: allHighlights, eraseAt, redraw: drawHighlights };
})();
