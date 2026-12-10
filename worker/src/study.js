/* © 2026 Fabliau. All rights reserved. Copying, modifying or redistributing this code or design without written permission is not allowed. */
import { ApiError, sha256 } from './util.js';
import { getAccount, usageView, rateLimit, globalLimit, reserve, refund, upgradeFor } from './quota.js';
import { assertCanCreate, createDeck, getDeck, addCards } from './decks.js';
import { callModel, MAX_CONTEXT, PROMPT_VERSION } from './ai.js';

const ACTIONS = ['generate_flashcards', 'summarize_section', 'generate_quiz', 'chat_document'];
const CACHED = ['generate_flashcards', 'summarize_section'];
const invalid = message => new ApiError(400, 'invalid_request', message);

function readInput(body, acct) {
  const { action, documentId, contextText, userQuery, targetCount, chunks, history } = body || {};
  if (!ACTIONS.includes(action)) throw invalid('Unknown action.');
  if (typeof documentId !== 'string' || !documentId || documentId.length > 128) throw invalid('Missing document.');
  const input = { action, documentId, query: '', history: '', count: 0, truncated: false, labels: new Set() };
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
    input.truncated = text.length > MAX_CONTEXT;
    input.text = text.slice(0, MAX_CONTEXT);
    if (action === 'generate_flashcards') input.count = Math.min(10, Math.max(3, Math.round(Number(targetCount) || 5)));
    if (action === 'generate_quiz') input.count = 5;
  }
  return input;
}

export async function study(env, userId, body, fetcher) {
  const db = env.DB;
  const acct = await getAccount(db, userId);
  await rateLimit(db, userId);
  const input = readInput(body, acct);

  // Check the deck before spending a credit.
  const wantsDeck = input.action === 'generate_flashcards';
  if (wantsDeck) {
    if (body.deckId) await getDeck(db, userId, body.deckId);
    else await assertCanCreate(db, acct);
  }

  let key = null, result = null, cached = false;
  if (CACHED.includes(input.action)) {
    key = await sha256(JSON.stringify([userId, input.documentId, input.action, await sha256(input.text), input.count, env.MODEL, PROMPT_VERSION]));
    const row = await db.prepare('SELECT result FROM ai_cache WHERE cache_key = ?').bind(key).first();
    if (row) { result = JSON.parse(row.result); cached = true; }
  }
  if (!cached) {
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
    // If saving fails here the result is cached, so retrying costs nothing.
    const deck = body.deckId ? await getDeck(db, userId, body.deckId) : await createDeck(db, acct, body.newDeckName, input.documentId);
    response.deck = { ...deck, added: await addCards(db, userId, deck.id, result) };
  }
  return response;
}
