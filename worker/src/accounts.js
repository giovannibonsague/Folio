/* © 2026 Fabliau. All rights reserved. Copying, modifying or redistributing this code or design without written permission is not allowed. */
// Email and password accounts, sessions and password resets (replaces Firebase Auth).
import { ApiError, sha256 } from './util.js';
import { firebaseSignIn, firebaseEmailTaken, firebaseSendReset, startImport, importPending } from './legacy.js';

const DAY = 86400000;
const SESSION_DAYS = 30;
const ITERATIONS = 100000; // the most PBKDF2 rounds Workers allows
const EMAIL = /^[^\s@]{1,64}@[^\s@]{1,255}\.[^\s@]{2,}$/;

const hex = buf => [...new Uint8Array(buf)].map(b => b.toString(16).padStart(2, '0')).join('');
const unhex = s => Uint8Array.from(s.match(/../g), h => parseInt(h, 16));
const randomToken = () => btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(32)))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

async function derive(password, salt, iterations) {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(password), 'PBKDF2', false, ['deriveBits']);
  return hex(await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations }, key, 256));
}
export async function hashPassword(password) {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  return { pw_hash: await derive(password, salt, ITERATIONS), pw_salt: hex(salt), pw_iter: ITERATIONS };
}
async function passwordMatches(row, password) {
  const got = await derive(password, unhex(row.pw_salt), row.pw_iter);
  let diff = got.length ^ row.pw_hash.length;
  for (let i = 0; i < got.length; i++) diff |= got.charCodeAt(i) ^ row.pw_hash.charCodeAt(i);
  return diff === 0;
}

const cleanEmail = e => {
  const email = String(e || '').trim();
  if (!EMAIL.test(email)) throw new ApiError(400, 'invalid_email', 'Enter a valid email address.');
  return email;
};
const checkPassword = p => {
  if (typeof p !== 'string' || p.length < 6) throw new ApiError(400, 'weak_password', 'Passwords need at least 6 characters.');
  if (p.length > 200) throw new ApiError(400, 'weak_password', 'That password is too long.');
  return p;
};
const cleanName = n => String(n || '').trim().slice(0, 80);

async function hit(db, bucket) {
  return (await db.prepare('INSERT INTO rate_windows (bucket, hits) VALUES (?, 1) ON CONFLICT(bucket) DO UPDATE SET hits = hits + 1 RETURNING hits').bind(bucket).first()).hits;
}
// Guards password guessing: per email and per address, per hour.
async function limitTries(db, request, email, now) {
  const hour = Math.floor(now / 3600000), ip = request.headers.get('cf-connecting-ip') || 'unknown';
  if (await hit(db, `login:e:${email.toLowerCase()}:${hour}`) > 20 || await hit(db, `login:ip:${ip}:${hour}`) > 100)
    throw new ApiError(429, 'too_many_attempts', 'Too many attempts. Try again in an hour.');
}

async function newSession(db, userId, now) {
  const token = randomToken();
  await db.prepare('INSERT INTO sessions (token_hash, user_id, expires_at) VALUES (?, ?, ?)').bind(await sha256(token), userId, now + SESSION_DAYS * DAY).run();
  return token;
}
const view = (row, importing) => ({ uid: row.user_id, email: row.email, displayName: row.name || null, importing: !!importing });
async function signedIn(env, row, now) {
  return { token: await newSession(env.DB, row.user_id, now), user: view(row, await importPending(env.DB, row.user_id)) };
}

// An account that only exists in Firebase so far is created here with the same uid, then its data is copied over.
async function adoptLegacy(env, found, password, now) {
  const row = { user_id: found.localId, email: found.email, name: found.displayName || null, ...(await hashPassword(password)), created_at: now };
  await env.DB.prepare('INSERT OR IGNORE INTO accounts (user_id, email, name, pw_hash, pw_salt, pw_iter, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
    .bind(row.user_id, row.email, row.name, row.pw_hash, row.pw_salt, row.pw_iter, row.created_at).run();
  await startImport(env.DB, row.user_id, found.refreshToken, now);
  return row;
}

export async function signup(env, request, body, fetcher, now = Date.now()) {
  const email = cleanEmail(body.email), password = checkPassword(body.password), name = cleanName(body.name);
  await limitTries(env.DB, request, email, now);
  if (await env.DB.prepare('SELECT 1 FROM accounts WHERE email = ?').bind(email).first())
    throw new ApiError(409, 'email_taken', 'That email already has an account. Sign in instead.');
  // Someone signing up again with their old Firebase account and password is simply signed in.
  const legacy = await firebaseSignIn(env, email, password, fetcher);
  if (legacy) return signedIn(env, await adoptLegacy(env, legacy, password, now), now);
  if (await firebaseEmailTaken(env, email, fetcher))
    throw new ApiError(409, 'email_taken', 'That email already has an account. Sign in instead.');
  const row = { user_id: crypto.randomUUID().replace(/-/g, '').slice(0, 28), email, name: name || null, ...(await hashPassword(password)), created_at: now };
  await env.DB.prepare('INSERT INTO accounts (user_id, email, name, pw_hash, pw_salt, pw_iter, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
    .bind(row.user_id, row.email, row.name, row.pw_hash, row.pw_salt, row.pw_iter, row.created_at).run();
  return signedIn(env, row, now);
}

export async function login(env, request, body, fetcher, now = Date.now()) {
  const email = cleanEmail(body.email), password = String(body.password || '');
  await limitTries(env.DB, request, email, now);
  const wrong = new ApiError(400, 'wrong_password', 'Email or password is incorrect.');
  const row = await env.DB.prepare('SELECT * FROM accounts WHERE email = ?').bind(email).first();
  if (row) {
    if (!(await passwordMatches(row, password))) throw wrong;
    return signedIn(env, row, now);
  }
  const legacy = await firebaseSignIn(env, email, password, fetcher);
  if (!legacy) throw wrong;
  return signedIn(env, await adoptLegacy(env, legacy, password, now), now);
}

// Returns the signed-in user id, or throws 401.
export async function verifyUser(request, env, now = Date.now()) {
  const token = /^Bearer (.+)$/.exec(request.headers.get('authorization') || '')?.[1];
  if (!token) throw new ApiError(401, 'unauthorized', 'Please sign in again.');
  const hash = await sha256(token);
  const row = await env.DB.prepare('SELECT user_id, expires_at FROM sessions WHERE token_hash = ?').bind(hash).first();
  if (!row || row.expires_at <= now) throw new ApiError(401, 'unauthorized', 'Please sign in again.');
  // Sliding expiry: renewed at most once a day.
  if (row.expires_at - now < (SESSION_DAYS - 1) * DAY)
    await env.DB.prepare('UPDATE sessions SET expires_at = ? WHERE token_hash = ?').bind(now + SESSION_DAYS * DAY, hash).run();
  return row.user_id;
}

export async function me(env, userId) {
  const row = await env.DB.prepare('SELECT * FROM accounts WHERE user_id = ?').bind(userId).first();
  if (!row) throw new ApiError(401, 'unauthorized', 'Please sign in again.');
  return { user: view(row, await importPending(env.DB, userId)) };
}
export async function logout(env, request) {
  const token = /^Bearer (.+)$/.exec(request.headers.get('authorization') || '')?.[1];
  if (token) await env.DB.prepare('DELETE FROM sessions WHERE token_hash = ?').bind(await sha256(token)).run();
  return { ok: true };
}
export async function setProfile(env, userId, body) {
  await env.DB.prepare('UPDATE accounts SET name = ? WHERE user_id = ?').bind(cleanName(body.displayName) || null, userId).run();
  return me(env, userId);
}
export async function confirmPassword(env, userId, password) {
  const row = await env.DB.prepare('SELECT * FROM accounts WHERE user_id = ?').bind(userId).first();
  if (!row || !(await passwordMatches(row, String(password || '')))) throw new ApiError(403, 'wrong_password', "That password isn't right.");
  return { ok: true };
}

export async function requestReset(env, request, body, fetcher, now = Date.now()) {
  const email = cleanEmail(body.email);
  await limitTries(env.DB, request, email, now);
  const row = await env.DB.prepare('SELECT * FROM accounts WHERE email = ?').bind(email).first();
  if (!row) {
    // Not moved over yet: Firebase sends its own link, and the new password works here on the next sign-in.
    await firebaseSendReset(env, email, fetcher).catch(e => console.error('Firebase reset failed', e));
    return { ok: true };
  }
  if (!env.EMAIL) throw new ApiError(503, 'email_unavailable', "Password reset emails aren't set up yet. Contact support.");
  const token = randomToken();
  await env.DB.prepare('INSERT INTO resets (token_hash, user_id, expires_at) VALUES (?, ?, ?)').bind(await sha256(token), row.user_id, now + 3600000).run();
  const link = `${env.SITE_URL}/reset.html?token=${token}`;
  try {
    await env.EMAIL.send({
      to: row.email, from: { email: env.EMAIL_FROM || `no-reply@${new URL(env.SITE_URL).hostname}`, name: 'Fabliau' },
      subject: 'Reset your Fabliau password',
      text: `Someone asked to reset the password for your Fabliau account.\n\nChoose a new password here (the link works for 1 hour):\n${link}\n\nIf this wasn't you, ignore this email.`,
      html: `<p>Someone asked to reset the password for your Fabliau account.</p><p><a href="${link}">Choose a new password</a> (the link works for 1 hour).</p><p>If this wasn't you, ignore this email.</p>`,
    });
  } catch (e) {
    console.error('Reset email failed', e.code, e.message);
    throw new ApiError(503, 'email_failed', "The reset email couldn't be sent. Try again later.");
  }
  return { ok: true };
}
export async function confirmReset(env, body, now = Date.now()) {
  const password = checkPassword(body.password);
  const hash = await sha256(String(body.token || ''));
  const row = await env.DB.prepare('SELECT * FROM resets WHERE token_hash = ?').bind(hash).first();
  if (!row || row.expires_at <= now) throw new ApiError(400, 'link_expired', 'This reset link has expired. Ask for a new one.');
  const pw = await hashPassword(password);
  await env.DB.batch([
    env.DB.prepare('UPDATE accounts SET pw_hash = ?, pw_salt = ?, pw_iter = ? WHERE user_id = ?').bind(pw.pw_hash, pw.pw_salt, pw.pw_iter, row.user_id),
    env.DB.prepare('DELETE FROM resets WHERE user_id = ?').bind(row.user_id),
    env.DB.prepare('DELETE FROM sessions WHERE user_id = ?').bind(row.user_id),
  ]);
  return { ok: true };
}

// Removes the sign-in itself; called last when an account is deleted.
export async function removeAccount(env, userId) {
  await env.DB.batch(['data', 'imports', 'sessions', 'resets', 'accounts'].map(t => env.DB.prepare(`DELETE FROM ${t} WHERE user_id = ?`).bind(userId)));
}
