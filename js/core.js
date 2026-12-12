/* Ghost Duster shared code: pricing, scheduling, data store, small UI helpers.
   Loaded by every page after config.js (and content.js where needed).
   Classic script (not a module) so pages also work when opened as files. */
(function(){
"use strict";
const CFG = window.GD_CONFIG;
const GD = window.GD = {};

/* ================= helpers ================= */
GD.$ = id => document.getElementById(id);
GD.money = (n, cents) => {
  const v = Math.round(n * 100) / 100;
  const frac = cents || v % 1 ? 2 : 0;
  return "$" + v.toLocaleString("en-US", {minimumFractionDigits: frac, maximumFractionDigits: 2});
};
GD.round2 = n => Math.round(n * 100) / 100;
GD.el = function el(tag, attrs, ...kids){
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})){
    if (v == null || v === false) continue;
    if (k === "class") n.className = v;
    else if (k === "text") n.textContent = v;
    else if (k === "html") throw new Error("html attr not allowed");
    else if (k.startsWith("on") && typeof v === "function") n.addEventListener(k.slice(2), v);
    else n.setAttribute(k, v === true ? "" : v);
  }
  for (const kid of kids.flat(Infinity)) if (kid != null && kid !== false) n.append(kid);
  return n;
};
GD.uid = () => Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4);
GD.params = () => Object.fromEntries(new URLSearchParams(location.search));
GD.toast = (msg, ms) => {
  let t = document.querySelector(".toast");
  if (!t){ t = GD.el("div", {class: "toast", role: "status"}); document.body.append(t); }
  t.textContent = msg; t.classList.add("show");
  clearTimeout(GD._toastT); GD._toastT = setTimeout(() => t.classList.remove("show"), ms || 2600);
};

/* ================= dates ================= */
const pad = n => String(n).padStart(2, "0");
GD.dayKey = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
GD.fromDayKey = k => { const [y, m, d] = k.split("-").map(Number); return new Date(y, m - 1, d); };
GD.addDays = (d, n) => { const x = new Date(d); x.setDate(x.getDate() + n); return x; };
GD.addMin = (d, n) => new Date(d.getTime() + n * 60000);
GD.startOfDay = d => new Date(d.getFullYear(), d.getMonth(), d.getDate());
GD.startOfWeek = d => GD.addDays(GD.startOfDay(d), -d.getDay());
GD.fmtTime = d => d.toLocaleTimeString("en-US", {hour: "numeric", minute: "2-digit"});
GD.fmtDay = d => d.toLocaleDateString("en-US", {weekday: "short", month: "short", day: "numeric"});
GD.fmtLong = d => d.toLocaleDateString("en-US", {weekday: "long", month: "long", day: "numeric"});
GD.fmtWhen = d => `${GD.fmtDay(d)} at ${GD.fmtTime(d)}`;
const atTime = (day, hhmm) => { const [h, m] = hhmm.split(":").map(Number); const d = new Date(day); d.setHours(h, m, 0, 0); return d; };

/* ================= pricing ================= */
const P = CFG.pricing;
GD.service = id => CFG.services.find(s => s.id === id) || CFG.services[0];
GD.addon = id => CFG.addons.find(a => a.id === id);

/** Price of one clean before plan discounts. Returns {custom:true} over the custom-quote size. */
GD.basePrice = function(sqft, serviceId){
  sqft = Number(sqft);
  if (!(sqft > 0) || !isFinite(sqft)) return {valid: false};
  if (sqft > P.customQuoteOver) return {valid: true, custom: true};
  const svc = GD.service(serviceId);
  let price = Math.max(P.minimum, sqft / 1000 * P[svc.rate]);
  let largeFee = sqft > P.largeHomeOver ? P.largeHomeFee : 0;
  price += largeFee;
  if (svc.multiplier) price *= P[svc.multiplier];
  return {valid: true, custom: false, price: GD.round2(price), largeFee};
};

GD.addonsTotal = ids => (ids || []).reduce((s, id) => s + ((GD.addon(id) || {}).price || 0), 0);

/**
 * Full quote for the booking flow.
 * plan: "once" | "clean3" | "club";  freq: Ghost Club frequency id
 * Returns lines for display, the price per clean, what is charged today and later.
 */
GD.quote = function({sqft, service, addons, plan, freq}){
  const out = {lines: [], valid: false, custom: false, perClean: 0, dueToday: 0, later: "", plan};
  const club = CFG.plans.ghostClub, c3 = CFG.plans.clean3;
  const svcId = plan === "clean3" ? c3.service : plan === "club" ? club.service : service;
  const base = GD.basePrice(sqft, svcId);
  if (!base.valid) return out;
  out.valid = true;
  if (base.custom){ out.custom = true; return out; }
  const svc = GD.service(svcId);
  const add = GD.addonsTotal(addons);
  const sizeLabel = `${Number(sqft).toLocaleString()} sq ft`;
  if (plan === "clean3"){
    const third = GD.round2(base.price * (1 - c3.thirdCleanDiscount));
    out.lines.push({label: `${svc.label} #1 · ${sizeLabel}`, amount: base.price});
    out.lines.push({label: `${svc.label} #2`, amount: base.price});
    out.lines.push({label: `${svc.label} #3 (${Math.round(c3.thirdCleanDiscount * 100)}% off)`, amount: third});
    if (add) out.lines.push({label: "Add-ons on your first clean", amount: add});
    out.perClean = base.price;
    out.dueToday = GD.round2(base.price * 2 + third + add);
    out.savings = GD.round2(base.price - third);
    out.later = `Use all ${c3.cleans} cleans within ${c3.withinDays} days.`;
  } else if (plan === "club"){
    const f = club.frequencies.find(x => x.id === freq) || club.frequencies[0];
    const visit = GD.round2(base.price * (1 - f.discount));
    out.lines.push({label: `${svc.label} · ${sizeLabel}`, amount: base.price});
    out.lines.push({label: `Ghost Club ${f.label.toLowerCase()} (${Math.round(f.discount * 100)}% off)`, amount: -GD.round2(base.price - visit)});
    if (add) out.lines.push({label: "Add-ons on your first clean", amount: add});
    out.perClean = visit;
    out.dueToday = 0;
    out.firstVisit = GD.round2(visit + add);
    out.freq = f;
    out.later = `Your card is saved and charged ${GD.money(visit)} after each clean. ${club.minimumMonths}-month minimum.`;
  } else {
    out.lines.push({label: `${svc.label} · ${sizeLabel}`, amount: base.price});
    for (const id of addons || []){ const a = GD.addon(id); if (a && a.price) out.lines.push({label: a.label, amount: a.price}); }
    out.perClean = base.price;
    out.dueToday = GD.round2(base.price + add);
  }
  if (base.largeFee) out.note = `Includes the ${GD.money(base.largeFee)} fee for homes over ${P.largeHomeOver.toLocaleString()} sq ft.`;
  return out;
};

/* ================= scheduling ================= */
const S = CFG.schedule;
GD.durationMin = function(sqft, serviceId){
  const per = S.minutesPer1000[serviceId] || S.minutesPer1000.general;
  const raw = Math.max(S.minimumMinutes, Number(sqft) / 1000 * per);
  return Math.ceil(raw / 30) * 30;
};
GD.hoursFor = (day, settings) => {
  const hours = (settings && settings.hours) || S.hours;
  return hours[day.getDay()] || null;
};
/** Available start times on a given day. bookings: [{start, end, status}] */
GD.slotsFor = function(day, durationMin, bookings, settings, now){
  settings = settings || {};
  now = now || new Date();
  const h = GD.hoursFor(day, settings);
  const key = GD.dayKey(day);
  if (!h || (settings.blocked || []).includes(key)) return [];
  const open = atTime(day, h[0]), close = atTime(day, h[1]);
  const earliest = GD.addMin(now, S.minNoticeHours * 60);
  const lastDay = GD.addDays(GD.startOfDay(now), S.bookAheadDays + 1);
  const buf = S.travelBufferMinutes;
  const busy = (bookings || []).filter(b => b.status !== "canceled")
    .map(b => [GD.addMin(new Date(b.start), -buf), GD.addMin(new Date(b.end), buf)]);
  const out = [];
  for (let t = open; GD.addMin(t, durationMin) <= close; t = GD.addMin(t, S.slotEveryMinutes)){
    const end = GD.addMin(t, durationMin);
    if (t < earliest || t >= lastDay) continue;
    if (busy.some(([a, b]) => t < b && end > a)) continue;
    out.push(new Date(t));
  }
  return out;
};

/* ================= rewards & raffle ================= */
GD.tierFor = sqft => CFG.raffle.tiers.find(t => Number(sqft) <= t.maxSqft) || CFG.raffle.tiers[CFG.raffle.tiers.length - 1];

/* ================= data store =================
   Phase 1: a demo store in this browser (localStorage).
   Phase 2 swaps this object for a Supabase-backed one with the same methods. */
const KEY = "gd_demo_v1";
function seed(){
  const now = new Date();
  const day = n => GD.addDays(GD.startOfDay(now), n);
  const at = (n, h, m) => { const d = day(n); d.setHours(h, m || 0, 0, 0); return d; };
  const mk = (cust, start, service, sqft, extra) => {
    const dur = GD.durationMin(sqft, service);
    const q = GD.basePrice(sqft, service);
    return Object.assign({id: GD.uid(), customerId: cust, start: start.toISOString(), end: GD.addMin(start, dur).toISOString(),
      service, sqft, addons: [], price: q.price, status: start < now ? "completed" : "scheduled", paid: start < now, plan: "once", notes: ""}, extra || {});
  };
  const c = [
    {id: "c1", name: "Maria G.", email: "maria@example.com", phone: "520-555-0101", address: "123 Sample St", sqft: 1000, notes: "Gate code 1234 (sample)", referralCode: "MARIA50", points: 340, credit: 0, createdAt: day(-90).toISOString()},
    {id: "c2", name: "Dev P.", email: "dev@example.com", phone: "520-555-0102", address: "45 Example Ave", sqft: 2200, notes: "Two dogs, friendly", referralCode: "DEV50", points: 120, credit: 0, createdAt: day(-30).toISOString()},
    {id: "c3", name: "Sunset Rentals", email: "host@example.com", phone: "520-555-0103", address: "9 Demo Ln, Unit B", sqft: 850, notes: "Airbnb, lockbox on side door", referralCode: "SUNSET50", points: 60, credit: 0, createdAt: day(-10).toISOString()}
  ];
  const memberships = [{id: "m1", customerId: "c1", freq: "biweekly", status: "active", startedAt: day(-56).toISOString(), lockedPrice: 90, skipsUsed: 0}];
  const bundles = [{id: "b1", customerId: "c3", purchasedAt: day(-10).toISOString(), expiresAt: day(50).toISOString(), cleans: 3, used: 2, price: 300}];
  const bookings = [
    mk("c1", at(-14, 9), "general", 1000, {plan: "club", membershipId: "m1", price: 90}),
    mk("c3", at(-9, 10), "general", 850, {plan: "clean3", bundleId: "b1", price: 0, prepaid: true}),
    mk("c1", at(0, 9), "general", 1000, {plan: "club", membershipId: "m1", price: 90, status: "scheduled", paid: false}),
    mk("c2", at(1, 10), "deep", 2200, {addons: ["oven"], price: 475}),
    mk("c3", at(3, 13), "general", 850, {plan: "clean3", bundleId: "b1", price: 0, prepaid: true, paid: true}),
    mk("c1", at(14, 9), "general", 1000, {plan: "club", membershipId: "m1", price: 90})
  ];
  return {customers: c, bookings, bundles, memberships, leads: [], settings: {hours: S.hours, blocked: []}, session: null, demo: true};
}
function load(){
  try { const d = JSON.parse(localStorage.getItem(KEY)); if (d && d.customers) return d; } catch(_){}
  const d = seed(); save(d); return d;
}
function save(d){ try { localStorage.setItem(KEY, JSON.stringify(d)); } catch(_){ /* private mode: keep in memory */ } }
let DB = null;
const db = () => DB || (DB = load());
const commit = () => save(db());

GD.store = {
  mode: "demo",
  reset(){ DB = seed(); commit(); },
  session(){ return db().session; },
  signIn(email, role){
    email = String(email || "").trim().toLowerCase();
    if (role === "owner"){ db().session = {role: "owner", staffRole: "admin", email}; commit(); return db().session; }
    let cust = db().customers.find(c => c.email.toLowerCase() === email);
    if (!cust){
      cust = {id: GD.uid(), name: "", email, phone: "", address: "", sqft: 0, notes: "", referralCode: email.split("@")[0].replace(/\W/g, "").toUpperCase().slice(0, 8) + "50", points: 0, credit: 0, createdAt: new Date().toISOString()};
      db().customers.push(cust);
    }
    db().session = {role: "customer", email, customerId: cust.id}; commit(); return db().session;
  },
  signOut(){ db().session = null; commit(); },
  settings(){ return db().settings; },
  saveSettings(s){ db().settings = s; commit(); },
  customers(){ return db().customers.slice(); },
  customer(id){ return db().customers.find(c => c.id === id) || null; },
  customerByEmail(email){ email = String(email || "").trim().toLowerCase(); return db().customers.find(c => c.email.toLowerCase() === email) || null; },
  upsertCustomer(c){
    const list = db().customers; const i = list.findIndex(x => x.id === c.id);
    if (i >= 0) list[i] = Object.assign({}, list[i], c); else list.push(Object.assign({id: GD.uid(), points: 0, credit: 0, createdAt: new Date().toISOString()}, c));
    commit(); return i >= 0 ? list[i] : list[list.length - 1];
  },
  bookings(filter){
    let b = db().bookings.slice();
    if (filter && filter.customerId) b = b.filter(x => x.customerId === filter.customerId);
    return b.sort((a, z) => new Date(a.start) - new Date(z.start));
  },
  addBooking(b){ const nb = Object.assign({id: GD.uid(), status: "scheduled", paid: false, addons: [], notes: ""}, b); db().bookings.push(nb); commit(); return nb; },
  updateBooking(id, patch){ const b = db().bookings.find(x => x.id === id); if (b){ Object.assign(b, patch); commit(); } return b; },
  bundles(customerId){ return db().bundles.filter(x => !customerId || x.customerId === customerId); },
  updateBundle(id, patch){ const b = db().bundles.find(x => x.id === id); if (b){ Object.assign(b, patch); commit(); } return b; },
  addBundle(x){ const n = Object.assign({id: GD.uid(), used: 0}, x); db().bundles.push(n); commit(); return n; },
  memberships(customerId){ return db().memberships.filter(x => !customerId || x.customerId === customerId); },
  addMembership(x){ const n = Object.assign({id: GD.uid(), status: "active", skipsUsed: 0}, x); db().memberships.push(n); commit(); return n; },
  updateMembership(id, patch){ const m = db().memberships.find(x => x.id === id); if (m){ Object.assign(m, patch); commit(); } return m; },
  leads(){ return db().leads; },
  addLead(x){ const n = Object.assign({id: GD.uid(), createdAt: new Date().toISOString(), status: "new"}, x); db().leads.push(n); commit(); return n; }
};


/* Busy time ranges for the slot picker (customers only ever see these, never other people's bookings). */
GD.store.busy = function(exceptId){
  return GD.store.bookings().filter(b => b.id !== exceptId && b.status !== "canceled").map(b => ({start: b.start, end: b.end, status: "scheduled"}))
    .concat(demoTimeOff.filter(o => !o.cleanerId).map(o => ({start: o.start, end: o.end, status: "off"})));
};
/* Demo-only team and time off (kept in memory). */
const demoTimeOff = [];
const demoTeam = [{email: "admin@example.com", name: "App admin", role: "admin", joined: true, userId: "u-admin"},
  {email: "jen@ghostduster.com", name: "Jen Ervin", role: "manager", joined: true, userId: "u-jen"}];
const demoVideos = {};
GD.store.timeOff = () => demoTimeOff.slice();
GD.store.team = () => demoTeam.filter(t => t.joined).map(t => ({userId: t.userId, email: t.email, name: t.name, role: t.role}));

/* ================= actions =================
   Every change goes through GD.api and returns a Promise, so the live (Supabase)
   version can swap in server calls without changing the pages. Errors are thrown
   as Error(message) with a customer-friendly message. */
const fail = msg => { throw new Error(msg); };
const ok = v => Promise.resolve(v);
const st = () => GD.store;
GD.api = {
  signInEmail(email, role){ return ok(st().signIn(email, role)); },
  signInGoogle(role){ return ok(st().signIn(role === "owner" ? "jen@ghostduster.com" : "google.demo@example.com", role)); },
  signOut(){ st().signOut(); return ok(); },

  /* o: {start (Date), service, sqft, addons[], plan, freq, details{name,email,phone,address,notes,ref}, bundleId} */
  book(o){
    try {
      const sess = st().session() && st().session().role === "customer" ? st().session() : st().signIn(o.details.email, "customer");
      const d = o.details || {};
      const me = st().customer(sess.customerId);
      const patch = {id: me.id, name: (d.name || me.name || "").trim(), phone: (d.phone || me.phone || "").trim(), address: (d.address || me.address || "").trim(), notes: (d.notes != null ? d.notes : me.notes || "").trim()};
      const ref = String(d.ref || "").trim().toUpperCase();
      if (ref && !me.referredBy && ref !== me.referralCode && st().customers().some(c => (c.referralCode || "").toUpperCase() === ref)) patch.referredBy = ref;
      const bundle = o.bundleId ? st().bundles(me.id).find(b => b.id === o.bundleId) : null;
      if (o.bundleId && (!bundle || bundle.used >= bundle.cleans || new Date(bundle.expiresAt) < new Date())) fail("This bundle can't be used anymore.");
      const sqft = bundle ? me.sqft : Number(o.sqft);
      if (!bundle) patch.sqft = sqft;
      const cust = st().upsertCustomer(patch);
      const svc = o.plan === "once" ? o.service : "general";
      const q = GD.quote({sqft, service: o.service, addons: o.addons, plan: bundle ? "once" : o.plan, freq: o.freq});
      if (!q.valid || q.custom) fail("This home size needs a custom quote.");
      const dur = GD.durationMin(sqft, svc);
      const start = new Date(o.start);
      const free = t => GD.slotsFor(GD.startOfDay(t), dur, st().busy(), st().settings()).some(x => x.getTime() === t.getTime());
      if (!free(start)) fail("Sorry, that time was just taken. Please pick another.");
      const common = {customerId: cust.id, service: svc, sqft, addons: o.addons || [], notes: cust.notes, address: cust.address, videoPath: bundle ? null : (o.videoPath || null),
        start: start.toISOString(), end: GD.addMin(start, dur).toISOString()};
      const active = st().memberships(cust.id).find(m => m.status === "active");
      if (bundle){
        st().updateBundle(bundle.id, {used: bundle.used + 1});
        return ok(st().addBooking(Object.assign(common, {addons: [], plan: "clean3", bundleId: bundle.id, price: 0, prepaid: true, paid: true})));
      }
      if (o.plan === "clean3"){
        if (active) fail("Clean 3 can't be combined with Ghost Club. Your member rate already saves you more on every clean.");
        if (st().bundles(cust.id).some(b => new Date(b.purchasedAt) > GD.addDays(new Date(), -90))) fail("Clean 3 is limited to one bundle every 3 months. You can book one-time cleans anytime.");
        const c3 = CFG.plans.clean3;
        const b = st().addBundle({customerId: cust.id, purchasedAt: new Date().toISOString(), expiresAt: GD.addDays(new Date(), c3.withinDays).toISOString(), cleans: c3.cleans, used: 1, price: q.dueToday});
        return ok(st().addBooking(Object.assign(common, {plan: "clean3", bundleId: b.id, price: 0, prepaid: true, paid: true})));
      }
      if (o.plan === "club"){
        if (active) fail("You're already a Ghost Club member. Your visits are in your account.");
        const f = q.freq;
        const m = st().addMembership({customerId: cust.id, freq: f.id, startedAt: new Date().toISOString(), lockedPrice: q.perClean, sqft});
        const first = st().addBooking(Object.assign(common, {plan: "club", membershipId: m.id, price: GD.round2(q.perClean + GD.addonsTotal(o.addons))}));
        for (let t = GD.addDays(start, f.days); t < GD.addDays(start, 56); t = GD.addDays(t, f.days)){
          if (free(t)) st().addBooking(Object.assign({}, common, {addons: [], start: t.toISOString(), end: GD.addMin(t, dur).toISOString(), plan: "club", membershipId: m.id, price: q.perClean}));
        }
        return ok(first);
      }
      return ok(st().addBooking(Object.assign(common, {plan: "once", price: q.dueToday, paid: true})));
    } catch(e){ return Promise.reject(e); }
  },
  reschedule(id, start){
    const b = st().bookings().find(x => x.id === id);
    const dur = (new Date(b.end) - new Date(b.start)) / 60000;
    const free = GD.slotsFor(GD.startOfDay(start), dur, st().busy(id), st().settings()).some(x => x.getTime() === start.getTime());
    if (!free) return Promise.reject(new Error("Sorry, that time was just taken. Please pick another."));
    return ok(st().updateBooking(id, {start: start.toISOString(), end: GD.addMin(start, dur).toISOString()}));
  },
  cancel(id){
    const b = st().bookings().find(x => x.id === id);
    if (b.plan === "club" && b.membershipId){
      const m = st().memberships().find(x => x.id === b.membershipId);
      if ((m.skipsUsed || 0) >= CFG.plans.ghostClub.skipsPerYear) return Promise.reject(new Error("No skips left this year."));
      st().updateMembership(m.id, {skipsUsed: (m.skipsUsed || 0) + 1});
      st().updateBooking(id, {status: "canceled", skipped: true});
      return ok("skipped");
    }
    st().updateBooking(id, {status: "canceled"});
    if (b.bundleId){ const bd = st().bundles().find(x => x.id === b.bundleId); if (bd) st().updateBundle(bd.id, {used: Math.max(0, bd.used - 1)}); }
    return ok(b.paid && !b.prepaid ? "refund" : "canceled");
  },
  cancelMembership(id){
    const m = st().memberships().find(x => x.id === id);
    st().updateMembership(id, {status: "canceled", canceledAt: new Date().toISOString()});
    st().bookings({customerId: m.customerId}).filter(b => b.membershipId === id && b.status === "scheduled" && new Date(b.start) > new Date())
      .forEach(b => st().updateBooking(b.id, {status: "canceled"}));
    return ok();
  },
  updateProfile(patch){ return ok(st().upsertCustomer(Object.assign({id: st().session().customerId}, patch))); },

  /* ----- owner ----- */
  complete(id){
    const b = st().bookings().find(x => x.id === id);
    st().updateBooking(id, {status: "completed", paid: b.paid || b.plan === "club"});
    const c = st().customer(b.customerId);
    const out = {points: 0, referral: false};
    if (!c) return ok(out);
    out.points = Math.floor((b.prepaid ? 0 : b.price || 0) * CFG.rewards.pointsPerDollar);
    const upd = {id: c.id, points: (c.points || 0) + out.points};
    const firstDone = st().bookings({customerId: c.id}).filter(x => x.status === "completed").length === 1;
    if (firstDone && c.referredBy && !c.referralPaid){
      const friend = st().customers().find(x => (x.referralCode || "").toUpperCase() === c.referredBy && x.id !== c.id);
      if (friend){
        st().upsertCustomer({id: friend.id, credit: (friend.credit || 0) + CFG.rewards.referralCredit});
        upd.credit = (c.credit || 0) + CFG.rewards.referralCredit; upd.referralPaid = true; out.referral = true;
      }
    }
    st().upsertCustomer(upd);
    return ok(out);
  },
  markPaid(id){ return ok(st().updateBooking(id, {paid: true})); },
  move(id, start){
    const b = st().bookings().find(x => x.id === id);
    const dur = (new Date(b.end) - new Date(b.start)) / 60000;
    return ok(st().updateBooking(id, {start: start.toISOString(), end: GD.addMin(start, dur).toISOString()}));
  },
  ownerCancel(id){
    const b = st().bookings().find(x => x.id === id);
    st().updateBooking(id, {status: "canceled"});
    if (b.bundleId){ const bd = st().bundles().find(x => x.id === b.bundleId); if (bd) st().updateBundle(bd.id, {used: Math.max(0, bd.used - 1)}); }
    return ok();
  },
  /* o: {customerId | newCustomer{name,phone,email,address}, service, sqft, start, minutes, price, notes} */
  ownerBook(o){
    let c = o.customerId ? st().customer(o.customerId) : null;
    if (!c){
      const n = o.newCustomer;
      c = st().upsertCustomer({name: n.name, phone: n.phone, email: n.email || "", address: n.address || "", sqft: o.sqft, notes: "", referralCode: (n.name.split(" ")[0].toUpperCase().replace(/\W/g, "") || "GD") + "50"});
    }
    return ok(st().addBooking({customerId: c.id, service: o.service, sqft: o.sqft, start: o.start.toISOString(), end: GD.addMin(o.start, o.minutes).toISOString(),
      price: o.price, plan: "once", paid: false, address: c.address, notes: o.notes || ""}));
  },
  saveCustomer(c){ return ok(st().upsertCustomer(c)); },
  saveSettings(s){ st().saveSettings(s); return ok(); },

  /* walkthrough videos, team and time off (demo: in memory only) */
  uploadVideo(file){ const p = "demo/" + GD.uid(); demoVideos[p] = URL.createObjectURL(file); return new Promise(r => setTimeout(() => r(p), 400)); },
  videoUrl(path){ return ok(demoVideos[path] || ""); },
  addTimeOff(o){ demoTimeOff.push({id: GD.uid(), start: o.start.toISOString(), end: o.end.toISOString(), cleanerId: null, note: o.note || ""}); return ok(); },
  removeTimeOff(id){ const i = demoTimeOff.findIndex(o => o.id === id); if (i >= 0) demoTimeOff.splice(i, 1); return ok(); },
  assignCleaner(id, userId){ const b = st().bookings().find(x => x.id === id); if (b) st().updateBooking(id, {cleanerId: userId || null}); return ok(); },
  teamList(){ return ok(demoTeam.map(t => Object.assign({}, t))); },
  teamSet(email, role, name){ email = String(email).trim().toLowerCase(); if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return Promise.reject(new Error("Please enter a valid email."));
    const t = demoTeam.find(x => x.email === email); if (t){ t.role = role; if (name) t.name = name; } else demoTeam.push({email, name: name || "", role, joined: false, userId: "u-" + GD.uid()}); return ok(); },
  teamRemove(email){ const i = demoTeam.findIndex(x => x.email === email); if (i >= 0){ if (demoTeam[i].role === "admin" && demoTeam.filter(x => x.role === "admin").length <= 1) return Promise.reject(new Error("There has to be at least one admin.")); demoTeam.splice(i, 1); } return ok(); },

  /* inbox (demo: kept in memory only, nothing is sent) */
  markMessage(id, patch){ const m = demoMessages.find(x => x.id === id); if (m) Object.assign(m, patch); return ok(); },
  sendMail(o){ const orig = o.replyTo && demoMessages.find(x => x.id === o.replyTo); demoMessages.unshift({id: GD.uid(), direction: "out", source: "email", contactEmail: o.to, contactName: "", subject: o.subject || (orig ? (/^re:/i.test(orig.subject) ? orig.subject : "Re: " + orig.subject) : "Ghost Duster"), text: o.text, read: true, archived: false, createdAt: new Date().toISOString()}); return ok({ok: true}); },
  sendContact(o){ demoMessages.unshift({id: GD.uid(), direction: "in", source: "form", contactEmail: o.email, contactName: o.name, subject: "Message from ghostduster.com", text: o.message, read: false, archived: false, createdAt: new Date().toISOString()}); return ok({ok: true}); }
};
const demoMessages = [
  {id: "m1", direction: "in", source: "form", contactEmail: "maria@example.com", contactName: "Maria G.", subject: "Message from ghostduster.com", text: "Hi! Can you add the inside of the fridge next week? (sample)", read: false, archived: false, createdAt: new Date(Date.now() - 3600e3).toISOString()},
  {id: "m2", direction: "in", source: "email", contactEmail: "host@example.com", contactName: "Sunset Rentals", subject: "Turnover on Friday", text: "Guests leave at 10. Lockbox code is the same. (sample)", read: true, archived: false, createdAt: new Date(Date.now() - 86400e3).toISOString()}
];
GD.store.messages = () => demoMessages.slice().sort((a, z) => new Date(z.createdAt) - new Date(a.createdAt));

/* Pages call GD.start(render). Demo mode is ready at once; live mode (js/live.js) loads first. */
GD.ready = Promise.resolve();
GD.start = function(render){
  GD.usesStart = true;
  GD.ready.then(() => { GD.viewAs.install(); render(); }, e => {
    document.body.prepend(GD.el("div", {class: "note", style: "margin:12px;border-radius:10px"}, "We couldn't connect right now. Please check your internet and ",
      GD.el("button", {class: "linkbtn", type: "button", onclick: () => location.reload(), text: "try again"}), ". (" + (e && e.message || e) + ")"));
  });
};
/* Run an action, show a friendly error, and re-enable the button. */
GD.run = async function(btn, fn){
  if (btn){ if (btn.disabled) return; btn.disabled = true; btn.setAttribute("aria-busy", "true"); }
  try { return await fn(); }
  catch(e){ GD.toast((e && e.message) || "Something went wrong. Please try again.", 4500); throw e; }
  finally { if (btn){ btn.disabled = false; btn.removeAttribute("aria-busy"); } }
};

/* ================= slot picker (shared by booking, account and admin) =================
   opts: {durationMin, excludeId, selected (Date), onPick(Date), days (default 14)} */
GD.slotPicker = function(container, opts){
  const el = GD.el;
  const settings = GD.store.settings();
  const days = opts.days || 14;
  let page = 0, chosenDay = null, chosen = opts.selected ? new Date(opts.selected) : null;
  const bookings = () => GD.store.busy(opts.excludeId);
  const openDays = () => {
    const out = []; let d = GD.startOfDay(new Date());
    for (let i = 0; i <= CFG.schedule.bookAheadDays && out.length < 200; i++, d = GD.addDays(d, 1)){
      const s = GD.slotsFor(d, opts.durationMin, bookings(), settings);
      if (s.length) out.push({day: d, slots: s});
    }
    return out;
  };
  function render(){
    container.textContent = "";
    const all = openDays();
    if (!all.length){ container.append(el("div", {class: "empty", text: "No open times in the next " + CFG.schedule.bookAheadDays + " days. Please send us a message from the home page."})); return; }
    if (!chosenDay){
      const keep = chosen && all.find(x => GD.dayKey(x.day) === GD.dayKey(chosen));
      chosenDay = keep ? keep.day : all[0].day;
      page = Math.max(0, Math.floor(all.findIndex(x => GD.dayKey(x.day) === GD.dayKey(chosenDay)) / days));
    }
    const pages = Math.ceil(all.length / days);
    page = Math.min(page, pages - 1);
    const shown = all.slice(page * days, page * days + days);
    const strip = el("div", {class: "daystrip", role: "listbox", "aria-label": "Choose a day"});
    for (const x of shown){
      const sel = GD.dayKey(x.day) === GD.dayKey(chosenDay);
      strip.append(el("button", {type: "button", class: "day", role: "option", "aria-selected": String(sel),
        onclick: () => { chosenDay = x.day; render(); }},
        el("small", {text: x.day.toLocaleDateString("en-US", {weekday: "short"})}),
        el("b", {text: String(x.day.getDate())}),
        el("small", {text: x.day.toLocaleDateString("en-US", {month: "short"})})));
    }
    const nav = el("div", {class: "daynav"},
      el("button", {type: "button", class: "btn small", disabled: page === 0, onclick: () => { page--; chosenDay = all[page * days].day; render(); }}, "‹ Earlier"),
      el("span", {class: "fine", text: GD.fmtLong(chosenDay)}),
      el("button", {type: "button", class: "btn small", disabled: page >= pages - 1, onclick: () => { page++; chosenDay = all[page * days].day; render(); }}, "Later ›"));
    const today = all.find(x => GD.dayKey(x.day) === GD.dayKey(chosenDay)) || shown[0];
    const grid = el("div", {class: "slots", role: "listbox", "aria-label": "Choose a time"});
    for (const t of today.slots){
      const sel = chosen && t.getTime() === chosen.getTime();
      grid.append(el("button", {type: "button", class: "slot", role: "option", "aria-selected": String(!!sel),
        onclick: () => { chosen = t; render(); opts.onPick && opts.onPick(t); }}, GD.fmtTime(t)));
    }
    container.append(strip, nav, grid);
  }
  render();
  return {get value(){ return chosen; }, refresh: render};
};

/* .ics calendar file for "Add to calendar" */
GD.icsUrl = function(title, start, end, location){
  const f = d => new Date(d).toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");
  const esc = s => String(s || "").replace(/([,;\\])/g, "\\$1").replace(/\n/g, "\\n");
  const ics = ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Ghost Duster//Booking//EN", "BEGIN:VEVENT",
    "UID:" + GD.uid() + "@ghostduster.com", "DTSTAMP:" + f(new Date()), "DTSTART:" + f(start), "DTEND:" + f(end),
    "SUMMARY:" + esc(title), "LOCATION:" + esc(location), "END:VEVENT", "END:VCALENDAR"].join("\r\n");
  return "data:text/calendar;charset=utf-8," + encodeURIComponent(ics);
};

/* Customer-facing label for a booking */
GD.bookingLabel = b => {
  const svc = GD.service(b.service).label;
  return b.plan === "club" ? svc + " · Ghost Club" : b.plan === "clean3" ? svc + " · Clean 3" : svc;
};

/* ================= shared page chrome ================= */
GD.previewBar = function(extra){
  if (GD.mode === "live") return;
  const bar = GD.el("div", {class: "preview-bar", role: "status"},
    GD.el("div", {class: "wrap"},
      GD.el("b", {text: "Preview mode. "}),
      "Sign-ins, bookings and payments are pretend and only saved in this browser. ",
      extra || null,
      GD.el("button", {class: "linkbtn", type: "button", onclick: () => { GD.store.reset(); location.reload(); }, text: "Reset demo data"})));
  document.body.prepend(bar);
};

/* ================= Google sign-in button =================
   o: {role, before(), done()}. Live mode with a Google client id shows Google's own button
   (the sign-in screen then names ghostduster.com, not the database's address).
   Otherwise, or if Google's script can't load, it's our button that redirects to Google. */
GD.googleButton = function(o){
  o = o || {};
  const btn = GD.el("button", {class: "btn block", type: "button", onclick: e => {
    if (o.before) o.before();
    GD.run(e.currentTarget, () => GD.api.signInGoogle(o.role)).then(r => { if (!(r && r.redirecting) && o.done) o.done(); }, () => {});
  }}, GD.el("span", {"aria-hidden": "true", style: "font-weight:700;color:#4285f4", text: "G"}), " Continue with Google");
  const box = GD.el("div", {class: "gbtn"}, btn);
  if (GD.api.renderGoogle) GD.api.renderGoogle(box, o).catch(e => console.warn("[GhostDuster] Google button fell back:", e && e.message));
  return GD.el("div", {class: "gsignin"}, GD.vvBadge(), box);
};

/* "A Vibe Velo App" label for sign-in screens. Ghost Duster's accounts live on Vibe Velo,
   so Google's screen and sign-in emails say "Vibe Velo Apps". This tells people that's expected. */
GD.vvBadge = function(){
  return GD.el("div", {class: "vv-badge", role: "note"},
    GD.el("span", {class: "vv-pill", text: "A Vibe Velo App"}),
    GD.el("span", {class: "fine", text: "Google and sign-in emails will say Vibe Velo Apps. That's us."}));
};

/* ================= View as (admins only) =================
   Lets an admin see the site exactly as a team member, a customer or a visitor sees it.
   View only: every change is blocked while it's on. Kept per browser tab. */
GD.viewAs = (function(){
  const KEY = "gd-view-as";
  const READ_OK = ["signOut", "videoUrl", "teamList", "renderGoogle", "logViewAs"];
  let real = null, on = null, installed = false;
  const read = () => { try { return JSON.parse(sessionStorage.getItem(KEY)); } catch(_){ return null; } };
  const write = v => { try { v ? sessionStorage.setItem(KEY, JSON.stringify(v)) : sessionStorage.removeItem(KEY); } catch(_){} };
  const S = () => GD.store;
  const isAdmin = s => !!(s && s.role === "owner" && s.staffRole === "admin");
  const pageFor = v => v.kind === "customer" ? "account.html" : v.kind === "visitor" ? "index.html" : "admin.html";

  function install(){
    if (installed) return; installed = true;
    const st = S(), base = {};
    ["session", "customers", "customer", "customerByEmail", "bookings", "bundles", "memberships", "messages", "timeOff", "team"].forEach(k => { if (st[k]) base[k] = st[k].bind(st); });
    real = () => base.session();
    st.realSession = real;
    st.session = () => { const v = active(); return v ? v.session : base.session(); };
    const jobIds = v => new Set(base.bookings().filter(b => b.cleanerId === v.id).map(b => b.customerId));
    st.customers = () => { const v = active(); if (!v || v.kind === "manager") return base.customers();
      if (v.kind === "customer") return base.customers().filter(c => c.id === v.id);
      if (v.kind === "cleaner"){ const ids = jobIds(v); return base.customers().filter(c => ids.has(c.id)); }
      return []; };
    st.customer = id => st.customers().find(c => c.id === id) || null;
    st.customerByEmail = email => { email = String(email || "").trim().toLowerCase(); return st.customers().find(c => (c.email || "").toLowerCase() === email) || null; };
    st.bookings = f => { const v = active(); let b = base.bookings(f); if (!v || v.kind === "manager") return b;
      if (v.kind === "customer") return b.filter(x => x.customerId === v.id);
      if (v.kind === "cleaner") return b.filter(x => x.cleanerId === v.id);
      return []; };
    const mine = k => cid => { const v = active(); if (!v || v.kind === "manager") return base[k](cid); return v.kind === "customer" ? base[k](cid || v.id).filter(x => x.customerId === v.id) : []; };
    if (base.bundles) st.bundles = mine("bundles");
    if (base.memberships) st.memberships = mine("memberships");
    ["messages", "timeOff"].forEach(k => { if (base[k]) st[k] = () => { const v = active(); return !v || v.kind === "manager" ? base[k]() : []; }; });
    // Block every change while viewing.
    Object.keys(GD.api).forEach(k => {
      if (READ_OK.includes(k)) return;
      const fn = GD.api[k];
      GD.api[k] = function(){ return active() ? Promise.reject(new Error("View only. Exit “View as” to make changes.")) : fn.apply(this, arguments); };
    });
    // "Sign out" while viewing just ends the view; the admin stays signed in.
    const out = GD.api.signOut; GD.api.signOut = function(){ if (active()){ stop(); return new Promise(() => {}); } write(null); return out.apply(this, arguments); };
    if (active()) banner();
  }
  function active(){
    if (on !== null) return on || null;
    const v = read();
    on = v && isAdmin(real && real()) ? v : false;
    if (v && !on) write(null);
    return on || null;
  }
  function banner(){
    const v = active(); if (!v) return;
    document.body.classList.add("viewing-as");
    document.body.prepend(GD.el("div", {class: "viewas-bar", role: "status"},
      GD.el("span", {}, "👀 Viewing as ", GD.el("b", {text: v.label}), " · view only"),
      GD.el("button", {type: "button", class: "btn small", onclick: stop}, "Exit")));
  }
  /* v: {kind: "manager"|"cleaner"|"customer"|"visitor", id, label, email, userId} */
  function start(v){
    if (!isAdmin(real && real())) return Promise.reject(new Error("Only an admin can do that."));
    const t = Object.assign({}, v);
    t.session = t.kind === "visitor" ? null
      : t.kind === "customer" ? {role: "customer", email: t.email || "", userId: t.userId || null, customerId: t.id, name: t.label}
      : {role: t.kind === "cleaner" ? "cleaner" : "owner", staffRole: t.kind, email: t.email || "", userId: t.id, name: t.name || ""};
    t.from = location.pathname.split("/").pop() + location.hash;
    return Promise.resolve(GD.api.logViewAs ? GD.api.logViewAs(t.kind, t.id || null, t.label).catch(() => {}) : null).then(() => {
      write(t); on = null; location.href = pageFor(t);
    });
  }
  function stop(){ const v = read(); write(null); on = null; location.href = (v && v.from) || "admin.html"; }
  // Pages without accounts (the home page) still show the banner so there's always a way out.
  if (typeof document !== "undefined") document.addEventListener("DOMContentLoaded", () => {
    if (!GD.usesStart && !installed && read()){ const v = read(); on = v; banner(); }
  });
  return {install, start, stop, active: () => active(), isAdmin: () => isAdmin(real ? real() : GD.store.session())};
})();

/* Tests can load this file in Node with a fake window. */
if (typeof module !== "undefined") module.exports = GD;
})();
