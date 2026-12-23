import test from 'node:test';
import assert from 'node:assert/strict';
import { setup } from './helpers.js';

const anon = { auth: '' };

test('logs a client error with no session needed, and rejects one with no message', async () => {
  const s = await setup();
  const ok = await s.call('/api/log-error', { ...anon, body: { message: 'TypeError: x is undefined', stack: 'at foo (app.js:1:1)', url: 'https://fabliau.app/index.html' } });
  assert.equal(ok.status, 200);
  assert.equal(s.env.DB.sql.prepare('SELECT COUNT(*) AS n FROM client_errors').get().n, 1);
  const row = s.env.DB.sql.prepare('SELECT * FROM client_errors').get();
  assert.equal(row.message, 'TypeError: x is undefined');
  assert.equal(row.url, 'https://fabliau.app/index.html');

  const bad = await s.call('/api/log-error', { ...anon, body: { stack: 'no message here' } });
  assert.equal(bad.status, 400);
});

test('truncates an oversized message and stack rather than rejecting them', async () => {
  const s = await setup();
  // Long enough to exceed the stored caps but still well under the request-size cap, as a client that
  // didn't pre-truncate (an old cached bundle, say) would send.
  const r = await s.call('/api/log-error', { ...anon, body: { message: 'x'.repeat(600), stack: 'y'.repeat(2500) } });
  assert.equal(r.status, 200);
  const row = s.env.DB.sql.prepare('SELECT * FROM client_errors').get();
  assert.equal(row.message.length, 500);
  assert.equal(row.stack.length, 2000);
});

test('rate-limits logging per IP, dropping the overflow quietly rather than erroring the page', async () => {
  const s = await setup();
  for (let i = 0; i < 20; i++) assert.equal((await s.call('/api/log-error', { ...anon, ip: '1.2.3.4', body: { message: 'm' + i } })).status, 200);
  const over = await s.call('/api/log-error', { ...anon, ip: '1.2.3.4', body: { message: 'one too many' } });
  assert.equal(over.status, 200); // dropped, not an error the client has to handle
  assert.equal(s.env.DB.sql.prepare('SELECT COUNT(*) AS n FROM client_errors').get().n, 20);
  // A different IP still gets through.
  assert.equal((await s.call('/api/log-error', { ...anon, ip: '5.6.7.8', body: { message: 'from elsewhere' } })).status, 200);
  assert.equal(s.env.DB.sql.prepare('SELECT COUNT(*) AS n FROM client_errors').get().n, 21);
});
