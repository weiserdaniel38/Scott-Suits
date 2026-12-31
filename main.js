try { if (window.self !== window.top) document.documentElement.classList.add("is-framed"); } catch (e) { document.documentElement.classList.add("is-framed"); }
// Step background graphics (old pre-redesign sketches) are OFF; their image
// files were removed 2026-11-19 with the rest of the old look. Leave false.
const STEP_BACKGROUNDS_ENABLED = false;
const suitTypeSection = document.getElementById("suitTypeSection");
const jacketSection = document.getElementById("designer");
const pantsSection = document.getElementById("pantsSection");
const previewSection = document.getElementById("previewSection");
const measurementsSection = document.getElementById("measurementsSection");
const personalInfoSection = document.getElementById("personalInfoSection");
const confirmationSection = document.getElementById("confirmationSection");
const measureGrid = document.getElementById("measureGrid");
const vestSection = document.getElementById("vestSection");
const ALL_STEPS = [suitTypeSection, jacketSection, vestSection, pantsSection, previewSection, measurementsSection, personalInfoSection, confirmationSection];
// Index (into ALL_STEPS) of the furthest page the customer has reached for
// the suit being designed. Pages up to here can be jumped to from the
// progress bar in either direction (see goToStepById); picking a suit type
// starts it over (see updateProcessBar).
let furthestStepIndex = 0;
const MOBILE_BREAKPOINT = 900;

// The flat price for one whole suit (jacket + pants together), and for a
// jacket ordered on its own -- see the suitTypeSection fork right after
// "Start Designing" (chooseSuitType() below). The price itself depends on
// the fabric's price tier (FABRIC_PRICE_TIERS in catalog.js), so the designer
// summary, cart total, and PayPal amount all go through suitPriceForType()
// and can never drift out of sync with what the customer was shown while
// designing. Declared up here (rather than down by the rest of the cart
// code) because renderMeasurementFields() -- which runs immediately, right
// after it's defined, further down this file -- already needs
// activeMeasurements() below, which in turn needs currentSuitType to already
// exist.

// Which suit type is currently loaded into the jacket/pants/measurements
// designer -- "full" (jacket + pants) or "jacketOnly". Set by chooseSuitType()
// when a customer picks one of the two cards on suitTypeSection, and read
// everywhere pricing, the progress bar, required measurements, or the
// Continue/Back button wording needs to know which flow is active. Defaults
// to "full" so anything that runs before a type is ever chosen (or an old
// saved draft from before this feature existed) behaves exactly as before.
let currentSuitType = "full";
// Customization level for a full suit or jacket: "minimal", "basic" or
// "advanced" (the full designer). Set by applySuitType().
let currentLevel = "advanced";

// Whether the order has a Pants step to design: the full suit, the Preset
// Suit (whose Pants step only asks hem or cuff) and pants on their own. Use
// isJacketOnlyType(currentSuitType) for "are there pants in the order".
function hasPantsStep() {
  return currentSuitType === "full" || currentSuitType === "threePiece" || currentSuitType === "preset" || currentSuitType === "pantsOnly";
}
// Vests (2026-11-18): "threePiece" is a full suit whose Add a Matching
// Vest step was answered yes; "vestOnly" is a vest on its own. Choosing
// Add a Vest / No Vest switches between "full" and "threePiece".
function isVestOnlyType(type) {
  return type === "vestOnly";
}
function hasVestInOrder(type) {
  return type === "threePiece" || type === "vestOnly";
}
// Whether the order has a Vest step: a 3-piece suit (designed right after
// the jacket, before the pants; Daniel 2026-11-18) and a vest on its own.
// A Minimal 3-piece asks no vest questions (classic vest), so it skips it.
function hasVestStep() {
  return currentSuitType === "vestOnly" || (currentSuitType === "threePiece" && currentLevel !== "minimal");
}

// Pants ordered on their own ("pantsOnly"): no jacket in the order, so the
// jacket designer, jacket measurements and jacket price are all skipped.
function isPantsOnlyType(type) {
  return type === "pantsOnly";
}
// Whether the order has a Jacket step (everything except pants only).
function hasJacketStep() {
  return !isPantsOnlyType(currentSuitType) && !isVestOnlyType(currentSuitType);
}
// Whether a measurement field is needed for an order of this type: no pants
// sizes for a jacket alone, no jacket sizes for pants alone. The body seat
// is the one jacket-side body measurement trousers need as well.
function measurementForType(m, type) {
  // A vest on its own: the vest sizes, plus (body measurements) the body
  // fields the factory's vest needs.
  if (isVestOnlyType(type)) return m.part === "vest" || m.part === "body" || !!m.vestToo;
  if (m.part === "vest") return hasVestInOrder(type);
  if (isJacketOnlyType(type)) return m.part !== "pants";
  if (isPantsOnlyType(type)) return m.part !== "jacket" || !!m.pantsToo;
  return true;
}

// Suit types with no pants in the order: "jacketOnly" and the preset jacket
// ("presetJacket", the jacket half of the Preset Suit -- see applySuitType).
function isJacketOnlyType(type) {
  return type === "jacketOnly" || type === "presetJacket";
}

// Price of a suit type in a fabric price tier (0 = the cheapest fabrics,
// which is also the "from" price shown before a fabric is chosen).
function suitPriceForType(type, tier) {
  const t = FABRIC_PRICE_TIERS[tier || 0];
  if (type === "threePiece") return t.suitUsd + t.vestAddonUsd;
  return isJacketOnlyType(type) ? t.jacketUsd : isPantsOnlyType(type) || isVestOnlyType(type) ? t.pantsUsd : t.suitUsd;
}

// Price tier of one fabric code. No fabric yet means the cheapest tier; a
// fabric missing from FABRIC_PRICE_TIER is charged at the top tier so it is
// never sold below cost.
function fabricTierOf(code) {
  if (!code) return 0;
  return code in FABRIC_PRICE_TIER ? FABRIC_PRICE_TIER[code] : FABRIC_PRICE_TIERS.length - 1;
}

// An item is priced by its dearest fabric: the jacket fabric, or the pants
// fabric when the customer picked a different, pricier one for the pants.
// A part still set to "same as the jacket" (no jacket fabric picked yet) isn't
// a fabric of its own, so it follows the jacket instead of counting as an
// unknown, top-price fabric.
function fabricPriceTier(jacketSel, pantsSel, vestSel) {
  const sameAsJacket = (sel) => !!(jacketSel && sel && /^__same_as__/.test(sel.fabric || ""));
  if (sameAsJacket(pantsSel)) pantsSel = null;
  if (sameAsJacket(vestSel)) vestSel = null;
  return Math.max(fabricTierOf(jacketSel && jacketSel.fabric), fabricTierOf(pantsSel && pantsSel.fabric), fabricTierOf(vestSel && vestSel.fabric));
}

// Fabric price tier of the suit being designed right now.
function currentFabricTier() {
  let jacketSel = null, pantsSel = null;
  if (hasJacketStep()) {
    try { jacketSel = jacketDesigner.getSelections(); } catch (e) { jacketSel = null; }
  }
  if (hasPantsStep() && !isJacketOnlyType(currentSuitType)) {
    try { pantsSel = pantsDesigner.getSelections(); } catch (e) { pantsSel = null; }
  }
  let vestSel = null;
  if (isVestOnlyType(currentSuitType)) {
    try { vestSel = vestDesigner.getSelections(); } catch (e) { vestSel = null; }
  }
  return fabricPriceTier(jacketSel, pantsSel, vestSel);
}

// Extra charge for the customer's own lining photo (catalog option
// LINING_UPLOAD_OPTION, +$80) -- 0 unless that exact lining is selected.
function liningUploadSurcharge(jacketSel) {
  return jacketSel && jacketSel.lining === LINING_UPLOAD_OPTION.name ? LINING_UPLOAD_OPTION.surchargeUsd : 0;
}
// Extra charge for full canvas construction (+$200, Daniel 2026-10-21).
function constructionSurcharge(jacketSel) {
  const opt = jacketSel && (JACKET_CATALOG.construction.options || []).find((o) => o.name === jacketSel.construction);
  return (opt && opt.surchargeUsd) || 0;
}
// Extra charge for a handmade lapel buttonhole style (Daniel, 2026-11-03):
// only counts while a real lapel buttonhole is picked.
function lapelButtonholeStyleSurcharge(jacketSel) {
  if (!jacketSel || !JACKET_CATALOG.lapelButtonholeStyle) return 0;
  if (!jacketSel.lapelbuttonhole || jacketSel.lapelbuttonhole === "No Lapel Buttonhole") return 0;
  const opt = JACKET_CATALOG.lapelButtonholeStyle.options.find((o) => o.name === jacketSel.lapelButtonholeStyle);
  return (opt && opt.surchargeUsd) || 0;
}
// All option surcharges on a jacket: the custom lining photo, full canvas
// and a handmade lapel buttonhole.
function jacketSurchargeUsd(jacketSel) {
  return liningUploadSurcharge(jacketSel) + constructionSurcharge(jacketSel) + lapelButtonholeStyleSurcharge(jacketSel);
}
// Price of one suit in the cart: the suit-type price for its fabric tier
// plus any option surcharge.
function itemPriceUsd(item) {
  return suitPriceForType(item.type, fabricPriceTier(item.jacket, item.pants, isVestOnlyType(item.type) ? item.vest : null)) + jacketSurchargeUsd(item.jacket);
}

// ---------------------------------------------------------------------
// Admin "My Cost" (QA bar switch). The shop's real costs -- the factory's
// making charge per item, metres of fabric used, each fabric's price per
// metre and the full canvas extra -- are read from public.factory_codes,
// row list = 'shop_costs' (admin-only by RLS), so they never ship in the
// public site files. Update that row when the factory's prices change. With the switch on, the fabric step and the Estimated
// Total show cost and profit next to the price.
// ---------------------------------------------------------------------
let adminCosts = null;
let qaShowMyCost = false;
const CARD_FEE_PCT = 0.029;
const CARD_FEE_FIXED = 0.3;
function cardFeeUsd(price) {
  return Math.round((price * CARD_FEE_PCT + CARD_FEE_FIXED) * 100) / 100;
}
function moneyText(n) {
  const r = Math.round(n * 100) / 100;
  return "$" + (Number.isInteger(r) ? String(r) : r.toFixed(2));
}
// What one item costs the shop from the factory, or null when a price is
// missing. A suit in one fabric uses the suit metres; with a different
// pants fabric the suit metres are split in the jacket:pants proportion.
function itemFactoryCostUsd(type, jacketSel, pantsSel, vestSel) {
  const c = adminCosts;
  if (!c) return null;
  const perM = (sel) => (sel && sel.fabric && c.perMeter[sel.fabric] != null ? Number(c.perMeter[sel.fabric]) : null);
  const canvas = jacketSel && jacketSel.construction === "Full Canvas Construction";
  // Vest: $50 to make + about 1 m of fabric (contract; shop_costs can
  // override with cmt.vest / meters.vest).
  const vestCmt = (c.cmt && c.cmt.vest) || 50;
  const vestM = (c.meters && c.meters.vest) || 1;
  let cost;
  if (isVestOnlyType(type)) {
    const v = perM(vestSel);
    if (v == null) return null;
    return Math.round((vestCmt + vestM * v) * 100) / 100;
  }
  if (type === "threePiece") {
    const j = perM(jacketSel);
    if (j == null) return null;
    const base = itemFactoryCostUsd("full", jacketSel, pantsSel);
    return base == null ? null : Math.round((base + vestCmt + vestM * j) * 100) / 100;
  }
  if (isPantsOnlyType(type)) {
    const p = perM(pantsSel);
    if (p == null) return null;
    cost = c.cmt.pants + c.meters.pants * p;
  } else if (isJacketOnlyType(type)) {
    const j = perM(jacketSel);
    if (j == null) return null;
    cost = c.cmt.jacket + c.meters.jacket * j + (canvas ? c.fullCanvasExtra.jacket : 0);
  } else {
    const j = perM(jacketSel);
    const p = pantsSel && pantsSel.fabric ? perM(pantsSel) : j;
    if (j == null || p == null) return null;
    const share = c.meters.jacket / (c.meters.jacket + c.meters.pants);
    cost = c.cmt.suit + c.meters.suit * (j * share + p * (1 - share)) + (canvas ? c.fullCanvasExtra.suit : 0);
  }
  // Handmade lapel buttonhole: the factory's add-on price (admin-only row).
  if (jacketSel && lapelButtonholeStyleSurcharge(jacketSel) && c.lapelButtonholeStyle) {
    cost += Number(c.lapelButtonholeStyle[jacketSel.lapelButtonholeStyle]) || 0;
  }
  return Math.round(cost * 100) / 100;
}
// "Cost $248 + card $12.19 = make $149.81" for a price and a factory cost.
function myCostText(price, cost) {
  if (cost == null) return "Cost unknown for this fabric";
  const fee = cardFeeUsd(price);
  return "Cost " + moneyText(cost) + " + card " + moneyText(fee) + " \u00b7 you make " + moneyText(price - cost - fee);
}
function myCostProfit(price, cost) {
  return cost == null ? null : price - cost - cardFeeUsd(price);
}

// The measurement fields relevant to the suit type currently being designed
// -- a "Jacket Only" order only asks for (and only requires) the 8 jacket
// measurements (plus height and weight), not the 8 pants ones nobody needs
// for an order with no pants in it. See the "part" field on each
// MEASUREMENTS entry in catalog.js.
// Body measurements replace the finished ones when the customer picks
// "Body measurements" (measureMode); height and weight are always asked.
function activeMeasurements() {
  return MEASUREMENTS.filter(
    (m) => !m.factoryOptional && (m.part === "body" || (m.mode || "finished") === measureMode) && measurementForType(m, currentSuitType)
  );
}

// "Finished suit sizes" or "Body measurements". Saved with the
// measurements as measure_type (body orders also save jacket_fit /
// pants_fit as "Regular", the factory's standard allowance; customers no
// longer pick a fit), so they reach the order row and the factory order.
let measureMode = "finished";
// Values typed in the other mode's fields, kept while switching back and
// forth (cleared with the form).
let measureStash = {};
const jacketFitSelect = document.getElementById("jacketFitSelect");
const pantsFitSelect = document.getElementById("pantsFitSelect");
[jacketFitSelect, pantsFitSelect].forEach((sel) => {
  if (!sel) return;
  sel.innerHTML = BODY_FITS.map((f) => '<option value="' + f + '">' + f + "</option>").join("");
  sel.value = "Regular";
  sel.addEventListener("change", () => saveDraft());
});
function setMeasureMode(mode) {
  MEASUREMENTS.forEach((m) => {
    const el = document.getElementById("m_" + m.id);
    if (el && el.value !== "") measureStash[m.id] = el.value;
  });
  measureMode = mode === "body" ? "body" : "finished";
  document.querySelectorAll(".measure-mode-btn:not(.profile-mode-btn)").forEach((b) => {
    const on = b.dataset.mode === measureMode;
    b.classList.toggle("active", on);
    b.setAttribute("aria-pressed", on ? "true" : "false");
  });
  const fitRow = document.getElementById("measureFitRow");
  if (fitRow) fitRow.hidden = measureMode !== "body";
  const pantsFitField = document.getElementById("pantsFitField");
  if (pantsFitField) pantsFitField.hidden = isJacketOnlyType(currentSuitType);
  const jacketFitField = document.getElementById("jacketFitField");
  if (jacketFitField) jacketFitField.hidden = !hasJacketStep();
  // The size estimate fills in finished sizes only.
  const estimateBox = document.getElementById("sizeEstimateBox");
  if (estimateBox) estimateBox.hidden = measureMode === "body";
  if (typeof measureGrid !== "undefined" && measureGrid) {
    renderMeasurementFields();
    activeMeasurements().forEach((m) => {
      const el = document.getElementById("m_" + m.id);
      if (el && el.value === "" && measureStash[m.id] !== undefined) el.value = measureStash[m.id];
    });
  }
}
// The mode and fits as saved alongside the measurement values.
function measureExtras() {
  const extras = { measure_type: measureMode };
  if (measureMode === "body") {
    if (hasJacketStep()) extras.jacket_fit = jacketFitSelect ? jacketFitSelect.value : "Regular";
    if (!isJacketOnlyType(currentSuitType)) extras.pants_fit = pantsFitSelect ? pantsFitSelect.value : "Regular";
  }
  return extras;
}
// Puts a saved mode and fits back (before the values, since switching mode
// rebuilds the fields).
function applyMeasureExtras(saved) {
  if (!saved) return;
  if (saved.jacket_fit && jacketFitSelect) jacketFitSelect.value = saved.jacket_fit;
  if (saved.pants_fit && pantsFitSelect) pantsFitSelect.value = saved.pants_fit;
  setMeasureMode(saved.measure_type || "finished");
}
document.querySelectorAll(".measure-mode-btn:not(.profile-mode-btn)").forEach((b) =>
  b.addEventListener("click", () => {
    setMeasureMode(b.dataset.mode);
    saveDraft();
  })
);
// Height and weight. Height is stored in inches and weight in pounds, in a
// hidden input with the usual "m_"/"pm_" id, so drafts, saved profiles and
// the order row keep working unchanged; the customer types feet + inches or
// centimeters, and pounds or kilograms. bindBodyMeasure() ties the two.
function bodyMeasureHtml(prefix, m) {
  const box = (cls, unit, ph, label, extra) =>
    '<div class="measure-input-wrap ' + cls + '"' + (extra || "") + '><input type="number" min="0" step="' +
    (cls === "mb-ft-wrap" ? "1" : "0.5") + '" class="' + cls.replace("-wrap", "") + '" placeholder="' + ph + '" aria-label="' +
    label + '">' + (unit ? '<span class="unit">' + unit + "</span>" : "") + "</div>";
  const pick = (cls, label, opts) =>
    '<div class="measure-input-wrap measure-unit-pick"><select class="' + cls + '" aria-label="' + label + '">' +
    opts.map((o) => '<option value="' + o[0] + '">' + o[1] + "</option>").join("") + "</select></div>";
  if (m.id === "height") {
    return (
      '<div class="measure-body-row"><input type="hidden" id="' + prefix + m.id + '">' +
      box("mb-ft-wrap", "ft", "5", "Height, feet") + box("mb-in-wrap", "in", "10", "Height, inches") +
      box("mb-cm-wrap", "cm", "178", "Height, centimeters", " hidden") +
      pick("mb-unit", "Height unit", [["ft", "ft / in"], ["cm", "cm"]]) + "</div>" + measureCapHtml(prefix, m)
    );
  }
  return (
    '<div class="measure-body-row"><input type="hidden" id="' + prefix + m.id + '">' +
    box("mb-w-wrap", "", "180", "Weight") + pick("mb-unit", "Weight unit", [["lb", "lb"], ["kg", "kg"]]) + "</div>" + measureCapHtml(prefix, m)
  );
}
function bindBodyMeasure(field, prefix, m) {
  if (m.part !== "body") return;
  const hidden = field.querySelector("#" + prefix + m.id);
  const unit = field.querySelector(".mb-unit");
  const num = (el) => {
    const v = parseFloat(el.value);
    return isNaN(v) ? null : v;
  };
  const round1 = (v) => Math.round(v * 10) / 10;
  // The unit the boxes are showing (the select already holds the new one
  // when its change event runs).
  let shown = unit.value;
  let get, set, show;
  if (m.id === "height") {
    const ft = field.querySelector(".mb-ft");
    const inch = field.querySelector(".mb-in");
    const cm = field.querySelector(".mb-cm");
    show = () => {
      const isCm = unit.value === "cm";
      field.querySelector(".mb-ft-wrap").hidden = isCm;
      field.querySelector(".mb-in-wrap").hidden = isCm;
      field.querySelector(".mb-cm-wrap").hidden = !isCm;
    };
    get = () => {
      if (shown === "cm") {
        const c = num(cm);
        return c === null ? "" : String(round1(c / 2.54));
      }
      const f = num(ft);
      const i = num(inch);
      return f === null && i === null ? "" : String(round1((f || 0) * 12 + (i || 0)));
    };
    set = (v) => {
      const n = parseFloat(v);
      if (v === "" || v === null || v === undefined || isNaN(n)) {
        ft.value = inch.value = cm.value = "";
        return;
      }
      const whole = Math.floor(n / 12);
      ft.value = whole;
      inch.value = round1(n - whole * 12);
      cm.value = Math.round(n * 2.54);
    };
  } else {
    const w = field.querySelector(".mb-w");
    show = () => {};
    get = () => {
      const v = num(w);
      return v === null ? "" : String(round1(shown === "kg" ? v * 2.20462 : v));
    };
    set = (v) => {
      const n = parseFloat(v);
      w.value = v === "" || v === null || v === undefined || isNaN(n) ? "" : round1(shown === "kg" ? n / 2.20462 : n);
    };
  }
  Object.defineProperty(hidden, "value", { get, set, configurable: true });
  unit.addEventListener("change", () => {
    const current = get();
    shown = unit.value;
    show();
    set(current);
    const cap = field.querySelector(".measure-cap");
    if (cap) cap.textContent = measureCapText(m, shown);
  });
}

// A field's name with its garment where the same name is used twice
// ("Pants Thigh"), for messages.
function measurePartLabel(m) {
  const dup = MEASUREMENTS.filter((x) => x.label === m.label && (x.mode || "finished") === (m.mode || "finished")).length > 1;
  return dup ? (m.part === "pants" ? "Pants " : "Jacket ") + m.label : m.label;
}
// Heading over each group of measurement fields.
function measurePartHeading(part) {
  return part === "pants" ? "Pants" : part === "vest" ? "Vest" : part === "body" ? "Height & Weight" : "Jacket";
}
// One measurement's number input (unit after it; cm unless the field says).
// Height and weight are composite: see bodyMeasureHtml.
function measureInputHtml(prefix, m) {
  if (m.part === "body") return bodyMeasureHtml(prefix, m);
  return (
    '<div class="measure-input-wrap"><input type="number" step="' + (m.step || "0.1") + '" min="' + (m.min || 0) + '"' +
    (m.max ? ' max="' + m.max + '"' : "") + ' id="' + prefix +
    m.id + '" placeholder="' + (m.step === "1" ? "0" : "0.0") + '" aria-describedby="' + prefix + m.id + '_cap">' + measureCapHtml(prefix, m) +
    '<span class="unit">' + (m.unit || "cm") + "</span></div>"
  );
}
// The smallest and biggest number a box takes, always shown with it
// (Daniel, 2026-12-29: "show a cap", "min and max"). Same limits as
// measureInRange(), so what is shown is exactly what is accepted.
function measureCapText(m, unit) {
  let lo = m.min, hi = m.max;
  if (m.id === "height" && unit !== "in") {
    if (unit !== "cm") return Math.floor(lo / 12) + "'" + (lo % 12) + '"\u2013' + Math.floor(hi / 12) + "'" + (hi % 12) + '"';
    lo = Math.ceil(lo * 2.54);
    hi = Math.floor(hi * 2.54);
  } else if (unit === "kg") {
    lo = Math.ceil(lo / 2.20462);
    hi = Math.floor(hi / 2.20462);
  }
  return lo + "\u2013" + hi;
}
function measureCapHtml(prefix, m) {
  return '<span class="measure-cap' + (m.part === "body" ? " measure-cap-body" : "") + '" id="' + prefix + m.id + '_cap">' + measureCapText(m) + "</span>";
}
// Each measurement's own hard limit (MEASUREMENTS in catalog.js, inside the
// factory's much wider ones), as the customer reads it.
function measureInRange(m, val) {
  return !(m.min !== undefined && val < m.min) && !(m.max !== undefined && val > m.max);
}
function measureRangeText(m) {
  if (m.id === "height") {
    const ftIn = (n) => Math.floor(n / 12) + " ft " + (n % 12) + " in";
    return ftIn(m.min) + " to " + ftIn(m.max) + " (" + Math.round(m.min * 2.54) + " to " + Math.round(m.max * 2.54) + " cm)";
  }
  if (m.id === "weight") {
    return m.min + " to " + m.max + " lb (" + Math.round(m.min / 2.20462) + " to " + Math.round(m.max / 2.20462) + " kg)";
  }
  return m.min + " to " + m.max + " " + (m.unit || "cm");
}
// Cross-field checks (Daniel, 2026-11-12: "don't allow bad measurements").
// Each rule looks at two or more fields; "hard" means the pair can't both be
// right on a real person (blocks saving and going on, like an out-of-range
// number), "soft" only shows "double-check". Height is in inches, the rest cm.
// Ratios come from real orders (stomach 8-14 cm over pants waist, outseam
// 0.54-0.58 of height, jacket length 0.41-0.45 of height).
const MEASURE_CROSS_RULES = [
  { ids: ["knee", "thigh"], hard: (v) => v.knee >= v.thigh, text: "Knee should be smaller than Thigh" },
  { ids: ["cuff", "knee"], hard: (v) => v.cuff > v.knee, text: "Cuff (leg opening) should be smaller than Knee" },
  { ids: ["thigh", "hips"], hard: (v) => v.thigh >= v.hips * 0.8, text: "Thigh looks too big next to Hips" },
  { ids: ["wrist", "bicep"], hard: (v) => v.wrist >= v.bicep, text: "Wrist should be smaller than Bicep" },
  { ids: ["bicep", "chest"], hard: (v) => v.bicep * 2 >= v.chest, text: "Bicep looks too big next to Chest" },
  { ids: ["stomach", "chest"], hard: (v) => v.stomach < v.chest * 0.7 || v.chest < v.stomach * 0.7, text: "Chest and Stomach are too far apart" },
  { ids: ["stomach", "waist"], hard: (v) => v.stomach < v.waist * 0.7, soft: (v) => v.stomach < v.waist * 0.93, text: "Jacket Stomach is usually bigger than Pants Waist" },
  { ids: ["waist", "hips"], hard: (v) => v.waist > v.hips * 1.35, soft: (v) => v.waist > v.hips * 1.1, text: "Waist is usually not bigger than Hips" },
  { ids: ["leg_length", "height"], hard: (v) => v.leg_length < v.height * 2.54 * 0.42 || v.leg_length > v.height * 2.54 * 0.75, soft: (v) => v.leg_length < v.height * 2.54 * 0.5 || v.leg_length > v.height * 2.54 * 0.66, text: "Pants Length doesn't match your height" },
  { ids: ["back_jacket", "height"], hard: (v) => v.back_jacket < v.height * 2.54 * 0.32 || v.back_jacket > v.height * 2.54 * 0.52, soft: (v) => v.back_jacket < v.height * 2.54 * 0.37 || v.back_jacket > v.height * 2.54 * 0.48, text: "Jacket Length doesn't match your height" },
  { ids: ["sleeve_length", "height"], hard: (v) => v.sleeve_length < v.height * 2.54 * 0.28 || v.sleeve_length > v.height * 2.54 * 0.46, text: "Sleeve Length doesn't match your height" },
  { ids: ["body_thigh", "body_seat"], hard: (v) => v.body_thigh >= v.body_seat * 0.8, text: "Thigh looks too big next to Seat" },
  { ids: ["body_bicep", "body_chest"], hard: (v) => v.body_bicep * 2 >= v.body_chest, text: "Bicep looks too big next to Chest" },
  { ids: ["body_stomach", "body_chest"], hard: (v) => v.body_stomach < v.body_chest * 0.7 || v.body_chest < v.body_stomach * 0.7, text: "Chest and Stomach are too far apart" },
  { ids: ["body_outseam", "height"], hard: (v) => v.body_outseam < v.height * 2.54 * 0.42 || v.body_outseam > v.height * 2.54 * 0.75, soft: (v) => v.body_outseam < v.height * 2.54 * 0.5 || v.body_outseam > v.height * 2.54 * 0.66, text: "Outseam doesn't match your height" },
  { ids: ["body_back_length", "height"], hard: (v) => v.body_back_length < v.height * 2.54 * 0.32 || v.body_back_length > v.height * 2.54 * 0.52, text: "Jacket Length doesn't match your height" },
];
// Reads a measurement field by prefix ("m_" flow, "pm_" My Account) as a
// number, or null. Used as the "other fields" lookup for the checks below.
function measureFieldGetter(prefix) {
  return (id) => {
    const el = document.getElementById(prefix + id);
    const v = el ? parseFloat(el.value) : NaN;
    return isNaN(v) || v <= 0 ? null : v;
  };
}
function measureValuesGetter(values) {
  return (id) => {
    const v = values ? parseFloat(values[id]) : NaN;
    return isNaN(v) || v <= 0 ? null : v;
  };
}
// The one problem to show for this field, or null:
// { hard: true, text } blocks; { hard: false, text } only warns.
// get(id) returns another field's value (null if empty); without it only
// this field's own limits are checked.
function measureIssue(m, val, get) {
  if (val === null || val === undefined || isNaN(val)) return null;
  if (!measureInRange(m, val)) return { hard: true, text: "Must be " + measureRangeText(m) + "." };
  let soft = null;
  if (get) {
    for (const r of MEASURE_CROSS_RULES) {
      if (r.ids.indexOf(m.id) < 0) continue;
      const v = {};
      let ok = true;
      r.ids.forEach((id) => {
        v[id] = id === m.id ? val : get(id);
        if (v[id] === null || v[id] === undefined) ok = false;
        // The other number is already out of its own range: that field
        // shows the problem, so don't blame this one too.
        const om = id === m.id ? null : MEASUREMENTS.find((x) => x.id === id);
        if (ok && om && !measureInRange(om, v[id])) ok = false;
      });
      if (!ok) continue;
      if (r.hard && r.hard(v)) return { hard: true, text: r.text + ". Please check both." };
      if (!soft && r.soft && r.soft(v)) soft = { hard: false, text: r.text + ". Please double-check." };
    }
  }
  if (soft) return soft;
  if (m.typ && (val < m.typ[0] || val > m.typ[1])) {
    return { hard: false, text: "Looks unusual (most are " + measureTypText(m) + "). Please double-check." };
  }
  return null;
}
function measureHardOk(m, val, get) {
  const i = measureIssue(m, val, get);
  return !(i && i.hard);
}
// ---------------------------------------------------------------------------
// Whole-suit measurement check (Daniel, 2026-11-12: "a checker to make sure
// all measurements are correct before sending"). The per-field checks above
// catch typos while typing; this looks at a suit's full set at once, the
// way the Avi/David/Nathan reviews were done by hand: missing fields, out of
// range, inches typed as cm, half-way-around numbers, proportions between
// fields (and against height), and the same number in many fields.
// Returns { status: "pass" | "warn" | "block", items: [{ level, labels, text, ids }] }
// (ids = the fields to look at for that item, for "Fix just these").
// Admin uses it before Save draft / Submit to factory; customers see the
// "warn" items once before paying.
// ---------------------------------------------------------------------------
// Proportions from real orders; only ever "double-check". v.h = height in
// cm. Each test returns a message or a falsy value.
const THIGH_MIN = 0.61; // of finished Hips; under this is "tight"
const THIGH_GOOD = 0.625; // what a tight thigh is raised to
const thighTight = (thigh, hips) => thigh < hips * THIGH_MIN - 0.05;
const thighUsual = (hips) => Math.ceil(hips * THIGH_MIN - 0.05) + " to " + Math.round(hips * 0.64);
const MEASURE_SET_RULES = [
  { ids: ["knee", "thigh"], test: (v) => v.knee > v.thigh * 0.8 && "Knee is wide next to Thigh (" + v.knee + " vs " + v.thigh + "; knee is usually under 80% of thigh)" },
  { ids: ["cuff", "knee"], test: (v) => v.cuff > v.knee * 0.95 && "Cuff is almost as wide as Knee (" + v.cuff + " vs " + v.knee + ")" },
  // Factory size chart: finished thigh is 61-64% of Hips, knee 40-44%.
  // Real orders at 56-58% came back tight at thigh, knee and calf, and Dovid's
  // pants at 60% (62 on Hips 104) still pinched at the top of the thigh.
  { ids: ["thigh", "hips"], test: (v) => (thighTight(v.thigh, v.hips) ? "Thigh " + v.thigh + " looks tight next to Hips " + v.hips + " (pants thigh is usually " + thighUsual(v.hips) + ")" : v.thigh > v.hips * 0.7 && "Thigh is large next to Hips (" + v.thigh + " vs " + v.hips + ")") },
  { ids: ["knee", "hips"], test: (v) => v.knee < v.hips * 0.4 && "Knee " + v.knee + " looks tight next to Hips " + v.hips + " (pants knee is usually " + Math.round(v.hips * 0.4) + " or more; a tight knee also makes the calf tight)" },
  { ids: ["knee", "thigh"], test: (v) => v.knee < v.thigh * 0.6 && "Knee " + v.knee + " is narrow next to Thigh " + v.thigh + " (knee is usually about 2/3 of thigh)" },
  // No calf field: the factory tapers straight from knee to cuff, so a
  // narrow cuff with a small knee pinches the calf.
  { ids: ["cuff", "knee"], test: (v) => v.cuff < 33 && v.knee < 43 && "Cuff " + v.cuff + " with Knee " + v.knee + " leaves little room at the calf (slim cuff is usually 33 to 35, or raise the knee to 43+)" },
  { ids: ["stomach", "waist"], test: (v) => v.stomach >= v.waist * 0.93 && v.stomach - v.waist < 6 && "Jacket Stomach is only " + r1(v.stomach - v.waist) + " cm over Pants Waist (usually 6 to 14 cm over)" },
  { ids: ["stomach", "chest"], test: (v) => v.stomach < v.chest - 12 && "Jacket Stomach " + v.stomach + " looks tight next to Chest " + v.chest + " (usually 4 to 10 under Chest)" },
  { ids: ["shoulder", "chest"], test: (v) => (v.shoulder < v.chest * 0.4 || v.shoulder > v.chest * 0.48) && "Shoulder doesn't match Chest (" + v.shoulder + " vs " + v.chest + ")" },
  { ids: ["shoulder", "height"], test: (v) => (v.shoulder < v.h * 0.24 ? "Shoulder " + v.shoulder + " is narrow for " + heightText(v.height) + " (seam to seam, without the sleeve)" : v.shoulder > v.h * 0.31 && "Shoulder " + v.shoulder + " is wide for " + heightText(v.height)) },
  { ids: ["sleeve_length", "height"], test: (v) => (v.sleeve_length < v.h * 0.335 ? "Sleeve Length " + v.sleeve_length + " is short for " + heightText(v.height) : v.sleeve_length > v.h * 0.4 && "Sleeve Length " + v.sleeve_length + " is long for " + heightText(v.height) + " (from the shoulder edge, not the neck)") },
  // Avi Hammer's bicep 33 pinched at the armpits.
  { ids: ["bicep"], test: (v) => v.bicep < 35 && "Bicep " + v.bicep + " looks tight (a sleeve bicep is usually 35 or more)" },
  { ids: ["wrist"], test: (v) => (v.wrist < 25 ? "Sleeve opening " + v.wrist + " looks tight (usually 25 to 28)" : v.wrist > 31 && "Sleeve opening " + v.wrist + " looks wide (usually 25 to 28)") },
  { ids: ["chest", "height", "weight"], test: (v) => { const g = v.height && v.weight ? 103 + 1.7 * ((703 * v.weight) / (v.height * v.height) - 27.7) : 0; return g && v.chest < g + 3 && "Chest " + v.chest + " may be tight for " + heightText(v.height) + ", " + v.weight + " lb (a fitted chest is about 8 over body chest)"; } },
  { ids: ["bicep", "chest"], test: (v) => v.bicep > v.chest * 0.4 && "Bicep is large next to Chest (" + v.bicep + " vs " + v.chest + ")" },
  { ids: ["body_thigh", "body_seat"], test: (v) => v.body_thigh > v.body_seat * 0.66 && "Thigh is large next to Seat (" + v.body_thigh + " vs " + v.body_seat + ")" },
  { ids: ["body_shoulder", "height"], test: (v) => (v.body_shoulder < v.h * 0.22 ? "Shoulder Width " + v.body_shoulder + " is narrow for " + heightText(v.height) : v.body_shoulder > v.h * 0.3 && "Shoulder Width " + v.body_shoulder + " is wide for " + heightText(v.height)) },
  { ids: ["body_sleeve", "height"], test: (v) => (v.body_sleeve < v.h * 0.31 ? "Arm Length " + v.body_sleeve + " is short for " + heightText(v.height) : v.body_sleeve > v.h * 0.39 && "Arm Length " + v.body_sleeve + " is long for " + heightText(v.height) + " (from the shoulder edge, not the neck)") },
  { ids: ["body_stomach", "body_waist"], test: (v) => v.body_stomach < v.body_waist * 0.9 && "Stomach is smaller than Waist (" + v.body_stomach + " vs " + v.body_waist + ")" },
];
function r1(n) {
  return Math.round(n * 10) / 10;
}
function heightText(inches) {
  const i = Math.round(inches);
  return Math.floor(i / 12) + "'" + (i % 12) + '"';
}
// Around-the-body fields, and the field a half-way-around number would sit
// next to (Nathan's stomach 65 beside chest 128).
const MEASURE_HALF_PAIRS = {
  chest: "stomach", stomach: "chest", hips: "waist", waist: "hips",
  body_chest: "body_stomach", body_stomach: "body_chest", body_seat: "body_waist", body_waist: "body_seat",
};
// values: { id: number } (an order row or a cart item's measurements use
// the same names). suitType: "full" | "jacketOnly" | "pantsOnly" (or the
// order row's "jacket_only" / "pants_only"). mode: "finished" | "body".
function checkSuitMeasurements(values, suitType, mode) {
  const type = ["jacket_only", "pants_only", "vest_only", "three_piece", "full_suit"].indexOf(suitType) !== -1 ? suitTypeFromRow(suitType) : suitType || "full";
  mode = mode === "body" ? "body" : "finished";
  const get = measureValuesGetter(values);
  const fields = MEASUREMENTS.filter(
    (m) => !m.factoryOptional && (m.part === "body" || (m.mode || "finished") === mode) && measurementForType(m, type)
  );
  const items = [];
  const add = (level, label, text, ids) => {
    const same = items.find((x) => x.level === level && x.text === text);
    if (same) {
      if (label && same.labels.indexOf(label) < 0) same.labels.push(label);
      (ids || []).forEach((id) => { if (same.ids.indexOf(id) < 0) same.ids.push(id); });
      return;
    }
    items.push({ level, labels: label ? [label] : [], text, ids: (ids || []).slice() });
  };
  const bad = {};
  const warned = {};
  const missing = [];
  const missingIds = [];
  fields.forEach((m) => {
    const val = get(m.id);
    if (val === null) {
      missing.push(m.label);
      missingIds.push(m.id);
      bad[m.id] = true;
      return;
    }
    const issue = measureIssue(m, val, get);
    if (!issue) return;
    if (issue.hard) bad[m.id] = true;
    else warned[m.id] = true;
    let text = issue.text;
    if (issue.hard && m.unit !== "in" && m.unit !== "lb" && m.min !== undefined && val < m.min) {
      // Inches typed as cm, or half way around: whichever lands nearer the
      // field it sits next to (stomach next to chest, and so on).
      const other = MEASURE_HALF_PAIRS[m.id] ? get(MEASURE_HALF_PAIRS[m.id]) : null;
      const inch = val * 2.54 >= m.min && val * 2.54 <= m.max ? val * 2.54 : null;
      const half = other && Math.abs(val * 2 - other) <= other * 0.15 ? val * 2 : null;
      if (half && (!inch || Math.abs(half - other) < Math.abs(inch - other))) text += " " + val + " looks like half way around (" + r1(half) + "?).";
      else if (inch) text += " " + val + " looks like inches (" + r1(inch) + " cm).";
    }
    const ownField = /^Must be|^Looks unusual/.test(issue.text);
    let ids = [m.id];
    if (!ownField) {
      // Cross-field: name both numbers.
      const rule = MEASURE_CROSS_RULES.find((r) => issue.text.indexOf(r.text) === 0);
      if (rule) ids = rule.ids.slice();
      if (rule) text = text.replace(rule.text, rule.text + " (" + rule.ids.map((id) => {
        const om = MEASUREMENTS.find((x) => x.id === id);
        return (om ? om.label : id) + " " + (id === "height" ? heightText(get(id)) : get(id));
      }).join(", ") + ")");
    }
    add(issue.hard ? "block" : "warn", ownField ? m.label + " " + (m.id === "height" ? heightText(val) : val) : "", text, ids);
  });
  if (missing.length) items.unshift({ level: "block", labels: [], text: "Missing: " + missing.join(", ") + ".", ids: missingIds });
  // Body measurements entered as fitted suit sizes, or the other way round
  // (Blake's suits, 2026-11). Amber: must be confirmed before the factory.
  const mix = measureTypeMixup(get, mode);
  if (mix.suspect) {
    items.unshift({
      level: "warn",
      labels: [],
      text: (mix.suspect === "body" ? "Look like BODY measurements, but entered as fitted suit sizes" : "Look like FITTED suit sizes, but entered as body measurements") +
        (mix.reasons.length ? ": " + mix.reasons.join("; ") : "") + ". Confirm which they are.",
      ids: mix.ids || [],
      mixup: mix.suspect,
    });
  }
  // Proportions, only between fields that are each fine on their own.
  const height = get("height");
  MEASURE_SET_RULES.forEach((r) => {
    const v = { height, h: height ? height * 2.54 : null };
    for (const id of r.ids) {
      // A field already flagged on its own isn't listed twice.
      if (!fields.some((m) => m.id === id) || bad[id] || (id !== "height" && warned[id])) return;
      v[id] = get(id);
      if (v[id] === null) return;
    }
    const msg = r.test(v);
    if (msg) add("warn", "", msg + ". Please double-check.", r.ids);
  });
  // The same number in three or more fields: usually a copy-paste slip.
  const byVal = {};
  fields.forEach((m) => {
    if (m.part === "body" || bad[m.id]) return;
    const val = get(m.id);
    (byVal[val] = byVal[val] || []).push(m);
  });
  Object.keys(byVal).forEach((val) => {
    const ms = byVal[val];
    if (ms.length >= 3) add("warn", "", "Same number (" + val + ") in " + ms.map((m) => m.label).join(", ") + ". Please double-check.", ms.map((m) => m.id));
  });
  const status = items.some((x) => x.level === "block") ? "block" : items.length ? "warn" : "pass";
  return { status, items };
}
// ---------------------------------------------------------------------------
// Suggested numbers for Measure a Client (Daniel, 2026-12-22: "Add a checker
// with suggestions in admin page for measure a client"). Runs the same check
// as before the factory (checkSuitMeasurements) and, for each thing it finds,
// works out a number that clears it without setting off another warning.
//   fixes:  a fit number to change (thigh, knee, cuff, stomach, bicep, wrist),
//           or a number clearly typed in inches / half way around.
//   checks: numbers that depend on the client's body, so they need measuring
//           again; about = what their other numbers point to.
//   slim:   optional ideas for a slimmer fit. Never part of the fixes.
// ---------------------------------------------------------------------------
// What each number usually is next to the others (cm). Same proportions as
// MEASURE_SET_RULES. v(id) = another number or null.
const MEASURE_EXPECT = {
  shoulder: (v) => v("chest") && v("chest") * 0.44,
  sleeve_length: (v) => v("height") && v("height") * 2.54 * 0.36,
  wrist: () => 27,
  chest: (v) => {
    const g = measureBodyChestGuess(v);
    return g ? g + 8 : v("stomach") && v("stomach") + 7;
  },
  stomach: (v) => {
    const c = v("chest"), w = v("waist");
    return c && w ? Math.max(c - 10, w + 8) : c ? c - 8 : w && w + 9;
  },
  back_jacket: (v) => v("height") && v("height") * 2.54 * 0.42,
  bicep: (v) => v("chest") && Math.max(35, v("chest") * 0.36),
  hips: (v) => v("waist") && v("waist") * 1.13,
  waist: (v) => v("stomach") && v("stomach") - 9,
  leg_length: (v) => v("height") && v("height") * 2.54 * 0.56,
  crotch: (v) => v("hips") && v("hips") * 0.66,
  thigh: (v) => v("hips") && v("hips") * THIGH_GOOD,
  knee: (v) => (v("hips") ? v("hips") * 0.42 : v("thigh") && v("thigh") * 0.68),
  cuff: (v) => (v("hips") > 115 ? 37 : 34),
};
// Body measurements: what a man this height and weight usually measures
// (straight lines through the same 4,082-man survey as body-scan.js), or what
// his other numbers point to. Only ever shown as "expect about".
const bodyExpect = (f) => (v) => {
  const h = v("height"), w = v("weight");
  return h && w ? f(h * 2.54, w / 2.20462) : null;
};
Object.assign(MEASURE_EXPECT, {
  body_neck: bodyExpect((h, kg) => 42.78 - 0.0851 * h + 0.1629 * kg), // 2 cm added, as our tip says
  body_chest: bodyExpect((h, kg) => 103.64 - 0.2909 * h + 0.6235 * kg),
  body_stomach: (v) => v("body_waist") && v("body_waist") - 2,
  body_seat: bodyExpect((h, kg) => 80.84 - 0.1401 * h + 0.5346 * kg),
  body_bicep: bodyExpect((h, kg) => 36.53 - 0.1223 * h + 0.2253 * kg), // relaxed arm
  body_shoulder: (v) => v("body_chest") && v("body_chest") * 0.465,
  body_sleeve: (v) => v("height") && v("height") * 2.54 * 0.36,
  body_nape_waist: (v) => v("height") && v("height") * 2.54 * 0.253,
  body_back_length: (v) => v("height") && v("height") * 2.54 * 0.42,
  body_front_waist: (v) => v("height") && v("height") * 2.54 * 0.28,
  body_waist: (v) => v("body_stomach") && v("body_stomach") + 2,
  body_thigh: (v) => v("body_seat") && (v("body_seat") + 6) * THIGH_GOOD - 7.5,
  body_u_rise: (v) => v("body_seat") && (v("body_seat") + 6) * 0.66 - 1.5,
  body_outseam: (v) => v("height") && v("height") * 2.54 * 0.56,
});
// ---------------------------------------------------------------------------
// THE ROOM THE FACTORY ADDS to body measurements (Daniel, 2026-12-22: "Find
// out how much the factory changes and adds for body measurements"). Read off
// the factory's own order page, which shows the finished sizes it works out,
// for about 35 sets of body numbers at Slim / Regular / Loose. Lengths,
// shoulder and pants waist get nothing.
// ---------------------------------------------------------------------------
const lerpTable = (t, x) => {
  if (x <= t[0][0]) return t[0][1];
  for (let i = 1; i < t.length; i++) {
    if (x <= t[i][0]) return t[i - 1][1] + ((t[i][1] - t[i - 1][1]) * (x - t[i - 1][0])) / (t[i][0] - t[i - 1][0]);
  }
  return t[t.length - 1][1];
};
// Regular fit. Stomach goes by how much smaller the stomach is than the
// chest; from 6.5 cm or less the factory cuts for a belly and adds only 5.
const ROOM_STOMACH = [[7, 10], [9, 10], [12, 11], [14, 12], [15, 12], [18, 14], [23, 16], [29, 19], [37, 22], [44, 29]];
const ROOM_BICEP = [[28, 10.75], [30, 9.75], [32, 8.25], [34, 8.25], [36, 7.25], [40, 7.25], [43, 6]];
const ROOM_BY_FIT = {
  Slim: { chest: 8, stomach: -5, belly: 3, bicep: -1, seat: 5, thigh: 6.5, rise: 1.5 },
  Regular: { chest: 12, stomach: 0, belly: 5, bicep: 0, seat: 6, thigh: 7.5, rise: 1.5 },
  Loose: { chest: 16, stomach: 4, belly: 8, bicep: 0.75, seat: 8, thigh: 8.5, rise: 2 },
};
// Body numbers -> the finished suit sizes the factory will make, by the
// finished ids (MEASURE_TYPE_MAP). Numbers that aren't filled in are left out.
function factoryFinished(values, jacketFit, pantsFit) {
  const get = measureValuesGetter(values);
  const j = ROOM_BY_FIT[jacketFit] || ROOM_BY_FIT.Regular;
  const p = ROOM_BY_FIT[pantsFit] || ROOM_BY_FIT.Regular;
  const out = {};
  const put = (id, body, room) => { if (body) out[id] = r1(body + room); };
  const c = get("body_chest"), st = get("body_stomach"), b = get("body_bicep"), seat = get("body_seat"), th = get("body_thigh");
  put("shoulder", get("body_shoulder"), 0);
  put("sleeve_length", get("body_sleeve"), 0);
  put("chest", c, j.chest);
  if (c) put("stomach", st, c - st < 7 ? j.belly : lerpTable(ROOM_STOMACH, c - st) + j.stomach);
  put("back_jacket", get("body_back_length"), 0);
  if (c) put("bicep", b, lerpTable(ROOM_BICEP, b) + j.bicep + 0.08 * (c - 99));
  put("hips", seat, p.seat);
  put("waist", get("body_waist"), 0);
  put("leg_length", get("body_outseam"), 0);
  put("crotch", get("body_u_rise"), p.rise);
  // The factory never cuts the thigh under 57% of the finished hips.
  if (th) out.thigh = r1(Math.max(th + p.thigh, seat ? (seat + p.seat) * 0.57 : 0));
  return out;
}
// Fit choices: the suit can simply be made this size. Everything else is the
// client's body, which only a tape measure can settle.
const MEASURE_FIT_IDS = ["thigh", "knee", "cuff", "stomach", "bicep", "wrist"];
function measureExpected(id, get) {
  const e = MEASURE_EXPECT[id] && MEASURE_EXPECT[id](get);
  const m = MEASUREMENTS.find((x) => x.id === id);
  if (!(e > 0) || !m || !measureInRange(m, e)) return null;
  return Math.round(e * 2) / 2;
}
function suggestMeasurements(values, suitType, mode, strict) {
  mode = mode === "body" ? "body" : "finished";
  const now = Object.assign({}, values);
  const run = () => checkSuitMeasurements(now, suitType, mode);
  // The same finding before and after a change, whatever numbers it quotes.
  const key = (it) => it.level + "|" + it.ids.join() + "|" + it.text.replace(/\(.*?\)/g, "").replace(/[\d.]+/g, "#");
  const keys = () => run().items.map(key);
  const get = (id) => measureValuesGetter(now)(id);
  const name = (id) => measurePartLabel(MEASUREMENTS.find((x) => x.id === id));
  const start = run();
  const fixes = [];
  // Tries target first, then the nearest half centimeters, and keeps the
  // first number that clears the finding and adds none. A wider thigh can
  // make the knee look narrow: that is allowed when the knee is fixed after
  // it (not in the strict run, used if something was still left over).
  const later = (k, id) => !strict && k.indexOf("warn|") === 0 &&
    k.split("|")[1].split(",").some((x) => MEASURE_FIT_IDS.indexOf(x) > MEASURE_FIT_IDS.indexOf(id));
  const settle = (id, target, itemKey) => {
    const m = MEASUREMENTS.find((x) => x.id === id);
    const old = now[id];
    const before = keys();
    for (let d = 0; d <= 8; d += 0.5) {
      for (const val of d ? [target + d, target - d] : [target]) {
        if (val === old || !measureInRange(m, val)) continue;
        now[id] = val;
        const after = keys();
        if ((!itemKey || after.indexOf(itemKey) < 0) && after.every((k) => before.indexOf(k) >= 0 || later(k, id))) return val;
      }
    }
    now[id] = old;
    return null;
  };
  const record = (id, from, to, why) => {
    const f = fixes.find((x) => x.id === id);
    if (f) { f.to = to; f.why += " " + why; } else fixes.push({ id, label: name(id), from, to, why });
  };
  // 1. A single number under its limits that is clearly inches or half way
  // around: whichever lands nearer to what the other numbers point to.
  start.items.forEach((it) => {
    if (it.level !== "block") return;
    it.ids.forEach((id) => {
      const m = MEASUREMENTS.find((x) => x.id === id);
      const from = now[id];
      if (m.part === "body" || !(from > 0) || from >= m.min) return;
      const e = measureExpected(id, get);
      const tries = [{ to: r1(from * 2.54), why: "It looks like inches." }];
      if (MEASURE_AROUND_IDS.indexOf(id) >= 0) tries.push({ to: r1(from * 2), why: "It looks like half way around." });
      const fit = tries.filter((t) => measureInRange(m, t.to) && (e === null ? tries.length === 1 : Math.abs(t.to - e) <= e * 0.15));
      fit.sort((x, y) => Math.abs(x.to - e) - Math.abs(y.to - e));
      if (!fit.length) return;
      now[id] = fit[0].to;
      if (measureHardOk(m, fit[0].to, get)) record(id, from, fit[0].to, fit[0].why);
      else now[id] = from;
    });
  });
  // 2. Fit numbers (finished sizes only: body numbers are never adjusted).
  if (mode === "finished") {
    const tried = {};
    for (let i = 0; i < 12; i++) {
      // Thigh first, then knee and cuff, which follow from it. In a pair
      // (thigh and knee) the later one is the one to change.
      const fitOf = (x) => Math.max.apply(null, x.ids.map((id) => MEASURE_FIT_IDS.indexOf(id)));
      const it = run().items.filter((x) => x.level === "warn" && !x.mixup && !tried[key(x)] && fitOf(x) >= 0).sort((a, b) => fitOf(a) - fitOf(b))[0];
      if (!it) break;
      tried[key(it)] = true;
      if (/^Same number/.test(it.text)) continue;
      const id = MEASURE_FIT_IDS[fitOf(it)];
      const target = measureExpected(id, get);
      if (target === null) continue;
      const from = now[id];
      const to = settle(id, target, key(it));
      if (to !== null) record(id, from, to, it.text.replace(/ Please (double-check|check both)\.$/, ""));
    }
  }
  // Body numbers: work out the suit the factory will make from them (with the
  // room it adds) and look at THAT. A body number is changed so the suit
  // comes out right.
  const jFit = ROOM_BY_FIT[values.jacket_fit] ? values.jacket_fit : "Regular";
  const pFit = ROOM_BY_FIT[values.pants_fit] ? values.pants_fit : "Regular";
  const suit = () => factoryFinished(now, jFit, pFit);
  const inForce = (id) => MEASUREMENTS.some((m) => m.id === id && measurementForType(m, suitType)) && get(id) && measureHardOk(MEASUREMENTS.find((x) => x.id === id), get(id), get);
  if (mode === "body") {
    // The nearest half cm that brings the finished number to at least want.
    const raise = (id, fin, want, why) => {
      const from = now[id];
      for (let val = Math.ceil(from * 2) / 2; val <= from + 12; val += 0.5) {
        now[id] = val;
        const got = suit()[fin];
        now[id] = from;
        if (val === from || got < want) continue;
        const to = settle(id, val, null);
        if (to !== null && suit()[fin] >= want - 0.5) return record(id, from, to, why + " With " + to + " it comes out " + suit()[fin] + ".");
        now[id] = from;
        return;
      }
    };
    let f = suit();
    if (inForce("body_thigh") && inForce("body_seat") && thighTight(f.thigh, f.hips)) {
      raise("body_thigh", "thigh", f.hips * THIGH_GOOD, "The pants would come out " + f.thigh + " at the thigh, tight next to Hips " + f.hips + " (usually " + thighUsual(f.hips) + ").");
    }
    f = suit();
    if (inForce("body_stomach") && inForce("body_waist") && inForce("body_chest") && f.stomach - f.waist < (jFit === "Slim" ? 5 : 6) && f.stomach >= f.waist * 0.9) {
      raise("body_stomach", "stomach", f.waist + 7, "The jacket would come out " + f.stomach + " at the stomach, only " + r1(f.stomach - f.waist) + " over the pants waist (usually 6 to 14).");
    }
  }
  // Fixing one thing must never leave a new warning behind.
  const startKeys = start.items.map(key);
  if (!strict && fixes.length && keys().some((k) => startKeys.indexOf(k) < 0)) return suggestMeasurements(values, suitType, mode, true);
  // 3. What is left: measure again. The "about" number only leans on numbers
  // that aren't in doubt themselves.
  const left = run().items;
  const doubted = (id, it) => left.some((x) => x !== it && !x.mixup && x.ids.length < 3 && x.ids.indexOf(id) >= 0) || (it.ids.length !== 2 && it.ids.indexOf(id) >= 0);
  const checks = left.map((it) => {
    const about = [];
    const fit = it.ids.filter((id) => MEASURE_FIT_IDS.indexOf(id) >= 0);
    if (!it.mixup) (fit.length ? fit : it.ids).forEach((id) => {
      if (id === "height" || id === "weight") return;
      const used = [];
      const e = measureExpected(id, (x) => { used.push(x); return get(x); });
      const cur = get(id);
      if (used.some((x) => x !== "height" && x !== "weight" && doubted(x, it))) return;
      if (e !== null && (cur === null || Math.abs(e - cur) >= 2)) about.push({ id, label: name(id), value: e });
    });
    return { level: it.level, text: (it.labels.length ? it.labels.join(", ") + ": " : "") + it.text, about, ids: it.ids, mixup: it.mixup || null };
  });
  // 4. Slimmer, once the numbers above are right. Same test: no new warning.
  const slim = [];
  if (mode === "finished" && !checks.some((c) => c.level === "block" || c.mixup)) {
    const idea = (id, target, why) => {
      const from = get(id);
      if (!from || !(target > 0) || from - target < 1 || checks.some((c) => c.ids.indexOf(id) >= 0) || fixes.some((f) => f.id === id)) return;
      target = Math.round(target * 2) / 2;
      const before = keys();
      now[id] = target;
      const ok = keys().every((k) => before.indexOf(k) >= 0);
      now[id] = from;
      if (ok) slim.push({ id, label: name(id), from, to: target, why });
    };
    const c = get("chest"), w = get("waist"), h = get("hips");
    // 11 over the waist keeps room to button and sit.
    if (c && w && get("stomach") - Math.max(c - 10, w + 11) >= 2) idea("stomach", Math.max(c - 10, w + 11), "Shapes the jacket at the waist. Still leaves 11 cm or more over the Pants Waist.");
    if (h && get("thigh") > h * 0.65) idea("thigh", h * 0.62, "A slimmer leg, still in the usual range for these Hips.");
    if (h && get("knee") > h * 0.45) idea("knee", h * 0.42, "A slimmer leg, still in the usual range for these Hips.");
    if (h && get("cuff") > 33) idea("cuff", h > 115 ? 35 : 33, "A slim leg opening is 33 to 35.");
  }
  // Body numbers: a slimmer suit is the factory's Slim fit, not smaller
  // body numbers.
  if (mode === "body" && !checks.some((c) => c.level === "block" || c.mixup)) {
    const a = suit(), b = factoryFinished(now, "Slim", "Slim");
    if (a.chest && jFit !== "Slim" && !(b.stomach && b.waist && b.stomach - b.waist < 5)) {
      slim.push({ fit: "jacket_fit", label: "Jacket fit", from: jFit, to: "Slim", why: "Comes out " + b.chest + " at the chest instead of " + a.chest + (a.stomach ? ", and " + b.stomach + " at the stomach instead of " + a.stomach : "") + "." });
    }
    if (a.hips && pFit !== "Slim") {
      slim.push({ fit: "pants_fit", label: "Pants fit", from: pFit, to: "Slim", why: "Comes out " + b.hips + " at the hips instead of " + a.hips + (a.thigh ? ", and " + b.thigh + " at the thigh instead of " + a.thigh : "") + "." });
    }
  }
  return { status: start.status, fixes, checks, slim };
}
// ---------------------------------------------------------------------------
// HALF-WAY-AROUND NUMBERS (Daniel, 2026-11-17: "for measurements that should
// be doubled, if it's not doubled, automatically double it"). Someone who
// measures a garment laid flat types the side-to-side width, half the real
// number (cuff 17 instead of 34). For around-the-body fields only, a number
// BELOW the field's hard minimum whose double fits is doubled for them, with
// a note and Undo. Lengths (sleeve, outseam, jacket length, shoulder,
// crotch...) are never doubled. Every real customer number is inside the
// hard limits, so a slim customer's real thigh or cuff is never touched.
// ---------------------------------------------------------------------------
const MEASURE_AROUND_IDS = [
  "chest", "stomach", "hips", "waist", "thigh", "knee", "calf", "cuff", "wrist", "bicep",
  "body_neck", "body_chest", "body_stomach", "body_seat", "body_bicep", "body_waist", "body_thigh",
];
// How many of the other numbers are clearly in cm, and how many look like
// inches (a length that only fits times 2.54).
function measureUnitEvidence(skipId, get) {
  let cm = 0;
  let inch = 0;
  MEASUREMENTS.forEach((o) => {
    if (o.id === skipId || o.part === "body" || o.unit || o.min === undefined) return;
    const v = get(o.id);
    if (v === null || v === undefined) return;
    if (measureInRange(o, v)) cm++;
    else if (v < o.min && measureInRange(o, v * 2.54) && !(MEASURE_AROUND_IDS.indexOf(o.id) >= 0 && measureInRange(o, v * 2))) inch++;
  });
  return { cm, inch };
}
// The doubled number to use instead of val, or null to leave it alone.
function measureHalfGuess(m, val, get) {
  if (!m || MEASURE_AROUND_IDS.indexOf(m.id) < 0 || m.min === undefined) return null;
  if (!(val > 0) || val >= m.min) return null;
  const d = r1(val * 2);
  if (!measureInRange(m, d)) return null;
  if (m.typ && (d < m.typ[0] * 0.9 || d > m.typ[1] * 1.1)) return null;
  const dIssue = get ? measureIssue(m, d, get) : null;
  if (dIssue && dIssue.hard) return null;
  // Inches typed as cm can land in range too (cuff 17 = 43 cm). Then only
  // double when at least two other numbers are clearly in cm and none look
  // like inches.
  const inch = val * 2.54;
  const inchIssue = measureInRange(m, inch) ? (get ? measureIssue(m, inch, get) : null) : { hard: true };
  if (!inchIssue || !inchIssue.hard) {
    if (!get) return null;
    const ev = measureUnitEvidence(m.id, get);
    if (ev.inch > 0 || ev.cm < 2) return null;
  }
  return d;
}
// Doubles the box's number when it's clearly half way around, and shows
// "Looks like a flat measurement..." with Undo under it (in host).
// recheck() reruns the field's own red/amber check. Returns true if doubled.
function measureAutoDouble(input, m, get, host, recheck) {
  if (!input || !host) return false;
  const raw = String(input.value || "").trim();
  const val = parseFloat(raw);
  if (raw === "" || isNaN(val) || input.dataset.halfKeep === raw) return false;
  const d = measureHalfGuess(m, val, get);
  if (d === null) return false;
  const set = (v) => {
    input.value = v;
    if (input.hasAttribute("value")) input.setAttribute("value", v);
    input.dispatchEvent(new Event("input", { bubbles: true }));
    input.dispatchEvent(new Event("change", { bubbles: true }));
  };
  set(String(d));
  input.dataset.halfDoubled = String(d);
  let note = host.querySelector(".measure-half-note");
  if (!note) {
    note = document.createElement("p");
    note.className = "measure-half-note";
    note.setAttribute("role", "status");
    host.appendChild(note);
    input.addEventListener("input", (e) => {
      if (e.isTrusted) note.hidden = true;
    });
  }
  note.textContent = "Looks like a flat measurement (half way around), so we doubled " + raw + " to " + d + " " + (m.unit || "cm") + ". ";
  const undo = document.createElement("button");
  undo.type = "button";
  undo.className = "measure-half-undo";
  undo.textContent = "Undo";
  undo.addEventListener("mousedown", (e) => e.preventDefault());
  undo.addEventListener("click", () => {
    input.dataset.halfKeep = raw;
    delete input.dataset.halfDoubled;
    note.hidden = true;
    set(raw);
    if (recheck) recheck();
  });
  note.appendChild(undo);
  note.hidden = false;
  if (recheck) recheck();
  return true;
}
function measureCheckItemText(x) {
  return (x.labels.length ? x.labels.join(", ") + ": " : "") + x.text.replace(/ Please (double-)?check( both)?\.$/, "");
}
// Fingerprint of a suit's numbers, so "I confirmed these" stays ticked only
// while the numbers are unchanged.
function measureCheckSignature(values) {
  return MEASUREMENTS.map((m) => (values && values[m.id] != null ? values[m.id] : "")).join("|");
}

// ---------------------------------------------------------------------------
// BODY vs FITTED MIX-UP (Daniel, 2026-11-13, after Blake's suits came out
// not fitting: body measurements were typed in as fitted suit sizes). Looks
// at the numbers typed so far and says whether they look like the OTHER
// kind. Each tell adds points; 2 or more = probable mix-up.
// Grounded in the factory's size chart (a fitted jacket's Stomach is about
// 10 cm over the pants Waist; wrist/cuff openings 25-33 cm) and real orders
// (Stomach 8-14 over Waist, Shoulder 45-49, Knee 37.5-55). Body chest is
// estimated from height and weight (adult male averages: about 103 cm at
// BMI 27.7, 1.7 cm per BMI point); a fitted Chest sits 7-15 cm above it.
// Returns { suspect: "body" | "finished" | null, score, reasons: [] }.
// ---------------------------------------------------------------------------
function measureBodyChestGuess(get) {
  const h = get("height");
  const w = get("weight");
  if (!h || !w) return null;
  const bmi = (703 * w) / (h * h);
  return 103 + 1.7 * (bmi - 27.7);
}
function measureTypeMixup(get, mode) {
  mode = mode === "body" ? "body" : "finished";
  const reasons = [];
  const ids = [];
  let score = 0;
  // ids: the fields behind a reason, for "Fix just these".
  const tell = (pts, why, fields) => {
    score += pts;
    if (pts > 0 && why) {
      reasons.push(why);
      if (reasons.length <= 2) (fields || []).forEach((id) => { if (ids.indexOf(id) < 0) ids.push(id); });
    }
  };
  const guess = measureBodyChestGuess(get);
  if (mode === "finished") {
    const st = get("stomach"), wa = get("waist"), ch = get("chest");
    if (st && wa) {
      const d = st - wa;
      // Stomach under Waist by more than 3 is a typo, not a mix-up (the
      // range checks flag it). The size estimate can land close too, so
      // this alone never flags.
      if (d >= -3 && d < 7) tell(1, "Jacket Stomach is only " + r1(Math.max(d, 0)) + " cm over Pants Waist (fitted is usually 8 to 14 over)", ["stomach", "waist"]);
      else if (d >= 9) tell(-1);
    }
    if (ch && guess) {
      const d = ch - guess;
      if (d < 3) tell(2, "Chest " + ch + " is about body size for your height and weight", ["chest"]);
      else if (d < 5) tell(1, "Chest " + ch + " is close to body size for your height and weight", ["chest"]);
      else if (d > 10) tell(-1);
    }
    const wr = get("wrist");
    if (wr && wr < 22) tell(3, "Wrist " + wr + " is a body wrist (a sleeve opening is 25 to 32)", ["wrist"]);
    const cu = get("cuff");
    if (cu && cu < 28) tell(3, "Cuff " + cu + " is an ankle size (a leg opening is 30 to 46)", ["cuff"]);
    const sh = get("shoulder");
    if (sh && sh < 43 && ch && ch >= 100) tell(1, "Shoulder " + sh + " is narrow for a jacket (usually 45 to 49)", ["shoulder"]);
    const kn = get("knee"), hp = get("hips");
    if (kn && kn < 37 && hp && hp >= 100) tell(1, "Knee " + kn + " is closer to a body size (pants knee is usually 38 or more)", ["knee"]);
    const bi = get("bicep");
    if (bi && bi < 33 && ch && ch >= 95) tell(1, "Bicep " + bi + " is closer to a body size (a sleeve is usually 35 or more)", ["bicep"]);
  } else {
    const st = get("body_stomach"), wa = get("body_waist"), ch = get("body_chest");
    if (st && wa) {
      const d = st - wa;
      if (d >= 8) tell(2, "Stomach is " + r1(d) + " cm over Waist, like a fitted jacket over pants (on the body they're close)", ["body_stomach", "body_waist"]);
      else if (d >= 6) tell(1, "Stomach is " + r1(d) + " cm over Waist (on the body they're usually close)", ["body_stomach", "body_waist"]);
      else if (d <= 3) tell(-1);
    }
    if (ch && guess) {
      const d = ch - guess;
      if (d > 11) tell(2, "Chest " + ch + " is roomy for your height and weight, like a fitted jacket", ["body_chest"]);
      else if (d > 8) tell(1, "Chest " + ch + " is large for your height and weight", ["body_chest"]);
      else if (d < 4) tell(-1);
    }
    const bi = get("body_bicep");
    if (bi && ch && bi > ch * 0.36) tell(1, "Bicep " + bi + " is roomy next to Chest, like a sleeve", ["body_bicep"]);
    const sh = get("body_shoulder");
    if (sh && sh > 50) tell(1, "Shoulder " + sh + " is wide for body width", ["body_shoulder"]);
  }
  const suspect = score >= 2 ? (mode === "finished" ? "body" : "finished") : null;
  return { suspect, score, reasons: reasons.slice(0, 2), ids };
}
// Same numbers moved to the other kind's fields when the customer says
// "these are actually body (or fitted) measurements".
const MEASURE_TYPE_MAP = {
  shoulder: "body_shoulder", sleeve_length: "body_sleeve", chest: "body_chest", stomach: "body_stomach",
  back_jacket: "body_back_length", bicep: "body_bicep", hips: "body_seat", waist: "body_waist",
  leg_length: "body_outseam", crotch: "body_u_rise", thigh: "body_thigh",
};
function measureTypeConvert(values, toMode) {
  const out = {};
  Object.keys(MEASURE_TYPE_MAP).forEach((fin) => {
    const body = MEASURE_TYPE_MAP[fin];
    const from = toMode === "body" ? fin : body;
    const to = toMode === "body" ? body : fin;
    if (values[from] != null && values[from] !== "") out[to] = values[from];
  });
  return out;
}

// The type the customer confirmed for the numbers typed so far: { mode,
// score }. Asked again only if the numbers then look even more like the
// other kind. Reset with the form.
let measureTypeOk = null;
let profileMeasureTypeOk = null;
function measureTypeAskNeeded(get, mode, ok) {
  const r = measureTypeMixup(get, mode);
  if (!r.suspect) return null;
  if (ok && ok.mode === mode && r.score <= ok.score) return null;
  return r;
}
// "Body or fitted?" two-choice sheet. No way to skip it: the customer has
// to say which the numbers are. onPick("body" | "finished").
function askMeasureType(r, mode, onPick) {
  const old = document.getElementById("measTypeAsk");
  if (old) old.remove();
  const looks = r.suspect === "body" ? "body measurements" : "fitted suit sizes";
  const typed = mode === "body" ? "body measurements" : "fitted suit sizes";
  const box = document.createElement("div");
  box.id = "measTypeAsk";
  box.className = "meas-type-ask";
  box.setAttribute("role", "dialog");
  box.setAttribute("aria-modal", "true");
  box.setAttribute("aria-labelledby", "measTypeAskQ");
  const card = document.createElement("div");
  card.className = "meas-type-card";
  const q = document.createElement("h3");
  q.id = "measTypeAskQ";
  q.textContent = "Body or fitted measurements?";
  const p = document.createElement("p");
  p.className = "meas-type-lead";
  p.textContent = "These look like " + looks + ", but they were entered as " + typed + ". Which are they?";
  card.append(q, p);
  if (r.reasons.length) {
    const ul = document.createElement("ul");
    ul.className = "meas-type-why";
    r.reasons.forEach((t) => {
      const li = document.createElement("li");
      li.textContent = t + ".";
      ul.appendChild(li);
    });
    card.appendChild(ul);
  }
  const opts = [
    ["body", "Body measurements", "Taken around my body. Our tailors add the room."],
    ["finished", "Fitted suit sizes", "How the suit should fit, measured on a suit."],
  ];
  if (r.suspect === "finished") opts.reverse();
  opts.forEach(([key, title, sub]) => {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "meas-type-opt" + (key === r.suspect ? " likely" : "");
    const bt = document.createElement("b");
    bt.textContent = title;
    const sp = document.createElement("span");
    sp.textContent = sub;
    b.append(bt, sp);
    b.addEventListener("click", () => {
      box.remove();
      onPick(key);
    });
    card.appendChild(b);
  });
  box.appendChild(card);
  document.body.appendChild(box);
  const first = card.querySelector("button");
  if (first) setTimeout(() => { try { first.focus({ preventScroll: true }); } catch (e) {} }, 50);
}

// ---------------------------------------------------------------------------
// FIX JUST THESE (Daniel, 2026-11-18: "when correcting measurements before
// submitting have an option to fix just those mistakes"). When the
// whole-suit check flags numbers, this sheet shows only the flagged fields,
// so they're changed in place instead of going back through every
// measurement. The list of problems updates as they type.
// opts: { values, type, mode, title, lead, saveLabel, acceptLabel (null =
// no "They're right" button), cancelLabel, onSave(changed, merged) ->
// Promise<string|null> (an error message, or null when saved), onAccept(),
// onCancel() }. Returns the sheet element.
// ---------------------------------------------------------------------------
function measureFixFieldIds(r) {
  const ids = [];
  r.items.forEach((x) => (x.ids || []).forEach((id) => {
    if (ids.indexOf(id) < 0 && MEASUREMENTS.some((m) => m.id === id)) ids.push(id);
  }));
  return MEASUREMENTS.filter((m) => ids.indexOf(m.id) >= 0).map((m) => m.id);
}
function openMeasureFixSheet(opts) {
  const old = document.getElementById("measFixSheet");
  if (old) old.remove();
  const base = Object.assign({}, opts.values || {});
  const mode = opts.mode === "body" ? "body" : "finished";
  let shown = measureFixFieldIds(checkSuitMeasurements(base, opts.type, mode));
  const box = document.createElement("div");
  box.id = "measFixSheet";
  box.className = "meas-type-ask meas-fix";
  box.setAttribute("role", "dialog");
  box.setAttribute("aria-modal", "true");
  box.setAttribute("aria-labelledby", "measFixQ");
  const card = document.createElement("div");
  card.className = "meas-type-card meas-fix-card";
  const h = document.createElement("h3");
  h.id = "measFixQ";
  h.textContent = opts.title || "Fix just these";
  const lead = document.createElement("p");
  lead.className = "meas-type-lead meas-fix-lead";
  lead.textContent = opts.lead || "Only the numbers that look off are here. The rest stay as they are.";
  const probs = document.createElement("ul");
  probs.className = "meas-type-why meas-fix-probs";
  const list = document.createElement("div");
  list.className = "meas-fix-list";
  const msg = document.createElement("p");
  msg.className = "meas-fix-msg";
  msg.hidden = true;
  const actions = document.createElement("div");
  actions.className = "meas-fix-actions";
  const saveBtn = document.createElement("button");
  saveBtn.type = "button";
  saveBtn.className = "meas-fix-save";
  saveBtn.textContent = opts.saveLabel || "Save";
  const acceptBtn = document.createElement("button");
  acceptBtn.type = "button";
  acceptBtn.className = "meas-fix-accept";
  acceptBtn.textContent = opts.acceptLabel || "They’re right";
  const cancelBtn = document.createElement("button");
  cancelBtn.type = "button";
  cancelBtn.className = "meas-fix-cancel";
  cancelBtn.textContent = opts.cancelLabel || "Cancel";
  actions.append(saveBtn);
  if (opts.acceptLabel !== null) actions.append(acceptBtn);
  actions.append(cancelBtn);
  card.append(h, lead, probs, list, msg, actions);
  box.appendChild(card);

  const inputs = {};
  const merged = () => {
    const v = Object.assign({}, base);
    Object.keys(inputs).forEach((id) => {
      const n = parseFloat(inputs[id].value);
      if (inputs[id].value.trim() === "" || isNaN(n) || n <= 0) delete v[id];
      else v[id] = n;
    });
    return v;
  };
  const getNow = () => measureValuesGetter(merged());
  const addField = (id) => {
    const m = MEASUREMENTS.find((x) => x.id === id);
    if (!m || inputs[id]) return;
    const row = document.createElement("div");
    row.className = "meas-fix-row";
    const lab = document.createElement("label");
    lab.className = "meas-fix-label";
    lab.htmlFor = "mfix_" + id;
    lab.textContent = measurePartLabel(m);
    const field = document.createElement("span");
    field.className = "meas-fix-field";
    const inp = document.createElement("input");
    inp.type = "text";
    inp.inputMode = "decimal";
    inp.id = "mfix_" + id;
    inp.className = "meas-fix-input";
    inp.autocomplete = "off";
    inp.value = base[id] !== undefined && base[id] !== null && base[id] !== "" ? String(base[id]) : "";
    const cap = document.createElement("span");
    cap.className = "measure-cap";
    cap.textContent = measureCapText(m, m.unit);
    field.append(inp, document.createTextNode(" " + (m.unit || "cm")), cap);
    const warn = document.createElement("p");
    warn.className = "meas-fix-warn";
    warn.hidden = true;
    row.append(lab, field, warn);
    list.appendChild(row);
    inputs[id] = inp;
    inp.fixCheck = (stillFlagged) => {
      const raw = inp.value.trim();
      const v = parseFloat(raw);
      const issue = raw === "" || isNaN(v) ? { hard: true, text: "Please enter a number." } : measureIssue(m, v, getNow());
      warn.hidden = !issue;
      if (issue) warn.textContent = issue.text;
      warn.classList.toggle("is-hard", !!issue && issue.hard);
      row.classList.toggle("is-hard", !!issue && issue.hard);
      row.classList.toggle("is-ok", !issue && !stillFlagged);
      return !issue || !issue.hard;
    };
    inp.addEventListener("input", () => {
      const v = inp.value.replace(",", ".").replace(/[^0-9.]/g, "");
      if (v !== inp.value) inp.value = v;
      refresh();
    });
    inp.addEventListener("blur", () => {
      if (MEASURE_AROUND_IDS.indexOf(id) >= 0) measureAutoDouble(inp, m, getNow(), row, refresh);
    });
  };
  function refresh() {
    const r = checkSuitMeasurements(merged(), opts.type, mode);
    // A new problem in a field that isn't here yet gets its box too.
    measureFixFieldIds(r).forEach((id) => { if (shown.indexOf(id) < 0) { shown.push(id); addField(id); } });
    probs.innerHTML = "";
    r.items.forEach((x) => {
      const li = document.createElement("li");
      li.className = x.level === "block" ? "is-hard" : "";
      li.textContent = measureCheckItemText(x);
      probs.appendChild(li);
    });
    if (!r.items.length) {
      const li = document.createElement("li");
      li.className = "is-ok";
      li.textContent = "✓ Looks right now.";
      probs.appendChild(li);
    }
    let allOk = true;
    const still = measureFixFieldIds(r);
    Object.keys(inputs).forEach((id) => { if (!inputs[id].fixCheck(still.indexOf(id) >= 0)) allOk = false; });
    acceptBtn.hidden = r.status === "block";
    msg.hidden = true;
    return { r, allOk };
  }
  shown.forEach(addField);
  if (!shown.length) {
    list.hidden = true;
    lead.textContent = opts.leadNoFields || "Nothing to type here. Check these with the customer.";
  }
  const close = () => box.remove();
  const changedValues = () => {
    const now = merged();
    const changed = {};
    Object.keys(inputs).forEach((id) => {
      if (now[id] !== undefined && String(now[id]) !== String(base[id])) changed[id] = now[id];
    });
    return changed;
  };
  saveBtn.addEventListener("click", async () => {
    const { allOk } = refresh();
    if (!allOk) {
      msg.textContent = "Fix the numbers in red first.";
      msg.hidden = false;
      return;
    }
    const changed = changedValues();
    saveBtn.disabled = true;
    const label = saveBtn.textContent;
    saveBtn.textContent = "Saving...";
    let err = null;
    try {
      err = await opts.onSave(changed, merged());
    } catch (e) {
      err = e.message || String(e);
    }
    saveBtn.disabled = false;
    saveBtn.textContent = label;
    if (err) {
      msg.textContent = err;
      msg.hidden = false;
      return;
    }
    close();
  });
  acceptBtn.addEventListener("click", () => {
    close();
    if (opts.onAccept) opts.onAccept();
  });
  cancelBtn.addEventListener("click", () => {
    close();
    if (opts.onCancel) opts.onCancel();
  });
  document.body.appendChild(box);
  refresh();
  const first = list.querySelector(".is-hard input") || list.querySelector("input");
  if (first) setTimeout(() => { try { first.focus({ preventScroll: true }); } catch (e) {} }, 50);
  return box;
}

function measureTypText(m) {
  if (m.id === "height") {
    const ftIn = (n) => Math.floor(n / 12) + "'" + (n % 12) + '"';
    return ftIn(m.typ[0]) + " to " + ftIn(m.typ[1]);
  }
  return m.typ[0] + " to " + m.typ[1] + " " + (m.unit || "cm");
}
// Shows the field's problem under it: red "Must be 72 to 170 cm." or a
// cross-field clash (blocks), amber "Looks unusual ... double-check"
// (doesn't block). Rechecks every field in the same form on each change, so
// fixing Thigh clears the Knee message too.
function bindMeasureRange(field, prefix, m) {
  if (m.min === undefined && m.max === undefined) return;
  const el = field.querySelector("#" + prefix + m.id);
  const msg = document.createElement("p");
  msg.className = "measure-field-error";
  msg.hidden = true;
  field.appendChild(msg);
  const check = (strict) => {
    const raw = el.value;
    const val = parseFloat(raw);
    let issue = raw === "" || isNaN(val) ? null : measureIssue(m, val, measureFieldGetter(prefix));
    if (issue && !issue.hard && prefix === "cm_" && mcIsDismissed(m.id, val)) issue = null;
    // While typing, don't flash a message for a half-typed number; only
    // clear one that's already showing (or update it).
    if (issue && !strict && msg.hidden) return;
    msg.hidden = !issue;
    if (issue) msg.textContent = issue.text;
    msg.classList.toggle("measure-field-warn", !!issue && !issue.hard);
    field.classList.toggle("measure-field-invalid", !!issue && issue.hard);
    field.classList.toggle("measure-field-unusual", !!issue && !issue.hard);
  };
  el.measureCheck = check;
  const recheckOthers = () => {
    MEASUREMENTS.forEach((o) => {
      if (o.id === m.id) return;
      const other = document.getElementById(prefix + o.id);
      if (other && other.measureCheck && other.value !== "") other.measureCheck(true);
    });
  };
  // A half-way-around number is doubled when the customer leaves the box
  // (never while typing, and not for the copies At the tailor sends in).
  const autoDouble = () => measureAutoDouble(el, m, measureFieldGetter(prefix), field, () => { check(true); recheckOthers(); });
  field.addEventListener("input", () => check(false));
  field.addEventListener("change", (e) => { if (e.isTrusted && e.target === el) autoDouble(); check(true); recheckOthers(); });
  field.addEventListener("focusout", (e) => { if (e.target === el) autoDouble(); check(true); recheckOthers(); });
}
// Set true only once an order has actually been saved -- used solely to mark
// the "Order" step in the progress bar as done; see updateProcessBar().
let orderSubmitted = false;

// Soft, custom-eased smooth scrolling -- the browser's native
// `behavior:"smooth"` varies a lot across browsers and OSes, and on several
// mobile browsers it reads as a quick, hard snap rather than a gentle glide.
// Animating the scroll position ourselves with an ease-in-out curve gives
// the same soft motion everywhere, for both the vertical page scroll and the
// horizontal category-tab strip.
const prefersReducedMotion = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;

function easeInOutCubic(t) {
  return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
}

function scrollDuration(distance) {
  // Short hops stay quick, long ones take a little longer, both capped so
  // nothing ever feels sluggish.
  return Math.min(900, Math.max(380, Math.abs(distance) * 0.6));
}

function animateScrollValue(getPos, setPos, targetPos, onComplete) {
  const startPos = getPos();
  const delta = targetPos - startPos;
  if (Math.abs(delta) < 1) {
    if (onComplete) onComplete();
    return;
  }
  if (prefersReducedMotion) {
    setPos(targetPos);
    if (onComplete) onComplete();
    return;
  }
  const duration = scrollDuration(delta);
  const startTime = performance.now();
  function step(now) {
    const t = Math.min((now - startTime) / duration, 1);
    setPos(startPos + delta * easeInOutCubic(t));
    if (t < 1) {
      requestAnimationFrame(step);
    } else if (onComplete) {
      onComplete();
    }
  }
  requestAnimationFrame(step);
}

function smoothScrollWindowTo(targetY, onComplete) {
  animateScrollValue(() => window.scrollY, (y) => window.scrollTo(0, y), Math.max(targetY, 0), onComplete);
}

// A fast flick through a long list (e.g. picking a shade near the bottom of
// a 50+ option color family right after scrolling to it) can still be
// decelerating under the phone's own native inertial/momentum scrolling at
// the moment the tap registers. Starting our own scrollTo-driven animation
// while that's still happening doesn't fail loudly -- it races it: the
// browser keeps overwriting window.scrollY with the momentum's own values
// every frame, silently overriding whatever position our animation just
// set, right up until momentum finally decays. Our animation still runs to
// completion on its own internal clock regardless (it isn't watching the
// real scroll position, just counting elapsed time against the distance it
// was told to cover) and still fires onComplete/swaps the tab content on
// schedule -- so the net effect is exactly "nothing visibly moved, but the
// category changed anyway". Waiting here until scrollY has actually held
// still for a few consecutive frames (bailing out after a short cap so a
// genuinely idle page -- nothing to wait for -- doesn't stall) means the
// scroll animation that follows starts from a real, settled position
// instead of racing a target the phone is still moving on its own.
function afterScrollSettles(cb) {
  let lastY = window.scrollY;
  let stableFrames = 0;
  const REQUIRED_STABLE_FRAMES = 3;
  const MAX_WAIT_MS = 500;
  const startTime = performance.now();
  function check() {
    const y = window.scrollY;
    if (Math.abs(y - lastY) < 0.5) {
      stableFrames++;
    } else {
      stableFrames = 0;
      lastY = y;
    }
    if (stableFrames >= REQUIRED_STABLE_FRAMES || performance.now() - startTime > MAX_WAIT_MS) {
      cb();
      return;
    }
    requestAnimationFrame(check);
  }
  requestAnimationFrame(check);
}

// afterScrollSettles (above) waits out native momentum, but "wait up to
// 500ms" is a guess, not a guarantee -- a fast enough flick through a
// genuinely long list (Navy's 59 shades, Charcoal's 78) can keep drifting
// well past that cap on a real phone (our own testing only ever simulated
// a mild, short-lived momentum, which is why this slipped through). When
// that happens, afterScrollSettles gives up and proceeds anyway against a
// scroll position that's still actively changing on its own, and our
// subsequent scrollTo-driven animation races that ongoing native momentum
// frame by frame -- the browser keeps silently overwriting window.scrollY
// with the momentum's own values, so the animation still completes and
// swaps content right on schedule, but the screen can visibly end up
// wherever the momentum happened to drift to. Once the post-swap content
// is shorter (e.g. a 2-shade "Purple" grid instead of the 59-shade list
// that was just scrolled through), that stray position can clamp all the
// way down to the very bottom of the now-shorter page -- which, on
// mobile, is where the "Your Suit" summary lives (see .summary's
// position:static override in the mobile media query in style.css).
//
// Rather than hoping the wait was long enough, this stops native momentum
// outright: toggling overflow:hidden on the scrolling root is a
// well-established way to hard-cancel a browser's in-progress inertial
// scroll (the technique behind most "scroll lock" libraries) -- it drops
// whatever velocity the browser was carrying, and that velocity does not
// resume once overflow is restored. Call this instead of/in addition to
// afterScrollSettles immediately before reading scroll position or
// starting our own animation, so there is nothing left to race.
function killScrollMomentum() {
  const htmlEl = document.documentElement;
  const bodyEl = document.body;
  const prevHtmlOverflow = htmlEl.style.overflow;
  const prevBodyOverflow = bodyEl.style.overflow;
  htmlEl.style.overflow = "hidden";
  bodyEl.style.overflow = "hidden";
  // Force layout so the browser actually applies the overflow change (and
  // drops the momentum) before it's undone -- without reading a layout
  // property here, the two style writes could get coalesced into a single
  // no-op paint and never actually take effect.
  void htmlEl.offsetHeight;
  htmlEl.style.overflow = prevHtmlOverflow;
  bodyEl.style.overflow = prevBodyOverflow;
}

// The nav AND the process (step progress) bar are both sticky (see
// style.css) and together permanently occupy this many px at the top of the
// viewport. Any scroll target computed as "land at the top of the viewport"
// needs this subtracted first, or the target lands right underneath them
// instead of actually clearing them. The +12 is just a little breathing
// room so a heading's own edge doesn't sit flush against the process bar's
// bottom border.
function getNavClearance() {
  const navEl = document.querySelector("nav");
  const processEl = document.querySelector(".process");
  const navHeight = navEl ? navEl.getBoundingClientRect().height + (parseFloat(getComputedStyle(navEl).top) || 0) : 0;
  const processHeight = processEl ? processEl.getBoundingClientRect().height : 0;
  return navHeight + processHeight + 12;
}

// Keeps --nav-height in sync with the real nav bar's rendered height, since
// it varies by breakpoint and content (e.g. Start Over vs Start Designing)
// and a fixed CSS value would drift out of sync. This is what lets the
// process bar's `top: var(--nav-height)` (see style.css) sit flush against
// the bottom of the nav instead of overlapping it or leaving a gap.
//
// Also sets --tabs-sticky-top (nav height + process height, no extra
// breathing room -- unlike getNavClearance() above, this one wants the
// category tab strip flush against the process bar's bottom edge, not
// offset from it) so the mobile category tabs (.tabs on the Jacket/Pants
// steps -- see style.css) can stick right underneath both bars instead of
// scrolling away with the options list. Both bars vary by breakpoint and
// content, so this is computed rather than hardcoded, same reasoning as
// --nav-height itself.
function syncStickyOffsets() {
  const navEl = document.querySelector("nav");
  if (!navEl) return;
  // The nav may stick a little below the top of the screen (see .is-framed in
  // style.css), so everything that sticks under it offsets by that too.
  const navStickyTop = parseFloat(getComputedStyle(navEl).top) || 0;
  const navHeight = navEl.getBoundingClientRect().height + navStickyTop;
  document.documentElement.style.setProperty("--nav-height", navHeight + "px");
  const processEl = document.querySelector(".process");
  const processHeight = processEl ? processEl.getBoundingClientRect().height : 0;
  document.documentElement.style.setProperty("--tabs-sticky-top", (navHeight + processHeight) + "px");
}
syncStickyOffsets();
window.addEventListener("resize", syncStickyOffsets);
window.addEventListener("load", syncStickyOffsets);
if (window.ResizeObserver) { const _nav = document.querySelector("nav"); if (_nav) new ResizeObserver(syncStickyOffsets).observe(_nav); }

// The step-by-step Back/Next bar and Review sheet sit at the bottom of the
// screen; the temporary QA nav bar is fixed there too, so tell the CSS how
// tall it currently is (0 when hidden or removed) and keep clear of it.
function syncQaOffset() {
  const qa = document.getElementById("qaNavBar");
  const h = qa && !qa.hidden && getComputedStyle(qa).display !== "none" ? qa.getBoundingClientRect().height : 0;
  document.documentElement.style.setProperty("--qa-nav-height", h + "px");
}
syncQaOffset();
window.addEventListener("resize", syncQaOffset);
window.addEventListener("load", syncQaOffset);
(function () {
  const qa = document.getElementById("qaNavBar");
  if (qa && window.MutationObserver) new MutationObserver(syncQaOffset).observe(qa, { attributes: true, attributeFilter: ["hidden", "class", "style"] });
})();

function smoothScrollContainerToX(container, targetX) {
  animateScrollValue(() => container.scrollLeft, (x) => { container.scrollLeft = x; }, Math.max(targetX, 0));
}

// On phones the hero + progress bar can be a full screen tall, so jumping to
// the very top of the page after every Continue/Back click buried whatever
// step you'd just moved to. Desktop has room to spare, so it keeps the
// original "back to top" behavior unchanged.
// Each step has a header/description block before the part where the
// customer actually starts picking things -- when jumping to a step, skip
// straight past that header so they land right where they can start
// selecting, instead of at the top of the page or the top of the section.
const STEP_FOCUS_SELECTOR = {
  designer: "#designerModeBar",
  pantsSection: "#pantsGrid",
  previewSection: ".designer-head",
  // On a phone, land with the "Your measurements" heading right under the
  // sticky step bar, skipping the big page title and progress strip above it
  // (Daniel's reference screenshot, 2026-10-22).
  measurementsSection: ".meas-intro",
  personalInfoSection: ".customer-name-field",
  // suitTypeSection now centers its content inside a taller box (see
  // style.css), so landing on the section's own top edge stops short,
  // right at the start of that centering whitespace, instead of at the
  // actual heading/cards -- targeting the heading here skips past it, the
  // same trick the other steps above use to land on their real content.
  suitTypeSection: ".designer-head",
};

function scrollToStepTop(el, onComplete) {
  // Every caller (goToStep, startDesigning, executeStartOver, goToStepById)
  // already marks `el` "active" in the DOM before calling this, but doesn't
  // sync the process bar's own visibility (show/hide -- see updateProcessBar)
  // until afterward, via saveDraft(). That left a window where this
  // function's own measurements below, and ensureScrollRoom's page-height
  // check, ran against the OLD process-bar state -- e.g. still visible (and
  // occupying ~74px of real layout space) a moment before it's hidden for
  // suitTypeSection, which both threw off getNavClearance() and undercut the
  // scroll-room buffer just after it was set, clamping the scroll short.
  // Doing it here first means every measurement below reflects the page's
  // actual final layout for the step being navigated to.
  updateProcessBar();
  // Measurements is the exception: on a phone, skipping the page title and
  // progress strip down to the "Your measurements" heading matters because
  // that header eats real screen space. On desktop there's room for the heading, the
  // intro line, the estimator AND the full measurement grid to all land in
  // view together, so there's nothing to skip past -- land at the actual
  // top of the section instead.
  const useFocusSelector = el.id !== "measurementsSection" || window.innerWidth <= MOBILE_BREAKPOINT;
  const selector = useFocusSelector ? STEP_FOCUS_SELECTOR[el.id] : null;
  let target = el;
  if (selector) {
    target = (typeof selector === "function" ? selector() : el.querySelector(selector)) || el;
  }
  const targetY = window.scrollY + target.getBoundingClientRect().top - getNavClearance();
  ensureScrollRoom(targetY);
  smoothScrollWindowTo(targetY, onComplete);
}

// A short step -- namely suitTypeSection, which now centers its content in
// a viewport-sized box (see style.css) -- can leave too little real page
// height below it for the browser to actually reach a scroll target near
// its own bottom: window.scrollTo silently clamps to whatever the page's
// true max scroll is, so the animation above stops short and the target
// content never quite reaches the nav, no matter what target Y was asked
// for. #scrollSlack (an empty div right after the footer, see index.html)
// is grown just enough, right before scrolling, to guarantee the target is
// actually reachable -- and left there afterward rather than shrunk back,
// since removing it once scrolled that far would yank the scroll position
// back up the instant the page's height changed under it.
function ensureScrollRoom(targetY) {
  const slack = document.getElementById("scrollSlack");
  if (!slack) return;
  slack.style.height = "0px";
  const shortfall = targetY + window.innerHeight - document.documentElement.scrollHeight;
  slack.style.height = (shortfall > 0 ? shortfall : 0) + "px";
}

// Soft fade between pages/questions instead of an instant cut (Daniel,
// 2026-10-27). Runs once any scroll back up has landed: the old content
// fades out (.is-fading, see style.css), `doSwap` changes it, then the
// class comes off so the new content fades back in. A step that becomes
// active also fades in on its own via .step.active's animation.
const FADE_OUT_MS = 150;
function fadeSwapContent(el, doSwap) {
  if (prefersReducedMotion) { doSwap(); return; }
  el.classList.add("is-fading");
  window.setTimeout(() => {
    doSwap();
    // Next frame, so the new content is laid out at opacity 0 before it
    // transitions back up to 1.
    requestAnimationFrame(() => el.classList.remove("is-fading"));
  }, FADE_OUT_MS);
}

// Swapping which step is "active" hides the outgoing section immediately
// (display:none) and shows the incoming one -- if the customer is scrolled
// down into a tall section (say, deep in the jacket options) when that
// happens, the page's scrollable height shrinks the instant the old content
// disappears, and the browser is forced to snap the scroll position up right
// then, with no animation possible. That instant, un-animated snap is what
// read as a harsh jump even though the scroll that followed it was smoothly
// eased. Scrolling up to the top of the section being left FIRST, while it's
// still fully visible, means there's nothing left above the fold to yank the
// scroll position around when it's hidden a moment later.
function goToStep(hideEl, showEl) {
  const swap = () => fadeSwapContent(hideEl, () => {
    hideEl.classList.remove("active");
    showEl.classList.add("active");
    if (showEl === measurementsSection && typeof renderMeasureChrome === "function") renderMeasureChrome();
    if (showEl === previewSection) setTimeout(updateDesignPreviewPanel, 0);
    if (showEl === personalInfoSection && typeof renderPersonalChrome === "function") renderPersonalChrome();
    scrollToStepTop(showEl);
    saveDraft();
  });
  const hideTop = window.scrollY + hideEl.getBoundingClientRect().top - getNavClearance();
  if (window.scrollY > hideTop + 2) {
    smoothScrollWindowTo(hideTop, swap);
  } else {
    swap();
  }
}

// "How It Works" overlay -- reachable from the nav link and the hero button.
// A small accessible modal: focus moves to the close button on open and back
// to whatever was clicked to open it once closed, Escape closes it, and
// clicking the dark backdrop (outside the panel) closes it too.
(function () {
  const overlay = document.getElementById("howItWorksOverlay");
  if (!overlay) return;
  const closeBtn = document.getElementById("howItWorksClose");
  const navBtn = document.getElementById("howItWorksNavBtn");
  const heroBtn = document.getElementById("howItWorksHeroBtn");
  const startBtn = document.getElementById("howItWorksStartBtn");
  let lastFocused = null;

  function onKeydown(e) {
    if (e.key === "Escape") close();
  }

  function open(triggerEl) {
    lastFocused = triggerEl || document.activeElement;
    overlay.classList.add("open");
    closeBtn.focus();
    document.addEventListener("keydown", onKeydown);
  }

  function close() {
    overlay.classList.remove("open");
    document.removeEventListener("keydown", onKeydown);
    if (lastFocused && typeof lastFocused.focus === "function") lastFocused.focus();
  }

  if (navBtn) navBtn.addEventListener("click", (e) => open(e.currentTarget));
  if (heroBtn) heroBtn.addEventListener("click", (e) => open(e.currentTarget));
  closeBtn.addEventListener("click", close);
  overlay.addEventListener("click", (e) => {
    if (e.target === overlay) close();
  });
  if (startBtn) {
    startBtn.addEventListener("click", () => {
      close();
      startDesigning();
    });
  }
})();

// ============================================================
// CUSTOMER ACCOUNTS -- optional. Guest checkout keeps working exactly as it
// always has; signing in (a one-time link emailed to you, no password) adds
// two conveniences on top: measurements saved to a profile so they don't
// need retyping on a future visit, and a "Past Orders" list. Needs
// add_customer_profiles_migration.sql run once in Supabase before any of
// this actually works -- everything below fails silently (console-only,
// never a broken page) until then, same as the rest of the site's optional
// integrations when their setup step hasn't been done yet.
// ============================================================

// Mirrors the check inside getSupabase() (see supabaseClient.js) without
// throwing -- this whole feature needs to quietly no-op on page load if
// Supabase isn't configured yet, not take down every other script below it.
function isSupabaseConfigured() {
  return (
    typeof SUPABASE_URL !== "undefined" &&
    typeof SUPABASE_ANON_KEY !== "undefined" &&
    !!SUPABASE_URL &&
    !!SUPABASE_ANON_KEY &&
    !SUPABASE_URL.includes("PASTE_YOUR") &&
    !SUPABASE_ANON_KEY.includes("PASTE_YOUR")
  );
}

// The signed-in customer (a Supabase auth "user" object) and their saved
// profile row ({ id, email, measurements }), or null/null when signed out.
// Kept as plain module state, same pattern as currentSuitType/cartItems.
let currentUser = null;
let currentProfile = null;
// The shop admin (see supabase/sql/6_admin_account.sql) gets a "Place order
// without payment" button. This only decides what's shown: the database
// itself refuses a no-payment order from anyone who isn't an admin.
let currentIsAdmin = false;
// The new-order email's "Open in admin" button links to /?admin=orders:
// open My Account at All Orders once the admin is signed in (the sign-in
// form first if they aren't).
let openAdminOrdersPending = new URLSearchParams(window.location.search).get("admin") === "orders";
if (openAdminOrdersPending) window.history.replaceState(null, "", window.location.pathname + window.location.hash);
// The suit-picture emails link to /?open=cart ("View my cart") and
// /?open=orders ("View my order"): open the cart, or My Account at Past
// Orders, once the customer is signed in (the sign-in form first if not).
let openFromEmailPending = (function () {
  const params = new URLSearchParams(window.location.search);
  const v = params.get("open");
  if (v !== "cart" && v !== "orders") return null;
  params.delete("open");
  const q = params.toString();
  window.history.replaceState(null, "", window.location.pathname + (q ? "?" + q : "") + window.location.hash);
  return v;
})();
let openFromEmailAskedSignIn = false;
// Set by the QA nav bar code near the end of this file.
let setQaNavAllowed = null;
let setQaMyCostAllowed = null;

// The order the admin is editing ("Edit order" under All Orders), or null.
// Kept in this tab's storage so a reload stays in edit mode. See
// startAdminOrderEdit() below.
const ADMIN_EDIT_KEY = "scottSuitsAdminEdit";
let adminEditState = readAdminEditState();
function readAdminEditState() {
  try {
    return JSON.parse(sessionStorage.getItem(ADMIN_EDIT_KEY) || "null");
  } catch (e) {
    return null;
  }
}
// The client the admin is designing a suit for (My Account > Design a Suit
// for a Client), or null: { id, email, name, measurements, savedDraft,
// savedPhotos }. Kept in this tab so a reload stays in that mode. See
// startClientDesign() below.
const ADMIN_CLIENT_KEY = "scottSuitsAdminForClient";
let adminClientDesign = (function () {
  try {
    return JSON.parse(sessionStorage.getItem(ADMIN_CLIENT_KEY) || "null");
  } catch (e) {
    return null;
  }
})();
// The suit the admin is remaking (All Orders > a suit > "Remake suit"), or
// null: { orderId, suitNumber, factoryNo, name, client: { id, email, name,
// measurements } | null, savedDraft, savedPhotos }. See startAdminRemake().
const ADMIN_REMAKE_KEY = "scottSuitsAdminRemake";
let adminRemakeState = (function () {
  try {
    return JSON.parse(sessionStorage.getItem(ADMIN_REMAKE_KEY) || "null");
  } catch (e) {
    return null;
  }
})();
// The admin is working on someone else's suit (editing an order, remaking
// one, or designing for a client): nothing touches the admin's own cart,
// wishlist or saved measurements.
function adminActingForOther() {
  return !!(adminEditState || adminClientDesign || adminRemakeState);
}

// Admin status is asked from the database (is_admin) every time the sign-in
// changes -- including the silent hourly token refresh and the refresh a
// phone does when it wakes up. That check can fail for a moment (no network
// yet, an expired token mid-refresh), and it used to turn the admin back
// into a customer until the next reload: the step progress bar locked
// again, the QA nav bar vanished, etc. (Daniel, 2026-11-08: "it doesn't let
// me skip to different pages... it fixes only temporary").
// Now a failed check never downgrades the same signed-in account -- only a
// clear "no" from the database, signing out, or a different account does --
// and it retries by itself. The last answer is also remembered per account
// so the admin tools are there right away on load. This is display only:
// the database still refuses admin actions from non-admins.
const ADMIN_CACHE_KEY = "scottSuitsAdminUserId";
let adminCheckRetry = 0;
let adminCheckRetryTimer = null;
function readCachedAdminId() {
  try { return localStorage.getItem(ADMIN_CACHE_KEY) || ""; } catch (e) { return ""; }
}
function writeCachedAdminId(id) {
  try {
    if (id) localStorage.setItem(ADMIN_CACHE_KEY, id);
    else localStorage.removeItem(ADMIN_CACHE_KEY);
  } catch (e) { /* ignore */ }
}
function scheduleAdminRecheck() {
  if (adminCheckRetryTimer) return;
  const delay = [2000, 5000, 15000, 30000, 60000][Math.min(adminCheckRetry, 4)];
  adminCheckRetry++;
  adminCheckRetryTimer = setTimeout(() => {
    adminCheckRetryTimer = null;
    if (currentUser) refreshAdminStatus({ quiet: true });
  }, delay);
}
let adminStatusUserId = "";

// quiet: a background re-check -- only touch the page if the answer changed.
async function refreshAdminStatus(opts) {
  const quiet = !!(opts && opts.quiet);
  const user = currentUser;
  const userId = user ? user.id : "";
  let admin = false;
  let applied = false;
  if (user) {
    // Same account as the last answer (or the remembered one): keep it
    // while we ask again, so nothing flickers back to locked.
    if (userId === adminStatusUserId) admin = currentIsAdmin;
    else admin = readCachedAdminId() === userId;
    if (admin !== currentIsAdmin || userId !== adminStatusUserId) {
      adminStatusUserId = userId;
      applyAdminStatus(user, admin);
      applied = true;
    }
    let answer = null;
    try {
      const { data, error } = await getSupabase().rpc("is_admin");
      if (!error && typeof data === "boolean") answer = data;
    } catch (e) {
      answer = null;
    }
    if ((currentUser ? currentUser.id : "") !== userId) return;
    if (answer === null) {
      scheduleAdminRecheck();
      return;
    }
    adminCheckRetry = 0;
    writeCachedAdminId(answer ? userId : "");
    // Already shown with this answer a moment ago -- don't load the admin
    // lists twice.
    if ((applied || quiet) && answer === currentIsAdmin) return;
    admin = answer;
  }
  adminStatusUserId = userId;
  applyAdminStatus(user, admin);
}
// A failed check retries on its own; coming back to the tab or getting the
// network back asks again straight away.
function recheckAdminSoon() {
  if (currentUser && (currentIsAdmin || readCachedAdminId() === currentUser.id)) refreshAdminStatus({ quiet: true });
}
window.addEventListener("online", recheckAdminSoon);
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "visible") recheckAdminSoon();
});

// Loads body-scan.js once (admin only). Resolves when its scan button works.
const BODY_SCAN_SRC = "./body-scan.js?v=20261225chestside";
let bodyScanLoading = null;
function loadBodyScan() {
  if (bodyScanLoading) return bodyScanLoading;
  bodyScanLoading = new Promise((resolve, reject) => {
    const s = document.createElement("script");
    s.src = BODY_SCAN_SRC;
    s.onload = () => resolve();
    s.onerror = () => { bodyScanLoading = null; reject(new Error("body scan failed to load")); };
    document.body.appendChild(s);
  });
  return bodyScanLoading;
}

function applyAdminStatus(user, admin) {
  const changed = admin !== currentIsAdmin;
  currentIsAdmin = admin;
  if (admin && typeof adminFreshMeasureFirst === "function") adminFreshMeasureFirst();
  if (admin && typeof reopenMeasureFirstForAdmin === "function") reopenMeasureFirstForAdmin();
  // The step progress bars draw locked steps when they render; redraw them
  // so a change in admin status shows straight away.
  if (changed) {
    try {
      if (typeof jacketDesigner !== "undefined" && jacketDesigner.refreshProgress) jacketDesigner.refreshProgress();
      if (typeof pantsDesigner !== "undefined" && pantsDesigner.refreshProgress) pantsDesigner.refreshProgress();
    } catch (e) { /* designers not built yet */ }
  }
  document.body.classList.toggle("admin-skip", admin);
  if (setQaNavAllowed) setQaNavAllowed(admin);
  if (setQaMyCostAllowed) setQaMyCostAllowed(admin);
  const wrap = document.getElementById("adminOrderWrap");
  if (wrap) wrap.hidden = !admin;
  const shipWrap = document.getElementById("adminShippingWrap");
  if (shipWrap) {
    shipWrap.hidden = !admin;
    if (admin) loadAdminOrders();
  }
  const promoSection = document.getElementById("adminPromoSection");
  if (promoSection) {
    promoSection.hidden = !admin;
    if (admin) loadAdminPromoCodes();
  }
  const fabricSearchSection = document.getElementById("adminFabricSearchSection");
  if (fabricSearchSection) fabricSearchSection.hidden = !admin;
  const picturesSection = document.getElementById("adminPicturesSection");
  if (picturesSection) picturesSection.hidden = !admin;
  const measureClientSection = document.getElementById("adminMeasureClientSection");
  if (measureClientSection) measureClientSection.hidden = !admin;
  // Fit questionnaire on the Measurements step: admin only (2026-12-20).
  const fitQuizBox = document.getElementById("fitQuizBox");
  if (fitQuizBox) fitQuizBox.hidden = !admin;
  const designClientSection = document.getElementById("adminDesignClientSection");
  if (designClientSection) designClientSection.hidden = !admin;
  // Phone body scan: admin-only test (Daniel 2026-12-14). Customers never
  // see the card and never load body-scan.js.
  const bodyScanBox = document.getElementById("bodyScanBox");
  if (bodyScanBox) bodyScanBox.hidden = !admin;
  if (admin) loadBodyScan();
  if (adminNotificationsSection) {
    adminNotificationsSection.hidden = !admin;
    if (admin) loadAdminNotifications();
    else setAdminUnread(0);
  }
  if (openFromEmailPending && openAccountOverlay) {
    const what = openFromEmailPending;
    if (!user) {
      if (!openFromEmailAskedSignIn) openAccountOverlay();
      openFromEmailAskedSignIn = true;
    } else if (what === "orders") {
      openFromEmailPending = null;
      openAccountOverlay();
      const section = document.getElementById("pastOrdersSection");
      if (section) {
        section.open = true;
        setTimeout(() => section.scrollIntoView({ block: "start", behavior: "smooth" }), 300);
      }
    } else {
      openFromEmailPending = null;
      // The account's cart arrives a moment after sign-in.
      setTimeout(() => {
        const dropdown = document.getElementById("cartDropdown");
        const iconBtn = document.getElementById("cartIconBtn");
        if (dropdown && dropdown.hidden && iconBtn) iconBtn.click();
      }, 1500);
    }
  }
  if (openAdminOrdersPending && openAccountOverlay) {
    if (admin) {
      openAdminOrdersPending = false;
      openAccountOverlay();
      if (shipWrap) shipWrap.scrollIntoView({ block: "start" });
    } else if (!user) {
      openAccountOverlay();
    } else {
      openAdminOrdersPending = false;
    }
  }
}

// ---- Admin notifications: one per order placed (supabase/sql/16) ----
const adminNotificationsSection = document.getElementById("adminNotificationsSection");
const adminNotificationsList = document.getElementById("adminNotificationsList");
const adminNotifCount = document.getElementById("adminNotifCount");
let adminUnread = 0;

// The count shows next to "Notifications" and on the account icon.
function setAdminUnread(n) {
  adminUnread = n;
  if (adminNotifCount) {
    adminNotifCount.hidden = !n;
    adminNotifCount.textContent = n + " new";
  }
  const badge = document.getElementById("accountBadge");
  if (badge) {
    badge.textContent = n ? String(n) : "\u2713";
    badge.classList.toggle("nav-account-badge-alert", !!n);
  }
}

// Orders waiting for a fabric to come back in stock at the factory. Once the
// daily stock file (fabric-stock.json, see loadFabricStock) shows at least
// minMetres, the admin gets a "back in stock" notification on this page.
// Remove an entry once that order has gone to the factory.
// Example: { fabric: "26SU212.DBQ796A", minMetres: 10, factoryOrderNo: "DWNYP2611001" }
// (that order went to the factory 2026-11-04).
const FABRIC_WAITS = [];
// Before 2026-11-03 clears were kept per device under these keys; they are
// sent to the server once (moveLocalClears) and then removed.
const FABRIC_WAIT_CLEARED_KEY = "scottSuitsFabricWaitCleared";
const SUIT_DONE_CLEARED_KEY = "scottSuitsFinishedCleared";
const fabricWaitKey = (w) => "fabric_wait:" + w.factoryOrderNo + "|" + w.fabric;
const suitDoneKey = (s) => "suit_done:" + s.factory_order_no;

// "Suit finished" and "back in stock" notices: when each was sent and whether
// it was cleared are kept on the server by the admin-notices edge function,
// so clearing one on any device clears it on all of them (Daniel 2026-11-03).
const ADMIN_NOTICES_FN_URL = typeof SUPABASE_URL !== "undefined" && SUPABASE_URL ? SUPABASE_URL + "/functions/v1/admin-notices" : "";
async function callAdminNotices(payload) {
  const headers = Object.assign({ "Content-Type": "application/json" }, await suitImageAuthHeaders());
  const res = await fetch(ADMIN_NOTICES_FN_URL, { method: "POST", headers, body: JSON.stringify(payload) });
  const r = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(r.error || "error " + res.status);
  return r;
}
async function moveLocalClears() {
  let keys = [];
  try {
    keys = JSON.parse(localStorage.getItem(SUIT_DONE_CLEARED_KEY) || "[]").map((no) => "suit_done:" + no)
      .concat(JSON.parse(localStorage.getItem(FABRIC_WAIT_CLEARED_KEY) || "[]").map((k) => "fabric_wait:" + k));
  } catch (e) {}
  if (!keys.length) return;
  await callAdminNotices({ action: "clear", keys });
  try { localStorage.removeItem(SUIT_DONE_CLEARED_KEY); localStorage.removeItem(FABRIC_WAIT_CLEARED_KEY); } catch (e) {}
}
// Clears notices on every device, then reloads the list.
async function clearAdminNotices(keys) {
  try {
    if (keys.length) await callAdminNotices({ action: "clear", keys });
  } catch (e) {
    console.error("Failed to clear notifications:", e);
  }
  loadAdminNotifications();
}
// "Sent Nov 3, 2026, 2:05 PM" for a notification card.
function adminNotifWhen(iso) {
  if (!iso) return "";
  const d = new Date(iso);
  if (isNaN(d)) return "";
  return "Sent " + d.toLocaleString([], { month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit" });
}

// The waits whose fabric is now in stock (cleared ones are dropped later).
async function readyFabricWaits() {
  if (!FABRIC_WAITS.length || typeof SUPABASE_URL === "undefined" || !SUPABASE_URL) return [];
  try {
    const res = await fetch(SUPABASE_URL + "/storage/v1/object/public/suit-images/fabric-stock.json?d=" + new Date().toISOString().slice(0, 13));
    if (!res.ok) return [];
    const stock = (await res.json()).stock || {};
    return FABRIC_WAITS.filter((w) => typeof stock[w.fabric] === "number" && stock[w.fabric] >= w.minMetres)
      .map((w) => Object.assign({ metres: stock[w.fabric] }, w));
  } catch (e) {
    return [];
  }
}
function fabricWaitItem(w) {
  const item = document.createElement("div");
  item.className = "admin-notif admin-notif-new";
  item.innerHTML = '<div><b></b><span class="admin-notif-meta"></span></div><span class="admin-notif-total"></span>' +
    '<button type="button" class="admin-notif-clear" aria-label="Clear this notification">&times;</button>';
  const opt = JACKET_CATALOG.fabric.options.find((o) => o.name === w.fabric);
  item.querySelector("b").textContent = (opt ? opt.displayName || opt.name : "A fabric") + " is back in stock";
  const sent = adminNotifWhen(w.sentAt);
  item.querySelector(".admin-notif-meta").textContent = (sent ? sent + " \u00b7 " : "") + Math.floor(w.metres) + " m at the factory \u00b7 order " + w.factoryOrderNo + " can be paid and sent now";
  item.querySelector(".admin-notif-clear").addEventListener("click", () => clearAdminNotices([fabricWaitKey(w)]));
  return item;
}

// Suits the factory has finished (status Stocked, or already on its way
// from the factory). Read from each suit's factory status, which the hourly
// factory check keeps up to date (supabase/sql/30, kute-factory). Each one
// shows as a "suit finished" notification until cleared (on any device).
const FACTORY_FINISHED = ["Stocked", "On Delivery", "Signed", "Delivered"];
// Factory statuses that are still an unsubmitted draft (Submit to factory shows).
const FACTORY_DRAFT_STATUSES = ["Draft", "Saving", "Stay Payments"];
// Past the factory's checking step: cutting has started, so the order can no
// longer be changed. The suit card drops its Send to factory tools
// (Daniel, 2026-11-09); the header still shows the factory status.
const FACTORY_LOCKED = ["Pattern Making", "Production"].concat(FACTORY_FINISHED);
function adminFactoryLocked(f) {
  return !!(f && f.factory_order_no && FACTORY_LOCKED.indexOf(f.factory_status) !== -1);
}
async function finishedSuits() {
  try {
    const client = getSupabase();
    const [factory, fabrics, orders] = await Promise.all([
      client.rpc("admin_order_factory"),
      client.rpc("admin_order_fabrics"),
      client.rpc("admin_list_orders"),
    ]);
    if (factory.error || !factory.data) return [];
    const fabricOf = {};
    if (!fabrics.error && fabrics.data) fabrics.data.forEach((x) => (fabricOf[x.order_id + "/" + (x.suit_number || 1)] = x));
    const orderOf = {};
    if (!orders.error && orders.data) orders.data.forEach((x) => (orderOf[x.order_id] = x));
    return factory.data
      .filter((x) => x.factory_order_no && FACTORY_FINISHED.indexOf(x.factory_status) !== -1)
      .map((x) => Object.assign({}, x, { fabricRow: fabricOf[x.order_id + "/" + (x.suit_number || 1)] || null, order: orderOf[x.order_id] || null }));
  } catch (e) {
    return [];
  }
}
function suitDoneItem(s) {
  const item = document.createElement("div");
  item.className = "admin-notif admin-notif-new admin-notif-done";
  item.innerHTML = '<div><b></b><span class="admin-notif-meta"></span></div><span class="admin-notif-total"></span>' +
    '<button type="button" class="admin-notif-clear" aria-label="Clear this notification">&times;</button>';
  const f = s.fabricRow || {};
  const fabricName = f.suit_type === "pants_only" ? f.pants_fabric || f.fabric : f.fabric;
  const opt = fabricName ? JACKET_CATALOG.fabric.options.find((o) => o.name === fabricName) : null;
  const what = (opt ? (opt.displayName || opt.name) + " " : "") + (s.suit_type === "jacket_only" ? "jacket" : s.suit_type === "pants_only" ? "pants" : s.suit_type === "vest_only" ? "vest" : "suit");
  const who = s.order && s.order.customer_name ? s.order.customer_name + "’s " : "A ";
  // Customer-typed text goes in with textContent, never as HTML.
  item.querySelector("b").textContent = who + what + (s.suit_type === "pants_only" ? " are" : " is") + " finished";
  const step = s.factory_status === "Stocked" ? "Finished at the factory" : "Finished, on its way from the factory";
  const sent = adminNotifWhen(s.sentAt);
  item.querySelector(".admin-notif-meta").textContent = (sent ? sent + " \u00b7 " : "") + step + " \u00b7 factory order " + s.factory_order_no +
    (s.factory_waybill ? " \u00b7 tracking " + s.factory_waybill : "");
  item.querySelector(".admin-notif-clear").addEventListener("click", () => clearAdminNotices([suitDoneKey(s)]));
  return item;
}
let shownNoticeKeys = [];

// Drops cleared notices and adds each one's sent time from the server. If the
// server can't be reached they all show, without a time.
async function withNoticeState(waits, done) {
  const keys = waits.map(fabricWaitKey).concat(done.map(suitDoneKey));
  if (!keys.length) return { waits, done };
  try {
    await moveLocalClears().catch((e) => console.error(e));
    const { notices } = await callAdminNotices({ action: "list", keys });
    const keep = (key, x) => {
      const n = (notices || {})[key];
      return n && n.cleared_at ? null : Object.assign({}, x, { sentAt: n ? n.sent_at : null });
    };
    return {
      waits: waits.map((w) => keep(fabricWaitKey(w), w)).filter(Boolean),
      done: done.map((d) => keep(suitDoneKey(d), d)).filter(Boolean),
    };
  } catch (e) {
    console.error("Failed to load notification times:", e);
    return { waits, done };
  }
}

async function loadAdminNotifications() {
  if (!adminNotificationsList) return;
  try {
    const [{ data, error }, brandRes, notices] = await Promise.all([
      getSupabase().rpc("admin_list_notifications"),
      getSupabase().rpc("admin_order_brands"),
      Promise.all([readyFabricWaits(), finishedSuits()]).then(([w, d]) => withNoticeState(w, d)),
    ]);
    const { waits, done } = notices;
    shownNoticeKeys = waits.map(fabricWaitKey).concat(done.map(suitDoneKey));
    if (error) throw error;
    const brandOf = {};
    if (!brandRes.error && brandRes.data) brandRes.data.forEach((x) => (brandOf[x.order_id] = x.brand));
    // Unpaid customer orders don't show (Daniel 2026-11-03); see adminAwaitingPayment.
    const rows = (data || []).filter((n) => !adminAwaitingPayment(Object.assign({ brand: brandOf[n.order_id] }, n)));
    setAdminUnread(rows.filter((n) => !n.read_at).length + waits.length + done.length);
    if (adminNotifClearAll) adminNotifClearAll.hidden = !rows.length && !shownNoticeKeys.length;
    if (!rows.length && !waits.length && !done.length) {
      adminNotificationsList.innerHTML = '<p class="account-section-note">No notifications.</p>';
      return;
    }
    adminNotificationsList.innerHTML = "";
    waits.forEach((w) => adminNotificationsList.appendChild(fabricWaitItem(w)));
    done.forEach((d) => adminNotificationsList.appendChild(suitDoneItem(d)));
    rows.forEach((n) => {
      const item = document.createElement("div");
      item.className = "admin-notif" + (n.read_at ? "" : " admin-notif-new");
      const when = adminNotifWhen(n.created_at);
      const suits = n.suits > 1 ? n.suits + " suits" : "1 suit";
      item.innerHTML = '<div><b></b><span class="admin-notif-meta"></span></div><span class="admin-notif-total"></span>' +
        '<button type="button" class="admin-notif-clear" aria-label="Clear this notification">&times;</button>';
      item.querySelector(".admin-notif-clear").addEventListener("click", () => clearAdminNotifications(n.id));
      // Customer-typed text goes in with textContent, never as HTML.
      const nb = SITE_BRANDS[brandOf[n.order_id]];
      item.querySelector("b").textContent = "New " + (nb && nb.id !== "scott" ? nb.name + " " : "") + "order from " + (n.customer_name || "a customer");
      item.querySelector(".admin-notif-meta").textContent = (when ? when + " \u00b7 " : "") + suits + " \u00b7 " +
        (nb && nb.payments === false && !n.admin_no_payment ? "Request, no payment" : n.admin_no_payment ? "No payment (admin)" : n.payment_status === "paid" ? "Paid" : n.payment_status === "awaiting_payment" ? "Awaiting payment" : "Not paid");
      item.querySelector(".admin-notif-total").textContent = nb && nb.hidePrices ? "" : "$" + Number(n.total || 0).toFixed(0);
      adminNotificationsList.appendChild(item);
    });
  } catch (err) {
    console.error("Failed to load notifications:", err);
    adminNotificationsList.innerHTML = '<p class="account-section-note">Couldn\u2019t load notifications right now.</p>';
  }
}

const adminNotifClearAll = document.getElementById("adminNotifClearAll");
// Clears one notification (id) or all of them, then reloads the list.
async function clearAdminNotifications(id) {
  try {
    if (!id && shownNoticeKeys.length) await callAdminNotices({ action: "clear", keys: shownNoticeKeys });
  } catch (e) {
    console.error("Failed to clear notifications:", e);
  }
  try {
    const { error } = await getSupabase().rpc("admin_clear_notifications", id ? { p_id: id } : {});
    if (error) throw error;
  } catch (e) {
    console.error("Failed to clear notifications:", e);
  }
  loadAdminNotifications();
}
if (adminNotifClearAll) adminNotifClearAll.addEventListener("click", () => clearAdminNotifications(null));

// Opening the list marks everything read; the "new" marks stay until it is
// closed so the admin can see which ones they were.
if (adminNotificationsSection) {
  adminNotificationsSection.addEventListener("toggle", async () => {
    if (adminNotificationsSection.open) {
      if (!adminUnread) return;
      try {
        await getSupabase().rpc("admin_mark_notifications_read");
        setAdminUnread(0);
      } catch (e) {
        console.error(e);
      }
    } else if (currentIsAdmin) {
      loadAdminNotifications();
    }
  });
}

const accountIconBtn = document.getElementById("accountIconBtn");
const accountBadge = document.getElementById("accountBadge");
const accountOverlay = document.getElementById("accountOverlay");
const accountLoggedOutView = document.getElementById("accountLoggedOutView");
const accountLoggedInView = document.getElementById("accountLoggedInView");
const googleAuthBtn = document.getElementById("googleAuthBtn");
const showSignupTabBtn = document.getElementById("showSignupTabBtn");
const showLoginTabBtn = document.getElementById("showLoginTabBtn");
const signupForm = document.getElementById("signupForm");
const loginForm = document.getElementById("loginForm");
const signupNameInput = document.getElementById("signupNameInput");
const signupEmailInput = document.getElementById("signupEmailInput");
const signupPasswordInput = document.getElementById("signupPasswordInput");
const signupSubmitBtn = document.getElementById("signupSubmitBtn");
const loginEmailInput = document.getElementById("loginEmailInput");
const loginPasswordInput = document.getElementById("loginPasswordInput");
const loginSubmitBtn = document.getElementById("loginSubmitBtn");
const accountStatusMsg = document.getElementById("accountStatusMsg");
const accountIntro = document.getElementById("accountIntro");
const ACCOUNT_INTRO_DEFAULT = accountIntro ? accountIntro.textContent : "";
let openAccountOverlay = null;
// True while the customer is setting a new password from a reset link.
let passwordRecoveryMode = false;
let closeAccountOverlay = null;
let pendingSignInAction = null;
const accountNameDisplay = document.getElementById("accountNameDisplay");
const accountLogoutBtn = document.getElementById("accountLogoutBtn");
const profileMeasureGrid = document.getElementById("profileMeasureGrid");
const saveProfileMeasurementsBtn = document.getElementById("saveProfileMeasurementsBtn");
const profileMeasurementsStatusMsg = document.getElementById("profileMeasurementsStatusMsg");
const pastOrdersList = document.getElementById("pastOrdersList");
const savedMeasurementsBanner = document.getElementById("savedMeasurementsBanner");
const savedMeasurementsEmail = document.getElementById("savedMeasurementsEmail");
const saveMeasurementsToggleWrap = document.getElementById("saveMeasurementsToggleWrap");
const saveMeasurementsToProfileCheckbox = document.getElementById("saveMeasurementsToProfileCheckbox");

// Builds the same 16-field measurement grid the real designer uses (see
// renderMeasurementFields above it in this file), just always the full set
// -- a saved profile isn't tied to one suit's jacket-only-vs-full-suit
// choice the way a single order's measurements are. Re-run every time the
// account overlay opens with fresh data, same idea as renderMeasurementFields.
// One set only (Daniel, 2026-11-09: the list showed Jacket and Pants twice,
// the finished sizes and then the body measurements, which read as two
// suits). It shows whichever kind is saved (finished suit sizes by
// default), with a switch to the other kind.
var profileMeasureMode = null;
function renderProfileMeasureGrid(values, mode) {
  if (!profileMeasureGrid) return;
  profileMeasureMode = mode || (values && values.measure_type === "body" ? "body" : "finished");
  profileMeasureGrid.innerHTML = "";
  const pick = document.createElement("div");
  pick.className = "measure-mode-pick profile-measure-mode";
  [["finished", "Finished suit sizes"], ["body", "Body measurements"]].forEach(([key, label]) => {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "measure-mode-btn profile-mode-btn" + (key === profileMeasureMode ? " active" : "");
    b.setAttribute("aria-pressed", key === profileMeasureMode ? "true" : "false");
    b.innerHTML = "<b>" + label + "</b>";
    b.addEventListener("click", () => {
      if (key === profileMeasureMode) return;
      // Keep what's typed (height and weight carry over) and anything
      // saved for the other kind.
      const typed = Object.assign({}, (currentProfile && currentProfile.measurements) || {}, collectProfileMeasurements());
      renderProfileMeasureGrid(typed, key);
    });
    pick.appendChild(b);
  });
  profileMeasureGrid.appendChild(pick);
  let lastPart = null;
  MEASUREMENTS.forEach((m) => {
    if (m.factoryOptional) return;
    if (m.part !== "body" && (m.mode || "finished") !== profileMeasureMode) return;
    if (m.part !== lastPart) {
      const h = document.createElement("h4");
      h.className = "measure-part-heading";
      h.textContent = measurePartHeading(m.part);
      profileMeasureGrid.appendChild(h);
    }
    lastPart = m.part;
    const field = document.createElement("div");
    field.className = "measure-field" + (m.part === "body" ? " measure-field-body" + (m.id === "height" ? " measure-field-wide" : "") : "");
    field.innerHTML =
      '<label for="pm_' + m.id + '">' + m.label + "</label>" + measureInputHtml("pm_", m);
    bindBodyMeasure(field, "pm_", m);
    bindMeasureRange(field, "pm_", m);
    profileMeasureGrid.appendChild(field);
  });
  if (values) {
    MEASUREMENTS.forEach((m) => {
      const el = document.getElementById("pm_" + m.id);
      if (el && values[m.id] !== undefined && values[m.id] !== null) el.value = values[m.id];
    });
  }
}

function collectProfileMeasurements() {
  const values = {};
  MEASUREMENTS.forEach((m) => {
    const el = document.getElementById("pm_" + m.id);
    const val = el ? parseFloat(el.value) : NaN;
    if (!isNaN(val) && val > 0) values[m.id] = val;
  });
  // Which kind these are, so "Use my saved measurements" fills the right set.
  if (Object.keys(values).length && profileMeasureMode) values.measure_type = profileMeasureMode;
  return values;
}
// Saved measurements outside their allowed range, as "Chest (72 to 211 cm)".
function profileMeasurementsOutOfRange(values) {
  const get = measureValuesGetter(values);
  return MEASUREMENTS.filter((m) => values[m.id] !== undefined && !measureHardOk(m, values[m.id], get))
    .map((m) => measurePartLabel(m) + " (" + measureIssue(m, values[m.id], get).text.replace(/\.$/, "") + ")");
}

// AUTOSAVE (Daniel, 2026-11-10: measurements typed into a customer's
// account were lost). The box used to save only on "Save Measurements", and
// every sign-in refresh redrew it from the server, wiping anything typed.
// Now every keystroke is kept on this phone at once (per account), and saved
// to the account a moment after typing stops. Out-of-range numbers stay on
// the phone until they're fixed.
const PROFILE_MEAS_DRAFT_KEY = "scottSuitsProfileMeasDraft";
let profileMeasSaveTimer = null;
function readProfileMeasDraft() {
  if (!currentUser) return null;
  try {
    const d = JSON.parse(localStorage.getItem(PROFILE_MEAS_DRAFT_KEY) || "null");
    if (!d || d.userId !== currentUser.id || !d.values) return null;
    if (Date.now() - (d.savedAt || 0) > 60 * 24 * 3600 * 1000) return null;
    return d;
  } catch (e) {
    return null;
  }
}
function clearProfileMeasDraft() {
  try {
    localStorage.removeItem(PROFILE_MEAS_DRAFT_KEY);
  } catch (e) {
    // ignore
  }
}
// Saved values with anything still only on this phone laid over them.
function profileMeasWithDraft(saved) {
  const draft = readProfileMeasDraft();
  if (!draft) return { values: saved, mode: null };
  return { values: Object.assign({}, saved || {}, draft.values), mode: draft.mode || null };
}
function keepProfileMeasDraft() {
  if (!currentUser || !profileMeasureGrid) return;
  const values = {};
  MEASUREMENTS.forEach((m) => {
    const el = document.getElementById("pm_" + m.id);
    if (el && el.value !== "") values[m.id] = el.value;
  });
  try {
    localStorage.setItem(PROFILE_MEAS_DRAFT_KEY, JSON.stringify({ userId: currentUser.id, savedAt: Date.now(), mode: profileMeasureMode, values: values }));
  } catch (e) {
    // storage unavailable: the account save below still runs
  }
}
async function autosaveProfileMeasurements() {
  clearTimeout(profileMeasSaveTimer);
  profileMeasSaveTimer = null;
  if (!currentUser) return;
  const values = collectProfileMeasurements();
  const outOfRange = profileMeasurementsOutOfRange(values);
  const getAll = measureValuesGetter(Object.assign({}, values));
  MEASUREMENTS.forEach((m) => {
    if (values[m.id] !== undefined && !measureHardOk(m, values[m.id], getAll)) delete values[m.id];
  });
  if (!MEASUREMENTS.some((m) => values[m.id] !== undefined)) return;
  const ok = await saveProfileMeasurements(values);
  if (ok && !outOfRange.length) clearProfileMeasDraft();
  showAccountStatus(
    profileMeasurementsStatusMsg,
    !ok
      ? "Not saved to the account yet (kept on this phone). Check your connection."
      : outOfRange.length
        ? "Saved, except: " + outOfRange.join(", ") + "."
        : "Saved automatically."
  );
}
if (profileMeasureGrid) {
  const onProfileMeasTyped = (e) => {
    if (!e.target || !e.target.closest("input, select")) return;
    keepProfileMeasDraft();
    clearTimeout(profileMeasSaveTimer);
    profileMeasSaveTimer = setTimeout(autosaveProfileMeasurements, 1200);
  };
  profileMeasureGrid.addEventListener("input", onProfileMeasTyped);
  profileMeasureGrid.addEventListener("change", onProfileMeasTyped);
  // Body vs fitted mix-up, checked when a box is left (not mid-number).
  let profileMixTimer = null;
  profileMeasureGrid.addEventListener("focusout", () => {
    clearTimeout(profileMixTimer);
    profileMixTimer = setTimeout(() => {
      if (document.getElementById("measTypeAsk")) return;
      const mode = profileMeasureMode || "finished";
      const r = measureTypeAskNeeded(measureFieldGetter("pm_"), mode, profileMeasureTypeOk);
      if (!r) return;
      askMeasureType(r, mode, (pick) => {
        if (pick === mode) {
          profileMeasureTypeOk = { mode, score: r.score };
          return;
        }
        const typed = collectProfileMeasurements();
        renderProfileMeasureGrid(Object.assign({}, (currentProfile && currentProfile.measurements) || {}, typed, measureTypeConvert(typed, pick)), pick);
        profileMeasureTypeOk = { mode: pick, score: 99 };
        keepProfileMeasDraft();
        clearTimeout(profileMeasSaveTimer);
        profileMeasSaveTimer = setTimeout(autosaveProfileMeasurements, 600);
      });
    }, 350);
  });
}

// Prefers the name collected at signup (available immediately off the
// session's own user object, in user_metadata -- no profile row fetch
// needed) over the profiles table's copy of it, over falling back to email
// for an account created before this field existed.
function customerDisplayName() {
  if (!currentUser) return "";
  return (
    (currentUser.user_metadata && currentUser.user_metadata.full_name) ||
    (currentProfile && currentProfile.full_name) ||
    currentUser.email
  );
}

// First name only, for the "Welcome, Bob" greeting: Google sign-ins carry
// given_name/name, email signups carry the full_name typed on the form.
// Empty when there's no name at all, so the greeting just says "Welcome back".
function customerFirstName() {
  if (!currentUser) return "";
  const meta = currentUser.user_metadata || {};
  if (meta.given_name) return String(meta.given_name).trim();
  const full = meta.full_name || meta.name || (currentProfile && currentProfile.full_name) || "";
  return String(full).trim().split(/\s+/)[0] || "";
}

// "Welcome" vs "Welcome back": an account is greeted as new the first time
// this browser sees it, if it was created in the last few days (covers the
// gap between signing up and clicking the confirmation email). Decided once
// per user per page load, so a just-signed-up customer keeps seeing
// "Welcome" until they reload, then "Welcome back" from then on.
const NEW_ACCOUNT_WINDOW_MS = 3 * 24 * 60 * 60 * 1000;
let welcomeDecidedForUserId = null;
let welcomeAsNewCustomer = false;
function greetAsNewCustomer() {
  if (!currentUser) return false;
  if (welcomeDecidedForUserId === currentUser.id) return welcomeAsNewCustomer;
  const key = "scottSuitsWelcomed_" + currentUser.id;
  let seenBefore = false;
  try {
    seenBefore = localStorage.getItem(key) === "1";
    localStorage.setItem(key, "1");
  } catch (err) {}
  const created = Date.parse(currentUser.created_at);
  const recent = !isNaN(created) && Date.now() - created < NEW_ACCOUNT_WINDOW_MS;
  welcomeDecidedForUserId = currentUser.id;
  welcomeAsNewCustomer = !seenBefore && recent;
  return welcomeAsNewCustomer;
}

function updateWelcomeGreeting() {
  const heroWelcome = document.getElementById("heroWelcome");
  const accountGreetingWord = document.getElementById("accountGreetingWord");
  if (!currentUser) {
    if (heroWelcome) heroWelcome.hidden = true;
    return;
  }
  const word = greetAsNewCustomer() ? "Welcome" : "Welcome back";
  const first = customerFirstName();
  if (heroWelcome) {
    heroWelcome.textContent = first ? word + ", " + first : word;
    heroWelcome.hidden = false;
  }
  if (accountGreetingWord) accountGreetingWord.textContent = word;
}

// Reflects currentUser/currentProfile into every place the UI depends on
// them: the nav badge, which of the two account-overlay views shows, the
// "use my saved measurements" banner on the real Measurements step, and the
// "save to profile" checkbox there. Called any time either changes.
function updateAccountUI() {
  const loggedIn = !!currentUser;
  // While setting a new password from a reset link, only that form shows.
  const recovery = passwordRecoveryMode;
  if (accountLoggedOutView) accountLoggedOutView.hidden = loggedIn || recovery;
  if (accountLoggedInView) accountLoggedInView.hidden = !loggedIn || recovery;
  const recoveryView = document.getElementById("accountRecoveryView");
  if (recoveryView) recoveryView.hidden = !recovery;
  if (accountBadge) accountBadge.hidden = !loggedIn;
  if (accountNameDisplay) accountNameDisplay.textContent = customerDisplayName();
  updateWelcomeGreeting();
  if (saveMeasurementsToggleWrap) saveMeasurementsToggleWrap.hidden = !loggedIn;

  const hasSaved = !!(currentProfile && currentProfile.measurements && Object.keys(currentProfile.measurements).length);
  if (savedMeasurementsBanner) savedMeasurementsBanner.hidden = !(loggedIn && hasSaved) || designerShowsSavedMeasurements();
  if (savedMeasurementsEmail) savedMeasurementsEmail.textContent = customerDisplayName();
  // Can run before the cart code below has loaded.
  try {
    renderCheckoutMeasureNotice();
  } catch (e) {
    // not ready yet
  }
}

async function loadProfile() {
  if (!currentUser) {
    currentProfile = null;
    renderProfileMeasureGrid(null);
    return;
  }
  try {
    const client = getSupabase();
    const { data, error } = await client
      .from("profiles")
      .select("id, email, full_name, measurements")
      .eq("id", currentUser.id)
      .maybeSingle();
    if (error) {
      console.error("Failed to load saved profile:", error);
      return;
    }
    currentProfile = data || null;
    const shown = profileMeasWithDraft(currentProfile ? currentProfile.measurements : null);
    renderProfileMeasureGrid(shown.values, shown.mode);
    updateAccountUI();
    syncMeasToAccount();
    applySavedMeasurementDefaults();
  } catch (err) {
    console.error(err);
  }
}

// Measurements waiting to go into the account of whoever signs in next
// (asked for on the measurements "Save them to your account" page).
const MEAS_TO_ACCOUNT_KEY = "scottSuitsMeasToAccount";
function markMeasToAccount(values) {
  try {
    localStorage.setItem(MEAS_TO_ACCOUNT_KEY, JSON.stringify({ savedAt: Date.now(), values: values }));
  } catch (e) {
    // storage unavailable: saved once the sign-in finishes on this page
  }
}
function clearMeasToAccount() {
  try {
    localStorage.removeItem(MEAS_TO_ACCOUNT_KEY);
  } catch (e) {
    // ignore
  }
}
function syncMeasToAccount() {
  if (!currentUser) return;
  let saved = null;
  try {
    saved = JSON.parse(localStorage.getItem(MEAS_TO_ACCOUNT_KEY) || "null");
  } catch (e) {
    saved = null;
  }
  if (!saved || !saved.values) return;
  clearMeasToAccount();
  if (Date.now() - (saved.savedAt || 0) > 60 * 24 * 3600 * 1000) return;
  saveMeasToAccount(saved.values);
}
function saveMeasToAccount(values) {
  if (values && Object.keys(values).length) saveProfileMeasurements(values);
}
// Every measurement field with a value right now, plus the mode extras.
function currentMeasValues() {
  const values = {};
  MEASUREMENTS.forEach((m) => {
    const el = document.getElementById("m_" + m.id);
    if (el && el.value !== "") values[m.id] = el.value;
  });
  if (!Object.keys(values).length) return values;
  return Object.assign(values, measureExtras());
}

// Merges (never replaces outright) new measurement values into whatever's
// already saved -- so, say, saving a Jacket Only order's 8 measurements
// never wipes out pants measurements saved from an earlier full-suit order.
async function saveProfileMeasurements(values) {
  if (!currentUser) return false;
  const merged = Object.assign({}, (currentProfile && currentProfile.measurements) || {}, values);
  try {
    const client = getSupabase();
    const { error } = await client.from("profiles").upsert({
      id: currentUser.id,
      email: currentUser.email,
      measurements: merged,
      updated_at: new Date().toISOString(),
    });
    if (error) {
      console.error("Failed to save profile measurements:", error);
      return false;
    }
    currentProfile = Object.assign({}, currentProfile, { id: currentUser.id, email: currentUser.email, measurements: merged });
    updateAccountUI();
    return true;
  } catch (err) {
    console.error(err);
    return false;
  }
}

function escapeAttr(str) {
  return String(str).replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

// Past orders are grouped back into one row per order_id (an order can have
// several suits, several rows) -- same grouping idea as the multi-suit cart,
// just read back out of Supabase instead of built live from cartItems.
async function loadOrderHistory() {
  if (!pastOrdersList) return;
  if (!currentUser) {
    pastOrdersList.innerHTML = "";
    return;
  }
  pastOrdersList.innerHTML = '<p class="account-section-note">Loading...</p>';
  try {
    const client = getSupabase();
    const runQuery = (cols) =>
      client
        .from("orders")
        .select(cols)
        .eq("user_id", currentUser.id)
        .order("created_at", { ascending: false });
    // Try with the finished-suit-image columns first; if the migration that
    // adds them hasn't been run yet, quietly fall back to the original columns.
    let { data, error } = await runQuery("order_id, suit_number, created_at, suit_type, item_price_usd, status, image_url, shipping_status, tracking_carrier, tracking_number, payment_status, alteration_protection_usd, measure_type, fulfillment, shipping_updated_at, factory_sent_at, factory_delivery_date");
    if (error) ({ data, error } = await runQuery("order_id, suit_number, created_at, suit_type, item_price_usd, status, image_url, shipping_status, tracking_carrier, tracking_number, payment_status, alteration_protection_usd, measure_type, fulfillment"));
    if (error) ({ data, error } = await runQuery("order_id, suit_number, created_at, suit_type, item_price_usd, status, image_url, shipping_status, tracking_carrier, tracking_number, payment_status, alteration_protection_usd, measure_type"));
    if (error) ({ data, error } = await runQuery("order_id, suit_number, created_at, suit_type, item_price_usd, status, image_url, shipping_status, tracking_carrier, tracking_number, payment_status, alteration_protection_usd"));
    if (error) ({ data, error } = await runQuery("order_id, suit_number, created_at, suit_type, item_price_usd, status, image_url, shipping_status, tracking_carrier, tracking_number, payment_status"));
    if (error) ({ data, error } = await runQuery("order_id, created_at, suit_type, item_price_usd, status, image_url, shipping_status, tracking_carrier, tracking_number"));
    if (error) ({ data, error } = await runQuery("order_id, created_at, suit_type, item_price_usd, status, image_url"));
    if (error) ({ data, error } = await runQuery("order_id, created_at, suit_type, item_price_usd"));
    if (error) {
      console.error("Failed to load order history:", error);
      pastOrdersList.innerHTML = '<p class="account-section-note">Couldn’t load past orders right now.</p>';
      return;
    }
    // An order still waiting on Stripe isn't placed yet.
    if (data) data = data.filter((row) => row.payment_status !== "awaiting_payment");
    if (!data || !data.length) {
      pastOrdersList.innerHTML = '<p class="account-section-note">No orders yet. Your suits will show here.</p>';
      return;
    }
    const byOrder = {};
    const order = [];
    data.forEach((row) => {
      const key = row.order_id || row.created_at;
      if (!byOrder[key]) {
        byOrder[key] = { orderId: row.order_id, created_at: row.created_at, suits: [], suitNumbers: [], total: 0, images: [], completed: true, paid: false, ship: row, toMeasure: [] };
        order.push(key);
      }
      byOrder[key].suits.push(row.suit_type === "jacket_only" ? "Jacket Only" : row.suit_type === "pants_only" ? "Pants Only" : row.suit_type === "vest_only" ? "Vest Only" : row.suit_type === "three_piece" ? "Three-Piece Suit" : "Full Suit");
      byOrder[key].total += (Number(row.item_price_usd) || 0) + (Number(row.alteration_protection_usd) || 0);
      if (row.status !== "completed") byOrder[key].completed = false;
      if (row.suit_number) byOrder[key].suitNumbers.push(Number(row.suit_number));
      // Reorder is only offered on orders that were actually paid for.
      if (row.payment_status === "paid") byOrder[key].paid = true;
      if (row.image_url) byOrder[key].images.push(row.image_url);
      // Every suit's factory finish date, for the delivery estimate.
      if (row.factory_delivery_date) (byOrder[key].ship.factory_dates = byOrder[key].ship.factory_dates || []).push(row.factory_delivery_date);
      if (row.factory_sent_at && !byOrder[key].ship.factory_sent_at) byOrder[key].ship.factory_sent_at = row.factory_sent_at;
      // Ordered before measuring: still waiting on the measurements.
      if (row.measure_type === MEASUREMENTS_PENDING && row.order_id) byOrder[key].toMeasure.push({ n: Number(row.suit_number) || 1, type: row.suit_type });
    });
    // An order still waiting on measurements opens Past Orders, so its
    // "Add measurements" button is the first thing seen.
    const pastOrdersSection = document.getElementById("pastOrdersSection");
    if (pastOrdersSection && order.some((key) => byOrder[key].toMeasure.length)) pastOrdersSection.open = true;
    const rowHtml = (key) => {
        const o = byOrder[key];
        const date = o.created_at ? new Date(o.created_at).toLocaleDateString() : "";
        // Finished-suit pictures (generated once the shop marks the order
        // completed). The URLs come from our own storage bucket, but are still
        // only ever placed in an attribute via setAttribute-safe escaping.
        const imgs = o.images
          .map(
            (u) =>
              '<a class="past-order-img-link" href="' + escapeAttr(u) + '" target="_blank" rel="noopener">' +
              '<img class="past-order-img" loading="lazy" alt="Your finished suit" src="' + escapeAttr(u) + '"></a>'
          )
          .join("");
        return (
          '<div class="past-order-row"><div><b>' +
          o.suits.join(" + ") +
          '</b><span class="past-order-date">' +
          date +
          (o.completed ? " \u00b7 Completed" : "") +
          '</span></div><span class="past-order-total">$' +
          o.total.toFixed(0) +
          "</span>" +
          shippingLineHtml(o.ship) +
          orderMeasureButtonsHtml(o) +
          (imgs ? '<div class="past-order-imgs">' + imgs + "</div>" : "") +
          reorderButtonsHtml(o) +
          "</div>"
        );
      };
    // Orders still being made or on their way first; delivered (or, for
    // pickup, arrived at the shop) under Past orders, same as the admin list.
    const current = order.filter((key) => !orderIsFinished(byOrder[key].ship));
    const past = order.filter((key) => orderIsFinished(byOrder[key].ship));
    pastOrdersList.innerHTML =
      (current.length ? current.map(rowHtml).join("") : past.length ? '<p class="account-section-note">Nothing in progress.</p>' : "") +
      (past.length ? '<h4 class="past-orders-sub">Past orders</h4>' + past.map(rowHtml).join("") : "");
  } catch (err) {
    console.error(err);
    pastOrdersList.innerHTML = '<p class="account-section-note">Couldn’t load past orders right now.</p>';
  }
}

// ============================================================
// Reorder (My Account > Past Orders). A paid order's suits go back in the
// cart with the same design, fabric, monograms, lining photo and
// measurements, at today's prices. Anything no longer offered is left
// unanswered and that suit opens in the designer to choose again;
// otherwise the customer goes straight to checkout.
// ============================================================
function reorderButtonsHtml(o) {
  if (!o.paid || !o.orderId) return "";
  const id = escapeAttr(o.orderId);
  let html = '<div class="past-order-reorder"><button type="button" class="past-order-reorder-btn" data-reorder="' + id + '">Reorder</button>';
  // Several suits in one order: each can also be reordered on its own.
  const nums = o.suitNumbers.slice().sort((a, b) => a - b);
  if (o.suits.length > 1 && nums.length === o.suits.length) {
    html += '<span class="past-order-reorder-one">or just ' +
      nums.map((n) => '<button type="button" class="past-order-reorder-link" data-reorder="' + id + '" data-suit="' + n + '">Suit ' + n + "</button>").join(", ") +
      "</span>";
  }
  return html + "</div>";
}

// Whether a saved option value is still one the catalog offers.
function catalogStillOffers(cat, value) {
  if (!cat || value === undefined || value === null || value === "") return false;
  if (cat.retiredOptions && cat.retiredOptions.indexOf(value) !== -1) return false;
  return (cat.options || []).some((o) => o.name === value);
}

function selectionsFromRow(catalog, row) {
  const sel = {};
  Object.keys(catalog).forEach((key) => {
    const v = row[catalog[key].column];
    if (catalogStillOffers(catalog[key], v)) sel[key] = v;
  });
  return sel;
}

// The customer's own lining photo, back as a data URL from the public
// lining-photos bucket (see uploadLiningPhotos). null when it's gone.
async function reorderLiningPhoto(row) {
  try {
    const client = getSupabase();
    const url = client.storage.from("lining-photos").getPublicUrl(row.order_id + "/suit-" + (row.suit_number || 1) + ".jpg").data.publicUrl;
    const res = await fetch(url);
    if (!res.ok) return null;
    const blob = await res.blob();
    return await new Promise((resolve) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result);
      reader.onerror = () => resolve(null);
      reader.readAsDataURL(blob);
    });
  } catch (err) {
    console.warn("Couldn't load the lining photo for a reorder:", err);
    return null;
  }
}

// An order row's suit_type -> the designer's suit type.
function suitTypeFromRow(rowType) {
  return rowType === "jacket_only" ? "jacketOnly" : rowType === "pants_only" ? "pantsOnly" : rowType === "vest_only" ? "vestOnly" : rowType === "three_piece" ? "threePiece" : "full";
}

// One order row -> a cart item, run through the designers so their own
// rules (options that depend on other choices, a lining photo that's
// missing, a monogram with no text) apply exactly as in the designer.
// Leaves the designers holding this suit; the caller resets them.
async function cartItemFromOrderRow(row) {
  const type = suitTypeFromRow(row.suit_type);
  // "No jacket" / "no pants" here also cover a vest on its own.
  const jacketOnly = isJacketOnlyType(type) || isVestOnlyType(type);
  const pantsOnly = isPantsOnlyType(type) || isVestOnlyType(type);
  const jacket = pantsOnly ? {} : selectionsFromRow(JACKET_CATALOG, row);
  const pants = jacketOnly ? {} : selectionsFromRow(PANTS_CATALOG, row);
  const vest = hasVestInOrder(type) && row.vest ? selectionsFromRow(VEST_CATALOG, row.vest) : null;
  const texts = {
    jacket: row.jacket_monogram_text ? { monogram: row.jacket_monogram_text } : {},
    pants: row.pants_monogram_text ? { monogram: row.pants_monogram_text } : {},
  };
  const liningPhoto = jacket.lining === LINING_UPLOAD_OPTION.name ? await reorderLiningPhoto(row) : null;

  jacketDesigner.resetSelections();
  pantsDesigner.resetSelections();
  vestDesigner.resetSelections();
  applySuitType(type);
  if (liningPhoto) jacketDesigner.setLiningPhoto(liningPhoto);
  jacketDesigner.setTexts(texts.jacket);
  pantsDesigner.setTexts(texts.pants);
  if (!pantsOnly) jacketDesigner.setSelections(jacket);
  if (!jacketOnly) pantsDesigner.setSelections(pants);
  if (vest) vestDesigner.setSelections(vest);

  const missing = []
    .concat(pantsOnly ? [] : jacketDesigner.missingLabels())
    .concat(jacketOnly ? [] : pantsDesigner.missingLabels())
    .concat(vest ? vestDesigner.missingLabels() : []);

  // Measurements: the same fields the Measurements page would ask for now.
  const measurePending = row.measure_type === MEASUREMENTS_PENDING;
  const measurements = { measure_type: row.measure_type === "body" ? "body" : "finished" };
  if (row.jacket_fit) measurements.jacket_fit = row.jacket_fit;
  if (row.pants_fit) measurements.pants_fit = row.pants_fit;
  applyMeasureExtras(measurements);
  let measurementsOk = true;
  activeMeasurements().forEach((m) => {
    const val = parseFloat(row[m.id]);
    if (isNaN(val) || val <= 0 || !measureInRange(m, val)) measurementsOk = false;
    else measurements[m.id] = val;
  });
  Object.assign(measurements, measureExtras());

  const item = {
    type,
    jacket: pantsOnly ? {} : jacketDesigner.getSelections(),
    pants: jacketOnly ? null : pantsDesigner.getSelections(),
    vest: vest ? vestDesigner.getSelections() : null,
    // Still waiting on the customer's measurements: stays that way.
    measurements: measurePending ? { measure_type: MEASUREMENTS_PENDING } : measurements,
    liningPhoto: pantsOnly ? null : jacketDesigner.getLiningPhoto(),
    texts: { jacket: pantsOnly ? {} : jacketDesigner.getTexts(), pants: jacketOnly ? {} : pantsDesigner.getTexts() },
    previewId: null,
  };
  if (!measurementsOk && !measurePending) missing.push("Measurements");
  // Checked again at checkout (collectAndValidateOrderInput) and cleared
  // once the suit is saved from the designer.
  if (missing.length) item.needsReview = missing;
  return item;
}

// Puts the designer back to a blank new suit (the cart is left alone).
function resetDesignerForNewSuit() {
  if (orderMeasureTarget) {
    orderMeasureTarget = null;
    applyOrderMeasureMode();
  }
  jacketDesigner.resetSelections();
  pantsDesigner.resetSelections();
  vestDesigner.resetSelections();
  measureStash = {};
  measureTypeOk = null;
  clearBodyScan();
  applySuitType("full");
  setMeasureMode("finished");
  MEASUREMENTS.forEach((m) => {
    const el = document.getElementById("m_" + m.id);
    if (el) el.value = "";
  });
  pendingCommitIndex = null;
  editingCartIndex = null;
  savedFillDeclined = false;
  wishlistEditingId = null;
  wishlistEditingPreview = null;
}

async function reorderPastOrder(orderId, suitNumber, btn) {
  if (!currentUser || !orderId) return;
  const label = btn ? btn.textContent : "";
  if (btn) { btn.disabled = true; btn.textContent = "Adding..."; }
  try {
    const { data, error } = await getSupabase()
      .from("orders")
      .select("*")
      .eq("user_id", currentUser.id)
      .eq("order_id", orderId)
      .eq("payment_status", "paid")
      .order("suit_number", { ascending: true });
    if (error) throw error;
    const rows = (data || []).filter((r) => !suitNumber || Number(r.suit_number) === suitNumber);
    if (!rows.length) {
      alert("Sorry, that order couldn't be found to reorder.");
      return;
    }
    const items = [];
    for (const row of rows) items.push(await cartItemFromOrderRow(row));
    resetDesignerForNewSuit();
    const firstIndex = cartItems.length;
    items.forEach((item) => cartItems.push(item));
    if (closeAccountOverlay) closeAccountOverlay();
    markDesignStarted();
    renderCartBar();
    updateOrderSummaryUI();
    updateProcessBar();
    const reviewAt = items.findIndex((item) => item.needsReview);
    if (reviewAt !== -1) {
      const n = firstIndex + reviewAt;
      loadCartItemIntoDesigner(n);
      alert(reorderReviewMessage(n, cartItems[n].needsReview));
    } else {
      prefillContactDetails();
      saveDraft();
      goToCheckout();
    }
  } catch (err) {
    console.error("Reorder failed:", err);
    alert("Sorry, something went wrong adding that order to your cart. Please try again.");
  } finally {
    if (btn) { btn.disabled = false; btn.textContent = label; }
  }
}

function reorderReviewMessage(index, missing) {
  const choices = missing.filter((m) => m !== "Measurements");
  const parts = [];
  if (choices.length) parts.push("pick a new " + choices.join(", ") + " (what you chose last time isn't offered anymore)");
  if (missing.indexOf("Measurements") !== -1) parts.push("check your measurements");
  return "Suit " + (index + 1) + " is in your cart with everything filled in as before. Please " + parts.join(" and ") + ", then continue to checkout.";
}

// "Add measurements" on a past order that was paid for before measuring.
function orderMeasureButtonsHtml(o) {
  if (!o.toMeasure || !o.toMeasure.length) return "";
  const id = escapeAttr(o.orderId);
  const many = o.suits.length > 1;
  const btns = o.toMeasure
    .sort((a, b) => a.n - b.n)
    .map((t) => '<button type="button" class="past-order-measure-btn" data-order-measure="' + id + '" data-suit="' + t.n + '" data-type="' + escapeAttr(t.type || "full_suit") + '">Add measurements' + (many ? " for Suit " + t.n : "") + "</button>")
    .join("");
  return '<div class="past-order-measure"><p>We need your measurements to start making ' + (o.toMeasure.length > 1 ? "these suits" : many ? "this suit" : "your suit") + ".</p>" + btns + "</div>";
}

if (pastOrdersList) {
  pastOrdersList.addEventListener("click", (e) => {
    const measureBtn = e.target.closest("[data-order-measure]");
    if (measureBtn) {
      const target = {
        orderId: measureBtn.getAttribute("data-order-measure"),
        suitNumber: Number(measureBtn.getAttribute("data-suit")) || 1,
        rowType: measureBtn.getAttribute("data-type") || "full_suit",
      };
      const go = () => startOrderMeasurements(target);
      if (!designerHasUnsavedWork()) return go();
      openEditSuitConfirm(null, {
        title: "Add your measurements?",
        text: "The suit you're designing isn't in your cart yet, so it will be cleared.",
        confirm: "Yes, continue",
        onConfirm: go,
      });
      return;
    }
    const btn = e.target.closest("[data-reorder]");
    if (!btn) return;
    const orderId = btn.getAttribute("data-reorder");
    const suitNumber = Number(btn.getAttribute("data-suit")) || null;
    const go = () => reorderPastOrder(orderId, suitNumber, btn);
    if (!designerHasUnsavedWork()) return go();
    openEditSuitConfirm(null, {
      title: "Reorder this?",
      text: "The suit you're designing isn't in your cart yet, so it will be cleared.",
      confirm: "Yes, reorder",
      onConfirm: go,
    });
  });
}

// ============================================================
// Shipping updates (supabase/sql/8_shipping_updates.sql and the
// send-shipping-update edge function). Each order's status follows the
// factory's (kute-factory, hourly) and the customer is emailed at each
// step; they see it under Past Orders. The admin's manual status box was
// removed (Daniel, 2026-10-27).
// ============================================================
// In order: each order moves through the factory, comes to the shop for a
// final check, then goes out to the customer. Same keys as the SQL check in
// admin_update_shipping and STATUS_TEXT in send-shipping-update.
const SHIPPING_STATUSES = [
  ["", "Order received"],
  ["sent_to_factory", "Sent to the factory"],
  ["cutting", "Fabric being cut"],
  ["sewing", "Being sewn"],
  ["finishing", "Finishing and quality check"],
  ["factory_shipped", "On its way from the factory"],
  ["final_check", "Final inspection with us"],
  ["shipped", "Shipped to you"],
  ["out_for_delivery", "Out for delivery"],
  ["delivered", "Delivered"],
];
// Tracking numbers are for the parcel to the customer, so they only show
// from "Shipped to you" on.
const SHIPPING_WITH_TRACKING = ["shipped", "out_for_delivery", "delivered"];

function trackingUrl(carrier, number) {
  const n = encodeURIComponent(String(number || "").trim());
  if (!n) return "";
  const c = String(carrier || "").toLowerCase();
  if (c === "ups") return "https://www.ups.com/track?tracknum=" + n;
  if (c === "usps") return "https://tools.usps.com/go/TrackConfirmAction?tLabels=" + n;
  if (c === "fedex") return "https://www.fedex.com/fedextrack/?trknbr=" + n;
  if (c === "dhl") return "https://www.dhl.com/us-en/home/tracking/tracking-express.html?submit=1&tracking-id=" + n;
  return "";
}

// Finished = delivered to the customer, or for pickup from the shop, once
// the suit has reached us (Daniel, 2026-11-13). Finished orders move to
// Past orders, for the admin and the customer alike.
const PICKUP_FINISHED_STATUSES = ["final_check", "shipped", "out_for_delivery", "delivered"];
function orderIsFinished(o) {
  const s = (o && o.shipping_status) || "";
  if (s === "delivered") return true;
  return !!o && o.fulfillment === "pickup" && PICKUP_FINISHED_STATUSES.indexOf(s) !== -1;
}

function shippingLabel(status) {
  const hit = SHIPPING_STATUSES.find((s) => s[0] === (status || ""));
  return hit ? hit[1] : "";
}

// ============================================================
// Estimated delivery (Daniel, 2026-11-27: "add new update to be estimated
// delivery time"). A date range worked out from where the order is now:
//   still at the factory: the factory's finish date (or 14 days after it
//     went to the factory), then 5-8 days to reach us, then 3-6 days to the
//     customer (1-3 days to be ready for pickup);
//   on its way from the factory: 4 days after it left, then 2-5 days on;
//   final inspection with us: 2-5 days from today;
//   shipped to you: 2-5 days after it shipped.
// Never earlier than today, never a Sunday. None once it's out for delivery, delivered, or
// (pickup) at the shop. Days are New York calendar days. The same rules
// are in supabase/functions/send-shipping-update (deliveryEstimate); keep
// the two in step.
// ============================================================
const ETA_TZ = "America/New_York";
function etaDayNumber(d) {
  // Whole days since 1970 for a New York date ("YYYY-MM-DD" or a Date).
  let s = typeof d === "string" && /^\d{4}-\d{2}-\d{2}$/.test(d) ? d : "";
  if (!s) {
    const t = d instanceof Date ? d : new Date(d);
    if (isNaN(t)) return NaN;
    s = new Intl.DateTimeFormat("en-CA", { timeZone: ETA_TZ, year: "numeric", month: "2-digit", day: "2-digit" }).format(t);
  }
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(s);
  return m ? Math.round(Date.UTC(+m[1], +m[2] - 1, +m[3]) / 86400000) : NaN;
}
function deliveryEstimate(o, now) {
  const status = (o && o.shipping_status) || "";
  const pickup = !!o && o.fulfillment === "pickup";
  const today = etaDayNumber(now || new Date());
  const updated = etaDayNumber(o.shipping_updated_at || o.created_at || new Date());
  const keep = (a, b) => [Math.max(a, today), Math.max(b, today + (b - a))];
  let range = null;
  const atFactory = ["", "received", "sent_to_factory", "cutting", "sewing", "finishing"];
  if (atFactory.indexOf(status) !== -1) {
    const due = (o.factory_dates || []).map(etaDayNumber).filter((n) => !isNaN(n));
    const sent = etaDayNumber(o.factory_sent_at || o.created_at || new Date());
    const finish = Math.max(due.length ? Math.max.apply(null, due) : sent + 14, today);
    range = pickup ? [finish + 6, finish + 11] : [finish + 8, finish + 14];
  } else if (status === "factory_shipped") {
    const arrive = Math.max(updated + 4, today + 1);
    range = pickup ? [arrive + 1, arrive + 3] : [arrive + 2, arrive + 5];
  } else if (status === "final_check") {
    if (!pickup) range = [today + 2, today + 5];
  } else if (status === "shipped") {
    if (!pickup) range = keep(updated + 2, updated + 5);
  }
  if (!range || range.some(isNaN)) return null;
  // No Sunday ends: carriers rarely deliver then.
  range = range.map((n) => (new Date(n * 86400000).getUTCDay() === 0 ? n + 1 : n));
  const day = (n) => new Date(n * 86400000).toLocaleDateString("en-US", { timeZone: "UTC", weekday: "short", month: "short", day: "numeric" });
  return { pickup, from: day(range[0]), to: day(range[1]), text: day(range[0]) + " – " + day(range[1]), label: pickup ? "Estimated ready for pickup" : "Estimated delivery" };
}

// Under a customer's past order: "Step 4 of 10: Being sewn", a progress
// bar, and "UPS 1Z999 · Track" once it has shipped. Nothing when the
// shipping columns haven't been added yet (older database).
function shippingLineHtml(row) {
  if (!row || !("shipping_status" in row)) return "";
  if (row.fulfillment === "pickup" && orderIsFinished(row)) {
    return '<div class="past-order-ship"><span class="past-order-step"><b>' + (row.shipping_status === "final_check" ? "Ready for pickup" : "Picked up") + '</b></span>' +
      '<span class="past-order-progress" role="progressbar" aria-valuemin="1" aria-valuemax="1" aria-valuenow="1"><span style="width:100%"></span></span></div>';
  }
  const i = Math.max(0, SHIPPING_STATUSES.findIndex((s) => s[0] === (row.shipping_status || "")));
  const pct = Math.round(((i + 1) / SHIPPING_STATUSES.length) * 100);
  let html =
    '<span class="past-order-step">Step ' + (i + 1) + " of " + SHIPPING_STATUSES.length + ": <b>" + escapeAttr(SHIPPING_STATUSES[i][1]) + "</b></span>" +
    '<span class="past-order-progress" role="progressbar" aria-valuemin="1" aria-valuemax="' + SHIPPING_STATUSES.length + '" aria-valuenow="' + (i + 1) + '"><span style="width:' + pct + '%"></span></span>';
  const eta = deliveryEstimate(row);
  if (eta) html += '<span class="past-order-step past-order-eta">' + eta.label + ": <b>" + escapeAttr(eta.text) + "</b></span>";
  if (row.tracking_number && SHIPPING_WITH_TRACKING.includes(row.shipping_status)) {
    const carrier = row.tracking_carrier && row.tracking_carrier !== "Other" ? row.tracking_carrier + " " : "";
    html += '<span class="past-order-step">' + escapeAttr(carrier + row.tracking_number);
    const url = trackingUrl(row.tracking_carrier, row.tracking_number);
    if (url) html += ' \u00b7 <a href="' + escapeAttr(url) + '" target="_blank" rel="noopener">Track</a>';
    html += "</span>";
  }
  return '<div class="past-order-ship">' + html + "</div>";
}

const adminOrdersList = document.getElementById("adminOrdersList");
const shippingLiveToggle = document.getElementById("shippingLiveToggle");

// Suits paid for before the customer added measurements ("orderId/suitN"),
// from the order-measurements function. They can't go to the factory yet.
var adminMeasurePending = new Set();
async function adminPendingMeasurements() {
  const out = new Set();
  try {
    const headers = Object.assign({ "Content-Type": "application/json", apikey: SUPABASE_ANON_KEY }, await suitImageAuthHeaders());
    const res = await fetch(SUPABASE_URL + "/functions/v1/order-measurements", { method: "POST", headers, body: JSON.stringify({ action: "pending" }) });
    const data = await res.json().catch(() => ({}));
    (data.suits || []).forEach((x) => out.add(x.order_id + "/" + (x.suit_number || 1)));
  } catch (e) {
    console.warn("Couldn't check which suits are waiting for measurements:", e);
  }
  return out;
}
function adminSuitAwaitingMeasurements(orderId, suitNumber) {
  return adminMeasurePending.has(orderId + "/" + (suitNumber || 1));
}
function adminOrderAwaitingMeasurements(orderId) {
  for (const k of adminMeasurePending) if (k.indexOf(orderId + "/") === 0) return true;
  return false;
}

async function loadAdminOrders() {
  if (!adminOrdersList) return;
  adminOrdersList.innerHTML = '<p class="account-section-note">Loading...</p>';
  try {
    const client = getSupabase();
    const [{ data, error }, live, pay, extras, protect, brands, fabrics, pictures, factory, promos, toMeasure, labels, outside, costs] = await Promise.all([
      client.rpc("admin_list_orders"),
      client.rpc("admin_shipping_live"),
      client.rpc("admin_order_payments"),
      client.rpc("admin_order_extras"),
      client.rpc("admin_order_protection"),
      client.rpc("admin_order_brands"),
      client.rpc("admin_order_fabrics"),
      client.rpc("admin_order_pictures"),
      client.rpc("admin_order_factory"),
      client.rpc("admin_order_promos"),
      adminPendingMeasurements(),
      client.rpc("admin_order_labels"),
      // Paid in person, cash or Zelle (supabase/sql/41).
      client.rpc("admin_order_paid_outside"),
      // What the factory charged for each suit (supabase/sql/46).
      client.rpc("admin_order_costs"),
    ]);
    adminMeasurePending = toMeasure;
    if (shippingLiveToggle) shippingLiveToggle.checked = !live.error && live.data === true;
    if (error) {
      console.error("Failed to load orders:", error);
      adminOrdersList.innerHTML = '<p class="account-section-note">Couldn\u2019t load orders right now.</p>';
      return;
    }
    if (!data || !data.length) {
      adminOrdersList.innerHTML = '<p class="account-section-note">No orders yet.</p>';
      return;
    }
    const payments = {};
    if (!pay.error && pay.data) pay.data.forEach((p) => (payments[p.order_id] = p));
    if (!extras.error && extras.data) extras.data.forEach((x) => (payments[x.order_id] = Object.assign({}, payments[x.order_id], x)));
    if (!protect.error && protect.data) protect.data.forEach((x) => (payments[x.order_id] = Object.assign({}, payments[x.order_id], x)));
    if (!brands.error && brands.data) brands.data.forEach((x) => (payments[x.order_id] = Object.assign({}, payments[x.order_id], x)));
    if (!promos.error && promos.data) promos.data.forEach((x) => (payments[x.order_id] = Object.assign({}, payments[x.order_id], x)));
    if (outside && !outside.error && outside.data) outside.data.forEach((x) => (payments[x.order_id] = Object.assign({}, payments[x.order_id], { paid_outside: true })));
    // Shipping labels bought from here (supabase/sql/40, shipping-label), oldest first.
    if (labels && !labels.error && labels.data) labels.data.slice().reverse().forEach((x) => {
      const p = (payments[x.order_id] = Object.assign({}, payments[x.order_id]));
      (p.labels = p.labels || []).push(x);
    });
    // Each suit's fabric(s), suit picture and factory order, shown on its
    // suit card in the order row (supabase/sql/27, 28 and 30).
    const pics = {};
    if (!pictures.error && pictures.data) pictures.data.forEach((x) => (pics[x.order_id + "/" + (x.suit_number || 1)] = x.image_url));
    const facts = {};
    if (!factory.error && factory.data) factory.data.forEach((x) => (facts[x.order_id + "/" + (x.suit_number || 1)] = x));
    const costOf = {};
    if (!costs.error && costs.data) costs.data.forEach((x) => (costOf[x.order_id + "/" + (x.suit_number || 1)] = x));
    if (!fabrics.error && fabrics.data) fabrics.data.forEach((x) => {
      x.cost = costOf[x.order_id + "/" + (x.suit_number || 1)] || null;
      x.image_url = pics[x.order_id + "/" + (x.suit_number || 1)] || null;
      x.factory = facts[x.order_id + "/" + (x.suit_number || 1)] || null;
      const p = (payments[x.order_id] = Object.assign({}, payments[x.order_id]));
      (p.fabrics = p.fabrics || []).push(x);
    });
    // Daniel (2026-11-03): unpaid customer orders (abandoned checkouts) don't
    // show here; they appear once paid. His own no-payment orders and S.W.
    // Atelier requests still show. Only filtered when payments loaded.
    const rowsShown = data.map((o) => Object.assign({}, payments[o.order_id], o))
      .filter((o) => pay.error || !adminAwaitingPayment(o))
      .filter((o) => !adminIsTestAccount(o.customer_email));
    adminOrdersList.innerHTML = "";
    if (!rowsShown.length) {
      adminOrdersList.innerHTML = '<p class="account-section-note">No orders yet.</p>';
      return;
    }
    // Finished orders (delivered, or a pickup order that has reached the
    // shop) leave the list and sit under Past orders (Daniel, 2026-11-13).
    const current = rowsShown.filter((o) => !orderIsFinished(o));
    const past = rowsShown.filter((o) => orderIsFinished(o));
    if (!current.length) adminOrdersList.innerHTML = '<p class="account-section-note">No current orders.</p>';
    current.forEach((o) => adminOrdersList.appendChild(adminOrderRow(o)));
    if (past.length) {
      const box = document.createElement("details");
      box.className = "admin-past-orders";
      box.innerHTML = '<summary><span class="admin-past-title">Past orders</span><span class="admin-past-count"></span><span class="account-collapse-chevron" aria-hidden="true"></span></summary><p class="account-section-note">Delivered, or arrived at the shop for pickup.</p>';
      box.querySelector(".admin-past-count").textContent = String(past.length);
      past.forEach((o) => box.appendChild(adminOrderRow(o)));
      adminOrdersList.appendChild(box);
    }
  } catch (err) {
    console.error(err);
    adminOrdersList.innerHTML = '<p class="account-section-note">Couldn\u2019t load orders right now.</p>';
  }
}

// ---- Admin: fabric search (Daniel, 2026-11-10) ----
// Type the Fabric No. off a swatch label (e.g. DBV5315), a book number
// (26SU127) or a site name (Navy Flannel) and see the matching site fabric:
// photo, customer prices, factory stock and code. Several codes can be typed
// at once (DBV5315 DBV5304). Admin only: factory codes never show to customers.
let fabricSearchStock = null; // { "26SU127.DBV5315": metres } from fabric-stock.json
let fabricSearchStockLoading = null;
function fabricSearchLoadStock() {
  if (fabricSearchStockLoading) return fabricSearchStockLoading;
  fabricSearchStockLoading = (async () => {
    try {
      if (typeof SUPABASE_URL === "undefined" || !SUPABASE_URL) return;
      const res = await fetch(SUPABASE_URL + "/storage/v1/object/public/suit-images/fabric-stock.json?d=" + new Date().toISOString().slice(0, 13));
      if (!res.ok) return;
      fabricSearchStock = (await res.json()).stock || {};
    } catch (e) {
      fabricSearchStock = null;
    }
  })();
  return fabricSearchStockLoading;
}
function fabricSearchKey(s) {
  return String(s || "").toUpperCase().replace(/[^A-Z0-9]/g, "");
}
// Matches every word typed; if nothing has all of them (several codes typed
// at once), any fabric matching one of them.
function fabricSearchMatches(q) {
  const tokens = String(q || "").split(/[\s,;/]+/).map(fabricSearchKey).filter(Boolean);
  if (!tokens.length) return [];
  const opts = JACKET_CATALOG.fabric.options;
  const hay = (o) => fabricSearchKey(o.name) + "|" + fabricSearchKey(o.displayName) + "|" + fabricSearchKey(o.pattern);
  let hits = opts.filter((o) => tokens.every((t) => hay(o).indexOf(t) !== -1));
  if (!hits.length && tokens.length > 1) hits = opts.filter((o) => tokens.some((t) => hay(o).indexOf(t) !== -1));
  const exact = (o) => {
    const parts = o.name.split(".").map(fabricSearchKey);
    return tokens.some((t) => parts.indexOf(t) !== -1 || t === fabricSearchKey(o.displayName)) ? 0 : 1;
  };
  // Several codes: keep the order they were typed in.
  const first = (o) => { const i = tokens.findIndex((t) => hay(o).indexOf(t) !== -1); return i === -1 ? tokens.length : i; };
  return hits.sort((a, b) => exact(a) - exact(b) || first(a) - first(b) || (a.displayName || a.name).localeCompare(b.displayName || b.name));
}
function fabricSearchCard(o) {
  const card = document.createElement("div");
  card.className = "fs-card";
  const photo = document.createElement("button");
  photo.type = "button";
  photo.className = "fs-photo";
  photo.style.backgroundImage = "url('" + o.img + "')";
  photo.setAttribute("aria-label", "See " + (o.displayName || o.name) + " up close");
  photo.addEventListener("click", () => {
    lbSeq = null;
    openLightbox(o.img, o.displayName || o.name, "Fabric", true, o.name, null, "fabric");
  });
  const info = document.createElement("div");
  info.className = "fs-info";
  const name = document.createElement("b");
  name.className = "fs-name";
  name.textContent = o.displayName || o.name;
  const tier = FABRIC_PRICE_TIERS[fabricTierOf(o.name)];
  const price = document.createElement("span");
  price.className = "fs-price";
  price.textContent = "Suit $" + tier.suitUsd + " · Jacket $" + tier.jacketUsd + " · Pants $" + tier.pantsUsd;
  const meta = document.createElement("span");
  meta.className = "fs-meta";
  const m = fabricSearchStock ? fabricSearchStock[o.name] : undefined;
  const lowNote = FABRIC_ALWAYS_SHOW.indexOf(o.name) !== -1 ? "still shown to customers" : "hidden from customers";
  let stock;
  if (typeof m === "number") stock = m < FABRIC_MIN_STOCK_M ? Math.floor(m) + " m at factory, " + lowNote : Math.floor(m) + " m at factory";
  else if (o.outOfStock) stock = "Low stock, " + lowNote;
  else stock = fabricSearchStock ? "Stock unknown" : "Checking stock...";
  meta.textContent = (o.pattern ? o.pattern + " · " : "") + stock;
  if ((typeof m === "number" && m < FABRIC_MIN_STOCK_M) || o.outOfStock) meta.classList.add("fs-low");
  const code = document.createElement("span");
  code.className = "fs-code";
  const parts = o.name.split(".");
  code.textContent = parts.length === 2 ? "Book " + parts[0] + " · Fabric No. " + parts[1] : o.name;
  info.append(name, price, meta, code);
  card.append(photo, info);
  return card;
}
function renderFabricSearch() {
  const input = document.getElementById("fabricSearchInput");
  const box = document.getElementById("fabricSearchResults");
  if (!input || !box) return;
  const q = input.value.trim();
  box.innerHTML = "";
  if (!q) {
    box.innerHTML = '<p class="account-section-note">' + JACKET_CATALOG.fabric.options.length + " fabrics on the site. Type a Fabric No., book number or name.</p>";
    return;
  }
  const hits = fabricSearchMatches(q);
  if (!hits.length) {
    const p = document.createElement("p");
    p.className = "account-section-note";
    p.textContent = "No site fabric matches “" + q + "”. It may be a factory fabric that isn’t on the site.";
    box.appendChild(p);
    return;
  }
  const shown = hits.slice(0, 40);
  shown.forEach((o) => box.appendChild(fabricSearchCard(o)));
  if (hits.length > shown.length) {
    const more = document.createElement("p");
    more.className = "account-section-note";
    more.textContent = "Showing " + shown.length + " of " + hits.length + ". Type more to narrow it down.";
    box.appendChild(more);
  }
}
// "Search by photo": a picture of a swatch label goes to the admin-only
// fabric-label edge function, which reads the Fabric No. (OpenAI), and the
// codes it read are put in the search box. A misread 0/O, 1/I, 5/S, 8/B is
// forgiven when matching against the site's codes.
const FABRIC_LABEL_FN_URL = typeof SUPABASE_URL !== "undefined" && SUPABASE_URL ? SUPABASE_URL + "/functions/v1/fabric-label" : "";
function fabricLabelLoose(s) {
  return fabricSearchKey(s).replace(/O/g, "0").replace(/[IL]/g, "1").replace(/S/g, "5").replace(/B/g, "8").replace(/Z/g, "2");
}
// The site Fabric No. (or book number) each read code stands for.
function fabricLabelToSiteCodes(read) {
  const opts = JACKET_CATALOG.fabric.options;
  const parts = opts.map((o) => o.name.split(".").map(fabricSearchKey));
  const found = [];
  const missing = [];
  read.forEach((code) => {
    const k = fabricSearchKey(code);
    let hit = parts.find((p) => p.indexOf(k) !== -1);
    if (!hit) hit = parts.find((p) => p.some((x) => fabricLabelLoose(x) === fabricLabelLoose(k)));
    if (!hit && k.length >= 5) hit = parts.find((p) => p.some((x) => x.length >= 5 && (x.endsWith(k) || k.endsWith(x))));
    if (hit) {
      const site = hit.find((x) => x === k || fabricLabelLoose(x) === fabricLabelLoose(k)) || hit[hit.length - 1];
      if (found.indexOf(site) === -1) found.push(site);
    } else missing.push(k);
  });
  return { found, missing };
}
function shrinkPhotoForLabel(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error("read"));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error("open"));
      img.onload = () => {
        const scale = Math.min(1, 2000 / Math.max(img.naturalWidth, img.naturalHeight));
        const c = document.createElement("canvas");
        c.width = Math.max(1, Math.round(img.naturalWidth * scale));
        c.height = Math.max(1, Math.round(img.naturalHeight * scale));
        const g = c.getContext("2d");
        g.fillStyle = "#fff";
        g.fillRect(0, 0, c.width, c.height);
        g.drawImage(img, 0, 0, c.width, c.height);
        resolve(c.toDataURL("image/jpeg", 0.88));
      };
      img.src = reader.result;
    };
    reader.readAsDataURL(file);
  });
}
function fabricPhotoSay(text, ok) {
  const el = document.getElementById("fabricSearchPhotoMsg");
  if (!el) return;
  el.hidden = !text;
  el.textContent = text || "";
  el.classList.toggle("promo-ok", !!ok);
}
async function searchFabricByPhoto(file) {
  const btn = document.querySelector(".fs-photo-btn");
  const input = document.getElementById("fabricSearchInput");
  if (!file || !input) return;
  if (!FABRIC_LABEL_FN_URL) return fabricPhotoSay("Photo search isn’t set up on this copy of the site.");
  if (btn) btn.classList.add("fs-busy");
  fabricPhotoSay("Reading the label...", true);
  try {
    const image = await shrinkPhotoForLabel(file);
    const headers = Object.assign({ "Content-Type": "application/json", apikey: SUPABASE_ANON_KEY }, await suitImageAuthHeaders());
    const res = await fetch(FABRIC_LABEL_FN_URL, { method: "POST", headers, body: JSON.stringify({ image }) });
    const r = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(r.error || "error " + res.status);
    const read = (r.fabricNumbers || []).concat(r.fabricNumbers && r.fabricNumbers.length ? [] : r.otherNumbers || []);
    if (!read.length) {
      fabricPhotoSay("Couldn’t find a Fabric No. in that photo. Try closer, with the label flat and in focus.");
      return;
    }
    const { found, missing } = fabricLabelToSiteCodes(read);
    input.value = (found.length ? found : missing).join(" ");
    renderFabricSearch();
    let msg = "Read from photo: " + read.join(", ") + ".";
    if (found.length && missing.length) msg += " Not on the site: " + missing.join(", ") + ".";
    fabricPhotoSay(msg, true);
  } catch (e) {
    console.error(e);
    fabricPhotoSay("Couldn’t read the photo right now (" + e.message + "). Type the code instead.");
  } finally {
    if (btn) btn.classList.remove("fs-busy");
  }
}
(function () {
  const input = document.getElementById("fabricSearchInput");
  const section = document.getElementById("adminFabricSearchSection");
  if (!input || !section) return;
  input.addEventListener("input", () => { fabricPhotoSay(""); renderFabricSearch(); });
  const photo = document.getElementById("fabricSearchPhoto");
  if (photo) photo.addEventListener("change", () => { const f = photo.files && photo.files[0]; photo.value = ""; searchFabricByPhoto(f); });
  section.addEventListener("toggle", () => {
    if (!section.open) return;
    renderFabricSearch();
    fabricSearchLoadStock().then(renderFabricSearch);
    if (window.matchMedia && window.matchMedia("(pointer:fine)").matches) input.focus();
  });
})();

// ---- Admin: Customer Pictures (Daniel, 2026-11-18) ----
// Customers' latest suit pictures (generate-suit-image admin_previews), each
// with Redraw: ONE new picture drawn into the same preview, so the
// customer's cart and My Designs show it (preview_redraw, admin only).
async function renderAdminPictures() {
  const box = document.getElementById("adminPicturesList");
  if (!box) return;
  box.textContent = "Loading\u2026";
  let r;
  try { r = await callSuitImageFn({ admin_previews: true }); } catch (e) { r = null; }
  if (!r || !r.ok || !r.data || !Array.isArray(r.data.previews)) { box.textContent = "Couldn\u2019t load pictures. Try again."; return; }
  box.innerHTML = "";
  if (!r.data.previews.length) { box.textContent = "No customer pictures yet."; return; }
  r.data.previews.forEach((p) => {
    const card = document.createElement("div");
    card.className = "fs-card ap-card";
    const img = document.createElement(p.image_url ? "a" : "div");
    img.className = "fs-photo ap-photo";
    if (p.image_url) { img.href = p.image_url; img.target = "_blank"; img.rel = "noopener"; img.style.backgroundImage = "url('" + p.image_url + "')"; }
    const info = document.createElement("div");
    info.className = "fs-info";
    const when = new Date(p.created_at).toLocaleString([], { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
    const name = document.createElement("span"); name.className = "fs-name"; name.textContent = p.customer || "Customer";
    const meta = document.createElement("span"); meta.className = "fs-meta"; meta.textContent = (p.fabric ? p.fabric + " \u00b7 " : "") + when;
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "btn-ghost ap-redraw";
    const idle = p.status === "pending" ? "Drawing\u2026" : p.status === "failed" ? "Draw again" : "Redraw";
    btn.textContent = idle;
    btn.disabled = p.status === "pending";
    // Cancel while it draws (Daniel 2026-11-29): no new picture, the old
    // one stays. A drawing already sent is still billed.
    const cancelBtn = document.createElement("button");
    cancelBtn.type = "button";
    cancelBtn.className = "btn-ghost ap-cancel";
    cancelBtn.textContent = "Cancel redraw";
    cancelBtn.hidden = p.status !== "pending";
    let stopped = false;
    cancelBtn.addEventListener("click", () => {
      stopped = true;
      cancelBtn.hidden = true;
      callSuitImageFn({ preview_cancel: p.id }).catch(() => {});
      btn.disabled = false;
      btn.textContent = p.image_url ? "Cancelled, old picture kept. Redraw" : "Cancelled. Draw again";
    });
    btn.addEventListener("click", async () => {
      btn.disabled = true;
      btn.textContent = "Drawing\u2026 (a few minutes)";
      stopped = false;
      const start = await callSuitImageFn({ preview_redraw: p.id }).catch(() => null);
      if (stopped) return;
      if (!start || !start.data || !start.data.preview_id) { btn.disabled = false; btn.textContent = "Couldn\u2019t start. Try again"; return; }
      cancelBtn.hidden = false;
      const res = await pollSuitImage({ preview_check: p.id }, () => !stopped && document.body.contains(btn));
      if (stopped) return;
      cancelBtn.hidden = true;
      if (res && res.status === "done" && res.url) {
        img.style.backgroundImage = "url('" + res.url + "')";
        if (img.tagName === "A") img.href = res.url;
        btn.textContent = "New picture ready";
      } else {
        btn.disabled = false;
        btn.textContent = "Didn\u2019t finish. Draw again";
      }
    });
    info.append(name, meta, btn, cancelBtn);
    card.append(img, info);
    box.appendChild(card);
  });
}
(function () {
  const section = document.getElementById("adminPicturesSection");
  if (section) section.addEventListener("toggle", () => { if (section.open) renderAdminPictures(); });
})();

// ---- Admin: Measure a Client (Daniel, 2026-11-17) ----
// Daniel measures a client in person and types the numbers here. They go
// straight into that client's saved measurements (order-measurements
// function, admin only), so the client's cart and next suits use them.
// Same fields, limits and "body or fitted?" check as My Account. Typing is
// kept on this phone per client until it's saved, and saves itself a moment
// after typing stops. The admin's own profile is never touched.
const MC_DRAFT_KEY = "scottSuitsClientMeasDraft";
let mcClient = null; // { id, email, name, measurements }
let mcMode = "finished";
// The factory fit saved with body measurements ("Slim" from the checker).
let mcFits = {};
let mcSaveTimer = null;
let mcTypeOk = null;
async function mcCall(payload) {
  const headers = Object.assign({ "Content-Type": "application/json", apikey: SUPABASE_ANON_KEY }, await suitImageAuthHeaders());
  const res = await fetch(SUPABASE_URL + "/functions/v1/order-measurements", { method: "POST", headers, body: JSON.stringify(payload) });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || data.error) throw new Error(data.error || "Couldn't reach the server (" + res.status + ")");
  return data;
}
function mcSay(id, text) {
  const el = document.getElementById(id);
  if (el) (text ? showAccountStatus(el, text) : hideAccountStatus(el));
}
function mcReadDraft(clientId) {
  try {
    const d = JSON.parse(localStorage.getItem(MC_DRAFT_KEY) || "null");
    if (!d || d.clientId !== clientId || !d.values) return null;
    if (Date.now() - (d.savedAt || 0) > 60 * 24 * 3600 * 1000) return null;
    return d;
  } catch (e) {
    return null;
  }
}
// "Clear warnings" (Daniel, 2026-12-09): amber "looks unusual" notes
// Daniel has checked can be cleared for that client. Kept on this phone
// per client and per number: change the number and its check comes back.
// Red notes (hard limits) can't be cleared, those numbers never save.
const MC_DISMISS_KEY = "scottSuitsClientMeasCleared";
function mcDismissedAll() {
  try {
    return JSON.parse(localStorage.getItem(MC_DISMISS_KEY) || "{}") || {};
  } catch (e) {
    return {};
  }
}
function mcDismissed() {
  return (mcClient && mcDismissedAll()[mcClient.id]) || {};
}
function mcSetDismissed(map) {
  if (!mcClient) return;
  const all = mcDismissedAll();
  if (Object.keys(map).length) all[mcClient.id] = map;
  else delete all[mcClient.id];
  try {
    localStorage.setItem(MC_DISMISS_KEY, JSON.stringify(all));
  } catch (e) {
    // storage unavailable: cleared for this visit only
  }
}
function mcIsDismissed(id, val) {
  const d = mcDismissed()[id];
  return d !== undefined && parseFloat(d) === parseFloat(val);
}
function mcClearDraft() {
  try {
    localStorage.removeItem(MC_DRAFT_KEY);
  } catch (e) {
    // ignore
  }
}
function mcKeepDraft() {
  if (!mcClient) return;
  const values = {};
  MEASUREMENTS.forEach((m) => {
    const el = document.getElementById("cm_" + m.id);
    if (el && el.value !== "") values[m.id] = el.value;
  });
  if (mcMode === "body") Object.assign(values, mcFits);
  try {
    localStorage.setItem(MC_DRAFT_KEY, JSON.stringify({ clientId: mcClient.id, savedAt: Date.now(), mode: mcMode, values }));
  } catch (e) {
    // storage unavailable: the account save still runs
  }
}
function mcCollect() {
  const values = {};
  MEASUREMENTS.forEach((m) => {
    const el = document.getElementById("cm_" + m.id);
    const val = el ? parseFloat(el.value) : NaN;
    if (!isNaN(val) && val > 0) values[m.id] = val;
  });
  if (Object.keys(values).length) {
    values.measure_type = mcMode;
    if (mcMode === "body") Object.assign(values, mcFits);
  }
  return values;
}
function mcRenderGrid(values, mode) {
  const grid = document.getElementById("mcGrid");
  if (!grid) return;
  mcMode = mode || (values && values.measure_type === "body" ? "body" : "finished");
  grid.innerHTML = "";
  const pick = document.createElement("div");
  pick.className = "measure-mode-pick profile-measure-mode";
  [["finished", "Finished suit sizes"], ["body", "Body measurements"]].forEach(([key, label]) => {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "measure-mode-btn profile-mode-btn" + (key === mcMode ? " active" : "");
    b.setAttribute("aria-pressed", key === mcMode ? "true" : "false");
    b.innerHTML = "<b>" + label + "</b>";
    b.addEventListener("click", () => {
      if (key === mcMode) return;
      mcRenderGrid(Object.assign({}, (mcClient && mcClient.measurements) || {}, mcCollect()), key);
      mcKeepDraft();
    });
    pick.appendChild(b);
  });
  grid.appendChild(pick);
  // Height and weight as in My Account; every other number in the same
  // numbered list as the "At the tailor" page (Daniel, 2026-11-17): name,
  // bold instruction, box + cm, red/amber check under it.
  MEASUREMENTS.filter((m) => m.part === "body").forEach((m) => {
    const field = document.createElement("div");
    field.className = "measure-field measure-field-body" + (m.id === "height" ? " measure-field-wide" : "");
    field.innerHTML = '<label for="cm_' + m.id + '">' + m.label + "</label>" + measureInputHtml("cm_", m);
    bindBodyMeasure(field, "cm_", m);
    bindMeasureRange(field, "cm_", m);
    grid.appendChild(field);
  });
  const sheet = document.createElement("div");
  sheet.className = "tc-sheet mc-sheet";
  sheet.innerHTML = '<p class="tc-title">' + (mcMode === "body" ? "Body measurements" : "Finished suit sizes") + "</p>" +
    '<p class="tc-note">' + (mcMode === "body"
      ? "Measured around the body. <b>The factory adds room for the fit.</b> <b>All in centimeters.</b>"
      : "How the suit should fit. <b>Finished suit sizes, not tight body measurements.</b> <b>All in centimeters.</b> The factory adds nothing.") + "</p>";
  // "Fix just these" (Daniel, 2026-11-18): hides every box without a red or
  // amber note, so only the flagged numbers are left to correct. The set
  // stays put while typing; tapping again shows them all.
  const fixBar = document.createElement("div");
  fixBar.className = "mc-fixbar";
  fixBar.hidden = true;
  const fixCount = document.createElement("span");
  const fixBtn = document.createElement("button");
  fixBtn.type = "button";
  fixBtn.className = "mc-fix-btn";
  const clearBtn = document.createElement("button");
  clearBtn.type = "button";
  clearBtn.className = "mc-fix-btn mc-clear-btn";
  const btns = document.createElement("span");
  btns.className = "mc-fix-btns";
  btns.append(fixBtn, clearBtn);
  fixBar.append(fixCount, btns);
  const list = document.createElement("ol");
  list.className = "tailor-checklist-list tc-list";
  sheet.append(fixBar, list);
  grid.appendChild(sheet);
  const flaggedItems = () => Array.from(list.querySelectorAll(".tailor-checklist-item")).filter((li) => {
    const w = li.querySelector(".tc-warn");
    return w && !w.hidden;
  });
  // Every amber note showing on the page (height and weight included).
  const amberWarns = () => Array.from(grid.querySelectorAll(".tc-warn:not(.tc-warn-hard), .measure-field-error.measure-field-warn")).filter((w) => !w.hidden);
  const fixSync = () => {
    const on = list.classList.contains("only-flagged");
    const n = flaggedItems().length;
    const amber = amberWarns().length;
    const cleared = Object.keys(mcDismissed()).length;
    fixBar.hidden = !on && !n && !amber && !cleared;
    fixCount.textContent = on ? "Showing the flagged numbers only."
      : n ? n + (n === 1 ? " number looks off." : " numbers look off.")
      : amber ? "Height or weight looks off." : "Warnings cleared.";
    fixBtn.textContent = on ? "Show all" : "Fix just these";
    fixBtn.hidden = !on && !n;
    clearBtn.hidden = !amber && !cleared;
    clearBtn.textContent = amber ? "Clear warnings" : "Show warnings";
  };
  clearBtn.addEventListener("click", () => {
    const map = mcDismissed();
    const clearing = amberWarns().length > 0;
    if (clearing) {
      MEASUREMENTS.forEach((m) => {
        const el = document.getElementById("cm_" + m.id);
        const v = el ? parseFloat(el.value) : NaN;
        if (isNaN(v)) return;
        const issue = measureIssue(m, v, measureFieldGetter("cm_"));
        if (issue && !issue.hard) map[m.id] = v;
      });
      mcSetDismissed(map);
    } else mcSetDismissed({});
    if (list.classList.contains("only-flagged") && !list.querySelector(".mc-flagged .tc-warn-hard")) {
      list.classList.remove("only-flagged");
    }
    grid.querySelectorAll("input").forEach((o) => { if (o.value && o.measureCheck) o.measureCheck(true); });
    fixSync();
    mcSay("mcMsg", !clearing ? "Warnings showing again."
      : flaggedItems().length ? "Warnings cleared. Numbers in red are outside the limits and can't be saved."
      : "Warnings cleared for " + (mcClient.name || mcClient.email) + ". Change a number and it's checked again.");
  });
  fixBtn.addEventListener("click", () => {
    const on = !list.classList.contains("only-flagged");
    list.querySelectorAll(".tailor-checklist-item").forEach((li) => li.classList.remove("mc-flagged"));
    if (on) flaggedItems().forEach((li) => li.classList.add("mc-flagged"));
    list.classList.toggle("only-flagged", on);
    fixSync();
    const first = on && list.querySelector(".mc-flagged .tc-input");
    if (first) first.focus({ preventScroll: true });
    fixBar.scrollIntoView({ behavior: "smooth", block: "start" });
  });
  grid.addEventListener("focusout", () => setTimeout(fixSync, 0));
  const extraTips = {
    crotch: "FULL crotch of the suit pants, snug, NOT baggy: front of the waistband, between the legs, to the back",
    body_sleeve: "Shoulder edge to the big knuckle of the middle finger, take away 4 cm",
  };
  let lastPart = null;
  let n = 0;
  MEASUREMENTS.forEach((m) => {
    if (m.factoryOptional || m.part === "body") return;
    if ((m.mode || "finished") !== mcMode) return;
    if (m.part !== lastPart) {
      const h = document.createElement("li");
      h.className = "tailor-checklist-part";
      h.textContent = measurePartHeading(m.part);
      list.appendChild(h);
      lastPart = m.part;
    }
    n++;
    const li = document.createElement("li");
    li.className = "tailor-checklist-item";
    const num = document.createElement("span");
    num.className = "tc-num";
    num.textContent = String(n);
    const name = document.createElement("span");
    name.className = "tailor-checklist-name";
    const label = m.id === "back_jacket" ? "Jacket Length" : m.label;
    name.textContent = label + ":";
    const how = m.hint || (typeof MEAS_WIZ_HINTS !== "undefined" && MEAS_WIZ_HINTS[m.id]);
    const tip = String(extraTips[m.id] || how || "").trim().replace(/\.$/, "");
    if (tip) {
      const hint = document.createElement("small");
      hint.textContent = tip;
      name.appendChild(hint);
    }
    const field = document.createElement("label");
    field.className = "tc-field";
    const box = document.createElement("input");
    box.type = "text";
    box.inputMode = "decimal";
    box.className = "tc-input";
    box.id = "cm_" + m.id;
    box.setAttribute("aria-label", label + " in " + (m.unit || "cm"));
    const cap = document.createElement("span");
    cap.className = "measure-cap";
    cap.textContent = measureCapText(m, m.unit);
    field.append(box, document.createTextNode(m.unit || "cm"), cap);
    const warn = document.createElement("p");
    warn.className = "tc-warn";
    warn.hidden = true;
    const check = (strict) => {
      const v = parseFloat(box.value);
      let issue = isNaN(v) ? null : measureIssue(m, v, measureFieldGetter("cm_"));
      if (issue && !issue.hard && mcIsDismissed(m.id, v)) issue = null;
      if (issue && !strict && warn.hidden) return;
      warn.hidden = !issue;
      if (issue) warn.textContent = issue.text;
      warn.classList.toggle("tc-warn-hard", !!issue && issue.hard);
      fixSync();
    };
    box.measureCheck = check;
    box.addEventListener("input", () => {
      const v = box.value.replace(",", ".").replace(/[^0-9.]/g, "");
      if (v !== box.value) box.value = v;
      check(false);
    });
    const recheckAll = () => {
      check(true);
      list.querySelectorAll(".tc-input").forEach((o) => { if (o !== box && o.value && o.measureCheck) o.measureCheck(true); });
    };
    const autoDouble = () => measureAutoDouble(box, m, measureFieldGetter("cm_"), li, recheckAll);
    box.addEventListener("change", (e) => { if (e.isTrusted) autoDouble(); check(true); });
    box.addEventListener("blur", () => {
      autoDouble();
      recheckAll();
    });
    li.append(num, name, field, warn);
    list.appendChild(li);
  });
  if (values) {
    MEASUREMENTS.forEach((m) => {
      const el = document.getElementById("cm_" + m.id);
      if (el && values[m.id] !== undefined && values[m.id] !== null) el.value = values[m.id];
    });
    grid.querySelectorAll("input").forEach((o) => { if (o.value && o.measureCheck) o.measureCheck(true); });
  }
  fixSync();
  mcCheckRefresh();
}
async function mcSave(manual) {
  clearTimeout(mcSaveTimer);
  mcSaveTimer = null;
  if (!mcClient) return;
  const client = mcClient;
  const values = mcCollect();
  const get = measureValuesGetter(Object.assign({}, values));
  const bad = MEASUREMENTS.filter((m) => values[m.id] !== undefined && !measureHardOk(m, values[m.id], get));
  bad.forEach((m) => {
    delete values[m.id];
    const el = document.getElementById("cm_" + m.id);
    if (el && el.measureCheck) el.measureCheck(true);
  });
  if (!MEASUREMENTS.some((m) => values[m.id] !== undefined)) {
    if (manual) mcSay("mcMsg", bad.length ? "Fix the numbers marked in red first." : "Type at least one measurement first.");
    return;
  }
  mcSay("mcMsg", "Saving...");
  try {
    const data = await mcCall({ action: "save_client", user_id: client.id, measurements: values });
    if (mcClient !== client) return;
    client.measurements = data.measurements || client.measurements;
    if (!bad.length) mcClearDraft();
    const who = client.name || client.email;
    mcSay("mcMsg", bad.length
      ? "Saved to " + who + "'s account, except: " + bad.map(measurePartLabel).join(", ") + " (looks off, kept on this phone)."
      : "Saved to " + who + "'s account.");
  } catch (e) {
    mcSay("mcMsg", "Not saved yet (kept on this phone): " + e.message);
  }
}
function mcOpen(c) {
  mcClient = c;
  mcTypeOk = null;
  mcCheckReset();
  const draft = mcReadDraft(c.id);
  mcFits = {};
  ["jacket_fit", "pants_fit"].forEach((k) => {
    const f = (draft && draft.values[k]) || (c.measurements && c.measurements[k]);
    if (f) mcFits[k] = f;
  });
  mcRenderGrid(withVestFromJacket(Object.assign({}, c.measurements || {}, draft ? draft.values : {})), draft && draft.mode);
  document.getElementById("mcWhoName").textContent = c.name || "No name";
  document.getElementById("mcWhoEmail").textContent = c.email;
  document.getElementById("mcWhoCreated").textContent = mcCreatedText(c);
  document.getElementById("mcFind").hidden = true;
  document.getElementById("mcPanel").hidden = false;
  mcSay("mcFindMsg", "");
  const status = mcMeasureStatus(c.measurements);
  mcSay("mcMsg", draft ? "Unsaved numbers from this phone are filled in. They save when you type or tap Save." : status === "full" ? "Their saved measurements are filled in. Change any number and it saves." : status === "partial" ? "Some measurements are saved. Fill in the missing ones and they save as you type." : "No measurements saved yet.");
}
// "full" when every measurement the factory needs for the client's saved
// mode (finished or body, plus height and weight) is filled, "partial"
// when only some are, "none" when nothing is saved (Daniel, 2026-11-17).
function mcMeasureStatus(meas) {
  if (!meas) return "none";
  meas = withVestFromJacket(meas);
  const mode = meas.measure_type === "body" ? "body" : "finished";
  const filled = (m) => meas[m.id] != null && meas[m.id] !== "";
  if (!MEASUREMENTS.some(filled)) return "none";
  const needed = MEASUREMENTS.filter((m) => !m.factoryOptional && (m.part === "body" || (m.mode || "finished") === mode));
  return needed.every(filled) ? "full" : "partial";
}
let mcSearchTimer = null;
// Every account, 20 at a time with "Show more" (Daniel, 2026-11-17: "go
// through every single account created"). Test accounts are left out by
// the server (isTestAccount in order-measurements).
// When the client's account was made, shown everywhere a client is picked
// (Daniel, 2026-12-24).
function mcCreatedText(c) {
  const d = new Date(c.created || NaN);
  if (isNaN(d)) return "";
  return "Created " + d.toLocaleString("en-US", { month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit" });
}
function mcClientButton(c, onPick) {
  const b = document.createElement("button");
  b.type = "button";
  const status = mcMeasureStatus(c.measurements);
  const has = status !== "none";
  // Daniel (2026-11-17): clients who already have measurements in bold.
  b.className = "mc-client" + (has ? " mc-has" : "");
  const name = document.createElement("b");
  name.textContent = c.name || c.email;
  const sub = document.createElement("span");
  if (c.name) sub.append(c.email + " \u00b7 ");
  const tag = document.createElement(has ? "strong" : "span");
  tag.textContent = status === "full" ? "Full measurements" : status === "partial" ? "Partial measurements" : "No measurements yet";
  sub.appendChild(tag);
  b.append(name, sub);
  const made = mcCreatedText(c);
  if (made) b.appendChild(Object.assign(document.createElement("span"), { textContent: made }));
  b.addEventListener("click", () => (onPick || mcOpen)(c));
  return b;
}
// The same client list serves Measure a Client and Design a Suit for a
// Client (Daniel, 2026-11-18); each has its own search box and list.
const MC_LIST = { input: "mcSearch", box: "mcResults", msg: "mcFindMsg", pick: (c) => mcOpen(c), seq: 0 };
async function mcSearch(more, list) {
  const L = list && list.input ? list : MC_LIST;
  more = more === true;
  const input = document.getElementById(L.input);
  const box = document.getElementById(L.box);
  if (!input || !box) return;
  const seq = more ? L.seq : ++L.seq;
  const q = input.value.trim();
  const moreBtn = box.querySelector(".mc-more");
  const offset = more ? box.querySelectorAll(".mc-client").length : 0;
  if (more && moreBtn) {
    moreBtn.disabled = true;
    moreBtn.textContent = "Loading...";
  } else {
    box.innerHTML = '<p class="account-section-note">Searching...</p>';
  }
  try {
    const data = await mcCall({ action: "find_clients", q, offset });
    if (seq !== L.seq) return;
    const list = data.clients || [];
    if (!more) {
      box.innerHTML = "";
      if (!list.length) {
        box.innerHTML = '<p class="account-section-note">No account found. ' + (L === MC_LIST ? "Make one below." : "Make one under Measure a Client.") + "</p>";
        return;
      }
      const total = data.total || list.length;
      box.appendChild(Object.assign(document.createElement("p"), {
        className: "account-section-note mc-count",
        textContent: q ? total + (total === 1 ? " match" : " matches") + ", newest first:" : "All accounts (" + total + "), newest first:",
      }));
    }
    if (moreBtn) moreBtn.remove();
    list.forEach((c) => box.appendChild(mcClientButton(c, L.pick)));
    if (data.more) {
      const b = document.createElement("button");
      b.type = "button";
      b.className = "btn-ghost mc-more";
      b.textContent = "Show more";
      b.addEventListener("click", () => mcSearch(true, L));
      box.appendChild(b);
    }
  } catch (e) {
    if (seq !== L.seq) return;
    if (more && moreBtn) {
      moreBtn.disabled = false;
      moreBtn.textContent = "Show more";
    } else box.innerHTML = "";
    mcSay(L.msg, "Couldn't search: " + e.message);
  }
}
(function initMeasureClient() {
  const section = document.getElementById("adminMeasureClientSection");
  if (!section) return;
  const input = document.getElementById("mcSearch");
  const grid = document.getElementById("mcGrid");
  input.addEventListener("input", () => {
    clearTimeout(mcSearchTimer);
    mcSearchTimer = setTimeout(mcSearch, 300);
  });
  section.addEventListener("toggle", () => {
    if (section.open && !mcClient) mcSearch();
  });
  document.getElementById("mcChangeBtn").addEventListener("click", () => {
    if (mcSaveTimer) mcSave(false);
    mcClient = null;
    document.getElementById("mcPanel").hidden = true;
    document.getElementById("mcFind").hidden = false;
    mcSay("mcMsg", "");
    mcSearch();
  });
  document.getElementById("mcSaveBtn").addEventListener("click", () => mcSave(true));
  const newForm = document.getElementById("mcNewForm");
  document.getElementById("mcNewLink").addEventListener("click", () => {
    newForm.hidden = !newForm.hidden;
    if (!newForm.hidden) {
      const q = input.value.trim();
      if (q.indexOf("@") > 0) document.getElementById("mcNewEmail").value = q;
      else if (q) document.getElementById("mcNewName").value = q;
    }
  });
  newForm.addEventListener("submit", async (e) => {
    e.preventDefault();
    const btn = document.getElementById("mcNewBtn");
    btn.disabled = true;
    mcSay("mcFindMsg", "");
    try {
      const data = await mcCall({
        action: "create_client",
        email: document.getElementById("mcNewEmail").value.trim(),
        full_name: document.getElementById("mcNewName").value.trim(),
      });
      newForm.hidden = true;
      newForm.reset();
      mcOpen(data.client);
    } catch (err) {
      mcSay("mcFindMsg", err.message);
    } finally {
      btn.disabled = false;
    }
  });
  const typed = (e) => {
    if (!e.target || !e.target.closest("input, select")) return;
    mcKeepDraft();
    clearTimeout(mcSaveTimer);
    mcSaveTimer = setTimeout(() => mcSave(false), 1500);
  };
  grid.addEventListener("input", typed);
  grid.addEventListener("change", typed);
  // The checker changed the fit (no box on the page): save it too.
  grid.addEventListener("mcfit", () => {
    mcKeepDraft();
    clearTimeout(mcSaveTimer);
    mcSaveTimer = setTimeout(() => mcSave(false), 1500);
  });
  // Body vs fitted mix-up, checked when a box is left.
  let mixTimer = null;
  grid.addEventListener("focusout", () => {
    clearTimeout(mixTimer);
    mixTimer = setTimeout(() => {
      if (!mcClient || document.getElementById("measTypeAsk")) return;
      const r = measureTypeAskNeeded(measureFieldGetter("cm_"), mcMode, mcTypeOk);
      if (!r) return;
      askMeasureType(r, mcMode, (pick) => {
        if (pick === mcMode) {
          mcTypeOk = { mode: pick, score: r.score };
          return;
        }
        const now = mcCollect();
        mcRenderGrid(Object.assign({}, (mcClient && mcClient.measurements) || {}, now, measureTypeConvert(now, pick)), pick);
        mcTypeOk = { mode: pick, score: 99 };
        mcKeepDraft();
        clearTimeout(mcSaveTimer);
        mcSaveTimer = setTimeout(() => mcSave(false), 600);
      });
    }, 350);
  });
  window.addEventListener("pagehide", () => {
    if (mcSaveTimer) mcSave(false);
  });
})();

// Measure a Client > "Check these numbers" (Daniel, 2026-12-22): the factory
// check plus a suggested number for each thing it finds
// (suggestMeasurements). "Use" types the number into the client's box, so it
// saves like typing it; every change has an Undo. Once opened it stays up to
// date while the numbers change.
var mcCheckRefresh = function () {};
var mcCheckReset = function () {};
(function initMeasureClientCheck() {
  const btn = document.getElementById("mcCheckBtn");
  const box = document.getElementById("mcCheck");
  const grid = document.getElementById("mcGrid");
  if (!btn || !box || !grid) return;
  let open = false;
  let undo = []; // [{ text, back: { id: value } }], newest last
  let timer = null;
  const el = (tag, cls, text) => {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text) n.textContent = text;
    return n;
  };
  const small = (cls, text, on) => {
    const b = el("button", "mc-fix-btn " + cls, text);
    b.type = "button";
    b.addEventListener("click", on);
    return b;
  };
  // Which garments to check: only the ones with a number in them.
  function suitType(v) {
    const has = (part) => MEASUREMENTS.some((m) => m.part === part && !m.factoryOptional && (m.mode || "finished") === mcMode && v[m.id] !== undefined);
    const j = has("jacket"), p = has("pants");
    return j && p ? "full" : j ? "jacketOnly" : p ? "pantsOnly" : null;
  }
  function put(changes) {
    // A fit isn't a box on the page: keep it, and let the save pick it up.
    ["jacket_fit", "pants_fit"].forEach((k) => {
      if (!(k in changes)) return;
      if (changes[k]) mcFits[k] = changes[k];
      else mcFits[k] = "Regular";
      grid.dispatchEvent(new Event("mcfit"));
    });
    Object.keys(changes).forEach((id) => {
      const g = document.getElementById("cm_" + id);
      if (!g) return;
      g.value = changes[id];
      g.dispatchEvent(new Event("input", { bubbles: true }));
      g.dispatchEvent(new Event("change", { bubbles: true }));
    });
    grid.querySelectorAll("input").forEach((o) => { if (o.value && o.measureCheck) o.measureCheck(true); });
    grid.dispatchEvent(new Event("focusout"));
  }
  function use(list) {
    const now = mcCollect();
    const to = {};
    list.forEach((f) => { to[f.fit || f.id] = f.to; });
    // Vest sizes that were worked out from the jacket follow it.
    VEST_FROM_JACKET.forEach(([vest, jacket, diff]) => {
      if (to[jacket] === undefined || now[vest] === undefined) return;
      if (now[vest] === Math.round((now[jacket] + diff) * 2) / 2) to[vest] = Math.round((to[jacket] + diff) * 2) / 2;
    });
    const back = {};
    Object.keys(to).forEach((id) => { back[id] = now[id]; });
    undo.push({ text: list.map((f) => f.label + " " + f.from + " → " + f.to).join(", "), back });
    put(to);
    render();
  }
  function row(f, cls) {
    const li = el("li", "mc-check-row " + (cls || ""));
    const t = el("div", "mc-check-text");
    const b = el("b", "", f.label + ": " + f.from + " → " + f.to + (f.fit ? "" : " cm"));
    t.append(b, el("span", "", f.why));
    li.append(t, small("", "Use " + f.to, () => use([f])));
    return li;
  }
  // Body numbers: what the factory adds and the suit that comes out.
  function made(v) {
    const f = factoryFinished(v, v.jacket_fit, v.pants_fit);
    const rows = Object.keys(MEASURE_TYPE_MAP).filter((id) => f[id] !== undefined);
    if (!rows.length) return;
    box.appendChild(el("h4", "mc-check-title", "What the factory will make"));
    const has = (part) => MEASUREMENTS.some((m) => rows.indexOf(m.id) >= 0 && m.part === part);
    box.appendChild(el("p", "mc-check-note", [has("jacket") && "Jacket: " + (v.jacket_fit || "Regular") + " fit", has("pants") && "Pants: " + (v.pants_fit || "Regular") + " fit"].filter(Boolean).join(". ") + ". In cm. Bicep is within about 2. Knee, cuff and sleeve opening are the factory's choice."));
    const t = el("table", "mc-check-made");
    const tr = (cells, tag) => {
      const n = el("tr");
      cells.forEach((c) => n.appendChild(el(tag, "", String(c))));
      return n;
    };
    const head = el("thead");
    head.appendChild(tr(["", "Body", "Adds", "Suit"], "th"));
    const body = el("tbody");
    rows.forEach((id) => {
      const b = v[MEASURE_TYPE_MAP[id]];
      body.appendChild(tr([measurePartLabel(MEASUREMENTS.find((m) => m.id === id)), b, "+" + r1(f[id] - b), f[id]], "td"));
    });
    t.append(head, body);
    box.appendChild(t);
  }
  function render() {
    if (!open || !mcClient) return;
    box.innerHTML = "";
    const v = mcCollect();
    const type = suitType(v);
    if (!type) {
      box.appendChild(el("p", "mc-check-head", "Type some measurements first."));
      return;
    }
    const r = suggestMeasurements(v, type, mcMode);
    const n = r.fixes.length + r.checks.length;
    const what = type === "jacketOnly" ? "Jacket only. " : type === "pantsOnly" ? "Pants only. " : "";
    box.appendChild(el("p", "mc-check-head" + (n ? "" : " mc-check-ok"), what + (n ? n + (n === 1 ? " thing" : " things") + " to look at." : "✓ All checks pass.")));
    if (undo.length) {
      const last = undo[undo.length - 1];
      const u = el("div", "mc-check-undo");
      u.append(el("span", "", "Changed " + last.text + "."), small("", "Undo", () => {
        undo.pop();
        put(last.back);
        render();
      }));
      box.appendChild(u);
    }
    const section = (title, note, rows) => {
      if (!rows.length) return;
      box.appendChild(el("h4", "mc-check-title", title));
      if (note) box.appendChild(el("p", "mc-check-note", note));
      const ul = el("ul", "mc-check-list");
      rows.forEach((x) => ul.appendChild(x));
      box.appendChild(ul);
    };
    const checkRow = (c) => {
      const li = el("li", "mc-check-row" + (c.level === "block" ? " mc-check-red" : ""));
      const t = el("div", "mc-check-text");
      t.appendChild(el("span", "", c.text));
      if (c.about.length) t.appendChild(el("b", "", "Expect about " + c.about.map((a) => (c.about.length > 1 || c.ids.length > 1 ? a.label + " " : "") + a.value).join(", ") + " cm"));
      li.appendChild(t);
      return li;
    };
    // Body or fitted comes first: if it's the wrong kind, nothing below counts.
    section("Confirm first", "", r.checks.filter((c) => c.mixup).map(checkRow));
    section("Suggested changes", "", r.fixes.map((f) => row(f)));
    if (r.fixes.length > 1) box.appendChild(small("mc-check-all", "Use all " + r.fixes.length, () => use(r.fixes)));
    section("Measure again", "These depend on the client's body. If you measure the same number twice, keep it.", r.checks.filter((c) => !c.mixup).map(checkRow));
    section("Slimmer fit (optional)", "", r.slim.map((f) => row(f)));
    if (mcMode === "body") made(v);
  }
  mcCheckRefresh = () => {
    clearTimeout(timer);
    if (open) timer = setTimeout(render, 250);
  };
  mcCheckReset = () => {
    clearTimeout(timer);
    open = false;
    undo = [];
    box.hidden = true;
    box.innerHTML = "";
    btn.classList.remove("open");
    btn.setAttribute("aria-expanded", "false");
  };
  btn.addEventListener("click", () => {
    if (open) return mcCheckReset();
    open = true;
    box.hidden = false;
    btn.classList.add("open");
    btn.setAttribute("aria-expanded", "true");
    render();
  });
  grid.addEventListener("input", (e) => {
    // Typing over a number by hand: an old Undo must not bring back others.
    if (e.isTrusted) undo = [];
    mcCheckRefresh();
  });
  grid.addEventListener("change", () => mcCheckRefresh());
})();

// Measure a Client > "Measure yourself" with the videos (Daniel 2026-12-20):
// the same flat-lay steps as the customer's Measure yourself route, one
// measurement per page with its factory clip, for the open client. Each
// number goes into that client's grid and saves to their account like
// typing there (autosave, limits, half-width doubling).
// Body or fitted (Daniel 2026-12-25, admin only): "Body measurements" runs
// the same steps on the client's body, each with the factory's body
// measuring instructions and clip.
var mcSelfOpen = false;
(function initMeasureClientSelf() {
  const btn = document.getElementById("mcSelfBtn");
  const box = document.getElementById("mcSelf");
  if (!btn || !box) return;
  const PARTS = { both: ["jacket", "pants"], jacket: ["jacket"], pants: ["pants"] };
  // The body lengths all start or end at the waist line, so it is marked
  // once, before the first of them. A page of its own with nothing to type.
  const WAIST_LINE = { id: "body_waist_line", setup: true };
  const FROM_WAIST_LINE = ["body_nape_waist", "body_back_length", "body_front_waist", "body_front_waist_h", "body_back_waist_h"];
  let mode = "finished";
  let steps = [];
  let idx = -1;
  const el = (tag, cls, html) => {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (html !== undefined) n.innerHTML = html;
    return n;
  };
  const who = () => (mcClient && (mcClient.name || mcClient.email)) || "the client";
  const gridBox = (m) => document.getElementById("cm_" + m.id);
  function close(msg) {
    stopMeasVideos(box);
    box.innerHTML = "";
    box.hidden = true;
    btn.classList.remove("open");
    mcSelfOpen = false;
    idx = -1;
    if (msg) mcSay("mcMsg", msg);
  }
  function start(parts) {
    if (!mcClient) return;
    // The client's grid switches to the kind being measured (the other
    // kind's numbers stay saved on the account).
    if (mcMode !== mode) {
      mcRenderGrid(Object.assign({}, mcClient.measurements || {}, mcCollect()), mode);
      mcKeepDraft();
    }
    steps = MEASUREMENTS.filter((m) => (PARTS[parts].includes(m.part) || (parts === "pants" && m.pantsToo)) && (m.mode || "finished") === mode && !m.factoryOptional && gridBox(m));
    const at = steps.findIndex((m) => FROM_WAIST_LINE.includes(m.id));
    if (at >= 0) steps.splice(at, 0, WAIST_LINE);
    idx = 0;
    render();
  }
  // Puts the page's number into the client's grid box; the grid's own
  // listeners keep the draft and save it to the account.
  function commit(m, input) {
    const g = gridBox(m);
    if (!g) return;
    const v = input.value.trim();
    if (v === "" || v === g.value) return;
    g.value = v;
    if (input.dataset.halfKeep) g.dataset.halfKeep = input.dataset.halfKeep;
    g.dispatchEvent(new Event("input", { bubbles: true }));
    g.dispatchEvent(new Event("change", { bubbles: true }));
    if (g.measureCheck) g.measureCheck(true);
  }
  function intro() {
    const body = mode === "body";
    const page = el("div", "mc-self-page");
    const name = who().replace(/[<>&]/g, "");
    page.append(el("p", "meas-wiz-eyebrow", "Measure yourself"), el("h4", "meas-wiz-q", body ? "Measure " + name + "'s body" : "Measure a suit that fits " + name));
    const kinds = el("div", "measure-mode-pick mc-self-kind");
    [["finished", "Fitted measurements", "A suit that fits them"], ["body", "Body measurements", "Measured on their body"]].forEach(([k, label, sub]) => {
      const b = el("button", "measure-mode-btn profile-mode-btn" + (k === mode ? " active" : ""), "<b>" + label + "</b><span>" + sub + "</span>");
      b.type = "button";
      b.setAttribute("aria-pressed", k === mode ? "true" : "false");
      b.addEventListener("click", () => { mode = k; render(); });
      kinds.appendChild(b);
    });
    page.appendChild(kinds);
    const need = el("ul", "meas-wiz-need");
    (body
      ? ["A shirt and pants that fit close, with empty pockets", "A soft tape measure", "A narrow belt or elastic to mark the waist"]
      : ["A jacket and pants that fit them well", "A soft tape measure", "A table or flat floor"]
    ).forEach((t) => need.appendChild(el("li", "", t)));
    page.append(need, el("p", "meas-wiz-hint", (body
      ? "They stand straight and relaxed, arms down. Keep the tape level."
      : "Lay each piece flat and smooth.") + " Every step has a short video. Numbers save to their account as you go."));
    const picks = el("div", "mc-self-parts");
    [["both", "Jacket and pants"], ["jacket", "Jacket only"], ["pants", "Pants only"]].forEach(([k, label], i) => {
      const b = el("button", i ? "btn-ghost" : "btn-primary", label);
      b.type = "button";
      b.addEventListener("click", () => start(k));
      picks.appendChild(b);
    });
    page.appendChild(picks);
    return page;
  }
  function waistLinePage() {
    const page = el("div", "mc-self-page");
    page.append(
      el("p", "meas-wiz-eyebrow", "Body &middot; Before the lengths"),
      el("h4", "meas-wiz-q", "Mark the waist line"),
      el("p", "meas-wiz-hint", "Put a narrow belt or elastic around the thinnest part of the waist, just under the ribs. Make it level all around: the same height from the floor at the front and back. Leave it on for the next steps."),
      measVideoEl(WAIST_LINE.id)
    );
    const nav = el("div", "mc-self-nav");
    const back = el("button", "btn-ghost", "&larr; Back");
    const next = el("button", "btn-primary", "Next &rarr;");
    back.type = next.type = "button";
    back.addEventListener("click", () => { idx--; render(); });
    next.addEventListener("click", () => { idx++; render(); });
    nav.append(back, next);
    page.appendChild(nav);
    return page;
  }
  function stepPage(m) {
    if (m.setup) return waistLinePage();
    const page = el("div", "mc-self-page");
    const label = m.id === "back_jacket" ? "Jacket Length" : m.label;
    const partName = m.mode === "body" ? "Body" : m.part === "pants" ? "Pants" : "Jacket";
    const real = steps.filter((x) => !x.setup);
    page.append(el("p", "meas-wiz-eyebrow", partName + " &middot; " + (real.indexOf(m) + 1) + " of " + real.length), el("h4", "meas-wiz-q", label));
    const hint = m.hint || MEAS_WIZ_HINTS[m.id];
    if (hint) page.appendChild(el("p", "meas-wiz-hint", String(hint).replace(/\.?$/, ".")));
    const vid = measVideoEl(m.id);
    if (vid) page.appendChild(vid);
    const field = el("div", "mc-self-field");
    const input = el("input", "tc-input");
    input.type = "text";
    input.inputMode = "decimal";
    input.setAttribute("enterkeyhint", "next");
    input.setAttribute("aria-label", label + " in cm");
    const g = gridBox(m);
    input.value = g ? g.value : "";
    const warn = el("p", "tc-warn");
    warn.hidden = true;
    field.append(input, document.createTextNode(m.unit || "cm"), warn);
    page.appendChild(field);
    const get = (id) => {
      if (id === m.id) return parseFloat(input.value);
      return measureFieldGetter("cm_")(id);
    };
    let warned = null;
    const check = () => {
      const v = parseFloat(input.value);
      const issue = isNaN(v) ? null : measureIssue(m, v, get);
      warn.hidden = !issue;
      if (issue) warn.textContent = issue.text;
      warn.classList.toggle("tc-warn-hard", !!issue && issue.hard);
      return issue;
    };
    input.addEventListener("input", () => {
      const v = input.value.replace(",", ".").replace(/[^0-9.]/g, "");
      if (v !== input.value) input.value = v;
      warned = null;
      if (!warn.hidden) check();
    });
    input.addEventListener("blur", () => {
      measureAutoDouble(input, m, get, field, check);
      check();
    });
    const nav = el("div", "mc-self-nav");
    const back = el("button", "btn-ghost", "&larr; Back");
    back.type = "button";
    back.addEventListener("click", () => { commitIfOk(); idx--; render(); });
    const skip = el("button", "mc-self-skip", "Skip");
    skip.type = "button";
    skip.addEventListener("click", () => { idx++; render(); });
    const last = idx === steps.length - 1;
    const next = el("button", "btn-primary", last ? "Done" : "Next &rarr;");
    next.type = "button";
    // Red numbers (outside the limits) never save; an amber note shows
    // once and a second tap goes on.
    function commitIfOk() {
      if (input.value.trim() === "") return true;
      const issue = check();
      if (issue && issue.hard) return false;
      commit(m, input);
      return true;
    }
    next.addEventListener("click", () => {
      measureAutoDouble(input, m, get, field, check);
      const issue = input.value.trim() === "" ? null : check();
      if (issue && issue.hard) { input.focus(); return; }
      if (issue && warned !== input.value) { warned = input.value; return; }
      commit(m, input);
      idx++;
      render();
    });
    input.addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); next.click(); } });
    nav.append(back, skip, next);
    page.appendChild(nav);
    return page;
  }
  function render() {
    stopMeasVideos(box);
    box.innerHTML = "";
    if (!mcClient) return close();
    if (idx >= steps.length && steps.length) {
      const real = steps.filter((m) => !m.setup);
      const filled = real.filter((m) => { const g = gridBox(m); return g && g.value !== ""; }).length;
      close(filled + " of " + real.length + " measurements filled in for " + who() + ". They save to their account automatically.");
      const grid = document.getElementById("mcGrid");
      if (grid) grid.scrollIntoView({ behavior: "smooth", block: "start" });
      return;
    }
    if (idx < 0) idx = -1;
    box.appendChild(idx < 0 ? intro() : stepPage(steps[idx]));
    if (idx >= 0) {
      const input = box.querySelector("input");
      if (input && !input.value) input.focus({ preventScroll: true });
    }
    box.scrollIntoView({ behavior: "smooth", block: "nearest" });
  }
  btn.addEventListener("click", () => {
    if (!box.hidden) return close();
    box.hidden = false;
    btn.classList.add("open");
    mcSelfOpen = true;
    idx = -1;
    mode = mcMode === "body" ? "body" : "finished";
    render();
  });
  // A new client (or Change client) starts over.
  document.getElementById("mcChangeBtn").addEventListener("click", () => close());
})();

// ---- Admin: promo codes (supabase/sql/34_promo_codes.sql) ----
const promoAdminForm = document.getElementById("promoAdminForm");
const promoAdminList = document.getElementById("promoAdminList");
let promoAdminEditingId = null;
let promoAdminEditingActive = true;

function promoAdminSay(text, ok) {
  const el = document.getElementById("promoAdminMsg");
  if (!el) return;
  el.textContent = text || "";
  el.hidden = !text;
  el.classList.toggle("promo-ok", !!ok);
}

function promoAdminResetForm() {
  if (!promoAdminForm) return;
  promoAdminForm.reset();
  document.getElementById("promoAdminOnce").checked = true;
  promoAdminEditingId = null;
  promoAdminEditingActive = true;
  document.getElementById("promoAdminSaveBtn").textContent = "Add code";
  document.getElementById("promoAdminCancelBtn").hidden = true;
}

function promoAdminRuleText(p) {
  // No money off = the paid-in-person code (supabase/sql/41): the order skips
  // card payment and counts as paid.
  if (!Number(p.amount_off_usd) && !Number(p.percent_off)) return "Paid in person (cash or Zelle): customer's order skips card payment and counts as paid · once per account";
  const bits = [promoOfferText(p)];
  const emails = p.allowed_emails || [];
  bits.push(emails.length ? "only for " + emails.join(", ") : "any customer");
  if (p.once_per_customer) bits.push("once per customer");
  bits.push("used " + (p.uses || 0) + (p.max_uses ? " of " + p.max_uses : "") + (p.uses === 1 ? " time" : " times"));
  if (p.expires_on) {
    const d = new Date(p.expires_on + "T12:00:00");
    bits.push("works through " + d.toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" }));
  }
  return bits.join(" · ");
}

async function loadAdminPromoCodes() {
  if (!promoAdminList) return;
  promoAdminList.innerHTML = '<p class="account-section-note">Loading...</p>';
  const { data, error } = await getSupabase().rpc("admin_list_promo_codes");
  if (error) {
    console.error(error);
    promoAdminList.innerHTML = '<p class="account-section-note">Couldn’t load promo codes right now.</p>';
    return;
  }
  promoAdminList.innerHTML = "";
  if (!data || !data.length) {
    promoAdminList.innerHTML = '<p class="account-section-note">No promo codes yet.</p>';
    return;
  }
  const today = new Date().toLocaleDateString("en-CA");
  data.forEach((p) => {
    const ended = p.expires_on && p.expires_on < today;
    const usedUp = p.max_uses && p.uses >= p.max_uses;
    const card = document.createElement("div");
    card.className = "promo-admin-card" + (p.active && !ended && !usedUp ? "" : " promo-off");
    const head = document.createElement("div");
    head.className = "promo-admin-head";
    const code = document.createElement("strong");
    code.className = "promo-admin-code";
    code.textContent = p.code;
    const state = document.createElement("span");
    state.className = "promo-admin-state";
    state.textContent = !p.active ? "Off" : ended ? "Ended" : usedUp ? "Used up" : "On";
    head.append(code, state);
    const rules = document.createElement("p");
    rules.className = "promo-admin-rules";
    rules.textContent = promoAdminRuleText(p);
    card.append(head, rules);
    if (p.note) {
      const note = document.createElement("p");
      note.className = "promo-admin-note";
      note.textContent = p.note;
      card.appendChild(note);
    }
    const actions = document.createElement("div");
    actions.className = "promo-admin-card-actions";
    const toggle = document.createElement("button");
    toggle.type = "button";
    toggle.className = "btn-ghost";
    toggle.textContent = p.active ? "Turn off" : "Turn on";
    toggle.addEventListener("click", async () => {
      toggle.disabled = true;
      const { error: e } = await getSupabase().rpc("admin_set_promo_active", { p_id: p.id, p_active: !p.active });
      if (e) alert(e.message);
      loadAdminPromoCodes();
    });
    const edit = document.createElement("button");
    edit.type = "button";
    edit.className = "btn-ghost";
    edit.textContent = "Edit";
    edit.addEventListener("click", () => {
      promoAdminEditingId = p.id;
      promoAdminEditingActive = !!p.active;
      document.getElementById("promoAdminCode").value = p.code;
      document.getElementById("promoAdminAmount").value = Number(p.amount_off_usd) || "";
      document.getElementById("promoAdminPercent").value = Number(p.percent_off) || "";
      document.getElementById("promoAdminEmails").value = (p.allowed_emails || []).join(", ");
      document.getElementById("promoAdminMax").value = p.max_uses || "";
      document.getElementById("promoAdminExpires").value = p.expires_on || "";
      document.getElementById("promoAdminNote").value = p.note || "";
      document.getElementById("promoAdminOnce").checked = !!p.once_per_customer;
      document.getElementById("promoAdminSaveBtn").textContent = "Save changes";
      document.getElementById("promoAdminCancelBtn").hidden = false;
      promoAdminSay("");
      promoAdminForm.scrollIntoView({ block: "start", behavior: "smooth" });
    });
    // Delete asks first, right on the card (the site can't rely on confirm()).
    const del = document.createElement("button");
    del.type = "button";
    del.className = "btn-ghost promo-admin-delete";
    del.textContent = "Delete";
    const sure = document.createElement("span");
    sure.className = "promo-admin-sure";
    sure.hidden = true;
    sure.textContent = "Delete " + p.code + "? ";
    const yes = document.createElement("button");
    yes.type = "button";
    yes.className = "btn-ghost promo-admin-delete";
    yes.textContent = "Yes, delete";
    const no = document.createElement("button");
    no.type = "button";
    no.className = "btn-ghost";
    no.textContent = "Keep";
    sure.append(yes, " ", no);
    del.addEventListener("click", () => {
      del.hidden = true;
      sure.hidden = false;
    });
    no.addEventListener("click", () => {
      sure.hidden = true;
      del.hidden = false;
    });
    yes.addEventListener("click", async () => {
      yes.disabled = true;
      const { error: e } = await getSupabase().rpc("admin_delete_promo_code", { p_id: p.id });
      if (e) {
        yes.disabled = false;
        return promoAdminSay(e.message);
      }
      if (promoAdminEditingId === p.id) promoAdminResetForm();
      promoAdminSay("Deleted " + p.code + ".", true);
      loadAdminPromoCodes();
    });
    actions.append(toggle, edit, del, sure);
    card.appendChild(actions);
    promoAdminList.appendChild(card);
  });
}

if (promoAdminForm) {
  promoAdminForm.addEventListener("submit", async (e) => {
    e.preventDefault();
    const val = (id) => (document.getElementById(id).value || "").trim();
    const num = (id) => (val(id) === "" ? null : Number(val(id)));
    const amount = num("promoAdminAmount") || 0;
    const percent = num("promoAdminPercent") || 0;
    if (!val("promoAdminCode")) return promoAdminSay("Please type a code.");
    if (!amount && !percent) return promoAdminSay("Set dollars off, percent off, or both.");
    const saveBtn = document.getElementById("promoAdminSaveBtn");
    saveBtn.disabled = true;
    promoAdminSay("Saving...", true);
    const max = num("promoAdminMax");
    const { error } = await getSupabase().rpc("admin_save_promo_code", {
      p_id: promoAdminEditingId,
      p_code: val("promoAdminCode"),
      p_amount_off_usd: amount,
      p_percent_off: percent,
      p_emails: val("promoAdminEmails"),
      p_max_uses: max ? Math.round(max) : null,
      p_once_per_customer: document.getElementById("promoAdminOnce").checked,
      p_expires_on: val("promoAdminExpires") || null,
      p_active: promoAdminEditingActive,
      p_note: val("promoAdminNote"),
    });
    saveBtn.disabled = false;
    if (error) return promoAdminSay(error.message);
    const wasEdit = promoAdminEditingId !== null;
    promoAdminResetForm();
    promoAdminSay(wasEdit ? "Saved." : "Code added. Customers can use it now.", true);
    loadAdminPromoCodes();
  });
  document.getElementById("promoAdminCancelBtn").addEventListener("click", () => {
    promoAdminResetForm();
    promoAdminSay("");
  });
}

// The factory's exact charge for the whole order, or null until every suit on
// it has one (kute-factory saves it from the factory's order detail).
function adminOrderFactoryCost(o) {
  const suits = o.fabrics || [];
  if (!suits.length || suits.some((s) => !s.cost || s.cost.factory_cost_usd == null)) return null;
  return suits.reduce((sum, s) => sum + Number(s.cost.factory_cost_usd), 0);
}
// What a paid order made: the money kept (no tax or shipping the customer
// paid) minus the factory's charge and, for card payments, the card fee.
// The shop's own shipping and import duty aren't known here. Null for unpaid
// orders, so Daniel's own suits show their cost only.
function adminOrderProfit(o) {
  const cost = adminOrderFactoryCost(o);
  if (cost == null || o.payment_status !== "paid" || !Number(o.amount_paid_usd)) return null;
  const paid = Number(o.amount_paid_usd);
  const sales = paid - Number(o.shipping_usd || 0) - Number(o.tax_usd || 0);
  const fee = o.paid_outside ? 0 : cardFeeUsd(paid);
  return { sales, cost, fee, profit: sales - cost - fee };
}
function adminProfitLabel(o) {
  const p = adminOrderProfit(o);
  if (!p) return "";
  return (p.profit < 0 ? "\u2212" : "") + moneyText(Math.abs(p.profit)) + " (" + moneyText(p.sales) + " \u2212 " + moneyText(p.cost) + " factory" +
    (p.fee ? " \u2212 " + moneyText(p.fee) + " card fee" : "") + "), before shipping and duty";
}

// Only "Paid" means Stripe confirmed the money. Orders from before Stripe,
// or saved with the QA bar's skip button, say "Not paid".
function adminPaymentLabel(o) {
  if (o.admin_no_payment) return "No payment (admin)";
  // Orders from a storefront with no payment (S.W. Atelier) are requests.
  const brand = SITE_BRANDS[o.brand];
  if (brand && brand.payments === false) return brand.name + " request, no payment";
  const pickup = o.fulfillment === "pickup" ? "In-store pickup \u00b7 " : "";
  if (o.payment_status === "paid" && o.paid_outside) return pickup + "Paid in person (cash or Zelle) $" + Number(o.amount_paid_usd || 0).toFixed(2);
  if (o.payment_status === "paid") {
    const extra = [];
    if (Number(o.shipping_usd)) extra.push("shipping $" + Number(o.shipping_usd).toFixed(2));
    if (Number(o.tax_usd)) extra.push("tax $" + Number(o.tax_usd).toFixed(2));
    const promo = Number(o.promo_discount_usd) ? " \u00b7 Promo code " + o.promo_code + ": \u2212$" + Number(o.promo_discount_usd).toFixed(2) : "";
    return pickup + "Paid $" + Number(o.amount_paid_usd || 0).toFixed(2) + (extra.length ? " (incl. " + extra.join(", ") + ")" : "") + promo;
  }
  if (o.payment_status === "awaiting_payment") return pickup + "Awaiting payment";
  return pickup + "Not paid";
}

// No price on orders from a storefront without prices (S.W. Atelier).
function adminBrandHidesPrice(id) {
  return !!(SITE_BRANDS[id] && SITE_BRANDS[id].hidePrices);
}

// "Alteration Protection: Yes ($100)", "...: No (declined)", or "" for
// orders from before it existed.
function adminProtectionLabel(o) {
  if (o.protection_items > 0 && adminBrandHidesPrice(o.brand)) return "Alteration Protection: Yes (3 free alterations" + (o.protection_items > 1 ? " each" : "") + ")";
  if (o.protection_items > 0) return "Alteration Protection: Yes ($" + Number(o.protection_usd || 0).toFixed(0) + ", 3 free alterations" + (o.protection_items > 1 ? " each" : "") + ")";
  if (o.protection_declined) return "Alteration Protection: No (declined)";
  return "";
}

// The catalog fabric for a saved fabric value: the code, or (older orders)
// the shade's name. null when the site no longer offers it.
function adminFabricOption(value) {
  if (!value || typeof JACKET_CATALOG === "undefined") return null;
  const opts = JACKET_CATALOG.fabric.options;
  return opts.find((f) => f.name === value) || opts.find((f) => f.displayName === value) || null;
}

// "Redraw picture": draws the suit picture again from the order's saved
// design (e.g. after a lining was changed on the order), then swaps it in.
// The loading screen stays until the drawing is done, even if the admin
// leaves the page meanwhile (Daniel, 2026-11-01): a check that fails while
// the phone is in the background is just retried, and if the page reloads,
// the suit card picks the drawing back up from a note in localStorage.
const ADMIN_REDRAW_KEY = "scott-admin-redraw";
const ADMIN_REDRAW_MAX_MS = 6 * 60 * 1000;
function adminRedrawPending() {
  try {
    const all = JSON.parse(localStorage.getItem(ADMIN_REDRAW_KEY) || "{}") || {};
    Object.keys(all).forEach((k) => { if (!(Date.now() - all[k] < ADMIN_REDRAW_MAX_MS)) delete all[k]; });
    return all;
  } catch (e) {
    return {};
  }
}
function adminRedrawMark(key, started) {
  try {
    const all = adminRedrawPending();
    if (started) all[key] = started; else delete all[key];
    localStorage.setItem(ADMIN_REDRAW_KEY, JSON.stringify(all));
  } catch (e) { /* private mode: the screen still works while the page stays open */ }
}

function adminRedrawButton(o, s, suitBox) {
  const btn = document.createElement("button");
  btn.type = "button";
  btn.className = "admin-suit-redraw";
  btn.textContent = s.image_url ? "Redraw picture" : "Draw picture";
  const ids = { order_id: o.order_id, suit_number: s.suit_number || 1 };
  const key = ids.order_id + ":" + ids.suit_number;

  const showPicture = (url) => {
    s.image_url = url;
    let pic = suitBox.querySelector(".admin-suit-picture");
    if (!pic) {
      pic = document.createElement("img");
      pic.className = "admin-suit-picture";
      pic.alt = "Suit picture";
      pic.addEventListener("click", () => {
        document.getElementById("lightbox").classList.add("over-account");
        openLightbox(s.image_url, o.customer_name || "Suit", "Suit picture", "full");
      });
      const col = suitBox.querySelector(".admin-suit-pic-col");
      if (col) col.prepend(pic);
    }
    pic.src = url;
  };

  // Checks every 5 seconds until the picture is done or failed. A check that
  // can't get through (phone asleep, app in the background) is just retried.
  const waitForPicture = async (started) => {
    while (Date.now() - started < ADMIN_REDRAW_MAX_MS) {
      await new Promise((r) => setTimeout(r, 5000));
      if (cancelledAt > started) throw new Error("cancelled");
      let check;
      try {
        check = await callSuitImageFn(Object.assign({ check: true }, ids));
      } catch (e) {
        continue;
      }
      const st = check.data && check.data.status;
      if (st === "done" && check.data.image_url) return check.data.image_url;
      if (st === "failed") throw new Error("failed");
    }
    throw new Error("timeout");
  };

  // Cancel on the loading screen (Daniel 2026-11-29): the drawing stops and
  // the old picture stays. One already sent to OpenAI is still billed.
  let cancelledAt = 0;
  const cancelRedraw = (loader) => {
    cancelledAt = Date.now();
    callSuitImageFn(Object.assign({ order_cancel: true }, ids)).catch(() => {});
    adminRedrawMark(key, 0);
    loader.cancelled(!!s.image_url);
    delete suitBox.dataset.redrawing;
    btn.disabled = false;
    btn.textContent = s.image_url ? "Redraw picture" : "Draw picture";
  };
  const watch = async (started, loader) => {
    suitBox.dataset.redrawing = "1";
    btn.disabled = true;
    btn.textContent = "Drawing…";
    loader.onCancel(() => cancelRedraw(loader));
    try {
      const url = await waitForPicture(started);
      if (cancelledAt > started) return;
      showPicture(url);
      btn.textContent = "Redraw picture";
      loader.done();
    } catch (e) {
      if (cancelledAt > started) return;
      console.error(e);
      btn.textContent = "Redraw failed, try again";
      loader.fail(e && e.message);
    }
    adminRedrawMark(key, 0);
    delete suitBox.dataset.redrawing;
    btn.disabled = false;
  };

  btn.addEventListener("click", async () => {
    if (suitBox.dataset.redrawing) return;
    if (!confirm("Draw this suit's picture again from the saved order? It takes a few minutes.")) return;
    const started = Date.now();
    const loader = adminRedrawOverlay(suitBox, !!s.image_url);
    suitBox.dataset.redrawing = "1";
    btn.disabled = true;
    btn.textContent = "Drawing…";
    try {
      // Clear the old picture (supabase/sql/29), then ask for a new drawing.
      const reset = await getSupabase().rpc("admin_reset_picture", { p_order_id: ids.order_id, p_suit_number: ids.suit_number });
      if (reset.error || !reset.data) throw new Error((reset.error && reset.error.message) || "suit not found");
      adminRedrawMark(key, started);
      const start = await callSuitImageFn(Object.assign({ redraw: true }, ids));
      if (!start.ok && start.status !== 202) throw new Error((start.data && start.data.error) || "start failed");
    } catch (e) {
      console.error(e);
      adminRedrawMark(key, 0);
      btn.textContent = "Redraw failed, try again";
      loader.fail(e && e.message);
      delete suitBox.dataset.redrawing;
      btn.disabled = false;
      return;
    }
    watch(started, loader);
  });

  // A drawing started before the page was reloaded: show its loading screen
  // again and keep waiting for it.
  const pending = adminRedrawPending()[key];
  if (pending) watch(pending, adminRedrawOverlay(suitBox, !!s.image_url));
  return btn;
}

// Loading screen laid over one suit card while its picture is redrawn:
// the stitching clip and "Redrawing picture...". It ends
// with a short "New picture ready" / error message, then goes away.
function adminRedrawOverlay(suitBox, had) {
  const wrap = document.createElement("div");
  wrap.className = "admin-redraw-overlay";
  wrap.setAttribute("role", "status");
  wrap.setAttribute("aria-live", "polite");
  const video = document.createElement("video");
  video.className = "admin-redraw-video";
  const clip = SITE_BRAND.loadingVideo || "./assets/suit-loading-thread";
  [[clip + ".mp4?v=20261111square2", "video/mp4"], [clip + ".webm?v=20261111square2", "video/webm"]].forEach(([src, type]) => {
    const source = document.createElement("source");
    source.src = src;
    source.type = type;
    video.appendChild(source);
  });
  video.poster = clip + ".jpg?v=20261111square2";
  video.autoplay = true;
  video.loop = true;
  video.muted = true;
  video.playsInline = true;
  video.setAttribute("playsinline", "");
  video.setAttribute("aria-hidden", "true");
  const title = document.createElement("strong");
  title.textContent = had ? "Redrawing picture…" : "Drawing picture…";
  const note = document.createElement("span");
  note.textContent = "This takes a few minutes. You can keep working on other orders or leave the app; this stays until it\u2019s done.";
  const cancel = document.createElement("button");
  cancel.type = "button";
  cancel.className = "admin-redraw-cancel";
  cancel.textContent = "Cancel redraw";
  cancel.hidden = true;
  wrap.append(video, title, note, cancel);
  suitBox.classList.add("admin-suit-busy");
  suitBox.appendChild(wrap);
  const finish = (ok, text, ms) => {
    cancel.remove();
    video.pause();
    video.remove();
    wrap.classList.add(ok ? "is-done" : "is-failed");
    title.textContent = text;
    note.textContent = ok ? "" : "Nothing was changed on the order. Tap Redraw picture to try again.";
    setTimeout(() => {
      wrap.remove();
      suitBox.classList.remove("admin-suit-busy");
    }, ms);
  };
  return {
    done: () => finish(true, "New picture ready ✓", 1600),
    fail: (msg) => finish(false, "Redraw failed" + (msg ? " (" + msg + ")" : ""), 4500),
    onCancel: (fn) => { cancel.hidden = false; cancel.onclick = fn; },
    cancelled: (hadPicture) => {
      finish(true, hadPicture ? "Cancelled, old picture kept" : "Cancelled", 1800);
    },
  };
}

// Daniel (2026-11-03): an unpaid customer order can't go to the factory
// (kute-factory refuses too). Admin no-payment orders and S.W. Atelier
// requests are exempt.
// Test accounts and their orders never show on the admin page (Daniel,
// 2026-11-17). Same rule as isTestAccount in
// supabase/functions/order-measurements (Measure a Client); change both.
const ADMIN_TEST_EMAILS = ["never@gmail.com", "test@test.com", "dhdbbd@gmail.com", "ghfghh@gmail.com", "jhebnckew@gmail.com"];
function adminIsTestAccount(email) {
  const e = String(email || "").trim().toLowerCase();
  if (!e) return false;
  return ADMIN_TEST_EMAILS.indexOf(e) !== -1 || /@(resend\.dev|example\.(com|org|net)|test\.com)$/.test(e);
}
function adminAwaitingPayment(o) {
  if (o.admin_no_payment) return false;
  // Already delivered (e.g. an order re-added by hand): not a checkout left unpaid.
  if (orderIsFinished(o)) return false;
  if ((o.brand || "scott") === "sw") return false;
  return o.payment_status !== "paid";
}

function adminWaitingPaymentButton() {
  const btn = document.createElement("button");
  btn.type = "button";
  btn.className = "admin-ship-factory";
  btn.disabled = true;
  btn.textContent = "Factory: waiting for payment";
  return btn;
}

// "Send to factory" on one suit card: opens that suit's factory tools
// (height/weight, Check, Save/Update draft, Factory status) inside the card.
// The suit's factory fields are read fresh each time it opens.
function adminSuitFactoryButton(o, s, suitBox, stateEl) {
  if (adminFactoryLocked(s.factory)) return document.createTextNode("");
  if (adminAwaitingPayment(o)) return adminWaitingPaymentButton();
  if (adminSuitAwaitingMeasurements(o.order_id, s.suit_number)) {
    const wait = adminWaitingPaymentButton();
    wait.textContent = "Factory: waiting for measurements";
    return wait;
  }
  const btn = document.createElement("button");
  btn.type = "button";
  btn.className = "admin-ship-factory admin-suit-factory-btn";
  btn.textContent = "Send to factory";
  let panel = null;
  btn.addEventListener("click", async () => {
    if (panel) {
      panel.remove();
      panel = null;
      btn.textContent = "Send to factory";
      return;
    }
    panel = document.createElement("div");
    panel.className = "admin-factory admin-suit-factory";
    panel.innerHTML = '<p class="account-section-note">Loading...</p>';
    suitBox.appendChild(panel);
    btn.textContent = "Close factory tools";
    const mine = panel;
    const { data, error } = await getSupabase().rpc("admin_order_suits", { p_order_id: o.order_id });
    if (panel !== mine) return;
    const suit = !error && data ? data.find((x) => (x.suit_number || 1) === (s.suit_number || 1)) : null;
    if (!suit) {
      panel.innerHTML = '<p class="account-section-note">Couldn\u2019t load this suit' + (error ? ": " + escapeAttr(error.message) : "") + ".</p>";
      return;
    }
    panel.innerHTML = "";
    panel.appendChild(adminFactorySuit(suit, 1, stateEl, o.order_id));
  });
  return btn;
}

// "Customer's original": every choice a suit was ordered with, kept in
// orders.original when the order was placed (supabase/sql/31), laid out like
// the "Review selections" list. A choice changed since then (Edit order /
// Edit suit) also shows what it is now.
function adminOrderReviewSections(row) {
  const opt = (cat, key, value) => {
    const o = (cat[key].options || []).find((x) => x.name === value);
    if (o && o.pattern) return (o.displayName || o.name) + " (" + o.pattern + ")";
    return (o && o.displayName) || value;
  };
  const garment = (cat, groups, textCol) => {
    const keys = groups ? groups.reduce((acc, g) => acc.concat(g.keys), []) : Object.keys(cat);
    return keys
      .filter((k) => cat[k] && cat[k].column && row[cat[k].column])
      .map((k) => {
        let value = opt(cat, k, row[cat[k].column]);
        if (cat[k].textInput && row[textCol]) value += " \u2014 \u201c" + row[textCol] + "\u201d";
        return { label: cat[k].label, value };
      });
  };
  const sections = [];
  if (row.suit_type !== "pants_only" && row.suit_type !== "vest_only") sections.push(["Jacket", garment(JACKET_CATALOG, typeof JACKET_CATALOG_GROUPS !== "undefined" ? JACKET_CATALOG_GROUPS : null, "jacket_monogram_text")]);
  if (row.suit_type !== "jacket_only" && row.suit_type !== "vest_only") sections.push(["Pants", garment(PANTS_CATALOG, typeof PANTS_CATALOG_GROUPS !== "undefined" ? PANTS_CATALOG_GROUPS : null, "pants_monogram_text")]);
  // The vest's choices live in the vest column (jsonb, keyed by column).
  if (row.vest && typeof VEST_CATALOG !== "undefined") {
    const vrow = row;
    row = Object.assign({}, vrow, vrow.vest);
    sections.push(["Vest", garment(VEST_CATALOG, VEST_CATALOG_GROUPS, "").filter((x) => x.label !== VEST_CATALOG.addVest.label)]);
    row = vrow;
  }
  const measures = [{ label: "Measured as", value: row.measure_type === "body" ? "Body measurements" : "Finished garment" }];
  if (row.jacket_fit) measures.push({ label: "Jacket fit", value: row.jacket_fit });
  if (row.pants_fit) measures.push({ label: "Pants fit", value: row.pants_fit });
  MEASUREMENTS.forEach((m) => {
    const v = parseFloat(row[m.id]);
    if (!isNaN(v) && v > 0) measures.push({ label: m.label + (m.mode === "body" ? " (body)" : ""), value: v + " " + (m.unit || "cm") });
  });
  sections.push(["Measurements", measures]);
  const address = [row.shipping_address_line1, row.shipping_address_line2, [row.shipping_city, row.shipping_state, row.shipping_zip].filter(Boolean).join(" "), row.shipping_country].filter(Boolean).join(", ");
  sections.push(["Contact & delivery", [
    { label: "Name", value: row.customer_name },
    { label: "Email", value: row.customer_email },
    { label: "Phone", value: row.customer_phone },
    { label: "Delivery", value: row.fulfillment === "pickup" ? "In-store pickup" : "Ship" },
    { label: "Address", value: row.fulfillment === "pickup" ? "" : address },
  ].filter((r) => r.value)]);
  return sections;
}

function adminOriginalButton(o, s, suitBox) {
  const btn = document.createElement("button");
  btn.type = "button";
  btn.className = "admin-ship-factory admin-suit-original-btn";
  btn.textContent = "Customer\u2019s original";
  let panel = null;
  btn.addEventListener("click", async () => {
    if (panel) {
      panel.remove();
      panel = null;
      btn.textContent = "Customer\u2019s original";
      return;
    }
    panel = document.createElement("div");
    panel.className = "admin-original selections-review-list";
    panel.innerHTML = '<p class="account-section-note">Loading...</p>';
    suitBox.appendChild(panel);
    btn.textContent = "Hide original";
    const mine = panel;
    const client = getSupabase();
    const [orig, now] = await Promise.all([
      client.rpc("admin_order_originals", { p_order_id: o.order_id }),
      client.rpc("admin_order_rows", { p_order_id: o.order_id }),
    ]);
    if (panel !== mine) return;
    const num = s.suit_number || 1;
    const hit = !orig.error && orig.data ? orig.data.find((x) => (x.suit_number || 1) === num) : null;
    if (!hit || !hit.original) {
      panel.innerHTML = '<p class="account-section-note">No original saved for this suit' + (orig.error ? ": " + escapeAttr(orig.error.message) : "") + ".</p>";
      return;
    }
    const current = !now.error && now.data ? now.data.find((x) => (x.suit_number || 1) === num) : null;
    const nowValues = {};
    if (current) adminOrderReviewSections(current).forEach(([title, rows]) => rows.forEach((r) => (nowValues[title + "|" + r.label] = r.value)));
    let changes = 0;
    panel.innerHTML = "";
    const note = document.createElement("p");
    note.className = "admin-original-note";
    panel.appendChild(note);
    const origSections = adminOrderReviewSections(hit.original);
    origSections.forEach(([title, rows]) => {
      const h = document.createElement("h4");
      h.className = "selections-review-part";
      h.textContent = title;
      panel.appendChild(h);
      const shown = rows.slice();
      // A choice the original didn't have but the suit has now.
      if (current) Object.keys(nowValues).forEach((k) => {
        const [t, label] = k.split("|");
        if (t === title && !rows.some((r) => r.label === label)) shown.push({ label, value: "" });
      });
      shown.forEach((r) => {
        const line = document.createElement("div");
        line.className = "selections-review-row";
        const k = document.createElement("span");
        k.textContent = r.label;
        const v = document.createElement("span");
        v.textContent = r.value || "\u2014";
        const nowVal = nowValues[title + "|" + r.label] || "";
        if (current && nowVal !== (r.value || "")) {
          changes++;
          line.classList.add("admin-original-changed");
          const n = document.createElement("small");
          n.textContent = "Now: " + (nowVal || "\u2014");
          v.appendChild(n);
        }
        line.append(k, v);
        panel.appendChild(line);
      });
    });
    const placed = hit.original._backfilled
      ? "Saved on " + new Date(hit.original._backfilled).toLocaleDateString() + " (this order was placed before originals were kept, so it may already include an earlier edit)."
      : "Exactly as the customer placed it" + (hit.original.created_at ? " on " + new Date(hit.original.created_at).toLocaleDateString() : "") + ".";
    note.textContent = placed + " " + (changes ? changes + (changes === 1 ? " choice has" : " choices have") + " changed since (shown as Now)." : "Nothing has changed since.");
  });
  return btn;
}

function adminSuitTypeLabel(type) {
  return type === "jacket_only" ? "Jacket only" : type === "pants_only" ? "Pants only" : type === "vest_only" ? "Vest only" : type === "three_piece" ? "Three-piece suit" : "Full suit";
}

// One card per suit: a header with the suit number, type and factory order,
// then the finished suit picture (when one was drawn), Redraw picture, the
// fabric photo, name and code (admin only; the code never shows to
// customers; pants in a different fabric get their own line), and the
// suit's own Send to factory tools.
function adminFabricList(o) {
  const box = document.createElement("div");
  box.className = "admin-fabrics";
  const suits = o.fabrics || [];
  const many = suits.length > 1;
  suits.forEach((s) => {
    const suitBox = document.createElement("div");
    suitBox.className = "admin-suit";
    const head = document.createElement("div");
    head.className = "admin-suit-head";
    head.innerHTML = '<b></b><span class="admin-factory-state"></span><span class="admin-suit-due" hidden></span>';
    head.querySelector("b").textContent = (many ? "Suit " + (s.suit_number || 1) + " \u00b7 " : "") + adminSuitTypeLabel(s.suit_type);
    const stateEl = head.querySelector(".admin-factory-state");
    if (s.factory) stateEl.textContent = adminFactorySuitState(s.factory, true);
    adminShowSuitDue(head.querySelector(".admin-suit-due"), s.factory);
    suitBox.appendChild(head);
    const body = document.createElement("div");
    body.className = "admin-suit-body";
    const picCol = document.createElement("div");
    picCol.className = "admin-suit-pic-col";
    const infoCol = document.createElement("div");
    infoCol.className = "admin-suit-info";
    body.append(picCol, infoCol);
    suitBox.appendChild(body);
    if (s.image_url) {
      const pic = document.createElement("img");
      pic.className = "admin-suit-picture";
      pic.src = s.image_url;
      pic.alt = "Suit picture";
      pic.loading = "lazy";
      pic.addEventListener("click", () => {
        document.getElementById("lightbox").classList.add("over-account");
        openLightbox(s.image_url, (o.customer_name || "Suit") + (many ? " \u00b7 Suit " + (s.suit_number || 1) : ""), "Suit picture", "full");
      });
      picCol.appendChild(pic);
    }
    const lines = document.createElement("div");
    lines.className = "admin-suit-fabrics";
    const actions = document.createElement("div");
    actions.className = "admin-suit-actions";
    const editBtn = document.createElement("button");
    editBtn.type = "button";
    editBtn.className = "admin-ship-factory admin-suit-edit";
    editBtn.textContent = "Edit suit";
    editBtn.addEventListener("click", () => startAdminOrderEdit(o, editBtn, s.suit_number || 1));
    // Same design again with the client's measurements now (startAdminRemake).
    const remakeBtn = document.createElement("button");
    remakeBtn.type = "button";
    remakeBtn.className = "admin-ship-factory admin-suit-remake";
    remakeBtn.textContent = "Remake suit";
    remakeBtn.addEventListener("click", () => startAdminRemake(o, s.suit_number || 1, remakeBtn));
    actions.append(editBtn, remakeBtn, adminOriginalButton(o, s, suitBox), adminRedrawButton(o, s, suitBox), adminSuitFactoryButton(o, s, suitBox, stateEl));
    infoCol.append(lines, actions);
    box.appendChild(suitBox);
    const parts = [];
    if (s.suit_type === "pants_only") parts.push(["Pants", s.pants_fabric || s.fabric]);
    else {
      parts.push([s.suit_type === "jacket_only" ? "Jacket" : s.pants_fabric && s.pants_fabric !== s.fabric ? "Jacket" : "", s.fabric]);
      if (s.suit_type !== "jacket_only" && s.pants_fabric && s.pants_fabric !== s.fabric) parts.push(["Pants", s.pants_fabric]);
    }
    parts.forEach(([piece, value]) => {
      if (!value) return;
      const opt = adminFabricOption(value);
      const line = document.createElement("div");
      line.className = "admin-fabric";
      const sw = document.createElement(opt && opt.img ? "img" : "span");
      sw.className = "admin-fabric-swatch";
      if (opt && opt.img) {
        sw.src = opt.img;
        sw.alt = "";
        sw.loading = "lazy";
      } else if (opt && opt.hex) sw.style.background = opt.hex;
      const text = document.createElement("div");
      const label = piece;
      text.innerHTML = '<span class="admin-fabric-label"></span><b></b><span class="admin-fabric-code"></span>';
      text.querySelector(".admin-fabric-label").textContent = (label ? label + " \u00b7 " : "") + "Fabric";
      text.querySelector("b").textContent = opt ? opt.displayName || opt.name : value;
      text.querySelector(".admin-fabric-code").textContent = opt && opt.name !== (opt.displayName || opt.name) ? opt.name : "";
      line.append(sw, text);
      if (opt && opt.img) {
        line.classList.add("admin-fabric-zoom");
        line.addEventListener("click", () => {
          document.getElementById("lightbox").classList.add("over-account");
          openLightbox(opt.img, opt.displayName || opt.name, "Fabric", true, opt.name, null, "fabric");
        });
      }
      lines.appendChild(line);
    });
    // Two or more suits: each one's own factory cost next to its price (the
    // order's details above show the total and the profit).
    if (many && s.cost && s.cost.factory_cost_usd != null) {
      const cost = document.createElement("p");
      cost.className = "admin-suit-cost";
      const price = Number(s.cost.item_price_usd) || 0;
      cost.textContent = "Factory cost " + moneyText(Number(s.cost.factory_cost_usd)) + (price && !adminBrandHidesPrice(o.brand) ? " \u00b7 sold for " + moneyText(price) : "");
      lines.appendChild(cost);
    }
  });
  return box;
}

// ---- Admin: shipment tracking (Daniel, 2026-11-12) ----
// Each order in All Orders shows both legs of the trip: the factory's DHL
// shipment to the shop (the waybill the factory gives, or one typed in) and
// the shop's label to the customer. The live status comes from Shippo's
// tracking through kute-factory "track" (free, nothing is bought).
const adminTrackCache = new Map(); // "CARRIER number" -> { at, r }
const ADMIN_TRACK_WORDS = {
  PRE_TRANSIT: "Label made, not picked up yet",
  TRANSIT: "In transit",
  DELIVERED: "Delivered",
  RETURNED: "Returned to sender",
  FAILURE: "Delivery problem",
  UNKNOWN: "No updates yet",
};
async function adminTrackParcel(carrier, number, fresh) {
  const key = carrier + " " + number;
  const hit = adminTrackCache.get(key);
  if (hit && !fresh && Date.now() - hit.at < 10 * 60 * 1000) return hit.r;
  const r = await callKuteFn({ action: "track", carrier, number });
  adminTrackCache.set(key, { at: Date.now(), r });
  return r;
}
function adminTrackWhen(d) {
  if (!d) return "";
  const t = new Date(d);
  if (isNaN(t)) return "";
  return t.toLocaleDateString(undefined, { month: "short", day: "numeric" }) + " " + t.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
}
function adminTrackDay(d) {
  const t = d ? new Date(d) : null;
  return t && !isNaN(t) ? t.toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric" }) : "";
}

// One leg: label, carrier + number with a link to the carrier's page, then
// the live status once loaded.
function adminTrackLeg(title, carrier, number) {
  const leg = document.createElement("div");
  leg.className = "admin-track-leg";
  leg.innerHTML =
    '<div class="admin-track-top"><span class="admin-track-title"></span><a class="admin-track-num" target="_blank" rel="noopener"></a></div>' +
    '<p class="admin-track-status">Checking...</p><p class="admin-track-detail" hidden></p>' +
    '<details class="admin-track-history" hidden><summary>All updates</summary><ol></ol></details>';
  leg.querySelector(".admin-track-title").textContent = title;
  const a = leg.querySelector(".admin-track-num");
  a.textContent = carrier + " " + number;
  const url = trackingUrl(carrier, number);
  if (url) a.href = url;
  else a.removeAttribute("href");
  leg.load = async (fresh) => {
    const status = leg.querySelector(".admin-track-status");
    const detail = leg.querySelector(".admin-track-detail");
    const hist = leg.querySelector(".admin-track-history");
    status.textContent = "Checking...";
    status.className = "admin-track-status";
    try {
      const r = await adminTrackParcel(carrier, number, fresh);
      if (!r.ok) throw new Error(r.error || "no tracking");
      const st = r.latest || {};
      const word = r.stage === "out_for_delivery" ? "Out for delivery" : ADMIN_TRACK_WORDS[st.status] || "No updates yet";
      status.textContent = word + (st.date ? " · " + adminTrackWhen(st.date) : "");
      status.classList.add("is-" + String(st.status || "unknown").toLowerCase());
      const bits = [st.details, st.place].filter(Boolean);
      if (r.eta && st.status !== "DELIVERED") bits.push("Expected " + adminTrackDay(r.eta));
      detail.textContent = bits.join(" · ");
      detail.hidden = !bits.length;
      const ol = hist.querySelector("ol");
      ol.innerHTML = "";
      (r.history || []).forEach((e) => {
        const li = document.createElement("li");
        li.textContent = [adminTrackWhen(e.date), e.details || ADMIN_TRACK_WORDS[e.status] || e.status, e.place].filter(Boolean).join(" · ");
        ol.appendChild(li);
      });
      hist.hidden = (r.history || []).length < 2;
    } catch (err) {
      status.textContent = "Live status not available (" + String(err.message || err) + "). Tap the number to track on the carrier’s site.";
      status.classList.add("is-unknown");
      detail.hidden = true;
      hist.hidden = true;
    }
  };
  return leg;
}
function adminTrackNote(title, text) {
  const leg = document.createElement("div");
  leg.className = "admin-track-leg";
  leg.innerHTML = '<div class="admin-track-top"><span class="admin-track-title"></span></div><p class="admin-track-status is-none"></p>';
  leg.querySelector(".admin-track-title").textContent = title;
  leg.querySelector(".admin-track-status").textContent = text;
  return leg;
}

function adminTrackingBox(o, row) {
  const box = document.createElement("div");
  box.className = "admin-track";
  let loaded = false;
  const render = (fresh) => {
    box.innerHTML = '<div class="admin-track-head"><span class="admin-order-label">Tracking</span><button type="button" class="admin-track-refresh">Refresh</button></div>';
    box.querySelector(".admin-track-refresh").addEventListener("click", () => render(true));
    const legs = [];
    // 1. Factory to me: the DHL waybill(s) of this order's suits.
    const facts = (o.fabrics || []).map((s) => s.factory).filter((f) => f && f.factory_order_no);
    const waybills = [...new Set(facts.map((f) => String(f.factory_waybill || "").trim()).filter(Boolean))];
    if (waybills.length) waybills.forEach((w) => legs.push(adminTrackLeg("Factory to me", "DHL", w)));
    else box.appendChild(adminTrackNote("Factory to me", facts.length ? (facts.some((f) => f.factory_status === "Stocked") ? "Finished at the factory. Not shipped yet: tap Arrange Shipment on the factory site." : "Not shipped from the factory yet" + (facts[0].factory_status ? " (" + facts[0].factory_status + ")" : "") + ".") : "Not sent to the factory yet."));
    legs.forEach((l) => box.appendChild(l));
    if (facts.length) {
      const hand = document.createElement("details");
      hand.className = "admin-track-hand";
      hand.innerHTML = '<summary>' + (waybills.length ? "Change DHL waybill" : "Have the DHL waybill? Enter it") + '</summary>' +
        '<div class="admin-track-hand-row"><input type="text" inputmode="numeric" placeholder="DHL waybill, e.g. 4804475874" aria-label="DHL waybill">' +
        '<button type="button" class="admin-ship-factory">Save</button></div><p class="admin-track-hand-say" hidden></p>';
      const input = hand.querySelector("input");
      input.value = waybills[0] || "";
      const say = hand.querySelector(".admin-track-hand-say");
      hand.querySelector("button").addEventListener("click", async (e) => {
        const btn = e.currentTarget;
        btn.disabled = true;
        say.hidden = false;
        say.textContent = "Saving...";
        try {
          const r = await callKuteFn({ action: "set_waybill", order_id: o.order_id, waybill: input.value.trim() });
          if (!r.ok) throw new Error(r.error);
          facts.forEach((f) => (f.factory_waybill = r.waybill));
          render(true);
        } catch (err) {
          say.textContent = "Couldn’t save: " + String(err.message || err);
          btn.disabled = false;
        }
      });
      box.appendChild(hand);
    }
    // 2. Me to customer: the order's own tracking (label bought here or typed in).
    let out = null;
    if (o.tracking_number) {
      out = adminTrackLeg("Me to customer", o.tracking_carrier && o.tracking_carrier !== "Other" ? o.tracking_carrier : "Other", String(o.tracking_number).trim());
      box.appendChild(out);
      legs.push(out);
    } else box.appendChild(adminTrackNote("Me to customer", o.fulfillment === "pickup" ? "In-store pickup, nothing to ship." : "No label yet. Tap Shipping label below to buy one."));
    legs.forEach((l) => l.load(fresh));
  };
  // Live status loads the first time the order is opened.
  const open = () => {
    if (loaded) return;
    loaded = true;
    render(false);
  };
  box.innerHTML = '<div class="admin-track-head"><span class="admin-order-label">Tracking</span></div>';
  if (row.open) open();
  else row.addEventListener("toggle", () => row.open && open());
  row.addEventListener("admin-tracking-changed", () => {
    loaded = true;
    render(true);
  });
  return box;
}

// "WhatsApp update" on each order (Daniel, 2026-11-25: free updates from his
// WhatsApp Business app). Nothing is sent from here: the panel writes the
// update for the order's step, and the button opens WhatsApp on that
// customer's chat with it typed in, so Daniel taps Send himself. Free, no
// Meta API. Scott's Suits orders only (the business number is Scott's);
// never names the factory.
function waPhoneDigits(raw) {
  const s = String(raw || "").trim();
  const d = s.replace(/\D/g, "");
  if (s.startsWith("+")) return d.length >= 8 && d.length <= 15 ? d : "";
  if (d.length === 10) return "1" + d;
  if (d.length === 11 && d.startsWith("1")) return d;
  return "";
}

// The admin order's delivery estimate: its suits' factory finish dates
// come from the suit cards.
function adminOrderEta(o) {
  if (orderIsFinished(o) || adminOrderAwaitingMeasurements(o.order_id)) return null;
  const dates = (o.fabrics || []).map((s) => s.factory && s.factory.factory_delivery_date).filter(Boolean);
  return deliveryEstimate(Object.assign({}, o, { factory_dates: dates }));
}

function waUpdateText(o, step) {
  const first = String(o.customer_name || "").trim().split(/\s+/)[0] || "there";
  const many = Number(o.suits) > 1;
  const suit = many ? "suits" : "suit";
  const is = many ? "are" : "is";
  const it = many ? "them" : "it";
  const pickup = o.fulfillment === "pickup";
  const tracking = String(o.tracking_number || "").trim();
  const url = trackingUrl(o.tracking_carrier, tracking);
  const track = url ? " Track the package here: " + url : tracking ? " Tracking number: " + (o.tracking_carrier && o.tracking_carrier !== "Other" ? o.tracking_carrier + " " : "") + tracking : "";
  const eta = adminOrderEta(o);
  const lines = {
    wa_eta: eta
      ? "a quick update: we expect your " + suit + " to " + (pickup ? "be ready for pickup" : "arrive") + " between " + eta.from + " and " + eta.to + ". We'll let you know as soon as " + (many ? "they're" : "it's") + (pickup ? " ready." : " on " + (many ? "their" : "its") + " way.")
      : "",
    "": "thanks for your order. We have everything we need and will keep you posted as your " + suit + " " + (many ? "are" : "is") + " made.",
    sent_to_factory: "a quick update: your " + suit + " " + is + " now in production. We'll keep you posted along the way.",
    cutting: "a quick update: your fabric is being cut to your measurements.",
    sewing: "a quick update: our tailors are sewing your " + suit + " now.",
    finishing: "a quick update: your " + suit + " " + is + " being finished, pressed and checked.",
    wa_finished: "good news: your " + suit + " " + is + " finished.",
    wa_arranging: "your " + suit + " " + is + " finished and we're arranging " + (many ? "their" : "its") + " shipment to us.",
    factory_shipped: "your " + suit + " " + is + " on " + (many ? "their" : "its") + " way to us. Once " + (many ? "they arrive" : "it arrives") + ", we'll give " + it + " a final inspection.",
    wa_arrived: "your " + suit + " " + (many ? "have" : "has") + " arrived with us. We'll give " + it + " a final inspection and let you know as soon as " + (many ? "they're" : "it's") + " " + (pickup ? "ready for pickup." : "on " + (many ? "their" : "its") + " way to you."),
    final_check: pickup
      ? "your " + suit + " " + is + " ready for pickup. Reply here and we'll set a time."
      : "your " + suit + " arrived with us and " + is + " getting a final inspection before we ship " + it + " to you.",
    shipped: "your " + suit + " " + (many ? "have" : "has") + " shipped." + track,
    out_for_delivery: "your " + suit + " " + is + " out for delivery and should arrive today." + track,
    delivered: (pickup ? "thanks for picking up your " + suit + "." : "your " + suit + " " + (many ? "were" : "was") + " delivered.") +
      " We hope you love " + it + ". If anything about the fit isn't right, just reply here.",
  };
  const body = lines[step] ? lines[step] : lines[""];
  return "Hi " + first + ", " + body + "\n\nScott's Suits";
}

function adminWhatsAppPanel(o) {
  const panel = document.createElement("div");
  panel.className = "admin-label admin-wa";
  const digits = waPhoneDigits(o.customer_phone);
  const pickup = o.fulfillment === "pickup";
  // The order's steps, plus message-only steps between finishing and our
  // final inspection (Daniel, 2026-11-25). Labels are for Daniel only.
  const extra = { finishing: [["wa_finished", "Finished at the factory"], ["wa_arranging", "Arranging shipment to me"]], factory_shipped: [["wa_arrived", "Delivered to me"]] };
  const steps = [];
  SHIPPING_STATUSES.forEach((s) => {
    if (pickup && (s[0] === "shipped" || s[0] === "out_for_delivery")) return;
    steps.push(s[0] === "factory_shipped" ? [s[0], "On its way from the factory to me"] : s);
    (extra[s[0]] || []).forEach((x) => steps.push(x));
  });
  // Estimated delivery date (Daniel, 2026-11-27), while there is one.
  const eta = adminOrderEta(o);
  if (eta) steps.unshift(["wa_eta", (pickup ? "Estimated pickup date: " : "Estimated delivery: ") + eta.text]);
  panel.innerHTML =
    '<label class="admin-wa-step">Update<select></select></label>' +
    '<textarea class="admin-wa-text" rows="5" aria-label="WhatsApp message"></textarea>' +
    '<div class="admin-ship-actions"><a class="btn-primary admin-wa-open" target="_blank" rel="noopener">Open in WhatsApp</a>' +
    '<a class="admin-ship-factory admin-wa-sms">Send as text message</a></div>' +
    '<p class="account-section-note admin-wa-note"></p>';
  const sel = panel.querySelector("select");
  steps.forEach(([key, label]) => {
    const opt = document.createElement("option");
    opt.value = key;
    opt.textContent = pickup && key === "final_check" ? "Ready for pickup" : pickup && key === "delivered" ? "Picked up" : label;
    sel.appendChild(opt);
  });
  sel.value = steps.some((s) => s[0] === (o.shipping_status || "")) ? o.shipping_status || "" : "";
  const text = panel.querySelector("textarea");
  const open = panel.querySelector(".admin-wa-open");
  // Not on WhatsApp: the site can't tell (wa.me never reports back), but
  // WhatsApp itself says "isn't on WhatsApp", so the same text can go as a
  // plain text message instead (Daniel, 2026-11-25).
  const sms = panel.querySelector(".admin-wa-sms");
  const sync = () => {
    const body = encodeURIComponent(text.value.trim());
    open.href = "https://wa.me/" + digits + "?text=" + body;
    sms.href = "sms:+" + digits + (/iPhone|iPad|iPod|Macintosh/.test(navigator.userAgent) ? "&" : "?") + "body=" + body;
  };
  const fill = () => { text.value = waUpdateText(o, sel.value); sync(); };
  sel.addEventListener("change", fill);
  text.addEventListener("input", sync);
  panel.querySelector(".admin-wa-note").textContent =
    "To " + (o.customer_phone || "") + ". Opens your WhatsApp with this message typed in. Nothing is sent until you tap Send there. If WhatsApp says the number isn't on WhatsApp, it didn't send: tap Send as text message instead.";
  fill();
  return panel;
}

// One order in All Orders: a summary line (customer, date, suits, shipping
// step, total) that opens to the order's details, one card per suit and the
// whole-order controls.
function adminOrderRow(o) {
  const row = document.createElement("details");
  row.className = "admin-ship-row";
  const date = o.created_at ? new Date(o.created_at).toLocaleDateString() : "";
  const suits = o.suits > 1 ? o.suits + " suits" : "1 suit";
  row.innerHTML =
    '<summary class="admin-order-summary"><div class="admin-order-who"><b></b><span class="admin-order-sub"></span></div>' +
    '<div class="admin-order-tags"><span class="admin-badge admin-ship-badge"></span><span class="past-order-total"></span></div>' +
    '<span class="account-collapse-chevron" aria-hidden="true"></span></summary>' +
    '<div class="admin-order-body"><dl class="admin-order-info"></dl>' +
    '<div class="admin-order-manage"><span class="admin-order-label">Order</span><div class="admin-ship-actions">' +
    '<button type="button" class="admin-ship-factory admin-ship-send">Send to factory</button>' +
    '<button type="button" class="admin-ship-factory admin-ship-label">Shipping label</button>' +
    '<button type="button" class="admin-ship-factory admin-ship-wa">WhatsApp update</button>' +
    '<button type="button" class="admin-ship-factory admin-ship-edit">Edit order</button>' +
    '<button type="button" class="admin-ship-delete">Delete order</button><p class="admin-ship-result" hidden></p></div></div></div>';
  // Customer-typed text goes in with textContent, never as HTML.
  const name = row.querySelector(".admin-order-who b");
  name.textContent = (o.customer_name || "No name") + (o.admin_no_payment ? " (admin order)" : "");
  if (o.brand && o.brand !== "scott" && SITE_BRANDS[o.brand]) name.textContent += " \u00b7 " + SITE_BRANDS[o.brand].name;
  row.querySelector(".admin-order-sub").textContent = [date, suits].filter(Boolean).join(" \u00b7 ");
  const shipBadge = row.querySelector(".admin-ship-badge");
  shipBadge.textContent = adminOrderAwaitingMeasurements(o.order_id) ? "Waiting for measurements" : o.fulfillment === "pickup" && o.shipping_status === "final_check" ? "At the shop for pickup" : shippingLabel(o.shipping_status) || "Order received";
  row.querySelector(".past-order-total").textContent = adminBrandHidesPrice(o.brand) ? "" : "$" + (Number(o.total || 0) + Number(o.protection_usd || 0)).toFixed(0);
  const info = row.querySelector(".admin-order-info");
  const protection = adminProtectionLabel(o).replace(/^Alteration Protection: /, "");
  const eta = adminOrderEta(o);
  const orderCost = adminOrderFactoryCost(o);
  [["Email", o.customer_email], ["Phone", o.customer_phone], ["Payment", adminPaymentLabel(o)], ["Factory cost", orderCost == null ? "" : moneyText(orderCost)], ["Profit", adminProfitLabel(o)], ["Alteration Protection", protection], [eta ? eta.label : "", eta ? eta.text : ""]].forEach(([k, v]) => {
    if (!v) return;
    const dt = document.createElement("dt");
    dt.textContent = k;
    const dd = document.createElement("dd");
    dd.textContent = v;
    info.append(dt, dd);
  });
  const hasSuitCards = !!(o.fabrics && o.fabrics.length);
  const trackBox = adminTrackingBox(o, row);
  info.after(trackBox);
  if (hasSuitCards) trackBox.after(adminFabricList(o));
  const result = row.querySelector(".admin-ship-result");
  const editBtn = row.querySelector(".admin-ship-edit");
  editBtn.addEventListener("click", () => startAdminOrderEdit(o, editBtn));
  // Orders with suit cards send each suit from its own card; the order-wide
  // Send to factory only stays for orders without them.
  const factoryBtn = row.querySelector(".admin-ship-send");
  if (hasSuitCards) factoryBtn.remove();
  else if (adminAwaitingPayment(o)) {
    factoryBtn.disabled = true;
    factoryBtn.textContent = "Factory: waiting for payment";
  } else if (adminOrderAwaitingMeasurements(o.order_id)) {
    factoryBtn.disabled = true;
    factoryBtn.textContent = "Factory: waiting for measurements";
  }
  let factoryPanel = null;
  factoryBtn.addEventListener("click", () => {
    if (factoryPanel) {
      factoryPanel.remove();
      factoryPanel = null;
      return;
    }
    factoryPanel = adminFactoryPanel(o);
    row.querySelector(".admin-order-manage").appendChild(factoryPanel);
  });
  // "Shipping label": rates for the order's address, then Buy label (Daniel,
  // 2026-11-10: automate shipping). Not for in-store pickup.
  const labelBtn = row.querySelector(".admin-ship-label");
  if (o.fulfillment === "pickup") labelBtn.remove();
  else {
    const bought = (o.labels || []).filter((l) => l.status !== "refunded" && !l.test_mode);
    if (bought.length) labelBtn.textContent = "Shipping label \u2713";
    let labelPanel = null;
    labelBtn.addEventListener("click", () => {
      if (labelPanel) {
        labelPanel.remove();
        labelPanel = null;
        return;
      }
      labelPanel = adminLabelPanel(o, labelBtn);
      row.querySelector(".admin-order-manage").appendChild(labelPanel);
    });
  }
  // "WhatsApp update": Scott's Suits orders only; greyed out with no usable phone.
  const waBtn = row.querySelector(".admin-ship-wa");
  if (o.brand && o.brand !== "scott") waBtn.remove();
  else if (!waPhoneDigits(o.customer_phone)) {
    waBtn.disabled = true;
    waBtn.textContent = "WhatsApp: no phone number";
  } else {
    let waPanel = null;
    waBtn.addEventListener("click", () => {
      if (waPanel) {
        waPanel.remove();
        waPanel = null;
        return;
      }
      waPanel = adminWhatsAppPanel(o);
      row.querySelector(".admin-order-manage").appendChild(waPanel);
    });
  }
  const deleteBtn = row.querySelector(".admin-ship-delete");
  deleteBtn.addEventListener("click", async () => {
    const name = o.customer_name || "No name";
    const msg =
      "Delete this order?\n\n" + name + " \u00b7 " + date + " \u00b7 " + suits + " \u00b7 $" + Number(o.total || 0).toFixed(0) +
      "\nOrder " + o.order_id + "\n\nThis can\u2019t be undone.";
    if (!window.confirm(msg)) return;
    deleteBtn.disabled = true;
    result.hidden = false;
    result.textContent = "Deleting...";
    try {
      const { data, error } = await getSupabase().rpc("admin_delete_order", { p_order_id: o.order_id });
      if (error) throw error;
      if (!data) throw new Error("order not found");
      row.remove();
      if (adminOrdersList && !adminOrdersList.querySelector(".admin-ship-row")) {
        adminOrdersList.innerHTML = '<p class="account-section-note">No orders yet.</p>';
      }
      loadOrderHistory();
    } catch (err) {
      console.error(err);
      result.textContent = "Couldn\u2019t delete: " + (err.message || err);
      deleteBtn.disabled = false;
    }
  });
  return row;
}

// ---- Admin: shipping labels (shipping-label edge function) ----
// Opens with rates for one box (15x12x10 in, 3.25 lb a suit, Daniel's real
// box) to the order's address, cheapest picked. Size and weight can be
// changed and quoted again. Buy label asks first, then saves the label, its
// real cost and tracking on the order, marks it "Shipped to you" and emails
// the customer. Nothing is bought without that tap.
const LABEL_FN_URL = typeof SUPABASE_URL !== "undefined" && SUPABASE_URL ? SUPABASE_URL + "/functions/v1/shipping-label" : "";
async function callLabelFn(payload) {
  const headers = Object.assign({ "Content-Type": "application/json", apikey: SUPABASE_ANON_KEY }, await suitImageAuthHeaders());
  const res = await fetch(LABEL_FN_URL, { method: "POST", headers, body: JSON.stringify(payload) });
  const r = await res.json().catch(() => ({}));
  if (!res.ok) {
    const e = new Error(r.error || "error " + res.status);
    e.data = r;
    throw e;
  }
  return r;
}
function labelMoney(n) {
  return "$" + Number(n || 0).toFixed(2);
}
function adminLabelPanel(o, labelBtn) {
  const panel = document.createElement("div");
  panel.className = "admin-label";
  panel.innerHTML =
    '<div class="admin-label-bought"></div>' +
    '<p class="admin-label-to account-section-note"></p>' +
    '<div class="admin-label-box">' +
    '<label>Box (in)<span><input type="number" inputmode="decimal" step="0.5" min="1" class="lb-l" aria-label="Length">×' +
    '<input type="number" inputmode="decimal" step="0.5" min="1" class="lb-w" aria-label="Width">×' +
    '<input type="number" inputmode="decimal" step="0.5" min="1" class="lb-h" aria-label="Height"></span></label>' +
    '<label>Weight (lb)<input type="number" inputmode="decimal" step="0.1" min="0.1" class="lb-lb"></label>' +
    '<button type="button" class="admin-ship-factory lb-quote">Get rates</button></div>' +
    '<div class="admin-label-rates"></div>' +
    '<div class="admin-ship-actions"><button type="button" class="btn-primary lb-buy" hidden>Buy label</button></div>' +
    '<p class="admin-label-msg" hidden></p>' +
    '<details class="admin-label-hand"><summary>Bought the label somewhere else? Enter tracking</summary>' +
    '<div class="admin-label-box"><label>Carrier<select class="lb-carrier"><option>USPS</option><option>UPS</option><option>FedEx</option><option>DHL</option><option>Other</option></select></label>' +
    '<label>Tracking number<input type="text" class="lb-track" autocomplete="off" spellcheck="false"></label>' +
    '<button type="button" class="btn-primary lb-hand-save">Save and email customer</button></div>' +
    '<p class="admin-label-hand-msg account-section-note" hidden></p></details>';
  const $ = (c) => panel.querySelector(c);
  const msg = $(".admin-label-msg");
  const say = (t) => { msg.hidden = !t; msg.textContent = t || ""; };
  const ratesBox = $(".admin-label-rates");
  const buyBtn = $(".lb-buy");
  const quoteBtn = $(".lb-quote");
  let rates = [];
  let mode = "";
  let labels = (o.labels || []).slice();

  const showBought = () => {
    const box = $(".admin-label-bought");
    box.innerHTML = "";
    labels.filter((l) => l.status !== "refunded").forEach((l) => {
      const line = document.createElement("div");
      line.className = "admin-label-line";
      line.innerHTML = '<span></span><a class="admin-ship-factory" target="_blank" rel="noopener">Print label</a>' +
        '<button type="button" class="admin-ship-delete lb-refund">Refund</button>';
      line.querySelector("span").textContent =
        (l.test_mode ? "[TEST] " : "") + [l.carrier, l.service].filter(Boolean).join(" ") + " · " + labelMoney(l.cost_usd) +
        " · " + (l.tracking_number || "no tracking") + (l.status === "refund_pending" ? " · refund pending" : "");
      const a = line.querySelector("a");
      if (l.label_url) a.href = l.label_url;
      else a.remove();
      const rf = line.querySelector(".lb-refund");
      if (l.status !== "bought" || !l.id) rf.remove();
      else rf.addEventListener("click", async () => {
        if (!window.confirm("Refund this " + (l.carrier || "") + " label (" + labelMoney(l.cost_usd) + ")?\n\nOnly for a label that was never used. The order goes back to “Final inspection with us”.")) return;
        rf.disabled = true;
        say("Asking Shippo for the refund...");
        try {
          const r = await callLabelFn({ action: "refund", label_id: l.id });
          l.status = r.status;
          say(r.status === "refunded" ? "Refunded." : "Refund requested. Shippo usually finishes it within a few days.");
          showBought();
        } catch (err) {
          rf.disabled = false;
          say("Couldn’t refund: " + (err.message || err));
        }
      });
      box.appendChild(line);
    });
    if (o.shipping_usd != null && labels.some((l) => l.status !== "refunded" && !l.test_mode)) {
      const paid = document.createElement("p");
      paid.className = "account-section-note";
      paid.textContent = "Customer paid " + labelMoney(o.shipping_usd) + " for shipping.";
      box.appendChild(paid);
    }
  };

  const showRates = () => {
    ratesBox.innerHTML = "";
    rates.slice(0, 6).forEach((r, i) => {
      const lab = document.createElement("label");
      lab.className = "admin-label-rate";
      lab.innerHTML = '<input type="radio" name="lbrate-' + escapeAttr(o.order_id) + '"><span></span><b></b>';
      lab.querySelector("input").value = r.id;
      lab.querySelector("input").checked = i === 0;
      lab.querySelector("span").textContent = r.carrier + " " + r.service + (r.days ? " · about " + r.days + (r.days === 1 ? " day" : " days") : "") + (i === 0 ? " · cheapest" : "");
      lab.querySelector("b").textContent = labelMoney(r.amount);
      lab.querySelector("input").addEventListener("change", setBuy);
      ratesBox.appendChild(lab);
    });
    if (!rates.length) ratesBox.innerHTML = '<p class="account-section-note">No rates came back for this package.</p>';
    setBuy();
  };
  function picked() {
    const el = ratesBox.querySelector("input:checked");
    return el ? rates.find((r) => r.id === el.value) : null;
  }
  function setBuy() {
    const r = picked();
    buyBtn.hidden = !r;
    if (r) buyBtn.textContent = (mode === "test" ? "Buy TEST label " : "Buy label ") + labelMoney(r.amount);
  }

  const quote = async () => {
    quoteBtn.disabled = true;
    buyBtn.hidden = true;
    say("Getting rates...");
    try {
      const num = (c) => Number($(c).value) || undefined;
      const r = await callLabelFn({ action: "quote", order_id: o.order_id, length: num(".lb-l"), width: num(".lb-w"), height: num(".lb-h"), weight: num(".lb-lb") });
      mode = r.mode;
      rates = r.rates || [];
      if (r.labels) labels = r.labels;
      $(".lb-l").value = r.parcel.length;
      $(".lb-w").value = r.parcel.width;
      $(".lb-h").value = r.parcel.height;
      $(".lb-lb").value = r.parcel.weight;
      $(".admin-label-to").textContent = "To: " + r.address + (r.address_ok ? "" : " ⚠ Shippo couldn’t confirm this address" + (r.address_notes && r.address_notes.length ? ": " + r.address_notes.join("; ") : "") + ". Check it before buying.");
      say(r.mode === "test" ? "Shippo is in TEST mode: labels are free samples and nothing is sent to the customer." : "");
      showBought();
      showRates();
    } catch (err) {
      say("Couldn’t get rates: " + (err.message || err));
    } finally {
      quoteBtn.disabled = false;
    }
  };
  quoteBtn.addEventListener("click", quote);

  buyBtn.addEventListener("click", async () => {
    const r = picked();
    if (!r) return;
    const has = labels.filter((l) => l.status !== "refunded" && (mode === "test") === !!l.test_mode);
    if (!window.confirm(
      "Buy a " + r.carrier + " " + r.service + " label for " + labelMoney(r.amount) + "?\n\n" +
      (o.customer_name || "Customer") + " · " + $(".lb-l").value + "×" + $(".lb-w").value + "×" + $(".lb-h").value + " in, " + $(".lb-lb").value + " lb" +
      (has.length ? "\n\nThis order already has a label. This buys a second one." : "") +
      (mode === "test" ? "\n\nTest mode: free sample label." : "\n\nYour Shippo account is charged. The customer is emailed the tracking number and the order is marked Shipped.")
    )) return;
    buyBtn.disabled = true;
    quoteBtn.disabled = true;
    say("Buying the label...");
    try {
      const b = await callLabelFn({ action: "buy", order_id: o.order_id, rate_id: r.id, again: has.length > 0 });
      labels.push(Object.assign({ id: null }, b));
      rates = [];
      showRates();
      showBought();
      const n = b.notified;
      const sent = b.test_mode ? "" : !n ? "" : n.email && n.email.ok ? (n.live ? " Customer emailed the tracking." : " Test mode: the email went to you, not the customer.") : " The email didn’t go out" + (n.error ? ": " + n.error : "") + ".";
      say("Label bought: " + b.carrier + " " + b.tracking_number + " (" + labelMoney(b.cost_usd) + ")." + (b.test_mode ? "" : " Order marked Shipped to you.") + sent + " Tap Print label.");
      if (!b.test_mode) {
        o.tracking_carrier = b.carrier;
        o.tracking_number = b.tracking_number;
        o.shipping_status = "shipped";
        const shipRow = panel.closest(".admin-ship-row");
        if (shipRow) shipRow.dispatchEvent(new CustomEvent("admin-tracking-changed"));
        labelBtn.textContent = "Shipping label ✓";
        const badge = panel.closest(".admin-ship-row") && panel.closest(".admin-ship-row").querySelector(".admin-ship-badge");
        if (badge) badge.textContent = shippingLabel("shipped");
      }
      if (b.label_url) window.open(b.label_url, "_blank", "noopener");
    } catch (err) {
      say("Couldn’t buy the label: " + (err.message || err));
    } finally {
      buyBtn.disabled = false;
      quoteBtn.disabled = false;
    }
  });

  // Tracking from a label bought by hand (Shippo app, post office): saved on
  // the order as "Shipped to you" and the customer gets the shipped email
  // with the tracking link (send-shipping-update), same as a label bought here.
  const hand = $(".admin-label-hand");
  const handMsg = $(".admin-label-hand-msg");
  const handSay = (t) => { handMsg.hidden = !t; handMsg.textContent = t || ""; };
  if (o.tracking_number) {
    $(".lb-track").value = o.tracking_number;
    const c = $(".lb-carrier");
    if (o.tracking_carrier) c.value = Array.from(c.options).some((x) => x.value === o.tracking_carrier) ? o.tracking_carrier : "Other";
    hand.open = !(o.labels || []).some((l) => l.tracking_number === o.tracking_number);
    handSay("Saved on the order: " + (o.tracking_carrier || "") + " " + o.tracking_number + ".");
  }
  $(".lb-hand-save").addEventListener("click", async () => {
    const carrier = $(".lb-carrier").value;
    const tracking = $(".lb-track").value.replace(/\s+/g, "");
    if (!tracking) return handSay("Type the tracking number first.");
    if (!window.confirm("Mark " + (o.customer_name || "this order") + " as Shipped with " + carrier + " " + tracking + " and email the customer the tracking link?")) return;
    const btn = $(".lb-hand-save");
    btn.disabled = true;
    handSay("Saving...");
    try {
      const { error } = await getSupabase().rpc("admin_update_shipping", { p_order_id: o.order_id, p_status: "shipped", p_carrier: carrier, p_tracking: tracking });
      if (error) throw error;
      o.tracking_carrier = carrier;
      o.tracking_number = tracking;
      o.shipping_status = "shipped";
      const headers = Object.assign({ "Content-Type": "application/json", apikey: SUPABASE_ANON_KEY }, await suitImageAuthHeaders());
      const res = await fetch(SUPABASE_URL + "/functions/v1/send-shipping-update", { method: "POST", headers, body: JSON.stringify({ order_id: o.order_id }) });
      const n = await res.json().catch(() => ({}));
      const row = panel.closest(".admin-ship-row");
      const badge = row && row.querySelector(".admin-ship-badge");
      if (badge) badge.textContent = shippingLabel("shipped");
      if (row) row.dispatchEvent(new CustomEvent("admin-tracking-changed"));
      handSay("Saved. " + (n.email && n.email.ok ? (n.live ? "Customer emailed the tracking link." : "Test mode: the email went to you, not the customer.") : "The email didn\u2019t go out" + (n.error ? ": " + n.error : n.email && n.email.detail ? ": " + n.email.detail : "") + "."));
    } catch (err) {
      handSay("Couldn\u2019t save: " + (err.message || err));
    } finally {
      btn.disabled = false;
    }
  });

  // Daniel's box for 2 suits + hangers (2026-11-10): 15x12x10 in, 6 lb 8 oz.
  $(".lb-l").value = 15;
  $(".lb-w").value = 12;
  $(".lb-h").value = 10;
  $(".lb-lb").value = Math.max(1, Math.round(3.25 * (Number(o.suits) || 1) * 10) / 10);
  showBought();
  // An order that already has tracking doesn't fetch rates until asked.
  if (o.tracking_number && o.shipping_status && SHIPPING_WITH_TRACKING.includes(o.shipping_status)) say("This order is already shipped. Tap Get rates for another label.");
  else quote();
  return panel;
}

// "Send to factory": one block per suit of the order. Height and weight
// come from the order (the customer enters them with their measurements).
// Check shows the factory order the suit would make (codes, measurements,
// anything to fix by hand); Save draft saves it as a DRAFT on the factory site through the
// kute-factory edge function. Submit to factory (shown while it's a draft)
// submits that same draft for production after a confirm, so it can be done
// from a phone (Daniel, 2026-11-03); it never makes a second order. Factory status reads the factory's progress back and
// moves the order's shipping step forward to match (no message is sent).
const KUTE_FN_URL = typeof SUPABASE_URL !== "undefined" && SUPABASE_URL ? SUPABASE_URL + "/functions/v1/kute-factory" : "";

async function callKuteFn(payload) {
  const headers = Object.assign({ "Content-Type": "application/json" }, await suitImageAuthHeaders());
  const res = await fetch(KUTE_FN_URL, { method: "POST", headers, body: JSON.stringify(payload) });
  const r = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(r.error || "error " + res.status);
  return r;
}

function adminFactoryPanel(o) {
  const panel = document.createElement("div");
  panel.className = "admin-factory";
  panel.innerHTML = '<p class="account-section-note">Loading suits...</p>';
  (async () => {
    const { data, error } = await getSupabase().rpc("admin_order_suits", { p_order_id: o.order_id });
    if (error || !data || !data.length) {
      panel.innerHTML = '<p class="account-section-note">Couldn\u2019t load this order\u2019s suits' + (error ? ": " + escapeAttr(error.message) : "") + ".</p>";
      return;
    }
    panel.innerHTML = "";
    data.forEach((suit) => panel.appendChild(adminFactorySuit(suit, data.length, null, o.order_id)));
  })();
  return panel;
}

// The factory's expected finish date (its "Deal Date", saved from the
// hourly status check as factory_delivery_date), shown as its own badge on
// each suit card: "Factory finish date: Wed, Nov 4" while it's being made,
// "Finished at the factory" once it is.
function adminSuitDueText(f) {
  if (!f || !f.factory_order_no) return "";
  if (FACTORY_FINISHED.indexOf(f.factory_status) !== -1) return "Finished at the factory";
  const d = f.factory_delivery_date;
  if (!d) return "";
  return "Factory finish date: " + factoryDueEastern(d);
}
// The factory sends a date only, on China time (UTC+8, no daylight saving).
// We read it as "done by the end of that China day" and show that moment in
// New York time: 11 AM ET in winter (EST), noon in summer (EDT).
function factoryDueEastern(d) {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(d || ""));
  if (!m) return String(d || "");
  // Midnight at the end of the China day = 16:00 UTC on that date.
  const t = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3], 16, 0, 0));
  const tz = "America/New_York";
  const thisYear = +new Intl.DateTimeFormat("en-US", { timeZone: tz, year: "numeric" }).format(new Date());
  const day = t.toLocaleDateString("en-US", { timeZone: tz, weekday: "short", month: "short", day: "numeric", year: +m[1] === thisYear ? undefined : "numeric" });
  const time = t.toLocaleTimeString("en-US", { timeZone: tz, hour: "numeric", minute: "2-digit" }).replace(":00", "");
  return day + ", by " + time + " ET";
}
function adminShowSuitDue(el, f) {
  if (!el) return;
  const t = adminSuitDueText(f);
  el.textContent = t;
  el.title = f && f.factory_delivery_date ? "Factory date (China time): " + f.factory_delivery_date : "";
  el.hidden = !t;
  el.classList.toggle("is-done", !!f && FACTORY_FINISHED.indexOf(f.factory_status) !== -1);
}

function adminFactorySuitState(suit, noDue) {
  if (!suit.factory_order_no) return suit.factory_error ? "Not saved: " + suit.factory_error : "Not sent yet";
  return (
    "Factory order " + suit.factory_order_no + " \u00b7 " + (suit.factory_status || "Draft") +
    (suit.factory_delivery_date && !noDue ? " \u00b7 due " + factoryDueEastern(suit.factory_delivery_date) : "") +
    (suit.factory_waybill ? " \u00b7 waybill " + suit.factory_waybill : "") +
    (suit.factory_error ? " \u00b7 " + suit.factory_error : "")
  );
}

// The measurement check box on a suit's factory tools: loads the suit's
// order row and lists what checkSuitMeasurements finds. "block" items must be
// fixed (Edit suit); "warn" items need "I confirmed these" ticked, which is
// remembered on this device until the numbers change. Returns { ok() }.
function adminMeasureCheck(el, suit, orderId, onChange) {
  let state = "loading";
  let orderRows = [];
  let confirmed = false;
  const key = "scott_mcheck_" + suit.id;
  const submitted = () => !!suit.factory_order_no && FACTORY_DRAFT_STATUSES.indexOf(suit.factory_status || "Draft") === -1;
  const render = (row) => {
    if (!row) {
      state = "error";
      el.className = "mcheck is-block";
      el.innerHTML = '<p class="mcheck-head">Couldn\u2019t load the measurements to check them.</p><button type="button" class="mcheck-again">Check again</button>';
      el.querySelector(".mcheck-again").addEventListener("click", load);
      onChange();
      return;
    }
    if (row.measure_type === MEASUREMENTS_PENDING) {
      state = "block";
      el.className = "mcheck is-block";
      el.innerHTML = '<p class="mcheck-head">Waiting on the customer\u2019s measurements.</p>';
      onChange();
      return;
    }
    const r = checkSuitMeasurements(row, row.suit_type, row.measure_type);
    const sig = measureCheckSignature(row);
    let saved = "";
    try { saved = localStorage.getItem(key) || ""; } catch (e) { /* not kept */ }
    confirmed = r.status === "warn" && saved === sig;
    state = r.status;
    const blocks = r.items.filter((x) => x.level === "block");
    const warns = r.items.filter((x) => x.level === "warn");
    const mode = row.measure_type === "body" ? "Body measurements" : "Finished sizes";
    const list = (arr) => "<ul>" + arr.map((x) => "<li>" + escapeAttr(measureCheckItemText(x)) + "</li>").join("") + "</ul>";
    el.className = "mcheck is-" + r.status;
    el.innerHTML =
      '<p class="mcheck-head"></p>' +
      (blocks.length ? '<p class="mcheck-sub">Fix before sending:</p>' + list(blocks) : "") +
      (warns.length ? '<p class="mcheck-sub">Double-check with the customer:</p>' + list(warns) : "") +
      (r.status !== "pass" && measureFixFieldIds(r).length ? '<button type="button" class="mcheck-fix">Fix just these</button>' : "") +
      (r.status === "warn" ? '<label class="mcheck-ok"><input type="checkbox"> I confirmed these with the customer</label>' : "") +
      '<button type="button" class="mcheck-again">Check again</button>';
    el.querySelector(".mcheck-head").textContent =
      (r.status === "pass" ? "\u2713 Measurements look right" : r.status === "warn" ? "\u26a0 " + warns.length + " to double-check" : "\u2715 " + blocks.length + " to fix" + (warns.length ? ", " + warns.length + " to double-check" : "")) +
      " \u00b7 " + mode + (submitted() ? " \u00b7 already submitted" : "");
    const box = el.querySelector(".mcheck-ok input");
    if (box) {
      box.checked = confirmed;
      box.addEventListener("change", () => {
        confirmed = box.checked;
        try {
          if (confirmed) localStorage.setItem(key, sig);
          else localStorage.removeItem(key);
        } catch (e) { /* only for this visit */ }
        onChange();
      });
    }
    const fixBtn = el.querySelector(".mcheck-fix");
    if (fixBtn) fixBtn.addEventListener("click", () => adminFixMeasurements(row));
    el.querySelector(".mcheck-again").addEventListener("click", load);
    onChange();
  };
  // Only the flagged numbers, saved straight onto this suit's order row
  // (admin_update_order changes just the columns sent; every suit of the
  // order is listed so none is dropped). The spec text gets the new lines.
  const adminFixMeasurements = (row) => {
    openMeasureFixSheet({
      values: row,
      type: row.suit_type,
      mode: row.measure_type,
      title: "Fix just these \u00b7 " + (row.customer_name || "Suit " + (row.suit_number || 1)),
      lead: "Only the flagged numbers. Saved to this suit\u2019s order; the rest stay as they are.",
      saveLabel: "Save to order",
      acceptLabel: null,
      onSave: async (changed) => {
        if (!Object.keys(changed).length) return null;
        const patch = Object.assign({ id: row.id }, changed);
        let text = row.client_form_text || "";
        Object.keys(changed).forEach((id) => {
          const m = MEASUREMENTS.find((x) => x.id === id);
          if (m) text = measureSummaryTextPatch(text, m, changed[id]);
        });
        if (text !== (row.client_form_text || "")) patch.client_form_text = text;
        const suits = (orderRows.length ? orderRows : [row]).map((x) => (x.id === row.id ? patch : { id: x.id }));
        const { error } = await getSupabase().rpc("admin_update_order", { p_order_id: orderId, p_suits: suits });
        if (error) return "Couldn\u2019t save: " + error.message;
        load();
        if (suit.factory_order_no && FACTORY_DRAFT_STATUSES.indexOf(suit.factory_status || "Draft") !== -1) {
          setTimeout(() => alert("Saved. Tap Update draft at factory to send the new numbers."), 50);
        }
        return null;
      },
    });
  };
  async function load() {
    state = "loading";
    el.className = "mcheck";
    el.innerHTML = '<p class="mcheck-head">Checking measurements...</p>';
    onChange();
    let row = null;
    try {
      const { data, error } = await getSupabase().rpc("admin_order_rows", { p_order_id: orderId });
      if (!error && data) {
        orderRows = data;
        row = data.find((x) => x.id === suit.id) || null;
      }
    } catch (e) {
      console.error(e);
    }
    render(row);
  }
  if (!orderId) {
    el.remove();
    return null;
  }
  load();
  return { ok: () => state === "pass" || (state === "warn" && confirmed) };
}

// stateEl: inside a suit card, the card's header shows the factory order
// line, so this block leaves out its own header.
function adminFactorySuit(suit, count, stateEl, orderId) {
  const box = document.createElement("div");
  box.className = "admin-factory-suit";
  box.innerHTML =
    '<div class="admin-factory-head"><b></b><span class="admin-factory-state"></span></div>' +
    '<div class="mcheck"><p class="mcheck-head">Checking measurements...</p></div>' +
    '<div class="admin-ship-actions">' +
    '<button type="button" class="admin-ship-factory fac-check">Check</button>' +
    '<button type="button" class="btn-primary fac-draft">Save draft at factory</button>' +
    '<button type="button" class="admin-ship-factory fac-status">Factory status</button>' +
    '<button type="button" class="btn-primary fac-submit" hidden>Submit to factory</button>' +
    "</div>" +
    '<button type="button" class="admin-fac-redraft" hidden>Deleted at the factory? Save a new draft</button>' +
    '<pre class="admin-factory-out" hidden></pre>';
  box.querySelector("b").textContent = (count > 1 ? "Suit " + suit.suit_number + " \u00b7 " : "") + adminSuitTypeLabel(suit.suit_type);
  if (stateEl) box.querySelector(".admin-factory-head").remove();
  const state = stateEl || box.querySelector(".admin-factory-state");
  const out = box.querySelector(".admin-factory-out");
  const draftBtn = box.querySelector(".fac-draft");
  const statusBtn = box.querySelector(".fac-status");
  const submitBtn = box.querySelector(".fac-submit");
  const redraftBtn = box.querySelector(".admin-fac-redraft");
  const buttons = box.querySelectorAll("button");
  const showState = () => {
    state.textContent = adminFactorySuitState(suit, !!stateEl);
    if (stateEl) adminShowSuitDue(stateEl.parentNode.querySelector(".admin-suit-due"), suit);
    statusBtn.hidden = !suit.factory_order_no;
    submitBtn.hidden = !suit.factory_order_no || FACTORY_DRAFT_STATUSES.indexOf(suit.factory_status || "Draft") === -1;
    draftBtn.textContent = suit.factory_order_no ? "Update draft at factory" : "Save draft at factory";
    // Submitted (no longer a draft): the factory won't take changes from here.
    draftBtn.hidden = !!suit.factory_order_no && FACTORY_DRAFT_STATUSES.indexOf(suit.factory_status || "Draft") === -1;
    // The factory's API can't tell that a draft was deleted from My Cart on
    // its site (it still says "Stay Payments"), so the admin says so here.
    redraftBtn.hidden = !suit.factory_order_no || FACTORY_DRAFT_STATUSES.indexOf(suit.factory_status || "Draft") === -1;
    gate();
  };
  // Measurement check: Save draft / Submit stay off until it passes, or
  // its double-check items are ticked as confirmed (Daniel, 2026-11-12).
  let mcheck = null;
  const measureOk = () => !mcheck || mcheck.ok();
  function gate() {
    if (!mcheck) return;
    const ok = mcheck.ok();
    [draftBtn, submitBtn, redraftBtn].forEach((b) => {
      b.disabled = !ok;
      b.title = ok ? "" : "Check the measurements first";
    });
  }
  mcheck = adminMeasureCheck(box.querySelector(".mcheck"), suit, orderId, () => gate());
  showState();
  // Height and weight always come from the order (kute-factory reads them).
  const params = () => ({ id: suit.id });
  const run = async (label, fn) => {
    buttons.forEach((b) => (b.disabled = true));
    out.hidden = false;
    out.textContent = label;
    try {
      out.textContent = await fn();
    } catch (err) {
      console.error(err);
      out.textContent = "Couldn\u2019t reach the factory link: " + (err.message || err);
    } finally {
      buttons.forEach((b) => (b.disabled = false));
      gate();
    }
  };
  const lines = (title, list) => (list && list.length ? title + "\n" + list.map((w) => "\u2022 " + w).join("\n") + "\n\n" : "");

  box.querySelector(".fac-check").addEventListener("click", () =>
    run("Checking...", async () => {
      const r = await callKuteFn(Object.assign({ action: "factory_preview" }, params()));
      return (
        lines("Fix before sending:", r.blocking) +
        lines("Check on the factory site:", r.warnings) +
        (r.blocking && r.blocking.length ? "" : "Ready to save as a draft.\n\n") +
        "What the factory gets:\n" + JSON.stringify(r.body, null, 2)
      );
    })
  );
  draftBtn.addEventListener("click", () =>
    measureOk() && run("Saving the draft at the factory...", async () => {
      const r = await callKuteFn(Object.assign({ action: "factory_draft" }, params()));
      if (r.blocking) return lines("Not sent. Fix first:", r.blocking) + lines("Also check:", r.warnings);
      suit.factory_error = r.error || null;
      if (r.ok) {
        suit.factory_order_no = r.orderNo;
        suit.factory_status = "Draft";
        suit.factory_delivery_date = r.deliveryDate || suit.factory_delivery_date;
      }
      showState();
      return (
        (r.ok
          ? "Saved as a draft: factory order " + r.orderNo + ". Tap Submit to factory when it\u2019s ready.\n\n"
          : "The factory didn\u2019t take it: " + r.error + "\n\n") + lines("Check on the factory site:", r.warnings)
      );
    })
  );
  redraftBtn.addEventListener("click", () => {
    if (!measureOk()) return;
    if (!window.confirm(
      "Did you delete draft " + suit.factory_order_no + " from My Cart on the factory site?\n\n" +
      "This saves this suit as a NEW draft at the factory. If the old draft is still there, the factory refuses it and nothing changes."
    )) return;
    run("Saving a new draft at the factory...", async () => {
      let r = await callKuteFn({ action: "factory_redraft", id: suit.id });
      if (r.blocking) return lines("Not sent. Fix first:", r.blocking) + lines("Also check:", r.warnings);
      if (!r.ok && r.needsNewRef) {
        // The factory's duplicate check still counts a deleted draft.
        if (!window.confirm(
          "The factory still counts " + r.ref + " as taken by draft " + suit.factory_order_no + ".\n\n" +
          "Check My Cart on the factory site. Only if " + suit.factory_order_no + " is NOT there, tap OK to save this suit as a new draft under " + r.nextRef + "."
        )) return "No new draft. Draft " + suit.factory_order_no + " is unchanged.";
        r = await callKuteFn({ action: "factory_redraft", id: suit.id, newRef: true });
      }
      if (!r.ok) return "No new draft: " + r.error;
      suit.factory_order_no = r.orderNo;
      suit.factory_status = "Draft";
      suit.factory_error = null;
      suit.factory_delivery_date = r.deliveryDate || null;
      showState();
      return (
        (r.sameNumber
          ? "The factory kept the same number, " + r.orderNo + ". Check My Cart on the factory site.\n\n"
          : "Saved as a new draft: factory order " + r.orderNo + " (was " + r.oldOrderNo + ")" + (r.ref ? ", reference " + r.ref : "") + ". Tap Submit to factory when it\u2019s ready.\n\n") +
        lines("Check on the factory site:", r.warnings)
      );
    });
  });
  submitBtn.addEventListener("click", () => {
    if (!measureOk()) return;
    if (!window.confirm(
      "Submit factory order " + suit.factory_order_no + " for production?\n\n" +
      "It is sent exactly as it was last saved here. Once submitted it can\u2019t be changed or cancelled from this page."
    )) return;
    run("Submitting to the factory...", async () => {
      const r = await callKuteFn({ action: "factory_submit", id: suit.id });
      if (r.blocking) return lines("Not submitted. Fix first:", r.blocking) + lines("Also check:", r.warnings);
      if (!r.ok) {
        suit.factory_error = r.error || null;
        showState();
        return "Not submitted: " + r.error;
      }
      suit.factory_error = null;
      if (r.status) suit.factory_status = r.status;
      else suit.factory_status = "Submitted";
      if (r.deliveryDate) suit.factory_delivery_date = r.deliveryDate;
      showState();
      return (
        "Submitted: factory order " + r.orderNo + (r.status ? " is now " + r.status : "") + "." +
        (r.status === "Stay Payments" ? "\nThe factory is waiting for payment on its site." : "") + "\n\n" +
        lines("Check on the factory site:", r.warnings)
      );
    });
  });
  statusBtn.addEventListener("click", () =>
    run("Asking the factory...", async () => {
      const r = await callKuteFn({ action: "factory_status", id: suit.id });
      if (!r.ok) return "Couldn\u2019t get the status: " + r.error;
      suit.factory_status = r.status;
      suit.factory_delivery_date = r.deliveryDate;
      suit.factory_waybill = r.waybill;
      showState();
      const step = shippingLabel(r.shippingStatus);
      const n = r.notified;
      const sent = !n ? "" : n.email && n.email.ok ? (n.live ? " Emailed the customer." : " Test mode: emailed you, not the customer.") : " The email didn\u2019t go out" + (n.error ? ": " + n.error : n.email && n.email.detail ? ": " + n.email.detail : "") + ".";
      return "Factory status: " + r.status + (step ? "\nCustomer sees: " + step + "." + sent : "");
    })
  );
  return box;
}

// ---------------------------------------------------------------------------
// "Edit order" (admin): loads a placed order's suits into the cart, so the
// admin changes them in the designer itself, where every option rule applies
// exactly as for a customer (hidden options, conflicts, measurement limits).
// Contact and shipping details are edited on the Personal Info page. "Save
// changes to order" writes the same order rows back (admin_update_order,
// supabase/sql/25_admin_edit_order.sql); payment, prices, shipping progress
// and factory fields never change. Whatever was in the admin's own cart is
// put aside and comes back when editing ends.
// ---------------------------------------------------------------------------
// suitNumber (from a suit card's "Edit suit"): opens that suit in the
// designer instead of going to checkout; the rest of the order still loads.
async function startAdminOrderEdit(o, btn, suitNumber) {
  if (!currentIsAdmin) return;
  if (adminEditState) {
    alert("You're already editing " + (adminEditState.name || "an order") + "'s order. Save or cancel that first (the bar at the top of the designer).");
    return;
  }
  if (adminRemakeState) {
    alert("You're remaking " + adminRemakeState.name + "'s suit. Place it or cancel first (the bar at the top of the designer).");
    return;
  }
  // No question first: the admin's own cart and design are put aside while
  // editing and come back on save or cancel, so nothing is lost (Daniel,
  // 2026-11-16: "it always thinks I'm in the middle of a suit").
  const label = btn.textContent;
  btn.disabled = true;
  btn.textContent = "Loading...";
  try {
    const { data, error } = await getSupabase().rpc("admin_order_rows", { p_order_id: o.order_id });
    if (error) throw error;
    if (!data || !data.length) throw new Error("order not found");
    saveDraft();
    let draft = null;
    let photos = null;
    try {
      draft = sessionStorage.getItem(DRAFT_STORAGE_KEY);
      photos = sessionStorage.getItem(DRAFT_STORAGE_KEY + "_photos");
    } catch (e) {
      // nothing to put back later
    }
    const items = [];
    for (const row of data) {
      const item = await cartItemFromOrderRow(row);
      item.adminRowId = row.id;
      item.adminSuitNumber = row.suit_number;
      items.push(item);
    }
    resetDesignerForNewSuit();
    designPreview = null;
    cartItems = items;
    const first = data[0];
    customerNameInput.value = first.customer_name || "";
    customerPhoneInput.value = formatUSPhoneNumber(first.customer_phone || "");
    customerEmailInput.value = first.customer_email || "";
    shippingAddress1Input.value = first.shipping_address_line1 || "";
    shippingAddress2Input.value = first.shipping_address_line2 || "";
    shippingCityInput.value = first.shipping_city || "";
    shippingStateInput.value = first.shipping_state || "";
    shippingZipInput.value = first.shipping_zip || "";
    shippingCountryInput.value = first.shipping_country || "";
    setFulfillmentChoice(first.fulfillment === "pickup" ? "pickup" : "ship");
    // Not editable here (it changes the price); kept only so the page's own
    // check passes.
    setAlterationChoice(first.alteration_protection ? "yes" : "no");
    adminEditState = {
      orderId: o.order_id,
      name: first.customer_name || "No name",
      rowIds: data.map((r) => r.id),
      atFactory: data.some((r) => r.factory_order_no),
      savedDraft: draft,
      savedPhotos: photos,
    };
    try {
      sessionStorage.setItem(ADMIN_EDIT_KEY, JSON.stringify(adminEditState));
    } catch (e) {
      // edit mode just won't survive a reload
    }
    if (closeAccountOverlay) closeAccountOverlay();
    markDesignStarted();
    renderCartBar();
    updateAdminEditUI();
    updateOrderSummaryUI();
    const reviewAt = items.findIndex((item) => item.needsReview);
    const suitAt = suitNumber ? items.findIndex((item) => (item.adminSuitNumber || 1) === suitNumber) : -1;
    if (suitAt !== -1) {
      loadCartItemIntoDesigner(suitAt);
      saveDraft();
      if (items[suitAt].needsReview) alert("This suit has " + items[suitAt].needsReview.join(", ") + " to fix (a choice that isn't offered anymore, or a missing or out-of-range measurement). Fix it, finish Measurements, then save the order.");
    } else if (reviewAt !== -1) {
      loadCartItemIntoDesigner(reviewAt);
      saveDraft();
      alert("Suit " + (reviewAt + 1) + " has " + items[reviewAt].needsReview.join(", ") + " to fix (a choice that isn't offered anymore, or a missing or out-of-range measurement). Fix it, finish Measurements, then save the order.");
    } else {
      saveDraft();
      goToCheckout();
    }
  } catch (err) {
    console.error(err);
    alert("Couldn’t open that order for editing: " + (err.message || err));
  } finally {
    btn.disabled = false;
    btn.textContent = label;
  }
}

// The bar at the top while editing, the Save button's label, and the parts
// of Personal Info that don't apply to an order already placed.
function updateAdminEditUI() {
  document.body.classList.toggle("admin-editing-order", !!adminEditState);
  const bar = document.getElementById("adminEditBar");
  if (bar) bar.hidden = !adminEditState;
  const who = document.getElementById("adminEditWho");
  if (who && adminEditState) who.textContent = "Editing " + adminEditState.name + "’s order";
}

async function saveAdminOrderEdit() {
  if (!adminEditState) return;
  // The suit open in the designer goes into the order as it is now, so a
  // change can be saved straight away from any step (no need to go through
  // Measurements and checkout first).
  if (pendingCommitIndex !== null && cartItems[pendingCommitIndex]) {
    const missing = []
      .concat(hasJacketStep() ? jacketDesigner.missingLabels() : [])
      .concat(isJacketOnlyType(currentSuitType) ? [] : pantsDesigner.missingLabels());
    if (missing.length) {
      alert("Suit " + (pendingCommitIndex + 1) + " still needs: " + missing.join(", "));
      return;
    }
    if (!commitCurrentSuitToCart()) return;
  }
  if (cartItems.some((item) => !item.adminRowId)) {
    alert("A suit was added while editing. Suits can't be added to an order already placed: remove it from the cart (or place it as a new order) and save again.");
    return;
  }
  const input = collectAndValidateOrderInput();
  if (!input) return;
  const removed = adminEditState.rowIds.length - cartItems.length;
  if (removed > 0 && !window.confirm(removed + (removed === 1 ? " suit was" : " suits were") + " removed from the cart. Save and delete " + (removed === 1 ? "it" : "them") + " from the order? Its price and payment don't change.")) return;
  const orderId = adminEditState.orderId;
  const btns = [submitBtn, document.getElementById("adminEditSaveBtn")].filter(Boolean);
  btns.forEach((b) => { b.disabled = true; b.textContent = "Saving..."; });
  try {
    const client = getSupabase();
    const liningUrls = await uploadLiningPhotos(orderId);
    // Every measurement field a suit can have is cleared first, so one the
    // suit no longer uses (finished sizes changed to body measurements, a
    // full suit changed to jacket only) doesn't stay on the row.
    const blank = { jacket_fit: null, pants_fit: null };
    MEASUREMENTS.forEach((m) => { if (!m.factoryOptional) blank[m.id] = null; });
    [JACKET_CATALOG, PANTS_CATALOG].forEach((cat) => Object.keys(cat).forEach((k) => (blank[cat[k].column] = null)));
    const suits = cartItems.map((item, i) => {
      let lining = liningUrls[i];
      // The photo already on the order, when re-uploading it didn't work.
      if (!lining && item.liningPhoto && liningUploadSurcharge(item.jacket) && item.adminSuitNumber === i + 1) {
        lining = client.storage.from("lining-photos").getPublicUrl(orderId + "/suit-" + (i + 1) + ".jpg").data.publicUrl;
      }
      const spec = suitSpecRow(item, i, cartItems.length, input.customerName, lining);
      Object.keys(spec).forEach((k) => spec[k] === undefined && delete spec[k]);
      return Object.assign({}, blank, spec, {
        id: item.adminRowId,
        customer_name: input.customerName,
        customer_phone: input.customerPhone,
        customer_email: input.customerEmail,
        shipping_address_line1: input.address1,
        shipping_address_line2: input.address2,
        shipping_city: input.city,
        shipping_state: input.state,
        shipping_zip: input.zip,
        shipping_country: input.country,
        fulfillment: input.fulfillment === "pickup" ? "pickup" : "ship",
      });
    });
    const { error } = await client.rpc("admin_update_order", { p_order_id: orderId, p_suits: suits });
    if (error) throw error;
    alert("Order saved." + (adminEditState.atFactory ? "\n\nThis order already has a factory draft: open Send to factory and press Update draft at factory to send the changes." : ""));
    endAdminOrderEdit();
  } catch (err) {
    console.error(err);
    alert("Couldn’t save the order: " + (err.message || err));
    btns.forEach((b) => (b.disabled = false));
    updateOrderSummaryUI();
    const barSave = document.getElementById("adminEditSaveBtn");
    if (barSave) barSave.textContent = "Save changes to order";
  }
}

// Puts the admin's own cart and design back and reopens All Orders.
function endAdminOrderEdit() {
  const state = adminEditState;
  try {
    sessionStorage.removeItem(ADMIN_EDIT_KEY);
    if (state && state.savedDraft) sessionStorage.setItem(DRAFT_STORAGE_KEY, state.savedDraft);
    else sessionStorage.removeItem(DRAFT_STORAGE_KEY);
    if (state && state.savedPhotos) sessionStorage.setItem(DRAFT_STORAGE_KEY + "_photos", state.savedPhotos);
    else sessionStorage.removeItem(DRAFT_STORAGE_KEY + "_photos");
  } catch (e) {
    // ignore
  }
  adminEditState = null;
  window.location.href = window.location.pathname + "?admin=orders";
}

(function () {
  const saveBtn = document.getElementById("adminEditSaveBtn");
  const cancelBtn = document.getElementById("adminEditCancelBtn");
  if (saveBtn) saveBtn.addEventListener("click", () => saveAdminOrderEdit());
  if (cancelBtn) {
    cancelBtn.addEventListener("click", () => {
      if (window.confirm("Stop editing this order? Changes you haven't saved are dropped.")) endAdminOrderEdit();
    });
  }
})();

// ---------------------------------------------------------------------------
// Admin: Remake suit (Daniel, 2026-12-17: "Save all measurements when I have
// to remake a suit for a client ... remake his previous suit with new
// updated measurements"). "Remake suit" on a suit card in All Orders:
// - the same design as that suit (every choice, fabric, monogram, lining),
// - the client's measurements as saved on their account NOW (Measure a
//   Client / My Account); a number they have no saved value for keeps the
//   old order's,
// - placed as a new no-payment order ($0) with the old order's contact and
//   shipping details, moved onto the client's account (their Past Orders)
//   with the old suit's picture, and the measurements it was made with are
//   saved back on their account. The old order is never changed.
// The admin's own cart and design are put aside and come back afterwards.
// ---------------------------------------------------------------------------
function remakeMeasurements(row, type, client) {
  const rowMode = row.measure_type === "body" ? "body" : "finished";
  const prof = client && client.measurements;
  const hasProf = !!prof && MEASUREMENTS.some((m) => Number(prof[m.id]) > 0);
  const profMode = hasProf ? (prof.measure_type === "body" ? "body" : "finished") : null;
  const base = {};
  // The old order's numbers fill any gap when the saved set is the same kind.
  if (!hasProf || profMode === rowMode) {
    MEASUREMENTS.forEach((m) => {
      const v = parseFloat(row[m.id]);
      if (v > 0) base[m.id] = v;
    });
    base.measure_type = rowMode;
    if (row.jacket_fit) base.jacket_fit = row.jacket_fit;
    if (row.pants_fit) base.pants_fit = row.pants_fit;
  }
  if (hasProf) {
    MEASUREMENTS.forEach((m) => {
      const v = Number(prof[m.id]);
      if (v > 0) base[m.id] = v;
    });
    base.measure_type = profMode;
    if (prof.jacket_fit) base.jacket_fit = prof.jacket_fit;
    if (prof.pants_fit) base.pants_fit = prof.pants_fit;
  }
  const full = measurementsForTypeFrom(withVestFromJacket(base), type);
  const measurements = full || base;
  const mode = measurements.measure_type === "body" ? "body" : "finished";
  const changes = [];
  if (row.measure_type !== MEASUREMENTS_PENDING && mode !== rowMode) {
    changes.push(mode === "body" ? "Now body measurements (the old order had finished sizes)" : "Now finished sizes (the old order had body measurements)");
  }
  MEASUREMENTS.forEach((m) => {
    if (!(measurements[m.id] > 0) || (m.part !== "body" && (m.mode || "finished") !== mode)) return;
    const was = parseFloat(row[m.id]);
    const now = Number(measurements[m.id]);
    if (was === now) return;
    const show = (v) => (m.id === "height" ? heightText(v) : String(v));
    changes.push(measurePartLabel(m) + " " + (was > 0 ? show(was) + " \u2192 " : "") + show(now));
  });
  return { measurements, complete: !!full, fromProfile: hasProf, changes };
}

async function startAdminRemake(o, suitNumber, btn) {
  if (!currentIsAdmin) return;
  if (adminEditState || adminClientDesign || adminRemakeState) {
    alert("Finish what you're doing first (save or cancel with the bar at the top of the designer).");
    return;
  }
  const label = btn.textContent;
  btn.disabled = true;
  btn.textContent = "Loading...";
  try {
    const { data, error } = await getSupabase().rpc("admin_order_rows", { p_order_id: o.order_id });
    if (error) throw error;
    const row = (data || []).find((r) => (Number(r.suit_number) || 1) === suitNumber);
    if (!row) throw new Error("that suit wasn't found");
    let client = null;
    try {
      client = (await mcCall({ action: "remake_client", order_id: o.order_id, suit_number: suitNumber })).client || null;
    } catch (e) {
      throw new Error("couldn't load the client's saved measurements (" + e.message + ")");
    }
    const type = suitTypeFromRow(row.suit_type);
    const name = row.customer_name || (client && client.name) || "the client";
    const plan = remakeMeasurements(row, type, client);
    const fabric = row.fabric ? adminFabricOption(row.fabric) : null;
    const what = adminSuitTypeLabel(row.suit_type) + (fabric && fabric.name ? " \u00b7 " + fabric.name : "") + (row.factory_order_no ? " \u00b7 " + row.factory_order_no : "");
    const lines = [
      "Remake " + name + "\u2019s suit?",
      what,
      "",
      "Same design. A new order with no payment ($0), the same contact and shipping details" + (client ? ", on " + (client.email || "their account") : "") + ".",
      "",
    ];
    if (!client) lines.push("No account found for " + (row.customer_email || "this client") + ", so the old order's measurements are used. Change them on the Measurements page if needed.");
    else if (!plan.fromProfile) lines.push("No measurements saved on their account yet, so the old order's are used.");
    else if (plan.changes.length) lines.push("Measurements that change from the old order:", ...plan.changes.slice(0, 25).map((c) => "\u2022 " + c));
    else lines.push("Their saved measurements are the SAME as on the old order. Update them in Measure a Client first if the fit needs fixing.");
    if (!plan.complete) lines.push("", "Some measurements are missing or out of range: you'll fix them on the Measurements page.");
    if (!window.confirm(lines.join("\n"))) return;

    saveDraft();
    let draft = null;
    let photos = null;
    try {
      draft = sessionStorage.getItem(DRAFT_STORAGE_KEY);
      photos = sessionStorage.getItem(DRAFT_STORAGE_KEY + "_photos");
    } catch (e) {
      // nothing to put back later
    }
    const item = await cartItemFromOrderRow(row);
    item.measurements = plan.measurements;
    const review = (item.needsReview || []).filter((x) => x !== "Measurements");
    if (!plan.complete) review.push("Measurements");
    if (review.length) item.needsReview = review;
    else delete item.needsReview;
    resetDesignerForNewSuit();
    designPreview = null;
    cartItems = [item];
    customerNameInput.value = row.customer_name || "";
    customerPhoneInput.value = formatUSPhoneNumber(row.customer_phone || "");
    customerEmailInput.value = row.customer_email || "";
    shippingAddress1Input.value = row.shipping_address_line1 || "";
    shippingAddress2Input.value = row.shipping_address_line2 || "";
    shippingCityInput.value = row.shipping_city || "";
    shippingStateInput.value = row.shipping_state || "";
    shippingZipInput.value = row.shipping_zip || "";
    shippingCountryInput.value = row.shipping_country || "";
    setFulfillmentChoice(row.fulfillment === "pickup" ? "pickup" : "ship");
    setAlterationChoice(row.alteration_protection ? "yes" : "no");
    adminRemakeState = {
      orderId: o.order_id,
      suitNumber,
      factoryNo: row.factory_order_no || "",
      name,
      client: client ? { id: client.id, email: client.email || "", name: client.name || "", measurements: client.measurements || null } : null,
      savedDraft: draft,
      savedPhotos: photos,
    };
    try {
      sessionStorage.setItem(ADMIN_REMAKE_KEY, JSON.stringify(adminRemakeState));
    } catch (e) {
      // remake mode just won't survive a reload
    }
    if (closeAccountOverlay) closeAccountOverlay();
    markDesignStarted();
    renderCartBar();
    updateAdminRemakeUI();
    updateOrderSummaryUI();
    if (item.needsReview) {
      loadCartItemIntoDesigner(0, item.needsReview.length === 1 && item.needsReview[0] === "Measurements");
      saveDraft();
      alert("This suit has " + item.needsReview.join(", ") + " to fix (a choice that isn't offered anymore, or a missing or out-of-range measurement). Fix it, then press Place remake order on the bar at the top.");
    } else {
      saveDraft();
      goToCheckout();
    }
  } catch (err) {
    console.error(err);
    alert("Couldn\u2019t start the remake: " + (err.message || err));
  } finally {
    btn.disabled = false;
    btn.textContent = label;
  }
}

function updateAdminRemakeUI() {
  document.body.classList.toggle("admin-remaking", !!adminRemakeState);
  const bar = document.getElementById("adminRemakeBar");
  if (bar) bar.hidden = !adminRemakeState;
  const who = document.getElementById("adminRemakeWho");
  if (who && adminRemakeState) who.textContent = "Remaking " + adminRemakeState.name + "\u2019s suit" + (adminRemakeState.factoryNo ? " " + adminRemakeState.factoryNo : "");
}

async function placeAdminRemake() {
  if (!adminRemakeState) return;
  // The suit open in the designer goes in as it is now.
  if (pendingCommitIndex !== null && cartItems[pendingCommitIndex]) {
    const missing = []
      .concat(hasJacketStep() ? jacketDesigner.missingLabels() : [])
      .concat(isJacketOnlyType(currentSuitType) ? [] : pantsDesigner.missingLabels());
    if (missing.length) {
      alert("The suit still needs: " + missing.join(", "));
      return;
    }
    if (!commitCurrentSuitToCart()) return;
  }
  const input = collectAndValidateOrderInput(() => placeAdminRemake());
  if (!input) return;
  const barBtn = document.getElementById("adminRemakePlaceBtn");
  if (barBtn) barBtn.disabled = true;
  try {
    const remake = adminRemakeState;
    const ok = await finalizeOrder(input, { remake });
    if (ok) endAdminRemake(remake);
  } finally {
    if (barBtn) barBtn.disabled = false;
  }
}

// Right after the remake is saved: onto the client's account with the old
// picture, and its measurements saved as theirs. Problems are only noted.
async function finishRemakeOnServer(orderId, remake) {
  const notes = [];
  try {
    await mcCall({ action: "remake_finish", order_id: orderId, from_order_id: remake.orderId, from_suit_number: remake.suitNumber, user_id: remake.client ? remake.client.id : "" });
  } catch (e) {
    notes.push("It stayed on your own account (" + e.message + ").");
  }
  const meas = cartItems[0] && cartItems[0].measurements;
  if (remake.client && meas && meas.measure_type !== MEASUREMENTS_PENDING) {
    try {
      const values = { measure_type: meas.measure_type };
      ["jacket_fit", "pants_fit"].forEach((k) => meas[k] && (values[k] = meas[k]));
      MEASUREMENTS.forEach((m) => {
        if (Number(meas[m.id]) > 0) values[m.id] = Number(meas[m.id]);
      });
      await mcCall({ action: "save_client", user_id: remake.client.id, measurements: values });
    } catch (e) {
      notes.push("Their saved measurements weren't updated (" + e.message + ").");
    }
  }
  remake.notes = notes;
}

// Puts the admin's own cart and design back and reopens All Orders.
function endAdminRemake(placed) {
  const state = adminRemakeState;
  try {
    sessionStorage.removeItem(ADMIN_REMAKE_KEY);
    if (state && state.savedDraft) sessionStorage.setItem(DRAFT_STORAGE_KEY, state.savedDraft);
    else sessionStorage.removeItem(DRAFT_STORAGE_KEY);
    if (state && state.savedPhotos) sessionStorage.setItem(DRAFT_STORAGE_KEY + "_photos", state.savedPhotos);
    else sessionStorage.removeItem(DRAFT_STORAGE_KEY + "_photos");
  } catch (e) {
    // ignore
  }
  adminRemakeState = null;
  if (placed) {
    alert(
      "Remake placed for " + placed.name + ". It's a new order in All Orders" + (placed.client ? " and in their Past Orders" : "") +
      ", with every measurement saved. Send it to the factory from its suit card when ready." +
      (placed.notes && placed.notes.length ? "\n\n" + placed.notes.join("\n") : "")
    );
  }
  window.location.href = window.location.pathname + "?admin=orders";
}

(function () {
  const placeBtn = document.getElementById("adminRemakePlaceBtn");
  const cancelBtn = document.getElementById("adminRemakeCancelBtn");
  if (placeBtn) placeBtn.addEventListener("click", () => placeAdminRemake());
  if (cancelBtn) {
    cancelBtn.addEventListener("click", () => {
      if (window.confirm("Stop this remake? Nothing is ordered.")) endAdminRemake(null);
    });
  }
})();

// ---------------------------------------------------------------------------
// Admin: Design a Suit for a Client (Daniel, 2026-11-18: "add design a suit
// for client to admin page"). Daniel picks a client in My Account, and the
// normal designer opens for that client with a bar at the top:
// - "Generate My Suit" saves the picture on the CLIENT's account (their My
//   Designs), one picture per design as always. No automatic email; "Email
//   picture to client" on the bar sends it when Daniel is happy.
// - The finished picture (or Add to cart) puts the suit in the client's own
//   cart (order-measurements client_cart), with their saved measurements
//   when they have a full set, else "measurements needed" as usual.
// - The admin's own cart, design and wishlist are put aside and come back
//   on Done. Checkout is off: the client pays from their own cart.
// ---------------------------------------------------------------------------
function clientFirstName() {
  const c = adminClientDesign;
  if (!c) return "";
  return String(c.name || "").trim().split(/\s+/)[0] || c.email || "Client";
}
function clientDesignNoCheckout() {
  alert("You're designing for " + (adminClientDesign.name || adminClientDesign.email) + ". Their suits are in their own cart, and they pay from their account. Tap Done on the bar at the top to go back to your own cart.");
}
// items + editIndex: open that suit of the client's cart instead of a new one.
function startClientDesign(c, items, editIndex) {
  if (!currentIsAdmin || !c || !c.id) return;
  if (adminEditState || adminRemakeState) {
    alert("You're editing " + (adminEditState.name || "an order") + "'s order. Save or cancel that first.");
    return;
  }
  if (adminClientDesign) {
    if (adminClientDesign.id !== c.id) alert("You're already designing for " + (adminClientDesign.name || adminClientDesign.email) + ". Tap Done on the bar at the top first.");
    if (closeAccountOverlay) closeAccountOverlay();
    return;
  }
  if (designPreview && designPreview.status === "pending") cancelPreviewOnServer(designPreview.id);
  saveDraft();
  let draft = null;
  let photos = null;
  try {
    draft = sessionStorage.getItem(DRAFT_STORAGE_KEY);
    photos = sessionStorage.getItem(DRAFT_STORAGE_KEY + "_photos");
  } catch (e) {
    // nothing to put back later
  }
  resetDesignerForNewSuit();
  designPreview = null;
  const editing = !!(items && items[editIndex]);
  cartItems = editing ? items : [];
  adminClientDesign = { id: c.id, email: c.email || "", name: c.name || "", measurements: c.measurements || null, savedDraft: draft, savedPhotos: photos };
  try {
    sessionStorage.setItem(ADMIN_CLIENT_KEY, JSON.stringify(adminClientDesign));
  } catch (e) {
    // the mode just won't survive a reload
  }
  if (closeAccountOverlay) closeAccountOverlay();
  renderCartBar();
  updateOrderSummaryUI();
  updateProcessBar();
  updateDesignPreviewPanel();
  updateClientDesignUI();
  if (editing) loadCartItemIntoDesigner(editIndex);
  else startDesigning();
}
// The client picked in the list: the suits already in their cart, each with
// Edit, and "Design a new suit" (Daniel, 2026-12-29: edit a client's suit from
// the admin page). With an empty cart the designer opens straight away.
// Saving puts the suit back in the same slot of their cart (client_cart put).
let clientSuitsSeq = 0;
function showClientSuitList(on) {
  document.getElementById("dcFind").hidden = on;
  document.getElementById("dcSuits").hidden = !on;
}
async function openClientSuits(c) {
  if (!currentIsAdmin || !c || !c.id) return;
  if (adminActingForOther()) return startClientDesign(c); // says what to finish first
  const seq = ++clientSuitsSeq;
  const box = document.getElementById("dcSuitList");
  document.getElementById("dcSuitsWho").textContent = c.name || c.email;
  box.innerHTML = '<p class="account-section-note">Loading their cart...</p>';
  mcSay("dcFindMsg", "");
  showClientSuitList(true);
  let items = [];
  let failed = false;
  try {
    const data = await mcCall({ action: "client_cart", user_id: c.id, list: true });
    items = (data.items || []).filter((it) => it && it.cartId);
  } catch (e) {
    failed = true;
    if (seq === clientSuitsSeq) mcSay("dcFindMsg", "Couldn't load their cart: " + e.message);
  }
  if (seq !== clientSuitsSeq) return;
  if (!items.length && !failed) {
    showClientSuitList(false);
    startClientDesign(c);
    return;
  }
  box.innerHTML = "";
  items.forEach((item, i) => {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "mc-client mc-has";
    const name = document.createElement("b");
    name.textContent = cartItemTitle(item);
    const sub = document.createElement("span");
    sub.textContent = "Suit " + (i + 1) + " in their cart" + (itemNeedsMeasurements(item) ? " \u00b7 Measurements needed" : "");
    const edit = document.createElement("strong");
    edit.textContent = "Edit this suit";
    b.append(name, sub, edit);
    b.addEventListener("click", () => {
      showClientSuitList(false);
      startClientDesign(c, items, i);
    });
    box.appendChild(b);
  });
  const fresh = document.createElement("button");
  fresh.type = "button";
  fresh.className = "btn-ghost mc-more";
  fresh.textContent = "Design a new suit";
  fresh.addEventListener("click", () => {
    showClientSuitList(false);
    startClientDesign(c);
  });
  box.appendChild(fresh);
}
// The client's suit open with Edit has changes that weren't saved.
let clientEditOpened = null; // what it looked like when it was opened
function clientEditUnsaved() {
  if (editingCartIndex === null || !cartItems[editingCartIndex]) return false;
  const now = cartEditFingerprint();
  return now !== clientEditOpened && now !== savedCartEdit;
}
// Puts the admin's own cart and design back.
async function endClientDesign() {
  if (clientEditUnsaved() && !window.confirm("Leave without saving your changes to " + clientFirstName() + "'s suit?")) return;
  // A save still on its way finishes before the page reloads.
  await clientCartQueue;
  const state = adminClientDesign;
  if (designPreview && designPreview.status === "pending") cancelPreviewOnServer(designPreview.id);
  try {
    sessionStorage.removeItem(ADMIN_CLIENT_KEY);
    if (state && state.savedDraft) sessionStorage.setItem(DRAFT_STORAGE_KEY, state.savedDraft);
    else sessionStorage.removeItem(DRAFT_STORAGE_KEY);
    if (state && state.savedPhotos) sessionStorage.setItem(DRAFT_STORAGE_KEY + "_photos", state.savedPhotos);
    else sessionStorage.removeItem(DRAFT_STORAGE_KEY + "_photos");
  } catch (e) {
    // ignore
  }
  adminClientDesign = null;
  window.location.reload();
}
let clientCartQueue = Promise.resolve();
function clientCartChange(change) {
  const c = adminClientDesign;
  if (!c) return;
  clientCartQueue = clientCartQueue
    .then(() => mcCall(Object.assign({ action: "client_cart", user_id: c.id }, change)))
    .catch((e) => {
      console.error(e);
      alert("Couldn't update " + (c.name || c.email) + "'s cart: " + e.message);
    });
}
// The finished picture of the design on screen, if there is one.
function clientDesignPicture() {
  return designPreview && designPreview.status === "done" && designPreview.spec === currentDesignSpec() ? designPreview : null;
}
function updateClientDesignUI() {
  document.body.classList.toggle("admin-designing-client", !!adminClientDesign);
  const bar = document.getElementById("adminClientBar");
  if (!bar) return;
  bar.hidden = !adminClientDesign;
  if (!adminClientDesign) return;
  const who = document.getElementById("adminClientWho");
  if (who) who.textContent = "Designing for " + (adminClientDesign.name || adminClientDesign.email);
  const help = document.getElementById("adminClientHelp");
  if (help) {
    const status = mcMeasureStatus(adminClientDesign.measurements);
    help.textContent = "Pictures and saved suits go to their account. " + (status === "full" ? "Their saved measurements are used." : status === "partial" ? "Their measurements aren't complete yet." : "No measurements saved yet.");
  }
  const email = document.getElementById("adminClientEmailBtn");
  if (email) {
    const pic = clientDesignPicture();
    email.hidden = !pic;
    if (pic && email.dataset.sentFor !== pic.id) {
      email.disabled = false;
      email.textContent = "Email picture to " + clientFirstName();
    }
  }
}
(function initDesignForClient() {
  const section = document.getElementById("adminDesignClientSection");
  if (!section) return;
  const DC_LIST = { input: "dcSearch", box: "dcResults", msg: "dcFindMsg", pick: openClientSuits, seq: 0 };
  let timer = null;
  document.getElementById("dcSearch").addEventListener("input", () => {
    clearTimeout(timer);
    timer = setTimeout(() => mcSearch(false, DC_LIST), 300);
  });
  section.addEventListener("toggle", () => {
    if (section.open) mcSearch(false, DC_LIST);
  });
  document.getElementById("dcBackBtn").addEventListener("click", () => {
    clientSuitsSeq++;
    mcSay("dcFindMsg", "");
    showClientSuitList(false);
  });
  const done = document.getElementById("adminClientDoneBtn");
  if (done) done.addEventListener("click", endClientDesign);
  const email = document.getElementById("adminClientEmailBtn");
  if (email) {
    email.addEventListener("click", async () => {
      const pic = clientDesignPicture();
      if (!pic || !adminClientDesign) return;
      email.disabled = true;
      email.textContent = "Sending...";
      try {
        const r = await callSuitImageFn({ preview_email: pic.id, brand: typeof SITE_BRAND !== "undefined" && SITE_BRAND ? SITE_BRAND.id : "scott" });
        if (!r.ok || !r.data || !r.data.sent) throw new Error((r.data && (r.data.error || r.data.reason)) || "status " + r.status);
        email.dataset.sentFor = pic.id;
        email.textContent = "\u2713 Emailed to " + clientFirstName();
      } catch (e) {
        email.disabled = false;
        email.textContent = "Email picture to " + clientFirstName();
        alert("Couldn't send the email: " + e.message);
      }
    });
  }
})();

if (shippingLiveToggle) {
  shippingLiveToggle.addEventListener("change", async () => {
    const want = shippingLiveToggle.checked;
    if (want && !window.confirm("Send shipping updates to real customers from now on?")) {
      shippingLiveToggle.checked = false;
      return;
    }
    try {
      const { data, error } = await getSupabase().rpc("admin_shipping_live", { p_live: want });
      if (error) throw error;
      shippingLiveToggle.checked = data === true;
    } catch (err) {
      console.error(err);
      shippingLiveToggle.checked = !want;
      alert("Couldn\u2019t change that right now.");
    }
  });
}

function refreshAccountData() {
  updateAccountUI();
  try { cloudCartOnAuth(); } catch (e) { /* before the cloud cart code has loaded */ }
  loadProfile();
  loadOrderHistory();
  try { loadWishlist(); } catch (e) { /* before the wishlist code has loaded */ }
  try { myDesigns = null; loadMyDesignsSection(); } catch (e) { /* before the My Designs code has loaded */ }
  refreshAdminStatus();
  prefillContactDetails();
  if (window.recheckPromoCode) window.recheckPromoCode();
}

// A signed-in customer who has ordered before gets the Personal Info page
// filled in from their most recent order (name, phone, email, shipping
// address); with no past order, just their name and email from the account.
// Only empty fields are filled, so nothing typed (or restored from the
// draft) is ever overwritten, and they can still change anything.
async function prefillContactDetails() {
  const user = currentUser;
  if (!user) return;
  let last = null;
  try {
    const { data } = await getSupabase()
      .from("orders")
      .select("customer_name, customer_phone, customer_email, shipping_address_line1, shipping_address_line2, shipping_city, shipping_state, shipping_zip, shipping_country")
      .eq("user_id", user.id)
      .order("created_at", { ascending: false })
      .limit(1);
    last = data && data[0];
  } catch (e) {
    console.error(e);
  }
  if (user !== currentUser) return;
  const meta = user.user_metadata || {};
  const values = last
    ? {
        customerName: last.customer_name,
        customerPhone: last.customer_phone,
        customerEmail: last.customer_email,
        shippingAddress1: last.shipping_address_line1,
        shippingAddress2: last.shipping_address_line2,
        shippingCity: last.shipping_city,
        shippingState: last.shipping_state,
        shippingZip: last.shipping_zip,
        shippingCountry: last.shipping_country,
      }
    : {
        customerName: (currentProfile && currentProfile.full_name) || meta.full_name || meta.name || "",
        customerEmail: user.email || "",
      };
  Object.keys(values).forEach((id) => {
    const el = document.getElementById(id);
    // Country starts out as "United States", so that counts as empty.
    const empty = !el || !el.value.trim() || (id === "shippingCountry" && el.value === "United States");
    if (el && empty && values[id]) el.value = values[id];
  });
}

// Accessible modal, same open()/close() shape as the How It Works overlay
// above -- focus to the close button on open, Escape/backdrop-click close,
// focus returns to whatever was clicked to open it.
(function () {
  if (!accountOverlay) return;
  const closeBtn = document.getElementById("accountOverlayClose");
  let lastFocused = null;

  function onKeydown(e) {
    if (e.key === "Escape") close();
  }
  function open(triggerEl) {
    lastFocused = triggerEl || document.activeElement;
    accountOverlay.classList.add("open");
    closeBtn.focus();
    // Fresh notifications each time the admin opens My Account.
    if (currentIsAdmin && adminNotificationsSection && !adminNotificationsSection.open) loadAdminNotifications();
    document.addEventListener("keydown", onKeydown);
  }
  function close() {
    pendingSignInAction = null;
    const guestNote = document.querySelector(".acc-guest-note");
    if (guestNote) guestNote.hidden = false;
    // Closed without signing in: drop the Get measured first wish, unless
    // they're off to confirm their email (the link brings them back to it).
    if (!currentUser && !measureFirstAwaitEmail && typeof clearMeasureFirstSignIn === "function") clearMeasureFirstSignIn();
    if (accountIntro) accountIntro.textContent = ACCOUNT_INTRO_DEFAULT;
    accountOverlay.classList.remove("open");
    document.removeEventListener("keydown", onKeydown);
    if (lastFocused && typeof lastFocused.focus === "function") lastFocused.focus();
    // Leave the signed-in view exactly as it was, but reset the signed-out
    // forms (fields + status message) each time the overlay closes, so
    // reopening it never shows a stale error or a half-filled password field
    // left over from a previous attempt.
    if (accountStatusMsg) hideAccountStatus(accountStatusMsg);
    if (signupForm) signupForm.reset();
    if (loginForm) loginForm.reset();
    if (typeof hideResetRequest === "function") hideResetRequest();
    // "Check your email" pane open: reopening shows Log In (their account
    // exists now, it just waits for the link).
    if (typeof confirmEmailPane !== "undefined" && confirmEmailPane && !confirmEmailPane.hidden) {
      hideConfirmEmail();
      if (showLoginTabBtn) showLoginTabBtn.click();
    }
    if (passwordRecoveryMode) {
      passwordRecoveryMode = false;
      updateAccountUI();
    }
    const savedMeasurements = document.getElementById("savedMeasurementsSection");
    if (savedMeasurements) savedMeasurements.open = false;
    const pastOrders = document.getElementById("pastOrdersSection");
    if (pastOrders) pastOrders.open = false;
    if (adminNotificationsSection) adminNotificationsSection.open = false;
  }

  if (accountIconBtn) accountIconBtn.addEventListener("click", (e) => open(e.currentTarget));
  if (closeBtn) closeBtn.addEventListener("click", close);
  accountOverlay.addEventListener("click", (e) => {
    if (e.target === accountOverlay) close();
  });
  openAccountOverlay = open;
  closeAccountOverlay = close;
})();

// Signed-in-only actions (drawing a suit picture). A guest gets the account
// popup with a line saying why; once they sign in or create an account the
// popup closes and the action runs. Closing the popup instead drops it.
// (Continue with Google leaves the page, so after it they tap again.)
function requireSignIn(triggerEl, introText, action) {
  if (currentUser) return action();
  if (!openAccountOverlay) return;
  openAccountOverlay(triggerEl);
  pendingSignInAction = action;
  if (accountIntro) accountIntro.textContent = introText;
}

function showAccountStatus(el, message) {
  if (!el) return;
  el.textContent = message;
  el.hidden = false;
}
function hideAccountStatus(el) {
  if (!el) return;
  el.hidden = true;
  el.textContent = "";
}

// Supabase's own error text ("email rate limit exceeded", "Email not
// confirmed", ...) reads like a broken site to a customer, so the common
// account errors get plain-English versions that say what to do next.
function friendlyAuthError(error) {
  const code = (error && (error.code || error.error_code)) || "";
  const msg = ((error && error.message) || "").toLowerCase();
  if (code === "over_email_send_rate_limit" || msg.includes("rate limit")) {
    return "We couldn't send the confirmation email right now. Try again in a little while, or use Continue with Google.";
  }
  if (code === "email_not_confirmed" || msg.includes("email not confirmed")) {
    return "Please confirm your email first. Tap the link we emailed you.";
  }
  if (code === "user_already_exists" || msg.includes("already registered")) {
    return "An account with this email already exists. Log in instead, or use Continue with Google.";
  }
  if (code === "invalid_credentials" || msg.includes("invalid login credentials")) {
    return "That email and password don't match an account. Check them, or create an account first.";
  }
  if (code === "weak_password" || msg.includes("password should")) {
    return (error && error.message) || "Please choose a stronger password.";
  }
  if (code === "email_address_invalid" || (msg.includes("email address") && msg.includes("invalid"))) {
    return "That email address doesn't look right -- please check it.";
  }
  return (error && error.message) || "Something went wrong. Please try again.";
}

// Toggles between the Create Account and Log In forms -- plain show/hide,
// same tab idea as the category tabs in the jacket/pants designer, just far
// simpler (two panes, not a scrollable strip). Switching clears whatever
// status message the other form left behind so it can't read as still
// applying to the one now showing.
if (showSignupTabBtn && showLoginTabBtn && signupForm && loginForm) {
  function showSignupTab() {
    signupForm.hidden = false;
    loginForm.hidden = true;
    hideResetRequest();
    hideConfirmEmail();
    showSignupTabBtn.classList.add("active");
    showLoginTabBtn.classList.remove("active");
    showSignupTabBtn.setAttribute("aria-selected", "true");
    showLoginTabBtn.setAttribute("aria-selected", "false");
    hideAccountStatus(accountStatusMsg);
  }
  function showLoginTab() {
    signupForm.hidden = true;
    loginForm.hidden = false;
    hideResetRequest();
    hideConfirmEmail();
    showSignupTabBtn.classList.remove("active");
    showLoginTabBtn.classList.add("active");
    showSignupTabBtn.setAttribute("aria-selected", "false");
    showLoginTabBtn.setAttribute("aria-selected", "true");
    hideAccountStatus(accountStatusMsg);
  }
  showSignupTabBtn.addEventListener("click", showSignupTab);
  showLoginTabBtn.addEventListener("click", showLoginTab);
}

if (googleAuthBtn) {
  googleAuthBtn.addEventListener("click", async () => {
    if (!isSupabaseConfigured()) {
      showAccountStatus(accountStatusMsg, "Accounts aren't set up yet -- check back soon.");
      return;
    }
    googleAuthBtn.disabled = true;
    try {
      // No signupForm.reset()/onAuthStateChange handling needed here the
      // way the email/password forms below have it -- a successful call
      // navigates the whole page away to Google immediately, and back to
      // this same page (baseUrl) once they approve, at which point
      // supabase-js reads the returned session out of the URL on its own
      // and onAuthStateChange fires exactly like any other sign-in.
      const baseUrl = window.location.href.split("?")[0].split("#")[0];
      const { error } = await getSupabase().auth.signInWithOAuth({
        provider: "google",
        options: { redirectTo: baseUrl },
      });
      if (error) {
        showAccountStatus(accountStatusMsg, error.message);
        googleAuthBtn.disabled = false;
      }
      // On success the redirect happens immediately; leave the button
      // disabled rather than re-enabling it under a page that's about to
      // navigate away.
    } catch (err) {
      showAccountStatus(accountStatusMsg, err.message);
      googleAuthBtn.disabled = false;
    }
  });
}

if (signupForm) {
  signupForm.addEventListener("submit", async (e) => {
    e.preventDefault();
    const name = (signupNameInput.value || "").trim();
    const email = (signupEmailInput.value || "").trim();
    const password = signupPasswordInput.value || "";
    if (!name) {
      showAccountStatus(accountStatusMsg, "Please enter your full name.");
      return;
    }
    if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      showAccountStatus(accountStatusMsg, "Please enter a valid email address.");
      return;
    }
    if (password.length < 6) {
      showAccountStatus(accountStatusMsg, "Password must be at least 6 characters.");
      return;
    }
    if (!isSupabaseConfigured()) {
      showAccountStatus(accountStatusMsg, "Accounts aren't set up yet -- check back soon.");
      return;
    }
    signupSubmitBtn.disabled = true;
    signupSubmitBtn.textContent = "Creating Account...";
    try {
      // Email + password accounts confirm their email first (Daniel,
      // 2026-11-17; Continue with Google is exempt). The account is made by
      // the send-signup-confirmation edge function, which emails the
      // "Confirm your email" link through Resend -- Supabase's own mailer
      // only sends a few emails an hour. The link signs them in on the site.
      // full_name goes into the auth user's metadata; a database trigger
      // (add_customer_profiles_migration.sql) copies it into profiles.
      const result = await callSignupConfirmation({ action: "signup", email, password, full_name: name });
      if (!result.ok) {
        showAccountStatus(accountStatusMsg, result.error || "Something went wrong. Please try again.");
      } else {
        if (measureFirstSignInWanted()) measureFirstAwaitEmail = true;
        signupForm.reset();
        showConfirmEmail(email);
      }
    } catch (err) {
      showAccountStatus(accountStatusMsg, err.message);
    } finally {
      signupSubmitBtn.disabled = false;
      signupSubmitBtn.textContent = "Create Account";
    }
  });
}

if (loginForm) {
  loginForm.addEventListener("submit", async (e) => {
    e.preventDefault();
    const email = (loginEmailInput.value || "").trim();
    const password = loginPasswordInput.value || "";
    if (!email || !password) {
      showAccountStatus(accountStatusMsg, "Please enter your email and password.");
      return;
    }
    if (!isSupabaseConfigured()) {
      showAccountStatus(accountStatusMsg, "Accounts aren't set up yet -- check back soon.");
      return;
    }
    loginSubmitBtn.disabled = true;
    loginSubmitBtn.textContent = "Logging In...";
    try {
      const client = getSupabase();
      const { error } = await client.auth.signInWithPassword({ email, password });
      if (error) {
        const code = error.code || error.error_code || "";
        if (code === "email_not_confirmed" || /email not confirmed/i.test(error.message || "")) {
          showConfirmEmail(email, "Please confirm your email first.");
        } else {
          showAccountStatus(accountStatusMsg, friendlyAuthError(error));
        }
      } else {
        loginForm.reset();
      }
    } catch (err) {
      showAccountStatus(accountStatusMsg, err.message);
    } finally {
      loginSubmitBtn.disabled = false;
      loginSubmitBtn.textContent = "Log In";
    }
  });
}

// Eye button on every password box in the account popup (Daniel,
// 2026-11-10): tap to show what was typed, tap again to hide it.
(function () {
  const EYE = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/></svg>';
  const EYE_OFF = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2 12s3.6-7 10-7c2 0 3.7.7 5.1 1.6M22 12s-3.6 7-10 7c-2 0-3.7-.7-5.1-1.6"/><path d="M9.9 9.9a3 3 0 0 0 4.2 4.2"/><path d="M3 3l18 18"/></svg>';
  document.querySelectorAll('#accountOverlay .measure-input-wrap input[type="password"]').forEach((input) => {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "pw-eye";
    btn.setAttribute("aria-label", "Show password");
    btn.setAttribute("aria-pressed", "false");
    btn.innerHTML = EYE;
    btn.addEventListener("click", () => {
      const show = input.type === "password";
      input.type = show ? "text" : "password";
      btn.innerHTML = show ? EYE_OFF : EYE;
      btn.setAttribute("aria-label", show ? "Hide password" : "Show password");
      btn.setAttribute("aria-pressed", show ? "true" : "false");
    });
    // Hide again whenever the form is cleared (popup closed, signed in).
    if (input.form) {
      input.form.addEventListener("reset", () => {
        input.type = "password";
        btn.innerHTML = EYE;
        btn.setAttribute("aria-label", "Show password");
        btn.setAttribute("aria-pressed", "false");
      });
    }
    input.parentNode.appendChild(btn);
  });
})();

// ---- Confirm your email (Daniel, 2026-11-17) ----
// After Create Account (or a Log In with an email that isn't confirmed yet)
// the popup shows "Check your email" with a Resend button.
const confirmEmailPane = document.getElementById("confirmEmailPane");
const confirmEmailAddr = document.getElementById("confirmEmailAddr");
const confirmResendBtn = document.getElementById("confirmResendBtn");
const confirmBackBtn = document.getElementById("confirmBackBtn");
let confirmEmailFor = "";

async function callSignupConfirmation(payload) {
  try {
    const res = await fetch(SUPABASE_URL + "/functions/v1/send-signup-confirmation", {
      method: "POST",
      headers: { "content-type": "application/json", apikey: SUPABASE_ANON_KEY, authorization: "Bearer " + SUPABASE_ANON_KEY },
      body: JSON.stringify(
        Object.assign(
          {
            redirectTo: window.location.origin + window.location.pathname,
            brand: typeof SITE_BRAND !== "undefined" && SITE_BRAND ? SITE_BRAND.id : "scott",
          },
          payload
        )
      ),
    });
    const data = await res.json().catch(() => ({}));
    if (res.ok && data.ok) return { ok: true };
    return { ok: false, error: data.error || "We couldn't create the account right now. Please try again in a few minutes." };
  } catch (err) {
    return { ok: false, error: "We couldn't reach the server. Check your connection and try again." };
  }
}

function showConfirmEmail(email, lead) {
  if (!confirmEmailPane) {
    showAccountStatus(accountStatusMsg, "Check your email to confirm your account.");
    return;
  }
  confirmEmailFor = email;
  if (loginForm) loginForm.hidden = true;
  if (signupForm) signupForm.hidden = true;
  if (resetRequestForm) resetRequestForm.hidden = true;
  if (accountTabsRow) accountTabsRow.hidden = true;
  if (confirmEmailAddr) confirmEmailAddr.textContent = email;
  confirmEmailPane.hidden = false;
  if (lead) showAccountStatus(accountStatusMsg, lead);
  else hideAccountStatus(accountStatusMsg);
}
function hideConfirmEmail() {
  if (!confirmEmailPane || confirmEmailPane.hidden) return;
  confirmEmailPane.hidden = true;
  if (accountTabsRow) accountTabsRow.hidden = false;
}
if (confirmBackBtn) {
  confirmBackBtn.addEventListener("click", () => {
    hideConfirmEmail();
    if (showLoginTabBtn) showLoginTabBtn.click();
    if (loginEmailInput && confirmEmailFor) loginEmailInput.value = confirmEmailFor;
  });
}
if (confirmResendBtn) {
  confirmResendBtn.addEventListener("click", async () => {
    if (!confirmEmailFor) return;
    confirmResendBtn.disabled = true;
    confirmResendBtn.textContent = "Sending...";
    const result = await callSignupConfirmation({ action: "resend", email: confirmEmailFor });
    showAccountStatus(
      accountStatusMsg,
      result.ok ? "Sent. Check your inbox for a new link." : "We couldn't send the email right now. Please try again in a minute."
    );
    // A short pause before another resend (the server allows one a minute).
    confirmResendBtn.textContent = "Resend email";
    setTimeout(() => {
      confirmResendBtn.disabled = false;
    }, 30000);
  });
}

// ---- Forgot password (Daniel, 2026-11-10) ----
// "Forgot password?" under Log In swaps the tabs for a one-field form that
// asks the send-password-reset edge function to email a reset link (sent
// through Resend, not Supabase's tiny built-in mailer). The link signs the
// customer back in for recovery; onAuthStateChange sees PASSWORD_RECOVERY
// and the popup shows "Set a new password" until they save one.
const forgotPasswordBtn = document.getElementById("forgotPasswordBtn");
const resetRequestForm = document.getElementById("resetRequestForm");
const resetEmailInput = document.getElementById("resetEmailInput");
const resetSubmitBtn = document.getElementById("resetSubmitBtn");
const resetBackBtn = document.getElementById("resetBackBtn");
const accountTabsRow = document.querySelector("#accountLoggedOutView .account-tabs");
const newPasswordForm = document.getElementById("newPasswordForm");
const newPasswordInput = document.getElementById("newPasswordInput");
const newPasswordConfirmInput = document.getElementById("newPasswordConfirmInput");
const newPasswordSubmitBtn = document.getElementById("newPasswordSubmitBtn");
const newPasswordDone = document.getElementById("newPasswordDone");
const newPasswordContinueBtn = document.getElementById("newPasswordContinueBtn");
const recoveryStatusMsg = document.getElementById("recoveryStatusMsg");

function showResetRequest() {
  if (!resetRequestForm) return;
  if (loginForm) loginForm.hidden = true;
  if (signupForm) signupForm.hidden = true;
  if (accountTabsRow) accountTabsRow.hidden = true;
  resetRequestForm.hidden = false;
  hideAccountStatus(accountStatusMsg);
  if (resetEmailInput && loginEmailInput && !resetEmailInput.value) resetEmailInput.value = (loginEmailInput.value || "").trim();
  if (resetEmailInput) resetEmailInput.focus();
}
function hideResetRequest() {
  if (resetRequestForm) resetRequestForm.hidden = true;
  if (accountTabsRow) accountTabsRow.hidden = false;
}
if (forgotPasswordBtn) forgotPasswordBtn.addEventListener("click", showResetRequest);
if (resetBackBtn) {
  resetBackBtn.addEventListener("click", () => {
    hideResetRequest();
    if (showLoginTabBtn) showLoginTabBtn.click();
  });
}
if (resetRequestForm) {
  resetRequestForm.addEventListener("submit", async (e) => {
    e.preventDefault();
    const email = (resetEmailInput.value || "").trim();
    if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      showAccountStatus(accountStatusMsg, "Please enter a valid email address.");
      return;
    }
    if (!isSupabaseConfigured()) {
      showAccountStatus(accountStatusMsg, "Accounts aren't set up yet -- check back soon.");
      return;
    }
    resetSubmitBtn.disabled = true;
    resetSubmitBtn.textContent = "Sending...";
    try {
      const res = await fetch(SUPABASE_URL + "/functions/v1/send-password-reset", {
        method: "POST",
        headers: { "content-type": "application/json", apikey: SUPABASE_ANON_KEY, authorization: "Bearer " + SUPABASE_ANON_KEY },
        body: JSON.stringify({ email, redirectTo: window.location.origin + window.location.pathname }),
      });
      if (!res.ok) throw new Error("send failed");
      showAccountStatus(accountStatusMsg, "If an account exists for " + email + ", we've sent a link to set a new password. It can take a minute. Check spam too.");
    } catch (err) {
      showAccountStatus(accountStatusMsg, "We couldn't send the email right now. Please try again in a few minutes.");
    } finally {
      resetSubmitBtn.disabled = false;
      resetSubmitBtn.textContent = "Send Reset Link";
    }
  });
}

function enterPasswordRecovery() {
  passwordRecoveryMode = true;
  if (newPasswordForm) {
    newPasswordForm.reset();
    newPasswordForm.hidden = false;
  }
  if (newPasswordDone) newPasswordDone.hidden = true;
  hideAccountStatus(recoveryStatusMsg);
  updateAccountUI();
  if (openAccountOverlay && accountOverlay && !accountOverlay.classList.contains("open")) openAccountOverlay(accountIconBtn);
}
function leavePasswordRecovery() {
  passwordRecoveryMode = false;
  updateAccountUI();
}
if (newPasswordForm) {
  newPasswordForm.addEventListener("submit", async (e) => {
    e.preventDefault();
    const pw = newPasswordInput.value || "";
    const pw2 = newPasswordConfirmInput.value || "";
    if (pw.length < 6) {
      showAccountStatus(recoveryStatusMsg, "Password must be at least 6 characters.");
      return;
    }
    if (pw !== pw2) {
      showAccountStatus(recoveryStatusMsg, "The two passwords don't match.");
      return;
    }
    newPasswordSubmitBtn.disabled = true;
    newPasswordSubmitBtn.textContent = "Saving...";
    try {
      const { error } = await getSupabase().auth.updateUser({ password: pw });
      if (error) {
        const msg = String(error.message || "").toLowerCase();
        showAccountStatus(
          recoveryStatusMsg,
          msg.includes("different from the old")
            ? "Please choose a password different from your old one."
            : msg.includes("session") || msg.includes("jwt")
              ? "That reset link has expired. Tap Forgot password? again to get a new one."
              : friendlyAuthError(error)
        );
      } else {
        hideAccountStatus(recoveryStatusMsg);
        newPasswordForm.hidden = true;
        if (newPasswordDone) newPasswordDone.hidden = false;
      }
    } catch (err) {
      showAccountStatus(recoveryStatusMsg, err.message);
    } finally {
      newPasswordSubmitBtn.disabled = false;
      newPasswordSubmitBtn.textContent = "Save Password";
    }
  });
}
if (newPasswordContinueBtn) newPasswordContinueBtn.addEventListener("click", leavePasswordRecovery);

if (accountLogoutBtn) {
  accountLogoutBtn.addEventListener("click", async () => {
    try {
      await getSupabase().auth.signOut();
    } catch (err) {
      console.error(err);
    }
  });
}

if (saveProfileMeasurementsBtn) {
  saveProfileMeasurementsBtn.addEventListener("click", async () => {
    saveProfileMeasurementsBtn.disabled = true;
    saveProfileMeasurementsBtn.textContent = "Saving...";
    const values = collectProfileMeasurements();
    const outOfRange = profileMeasurementsOutOfRange(values);
    if (outOfRange.length) {
      showAccountStatus(profileMeasurementsStatusMsg, "Please fix these to save: " + outOfRange.join(", ") + ".");
      saveProfileMeasurementsBtn.disabled = false;
      saveProfileMeasurementsBtn.textContent = "Save Measurements";
      return;
    }
    clearTimeout(profileMeasSaveTimer);
    const ok = await saveProfileMeasurements(values);
    if (ok) clearProfileMeasDraft();
    showAccountStatus(
      profileMeasurementsStatusMsg,
      ok ? "Saved." : "Something went wrong saving your measurements -- please try again."
    );
    saveProfileMeasurementsBtn.disabled = false;
    saveProfileMeasurementsBtn.textContent = "Save Measurements";
  });
}

// "Clear measurements" under Saved Measurements (Daniel, 2026-11-09):
// empties the account's saved measurements and the ones kept on this phone
// from "Get measured first". Suits already in the cart keep theirs.
async function clearProfileMeasurements() {
  if (!currentUser) return false;
  try {
    const { error } = await getSupabase().from("profiles").upsert({
      id: currentUser.id,
      email: currentUser.email,
      measurements: {},
      updated_at: new Date().toISOString(),
    });
    if (error) {
      console.error("Failed to clear profile measurements:", error);
      return false;
    }
  } catch (err) {
    console.error(err);
    return false;
  }
  currentProfile = Object.assign({}, currentProfile, { measurements: {} });
  clearTimeout(profileMeasSaveTimer);
  clearProfileMeasDraft();
  try {
    localStorage.removeItem(MEASURE_FIRST_KEY);
  } catch (e) {
    // storage unavailable
  }
  if (typeof updateMeasureFirstBtn === "function") updateMeasureFirstBtn();
  renderProfileMeasureGrid(null);
  updateAccountUI();
  return true;
}
const clearProfileMeasurementsBtn = document.getElementById("clearProfileMeasurementsBtn");
if (clearProfileMeasurementsBtn) {
  clearProfileMeasurementsBtn.addEventListener("click", () => {
    openEditSuitConfirm(null, {
      title: "Clear your measurements?",
      text: "This removes the measurements saved to your account. Suits already in your cart keep theirs.",
      confirm: "Yes, clear them",
      cancel: "Keep them",
      onConfirm: async () => {
        const ok = await clearProfileMeasurements();
        showAccountStatus(profileMeasurementsStatusMsg, ok ? "Measurements cleared." : "Something went wrong clearing your measurements. Please try again.");
      },
    });
  });
}

// "Use my saved measurements" on the real designer's Measurements step --
// same fill-every-field idea as applyEstimateBtn above (see
// renderMeasurementFields), just sourced from the signed-in customer's
// saved profile instead of a standard-size estimate.
const useSavedMeasurementsBtn = document.getElementById("useSavedMeasurementsBtn");
if (useSavedMeasurementsBtn) {
  useSavedMeasurementsBtn.addEventListener("click", () => {
    if (!fillDesignerFromSaved(true)) return;
    refreshMeasHub();
    if (measureGrid) {
      smoothScrollWindowTo(window.scrollY + measureGrid.getBoundingClientRect().top - 20 - getNavClearance());
    }
  });
}

// ---------------------------------------------------------------------------
// Saved measurements are the default (Daniel 2026-11-10). A signed-in
// customer with measurements saved to their account gets them on every suit
// without asking: suits added to the cart before measuring take them (no
// "Measurements needed"), and the Measurements page opens already filled in,
// with "Measure again" to start over. Signed out, or nothing saved: as before.
// Never while the admin edits a customer's order.
// ---------------------------------------------------------------------------
var savedFillDeclined = false; // "Measure again" / "Clear measurements" on this suit
var savedFillBusy = false; // filling rebuilds the fields, which re-renders this page
function savedProfileMeasurements() {
  if (adminRemakeState) {
    const c = adminRemakeState.client && adminRemakeState.client.measurements;
    return c && MEASUREMENTS.some((m) => c[m.id] > 0) ? withVestFromJacket(c) : null;
  }
  if (adminClientDesign) {
    const c = adminClientDesign.measurements;
    return c && MEASUREMENTS.some((m) => c[m.id] > 0) ? withVestFromJacket(c) : null;
  }
  if (!currentUser || adminEditState || !currentProfile || !currentProfile.measurements) return null;
  const saved = currentProfile.measurements;
  return MEASUREMENTS.some((m) => saved[m.id] > 0) ? withVestFromJacket(saved) : null;
}
// The saved set as a cart suit's measurements, only when it covers every
// measurement this suit type needs (within range); else null.
function savedMeasurementsFor(type) {
  return measurementsForTypeFrom(savedProfileMeasurements(), type);
}
// A saved set (profile measurements) as a suit's measurements, when it
// covers every measurement this suit type needs (within range); else null.
function measurementsForTypeFrom(saved, type) {
  if (!saved) return null;
  const mode = saved.measure_type === "body" ? "body" : "finished";
  const needed = MEASUREMENTS.filter(
    (m) => !m.factoryOptional && (m.part === "body" || (m.mode || "finished") === mode) && measurementForType(m, type)
  );
  if (!needed.length || needed.some((m) => !(saved[m.id] > 0) || !measureInRange(m, saved[m.id]))) return null;
  const out = { measure_type: mode };
  needed.forEach((m) => (out[m.id] = saved[m.id]));
  // Optional fields (Calf, Front Jacket) come along when saved and in range.
  MEASUREMENTS.forEach((m) => {
    if (m.factoryOptional && (m.mode || "finished") === mode && measurementForType(m, type) && saved[m.id] > 0 && measureInRange(m, saved[m.id])) out[m.id] = saved[m.id];
  });
  if (mode === "body") {
    if (!isPantsOnlyType(type)) out.jacket_fit = saved.jacket_fit || "Regular";
    if (!isJacketOnlyType(type)) out.pants_fit = saved.pants_fit || "Regular";
  }
  return out;
}
function designerMeasurementsEmpty() {
  return activeMeasurements().every((m) => {
    const el = document.getElementById("m_" + m.id);
    return !el || el.value === "";
  });
}
// Fills the Measurements page from the saved set. Without force, only into
// a suit with nothing typed yet that the customer hasn't chosen to re-measure.
function fillDesignerFromSaved(force) {
  const saved = savedProfileMeasurements();
  if (!saved) return false;
  if (savedFillBusy) return false;
  if (!force && (savedFillDeclined || !designerMeasurementsEmpty())) return false;
  savedFillBusy = true;
  try {
    applyMeasureExtras(saved);
    activeMeasurements().forEach((m) => {
      const el = document.getElementById("m_" + m.id);
      const val = saved[m.id];
      if (el && val !== undefined && val !== null) el.value = val;
    });
    // Vest sizes worked out from the jacket keep following it (and say so).
    (saved.vestDerived || []).forEach((id) => {
      const el = document.getElementById("m_" + id);
      if (!el || el.value === "") return;
      el.dataset.prefill = el.value;
      markVestPrefill(el, true);
    });
  } finally {
    savedFillBusy = false;
  }
  savedFillDeclined = false;
  saveDraft();
  return true;
}
// True while every measurement on the page is the saved one.
function designerShowsSavedMeasurements() {
  try {
    const saved = savedProfileMeasurements();
    if (!saved || (saved.measure_type === "body" ? "body" : "finished") !== measureMode) return false;
    const ms = activeMeasurements();
    return ms.length > 0 && ms.every((m) => {
      const el = document.getElementById("m_" + m.id);
      return el && el.value !== "" && saved[m.id] !== undefined && parseFloat(el.value) === Number(saved[m.id]);
    });
  } catch (e) {
    return false;
  }
}
// Cart suits waiting for measurements take the saved set. True if any did.
function fillPendingCartFromSaved() {
  if (!savedProfileMeasurements() || typeof cartItems === "undefined") return false;
  let changed = false;
  cartItems.forEach((item, i) => {
    if (!itemNeedsMeasurements(item)) return;
    const m = savedMeasurementsFor(item.type);
    if (!m) return;
    item.measurements = m;
    item.savedMeasurements = true;
    changed = true;
    // The suit open in the designer gets them on its Measurements page too.
    if (i === pendingCommitIndex && designerMeasurementsEmpty() && !savedFillDeclined) fillDesignerFromSaved(true);
  });
  return changed;
}
// After the account's saved measurements load or change.
function applySavedMeasurementDefaults() {
  try {
    if (fillPendingCartFromSaved()) {
      renderCartBar();
      saveDraft();
    }
    if (measurementsSection.classList.contains("active")) renderMeasureChrome();
  } catch (e) {
    // the cart or designer isn't ready yet; renderCartBar/renderMeasureChrome catch up
  }
}

// Auth state is tracked entirely through Supabase's own listener, which
// fires once immediately with whatever session already exists (e.g. still
// signed in from an earlier visit, restored from localStorage) and again on
// every change -- including the moment this tab picks up a session from a
// clicked magic-link URL, so there's no separate "handle the redirect"
// codepath to write (contrast with handlePayPalReturn() above, which needs
// one because PayPal has no equivalent of its own JS client running here).
// A confirmation link that has expired or was already used (some email apps
// open links on their own to scan them) brings the customer back here with
// only an error in the address bar -- read it before supabase-js clears it
// and say what happened, instead of landing them on the home page with no
// sign the sign-up didn't finish.
(function () {
  const hash = window.location.hash || "";
  if (hash.indexOf("error_description=") === -1) return;
  const params = new URLSearchParams(hash.slice(1));
  const code = params.get("error_code") || "";
  const message =
    code === "otp_expired"
      ? "That link has expired or was already used. Try logging in, or tap Forgot password? to get a new link."
      : params.get("error_description") || "That link didn't work. Please try again.";
  history.replaceState(null, "", window.location.pathname + window.location.search);
  if (accountIconBtn) accountIconBtn.click();
  if (showLoginTabBtn) showLoginTabBtn.click();
  showAccountStatus(accountStatusMsg, message);
})();

if (isSupabaseConfigured()) {
  try {
    getSupabase().auth.onAuthStateChange((event, session) => {
      currentUser = session ? session.user : null;
      // Per-customer fabric exceptions (FABRIC_STOCK_EXCEPTIONS) depend on who's signed in.
      try { jacketDesigner.refreshDisplay(); pantsDesigner.refreshDisplay(); } catch (e) {}
      if (event === "PASSWORD_RECOVERY" && currentUser) {
        // Defer so the rest of this file (overlay helpers) has loaded.
        setTimeout(enterPasswordRecovery, 0);
      } else if (!currentUser && passwordRecoveryMode) {
        passwordRecoveryMode = false;
      }
      refreshAccountData();
      if (currentUser && pendingSignInAction) {
        const action = pendingSignInAction;
        closeAccountOverlay();
        action();
      } else if (currentUser && measureFirstSignInWanted()) {
        // Back from Google or the confirm-email link after tapping
        // Get measured first: open the measurements wizard now.
        clearMeasureFirstSignIn();
        setTimeout(() => {
          if (closeAccountOverlay) closeAccountOverlay();
          if (typeof openMeasureFirst === "function") openMeasureFirst();
        }, 0);
      }
    });
  } catch (err) {
    console.error(err);
  }
}
// ==================== END CUSTOMER ACCOUNTS ====================

const lightboxFrame = document.getElementById("lightboxFrame");
const lightboxImg = document.getElementById("lightboxImg");
const ZOOM_SCALE = 2.4;
const zoomState = { scale: 1, tx: 0, ty: 0, dragging: false, moved: false, startX: 0, startY: 0, startTx: 0, startTy: 0 };

function applyZoomTransform() {
  lightboxImg.style.transform = "scale(" + zoomState.scale + ") translate(" + zoomState.tx + "px, " + zoomState.ty + "px)";
}

function clampPan() {
  if (zoomState.scale <= 1) {
    zoomState.tx = 0;
    zoomState.ty = 0;
    return;
  }
  const rect = lightboxFrame.getBoundingClientRect();
  const s = zoomState.scale;
  const maxTx = (rect.width * (s - 1)) / (2 * s);
  const maxTy = (rect.height * (s - 1)) / (2 * s);
  zoomState.tx = Math.min(maxTx, Math.max(-maxTx, zoomState.tx));
  zoomState.ty = Math.min(maxTy, Math.max(-maxTy, zoomState.ty));
}

// Zoom in centered on the exact point the user clicked/tapped, rather than
// always zooming into the middle of the image.
function zoomInAt(clientX, clientY) {
  const rect = lightboxFrame.getBoundingClientRect();
  const px = clientX - rect.left;
  const py = clientY - rect.top;
  zoomState.scale = ZOOM_SCALE;
  zoomState.tx = rect.width / 2 - px;
  zoomState.ty = rect.height / 2 - py;
  clampPan();
  lightboxFrame.classList.add("zoomed");
  applyZoomTransform();
}

function resetZoom() {
  zoomState.scale = 1;
  zoomState.tx = 0;
  zoomState.ty = 0;
  lightboxFrame.classList.remove("zoomed");
  lightboxImg.style.transform = "";
}

// Fabric zoom, full quality: FABRIC_ZOOM_MAP (generated by pack_sprites.py)
// maps each fabric's real supplier code to a high-resolution 520x520 tile
// packed into one of a handful of shared sprite sheets under ./assets/. The
// grid thumbnails stay exactly as they are (small, base64-inlined, fast) --
// this only affects the single fabric image shown in the zoom lightbox.
//
// Progressive enhancement, on purpose: openLightbox always shows the fast
// low-res thumbnail immediately (unchanged first paint), then -- only for
// fabric, only if a map entry exists -- asynchronously loads the relevant
// sprite, crops out just this fabric's tile onto an offscreen canvas at full
// native resolution, and swaps the lightbox image over to that once ready.
// If anything about that fails (sprite 404s, canvas is tainted because this
// exact HTML was opened directly as a local file:// page instead of served
// from a real origin -- e.g. the standalone ScottSuits_mobile_preview.html,
// which inlines everything else but never inlines these sprites since they're
// referenced from JS, not a literal "./assets/..." string bundle_local.py's
// regex would catch), it's caught and silently ignored: the low-res thumbnail
// that's already on screen just stays put. Nothing about the existing
// pinch-zoom/pan code below (which operates on the live <img> element) or any
// other category's zoom is touched by any of this.
const fabricSpriteImgCache = {};
let lightboxZoomToken = 0;
let lightboxBlobUrl = null;

function loadSpriteImage(spritePath) {
  if (fabricSpriteImgCache[spritePath]) return fabricSpriteImgCache[spritePath];
  const p = new Promise((resolve, reject) => {
    const im = new Image();
    im.onload = () => resolve(im);
    im.onerror = reject;
    im.src = spritePath;
  });
  fabricSpriteImgCache[spritePath] = p;
  return p;
}

// Which categories get the "large" zoom lightbox (bigger frame, click-card-
// to-preview, "Confirm This ___" button) instead of the plain small-preview
// magnifier every other category still uses. Originally Fabric only; Lining
// and Felt Color joined so all three swatch-photo categories behave the
// same way, per Daniel's request.
function isZoomCategory(key) {
  return key === "fabric" || key === "lining" || key === "feltColor";
}

// Resolves the higher-quality image to swap in once the lightbox is open,
// for the two zoom categories that DON'T need Fabric's sprite+canvas system:
// - Felt Color: the patterned felts have a `zoomImg` (catalog.js), the whole
//   photographed piece, so the pattern can be judged. The solid felts' own
//   `img` is already the best there is; returns null.
// - Lining: LINING_ZOOM_MAP (catalog.js) points every lining at its own
//   full-size supplier photo (the whole piece for patterns). A code with no entry
//   falls back to its grid image, same as Felt.
// Both paths are a plain <img src> swap, no canvas involved -- unlike
// upgradeFabricZoom, this can't fail with the file:// canvas-tainting
// SecurityError described above, since nothing here ever touches a canvas.
function zoomUpgradeSrc(catKey, code) {
  if (catKey === "lining" && typeof LINING_ZOOM_MAP !== "undefined" && LINING_ZOOM_MAP[code]) {
    return LINING_ZOOM_MAP[code] + LINING_PHOTO_V;
  }
  if (catKey === "feltColor") {
    const felt = JACKET_CATALOG.feltColor.options.find((o) => o.name === code);
    return (felt && felt.zoomImg) || null;
  }
  return null;
}

function upgradeFabricZoom(img, fabricCode, myToken) {
  if (typeof FABRIC_ZOOM_MAP === "undefined") return;
  const entry = FABRIC_ZOOM_MAP[fabricCode];
  if (!entry) return;
  const tile = entry.tile || (typeof FABRIC_ZOOM_TILE_SIZE === "number" ? FABRIC_ZOOM_TILE_SIZE : 1560);
  loadSpriteImage(entry.sprite)
    .then((spriteImg) => {
      if (myToken !== lightboxZoomToken) return; // lightbox moved on already
      // A photo of its own (every fabric since 2026-12-27) is shown as it is;
      // only a tile inside a shared sheet has to be cut out first.
      if (spriteImg.naturalWidth === tile && spriteImg.naturalHeight === tile) {
        img.onload = () => applyLightboxSizing(img, true);
        img.src = entry.sprite;
        return;
      }
      const canvas = document.createElement("canvas");
      canvas.width = tile;
      canvas.height = tile;
      const ctx = canvas.getContext("2d");
      ctx.drawImage(
        spriteImg,
        entry.col * tile,
        entry.row * tile,
        tile,
        tile,
        0,
        0,
        tile,
        tile
      );
      canvas.toBlob((blob) => {
        if (myToken !== lightboxZoomToken || !blob) return;
        const url = URL.createObjectURL(blob);
        if (lightboxBlobUrl) URL.revokeObjectURL(lightboxBlobUrl);
        lightboxBlobUrl = url;
        img.onload = () => applyLightboxSizing(img, true);
        img.src = url;
      }, "image/jpeg", 0.95);
    })
    .catch(() => {
      /* progressive enhancement only -- leave the low-res thumbnail as-is */
    });
}

// large: fabric/lining/felt-color swatches are the categories where the
// customer actually needs to judge a pattern/weave/texture up close rather
// than just confirm a color -- so their lightbox frame gets a bigger cap
// (see .lightbox-frame-xl in style.css) than every other category's zoom,
// which stays at the original size.
//
// XL_SCALE: the fraction of the viewport the "large" frame is allowed to
// fill. Originally 0.92 (near-fullscreen) -- Daniel asked for that square
// to come down to 1/3 of its size, so this is 0.92/3. Keep this in sync
// with .lightbox-frame-xl's max-width/max-height in style.css (also 1/3 of
// its old min(92vw,2160px)/92vh values), since that CSS is the frame's own
// outer bound and this is what actually sizes the image inside it.
// Desktop later doubled too (2026-10-06), so it now matches mobile: 2/3 of
// the original near-fullscreen fraction.
const XL_SCALE = (0.92 / 3) * 2;
// XL_SCALE_MOBILE: on mobile Daniel asked for the same square doubled back
// up from that 1/3 size -- so 2x XL_SCALE, i.e. 2/3 of the original near-
// fullscreen fraction. 900px is the same mobile/desktop split every other
// breakpoint in style.css uses (see @media(max-width:900px)); keep the
// threshold and the CSS mirror of these numbers (in style.css's mobile
// media query) in sync with this.
const XL_SCALE_MOBILE = (0.92 / 3) * 2;
const MOBILE_BREAKPOINT_PX = 900;
//
// Scale is capped at 1 (never upscale past the image's own native pixels).
// This used to allow up to 3x here, which was fine back when the lightbox
// only ever had a small stretched thumbnail to work with -- but now that
// upgradeFabricZoom (above) swaps in the real 1560x1560 zoom-tile crop
// (true 3x the original 520x520 -- see fabric-zoom-full-quality-status.md),
// a further blow-up on a real desktop-sized viewport (whose XL_SCALE-of-
// width/height cap can exceed even 1560px) stretches that same real image
// well past its native resolution and it comes out soft/blurry -- exactly
// the "190x190/3x-stretch" look this whole zoom-tile system was built to
// get away from (see the project doc on the fabric-zoom rework). A phone's
// narrower viewport was already keeping scale under 1 on its own, which is
// why this only ever showed up as a desktop-only problem: capping at 1 here
// makes desktop match that same "always real, never blown-up" pixel
// fidelity instead of relying on the viewport happening to be small enough.
function applyLightboxSizing(img, large) {
  if (!large || !img.naturalWidth || !img.naturalHeight) return;
  if (large === "full") {
    // Suit picture (admin orders): open at full view, as wide as the screen
    // allows, leaving room only for the close button and the caption lines.
    const qa = parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--qa-nav-height")) || 0;
    const fullW = window.innerWidth - 20;
    const fullH = window.innerHeight - qa - 190;
    const s = Math.min(window.innerWidth <= MOBILE_BREAKPOINT_PX ? 4 : 1, fullW / img.naturalWidth, fullH / img.naturalHeight);
    img.style.width = Math.round(img.naturalWidth * s) + "px";
    img.style.height = Math.round(img.naturalHeight * s) + "px";
    return;
  }
  const scaleFactor = window.innerWidth <= MOBILE_BREAKPOINT_PX ? XL_SCALE_MOBILE : XL_SCALE;
  const maxW = window.innerWidth * scaleFactor;
  const maxH = window.innerHeight * scaleFactor;
  const scale = Math.min(1, maxW / img.naturalWidth, maxH / img.naturalHeight);
  // Always set an explicit pixel width/height here -- never fall back to
  // clearing these to "" and letting the plain CSS `width:100%;height:100%`
  // rule take over. That CSS rule creates a circular-sizing situation (the
  // frame has no explicit width of its own, so its auto size depends on its
  // 100%-wide image, which itself depends on the frame) that browsers
  // resolve with an internal fallback essentially DISCONNECTED from the
  // image's real naturalWidth/naturalHeight -- empirically this pinned the
  // displayed box at a near-constant ~765px on a 1600px-wide viewport no
  // matter whether the zoom tile was 520, 780, or 1560px native, which is
  // exactly why bumping source resolution alone was never making the box
  // itself look any bigger. Setting explicit pixel dimensions here (instead
  // of only doing it in the now-removed "scale > 1" branch, which almost
  // never fires now that scale is capped at 1) ties the rendered box
  // directly to the real native resolution and the real viewport-based cap.
  img.style.width = Math.round(img.naturalWidth * scale) + "px";
  img.style.height = Math.round(img.naturalHeight * scale) + "px";
}

// onConfirm: optional callback. When present, the lightbox shows a
// "Confirm This ___" button (see .lightbox-confirm-btn in style.css)
// instead of just letting the customer look and close -- clicking it runs
// onConfirm() (the actual select-this-swatch logic) then closes the
// lightbox. Passed only from renderSwatchCard's card click for a zoom
// category (see isZoomCategory); the separate per-card magnifier button
// (every other category) still opens the same lightbox with no onConfirm,
// so it stays a pure preview, as before.
//
// catKey: which catalog category this is ("fabric", "lining", "feltColor",
// or omitted/null for every non-zoom category, which never reaches the
// upgrade branch below anyway since fabricCode is null for them). Picks
// which upgrade path runs once the lightbox is open: Fabric's sprite+canvas
// crop (upgradeFabricZoom) or a plain higher-res <img src> swap for Lining/
// Felt Color (zoomUpgradeSrc) -- see those functions' comments above.
function openLightbox(src, name, catLabel, large, fabricCode, onConfirm, catKey) {
  const img = document.getElementById("lightboxImg");
  document.getElementById("lightboxCaption").textContent = name;
  const lbOpt = catKey === "fabric" && fabricCode ? (typeof JACKET_CATALOG !== "undefined" && JACKET_CATALOG.fabric.options.find((o) => o.name === fabricCode)) : null;
  const lbSub = document.getElementById("lightboxSub");
  lbSub.textContent = catLabel;
  if (lbOpt && lbOpt.pattern) {
    const pill = document.createElement("span");
    pill.className = "lb-pattern";
    pill.textContent = lbOpt.pattern;
    lbSub.prepend(pill);
  }
  // Very short fabric description (catalog opt.description) under the subtitle.
  let lbDesc = document.getElementById("lightboxDesc");
  if (!lbDesc) {
    lbDesc = document.createElement("div");
    lbDesc.id = "lightboxDesc";
    lbDesc.className = "lightbox-desc";
    lbSub.after(lbDesc);
  }
  lbDesc.textContent = lbOpt && lbOpt.description ? lbOpt.description : "";
  lbDesc.hidden = !lbDesc.textContent;
  resetZoom();
  lightboxZoomToken++;
  const myToken = lightboxZoomToken;
  if (lightboxBlobUrl) {
    URL.revokeObjectURL(lightboxBlobUrl);
    lightboxBlobUrl = null;
  }
  lightboxFrame.classList.toggle("lightbox-frame-xl", !!large);
  document.getElementById("lightbox").classList.toggle("lb-full", large === "full");
  // Every non-fabric category leaves these inline styles empty and keeps its
  // original intrinsic-only sizing (native resolution, capped by the plain
  // .lightbox-frame CSS rule) -- untouched by any of this.
  img.style.width = "";
  img.style.height = "";
  const applySizing = () => applyLightboxSizing(img, large);
  if (img.complete && img.src === src) {
    applySizing();
  } else {
    img.onload = applySizing;
  }
  img.src = src;
  const confirmBtn = document.getElementById("lightboxConfirmBtn");
  confirmBtn.hidden = !onConfirm;
  // "Confirm This Fabric" was hardcoded in the HTML back when Fabric was
  // the only category that ever showed this button -- now that Lining and
  // Felt Color use the same lightbox, the label needs to match whichever
  // category is actually open (catLabel is the category's own display
  // label, e.g. "Fabric", "Lining", "Felt Color").
  if (onConfirm) confirmBtn.textContent = "Confirm This " + catLabel;
  confirmBtn.onclick = onConfirm
    ? () => {
        onConfirm();
        closeLightbox();
      }
    : null;
  document.getElementById("lightbox").classList.add("open");
  if (catKey === "fabric") lbView = lbDefaultView(fabricCode);
  setLbView(catKey === "fabric");
  updateLbNav();
  if (large && fabricCode) {
    if (catKey === "fabric") {
      upgradeFabricZoom(img, fabricCode, myToken);
    } else {
      const upgraded = zoomUpgradeSrc(catKey, fabricCode);
      if (upgraded && upgraded !== src) {
        // If the high-res crop 404s (e.g. a lighter build that doesn't
        // publish the full LINING_ZOOM_MAP asset set), silently keep the
        // lightbox on the original lower-res image instead of leaving a
        // broken <img> -- same "fail safe to what's already showing"
        // behavior as upgradeFabricZoom's sprite-load catch above.
        img.onerror = () => {
          if (myToken !== lightboxZoomToken) return;
          img.onerror = null;
          img.src = src;
          applyLightboxSizing(img, false);
        };
        img.onload = () => applyLightboxSizing(img, true);
        img.src = upgraded;
      }
    }
  }
}
// Subtle browsing inside the zoom view: after a fabric (or lining/felt) is
// opened, the customer can step to the neighbouring ones in the same order
// as the grid -- faint side arrows, a horizontal swipe, or the arrow keys.
let lbSeq = null;
let lbIdx = -1;
function updateLbNav() {
  const p = document.getElementById("lbPrev");
  const n = document.getElementById("lbNext");
  const on = !!lbSeq && lbSeq.length > 1;
  p.hidden = !on;
  n.hidden = !on;
  if (on) {
    p.disabled = lbIdx <= 0;
    n.disabled = lbIdx >= lbSeq.length - 1;
  }
  renderLbStrip();
}
// A row of small swatches under the big view: the same options as the grid,
// the open one ringed, tap any to switch to it without closing.
let lbStripSeq = null;
function renderLbStrip() {
  const strip = document.getElementById("lbStrip");
  const on = !!lbSeq && lbSeq.length > 1;
  strip.hidden = !on;
  if (!on) {
    lbStripSeq = null;
    strip.textContent = "";
    return;
  }
  if (lbStripSeq !== lbSeq) {
    lbStripSeq = lbSeq;
    strip.textContent = "";
    lbSeq.forEach((a, i) => {
      const b = document.createElement("button");
      b.type = "button";
      b.className = "lb-chip";
      b.setAttribute("role", "option");
      b.setAttribute("aria-label", a[1]);
      b.title = a[1];
      b.innerHTML = '<img src="' + a[0] + '" alt="" loading="lazy" draggable="false">';
      b.onclick = () => lbNavigate(i - lbIdx);
      strip.appendChild(b);
    });
  }
  Array.from(strip.children).forEach((c, i) => {
    const cur = i === lbIdx;
    c.classList.toggle("active", cur);
    c.setAttribute("aria-selected", String(cur));
  });
  const cur = strip.children[lbIdx];
  if (cur) strip.scrollTo({ left: cur.offsetLeft - (strip.clientWidth - cur.offsetWidth) / 2, behavior: "smooth" });
}
function lbNavigate(d) {
  if (!lbSeq || !document.getElementById("lightbox").classList.contains("open")) return;
  const k = lbIdx + d;
  if (k < 0 || k >= lbSeq.length) return;
  lbIdx = k;
  const a = lbSeq[k];
  openLightbox(a[0], a[1], a[2], a[3], a[4], a[5], a[6]);
}
// Fabrics can show "Draped": the photo on a hanging piece of cloth (see
// fabric-drape.js), or the flat close-up, one tap apart. Other categories,
// and browsers without WebGL, only get the close-up.
let fabricDrape; // undefined until first needed, null when unavailable
let lbView = "drape";
// Each fabric opens on its own best view (see FABRIC_CLOSEUP_FIRST in
// catalog.js); the switch then changes it for that fabric only.
function lbDefaultView(fabricCode) {
  return typeof FABRIC_CLOSEUP_FIRST !== "undefined" && FABRIC_CLOSEUP_FIRST.has(fabricCode) ? "closeup" : "drape";
}
function setLbView(isFabric) {
  const card = document.querySelector("#lightbox .lightbox-card");
  const toggle = document.getElementById("lbViewToggle");
  if (isFabric && fabricDrape === undefined) {
    fabricDrape = window.FabricDrape ? FabricDrape.create(document.getElementById("fabricDrape")) : null;
  }
  const drape = isFabric && !!fabricDrape && lbView === "drape";
  toggle.hidden = !isFabric || !fabricDrape;
  card.classList.toggle("lb-drape-on", drape);
  toggle.querySelectorAll("button").forEach((b) => {
    const on = b.dataset.view === (drape ? "drape" : "closeup");
    b.classList.toggle("active", on);
    b.setAttribute("aria-pressed", String(on));
  });
  if (!fabricDrape) return;
  if (drape) {
    if (lightboxImg.complete && lightboxImg.naturalWidth) fabricDrape.setImage(lightboxImg);
    fabricDrape.start();
  } else {
    fabricDrape.stop();
  }
}
document.getElementById("lbViewToggle").addEventListener("click", (e) => {
  const b = e.target.closest("button[data-view]");
  if (!b) return;
  lbView = b.dataset.view;
  setLbView(true);
});
// The close-up photo arrives in steps (thumbnail, then the sharp crop), so
// the cloth picks up each one as it loads.
lightboxImg.addEventListener("load", () => {
  if (fabricDrape && document.querySelector("#lightbox .lightbox-card").classList.contains("lb-drape-on")) fabricDrape.setImage(lightboxImg);
});

function closeLightbox() {
  if (fabricDrape) fabricDrape.stop();
  document.getElementById("lightbox").classList.remove("open");
  lbSeq = null;
  lbIdx = -1;
  resetZoom();
}
document.getElementById("lightboxClose").addEventListener("click", closeLightbox);
document.getElementById("lightbox").addEventListener("click", (e) => {
  if (e.target.id === "lightbox") closeLightbox();
});

// Dragging to pan around while zoomed in, plus two-finger pinch to zoom,
// all via Pointer Events (each touch reports its own pointer, so tracking
// however many are currently down tells us whether this is a one-finger
// drag or a two-finger pinch). Block the browser's native "drag the image
// out" behavior, which otherwise hijacks the gesture before ours can run.
lightboxImg.addEventListener("dragstart", (e) => e.preventDefault());

const MIN_ZOOM = 1;
const MAX_ZOOM = 4;
const activeLightboxPointers = new Map(); // pointerId -> {x, y}
let pinchPrevDist = 0;

function pointsArray() {
  return Array.from(activeLightboxPointers.values());
}
function distanceBetween(p1, p2) {
  return Math.hypot(p2.x - p1.x, p2.y - p1.y);
}
function midpointBetween(p1, p2) {
  return { x: (p1.x + p2.x) / 2, y: (p1.y + p2.y) / 2 };
}

// Re-arm a plain one-finger drag from wherever that finger currently is --
// used both for a fresh single touch and for the finger left over once a
// pinch drops back down to one, so panning continues without a jump.
function beginSingleDrag(point) {
  zoomState.dragging = true;
  zoomState.startX = point.x;
  zoomState.startY = point.y;
  zoomState.startTx = zoomState.tx;
  zoomState.startTy = zoomState.ty;
  lightboxImg.classList.add("no-transition");
}

lightboxFrame.addEventListener("pointerdown", (e) => {
  try {
    lightboxFrame.setPointerCapture(e.pointerId);
  } catch (err) {
    // Some environments (older WebViews, synthetic events) can't capture --
    // the gesture still works via the tracked pointer map below, it just
    // won't keep receiving events if a finger drifts outside the frame.
  }
  activeLightboxPointers.set(e.pointerId, { x: e.clientX, y: e.clientY });

  if (activeLightboxPointers.size === 2) {
    e.preventDefault();
    zoomState.dragging = false;
    const [p1, p2] = pointsArray();
    pinchPrevDist = distanceBetween(p1, p2);
    zoomState.moved = true; // a pinch is never a "tap to zoom" click afterward
    lightboxImg.classList.add("no-transition");
  } else if (activeLightboxPointers.size === 1) {
    if (zoomState.scale <= 1) return;
    e.preventDefault();
    zoomState.moved = false;
    beginSingleDrag({ x: e.clientX, y: e.clientY });
  }
});

lightboxFrame.addEventListener("pointermove", (e) => {
  if (!activeLightboxPointers.has(e.pointerId)) return;
  activeLightboxPointers.set(e.pointerId, { x: e.clientX, y: e.clientY });

  if (activeLightboxPointers.size === 2) {
    e.preventDefault();
    const [p1, p2] = pointsArray();
    const dist = distanceBetween(p1, p2);
    if (pinchPrevDist > 0 && dist > 0) {
      const s0 = zoomState.scale;
      const s1 = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, s0 * (dist / pinchPrevDist)));
      const rect = lightboxFrame.getBoundingClientRect();
      const mid = midpointBetween(p1, p2);
      const originX = rect.width / 2;
      const originY = rect.height / 2;
      const mx = mid.x - rect.left;
      const my = mid.y - rect.top;
      // Keep the point under the fingers visually fixed as the scale changes
      // (see zoomInAt for the same "screen = origin + s*(local - origin + T)"
      // relationship this is solved from).
      zoomState.tx += (mx - originX) * (1 / s1 - 1 / s0);
      zoomState.ty += (my - originY) * (1 / s1 - 1 / s0);
      zoomState.scale = s1;
      if (s1 > 1) lightboxFrame.classList.add("zoomed");
      clampPan();
      applyZoomTransform();
    }
    pinchPrevDist = dist;
    return;
  }

  if (activeLightboxPointers.size === 1 && zoomState.dragging) {
    const dx = e.clientX - zoomState.startX;
    const dy = e.clientY - zoomState.startY;
    if (Math.abs(dx) > 3 || Math.abs(dy) > 3) zoomState.moved = true;
    zoomState.tx = zoomState.startTx + dx / zoomState.scale;
    zoomState.ty = zoomState.startTy + dy / zoomState.scale;
    clampPan();
    applyZoomTransform();
  }
});

function endLightboxPointer(e) {
  activeLightboxPointers.delete(e.pointerId);
  zoomState.dragging = false;
  lightboxImg.classList.remove("no-transition");

  if (zoomState.scale <= 1.02) {
    // Pinched back out past the original size -- settle fully so nothing
    // is left slightly zoomed or off-center.
    resetZoom();
  } else if (activeLightboxPointers.size === 1 && zoomState.scale > 1) {
    // One finger of a pinch lifted -- keep panning with whichever is left,
    // starting from its current position so the image doesn't jump.
    beginSingleDrag(pointsArray()[0]);
  } else {
    pinchPrevDist = 0;
  }
}
lightboxFrame.addEventListener("pointerup", endLightboxPointer);
lightboxFrame.addEventListener("pointercancel", endLightboxPointer);
lightboxFrame.addEventListener("pointerleave", endLightboxPointer);

// A plain click (no drag) toggles zoom: zoom in on that spot, or back out.
lightboxFrame.addEventListener("click", (e) => {
  if (zoomState.moved) {
    zoomState.moved = false;
    return;
  }
  if (zoomState.scale > 1) {
    resetZoom();
  } else {
    zoomInAt(e.clientX, e.clientY);
  }
});

window.addEventListener("resize", () => {
  if (zoomState.scale > 1) {
    clampPan();
    applyZoomTransform();
  }
});

document.addEventListener("keydown", (e) => {
  if (e.key === "Escape") closeLightbox();
  else if (e.key === "ArrowLeft") lbNavigate(-1);
  else if (e.key === "ArrowRight") lbNavigate(1);
});
document.getElementById("lbPrev").addEventListener("click", () => lbNavigate(-1));
document.getElementById("lbNext").addEventListener("click", () => lbNavigate(1));
// Horizontal swipe (only while not zoomed in) steps to the next/previous one.
let lbSwipe = null;
lightboxFrame.addEventListener("pointerdown", (e) => {
  lbSwipe = activeLightboxPointers.size === 1 && zoomState.scale <= 1 ? { x: e.clientX, y: e.clientY } : null;
});
lightboxFrame.addEventListener("pointerup", (e) => {
  const s = lbSwipe;
  lbSwipe = null;
  if (!s || zoomState.scale > 1.02) return;
  const dx = e.clientX - s.x;
  const dy = e.clientY - s.y;
  if (Math.abs(dx) > 45 && Math.abs(dx) > Math.abs(dy) * 1.5) {
    zoomState.moved = true; // swallow the click that follows the swipe
    lbNavigate(dx < 0 ? 1 : -1);
  }
});

// TEMP QA NAV BAR -- when true, every Fabric-category name shown anywhere in
// either designer (swatch cards, "Same as Jacket" label, tab subtitle, order
// summary panel) displays the fabric's true supplier code (opt.name, e.g.
// "5835-0543") instead of the customer-facing displayName. Read by
// friendlyName/renderSwatchCard/renderSameAsCard below via closures, so it's
// declared here, before createDesigner, rather than inside it -- both
// jacketDesigner and pantsDesigner need to see the same flag. Wired up (with
// the checkbox and localStorage persistence) in the "TEMP QA NAV BAR" block
// near the bottom of this file, alongside the rest of the QA nav bar. Remove
// this flag along with the rest of that block when QA testing is done.
let qaShowRawFabricNames = false;
// The thread color lists the toggle also switches to raw codes.
const QA_RAW_THREAD_FAMILIES = [THREAD_COLOR_FAMILIES, BUTTONHOLE_THREAD_COLOR_FAMILIES, MONOGRAM_THREAD_COLOR_FAMILIES];

// Builds a tabs/options/summary designer bound to a catalog + a set of DOM ids.
// Used for both the jacket step and the pants step so the logic isn't duplicated.
// Overall "how far along is this order", shown as a small percentage next to
// every step progress bar (jacket, pants, measurements, personal info) with a
// short encouraging line under it. Each designer reports its answered / total
// question counts here whenever it renders; measurements and personal info
// count as one step each after the designer questions. Rounded down so it
// never says 100% before the order is actually placed.
const wizProgressCounts = {};
function orderProgressPct(stage) {
  const j = !hasJacketStep() ? { done: 0, total: 0 } : (wizProgressCounts.jacket || { done: 0, total: 0 });
  const p = !hasPantsStep() ? { done: 0, total: 0 } : (wizProgressCounts.pants || { done: 0, total: 0 });
  const v = !hasVestStep() ? { done: 0, total: 0 } : (wizProgressCounts.vest || { done: 0, total: 0 });
  const designTotal = j.total + p.total + v.total;
  const total = designTotal + 2;
  const done = stage === "pers" ? designTotal + 1 : stage === "meas" ? designTotal : j.done + p.done + v.done;
  return Math.max(0, Math.min(99, Math.floor((done / total) * 100)));
}
// Which designers are finished -- drives the celebration line once every
// design question is answered.
function designProgressState() {
  const jacketOnly = isJacketOnlyType(currentSuitType);
  const noPantsStep = !hasPantsStep();
  const j = wizProgressCounts.jacket || { done: 0, total: 0 };
  const p = wizProgressCounts.pants || { done: 0, total: 0 };
  const pantsOnly = isPantsOnlyType(currentSuitType);
  const vestOnly = isVestOnlyType(currentSuitType);
  const jacketDone = pantsOnly || vestOnly || (j.total > 0 && j.done >= j.total);
  const pantsComplete = p.total > 0 && p.done >= p.total;
  const v = wizProgressCounts.vest || { done: 0, total: 0 };
  const vestComplete = !hasVestStep() || (v.total > 0 && v.done >= v.total);
  return { jacketOnly, pantsOnly, vestOnly, noPantsStep, jacketDone, pantsDone: p.done, vestStep: hasVestStep() && !vestOnly, vestDone: v.done, vestComplete, allDone: jacketDone && (noPantsStep || pantsComplete) && vestComplete };
}
function orderProgressCheer(pct, stage) {
  if (stage === "pers") return "Last step. Your suit is nearly on its way!";
  if (stage === "meas") return "Way to go! Just your measurements left.";
  // A new line every few answers (roughly every 7%), so it keeps changing
  // as the customer works through the questions.
  if (pct <= 0) return "Let\u2019s get started!";
  const d = designProgressState();
  if (d.allDone) return "\uD83C\uDF89 Your " + (d.jacketOnly ? "jacket is" : d.pantsOnly ? "pants are" : d.vestOnly ? "vest is" : "suit is") + " fully designed! It\u2019s going to look incredible.";
  // A 3-piece suit designs the vest between the jacket and the pants.
  if (d.jacketDone && d.vestStep && !d.vestComplete) {
    if (d.vestDone === 0) return "Jacket done! Now let\u2019s design the vest.";
  } else if (d.jacketDone && !d.noPantsStep && !d.pantsOnly) {
    if (d.pantsDone === 0) return d.vestStep ? "Vest done! Now let\u2019s design the pants." : "Jacket done! Now let\u2019s design the pants.";
  }
  const lines = [
    "Great start!",
    "Nice choice. Keep it going.",
    "You\u2019ve got a good eye.",
    "You\u2019re looking sharp so far.",
    "You\u2019re making great progress.",
    "This suit is coming together.",
    "Almost halfway there!",
    "Over halfway there!",
    "Way to go! Keep those choices coming.",
    "Looking great. The finish line\u2019s in sight.",
    "Just a few details left for you.",
    "Way to go! Almost done.",
    "So close! A couple more and you\u2019re there.",
  ];
  return lines[Math.min(Math.floor((pct - 1) / 7), lines.length - 1)];
}
function refreshOrderProgress() {
  document.querySelectorAll(".wiz-pct[data-stage]").forEach((el) => {
    const stage = el.getAttribute("data-stage");
    const pct = orderProgressPct(stage);
    el.textContent = pct + "%";
    const row = el.closest(".wiz-head");
    const cheer = row ? row.querySelector(".wiz-cheer") : null;
    if (cheer) {
      cheer.textContent = orderProgressCheer(pct, stage);
      cheer.classList.toggle("celebrate", stage === "design" && designProgressState().allDone);
    }
  });
}

// ---- Monogram text and fonts ---------------------------------------------
// The factory counts each capital letter as 2 of its 24 characters.
function monogramTextUnits(text) {
  return Array.from(String(text || "")).reduce((n, ch) => n + (ch !== ch.toLowerCase() ? 2 : 1), 0);
}
// "" when the factory can stitch this text, else a short reason.
function monogramTextProblem(text) {
  const t = String(text || "");
  const bad = Array.from(new Set(Array.from(t).filter((ch) => MONOGRAM_TEXT_RULES.unsupported.indexOf(ch.toLowerCase()) !== -1)));
  if (bad.length) return "The factory can't stitch " + bad.join(" ") + ". Please leave " + (bad.length > 1 ? "them" : "it") + " out.";
  const units = monogramTextUnits(t);
  if (units > MONOGRAM_TEXT_RULES.maxUnits) return "Too long: " + units + " of " + MONOGRAM_TEXT_RULES.maxUnits + " (capital letters count as 2).";
  return "";
}
// Inline CSS that shows text in a Monogram Font option's look-alike web font
// (!important to beat the site-wide font rule in style.css).
function monogramFontStyle(opt) {
  return "font-family:" + opt.css.replace(/'/g, "&#39;") + " !important;font-weight:" + (opt.weight || 400) + ";--mono-scale:" + (opt.size || 1) + ";";
}
// The typed monogram as HTML, with (/) shown as a line break.
function monogramPreviewHtml(text) {
  const t = String(text || "").trim() || "ABC";
  return t.split("(/)").map((line) => line.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]))).join("<br>");
}
// Loads the monogram look-alike fonts the first time they're needed.
function ensureMonogramFonts() {
  if (document.getElementById("monogramFontsCss")) return;
  const link = document.createElement("link");
  link.id = "monogramFontsCss";
  link.rel = "stylesheet";
  link.href = MONOGRAM_FONTS_CSS_URL;
  document.head.appendChild(link);
}

// Recolors a light blue thread picture (the handmade lapel buttonhole
// photos) in the browser: blue pixels take the thread color `hex` with
// their own shading (or keep their blue when hex is null), and when `bgSrc`
// is given the white cloth around the stitching becomes that fabric photo,
// like the monogram colors shown on the customer's fabric.
const THREAD_TINT_CACHE = {};
function tintThreadImg(imgEl, src, hex, bgSrc) {
  if (!imgEl || !src) return;
  if (hex && !/^#[0-9a-f]{6}$/i.test(hex)) hex = null;
  if (!hex && !bgSrc) return;
  const key = src + "|" + (hex || "") + "|" + (bgSrc || "");
  imgEl.dataset.tint = key;
  if (THREAD_TINT_CACHE[key]) { imgEl.src = THREAD_TINT_CACHE[key]; return; }
  const load = (u) => new Promise((res, rej) => { const im = new Image(); im.onload = () => res(im); im.onerror = rej; im.src = u; });
  Promise.all([load(src), bgSrc ? load(bgSrc) : null]).then(([im, bg]) => {
    const c = document.createElement("canvas");
    const w = (c.width = im.naturalWidth), h = (c.height = im.naturalHeight);
    const ctx = c.getContext("2d");
    let bgPx = null;
    if (bg) {
      // Middle of the fabric photo (past its pinked edge) filling the square.
      const sc = 1.7 * Math.max(w / bg.naturalWidth, h / bg.naturalHeight);
      const bw = bg.naturalWidth * sc, bh = bg.naturalHeight * sc;
      ctx.drawImage(bg, (w - bw) / 2, (h - bh) / 2, bw, bh);
      bgPx = ctx.getImageData(0, 0, w, h).data;
    }
    ctx.drawImage(im, 0, 0);
    const data = ctx.getImageData(0, 0, w, h);
    const px = data.data;
    const tr = hex ? parseInt(hex.slice(1, 3), 16) : 0, tg = hex ? parseInt(hex.slice(3, 5), 16) : 0, tb = hex ? parseInt(hex.slice(5, 7), 16) : 0;
    // The thread in the photos is about #6fa8dc (brightness 220).
    for (let i = 0; i < px.length; i += 4) {
      const r = px[i], g = px[i + 1], b = px[i + 2];
      const mx = Math.max(r, g, b), mn = Math.min(r, g, b);
      const blue = mx && b >= r && b >= g;
      const m = blue ? Math.max(0, Math.min(1, ((mx - mn) / mx - 0.07) / 0.25)) : 0;
      let nr = r, ng = g, nb = b;
      if (m && hex) {
        const shade = Math.min(1.15, mx / 220);
        nr = Math.min(255, tr * shade); ng = Math.min(255, tg * shade); nb = Math.min(255, tb * shade);
      }
      let br, bgc, bb;
      if (bgPx) { br = bgPx[i]; bgc = bgPx[i + 1]; bb = bgPx[i + 2]; }
      else { const gray = (r + g + b) / 3; br = bgc = bb = m ? gray : r; if (!m) { bgc = g; bb = b; } }
      px[i] = Math.round(br * (1 - m) + nr * m);
      px[i + 1] = Math.round(bgc * (1 - m) + ng * m);
      px[i + 2] = Math.round(bb * (1 - m) + nb * m);
    }
    ctx.putImageData(data, 0, 0);
    const url = c.toDataURL("image/jpeg", 0.9);
    THREAD_TINT_CACHE[key] = url;
    if (imgEl.dataset.tint === key) imgEl.src = url;
  }).catch(() => { /* keep the plain picture */ });
}

function createDesigner(catalog, ids, sameAsResolvers, groups) {
  // sameAsResolvers (optional): { categoryKey: () => "currently selected value elsewhere" }.
  // For any category listed here, an extra "Same as ___" card is added so the
  // customer can link that choice to a value picked in another designer (used
  // for "pants fabric = same as jacket fabric"). The link stays live: if the
  // source value changes later, this category's displayed/saved value follows
  // it automatically, since we only ever store a marker, not a copy.
  sameAsResolvers = sameAsResolvers || {};
  // Kept so setSameAsEnabled() can switch the "Same as ___" cards off (pants
  // ordered without a jacket have nothing to be the same as) and back on.
  const allSameAsResolvers = sameAsResolvers;
  // groups (optional): [{label, keys}] -- clusters this catalog's categories
  // under labeled headings in the tab list (see JACKET_CATALOG_GROUPS /
  // PANTS_CATALOG_GROUPS in catalog.js) instead of one long flat list. When
  // omitted, every category is still offered, just without section headings.
  // Customer-supplied photos (data URLs, already downsized), keyed by category
  // -- currently just the lining. Kept in memory; main.js also mirrors them
  // into sessionStorage separately from the draft (see saveDraft).
  const customPhotos = {};
  // Free-text answers (e.g. the monogram) for categories with a `textInput`.
  const customTexts = {};
  function textMissing(k) {
    const ti = catalog[k] && catalog[k].textInput;
    if (!ti || !order[k] || order[k] === ti.skipWhen) return false;
    const t = String(customTexts[k] || "").trim();
    return !t || (k === "monogram" && (!!monogramTextProblem(t) || fontMissing()));
  }
  // The Monogram Font is picked on the monogram step itself (its
  // `inlineWith`), so that step isn't finished until a font is chosen.
  function fontMissing() {
    const f = catalog.monogramFont;
    return !!(f && f.inlineWith === "monogram" && isApplicable("monogramFont") && !order.monogramFont);
  }
  function textShown(k) {
    const ti = catalog[k] && catalog[k].textInput;
    const t = String(customTexts[k] || "").trim();
    return ti && order[k] && order[k] !== ti.skipWhen && t ? t : "";
  }
  function uploadOptionFor(key) {
    return ((catalog[key] && catalog[key].options) || []).find((o) => o.uploadPhoto) || null;
  }
  function selectedIsUpload(key) {
    const u = uploadOptionFor(key);
    return !!u && order[key] === u.name;
  }
  // Opens a file chooser, downsizes the chosen image (max 1400px, JPEG) and
  // hands it back via done(). Any problem just shows a short message.
  // One file input kept in the page: iPhone Safari can drop the picker's
  // "change" event when the input isn't attached (it gets thrown away while
  // the picker is open, more often on the heavy full preview page), so the
  // photo never arrived (Daniel 2026-12-09: "Upload pic doesn't work on
  // full preview mode"). Same fix as photo-suit.js (PR #373).
  function liningFileInput() {
    let input = document.getElementById("liningFileInput");
    if (!input) {
      input = document.createElement("input");
      input.id = "liningFileInput";
      input.type = "file";
      input.accept = "image/*";
      input.tabIndex = -1;
      input.setAttribute("aria-hidden", "true");
      input.style.cssText = "position:fixed;left:-9999px;top:0;width:1px;height:1px;opacity:0;";
      document.body.appendChild(input);
    }
    return input;
  }
  function pickLiningPhoto(key, done) {
    const input = liningFileInput();
    input.value = "";
    input.onchange = () => {
      const file = input.files && input.files[0];
      input.onchange = null;
      if (!file) return;
      if (!/^image\//.test(file.type)) { alert("Please choose an image file (JPG or PNG)."); return; }
      if (file.size > 25 * 1024 * 1024) { alert("That photo is too large \u2014 please choose one under 25 MB."); return; }
      const reader = new FileReader();
      reader.onerror = () => alert("Sorry, that photo couldn't be read. Please try another.");
      reader.onload = () => {
        const img = new Image();
        img.onerror = () => alert("Sorry, that photo couldn't be opened. Please try a JPG or PNG.");
        img.onload = () => {
          const max = 1400;
          const scale = Math.min(1, max / Math.max(img.naturalWidth, img.naturalHeight));
          const c = document.createElement("canvas");
          c.width = Math.max(1, Math.round(img.naturalWidth * scale));
          c.height = Math.max(1, Math.round(img.naturalHeight * scale));
          const g = c.getContext("2d");
          g.fillStyle = "#fff";
          g.fillRect(0, 0, c.width, c.height);
          g.drawImage(img, 0, 0, c.width, c.height);
          customPhotos[key] = c.toDataURL("image/jpeg", 0.82);
          done();
        };
        img.src = reader.result;
      };
      reader.readAsDataURL(file);
    };
    input.click();
  }
  function sameAsSentinel(key) { return "__same_as__" + key; }
  function isSameAs(key) { return !!sameAsResolvers[key] && order[key] === sameAsSentinel(key); }
  // The real, storable value for a category -- resolves the "same as" marker
  // to whatever the linked source is currently set to. Used anywhere this
  // selection leaves the designer (order summary text, the database row).
  function resolvedValue(key) {
    if (isSameAs(key)) return sameAsResolvers[key]() || order[key];
    return order[key];
  }
  // Maps a stored option value (the original code, e.g. "C1750") back to its
  // customer-facing display name (e.g. "Deep Cornflower Blue") for a given
  // category, when that category defines one. Categories without a
  // displayName (everything except the color-family thread categories) just
  // fall back to their existing name, which was already customer-facing.
  // QA "Raw Codes" toggle: true for Fabric and the thread color categories
  // (seam thread, buttonhole thread, monogram thread), so their real
  // factory codes (e.g. "C8989") show instead of the friendly names.
  function showRawCode(key) {
    if (!qaShowRawFabricNames) return false;
    if (key === "fabric") return true;
    const c = catalog[key];
    return !!(c && c.colorFamilies && QA_RAW_THREAD_FAMILIES.indexOf(c.colorFamilies) !== -1);
  }
  function friendlyName(key, name) {
    // QA-only escape hatch: see qaShowRawFabricNames above -- Fabric and thread colors only,
    // every other category keeps showing its normal displayName.
    if (showRawCode(key)) return name;
    const opts = (catalog[key] && catalog[key].options) || [];
    const opt = opts.find((o) => o.name === name);
    // A "match the fabric" choice stays just that -- the factory does the
    // matching, so we never resolve it to a specific thread/button/lining.
    if (opt && opt.pattern) return (opt.displayName || opt.name) + " (" + opt.pattern + ")";
    return (opt && opt.displayName) || name;
  }

  // Resolves this same garment's currently selected Fabric option (handling
  // "Same as Jacket" on pants fabric via resolvedValue). Returns null when
  // there's no fabric category or nothing picked yet.
  function resolveFabricOption() {
    const fabricCat = catalog.fabric;
    if (!fabricCat) return null;
    const val = resolvedValue("fabric");
    if (!val) return null;
    return fabricCat.options.find((o) => o.name === val) || null;
  }

  function hexToRgb(hex) {
    const h = (hex || "").replace("#", "");
    return [
      parseInt(h.substring(0, 2), 16),
      parseInt(h.substring(2, 4), 16),
      parseInt(h.substring(4, 6), 16),
    ];
  }
  function rgbToHex(rgb) {
    return (
      "#" +
      rgb
        .map((v) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, "0"))
        .join("")
    );
  }
  // Blends hex toward towardHex by amt (0 = hex unchanged, 1 = towardHex).
  function mixHex(hex, towardHex, amt) {
    const a = hexToRgb(hex);
    const b = hexToRgb(towardHex);
    return rgbToHex(a.map((v, i) => v + (b[i] - v) * amt));
  }
  // The swatch for the "Match Fabric Color" / "Best Match to Fabric" /
  // lining "Match Fabric" cards IN THE PICKER GRID ONLY: a soft gradient of
  // the selected fabric's own color -- roughly the tone that will be used,
  // not an exact color, so it never reveals the exact thread/button the
  // nearest-color match (resolveBestMatchOption, used for the order
  // summary/production text below) would pick. The light end only moves a
  // little toward white so a dark fabric still reads as its own shade
  // rather than a generic gray. Returns null if there's no hex to build from.
  function fabricSwatchCss(hex) {
    if (!hex) return null;
    const light = mixHex(hex, "#ffffff", 0.18);
    const dark = mixHex(hex, "#000000", 0.3);
    return "linear-gradient(135deg, " + light + " 0%, " + hex + " 50%, " + dark + " 100%)";
  }

  // For a "Match Fabric Color" / "Best Match to Fabric" card (see
  // matchesFabric in catalog.js), finds the actual color option in this
  // category (a real thread color or button color, by its own hex) closest
  // to the currently selected fabric's color -- so the customer sees exactly
  // which color will be auto-selected, not just the fabric being matched.
  // Returns null until a fabric is picked, or if nothing in the category has
  // a hex to compare against.
  function resolveBestMatchOption(cat) {
    const fabricOpt = resolveFabricOption();
    if (!fabricOpt || !fabricOpt.hex) return null;
    const candidates = ((cat && cat.options) || []).filter((o) => o.hex && !o.matchesFabric);
    if (!candidates.length) return null;
    const target = hexToRgb(fabricOpt.hex);
    let best = null;
    let bestDist = Infinity;
    candidates.forEach((o) => {
      const rgb = hexToRgb(o.hex);
      const dist =
        (rgb[0] - target[0]) * (rgb[0] - target[0]) +
        (rgb[1] - target[1]) * (rgb[1] - target[1]) +
        (rgb[2] - target[2]) * (rgb[2] - target[2]);
      if (dist < bestDist) {
        bestDist = dist;
        best = o;
      }
    });
    return best;
  }

  // Like resolvedValue, but for on-screen display only -- adds a "(same as
  // jacket)" note so it's clear this value is linked, not independently
  // chosen, and shows the friendly color name rather than the raw code (the
  // raw code is still what's actually stored and submitted -- see
  // resolvedValue/buildRow/getSelections above, which are untouched).
  function displayValue(key) {
    if (isSameAs(key)) {
      const resolved = sameAsResolvers[key]();
      return resolved ? friendlyName(key, resolved) + (catalog[key].sameAsLabel ? " (matches jacket)" : " (same as jacket)") : (catalog[key].sameAsLabel || "Same as Jacket");
    }
    if (!order[key]) return order[key];
    const shownText = textShown(key);
    return friendlyName(key, order[key]) + (shownText ? " \u2014 \u201c" + shownText + "\u201d" : "");
  }

  // A category can carry `requiresOtherThan: { key, value }` (see e.g.
  // monogramThreadColor in catalog.js) so it's only offered/required when
  // another category on this SAME garment is set to something other than
  // that value -- used to hide "Monogram Thread Color" entirely unless a
  // real monogram placement has been chosen.
  //
  // A category can also carry `requiresEquals: { key, value }` (see
  // feltColor in catalog.js) for the opposite shape of dependency -- only
  // offered/required when another category on this same garment is set to
  // one SPECIFIC value, not merely "anything but a default". Used to hide
  // "Felt Color" unless Felt Under Collar is specifically set to
  // "Customer-Appointed Felt" (its other two options, "Match Felt
  // Undercollar" and "Fabric Under the Collar", have no separate color to
  // pick).
  // Options a category offers right now. A category can carry
  // `allowedBySelection: { otherKey: { "Value": ["option name", ...] } }`:
  // while otherKey is set to "Value", only the listed options are offered
  // (e.g. Shawl collar -> only the shawl lapel buttonhole or no buttonhole).
  // A preset suit (see CLASSIC_SUIT_PRESET in catalog.js) limits which
  // questions are asked and which options they offer, and fills in the rest.
  // null = the normal, fully custom designer.
  let preset = null;
  function presetAllows(key, o) {
    const list = preset && preset.allowed && preset.allowed[key];
    return !list || list.indexOf(o.name) !== -1;
  }
  // Writes the preset's fixed answers (including any that depend on a pick,
  // e.g. the Shawl lapel's own buttonhole) over the current selections.
  function applyPresetFixed() {
    if (!preset) return;
    Object.keys(preset.fixed || {}).forEach((k) => { if (catalog[k]) order[k] = preset.fixed[k]; });
    const bySel = preset.fixedBySelection || {};
    Object.keys(bySel).forEach((dep) => {
      const extra = bySel[dep][order[dep]];
      if (extra) Object.keys(extra).forEach((k) => { if (catalog[k]) order[k] = extra[k]; });
    });
  }
  // Questions shown in the wizard: every applicable one, or only the
  // preset's own steps while a preset is loaded.
  function isShown(key) {
    // A step picked inside another step (Monogram Font, on the monogram
    // step) has no tab or wizard step of its own.
    if (catalog[key].inlineWith) return false;
    if (fixedBySelectionValue(key)) return false;
    if (onlyAllowedValue(key)) return false;
    return isApplicable(key) && (!preset || preset.steps.indexOf(key) !== -1);
  }
  function fixedBySelectionValue(key) {
    const by = catalog[key].fixedBySelection;
    if (!by) return null;
    for (const dep of Object.keys(by)) {
      if (by[dep][order[dep]]) return by[dep][order[dep]];
    }
    return null;
  }
  // A step that the other picks leave with a single possible answer (e.g.
  // Lapel Buttonhole on a Shawl, Diamond or Arc lapel: only "No Buttonhole")
  // isn't asked at all: that answer is filled in and the step is skipped
  // (Daniel, 2026-11-04: don't even show a conflicting option).
  function onlyAllowedValue(key) {
    const cat = catalog[key];
    if (!cat || !cat.options || !(cat.allowedBySelection || cat.options.some((o) => o.onlyWhen || o.hiddenWhen))) return null;
    const list = allowedOptions(key);
    return list.length === 1 && list.length < cat.options.length ? list[0].name : null;
  }
  function allowedOptions(key) {
    const cat = catalog[key];
    const rules = cat.allowedBySelection;
    // An option can carry `imgBySelection: { otherKey: { "Value": img } }` to
    // show a different drawing while otherKey is set to "Value".
    const withImg = (o) => {
      let out = o;
      if (o.imgBySelection) {
        for (const dep of Object.keys(o.imgBySelection)) {
          const alt = o.imgBySelection[dep][order[dep]];
          if (alt) { out = Object.assign({}, out, { img: alt }); break; }
        }
      }
      if (o.displayNameBySelection) {
        for (const dep of Object.keys(o.displayNameBySelection)) {
          const alt = o.displayNameBySelection[dep][order[dep]];
          if (alt) { out = Object.assign({}, out, { displayName: alt }); break; }
        }
      }
      return out;
    };
    // An option can carry `onlyWhen: { otherKey: ["Value", ...] }` to be
    // offered only while otherKey is set to one of those values (e.g. the
    // shawl/diamond lapel buttonhole is hidden under Notch or Peak).
    // `hiddenWhen` is the reverse: hidden while otherKey is set to one of
    // those values (e.g. Notch lapel on a double breasted front).
    // resolvedValue: pants fabric "same as jacket" counts as the jacket's
    // fabric (belt loops hidden on thick flannel, 2026-11-16).
    const shownNow = (o) =>
      (!o.onlyWhen || Object.keys(o.onlyWhen).every((dep) => o.onlyWhen[dep].indexOf(resolvedValue(dep)) !== -1)) &&
      (!o.hiddenWhen || Object.keys(o.hiddenWhen).every((dep) => o.hiddenWhen[dep].indexOf(resolvedValue(dep)) === -1));
    if (!rules) return cat.options.filter(shownNow).filter((o) => presetAllows(key, o)).map(withImg);
    const lists = Object.keys(rules).map((dep) => rules[dep][order[dep]]).filter(Boolean);
    const allowed = cat.options
      .filter(shownNow)
      .filter((o) => presetAllows(key, o))
      .filter((o) => lists.every((list) => list.indexOf(o.name) !== -1));
    // The allowed list's own order wins (e.g. Shawl -> "No Lapel Buttonhole"
    // shown first).
    if (lists.length) allowed.sort((a, b) => lists[0].indexOf(a.name) - lists[0].indexOf(b.name));
    return allowed.map(withImg);
  }
  // Drops a previously chosen value that the current choices no longer allow
  // (e.g. a lapel buttonhole picked earlier, then the collar changed to Shawl),
  // so the customer is asked again instead of keeping an invalid combination.
  function reconcileSelections() {
    applyPresetFixed();
    // A "Match Jacket" pick whose jacket choice no longer has a match here
    // is asked again.
    keys.forEach((k) => { if (catalog[k].sameAsOptional && isSameAs(k) && !sameAsResolvers[k]()) order[k] = null; });
    // A catalog `preselect` fills an empty answer; the customer can change it.
    keys.forEach((k) => { if (catalog[k].preselect && !order[k]) order[k] = catalog[k].preselect; });
    fillInlineDefaults();
    // `fixedBySelection: { otherKey: { value: name } }`: that pick sets this
    // step itself and the step is skipped (a Diamond Lapel is always 8 cm).
    keys.forEach((k) => {
      const v = fixedBySelectionValue(k) || onlyAllowedValue(k);
      if (v) order[k] = v;
    });
    keys.forEach((k) => {
      const cat = catalog[k];
      if ((cat.allowedBySelection || (cat.options || []).some((o) => o.onlyWhen || o.hiddenWhen) || (preset && preset.allowed && preset.allowed[k])) && order[k] && !isSameAs(k) && !allowedOptions(k).some((o) => o.name === order[k])) {
        // An option with `replaceWith` moves to that option instead of
        // asking again (Notch -> Peak once the front is double breasted).
        // It can list several; the first one still allowed wins.
        const was = (cat.options || []).find((o) => o.name === order[k]);
        const swaps = [].concat((was && was.replaceWith) || []);
        order[k] = swaps.find((sw) => allowedOptions(k).some((o) => o.name === sw)) || null;
      }
      if (cat.retiredOptions && cat.retiredOptions.indexOf(order[k]) !== -1) order[k] = null;
      // The lining catalog was replaced outright (Oct 2026): a saved draft or
      // cart pointing at a lining that no longer exists asks again.
      if (k === "lining" && order[k] && !isSameAs(k) && !(cat.options || []).some((o) => o.name === order[k])) order[k] = null;
      // "Upload Your Own Photo" with no photo behind it (e.g. a restored draft
      // whose photo is gone) can't be ordered -- ask again.
      if (order[k] && selectedIsUpload(k) && !customPhotos[k]) order[k] = null;
    });
  }

  function isApplicable(key) {
    const cat = catalog[key];
    const req = cat.requiresOtherThan;
    if (req) {
      const v = order[req.key];
      if (!(!!v && v !== req.value)) return false;
    }
    const reqEq = cat.requiresEquals;
    if (reqEq && order[reqEq.key] !== reqEq.value) return false;
    // `hiddenWhenEquals: { key, value }`: dropped while another category is
    // set to that value, or one of a list of values (e.g. no Lining step on
    // an unlined jacket, no vest lapel buttonhole on a V-Neck).
    const hidEq = cat.hiddenWhenEquals;
    if (hidEq && [].concat(hidEq.value).indexOf(order[hidEq.key]) !== -1) return false;
    // `hiddenWhenOnlyOption: { key, value }`: dropped while the other
    // category's only allowed choice is that value (e.g. no Lapel Buttonhole
    // Color on a Shawl, where the only lapel buttonhole is "No").
    const onlyOpt = cat.hiddenWhenOnlyOption;
    if (onlyOpt && catalog[onlyOpt.key]) {
      const allowed = allowedOptions(onlyOpt.key);
      if (allowed.length && allowed.every((o) => o.name === onlyOpt.value)) return false;
    }
    return true;
  }

  // Which family (e.g. "Blue") a given selected option name belongs to, for
  // a colorFamilies category -- used to jump straight to the right shade
  // grid when re-opening a tab that already has a selection, instead of
  // always starting back at the family picker.
  function familyForOptionName(cat, name) {
    if (!cat.colorFamilies || !name) return null;
    for (const fam of cat.colorFamilies) {
      if (fam.options.some((o) => o.name === name)) return fam.name;
    }
    return null;
  }
  // Per-category "which family is currently expanded" browsing state for
  // colorFamilies categories. null means "show the family picker"; this is
  // purely transient UI state, never saved with the order.
  const familyBrowse = {};
  // For chooseOtherColor categories: false = show the Match / Choose Other
  // Color pair, true = show the color families. Transient UI state only.
  const otherColorBrowse = {};

  // With groups given, the flat "keys" order (used for advancing tab-to-tab,
  // completeness checks, everything) follows the grouped order rather than
  // however the catalog object happens to enumerate -- that's what actually
  // clusters related categories together in the flow, not just visually.
  const keys = groups ? groups.reduce((acc, g) => acc.concat(g.keys), []) : Object.keys(catalog);
  const order = {};
  keys.forEach((k) => { order[k] = null; });
  let activeTab = keys[0];

  const tabsEl = document.getElementById(ids.tabs);
  const optionsEl = document.getElementById(ids.options);
  // Interactive jacket (jacket-studio.js): while one of its panels is open,
  // this very options element is moved into that panel, so the jacket's
  // panel shows the designer's own cards for a question -- same pickers,
  // same selections. embedHost is that panel's scroll box (null = the
  // options are in their normal place in the step-by-step designer).
  // embedQuiet: picks made on the homepage jacket don't flip the page into
  // "designing" mode (that would hide the homepage under the customer).
  let embedHost = null;
  let embedQuiet = false;
  const optionsHomeMarker = document.createComment("options home");
  optionsEl.parentNode.insertBefore(optionsHomeMarker, optionsEl.nextSibling);
  // Called after any change to the selections (see renderSummary).
  const changeListeners = [];
  // Set by the interactive jacket: a Review sheet row opens that question
  // on the jacket instead of in the step-by-step designer.
  let reviewRowHandler = null;
  const summaryRowsEl = document.getElementById(ids.summaryRows);
  // The tab strip's own hint line (see index.html -- a plain <p
  // class="tabs-hint"> right after the tabs div) isn't tracked by any id;
  // it's always tabsEl's very next sibling, so this is the one stable way
  // to reach it for either designer instance without adding new ids.
  const tabsHintEl = tabsEl.nextElementSibling;

  // Collapses (zero-height, mobile only -- see .tabs-collapsed in
  // style.css) the category tab strip and its swipe hint once a customer
  // has drilled all the way into a specific color family's actual shade
  // grid, where switching categories isn't the point and every family can
  // hold dozens of shades. renderOptions() resets this to expanded before
  // dispatching to whichever category renderer is active, so only the two
  // leaf-level shade-grid branches (in renderColorFamilyOptions and
  // renderPatternTypeOptions) need to call this with true.
  function setTabsCollapsedOnMobile(collapsed) {
    tabsEl.classList.toggle("tabs-collapsed", collapsed);
    if (tabsHintEl) tabsHintEl.classList.toggle("tabs-collapsed", collapsed);
  }
  // On mobile, .tabs is itself position:sticky (pinned right under the nav/
  // process bars once you scroll past it -- see style.css) so that the
  // category strip stays reachable no matter how deep into a long option
  // grid you've scrolled. That's exactly what makes tabsEl.getBoundingClientRect()
  // useless as a "how far down are we scrolled?" probe: once pinned, its top
  // sits at the same small sticky offset whether you're 50px or 5000px into
  // the grid below it. Using it to compute a "scroll back up" target (below)
  // was computing a near-zero move (target basically equal to the current
  // scroll position already), which skipped the real scroll-up and left the
  // page still scrolled deep when the options grid was swapped out for a
  // shorter one -- forcing the browser to clamp the scroll position into
  // whatever now-shorter content that same scrollY fell inside of (often the
  // "Your Suit" summary at the bottom of the grid), well past the next
  // category tab it should have landed on. designerGridEl is .tabs's own
  // parent (#designerGrid / #pantsGrid) -- a plain, non-sticky container
  // whose rect actually reflects true scroll depth -- so it's used instead
  // wherever the code needs to know or restore "the top of this step".
  const designerGridEl = tabsEl.parentElement;

  // ---- Step-by-step ("one question per screen") chrome ----------------
  // The category tab strip and the long summary list are hidden by CSS (they
  // stay in the DOM -- every existing helper still reads them). What the
  // customer sees instead: a thin progress bar (one segment per question),
  // "Step 3 of 14 / group name", the question's own heading + cards, and a
  // Back / Next bar. "Review" opens a sheet with the full summary, total and
  // the real Continue button.
  const wizHead = document.createElement("div");
  wizHead.className = "wiz-head";
  designerGridEl.insertBefore(wizHead, optionsEl);
  const wizBar = document.createElement("div");
  wizBar.className = "wiz-bar";
  designerGridEl.appendChild(wizBar);
  const wizSummaryEl = designerGridEl.querySelector(".summary");
  const wizPriceEl = wizSummaryEl ? wizSummaryEl.querySelector(".summary-total b") : null;
  let wizSheetEl = null;

  // The fabric-cloth graphic lives only inside the step's box: same left/width
  // as the swatch column, from the bottom of the sticky step bar down to the
  // top of the Back / price / Next bar (nothing behind or below that bar).
  let fabricBgRaf = 0;
  function syncFabricBg() {
    const sec = designerGridEl.closest(".designer");
    // Hidden page (2026-11-01, speed): no layout reads while the designer
    // isn't on screen -- this also runs on a timer.
    if (!sec || !sec.classList.contains("fabric-step") || !sec.classList.contains("active")) return;
    const box = designerGridEl.getBoundingClientRect();
    const proc = document.querySelector(".process");
    let top = proc ? Math.max(proc.getBoundingClientRect().bottom, 0) : 0;
    // Start the graphic at the selections (first section heading / card grid),
    // not behind the step header, title and tagline.
    const selStart = optionsEl.querySelector(".opt-section-divider, .fabric-pattern-heading, .opt-grid");
    if (selStart) top = Math.max(top, selStart.getBoundingClientRect().top);
    const bottom = Math.min(wizBar.getBoundingClientRect().top, window.innerHeight);
    sec.style.setProperty("--fbg-left", box.left + "px");
    sec.style.setProperty("--fbg-width", box.width + "px");
    sec.style.setProperty("--fbg-top", top + "px");
    sec.style.setProperty("--fbg-height", Math.max(bottom - top, 0) + "px");
  }
  function syncFabricBgSoon() {
    if (fabricBgRaf) return;
    fabricBgRaf = requestAnimationFrame(() => { fabricBgRaf = 0; syncFabricBg(); });
  }
  window.addEventListener("scroll", syncFabricBgSoon, { passive: true });
  window.addEventListener("resize", syncFabricBgSoon);
  setInterval(syncFabricBg, 300); // catches the step first appearing / layout shifts

  // "More options" hint: on steps with more cards than fit on screen, a small
  // pill sits just above the Back / price / Next bar (and the cards fade into
  // the bar) so customers know they can scroll for more -- only on steps with
  // plenty more to see. It goes away as soon as the customer starts scrolling
  // that page, and comes back only on the next page of cards. Only a class is
  // toggled -- the bar's children are never rebuilt (see the iPhone Safari
  // note in renderWizard).
  // Full preview (Daniel 2026-12-31: "show more options where applicable in
  // preview mode"; "show to scroll"): "Scroll for more" instead of "More
  // options", on every step with a choice out of sight.
  // On phones the choices are a swipe row (arrow right) or a list scrolling in
  // its own area (arrow down); the words get their own line above the bar
  // (.more-line), so they never cover a card, and stay until the last choice
  // is in view.
  const MORE_HINT_MIN_HIDDEN = 6;
  let moreHintGo = null; // what a tap does in the full preview on phones
  function stageMoreHint() {
    moreHintGo = null;
    if (!stageOnNow() || !window.matchMedia("(max-width:899px)").matches) return null;
    const row = stageRow();
    if (row) {
      const left = row.scrollWidth - row.clientWidth - row.scrollLeft;
      moreHintGo = () => slideRowTo(row, row.scrollLeft + row.clientWidth - 28, true);
      if (left > 6) return { line: true, show: true, side: true };
      // This row is at its end; a second row may still sit below it.
      if (optionsEl.scrollHeight - optionsEl.clientHeight <= 24) return { line: row.scrollWidth - row.clientWidth > 6, show: false, side: true };
    }
    const left = optionsEl.scrollHeight - optionsEl.clientHeight - optionsEl.scrollTop;
    moreHintGo = () => optionsEl.scrollBy({ top: Math.round(optionsEl.clientHeight * 0.8), behavior: "smooth" });
    return { line: optionsEl.scrollHeight - optionsEl.clientHeight > 24, show: left > 24, side: false };
  }
  let moreHintFirstCard = null; // first card of the page the hint belongs to
  let moreHintStartY = 0;       // scroll position when that page appeared
  let moreHintSince = 0;        // when that page appeared
  let moreHintDismissed = false;
  function syncMoreHint() {
    const more = wizBar.querySelector(".wiz-more");
    if (!more) return;
    // Designer not on screen: skip (this runs on a timer; 2026-11-01 speed).
    const secEl = designerGridEl.closest(".step");
    if (secEl && !secEl.classList.contains("active")) return;
    const staged = stageMoreHint();
    wizBar.classList.toggle("more-line", !!(staged && staged.line));
    const arrow = staged && staged.side ? "\u2192" : "\u2193";
    const arrowEl = more.querySelector("span");
    if (arrowEl.textContent !== arrow) arrowEl.textContent = arrow;
    more.classList.toggle("side", !!(staged && staged.side));
    if (staged) { wizBar.classList.toggle("has-more", staged.line && staged.show); return; }
    const cards = optionsEl.querySelectorAll(".opt-card");
    if (cards[0] !== moreHintFirstCard) {
      // A new page of cards: start fresh.
      moreHintFirstCard = cards[0] || null;
      moreHintStartY = window.scrollY;
      moreHintSince = Date.now();
      moreHintDismissed = false;
    } else if (!moreHintDismissed) {
      // The page's own scroll-to-top can still be settling just after it
      // appears; don't count that as the customer scrolling.
      if (Date.now() - moreHintSince < 700) moreHintStartY = window.scrollY;
      else if (Math.abs(window.scrollY - moreHintStartY) > 24) moreHintDismissed = true;
    }
    // Only worth pointing out when a lot is hidden (Daniel: not for a row or
    // two) -- at least MORE_HINT_MIN_HIDDEN cards still mostly below the bar.
    const barTop = Math.min(wizBar.getBoundingClientRect().top, window.innerHeight);
    let hidden = 0;
    const least = stageOnNow() ? 1 : MORE_HINT_MIN_HIDDEN;
    for (let i = cards.length - 1; i >= 0 && hidden < least; i--) {
      const r = cards[i].getBoundingClientRect();
      if (r.height > 0 && r.top + r.height * 0.5 > barTop) hidden++;
      else break;
    }
    const show = !moreHintDismissed && hidden >= least;
    if (wizBar.classList.contains("has-more") !== show) wizBar.classList.toggle("has-more", show);
  }
  let moreHintRaf = 0;
  function syncMoreHintSoon() {
    if (moreHintRaf) return;
    moreHintRaf = requestAnimationFrame(() => { moreHintRaf = 0; syncMoreHint(); });
  }
  window.addEventListener("scroll", syncMoreHintSoon, { passive: true });
  window.addEventListener("resize", syncMoreHintSoon);
  setInterval(syncMoreHint, 300); // catches a new step's cards appearing

  function wizList() { return keys.filter(isShown); }
  function wizGroupLabel(key) {
    if (!groups) return "";
    const g = groups.find((x) => x.keys.indexOf(key) !== -1);
    return g ? g.label : "";
  }
  // Index of the furthest step a customer may jump to from the progress
  // bar or the Review sheet: the current step, or the first unanswered one
  // if that's further (e.g. after going Back to change something).
  function wizReachIndex(list, idx) {
    if (currentIsAdmin) return list.length - 1;
    const firstOpen = list.findIndex((k) => !order[k] || textMissing(k));
    return firstOpen === -1 ? list.length - 1 : Math.max(idx, firstOpen);
  }
  function wizCanReach(key) {
    const list = wizList();
    const i = list.indexOf(key);
    return i !== -1 && i <= wizReachIndex(list, Math.max(list.indexOf(activeTab), 0));
  }
  function wizEsc(t) { return String(t).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/"/g, "&quot;"); }

  function wizGoBack() {
    cancelAutoAdvance();
    // Inside a color's shades (or any inner page of a color step), Back
    // returns to that step's first page -- all the colors -- before it ever
    // goes to the previous step.
    const innerPage =
      (familyBrowse[activeTab] != null) || otherColorBrowse[activeTab] === true ||
      (patternBrowse[activeTab] != null) || (patternFamilyBrowse[activeTab] != null);
    if (innerPage) {
      familyBrowse[activeTab] = null;
      otherColorBrowse[activeTab] = false;
      patternBrowse[activeTab] = null;
      patternFamilyBrowse[activeTab] = null;
      scrollToTopThenSwap(() => { renderOptions(); renderWizard(); });
      return;
    }
    const list = wizList();
    const i = list.indexOf(activeTab);
    if (i > 0) { switchTab(list[i - 1]); return; }
    const backBtn = document.getElementById("backToJacketBtn");
    if (ids.continueBtn === "continuePantsBtn" && backBtn) backBtn.click();
    const vestBack = document.getElementById("backFromVestBtn");
    if (ids.continueBtn === "continueVestBtn" && vestBack) vestBack.click();
  }
  function wizGoNext() {
    const list = wizList();
    const i = list.indexOf(activeTab);
    if (i < list.length - 1) switchTab(list[i + 1]);
    else openReview();
  }

  // Full preview on phones: the choices are one swipe row. Its two arrows sit
  // beside the step's title; steps with groups ("Single Breasted / Double
  // Breasted") get a slim line of group names above the row to jump there. The picked card slides to the middle (Daniel
  // 2026-12-26: "awkward, not centered and not easy to see and select").
  let rowNavEl = null;   // the group names
  let rowArrows = null;  // the two arrows
  let rowNavGrid = null; // the row the line was built for
  let rowStep = null;
  let rowTargets = [];   // { btn, card } per group
  function stageRow() {
    const sec = designerGridEl.closest(".designer");
    const grid = sec && sec.classList.contains("stage-on") ? optionsEl.querySelector(".opt-grid") : null;
    return grid && getComputedStyle(grid).display === "flex" ? grid : null;
  }
  function slideRowTo(grid, left, smooth) {
    const calm = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    grid.scrollTo({ left: Math.max(0, Math.round(left)), behavior: smooth && !calm ? "smooth" : "auto" });
  }
  function cardLeft(grid, card) {
    return card.getBoundingClientRect().left - grid.getBoundingClientRect().left + grid.scrollLeft;
  }
  function centerPicked(smooth) {
    const grid = stageRow();
    const card = grid && grid.querySelector(".opt-card.selected");
    if (card) slideRowTo(grid, cardLeft(grid, card) - (grid.clientWidth - card.offsetWidth) / 2, smooth);
  }
  function buildRowNav(grid) {
    rowNavGrid = grid;
    rowTargets = [];
    rowNavEl = document.createElement("div");
    rowNavEl.className = "row-nav";
    const arrow = (dir, label, path) => {
      const b = document.createElement("button");
      b.type = "button";
      b.className = "row-nav-arrow";
      b.setAttribute("aria-label", label);
      b.innerHTML = '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="' + path + '"/></svg>';
      b.onclick = () => slideRowTo(grid, grid.scrollLeft + dir * (grid.clientWidth - 28), true);
      return b;
    };
    const mid = document.createElement("div");
    mid.className = "row-nav-mid";
    grid.querySelectorAll(".opt-section-divider").forEach((h) => {
      let card = h.nextElementSibling;
      while (card && !card.classList.contains("opt-card")) card = card.nextElementSibling;
      if (!card) return;
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "row-nav-group";
      btn.textContent = h.textContent.replace(/ \(.*\)$/, "");
      btn.onclick = () => slideRowTo(grid, cardLeft(grid, card) - 14, true);
      rowTargets.push({ btn, card });
      mid.appendChild(btn);
    });
    rowNavEl.append(mid);
    rowArrows = document.createElement("span");
    rowArrows.className = "row-arrows";
    rowArrows.append(arrow(-1, "Earlier options", "M15 6l-6 6 6 6"), arrow(1, "More options", "M9 6l6 6-6 6"));
  }
  function syncRowNav() {
    const grid = stageRow();
    const runs = grid && grid.scrollWidth > grid.clientWidth + 6;
    if (!runs) { if (rowNavEl) rowNavEl.hidden = rowArrows.hidden = true; return; }
    if (rowNavGrid !== grid) { if (rowNavEl) { rowNavEl.remove(); rowArrows.remove(); } buildRowNav(grid); }
    if (rowNavEl.nextSibling !== grid) grid.parentNode.insertBefore(rowNavEl, grid);
    const title = optionsEl.querySelector("h3");
    if (title && rowArrows.parentNode !== title) title.appendChild(rowArrows);
    rowNavEl.hidden = !rowTargets.length;
    rowArrows.hidden = false;
    const arrows = rowArrows.querySelectorAll(".row-nav-arrow");
    const end = grid.scrollWidth - grid.clientWidth;
    arrows[0].disabled = grid.scrollLeft < 6;
    arrows[1].disabled = grid.scrollLeft > end - 6;
    if (!rowTargets.length) return;
    // The group whose cards fill the middle of the row is underlined.
    const mid = grid.scrollLeft + grid.clientWidth / 2;
    let cur = rowTargets[0];
    rowTargets.forEach((t) => { if (cardLeft(grid, t.card) <= mid) cur = t; });
    if (cur.btn.classList.contains("on")) return;
    rowTargets.forEach((t) => t.btn.classList.toggle("on", t === cur));
    const box = cur.btn.parentNode;
    box.scrollLeft = cur.btn.offsetLeft - box.offsetLeft - (box.clientWidth - cur.btn.offsetWidth) / 2;
  }
  // After the cards are (re)drawn: a step opens with its answer in the
  // middle; a pick that stays on the step slides there.
  function syncRow() {
    syncRowNav();
    const grid = stageRow();
    if (!grid) return;
    const sameStep = rowStep === activeTab;
    rowStep = activeTab;
    if (!sameStep) optionsEl.scrollTop = 0;
    centerPicked(sameStep);
  }
  // Phones, normal view: every choice of a step on one screen wherever the
  // drawings stay big enough to read (Daniel, 2026-12-27: "make all options
  // fit on one screen wherever possible", "try to keep it categorized too").
  // Tries two to four across (five where there are group headings) and keeps
  // the one with the biggest drawings; small groups stand side by side under
  // their own headings. If the drawings come out too small the step scrolls.
  // Look: option-list.css (.fit-grid).
  const FIT_MIN = 44;
  function fitGrid() {
    const grid = Array.from(optionsEl.children).find((e) => e.classList.contains("opt-grid"));
    if (!grid) return;
    const isFamily = grid.classList.contains("color-family-grid");
    const on = document.documentElement.getAttribute("data-brand") === "scott" && window.innerWidth <= 760 && !stageOnNow() &&
      !grid.classList.contains("fabric-palette-grid") && (isFamily || !optionsEl.classList.contains("color-list")) && grid.offsetParent;
    const items = Array.from(grid.children);
    const cards = items.filter((e) => e.classList.contains("opt-card"));
    if (!on || !cards.length) {
      grid.classList.remove("fit-grid");
      items.forEach((e) => { e.style.gridArea = ""; });
      return;
    }
    grid.classList.add("fit-grid");
    // Groups: a heading and the cards under it.
    const groups = [];
    items.forEach((e) => {
      if (e.classList.contains("opt-section-divider")) { groups.push({ head: e, cards: [] }); return; }
      if (!groups.length) groups.push({ head: null, cards: [] });
      const g = groups[groups.length - 1];
      g.cards.push(e);
      // Under its heading "Flap + Small Slit" only needs "+ Small Slit".
      const name = g.head && e.querySelector(".txt-brief");
      const group = name && [" + ", ", "].find((x) => name.textContent.startsWith(g.head.textContent + x));
      if (group && !name.children.length) {
        const cut = g.head.textContent.length + (group === ", " ? 2 : 1);
        name.innerHTML = '<span class="txt-group">' + wizEsc(name.textContent.slice(0, cut)) + "</span>" + wizEsc(name.textContent.slice(cut));
      }
    });
    const heads = groups.some((g) => g.head);
    const place = (cols) => {
      let row = 1, col = 1; // row: the band's heading line; its cards start below
      groups.forEach((g, at) => {
        const n = g.cards.length;
        if (col > 1 && col - 1 + n > cols) { row += 2; col = 1; }
        // The last group of a row runs on to the edge, a single card with it.
        const next = groups[at + 1];
        const last = n >= cols || !next || col - 1 + n + next.cards.length > cols;
        const span = last ? cols - col + 1 : n;
        if (g.head) { g.head.style.gridArea = row + " / " + col + " / auto / span " + span; g.head.classList.toggle("fit-next", col > 1); }
        g.cards.forEach((c, i) => { c.style.gridArea = (row + 1 + Math.floor(i / cols)) + " / " + (col + (i % cols)) + (last && n === 1 ? " / auto / span " + span : ""); });
        if (n > cols) { row += 1 + Math.ceil(n / cols); col = 1; } else col += n;
      });
    };
    // The screen with the browser's bars showing, so it fits from the start.
    const probe = document.createElement("div");
    probe.style.cssText = "position:fixed;top:0;height:100vh;height:100svh;visibility:hidden";
    document.body.appendChild(probe);
    const screenH = probe.offsetHeight;
    probe.remove();
    let top = 0; // where it rests, not where the step's slide-in has it now
    for (let e = grid; e; e = e.offsetParent) top += e.offsetTop;
    const room = screenH - top - wizBar.offsetHeight - 8;
    const set = (cols, pic) => {
      grid.dataset.cols = cols;
      grid.style.setProperty("--fit-pic", pic + "px");
      if (heads) place(cols);
    };
    let best = { pic: 0 };
    for (let cols = 2; cols <= (heads ? 5 : 4); cols++) {
      if (cols === 3 && cards.length === 4 && !heads) continue; // never three and one
      set(cols, 0);
      const rows = new Set(cards.map((c) => c.offsetTop)).size;
      const wide = Math.min(...cards.map((c) => c.clientWidth)) - 8;
      const isLining = optionsEl.classList.contains("lining-list");
      const pic = Math.floor(Math.min((room - grid.offsetHeight) / rows, isLining ? wide / 1.4 : wide, 150));
      // Linings fill the card's width: the most cloth in view, but never a
      // thin strip of it.
      const score = isLining ? pic * Math.min(wide, pic * 1.6) : pic;
      if (pic > 0 && score > (best.score || 0)) best = { cols: cols, pic: pic, score: score };
    }
    if (best.pic < (isFamily ? 30 : FIT_MIN)) best = heads ? { cols: 5, pic: 58 } : { cols: 3, pic: 96 };
    set(best.cols, best.pic);
  }
  optionsEl.addEventListener("scroll", syncRowNav, true);
  optionsEl.addEventListener("scroll", syncMoreHintSoon, true);
  window.addEventListener("resize", syncRowNav);
  // Also when the step first appears or the phone is turned.
  if (window.ResizeObserver) {
    let fitWidth = 0;
    new ResizeObserver(() => {
      if (optionsEl.offsetWidth === fitWidth) return;
      fitWidth = optionsEl.offsetWidth;
      if (fitWidth) requestAnimationFrame(fitGrid);
    }).observe(optionsEl);
  }
  if (document.fonts && document.fonts.ready) document.fonts.ready.then(fitGrid);
  if (window.MutationObserver) {
    new MutationObserver((list) => {
      // Skip the change made by adding the arrow line itself.
      const own = list.every((m) => [...m.addedNodes, ...m.removedNodes].every((n) => n === rowNavEl || (n.classList && n.classList.contains("row-nav"))));
      if (own) return;
      syncRow();
      fitGrid();
      requestAnimationFrame(fitGrid); // once the lines above have settled
    }).observe(optionsEl, { childList: true });
  }

  function renderWizard() {
    const list = wizList();
    const idx = Math.max(list.indexOf(activeTab), 0);
    const atFirst = idx === 0;
    const atLast = idx === list.length - 1;
    const isPantsDesigner = ids.continueBtn === "continuePantsBtn";
    const group = wizGroupLabel(activeTab);
    // The Fabric step gets a draped-cloth background (see "FABRIC STEP
    // BACKGROUND" in style.css); every other step keeps the plain cream.
    const wizSection = designerGridEl.closest(".designer");
    // Which background graphic this step gets, if any: draped cloth for
    // Fabric; the lapel sketch for every jacket lapel step.
    const LAPEL_BG_KEYS = ["collar", "lapelwidth", "lapelbuttonhole"];
    // Every pocket step, jacket (chest, lower, inside) and pants (front, watch, back).
    const POCKET_BG_KEYS = ["pockettype", "lowerpocket", "insidepocket", "frontPocket", "watchPocket", "backPocket"];
    const bgKey = !STEP_BACKGROUNDS_ENABLED ? ""
      : activeTab === "fabric" ? "fabric"
      : (!isPantsDesigner && LAPEL_BG_KEYS.indexOf(activeTab) !== -1) ? "lapel"
      : POCKET_BG_KEYS.indexOf(activeTab) !== -1 ? "pocket"
      : (!isPantsDesigner && activeTab === "feltundercollar") ? "felt"
      : (!isPantsDesigner && activeTab === "frontbutton") ? "button" : "";
    if (wizSection) {
      // The Stage (Daniel 2026-11-23): every step shows the big live suit
      // picture except Fabric, which keeps its own full swatch page.
      // jacket-studio.js reads this class. (Only touched when it changes:
      // jacket-studio watches this section's class.)
      const stageOff = activeTab === "fabric";
      if (wizSection.classList.contains("stage-off") !== stageOff) wizSection.classList.toggle("stage-off", stageOff);
      // Which question is showing: the picture turns to the back for vents
      // and opens for the lining (jacket-studio.js).
      if (wizSection.getAttribute("data-stage-step") !== activeTab) wizSection.setAttribute("data-stage-step", activeTab);
      wizSection.classList.toggle("fabric-step", !!bgKey);
      if (bgKey) wizSection.setAttribute("data-bg", bgKey); else wizSection.removeAttribute("data-bg");
    }
    syncFabricBg();
    wizProgressCounts[isPantsDesigner ? "pants" : ids.continueBtn === "continueVestBtn" ? "vest" : "jacket"] = {
      done: list.filter((k) => order[k]).length,
      total: list.length,
    };
    // Customers can only jump back, or forward as far as the first step
    // they haven't answered yet -- never skip ahead (Daniel, 2026-10-21).
    // Only the signed-in shop admin can jump anywhere.
    const reachIdx = wizReachIndex(list, idx);
    wizHead.innerHTML =
      '<div class="wiz-meta"><span class="wiz-step">Step ' + (idx + 1) + " of " + list.length + "</span>" +
      (group ? '<span class="wiz-group">' + wizEsc(group) + "</span>" : "") +
      '<button type="button" class="wiz-review-link">Review</button></div>' +
      '<div class="wiz-progress">' +
      list.map((k, i) =>
        '<button type="button" class="wiz-seg' + (i === idx ? " current" : "") + (order[k] ? " done" : "") + (i > reachIdx ? " locked" : "") +
        '" data-k="' + k + '" aria-label="' + wizEsc(catalog[k].label) + '">' + wizEsc(catalog[k].label) + '</button>'
      ).join("") +
      // The Stage shows the segments as named chips (CSS); Review is the
      // last chip there. Hidden in the plain layout, where wiz-meta has it.
      '<button type="button" class="wiz-seg wiz-seg-review">Review</button>' +
      '</div>' +
      '<div class="wiz-status"><div class="wiz-cheer"></div><button type="button" class="wiz-review-link wiz-review-phone">Review</button><button type="button" class="wiz-pct" data-stage="design" title="Go to what\u2019s left"></button></div>';
    wizHead.querySelectorAll(".wiz-seg").forEach((b) => {
      b.onclick = () => { const k = b.getAttribute("data-k"); if (k !== activeTab && wizCanReach(k)) switchTab(k); };
    });
    // (Two links, one showing: beside the step count on a computer, on the
    // line under the bar on a phone, where the switch has the step line.)
    wizHead.querySelectorAll(".wiz-review-link").forEach((b) => { b.onclick = openReview; });
    wizHead.querySelector(".wiz-seg-review").onclick = openReview;
    // Named steps (2026-11-23, from the competitor study): keep the current
    // chip in view in the swipe line; no effect while the line isn't scrollable.
    const chipRow = wizHead.querySelector(".wiz-progress");
    const curChip = chipRow.querySelector(".wiz-seg.current");
    if (curChip && chipRow.scrollWidth > chipRow.clientWidth) {
      chipRow.scrollLeft = Math.max(0, curChip.offsetLeft - chipRow.offsetLeft - Math.round((chipRow.clientWidth - curChip.offsetWidth) / 2));
    }
    refreshOrderProgress();

    const showBack = !atFirst || (isPantsDesigner && hasJacketStep()) || (ids.continueBtn === "continueVestBtn" && !isVestOnlyType(currentSuitType));
    // Next only appears on a question that's already answered -- i.e. when
    // the customer has gone back to a completed step and wants to move
    // forward again. A new question has no Next: picking an option moves on
    // by itself.
    const showNext = !!order[activeTab] && !textMissing(activeTab);
    // The bar's buttons are built once and only updated here. Replacing
    // them on every question (innerHTML) left iPhone Safari showing the
    // old, Next-less bar after a quick Back until something else forced a
    // repaint.
    if (!wizBar.firstChild) {
      wizBar.innerHTML =
        '<button type="button" class="wiz-back">&larr; Back</button>' +
        '<div class="wiz-price"></div>' +
        '<button type="button" class="wiz-next btn-primary"></button>' +
        '<button type="button" class="wiz-more" tabindex="-1"><b class="txt-full">More options</b><b class="txt-brief">Scroll for more</b><span aria-hidden="true">&darr;</span></button>';
      wizBar.querySelector(".wiz-back").onclick = wizGoBack;
      wizBar.querySelector(".wiz-more").onclick = () => {
        if (moreHintGo) { moreHintGo(); return; }
        window.scrollBy({ top: Math.round(window.innerHeight * 0.6), behavior: "smooth" });
      };
      wizBar.querySelector(".wiz-next").onclick = wizGoNext;
    }
    const backBtn = wizBar.querySelector(".wiz-back");
    const nextBtn = wizBar.querySelector(".wiz-next");
    const priceEl = wizBar.querySelector(".wiz-price");
    backBtn.disabled = !showBack;
    const priceText = wizPriceEl ? wizPriceEl.textContent : "";
    if (priceEl.textContent !== priceText) priceEl.textContent = priceText;
    const nextLabel = atLast ? "Review" : "Next \u2192";
    if (nextBtn.textContent !== nextLabel) nextBtn.textContent = nextLabel;
    nextBtn.disabled = !showNext;
    nextBtn.classList.toggle("wiz-next-off", !showNext);
  }
  if (wizPriceEl && window.MutationObserver) {
    new MutationObserver(() => {
      const el = wizBar.querySelector(".wiz-price");
      if (el) el.textContent = wizPriceEl.textContent;
    }).observe(wizPriceEl, { childList: true, characterData: true, subtree: true });
  }

  function closeReview() {
    if (wizSheetEl) { wizSheetEl.remove(); wizSheetEl = null; }
    document.body.classList.remove("wiz-lock");
    document.documentElement.classList.remove("wiz-lock");
    document.removeEventListener("keydown", wizEscHandler);
  }
  function wizEscHandler(e) { if (e.key === "Escape") closeReview(); }
  function openReview() {
    closeReview();
    const list = wizList();
    const title = wizSummaryEl && wizSummaryEl.querySelector("h3") ? wizSummaryEl.querySelector("h3").textContent : "Your Suit";
    const noteEl = wizSummaryEl ? wizSummaryEl.querySelector(".summary-note") : null;
    const realBtn = document.getElementById(ids.continueBtn);
    const missingFirst = list.find((k) => !order[k] || textMissing(k));
    const reachIdx = wizReachIndex(list, Math.max(list.indexOf(activeTab), 0));
    const sheet = document.createElement("div");
    sheet.className = "wiz-sheet";
    sheet.innerHTML =
      '<div class="wiz-sheet-card" role="dialog" aria-modal="true" aria-label="' + wizEsc(title) + '">' +
      '<div class="wiz-sheet-head"><h3>' + wizEsc(title) + '</h3><button type="button" class="wiz-close" aria-label="Close">&times;</button></div>' +
      '<div class="wiz-rows">' +
      list.map((k, i) => {
        const v = displayValue(k);
        const needText = !!v && textMissing(k);
        return '<button type="button" class="wiz-row' + (i > reachIdx ? " locked" : "") + '" data-k="' + k + '"' + (i > reachIdx ? " disabled" : "") + '><span>' + wizEsc(catalog[k].label) +
          '</span><span class="' + (v && !needText ? "" : "missing") + '">' + wizEsc(needText ? (k === "monogram" && String(customTexts.monogram || "").trim() && fontMissing() ? "Pick a font" : "Add your monogram") : v || "Choose") + "</span></button>";
      }).join("") +
      "</div>" +
      '<div class="wiz-total"><span>Estimated total</span><b>' + (wizPriceEl ? wizEsc(wizPriceEl.textContent) : "") + "</b></div>" +
      (noteEl ? '<p class="summary-note">' + wizEsc(noteEl.textContent) + "</p>" : "") +
      '<button type="button" class="btn-primary wiz-continue">' +
      (missingFirst ? "Finish your choices" : wizEsc(realBtn ? realBtn.textContent : "Continue")) + "</button>" +
      "</div>";
    document.body.appendChild(sheet);
    wizSheetEl = sheet;
    // Freeze the page behind the sheet. The lock goes on <html> too: html
    // has overflow-x:clip (style.css), so body's overflow:hidden alone no
    // longer stops the page -- a swipe on the list scrolled the page instead.
    document.body.classList.add("wiz-lock");
    document.documentElement.classList.add("wiz-lock");
    document.addEventListener("keydown", wizEscHandler);
    // Phones: a swipe anywhere on the sheet except the list does nothing,
    // so it can't move the page underneath (older iPhones ignore the lock).
    sheet.addEventListener("touchmove", (e) => {
      if (!e.target.closest || !e.target.closest(".wiz-rows")) e.preventDefault();
    }, { passive: false });
    sheet.addEventListener("click", (e) => { if (e.target === sheet) closeReview(); });
    sheet.querySelector(".wiz-close").onclick = closeReview;
    sheet.querySelectorAll(".wiz-row").forEach((b) => {
      b.onclick = () => {
        const k = b.getAttribute("data-k");
        if (!wizCanReach(k)) return;
        closeReview();
        if (reviewRowHandler) { reviewRowHandler(k); return; }
        if (k !== activeTab) switchTab(k);
      };
    });
    sheet.querySelector(".wiz-continue").onclick = () => {
      if (missingFirst) {
        closeReview();
        if (reviewRowHandler) reviewRowHandler(missingFirst); else switchTab(missingFirst);
        return;
      }
      closeReview();
      if (realBtn) realBtn.click();
    };
  }

  // Picking an option can leave the customer scrolled well down into the
  // option grid (Fabric alone has 400+ swatches) -- scroll back up to the
  // tab row after a selection so they can immediately see their choice
  // reflected and switch to the next category without manually scrolling
  // up. This used to be mobile-only on the assumption that desktop always
  // has the summary panel and full grid in view already -- but the desktop
  // layout is a sidebar (.tabs sits beside the grid, not above it, and isn't
  // sticky -- see style.css), so scrolling deep into a long grid on desktop
  // leaves the tab row itself scrolled out of view too. So this now runs at
  // every width, exactly like scrollToStepTop already does for step-to-step
  // navigation.
  function scrollTabsIntoViewOnMobile() {
    if (embedHost) return; // the jacket's panel scrolls on its own
    // Wait for the DOM re-render above to actually be laid out, then kill
    // any residual native momentum scrolling outright (see
    // killScrollMomentum above) before reading positions or animating --
    // a stale/in-motion read here can make this scroll silently lose to
    // the phone's own ongoing scroll.
    requestAnimationFrame(() => {
      killScrollMomentum();
      const rect = designerGridEl.getBoundingClientRect();
      const targetY = window.scrollY + rect.top - getNavClearance();
      smoothScrollWindowTo(targetY);

      // The tab row itself scrolls sideways (swipe to see more categories),
      // so also make sure whichever tab is active is actually visible in
      // that strip instead of stranded off to one edge.
      const activeTabEl = tabsEl.querySelector(".tab.active");
      if (activeTabEl) {
        const tabRect = activeTabEl.getBoundingClientRect();
        const containerRect = tabsEl.getBoundingClientRect();
        const tabCenter = tabRect.left - containerRect.left + tabsEl.scrollLeft + tabRect.width / 2;
        smoothScrollContainerToX(tabsEl, tabCenter - tabsEl.clientWidth / 2);
      }
    });
  }

  // Called once the customer has picked the LAST category for this step
  // (see advanceToNextTab below) -- scrolls the Continue button into the
  // vertical center of the screen so it's immediately visible without the
  // customer having to scroll for it themselves, matching what this used to
  // do before an earlier fix removed it (that fix was itself addressing a
  // real problem: centering the button exactly under the same tap/thumb
  // position just used to make the last selection meant an identical quick
  // tap could immediately land on Continue too, silently completing the
  // step). Restored on the customer's explicit request; the accidental-
  // double-tap risk that motivated removing it is still real on mobile, so
  // that's a known, accepted trade-off there, not an oversight.
  //
  // This used to bail out on desktop entirely, on the assumption that the
  // sticky summary panel always kept the Continue button in view there.
  // That assumption breaks the instant the LAST category is a short one
  // (e.g. Monogram Placement, ~10 cards) reached while scrolled deep into
  // an earlier, much taller one (e.g. Fabric or Thread Color): the options
  // grid -- and the whole sticky container -- collapses to that short
  // category's height, which un-stickies the summary panel and strands the
  // customer well above the now-relocated Continue button with nothing to
  // tell them it's there. Mouse clicks don't have the same "same spot,
  // instant re-tap" double-tap risk a thumb does, so this now runs on
  // desktop too.
  function scrollContinueButtonIntoView() {
    // Step-by-step mode: the summary + Continue button live in the Review
    // sheet now, so finishing the last question opens it.
    openReview();
    return;
    // eslint-disable-next-line no-unreachable
    const btnEl = document.getElementById(ids.continueBtn);
    if (!btnEl) return;
    requestAnimationFrame(() => {
      killScrollMomentum();
      // #continueBtn lives inside .summary, which is position:static on
      // mobile but position:sticky on desktop (see style.css). A sticky
      // ancestor's getBoundingClientRect() is only a reliable scroll target
      // while it's already pinned -- read it once, before the button has
      // settled into its stuck position (e.g. right after a short final
      // category collapsed a much taller sticky container down to size),
      // and the very act of animating toward that reading changes whether
      // the button is pinned or not partway through, leaving the button
      // far from wherever the animation actually lands (verified: it can
      // land 500-600px short). designerGridEl -- the tabs/options/summary
      // row itself -- is never sticky, so its rect is stable regardless of
      // scroll position, same reasoning as scrollToTopThenSwap above. On
      // desktop this scrolls its bottom edge to the bottom of the viewport,
      // which reveals whichever column is tallest right now -- in practice
      // the summary column once every category is filled in, with Continue
      // as its very last element -- without needing the sticky-dependent
      // button rect at all.
      if (window.innerWidth > MOBILE_BREAKPOINT) {
        const gridRect = designerGridEl.getBoundingClientRect();
        const targetY = window.scrollY + gridRect.bottom - window.innerHeight + 32;
        smoothScrollWindowTo(targetY);
        return;
      }
      // Mobile: .summary is plain static flow there, so the button's own
      // rect is a perfectly stable target -- center it in the viewport as
      // before.
      const rect = btnEl.getBoundingClientRect();
      const targetY =
        window.scrollY + rect.top - (window.innerHeight / 2 - rect.height / 2);
      smoothScrollWindowTo(targetY);
    });
  }

  // Shared by switchTab (below) and every other action that swaps the
  // options grid for different -- often shorter -- content: picking a
  // color-family card (e.g. "Purple") to drill into its shades, picking a
  // Fabric pattern-type card (Solid/Pinstripe/...), picking a color family
  // within a pattern type, and every "All Colors"/"All Patterns" back
  // button. All of these replace optionsEl's content the same way switchTab
  // does, so all of them need to get the customer back near the top FIRST,
  // for the same reason: swapping in shorter content while still scrolled
  // deep (say, having just scrolled through a long family list to reach
  // "Purple") forces an un-animated snap into whatever now-shorter content
  // ends up at that same scroll position -- which can land well past the
  // fresh grid this click was supposed to reveal (e.g. landing on the "Your
  // Suit" summary instead of the 2 shades inside "Purple"). `doSwap` is
  // whatever state change + renderOptions() call this action needs to make.
  function scrollToTopThenSwap(rawSwap) {
    // Inside the interactive jacket's panel: swap, then show the panel's top.
    if (embedHost) {
      rawSwap();
      embedHost.scrollTop = 0;
      return;
    }
    // Fade the old question out and the new one in, rather than cutting
    // over instantly after each pick -- see fadeSwapContent.
    const doSwap = () => fadeSwapContent(optionsEl, rawSwap);
    // Used to bail out immediately on desktop (doSwap() with no scroll),
    // on the assumption that the full grid was always already in view
    // there. That assumption doesn't hold: .tabs is a sidebar on desktop,
    // not sticky (see style.css), and long grids (Fabric, Thread Color,
    // ...) scroll the whole page well past it. So this now runs at every
    // width, exactly like scrollToStepTop already does for step-to-step
    // navigation -- see scrollTabsIntoViewOnMobile's own comment above.
    //
    // Kill any residual native momentum scrolling (e.g. from the flick
    // that just scrolled through a long family list) outright before even
    // reading the current scroll position -- see killScrollMomentum above.
    // Both problems it prevents matter here: reading window.scrollY /
    // designerGridEl's rect while still in motion can compute a topY
    // against a position that's about to keep changing on its own, and
    // starting smoothScrollWindowTo while momentum is still live can lose
    // that race entirely (the animation completes and swaps the content
    // right on schedule while the screen visibly lands wherever the
    // momentum drifted to instead).
    killScrollMomentum();
    // See designerGridEl's own comment above -- tabsEl is sticky on
    // mobile, so its rect can't tell us how deep we're really scrolled.
    // Use its non-sticky parent instead so a long grid (e.g. a 59-shade
    // color family) actually gets scrolled back up before the content
    // swaps out, rather than staying scrolled deep and getting clamped
    // into whatever shorter content ends up at that same scroll position.
    const rect = designerGridEl.getBoundingClientRect();
    const topY = Math.max(window.scrollY + rect.top - getNavClearance(), 0);
    if (window.scrollY > topY + 2) {
      smoothScrollWindowTo(topY, doSwap);
    } else {
      doSwap();
    }
  }

  // Switching which category tab is active re-renders the whole options
  // grid, and different categories render at different heights (more or
  // fewer swatches). Doing that render while scrolled deep into the
  // previous grid can force the same un-animated scroll-position snap that
  // step-to-step navigation had -- the browser has no choice but to yank
  // the scroll position the instant the tall old content disappears.
  // Scrolling up to the top of the tab row FIRST, and only swapping the
  // grid once we're actually there, avoids that: there's nothing left above
  // the fold for the swap to yank around.
  function switchTab(key) {
    if (catalog[key] && catalog[key].inlineWith) key = catalog[key].inlineWith;
    // Any move (Back, Next, a progress segment, a Review row) wins over a
    // pick's pending auto-advance -- otherwise tapping Back right after a
    // pick went back and then got carried forward again a moment later.
    cancelAutoAdvance();
    scrollToTopThenSwap(() => {
      activeTab = key;
      renderTabs();
      renderOptions();
      scrollTabsIntoViewOnMobile();
      if (window.__navChanged) window.__navChanged();
    });
  }

  // After picking an option, move the customer straight on to the next
  // category instead of leaving them to click or swipe over to it
  // themselves -- a guided, one-choice-at-a-time flow. A short pause first
  // lets them actually see their selection highlight before it moves on.
  // The scroll helpers above are mobile-only internally (there's nothing to
  // scroll on desktop -- every tab and the full grid are already on
  // screen), so this same function works for both.
  let autoAdvanceTimer = 0;
  function cancelAutoAdvance() {
    if (autoAdvanceTimer) { window.clearTimeout(autoAdvanceTimer); autoAdvanceTimer = 0; }
  }
  // Try before you move on (Daniel 2026-11-23: "select without it being
  // confirmed, but only for certain ones"). On phones, where there is no
  // hover preview, a pick on a step the suit picture actually draws stays
  // on that step: the picture changes, the card lights up, and Next (or the
  // next step's chip) moves on when the customer is happy. Other steps, and
  // every step on a computer (which previews on hover), move on by themselves.
  const TRY_KEYS = ["frontbutton", "collar", "lapelwidth", "pockettype", "lowerpocket", "backvent",
    "cuffbuttons", "buttoncolor", "lapelbuttonhole", "insidepocket", "sleevecuffstyle", "buttonNail",
    "beltLoops", "backPocket", "bottomStyle", "bottom", "backstyle", "buckle",
    // The front of the pants shows these since 2026-11-25.
    "frontPleat", "waistLineHeight", "waistbandStyle", "waistbandExtension", "frontPocket", "watchPocket", "pickStitch"];
  function stayToTry() {
    if (TRY_KEYS.indexOf(activeTab) === -1) return false;
    if (window.matchMedia && window.matchMedia("(hover: hover) and (pointer: fine)").matches) return false;
    const sec = designerGridEl.closest(".designer");
    return !!(sec && sec.classList.contains("stage-on"));
  }
  function advanceToNextTab() {
    cancelAutoAdvance();
    // On the interactive jacket the customer stays on the part they clicked
    // and sees the jacket change; they pick the next part themselves.
    if (embedHost) return;
    if (stayToTry()) return;
    // Skip over any category that isn't currently applicable (e.g. Monogram
    // Thread Color when Monogram Placement is "No Monogram Need") -- it has
    // no tab to land on right now.
    let nextIdx = keys.indexOf(activeTab) + 1;
    while (nextIdx < keys.length && !isShown(keys[nextIdx])) nextIdx++;
    const nextKey = keys[nextIdx];
    if (!nextKey) {
      // That was the last category for this step -- auto-scroll the
      // Continue button into the vertical center of the screen so it's
      // immediately visible, restoring the original behavior at the
      // customer's request (see scrollContinueButtonIntoView's own comment
      // for the accidental-double-tap trade-off this reintroduces and why
      // it's accepted).
      autoAdvanceTimer = window.setTimeout(() => {
        autoAdvanceTimer = 0;
        scrollContinueButtonIntoView();
      }, 320);
      return;
    }
    autoAdvanceTimer = window.setTimeout(() => {
      autoAdvanceTimer = 0;
      switchTab(nextKey);
    }, 320);
  }

  function renderTab(key) {
    const cat = catalog[key];
    const div = document.createElement("div");
    div.className = "tab" + (key === activeTab ? " active" : "");
    const tabSubtitle = displayValue(key) ? displayValue(key) : allowedOptions(key).length + " options";
    div.innerHTML = cat.label + '<span class="count">' + tabSubtitle + "</span>";
    div.onclick = () => switchTab(key);
    tabsEl.appendChild(div);
  }

  function renderTabs() {
    reconcileSelections();
    // A category whose requiresOtherThan condition no longer holds (e.g. the
    // customer switched Monogram Placement back to "No Monogram Need") loses
    // its tab entirely -- clear any stale selection so it can't silently
    // ride along into the saved order once it's no longer offered.
    keys.forEach((key) => {
      if (!isApplicable(key) && order[key] !== null) order[key] = null;
    });
    tabsEl.innerHTML = "";
    if (groups) {
      // A plain, non-clickable heading before each group's tabs -- clusters
      // related categories (e.g. "Collar & Lapel") instead of leaving all of
      // them in one undifferentiated list.
      groups.forEach((group) => {
        const visibleKeys = group.keys.filter(isShown);
        if (!visibleKeys.length) return;
        const label = document.createElement("div");
        label.className = "tab-group-label";
        label.textContent = group.label;
        tabsEl.appendChild(label);
        visibleKeys.forEach(renderTab);
      });
    } else {
      keys.filter(isShown).forEach(renderTab);
    }
    renderWizard();
  }

  // Builds one selectable swatch card (used by both the flat grid below and
  // the color-family shade grid) -- picking it stores opt.name on this
  // category and advances to the next tab, same behavior either way.
  // Hover preview (Daniel 2026-11-22: "when hovering over options on
  // desktop have the preview change"). On a mouse/trackpad only, resting on
  // an option card shows it in the Your Jacket picture (jacket-studio.js
  // reads hoverSelection()); leaving the card puts the real pick back. Never
  // stored, never touches the order. Touch screens are left alone.
  let hover = null;
  let hoverClearTimer = 0;
  const hoverListeners = [];
  const canHover = () => !!(window.matchMedia && window.matchMedia("(hover: hover) and (pointer: fine)").matches);
  function emitHover() { hoverListeners.forEach((fn) => { try { fn(hover); } catch (e) { /* ignore */ } }); }
  function setHover(key, value) {
    clearTimeout(hoverClearTimer);
    if (hover && hover.key === key && hover.value === value) return;
    hover = { key: key, value: value };
    emitHover();
  }
  // A short wait before going back, so sliding from one card to the next
  // doesn't flash the real pick in between.
  function clearHover(now) {
    clearTimeout(hoverClearTimer);
    if (!hover) return;
    if (now) { hover = null; emitHover(); return; }
    hoverClearTimer = setTimeout(() => { hover = null; emitHover(); }, 120);
  }
  function hoverPreview(card, key, value) {
    if (!canHover()) return;
    card.addEventListener("mouseenter", () => { if (canHover()) setHover(key, value); });
    card.addEventListener("mouseleave", () => clearHover());
  }

  // Redraw the step's cards after a pick without losing the customer's
  // place in them. On phones the cards are a swipe row, and a pick that
  // stays on the step (TRY_KEYS) used to rebuild the row scrolled back to
  // its start (Daniel 2026-11-24: picking a double breasted option "jumps
  // all the way back the selections").
  function renderOptionsInPlace() {
    const before = Array.from(optionsEl.querySelectorAll(".opt-grid")).map((g) => g.scrollLeft);
    const top = optionsEl.scrollTop; // full preview on phones: the list scrolls in its own area
    renderOptions();
    if (top) optionsEl.scrollTop = top;
    Array.from(optionsEl.querySelectorAll(".opt-grid")).forEach((g, i) => { if (before[i]) g.scrollLeft = before[i]; });
  }
  // Two wordings of the same text: the full one, and a shorter one that only
  // the full preview shows (style.css swaps them by .stage-on).
  function twoWordings(full, brief) {
    return brief && brief !== full ? '<span class="txt-full">' + full + '</span><span class="txt-brief">' + brief + "</span>" : full;
  }
  // The question's title speaks to the client: "Your Lapel Style". The full
  // preview keeps the short label, and S.W. Atelier its own wording.
  function stepTitle(label) {
    if (SITE_BRAND.id !== "scott") return label;
    const own = typeof STEP_TITLE !== "undefined" && STEP_TITLE[label];
    return twoWordings(own || "Your " + label, label);
  }
  // The name on an option card. A preset's narrowed step has no group names,
  // so it keeps the full name everywhere.
  function cardName(shown) {
    if (preset && preset.allowed && preset.allowed[activeTab]) return shown;
    return twoWordings(shown, typeof CARD_NAME !== "undefined" ? CARD_NAME[shown] : "");
  }
  function renderSwatchCard(cat, opt, container) {
    // Customer-facing label: the friendly renamed color when this category
    // has one (colorFamilies thread categories), otherwise just opt.name as
    // before. The original code (opt.name) is still what gets stored in
    // order[activeTab] below and is never shown here -- see resolvedValue/
    // buildRow/getSelections, which use opt.name and are unaffected.
    let shownName =
      showRawCode(activeTab) && !opt.matchesFabric ? opt.name : opt.displayName || opt.name;
    // A "matchesFabric" option (Match Fabric Color / Best Match to Fabric)
    // no longer reveals the actual real color option that the nearest-color
    // match would pick -- instead it shows a soft gradient of the
    // selected fabric's own color, labeled with the FABRIC's name,
    // so the customer knows roughly what tone to expect without being shown
    // the exact thread/button that'll be auto-selected. (The real resolved
    // match is still used for the order summary/production text -- see
    // friendlyName -- since that's what the shop actually needs to make the
    // suit.) Falls back to the plain icon/name until a fabric is chosen.
    // This never touches opt itself (opt is a shared catalog object reused
    // by both jacket and pants), only local render variables.
    let imgSrc = opt.cardImg || opt.img; // cardImg: a wider picture for the card (linings)
    let gradientCss = null;
    if (opt.matchesFabric) {
      const fabricOpt = resolveFabricOption();
      if (fabricOpt && fabricOpt.hex) {
        gradientCss = fabricSwatchCss(fabricOpt.hex);
        shownName = opt.name + " (" + (fabricOpt.displayName || fabricOpt.name) + ")";
      }
    }
    // Optional short label (e.g. "Popular", "Extra Tall") shown as a small
    // gray banner across the top of the card -- a hint for a customer who
    // doesn't know what to pick, not part of the stored/printed value.
    // No badges (e.g. "Standard") on a step a preset narrows down.
    const presetStep = !!(preset && preset.allowed && preset.allowed[activeTab]);
    const badgeHtml = opt.badge && !presetStep ? '<div class="opt-badge' + (opt.badge === "Recommended" ? " opt-badge-rec" : "") + '">' + opt.badge + "</div>" : "";
    // The magnifier/zoom button is redundant on a zoom category (Fabric,
    // Lining, Felt Color): clicking the card itself now opens the same
    // (large) zoom view first -- see the onclick branch below -- so the
    // extra button would just be a second way to trigger an identical
    // preview. Every other category still selects instantly on click, so
    // the magnifier stays there as the only way to preview an option
    // before choosing it. A gradient (matchesFabric) card has no real photo
    // to enlarge, so it never gets a magnifier either.
    const zoomBtnHtml = isZoomCategory(activeTab) || gradientCss || opt.uploadPhoto || cat.fontCards
      ? ""
      : '<button class="zoom-btn" title="Enlarge" aria-label="Enlarge image"><svg viewBox="0 0 24 24" fill="none" stroke-width="2" stroke-linecap="round"><circle cx="11" cy="11" r="7"/><line x1="21" y1="21" x2="16.65" y2="16.65"/><line x1="11" y1="8" x2="11" y2="14"/><line x1="8" y1="11" x2="14" y2="11"/></svg></button>';
    // A font card (Monogram Font) shows the customer's own monogram, or
    // "ABC" until they type one, in that font instead of a photo.
    const swatchHtml = cat.fontCards
      ? '<div class="opt-swatch font-swatch" style="' + monogramFontStyle(opt) + '">' + monogramPreviewHtml(customTexts.monogram) + "</div>"
      : gradientCss
      ? '<div class="opt-swatch match-fabric-swatch" style="background:' + gradientCss + ';" role="img" aria-label="' + shownName + '"></div>'
      : '<img class="opt-swatch" src="' + imgSrc + '" alt="' + shownName + '" loading="lazy" decoding="async">';
    const card = document.createElement("div");
    card.className = "opt-card" + (order[activeTab] === opt.name ? " selected" : "");
    // "Upload Your Own Photo": the swatch is an upload icon, or the customer's
    // own photo once they've added one.
    let uploadSwatch = "";
    if (opt.uploadPhoto) {
      const photo = customPhotos[activeTab];
      uploadSwatch = photo
        ? '<div class="opt-swatch upload-swatch has-photo" style="background-image:url(' + photo + ');" role="img" aria-label="Your photo"></div>'
        : '<div class="opt-swatch upload-swatch" role="img" aria-label="Upload a photo"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M4 7h3l1.5-2h7L17 7h3v12H4z"/><circle cx="12" cy="13" r="3.5"/></svg></div>';
      shownName = customPhotos[activeTab] ? (selectedIsUpload(activeTab) ? "Your Photo (+$80) \u2014 tap to change" : "Your Photo (+$80)") : shownName;
    }
    card.innerHTML =
      badgeHtml +
      zoomBtnHtml +
      (opt.uploadPhoto ? uploadSwatch : swatchHtml) + '<div class="opt-name">' + cardName(shownName) + "</div>" +
      // Optional emphasized one-line callout under the name (catalog option
      // field `highlight`), for a detail that must not be missed.
      (opt.highlight ? '<div class="opt-highlight">' + opt.highlight + "</div>" : "") +
      (opt.pattern ? '<div class="opt-pattern">' + opt.pattern + "</div>" : "");
    const zoomBtn = card.querySelector(".zoom-btn");
    if (zoomBtn) {
      zoomBtn.onclick = (e) => {
        e.stopPropagation();
        lbSeq = null;
        openLightbox(imgSrc, shownName, cat.label, false, null);
      };
    }
    const applySelection = () => {
      order[activeTab] = opt.name;
      if (!embedQuiet) markDesignStarted();
      renderOptionsInPlace();
      renderTabs();
      renderSummary();
      saveDraft();
      // A category with a typed answer (the monogram) stays put after a real
      // pick so the customer can type it -- the box has just appeared.
      const tiHere = cat.textInput;
      if (tiHere && opt.name !== tiHere.skipWhen) {
        const box = document.getElementById("catText");
        if (box) {
          box.scrollIntoView({ block: "center", behavior: "smooth" });
          if (!String(box.value || "").trim()) box.focus({ preventScroll: true });
        }
        return;
      }
      advanceToNextTab();
    };
    // Fabric, Lining, and Felt Color are the categories where the pattern/
    // weave/texture itself is the whole point of the choice, so picking a
    // swatch opens the same large zoom view as the magnifier button first --
    // with a "Confirm This ___" button in it (see openLightbox's onConfirm
    // param) -- rather than applying the selection immediately off a small
    // thumbnail. Every other category keeps the original instant-select-
    // on-click behavior unchanged.
    const tabAtRender = activeTab;
    if (!opt.uploadPhoto) hoverPreview(card, tabAtRender, opt.name);
    if (opt.uploadPhoto) {
      card.onclick = () => {
        // Photo already added and this card isn't the current pick: just pick it.
        if (customPhotos[tabAtRender] && order[tabAtRender] !== opt.name) { applySelection(); return; }
        pickLiningPhoto(tabAtRender, () => applySelection());
      };
    } else {
      const lbArgs = [imgSrc, shownName, cat.label, true, opt.name, applySelection, activeTab];
      if (isZoomCategory(activeTab) && !opt.matchesFabric) card._lb = lbArgs;
      card.onclick = isZoomCategory(activeTab) && !opt.matchesFabric
        ? () => {
            const root = card.closest(".options") || card.parentElement;
            const seq = Array.from(root.querySelectorAll(".opt-card")).filter((c) => c._lb).map((c) => c._lb);
            lbSeq = seq.length > 1 ? seq : null;
            lbIdx = seq.indexOf(lbArgs);
            openLightbox.apply(null, lbArgs);
          }
        : applySelection;
    }
    container.appendChild(card);
  }

  // Renders the "Same as Jacket" link card (shared by the flat grid and the
  // color-family picker's top level) into the given container.
  function renderSameAsCard(cat, container) {
    const resolver = sameAsResolvers[activeTab];
    if (!resolver) return;
    const sentinel = sameAsSentinel(activeTab);
    const sourceName = resolver();
    // `sameAsOptional` (the vest's Match Jacket): no card when the jacket's
    // choice has no match here.
    if (cat.sameAsOptional && !sourceName) return;
    const sourceOpt = sourceName ? cat.options.find((o) => o.name === sourceName) : null;
    const shownSourceName =
      showRawCode(activeTab)
        ? sourceName
        : sourceOpt
        ? sourceOpt.displayName || sourceOpt.name
        : sourceName;
    const sameWord = cat.sameAsLabel || "Same as Jacket";
    const label = sourceName ? sameWord + " (" + shownSourceName + ")" : sameWord;
    const card = document.createElement("div");
    card.className = "opt-card same-as-card" + (order[activeTab] === sentinel ? " selected" : "");
    card.innerHTML =
      (sourceOpt && cat.flatColorTiles && sourceOpt.hex
        ? '<div class="opt-swatch" style="background:' + sourceOpt.hex + ';"></div>' // plain color, never a thread photo
        : sourceOpt
        ? '<img class="opt-swatch" src="' + sourceOpt.img + '" alt="' + label + '">'
        : '<div class="opt-swatch same-as-placeholder"></div>') +
      '<div class="opt-name">' + label + "</div>";
    hoverPreview(card, activeTab, sentinel);
    card.onclick = () => {
      order[activeTab] = sentinel;
      if (!embedQuiet) markDesignStarted();
      renderOptionsInPlace();
      renderTabs();
      renderSummary();
      saveDraft();
      advanceToNextTab();
    };
    container.appendChild(card);
  }

  // Colors (Thread Color, Buttonhole Thread Color, and so on) render as a
  // two-level picker instead of one flat grid: first choose a color family
  // (e.g. "Blue"), then a specific shade within it -- the family's own
  // shades are already ordered lightest to darkest (see catalog.js), so
  // that second grid reads as a gradient. familyBrowse[activeTab] tracks
  // which level is showing for this tab; it defaults to the family of an
  // existing real selection so reopening the tab lands on the right shades.
  function renderColorFamilyOptions(cat, gridId, descriptionHtml) {
    if (!(activeTab in familyBrowse)) {
      const currentName = !isSameAs(activeTab) ? order[activeTab] : null;
      familyBrowse[activeTab] = familyForOptionName(cat, currentName);
    }
    const browsedFamily = familyBrowse[activeTab];

    // "Match or choose other color" categories (e.g. Lapel Buttonhole
    // Color): the first screen is just two cards -- match the fabric, or
    // "Choose Other Color", which opens the full list of color families.
    if (cat.chooseOtherColor) {
      if (!(activeTab in otherColorBrowse)) {
        const cur = !isSameAs(activeTab) ? order[activeTab] : null;
        const isRealColor = !!cur && !(cat.specialOptions || []).some((o) => o.name === cur);
        otherColorBrowse[activeTab] = isRealColor;
      }
      if (!otherColorBrowse[activeTab] && browsedFamily === null) {
        optionsEl.innerHTML =
          "<h3>" + stepTitle(cat.label) + "</h3>" + descriptionHtml +
          '<div class="opt-grid color-family-grid" id="' +
          gridId + '"></div>';
        const grid = document.getElementById(gridId);
        renderSameAsCard(cat, grid);
        (cat.specialOptions || []).forEach((opt) => renderSwatchCard(cat, opt, grid));
        const otherCard = document.createElement("div");
        const hexes = cat.colorFamilies.map((f) => f.swatchHex);
        const stops = hexes.map((h, i) => h + " " + Math.round((i / hexes.length) * 100) + "% " + Math.round(((i + 1) / hexes.length) * 100) + "%").join(", ");
        const total = cat.colorFamilies.reduce((n, f) => n + f.options.length, 0);
        otherCard.className = "opt-card color-family-card";
        otherCard.innerHTML =
          '<div class="opt-swatch family-swatch" style="background:conic-gradient(' + stops + ');"></div>' +
          '<div class="opt-name">Choose Other Color</div>' +
          '<div class="family-count">' + total + " colors</div>";
        otherCard.onclick = () => {
          scrollToTopThenSwap(() => {
            otherColorBrowse[activeTab] = true;
            renderOptions();
          });
        };
        grid.appendChild(otherCard);
        return;
      }
    }

    if (browsedFamily === null) {
      const backToChoice = cat.chooseOtherColor
        ? '<button type="button" class="back-to-families-btn">&larr; Back</button>'
        : "";
      optionsEl.innerHTML =
        "<h3>" + stepTitle(cat.label) + "</h3>" + descriptionHtml + backToChoice +
        '<div class="opt-grid color-family-grid" id="' +
        gridId + '"></div>';
      const grid = document.getElementById(gridId);

      if (cat.chooseOtherColor) {
        optionsEl.querySelector(".back-to-families-btn").onclick = () => {
          scrollToTopThenSwap(() => {
            otherColorBrowse[activeTab] = false;
            renderOptions();
          });
        };
      }
      if (!cat.chooseOtherColor) renderSameAsCard(cat, grid);
      const sameAsResolver = sameAsResolvers[activeTab];
      (cat.chooseOtherColor ? [] : cat.specialOptions || []).forEach((opt) => {
        // Skip a special option (e.g. "Match Fabric Color") that's identical
        // to the "Same as Jacket" card above -- e.g. don't show both when
        // the jacket's own choice for this category was itself "Match
        // Fabric Color" -- unless it's the customer's own direct pick
        // already on file, so an existing selection never silently
        // disappears. Mirrors the same dedup done for plain color options
        // in the flat-grid renderer below.
        if (sameAsResolver && opt.name === sameAsResolver() && order[activeTab] !== opt.name) return;
        renderSwatchCard(cat, opt, grid);
      });

      cat.colorFamilies.forEach((fam) => {
        const card = document.createElement("div");
        card.className = "opt-card color-family-card";
        card.innerHTML =
          (fam.representativeImg
            ? '<img class="opt-swatch family-swatch" src="' + (fam.cardImg || fam.representativeImg) + '" alt="' + fam.name + '">'
            : '<div class="opt-swatch family-swatch" style="background:' + fam.swatchHex + ';"></div>') +
          '<div class="opt-name">' + fam.name + "</div>" +
          '<div class="family-count">' + fam.options.length + " " + (cat.familyCountNoun || "shade") + (fam.options.length === 1 ? "" : "s") + "</div>";
        card.onclick = () => {
          scrollToTopThenSwap(() => {
            familyBrowse[activeTab] = fam.name;
            renderOptions();
          });
        };
        grid.appendChild(card);
      });
      return;
    }

    // Leaf level: an actual shade grid, which can run to 40-70+ cards for
    // a big family (Navy, Charcoal) -- collapse the category tab strip so
    // this content gets the full screen instead of sharing it.
    setTabsCollapsedOnMobile(true);
    const fam = cat.colorFamilies.find((f) => f.name === browsedFamily);
    optionsEl.innerHTML =
      "<h3>" + stepTitle(cat.label) + "</h3>" + descriptionHtml +
      '<button type="button" class="back-to-families-btn">&larr; ' + (cat.familyBackLabel || "All Colors") + "</button>" +
      '<p class="sub">' + fam.name + ": choose one.</p>" +
      '<div class="opt-grid' + (cat.compactCards ? " compact-cards" : "") + (/^monogram/.test(activeTab) ? " mono-step" : "") + '" id="' + gridId + '"></div>';
    // Back from a color's shades goes all the way to the step's first page,
    // never just one level up.
    optionsEl.querySelector(".back-to-families-btn").onclick = () => {
      scrollToTopThenSwap(() => {
        familyBrowse[activeTab] = null;
        otherColorBrowse[activeTab] = false;
        renderOptions();
      });
    };
    const grid = document.getElementById(gridId);
    let lastSection = null;
    fam.options.forEach((opt) => {
      // Optional color headings within a family (Button Color's types run
      // Black, Navy, Gray... -- see BUTTON_TYPES in catalog.js).
      const sec = fam.colorSections && fam.colorSections[opt.name];
      if (sec && sec.name !== lastSection) {
        const h = document.createElement("div");
        h.className = "opt-section-divider color-section-divider";
        h.innerHTML = '<span class="color-section-dot" style="background:' + sec.hex + ';"></span>' + sec.name;
        grid.appendChild(h);
        lastSection = sec.name;
      }
      renderSwatchCard(cat, opt, grid);
    });
  }

  // Fabric-only three-level picker: pattern type (Solid / Pinstripe /
  // Herringbone / Plaid) -> color family -> shade. Written as its
  // own standalone renderer rather than extending renderColorFamilyOptions()
  // so the plain two-level picker every other colorFamilies category
  // (Thread Color, Button Color, ...) depends on is never touched.
  //
  // patternBrowse[activeTab] tracks which pattern type is expanded (null =
  // show the pattern-type cards); patternFamilyBrowse[activeTab] tracks
  // which color family within that pattern type is expanded (null = show
  // the family cards). Both default from an existing selection so reopening
  // a tab that already has a fabric picked lands straight on the right
  // shade grid instead of back at the top.
  function findPatternTypeAndFamily(cat, name) {
    if (!cat.patternTypes || !name) return { type: null, family: null };
    for (const pt of cat.patternTypes) {
      for (const fam of pt.colorFamilies) {
        if (fam.options.some((o) => o.name === name)) return { type: pt.name, family: pt.flat ? FLAT_FAMILY : fam.name };
      }
    }
    return { type: null, family: null };
  }
  const patternBrowse = {};
  const patternFamilyBrowse = {};
  // A pattern type marked `flat` (Tonal Jacquard linings, Daniel 2026-11-06)
  // skips the color boxes: tapping it shows all its linings in one grid,
  // in color-family order.
  const FLAT_FAMILY = "__all__";

  function renderPatternTypeOptions(cat, gridId, descriptionHtml) {
    if (!(activeTab in patternBrowse)) {
      const currentName = !isSameAs(activeTab) ? order[activeTab] : null;
      const found = findPatternTypeAndFamily(cat, currentName);
      patternBrowse[activeTab] = found.type;
      patternFamilyBrowse[activeTab] = found.family;
    }
    const browsedType = patternBrowse[activeTab];

    // Level 1: pattern-type cards (Solid, Pinstripe, Herringbone, ...).
    if (browsedType === null) {
      optionsEl.innerHTML =
        "<h3>" + stepTitle(cat.label) + "</h3>" + descriptionHtml +
        '<div class="opt-grid color-family-grid" id="' +
        gridId + '"></div>';
      const grid = document.getElementById(gridId);

      renderSameAsCard(cat, grid);
      (cat.specialOptions || []).forEach((opt) => renderSwatchCard(cat, opt, grid));

      cat.patternTypes.forEach((pt) => {
        const totalShades = pt.colorFamilies.reduce((sum, f) => sum + f.options.length, 0);
        // An actual photo of one representative fabric in this pattern type
        // (see FABRIC_PATTERN_TYPES.representativeImg in catalog.js) -- so a
        // customer can see what "Plaid" or "Herringbone" actually looks like
        // before opening it, rather than a flat, meaningless color chip.
        // Falls back to the old flat swatch if a type is ever added without
        // one.
        const card = document.createElement("div");
        card.className = "opt-card color-family-card";
        const swatchHtml = pt.representativeImg
          ? '<img class="opt-swatch family-swatch" src="' + (pt.cardImg || pt.representativeImg) + '" alt="' + pt.name + '">'
          : '<div class="opt-swatch family-swatch" style="background:' + pt.swatchHex + ';"></div>';
        const optionNoun = cat.label.toLowerCase();
        card.innerHTML =
          swatchHtml +
          '<div class="opt-name">' + pt.name + "</div>" +
          '<div class="family-count">' + totalShades + " " + optionNoun + (totalShades === 1 ? "" : "s") + "</div>";
        card.onclick = () => {
          scrollToTopThenSwap(() => {
            patternBrowse[activeTab] = pt.name;
            patternFamilyBrowse[activeTab] = pt.flat ? FLAT_FAMILY : null;
            renderOptions();
          });
        };
        grid.appendChild(card);
      });
      return;
    }

    const pt = cat.patternTypes.find((p) => p.name === browsedType);
    if (pt.flat) patternFamilyBrowse[activeTab] = FLAT_FAMILY;
    const browsedFamily = patternFamilyBrowse[activeTab];

    // Level 2: color-family cards within the chosen pattern type.
    if (browsedFamily === null) {
      optionsEl.innerHTML =
        "<h3>" + stepTitle(cat.label) + "</h3>" + descriptionHtml +
        '<button type="button" class="back-to-families-btn">&larr; All ' + cat.label + "s</button>" +
        '<p class="sub">' + pt.name + (pt.themes ? ": choose a theme." : ": choose a color, then a shade.") + "</p>" +
        '<div class="opt-grid color-family-grid" id="' + gridId + '"></div>';
      optionsEl.querySelector(".back-to-families-btn").onclick = () => {
        scrollToTopThenSwap(() => {
          patternBrowse[activeTab] = null;
          renderOptions();
        });
      };
      const grid = document.getElementById(gridId);
      pt.colorFamilies.forEach((fam) => {
        const card = document.createElement("div");
        card.className = "opt-card color-family-card";
        // Same upgrade as the pattern-type cards above: an actual photo of a
        // representative fabric in this color, for every patterned type
        // (Pinstripe, Herringbone, Plaid) -- a flat color chip
        // can't show pinstripe lines, herringbone chevrons, a plaid grid, or
        // a textured weave, so it left the customer guessing what the
        // pattern actually looks like in that color. Solid keeps the flat
        // swatch (see fam.representativeImg in catalog.js, only populated
        // for non-Solid pattern types): a plain color chip is already
        // exactly what a solid fabric looks like, so a photo would add
        // nothing.
        const famSwatchHtml =
          pt.name !== "Solid" && fam.representativeImg
            ? '<img class="opt-swatch family-swatch" src="' + (fam.cardImg || fam.representativeImg) + '" alt="' + fam.name + '">'
            : '<div class="opt-swatch family-swatch" style="background:' + fam.swatchHex + ';"></div>';
        card.innerHTML =
          famSwatchHtml +
          '<div class="opt-name">' + fam.name + "</div>" +
          '<div class="family-count">' + fam.options.length + (pt.themes ? " print" : " shade") + (fam.options.length === 1 ? "" : "s") + "</div>";
        card.onclick = () => {
          scrollToTopThenSwap(() => {
            patternFamilyBrowse[activeTab] = fam.name;
            renderOptions();
          });
        };
        grid.appendChild(card);
      });
      return;
    }

    // Level 3: the actual shade grid (same swatch cards as everywhere else),
    // which can run to 40-70+ cards for a big family (Navy, Charcoal) --
    // collapse the category tab strip so this content gets the full screen.
    setTabsCollapsedOnMobile(true);
    const fam = pt.flat
      ? { name: pt.name, options: pt.colorFamilies.reduce((all, f) => all.concat(f.options), []) }
      : pt.colorFamilies.find((f) => f.name === browsedFamily);
    const backUp = cat.backToColorFamilies && !pt.flat;
    optionsEl.innerHTML =
      "<h3>" + stepTitle(cat.label) + "</h3>" + descriptionHtml +
      '<button type="button" class="back-to-families-btn">&larr; ' +
      (backUp ? (pt.themes ? "All " + pt.name : pt.name + " Colors") : "All " + cat.label + "s") + "</button>" +
      '<p class="sub">' + fam.name + ": choose one.</p>" +
      '<div class="opt-grid" id="' + gridId + '"></div>';
    // Back from a color's shades goes all the way to the step's first page,
    // unless the category sets `backToColorFamilies` (Lining): then it goes
    // one level up, to the color boxes of the same pattern type.
    optionsEl.querySelector(".back-to-families-btn").onclick = () => {
      scrollToTopThenSwap(() => {
        if (!backUp) patternBrowse[activeTab] = null;
        patternFamilyBrowse[activeTab] = null;
        renderOptions();
      });
    };
    const grid = document.getElementById(gridId);
    fam.options.forEach((opt) => renderSwatchCard(cat, opt, grid));
  }

  // Fabric browsing, color first: color cards (Black, Navy, ...) -> that
  // color's fabrics grouped under Solid / Pinstripe / Herringbone / Plaid
  // headings. Reads cat.colorFirst (see FABRIC_COLOR_FIRST in catalog.js).
  // Lining keeps the pattern-first picker above; only Fabric opts in.
  const colorFirstBrowse = {};
  const typeBrowse = {};
  let fabricTypeFilter = null; // Fabric step "Show" filter (null = all types)
  function renderColorFirstOptions(cat, gridId, descriptionHtml) {
    // Every fabric laid out as its own small swatch of the real cloth, its
    // name under it in spaced capitals. Whole grid ordered darkest to lightest. Tapping a tile opens the zoom with Confirm.
    // Quiet "Show: All · Solid · Pinstripe ..." line above the grid (Daniel,
    // 2026-11-17: sort fabrics by type, "make it a subtle option"). The pick
    // is kept while the customer moves between steps. Types come from each fabric's own
    // pattern (catalog.js), in FABRIC_TYPE_ORDER, counting only fabrics in
    // stock.
    const typeCounts = {};
    cat.colorFirst.forEach((g) => g.patterns.forEach((b) => b.options.forEach((o) => {
      if (fabricHiddenForCustomer(o, order[activeTab])) return;
      typeCounts[b.name] = (typeCounts[b.name] || 0) + 1;
    })));
    const typeNames = Object.keys(typeCounts).sort((a, b) => {
      const ia = FABRIC_TYPE_ORDER.indexOf(a), ib = FABRIC_TYPE_ORDER.indexOf(b);
      return (ia === -1 ? 99 : ia) - (ib === -1 ? 99 : ib) || a.localeCompare(b);
    });
    if (fabricTypeFilter && !typeCounts[fabricTypeFilter]) fabricTypeFilter = null;
    const filterHtml = typeNames.length > 1
      ? '<div class="fabric-type-filter" role="group" aria-label="Show fabric type"><span class="ftf-label">Show</span>' +
        [null].concat(typeNames).map((t) =>
          '<button type="button" class="ftf-btn' + (t === fabricTypeFilter ? " active" : "") + '" data-type="' + (t || "") + '" aria-pressed="' + (t === fabricTypeFilter) + '">' + (t || "All") + "</button>"
        ).join('<span class="ftf-sep" aria-hidden="true">\u00b7</span>') + "</div>"
      : "";
    optionsEl.innerHTML =
      "<h3>" + stepTitle(cat.label) + "</h3>" + descriptionHtml +
      (PRICES_HIDDEN ? "" : '<details class="fabric-why"><summary>Why do some fabrics cost more?</summary><p>' + FABRIC_PRICE_WHY + "</p></details>") + filterHtml +
      '<div class="opt-grid fabric-palette-grid" id="' + gridId + '"></div>';
    optionsEl.querySelectorAll(".ftf-btn").forEach((btn) => {
      btn.onclick = () => {
        fabricTypeFilter = btn.dataset.type || null;
        renderOptions();
      };
    });
    const grid = document.getElementById(gridId);
    renderSameAsCard(cat, grid);
    (cat.specialOptions || []).forEach((opt) => renderSwatchCard(cat, opt, grid));
    const lum = (h) => { const n = parseInt(String(h || "#808080").replace("#", ""), 16); return 0.299 * ((n >> 16) & 255) + 0.587 * ((n >> 8) & 255) + 0.114 * (n & 255); };
    // Darkness: each fabric's OWN measured darkness (OKLab lightness of its
    // sampled photo color, opt.hex) -- see the grouping/sort below.
    const lin = (v) => { v /= 255; return v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); };
    const toLab = (h) => {
      const n = parseInt(String(h || "#808080").replace("#", ""), 16);
      const r = lin((n >> 16) & 255), g = lin((n >> 8) & 255), b = lin(n & 255);
      const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
      const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
      const s2 = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
      return [0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s2, 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s2, 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s2];
    };
    const tiles = [];
    cat.colorFirst.forEach((g) => {
      g.patterns.filter((b) => !fabricTypeFilter || b.name === fabricTypeFilter).reduce((all, b) => all.concat(b.options), []).forEach((opt) => {
        // Not enough cloth at the factory (see loadFabricStock), unless it's
        // already this customer's pick.
        if (fabricHiddenForCustomer(opt, order[activeTab])) return;
        const lab = toLab(opt.hex || g.swatchHex);
        tiles.push({ opt, group: g.name, L: lab[0] });
      });
    });
    // Grouping: fabrics are kept together by color family (blacks/charcoals,
    // then each color -- blues, burgundies, browns... -- then the light
    // greys and ivories), and sorted darkest -> lightest WITHIN each family.
    // Families themselves run dark to light too: dark neutrals first, the
    // colored families ordered by their average darkness, lights last.
    const FAMILY = { "Jet Black": "dark", "Deep Charcoal": "dark", "Navy": "blue", "Aubergine": "purple", "Plum": "purple", "Mauve": "pink", "Dusty Rose": "pink", "Blush": "pink", "Burgundy": "red", "Wine": "red", "Chocolate Brown": "brown", "Forest Green": "green", "Teal": "green" };
    tiles.forEach((t) => { t.fam = FAMILY[t.group] || "light"; });
    const famL = {};
    tiles.forEach((t) => { (famL[t.fam] = famL[t.fam] || []).push(t.L); });
    const famRank = (f) => f === "dark" ? -1 : f === "light" ? 9 : famL[f].reduce((a, b) => a + b, 0) / famL[f].length;
    // Fabrics are grouped by price first (cheapest tier on top, under a
    // heading with that tier's price for the suit type being designed), then
    // by color family and darkness within each price group. The New Fabrics
    // (NEW_FABRICS in catalog.js) are mixed in with the rest (Daniel,
    // 2026-10-26: no separate New Fabrics section).
    // No prices shown (brand.js): one group, by color only.
    // Tiers with the same price for this item share one heading (e.g. both
    // $475 suit tiers), so no price shows twice.
    const priceGroup = (tier) => FABRIC_PRICE_TIERS.findIndex((_, i) => suitPriceForType(currentSuitType, i) === suitPriceForType(currentSuitType, tier));
    tiles.forEach((t) => { t.tier = PRICES_HIDDEN ? 0 : priceGroup(fabricTierOf(t.opt.name)); });
    tiles.sort((x, y) => x.tier - y.tier || famRank(x.fam) - famRank(y.fam) || x.L - y.L || (x.opt.displayName || x.opt.name).localeCompare(y.opt.displayName || y.opt.name));
    // Display: each tile is the real cloth (assets/fabric-chip-*.webp, 6 cm of
    // the same fabric the suit picture wears, scripts/make_jacket_cloth.py)
    // in its true color, with the name underneath so nothing covers the
    // pattern (Daniel 2026-12-27: "Fix the swatches too").
    let lastTier = null;
    const divider = (cls, text) => {
      const h = document.createElement("h4");
      h.className = cls;
      h.textContent = text;
      grid.appendChild(h);
    };
    const priceText = (tier) => (isJacketOnlyType(currentSuitType) ? "Jacket " : isPantsOnlyType(currentSuitType) ? "Pants " : isVestOnlyType(currentSuitType) ? "Vest " : "Suit ") + "$" + suitPriceForType(currentSuitType, tier);
    // Admin "My Cost": the whole item made in one fabric, priced at its tier.
    const tileCost = (code) => {
      const sel = { fabric: code };
      return itemFactoryCostUsd(currentSuitType, isPantsOnlyType(currentSuitType) ? null : sel, sel, sel);
    };
    const tierProfitText = (tier) => {
      const price = suitPriceForType(currentSuitType, tier);
      const ps = tiles.filter((x) => x.tier === tier).map((x) => myCostProfit(price, tileCost(x.opt.name))).filter((v) => v != null);
      if (!ps.length) return "";
      const lo = Math.min.apply(null, ps), hi = Math.max.apply(null, ps);
      return " \u00b7 you make " + moneyText(lo) + (hi - lo >= 1 ? "\u2013" + moneyText(hi) : "");
    };
    tiles.forEach((t) => {
      if (t.tier !== lastTier && !PRICES_HIDDEN) {
        lastTier = t.tier;
        divider("opt-section-divider", priceText(t.tier) + (qaShowMyCost && adminCosts ? tierProfitText(t.tier) : ""));
        const why = document.createElement("span");
        why.className = "price-note";
        why.textContent = FABRIC_PRICE_NOTES[t.tier] || "";
        grid.lastElementChild.appendChild(why);
      }
      renderSwatchCard(cat, t.opt, grid);
      const card = grid.lastElementChild;
      if (!card) return;
      card.classList.add("fabric-tile", "cloth-tile");
      const cloth = card.querySelector("img.opt-swatch");
      if (cloth && t.opt.img) {
        const photo = cloth.src;
        cloth.onerror = () => { cloth.onerror = null; cloth.src = photo; };
        cloth.src = t.opt.img.replace("jacket-fabric-", "fabric-chip-").replace(/\.jpg$/, ".webp?v=2");
      }
      if (qaShowMyCost && adminCosts && !PRICES_HIDDEN) {
        const line = document.createElement("span");
        line.className = "my-cost-tile";
        line.style.cssText = "display:block;font-size:10px;line-height:1.3;letter-spacing:0;text-transform:none;opacity:.85;margin-top:4px";
        const price = suitPriceForType(currentSuitType, t.tier);
        const cost = tileCost(t.opt.name);
        line.textContent = cost == null ? "cost ?" : "cost " + moneyText(cost) + " \u00b7 make " + moneyText(myCostProfit(price, cost));
        card.appendChild(line);
      }
    });
  }

  // Flat color palette (used by every thread color step): every color is its
  // own small tile in its real color with the name in spaced capitals,
  // grouped by color under small headings -- same look as the Fabric step.
  // Tapping a tile selects it. "Same as Jacket" / "Match Fabric Color" sit on
  // top as slim banners.
  // What a monogram is stitched onto, so its thread colors can be shown on
  // it: the suit fabric (Daniel, 2026-11-01: "should be on the fabric", not
  // the lining), or the felt under the collar when a custom felt is picked.
  // Returns { img, name, what } or null when nothing is picked yet.
  function monogramBackdrop() {
    const place = order.monogram;
    if (!place || place === "No Monogram Need") return null;
    const fromOpt = (key, what) => {
      const val = resolvedValue(key);
      const o = val && catalog[key] && catalog[key].options.find((x) => x.name === val);
      return o && o.img && !o.matchesFabric && !o.uploadPhoto ? { img: o.img, name: o.displayName || o.name, what } : null;
    };
    const fabric = () => fromOpt("fabric", "fabric");
    if (/Collar/.test(place) && order.feltundercollar === "Customer-Appointed Felt" && catalog.feltColor) return fromOpt("feltColor", "felt") || fabric();
    return fabric();
  }

  function renderFlatColorTiles(cat, gridId, descriptionHtml) {
    const backdrop = activeTab === "monogramThreadColor" ? monogramBackdrop() : null;
    if (backdrop) ensureMonogramFonts();
    const backdropNote = backdrop
      ? '<p class="mono-backdrop-note"><span class="mono-backdrop-chip" style="background-image:url(\'' + backdrop.img + '\');"></span>Shown on your ' + backdrop.what + " (" + wizEsc(backdrop.name) + ") so you can match it.</p>"
      : "";
    optionsEl.innerHTML =
      "<h3>" + stepTitle(cat.label) + "</h3>" + descriptionHtml +
      "" + backdropNote + '<div class="opt-grid fabric-palette-grid' + (backdrop ? " mono-backdrop-grid" : "") + (/^monogram/.test(activeTab) ? " mono-step" : "") + '" id="' + gridId + '"></div>';
    const grid = document.getElementById(gridId);
    renderSameAsCard(cat, grid);
    const sameAsResolver = sameAsResolvers[activeTab];
    (cat.specialOptions || []).forEach((opt) => {
      if (sameAsResolver && opt.name === sameAsResolver() && order[activeTab] !== opt.name) return;
      renderSwatchCard(cat, opt, grid);
      if (grid.lastElementChild) grid.lastElementChild.classList.add("same-as-card");
    });
    const lin = (v) => { v /= 255; return v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); };
    const okL = (h) => {
      const n = parseInt(String(h || "#808080").replace("#", ""), 16);
      const r = lin((n >> 16) & 255), g = lin((n >> 8) & 255), b = lin(n & 255);
      return 0.2104542553 * Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b) + 0.793617785 * Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b) - 0.0040720468 * Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
    };
    // Colors are grouped under a few plain headings (all the reds together,
    // all the blues together...) built from the catalog's own color
    // families, then sorted darkest -> lightest inside each group.
    const DISPLAY_GROUPS = [
      ["Black, Gray & White", ["Black", "Gray", "White & Ivory"]],
      ["Red, Wine & Pink", ["Red & Wine", "Pink & Magenta"]],
      ["Orange & Brown", ["Orange", "Brown & Tan"]],
      ["Yellow & Gold", ["Yellow & Gold"]],
      ["Green & Olive", ["Olive & Green-Yellow", "Green", "Teal"]],
      ["Blue & Navy", ["Navy", "Blue"]],
      ["Purple", ["Purple & Indigo"]],
    ];
    const groups = DISPLAY_GROUPS.map(([label, fams]) => ({ label, fams, colors: [] }));
    cat.colorFamilies.forEach((f) => {
      let g = groups.find((x) => x.fams.includes(f.name));
      if (!g) { g = { label: f.name, fams: [f.name], colors: [] }; groups.push(g); } // safety net: an unmapped family still shows
      g.colors = g.colors.concat(f.options);
    });
    const colors = [];
    groups.filter((g) => g.colors.length).forEach((g) => {
      g.colors.sort((a, b) => okL(a.hex) - okL(b.hex) || (a.displayName || a.name).localeCompare(b.displayName || b.name));
      g.colors.forEach((opt, i) => colors.push({ opt, heading: i === 0 ? g.label : null }));
    });
    colors.forEach(({ opt, heading }) => {
      if (heading) {
        const h = document.createElement("h4");
        h.className = "opt-section-divider";
        h.textContent = heading;
        grid.appendChild(h);
      }
      renderSwatchCard(cat, opt, grid);
      const card = grid.lastElementChild;
      if (!card) return;
      card.classList.add("fabric-tile");
      if (backdrop) {
        // The thread color shown as the customer's own monogram, stitched
        // on their lining/fabric photo; the color name sits in a band below.
        card.classList.add("mono-on-backdrop");
        card.style.backgroundImage = "url('" + backdrop.img + "')";
        const fcat = catalog.monogramFont;
        const fontOpt = fcat && fcat.options.find((o) => o.name === order.monogramFont);
        const raw = String(customTexts.monogram || "").replace(/\(\/\)/g, " ").trim();
        const sample = document.createElement("div");
        sample.className = "mono-sample";
        if (fontOpt) sample.setAttribute("style", monogramFontStyle(fontOpt).replace(/&#39;/g, "'"));
        sample.style.setProperty("color", opt.hex, "important");
        sample.textContent = raw ? (raw.length > 6 ? raw.slice(0, 6) : raw) : "ABC";
        card.insertBefore(sample, card.querySelector(".opt-name"));
        return;
      }
      card.style.background = opt.hex;
      card.style.color = okL(opt.hex) > 0.62 ? "#1c1814" : "#ffffff";
    });
  }

  function renderOptions() {
    clearHover(true);
    const cat = catalog[activeTab];
    // Color lists (thread, button and felt colors, lining, fabric) keep
    // their small grid on phones; every other step is one swipe row
    // (Daniel 2026-11-24: "everything besides the buttons and lining and
    // thread color should be scrolled horizontally").
    // Linings: landscape pictures, edge to edge (option-list.css, .lining-list).
    optionsEl.classList.toggle("lining-list", activeTab === "lining");
    optionsEl.classList.toggle("color-list", !!(cat.colorFamilies || cat.patternTypes || cat.colorFirst || cat.flatColorTiles));
    const gridId = ids.tabs + "OptGrid";
    // Default to the tab strip being expanded -- only the leaf-level shade
    // grid (reached via a color family) collapses it, and it does so
    // itself, below, after this runs.
    setTabsCollapsedOnMobile(false);
    // A category can carry an optional one-line "description" (see e.g.
    // facing in catalog.js) explaining a term customers may not know on
    // sight -- shown above the usual selection hint when present.
    const stepHelp = cat.description || (typeof STEP_HELP !== "undefined" && STEP_HELP[cat.label]) || "";
    const briefHelp = typeof STAGE_HELP !== "undefined" ? STAGE_HELP[cat.label] : "";
    let descriptionHtml = stepHelp ? '<p class="cat-description">' + twoWordings(stepHelp, briefHelp) + "</p>" : "";
    // Fabric step: the tiles are only color approximations -- the real cloth
    // shows when a tile is tapped (zoom with Confirm). Say so plainly
    // (Daniel, 2026-11-08: "make it clear ... select the fabric to see it").
    if (activeTab === "fabric") descriptionHtml += '<p class="fabric-tap-hint"><span class="fabric-tap-hint-icon" aria-hidden="true"><svg viewBox="0 0 24 24" width="20" height="20"><circle cx="10.5" cy="10.5" r="6.5" fill="none" stroke="currentColor" stroke-width="2.4"/><path d="M15.5 15.5L21 21" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"/></svg></span><span><strong>Tap any fabric to see it up close.</strong><small>See the real cloth before you choose.</small></span></p>';

    // A step a preset narrows to a few options (e.g. its 4 fabrics) shows
    // them as plain picture cards instead of the full color/pattern browser.
    const presetLimited = !!(preset && preset.allowed && preset.allowed[activeTab]);

    if (cat.colorFirst && !presetLimited) {
      renderColorFirstOptions(cat, gridId, descriptionHtml);
      return;
    }

    if (cat.flatColorTiles) {
      renderFlatColorTiles(cat, gridId, descriptionHtml);
      return;
    }

    if (cat.patternTypes && !presetLimited) {
      renderPatternTypeOptions(cat, gridId, descriptionHtml);
      return;
    }

    if (cat.colorFamilies) {
      renderColorFamilyOptions(cat, gridId, descriptionHtml);
      return;
    }

    // The Monogram Font step shows the monogram's own text box too, so the
    // customer can retype it and watch every font card update.
    const textKey = cat.fontCards ? "monogram" : activeTab;
    const ti = catalog[textKey] && catalog[textKey].textInput;
    // The box only appears once a real option (not "No Monogram") is picked.
    const showTextBox = !!ti && !!order[textKey] && order[textKey] !== ti.skipWhen;
    if (cat.fontCards || textKey === "monogram") ensureMonogramFonts();
    // The font picked on the monogram step starts on the first font, so the
    // customer only has to change it if they want another.
    if (showTextBox && textKey === "monogram" && catalog.monogramFont && catalog.monogramFont.inlineWith && isApplicable("monogramFont") && !order.monogramFont) {
      order.monogramFont = catalog.monogramFont.options[0].name;
    }
    const fontOpt = textKey === "monogram" && catalog.monogramFont && isApplicable("monogramFont")
      ? catalog.monogramFont.options.find((o) => o.name === order.monogramFont) : null;
    const textBoxHtml = showTextBox
      ? '<div class="measure-field mono-text-card"><label for="catText">' + ti.label + (fontOpt ? ' <span class="mono-font-tag">in ' + (fontOpt.displayName || fontOpt.name) + "</span>" : "") + "</label>" +
        '<div class="measure-input-wrap"><input type="text" id="catText" maxlength="' + (ti.maxLength || 40) + '" placeholder="' + ti.placeholder + '" autocomplete="off" autocapitalize="words" spellcheck="false"' + (fontOpt ? ' class="mono-in-font" style="' + monogramFontStyle(fontOpt) + '"' : "") + "></div>" +
        (textKey === "monogram" ? '<div class="mono-text-status" id="catTextStatus"></div>' : "") +
        (ti.hint ? '<div class="mono-text-hint">' + ti.hint + "</div>" : "") + "</div>"
      : "";
    optionsEl.innerHTML =
      "<h3>" + stepTitle(cat.label) + "</h3>" + descriptionHtml +
      "" + textBoxHtml + '<div class="opt-grid' + (cat.compactCards ? " compact-cards" : "") + (/^monogram/.test(activeTab) ? " mono-step" : "") + '" id="' +
      gridId + '"></div>';
    if (showTextBox && textKey === "monogram" && !cat.fontCards) renderInlineFonts();
    if (showTextBox) {
      const textEl = document.getElementById("catText");
      const statusEl = document.getElementById("catTextStatus");
      const tabAtText = textKey;
      textEl.value = customTexts[tabAtText] || "";
      const showStatus = () => {
        if (!statusEl) return;
        const t = String(textEl.value || "").trim();
        const problem = t ? monogramTextProblem(t) : "";
        statusEl.className = "mono-text-status" + (problem ? " is-error" : "");
        statusEl.textContent = problem || (t ? monogramTextUnits(t) + " of " + MONOGRAM_TEXT_RULES.maxUnits + " used" : "");
      };
      showStatus();
      textEl.addEventListener("input", () => {
        customTexts[tabAtText] = textEl.value;
        showStatus();
        // Font cards show the typed text live.
        if (cat.fontCards || textKey === "monogram") {
          const html = monogramPreviewHtml(textEl.value);
          optionsEl.querySelectorAll(".font-swatch").forEach((el) => { el.innerHTML = html; });
        }
        renderSummary();
        saveDraft();
      });
    }
    const grid = document.getElementById(gridId);

    const resolver = sameAsResolvers[activeTab];
    renderSameAsCard(cat, grid);

    let lastSection = null;
    allowedOptions(activeTab).forEach((opt) => {
      // Skip a regular option that's identical to the "Same as Jacket" card
      // above (e.g. don't show "Navy Blue" twice when the jacket is already
      // Navy Blue) -- unless it's the customer's own direct pick already on
      // file, so an existing selection never silently disappears.
      if (resolver && opt.name === resolver() && order[activeTab] !== opt.name) return;
      // Optional small section divider (e.g. Single vs Double Breasted):
      // an option can carry a `section` label; a heading is drawn whenever
      // it changes from the previous option's.
      if (opt.section && opt.section !== lastSection && !presetLimited) {
        const h = document.createElement("h4");
        h.className = "opt-section-divider";
        h.textContent = opt.section;
        grid.appendChild(h);
        lastSection = opt.section;
      }
      renderSwatchCard(cat, opt, grid);
    });
    renderInlineMore();
  }

  // A small optional section under a step's cards that the customer can
  // open (catalog `inlineWith` + `defaultOption`, e.g. the handmade
  // Lapel Buttonhole Styles on the Lapel Buttonhole step). It stays closed
  // until tapped, or opens by itself when a non-default choice is on file.
  // Picking a card keeps the customer on this step.
  const inlineMoreOpen = {};
  function renderInlineMore() {
    keys.forEach((k) => {
      const icat = catalog[k];
      // Shown at the top of the parent step, even before the parent is
      // picked (picking a style then also picks the parent's
      // `parentDefault`, e.g. One on Left Lapel); hidden once the parent is
      // set to the value that rules it out (No Buttonhole).
      const req = icat.requiresOtherThan;
      const parentEmpty = !!(req && !order[req.key]);
      if (!icat || icat.inlineWith !== activeTab || !icat.defaultOption || !(isApplicable(k) || (parentEmpty && icat.parentDefault))) return;
      if (preset && preset.steps && preset.steps.indexOf(k) === -1 && preset.steps.indexOf(activeTab) === -1) return;
      const current = order[k] || icat.defaultOption;
      // Full preview: an open row of cards under the step's own cards, so
      // each style can be tried on the picture (Daniel 2026-12-14: "unclear
      // how to select and not user-friendly when in full preview mode").
      if (stageOnNow()) { renderInlineRow(k, icat, current, req); return; }
      const isOpen = inlineMoreOpen[k] != null ? inlineMoreOpen[k] : current !== icat.defaultOption;
      const box = document.createElement("details");
      box.className = "inline-more";
      if (isOpen) box.open = true;
      const curOpt = icat.options.find((o) => o.name === current);
      const summary = document.createElement("summary");
      summary.innerHTML = '<span class="inline-more-title">' + (icat.inlineToggleLabel || icat.label) + "</span>" +
        '<span class="inline-more-val">' + (current === icat.defaultOption ? "Optional" : wizEsc(curOpt ? curOpt.displayName || curOpt.name : current)) + "</span>";
      box.appendChild(summary);
      box.addEventListener("toggle", () => {
        inlineMoreOpen[k] = box.open;
        if (box.open) cancelAutoAdvance();
      });
      if (icat.description) {
        const d = document.createElement("p");
        d.className = "inline-more-desc";
        d.textContent = icat.description;
        box.appendChild(d);
      }
      const g = document.createElement("div");
      g.className = "opt-grid compact-cards inline-more-grid";
      // The default (Machine Sewn) has no card: tapping the picked style
      // again goes back to it.
      icat.options.filter((opt) => opt.name !== icat.defaultOption).forEach((opt) => {
        const card = document.createElement("div");
        const shown = opt.displayName || opt.name;
        card.className = "opt-card" + (current === opt.name ? " selected" : "");
        card.innerHTML = '<img class="opt-swatch" src="' + opt.img + '" alt="' + wizEsc(shown) + '" loading="lazy" decoding="async"><div class="opt-name">' + cardName(shown) + "</div>";
        // Handmade buttonhole pictures switch to the customer's Lapel
        // Buttonhole Color once one is picked (Daniel, 2026-11-13).
        // They also sit on the customer's fabric (like the monogram colors).
        if (icat.tintWithColorOf) {
          const fabVal = resolvedValue("fabric");
          const fab = fabVal && catalog.fabric && catalog.fabric.options.find((x) => x.name === fabVal);
          const bgSrc = fab && fab.img && !fab.matchesFabric && !fab.uploadPhoto ? fab.img : null;
          tintThreadImg(card.querySelector("img"), opt.img, threadHexFor(icat.tintWithColorOf), bgSrc);
        }
        hoverPreview(card, k, opt.name);
        card.onclick = () => {
          cancelAutoAdvance();
          clearHover(true);
          const off = order[k] === opt.name;
          order[k] = off ? icat.defaultOption : opt.name;
          const parentWasEmpty = !!(req && !order[req.key]);
          if (!off && parentWasEmpty) order[req.key] = icat.parentDefault;
          g.querySelectorAll(".opt-card").forEach((c) => c.classList.toggle("selected", !off && c === card));
          summary.querySelector(".inline-more-val").textContent = off ? "Optional" : shown;
          if (!embedQuiet) markDesignStarted();
          // A pick folds the section back up.
          if (!off) { inlineMoreOpen[k] = false; box.open = false; }
          if (parentWasEmpty && !off) { renderOptionsInPlace(); renderTabs(); renderSummary(); saveDraft(); return; }
          renderTabs();
          renderSummary();
          saveDraft();
        };
        g.appendChild(card);
      });
      box.appendChild(g);
      const mainGrid = optionsEl.querySelector(".opt-grid");
      if (mainGrid) mainGrid.insertAdjacentElement("beforebegin", box);
      else optionsEl.appendChild(box);
    });
  }
  function stageOnNow() {
    const sec = designerGridEl.closest(".designer");
    return !!(sec && sec.classList.contains("stage-on") && !embedHost);
  }
  // The Full preview look of renderInlineMore: a titled row with every
  // style, the default (Machine Sewn) first, always open.
  function renderInlineRow(k, icat, current, req) {
    const box = document.createElement("div");
    box.className = "inline-row";
    const nameOf = (o) => (o ? o.displayName || o.name : "");
    const head = document.createElement("div");
    head.className = "inline-row-head";
    head.innerHTML = '<span class="inline-row-title">' + wizEsc(icat.stageLabel || icat.label) + '</span><span class="inline-row-val"></span>';
    const val = head.querySelector(".inline-row-val");
    const setVal = (name) => { val.textContent = nameOf(icat.options.find((o) => o.name === name)) || name; };
    setVal(current);
    box.appendChild(head);
    const g = document.createElement("div");
    g.className = "opt-grid compact-cards inline-row-grid";
    const fabVal = resolvedValue("fabric");
    const fab = fabVal && catalog.fabric && catalog.fabric.options.find((x) => x.name === fabVal);
    const bgSrc = fab && fab.img && !fab.matchesFabric && !fab.uploadPhoto ? fab.img : null;
    icat.options.forEach((opt) => {
      const card = document.createElement("div");
      const shown = opt.name === icat.defaultOption ? (opt.stageName || nameOf(opt)) : nameOf(opt);
      card.className = "opt-card" + (current === opt.name ? " selected" : "");
      // The default has no picture of its own here: a plain tile.
      card.innerHTML = (opt.name === icat.defaultOption ? '<div class="opt-swatch inline-row-plain" aria-hidden="true">' + wizEsc(icat.defaultTileText || "Standard") + "</div>" :
        '<img class="opt-swatch" src="' + opt.img + '" alt="' + wizEsc(shown) + '" loading="lazy" decoding="async">') + '<div class="opt-name">' + cardName(shown) + "</div>";
      if (icat.tintWithColorOf && opt.name !== icat.defaultOption) tintThreadImg(card.querySelector("img"), opt.img, threadHexFor(icat.tintWithColorOf), bgSrc);
      hoverPreview(card, k, opt.name);
      card.onclick = () => {
        cancelAutoAdvance();
        clearHover(true);
        order[k] = opt.name;
        const parentWasEmpty = !!(req && !order[req.key]);
        if (opt.name !== icat.defaultOption && parentWasEmpty) order[req.key] = icat.parentDefault;
        g.querySelectorAll(".opt-card").forEach((c) => c.classList.toggle("selected", c === card));
        setVal(opt.name);
        if (!embedQuiet) markDesignStarted();
        if (parentWasEmpty && opt.name !== icat.defaultOption) { renderOptionsInPlace(); renderTabs(); renderSummary(); saveDraft(); return; }
        renderTabs();
        renderSummary();
        saveDraft();
      };
      g.appendChild(card);
    });
    box.appendChild(g);
    const grids = optionsEl.querySelectorAll(".opt-grid");
    const mainGrid = grids.length ? grids[grids.length - 1] : null;
    if (mainGrid) mainGrid.insertAdjacentElement("afterend", box);
    else optionsEl.appendChild(box);
  }
  // Turning Full preview on or off redraws a step that has such a row.
  (function watchStageForInline() {
    const sec = designerGridEl.closest(".designer");
    if (!sec || !window.MutationObserver) return;
    let was = sec.classList.contains("stage-on");
    new MutationObserver(() => {
      const now = sec.classList.contains("stage-on");
      if (now === was) return;
      was = now;
      if (keys.some((k) => catalog[k].inlineWith === activeTab && catalog[k].defaultOption)) renderOptionsInPlace();
      else { syncRow(); fitGrid(); }
    }).observe(sec, { attributes: true, attributeFilter: ["class"] });
  })();
  // The real thread color for a color step: the picked color's hex, or for
  // "Match Fabric Color" the thread closest to the fabric. Null until the
  // customer has picked a color (the pictures then stay light blue).
  function threadHexFor(colorKey) {
    const ccat = catalog[colorKey];
    const v = order[colorKey];
    if (!ccat || !v) return null;
    const o = ccat.options.find((x) => x.name === v);
    if (!o) return null;
    if (o.matchesFabric) {
      const best = resolveBestMatchOption(ccat);
      return best ? best.hex : null;
    }
    return o.hex || null;
  }

  // Inline choices with a default (Machine Sewn) count as answered.
  function fillInlineDefaults() {
    keys.forEach((k) => {
      const c = catalog[k];
      if (c && c.defaultOption && !order[k] && isApplicable(k)) order[k] = c.defaultOption;
    });
  }

  // The Monogram Font picker: a small row of font buttons inside the
  // monogram box, each name shown in its own font. Picking one keeps the
  // customer on this step and switches the typed text to that font.
  function renderInlineFonts() {
    const fcat = catalog.monogramFont;
    if (!fcat || fcat.inlineWith !== "monogram" || !isApplicable("monogramFont")) return;
    const box = optionsEl.querySelector(".mono-text-card");
    if (!box) return;
    const row = document.createElement("div");
    row.className = "mono-font-row";
    row.setAttribute("role", "radiogroup");
    row.setAttribute("aria-label", fcat.label);
    fcat.options.forEach((opt) => {
      const chip = document.createElement("button");
      chip.type = "button";
      chip.className = "mono-font-chip" + (order.monogramFont === opt.name ? " selected" : "");
      chip.setAttribute("role", "radio");
      chip.setAttribute("aria-checked", order.monogramFont === opt.name ? "true" : "false");
      chip.setAttribute("style", monogramFontStyle(opt).replace(/&#39;/g, "'"));
      chip.textContent = opt.displayName || opt.name;
      chip.onclick = () => {
        order.monogramFont = opt.name;
        row.querySelectorAll(".mono-font-chip").forEach((c) => {
          c.classList.toggle("selected", c === chip);
          c.setAttribute("aria-checked", c === chip ? "true" : "false");
        });
        const input = document.getElementById("catText");
        if (input) {
          input.classList.add("mono-in-font");
          input.setAttribute("style", monogramFontStyle(opt).replace(/&#39;/g, "'"));
        }
        const tag = box.querySelector(".mono-font-tag");
        if (tag) tag.textContent = "in " + (opt.displayName || opt.name);
        if (!embedQuiet) markDesignStarted();
        renderTabs();
        renderSummary();
        saveDraft();
      };
      row.appendChild(chip);
    });
    const label = document.createElement("div");
    label.className = "mono-font-label";
    label.textContent = "Font";
    const inputWrap = box.querySelector(".measure-input-wrap");
    (inputWrap || box.lastChild).insertAdjacentElement("afterend", row);
    row.insertAdjacentElement("beforebegin", label);
    // Keep the picked font in view when it's past the edge of the row.
    const picked = row.querySelector(".mono-font-chip.selected");
    if (picked) row.scrollLeft = Math.max(0, picked.offsetLeft - row.offsetLeft - 8);
  }

  function renderSummary() {
    if (typeof refreshDesignerPrice === "function") refreshDesignerPrice();
    renderWizard();
    summaryRowsEl.innerHTML = "";
    keys.filter(isApplicable).forEach((key) => {
      const row = document.createElement("div");
      row.className = "summary-row";
      row.innerHTML = "<span>" + catalog[key].label + "</span><span>" + (displayValue(key) || "—") + "</span>";
      summaryRowsEl.appendChild(row);
    });
    changeListeners.forEach((fn) => { try { fn(); } catch (e) { /* a listener's problem never blocks the designer */ } });
  }

  renderTabs();
  renderOptions();
  renderSummary();

  return {
    isComplete: () => (fillInlineDefaults(), keys.filter(isApplicable).every((k) => order[k] && !textMissing(k))),
    missingLabels: () => (fillInlineDefaults(), keys.filter(isApplicable).filter((k) => !order[k] || textMissing(k)).map((k) => catalog[k].label)),
    // Free-text answers by category key (e.g. { monogram: "ABC" }) -- only
    // those that currently apply.
    getTexts: () => {
      const out = {};
      keys.filter(isApplicable).forEach((k) => { const t = textShown(k); if (t) out[k] = t; });
      return out;
    },
    setTexts: (saved) => { Object.keys(saved || {}).forEach((k) => { if (catalog[k] && catalog[k].textInput) customTexts[k] = String(saved[k]); }); },
    buildRow: () => {
      const row = {};
      // An inapplicable category (e.g. Monogram Thread Color with no
      // monogram chosen) is left out of the row entirely rather than
      // written as null -- same effect on an insert, and it can't ever
      // clobber a value stored earlier if the category briefly toggled.
      keys.filter(isApplicable).forEach((key) => { row[catalog[key].column] = resolvedValue(key); });
      return row;
    },
    // { label, value } for every choice that applies, in step order, with
    // the same wording as the designer's Review sheet. Used by the
    // "Review your selections" sheet under the finished suit picture.
    reviewRows: () => {
      reconcileSelections();
      return keys.filter(isApplicable).map((k) => ({ label: catalog[k].label, value: displayValue(k) || "" }));
    },
    // Selected option display names, keyed by catalog key (e.g. "collar" -> "Notch Lapel").
    // Used to fill in the order summary. Any "same as jacket" links are
    // resolved to the real fabric name here, not left as an internal marker.
    getSelections: () => {
      reconcileSelections();
      const result = {};
      keys.filter(isApplicable).forEach((key) => { result[key] = resolvedValue(key); });
      return result;
    },
    // Re-runs the three render functions with no selection changes -- used by
    // the QA "Raw Fabric Codes" toggle so flipping it updates whatever's
    // already on screen immediately, instead of only taking effect the next
    // time the customer navigates to a tab.
    refreshDisplay: () => {
      renderTabs();
      renderOptions();
      renderSummary();
    },
    // The customer's own lining photo (data URL) while it is the chosen
    // lining, else null. Used when the suit is added to the cart.
    getLiningPhoto: () => (selectedIsUpload("lining") ? customPhotos.lining || null : null),
    // Restores a photo (from sessionStorage) BEFORE setSelections.
    setLiningPhoto: (dataUrl) => { if (dataUrl) customPhotos.lining = dataUrl; },
    // Re-applies a saved set of selections (used to restore a draft on reload).
    setSelections: (saved) => {
      keys.forEach((k) => {
        if (saved[k]) order[k] = saved[k];
      });
      reconcileSelections();
      renderTabs();
      renderOptions();
      renderSummary();
    },
    // Jumps back to the first tab (Fabric) -- called every time this
    // designer's page is navigated to, so it never opens on whatever tab
    // happened to be open last.
    // First question still unanswered (in step order), or null when done.
    firstMissingKey: () => (fillInlineDefaults(), keys.filter(isApplicable).find((k) => !order[k] || textMissing(k)) || null),
    // Loads a preset (CLASSIC_SUIT_PRESET.jacket / .pants) or, with null,
    // goes back to the fully custom designer. Picks outside the preset's
    // allowed options are cleared; its fixed answers are filled in.
    setPreset: (p) => {
      // Leaving a preset (for the custom designer or another preset) starts
      // the design fresh -- otherwise its fixed answers would stay behind as
      // if the customer had picked them.
      const leaving = !!preset && preset !== (p || null);
      preset = p || null;
      if (leaving) keys.forEach((k) => { order[k] = null; });
      if (preset && preset.steps.indexOf(activeTab) === -1) activeTab = preset.steps[0] || keys[0];
      reconcileSelections();
      renderTabs();
      renderOptions();
      renderSummary();
    },
    // Off for pants ordered on their own: no "Same as Jacket" cards, and any
    // "same as" answer already picked is cleared so it gets asked again.
    setSameAsEnabled: (on) => {
      if (on) sameAsResolvers = allSameAsResolvers;
      else {
        Object.keys(allSameAsResolvers).forEach((k) => { if (order[k] === sameAsSentinel(k)) order[k] = null; });
        sameAsResolvers = {};
      }
      reconcileSelections();
      renderTabs();
      renderOptions();
      renderSummary();
    },
    // Whether the customer has answered any question they were actually
    // asked (a preset's own filled-in answers don't count).
    // A catalog `preselect` (Working Buttonholes, filled in on every new
    // suit) isn't the customer's own work either.
    hasUserChoices: () => keys.filter(isShown).some((k) => order[k] && order[k] !== catalog[k].preselect),
    // Same move as tapping a progress segment (scrolls up, then swaps).
    showTab: (k) => { if (keys.indexOf(k) !== -1 && k !== activeTab) switchTab(k); },
    // Redraws the step progress bar (e.g. after admin status changes).
    refreshProgress: () => renderWizard(),
    resetToFirstTab: () => {
      closeReview();
      activeTab = keys.find(isShown) || keys[0];
      renderTabs();
      renderOptions();
    },
    // Used by the browser Back/Forward buttons (see "BROWSER HISTORY" below).
    getActiveTab: () => activeTab,
    setActiveTab: (k) => {
      if (keys.indexOf(k) === -1) return;
      closeReview();
      activeTab = catalog[k].inlineWith || k;
      renderTabs();
      renderOptions();
    },
    // ---- Interactive jacket (jacket-studio.js) hooks ----
    catalog: catalog,
    keys: keys.slice(),
    isShown: (k) => !!catalog[k] && isShown(k),
    // Filled in by the other picks and skipped (see onlyAllowedValue).
    isAutoSet: (k) => !!catalog[k] && !!(fixedBySelectionValue(k) || onlyAllowedValue(k)),
    // A pick made inside another step (Lapel Buttonhole Style) that applies now.
    isInlineOn: (k) => !!catalog[k] && !!catalog[k].inlineWith && isApplicable(k),
    // The options a step offers right now (same filtering as its cards).
    // Used by Build From a Photo (photo-suit.js) for its quick edits.
    allowedFor: (k) => (catalog[k] ? allowedOptions(k) : []),
    displayValue: (k) => (catalog[k] ? displayValue(k) : ""),
    // Raw stored values (the same ones the order uses), without resolving
    // or reconciling -- cheap enough to read on every jacket redraw.
    rawSelections: () => Object.assign({}, order),
    getTextsRaw: () => Object.assign({}, customTexts),
    onChange: (fn) => { changeListeners.push(fn); },
    // The option the mouse is resting on ({ key, value }) or null; see
    // hoverPreview above.
    hoverSelection: () => (hover ? { key: hover.key, value: hover.value } : null),
    onHover: (fn) => { hoverListeners.push(fn); },
    openReview: () => openReview(),
    setReviewRowHandler: (fn) => { reviewRowHandler = fn || null; },
    // Moves this designer's own options element into hostEl (the jacket's
    // panel) and shows question k there; unembedOptions() puts it back.
    embedOptions: (hostEl, k, opts) => {
      cancelAutoAdvance();
      closeReview();
      embedHost = hostEl;
      embedQuiet = !!(opts && opts.quiet);
      if (optionsEl.parentNode !== hostEl) hostEl.appendChild(optionsEl);
      if (keys.indexOf(k) !== -1) activeTab = catalog[k].inlineWith || k;
      renderTabs();
      renderOptions();
      hostEl.scrollTop = 0;
    },
    unembedOptions: () => {
      if (!embedHost) return;
      embedHost = null;
      embedQuiet = false;
      optionsHomeMarker.parentNode.insertBefore(optionsEl, optionsHomeMarker);
      renderTabs();
      renderOptions();
    },
    isEmbedded: () => !!embedHost,
    // Wipes every selection back to blank and returns to the first tab --
    // used by "Start Over", as opposed to setSelections (which only fills
    // in whatever a saved draft actually had).
    resetSelections: () => {
      closeReview();
      keys.forEach((k) => { order[k] = null; });
      Object.keys(customPhotos).forEach((k) => { delete customPhotos[k]; });
      Object.keys(customTexts).forEach((k) => { delete customTexts[k]; });
      Object.keys(familyBrowse).forEach((k) => { delete familyBrowse[k]; });
      Object.keys(otherColorBrowse).forEach((k) => { delete otherColorBrowse[k]; });
      Object.keys(colorFirstBrowse).forEach((k) => { delete colorFirstBrowse[k]; });
      Object.keys(typeBrowse).forEach((k) => { delete typeBrowse[k]; });
      applyPresetFixed();
      activeTab = keys.find(isShown) || keys[0];
      renderTabs();
      renderOptions();
      renderSummary();
    },
  };
}

const jacketDesigner = createDesigner(
  JACKET_CATALOG,
  {
    tabs: "tabs",
    options: "options",
    summaryRows: "summaryRows",
    continueBtn: "continueBtn",
  },
  null,
  JACKET_CATALOG_GROUPS
);

const pantsDesigner = createDesigner(
  PANTS_CATALOG,
  {
    tabs: "pantsTabs",
    options: "pantsOptions",
    summaryRows: "pantsSummaryRows",
    continueBtn: "continuePantsBtn",
  },
  {
    // Lets the customer pick "Same as Jacket" for pants fabric (and now the
    // button nail sewing method, and the thread colors below) instead of
    // choosing again -- stays linked even if they go back and change the
    // jacket's choice afterward.
    fabric: () => jacketDesigner.getSelections().fabric,
    buttonNail: () => jacketDesigner.getSelections().buttonNail,
    threadColor: () => jacketDesigner.getSelections().threadColor,
    // (The jacket's front and sleeve buttonholes, not the lapel one.)
    buttonholeThreadColor: () => jacketDesigner.getSelections().frontButtonholeThreadColor,
    monogramThreadColor: () => jacketDesigner.getSelections().monogramThreadColor,
  },
  PANTS_CATALOG_GROUPS
);

// The jacket's choice as the vest's matching option, or null when the vest
// has no version of it.
// Lining, buttons and thread: the jacket's own pick, when the vest offers it.
function vestMatchJacketSame(key) {
  const v = jacketDesigner.getSelections()[key];
  return v && VEST_CATALOG[key].options.some((o) => o.name === v) ? v : null;
}
function vestMatchJacket(key) {
  const j = jacketDesigner.rawSelections();
  if (key === "collar") {
    return { "Notch Lapel": "Notch Lapel", "Semi-Notch Lapel": "Notch Lapel", "Fish Mouth Lapel": "Notch Lapel", "Peak Lapel": "Peak Lapel", "Semi-Peak Lapel": "Peak Lapel", "Shawl": "Shawl Lapel" }[j.collar] || null;
  }
  if (key === "lapelbuttonhole") {
    const lapel = vestDesigner.rawSelections().collar;
    if (lapel === "V-Neck" || lapel === "U-Neck") return null;
    return { "No Lapel Buttonhole": "No Lapel Buttonhole", "Standard": "Left Lapel", "Left Two": "Left Lapel, Two", "Right & Left": "Both Lapels" }[j.lapelbuttonhole] || null;
  }
  if (key === "chestpocket") {
    return { "Normal Pocket": "Left Welt", "Boat Shape Pocket": "Left Welt", "Double Besom Pocket": "Left Besom", "Patch Pocket No Flap": "Left Patch", "No Pocket": "No Chest Pocket" }[j.pockettype] || null;
  }
  if (key === "lowerpocket") {
    const p = String(j.lowerpocket || "");
    if (!p) return null;
    if (p === "No Front Pocket") return "No Lower Pockets";
    if (/^Patch/.test(p)) return "Patch";
    if (/^Slant Pocket Flap/.test(p)) return "Slant Besom with Flap";
    if (/^Double Besom Slant/.test(p)) return "Slant Besom";
    if (/W\/ Flap/.test(p)) return "Besom with Flap";
    if (/^Double Besom/.test(p)) return "Besom";
    if (/^Flat Welt/.test(p)) return "Welt";
    return null;
  }
  return null;
}

// The vest (3-piece suit or Vest Only). It always runs with a preset from
// VEST_PRESETS (catalog.js); see applySuitType.
const vestDesigner = createDesigner(
  VEST_CATALOG,
  {
    tabs: "vestTabs",
    options: "vestOptions",
    summaryRows: "vestSummaryRows",
    continueBtn: "continueVestBtn",
  },
  {
    // "Match Jacket" cards (Daniel, 2026-11-18): the vest takes the
    // jacket's lapel, lapel buttonhole and pockets. Jacket choices with no
    // vest version (e.g. Diamond lapel) hide the card.
    collar: () => vestMatchJacket("collar"),
    lapelbuttonhole: () => vestMatchJacket("lapelbuttonhole"),
    chestpocket: () => vestMatchJacket("chestpocket"),
    lowerpocket: () => vestMatchJacket("lowerpocket"),
    lining: () => vestMatchJacketSame("lining"),
    buttoncolor: () => vestMatchJacketSame("buttoncolor"),
    threadColor: () => vestMatchJacketSame("threadColor"),
    buttonNail: () => vestMatchJacketSame("buttonNail"),
  },
  VEST_CATALOG_GROUPS
);
// The suit type (Two-Piece / Three-Piece) is picked up front, so the vest
// designer never switches it; its Add a Vest answer follows the type (see
// applySuitType).

// Fabric stock: a daily job (kute-factory fabric_stock_all, supabase/sql/37)
// saves the factory's metres of every site fabric as suit-images/fabric-stock.json.
// Fabrics with less than a suit's worth are marked outOfStock and left out
// of the fabric grid (Daniel, 2026-11-01). If the lookup fails, every
// fabric stays visible.
const FABRIC_MIN_STOCK_M = 4; // a suit takes about 3.5 m
// Out-of-stock fabrics Daniel still wants one customer to see, by account
// id (Supabase auth user id). Their fabric grid shows these even when the
// daily stock file hides them for everyone else.
const FABRIC_STOCK_EXCEPTIONS = {
  // Hershy Farkas, 2026-11-18: Charcoal Herringbone (factory had 0 m).
  "f61f7b09-d4e7-48e3-9e7b-75cccfd2f45d": ["26SU118.DBV386A"],
};
// Low-stock fabrics Daniel wants every customer to keep seeing anyway.
const FABRIC_ALWAYS_SHOW = [
  "26SU188.DZZ0109", // Smoky Eggplant, 2026-12-24 (factory had 3.37 m)
];
function fabricHiddenForCustomer(opt, currentPick) {
  if (!opt.outOfStock || currentPick === opt.name) return false;
  if (FABRIC_ALWAYS_SHOW.indexOf(opt.name) !== -1) return false;
  // Designing for a client: the client's own exceptions count.
  const who = adminClientDesign || currentUser;
  const allowed = who && FABRIC_STOCK_EXCEPTIONS[who.id];
  return !(allowed && allowed.indexOf(opt.name) !== -1);
}
async function loadFabricStock() {
  try {
    if (typeof SUPABASE_URL === "undefined" || !SUPABASE_URL) return;
    // Saved daily by the kute-factory "fabric_stock_all" job.
    const res = await fetch(SUPABASE_URL + "/storage/v1/object/public/suit-images/fabric-stock.json?d=" + new Date().toISOString().slice(0, 13));
    if (!res.ok) return;
    const stock = (await res.json()).stock || {};
    // Only trust a real number; a failed lookup (null) keeps the fabric visible.
    const low = new Set(Object.keys(stock).filter((k) => typeof stock[k] === "number" && stock[k] < FABRIC_MIN_STOCK_M));
    if (!low.size) return;
    let changed = false;
    [JACKET_CATALOG.fabric.options, PANTS_CATALOG.fabric.options].forEach((opts) => {
      (opts || []).forEach((o) => { if (low.has(o.name) && !o.outOfStock) { o.outOfStock = true; changed = true; } });
    });
    if (changed) { jacketDesigner.refreshDisplay(); pantsDesigner.refreshDisplay(); }
  } catch (e) {
    // Not configured or offline: show every fabric.
  }
}
loadFabricStock();

// Labels for each measurement in the order summary.
const MEASUREMENT_FORM_LABELS = {
  height: "Height:",
  weight: "Weight:",
  shoulder: "Shoulder-finished-",
  sleeve_length: "Sleeve length-finished-",
  wrist: "Wrist-finished-",
  chest: "Chest-finished-",
  stomach: "Stomach-finished-",
  front_jacket: "Front jacket-finished-",
  back_jacket: "Back jacket-finished-",
  bicep: "Bicep-finished-",
  hips: "Hips-",
  waist: "Waist-finished-",
  leg_length: "Full pants length-finished-",
  crotch: "Crotch-",
  thigh: "Thigh-finished-",
  knee: "Knee-finished-",
  calf: "Calf-finished-",
  cuff: "Cuff-finished-",
};

// Builds the plain-text order summary for the shop: saved on each order row
// (client_form_text) and sent in the order email. Orders go to the factory
// through "Send to factory" (the kute-factory edge function), so this is
// only for reading. The customer's choices are listed step by step as the
// designer offers them (JACKET_CATALOG_GROUPS / PANTS_CATALOG_GROUPS), so any
// step added, renamed or removed shows up (or drops off) here on its own.
// Style choices print the name the customer saw, with the stored value in
// brackets when it differs; fabric, lining, button, felt and thread choices
// print their codes as stored. Steps the site skipped are left off, and for
// a Jacket Only item the PANTS section and pants measurements are too.
// Steps whose values are supplier codes -- printed as stored, never renamed.
const ORDER_SUMMARY_CODE_KEYS = ["fabric", "lining", "buttoncolor", "feltColor", "threadColor", "buttonholeThreadColor", "frontButtonholeThreadColor", "monogramThreadColor"];
// One garment's step-by-step lines (see buildOrderSummaryText).
function orderSummaryGarmentLines(catalog, groups, sel, part, extras) {
  const lines = [];
  groups.forEach((group) => {
    const groupLines = [];
    group.keys.forEach((key) => {
      const cat = catalog[key];
      const value = sel[key];
      if (!cat || !value) return;
      let text;
      if (key === "lining" && liningUploadSurcharge(sel)) {
        const photoUrl = extras && extras.liningPhotoUrl;
        text = "CUSTOMER'S OWN PHOTO (+$" + LINING_UPLOAD_OPTION.surchargeUsd + ") -- " +
          (photoUrl ? "photo: " + photoUrl : "photo NOT attached (upload failed) -- contact the customer for it");
      } else if (key === "lining" && value === LINING_MATCH_OPTION.name) {
        text = "Match fabric";
      } else if (ORDER_SUMMARY_CODE_KEYS.indexOf(key) !== -1) {
        text = value;
      } else {
        const opt = (cat.options || []).find((o) => o.name === value);
        let siteName = opt && opt.displayName;
        if (opt && opt.displayNameBySelection) {
          Object.keys(opt.displayNameBySelection).forEach((dep) => {
            const alt = opt.displayNameBySelection[dep][sel[dep]];
            if (alt) siteName = alt;
          });
        }
        text = siteName && siteName !== value ? siteName + " [" + value + "]" : value;
      }
      groupLines.push(cat.label + ": " + text);
      const monogramText = extras && (part === "jacket" ? extras.jacketMonogramText : extras.pantsMonogramText);
      if (key === "monogram" && monogramText) groupLines.push("Monogram text: " + monogramText);
    });
    if (!groupLines.length) return;
    lines.push("- " + group.label + " -");
    groupLines.forEach((l) => lines.push(l));
  });
  return lines;
}
// One measurement's line in the order's spec text.
function measureSummaryLabel(m) {
  return MEASUREMENT_FORM_LABELS[m.id] || (m.label + (m.mode === "body" ? " (body):" : "-"));
}
function measureSummaryLine(m, val) {
  let shown = val === undefined ? "" : val + " " + (m.unit || "cm");
  if (m.id === "height" && val !== undefined) shown = Math.floor(val / 12) + " ft " + Math.round((val % 12) * 10) / 10 + " in (" + val + " in)";
  return measureSummaryLabel(m) + " " + shown;
}
// Swaps one measurement's line in a saved spec text (the first match after
// the MEASUREMENTS heading); text without that line is left as it is.
function measureSummaryTextPatch(text, m, val) {
  const at = text.indexOf("MEASUREMENTS");
  if (at < 0) return text;
  const head = text.slice(0, at);
  const lines = text.slice(at).split("\n");
  const prefix = measureSummaryLabel(m) + " ";
  const i = lines.findIndex((l) => l.indexOf(prefix) === 0);
  if (i < 0) return text;
  lines[i] = measureSummaryLine(m, val);
  return head + lines.join("\n");
}
function buildOrderSummaryText(customerName, suitType, jacketSel, pantsSel, measurements, extras) {
  const isVestOnly = isVestOnlyType(suitType);
  // "No pants" / "no jacket" also cover a vest on its own.
  const isJacketOnly = isJacketOnlyType(suitType) || isVestOnly;
  const isPantsOnly = isPantsOnlyType(suitType) || isVestOnly;

  const lines = [];
  lines.push("ORDER SUMMARY");
  lines.push("");
  lines.push("Customer name: " + customerName);
  lines.push("Order type: " + (suitType === "presetJacket" ? "Jacket Only, Preset Jacket" : isVestOnly ? "Vest Only" : suitType === "threePiece" ? "Three-Piece Suit (Jacket + Vest + Pants)" : isJacketOnly ? "Jacket Only" : isPantsOnly ? "Pants Only" : suitType === "preset" ? "Full Suit (Jacket + Pants), Preset Suit" : "Full Suit (Jacket + Pants)"));
  lines.push("");
  if (!isPantsOnly) {
    lines.push("JACKET");
    orderSummaryGarmentLines(JACKET_CATALOG, JACKET_CATALOG_GROUPS, jacketSel || {}, "jacket", extras).forEach((l) => lines.push(l));
    lines.push("");
  }
  if (!isJacketOnly) {
    lines.push("PANTS");
    orderSummaryGarmentLines(PANTS_CATALOG, PANTS_CATALOG_GROUPS, pantsSel || {}, "pants", extras).forEach((l) => lines.push(l));
    lines.push("");
  }
  if (hasVestInOrder(suitType)) {
    lines.push("VEST" + (isVestOnly ? "" : " (same fabric as the jacket)"));
    const vestSel = Object.assign({}, (extras && extras.vest) || {});
    delete vestSel.addVest;
    orderSummaryGarmentLines(VEST_CATALOG, VEST_CATALOG_GROUPS, vestSel, "vest", extras).forEach((l) => lines.push(l));
    lines.push("");
  }

  lines.push("MEASUREMENTS");
  if (measurements && measurements.measure_type === MEASUREMENTS_PENDING) {
    lines.push(PENDING_MEASUREMENTS_LINE);
    if (extras && extras.measuredBy) lines.push("", "Measured by: " + extras.measuredBy);
    return lines.join("\n");
  }
  const mode = measurements.measure_type === "body" ? "body" : "finished";
  const measurementList = MEASUREMENTS.filter(
    (m) => (m.part === "body" || (m.mode || "finished") === mode) && measurementForType(m, suitType)
  );
  if (mode === "body") lines.push("Body measurements");
  measurementList.forEach((m) => lines.push(measureSummaryLine(m, measurements[m.id])));
  if (mode === "body" && extras && extras.bodyScan) bodyScanSummaryLines(extras.bodyScan, measurements).forEach((l) => lines.push(l));
  if (extras && extras.measuredBy) lines.push("", "Measured by: " + extras.measuredBy);

  return lines.join("\n");
}

// Forgets the phone body scan (a new suit, or the form cleared).
function clearBodyScan() {
  window.__bodyScan = null;
  measuredBy = null;
  const note = document.getElementById("bodyScanDone");
  if (note) note.hidden = true;
}
// The phone body scan, for the tailor: what the scan measured (with its
// margin), whether the customer changed it, and the optional factory body
// positions the form doesn't ask for (enter those by hand at the factory).
const BODY_SCAN_EXTRA_LABELS = {
  stomach_high: "Highest Point of Stomach",
  front_shoulder: "Front Shoulder",
  back_width: "Back Width",
  front_chest_width: "Front Chest Width",
  calf: "Calf Girth",
};
function bodyScanSummaryLines(scan, measurements) {
  const lines = ["", "PHONE BODY SCAN (please review before sending to the factory)"];
  lines.push("Scanned " + String(scan.at || "").slice(0, 10) + " from " + (scan.source || "photos") + ", height used " + scan.heightCm + " cm" + (scan.weightLb ? ", weight " + scan.weightLb + " lb" : ""));
  MEASUREMENTS.filter((m) => m.mode === "body").forEach((m) => {
    const v = scan.scanned ? scan.scanned[m.id] : undefined;
    if (v === undefined || v === null || !isFinite(v)) return;
    const now = measurements[m.id];
    const pm = scan.pm && scan.pm[m.id] ? " +/-" + scan.pm[m.id] : "";
    lines.push(m.label + ": scan " + v + " cm" + pm + (now !== undefined && Math.abs(Number(now) - v) >= 0.5 ? " (customer changed to " + now + ")" : ""));
  });
  const ex = scan.extras || {};
  const exIds = Object.keys(BODY_SCAN_EXTRA_LABELS).filter((k) => ex[k] !== undefined);
  if (exIds.length) {
    lines.push("Extra body measurements (optional on the factory site):");
    exIds.forEach((k) => lines.push(BODY_SCAN_EXTRA_LABELS[k] + ": " + ex[k] + " cm"));
  }
  const fin = scan.finished || {};
  const finIds = Object.keys(fin);
  if (finIds.length) {
    lines.push("Finished suit sizes estimated from the scan (slim fit, for checking):");
    finIds.forEach((k) => { const d = MEASUREMENTS.find((m) => m.id === k); lines.push((d ? (/pants|jacket/i.test(d.label) ? "" : d.part === "pants" ? "Pants " : "Jacket ") + d.label : k) + ": " + fin[k] + " cm"); });
  }
  if (scan.flags && scan.flags.length) lines.push("Scan warnings: " + scan.flags.map((f) => (f === "arms" ? "arms close to the body (chest may read big)" : f === "legs" ? "no gap between the legs (thigh/rise rough)" : f)).join("; "));
  return lines;
}

// Rebuilds the measurement grid to match whichever fields the current suit
// type actually needs (see activeMeasurements()) -- run once at load, and
// again by applySuitType() whenever the suit type changes (picking a card on
// suitTypeSection, or restoring a saved draft). Whatever was already typed
// into a field that still exists after the rebuild is carried over rather
// than wiped, so switching from Jacket Only back to Full Suit (say, when
// designing a second item for the same order) keeps the jacket measurements
// already entered -- only the newly-relevant pants fields start blank.
function renderMeasurementFields() {
  const previousValues = {};
  MEASUREMENTS.forEach((m) => {
    const el = document.getElementById("m_" + m.id);
    if (el && el.value !== "") previousValues[m.id] = el.value;
  });

  measureGrid.innerHTML = "";
  let lastMeasurePart = null;
  activeMeasurements().forEach((m) => {
    // Pants on their own list the body seat under Pants.
    const part = isPantsOnlyType(currentSuitType) && m.part === "jacket" ? "pants" : isVestOnlyType(currentSuitType) && m.part !== "body" ? "vest" : m.part;
    if (part !== lastMeasurePart && (part === "body" || currentSuitType === "full" || currentSuitType === "threePiece" || currentSuitType === "preset" || lastMeasurePart === "body")) {
      const h = document.createElement("h4");
      h.className = "measure-part-heading";
      h.textContent = measurePartHeading(part);
      measureGrid.appendChild(h);
    }
    lastMeasurePart = part;
    const field = document.createElement("div");
    field.className = "measure-field" + (m.part === "body" ? " measure-field-body" + (m.id === "height" ? " measure-field-wide" : "") : "");
    field.innerHTML =
      '<label for="m_' + m.id + '">' + m.label + "</label>" + measureInputHtml("m_", m) +
      (m.hint ? '<p class="measure-field-hint">' + m.hint + "</p>" : "");
    bindBodyMeasure(field, "m_", m);
    bindMeasureRange(field, "m_", m);
    field.querySelectorAll("input, select").forEach((el) => {
      el.addEventListener("input", saveDraft);
      el.addEventListener("change", saveDraft);
    });
    measureGrid.appendChild(field);
  });

  Object.keys(previousValues).forEach((id) => {
    const el = document.getElementById("m_" + id);
    if (el) el.value = previousValues[id];
  });
  ["chest", "stomach", "back_jacket", "body_back_length"].forEach((id) => {
    const el = document.getElementById("m_" + id);
    if (el) { el.addEventListener("input", prefillVestFromJacket); el.addEventListener("change", prefillVestFromJacket); }
  });
  prefillVestFromJacket();
  if (typeof renderMeasureChrome === "function") renderMeasureChrome();
  if (typeof renderTailorChecklist === "function") renderTailorChecklist();
  if (measureFieldsRebuilt) measureFieldsRebuilt();
}

// Finished vest sizes from the jacket's (Daniel 2026-11-18, "Yes"): the
// factory's vest charts average out at vest chest = jacket chest - 6, vest
// stomach = jacket stomach + 1, vest length = jacket back length - 13 (see
// /mnt/project-files/kute-tailor/size-charts/vest-sizing-notes.md). Only
// fills a vest field that is empty or still holds our own earlier guess,
// so a number the customer typed is never overwritten.
// VEST_FROM_JACKET lives in catalog.js beside MEASUREMENTS.
// A saved measurement set with any missing vest size filled in from the
// jacket sizes (same rules as above). Never overwrites a saved vest size.
function withVestFromJacket(meas) {
  if (!meas) return meas;
  const out = Object.assign({}, meas);
  const derived = [];
  VEST_FROM_JACKET.forEach(([vestId, jacketId, diff]) => {
    if (Number(out[vestId]) > 0) return;
    const j = Number(out[jacketId]);
    const jm = MEASUREMENTS.find((x) => x.id === jacketId);
    if (!(j > 0) || !jm || !measureInRange(jm, j)) return;
    out[vestId] = Math.round((j + diff) * 2) / 2;
    derived.push(vestId);
  });
  // Not enumerable, so it never travels with the measurements.
  Object.defineProperty(out, "vestDerived", { value: derived, enumerable: false });
  return out;
}
function prefillVestFromJacket() {
  VEST_FROM_JACKET.forEach(([vestId, jacketId, diff]) => {
    const vEl = document.getElementById("m_" + vestId);
    const jEl = document.getElementById("m_" + jacketId);
    if (!vEl || !jEl) return;
    const ours = vEl.dataset.prefill !== undefined && vEl.value === vEl.dataset.prefill;
    if (vEl.value !== "" && !ours) return;
    const j = parseFloat(jEl.value);
    const m = MEASUREMENTS.find((x) => x.id === vestId);
    if (!(j > 0) || !m || !measureInRange(MEASUREMENTS.find((x) => x.id === jacketId) || {}, j)) {
      if (ours) { vEl.value = ""; delete vEl.dataset.prefill; markVestPrefill(vEl, false); saveDraft(); }
      return;
    }
    const v = String(Math.round((j + diff) * 2) / 2);
    if (vEl.value === v) return;
    vEl.value = v;
    vEl.dataset.prefill = v;
    markVestPrefill(vEl, true);
    saveDraft();
  });
}
function markVestPrefill(input, on) {
  const field = input.closest(".measure-field");
  if (!field) return;
  let note = field.querySelector(".measure-prefill-note");
  if (on && !note) {
    note = document.createElement("p");
    note.className = "measure-field-hint measure-prefill-note";
    note.textContent = "Filled in from your jacket. Change it if your vest fits differently.";
    field.appendChild(note);
    input.addEventListener("input", () => { if (input.value !== input.dataset.prefill) markVestPrefill(input, false); });
  } else if (!on && note) note.remove();
}
renderMeasurementFields();

// Page chrome that matches the designer steps: a full progress bar (every
// designer question done, plus this last step) and the running price in the
// bottom bar. Called whenever the measurements step is shown.
// Progress bar + running total on the Personal Info / Shipping page.
function renderPersonalChrome() {
  const bar = document.getElementById("persProgress");
  if (bar) {
    let n = hasJacketStep() ? document.querySelectorAll("#designer .wiz-seg").length : 0;
    if (hasPantsStep()) n += document.querySelectorAll("#pantsSection .wiz-seg").length;
    let html = "";
    for (let i = 0; i < Math.max(n, 1) + 1; i++) html += '<span class="wiz-seg done"></span>';
    bar.innerHTML = html + '<span class="wiz-seg current"></span>';
  }
  refreshOrderProgress();
  renderCheckoutMeasureNotice();
  const priceEl = document.getElementById("persPrice");
  if (priceEl) priceEl.textContent = "$" + cartTotalUsd();
  updateOrderSummaryUI(); // the bar shows the same total as the line above it
}
function renderMeasureChrome() {
  const bar = document.getElementById("measProgress");
  if (bar) {
    let n = hasJacketStep() ? document.querySelectorAll("#designer .wiz-seg").length : 0;
    if (hasPantsStep()) n += document.querySelectorAll("#pantsSection .wiz-seg").length;
    let html = "";
    for (let i = 0; i < Math.max(n, 1); i++) html += '<span class="wiz-seg done"></span>';
    bar.innerHTML = html + '<span class="wiz-seg current"></span>';
  }
  refreshOrderProgress();
  const priceEl = document.getElementById("measPrice");
  const src = document.getElementById(!hasPantsStep() ? "totalPrice" : "pantsTotalPrice");
  if (priceEl && src) priceEl.textContent = src.textContent;
  fillDesignerFromSaved(false);
  if (typeof refreshMeasHub === "function") refreshMeasHub();
}

// "Don't know your measurements?" size-based estimator -- see the big
// comment above estimateMeasurementsCm() in catalog.js: this reads real
// numbers from Lemon Tree's own graded size chart (interpolated/extrapolated
// as needed), still just a starting estimate for the customer to review.
const sizeEstimateToggleBtn = document.getElementById("sizeEstimateToggleBtn");
const sizeEstimatePanel = document.getElementById("sizeEstimatePanel");
const estJacketChestSelect = document.getElementById("estJacketChest");
const estJacketLengthSelect = document.getElementById("estJacketLength");
const estPantsWaistSelect = document.getElementById("estPantsWaist");
const estPantsInseamSelect = document.getElementById("estPantsInseam");
const estPantsLengthSelect = document.getElementById("estPantsLength");
const estJacketFitSelect = document.getElementById("estJacketFit");
const estPantsFitSelect = document.getElementById("estPantsFit");
const applyEstimateBtn = document.getElementById("applyEstimateBtn");
const sizeEstimatePantsFields = document.querySelectorAll(".size-estimate-pants-field");

// A Jacket Only order has no Pants step at all, so the "Don't know your
// measurements?" estimator shouldn't ask for a pants waist/inseam/length/fit
// either -- called from applySuitType() below whenever the suit type
// changes (picking a card on suitTypeSection, or restoring a saved draft).
function updateSizeEstimatePantsFieldsForSuitType() {
  const hide = isJacketOnlyType(currentSuitType);
  sizeEstimatePantsFields.forEach((field) => {
    field.hidden = hide;
  });
  // ...and pants on their own don't ask for jacket sizes.
  document.querySelectorAll(".size-estimate-jacket-field").forEach((field) => {
    field.hidden = !hasJacketStep();
  });
}

function populateSizeSelect(selectEl, values, suffix) {
  selectEl.innerHTML = "";
  values.forEach((v) => {
    const opt = document.createElement("option");
    opt.value = String(v);
    opt.textContent = v + (suffix || "");
    selectEl.appendChild(opt);
  });
}
if (estJacketChestSelect) populateSizeSelect(estJacketChestSelect, JACKET_CHEST_SIZE_OPTIONS, "\" chest");
if (estPantsWaistSelect) populateSizeSelect(estPantsWaistSelect, PANTS_WAIST_SIZE_OPTIONS, "\" waist");
if (estPantsInseamSelect) populateSizeSelect(estPantsInseamSelect, PANTS_INSEAM_OPTIONS, "\" inseam");
// Default to common middle-of-the-road sizes so the panel isn't blank.
if (estJacketChestSelect) estJacketChestSelect.value = "40";
if (estPantsWaistSelect) estPantsWaistSelect.value = "34";
if (estPantsInseamSelect) estPantsInseamSelect.value = "32";

if (sizeEstimateToggleBtn && sizeEstimatePanel) {
  sizeEstimateToggleBtn.addEventListener("click", () => {
    sizeEstimatePanel.hidden = !sizeEstimatePanel.hidden;
    sizeEstimateToggleBtn.classList.toggle("open", !sizeEstimatePanel.hidden);
  });
}

if (applyEstimateBtn) {
  applyEstimateBtn.addEventListener("click", () => {
    const estimates = estimateMeasurementsCm(
      parseFloat(estJacketChestSelect.value),
      estJacketLengthSelect.value,
      parseFloat(estPantsWaistSelect.value),
      parseFloat(estPantsInseamSelect.value),
      estPantsLengthSelect ? estPantsLengthSelect.value : "R",
      estJacketFitSelect ? estJacketFitSelect.value : "regular",
      estPantsFitSelect ? estPantsFitSelect.value : "regular"
    );
    MEASUREMENTS.forEach((m) => {
      const el = document.getElementById("m_" + m.id);
      if (el && estimates[m.id] !== undefined) el.value = estimates[m.id].toFixed(1);
    });
    saveDraft();

    // Close the estimate panel and scroll down to the now-filled
    // measurements table so the customer can see everything landed.
    if (sizeEstimatePanel) sizeEstimatePanel.hidden = true;
    if (sizeEstimateToggleBtn) sizeEstimateToggleBtn.classList.remove("open");
    if (measureGrid) {
      smoothScrollWindowTo(window.scrollY + measureGrid.getBoundingClientRect().top - 20 - getNavClearance());
    }
  });
}

// =====================================================================
// MEASUREMENTS, ONE PER PAGE (2026-11-08, Daniel: "too long and confusing",
// "open up to a new page with one question per page").
// The Measurements step only shows a start button and, once filled, a
// short summary. Tapping it opens #measWizard full screen: first "How
// would you like to measure?" (suit you own = finished sizes, your body =
// body measurements, usual size = the size estimator), then one page per
// measurement, then a review page. "I know my measurements" shows them all
// on one page instead. Each page borrows the real field from
// #measureGrid (the hidden store) and puts it back when leaving, so the
// values, drafts, prefill, saved profile, body scan and order text all
// keep using the same m_<id> inputs as before.
// =====================================================================
// Short "how to measure" lines for finished sizes that have no hint in
// catalog.js (finished sizes are measured on a suit that fits well).
var MEAS_WIZ_HINTS = {
  height: "Without shoes.",
  weight: "Roughly is fine.",
  shoulder: "Jacket face down. Across the back, from one shoulder seam to the other.",
  wrist: "Lay the sleeve end flat. Measure across and double it.",
  chest: "Lay the jacket flat. Measure across, just under the arms, and double it.",
  stomach: "Lay the jacket flat. Measure across the thinnest part, just above the pockets, and double it.",
  back_jacket: "From the collar seam at the back, straight down to the bottom.",
  front_jacket: "From where the collar meets the shoulder, straight down to the bottom in front.",
  bicep: "Lay the sleeve flat. Measure across, just under the arm, and double it.",
  hips: "Lay the pants flat, zipped halfway. Measure across, just above the crotch, and double it.",
  waist: "Lay the pants flat, buttoned. Measure across the top and double it.",
  thigh: "Lay the pants flat. Measure across one leg, just under the crotch, and double it.",
  knee: "Fold the leg so the bottom meets the crotch. Measure across just above the fold and double it.",
  cuff: "Lay the pants flat. Measure across the bottom of one leg and double it.",
};
// Short how-to videos for finished (fitted) sizes (Daniel 2026-12-16):
// the factory's garment measuring video cut into one clip per measurement
// (assets/measure-video/<name>.mp4 + .jpg poster, men's parts only, no
// end card). Shown on that measurement's page in every fitted route.
// Vest fields borrow the jacket clips (same flat-lay method).
var MEAS_VIDEOS = {
  chest: "chest", stomach: "stomach", bicep: "bicep", sleeve_length: "sleeve-length",
  back_jacket: "jacket-length", shoulder: "shoulder", front_jacket: "front-length",
  wrist: "sleeve-end", waist: "waist", hips: "hips", thigh: "thigh", knee: "knee",
  crotch: "crotch", leg_length: "pants-length", cuff: "cuff",
  vest_chest: "chest", vest_stomach: "stomach", vest_length: "jacket-length",
  // Body clips, from the factory's men's body measuring video. Only the
  // admin's Measure a Client steps show them (Daniel 2026-12-25); the
  // customer's body pages stay without a clip.
  body_neck: "body-neck", body_chest: "body-chest", body_stomach: "body-stomach",
  body_seat: "body-seat", body_bicep: "body-bicep", body_shoulder: "body-shoulder",
  body_sleeve: "body-sleeve", body_nape_waist: "body-nape-waist",
  body_back_length: "body-back-length", body_front_waist: "body-front-waist-length",
  body_waist: "body-waist", body_thigh: "body-thigh", body_u_rise: "body-u-rise",
  body_front_waist_h: "body-front-waist-height", body_back_waist_h: "body-back-waist-height",
  body_outseam: "body-outseam", body_waist_line: "body-waist-line",
};
// Sound stays on for the next clips once the customer turns it on.
// Websites can't read the phone's volume buttons (iPhone gives them to the
// system), so the clip has a big "Tap for sound" button instead.
var measVideoSound = false;
function measVideoEl(id) {
  const name = MEAS_VIDEOS[id];
  if (!name) return null;
  const wrap = document.createElement("div");
  wrap.className = "meas-wiz-vidwrap";
  const v = document.createElement("video");
  v.className = "meas-wiz-video";
  v.src = "./assets/measure-video/" + name + ".mp4?v=2";
  v.poster = "./assets/measure-video/" + name + ".jpg?v=2";
  v.muted = !measVideoSound;
  v.defaultMuted = !measVideoSound;
  v.loop = true;
  v.autoplay = true;
  v.controls = true;
  v.preload = "auto";
  v.disablePictureInPicture = true;
  v.disableRemotePlayback = true;
  v.setAttribute("playsinline", "");
  if (!measVideoSound) v.setAttribute("muted", "");
  v.setAttribute("controlslist", "nodownload noremoteplayback noplaybackrate");
  v.setAttribute("aria-label", "How to measure");
  const btn = document.createElement("button");
  btn.type = "button";
  btn.className = "meas-wiz-sound";
  const sync = () => {
    btn.textContent = v.muted ? "Tap for sound" : "Sound off";
    btn.classList.toggle("on", !v.muted);
  };
  btn.addEventListener("click", () => {
    v.muted = !v.muted;
    if (!v.muted) { const pr = v.play(); if (pr && pr.catch) pr.catch(() => {}); }
  });
  v.addEventListener("volumechange", () => {
    measVideoSound = !v.muted && v.volume > 0;
    sync();
  });
  sync();
  // With sound already on, start it now (this runs from the Next tap). If
  // the browser refuses sound, play muted.
  if (measVideoSound) {
    setTimeout(() => {
      const pr = v.play();
      if (pr && pr.catch) pr.catch(() => { v.muted = true; v.play().catch(() => {}); });
    }, 0);
  }
  wrap.append(v, btn);
  return wrap;
}
// Stops and unloads every how-to clip (leaving a page, closing the wizard,
// leaving the site) and clears the media session, as stopSound() does for
// the body scan.
function stopMeasVideos(root) {
  (root || document).querySelectorAll("video.meas-wiz-video").forEach((v) => {
    try { v.pause(); v.removeAttribute("src"); v.load(); } catch (e) {}
  });
  try {
    if (navigator.mediaSession) {
      navigator.mediaSession.metadata = null;
      navigator.mediaSession.playbackState = "none";
    }
  } catch (e) {}
}
window.addEventListener("pagehide", () => stopMeasVideos());
// Minimized / other app / tab switched (Daniel 2026-12-16): pause the clip;
// it plays again when the page is back on screen.
document.addEventListener("visibilitychange", () => {
  const vids = document.querySelectorAll("video.meas-wiz-video");
  if (document.hidden) {
    vids.forEach((v) => { try { v.pause(); } catch (e) {} });
    try { if (navigator.mediaSession) navigator.mediaSession.playbackState = "none"; } catch (e) {}
  } else if (measWizOpen || mcSelfOpen) {
    vids.forEach((v) => { if (v.getAttribute("src")) { const pr = v.play(); if (pr && pr.catch) pr.catch(() => {}); } });
  }
});
var measWizOpen = false;
// Scott's Suits WhatsApp Business number (Daniel's screenshot, 2026-11-17).
const HOME_VISIT_WHATSAPP = "17472219834";

// wa.me link with a pre-filled home-visit request. Name and email come from
// the signed-in account; the rest the customer fills in before sending.
function homeVisitWhatsAppLink() {
  const name = typeof customerDisplayName === "function" ? customerDisplayName() : "";
  const email = currentUser && currentUser.email ? currentUser.email : "";
  const lines = ["Hi, I'd like a house call to be measured for my Scott's Suits order."];
  lines.push("Name: " + (name && name !== email ? name : ""));
  if (email) lines.push("Email: " + email);
  lines.push("Address: ", "Best days and times: ", "Please call or message me to set it up.");
  return "https://wa.me/" + HOME_VISIT_WHATSAPP + "?text=" + encodeURIComponent(lines.join("\n"));
}

// Tailors picked on the "Have a pro measure me" page (buildTailorCard).
var chosenTailors = [];
// Who measured the customer, saved with the suit and written into the
// order text: the chosen partner tailor(s), or "Customer's own tailor".
var measuredBy = null;
// "Get measured first" on the home page (button under Start Designing): the measurements pages open on
// their own before any suit is designed. While pending (until design
// starts), the values live only in localStorage under MEASURE_FIRST_KEY
// (60 days), not in the tab's draft, so the home page stays the home page.
var measureFirst = false; // the wizard was opened from the home page
var measureFirstPending = false; // measured first, not designing yet
var openMeasureFirst = null; // set by initMeasureWizard
// Admin only (Daniel, 2026-12-20: "Get measured first ... reload to all the
// measuring options when refreshing the page"): while Get measured first is
// open, this tab remembers it; a refresh on the admin account reopens it on
// the "How would you like to be measured?" page.
var MEASURE_FIRST_OPEN_KEY = "scottSuitsMeasureFirstOpen";
var measureFirstReopened = false;
// Admin measures a different client each time (Daniel, 2026-12-20: "when
// I refresh the page, I should have no Review my measurements"): on the
// admin account, a page load that isn't in the middle of a design starts
// Get measured first empty, so the home button says "Get measured first"
// and the measuring pages start on the options with nothing filled in.
var adminMeasureFirstCleared = false;
function adminFreshMeasureFirst() {
  if (adminMeasureFirstCleared) return;
  try {
    if (hasStartedDesigning) { adminMeasureFirstCleared = true; return; }
  } catch (e) {
    return; // page still starting up; the next admin check runs this again
  }
  adminMeasureFirstCleared = true;
  try { localStorage.removeItem(MEASURE_FIRST_KEY); } catch (e) { /* storage unavailable */ }
  measureFirstPending = false;
  measuredBy = null;
  savedFillDeclined = true;
  MEASUREMENTS.forEach((m) => {
    const el = document.getElementById("m_" + m.id);
    if (el) el.value = "";
  });
  if (typeof updateMeasureFirstBtn === "function") updateMeasureFirstBtn();
  if (typeof refreshMeasHub === "function") refreshMeasHub();
}
function reopenMeasureFirstForAdmin() {
  if (measureFirstReopened || typeof openMeasureFirst !== "function") return;
  let wanted = false;
  try { wanted = sessionStorage.getItem(MEASURE_FIRST_OPEN_KEY) === "1"; } catch (e) { /* storage unavailable */ }
  if (!wanted) return;
  measureFirstReopened = true;
  setTimeout(() => openMeasureFirst(true), 0);
}
var tailorChooseSync = null;
function refreshMeasHub() {}
// Set by initMeasureWizard: the full list on screen picks up the new fields.
var measureFieldsRebuilt = null;
// This tab is measuring a suit with the videos ("Measure yourself"), so a
// refresh continues there and not in the full list.
var MEAS_SELF_KEY = "scottSuitsMeasureSelf";
(function initMeasureWizard() {
  const startBtn = document.getElementById("measStartBtn");
  if (!startBtn || !measureGrid) return;
  const statusEl = document.getElementById("measHubStatus");
  const barFill = document.getElementById("measHubBarFill");
  const summary = document.getElementById("measSummary");

  const wiz = document.createElement("div");
  wiz.className = "meas-wiz";
  wiz.id = "measWizard";
  wiz.hidden = true;
  wiz.setAttribute("role", "dialog");
  wiz.setAttribute("aria-modal", "true");
  wiz.setAttribute("aria-label", "Your measurements");
  wiz.innerHTML =
    '<div class="meas-wiz-top">' +
    '<button type="button" class="meas-wiz-close" aria-label="Close">&times;</button>' +
    '<span class="meas-wiz-count"></span><span class="meas-wiz-top-gap"></span></div>' +
    '<div class="meas-wiz-progress"><span></span></div>' +
    '<div class="meas-wiz-body"><div class="meas-wiz-page"></div></div>' +
    '<div class="meas-wiz-nav">' +
    '<button type="button" class="meas-wiz-back">&larr; Back</button>' +
    '<button type="button" class="btn-primary meas-wiz-next">Next &rarr;</button></div>';
  document.body.appendChild(wiz);
  const page = wiz.querySelector(".meas-wiz-page");
  const countEl = wiz.querySelector(".meas-wiz-count");
  const progFill = wiz.querySelector(".meas-wiz-progress span");
  const backBtn = wiz.querySelector(".meas-wiz-back");
  const nextBtn = wiz.querySelector(".meas-wiz-next");
  const body = wiz.querySelector(".meas-wiz-body");

  // The size estimator's panel becomes the "usual size" page.
  const estPanel = document.getElementById("sizeEstimatePanel");
  const estBtn = document.getElementById("applyEstimateBtn");
  if (estBtn) estBtn.hidden = true;
  // The tailor finder's panel becomes the "have a pro measure you" page.
  const tailorPanel = document.getElementById("tailorFinderPanel");
  const checklistEl = document.getElementById("tailorChecklist");

  // Pages: "start", "know" / "dontknow", "pro" / "estimate", "list" or a measurement id, or "review".
  let pages = [];
  let idx = 0;
  let borrowed = null; // { field, marker }
  let listFields = []; // the full list page's fields: { m, field, marker, label }
  let listFocusId = ""; // the measurement the full list opens at
  let listSync = null;
  let listTip = null; // the line on top of the full list

  const el = (tag, cls, text) => {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text) n.textContent = text;
    return n;
  };
  const list = () => activeMeasurements();
  const valueOf = (m) => {
    const input = document.getElementById("m_" + m.id);
    const raw = input ? input.value : "";
    const v = parseFloat(raw);
    return raw === "" || isNaN(v) || v <= 0 ? null : v;
  };
  const isDone = (m) => {
    const v = valueOf(m);
    return v !== null && measureHardOk(m, v, measureFieldGetter("m_"));
  };
  const shown = (m, v) => {
    if (m.id === "height") {
      const ft = Math.floor(v / 12);
      return ft + " ft " + Math.round((v - ft * 12) * 10) / 10 + " in";
    }
    if (m.id === "weight") return Math.round(v) + " lb";
    return v + " cm";
  };
  const groupName = (m) =>
    m.part === "body" ? "About you" : m.mode === "body" ? (m.part === "pants" ? "Lower body" : m.part === "vest" ? "Vest" : "Upper body")
      : m.part === "vest" || isVestOnlyType(currentSuitType) ? "Vest" : isPantsOnlyType(currentSuitType) || m.part === "pants" ? "Pants" : "Jacket";
  // Plainer names for the customer (the stored labels stay as they are).
  const nameOf = (m) => ({ back_jacket: "Jacket Length" })[m.id] || m.label;

  // Route picked on the first two pages: "finished" / "body" (I know my
  // measurements) or "pro" / "self" / "estimate" (I don't). "self" =
  // measure a suit you own yourself, with a video on every page.
  // "I know my measurements" (Daniel, 2026-12-23): every measurement on one
  // page ("list"), no videos and not one at a time.
  // Filled in from a store size: the same one page, to check and change
  // (Daniel, 2026-12-28), instead of 16 pages one by one.
  const listRoute = () => ["finished", "body", "estimate"].includes(wiz.dataset.route);
  // Index of the page a measurement is typed on.
  const pageOf = (id) => {
    if (!listRoute()) return pages.indexOf(id);
    listFocusId = id;
    return pages.indexOf("list");
  };
  const dontKnowRoute = (r) => r === "pro" || r === "estimate" || r === "self";
  function buildPages() {
    const route = wiz.dataset.route || "";
    const branch = dontKnowRoute(route) ? "dontknow" : route ? "know" : wiz.dataset.branch || "";
    pages = ["start"];
    if (branch) pages.push(branch);
    if (dontKnowRoute(route)) pages.push(route);
    if (route === "pro") pages.push("pro-bring", "pro-ready");
    if (wiz.dataset.photo === "1" && branch) pages.push("photo");
    if (listRoute()) pages.push("list");
    else if (route) list().forEach((m) => pages.push(m.id));
    if (route) pages.push("review");
    if (route && accountAsk()) pages.push("account");
    if (route && measureFirst) pages.push("saved");
  }
  // Before measurements are kept for later (measured first from the home
  // page, or numbers from a tailor), a guest is asked to sign in so they
  // land in their account. "Keep on this phone only" skips it.
  function accountAsk() {
    // Measured first always starts signed in, so it never asks.
    if (measureFirst) return false;
    return !!(wiz.dataset.route === "pro" && isSupabaseConfigured());
  }
  // After the account page (or straight from review when signed in).
  // skipProfile: just signed in, so loadProfile() saves them once the
  // account's existing measurements are loaded (nothing gets overwritten).
  function finishMeasurements(skipProfile) {
    if (measureFirst) {
      saveMeasureFirst(!skipProfile);
      idx = pages.indexOf("saved");
      render();
      return;
    }
    if (!skipProfile && currentUser && !adminActingForOther()) saveMeasToAccount(currentMeasValues());
    close();
  }

  // Puts the estimator panel, tailor finder panel and tailor checklist
  // back where they live on the page (they're shown inside some pages).
  function restorePanels() {
    if (estPanel && estPanel.parentNode !== document.getElementById("sizeEstimateBox")) {
      const box = document.getElementById("sizeEstimateBox");
      if (box) box.appendChild(estPanel);
    }
    const tBox = document.getElementById("tailorFinderBox");
    if (tailorPanel && tBox && tailorPanel.parentNode !== tBox) {
      tailorPanel.hidden = true;
      tBox.appendChild(tailorPanel);
    }
    if (checklistEl && tailorPanel && checklistEl.parentNode !== tailorPanel) tailorPanel.appendChild(checklistEl);
    const fqPanel = document.getElementById("fitQuizPanel");
    const fqBox = document.getElementById("fitQuizBox");
    if (fqPanel && fqBox && fqPanel.parentNode !== fqBox) {
      fqPanel.hidden = true;
      const toggle = document.getElementById("fitQuizToggleBtn");
      if (toggle) toggle.classList.remove("open");
      fqBox.insertBefore(fqPanel, document.getElementById("fitQuizDone"));
    }
  }

  function putBack({ field, marker }) {
    field.classList.remove("meas-wiz-field", "meas-list-field", "meas-list-empty");
    if (marker.parentNode) marker.parentNode.replaceChild(field, marker);
    else field.remove();
  }
  function takeField(m, cls) {
    const input = document.getElementById("m_" + m.id);
    const field = input && input.closest(".measure-field");
    if (!field) return null;
    const marker = document.createComment("meas");
    field.parentNode.replaceChild(marker, field);
    field.classList.add(cls);
    field.querySelectorAll("input:not([type=hidden])").forEach((i) => i.setAttribute("inputmode", "decimal"));
    return { field, marker };
  }
  function returnBorrowed() {
    listSync = null;
    listTip = null;
    listFields.forEach((x) => {
      if (x.label) x.label.textContent = x.m.label;
      putBack(x);
    });
    listFields = [];
    if (borrowed) putBack(borrowed);
    borrowed = null;
  }
  measureFieldsRebuilt = () => {
    if (!listFields.length) return;
    const top = body.scrollTop;
    render();
    body.scrollTop = top;
  };

  // Every measurement on one page.
  function renderListPage(ms) {
    // Fits one phone screen (Daniel, 2026-12-23): three columns, the title in
    // the top bar, and one line says how to measure the box being typed in.
    const intro = wiz.dataset.route === "estimate"
      ? "Your starting fit, in centimeters. Add your height and weight, then change any number you like."
      : (measureMode === "body" ? "Measured around your body, in centimeters." : "Measured on a suit that fits you well, in centimeters.") +
      " Tap a box to see how to measure it.";
    listTip = el("p", "meas-list-tip", intro);
    page.appendChild(listTip);
    // A 3-piece suit has one more group to fit.
    const grid = el("div", "meas-list" + (ms.some((m) => m.part === "vest") && ms.length > 18 ? " meas-list-long" : ""));
    page.classList.toggle("meas-list-page-long", grid.classList.contains("meas-list-long"));
    page.appendChild(grid);
    let group = null;
    ms.forEach((m) => {
      const got = takeField(m, "meas-list-field");
      if (!got) return;
      if (groupName(m) !== group) {
        group = groupName(m);
        if (m.part !== "body") grid.appendChild(el("h3", "meas-list-head", group));
      }
      const label = got.field.querySelector("label");
      if (label) label.textContent = nameOf(m);
      grid.appendChild(got.field);
      listFields.push({ m, field: got.field, marker: got.marker, label });
    });
    listSync = () => {
      const done = ms.filter(isDone).length;
      countEl.textContent = (measureMode === "body" ? "Body measurements" : "Finished suit sizes") + ": " + done + " of " + ms.length;
      progFill.style.width = (done / Math.max(ms.length, 1)) * 100 + "%";
      listFields.forEach((x) => { if (valueOf(x.m) !== null) x.field.classList.remove("meas-list-empty"); });
    };
    listSync();
    setNext("Done &check;", true);
    const at = listFields.find((x) => x.m.id === listFocusId);
    listFocusId = "";
    if (at) showListField(at.field);
  }
  function showListField(field) {
    field.scrollIntoView({ block: "center" });
    const input = field.querySelector("input:not([type=hidden])");
    if (input) try { input.focus({ preventScroll: true }); } catch (e) {}
  }
  // Marks every box that is empty or wrong and goes to the first one.
  function listOk() {
    const bad = listFields.filter((x) => !fieldOk(x.m, x.field));
    if (!bad.length) return true;
    // Empty boxes only turn red; one line on top says so for all of them.
    const empty = bad.filter((x) => valueOf(x.m) === null);
    empty.forEach((x) => x.field.classList.add("meas-list-empty"));
    showListField(bad[0].field);
    if (empty.length && listTip) {
      listTip.textContent = empty.length === 1 ? nameOf(empty[0].m) + " is still empty." : empty.length + " boxes are still empty.";
      listTip.classList.add("meas-list-tip-alert");
    }
    return false;
  }
  page.addEventListener("focusin", (e) => {
    const x = listFields.find((f) => f.field.contains(e.target));
    if (!x || !listTip) return;
    const how = x.m.hint || MEAS_WIZ_HINTS[x.m.id] || "";
    const note = x.field.querySelector(".measure-prefill-note");
    listTip.textContent = nameOf(x.m) + ": " + how + (/[.!?]$/.test(how) ? "" : ".") + (note ? " " + note.textContent : "");
    listTip.classList.remove("meas-list-tip-alert");
  });

  // How many items in the tailor list have a number typed in.
  const tailorTyped = () => list().filter((m) => m.part !== "body" && valueOf(m) !== null).length;
  let tailorTypedSync = null;
  wiz.addEventListener("input", () => {
    if (photoRead) photoRead.saved = ""; // changed since "Save to my account"
    if (tailorTypedSync) tailorTypedSync();
    if (listSync) listSync();
  });
  // Next page after "Use these measurements": the next measurement still
  // missing, or the review page.
  function nextMissing(fromKey) {
    const ms = list();
    const from = ms.findIndex((m) => m.id === fromKey);
    const m = ms.find((x, i) => i > from && !isDone(x)) || ms.find((x) => !isDone(x) && x.id !== fromKey);
    return m ? pageOf(m.id) : pages.indexOf("review");
  }

  // Admin body scan from the first page: body measurements mode, run the
  // scan over the wizard, then land on the first missing one or the review.
  function startBodyScan() {
    loadBodyScan().then(() => {
      const btn = document.getElementById("bodyScanBtn");
      if (btn) btn.click();
    }).catch(() => {});
  }
  // Fit questionnaire "Use these measurements": go check them, like a scan.
  window.addEventListener("fitquiz:applied", () => {
    if (!measWizOpen) return;
    wiz.dataset.route = "finished";
    wiz.dataset.branch = "know";
    wiz.dataset.fromQuiz = "1";
    buildPages();
    idx = pages.indexOf("review");
    if (idx < 0) idx = 0;
    saveDraft();
    render();
  });
  window.addEventListener("bodyscan:applied", () => {
    if (!measWizOpen) return;
    wiz.dataset.route = "body";
    wiz.dataset.branch = "know";
    buildPages();
    wiz.dataset.fillMissing = "1";
    idx = nextMissing(null);
    if (idx < 0) idx = pages.indexOf("review");
    saveDraft();
    render();
  });

  // ---- Upload a picture of the measurements (Daniel, 2026-12-22) ----
  // The read-measurements edge function (Claude) copies the numbers off up
  // to 3 pictures. They're converted here, put in the same m_<id> boxes and
  // shown on the review page next to the picture, so every number is checked
  // by the customer. Pictures stay in memory only and are dropped when the
  // pages close.
  const PHOTO_MAX = 3;
  let photoPics = []; // data URLs
  let photoKind = ""; // "finished" | "body", picked by the customer
  let photoRead = null; // { ids: { id: { text, unsure } }, others, note, saved }
  let photoBusy = 0; // token of the reading in progress
  let photoError = "";
  function dropPhoto() {
    photoPics = [];
    photoKind = "";
    photoRead = null;
    photoBusy = 0;
    photoError = "";
    delete wiz.dataset.photo;
  }
  function openPhoto(kind) {
    dropPhoto();
    photoKind = kind;
    wiz.dataset.photo = "1";
    if (wiz.dataset.route !== "pro") {
      wiz.dataset.route = "";
      wiz.dataset.branch = "know";
    }
    buildPages();
    idx = pages.indexOf("photo");
    render();
  }
  // Kept in the page: iPhone Safari can drop the "change" event of an input
  // that isn't attached.
  const photoInput = document.createElement("input");
  photoInput.type = "file";
  photoInput.id = "measPhotoInput";
  photoInput.accept = "image/*";
  photoInput.tabIndex = -1;
  photoInput.setAttribute("aria-hidden", "true");
  photoInput.style.cssText = "position:fixed;left:-9999px;top:0;width:1px;height:1px;opacity:0;";
  document.body.appendChild(photoInput);
  photoInput.addEventListener("change", () => {
    const file = photoInput.files && photoInput.files[0];
    if (!file || pages[idx] !== "photo") return;
    shrinkPhoto(file).then((url) => {
      if (wiz.dataset.photo !== "1" || photoPics.length >= PHOTO_MAX) return;
      photoPics.push(url);
      photoError = "";
    }, () => {
      photoError = "We couldn't open that picture. Please try a JPG or PNG.";
    }).then(() => { if (measWizOpen && pages[idx] === "photo") render(); });
  });
  function shrinkPhoto(file) {
    return new Promise((resolve, reject) => {
      const src = URL.createObjectURL(file);
      const img = new Image();
      img.onerror = () => { URL.revokeObjectURL(src); reject(new Error("open")); };
      img.onload = () => {
        // Larger than the suit photos: handwriting needs the detail.
        const scale = Math.min(1, 2000 / Math.max(img.naturalWidth, img.naturalHeight));
        const c = document.createElement("canvas");
        c.width = Math.max(1, Math.round(img.naturalWidth * scale));
        c.height = Math.max(1, Math.round(img.naturalHeight * scale));
        const g = c.getContext("2d");
        g.fillStyle = "#fff";
        g.fillRect(0, 0, c.width, c.height);
        g.drawImage(img, 0, 0, c.width, c.height);
        URL.revokeObjectURL(src);
        resolve(c.toDataURL("image/jpeg", 0.88));
      };
      img.src = src;
    });
  }

  function renderPhotoPage() {
    const busy = !!photoBusy;
    page.append(
      el("p", "meas-wiz-eyebrow", "Upload a picture"),
      el("h2", "meas-wiz-q", busy ? "Reading your numbers\u2026" : "Upload your measurements"),
      el("p", "meas-wiz-hint", busy ? "This takes about 15 seconds." : "A tailor's sheet, a handwritten note or a screenshot. Make sure every number is easy to read.")
    );
    if (photoPics.length) {
      const strip = el("div", "meas-photo-strip" + (busy ? " busy" : ""));
      photoPics.forEach((url, i) => {
        const cell = el("div", "meas-photo-thumb");
        const img = document.createElement("img");
        img.src = url;
        img.alt = "Your picture " + (i + 1);
        cell.appendChild(img);
        if (!busy) {
          const x = el("button", "meas-photo-remove", "\u00d7");
          x.type = "button";
          x.setAttribute("aria-label", "Remove picture " + (i + 1));
          x.addEventListener("click", () => { photoPics.splice(i, 1); render(); });
          cell.appendChild(x);
        }
        strip.appendChild(cell);
      });
      page.appendChild(strip);
    }
    if (busy) {
      nextBtn.hidden = true;
      return;
    }
    if (photoPics.length < PHOTO_MAX) {
      const pick = el("button", "meas-photo-pick", photoPics.length ? "+ Add another picture" : "Choose a picture");
      pick.type = "button";
      pick.addEventListener("click", () => {
        photoInput.value = "";
        photoInput.click();
      });
      page.appendChild(pick);
    }
    // Numbers from our own tailor list are always fitted sizes.
    if (wiz.dataset.route !== "pro") {
      page.appendChild(el("p", "meas-photo-label", "What are these numbers?"));
      const kinds = el("div", "meas-photo-kinds");
      [["finished", "Finished suit sizes", "Measured on a suit"], ["body", "Body measurements", "Measured around you"]].forEach(([k, t, sub]) => {
        const b = el("button", "meas-wiz-option" + (photoKind === k ? " active" : ""));
        b.type = "button";
        b.setAttribute("aria-pressed", photoKind === k ? "true" : "false");
        b.append(el("b", "", t), el("span", "", sub));
        b.addEventListener("click", () => {
          const top = body.scrollTop;
          photoKind = k;
          photoError = "";
          render();
          body.scrollTop = top;
        });
        kinds.appendChild(b);
      });
      page.appendChild(kinds);
    }
    if (photoError) {
      const err = el("p", "meas-photo-error", photoError);
      err.setAttribute("role", "alert");
      page.appendChild(err);
    }
    page.appendChild(el("p", "meas-photo-note", "We use the picture only to read your numbers. We don't save it."));
    nextBtn.hidden = !photoPics.length;
    setNext("Read my numbers &rarr;", true);
  }

  async function readPhotos() {
    if (photoBusy || !photoPics.length) return;
    if (!photoKind) {
      photoError = "Please choose what these numbers are.";
      render();
      const e = page.querySelector(".meas-photo-error");
      if (e) e.scrollIntoView({ block: "center" });
      return;
    }
    const token = (photoBusy = Date.now());
    const kind = photoKind;
    photoError = "";
    render();
    const ids = MEASUREMENTS.filter((m) => !m.factoryOptional && (m.part === "body" || (m.mode || "finished") === kind) &&
      measurementForType(m, currentSuitType)).map((m) => m.id);
    let data = null;
    let status = 0;
    try {
      const res = await fetch(SUPABASE_URL + "/functions/v1/read-measurements", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ mode: kind, ids: ids, images: photoPics }),
      });
      status = res.status;
      data = await res.json().catch(() => null);
    } catch (e) {
      data = null;
    }
    if (photoBusy !== token) return; // closed or left meanwhile
    photoBusy = 0;
    const result = data && data.ok && data.result;
    const items = result && Array.isArray(result.items) ? result.items : [];
    if (!items.length) {
      photoError = status === 429 ? "Too many pictures for now. Please try again in an hour, or type the numbers in."
        : result ? "We couldn't find measurements we can use in that picture. Try a clearer one, or go back and type them in."
        : "Something went wrong reading the picture. Please try again.";
      if (pages[idx] === "photo") render();
      return;
    }
    applyPhotoNumbers(kind, items, result);
  }

  function applyPhotoNumbers(kind, items, result) {
    measureTypeOk = null;
    if (measureMode !== kind) setMeasureMode(kind);
    const got = {};
    const flat = {};
    items.forEach((it) => {
      const m = MEASUREMENTS.find((x) => x.id === it.id);
      const input = document.getElementById("m_" + it.id);
      const n = Number(it.value);
      if (!m || !input || got[it.id] || !(n > 0)) return;
      let v = null;
      if (m.id === "weight") v = it.unit === "kg" ? Math.round(n * 2.20462) : it.unit === "lb" ? Math.round(n) : null;
      else {
        const cm = { cm: n, mm: n / 10, in: n * 2.54 }[it.unit];
        if (cm) v = m.id === "height" ? Math.round((cm / 2.54) * 2) / 2 : r1(cm);
      }
      if (!v) return;
      input.value = String(v);
      delete input.dataset.prefill;
      flat[it.id] = !!it.flat && (MEASURE_AROUND_IDS.indexOf(it.id) >= 0 || it.id === "vest_chest" || it.id === "vest_stomach");
      const written = String(it.written || n).trim().slice(0, 24);
      // Unit added only when what's written doesn't already carry one.
      const unit = /[a-z"'\u2033\u2032\u201d\u2019]/i.test(written) ? "" : " " + it.unit;
      got[it.id] = { text: "Picture: " + written + unit, unsure: !!it.unsure };
    });
    // Numbers measured across a garment laid flat are doubled: when the
    // picture says so, or by the same guess as when typed.
    const get = measureFieldGetter("m_");
    Object.keys(got).forEach((id) => {
      const m = MEASUREMENTS.find((x) => x.id === id);
      const d = flat[id] ? r1(get(id) * 2) : measureHalfGuess(m, get(id), get);
      if (d === null) return;
      document.getElementById("m_" + id).value = String(d);
      got[id].text += ", doubled";
    });
    Object.keys(got).forEach((id) => { if (got[id].unsure) got[id].text += ". Please check"; });
    prefillVestFromJacket();
    const lengthUnit = (items.find((it) => it.id !== "height" && it.id !== "weight") || {}).unit;
    photoRead = {
      ids: got,
      others: (Array.isArray(result.others) ? result.others : []).slice(0, 8)
        .map((o) => ({ label: String(o.label || "").slice(0, 40), written: String(o.written || "").slice(0, 24) })),
      note: result.unitsWritten || !lengthUnit ? "" : "No unit was written, so we read them as " + (lengthUnit === "in" ? "inches" : lengthUnit) + ".",
      saved: "",
    };
    if (wiz.dataset.route !== "pro") {
      wiz.dataset.route = kind;
      wiz.dataset.branch = "know";
    }
    buildPages();
    idx = pages.indexOf("review");
    saveDraft();
    render();
  }

  // Top of the review page after an upload: the picture (tap to enlarge),
  // what to check, and "Save to my account" (Daniel, 2026-12-22).
  function photoReviewBox() {
    const box = el("div", "meas-photo-review");
    const n = Object.keys(photoRead.ids).filter((id) => photoRead.ids[id]).length;
    box.appendChild(el("p", "meas-photo-check", "We read " + n + (n === 1 ? " number" : " numbers") +
      " from your picture. Please check each one. " + photoRead.note));
    const strip = el("div", "meas-photo-strip");
    photoPics.forEach((url, i) => {
      const b = el("button", "meas-photo-thumb");
      b.type = "button";
      b.setAttribute("aria-label", "Enlarge picture " + (i + 1));
      const img = document.createElement("img");
      img.src = url;
      img.alt = "Your picture " + (i + 1);
      b.appendChild(img);
      b.addEventListener("click", () => b.classList.toggle("big"));
      strip.appendChild(b);
    });
    box.appendChild(strip);
    // Not while the admin is measuring for a client: it would go to the
    // admin's own account.
    if (isSupabaseConfigured() && !adminActingForOther()) {
      const save = el("button", "btn-primary meas-photo-save", "Save to my account");
      save.type = "button";
      const msg = el("p", "meas-photo-note");
      msg.setAttribute("role", "status");
      const sync = () => {
        const st = photoRead ? photoRead.saved : "";
        save.disabled = st === "busy" || st === "done";
        save.textContent = st === "busy" ? "Saving\u2026" : st === "done" ? "\u2713 Saved to my account" : "Save to my account";
      };
      sync();
      save.addEventListener("click", () => savePhotoNumbers(save, msg, sync));
      box.append(save, msg);
    }
    return box;
  }
  function savePhotoNumbers(btn, msg, sync) {
    if (mixupGate(() => savePhotoNumbers(btn, msg, sync))) return;
    const read = photoRead;
    if (!read) return;
    const values = currentMeasValues();
    const off = [];
    MEASUREMENTS.forEach((m) => {
      if (values[m.id] === undefined) return;
      if (measureHardOk(m, parseFloat(values[m.id]), measureFieldGetter("m_"))) return;
      off.push(nameOf(m));
      delete values[m.id];
    });
    const show = (state, text) => {
      read.saved = state;
      sync();
      msg.textContent = text;
    };
    const done = () => show("done", off.length ? "Except " + off.join(", ") + ". Please fix " + (off.length === 1 ? "that number" : "those numbers") + " first." : "");
    const failed = () => show("", "Not saved. Check your connection and try again.");
    if (!list().some((m) => values[m.id] !== undefined)) {
      show("", "These numbers look off. Please fix them first.");
      return;
    }
    if (currentUser) {
      show("busy", "");
      // The account's saved numbers must be loaded first: saving merges
      // into them.
      Promise.resolve(currentProfile ? null : loadProfile())
        .then(() => saveProfileMeasurements(values))
        .then((ok) => (ok ? done() : failed()), failed);
      return;
    }
    // Guest: kept until they're signed in (also through Continue with
    // Google), then loadProfile() saves them.
    markMeasToAccount(values);
    requireSignIn(btn, "Sign in or create an account to save your measurements to your profile.", () => {
      show("busy", "");
      let tries = 0;
      const wait = () => {
        const saved = currentProfile && currentProfile.measurements;
        if (saved && Object.keys(values).every((k) => String(saved[k]) === String(values[k]))) done();
        else if (++tries > 40) failed();
        else setTimeout(wait, 300);
      };
      wait();
    });
  }

  function setNext(label, primary) {
    nextBtn.innerHTML = label;
    nextBtn.classList.toggle("meas-wiz-finish", !!primary);
  }

  function render() {
    returnBorrowed();
    restorePanels();
    stopMeasVideos(page);
    page.innerHTML = "";
    page.classList.remove("in");
    void page.offsetWidth;
    page.classList.add("in");
    body.scrollTop = 0;
    tailorChooseSync = null;
    tailorTypedSync = null;
    const key = pages[idx];
    page.classList.toggle("meas-list-page", key === "list");
    if (key === "review") wiz.dataset.fillMissing = "";
    const ms = list();
    const qIndex = ms.findIndex((m) => m.id === key);
    countEl.textContent = qIndex > -1 ? qIndex + 1 + " of " + ms.length : key === "review" ? "Review" : "";
    progFill.style.width = (qIndex > -1 ? (qIndex / ms.length) * 100 : key === "review" || key === "saved" || key === "account" ? 100 : 0) + "%";
    backBtn.style.visibility = idx === 0 ? "hidden" : "visible";
    nextBtn.hidden = false;

    const optionPage = (eyebrow, question, options) => {
      page.append(el("p", "meas-wiz-eyebrow", eyebrow), el("h2", "meas-wiz-q", question));
      const opts = el("div", "meas-wiz-options");
      options.forEach(([on, title, sub, pick]) => {
        const b = el("button", "meas-wiz-option");
        b.type = "button";
        b.classList.toggle("active", !!on);
        b.append(el("b", "", title), el("span", "", sub));
        b.addEventListener("click", pick);
        opts.appendChild(b);
      });
      page.appendChild(opts);
      nextBtn.hidden = true;
    };
    const pickRoute = (route) => () => {
      delete wiz.dataset.fromQuiz;
      dropPhoto();
      wiz.dataset.route = route;
      try {
        if (route === "self") sessionStorage.setItem(MEAS_SELF_KEY, "1");
        else sessionStorage.removeItem(MEAS_SELF_KEY);
      } catch (e) { /* storage unavailable */ }
      if (route !== "pro") measuredBy = null;
      const mode = route === "body" ? "body" : "finished";
      if (measureMode !== mode) {
        setMeasureMode(mode);
        saveDraft();
      }
      buildPages();
      go(1);
    };
    const pickBranch = (branch) => () => {
      delete wiz.dataset.fromQuiz;
      dropPhoto();
      if (wiz.dataset.branch !== branch) wiz.dataset.route = "";
      wiz.dataset.branch = branch;
      buildPages();
      go(1);
    };

    if (key === "start") {
      const br = wiz.dataset.branch || "";
      const startOpts = [
        [br === "dontknow", "I don't know my measurements", "We'll help. Have a pro measure you, do it yourself, or start from your usual size.", pickBranch("dontknow")],
        [br === "know", "I know my measurements", "Send us a picture of them, or type them in on one page.", pickBranch("know")],
      ];
      // Admin-only test of the phone body scan (Daniel 2026-12-14).
      if (currentIsAdmin) startOpts.push([false, "Scan my body with my phone", "Admin test. Customers don't see this.", startBodyScan]);
      // Admin only: fit questionnaire (fit-quiz.js, Daniel 2026-12-20).
      if (currentIsAdmin && typeof window.fitQuizEnsureOrder === "function") startOpts.push([br === "fitquiz", "Fit questionnaire", "Admin only. Sizes and body shape pictures estimate every measurement.", pickBranch("fitquiz")]);
      optionPage("Measurements", "How would you like to be measured?", startOpts);
      page.querySelectorAll(".meas-wiz-option").forEach((o, i) => { if (i >= 2) o.classList.add("meas-wiz-option-admin"); });
      return;
    }
    if (key === "fitquiz") {
      page.append(el("p", "meas-wiz-eyebrow", "Admin only"), el("h2", "meas-wiz-q", "Fit questionnaire"));
      const panel = document.getElementById("fitQuizPanel");
      if (panel) {
        panel.hidden = false;
        page.appendChild(panel);
        window.fitQuizEnsureOrder();
      }
      nextBtn.hidden = true;
      return;
    }
    if (key === "know") {
      const r = wiz.dataset.route || "";
      optionPage("I know my measurements", "Which measurements do you have?", [
        [r === "finished", "Finished suit sizes", "Measured on a suit that fits you well.", pickRoute("finished")],
        [r === "body", "Body measurements", "Measured around your body. Our tailors add the right room.", pickRoute("body")],
        [false, "Upload a picture of them", "A tailor's sheet, a handwritten note or a screenshot. We fill in the numbers for you to check.", () => openPhoto("")],
      ]);
      return;
    }
    if (key === "dontknow") {
      const r = wiz.dataset.route || "";
      optionPage("I don't know my measurements", "How can we help?", [
        [r === "pro", "Have a pro measure me", "We'll find a tailor near you and give you the list to bring.", pickRoute("pro")],
        [r === "self", "Measure yourself", "Lay a suit that fits you flat and measure it. We show you each step in a short video.", pickRoute("self")],
        [r === "estimate", "Fill in from standard sizing", "Tell us your usual store size. We fill in the rest on one page for you to check.", pickRoute("estimate")],
      ]);
      return;
    }
    if (key === "pro") {
      page.append(el("p", "meas-wiz-eyebrow", "Have a pro measure you"), el("h2", "meas-wiz-q", "Choose a tailor near you"));
      page.appendChild(el("p", "meas-wiz-hint", "Search your address or ZIP, then tap Choose on a tailor."));
      if (tailorPanel) {
        tailorPanel.hidden = false;
        page.appendChild(tailorPanel);
      }
      const own = el("button", "meas-wiz-own", "I'll use my own tailor");
      own.type = "button";
      own.addEventListener("click", () => {
        chosenTailors = [];
        go(1, true);
      });
      page.appendChild(own);
      // House call (Daniel, 2026-11-17): a quiet link under the tailor
      // search that opens WhatsApp to the Scott's Suits business number
      // with a ready-made message. Scott's Suits only.
      if (SITE_BRAND.id === "scott") {
        const home = el("a", "meas-wiz-home", "Prefer a house call? Message us on WhatsApp");
        home.href = homeVisitWhatsAppLink();
        home.target = "_blank";
        home.rel = "noopener";
        const sent = el("p", "meas-wiz-home-sent", "Send the message in WhatsApp and we'll reply to set a time. Your design is saved.");
        sent.hidden = true;
        home.addEventListener("click", () => {
          home.href = homeVisitWhatsAppLink();
          measuredBy = "House call by Scott's Suits";
          saveDraft();
          sent.hidden = false;
        });
        page.append(home, sent);
      }
      const sync = () => {
        nextBtn.hidden = !chosenTailors.length;
      };
      sync();
      // Tapping Choose on a tailor goes straight to the next page.
      tailorChooseSync = () => {
        sync();
        if (chosenTailors.length) go(1, true);
      };
      setNext("Next &rarr;");
      return;
    }
    if (key === "pro-bring") {
      page.append(el("p", "meas-wiz-eyebrow", "Step 1 of 2"), el("h2", "meas-wiz-q", "At the tailor"));
      const who = chosenTailors.length ? chosenTailors.map((t) => t.name).join(" or ") : "your tailor";
      const steps = el("ol", "tc-steps");
      [
        ["Copy or print this list.", "Use the buttons below. Or just show this screen."],
        ["Go to " + who + ".", "Wear or bring a suit that fits you well."],
        ["Have them measure you.", "They type each number in cm in the boxes below, or write it on the list."],
        ["Typed in here? Tap \u201cUse these measurements\u201d.", "On paper? Come back on this phone and tap \u201cEnter my measurements\u201d. Your design is saved for 60 days."],
      ].forEach(([b, t]) => {
        const li = document.createElement("li");
        li.append(el("b", "", b), el("span", "", t));
        steps.appendChild(li);
      });
      page.append(el("p", "tc-steps-title", "What to do"), steps);
      renderTailorChecklist();
      if (checklistEl) page.appendChild(checklistEl);
      measAutosaveNoteEl = el("p", "tc-autosave", measAutosaveIdleNote());
      measAutosaveNoteEl.setAttribute("role", "status");
      page.appendChild(measAutosaveNoteEl);
      // Numbers typed into the list are the measurements: once any are in,
      // Next skips the re-entry and goes to what's still missing, then review.
      const sync = () => {
        const n = tailorTyped();
        setNext(n ? "Use these measurements &rarr;" : "Next &rarr;", n > 0 && !list().some((m) => m.part !== "body" && !isDone(m)));
      };
      sync();
      tailorTypedSync = sync;
      return;
    }
    if (key === "pro-ready") {
      page.append(el("p", "meas-wiz-eyebrow", "Step 2 of 2"), el("h2", "meas-wiz-q", "Got your numbers?"));
      page.appendChild(el("p", "meas-wiz-hint", "Type in what the tailor wrote, one at a time. Not yet? Close this and come back on this phone later. Your design is saved for 60 days."));
      const up = el("button", "meas-photo-pick", "Upload a picture of the list");
      up.type = "button";
      up.addEventListener("click", () => openPhoto("finished"));
      page.appendChild(up);
      setNext("Enter them &rarr;");
      return;
    }
    if (key === "photo") {
      renderPhotoPage();
      return;
    }

    if (key === "list") {
      renderListPage(ms);
      return;
    }

    if (key === "self") {
      page.append(el("p", "meas-wiz-eyebrow", "Measure yourself"), el("h2", "meas-wiz-q", "Measure a suit that fits you"));
      const need = el("ul", "meas-wiz-need");
      ["A suit jacket and pants that fit you well", "A soft tape measure", "A table or flat floor"].forEach((t) => need.appendChild(el("li", "", t)));
      page.appendChild(need);
      page.appendChild(el("p", "meas-wiz-hint", "Lay each piece flat and smooth. Every step has a short video. Measure across and double it where the video says so. Enter centimeters."));
      setNext("Start &rarr;");
      return;
    }

    if (key === "estimate") {
      page.append(el("p", "meas-wiz-eyebrow", "Your usual size"), el("h2", "meas-wiz-q", "What size do you buy in a store?"));
      if (estPanel) {
        estPanel.hidden = false;
        page.appendChild(estPanel);
      }
      page.appendChild(el("p", "meas-wiz-hint", "We fill in every measurement. You check them all on one page next."));
      setNext("Fill in &rarr;");
      return;
    }

    if (key === "account") {
      page.append(
        el("p", "meas-wiz-eyebrow", "Save your measurements"),
        el("h2", "meas-wiz-q", "Save them to your account"),
        el("p", "meas-wiz-hint", "Sign in or create an account to save your measurements to your profile.")
      );
      const keep = el("button", "meas-wiz-own", "Keep on this phone only");
      keep.type = "button";
      keep.addEventListener("click", () => {
        clearMeasToAccount();
        finishMeasurements();
      });
      page.appendChild(keep);
      setNext(currentUser ? "Save &rarr;" : "Sign in to save &rarr;", true);
      return;
    }

    if (key === "saved") {
      page.append(
        el("p", "meas-wiz-eyebrow", "Saved"),
        el("h2", "meas-wiz-q", "Your measurements are saved"),
        el("p", "meas-wiz-hint", "Kept on this phone for 60 days" + (currentUser ? " and in your account" : "") +
          ". They'll be filled in when you design your suit.")
      );
      setNext("Start Designing &rarr;", true);
      return;
    }

    if (key === "review") {
      const missing = ms.filter((m) => !isDone(m));
      page.append(
        el("p", "meas-wiz-eyebrow", missing.length ? "Almost there" : "All set"),
        el("h2", "meas-wiz-q", missing.length ? missing.length + " still to fill in" : "Your measurements")
      );
      page.appendChild(el("p", "meas-wiz-kind", measureMode === "body"
        ? "Entered as body measurements. Our tailors add the room."
        : "Entered as fitted suit sizes: how the suit should fit."));
      if (photoRead) page.appendChild(photoReviewBox());
      page.appendChild(summaryList(true));
      if (photoRead && photoRead.others.length) {
        page.appendChild(el("p", "meas-photo-note", "Also on your picture, not needed: " +
          photoRead.others.map((o) => o.label + " " + o.written).join(", ") + "."));
      }
      setNext(missing.length ? "Fill in the rest &rarr;" : "Done &check;", !missing.length);
      return;
    }

    const m = ms[qIndex];
    if (!m) return;
    page.appendChild(el("p", "meas-wiz-eyebrow", groupName(m)));
    const q = el("h2", "meas-wiz-q", nameOf(m));
    page.appendChild(q);
    const hint = m.hint || MEAS_WIZ_HINTS[m.id];
    if (hint) page.appendChild(el("p", "meas-wiz-hint", hint + (/[.!?]$/.test(hint) ? "" : ".")));
    const vid = m.mode !== "body" && m.part !== "body" ? measVideoEl(m.id) : null;
    if (vid) page.appendChild(vid);
    borrowed = takeField(m, "meas-wiz-field");
    if (borrowed) {
      const field = borrowed.field;
      page.appendChild(field);
      if (m.part !== "body") {
        const conv = el("p", "meas-wiz-conv");
        const upd = () => {
          const v = valueOf(m);
          conv.textContent = v ? "= " + Math.round((v / 2.54) * 10) / 10 + " inches" : "In centimeters. 1 inch = 2.54 cm";
        };
        upd();
        field.querySelector("input").addEventListener("input", upd);
        page.appendChild(conv);
      }
      const first = field.querySelector("input:not([type=hidden]):not([hidden])");
      if (first) setTimeout(() => { try { first.focus({ preventScroll: true }); } catch (e) {} }, 260);
    }
    setNext("Next &rarr;");
  }

  function summaryList(inWizard) {
    const box = el("div", "meas-sum-list");
    let last = null;
    list().forEach((m) => {
      const g = groupName(m);
      if (g !== last) box.appendChild(el("p", "meas-sum-head", g));
      last = g;
      const row = el("button", "meas-sum-row" + (isDone(m) ? "" : " missing"));
      row.type = "button";
      const v = valueOf(m);
      const name = el("span", "meas-sum-label", nameOf(m));
      const from = inWizard && photoRead ? photoRead.ids[m.id] : null;
      if (from) name.appendChild(el("small", from.unsure ? "meas-photo-unsure" : "", from.text));
      else if (inWizard && photoRead && v !== null) name.appendChild(el("small", "", "Not on your picture"));
      row.append(name, el("span", "meas-sum-val", v !== null ? shown(m, v) : "Add"));
      row.addEventListener("click", () => {
        if (!inWizard) open();
        buildPages();
        idx = pageOf(m.id);
        wiz.dataset.returnToReview = listRoute() ? "" : "1";
        render();
      });
      box.appendChild(row);
    });
    return box;
  }

  function currentFieldOk() {
    const key = pages[idx];
    const m = list().find((x) => x.id === key);
    return !m || fieldOk(m, borrowed && borrowed.field);
  }
  // Is this measurement ready to go on? Shows what's wrong under its box.
  function fieldOk(m, field) {
    // Half way around (typed then Enter, without leaving the box): double
    // it and stay on the page once so the note is seen.
    const inp = document.getElementById("m_" + m.id);
    if (field && inp) {
      if (measureAutoDouble(inp, m, measureFieldGetter("m_"), field, () => inp.measureCheck && inp.measureCheck(true))) {
        inp.dataset.halfAck = inp.value;
        return false;
      }
      if (inp.dataset.halfDoubled && inp.dataset.halfDoubled === inp.value && inp.dataset.halfAck !== inp.value) {
        inp.dataset.halfAck = inp.value;
        return false;
      }
    }
    const v = valueOf(m);
    const err = field && field.querySelector(".measure-field-error");
    const issue = v === null ? null : measureIssue(m, v, measureFieldGetter("m_"));
    if (v !== null && (!issue || !issue.hard)) {
      // An unusual (but possible) number: show the warning and make Next
      // need a second tap, so it isn't skipped past unseen.
      if (issue && field && field.dataset.warnAck !== String(v)) {
        field.dataset.warnAck = String(v);
        if (err) {
          err.textContent = issue.text + " Tap " + (listFields.length ? "Done" : "Next") + " again if it's right.";
          err.classList.add("measure-field-warn");
          err.hidden = false;
        }
        field.classList.add("measure-field-unusual");
        return false;
      }
      return true;
    }
    if (err) {
      err.textContent = v === null ? "Please enter a number." : issue.text;
      err.classList.remove("measure-field-warn");
      field.classList.remove("measure-field-unusual");
      err.hidden = false;
      field.classList.add("measure-field-invalid");
    }
    return false;
  }

  // Body vs fitted mix-up (Daniel, 2026-11-13): when the numbers so far
  // look like the other kind, the customer must say which they are before
  // going on. Picking the other kind moves the numbers to its fields and
  // asks for the ones it still needs. Returns true when it stopped to ask.
  function mixupGate(cont) {
    if (wiz.dataset.route === "estimate") return false;
    const r = measureTypeAskNeeded(measureFieldGetter("m_"), measureMode, measureTypeOk);
    if (!r) return false;
    askMeasureType(r, measureMode, (pick) => {
      if (pick === measureMode) {
        measureTypeOk = { mode: measureMode, score: r.score };
        cont();
        return;
      }
      returnBorrowed();
      const typed = {};
      MEASUREMENTS.forEach((m) => {
        const input = document.getElementById("m_" + m.id);
        if (input && input.value !== "") typed[m.id] = input.value;
      });
      const moved = measureTypeConvert(typed, pick);
      setMeasureMode(pick);
      Object.keys(moved).forEach((id) => {
        const input = document.getElementById("m_" + id);
        if (input) input.value = moved[id];
      });
      measureTypeOk = { mode: pick, score: 99 };
      if (photoRead) {
        // The "Picture: 40 in" notes move with their numbers.
        const body = { height: photoRead.ids.height, weight: photoRead.ids.weight };
        photoRead.ids = Object.assign(body, measureTypeConvert(photoRead.ids, pick));
        photoKind = pick;
      }
      if (wiz.dataset.route !== "pro" && !(wiz.dataset.route === "self" && pick === "finished")) wiz.dataset.route = pick;
      wiz.dataset.branch = dontKnowRoute(wiz.dataset.route) ? "dontknow" : "know";
      buildPages();
      wiz.dataset.fillMissing = "1";
      idx = nextMissing(null);
      saveDraft();
      render();
    });
    return true;
  }

  function go(step, force) {
    const key = pages[idx];
    // Back from Review after the fit questionnaire returns to its estimate,
    // not the last measurement page and its video (Daniel, 2026-12-20).
    if (step < 0 && key === "review" && wiz.dataset.fromQuiz === "1") {
      delete wiz.dataset.fromQuiz;
      wiz.dataset.route = "";
      wiz.dataset.branch = "fitquiz";
      buildPages();
      idx = pages.indexOf("fitquiz");
      render();
      return;
    }
    // Back to the page that shows the picture the numbers came from.
    if (step < 0 && key === "list" && photoRead) {
      idx = pages.indexOf("review");
      render();
      return;
    }
    if (step < 0 && key === "review" && photoRead) {
      idx = pages.indexOf("photo");
      render();
      return;
    }
    if (step > 0 && key === "photo") {
      readPhotos();
      return;
    }
    // "Enter them" instead of uploading the list.
    if (step > 0 && key === "pro-ready" && wiz.dataset.photo) {
      dropPhoto();
      buildPages();
    }
    if (step > 0 && key === "saved") {
      close();
      startDesigning();
      return;
    }
    if (step > 0 && key === "pro" && !force && !chosenTailors.length) return;
    if (step > 0 && key === "pro") {
      measuredBy = chosenTailors.length
        ? chosenTailors.map((t) => t.name + (t.city ? " (" + t.city + (t.state ? ", " + t.state : "") + ")" : "")).join(" or ")
        : "Customer's own tailor";
    }
    if (step > 0 && key === "estimate" && estBtn) {
      estBtn.click(); // fills every field (handler in the estimator code)
      if (estPanel) estPanel.hidden = false;
    }
    if (step > 0 && key === "pro-bring" && tailorTyped()) {
      if (mixupGate(() => go(step, force))) return;
      wiz.dataset.fillMissing = "1";
      idx = nextMissing(null);
      saveDraft();
      render();
      return;
    }
    if (step > 0 && !currentFieldOk()) return;
    if (step > 0 && key === "list" && !listOk()) return;
    if (step > 0 && (key === "review" || key === "list" || list().some((m) => m.id === key)) && mixupGate(() => go(step, force))) return;
    // The full list is its own review. Numbers read from a picture go back
    // to the page that shows the picture.
    if (step > 0 && key === "list") {
      if (!photoRead) {
        finishMeasurements();
        return;
      }
      idx = pages.indexOf("review");
      saveDraft();
      render();
      return;
    }
    if (step > 0 && wiz.dataset.fillMissing === "1" && list().some((m) => m.id === key)) {
      idx = nextMissing(key);
      saveDraft();
      render();
      return;
    }
    if (step > 0 && key === "review") {
      const firstMissing = list().find((m) => !isDone(m));
      if (firstMissing) {
        wiz.dataset.fillMissing = "1";
        idx = pageOf(firstMissing.id);
        render();
        return;
      }
      if (!currentUser && pages.indexOf("account") > -1) {
        idx = pages.indexOf("account");
        render();
        return;
      }
      finishMeasurements();
      return;
    }
    if (step > 0 && key === "account") {
      if (currentUser) {
        finishMeasurements();
        return;
      }
      // Kept until they're signed in (survives Continue with Google
      // leaving the page), then saved to the profile by loadProfile().
      markMeasToAccount(currentMeasValues());
      requireSignIn(nextBtn, "Sign in or create an account to save your measurements to your profile.", () => {
        if (measWizOpen && pages[idx] === "account") finishMeasurements(true);
      });
      return;
    }
    if (step < 0 && key === "saved" && pages[idx - 1] === "account" && currentUser) step = -2;
    if (step > 0 && wiz.dataset.returnToReview === "1" && list().some((m) => m.id === key)) {
      wiz.dataset.returnToReview = "";
      idx = pages.indexOf("review");
      saveDraft();
      render();
      return;
    }
    // Back from the first measurement skips "Got your numbers?" when the
    // numbers were typed into the tailor list.
    if (step < 0 && pages[idx - 1] === "pro-ready" && tailorTyped()) step = -2;
    idx = Math.max(0, Math.min(pages.length - 1, idx + step));
    saveDraft();
    render();
  }

  function open(atId) {
    if (measWizOpen) return;
    measWizOpen = true;
    wiz.dataset.returnToReview = "";
    wiz.dataset.fillMissing = "";
    const ms = list();
    const anyDone = ms.some(isDone);
    if (measuredBy && !wiz.dataset.route) {
      wiz.dataset.route = "pro";
      wiz.dataset.branch = "dontknow";
    }
    if (anyDone && !wiz.dataset.route) {
      let self = false;
      try { self = measureMode !== "body" && sessionStorage.getItem(MEAS_SELF_KEY) === "1"; } catch (e) { /* storage unavailable */ }
      wiz.dataset.route = self ? "self" : measureMode === "body" ? "body" : "finished";
      wiz.dataset.branch = self ? "dontknow" : "know";
    }
    buildPages();
    const firstMissing = ms.find((m) => !isDone(m));
    idx = atId ? pageOf(atId) : !anyDone && measuredBy && firstMissing ? pageOf(firstMissing.id) : !anyDone ? 0 : firstMissing ? pageOf(firstMissing.id) : pages.indexOf("review");
    if (idx < 0) idx = 0;
    wiz.hidden = false;
    document.documentElement.classList.add("meas-wiz-lock");
    requestAnimationFrame(() => wiz.classList.add("open"));
    render();
  }
  function close() {
    returnBorrowed();
    restorePanels();
    stopMeasVideos(wiz);
    tailorChooseSync = null;
    dropPhoto();
    measWizOpen = false;
    wiz.classList.remove("open");
    document.documentElement.classList.remove("meas-wiz-lock");
    setTimeout(() => { if (!measWizOpen) wiz.hidden = true; }, 250);
    saveDraft();
    refreshMeasHub();
    if (measureFirst) {
      measureFirst = false;
      try { sessionStorage.removeItem(MEASURE_FIRST_OPEN_KEY); } catch (e) { /* storage unavailable */ }
      buildPages(); // drops the "saved" page for the next, normal opening
      updateMeasureFirstBtn();
    }
  }

  backBtn.addEventListener("click", () => go(-1));
  nextBtn.addEventListener("click", () => go(1));
  wiz.querySelector(".meas-wiz-close").addEventListener("click", close);
  wiz.addEventListener("keydown", (e) => {
    if (e.key === "Escape") close();
    if (e.key === "Enter" && e.target.tagName === "INPUT") {
      e.preventDefault();
      // In the full list Enter goes to the next box.
      const boxes = listFields.length ? Array.from(page.querySelectorAll("input:not([type=hidden])")).filter((i) => i.offsetParent) : [];
      const next = boxes[boxes.indexOf(e.target) + 1];
      if (next) next.focus();
      else go(1);
    }
  });
  startBtn.addEventListener("click", () => open());
  // "Get measured first" (home page button and step 3 link).
  openMeasureFirst = function (toStart) {
    if (measWizOpen) return;
    measureFirst = true;
    if (!hasStartedDesigning) measureFirstPending = true;
    // Remembered for this tab so a refresh brings the admin back here
    // (Daniel, 2026-12-20). See reopenMeasureFirstForAdmin().
    try { sessionStorage.setItem(MEASURE_FIRST_OPEN_KEY, "1"); } catch (e) { /* storage unavailable */ }
    open();
    if (toStart) {
      idx = 0;
      render();
    }
  };
  // With a tailor chosen, the start card goes straight to entering their
  // numbers; this link goes back to the "How would you like to be measured?" page.
  const otherWayBtn = el("button", "meas-hub-other", "Choose a different way to measure");
  otherWayBtn.type = "button";
  otherWayBtn.hidden = true;
  startBtn.after(otherWayBtn);
  otherWayBtn.addEventListener("click", () => {
    open();
    idx = 0;
    render();
  });

  // Signed in with saved measurements already filled in: start over from
  // the "How would you like to be measured?" page with empty fields.
  const againBtn = el("button", "meas-hub-other", "Measure again");
  againBtn.type = "button";
  againBtn.hidden = true;
  otherWayBtn.after(againBtn);
  againBtn.addEventListener("click", () => {
    savedFillDeclined = true;
    measureStash = {};
    measureTypeOk = null;
    activeMeasurements().forEach((m) => {
      const f = document.getElementById("m_" + m.id);
      if (f) f.value = "";
    });
    delete wiz.dataset.route;
    delete wiz.dataset.branch;
    saveDraft();
    refreshMeasHub();
    open();
    idx = 0;
    render();
  });

  refreshMeasHub = function () {
    const ms = list();
    const done = ms.filter(isDone).length;
    const all = done === ms.length;
    const fromSaved = all && designerShowsSavedMeasurements();
    if (savedMeasurementsBanner) savedMeasurementsBanner.hidden = !savedProfileMeasurements() || fromSaved;
    againBtn.hidden = !fromSaved;
    if (statusEl) {
      statusEl.innerHTML = "";
      if (fromSaved) {
        statusEl.append(el("b", "", "Using your saved measurements"), el("span", "", "From your account. Tap any one to change it, or measure again."));
      } else if (!done && measuredBy && /^(Home visit|House call)/.test(measuredBy)) {
        statusEl.append(el("b", "", "House call requested"), el("span", "", "We'll message you on WhatsApp to set a time and add your measurements for you. You can add the suit to your cart now."));
      } else if (!done && measuredBy) {
        statusEl.append(el("b", "", "Got your tailor's numbers?"), el("span", "", "Measured by " + measuredBy + ". Tap below and type in each number they wrote, one at a time."));
      } else if (!done) {
        statusEl.append(el("b", "", "Let's get your measurements"), el("span", "", "Pick what's easiest for you: a pro, your usual size or your own numbers."));
      } else {
        statusEl.append(el("b", "", all ? "All " + ms.length + " measurements done" : done + " of " + ms.length + " done"),
          el("span", "", all ? "Tap any one to change it." : "Pick up where you left off."));
      }
    }
    if (barFill) barFill.style.width = (done / Math.max(ms.length, 1)) * 100 + "%";
    // Nothing typed yet = nothing to clear (2026-12-16 simplify pass).
    const clearLink = document.getElementById("resetMeasurementsBtn");
    if (clearLink) clearLink.hidden = !done;
    startBtn.innerHTML = !done && measuredBy ? "Enter my measurements &rarr;" : !done ? "Get started &rarr;" : all ? "Review measurements" : "Continue measuring &rarr;";
    startBtn.classList.toggle("meas-hub-quiet", all);
    if (otherWayBtn) otherWayBtn.hidden = !(measuredBy && !all);
    document.getElementById("measHubCard").classList.toggle("done", all);
    // One main button on this page (Daniel, 2026-12-29: "too many things
    // going on"): Get started, then Continue once every number is in. What
    // only matters with numbers in stays away until then (no-pills.css).
    if (measurementsSection) measurementsSection.classList.toggle("meas-none-yet", !done);
    startBtn.classList.toggle("is-main", !all);
    const nextStep = document.getElementById("continueToPersonalInfoBtn");
    if (nextStep) nextStep.classList.toggle("is-main", all);
    if (summary) {
      summary.innerHTML = "";
      summary.hidden = !done;
      if (done) summary.appendChild(summaryList(false));
    }
  };

  // Continue / add another suit with something missing: open the flow at
  // the first missing measurement instead of a list in an alert.
  ["continueToPersonalInfoBtn", "addAnotherSuitBtn"].forEach((id) => {
    const b = document.getElementById(id);
    if (!b) return;
    b.addEventListener(
      "click",
      (e) => {
        if (collectMeasurements().missing.length) {
          e.stopImmediatePropagation();
          e.preventDefault();
          open();
        }
      },
      true
    );
  });
  refreshMeasHub();
})();

document.getElementById("continueBtn").addEventListener("click", () => {
  if (!jacketDesigner.isComplete()) {
    alert("Select an option for: " + jacketDesigner.missingLabels().join(", "));
    return;
  }
  // A 3-piece suit designs its vest next, then the pants.
  if (hasVestStep()) {
    if (furthestStepIndex < ALL_STEPS.indexOf(vestSection)) vestDesigner.resetToFirstTab();
    goToStep(jacketSection, vestSection);
    return;
  }
  // "Jacket Only" and the Classic Suit preset have no Pants step -- skip
  // straight to Measurements.
  if (!hasPantsStep()) {
    finishDesign(jacketSection);
    return;
  }
  // First time into Pants starts at its first question; coming back to
  // Pants after already being there resumes on the question they left.
  if (furthestStepIndex < ALL_STEPS.indexOf(pantsSection)) pantsDesigner.resetToFirstTab();
  goToStep(jacketSection, pantsSection);
});

document.getElementById("backToJacketBtn").addEventListener("click", () => {
  // Pants on their own have no jacket to go back to.
  if (!hasJacketStep()) {
    goToStep(pantsSection, suitTypeSection);
    return;
  }
  // A 3-piece suit's pants come after its vest.
  if (hasVestStep()) {
    goToStep(pantsSection, vestSection);
    return;
  }
  // Unlike Continue (which always starts the next designer fresh at its
  // first tab), Back returns to whichever category tab was last open --
  // so reviewing an earlier step doesn't lose your place in it.
  goToStep(pantsSection, jacketSection);
});

document.getElementById("continuePantsBtn").addEventListener("click", () => {
  if (!pantsDesigner.isComplete()) {
    alert("Select an option for: " + pantsDesigner.missingLabels().join(", "));
    return;
  }
  finishDesign(pantsSection);
});

document.getElementById("backFromVestBtn").addEventListener("click", () => {
  // A vest on its own has nothing before it but the suit types.
  if (isVestOnlyType(currentSuitType)) {
    goToStep(vestSection, suitTypeSection);
    return;
  }
  goToStep(vestSection, jacketSection);
});

document.getElementById("continueVestBtn").addEventListener("click", () => {
  if (!vestDesigner.isComplete()) {
    alert("Select an option for: " + vestDesigner.missingLabels().join(", "));
    return;
  }
  // A 3-piece suit goes on to its pants.
  if (hasPantsStep()) {
    if (furthestStepIndex < ALL_STEPS.indexOf(pantsSection)) pantsDesigner.resetToFirstTab();
    goToStep(vestSection, pantsSection);
    return;
  }
  finishDesign(vestSection);
});

// The Preview page (see index.html) sits between designing and
// measurements, but only once the suit-picture service is set up.
let previewStepOn = false;
// Pants or a vest on their own skip it: the suit picture is drawn around a jacket.
function previewStepActive() {
  // Vest Only has a picture too (Daniel 2026-11-18).
  return previewStepOn && (hasJacketStep() || isVestOnlyType(currentSuitType));
}
function stepAfterDesign() {
  return previewStepActive() ? previewSection : measurementsSection;
}

// Fabric chips catch the light: the chip under the pointer tilts a little
// toward it and a soft shine follows it, like turning cloth under a lamp.
// On touch only the shine shows, where the finger presses. Styles in
// glass.css (--tilt-x/--tilt-y/--shine-*).
(function () {
  const finePointer = window.matchMedia && matchMedia("(hover: hover) and (pointer: fine)").matches;
  const still = window.matchMedia && matchMedia("(prefers-reduced-motion: reduce)").matches;
  let current = null;
  const clear = (t) => {
    if (!t) return;
    ["--tilt-x", "--tilt-y", "--shine"].forEach((v) => t.style.removeProperty(v));
    t.classList.remove("chip-lit");
  };
  const light = (e) => {
    const t = e.target.closest ? e.target.closest(".fabric-tile") : null;
    if (t !== current) {
      clear(current);
      current = t;
    }
    if (!t) return;
    const r = t.getBoundingClientRect();
    const px = (e.clientX - r.left) / r.width;
    const py = (e.clientY - r.top) / r.height;
    t.style.setProperty("--shine-x", Math.round(px * 100) + "%");
    t.style.setProperty("--shine-y", Math.round(py * 100) + "%");
    t.style.setProperty("--shine", "1");
    if (finePointer && !still) {
      if (!t.classList.contains("chip-lit")) t.classList.add("chip-lit");
      t.style.setProperty("--tilt-x", ((0.5 - py) * 12).toFixed(1) + "deg");
      t.style.setProperty("--tilt-y", ((px - 0.5) * 14).toFixed(1) + "deg");
    }
  };
  document.addEventListener("pointermove", (e) => {
    if (e.pointerType === "mouse" || current) light(e);
  }, { passive: true });
  // A tap also sends a ripple across the chip from the finger, like
  // touching cloth (glass.css .chip-ripple; Scott's Suits only).
  const ripple = (e) => {
    const t = e.target.closest ? e.target.closest(".fabric-tile") : null;
    if (!t || still || document.documentElement.getAttribute("data-brand") !== "scott") return;
    const r = t.getBoundingClientRect();
    const dot = document.createElement("span");
    dot.className = "chip-ripple";
    dot.style.left = e.clientX - r.left + "px";
    dot.style.top = e.clientY - r.top + "px";
    t.appendChild(dot);
    t.classList.remove("chip-pressed");
    void t.offsetWidth;
    t.classList.add("chip-pressed");
    setTimeout(() => dot.remove(), 900);
  };
  document.addEventListener("pointerdown", (e) => {
    light(e);
    ripple(e);
  }, { passive: true });
  const end = (e) => {
    if (e.pointerType === "mouse") return;
    clear(current);
    current = null;
  };
  document.addEventListener("pointerup", end, { passive: true });
  document.addEventListener("pointercancel", end, { passive: true });
  document.addEventListener("pointerleave", () => {
    clear(current);
    current = null;
  });
})();

// Leaving the designer for the step after it, with a short "here's your
// suit" moment on top (see showSuitReveal).
function finishDesign(fromSection) {
  goToStep(fromSection, stepAfterDesign());
  showSuitReveal();
}

// "Your Smoky Onyx Double Breasted Suit": a glass card that rises over the
// page when a design is finished, with the fabric photo, the jacket
// drawing, the suit's name (fabric + single/double breasted) and a few of
// its details. Shown once per design: finishing again without changes
// doesn't show it again.
let lastRevealedSpec = "";
function showSuitReveal() {
  const spec = currentDesignSpec();
  if (!spec || spec === lastRevealedSpec || document.querySelector(".suit-reveal")) return;
  const jacket = hasJacketStep();
  const sel = jacket ? jacketDesigner.getSelections() : pantsDesigner.getSelections();
  const cat = jacket ? JACKET_CATALOG : PANTS_CATALOG;
  const fabric = (cat.fabric.options || []).find((o) => o.name === sel.fabric);
  if (!fabric) return;
  lastRevealedSpec = spec;

  const fabricName = fabric.displayName || fabric.name;
  let kind = "Pants";
  let sketch = "./assets/suit-type-pants-only.png?v=20261101fast";
  let details = [pantsDesigner.displayValue("frontPleat"), pantsDesigner.displayValue("frontPocket"), pantsDesigner.displayValue("bottomStyle")];
  if (jacket) {
    const front = JACKET_CATALOG.frontbutton.options.find((o) => o.name === sel.frontbutton) || {};
    kind = (front.section ? front.section + " " : "") + (isJacketOnlyType(currentSuitType) ? "Jacket" : currentSuitType === "threePiece" ? "Three-Piece Suit" : "Suit");
    sketch = front.img || "./assets/suit-type-jacket-only.png?v=20261101fast";
    const buttons = String(front.displayName || "").split(", ").slice(1).join(", ");
    const lining = jacketDesigner.displayValue("lining");
    details = [jacketDesigner.displayValue("collar"), buttons, lining ? "Lining: " + lining : ""];
  }

  const el = (tag, cls, text) => {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text) n.textContent = text;
    return n;
  };
  const wrap = el("div", "suit-reveal");
  wrap.setAttribute("role", "dialog");
  wrap.setAttribute("aria-modal", "true");
  wrap.setAttribute("aria-labelledby", "suitRevealTitle");
  const card = el("div", "suit-reveal-card");
  const close = el("button", "suit-reveal-close", "×");
  close.type = "button";
  close.setAttribute("aria-label", "Close");

  const art = el("div", "suit-reveal-art");
  const swatch = el("div", "suit-reveal-swatch");
  swatch.style.backgroundColor = fabric.hex || "";
  if (fabric.img) swatch.style.backgroundImage = 'url("' + fabric.img + '")';
  swatch.appendChild(el("span", "suit-reveal-shine"));
  const drawing = el("div", "suit-reveal-sketch");
  const img = el("img");
  img.src = sketch;
  img.alt = "";
  drawing.appendChild(img);
  art.append(swatch, drawing);

  const title = el("h2", "suit-reveal-title");
  title.id = "suitRevealTitle";
  title.append(el("span", "", "Your " + fabricName), el("span", "", kind));
  const list = el("ul", "suit-reveal-details");
  details.filter(Boolean).forEach((d) => list.appendChild(el("li", "", d)));
  const go = el("button", "btn-primary suit-reveal-go", (previewStepActive() ? (isVestOnlyType(currentSuitType) ? "Preview your vest" : "Preview your suit") : "Add your measurements") + " →");
  go.type = "button";

  card.append(close, art, el("div", "suit-reveal-eyebrow", "Designed by you"), title, list, go);
  wrap.appendChild(card);
  document.body.appendChild(wrap);
  requestAnimationFrame(() => wrap.classList.add("open"));
  go.focus({ preventScroll: true });

  const dismiss = () => {
    document.removeEventListener("keydown", onKey);
    wrap.classList.remove("open");
    wrap.classList.add("closing");
    setTimeout(() => wrap.remove(), 320);
  };
  const onKey = (e) => {
    if (e.key === "Escape") dismiss();
  };
  document.addEventListener("keydown", onKey);
  go.addEventListener("click", dismiss);
  close.addEventListener("click", dismiss);
  wrap.addEventListener("click", (e) => {
    if (e.target === wrap) dismiss();
  });
}

document.getElementById("backFromPreviewBtn").addEventListener("click", () => {
  goToStep(previewSection, isVestOnlyType(currentSuitType) ? vestSection : !hasPantsStep() ? jacketSection : pantsSection);
});
document.getElementById("continueFromPreviewBtn").addEventListener("click", () => {
  goToStep(previewSection, measurementsSection);
});
// "Add to cart" on the Preview page: the suit goes in the cart now and the
// customer STAYS on the Preview (Daniel, 2026-11-10: "don't leave the
// preview page"). The button turns into "Added to cart" with a View cart
// link; checkout lists the suits still needing measurements
// (renderCheckoutMeasureNotice). Tapping again just updates the same cart
// item (pendingCommitIndex), never a copy.
function addToCartMeasureLater() {
  if (!commitCurrentSuitToCart({ measureLater: true })) return;
  syncPreviewCartButton(true);
  const badge = document.getElementById("cartBadge");
  if (badge) {
    badge.classList.remove("cart-badge-pop");
    void badge.offsetWidth;
    badge.classList.add("cart-badge-pop");
  }
}
// Shows "Added to cart" while the suit on the Preview is in the cart
// unchanged; back to "Add to cart" once the design is changed after adding.
function syncPreviewCartButton(justAdded) {
  const btn = document.getElementById("addToCartFromPreviewBtn");
  const note = document.getElementById("previewCartNote");
  const done = document.getElementById("previewCartDone");
  if (!btn) return;
  const inCart = !!justAdded || (pendingCommitIndex !== null && !!cartItems[pendingCommitIndex] && !designerHasUnsavedWork());
  btn.classList.toggle("is-added", inCart);
  const whose = adminClientDesign ? clientFirstName() + "\u2019s cart" : "cart";
  btn.innerHTML = inCart ? '<span aria-hidden="true">\u2713</span> Added to ' + whose : "Add to " + whose;
  if (note) note.hidden = inCart;
  if (done) done.hidden = !inCart;
  // Not when the suit already took the account's saved measurements.
  const measLine = document.getElementById("previewCartMeasLine");
  const item = pendingCommitIndex !== null ? cartItems[pendingCommitIndex] : null;
  if (measLine) measLine.hidden = !!(item && !itemNeedsMeasurements(item));
  try { syncWishlistButton(); } catch (e) { /* before the wishlist code has loaded */ }
}
// One main (filled) button at a time on the Preview page (Daniel, 2026-12-28):
// Generate My Suit until the picture is on its way, then Add to cart, and
// Measurements once the suit is in the cart. Styled in no-pills.css.
function syncPreviewMainButton() {
  const add = document.getElementById("addToCartFromPreviewBtn");
  const next = document.getElementById("continueFromPreviewBtn");
  const gen = document.querySelector("#designPreview:not([hidden]) .suit-preview-btn:not([hidden])");
  const main = gen || (add && !add.classList.contains("is-added") ? add : next);
  document.querySelectorAll("#previewSection .is-main").forEach((b) => { if (b !== main) b.classList.remove("is-main"); });
  if (main && !main.classList.contains("is-main")) main.classList.add("is-main");
}
(function () {
  const sec = document.getElementById("previewSection");
  if (!sec) return;
  new MutationObserver(syncPreviewMainButton).observe(sec, { subtree: true, childList: true, attributes: true, attributeFilter: ["hidden", "class"] });
  syncPreviewMainButton();
})();
const addToCartFromPreviewBtn = document.getElementById("addToCartFromPreviewBtn");
if (addToCartFromPreviewBtn) addToCartFromPreviewBtn.addEventListener("click", addToCartMeasureLater);
const previewViewCartBtn = document.getElementById("previewViewCartBtn");
if (previewViewCartBtn) {
  previewViewCartBtn.addEventListener("click", (e) => {
    e.stopPropagation();
    const dropdown = document.getElementById("cartDropdown");
    const iconBtn = document.getElementById("cartIconBtn");
    // The cart sits in the sticky nav, so it opens without scrolling away.
    if (dropdown && dropdown.hidden && iconBtn) iconBtn.click();
  });
}
document.getElementById("backToDesignerBtn").addEventListener("click", () => {
  if (orderMeasureTarget) return cancelOrderMeasurements();
  // Same as backToJacketBtn above -- Back resumes on the last tab you had
  // open, it doesn't reset to Fabric. "Jacket Only" skipped Pants on the way
  // in, so Back skips it too, straight to the jacket designer.
  if (previewStepActive()) {
    goToStep(measurementsSection, previewSection);
    return;
  }
  if (!hasPantsStep()) {
    goToStep(measurementsSection, jacketSection);
    return;
  }
  goToStep(measurementsSection, pantsSection);
});

// ---------------------------------------------------------------------------
// Measure later (Daniel, 2026-11-09): "Add to cart" on the Preview page puts
// the suit in the cart before any measurements. Its measurements are
// { measure_type: "pending" } until the customer adds them: from the cart
// ("Add measurements") before paying, or from My Account > Past Orders after
// ordering (order-measurements edge function). The order row keeps
// measure_type "pending" and kute-factory refuses it until they're in.
// ---------------------------------------------------------------------------
const MEASUREMENTS_PENDING = "pending";
// Written into the order text in place of the measurements.
const PENDING_MEASUREMENTS_LINE = "NOT GIVEN YET -- the customer will add them from My Account. Do not send to the factory until they do.";
function itemNeedsMeasurements(item) {
  return !!(item && item.measurements && item.measurements.measure_type === MEASUREMENTS_PENDING);
}
function pendingMeasureIndexes() {
  return cartItems.map((it, i) => (itemNeedsMeasurements(it) ? i : -1)).filter((i) => i !== -1);
}

// Checkout: which suits in the cart still need measurements, each with an
// "Add measurements" button. Paying without them needs an account, so the
// customer can add them from My Account after ordering (and so the account
// rule for saving measurements still holds).
function renderCheckoutMeasureNotice() {
  const box = document.getElementById("checkoutMeasureNotice");
  if (!box) return;
  const idx = pendingMeasureIndexes();
  box.innerHTML = "";
  box.hidden = !idx.length || !!adminEditState;
  if (box.hidden) return;
  const make = (tag, cls, text) => {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text) n.textContent = text;
    return n;
  };
  const one = cartItems.length === 1;
  box.appendChild(make("h3", "", one ? "Your measurements" : idx.length === 1 ? "1 suit needs measurements" : idx.length + " suits need measurements"));
  box.appendChild(make("p", "", "Add " + (idx.length > 1 ? "them" : "your measurements") + " before you pay."));
  const list = make("div", "checkout-measure-list");
  idx.forEach((i) => {
    const row = make("div", "checkout-measure-row");
    row.appendChild(make("span", "", one ? cartItemTitle(cartItems[i]) : "Suit " + (i + 1) + " \u00b7 " + cartItemTitle(cartItems[i])));
    const btn = make("button", "checkout-measure-btn", "Add measurements");
    btn.type = "button";
    btn.addEventListener("click", () => measureCartItem(i));
    row.appendChild(btn);
    list.appendChild(row);
  });
  box.appendChild(list);
  // Added straight from Preview, so offer the "keep shopping" step that
  // the Measurements page's "Add to cart & design another suit" gives.
  const another = make("button", "checkout-measure-signin checkout-design-another", "+ Design another suit");
  another.type = "button";
  another.addEventListener("click", () => {
    resetDesignerForNewSuit();
    designPreview = null;
    saveDraft();
    goToStep(personalInfoSection, suitTypeSection);
  });
  box.appendChild(another);
}

// Reads + validates the measurement fields without navigating anywhere;
// shared by the "Continue" button here and the final submit on the next page.
// Out-of-range values count as missing too (outOfRange says which), so no
// step or order goes ahead with a size the factory can't make.
function collectMeasurements() {
  const values = {};
  const missing = [];
  const outOfRange = [];
  activeMeasurements().forEach((m) => {
    const raw = document.getElementById("m_" + m.id).value;
    const val = parseFloat(raw);
    if (raw === "" || isNaN(val) || val <= 0) {
      missing.push(measurePartLabel(m));
    } else if (!measureHardOk(m, val, measureFieldGetter("m_"))) {
      missing.push(measurePartLabel(m));
      outOfRange.push(measurePartLabel(m) + ": " + measureIssue(m, val, measureFieldGetter("m_")).text.replace(/^Must be/, "must be"));
    } else {
      values[m.id] = val;
    }
  });
  Object.assign(values, measureExtras());
  return { values, missing, outOfRange };
}

document.getElementById("continueToPersonalInfoBtn").addEventListener("click", () => {
  if (orderMeasureTarget) return saveOrderMeasurements();
  if (!commitCurrentSuitToCart()) return;
  goToStep(measurementsSection, personalInfoSection);
});

const addAnotherSuitBtn = document.getElementById("addAnotherSuitBtn");
if (addAnotherSuitBtn) {
  addAnotherSuitBtn.addEventListener("click", () => {
    if (!commitCurrentSuitToCart()) return;
    jacketDesigner.resetSelections();
    pantsDesigner.resetSelections();
    vestDesigner.resetSelections();
    // The next suit is a new one, not the wishlist suit being edited.
    wishlistEditingId = null;
    wishlistEditingPreview = null;
    // Measurements are cleared, not carried over -- suits added to the same
    // order are just as often for someone else (a gift, a groomsman) as for
    // the same person, so blank fields are the safer default. Anyone who IS
    // ordering another suit for themselves can fill them back in instantly
    // with the "Use the same measurements as Suit N" banner above the grid
    // (see samePreviousMeasurementsBanner / updateSamePreviousMeasurementsBanner)
    // instead of retyping everything.
    measureStash = {};
    measureTypeOk = null;
    savedFillDeclined = false;
    clearBodyScan();
    MEASUREMENTS.forEach((m) => {
      const el = document.getElementById("m_" + m.id);
      if (el) el.value = "";
    });
    // Routed through suitTypeSection (rather than straight back to the
    // jacket designer) so the next item in the same order can be a
    // different suit type -- e.g. a full suit plus a spare jacket.
    pendingCommitIndex = null;
    editingCartIndex = null;
    goToStep(measurementsSection, suitTypeSection);
  });
}

document.getElementById("backToMeasurementsBtn").addEventListener("click", () => {
  goToStep(personalInfoSection, measurementsSection);
});

// Formats the shipping details as a short block that goes above the order
// summary in the email (kept separate from the summary text itself).
function buildShippingBlock(customerName, addr) {
  const lines = [];
  lines.push("SHIP TO");
  lines.push(customerName);
  lines.push(addr.address1);
  if (addr.address2) lines.push(addr.address2);
  let cityStateZip = [addr.city, addr.state].filter(Boolean).join(", ");
  if (addr.zip) cityStateZip += (cityStateZip ? " " : "") + addr.zip;
  if (cityStateZip) lines.push(cityStateZip);
  if (addr.country) lines.push(addr.country);
  return lines.join("\n");
}

// Phone/email, kept separate from buildShippingBlock/buildOrderSummaryText on
// purpose -- see the comment where this is called in the submit handler.
// Only used to build the order notification email, never the order summary
// text shown on the confirmation page or saved as client_form_text.
function buildContactBlock(phone, email) {
  const lines = [];
  lines.push("CONTACT");
  if (phone) lines.push("Phone: " + phone);
  if (email) lines.push("Email: " + email);
  return lines.join("\n");
}

// Address suggestions on the street address field (Geoapify), so customers
// can pick their address instead of typing it all out -- selecting one also
// fills in city/state/ZIP/country automatically. Plain fetch() + a dropdown
// we draw ourselves, since Geoapify is a simple REST API with no script/SDK
// to load. Only runs if a Geoapify API key has been configured in config.js
// -- otherwise the field just stays a normal text input.
function initAddressAutocomplete() {
  const input = document.getElementById("shippingAddress1");
  const list = document.getElementById("addressSuggestions");
  if (!input || !list) return;
  if (typeof GEOAPIFY_API_KEY === "undefined" || !GEOAPIFY_API_KEY) return;

  let debounceTimer = null;
  let activeController = null;
  let suggestions = [];
  let highlightedIndex = -1;

  function closeList() {
    list.innerHTML = "";
    list.classList.remove("open");
    suggestions = [];
    highlightedIndex = -1;
  }

  function applySuggestion(r) {
    const line1 =
      r.address_line1 || [r.housenumber, r.street].filter(Boolean).join(" ") || input.value;
    input.value = line1;
    const cityEl = document.getElementById("shippingCity");
    const stateEl = document.getElementById("shippingState");
    const zipEl = document.getElementById("shippingZip");
    const countryEl = document.getElementById("shippingCountry");
    if (cityEl && r.city) cityEl.value = r.city;
    if (stateEl && r.state) stateEl.value = r.state;
    if (zipEl && r.postcode) zipEl.value = r.postcode;
    if (countryEl && r.country) countryEl.value = r.country;
    saveDraft();
  }

  function renderList(results) {
    suggestions = results || [];
    highlightedIndex = -1;
    list.innerHTML = "";
    if (!suggestions.length) {
      list.classList.remove("open");
      return;
    }
    suggestions.forEach((r) => {
      const item = document.createElement("div");
      item.className = "address-suggestion";
      item.textContent = r.formatted || r.address_line1 || "";
      // mousedown (not click) so this fires before the input's blur closes the list
      item.addEventListener("mousedown", (e) => {
        e.preventDefault();
        applySuggestion(r);
        closeList();
      });
      list.appendChild(item);
    });
    list.classList.add("open");
  }

  function setHighlighted(index) {
    const items = list.querySelectorAll(".address-suggestion");
    items.forEach((el) => el.classList.remove("highlighted"));
    if (index >= 0 && index < items.length) {
      items[index].classList.add("highlighted");
      items[index].scrollIntoView({ block: "nearest" });
    }
    highlightedIndex = index;
  }

  input.addEventListener("input", () => {
    const text = input.value.trim();
    clearTimeout(debounceTimer);
    if (text.length < 3) {
      closeList();
      return;
    }
    debounceTimer = setTimeout(() => {
      if (activeController) activeController.abort();
      activeController = new AbortController();
      const url =
        "https://api.geoapify.com/v1/geocode/autocomplete?text=" +
        encodeURIComponent(text) +
        "&format=json&limit=5&apiKey=" +
        encodeURIComponent(GEOAPIFY_API_KEY);
      fetch(url, { signal: activeController.signal })
        .then((res) => res.json())
        .then((data) => renderList(data && data.results))
        .catch(() => {
          // Network hiccup, request aborted, or bad key -- the field just
          // keeps working as a normal text input either way.
        });
    }, 300);
  });

  input.addEventListener("keydown", (e) => {
    if (!suggestions.length) return;
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setHighlighted(Math.min(highlightedIndex + 1, suggestions.length - 1));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setHighlighted(Math.max(highlightedIndex - 1, 0));
    } else if (e.key === "Enter" && highlightedIndex >= 0) {
      e.preventDefault();
      applySuggestion(suggestions[highlightedIndex]);
      closeList();
    } else if (e.key === "Escape") {
      closeList();
    }
  });

  input.addEventListener("blur", () => {
    // Small delay so a suggestion's mousedown still registers first.
    setTimeout(closeList, 150);
  });
}
initAddressAutocomplete();

// ---------------------------------------------------------------------------
// Partner tailors (supabase/sql/22_partner_tailors.sql). Customers type their
// address (with suggestions) or ZIP on the Measurements step and see the
// closest tailors that measure for us; the admin keeps the list in My
// Account > Partner Tailors. Places are turned into lat/lng with Geoapify (same key as the address autocomplete):
// the customer's address when they search, a tailor's address when it's saved.
const TAILOR_MAX_MILES = 15;
const TAILOR_MAX_RESULTS = 5;

async function geocodeUs(params) {
  if (typeof GEOAPIFY_API_KEY === "undefined" || !GEOAPIFY_API_KEY) return null;
  const qs = new URLSearchParams(Object.assign({ filter: "countrycode:us", format: "json", limit: "1", apiKey: GEOAPIFY_API_KEY }, params));
  try {
    const res = await fetch("https://api.geoapify.com/v1/geocode/search?" + qs.toString());
    const data = await res.json();
    const r = data && data.results && data.results[0];
    return r && typeof r.lat === "number" && typeof r.lon === "number" ? { lat: r.lat, lng: r.lon } : null;
  } catch (e) {
    return null;
  }
}

function normalizeZip(text) {
  const m = String(text || "").match(/\d{5}/);
  return m ? m[0] : "";
}

function milesBetween(a, b) {
  const toRad = (d) => (d * Math.PI) / 180;
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 3958.8 * 2 * Math.asin(Math.sqrt(h));
}

function tailorAddressLine(t) {
  const cityState = [t.city, [t.state, t.zip].filter(Boolean).join(" ")].filter(Boolean).join(", ");
  return [t.address, cityState].filter(Boolean).join(", ");
}

// Only http(s) links, so a typo can't turn into a javascript: link.
function tailorWebsiteUrl(site) {
  const s = String(site || "").trim();
  if (!s) return "";
  const url = /^https?:\/\//i.test(s) ? s : "https://" + s;
  try {
    const u = new URL(url);
    return u.protocol === "http:" || u.protocol === "https:" ? u.href : "";
  } catch (e) {
    return "";
  }
}

// One tailor card. Everything goes in with textContent, never as HTML.
function buildTailorCard(t, miles) {
  const card = document.createElement("div");
  card.className = "tailor-card";
  const head = document.createElement("div");
  head.className = "tailor-card-head";
  const name = document.createElement("b");
  name.textContent = t.name;
  head.appendChild(name);
  if (miles != null) {
    const dist = document.createElement("span");
    dist.className = "tailor-card-dist";
    // Tenths of a mile under 10 miles (0.1 at least), whole miles above.
    const shown = miles < 10 ? Math.max(0.1, Math.round(miles * 10) / 10).toFixed(1) : String(Math.round(miles));
    dist.textContent = shown + (shown === "1.0" ? " mile" : " miles");
    head.appendChild(dist);
  }
  card.appendChild(head);
  const addLine = (cls, text, href) => {
    if (!text) return;
    const el = document.createElement(href ? "a" : "span");
    el.className = cls;
    el.textContent = text;
    if (href) {
      el.href = href;
      if (/^https?:/i.test(href)) {
        el.target = "_blank";
        el.rel = "noopener";
      }
    }
    card.appendChild(el);
  };
  const addr = tailorAddressLine(t);
  const mapUrl = addr ? "https://www.google.com/maps/search/?api=1&query=" + encodeURIComponent(t.name + ", " + addr) : "";
  addLine("tailor-card-line", addr, mapUrl);
  addLine("tailor-card-line", t.phone, t.phone ? "tel:" + t.phone.replace(/[^\d+]/g, "") : "");
  addLine("tailor-card-line", t.hours);
  const site = tailorWebsiteUrl(t.website);
  addLine("tailor-card-line", site ? t.website.replace(/^https?:\/\//i, "").replace(/\/$/, "") : "", site);
  addLine("tailor-card-note", t.note);
  addLine("tailor-card-map", "Open in Maps", mapUrl);
  // "Choose" (one or two) for the measuring steps in the flow.
  const choose = document.createElement("button");
  choose.type = "button";
  choose.className = "tailor-card-choose";
  const paint = () => {
    const on = chosenTailors.some((c) => c.id === t.id);
    card.classList.toggle("chosen", on);
    choose.textContent = on ? "\u2713 Chosen" : "Choose";
  };
  choose.addEventListener("click", () => {
    // One tap picks this tailor (and the measuring flow moves on).
    chosenTailors = [t];
    document.querySelectorAll(".tailor-card-choose").forEach((b) => b._paint && b._paint());
    if (typeof tailorChooseSync === "function") tailorChooseSync();
  });
  choose._paint = paint;
  paint();
  card.appendChild(choose);
  return card;
}

// The list a customer takes to the tailor: always finished suit sizes (the
// tailor measures for the suit, never the body list), for the current suit
// type and only what the factory requires, so whatever the tailor writes
// down can be typed straight into the "Finished suit sizes" boxes. Rebuilt
// by renderMeasurementFields() whenever the suit type changes.
function tcEsc(t) {
  return String(t).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}
// Turns A-Z, a-z and 0-9 into Unicode bold sans letters, so the
// instructions stay bold in a text message where formatting is lost.
function tcBoldText(t) {
  return Array.from(String(t))
    .map((c) => {
      const k = c.codePointAt(0);
      if (k >= 65 && k <= 90) return String.fromCodePoint(0x1d5d4 + k - 65);
      if (k >= 97 && k <= 122) return String.fromCodePoint(0x1d5ee + k - 97);
      if (k >= 48 && k <= 57) return String.fromCodePoint(0x1d7ec + k - 48);
      return c;
    })
    .join("");
}
function renderTailorChecklist() {
  const box = document.getElementById("tailorChecklist");
  if (!box) return;
  box.innerHTML =
    '<div class="tc-actions">' +
    '<button type="button" class="btn-primary tc-copy tailor-checklist-copy">Copy list</button>' +
    '<button type="button" class="tc-print">Print</button>' +
    "</div>" +
    '<p class="tc-copied" hidden>Copied. Paste it into a text or a note, or just show this screen.</p>' +
    '<div class="tc-sheet">' +
    '<p class="tc-title">For the tailor</p>' +
    '<p class="tc-note">Please measure for a <b>suit that fits well</b>. <b>Finished suit sizes, not tight body measurements.</b> <b>All in centimeters.</b> The factory adds nothing.</p>' +
    '<ol class="tailor-checklist-list tc-list"></ol>' +
    "</div>";
  const lines = [
    SITE_BRAND.name + " suit measurements",
    "",
    "FOR THE TAILOR: please measure for a suit that fits well. Finished suit sizes, not tight body measurements. ALL IN CENTIMETERS. The factory adds nothing.",
  ];
  const htmlLines = lines.map(tcEsc);
  const list = box.querySelector(".tc-list");
  let lastPart = null;
  let n = 0;
  // Height and weight are the customer's own to type in, not the tailor's.
  MEASUREMENTS.filter((m) => !m.factoryOptional && !m.mode && m.part !== "body" && measurementForType(m, currentSuitType)).forEach((m) => {
    const part = isPantsOnlyType(currentSuitType) && m.part === "jacket" ? "pants" : isVestOnlyType(currentSuitType) && m.part !== "body" ? "vest" : m.part;
    if (part !== lastPart) {
      lines.push("", measurePartHeading(part).toUpperCase());
      htmlLines.push("", "<b>" + tcEsc(measurePartHeading(part).toUpperCase()) + "</b>");
      const h = document.createElement("li");
      h.className = "tailor-checklist-part";
      h.textContent = measurePartHeading(part);
      list.appendChild(h);
      lastPart = part;
    }
    n++;
    const li = document.createElement("li");
    li.className = "tailor-checklist-item";
    const num = document.createElement("span");
    num.className = "tc-num";
    num.textContent = String(n);
    const name = document.createElement("span");
    name.className = "tailor-checklist-name";
    const label = m.id === "back_jacket" ? "Jacket Length" : m.label;
    name.textContent = label;
    const how = m.hint || (typeof MEAS_WIZ_HINTS !== "undefined" && MEAS_WIZ_HINTS[m.id]);
    // Every item gets its instruction, in bold, on its own line in
    // parentheses (Daniel, 2026-11-09). Same text on screen, in print and
    // in the copied list.
    const extra = {
      crotch: "FULL crotch of the suit pants, snug, NOT baggy: front of the waistband, between the legs, to the back",
      body_sleeve: "Shoulder edge to the big knuckle of the middle finger, take away 4 cm",
    }[m.id];
    const tip = String(extra || how || "").trim().replace(/\.$/, "");
    if (tip) {
      const hint = document.createElement("small");
      hint.textContent = "(" + tip + ")";
      name.appendChild(hint);
    }
    name.insertBefore(document.createTextNode(":"), name.firstChild.nextSibling);
    // The tailor types the number right here. It goes straight into the
    // real measurement box, so nothing needs typing again later.
    const field = document.createElement("label");
    field.className = "tc-field";
    const box2 = document.createElement("input");
    box2.type = "text";
    box2.inputMode = "decimal";
    box2.className = "tc-input";
    box2.setAttribute("aria-label", label + " in cm");
    const real = document.getElementById("m_" + m.id);
    if (real && real.value) {
      box2.value = real.value;
      box2.setAttribute("value", real.value);
    }
    box2.addEventListener("input", () => {
      const v = box2.value.replace(",", ".").replace(/[^0-9.]/g, "");
      if (v !== box2.value) box2.value = v;
      box2.setAttribute("value", v);
      const target = document.getElementById("m_" + m.id);
      if (target) {
        target.value = v;
        target.dispatchEvent(new Event("input", { bubbles: true }));
        target.dispatchEvent(new Event("change", { bubbles: true }));
      }
    });
    const cap = document.createElement("span");
    cap.className = "measure-cap";
    cap.textContent = measureCapText(m, m.unit);
    field.append(box2, document.createTextNode("cm"), cap);
    // Same checks as the measuring pages: red for a number that can't be
    // right (it won't be used), amber for an unusual one.
    const warn = document.createElement("p");
    warn.className = "tc-warn";
    warn.hidden = true;
    const checkBox = (strict) => {
      const v = parseFloat(box2.value);
      const issue = isNaN(v) ? null : measureIssue(m, v, measureFieldGetter("m_"));
      if (issue && !strict && warn.hidden) return;
      warn.hidden = !issue;
      if (issue) warn.textContent = issue.text;
      warn.classList.toggle("tc-warn-hard", !!issue && issue.hard);
    };
    const recheckAll = () => {
      checkBox(true);
      list.querySelectorAll(".tc-input").forEach((o) => { if (o !== box2 && o.value && o.tcCheck) o.tcCheck(true); });
    };
    const autoDouble = () => measureAutoDouble(box2, m, measureFieldGetter("m_"), li, recheckAll);
    box2.addEventListener("input", () => checkBox(false));
    box2.addEventListener("change", (e) => { if (e.isTrusted) autoDouble(); checkBox(true); });
    box2.addEventListener("blur", () => {
      autoDouble();
      recheckAll();
    });
    box2.tcCheck = checkBox;
    if (box2.value) checkBox(true);
    li.append(num, name, field, warn);
    list.appendChild(li);
    // Copied as "6. Jacket Length:" then "(instruction)" on the next line:
    // real bold when pasted into Notes/Mail, bold letters in a plain text.
    lines.push(n + ". " + label + ":");
    htmlLines.push(n + ". " + tcEsc(label) + ":");
    if (tip) {
      lines.push("(" + tcBoldText(tip) + ")");
      htmlLines.push("<b>(" + tcEsc(tip) + ")</b>");
    }
  });
  lines.push("", "ALL MEASUREMENTS IN CENTIMETERS.");
  htmlLines.push("", "<b>ALL MEASUREMENTS IN CENTIMETERS.</b>");
  const text = lines.join("\n");
  const html = htmlLines.join("<br>");
  const copyBtn = box.querySelector(".tc-copy");
  const copied = box.querySelector(".tc-copied");
  copyBtn.addEventListener("click", async () => {
    let ok = false;
    try {
      if (typeof ClipboardItem === "function" && navigator.clipboard.write) {
        await navigator.clipboard.write([
          new ClipboardItem({
            "text/plain": new Blob([text], { type: "text/plain" }),
            "text/html": new Blob([html], { type: "text/html" }),
          }),
        ]);
      } else {
        await navigator.clipboard.writeText(text);
      }
      ok = true;
    } catch (e) {
      // Older browsers: copy through a hidden text box instead.
      const ta = document.createElement("textarea");
      ta.value = text;
      ta.setAttribute("readonly", "");
      ta.style.position = "fixed";
      ta.style.opacity = "0";
      document.body.appendChild(ta);
      ta.select();
      try {
        ok = document.execCommand("copy");
      } catch (e2) {
        ok = false;
      }
      ta.remove();
    }
    copyBtn.textContent = ok ? "\u2713 Copied" : "Couldn\u2019t copy";
    copied.hidden = !ok;
    setTimeout(() => (copyBtn.textContent = "Copy list"), 2500);
  });
  const printBtn = box.querySelector(".tc-print");
  if (printBtn) {
    printBtn.addEventListener("click", () => printTailorSheet(box, printBtn));
    if (tcPrintUnsupported()) tcLoadPdfLib().catch(() => {});
  }
}

// Prints only the tailor's list: a clean black-on-white page with the
// numbered items and ___ cm blanks. Everything else on the page is hidden
// by the print rules in style.css while body has .tc-printing.
// iPhone home-screen apps (and some in-app browsers) ignore window.print(),
// so there we make a PDF of the same list and open the share sheet, whose
// first row has Print. The PDF library is loaded when the page is shown.
var TC_JSPDF_URL = "https://cdnjs.cloudflare.com/ajax/libs/jspdf/2.5.1/jspdf.umd.min.js";
var tcPdfLib = null;
function tcPrintUnsupported() {
  const ua = navigator.userAgent || "";
  const ios = /iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1);
  const standalone = navigator.standalone === true || (window.matchMedia && window.matchMedia("(display-mode: standalone)").matches);
  const inApp = /FBAN|FBAV|Instagram|Line\/|WhatsApp|Snapchat|TikTok|GSA\//.test(ua);
  return (ios && standalone) || inApp || typeof window.print !== "function";
}
function tcLoadPdfLib() {
  if (tcPdfLib) return tcPdfLib;
  tcPdfLib = new Promise((resolve, reject) => {
    if (window.jspdf && window.jspdf.jsPDF) return resolve(window.jspdf.jsPDF);
    const sc = document.createElement("script");
    sc.src = TC_JSPDF_URL;
    sc.async = true;
    sc.onload = () => (window.jspdf && window.jspdf.jsPDF ? resolve(window.jspdf.jsPDF) : reject(new Error("no jsPDF")));
    sc.onerror = () => {
      tcPdfLib = null;
      reject(new Error("jsPDF failed to load"));
    };
    document.head.appendChild(sc);
  });
  return tcPdfLib;
}
function tcBuildPdf(JsPDF, box) {
  const doc = new JsPDF({ unit: "pt", format: "letter" });
  const W = doc.internal.pageSize.getWidth();
  const H = doc.internal.pageSize.getHeight();
  const M = 36;
  let y = M + 10;
  const ensure = (h) => {
    if (y + h > H - M) {
      doc.addPage();
      y = M + 10;
    }
  };
  doc.setFont("helvetica", "bold").setFontSize(20).text(SITE_BRAND.name, M, y);
  y += 16;
  doc.setFont("helvetica", "normal").setFontSize(9).setCharSpace(1.5).text("SUIT MEASUREMENTS", M, y);
  doc.setCharSpace(0);
  y += 10;
  doc.setLineWidth(1.5).line(M, y, W - M, y);
  y += 20;
  doc.setFont("helvetica", "bold").setFontSize(9).text("FOR THE TAILOR", M, y);
  y += 14;
  const note = "Please measure for a suit that fits well. Finished suit sizes, not tight body measurements. All in centimeters. The factory adds nothing.";
  doc.setFont("helvetica", "normal").setFontSize(10);
  const noteLines = doc.splitTextToSize(note, W - 2 * M);
  doc.text(noteLines, M, y);
  y += noteLines.length * 13 + 4;
  const blankW = 90;
  box.querySelectorAll(".tc-list > li").forEach((li) => {
    if (li.classList.contains("tailor-checklist-part")) {
      ensure(30);
      y += 4;
      doc.setFont("helvetica", "bold").setFontSize(9).text(li.textContent.trim().toUpperCase(), M, y);
      y += 5;
      doc.setLineWidth(0.8).line(M, y, W - M, y);
      y += 16;
      return;
    }
    const num = (li.querySelector(".tc-num") || {}).textContent || "";
    const nameEl = li.querySelector(".tailor-checklist-name");
    const hintEl = nameEl && nameEl.querySelector("small");
    const hint = hintEl ? hintEl.textContent.trim() : "";
    const label = nameEl ? nameEl.firstChild.textContent.trim() + ":" : "";
    const typed = ((li.querySelector(".tc-input") || {}).value || "").trim();
    doc.setFont("helvetica", "bold").setFontSize(8.5);
    const hintLines = hint ? doc.splitTextToSize(hint, W - 2 * M - 30 - blankW - 30) : [];
    const rowH = 13 + hintLines.length * 11 + 2;
    ensure(rowH);
    doc.setLineWidth(0.8).circle(M + 8, y - 4, 8);
    doc.setFont("helvetica", "bold").setFontSize(8).text(num, M + 8, y - 1, { align: "center" });
    doc.setFontSize(11).text(label, M + 26, y);
    if (hintLines.length) {
      doc.setFont("helvetica", "bold").setFontSize(8.5).setTextColor(40).text(hintLines, M + 26, y + 13);
      doc.setTextColor(0);
    }
    const lineY = y + rowH - 6;
    if (typed) doc.setFont("helvetica", "bold").setFontSize(12).text(typed, W - M - 22, lineY, { align: "right" });
    doc.setFont("helvetica", "normal").setFontSize(10).text("cm", W - M - 15, lineY);
    y += rowH;
    doc.setDrawColor(190).setLineWidth(0.5).line(M, y, W - M, y);
    doc.setDrawColor(0);
    y += 13;
  });
  return doc.output("blob");
}
function tcSharePdf(box, btn) {
  const fail = () => {
    btn.textContent = "Couldn’t print";
    setTimeout(() => (btn.textContent = "Print"), 2500);
  };
  const go = (JsPDF) => {
    let blob;
    try {
      blob = tcBuildPdf(JsPDF, box);
    } catch (e) {
      return fail();
    }
    const name = SITE_BRAND.name.replace(/[^A-Za-z0-9]+/g, "-") + "-measurements.pdf";
    const file = typeof File === "function" ? new File([blob], name, { type: "application/pdf" }) : null;
    if (file && navigator.canShare && navigator.canShare({ files: [file] })) {
      navigator.share({ files: [file], title: SITE_BRAND.name + " suit measurements" }).catch((e) => {
        if (e && e.name !== "AbortError") window.open(URL.createObjectURL(blob), "_blank");
      });
      return;
    }
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = name;
    a.target = "_blank";
    document.body.appendChild(a);
    a.click();
    a.remove();
  };
  // Built on the tap itself when the library is ready, so the share sheet
  // is allowed to open.
  if (window.jspdf && window.jspdf.jsPDF) return go(window.jspdf.jsPDF);
  btn.textContent = "Preparing…";
  tcLoadPdfLib()
    .then((JsPDF) => {
      btn.textContent = "Print";
      go(JsPDF);
    })
    .catch(fail);
}
function printTailorSheet(box, btn) {
  if (tcPrintUnsupported()) return tcSharePdf(box, btn);
  const sheet = box.querySelector(".tc-sheet");
  if (!sheet) return;
  let out = document.getElementById("tcPrintSheet");
  if (out) out.remove();
  out = document.createElement("div");
  out.id = "tcPrintSheet";
  const el = (tag, cls, txt) => {
    const n = document.createElement(tag);
    n.className = cls;
    n.textContent = txt;
    return n;
  };
  const head = document.createElement("div");
  head.className = "tcp-head";
  head.append(el("p", "tcp-brand", SITE_BRAND.name), el("p", "tcp-sub", "Suit measurements"));
  out.append(head, sheet.cloneNode(true));
  document.body.appendChild(out);
  document.body.classList.add("tc-printing");
  const done = () => {
    document.body.classList.remove("tc-printing");
    out.remove();
    window.removeEventListener("afterprint", done);
  };
  window.addEventListener("afterprint", done);
  // Called right on the tap: iPhone Safari drops print() after a delay.
  try {
    window.print();
  } catch (e) {
    done();
    tcSharePdf(box, btn);
  }
}

function initTailorFinder() {
  const toggle = document.getElementById("tailorFinderToggleBtn");
  const panel = document.getElementById("tailorFinderPanel");
  const form = document.getElementById("tailorFinderForm");
  const input = document.getElementById("tailorZipInput");
  const sugList = document.getElementById("tailorAddressSuggestions");
  const msg = document.getElementById("tailorFinderMsg");
  const results = document.getElementById("tailorResults");
  if (!toggle || !panel || !form || !input || !results) return;
  // Set when the customer picks a suggested address, so the search can use
  // its exact spot instead of looking the text up again.
  let picked = null;

  toggle.addEventListener("click", () => {
    panel.hidden = !panel.hidden;
    toggle.classList.toggle("open", !panel.hidden);
    toggle.setAttribute("aria-expanded", String(!panel.hidden));
    if (!panel.hidden) {
      // A tailor takes suit sizes, so switch the boxes below to match.
      if (measureMode !== "finished") {
        setMeasureMode("finished");
        saveDraft();
      }
      renderTailorChecklist();
    }
    if (!panel.hidden && !input.value) {
      const val = (id) => ((document.getElementById(id) || {}).value || "").trim();
      const shipZip = normalizeZip(val("shippingZip"));
      const street = val("shippingAddress1");
      if (shipZip) input.value = street ? [street, val("shippingCity"), (val("shippingState") + " " + shipZip).trim()].filter(Boolean).join(", ") : shipZip;
    }
  });

  const say = (text) => {
    msg.textContent = text;
    msg.hidden = !text;
  };

  async function search() {
    results.innerHTML = "";
    const where = input.value.trim().replace(/\s+/g, " ");
    const zip = normalizeZip(where);
    const zipOnly = /^\d{5}(-\d{4})?$/.test(where);
    if (!picked && !zipOnly && where.length < 5) {
      say("Please enter your address, or a 5-digit ZIP code.");
      return;
    }
    const nearText = zipOnly ? zip : "you";
    say("Looking for tailors near " + nearText + "…");
    try {
      const { data, error } = await getSupabase()
        .from("partner_tailors")
        .select("id,name,address,city,state,zip,phone,website,hours,note,lat,lng")
        .eq("active", true);
      if (error) throw error;
      const tailors = data || [];
      if (!tailors.length) {
        say("No tailors near you yet. Coming soon!");
        return;
      }
      const here = picked || (zipOnly ? await geocodeUs({ postcode: zip, type: "postcode" }) : await geocodeUs({ text: where }));
      let list;
      if (here) {
        list = tailors
          .filter((t) => typeof t.lat === "number" && typeof t.lng === "number")
          .map((t) => ({ t, miles: milesBetween(here, { lat: t.lat, lng: t.lng }) }))
          .filter((x) => x.miles <= TAILOR_MAX_MILES)
          .sort((a, b) => a.miles - b.miles);
      } else if (!zip) {
        say("We couldn’t find that address. Pick one from the list, or try your ZIP code.");
        return;
      } else {
        // Map lookup unavailable: fall back to tailors in the same ZIP area.
        list = tailors.filter((t) => normalizeZip(t.zip).slice(0, 3) === zip.slice(0, 3)).map((t) => ({ t, miles: null }));
      }
      list = list.slice(0, TAILOR_MAX_RESULTS);
      if (!list.length) {
        say("No tailors near you yet. Coming soon!");
        return;
      }
      say(list.length === 1 ? "The closest partner tailor to " + nearText + ":" : list.length + " partner tailors near " + nearText + ", closest first:");
      list.forEach((x) => results.appendChild(buildTailorCard(x.t, x.miles)));
    } catch (err) {
      console.error("Tailor search failed:", err);
      say("Couldn’t look up tailors right now. Please try again in a moment.");
    }
  }

  form.addEventListener("submit", (e) => {
    e.preventDefault();
    clearTimeout(sugTimer);
    if (sugController) sugController.abort();
    closeSuggestions();
    search();
  });

  // Address suggestions as they type, from Geoapify (same as the shipping
  // address field). Picking one searches right away.
  let sugTimer = null;
  let sugController = null;
  let suggestions = [];
  let highlighted = -1;
  function closeSuggestions() {
    if (!sugList) return;
    sugList.innerHTML = "";
    sugList.classList.remove("open");
    suggestions = [];
    highlighted = -1;
  }
  function pick(r) {
    input.value = (r.formatted || r.address_line1 || input.value).replace(/, United States of America$/, "");
    picked = typeof r.lat === "number" && typeof r.lon === "number" ? { lat: r.lat, lng: r.lon } : null;
    closeSuggestions();
    search();
  }
  // "Use my location": the phone's or browser's location instead of an
  // address. The address shown in the box is filled in afterwards if
  // Geoapify can name the spot; the search doesn't wait for it.
  const locateBtn = document.getElementById("tailorLocateBtn");
  if (locateBtn) {
    if (!navigator.geolocation) locateBtn.hidden = true;
    locateBtn.addEventListener("click", () => {
      closeSuggestions();
      say("Finding your location…");
      locateBtn.disabled = true;
      navigator.geolocation.getCurrentPosition(
        (pos) => {
          locateBtn.disabled = false;
          picked = { lat: pos.coords.latitude, lng: pos.coords.longitude };
          input.value = "Your current location";
          search();
          if (typeof GEOAPIFY_API_KEY === "undefined" || !GEOAPIFY_API_KEY) return;
          const qs = new URLSearchParams({ lat: String(picked.lat), lon: String(picked.lng), format: "json", apiKey: GEOAPIFY_API_KEY });
          const spot = picked;
          fetch("https://api.geoapify.com/v1/geocode/reverse?" + qs.toString())
            .then((res) => res.json())
            .then((data) => {
              const r = data && data.results && data.results[0];
              if (r && r.formatted && picked === spot) input.value = r.formatted.replace(/, United States of America$/, "");
            })
            .catch(() => {});
        },
        (err) => {
          locateBtn.disabled = false;
          say(err && err.code === 1
            ? "Location is off for this site. Allow it in settings, or type your address or ZIP code."
            : "We couldn’t find your location. Please type your address or ZIP code.");
        },
        { enableHighAccuracy: false, timeout: 15000, maximumAge: 300000 }
      );
    });
  }
  function setHighlighted(i) {
    const items = sugList.querySelectorAll(".address-suggestion");
    items.forEach((el) => el.classList.remove("highlighted"));
    if (i >= 0 && i < items.length) items[i].classList.add("highlighted");
    highlighted = i;
  }
  input.addEventListener("input", () => {
    picked = null;
    // A full 5-digit ZIP searches on its own (there's no search button).
    if (/^\d{5}$/.test(input.value.trim())) {
      clearTimeout(sugTimer);
      closeSuggestions();
      search();
      return;
    }
    if (!sugList || typeof GEOAPIFY_API_KEY === "undefined" || !GEOAPIFY_API_KEY) return;
    const text = input.value.trim();
    clearTimeout(sugTimer);
    // A bare ZIP is searched as typed; suggestions are for street addresses.
    if (text.length < 3 || /^\d+$/.test(text)) {
      closeSuggestions();
      return;
    }
    sugTimer = setTimeout(() => {
      if (sugController) sugController.abort();
      sugController = new AbortController();
      const url = "https://api.geoapify.com/v1/geocode/autocomplete?text=" + encodeURIComponent(text) +
        "&filter=countrycode:us&format=json&limit=5&apiKey=" + encodeURIComponent(GEOAPIFY_API_KEY);
      fetch(url, { signal: sugController.signal })
        .then((res) => res.json())
        .then((data) => {
          suggestions = (data && data.results) || [];
          highlighted = -1;
          sugList.innerHTML = "";
          if (!suggestions.length) {
            sugList.classList.remove("open");
            return;
          }
          suggestions.forEach((r) => {
            const item = document.createElement("div");
            item.className = "address-suggestion";
            item.textContent = (r.formatted || r.address_line1 || "").replace(/, United States of America$/, "");
            // mousedown (not click) so this fires before the input's blur closes the list
            item.addEventListener("mousedown", (e) => {
              e.preventDefault();
              pick(r);
            });
            sugList.appendChild(item);
          });
          sugList.classList.add("open");
        })
        .catch(() => {});
    }, 300);
  });
  input.addEventListener("keydown", (e) => {
    if (!suggestions.length) return;
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setHighlighted(Math.min(highlighted + 1, suggestions.length - 1));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setHighlighted(Math.max(highlighted - 1, 0));
    } else if (e.key === "Enter" && highlighted >= 0) {
      e.preventDefault();
      pick(suggestions[highlighted]);
    } else if (e.key === "Escape") {
      closeSuggestions();
    }
  });
  input.addEventListener("blur", () => setTimeout(closeSuggestions, 150));
}
initTailorFinder();

// ---------------------------------------------------------------------------
// Cart -- lets a customer design more than one suit in a single order. Each
// entry is one suit's fully-resolved selections + measurements, captured via
// commitCurrentSuitToCart() whenever they finish a suit (either by clicking
// "Add to Cart & Design Another Suit" on the Measurements page, or by
// clicking "Continue to Personal Info", which commits the suit they just
// finished before moving on to checkout). A single-suit order still works
// exactly as it always did -- it just means the cart ends up holding one
// item by the time checkout happens, invisibly.
// ---------------------------------------------------------------------------
let cartItems = [];

// Tracks the cartItems index that reflects whatever the jacket/pants/
// measurements designer currently has loaded, or null if the current
// designer state hasn't been committed to the cart yet. This is what lets
// someone go back from Personal Info (or back further, to Measurements/
// Pants/Jacket) to tweak a suit and click through again without ending up
// with a duplicate entry -- commitCurrentSuitToCart() below updates this
// same slot in place instead of pushing a new one. Removing a cart item
// shifts it along with the items after it (see removeCartItem).
let pendingCommitIndex = null;

// The cart index of a suit reopened with its "Edit" link (see
// editCartItem), or null. Always either null or equal to
// pendingCommitIndex; it only adds the "Editing Suit N" notice on the
// design pages and the highlight on that suit in the cart.
let editingCartIndex = null;
// That suit's "Generate My Suit" picture, kept so re-saving it without
// changing anything that shows in the picture doesn't drop it.
let editingCartPreview = null; // { spec, previewId }

// Converts a resolved selections map (as returned by a designer's
// getSelections(), or as stored in a cart item -- both already have any
// "same as jacket" links resolved to a real value, never the internal
// marker) into a plain {column: value} row using the catalog's own
// key-to-column mapping. Pulled out on its own so row-building doesn't need
// a *live* designer instance -- every suit but the last one in the cart no
// longer matches the live jacketDesigner/pantsDesigner state, since
// designing another suit resets them.
function selectionsToRow(catalog, selections) {
  const row = {};
  Object.keys(catalog).forEach((key) => {
    row[catalog[key].column] = selections[key];
  });
  return row;
}

// ---------------------------------------------------------------------------
// Visual spec -- a plain-English description of one suit, saved on its order
// row as `visual_spec`. When the shop marks the order "completed", an AI reads
// THIS (not the raw production codes) to write the image-generation prompt for
// a picture of the finished suit. So it uses customer-facing names (e.g.
// "Smoky Onyx", not "26SU218.DBV3529"), adds pattern/family/hex color where
// the catalog knows them, and deliberately contains NO personal data: no
// name, contact details, address, or body measurements.
// ---------------------------------------------------------------------------
function visualSpecOptionDetail(cat, rawValue) {
  if (!cat || rawValue === undefined || rawValue === null || rawValue === "") return null;
  const opt = (cat.options || []).find((o) => o.name === rawValue);
  // specName: the name the picture generator knows an option by, kept when
  // the customer-facing name changes (see OPTION_LOOKS in generate-suit-image).
  const shown = (opt && (opt.specName || opt.displayName || opt.name)) || rawValue;
  if (opt && opt.matchesFabric) return { opt, text: shown, matchesFabric: true };
  // Pattern type / color family, when the category is organized that way.
  let pattern = "";
  let family = "";
  (cat.patternTypes || []).forEach((p) => {
    (p.colorFamilies || []).forEach((f) => {
      if ((f.options || []).some((o) => o.name === rawValue)) { pattern = p.name; family = f.name; }
    });
  });
  if (!family) {
    (cat.colorFamilies || []).forEach((f) => {
      if ((f.options || []).some((o) => o.name === rawValue)) family = f.name;
    });
  }
  const parts = [];
  if (pattern) parts.push(pattern + " pattern");
  if (family) parts.push(family + " " + (pattern === "Prints" ? "theme" : (cat.familySpecLabel || "color family")));
  if (opt && opt.hex) parts.push("approx. color " + opt.hex);
  return { opt, text: shown + (parts.length ? " (" + parts.join(", ") + ")" : ""), matchesFabric: false };
}

// Options whose catalog line drawing is also sent to the picture generator,
// because words alone don't pin down their shape (slanted or overlapping
// cuff buttons, the waistband tab, double-breasted stances...).
const VISUAL_SPEC_STYLE_DRAWINGS = ["collar", "frontbutton", "sleevecuffstyle", "cuffbuttons", "waistbandExtension", "waistbandStyle", "bottomStyle"];

function buildVisualSpecText(item, opts) {
  const isJacketOnly = isJacketOnlyType(item.type);
  const isPantsOnly = isPantsOnlyType(item.type);
  const lines = [];
  // Swatch photos the picture generator is shown alongside the text, so the
  // fabric, lining and buttons in the picture match the real ones. Site
  // paths (./assets/...) or the customer's own uploaded lining photo.
  const swatches = [];
  const addSwatch = (label, src) => {
    if (src && !swatches.some((s) => s.endsWith(" " + src))) swatches.push("Swatch " + label + ": " + src);
  };
  const threePiece = item.type === "threePiece" && !!item.vest;
  // Vest Only (Daniel 2026-11-18: "When designing just a vest, I wanna be
  // able to preview that too"): the sheet shows only the vest.
  const vestOnly = isVestOnlyType(item.type) && !!item.vest;
  lines.push("Suit type: " + (vestOnly ? "Vest only (no jacket, no pants)" : isJacketOnly ? "Jacket only (no pants)" : isPantsOnly ? "Pants only (no jacket)" : threePiece ? "Three-piece suit (jacket + vest + pants)" : "Full suit (jacket + pants)"));
  const sections = isPantsOnly || vestOnly ? [] : [["JACKET", JACKET_CATALOG, item.jacket || {}]];
  if (!isJacketOnly && !vestOnly) sections.push(["PANTS", PANTS_CATALOG, item.pants || {}]);
  // The vest is cut from the jacket's fabric (Vest Only: its own fabric).
  if (threePiece || vestOnly) {
    const vestSel = Object.assign({}, item.vest);
    delete vestSel.addVest;
    sections.push(["VEST", VEST_CATALOG, vestSel]);
  }
  sections.forEach(([title, catalog, sel]) => {
    lines.push("");
    lines.push(title);
    const fabricDetail = visualSpecOptionDetail(catalog.fabric, sel.fabric);
    const fabricHex = fabricDetail && fabricDetail.opt && fabricDetail.opt.hex ? fabricDetail.opt.hex : "";
    Object.keys(catalog).forEach((key) => {
      const cat = catalog[key];
      const d = visualSpecOptionDetail(cat, sel[key]);
      if (!d) return;
      let text = d.text;
      if (d.matchesFabric) {
        // Stored value is the "match the fabric" marker; describe what that means visually.
        text = "matched to the fabric color" + (fabricHex ? " (approx. color " + fabricHex + ")" : "");
      }
      // specLabel: the step's older name, which the picture generator matches on.
      const specLabel = cat.specLabel || cat.label;
      lines.push(specLabel + ": " + text);
      // The customer's own monogram letters, so the picture can stitch them
      // (in the Monogram Font and Thread Color lines that follow).
      if (key === "monogram") {
        const part = title === "PANTS" ? "pants" : "jacket";
        const mono = String((item.texts && item.texts[part] && item.texts[part].monogram) || "").replace(/\s+/g, " ").trim().slice(0, 40);
        if (mono && !/^No Monogram/i.test(sel[key])) lines.push("Monogram Text: " + mono);
      }
      if (!d.opt || d.matchesFabric || d.opt.uploadPhoto) return;
      const part = title === "PANTS" ? "pants " : "";
      if (key === "fabric") addSwatch(part + "fabric", d.opt.img);
      else if (key === "lining") addSwatch("lining", (typeof LINING_ZOOM_MAP !== "undefined" && LINING_ZOOM_MAP[d.opt.name]) || d.opt.img);
      else if (key === "buttoncolor") addSwatch("button", d.opt.img);
      // The vest sends only its button drawing (the sheet takes 8 drawings).
      else if (title === "VEST" ? key === "frontbutton" : VISUAL_SPEC_STYLE_DRAWINGS.includes(key)) addSwatch("style " + specLabel, d.opt.img);
    });
  });
  if (opts && opts.liningPhotoUrl) addSwatch("lining (customer's own photo)", opts.liningPhotoUrl);
  if (swatches.length) {
    lines.push("");
    lines.push("REFERENCE SWATCHES");
    swatches.forEach((s) => lines.push(s));
  }
  return lines.join("\n");
}

function cartTotalUsd() {
  if (!cartItems.length) {
    let extra = 0;
    try { extra = hasJacketStep() ? jacketSurchargeUsd(jacketDesigner.getSelections()) : 0; } catch (e) { extra = 0; }
    return suitPriceForType(currentSuitType, currentFabricTier()) + extra;
  }
  return cartItems.reduce((sum, item) => sum + itemPriceUsd(item), 0);
}

// Keeps the Submit/Pay button and the order-total note on the Personal Info
// page in sync with how many suits are actually in the cart. Called
// whenever the cart changes, and once at page load. Falls back to treating
// the order as "1 suit" when the cart is still empty (nothing committed
// yet) so a first-time visitor sees the price of the suit being designed, with
// nothing looking unfinished before they've reached this page.
// "$369.99" for cents, "$350" for whole dollars.
function usd(n) {
  const r = Math.round(n * 100) / 100;
  return "$" + (Number.isInteger(r) ? String(r) : r.toFixed(2));
}

function updateOrderSummaryUI() {
  const suits = cartTotalUsd();
  // Shipped Stripe orders add flat shipping here and sales tax at checkout.
  const shipped = STRIPE_ENABLED && fulfillmentChoice() === "ship";
  const shipping = shipped ? shippingUsd() : 0;
  const protection = protectionTotalUsd();
  // Promo code: taken off the suits + protection, never shipping or tax.
  const discount = PROMO_ENABLED && !adminEditState && !adminRemakeState ? promoDiscountUsd(suits + protection) : 0;
  // Paid in person (cash or Zelle code): no card, no shipping or tax here.
  const paidOutside = PROMO_ENABLED && !adminEditState && !!(appliedPromo && appliedPromo.paid_outside);
  const total = suits + protection - discount + (paidOutside ? 0 : shipping);
  refreshAlterationText();
  if (adminRemakeState) {
    submitBtn.textContent = "Place remake order";
    if (orderTotalNote) {
      orderTotalNote.textContent = "Remake of " + adminRemakeState.name + "\u2019s suit" + (adminRemakeState.factoryNo ? " " + adminRemakeState.factoryNo : "") + ". No payment, $0. It is saved as a new order " + (adminRemakeState.client ? "on their account " : "") + "with every measurement shown here.";
      orderTotalNote.hidden = false;
    }
    const persPriceEl = document.getElementById("persPrice");
    if (persPriceEl) persPriceEl.textContent = "";
    return;
  }
  if (adminEditState) {
    submitBtn.textContent = "Save changes to order";
    if (orderTotalNote) {
      orderTotalNote.textContent = "You're editing an order already placed. Saving changes its suits, measurements and contact details; prices, payment and Alteration Protection stay as they were.";
      orderTotalNote.hidden = false;
    }
    const persPriceEl = document.getElementById("persPrice");
    if (persPriceEl) persPriceEl.textContent = "";
    return;
  }
  if (PRICES_HIDDEN) {
    // No prices and no payment on this brand: the order goes in as a request.
    submitBtn.textContent = "Submit Order";
    if (!orderTotalNote) return;
    const n = cartItems.length || 1;
    orderTotalNote.textContent = n + (n === 1 ? " suit" : " suits") + (protection ? " with Alteration Protection" : "") +
      ". No payment is needed: submit your order and we'll be in touch to confirm the details.";
    orderTotalNote.hidden = false;
    return;
  }
  if (paidOutside) {
    submitBtn.textContent = "Submit Order (paid in person)";
    if (orderTotalNote) {
      orderTotalNote.textContent = "Total: " + usd(total) + ", paid in person (cash or Zelle) with code " + appliedPromo.code + ". No card payment.";
      orderTotalNote.hidden = false;
    }
    const persPriceEl = document.getElementById("persPrice");
    if (persPriceEl) persPriceEl.textContent = usd(total);
    return;
  }
  submitBtn.textContent = PAYMENT_ENABLED ? "Continue to payment" : "Submit Order";
  if (!orderTotalNote) return;
  const qty = cartItems.length || 1;
  let text = "Total: " + usd(total) + " (" + qty + (qty === 1 ? " suit" : " suits") + (protection ? " + " + usd(protection) + " protection" : "") + (discount ? ", " + usd(discount) + " off with promo code " + appliedPromo.code : "") + (shipping ? " + " + usd(shipping) + " shipping" : "") + ")";
  if (shipped && liveShippingRates()) text += " + shipping and tax.";
  else if (shipped) text += " + tax.";
  else if (STRIPE_ENABLED) text += ". Pickup: no shipping, no tax.";
  if (!STRIPE_ENABLED && PAYPAL_ENABLED) text += " Pay via PayPal before your order is submitted.";
  orderTotalNote.textContent = text;
  orderTotalNote.hidden = false;
  const persPriceEl = document.getElementById("persPrice");
  if (persPriceEl) persPriceEl.textContent = usd(total);
}

// Renders the cart icon's badge and its dropdown contents (see index.html)
// -- the icon itself always shows (so the feature is discoverable even with
// nothing in the cart yet); only the badge count and the dropdown's list
// change with cartItems.
// Fabric code -> its plain color family ("Navy", "Black", "Gray"...), read
// from the catalog's color families with the " Pattern" suffix dropped.
let fabricFamilyByCode = null;
function fabricColorFamily(code) {
  if (!fabricFamilyByCode) {
    fabricFamilyByCode = {};
    (JACKET_CATALOG.fabric.patternTypes || []).forEach((p) => {
      (p.colorFamilies || []).forEach((f) => {
        (f.options || []).forEach((o) => { fabricFamilyByCode[o.name] = f.name.replace(/\s*Pattern$/i, ""); });
      });
    });
  }
  return fabricFamilyByCode[code] || "";
}

// One-line name for a suit in the cart, built from its fabric's plain color
// and lapel style, e.g. "Navy Peak Lapel Suit" (or "... Jacket" for jacket
// only). Never shows the raw fabric code.
function cartItemTitle(item) {
  // Pants on their own: "Navy Pants".
  if (isPantsOnlyType(item.type)) return [fabricColorFamily((item.pants || {}).fabric), "Pants"].filter(Boolean).join(" ");
  if (isVestOnlyType(item.type)) return [fabricColorFamily((item.vest || {}).fabric), "Vest"].filter(Boolean).join(" ");
  const sel = item.jacket || {};
  const shown = (cat, value) => {
    if (!cat || !value) return "";
    const opt = (cat.options || []).find((o) => o.name === value);
    return (opt && opt.displayName) || value;
  };
  const color = fabricColorFamily(sel.fabric);
  let lapel = shown(JACKET_CATALOG.collar, sel.collar);
  if (lapel && !/lapel|collar/i.test(lapel)) lapel += " Lapel";
  const noun = isJacketOnlyType(item.type) ? "Jacket" : item.type === "threePiece" ? "Three-Piece Suit" : "Suit";
  return [color, lapel, noun].filter(Boolean).join(" ");
}

function renderCartBar() {
  // Signed in with saved measurements: suits waiting for them take them.
  if (fillPendingCartFromSaved()) setTimeout(saveDraft, 0);
  renderCheckoutMeasureNotice();
  // Signed in: the change is saved to the account for their other devices.
  try { scheduleCloudCartSync(); } catch (e) { /* before the cloud cart code has loaded */ }
  // A suit removed from the cart while its Preview is open goes back to "Add to cart".
  try { syncPreviewCartButton(); } catch (e) { /* before the cart state exists */ }
  const cartBadge = document.getElementById("cartBadge");
  const cartBarCount = document.getElementById("cartBarCount");
  const cartBarTotal = document.getElementById("cartBarTotal");
  const cartBarList = document.getElementById("cartBarList");
  const cartCheckoutBtn = document.getElementById("cartCheckoutBtn");
  if (!cartBadge || !cartBarCount || !cartBarTotal || !cartBarList) return;

  if (cartItems.length) {
    cartBadge.hidden = false;
    cartBadge.textContent = String(cartItems.length);
  } else {
    cartBadge.hidden = true;
  }

  cartBarCount.textContent = cartItems.length + (cartItems.length === 1 ? " suit" : " suits");
  cartBarTotal.textContent = "$" + cartItems.reduce((sum, item) => sum + itemPriceUsd(item), 0);
  if (cartCheckoutBtn) cartCheckoutBtn.hidden = !cartItems.length;

  cartBarList.innerHTML = "";
  if (!cartItems.length) {
    const empty = document.createElement("p");
    empty.className = "nav-cart-empty";
    empty.textContent = "Your cart is empty. Let's design something for you.";
    cartBarList.appendChild(empty);
    return;
  }
  cartItems.forEach((item, i) => {
    // Previously this only labeled the Jacket Only case, leaving a plain
    // "Suit 1 -- Charcoal Gray" for a full suit with no hint of what's
    // actually in it -- now both cases say so, so the cart list reads the
    // same way (suit type, then fabric) no matter which was ordered.
    const typeTag = item.type === "presetJacket" ? "Preset Jacket" : isJacketOnlyType(item.type) ? "Jacket Only" : isPantsOnlyType(item.type) ? "Pants Only" : isVestOnlyType(item.type) ? "Vest Only" : item.type === "threePiece" ? "Three-Piece Suit" : item.type === "preset" ? "Preset Suit" : "Full Suit";
    const row = document.createElement("div");
    row.className = "cart-item";
    row.innerHTML =
      '<div class="cart-item-info"><span class="cart-item-type"></span><span class="cart-item-label"></span>' +
      '<button type="button" class="cart-item-edit">Edit</button></div>' +
      '<span class="cart-item-price">$' + itemPriceUsd(item) + "</span>" +
      '<button type="button" class="cart-item-remove" aria-label="Remove this suit">&times;</button>';
    row.querySelector(".cart-item-type").textContent = "Suit " + (i + 1) + " \u00b7 " + typeTag;
    row.querySelector(".cart-item-label").textContent = cartItemTitle(item);
    if (itemNeedsMeasurements(item)) {
      const measureBtn = document.createElement("button");
      measureBtn.type = "button";
      measureBtn.className = "cart-item-measure";
      measureBtn.textContent = "Add measurements";
      measureBtn.setAttribute("aria-label", "Add measurements for suit " + (i + 1));
      measureBtn.addEventListener("click", (e) => {
        e.stopPropagation();
        measureCartItem(i);
      });
      const need = document.createElement("span");
      need.className = "cart-item-need";
      need.textContent = "Measurements needed";
      row.querySelector(".cart-item-info").append(need, measureBtn);
    } else if (item.savedMeasurements) {
      const ok = document.createElement("span");
      ok.className = "cart-item-saved-meas";
      ok.textContent = "Your saved measurements";
      row.querySelector(".cart-item-info").appendChild(ok);
    }
    if (i === editingCartIndex) row.classList.add("editing");
    const editBtn = row.querySelector(".cart-item-edit");
    editBtn.textContent = i === editingCartIndex ? "Editing now" : "Edit";
    editBtn.setAttribute("aria-label", "Edit suit " + (i + 1));
    editBtn.addEventListener("click", (e) => {
      // Same reason as the remove button below.
      e.stopPropagation();
      editCartItem(i);
    });
    row.querySelector(".cart-item-remove").addEventListener("click", (e) => {
      // Without this, the click event -- after removeCartItem's synchronous
      // renderCartBar() rebuilds this list and detaches this very button --
      // keeps bubbling up to the document-level "click outside the dropdown"
      // listener (see initCartDropdown). By then e.target is a detached
      // node, so dropdown.contains(e.target) reads false even though the
      // click plainly started inside the dropdown, and that listener closes
      // it right out from under removeCartItem's own open/closed decision
      // below. Stopping it here is what lets that decision stick.
      e.stopPropagation();
      removeCartItem(i);
    });
    cartBarList.appendChild(row);
  });
}

function removeCartItem(index) {
  const removedItem = cartItems[index];
  if (adminClientDesign && removedItem && removedItem.cartId) clientCartChange({ remove: removedItem.cartId });
  cartItems.splice(index, 1);
  // Keep pointing at the same suit after the ones before it shift down. If
  // the removed suit is the one in the designer, forget it, so continuing
  // adds it back as a new suit instead of overwriting another one.
  const shift = (i) => (i === null || i === index ? null : i > index ? i - 1 : i);
  pendingCommitIndex = shift(pendingCommitIndex);
  editingCartIndex = shift(editingCartIndex);
  updateProcessBar();
  renderCartBar();
  updateOrderSummaryUI();
  saveDraft();

  // Removing the last suit leaves nothing to review -- close the dropdown
  // automatically instead of leaving an empty "No suits added yet." popover
  // open. With suits still left, leave it open so removing a second (or
  // third) one doesn't mean reopening the cart each time.
  if (!cartItems.length) {
    const dropdown = document.getElementById("cartDropdown");
    const cartToggleBtn = document.getElementById("cartIconBtn");
    if (dropdown) dropdown.hidden = true;
    if (cartToggleBtn) cartToggleBtn.setAttribute("aria-expanded", "false");
  }
}

// Shows/hides the "Use the same measurements as Suit N" banner on the
// Measurements step (see samePreviousMeasurementsBanner in index.html).
// Each new suit's measurement fields start blank (addAnotherSuitBtn below
// clears them rather than carrying anything over) since different suits in
// one order are often for different people -- this banner is the one-click
// shortcut for the common case where they're actually the same person.
// Only meaningful once at least one suit has already been committed to the
// cart; called from applySuitType() so it stays in sync whenever the suit
// type (and therefore the measurement grid) is set up, both for a fresh
// suit and when restoring a saved draft.
const samePreviousMeasurementsBanner = document.getElementById("samePreviousMeasurementsBanner");
const useSamePreviousMeasurementsBtn = document.getElementById("useSamePreviousMeasurementsBtn");
const samePreviousMeasurementsSuitNum = document.getElementById("samePreviousMeasurementsSuitNum");

function lastMeasuredCartIndex() {
  for (let i = cartItems.length - 1; i >= 0; i--) if (cartItems[i] && cartItems[i].measurements && !itemNeedsMeasurements(cartItems[i])) return i;
  return -1;
}

function updateSamePreviousMeasurementsBanner() {
  if (!samePreviousMeasurementsBanner) return;
  // The last suit that has its measurements (not one added to measure later).
  const prev = lastMeasuredCartIndex();
  // Not while a cart suit with its own measurements is open with "Edit".
  samePreviousMeasurementsBanner.hidden = prev === -1 || (editingCartIndex !== null && !itemNeedsMeasurements(cartItems[editingCartIndex]));
  if (prev !== -1 && samePreviousMeasurementsSuitNum) {
    samePreviousMeasurementsSuitNum.textContent = String(prev + 1);
  }
}

if (useSamePreviousMeasurementsBtn) {
  useSamePreviousMeasurementsBtn.addEventListener("click", () => {
    const previous = cartItems[lastMeasuredCartIndex()];
    if (!previous || !previous.measurements) return;
    applyMeasureExtras(previous.measurements);
    activeMeasurements().forEach((m) => {
      const el = document.getElementById("m_" + m.id);
      if (el && previous.measurements[m.id] !== undefined) el.value = previous.measurements[m.id];
    });
    saveDraft();
    if (measureGrid) {
      smoothScrollWindowTo(window.scrollY + measureGrid.getBoundingClientRect().top - 20 - getNavClearance());
    }
  });
}

// Clears every measurement field currently showing back to blank -- the
// undo button for whichever shortcut filled them in (the same-as-previous-
// suit banner above, the saved-profile banner, or the standard-size
// estimator), or just for someone who typed something in and wants a clean
// slate. No confirmation prompt: nothing else is affected (the cart and any
// saved profile measurements are untouched until this suit is actually
// committed), and every fill shortcut is still one click away afterward.
const resetMeasurementsBtn = document.getElementById("resetMeasurementsBtn");
if (resetMeasurementsBtn) {
  resetMeasurementsBtn.addEventListener("click", () => {
    measureStash = {};
    measureTypeOk = null;
    savedFillDeclined = true;
    clearBodyScan();
    activeMeasurements().forEach((m) => {
      const el = document.getElementById("m_" + m.id);
      if (el) el.value = "";
    });
    saveDraft();
  });
}

// Opens/closes the cart dropdown from the nav icon -- a plain popover, not a
// page. Same accessible-ish pattern as the other overlays on this page:
// click the trigger to toggle, click anywhere outside to close, Escape to
// close. Unlike those, this isn't a modal (the rest of the page stays
// interactive), so it only needs a plain document-level click listener
// rather than focus-trapping.
(function initCartDropdown() {
  const toggleBtn = document.getElementById("cartIconBtn");
  const dropdown = document.getElementById("cartDropdown");
  if (!toggleBtn || !dropdown) return;

  function closeDropdown() {
    dropdown.hidden = true;
    toggleBtn.setAttribute("aria-expanded", "false");
  }

  // The dropdown is `position:fixed` with no static top/left in the CSS --
  // on narrow screens .nav-right can wrap (flex-wrap), which leaves the
  // cart icon (and its small .nav-cart wrapper) anywhere along a wrapped
  // row rather than reliably at the right edge. So instead of anchoring the
  // dropdown to its parent with CSS, we read the icon's actual on-screen
  // position each time it opens and place the dropdown from there.
  //
  // On mobile the header also isn't flush -- the icon sits to the left of
  // the Start Designing/Start Over button, not at the screen's own right
  // edge -- so anchoring purely to the icon can leave the dropdown looking
  // off-center rather than reading as "the cart, top right". On mobile we
  // pin it to the actual right edge of the viewport instead; on desktop we
  // keep it right-aligned under the icon. Either way it's clamped within
  // the viewport (with a small margin) so it never runs off-screen.
  function positionDropdown() {
    const margin = 12;
    const isMobile = window.innerWidth <= 900;
    const iconRect = toggleBtn.getBoundingClientRect();
    const dropdownRect = dropdown.getBoundingClientRect();
    const width = dropdownRect.width || 300;

    let left = isMobile ? window.innerWidth - width - margin : iconRect.right - width;
    left = Math.min(left, window.innerWidth - width - margin);
    left = Math.max(left, margin);

    let top = iconRect.bottom + 12;
    const height = dropdownRect.height || 0;
    if (height && top + height > window.innerHeight - margin) {
      top = Math.max(iconRect.top - height - 12, margin);
    }

    dropdown.style.left = left + "px";
    dropdown.style.top = top + "px";
  }

  function openDropdown() {
    dropdown.hidden = false;
    toggleBtn.setAttribute("aria-expanded", "true");
    positionDropdown();
  }

  toggleBtn.addEventListener("click", (e) => {
    e.stopPropagation();
    if (dropdown.hidden) openDropdown();
    else closeDropdown();
  });
  document.addEventListener("click", (e) => {
    if (!dropdown.hidden && !dropdown.contains(e.target) && e.target !== toggleBtn) closeDropdown();
  });
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && !dropdown.hidden) closeDropdown();
  });
  window.addEventListener("resize", () => {
    if (!dropdown.hidden) positionDropdown();
  });
})();

// "Checkout" in the cart dropdown -- goes straight to Personal Info/shipping
// with whatever's already sitting in the cart, from anywhere on the page.
// Deliberately NOT routed through goToStepById (which blocks jumping ahead
// of the step you're on) -- everything in the cart already passed its own
// validation when it was added (see commitCurrentSuitToCart), so there's
// nothing left to skip past. Any suit still mid-design and not yet added to
// the cart simply isn't part of the order, same as any other cart/checkout
// flow -- its draft stays saved, so nothing is lost, just not submitted yet.
function goToCheckout() {
  if (adminClientDesign) return clientDesignNoCheckout();
  if (orderMeasureTarget) {
    orderMeasureTarget = null;
    applyOrderMeasureMode();
  }
  const swap = () => {
    ALL_STEPS.forEach((el) => el.classList.remove("active"));
    personalInfoSection.classList.add("active");
    scrollToStepTop(personalInfoSection);
    saveDraft();
  };
  const currentActiveEl = ALL_STEPS.find((el) => el.classList.contains("active"));
  const hideTop = currentActiveEl ? window.scrollY + currentActiveEl.getBoundingClientRect().top - getNavClearance() : 0;
  if (currentActiveEl && window.scrollY > hideTop + 2) {
    smoothScrollWindowTo(hideTop, swap);
  } else {
    swap();
  }
}

const cartCheckoutBtn = document.getElementById("cartCheckoutBtn");
if (cartCheckoutBtn) {
  cartCheckoutBtn.addEventListener("click", () => {
    if (!cartItems.length) return;
    const dropdown = document.getElementById("cartDropdown");
    const cartToggleBtn = document.getElementById("cartIconBtn");
    if (dropdown) dropdown.hidden = true;
    if (cartToggleBtn) cartToggleBtn.setAttribute("aria-expanded", "false");
    markDesignStarted();
    goToCheckout();
  });
}

// "Edit" on a suit in the cart -- reopens it in the jacket designer with
// every choice, typed monogram, lining photo and measurement filled back in.
// pendingCommitIndex then points at it, so finishing Measurements again
// (either button) replaces that same cart item instead of adding a copy.
function closeCartDropdown() {
  const dropdown = document.getElementById("cartDropdown");
  const cartToggleBtn = document.getElementById("cartIconBtn");
  if (dropdown) dropdown.hidden = true;
  if (cartToggleBtn) cartToggleBtn.setAttribute("aria-expanded", "false");
}

// Whether opening another suit would throw away work in the designer that
// isn't in the cart: a suit never added at all, or changes to a cart suit
// that haven't been saved back to it yet.
function designerHasUnsavedWork() {
  if (pendingCommitIndex !== null && cartItems[pendingCommitIndex]) {
    return buildVisualSpecText(cartItems[pendingCommitIndex]) !== currentDesignSpec();
  }
  if (!((hasJacketStep() && jacketDesigner.hasUserChoices()) || (hasPantsStep() && pantsDesigner.hasUserChoices()))) return false;
  // The same design already sits in the cart or on the wishlist (a suit
  // opened with Edit and not changed): nothing would be lost.
  const spec = currentDesignSpec();
  if (!spec) return true;
  const same = (it) => { try { return !!it && buildVisualSpecText(it) === spec; } catch (e) { return false; } };
  if (cartItems.some(same)) return false;
  if (typeof wishlistItems !== "undefined" && wishlistItems && wishlistItems.some((w) => w.spec === spec || same(w))) return false;
  return true;
}

function editCartItem(index) {
  if (!cartItems[index]) return;
  closeCartDropdown();
  // Already the suit in the designer: just go back to it, keeping any
  // changes made since it was last saved.
  if (index === pendingCommitIndex) {
    editingCartIndex = index;
    renderCartBar();
    showDesignerForEditing();
    return;
  }
  if (designerHasUnsavedWork()) {
    openEditSuitConfirm(index);
    return;
  }
  loadCartItemIntoDesigner(index);
}

function loadCartItemIntoDesigner(index, toMeasurements) {
  if (orderMeasureTarget) {
    orderMeasureTarget = null;
    applyOrderMeasureMode();
  }
  const item = cartItems[index];
  if (!item) return;
  jacketDesigner.resetSelections();
  pantsDesigner.resetSelections();
  vestDesigner.resetSelections();
  // Suit type first: it decides which measurement fields exist below.
  applySuitType(item.type, item.level);
  // Photo and texts before setSelections, same order as restoreDraft().
  if (item.liningPhoto) jacketDesigner.setLiningPhoto(item.liningPhoto);
  jacketDesigner.setTexts((item.texts && item.texts.jacket) || {});
  pantsDesigner.setTexts((item.texts && item.texts.pants) || {});
  jacketDesigner.setSelections(item.jacket || {});
  if (!isJacketOnlyType(item.type) && item.pants) pantsDesigner.setSelections(item.pants);
  if (item.vest) vestDesigner.setSelections(item.vest);
  MEASUREMENTS.forEach((m) => {
    const el = document.getElementById("m_" + m.id);
    if (el) el.value = "";
  });
  applyMeasureExtras(item.measurements || { measure_type: "finished" });
  activeMeasurements().forEach((m) => {
    const el = document.getElementById("m_" + m.id);
    if (el && item.measurements && item.measurements[m.id] !== undefined) el.value = item.measurements[m.id];
  });
  savedFillDeclined = false;
  window.__bodyScan = item.bodyScan || null;
  measuredBy = item.measuredBy || null;
  designPreview = null;
  pendingCommitIndex = index;
  editingCartIndex = index;
  wishlistEditingId = null;
  wishlistEditingPreview = null;
  editingCartPreview = item.previewId ? { spec: currentDesignSpec(), previewId: item.previewId } : null;
  // Every page of this suit is already filled in, so the progress bar can
  // jump straight to any of them, Measurements included.
  furthestStepIndex = Math.max(furthestStepIndex, ALL_STEPS.indexOf(measurementsSection));
  markDesignStarted();
  renderCartBar();
  if (adminClientDesign) clientEditOpened = cartEditFingerprint();
  if (toMeasurements) showStepForEditing(measurementsSection);
  else showDesignerForEditing();
}

// "Add measurements" on a cart suit added before measuring: opens that suit
// on the Measurements page (same unsaved-work check as Edit). Finishing it
// saves the measurements into the same cart slot.
function measureCartItem(index) {
  if (!cartItems[index]) return;
  closeCartDropdown();
  if (index === pendingCommitIndex) {
    editingCartIndex = index;
    renderCartBar();
    showStepForEditing(measurementsSection);
    return;
  }
  if (designerHasUnsavedWork()) {
    openEditSuitConfirm(index, {
      title: "Add measurements for Suit " + (index + 1) + "?",
      text: "The suit you're designing isn't in your cart yet, so it will be cleared.",
      confirm: "Yes, continue",
      onConfirm: () => loadCartItemIntoDesigner(index, true),
    });
    return;
  }
  loadCartItemIntoDesigner(index, true);
}

// ---------------------------------------------------------------------------
// Measurements for an order already placed (My Account > Past Orders >
// "Add measurements"). Opens the usual Measurements page for that suit's
// type; "Save measurements" sends them to the order-measurements function,
// which writes them on the order row (customers can't update orders
// themselves). The cart is left alone.
// ---------------------------------------------------------------------------
// var: saveDraft() can run before this line.
var orderMeasureTarget = null; // { orderId, suitNumber, rowType }
const ORDER_MEASURE_FN_URL = typeof SUPABASE_URL !== "undefined" && SUPABASE_URL ? SUPABASE_URL + "/functions/v1/order-measurements" : "";

function orderRowSuitType(rowType) {
  return suitTypeFromRow(rowType);
}

function startOrderMeasurements(target) {
  if (!currentUser || !target || !target.orderId) return;
  if (closeAccountOverlay) closeAccountOverlay();
  hideOrderDoneNotice();
  resetDesignerForNewSuit();
  applySuitType(orderRowSuitType(target.rowType));
  orderMeasureTarget = { orderId: target.orderId, suitNumber: target.suitNumber || 1, rowType: target.rowType || "full_suit" };
  markDesignStarted();
  furthestStepIndex = Math.max(furthestStepIndex, ALL_STEPS.indexOf(measurementsSection));
  applyOrderMeasureMode();
  renderCartBar();
  showStepForEditing(measurementsSection);
}

// The Measurements page's buttons while adding to a placed order.
function applyOrderMeasureMode() {
  const on = !!orderMeasureTarget;
  measurementsSection.classList.toggle("order-measure-mode", on);
  const banner = document.getElementById("orderMeasureBanner");
  if (banner) {
    banner.hidden = !on;
    if (on) {
      const what = orderMeasureTarget.rowType === "jacket_only" ? "jacket" : orderMeasureTarget.rowType === "pants_only" ? "pants" : orderMeasureTarget.rowType === "vest_only" ? "vest" : "suit";
      banner.textContent = "For the " + what + " you ordered" + (orderMeasureTarget.suitNumber > 1 ? " (Suit " + orderMeasureTarget.suitNumber + ")" : "") + ". They're saved straight to your order.";
    }
  }
  const cont = document.getElementById("continueToPersonalInfoBtn");
  if (cont) cont.innerHTML = on ? "Save measurements" : "Continue &rarr;";
  const add = document.getElementById("addAnotherSuitBtn");
  if (add) add.hidden = on;
}

// Leaves the mode without saving (Back).
function cancelOrderMeasurements() {
  orderMeasureTarget = null;
  applyOrderMeasureMode();
  resetDesignerForNewSuit();
  saveDraft();
  goHome();
}

async function saveOrderMeasurements() {
  const target = orderMeasureTarget;
  if (!target) return;
  const { values, missing, outOfRange } = collectMeasurements();
  if (outOfRange.length) {
    alert("Please fix these measurements first:\n\n" + outOfRange.join("\n"));
    return;
  }
  if (missing.length) {
    alert("Please enter a valid measurement for: " + missing.join(", "));
    return;
  }
  if (!currentUser) {
    alert("Please sign in again to save your measurements to your order.");
    return;
  }
  const type = orderRowSuitType(target.rowType);
  const full = buildOrderSummaryText("", type, {}, {}, values, {
    bodyScan: measureMode === "body" ? window.__bodyScan || null : null,
    measuredBy: measuredBy || null,
  });
  const at = full.indexOf("\nMEASUREMENTS\n");
  const measurementsText = at === -1 ? "" : full.slice(at + "\nMEASUREMENTS\n".length);
  const btn = document.getElementById("continueToPersonalInfoBtn");
  if (btn) {
    btn.disabled = true;
    btn.textContent = "Saving...";
  }
  try {
    const headers = Object.assign({ "Content-Type": "application/json", apikey: SUPABASE_ANON_KEY }, await suitImageAuthHeaders());
    const res = await fetch(ORDER_MEASURE_FN_URL, {
      method: "POST",
      headers,
      body: JSON.stringify({ action: "save", order_id: target.orderId, suit_number: target.suitNumber, measurements: values, measurements_text: measurementsText }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data.ok) {
      alert(data.error || "Sorry, your measurements couldn't be saved right now. Please try again.");
      return;
    }
  } catch (err) {
    console.error(err);
    alert("Sorry, your measurements couldn't be saved right now. Please check your connection and try again.");
    return;
  } finally {
    if (btn) btn.disabled = false;
    applyOrderMeasureMode();
  }
  if (saveMeasurementsToProfileCheckbox && saveMeasurementsToProfileCheckbox.checked) saveProfileMeasurements(values);
  // Let the shop know the suit can go to the factory now.
  sendOrderEmail(
    "Measurements added \u2014 " + (customerDisplayName() || currentUser.email || "customer"),
    currentUser.email || "",
    "MEASUREMENTS ADDED AFTER ORDERING\nOrder " + target.orderId + ", Suit " + target.suitNumber + "\n\nMEASUREMENTS\n" + measurementsText + "\n\nThis suit can go to the factory now."
  );
  orderMeasureTarget = null;
  applyOrderMeasureMode();
  resetDesignerForNewSuit();
  if (currentUser) loadOrderHistory();
  saveDraft();
  ALL_STEPS.forEach((el) => el.classList.remove("active"));
  suitTypeSection.classList.add("active");
  const oldPicture = document.getElementById("suitPreview");
  if (oldPicture) oldPicture.hidden = true;
  showOrderDonePage("Measurements saved", "Thank you!", "We have your measurements and will start making your " + (target.rowType === "jacket_only" ? "jacket" : target.rowType === "pants_only" ? "pants" : target.rowType === "vest_only" ? "vest" : "suit") + " now. You can follow it under My Orders in My Account.");
}

// Shows one step from whatever page is showing (same "scroll up before
// hiding" swap as goToCheckout).
function showStepForEditing(section) {
  const swap = () => {
    ALL_STEPS.forEach((el) => el.classList.remove("active"));
    section.classList.add("active");
    if (section === measurementsSection && typeof renderMeasureChrome === "function") renderMeasureChrome();
    scrollToStepTop(section);
    saveDraft();
  };
  const currentActiveEl = ALL_STEPS.find((el) => el.classList.contains("active"));
  const hideTop = currentActiveEl ? window.scrollY + currentActiveEl.getBoundingClientRect().top - getNavClearance() : 0;
  if (currentActiveEl && window.scrollY > hideTop + 2) {
    smoothScrollWindowTo(hideTop, swap);
  } else {
    swap();
  }
}

// The cart suit's existing picture, while the design still matches it.
function editedSuitPreviewId() {
  if (!editingCartPreview || editingCartIndex === null || editingCartIndex !== pendingCommitIndex) return null;
  return editingCartPreview.spec === currentDesignSpec() ? editingCartPreview.previewId : null;
}

// Opens the jacket designer on its first tab, from whatever page is showing
// (same "scroll up before hiding" swap as goToCheckout above).
function showDesignerForEditing() {
  // Pants on their own open on the pants designer, a vest on the vest's.
  const vestOnly = isVestOnlyType(currentSuitType);
  const designer = hasJacketStep() ? jacketDesigner : vestOnly ? vestDesigner : pantsDesigner;
  const section = hasJacketStep() ? jacketSection : vestOnly ? vestSection : pantsSection;
  designer.resetToFirstTab();
  const swap = () => {
    ALL_STEPS.forEach((el) => el.classList.remove("active"));
    section.classList.add("active");
    scrollToStepTop(section);
    saveDraft();
  };
  const currentActiveEl = ALL_STEPS.find((el) => el.classList.contains("active"));
  const hideTop = currentActiveEl ? window.scrollY + currentActiveEl.getBoundingClientRect().top - getNavClearance() : 0;
  if (currentActiveEl && window.scrollY > hideTop + 2) {
    smoothScrollWindowTo(hideTop, swap);
  } else {
    swap();
  }
}

// "Save" on the "Editing Suit N" strip (Daniel, 2026-12-29): the suit goes back
// into its cart slot as it is now, from any page, and the customer stays where
// they are. The strip then says "Saved" with a View cart link until something
// changes. savedCartEdit is what the suit looked like when it was saved.
var savedCartEdit = null;
function cartEditFingerprint() {
  const fields = {};
  activeMeasurements().forEach((m) => {
    const el = document.getElementById("m_" + m.id);
    fields[m.id] = el ? el.value : "";
  });
  return JSON.stringify([
    editingCartIndex, currentSuitType, currentLevel,
    hasJacketStep() ? [jacketDesigner.getSelections(), jacketDesigner.getTexts(), jacketDesigner.getLiningPhoto()] : null,
    hasPantsStep() ? [pantsDesigner.getSelections(), pantsDesigner.getTexts()] : null,
    hasVestInOrder(currentSuitType) ? vestDesigner.getSelections() : null,
    fields, measureExtras(),
  ]);
}
function saveCartEdit() {
  const item = editingCartIndex !== null ? cartItems[editingCartIndex] : null;
  if (!item || editingCartIndex !== pendingCommitIndex) return;
  const missing = []
    .concat(hasJacketStep() ? jacketDesigner.missingLabels() : [])
    .concat(hasVestInOrder(currentSuitType) ? vestDesigner.missingLabels() : [])
    .concat(hasPantsStep() ? pantsDesigner.missingLabels() : []);
  if (missing.length) {
    alert("Select an option for: " + missing.join(", "));
    return;
  }
  // A suit still waiting for its measurements can be saved without them,
  // unless some are being typed in right now. One that has them never loses
  // them: a wrong or empty field is pointed out instead.
  const onMeasurements = measurementsSection.classList.contains("active");
  const measureLater = itemNeedsMeasurements(item) &&
    (onMeasurements ? designerMeasurementsEmpty() : collectMeasurements().missing.length > 0);
  if (!commitCurrentSuitToCart({ measureLater })) return;
  const saved = cartItems[editingCartIndex];
  editingCartPreview = saved.previewId ? { spec: currentDesignSpec(), previewId: saved.previewId } : null;
  savedCartEdit = cartEditFingerprint();
  updateEditingCartNotice();
}
(function initCartEditStrip() {
  const save = document.getElementById("editingCartSaveBtn");
  const view = document.getElementById("editingCartViewBtn");
  if (save) save.addEventListener("click", saveCartEdit);
  if (view) {
    view.addEventListener("click", (e) => {
      e.stopPropagation();
      const dropdown = document.getElementById("cartDropdown");
      const iconBtn = document.getElementById("cartIconBtn");
      if (dropdown && dropdown.hidden && iconBtn) iconBtn.click();
    });
  }
})();

// "Editing Suit N" strip under the progress bar, on the design pages only,
// and the Measurements page's add button worded as saving changes.
function updateEditingCartNotice() {
  const editing = editingCartIndex !== null && !!cartItems[editingCartIndex];
  const notice = document.getElementById("editingCartNotice");
  if (notice) {
    const active = document.querySelector(".step.active");
    const onDesignPage = [jacketSection, vestSection, pantsSection, previewSection, measurementsSection].includes(active);
    notice.hidden = !(editing && onDesignPage);
    const tag = document.getElementById("editingCartTag");
    if (!editing) savedCartEdit = null;
    const saved = editing && savedCartEdit !== null && savedCartEdit === cartEditFingerprint();
    if (tag && editing) tag.textContent = (saved ? "Suit " : "Editing Suit ") + (editingCartIndex + 1);
    const save = document.getElementById("editingCartSaveBtn");
    const done = document.getElementById("editingCartSaved");
    // The admin's own order bars have their save button.
    const adminBar = !!adminEditState || !!adminRemakeState;
    if (save) save.hidden = saved || adminBar;
    if (done) done.hidden = !saved || adminBar;
  }
  updateSamePreviousMeasurementsBanner();
  const addBtn = document.getElementById("addAnotherSuitBtn");
  if (addBtn) addBtn.textContent = editing ? "+ Save Changes & Design Another Suit" : "+ Add to Cart & Design Another Suit";
}

// Asked before "Edit" replaces unsaved work in the designer -- an on-page
// dialog, same as Start Over's (see the note on startOver() below).
const openEditSuitConfirm = (function () {
  const overlay = document.getElementById("editSuitConfirmOverlay");
  if (!overlay) return (index, custom) => (custom ? custom.onConfirm() : loadCartItemIntoDesigner(index));
  const cancelBtn = document.getElementById("editSuitCancelBtn");
  const confirmBtn = document.getElementById("editSuitConfirmBtn");
  const title = document.getElementById("editSuitConfirmTitle");
  const text = document.getElementById("editSuitConfirmText");
  let pendingIndex = null;
  // Set when another flow (Reorder in My Account) borrows this dialog.
  let pendingAction = null;
  let lastFocused = null;
  const confirmLabel = confirmBtn.textContent;
  const cancelLabel = cancelBtn.textContent;
  function onKeydown(e) {
    if (e.key === "Escape") close();
  }
  function close() {
    overlay.classList.remove("open");
    document.removeEventListener("keydown", onKeydown);
    if (lastFocused && typeof lastFocused.focus === "function") lastFocused.focus();
  }
  cancelBtn.addEventListener("click", close);
  overlay.addEventListener("click", (e) => {
    if (e.target === overlay) close();
  });
  confirmBtn.addEventListener("click", () => {
    close();
    if (pendingAction) pendingAction();
    else if (pendingIndex !== null) loadCartItemIntoDesigner(pendingIndex);
  });
  // open(index) asks before editing cart suit `index`; open(null, { title,
  // text, confirm, cancel, onConfirm }) asks something else.
  return function open(index, custom) {
    pendingIndex = index;
    pendingAction = (custom && custom.onConfirm) || null;
    lastFocused = document.activeElement;
    confirmBtn.textContent = (custom && custom.confirm) || confirmLabel;
    cancelBtn.textContent = (custom && custom.cancel) || cancelLabel;
    if (custom) {
      if (title) title.textContent = custom.title;
      if (text) text.textContent = custom.text;
      overlay.classList.add("open");
      cancelBtn.focus();
      document.addEventListener("keydown", onKeydown);
      return;
    }
    if (title) title.textContent = "Edit Suit " + (index + 1) + "?";
    if (text) {
      text.textContent = pendingCommitIndex !== null && cartItems[pendingCommitIndex]
        ? "Your latest changes to Suit " + (pendingCommitIndex + 1) + " aren't saved to your cart yet, so they'll be lost."
        : "The suit you're designing isn't in your cart yet, so it will be cleared.";
    }
    overlay.classList.add("open");
    cancelBtn.focus();
    document.addEventListener("keydown", onKeydown);
  };
})();

// Validates the suit currently loaded in the jacket/pants/measurements
// designer and saves it into the cart -- either as a brand new entry, or
// (if this is a suit already in the cart -- see pendingCommitIndex)
// updating that entry in place so going back to tweak something, or
// reopening it with the cart's "Edit" link, never creates a duplicate. Used by
// both "Add to Cart & Design Another Suit" and "Continue to Personal Info".
function commitCurrentSuitToCart(opts) {
  let { values: measurementValues, missing: missingMeasurements, outOfRange } = collectMeasurements();
  // "Add to cart" on the Preview page: measurements come later. A cart suit
  // reopened with Edit keeps the measurements it already has (and only
  // those: fields left over from another suit are never used unseen).
  const editedItem = pendingCommitIndex !== null ? cartItems[pendingCommitIndex] : null;
  const keepOwn = !!editedItem && !itemNeedsMeasurements(editedItem) && !missingMeasurements.length && !outOfRange.length;
  const measureLater = !!(opts && opts.measureLater) && !keepOwn;
  const savedForLater = measureLater ? savedMeasurementsFor(currentSuitType) : null;
  if (measureLater) {
    measurementValues = savedForLater || { measure_type: MEASUREMENTS_PENDING };
    missingMeasurements = [];
    outOfRange = [];
  }
  if (outOfRange.length) {
    alert("Please fix these measurements first:\n\n" + outOfRange.join("\n"));
    return false;
  }
  if (missingMeasurements.length) {
    alert("Please enter a valid measurement for: " + missingMeasurements.join(", "));
    return false;
  }
  const item = {
    type: currentSuitType,
    level: currentLevel,
    // Pants on their own carry no jacket choices.
    jacket: hasJacketStep() ? jacketDesigner.getSelections() : {},
    pants: isJacketOnlyType(currentSuitType) || isVestOnlyType(currentSuitType) ? null : pantsDesigner.getSelections(),
    vest: hasVestInOrder(currentSuitType) ? vestDesigner.getSelections() : null,
    measurements: measurementValues,
    // The customer's own lining photo (data URL) when they chose that option.
    liningPhoto: hasJacketStep() ? jacketDesigner.getLiningPhoto() : null,
    // Typed answers such as the monogram: { jacket: { monogram }, pants: { monogram } }.
    texts: { jacket: hasJacketStep() ? jacketDesigner.getTexts() : {}, pants: isJacketOnlyType(currentSuitType) || isVestOnlyType(currentSuitType) ? {} : pantsDesigner.getTexts() },
    // A "Generate My Suit" picture of exactly this design, if one was drawn.
    previewId: currentDesignPreviewId() || editedSuitPreviewId(),
    // The phone body scan behind these body measurements (body-scan.js),
    // for the tailor's review; written into the order text.
    bodyScan: !measureLater && measureMode === "body" && window.__bodyScan ? window.__bodyScan : null,
    // Partner tailor(s) the customer chose to be measured by, if any.
    measuredBy: measuredBy || null,
    // Same suit on every device of a signed-in customer (cloud cart).
    cartId: newCartId(),
    savedAt: Date.now(),
  };
  // A wishlist suit opened with Edit: ordering it takes it off the wishlist.
  if (typeof wishlistEditingId !== "undefined" && wishlistEditingId) item.fromWishId = wishlistEditingId;
  // Took the account's saved measurements (shown on the cart row).
  if (savedForLater || designerShowsSavedMeasurements()) item.savedMeasurements = true;
  if (pendingCommitIndex !== null && pendingCommitIndex < cartItems.length) {
    // A suit of an order the admin is editing stays tied to its order row.
    const prev = cartItems[pendingCommitIndex];
    if (prev && prev.adminRowId) {
      item.adminRowId = prev.adminRowId;
      item.adminSuitNumber = prev.adminSuitNumber;
    }
    if (prev && prev.cartId) item.cartId = prev.cartId;
    if (prev && prev.fromWishId) item.fromWishId = prev.fromWishId;
    cartItems[pendingCommitIndex] = item;
  } else {
    cartItems.push(item);
    pendingCommitIndex = cartItems.length - 1;
  }
  renderCartBar();
  updateOrderSummaryUI();
  saveDraft();
  // Designing for a client: the suit goes into the client's own cart.
  if (adminClientDesign) clientCartChange({ put: cloudCartItem(item) });

  // Fire-and-forget: a signed-in customer with the checkbox left checked
  // (see saveMeasurementsToggleWrap in index.html) gets this order's
  // measurements folded into their saved profile automatically, without
  // making them wait on it here. Unchecked -- e.g. ordering as a gift for
  // someone else -- and nothing about their own saved profile changes.
  // Never while the admin edits a customer's order (it would overwrite the
  // admin's own saved measurements).
  if (!measureLater && currentUser && !adminActingForOther() && saveMeasurementsToProfileCheckbox && saveMeasurementsToProfileCheckbox.checked) {
    saveProfileMeasurements(measurementValues);
  }

  return true;
}

// PayPal is optional -- see config.js. Leave PAYPAL_BUSINESS_EMAIL blank to
// keep accepting orders exactly as before, with no payment step at all.
const PAYPAL_ENABLED =
  typeof PAYPAL_BUSINESS_EMAIL !== "undefined" &&
  !!PAYPAL_BUSINESS_EMAIL &&
  !PAYPAL_BUSINESS_EMAIL.includes("PASTE_YOUR");
// Stripe checkout -- see STRIPE_CHECKOUT_ENABLED in config.js. Takes over
// from PayPal when both are on.
// A brand with no payment (S.W. Atelier, brand.js) never goes to Stripe.
const STRIPE_ENABLED = typeof STRIPE_CHECKOUT_ENABLED !== "undefined" && STRIPE_CHECKOUT_ENABLED === true && SITE_BRAND.payments !== false;
const PAYMENT_ENABLED = STRIPE_ENABLED || PAYPAL_ENABLED;

// ---------------------------------------------------------------------------
// Promo codes (supabase/sql/34_promo_codes.sql). The customer types a code
// on the order page; the stripe-checkout function says whether it works for
// them and how much it takes off, and the discount shows in the total. The
// code is saved on the order and the function works the discount out again
// itself before Stripe charges, so the page can't change the price. Only on
// a storefront that takes card payment with prices shown.
// ---------------------------------------------------------------------------
const PROMO_ENABLED = STRIPE_ENABLED && !PRICES_HIDDEN;
// { code, amount_off_usd, percent_off } once a code is applied, else null.
// (var: updateOrderSummaryUI can run before this line.)
var appliedPromo = null;

// Same sum as the function: percent first, then dollars, leaving $1 to pay.
function promoDiscountUsd(goodsUsd) {
  if (!appliedPromo || appliedPromo.paid_outside || !(goodsUsd > 0)) return 0;
  const goods = Math.round(goodsUsd * 100);
  const pct = Math.min(100, Math.max(0, Number(appliedPromo.percent_off) || 0));
  const off = Math.round((goods * pct) / 100) + Math.max(0, Math.round((Number(appliedPromo.amount_off_usd) || 0) * 100));
  return Math.max(0, Math.min(off, goods - 100)) / 100;
}

// "$50 off", "10% off", "10% + $50 off".
function promoOfferText(p) {
  if (p.paid_outside) return "paid in person (cash or Zelle), no card payment";
  const pct = Number(p.percent_off) || 0;
  const amt = Number(p.amount_off_usd) || 0;
  if (pct && amt) return pct + "% + " + usd(amt) + " off";
  return pct ? pct + "% off" : usd(amt) + " off";
}

function initPromoCode() {
  const block = document.getElementById("promoBlock");
  const input = document.getElementById("promoCodeInput");
  const btn = document.getElementById("promoApplyBtn");
  const msg = document.getElementById("promoMsg");
  if (!block || !input || !btn || !msg) return;
  block.hidden = !PROMO_ENABLED;
  if (!PROMO_ENABLED) return;
  const say = (text, ok) => {
    msg.textContent = text;
    msg.hidden = !text;
    msg.classList.toggle("promo-ok", !!ok);
  };
  const showApplied = () => {
    input.value = appliedPromo.code;
    input.readOnly = true;
    btn.textContent = "Remove";
    say("Promo code " + appliedPromo.code + " applied: " + promoOfferText(appliedPromo) + ".", true);
  };
  const clear = () => {
    appliedPromo = null;
    input.readOnly = false;
    btn.textContent = "Apply";
    updateOrderSummaryUI();
  };
  async function apply(code, quiet) {
    btn.disabled = true;
    if (!quiet) say("Checking...", false);
    try {
      const headers = Object.assign({ "Content-Type": "application/json", apikey: SUPABASE_ANON_KEY }, await suitImageAuthHeaders());
      const email = ((document.getElementById("customerEmail") || {}).value || "").trim();
      const res = await fetch(STRIPE_FN_URL, { method: "POST", headers, body: JSON.stringify({ action: "promo_check", code, email }) });
      const r = await res.json().catch(() => ({}));
      if (r && r.ok) {
        appliedPromo = { code: r.code, amount_off_usd: r.amount_off_usd, percent_off: r.percent_off, paid_outside: !!r.paid_outside };
        showApplied();
      } else {
        clear();
        say((r && r.error) || "We couldn\u2019t check that code right now. Please try again.", false);
      }
    } catch (e) {
      console.error(e);
      clear();
      say("We couldn\u2019t check that code right now. Please try again.", false);
    } finally {
      btn.disabled = false;
      updateOrderSummaryUI();
    }
  }
  btn.addEventListener("click", () => {
    if (appliedPromo) {
      input.value = "";
      clear();
      say("", false);
      return;
    }
    const code = input.value.trim().toUpperCase();
    if (!code) return say("Please type your promo code.", false);
    apply(code);
  });
  input.addEventListener("keydown", (e) => {
    if (e.key === "Enter") {
      e.preventDefault();
      if (!appliedPromo) btn.click();
    }
  });
  // Signing in or out can change whether a code works (codes kept to one
  // account); check it again quietly.
  window.recheckPromoCode = () => {
    if (appliedPromo) apply(appliedPromo.code, true);
  };
  window.resetPromoCode = () => {
    input.value = "";
    clear();
    say("", false);
  };
}

// Builds a classic PayPal "Website Payments Standard" checkout link -- just
// a plain URL, no API key or server needed, using only the shop's PayPal
// email (business or personal, as long as it can receive money). Charges
// for every suit currently in the cart at once ($350 x however many),
// rather than one at a time. PayPal sends the customer back to this same
// page afterward: to "return" with ?paypal_return=1 once they've paid, or
// to "cancel_return" with ?paypal_cancelled=1 if they back out. Both are
// handled in handlePayPalReturn() below.
//
// Caveat worth knowing: this simple, no-server version can't cryptographically
// verify a payment actually happened (that needs PayPal's IPN/webhooks, which
// need a server to receive them) -- it just trusts the redirect PayPal sends
// back. Fine for a small shop for now, but not fraud-proof.
function buildPayPalCheckoutUrl() {
  const baseUrl = window.location.href.split("?")[0].split("#")[0];
  const params = new URLSearchParams({
    cmd: "_xclick",
    business: PAYPAL_BUSINESS_EMAIL,
    item_name: "Scott's Suits custom suit order (" + cartItems.length + (cartItems.length === 1 ? " suit)" : " suits)"),
    amount: (cartTotalUsd() + protectionTotalUsd()).toFixed(2),
    currency_code: "USD",
    no_shipping: "1",
    return: baseUrl + "?paypal_return=1",
    cancel_return: baseUrl + "?paypal_cancelled=1",
  });
  return "https://www.paypal.com/cgi-bin/webscr?" + params.toString();
}

const submitBtn = document.getElementById("submitOrderBtn");
const orderTotalNote = document.getElementById("orderTotalNote");
initPromoCode();
updateOrderSummaryUI();
renderCartBar();
const customerNameInput = document.getElementById("customerName");
const customerPhoneInput = document.getElementById("customerPhone");
const customerEmailInput = document.getElementById("customerEmail");
const shippingAddress1Input = document.getElementById("shippingAddress1");
const shippingAddress2Input = document.getElementById("shippingAddress2");
const shippingCityInput = document.getElementById("shippingCity");
const shippingStateInput = document.getElementById("shippingState");
const shippingZipInput = document.getElementById("shippingZip");
const shippingCountryInput = document.getElementById("shippingCountry");
[
  customerNameInput,
  customerEmailInput,
  shippingAddress1Input,
  shippingAddress2Input,
  shippingCityInput,
  shippingStateInput,
  shippingZipInput,
  shippingCountryInput,
].forEach((el) => el.addEventListener("input", saveDraft));

// Formats a US phone number as the customer types -- "(555) 123-4567" --
// instead of leaving it as a plain run of digits. Not run through
// customerPhoneInput.addEventListener("input", saveDraft) above because it
// needs to reformat the field's value BEFORE saveDraft reads it, so the
// draft always stores the nicely formatted version, not whatever was there
// a keystroke ago.
function formatUSPhoneNumber(raw) {
  // A leading 1 (country code) is dropped: US area codes never start with 1,
  // and keeping it cut the last digit off (Avigdor Hammer, 2026-11-25).
  const digits = raw.replace(/\D/g, "").replace(/^1/, "").slice(0, 10);
  if (!digits) return "";
  if (digits.length < 4) return "(" + digits;
  if (digits.length < 7) return "(" + digits.slice(0, 3) + ") " + digits.slice(3);
  return "(" + digits.slice(0, 3) + ") " + digits.slice(3, 6) + "-" + digits.slice(6);
}
customerPhoneInput.addEventListener("input", () => {
  customerPhoneInput.value = formatUSPhoneNumber(customerPhoneInput.value);
  saveDraft();
});

// Reads and validates everything on the Personal Info page, the same checks
// the old single submit handler always did. Returns null (after alerting
// exactly what's wrong) if anything required is missing or invalid, or a
// plain object with everything finalizeOrder() needs otherwise. Pulled out
// on its own so it can run twice: once right before sending someone to
// PayPal (so we never send them off to pay only to fail validation), and
// again automatically when they're sent back here after paying.
//
// Doesn't touch measurements -- those are validated per-suit and captured
// into the cart already (see commitCurrentSuitToCart), not collected fresh
// here. This only checks that there's actually at least one suit to submit.
// Before paying, each suit's flagged measurements open in the "Fix just
// these" sheet (Daniel, 2026-11-12 check; 2026-11-18 fix in place): only
// the flagged numbers, changed right there. Save or "They're right" moves to
// the next flagged suit, then the pay button runs again (retry). Shown once
// per set of numbers in a visit. Returns true to go ahead now.
function measureCheckBeforePay(retry) {
  let sig = "";
  const flagged = [];
  cartItems.forEach((item, i) => {
    const m = item.measurements;
    if (!m || m.measure_type === MEASUREMENTS_PENDING) return;
    sig += i + ":" + measureCheckSignature(m) + ";";
    const r = checkSuitMeasurements(m, item.type, m.measure_type);
    if (r.status !== "pass") flagged.push(i);
  });
  if (!flagged.length) return true;
  try {
    if (sessionStorage.getItem("scott_mcheck_pay") === sig) return true;
  } catch (e) { /* ask again */ }
  const sendWord = adminRemakeState ? "place it" : typeof PRICES_HIDDEN !== "undefined" && PRICES_HIDDEN ? "send" : "pay";
  const done = () => {
    // The numbers as they are now count as checked for this visit.
    let now = "";
    cartItems.forEach((item, i) => {
      const m = item.measurements;
      if (m && m.measure_type !== MEASUREMENTS_PENDING) now += i + ":" + measureCheckSignature(m) + ";";
    });
    try { sessionStorage.setItem("scott_mcheck_pay", now); } catch (e) { /* ask again next time */ }
    if (retry) retry();
  };
  const step = (k) => {
    if (k >= flagged.length) return done();
    const i = flagged[k];
    const item = cartItems[i];
    if (!item || !item.measurements) return step(k + 1);
    const m = item.measurements;
    openMeasureFixSheet({
      values: m,
      type: item.type,
      mode: m.measure_type,
      title: "Check your measurements" + (cartItems.length > 1 ? " · Suit " + (i + 1) : ""),
      lead: "Only the numbers that look off are here. Fix them below, or keep them if they’re right.",
      leadNoFields: "Please check these before you " + sendWord + ".",
      saveLabel: k + 1 < flagged.length ? "Save and next suit" : "Save and " + sendWord,
      acceptLabel: "They’re right, " + (k + 1 < flagged.length ? "next suit" : sendWord),
      cancelLabel: "Not now",
      onSave: async (changed) => {
        if (Object.keys(changed).length) {
          Object.assign(item.measurements, changed);
          item.savedAt = Date.now();
          saveDraft();
          if (typeof scheduleCloudCartSync === "function") scheduleCloudCartSync();
          if (typeof updateOrderSummaryUI === "function") updateOrderSummaryUI();
          // Signed in: the account's saved measurements get the fix too, so
          // the next suit doesn't pull the old number.
          const prof = currentProfile && currentProfile.measurements;
          if (currentUser && !adminActingForOther() && !orderMeasureTarget && prof && (prof.measure_type || "finished") === (m.measure_type || "finished")) {
            saveProfileMeasurements(changed);
          }
        }
        setTimeout(() => step(k + 1), 0);
        return null;
      },
      onAccept: () => step(k + 1),
    });
  };
  step(0);
  return false;
}

function collectAndValidateOrderInput(retry) {
  if (!cartItems.length) {
    alert("Your cart is empty -- please go back and finish designing at least one suit before submitting.");
    return null;
  }
  // A reordered suit with a choice that isn't offered anymore.
  const reviewAt = cartItems.findIndex((item) => item.needsReview);
  if (reviewAt !== -1) {
    alert(reorderReviewMessage(reviewAt, cartItems[reviewAt].needsReview));
    loadCartItemIntoDesigner(reviewAt);
    return null;
  }
  // Suits added to the cart before measuring: Daniel (2026-11-09) "don't
  // allow checkout until it's filled". Every suit needs its measurements
  // before paying, signed in or not.
  const pendingAt = pendingMeasureIndexes();
  if (pendingAt.length && !adminEditState) {
    renderCheckoutMeasureNotice();
    const box = document.getElementById("checkoutMeasureNotice");
    if (box) box.scrollIntoView({ behavior: "smooth", block: "center" });
    alert("Please add measurements for " + (cartItems.length === 1 ? "your suit" : pendingAt.map((i) => "Suit " + (i + 1)).join(" and ")) + " before you pay.");
    return null;
  }
  // Whole-suit measurement check (soft for customers): anything that looks
  // off is listed once before paying; OK goes on, Cancel stops to fix it.
  if (!adminEditState && !measureCheckBeforePay(retry)) return null;

  const customerName = customerNameInput.value.trim();
  const customerPhone = customerPhoneInput.value.trim();
  const customerEmail = customerEmailInput.value.trim();
  const address1 = shippingAddress1Input.value.trim();
  const address2 = shippingAddress2Input.value.trim();
  const city = shippingCityInput.value.trim();
  const state = shippingStateInput.value.trim();
  const zip = shippingZipInput.value.trim();
  const country = shippingCountryInput.value.trim();
  const fulfillment = fulfillmentChoice();
  const shipping = fulfillment === "ship";

  const missingContact = [];
  if (!customerName) missingContact.push("Full name");
  if (!customerPhone) missingContact.push("Phone number");
  if (!customerEmail) missingContact.push("Email");
  if (shipping && !address1) missingContact.push("Street address");
  if (shipping && !city) missingContact.push("City");
  if (shipping && !state) missingContact.push("State/Province");
  if (shipping && !zip) missingContact.push("ZIP/Postal code");
  if (missingContact.length) {
    alert("Please fill in: " + missingContact.join(", "));
    return null;
  }
  if (customerEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(customerEmail)) {
    alert("Please enter a valid email address.");
    return null;
  }
  const protectChoice = alterationChoice();
  if (!protectChoice) {
    const block = document.getElementById("alterationBlock");
    if (block) {
      block.classList.add("needs-choice");
      block.scrollIntoView({ behavior: "smooth", block: "center" });
    }
    alert("Please choose Yes or No for Alteration Protection.");
    return null;
  }
  const alterationProtection = protectChoice === "yes";

  // A pickup order keeps no address, so nothing is ever shipped to one by
  // mistake.
  return shipping
    ? { customerName, customerPhone, customerEmail, address1, address2, city, state, zip, country, fulfillment, alterationProtection }
    : { customerName, customerPhone, customerEmail, address1: "", address2: "", city: "", state: "", zip: "", country: "", fulfillment, alterationProtection };
}

// "ship" or "pickup" -- the Ship to me / Pick up in store choice at the top
// of the Personal Info step.
function fulfillmentChoice() {
  const el = document.querySelector('input[name="fulfillment"]:checked');
  return el && el.value === "pickup" ? "pickup" : "ship";
}
function setFulfillmentChoice(value) {
  const el = document.querySelector('input[name="fulfillment"][value="' + (value === "pickup" ? "pickup" : "ship") + '"]');
  if (el) el.checked = true;
  applyFulfillmentChoice();
}
// Pickup hides the address fields and drops shipping from the total.
function applyFulfillmentChoice() {
  const pickup = fulfillmentChoice() === "pickup";
  const fields = document.getElementById("shipAddressFields");
  if (fields) fields.hidden = pickup;
  const title = document.getElementById("persIntroTitle");
  if (title) title.textContent = pickup ? "Your contact details" : "Where should we send your order?";
  const sub = document.getElementById("persIntroSub");
  if (sub) {
    sub.textContent = pickup
      ? "We'll use these to let you know when your suit is ready to pick up."
      : "Start typing and pick your address from the list.";
  }
  updateOrderSummaryUI();
  updateProcessBar();
}
// Live carrier rates (config.js): the price is only known at checkout.
function liveShippingRates() {
  return STRIPE_ENABLED && typeof SHIPPING_LIVE_RATES !== "undefined" && !!SHIPPING_LIVE_RATES;
}
// Flat shipping for "Ship to me" (config.js), charged only with Stripe on;
// 0 when live rates are on (added at checkout instead).
function shippingUsd() {
  if (liveShippingRates()) return 0;
  return STRIPE_ENABLED && typeof SHIPPING_FLAT_USD !== "undefined" ? Number(SHIPPING_FLAT_USD) || 0 : 0;
}
(function () {
  const sub = document.getElementById("fulfillShipSub");
  if (sub && STRIPE_ENABLED) sub.textContent = liveShippingRates()
    ? "Plus shipping and tax"
    : (shippingUsd() ? usd(shippingUsd()) + " shipping" : "Free shipping") + " + tax";
  document.querySelectorAll('input[name="fulfillment"]').forEach((el) =>
    el.addEventListener("change", () => {
      applyFulfillmentChoice();
      saveDraft();
    })
  );
})();

// Alteration Protection: "yes", "no" or "" (not chosen yet -- the order
// can't be placed until it is). $ALTERATION_PROTECTION_USD per suit/item,
// three free alterations each. Picking No asks "Are you sure?" first.
function alterationChoice() {
  const el = document.querySelector('input[name="alterationProtection"]:checked');
  return el ? el.value : "";
}
// The last choice actually made (No only counts once confirmed).
var alterationLastChoice = "";
function setAlterationChoice(value) {
  alterationLastChoice = value || "";
  document.querySelectorAll('input[name="alterationProtection"]').forEach((el) => (el.checked = el.value === value));
  const block = document.getElementById("alterationBlock");
  if (block && value) block.classList.remove("needs-choice");
  updateOrderSummaryUI();
}
function protectionPriceUsd() {
  return typeof ALTERATION_PROTECTION_USD !== "undefined" ? Number(ALTERATION_PROTECTION_USD) || 0 : 0;
}
function protectionTotalUsd() {
  return alterationChoice() === "yes" ? protectionPriceUsd() * (cartItems.length || 1) : 0;
}
// "suit" when every item is a full suit, "item" otherwise.
function protectionNoun() {
  return cartItems.length && cartItems.some((it) => isJacketOnlyType(it.type) || isPantsOnlyType(it.type)) ? "item" : "suit";
}
function refreshAlterationText() {
  const price = PRICES_HIDDEN ? "" : usd(protectionPriceUsd());
  const qty = cartItems.length || 1;
  const noun = protectionNoun();
  const intro = document.getElementById("alterationIntro");
  if (intro) {
    intro.textContent = "Add Alteration Protection" + (price ? " for " + price + (qty > 1 ? " per " + noun : "") : "") +
      " and get three free alterations" + (qty > 1 ? " on each " + noun : "") +
      " after your " + noun + (qty > 1 ? "s arrive." : " arrives.");
  }
  const yesSub = document.getElementById("alterationYesSub");
  if (yesSub) yesSub.textContent = (price ? price + (qty > 1 ? " each" : "") + " \u00b7 " : "") + "3 free alterations";
  const yesTitle = document.querySelector('input[name="alterationProtection"][value="yes"] ~ .fulfill-title');
  if (yesTitle) yesTitle.textContent = qty > 1 ? "Yes, protect them" : "Yes, protect it";
}
(function () {
  const overlay = document.getElementById("alterationConfirmOverlay");
  const addBtn = document.getElementById("alterationAddBtn");
  const declineBtn = document.getElementById("alterationDeclineBtn");
  const text = document.getElementById("alterationConfirmText");
  function onKeydown(e) {
    if (e.key === "Escape") close(alterationLastChoice);
  }
  function close(choice) {
    overlay.classList.remove("open");
    document.removeEventListener("keydown", onKeydown);
    setAlterationChoice(choice);
    saveDraft();
  }
  document.querySelectorAll('input[name="alterationProtection"]').forEach((el) =>
    el.addEventListener("change", () => {
      if (el.value === "no" && overlay) {
        // Stays unchosen until they confirm in the dialog.
        el.checked = false;
        setAlterationChoice(alterationLastChoice);
        if (text) {
          const noun = protectionNoun();
          text.textContent = "Without Alteration Protection, any alterations are at your own cost, and " + (SITE_BRAND.id === "scott" ? "Scott Suits" : SITE_BRAND.name) + " takes no responsibility for a " +
            noun + " that doesn't fit because of wrong or bad measurements. With it, you get three " + (PRICES_HIDDEN ? "complimentary" : "free") + " alterations" +
            (PRICES_HIDDEN ? "" : " for " + usd(protectionPriceUsd()) + ((cartItems.length || 1) > 1 ? " per " + noun : "")) + ".";
        }
        overlay.classList.add("open");
        addBtn.focus();
        document.addEventListener("keydown", onKeydown);
        return;
      }
      setAlterationChoice(el.value);
      saveDraft();
    })
  );
  if (!overlay) return;
  addBtn.addEventListener("click", () => close("yes"));
  declineBtn.addEventListener("click", () => close("no"));
  overlay.addEventListener("click", (e) => {
    if (e.target === overlay) close(alterationLastChoice);
  });
})();

// Builds the order summary text for every suit in the cart and stitches them
// together into one block. A single-suit order (the common case) skips the
// "SUIT 1 OF 1" header -- nothing changes structurally for the customer who
// only ever orders one suit. With more than one suit, each gets its own
// clearly labeled section.
// The monogram text typed for one garment of a cart item ("jacket"/"pants").
function monoText(item, part) {
  return (item && item.texts && item.texts[part] && item.texts[part].monogram) || "";
}
function buildAllSuitsOrderSummaryText(customerName) {
  if (cartItems.length === 1) {
    const item = cartItems[0];
    return buildOrderSummaryText(customerName, item.type, item.jacket, item.pants, item.measurements, { liningPhotoUrl: (window.__liningPhotoUrls || [])[0], jacketMonogramText: monoText(item, "jacket"), pantsMonogramText: monoText(item, "pants"), bodyScan: item.bodyScan, measuredBy: item.measuredBy, vest: item.vest });
  }
  return cartItems
    .map((item, i) => {
      const text = buildOrderSummaryText(customerName, item.type, item.jacket, item.pants, item.measurements, { liningPhotoUrl: (window.__liningPhotoUrls || [])[i], jacketMonogramText: monoText(item, "jacket"), pantsMonogramText: monoText(item, "pants"), bodyScan: item.bodyScan, measuredBy: item.measuredBy, vest: item.vest });
      return "SUIT " + (i + 1) + " OF " + cartItems.length + "\n" + text;
    })
    .join("\n\n" + "=".repeat(40) + "\n\n");
}

// Uploads each suit's custom lining photo (if any) to Supabase Storage and
// returns the public URLs by cart index (undefined when none/failed).
async function uploadLiningPhotos(orderId) {
  const urls = [];
  window.__liningPhotoUrls = urls;
  for (let i = 0; i < cartItems.length; i++) {
    const item = cartItems[i];
    if (!liningUploadSurcharge(item.jacket) || !item.liningPhoto) continue;
    try {
      const blob = await (await fetch(item.liningPhoto)).blob();
      const path = orderId + "/suit-" + (i + 1) + ".jpg";
      const client = getSupabase();
      const { error } = await client.storage.from("lining-photos").upload(path, blob, { contentType: "image/jpeg", upsert: true });
      if (error) throw error;
      urls[i] = client.storage.from("lining-photos").getPublicUrl(path).data.publicUrl;
    } catch (err) {
      console.warn("Lining photo upload failed (order still saved):", err);
    }
  }
  return urls;
}

// One suit's own columns on its order row: every option, the measurements,
// the monogram text, the order text and the picture description. Shared by
// finalizeOrder and the admin's "Save changes to order" (adminEditSave).
function suitSpecRow(item, i, count, customerName, liningPhotoUrl) {
  const vestOnly = isVestOnlyType(item.type);
  const row = vestOnly ? {} : Object.assign({}, selectionsToRow(JACKET_CATALOG, item.jacket), selectionsToRow(PANTS_CATALOG, item.pants || {}));
  // Pants on their own: the order's fabric (a required column, and the
  // one the factory order reads) is the pants fabric.
  if (isPantsOnlyType(item.type)) row.fabric = row.pants_fabric;
  // The vest's choices, keyed by column (orders.vest, jsonb). A vest on
  // its own: the order's fabric is the vest fabric.
  if (hasVestInOrder(item.type) && item.vest) {
    const v = selectionsToRow(VEST_CATALOG, item.vest);
    Object.keys(v).forEach((k) => { if (v[k] === undefined || v[k] === null) delete v[k]; });
    row.vest = v;
    if (vestOnly) row.fabric = v.vest_fabric;
  }
  row.suit_number = i + 1;
  row.suit_type = isJacketOnlyType(item.type) ? "jacket_only" : isPantsOnlyType(item.type) ? "pants_only" : vestOnly ? "vest_only" : item.type === "threePiece" ? "three_piece" : "full_suit";
  Object.assign(row, item.measurements);
  // The monogram text itself, for the factory order (kute-factory).
  row.jacket_monogram_text = monoText(item, "jacket") || null;
  row.pants_monogram_text = item.pants ? monoText(item, "pants") || null : null;

  // Phone/email are deliberately kept OUT of the order summary text -- that
  // text is meant to be the garment spec + shipping address only (it's
  // what gets shown on the confirmation page and copied to send to
  // production), not a place for contact details. They're added back in
  // only for the notification email (finalizeOrder), in their own separate block,
  // so the shop still has a fast way to reach the customer without it
  // cluttering the spec sheet.
  const suitText = buildOrderSummaryText(customerName, item.type, item.jacket, item.pants, item.measurements, { liningPhotoUrl: liningPhotoUrl, jacketMonogramText: monoText(item, "jacket"), pantsMonogramText: monoText(item, "pants"), bodyScan: item.bodyScan, measuredBy: item.measuredBy, vest: item.vest });
  row.client_form_text = count === 1 ? suitText : "SUIT " + (i + 1) + " OF " + count + "\n" + suitText;
  // Plain-English, personal-data-free description of the suit -- read by
  // the AI that writes the "finished suit" image prompt once the shop marks
  // this order completed (see add_order_status_and_suit_image_migration.sql).
  // No picture for pants on their own (the picture sheets are built
  // around a jacket).
  row.visual_spec = isPantsOnlyType(item.type) ? null : buildVisualSpecText(item, { liningPhotoUrl: liningPhotoUrl });
  return row;
}

// Actually saves the order (Supabase) and emails the shop (Formspree), then
// shows the confirmation screen. Assumes its input already passed
// collectAndValidateOrderInput() -- called either directly (PayPal not
// configured, or nothing to pay) or after a customer is sent back here
// having paid. Inserts one Supabase row per suit in the cart, all sharing
// the same order_id and contact/shipping details, so a multi-suit order
// still produces one row per physical garment set for whoever's cutting
// fabric, while order_id ties them back together as one order.
// ---------------------------------------------------------------------------
// "Generate My Suit" -- asks the generate-suit-image Supabase function
// (supabase/functions/) to draw a picture sheet of the suit: front, back,
// trousers and close-ups, in the fabric, lining, buttons and thread chosen.
//  * Right after designing (top of the Measurements step, before the order
//    form): draws the suit being designed. Kept on the cart item as
//    previewId so the finished order gets the same picture, not a redraw.
//  * On the confirmation page: shows each ordered suit's picture, or offers
//    to draw it if they skipped it earlier.
// Everything stays hidden until the function answers that it's set up, so
// nothing shows on the live site before the Supabase side is configured.
// ---------------------------------------------------------------------------
let visualSpecSaved = false;
let designPreview = null; // { spec, id, status: "pending" | "done" | "failed", url }
let suitImagesReadyPromise = null;
// Pause switch: true = "Generate My Suit" shows the loading screen but never
// asks the server to draw (no pictures, no image costs). Set back to false
// to turn picture drawing on again.
const SUIT_IMAGES_PAUSED = false;
const SUIT_IMAGE_FN_URL = typeof SUPABASE_URL !== "undefined" && SUPABASE_URL ? SUPABASE_URL + "/functions/v1/generate-suit-image" : "";

// A signed-in customer's token rides along so the server can tell the shop
// admin apart (admins have no picture limit); guests send none.
async function suitImageAuthHeaders() {
  if (!currentUser) return {};
  try {
    const { data } = await getSupabase().auth.getSession();
    const token = data && data.session && data.session.access_token;
    return token ? { Authorization: "Bearer " + token } : {};
  } catch (e) {
    return {};
  }
}

async function callSuitImageFn(payload) {
  const headers = Object.assign({ "Content-Type": "application/json" }, await suitImageAuthHeaders());
  return fetch(SUIT_IMAGE_FN_URL, {
    method: "POST",
    headers,
    body: JSON.stringify(payload),
  }).then((res) => res.json().catch(() => ({})).then((data) => ({ ok: res.ok, status: res.status, data })));
}

function suitImagesReady() {
  if (!SUIT_IMAGE_FN_URL) return Promise.resolve(false);
  if (!suitImagesReadyPromise) {
    suitImagesReadyPromise = callSuitImageFn({ ping: true })
      .then((r) => !!(r.ok && r.data && r.data.ready))
      .catch(() => false);
  }
  return suitImagesReadyPromise;
}

// Checks back every 3 seconds until the picture is done or failed.
async function pollSuitImage(checkPayload, isStillWanted) {
  // Up to two drawing rounds of about two minutes each (generate-suit-image).
  const deadline = Date.now() + 6 * 60 * 1000;
  while (Date.now() < deadline) {
    // Every 3 s, or right away when the phone comes back to this page (timers
    // are paused while it's in the background).
    await new Promise((r) => {
      const t = setTimeout(done, 3000);
      function done() { clearTimeout(t); document.removeEventListener("visibilitychange", onShow); r(); }
      function onShow() { if (document.visibilityState === "visible") done(); }
      document.addEventListener("visibilitychange", onShow);
    });
    if (isStillWanted && !isStillWanted()) return { status: "abandoned" };
    const check = await callSuitImageFn(checkPayload);
    const st = check.data && check.data.status;
    if (st === "done" && check.data.image_url) return { status: "done", url: check.data.image_url };
    if (st === "failed") return { status: "failed" };
  }
  return { status: "timeout" };
}

const SUIT_IMAGE_MESSAGES = {
  failed: "Sorry, the drawing didn't finish. Please tap Try Again.",
  timeout: "The drawing took too long. Please tap Try Again.",
  limit: "You've drawn 3 suits today, the daily limit. Try again tomorrow. You can still place your order.",
  start: "Sorry, we couldn't start the picture right now.",
  network: "Sorry, we couldn't reach the picture service.",
};

// Shown at the top of the account popup when a guest taps Generate My Suit.
const SUIT_IMAGE_SIGN_IN = "Sign in or create a free account to see your suit drawn. You can still order without an account.";

// Cycled in bold under the loading video while a picture is drawn. Lines
// marked pants are skipped when only a jacket is being made.
const SUIT_LOADING_STEPS = [
  { text: "Cutting your fabric..." },
  { text: "Matching the pattern at the seams..." },
  { text: "Basting the canvas..." },
  { text: "Stitching the lining..." },
  { text: "Shaping the lapels..." },
  { text: "Setting the shoulders..." },
  { text: "Fitting the sleeves..." },
  { text: "Hand-padding the collar..." },
  { text: "Cutting the buttonholes..." },
  { text: "Sewing on your buttons..." },
  { text: "Adding the pockets..." },
  { text: "Cutting your matching vest...", vest: true },
  { text: "Shaping the vest neckline...", vest: true },
  { text: "Buttoning up the vest...", vest: true },
  { text: "Pressing the trousers...", pants: true },
  { text: "Hemming the trouser legs...", pants: true },
  { text: "Setting the waistband...", pants: true },
  { text: "Steaming out every wrinkle..." },
  { text: "Checking every stitch..." },
  { text: "Giving the jacket a final press..." },
  { text: "Adding the finishing touches..." },
];
// Pants Only orders get these lines instead, so nothing mentions a jacket.
const PANTS_LOADING_STEPS = [
  "Cutting your trouser fabric...",
  "Matching the pattern at the side seams...",
  "Setting the waistband...",
  "Sewing in the fly...",
  "Adding the pockets...",
  "Attaching the belt loops...",
  "Pressing the front creases...",
  "Hemming the trouser legs...",
  "Checking every stitch...",
  "Giving the trousers a final press...",
];
const VEST_LOADING_STEPS = [
  "Cutting your vest fabric...",
  "Matching the pattern at the seams...",
  "Stitching the lining back...",
  "Shaping the neckline...",
  "Cutting the buttonholes...",
  "Sewing on your buttons...",
  "Adding the pockets...",
  "Fitting the back strap...",
  "Checking every stitch...",
  "Giving the vest a final press...",
];
// "jacket", "pants", "vest", "threePiece" or "full": which loading lines
// fit this suit type (Daniel 2026-11-18: vest lines while a vest is drawn).
function loadingKindForType(type) {
  return isJacketOnlyType(type) ? "jacket" : isPantsOnlyType(type) ? "pants" : isVestOnlyType(type) ? "vest" : type === "threePiece" ? "threePiece" : "full";
}

// Full-screen view of a finished suit picture. Opening it adds one history
// entry (same page), so the phone's Back gesture just closes the picture and
// leaves the customer on the Preview step with everything they picked.
let suitPicViewer = null;
function openSuitPictureViewer(url) {
  closeSuitPictureViewer(true);
  const ov = document.createElement("div");
  ov.className = "suit-pic-viewer";
  ov.setAttribute("role", "dialog");
  ov.setAttribute("aria-label", "Your suit picture");
  const close = document.createElement("button");
  close.type = "button";
  close.className = "suit-pic-viewer-close";
  close.setAttribute("aria-label", "Close");
  close.innerHTML = "&times;";
  const scroller = document.createElement("div");
  scroller.className = "suit-pic-viewer-scroll";
  const img = document.createElement("img");
  img.src = url;
  img.alt = "Your finished suit";
  scroller.appendChild(img);
  ov.append(scroller, close);
  document.body.appendChild(ov);
  document.documentElement.classList.add("suit-pic-viewer-open");
  suitPicViewer = ov;
  let pushed = false;
  try {
    window.history.pushState(Object.assign({}, window.history.state || {}, { suitPicViewer: true }), "", window.location.href);
    pushed = true;
  } catch (e) { /* history unavailable: the X still closes it */ }
  ov._pushed = pushed;
  const shut = () => {
    if (ov._pushed && window.history.state && window.history.state.suitPicViewer) window.history.back();
    else closeSuitPictureViewer(true);
  };
  close.addEventListener("click", shut);
  ov.addEventListener("click", (e) => { if (e.target === ov || e.target === scroller) shut(); });
}
function closeSuitPictureViewer() {
  if (!suitPicViewer) return false;
  suitPicViewer.remove();
  suitPicViewer = null;
  document.documentElement.classList.remove("suit-pic-viewer-open");
  return true;
}
window.addEventListener("popstate", () => { closeSuitPictureViewer(); });

function buildSuitImageCard(labelText) {
  const card = document.createElement("div");
  card.className = "suit-preview-card";
  if (labelText) {
    const label = document.createElement("p");
    label.className = "suit-preview-label";
    label.textContent = labelText;
    card.appendChild(label);
  }
  const btn = document.createElement("button");
  btn.type = "button";
  btn.className = "btn-primary suit-preview-btn";
  btn.textContent = isVestOnlyType(currentSuitType) ? "Generate My Vest" : "Generate My Suit";
  const status = document.createElement("p");
  status.className = "suit-preview-status";
  status.setAttribute("aria-live", "polite");
  const media = document.createElement("div");
  media.className = "suit-preview-media";
  card.append(btn, status, media);
  const ui = {
    card,
    btn,
    working(kind) {
      btn.hidden = true;
      btn.disabled = true;
      status.textContent = "";
      media.innerHTML = "";
      // Daniel's button-stitching clip, looped until the picture arrives.
      const video = document.createElement("video");
      video.className = "suit-preview-loading";
      // A brand can have its own recolored copy (brand.js loadingVideo).
      // Desktop (Scott's Suits): a copy on the card's own cream, so the square
      // clip blends into the white card (Daniel, 2026-11-17: "I don't like that
      // brown on white box, make uniform"). Phones keep the beige-circle clip.
      const creamClip = !SITE_BRAND.loadingVideo && window.matchMedia && window.matchMedia("(min-width:901px)").matches;
      const clip = SITE_BRAND.loadingVideo || (creamClip ? "./assets/suit-loading-thread-cream" : "./assets/suit-loading-thread");
      [[clip + ".mp4?v=20261111square2", "video/mp4"], [clip + ".webm?v=20261111square2", "video/webm"]].forEach(([src, type]) => {
        const source = document.createElement("source");
        source.src = src;
        source.type = type;
        video.appendChild(source);
      });
      video.poster = clip + ".jpg?v=20261111square2";
      video.autoplay = true;
      video.loop = true;
      video.muted = true;
      video.playsInline = true;
      video.setAttribute("playsinline", "");
      video.setAttribute("aria-hidden", "true");
      const caption = document.createElement("p");
      caption.className = "suit-preview-loading-text";
      caption.innerHTML = '<strong></strong><span>This takes a few minutes.</span>';
      const line = caption.querySelector("strong");
      const steps = kind === "pants" ? PANTS_LOADING_STEPS : kind === "vest" ? VEST_LOADING_STEPS : SUIT_LOADING_STEPS.filter((s) => !(kind === "jacket" && s.pants) && !(s.vest && kind !== "threePiece")).map((s) => s.text);
      let step = 0;
      line.textContent = steps[0];
      const timer = setInterval(() => {
        if (!caption.isConnected) return clearInterval(timer);
        step = (step + 1) % steps.length;
        line.textContent = steps[step];
      }, 3500);
      const notice = document.createElement("p");
      notice.className = "suit-preview-wait-notice";
      notice.setAttribute("role", "status");
      notice.innerHTML = "<strong>Please stay on this page.</strong>";
      media.append(video, caption, notice);
      video.play().catch(() => {});
    },
    showImage(url) {
      status.textContent = "";
      btn.hidden = true;
      media.innerHTML = "";
      const link = document.createElement("a");
      link.href = url;
      link.target = "_blank";
      link.rel = "noopener";
      // Tapping the picture opens it full screen on this same page. It used
      // to open the image in a new tab, and Back from there could reload the
      // site and drop the customer at the start of the designer.
      link.addEventListener("click", (e) => {
        e.preventDefault();
        openSuitPictureViewer(url);
      });
      const img = document.createElement("img");
      img.className = "suit-preview-img";
      img.alt = "Your finished suit";
      img.src = url;
      link.appendChild(img);
      media.appendChild(link);
    },
    fail(msg, canRetry) {
      media.innerHTML = "";
      status.textContent = msg;
      btn.hidden = !canRetry;
      btn.disabled = false;
      btn.textContent = "Try Again";
    },
  };
  return ui;
}

// The monogram letters typed in the designer, shaped like a cart item's `texts`.
function currentDesignTexts() {
  return { jacket: jacketDesigner.getTexts(), pants: isJacketOnlyType(currentSuitType) ? {} : pantsDesigner.getTexts() };
}

function currentDesignSpec() {
  try {
    return buildVisualSpecText({
      type: currentSuitType,
      jacket: jacketDesigner.getSelections(),
      pants: isJacketOnlyType(currentSuitType) ? {} : pantsDesigner.getSelections(),
      vest: hasVestInOrder(currentSuitType) ? vestDesigner.getSelections() : null,
      texts: currentDesignTexts(),
    });
  } catch (e) {
    return "";
  }
}

// The preview picture can only use the customer's own lining photo once it
// is online, so upload it (once per photo) to the same public bucket orders
// use. Resolves to the public URL, or "" when there's no photo or the upload
// fails (the picture is then drawn without it).
const previewLiningUploads = new Map();
function previewLiningPhotoUrl(photo) {
  if (!photo) return Promise.resolve("");
  if (!previewLiningUploads.has(photo)) {
    const job = (async () => {
      const blob = await (await fetch(photo)).blob();
      const id = (crypto.randomUUID && crypto.randomUUID()) || String(Date.now()) + Math.random().toString(36).slice(2);
      const path = "previews/" + id + ".jpg";
      const client = getSupabase();
      const { error } = await client.storage.from("lining-photos").upload(path, blob, { contentType: "image/jpeg" });
      if (error) throw error;
      return client.storage.from("lining-photos").getPublicUrl(path).data.publicUrl;
    })().catch((err) => {
      console.warn("Preview lining photo upload failed:", err);
      previewLiningUploads.delete(photo);
      return "";
    });
    previewLiningUploads.set(photo, job);
  }
  return previewLiningUploads.get(photo);
}

// "Review selections" under the finished picture on the Preview page: a
// small link that opens a compact list of every jacket choice (and pants
// choice, unless only a jacket is being made) right below the picture. While
// it's open the picture sticks under the top bar, so the customer can
// scroll the list and check each choice against the drawing.
function buildSelectionsReview(card) {
  const esc = (t) => String(t).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/"/g, "&quot;");
  const wrap = document.createElement("div");
  wrap.className = "selections-review";
  const toggle = document.createElement("button");
  toggle.type = "button";
  toggle.className = "selections-review-toggle";
  toggle.setAttribute("aria-expanded", "false");
  toggle.textContent = "Review selections";
  const list = document.createElement("div");
  list.className = "selections-review-list";
  list.hidden = true;
  wrap.append(toggle, list);
  toggle.addEventListener("click", () => {
    const open = list.hidden;
    if (open) {
      const sections = [["Jacket", jacketDesigner.reviewRows()]];
      if (!isJacketOnlyType(currentSuitType)) sections.push(["Pants", pantsDesigner.reviewRows()]);
      list.innerHTML = sections.map(([title, rows]) =>
        (sections.length > 1 ? '<h4 class="selections-review-part">' + title + "</h4>" : "") +
        rows.filter((r) => r.value).map((r) => '<div class="selections-review-row"><span>' + esc(r.label) + "</span><span>" + esc(r.value) + "</span></div>").join("")
      ).join("");
      card.style.setProperty("--review-sticky-top", Math.max(0, getNavClearance() - 12) + "px");
    }
    list.hidden = !open;
    card.classList.toggle("reviewing", open);
    toggle.setAttribute("aria-expanded", String(open));
    toggle.textContent = open ? "Hide selections" : "Review selections";
  });
  return wrap;
}

// One-time line shown under the picture (e.g. a redraw that didn't finish).
var suitPreviewNotice = "";

// Top of the Measurements step: "See your suit before you order".
async function updateDesignPreviewPanel() {
  if (typeof syncPreviewCartButton === "function") syncPreviewCartButton();
  const box = document.getElementById("designPreview");
  if (!box) return;
  const headTitle = document.querySelector("#previewSection .designer-head h2");
  if (headTitle) headTitle.textContent = isVestOnlyType(currentSuitType) ? "Preview your vest" : "Preview your suit";
  if (!(await suitImagesReady())) {
    box.hidden = true;
    return;
  }
  const spec = currentDesignSpec();
  if (!/^Fabric: /m.test(spec)) {
    box.hidden = true;
    return;
  }
  box.innerHTML = "";
  const head = document.createElement("div");
  head.className = "suit-preview-head";
  // Daniel (2026-11-11, "way too crowded"): the page title already says
  // "Preview your suit", so the card has no second heading, and this short
  // line only shows next to the Generate button (hidden while drawing and
  // once the picture is in; see .is-busy in style.css).
  head.innerHTML = '<p>Free: we draw your ' + (isVestOnlyType(currentSuitType) ? "vest" : "suit") + ' with the fabric, buttons, lining and thread you chose. It takes a few minutes.' + (currentUser ? "" : " You'll need a free account.") + '</p>';
  box.appendChild(head);
  const ui = buildSuitImageCard("");
  box.appendChild(ui.card);
  box.hidden = false;
  box.classList.remove("is-busy", "is-drawing");
  [["working", true, true], ["showImage", true, false], ["fail", false, false]].forEach(([fn, busy, drawing]) => {
    const orig = ui[fn];
    ui[fn] = (...args) => {
      box.classList.toggle("is-busy", busy);
      box.classList.toggle("is-drawing", drawing);
      return orig.apply(ui, args);
    };
  });
  // The finished picture gets a small "Review selections" link under it.
  let cancelBtn = null;
  const isAdminHere = () => !!(currentIsAdmin || (currentUser && readCachedAdminId() === currentUser.id));
  const showImage = (url) => {
    ui.showImage(url);
    const media = ui.card.querySelector(".suit-preview-media");
    if (suitPreviewNotice) {
      const n = document.createElement("p");
      n.className = "suit-preview-redraw-note";
      n.textContent = suitPreviewNotice;
      suitPreviewNotice = "";
      media.appendChild(n);
    }
    const note = document.createElement("p");
    note.className = "suit-preview-disclaimer";
    note.textContent = "This picture is AI-generated. Small details may differ, but your suit is made exactly as you chose.";
    media.append(note, buildSelectionsReview(ui.card));
    // Admin only: draw the same design again (to test the picture generator).
    // The server gives admins unlimited pictures; customers never see this.
    if (isAdminHere()) {
      const again = document.createElement("button");
      again.type = "button";
      again.className = "admin-suit-redraw suit-preview-redraw";
      again.textContent = "Redraw picture (admin)";
      again.addEventListener("click", () => { again.disabled = true; startDrawing(designPreview && designPreview.status === "done" ? { id: designPreview.id, url: designPreview.url } : null); });
      media.appendChild(again);
    }
  };

  const watch = (preview) => {
    ui.working(loadingKindForType(currentSuitType));
    // Admin redraw only: "Cancel redraw" stops waiting and puts the previous
    // picture back. (The server may still finish the drawing it started.)
    if (isAdminHere() || (preview.prev && preview.prev.url)) {
      const hasPrev = !!(preview.prev && preview.prev.url);
      const stop = document.createElement("button");
      stop.type = "button";
      stop.className = "admin-suit-redraw suit-preview-redraw suit-preview-cancel";
      stop.textContent = hasPrev ? "Cancel redraw (admin)" : "Cancel drawing (admin)";
      stop.addEventListener("click", () => {
        if (designPreview !== preview) return;
        cancelPreviewOnServer(preview.id);
        designPreview = hasPrev ? { spec: preview.spec, photo: preview.photo, id: preview.prev.id, status: "done", url: preview.prev.url } : null;
        saveDraft();
        updateDesignPreviewPanel();
      });
      box.appendChild(stop);
      cancelBtn = stop;
    }
    pollSuitImage({ preview_check: preview.id }, () => designPreview === preview).then((r) => {
      if (designPreview !== preview) return;
      if (cancelBtn) { cancelBtn.remove(); cancelBtn = null; }
      // A redraw that failed or got stuck puts the previous picture back.
      if (r.status !== "done" && preview.prev && preview.prev.url) {
        designPreview = { spec: preview.spec, photo: preview.photo, id: preview.prev.id, status: "done", url: preview.prev.url };
        suitPreviewNotice = "The new drawing didn't finish. Your earlier picture is kept.";
        saveDraft();
        updateDesignPreviewPanel();
        return;
      }
      preview.status = r.status === "done" ? "done" : "failed";
      if (r.status === "done") preview.url = r.url;
      if (r.status === "done") { try { wishlistAttachPicture(preview); } catch (e) { console.warn(e); } }
      if (r.status === "done") autoAddPreviewToCart(preview);
      saveDraft();
      updateClientDesignUI();
      if (box.contains(ui.card)) {
        if (r.status === "done") showImage(r.url);
        else ui.fail(SUIT_IMAGE_MESSAGES[r.status] || SUIT_IMAGE_MESSAGES.failed, true);
      }
    });
  };

  const liningPhoto = jacketDesigner.getLiningPhoto();
  if (designPreview && designPreview.spec === spec && designPreview.photo === liningPhoto) {
    if (designPreview.status === "done") showImage(designPreview.url);
    else if (designPreview.status === "pending") watch(designPreview);
  }

  ui.btn.addEventListener("click", () => requireSignIn(ui.btn, SUIT_IMAGE_SIGN_IN, startDrawing));
  async function startDrawing(prev) {
    prev = prev && prev.url ? prev : null;
    ui.working(loadingKindForType(currentSuitType));
    // On a phone, bring the whole card (video and caption) into view.
    if (window.innerWidth <= MOBILE_BREAKPOINT) {
      smoothScrollWindowTo(window.scrollY + box.getBoundingClientRect().top - getNavClearance());
    }
    if (SUIT_IMAGES_PAUSED) return;
    try {
      // The customer's own lining photo goes in as a swatch, like the
      // catalog linings (not part of `spec`, which only identifies the design).
      const photoUrl = await previewLiningPhotoUrl(liningPhoto);
      const sent = photoUrl
        ? buildVisualSpecText({ type: currentSuitType, jacket: jacketDesigner.getSelections(), pants: isJacketOnlyType(currentSuitType) ? {} : pantsDesigner.getSelections(), vest: hasVestInOrder(currentSuitType) ? vestDesigner.getSelections() : null, texts: currentDesignTexts() }, { liningPhotoUrl: photoUrl })
        : spec;
      // brand: the "your suit design" email comes from the same storefront.
      const payload = { preview: true, visual_spec: sent, brand: typeof SITE_BRAND !== "undefined" && SITE_BRAND ? SITE_BRAND.id : "scott" };
      // Designing for a client: the picture is saved on their account.
      if (adminClientDesign) payload.for_user = adminClientDesign.id;
      const start = await callSuitImageFn(payload);
      if (start.status === 401) return signInAgain();
      if (start.data && start.data.status === "limit") return ui.fail(SUIT_IMAGE_MESSAGES.limit, false);
      if (!start.data || !start.data.preview_id) return ui.fail(SUIT_IMAGE_MESSAGES.start, true);
      designPreview = { spec, photo: liningPhoto, id: start.data.preview_id, status: "pending", url: null, prev };
      saveDraft();
      watch(designPreview);
    } catch (e) {
      console.error(e);
      ui.fail(SUIT_IMAGE_MESSAGES.network, true);
    }
  }
  // The server said the sign-in is missing or expired: put the button back
  // and ask them to sign in again.
  function signInAgain() {
    ui.fail("", true);
    ui.btn.textContent = isVestOnlyType(currentSuitType) ? "Generate My Vest" : "Generate My Suit";
    requireSignIn(ui.btn, SUIT_IMAGE_SIGN_IN, startDrawing);
  }
}

// A finished picture puts the suit in the cart by itself (Daniel,
// 2026-11-17: "After generated automatically add to cart"), the same as
// tapping "Add to cart": measurements come later, and a suit already in the
// cart is updated in place, never copied. Only while the design on screen is
// still the one drawn, and never while the admin edits a customer's order.
function autoAddPreviewToCart(preview) {
  try {
    if (!currentUser || adminEditState) return;
    if (!preview || preview.spec !== currentDesignSpec() || preview.photo !== jacketDesigner.getLiningPhoto()) return;
    addToCartMeasureLater();
  } catch (e) {
    console.warn("Couldn't add the drawn suit to the cart", e);
  }
}

// Admin Cancel (button or page refresh): tell the server to stop drawing
// more rounds for this preview. Pictures already being drawn still cost.
function cancelPreviewOnServer(id) {
  if (!id) return;
  callSuitImageFn({ preview_cancel: id }).catch(() => {});
}

// The finished preview for the suit being committed to the cart, if the
// customer drew one and hasn't changed the design since.
function currentDesignPreviewId() {
  return designPreview && designPreview.status === "done" && designPreview.spec === currentDesignSpec() && designPreview.photo === jacketDesigner.getLiningPhoto() ? designPreview.id : null;
}

// The finished suit on the homepage's "order received" note.
async function renderSuitPreview(suits) {
  const box = document.getElementById("suitPreview");
  if (!box || !suits.length) return;
  box.hidden = true;
  box.innerHTML = "";
  if (!(await suitImagesReady())) return;
  const head = document.createElement("div");
  head.className = "suit-preview-head";
  head.innerHTML = "<h3>Your finished suit</h3><p>A picture of your suit with the fabric, buttons, lining and thread you chose.</p>";
  box.appendChild(head);
  box.hidden = false;
  for (const suit of suits) {
    const ids = { order_id: suit.orderId, suit_number: suit.suitNumber };
    const ui = buildSuitImageCard(suit.label);
    box.appendChild(ui.card);
    const startDrawing = async () => {
      ui.working(suit.jacketOnly ? "jacket" : suit.pantsOnly ? "pants" : "full");
      if (SUIT_IMAGES_PAUSED) return;
      try {
        const start = await callSuitImageFn(ids);
        if (start.data && start.data.status === "done" && start.data.image_url) return ui.showImage(start.data.image_url);
        if (start.status === 401) {
          ui.fail("", true);
          ui.btn.textContent = isVestOnlyType(currentSuitType) ? "Generate My Vest" : "Generate My Suit";
          return requireSignIn(ui.btn, SUIT_IMAGE_SIGN_IN, startDrawing);
        }
        if (!start.ok && start.status !== 202) return ui.fail(SUIT_IMAGE_MESSAGES.start, true);
        const r = await pollSuitImage(Object.assign({ check: true }, ids));
        if (r.status === "done") ui.showImage(r.url);
        else ui.fail(SUIT_IMAGE_MESSAGES[r.status] || SUIT_IMAGE_MESSAGES.failed, true);
      } catch (e) {
        console.error(e);
        ui.fail(SUIT_IMAGE_MESSAGES.network, true);
      }
    };
    ui.btn.addEventListener("click", () => requireSignIn(ui.btn, SUIT_IMAGE_SIGN_IN, startDrawing));
    // A picture drawn before ordering is copied onto the order, no redraw.
    try {
      if (suit.previewId) await callSuitImageFn(Object.assign({ attach: suit.previewId }, ids));
      const check = await callSuitImageFn(Object.assign({ check: true }, ids));
      if (check.data && check.data.status === "done" && check.data.image_url) ui.showImage(check.data.image_url);
    } catch (e) {
      console.error(e);
    }
  }
}

// The column name from a Supabase "unknown column" error, or null.
// PostgREST says "Could not find the 'x' column of 'orders' in the schema
// cache"; Postgres says "column orders.x does not exist" / "column \"x\" of
// relation \"orders\" does not exist".
function missingOrderColumn(error) {
  const msg = (error && error.message) || "";
  const m =
    msg.match(/Could not find the '([^']+)' column/i) ||
    msg.match(/column (?:orders\.)?"?([a-z0-9_]+)"? (?:of relation "?orders"? )?does not exist/i);
  return m ? m[1] : null;
}

async function finalizeOrder(input, opts) {
  const remake = (opts && opts.remake) || null;
  const adminNoPayment = !!(opts && opts.adminNoPayment) || !!remake;
  // Stripe on: save the order as "awaiting payment", then send the customer
  // to Stripe. The email and "order received" note wait until Stripe sends
  // them back paid (see handleStripeReturn). The QA bar's skip button and
  // admin orders never go to Stripe.
  const payWithStripe = STRIPE_ENABLED && !adminNoPayment && !(opts && opts.skipPayment);
  const { customerName, customerPhone, customerEmail, address1, address2, city, state, zip, country } = input;

  const orderId =
    typeof crypto !== "undefined" && crypto.randomUUID ? crypto.randomUUID() : "order_" + Date.now();

  // Upload any customer lining photos first (Supabase Storage bucket
  // "lining-photos", see add_lining_photo_bucket.sql). A failed upload never
  // blocks the order -- the order text says the photo is missing instead.
  const liningPhotoUrls = await uploadLiningPhotos(orderId);

  const rows = cartItems.map((item, i) => {
    const row = suitSpecRow(item, i, cartItems.length, customerName, liningPhotoUrls[i]);
    row.customer_name = customerName;
    row.customer_phone = customerPhone;
    row.customer_email = customerEmail;
    row.shipping_address_line1 = address1;
    row.shipping_address_line2 = address2;
    row.shipping_city = city;
    row.shipping_state = state;
    row.shipping_zip = zip;
    row.shipping_country = country;
    row.fulfillment = input.fulfillment === "pickup" ? "pickup" : "ship";
    row.order_id = orderId;
    // null for a guest checkout -- see add_customer_profiles_migration.sql.
    // Lets a signed-in customer's past orders be looked back up later
    // without changing anything about how a guest order is saved.
    row.user_id = currentUser ? currentUser.id : null;
    row.item_price_usd = itemPriceUsd(item);
    row.alteration_protection = !!input.alterationProtection;
    // Which storefront it came from (brand.js); admin shows it on every order.
    row.brand = SITE_BRAND.id;
    row.alteration_protection_usd = input.alterationProtection ? protectionPriceUsd() : 0;
    if (adminNoPayment) row.admin_no_payment = true;
    else if (payWithStripe) row.payment_status = "awaiting_payment";
    // A remake is on the shop: no price, no Alteration Protection charge.
    if (remake) {
      row.item_price_usd = 0;
      row.alteration_protection_usd = 0;
    }
    // The code only; the stripe-checkout function works out the discount.
    if (payWithStripe && appliedPromo) row.promo_code = appliedPromo.code;
    return row;
  });

  const clientFormText = buildAllSuitsOrderSummaryText(customerName);
  const shippingBlock =
    input.fulfillment === "pickup"
      ? "IN-STORE PICKUP (no shipping, no tax)\n" + customerName
      : buildShippingBlock(customerName, { address1, address2, city, state, zip, country });
  const fullMessage = shippingBlock + "\n\n" + clientFormText;
  const contactBlock = buildContactBlock(customerPhone, customerEmail);
  const protectionLine = input.alterationProtection && PRICES_HIDDEN
    ? "ALTERATION PROTECTION: YES -- three free alterations" + (rows.length > 1 ? " each" : "")
    : input.alterationProtection
    ? "ALTERATION PROTECTION: YES -- " + usd(protectionPriceUsd() * rows.length) + (rows.length > 1 ? " (" + usd(protectionPriceUsd()) + " x " + rows.length + ")" : "") + ", three free alterations" + (rows.length > 1 ? " each" : "")
    : "ALTERATION PROTECTION: NO -- customer declined (alterations at their cost, no responsibility for bad measurements)";
  const emailMessage = (remake ? "REMAKE of " + remake.name + "'s suit" + (remake.factoryNo ? " " + remake.factoryNo : "") + " with updated measurements -- no payment\n\n" : "") +
    (adminNoPayment && !remake ? "ADMIN ORDER -- PLACED WITHOUT PAYMENT\n\n" : "") +
    (SITE_BRAND.id !== "scott" ? SITE_BRAND.name.toUpperCase() + " ORDER" + (SITE_BRAND.payments === false ? " -- REQUEST, NO PAYMENT" : "") + "\n\n" : "") + contactBlock + "\n\n" + protectionLine + "\n\n" + fullMessage;

  submitBtn.disabled = true;
  submitBtn.textContent = "Saving...";

  try {
    const client = getSupabase();
    visualSpecSaved = true;
    let toSave = rows;
    let { error } = await client.from("orders").insert(toSave);
    // A new designer option whose column hasn't been added to the database
    // yet (see supabase/sql/) makes the whole insert fail. Never lose a real
    // order over that: drop the unknown column and retry. Every choice is
    // still in client_form_text, so nothing the shop needs is lost.
    for (let tries = 0; error && tries < 20; tries++) {
      const col = missingOrderColumn(error);
      // Never quietly save an admin order as a normal one.
      if (!col || !(col in toSave[0]) || col === "admin_no_payment") break;
      console.warn("orders." + col + " column missing; saving order without it. Run the SQL in supabase/sql/.");
      if (col === "visual_spec") visualSpecSaved = false;
      toSave = toSave.map((r) => {
        const copy = Object.assign({}, r);
        delete copy[col];
        return copy;
      });
      ({ error } = await client.from("orders").insert(toSave));
    }
    if (error) {
      console.error("Failed to save order:", error);
      alert("Something went wrong saving your order:\n\n" + error.message);
      return false;
    }
  } catch (err) {
    console.error(err);
    alert(err.message);
    return false;
  } finally {
    submitBtn.disabled = false;
    updateOrderSummaryUI();
  }

  // Remake: the new order moves onto the client's account and takes the old
  // suit's picture; their saved measurements become the ones just ordered.
  if (remake) await finishRemakeOnServer(orderId, remake);

  const subject =
    (remake ? "[REMAKE" + (remake.factoryNo ? " of " + remake.factoryNo : "") + ", NO PAYMENT] " : adminNoPayment ? "[ADMIN, NO PAYMENT] " : "") +
    "New " + SITE_BRAND.name + " order \u2014 " +
    customerName +
    (cartItems.length > 1 ? " (" + cartItems.length + " suits)" : "");
  const previewItems = visualSpecSaved
    ? rows.map((r, i) => ({ orderId: r.order_id, suitNumber: r.suit_number, previewId: (cartItems[i] && cartItems[i].previewId) || null, jacketOnly: r.suit_type === "jacket_only", pantsOnly: r.suit_type === "pants_only", label: (rows.length > 1 ? "Suit " + (i + 1) + " \u2014 " : "") + (r.suit_type === "jacket_only" ? "Jacket Only" : r.suit_type === "three_piece" ? "Three-Piece Suit" : "Full Suit") }))
      // Pants on their own get no picture.
      .filter((p, i) => rows[i].suit_type !== "pants_only")
    : null;

  if (payWithStripe) {
    return startStripeCheckout(orderId, { subject, customerEmail, emailMessage, previewItems, promoCode: rows[0].promo_code || "" });
  }

  await sendOrderEmail(subject, customerEmail, emailMessage);
  finishOrder(previewItems, PAYPAL_ENABLED && !adminNoPayment);
  return true;
}

// Best-effort: email the order summary + shipping details. This
// never blocks the order -- the order is already saved in Supabase
// (including the full text, in client_form_text) even if the email fails
// or isn't configured yet.
async function sendOrderEmail(subject, customerEmail, message) {
  if (typeof CLIENT_FORM_EMAIL_ENDPOINT === "undefined" || !CLIENT_FORM_EMAIL_ENDPOINT) return;
  try {
    await fetch(CLIENT_FORM_EMAIL_ENDPOINT, {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify({
        _subject: subject,
        // "email" is a Formspree special field -- it sets the customer's
        // address as the notification email's Reply-To, so replying to
        // the order email goes straight to them.
        email: customerEmail,
        message,
      }),
    });
  } catch (emailErr) {
    console.error("Failed to email the order summary (order was still saved):", emailErr);
  }
}

// The order is saved (and paid, when payment is on): show it in Past
// Orders, show the finished suit's picture, and take the customer back to
// the homepage with an "order received" note at the top.
//
// The full garment spec + shipping address (the order summary text) is
// deliberately NOT shown to the customer -- it's on every order row in
// Supabase (client_form_text) and in the notification email.
function finishOrder(previewItems, paid, discountUsd) {
  if (currentUser) loadOrderHistory();
  // Ordered suits leave the wishlist (Daniel, 2026-11-13). Read before
  // returnHomeAfterOrder() clears the cart.
  try { removeOrderedFromWishlist(cartItems); } catch (e) { console.warn(e); }
  // Read before returnHomeAfterOrder() clears the cart.
  const measureLater = pendingMeasureIndexes().length > 0;
  // Built from the cart before returnHomeAfterOrder() clears it.
  if (previewItems) renderSuitPreview(previewItems);
  if (window.resetPromoCode) window.resetPromoCode();
  returnHomeAfterOrder(
    (discountUsd > 0 ? "Your promo code saved you $" + discountUsd.toFixed(2) + ". " : "") +
    (paid
      ? "We've received your payment and recorded your suit selections" + (measureLater ? "" : ", measurements,") + " and shipping details. We'll be in touch to confirm the final details before production begins."
      : "We've recorded your suit selections" + (measureLater ? "" : ", measurements,") + " and shipping details. We'll be in touch to confirm the final details before production begins.") +
    (measureLater ? " Next, add your measurements under My Orders in My Account. We start making your suit once we have them." : "") +
      (currentUser && !measureLater ? " You can see this order any time under My Orders in My Account." : "")
  );
}

// ---------------------------------------------------------------------------
// Stripe checkout (STRIPE_CHECKOUT_ENABLED in config.js). The order is
// already saved as "awaiting payment"; the stripe-checkout edge function
// prices it from the saved order and returns Stripe's checkout page. What
// the "order received" step needs afterwards is kept in this tab
// (sessionStorage) for the trip to Stripe and back, next to the draft.
// ---------------------------------------------------------------------------
const STRIPE_FN_URL = typeof SUPABASE_URL !== "undefined" && SUPABASE_URL ? SUPABASE_URL + "/functions/v1/stripe-checkout" : "";
const STRIPE_PENDING_KEY = "scottSuitsStripePending";

async function callStripeFn(body) {
  const res = await fetch(STRIPE_FN_URL, {
    method: "POST",
    headers: { "Content-Type": "application/json", apikey: SUPABASE_ANON_KEY },
    body: JSON.stringify(body),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || "Payment error " + res.status);
  return data;
}

async function startStripeCheckout(orderId, pending) {
  submitBtn.disabled = true;
  submitBtn.textContent = "Opening secure checkout...";
  try {
    saveDraft();
    try {
      sessionStorage.setItem(STRIPE_PENDING_KEY, JSON.stringify(Object.assign({ orderId }, pending)));
    } catch (e) {
      // Without it the order is still saved and paid; only the email and
      // picture on return are skipped.
    }
    const r = await callStripeFn({ action: "create", order_id: orderId });
    // Paid in person (cash or Zelle code): already marked paid, no Stripe.
    if (r.paid && r.paid_outside) {
      try {
        sessionStorage.removeItem(STRIPE_PENDING_KEY);
      } catch (e) {
        // ignore
      }
      await sendOrderEmail("[PAID IN PERSON] " + pending.subject, pending.customerEmail, "PAID IN PERSON (CASH OR ZELLE) $" + Number(r.amount || 0).toFixed(2) + ", CODE " + (pending.promoCode || "") + "\n\n" + pending.emailMessage);
      finishOrder(pending.previewItems, true, 0);
      return true;
    }
    const url = r.url;
    if (!url) throw new Error("no checkout page came back");
    window.location.href = url;
    return true;
  } catch (err) {
    console.error(err);
    // Don't leave an unpaid copy behind; trying again saves a fresh one.
    callStripeFn({ action: "cancel", order_id: orderId }).catch(() => {});
    try {
      sessionStorage.removeItem(STRIPE_PENDING_KEY);
    } catch (e) {
      // ignore
    }
    alert("We couldn't open the payment page, so your order wasn't placed. Please try again in a moment.\n\n" + (err.message || err));
    submitBtn.disabled = false;
    updateOrderSummaryUI();
    return false;
  }
}

// Runs once at page load, after restoreDraft(): Stripe sends the customer
// back with ?stripe_return=1&session_id=... (paid) or ?stripe_cancelled=1.
async function handleStripeReturn() {
  const params = new URLSearchParams(window.location.search);
  const sessionId = params.get("session_id");
  const returned = params.get("stripe_return") === "1" && sessionId;
  const cancelledOrder = params.get("stripe_cancelled") === "1" ? params.get("order") : null;
  if (!returned && !cancelledOrder) return;
  // Strip the query right away so a refresh never repeats this.
  window.history.replaceState(null, "", window.location.pathname + window.location.hash);

  let pending = null;
  try {
    pending = JSON.parse(sessionStorage.getItem(STRIPE_PENDING_KEY) || "null");
    sessionStorage.removeItem(STRIPE_PENDING_KEY);
  } catch (e) {
    pending = null;
  }

  if (cancelledOrder) {
    try {
      const r = await callStripeFn({ action: "cancel", order_id: cancelledOrder });
      if (r.paid) return stripePaid(r, pending);
    } catch (e) {
      console.error(e);
    }
    alert("Payment was cancelled, so your order wasn't placed and you weren't charged. Everything you entered is still here.");
    return;
  }

  try {
    const r = await callStripeFn({ action: "verify", session_id: sessionId });
    if (r.paid) return stripePaid(r, pending);
    alert("Stripe hasn't confirmed your payment yet. If you were charged, please contact us and we'll sort it out right away.");
  } catch (e) {
    console.error(e);
    alert("We couldn't confirm your payment just now. If you were charged, please contact us and we'll sort it out right away.\n\n" + (e.message || e));
  }
}

async function stripePaid(r, pending) {
  if (pending && pending.orderId === r.order_id) {
    const parts = [];
    if (Number(r.shipping)) parts.push("shipping $" + Number(r.shipping).toFixed(2));
    if (Number(r.tax)) parts.push("tax $" + Number(r.tax).toFixed(2));
    const promo = Number(r.discount) ? "PROMO CODE " + (pending.promoCode || "") + ": -$" + Number(r.discount).toFixed(2) + "\n" : "";
    const paidLine = "PAID $" + Number(r.amount || 0).toFixed(2) + " BY STRIPE" + (parts.length ? " (incl. " + parts.join(", ") + ")" : "") + "\n" + promo + "\n";
    await sendOrderEmail("[PAID] " + pending.subject, pending.customerEmail, paidLine + pending.emailMessage);
    finishOrder(pending.previewItems, true, Number(r.discount));
  } else {
    finishOrder(null, true, Number(r.discount));
  }
}

// Once someone is sent back here from PayPal (paid or cancelled), this picks
// up right where buildPayPalCheckoutUrl() left off -- see the comment there.
// Runs once at page load, alongside restoreDraft().
function handlePayPalReturn() {
  const params = new URLSearchParams(window.location.search);
  const returned = params.get("paypal_return") === "1";
  const cancelled = params.get("paypal_cancelled") === "1";
  if (!returned && !cancelled) return;

  // Strip the query param right away so refreshing or navigating back never
  // re-triggers this.
  window.history.replaceState(null, "", window.location.pathname + window.location.hash);

  if (cancelled) {
    alert("Payment was cancelled -- your order wasn't submitted. Everything you entered is still here.");
    return;
  }

  // returned === true: the draft (restored just before this runs) should
  // have every field filled in from right before the PayPal redirect, so
  // this re-validates and finalizes automatically -- no extra click needed.
  const input = collectAndValidateOrderInput();
  if (!input) {
    alert("It looks like you've paid, but we couldn't find your order details in this browser to finish submitting it. Please contact us with your PayPal receipt so we can complete your order manually.");
    return;
  }
  finalizeOrder(input, { skipPayment: true });
}

submitBtn.addEventListener("click", async () => {
  if (adminEditState) return saveAdminOrderEdit();
  if (adminRemakeState) return placeAdminRemake();
  const input = collectAndValidateOrderInput(() => submitBtn.click());
  if (!input) return;

  if (!PAYPAL_ENABLED || STRIPE_ENABLED) {
    await finalizeOrder(input);
    return;
  }

  // Payment required before the order saves -- persist everything now so it
  // survives the round trip to PayPal and back (see buildPayPalCheckoutUrl).
  saveDraft();
  window.location.href = buildPayPalCheckoutUrl();
});


// Admin only: saves the order exactly like Submit Order, never sending them
// to PayPal, and marks it admin_no_payment.
const adminNoPayBtn = document.getElementById("adminNoPayBtn");
if (adminNoPayBtn) {
  adminNoPayBtn.addEventListener("click", async () => {
    if (!currentIsAdmin || adminEditState) return;
    if (adminClientDesign) return clientDesignNoCheckout();
    if (adminRemakeState) return placeAdminRemake();
    const input = collectAndValidateOrderInput(() => adminNoPayBtn.click());
    if (!input) return;
    adminNoPayBtn.disabled = true;
    try {
      await finalizeOrder(input, { adminNoPayment: true });
    } finally {
      adminNoPayBtn.disabled = false;
    }
  });
}

// ---------------------------------------------------------------------------
// Remembers where someone was in the order flow (including every selection,
// measurement, and personal/shipping field) in this tab, so refreshing the
// page picks up right where they left off instead of starting over. Kept in
// sessionStorage, not localStorage: a brand-new tab or window opens the site
// fresh instead of inheriting another tab's design. Cleared automatically
// once an order is submitted.
// ---------------------------------------------------------------------------
const DRAFT_STORAGE_KEY = "scottSuitsDraftOrder";
// The tailor-route copy of the draft (localStorage, kept 60 days).
const TAILOR_RESUME_KEY = "scottSuitsTailorResume";
// Measurements taken from the home page's "Get measured first" (60 days).
const MEASURE_FIRST_KEY = "scottSuitsMeasureFirst";
const MEASURE_FIRST_DAYS = 60;
function readMeasureFirst() {
  try {
    const saved = JSON.parse(localStorage.getItem(MEASURE_FIRST_KEY) || "null");
    if (!saved) return null;
    if (Date.now() - (saved.savedAt || 0) > MEASURE_FIRST_DAYS * 24 * 3600 * 1000) {
      localStorage.removeItem(MEASURE_FIRST_KEY);
      return null;
    }
    return saved;
  } catch (e) {
    return null;
  }
}
function hasMeasureFirst() {
  return !!readMeasureFirst();
}
// Every measurement field with a value, plus the mode (finished/body).
function saveMeasureFirst(toProfile) {
  const values = {};
  MEASUREMENTS.forEach((m) => {
    const el = document.getElementById("m_" + m.id);
    if (el && el.value !== "") values[m.id] = el.value;
  });
  const hasValues = Object.keys(values).length > 0;
  Object.assign(values, measureExtras());
  try {
    if (hasValues || measuredBy) {
      localStorage.setItem(MEASURE_FIRST_KEY, JSON.stringify({ savedAt: Date.now(), values: values, measuredBy: measuredBy || null }));
    }
  } catch (e) {
    // storage unavailable: they stay filled in for this visit only
  }
  if (toProfile && hasValues && currentUser) saveProfileMeasurements(values);
  updateMeasureFirstBtn();
}
// A new visit with no design of its own gets the measurements back.
function applyMeasureFirst() {
  const saved = readMeasureFirst();
  if (!saved) return;
  const anyFilled = activeMeasurements().some((m) => {
    const el = document.getElementById("m_" + m.id);
    return el && el.value !== "";
  });
  if (anyFilled) return;
  const values = saved.values || {};
  applyMeasureExtras(values);
  MEASUREMENTS.forEach((m) => {
    const el = document.getElementById("m_" + m.id);
    if (el && values[m.id] !== undefined && values[m.id] !== null) el.value = values[m.id];
  });
  if (!measuredBy && saved.measuredBy) measuredBy = saved.measuredBy;
  if (typeof refreshMeasHub === "function") refreshMeasHub();
}
// The home page button says where they are: not started, waiting on the
// tailor's numbers, or done.
function updateMeasureFirstBtn() {
  const saved = readMeasureFirst();
  const vals = (saved && saved.values) || {};
  const any = MEASUREMENTS.some((m) => vals[m.id] !== undefined && vals[m.id] !== "");
  const label = any ? "Review my measurements" : saved && saved.measuredBy ? "Enter my tailor's numbers" : "Get measured first";
  const fromPrice = document.getElementById("heroPriceFrom");
  if (fromPrice) fromPrice.textContent = "Suits from " + usd(FABRIC_PRICE_TIERS[0].suitUsd);
  const btn = document.getElementById("heroMeasureFirstBtn");
  if (btn) {
    const txt = btn.querySelector(".hero-measure-label");
    if (txt) txt.textContent = label;
  }
}
// Getting measured first needs an account (Daniel, 2026-11-10): a guest
// gets the sign-up box first and the wizard opens once they're signed in.
// The wish is kept in localStorage for an hour so it survives Continue with
// Google (leaves the page) and the confirm-your-email link.
const MEASURE_FIRST_SIGNIN_KEY = "scottSuitsMeasureFirstSignIn";
let measureFirstAwaitEmail = false;
function measureFirstSignInWanted() {
  try {
    const t = Number(localStorage.getItem(MEASURE_FIRST_SIGNIN_KEY) || 0);
    return t > 0 && Date.now() - t < 60 * 60 * 1000;
  } catch (e) {
    return false;
  }
}
function clearMeasureFirstSignIn() {
  measureFirstAwaitEmail = false;
  try {
    localStorage.removeItem(MEASURE_FIRST_SIGNIN_KEY);
  } catch (e) {
    // storage unavailable
  }
}
function getMeasuredFirst() {
  if (typeof openMeasureFirst !== "function") return;
  if (currentUser || !isSupabaseConfigured()) return openMeasureFirst();
  try {
    localStorage.setItem(MEASURE_FIRST_SIGNIN_KEY, String(Date.now()));
  } catch (e) {
    // storage unavailable: email/password sign-up still continues in place
  }
  requireSignIn(
    document.getElementById("heroMeasureFirstBtn"),
    "Create an account to get measured. Your measurements are saved for every suit.",
    () => {
      clearMeasureFirstSignIn();
      openMeasureFirst();
    }
  );
  if (showSignupTabBtn) showSignupTabBtn.click();
  // "An account is optional" doesn't fit here; it comes back on close.
  const guestNote = document.querySelector(".acc-guest-note");
  if (guestNote) guestNote.hidden = true;
}
window.getMeasuredFirst = getMeasuredFirst;
// A new tab with no draft of its own picks up a customer who chose a tailor
// and left to get measured: their suit comes back on the Measurements step.
function resumeTailorDraft() {
  try {
    if (sessionStorage.getItem(DRAFT_STORAGE_KEY)) return;
    const saved = JSON.parse(localStorage.getItem(TAILOR_RESUME_KEY) || "null");
    if (!saved || !saved.draft) return;
    if (Date.now() - (saved.savedAt || 0) > 60 * 24 * 3600 * 1000) {
      localStorage.removeItem(TAILOR_RESUME_KEY);
      return;
    }
    const draft = saved.draft;
    if (draft.step !== "personalInfoSection") draft.step = "measurementsSection";
    sessionStorage.setItem(DRAFT_STORAGE_KEY, JSON.stringify(draft));
  } catch (e) {
    // storage unavailable: start fresh as usual
  }
}

// Drafts used to live in localStorage (shared by every tab); drop any copy
// left over from then so it can't linger in the browser.
try {
  localStorage.removeItem(DRAFT_STORAGE_KEY);
  localStorage.removeItem(DRAFT_STORAGE_KEY + "_photos");
} catch (e) {
  // ignore
}

// AUTOSAVE for the measurements flow (Daniel, 2026-11-10). The draft above
// lives in this tab only (sessionStorage), so a closed tab lost every typed
// number. Now the numbers are also kept on this phone (localStorage, 60
// days, given back to a visit that has none of its own), and a signed-in
// customer's go to their account a moment after typing stops. Never for
// the admin's own account or while the admin edits a customer's order.
const MEAS_BACKUP_KEY = "scottSuitsMeasBackup";
let measBackupReady = false; // nothing is written until the page has read it back
let measProfileTimer = null;
function keepMeasBackup() {
  if (!measBackupReady) return;
  const values = currentMeasValues();
  try {
    if (MEASUREMENTS.some((m) => values[m.id] !== undefined)) {
      localStorage.setItem(MEAS_BACKUP_KEY, JSON.stringify({ savedAt: Date.now(), values: values, measuredBy: measuredBy || null }));
    } else {
      localStorage.removeItem(MEAS_BACKUP_KEY);
    }
  } catch (e) {
    // storage unavailable
  }
  scheduleMeasProfileSave();
}
function applyMeasBackup() {
  measBackupReady = true;
  let saved = null;
  try {
    saved = JSON.parse(localStorage.getItem(MEAS_BACKUP_KEY) || "null");
  } catch (e) {
    saved = null;
  }
  if (!saved || !saved.values) return;
  if (Date.now() - (saved.savedAt || 0) > 60 * 24 * 3600 * 1000) {
    try { localStorage.removeItem(MEAS_BACKUP_KEY); } catch (e) { /* ignore */ }
    return;
  }
  const anyFilled = MEASUREMENTS.some((m) => {
    const el = document.getElementById("m_" + m.id);
    return el && el.value !== "";
  });
  if (anyFilled) return;
  applyMeasureExtras(saved.values);
  MEASUREMENTS.forEach((m) => {
    const el = document.getElementById("m_" + m.id);
    if (el && saved.values[m.id] !== undefined && saved.values[m.id] !== null) el.value = saved.values[m.id];
  });
  if (!measuredBy && saved.measuredBy) measuredBy = saved.measuredBy;
  if (typeof refreshMeasHub === "function") refreshMeasHub();
}
function clearMeasBackup() {
  clearTimeout(measProfileTimer);
  measProfileTimer = null;
  try {
    localStorage.removeItem(MEAS_BACKUP_KEY);
  } catch (e) {
    // ignore
  }
}
function measProfileSaveAllowed() {
  return !!(currentUser && !currentIsAdmin && !adminActingForOther() &&
    (!saveMeasurementsToProfileCheckbox || saveMeasurementsToProfileCheckbox.checked));
}
// The small "Saved ..." line on the At the tailor page (Daniel, 2026-11-10:
// numbers typed there go to the account automatically, and the customer
// should see that they did).
var measAutosaveNoteEl = null;
function setMeasAutosaveNote(text, state) {
  const n = measAutosaveNoteEl;
  if (!n || !n.isConnected) return;
  n.textContent = text || "";
  n.hidden = !text;
  n.dataset.state = state || "";
}
function measAutosaveIdleNote() {
  if (measProfileSaveAllowed()) return "Numbers typed here save to your account automatically.";
  if (currentUser) return "Numbers typed here are saved on this phone for 60 days.";
  return "Numbers typed here are saved on this phone for 60 days. Sign in to keep them in your account.";
}
function scheduleMeasProfileSave() {
  if (!measProfileSaveAllowed()) {
    if (measAutosaveNoteEl && measAutosaveNoteEl.isConnected) setMeasAutosaveNote(measAutosaveIdleNote().replace("Numbers typed here are saved", "Saved"), "ok");
    return;
  }
  clearTimeout(measProfileTimer);
  setMeasAutosaveNote("Saving\u2026", "busy");
  measProfileTimer = setTimeout(flushMeasProfileSave, 1200);
}
async function flushMeasProfileSave() {
  clearTimeout(measProfileTimer);
  measProfileTimer = null;
  if (!measProfileSaveAllowed()) return;
  const values = currentMeasValues();
  let any = false;
  const off = [];
  const getAll = measureValuesGetter(Object.assign({}, values));
  MEASUREMENTS.forEach((m) => {
    if (values[m.id] === undefined) return;
    const val = parseFloat(values[m.id]);
    if (isNaN(val) || val <= 0 || !measureHardOk(m, val, getAll)) {
      if (!isNaN(val) && val > 0) off.push(m.id === "back_jacket" ? "Jacket Length" : m.label);
      delete values[m.id];
    } else {
      values[m.id] = val;
      any = true;
    }
  });
  if (!any) {
    setMeasAutosaveNote(off.length ? "Check " + off.join(", ") + ". That number looks off, so it's kept on this phone only." : "", "warn");
    return;
  }
  const ok = await saveProfileMeasurements(values);
  if (!ok) setMeasAutosaveNote("Not saved to your account yet (kept on this phone). Check your connection.", "warn");
  else if (off.length) setMeasAutosaveNote("Saved to your account, except " + off.join(", ") + ". That number looks off.", "warn");
  else setMeasAutosaveNote("\u2713 Saved to your account automatically.", "ok");
}
// Leaving the page or switching apps saves right away.
function flushMeasAutosaves() {
  if (measProfileTimer) flushMeasProfileSave();
  if (profileMeasSaveTimer) autosaveProfileMeasurements();
}
window.addEventListener("pagehide", flushMeasAutosaves);
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "hidden") flushMeasAutosaves();
});

function saveDraft() {
  keepMeasBackup();
  if (typeof refreshMeasHub === "function" && !measWizOpen) refreshMeasHub();
  if (measureFirstPending) {
    saveMeasureFirst(false);
    return;
  }
  if (hasMeasureFirst()) saveMeasureFirst(false);
  try {
    const measurements = {};
    activeMeasurements().forEach((m) => {
      const el = document.getElementById("m_" + m.id);
      if (el && el.value !== "") measurements[m.id] = el.value;
    });
    Object.assign(measurements, measureExtras());
    const activeStepEl = document.querySelector(".step.active");
    const draft = {
      step: activeStepEl ? activeStepEl.id : "designer",
      furthestStep: ALL_STEPS[furthestStepIndex] ? ALL_STEPS[furthestStepIndex].id : "",
      suitType: currentSuitType,
      level: currentLevel,
      jacket: jacketDesigner.getSelections(),
      pants: pantsDesigner.getSelections(),
      vest: vestDesigner.getSelections(),
      jacketTexts: jacketDesigner.getTexts(),
      pantsTexts: pantsDesigner.getTexts(),
      measurements: measurements,
      bodyScan: window.__bodyScan || null,
      measuredBy: measuredBy || null,
      customerName: customerNameInput.value,
      customerPhone: customerPhoneInput.value,
      customerEmail: customerEmailInput.value,
      shippingAddress1: shippingAddress1Input.value,
      shippingAddress2: shippingAddress2Input.value,
      shippingCity: shippingCityInput.value,
      shippingState: shippingStateInput.value,
      shippingZip: shippingZipInput.value,
      shippingCountry: shippingCountryInput.value,
      fulfillment: fulfillmentChoice(),
      alterationProtection: alterationChoice(),
      // Photos are big, so they are kept out of the draft itself (below).
      cart: cartItems.map((it) => { const c = Object.assign({}, it); delete c.liningPhoto; return c; }),
      pendingCommitIndex: pendingCommitIndex,
      editingCartIndex: editingCartIndex,
      // Adding measurements to an order already placed (My Account).
      orderMeasureTarget: orderMeasureTarget || null,
      // The suit picture already drawn (or still drawing) for this design,
      // so a reload shows that same picture instead of offering a new one.
      // The lining photo itself is saved with the photos below.
      designPreview: designPreview && designPreview.status !== "failed"
        ? { spec: designPreview.spec, hasPhoto: !!designPreview.photo, id: designPreview.id, status: designPreview.status, url: designPreview.url, prev: designPreview.prev || null }
        : null,
    };
    sessionStorage.setItem(DRAFT_STORAGE_KEY, JSON.stringify(draft));
    // Someone going to a tailor leaves the site and comes back later, often
    // in a new tab, which normally starts fresh. So while a tailor is chosen,
    // a copy of the draft is also kept in localStorage (see resumeTailorDraft).
    try {
      if (measuredBy || cartItems.some((it) => it && it.measuredBy)) localStorage.setItem(TAILOR_RESUME_KEY, JSON.stringify({ savedAt: Date.now(), draft }));
      else localStorage.removeItem(TAILOR_RESUME_KEY);
    } catch (e2) {
      // not fatal
    }
  } catch (e) {
    // sessionStorage can be unavailable (private browsing, disabled storage, etc) -- not fatal.
  }
  // The customer's own lining photo(s) live under a separate key, so a photo
  // too big for the browser's storage quota can never cost the rest of the
  // draft. Failure just means the photo has to be re-added after a reload.
  try {
    const photos = { jacket: jacketDesigner.getLiningPhoto(), cart: cartItems.map((it) => it.liningPhoto || null) };
    if (photos.jacket || photos.cart.some(Boolean)) sessionStorage.setItem(DRAFT_STORAGE_KEY + "_photos", JSON.stringify(photos));
    else sessionStorage.removeItem(DRAFT_STORAGE_KEY + "_photos");
  } catch (e) {
    // not fatal
  }
  updateProcessBar();
}

function clearDraft() {
  clearMeasBackup();
  try {
    localStorage.removeItem(TAILOR_RESUME_KEY);
    localStorage.removeItem(MEASURE_FIRST_KEY);
  } catch (e) {
    // ignore
  }
  try {
    sessionStorage.removeItem(DRAFT_STORAGE_KEY + "_photos");
  } catch (e) {
    // ignore
  }
  try {
    sessionStorage.removeItem(DRAFT_STORAGE_KEY);
  } catch (e) {
    // ignore
  }
}

function restoreDraft() {
  let draft = null;
  try {
    const raw = sessionStorage.getItem(DRAFT_STORAGE_KEY);
    if (raw) draft = JSON.parse(raw);
  } catch (e) {
    draft = null;
  }
  if (!draft) return false;

  if (Array.isArray(draft.cart)) cartItems = draft.cart;
  let draftPhotos = null;
  try {
    const rawPhotos = sessionStorage.getItem(DRAFT_STORAGE_KEY + "_photos");
    if (rawPhotos) draftPhotos = JSON.parse(rawPhotos);
  } catch (e) {
    draftPhotos = null;
  }
  if (draftPhotos && Array.isArray(draftPhotos.cart)) {
    cartItems.forEach((it, i) => { if (draftPhotos.cart[i]) it.liningPhoto = draftPhotos.cart[i]; });
  }
  if (draftPhotos && draftPhotos.jacket) jacketDesigner.setLiningPhoto(draftPhotos.jacket);
  if (draft.pendingCommitIndex !== undefined) pendingCommitIndex = draft.pendingCommitIndex;
  if (draft.editingCartIndex !== undefined && draft.editingCartIndex === pendingCommitIndex) editingCartIndex = draft.editingCartIndex;
  renderCartBar();
  updateOrderSummaryUI();

  // Applies the saved suit type BEFORE touching measurements below -- it's
  // what decides which measurement fields even exist in the DOM (see
  // applySuitType() -> renderMeasurementFields()). An older draft saved
  // before this feature existed has no suitType at all, so it falls back to
  // "full", matching exactly how every draft behaved before.
  applySuitType(draft.suitType || "full", draft.level);

  if (draft.jacketTexts) jacketDesigner.setTexts(draft.jacketTexts);
  if (draft.pantsTexts) pantsDesigner.setTexts(draft.pantsTexts);
  if (draft.jacket) jacketDesigner.setSelections(draft.jacket);
  if (draft.pants) pantsDesigner.setSelections(draft.pants);
  if (draft.vest) vestDesigner.setSelections(draft.vest);

  const dp = draft.designPreview;
  if (dp && dp.id && dp.spec) {
    designPreview = {
      spec: dp.spec,
      // A lining photo too big to save can't come back, so the picture
      // drawn with it no longer matches the design (it can be redrawn).
      photo: dp.hasPhoto ? jacketDesigner.getLiningPhoto() || "missing" : null,
      id: dp.id,
      status: dp.status === "done" && dp.url ? "done" : "pending",
      url: dp.url || null,
      prev: dp.prev && dp.prev.url ? dp.prev : null,
    };
    // Admin redraw: a refresh cancels it (Daniel, 2026-11-11). The previous
    // picture comes back; with none to go back to, the admin gets the
    // Generate button again. A customer's own drawing still resumes.
    if (designPreview.status === "pending" && (designPreview.prev || readCachedAdminId())) {
      cancelPreviewOnServer(designPreview.id);
    }
    if (designPreview.status === "pending") {
      if (designPreview.prev) {
        designPreview = { spec: designPreview.spec, photo: designPreview.photo, id: designPreview.prev.id, status: "done", url: designPreview.prev.url };
      } else if (readCachedAdminId()) {
        designPreview = null;
      }
    }
  }

  if (draft.bodyScan) window.__bodyScan = draft.bodyScan;
  if (draft.measuredBy) measuredBy = draft.measuredBy;
  if (draft.measurements) {
    applyMeasureExtras(draft.measurements);
    activeMeasurements().forEach((m) => {
      const el = document.getElementById("m_" + m.id);
      if (el && draft.measurements[m.id] !== undefined) el.value = draft.measurements[m.id];
    });
  }

  if (draft.customerName) customerNameInput.value = draft.customerName;
  if (draft.customerPhone) customerPhoneInput.value = formatUSPhoneNumber(draft.customerPhone);
  if (draft.customerEmail) customerEmailInput.value = draft.customerEmail;
  if (draft.shippingAddress1) shippingAddress1Input.value = draft.shippingAddress1;
  if (draft.shippingAddress2) shippingAddress2Input.value = draft.shippingAddress2;
  if (draft.shippingCity) shippingCityInput.value = draft.shippingCity;
  if (draft.shippingState) shippingStateInput.value = draft.shippingState;
  if (draft.shippingZip) shippingZipInput.value = draft.shippingZip;
  if (draft.shippingCountry) shippingCountryInput.value = draft.shippingCountry;
  if (draft.fulfillment) setFulfillmentChoice(draft.fulfillment);
  if (draft.alterationProtection) setAlterationChoice(draft.alterationProtection);

  if (draft.orderMeasureTarget && draft.orderMeasureTarget.orderId && draft.step === "measurementsSection") {
    orderMeasureTarget = draft.orderMeasureTarget;
    applyOrderMeasureMode();
  }

  // Never resume straight onto the confirmation screen -- that only happens
  // right after a real submission, which already clears the draft anyway.
  const stepId = draft.step && draft.step !== "confirmationSection" ? draft.step : "designer";
  const stepEl = document.getElementById(stepId);
  if (stepEl) {
    ALL_STEPS.forEach((el) => el.classList.remove("active"));
    stepEl.classList.add("active");
  }
  const furthestEl = draft.furthestStep ? document.getElementById(draft.furthestStep) : null;
  furthestStepIndex = Math.max(ALL_STEPS.indexOf(furthestEl), ALL_STEPS.indexOf(stepEl), 0);
  return true;
}

// Tracks whether the customer has actually begun designing -- clicked
// "Start Designing", picked any option directly, or (on a repeat visit)
// already has a saved draft with real progress. Before that, "Start
// Designing" is the way into the flow and there's nothing yet to reset, so
// "Start Over" would be meaningless. From the first real action onward,
// "Start Over" is the only nav action that still makes sense, so the two
// buttons are mutually exclusive rather than both showing at once. Start
// Over itself flips this back to false (see startOver()) -- clearing every
// selection puts the customer back at square one, so "Start Designing"
// should reappear as the way back in, same as a brand-new visit.
let hasStartedDesigning = false;

function updateNavActionButtons() {
  const startDesigningBtn = document.getElementById("startDesigningBtn");
  const startOverBtn = document.getElementById("startOverBtn");
  const heroStartDesigningBtn = document.getElementById("heroStartDesigningBtn");
  if (startDesigningBtn) startDesigningBtn.hidden = hasStartedDesigning;
  if (startOverBtn) startOverBtn.hidden = !hasStartedDesigning;
  // The hero's own "Start Designing" button is the same mutually-exclusive
  // swap as the nav's -- scrolled up to the hero from any real step (jacket,
  // pants, measurements...) this button used to just sit there always, which
  // read as an invitation to click it again mid-design. It has no "undo"
  // counterpart of its own (Start Over already lives in the nav, reachable
  // from anywhere), so it simply disappears once design has actually started
  // rather than swapping to something else.
  if (heroStartDesigningBtn) heroStartDesigningBtn.hidden = hasStartedDesigning;
  const heroMeasureFirstBtn = document.getElementById("heroMeasureFirstBtn");
  if (heroMeasureFirstBtn) heroMeasureFirstBtn.hidden = hasStartedDesigning;
}

function markDesignStarted() {
  measureFirstPending = false;
  if (hasStartedDesigning) return;
  hasStartedDesigning = true;
  document.body.classList.add("designing");
  updateNavActionButtons();
  hideOrderDoneNotice();
}

// Undoes markDesignStarted() -- used by startOver() to put the nav back to
// its brand-new-visit state (Start Designing showing, Start Over hidden)
// since clearing every selection means there's nothing left to "start over"
// from anymore.
function resetDesignStarted() {
  hasStartedDesigning = false;
  document.body.classList.remove("designing");
  updateNavActionButtons();
}

resumeTailorDraft();
const hadTabDraft = restoreDraft();
if (hadTabDraft) markDesignStarted();
else if (hasMeasureFirst()) measureFirstPending = true;
applyMeasureFirst();
// A tab with its own draft already has its numbers; only a fresh visit
// (closed tab, new tab) gets the phone copy back.
if (hadTabDraft) measBackupReady = true;
else applyMeasBackup();
updateMeasureFirstBtn();
handlePayPalReturn();
handleStripeReturn();
updateAdminEditUI();
updateClientDesignUI();
updateAdminRemakeUI();
updateNavActionButtons();
updateProcessBar();

// ---------------------------------------------------------------------------
// CART ON EVERY DEVICE (Daniel, 2026-11-10): a signed-in customer's cart is
// kept on their account (profiles.cart, supabase/sql/39_profile_cart.sql),
// so a suit added on the phone shows up on the PC and the other way round.
// Signed-out visitors keep the cart in this tab only, as before; signing in
// adds it to the account's cart. Each suit carries a cartId and savedAt.
// Merging: a suit only one side has is new there (kept) unless this tab had
// already seen it in the account (then it was removed somewhere: dropped);
// a suit both sides have keeps the newer copy. Never while the admin edits
// a customer's order, and not before this page has read its own draft back.
// ---------------------------------------------------------------------------
var CLOUD_CART_SYNC_KEY = "scottSuitsCartSync";
var CLOUD_CART_PHOTO_MAX = 1500000; // a bigger lining photo stays on this device
var cloudCartPageReady = false;
var cloudCartOff = false; // the account has no cart column yet
var cloudCartUserId = null; // whose account this tab last synced with
var cloudCartSyncedIds = [];
var cloudCartLastSig = null;
var cloudCartTimer = null;
var cloudCartBusy = false;
var cloudCartAgain = false;
var cloudCartLastPull = 0;
var cloudCartApplying = false;

function newCartId() {
  return "c" + Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
}
function ensureCartIds() {
  cartItems.forEach((it) => {
    if (!it) return;
    if (!it.cartId) it.cartId = newCartId();
    if (!it.savedAt) it.savedAt = Date.now();
  });
}
function readCloudCartSync() {
  try {
    const s = JSON.parse(sessionStorage.getItem(CLOUD_CART_SYNC_KEY) || "null");
    if (s && s.userId) {
      cloudCartUserId = s.userId;
      cloudCartSyncedIds = Array.isArray(s.ids) ? s.ids : [];
    }
  } catch (e) {
    // start fresh
  }
}
function writeCloudCartSync() {
  try {
    if (cloudCartUserId) sessionStorage.setItem(CLOUD_CART_SYNC_KEY, JSON.stringify({ userId: cloudCartUserId, ids: cloudCartSyncedIds }));
    else sessionStorage.removeItem(CLOUD_CART_SYNC_KEY);
  } catch (e) {
    // not fatal
  }
}
function cloudCartItem(it) {
  const c = Object.assign({}, it);
  if (c.liningPhoto && String(c.liningPhoto).length > CLOUD_CART_PHOTO_MAX) delete c.liningPhoto;
  return c;
}
function cloudCartSignature(items) {
  return JSON.stringify((items || []).map((it) => [it.cartId, it.savedAt]));
}
function cloudCartCanSync() {
  return cloudCartPageReady && !cloudCartOff && !!currentUser && !adminActingForOther() && isSupabaseConfigured();
}
// Any change to the cart (renderCartBar) saves it to the account shortly after.
function scheduleCloudCartSync(delay) {
  if (cloudCartApplying || !cloudCartCanSync()) return;
  ensureCartIds();
  if (delay !== 0 && cloudCartUserId === currentUser.id && cloudCartSignature(cartItems) === cloudCartLastSig) return;
  clearTimeout(cloudCartTimer);
  cloudCartTimer = setTimeout(syncCloudCart, delay === undefined ? 700 : delay);
}
function mergeCarts(local, remote, knownIds) {
  const known = new Set(knownIds || []);
  const remoteById = new Map();
  remote.forEach((it) => { if (it && it.cartId) remoteById.set(it.cartId, it); });
  const localIds = new Set(local.map((it) => it.cartId));
  const out = [];
  local.forEach((it) => {
    const r = remoteById.get(it.cartId);
    if (r) {
      // A lining photo too big for the account stays with this device's copy.
      const pick = (r.savedAt || 0) > (it.savedAt || 0) ? Object.assign({}, r) : it;
      if (!pick.liningPhoto && it.liningPhoto && (pick.savedAt || 0) === (it.savedAt || 0)) pick.liningPhoto = it.liningPhoto;
      out.push(pick);
    } else if (!known.has(it.cartId)) {
      out.push(it); // added here, not in the account yet
    } // else: removed on another device
  });
  remote.forEach((it) => {
    if (!it || !it.cartId || localIds.has(it.cartId)) return;
    if (!known.has(it.cartId)) out.push(Object.assign({}, it)); // added on another device
    // else: removed here
  });
  return out;
}
async function syncCloudCart() {
  clearTimeout(cloudCartTimer);
  cloudCartTimer = null;
  if (!cloudCartCanSync()) return;
  if (cloudCartBusy) {
    cloudCartAgain = true;
    return;
  }
  cloudCartBusy = true;
  const user = currentUser;
  try {
    ensureCartIds();
    // A different account in this tab: its cart starts fresh (sign-in adds this tab's suits).
    if (cloudCartUserId !== user.id) {
      cloudCartUserId = user.id;
      cloudCartSyncedIds = [];
    }
    const client = getSupabase();
    const { data, error } = await client.from("profiles").select("cart").eq("id", user.id).maybeSingle();
    if (error) {
      if (error.code === "42703" || /cart/.test(error.message || "")) cloudCartOff = true;
      else console.error("Couldn't read the saved cart:", error);
      return;
    }
    if (!currentUser || currentUser.id !== user.id || adminActingForOther()) return;
    cloudCartLastPull = Date.now();
    const remote = data && data.cart && Array.isArray(data.cart.items) ? data.cart.items : [];
    ensureCartIds();
    const merged = mergeCarts(cartItems, remote, cloudCartSyncedIds);
    const mergedSig = cloudCartSignature(merged);
    if (mergedSig !== cloudCartSignature(cartItems)) applyCloudCart(merged);
    if (mergedSig !== cloudCartSignature(remote)) {
      const { error: upErr } = await client.from("profiles").upsert({
        id: user.id,
        email: user.email,
        // Other keys on the same jsonb (the wishlist) are kept as they are.
        cart: Object.assign({}, data && data.cart, { items: merged.map(cloudCartItem), savedAt: new Date().toISOString() }),
      });
      if (upErr) {
        if (upErr.code === "42703" || upErr.code === "PGRST204") cloudCartOff = true;
        else console.error("Couldn't save the cart to the account:", upErr);
        return;
      }
    }
    cloudCartSyncedIds = merged.map((it) => it.cartId);
    cloudCartLastSig = mergedSig;
    writeCloudCartSync();
  } catch (err) {
    console.error(err);
  } finally {
    cloudCartBusy = false;
    if (cloudCartAgain) {
      cloudCartAgain = false;
      scheduleCloudCartSync(0);
    }
  }
}
// Puts the merged cart on screen, keeping the suit open in the designer
// (and the one being edited) pointed at the same suit.
function applyCloudCart(items) {
  const idAt = (i) => (i !== null && cartItems[i] ? cartItems[i].cartId : null);
  const pendingId = idAt(pendingCommitIndex);
  const editingId = idAt(editingCartIndex);
  cartItems = items;
  const indexOf = (id) => {
    if (!id) return null;
    const n = cartItems.findIndex((it) => it.cartId === id);
    return n === -1 ? null : n;
  };
  pendingCommitIndex = indexOf(pendingId);
  editingCartIndex = editingId && indexOf(editingId) === pendingCommitIndex ? pendingCommitIndex : null;
  cloudCartApplying = true;
  try {
    renderCartBar();
    updateOrderSummaryUI();
    updateProcessBar();
    saveDraft();
  } finally {
    cloudCartApplying = false;
  }
}
// Called on every sign-in state change (refreshAccountData).
function cloudCartOnAuth() {
  if (!currentUser) {
    // Signed out: the account's suits leave this browser (they stay saved
    // on the account). Suits added while signed out were never in it.
    if (cloudCartUserId) {
      const known = new Set(cloudCartSyncedIds);
      const kept = cartItems.filter((it) => !known.has(it.cartId));
      cloudCartUserId = null;
      cloudCartSyncedIds = [];
      cloudCartLastSig = null;
      writeCloudCartSync();
      if (kept.length !== cartItems.length && !adminActingForOther()) applyCloudCart(kept);
    }
    return;
  }
  scheduleCloudCartSync(0);
}
// Coming back to the tab (or the app) picks up changes made elsewhere.
function cloudCartOnReturn() {
  if (document.visibilityState === "hidden") return;
  if (Date.now() - cloudCartLastPull < 4000) return;
  scheduleCloudCartSync(0);
}
document.addEventListener("visibilitychange", cloudCartOnReturn);
window.addEventListener("focus", cloudCartOnReturn);
window.addEventListener("pageshow", (e) => { if (e.persisted) cloudCartOnReturn(); });

readCloudCartSync();
cloudCartPageReady = true;
if (currentUser) scheduleCloudCartSync(0);

// ============================================================
// Wishlist (Daniel, 2026-11-13). "Save to wishlist" on the Preview page
// keeps a designed suit on the signed-in customer's account to order
// later; My Account > Wishlist lists them with Add to cart and Remove.
// Stored in profiles.cart.wishlist (the same jsonb as the cloud cart, so
// no new column): each entry is the suit's choices like a cart item, plus
// wishId, savedAt, spec (to tell the same design) and imageUrl (its drawn
// picture, if there was one). No measurements: those are added in the cart.
// ============================================================
var wishlistItems = null; // null until loaded for the signed-in account
// A wishlist suit opened with Edit: saving updates that entry instead of
// adding a new one. { spec, previewId, imageUrl } keeps its picture while
// the design is unchanged.
var wishlistEditingId = null;
var wishlistEditingPreview = null;
var wishlistQueue = Promise.resolve();

// One account write at a time, and never while the cart sync is between
// reading and writing the same jsonb.
function wishlistRun(task) {
  const run = wishlistQueue.then(async () => {
    while (cloudCartBusy) await new Promise((r) => setTimeout(r, 150));
    cloudCartBusy = true;
    try {
      return await task();
    } finally {
      cloudCartBusy = false;
      if (cloudCartAgain) {
        cloudCartAgain = false;
        scheduleCloudCartSync(0);
      }
    }
  });
  wishlistQueue = run.catch(() => {});
  return run;
}
async function wishlistRead(client, userId) {
  const { data, error } = await client.from("profiles").select("cart").eq("id", userId).maybeSingle();
  if (error) throw error;
  const cart = (data && data.cart) || {};
  return { cart, list: Array.isArray(cart.wishlist) ? cart.wishlist : [] };
}
// removed: a suit the customer removed on purpose, kept (last 10) under
// cart.wishlistRemoved so the shop can bring it back if asked.
async function wishlistUpdate(mutate, removed, opts) {
  return wishlistRun(async () => {
    const user = currentUser;
    if (!user) throw new Error("Not signed in");
    const client = getSupabase();
    const { cart, list } = await wishlistRead(client, user.id);
    let next = mutate(list.slice());
    // Never drop a suit by accident: only Remove (removed) and an order
    // (opts.ordered) may take one off; anything else missing is kept.
    if (!(opts && opts.ordered)) {
      const keepIds = new Set(next.map((w) => w.wishId));
      list.forEach((w) => {
        if (!keepIds.has(w.wishId) && !(removed && removed.wishId === w.wishId)) next.push(w);
      });
    }
    const patch = { wishlist: next };
    if (removed) patch.wishlistRemoved = [Object.assign({}, removed, { removedAt: Date.now() })].concat(Array.isArray(cart.wishlistRemoved) ? cart.wishlistRemoved : []).slice(0, 10);
    const { error } = await client.from("profiles").upsert({ id: user.id, email: user.email, cart: Object.assign({}, cart, patch) });
    if (error) throw error;
    if (currentUser && currentUser.id === user.id) wishlistItems = next;
    return next;
  });
}
async function loadWishlist() {
  const section = document.getElementById("wishlistSection");
  const box = document.getElementById("wishlistList");
  if (!currentUser || !isSupabaseConfigured()) {
    wishlistItems = null;
    if (section) section.hidden = true;
    syncWishlistButton();
    return;
  }
  const user = currentUser;
  try {
    const { list } = await wishlistRead(getSupabase(), user.id);
    if (!currentUser || currentUser.id !== user.id) return;
    wishlistItems = list;
  } catch (err) {
    console.error("Couldn't load the wishlist:", err);
    if (box) box.innerHTML = '<p class="account-section-note">Couldn’t load your wishlist right now.</p>';
    if (section) section.hidden = false;
    return;
  }
  renderWishlist();
  syncWishlistButton();
}

// The suit on the Preview page, as a wishlist entry.
function currentWishlistItem() {
  const type = currentSuitType;
  const photo = hasJacketStep() ? jacketDesigner.getLiningPhoto() : null;
  let previewId = currentDesignPreviewId();
  let imageUrl = previewId && designPreview ? designPreview.url || null : null;
  if (!previewId && wishlistEditingPreview && wishlistEditingPreview.spec === currentDesignSpec()) {
    previewId = wishlistEditingPreview.previewId;
    imageUrl = wishlistEditingPreview.imageUrl;
  }
  return {
    wishId: "w" + Date.now().toString(36) + Math.random().toString(36).slice(2, 8),
    savedAt: Date.now(),
    spec: currentDesignSpec(),
    type,
    level: currentLevel,
    jacket: hasJacketStep() ? jacketDesigner.getSelections() : {},
    pants: isJacketOnlyType(type) || isVestOnlyType(type) ? null : pantsDesigner.getSelections(),
    vest: hasVestInOrder(type) ? vestDesigner.getSelections() : null,
    texts: { jacket: hasJacketStep() ? jacketDesigner.getTexts() : {}, pants: isJacketOnlyType(type) || isVestOnlyType(type) ? {} : pantsDesigner.getTexts() },
    liningPhoto: photo && String(photo).length <= CLOUD_CART_PHOTO_MAX ? photo : null,
    previewId: previewId || editedSuitPreviewId(),
    imageUrl,
  };
}
function wishlistHasCurrent() {
  if (!wishlistItems || !wishlistItems.length) return false;
  const spec = currentDesignSpec();
  return wishlistItems.some((w) => w.spec === spec);
}
function syncWishlistButton() {
  try { updateWishlistEditUI(); } catch (e) { /* before the bar exists */ }
  const btn = document.getElementById("saveToWishlistBtn");
  if (!btn || btn.disabled) return;
  const saved = !!currentUser && wishlistHasCurrent();
  const editing = !saved && !!currentUser && wishlistEditingEntry();
  btn.classList.toggle("is-saved", saved);
  btn.innerHTML = saved ? '<span aria-hidden="true">♥</span> Saved to wishlist' : '<span aria-hidden="true">♡</span> ' + (editing ? "Save changes to wishlist" : "Save to wishlist");
}
// The "Editing a saved suit" bar with Save changes / Cancel.
function updateWishlistEditUI() {
  const bar = document.getElementById("wishlistEditBar");
  if (bar) bar.hidden = !(currentUser && !adminActingForOther() && wishlistEditingEntry());
}
// Save changes on the bar: writes the design back to the same wishlist
// suit, then back to My Account > Wishlist with a fresh designer.
async function saveWishlistEdit(btn) {
  const editId = wishlistEditingEntry() ? wishlistEditingId : null;
  if (!editId || !currentUser) return;
  const item = currentWishlistItem();
  item.wishId = editId;
  const label = btn ? btn.textContent : "";
  if (btn) { btn.disabled = true; btn.textContent = "Saving..."; }
  try {
    await wishlistUpdate((list) => list.filter((w) => w.wishId === editId || w.spec !== item.spec).map((w) => (w.wishId === editId ? item : w)));
  } catch (err) {
    console.error("Couldn't save the wishlist suit:", err);
    alert("Sorry, that didn\u2019t save. Please try again.");
    if (btn) { btn.disabled = false; btn.textContent = label; }
    return;
  }
  if (btn) { btn.disabled = false; btn.textContent = label; }
  endWishlistEdit(true);
}
// Leaves the wishlist suit (Cancel drops unsaved changes) and opens the wishlist.
function endWishlistEdit(saved) {
  wishlistEditingId = null;
  wishlistEditingPreview = null;
  goHome();
  renderWishlist();
  if (openAccountOverlay) openAccountOverlay();
  const section = document.getElementById("wishlistSection");
  if (section) {
    section.open = true;
    setTimeout(() => section.scrollIntoView({ block: "start", behavior: "smooth" }), 250);
  }
}
(function initWishlistEditBar() {
  const save = document.getElementById("wishlistEditSaveBtn");
  const cancel = document.getElementById("wishlistEditCancelBtn");
  if (save) save.addEventListener("click", () => saveWishlistEdit(save));
  if (cancel) cancel.addEventListener("click", () => endWishlistEdit(false));
})();
function wishlistEditingEntry() {
  return wishlistEditingId && wishlistItems ? wishlistItems.find((w) => w.wishId === wishlistEditingId) || null : null;
}
function saveToWishlist(btn) {
  requireSignIn(btn, "Sign in or create an account to save suits to your wishlist.", async () => {
    if (wishlistItems === null) await loadWishlist();
    if (wishlistHasCurrent()) {
      // Already saved: show it in My Account.
      if (openAccountOverlay) openAccountOverlay(btn);
      const section = document.getElementById("wishlistSection");
      if (section) {
        section.open = true;
        setTimeout(() => section.scrollIntoView({ block: "start", behavior: "smooth" }), 250);
      }
      return;
    }
    const item = currentWishlistItem();
    const editId = wishlistEditingEntry() ? wishlistEditingId : null;
    if (editId) item.wishId = editId;
    btn.disabled = true;
    btn.textContent = "Saving...";
    try {
      await wishlistUpdate((list) => {
        // Editing a saved suit: it keeps its place in the list.
        const at = editId ? list.findIndex((w) => w.wishId === editId) : -1;
        const rest = list.filter((w) => w.spec !== item.spec || w.wishId === editId);
        if (at === -1) return rest.filter((w) => w.wishId !== item.wishId).concat([item]);
        return rest.map((w) => (w.wishId === editId ? item : w));
      });
      renderWishlist();
    } catch (err) {
      console.error("Couldn't save to the wishlist:", err);
      alert("Sorry, that didn’t save. Please try again.");
    } finally {
      btn.disabled = false;
      syncWishlistButton();
    }
  });
}
const saveToWishlistBtn = document.getElementById("saveToWishlistBtn");
if (saveToWishlistBtn) saveToWishlistBtn.addEventListener("click", () => saveToWishlist(saveToWishlistBtn));

function wishlistTypeTag(type) {
  return isJacketOnlyType(type) ? "Jacket" : isPantsOnlyType(type) ? "Pants" : isVestOnlyType(type) ? "Vest" : "Suit";
}
function renderWishlist() {
  const section = document.getElementById("wishlistSection");
  const box = document.getElementById("wishlistList");
  if (!section || !box) return;
  section.hidden = !currentUser;
  const list = (wishlistItems || []).slice().sort((a, b) => (b.savedAt || 0) - (a.savedAt || 0));
  const summaryTitle = section.querySelector("summary h3");
  if (summaryTitle) summaryTitle.textContent = list.length ? "Wishlist (" + list.length + ")" : "Wishlist";
  box.innerHTML = "";
  if (!list.length) {
    box.innerHTML = '<p class="account-section-note">Nothing saved yet. Tap Save to wishlist on the Preview page to keep a suit for later.</p>';
    return;
  }
  list.forEach((w) => {
    const card = document.createElement("div");
    card.className = "wishlist-card";
    if (w.imageUrl) {
      const img = document.createElement("img");
      img.className = "wishlist-img";
      img.loading = "lazy";
      img.alt = "Saved suit";
      img.src = w.imageUrl;
      card.appendChild(img);
    } else {
      const sw = document.createElement("div");
      sw.className = "wishlist-img wishlist-swatch";
      const fabric = (w.jacket && w.jacket.fabric) || (w.pants && w.pants.fabric);
      const opt = fabric ? JACKET_CATALOG.fabric.options.find((o) => o.name === fabric) : null;
      if (opt && opt.img) sw.style.backgroundImage = "url('" + opt.img + "')";
      card.appendChild(sw);
    }
    const info = document.createElement("div");
    info.className = "wishlist-info";
    const title = document.createElement("b");
    title.textContent = cartItemTitle(w);
    const sub = document.createElement("span");
    sub.className = "wishlist-sub";
    const fabric = (w.jacket && w.jacket.fabric) || (w.pants && w.pants.fabric);
    const fabOpt = fabric ? JACKET_CATALOG.fabric.options.find((o) => o.name === fabric) : null;
    let price = "";
    try { price = PRICES_HIDDEN ? "" : "$" + itemPriceUsd(w); } catch (e) { price = ""; }
    sub.textContent = [fabOpt ? fabOpt.displayName || "" : "", price, w.savedAt ? "Saved " + new Date(w.savedAt).toLocaleDateString() : ""].filter(Boolean).join(" · ");
    const actions = document.createElement("div");
    actions.className = "wishlist-actions";
    const add = document.createElement("button");
    add.type = "button";
    add.className = "past-order-reorder-btn";
    add.textContent = "Add to cart";
    add.addEventListener("click", () => {
      const go = () => wishlistToCart(w.wishId, add);
      // A design that is itself saved on the wishlist isn't lost.
      if (!designerHasUnsavedWork() || wishlistHasCurrent()) return go();
      openEditSuitConfirm(null, {
        title: "Add this suit to your cart?",
        text: "The suit you're designing isn't in your cart yet, so it will be cleared.",
        confirm: "Yes, add it",
        onConfirm: go,
      });
    });
    const edit = document.createElement("button");
    edit.type = "button";
    edit.className = "wishlist-remove wishlist-edit";
    edit.textContent = "Edit";
    edit.addEventListener("click", () => {
      const go = () => editWishlistItem(w.wishId);
      if (!designerHasUnsavedWork() || wishlistHasCurrent()) return go();
      openEditSuitConfirm(null, {
        title: "Edit this suit?",
        text: "The suit you're designing isn't in your cart yet, so it will be cleared.",
        confirm: "Yes, edit it",
        onConfirm: go,
      });
    });
    const remove = document.createElement("button");
    remove.type = "button";
    remove.className = "wishlist-remove";
    remove.textContent = "Remove";
    // Remove asks first (it sits next to Edit, easy to tap by mistake), and
    // the removed suit is kept in cart.wishlistRemoved so it can be restored.
    remove.addEventListener("click", () => {
      actions.style.display = "none";
      const ask = document.createElement("div");
      ask.className = "wishlist-actions wishlist-confirm";
      ask.innerHTML = '<span>Remove this suit?</span>';
      const yes = document.createElement("button");
      yes.type = "button";
      yes.className = "wishlist-remove wishlist-remove-yes";
      yes.textContent = "Remove";
      const no = document.createElement("button");
      no.type = "button";
      no.className = "past-order-reorder-btn";
      no.textContent = "Keep";
      no.addEventListener("click", () => { ask.remove(); actions.style.display = ""; });
      yes.addEventListener("click", async () => {
        yes.disabled = no.disabled = true;
        try {
          await wishlistUpdate((l) => l.filter((x) => x.wishId !== w.wishId), w);
        } catch (err) {
          console.error(err);
          alert("Sorry, that didn\u2019t work. Please try again.");
        }
        renderWishlist();
        syncWishlistButton();
      });
      ask.append(no, yes);
      info.appendChild(ask);
    });
    actions.append(add, edit, remove);
    info.append(title, sub, actions);
    card.appendChild(info);
    box.appendChild(card);
  });
}

// A wishlist entry -> a cart item (the entry stays saved), through the designers (same as Reorder)
// so anything no longer offered is left to choose again. Measurements come
// from the account's saved ones, or are added in the cart.
function cartItemFromWish(w) {
  const type = w.type || "full";
  const jacketOnly = isJacketOnlyType(type) || isVestOnlyType(type);
  const pantsOnly = isPantsOnlyType(type) || isVestOnlyType(type);
  const keep = (catalog, sel) => {
    const out = {};
    Object.keys(sel || {}).forEach((k) => {
      if (catalog[k] && catalogStillOffers(catalog[k], sel[k])) out[k] = sel[k];
    });
    return out;
  };
  const texts = w.texts || {};
  jacketDesigner.resetSelections();
  pantsDesigner.resetSelections();
  vestDesigner.resetSelections();
  applySuitType(type);
  if (w.liningPhoto) jacketDesigner.setLiningPhoto(w.liningPhoto);
  jacketDesigner.setTexts(texts.jacket || {});
  pantsDesigner.setTexts(texts.pants || {});
  if (!pantsOnly) jacketDesigner.setSelections(keep(JACKET_CATALOG, w.jacket));
  if (!jacketOnly) pantsDesigner.setSelections(keep(PANTS_CATALOG, w.pants));
  if (hasVestInOrder(type) && w.vest) vestDesigner.setSelections(keep(VEST_CATALOG, w.vest));
  const missing = [].concat(pantsOnly ? [] : jacketDesigner.missingLabels()).concat(jacketOnly ? [] : pantsDesigner.missingLabels()).concat(hasVestInOrder(type) ? vestDesigner.missingLabels() : []);
  const item = {
    type,
    level: w.level,
    jacket: pantsOnly ? {} : jacketDesigner.getSelections(),
    pants: jacketOnly ? null : pantsDesigner.getSelections(),
    vest: hasVestInOrder(type) ? vestDesigner.getSelections() : null,
    measurements: { measure_type: MEASUREMENTS_PENDING },
    liningPhoto: pantsOnly ? null : jacketDesigner.getLiningPhoto(),
    texts: { jacket: pantsOnly ? {} : jacketDesigner.getTexts(), pants: jacketOnly ? {} : pantsDesigner.getTexts() },
    previewId: w.previewId || null,
    // Taken off the wishlist once this suit is ordered (finishOrder).
    fromWishId: w.wishId,
    cartId: newCartId(),
    savedAt: Date.now(),
  };
  if (missing.length) item.needsReview = missing;
  return item;
}
// Once an order is placed, the wishlist suits in it come off the wishlist:
// those added from it (fromWishId) and any with exactly the same design.
function removeOrderedFromWishlist(items) {
  if (!currentUser || adminActingForOther() || !items || !items.length) return;
  const ids = items.map((it) => it && it.fromWishId).filter(Boolean);
  const specs = items.map((it) => { try { return buildVisualSpecText(it); } catch (e) { return null; } }).filter(Boolean);
  wishlistUpdate((l) => l.filter((w) => ids.indexOf(w.wishId) === -1 && specs.indexOf(w.spec) === -1), null, { ordered: true })
    .then(() => { renderWishlist(); syncWishlistButton(); })
    .catch((err) => console.warn("Couldn't update the wishlist after the order:", err));
}

// A picture just drawn for a design that is on the wishlist (Edit, or
// saved before the picture was ready) becomes that wishlist suit's photo.
function wishlistAttachPicture(preview) {
  if (!currentUser || !preview || !preview.id || !preview.url || !wishlistItems) return;
  const hit = (w) => w.spec === preview.spec || (wishlistEditingId && w.wishId === wishlistEditingId && preview.spec === currentDesignSpec());
  if (wishlistEditingId) wishlistEditingPreview = { spec: preview.spec, previewId: preview.id, imageUrl: preview.url };
  if (!wishlistItems.some((w) => hit(w) && w.previewId !== preview.id)) return;
  wishlistUpdate((l) => l.map((w) => (hit(w) ? Object.assign({}, w, { previewId: preview.id, imageUrl: preview.url, spec: preview.spec }) : w)))
    .then(() => renderWishlist())
    .catch((err) => console.warn("Couldn't put the new picture on the wishlist:", err));
}

// Edit (My Account > Wishlist): opens the saved suit in the designer.
// Saving from the Preview page then updates that same wishlist entry.
function editWishlistItem(wishId) {
  const w = (wishlistItems || []).find((x) => x.wishId === wishId);
  if (!w) return;
  if (orderMeasureTarget) {
    orderMeasureTarget = null;
    applyOrderMeasureMode();
  }
  // Through the designers so anything no longer offered is left to choose.
  const item = cartItemFromWish(w);
  jacketDesigner.resetSelections();
  pantsDesigner.resetSelections();
  vestDesigner.resetSelections();
  applySuitType(item.type, item.level);
  if (item.liningPhoto) jacketDesigner.setLiningPhoto(item.liningPhoto);
  jacketDesigner.setTexts((item.texts && item.texts.jacket) || {});
  pantsDesigner.setTexts((item.texts && item.texts.pants) || {});
  jacketDesigner.setSelections(item.jacket || {});
  if (!isJacketOnlyType(item.type) && item.pants) pantsDesigner.setSelections(item.pants);
  if (item.vest) vestDesigner.setSelections(item.vest);
  designPreview = null;
  pendingCommitIndex = null;
  editingCartIndex = null;
  editingCartPreview = null;
  wishlistEditingId = w.wishId;
  wishlistEditingPreview = w.previewId ? { spec: currentDesignSpec(), previewId: w.previewId, imageUrl: w.imageUrl || null } : null;
  furthestStepIndex = Math.max(furthestStepIndex, ALL_STEPS.indexOf(previewSection));
  if (closeAccountOverlay) closeAccountOverlay();
  markDesignStarted();
  renderCartBar();
  updateOrderSummaryUI();
  updateProcessBar();
  saveDraft();
  showDesignerForEditing();
}

async function wishlistToCart(wishId, btn) {
  const w = (wishlistItems || []).find((x) => x.wishId === wishId);
  if (!w || !currentUser) return;
  if (btn) { btn.disabled = true; btn.textContent = "Adding..."; }
  try {
    const item = cartItemFromWish(w);
    resetDesignerForNewSuit();
    // Stays on the wishlist too (Daniel, 2026-11-13); Remove takes it off.
    cartItems.push(item);
    const n = cartItems.length - 1;
    if (closeAccountOverlay) closeAccountOverlay();
    markDesignStarted();
    renderCartBar();
    updateOrderSummaryUI();
    updateProcessBar();
    saveDraft();
    renderWishlist();
    if (item.needsReview) {
      loadCartItemIntoDesigner(n);
      alert("Suit " + (n + 1) + " is in your cart. Please pick a new " + item.needsReview.join(", ") + " (what you chose isn’t offered anymore).");
    } else {
      const dropdown = document.getElementById("cartDropdown");
      const iconBtn = document.getElementById("cartIconBtn");
      if (dropdown && dropdown.hidden && iconBtn) setTimeout(() => iconBtn.click(), 50);
    }
  } catch (err) {
    console.error("Couldn't move the suit to the cart:", err);
    alert("Sorry, something went wrong. Please try again.");
  } finally {
    if (btn) { btn.disabled = false; btn.textContent = "Add to cart"; }
  }
}

// ============================================================
// My Designs (Daniel, 2026-11-17). My Account lists every suit this account
// has had drawn (suit_previews, read through generate-suit-image's
// my_previews, one per design, newest first) with Add to cart, Edit and
// Save to wishlist. Read only: opening it never starts a drawing. The
// choices are read back from the picture's saved description (visual_spec);
// anything no longer offered is left to choose again, as with Reorder.
// Designs the customer removes are hidden by id in profiles.cart.designsHidden.
// ============================================================
var myDesigns = null; // [{ id, created_at, image_url, visual_spec, w }]
var myDesignsHidden = [];
var myDesignsLoading = null;

// visual_spec -> the suit's choices, shaped like a wishlist entry.
let designSpecLookup = null;
function designSpecTables() {
  if (designSpecLookup) return designSpecLookup;
  const table = (catalog) => {
    const byLabel = {};
    Object.keys(catalog).forEach((key) => {
      const cat = catalog[key];
      const label = cat.specLabel || cat.label;
      if (!label || byLabel[label]) return;
      const values = {};
      let matches = null;
      (cat.options || []).forEach((o) => {
        if (o.matchesFabric) { if (!matches) matches = o.name; return; }
        const d = visualSpecOptionDetail(cat, o.name);
        if (d && !(d.text in values)) values[d.text] = o.name;
      });
      byLabel[label] = { key, values, matches };
    });
    return byLabel;
  };
  designSpecLookup = { JACKET: table(JACKET_CATALOG), PANTS: table(PANTS_CATALOG) };
  return designSpecLookup;
}
function designFromSpec(spec) {
  const lines = String(spec || "").split("\n");
  const first = lines[0] || "";
  const type = /Jacket only/i.test(first) ? "jacketOnly" : /Pants only/i.test(first) ? "pantsOnly" : "full";
  const tables = designSpecTables();
  const out = { jacket: {}, pants: {} };
  const texts = { jacket: {}, pants: {} };
  let section = null;
  lines.forEach((line) => {
    const t = line.trim();
    if (t === "JACKET" || t === "PANTS") { section = t; return; }
    if (t === "REFERENCE SWATCHES") { section = null; return; }
    if (!section) return;
    const i = t.indexOf(": ");
    if (i < 1) return;
    const label = t.slice(0, i);
    const value = t.slice(i + 2);
    const part = section === "JACKET" ? "jacket" : "pants";
    if (label === "Monogram Text") { texts[part].monogram = value; return; }
    const row = tables[section][label];
    if (!row) return;
    const name = /^matched to the fabric color/.test(value) ? row.matches : row.values[value];
    if (name) out[part][row.key] = name;
  });
  return {
    type,
    level: "advanced",
    jacket: type === "pantsOnly" ? {} : out.jacket,
    pants: type === "jacketOnly" ? null : out.pants,
    texts,
  };
}

async function myDesignsWrite(mutate) {
  return wishlistRun(async () => {
    const user = currentUser;
    if (!user) throw new Error("Not signed in");
    const client = getSupabase();
    const { cart } = await wishlistRead(client, user.id);
    const hidden = mutate(Array.isArray(cart.designsHidden) ? cart.designsHidden.slice() : []).slice(0, 300);
    const { error } = await client.from("profiles").upsert({ id: user.id, email: user.email, cart: Object.assign({}, cart, { designsHidden: hidden }) });
    if (error) throw error;
    myDesignsHidden = hidden;
  });
}

async function loadMyDesigns(force) {
  const section = document.getElementById("myDesignsSection");
  const box = document.getElementById("myDesignsList");
  if (!section || !box) return;
  section.hidden = !currentUser || !isSupabaseConfigured() || !SUIT_IMAGE_FN_URL;
  if (section.hidden) { myDesigns = null; return; }
  if (myDesigns && !force) return renderMyDesigns();
  if (myDesignsLoading) return myDesignsLoading;
  const user = currentUser;
  box.innerHTML = '<p class="account-section-note">Loading your designs...</p>';
  myDesignsLoading = (async () => {
    try {
      const [r, saved] = await Promise.all([
        callSuitImageFn({ my_previews: true }),
        wishlistRead(getSupabase(), user.id).catch(() => ({ cart: {} })),
      ]);
      if (!currentUser || currentUser.id !== user.id) return;
      if (!r.ok) throw new Error("my_previews " + r.status);
      myDesignsHidden = Array.isArray(saved.cart && saved.cart.designsHidden) ? saved.cart.designsHidden : [];
      myDesigns = ((r.data && r.data.designs) || []).map((d) => {
        const w = designFromSpec(d.visual_spec);
        w.spec = d.visual_spec;
        w.previewId = d.id;
        w.imageUrl = d.image_url;
        w.savedAt = Date.parse(d.created_at) || 0;
        return Object.assign({}, d, { w });
      });
      renderMyDesigns();
    } catch (err) {
      console.error("Couldn't load My Designs:", err);
      box.innerHTML = '<p class="account-section-note">Couldn’t load your designs right now.</p>';
    } finally {
      myDesignsLoading = null;
    }
  })();
  return myDesignsLoading;
}

// The same design already in the cart (e.g. added from the Preview page).
function designInCart(d) {
  return cartItems.some((it) => {
    if (it.previewId && it.previewId === d.id) return true;
    try { return buildVisualSpecText(it) === d.visual_spec; } catch (e) { return false; }
  });
}

function renderMyDesigns() {
  const section = document.getElementById("myDesignsSection");
  const box = document.getElementById("myDesignsList");
  if (!section || !box || !myDesigns) return;
  const list = myDesigns.filter((d) => myDesignsHidden.indexOf(d.id) === -1);
  const summaryTitle = section.querySelector("summary h3");
  if (summaryTitle) summaryTitle.textContent = list.length ? "My Designs (" + list.length + ")" : "My Designs";
  box.innerHTML = "";
  if (!list.length) {
    box.innerHTML = '<p class="account-section-note">No designs yet. Every suit you have drawn on the Preview page will appear here.</p>';
    return;
  }
  list.forEach((d) => {
    const w = d.w;
    const card = document.createElement("div");
    card.className = "wishlist-card";
    const img = document.createElement("img");
    img.className = "wishlist-img";
    img.loading = "lazy";
    img.alt = "Your suit design";
    img.src = d.image_url;
    img.addEventListener("click", () => window.open(d.image_url, "_blank", "noopener"));
    img.style.cursor = "zoom-in";
    card.appendChild(img);
    const info = document.createElement("div");
    info.className = "wishlist-info";
    const title = document.createElement("b");
    title.textContent = cartItemTitle(w);
    const sub = document.createElement("span");
    sub.className = "wishlist-sub";
    const fabric = (w.jacket && w.jacket.fabric) || (w.pants && w.pants.fabric);
    const fabOpt = fabric ? JACKET_CATALOG.fabric.options.find((o) => o.name === fabric) : null;
    let price = "";
    try { price = PRICES_HIDDEN || !fabric ? "" : "$" + itemPriceUsd(w); } catch (e) { price = ""; }
    sub.textContent = [fabOpt ? fabOpt.displayName || "" : "", price, w.savedAt ? "Drawn " + new Date(w.savedAt).toLocaleDateString() : ""].filter(Boolean).join(" · ");
    const actions = document.createElement("div");
    actions.className = "wishlist-actions";
    const add = document.createElement("button");
    add.type = "button";
    add.className = "past-order-reorder-btn";
    const inCart = designInCart(d);
    add.textContent = inCart ? "✓ In your cart" : "Add to cart";
    add.disabled = inCart;
    add.addEventListener("click", () => {
      const go = () => myDesignToCart(d, add);
      if (!designerHasUnsavedWork()) return go();
      openEditSuitConfirm(null, {
        title: "Add this suit to your cart?",
        text: "The suit you're designing isn't in your cart yet, so it will be cleared.",
        confirm: "Yes, add it",
        onConfirm: go,
      });
    });
    const edit = document.createElement("button");
    edit.type = "button";
    edit.className = "wishlist-remove wishlist-edit";
    edit.textContent = "Edit";
    edit.addEventListener("click", () => {
      const go = () => editMyDesign(d);
      if (!designerHasUnsavedWork()) return go();
      openEditSuitConfirm(null, {
        title: "Edit this suit?",
        text: "The suit you're designing isn't in your cart yet, so it will be cleared.",
        confirm: "Yes, edit it",
        onConfirm: go,
      });
    });
    const onWish = !!(wishlistItems && wishlistItems.some((x) => x.previewId === d.id || x.spec === d.visual_spec));
    const save = document.createElement("button");
    save.type = "button";
    save.className = "wishlist-remove";
    save.textContent = onWish ? "♥ On wishlist" : "Save to wishlist";
    save.disabled = onWish;
    save.addEventListener("click", async () => {
      save.disabled = true;
      try {
        const entry = cartItemFromWish(w);
        resetDesignerForNewSuit();
        const wish = {
          wishId: "w" + Date.now().toString(36) + Math.random().toString(36).slice(2, 8),
          savedAt: Date.now(),
          spec: d.visual_spec,
          type: entry.type,
          level: entry.level,
          jacket: entry.jacket,
          pants: entry.pants,
          texts: entry.texts,
          liningPhoto: null,
          previewId: d.id,
          imageUrl: d.image_url,
        };
        await wishlistUpdate((l) => (l.some((x) => x.previewId === d.id || x.spec === d.visual_spec) ? l : l.concat([wish])));
        renderWishlist();
        syncWishlistButton();
        save.textContent = "♥ On wishlist";
      } catch (err) {
        console.error(err);
        save.disabled = false;
        alert("Sorry, that didn’t work. Please try again.");
      }
    });
    const remove = document.createElement("button");
    remove.type = "button";
    remove.className = "wishlist-remove";
    remove.textContent = "Remove";
    remove.addEventListener("click", () => {
      actions.style.display = "none";
      const ask = document.createElement("div");
      ask.className = "wishlist-actions wishlist-confirm";
      ask.innerHTML = "<span>Remove this design?</span>";
      const yes = document.createElement("button");
      yes.type = "button";
      yes.className = "wishlist-remove wishlist-remove-yes";
      yes.textContent = "Remove";
      const no = document.createElement("button");
      no.type = "button";
      no.className = "past-order-reorder-btn";
      no.textContent = "Keep";
      no.addEventListener("click", () => { ask.remove(); actions.style.display = ""; });
      yes.addEventListener("click", async () => {
        yes.disabled = no.disabled = true;
        try {
          await myDesignsWrite((h) => (h.indexOf(d.id) === -1 ? [d.id].concat(h) : h));
        } catch (err) {
          console.error(err);
          alert("Sorry, that didn’t work. Please try again.");
        }
        renderMyDesigns();
      });
      ask.append(no, yes);
      info.appendChild(ask);
    });
    actions.append(add, edit, save, remove);
    info.append(title, sub, actions);
    card.appendChild(info);
    box.appendChild(card);
  });
}

// Add to cart: a COPY of the design goes in the cart (it stays here), with
// its picture. Saved measurements fill in as with any new cart suit.
async function myDesignToCart(d, btn) {
  if (!currentUser) return;
  if (designInCart(d)) { renderMyDesigns(); return; }
  if (btn) { btn.disabled = true; btn.textContent = "Adding..."; }
  try {
    const item = cartItemFromWish(d.w);
    delete item.fromWishId;
    resetDesignerForNewSuit();
    cartItems.push(item);
    const n = cartItems.length - 1;
    if (closeAccountOverlay) closeAccountOverlay();
    markDesignStarted();
    renderCartBar();
    updateOrderSummaryUI();
    updateProcessBar();
    saveDraft();
    if (item.needsReview) {
      loadCartItemIntoDesigner(n);
      alert("Suit " + (n + 1) + " is in your cart. Please pick a new " + item.needsReview.join(", ") + " (what you chose isn’t offered anymore).");
    } else {
      const dropdown = document.getElementById("cartDropdown");
      const iconBtn = document.getElementById("cartIconBtn");
      if (dropdown && dropdown.hidden && iconBtn) setTimeout(() => iconBtn.click(), 50);
    }
  } catch (err) {
    console.error("Couldn't add the design to the cart:", err);
    alert("Sorry, something went wrong. Please try again.");
  } finally {
    renderMyDesigns();
  }
}

// Edit: opens the design in the designer as a new suit. While it is
// unchanged its picture is kept on the Preview page (no new drawing).
function editMyDesign(d) {
  if (orderMeasureTarget) {
    orderMeasureTarget = null;
    applyOrderMeasureMode();
  }
  const item = cartItemFromWish(d.w);
  jacketDesigner.resetSelections();
  pantsDesigner.resetSelections();
  vestDesigner.resetSelections();
  applySuitType(item.type, item.level);
  jacketDesigner.setTexts((item.texts && item.texts.jacket) || {});
  pantsDesigner.setTexts((item.texts && item.texts.pants) || {});
  jacketDesigner.setSelections(item.jacket || {});
  if (!isJacketOnlyType(item.type) && item.pants) pantsDesigner.setSelections(item.pants);
  if (item.vest) vestDesigner.setSelections(item.vest);
  pendingCommitIndex = null;
  editingCartIndex = null;
  editingCartPreview = null;
  wishlistEditingId = null;
  wishlistEditingPreview = null;
  const spec = currentDesignSpec();
  designPreview = spec === d.visual_spec ? { spec, photo: jacketDesigner.getLiningPhoto(), id: d.id, status: "done", url: d.image_url } : null;
  furthestStepIndex = Math.max(furthestStepIndex, ALL_STEPS.indexOf(previewSection));
  if (closeAccountOverlay) closeAccountOverlay();
  markDesignStarted();
  renderCartBar();
  updateOrderSummaryUI();
  updateProcessBar();
  saveDraft();
  showDesignerForEditing();
}

// Sign-in / sign-out: show the section for the account; load once opened.
function loadMyDesignsSection() {
  const section = document.getElementById("myDesignsSection");
  if (!section) return;
  section.hidden = !currentUser || !isSupabaseConfigured() || !SUIT_IMAGE_FN_URL;
  if (section.hidden) { myDesigns = null; return; }
  if (section.open) loadMyDesigns(true);
}
(function () {
  const section = document.getElementById("myDesignsSection");
  if (section) section.addEventListener("toggle", () => { if (section.open) loadMyDesigns(); });
})();

// The hero "Start Designing" button always means "take me to the suit-type
// choice", even if a saved draft currently has a later step showing
// (otherwise scrollIntoView has nothing to do, since that section is hidden).
function startDesigning() {
  markDesignStarted();
  const swap = () => {
    ALL_STEPS.forEach((el) => el.classList.remove("active"));
    suitTypeSection.classList.add("active");
    // scrollToStepTop (not a raw scroll to suitTypeSection's own top) so this
    // lands on the heading/cards themselves via STEP_FOCUS_SELECTOR, the same
    // as every other step transition -- see the comment on that entry above.
    scrollToStepTop(suitTypeSection);
    saveDraft();
  };
  // Same "scroll up before hiding" order as goToStep -- see its comment.
  const currentActiveEl = ALL_STEPS.find((el) => el.classList.contains("active"));
  const hideTop = currentActiveEl ? window.scrollY + currentActiveEl.getBoundingClientRect().top - getNavClearance() : 0;
  if (currentActiveEl && window.scrollY > hideTop + 2) {
    smoothScrollWindowTo(hideTop, swap);
  } else {
    swap();
  }
}
window.startDesigning = startDesigning;

// Tapping the logo starts over (Daniel, 2026-11-12): back to the homepage
// with the suit being designed cleared, no confirmation. Same clearing as
// Start Over (the cart and sign-in stay); a drawing still running is
// cancelled on the server so it stops costing.
function goHome() {
  hideOrderDoneNotice();
  if (designPreview && designPreview.status === "pending") cancelPreviewOnServer(designPreview.id);
  designPreview = null;
  clearDesignerAndForm();
  pendingCommitIndex = null;
  editingCartIndex = null;
  wishlistEditingId = null;
  wishlistEditingPreview = null;
  renderCartBar();
  updateOrderSummaryUI();
  if (cartItems.length) saveDraft(); else clearDraft();
  resetDesignStarted();
  ALL_STEPS.forEach((el) => el.classList.remove("active"));
  suitTypeSection.classList.add("active");
  updateProcessBar();
  updateDesignPreviewPanel();
  window.scrollTo({ top: 0, behavior: "smooth" });
}
// Once an order is placed the suit is complete, so the designer closes out
// entirely: every selection, measurement, personal field, the cart and the
// saved draft are cleared (a reload can't bring the finished order back
// into the designer), and the customer lands on the order confirmation page,
// which also shows the finished suit's picture (see renderSuitPreview).
// "Back to Home" from there is a brand-new visit.
function returnHomeAfterOrder(message) {
  clearDesignerAndForm();
  cartItems = [];
  pendingCommitIndex = null;
  editingCartIndex = null;
  designPreview = null;
  renderCartBar();
  updateOrderSummaryUI();
  clearDraft();
  resetDesignStarted();
  ALL_STEPS.forEach((el) => el.classList.remove("active"));
  suitTypeSection.classList.add("active");
  updateProcessBar();
  showOrderDonePage("Order confirmed", "Thank you! We have your order.", message);
}

// The confirmation page, also used after measurements are added to an
// order already placed (saveOrderMeasurements).
function showOrderDonePage(eyebrow, title, message) {
  const notice = document.getElementById("orderDoneNotice");
  if (notice) {
    const eb = document.getElementById("orderDoneEyebrow");
    if (eb) eb.textContent = eyebrow;
    const t = document.getElementById("orderDoneTitle");
    if (t) t.textContent = title;
    document.getElementById("orderDoneText").textContent = message;
    notice.hidden = false;
    document.body.classList.add("order-done-view");
  }
  window.scrollTo({ top: 0 });
}

// Leaves the order confirmation page for the homepage.
function hideOrderDoneNotice() {
  const notice = document.getElementById("orderDoneNotice");
  if (!notice || notice.hidden) return;
  notice.hidden = true;
  document.body.classList.remove("order-done-view");
}
const orderDoneClose = document.getElementById("orderDoneClose");
if (orderDoneClose) {
  orderDoneClose.addEventListener("click", () => {
    hideOrderDoneNotice();
    window.scrollTo({ top: 0 });
  });
}

// Pre-launch "orders open next week" notice on the home page -- driven by
// ORDERS_OPENING_SOON in config.js.
const openingSoonNotice = document.getElementById("openingSoonNotice");
if (openingSoonNotice) openingSoonNotice.hidden = !(typeof ORDERS_OPENING_SOON !== "undefined" && ORDERS_OPENING_SOON);

const logoHomeLink = document.getElementById("logoHomeLink");
if (logoHomeLink) {
  logoHomeLink.addEventListener("click", goHome);
  logoHomeLink.addEventListener("keydown", (e) => {
    if (e.key === "Enter" || e.key === " ") { e.preventDefault(); goHome(); }
  });
}

// Lets someone abandon everything and begin again from a blank jacket --
// reachable from anywhere via the nav bar, not tied to whatever step is
// currently showing. Destructive and unrecoverable (it also wipes the saved
// draft, so a page refresh can't bring any of it back), so it's gated behind
// a confirmation warning first.
// Start Over asks for confirmation with our own on-page dialog rather than
// the browser's native window.confirm(...). Some environments this page can
// be viewed in -- notably an app's own embedded preview webview -- silently
// suppress native JS dialogs (confirm() just returns false with no prompt
// ever shown), which made this button look completely broken: nothing
// happened, and "Start Over" itself never even changed back to
// "Start Designing" because the code bailed out at the (invisible) "did they
// cancel?" check. A dialog built from ordinary HTML/CSS always renders,
// everywhere this page runs.
function startOver() {
  openStartOverConfirm();
}

// Wipes the suit currently in the designer back to a blank jacket, along
// with its measurements and the personal/shipping fields. Shared by Start
// Over and returnHomeAfterOrder(); the cart and saved draft are left to the
// caller.
function clearDesignerAndForm() {
  setPickedFabric(null);
  wishlistEditingId = null;
  wishlistEditingPreview = null;
  if (orderMeasureTarget) {
    orderMeasureTarget = null;
    applyOrderMeasureMode();
  }
  jacketDesigner.resetSelections();
  pantsDesigner.resetSelections();
  vestDesigner.resetSelections();
  // Back to the default suit type -- also rebuilds the measurement grid to
  // its full (jacket + pants) field set before the clearing loop below, and
  // resets the progress bar / prices / button wording along with it.
  measureStash = {};
  measureTypeOk = null;
  clearBodyScan();
  applySuitType("full");
  setMeasureMode("finished");

  MEASUREMENTS.forEach((m) => {
    const el = document.getElementById("m_" + m.id);
    if (el) el.value = "";
  });

  customerNameInput.value = "";
  customerPhoneInput.value = "";
  customerEmailInput.value = "";
  shippingAddress1Input.value = "";
  shippingAddress2Input.value = "";
  shippingCityInput.value = "";
  shippingStateInput.value = "";
  shippingZipInput.value = "";
  shippingCountryInput.value = "United States";
  setFulfillmentChoice("ship");
  setAlterationChoice("");
  // A signed-in customer's details go straight back in for the next order.
  prefillContactDetails();
  orderSubmitted = false;
}

function executeStartOver() {
  clearDesignerAndForm();

  // The cart itself is deliberately left alone -- Start Over clears the suit
  // currently being designed (and the shipping/personal-info fields below),
  // not suits already added to the order. pendingCommitIndex still gets
  // forgotten, same as removing a cart item does, since the designer it
  // pointed at is about to be wiped -- there's no live suit left for it to
  // update in place.
  pendingCommitIndex = null;
  editingCartIndex = null;
  renderCartBar();
  updateOrderSummaryUI();


  // Whether to treat this as a true brand-new-visit reset (nothing at all
  // left afterward -- see resetDesignStarted() and the draft handling below)
  // or as clearing just the in-progress suit while an order still exists in
  // the cart. Read once, before anything below has a chance to change it.
  const cartIsEmpty = !cartItems.length;

  if (cartIsEmpty) {
    clearDraft();
  } else {
    // Suits already in the cart survive Start Over (see the cartItems
    // comment above) -- persist that, or a page reload right after would
    // find no draft at all and lose them, same as if they'd been cleared.
    saveDraft();
  }

  const swap = () => {
    ALL_STEPS.forEach((el) => el.classList.remove("active"));
    suitTypeSection.classList.add("active");
    // resetDesignStarted() (and the hero "Start Designing" button it
    // reveals) has to happen BEFORE scrollToStepTop, not after -- that
    // button was hidden while the customer was mid-design, and un-hiding it
    // adds real height above suitTypeSection. Doing that after scrollToStepTop
    // had already computed/started its target left the scroll aimed at the
    // OLD (shorter) layout, landing ~30px short of the heading once the
    // button's height pushed everything below it back down. Same root cause
    // as the updateProcessBar() reordering above scrollToStepTop's own
    // measurements -- see that function's comment.
    // Only reset all the way back to a brand-new-visit state when there's
    // truly nothing left -- an empty cart. With suits still saved, the
    // customer still has an order in progress, so "Start Over" stays put in
    // the nav (their way back here if they want to clear the whole thing)
    // instead of confusingly swapping back to "Start Designing".
    if (cartIsEmpty) resetDesignStarted();
    // Land on suitTypeSection itself (same as every other step transition,
    // see goToStep/scrollToStepTop) rather than the very top of the page --
    // scrolling to the raw page top left the customer staring at the hero
    // again, with the now-taller centered suitTypeSection box (see
    // style.css) sitting mostly out of view below it until they scrolled
    // further themselves.
    scrollToStepTop(suitTypeSection);
    updateProcessBar();
    // No draft left behind when the cart is empty too, on purpose: this is a
    // full reset, and suitTypeSection is already "active" by default in the
    // markup, so leaving no draft means a reload lands on the exact same
    // fresh state -- including "Start Designing" back in the nav (already
    // handled by resetDesignStarted() above) instead of a stale near-empty
    // draft flipping it back to "Start Over". With suits still in the cart
    // there's real state worth keeping, so save it instead.
    if (cartIsEmpty) clearDraft();
    else saveDraft();
  };
  // Same "scroll up before hiding" order as goToStep -- see its comment.
  const currentActiveEl = ALL_STEPS.find((el) => el.classList.contains("active"));
  const hideTop = currentActiveEl ? window.scrollY + currentActiveEl.getBoundingClientRect().top - getNavClearance() : 0;
  if (currentActiveEl && window.scrollY > hideTop + 2) {
    smoothScrollWindowTo(hideTop, swap);
  } else {
    swap();
  }
}
window.startOver = startOver;

// The Start Over confirmation modal itself -- same accessible-modal pattern
// as the "How It Works" overlay above (focus moves in on open and back to
// whatever opened it on close, Escape closes it, clicking the dark backdrop
// closes it too).
(function () {
  const overlay = document.getElementById("startOverConfirmOverlay");
  if (!overlay) return;
  const cancelBtn = document.getElementById("startOverCancelBtn");
  const confirmBtn = document.getElementById("startOverConfirmBtn");
  const confirmText = document.getElementById("startOverConfirmText");
  const BASE_CONFIRM_TEXT = confirmText ? confirmText.textContent : "";
  let lastFocused = null;

  function onKeydown(e) {
    if (e.key === "Escape") close();
  }

  function open() {
    lastFocused = document.activeElement;
    // Start Over only ever clears the suit currently being designed and the
    // shipping/personal-info fields (see executeStartOver()) -- any suit
    // already added to the cart is untouched. Reassure whoever has one or
    // more sitting there already, right where they're about to confirm,
    // rather than leaving them to worry it means the whole order.
    if (confirmText) {
      confirmText.textContent = cartItems.length
        ? BASE_CONFIRM_TEXT + " The " + cartItems.length + (cartItems.length === 1 ? " suit" : " suits") + " already in your cart will stay saved."
        : BASE_CONFIRM_TEXT;
    }
    overlay.classList.add("open");
    cancelBtn.focus();
    document.addEventListener("keydown", onKeydown);
  }

  function close() {
    overlay.classList.remove("open");
    document.removeEventListener("keydown", onKeydown);
    if (lastFocused && typeof lastFocused.focus === "function") lastFocused.focus();
  }

  window.openStartOverConfirm = open;

  cancelBtn.addEventListener("click", close);
  overlay.addEventListener("click", (e) => {
    if (e.target === overlay) close();
  });
  confirmBtn.addEventListener("click", () => {
    close();
    executeStartOver();
  });
})();

// The order the order flow actually happens in (used below to gate the
// progress bar, and to know which designer -- if any -- lives on a page).
const STEP_ORDER = ["designer", "vestSection", "pantsSection", "previewSection", "measurementsSection", "personalInfoSection"];
const STEP_LABELS = {
  designer: "Design your jacket",
  pantsSection: "Customize your pants",
  vestSection: "Your vest",
  previewSection: "Preview your suit",
  measurementsSection: "Enter your measurements",
  personalInfoSection: "Personal Info and Shipping",
};

function isStepComplete(stepId) {
  if (stepId === "designer") return !hasJacketStep() || jacketDesigner.isComplete();
  if (stepId === "pantsSection") return !hasPantsStep() || pantsDesigner.isComplete();
  if (stepId === "vestSection") return !hasVestStep() || vestDesigner.isComplete();
  if (stepId === "measurementsSection") return collectMeasurements().missing.length === 0;
  return true;
}

// Dims each progress-bar step once it's actually done, so the eye is drawn to
// whichever step still needs attention. The bar has 5 visual steps (Jacket,
// Pants, Measure, Ship, Order) but only 4 underlying sections -- Ship and
// Order both live on personalInfoSection -- so completion is tracked per
// data-milestone rather than per data-step.
function updateProcessBar() {
  updateEditingCartNotice();
  // The progress bar doesn't mean anything yet while suitTypeSection is
  // showing -- no suit type has been picked, so there's no "Jacket" step to
  // even be on. Hide the whole bar for that one screen; it reappears the
  // moment a type is chosen and jacketSection becomes active.
  const processBarEl = document.querySelector(".process");
  const onTypeStep = Boolean(suitTypeSection && suitTypeSection.classList.contains("active"));
  // Designing for a client: the "Designing for ..." bar inside it still shows.
  if (processBarEl) {
    processBarEl.hidden = onTypeStep && !adminClientDesign;
    processBarEl.classList.toggle("process-notices-only", onTypeStep && !!adminClientDesign);
  }

  const activeStepEl = document.querySelector(".step.active");
  const activeStepId = activeStepEl ? activeStepEl.id : "";
  // Choosing a suit type begins a new suit, so nothing after it counts as
  // reached any more; otherwise remember the furthest page reached.
  const activeIdx = ALL_STEPS.indexOf(activeStepEl);
  if (activeStepEl === suitTypeSection) furthestStepIndex = activeIdx;
  else if (activeIdx > furthestStepIndex && activeStepEl !== confirmationSection) furthestStepIndex = activeIdx;
  document.querySelectorAll(".process-step[data-milestone]").forEach((el) => {
    const milestone = el.getAttribute("data-milestone");
    // "Complete" shares personalInfoSection with "Order", but it stays plain
    // until the order is actually placed -- only Order lights up on that page.
    el.classList.toggle("current", !!activeStepId && milestone !== "ship" && el.getAttribute("data-step") === activeStepId);
    let done = false;
    if (milestone === "jacket") done = jacketDesigner.isComplete();
    else if (milestone === "pants") done = pantsDesigner.isComplete();
    else if (milestone === "vest") done = vestDesigner.isComplete();
    else if (milestone === "measure") done = collectMeasurements().missing.length === 0;
    // Only once the order is placed -- not when the address is filled in,
    // since a signed-in customer's address is prefilled from the start.
    else if (milestone === "ship") done = orderSubmitted;
    else if (milestone === "order") done = orderSubmitted;
    else if (milestone === "preview") done = !!(designPreview && designPreview.status === "done");
    el.classList.toggle("completed", done);
  });
}

// A "Jacket Only" order has no Pants step at all -- per how this was
// scoped, "02 Pants" doesn't just gray out, it's removed from the bar
// entirely and everything after it renumbers to fill the gap (Jacket 01,
// Measure 02, Ship 03, Order 04). Re-run whenever the suit type changes
// (see applySuitType()) so the bar always matches whichever suit is
// currently loaded into the designer.
function updateProcessBarForSuitType() {
  // Toggled via inline style rather than the `hidden` attribute --
  // .process-step sets its own `display:flex`, an author rule with the same
  // specificity as the browser's built-in `[hidden]{display:none}` rule, so
  // `hidden` alone isn't guaranteed to actually hide it. An inline style
  // always wins regardless of specificity. Pants on their own drop the
  // Jacket (and Preview) steps the same way.
  const showStep = (milestone, show) => {
    const stepEl = document.querySelector('.process-step[data-milestone="' + milestone + '"]');
    if (!stepEl) return;
    const dividerEl =
      stepEl.nextElementSibling && stepEl.nextElementSibling.classList.contains("process-divider")
        ? stepEl.nextElementSibling
        : null;
    stepEl.style.display = show ? "" : "none";
    if (dividerEl) dividerEl.style.display = show ? "" : "none";
  };
  showStep("jacket", hasJacketStep());
  showStep("pants", hasPantsStep());
  showStep("vest", hasVestStep());
  showStep("preview", previewStepActive());

  const visibleSteps = Array.from(document.querySelectorAll(".process-step")).filter((el) => el.style.display !== "none");
  visibleSteps.forEach((el, i) => {
    const numEl = el.querySelector(".step-num");
    if (numEl) numEl.textContent = String(i + 1).padStart(2, "0");
  });
}

// Keeps the price shown while actually designing in sync with the suit type
// chosen on suitTypeSection -- the jacket designer's own summary total and
// its intro blurb both mention a price as plain text (there's no per-option
// pricing), so both need to be swapped by hand rather than computed from
// selections.
// Live price of the suit being designed: the price for its fabric tier plus
// the $80 custom lining photo and the $200 full canvas when chosen. Called from every designer
// summary refresh and whenever the suit type changes.
function refreshDesignerPrice() {
  // Until a fabric is picked the price is only the lowest it can be.
  const designFabricPicked = () => {
    try {
      const d = isVestOnlyType(currentSuitType) ? vestDesigner : isPantsOnlyType(currentSuitType) ? pantsDesigner : jacketDesigner;
      return !!d.getSelections().fabric;
    } catch (e) {
      return false;
    }
  };
  let extra = 0;
  try { extra = typeof jacketDesigner !== "undefined" && hasJacketStep() ? jacketSurchargeUsd(jacketDesigner.getSelections()) : 0; } catch (e) { extra = 0; }
  const price = suitPriceForType(currentSuitType, currentFabricTier()) + extra;
  ["totalPrice", "pantsTotalPrice", "vestTotalPrice"].forEach((id) => {
    const el = document.getElementById(id);
    if (el) el.textContent = (designFabricPicked() ? "$" : "From $") + price;
  });
  let costLine = "", barLine = "";
  if (qaShowMyCost && adminCosts && !PRICES_HIDDEN) {
    let jacketSel = null, pantsSel = null;
    try { jacketSel = hasJacketStep() ? jacketDesigner.getSelections() : null; } catch (e) { jacketSel = null; }
    try { pantsSel = hasPantsStep() && !isJacketOnlyType(currentSuitType) ? pantsDesigner.getSelections() : null; } catch (e) { pantsSel = null; }
    let vestSel = null;
    try { vestSel = isVestOnlyType(currentSuitType) ? vestDesigner.getSelections() : null; } catch (e) { vestSel = null; }
    const picked = isVestOnlyType(currentSuitType) ? vestSel && vestSel.fabric : isPantsOnlyType(currentSuitType) ? pantsSel && pantsSel.fabric : jacketSel && jacketSel.fabric;
    costLine = picked ? myCostText(price, itemFactoryCostUsd(currentSuitType, jacketSel, pantsSel, vestSel)) : "Pick a fabric to see your cost";
    const cost = picked ? itemFactoryCostUsd(currentSuitType, jacketSel, pantsSel, vestSel) : null;
    barLine = cost == null ? (picked ? "cost ?" : "") : "make " + moneyText(myCostProfit(price, cost));
    if (liningUploadSurcharge(jacketSel)) costLine += " (photo lining factory cost not included)";
  }
  // The sticky bar under the designer shows the price; the cost line goes
  // right under it (style.css .wiz-price[data-cost]).
  document.querySelectorAll(".wiz-bar .wiz-price").forEach((el) => {
    if (barLine) el.setAttribute("data-cost", barLine);
    else el.removeAttribute("data-cost");
  });
  ["myCostLine", "pantsMyCostLine", "vestMyCostLine"].forEach((id) => {
    const el = document.getElementById(id);
    if (!el) return;
    el.hidden = !costLine;
    el.textContent = costLine;
    el.style.cssText = "margin:4px 0 0;font-size:13px;font-weight:600;color:#1d6b3a";
  });
}
function updatePriceTextForSuitType() {
  const price = suitPriceForType(currentSuitType);
  refreshDesignerPrice();
  const introPriceEl = document.getElementById("jacketPriceText");
  if (introPriceEl) introPriceEl.textContent = "$" + price;
}

// The jacket page's Continue button, and the measurements page's Back
// button, both read differently depending on whether there's a Pants step
// to go to or not.
function updateContinueBackLabelsForSuitType() {
  const continueBtnEl = document.getElementById("continueBtn");
  if (continueBtnEl) continueBtnEl.textContent = hasVestStep() ? "Continue to Vest" : !hasPantsStep() ? (previewStepOn ? "Continue to Preview" : "Continue to Measurements") : "Continue to Pants";
  const continuePantsBtnEl = document.getElementById("continuePantsBtn");
  if (continuePantsBtnEl) continuePantsBtnEl.textContent = previewStepActive() ? "Continue to Preview" : "Continue to Measurements";
  const backToJacketBtnEl = document.getElementById("backToJacketBtn");
  if (backToJacketBtnEl) backToJacketBtnEl.innerHTML = hasVestStep() ? "&larr; Back to Vest" : "&larr; Back to Jacket";
  const continueVestBtnEl = document.getElementById("continueVestBtn");
  if (continueVestBtnEl) continueVestBtnEl.textContent = hasPantsStep() ? "Continue to Pants" : previewStepActive() ? "Continue to Preview" : "Continue to Measurements";
  const backFromVestBtnEl = document.getElementById("backFromVestBtn");
  if (backFromVestBtnEl) backFromVestBtnEl.innerHTML = isVestOnlyType(currentSuitType) ? "&larr; Back" : "&larr; Back to Jacket";
  const vestOnly = isVestOnlyType(currentSuitType);
  const vestTitle = document.getElementById("vestHeadTitle");
  if (vestTitle) vestTitle.textContent = "Design your vest";
  const vestText = document.getElementById("vestHeadText");
  if (vestText) vestText.textContent = vestOnly ? "Choose your fabric and every detail." : "Cut from the same fabric as your suit.";
  const backToDesignerBtnEl = document.getElementById("backToDesignerBtn");
  if (backToDesignerBtnEl) backToDesignerBtnEl.innerHTML = "&larr; Back";
}

// The single entry point for switching which suit type is loaded into the
// designer -- called when a customer picks a card on suitTypeSection, and
// again when restoring a saved draft. Re-renders the measurement fields (so
// a "Jacket Only" order only shows/requires jacket measurements), and keeps
// the progress bar, prices shown while designing, and the Continue/Back
// button wording all in sync with the choice.
function applySuitType(type, level) {
  currentSuitType = ["jacketOnly", "preset", "presetJacket", "pantsOnly", "threePiece", "vestOnly"].indexOf(type) !== -1 ? type : "full";
  const isPreset = type === "preset" || type === "presetJacket";
  // Customization level (Minimal / Basic / Advanced) only applies to a full
  // (or 3-piece) suit or a jacket on its own; anything else is the full designer.
  const fullSuit = currentSuitType === "full" || currentSuitType === "threePiece";
  const levelOk = (fullSuit || currentSuitType === "jacketOnly") && CUSTOMIZATION_LEVELS[level];
  currentLevel = levelOk ? level : "advanced";
  const lv = CUSTOMIZATION_LEVELS[currentLevel];
  jacketDesigner.setPreset(isPreset ? CLASSIC_SUIT_PRESET.jacket : lv.jacket);
  pantsDesigner.setPreset(type === "preset" ? CLASSIC_SUIT_PRESET.pants : fullSuit ? lv.pants : null);
  pantsDesigner.setSameAsEnabled(hasJacketStep());
  vestDesigner.setSameAsEnabled(!isVestOnlyType(currentSuitType));
  vestDesigner.setPreset(isVestOnlyType(currentSuitType) ? VEST_PRESETS.vestOnly : VEST_PRESETS[currentLevel] || VEST_PRESETS.advanced);
  // The vest is chosen up front (Two-Piece / Three-Piece after Full Suit),
  // so the vest designer's Add a Vest answer just follows the suit type.
  if (currentSuitType === "threePiece" && vestDesigner.rawSelections().addVest !== "Add a Vest") vestDesigner.setSelections({ addVest: "Add a Vest" });
  if (currentSuitType === "full" && vestDesigner.rawSelections().addVest !== "No Vest") vestDesigner.setSelections({ addVest: "No Vest" });
  setMeasureMode(measureMode); // rebuilds the fields for this suit type
  updateSamePreviousMeasurementsBanner();
  updateProcessBarForSuitType();
  updatePriceTextForSuitType();
  updateContinueBackLabelsForSuitType();
  updateSizeEstimatePantsFieldsForSuitType();
}

// Wires up the two suit-type cards -- picking one commits the choice and
// moves straight into the jacket designer, same "scroll up before hiding"
// swap every other step transition uses (see goToStep()).
function chooseSuitType(type, level) {
  // Full Suit first asks Two-Piece or Three-Piece (with a vest; Daniel,
  // 2026-11-18: "in full suit right away ask for vest").
  if (type === "full" && !level) {
    showVestPicker();
    return;
  }
  // Then Full Suit (2 or 3 pieces) and Jacket Only ask how much to customize
  // (Minimal / Basic / Advanced, see CUSTOMIZATION_LEVELS in catalog.js).
  if ((type === "full" || type === "threePiece" || type === "jacketOnly") && level === "ask") {
    showLevelPicker(type);
    return;
  }
  hideLevelPicker();
  // (Leaving the Classic Suit preset clears its fixed answers -- see setPreset.)
  applySuitType(type, level);
  // A vest on its own starts straight on the vest designer.
  if (isVestOnlyType(currentSuitType)) {
    vestDesigner.resetToFirstTab();
    usePickedFabric(vestDesigner);
    goToStep(suitTypeSection, vestSection);
    return;
  }
  // Pants on their own start straight on the pants designer.
  if (!hasJacketStep()) {
    pantsDesigner.resetToFirstTab();
    usePickedFabric(pantsDesigner);
    goToStep(suitTypeSection, pantsSection);
    return;
  }
  jacketDesigner.resetToFirstTab();
  usePickedFabric(jacketDesigner);
  goToStep(suitTypeSection, jacketSection);
}
// A fabric picked on the Fabrics page ("Design with this fabric" opens
// ./?fabric=deep-navy, the fabric's name, never its code; see
// openPickedFabric at the end of this file). It waits here until the
// customer has said what they're making, then goes in as their Fabric
// answer and the designer opens on the question after it.
let pickedFabric = null;
function setPickedFabric(opt) {
  pickedFabric = opt;
  const note = document.getElementById("pickedFabricNote");
  if (!note) return;
  note.hidden = !opt;
  if (!opt) return;
  note.querySelector("img").src = opt.img.replace("jacket-fabric-", "fabric-chip-").replace(/\.jpg$/, ".webp?v=2");
  note.querySelector("b").textContent = opt.displayName;
}
function usePickedFabric(designer) {
  if (!pickedFabric || designer.rawSelections().fabric) return;
  // A preset with its own few fabrics may not offer this one: it asks as usual.
  if (!designer.allowedFor("fabric").some((o) => o.name === pickedFabric.name)) return;
  designer.setSelections({ fabric: pickedFabric.name });
  const next = designer.keys.slice(designer.keys.indexOf("fabric") + 1).find((k) => designer.isShown(k) && !designer.isAutoSet(k));
  if (next) designer.setActiveTab(next);
}
const chooseFullSuitBtn = document.getElementById("chooseFullSuitBtn");
const chooseJacketOnlyBtn = document.getElementById("chooseJacketOnlyBtn");
const chooseClassicSuitBtn = document.getElementById("chooseClassicSuitBtn");
if (chooseClassicSuitBtn) chooseClassicSuitBtn.addEventListener("click", () => chooseSuitType("preset"));
const choosePresetJacketBtn = document.getElementById("choosePresetJacketBtn");
if (choosePresetJacketBtn) choosePresetJacketBtn.addEventListener("click", () => chooseSuitType("presetJacket"));
if (chooseFullSuitBtn) chooseFullSuitBtn.addEventListener("click", () => chooseSuitType("full"));
if (chooseJacketOnlyBtn) chooseJacketOnlyBtn.addEventListener("click", () => chooseSuitType("jacketOnly", "ask"));
// The level picker replaces the suit-type cards in place (same section), so
// it needs no step of its own in the progress bar.
let levelPickerType = null;
function showLevelPicker(type) {
  levelPickerType = type;
  const panel = document.getElementById("levelPicker");
  if (!panel) { chooseSuitType(type, "advanced"); return; }
  suitTypeSection.classList.add("level-picking");
  const what = document.getElementById("levelPickerWhat");
  if (what) what.textContent = type === "jacketOnly" ? "jacket" : type === "threePiece" ? "three-piece suit" : "two-piece suit";
  panel.classList.toggle("jacket-only", type === "jacketOnly");
  panel.hidden = false;
  const top = window.scrollY + suitTypeSection.getBoundingClientRect().top - getNavClearance();
  if (window.scrollY > top + 2) window.scrollTo(0, top);
}
function hideLevelPicker() {
  levelPickerType = null;
  suitTypeSection.classList.remove("level-picking");
  const panel = document.getElementById("levelPicker");
  if (panel) panel.hidden = true;
}
// Two-Piece / Three-Piece, asked right after Full Suit. Same in-place swap
// as the level picker below.
function showVestPicker() {
  const panel = document.getElementById("vestPicker");
  if (!panel) { chooseSuitType("full", "ask"); return; }
  hideLevelPicker();
  suitTypeSection.classList.add("level-picking");
  const addon = document.getElementById("vestPickerAddon");
  if (addon) {
    const tiers = FABRIC_PRICE_TIERS.map((t) => t.vestAddonUsd).filter((n) => n > 0);
    // Scott's shows each suit's own price on the right of its row instead.
    const from = (id, key) => {
      const all = FABRIC_PRICE_TIERS.map((t) => t.suitUsd + (key ? t[key] : 0)).filter((n) => n > 0);
      const el = document.getElementById(id);
      if (el && all.length) el.textContent = "From $" + Math.min.apply(null, all);
    };
    from("twoPieceFrom");
    from("threePieceFrom", "vestAddonUsd");
    addon.textContent = tiers.length ? "Add a matching vest from $" + Math.min.apply(null, tiers) + "." : "";
  }
  panel.hidden = false;
  const top = window.scrollY + suitTypeSection.getBoundingClientRect().top - getNavClearance();
  if (window.scrollY > top + 2) window.scrollTo(0, top);
}
function hideVestPicker() {
  const panel = document.getElementById("vestPicker");
  if (panel) panel.hidden = true;
  if (!levelPickerType) suitTypeSection.classList.remove("level-picking");
}
document.querySelectorAll("#vestPicker [data-pieces]").forEach((btn) => {
  btn.addEventListener("click", () => {
    hideVestPicker();
    chooseSuitType(btn.getAttribute("data-pieces") === "3" ? "threePiece" : "full", "ask");
  });
});
const vestPickerBackBtn = document.getElementById("vestPickerBackBtn");
if (vestPickerBackBtn) vestPickerBackBtn.addEventListener("click", hideVestPicker);
document.querySelectorAll("#levelPicker [data-level]").forEach((btn) => {
  btn.addEventListener("click", () => { if (levelPickerType) chooseSuitType(levelPickerType, btn.getAttribute("data-level")); });
});
const levelBackBtn = document.getElementById("levelBackBtn");
// Back from the level picker of a full suit returns to Two-Piece / Three-Piece.
if (levelBackBtn) levelBackBtn.addEventListener("click", () => {
  const wasSuit = levelPickerType === "full" || levelPickerType === "threePiece";
  hideLevelPicker();
  if (wasSuit) showVestPicker();
});
const choosePantsOnlyBtn = document.getElementById("choosePantsOnlyBtn");
if (choosePantsOnlyBtn) choosePantsOnlyBtn.addEventListener("click", () => chooseSuitType("pantsOnly"));
const chooseVestOnlyBtn = document.getElementById("chooseVestOnlyBtn");
if (chooseVestOnlyBtn) chooseVestOnlyBtn.addEventListener("click", () => chooseSuitType("vestOnly"));

// Lets someone click any step in the progress bar at the top to jump straight
// there and edit it -- not just move forward with Continue/Back buttons.
// Jumping backward is always allowed. Jumping forward is allowed only to a
// page already reached before (see furthestStepIndex), and only while every
// page in between is still complete -- a page never reached yet is still
// only reachable with Continue. (The QA nav bar bypasses this entirely, on
// purpose, for internal testing.)
function goToStepById(stepId) {
  const stepEl = document.getElementById(stepId);
  if (!stepEl) return;

  const targetIndex = STEP_ORDER.indexOf(stepId);
  const currentActiveStepEl = ALL_STEPS.find((el) => el.classList.contains("active"));
  const currentIndex = currentActiveStepEl ? STEP_ORDER.indexOf(currentActiveStepEl.id) : -1;
  // The signed-in shop admin can jump to any page, like the QA nav bar.
  if (!currentIsAdmin && targetIndex > -1 && currentIndex > -1 && targetIndex > currentIndex) {
    if (ALL_STEPS.indexOf(stepEl) > furthestStepIndex) {
      alert('Please use "Continue" to move forward one step at a time.');
      return;
    }
    const unfinished = STEP_ORDER.slice(0, targetIndex).find((id) => {
      if (id === "pantsSection" && !hasPantsStep()) return false;
      if (id === "vestSection" && !hasVestStep()) return false;
      if (id === "designer" && !hasJacketStep()) return false;
      return !isStepComplete(id);
    });
    if (unfinished) {
      alert("Please finish this step first: " + STEP_LABELS[unfinished] + ".");
      return;
    }
  }

  const swap = () => {
    // No resetToFirstTab here -- every page opens on the last tab you had
    // open, the same as the Back buttons.
    ALL_STEPS.forEach((el) => el.classList.remove("active"));
    stepEl.classList.add("active");
    if (stepEl === measurementsSection && typeof renderMeasureChrome === "function") renderMeasureChrome();
    if (stepEl === previewSection) setTimeout(updateDesignPreviewPanel, 0);
    if (stepEl === personalInfoSection && typeof renderPersonalChrome === "function") renderPersonalChrome();
    scrollToStepTop(stepEl);
    saveDraft();
  };
  // Same "scroll up before hiding" order as goToStep -- see its comment.
  const currentActiveEl = ALL_STEPS.find((el) => el.classList.contains("active"));
  const hideTop = currentActiveEl ? window.scrollY + currentActiveEl.getBoundingClientRect().top - getNavClearance() : 0;
  if (currentActiveEl && window.scrollY > hideTop + 2) {
    smoothScrollWindowTo(hideTop, swap);
  } else {
    swap();
  }
}
document.querySelectorAll(".process-step[data-step]").forEach((el) => {
  el.addEventListener("click", () => goToStepById(el.getAttribute("data-step")));
});

// Tapping the completion percentage next to a progress bar jumps to the
// earliest thing still left to do: the first unanswered jacket question,
// then pants, then the next page / measurements, then the first empty
// field on the current page.
function goToFirstIncomplete() {
  const active = ALL_STEPS.find((el) => el.classList.contains("active"));
  if (!active) return;
  const designers = hasJacketStep() ? [[jacketSection, jacketDesigner]] : [];
  if (hasPantsStep()) designers.push([pantsSection, pantsDesigner]);
  for (const [sec, des] of designers) {
    const key = des.firstMissingKey();
    if (!key) continue;
    if (sec === active) { des.showTab(key); return; }
    des.setActiveTab(key);
    goToStep(active, sec);
    return;
  }
  const focusFirstEmpty = (inputs) => {
    const el = inputs.find((i) => i && !String(i.value || "").trim());
    if (!el) return;
    smoothScrollWindowTo(window.scrollY + el.getBoundingClientRect().top - getNavClearance() - 120, () => el.focus({ preventScroll: true }));
  };
  const measureInputs = () => activeMeasurements().map((m) => document.getElementById("m_" + m.id));
  if (active === jacketSection || active === pantsSection) {
    // Every design question is answered: on to the page after designing
    // (Preview the first time through), or straight to Measurements once
    // they've been there before.
    const next = furthestStepIndex >= ALL_STEPS.indexOf(measurementsSection) ? measurementsSection : stepAfterDesign();
    goToStep(active, next);
    return;
  }
  if (active === measurementsSection) {
    const b = document.getElementById("measStartBtn");
    if (b && collectMeasurements().missing.length) b.click();
    else focusFirstEmpty(measureInputs());
    return;
  }
  if (active === personalInfoSection) {
    if (collectMeasurements().missing.length) { goToStep(active, measurementsSection); return; }
    focusFirstEmpty(fulfillmentChoice() === "pickup" ? [customerNameInput, customerPhoneInput, customerEmailInput] : [customerNameInput, shippingAddress1Input, shippingCityInput, shippingStateInput, shippingZipInput]);
  }
}
document.addEventListener("click", (e) => {
  if (e.target.closest && e.target.closest(".wiz-pct")) goToFirstIncomplete();
});

// Turns on the Preview page (and its step in the bar) once the suit-picture
// service is set up.
(function initPreviewStep() {
  const el = document.querySelector('.process-step[data-milestone="preview"]');
  if (!el) return;
  suitImagesReady().then((ready) => {
    if (!ready) return;
    previewStepOn = true;
    updateContinueBackLabelsForSuitType();
    updateProcessBarForSuitType();
    updateProcessBar();
  });
})();

// ============================================================
// BROWSER HISTORY -- the browser's Back (and Forward) button steps through the
// customer's own path: previous question in the designer, previous page
// (measurements, order form...), and the homepage -- instead of leaving the
// site. Every change of page or designer question adds one history entry;
// Back re-shows the earlier state without clearing anything they picked.
// ============================================================
(function () {
  let lastKey = null;
  let applying = false;

  function currentKey() {
    const active = ALL_STEPS.find((el) => el.classList.contains("active"));
    const stepId = active ? active.id : "suitTypeSection";
    let tab = "";
    if (stepId === "designer") tab = jacketDesigner.getActiveTab();
    else if (stepId === "pantsSection") tab = pantsDesigner.getActiveTab();
    return (document.body.classList.contains("designing") ? "d" : "h") + "|" + stepId + "|" + tab;
  }

  function sync() {
    if (applying) return;
    const k = currentKey();
    if (k === lastKey) return;
    lastKey = k;
    try { window.history.pushState({ scottsuitsNav: k }, "", window.location.href); } catch (e) { /* history unavailable here */ }
  }
  let timer = null;
  function schedule() {
    if (applying) return;
    clearTimeout(timer);
    timer = setTimeout(sync, 80);
  }
  window.__navChanged = schedule;

  function apply(k) {
    const parts = String(k).split("|");
    const mode = parts[0], stepId = parts[1], tab = parts[2];
    const stepEl = document.getElementById(stepId);
    if (!stepEl) return;
    applying = true;
    try {
      closeLightbox();
      document.querySelectorAll(".how-it-works-overlay.open").forEach((o) => o.classList.remove("open"));
      if (mode === "h") resetDesignStarted(); else markDesignStarted();
      ALL_STEPS.forEach((el) => el.classList.remove("active"));
      stepEl.classList.add("active");
      if (stepId === "designer" && tab) jacketDesigner.setActiveTab(tab);
      if (stepId === "pantsSection" && tab) pantsDesigner.setActiveTab(tab);
      if (stepEl === measurementsSection && typeof renderMeasureChrome === "function") renderMeasureChrome();
      if (stepEl === personalInfoSection && typeof renderPersonalChrome === "function") renderPersonalChrome();
      if (typeof updateProcessBar === "function") updateProcessBar();
      if (stepId === "suitTypeSection" && mode === "h") window.scrollTo(0, 0); else scrollToStepTop(stepEl);
      lastKey = k;
    } finally {
      setTimeout(() => { applying = false; }, 200);
    }
  }

  window.addEventListener("popstate", (e) => {
    const k = e.state && e.state.scottsuitsNav;
    // Same page and question as now (e.g. Back only closed the full-screen
    // suit picture): nothing to change, and don't jump the scroll.
    if (k && k === lastKey) return;
    if (k) apply(k);
  });

  // Watch for page changes made by any of the existing buttons.
  if (window.MutationObserver) {
    const mo = new MutationObserver(schedule);
    ALL_STEPS.forEach((el) => mo.observe(el, { attributes: true, attributeFilter: ["class"] }));
    mo.observe(document.body, { attributes: true, attributeFilter: ["class"] });
  }

  // Reload: the browser keeps this tab's history entry, so put the customer
  // back on the exact page and question they were on (never the
  // confirmation screen -- the draft is gone by then anyway).
  let reloadKey = null;
  try { reloadKey = window.history.state && window.history.state.scottsuitsNav; } catch (e) { /* ignore */ }
  if (reloadKey && String(reloadKey).split("|")[1] !== "confirmationSection") apply(reloadKey);

  // The page the customer landed on counts as the first entry.
  lastKey = currentKey();
  try { window.history.replaceState({ scottsuitsNav: lastKey }, "", window.location.href); } catch (e) { /* ignore */ }
})();

// ============================================================
// TEMP QA NAV BAR -- internal testing only, not for customers.
// Same swap/scroll as goToStepById above, but with the "finish the
// earlier steps first" gate removed, so every page can be reached
// directly to spot-check it. Remove this whole block (and the
// matching HTML block in index.html and CSS block in style.css,
// both marked "TEMP QA NAV BAR") when QA testing is done.
// ============================================================
function qaJumpToStep(stepId) {
  const stepEl = document.getElementById(stepId);
  if (!stepEl) return;

  const swap = () => {
    if (stepId === "designer") jacketDesigner.resetToFirstTab();
    if (stepId === "pantsSection") pantsDesigner.resetToFirstTab();

    ALL_STEPS.forEach((el) => el.classList.remove("active"));
    stepEl.classList.add("active");
    scrollToStepTop(stepEl);
    saveDraft();
    if (stepEl === previewSection) setTimeout(updateDesignPreviewPanel, 0);
  };
  // Same "scroll up before hiding" order as goToStep -- see its comment.
  const currentActiveEl = ALL_STEPS.find((el) => el.classList.contains("active"));
  const hideTop = currentActiveEl ? window.scrollY + currentActiveEl.getBoundingClientRect().top - getNavClearance() : 0;
  if (currentActiveEl && window.scrollY > hideTop + 2) {
    smoothScrollWindowTo(hideTop, swap);
  } else {
    swap();
  }
}
document.querySelectorAll(".qa-nav-btn[data-qa-step]").forEach((el) => {
  el.addEventListener("click", () => {
    setQaToolsOpen(false);
    markDesignStarted(); // or the landing page stays above the step
    qaJumpToStep(el.getAttribute("data-qa-step"));
  });
});

// Underline the step that is open, however it was reached.
function syncQaCurrentStep() {
  document.querySelectorAll(".qa-nav-btn[data-qa-step]").forEach((el) => {
    const step = document.getElementById(el.getAttribute("data-qa-step"));
    const on = !!step && step.classList.contains("active");
    el.classList.toggle("is-current", on);
    if (on) el.setAttribute("aria-current", "step");
    else el.removeAttribute("aria-current");
  });
}
syncQaCurrentStep();
if (window.MutationObserver) {
  const stepWatcher = new MutationObserver(syncQaCurrentStep);
  ALL_STEPS.forEach((el) => stepWatcher.observe(el, { attributes: true, attributeFilter: ["class"] }));
}

// The Tools panel above the bar: closes on a tap elsewhere or Escape.
function setQaToolsOpen(open) {
  const panel = document.getElementById("qaNavTools");
  const btn = document.getElementById("qaNavToolsBtn");
  if (!panel || !btn) return;
  panel.hidden = !open;
  btn.setAttribute("aria-expanded", open ? "true" : "false");
}
(function () {
  const bar = document.getElementById("qaNavBar");
  const btn = document.getElementById("qaNavToolsBtn");
  if (!bar || !btn) return;
  btn.addEventListener("click", () => setQaToolsOpen(btn.getAttribute("aria-expanded") !== "true"));
  document.addEventListener("click", (e) => { if (!bar.contains(e.target)) setQaToolsOpen(false); });
  document.addEventListener("keydown", (e) => { if (e.key === "Escape") setQaToolsOpen(false); });
})();

// Lets testing place a real order without actually paying -- same
// validation and same finalizeOrder() save (Supabase row + notification
// email) as a normal submit, just without the PayPal redirect in between.
// Order Form fields (name, phone, shipping, etc.) still need to be filled
// in first, exactly as collectAndValidateOrderInput() already requires.
//
// The button's label/title reflect whether there's actually a payment step
// to skip (PAYPAL_ENABLED, set above from PAYPAL_BUSINESS_EMAIL in
// config.js). index.html's own markup ships with the "no payment
// configured" wording as its default, since that's today's real state --
// this only overwrites it to the "Skip Payment" wording once PayPal is
// truly turned on, so QA is never told this button bypasses something that
// isn't there.
const qaSkipPaymentBtn = document.getElementById("qaSkipPaymentBtn");
if (qaSkipPaymentBtn) {
  if (PAYMENT_ENABLED) {
    qaSkipPaymentBtn.textContent = "Submit order without payment";
    qaSkipPaymentBtn.title = "Validate + save the order like normal, but skip payment (it shows as Not paid in the admin's Orders list)";
  } else {
    qaSkipPaymentBtn.textContent = "Submit order";
    qaSkipPaymentBtn.title = "No payment is configured (PAYPAL_BUSINESS_EMAIL is blank in config.js) -- this does exactly what the real Submit Order button already does.";
  }
  qaSkipPaymentBtn.addEventListener("click", async () => {
    setQaToolsOpen(false);
    const input = collectAndValidateOrderInput(() => qaSkipPaymentBtn.click());
    if (!input) return;
    await finalizeOrder(input, { skipPayment: true });
  });
}

// Hide/show toggle -- lets QA tuck the bar away while eyeballing a page (it
// covers the bottom of the screen), then bring it back with the small pill
// left in its place. Remembered in localStorage purely as a convenience so
// it stays out of the way across reloads during a testing session; never
// depended on for anything real.
// Shown for this browser after opening the site once with ?qa=1 (?qa=0 opts
// back out), and always while the shop admin is signed in -- see
// refreshAdminStatus(). Customers never see it.
setQaNavAllowed = (function () {
  const bar = document.getElementById("qaNavBar");
  const hideBtn = document.getElementById("qaNavHideBtn");
  const showBtn = document.getElementById("qaNavShowBtn");
  if (!bar || !hideBtn || !showBtn) return null;

  let optedIn = false;
  try {
    const qaParam = new URLSearchParams(location.search).get("qa");
    if (qaParam === "1") localStorage.setItem("qaNavEnabled", "1");
    if (qaParam === "0") localStorage.removeItem("qaNavEnabled");
    optedIn = localStorage.getItem("qaNavEnabled") === "1";
  } catch (e) {
    // Ignore -- stays off.
  }

  function setHidden(hidden) {
    setQaToolsOpen(false);
    bar.hidden = hidden;
    showBtn.hidden = !hidden;
    try {
      localStorage.setItem("qaNavHidden", hidden ? "1" : "0");
    } catch (e) {
      // Ignore -- purely a convenience, fine if it can't persist.
    }
  }

  hideBtn.addEventListener("click", () => setHidden(true));
  showBtn.addEventListener("click", () => setHidden(false));

  let showing = false;
  function apply(admin) {
    const allowed = optedIn || admin;
    if (allowed === showing) return;
    showing = allowed;
    document.body.classList.toggle("qa-allowed", allowed);
    if (!allowed) {
      bar.hidden = true;
      showBtn.hidden = true;
      return;
    }
    // ?qa=1 browsers start tucked away (declutter) unless it was last left
    // open; the admin gets it open unless they last tucked it away.
    let stored = null;
    try {
      stored = localStorage.getItem("qaNavHidden");
    } catch (e) {
      // Ignore -- use the default.
    }
    setHidden(admin ? stored === "1" : stored !== "0");
  }
  apply(currentIsAdmin);
  return apply;
})();

// "Raw Codes" toggle -- flips qaShowRawFabricNames (declared up near
// createDesigner) and immediately re-renders both designers so any fabric
// name already on screen (swatch cards, "Same as Jacket" label, tab
// subtitle, summary panel) updates right away. Remembered in localStorage
// like the hide/show toggle above, for the same reason -- convenience across
// reloads during a testing session, nothing depends on it.
(function () {
  const toggle = document.getElementById("qaRawFabricNamesToggle");
  if (!toggle) return;

  function setRaw(raw) {
    qaShowRawFabricNames = raw;
    toggle.checked = raw;
    jacketDesigner.refreshDisplay();
    pantsDesigner.refreshDisplay();
    try {
      localStorage.setItem("qaShowRawFabricNames", raw ? "1" : "0");
    } catch (e) {
      // Ignore -- purely a convenience, fine if it can't persist.
    }
  }

  toggle.addEventListener("change", () => setRaw(toggle.checked));

  let startRaw = false;
  try {
    startRaw = localStorage.getItem("qaShowRawFabricNames") === "1";
  } catch (e) {
    // Ignore -- default to showing customer-facing names.
  }
  if (startRaw) setRaw(true);
})();
// "My Cost" toggle (admin only): loads the shop's costs once from the
// admin-only shop_costs row, then shows cost and profit on the fabric step and
// under the Estimated Total. Hidden and switched off for anyone else.
setQaMyCostAllowed = (function () {
  const toggle = document.getElementById("qaMyCostToggle");
  const label = document.getElementById("qaMyCostLabel");
  if (!toggle || !label) return null;
  function redraw() {
    jacketDesigner.refreshDisplay();
    pantsDesigner.refreshDisplay();
    refreshDesignerPrice();
  }
  async function setOn(on) {
    if (on && !adminCosts) {
      try {
        const { data, error } = await getSupabase().from("factory_codes").select("data").eq("list", "shop_costs").eq("category", "").maybeSingle();
        const r = data && data.data;
        if (error || !r || !r.cmt || !r.perMeter) throw new Error(error ? error.message : "no cost data saved");
        adminCosts = r;
      } catch (e) {
        toggle.checked = false;
        alert("Couldn\u2019t load your costs: " + (e.message || e));
        return;
      }
    }
    qaShowMyCost = on;
    toggle.checked = on;
    try { localStorage.setItem("qaShowMyCost", on ? "1" : "0"); } catch (e) { /* convenience only */ }
    redraw();
  }
  toggle.addEventListener("change", () => setOn(toggle.checked));
  let started = false;
  return function (admin) {
    label.style.display = admin ? "" : "none";
    if (!admin) {
      if (qaShowMyCost) { qaShowMyCost = false; toggle.checked = false; redraw(); }
      return;
    }
    if (started) return;
    started = true;
    let stored = false;
    try { stored = localStorage.getItem("qaShowMyCost") === "1"; } catch (e) { stored = false; }
    if (stored) setOn(true);
  };
})();
if (setQaMyCostAllowed && currentIsAdmin) setQaMyCostAllowed(true);
// ==================== END TEMP QA NAV BAR ====================

// A reload that lands back on the Preview page (see restoreDraft) fills it
// in too.
if (previewSection.classList.contains("active")) setTimeout(updateDesignPreviewPanel, 0);

// Arriving from the Fabrics page with a fabric (see setPickedFabric). A suit
// still being designed keeps every answer and only its fabric changes; a new
// visit, or one whose suit is already in the cart, starts with "What are we
// building?" and the fabric waiting.
(function openPickedFabric() {
  const slug = new URLSearchParams(location.search).get("fabric");
  if (!slug) return;
  const params = new URLSearchParams(location.search);
  params.delete("fabric");
  const rest = params.toString();
  history.replaceState(history.state, "", location.pathname + (rest ? "?" + rest : "") + location.hash);
  const opt = JACKET_CATALOG.fabric.options.find((o) => String(o.displayName || "").toLowerCase().replace(/[^a-z0-9]+/g, "-") === slug);
  if (!opt || adminEditState || adminRemakeState || orderMeasureTarget) return;
  const main = isVestOnlyType(currentSuitType) ? [vestSection, vestDesigner] : hasJacketStep() ? [jacketSection, jacketDesigner] : [pantsSection, pantsDesigner];
  if (hadTabDraft && pendingCommitIndex === null && main[1].hasUserChoices() && main[1].allowedFor("fabric").some((o) => o.name === opt.name)) {
    main[1].setSelections({ fabric: opt.name });
    main[1].setActiveTab("fabric");
    ALL_STEPS.forEach((el) => el.classList.remove("active"));
    main[0].classList.add("active");
    updateProcessBar();
    scrollToStepTop(main[0]);
    saveDraft();
    return;
  }
  clearDesignerAndForm();
  pendingCommitIndex = null;
  editingCartIndex = null;
  renderCartBar();
  setPickedFabric(opt);
  startDesigning();
})();
