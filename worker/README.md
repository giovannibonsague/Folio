# Folio AI backend

A Cloudflare Worker with a D1 database. It checks the Firebase sign-in token on every request,
enforces plan limits, calls OpenAI and stores flashcard decks.

## Deploy
Run these inside `worker/` (needs Node 22+ and a Cloudflare account).

    npx wrangler login
    npx wrangler d1 create folio-ai            # copy the database_id into wrangler.toml
    npx wrangler d1 execute folio-ai --remote --file=schema.sql
    npx wrangler secret put OPENAI_API_KEY     # paste the key only at this prompt
    npx wrangler deploy

Then put the printed Worker URL in `../js/ai-config.js`.

Also set a monthly spending limit or budget alert in your OpenAI account.

## Test locally against the deployed Worker
Add `http://localhost:8000` to `ALLOWED_ORIGINS` in `wrangler.toml`, deploy, then run
`python -m http.server` in the project root. Remove it again before launch.

## Give an account Pro or Ultra (until checkout exists)
The user ID is the "User UID" in Firebase console > Authentication. The account must have opened AI Study once.

    npx wrangler d1 execute folio-ai --remote --command "UPDATE users SET tier='pro' WHERE user_id='THE_UID'"

When checkout is added, its server-side webhook should set `tier`, `tier_expires_at` and
`period_anchor` (subscription start, in milliseconds).

## Limits
| | Free | Pro | Ultra |
|---|---|---|---|
| AI actions per month | 5 | 100 | 500 |
| Flashcard decks | 3 | unlimited | unlimited |
| Chat / Explain | no | up to 12,000 characters of context | up to 24,000 |

All plans: 10 requests a minute. `DAILY_GLOBAL_LIMIT` caps total daily AI calls across all users.

## API
- `POST /api/ai/study` with `{ action, documentId, contextText, userQuery, targetCount, deckId | newDeckName, chunks }`
- `GET /api/ai/usage`
- `GET|POST /api/decks`, `DELETE /api/decks/:id`, `GET|POST /api/decks/:id/cards`

Errors are `{ error, message, upgrade? }`: 402 means an upgrade is needed, 429 means a limit that upgrading
won't lift right now (rate limit, daily safety cap, or Ultra's monthly cap).

## Tests
    npm test
