/* © 2026 Fabliau. All rights reserved. Copying, modifying or redistributing this code or design without written permission is not allowed. */
import { ApiError, sha256 } from './util.js';
import { getAccount, usageView, percentOf, rateLimit, globalLimit, reserve, refund, upgradeFor } from './quota.js';

// Flashcards: 10 cards (or fewer) cost 1 credit, so 43 cards cost 5. One request makes at most 200.
export const CARDS_PER_CREDIT = 10;
export const MAX_CARDS_PER_REQUEST = 200;
const MIN_CHARS_PER_BATCH = 500;
const creditsFor = cards => Math.max(1, Math.ceil(cards / CARDS_PER_CREDIT));
import { assertCanCreate, createDeck, getDeck, addCards } from './decks.js';
import { callModel, MAX_CONTEXT, PROMPT_VERSION } from './ai.js';

const ACTIONS = ['generate_flashcards', 'summarize_section', 'generate_quiz', 'chat_document', 'map_book'];
// Chat about one flashcard. Every plan has it; each message costs 1 credit like any other AI action.
const MAX_DECK_CONTEXT_CARDS = 40;
// Book map: each piece (one chapter or about 12,000 characters) gets a short summary. 10 new pieces cost 1 credit.
export const PIECES_PER_CREDIT = 10;
export const MAX_PIECES_PER_REQUEST = 30;
const CACHED = ['generate_flashcards', 'summarize_section'];
const invalid = message => new ApiError(400, 'invalid_request', message);

function readInput(body, acct) {
  const { action, documentId, contextText, userQuery, targetCount, chunks, history } = body || {};
  if (!ACTIONS.includes(action)) throw invalid('Unknown action.');
  if (typeof documentId !== 'string' || !documentId || documentId.length > 128) throw invalid('Missing document.');
  const input = { action, documentId, query: '', history: '', count: 0, truncated: false, labels: new Set() };
  if (action === 'map_book') {
    if (!acct.plan.chat) throw new ApiError(402, 'upgrade_required', 'Mapping a book is included with Pro and Ultra.', { upgrade: upgradeFor(acct.tier) });
    const pieces = (Array.isArray(body.pieces) ? body.pieces : []).slice(0, MAX_PIECES_PER_REQUEST)
      .map(p => ({ label: String(p?.label || '').slice(0, 60), text: String(p?.text || '').trim().slice(0, MAX_CONTEXT) }))
      .filter(p => p.label && p.text.length >= 40);
    if (!pieces.length) throw invalid('Not enough readable text to map.');
    input.pieces = pieces;
    return input;
  }
  if (action === 'chat_document') {
    if (!acct.plan.chat) throw new ApiError(402, 'upgrade_required', 'Chat and Explain are included with Pro and Ultra.', { upgrade: upgradeFor(acct.tier) });
    input.query = String(userQuery || '').trim().slice(0, 1000);
    if (!input.query) throw invalid('Type a question first.');
    let text = '';
    for (const c of Array.isArray(chunks) ? chunks.slice(0, 60) : []) {
      const n = Number.isInteger(c?.slide) ? c.slide : c?.page;
      if (!Number.isInteger(n) || n < 1 || typeof c.text !== 'string' || !c.text.trim()) continue;
      const label = `[${Number.isInteger(c.slide) ? 'Slide' : 'Page'} ${n}]`;
      const room = acct.plan.chatChars - text.length - label.length - 3;
      if (room < 100) { input.truncated = true; break; }
      input.labels.add(label);
      text += `${label} ${c.text.trim().slice(0, room)}\n\n`;
    }
    if (!text) throw invalid('No readable text was found for this question.');
    input.text = text.trim();
    // A few recent turns, tightly capped, so follow-up questions make sense.
    input.history = (Array.isArray(history) ? history.slice(-6) : [])
      .filter(m => (m?.role === 'user' || m?.role === 'ai') && typeof m.text === 'string' && m.text.trim())
      .map(m => `${m.role === 'user' ? 'Reader' : 'Assistant'}: ${m.text.trim().slice(0, 600)}`)
      .join('\n').slice(-3000);
  } else {
    const text = String(contextText || '').trim();
    if (text.length < 40) throw invalid('Not enough text to work with. Pick a longer section.');
    let room = MAX_CONTEXT;
    if (action === 'generate_flashcards') {
      input.focus = String(body.focus || '').replace(/\s+/g, ' ').trim().slice(0, 500);
      const wanted = Math.min(MAX_CARDS_PER_REQUEST, Math.max(1, Math.round(Number(targetCount) || 5)));
      // Never more cards than the credits left can pay for.
      input.requested = wanted;
      input.count = Math.min(wanted, Math.max(acct.plan.limit - acct.used, 0) * CARDS_PER_CREDIT);
      room = MAX_CONTEXT * creditsFor(input.count);
    }
    input.truncated = text.length > room;
    input.text = text.slice(0, room);
    if (action === 'generate_quiz') input.count = 5;
  }
  return input;
}

export async function study(env, userId, body, fetcher) {
  const db = env.DB;
  const acct = await getAccount(db, userId);
  await rateLimit(db, userId);
  if (body?.action === 'chat_card') return chatCard(env, db, acct, userId, body, fetcher);
  const input = readInput(body, acct);

  // Check the deck before spending a credit.
  const wantsDeck = input.action === 'generate_flashcards';
  if (wantsDeck) {
    if (body.deckId) await getDeck(db, userId, body.deckId);
    else await assertCanCreate(db, acct);
  }

  if (input.action === 'map_book') return mapBook(env, db, acct, userId, input, fetcher);
  let key = null, result = null, cached = false;
  if (CACHED.includes(input.action)) {
    key = await sha256(JSON.stringify([userId, input.documentId, input.action, await sha256(input.text), input.count, env.MODEL, PROMPT_VERSION, ...(input.focus ? [input.focus] : [])]));
    const row = await db.prepare('SELECT result FROM ai_cache WHERE cache_key = ?').bind(key).first();
    if (row) { result = JSON.parse(row.result); cached = true; }
  }
  let cost = 1;
  if (!cached && wantsDeck) {
    if (input.count < 1) { await reserve(db, acct); throw new ApiError(429, 'quota_exceeded', 'You have used all of your AI for this month (100%).'); }
    cost = creditsFor(input.count);
    await reserve(db, acct, cost);
    try {
      result = await makeCards(env, db, input, fetcher);
    } catch (e) { await refund(db, acct, cost); throw e; }
    // Fewer cards than asked for (short text): pay only for what was delivered.
    const fair = creditsFor(result.length);
    if (fair < cost) { await refund(db, acct, cost - fair); cost = fair; }
    await db.prepare('INSERT OR REPLACE INTO ai_cache (cache_key, user_id, result, created_at) VALUES (?, ?, ?, ?)')
      .bind(key, userId, JSON.stringify(result), Date.now()).run();
  } else if (!cached) {
    await reserve(db, acct);
    try {
      await globalLimit(db, env);
      result = await callModel(env, input, fetcher);
    } catch (e) { await refund(db, acct); throw e; }
    if (key) await db.prepare('INSERT OR REPLACE INTO ai_cache (cache_key, user_id, result, created_at) VALUES (?, ?, ?, ?)')
      .bind(key, userId, JSON.stringify(result), Date.now()).run();
  }

  const response = { action: input.action, result, cached, truncated: input.truncated, usage: usageView(acct) };
  if (wantsDeck) {
    response.cost = cached ? 0 : cost;
    response.costPercent = cached ? 0 : percentOf(cost, acct.plan.limit);
    if (input.requested > input.count) response.cappedAt = input.count;
  }
  if (wantsDeck) {
    // If saving fails here the result is cached, so retrying costs nothing.
    const deck = body.deckId ? await getDeck(db, userId, body.deckId) : await createDeck(db, acct, body.newDeckName, input.documentId);
    response.deck = { ...deck, added: await addCards(db, userId, deck.id, result) };
  }
  return response;
}

// One question about one card. The Worker reads the card and its deck itself, so the browser cannot pass in other text.
async function chatCard(env, db, acct, userId, body, fetcher) {
  const query = String(body.userQuery || '').trim().slice(0, 1000);
  if (!query) throw invalid('Type a question first.');
  if (typeof body.deckId !== 'string' || typeof body.cardId !== 'string' || !body.deckId || !body.cardId) throw invalid('Missing card.');
  await getDeck(db, userId, body.deckId);
  const card = await db.prepare('SELECT id, front, back FROM cards WHERE id = ? AND deck_id = ? AND user_id = ?').bind(body.cardId, body.deckId, userId).first();
  if (!card) throw new ApiError(404, 'card_not_found', 'That card no longer exists.');
  const others = (await db.prepare('SELECT front, back FROM cards WHERE deck_id = ? AND id != ? ORDER BY created_at LIMIT ?')
    .bind(body.deckId, card.id, MAX_DECK_CONTEXT_CARDS).all()).results;
  const text = `Card being studied:\nFront: ${card.front}\nBack: ${card.back}\n\nOther cards in this deck:\n` +
    (others.map(c => `- ${c.front} = ${c.back}`).join('\n') || '(none)');
  const history = (Array.isArray(body.history) ? body.history.slice(-6) : [])
    .filter(m => (m?.role === 'user' || m?.role === 'ai') && typeof m.text === 'string' && m.text.trim())
    .map(m => `${m.role === 'user' ? 'Reader' : 'Assistant'}: ${m.text.trim().slice(0, 600)}`)
    .join('\n').slice(-3000);
  await reserve(db, acct);
  let result;
  try {
    await globalLimit(db, env);
    result = await callModel(env, { action: 'chat_card', text, query, history, labels: new Set() }, fetcher);
  } catch (e) { await refund(db, acct); throw e; }
  return { action: 'chat_card', result, cached: false, truncated: false, cost: 1, costPercent: percentOf(1, acct.plan.limit), usage: usageView(acct) };
}

// Splits the text into one piece per 10 cards, asks for the pieces in parallel (a few at a time)
// and joins the cards without repeats. A batch that fails is skipped; all failing is an error.
async function makeCards(env, db, input, fetcher) {
  const want = input.count;
  const batches = Math.max(1, Math.min(creditsFor(want), Math.floor(input.text.length / MIN_CHARS_PER_BATCH)));
  const size = Math.ceil(input.text.length / batches);
  const jobs = Array.from({ length: batches }, (_, i) => {
    const left = want - i * CARDS_PER_CREDIT;
    return { ...input, text: input.text.slice(i * size, (i + 1) * size), count: Math.min(CARDS_PER_CREDIT, left) };
  }).filter(j => j.count > 0 && j.text.trim());
  const out = [];
  let firstError = null;
  for (let i = 0; i < jobs.length; i += 4) {
    const settled = await Promise.allSettled(jobs.slice(i, i + 4).map(async j => { await globalLimit(db, env); return callModel(env, j, fetcher); }));
    for (const r of settled) { if (r.status === 'fulfilled') out.push(...r.value); else firstError ??= r.reason; }
  }
  const seen = new Set();
  const cards = out.filter(c => { const k = c.front.toLowerCase().replace(/\s+/g, ' '); if (seen.has(k)) return false; seen.add(k); return true; }).slice(0, want);
  if (!cards.length) throw firstError || new ApiError(502, 'ai_unavailable', 'The AI service did not respond. Your credit was not used.');
  return cards;
}

// Summarizes each piece once. Pieces already done for this user are free, so a retry or a second
// device costs nothing. Only the new pieces are charged, and pieces that fail are not.
async function mapBook(env, db, acct, userId, input, fetcher) {
  const keyOf = async p => sha256(JSON.stringify([userId, input.documentId, 'map_piece', await sha256(p.text), env.MODEL, PROMPT_VERSION]));
  const rows = [];
  for (const p of input.pieces) {
    const key = await keyOf(p);
    const hit = await db.prepare('SELECT result FROM ai_cache WHERE cache_key = ?').bind(key).first();
    rows.push({ p, key, summary: hit ? JSON.parse(hit.result) : null });
  }
  const todo = rows.filter(r => r.summary === null);
  let cost = Math.ceil(todo.length / PIECES_PER_CREDIT);
  if (todo.length) {
    await reserve(db, acct, cost);
    let firstError = null;
    try {
      for (let i = 0; i < todo.length; i += 5) {
        // Every model call counts toward the daily cap, not just the request.
        const settled = await Promise.allSettled(todo.slice(i, i + 5).map(async r => { await globalLimit(db, env); return callModel(env, { action: 'summarize_piece', documentId: input.documentId, text: r.p.text }, fetcher); }));
        settled.forEach((s, j) => { if (s.status === 'fulfilled') todo[i + j].summary = s.value; else firstError ??= s.reason; });
      }
    } catch (e) { await refund(db, acct, cost); throw e; }
    const done = todo.filter(r => r.summary !== null);
    if (!done.length) { await refund(db, acct, cost); throw firstError || new ApiError(502, 'ai_unavailable', 'The AI service did not respond. Your credit was not used.'); }
    const fair = Math.ceil(done.length / PIECES_PER_CREDIT);
    if (fair < cost) { await refund(db, acct, cost - fair); cost = fair; }
    for (const r of done)
      await db.prepare('INSERT OR REPLACE INTO ai_cache (cache_key, user_id, result, created_at) VALUES (?, ?, ?, ?)')
        .bind(r.key, userId, JSON.stringify(r.summary), Date.now()).run();
  } else cost = 0;
  const result = rows.filter(r => r.summary).map(r => ({ label: r.p.label, summary: r.summary }));
  return { action: 'map_book', result, missing: rows.length - result.length, cached: cost === 0, cost, costPercent: percentOf(cost, acct.plan.limit), usage: usageView(acct) };
}
