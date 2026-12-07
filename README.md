# StayNest

A small stay-booking app built with React and TypeScript, with its own API. Guests browse stays, filter and sort them, open one, pick dates, see the total price, sign up (confirmed by an emailed code), reserve, and find or cancel the booking on a Trips page. There is also a wishlist.

## 1. How to run

The web app reads everything from the API, so start the API first ([apps/api/README.md](apps/api/README.md) has the one-time setup: Docker services, migrate, seed):

```bash
npm install
npm run services:up && npm run api:dev   # API on http://127.0.0.1:4000
npm run worker:dev                       # second terminal: sends the emails (codes arrive in Mailpit, http://localhost:8025)
npm run dev                              # third terminal: http://localhost:5173 (use this host name, it is the one CORS allows)
npm test         # Vitest: data cleaning, booking rules, API client
npm run build    # type-check and production build
```

Node 20+. The listings come from `src/data/listings.json` (the file that was supplied, unchanged), which the API's seed script loads into Postgres.

- The web app calls `/v1/...` on its own origin. In development Vite proxies that to the API (`vite.config.ts`; set `API_PROXY_TARGET` to point elsewhere). Same origin matters because the refresh cookie is `SameSite=Strict` and scoped to `/v1/auth`.
- **Deploying:** the hosted frontend now needs the API. Once the API is deployed, add a rewrite of `/v1/(.*)` to it in `vercel.json`, *before* the catch-all rewrite to `index.html`.
- Shared types, Zod schemas and booking rules live in `packages/shared`, used by both the web app and the API. The sign-up form validates with the same schema the API does.

## 2. What I built, and why

I built the core booking path end to end before anything else: **browse → detail → pick dates → reserve → see it in Trips**. A small flow that works completely beats many half-done screens.

In build order:

1. **Clean the data first** (`src/data/parseListings.ts`). I read the JSON before writing UI and found these problems:
   | Problem | What I do |
   |---|---|
   | Price as `"₹2,500"` / `"2800 INR"` | Strip non-digits and read the number, then log a warning |
   | Price `null` (id 15) | Show the stay with "Price not available"; it cannot be booked |
   | `maxGuests: "4"` as a string | Convert to a number |
   | `rating: null` (ids 4, 18) | Show "New" instead of a fake 0 |
   | `reviewCount` missing (id 21) | Default to 0 |
   | `images: []` (id 6), `"not-a-url"` (id 11), or a broken image | Only keep http(s) URLs; show a "No photo" placeholder, also when an image fails to load |
   | Duplicate id 12, with different prices (2200 vs 3300) | Keep the first one, skip the copy, log a warning. Which price is right is a question for the data owner. |
   | Booked ranges that overlap, repeat or are unsorted (ids 8, 12, 13, 14, 28) | Drop invalid ranges, sort them, merge overlaps |

   The UI only sees the cleaned `Listing` type (`src/types.ts`), never raw JSON. Every fix is listed as a warning in the browser console.

2. **Booking rules as one pure function** (`src/lib/booking.ts` → `checkStay`). It checks: there is a price, dates are valid, check-in is not in the past, check-out is after check-in, the guest count fits, and there's no overlap with booked dates. It returns either `{ ok, nights, total }` or a reason the guest can read. It's tested without React.
   - **Assumption:** a booked range's `to` is the **check-out day**. So a new guest can check in on the day another checks out. The tests cover both edges.
   - Your own earlier bookings of a stay also block those dates.
3. **Pages and routes** (React Router): `/` Explore, `/listings/:id` detail, `/trips` trips + wishlist, and a 404 page.
4. **States:** loading skeletons, an error message if the data fails to load or parse, empty results with "Clear filters", unknown listing id, no trips yet.

### State management: what lives where, and why
- **API calls** all go through `src/api/client.ts` (typed wrappers in `src/api/endpoints.ts`). It turns the API's error envelope into an `ApiError` with a stable `code`, and handles the session (below). Each data hook cancels its request when the page moves on, so a slow, stale answer never overwrites a newer one.
- **Session** (`src/state/AuthContext.tsx`): the 15-minute access token lives only in memory, never in `localStorage`. On load the app swaps the httpOnly refresh cookie for a new token, so a reload keeps you signed in. When a call answers `TOKEN_EXPIRED`, the client refreshes once and retries. Only one refresh runs at a time, across tabs too (a Web Lock), because the API rotates the cookie on every use and treats a reused one as stolen.
- **Listings**: `src/hooks/useListings.ts`. Search is server-side with "Show more" paging (keyset cursors); the search box waits 250 ms after typing. The type dropdown comes from `/v1/listings/facets`.
- **Filters, sort, and the stay being booked** (dates, guests): in the **URL** (`useSearchParams`). They survive a refresh and the back button, a search can be shared as a link, and the chosen dates survive the trip to the sign-in page and back.
- **Bookings**: only on the server. The Trips page reads them from `/v1/bookings`. Reserve sends an `Idempotency-Key` made once per stay tried, so a double click or retry can't book twice. If someone else took the dates in the meantime, the panel reloads the calendar and says so.
- **Wishlist** (`src/state/WishlistContext.tsx`): signed out, it stays in `localStorage`; at sign-in it is merged into the account (`/v1/wishlist/merge`). Signed in, saves are optimistic and roll back with a notice if the API refuses.
- **Form fields**: local `useState`.

### Design system (`/design`)
- A small design system rather than one-off styles:
  - **Tokens** in `src/styles/tokens.css`: colours, brand gradient, type scale, 4px spacing scale, radii, shadows.
  - **Component classes** in `src/styles/components.css`.
- **Open `/design` in the app** to see every token and component rendered with the real code, so the page can't drift from the code.
- **Components**, all custom with no UI library:
  - `Button`
  - `Dropdown`: a popover list that closes on outside click and Escape, with `aria-expanded` and `role="listbox"`
  - `Stepper`: the round −/+ counter
  - `GuestPicker`
  - `DateRangeCalendar`
  - `ListingCard`
  - `StateMessage`
- **Range calendar**: two months side by side.
  - Past days and booked nights are crossed out.
  - The first click picks check-in; the header then reads "Select checkout date".
  - While you pick checkout, nights past the next booking are disabled, so you can't select a range that overlaps a booking.
  - The header shows "N nights" and there's a Clear dates button.
  - The logic is in `src/lib/calendar.ts`, with tests.
- **Look**: inspired by Airbnb's app (white surfaces, coral gradient for the main action, pill search bar, rounded cards). I didn't use Airbnb's name, logo or font.

## 3. What I skipped on purpose
- **A map view.** See "next" below. The data has no coordinates, which is the real blocker.
- **Payment.** Bookings are confirmed at once; Razorpay is the next backend phase.
- **More filters** (amenities, price range, superhost), pagination, and a map.
- **Component and end-to-end tests.** The tests cover the logic where the bugs would be (data cleaning, dates, pricing). I checked the UI by hand in a browser.
- **Fixing the duplicate listing data.** I keep the first record. The correct answer needs whoever owns the data.
- **Time zones in the browser.** The booking panel's quick check uses the guest's local "today". The API decides with the listing's time zone, so at worst the panel lets a guest try a day the API then refuses with a clear message.

## 4. Where I used AI, and what I changed or rejected
I used Claude Code (an AI coding assistant) for most of the typing. I decided the plan and the structure, read the data, and reviewed every file.

- **Used it for:**
  - scaffolding the project
  - the design-token CSS
  - first drafts of the parser, the booking function, the pages and the tests
- **What I changed or decided myself:**
  - I read `listings.json` before writing any UI, and listed each data problem along with how to handle it.
  - I decided that a `null` price means "show the stay but don't allow booking" rather than hiding it.
  - I decided that a duplicate id keeps the first record and logs a warning.
  - I set the check-out-day-is-free rule, and added tests for both edges.
  - I made the guest's own bookings block those dates too.
  - I fixed a lint warning: an empty `[]` fallback was a new array on every render and broke `useMemo`.
- **What I rejected:**
  - Zod, React Query, Redux and a date-picker library. For one hour and one local JSON file, each adds code I'd have to defend without making the app better.
  - Putting filters in component state instead of the URL.

## 5. What I would do next with more time
1. **Map view**, split list and map like Airbnb. The data only has `city`, with no latitude or longitude, so the first step is a data change:
   - add `lat`/`lng` to each listing, or geocode the 9 cities once and store them
   - render with Leaflet + OpenStreetMap tiles (free, no API key), with price pins and the hovered card highlighted
   - keep the map bounds in the URL, like the other filters, so "search this area" is shareable
   - with a backend, the list query becomes a bounding-box query (PostGIS, or a geohash index)
2. More filters: amenities, price range, superhost. Also a "dates available" filter on the Explore page, using the same `checkStay` function.
3. Component tests for the booking panel (React Testing Library) and one Playwright test for the full booking flow.
4. Payment with Razorpay (backend phase 6), and a "dates available" filter on Explore (the API already supports `checkIn`/`checkOut` on search).
5. Report the data warnings to whoever owns the data, instead of only logging them.
