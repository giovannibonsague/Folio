/* © 2026 Fabliau. All rights reserved. Copying, modifying or redistributing this code or design without written permission is not allowed. */
// Each user's data tree (replaces the Firebase Realtime Database under users/{uid}).
// The tree is kept in D1 as one row per small subtree, so reading a list doesn't load every document's notes,
// and writing one note rewrites only its own row. Paths and values behave like the Realtime Database:
// null removes, empty objects vanish, and reading a parent assembles its children.
import { ApiError } from './util.js';
import { STORAGE_BYTES } from './files.js';

// The nodes Fabliau uses. Anything else is refused.
// The nodes the old Firebase database had; the import and the Firebase clean-up only touch these.
export const LEGACY_NODES = ['files', 'chunks', 'folders', 'notes', 'annotations', 'drawings', 'bookmarks', 'history', 'aiChats', 'cardChats', 'profile', 'progress', 'srs'];
// Documents the user writes in Fabliau (one row each: documents/<id>) are new here and were never in Firebase.
export const NODES = [...LEGACY_NODES, 'documents'];
// How many path parts make one row; e.g. "notes/<id>" or "drawings/<file>/<page>".
const DEPTH = { chunks: 3, drawings: 3, annotations: 3 };
export const MAX_ROW = 1_900_000; // D1 keeps values up to 2 MB
const BAD_KEY = /[.#$[\]/\x00-\x1f\x7f]/;

const rowDepth = node => DEPTH[node] || 2;
const isObj = v => v !== null && typeof v === 'object';

export function parsePath(path) {
  const parts = String(path ?? '').split('/').filter(Boolean);
  if (!parts.length || !NODES.includes(parts[0]) || parts.length > 32 || parts.some(p => p.length > 200 || BAD_KEY.test(p)))
    throw new ApiError(400, 'invalid_path', 'Invalid data path.');
  return parts;
}

// Removes nulls and empty objects, like Firebase does.
function prune(v) {
  if (!isObj(v)) return v === undefined ? null : v;
  const out = Array.isArray(v) ? [] : {};
  let any = false;
  for (const [k, x] of Object.entries(v)) {
    if (!Array.isArray(v) && BAD_KEY.test(k)) throw new ApiError(400, 'invalid_key', 'Invalid key in data.');
    const p = prune(x);
    if (p !== null) { out[k] = p; any = true; } else if (Array.isArray(v)) out[k] = null;
  }
  return any ? out : null;
}
function getDeep(tree, parts) {
  let v = tree;
  for (const p of parts) { if (!isObj(v) || !(p in v)) return null; v = v[p]; }
  return v ?? null;
}
function setDeep(base, parts, value) {
  if (!parts.length) return value;
  const root = isObj(base) ? structuredClone(base) : {};
  let v = root;
  for (let i = 0; i < parts.length - 1; i++) { if (!isObj(v[parts[i]])) v[parts[i]] = {}; v = v[parts[i]]; }
  v[parts.at(-1)] = value;
  return root;
}
// Splits a value written at `parts` into rows.
function flatten(parts, value, out = new Map()) {
  if (value === null) return out;
  if (parts.length >= rowDepth(parts[0]) || !isObj(value)) out.set(parts.join('/'), value);
  else for (const [k, v] of Object.entries(value)) flatten([...parts, k], v, out);
  return out;
}

// Rows at `parts`, under it, and leaf rows above it.
async function rowsAt(db, userId, parts) {
  const path = parts.join('/'), prefix = path + '/';
  const above = parts.slice(1).map((_, i) => parts.slice(0, i + 1).join('/'));
  const res = await db.prepare(`SELECT path, value FROM data WHERE user_id = ? AND (path = ? OR substr(path, 1, ?) = ?${above.map(() => ' OR path = ?').join('')})`)
    .bind(userId, path, prefix.length, prefix, ...above).all();
  return res.results;
}
function assemble(rows, parts) {
  let tree = {};
  for (const r of rows.sort((a, b) => a.path.length - b.path.length)) tree = setDeep(tree, r.path.split('/'), JSON.parse(r.value));
  return getDeep(tree, parts);
}

export async function getData(db, userId, path) {
  const parts = parsePath(path);
  return { value: assemble(await rowsAt(db, userId, parts), parts) };
}

// Works out the row changes for writing `value` at `parts`.
function plan(rows, parts, value) {
  const D = rowDepth(parts[0]), path = parts.join('/');
  const old = new Map(rows.map(r => [r.path, r.value]));
  const remove = new Set(), put = new Map();
  for (const p of old.keys()) if (p.length < path.length && p.split('/').length < D) remove.add(p); // a plain value above is replaced
  if (parts.length >= D) {
    const key = parts.slice(0, D).join('/');
    const current = old.has(key) ? JSON.parse(old.get(key)) : null;
    const next = prune(setDeep(current, parts.slice(D), value));
    if (next === null) remove.add(key); else put.set(key, next);
  } else {
    for (const p of old.keys()) if (p === path || p.startsWith(path + '/')) remove.add(p);
    for (const [p, v] of flatten(parts, prune(value))) { remove.delete(p); put.set(p, v); }
  }
  const json = new Map([...put].map(([p, v]) => [p, JSON.stringify(v)]));
  let delta = 0;
  for (const p of remove) delta -= old.get(p)?.length || 0;
  for (const [p, s] of json) delta += s.length - (old.get(p)?.length || 0);
  return { remove, json, delta };
}

export async function usedBytes(db, userId) {
  const row = await db.prepare(`SELECT
      (SELECT COALESCE(SUM(length(value)), 0) FROM data WHERE user_id = ?1 AND substr(path, 1, 7) != 'chunks/') +
      (SELECT COALESCE(SUM(bytes), 0) FROM objects WHERE user_id = ?1) AS n`).bind(userId).first();
  return row.n;
}

// Writes one value. `trusted` writes (the server's own import) skip the plan's storage limit.
export async function setData(db, account, path, value, { trusted = false } = {}) {
  const parts = parsePath(path), userId = account.userId;
  if (!trusted) {
    // Documents live in R2 now; old pieces can only be removed.
    if (parts[0] === 'chunks' && value !== null) throw new ApiError(400, 'read_only', 'Documents are stored as files now.');
    if (parts[0] === 'files' && (parts[2] === 'data' || parts[2] === 'chunks') && value !== null) throw new ApiError(400, 'read_only', 'Documents are stored as files now.');
  }
  const { remove, json, delta } = plan(await rowsAt(db, userId, parts), parts, value);
  for (const s of json.values()) if (s.length > MAX_ROW) throw new ApiError(413, 'too_large', 'That item is too large to save.');
  if (!trusted && delta > 0 && parts[0] !== 'chunks') {
    const limit = STORAGE_BYTES[account.tier];
    if ((await usedBytes(db, userId)) + delta > limit) throw new ApiError(413, 'storage_full', 'Not enough storage left on your plan.', { limit });
  }
  const stmts = [
    ...[...remove].map(p => db.prepare('DELETE FROM data WHERE user_id = ? AND path = ?').bind(userId, p)),
    ...[...json].map(([p, s]) => db.prepare('INSERT INTO data (user_id, path, value) VALUES (?, ?, ?) ON CONFLICT(user_id, path) DO UPDATE SET value = excluded.value').bind(userId, p, s)),
  ];
  if (stmts.length) await db.batch(stmts);
  return { ok: true };
}

// Like Firebase update(): each key is a path below `path`, written in turn.
export async function updateData(db, account, path, values) {
  if (!isObj(values) || Array.isArray(values)) throw new ApiError(400, 'invalid_request', 'Invalid update.');
  const base = path ? parsePath(path).join('/') + '/' : '';
  const entries = Object.entries(values);
  if (entries.length > 100) throw new ApiError(400, 'invalid_request', 'Too many changes at once.');
  for (const [k, v] of entries) await setData(db, account, base + k, v);
  return { ok: true };
}

// Server-side bulk load used by the Firebase import: keeps anything the user already wrote here.
export async function importNode(db, userId, node, value) {
  const skipped = [], stmts = [];
  for (const [p, v] of flatten([node], prune(value))) {
    const s = JSON.stringify(v);
    if (s.length > MAX_ROW) { skipped.push(p); continue; }
    stmts.push(db.prepare('INSERT OR IGNORE INTO data (user_id, path, value) VALUES (?, ?, ?)').bind(userId, p, s));
  }
  for (let i = 0; i < stmts.length; i += 50) await db.batch(stmts.slice(i, i + 50));
  return skipped;
}

export async function handleData(db, account, body) {
  const { op, path, value } = body || {};
  if (op === 'get') return getData(db, account.userId, path);
  if (op === 'set') return setData(db, account, path, value ?? null);
  if (op === 'remove') return setData(db, account, path, null);
  if (op === 'update') return updateData(db, account, path, value);
  throw new ApiError(400, 'invalid_request', 'Unknown data operation.');
}
