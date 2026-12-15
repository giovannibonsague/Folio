/* © 2026 Fabliau. All rights reserved. Copying, modifying or redistributing this code or design without written permission is not allowed. */
/* Reader layout: grouped toolbar on desktop, top bar + bottom dock on phones. It only moves the existing controls around, so every tool keeps working. */
(() => {
  const v = document.getElementById('viewer');
  const bar = v?.querySelector('.vbar');
  if (!v || !bar) return;
  const $ = id => document.getElementById(id);
  const svg = d => `<svg width="17" height="17" viewBox="0 0 17 17" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
  const ICON = {
    back: '<path d="M10.5 3.5L5.5 8.5l5 5"/>',
    notes: '<path d="M4 2.5h9v12H4zM6.5 6h4M6.5 8.5h4M6.5 11h2.5"/>',
    more: '<circle cx="3.5" cy="8.5" r="1"/><circle cx="8.5" cy="8.5" r="1"/><circle cx="13.5" cy="8.5" r="1"/>',
    tools: '<path d="M2.5 5h12M2.5 8.5h12M2.5 12h12"/><circle cx="6" cy="5" r="1.6" fill="currentColor"/><circle cx="11" cy="8.5" r="1.6" fill="currentColor"/><circle cx="7.5" cy="12" r="1.6" fill="currentColor"/>',
    listen: '<path d="M2.5 6.5h2.5L9 3v11l-4-3.5H2.5zM11.5 6a3.5 3.5 0 010 5M13.5 4a6.5 6.5 0 010 9"/>',
    stop: '<rect x="4" y="4" width="9" height="9" rx="1.5"/>',
    hl: '<path d="M10.5 2.5l4 4-6.5 6.5H4v-4zM3 15h11"/>',
    note: '<path d="M3 3h11v8H8l-3.5 3V11H3z"/>',
  };

  // Back button reads "Library" and notes get a button of their own
  const back = bar.querySelector('[onclick="closeViewer()"]');
  back.classList.add('vback');
  back.innerHTML = svg(ICON.back) + '<span>Library</span>';
  back.setAttribute('aria-label', 'Back to Library');
  const title = $('v-title');
  const ai = $('ai-btn');

  const mk = (id, label, icon, onclick, cls = 'icon-btn') => {
    const b = document.createElement('button');
    b.type = 'button'; b.id = id; b.className = cls; b.title = label; b.setAttribute('aria-label', label);
    b.innerHTML = svg(icon); b.addEventListener('click', onclick);
    return b;
  };
  const group = (id, nodes) => {
    const g = document.createElement('div');
    g.className = 'vgroup'; g.id = id;
    nodes[0].before(g);
    nodes.forEach(n => g.appendChild(n));
    return g;
  };

  // Group the study tools into one pill, the theme dots into another
  const tools = ['mode-switch', 'btn-listen', 'btn-line', 'btn-focus', 'btn-cite'].map($).filter(Boolean);
  const notesBtn = mk('btn-notes', 'Notes', ICON.notes, () => window.openNotes?.());
  if (tools.length) { tools[0].before(notesBtn); group('vg-tools', [tools[0], notesBtn, ...tools.slice(1)].filter((n, i, a) => a.indexOf(n) === i)); }
  const themes = ['theme-dark', 'theme-light', 'theme-sepia'].map($).filter(Boolean);
  if (themes.length) group('vg-themes', themes);
  [['theme-dark', 'Dark'], ['theme-light', 'Light'], ['theme-sepia', 'Warm']].forEach(([id, t]) => { const e = $(id); if (e) { e.title = t + ' paper'; e.setAttribute('role', 'button'); e.setAttribute('aria-label', t + ' paper'); } });

  // Phones: a "more" button opens a tray with the rest of the toolbar
  const more = mk('vmore', 'More tools', ICON.more, () => { tray.classList.toggle('open'); more.classList.toggle('on', tray.classList.contains('open')); });
  more.setAttribute('aria-expanded', 'false');
  bar.appendChild(more);
  const tray = document.createElement('div');
  tray.id = 'vtray';
  v.appendChild(tray);
  const closeTray = () => { tray.classList.remove('open'); more.classList.remove('on'); };
  document.addEventListener('click', e => { if (tray.classList.contains('open') && !e.target.closest('#vtray,#vmore')) closeTray(); });

  // Bottom dock for phones: Tools, pager, Listen
  const pager = $('v-pg-ctrl');
  const dock = document.createElement('div');
  dock.id = 'vdock';
  const dTools = document.createElement('button');
  dTools.type = 'button'; dTools.className = 'vd-btn'; dTools.innerHTML = svg(ICON.tools) + '<span>Tools</span>';
  dTools.addEventListener('click', () => { closeTray(); window.toggleVSidebar?.(); });
  const dListen = document.createElement('button');
  dListen.type = 'button'; dListen.className = 'vd-btn'; dListen.id = 'vd-listen';
  const listenLabel = on => { dListen.innerHTML = svg(on ? ICON.stop : ICON.listen) + `<span>${on ? 'Stop' : 'Listen'}</span>`; dListen.classList.toggle('on', on); };
  listenLabel(false);
  dListen.addEventListener('click', () => {
    closeTray();
    if ($('tts-player')?.style.display === 'block') { window.ttsStop?.(); listenLabel(false); return; }
    window.initTTSPanel?.();
    if ($('tts-scope-sel')?.checked && !getSelection()?.toString().trim()) $('tts-scope-page').checked = true;
    window.ttsPlay?.();
    listenLabel(true);
  });
  // The mini player's own Stop button, or the end of the text, resets the label
  new MutationObserver(() => { const p = $('tts-player'); if (p && p.style.display === 'none') listenLabel(false); }).observe($('tts-player') || document.body, { attributes: true, attributeFilter: ['style'] });
  dock.append(dTools, dListen);
  v.appendChild(dock);

  const phone = matchMedia('(max-width:768px)');
  const keep = new Set([back, title, ai, more, pager]);
  let moved = [], pagerMark = null;
  const toPhone = () => {
    moved = [...bar.children].filter(n => !keep.has(n)).map(n => { const ph = document.createComment(''); n.replaceWith(ph); tray.appendChild(n); return [n, ph]; });
    pagerMark = document.createComment('');
    pager.replaceWith(pagerMark);
    dock.insertBefore(pager, dListen);
  };
  const toDesktop = () => {
    moved.forEach(([n, ph]) => ph.replaceWith(n));
    moved = [];
    if (pagerMark) { pagerMark.replaceWith(pager); pagerMark = null; }
    closeTray();
  };
  const place = () => { if (phone.matches && !moved.length) toPhone(); else if (!phone.matches && (moved.length || pagerMark)) toDesktop(); };
  phone.addEventListener('change', place);
  place();

  window.addEventListener('keydown', e => { if (e.key === 'Escape') closeTray(); });
  window.FabliauReaderUI = { ICON, svg };
})();
