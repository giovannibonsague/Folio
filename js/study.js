/* © 2026 Fabliau. All rights reserved. Copying, modifying or redistributing this code or design without written permission is not allowed. */
// Continue reading, the Highlights page and spaced-repetition review.
(() => {
const $ = id => document.getElementById(id);
const el = (tag, props = {}, ...kids) => {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) k.startsWith('on') ? node[k] = v : k === 'class' ? node.className = v : node.setAttribute(k, v);
  node.append(...kids.filter(k => k !== null && k !== undefined && k !== false));
  return node;
};
async function api(path, body) {
  const token = await _FB.auth.currentUser.getIdToken();
  let res;
  try {
    res = await fetch(window.FOLIO_AI_API + path, { method: body ? 'POST' : 'GET', headers: { authorization: 'Bearer ' + token, ...(body ? { 'content-type': 'application/json' } : {}) }, body: body && JSON.stringify(body) });
  } catch { throw new Error("The study server couldn't be reached. Check your connection."); }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(data.message || 'Something went wrong.'), { code: data.error });
  return data;
}
function download(name, text, type) {
  const a = el('a', { href: URL.createObjectURL(new Blob([text], { type })), download: name.replace(/[^\p{L}\p{N} ._-]+/gu, ' ').trim() || 'folio-export' });
  a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}
const list = v => Object.values(v || {}).filter(Boolean);
const unitOf = type => type === 'pptx' ? 'Slide' : type === 'epub' ? 'Chapter' : type === 'docx' ? 'Section' : 'Page';

// ── Reading position, shared between devices ──
let wanted = null, openedAt = 0, saved = '';
const position = () => {
  if (!$('viewer')?.classList.contains('open') || !activeFileId) return null;
  const pdf = activeFileType === 'pdf';
  const total = pdf ? (pdfDoc ? pdfTotal : 0) : pptxSlides.length;
  return total ? { page: pdf ? pdfPage : pptxCurrent + 1, total } : null;
};
function remember(force) {
  const at = position();
  if (!at || (!force && Date.now() - openedAt < 3500)) return;
  const key = activeFileId + ':' + at.page;
  if (key === saved) return;
  saved = key;
  window.FolioExtras?.add();
  localStorage.setItem('folio_page_' + activeFileId, at.page);
  dbSet(`users/${uid()}/progress/${activeFileId}`, { ...at, at: Date.now() }).catch(() => { saved = ''; });
}
setInterval(() => remember(false), 2500);
const basicOpen = openFileById;
openFileById = async id => {
  const target = wanted; wanted = null;
  let page = target;
  if (!page) { try { page = (await dbGet(`users/${uid()}/progress/${id}`))?.page; } catch { /* use this browser's copy */ } }
  if (page) localStorage.setItem('folio_page_' + id, page);
  openedAt = Date.now(); saved = '';
  const result = await basicOpen(id);
  if (!page || page < 2) return result;
  // PDFs restore themselves; slides and books move once they have loaded.
  let tries = 0;
  const timer = setInterval(() => {
    const ready = activeFileId === id && position();
    if (!ready && ++tries < 80) return;
    clearInterval(timer);
    if (ready && (activeFileType !== 'pdf' || target)) jumpPage(page);
  }, 200);
  return result;
};
const openAt = (id, page) => { wanted = page; openFileById(id); };
const basicClose = closeViewer;
closeViewer = () => { if (Date.now() - openedAt > 3500) remember(true); basicClose(); setTimeout(refresh, 300); };

// ── Continue reading (home) ──
async function drawContinue() {
  if (curPage !== 'dashboard') return;
  const progress = (await dbGet(`users/${uid()}/progress`)) || {};
  const recent = Object.entries(progress).map(([id, p]) => ({ ...p, file: allFiles.find(f => f.id === id) }))
    .filter(p => p.file && p.total > 1).sort((a, b) => b.at - a.at).slice(0, 3);
  let box = $('continue');
  if (!box) { box = el('section', { id: 'continue' }); document.querySelector('#page-dashboard .stat-row').before(box); }
  box.replaceChildren(...(recent.length ? [el('div', { class: 'sec-title' }, 'Continue reading'), el('div', { class: 'cont-row' }, ...recent.map(p => {
    const percent = Math.min(100, Math.round(p.page / p.total * 100));
    const bar = el('i'); bar.style.width = percent + '%';
    return el('button', { class: 'cont-card', onclick: () => openAt(p.file.id, p.page) },
      el('strong', {}, p.file.name), el('span', {}, `${unitOf(p.file.type)} ${p.page} of ${p.total} · ${percent}%`), el('div', { class: 'cont-bar' }, bar));
  }))] : []));
}

// ── Highlights page ──
let marks = [], query = '';
async function loadMarks() {
  const all = (await dbGet(`users/${uid()}/annotations`)) || {};
  marks = allFiles.map(file => ({
    file,
    items: Object.entries(all[file.id] || {}).flatMap(([n, page]) => list(page?.highlights).map(h => ({ ...h, page: +n })))
      .sort((a, b) => a.page - b.page || (a.createdAt || 0) - (b.createdAt || 0)),
  })).filter(g => g.items.length);
}
// A fill-the-gap card: the longest word is hidden.
function gapCard(text) {
  const word = (text.match(/[\p{L}\p{N}'’-]{5,}/gu) || []).sort((a, b) => b.length - a.length)[0];
  if (!word || text.split(/\s+/).length < 3) return null;
  return { front: text.replace(word, '_____').slice(0, 500), back: word };
}
async function makeCards(group, button) {
  const cards = group.items.map(h => gapCard(h.text || '')).filter(Boolean);
  if (!cards.length) return toast('Highlight a few full sentences first');
  button.disabled = true;
  try {
    const { decks } = await api('/api/decks');
    const deck = decks.find(d => d.documentId === group.file.id) || await api('/api/decks', { name: group.file.name.slice(0, 80), documentId: group.file.id });
    let added = 0;
    for (let i = 0; i < cards.length; i += 40) {
      added += (await api(`/api/decks/${deck.id}/cards`, { cards: cards.slice(i, i + 40) })).added;
    }
    toast(added ? `Added ${added} card${added === 1 ? '' : 's'}. Find them in Review.` : 'These cards are already in the deck');
  } catch (e) { e.code === 'deck_limit' ? FolioPlan.upsell(e.message, 'Pro') : toast(e.message); }
  button.disabled = false;
}
async function exportNotes() {
  if (!(await FolioPlan.allow('export'))) return;
  const notes = list(await dbGet(`users/${uid()}/notes`));
  const md = v => String(v ?? '').replace(/\s+/g, ' ').replace(/[\\`*_{}\[\]<>()#+!|~-]/g, '\\$&').trim();
  let out = '# Fabliau notes and highlights\n';
  for (const g of marks) {
    out += `\n## ${md(g.file.name)}\n\n` + g.items.map(h => `- ${md(h.text)} (${unitOf(g.file.type)} ${h.page})`).join('\n') + '\n';
  }
  if (notes.length) out += '\n## Notes\n' + notes.map(n => `\n### ${md(n.title || 'Note')}${n.fileName ? ` (${md(n.fileName)})` : ''}\n\n${md(n.body || n.text || '')}\n`).join('');
  download('Fabliau notes.md', out, 'text/markdown');
}
function drawMarks() {
  const out = $('hl-list');
  const q = query.toLowerCase();
  const groups = marks.map(g => ({ ...g, items: g.items.filter(h => !q || (h.text || '').toLowerCase().includes(q) || g.file.name.toLowerCase().includes(q)) })).filter(g => g.items.length);
  if (!groups.length) return out.replaceChildren(el('p', { class: 'study-empty' }, marks.length ? 'No highlights match that search.' : 'No highlights yet. Open a document and highlight something.'));
  out.replaceChildren(...groups.map(g => {
    const cards = el('button', { class: 'btn btn-ghost' }, 'Make flashcards');
    cards.onclick = () => makeCards(g, cards);
    return el('section', { class: 'study-card' },
      el('div', { class: 'study-head' }, el('h2', {}, g.file.name), cards),
      ...g.items.map(h => {
        const row = el('button', { class: 'hl-row', onclick: () => openAt(g.file.id, h.page) }, el('q', {}, h.text || ''), el('span', {}, `${unitOf(g.file.type)} ${h.page}`));
        if (/^#[0-9a-f]{6}$/i.test(h.color)) row.style.borderLeftColor = h.color;
        return row;
      }));
  }));
}
async function renderMarks() {
  const root = $('hl-page');
  if (!root) return;
  if (!$('hl-list')) {
    const search = el('input', { class: 'form-input', type: 'search', placeholder: 'Search your highlights', 'aria-label': 'Search highlights' });
    search.oninput = () => { query = search.value; drawMarks(); };
    root.replaceChildren(el('div', { class: 'study-tools' }, search, el('button', { id: 'hl-export', class: 'btn btn-ghost', onclick: exportNotes }, 'Export notes')),
      el('div', { id: 'hl-list' }, el('p', { class: 'study-empty' }, 'Loading your highlights…')));
  }
  try { await loadMarks(); drawMarks(); } catch { $('hl-list').replaceChildren(el('p', { class: 'study-empty' }, "Couldn't load your highlights.")); }
}

// ── Spaced repetition ──
const DAY = 86400000;
function schedule(card, grade, now = Date.now()) {
  let { interval = 0, ease = 2.5, reps = 0 } = card || {};
  if (grade === 0) return { due: now + 60000, interval: 0, ease: Math.max(1.3, ease - .2), reps: 0 };
  if (grade === 1) { interval = Math.max(1, interval * 1.2); ease = Math.max(1.3, ease - .15); }
  else if (grade === 2) interval = reps === 0 ? 1 : reps === 1 ? 3 : interval * ease;
  else { interval = reps === 0 ? 4 : interval * ease * 1.3; ease += .15; }
  interval = Math.min(365, Math.round(interval));
  return { due: now + interval * DAY, interval, ease: Math.round(ease * 100) / 100, reps: reps + 1 };
}
// Anki's own text import format: the header lines pick the separator and the deck.
function ankiText(deck) {
  const field = v => '"' + String(v).replace(/[\t\r\n]+/g, ' ').replace(/"/g, '""') + '"';
  return ['#separator:tab', '#html:false', '#deck:' + deck.name.replace(/\s+/g, ' '), ...deck.cards.map(c => field(c.front) + '\t' + field(c.back))].join('\n') + '\n';
}
let decks = [], srs = {}, session = null, reviewing = false;
const isDue = c => !srs[c.id] || srs[c.id].due <= Date.now();
async function renderReview() {
  const root = $('review-page');
  if (!root || session || reviewing) return;
  reviewing = true;
  if (!root.children.length) root.replaceChildren(el('p', { class: 'study-empty' }, 'Loading your decks…'));
  try {
    const found = (await api('/api/decks')).decks;
    decks = await Promise.all(found.map(async d => ({ ...d, cards: (await api(`/api/decks/${d.id}/cards`)).cards })));
    srs = (await dbGet(`users/${uid()}/srs`)) || {};
    drawDecks();
  } catch (e) { root.replaceChildren(el('p', { class: 'study-empty' }, e.message)); }
  reviewing = false;
}
function drawDecks() {
  const root = $('review-page');
  session = null;
  if (!decks.length) return root.replaceChildren(el('p', { class: 'study-empty' }, 'No flashcard decks yet. Make cards from the Highlights page or with AI Study.'));
  const due = decks.flatMap(d => d.cards.filter(isDue));
  root.replaceChildren(
    el('div', { class: 'study-card review-top' }, el('div', {}, el('h2', {}, due.length ? `${due.length} card${due.length === 1 ? '' : 's'} to review` : "You're all caught up"),
      el('p', {}, 'Cards you find hard come back sooner.')), due.length ? el('button', { id: 'review-all', class: 'btn btn-primary', onclick: () => start(due) }, 'Start review') : null),
    ...decks.map(d => {
      const mine = d.cards.filter(isDue);
      return el('div', { class: 'study-card deck-row' }, el('div', {}, el('h2', {}, d.name), el('p', {}, `${d.cards.length} card${d.cards.length === 1 ? '' : 's'} · ${mine.length} due`)),
        el('div', { class: 'deck-actions' },
          el('button', { class: 'btn btn-ghost', onclick: async () => {
            if (!(await FolioPlan.allow('export'))) return;
            // Leading symbols are neutralised so a spreadsheet never runs a card as a formula.
            const cell = v => '"' + String(v).replace(/^[=+\-@\t\r]/, "'$&").replace(/"/g, '""') + '"';
            download(d.name + '.csv', ['Front,Back', ...d.cards.map(c => cell(c.front) + ',' + cell(c.back))].join('\r\n'), 'text/csv');
          } }, 'Export CSV'),
          el('button', { class: 'btn btn-ghost', onclick: async () => {
            if (await FolioPlan.allow('export')) download(d.name + '.txt', ankiText(d), 'text/plain');
          } }, 'Export Anki'),
          el('button', { class: 'btn btn-primary', onclick: () => d.cards.length ? start(mine.length ? mine : d.cards) : toast('This deck is empty') }, mine.length ? 'Review' : 'Practise')));
    }));
}
function start(cards) { session = { queue: cards.slice().sort(() => Math.random() - .5), done: 0, shown: false }; step(); }
function step() {
  const root = $('review-page'), card = session.queue[0];
  if (!card) {
    const done = session.done; session = null;
    drawDecks(); return toast(`Review finished: ${done} answer${done === 1 ? '' : 's'}`);
  }
  const face = el('button', { class: 'review-card' + (session.shown ? ' flipped' : ''), onclick: reveal },
    el('span', {}, session.shown ? 'Answer' : 'Question'), el('p', {}, session.shown ? card.back : card.front), session.shown ? el('small', {}, card.front) : null);
  const label = g => { const s = schedule(srs[card.id], g); return s.interval ? s.interval + (s.interval === 1 ? ' day' : ' days') : 'soon'; };
  root.replaceChildren(
    el('div', { class: 'review-bar' }, el('span', {}, `${session.queue.length} left`), el('button', { class: 'btn btn-ghost', onclick: drawDecks }, 'Stop')),
    face,
    session.shown ? el('div', { class: 'grades' }, ...['Again', 'Hard', 'Good', 'Easy'].map((name, g) => el('button', { class: 'grade g' + g, onclick: () => grade(g) }, el('b', {}, name), el('span', {}, label(g)))))
      : el('button', { id: 'show-answer', class: 'btn btn-primary', onclick: reveal }, 'Show answer'));
}
function reveal() { if (session && !session.shown) { session.shown = true; step(); } }
function grade(g) {
  if (!session?.shown) return;
  const card = session.queue.shift();
  window.FolioExtras?.add();
  srs[card.id] = schedule(srs[card.id], g);
  dbSet(`users/${uid()}/srs/${card.id}`, srs[card.id]).catch(() => toast("Couldn't save your progress"));
  if (g === 0) session.queue.splice(Math.min(3, session.queue.length), 0, card);
  session.done++; session.shown = false; step();
}
document.addEventListener('keydown', e => {
  if (!session || $('viewer')?.classList.contains('open') || ['INPUT', 'TEXTAREA', 'SELECT'].includes(e.target.tagName)) return;
  if (!session.shown && (e.key === ' ' || e.key === 'Enter')) { e.preventDefault(); reveal(); }
  else if (session.shown && /^[1-4]$/.test(e.key)) grade(+e.key - 1);
});

let timer;
function refresh() {
  clearTimeout(timer);
  timer = setTimeout(() => {
    if (!uid() || $('viewer')?.classList.contains('open')) return;
    drawContinue().catch(() => {});
    renderMarks(); renderReview();
  }, 250);
}
const basicDash = renderDash;
renderDash = () => { basicDash(); refresh(); };
// One card into the document's own deck, creating the deck the first time.
async function addCard(file, front, back) {
  const { decks: mine } = await api('/api/decks');
  const deck = mine.find(d => d.documentId === file.id) || await api('/api/decks', { name: file.name.slice(0, 80), documentId: file.id });
  return (await api(`/api/decks/${deck.id}/cards`, { cards: [{ front, back }] })).added;
}
window.FolioStudy = { openAt, schedule, gapCard, ankiText, addCard, api };
})();
