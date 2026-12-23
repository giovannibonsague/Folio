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

-- ── Sign-in (replaces Firebase Auth) ──
-- Accounts moved over from Firebase keep their Firebase uid as user_id, so all their data lines up.
CREATE TABLE IF NOT EXISTS accounts (
  user_id    TEXT PRIMARY KEY,
  email      TEXT NOT NULL UNIQUE COLLATE NOCASE,
  name       TEXT,
  pw_hash    TEXT NOT NULL,          -- PBKDF2-SHA256, hex
  pw_salt    TEXT NOT NULL,          -- hex
  pw_iter    INTEGER NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT PRIMARY KEY,       -- SHA-256 of the token; the token itself is never stored
  user_id    TEXT NOT NULL,
  expires_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS sessions_user ON sessions (user_id);
-- Accounts the user deleted. Their old Firebase sign-in may still exist, so this stops it from being moved over again.
CREATE TABLE IF NOT EXISTS deleted_accounts (
  user_id    TEXT PRIMARY KEY,
  email      TEXT NOT NULL COLLATE NOCASE,
  deleted_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS deleted_accounts_email ON deleted_accounts (email);
-- Password reset codes: one per account, hashed, single use.
CREATE TABLE IF NOT EXISTS reset_codes (
  user_id     TEXT PRIMARY KEY,
  code_hash   TEXT NOT NULL,
  secure_hash TEXT NOT NULL,          -- for "Secure my account" in the email
  expires_at  INTEGER NOT NULL,
  attempts    INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS resets (
  token_hash TEXT PRIMARY KEY,
  user_id    TEXT NOT NULL,
  expires_at INTEGER NOT NULL
);

-- ── User data (replaces the Realtime Database users/{uid} tree) ──
-- One row per small subtree, e.g. "notes/<id>" or "annotations/<file>/<page>"; value is JSON.
CREATE TABLE IF NOT EXISTS data (
  user_id TEXT NOT NULL,
  path    TEXT NOT NULL,
  value   TEXT NOT NULL,
  PRIMARY KEY (user_id, path)
);

-- Uncaught browser errors, reported by js/errors.js. No user_id: most crashes happen before sign-in
-- finishes or on pages with no session at all, and knowing who makes it inconsistent with no one.
CREATE TABLE IF NOT EXISTS client_errors (
  id         TEXT PRIMARY KEY,
  created_at INTEGER NOT NULL,
  message    TEXT NOT NULL,
  stack      TEXT,
  url        TEXT,
  user_agent TEXT
);
CREATE INDEX IF NOT EXISTS client_errors_created ON client_errors (created_at);

-- ── One-time copy of an account's old Firebase data ──
CREATE TABLE IF NOT EXISTS imports (
  user_id       TEXT PRIMARY KEY,
  refresh_token TEXT,                -- Firebase refresh token, deleted as soon as the copy finishes
  stage         TEXT NOT NULL,       -- 'nodes' | 'files' | 'done'
  queue         TEXT NOT NULL,       -- JSON list of what is left at this stage
  current       TEXT,                -- JSON state of a file being copied in parts
  skipped       TEXT NOT NULL DEFAULT '{}', -- {skipped: [paths left behind], fails: {fileId: count}}
  lock_until    INTEGER NOT NULL DEFAULT 0,  -- stops two tabs copying at once
  updated_at    INTEGER NOT NULL
);
