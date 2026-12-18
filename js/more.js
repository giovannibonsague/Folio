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

// ── Settings kept with the account, with a copy here so they apply straight away ──
const PREFS = 'folio_prefs';
const prefs = () => { try { return JSON.parse(localStorage.getItem(PREFS)) || {}; } catch { return {}; } };
async function setPref(key, value) {
  localStorage.setItem(PREFS, JSON.stringify({ ...prefs(), [key]: value }));
  await dbSet(`users/${uid()}/profile/prefs/${key}`, value);
}
async function loadPrefs() {
  const saved = (await dbGet(`users/${uid()}/profile/prefs`)) || {};
  localStorage.setItem(PREFS, JSON.stringify(saved));
}

// ── Focus timer: a work block, then 5 minutes off ──
// The end time is kept in this browser, so the timer carries on across pages.
const WORK = 25 * 60000, BREAK = 5 * 60000, KEY = 'folio_focus';
const length = () => Math.min(180, Math.max(1, Math.round(prefs().focus) || 25)) * 60000;
const state = () => { try { return JSON.parse(localStorage.getItem(KEY)); } catch { return null; } };
// What the timer should be at a given moment; credit is true when a work block has just been finished.
function advance(s, now) {
  if (!s || s.paused || now < s.ends) return { next: s, credit: false };
  if (s.phase === 'work') return { next: now < s.ends + BREAK ? { phase: 'break', ends: s.ends + BREAK, user: s.user } : null, credit: true };
  return { next: null, credit: false };
}
const clock = ms => { const s = Math.max(0, Math.ceil(ms / 1000)); return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0'); };
const save = s => s ? localStorage.setItem(KEY, JSON.stringify(s)) : localStorage.removeItem(KEY);
const left = s => s.paused || s.ends - Date.now();
function stop() { save(null); tick(); }
function start() {
  if (state()) return toast('The focus timer is already running');
  save({ phase: 'work', ends: Date.now() + length(), user: uid() });
  tick();
}
function toggle() {
  const s = state();
  if (!s) return start();
  save(s.paused ? { phase: s.phase, ends: Date.now() + s.paused, user: s.user } : { ...s, paused: Math.max(1000, left(s)) });
  tick();
}
function focusView() {
  const s = state();
  return s ? { running: true, paused: !!s.paused, phase: s.phase, time: clock(left(s)) } : { running: false, paused: false, phase: 'work', time: clock(length()) };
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
  window.dispatchEvent(new Event('folio-focus'));
  let pill = $('focus-pill');
  // The dashboard has its own clock, so the floating one is for everywhere else.
  if (!s || (curPage === 'dashboard' && !$('viewer')?.classList.contains('open'))) return pill?.remove();
  if (!pill) {
    pill = el('div', { id: 'focus-pill', role: 'timer' }, svg(CLOCK), el('span'), el('button', { class: 'btn btn-ghost', onclick: stop }, 'Stop'));
    document.body.append(pill);
  }
  pill.children[1].textContent = (s.paused ? 'Paused ' : s.phase === 'work' ? 'Focus ' : 'Break ') + clock(left(s));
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
  const done = () => { close(); renderDash(); };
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
$('btn-line')?.after(tool('btn-focus', 'Focus timer', CLOCK, start), tool('btn-cite', 'Cite this document', QUOTE, () => cite()));
const basicClose = closeViewer;
closeViewer = () => { $('more-modal')?.remove(); basicClose(); setTimeout(() => renderDash(), 500); };

// ── Exam pacing reminder: once a day, when the app is opened ──
async function remind() {
  await loadPrefs();
  if (!prefs().examAlerts) return;
  const today = new Date().toDateString();
  if (localStorage.getItem('folio_exam_alert') === today) return;
  const exam = await dbGet(`users/${uid()}/profile/exam`);
  const days = exam ? daysUntil(exam.date) : -1;
  if (days < 0) return;
  localStorage.setItem('folio_exam_alert', today);
  toast(days ? `${exam.name}: ${days} day${days === 1 ? '' : 's'} to go` : `${exam.name} is today. Good luck.`);
}
const basicLoad = loadData;
loadData = (...args) => { const result = basicLoad(...args); remind().catch(() => {}); return result; };

window.FolioMore = { advance, daysUntil, share, citation, workLeft, editExam, prefs, setPref, toggle, stop, start, focusView, WORK, BREAK };
})();
