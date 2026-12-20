/* © 2026 Fabliau. All rights reserved. Copying, modifying or redistributing this code or design without written permission is not allowed. */
// Documents page: write documents, start one from a book's highlights, notes and cards, and export it as a PDF.
// A document is saved at users/{uid}/documents/{id} as { title, html, updatedAt, createdAt }, so it counts toward storage like notes do.
(() => {
const $ = id => document.getElementById(id);
const { el, day, plural, UNITS } = window.FolioUI;
const page = $('docs-page'), list = $('dc-list'), search = $('dc-search');
const title = $('dc-title'), body = $('dc-body'), status = $('dc-status'), del = $('dc-delete');

let docs = null;           // null until the first load
let draft = null;          // a new document that hasn't been written to yet
let current = null;        // the document in the editor
let dirty = false, timer = 0, queue = Promise.resolve();

const path = id => `users/${uid()}/documents${id ? '/' + id : ''}`;
const stamp = d => d.updatedAt || d.createdAt || 0;
const all = () => [...(draft ? [draft] : []), ...(docs || []).slice().sort((a, b) => stamp(b) - stamp(a))];
const textOf = html => { const d = document.createElement('div'); d.innerHTML = String(html || '').replace(/<(\/?)(p|h[1-4]|li|blockquote|br|hr|pre)\b/gi, ' <$1$2'); return (d.textContent || '').replace(/\s+/g, ' ').trim(); };
const when = d => !stamp(d) ? 'Just now' : day(stamp(d)) === 'Today'
  ? new Date(stamp(d)).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' }) : day(stamp(d));

// ── What may be in a document ──
// The editor is plain HTML. Pasted content is cleaned here, and the server cleans again before making a PDF.
const KEEP = new Set(['P', 'BR', 'H1', 'H2', 'H3', 'H4', 'STRONG', 'B', 'EM', 'I', 'U', 'S', 'UL', 'OL', 'LI', 'BLOCKQUOTE', 'A', 'IMG', 'HR', 'PRE', 'CODE', 'CITE', 'SUB', 'SUP']);
const CLASSES = new Set(['ta-c', 'ta-r', 'ta-j', 'doc-src']);
const GONE = new Set(['SCRIPT', 'STYLE', 'IFRAME', 'OBJECT', 'EMBED', 'SVG', 'MATH', 'TEMPLATE', 'NOSCRIPT', 'TEXTAREA', 'SELECT', 'BUTTON', 'FORM', 'HEAD', 'TITLE', 'AUDIO', 'VIDEO', 'CANVAS']);
const safeHref = v => /^(https?:\/\/|mailto:)[^\s"'<>`\\]*$/i.test(v || '');
const safeSrc = v => /^data:image\/(png|jpeg|gif|webp);base64,[A-Za-z0-9+/=]+$/.test(v || '');
function tidy(node) {
  for (const child of [...node.childNodes]) {
    if (child.nodeType === 3) continue;
    if (child.nodeType !== 1 || GONE.has(child.tagName)) { child.remove(); continue; }
    tidy(child);
    if (!KEEP.has(child.tagName)) { child.replaceWith(...child.childNodes); continue; }
    for (const a of [...child.attributes]) {
      const keep = a.name === 'class' ? (child.className = [...child.classList].filter(c => CLASSES.has(c)).join(' ')) !== undefined && child.className
        : child.tagName === 'A' && a.name === 'href' ? safeHref(a.value)
        : child.tagName === 'IMG' && a.name === 'src' ? safeSrc(a.value)
        : child.tagName === 'IMG' && a.name === 'alt';
      if (!keep) child.removeAttribute(a.name);
    }
    if (child.tagName === 'A' && !child.hasAttribute('href')) child.replaceWith(...child.childNodes);
    else if (child.tagName === 'IMG' && !child.hasAttribute('src')) child.remove();
    else if (child.tagName === 'A') child.setAttribute('rel', 'noopener noreferrer');
  }
}
const cleanHtml = html => { const t = document.createElement('template'); t.innerHTML = html; tidy(t.content); return t.innerHTML; };
const esc = s => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

// ── The list ──
function drawList() {
  if (!docs) return;
  const q = search.value.trim().toLowerCase();
  const found = all().filter(d => !q || (d.title || '').toLowerCase().includes(q) || textOf(d.html).toLowerCase().includes(q));
  $('pg-sub').textContent = plural(all().filter(d => d !== draft || d.title || textOf(d.html)).length, 'document');
  if (!found.length) {
    list.replaceChildren(el('li', { class: 'dc-none' }, el('p', {}, q ? 'Nothing matches that' : 'No documents yet'),
      el('span', {}, q ? 'Try another word.' : 'Write one, or start from a book’s highlights.')));
    return;
  }
  list.replaceChildren(...found.map(d => el('li', {}, el('button', {
    type: 'button', class: 'dc-item' + (d === current || (current?.id && d.id === current.id) ? ' on' : ''), onclick: () => open(d, true) },
    el('span', { class: 'dc-row' }, el('strong', {}, d.title || 'Untitled document'), el('span', { class: 'mono' }, when(d))),
    el('span', { class: 'dc-preview' }, textOf(d.html) || 'Empty document')))));
}

// ── The editor ──
const countWords = () => { const n = (body.innerText || '').trim().split(/\s+/).filter(Boolean).length; $('dc-words').textContent = plural(n, 'word'); };
function disarm() { del.textContent = 'Delete'; del.classList.remove('armed'); }
function show(d) {
  current = d;
  $('dc-form').hidden = !d;
  $('dc-pick').hidden = !!d;
  status.textContent = '';
  closeLinkBar();
  disarm();
  if (!d) return;
  title.value = d.title || '';
  body.innerHTML = cleanHtml(d.html || '');
  countWords();
  syncBar();
}

// Writes what's in the editor. Called while typing (after a pause), by leaving, and before an export.
function save() {
  clearTimeout(timer);
  const d = current;
  if (!d || !dirty) return queue;
  dirty = false;
  Object.assign(d, { title: title.value.trim(), html: cleanHtml(body.innerHTML), updatedAt: Date.now() });
  queue = queue.then(async () => {
    const { id, ...data } = d;
    if (id) await dbSet(path(id), data);
    else {
      d.id = await dbPush(path(), data);
      if (draft === d) draft = null;
      if (!docs.some(x => x.id === d.id)) docs.push(d);
    }
    if (current === d) status.textContent = 'Saved';
    drawList();
  }).catch(e => {
    dirty = true;
    if (current !== d) return;
    status.textContent = e?.code === 'storage_full' || e?.code === 'too_large'
      ? (e.code === 'storage_full' ? 'Your storage is full. Delete something or upgrade your plan.' : 'This document is too large to save. Remove some images.')
      : "Couldn't save. Your text is still here; it will try again.";
    if (e?.code !== 'storage_full' && e?.code !== 'too_large') timer = setTimeout(save, 5000);
  });
  return queue;
}
function changed() {
  dirty = true;
  status.textContent = '';
  disarm();
  clearTimeout(timer);
  timer = setTimeout(save, 800);
}
function open(d, fromClick) {
  if (fromClick) page.classList.add('editing');
  if (d === current) return;
  save();
  if (draft && draft !== d && !draft.title && !textOf(draft.html)) draft = null; // an untouched new document is dropped
  dirty = false;
  show(d);
  drawList();
}
function make(fields) {
  save();
  draft = { title: '', html: '', createdAt: Date.now(), ...fields };
  search.value = '';
  open(draft, true);
  if (fields) { dirty = true; changed(); }
}

// ── Formatting ──
const bar = $('dc-bar'), block = $('dc-block');
const run = (cmd, value) => { body.focus(); document.execCommand(cmd, false, value); changed(); countWords(); syncBar(); };
const blockAt = () => {
  const s = getSelection();
  let n = s.anchorNode;
  while (n && n !== body) { if (n.nodeType === 1 && /^(H[1-4]|P|BLOCKQUOTE|LI|PRE)$/.test(n.tagName)) return n; n = n.parentNode; }
  return null;
};
function syncBar() {
  if (!current) return;
  for (const b of bar.querySelectorAll('[data-cmd]')) {
    if (/^(bold|italic|underline|strikeThrough|insertUnorderedList|insertOrderedList)$/.test(b.dataset.cmd)) {
      let on = false; try { on = document.queryCommandState(b.dataset.cmd); } catch { /* not ready */ }
      b.classList.toggle('on', on); b.setAttribute('aria-pressed', on);
    }
  }
  const node = blockAt(), tag = node?.tagName?.toLowerCase();
  block.value = /^h[1-3]$/.test(tag || '') ? tag : 'p';
  const cls = ['ta-c', 'ta-r', 'ta-j'].find(c => node?.classList?.contains(c)) || '';
  for (const b of bar.querySelectorAll('[data-align]')) b.classList.toggle('on', b.dataset.align === cls);
  bar.querySelector('[data-act="quote"]').classList.toggle('on', !!node?.closest?.('blockquote'));
}
bar.addEventListener('mousedown', e => { if (e.target.closest('button')) e.preventDefault(); }); // keep the selection in the text
bar.addEventListener('click', e => {
  const b = e.target.closest('button'); if (!b) return;
  if (b.dataset.cmd) return run(b.dataset.cmd);
  if (b.dataset.align !== undefined) {
    const node = blockAt(); if (!node) return;
    node.classList.remove('ta-c', 'ta-r', 'ta-j');
    if (b.dataset.align) node.classList.add(b.dataset.align);
    if (!node.getAttribute('class')) node.removeAttribute('class');
    changed(); syncBar(); return;
  }
  if (b.dataset.act === 'quote') return run('formatBlock', blockAt()?.closest?.('blockquote') ? 'p' : 'blockquote');
  if (b.dataset.act === 'link') return openLinkBar();
  if (b.dataset.act === 'image') return $('dc-file').click();
});
block.onchange = () => { run('formatBlock', block.value); };

// Links
let savedRange = null;
const linkbar = $('dc-linkbar'), url = $('dc-url');
function openLinkBar() {
  const s = getSelection();
  if (!s.rangeCount || !body.contains(s.anchorNode)) { body.focus(); return; }
  savedRange = s.getRangeAt(0).cloneRange();
  const a = s.anchorNode.parentElement?.closest('a');
  url.value = a?.getAttribute('href') || '';
  linkbar.hidden = false;
  url.focus();
}
function closeLinkBar() { linkbar.hidden = true; url.value = ''; savedRange = null; }
function restore() { body.focus(); if (savedRange) { const s = getSelection(); s.removeAllRanges(); s.addRange(savedRange); } }
linkbar.onsubmit = e => {
  e.preventDefault();
  let v = url.value.trim();
  if (v && !/^[a-z][a-z0-9+.-]*:/i.test(v)) v = 'https://' + v;
  if (!safeHref(v)) { url.setCustomValidity('Use an http, https or mailto address'); url.reportValidity(); url.setCustomValidity(''); return; }
  restore();
  document.execCommand('createLink', false, v);
  closeLinkBar(); changed();
};
$('dc-unlink').onclick = () => { restore(); document.execCommand('unlink'); closeLinkBar(); changed(); };
url.onkeydown = e => { if (e.key === 'Escape') { restore(); closeLinkBar(); } };

// Images are kept inside the document, scaled down so one picture doesn't fill the plan.
async function shrink(file) {
  const bitmap = await createImageBitmap(file);
  const k = Math.min(1, 1400 / Math.max(bitmap.width, bitmap.height));
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(bitmap.width * k)); c.height = Math.max(1, Math.round(bitmap.height * k));
  c.getContext('2d').drawImage(bitmap, 0, 0, c.width, c.height);
  return c.toDataURL(file.type === 'image/png' && k === 1 && file.size < 400000 ? 'image/png' : 'image/jpeg', 0.85);
}
async function addImage(file) {
  if (!file || !/^image\/(png|jpeg|gif|webp)$/.test(file.type)) return toast('Use a PNG, JPEG, GIF or WebP picture');
  try {
    const src = file.type === 'image/gif' && file.size < 600000 ? await new Promise(r => { const f = new FileReader(); f.onload = () => r(f.result); f.readAsDataURL(file); }) : await shrink(file);
    if (src.length > 1_200_000) return toast('That picture is too large. Try a smaller one.');
    run('insertImage', src);
  } catch { toast("Couldn't add that picture"); }
}
$('dc-file').onchange = e => { addImage(e.target.files[0]); e.target.value = ''; };
body.addEventListener('paste', e => {
  const img = [...(e.clipboardData?.files || [])].find(f => f.type.startsWith('image/'));
  if (img) { e.preventDefault(); return addImage(img); }
  const html = e.clipboardData?.getData('text/html');
  if (html) { e.preventDefault(); run('insertHTML', cleanHtml(html)); }
});
body.addEventListener('drop', e => {
  const img = [...(e.dataTransfer?.files || [])].find(f => f.type.startsWith('image/'));
  if (img) { e.preventDefault(); addImage(img); }
  else if (e.dataTransfer?.types?.includes('text/html')) { e.preventDefault(); run('insertHTML', cleanHtml(e.dataTransfer.getData('text/html'))); }
});
body.addEventListener('keydown', e => {
  if (!(e.ctrlKey || e.metaKey) || e.altKey) return;
  const k = e.key.toLowerCase();
  if (k === 'k') { e.preventDefault(); openLinkBar(); }
  else if (k === 's') { e.preventDefault(); dirty = true; save(); }
});
body.addEventListener('click', e => { for (const i of body.querySelectorAll('img.sel-img')) i.classList.remove('sel-img'); if (e.target.tagName === 'IMG') e.target.classList.add('sel-img'); });
body.addEventListener('input', () => { if (!body.firstChild) body.innerHTML = ''; countWords(); changed(); });
document.addEventListener('selectionchange', () => { if (document.activeElement === body) syncBar(); });
title.oninput = changed;
title.onkeydown = e => { if (e.key === 'Enter') { e.preventDefault(); body.focus(); } };
search.oninput = drawList;
$('dc-back').onclick = () => { save(); page.classList.remove('editing'); };
$('dc-new').onclick = () => { if (!docs) return; if (!(draft && !draft.title && !textOf(draft.html))) make(); else open(draft, true); title.focus(); };

del.onclick = async () => {
  if (!current) return;
  if (!del.classList.contains('armed')) { del.textContent = 'Press again to delete'; del.classList.add('armed'); return; } // press twice, no pop-up
  const d = current;
  clearTimeout(timer);
  dirty = false;
  try { await queue; if (d.id) await dbDel(path(d.id)); } catch { toast("Couldn't delete that document"); return; }
  docs = docs.filter(x => x.id !== d.id);
  if (draft === d) draft = null;
  page.classList.remove('editing');
  show(all()[0] || null);
  drawList();
};
del.onblur = disarm;

// ── PDF export (Pro and Ultra; the server makes the file) ──
$('dc-pdf').onclick = async function () {
  if (!current || this.getAttribute('aria-busy') === 'true') return;
  if (!(await FolioPlan.allow('pdf'))) return;
  this.setAttribute('aria-busy', 'true');
  const label = this.lastChild; const was = label.textContent; label.textContent = ' Making PDF…';
  try {
    dirty = true; await save();   // export what is on screen
    const text = textOf(current.html);
    if (!text && !current.html.includes('<img')) throw new Error('There is nothing in this document to export yet.');
    const token = await _FB.auth.currentUser.getIdToken();
    let res;
    try {
      res = await fetch(window.FOLIO_AI_API + '/api/pdf', { method: 'POST', headers: { authorization: 'Bearer ' + token, 'content-type': 'application/json' },
        body: JSON.stringify({ title: current.title || 'Untitled document', html: current.html, paper: $('dc-paper-size').value }) });
    } catch { throw new Error("Couldn't reach the server. Check your connection."); }
    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      if (err.error === 'upgrade_required') { FolioPlan.upsell(err.message || 'PDF export is included with the Pro plan.', 'Pro'); return; }
      throw new Error(err.message || "Couldn't make the PDF. Try again.");
    }
    const blob = await res.blob();
    const name = ((current.title || 'Document').replace(/[^\p{L}\p{N} ._-]+/gu, '').trim().slice(0, 80) || 'Document') + '.pdf';
    const a = el('a', { href: URL.createObjectURL(blob), download: name });
    document.body.append(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 10000);
    toast('PDF saved');
  } catch (e) { toast(e.message); }
  finally { this.removeAttribute('aria-busy'); label.textContent = was; }
};
try { $('dc-paper-size').value = localStorage.getItem('fabliau_paper') || (/^en-US|^en-CA/.test(navigator.language) ? 'letter' : 'a4'); } catch { /* private window */ }
$('dc-paper-size').onchange = e => { try { localStorage.setItem('fabliau_paper', e.target.value); } catch { /* private window */ } };

// ── Start from a book ──
const dialog = $('dc-dialog'), pick = $('dc-src-file');
let source = null; // what was found for the chosen book
const ONE = v => Object.values(v || {}).filter(Boolean);
async function findSource(fileId) {
  const file = allFiles.find(f => f.id === fileId);
  const found = { file, highlights: [], notes: [], cards: [], cardsError: false };
  if (!file) return found;
  const marks = (await dbGet(`users/${uid()}/annotations/${fileId}`)) || {};
  found.highlights = Object.entries(marks).flatMap(([n, p]) => ONE(p?.highlights).map(h => ({ ...h, page: +n })))
    .filter(h => (h.text || '').trim()).sort((a, b) => a.page - b.page || (a.createdAt || 0) - (b.createdAt || 0));
  found.notes = ONE(await dbGet(`users/${uid()}/notes`)).filter(n => n.fileId === fileId && ((n.body ?? n.text) || n.quote || (n.type === 'quote' && n.text)))
    .sort((a, b) => (a.page || 0) - (b.page || 0) || (a.createdAt || 0) - (b.createdAt || 0));
  try {
    const { decks } = await FolioStudy.api('/api/decks');
    for (const d of decks.filter(d => d.documentId === fileId)) found.cards.push(...(await FolioStudy.api(`/api/decks/${d.id}/cards`)).cards);
  } catch { found.cardsError = true; }
  return found;
}
async function refreshSource() {
  const id = pick.value, msg = $('dc-src-msg');
  $('dc-src-make').disabled = true;
  msg.textContent = 'Looking…';
  const mine = pick.value;
  const found = await findSource(id);
  if (pick.value !== mine) return; // another book was picked meanwhile
  source = found;
  $('dc-n-hl').textContent = found.highlights.length;
  $('dc-n-notes').textContent = found.notes.length;
  $('dc-n-cards').textContent = found.cardsError ? 'unavailable' : found.cards.length;
  msg.textContent = found.highlights.length + found.notes.length + found.cards.length ? '' : 'Nothing saved from this book yet. Highlight something while you read.';
  $('dc-src-make').disabled = false;
}
function openSource() {
  if (!allFiles.length) return toast('Add a book to your library first');
  pick.replaceChildren(...allFiles.map(f => el('option', { value: f.id }, f.name)));
  dialog.hidden = false;
  pick.focus();
  refreshSource().catch(() => { $('dc-src-msg').textContent = "Couldn't load that book's notes."; });
}
const closeSource = () => { dialog.hidden = true; $('dc-from').focus(); };
pick.onchange = () => refreshSource().catch(() => { $('dc-src-msg').textContent = "Couldn't load that book's notes."; });
$('dc-from').onclick = () => docs ? openSource() : toast('Still loading your documents');
$('dc-src-cancel').onclick = closeSource;
dialog.onclick = e => { if (e.target === dialog) closeSource(); };
dialog.onkeydown = e => { if (e.key === 'Escape') closeSource(); };

const where = (file, n) => n ? `${UNITS[file.type] || 'Page'} ${n}` : '';
function build(src, use) {
  const { file } = src;
  let html = '';
  if (use.hl && src.highlights.length) {
    html += '<h2>Highlights</h2>' + src.highlights.map(h => `<blockquote><p>${esc(h.text.trim())}</p><p class="doc-src">${esc(where(file, h.page))}</p>${h.note ? `<p>${esc(h.note)}</p>` : ''}</blockquote>`).join('');
  }
  if (use.notes && src.notes.length) {
    html += '<h2>Notes</h2>' + src.notes.map(n => {
      const quote = n.type === 'quote' ? n.text : n.quote, text = (n.type === 'quote' ? n.body : n.body ?? n.text) || '';
      const heading = n.title ? `<h3>${esc(n.title)}</h3>` : '';
      return heading + (quote ? `<blockquote><p>${esc(quote)}</p>${n.page ? `<p class="doc-src">${esc(where(file, n.page))}</p>` : ''}</blockquote>` : '')
        + String(text).split(/\n{2,}/).filter(p => p.trim()).map(p => `<p>${esc(p.trim()).replace(/\n/g, '<br>')}</p>`).join('');
    }).join('');
  }
  if (use.cards && src.cards.length) {
    html += '<h2>Flashcards</h2><ol>' + src.cards.map(c => `<li><p><strong>${esc(c.front)}</strong></p><p>${esc(c.back)}</p></li>`).join('') + '</ol>';
  }
  return html;
}
$('dc-src-make').onclick = () => {
  const use = { hl: $('dc-inc-hl').checked, notes: $('dc-inc-notes').checked, cards: $('dc-inc-cards').checked };
  const html = source?.file ? build(source, use) : '';
  if (!html) { $('dc-src-msg').textContent = 'There is nothing to add with those choices.'; return; }
  const name = source.file.name.replace(/\.(pdf|epub|docx?|pptx?)$/i, '');
  closeSource();
  make({ title: `${name}: notes`.slice(0, 200), html, fileId: source.file.id, fileName: source.file.name });
  toast('Document created. Edit it however you like.');
};

// Finish saving before following a link away.
document.addEventListener('click', e => {
  const link = e.target.closest?.('a[href]');
  if (!link || !dirty || e.ctrlKey || e.metaKey || link.target || body.contains(link)) return;
  e.preventDefault();
  save().then(() => { location.href = link.href; });
}, true);
addEventListener('pagehide', () => { save(); });
addEventListener('beforeunload', e => { if (dirty) { e.preventDefault(); e.returnValue = ''; } });

let watching = false;
const basicLoad = loadData;
loadData = (...args) => {
  const result = basicLoad(...args);
  if (!watching) {
    watching = true;
    _FB.onValue(_FB.ref(_FB.db, path()), s => {
      const fresh = Object.entries(s.val() || {}).map(([id, d]) => ({ id, ...d }));
      // The document being written keeps its own copy, so a refresh never overwrites what's on screen.
      if (current?.id && dirty) { const i = fresh.findIndex(d => d.id === current.id); if (i >= 0) fresh[i] = current; }
      const first = !docs;
      docs = fresh;
      if (first || !current) show(all()[0] || null);
      else if (current.id && !dirty) {
        const same = docs.find(d => d.id === current.id);
        if (same && (same.html !== current.html || same.title !== current.title)) show(same);
        else if (same) current = same;
      }
      drawList();
    }, () => toast("Couldn't load your documents"));
  }
  return result;
};
$('more-btn')?.classList.add('active');
})();
