/* © 2026 Fabliau. All rights reserved. Copying, modifying or redistributing this code or design without written permission is not allowed. */
import { ApiError } from './util.js';
import { verifyUser, signup, login, me, logout, setProfile, confirmPassword, requestReset, confirmReset, secureAccount } from './accounts.js';
import { handleData } from './data.js';
import { importStep } from './legacy.js';
import { getAccount, usageView, rateLimit } from './quota.js';
import { listDecks, createDeck, listCards, addCards, deleteDeck } from './decks.js';
import { study } from './study.js';
import { checkout, portal, webhook, deleteAccount } from './billing.js';
import { listFiles, putFile, getFile, deleteFile } from './files.js';
import { renderPdf } from './pdf.js';
import { cleanup } from './cleanup.js';
import { logClientError } from './errors.js';

const MAX_BODY = 200_000;
const MAX_DATA_BODY = 2_000_000; // a drawing page or pasted image in notes
const MAX_PDF_BODY = 2_000_000; // one document's HTML
const MAX_ERROR_BODY = 4_000; // a message and a stack trace, nothing more

async function readJson(request, max = MAX_BODY) {
  const raw = await request.text();
  if (raw.length > max) throw new ApiError(413, 'too_large', 'That request is too large.');
  try { return JSON.parse(raw); } catch { throw new ApiError(400, 'invalid_request', 'Invalid request.'); }
}

export async function handle(request, env, fetcher = (...a) => fetch(...a)) {
  const url = new URL(request.url);
  // The website itself is served from the same Worker; everything outside /api/ is a static file.
  if (!url.pathname.startsWith('/api/') && env.ASSETS) {
    // Exact file names only (the app links to login.html etc.), except that a folder address opens its index.html.
    if (url.pathname === '/') { url.pathname = '/welcome.html'; return env.ASSETS.fetch(new Request(url, request)); } // the home page; the app itself is /index.html
    if (url.pathname.endsWith('/')) { url.pathname += 'index.html'; return env.ASSETS.fetch(new Request(url, request)); }
    return env.ASSETS.fetch(request);
  }
  const origin = request.headers.get('origin') || '';
  const allowed = (env.ALLOWED_ORIGINS || '').split(',').map(s => s.trim());
  const cors = allowed.includes(origin) ? {
    'access-control-allow-origin': origin,
    'access-control-allow-headers': 'authorization, content-type, range',
    'access-control-allow-methods': 'GET, POST, PUT, DELETE, OPTIONS',
    'access-control-expose-headers': 'content-range, content-length, accept-ranges',
    vary: 'origin',
  } : {};
  const reply = (status, body) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store', ...cors } });
  if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });

  try {
    const path = url.pathname, method = request.method, db = env.DB;
    // Stripe signs its calls itself; signing in and resets need no session; everything else does.
    if (method === 'POST') {
      if (path === '/api/billing/webhook') return reply(200, await webhook(env, request, fetcher));
      if (path === '/api/auth/signup') return reply(200, await signup(env, request, await readJson(request), fetcher));
      if (path === '/api/auth/login') return reply(200, await login(env, request, await readJson(request), fetcher));
      if (path === '/api/auth/reset') return reply(200, await requestReset(env, request, await readJson(request), fetcher));
      if (path === '/api/auth/reset/confirm') return reply(200, await confirmReset(env, await readJson(request)));
      if (path === '/api/auth/reset/secure') return reply(200, await secureAccount(env, await readJson(request)));
      if (path === '/api/auth/logout') return reply(200, await logout(env, request));
      if (path === '/api/log-error') return reply(200, await logClientError(db, request, await readJson(request, MAX_ERROR_BODY)));
    }
    const userId = await verifyUser(request, env);
    if (path === '/api/auth/me' && method === 'GET') return reply(200, await me(env, userId));
    if (path === '/api/auth/profile' && method === 'POST') return reply(200, await setProfile(env, userId, await readJson(request)));
    if (path === '/api/auth/verify' && method === 'POST') return reply(200, await confirmPassword(env, userId, (await readJson(request)).password));
    if (path === '/api/import' && method === 'POST') return reply(200, await importStep(env, userId, fetcher));
    if (path === '/api/db' && method === 'POST') {
      const body = await readJson(request, MAX_DATA_BODY);
      return reply(200, await handleData(db, body.op === 'get' ? { userId } : await getAccount(db, userId), body));
    }
    if (path === '/api/pdf' && method === 'POST') {
      const account = await getAccount(db, userId);
      const res = await renderPdf(env, account, await readJson(request, MAX_PDF_BODY), () => rateLimit(db, userId));
      for (const [k, v] of Object.entries(cors)) res.headers.set(k, v);
      return res;
    }
    if (path === '/api/ai/study' && method === 'POST') return reply(200, await study(env, userId, await readJson(request), fetcher));
    if (path === '/api/ai/usage' && method === 'GET') {
      return reply(200, usageView(await getAccount(db, userId)));
    }
    if (path === '/api/billing/checkout' && method === 'POST') return reply(200, await checkout(env, userId, await readJson(request), fetcher));
    if (path === '/api/billing/portal' && method === 'POST') return reply(200, await portal(env, userId, fetcher));
    if (path === '/api/account' && method === 'DELETE') {
      const { password } = await readJson(request);
      await confirmPassword(env, userId, password);
      return reply(200, await deleteAccount(env, userId, fetcher, String(password)));
    }
    if (path === '/api/decks' && method === 'GET') return reply(200, { decks: await listDecks(db, userId) });
    if (path === '/api/decks' && method === 'POST') {
      const body = await readJson(request);
      return reply(201, await createDeck(db, await getAccount(db, userId), body.name, body.documentId));
    }
    if (path === '/api/files' && method === 'GET') return reply(200, await listFiles(env, await getAccount(db, userId)));
    const fm = /^\/api\/files\/([^/]{1,64})$/.exec(path);
    if (fm) {
      if (method === 'PUT') return reply(200, await putFile(env, await getAccount(db, userId), fm[1], request));
      if (method === 'GET') {
        const res = await getFile(env, userId, fm[1], request.headers.get('range'));
        for (const [k, v] of Object.entries(cors)) res.headers.set(k, v);
        return res;
      }
      if (method === 'DELETE') return reply(200, await deleteFile(env, userId, fm[1]));
    }
    const m = /^\/api\/decks\/([\w-]{1,64})(\/cards)?$/.exec(path);
    if (m) {
      const [, deckId, cards] = m;
      if (cards && method === 'GET') return reply(200, { cards: await listCards(db, userId, deckId) });
      if (cards && method === 'POST') {
        await rateLimit(db, userId);
        return reply(200, { added: await addCards(db, userId, deckId, (await readJson(request)).cards) });
      }
      if (!cards && method === 'DELETE') { await deleteDeck(db, userId, deckId); return reply(200, { ok: true }); }
    }
    throw new ApiError(404, 'not_found', 'Not found.');
  } catch (e) {
    if (e instanceof ApiError) return reply(e.status, e.body);
    console.error(e);
    return reply(500, { error: 'server_error', message: 'Something went wrong. Try again.' });
  }
}

export default {
  fetch: (request, env) => handle(request, env),
  // Daily, off the request path (see wrangler.toml [triggers]): clears expired sessions and reset codes,
  // the old AI result cache, and rate-limit counters whose window has long since closed.
  scheduled: (event, env, ctx) => ctx.waitUntil(cleanup(env.DB)),
};
