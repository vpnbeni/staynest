# StayNest API

Fastify + TypeScript + PostgreSQL. Redis holds the cache and rate-limit counters; a second Redis will hold the BullMQ queues.
This is phases 1–2 of the backend plan: the project skeleton, the full database schema, and the public listing endpoints.

## Run it locally

You need Node 20.6+ (22 recommended) and Docker (Docker Desktop, or `colima start`).

```bash
npm install                                # from the repo root; installs every workspace
cp apps/api/.env.example apps/api/.env     # already matches docker-compose.yml
npm run services:up                        # Postgres, Redis (cache), Redis (queue), Mailpit
npm run db:migrate
npm run db:seed                            # loads src/data/listings.json
npm run api:dev                            # http://127.0.0.1:4000, API docs at /docs
```

Point the web app at it later with `fetch('http://127.0.0.1:4000/v1/listings')` (CORS allows `http://localhost:5173`).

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
| GET | `/healthz`, `/readyz` | liveness, and readiness (Postgres + Redis) |

Every error looks like `{ "error": { "code": "VALIDATION_ERROR", "message": "...", "details": [...] } }`.
Money in the API is in rupees; the database stores integer paise.

## How it is put together

```
src/
  app.ts                 builds the Fastify app from its dependencies (tests pass in-memory fakes)
  server.ts              real dependencies, listen, graceful shutdown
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
- **Rate limiting:** global per IP, with counters in Redis so the limit holds across instances. If Redis is down, requests are let through. Set `TRUST_PROXY_HOPS=1` behind a load balancer.
- **Caching:** listing records are cached for 5 min and searches for 60 s. Bumping `listings:search:version` invalidates every cached search at once. Availability is always read fresh.
- **Time zones:** "today", check-in time and refund deadlines use the listing's `time_zone` (default `Asia/Kolkata`), not the server clock.

## Next phases

3. Auth: register, then a 6-digit OTP sent by SMTP (Mailpit locally), login, rotating refresh cookie, per-email login limits
4. Bookings with `Idempotency-Key`, the wishlist, and the BullMQ worker (expire holds, emails)
5. Switch the web app to the API
6. Razorpay orders, signature check, webhooks, refunds by policy
