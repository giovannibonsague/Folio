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
  pdf: ['pro', 'Exporting documents as PDF'],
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

// ── Storage ──
// Documents are kept as files in R2; the server counts them, with notes, against the plan.
// Old pieces from before (chunks/{file}) can only be removed.
const freeChunks = id => dbDel(`users/${uid()}/chunks/${id}`).catch(() => {});
async function storeFile(meta, source, progress) {
  const blob = typeof source === 'string' ? await (await fetch(source)).blob() : source;
  return storeCloud(meta, blob, progress);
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

let migrating = false;
const migrate = () => drawings();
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
window.FolioPlan = { PLANS, tier, allow, room, upsell, storeFile, removeFile, used,
  hold: bytes => { pending += bytes; return () => { pending -= bytes; }; } };
})();
