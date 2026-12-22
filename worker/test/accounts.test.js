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

test('sign in checks the password; failed tries are limited', async () => {
  const s = await setup();
  await signupAs(s, 'a@test.dev', 'rightpass');
  assert.equal((await s.call('/api/auth/login', { ...anon, body: { email: 'a@test.dev', password: 'wrong' } })).body.error, 'wrong_password');
  const ok = await s.call('/api/auth/login', { ...anon, body: { email: 'A@test.dev', password: 'rightpass' } });
  assert.equal(ok.status, 200);
  assert.ok(ok.body.token);
  for (let i = 0; i < 9; i++) await s.call('/api/auth/login', { ...anon, body: { email: 'a@test.dev', password: 'x' } });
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

test('password reset by emailed code: stronger password, limited tries, single use', async () => {
  const sent = [];
  const s = await setup({ SITE_URL: 'https://fabliau.test', RESEND_API_KEY: 're_test' });
  s.outside.handler = async (url, init) => {
    if (url === 'https://api.resend.com/emails') { sent.push(JSON.parse(init.body)); return Response.json({ id: 'm' }); }
    return Response.json({});
  };
  const signed = await signupAs(s, 'a@test.dev', 'firstpass');
  const ask = (email, theme) => s.call('/api/auth/reset', { ...anon, body: { email, theme } });
  const confirm = (code, password = 'second-pass-22') => s.call('/api/auth/reset/confirm', { ...anon, body: { email: 'a@test.dev', code, password } });
  const codeOf = m => /Your code for \S+: (\d{6})/.exec(m.text)[1];
  assert.equal((await ask('nobody@test.dev')).status, 200);
  assert.equal(sent.length, 0);
  await ask('a@test.dev', 'light');
  assert.match(sent[0].html, /color-scheme" content="dark"/); // always dark, even when light is asked for
  await ask('a@test.dev', 'sepia');
  assert.match(sent[1].html, /color-scheme" content="dark"/);
  const code = codeOf(sent[1]), wrong = code === '000000' ? '111111' : '000000';
  assert.equal((await confirm(code, 'short1!')).body.error, 'weak_password');
  for (let i = 0; i < 5; i++) assert.equal((await confirm(wrong)).body.error, 'bad_code');
  assert.equal((await confirm(code)).body.error, 'bad_code'); // five wrong tries end the code
  await ask('a@test.dev');
  const fresh = codeOf(sent[2]);
  assert.equal((await confirm(fresh)).status, 200);
  assert.equal((await confirm(fresh, 'third-pass-333')).body.error, 'bad_code');
  assert.equal((await s.call('/api/auth/me', { auth: 'Bearer ' + signed.body.token })).status, 401);
  assert.equal((await s.call('/api/auth/login', { ...anon, body: { email: 'a@test.dev', password: 'second-pass-22' } })).status, 200);
  await ask('a@test.dev');
  assert.equal((await confirm(codeOf(sent[3]))).body.error, 'same_password');
  // "Secure my account" cancels the code and signs out everywhere.
  const again = await s.call('/api/auth/login', { ...anon, body: { email: 'a@test.dev', password: 'second-pass-22' } });
  const token = /#secure=([\w-]+)/.exec(sent[3].text)[1];
  assert.equal((await s.call('/api/auth/reset/secure', { ...anon, body: { token } })).status, 200);
  assert.equal((await confirm(codeOf(sent[3]), 'fourth-pass-4444')).body.error, 'bad_code');
  assert.equal((await s.call('/api/auth/me', { auth: 'Bearer ' + again.body.token })).status, 401);
});

test('a stranger cannot lock the owner out of sign-in', async () => {
  const s = await setup({ RESEND_API_KEY: 're_test', SITE_URL: 'https://x.test' });
  await signupAs(s, 'a@test.dev', 'rightpass');
  const login = (ip, password) => s.call('/api/auth/login', { ...anon, ip, body: { email: 'a@test.dev', password } });
  for (let i = 0; i < 12; i++) await login('9.9.9.9', 'x');
  assert.equal((await login('9.9.9.9', 'rightpass')).status, 429); // the guesser's own address is stopped
  assert.equal((await login('1.1.1.1', 'rightpass')).status, 200);  // the owner is not
  // Reset requests have their own allowance and never count against signing in.
  const reset = () => s.call('/api/auth/reset', { ...anon, ip: '2.2.2.2', body: { email: 'a@test.dev' } });
  for (let i = 0; i < 5; i++) assert.equal((await reset()).status, 200);
  assert.equal((await reset()).status, 429);
  assert.equal((await login('3.3.3.3', 'rightpass')).status, 200);
  // Successful sign-ins are not counted either.
  for (let i = 0; i < 15; i++) assert.equal((await login('4.4.4.4', 'rightpass')).status, 200);
});

test('a reset answers the same whether or not the account exists or the email works', async () => {
  const s = await setup(); // email sending not set up
  await signupAs(s, 'a@test.dev', 'firstpass');
  const known = await s.call('/api/auth/reset', { ...anon, body: { email: 'a@test.dev' } });
  const unknown = await s.call('/api/auth/reset', { ...anon, body: { email: 'nobody@test.dev' } });
  assert.deepEqual([known.status, known.body], [unknown.status, unknown.body]);
  const broken = await setup({ SITE_URL: 'https://x.test', RESEND_API_KEY: 're_test' });
  broken.outside.handler = async () => new Response('down', { status: 500 });
  await signupAs(broken, 'a@test.dev', 'firstpass');
  const failed = await broken.call('/api/auth/reset', { ...anon, body: { email: 'a@test.dev' } });
  assert.deepEqual([failed.status, failed.body], [unknown.status, unknown.body]);
});

test('a deleted account is not brought back by its old Firebase sign-in', async () => {
  const s = await setup({ FIREBASE_API_KEY: 'k', FIREBASE_DB_URL: 'https://db.test' });
  const erased = [];
  s.outside.handler = async (url, init) => {
    if (url.includes(':signInWithPassword')) return Response.json({ localId: 'fb1', email: 'old@test.dev', refreshToken: 'r', idToken: 'i' });
    if (url.includes(':signUp')) return Response.json({ error: { message: 'EMAIL_EXISTS' } }, { status: 400 });
    if (url.startsWith('https://db.test/') && init?.method === 'DELETE') { erased.push(new URL(url).pathname); return Response.json(null); }
  };
  const login = await s.call('/api/auth/login', { ...anon, body: { email: 'old@test.dev', password: 'oldpass' } });
  assert.equal(login.status, 200);
  assert.equal(login.body.user.uid, 'fb1');
  const del = await s.call('/api/account', { method: 'DELETE', auth: 'Bearer ' + login.body.token, body: { password: 'oldpass' } });
  assert.equal(del.status, 200);
  // The old library is erased from Firebase (Folio's own nodes only), and the account is remembered as deleted.
  assert.ok(erased.includes('/users/fb1/notes.json') && erased.includes('/users/fb1/files.json'));
  assert.ok(!erased.some(p => p.includes('/profile')));
  assert.equal(s.env.DB.sql.prepare('SELECT COUNT(*) AS n FROM accounts').get().n, 0);
  // Signing in with the old Firebase password no longer revives it, and nothing is queued for copying.
  const again = await s.call('/api/auth/login', { ...anon, body: { email: 'old@test.dev', password: 'oldpass' } });
  assert.equal(again.status, 400);
  assert.equal(again.body.error, 'wrong_password');
  assert.equal(s.env.DB.sql.prepare('SELECT COUNT(*) AS n FROM imports').get().n, 0);
  // The same person can still make a brand new account with that email, with a new id and nothing copied over.
  const fresh = await signupAs(s, 'old@test.dev', 'brandnew1');
  assert.equal(fresh.status, 200);
  assert.notEqual(fresh.body.user.uid, 'fb1');
  assert.equal(fresh.body.user.importing, false);
  assert.equal(s.env.DB.sql.prepare('SELECT COUNT(*) AS n FROM imports').get().n, 0);
});

test('guesses sent all at once are limited too', async () => {
  const s = await setup();
  await signupAs(s, 'a@test.dev', 'rightpass');
  const tries = await Promise.all(Array.from({ length: 40 }, () => s.call('/api/auth/login', { ...anon, body: { email: 'a@test.dev', password: 'x' } })));
  assert.equal(tries.filter(r => r.body.error === 'wrong_password').length, 10);
  assert.equal(tries.filter(r => r.status === 429).length, 30);
});

test('guessing an old password through sign-up counts toward the sign-in limit', async () => {
  const s = await setup({ FIREBASE_API_KEY: 'k', FIREBASE_DB_URL: 'https://db.test' });
  s.outside.handler = async url => Response.json({ error: { message: url.includes(':signUp') ? 'EMAIL_EXISTS' : 'INVALID_LOGIN_CREDENTIALS' } }, { status: 400 });
  for (let i = 0; i < 10; i++) assert.equal((await signupAs(s, 'old@test.dev', 'guess' + i + 'xx')).body.error, 'email_taken');
  assert.equal((await signupAs(s, 'old@test.dev', 'guessmore')).status, 429);
});
