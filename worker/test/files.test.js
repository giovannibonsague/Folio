import { test } from 'node:test';
import assert from 'node:assert/strict';
import { setup } from './helpers.js';

const bytes = n => new Uint8Array(n).map((_, i) => i % 251);

test('upload, download, ranges, delete', async () => {
  const { call, env } = await setup();
  const data = bytes(1000);
  assert.equal((await call('/api/files/abc-1', { raw: data })).status, 200);
  const got = await call('/api/files/abc-1');
  assert.deepEqual([...got.body], [...data]);
  assert.equal(got.headers.get('access-control-allow-origin'), 'https://site.test');
  const part = await call('/api/files/abc-1', { range: 'bytes=10-19' });
  assert.equal(part.status, 206);
  assert.deepEqual([...part.body], [...data.slice(10, 20)]);
  assert.equal(part.headers.get('content-range'), 'bytes 10-19/1000');
  assert.deepEqual([...(await call('/api/files/abc-1', { range: 'bytes=-5' })).body], [...data.slice(995)]);
  assert.equal((await call('/api/files/abc-1', { range: 'bytes=5000-' })).status, 416);
  assert.equal((await call('/api/files')).body.used, 1000);
  assert.equal((await call('/api/files/abc-1', { method: 'DELETE' })).status, 200);
  assert.equal((await call('/api/files/abc-1')).status, 404);
  assert.equal(env.FILES.map.size, 0);
});

test('files are private to their owner and need sign-in', async () => {
  const { call } = await setup();
  await call('/api/files/mine', { raw: bytes(10) });
  assert.equal((await call('/api/files/mine', { user: 'bob' })).status, 404);
  assert.equal((await call('/api/files/mine', { user: 'bob', method: 'DELETE' })).status, 200);
  assert.equal((await call('/api/files/mine')).status, 200);
  assert.equal((await call('/api/files/mine', { auth: 'Bearer nope' })).status, 401);
});

test('storage allowance follows the plan and replacing a file does not double count', async () => {
  const { call, setTier } = await setup();
  const big = bytes(30 * 1024 * 1024);
  assert.equal((await call('/api/files/a', { raw: big })).status, 200);
  assert.equal((await call('/api/files/a', { raw: big })).status, 200);
  const over = await call('/api/files/b', { raw: bytes(11 * 1024 * 1024) });
  assert.equal(over.status, 413);
  assert.equal(over.body.error, 'storage_full');
  await setTier('alice', 'pro');
  assert.equal((await call('/api/files/b', { raw: bytes(11 * 1024 * 1024) })).status, 200);
});

test('rejects bad ids, empty bodies and a missing bucket', async () => {
  const { call } = await setup();
  assert.equal((await call('/api/files/a%2Fb', { raw: bytes(5) })).status, 400);
  assert.equal((await call('/api/files/x', { raw: new Uint8Array(0) })).status, 411);
  const none = await setup({ FILES: undefined });
  assert.equal((await none.call('/api/files/x', { raw: bytes(5) })).status, 501);
  assert.equal((await none.call('/api/files')).status, 501);
});

test('deleting the account removes stored files', async () => {
  const { call, env } = await setup();
  await call('/api/files/one', { raw: bytes(10) });
  await call('/api/files/one', { user: 'bob', raw: bytes(10) });
  assert.equal((await call('/api/account', { method: 'DELETE', body: { password: 'wrong' } })).status, 403);
  assert.equal((await call('/api/account', { method: 'DELETE', body: { password: 'secret1' } })).status, 200);
  assert.deepEqual([...env.FILES.map.keys()], ['bob/one']);
  assert.equal(env.DB.sql.prepare("SELECT COUNT(*) AS n FROM accounts WHERE user_id = 'alice'").get().n, 0);
});

test('total storage across all users is capped', async () => {
  const { call } = await setup({ TOTAL_STORAGE_BYTES: '100' });
  assert.equal((await call('/api/files/a', { raw: bytes(60) })).status, 200);
  const full = await call('/api/files/b', { user: 'bob', raw: bytes(41) });
  assert.equal(full.status, 507);
  assert.equal(full.body.error, 'server_full');
  assert.equal((await call('/api/files', { user: 'bob' })).body.room, 40);
  assert.equal((await call('/api/files/b', { user: 'bob', raw: bytes(40) })).status, 200);
  assert.equal((await call('/api/files/a', { raw: bytes(60) })).status, 200);
  await call('/api/files/a', { method: 'DELETE' });
  assert.equal((await call('/api/files/c', { raw: bytes(60) })).status, 200);
});

test('a failed upload leaves an existing file and its size record alone', async () => {
  const { call, env } = await setup();
  assert.equal((await call('/api/files/a', { raw: bytes(1000) })).status, 200);
  const put = env.FILES.put;
  env.FILES.put = async () => { throw new Error('storage down'); };
  assert.equal((await call('/api/files/a', { raw: bytes(2000) })).status, 500);
  assert.equal((await call('/api/files/b', { raw: bytes(10) })).status, 500);
  env.FILES.put = put;
  assert.equal(env.DB.sql.prepare("SELECT bytes FROM objects WHERE id = 'a'").get().bytes, 1000);
  assert.equal(env.DB.sql.prepare("SELECT COUNT(*) AS n FROM objects WHERE id = 'b'").get().n, 0); // a new file leaves no record
  const download = await call('/api/files/a');
  assert.equal(download.status, 200);
  assert.equal(download.body.length, 1000);
});
