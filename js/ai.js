// AI Study: toolbar menu, side panel, quiz window and cloud flashcard decks.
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

const $ = id => document.getElementById(id);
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
const isSlides = () => activeFileType === 'pptx';
const unit = () => isSlides() ? 'Slide' : 'Page';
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

// ── Panel ──
function build() {
  const menu = h('div', { id: 'ai-menu', role: 'menu' },
    ...Object.entries(ACTIONS).map(([k, a]) => h('button', { role: 'menuitem', onclick: () => open(k) }, a.label)));
  const trigger = h('button', { id: 'ai-btn', class: 'ai-btn', 'aria-haspopup': 'menu', onclick: e => {
    e.stopPropagation();
    const r = trigger.getBoundingClientRect();
    menu.style.top = r.bottom + 6 + 'px';
    menu.style.left = Math.max(8, Math.min(r.left, innerWidth - 220)) + 'px';
    menu.classList.toggle('open');
  } }, '✨ AI Study');
  const share = document.querySelector('#viewer [onclick="openShareModal()"]');
  share.parentNode.insertBefore(trigger, share);
  document.addEventListener('click', () => menu.classList.remove('open'));

  const panel = h('aside', { id: 'ai-panel', 'aria-label': 'AI Study' },
    h('div', { class: 'ai-head' }, h('strong', {}, '✨ AI Study'), h('button', { class: 'ai-x', 'aria-label': 'Close', onclick: close }, '✕')),
    h('div', { class: 'ai-meter' }, h('div', { id: 'ai-meter-text' }), h('div', { class: 'ai-bar' }, h('i', { id: 'ai-meter-fill' })),
      h('a', { id: 'ai-upgrade', href: 'pricing.html' }, 'Upgrade for more credits')),
    h('div', { class: 'ai-tabs' }, ...Object.entries(ACTIONS).map(([k, a]) => h('button', { 'data-a': k, onclick: () => open(k) }, a.label))),
    h('div', { id: 'ai-form' }), h('div', { id: 'ai-status', role: 'status' }), h('div', { id: 'ai-out' }),
    h('p', { class: 'ai-note' }, 'The text you pick is sent to OpenAI to create the answer. AI can be wrong, so check important facts.'));
  const quiz = h('div', { id: 'ai-quiz', role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Practice quiz' }, h('div', { class: 'ai-quiz-box' }));
  document.body.append(menu, panel, quiz);
}

function setUsage(u) {
  usage = u;
  $('ai-meter-text').textContent = `${u.used} / ${u.limit} AI credits used · ${u.tier[0].toUpperCase() + u.tier.slice(1)}`;
  $('ai-meter-fill').style.width = Math.min(100, u.used / u.limit * 100) + '%';
  $('ai-upgrade').style.display = u.upgrade ? '' : 'none';
}
const status = msg => { $('ai-status').textContent = msg || ''; };
function showError(e) {
  status('');
  const box = h('div', { class: 'ai-error' }, h('p', {}, e.message));
  if (e.upgrade) box.append(h('a', { class: 'btn btn-primary', href: e.upgrade.url }, `See ${e.upgrade.tier === 'pro' ? 'Pro' : 'Ultra'}`));
  $('ai-out').replaceChildren(box);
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
  await buildForm(mine);
  if (mine !== session) return;
  if (!usage) { try { setUsage(await api('/api/ai/usage')); } catch (e) { showError(e); } }
  if (opts.run) run();
}

const field = (label, control) => h('label', { class: 'ai-field' }, h('span', {}, label), control);
const option = (value, text) => h('option', { value }, text);

async function buildForm(mine) {
  const form = h('div');
  if (action === 'chat_document') {
    form.append(field('Question', h('textarea', { id: 'ai-q', rows: '3', maxlength: '1000', placeholder: 'Ask about this document' })));
  } else {
    const scope = h('select', { id: 'ai-scope' });
    if (selection) scope.append(option('selection', 'Selected text'));
    scope.append(option('current', `This ${unit().toLowerCase()}`), option('range', `${unit()} range`));
    const list = await chapters();
    if (mine !== session) return;
    list.forEach(c => scope.append(option(`ch:${c.from}:${c.to}`, `Chapter: ${c.title.slice(0, 50)}`)));
    if (action === 'generate_quiz') scope.append(option('notes', 'My notes and saved quotes'));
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
    form.append(field('Save to', deck), nameField,
      field('Cards', h('select', { id: 'ai-count' }, ...[3, 5, 8, 10].map(n => option(String(n), String(n))))));
    form.querySelector('#ai-count').value = '5';
    if (API) api('/api/decks').then(({ decks }) => {
      decks.forEach(d => deck.append(option(d.id, `${d.name} (${d.count})`)));
      const own = decks.find(d => d.documentId === activeFileId);
      if (own) { deck.value = own.id; deck.onchange(); }
    }).catch(() => {});
  }
  form.append(h('button', { id: 'ai-run', class: 'btn btn-primary', onclick: run }, ACTIONS[action].run));
  if (mine === session) $('ai-form').replaceChildren(form);
}

async function gatherText() {
  const scope = $('ai-scope').value;
  if (scope === 'selection') return selection;
  if (scope === 'notes') return notesText();
  if (scope === 'current') return rangeText(current(), current());
  if (scope.startsWith('ch:')) { const [, a, b] = scope.split(':'); return rangeText(+a, +b); }
  const from = Math.max(1, +$('ai-from').value || 1), to = Math.min(total(), +$('ai-to').value || from);
  return rangeText(Math.min(from, to), Math.max(from, to));
}

async function run() {
  if (busy) return;
  busy = true;
  const mine = session, doing = action, documentId = activeFileId, fileName = activeFileObj?.name || '';
  const btn = $('ai-run'); btn.disabled = true;
  $('ai-out').replaceChildren(); status('Working…');
  try {
    if (!API) await api('');
    const body = { action: doing, documentId };
    if (doing === 'chat_document') {
      body.userQuery = $('ai-q').value.trim();
      if (!body.userQuery) throw new Error('Type a question first.');
      if (!usage) setUsage(await api('/api/ai/usage'));
      if (!usage.chat) throw Object.assign(new Error('Chat and Explain are included with Pro and Ultra.'), { upgrade: usage.upgrade });
      const max = usage.tier === 'ultra' ? 23000 : 11000;
      const picked = selection ? [{ n: current(), text: selection }] : AIText.search(await documentChunks(), body.userQuery, max);
      if (!picked.length) throw new Error('No readable text found. Scanned pages have no text to read.');
      body.chunks = picked.map(c => ({ [isSlides() ? 'slide' : 'page']: c.n, text: c.text }));
    } else {
      body.contextText = (await gatherText()).slice(0, MAX + 1);
      if (body.contextText.length < 40) throw new Error('Not enough readable text there. Try a longer section.');
    }
    if (doing === 'generate_flashcards') {
      body.targetCount = +$('ai-count').value;
      if ($('ai-deck').value) body.deckId = $('ai-deck').value;
      else body.newDeckName = $('ai-deck-name').value;
    }
    if (activeFileId !== documentId) return;
    status('Thinking…');
    const res = await api('/api/ai/study', { body });
    if (mine !== session) return;
    status([res.cached ? 'Saved answer, no credit used.' : '', res.truncated ? 'Long selection: only the first part was used.' : ''].join(' ').trim());
    if (doing === 'generate_flashcards') showCards(res);
    else if (doing === 'generate_quiz') showQuiz(res.result);
    else showText(res.result, doing, { documentId, fileName, question: body.userQuery });
  } catch (e) {
    if (mine === session) showError(e);
  } finally {
    busy = false;
    if ($('ai-run')) $('ai-run').disabled = false;
  }
}

function showText(markdown, doing, meta) {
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
  const save = h('button', { class: 'btn btn-ghost', onclick: async () => {
    save.disabled = true;
    try {
      const title = (doing === 'summarize_section' ? 'Summary: ' + meta.fileName : meta.question).slice(0, 120);
      await dbPush(`users/${uid()}/notes`, { title, body: markdown, text: markdown, fileId: meta.documentId, fileName: meta.fileName, page: null, type: 'note', createdAt: Date.now() });
      save.textContent = 'Saved to Notes';
    } catch { save.disabled = false; toast("Couldn't save the note"); }
  } }, 'Save to Notes');
  $('ai-out').replaceChildren(view, save);
}

function showCards(res) {
  const added = res.deck.added;
  $('ai-out').replaceChildren(
    h('p', {}, added ? `Added ${added} card${added === 1 ? '' : 's'} to “${res.deck.name}”.` : `These cards are already in “${res.deck.name}”.`),
    ...res.result.map(c => h('div', { class: 'ai-card' }, h('strong', {}, c.front), h('div', {}, c.back))),
    h('button', { class: 'btn btn-ghost', onclick: () => { deckChoice = res.deck.id; openFlashcards(); } }, 'Open deck'));
  const select = $('ai-deck');
  if (![...select.options].some(o => o.value === res.deck.id)) select.append(option(res.deck.id, res.deck.name));
  select.value = res.deck.id; select.onchange();
}

function showQuiz(questions) {
  const box = document.querySelector('.ai-quiz-box');
  let i = 0, score = 0;
  const shut = h('button', { class: 'ai-x', 'aria-label': 'Close quiz', onclick: () => $('ai-quiz').classList.remove('open') }, '✕');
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
    const cards = h('button', { class: 'ai-sel', onclick: pick('generate_flashcards') }, '✨ Flashcards');
    const explain = h('button', { class: 'ai-sel', onclick: async () => {
      const text = selectedTextRange;
      if (!text) return;
      dismissSelToolbar();
      await open('chat_document', { selection: text });
      $('ai-q').value = 'Explain this in simple terms.';
      run();
    } }, '✨ Explain');
    tb.insertBefore(cards, tb.lastElementChild);
    tb.insertBefore(explain, tb.lastElementChild);
  }
  const left = parseFloat(tb.style.left) || 8;
  tb.style.left = Math.max(8, Math.min(left, innerWidth - tb.offsetWidth - 8)) + 'px';
};

const originalClose = closeViewer;
closeViewer = function () { session++; close(); originalClose(); };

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

build();
})();
