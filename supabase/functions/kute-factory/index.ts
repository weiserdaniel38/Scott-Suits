// Scott Suits -- talks to the factory's Kute Tailor Open API
// (https://platform.kutetailor.com/api) for the shop admin.
//
// How it's called: POST with
//   Authorization: Bearer <admin's sign-in token>   (the shop admin's page)
// or
//   x-webhook-secret: <WEBHOOK_SECRET>              (server-side jobs/tests)
// or the service role key as the Bearer token (Supabase dashboard tests)
// and a JSON body naming one action:
//   { action: "archive", name: "crafts", params: { ... } }
//       one of the factory's code lists (categories, crafts, specials, fits,
//       bodyMeasurements, finishedMeasurements, sizeTypes, standardSizes,
//       embroideries)
//   { action: "fabric", code: "DZZ0110" }   fabric photo, stock and price
//   { action: "stock", code: "DZZ0110" }    fabric stock only
//   { action: "status", orderNo: "..." }    production status + waybill
//   { action: "order_detail", orderNo: "..." }  the whole factory order: its
//       exact price (ordenprice), dates, waybill, options and sizes
//   { action: "size", orderNo: "..." }      the order's saved sizes
//   { action: "factory_preview", id, height, heightUnit, weight, weightUnit }
//       the factory order one suit (orders row id) would make, with
//       warnings; nothing is sent
//   { action: "factory_draft", ...same }  saves that suit as a DRAFT order
//       on the factory site (submit is always false; the admin submits it
//       there) and keeps the factory's order number on the row. Sending
//       again updates the same draft.
//   { action: "factory_redraft", id }  the admin deleted the suit's draft
//       on the factory site: saves a NEW draft (old one must be a draft;
//       the factory's duplicate check stops it if the old one is still there;
//       with newRef: true, after the admin checked My Cart, it goes under
//       the next reference SS-...-1B)
//   { action: "factory_submit", id }  SUBMITS that suit's own saved draft
//       for production (Daniel, 2026-11-03: submit from his phone). Only
//       its own draft (same order number, still a draft at the factory) is
//       submitted; it never makes a new order. Admin sign-in only.
//   { action: "factory_status", id }  the suit's factory status; moves the
//       order's shipping step forward to match and, when it moves, emails
//       (and texts) the customer through send-shipping-update
//   { action: "factory_status_all" }  factory_status for every suit still
//       at the factory, plus DHL tracking (Shippo) of the factory's box to
//       the shop (picked up -> on its way from the factory, delivered ->
//       final inspection with us), plus the carrier's tracking (Shippo) for
//       orders shipped to the customer (shipped / out for delivery /
//       delivered); run every hour by pg_cron (see
//       supabase/sql/32_factory_status_hourly.sql), which signs in with the
//       x-cron-token header and may run only this action
//   { action: "factory_probe", id, set: { column: value }, swap?: { code: newCode }, orderNo? }
//       saves a TEST draft of that suit with some choices changed, to see
//       which combinations the factory refuses; the row is not changed
//   { action: "fabric_stock_all" }  checks the factory's stock (metres) and
//       price per metre of every fabric on the site; copies the live prices
//       into the admin-only shop_costs row (so "My Cost" and order profit
//       match what the factory charges) and saves stock as fabric-stock.json in the
//       public suit-images storage bucket, which the site reads to hide fabrics without enough cloth for a suit; run
//       daily by pg_cron (supabase/sql/37_fabric_stock_daily.sql) with the
//       same x-cron-token as factory_status_all (Daniel, 2026-11-01)
//   { action: "track", carrier: "DHL", number: "4804475874" }
//       where a parcel is now, from Shippo's tracking (no cost, nothing is
//       bought or changed): status, latest event, place, ETA and history.
//       For the admin's All Orders "Tracking" box: the factory's DHL
//       shipment to the shop and the shop's label to the customer (Daniel,
//       2026-11-12). Also allowed for the read-only lookup token.
//   { action: "set_waybill", order_id, waybill }  the admin types the
//       factory's DHL waybill on an order when the factory site has it but
//       the factory API doesn't (admin sign-in only)
//   { action: "sync" }   saves every code list (crafts for each garment
//       category) into public.factory_codes and returns row counts. Can be
//       run from the Supabase dashboard's function "Test" button (service
//       role key).
// Read-only lookups for Claude: the database function public.kute_lookup()
// (supabase/sql/21_factory_lookup.sql) calls this with the x-lookup-token
// header, which may run only the actions in LOOKUP_ACTIONS (status, order_detail, size, stock,
// fabric, archive, factory_preview, factory_probe). They change nothing
// here; factory_probe only saves a test DRAFT at the factory (never
// submitted) to find option conflicts (Daniel, 2026-10-25).
// Only factory_submit submits an order, and only the admin's own sign-in
// (never the lookup or cron tokens) can run it.
//
// Signing (the factory's "Signature Authentication"): each request carries
// X-OPENAPI-CLIENT-ID, -TIMESTAMP (ms), -NONCE and -SIGNATURE, where the
// signature is lowercase hex HMAC-SHA256(secret, clientId + timestamp +
// nonce + METHOD + path), with the path as documented (no /api prefix, no
// query string).
//
// Secrets (Supabase Dashboard > Edge Functions > Secrets):
//   KUTE_CLIENT_ID        the factory platform username (from Get credentials)
//   KUTE_SIGNING_SECRET   the signing secret (from Get credentials)
//   WEBHOOK_SECRET        already set for the welcome email
// SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are provided automatically.

import { createClient } from "jsr:@supabase/supabase-js@2";
import { buildFactoryOrder, defaultFactoryRef, FACTORY_STAGE, SHIPPING_ORDER, type Catalog, type EmbCodes, type SizeRanges } from "./order.ts";

const env = (k: string, d = "") => (Deno.env.get(k) || d).trim();
const BASE = "https://platform.kutetailor.com/api";

const supabase = createClient(env("SUPABASE_URL"), env("SUPABASE_SERVICE_ROLE_KEY"), {
  auth: { persistSession: false },
});

const CORS = {
  "access-control-allow-origin": "*",
  "access-control-allow-headers": "content-type, apikey, authorization, x-webhook-secret, x-cron-token, x-lookup-token",
  "access-control-allow-methods": "POST, OPTIONS",
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...CORS, "content-type": "application/json" } });

const ARCHIVES = new Set([
  "categories", "crafts", "specials", "fits", "bodyMeasurements",
  "finishedMeasurements", "sizeTypes", "standardSizes", "embroideries",
]);

async function hmacHex(secret: string, text: string): Promise<string> {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey("raw", enc.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const sig = new Uint8Array(await crypto.subtle.sign("HMAC", key, enc.encode(text)));
  return Array.from(sig, (b) => b.toString(16).padStart(2, "0")).join("");
}

// One signed call to the factory. `path` is the documented path, e.g.
// "/craft/openApi/archives/crafts"; query values go in `query`.
export async function kute(method: string, path: string, query: Record<string, string> = {}, body?: unknown) {
  const clientId = env("KUTE_CLIENT_ID");
  const secret = env("KUTE_SIGNING_SECRET");
  if (!clientId || !secret) throw new Error("KUTE_CLIENT_ID / KUTE_SIGNING_SECRET are not set");
  const ts = String(Date.now());
  const nonce = crypto.randomUUID().replace(/-/g, "");
  const signature = await hmacHex(secret, clientId + ts + nonce + method.toUpperCase() + path);
  const qs = new URLSearchParams(query).toString();
  const res = await fetch(BASE + path + (qs ? "?" + qs : ""), {
    method,
    headers: {
      "Accept": "application/json",
      "Accept-Language": "en_US",
      "X-OPENAPI-CLIENT-ID": clientId,
      "X-OPENAPI-TIMESTAMP": ts,
      "X-OPENAPI-NONCE": nonce,
      "X-OPENAPI-SIGNATURE": signature,
      ...(body === undefined ? {} : { "Content-Type": "application/json" }),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  let data: unknown = text;
  try {
    data = JSON.parse(text);
  } catch {
    // keep the raw text
  }
  return { httpStatus: res.status, data };
}

// Every code in a code list tree (records nest under `children`).
function walk(nodes: unknown, out: Record<string, unknown>[] = []) {
  if (Array.isArray(nodes)) {
    for (const n of nodes as Record<string, unknown>[]) {
      out.push(n);
      walk(n.children, out);
    }
  }
  return out;
}

async function save(list: string, category: string, data: unknown) {
  const { error } = await supabase.from("factory_codes")
    .upsert({ list, category, data, fetched_at: new Date().toISOString() });
  if (error) throw new Error("saving " + list + ": " + error.message);
}

// Code lists that don't depend on the garment, and those fetched once per
// garment category (categoryCode), e.g. MXF jacket, MXK trousers.
const GLOBAL_LISTS = ["categories", "sizeTypes"];
const PER_CATEGORY = ["crafts", "specials", "fits", "bodyMeasurements", "finishedMeasurements", "standardSizes", "embroideries"];

async function syncCodes() {
  const counts: Record<string, unknown> = {};
  const count = (r: { httpStatus: number; data: unknown }) => {
    const d = (r.data as Record<string, unknown>)?.data;
    return r.httpStatus === 200 && Array.isArray(d) ? walk(d).length : { httpStatus: r.httpStatus };
  };
  let categories: Record<string, unknown>[] = [];
  for (const name of GLOBAL_LISTS) {
    const r = await kute("GET", "/craft/openApi/archives/" + name);
    await save(name, "", r.data);
    counts[name] = count(r);
    if (name === "categories") categories = walk((r.data as Record<string, unknown>)?.data);
  }
  for (const c of categories) {
    const code = String(c.code || "");
    if (!code) continue;
    await Promise.all(PER_CATEGORY.map(async (name) => {
      const r = await kute("GET", "/craft/openApi/archives/" + name, { categoryCode: code });
      await save(name, code, r.data);
      counts[name + " " + code] = count(r);
    }));
  }
  return counts;
}

// The live site's catalog.js (option names and their factory codes).
async function loadCatalog(): Promise<{ jacket: Catalog; pants: Catalog; vest?: Catalog }> {
  const url = env("SITE_URL", "https://scottssuits.com").replace(/\/$/, "") + "/catalog.js?t=" + Date.now();
  const res = await fetch(url);
  if (!res.ok) throw new Error("couldn't load the site catalog (" + res.status + ")");
  const src = await res.text();
  const got = new Function("window", "document", src + "\n;return { jacket: JACKET_CATALOG, pants: PANTS_CATALOG, vest: typeof VEST_CATALOG !== 'undefined' ? VEST_CATALOG : undefined };")({}, {});
  return got as { jacket: Catalog; pants: Catalog; vest?: Catalog };
}

async function loadEmbCodes(): Promise<{ MXF?: EmbCodes; MXK?: EmbCodes }> {
  const { data } = await supabase.from("factory_codes").select("category, data").eq("list", "embroideries").in("category", ["MXF", "MXK"]);
  const out: Record<string, EmbCodes> = {};
  for (const r of data || []) {
    const d = (r.data as Record<string, any>)?.data || {};
    out[r.category] = { fonts: d.fonts || [], colors: d.colors || [] };
  }
  return out;
}

// The factory's allowed range for each measurement position, for body or
// finished measurements.
async function loadSizeRanges(body: boolean): Promise<{ MXF?: SizeRanges; MXK?: SizeRanges; MMJ?: SizeRanges }> {
  const { data } = await supabase.from("factory_codes").select("category, data")
    .eq("list", body ? "bodyMeasurements" : "finishedMeasurements").in("category", ["MXF", "MXK", "MMJ"]);
  const out: Record<string, SizeRanges> = {};
  for (const r of data || []) {
    const list = ((r.data as Record<string, any>)?.data || []) as Record<string, any>[];
    const ranges: SizeRanges = {};
    for (const p of list) {
      const code = String(p.positionCode || "");
      const min = Number(p.minValue), max = Number(p.maxValue);
      // Some positions are listed twice (long and short sleeve): keep the widest.
      if (!code || !isFinite(min) || !isFinite(max)) continue;
      const had = ranges[code];
      ranges[code] = had
        ? { name: had.name, min: Math.min(had.min, min), max: Math.max(had.max, max) }
        : { name: String(p.positionName || code).trim(), min, max };
    }
    out[r.category] = ranges;
  }
  return out;
}

async function loadRow(id: string) {
  if (!/^[0-9a-f-]{36}$/i.test(id)) throw new Error("unknown suit");
  const { data, error } = await supabase.from("orders").select("*").eq("id", id).maybeSingle();
  if (error) throw new Error(error.message);
  if (!data) throw new Error("unknown suit");
  return data as Record<string, unknown>;
}

async function factoryOrder(input: Record<string, unknown>) {
  const row = await loadRow(String(input.id || ""));
  const [{ jacket, pants, vest }, emb, ranges] = await Promise.all([
    loadCatalog(), loadEmbCodes(), loadSizeRanges(String(row.measure_type || "") === "body"),
  ]);
  // The customer's own height (inches) and weight (pounds) from the order,
  // unless the admin typed others in.
  const typedHeight = Number(input.height) || 0;
  const typedWeight = Number(input.weight) || 0;
  const built = buildFactoryOrder({
    row, jacket, pants, vest, emb, ranges,
    height: typedHeight || Number(row.height) || 0,
    heightUnit: typedHeight ? (input.heightUnit === "cm" ? "cm" : "in") : "in",
    weight: typedWeight || Number(row.weight) || 0,
    weightUnit: typedWeight ? (input.weightUnit === "kg" ? "kg" : "lb") : "lb",
    orderNo: String(row.factory_order_no || ""),
  });
  return { row, ...built };
}

// Daniel (2026-11-03): a customer's suit never goes to the factory (no
// draft, no submit) until the order is paid. Admin "Place order without
// payment" orders and S.W. Atelier requests (that storefront takes no
// payment) are exempt.
//
// Also (Daniel, 2026-11-09): a suit added to the cart before measuring and
// paid for without measurements is saved with measure_type 'pending'. It
// can't go to the factory until the customer adds them in My Account
// (order-measurements function). This applies to every order.
function unpaidBlock(row: Record<string, unknown>): string | null {
  if (String(row.measure_type || "") === "pending") {
    return "This suit is waiting for the customer's measurements, so it can't go to the factory yet. It can be sent once they add them in My Account.";
  }
  if (row.admin_no_payment) return null;
  if (String(row.brand || "scott") === "sw") return null;
  if (String(row.payment_status || "") === "paid") return null;
  return "This order isn't paid yet, so it can't go to the factory. It can be sent once the customer pays.";
}

async function saveDraft(input: Record<string, unknown>) {
  const { row, body, warnings, blocking } = await factoryOrder(input);
  const unpaid = unpaidBlock(row);
  if (unpaid) return { ok: false, error: unpaid, warnings };
  if (blocking.length) return { ok: false, blocking, warnings };
  body.submit = false; // never submit from here
  let r = await kute("POST", "/order/saveOrder", {}, body);
  let res = (r.data || {}) as Record<string, any>;
  let d = res.data || {};
  let ok = r.httpStatus === 200 && String(res.code) === "0" && !!d.orderNo;
  if (!ok && body.orderNo) {
    // An order already placed (paid, in production) can't be saved over, and
    // saving a new one would make the suit twice (DWNYP2610006/07, 2026-10-26).
    // Only a draft ("Saving" 10035, "Stay Payments" 10039) or a deleted order
    // may be redone.
    const st = await kute("GET", "/order/status/" + encodeURIComponent(String(body.orderNo)));
    const sd = ((st.data || {}) as Record<string, any>).data || {};
    if (st.httpStatus === 200 && sd.status && ![10035, 10039].includes(Number(sd.status))) {
      const msg = "Order " + body.orderNo + " is already placed at the factory (" + (sd.statusName || sd.status) + "), so it can't be changed from here. Change it on the factory site.";
      await supabase.from("orders").update({ factory_error: msg }).eq("id", row.id);
      return { ok: false, orderNo: row.factory_order_no || null, error: msg, warnings };
    }
    // The earlier draft may have been deleted on the factory site: save a new one.
    body.orderNo = "";
    r = await kute("POST", "/order/saveOrder", {}, body);
    res = (r.data || {}) as Record<string, any>;
    d = res.data || {};
    ok = r.httpStatus === 200 && String(res.code) === "0" && !!d.orderNo;
  }
  if (!ok && /duplicate customer/i.test(String(d.errorMessage || res.msg || res.message || ""))) {
    // The factory already has an order with this suit's reference. Never
    // save it again under another reference: that made the same suit twice
    // (DWNYP2610006/07). Daniel's rule: never a duplicate suit (2026-10-26).
    const msg = "The factory already has an order for this suit (" + body.customerNo + "). Not sending it again; check the factory site.";
    await supabase.from("orders").update({ factory_error: msg }).eq("id", row.id);
    return { ok: false, orderNo: row.factory_order_no || null, error: msg, warnings };
  }
  const err = ok ? (d.errorMessage || null) : (d.errorMessage || res.msg || res.message || "factory said " + r.httpStatus + " " + JSON.stringify(res).slice(0, 300));
  const update: Record<string, unknown> = { factory_error: err, factory_sent_at: new Date().toISOString() };
  if (ok) {
    update.factory_order_no = d.orderNo;
    update.factory_status = "Draft";
    update.factory_delivery_date = d.deliveryDate || null;
  }
  await supabase.from("orders").update(update).eq("id", row.id);
  return { ok, orderNo: d.orderNo || row.factory_order_no || null, deliveryDate: d.deliveryDate || null, error: err, warnings };
}

// "Deleted at factory? Save a new draft" (Daniel, 2026-11-12). A draft
// deleted from My Cart on the factory site still answers "Stay Payments" to
// the status and size APIs, and saving over its number updates the deleted
// copy, so nothing new shows in the cart. Only the admin knows it was
// deleted, so this asks the factory for a NEW draft without the old number.
// It never makes a second suit: the old order must still be a draft (never
// submitted), and the factory's own duplicate check on the suit's reference
// stops it if the old draft is really still there (no new reference is ever
// made up, Daniel's rule 2026-10-26).
// The suit's next factory reference after a deleted draft: SS-...-1 ->
// SS-...-1B -> SS-...-1C.
function nextRef(row: Record<string, unknown>): string {
  const base = defaultFactoryRef(row);
  const cur = String(row.factory_ref || "");
  const m = cur.startsWith(base) ? /^([B-Y])$/.exec(cur.slice(base.length)) : null;
  return base + (m ? String.fromCharCode(m[1].charCodeAt(0) + 1) : "B");
}
async function redraft(input: Record<string, unknown>) {
  const { row, body, warnings, blocking } = await factoryOrder(input);
  const oldNo = String(row.factory_order_no || "");
  const unpaid = unpaidBlock(row);
  if (unpaid) return { ok: false, error: unpaid, warnings };
  if (blocking.length) return { ok: false, blocking, warnings };
  if (!oldNo) return saveDraft(input);
  const st = await kute("GET", "/order/status/" + encodeURIComponent(oldNo));
  const sd = ((st.data || {}) as Record<string, any>).data || {};
  if (st.httpStatus === 200 && sd.status && !DRAFT_STATUSES.includes(Number(sd.status))) {
    return { ok: false, orderNo: oldNo, error: "Order " + oldNo + " is " + (sd.statusName || sd.status) + " at the factory, not a draft, so no new draft was made." };
  }
  body.orderNo = "";
  body.submit = false; // never submit from here
  const r = await kute("POST", "/order/saveOrder", {}, body);
  const res = (r.data || {}) as Record<string, any>;
  const d = res.data || {};
  const ok = r.httpStatus === 200 && String(res.code) === "0" && !!d.orderNo;
  const said = String(d.errorMessage || res.msg || res.message || "");
  if (!ok && /duplicate customer/i.test(said)) {
    // Tested 2026-11-12 (Nathan Friedman, DWNYP2611003): the factory's
    // duplicate check still counts a draft deleted from My Cart. Only after
    // the admin has looked at My Cart and confirmed the old draft is gone
    // (newRef: true) is the suit saved under the next reference
    // (SS-...-1B, -1C, ...), and that reference is kept for every later
    // update and the submit.
    if (!input.newRef) {
      return { ok: false, orderNo: oldNo, needsNewRef: true, ref: body.customerNo, nextRef: nextRef(row),
        error: "The factory still counts this suit (" + body.customerNo + ") under draft " + oldNo + "." };
    }
    body.customerNo = nextRef(row);
    const cust = (body.customer || {}) as Record<string, unknown>;
    cust.remark = String(cust.remark || "").replace(String(row.factory_ref || defaultFactoryRef(row)), String(body.customerNo));
    const r2 = await kute("POST", "/order/saveOrder", {}, body);
    const res2 = (r2.data || {}) as Record<string, any>;
    const d2 = res2.data || {};
    const ok2 = r2.httpStatus === 200 && String(res2.code) === "0" && !!d2.orderNo;
    if (!ok2) {
      return { ok: false, orderNo: oldNo, error: String(d2.errorMessage || res2.msg || res2.message || "factory said " + r2.httpStatus) + " (tried " + body.customerNo + ")" };
    }
    await supabase.from("orders").update({
      factory_order_no: d2.orderNo, factory_ref: body.customerNo, factory_status: "Draft", factory_error: d2.errorMessage || null,
      factory_delivery_date: d2.deliveryDate || null, factory_sent_at: new Date().toISOString(),
    }).eq("id", row.id);
    return { ok: true, orderNo: d2.orderNo, oldOrderNo: oldNo, ref: body.customerNo, deliveryDate: d2.deliveryDate || null, warnings };
  }
  if (!ok) {
    return { ok: false, orderNo: oldNo, error: said || "factory said " + r.httpStatus + " " + JSON.stringify(res).slice(0, 300), warnings };
  }
  if (String(d.orderNo) === oldNo) {
    // The factory kept the old number: treat it as the same draft.
    await supabase.from("orders").update({ factory_error: null, factory_sent_at: new Date().toISOString(), factory_status: "Draft" }).eq("id", row.id);
    return { ok: true, orderNo: oldNo, sameNumber: true, deliveryDate: d.deliveryDate || null, warnings };
  }
  await supabase.from("orders").update({
    factory_order_no: d.orderNo, factory_status: "Draft", factory_error: d.errorMessage || null,
    factory_delivery_date: d.deliveryDate || null, factory_sent_at: new Date().toISOString(),
  }).eq("id", row.id);
  return { ok: true, orderNo: d.orderNo, oldOrderNo: oldNo, deliveryDate: d.deliveryDate || null, warnings };
}

// Submit the suit's own saved draft for production (the factory's "edit,
// save and submit": saveOrder with its orderNo and submit true). Never
// makes a new order: no draft number, a number the factory no longer has
// as a draft, or any refusal stops here (Daniel: never a duplicate suit,
// 2026-10-26).
const DRAFT_STATUSES = [10035, 10039, 10045]; // Saving, Stay Payments, Draft
async function submitDraft(input: Record<string, unknown>) {
  const { row, body, warnings, blocking } = await factoryOrder(input);
  const orderNo = String(row.factory_order_no || "");
  const unpaid = unpaidBlock(row);
  if (unpaid) return { ok: false, orderNo: orderNo || null, error: unpaid, warnings };
  if (!orderNo) return { ok: false, error: "Save it as a draft at the factory first." };
  if (blocking.length) return { ok: false, blocking, warnings };
  const st = await kute("GET", "/order/status/" + encodeURIComponent(orderNo));
  const sd = ((st.data || {}) as Record<string, any>).data || {};
  if (st.httpStatus !== 200 || !sd.status) {
    return { ok: false, orderNo, error: "Couldn't confirm the draft " + orderNo + " at the factory, so nothing was submitted." };
  }
  if (!DRAFT_STATUSES.includes(Number(sd.status))) {
    return { ok: false, orderNo, error: "Order " + orderNo + " is already " + (sd.statusName || sd.status) + " at the factory, so it wasn't submitted again." };
  }
  body.orderNo = orderNo;
  body.submit = true;
  const r = await kute("POST", "/order/saveOrder", {}, body);
  const res = (r.data || {}) as Record<string, any>;
  const d = res.data || {};
  const ok = r.httpStatus === 200 && String(res.code) === "0" && !!d.orderNo && !d.errorMessage;
  const err = ok ? null : (d.errorMessage || res.msg || res.message || "factory said " + r.httpStatus + " " + JSON.stringify(res).slice(0, 300));
  if (ok && String(d.orderNo) !== orderNo) {
    // Shouldn't happen (it edits the draft by number); say so loudly.
    const msg = "The factory answered with order " + d.orderNo + " instead of " + orderNo + ". Check the factory site for a duplicate right away.";
    await supabase.from("orders").update({ factory_error: msg }).eq("id", row.id);
    return { ok: false, orderNo, error: msg, warnings };
  }
  await supabase.from("orders").update({ factory_error: err, factory_sent_at: new Date().toISOString() }).eq("id", row.id);
  if (!ok) return { ok: false, orderNo, error: err, warnings };
  // Read the new status back (moves the customer's step and emails them).
  const after = await factoryStatus(String(row.id)).catch((e) => ({ ok: false, error: String(e) }));
  return { ok: true, orderNo, status: (after as any).status || null, deliveryDate: (after as any).deliveryDate || d.deliveryDate || null, notified: (after as any).notified || null, warnings };
}

// A throwaway DRAFT at the factory to find option conflicts: the suit row
// `id` with the columns in `set` changed (nothing is saved here), always
// submit false and marked as a test. Pass the test draft's orderNo back in
// to re-save that same draft instead of making a new one.
async function probeDraft(input: Record<string, unknown>) {
  const row = await loadRow(String(input.id || ""));
  const set = (input.set || {}) as Record<string, unknown>;
  for (const [k, v] of Object.entries(set)) {
    if (k in row && (v === null || typeof v === "string" || typeof v === "number")) row[k] = v;
  }
  const [{ jacket, pants, vest }, emb, ranges] = await Promise.all([
    loadCatalog(), loadEmbCodes(), loadSizeRanges(String(row.measure_type || "") === "body"),
  ]);
  const { body, warnings, blocking } = buildFactoryOrder({
    row, jacket, pants, vest, emb, ranges,
    height: Number(row.height) || 70, heightUnit: "in",
    weight: Number(row.weight) || 170, weightUnit: "lb",
    orderNo: String(input.orderNo || ""),
  });
  if (blocking.length) return { ok: false, blocking, warnings };
  // `swap` replaces whole craft codes, e.g. { "3349": "3352:X" }, to try a
  // factory code (or its content) the site catalog doesn't offer yet.
  const swap = (input.swap || {}) as Record<string, string>;
  for (const d of body.orderDetails as Record<string, unknown>[]) {
    d.crafts = String(d.crafts).split(",").map((c) => swap[c] ?? c).join(",");
  }
  body.submit = false; // never submit from here
  const customer = body.customer as Record<string, unknown>;
  customer.remark = "TEST DRAFT, do not produce (Scott's Suits option check). " + String(customer.remark || "");
  // Its own reference, so the test draft never blocks the suit's real one.
  body.customerNo = "TEST-" + String(body.customerNo);
  const r = await kute("POST", "/order/saveOrder", {}, body);
  const res = (r.data || {}) as Record<string, any>;
  const d = res.data || {};
  const ok = r.httpStatus === 200 && String(res.code) === "0" && !!d.orderNo;
  const error = d.errorMessage || (ok ? null : res.msg || res.message || "factory said " + r.httpStatus + " " + JSON.stringify(res).slice(0, 300));
  return { ok, orderNo: d.orderNo || null, error, crafts: (body.orderDetails as Record<string, unknown>[]).map((x) => x.crafts), warnings };
}

// The exact price the factory charges for an order (its order detail's
// ordenprice), kept in the admin-only factory_order_costs table
// (supabase/sql/46). Null when the factory gives no price; the saved one stays.
async function saveFactoryCost(orderNo: string): Promise<number | null> {
  const r = await kute("GET", "/order/detail/" + encodeURIComponent(orderNo));
  const res = (r.data || {}) as Record<string, any>;
  const price = Number(res.data?.ordenprice);
  if (r.httpStatus !== 200 || String(res.code) !== "0" || !Number.isFinite(price) || price <= 0) return null;
  const { error } = await supabase.from("factory_order_costs")
    .upsert({ factory_order_no: orderNo, price_usd: price, updated_at: new Date().toISOString() });
  if (error) throw new Error("saving the factory cost: " + error.message);
  return price;
}

// Orders with no saved factory cost yet (sent before costs were kept, or the
// factory had no price at the time).
async function fillFactoryCosts() {
  const [orders, costs] = await Promise.all([
    supabase.from("orders").select("factory_order_no").not("factory_order_no", "is", null).limit(1000),
    supabase.from("factory_order_costs").select("factory_order_no").limit(1000),
  ]);
  if (orders.error || costs.error) throw new Error((orders.error || costs.error)!.message);
  const have = new Set((costs.data || []).map((c) => String(c.factory_order_no)));
  const missing = [...new Set((orders.data || []).map((o) => String(o.factory_order_no)))].filter((n) => !have.has(n));
  let saved = 0;
  for (const n of missing) if (await saveFactoryCost(n).catch(() => null)) saved++;
  return { ok: true, missing: missing.length, saved };
}

async function factoryStatus(id: string) {
  const row = await loadRow(id);
  const orderNo = String(row.factory_order_no || "");
  if (!orderNo) return { ok: false, error: "not sent to the factory yet" };
  const r = await kute("GET", "/order/status/" + encodeURIComponent(orderNo));
  const res = (r.data || {}) as Record<string, any>;
  const d = res.data || {};
  if (r.httpStatus !== 200 || String(res.code) !== "0") {
    return { ok: false, error: res.msg || res.message || "factory said " + r.httpStatus };
  }
  const update: Record<string, unknown> = {
    factory_status: d.statusName || String(d.status || ""),
    factory_delivery_date: d.deliveryDate || row.factory_delivery_date || null,
    // Keep a waybill the admin typed in when the factory hasn't one yet.
    factory_waybill: d.waybillNo || row.factory_waybill || null,
  };
  // Move the customer's shipping step forward (never back) to match.
  const stage = FACTORY_STAGE[String(d.status)];
  const current = String(row.shipping_status || "");
  // Like the admin's own shipping updates, the step is set for the whole
  // order, and the customer gets the same email/text as the admin's Save
  // with "Send update" ticked (Daniel, 2026-10-27: automatic, instead of
  // setting it by hand). Only a move forward sends, so each step goes out
  // once per order even when it has several suits.
  const moved = !!stage && SHIPPING_ORDER.indexOf(stage) > SHIPPING_ORDER.indexOf(current);
  await supabase.from("orders").update(update).eq("id", row.id);
  // The cost is a side note: never let it stop the status update.
  const factoryCost = await saveFactoryCost(orderNo).catch((e) => {
    console.error("factory cost " + orderNo + ":", e);
    return null;
  });
  let notified: unknown = null;
  if (moved) {
    await supabase.from("orders").update({ shipping_status: stage, shipping_updated_at: new Date().toISOString() })
      .eq("order_id", row.order_id);
    notified = await notifyCustomer(String(row.order_id));
  }
  return { ok: true, status: update.factory_status, deliveryDate: update.factory_delivery_date, waybill: update.factory_waybill, shippingStatus: moved ? stage : current || null, notified, factoryCost };
}

// The customer's progress email/text for the order's new step.
async function notifyCustomer(orderId: string) {
  try {
    const res = await fetch(env("SUPABASE_URL") + "/functions/v1/send-shipping-update", {
      method: "POST",
      headers: { "content-type": "application/json", "x-webhook-secret": env("WEBHOOK_SECRET") },
      body: JSON.stringify({ order_id: orderId }),
    });
    const r = await res.json().catch(() => ({}));
    return res.ok ? r : { error: r.error || "send-shipping-update said " + res.status };
  } catch (e) {
    return { error: String(e) };
  }
}

// Every suit sent to the factory and not yet shipped from it: refresh its
// factory status (the hourly job).
async function factoryStatusAll() {
  const { data, error } = await supabase.from("orders").select("id, shipping_status")
    .not("factory_order_no", "is", null).limit(200);
  if (error) throw new Error(error.message);
  const atFactory = new Set(["", "received", "sent_to_factory", "cutting", "sewing", "finishing"]);
  const rows = (data || []).filter((r) => atFactory.has(String(r.shipping_status || "")));
  let updated = 0, failed = 0;
  for (const r of rows) {
    const out = await factoryStatus(String(r.id)).catch((e) => ({ ok: false, error: String(e) }));
    if (out.ok) updated++;
    else failed++;
  }
  const costs = await fillFactoryCosts().catch((e) => ({ ok: false, error: String(e) }));
  const inbound = await inboundTrackingAll().catch((e) => ({ ok: false, error: String(e) }));
  const carriers = await carrierTrackingAll().catch((e) => ({ ok: false, error: String(e) }));
  return { ok: true, checked: rows.length, updated, failed, costs, inbound, carriers };
}

// Orders already shipped to the customer: asks Shippo where the parcel is
// and moves the order to "Out for delivery" / "Delivered" (forward only),
// emailing the customer at each move like the factory steps (Daniel,
// 2026-11-10: automate shipping). Runs inside the hourly job. Needs a live
// SHIPPO_API_KEY (a test key only tracks Shippo's fake numbers).
const SHIPPO_CARRIER: Record<string, string> = { usps: "usps", ups: "ups", fedex: "fedex", dhl: "dhl_express" };
export function trackStage(t: Record<string, any>): string {
  const st = t && t.tracking_status;
  if (!st) return "";
  if (st.status === "DELIVERED") return "delivered";
  const sub = String((st.substatus && st.substatus.code) || "").toLowerCase();
  if (sub === "out_for_delivery" || /out for delivery/i.test(String(st.status_details || ""))) return "out_for_delivery";
  // Picked up by the carrier: an order still at "Final inspection with us"
  // (tracking typed in before the parcel left) moves to "Shipped to you".
  if (st.status === "TRANSIT") return "shipped";
  return "";
}
// The factory's DHL shipment to the shop (Daniel, 2026-11-12: "update the
// status of suits based on its tracking info"). For every order whose suits
// have a factory waybill and haven't reached the shop yet: DHL picked up ->
// "On its way from the factory"; DHL delivered -> "Final inspection with us".
// When an order's suits came on different waybills, the order moves only as
// far as its slowest box. Forward only, and the customer gets the usual email
// at each move. Runs inside the hourly job.
async function inboundTrackingAll() {
  const key = env("SHIPPO_API_KEY");
  if (!key || key.startsWith("shippo_test_")) return { ok: true, skipped: "no live Shippo key" };
  const before = ["", "received", "sent_to_factory", "cutting", "sewing", "finishing", "factory_shipped"];
  const { data, error } = await supabase.from("orders").select("order_id, shipping_status, factory_waybill")
    .not("factory_waybill", "is", null).limit(500);
  if (error) throw new Error(error.message);
  const byOrder = new Map<string, { status: string; waybills: Set<string> }>();
  for (const r of data || []) {
    const st = String(r.shipping_status || "");
    const w = String(r.factory_waybill || "").replace(/\s+/g, "");
    if (!w || !before.includes(st)) continue;
    const o = byOrder.get(String(r.order_id)) || { status: st, waybills: new Set<string>() };
    o.waybills.add(w);
    byOrder.set(String(r.order_id), o);
  }
  const seen = new Map<string, string>(); // waybill -> stage it reached ("" = not picked up / unknown)
  let moved = 0, failed = 0;
  for (const [orderId, o] of byOrder) {
    let stage = "final_check";
    for (const w of o.waybills) {
      if (!seen.has(w)) {
        try {
          const res = await fetch("https://api.goshippo.com/tracks/dhl_express/" + encodeURIComponent(w), { headers: { authorization: "ShippoToken " + key } });
          if (!res.ok) throw new Error(String(res.status));
          const t = await res.json();
          const st = t?.tracking_status?.status;
          seen.set(w, st === "DELIVERED" ? "final_check" : st === "TRANSIT" ? "factory_shipped" : "");
        } catch {
          failed++;
          seen.set(w, "");
        }
      }
      const s = seen.get(w) || "";
      if (SHIPPING_ORDER.indexOf(s) < SHIPPING_ORDER.indexOf(stage)) stage = s;
    }
    if (!stage || SHIPPING_ORDER.indexOf(stage) <= SHIPPING_ORDER.indexOf(o.status)) continue;
    await supabase.from("orders").update({ shipping_status: stage, shipping_updated_at: new Date().toISOString() }).eq("order_id", orderId);
    await notifyCustomer(orderId);
    moved++;
  }
  return { ok: true, orders: byOrder.size, waybills: seen.size, moved, failed };
}

// One parcel's tracking for the admin (action "track").
async function trackParcel(carrierName: string, number: string) {
  const carrier = SHIPPO_CARRIER[carrierName.toLowerCase()];
  const num = number.replace(/\s+/g, "");
  if (!carrier) return { ok: false, error: "can't track " + (carrierName || "this carrier") + " here" };
  if (!/^[A-Za-z0-9-]{6,40}$/.test(num)) return { ok: false, error: "that doesn't look like a tracking number" };
  const key = env("SHIPPO_API_KEY");
  if (!key) return { ok: false, error: "Shippo isn't set up" };
  if (key.startsWith("shippo_test_")) return { ok: false, error: "Shippo test key: live tracking is off" };
  const res = await fetch("https://api.goshippo.com/tracks/" + carrier + "/" + encodeURIComponent(num), {
    headers: { authorization: "ShippoToken " + key },
  });
  const t = (await res.json().catch(() => ({}))) as Record<string, any>;
  if (!res.ok) return { ok: false, error: "Shippo said " + res.status };
  const place = (l: any) => (l ? [l.city, l.state, l.country].filter(Boolean).join(", ") : "");
  const ev = (e: any) => ({ status: e?.status || "", details: e?.status_details || "", date: e?.status_date || null, place: place(e?.location) });
  const st = t.tracking_status;
  const history = ((t.tracking_history || []) as any[]).map(ev).reverse().slice(0, 12);
  return { ok: true, carrier: carrierName, number: num, stage: trackStage(t), eta: t.eta || null, latest: st ? ev(st) : null, history };
}

async function setWaybill(orderId: string, waybill: string) {
  if (!/^[0-9a-f-]{36}$/i.test(orderId)) return { ok: false, error: "unknown order" };
  const w = waybill.replace(/\s+/g, "");
  if (w && !/^[A-Za-z0-9-]{6,40}$/.test(w)) return { ok: false, error: "that doesn't look like a waybill number" };
  const { data, error } = await supabase.from("orders").update({ factory_waybill: w || null })
    .eq("order_id", orderId).not("factory_order_no", "is", null).select("id");
  if (error) return { ok: false, error: error.message };
  if (!data || !data.length) return { ok: false, error: "no suit on this order was sent to the factory" };
  return { ok: true, waybill: w || null, suits: data.length };
}

async function carrierTrackingAll() {
  const key = env("SHIPPO_API_KEY");
  if (!key || key.startsWith("shippo_test_")) return { ok: true, skipped: "no live Shippo key" };
  const { data, error } = await supabase.from("orders").select("order_id, shipping_status, tracking_carrier, tracking_number")
    .in("shipping_status", ["final_check", "shipped", "out_for_delivery"]).not("tracking_number", "is", null).limit(500);
  if (error) throw new Error(error.message);
  const seen = new Map<string, Record<string, any>>();
  for (const r of data || []) if (!seen.has(String(r.order_id))) seen.set(String(r.order_id), r);
  let moved = 0, failed = 0;
  for (const r of seen.values()) {
    const carrier = SHIPPO_CARRIER[String(r.tracking_carrier || "").toLowerCase()];
    if (!carrier) continue;
    try {
      const res = await fetch("https://api.goshippo.com/tracks/" + carrier + "/" + encodeURIComponent(String(r.tracking_number).replace(/\s+/g, "")), {
        headers: { authorization: "ShippoToken " + key },
      });
      if (!res.ok) { failed++; continue; }
      const stage = trackStage(await res.json());
      if (!stage || SHIPPING_ORDER.indexOf(stage) <= SHIPPING_ORDER.indexOf(String(r.shipping_status || ""))) continue;
      await supabase.from("orders").update({ shipping_status: stage, shipping_updated_at: new Date().toISOString() }).eq("order_id", r.order_id);
      await notifyCustomer(String(r.order_id));
      moved++;
    } catch {
      failed++;
    }
  }
  return { ok: true, tracked: seen.size, moved, failed };
}

// Stock of every fabric on the live site, saved as suit-images/fabric-stock.json
// ({ checked_at, minMetres, stock: { "<fabric value>": metres|null } }).
// The site's fabric value is "<swatch>.<fabric code>"; the factory knows the
// part after the dot. A failed lookup saves metres = null (the site then
// keeps showing that fabric) and the error.
async function fabricStockAll() {
  const { jacket, pants } = await loadCatalog();
  const names = new Set<string>();
  for (const cat of [jacket, pants]) {
    for (const o of ((cat as any).fabric?.options || []) as { name?: string }[]) {
      if (o.name && o.name.includes(".")) names.add(o.name);
    }
  }
  const list = [...names];
  const rows: { code: string; metres: number | null; error: string | null; checked_at: string }[] = [];
  const prices: Record<string, number> = {};
  let next = 0;
  const worker = async () => {
    while (next < list.length) {
      const name = list[next++];
      const code = name.slice(name.indexOf(".") + 1);
      let metres: number | null = null, error: string | null = null;
      try {
        const r = (await kute("GET", "/order/stock/" + encodeURIComponent(code))) as { data?: any; httpStatus?: number };
        const v = Number(r?.data?.data);
        if (r?.data?.code === "0" && Number.isFinite(v)) metres = v;
        else error = String(r?.data?.message || "no stock figure").slice(0, 200);
      } catch (e) {
        error = String((e as Error).message || e).slice(0, 200);
      }
      // The factory's live price per metre (what it actually charges; the
      // printed 26FW price lists are out of date for some fabrics).
      try {
        const f = (await kute("GET", "/fabric/fabric/queryFabric", { fabricCode: code })) as { data?: any };
        const hit = ((f?.data?.data || []) as any[]).find((x) => String(x?.fabricCode || "").toUpperCase() === code.toUpperCase());
        const pr = Number(hit?.price);
        if (Number.isFinite(pr) && pr > 0) prices[name] = pr;
      } catch {
        // keep the saved price
      }
      rows.push({ code: name, metres, error, checked_at: new Date().toISOString() });
    }
  };
  await Promise.all(Array.from({ length: 6 }, worker));
  rows.sort((a, b) => a.code.localeCompare(b.code));
  const stock: Record<string, number | null> = {};
  for (const r of rows) stock[r.code] = r.metres;
  const errors: Record<string, string> = {};
  for (const r of rows) if (r.error) errors[r.code] = r.error;
  const body = JSON.stringify({ checked_at: new Date().toISOString(), minMetres: 4, stock, errors });
  const { error } = await supabase.storage.from("suit-images").upload("fabric-stock.json",
    new Blob([body], { type: "application/json" }),
    { upsert: true, contentType: "application/json", cacheControl: "300" });
  if (error) throw new Error("couldn't save fabric stock: " + error.message);
  const low = rows.filter((r) => r.metres !== null && r.metres < 4).map((r) => r.code + " " + r.metres + "m");
  const priceChanges = await savePrices(prices);
  return { ok: true, checked: rows.length, failed: rows.filter((r) => r.metres === null).length, low, priceChanges };
}

// Copies the factory's live price per metre into the admin-only
// factory_codes row list='shop_costs' (perMeter, keyed by the site's fabric
// value) and returns what changed, e.g. "26SU185.DZZ0105 42->27".
async function savePrices(prices: Record<string, number>): Promise<string[]> {
  if (!Object.keys(prices).length) return [];
  const { data: row, error } = await supabase.from("factory_codes").select("data")
    .eq("list", "shop_costs").eq("category", "").maybeSingle();
  if (error || !row?.data?.perMeter) return [];
  const per = { ...(row.data.perMeter as Record<string, number>) };
  const changes: string[] = [];
  for (const [k, v] of Object.entries(prices)) {
    if (Number(per[k]) !== v) {
      changes.push(k + " " + (per[k] ?? "new") + "->" + v);
      per[k] = v;
    }
  }
  if (changes.length) {
    const { error: upErr } = await supabase.from("factory_codes").update({ data: { ...row.data, perMeter: per } })
      .eq("list", "shop_costs").eq("category", "");
    if (upErr) return ["couldn't save prices: " + upErr.message];
  }
  return changes;
}

// The daily job's token: made inside the database by
// 15_factory_status_daily.sql and never shown to anyone.
async function cronAllowed(req: Request): Promise<boolean> {
  const sent = req.headers.get("x-cron-token") || "";
  if (sent.length < 32) return false;
  const { data } = await supabase.from("job_tokens").select("token").eq("name", "kute-factory-status").maybeSingle();
  return !!data?.token && data.token === sent;
}

// Actions that only read from the factory (or build an order without
// sending it), for the read-only lookup token.
const LOOKUP_ACTIONS = new Set(["status", "order_detail", "size", "stock", "fabric", "archive", "factory_preview", "factory_probe", "track"]);

// The lookup token: made inside the database by 21_factory_lookup.sql and
// never shown to anyone.
async function lookupAllowed(req: Request): Promise<boolean> {
  const sent = req.headers.get("x-lookup-token") || "";
  if (sent.length < 32) return false;
  const { data } = await supabase.from("job_tokens").select("token").eq("name", "kute-factory-lookup").maybeSingle();
  return !!data?.token && data.token === sent;
}

// The project's server-only keys: the legacy service role key and any new
// "sb_secret_..." keys (SUPABASE_SECRET_KEYS is a JSON object of them).
function serverKeys(): string[] {
  const keys = [env("SUPABASE_SERVICE_ROLE_KEY")];
  try {
    keys.push(...Object.values(JSON.parse(env("SUPABASE_SECRET_KEYS", "{}")) as string[]));
  } catch {
    // not set
  }
  return keys.filter(Boolean);
}

async function allowed(req: Request): Promise<boolean> {
  const hook = env("WEBHOOK_SECRET");
  if (hook && req.headers.get("x-webhook-secret") === hook) return true;
  const m = (req.headers.get("authorization") || "").match(/^Bearer\s+(.+)$/i);
  if (serverKeys().some((k) => k === m?.[1] || k === req.headers.get("apikey"))) return true;
  if (!m) return false;
  const { data: who } = await supabase.auth.getUser(m[1]);
  if (!who?.user) {
    // Not a user: accept it only if it works as a service role key (the
    // auth admin API refuses every other key).
    const asKey = createClient(env("SUPABASE_URL"), m[1], { auth: { persistSession: false } });
    const { error } = await asKey.auth.admin.listUsers({ page: 1, perPage: 1 });
    return !error;
  }
  const { data: adminRow } = await supabase.from("admins").select("user_id").eq("user_id", who.user.id).maybeSingle();
  return !!adminRow;
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: CORS });
  if (req.method !== "POST") return json({ error: "POST only" }, 405);
  let input: Record<string, unknown> = {};
  try {
    input = await req.json();
  } catch {
    return json({ error: "send a JSON body" }, 400);
  }
  const byCron = (input.action === "factory_status_all" || input.action === "fabric_stock_all") && (await cronAllowed(req));
  const byLookup = !byCron && LOOKUP_ACTIONS.has(String(input.action)) && (await lookupAllowed(req));
  if (!byCron && !byLookup && !(await allowed(req))) {
    // Which kind of key was sent (never the key itself), to debug dashboard tests.
    const a = (req.headers.get("authorization") || "").replace(/^Bearer\s+/i, "");
    console.log("kute-factory 403, key kind:", a.startsWith("eyJ") ? "jwt" : a.slice(0, 10), "apikey kind:", (req.headers.get("apikey") || "").slice(0, 10));
    return json({ error: "only the shop admin can use this" }, 403);
  }
  const str = (v: unknown) => String(v ?? "").trim();
  const params: Record<string, string> = {};
  for (const [k, v] of Object.entries((input.params as Record<string, unknown>) || {})) params[k] = str(v);

  try {
    switch (input.action) {
      case "archive": {
        const name = str(input.name);
        if (!ARCHIVES.has(name)) return json({ error: "unknown code list " + name }, 400);
        return json(await kute("GET", "/craft/openApi/archives/" + name, params));
      }
      case "fabric":
        // { action: "fabric", code, lining: true } asks the factory's lining
        // list instead: type 37 = regular lining (0714, no extra charge),
        // 2019072727 = customized (DIY) lining, which costs extra.
        if (input.lining === true) {
          return json(await kute("GET", "/fabric/fabric/aided/queryFabricLining", { fabricLiningCode: str(input.code) }));
        }
        return json(await kute("GET", "/fabric/fabric/queryFabric", { fabricCode: str(input.code) }));
      case "stock":
        return json(await kute("GET", "/order/stock/" + encodeURIComponent(str(input.code))));
      case "sync":
        return json(await syncCodes());
      case "track":
        return json(await trackParcel(str(input.carrier), str(input.number)));
      case "set_waybill":
        if (byCron || byLookup) return json({ error: "not allowed" }, 403);
        return json(await setWaybill(str(input.order_id), str(input.waybill)));
      case "status":
        return json(await kute("GET", "/order/status/" + encodeURIComponent(str(input.orderNo))));
      case "order_detail":
        return json(await kute("GET", "/order/detail/" + encodeURIComponent(str(input.orderNo))));
      case "size":
        // The order's saved sizes (read-only). Note: a draft deleted from
        // My Cart still answers here, like it does to "status".
        return json(await kute("GET", "/order/ordenSize/" + encodeURIComponent(str(input.orderNo))));
      case "factory_preview": {
        const { body, warnings, blocking } = await factoryOrder(input);
        return json({ body, warnings, blocking });
      }
      case "factory_probe":
        return json(await probeDraft(input));
      case "factory_draft":
        return json(await saveDraft(input));
      case "factory_redraft":
        // Admin sign-in only: never the read-only lookup or cron tokens.
        if (byCron || byLookup) return json({ error: "not allowed" }, 403);
        return json(await redraft(input));
      case "factory_submit":
        // Admin sign-in only: never the read-only lookup or cron tokens.
        if (byCron || byLookup) return json({ error: "not allowed" }, 403);
        return json(await submitDraft(input));
      case "factory_status":
        return json(await factoryStatus(str(input.id)));
      case "factory_status_all":
        return json(await factoryStatusAll());
      case "fabric_stock_all":
        return json(await fabricStockAll());
      default:
        return json({ error: "unknown action" }, 400);
    }
  } catch (e) {
    return json({ error: String((e as Error).message || e) }, 500);
  }
});
