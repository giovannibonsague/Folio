import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

test('a slow, older read never replaces a newer one', async () => {
  const answers = [];
  const storage = new Map([['fabliau_session', 't'], ['fabliau_user', JSON.stringify({ uid: 'u1' })]]);
  const area = { getItem: k => storage.get(k) ?? null, setItem: (k, v) => storage.set(k, v), removeItem: k => storage.delete(k) };
  Object.assign(globalThis, { localStorage: area, sessionStorage: area, self: globalThis, addEventListener: () => {}, BroadcastChannel: undefined });
  delete globalThis.BroadcastChannel;
  globalThis.fetch = (url, init) => url === '/api/auth/me' ? Promise.resolve(Response.json({ user: { uid: 'u1' } }))
    : JSON.parse(init.body).op === 'get' ? new Promise(res => answers.push(value => res(Response.json({ value }))))
    : Promise.resolve(Response.json({ ok: true }));
  const source = readFileSync(new URL('../../js/cloud.js', import.meta.url), 'utf8');
  const cloud = await import('data:text/javascript,' + encodeURIComponent(source));
  const seen = [], r = cloud.ref(cloud.db, 'users/u1/notes');
  cloud.onValue(r, s => seen.push(s.val()));
  await cloud.set(r, 'x'); // starts a second read while the first is still waiting
  const settle = () => new Promise(res => setTimeout(res, 20));
  await settle();
  answers[1]('new'); await settle();
  answers[0]('old'); await settle();
  assert.deepEqual(seen, ['new']);
});
