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
    form.append(h('div', { id: 'ai-attach', class: 'ai-attach' }), h('div', { class: 'ai-composer' }, box, send), h('div', { class: 'ai-hint' }, 'Enter to send, Shift+Enter for a new line'));
    if (mine === session) { $('ai-form').replaceChildren(form); drawAttached(); }
    return;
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
    if (body.contextText.length < 40) throw new Error('Not enough readable text there. Try a longer section.');
    if (doing === 'generate_flashcards') {
      body.targetCount = cards;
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
    const room = max - marked.reduce((sum, c) => sum + c.text.length, 0);
    const found = room > 1500 ? AIText.search(await documentChunks(), `${question} ${previous} ${quote.slice(0, 500)}`, room) : [];
    const picked = [...marked, ...found];
    if (!picked.length) throw new Error('No readable text found. Scanned pages have no text to read.');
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
closeViewer = function () { session++; close(); originalClose(); redrawAIPage?.(); };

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
function openWhenLoaded(documentId, opts) {
  openFileById(documentId).then(() => {
    // The viewer fills in the open document asynchronously.
    let tries = 0;
    const timer = setInterval(() => {
      const ready = activeFileId === documentId && total() > 0;
      if (ready) { clearInterval(timer); open('chat_document', opts); }
      else if (++tries > 100) clearInterval(timer);
    }, 150);
  }).catch(() => toast("Couldn't open that file"));
}
async function renderAIPage() {
  const root = $('ai-page');
  if (!root || !window._CU) return;
  const meter = h('div', { class: 'ai-page-card ai-meter' }, 'Checking your AI…');
  api('/api/ai/usage').then(u => {
    setUsage(u);
    const fill = h('i'); fill.style.width = Math.min(100, u.used / u.limit * 100) + '%';
    meter.replaceChildren(h('div', {}, meterText(u)),
      h('div', { class: 'ai-bar' }, fill), ...(u.upgrade ? [h('a', { href: 'pricing.html' }, 'Upgrade for more AI')] : []));
  }).catch(e => { meter.textContent = e.message; });

  const start = h('button', { id: 'ai-page-pick', class: 'btn btn-primary', onclick: async () => {
    const id = await FolioPicker.files();
    if (!id) return;
    chat = null;
    openWhenLoaded(id, { fresh: true });
  } }, icon('spark', 14), 'Choose a document');
  const list = h('div', { class: 'ai-history' }, h('p', { class: 'ai-empty' }, 'Loading your chats…'));
  root.replaceChildren(meter,
    h('div', { class: 'sec-title' }, 'Chat with a document'),
    h('div', { class: 'ai-page-start' }, start),
    h('div', { class: 'sec-title' }, 'Chat history'), list);

  const ref = _FB.ref(_FB.db, `users/${uid()}/files`);
  const files = new Promise(done => _FB.onValue(ref, () => setTimeout(done)));

  async function draw() {
    let chats;
    try { chats = await savedChats(); } catch { list.replaceChildren(h('p', { class: 'ai-empty' }, "Couldn't load your chats.")); return; }
    await files;
    list.replaceChildren(...(chats.length ? chats.map(c => {
      const exists = allFiles.some(f => f.id === c.documentId);
      const transcript = h('div', { class: 'ai-transcript' });
      transcript.hidden = true;
      return h('div', {}, h('div', { class: 'ai-hrow' },
        h('button', { class: 'ai-hopen', onclick: () => {
          if (exists) return openWhenLoaded(c.documentId, { chatId: c.id });
          if (!transcript.childNodes.length) transcript.append(...c.messages.map(m => h('div', { class: `ai-msg ${m.role === 'user' ? 'user' : 'bot'}` }, m.text)));
          transcript.hidden = !transcript.hidden;
        } }, h('strong', {}, c.title || 'Chat'), h('span', {}, `${c.fileName}${exists ? '' : ' (file deleted)'} · ${when(c.updatedAt)}`)),
        h('button', { class: 'ai-x', 'aria-label': 'Delete chat', title: 'Delete chat', onclick: async () => {
          if (!confirm('Delete this chat?')) return;
          try { await dbDel(chatPath(c.id)); if (chat?.id === c.id) chat = null; await draw(); } catch { toast("Couldn't delete the chat"); }
        } }, icon('close', 13))), transcript);
    }) : [h('p', { class: 'ai-empty' }, 'No chats yet. Pick a document above and ask it a question.')]));
  }
  await draw();
  redrawAIPage = draw;
}
let redrawAIPage = null;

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
