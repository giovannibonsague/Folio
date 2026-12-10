/* © 2026 Fabliau. All rights reserved. Copying, modifying or redistributing this code or design without written permission is not allowed. */
// A browse-and-choose window for documents and highlights.
const FolioPicker = (() => {
  function el(tag, props = {}, ...kids) {
    const e = document.createElement(tag);
    for (const [k, v] of Object.entries(props)) k === 'class' ? e.className = v : k.startsWith('on') ? e[k] = v : e.setAttribute(k, v);
    e.append(...kids.filter(k => k !== null && k !== undefined));
    return e;
  }
  // Only for the app's own icon strings, never for names or document text.
  const markup = (cls, html) => { const e = el('span', { class: cls }); e.innerHTML = html; return e; };
  const X = '<svg width="16" height="16" viewBox="0 0 17 17" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"><path d="M4 4l9 9M13 4l-9 9"/></svg>';
  const FOLDER = '<svg width="18" height="18" viewBox="0 0 17 17" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round"><path d="M2 4a1 1 0 011-1h4l1.5 2H14a1 1 0 011 1v7a1 1 0 01-1 1H3a1 1 0 01-1-1z"/></svg>';

  // items: {id, title, sub, icon, folderId, fav, time}. Resolves to a list of ids, or null if cancelled.
  function open({ title, items, folders = [], tabs = false, multi = false, selected = [], confirm = 'Select', empty = 'Nothing here yet.' }) {
    document.getElementById('picker')?.remove();
    return new Promise(done => {
      let tab = 'all', folder = null, query = '';
      const chosen = new Set(selected);
      const body = el('div', { class: 'pk-body' }), count = el('span', { class: 'pk-count' });
      const ok = el('button', { class: 'btn btn-primary', onclick: () => finish([...chosen]) }, confirm);
      const finish = result => { root.remove(); done(result); };
      const search = el('input', { class: 'pk-search', type: 'search', placeholder: 'Search', 'aria-label': 'Search', oninput: e => { query = e.target.value.trim().toLowerCase(); draw(); } });
      const bar = tabs ? el('div', { class: 'pk-tabs' }, ...[['all', 'My files'], ['recent', 'Recent'], ['fav', 'Favorites']].map(([k, label]) =>
        el('button', { 'data-tab': k, onclick: () => { tab = k; folder = null; draw(); } }, label))) : null;
      const root = el('div', { id: 'picker', role: 'dialog', 'aria-modal': 'true', 'aria-label': title,
        onclick: e => { if (e.target === root) finish(null); },
        onkeydown: e => { e.stopPropagation(); if (e.key === 'Escape') finish(null); } },
        el('div', { class: 'pk' },
          el('div', { class: 'pk-head' }, el('h3', {}, title), el('button', { class: 'pk-x', 'aria-label': 'Close', onclick: () => finish(null) }, markup('', X))),
          search, bar, body,
          el('div', { class: 'pk-foot' }, count, el('button', { class: 'btn btn-ghost', onclick: () => finish(null) }, 'Cancel'), ok)));

      function card(item) {
        const node = el('button', { class: 'pk-item', 'data-id': item.id, 'aria-pressed': String(chosen.has(item.id)),
          onclick: () => {
            if (multi) chosen.has(item.id) ? chosen.delete(item.id) : chosen.add(item.id);
            else { chosen.clear(); chosen.add(item.id); }
            mark();
          },
          ondblclick: () => { if (!multi) finish([item.id]); } },
          item.icon ? markup('pk-thumb', item.icon) : null,
          el('span', { class: 'pk-text' }, el('strong', {}, item.title), el('span', {}, item.sub || '')));
        return node;
      }
      function mark() {
        body.querySelectorAll('.pk-item[data-id]').forEach(n => { const on = chosen.has(n.dataset.id); n.classList.toggle('selected', on); n.setAttribute('aria-pressed', String(on)); });
        ok.disabled = !chosen.size;
        count.textContent = multi && chosen.size ? `${chosen.size} selected` : '';
      }
      let shown = 24, current = [], holder = null;
      body.addEventListener('scroll', () => {
        if (!holder || shown >= current.length || body.scrollTop + body.clientHeight < body.scrollHeight - 300) return;
        holder.append(...current.slice(shown, shown + 24).map(card)); shown += 24; mark();
      });
      function draw() {
        bar?.querySelectorAll('button').forEach(b => b.classList.toggle('active', b.dataset.tab === tab));
        let list = items.filter(i => !query || `${i.title} ${i.sub}`.toLowerCase().includes(query));
        const parts = [];
        if (tabs && !query) {
          if (tab === 'fav') list = list.filter(i => i.fav);
          else if (tab === 'recent') list = [...list].sort((a, b) => b.time - a.time).slice(0, 20);
          else {
            const here = folders.find(f => f.id === folder);
            list = list.filter(i => here ? i.folderId === folder : !folders.some(f => f.id === i.folderId));
            if (here) parts.push(el('div', { class: 'pk-crumb' }, el('button', { onclick: () => { folder = null; draw(); } }, 'My files'), '/', el('span', {}, here.name)));
            else if (folders.length) parts.push(el('div', { class: 'pk-grid', style: 'margin-bottom:12px' }, ...folders.map(f =>
              el('button', { class: 'pk-item pk-folder', 'data-folder': f.id, onclick: () => { folder = f.id; draw(); } }, markup('', FOLDER), el('span', { class: 'pk-text' }, el('strong', {}, f.name))))));
          }
        }
        shown = 24; current = list;
        if (list.length) { holder = el('div', { class: tabs ? 'pk-grid' : 'pk-list' }, ...list.slice(0, shown).map(card)); parts.push(holder); }
        else { holder = null; if (!parts.some(p => p.className === 'pk-grid')) parts.push(el('p', { class: 'pk-empty' }, query ? 'No matches.' : empty)); }
        body.replaceChildren(...parts);
        mark();
      }
      document.body.append(root);
      draw();
      search.focus();
    });
  }
  const files = async () => (await open({
    title: 'Choose a document', tabs: true, confirm: 'Open', empty: 'Add a PDF or PPTX first.',
    folders: allFolders,
    items: allFiles.map(f => ({ id: f.id, title: f.name, sub: `${f.type.toUpperCase()} · ${fmtDate(f.createdAt)}`, icon: fThumb(f.type), folderId: f.folderId, fav: f.fav, time: f.createdAt || 0 })),
  }))?.[0] || null;
  return { open, files };
})();
