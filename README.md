# Ghost Duster website

Open `index.html` in Chrome to try it. With `backend.mode: "demo"` in `config.js` everything runs in the browser with demo data. Nothing is charged or sent anywhere.

With `backend.mode: "live"`, sign-in (Google or an email link), customers, bookings and hours are stored in the `ghostduster` schema of the shared Vibe Velo Supabase project, with its own row-level security. Set it up by running `supabase/001`, `002`, `004` to `008`, then `009_vibe_velo_move.sql` (it lists the dashboard steps too). Sign-in screens show an "A Vibe Velo App" label because Google's screen and sign-in emails say Vibe Velo Apps. All prices and booking rules are checked by the database (`supabase/*.sql`), so the browser can't change them.

## Pages
- `index.html`: public site with prices, an instant estimate, plans (one-time, Clean 3, Ghost Club), rewards, raffle, before and after gallery, reviews, and video quote contact.
- `book.html`: booking in 4 steps: pick the clean, pick a time, add your details, confirm.
- `account.html`: customer account with next clean, reschedule, cancel or skip, Clean 3 progress, Ghost Club, rewards points, referral link and raffle entries.
- `admin.html`: Jen's dashboard with a weekly schedule, marking cleans done, moving them, adding bookings, customers, the raffle draw, and hours and days off.

## Files you edit
- `content.js`: photos, reviews, phone, email, tagline and service area. Items marked `sample: true` show a yellow Sample tag and a banner until they're replaced.
- `config.js`: prices, add-ons, plans, rewards, raffle and working hours. Lines marked `GUESS` still need Jen to confirm them.
- `photos/`: put the before and after photos here.

## Phases
1. **Framework (this version):** every page and flow is clickable, using demo data saved in this browser.
2. **Real accounts and data (built, switching on):** Supabase schema `ghostduster` in the shared Vibe Velo project with row-level security. Google and email-link sign-in. Only accounts in `ghostduster.staff` can open the owner page.
3. **Payments:** use Jen's Stripe account for Checkout on one-time cleans and Clean 3, a saved card for Ghost Club, and refunds.
4. **Messages:** send email and text confirmations and reminders the day before.
5. **Go live:** host on GitHub Pages and point ghostduster.com at it from GoDaddy, then plug in the video quote tool.

## How the code fits together
- `js/core.js`: pricing, time slots, the demo store and the demo `GD.api`.
- `js/live.js`: replaces `GD.store` reads and `GD.api` actions with Supabase calls when `backend.mode` is `"live"`. Pages call the same functions either way.
- `js/vendor/supabase-2.119.0.js`: Supabase client library (MIT, see `supabase-LICENSE`).
- `supabase/setup-ghostduster.sql`: database setup 001 + 002 only (older, for reference). Use the numbered files instead. `003` and `setup-all.sql` were only for the old shared Danimal Planet setup.

The publishable key in `config.js` is meant to be public. Never put a secret or service-role key in this repo.
