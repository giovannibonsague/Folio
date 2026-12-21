/* © 2026 Fabliau. All rights reserved. Copying, modifying or redistributing this code or design without written permission is not allowed. */
// Viewer tools: undo and redo, highlight erasing, Study/Reading mode and the line reader.
(() => {
const $ = id => document.getElementById(id);
const viewer = $('viewer');
const svg = d => `<svg width="15" height="15" viewBox="0 0 17 17" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${d}"/></svg>`;
function button(id, label, d, onclick) {
  const b = document.createElement('button');
  b.id = id; b.className = 'icon-btn'; b.title = label; b.setAttribute('aria-label', label);
  b.innerHTML = svg(d); b.onclick = onclick;
  return b;
}
const typing = e => ['INPUT', 'TEXTAREA', 'SELECT'].includes(e.target.tagName) || e.target.isContentEditable;

// ── Undo and redo ──
const slide = () => activeFileType === 'pptx';
const here = () => slide() ? 'slide' : pdfPage;
function parts(key) {
  if (key === 'slide') return { canvas: $('pptx-draw-canvas'), layer: $('pptx-anno-layer'), wrap: $('pptx-wrap') };
  const pc = pageCanvases[key];
  return pc ? { canvas: pc.drawCanvas, layer: pc.annoLayer, wrap: pc.wrap } : {};
}
function elements(layer) {
  return [...layer.children].map(el => {
    if (el.contentEditable === 'true') return { kind: 'text', x: el.style.left, y: el.style.top, text: el.textContent, font: el.style.fontFamily || '', size: el.style.fontSize || '14px', color: el.style.color || '#000' };
    const img = el.querySelector('img');
    if (img) return { kind: 'img', x: el.style.left, y: el.style.top, w: el.style.width, h: el.style.height, src: img.src };
    return { kind: 'hl', x: el.style.left, y: el.style.top, w: el.style.width, h: el.style.height, color: el.style.background || 'rgba(255,220,50,.4)' };
  });
}
// An untouched drawing layer is stored as nothing at all.
const blanks = new Map();
function ink(canvas) {
  const size = canvas.width + 'x' + canvas.height;
  if (!blanks.has(size)) { const c = document.createElement('canvas'); c.width = canvas.width; c.height = canvas.height; blanks.set(size, c.toDataURL()); }
  const url = canvas.toDataURL();
  return url === blanks.get(size) ? '' : url;
}
function snapshot(key) {
  const { canvas, layer } = parts(key);
  if (!canvas?.width || !layer) return null;
  return { draw: ink(canvas), els: JSON.stringify(elements(layer)), hl: JSON.stringify(Object.values((key !== 'slide' && annotations[key]?.highlights) || {})) };
}
let known = new Map(), undoStack = [], redoStack = [], restoring = false;
const ensure = key => { if (!restoring && !known.has(key)) { const s = snapshot(key); if (s) known.set(key, s); } };
function keep(key, state) {
  if (key === 'slide') return;
  const drawing = state.draw, els = JSON.parse(state.els), highlights = JSON.parse(state.hl);
  annotations[key] = { drawing, elements: els, ...(highlights.length ? { highlights } : {}) };
  save(key);
}
const save = key => putPage(key).catch(() => toast("Couldn't save your changes"));
function commit(key) {
  if (restoring) return;
  const before = known.get(key), after = snapshot(key);
  if (!before || !after || (before.draw === after.draw && before.els === after.els && before.hl === after.hl)) return;
  undoStack.push({ key, before, after });
  if (undoStack.length > 60) undoStack.shift();
  redoStack = [];
  known.set(key, after);
  keep(key, after);
  buttons();
}
async function apply(key, state) {
  if (key !== 'slide' && !renderedPages.has(key)) await renderPage(key);
  const { canvas, layer } = parts(key);
  if (!canvas) return;
  const img = new Image();
  if (state.draw) { img.src = state.draw; await img.decode().catch(() => {}); }
  const ctx = canvas.getContext('2d');
  ctx.save(); ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.globalCompositeOperation = 'source-over'; ctx.globalAlpha = 1;
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  if (state.draw) ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
  ctx.restore();
  const list = JSON.parse(state.els);
  layer.replaceChildren();
  if (key === 'slide') {
    // Slides reuse the same element builder through a temporary page entry.
    pageCanvases.slide = { annoLayer: layer, wrap: parts(key).wrap };
    list.forEach(d => restoreAnnoEl(d, 'slide'));
    delete pageCanvases.slide;
  } else {
    list.forEach(d => restoreAnnoEl(d, key));
    annotations[key] = { ...(annotations[key] || {}), highlights: JSON.parse(state.hl) };
    window.FolioReader.redraw(key);
  }
  known.set(key, state);
  keep(key, state);
  renderAnnoList();
}
async function step(from, to, side) {
  if (restoring) return;
  const change = from.pop();
  if (!change) return toast(side === 'before' ? 'Nothing to undo' : 'Nothing to redo');
  restoring = true;
  try {
    if (change.key !== 'slide') { pdfPage = change.key; const w = parts(change.key).wrap; if (w && !getVisiblePages().includes(change.key)) scrollToPage(change.key, false); }
    await apply(change.key, change[side]);
    to.push(change);
  } finally { restoring = false; buttons(); }
}
const undo = () => { settle(); return step(undoStack, redoStack, 'before'); };
const redo = () => step(redoStack, undoStack, 'after');
function buttons() {
  const u = $('btn-undo'), r = $('btn-redo');
  if (u) { u.disabled = !undoStack.length; r.disabled = !redoStack.length; }
}
function reset() { known = new Map(); undoStack = []; redoStack = []; buttons(); }
const touched = new Set();
const note = key => { ensure(key); touched.add(key); };
function settle() { touched.forEach(commit); touched.clear(); }
let settleTimer;
const later = (ms = 30) => { clearTimeout(settleTimer); settleTimer = setTimeout(settle, ms); };
const pageUnder = target => slide() ? (target.closest?.('#pptx-area') ? 'slide' : null) : +target.closest?.('.pdf-page-wrap')?.dataset.page || null;
for (const type of ['mousedown', 'touchstart']) viewer.addEventListener(type, e => { const key = pageUnder(e.target); if (key) note(key); }, true);
for (const type of ['mouseup', 'touchend']) addEventListener(type, () => later());
viewer.addEventListener('input', e => { const key = pageUnder(e.target); if (key && e.target.isContentEditable) { touched.add(key); later(900); } });
viewer.addEventListener('focusin', e => { const key = pageUnder(e.target); if (key) note(key); });
for (const name of ['clearAnnos', 'removeAnno', 'insertImage']) {
  const original = window[name];
  window[name] = (...args) => {
    const key = here();
    note(key);
    const result = original(...args);
    // Images arrive after the file is read.
    Promise.resolve(result).finally(() => later(name === 'insertImage' ? 500 : 30));
    return result;
  };
}
$('img-inp')?.addEventListener('change', () => { note(here()); later(600); });

// ── Eraser: highlights and highlight boxes as well as drawings ──
let erasing = false, rubbed = null;
// Fills in the points between two pointer events so a quick swipe misses nothing.
function rub(e) {
  const p = e.touches ? e.touches[0] : e, to = { x: p.clientX, y: p.clientY }, from = rubbed || to;
  const steps = Math.max(1, Math.ceil(Math.hypot(to.x - from.x, to.y - from.y) / 8));
  for (let i = 1; i <= steps; i++) rubAt(from.x + (to.x - from.x) * i / steps, from.y + (to.y - from.y) * i / steps);
  rubbed = to;
}
function rubAt(x, y) {
  for (const el of document.elementsFromPoint(x, y)) {
    if (el.classList.contains('anno-el') && el.contentEditable !== 'true' && !el.querySelector('img')) {
      const key = slide() ? 'slide' : +el.closest('.pdf-page-wrap')?.dataset.page;
      note(key); el.remove(); renderAnnoList();
    }
  }
  if (!slide()) { const n = window.FolioReader.eraseAt(x, y); if (n) touched.add(n); }
}
for (const type of ['mousedown', 'touchstart']) viewer.addEventListener(type, e => {
  if (activeTool !== 'eraser' || !e.target.closest('#vca,#pptx-area,#epub-area')) return;
  erasing = true;
  rubbed = null;
  const key = pageUnder(e.target);
  if (key) note(key);
  rub(e);
}, true);
for (const type of ['mousemove', 'touchmove']) viewer.addEventListener(type, e => { if (erasing && activeTool === 'eraser') rub(e); }, true);
for (const type of ['mouseup', 'touchend']) addEventListener(type, () => { erasing = false; });

// ── Highlighting shows the highlighter colour, not the browser's blue ──
const selStyle = document.head.appendChild(document.createElement('style'));
function syncTool() {
  const on = activeTool === 'highlight';
  viewer.classList.toggle('hl-mode', on);
  const colour = /^#[0-9a-f]{6}$/i.test(drawColor) ? drawColor : '#ffd632';
  selStyle.textContent = on ? `#viewer.hl-mode ::selection{background:transparent;color:transparent}#viewer.hl-mode .pdf-text-layer ::selection{background:${colour}66}#viewer.hl-mode .tr-block ::selection{background:${colour}66;color:inherit}` : '';
}
const basicSel = selTool, basicReset = resetToolUI, basicColor = selColor;
selTool = t => { basicSel(t); syncTool(); };
resetToolUI = () => { basicReset(); syncTool(); };
selColor = c => { basicColor(c); syncTool(); };

// ── Phones: the reader sidebar is a drawer, like the one on the home screen ──
const phone = matchMedia('(max-width: 768px)');
const shade = document.createElement('div');
shade.id = 'vside-shade';
viewer.append(shade);
function drawer(open) { $('vsidebar').classList.toggle('mobile-open', open); shade.classList.toggle('open', open); }
shade.onclick = () => { if (listening) { setListen(false); refit(); } else drawer(false); };
const basicSidebar = toggleVSidebar;
toggleVSidebar = () => phone.matches ? drawer(!$('vsidebar').classList.contains('mobile-open')) : basicSidebar();
// Picking a tool or a page gets the drawer out of the way.
$('vsidebar').addEventListener('click', e => { if (phone.matches && e.target.closest('.tbtn,.thumb-item')) setTimeout(() => drawer(false), 120); });

// ── Study / Reading switch ──
// The page gets wider or narrower when the sidebar comes and goes, so fit it again.
function refit() {
  if (pdfDoc && $('zoom-sel').value === 'fit') requestAnimationFrame(() => { const s = fitScale(); if (Math.abs(s - pdfScale) > .01) { pdfScale = s; rerenderAllPages(); } });
}
// In Reading mode the sidebar only appears for Read aloud.
let listening = null;
function setListen(on) {
  const side = $('vsidebar');
  if (on === !!listening) return;
  if (on) {
    const tabs = [...side.querySelectorAll('.stab')];
    listening = { tab: tabs.find(t => t.classList.contains('active')), closed: side.classList.contains('closed') };
    viewer.classList.add('listening');
    side.classList.remove('closed'); if (phone.matches) drawer(true);
    switchSTab('read');
  } else {
    viewer.classList.remove('listening');
    drawer(false); side.classList.toggle('closed', listening.closed);
    listening.tab?.click();
    listening = null;
  }
  $('btn-listen')?.classList.toggle('on', on);
  $('btn-listen')?.setAttribute('aria-pressed', String(on));
}
let reading = false;
try { reading = localStorage.getItem('folio_mode') === 'reading'; } catch { /* private window */ }
const mode = document.createElement('button');
mode.id = 'mode-switch'; mode.type = 'button'; mode.setAttribute('role', 'switch');
mode.innerHTML = '<span data-m="study">Study</span><i></i><span data-m="reading">Reading</span>';
function setMode(next) {
  setListen(false);
  reading = next;
  viewer.classList.toggle('reading', reading);
  mode.setAttribute('aria-checked', String(reading));
  mode.setAttribute('aria-label', 'Reading mode');
  mode.title = reading ? 'Reading mode: switch to Study' : 'Study mode: switch to Reading';
  try { localStorage.setItem('folio_mode', reading ? 'reading' : 'study'); } catch { /* private window */ }
  if (reading) {
    if (activeTool) { activeTool = null; resetToolUI(); }
    dismissSelToolbar();
    $('ai-panel')?.querySelector('[aria-label="Close"]')?.click();
    $('hl-pop')?.remove();
  }
  refit();
}
mode.onclick = () => setMode(!reading);
addEventListener('folio-device', () => { try { const next = localStorage.getItem('folio_mode') === 'reading'; if (next !== reading) setMode(next); } catch { /* private window */ } });
const basicToolbar = showSelectionToolbar;
showSelectionToolbar = sel => { if (!reading) basicToolbar(sel); };

// ── Line reader ──
const ruler = document.createElement('div');
ruler.id = 'line-reader';
ruler.innerHTML = '<i class="lr-top"></i><i class="lr-band"></i><i class="lr-bottom"></i>';
document.body.append(ruler);
let lineOn = false, lineY = 0, band = null;
const area = () => $(slide() ? 'pptx-area' : ['epub', 'docx'].includes(activeFileType) ? 'epub-scroll' : 'vca');
// Every line of text currently laid out, top to bottom, in screen coordinates.
function textLines() {
  const view = area().getBoundingClientRect(), boxes = [];
  if (['epub', 'docx'].includes(activeFileType)) {
    const walker = document.createTreeWalker($('epub-page'), NodeFilter.SHOW_TEXT), range = document.createRange();
    while (walker.nextNode()) {
      const box = walker.currentNode.parentElement.getBoundingClientRect();
      if (box.bottom < view.top - view.height || box.top > view.bottom + view.height || !walker.currentNode.data.trim()) continue;
      range.selectNodeContents(walker.currentNode); boxes.push(...range.getClientRects());
    }
  }
  area().querySelectorAll('.pdf-page-wrap').forEach(wrap => {
    const page = wrap.getBoundingClientRect();
    if (page.bottom < view.top - view.height || page.top > view.bottom + view.height) return;
    if (wrap.classList.contains('translated')) wrap.querySelectorAll('.tr-block>div').forEach(d => { const r = document.createRange(); r.selectNodeContents(d); boxes.push(...r.getClientRects()); });
    else wrap.querySelectorAll('.pdf-text-layer span').forEach(s => { if (s.textContent.trim()) boxes.push(s.getBoundingClientRect()); });
  });
  const lines = [];
  for (const r of boxes.filter(r => r.height > 3).sort((a, b) => (a.top + a.bottom) - (b.top + b.bottom))) {
    const mid = (r.top + r.bottom) / 2, last = lines[lines.length - 1];
    if (last && Math.abs(mid - (last.top + last.bottom) / 2) < Math.min(r.height, last.bottom - last.top) * .6) { last.top = Math.min(last.top, r.top); last.bottom = Math.max(last.bottom, r.bottom); }
    else lines.push({ top: r.top, bottom: r.bottom });
  }
  return lines;
}
const middle = l => (l.top + l.bottom) / 2;
const nearest = (lines, y) => lines.reduce((best, l, i) => Math.abs(middle(l) - y) < Math.abs(middle(lines[best]) - y) ? i : best, 0);
function place(y) {
  if (!lineOn) return;
  const view = area().getBoundingClientRect();
  const lines = textLines(), line = lines[nearest(lines, y)];
  band = line && Math.abs(middle(line) - y) < 40 ? { top: line.top - 4, bottom: line.bottom + 4 } : { top: y - 16, bottom: y + 16 };
  lineY = middle(band);
  const top = Math.max(view.top, Math.min(band.top, view.bottom)), bottom = Math.max(top, Math.min(band.bottom, view.bottom));
  ruler.style.cssText = `display:block;left:${view.left}px;top:${view.top}px;width:${view.width}px;height:${view.height}px`;
  ruler.children[0].style.height = top - view.top + 'px';
  Object.assign(ruler.children[1].style, { top: top - view.top + 'px', height: bottom - top + 'px' });
  ruler.children[2].style.top = bottom - view.top + 'px';
}
function moveLine(dir) {
  const box = area(), view = box.getBoundingClientRect();
  let lines = textLines();
  if (!lines.length) return place(lineY + dir * 28);
  let i = nearest(lines, lineY);
  if (Math.abs(middle(lines[i]) - lineY) < (lines[i].bottom - lines[i].top)) i += dir;
  const next = lines[i];
  if (!next) { box.scrollTop += dir * view.height * .4; return place(lineY); }
  let y = middle(next);
  if (y < view.top + view.height * .2 || y > view.top + view.height * .75) {
    const before = box.scrollTop;
    box.scrollTop += y - (view.top + view.height * .45);
    y -= box.scrollTop - before;
  }
  place(y);
}
function setLine(on) {
  lineOn = on;
  $('btn-line')?.classList.toggle('on', on);
  $('btn-line')?.setAttribute('aria-pressed', String(on));
  if (!on) { ruler.style.display = 'none'; return; }
  const view = area().getBoundingClientRect(), lines = textLines().filter(l => l.top > view.top + 8);
  place(lines.length ? middle(lines[0]) : view.top + view.height * .3);
  toast('Line reader on. Move the pointer, or use the up and down arrows.');
}
for (const type of ['mousemove', 'touchmove', 'touchstart']) viewer.addEventListener(type, e => {
  if (lineOn && e.target.closest('#vca,#pptx-area')) place((e.touches ? e.touches[0] : e).clientY);
}, { passive: true });
viewer.addEventListener('scroll', () => { if (lineOn) place(lineY); }, true);
addEventListener('resize', () => { if (lineOn) place(lineY); });

// ── Keys ──
document.addEventListener('keydown', e => {
  if (!viewer.classList.contains('open') || typing(e) || $('picker')) return;
  const key = e.key.toLowerCase();
  if ((e.ctrlKey || e.metaKey) && (key === 'z' || key === 'y')) {
    e.preventDefault(); e.stopImmediatePropagation();
    key === 'y' || e.shiftKey ? redo() : undo();
  } else if (lineOn && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) {
    e.preventDefault(); e.stopImmediatePropagation();
    moveLine(e.key === 'ArrowDown' ? 1 : -1);
  } else if (key === 'l' && !e.ctrlKey && !e.metaKey) setLine(!lineOn);
  else if (e.key === 'Escape' && lineOn) { e.stopImmediatePropagation(); setLine(false); }
}, true);

// ── Toolbar ──
const bar = viewer.querySelector('.vbar'), title = $('v-title');
const history = document.createElement('div');
history.className = 'vhistory';
history.append(
  button('btn-undo', 'Undo (Ctrl+Z)', 'M6 3.5L2.5 7 6 10.5M2.5 7h8a4 4 0 010 8H8', undo),
  button('btn-redo', 'Redo (Ctrl+Shift+Z)', 'M11 3.5L14.5 7 11 10.5M14.5 7h-8a4 4 0 000 8H9', redo));
const line = button('btn-line', 'Line reader (L)', 'M2 4h13M2 13h13M2 7h13v3H2z', () => setLine(!lineOn));
const listen = button('btn-listen', 'Read aloud', 'M2.5 6.5h2.5L9 3v11l-4-3.5H2.5zM11.5 6a3.5 3.5 0 010 5M13.5 4a6.5 6.5 0 010 9', () => { setListen(!listening); refit(); });
listen.setAttribute('aria-pressed', 'false');
title.after(mode, listen, line, history);
buttons();

const basicOpen = openFileById;
openFileById = (...args) => { setListen(false); drawer(false); setLine(false); reset(); setMode(reading); return basicOpen(...args); };
const basicClose = closeViewer;
closeViewer = () => { settle(); setListen(false); drawer(false); setLine(false); basicClose(); reset(); };
if (typeof showPPTXSlide === 'function') {
  const basicSlide = showPPTXSlide;
  showPPTXSlide = (...args) => { reset(); return basicSlide(...args); };
}
setMode(reading);
window.FolioHistory = { ensure, commit, forget: n => known.delete(n), undo, redo };
})();
