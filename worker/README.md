# Fabliau server

One Cloudflare Worker runs all of Fabliau on https://fabliau.app: it serves the website (the files in the folder
above this one), and under `/api/` it handles sign-in, each user's data (D1), documents (R2), plan limits,
AI study (OpenAI), flashcard decks and Stripe checkout. Firebase is no longer used, except to move old accounts over.

## Going live on Cloudflare (moving off GitHub Pages and Firebase)
Run inside `worker/` on your PC, in this order:

    npx wrangler login
    npx wrangler r2 bucket create folio-files                       # done 2026-12-10
    npx wrangler d1 execute folio-ai --remote --file=schema.sql     # done 2026-12-10 (safe to re-run)
    npx wrangler deploy                                             # site + API on fabliau.app

Password reset emails are sent with Resend (free plan): add `fabliau.app` at resend.com/domains with the DNS
records it shows, create an API key, then `npx wrangler secret put RESEND_API_KEY` and `npx wrangler deploy`.

Then:
1. Open https://fabliau.app and sign in with your old account. The first sign-in checks the password against
   Firebase once, keeps the same user ID, and copies the library over (documents go to R2) while a bar shows progress.
2. In Stripe, change the webhook endpoint to `https://fabliau.app/api/billing/webhook` (same secret) and update
   any Stripe URLs that point at GitHub Pages.
3. Send old visitors to the new site: replace the GitHub Pages site with a redirect page, or turn Pages off.
4. Leave the Firebase project running (Spark plan, nothing to pay) until old accounts have moved. Each account is
   copied the first time it signs in here; afterwards Firebase isn't touched for it. Nothing is deleted from Firebase.

### How old accounts move over
- Sign-in: an email that isn't in D1 yet is checked with Firebase's public sign-in API. If the password matches,
  the account is created here with the same uid and the password is stored as a PBKDF2 hash. From then on
  Firebase isn't asked again.
- Data: the app then calls `POST /api/import` repeatedly. Each call copies one node or one document (big
  documents in 5.4 MB parts) using the user's own Firebase sign-in, so no admin key is needed. The Firebase refresh
  token is deleted as soon as the copy finishes. Items that can't be copied (a drawing page over 1.9 MB, a document
  with missing pieces) are left in Firebase and listed in `imports.skipped`.
- Forgotten passwords before moving: the reset page asks Firebase to send its own link; the new password then
  works here on the next sign-in.
- Signing up with an email that still only exists in Firebase is refused ("sign in instead").

## Test locally
    npx wrangler d1 execute folio-ai --local --file=schema.sql
    npx wrangler dev        # http://localhost:8787 serves the site and the API, with local D1 and R2

Put `FIREBASE_API_KEY=""` in `.dev.vars` so local sign-ins never reach the real Firebase accounts.

## Give an account Pro or Ultra (until checkout exists)
Find the user ID with `npx wrangler d1 execute folio-ai --remote --command "SELECT user_id FROM accounts WHERE email='THEIR_EMAIL'"`. The account must have opened AI Study once.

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

## Documents (Cloudflare R2)
Documents are stored in the R2 bucket `folio-files` through the Worker (no base64 overhead, no download fees).
Endpoints: `GET /api/files`, `PUT|GET|DELETE /api/files/:id` (GET supports `Range`).

## PDF export of documents (Browser Rendering)

`POST /api/pdf` turns a document the user wrote (Documents page) into a PDF with Cloudflare Browser Rendering. Pro and Ultra only; the Worker checks the plan, so the browser can't skip it. The `[browser]` binding in `wrangler.toml` is all it needs: no package and no secret. Deploy as usual with `npx wrangler deploy`. Check Browser Rendering's usage limits on your Cloudflare plan in the dashboard. If the binding is missing the route answers 501 and the page shows an error instead of a file.

## Storage limits
Free 40 MB, Pro 1 GB, Ultra 5 GB, up to 100 MB per file. Documents in R2 and everything else the user saves
(notes, highlights, drawings, flashcards) count together. `TOTAL_STORAGE_BYTES` caps all users together.

## Limits
| | Free | Pro | Ultra |
|---|---|---|---|
| AI actions per month | 10 | 150 | 300 |
| Flashcard decks | 3 | unlimited | unlimited |
| Chat / Explain | no | up to 12,000 characters of context | up to 24,000 |

All plans: 10 requests a minute. `DAILY_GLOBAL_LIMIT` caps total daily AI calls across all users.

## API
- `POST /api/auth/signup|login|logout`, `GET /api/auth/me`, `POST /api/auth/profile|verify`
- `POST /api/auth/reset` `{ email }`, `POST /api/auth/reset/confirm` `{ token, password }`
- `POST /api/db` `{ op: get|set|update|remove, path, value }` (paths under the user's own tree, e.g. `notes/<id>`)
- `POST /api/import` (copies the next piece of an old Firebase account)
- `POST /api/ai/study` with `{ action, documentId, contextText, userQuery, targetCount, deckId | newDeckName, chunks }`
- `GET /api/ai/usage`
- `POST /api/billing/checkout` `{ plan, interval }`, `POST /api/billing/portal`, `POST /api/billing/webhook` (Stripe)
- `DELETE /api/account` `{ password }` (cancels billing and erases files, data and the sign-in)
- `GET|POST /api/decks`, `DELETE /api/decks/:id`, `GET|POST /api/decks/:id/cards`
- `POST /api/pdf` `{ title, html, paper: letter|a4 }` returns a PDF (Pro and Ultra)

Errors are `{ error, message, upgrade? }`: 402 means an upgrade is needed, 429 means a limit that upgrading
won't lift right now (rate limit, daily safety cap, or Ultra's monthly cap).

## Tests
    npm test
