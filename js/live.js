/* Ghost Duster live mode: real accounts and data in Supabase (schema "ghostduster").
   Turned on by GD_CONFIG.backend.mode = "live". In demo mode this file does nothing.
   It replaces GD.store's read methods with a cache loaded from the server, and GD.api's
   actions with server calls. Pages don't change. */
(function(){
"use strict";
const CFG = window.GD_CONFIG, GD = window.GD;
const B = CFG.backend || {};
if (B.mode !== "live") return;
GD.mode = "live";

let sb = null;
const cache = {session: null, settings: null, customers: [], bookings: [], bundles: [], memberships: [], busy: [], messages: [], timeOff: [], team: []};

function loadScript(src){
  return new Promise((ok, no) => { const s = document.createElement("script"); s.src = src; s.onload = ok; s.onerror = () => no(new Error("Couldn't load " + src)); document.head.append(s); });
}
const base = (document.currentScript && document.currentScript.src || "").replace(/js\/live\.js.*$/, "");

/* ---------- row mapping (database snake_case -> page camelCase) ---------- */
const mapCustomer = r => ({id: r.id, userId: r.user_id, name: r.name, email: r.email || "", phone: r.phone, address: r.address, sqft: r.sqft, notes: r.notes,
  referralCode: r.referral_code, referredBy: r.referred_by, referralPaid: r.referral_paid, points: r.points, credit: Number(r.credit), createdAt: r.created_at});
const mapBooking = r => ({id: r.id, customerId: r.customer_id, start: r.start_at, end: r.end_at, service: r.service, sqft: r.sqft, addons: r.addons || [],
  price: Number(r.price), plan: r.plan, membershipId: r.membership_id, bundleId: r.bundle_id, status: r.status, skipped: r.skipped,
  paid: r.paid, prepaid: r.prepaid, address: r.address, notes: r.notes, cleanerId: r.cleaner_id || null, videoPath: r.video_path || null});
const mapMessage = r => ({id: r.id, direction: r.direction, source: r.source, contactEmail: r.contact_email, contactName: r.contact_name,
  subject: r.subject, text: r.body_text, read: r.read, archived: r.archived, customerId: r.customer_id, createdAt: r.created_at});
const mapBundle = r => ({id: r.id, customerId: r.customer_id, cleans: r.cleans, used: r.used, price: Number(r.price), purchasedAt: r.purchased_at, expiresAt: r.expires_at});
const mapMember = r => ({id: r.id, customerId: r.customer_id, freq: r.freq, status: r.status, sqft: r.sqft, lockedPrice: Number(r.locked_price),
  skipsUsed: r.skips_used, startedAt: r.started_at, canceledAt: r.canceled_at});

/* Server rules win over config.js so prices can't drift between the site and the database. */
function applyRules(rules){
  if (!rules) return;
  if (rules.pricing) Object.assign(CFG.pricing, rules.pricing);
  if (rules.addons) CFG.addons.forEach(a => { if (a.id in rules.addons) a.price = rules.addons[a.id]; });
  if (rules.clean3) Object.assign(CFG.plans.clean3, rules.clean3);
  if (rules.club){
    CFG.plans.ghostClub.frequencies.forEach(f => { const x = rules.club[f.id]; if (x){ f.days = x.days; f.discount = x.discount; } });
    ["minimumMonths", "skipNoticeHours", "skipsPerYear"].forEach(k => { if (k in rules.club) CFG.plans.ghostClub[k] = rules.club[k]; });
  }
  if (rules.rewards) Object.assign(CFG.rewards, rules.rewards);
  if (rules.schedule) Object.assign(CFG.schedule, rules.schedule);
}

const must = ({data, error}) => { if (error) throw error; return data; };

async function refresh(){
  const st = must(await sb.from("settings").select("id,hours,blocked,timezone,require_payment,booking_open,rules").eq("id", 1).single());
  applyRules(st.rules);
  cache.settings = {hours: st.hours, blocked: st.blocked || [], timezone: st.timezone, requirePayment: st.require_payment, bookingOpen: !!st.booking_open};
  CFG.schedule.hours = st.hours;

  const {data: {session}} = await sb.auth.getSession();
  cache.session = null; cache.customers = []; cache.bookings = []; cache.bundles = []; cache.memberships = []; cache.busy = []; cache.messages = []; cache.timeOff = []; cache.team = [];
  const now = new Date();
  if (session){
    const user = session.user;
    const gname = (user.user_metadata && (user.user_metadata.full_name || user.user_metadata.name)) || "";
    const staff = must(await sb.from("staff").select("role").eq("user_id", user.id).maybeSingle());
    if (staff && staff.role === "cleaner"){
      // Cleaners only get their own jobs (and those customers); the database enforces it.
      cache.session = {role: "cleaner", staffRole: "cleaner", email: user.email, userId: user.id, name: gname};
      const [c, b] = await Promise.all([sb.from("customers").select("*"), sb.from("bookings").select("*").gte("start_at", GD.addDays(now, -30).toISOString()).order("start_at")]);
      cache.customers = must(c).map(mapCustomer); cache.bookings = must(b).map(mapBooking);
    } else if (staff){
      cache.session = {role: "owner", staffRole: staff.role, email: user.email, userId: user.id, name: gname};
      const from = GD.addDays(now, -120).toISOString(), to = GD.addDays(now, 240).toISOString();
      const [c, b, bu, m, ms, to_, tm] = await Promise.all([
        sb.from("customers").select("*").order("name"),
        sb.from("bookings").select("*").gte("start_at", from).lte("start_at", to).order("start_at"),
        sb.from("bundles").select("*"),
        sb.from("memberships").select("*"),
        sb.from("messages").select("id,direction,source,contact_email,contact_name,subject,body_text,read,archived,customer_id,created_at").order("created_at", {ascending: false}).limit(500),
        sb.from("time_off").select("*").gte("end_at", from).order("start_at"),
        sb.rpc("team_members")]);
      cache.customers = must(c).map(mapCustomer); cache.bookings = must(b).map(mapBooking);
      cache.bundles = must(bu).map(mapBundle); cache.memberships = must(m).map(mapMember);
      // The inbox table arrives with the mail setup; until then the dashboard just shows an empty inbox.
      cache.messages = ms.error ? [] : ms.data.map(mapMessage);
      // Time off and team arrive with the team setup (007); until then these stay empty.
      cache.timeOff = to_.error ? [] : to_.data.map(r => ({id: r.id, start: r.start_at, end: r.end_at, cleanerId: r.cleaner_id, note: r.note}));
      cache.team = tm.error ? [] : tm.data.map(r => ({userId: r.user_id, email: r.email, name: r.name, role: r.role}));
    } else {
      let cid = null;
      const r = await sb.rpc("ensure_customer");
      if (r.error && !/not confirmed/.test(r.error.message)) throw r.error;
      cid = r.data || null;
      cache.session = {role: "customer", email: user.email, userId: user.id, customerId: cid,
        name: (user.user_metadata && (user.user_metadata.full_name || user.user_metadata.name)) || ""};
      if (cid){
        const [c, b, bu, m] = await Promise.all([
          sb.from("customers").select("*"), sb.from("bookings").select("*").order("start_at"),
          sb.from("bundles").select("*"), sb.from("memberships").select("*")]);
        cache.customers = must(c).map(mapCustomer); cache.bookings = must(b).map(mapBooking);
        cache.bundles = must(bu).map(mapBundle); cache.memberships = must(m).map(mapMember);
      }
    }
  }
  if (!cache.session || cache.session.role !== "owner"){
    const to = GD.addDays(now, CFG.schedule.bookAheadDays + 2).toISOString();
    cache.busy = must(await sb.rpc("busy_times", {from_ts: now.toISOString(), to_ts: to})).map(x => ({start: x.start_at, end: x.end_at, status: "scheduled"}));
  }
}

/* ---------- reads (same names as the demo store) ---------- */
const S = GD.store;
S.mode = "live";
S.reset = () => {};
S.session = () => cache.session;
S.settings = () => cache.settings;
S.customers = () => cache.customers.slice();
S.customer = id => cache.customers.find(c => c.id === id) || null;
S.customerByEmail = email => { email = String(email || "").trim().toLowerCase(); return cache.customers.find(c => (c.email || "").toLowerCase() === email) || null; };
S.bookings = f => { let b = cache.bookings.slice(); if (f && f.customerId) b = b.filter(x => x.customerId === f.customerId); return b.sort((a, z) => new Date(a.start) - new Date(z.start)); };
S.bundles = cid => cache.bundles.filter(x => !cid || x.customerId === cid);
S.messages = () => cache.messages.slice();
S.timeOff = () => cache.timeOff.slice();
S.team = () => cache.team.slice();
S.reload = () => call(refresh);
S.memberships = cid => cache.memberships.filter(x => !cid || x.customerId === cid);
S.busy = exceptId => {
  if (cache.session && cache.session.role === "owner") return cache.bookings.filter(b => b.id !== exceptId && b.status !== "canceled").map(b => ({start: b.start, end: b.end, status: "scheduled"}))
    .concat(cache.timeOff.filter(o => !o.cleanerId).map(o => ({start: o.start, end: o.end, status: "off"})));
  const mine = exceptId && cache.bookings.find(b => b.id === exceptId);
  return cache.busy.filter(x => !(mine && new Date(x.start).getTime() === new Date(mine.start).getTime() && new Date(x.end).getTime() === new Date(mine.end).getTime()));
};

/* ---------- friendly errors ---------- */
const FRIENDLY = [
  [/video required/, "Please add a short walkthrough video of your space."],
  [/video not found/, "Your video didn't finish uploading. Please add it again."],
  [/exceeded the maximum allowed size|Payload too large|413/, "That video is too big (50 MB max). Record it here instead, or trim it to about a minute."],
  [/admin only/, "Only an admin can do that."],
  [/last admin/, "There has to be at least one admin."],
  [/bad email/, "Please enter a valid email."],
  [/booking closed/, "Online booking isn't open yet. Please send us a message and we'll get you booked."],
  [/time not available/, "Sorry, that time was just taken. Please pick another."],
  [/too close to change/, "It's less than " + CFG.schedule.cancelNoticeHours + " hours before your clean, so please send us a message to change it."],
  [/no skips left/, "You've used all your skips this year. You can move this visit instead."],
  [/not with Ghost Club/, "Clean 3 can't be combined with Ghost Club. Your member rate already saves you more."],
  [/one bundle per quarter/, "Clean 3 is limited to one bundle every 3 months."],
  [/already a member/, "You're already a Ghost Club member."],
  [/custom quote/, "This home size needs a custom quote. Please send us a video."],
  [/minimum term/, "Ghost Club has a " + CFG.plans.ghostClub.minimumMonths + "-month minimum."],
  [/bundle not available/, "This bundle can't be used anymore."],
  [/email not confirmed/, "Please confirm your email first. Check your inbox for the link."],
  [/JWT|not signed in/, "Please sign in again."],
  [/Failed to fetch|NetworkError/, "We couldn't reach the server. Check your internet and try again."]
];
function friendly(e){
  const m = (e && (e.message || e.error_description)) || String(e);
  for (const [re, txt] of FRIENDLY) if (re.test(m)) return new Error(txt);
  console.error("[GhostDuster]", e);
  return new Error("Something went wrong. Please try again.");
}
const call = async (fn) => { try { return await fn(); } catch(e){ throw friendly(e); } };
const mailCall = async (fn) => { try { return await fn(); } catch(e){ throw e.friendly ? e : friendly(e); } };
const rpc = (name, args) => call(async () => must(await sb.rpc(name, args)));
const back = () => location.href.split("#")[0];
/* Mail goes through the "mail" edge function (it holds the email service's key, never the browser). */
async function mailFn(route, body, signedIn){
  const headers = {"Content-Type": "application/json", apikey: B.key};
  if (signedIn){
    const {data: {session}} = await sb.auth.getSession();
    if (!session) throw new Error("not signed in");
    headers.Authorization = "Bearer " + session.access_token;
  }
  const r = await fetch(B.url.replace(/\/$/, "") + "/functions/v1/ghostduster-mail/" + route, {method: "POST", headers, body: JSON.stringify(body)});
  const out = await r.json().catch(() => ({}));
  if (!r.ok){ const e = new Error(out.error || ("mail " + r.status)); e.friendly = !!out.error && r.status < 500; throw e; }
  return out;
}

/* ---------- actions ---------- */
GD.api = {
  signInEmail: (email) => call(async () => {
    must(await sb.auth.signInWithOtp({email: String(email).trim().toLowerCase(), options: {emailRedirectTo: back(), shouldCreateUser: true}}));
    return {sent: true};
  }),
  signInGoogle: () => call(async () => { must(await sb.auth.signInWithOAuth({provider: "google", options: {redirectTo: back()}})); return {redirecting: true}; }),
  /* Google's own button (Google Identity Services). The sign-in screen then names ghostduster.com.
     Needs backend.googleClientId; without it the page keeps the redirect button. */
  renderGoogle: async (box, o) => {
    if (!B.googleClientId) throw new Error("no Google client id");
    if (!(window.google && google.accounts && google.accounts.id)) await loadScript("https://accounts.google.com/gsi/client");
    const raw = Array.from(crypto.getRandomValues(new Uint8Array(24)), x => x.toString(16).padStart(2, "0")).join("");
    const hash = Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(raw))), x => x.toString(16).padStart(2, "0")).join("");
    google.accounts.id.initialize({client_id: B.googleClientId, nonce: hash, use_fedcm_for_button: true, ux_mode: "popup", context: "signin",
      callback: async (resp) => {
        if (o.before) o.before();
        GD.toast("Signing you in\u2026", 1500);
        try { must(await sb.auth.signInWithIdToken({provider: "google", token: resp.credential, nonce: raw})); await refresh(); }
        catch(e){ GD.toast(friendly(e).message, 4500); return; }
        if (o.done) o.done();
      }});
    const slot = document.createElement("div");
    box.textContent = ""; box.append(slot);
    const w = Math.max(200, Math.min(400, Math.round(box.getBoundingClientRect().width) || 320));
    google.accounts.id.renderButton(slot, {type: "standard", theme: "outline", size: "large", text: "continue_with", shape: "pill", logo_alignment: "center", width: w});
  },
  logViewAs: (kind, id, label) => call(async () => { const r = await sb.rpc("log_view_as", {p_kind: kind, p_target: id, p_label: label || ""}); if (r.error) console.warn("[GhostDuster] view-as log:", r.error.message); }),
  signOut: () => call(async () => { await sb.auth.signOut(); await refresh(); }),

  book: (o) => call(async () => {
    const d = o.details || {};
    const id = must(await sb.rpc("book_clean", {p_start: new Date(o.start).toISOString(), p_service: o.service, p_sqft: Number(o.sqft) || null,
      p_addons: o.addons || [], p_plan: o.plan, p_freq: o.freq || null,
      p_details: {name: d.name || "", phone: d.phone || "", address: d.address || "", notes: d.notes == null ? null : d.notes, referral: d.ref || "", video: o.videoPath || null},
      p_bundle: o.bundleId || null}));
    await refresh();
    return cache.bookings.find(b => b.id === id) || {id, start: new Date(o.start).toISOString(), end: new Date(o.start).toISOString()};
  }),
  reschedule: async (id, start) => { await rpc("reschedule_booking", {p_id: id, p_start: start.toISOString()}); await refresh(); },
  cancel: async (id) => { const r = await rpc("cancel_booking", {p_id: id}); await refresh(); return r; },
  cancelMembership: async (id) => { await rpc("cancel_membership", {p_id: id}); await refresh(); },
  updateProfile: (p) => call(async () => {
    const row = {}; ["name", "phone", "address", "sqft", "notes"].forEach(k => { if (k in p) row[k] = p[k]; });
    must(await sb.from("customers").update(row).eq("id", cache.session.customerId)); await refresh();
  }),

  /* owner */
  complete: async (id) => { const r = await rpc("complete_booking", {p_id: id}); await refresh(); return r; },
  markPaid: (id) => call(async () => { must(await sb.from("bookings").update({paid: true}).eq("id", id)); await refresh(); }),
  move: (id, start) => call(async () => {
    const b = cache.bookings.find(x => x.id === id); const dur = new Date(b.end) - new Date(b.start);
    must(await sb.from("bookings").update({start_at: start.toISOString(), end_at: new Date(start.getTime() + dur).toISOString()}).eq("id", id)); await refresh();
  }),
  ownerCancel: (id) => call(async () => {
    const b = cache.bookings.find(x => x.id === id);
    must(await sb.from("bookings").update({status: "canceled"}).eq("id", id));
    if (b && b.bundleId){ const bd = cache.bundles.find(x => x.id === b.bundleId); if (bd) must(await sb.from("bundles").update({used: Math.max(0, bd.used - 1)}).eq("id", bd.id)); }
    await refresh();
  }),
  ownerBook: (o) => call(async () => {
    let cid = o.customerId;
    if (!cid){
      const n = o.newCustomer;
      const row = must(await sb.from("customers").insert({name: n.name, phone: n.phone, email: n.email || null, address: n.address || "", sqft: o.sqft || 0}).select("id").single());
      cid = row.id;
    }
    const c = cache.customers.find(x => x.id === cid) || {address: (o.newCustomer || {}).address || ""};
    must(await sb.from("bookings").insert({customer_id: cid, service: o.service, sqft: o.sqft, start_at: o.start.toISOString(),
      end_at: GD.addMin(o.start, o.minutes).toISOString(), price: o.price, plan: "once", paid: false, address: c.address || "", notes: o.notes || ""}));
    await refresh();
  }),
  saveCustomer: (c) => call(async () => {
    const row = {}; const map = {name: "name", phone: "phone", email: "email", address: "address", sqft: "sqft", notes: "notes"};
    Object.keys(map).forEach(k => { if (k in c) row[map[k]] = c[k] === "" && k === "email" ? null : c[k]; });
    must(await sb.from("customers").update(row).eq("id", c.id)); await refresh();
  }),
  markMessage: (id, patch) => call(async () => {
    const row = {}; if ("read" in patch) row.read = !!patch.read; if ("archived" in patch) row.archived = !!patch.archived;
    must(await sb.from("messages").update(row).eq("id", id));
    const m = cache.messages.find(x => x.id === id); if (m) Object.assign(m, patch);
  }),
  sendMail: (o) => mailCall(async () => { const r = await mailFn("send", {to: o.to, subject: o.subject || "", text: o.text, replyTo: o.replyTo || null}, true); await refresh(); return r; }),
  sendContact: (o) => mailCall(() => mailFn("contact", {name: o.name, email: o.email, message: o.message, website: o.website || ""}, false)),
  /* walkthrough videos: private bucket, each person uploads into their own folder */
  uploadVideo: (file, onProgress) => call(async () => {
    const {data: {session}} = await sb.auth.getSession();
    if (!session) throw new Error("not signed in");
    const type = (file.type || "video/webm").split(";")[0];
    const ext = {"video/mp4": "mp4", "video/quicktime": "mov", "video/x-m4v": "m4v", "video/3gpp": "3gp"}[type] || "webm";
    const path = `${session.user.id}/${Date.now()}-${Math.random().toString(36).slice(2, 8)}.${ext}`;
    if (onProgress) onProgress(0);
    must(await sb.storage.from("walkthroughs").upload(path, file, {contentType: type, upsert: false}));
    if (onProgress) onProgress(1);
    return path;
  }),
  videoUrl: (path) => call(async () => must(await sb.storage.from("walkthroughs").createSignedUrl(path, 3600)).signedUrl),
  /* team and time off (admin / manager) */
  addTimeOff: (o) => call(async () => { must(await sb.from("time_off").insert({start_at: o.start.toISOString(), end_at: o.end.toISOString(), note: o.note || ""})); await refresh(); }),
  removeTimeOff: (id) => call(async () => { must(await sb.from("time_off").delete().eq("id", id)); await refresh(); }),
  assignCleaner: (id, userId) => call(async () => { must(await sb.from("bookings").update({cleaner_id: userId || null}).eq("id", id)); await refresh(); }),
  teamList: () => rpc("team_list", {}).then(r => (r || []).map(x => ({email: x.email, name: x.name, role: x.role, joined: x.joined}))),
  teamSet: (email, role, name) => rpc("team_set", {p_email: email, p_role: role, p_name: name || ""}).then(refresh),
  teamRemove: (email) => rpc("team_remove", {p_email: email}).then(refresh),
  /* Only send what changed on this screen, so saving hours from an older tab or another phone
     can't flip the Online booking switch someone else just changed (and vice versa). */
  saveSettings: (s) => call(async () => {
    const was = cache.settings || {}, row = {};
    if (JSON.stringify(s.hours) !== JSON.stringify(was.hours)) row.hours = s.hours;
    if (JSON.stringify(s.blocked || []) !== JSON.stringify(was.blocked || [])) row.blocked = s.blocked || [];
    if (typeof s.bookingOpen === "boolean" && s.bookingOpen !== was.bookingOpen) row.booking_open = s.bookingOpen;
    if (Object.keys(row).length) must(await sb.from("settings").update(row).eq("id", 1));
    await refresh();
  })
};

GD.ready = (async () => {
  if (!B.url || !B.key) throw new Error("Live mode needs backend.url and backend.key in config.js");
  if (!window.supabase) await loadScript(base + "js/vendor/supabase-2.119.0.js");
  sb = window.supabase.createClient(B.url, B.key, {db: {schema: "ghostduster"}, auth: {persistSession: true, detectSessionInUrl: true, flowType: "pkce"}});
  // Finish an email-link or Google sign-in that just landed back on this page.
  const code = new URLSearchParams(location.search).get("code");
  if (code){
    try { await sb.auth.exchangeCodeForSession(code); } catch(_){ /* already exchanged by detectSessionInUrl */ }
    const u = new URL(location.href); u.searchParams.delete("code"); history.replaceState(null, "", u.toString());
  }
  await refresh();
  sb.auth.onAuthStateChange(ev => { if (ev === "SIGNED_OUT") cache.session = null; });
})();
})();
