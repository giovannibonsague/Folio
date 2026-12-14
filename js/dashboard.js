/* © 2026 Fabliau. All rights reserved. Copying, modifying or redistributing this code or design without written permission is not allowed. */
// The dashboard: continue reading, focus timer, daily goal, exam pacing, recent files and folders.
(() => {
const { el, icon, day, percent, plural, typeIcon, TYPE_NAMES, UNITS } = FolioUI;
const root = document.getElementById('dash');
let data = { progress: {}, days: {}, goal: 10, exam: null, work: null };
let drawn = false, pending = null, run = 0, clockBox = null, listed = 6;

const eyebrow = text => el('h2', { class: 'eyebrow' }, text);
const block = (i, ...kids) => {
  const node = el('section', { class: 'block' + (drawn ? '' : ' rise') }, ...kids);
  node.style.setProperty('--i', i);
  return node;
};
const unit = f => UNITS[f.type] || 'Page';
const bar = value => { const i = el('i'); i.style.width = value + '%'; return el('div', { class: 'bar' }, i); };

function continueReading() {
  const opened = allFiles.filter(f => data.progress[f.id]?.total > 1).sort((a, b) => data.progress[b.id].at - data.progress[a.id].at);
  const file = opened.find(f => percent(data.progress[f.id]) < 100) || opened[0] || [...allFiles].sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0))[0];
  if (!file) {
    return block(0, el('div', { class: 'block-head' }, eyebrow('Continue reading')),
      el('div', { class: 'card continue' }, el('h2', {}, 'Add your first document'), el('p', { class: 'muted' }, 'PDF, PPTX, Word or EPUB. Your place is saved as you read.'),
        el('button', { class: 'btn btn-primary resume', onclick: () => openUpload('any') }, icon('plus'), 'Add file')));
  }
  const at = data.progress[file.id], total = at?.total || file.pages || 0, name = TYPE_NAMES[file.type] || file.type;
  const detail = [name + (file.type === 'pdf' ? ' document' : ''), at ? `${unit(file)} ${at.page} of ${total}` : total ? plural(total, unit(file).toLowerCase()) : '',
    at ? (at.page >= at.total ? 'Finished' : plural(at.total - at.page, unit(file).toLowerCase()) + ' remaining') : 'Not started'].filter(Boolean).join(' · ');
  const go = () => at ? FolioStudy.openAt(file.id, at.page) : openFileById(file.id);
  return block(0, el('div', { class: 'block-head' }, eyebrow('Continue reading'), el('span', { class: 'mono accent' }, percent(at) + '% read')),
    el('div', { class: 'card continue' }, el('h2', {}, file.name), el('p', { class: 'muted' }, detail),
      el('div', { class: 'progress-line' }, bar(percent(at)), total ? el('span', { class: 'mono' }, `p. ${at?.page || 1} / ${total}`) : null),
      el('button', { class: 'btn btn-primary resume', onclick: go }, at ? 'Resume' : 'Start reading', icon('arrow'))));
}

// Only the clock is redrawn every second.
function drawClock() {
  if (!clockBox?.isConnected || !window.FolioMore) return;
  const s = FolioMore.focusView();
  const label = !s.running ? 'Start focus' : s.paused ? 'Resume' : 'Pause';
  const state = label + s.phase + s.time;
  if (clockBox.dataset.state === state) return;
  clockBox.dataset.state = state;
  clockBox.replaceChildren(
    el('div', { class: 'stack' }, eyebrow(s.running && s.phase === 'break' ? 'Break' : 'Focus timer'), el('span', { class: 'clock', role: 'timer' }, s.time.padStart(5, '0'))),
    el('div', { class: 'row-btns' }, el('button', { class: 'btn btn-ghost', onclick: FolioMore.toggle }, icon(s.running && !s.paused ? 'pause' : 'play'), label),
      s.running ? el('button', { class: 'link', onclick: FolioMore.stop }, 'Stop') : null));
}
window.addEventListener('folio-focus', drawClock);

function goalCell() {
  const today = data.days[FolioExtras.dayKey(new Date())] || 0;
  const streak = FolioExtras.streakOf(data.days);
  const filled = Math.floor(Math.min(1, today / data.goal) * 10);
  return el('div', { class: 'goal' },
    el('div', { class: 'goal-head' }, eyebrow(streak > 1 ? `Daily goal · ${streak} day streak` : 'Daily goal'), el('span', { class: 'mono', title: 'Pages read and cards answered today' }, `${today} / ${data.goal} pages`)),
    el('div', { class: 'segments', role: 'progressbar', 'aria-valuenow': today, 'aria-valuemax': data.goal }, Array.from({ length: 10 }, (_, i) => el('i', { class: i < filled ? 'on' : null }))));
}

function examCell() {
  const { exam, work } = data;
  let title = 'Exam pacing', text = 'Split reading by date';
  if (exam) {
    const days = FolioMore.daysUntil(exam.date);
    title = `${exam.name} · ${days > 0 ? plural(days, 'day') + ' left' : days === 0 ? 'today' : 'passed'}`;
    text = days < 0 ? 'Set your next date' : days === 0 ? 'Good luck.' : !work ? 'Choose documents to split' :
      'Today: ' + plural(FolioMore.share(work.pages, days), 'page') + (work.noCards ? '' : ', ' + plural(FolioMore.share(work.cards, days), 'card')) +
      (work.unknown ? ` (${work.unknown} not counted: open ${work.unknown === 1 ? 'it' : 'them'} once)` : '');
  }
  return el('div', {}, el('div', { class: 'stack' }, eyebrow(title), el('span', { class: 'muted' }, text)),
    el('button', { class: 'btn btn-ghost', onclick: () => FolioMore.editExam(exam) }, icon('calendar'), exam ? 'Edit' : 'Add date'));
}

function recent() {
  const when = f => data.progress[f.id]?.at || f.createdAt || 0;
  const files = [...allFiles].sort((a, b) => when(b) - when(a));
  const count = t => allFiles.filter(f => f.type === t).length;
  const stats = [plural(count('pdf'), 'PDF'), count('pptx') + ' PPTX', allFiles.filter(f => f.fav).length + ' starred'].join(' · ');
  const rows = files.slice(0, listed).map(f => {
    const read = percent(data.progress[f.id]) + '%', opened = day(when(f));
    const star = el('button', { type: 'button', class: 'star' + (f.fav ? ' on' : ''), title: 'Favorite', 'aria-label': 'Favorite ' + f.name, 'aria-pressed': String(!!f.fav), onclick: e => { e.stopPropagation(); toggleFav(f.id); } }, icon('star'));
    const row = el('div', { class: 'trow', tabindex: '0', draggable: 'true' },
      el('span', { class: 'name' }, icon(typeIcon(f.type)), el('span', {}, f.name)),
      el('span', { class: 'type mono' }, (TYPE_NAMES[f.type] || f.type).toUpperCase()), el('span', { class: 'when' }, opened), el('span', { class: 'pct' }, read),
      el('span', { class: 'meta' }, `${(TYPE_NAMES[f.type] || f.type).toUpperCase()} · ${opened} · `, el('b', {}, read)), star);
    row.onclick = () => openFileById(f.id);
    row.onkeydown = e => { if (e.key === 'Enter' && e.target === row) row.click(); };
    row.oncontextmenu = e => { e.preventDefault(); showCtxMenu(e, f.id, 'file'); };
    row.ondragstart = e => fileDragStart(e, f.id);
    return row;
  });
  return block(2,
    el('div', { class: 'block-head' }, eyebrow('Recent files'),
      el('div', { class: 'head-links' }, el('span', { class: 'mono d-only' }, stats), el('a', { class: 'link strong', href: 'files.html' }, 'All files', el('span', { class: 'm' }, ` (${allFiles.length})`)))),
    files.length ? el('div', { class: 'table-head' }, ...['Title', 'Type', 'Opened', 'Progress', ''].map(t => el('span', {}, t))) : null,
    files.length ? el('div', { class: 'table-rows' }, rows) : el('p', { class: 'empty-line' }, 'Nothing here yet.'));
}

function folders() {
  const rows = allFolders.map(f => {
    const row = el('div', { class: 'folder-line', tabindex: '0' }, icon('folder'), el('strong', {}, f.name),
      el('span', { class: 'mono' }, plural(allFiles.filter(x => x.folderId === f.id).length, 'item')),
      el('button', { type: 'button', class: 'dots', 'aria-label': 'Options for ' + f.name, onclick: e => { e.stopPropagation(); showFolderMenu(e, f.id); } }, icon('dots')));
    row.onclick = () => openFolder(f.id);
    row.onkeydown = e => { if (e.key === 'Enter' && e.target === row) row.click(); };
    row.ondragover = e => e.preventDefault();
    row.ondrop = e => folderDrop(e, f.id);
    return row;
  });
  return block(3,
    el('div', { class: 'block-head ruled' }, eyebrow('Folders'),
      el('div', { class: 'head-links' }, el('button', { class: 'link', onclick: () => openFolderExplorer() }, el('span', { class: 'd-only' }, 'Import folder'), el('span', { class: 'm' }, 'Import')),
        el('button', { class: 'link strong', onclick: openFolderModal }, '+ New folder'))),
    rows.length ? el('div', {}, rows) : el('p', { class: 'empty-line' }, 'No folders yet — group readings by course, exam, or topic.'));
}

function paint() {
  if (document.getElementById('viewer')?.classList.contains('open') && drawn) return;
  clockBox = el('div', {});
  const strip = el('div', { class: 'strip' + (drawn ? '' : ' rise') }, clockBox, goalCell(), examCell());
  strip.style.setProperty('--i', 1);
  root.replaceChildren(continueReading(), strip, recent(), folders());
  drawClock();
  document.getElementById('pg-sub').textContent = plural(allFiles.length, 'document') + ' in library';
}

async function load() {
  const mine = ++run, user = uid();
  if (!user) return;
  const get = path => dbGet(`users/${user}/${path}`).catch(() => null);
  const [progress, days, goal, exam] = await Promise.all([get('progress'), get('profile/study'), get('profile/goal'), get('profile/exam')]);
  if (mine !== run) return;
  data = { ...data, progress: progress || {}, days: days || {}, goal: goal || FolioExtras.GOAL, exam };
  if (!exam) data.work = null;
  paint(); drawn = true;
  const ids = Object.values(exam?.files || {}).filter(id => allFiles.some(f => f.id === id));
  if (!exam || !ids.length || FolioMore.daysUntil(exam.date) <= 0) { data.work = null; return; }
  const work = await FolioMore.workLeft(ids);
  if (mine !== run) return;
  data.work = work; paint();
}

window.FolioDash = { render() { clearTimeout(pending); pending = setTimeout(() => load().catch(() => paint()), drawn ? 250 : 60); } };
})();
