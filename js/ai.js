/* © 2026 Fabliau. All rights reserved. Copying, modifying or redistributing this code or design without written permission is not allowed. */
// AI Study: sidebar page, side panel, quiz window and cloud flashcard decks.
// Loaded after app.js and shares its globals (activeFileId, pdfDoc, pptxTexts, ...).
(() => {
const API = (window.FOLIO_AI_API || '').replace(/\/$/, '');
const MAX = 12000;
const ACTIONS = {
  generate_flashcards: { label: 'Make flashcards', run: 'Generate flashcards' },
  summarize_section: { label: 'Summarize', run: 'Summarize' },
  generate_quiz: { label: 'Practice quiz', run: 'Start quiz' },
  chat_document: { label: 'Chat with document', run: 'Ask' },
};
let usage = null, action = 'summarize_section', selection = '', busy = false, session = 0;
let attached = { documentId: null, list: [] }; // highlighted passages to ask about

const $ = id => document.getElementById(id);
const svg = (d, size = 16) => `<svg width="${size}" height="${size}" viewBox="0 0 17 17" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${d}"/></svg>`;
const ICON = {
  spark: 'M7 3.5L8.5 8l4.5 1.5L8.5 11 7 15.5 5.5 11 1 9.5 5.5 8zM13.5 1.5v4M11.5 3.5h4',
  close: 'M4 4l9 9M13 4l-9 9',
  mark: 'M3 14.5h11M5 11l-.5-3 7-6 3.5 3.5-6 6.5z',
  send: 'M2.5 8.5l12-6-4 12-2.5-4.5zM8 10l6.5-7.5',
};
// Static markup only: never pass user or AI text through this.
function icon(name, size) {
  const t = document.createElement('template');
  t.innerHTML = svg(ICON[name], size);
  return t.content.firstChild;
}
function h(tag, props = {}, ...kids) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) k === 'class' ? e.className = v : k.startsWith('on') ? e[k] = v : e.setAttribute(k, v);
  e.append(...kids.filter(k => k !== null && k !== undefined));
  return e;
}

async function api(path, { method, body } = {}) {
  if (!API) throw Object.assign(new Error("AI Study isn't set up yet."), { code: 'not_configured' });
  const token = await _FB.auth.currentUser.getIdToken();
  let res, data;
  try {
    res = await fetch(API + path, {
      method: method || (body ? 'POST' : 'GET'),
      headers: { authorization: `Bearer ${token}`, ...(body ? { 'content-type': 'application/json' } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
    data = await res.json();
  } catch { throw new Error("Couldn't reach AI Study. Check your connection."); }
  if (data.usage) setUsage(data.usage);
  if (!res.ok) throw Object.assign(new Error(data.message || 'Request failed.'), { code: data.error, upgrade: data.upgrade });
  return data;
}

// ── Reading the open document ──
const isSlides = () => activeFileType !== 'pdf'; // slides, or the chapters of a book
const unit = () => ({ pptx: 'Slide', epub: 'Chapter', docx: 'Section' })[activeFileType] || 'Page';
const total = () => isSlides() ? pptxSlides.length : (pdfDoc?.numPages || 0);
const current = () => isSlides() ? pptxCurrent + 1 : pdfPage;
const textOf = async n => isSlides() ? (pptxTexts[n - 1] || '') : ttsGetPageText(n);

async function rangeText(from, to) {
  let out = '';
  for (let n = from; n <= to && out.length <= MAX; n++) {
    const t = await textOf(n);
    if (t) out += `${unit()} ${n}\n${t}\n\n`;
  }
  return out.trim();
}
async function notesText() {
  const data = await dbGet(`users/${uid()}/notes`) || {};
  return Object.values(data).filter(n => n.fileId === activeFileId)
    .map(n => [n.title, n.text || n.body].filter(Boolean).join(': ')).join('\n\n');
}
// The highlights of the open document, with the margin notes written on them.
function highlightsText() {
  return Object.keys(annotations || {}).map(Number).filter(Boolean).sort((a, b) => a - b)
    .flatMap(n => Object.values(annotations[n]?.highlights || {}).filter(x => x?.text)
      .map(x => `${unit()} ${n}: "${x.text}"${x.note ? ` (my note: ${x.note})` : ''}`))
    .join('\n');
}
async function chapters() {
  if (isSlides() || !pdfDoc) return [];
  try {
    const found = [];
    for (const item of await pdfDoc.getOutline() || []) {
      const dest = typeof item.dest === 'string' ? await pdfDoc.getDestination(item.dest) : item.dest;
      if (dest?.[0]) found.push({ title: item.title, from: await pdfDoc.getPageIndex(dest[0]) + 1 });
    }
    return found.map((c, i) => ({ ...c, to: Math.max(c.from, (found[i + 1]?.from || total() + 1) - 1) }));
  } catch { return []; }
}
let chunkCache = { id: null, chunks: [] };
async function documentChunks() {
  const id = activeFileId;
  if (chunkCache.id === id) return chunkCache.chunks;
  const pages = [];
  for (let n = 1, last = total(); n <= last; n++) {
    if (n % 10 === 1) status(`Reading ${unit().toLowerCase()} ${n} of ${last}…`);
    pages.push({ n, text: await textOf(n) });
    if (activeFileId !== id) throw new Error('The document was closed.');
  }
  chunkCache = { id, chunks: AIText.chunk(pages) };
  return chunkCache.chunks;
}

// ── Book map: one short summary per section, so chat can answer questions about the whole book ──
const MAP_KEY = id => `fabliau_map:${id}`;
let bookMap = { id: null, entries: [] };   // entries: { label, from, summary }
let mapping = false;
function loadMap() {
  if (bookMap.id === activeFileId) return bookMap;
  bookMap = { id: activeFileId, entries: [] };
  try { const saved = JSON.parse(localStorage.getItem(MAP_KEY(activeFileId)) || '[]'); if (Array.isArray(saved)) bookMap.entries = saved; } catch {}
  return bookMap;
}
function saveMap() { try { localStorage.setItem(MAP_KEY(bookMap.id), JSON.stringify(bookMap.entries)); } catch {} }
// Groups pages (or chapters, or slides) into sections of about 11,500 characters.
async function mapPieces() {
  const pieces = [];
  let cur = null;
  const flush = () => { if (cur && cur.text.trim().length >= 40) pieces.push(cur); cur = null; };
  for (const c of await documentChunks()) {
    if (cur && cur.text.length + c.text.length > 11500) flush();
    if (!cur) cur = { from: c.n, to: c.n, text: '' };
    cur.to = c.n; cur.text += c.text + '\n';
  }
  flush();
  const u = unit();
  return pieces.map(p => ({ from: p.from, text: p.text, label: p.from === p.to ? `${u} ${p.from}` : `${u}s ${p.from}-${p.to}` }));
}
const mapCredits = n => Math.ceil(n / 10);
function drawMapBar(note) {
  const bar = $('ai-map'); if (!bar) return;
  const m = loadMap();
  bar.replaceChildren();
  if (note) { bar.append(h('span', {}, note)); return; }
  if (m.entries.length) {
    bar.append(h('span', {}, icon('spark', 12), ` Book map ready · ${m.entries.length} sections. Questions about the whole book now work.`));
    return;
  }
  bar.append(h('span', {}, 'Asking about the whole book works best after mapping it once.'),
    h('button', { type: 'button', class: 'ai-pick', onclick: runMap }, 'Map this book'));
}
async function runMap() {
  if (mapping) return;
  mapping = true;
  const mine = session, id = activeFileId;
  try {
    if (!API) await api('');
    if (!usage?.chat) setUsage(await api('/api/ai/usage'));
    if (!usage.chat) throw Object.assign(new Error('Mapping a book is included with Pro and Ultra.'), { upgrade: usage.upgrade });
    drawMapBar('Reading the book…');
    const pieces = await mapPieces();
    if (!pieces.length) throw new Error('No readable text found. If this is a scan, tap “Read all pages” at the top of the document first.');
    const need = mapCredits(pieces.length), left = usage.limit - usage.used;
    if (need > left) throw new Error(`Mapping this book needs about ${pct(need / usage.limit * 100)}% of this month's AI, and only ${pct(left / usage.limit * 100)}% is left.`);
    const found = [];
    for (let i = 0; i < pieces.length; i += 30) {
      if (activeFileId !== id) return;
      drawMapBar(`Mapping the book… ${Math.min(i, pieces.length)} of ${pieces.length} sections`);
      const batch = pieces.slice(i, i + 30);
      const res = await api('/api/ai/study', { body: { action: 'map_book', documentId: id, pieces: batch.map(p => ({ label: p.label, text: p.text })) } });
      if (res.usage) setUsage(res.usage);
      const from = Object.fromEntries(batch.map(p => [p.label, p.from]));
      found.push(...res.result.map(r => ({ label: r.label, from: from[r.label] ?? 1, summary: r.summary })));
    }
    if (activeFileId !== id) return;
    bookMap = { id, entries: found };
    saveMap();
    if (mine === session) drawMapBar();
    toast(`Book map ready: ${found.length} sections`);
  } catch (e) {
    if (activeFileId === id) { drawMapBar(); showError(e); }
  } finally { mapping = false; }
}
const BROAD = /\b(whole|entire|overall|throughout|summar\w*|outline|chapters?|themes?|main (?:idea|point|argument|character|topic)s?|this (?:book|document|text|paper|article)|about|plot|story|conclusion|structure|overview|compare)\b/i;
// Summaries to send with a question: all of them (spread evenly if there are too many) for broad questions,
// otherwise just the few that match the question.
function mapChunks(question, room) {
  const m = loadMap();
  if (!m.entries.length || room < 800) return [];
  const all = m.entries.map(e => ({ n: e.from, text: `Summary of ${e.label.toLowerCase()}: ${e.summary}` }));
  if (!BROAD.test(question)) return AIText.search(all, question, Math.min(2500, Math.floor(room / 4)));
  const budget = Math.floor(room * 0.6);
  const per = Math.max(...all.map(c => c.text.length));
  const fit = Math.max(1, Math.floor(budget / per));
  if (all.length <= fit) return all;
  const step = all.length / fit;
  return Array.from({ length: fit }, (_, i) => all[Math.floor(i * step)]);
}

// ── Panel ──
function build() {
  const trigger = h('button', { id: 'ai-btn', class: 'ai-btn', onclick: () => open('chat_document') }, icon('spark', 14), 'AI Study');
  document.querySelector('#viewer [onclick="openFlashcards()"]').before(trigger);

  const panel = h('aside', { id: 'ai-panel', 'aria-label': 'AI Study' },
    h('div', { class: 'ai-head' }, h('strong', {}, icon('spark'), 'AI Study'), h('button', { class: 'ai-x', 'aria-label': 'Close', onclick: close }, icon('close'))),
    h('div', { class: 'ai-meter' }, h('div', { id: 'ai-meter-text' }), h('div', { class: 'ai-bar' }, h('i', { id: 'ai-meter-fill' })),
      h('a', { id: 'ai-upgrade', href: 'pricing.html' }, 'Upgrade for more AI')),
    h('div', { class: 'ai-tabs' }, ...Object.entries(ACTIONS).map(([k, a]) => h('button', { 'data-a': k, onclick: () => open(k) }, a.label))),
    h('div', { id: 'ai-chatbar' }), h('div', { id: 'ai-form' }), h('div', { id: 'ai-status', role: 'status' }), h('div', { id: 'ai-out' }),
    h('p', { class: 'ai-note' }, 'The text you pick is sent to OpenAI to create the answer. AI can be wrong, so check important facts.'));
  const quiz = h('div', { id: 'ai-quiz', role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Practice quiz' }, h('div', { class: 'ai-quiz-box' }));
  document.body.append(panel, quiz);
}

// Usage is shown as a percentage of the month's AI. One credit is 1 / limit of it, and 10 flashcards cost one credit.
const pct = n => String(Math.round(n * 10) / 10);
const meterText = u => `${pct(u.percent ?? u.used / u.limit * 100)}% of this month's AI used · ${u.tier[0].toUpperCase() + u.tier.slice(1)}`;
const MAX_CARDS = 200;
const maxCards = () => usage ? Math.min(MAX_CARDS, Math.max(usage.limit - usage.used, 0) * 10) : MAX_CARDS;
function syncCardCost() {
  const input = $('ai-count'), note = $('ai-cost');
  if (!input || !note || !usage) return;
  const cap = maxCards();
  input.max = String(cap);
  let n = Math.floor(+input.value);
  if (!(n >= 1)) { note.textContent = cap ? 'Enter how many cards you want.' : "You've used all of this month's AI."; return; }
  const capped = n > cap;
  if (capped) { n = cap; input.value = String(n); }
  const credits = Math.max(1, Math.ceil(n / 10));
  note.textContent = (capped ? `Most you can make right now: ${cap}. ` : '') +
    `Costs ${pct(credits / usage.limit * 100)}% of this month's AI. Every 10 cards cost the same, and fewer than 10 still cost that much.`;
}
function setUsage(u) {
  usage = u;
  window.folioTier = u.tier;
  updateStorage();
  if (!$('ai-meter-text')) return;
  $('ai-meter-text').textContent = meterText(u);
  $('ai-meter-fill').style.width = Math.min(100, u.used / u.limit * 100) + '%';
  syncCardCost();
  $('ai-upgrade').style.display = u.upgrade ? '' : 'none';
}
const status = msg => { $('ai-status').textContent = msg || ''; };
function showError(e) {
  status('');
  const box = h('div', { class: 'ai-error' }, h('p', {}, e.message));
  if (e.upgrade) box.append(h('a', { class: 'btn btn-primary', href: e.upgrade.url }, `See ${e.upgrade.tier === 'pro' ? 'Pro' : 'Ultra'}`));
  if (action === 'chat_document') { $('ai-out').append(box); scrollChat(); }
  else $('ai-out').replaceChildren(box);
}
function close() { $('ai-panel').classList.remove('open'); $('ai-quiz').classList.remove('open'); }

async function open(name, opts = {}) {
  if (!activeFileId) return toast('Open a file first');
  action = name;
  selection = opts.selection || '';
  const mine = ++session;
  $('ai-panel').classList.add('open');
  document.querySelectorAll('.ai-tabs button').forEach(b => b.classList.toggle('active', b.dataset.a === name));
  $('ai-out').replaceChildren(); status('');
  const chatting = name === 'chat_document';
  $('ai-panel').classList.toggle('chat', chatting);
  $('ai-chatbar').replaceChildren();
  await buildForm(mine);
  if (mine !== session) return;
  if (chatting) {
    try { await showChat(mine, opts); } catch { toast("Couldn't load chat history"); }
    if (mine !== session) return;
  }
  if (!usage) { try { setUsage(await api('/api/ai/usage')); } catch (e) { showError(e); } }
  if (opts.run) run();
  else if (chatting) $('ai-q').focus();
}

const field = (label, control) => h(control.tagName === 'SELECT' ? 'div' : 'label', { class: 'ai-field' }, h('span', {}, label), control.tagName === 'SELECT' ? chips(control) : control);
// Shows a list of choices as buttons. The hidden select still holds the value.
function chips(select) {
  const row = h('div', { class: 'ai-chips', role: 'group' });
  select.classList.add('ai-hidden');
  select.sync = () => row.replaceChildren(...[...select.options].map(o => h('button', { type: 'button', class: o.value === select.value ? 'active' : '', title: o.textContent, onclick: () => {
    select.value = o.value;
    select.onchange?.();
    select.sync();
  } }, o.textContent)));
  select.sync();
  return h('div', {}, select, row);
}
const option = (value, text) => h('option', { value }, text);

async function buildForm(mine) {
  const form = h('div');
  if (action === 'chat_document') {
    const box = h('textarea', { id: 'ai-q', rows: '2', maxlength: '1000', placeholder: 'Ask about this document', 'aria-label': 'Your question', onkeydown: e => {
      if (e.key !== 'Enter' || e.shiftKey || e.isComposing || e.keyCode === 229) return;
      e.preventDefault();
      run();
    } });
    const send = h('button', { id: 'ai-run', class: 'btn btn-primary', 'aria-label': 'Send', title: 'Send', onclick: run }, icon('send'));
    form.append(h('div', { id: 'ai-map', class: 'ai-map' }), h('div', { id: 'ai-attach', class: 'ai-attach' }), h('div', { class: 'ai-composer' }, box, send), h('div', { class: 'ai-hint' }, 'Enter to send, Shift+Enter for a new line'));
    if (mine === session) { $('ai-form').replaceChildren(form); drawAttached(); drawMapBar(); }
    return;
  } else {
    const scope = h('select', { id: 'ai-scope' });
    if (selection) scope.append(option('selection', 'Selected text'));
    scope.append(option('current', `This ${unit().toLowerCase()}`), option('range', `${unit()} range`));
    const list = await chapters();
    if (mine !== session) return;
    list.forEach(c => scope.append(option(`ch:${c.from}:${c.to}`, `Chapter: ${c.title.slice(0, 50)}`)));
    if (action === 'generate_quiz' || action === 'generate_flashcards') scope.append(option('notes', 'My notes and saved quotes'));
    if (action === 'generate_flashcards') scope.append(option('highlights', 'My highlights'), option('mine', 'My notes and highlights'));
    const range = h('div', { class: 'ai-range' },
      field('From', h('input', { id: 'ai-from', type: 'number', min: '1', max: String(total()), value: String(current()) })),
      field('To', h('input', { id: 'ai-to', type: 'number', min: '1', max: String(total()), value: String(Math.min(total(), current() + 4)) })));
    range.style.display = 'none';
    scope.onchange = () => { range.style.display = scope.value === 'range' ? '' : 'none'; };
    form.append(field('Use', scope), range);
  }
  if (action === 'generate_flashcards') {
    const deck = h('select', { id: 'ai-deck' }, option('', 'New deck'));
    const name = h('input', { id: 'ai-deck-name', maxlength: '80', value: (activeFileObj?.name || 'Deck').slice(0, 80) });
    const nameField = field('Deck name', name);
    deck.onchange = () => { nameField.style.display = deck.value ? 'none' : ''; };
    form.append(field('What should the cards be about? (optional)', h('textarea', { id: 'ai-focus', rows: '3', maxlength: '500',
      placeholder: 'For example: only the key dates and people, or hard questions on the formulas. Pick "My notes and highlights" above to build the cards from them.' })),
      field('Save to', deck), nameField,
      field('Cards', h('input', { id: 'ai-count', type: 'number', min: '1', max: String(maxCards()), value: '10', inputmode: 'numeric', oninput: syncCardCost })),
      h('p', { id: 'ai-cost', class: 'ai-note' }));
    if (!usage) api('/api/ai/usage').then(setUsage).catch(() => {});
    if (API) api('/api/decks').then(({ decks }) => {
      decks.forEach(d => deck.append(option(d.id, `${d.name} (${d.count})`)));
      const own = decks.find(d => d.documentId === activeFileId);
      if (own) { deck.value = own.id; deck.onchange(); }
      deck.sync?.();
    }).catch(() => {});
  }
  form.append(h('button', { id: 'ai-run', class: 'btn btn-primary', onclick: run }, ACTIONS[action].run));
  if (mine === session) { $('ai-form').replaceChildren(form); syncCardCost(); }
}

async function gatherText() {
  const scope = $('ai-scope').value;
  if (scope === 'selection') return selection;
  if (scope === 'notes') return notesText();
  if (scope === 'highlights') return highlightsText();
  if (scope === 'mine') return [await notesText(), highlightsText()].filter(Boolean).join('\n\n');
  if (scope === 'current') return rangeText(current(), current());
  if (scope.startsWith('ch:')) { const [, a, b] = scope.split(':'); return rangeText(+a, +b); }
  const from = Math.max(1, +$('ai-from').value || 1), to = Math.min(total(), +$('ai-to').value || from);
  return rangeText(Math.min(from, to), Math.max(from, to));
}

async function run() {
  if (action === 'chat_document') return sendChat();
  if (busy) return;
  busy = true;
  const mine = session, doing = action, documentId = activeFileId, fileName = activeFileObj?.name || '';
  const btn = $('ai-run'); btn.disabled = true;
  $('ai-out').replaceChildren(); status('Working…');
  try {
    if (!API) await api('');
    const body = { action: doing, documentId };
    const cards = doing === 'generate_flashcards' ? Math.max(1, Math.min(Math.floor(+$('ai-count').value) || 1, maxCards())) : 0;
    // Each 10 cards get their own 12,000 characters of material.
    body.contextText = (await gatherText()).slice(0, MAX * Math.max(1, Math.ceil(cards / 10)) + 1);
    if (body.contextText.length < 40) throw new Error(['notes', 'highlights', 'mine'].includes($('ai-scope').value)
      ? 'There are no notes or highlights in this document yet. Add some, or pick a page range.' : 'Not enough readable text there. Try a longer section.');
    if (doing === 'generate_flashcards') {
      body.targetCount = cards;
      body.focus = $('ai-focus').value.trim().slice(0, 500);
      if ($('ai-deck').value) body.deckId = $('ai-deck').value;
      else body.newDeckName = $('ai-deck-name').value;
    }
    if (activeFileId !== documentId) return;
    status('Thinking…');
    const res = await api('/api/ai/study', { body });
    if (mine !== session) return;
    status([res.cached ? 'Saved answer, nothing charged.' : (res.costPercent ? `Used ${pct(res.costPercent)}% of this month's AI.` : ''), res.cappedAt ? `Made ${res.cappedAt} cards, the most your AI allowed.` : '', res.truncated ? 'Long selection: only the first part was used.' : ''].join(' ').trim());
    if (doing === 'generate_flashcards') showCards(res);
    else if (doing === 'generate_quiz') showQuiz(res.result);
    else showText(res.result, doing, { documentId, fileName });
  } catch (e) {
    if (mine === session) showError(e);
  } finally {
    busy = false;
    if ($('ai-run')) $('ai-run').disabled = false;
  }
}

function answerView(markdown, title, meta) {
  const view = h('div', { class: 'ai-md' });
  AIText.renderMarkdown(view, markdown);
  // Citations become jump buttons.
  const walker = document.createTreeWalker(view, NodeFilter.SHOW_TEXT), nodes = [];
  while (walker.nextNode()) nodes.push(walker.currentNode);
  nodes.forEach(node => {
    const parts = node.textContent.split(/(\[(?:Page|Slide) \d+\])/);
    if (parts.length > 1) node.replaceWith(...parts.map(p => {
      const m = /^\[(?:Page|Slide) (\d+)\]$/.exec(p);
      return m ? h('button', { class: 'ai-cite', onclick: () => jumpPage(+m[1]) }, p) : p;
    }));
  });
  const save = h('button', { class: 'btn btn-ghost ai-save', onclick: async () => {
    save.disabled = true;
    try {
      await dbPush(`users/${uid()}/notes`, { title: title.slice(0, 120), body: markdown, text: markdown, fileId: meta.documentId, fileName: meta.fileName, page: null, type: 'note', createdAt: Date.now() });
      save.textContent = 'Saved to Notes';
    } catch { save.disabled = false; toast("Couldn't save the note"); }
  } }, 'Save to Notes');
  return [view, save];
}

function showText(markdown, doing, meta) {
  $('ai-out').replaceChildren(...answerView(markdown, 'Summary: ' + meta.fileName, meta));
}

// ── Highlights attached to a question ──
const attachments = () => attached.documentId === activeFileId ? attached.list : (attached = { documentId: activeFileId, list: [] }).list;
function drawAttached() {
  const row = $('ai-attach');
  if (!row) return;
  const list = attachments();
  row.replaceChildren(
    ...(isSlides() ? [] : [h('button', { type: 'button', class: 'ai-pick', onclick: pickHighlights }, icon('mark', 13), 'Add highlights')]),
    ...list.map((a, i) => h('span', { class: 'ai-tag', title: a.text }, h('span', {}, `${unit()} ${a.page}: ${a.text}`),
      h('button', { type: 'button', class: 'ai-x', 'aria-label': 'Remove highlight', onclick: () => { list.splice(i, 1); drawAttached(); } }, icon('close', 11)))));
}
async function pickHighlights() {
  const all = window.FolioReader?.highlights() || [], documentId = activeFileId;
  const ids = await FolioPicker.open({
    title: 'Choose highlights', multi: true, confirm: 'Add to question', selected: attachments().map(a => a.id).filter(Boolean),
    empty: 'No highlights yet. Select text on a page and press Highlight.',
    items: all.map(x => ({ id: x.id, title: x.text, sub: `Page ${x.page}` })),
  });
  if (!ids || activeFileId !== documentId) return;
  attached = { documentId, list: [...attachments().filter(a => !a.id), ...all.filter(x => ids.includes(x.id)).map(({ id, page, text }) => ({ id, page, text }))].slice(0, 12) };
  drawAttached();
  $('ai-q')?.focus();
}
window.FolioAI = {
  async attach({ id, page, text }) {
    await open('chat_document');
    const list = attachments();
    if (!list.some(a => a.id === id)) list.push({ id, page, text });
    drawAttached();
    $('ai-q')?.focus();
  },
};

// ── Chat, with history saved to the signed-in account ──
let chat = null; // { id, documentId, fileName, title, createdAt, updatedAt, messages }
const chatPath = id => `users/${uid()}/aiChats${id ? '/' + id : ''}`;
const blankChat = () => ({ id: null, documentId: activeFileId, fileName: activeFileObj?.name || '', title: '', createdAt: Date.now(), updatedAt: Date.now(), messages: [] });
async function savedChats() {
  const data = await dbGet(chatPath()) || {};
  return Object.entries(data).map(([id, c]) => ({ ...c, id, messages: Object.values(c.messages || {}) }))
    .sort((a, b) => b.updatedAt - a.updatedAt);
}
async function saveChat(c) {
  const { id, ...data } = c;
  try {
    if (id) await dbSet(chatPath(id), data);
    else c.id = await dbPush(chatPath(), data);
  } catch { toast("Couldn't save chat history"); }
}
const when = t => new Date(t).toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });

async function showChat(mine, opts) {
  const documentId = activeFileId;
  if (opts.fresh) chat = blankChat();
  else if (opts.chatId || chat?.documentId !== documentId) {
    chat = blankChat(); // usable straight away, even if loading fails
    const mineChats = (await savedChats()).filter(c => c.documentId === documentId);
    if (mine !== session) return;
    const found = opts.chatId ? mineChats.find(c => c.id === opts.chatId) : mineChats[0];
    if (found) chat = found;
  }
  renderChatBar();
  renderChat();
}
function renderChatBar() {
  $('ai-chatbar').replaceChildren(
    h('button', { class: 'btn btn-ghost', onclick: () => { if (busy) return; chat = blankChat(); status(''); renderChat(); $('ai-q').focus(); } }, 'New chat'),
    h('button', { class: 'btn btn-ghost', onclick: () => showHistory().catch(() => toast("Couldn't load chat history")) }, 'History'));
}
async function showHistory() {
  const mine = session, documentId = activeFileId;
  const list = (await savedChats()).filter(c => c.documentId === documentId);
  if (mine !== session || action !== 'chat_document') return;
  $('ai-out').replaceChildren(h('div', { class: 'ai-history' },
    ...(list.length ? list.map(c => h('div', { class: 'ai-hrow' },
      h('button', { class: 'ai-hopen', onclick: () => { chat = c; renderChat(); } }, h('strong', {}, c.title || 'Chat'), h('span', {}, when(c.updatedAt))),
      h('button', { class: 'ai-x', 'aria-label': 'Delete chat', title: 'Delete chat', onclick: async () => {
        if (!confirm('Delete this chat?')) return;
        try {
          await dbDel(chatPath(c.id));
          if (chat?.id === c.id) chat = blankChat();
          await showHistory();
        } catch { toast("Couldn't delete the chat"); }
      } }, icon('close', 13)))) : [h('p', { class: 'ai-empty' }, 'No saved chats for this document yet.')]),
    h('button', { class: 'btn btn-ghost', onclick: renderChat }, 'Back to chat')));
}
function bubble(m) {
  if (m.role === 'user') return h('div', { class: 'ai-msg user' }, m.quote ? h('blockquote', {}, m.quote) : null, h('div', {}, m.text));
  const asked = chat.messages[chat.messages.indexOf(m) - 1]?.text || 'AI answer';
  return h('div', { class: 'ai-msg bot' }, ...answerView(m.text, asked, { documentId: chat.documentId, fileName: chat.fileName }));
}
function scrollChat() { const out = $('ai-out'); out.scrollTop = out.scrollHeight; }
function renderChat() {
  if (action !== 'chat_document') return;
  $('ai-out').replaceChildren(...(chat.messages.length ? chat.messages.map(bubble)
    : [h('p', { class: 'ai-empty' }, 'Ask anything about this document. Your chats are saved to your account.')]));
  scrollChat();
}

async function sendChat() {
  const box = $('ai-q'), question = box?.value.trim();
  if (busy) return;
  if (!question) return box?.focus();
  busy = true;
  const mine = session, target = chat, documentId = activeFileId, refs = attachments().slice();
  const quote = refs.map(r => r.text).join(' … ');
  const showing = () => mine === session && chat === target;
  const btn = $('ai-run'); btn.disabled = true;
  box.value = '';
  renderChat();
  $('ai-out').querySelector('.ai-empty')?.remove();
  $('ai-out').append(h('div', { class: 'ai-msg user pending' }, h('div', {}, question)));
  scrollChat();
  status('Thinking…');
  try {
    if (!API) await api('');
    // Check again before refusing, in case the plan changed since the page loaded.
    if (!usage?.chat) setUsage(await api('/api/ai/usage'));
    if (!usage.chat) throw Object.assign(new Error('Chat and Explain are included with Pro and Ultra.'), { upgrade: usage.upgrade });
    const max = usage.tier === 'ultra' ? 23000 : 11000;
    // A follow-up like "what about her?" needs the previous question to find the right pages.
    const previous = [...target.messages].reverse().find(m => m.role === 'user')?.text || '';
    // Highlighted passages go first, then the best matching text around them.
    const marked = refs.map(r => ({ n: r.page, text: `The reader highlighted this passage: "${r.text}"` }));
    const room0 = max - marked.reduce((sum, c) => sum + c.text.length, 0);
    const mapped = mapChunks(`${question} ${previous}`.trim(), room0);
    const room = room0 - mapped.reduce((sum, c) => sum + c.text.length, 0);
    const found = room > 1500 ? AIText.search(await documentChunks(), `${question} ${previous} ${quote.slice(0, 500)}`, room) : [];
    const picked = [...marked, ...mapped, ...found];
    if (!picked.length) throw new Error('No readable text found. If this is a scan, tap “Read all pages” at the top of the document first.');
    if (activeFileId !== documentId) return;
    status('Thinking…');
    const res = await api('/api/ai/study', { body: {
      action: 'chat_document', documentId, userQuery: refs.length ? `${question}\n(This is about the highlighted passage.)` : question,
      history: target.messages.slice(-6).map(m => ({ role: m.role, text: m.text.slice(0, 600) })),
      chunks: picked.map(c => ({ [activeFileType === 'pptx' ? 'slide' : 'page']: c.n, text: c.text })),
    } });
    target.messages.push({ role: 'user', text: question, ...(quote ? { quote: quote.slice(0, 300) } : {}) }, { role: 'ai', text: res.result });
    target.messages.splice(0, Math.max(0, target.messages.length - 100));
    target.title ||= question.slice(0, 80);
    target.updatedAt = Date.now();
    attached.list = attached.list.filter(a => !refs.includes(a));
    if (showing()) { status(''); renderChat(); drawAttached(); }
    await saveChat(target);
  } catch (e) {
    if (showing()) {
      $('ai-out').querySelector('.pending')?.classList.add('failed');
      if (!box.value) box.value = question;
      showError(e);
    }
  } finally {
    busy = false;
    if ($('ai-run')) $('ai-run').disabled = false;
    if ($('ai-status').textContent === 'Thinking…') status('');
  }
}

function showCards(res) {
  const added = res.deck.added;
  $('ai-out').replaceChildren(
    h('p', {}, added ? `Added ${added} card${added === 1 ? '' : 's'} to “${res.deck.name}”.` : `These cards are already in “${res.deck.name}”.`),
    ...res.result.map(c => h('div', { class: 'ai-card' }, h('strong', {}, c.front), h('div', {}, c.back))),
    h('button', { class: 'btn btn-ghost', onclick: () => { deckChoice = res.deck.id; openFlashcards(); } }, 'Open deck'));
  const select = $('ai-deck');
  if (![...select.options].some(o => o.value === res.deck.id)) select.append(option(res.deck.id, res.deck.name));
  select.value = res.deck.id; select.onchange(); select.sync();
}

function showQuiz(questions) {
  const box = document.querySelector('.ai-quiz-box');
  let i = 0, score = 0;
  const shut = h('button', { class: 'ai-x', 'aria-label': 'Close quiz', onclick: () => $('ai-quiz').classList.remove('open') }, icon('close'));
  function step() {
    if (i >= questions.length) {
      box.replaceChildren(shut, h('h3', {}, `You scored ${score} of ${questions.length}`),
        h('button', { class: 'btn btn-primary', onclick: () => { i = score = 0; step(); } }, 'Try again'));
      return;
    }
    const q = questions[i], why = h('p', { class: 'ai-why' });
    const next = h('button', { class: 'btn btn-primary ai-next', onclick: () => { i++; step(); } }, i + 1 === questions.length ? 'See score' : 'Next');
    next.hidden = true;
    const choices = q.options.map((text, n) => h('button', { class: 'ai-choice', onclick: () => {
      if (!next.hidden) return;
      if (n === q.correctIndex) score++;
      choices.forEach((c, k) => { c.disabled = true; if (k === q.correctIndex) c.classList.add('right'); else if (k === n) c.classList.add('wrong'); });
      why.textContent = (n === q.correctIndex ? 'Correct. ' : 'Not quite. ') + q.explanation;
      next.hidden = false;
    } }, text));
    box.replaceChildren(shut, h('div', { class: 'ai-count' }, `Question ${i + 1} of ${questions.length}`), h('h3', {}, q.question), ...choices, why, next);
  }
  step();
  $('ai-quiz').classList.add('open');
  $('ai-out').replaceChildren(h('button', { class: 'btn btn-ghost', onclick: () => $('ai-quiz').classList.add('open') }, 'Reopen quiz'));
}

// ── Selection popover ──
const originalToolbar = showSelectionToolbar;
showSelectionToolbar = function (sel) {
  originalToolbar(sel);
  const tb = $('sel-toolbar');
  if (!tb) return;
  tb.style.flexWrap = 'wrap'; tb.style.maxWidth = 'calc(100vw - 16px)';
  if (!tb.querySelector('.ai-sel')) {
    const pick = (name, extra) => () => {
      const text = selectedTextRange;
      if (!text) return;
      dismissSelToolbar();
      open(name, { selection: text, ...extra });
    };
    const cards = h('button', { class: 'ai-sel', onclick: pick('generate_flashcards') }, icon('spark', 12), 'Flashcards');
    const explain = h('button', { class: 'ai-sel', onclick: async () => {
      const text = selectedTextRange;
      if (!text) return;
      dismissSelToolbar();
      const page = selectedPage;
      await open('chat_document');
      if (!$('ai-q')) return;
      attached = { documentId: activeFileId, list: [{ page, text }] };
      drawAttached();
      $('ai-q').value = 'Explain this in simple terms.';
      run();
    } }, icon('spark', 12), 'Explain');
    tb.insertBefore(cards, tb.lastElementChild);
    tb.insertBefore(explain, tb.lastElementChild);
  }
  const left = parseFloat(tb.style.left) || 8;
  tb.style.left = Math.max(8, Math.min(left, innerWidth - tb.offsetWidth - 8)) + 'px';
};

const originalClose = closeViewer;
closeViewer = function () { session++; close(); originalClose(); setTimeout(() => redrawAIPage?.(), 400); };

// ── Cloud flashcard decks (only once the backend is configured) ──
let deckChoice = null, deckId = null;
if (API) {
  const note = e => toast(e.message);
  async function loadDeck(id) {
    deckId = id;
    const { cards } = id ? await api(`/api/decks/${id}/cards`) : { cards: [] };
    if (deckId !== id) return;
    fcCurrentDeck = cards.map(c => ({ q: c.front, a: c.back, seen: false }));
    fcIdx = 0;
    if (fcCurrentDeck.length) renderFlashcard();
    else {
      $('fc-front-text').textContent = 'No cards yet';
      $('fc-back-text').textContent = 'Add one below, or use AI Study.';
      $('fc-idx').textContent = $('fc-total').textContent = '0';
      $('fc-pips').replaceChildren();
    }
  }
  const localCards = () => {
    try { return JSON.parse(localStorage.getItem(getFlashcardKey()) || '[]').filter(c => c.q !== 'How to add flashcards'); } catch { return []; }
  };
  async function ensureDeck() {
    if (deckId) return deckId;
    const deck = await api('/api/decks', { body: { name: (activeFileObj?.name || 'My cards').slice(0, 80), documentId: activeFileId } });
    return (deckId = deck.id);
  }
  async function addToDeck(cards) {
    const id = await ensureDeck();
    await api(`/api/decks/${id}/cards`, { body: { cards } });
    return id;
  }
  async function refreshDecks(preferred) {
    const { decks } = await api('/api/decks');
    let bar = $('fc-cloud');
    if (!bar) { bar = h('div', { id: 'fc-cloud' }); $('fc-card').before(bar); }
    const pick = h('select', { 'aria-label': 'Deck' }, ...decks.map(d => option(d.id, `${d.name} (${d.count})`)));
    const chosen = decks.find(d => d.id === preferred) || decks.find(d => d.documentId === activeFileId);
    if (!chosen) pick.prepend(option('', 'New deck for this file'));
    pick.value = chosen?.id || '';
    pick.onchange = () => loadDeck(pick.value || null).catch(note);
    bar.replaceChildren(pick);
    if (chosen) bar.append(h('button', { class: 'btn btn-ghost', onclick: async () => {
      if (!confirm(`Delete the deck “${chosen.name}”?`)) return;
      try { await api(`/api/decks/${chosen.id}`, { method: 'DELETE' }); await refreshDecks(); } catch (e) { note(e); }
    } }, 'Delete'));
    if (localCards().length) bar.append(h('button', { class: 'btn btn-ghost', onclick: async () => {
      try {
        const id = await addToDeck(localCards().map(c => ({ front: c.q, back: c.a || '(add an answer)' })));
        localStorage.removeItem(getFlashcardKey());
        await refreshDecks(id); toast('Cards imported');
      } catch (e) { note(e); }
    } }, `Import ${localCards().length} cards from this browser`));
    await loadDeck(chosen?.id || null);
  }
  saveFlashcards = () => {};
  openFlashcards = () => {
    $('fc-deck-name').textContent = activeFileObj?.name || '';
    $('flashcard-modal').classList.add('open');
    const preferred = deckChoice; deckChoice = null;
    refreshDecks(preferred).catch(note);
  };
  fcAddCard = async () => {
    const q = $('fc-new-q').value.trim(), a = $('fc-new-a').value.trim();
    if (!q || !a) return toast('Enter both a question and answer');
    try {
      const id = await addToDeck([{ front: q, back: a }]);
      $('fc-new-q').value = $('fc-new-a').value = '';
      await refreshDecks(id); toast('Card added');
    } catch (e) { note(e); }
  };
  // The old "Flashcard" selection button: prefill the front and let the user write the answer.
  fcAddFromSelection = q => { $('fc-new-q').value = q.slice(0, 500); setTimeout(() => $('fc-new-a').focus(), 100); };
}

// ── AI Study page (sidebar) ──
// Ask, make cards or summarise a document from here, without opening it first.
const PAGE_TABS = { ask: ['Ask with citations', 'Ask'], cards: ['Generate flashcards', 'Flashcards'], sum: ['Summarize themes', 'Summarize'] };
let redrawAIPage = null;
const view = { tab: 'ask', fileId: null, chat: null, pending: '', error: null, result: null, working: '' };

// The text of every page: from the copy kept on this device, or read from the document once.
const textCache = new Map();
async function pagesFor(file, say) {
  if (textCache.has(file.id)) return textCache.get(file.id);
  const local = window.FolioOffline?.local;
  let pages = await local?.get('text/' + file.id);
  if (!pages?.some(Boolean)) {
    say(`Reading ${file.name}…`);
    const data = await fileDataUrl(file);
    if (!data) throw new Error("This document couldn't be loaded.");
    const bytes = Uint8Array.from(atob(data.slice(data.indexOf(',') + 1)), c => c.charCodeAt(0));
    if (file.type === 'pdf') {
      const doc = await pdfjsLib.getDocument({ data: bytes, isEvalSupported: false }).promise;
      pages = [];
      for (let n = 1; n <= doc.numPages; n++) {
        const content = await (await doc.getPage(n)).getTextContent();
        pages.push(content.items.map(i => i.str + (i.hasEOL ? ' ' : '')).join('').replace(/\s+/g, ' ').trim());
      }
      doc.destroy();
    } else if (file.type === 'pptx') {
      const zip = await JSZip.loadAsync(bytes);
      const slides = Object.keys(zip.files).filter(k => /^ppt\/slides\/slide\d+\.xml$/.test(k)).sort((a, b) => a.match(/\d+/)[0] - b.match(/\d+/)[0]);
      pages = [];
      for (const name of slides) pages.push(slideText(await zip.files[name].async('string')));
    } else pages = await FolioBooks.text(bytes, file.type);
    await local?.put('text/' + file.id, pages).catch(() => {});
  }
  textCache.set(file.id, pages);
  return pages;
}
const pageUnit = file => ({ pptx: 'Slide', epub: 'Chapter', docx: 'Section' })[file?.type] || 'Page';
const citeLabel = (file, n) => file?.type === 'pdf' ? `p. ${n}` : `${pageUnit(file).toLowerCase()} ${n}`;
const chosenFile = () => allFiles.find(f => f.id === view.fileId);
const ico = name => h('span', { 'data-ico': name });

// The answer as formatted text, with each citation turned into a button that opens that page.
function cited(markdown, file) {
  const body = h('div', { class: 'ai-md' }), cites = [];
  AIText.renderMarkdown(body, markdown);
  const walker = document.createTreeWalker(body, NodeFilter.SHOW_TEXT), nodes = [];
  while (walker.nextNode()) nodes.push(walker.currentNode);
  for (const node of nodes) {
    const parts = node.textContent.split(/(\[(?:Page|Slide) \d+\])/);
    if (parts.length > 1) node.replaceWith(...parts.map(part => {
      const m = /^\[(?:Page|Slide) (\d+)\]$/.exec(part);
      if (!m) return part;
      if (!cites.includes(+m[1])) cites.push(+m[1]);
      return h('button', { type: 'button', class: 'ai-cite', onclick: () => FolioStudy.openAt(file.id, +m[1]) }, citeLabel(file, +m[1]));
    }));
  }
  return { body, cites: cites.sort((a, b) => a - b) };
}
function answerCard(markdown, file, title, question) {
  const { body, cites } = cited(markdown, file);
  const foot = h('div', { class: 'cites' }, ...(cites.length ? [h('span', { class: 'd-only' }, 'Citations:'),
    ...cites.map(n => h('button', { type: 'button', onclick: () => FolioStudy.openAt(file.id, n) }, citeLabel(file, n)))] : []));
  const save = h('button', { type: 'button', class: 'btn btn-ghost', onclick: async () => {
    save.disabled = true;
    try {
      const back = markdown.replace(/\[(?:Page|Slide) \d+\]|\*\*|`|^#+\s*/gm, '').trim().slice(0, 500);
      await FolioStudy.addCard(file, question.slice(0, 500), back);
      save.textContent = 'Saved to Review';
    } catch (e) { save.disabled = false; e.code === 'deck_limit' ? FolioPlan.upsell(e.message, 'Pro') : toast(e.message); }
  } }, ico('cards'), question ? 'Save as flashcard' : '');
  const note = h('button', { type: 'button', class: 'btn btn-ghost', onclick: async () => {
    note.disabled = true;
    try {
      await dbPush(`users/${uid()}/notes`, { title: title.slice(0, 120), body: markdown, text: markdown, fileId: file.id, fileName: file.name, page: null, type: 'note', createdAt: Date.now() });
      note.textContent = 'Saved to Notes';
    } catch { note.disabled = false; toast("Couldn't save the note"); }
  } }, 'Save to Notes');
  return h('article', { class: 'card answer' },
    h('div', { class: 'answer-head' }, h('span', {}, ico('spark'), title), h('span', { class: 'mono d-only' }, file?.name || '')),
    body, h('div', { class: 'answer-foot' }, foot, h('div', { class: 'row-btns' }, note, question && file ? save : null)));
}

function paintMeter() {
  const pill = $('ai-left');
  if (!pill || !usage) return;
  const left = Math.max(0, usage.limit - usage.used);
  pill.hidden = false;
  pill.replaceChildren(h('span', { class: 'd-only' }, `${left} / ${usage.limit} actions left`), h('span', { class: 'm' }, `${left} left`));
  pill.title = `${usage.tier[0].toUpperCase() + usage.tier.slice(1)} plan, this month`;
}

async function askPage(question) {
  const file = chosenFile();
  if (busy) return;
  if (!file) return toast('Choose a document first');
  busy = true;
  const target = view.chat || (view.chat = { id: null, documentId: file.id, fileName: file.name, title: '', createdAt: Date.now(), updatedAt: Date.now(), messages: [] });
  view.pending = question; view.error = null; view.working = 'Thinking…';
  drawPage();
  const say = text => { view.working = text; const n = document.querySelector('#ai-page .thinking span'); if (n) n.textContent = text; };
  try {
    if (!usage?.chat) setUsage(await api('/api/ai/usage'));
    if (!usage.chat) throw Object.assign(new Error('Ask with citations is included with Pro and Ultra.'), { upgrade: usage.upgrade });
    const previous = [...target.messages].reverse().find(m => m.role === 'user')?.text || '';
    const pages = await pagesFor(file, say);
    const found = AIText.search(AIText.chunk(pages.map((text, i) => ({ n: i + 1, text }))), `${question} ${previous}`, usage.tier === 'ultra' ? 23000 : 11000);
    if (!found.length) throw new Error('No readable text found. If this is a scan, tap “Read all pages” at the top of the document first.');
    say('Thinking…');
    const res = await api('/api/ai/study', { body: {
      action: 'chat_document', documentId: file.id, userQuery: question,
      history: target.messages.slice(-6).map(m => ({ role: m.role, text: m.text.slice(0, 600) })),
      chunks: found.map(c => ({ [file.type === 'pptx' ? 'slide' : 'page']: c.n, text: c.text })),
    } });
    target.messages.push({ role: 'user', text: question }, { role: 'ai', text: res.result });
    target.messages.splice(0, Math.max(0, target.messages.length - 100));
    target.title ||= question.slice(0, 80);
    target.updatedAt = Date.now();
    await saveChat(target);
  } catch (e) {
    view.error = e; view.retry = question;
  }
  busy = false; view.pending = ''; view.working = '';
  paintMeter(); drawPage();
}

async function makePage(kind, fields) {
  const file = chosenFile();
  if (busy) return;
  if (!file) return toast('Choose a document first');
  busy = true; view.error = null; view.result = null; view.working = 'Reading the document…';
  drawPage();
  try {
    const pages = await pagesFor(file, () => {});
    const from = Math.max(1, Math.min(pages.length, Math.floor(fields.from) || 1));
    const to = Math.max(from, Math.min(pages.length, Math.floor(fields.to) || pages.length));
    const count = kind === 'cards' ? Math.max(1, Math.min(Math.floor(fields.count) || 10, maxCards() || 1)) : 0;
    const room = MAX * Math.max(1, Math.ceil(count / 10));
    let text = '', last = from - 1;
    for (let n = from; n <= to && text.length <= room; n++, last++) if (pages[n - 1]) text += `${pageUnit(file)} ${n}\n${pages[n - 1]}\n\n`;
    if (text.length < 40) throw new Error('Not enough readable text there. Try a longer section.');
    const body = { action: kind === 'cards' ? 'generate_flashcards' : 'summarize_section', documentId: file.id, contextText: text.slice(0, room + 1) };
    if (kind === 'cards') {
      body.targetCount = count;
      const { decks } = await api('/api/decks');
      const deck = decks.find(d => d.documentId === file.id);
      deck ? body.deckId = deck.id : body.newDeckName = file.name.slice(0, 80);
    }
    view.working = 'Thinking…'; drawPage();
    const res = await api('/api/ai/study', { body });
    view.result = { kind, fileId: file.id, res, cut: text.length > room ? last : 0 };
  } catch (e) { view.error = e; view.retry = ''; }
  busy = false; view.working = '';
  paintMeter(); drawPage();
}

function errorCard(e) {
  return h('div', { class: 'card ai-panel-card', role: 'alert' }, h('span', {}, e.message),
    e.upgrade ? h('div', { class: 'row' }, h('a', { class: 'btn btn-primary', href: e.upgrade.url || 'pricing.html' }, `See ${e.upgrade.tier === 'pro' ? 'Pro' : 'Ultra'}`)) : null);
}
const thinking = () => h('div', { class: 'thinking', role: 'status' }, h('div', { class: 'spinner' }), h('span', {}, view.working));

function drawThread(out) {
  const file = chosenFile();
  if (view.tab === 'ask') {
    const messages = view.chat?.messages || [];
    messages.forEach((m, i) => out.append(m.role === 'user' ? h('div', { class: 'bubble' }, m.quote ? `“${m.quote}”\n` : '', m.text)
      : answerCard(m.text, file, 'Fabliau AI · Cited answer', messages[i - 1]?.text || '')));
    if (view.pending) out.append(h('div', { class: 'bubble' }, view.pending));
  } else if (view.result?.fileId === view.fileId && view.result.kind === view.tab) {
    const { res, cut } = view.result;
    if (view.tab === 'sum') out.append(answerCard(res.result, file, 'Fabliau AI · Summary', ''));
    else out.append(h('article', { class: 'card answer' },
      h('div', { class: 'answer-head' }, h('span', {}, ico('spark'), res.deck.added ? `${res.deck.added} cards added` : 'Already in your deck'), h('span', { class: 'mono d-only' }, res.deck.name)),
      ...res.result.map(c => h('div', { class: 'ai-md' }, h('p', {}, h('strong', {}, c.front)), h('p', {}, c.back))),
      h('div', { class: 'answer-foot' }, h('span', { class: 'muted' }, cut ? `Long selection: used up to ${pageUnit(file).toLowerCase()} ${cut}.` : ''), h('a', { class: 'btn btn-primary', href: 'review.html' }, 'Review now'))));
  }
  if (view.working) out.append(thinking());
  if (view.error) out.append(errorCard(view.error));
}

function drawPage() {
  const root = $('ai-page');
  if (!root || !window._CU) return;
  const file = chosenFile();
  const source = h('select', { class: 'sel', 'aria-label': 'Source document', onchange: () => choose(source.value) },
    ...(allFiles.length ? allFiles.map(f => option(f.id, f.name)) : [option('', 'No documents yet')]));
  source.value = view.fileId || '';
  const top = h('div', { class: 'card ai-source' }, h('label', {}, 'Source'), source,
    h('div', { class: 'ai-tabs', role: 'group' }, ...Object.entries(PAGE_TABS).map(([key, [long, short]]) =>
      h('button', { type: 'button', class: 'btn btn-ghost' + (view.tab === key ? ' on' : ''), 'aria-pressed': String(view.tab === key), onclick: () => { view.tab = key; view.error = null; drawPage(); } },
        h('span', { class: 'd-only' }, long), h('span', { class: 'm' }, short)))));
  const thread = h('div', { class: 'thread' });
  drawThread(thread);
  const parts = [top, thread];
  if (!allFiles.length) {
    parts.push(h('div', { class: 'card ai-panel-card' }, h('span', {}, 'Add a document to study it here.'),
      h('div', { class: 'row' }, h('button', { type: 'button', class: 'btn btn-primary', onclick: () => openUpload('any') }, 'Add file'))));
  } else if (view.tab === 'ask') {
    const box = h('textarea', { id: 'ai-page-q', rows: '1', maxlength: '1000', placeholder: `Ask a question about ${file?.name || 'your document'}…`, 'aria-label': 'Your question' });
    box.value = view.error && view.retry ? view.retry : view.draft || '';
    box.oninput = () => { view.draft = box.value; };
    const send = () => { const q = box.value.trim(); if (!q) return box.focus(); view.draft = ''; askPage(q); };
    box.onkeydown = e => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); send(); } };
    if (!view.chat?.messages.length && !view.pending) {
      parts.push(h('div', { class: 'try' }, h('span', { class: 'eyebrow' }, 'Try asking:'),
        ...['What is the main argument?', 'Which key terms should I know?'].map(q => h('button', { type: 'button', class: 'fchip', onclick: () => askPage(q) }, q))));
    }
    parts.push(h('div', { class: 'card ask' }, box, h('button', { type: 'button', class: 'btn btn-primary', 'aria-label': 'Ask', onclick: send, ...(busy ? { disabled: '' } : {}) }, h('span', { class: 'd-only' }, 'Ask'), ico('arrow'))));
  } else {
    const from = h('input', { class: 'form-input', type: 'number', min: '1', value: '1' });
    const to = h('input', { class: 'form-input', type: 'number', min: '1', placeholder: 'End' });
    const count = h('input', { class: 'form-input', type: 'number', min: '1', max: String(maxCards()), value: '10' });
    const name = pageUnit(file).toLowerCase();
    parts.push(h('div', { class: 'card ai-panel-card' },
      h('span', { class: 'muted' }, view.tab === 'cards' ? 'Make flashcards from these pages. They go into this document’s deck.' : 'Get the main themes of these pages, with citations.'),
      h('div', { class: 'row' }, h('label', {}, `From ${name}`), from, h('label', {}, 'to'), to, ...(view.tab === 'cards' ? [h('label', {}, 'Cards'), count] : [])),
      h('div', { class: 'row' }, h('button', { type: 'button', class: 'btn btn-primary', onclick: () => makePage(view.tab, { from: +from.value, to: +to.value, count: +count.value }), ...(busy ? { disabled: '' } : {}) },
        ico('spark'), view.tab === 'cards' ? 'Generate flashcards' : 'Summarize'))));
  }
  if (view.chats?.length) {
    parts.push(h('section', { class: 'block' }, h('div', { class: 'block-head ruled' }, h('h2', { class: 'eyebrow' }, 'Saved chats'),
      h('button', { type: 'button', class: 'link strong', onclick: () => { view.chat = null; view.tab = 'ask'; view.error = null; drawPage(); $('ai-page-q')?.focus(); } }, '+ New chat')),
      h('div', { class: 'ai-saved' }, ...view.chats.slice(0, 12).map(c => h('div', { class: 'ai-hrow' },
        h('button', { type: 'button', class: 'ai-hopen', onclick: () => { view.tab = 'ask'; view.fileId = c.documentId; view.chat = c; view.error = null; drawPage(); scrollTo(0, 0); root.closest('.acct-scroll')?.scrollTo({ top: 0, behavior: 'smooth' }); } },
          h('strong', {}, c.title || 'Chat'), h('span', {}, `${c.fileName} · ${when(c.updatedAt)}`)),
        h('button', { type: 'button', class: 'ai-x', 'aria-label': 'Delete chat', title: 'Delete chat', onclick: async () => {
          if (!confirm('Delete this chat?')) return;
          try { await dbDel(chatPath(c.id)); if (view.chat?.id === c.id) view.chat = null; view.chats = view.chats.filter(x => x.id !== c.id); drawPage(); } catch { toast("Couldn't delete the chat"); }
        } }, ico('x')))))));
  }
  root.replaceChildren(...parts);
}

function choose(id) {
  view.fileId = id;
  view.chat = view.chats?.find(c => c.documentId === id) || null;
  view.error = null; view.result = null; view.draft = '';
  drawPage();
}
async function renderAIPage() {
  if (!$('ai-page') || !window._CU) return;
  api('/api/ai/usage').then(u => { setUsage(u); paintMeter(); }).catch(e => toast(e.message));
  const ref = _FB.ref(_FB.db, `users/${uid()}/files`);
  await new Promise(done => _FB.onValue(ref, () => setTimeout(done)));
  const load = async () => {
    try { view.chats = await savedChats(); } catch { view.chats = []; toast("Couldn't load your chats"); }
    const asked = new URLSearchParams(location.search).get('doc');
    if (!allFiles.some(f => f.id === view.fileId)) {
      view.fileId = [asked, view.chats[0]?.documentId, allFiles[0]?.id].find(id => allFiles.some(f => f.id === id)) || null;
      view.chat = null;
    }
    view.chat = view.chats.find(c => c.id === view.chat?.id) || view.chats.find(c => c.documentId === view.fileId) || view.chat;
    drawPage();
  };
  drawPage();
  await load();
  redrawAIPage = load;
}
// Redraw when the library changes underneath, e.g. after an upload.
if ($('ai-page')) {
  const basicCounts = updateCounts;
  updateCounts = () => { basicCounts(); if (redrawAIPage && !busy) redrawAIPage(); };
}

build();
if (curPage === 'account' && API) {
  const check = setInterval(() => {
    if (!window._CU) return;
    clearInterval(check);
    api('/api/ai/usage').then(setUsage).catch(() => {});
  }, 150);
}
if ($('ai-page')) {
  // Firebase loads as a module, so wait for the sign-in check before reading data.
  const wait = setInterval(() => {
    if (!window._CU) return;
    clearInterval(wait);
    renderAIPage();
  }, 100);
}
})();
