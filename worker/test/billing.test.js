import test from 'node:test';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { setup } from './helpers.js';
import { handle } from '../src/index.js';

const SECRET = 'whsec_test';
async function billingSetup(extra = {}) {
  const pair = await crypto.subtle.generateKey({ name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' }, true, ['sign', 'verify']);
  const pem = `-----BEGIN PRIVATE KEY-----\n${Buffer.from(await crypto.subtle.exportKey('pkcs8', pair.privateKey)).toString('base64')}\n-----END PRIVATE KEY-----\n`;
  const s = await setup({
    STRIPE_SECRET_KEY: 'sk_test', STRIPE_WEBHOOK_SECRET: SECRET, SITE_URL: 'https://site.test/F', FIREBASE_DB_URL: 'https://db.test',
    STRIPE_PRICE_PRO_MONTH: 'price_pm', STRIPE_PRICE_PRO_YEAR: 'price_py', STRIPE_PRICE_ULTRA_MONTH: 'price_um', STRIPE_PRICE_ULTRA_YEAR: 'price_uy',
    FIREBASE_SERVICE_ACCOUNT: JSON.stringify({ client_email: 'a@b.test', private_key: pem }), ...extra,
  });
  const subs = {}, log = [], openSessions = [], expired = [];
  const outside = async (url, init = {}) => {
    const u = String(url), method = init.method || 'GET';
    log.push([method, u, init.body]);
    if (u.includes('securetoken')) throw new Error('keys should already be cached');
    if (u.includes('oauth2')) return Response.json({ access_token: 't' });
    if (u.startsWith('https://db.test')) return Response.json({});
    if (u.endsWith('/customers')) return Response.json({ id: 'cus_1' });
    if (u.includes('/checkout/sessions?')) return Response.json({ data: openSessions.map(id => ({ id })) });
    if (u.includes('/expire')) { expired.push(u.split('/').at(-2)); return Response.json({}); }
    if (u.endsWith('checkout/sessions')) return Response.json({ url: 'https://pay.test/s' });
    if (u.includes('/subscriptions?')) return Response.json({ data: Object.values(subs) });
    if (u.endsWith('billing_portal/sessions')) return Response.json({ url: 'https://pay.test/p' });
    const id = u.split('subscriptions/')[1];
    if (method === 'DELETE') { subs[id].status = 'canceled'; return Response.json(subs[id]); }
    return subs[id] ? Response.json(subs[id]) : Response.json({ error: {} }, { status: 404 });
  };
  await s.call('/api/ai/usage');
  const api = async (path, { method = 'POST', body, headers = {}, raw } = {}) => {
    const res = await handle(new Request('https://api.test' + path, { method, headers: { authorization: `Bearer ${await s.token('alice')}`, ...headers }, body: raw ?? (body && JSON.stringify(body)) }), s.env, outside);
    return { status: res.status, body: await res.json() };
  };
  const event = (id, { secret = SECRET, type = 'customer.subscription.updated', at = Math.floor(Date.now() / 1000) } = {}) => {
    const raw = JSON.stringify({ type, data: { object: { id, subscription: id } } });
    return api('/api/billing/webhook', { raw, headers: { authorization: '', 'stripe-signature': `t=${at},v1=${createHmac('sha256', secret).update(`${at}.${raw}`).digest('hex')}` } });
  };
  const subscription = (id, price, status = 'active') => subs[id] = {
    id, status, customer: 'cus_1', metadata: { user_id: 'alice' }, billing_cycle_anchor: Math.floor(Date.now() / 1000),
    items: { data: [{ price: { id: price }, current_period_start: Math.floor(Date.now() / 1000), current_period_end: Math.floor(Date.now() / 1000) + 30 * 86400 }] },
  };
  const tier = async () => (await s.call('/api/ai/usage')).body.tier;
  return { ...s, api, event, subscription, subs, log, tier, openSessions, expired };
}

test('checkout uses the server price and needs configuration', async () => {
  const s = await billingSetup();
  const r = await s.api('/api/billing/checkout', { body: { plan: 'pro', interval: 'year', price: 'price_cheap' } });
  assert.equal(r.body.url, 'https://pay.test/s');
  const sent = new URLSearchParams(s.log.at(-1)[2]);
  assert.equal(sent.get('line_items[0][price]'), 'price_py');
  assert.equal(sent.get('subscription_data[metadata][user_id]'), 'alice');
  assert.equal((await s.api('/api/billing/checkout', { body: { plan: 'free', interval: 'year' } })).status, 400);
  const off = await billingSetup({ STRIPE_SECRET_KEY: '' });
  assert.equal((await off.api('/api/billing/checkout', { body: { plan: 'pro', interval: 'month' } })).body.error, 'billing_unavailable');
});
test('webhook rejects bad or old signatures', async () => {
  const s = await billingSetup();
  s.subscription('sub_1', 'price_um');
  assert.equal((await s.event('sub_1', { secret: 'wrong' })).status, 400);
  assert.equal((await s.event('sub_1', { at: 1000 })).status, 400);
  assert.equal(await s.tier(), 'free');
});
test('subscription upgrades, stores the allowance, and downgrades on cancel', async () => {
  const s = await billingSetup();
  s.subscription('sub_1', 'price_um');
  assert.equal((await s.event('sub_1', { type: 'checkout.session.completed' })).status, 200);
  assert.equal(await s.tier(), 'ultra');
  const put = s.log.find(l => l[0] === 'PUT');
  assert.match(put[1], /entitlements\/alice\.json$/);
  assert.equal(JSON.parse(put[2]).limit, 7158278828);
  assert.equal((await s.api('/api/billing/checkout', { body: { plan: 'pro', interval: 'month' } })).body.url, 'https://pay.test/p');
  s.subs.sub_1.status = 'canceled';
  await s.event('sub_1', { type: 'customer.subscription.deleted' });
  assert.equal(await s.tier(), 'free');
  assert.ok(s.log.some(l => l[0] === 'DELETE' && l[1].includes('entitlements')));
});
test('a stale event for an old subscription does not downgrade', async () => {
  const s = await billingSetup();
  s.subscription('sub_old', 'price_pm', 'canceled'); s.subscription('sub_new', 'price_pm');
  await s.event('sub_new');
  await s.event('sub_old', { type: 'customer.subscription.deleted' });
  assert.equal(await s.tier(), 'pro');
});
test('deleting an account cancels billing and erases cards, keeping the credit count', async () => {
  const s = await billingSetup();
  s.subscription('sub_1', 'price_pm');
  await s.event('sub_1');
  s.env.DB.sql.exec("INSERT INTO decks VALUES ('d','alice','n',NULL,1)");
  assert.equal((await s.api('/api/account', { method: 'DELETE' })).status, 200);
  assert.equal(s.subs.sub_1.status, 'canceled');
  assert.equal(s.env.DB.sql.prepare('SELECT COUNT(*) AS n FROM decks').get().n, 0);
  assert.equal(await s.tier(), 'free');
});

test('a second checkout goes to the portal and old open sessions are closed', async () => {
  const s = await billingSetup();
  s.openSessions.push('cs_old');
  assert.equal((await s.api('/api/billing/checkout', { body: { plan: 'pro', interval: 'month' } })).body.url, 'https://pay.test/s');
  assert.deepEqual(s.expired, ['cs_old']);
  s.subscription('sub_1', 'price_pm');
  await s.event('sub_1');
  assert.equal((await s.api('/api/billing/checkout', { body: { plan: 'ultra', interval: 'month' } })).body.url, 'https://pay.test/p');
});
test('a paid subscription with an unknown price is not dropped', async () => {
  const s = await billingSetup();
  s.subscription('sub_1', 'price_pm'); await s.event('sub_1');
  s.subs.sub_1.items.data[0].price.id = 'price_retired';
  assert.equal((await s.event('sub_1')).status, 500);
  assert.equal(await s.tier(), 'pro');
});
test('deleting an account cancels every subscription and open checkout', async () => {
  const s = await billingSetup();
  s.subscription('sub_1', 'price_pm'); await s.event('sub_1');
  s.subscription('sub_2', 'price_um', 'unpaid'); s.openSessions.push('cs_x');
  assert.equal((await s.api('/api/account', { method: 'DELETE' })).status, 200);
  assert.equal(s.subs.sub_1.status, 'canceled'); assert.equal(s.subs.sub_2.status, 'canceled'); assert.deepEqual(s.expired, ['cs_x']);
});
