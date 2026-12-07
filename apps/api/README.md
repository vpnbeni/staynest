# StayNest API

Fastify + TypeScript + PostgreSQL. Redis holds the cache and rate-limit counters; a second Redis will hold the BullMQ queues.
Done so far: phases 1–5 of the backend plan, i.e. the project skeleton, the database schema, the public listing endpoints, accounts (email + password, verified by an emailed code), bookings, the wishlist, a BullMQ worker, and the web app switched over to this API.

## Run it locally

You need Node 20.6+ (22 recommended) and Docker (Docker Desktop, or `colima start`).

```bash
npm install                                # from the repo root; installs every workspace
cp apps/api/.env.example apps/api/.env     # already matches docker-compose.yml
npm run services:up                        # Postgres, Redis (cache), Redis (queue), Mailpit
npm run db:migrate
npm run db:seed                            # loads src/data/listings.json
npm run api:dev                            # http://127.0.0.1:4000, API docs at /docs
npm run worker:dev                         # in a second terminal: sends emails, expires holds
```

Sign-up codes arrive in Mailpit at http://localhost:8025. Then `npm run dev` from the repo root starts the web app on http://localhost:5173; Vite proxies `/v1` to this API, so the browser sees one origin and the refresh cookie works.

## Tests

```bash
npm run api:test                           # API tests over listings.json in memory: no services needed
# Also check against real Postgres (the database is wiped first; its name must contain "test"):
docker compose exec postgres createdb -U staynest staynest_test
TEST_DATABASE_URL=postgres://staynest:staynest@127.0.0.1:5432/staynest_test npm run api:test
```

## Endpoints (v1)

| Method | Path | Notes |
|---|---|---|
| GET | `/v1/listings` | `q`, `type`, `guests`, `checkIn`+`checkOut` (only free listings), `sort`, `limit` (≤ 50), `cursor` |
| GET | `/v1/listings/facets` | types and cities for the filter dropdowns |
| GET | `/v1/listings/:id` | same shape as the web app's `Listing`, plus `currency` and `cancellationPolicy` |
| GET | `/v1/listings/:id/availability` | `from`, `to` (≤ 366 days): taken ranges only, never who booked |
| GET | `/v1/listings/:id/quote` | `checkIn`, `checkOut`, `guests`: price, or 422 with a readable reason |
| POST | `/v1/auth/register` | `email`, `password` (10–128 chars), `name` → 202, emails a 6-digit code |
| POST | `/v1/auth/resend-code` | `email` → 202 |
| POST | `/v1/auth/verify-email` | `email`, `code`, `password` → session |
| POST | `/v1/auth/login` | `email`, `password` → session |
| POST | `/v1/auth/refresh` | refresh cookie → new session and new cookie |
| POST | `/v1/auth/logout`, `/v1/auth/logout-all` | this browser / every device (the second needs a bearer token) |
| POST | `/v1/auth/forgot-password`, `/v1/auth/reset-password` | emailed code, then `email`, `code`, `newPassword` |
| GET | `/v1/me` | the signed-in user (bearer token) |
| POST | `/v1/bookings` | bearer token + `Idempotency-Key` header; `listingId`, `checkIn`, `checkOut`, `guests` → 201 (200 on a retry) |
| GET | `/v1/bookings`, `/v1/bookings/:id` | my bookings, newest first, `limit` + `cursor` |
| POST | `/v1/bookings/:id/cancel` | optional `reason`; refund follows the booking's policy |
| GET | `/v1/wishlist` | my saved stays with their card data |
| PUT / DELETE | `/v1/wishlist/:listingId` | save / remove (both safe to repeat) |
| POST | `/v1/wishlist/merge` | `listingIds` saved in the browser before sign-in |
| GET | `/healthz`, `/readyz` | liveness, and readiness (Postgres, cache Redis, queue Redis) |

Every error looks like `{ "error": { "code": "VALIDATION_ERROR", "message": "...", "details": [...] } }`.
Money in the API is in rupees; the database stores integer paise.

## How it is put together

```
src/
  app.ts                 builds the Fastify app from its dependencies (tests pass in-memory fakes)
  server.ts              real dependencies, listen, graceful shutdown
  worker.ts              the BullMQ worker process (run separately; scale it on its own)
  jobs/                  queue names and payloads, the producer the API uses, the job handlers
  config/env.ts          every setting, validated at start-up
  db/schema.ts           the whole data model (users, OTPs, refresh tokens, policies, listings, calendar,
                         bookings, payments, refunds, webhook events, wishlist)
  db/migrations/         SQL migrations: 0002 adds the no-overlap exclusion constraint
  db/seed.ts, seedData.ts
  lib/                   errors, cache (Redis, fails open), keyset cursors, money
  plugins/errorHandler.ts
  modules/<feature>/     routes (schemas) → service (rules) → repository (SQL)
```

- **Validation:** request and response schemas are the Zod schemas in `packages/shared`, the same package the web app imports. Unknown query keys are rejected.
- **Double bookings:** `listing_calendar` has `EXCLUDE USING gist (listing_id WITH =, daterange(check_in, check_out, '[)') WITH &&)`, so Postgres refuses overlapping stays even under concurrent requests. The check-out day stays free, as in the web app.
- **Cancellation policies:** `cancellation_policies` + `cancellation_policy_tiers` (hours before check-in → refund %). Each booking stores a snapshot of its policy. The refund rule is `computeRefund()` in `packages/shared`, with tests.
- **Auth:**
  - A session is a 15-minute access JWT (HS256), returned in the body and sent as `Authorization: Bearer`, plus a 30-day refresh token in an `httpOnly; SameSite=Strict` cookie scoped to `/v1/auth`. Keep the access token in memory, not in localStorage.
  - Every refresh issues a new refresh token. If a replaced token shows up again more than 10 s later, it was copied, so the whole session (all tokens from that sign-in) is revoked.
  - Passwords are hashed with argon2id. Codes are 6 digits, stored as an HMAC, valid for 10 minutes, dead after 5 wrong tries, at most 1 a minute and 5 an hour per account.
  - Register, resend and forgot-password give the same answer for every email, and a wrong password takes as long as an unknown email, so neither reveals who has an account. Confirming an email needs the code and the latest sign-up password, so someone who signs up with an address they don't own can never take the account.
  - Failed logins are counted per account (5 per 15 min) as well as per IP.
- **Bookings:**
  - The price is read fresh from the database (never the cache) and judged by the same `priceStay()` the quote uses, which runs the web app's own `checkStay()` rules.
  - The booking and its calendar nights are written in one transaction. If two guests race for the same nights, the database constraint lets one through and the other gets `409 DATES_UNAVAILABLE`.
  - `Idempotency-Key`: a retry with the same key and details returns the original booking (200, `Idempotent-Replayed: true`); the same key with different details is a 422.
  - Until Razorpay (Phase 6), bookings are confirmed at once (`BOOKING_REQUIRES_PAYMENT=false`). With it on, a booking starts as `pending_payment` and holds the dates for 15 minutes; a delayed job releases them if it is not paid.
  - Cancelling frees the nights and records the refund from the policy snapshot taken at booking time. Someone else's booking answers 404.
  - At most 10 new bookings per guest per 10 minutes.
- **Worker:** two queues on the noeviction Redis.
  - `email`: every email (codes, receipts), retried with backoff for about 30 minutes before it is parked as failed.
  - `bookings`: hold expiry, plus a sweep every 5 minutes that expires any hold a job missed and marks finished stays `completed`.
  - Every job is safe to run twice. Run more worker copies for more throughput.
- **Rate limiting:** global per IP, with counters in Redis so the limit holds across instances. If Redis is down, requests are let through. Set `TRUST_PROXY_HOPS=1` behind a load balancer.
- **Caching:** listing records are cached for 5 min and searches for 60 s. Bumping `listings:search:version` invalidates every cached search at once. Availability is always read fresh.
- **Time zones:** "today", check-in time and refund deadlines use the listing's `time_zone` (default `Asia/Kolkata`), not the server clock.

## Next phases

6. Razorpay orders, signature check, webhooks, refunds by policy
