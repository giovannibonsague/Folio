import test from 'node:test';
import assert from 'node:assert/strict';
import { setup } from './helpers.js';

const db = (s, user = 'alice') => ({
  get: async path => (await s.call('/api/db', { user, body: { op: 'get', path } })).body.value,
  set: (path, value) => s.call('/api/db', { user, body: { op: 'set', path, value } }),
  update: (path, value) => s.call('/api/db', { user, body: { op: 'update', path, value } }),
  remove: path => s.call('/api/db', { user, body: { op: 'remove', path } }),
});
const rows = s => s.env.DB.sql.prepare("SELECT path FROM data WHERE user_id = 'alice' ORDER BY path").all().map(r => r.path);

test('reads and writes behave like the Realtime Database', async () => {
  const s = await setup(), d = db(s);
  await d.set('files/f1', { name: 'A', size: 3, fav: false });
  await d.set('files/f2', { name: 'B' });
  assert.deepEqual(await d.get('files'), { f1: { name: 'A', size: 3, fav: false }, f2: { name: 'B' } });
  assert.equal(await d.get('files/f1/name'), 'A');
  await d.set('files/f1/folderId', 'x');
  await d.update('files/f1', { fav: true, size: null });
  assert.deepEqual(await d.get('files/f1'), { name: 'A', fav: true, folderId: 'x' });
  await d.remove('files/f2');
  assert.equal(await d.get('files/f2'), null);
  assert.equal(await d.get('notes'), null);
  // A whole node written at once is split into one row per item.
  await d.set('annotations', { f1: { 1: { hl: [1] }, 2: { hl: [2] } } });
  assert.deepEqual(rows(s), ['annotations/f1/1', 'annotations/f1/2', 'files/f1']);
  await d.set('annotations/f1', null);
  assert.deepEqual(rows(s), ['files/f1']);
  await d.set('profile/job', 'student');
  await d.set('profile/study/2026-12-10', 4);
  assert.deepEqual(await d.get('profile'), { job: 'student', study: { '2026-12-10': 4 } });
});

test('users only see their own data; bad paths and old document pieces are refused', async () => {
  const s = await setup();
  await db(s).set('notes/n1', { text: 'mine' });
  assert.equal(await db(s, 'bob').get('notes/n1'), null);
  assert.equal((await db(s).set('messages/x', 1)).status, 400);
  assert.equal((await db(s).set('notes/a.b', 1)).status, 400);
  assert.equal((await db(s).set('chunks/f1/0', 'AAAA')).status, 400);
  assert.equal((await db(s).set('files/f1/data', 'AAAA')).status, 400);
  assert.equal((await s.call('/api/db', { auth: '', body: { op: 'get', path: 'notes' } })).status, 401);
});

test('notes count toward the plan storage, together with files', async () => {
  const s = await setup();
  const big = 'x'.repeat(1_500_000);
  for (let i = 0; i < 27; i++) assert.equal((await db(s).set(`drawings/f/${i}`, big)).status, 200);
  const full = await db(s).set('drawings/f/99', big);
  assert.equal(full.status, 413);
  assert.equal(full.body.error, 'storage_full');
  assert.equal((await db(s).set('drawings/f/0', null)).status, 200); // removing always works
  assert.equal((await db(s).set('drawings/f/0', 'y'.repeat(2_000_000))).status, 413);
});
