import test from 'node:test';
import assert from 'node:assert/strict';
import { setup } from './helpers.js';

const CHUNK = 720000;
const b64 = bytes => Buffer.from(bytes).toString('base64');

// A fake Firebase account with a small inline file, a big file in 23 pieces, notes and a huge drawing.
function firebase() {
  const small = new Uint8Array(3000).fill(7);
  const big = new Uint8Array(Math.floor(22.5 * CHUNK * 3 / 4)).map((_, i) => i % 251);
  const bigB64 = b64(big), pieces = [];
  for (let i = 0; i < bigB64.length; i += CHUNK) pieces.push(bigB64.slice(i, i + CHUNK));
  const tree = {
    files: {
      s1: { name: 'small.pdf', type: 'application/pdf', data: 'data:application/pdf;base64,' + b64(small) },
      b1: { name: 'big.pdf', type: 'application/pdf', chunkCount: pieces.length, mimePrefix: 'data:application/pdf;base64,' },
      gone: { name: 'missing.pdf', chunkCount: 2 },
      r1: { name: 'already.pdf', type: 'application/pdf', store: 'r2', size: 5 },
    },
    chunks: { b1: pieces },
    notes: { n1: { text: 'hello' } },
    drawings: { s1: { 1: 'x'.repeat(2_000_000), 2: 'ok' } },
  };
  const reads = [];
  const handler = async (url) => {
    if (url.includes(':signInWithPassword')) return Response.json({ localId: 'fb1', email: 'old@test.dev', refreshToken: 'r', idToken: 'i' });
    if (url.includes('securetoken')) return Response.json({ id_token: 'fresh' });
    if (url.startsWith('https://db.test/')) {
      const u = new URL(url);
      assert.equal(u.searchParams.get('auth'), 'fresh');
      const parts = u.pathname.replace(/\.json$/, '').split('/').filter(Boolean);
      assert.deepEqual(parts.slice(0, 2), ['users', 'fb1']);
      reads.push(parts.slice(2).join('/'));
      let v = tree;
      for (const p of parts.slice(2)) v = v?.[p];
      if (u.searchParams.get('shallow')) v = v && Object.fromEntries(Object.keys(v).map(k => [k, true]));
      return Response.json(v ?? null);
    }
  };
  return { handler, small, big, reads };
}

test('an old account is copied over in steps: data to D1, documents to R2', async () => {
  const s = await setup({ FIREBASE_API_KEY: 'k', FIREBASE_DB_URL: 'https://db.test' });
  const fb = firebase();
  s.outside.handler = fb.handler;
  s.env.FILES.map.set('fb1/r1', new Uint8Array(5)); // moved to R2 by the old site
  const login = await s.call('/api/auth/login', { auth: '', body: { email: 'old@test.dev', password: 'whatever' } });
  const auth = 'Bearer ' + login.body.token;
  let step, n = 0;
  do { step = (await s.call('/api/import', { auth, body: {} })).body; n++; } while (!step.done && n < 100);
  assert.ok(step.done, 'import finished');
  assert.equal(step.skipped, 2); // the oversized drawing page and the file with missing pieces

  const get = async path => (await s.call('/api/db', { auth, body: { op: 'get', path } })).body.value;
  assert.deepEqual(await get('notes'), { n1: { text: 'hello' } });
  assert.deepEqual(await get('drawings/s1'), { 2: 'ok' });
  const files = await get('files');
  assert.deepEqual(Object.keys(files).sort(), ['b1', 'r1', 's1']);
  assert.equal(files.r1.size, 5);
  assert.equal(files.s1.store, 'r2'); assert.equal(files.s1.data, undefined);
  assert.equal(files.b1.store, 'r2'); assert.equal(files.b1.chunkCount, undefined);
  assert.equal(files.b1.size, fb.big.length);
  assert.deepEqual(s.env.FILES.map.get('fb1/s1'), fb.small);
  assert.deepEqual(Buffer.from(s.env.FILES.map.get('fb1/b1')), Buffer.from(fb.big));
  // Old pieces were never written to D1; the Firebase sign-in is forgotten.
  assert.equal(await get('chunks'), null);
  const row = s.env.DB.sql.prepare("SELECT refresh_token, stage FROM imports WHERE user_id = 'fb1'").get();
  assert.deepEqual({ ...row }, { refresh_token: null, stage: 'done' });
  assert.equal((await s.call('/api/auth/me', { auth })).body.user.importing, false);
  // Files moved over count toward the plan.
  assert.ok((await s.call('/api/files', { auth })).body.used >= fb.big.length);
});

test('a second tab cannot run the copy at the same time', async () => {
  const s = await setup({ FIREBASE_API_KEY: 'k', FIREBASE_DB_URL: 'https://db.test' });
  s.outside.handler = firebase().handler;
  const login = await s.call('/api/auth/login', { auth: '', body: { email: 'old@test.dev', password: 'x' } });
  s.env.DB.sql.prepare("UPDATE imports SET lock_until = ? WHERE user_id = 'fb1'").run(Date.now() + 60000);
  const r = await s.call('/api/import', { auth: 'Bearer ' + login.body.token, body: {} });
  assert.equal(r.body.busy, true);
});
