/* © 2026 Fabliau. All rights reserved. Copying, modifying or redistributing this code or design without written permission is not allowed. */
// Rows that nothing else ever deletes: sessions and reset codes outlive their own expiry, the AI result
// cache grows forever, logged client errors pile up, and every rate-limit window (one row per bucket)
// stays after its window has closed. Run on a schedule (see wrangler.toml [triggers]), not on any request path.
const DAY = 86400000;
const CACHE_MAX_AGE = 30 * DAY;
const ERROR_MAX_AGE = 60 * DAY;
const RATE_MAX_AGE = 7 * DAY;
const BATCH = 1000;

// rate_windows has no timestamp column: the window is encoded in the bucket name itself
// ("g:<day>", "u:<userId>:<minute>", "login:e:<email>:<hour>", etc.), so each bucket is decoded here.
function rateBucketStale(bucket, now) {
  const parts = bucket.split(':');
  const last = Number(parts[parts.length - 1]);
  if (!Number.isFinite(last)) return true; // malformed: safe to drop
  if (parts[0] === 'g') return now - last * DAY > RATE_MAX_AGE;
  if (parts[0] === 'u') return now - last * 60000 > RATE_MAX_AGE;
  return now - last * 3600000 > RATE_MAX_AGE; // login / signup / reset buckets end in an hour index
}

export async function cleanup(db, now = Date.now()) {
  const removed = {
    sessions: (await db.prepare('DELETE FROM sessions WHERE expires_at <= ?').bind(now).run()).meta.changes,
    reset_codes: (await db.prepare('DELETE FROM reset_codes WHERE expires_at <= ?').bind(now).run()).meta.changes,
    ai_cache: (await db.prepare('DELETE FROM ai_cache WHERE created_at <= ?').bind(now - CACHE_MAX_AGE).run()).meta.changes,
    client_errors: (await db.prepare('DELETE FROM client_errors WHERE created_at <= ?').bind(now - ERROR_MAX_AGE).run()).meta.changes,
    rate_windows: 0,
  };
  let cursor = '';
  for (;;) {
    const rows = (await db.prepare('SELECT bucket FROM rate_windows WHERE bucket > ? ORDER BY bucket LIMIT ?').bind(cursor, BATCH).all()).results;
    if (!rows.length) break;
    cursor = rows[rows.length - 1].bucket;
    const stale = rows.filter(r => rateBucketStale(r.bucket, now)).map(r => r.bucket);
    if (stale.length) {
      await db.batch(stale.map(b => db.prepare('DELETE FROM rate_windows WHERE bucket = ?').bind(b)));
      removed.rate_windows += stale.length;
    }
    if (rows.length < BATCH) break;
  }
  return removed;
}
