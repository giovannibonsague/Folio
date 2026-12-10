/* © 2026 Fabliau. All rights reserved. Copying, modifying or redistributing this code or design without written permission is not allowed. */
import { ApiError } from './util.js';
import { upgradeFor } from './quota.js';

const MAX_CARDS_PER_DECK = 500;
const deckLimit = acct => new ApiError(402, 'deck_limit',
  `The Free plan includes ${acct.plan.maxDecks} flashcard decks. Upgrade for unlimited decks.`, { upgrade: upgradeFor(acct.tier) });

export async function listDecks(db, userId) {
  return (await db.prepare(
    'SELECT d.id, d.name, d.document_id AS documentId, (SELECT COUNT(*) FROM cards c WHERE c.deck_id = d.id) AS count FROM decks d WHERE d.user_id = ? ORDER BY d.created_at DESC'
  ).bind(userId).all()).results;
}
export async function getDeck(db, userId, deckId) {
  const deck = await db.prepare('SELECT id, name, document_id AS documentId FROM decks WHERE id = ? AND user_id = ?')
    .bind(String(deckId), userId).first();
  if (!deck) throw new ApiError(404, 'deck_not_found', 'That deck no longer exists.');
  return deck;
}
export async function assertCanCreate(db, acct) {
  if (acct.plan.maxDecks === Infinity) return;
  const { n } = await db.prepare('SELECT COUNT(*) AS n FROM decks WHERE user_id = ?').bind(acct.userId).first();
  if (n >= acct.plan.maxDecks) throw deckLimit(acct);
}
export async function createDeck(db, acct, name, documentId) {
  const clean = String(name || '').trim().slice(0, 80) || 'Untitled deck';
  const id = crypto.randomUUID();
  const max = acct.plan.maxDecks === Infinity ? 1e9 : acct.plan.maxDecks;
  // The count check lives inside the INSERT so two requests cannot both slip past it.
  const res = await db.prepare(
    'INSERT INTO decks (id, user_id, name, document_id, created_at) SELECT ?, ?, ?, ?, ? WHERE (SELECT COUNT(*) FROM decks WHERE user_id = ?) < ?'
  ).bind(id, acct.userId, clean, documentId ? String(documentId).slice(0, 128) : null, Date.now(), acct.userId, max).run();
  if (!res.meta.changes) throw deckLimit(acct);
  return { id, name: clean, documentId: documentId || null };
}
export async function addCards(db, userId, deckId, cards) {
  await getDeck(db, userId, deckId);
  const { n } = await db.prepare('SELECT COUNT(*) AS n FROM cards WHERE deck_id = ?').bind(deckId).first();
  const clean = (Array.isArray(cards) ? cards : [])
    .map(c => ({ front: String(c?.front || '').trim().slice(0, 500), back: String(c?.back || '').trim().slice(0, 2000) }))
    .filter(c => c.front && c.back).slice(0, Math.max(MAX_CARDS_PER_DECK - n, 0));
  if (!clean.length) return 0;
  const now = Date.now();
  const results = await db.batch(clean.map((c, i) => db.prepare(
    'INSERT OR IGNORE INTO cards (id, deck_id, user_id, front, back, created_at) VALUES (?, ?, ?, ?, ?, ?)'
  ).bind(crypto.randomUUID(), deckId, userId, c.front, c.back, now + i)));
  return results.reduce((sum, r) => sum + r.meta.changes, 0);
}
export async function listCards(db, userId, deckId) {
  await getDeck(db, userId, deckId);
  return (await db.prepare('SELECT id, front, back FROM cards WHERE deck_id = ? ORDER BY created_at').bind(deckId).all()).results;
}
export async function deleteDeck(db, userId, deckId) {
  await getDeck(db, userId, deckId);
  await db.batch([
    db.prepare('DELETE FROM cards WHERE deck_id = ?').bind(deckId),
    db.prepare('DELETE FROM decks WHERE id = ?').bind(deckId),
  ]);
}
