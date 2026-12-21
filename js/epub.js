/* © 2026 Fabliau. All rights reserved. Copying, modifying or redistributing this code or design without written permission is not allowed. */
// EPUB books: one chapter at a time, shown as clean text and pictures only.
// A chapter takes the place of a slide, so reading position, Read aloud and AI Study work unchanged.
(() => {
const $ = id => document.getElementById(id);
const viewer = $('viewer');
const isBook = () => activeFileType === 'epub' || activeFileType === 'docx';
const part = () => activeFileType === 'docx' ? 'section' : 'chapter';
const MAMMOTH = 'https://cdn.jsdelivr.net/npm/mammoth@1.13.1/mammoth.browser.min.js';
const area = document.createElement('div');
area.id = 'epub-area';
area.innerHTML = '<div id="epub-scroll"><article id="epub-page"></article><div id="epub-nav"><button class="btn btn-ghost" id="epub-prev">Previous chapter</button><button class="btn btn-ghost" id="epub-next">Next chapter</button></div></div>';
$('pptx-area').after(area);
const scroller = $('epub-scroll'), page = $('epub-page');
let book = null, marks = {}, size = 100, run = 0;
try { size = +localStorage.getItem('folio_epub_size') || 100; } catch { /* private window */ }

// ── Reading the file ──
// Only these elements are ever recreated, and none of the book's own attributes are copied.
const KEEP = new Set('p h1 h2 h3 h4 h5 h6 ul ol li em strong i b u s sub sup blockquote pre code br hr table thead tbody tr td th div span section article figure figcaption small dl dt dd cite q'.split(' '));
const DROP = new Set('script style iframe frame object embed form input button select textarea math link meta base audio video template noscript head title'.split(' '));
const BLOCK = /^(p|h[1-6]|li|tr|div|blockquote|pre|figcaption|dt|dd|br|hr|section|article|table)$/;
const xml = (text, type = 'application/xml') => new DOMParser().parseFromString(text, type);
const tags = (node, name) => [...node.getElementsByTagNameNS('*', name)];
function resolve(base, href) {
  const path = decodeURIComponent(href.split('#')[0]);
  const out = base.split('/').slice(0, -1);
  for (const part of path.split('/')) part === '..' ? out.pop() : part && part !== '.' && out.push(part);
  return out.join('/');
}
function clean(node, into, path) {
  for (const child of node.childNodes) {
    if (child.nodeType === 3) { into.append(child.textContent); continue; }
    if (child.nodeType !== 1) continue;
    const name = child.localName.toLowerCase();
    if (DROP.has(name)) continue;
    if (name === 'img' || name === 'image') {
      const src = child.getAttribute('src') || child.getAttribute('xlink:href') || child.getAttribute('href');
      if (/^data:image\/(png|jpeg|gif|webp);base64,/.test(src || '')) {
        const img = document.createElement('img');
        img.src = src; img.alt = child.getAttribute('alt') || '';
        into.append(img);
      } else if (src && !/^[a-z][a-z0-9+.-]*:/i.test(src)) {
        const img = document.createElement('img');
        img.dataset.file = resolve(path, src); img.alt = child.getAttribute('alt') || '';
        into.append(img);
      }
    } else if (KEEP.has(name)) {
      const el = document.createElement(name);
      clean(child, el, path); into.append(el);
    } else clean(child, into, path);
  }
}
function plain(node) {
  let out = '';
  (function walk(n) {
    if (n.nodeType === 3) { out += n.data.replace(/\s+/g, ' '); return; }
    n.childNodes.forEach(walk);
    if (BLOCK.test(n.localName)) out += '\n';
  })(node);
  return out.replace(/ *\n\s*/g, '\n').trim();
}
async function parse(bytes) {
  const zip = await JSZip.loadAsync(bytes);
  const read = async path => { const f = zip.file(path); if (!f) throw new Error('This book is missing a part: ' + path); return f.async('string'); };
  const root = tags(xml(await read('META-INF/container.xml')), 'rootfile')[0]?.getAttribute('full-path');
  if (!root) throw new Error('This is not a readable EPUB');
  if (zip.file('META-INF/encryption.xml') && /EncryptedKey|license\.lcpl|rights\.xml/.test(await read('META-INF/encryption.xml'))) throw new Error('This book is copy-protected, so it cannot be opened');
  const opf = xml(await read(root));
  const items = new Map(tags(opf, 'item').map(i => [i.getAttribute('id'), { path: resolve(root, i.getAttribute('href') || ''), type: i.getAttribute('media-type') || '', props: i.getAttribute('properties') || '' }]));
  const chapters = [];
  for (const ref of tags(opf, 'itemref')) {
    const item = items.get(ref.getAttribute('idref'));
    if (!item || !zip.file(item.path)) continue;
    const source = await read(item.path);
    let doc = xml(source, 'application/xhtml+xml');
    if (doc.getElementsByTagName('parsererror').length) doc = xml(source, 'text/html');
    const body = tags(doc, 'body')[0];
    if (!body) continue;
    const node = document.createElement('div');
    clean(body, node, item.path);
    const text = plain(node);
    if (!text && !node.querySelector('img')) continue;
    chapters.push({ path: item.path, node, text, title: node.querySelector('h1,h2,h3')?.textContent.trim().slice(0, 90) || '' });
  }
  if (!chapters.length) throw new Error('No chapters were found in this book');
  const toc = await contents(zip, items, chapters);
  return { zip, chapters, toc, images: new Map() };
}
// Word documents are turned into plain HTML, cleaned the same way as a book, and split at headings.
async function parseDocx(bytes) {
  if (!window.mammoth) await new Promise((resolve, reject) => {
    const s = document.createElement('script');
    s.src = MAMMOTH; s.onload = resolve; s.onerror = () => { s.remove(); reject(new Error("Couldn't load the Word reader. Check your connection.")); };
    document.head.append(s);
  });
  const { value } = await mammoth.convertToHtml({ arrayBuffer: bytes.buffer });
  const all = document.createElement('div');
  clean(xml(value, 'text/html').body, all, '');
  const chapters = [];
  let node = document.createElement('div'), length = 0;
  const finish = () => {
    const text = plain(node);
    if (text || node.querySelector('img')) chapters.push({ node, text, title: node.querySelector('h1,h2,h3')?.textContent.trim().slice(0, 90) || '' });
    node = document.createElement('div'); length = 0;
  };
  for (const child of [...all.childNodes]) {
    if (length && (/^h[12]$/.test(child.localName) || length > 8000)) finish();
    length += child.textContent.length; node.append(child);
  }
  finish();
  if (!chapters.length) throw new Error('This document is empty');
  return { chapters, toc: chapters.map((c, i) => ({ label: c.title || 'Section ' + (i + 1), i })), images: new Map() };
}
async function contents(zip, items, chapters) {
  const entries = [];
  const add = (label, base, href) => {
    const i = chapters.findIndex(c => c.path === resolve(base, href || ''));
    if (i >= 0 && label) entries.push({ label: label.replace(/\s+/g, ' ').trim().slice(0, 120), i });
  };
  try {
    const nav = [...items.values()].find(i => i.props.split(' ').includes('nav'));
    const ncx = [...items.values()].find(i => i.type === 'application/x-dtbncx+xml');
    if (nav) {
      const doc = xml(await zip.file(nav.path).async('string'), 'text/html');
      const list = doc.querySelector('nav[epub\\:type="toc"]') || doc.querySelector('nav');
      list?.querySelectorAll('a[href]').forEach(a => add(a.textContent, nav.path, a.getAttribute('href')));
    }
    if (!entries.length && ncx) {
      for (const point of tags(xml(await zip.file(ncx.path).async('string')), 'navPoint')) add(tags(point, 'text')[0]?.textContent, ncx.path, tags(point, 'content')[0]?.getAttribute('src'));
    }
  } catch { /* fall back to chapter headings */ }
  if (!entries.length) chapters.forEach((c, i) => entries.push({ label: c.title || 'Chapter ' + (i + 1), i }));
  return entries;
}
async function picture(path) {
  if (!book.images.has(path)) {
    const type = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp' }[path.split('.').pop().toLowerCase()];
    const file = type && book.zip.file(path);
    book.images.set(path, file ? URL.createObjectURL(new Blob([await file.async('uint8array')], { type })) : '');
  }
  return book.images.get(path);
}

// ── Showing a chapter ──
function show(i) {
  if (!book) return;
  i = Math.max(0, Math.min(book.chapters.length - 1, i));
  pptxCurrent = i; pdfPage = i + 1;
  page.replaceChildren(...book.chapters[i].node.cloneNode(true).childNodes);
  page.querySelectorAll('img[data-file]').forEach(async img => { const url = await picture(img.dataset.file); url ? img.src = url : img.remove(); });
  paint();
  scroller.scrollTop = 0;
  $('pg-in').value = i + 1;
  $('epub-prev').disabled = !i; $('epub-next').disabled = i === book.chapters.length - 1;
  markPageRead(i + 1);
  document.querySelectorAll('#toc-list .toc-item').forEach(el => el.classList.toggle('active', +el.dataset.page === i + 1));
}
function drawToc() {
  const list = $('toc-list');
  if (!list || !book) return;
  list.replaceChildren(...book.toc.map(entry => {
    const el = document.createElement('div');
    el.className = 'toc-item'; el.dataset.page = entry.i + 1; el.textContent = entry.label;
    el.onclick = () => show(entry.i);
    return el;
  }));
}
function space() { try { page.style.lineHeight = localStorage.getItem('fabliau_spacing') || ''; } catch { /* private window */ } }
space();
addEventListener('folio-device', space);
function resize(percent) {
  size = Math.max(70, Math.min(200, percent));
  page.style.fontSize = size / 100 * 17 + 'px';
  try { localStorage.setItem('folio_epub_size', size); } catch { /* private window */ }
}
addEventListener('folio-device', () => { try { resize(+localStorage.getItem('folio_epub_size') || 100); } catch { /* private window */ } });
// The text of each chapter, for reading a book without opening it.
window.FolioBooks = { text: async (bytes, type) => (await (type === 'docx' ? parseDocx(bytes) : parse(bytes))).chapters.map(c => c.text) };
window.openEPUB = async (file, dataUrl) => {
  const mine = ++run;
  viewer.classList.add('open', 'epub');
  $('mobile-bottom-nav').style.display = 'none';
  $('vca').style.display = 'none';
  $('pptx-area').classList.remove('show');
  $('v-title').textContent = file.name;
  $('v-pg-ctrl').style.display = 'flex';
  pdfDoc = null; pptxSlides = []; pptxTexts = []; ttsPageTexts = {}; book = null; marks = {};
  page.textContent = file.type === 'docx' ? 'Opening the document…' : 'Opening the book…';
  $('epub-prev').textContent = 'Previous ' + (file.type === 'docx' ? 'section' : 'chapter');
  $('epub-next').textContent = 'Next ' + (file.type === 'docx' ? 'section' : 'chapter');
  resize(size);
  try {
    const binary = Uint8Array.from(atob(dataUrl.slice(dataUrl.indexOf(',') + 1)), c => c.charCodeAt(0));
    const [parsed, saved] = await Promise.all([file.type === 'docx' ? parseDocx(binary) : parse(binary), dbGet(`users/${uid()}/annotations/${file.id}`).catch(() => null)]);
    if (mine !== run) return;
    book = parsed; marks = saved || {};
    pptxSlides = book.chapters; pptxTexts = book.chapters.map(c => c.text);
    pdfTotal = book.chapters.length;
    $('pg-tot').textContent = '/ ' + pdfTotal;
    drawToc(); loadBookmarks();
    show((+localStorage.getItem('folio_page_' + file.id) || 1) - 1);
    updateReadingProgressBar();
  } catch (e) {
    if (mine === run) page.textContent = e.message || "This file couldn't be opened.";
  }
};

// ── Highlights, kept as character positions within the chapter ──
const listAt = n => Object.values(marks[n]?.highlights || {}).filter(Boolean);
const texts = () => { const walker = document.createTreeWalker(page, NodeFilter.SHOW_TEXT), out = []; while (walker.nextNode()) out.push(walker.currentNode); return out; };
function paint() {
  const highlights = listAt(pptxCurrent + 1);
  for (const h of highlights) {
    let at = 0;
    for (const node of texts()) {
      const length = node.length, from = Math.max(0, h.start - at), to = Math.min(length, h.end - at);
      at += length;
      if (to <= from || !node.data.slice(from, to).trim()) continue;
      const range = document.createRange();
      range.setStart(node, from); range.setEnd(node, to);
      const mark = document.createElement('mark');
      mark.dataset.id = h.id;
      if (/^#[0-9a-f]{6}$/i.test(h.color)) mark.style.background = h.color + '66';
      range.surroundContents(mark);
    }
  }
}
// The words between two positions, keeping a space where one paragraph ends and the next begins.
function textBetween(start, end) {
  const out = [];
  let at = 0, block = null;
  for (const node of texts()) {
    const from = Math.max(0, start - at), to = Math.min(node.length, end - at);
    at += node.length;
    if (to <= from) continue;
    let own = node.parentElement;
    while (own !== page && !BLOCK.test(own.localName)) own = own.parentElement;
    if (block && own !== block) out.push(' ');
    block = own; out.push(node.data.slice(from, to));
  }
  return out.join('').replace(/\s+/g, ' ').trim();
}
function offset(node, at) { const range = document.createRange(); range.selectNodeContents(page); range.setEnd(node, at); return range.toString().length; }
async function save(n, list) {
  marks[n] = { ...(marks[n] || {}), highlights: list };
  const path = `users/${uid()}/annotations/${activeFileId}/${n}`;
  if (n === pptxCurrent + 1) { const top = scroller.scrollTop; page.querySelectorAll('mark').forEach(m => m.replaceWith(...m.childNodes)); page.normalize(); paint(); scroller.scrollTop = top; }
  try { list.length ? await dbSet(path, { highlights: list }) : await dbDel(path); } catch { toast("Couldn't save that highlight"); }
}
function highlightSelection() {
  const sel = getSelection();
  if (!sel?.rangeCount || sel.isCollapsed) return false;
  const range = sel.getRangeAt(0).cloneRange();
  if (!page.contains(range.startContainer) || !page.contains(range.endContainer)) return false;
  // Widen to whole words, never reaching into the neighbouring paragraph.
  const word = c => /[\p{L}\p{N}'’-]/u.test(c || '');
  const { startContainer: a, endContainer: b } = range;
  if (a.nodeType === 3) { let i = range.startOffset; while (i > 0 && word(a.data[i]) && word(a.data[i - 1])) i--; range.setStart(a, i); }
  if (b.nodeType === 3) { let i = range.endOffset; while (i > 0 && i < b.length && word(b.data[i - 1]) && word(b.data[i])) i++; range.setEnd(b, i); }
  let start = offset(range.startContainer, range.startOffset), end = offset(range.endContainer, range.endOffset);
  if (!range.toString().trim()) return false;
  const n = pptxCurrent + 1, color = drawColor || '#ffd632', list = listAt(n);
  const overlap = list.filter(h => h.start <= end && h.end >= start);
  if (overlap.some(h => h.start <= start && h.end >= end)) { toast('Already highlighted'); return true; }
  // Overlapping highlights become one, so nothing is ever highlighted twice.
  start = Math.min(start, ...overlap.map(h => h.start)); end = Math.max(end, ...overlap.map(h => h.end));
  const made = { id: overlap[0]?.id || 'h' + Date.now(), text: textBetween(start, end).slice(0, 2000), color, start, end, createdAt: Date.now() };
  const notes = overlap.map(h => h.note).filter(Boolean);
  if (notes.length) made.note = notes.join('\n');
  save(n, [...list.filter(h => !overlap.includes(h)), made]);
  return true;
}
const closePop = () => $('hl-pop')?.remove();
page.addEventListener('click', e => {
  closePop();
  const hit = e.target.closest('mark');
  if (!hit || !getSelection().isCollapsed) return;
  const n = pptxCurrent + 1, found = listAt(n).find(h => h.id === hit.dataset.id);
  if (!found) return;
  const pop = document.createElement('div');
  pop.id = 'hl-pop';
  const button = (label, act) => { const b = document.createElement('button'); b.textContent = label; b.onclick = () => { closePop(); act(); }; pop.append(b); };
  button(found.note ? 'Edit note' : 'Note', () => {
    const note = askNote(found.note);
    if (note !== null) save(n, listAt(n).map(h => h.id === found.id ? withNote(h, note) : h));
  });
  button('Copy', () => navigator.clipboard?.writeText(found.text).then(() => toast('Copied')).catch(() => {}));
  button('Remove', () => save(n, listAt(n).filter(h => h.id !== found.id)));
  document.body.append(pop);
  pop.style.left = Math.max(8, Math.min(e.clientX - pop.offsetWidth / 2, innerWidth - pop.offsetWidth - 8)) + 'px';
  pop.style.top = Math.max(8, e.clientY - pop.offsetHeight - 12) + 'px';
});
scroller.addEventListener('scroll', closePop);
function selected() {
  const sel = getSelection();
  if (!isBook() || !sel || sel.isCollapsed || !sel.toString().trim() || !page.contains(sel.anchorNode)) return;
  selectedPage = pptxCurrent + 1; selectedTextRange = sel.toString().trim();
  showSelectionToolbar(sel);
}
document.addEventListener('mouseup', selected);
document.addEventListener('touchend', selected);

// ── Fitting into the viewer ──
$('epub-prev').onclick = () => show(pptxCurrent - 1);
$('epub-next').onclick = () => show(pptxCurrent + 1);
const wrap = (original, mine) => (...args) => isBook() ? mine(...args) : original(...args);
prevPg = wrap(prevPg, () => show(pptxCurrent - 1));
nextPg = wrap(nextPg, () => show(pptxCurrent + 1));
jumpPage = wrap(jumpPage, n => show((n || 1) - 1));
changeZoom = wrap(changeZoom, delta => resize(size + delta));
buildTOC = wrap(buildTOC, drawToc);
doTextHighlight = wrap(doTextHighlight, () => { if (!highlightSelection()) toast('Select some text first'); dismissSelToolbar(); });
downloadEditedFile = wrap(downloadEditedFile, async () => {
  const href = await fileDataUrl(activeFileObj);
  if (!href) return;
  const a = document.createElement('a'); a.href = href; a.download = activeFileObj.name; a.click();
});
runSearch = wrap(runSearch, () => {
  const query = $('pdf-sq').value.trim().toLowerCase(), out = $('s-results');
  if (!query || !book) return;
  $('s-nav').style.display = 'none';
  const hits = [];
  book.chapters.forEach((c, i) => {
    const lower = c.text.toLowerCase();
    for (let at = lower.indexOf(query); at >= 0 && hits.length < 100; at = lower.indexOf(query, at + query.length)) hits.push({ i, text: c.text.slice(Math.max(0, at - 50), at + query.length + 70) });
  });
  out.replaceChildren(...(hits.length ? hits.map(h => {
    const el = document.createElement('button'), where = document.createElement('b'), text = document.createElement('span');
    el.className = 'epub-hit'; where.textContent = (part() === 'section' ? 'Section ' : 'Chapter ') + (h.i + 1); text.textContent = h.text;
    el.append(where, text); el.onclick = () => show(h.i);
    return el;
  }) : [Object.assign(document.createElement('div'), { className: 'epub-hit', textContent: 'No matches' })]));
});
const basicClose = closeViewer;
closeViewer = () => {
  const was = viewer.classList.contains('epub');
  basicClose();
  if (!was) return;
  run++; closePop();
  viewer.classList.remove('epub');
  $('vca').style.display = '';
  page.replaceChildren();
  book?.images.forEach(url => url && URL.revokeObjectURL(url));
  book = null; marks = {};
};
const basicOpen = openFileById;
openFileById = (...args) => { if (viewer.classList.contains('epub')) { viewer.classList.remove('epub'); run++; $('vca').style.display = ''; } return basicOpen(...args); };
})();
