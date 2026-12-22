/* © 2026 Fabliau. All rights reserved. Copying, modifying or redistributing this code or design without written permission is not allowed. */
// Sign-in and data, served by Fabliau's own Worker on this same site (this replaces Firebase).
// It keeps the small part of the Firebase API the app used, so the rest of the code didn't change:
// auth.currentUser, onAuthStateChanged, ref/get/set/update/remove/push/onValue.
const API = '';
const TOKEN = 'fabliau_session', USER = 'fabliau_user';
const store = {
  get: k => { try { return localStorage.getItem(k); } catch { return null; } },
  set: (k, v) => { try { v == null ? localStorage.removeItem(k) : localStorage.setItem(k, v); } catch {} },
};
let token = store.get(TOKEN);
let currentUser = null, resolved = false;
const authListeners = new Set();

class ApiError extends Error { constructor(status, body) { super(body?.message || 'Something went wrong. Try again.'); this.status = status; this.code = body?.error; this.body = body; } }

async function call(path, body, method = body === undefined ? 'GET' : 'POST') {
  let res;
  try {
    res = await fetch(API + path, {
      method, headers: { ...(body !== undefined ? { 'content-type': 'application/json' } : {}), ...(token ? { authorization: 'Bearer ' + token } : {}) },
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    });
  } catch { throw new ApiError(0, { error: 'offline', message: "You're offline. Check your connection." }); }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    if (res.status === 401 && token && !path.startsWith('/api/auth/')) signedOut();
    throw new ApiError(res.status, data);
  }
  return data;
}

function toUser(u) {
  return { uid: u.uid, email: u.email, displayName: u.displayName || null, importing: !!u.importing, getIdToken: async () => token };
}
function setUser(u) {
  currentUser = u ? toUser(u) : null;
  store.set(USER, u ? JSON.stringify({ uid: u.uid, email: u.email, displayName: u.displayName || null, importing: !!u.importing }) : null);
  resolved = true;
  for (const cb of [...authListeners]) try { cb(currentUser); } catch (e) { console.error(e); }
}
function signedIn(r) { token = r.token; store.set(TOKEN, token); kept.drop(); setUser(r.user); return { user: currentUser }; }
function signedOut() { token = null; store.set(TOKEN, null); cache.clear(); kept.drop(); setUser(null); }

export const auth = { get currentUser() { return currentUser; } };
export function onAuthStateChanged(_auth, cb) {
  authListeners.add(cb);
  if (resolved) queueMicrotask(() => authListeners.has(cb) && cb(currentUser));
  return () => authListeners.delete(cb);
}
export const signUp = async (email, password, name) => signedIn(await call('/api/auth/signup', { email, password, name }));
export const signInWithEmailAndPassword = async (_auth, email, password) => signedIn(await call('/api/auth/login', { email, password }));
export const createUserWithEmailAndPassword = async (_auth, email, password) => signUp(email, password, '');
export async function signOut() { await call('/api/auth/logout', {}).catch(() => {}); signedOut(); }
export async function updateProfile(user, { displayName }) {
  const r = await call('/api/auth/profile', { displayName });
  if (currentUser) currentUser.displayName = r.user.displayName;
  if (user && user !== currentUser) user.displayName = r.user.displayName;
  store.set(USER, JSON.stringify({ uid: r.user.uid, email: r.user.email, displayName: r.user.displayName }));
}
export const EmailAuthProvider = { credential: (email, password) => ({ email, password }) };
export async function reauthenticateWithCredential(_user, cred) {
  try { await call('/api/auth/verify', { password: cred.password }); }
  catch (e) { if (e.status === 403) e.code = 'auth/wrong-password'; throw e; }
}
// Deleting needs the password; the server cancels billing and erases files, data and the sign-in.
export async function deleteAccount(password) { await call('/api/account', { password }, 'DELETE'); signedOut(); }
// A new reset email can be asked for once a minute. The time is kept so a refresh doesn't restart or skip the wait.
const SENT = 'fabliau_reset_sent';
export const resetWait = () => Math.max(0, Math.min(60, Math.ceil((Number(store.get(SENT)) + 60000 - Date.now()) / 1000) || 0));
// Shows "Wait 60s" on a button and counts down, then gives the button its own label back.
export function resetCountdown(button) {
  button.dataset.label ||= button.textContent;
  clearInterval(button.timer);
  const tick = () => {
    const left = resetWait();
    button.disabled = left > 0;
    button.textContent = left ? `Wait ${left}s` : button.dataset.label;
    if (!left) clearInterval(button.timer);
  };
  button.timer = setInterval(tick, 250);
  tick();
}
export async function requestPasswordReset(email, theme) {
  // Light gets the light email; dark and everything else get the dark one. The caller says what is on screen;
  // without that, the saved choice is used.
  const r = await call('/api/auth/reset', { email, theme: (theme || store.get('folio_theme')) === 'light' ? 'light' : 'dark' });
  store.set(SENT, String(Date.now()));
  return r;
}
export const confirmPasswordReset = (email, code, password) => call('/api/auth/reset/confirm', { email, code, password });
export const secureAccount = secureToken => call('/api/auth/reset/secure', { token: secureToken });
export const runImportStep = () => call('/api/import', {});
export const api = call;

// ── Data ──
// Paths are the same as before (users/{uid}/...). Only the signed-in user's own tree can be reached.
export const db = {};
const cache = new Map();
function rel(path) {
  const parts = String(path || '').split('/').filter(Boolean);
  if (parts[0] !== 'users' || !currentUser || parts[1] !== currentUser.uid || parts.length < 3) return null;
  return parts.slice(2).join('/');
}
function own(path) {
  const r = rel(path);
  if (r === null) throw new ApiError(403, { error: 'forbidden', message: 'Permission denied.' });
  return r;
}
export function ref(_db, path = '') {
  const clean = String(path).split('/').filter(Boolean).join('/');
  return { path: clean, key: clean ? clean.split('/').pop() : null, toString: () => clean };
}
const snapshot = (r, v) => ({ key: r.key, val: () => (v === undefined ? null : v), exists: () => v !== null && v !== undefined });

export async function get(r) {
  const v = (await call('/api/db', { op: 'get', path: own(r.path) })).value;
  return snapshot(r, v);
}
export async function set(r, value) {
  await call('/api/db', { op: 'set', path: own(r.path), value: value === undefined ? null : value });
  changed(r.path);
}
export async function remove(r) { await set(r, null); }
export async function update(r, values) {
  // A root update names full paths; anything outside the user's own tree (old Firebase-only records) is skipped.
  const mine = {};
  for (const [k, v] of Object.entries(values || {})) {
    const full = r.path ? r.path + '/' + k : k;
    if (rel(full) !== null) mine[rel(full)] = v;
  }
  if (!Object.keys(mine).length) return;
  await call('/api/db', { op: 'update', path: '', value: mine });
  for (const k of Object.keys(mine)) changed(`users/${currentUser.uid}/${k}`);
}
// Firebase-style push keys: time-ordered, so new items sort last.
const PUSH = '-0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ_abcdefghijklmnopqrstuvwxyz';
let lastPush = 0, lastRand = [];
function pushId() {
  let now = Date.now(), t = '';
  const same = now === lastPush; lastPush = now;
  for (let i = 0; i < 8; i++) { t = PUSH.charAt(now % 64) + t; now = Math.floor(now / 64); }
  if (!same) lastRand = Array.from({ length: 12 }, () => Math.floor(Math.random() * 64));
  else { let i = 11; while (i >= 0 && lastRand[i] === 63) lastRand[i--] = 0; if (i >= 0) lastRand[i]++; }
  return t + lastRand.map(n => PUSH.charAt(n)).join('');
}
export function push(r, value) {
  const child = ref(null, `${r.path}/${pushId()}`);
  const p = value === undefined ? Promise.resolve(child) : set(child, value).then(() => child);
  return Object.assign(p, child);
}

// ── Kept between pages ──
// Every page of the app is its own document, so lists are remembered for this browser tab only.
const KEPT = 'fabliau_kept:';
const kept = {
  get(path) { try { return sessionStorage.getItem(KEPT + path); } catch { return null; } },
  set(path, json) { try { sessionStorage.setItem(KEPT + path, json); } catch {} }, // too big: just load it again
  drop(path = '') {
    try {
      for (const k of Object.keys(sessionStorage)) if (k.startsWith(KEPT) && overlaps(k.slice(KEPT.length), path)) sessionStorage.removeItem(k);
    } catch {}
  },
};

// ── Live updates ──
// Listeners refresh after this tab writes to an overlapping path, when another tab says it wrote,
// and when the window comes back into focus.
const listeners = new Set();
const overlaps = (a, b) => a === b || a.startsWith(b + '/') || b.startsWith(a + '/') || !a || !b;
const channel = 'BroadcastChannel' in self ? new BroadcastChannel('fabliau-data') : null;
async function refresh(l) {
  const turn = l.turn = (l.turn || 0) + 1;
  try {
    const snap = await get(l.ref);
    if (turn !== l.turn) return; // a newer read has started; this answer may be out of date
    const json = JSON.stringify(snap.val());
    if (json === l.last) return;
    l.last = json;
    kept.set(l.ref.path, json);
    l.cb(snap);
  } catch (e) { l.err?.(e); }
}
function changed(path, fromOtherTab = false) {
  kept.drop(path);
  for (const l of listeners) if (overlaps(l.ref.path, path)) refresh(l);
  if (!fromOtherTab) channel?.postMessage(path);
}
channel?.addEventListener('message', e => changed(e.data, true));
let lastFocus = Date.now();
addEventListener('focus', () => { if (Date.now() - lastFocus > 30000) { lastFocus = Date.now(); for (const l of listeners) refresh(l); } });
export function onValue(r, cb, err) {
  const l = { ref: r, cb, err, last: undefined };
  listeners.add(l);
  // Show what this tab had a moment ago on the page before, then check it with the server.
  const before = kept.get(r.path);
  if (before !== null) { l.last = before; queueMicrotask(() => listeners.has(l) && cb(snapshot(r, JSON.parse(before)))); }
  refresh(l);
  return () => listeners.delete(l);
}
export const refreshAll = () => { for (const l of listeners) { l.last = undefined; refresh(l); } };

// ── Start ──
// A returning user is let straight in with the saved sign-in while the server is asked to confirm it,
// so moving between pages doesn't wait. Offline, that saved user also opens the offline library.
(async () => {
  if (!token) return setUser(null);
  let saved = null;
  try { saved = JSON.parse(store.get(USER)); } catch {}
  if (saved) setUser(saved);
  try { setUser((await call('/api/auth/me')).user); }
  catch (e) {
    if (e.status === 401) signedOut();
    else if (!saved) setUser(null);
  }
})();
