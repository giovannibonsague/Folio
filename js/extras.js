/* © 2026 Fabliau. All rights reserved. Copying, modifying or redistributing this code or design without written permission is not allowed. */
// Study streak, search inside documents, and reading the text of scanned pages.
(() => {
const $ = id => document.getElementById(id);
const el = (tag, props = {}, ...kids) => {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) k.startsWith('on') ? node[k] = v : k === 'class' ? node.className = v : node.setAttribute(k, v);
  node.append(...kids.filter(k => k !== null && k !== undefined && k !== false));
  return node;
};

// ── Study streak and daily goal ──
// One small number per day under profile/study: pages read plus cards answered.
const GOAL = 10;
const dayKey = date => [date.getFullYear(), date.getMonth() + 1, date.getDate()].map(n => String(n).padStart(2, '0')).join('-');
function streakOf(days, now = new Date()) {
  const date = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 12);
  if (!days[dayKey(date)]) date.setDate(date.getDate() - 1); // today isn't over yet
  let count = 0;
  while (days[dayKey(date)]) { count++; date.setDate(date.getDate() - 1); }
  return count;
}
let queue = Promise.resolve();
function add(amount = 1) {
  const user = uid();
  if (!user) return;
  const path = `users/${user}/profile/study/${dayKey(new Date())}`;
  queue = queue.then(async () => dbSet(path, ((await dbGet(path)) || 0) + amount)).catch(() => {});
  return queue;
}
const goal = async () => (await dbGet(`users/${uid()}/profile/goal`)) || GOAL;
const FLAME = '<svg width="30" height="30" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round" aria-hidden="true"><path d="M12 2.5c.6 3.4-1.4 5-3 6.8C7.4 11 6 12.700 6 15.200a6 6 0 0012 0c0-2.3-1-4.200-2.4-5.7-.2 1.500-.9 2.4-2 2.900.6-3.600-.3-7.200-1.600-9.900z"/><path d="M12 21a2.8 2.8 0 01-2.800-2.800c0-1.700 1.500-2.700 2.800-4.200 1.300 1.500 2.800 2.500 2.800 4.200A2.8 2.8 0 0112 21z"/></svg>';
async function drawStreak() {
  if (curPage !== 'dashboard' || !uid()) return;
  await queue;
  const [days, target] = await Promise.all([dbGet(`users/${uid()}/profile/study`), goal()]);
  const count = streakOf(days || {}), today = (days || {})[dayKey(new Date())] || 0;
  let box = $('streak');
  if (!box) { box = el('section', { id: 'streak' }); document.querySelector('#page-dashboard .stat-row').before(box); }
  const icon = el('span', { class: 'streak-icon' + (today ? ' lit' : '') });
  icon.innerHTML = FLAME;
  const bar = el('i'); bar.style.width = Math.min(100, today / target * 100) + '%';
  box.replaceChildren(icon,
    el('div', { class: 'streak-text' },
      el('strong', {}, count ? `${count} day streak` : 'Start a streak today'),
      el('span', {}, today >= target ? `Daily goal reached (${today} of ${target})` : `${today} of ${target} pages or cards today`),
      el('div', { class: 'cont-bar' }, bar)));
}
const basicDash = renderDash;
let timer;
renderDash = () => { basicDash(); clearTimeout(timer); timer = setTimeout(() => drawStreak().catch(() => {}), 300); };
const basicClose = closeViewer;
closeViewer = () => { basicClose(); setTimeout(() => drawStreak().catch(() => {}), 400); };

// ── Text kept on this device for library search ──
// Built from documents as they are opened, so searching never downloads anything.
const local = () => window.FolioOffline?.local;
const tidy = text => String(text || '').replace(/\s+/g, ' ').trim();
async function indexOpen(id) {
  if (!local() || await local().get('text/' + id)) return;
  let tries = 0;
  const ready = () => activeFileId === id && $('viewer').classList.contains('open') && (activeFileType === 'pdf' ? pdfDoc : pptxSlides.length);
  while (!ready()) { if (++tries > 100) return; await new Promise(r => setTimeout(r, 300)); }
  const pages = [];
  if (activeFileType === 'pdf') {
    const doc = pdfDoc;
    for (let n = 1; n <= doc.numPages; n++) {
      if (pdfDoc !== doc) return; // closed: finish next time
      const content = await (await doc.getPage(n)).getTextContent();
      pages.push(tidy(content.items.map(i => i.str + (i.hasEOL ? ' ' : '')).join('')));
      await new Promise(r => setTimeout(r, 0));
    }
    const scans = (await local().get('ocr/' + id)) || {};
    for (const [n, words] of Object.entries(scans)) pages[n - 1] = words.map(w => w.t).join(' ');
  } else pages.push(...pptxTexts.map(tidy));
  await local().put('text/' + id, pages);
}
const basicOpen = openFileById;
openFileById = async id => { const result = await basicOpen(id); indexOpen(id).catch(() => {}); return result; };

function matches(pages, query, limit = 3) {
  const found = [];
  for (let i = 0; i < pages.length && found.length < limit; i++) {
    const at = (pages[i] || '').toLowerCase().indexOf(query);
    if (at >= 0) found.push({ page: i + 1, before: pages[i].slice(Math.max(0, at - 50), at), hit: pages[i].slice(at, at + query.length), after: pages[i].slice(at + query.length, at + query.length + 70) });
  }
  return found;
}
let run = 0;
async function searchLibrary() {
  const input = $('f-search'), grid = $('files-grid');
  if (!input || !grid || !local()) return;
  let box = $('lib-hits');
  if (!box) { box = el('section', { id: 'lib-hits' }); grid.after(box); }
  const query = tidy(input.value).toLowerCase(), mine = ++run;
  if (query.length < 3) return box.replaceChildren();
  const rows = [];
  let searched = 0;
  for (const file of allFiles) {
    const pages = await local().get('text/' + file.id);
    if (mine !== run) return;
    if (!pages) continue;
    searched++;
    const unit = { pptx: 'Slide', epub: 'Chapter', docx: 'Section' }[file.type] || 'Page';
    for (const m of matches(pages, query)) {
      rows.push(el('button', { class: 'lib-hit', onclick: () => FolioStudy.openAt(file.id, m.page) },
        el('strong', {}, `${file.name} · ${unit} ${m.page}`), el('span', {}, '…' + m.before, el('mark', {}, m.hit), m.after + '…')));
    }
    if (rows.length >= 30) break;
  }
  box.replaceChildren(el('div', { class: 'sec-title' }, 'Inside your documents'),
    ...(rows.length ? rows : [el('p', { class: 'study-empty' }, 'No text matches.')]),
    el('p', { class: 'lib-note' }, `Searches documents you've opened on this device (${searched} of ${allFiles.length} so far).`));
}
if ($('f-search')) {
  let wait;
  $('f-search').placeholder = 'Search names and text…';
  $('f-search').addEventListener('input', () => { clearTimeout(wait); wait = setTimeout(searchLibrary, 250); });
}

// ── Scanned pages ──
// A page with no text is a picture. It is read in the browser, and the words are laid over it
// so they can be selected, highlighted and searched.
const TESSERACT = 'https://cdn.jsdelivr.net/npm/tesseract.js@7.0.0/dist/tesseract.min.js';
let loading = null, reader = null;
const loadScript = src => new Promise((resolve, reject) => {
  const s = el('script', { src });
  s.onload = resolve; s.onerror = () => { s.remove(); reject(new Error("Couldn't load the text reader. Check your connection.")); };
  document.head.append(s);
});
async function engine() {
  if (!window.Tesseract) await (loading ||= loadScript(TESSERACT).catch(e => { loading = null; throw e; }));
  return reader ||= Tesseract.createWorker('eng').catch(e => { reader = null; throw e; });
}
function layWords(n, words) {
  const layer = $('tl-' + n), wrap = pageCanvases[n]?.wrap;
  if (!layer || !wrap || layer.querySelector('.ocr-word')) return;
  const width = parseFloat(wrap.style.width), height = parseFloat(wrap.style.height);
  const end = layer.querySelector('.endOfContent');
  for (const w of words) {
    const span = el('span', { class: 'ocr-word' }, w.t + ' ');
    span.style.cssText = `left:${w.x * 100}%;top:${w.y * 100}%;font-size:${w.h * height}px;font-family:sans-serif`;
    layer.insertBefore(span, end);
    const natural = span.getBoundingClientRect().width;
    if (natural) span.style.transform = `scaleX(${w.w * width / natural})`;
  }
}
async function recognise(n, button) {
  const doc = pdfDoc, id = activeFileId;
  button.disabled = true; button.textContent = 'Reading this page…';
  try {
    const worker = await engine();
    const page = await doc.getPage(n), viewport = page.getViewport({ scale: 2 });
    const canvas = el('canvas'); canvas.width = viewport.width; canvas.height = viewport.height;
    await page.render({ canvasContext: canvas.getContext('2d'), viewport }).promise;
    const { data } = await worker.recognize(canvas, {}, { blocks: true });
    const words = (data.blocks || []).flatMap(b => b.paragraphs).flatMap(p => p.lines).flatMap(l => l.words).filter(w => w.text.trim())
      .map(w => ({ t: w.text, x: w.bbox.x0 / canvas.width, y: w.bbox.y0 / canvas.height, w: (w.bbox.x1 - w.bbox.x0) / canvas.width, h: (w.bbox.y1 - w.bbox.y0) / canvas.height }));
    if (pdfDoc !== doc) return;
    if (!words.length) { button.textContent = 'No text found on this page'; return; }
    const scans = (await local()?.get('ocr/' + id)) || {};
    scans[n] = words;
    await local()?.put('ocr/' + id, scans);
    const pages = await local()?.get('text/' + id);
    if (pages) { pages[n - 1] = words.map(w => w.t).join(' '); await local().put('text/' + id, pages); }
    button.remove(); layWords(n, words);
    toast('Done. You can now select and highlight this page.');
  } catch (e) { button.disabled = false; button.textContent = 'Read text on this page'; toast(e.message || "Couldn't read this page"); }
}
async function scanned(n) {
  const id = activeFileId, wrap = pageCanvases[n]?.wrap;
  if (!wrap || (allTextItems[n] || []).some(i => i.str.trim())) return;
  const saved = (await local()?.get('ocr/' + id))?.[n];
  if (id !== activeFileId || !wrap.isConnected) return;
  if (saved) return layWords(n, saved);
  if (wrap.querySelector('.ocr-btn')) return;
  const button = el('button', { class: 'btn btn-primary ocr-btn' }, 'Read text on this page');
  button.onclick = e => { e.stopPropagation(); recognise(n, button); };
  wrap.append(button);
}
const rendered = window.onPageRendered;
window.onPageRendered = n => { rendered?.(n); scanned(n).catch(() => {}); };

// ── Define a word ──
const wordOf = text => /^[\p{L}][\p{L}'’-]{1,39}$/u.exec(String(text).trim().replace(/^[^\p{L}]+|[^\p{L}]+$/gu, ''))?.[0] || '';
const closeDefine = () => $('define-box')?.remove();
async function define(word) {
  closeDefine();
  const file = activeFileObj ? { id: activeFileId, name: activeFileObj.name } : null;
  const body = el('div', {}, 'Looking it up…');
  const box = el('div', { id: 'define-box', role: 'dialog', 'aria-label': 'Definition' },
    el('div', { class: 'define-head' }, el('strong', {}, word), el('button', { class: 'btn btn-ghost', onclick: closeDefine }, 'Close')), body);
  document.body.append(box);
  let meanings;
  try {
    const res = await fetch('https://api.dictionaryapi.dev/api/v2/entries/en/' + encodeURIComponent(word.toLowerCase()));
    if (res.status === 404) return body.replaceChildren('No definition found.');
    if (!res.ok) throw new Error();
    meanings = (await res.json()).flatMap(e => e.meanings).flatMap(m => m.definitions.slice(0, 1).map(d => ({ part: m.partOfSpeech, text: d.definition }))).slice(0, 3);
  } catch { return body.replaceChildren("Couldn't reach the dictionary. Check your connection."); }
  const save = el('button', { class: 'btn btn-primary' }, 'Save as flashcard');
  save.onclick = async () => {
    save.disabled = true;
    try {
      const added = await FolioStudy.addCard(file, word, meanings[0].text.slice(0, 500));
      save.textContent = added ? 'Saved to Review' : 'Already in your cards';
    } catch (e) { save.disabled = false; toast(e.message || "Couldn't save the card"); }
  };
  body.replaceChildren(...meanings.map(m => el('p', {}, el('em', {}, m.part + ' '), m.text)),
    ...(file && meanings.length ? [save] : []), el('p', { class: 'lib-note' }, 'English definitions from Wiktionary'));
}
const basicSelect = showSelectionToolbar;
showSelectionToolbar = sel => {
  const word = wordOf(sel.toString());
  basicSelect(sel);
  const bar = $('sel-toolbar');
  if (!bar) return;
  // Releasing the mouse on the toolbar runs this again before the click lands, so keep the same button.
  const old = bar.querySelector('[data-define]');
  if (old?.dataset.define === word) return;
  old?.remove();
  if (word) bar.prepend(el('button', { class: 'btn btn-ghost', 'data-define': word, onclick: () => { dismissSelToolbar(); define(word); } }, 'Define'));
};
const closeWithDefine = closeViewer;
closeViewer = () => { closeDefine(); closeWithDefine(); };

// ── Progress on each file ──
// Time left comes from the words still ahead when the text is on this device, otherwise from the page count.
function timeLeft(type, at, pages) {
  if (at.page >= at.total) return 'Finished';
  const words = (pages || []).slice(at.page).join(' ').split(/\s+/).filter(Boolean).length;
  const each = { pdf: 2, pptx: 1 }[type];
  const minutes = words ? Math.max(1, Math.round(words / 220)) : each ? (at.total - at.page) * each : 0;
  if (!minutes) return '';
  return minutes < 60 ? `about ${minutes} min left` : `about ${Math.round(minutes / 60)} hr left`;
}
let progress = null;
async function drawProgress() {
  if (curPage !== 'files' || !uid()) return;
  progress ||= dbGet(`users/${uid()}/progress`).catch(() => { progress = null; });
  const all = (await progress) || {};
  for (const card of document.querySelectorAll('#files-grid .file-card')) {
    const id = /openFileById\('([^']+)'\)/.exec(card.getAttribute('onclick') || '')?.[1];
    const at = all[id], file = allFiles.find(f => f.id === id);
    if (!file || !at || !(at.total > 1)) continue;
    const left = timeLeft(file.type, at, await local()?.get('text/' + id));
    if (!card.isConnected || card.querySelector('.file-progress')) continue;
    const percent = Math.min(100, Math.round(at.page / at.total * 100));
    const bar = el('i'); bar.style.width = percent + '%';
    card.querySelector('.file-card-info').append(el('div', { class: 'file-progress' },
      el('div', { class: 'cont-bar' }, bar), el('span', {}, percent + '%' + (left ? ' · ' + left : ''))));
  }
}
const basicFiles = renderFiles;
renderFiles = () => { basicFiles(); drawProgress().catch(() => {}); };
const closeWithProgress = closeViewer;
closeViewer = () => { closeWithProgress(); progress = null; if (curPage === 'files') setTimeout(renderFiles, 600); };

window.FolioExtras = { add, goal, streakOf, matches, timeLeft, wordOf, GOAL };
})();
