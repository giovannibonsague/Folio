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
const unsaved = new Set(); // documents whose last save failed, so their changes exist only here

const path = id => `users/${uid()}/documents${id ? '/' + id : ''}`;
const stamp = d => d.updatedAt || d.createdAt || 0;
const all = () => [...(draft ? [draft] : []), ...(docs || []).slice().sort((a, b) => stamp(b) - stamp(a))];
const textOf = html => { const d = document.createElement('div'); d.innerHTML = String(html || '').replace(/<(\/?)(p|h[1-4]|li|blockquote|br|hr|pre)\b/gi, ' <$1$2'); return (d.textContent || '').replace(/\s+/g, ' ').trim(); };
const when = d => !stamp(d) ? 'Just now' : day(stamp(d)) === 'Today'
  ? new Date(stamp(d)).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' }) : day(stamp(d));

// ── What may be in a document ──
// The editor is plain HTML. Pasted content is cleaned here, and the server cleans again before making a PDF.
const KEEP = new Set(['P', 'BR', 'H1', 'H2', 'H3', 'H4', 'STRONG', 'B', 'EM', 'I', 'U', 'S', 'UL', 'OL', 'LI', 'BLOCKQUOTE', 'A', 'IMG', 'HR', 'PRE', 'CODE', 'CITE', 'SUB', 'SUP', 'SPAN', 'TABLE', 'THEAD', 'TBODY', 'TR', 'TH', 'TD']);
const CLASSES = new Set(['ta-c', 'ta-r', 'ta-j', 'doc-src', 'pb', 'tc-gold', 'tc-red', 'tc-green', 'tc-blue', 'tc-gray', 'f-serif', 'f-sans', 'f-mono']);
const GONE = new Set(['SCRIPT', 'STYLE', 'IFRAME', 'OBJECT', 'EMBED', 'SVG', 'MATH', 'TEMPLATE', 'NOSCRIPT', 'TEXTAREA', 'SELECT', 'BUTTON', 'FORM', 'HEAD', 'TITLE', 'AUDIO', 'VIDEO', 'CANVAS']);
// Colors and fonts are stored as classes, never as styles: the editor writes styles, and this turns them back into classes.
const COLORS = { gold: '#9a6a14', red: '#b3261e', green: '#2e7d4f', blue: '#2f5d9e', gray: '#6c6558' };
const rgb = hex => { const e = document.createElement('i'); e.style.color = hex; return e.style.color; };
const BY_RGB = new Map(Object.entries(COLORS).map(([k, hex]) => [rgb(hex), 'tc-' + k]));
const fontClass = f => /mono|consolas|courier/i.test(f || '') ? 'f-mono' : /sans|helvetica|arial|jakarta/i.test(f || '') ? 'f-sans' : /serif|georgia|times|newsreader/i.test(f || '') ? 'f-serif' : '';
const safeHref = v => /^(https?:\/\/|mailto:)[^\s"'<>`\\]*$/i.test(v || '');
const safeSrc = v => /^data:image\/(png|jpeg|gif|webp);base64,[A-Za-z0-9+/=]+$/.test(v || '');
function tidy(node) {
  for (const child of [...node.childNodes]) {
    if (child.nodeType === 3) continue;
    if (child.nodeType !== 1 || GONE.has(child.tagName)) { child.remove(); continue; }
    tidy(child);
    if (!KEEP.has(child.tagName)) { child.replaceWith(...child.childNodes); continue; }
    const classes = new Set([...child.classList].filter(c => CLASSES.has(c)));
    if (child.hasAttribute('style')) {
      const colour = BY_RGB.get(child.style.color), face = fontClass(child.style.fontFamily);
      if (colour) { for (const c of [...classes]) if (c.startsWith('tc-')) classes.delete(c); classes.add(colour); }
      if (face) { for (const c of [...classes]) if (c.startsWith('f-')) classes.delete(c); classes.add(face); }
    }
    for (const a of [...child.attributes]) {
      const keep = a.name === 'class' ? false
        : child.tagName === 'A' && a.name === 'href' ? safeHref(a.value)
        : child.tagName === 'IMG' && a.name === 'src' ? safeSrc(a.value)
        : child.tagName === 'IMG' && a.name === 'alt';
      if (!keep) child.removeAttribute(a.name);
    }
    if (classes.size) child.className = [...classes].join(' ');
    if (child.tagName === 'SPAN' && !child.attributes.length) child.replaceWith(...child.childNodes);
    else if (child.tagName === 'A' && !child.hasAttribute('href')) child.replaceWith(...child.childNodes);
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
  closeFind();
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
  return write(d);
}
function write(d) {
  queue = queue.then(async () => {
    const { id, ...data } = d;
    if (id) await dbSet(path(id), data);
    else {
      d.id = await dbPush(path(), data);
      if (draft === d) draft = null;
      if (!docs.some(x => x.id === d.id)) docs.push(d);
    }
    unsaved.delete(d);
    if (current === d) status.textContent = 'Saved';
    drawList();
  }).catch(e => {
    unsaved.add(d);
    const final = e?.code === 'storage_full' || e?.code === 'too_large';
    if (current !== d) {
      // Another document is open by now, so this one is retried on its own.
      if (final) toast(`Couldn't save "${d.title || 'Untitled'}". Open it and make room, or remove some images.`);
      else setTimeout(() => { if (unsaved.has(d) && current !== d) write(d); }, 5000);
      return;
    }
    dirty = true;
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
  if (draft && draft !== d && !unsaved.has(draft) && !draft.title && !textOf(draft.html)) draft = null; // an untouched new document is dropped
  dirty = unsaved.has(d);
  show(d);
  drawList();
  if (dirty) save();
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
const fontSel = $('dc-font'), chip = $('dc-color-chip');
const cellAt = () => {
  const n = getSelection().anchorNode, e = n?.nodeType === 1 ? n : n?.parentElement, c = e?.closest?.('td,th');
  return c && body.contains(c) ? c : null;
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
  const at = getSelection().anchorNode, el = at?.nodeType === 1 ? at : at?.parentElement;
  if (el && body.contains(el)) {
    const style = getComputedStyle(el), face = fontClass(style.fontFamily);
    fontSel.value = face === 'f-mono' ? 'monospace' : face === 'f-sans' ? 'sans-serif' : 'serif';
    chip.style.setProperty('--cur', style.color);
  }
  $('dc-tabletools').hidden = !cellAt();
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
  if (b.dataset.act === 'table') return insertTable();
  if (b.dataset.act === 'pagebreak') return run('insertHTML', '<hr class="pb"><p><br></p>');
  if (b.dataset.act === 'find') return openFind();
  if (b.dataset.tbl) return tableOp(b.dataset.tbl);
});
block.onchange = () => { run('formatBlock', block.value); };

// Fonts and colors: the editor writes styles for these, and saving turns them into classes (see tidy).
const withStyles = fn => { document.execCommand('styleWithCSS', false, true); try { fn(); } finally { document.execCommand('styleWithCSS', false, false); } };
fontSel.onchange = () => withStyles(() => run('fontName', fontSel.value));
const swatches = $('dc-swatches'), colorBtn = $('dc-color');
colorBtn.onclick = () => { swatches.hidden = !swatches.hidden; colorBtn.setAttribute('aria-expanded', String(!swatches.hidden)); };
swatches.onclick = e => {
  const b = e.target.closest('button[data-color]'); if (!b) return;
  swatches.hidden = true; colorBtn.setAttribute('aria-expanded', 'false');
  withStyles(() => run('foreColor', b.dataset.color));
};
document.addEventListener('click', e => { if (!e.target.closest('.dc-pop') && !swatches.hidden) { swatches.hidden = true; colorBtn.setAttribute('aria-expanded', 'false'); } });

// Tables
const caretIn = (el, whole) => { const r = document.createRange(); r.selectNodeContents(el); if (!whole) r.collapse(true); const s = getSelection(); s.removeAllRanges(); s.addRange(r); };
const blank = tag => { const e = document.createElement(tag); e.append(document.createElement('br')); return e; };
function insertTable(rows = 3, cols = 3) {
  const cell = t => `<${t}><br></${t}>`;
  run('insertHTML', `<table data-new><thead><tr>${cell('th').repeat(cols)}</tr></thead><tbody>${`<tr>${cell('td').repeat(cols)}</tr>`.repeat(rows - 1)}</tbody></table><p><br></p>`);
  const t = body.querySelector('table[data-new]');
  if (t) { t.removeAttribute('data-new'); caretIn(t.querySelector('th')); }
}
function tableOp(op) {
  const c = cellAt(); if (!c) return;
  const table = c.closest('table'), row = c.parentElement, at = [...row.children].indexOf(c);
  const drop = () => { for (const part of table.querySelectorAll('thead,tbody')) if (!part.children.length) part.remove(); };
  if (op === 'row+') {
    const r = document.createElement('tr');
    for (let i = 0; i < row.children.length; i++) r.append(blank('td'));
    if (row.parentElement.tagName === 'THEAD') (table.tBodies[0] || table.appendChild(document.createElement('tbody'))).prepend(r); else row.after(r);
    caretIn(r.children[Math.min(at, r.children.length - 1)]);
  } else if (op === 'col+') {
    for (const r of table.rows) {
      const next = blank(r.parentElement.tagName === 'THEAD' ? 'th' : 'td');
      r.children[at] ? r.children[at].after(next) : r.append(next);
    }
    caretIn(row.children[at + 1]);
  } else if (op === 'row-' && table.rows.length > 1) {
    const near = row.nextElementSibling || row.previousElementSibling || table.rows[row.rowIndex + 1] || table.rows[row.rowIndex - 1];
    row.remove(); drop();
    caretIn((near || table.rows[0]).children[Math.min(at, (near || table.rows[0]).children.length - 1)]);
  } else if (op === 'col-' && row.children.length > 1) {
    for (const r of table.rows) r.children[at]?.remove();
    caretIn(row.children[Math.min(at, row.children.length - 1)]);
  } else if (op === 'del' || op === 'row-' || op === 'col-') {
    const after = table.nextElementSibling || table.previousElementSibling;
    table.remove();
    if (after) caretIn(after); else { body.innerHTML = ''; body.focus(); }
  }
  changed(); countWords(); syncBar();
}

// Find and replace
const fbar = $('dc-findbar'), fq = $('dc-find-q'), fr = $('dc-find-r'), fn = $('dc-find-n');
const canMark = !!(window.Highlight && window.CSS?.highlights);
let hits = [], hit = -1;
function paint(scroll) {
  if (canMark) {
    CSS.highlights.set('dc-find', new Highlight(...hits.filter((_, i) => i !== hit)));
    CSS.highlights.set('dc-find-cur', new Highlight(...(hits[hit] ? [hits[hit]] : [])));
  }
  fn.textContent = !fq.value ? '' : hits.length ? `${hit + 1} of ${hits.length}` : 'No matches';
  if (scroll && hits[hit]) hits[hit].startContainer.parentElement?.scrollIntoView({ block: 'center', behavior: 'smooth' });
}
function scan(first) {
  hits = [];
  const q = fq.value;
  if (q) {
    const needle = q.toLowerCase(), walk = document.createTreeWalker(body, NodeFilter.SHOW_TEXT);
    for (let n; (n = walk.nextNode());) {
      const hay = n.nodeValue.toLowerCase();
      for (let i = hay.indexOf(needle); i >= 0; i = hay.indexOf(needle, i + needle.length)) {
        const r = document.createRange(); r.setStart(n, i); r.setEnd(n, i + q.length); hits.push(r);
      }
    }
  }
  hit = !hits.length ? -1 : first ? 0 : Math.min(Math.max(hit, 0), hits.length - 1);
  paint(first);
}
const step = d => { if (!hits.length) return; hit = (hit + d + hits.length) % hits.length; paint(true); };
function openFind() {
  fbar.hidden = false;
  const picked = getSelection().toString();
  if (picked && picked.length < 80 && !/\n/.test(picked)) fq.value = picked;
  fq.focus(); fq.select();
  scan(true);
}
function closeFind() {
  if (fbar.hidden) return;
  fbar.hidden = true; hits = []; hit = -1;
  if (canMark) { CSS.highlights.delete('dc-find'); CSS.highlights.delete('dc-find-cur'); }
}
const swap = r => {
  const s = getSelection(); s.removeAllRanges(); s.addRange(r); body.focus();
  fr.value ? document.execCommand('insertText', false, fr.value) : document.execCommand('delete');
};
fq.oninput = () => scan(true);
fbar.onsubmit = e => { e.preventDefault(); step(1); };
fbar.onkeydown = e => {
  if (e.key === 'Escape') { closeFind(); body.focus(); }
  else if (e.key === 'Enter' && e.shiftKey) { e.preventDefault(); step(-1); }
};
$('dc-find-next').onclick = () => step(1);
$('dc-find-prev').onclick = () => step(-1);
$('dc-find-x').onclick = () => { closeFind(); body.focus(); };
$('dc-rep-one').onclick = () => { if (hits[hit]) { swap(hits[hit]); changed(); countWords(); scan(false); paint(true); } };
$('dc-rep-all').onclick = () => {
  const todo = hits.slice().reverse();
  if (!todo.length) return;
  for (const r of todo) swap(r);
  changed(); countWords(); scan(true);
  toast(`Replaced ${todo.length}`);
};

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
  if (e.key === 'Tab' && !e.ctrlKey && !e.metaKey && !e.altKey) {
    const c = cellAt();
    if (c) {
      e.preventDefault();
      const cells = [...c.closest('table').querySelectorAll('th,td')], i = cells.indexOf(c), next = cells[i + (e.shiftKey ? -1 : 1)];
      if (next) caretIn(next, true);
      else if (!e.shiftKey) { tableOp('row+'); caretIn([...c.closest('table').querySelectorAll('th,td')][i + 1]); }
    }
    return;
  }
  if (!(e.ctrlKey || e.metaKey) || e.altKey) return;
  const k = e.key.toLowerCase();
  if (k === 'k') { e.preventDefault(); openLinkBar(); }
  else if (k === 's') { e.preventDefault(); dirty = true; save(); }
});
body.addEventListener('click', e => { for (const i of body.querySelectorAll('img.sel-img')) i.classList.remove('sel-img'); if (e.target.tagName === 'IMG') e.target.classList.add('sel-img'); });
body.addEventListener('input', () => { if (!body.firstChild) body.innerHTML = ''; countWords(); changed(); if (!fbar.hidden) scan(false); });
document.addEventListener('selectionchange', () => { if (document.activeElement === body) syncBar(); });
title.oninput = changed;
title.onkeydown = e => { if (e.key === 'Enter') { e.preventDefault(); body.focus(); } };
search.oninput = drawList;
$('dc-back').onclick = () => { save(); page.classList.remove('editing'); };
$('dc-new').onclick = () => docs ? openTemplates() : toast('Still loading your documents');

del.onclick = async () => {
  if (!current) return;
  if (!del.classList.contains('armed')) { del.textContent = 'Press again to delete'; del.classList.add('armed'); return; } // press twice, no pop-up
  const d = current;
  clearTimeout(timer);
  dirty = false;
  try { await queue; if (d.id) await dbDel(path(d.id)); } catch { toast("Couldn't delete that document"); return; }
  docs = docs.filter(x => x.id !== d.id);
  unsaved.delete(d);
  if (draft === d) draft = null;
  page.classList.remove('editing');
  show(all()[0] || null);
  drawList();
};
del.onblur = disarm;

// ── Templates ──
const rows = (n, cols) => `<tr>${'<td><br></td>'.repeat(cols)}</tr>`.repeat(n);
const grid = (head, n) => `<table><thead><tr>${head.map(h => `<th>${h}</th>`).join('')}</tr></thead><tbody>${rows(n, head.length)}</tbody></table>`;
const hint = t => `<p class="tc-gray">${t}</p>`;
const TEMPLATES = [
  { name: 'Blank', note: 'An empty page.', icon: '<path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8Z"/><path d="M14 2v6h6"/>', title: '', html: '' },
  { name: 'Study guide', note: 'Overview, key terms, main ideas and questions to check yourself.', icon: '<path d="M4 6h16M4 12h16M4 18h10"/>', title: 'Study guide',
    html: `<h2>Overview</h2>${hint('What is this about, in two or three sentences?')}<h2>Key terms</h2>${grid(['Term', 'Meaning'], 4)}<h2>Main ideas</h2><ul><li><br></li><li><br></li><li><br></li></ul><h2>Check yourself</h2><ol><li><br></li><li><br></li><li><br></li></ol><h2>Summary</h2>${hint('Say it in your own words.')}` },
  { name: 'Essay', note: 'Introduction, arguments, counterargument, conclusion and sources.', icon: '<path d="M12 20h9M16.4 3.6a2.1 2.1 0 1 1 3 3L7.4 18.6 3 20l1.4-4.4Z"/>', title: 'Essay title',
    html: `<h2>Introduction</h2>${hint('Open with a hook, then state your thesis.')}<h2>First argument</h2>${hint('Claim, evidence, why it matters.')}<h2>Second argument</h2>${hint('Claim, evidence, why it matters.')}<h2>The other side</h2>${hint('The strongest objection, and your reply.')}<h2>Conclusion</h2>${hint('What follows from all this?')}<h3>Sources</h3><ol><li><br></li></ol>` },
  { name: 'Cornell notes', note: 'Cues on the left, notes on the right, a summary at the bottom.', icon: '<rect width="18" height="18" x="3" y="3" rx="2"/><path d="M3 9h18M9 9v12"/>', title: 'Cornell notes',
    html: `<p class="doc-src">Topic and date</p>${grid(['Cues', 'Notes'], 7)}<h3>Summary</h3>${hint('After class, sum up the page in a few sentences.')}` },
  { name: 'Book summary', note: 'At a glance, the big idea, chapter notes and favorite passages.', icon: '<path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20V3H6.5A2.5 2.5 0 0 0 4 5.5Z"/><path d="M20 17v4H6.5a2.5 2.5 0 0 1 0-5"/>', title: 'Book summary',
    html: `<h2>At a glance</h2>${grid(['Author', 'Genre', 'Finished'], 1)}<h2>The big idea</h2>${hint('If the book were one sentence, what would it say?')}<h2>Chapter notes</h2><ul><li><br></li><li><br></li></ul><h2>Passages worth keeping</h2><blockquote><p><br></p><p class="doc-src">Page</p></blockquote><h2>What I would tell a friend</h2>${hint('Who should read it, and why?')}` },
  { name: 'Meeting notes', note: 'Attendees, agenda, notes and action items.', icon: '<rect width="18" height="18" x="3" y="4" rx="2"/><path d="M16 2v4M8 2v4M3 10h18"/>', title: 'Meeting notes',
    html: `<p class="doc-src">Date</p><h2>Attendees</h2><ul><li><br></li></ul><h2>Agenda</h2><ol><li><br></li><li><br></li></ol><h2>Notes</h2><p><br></p><h2>Action items</h2>${grid(['Task', 'Owner', 'Due'], 3)}` },
];
const wireModal = (dlg, close) => {
  dlg.onclick = e => { if (e.target === dlg) close(); };
  dlg.addEventListener('keydown', e => { if (e.key === 'Escape') close(); });
};
const tplDialog = $('dc-tpl-dialog');
const closeTemplates = () => { tplDialog.hidden = true; };
wireModal(tplDialog, closeTemplates);
$('dc-tpl-cancel').onclick = closeTemplates;
function openTemplates() {
  $('dc-tpls').replaceChildren(...TEMPLATES.map(t => {
    const b = el('button', { type: 'button', class: 'dc-tpl', onclick: () => {
      closeTemplates();
      t.html ? make({ title: t.title, html: t.html }) : make();
      (t.html ? body : title).focus();
    } });
    b.innerHTML = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${t.icon}</svg><strong></strong><span></span>`;
    b.querySelector('strong').textContent = t.name; b.querySelector('span').textContent = t.note;
    return b;
  }));
  tplDialog.hidden = false;
  $('dc-tpls').firstElementChild.focus();
}

// ── Export: PDF (Pro and Ultra; the server makes the file) and Markdown ──
const xd = $('dc-export-dialog'), xmsg = $('dc-x-msg');
const XKEY = 'fabliau_export';
const remembered = () => { try { return JSON.parse(localStorage.getItem(XKEY)) || {}; } catch { return {}; } };
const closeExport = () => { xd.hidden = true; };
wireModal(xd, closeExport);
$('dc-x-cancel').onclick = closeExport;
$('dc-x-cover').onchange = e => { $('dc-cover-fields').hidden = !e.target.checked; if (e.target.checked) $('dc-x-sub').focus(); };
$('dc-export').onclick = () => {
  if (!current) return;
  const o = remembered();
  $('dc-x-paper').value = o.paper || (/^en-(US|CA)/.test(navigator.language) ? 'letter' : 'a4');
  $('dc-x-toc').checked = !!o.toc; $('dc-x-header').checked = !!o.header; $('dc-x-numbers').checked = o.numbers !== false;
  $('dc-x-author').value = o.author || ''; $('dc-x-sub').value = '';
  $('dc-x-cover').checked = false; $('dc-cover-fields').hidden = true;
  xmsg.textContent = '';
  xd.hidden = false;
  $('dc-pdf').focus();
};
// Everything on screen is written first, so the file always matches what you see.
async function flush() { dirty = true; await save(); }
function download(blob, name) {
  const a = el('a', { href: URL.createObjectURL(blob), download: name });
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 10000);
}
const fileBase = () => (current.title || 'Document').replace(/[^\p{L}\p{N} ._-]+/gu, '').trim().slice(0, 80) || 'Document';
const busy = async (button, label, fn) => {
  if (button.getAttribute('aria-busy') === 'true') return;
  button.setAttribute('aria-busy', 'true');
  const was = button.textContent; button.textContent = label;
  try { await fn(); } catch (e) { xmsg.textContent = e.message || 'Something went wrong.'; }
  finally { button.removeAttribute('aria-busy'); button.textContent = was; }
};
const hasContent = () => !!textOf(current.html) || current.html.includes('<img');

$('dc-pdf').onclick = function () {
  if (!current) return;
  return busy(this, 'Making PDF…', async () => {
    if (!(await FolioPlan.allow('pdf'))) return;
    await flush();
    if (!hasContent()) throw new Error('There is nothing in this document to export yet.');
    const paper = $('dc-x-paper').value, toc = $('dc-x-toc').checked, header = $('dc-x-header').checked, pageNumbers = $('dc-x-numbers').checked;
    const author = $('dc-x-author').value.trim();
    const options = { toc, header, pageNumbers };
    if ($('dc-x-cover').checked) options.cover = { subtitle: $('dc-x-sub').value.trim(), author, date: new Date().toLocaleDateString('en-US', { year: 'numeric', month: 'long', day: 'numeric' }) };
    try { localStorage.setItem(XKEY, JSON.stringify({ paper, toc, header, numbers: pageNumbers, author })); } catch { /* private window */ }
    const token = await _FB.auth.currentUser.getIdToken();
    let res;
    try {
      res = await fetch(window.FOLIO_AI_API + '/api/pdf', { method: 'POST', headers: { authorization: 'Bearer ' + token, 'content-type': 'application/json' },
        body: JSON.stringify({ title: current.title || 'Untitled document', html: current.html, paper, options }) });
    } catch { throw new Error("Couldn't reach the server. Check your connection."); }
    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      if (err.error === 'upgrade_required') { closeExport(); FolioPlan.upsell(err.message || 'PDF export is included with the Pro plan.', 'Pro'); return; }
      throw new Error(err.message || "Couldn't make the PDF. Try again.");
    }
    download(await res.blob(), fileBase() + '.pdf');
    closeExport();
    toast('PDF saved');
  });
};

// Markdown: a plain-text copy of the document that other apps can open.
function toMarkdown(name, html) {
  const root = document.createElement('div');
  root.innerHTML = cleanHtml(html);
  const inline = n => [...n.childNodes].map(c => {
    if (c.nodeType === 3) return c.nodeValue.replace(/[\\`*_[\]<>]/g, '\\$&');
    if (c.nodeType !== 1) return '';
    const t = c.tagName, inner = inline(c);
    if (t === 'STRONG' || t === 'B') return inner.trim() ? `**${inner.trim()}**` : inner;
    if (t === 'EM' || t === 'I' || t === 'CITE') return inner.trim() ? `*${inner.trim()}*` : inner;
    if (t === 'S') return inner.trim() ? `~~${inner.trim()}~~` : inner;
    if (t === 'CODE') return '`' + c.textContent + '`';
    if (t === 'A') return `[${inner}](${c.getAttribute('href')})`;
    if (t === 'BR') return ' ';
    if (t === 'IMG') return `*[image${c.alt ? ': ' + c.alt : ''}]*`;
    return inner;
  }).join('');
  const line = n => inline(n).replace(/\s+/g, ' ').trim();
  const list = (el, depth) => [...el.children].filter(li => li.tagName === 'LI').flatMap((li, i) => {
    const own = [...li.childNodes].filter(c => !(c.nodeType === 1 && /^(UL|OL)$/.test(c.tagName)));
    const nested = [...li.children].filter(c => /^(UL|OL)$/.test(c.tagName)).flatMap(c => list(c, depth + 1));
    const text = line({ childNodes: own });
    return [...(text || !nested.length ? [`${'  '.repeat(depth)}${el.tagName === 'OL' ? `${i + 1}.` : '-'} ${text}`.trimEnd()] : []), ...nested];
  }).filter(l => l.trim() !== '-' && !/^\s*\d+\.$/.test(l));
  const cells = tr => [...tr.children].map(c => line(c).replace(/\|/g, '\\|'));
  const levels = [...root.querySelectorAll('h1,h2,h3,h4')].map(h => +h.tagName[1]), top = levels.length ? Math.min(...levels) : 1;
  const blocks = [`# ${name || 'Untitled document'}`];
  for (const c of root.childNodes) {
    if (c.nodeType === 3) { if (c.nodeValue.trim()) blocks.push(line({ childNodes: [c] })); continue; }
    const t = c.tagName;
    if (/^H[1-4]$/.test(t)) blocks.push('#'.repeat(Math.min(6, +t[1] - top + 2)) + ' ' + line(c));
    else if (t === 'UL' || t === 'OL') blocks.push(list(c, 0).join('\n'));
    else if (t === 'BLOCKQUOTE') blocks.push([...c.children].map(p => '> ' + line(p)).filter(l => l !== '> ').join('\n>\n') || '> ' + line(c));
    else if (t === 'PRE') blocks.push('```\n' + c.textContent.replace(/\n+$/, '') + '\n```');
    else if (t === 'HR') { if (!c.classList.contains('pb')) blocks.push('---'); }
    else if (t === 'TABLE') {
      const trs = [...c.rows];
      if (trs.length) { const head = cells(trs[0]); blocks.push([`| ${head.join(' | ')} |`, `| ${head.map(() => '---').join(' | ')} |`, ...trs.slice(1).map(cells).filter(r => r.some(Boolean)).map(r => `| ${r.join(' | ')} |`)].join('\n')); }
    } else { const l = line(c); if (l) blocks.push(l); }
  }
  return blocks.filter(b => b.trim()).join('\n\n') + '\n';
}
$('dc-x-md').onclick = function () {
  if (!current) return;
  return busy(this, 'Preparing…', async () => {
    if (!(await FolioPlan.allow('export'))) return;
    await flush();
    if (!hasContent()) throw new Error('There is nothing in this document to export yet.');
    download(new Blob([toMarkdown(current.title, current.html)], { type: 'text/markdown' }), fileBase() + '.md');
    closeExport();
    toast('Markdown saved');
  });
};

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
addEventListener('beforeunload', e => { if (dirty || unsaved.size) { e.preventDefault(); e.returnValue = ''; } });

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
      for (const d of unsaved) { const i = fresh.findIndex(x => x.id === d.id); if (i >= 0) fresh[i] = d; }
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
