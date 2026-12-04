# StayNest

A small stay-booking app built with React and TypeScript. Guests browse stays, filter and sort them, open one, pick dates, see the total price, reserve, and find the booking on a Trips page that survives a refresh. There is also a wishlist.

## 1. How to run

```bash
npm install
npm run dev      # http://localhost:5173
npm test         # Vitest: data cleaning and booking rules
npm run build    # type-check and production build
```

Node 20+. No backend. The data is `src/data/listings.json` (the file that was supplied, unchanged).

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
- **Listings** (read-only): the `useListings` hook loads and parses them once and shares the result. It goes through a dynamic `import()`, so the loading and error states are real; swapping it for `fetch('/api/listings')` would change one line. I didn't use React Query or Redux: there's one read-only data set and no server.
- **Filters and sort**: in the **URL** (`useSearchParams`). They survive a refresh and the back button, and you can share a search as a link. There's no duplicate state to keep in sync.
- **Bookings and wishlist**: **Context + `useReducer`**, saved to `localStorage` (`src/state/TripsContext.tsx`). This is a small piece of state that a few pages share, and every change goes through named actions (`book`, `cancel`, `toggleWishlist`). Reading `localStorage` is wrapped in try/catch, so corrupted or blocked storage starts fresh instead of crashing.
- **Form fields** (dates, guests): local `useState` in the booking panel.

### Design
- I put in a small design system rather than one-off styles: tokens in `src/styles/tokens.css` (colours, type, spacing, radius, shadows) and shared classes in `src/styles/components.css`.
- The look is inspired by Airbnb: white surfaces, one coral accent, rounded cards.
- It's plain CSS, with no UI library or Tailwind to set up.

## 3. What I skipped on purpose
- **A calendar date picker.** I used the native `<input type="date">`. Booked dates are listed under "Already booked" and checked when you reserve, but they aren't greyed out inside the picker. A proper range calendar would take most of the hour.
- **A real backend, accounts and payment.** Bookings live only in this browser's `localStorage`, and nothing re-checks them on a server.
- **More filters** (amenities, price range, superhost), pagination, and a map.
- **Component and end-to-end tests.** The tests cover the logic where the bugs would be (data cleaning, dates, pricing). I checked the UI by hand in a browser.
- **Fixing the duplicate listing data.** I keep the first record. The correct answer needs whoever owns the data.
- **Time zones.** "Today" uses the guest's local date, and every date is a plain `YYYY-MM-DD` string.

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
1. A range calendar that greys out booked nights, and a guest count with +/- buttons.
2. More filters: amenities, price range, superhost. Also a "dates available" filter on the Explore page, using the same `checkStay` function.
3. Component tests for the booking panel (React Testing Library) and one Playwright test for the full booking flow.
4. A backend: an API that owns availability and checks bookings on the server inside a transaction, to stop two guests booking the same dates. The `useListings` hook becomes a fetch with caching.
5. Report the data warnings to whoever owns the data, instead of only logging them.
