// Ghost Duster mail: one Supabase Edge Function with three routes.
// Deployed as "ghostduster-mail" in the shared Vibe Velo project (folder name stays "mail").
//   POST /functions/v1/ghostduster-mail/inbound  Resend "email.received" webhook (signature checked)
//   POST /functions/v1/ghostduster-mail/contact  the site's "Send us a message" form (public, rate limited)
//   POST /functions/v1/ghostduster-mail/send     Jen (or her manager) replies from the dashboard (staff sign-in required)
// Deploy with "Verify JWT" OFF: this code checks every caller itself.
// Secrets are shared by every function in the project, so Ghost Duster's own ones start with GD_:
//   GD_RESEND_WEBHOOK_SECRET (required). GD_RESEND_API_KEY (optional; falls back to the project's RESEND_API_KEY).
//   Optional: GD_MAIL_FROM (default "Ghost Duster <hello@ghostduster.com>"), GD_SITE_URL (default https://ghostduster.com).
// The Resend account is shared with other apps (Nooga Music), and Resend webhooks are account-wide,
// so inbound only handles mail addressed to GD_DOMAIN (default ghostduster.com).
import { createClient } from "npm:@supabase/supabase-js@2";

const FROM = Deno.env.get("GD_MAIL_FROM") || "Ghost Duster <hello@ghostduster.com>";
const FROM_ADDR = (FROM.match(/<([^>]+)>/)?.[1] || FROM).toLowerCase();
const SITE = Deno.env.get("GD_SITE_URL") || "https://ghostduster.com";
const GD_DOMAIN = (Deno.env.get("GD_DOMAIN") || "ghostduster.com").toLowerCase();
const RESEND = "https://api.resend.com";
const ALLOWED_ORIGINS = [SITE, "https://www.ghostduster.com", "http://localhost:8000"];

function secretKey(): string {
  try { const k = JSON.parse(Deno.env.get("SUPABASE_SECRET_KEYS") || "{}").default; if (k) return k; } catch (_) { /* fall through */ }
  return Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || "";
}
const admin = createClient(Deno.env.get("SUPABASE_URL")!, secretKey(), {
  db: { schema: "ghostduster" }, auth: { persistSession: false, autoRefreshToken: false },
});

function cors(req: Request): Record<string, string> {
  const o = req.headers.get("origin") || "";
  return {
    "Access-Control-Allow-Origin": ALLOWED_ORIGINS.includes(o) ? o : SITE,
    "Access-Control-Allow-Headers": "authorization, apikey, content-type",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Vary": "Origin",
  };
}
const json = (req: Request, body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors(req), "Content-Type": "application/json" } });

const EMAIL_RE = /^[^\s@<>,;"]+@[^\s@<>,;"]+\.[^\s@<>,;"]+$/;
const clean = (s: unknown, max: number) => String(s ?? "").replace(/\r/g, "").trim().slice(0, max);
const esc = (s: string) => s.replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]!));
const oneLine = (s: string) => s.replace(/[\r\n]+/g, " ").trim();
const bareAddr = (a: unknown) => (String(a ?? "").match(/<([^>]+)>/)?.[1] || String(a ?? "")).trim().toLowerCase();
const toList = (v: unknown): string[] => (Array.isArray(v) ? v : v ? [v] : []).map(bareAddr);
const forUs = (addrs: string[]) => addrs.some(a => a.endsWith("@" + GD_DOMAIN));

async function resend(path: string, init: RequestInit = {}) {
  const key = Deno.env.get("GD_RESEND_API_KEY") || Deno.env.get("RESEND_API_KEY");
  if (!key) throw new Error("GD_RESEND_API_KEY / RESEND_API_KEY is not set");
  const r = await fetch(RESEND + path, { ...init, headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json", ...(init.headers || {}) } });
  const body = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(`Resend ${path} ${r.status}: ${JSON.stringify(body).slice(0, 300)}`);
  return body;
}

async function ownerEmails(): Promise<string[]> {
  // Heads-ups go to the people who run the business, not to cleaners.
  const { data, error } = await admin.from("owner_emails").select("email").in("role", ["admin", "manager", "owner"]);
  if (error) throw error;
  return (data || []).map((r: { email: string }) => r.email);
}
async function customerIdFor(email: string): Promise<string | null> {
  const { data } = await admin.from("customers").select("id").eq("email", email).limit(1).maybeSingle();
  return data?.id ?? null;
}

// Short heads-up to Jen's own inbox. Never includes the message body, so nothing
// private sits in her Gmail twice, and never blocks saving the message.
async function notifyOwner(name: string, email: string, subject: string) {
  try {
    const to = await ownerEmails();
    if (!to.length) return;
    const who = name ? `${name} (${email})` : email;
    await resend("/emails", { method: "POST", body: JSON.stringify({
      from: FROM, to, subject: `New message: ${oneLine(subject) || "(no subject)"}`.slice(0, 200),
      text: `${who} sent Ghost Duster a message.\n\nRead and reply: ${SITE}/admin.html#inbox\n`,
      html: `<p><b>${esc(who)}</b> sent Ghost Duster a message.</p><p><a href="${SITE}/admin.html#inbox">Read and reply in your dashboard</a></p>`,
    }) });
  } catch (e) { console.error("notify failed", e); }
}

/* ---------- Svix signature check (Resend webhooks) ---------- */
function b64ToBytes(b64: string) { const s = atob(b64); return Uint8Array.from(s, c => c.charCodeAt(0)); }
function timingSafeEqual(a: string, b: string) {
  if (a.length !== b.length) return false;
  let r = 0; for (let i = 0; i < a.length; i++) r |= a.charCodeAt(i) ^ b.charCodeAt(i); return r === 0;
}
async function verifySvix(req: Request, raw: string): Promise<boolean> {
  const secret = Deno.env.get("GD_RESEND_WEBHOOK_SECRET") || "";
  const id = req.headers.get("svix-id"), ts = req.headers.get("svix-timestamp"), sigs = req.headers.get("svix-signature");
  if (!secret || !id || !ts || !sigs) return false;
  if (Math.abs(Date.now() / 1000 - Number(ts)) > 300) return false; // replay window: 5 minutes
  const key = await crypto.subtle.importKey("raw", b64ToBytes(secret.replace(/^whsec_/, "")), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const mac = new Uint8Array(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(`${id}.${ts}.${raw}`)));
  const expected = btoa(String.fromCharCode(...mac));
  return sigs.split(" ").some(s => { const [v, sig] = s.split(","); return v === "v1" && !!sig && timingSafeEqual(sig, expected); });
}

/* ---------- routes ---------- */
async function inbound(req: Request) {
  const raw = await req.text();
  if (!(await verifySvix(req, raw))) return json(req, { error: "bad signature" }, 401);
  const ev = JSON.parse(raw);
  if (ev.type !== "email.received") return json(req, { ignored: ev.type });
  const id = String(ev.data?.email_id || "");
  if (!id) return json(req, { error: "no email id" }, 400);

  // Skip mail for other apps on the shared Resend account before touching it.
  const evRcpts = [...toList(ev.data?.to), ...toList(ev.data?.cc)];
  if (evRcpts.length && !forUs(evRcpts)) return json(req, { ignored: "other domain" });

  const { data: seen } = await admin.from("messages").select("id").eq("resend_id", id).maybeSingle();
  if (seen) return json(req, { ok: true, duplicate: true });

  const m = await resend(`/emails/receiving/${encodeURIComponent(id)}`);
  if (!evRcpts.length && !forUs([...toList(m.to), ...toList(m.cc)])) return json(req, { ignored: "other domain" });
  const fromHeader = String(m.headers?.from || m.from || "");
  const fromAddr = (fromHeader.match(/<([^>]+)>/)?.[1] || m.from || "").trim().toLowerCase();
  const fromName = clean(fromHeader.replace(/<[^>]*>/, "").replace(/"/g, ""), 200);
  if (!EMAIL_RE.test(fromAddr) || fromAddr === FROM_ADDR) return json(req, { ignored: "sender" });

  const subject = clean(m.subject, 500);
  const row = {
    direction: "in", source: "email", contact_email: fromAddr, contact_name: fromName === fromAddr ? "" : fromName,
    subject, body_text: clean(m.text || "", 200000), body_html: m.html ? String(m.html).slice(0, 500000) : null,
    message_id: m.message_id || null, in_reply_to: m.headers?.["in-reply-to"] || null,
    resend_id: id, customer_id: await customerIdFor(fromAddr),
  };
  const { error } = await admin.from("messages").insert(row);
  if (error && !/duplicate key/.test(error.message)) throw error;
  if (!error) await notifyOwner(row.contact_name, fromAddr, subject);
  return json(req, { ok: true });
}

async function contact(req: Request) {
  const b = await req.json().catch(() => ({}));
  if (b.website) return json(req, { ok: true }); // honeypot: bots fill the hidden field
  const name = clean(b.name, 200), email = clean(b.email, 320).toLowerCase(), text = clean(b.message, 5000);
  if (!name || !EMAIL_RE.test(email) || text.length < 2) return json(req, { error: "Please add your name, a valid email and a message." }, 400);

  const hourAgo = new Date(Date.now() - 3600_000).toISOString();
  const mine = await admin.from("messages").select("id", { count: "exact", head: true }).eq("source", "form").eq("contact_email", email).gte("created_at", hourAgo);
  const all = await admin.from("messages").select("id", { count: "exact", head: true }).eq("source", "form").gte("created_at", hourAgo);
  if ((mine.count ?? 0) >= 3 || (all.count ?? 0) >= 40) return json(req, { error: "Thanks! We already have your message and will reply soon." }, 429);

  const subject = clean(b.subject, 200) || "Message from ghostduster.com";
  const { error } = await admin.from("messages").insert({
    direction: "in", source: "form", contact_email: email, contact_name: name, subject, body_text: text,
    customer_id: await customerIdFor(email),
  });
  if (error) throw error;
  await notifyOwner(name, email, subject);
  return json(req, { ok: true });
}

async function send(req: Request) {
  const token = (req.headers.get("authorization") || "").replace(/^Bearer\s+/i, "");
  const { data: u, error: ue } = await admin.auth.getUser(token);
  if (ue || !u?.user) return json(req, { error: "not signed in" }, 401);
  const { data: staff } = await admin.from("staff").select("role").eq("user_id", u.user.id).maybeSingle();
  if (!staff || !["admin", "manager", "owner"].includes(staff.role)) return json(req, { error: "owner only" }, 403);

  const b = await req.json().catch(() => ({}));
  const to = clean(b.to, 320).toLowerCase(), text = clean(b.text, 20000);
  let subject = oneLine(clean(b.subject, 300));
  if (!EMAIL_RE.test(to) || !text) return json(req, { error: "Add who it's to and a message." }, 400);

  let inReplyTo: string | null = null, refs: string | null = null;
  if (b.replyTo) {
    const { data: orig } = await admin.from("messages").select("message_id,subject,contact_email").eq("id", b.replyTo).maybeSingle();
    if (orig && orig.contact_email === to) {
      inReplyTo = orig.message_id || null; refs = orig.message_id || null;
      if (!subject) subject = /^re:/i.test(orig.subject) ? orig.subject : `Re: ${orig.subject}`;
    }
  }
  if (!subject) subject = "Ghost Duster";

  const html = `<div style="font-family:system-ui,Arial,sans-serif;font-size:15px;line-height:1.5;white-space:pre-wrap">${esc(text)}</div>`
    + `<p style="font-family:system-ui,Arial,sans-serif;font-size:13px;color:#666">Ghost Duster · <a href="${SITE}">${SITE.replace(/^https?:\/\//, "")}</a></p>`;
  const headers: Record<string, string> = {};
  if (inReplyTo) { headers["In-Reply-To"] = inReplyTo; headers["References"] = refs!; }
  const sent = await resend("/emails", { method: "POST", body: JSON.stringify({ from: FROM, to: [to], reply_to: FROM_ADDR, subject, text, html, headers }) });

  const { data: row, error } = await admin.from("messages").insert({
    direction: "out", source: "email", contact_email: to, contact_name: "", subject, body_text: text,
    in_reply_to: inReplyTo, resend_id: sent.id ? `out:${sent.id}` : null, customer_id: await customerIdFor(to), read: true,
  }).select("id").single();
  if (error) throw error;
  if (b.replyTo) await admin.from("messages").update({ read: true }).eq("id", b.replyTo);
  return json(req, { ok: true, id: row.id });
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors(req) });
  if (req.method !== "POST") return json(req, { error: "POST only" }, 405);
  const route = new URL(req.url).pathname.split("/").filter(Boolean).pop();
  try {
    if (route === "inbound") return await inbound(req);
    if (route === "contact") return await contact(req);
    if (route === "send") return await send(req);
    return json(req, { error: "not found" }, 404);
  } catch (e) {
    console.error(route, e);
    return json(req, { error: "Something went wrong. Please try again." }, 500);
  }
});
