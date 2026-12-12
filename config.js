/* =====================================================================
   GHOST DUSTER BUSINESS SETTINGS
   Prices, plans, add-ons and working hours used by every page.
   Lines marked GUESS were not confirmed yet. Change the number and save.
   ===================================================================== */

window.GD_CONFIG = {

  /* ---------- Where data lives ----------
     mode "demo": pretend data saved only in this browser (no sign-up needed).
     mode "live": real accounts and bookings in the shared Vibe Velo Supabase project (schema "ghostduster", own RLS).
     The publishable key is meant to be public. Never put a secret key here. */
  /* ---------- Public site ----------
     public: true hides sample photos/reviews and placeholders on the home page.
     notice: a thin bar across the top of the home page (set to null to remove). */
  site: {
    public: true,
    notice: { text: "Online booking opens soon. Create your account now and be first in line.", link: { href: "account.html", text: "Create account" } }
  },

  backend: {
    mode: "live",
    url: "https://pvtwnxpazcbdsbwutdzz.supabase.co",
    key: "sb_publishable_AgEYZNMPyg29q1bV0sUERA_7k-3zgUp",
    /* Google OAuth client id (public). When set, sign-in uses Google's own button, so Google's
       screen names ghostduster.com instead of the database address. Leave "" to use the redirect. */
    googleClientId: "1080149380841-ogo2pati169d610f3jp2faa5ehl9f5hv.apps.googleusercontent.com"
  },

  /* ---------- Base prices (approved Dec 2026) ---------- */
  pricing: {
    generalPer1000: 100,     // general clean: $100 per 1,000 sq ft
    deepPer1000: 200,        // deep clean: $200 per 1,000 sq ft
    minimum: 120,            // $120 minimum per clean
    largeHomeOver: 3000,     // homes over 3,000 sq ft ...
    largeHomeFee: 50,        // ... add $50
    customQuoteOver: 4000,   // over 4,000 sq ft = custom quote (no online booking)
    moveMultiplier: 1.25     // GUESS: move-in/out = deep clean + 25%
  },

  /* ---------- Services customers can book ---------- */
  services: [
    { id: "general", label: "General clean", rate: "generalPer1000",
      includes: ["Kitchen", "Bathrooms", "Floors", "Sanitizing common areas"] },
    { id: "deep", label: "Deep clean", rate: "deepPer1000",
      includes: ["Everything in a general clean", "Every surface dusted, top to bottom", "Blinds, ledges and baseboards"] },
    { id: "move", label: "Move-in / move-out", rate: "deepPer1000", multiplier: "moveMultiplier",
      includes: ["A deep clean of an empty home", "Inside cabinets and drawers"] }   // GUESS: "inside cabinets" scope
  ],

  /* ---------- Add-ons (all GUESS placeholder prices) ---------- */
  addons: [
    { id: "oven",    label: "Inside oven",     price: 35 },
    { id: "fridge",  label: "Inside fridge",   price: 35 },
    { id: "windows", label: "Inside windows",  price: 40 },
    { id: "pets",    label: "Pet hair",        price: 25 },
    { id: "laundry", label: "Laundry (1 load)", price: 20 },
    { id: "steam",   label: "Steam sanitizing", price: null }   // GUESS: quoted per job, so not bookable online yet
  ],

  /* ---------- Plans ---------- */
  plans: {
    clean3: {
      label: "Clean 3 bundle",
      service: "general",      // bundle covers general cleans
      cleans: 3,
      thirdCleanDiscount: 0.5, // 3rd clean 50% off (recommended; user said "bundle package" OK)
      withinDays: 60,          // all 3 within 60 days
      perQuarter: 1            // 1 bundle per customer per quarter, not with Ghost Club
    },
    ghostClub: {
      label: "Ghost Club",
      service: "general",
      frequencies: [
        { id: "weekly",   label: "Weekly",          days: 7,  discount: 0.15 },
        { id: "biweekly", label: "Every two weeks", days: 14, discount: 0.10 },
        { id: "monthly",  label: "Monthly",         days: 28, discount: 0.05 }   // GUESS: every 4 weeks
      ],
      minimumMonths: 3,
      skipNoticeHours: 48,
      skipsPerYear: 2,
      perks: [
        "Your rate is locked for 12 months",
        "Priority booking",
        "One free add-on every quarter",
        "Free deep clean upgrade on your anniversary",
        "Double raffle entries"
      ]
    }
  },

  /* ---------- Rewards and raffle (approved) ---------- */
  rewards: {
    pointsPerDollar: 1,
    pointsForCredit: 100,  // 100 points ...
    creditDollars: 5,      // ... = $5 credit
    referralCredit: 50     // $50 each after the friend's first clean
  },
  raffle: {
    tiers: [
      { id: "cozy",   label: "Cozy",   maxSqft: 1499 },
      { id: "family", label: "Family", maxSqft: 2999 },
      { id: "large",  label: "Large",  maxSqft: Infinity }
    ],
    entriesPerClean: 1,
    memberEntriesPerClean: 2,
    holidays: ["Easter", "Thanksgiving", "Christmas"],
    voucherDays: 30,
    largeCapSqft: 4000,
    drawMonth: "January"
  },

  /* ---------- Scheduling (all GUESS until Jen confirms) ---------- */
  schedule: {
    // 0 = Sunday ... 6 = Saturday.  null = closed
    hours: { 0: null, 1: ["08:00", "17:00"], 2: ["08:00", "17:00"], 3: ["08:00", "17:00"],
             4: ["08:00", "17:00"], 5: ["08:00", "17:00"], 6: ["09:00", "14:00"] },
    slotEveryMinutes: 30,
    travelBufferMinutes: 30,
    minNoticeHours: 24,     // earliest booking is tomorrow
    bookAheadDays: 60,
    // Time on site: minutes per 1,000 sq ft, rounded up to 30 minutes
    minutesPer1000: { general: 60, deep: 120, move: 150 },
    minimumMinutes: 90,
    cancelNoticeHours: 48
  }
};
