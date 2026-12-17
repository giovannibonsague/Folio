/* © 2026 Fabliau. All rights reserved. Copying, modifying or redistributing this code or design without written permission is not allowed. */
import { ApiError } from './util.js';

export const TIERS = {
  free:  { limit: 10,  maxDecks: 3,        chat: false, chatChars: 0 },
  pro:   { limit: 150, maxDecks: Infinity, chat: true,  chatChars: 12000 },
  ultra: { limit: 300,  maxDecks: Infinity, chat: true,  chatChars: 24000 },
};
const PER_MINUTE = 10;
const NEXT = { free: 'pro', pro: 'ultra' };

export const upgradeFor = tier => NEXT[tier] ? { tier: NEXT[tier], url: 'pricing.html' } : null;

// Monthly anniversary of the anchor date; short months clamp to their last day.
function anniversary(anchor, monthsAfter) {
  const a = new Date(anchor);
  const y = a.getUTCFullYear(), m = a.getUTCMonth() + monthsAfter;
  const lastDay = new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
  return Date.UTC(y, m, Math.min(a.getUTCDate(), lastDay), a.getUTCHours(), a.getUTCMinutes(), a.getUTCSeconds());
}
export function billingPeriod(anchor, now = Date.now()) {
  const a = new Date(anchor), n = new Date(now);
  let months = (n.getUTCFullYear() - a.getUTCFullYear()) * 12 + n.getUTCMonth() - a.getUTCMonth();
  if (anniversary(anchor, months) > now) months--;
  months = Math.max(months, 0);
  return { start: anniversary(anchor, months), end: anniversary(anchor, months + 1) };
}

export async function getAccount(db, userId, now = Date.now()) {
  await db.prepare('INSERT OR IGNORE INTO users (user_id, period_anchor) VALUES (?, ?)').bind(userId, now).run();
  const row = await db.prepare('SELECT * FROM users WHERE user_id = ?').bind(userId).first();
  const expired = row.tier_expires_at !== null && row.tier_expires_at <= now;
  const tier = !expired && TIERS[row.tier] ? row.tier : 'free';
  const period = billingPeriod(row.period_anchor, now);
  const usage = await db.prepare('SELECT requests_used FROM user_ai_usage WHERE user_id = ? AND billing_period_start = ?')
    .bind(userId, period.start).first();
  return { userId, tier, plan: TIERS[tier], period, used: usage?.requests_used ?? 0 };
}
// What the app shows: a percentage, not a count. One credit is the unit behind it.
export const percentOf = (credits, limit) => Math.min(100, Math.round(credits / limit * 1000) / 10);
export const usageView = acct => ({
  tier: acct.tier, used: acct.used, limit: acct.plan.limit, resetsAt: acct.period.end,
  remaining: Math.max(acct.plan.limit - acct.used, 0),
  percent: percentOf(acct.used, acct.plan.limit), percentLeft: percentOf(Math.max(acct.plan.limit - acct.used, 0), acct.plan.limit),
  chat: acct.plan.chat, upgrade: upgradeFor(acct.tier),
});

async function hit(db, bucket) {
  const row = await db.prepare(
    'INSERT INTO rate_windows (bucket, hits) VALUES (?, 1) ON CONFLICT(bucket) DO UPDATE SET hits = hits + 1 RETURNING hits'
  ).bind(bucket).first();
  return row.hits;
}
export async function rateLimit(db, userId, now = Date.now()) {
  if (await hit(db, `u:${userId}:${Math.floor(now / 60000)}`) > PER_MINUTE)
    throw new ApiError(429, 'rate_limited', 'Too many requests. Wait a minute and try again.', { retryAfter: 60 });
}
export async function globalLimit(db, env, now = Date.now()) {
  const max = Number(env.DAILY_GLOBAL_LIMIT || 2000);
  if (await hit(db, `g:${Math.floor(now / 86400000)}`) > max)
    throw new ApiError(429, 'service_busy', 'AI Study has reached its daily limit. Try again tomorrow.');
}

// Atomically takes credits, so parallel requests cannot overshoot the cap.
export async function reserve(db, acct, amount = 1) {
  await db.prepare('INSERT OR IGNORE INTO user_ai_usage (user_id, billing_period_start) VALUES (?, ?)')
    .bind(acct.userId, acct.period.start).run();
  const row = await db.prepare(
    'UPDATE user_ai_usage SET requests_used = requests_used + ? WHERE user_id = ? AND billing_period_start = ? AND requests_used + ? <= ? RETURNING requests_used'
  ).bind(amount, acct.userId, acct.period.start, amount, acct.plan.limit).first();
  if (!row) {
    const up = upgradeFor(acct.tier);
    throw new ApiError(up ? 402 : 429, 'quota_exceeded',
      'You have used all of your AI for this month (100%).', { usage: { ...usageView(acct), used: acct.plan.limit }, upgrade: up });
  }
  acct.used = row.requests_used;
}
export async function refund(db, acct, amount = 1) {
  await db.prepare('UPDATE user_ai_usage SET requests_used = MAX(requests_used - ?, 0) WHERE user_id = ? AND billing_period_start = ?')
    .bind(amount, acct.userId, acct.period.start).run();
  acct.used = Math.max(acct.used - amount, 0);
}
