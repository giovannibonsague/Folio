import test from 'node:test';
import assert from 'node:assert/strict';
import { setup } from './helpers.js';

const anon = { auth: '' };
async function signupAs(s, email = 'new@test.dev', password = 'hunter22', name = 'New') {
  return s.call('/api/auth/signup', { ...anon, body: { email, password, name } });
}

test('sign up, use the session, sign out', async () => {
  const s = await setup();
  const r = await signupAs(s);
  assert.equal(r.status, 200);
  assert.equal(r.body.user.email, 'new@test.dev');
  assert.equal(r.body.user.displayName, 'New');
  const auth = 'Bearer ' + r.body.token;
  assert.equal((await s.call('/api/auth/me', { auth })).body.user.uid, r.body.user.uid);
  assert.equal((await s.call('/api/auth/profile', { auth, body: { displayName: 'Renamed' } })).body.user.displayName, 'Renamed');
  assert.equal((await s.call('/api/auth/logout', { auth, body: {} })).status, 200);
  assert.equal((await s.call('/api/auth/me', { auth })).status, 401);
});

test('sign up rejects bad input and taken emails', async () => {
  const s = await setup();
  assert.equal((await signupAs(s, 'nope')).body.error, 'invalid_email');
  assert.equal((await signupAs(s, 'a@test.dev', '123')).body.error, 'weak_password');
  await signupAs(s, 'a@test.dev');
  assert.equal((await signupAs(s, 'A@Test.dev')).status, 409);
});

test('sign in checks the password; tries are limited', async () => {
  const s = await setup();
  await signupAs(s, 'a@test.dev', 'rightpass');
  assert.equal((await s.call('/api/auth/login', { ...anon, body: { email: 'a@test.dev', password: 'wrong' } })).body.error, 'wrong_password');
  const ok = await s.call('/api/auth/login', { ...anon, body: { email: 'A@test.dev', password: 'rightpass' } });
  assert.equal(ok.status, 200);
  assert.ok(ok.body.token);
  for (let i = 0; i < 20; i++) await s.call('/api/auth/login', { ...anon, body: { email: 'a@test.dev', password: 'x' } });
  assert.equal((await s.call('/api/auth/login', { ...anon, body: { email: 'a@test.dev', password: 'rightpass' } })).status, 429);
});

test('an old Firebase account signs in with the same uid and is queued for copying', async () => {
  const s = await setup({ FIREBASE_API_KEY: 'k', FIREBASE_DB_URL: 'https://db.test' });
  s.outside.handler = async (url, init) => {
    if (url.includes(':signInWithPassword')) {
      const b = JSON.parse(init.body);
      return b.password === 'oldpass'
        ? Response.json({ localId: 'fbUid123', email: b.email, displayName: 'Old', refreshToken: 'r1', idToken: 'i' })
        : Response.json({ error: { message: 'INVALID_LOGIN_CREDENTIALS' } }, { status: 400 });
    }
  };
  assert.equal((await s.call('/api/auth/login', { ...anon, body: { email: 'old@test.dev', password: 'bad' } })).status, 400);
  const r = await s.call('/api/auth/login', { ...anon, body: { email: 'old@test.dev', password: 'oldpass' } });
  assert.equal(r.body.user.uid, 'fbUid123');
  assert.equal(r.body.user.importing, true);
  // From now on the password is checked here, without Firebase.
  s.outside.handler = async () => { throw new Error('Firebase should not be called'); };
  const again = await s.call('/api/auth/login', { ...anon, body: { email: 'old@test.dev', password: 'oldpass' } });
  assert.equal(again.body.user.uid, 'fbUid123');
});

test('signing up with an email that is still only in Firebase is refused', async () => {
  const s = await setup({ FIREBASE_API_KEY: 'k', FIREBASE_DB_URL: 'https://db.test' });
  const deleted = [];
  s.outside.handler = async (url, init) => {
    if (url.includes(':signInWithPassword')) return Response.json({ error: { message: 'INVALID_LOGIN_CREDENTIALS' } }, { status: 400 });
    if (url.includes(':signUp')) {
      return JSON.parse(init.body).email === 'taken@test.dev'
        ? Response.json({ error: { message: 'EMAIL_EXISTS' } }, { status: 400 })
        : Response.json({ idToken: 'probe' });
    }
    if (url.includes(':delete')) { deleted.push(JSON.parse(init.body).idToken); return Response.json({}); }
  };
  assert.equal((await signupAs(s, 'taken@test.dev')).status, 409);
  assert.equal((await signupAs(s, 'free@test.dev')).status, 200);
  assert.deepEqual(deleted, ['probe']);
});

test('password reset by email', async () => {
  const sent = [];
  const s = await setup({ SITE_URL: 'https://fabliau.test', EMAIL: { send: async m => { sent.push(m); return { messageId: 'm' }; } } });
  await signupAs(s, 'a@test.dev', 'firstpass');
  assert.equal((await s.call('/api/auth/reset', { ...anon, body: { email: 'nobody@test.dev' } })).status, 200);
  assert.equal(sent.length, 0);
  assert.equal((await s.call('/api/auth/reset', { ...anon, body: { email: 'a@test.dev' } })).status, 200);
  const token = /token=([\w-]+)/.exec(sent[0].text)[1];
  assert.equal((await s.call('/api/auth/reset/confirm', { ...anon, body: { token: 'bad', password: 'secondpass' } })).status, 400);
  assert.equal((await s.call('/api/auth/reset/confirm', { ...anon, body: { token, password: 'secondpass' } })).status, 200);
  assert.equal((await s.call('/api/auth/reset/confirm', { ...anon, body: { token, password: 'thirdpass' } })).status, 400);
  assert.equal((await s.call('/api/auth/login', { ...anon, body: { email: 'a@test.dev', password: 'secondpass' } })).status, 200);
});
