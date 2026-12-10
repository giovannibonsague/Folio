/* © 2026 Fabliau. All rights reserved. Copying, modifying or redistributing this code or design without written permission is not allowed. */
// Offline reading and installing: keeps a copy of the file list and recently opened documents on this device.
(() => {
const DB = 'folio-offline', KEPT = 12, LARGEST = 80e6;
let handle = null;
const open = () => handle || (handle = new Promise((resolve, reject) => {
  const request = indexedDB.open(DB, 1);
  request.onupgradeneeded = () => request.result.createObjectStore('data');
  request.onsuccess = () => resolve(request.result);
  request.onerror = () => reject(request.error);
}));
async function store(mode, act) {
  const db = await open();
  return new Promise((resolve, reject) => {
    const tx = db.transaction('data', mode), result = act(tx.objectStore('data'));
    tx.oncomplete = () => resolve(result.result);
    tx.onerror = tx.onabort = () => reject(tx.error);
  });
}
const read = key => store('readonly', s => s.get(key)).catch(() => undefined);
const write = (key, value) => store('readwrite', s => s.put(value, key)).catch(() => {});
const drop = key => store('readwrite', s => s.delete(key)).catch(() => {});
const keys = () => store('readonly', s => s.getAllKeys()).catch(() => []);

// What is worth keeping for reading without a connection.
const WORTH = /^users\/[^/]+\/(chunks|annotations|drawings|bookmarks|progress)(\/[^/]+)?$|^users\/[^/]+\/notes$/;
async function keep(path, value) {
  const chunks = /^(users\/[^/]+\/)chunks\/([^/]+)$/.exec(path);
  if (!chunks) return value === null ? drop(path) : write(path, value);
  if (!value || Object.values(value).reduce((n, c) => n + (c?.length || 0), 0) > LARGEST) return;
  await write(path, value);
  const index = chunks[1] + 'recent';
  const recent = [path, ...((await read(index)) || []).filter(p => p !== path)];
  await Promise.all(recent.slice(KEPT).map(drop));
  await write(index, recent.slice(0, KEPT));
}
const basicGet = dbGet;
const sessionDocs = new Map();
dbGet = async path => {
  if (!WORTH.test(path)) return basicGet(path);
  if (!navigator.onLine) {
    const copy = await read(path);
    if (copy === undefined && path.includes('/chunks/')) toast("This document isn't saved for offline reading yet");
    return copy ?? null;
  }
  // A document's pieces never change once saved, so a copy kept on this device is used instead of downloading it again.
  const isDoc = /\/chunks\/[^/]+$/.test(path);
  if (isDoc) {
    if (sessionDocs.has(path)) return sessionDocs.get(path);
    const copy = await read(path);
    if (copy) { sessionDocs.set(path, copy); return copy; }
  }
  try {
    const value = await basicGet(path);
    if (isDoc && value) sessionDocs.set(path, value);
    keep(path, value);
    return value;
  } catch (e) {
    const copy = await read(path);
    if (copy !== undefined) return copy;
    throw e;
  }
};

// Writes go into the saved copy too, so a stale copy can never be shown or written back later.
async function patch(path, value) {
  const parts = path.split('/');
  for (let n = parts.length - 1; n >= 3; n--) {
    const key = parts.slice(0, n).join('/');
    if (!WORTH.test(key)) continue;
    let copy = await read(key);
    if (copy === undefined) return;
    const rest = parts.slice(n);
    let node = copy = copy && typeof copy === 'object' ? copy : {};
    rest.slice(0, -1).forEach(p => { node = node[p] = node[p] && typeof node[p] === 'object' ? node[p] : {}; });
    value === null ? delete node[rest.at(-1)] : node[rest.at(-1)] = value;
    return write(key, copy);
  }
}
const basicSet = dbSet, basicDel = dbDel;
dbSet = async (path, value) => { patch(path, value).catch(() => {}); return basicSet(path, value); };
dbDel = async path => { patch(path, null).catch(() => {}); sessionDocs.delete(path); drop(path); return basicDel(path); };

// The library itself, so the home page isn't empty without a connection.
let watching = null;
const basicLoad = loadData;
loadData = (...args) => {
  const id = uid();
  if (!id) return basicLoad(...args);
  let arrived = false;
  // Reuses the library the app already loaded, instead of opening a second live connection to the database.
  if (watching !== id) {
    watching = id;
    setInterval(async () => {
      if (uid() !== id || !allFiles.length && !allFolders.length) return;
      const strip = list => Object.fromEntries(list.map(({ id: key, ...rest }) => [key, rest]));
      write(`users/${id}/files`, strip(allFiles.map(({ data, ...f }) => f)));
      write(`users/${id}/folders`, strip(allFolders));
      arrived = true;
      for (const key of await keys()) {
        const m = typeof key === 'string' && key.startsWith(`users/${id}/`) && /\/(?:chunks|annotations|drawings|bookmarks|progress|r2|text|ocr)\/([^/]+)$/.exec(key);
        if (m && !allFiles.some(f => f.id === m[1])) drop(key);
      }
    }, 15000);
  }
  setTimeout(async () => {
    if (arrived || allFiles.length || uid() !== id) return;
    const [files, folders] = await Promise.all([read(`users/${id}/files`), read(`users/${id}/folders`)]);
    if (arrived || !files) return;
    allFiles = Object.entries(files).map(([key, f]) => ({ id: key, ...f })).sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
    allFolders = Object.entries(folders || {}).map(([key, f]) => ({ id: key, ...f }));
    renderDash(); renderNavFolders();
    if (curPage === 'files') renderFiles();
    toast("You're offline. Showing your saved library.");
  }, navigator.onLine ? 6000 : 300);
  // The role lookup inside fails harmlessly without a connection.
  return Promise.resolve(basicLoad(...args)).catch(e => { if (navigator.onLine) throw e; });
};

const waitForAuth = setInterval(() => {
  if (!window._FB) return;
  clearInterval(waitForAuth);
  _FB.onAuthStateChanged(_FB.auth, async user => {
    if (!user) return clear();
    for (const key of await keys()) if (typeof key === 'string' && !key.startsWith(`users/${user.uid}/`)) drop(key);
  });
}, 50);
// Documents kept in the cloud store: whole files, saved per id (they never change) and trimmed to the most recent few.
const blobKey = id => `users/${uid()}/r2/${id}`;
const blob = {
  get: id => uid() ? read(blobKey(id)) : undefined,
  async put(id, buffer) {
    if (!uid() || buffer.byteLength > LARGEST) return;
    const index = `users/${uid()}/recent-r2`;
    await write(blobKey(id), buffer);
    const recent = [id, ...((await read(index)) || []).filter(x => x !== id)];
    await Promise.all(recent.slice(KEPT).map(x => drop(blobKey(x))));
    await write(index, recent.slice(0, KEPT));
  },
  drop: id => uid() ? drop(blobKey(id)) : undefined,
};
const clear = () => store('readwrite', s => s.clear()).catch(() => {});
const basicOut = doSignOut;
doSignOut = async () => { await clear(); await basicOut(); await clear(); };
const local = {
  get: key => uid() ? read(`users/${uid()}/${key}`) : undefined,
  put: (key, value) => uid() ? write(`users/${uid()}/${key}`, value) : undefined,
};
window.FolioOffline = { clear, blob, local };
addEventListener('offline', () => toast("You're offline. Recently opened documents still work."));
if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost')) navigator.serviceWorker.register('sw.js').catch(() => {});
})();
