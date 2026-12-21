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
  if (!res.ok) throw Object.assign(new Error(data.message || 'Something went wrong.'), { code: data.error, upgrade: data.upgrade });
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
  const resume = !window.FolioMore?.prefs().noResume;
  if (!page && !resume) localStorage.removeItem('folio_page_' + id);
  if (!page && resume) { try { page = (await dbGet(`users/${uid()}/progress/${id}`))?.page; } catch { /* use this browser's copy */ } }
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
closeViewer = () => { if (Date.now() - openedAt > 3500) remember(true); basicClose(); setTimeout(() => { refresh(); progressAsked = false; renderFiles(); renderHistory(); }, 600); };

// ── Highlights page ──
const ui = () => window.FolioUI;
let marks = [], query = '', only = 'all', cards = new Map();
async function loadMarks() {
  const all = (await dbGet(`users/${uid()}/annotations`)) || {};
  marks = allFiles.map(file => ({
    file,
    items: Object.entries(all[file.id] || {}).flatMap(([n, page]) => list(page?.highlights).map(h => ({ ...h, page: +n })))
      .sort((a, b) => a.page - b.page || (a.createdAt || 0) - (b.createdAt || 0)),
  })).filter(g => g.items.length);
}
// Cards already made, by document, so a highlight can say it is in Review.
async function loadCards() {
  const { decks: found } = await api('/api/decks');
  cards = new Map(await Promise.all(found.filter(d => d.documentId).map(async d => [d.documentId, (await api(`/api/decks/${d.id}/cards`)).cards])));
}
const inDeck = (fileId, h) => {
  const gap = gapCard(h.text || '');
  return !!gap && (cards.get(fileId) || []).some(c => c.front === gap.front);
};
const shortPage = (type, n) => type === 'pdf' ? `p. ${n}` : `${unitOf(type)} ${n}`;
// A fill-the-gap card: the longest word is hidden.
function gapCard(text) {
  const word = (text.match(/[\p{L}\p{N}'’-]{5,}/gu) || []).sort((a, b) => b.length - a.length)[0];
  if (!word || text.split(/\s+/).length < 3) return null;
  return { front: text.replace(word, '_____').slice(0, 500), back: word };
}
async function saveCards(file, found) {
  const { decks: mine } = await api('/api/decks');
  const deck = mine.find(d => d.documentId === file.id) || await api('/api/decks', { name: file.name.slice(0, 80), documentId: file.id });
  let added = 0;
  for (let i = 0; i < found.length; i += 40) added += (await api(`/api/decks/${deck.id}/cards`, { cards: found.slice(i, i + 40) })).added;
  return added;
}
// One group, one highlight, or everything on the page.
async function makeCards(groups, button) {
  const work = groups.map(g => [g.file, g.items.filter(h => !inDeck(g.file.id, h)).map(h => gapCard(h.text || '')).filter(Boolean)]).filter(([, c]) => c.length);
  if (!work.length) return toast(groups.some(g => g.items.some(h => inDeck(g.file.id, h))) ? 'These are already in Review' : 'Highlight a few full sentences first');
  button.disabled = true;
  let added = 0;
  try {
    for (const [file, found] of work) added += await saveCards(file, found);
    toast(added ? `Added ${added} card${added === 1 ? '' : 's'}. Find them in Review.` : 'These cards are already in the deck');
  } catch (e) { e.code === 'deck_limit' ? FolioPlan.upsell(e.message, 'Pro') : toast(e.message); }
  await loadCards().catch(() => {});
  drawMarks();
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
  if (!out) return;
  const { el: make, plural } = ui();
  const q = query.toLowerCase();
  const total = marks.reduce((n, g) => n + g.items.length, 0);
  if (only !== 'all' && !marks.some(g => g.file.id === only)) only = 'all';
  $('pg-sub').textContent = `${plural(total, 'highlight')} across ${plural(marks.length, 'document')}`;
  const all = make('button', { type: 'button', class: 'btn btn-primary d-only', onclick: e => makeCards(marks, e.currentTarget) }, ui().icon('cards'), 'Turn all into flashcards');
  $('hl-actions').replaceChildren(...(total ? [all, make('span', { class: 'pill m' }, `${total} saved`)] : []));
  const chip = (id, label) => make('button', { type: 'button', class: 'fchip' + (only === id ? ' on' : ''), 'aria-pressed': String(only === id), onclick: () => { only = id; drawMarks(); } }, label);
  const short = name => name.replace(/\.[a-z0-9]+$/i, '').slice(0, 28);
  $('hl-chips').replaceChildren(...(marks.length ? [chip('all', `All (${total})`), ...marks.map(g => chip(g.file.id, `${short(g.file.name)} (${g.items.length})`))] : []));
  const groups = marks.filter(g => only === 'all' || g.file.id === only)
    .map(g => ({ ...g, items: g.items.filter(h => !q || [h.text, h.note, g.file.name].some(v => (v || '').toLowerCase().includes(q))) })).filter(g => g.items.length);
  if (!groups.length) return out.replaceChildren(make('p', { class: 'empty-line' }, marks.length ? 'No highlights match that search.' : 'No highlights yet. Open a document and highlight something.'));
  let n = 0;
  out.replaceChildren(...groups.map(g => make('section', { class: 'hl-group' },
    make('div', { class: 'block-head' }, make('h2', { class: 'eyebrow' }, g.file.name), make('span', { class: 'mono' }, plural(g.items.length, 'highlight'))),
    g.items.map(h => {
      const dot = make('i', { class: 'hl-dot' });
      dot.style.background = /^#[0-9a-f]{6}$/i.test(h.color) ? h.color : 'var(--accent)';
      const row = make('article', { class: 'hl-item' }, dot,
        make('button', { type: 'button', class: 'hl-quote', onclick: () => openAt(g.file.id, h.page) }, make('span', {}, `“${h.text || ''}”`)),
        make('div', { class: 'hl-side' }, make('span', { class: 'mono' }, shortPage(g.file.type, h.page)),
          inDeck(g.file.id, h) ? make('span', { class: 'pill accent' }, 'In Review')
            : make('button', { type: 'button', class: 'btn btn-ghost', onclick: e => makeCards([{ file: g.file, items: [h] }], e.currentTarget) }, '+ Card')),
        h.note ? make('p', { class: 'hl-note' }, make('b', {}, 'Note:'), h.note) : null);
      row.style.setProperty('--i', Math.min(n++, 12));
      return row;
    }))),
    make('p', {}, make('button', { id: 'hl-export', type: 'button', class: 'link', onclick: exportNotes }, 'Export notes')));
}
let marking = false;
async function renderMarks() {
  const root = $('hl-page');
  if (!root || marking) return;
  marking = true;
  if (!$('hl-list')) {
    const { el: make, icon } = ui();
    const search = make('input', { type: 'search', placeholder: 'Search highlights or margin notes…', 'aria-label': 'Search highlights' });
    search.oninput = () => { query = search.value; drawMarks(); };
    root.replaceChildren(make('label', { class: 'search-box' }, icon('search'), search), make('div', { id: 'hl-chips', class: 'chips' }),
      make('div', { id: 'hl-list' }, make('p', { class: 'empty-line' }, 'Loading your highlights…')));
  }
  try {
    await loadMarks(); drawMarks();
    await loadCards().then(drawMarks).catch(() => {});
  } catch { $('hl-list').replaceChildren(ui().el('p', { class: 'empty-line' }, "Couldn't load your highlights.")); }
  marking = false;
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
let decks = [], srs = {}, session = null, reviewing = false, scope = 'all';
// Typing answers into blank cards can be switched off; the choice is remembered on this device.
let typeAnswers = (() => { try { return localStorage.getItem('fabliau_review_typing') !== '0'; } catch { return true; } })();
const setTyping = on => { typeAnswers = on; try { localStorage.setItem('fabliau_review_typing', on ? '1' : '0'); } catch {} };
addEventListener('folio-device', () => { try { typeAnswers = localStorage.getItem('fabliau_review_typing') !== '0'; } catch {} });
const isDue = c => !srs[c.id] || srs[c.id].due <= Date.now();
async function renderReview() {
  const root = $('review-page');
  if (!root || session || reviewing) return;
  reviewing = true;
  if (!root.children.length) root.replaceChildren(ui().el('p', { class: 'empty-line' }, 'Loading your decks…'));
  try {
    const found = (await api('/api/decks')).decks;
    decks = await Promise.all(found.map(async d => ({ ...d, cards: (await api(`/api/decks/${d.id}/cards`)).cards })));
    srs = (await dbGet(`users/${uid()}/srs`)) || {};
    // Where each gap-fill card came from, so the card can name its page.
    await loadMarks().catch(() => {});
    start(scope);
  } catch (e) { root.replaceChildren(ui().el('p', { class: 'empty-line' }, e.message)); }
  reviewing = false;
}
function source(card) {
  const deck = decks.find(d => d.cards.some(c => c.id === card.id));
  const group = marks.find(g => g.file.id === deck?.documentId);
  const hit = group?.items.find(h => gapCard(h.text || '')?.front === card.front);
  return (deck?.name || 'Flashcard') + (hit ? ` · ${shortPage(group.file.type, hit.page)}` : '');
}
// Starts a round: the due cards of everything or of one deck. A deck with nothing due is practised whole.
function start(id) {
  scope = decks.some(d => d.id === id) ? id : 'all';
  const deck = decks.find(d => d.id === scope);
  let queue = deck ? deck.cards.filter(isDue) : decks.flatMap(d => d.cards.filter(isDue));
  if (deck && !queue.length) queue = deck.cards.slice();
  session = queue.length ? { queue: queue.sort(() => Math.random() - .5), done: 0, shown: false } : null;
  draw();
}
const dueCount = () => decks.reduce((n, d) => n + d.cards.filter(isDue).length, 0);
function decksBlock() {
  const { el: make, icon, openMenu, plural } = ui();
  const exported = async run => { if (await FolioPlan.allow('export')) run(); };
  // Leading symbols are neutralised so a spreadsheet never runs a card as a formula.
  const cell = v => '"' + String(v).replace(/^[=+\-@\t\r]/, "'$&").replace(/"/g, '""') + '"';
  return make('section', { class: 'block decks-block' }, make('h2', { class: 'eyebrow' }, 'Your decks'),
    make('div', { class: 'decks' }, decks.map((d, i) => {
      const more = make('button', { type: 'button', class: 'dots', 'aria-label': 'Options for ' + d.name }, icon('dots'));
      more.onclick = e => {
        e.stopPropagation();
        openMenu(more, [
          [d.cards.some(isDue) ? 'Review' : 'Practise', () => d.cards.length ? start(d.id) : toast('This deck is empty')],
          ['Export CSV', () => exported(() => download(d.name + '.csv', ['Front,Back', ...d.cards.map(c => cell(c.front) + ',' + cell(c.back))].join('\r\n'), 'text/csv'))],
          ['Export Anki', () => exported(() => download(d.name + '.txt', ankiText(d), 'text/plain'))],
        ]);
      };
      const card = make('div', { class: 'card deck' },
        make('button', { type: 'button', class: 'deck-main', onclick: () => d.cards.length ? start(d.id) : toast('This deck is empty') },
          make('strong', {}, d.name), make('span', {}, `${d.cards.filter(isDue).length} due · ${plural(d.cards.length, 'card')}`)), more);
      card.style.setProperty('--i', Math.min(i, 9));
      return card;
    })));
}
function draw() {
  const root = $('review-page');
  if (!root) return;
  const { el: make, plural } = ui();
  const due = dueCount(), pill = $('due-pill');
  pill.hidden = !decks.length;
  pill.textContent = `${due} due today`;
  if (!decks.length) return root.replaceChildren(make('p', { class: 'empty-line' }, 'No flashcard decks yet. Make cards from the Highlights page or with AI Study.'));
  const pick = make('select', { class: 'sel', 'aria-label': 'Which cards' }, make('option', { value: 'all' }, `All due cards (${due})`),
    decks.map(d => make('option', { value: d.id }, `${d.name} (${d.cards.filter(isDue).length} due)`)));
  pick.value = scope;
  pick.onchange = () => start(pick.value);
  const top = make('div', { class: 'rv-top' }, pick);
  if (!session) {
    if (chatOpen) setChat(false);
    return root.replaceChildren(top, make('div', { class: 'card ai-panel-card' }, make('strong', {}, "You're all caught up"),
      make('span', { class: 'muted' }, 'Cards you find hard come back sooner. Pick a deck to practise it anyway.')), decksBlock());
  }
  const card = session.queue[0], at = session.done + 1, of = session.done + session.queue.length;
  const fill = make('i'); fill.style.width = at / of * 100 + '%';
  const sw = make('button', { type: 'button', class: 'switch', role: 'switch', 'aria-checked': String(typeAnswers), 'aria-label': 'Type answers', onclick: () => { setTyping(!typeAnswers); draw(); } }, make('i'));
  top.append(make('label', { class: 'rv-type-switch' }, sw, 'Type answers'),
    make('div', { class: 'rv-count' }, make('span', { class: 'mono' }, `Card ${at} of ${of}`), make('div', { class: 'bar' }, fill)));
  const res = session.result, typing = typeAnswers && hasBlank(card.front) && !session.shown;
  const body = [
    make('span', { class: 'qcard-head' }, make('span', {}, source(card)), make('span', {}, session.shown ? 'Answer' : 'Question')),
    make('p', {}, session.shown ? card.back : card.front),
  ];
  let input = null;
  if (session.shown) {
    body.push(make('span', { class: 'from' }, card.front));
    // Typed answers are checked for you; for the rest you say whether you knew it.
    if (res) body.push(make('div', { class: 'verdict ' + (res.correct ? 'right' : 'wrong') },
      make('strong', {}, res.correct ? 'Right' : 'Wrong'),
      make('span', {}, (res.typed ? `You typed: ${res.typed}. ` : '') + (res.close ? 'Small typo ignored. ' : '') + (res.next.interval ? `Back in ${plural(res.next.interval, 'day')}` : 'Coming back soon'))));
  } else if (typing) {
    input = make('input', { type: 'text', class: 'rv-type', placeholder: 'Type the missing word', 'aria-label': 'Your answer', autocomplete: 'off', autocapitalize: 'off', spellcheck: 'false' });
    input.onkeydown = e => { if (e.key === 'Enter' && !e.isComposing && e.keyCode !== 229) { e.preventDefault(); check(input.value); } };
    body.push(input);
  } else body.push(make('small', {}, 'Click card to reveal answer'));
  const face = typing || res
    ? make('div', { class: 'card qcard static' + (session.shown ? ' back' : '') }, ...body)
    : make('button', { type: 'button', class: 'card qcard' + (session.shown ? ' back' : ''), onclick: reveal }, ...body);
  const actions = !session.shown
    ? (typing
      ? [make('button', { type: 'button', class: 'btn btn-primary', onclick: () => check(input.value) }, 'Check'),
         make('button', { type: 'button', class: 'btn btn-ghost', onclick: reveal }, 'Show answer')]
      : [make('button', { id: 'show-answer', type: 'button', class: 'btn btn-primary', onclick: reveal }, 'Show answer')])
    : res
      ? [make('button', { id: 'next-card', type: 'button', class: 'btn btn-primary', onclick: next }, 'Next')]
      : [['Incorrect', false], ['Correct', true]].map(([name, ok]) => make('button', { type: 'button', class: 'btn btn-ghost grade ' + (ok ? 'ok' : 'no'), onclick: () => mark(ok) }, name));
  root.replaceChildren(top, face,
    make('div', { class: 'rv-actions' }, ...actions),
    make('div', { class: 'rv-ask' }, make('button', { type: 'button', class: 'btn btn-ghost', onclick: () => setChat(!chatOpen) }, ui().icon('spark'), 'Ask AI about this card')),
    decksBlock());
  if (input) input.focus(); else $('next-card')?.focus();
  syncChat();
}

// ── Ask AI about the card on screen: a side panel (a bottom sheet on phones). Chats are saved per card. ──
const chatPath = id => `users/${uid()}/cardChats/${id}`;
const MAX_SAVED_MESSAGES = 60;
let chatBox = null, chatOpen = false, chat = { cardId: null, deckId: null, messages: [], busy: false };
const chatPct = u => `${Math.round((u.percent ?? u.used / u.limit * 100) * 10) / 10}% of this month's AI used · ${u.tier[0].toUpperCase() + u.tier.slice(1)}`;
function buildChat() {
  if (chatBox) return;
  const { el: make, icon } = ui();
  const box = make('textarea', { id: 'rv-chat-q', rows: '2', maxlength: '1000', placeholder: 'Ask about this card', 'aria-label': 'Your question' });
  box.onkeydown = e => {
    if (e.key !== 'Enter' || e.shiftKey || e.isComposing || e.keyCode === 229) return;
    e.preventDefault();
    sendCard();
  };
  const quick = text => make('button', { type: 'button', class: 'ai-sel', onclick: () => sendCard(text) }, text);
  chatBox = make('aside', { id: 'rv-chat', class: 'rv-chat', 'aria-label': 'Ask AI about this card' },
    make('div', { class: 'ai-head' }, make('strong', {}, icon('spark'), 'Ask AI'),
      make('span', { class: 'rv-chat-btns' },
        make('button', { type: 'button', class: 'link', onclick: clearChat }, 'Clear'),
        make('button', { type: 'button', class: 'ai-x', 'aria-label': 'Close', onclick: () => setChat(false) }, icon('x')))),
    make('div', { id: 'rv-chat-meter', class: 'ai-meter' }),
    make('div', { id: 'rv-chat-out', class: 'rv-chat-out' }),
    make('div', { id: 'rv-chat-status', class: 'rv-chat-status', role: 'status' }),
    make('div', { id: 'rv-chat-quick', class: 'rv-chat-quick' }, quick('Explain simply'), quick('Give an example'), quick('Test me')),
    make('div', { class: 'ai-composer' }, box, make('button', { type: 'button', id: 'rv-chat-send', class: 'btn btn-primary', onclick: () => sendCard() }, 'Send')),
    make('div', { class: 'ai-hint' }, 'Enter to send, Shift+Enter for a new line. Each message uses a little of this month\'s AI. AI can be wrong.'));
  document.body.append(chatBox);
}
function setChat(open) {
  chatOpen = open;
  buildChat();
  chatBox.classList.toggle('open', open);
  if (!open) return;
  syncChat();
  api('/api/ai/usage').then(u => { $('rv-chat-meter').textContent = chatPct(u); }).catch(() => {});
  $('rv-chat-q').focus();
}
// Follows the card on screen: opens that card's saved chat, or closes the panel when the round is over.
async function syncChat() {
  if (!chatOpen) return;
  const card = session?.queue[0];
  if (!card) return setChat(false);
  if (chat.cardId === card.id) return;
  const mine = chat = { cardId: card.id, deckId: decks.find(d => d.cards.some(c => c.id === card.id))?.id, messages: [], busy: false };
  drawChat();
  try {
    const saved = await dbGet(chatPath(card.id));
    if (chat === mine && !mine.messages.length && Array.isArray(saved?.messages)) { mine.messages = saved.messages.filter(m => m && (m.role === 'user' || m.role === 'ai') && typeof m.text === 'string'); drawChat(); }
  } catch { toast("Couldn't load this card's chat"); }
}
function drawChat() {
  const out = $('rv-chat-out');
  if (!out) return;
  const { el: make } = ui();
  out.replaceChildren(...(chat.messages.length ? chat.messages.map(m => {
    if (m.role === 'user') return make('div', { class: 'ai-msg user' }, m.text);
    const view = make('div', { class: 'ai-md' });
    AIText.renderMarkdown(view, m.text);
    return make('div', { class: 'ai-msg bot' }, view);
  }) : [make('p', { class: 'ai-empty' }, 'Ask anything about this card. Your chat is saved with it.')]));
  $('rv-chat-quick').style.display = chat.messages.length ? 'none' : '';
  out.scrollTop = out.scrollHeight;
}
async function sendCard(preset) {
  const st = chat, box = $('rv-chat-q'), query = String(preset || box.value).trim();
  if (!st.cardId || !st.deckId || !query || st.busy) return;
  st.busy = true; $('rv-chat-send').disabled = true;
  const history = st.messages.slice();
  st.messages.push({ role: 'user', text: query });
  if (!preset) box.value = '';
  $('rv-chat-status').textContent = 'Thinking…';
  drawChat();
  try {
    const res = await api('/api/ai/study', { action: 'chat_card', deckId: st.deckId, cardId: st.cardId, userQuery: query, history });
    st.messages.push({ role: 'ai', text: res.result });
    $('rv-chat-status').textContent = res.costPercent ? `Used ${res.costPercent}% of this month's AI.` : '';
    if (res.usage) $('rv-chat-meter').textContent = chatPct(res.usage);
    dbSet(chatPath(st.cardId), { deckId: st.deckId, updatedAt: Date.now(), messages: st.messages.slice(-MAX_SAVED_MESSAGES).map(m => ({ role: m.role, text: m.text.slice(0, 4000) })) })
      .catch(() => toast("Couldn't save this chat"));
  } catch (e) {
    // Nothing was charged: put the question back so it can be sent again.
    st.messages.pop();
    if (!preset && chat === st) box.value = query;
    $('rv-chat-status').replaceChildren(e.message, ...(e.upgrade ? [' ', ui().el('a', { href: e.upgrade.url, class: 'link' }, `See ${e.upgrade.tier === 'pro' ? 'Pro' : 'Ultra'}`)] : []));
  }
  st.busy = false;
  if (chat === st) { $('rv-chat-send').disabled = false; drawChat(); }
}
async function clearChat() {
  if (!chat.cardId || chat.busy || !chat.messages.length || !confirm("Delete this card's chat?")) return;
  const id = chat.cardId;
  chat.messages = [];
  drawChat();
  try { await dbDel(chatPath(id)); } catch { toast("Couldn't delete the chat"); }
}
// A card with a blank ("_____") can be answered by typing. Case, punctuation, accents, extra spaces and a leading the/a/an are ignored, and a small typo is forgiven.
const hasBlank = text => /_{2,}|\[\s*(?:\.{3}|\u2026)\s*\]/.test(String(text));
const norm = text => {
  const plain = String(text).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^\p{L}\p{N}\s]/gu, '').replace(/\s+/g, ' ').trim();
  return plain.replace(/^(?:the|a|an) (?=\S)/, '');
};
// Right schedules the card as Good, wrong as Again. It is saved as soon as the answer is known.
function apply(correct, typed, close = false) {
  const card = session.queue[0];
  window.FolioExtras?.add();
  srs[card.id] = schedule(srs[card.id], correct ? 2 : 0);
  dbSet(`users/${uid()}/srs/${card.id}`, srs[card.id]).catch(() => toast("Couldn't save your progress"));
  session.result = { correct, typed, close, next: srs[card.id] };
}
function reveal() { if (session && !session.shown) { session.shown = true; session.result = null; draw(); } }
// Edit distance where swapping two neighbouring letters counts as one slip.
function slips(a, b) {
  const d = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)]);
  for (let j = 1; j <= b.length; j++) d[0][j] = j;
  for (let i = 1; i <= a.length; i++) for (let j = 1; j <= b.length; j++) {
    d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) d[i][j] = Math.min(d[i][j], d[i - 2][j - 2] + 1);
  }
  return d[a.length][b.length];
}
// Exact once tidied, or off by a small typo. Short answers and anything with a digit must be exact.
function matches(typed, answer) {
  const a = norm(typed), b = norm(answer);
  if (a === b) return { ok: true, close: false };
  const allowed = /\d/.test(b) ? 0 : b.length >= 14 ? 2 : b.length >= 6 ? 1 : 0;
  return allowed && slips(a, b) <= allowed ? { ok: true, close: true } : { ok: false, close: false };
}
function check(value) {
  if (!session || session.shown) return;
  if (!String(value).trim()) return toast('Type an answer, or choose Show answer');
  const hit = matches(value, session.queue[0].back);
  apply(hit.ok, String(value).trim().slice(0, 200), hit.close);
  session.shown = true;
  draw();
}
// After revealing, you say whether you knew it.
function mark(correct) {
  if (!session?.shown || session.result) return;
  apply(correct);
  next();
}
function next() {
  if (!session?.shown || !session.result) return;
  const card = session.queue.shift();
  if (!session.result.correct) session.queue.splice(Math.min(3, session.queue.length), 0, card);
  session.done++; session.shown = false; session.result = null;
  if (!session.queue.length) { toast(`Review finished: ${session.done} answer${session.done === 1 ? '' : 's'}`); session = null; }
  draw();
}
document.addEventListener('keydown', e => {
  if (!session || $('viewer')?.classList.contains('open') || $('palette') || ['INPUT', 'TEXTAREA', 'SELECT', 'BUTTON'].includes(e.target.tagName)) return;
  const k = e.key.toLowerCase();
  if (!session.shown) { if ((k === ' ' || k === 'enter') && !(typeAnswers && hasBlank(session.queue[0].front))) { e.preventDefault(); reveal(); } }
  else if (session.result) { if (k === ' ' || k === 'enter') { e.preventDefault(); next(); } }
  else if (k === '1' || k === 'i') mark(false);
  else if (k === '2' || k === 'c') mark(true);
});

let timer;
function refresh() {
  clearTimeout(timer);
  timer = setTimeout(() => {
    if (!uid() || $('viewer')?.classList.contains('open')) return;
    renderMarks(); renderReview();
  }, 250);
}
const basicDash = renderDash;
renderDash = () => { basicDash(); refresh(); };
// One card into the document's own deck, creating the deck the first time.
const addCard = (file, front, back) => saveCards(file, [{ front, back }]);
window.FolioStudy = { exportAll: async () => { await loadMarks(); await exportNotes(); }, openAt, schedule, gapCard, ankiText, addCard, api };
})();
