/* © 2026 Fabliau. All rights reserved. Copying, modifying or redistributing this code or design without written permission is not allowed. */
// Focus timer, exam countdown and citations.
(() => {
const $ = id => document.getElementById(id);
const el = (tag, props = {}, ...kids) => {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) k.startsWith('on') ? node[k] = v : k === 'class' ? node.className = v : node.setAttribute(k, v);
  node.append(...kids.filter(k => k !== null && k !== undefined && k !== false));
  return node;
};
const svg = path => {
  const holder = el('span', { class: 'ico' });
  holder.innerHTML = `<svg width="15" height="15" viewBox="0 0 17 17" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${path}"/></svg>`;
  return holder;
};
const CLOCK = 'M8.5 3.5a6 6 0 100 12 6 6 0 000-12zM8.5 6.5v3l2 1.500M6.500 1.500h4';
const QUOTE = 'M3 5h4v4H3zM7 9c0 2-1.500 3-3 3.500M10 5h4v4h-4zM14 9c0 2-1.500 3-3 3.500';

// ── Focus timer: 25 minutes on, 5 off ──
// The end time is kept in this browser, so the timer carries on across pages.
const WORK = 25 * 60000, BREAK = 5 * 60000, KEY = 'folio_focus';
const state = () => { try { return JSON.parse(localStorage.getItem(KEY)); } catch { return null; } };
// What the timer should be at a given moment; credit is true when a work block has just been finished.
function advance(s, now) {
  if (!s || now < s.ends) return { next: s, credit: false };
  if (s.phase === 'work') return { next: now < s.ends + BREAK ? { phase: 'break', ends: s.ends + BREAK, user: s.user } : null, credit: true };
  return { next: null, credit: false };
}
const clock = ms => { const s = Math.max(0, Math.ceil(ms / 1000)); return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0'); };
const save = s => s ? localStorage.setItem(KEY, JSON.stringify(s)) : localStorage.removeItem(KEY);
function stop() { save(null); tick(); }
function start() {
  if (state()) return toast('The focus timer is already running');
  save({ phase: 'work', ends: Date.now() + WORK, user: uid() });
  tick();
}
function tick() {
  let s = state();
  // Wait for sign-in before crediting, and never credit a different account.
  if (s && window._FB && uid()) {
    if (s.user !== uid()) { save(null); s = null; }
    const { next, credit } = advance(s, Date.now());
    if (next !== s) {
      save(next);
      if (credit) { window.FolioExtras?.add(5); toast('Focus block done. Take 5 minutes.'); }
      else if (s) toast('Break over.');
      s = next;
    }
  }
  let pill = $('focus-pill');
  if (!s) return pill?.remove();
  if (!pill) {
    pill = el('div', { id: 'focus-pill', role: 'timer' }, svg(CLOCK), el('span'), el('button', { class: 'btn btn-ghost', onclick: stop }, 'Stop'));
    document.body.append(pill);
  }
  pill.children[1].textContent = (s.phase === 'work' ? 'Focus ' : 'Break ') + clock(s.ends - Date.now());
}
setInterval(tick, 1000);

// ── Exam countdown ──
const midnight = d => Date.UTC(d.getFullYear(), d.getMonth(), d.getDate());
// Whole days left to study, counting today but not the exam day.
function daysUntil(date, now = new Date()) {
  const [y, m, d] = date.split('-').map(Number);
  return Math.round((Date.UTC(y, m - 1, d) - midnight(now)) / 86400000);
}
const share = (left, days) => Math.ceil(left / Math.max(1, days));
async function workLeft(ids) {
  const [progress, srs] = await Promise.all([dbGet(`users/${uid()}/progress`), dbGet(`users/${uid()}/srs`)]);
  let pages = 0, unknown = 0;
  for (const id of ids) {
    const at = (progress || {})[id];
    if (at?.total) { pages += Math.max(0, at.total - at.page); continue; }
    const text = await window.FolioOffline?.local.get('text/' + id);
    if (text) pages += text.length; else unknown++;
  }
  let cards = 0, noCards = false;
  try {
    const { decks } = await FolioStudy.api('/api/decks');
    for (const deck of decks.filter(d => ids.includes(d.documentId))) {
      const found = (await FolioStudy.api(`/api/decks/${deck.id}/cards`)).cards;
      // Still to learn: never answered, or due again.
      cards += found.filter(c => !srs?.[c.id] || srs[c.id].due <= Date.now()).length;
    }
  } catch { noCards = true; }
  return { pages, cards, unknown, noCards };
}
let drawing = 0;
async function drawExam() {
  if (curPage !== 'dashboard' || !uid()) return;
  const mine = ++drawing;
  const exam = await dbGet(`users/${uid()}/profile/exam`);
  const ids = Object.values(exam?.files || {}).filter(id => allFiles.some(f => f.id === id));
  const days = exam ? daysUntil(exam.date) : 0;
  const work = exam && days > 0 && ids.length ? await workLeft(ids) : null;
  if (mine !== drawing) return;
  let box = $('exam');
  if (!box) { box = el('section', { id: 'exam' }); document.querySelector('#page-dashboard .stat-row').before(box); }
  const edit = el('button', { class: 'btn btn-ghost', onclick: () => editExam(exam) }, exam ? 'Edit' : 'Add exam date');
  let title = 'Got an exam coming?', lines = ['Pick the date and Fabliau splits the work by day.'];
  if (exam) {
    title = days > 0 ? `${exam.name}: ${days} day${days === 1 ? '' : 's'} to go` : days === 0 ? `${exam.name} is today. Good luck.` : `${exam.name} has passed`;
    lines = [];
    if (work) {
      const count = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
      lines.push('Today: about ' + count(share(work.pages, days), 'page') + (work.noCards ? '' : ' and ' + count(share(work.cards, days), 'card')));
      if (work.unknown) lines.push(`${work.unknown} document${work.unknown === 1 ? " isn't" : "s aren't"} counted yet. Open once to include.`);
      if (work.noCards) lines.push("Couldn't load your cards just now.");
    } else if (days > 0) lines.push('Choose the documents to study.');
  }
  box.replaceChildren(el('div', { class: 'streak-text' }, el('strong', {}, title), ...lines.map(l => el('span', {}, l))), edit);
}
function modal(title, ...body) {
  $('more-modal')?.remove();
  const close = () => $('more-modal')?.remove();
  const box = el('div', { id: 'more-modal', role: 'dialog', 'aria-label': title }, el('div', { class: 'more-box' },
    el('div', { class: 'define-head' }, el('strong', {}, title), el('button', { class: 'btn btn-ghost', onclick: close }, 'Close')), ...body));
  box.onclick = e => { if (e.target === box) close(); };
  // Keys typed here must not reach the reader's shortcuts.
  box.onkeydown = e => { e.stopPropagation(); if (e.key === 'Escape') close(); };
  document.body.append(box);
  return close;
}
const field = (label, input) => el('label', { class: 'more-field' }, el('span', {}, label), input);
function editExam(exam) {
  const name = el('input', { class: 'form-input', maxlength: '60', placeholder: 'Biology final' });
  const date = el('input', { class: 'form-input', type: 'date' });
  name.value = exam?.name || ''; date.value = exam?.date || '';
  const chosen = new Set(Object.values(exam?.files || {}));
  const boxes = allFiles.map(f => { const c = el('input', { type: 'checkbox', value: f.id }); c.checked = chosen.has(f.id); return c; });
  let close;
  const path = () => `users/${uid()}/profile/exam`;
  const done = () => { close(); drawExam().catch(() => {}); };
  const keep = el('button', { class: 'btn btn-primary', onclick: async () => {
    const files = boxes.filter(b => b.checked).map(b => b.value);
    if (!date.value || daysUntil(date.value) < 0) return toast('Pick a date from today on');
    try { await dbSet(path(), { name: name.value.trim() || 'Exam', date: date.value, files }); done(); } catch { toast("Couldn't save the exam"); }
  } }, 'Save');
  const remove = exam && el('button', { class: 'btn btn-ghost', onclick: async () => {
    try { await dbDel(path()); done(); } catch { toast("Couldn't remove the exam"); }
  } }, 'Remove');
  close = modal('Exam countdown', field('Name', name), field('Date', date),
    el('div', { class: 'more-files' }, ...allFiles.map((f, i) => el('label', {}, boxes[i], ' ' + f.name))), el('div', { class: 'more-actions' }, keep, remove));
}

// ── Citations ──
const GROUP = /\b(university|institute|organi[sz]ation|association|agency|department|ministry|society|council|college|press|inc|llc)\b/i;
function person(name) {
  if (GROUP.test(name)) return { last: name, first: '' };
  if (name.includes(',')) { const [last, first] = name.split(',').map(s => s.trim()); return { last, first }; }
  const words = name.split(/\s+/);
  return { last: words.pop(), first: words.join(' ') };
}
const stopped = text => /[.?!]$/.test(text) ? text : text + '.';
// Each style is returned in three pieces, so the title can be put in italics.
function citation(style, { authors, title, year }) {
  const people = String(authors || '').split(';').map(s => s.trim()).filter(Boolean).map(person);
  const name = String(title || '').trim().replace(/[.]+$/, '') || 'Untitled';
  if (style === 'APA') {
    const list = people.map(p => p.first ? `${p.last}, ${p.first.split(/[\s.]+/).filter(Boolean).map(w => w[0].toUpperCase() + '.').join(' ')}` : p.last);
    const who = list.length > 1 ? list.slice(0, -1).join(', ') + ', & ' + list.at(-1) : list[0];
    const when = `(${year || 'n.d.'}).`;
    return who ? [`${stopped(who)} ${when} `, name, /[?!]$/.test(name) ? '' : '.'] : ['', name, `. ${when}`];
  }
  let who = '';
  if (people.length) {
    const [a, b] = people;
    who = a.first ? `${a.last}, ${a.first}` : a.last;
    if (people.length === 2) who += `, and ${[b.first, b.last].filter(Boolean).join(' ')}`;
    if (people.length > 2) who += ', et al';
    who = stopped(who) + ' ';
  }
  return [who, name, (/[?!]$/.test(name) ? '' : '.') + (year ? ` ${year}.` : '')];
}
async function copyCitation([before, title, after]) {
  const plain = before + title + after;
  const safe = s => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  try {
    await navigator.clipboard.write([new ClipboardItem({
      'text/plain': new Blob([plain], { type: 'text/plain' }),
      'text/html': new Blob([`${safe(before)}<i>${safe(title)}</i>${safe(after)}`], { type: 'text/html' }),
    })]);
    toast('Citation copied');
  } catch {
    try { await navigator.clipboard.writeText(plain); toast('Citation copied'); } catch { toast("Couldn't copy. Select the text instead."); }
  }
}
async function cite() {
  const file = activeFileObj;
  if (!file) return;
  let info = {};
  if (activeFileType === 'pdf' && pdfDoc) { try { info = (await pdfDoc.getMetadata()).info || {}; } catch { /* use the file name */ } }
  const input = (value, hint) => { const i = el('input', { class: 'form-input', placeholder: hint }); i.value = value || ''; return i; };
  const authors = input(info.Author, 'First Last; First Last');
  const title = input(info.Title || file.name.replace(/\.[a-z0-9]+$/i, ''), 'Title');
  // The date inside a PDF is when the file was made, which is often not when the work was published.
  const year = input('', 'Year published');
  const out = el('div');
  const draw = () => out.replaceChildren(...['APA', 'MLA'].map(style => {
    const parts = citation(style, { authors: authors.value, title: title.value, year: year.value.trim() });
    return el('div', { class: 'cite-row' }, el('b', {}, style), el('p', {}, parts[0], el('i', {}, parts[1]), parts[2]),
      el('button', { class: 'btn btn-ghost', onclick: () => copyCitation(parts) }, 'Copy'));
  }));
  for (const i of [authors, title, year]) i.oninput = draw;
  draw();
  modal('Cite this document', field('Authors', authors), field('Title', title), field('Year', year), out,
    el('p', { class: 'lib-note' }, 'Check these against the document before you use them.'));
}

// ── Buttons ──
const tool = (id, label, path, run) => {
  const b = el('button', { class: 'icon-btn', id, title: label, 'aria-label': label, onclick: run }, svg(path));
  return b;
};
$('btn-line')?.after(tool('btn-focus', 'Focus timer (25 minutes)', CLOCK, start), tool('btn-cite', 'Cite this document', QUOTE, () => cite()));
const basicDash = renderDash;
let wait;
renderDash = () => { basicDash(); clearTimeout(wait); wait = setTimeout(() => {
  drawExam().catch(() => {});
  if (!$('focus-start')) document.querySelector('#page-dashboard .stat-row')?.before(el('button', { id: 'focus-start', class: 'btn btn-ghost', onclick: start }, svg(CLOCK), 'Start 25 minute focus'));
}, 450); };
const basicClose = closeViewer;
closeViewer = () => { $('more-modal')?.remove(); basicClose(); setTimeout(() => drawExam().catch(() => {}), 500); };

window.FolioMore = { advance, daysUntil, share, citation, WORK, BREAK };
})();
