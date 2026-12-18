/* © 2026 Fabliau. All rights reserved. Copying, modifying or redistributing this code or design without written permission is not allowed. */
import { ApiError } from './util.js';

const MB = 1024 * 1024;
export const STORAGE_BYTES = { free: 40 * MB, pro: 1024 * MB, ultra: 5120 * MB };
export const MAX_FILE = 100 * MB;
// All users together. R2 is free up to 10 GB, so this stops short of it.
const totalCap = env => Number(env.TOTAL_STORAGE_BYTES) || 8e9;
const ID = /^[\w-]{1,64}$/;

const bucket = env => {
  if (!env.FILES) throw new ApiError(501, 'files_unavailable', 'File storage is not set up on this server.');
  return env.FILES;
};
const keyFor = (userId, id) => `${userId}/${id}`;
const used = async (db, userId) => (await db.prepare('SELECT COALESCE(SUM(bytes), 0) AS n FROM objects WHERE user_id = ?').bind(userId).first()).n;

export async function listFiles(env, account) {
  bucket(env);
  const rows = (await env.DB.prepare('SELECT id, bytes FROM objects WHERE user_id = ?').bind(account.userId).all()).results;
  const notes = (await env.DB.prepare("SELECT COALESCE(SUM(length(value)), 0) AS n FROM data WHERE user_id = ? AND substr(path, 1, 7) != 'chunks/'").bind(account.userId).first()).n;
  const mine = rows.reduce((s, r) => s + r.bytes, 0) + notes, limit = STORAGE_BYTES[account.tier];
  const all = (await env.DB.prepare('SELECT COALESCE(SUM(bytes), 0) AS n FROM objects').first()).n;
  return { files: rows, used: mine, limit, room: Math.max(0, Math.min(limit - mine, totalCap(env) - all)) };
}

export async function putFile(env, account, id, request) {
  const files = bucket(env);
  if (!ID.test(id)) throw new ApiError(400, 'invalid_request', 'Invalid file id.');
  const declared = Number(request.headers.get('content-length'));
  if (!Number.isFinite(declared) || declared <= 0) throw new ApiError(411, 'length_required', 'Missing file size.');
  if (declared > MAX_FILE) throw new ApiError(413, 'too_large', `Files can be up to ${MAX_FILE / MB} MB.`);
  if (!request.body) throw new ApiError(400, 'invalid_request', 'Missing file.');
  const limit = STORAGE_BYTES[account.tier], userId = account.userId, now = Date.now();
  // Replacing a file: what was there stays in R2 if the new upload fails, so its record must survive too.
  const prev = await env.DB.prepare('SELECT bytes, created_at FROM objects WHERE user_id = ? AND id = ?').bind(userId, id).first();
  // One statement both checks the allowances and claims the space, so parallel uploads can't overshoot it.
  const claim = await env.DB.prepare(
    `INSERT INTO objects (user_id, id, bytes, created_at)
     SELECT ?1, ?2, ?3, ?4 WHERE (SELECT COALESCE(SUM(bytes), 0) FROM objects WHERE user_id = ?1 AND id != ?2)
       + (SELECT COALESCE(SUM(length(value)), 0) FROM data WHERE user_id = ?1 AND substr(path, 1, 7) != 'chunks/') + ?3 <= ?5
       AND (SELECT COALESCE(SUM(bytes), 0) FROM objects WHERE NOT (user_id = ?1 AND id = ?2)) + ?3 <= ?6
     ON CONFLICT(user_id, id) DO UPDATE SET bytes = excluded.bytes, created_at = excluded.created_at`
  ).bind(userId, id, declared, now, limit, totalCap(env)).run();
  if (!claim.meta.changes) {
    const others = (await env.DB.prepare('SELECT COALESCE(SUM(bytes), 0) AS n FROM objects WHERE user_id = ? AND id != ?').bind(userId, id).first()).n;
    if (others + declared <= limit) throw new ApiError(507, 'server_full', 'Uploads are paused because Fabliau storage is full.');
    throw new ApiError(413, 'storage_full', 'Not enough storage left on your plan.', { limit, used: await used(env.DB, userId) });
  }
  try {
    // Streamed straight through, so a large file never sits in the Worker's memory.
    await files.put(keyFor(userId, id), request.body, { httpMetadata: { contentType: 'application/octet-stream' } });
  } catch (e) {
    await (prev
      ? env.DB.prepare('UPDATE objects SET bytes = ?, created_at = ? WHERE user_id = ? AND id = ?').bind(prev.bytes, prev.created_at, userId, id)
      : env.DB.prepare('DELETE FROM objects WHERE user_id = ? AND id = ?').bind(userId, id)).run();
    throw e;
  }
  return { id, bytes: declared };
}

// Returns a Response; supports a single byte range so big PDFs can be read in parts later.
export async function getFile(env, userId, id, rangeHeader) {
  const files = bucket(env);
  if (!ID.test(id)) throw new ApiError(404, 'not_found', 'Not found.');
  const row = await env.DB.prepare('SELECT bytes FROM objects WHERE user_id = ? AND id = ?').bind(userId, id).first();
  if (!row) throw new ApiError(404, 'not_found', 'Not found.');
  const base = { 'content-type': 'application/octet-stream', 'accept-ranges': 'bytes', 'cache-control': 'private, no-store', 'x-content-type-options': 'nosniff' };
  const m = /^bytes=(\d*)-(\d*)$/.exec(rangeHeader || '');
  let start = 0, end = row.bytes - 1, partial = false;
  if (m && (m[1] || m[2])) {
    if (m[1] === '') { start = Math.max(0, row.bytes - Number(m[2])); }
    else { start = Number(m[1]); if (m[2]) end = Math.min(end, Number(m[2])); }
    if (start > end || start >= row.bytes) return new Response(null, { status: 416, headers: { ...base, 'content-range': `bytes */${row.bytes}` } });
    partial = true;
  }
  const obj = await files.get(keyFor(userId, id), partial ? { range: { offset: start, length: end - start + 1 } } : undefined);
  if (!obj) throw new ApiError(404, 'not_found', 'Not found.');
  const headers = { ...base, 'content-length': String(end - start + 1) };
  if (partial) headers['content-range'] = `bytes ${start}-${end}/${row.bytes}`;
  return new Response(obj.body, { status: partial ? 206 : 200, headers });
}

export async function deleteFile(env, userId, id) {
  const files = bucket(env);
  if (!ID.test(id)) throw new ApiError(400, 'invalid_request', 'Invalid file id.');
  await files.delete(keyFor(userId, id));
  await env.DB.prepare('DELETE FROM objects WHERE user_id = ? AND id = ?').bind(userId, id).run();
  return { ok: true };
}

// Used when an account is deleted: everything under the user's prefix goes.
export async function purgeFiles(env, userId) {
  if (env.FILES) {
    let cursor;
    do {
      const page = await env.FILES.list({ prefix: userId + '/', cursor, limit: 500 });
      if (page.objects.length) await env.FILES.delete(page.objects.map(o => o.key));
      cursor = page.truncated ? page.cursor : undefined;
    } while (cursor);
  }
  await env.DB.prepare('DELETE FROM objects WHERE user_id = ?').bind(userId).run();
}
