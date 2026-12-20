/* © 2026 Fabliau. All rights reserved. Copying, modifying or redistributing this code or design without written permission is not allowed. */
// Icons, the phone "More" sheet, small pop-up menus and the library search (Ctrl/⌘ K).
(() => {
const PATHS = {
  search: '<circle cx="11" cy="11" r="7"/><path d="m21 21-4.3-4.3"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  folder: '<path d="M4 20h16a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.9a2 2 0 0 1-1.7-.9l-.8-1.2A2 2 0 0 0 7.9 3H4a2 2 0 0 0-2 2v13c0 1.1.9 2 2 2Z"/>',
  folderPlus: '<path d="M4 20h16a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.9a2 2 0 0 1-1.7-.9l-.8-1.2A2 2 0 0 0 7.9 3H4a2 2 0 0 0-2 2v13c0 1.1.9 2 2 2Z"/><path d="M12 10v6M9 13h6"/>',
  import: '<path d="M4 20h16a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.9a2 2 0 0 1-1.7-.9l-.8-1.2A2 2 0 0 0 7.9 3H4a2 2 0 0 0-2 2v13c0 1.1.9 2 2 2Z"/><path d="M12 10v6m-3-3 3 3 3-3"/>',
  pdf: '<path d="M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7Z"/><path d="M14 2v4a2 2 0 0 0 2 2h4M10 9H8M16 13H8M16 17H8"/>',
  docx: '<path d="M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7Z"/><path d="M14 2v4a2 2 0 0 0 2 2h4M8 13h8M8 17h5"/>',
  pptx: '<path d="M2 3h20M21 3v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V3M7 21l5-5 5 5M8 8v4M12 7v5M16 10v2"/>',
  epub: '<path d="M12 7v14M3 18a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1h5a4 4 0 0 1 4 4 4 4 0 0 1 4-4h5a1 1 0 0 1 1 1v13a1 1 0 0 1-1 1h-6a3 3 0 0 0-3 3 3 3 0 0 0-3-3Z"/>',
  trash: '<path d="M3 6h18M19 6v14c0 1-1 2-2 2H7c-1 0-2-1-2-2V6M8 6V4c0-1 1-2 2-2h4c1 0 2 1 2 2v2"/>',
  logout: '<path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4M16 17l5-5-5-5M21 12H9"/>',
  grid: '<rect width="7" height="7" x="3" y="3" rx="1"/><rect width="7" height="7" x="14" y="3" rx="1"/><rect width="7" height="7" x="14" y="14" rx="1"/><rect width="7" height="7" x="3" y="14" rx="1"/>',
  star: '<path d="m12 2 3.1 6.3 6.9 1-5 4.9 1.2 6.8-6.2-3.2L5.8 21 7 14.2 2 9.3l6.9-1Z"/>',
  clock: '<path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8"/><path d="M3 3v5h5M12 7v5l4 2"/>',
  spark: '<path d="M10 4 8.4 9.4 3 11l5.4 1.6L10 18l1.6-5.4L17 11l-5.4-1.6ZM19 3v4M17 5h4M18 17v3M16.5 18.5h3"/>',
  marker: '<path d="m9 11-6 6v3h9l3-3"/><path d="m22 12-4.6 4.6a2 2 0 0 1-2.8 0l-5.2-5.2a2 2 0 0 1 0-2.8L14 4"/>',
  cards: '<rect width="18" height="14" x="3" y="7" rx="2"/><path d="M7 3h10"/>',
  doc: '<path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8Z"/><path d="M14 2v6h6M8 13h8M8 17h5"/>',
  pencil: '<path d="M12 20h9M16.4 3.6a2.1 2.1 0 1 1 3 3L7.4 18.6 3 20l1.4-4.4Z"/>',
  gear: '<path d="M12.2 2h-.4a2 2 0 0 0-2 2v.2a2 2 0 0 1-1 1.7l-.4.3a2 2 0 0 1-2 0l-.2-.1a2 2 0 0 0-2.7.7l-.2.4a2 2 0 0 0 .7 2.7l.2.1a2 2 0 0 1 1 1.7v.5a2 2 0 0 1-1 1.8l-.2.1a2 2 0 0 0-.7 2.7l.2.4a2 2 0 0 0 2.7.7l.2-.1a2 2 0 0 1 2 0l.4.3a2 2 0 0 1 1 1.7v.2a2 2 0 0 0 2 2h.4a2 2 0 0 0 2-2v-.2a2 2 0 0 1 1-1.7l.4-.3a2 2 0 0 1 2 0l.2.1a2 2 0 0 0 2.7-.7l.2-.4a2 2 0 0 0-.7-2.7l-.2-.1a2 2 0 0 1-1-1.8v-.5a2 2 0 0 1 1-1.7l.2-.1a2 2 0 0 0 .7-2.7l-.2-.4a2 2 0 0 0-2.7-.7l-.2.1a2 2 0 0 1-2 0l-.4-.3a2 2 0 0 1-1-1.7V4a2 2 0 0 0-2-2Z"/><circle cx="12" cy="12" r="3"/>',
  chevronL: '<path d="m15 18-6-6 6-6"/>',
  dots: '<circle cx="12" cy="12" r="1"/><circle cx="19" cy="12" r="1"/><circle cx="5" cy="12" r="1"/>',
  x: '<path d="M18 6 6 18M6 6l12 12"/>',
  arrow: '<path d="M5 12h14M12 5l7 7-7 7"/>',
  play: '<path d="m7 4 13 8-13 8Z" fill="currentColor"/>',
  pause: '<path d="M8 5v14M16 5v14"/>',
  calendar: '<rect width="18" height="18" x="3" y="4" rx="2"/><path d="M16 2v4M8 2v4M3 10h18"/>',
};
const svg = name => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${PATHS[name] || ''}</svg>`;
const fill = node => {
  if (node.nodeType !== 1) return;
  const found = [...node.querySelectorAll('[data-ico]')];
  if (node.matches('[data-ico]')) found.push(node);
  for (const n of found) if (!n.firstElementChild) n.innerHTML = svg(n.dataset.ico);
};
fill(document.body);
new MutationObserver(records => records.forEach(r => r.addedNodes.forEach(fill))).observe(document.body, { childList: true, subtree: true });

const el = (tag, props = {}, ...kids) => {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (v === null || v === undefined || v === false) continue;
    k.startsWith('on') ? node[k] = v : k === 'class' ? node.className = v : node.setAttribute(k, v);
  }
  node.append(...kids.flat().filter(k => k !== null && k !== undefined && k !== false));
  return node;
};
const icon = name => el('span', { 'data-ico': name });
const typeIcon = type => ['pdf', 'pptx', 'docx', 'epub', 'folder'].includes(type) ? type : 'pdf';
const TYPE_NAMES = { pdf: 'PDF', pptx: 'PPTX', docx: 'Word', epub: 'EPUB', folder: 'Folder' };
const UNITS = { pptx: 'Slide', epub: 'Chapter', docx: 'Section' };
// "Today", "Yesterday" or "Dec 7, 2026".
function day(ts, now = new Date()) {
  if (!ts) return '';
  const d = new Date(ts), start = x => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const gap = Math.round((start(now) - start(d)) / 86400000);
  return gap === 0 ? 'Today' : gap === 1 ? 'Yesterday' : d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
}
const percent = at => at && at.total > 1 ? Math.min(100, Math.max(0, Math.round(at.page / at.total * 100))) : 0;
const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

// ── Pop-up menu ──
let menu = null;
const closeMenu = () => { menu?.remove(); menu = null; };
function openMenu(anchor, items) {
  closeMenu();
  menu = el('div', { class: 'menu', role: 'menu' }, items.map(([label, run]) =>
    el('button', { type: 'button', role: 'menuitem', onclick: e => { e.stopPropagation(); closeMenu(); run(); } }, label)));
  document.body.append(menu);
  const box = anchor.getBoundingClientRect();
  menu.style.left = Math.max(8, Math.min(box.right - menu.offsetWidth, innerWidth - menu.offsetWidth - 8)) + 'px';
  menu.style.top = Math.min(box.bottom + 4, innerHeight - menu.offsetHeight - 8) + 'px';
}
document.addEventListener('click', closeMenu);

// ── More sheet (phones) ──
window.toggleMore = open => {
  const sheet = document.getElementById('more-sheet');
  if (!sheet) return;
  const show = typeof open === 'boolean' ? open : sheet.hidden;
  sheet.hidden = !show;
  document.getElementById('more-btn')?.setAttribute('aria-expanded', show);
};

// ── Library search ──
const close = () => document.getElementById('palette')?.remove();
window.openSearch = () => {
  if (document.getElementById('palette')) return;
  window.toggleMore(false);
  const input = el('input', { type: 'search', placeholder: 'Search files and the text inside them…', 'aria-label': 'Search library' });
  const list = el('div', { class: 'palette-list' });
  const note = el('div', { class: 'palette-note' }, 'Text search covers documents you have opened on this device.');
  const box = el('div', { id: 'palette', role: 'dialog', 'aria-label': 'Search library' }, el('div', { class: 'palette-box' }, input, list, note));
  let rows = [], at = 0, run = 0;
  const mark = i => { at = i; rows.forEach((r, n) => r.classList.toggle('on', n === at)); rows[at]?.scrollIntoView({ block: 'nearest' }); };
  const row = (title, detail, go) => el('button', { type: 'button', onclick: () => { close(); go(); } }, title, detail ? el('small', {}, detail) : null);
  async function search() {
    const q = input.value.trim().toLowerCase(), mine = ++run;
    const names = allFiles.filter(f => !q || f.name.toLowerCase().includes(q)).slice(0, q ? 12 : 6)
      .map(f => row(f.name, `${TYPE_NAMES[f.type] || f.type} · ${day(f.createdAt)}`, () => openFileById(f.id)));
    const folders = q ? allFolders.filter(f => f.name.toLowerCase().includes(q)).map(f => row(f.name, 'Folder', () => openFolder(f.id))) : [];
    rows = [...folders, ...names];
    list.replaceChildren(...rows);
    mark(0);
    const local = window.FolioOffline?.local;
    if (q.length >= 3 && local) {
      let hits = 0;
      for (const file of allFiles) {
        const pages = await local.get('text/' + file.id);
        if (mine !== run) return;
        if (!pages) continue;
        for (const m of (window.FolioExtras?.matches(pages, q, 2) || [])) {
          const hit = row(`${file.name} · ${UNITS[file.type] || 'Page'} ${m.page}`, '', () => FolioStudy.openAt(file.id, m.page));
          hit.append(el('small', {}, '…' + m.before, el('mark', {}, m.hit), m.after + '…'));
          rows.push(hit); list.append(hit); hits++;
        }
        if (hits >= 20) break;
      }
    }
    if (!rows.length) list.replaceChildren(el('p', { class: 'palette-note' }, 'Nothing matches that.'));
    else if (!list.querySelector('.on')) mark(0);
  }
  input.oninput = search;
  box.onclick = e => { if (e.target === box) close(); };
  // Keys typed here must not reach the reader's shortcuts.
  box.onkeydown = e => {
    e.stopPropagation();
    if (e.key === 'Escape') close();
    else if (e.key === 'ArrowDown') { e.preventDefault(); mark(Math.min(rows.length - 1, at + 1)); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); mark(Math.max(0, at - 1)); }
    else if (e.key === 'Enter') { e.preventDefault(); rows[at]?.click(); }
  };
  document.body.append(box);
  input.focus();
  search();
};
if (/Mac|iPhone|iPad/.test(navigator.platform)) document.querySelectorAll('.search-trigger kbd').forEach(k => { k.textContent = '⌘K'; });
document.addEventListener('keydown', e => {
  if (e.key === 'Escape') { closeMenu(); window.toggleMore(false); }
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k' && !document.getElementById('viewer')?.classList.contains('open')) { e.preventDefault(); window.openSearch(); }
});

window.FolioUI = { el, icon, svg, openMenu, closeMenu, typeIcon, TYPE_NAMES, UNITS, day, percent, plural };
})();
