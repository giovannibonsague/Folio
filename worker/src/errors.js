/* © 2026 Fabliau. All rights reserved. Copying, modifying or redistributing this code or design without written permission is not allowed. */
// Receives uncaught browser errors from js/errors.js. Unauthenticated on purpose: most crashes happen
// before sign-in finishes, or on a page (login, pricing, welcome) with no session at all.
import { ApiError } from './util.js';

const PER_MINUTE = 20; // per IP; generous — just stops a broken client in a retry loop, or abuse, from flooding the table

async function ipHit(db, ip, now) {
  // "u:" prefix so cleanup.js's rate_windows sweep treats this bucket as minute-windowed, like the others it already knows.
  const bucket = `u:errlog:${ip}:${Math.floor(now / 60000)}`;
  const row = await db.prepare(
    'INSERT INTO rate_windows (bucket, hits) VALUES (?, 1) ON CONFLICT(bucket) DO UPDATE SET hits = hits + 1 RETURNING hits'
  ).bind(bucket).first();
  return row.hits;
}

export async function logClientError(db, request, body) {
  const message = String(body?.message ?? '').trim().slice(0, 500);
  if (!message) throw new ApiError(400, 'invalid_request', 'Missing message.');
  const ip = request.headers.get('cf-connecting-ip') || 'unknown';
  if (await ipHit(db, ip, Date.now()) > PER_MINUTE) return { ok: true }; // drop quietly rather than error the page further
  const stack = body?.stack ? String(body.stack).slice(0, 2000) : null;
  const url = body?.url ? String(body.url).slice(0, 300) : null;
  const userAgent = (request.headers.get('user-agent') || '').slice(0, 300);
  await db.prepare('INSERT INTO client_errors (id, created_at, message, stack, url, user_agent) VALUES (?, ?, ?, ?, ?, ?)')
    .bind(crypto.randomUUID(), Date.now(), message, stack, url, userAgent).run();
  return { ok: true };
}
