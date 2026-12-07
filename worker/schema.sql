-- Server-owned data. Users can never write these tables directly.
CREATE TABLE IF NOT EXISTS users (
  user_id         TEXT PRIMARY KEY,
  tier            TEXT NOT NULL DEFAULT 'free' CHECK (tier IN ('free','pro','ultra')),
  tier_expires_at INTEGER,            -- ms; NULL = no expiry
  period_anchor   INTEGER NOT NULL    -- ms; monthly quota resets on this day of the month
);
CREATE TABLE IF NOT EXISTS user_ai_usage (
  user_id              TEXT NOT NULL,
  billing_period_start INTEGER NOT NULL,
  requests_used        INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (user_id, billing_period_start)
);
CREATE TABLE IF NOT EXISTS rate_windows (
  bucket TEXT PRIMARY KEY,
  hits   INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS ai_cache (
  cache_key  TEXT PRIMARY KEY,
  user_id    TEXT NOT NULL,
  result     TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS decks (
  id          TEXT PRIMARY KEY,
  user_id     TEXT NOT NULL,
  name        TEXT NOT NULL,
  document_id TEXT,
  created_at  INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS decks_user ON decks (user_id);
CREATE TABLE IF NOT EXISTS cards (
  id         TEXT PRIMARY KEY,
  deck_id    TEXT NOT NULL,
  user_id    TEXT NOT NULL,
  front      TEXT NOT NULL,
  back       TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  UNIQUE (deck_id, front)
);
CREATE TABLE IF NOT EXISTS billing (
  user_id         TEXT PRIMARY KEY,
  customer_id     TEXT,
  subscription_id TEXT,
  synced_tier     TEXT               -- plan last copied into the Firebase storage allowance
);
CREATE TABLE IF NOT EXISTS objects (
  user_id    TEXT NOT NULL,
  id         TEXT NOT NULL,
  bytes      INTEGER NOT NULL,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (user_id, id)
);
