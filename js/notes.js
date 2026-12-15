/* © 2026 Fabliau. All rights reserved. Copying, modifying or redistributing this code or design without written permission is not allowed. */
// Notes page: every note and saved quote on the left, the one you're writing on the right.
(() => {
const $ = id => document.getElementById(id);
const { el, day, plural, UNITS } = window.FolioUI;
const page = $('notes-page'), list = $('np-list'), search = $('np-search');
const title = $('np-title'), doc = $('np-doc'), body = $('np-body'), status = $('np-status'), del = $('np-delete');

let notes = null;          // null until the first load
let draft = null;          // a new note that hasn't been written to yet
let current = null;        // the note in the editor
let dirty = false, timer = 0, queue = Promise.resolve();

const quoteOf = n => (n.type === 'quote' ? n.text : n.quote) || '';
const bodyOf = n => (n.type === 'quote' ? n.body : n.body ?? n.text) || '';
const stamp = n => n.updatedAt || n.createdAt || 0;
const path = id => `users/${uid()}/notes${id ? '/' + id : ''}`;
const all = () => [...(draft ? [draft] : []), ...(notes || []).slice().sort((a, b) => stamp(b) - stamp(a))];
const when = n => !stamp(n) ? 'Just now' : day(stamp(n)) === 'Today'
  ? 'Today, ' + new Date(stamp(n)).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' }) : day(stamp(n));
const place = n => {
  if (!n.page) return '';
  const unit = UNITS[allFiles.find(f => f.id === n.fileId)?.type];
  return unit ? `${unit} ${n.page}` : `p. ${n.page}`;
};

function drawList() {
  if (!notes) return;
  const q = search.value.trim().toLowerCase();
  const found = all().filter(n => !q || [n.title, bodyOf(n), quoteOf(n), n.fileName].some(t => String(t || '').toLowerCase().includes(q)));
  const count = notes.length;
  $('pg-sub').textContent = `${plural(count, 'note')} · Linked to library`;
  if (!found.length) {
    list.replaceChildren(el('li', { class: 'np-none' }, el('p', {}, q ? 'Nothing matches that' : 'No notes yet'),
      el('span', {}, q ? 'Try another word.' : 'Create notes, save quotes from PDFs')));
    return;
  }
  list.replaceChildren(...found.map(n => el('li', {}, el('button', {
    type: 'button', class: 'np-item' + (n === current || (current?.id && n.id === current.id) ? ' on' : ''), onclick: () => open(n, true) },
    el('span', { class: 'np-row' }, el('strong', {}, n.title || 'Untitled note'), el('span', { class: 'mono' }, when(n))),
    el('span', { class: 'np-preview' }, bodyOf(n) || quoteOf(n) || 'Empty note'),
    el('span', { class: 'mono np-file' }, n.fileName || 'No file open')))));
}

function fillDocs() {
  const options = [el('option', { value: '' }, 'No file open'), ...allFiles.map(f => el('option', { value: f.id }, f.name))];
  if (current?.fileId && !allFiles.some(f => f.id === current.fileId)) options.push(el('option', { value: current.fileId }, current.fileName || 'Removed file'));
  doc.replaceChildren(...options);
  doc.value = current?.fileId || '';
}

function drawQuote() {
  const text = current ? quoteOf(current) : '';
  $('np-quote').hidden = !text;
  if (!text) return;
  $('np-quote-text').textContent = `“${text}”`;
  const where = [current.fileName, place(current)].filter(Boolean).join(' · ');
  const known = allFiles.some(f => f.id === current.fileId);
  $('np-quote-loc').replaceChildren(known
    ? el('button', { type: 'button', class: 'link', onclick: () => FolioStudy.openAt(current.fileId, current.page || 1) }, where) : where);
}

const countWords = () => { const n = body.value.trim().split(/\s+/).filter(Boolean).length; $('np-words').textContent = plural(n, 'word'); };

function disarm() { del.textContent = 'Delete'; del.classList.remove('armed'); }

function show(n) {
  current = n;
  $('np-form').hidden = !n;
  $('np-pick').hidden = !!n;
  status.textContent = '';
  disarm();
  if (!n) return;
  title.value = n.title || '';
  body.value = bodyOf(n);
  fillDocs();
  drawQuote();
  countWords();
}

// Writes what's in the editor. Called while typing (after a pause), by Save, and before leaving a note.
function save() {
  clearTimeout(timer);
  const n = current;
  if (!n || !dirty) return queue;
  dirty = false;
  const file = allFiles.find(f => f.id === doc.value);
  const moved = (doc.value || null) !== (n.fileId || null);
  Object.assign(n, { title: title.value.trim(), body: body.value, updatedAt: Date.now() });
  if (moved) Object.assign(n, { fileId: doc.value || null, fileName: file?.name || null, page: null });
  if (n.type !== 'quote') Object.assign(n, { type: 'note', text: n.body });
  queue = queue.then(async () => {
    const { id, ...data } = n;
    if (id) await dbSet(path(id), data);
    else {
      n.id = await dbPush(path(), data);
      if (draft === n) draft = null;
      if (!notes.some(x => x.id === n.id)) notes.push(n);
    }
    if (current === n) status.textContent = 'Saved';
    drawList();
  }).catch(() => { if (current === n) { dirty = true; status.textContent = "Couldn't save. Press Save to try again."; } });
  return queue;
}

function changed() {
  dirty = true;
  status.textContent = '';
  disarm();
  clearTimeout(timer);
  timer = setTimeout(save, 800);
}

function open(n, fromClick) {
  if (fromClick) page.classList.add('editing');
  if (n === current) return;
  save();
  if (draft && draft !== n && !draft.title && !draft.body) draft = null; // an untouched new note is dropped
  dirty = false;
  show(n);
  drawList();
}

body.oninput = () => { countWords(); changed(); };
title.oninput = changed;
doc.onchange = () => { changed(); save().then(drawQuote); };
search.oninput = drawList;
$('np-save').onclick = () => { dirty = true; save(); };
$('np-back').onclick = () => { save(); page.classList.remove('editing'); };
$('np-new').onclick = () => {
  if (!notes) return;
  save();
  draft = draft && !draft.title && !draft.body ? draft : { type: 'note', title: '', body: '', createdAt: Date.now() };
  search.value = '';
  open(draft, true);
  title.focus();
};
del.onclick = async () => {
  if (!current) return;
  if (!del.classList.contains('armed')) { // press twice, no pop-up
    del.textContent = 'Press again to delete';
    del.classList.add('armed');
    return;
  }
  const n = current;
  clearTimeout(timer);
  dirty = false;
  try {
    await queue;
    if (n.id) await dbDel(path(n.id));
  } catch { toast("Couldn't delete that note"); return; }
  notes = notes.filter(x => x.id !== n.id);
  if (draft === n) draft = null;
  page.classList.remove('editing');
  show(all()[0] || null);
  drawList();
};
del.onblur = disarm;

// Finish saving before following a link away.
document.addEventListener('click', e => {
  const link = e.target.closest?.('a[href]');
  if (!link || !dirty || e.ctrlKey || e.metaKey || link.target) return;
  e.preventDefault();
  save().then(() => { location.href = link.href; });
}, true);
addEventListener('pagehide', () => { save(); });

let watching = false;
const basicLoad = loadData;
loadData = (...args) => {
  const result = basicLoad(...args);
  if (!watching) {
    watching = true;
    _FB.onValue(_FB.ref(_FB.db, path()), s => {
      const fresh = Object.entries(s.val() || {}).map(([id, n]) => ({ id, ...n }));
      // The note being written keeps its own copy, so a refresh never overwrites what's on screen.
      if (current?.id && dirty) { const i = fresh.findIndex(n => n.id === current.id); if (i >= 0) fresh[i] = current; }
      const first = !notes;
      notes = fresh;
      if (first || !current) show(all()[0] || null);
      else if (current.id && !dirty) {
        const same = notes.find(n => n.id === current.id);
        if (same && (same.body !== current.body || same.title !== current.title)) show(same);
        else if (same) current = same;
      }
      drawList();
    }, () => toast("Couldn't load your notes"));
  }
  return result;
};
// Keep the document list in step with the library.
const basicCounts = updateCounts;
updateCounts = () => { basicCounts(); if (current && !dirty) { fillDocs(); drawQuote(); } drawList(); };
$('more-btn')?.classList.add('active');
})();
