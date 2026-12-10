/* © 2026 Fabliau. All rights reserved. Copying, modifying or redistributing this code or design without written permission is not allowed. */
import { ApiError } from './util.js';
import { verifyUser } from './auth.js';
import { getAccount, usageView, rateLimit } from './quota.js';
import { listDecks, createDeck, listCards, addCards, deleteDeck } from './decks.js';
import { study } from './study.js';
import { checkout, portal, webhook, deleteAccount } from './billing.js';
import { syncEntitlement } from './entitle.js';
import { listFiles, putFile, getFile, deleteFile } from './files.js';

const MAX_BODY = 200_000;

async function readJson(request) {
  const raw = await request.text();
  if (raw.length > MAX_BODY) throw new ApiError(413, 'too_large', 'That request is too large.');
  try { return JSON.parse(raw); } catch { throw new ApiError(400, 'invalid_request', 'Invalid request.'); }
}

export async function handle(request, env, fetcher = (...a) => fetch(...a)) {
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
    const path = new URL(request.url).pathname;
    // Stripe signs its calls itself; everything else needs a signed-in user.
    if (path === '/api/billing/webhook' && request.method === 'POST') return reply(200, await webhook(env, request, fetcher));
    const userId = await verifyUser(request, env, fetcher);
    const method = request.method, db = env.DB;
    if (path === '/api/ai/study' && method === 'POST') return reply(200, await study(env, userId, await readJson(request), fetcher));
    if (path === '/api/ai/usage' && method === 'GET') {
      const account = await getAccount(db, userId);
      // Plans changed by hand or lapsed since the last visit reach the storage rules here.
      await syncEntitlement(env, userId, account.tier, fetcher).catch(e => console.error(e));
      return reply(200, usageView(account));
    }
    if (path === '/api/billing/checkout' && method === 'POST') return reply(200, await checkout(env, userId, await readJson(request), fetcher));
    if (path === '/api/billing/portal' && method === 'POST') return reply(200, await portal(env, userId, fetcher));
    if (path === '/api/account' && method === 'DELETE') return reply(200, await deleteAccount(env, userId, fetcher));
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

export default { fetch: (request, env) => handle(request, env) };
