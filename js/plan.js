/* © 2026 Fabliau. All rights reserved. Copying, modifying or redistributing this code or design without written permission is not allowed. */
// Plan limits and the upload path that keeps storage accounting honest.
(() => {
const MB = 1024 * 1024;
const PLANS = { free: { name: 'Free', storage: 40 * MB }, pro: { name: 'Pro', storage: 1024 * MB }, ultra: { name: 'Ultra', storage: 5120 * MB } };
const NEEDS = {
  export: ['pro', 'Exporting notes and flashcards'],
  compare: ['pro', 'Comparing documents'],
  extract: ['pro', 'Extracting pages'],
  folders: ['ultra', 'Importing whole folders'],
};
const RANK = { free: 0, pro: 1, ultra: 2 };
const cacheKey = () => 'folio_plan_' + uid();
let fetched = null;

// The server owns the plan; the cached copy only covers moments when it can't be reached.
async function tier(fresh) {
  if (fetched && fetched.user === uid() && !fresh && Date.now() - fetched.at < 60000) return fetched.tier;
  let value = null;
  try {
    const token = await _FB.auth.currentUser.getIdToken();
    const res = await fetch(window.FOLIO_AI_API + '/api/ai/usage', { headers: { authorization: 'Bearer ' + token } });
    if (res.ok) value = (await res.json()).tier;
  } catch { /* offline */ }
  if (PLANS[value]) { try { localStorage.setItem(cacheKey(), value); } catch { /* private window */ } }
  else { try { value = localStorage.getItem(cacheKey()); } catch { value = null; } }
  value = PLANS[value] ? value : 'free';
  fetched = { user: uid(), tier: value, at: Date.now() };
  window.folioTier = value;
  if (typeof updateStorage === 'function') updateStorage();
  return value;
}
function upsell(message, plan) {
  document.getElementById('plan-modal')?.remove();
  const box = document.createElement('div');
  box.id = 'plan-modal'; box.setAttribute('role', 'dialog'); box.setAttribute('aria-modal', 'true');
  box.innerHTML = '<div class="plan-box"><h3></h3><p></p><div><button class="btn btn-ghost" data-x>Not now</button><a class="btn btn-primary" href="pricing.html">See plans</a></div></div>';
  box.querySelector('h3').textContent = plan + ' feature';
  box.querySelector('p').textContent = message;
  box.onclick = e => { if (e.target === box || e.target.closest('[data-x]')) box.remove(); };
  document.body.append(box);
}
async function allow(feature) {
  const [need, label] = NEEDS[feature];
  if (RANK[await tier()] >= RANK[need]) return true;
  if (RANK[await tier(true)] >= RANK[need]) return true;
  upsell(`${label} is included with the ${PLANS[need].name} plan.`, PLANS[need].name);
  return false;
}
const used = () => allFiles.reduce((sum, f) => sum + fileBytes(f), 0);
let pending = 0;
async function room(bytes) {
  let plan = await tier();
  if (used() + pending + bytes > PLANS[plan].storage) plan = await tier(true);
  if (used() + pending + bytes <= PLANS[plan].storage) return true;
  const best = plan === 'ultra';
  upsell(`This file doesn't fit in your ${PLANS[plan].name} storage (${fmtSize(PLANS[plan].storage)}). ${best ? 'Delete some files to make room.' : 'Delete some files or upgrade for more space.'}`, best ? 'Storage' : plan === 'free' ? 'Pro' : 'Ultra');
  return false;
}
const fmtSize = b => b >= 1024 * MB ? b / (1024 * MB) + ' GB' : Math.round(b / MB) + ' MB';

// ── Storage accounting ──
// Each stored piece is written together with its entry in storage/{uid}, so the
// database rules can add up what an account really holds. If those rules aren't
// installed yet, the storage record can't be read and pieces are written plainly.
async function ledger() {
  try { return (await dbGet(`storage/${uid()}`)) || {}; } catch { return null; }
}
const root = () => _FB.ref(_FB.db);
async function putChunk(fileId, index, chunk) {
  for (let attempt = 0; ; attempt++) {
    const record = await ledger();
    if (!record) return dbSet(`users/${uid()}/chunks/${fileId}/${index}`, chunk);
    if (record.files?.[fileId]?.[index] !== undefined) return;
    try {
      return await _FB.update(root(), {
        [`users/${uid()}/chunks/${fileId}/${index}`]: chunk,
        [`storage/${uid()}/files/${fileId}/${index}`]: chunk.length,
        [`storage/${uid()}/bytes`]: (record.bytes || 0) + chunk.length,
        [`storage/${uid()}/last`]: `${fileId}/${index}`,
      });
    } catch (e) {
      if (attempt >= 2) throw new Error('Your storage is full. Delete some files or upgrade your plan.');
    }
  }
}
async function freeChunks(fileId) {
  const record = await ledger();
  const pieces = record?.files?.[fileId];
  if (!pieces) return;
  let bytes = record.bytes || 0;
  for (const [index, size] of Object.entries(pieces)) {
    if (size === null || size === undefined) continue;
    bytes -= size;
    await _FB.update(root(), {
      [`users/${uid()}/chunks/${fileId}/${index}`]: null,
      [`storage/${uid()}/files/${fileId}/${index}`]: null,
      [`storage/${uid()}/bytes`]: bytes,
      [`storage/${uid()}/last`]: `${fileId}/${index}`,
    });
  }
}
// Saves a document: the record first, then its contents piece by piece.
async function storeFile(meta, source, progress) {
  if (source instanceof Blob && await FolioFiles.available()) return storeCloud(meta, source, progress);
  const base64 = typeof source === 'string' ? source : await new Promise((res, rej) => {
    const r = new FileReader(); r.onload = () => res(r.result); r.onerror = () => rej(new Error('Read failed')); r.readAsDataURL(source);
  });
  const comma = base64.indexOf(','), data = base64.slice(comma + 1);
  const CHUNK = 720000, count = Math.ceil(data.length / CHUNK);
  const ref = _FB.push(_FB.ref(_FB.db, `users/${uid()}/files`)), id = ref.key;
  await _FB.set(ref, { ...meta, chunkCount: count, mimePrefix: base64.slice(0, comma + 1), createdAt: Date.now(), fav: false });
  try {
    for (let i = 0; i < count; i++) {
      await putChunk(id, i, data.slice(i * CHUNK, (i + 1) * CHUNK));
      progress?.(i + 1, count);
      await new Promise(r => setTimeout(r, 0));
    }
  } catch (e) {
    await removeFile(id).catch(() => {});
    throw e;
  }
  return id;
}
// The contents go up first, so a record never points at nothing.
async function storeCloud(meta, blob, progress) {
  const ref = _FB.push(_FB.ref(_FB.db, `users/${uid()}/files`)), id = ref.key;
  await FolioFiles.upload(id, blob, progress);
  try { await _FB.set(ref, { ...meta, size: blob.size, store: 'r2', createdAt: Date.now(), fav: false }); }
  catch (e) { await FolioFiles.remove(id).catch(() => {}); throw e; }
  return id;
}
async function removeFile(id) {
  const file = allFiles.find(f => f.id === id);
  if (file?.store === 'r2') await FolioFiles.remove(id); // if this fails nothing else is deleted, so nothing is orphaned
  await freeChunks(id);
  await dbDel(`users/${uid()}/files/${id}`);
  await Promise.all(['chunks', 'annotations', 'drawings', 'bookmarks', 'progress'].map(k => dbDel(`users/${uid()}/${k}/${id}`).catch(() => {})));
}
// Paid features that run in the browser.
const gate = (name, feature) => { const original = window[name]; window[name] = async (...args) => { if (await allow(feature)) return original(...args); }; };
gate('openCompareMode', 'compare');
gate('openExtractModal', 'extract');
gate('openFolderExplorer', 'folders');
gate('handleFolderExplorer', 'folders');
const basicLoad = loadData;
loadData = (...args) => { const result = basicLoad(...args); tier(true); setTimeout(migrate, 4000); return result; };

// Older uploads kept the whole document inside the file list, so every page load downloaded all of it.
// Each one is moved into separate pieces, then removed from the list, one document at a time.
let migrating = false;
const stuck = new Set(); // files that couldn't be moved this visit, so they aren't retried in a loop
async function migrate() {
  if (migrating || !uid() || !navigator.onLine) return;
  const cloud = !(await FolioFiles.available());
  const legacy = allFiles.find(f => f.data || f.chunks) || (cloud ? null : allFiles.find(f => !f.store && f.chunkCount && !stuck.has(f.id) && FolioFiles.fits(f.size)));
  if (!legacy) return drawings();
  migrating = true;
  try {
    await (navigator.locks ? navigator.locks.request('folio-migrate', { ifAvailable: true }, lock => lock && move(legacy)) : move(legacy));
  } catch (e) { console.warn('Moving an older file failed', e); stuck.add(legacy.id); if (allFiles.some(f => (f.data || f.chunks) && !stuck.has(f.id))) setTimeout(migrate, 500); return; } finally { migrating = false; }
  setTimeout(migrate, 500);
}
// Drawings saved before they had their own place are moved out of each file's notes, one file at a time.
async function drawings() {
  const u = uid(), mark = id => `folio_dr_${u}_${id}`;
  const next = allFiles.find(f => !localStorage.getItem(mark(f.id)));
  if (!next || migrating) return;
  migrating = true;
  try {
    const notes = (await dbGet(`users/${u}/annotations/${next.id}`)) || {};
    for (const [n, page] of Object.entries(notes)) {
      if (!page?.drawing) continue;
      const { drawing, ...rest } = page;
      await dbSet(`users/${u}/drawings/${next.id}/${n}`, drawing);
      await (Object.keys(rest).length ? dbSet(`users/${u}/annotations/${next.id}/${n}`, rest) : dbDel(`users/${u}/annotations/${next.id}/${n}`));
    }
    localStorage.setItem(mark(next.id), '1');
  } catch (e) { console.warn('Moving drawings failed', e); return; } finally { migrating = false; }
  setTimeout(migrate, 500);
}
// Moves one document to the cloud store. Old pieces are removed only after the upload is confirmed.
async function toCloud(file) {
  const id = file.id;
  let raw = file.data || '', prefix = file.mimePrefix || '';
  if (!raw && file.chunks) { const c = file.chunks; raw = Array.isArray(c) ? c.join('') : Object.keys(c).sort((a, b) => a - b).map(k => c[k]).join(''); }
  if (!raw) { const c = await dbGet(`users/${uid()}/chunks/${id}`); raw = c ? Object.keys(c).sort((a, b) => a - b).map(k => c[k]).join('') : ''; }
  if (raw.startsWith('data:')) { const comma = raw.indexOf(','); prefix = raw.slice(0, comma + 1); raw = raw.slice(comma + 1); }
  if (raw.length < 100) return false;
  const blob = FolioFiles.base64ToBlob(raw, file.type);
  await FolioFiles.upload(id, blob);
  if (!(await FolioFiles.verify(id, blob.size))) throw new Error('Upload could not be confirmed');
  await _FB.update(_FB.ref(_FB.db, `users/${uid()}/files/${id}`), { store: 'r2', size: blob.size, data: null, chunks: null, chunkCount: null, mimePrefix: null });
  const index = allFiles.findIndex(f => f.id === id);
  if (index >= 0) allFiles[index] = { ...allFiles[index], store: 'r2', size: blob.size, data: undefined, chunks: undefined, chunkCount: undefined };
  await freeChunks(id);
  await dbDel(`users/${uid()}/chunks/${id}`).catch(() => {});
  return true;
}
async function move(file) {
  if (await FolioFiles.available() && FolioFiles.fits(file.size)) {
    try { if (await toCloud(file)) return; } catch (e) { console.warn('Cloud move failed, keeping the older storage', e); stuck.add(file.id); }
  }
  const id = file.id;
  let raw = file.data || '';
  if (!raw) {
    const c = file.chunks;
    raw = Array.isArray(c) ? c.join('') : Object.keys(c || {}).sort((a, b) => a - b).map(k => c[k]).join('');
  }
  let prefix = file.mimePrefix || '';
  if (raw.startsWith('data:')) { const comma = raw.indexOf(','); prefix = raw.slice(0, comma + 1); raw = raw.slice(comma + 1); }
  const fields = { data: null, chunks: null };
  if (prefix) fields.mimePrefix = prefix;
  const have = await dbGet(`users/${uid()}/chunks/${id}`);
  if (!have) {
    if (raw.length < 100) return _FB.update(_FB.ref(_FB.db, `users/${uid()}/files/${id}`), fields); // nothing worth keeping
    const CHUNK = 720000, count = Math.ceil(raw.length / CHUNK);
    for (let i = 0; i < count; i++) await putChunk(id, i, raw.slice(i * CHUNK, (i + 1) * CHUNK));
    fields.chunkCount = count;
  }
  // Only after every piece is saved is the old copy removed.
  await _FB.update(_FB.ref(_FB.db, `users/${uid()}/files/${id}`), fields);
}

window.FolioPlan = { PLANS, tier, allow, room, upsell, storeFile, removeFile, used,
  hold: bytes => { pending += bytes; return () => { pending -= bytes; }; } };
})();
