import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeD1 } from './helpers.js';
import { cleanup } from '../src/cleanup.js';

const DAY = 86400000;

test('clears expired sessions, reset codes, old AI cache, old client errors, and spent rate-limit windows, keeping anything still live', async () => {
  const db = makeD1(), now = Date.now();
  db.sql.exec("INSERT INTO accounts (user_id, email, pw_hash, pw_salt, pw_iter, created_at) VALUES ('u1','u1@t.dev','h','s',1,0)");
  db.sql.prepare('INSERT INTO sessions VALUES (?, ?, ?)').run('expired', 'u1', now - 1);
  db.sql.prepare('INSERT INTO sessions VALUES (?, ?, ?)').run('live', 'u1', now + DAY);
  db.sql.prepare('INSERT INTO reset_codes VALUES (?, ?, ?, ?, ?)').run('u1', 'c', 's', now - 1, 0);
  db.sql.prepare('INSERT INTO ai_cache VALUES (?, ?, ?, ?)').run('old', 'u1', '{}', now - 31 * DAY);
  db.sql.prepare('INSERT INTO ai_cache VALUES (?, ?, ?, ?)').run('fresh', 'u1', '{}', now - DAY);
  db.sql.prepare('INSERT INTO client_errors VALUES (?, ?, ?, ?, ?, ?)').run('old', now - 61 * DAY, 'boom', null, null, null);
  db.sql.prepare('INSERT INTO client_errors VALUES (?, ?, ?, ?, ?, ?)').run('fresh', now - DAY, 'boom', null, null, null);

  const hour = Math.floor(now / 3600000), minute = Math.floor(now / 60000), day = Math.floor(now / DAY);
  const rows = {
    [`login:e:a@t.dev:${hour - 24 * 8}`]: 3,       // 8 days old: stale
    [`login:e:b@t.dev:${hour}`]: 3,                // this hour: live
    [`u:u1:${minute - 60 * 24 * 8}`]: 1,           // 8 days old: stale
    [`u:u1:${minute}`]: 1,                         // live
    [`u:errlog:9.9.9.9:${minute - 60 * 24 * 8}`]: 1, // error-log IP bucket, also "u:"-prefixed: 8 days old, stale
    [`u:errlog:9.9.9.9:${minute}`]: 1,               // live
    [`g:${day - 8}`]: 1,                           // stale
    [`g:${day}`]: 1,                               // live
    malformed: 1,                                  // no trailing number: dropped as stale
  };
  for (const [bucket, hits] of Object.entries(rows)) db.sql.prepare('INSERT INTO rate_windows VALUES (?, ?)').run(bucket, hits);

  const removed = await cleanup(db, now);
  assert.equal(removed.sessions, 1);
  assert.equal(removed.reset_codes, 1);
  assert.equal(removed.ai_cache, 1);
  assert.equal(removed.client_errors, 1);
  assert.equal(removed.rate_windows, 5);

  assert.deepEqual(db.sql.prepare('SELECT token_hash FROM sessions').all().map(r => r.token_hash), ['live']);
  assert.equal(db.sql.prepare('SELECT COUNT(*) AS n FROM reset_codes').get().n, 0);
  assert.deepEqual(db.sql.prepare('SELECT cache_key FROM ai_cache').all().map(r => r.cache_key), ['fresh']);
  assert.deepEqual(db.sql.prepare('SELECT id FROM client_errors').all().map(r => r.id), ['fresh']);
  const left = db.sql.prepare('SELECT bucket FROM rate_windows').all().map(r => r.bucket).sort();
  assert.deepEqual(left, [`g:${day}`, `login:e:b@t.dev:${hour}`, `u:u1:${minute}`, `u:errlog:9.9.9.9:${minute}`].sort());
});

test('pages through more rows than one batch, and is a no-op on an empty table', async () => {
  const db = makeD1(), now = Date.now();
  db.sql.exec("INSERT INTO accounts (user_id, email, pw_hash, pw_salt, pw_iter, created_at) VALUES ('u1','u1@t.dev','h','s',1,0)");
  const day = Math.floor(now / DAY);
  // Each bucket is its own distinct, long-closed day window, so all 1500 are stale and none collides.
  for (let i = 0; i < 1500; i++) db.sql.prepare('INSERT INTO rate_windows VALUES (?, ?)').run(`g:${day - 8 - i}`, 1);

  const removed = await cleanup(db, now);
  assert.equal(removed.rate_windows, 1500);
  assert.equal(db.sql.prepare('SELECT COUNT(*) AS n FROM rate_windows').get().n, 0);

  const again = await cleanup(db, now);
  assert.deepEqual(again, { sessions: 0, reset_codes: 0, ai_cache: 0, client_errors: 0, rate_windows: 0 });
});
