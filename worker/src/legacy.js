/* © 2026 Fabliau. All rights reserved. Copying, modifying or redistributing this code or design without written permission is not allowed. */
// Moving accounts off Firebase. Nothing here needs a Firebase admin key: an old account is checked with
// the user's own email and password (the public Web API key), and its data is read with the user's own
// sign-in, exactly as the app used to. Each account's data is copied once, in small steps the app drives.
import { ApiError } from './util.js';
import { LEGACY_NODES as NODES, importNode } from './data.js';

const IDT = 'https://identitytoolkit.googleapis.com/v1/accounts';
const OTHER_NODES = NODES.filter(n => n !== 'files' && n !== 'chunks'); // old pieces go straight to R2
const CHUNK = 720000;             // base64 characters per old piece (540,000 bytes)
const PIECES_PER_PART = 10;       // 5.4 MB per R2 part: R2 needs at least 5 MiB, all the same size but the last
const MAX_INLINE = 30 * 1024 * 1024;

const enabled = env => !!(env.FIREBASE_API_KEY && env.FIREBASE_DB_URL);
async function post(url, body, fetcher) {
  const res = await fetcher(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  return { ok: res.ok, body: await res.json().catch(() => ({})) };
}

// Returns { localId, email, displayName, refreshToken } when the email and password match a Firebase account.
export async function firebaseSignIn(env, email, password, fetcher) {
  if (!enabled(env)) return null;
  const r = await post(`${IDT}:signInWithPassword?key=${env.FIREBASE_API_KEY}`, { email, password, returnSecureToken: true }, fetcher);
  return r.ok && r.body.localId ? r.body : null;
}
// Whether an email belongs to a Firebase account. Firebase hides this on sign-in, so a throwaway sign-up is
// tried: it fails with EMAIL_EXISTS for a taken email, and is deleted straight away otherwise.
export async function firebaseEmailTaken(env, email, fetcher) {
  if (!enabled(env)) return false;
  const password = crypto.randomUUID() + crypto.randomUUID();
  const r = await post(`${IDT}:signUp?key=${env.FIREBASE_API_KEY}`, { email, password, returnSecureToken: true }, fetcher);
  if (r.ok && r.body.idToken) { await post(`${IDT}:delete?key=${env.FIREBASE_API_KEY}`, { idToken: r.body.idToken }, fetcher); return false; }
  return r.body?.error?.message === 'EMAIL_EXISTS';
}
export async function firebaseSendReset(env, email, fetcher) {
  if (!enabled(env)) return;
  await post(`${IDT}:sendOobCode?key=${env.FIREBASE_API_KEY}`, { requestType: 'PASSWORD_RESET', email }, fetcher);
}

// Best effort when an account is deleted: removes the user's library from the old Firebase database, using their own
// sign-in. Only Folio's own nodes go (not 'profile', which another app on that project may use), and the Firebase
// sign-in itself stays, since it may serve that other app. The deleted_accounts record is what keeps the account gone.
export async function firebaseErase(env, userId, email, password, fetcher) {
  if (!enabled(env)) return;
  try {
    const r = await post(`${IDT}:signInWithPassword?key=${env.FIREBASE_API_KEY}`, { email, password, returnSecureToken: true }, fetcher);
    if (!r.ok || r.body.localId !== userId) return;
    const auth = encodeURIComponent(r.body.idToken);
    for (const node of NODES.filter(n => n !== 'profile')) {
      const res = await fetcher(`${env.FIREBASE_DB_URL}/users/${userId}/${node}.json?auth=${auth}`, { method: 'DELETE' });
      if (!res.ok) console.error('Firebase erase failed', node, res.status);
    }
  } catch (e) { console.error('Firebase erase failed', e); }
}

export async function startImport(db, userId, refreshToken, now) {
  if (!refreshToken) return;
  await db.prepare(`INSERT INTO imports (user_id, refresh_token, stage, queue, updated_at) VALUES (?, ?, 'nodes', ?, ?)
    ON CONFLICT(user_id) DO NOTHING`).bind(userId, refreshToken, JSON.stringify(OTHER_NODES), now).run();
}
export async function importPending(db, userId) {
  const row = await db.prepare("SELECT stage FROM imports WHERE user_id = ? AND stage != 'done'").bind(userId).first();
  return !!row;
}

async function idToken(env, row, fetcher) {
  const res = await fetcher(`https://securetoken.googleapis.com/v1/token?key=${env.FIREBASE_API_KEY}`, {
    method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'refresh_token', refresh_token: row.refresh_token }).toString(),
  });
  if (!res.ok) throw new ApiError(502, 'import_failed', 'Your old library could not be reached. Sign out and in again to retry.');
  return (await res.json()).id_token;
}
async function readFirebase(env, path, token, fetcher, shallow) {
  const url = `${env.FIREBASE_DB_URL}/${path}.json?auth=${encodeURIComponent(token)}${shallow ? '&shallow=true' : ''}`;
  const res = await fetcher(url);
  if (!res.ok) throw new Error(`Firebase read failed (${res.status}) at ${path}`);
  return res.json();
}
function fromBase64(s) {
  const bin = atob(s);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}
const stripPrefix = raw => raw.startsWith('data:') ? raw.slice(raw.indexOf(',') + 1) : raw;
const cleanMeta = (meta, size) => {
  const { data, chunks, chunkCount, mimePrefix, ...rest } = meta;
  return { ...rest, store: 'r2', size };
};
async function saveObject(env, userId, id, bytes, now) {
  await env.DB.prepare('INSERT INTO objects (user_id, id, bytes, created_at) VALUES (?, ?, ?, ?) ON CONFLICT(user_id, id) DO UPDATE SET bytes = excluded.bytes')
    .bind(userId, id, bytes, now).run();
}

// Copies one more piece of the account. Returns { done, left } so the app knows whether to call again.
export async function importStep(env, userId, fetcher, now = Date.now()) {
  const db = env.DB;
  let row = await db.prepare('SELECT * FROM imports WHERE user_id = ?').bind(userId).first();
  if (!row || row.stage === 'done') return { done: true, left: 0 };
  if (!env.FILES) throw new ApiError(501, 'files_unavailable', 'File storage is not set up on this server.');
  const claimed = await db.prepare('UPDATE imports SET lock_until = ? WHERE user_id = ? AND lock_until < ?').bind(now + 120000, userId, now).run();
  if (!claimed.meta.changes) return { done: false, busy: true, left: JSON.parse(row.queue).length };

  let queue = JSON.parse(row.queue), current = row.current ? JSON.parse(row.current) : null;
  const notes = JSON.parse(row.skipped || '{}'), skipped = notes.skipped || [], fails = notes.fails || {};
  let stage = row.stage;
  try {
    const token = await idToken(env, row, fetcher);
    const base = `users/${userId}`;
    if (stage === 'nodes') {
      const node = queue.shift();
      if (node) {
        const value = await readFirebase(env, `${base}/${node}`, token, fetcher);
        if (value !== null) skipped.push(...await importNode(db, userId, node, value));
      }
      if (!queue.length) { stage = 'files'; queue = Object.keys((await readFirebase(env, `${base}/files`, token, fetcher, true)) || {}); }
    } else if (queue.length) {
      const id = queue[0];
      try {
        if (current) {
          current = await copyPart(env, userId, token, current, fetcher);
          if (current.finished) {
            await importNode(db, userId, 'files', { [current.id]: cleanMeta(current.meta, current.bytes) });
            await saveObject(env, userId, current.id, current.bytes, now);
            queue.shift(); current = null;
          }
        } else {
          const meta = await readFirebase(env, `${base}/files/${id}`, token, fetcher);
          const r = await copyFile(env, userId, token, id, meta, fetcher, now);
          if (r === 'multipart') current = { id, meta: cleanMeta(meta, 0), uploadId: null, next: 0, parts: [], bytes: 0, count: meta.chunkCount };
          else { if (r === 'skipped') skipped.push(`files/${id}`); queue.shift(); }
        }
      } catch (e) {
        // A file that keeps failing is left behind (it stays in Firebase) so the rest can move.
        console.error('Import of a file failed', userId, id, e);
        fails[id] = (fails[id] || 0) + 1;
        if (fails[id] >= 3) {
          if (current?.uploadId) await env.FILES.resumeMultipartUpload(`${userId}/${id}`, current.uploadId).abort().catch(() => {});
          skipped.push(`files/${id}`); queue.shift(); current = null;
        }
      }
    }
    if (stage === 'files' && !queue.length && !current) stage = 'done';
  } catch (e) {
    await db.prepare('UPDATE imports SET lock_until = 0 WHERE user_id = ?').bind(userId).run();
    throw e;
  }
  await db.prepare('UPDATE imports SET stage = ?, queue = ?, current = ?, skipped = ?, refresh_token = ?, lock_until = 0, updated_at = ? WHERE user_id = ?')
    .bind(stage, JSON.stringify(queue), current && JSON.stringify(current), JSON.stringify({ skipped, fails }), stage === 'done' ? null : row.refresh_token, now, userId).run();
  if (stage === 'done' && skipped.length) console.warn('Import skipped', userId, skipped);
  return { done: stage === 'done', left: queue.length, ...(stage === 'done' ? { skipped: skipped.length } : {}) };
}

// One file's record and contents. Returns 'done', 'skipped' or 'multipart' (a big file copied over several steps).
async function copyFile(env, userId, token, id, meta, fetcher, now) {
  if (!meta || typeof meta !== 'object') return 'skipped';
  const key = `${userId}/${id}`;
  // Already moved to R2 by the old site: only the record needs copying.
  if (meta.store === 'r2') {
    const head = await env.FILES.head(key);
    if (!head) return 'skipped';
    await saveObject(env, userId, id, head.size, now);
    await importNode(env.DB, userId, 'files', { [id]: cleanMeta(meta, head.size) });
    return 'done';
  }
  let raw = meta.data || '';
  if (!raw && meta.chunks) { const c = meta.chunks; raw = Array.isArray(c) ? c.join('') : Object.keys(c).sort((a, b) => a - b).map(k => c[k]).join(''); }
  if (!raw && meta.chunkCount > PIECES_PER_PART) return 'multipart';
  if (!raw && meta.chunkCount) {
    const pieces = await readFirebase(env, `users/${userId}/chunks/${id}`, token, fetcher);
    raw = pieces ? Object.keys(pieces).sort((a, b) => a - b).map(k => pieces[k]).join('') : '';
  }
  raw = stripPrefix(raw);
  if (raw.length < 100 || raw.length > MAX_INLINE * 4 / 3) return 'skipped';
  const bytes = fromBase64(raw);
  await env.FILES.put(key, bytes, { httpMetadata: { contentType: 'application/octet-stream' } });
  await saveObject(env, userId, id, bytes.length, now);
  await importNode(env.DB, userId, 'files', { [id]: cleanMeta(meta, bytes.length) });
  return 'done';
}

async function copyPart(env, userId, token, cur, fetcher) {
  const key = `${userId}/${cur.id}`;
  const upload = cur.uploadId ? env.FILES.resumeMultipartUpload(key, cur.uploadId) : await env.FILES.createMultipartUpload(key, { httpMetadata: { contentType: 'application/octet-stream' } });
  const end = Math.min(cur.next + PIECES_PER_PART, cur.count);
  let raw = '';
  for (let i = cur.next; i < end; i++) {
    const piece = await readFirebase(env, `users/${userId}/chunks/${cur.id}/${i}`, token, fetcher);
    if (typeof piece !== 'string') throw new Error(`Missing piece ${i} of ${cur.id}`);
    raw += i === 0 ? stripPrefix(piece) : piece;
  }
  const bytes = fromBase64(raw);
  const part = await upload.uploadPart(cur.parts.length + 1, bytes);
  const next = { ...cur, uploadId: upload.uploadId, next: end, parts: [...cur.parts, { partNumber: part.partNumber, etag: part.etag }], bytes: cur.bytes + bytes.length };
  if (end >= cur.count) { await upload.complete(next.parts); next.finished = true; }
  return next;
}
