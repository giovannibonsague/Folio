# Fabliau AI backend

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

Paying customers are upgraded automatically by the Stripe webhook (below).

## Checkout (Stripe)
1. Update the database tables: `npx wrangler d1 execute folio-ai --remote --file=schema.sql`
2. In Stripe (start in test mode) create products Pro ($4 monthly, $25 yearly) and Ultra ($9 monthly,
   $70 yearly). Put the four `price_...` IDs in `wrangler.toml`.
3. Turn on the customer portal (Settings > Billing > Customer portal) and allow switching between these prices.
4. Add a webhook endpoint `https://YOUR-WORKER/api/billing/webhook` for `checkout.session.completed`,
   `customer.subscription.created`, `customer.subscription.updated` and `customer.subscription.deleted`.
5. `npx wrangler secret put STRIPE_SECRET_KEY` and `npx wrangler secret put STRIPE_WEBHOOK_SECRET`
6. `npx wrangler deploy`, then test a purchase with Stripe's test card before switching to live keys.

## Document storage (Cloudflare R2)
Documents are stored in an R2 bucket through the Worker (no base64 overhead, no download fees).
Create the bucket **before** deploying, uncomment `[[r2_buckets]]` in `wrangler.toml`, then re-run the schema and deploy:

    npx wrangler r2 bucket create folio-files
    npx wrangler d1 execute folio-ai --remote --file=schema.sql
    npx wrangler deploy

Limits are enforced on the server: Free 40 MB, Pro 1 GB, Ultra 5 GB, up to 100 MB per file.
Until the bucket exists the app keeps using the old Firebase storage. Once it does, each account's
existing files move to R2 one at a time the next time it opens Fabliau, and the old copy is deleted only after the upload is confirmed.
Endpoints: `GET /api/files`, `PUT|GET|DELETE /api/files/:id` (GET supports `Range`).

## Storage limits for paid plans
The database rules in `../rules/database.rules.json` cap every account at 40 MB unless the Worker records a
larger allowance. To let it do that, create a key in Firebase console > Project settings > Service accounts,
run `npx wrangler secret put FIREBASE_SERVICE_ACCOUNT`, paste the whole JSON file at the prompt, and then
delete the downloaded file. Never commit it.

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
- `POST /api/billing/checkout` `{ plan, interval }`, `POST /api/billing/portal`, `POST /api/billing/webhook` (Stripe)
- `DELETE /api/account` (cancels billing and erases server data)
- `GET|POST /api/decks`, `DELETE /api/decks/:id`, `GET|POST /api/decks/:id/cards`

Errors are `{ error, message, upgrade? }`: 402 means an upgrade is needed, 429 means a limit that upgrading
won't lift right now (rate limit, daily safety cap, or Ultra's monthly cap).

## Tests
    npm test
