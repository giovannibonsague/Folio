/* © 2026 Fabliau. All rights reserved. Copying, modifying or redistributing this code or design without written permission is not allowed. */
import { purgeFiles } from './files.js';
// Stripe subscriptions. Prices are chosen by the server; the browser only names a plan.
import { ApiError } from './util.js';
import { getAccount } from './quota.js';
import { removeAccount } from './accounts.js';
import { firebaseErase } from './legacy.js';

const GRACE = 3 * 86400000;
const LIVE = ['active', 'trialing', 'past_due'];
const ENDED = ['canceled', 'incomplete_expired'];

const prices = env => ({
  pro: { month: env.STRIPE_PRICE_PRO_MONTH, year: env.STRIPE_PRICE_PRO_YEAR },
  ultra: { month: env.STRIPE_PRICE_ULTRA_MONTH, year: env.STRIPE_PRICE_ULTRA_YEAR },
});
const tierOfPrice = (env, id) => Object.entries(prices(env)).find(([, p]) => id && Object.values(p).includes(id))?.[0];
const unavailable = () => new ApiError(503, 'billing_unavailable', "Checkout isn't connected yet.");

async function stripe(env, fetcher, path, params, method = params ? 'POST' : 'GET') {
  if (!env.STRIPE_SECRET_KEY) throw unavailable();
  const res = await fetcher('https://api.stripe.com/v1/' + path, {
    method,
    headers: { authorization: `Bearer ${env.STRIPE_SECRET_KEY}`, ...(params ? { 'content-type': 'application/x-www-form-urlencoded' } : {}) },
    ...(params ? { body: new URLSearchParams(params).toString() } : {}),
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) {
    console.error('Stripe', res.status, body.error?.message);
    if (res.status === 404) return null;
    throw new ApiError(502, 'billing_error', "Payments couldn't be reached. Try again shortly.");
  }
  return body;
}
const record = (db, userId) => db.prepare('SELECT * FROM billing WHERE user_id = ?').bind(userId).first();

export async function checkout(env, userId, input, fetcher) {
  const price = prices(env)[input.plan]?.[input.interval];
  if (!['pro', 'ultra'].includes(input.plan) || !['month', 'year'].includes(input.interval)) throw new ApiError(400, 'invalid_request', 'Choose a plan.');
  if (!price || !env.STRIPE_SECRET_KEY) throw unavailable();
  await getAccount(env.DB, userId);
  let mine = await record(env.DB, userId);
  // One Stripe customer per person, made before any checkout, so every subscription can be found again.
  if (!mine?.customer_id) {
    const customer = await stripe(env, fetcher, 'customers', { 'metadata[user_id]': userId });
    await env.DB.prepare('INSERT INTO billing (user_id, customer_id, subscription_id) VALUES (?, ?, NULL) ON CONFLICT(user_id) DO UPDATE SET customer_id = COALESCE(billing.customer_id, excluded.customer_id)')
      .bind(userId, customer.id).run();
    mine = await record(env.DB, userId);
  }
  // Someone who already pays changes plan in the billing portal, so they are never charged twice.
  const subs = await stripe(env, fetcher, `subscriptions?customer=${encodeURIComponent(mine.customer_id)}&status=all&limit=20`);
  if (subs?.data?.some(x => !ENDED.includes(x.status) && x.status !== 'incomplete')) return portal(env, userId, fetcher);
  await expireSessions(env, mine.customer_id, fetcher);
  const session = await stripe(env, fetcher, 'checkout/sessions', {
    mode: 'subscription', 'line_items[0][price]': price, 'line_items[0][quantity]': '1',
    client_reference_id: userId, 'subscription_data[metadata][user_id]': userId, customer: mine.customer_id,
    success_url: `${env.SITE_URL}/account.html?upgraded=1`, cancel_url: `${env.SITE_URL}/pricing.html`,
  });
  return { url: session.url };
}
async function expireSessions(env, customer, fetcher) {
  const open = await stripe(env, fetcher, `checkout/sessions?customer=${encodeURIComponent(customer)}&status=open&limit=20`);
  for (const x of open?.data || []) await stripe(env, fetcher, `checkout/sessions/${encodeURIComponent(x.id)}/expire`, {});
}
export async function portal(env, userId, fetcher) {
  const mine = await record(env.DB, userId);
  if (!mine?.customer_id) throw new ApiError(404, 'no_subscription', "There's no subscription on this account.");
  const session = await stripe(env, fetcher, 'billing_portal/sessions', { customer: mine.customer_id, return_url: `${env.SITE_URL}/account.html` });
  return { url: session.url };
}

async function verifySignature(raw, header, secret, now) {
  const parts = String(header || '').split(',').map(p => p.split('='));
  const time = Number(parts.find(p => p[0] === 't')?.[1]);
  if (!time || Math.abs(now / 1000 - time) > 300) return false;
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['verify']);
  for (const [name, hex] of parts) {
    if (name !== 'v1' || !/^[0-9a-f]{64}$/.test(hex || '')) continue;
    const sig = Uint8Array.from(hex.match(/../g), h => parseInt(h, 16));
    if (await crypto.subtle.verify('HMAC', key, sig, new TextEncoder().encode(`${time}.${raw}`))) return true;
  }
  return false;
}

// Reads the subscription's current state from Stripe, so late or repeated events are harmless.
export async function applySubscription(env, subscriptionId, fetcher, now = Date.now()) {
  const sub = await stripe(env, fetcher, `subscriptions/${encodeURIComponent(subscriptionId)}`);
  const userId = sub?.metadata?.user_id;
  if (!userId) return;
  const item = sub.items?.data?.[0];
  if (sub.status === 'incomplete') return; // not paid yet; the next event settles it
  const live = LIVE.includes(sub.status);
  const tier = live ? tierOfPrice(env, item?.price?.id) : undefined;
  // A paid subscription whose price isn't configured must never be quietly dropped: fail so Stripe retries and it shows in logs.
  if (live && !tier) throw new Error('Subscription ' + sub.id + ' uses a price that is not configured');
  const mine = await record(env.DB, userId);
  // The end of an old subscription must not cancel a newer one.
  if (!live && mine?.subscription_id && mine.subscription_id !== sub.id) return;
  await getAccount(env.DB, userId, now);
  if (tier) {
    const start = (item.current_period_start || sub.current_period_start) * 1000, end = (item.current_period_end || sub.current_period_end) * 1000;
    // A failed renewal must not buy a whole new period: past due counts from the period's start.
    const until = sub.status === 'past_due' ? Math.min(end, start + 7 * 86400000) : end;
    const isNew = mine?.subscription_id !== sub.id;
    await env.DB.prepare('UPDATE users SET tier = ?, tier_expires_at = ?, period_anchor = CASE WHEN ? THEN ? ELSE period_anchor END WHERE user_id = ?')
      .bind(tier, until ? until + GRACE : null, isNew ? 1 : 0, (sub.billing_cycle_anchor || Math.floor(now / 1000)) * 1000, userId).run();
  } else {
    await env.DB.prepare("UPDATE users SET tier = 'free', tier_expires_at = NULL WHERE user_id = ?").bind(userId).run();
  }
  await env.DB.prepare('INSERT INTO billing (user_id, customer_id, subscription_id) VALUES (?, ?, ?) ON CONFLICT(user_id) DO UPDATE SET customer_id = excluded.customer_id, subscription_id = excluded.subscription_id')
    .bind(userId, String(sub.customer), ENDED.includes(sub.status) ? null : sub.id).run();
}

export async function webhook(env, request, fetcher) {
  if (!env.STRIPE_WEBHOOK_SECRET) throw unavailable();
  const raw = await request.text();
  if (!(await verifySignature(raw, request.headers.get('stripe-signature'), env.STRIPE_WEBHOOK_SECRET, Date.now())))
    throw new ApiError(400, 'bad_signature', 'Signature check failed.');
  const event = JSON.parse(raw);
  const object = event.data?.object || {};
  const id = event.type === 'checkout.session.completed' ? object.subscription
    : String(event.type).startsWith('customer.subscription.') ? object.id : null;
  if (id) await applySubscription(env, id, fetcher);
  return { received: true };
}

// Ends billing first: if that fails nothing is deleted, so nobody keeps paying for a removed account.
export async function deleteAccount(env, userId, fetcher, password) {
  const mine = await record(env.DB, userId);
  if (mine?.customer_id) {
    await expireSessions(env, mine.customer_id, fetcher);
    const subs = await stripe(env, fetcher, `subscriptions?customer=${encodeURIComponent(mine.customer_id)}&status=all&limit=100`);
    for (const x of subs?.data || []) if (!ENDED.includes(x.status)) await stripe(env, fetcher, `subscriptions/${encodeURIComponent(x.id)}`, null, 'DELETE');
  } else if (mine?.subscription_id) await stripe(env, fetcher, `subscriptions/${encodeURIComponent(mine.subscription_id)}`, null, 'DELETE');
  await purgeFiles(env, userId);
  const acct = await env.DB.prepare('SELECT email FROM accounts WHERE user_id = ?').bind(userId).first();
  if (acct && password) await firebaseErase(env, userId, acct.email, password, fetcher);
  // The month's credit count stays, so deleting data can't be used to refill free credits.
  await env.DB.batch([
    ...['cards', 'decks', 'ai_cache', 'billing'].map(table => env.DB.prepare(`DELETE FROM ${table} WHERE user_id = ?`).bind(userId)),
    env.DB.prepare("UPDATE users SET tier = 'free', tier_expires_at = NULL WHERE user_id = ?").bind(userId),
  ]);
  await removeAccount(env, userId);
  return { ok: true };
}
