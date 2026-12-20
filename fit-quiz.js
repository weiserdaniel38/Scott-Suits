// Fit questionnaire (Daniel, 2026-12-20: "a questionnaire with very
// detailed questions ... guess measurements based on measurements we
// already know work", "body shape questions too", "only for admin").
//
// Shop admin only: My Account > Fit Questionnaire. One topic per screen:
// height/weight/age, the sizes that already fit them, two optional
// self-measurements, then body shape pictures (belly, seat, thighs,
// shoulders, arms, posture) and fit/fabric. The result is a full set of
// FINISHED measurements in cm, each marked Good / Fair / Rough.
// Question wording follows Proper Cloth's Smart Sizes (T-shirt size, suit
// jacket size, pants waist/inseam, shirt sleeve, midsection, chest and
// shoulders, seat and legs, jacket/pants fit, break, rise, shoulder slope)
// and Hockerty/Indochino (height, weight, age) (Daniel: "use online
// measurements questions from other sites as reference").
//
// The numbers come from the proven fits of real delivered customers
// (Dec 2026: 8 clients, test accounts left out, pants numbers as corrected
// after the tight-thigh fix). Only the fitted constants live here, never
// a client's numbers. Tested leave-one-out on those 8: see FQ_TEST below.
// When more suits are delivered, refit the constants in FQ_MODEL.
//
// "Compare or fill in a client" shows a client's saved numbers next to the
// estimate (to check the questionnaire on clients we already know), and
// "Fill into Measure a Client" opens their measurements with the estimate
// filled in, unsaved until Daniel checks it and taps Save. Uses mcCall /
// mcSearch / mcOpen / mcKeepDraft from main.js.
(function () {
  "use strict";

  // Fitted on the proven fits (s = sqrt(weight lb / height in)).
  const FQ_MODEL = {
    chest: [8.19, 63.45], stomach: [-52.07, 96.71], hips: [-4.01, 68.55], shoulder: [13.02, 21.27],
    back: [19.73, 0.798], sleeve: [36.33, 0.374], leg: [-15.39, 1.645],
    bicepR: 0.358, wristR: 0.25, crotchR: 0.666, waistUnderStomach: 6.75,
  };
  // Average cm off when each number was guessed for a client the model
  // had not seen (height + weight only). Drives Good / Fair / Rough.
  const FQ_TEST = { shoulder: 1.7, sleeve_length: 1.7, wrist: 2.2, chest: 5.2, stomach: 5.7, back_jacket: 1.8, bicep: 1.7, hips: 4.8, waist: 5.8, leg_length: 2.5, crotch: 4.7, thigh: 4.6, knee: 3.9, cuff: 3.4 };

  const SHAPES = {
    belly: { title: "Belly", note: "From the side, standing relaxed.", opts: [["flat", "Flat"], ["slight", "Slight"], ["round", "Round"], ["big", "Full"]] },
    seat: { title: "Seat", note: "From the side.", opts: [["flat", "Flat"], ["avg", "Average"], ["full", "Full"]] },
    thighs: { title: "Thighs", note: "From the front.", opts: [["slim", "Slim"], ["avg", "Average"], ["full", "Full or muscular"]] },
    shoulders: { title: "Shoulders", note: "From the front, compared with the hips.", opts: [["narrow", "Narrow"], ["avg", "Average"], ["broad", "Broad"]] },
    arms: { title: "Upper arms", note: "From the front.", opts: [["slim", "Slim"], ["avg", "Average"], ["full", "Full or muscular"]] },
    posture: { title: "Posture", note: "From the side.", opts: [["forward", "Leans forward"], ["straight", "Straight"], ["back", "Stands back"]] },
  };
  const STEPS = ["basics", "sizes", "self", "belly", "seat", "thighs", "shoulders", "arms", "posture", "fit", "result"];
  const KEY = "scottSuitsFitQuiz";
  const OUT = [
    ["chest", "Chest"], ["stomach", "Stomach"], ["shoulder", "Shoulder"], ["sleeve_length", "Sleeve Length"],
    ["bicep", "Bicep"], ["wrist", "Wrist"], ["back_jacket", "Back Jacket"], ["front_jacket", "Front Jacket"],
    ["waist", "Waist"], ["hips", "Hips"], ["crotch", "Full Crotch"], ["thigh", "Thigh"], ["knee", "Knee"],
    ["cuff", "Cuff"], ["leg_length", "Full Pants Length"],
  ];

  let A = {}; // answers
  let step = 0;
  let client = null; // picked client to compare / fill in

  const num = (v) => {
    const n = parseFloat(String(v == null ? "" : v).replace(",", "."));
    return isFinite(n) && n > 0 ? n : null;
  };
  // 70, 5'10, 5' 10", 5 10, 5ft10 -> inches
  function parseHeight(v) {
    const t = String(v || "").trim();
    const m = t.match(/^(\d)\s*(?:'|ft|feet|\s)\s*(\d{1,2}(?:\.\d+)?)?\s*(?:"|in)?$/i);
    if (m) return +m[1] * 12 + (m[2] ? +m[2] : 0);
    const n = num(t);
    if (n && n >= 48 && n <= 90) return n;
    if (n && n >= 120 && n <= 230) return n / 2.54; // typed in cm
    return null;
  }
  const r5 = (n) => Math.round(n * 2) / 2;
  const clamp = (n, lo, hi) => Math.min(hi, Math.max(lo, n));

  // Answers -> finished measurements (cm) + how sure each one is.
  function estimate(a) {
    const H = parseHeight(a.height);
    const W = num(a.weight);
    if (!H || !W) return null;
    const M = FQ_MODEL;
    const s = Math.sqrt(W / H);
    const lin = (k, x) => M[k][0] + M[k][1] * x;
    const o = {};
    const sure = {};
    const conf = (k, avgOff) => { sure[k] = avgOff <= 2 ? "good" : avgOff <= 4 ? "fair" : "rough"; };
    Object.keys(FQ_TEST).forEach((k) => conf(k, FQ_TEST[k]));

    const J = num(a.jacket); // jacket size, e.g. 40
    const P = num(a.pantWaist); // pant waist size, e.g. 34
    const I = num(a.inseam); // pant inseam size, e.g. 30
    const SS = num(a.shirtSleeve); // shirt sleeve, e.g. 34
    const selfSleeve = num(a.selfSleeve);
    const selfOut = num(a.selfOutseam);
    const age = num(a.age);
    const len = a.jacketLen || "";

    // T-shirt size (Proper Cloth asks it first): body chest in inches.
    const tee = { S: 36, M: 39, L: 42, XL: 45, XXL: 48, "3XL": 51 }[a.tee];
    // T-shirts are cut loose, so the T-shirt size only nudges the guess.
    o.chest = J ? J * 2.54 + 7 : tee ? 0.75 * lin("chest", s) + 0.25 * (tee * 2.54 + 6) : lin("chest", s);
    if (J) conf("chest", 1.4);
    o.shoulder = J ? (lin("shoulder", s) + 0.43 * o.chest) / 2 : lin("shoulder", s);
    o.shoulder += { narrow: -1.5, broad: 1.5 }[a.shoulders] || 0;
    if (J) conf("shoulder", 1.5);

    const bellyChest = { flat: -12, slight: -8, round: -4, big: 1 }[a.belly];
    const bellyWaist = { flat: 3, slight: 6, round: 9, big: 12 }[a.belly];
    const waistKnown = P ? P * 2.54 + 4 : null;
    const st = [];
    if (bellyChest != null) st.push(o.chest + bellyChest);
    else if (J) st.push(o.chest - 7);
    if (waistKnown) st.push(waistKnown + (bellyWaist != null ? bellyWaist : M.waistUnderStomach));
    if (!st.length) {
      let base = lin("stomach", s);
      if (age && age > 30) base += clamp((age - 30) * 0.15, 0, 5);
      st.push(base);
    }
    o.stomach = st.reduce((x, y) => x + y, 0) / st.length;
    if (J && waistKnown && a.belly) conf("stomach", 1);
    else if ((J || waistKnown) && a.belly) conf("stomach", 2);
    else if (J || waistKnown) conf("stomach", 2.6);
    else if (a.belly) conf("stomach", 3.5);

    o.waist = waistKnown || o.stomach - (bellyWaist != null ? bellyWaist : M.waistUnderStomach);
    if (waistKnown) conf("waist", 0.9);
    else if (a.belly && J) conf("waist", 3.5);

    const seatOver = { flat: 6, avg: 11, full: 15 }[a.seat];
    o.hips = waistKnown ? waistKnown + (seatOver != null ? seatOver : 11) : lin("hips", s) + ({ flat: -4, full: 4 }[a.seat] || 0);
    if (waistKnown && a.seat) conf("hips", 1.5);
    else if (waistKnown) conf("hips", 3.8);
    else if (a.seat) conf("hips", 3.5);

    o.thigh = o.hips * ({ slim: 0.59, full: 0.64 }[a.thighs] || 0.61);
    o.knee = Math.max(0.42 * o.hips, 0.67 * o.thigh);
    o.crotch = M.crotchR * o.hips + ({ round: 1, big: 3 }[a.belly] || 0) + ({ low: -3, high: 3 }[a.rise] || 0);
    if (sure.hips !== "rough") { conf("thigh", a.thighs ? 2.5 : 3.5); conf("knee", 2.2); conf("crotch", 2.8); }
    o.cuff = o.hips < 108 ? 33 : o.hips < 118 ? 34 : 36;

    o.bicep = Math.max(35, M.bicepR * o.chest) + ({ slim: -1, full: 3 }[a.arms] || 0);
    o.wrist = clamp(M.wristR * o.chest + (a.arms === "full" ? 0.5 : 0), 25, 31);

    o.back_jacket = lin("back", H) + ({ S: -2, L: 2 }[len] || 0) + ({ forward: 1.5, back: -1 }[a.posture] || 0);
    o.front_jacket = o.back_jacket + 1.5 + (a.belly === "big" ? 1 : 0) + ({ forward: -1, back: 1 }[a.posture] || 0);

    if (selfSleeve) { o.sleeve_length = selfSleeve - 4; conf("sleeve_length", 1); }
    else if (SS) { o.sleeve_length = SS * 2.54 - o.shoulder / 2 - 1.5; conf("sleeve_length", 1.2); }
    else o.sleeve_length = lin("sleeve", H) + ({ S: -1.5, L: 1.5 }[len] || 0);

    if (selfOut) { o.leg_length = selfOut - 2; conf("leg_length", 1); }
    else if (I) { o.leg_length = I * 2.54 + 26; conf("leg_length", 1.5); }
    else o.leg_length = lin("leg", H);
    o.leg_length += { above: -3, none: -1.5, full: 2 }[a.breakLen] || 0;

    // Fit and fabric (finished numbers are for crisp worsted, slim).
    const kj = { vslim: -0.5, classic: 1 }[a.jacketFit] || 0;
    o.chest += 3 * kj; o.stomach += 3 * kj; o.bicep += 1 * kj;
    const kp = { vslim: -0.5, classic: 1, straight: 0.5 }[a.pantsFit] || 0;
    o.hips += 2 * kp; o.thigh += 2 * kp; o.knee += 1.5 * kp; o.cuff += 1.5 * kp;
    if (a.pantsFit === "straight") o.cuff = Math.max(o.cuff, o.knee - 5);
    if (a.fabric === "soft") { o.thigh -= 3; o.knee -= 2; }
    if (o.cuff < 33 && o.knee < 43) o.cuff = 33;

    const out = {};
    Object.keys(o).forEach((key) => { out[key] = r5(o[key]); });
    sure.front_jacket = sure.back_jacket;
    const notes = [];
    if (a.slope === "sloping") notes.push("Sloping shoulders");
    if (a.slope === "square") notes.push("Square shoulders");
    if (a.posture === "forward") notes.push("Leans forward: check back length in person");
    if (a.posture === "back") notes.push("Stands back: check front length in person");
    if (a.belly === "big") notes.push("Full belly: front rise and front jacket length matter most");
    if (a.brands) notes.push("Fits well: " + a.brands);
    return { values: out, sure, notes, height: r5(H), weight: Math.round(W) };
  }

  // ---- pictures (simple line drawings, admin only) ----
  const svg = (inner) => '<svg viewBox="0 0 80 110" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">' + inner + "</svg>";
  const head = '<circle cx="40" cy="13" r="8"/>';
  function picture(group, val) {
    if (group === "belly") {
      const b = { flat: 0, slight: 5, round: 10, big: 16 }[val];
      return svg('<circle cx="38" cy="13" r="8"/><path d="M38 21v6"/><path d="M30 27 C27 45 28 60 30 72 L31 104"/><path d="M44 27 C47 35 46 40 45 44 C' + (45 + b) + " 48 " + (47 + b) + " 62 " + (44 + b * 0.4) + ' 72 L45 104"/>');
    }
    if (group === "seat") {
      const b = { flat: 0, avg: 5, full: 10 }[val];
      return svg('<circle cx="42" cy="13" r="8"/><path d="M42 21v6"/><path d="M50 27 C52 45 50 60 49 72 L48 104"/><path d="M36 27 C33 40 34 50 35 56 C' + (34 - b) + " 62 " + (33 - b) + " 72 " + (35 - b * 0.3) + ' 78 L36 104"/>');
    }
    if (group === "thighs") {
      const w = { slim: 0, avg: 3, full: 6 }[val];
      return svg(head + '<path d="M28 23h24"/><path d="M27 23 L25 58"/><path d="M53 23 L55 58"/>' +
        '<path d="M25 58 C' + (24 - w) + " 70 " + (26 - w * 0.6) + ' 80 28 104"/><path d="M40 62 C' + (40 - w * 0.2) + ' 80 37 90 36 104"/>' +
        '<path d="M55 58 C' + (56 + w) + " 70 " + (54 + w * 0.6) + ' 80 52 104"/><path d="M40 62 C' + (40 + w * 0.2) + ' 80 43 90 44 104"/>');
    }
    if (group === "shoulders") {
      const w = { narrow: -5, avg: 0, broad: 6 }[val];
      return svg(head + '<path d="M40 21v4"/><path d="M' + (25 - w) + " 30 C" + (30 - w * 0.5) + " 25 " + (50 + w * 0.5) + " 25 " + (55 + w) + ' 30"/>' +
        '<path d="M' + (25 - w) + ' 30 L28 70 L30 104"/><path d="M' + (55 + w) + ' 30 L52 70 L50 104"/>');
    }
    if (group === "arms") {
      const w = { slim: 0, avg: 2.5, full: 5 }[val];
      return svg(head + '<path d="M26 28 C30 25 50 25 54 28"/><path d="M28 30 L30 70 L31 104"/><path d="M52 30 L50 70 L49 104"/>' +
        '<path d="M24 29 C' + (16 - w) + " 40 " + (17 - w) + ' 52 19 62 L17 82"/><path d="M27 34 C' + (24 - w * 0.3) + ' 46 24 56 24 64 L22 82"/>' +
        '<path d="M56 29 C' + (64 + w) + " 40 " + (63 + w) + ' 52 61 62 L63 82"/><path d="M53 34 C' + (56 + w * 0.3) + ' 46 56 56 56 64 L58 82"/>');
    }
    if (group === "posture") {
      const t = { forward: 7, straight: 0, back: -5 }[val];
      return svg('<circle cx="' + (40 + t) + '" cy="13" r="8"/><path d="M' + (40 + t * 0.9) + " 21 C" + (36 + t * 0.6) + " 40 " + (37 + t * 0.2) + ' 60 40 72 L40 104"/>' +
        '<path d="M' + (46 + t * 0.9) + " 24 C" + (52 + t * 0.4) + ' 40 49 60 46 72 L46 104" opacity="0.45"/>');
    }
    return "";
  }

  // ---- rendering ----
  const $ = (id) => document.getElementById(id);
  function save() {
    try { localStorage.setItem(KEY, JSON.stringify({ A, step })); } catch (_) { /* private mode */ }
  }
  function load() {
    try {
      const d = JSON.parse(localStorage.getItem(KEY) || "null");
      if (d && d.A) { A = d.A; step = clamp(d.step | 0, 0, STEPS.length - 1); }
    } catch (_) { /* ignore */ }
  }
  function field(id, label, ph, opts) {
    opts = opts || {};
    return '<div class="measure-field fs-field"><label for="fq_' + id + '">' + label + "</label>" +
      '<div class="measure-input-wrap"><input id="fq_' + id + '" data-k="' + id + '" ' + (opts.text ? 'type="text"' : 'type="text" inputmode="decimal"') +
      ' placeholder="' + ph + '" autocomplete="off" value="' + String(A[id] == null ? "" : A[id]).replace(/"/g, "&quot;") + '">' +
      (opts.unit ? '<span class="measure-unit">' + opts.unit + "</span>" : "") + "</div></div>";
  }
  function chips(key, list) {
    return '<div class="fq-chips" role="group">' + list.map(([v, l]) =>
      '<button type="button" class="studio-chip' + (A[key] === v ? " active" : "") + '" data-chip="' + key + '" data-v="' + v + '">' + l + "</button>").join("") + "</div>";
  }

  function render() {
    const box = $("fqBody");
    if (!box) return;
    const name = STEPS[step];
    $("fqStep").textContent = name === "result" ? "Estimate" : "Step " + (step + 1) + " of " + (STEPS.length - 1);
    $("fqBack").hidden = step === 0;
    $("fqNext").hidden = name === "result";
    $("fqNext").textContent = STEPS[step + 1] === "result" ? "See estimate" : "Next";
    let h = "";
    if (name === "basics") {
      h = "<h4>The basics</h4>" + field("height", "Height", "e.g. 5'10 or 70", { unit: "in" }) + field("weight", "Weight", "e.g. 180", { unit: "lb" }) + field("age", "Age", "Optional");
    } else if (name === "sizes") {
      h = '<h4>Sizes that fit them well</h4><p class="account-section-note">Store sizes they wear now and like. Skip any they don\'t know.</p>' +
        '<p class="account-section-note">T-shirt size</p>' + chips("tee", [["S", "S"], ["M", "M"], ["L", "L"], ["XL", "XL"], ["XXL", "XXL"], ["3XL", "3XL"]]) +
        field("jacket", "Suit jacket size", "e.g. 40", { unit: "in" }) + chips("jacketLen", [["S", "Short"], ["R", "Regular"], ["L", "Long"]]) +
        field("pantWaist", "Pants waist size", "e.g. 34", { unit: "in" }) + field("inseam", "Pants inseam size", "e.g. 30", { unit: "in" }) +
        field("shirtSleeve", "Dress shirt sleeve", "e.g. 34", { unit: "in" }) + field("brands", "Brands that fit well", "Optional, e.g. Suitsupply slim", { text: true });
    } else if (name === "self") {
      h = '<h4>Two quick measurements</h4><p class="account-section-note">Optional. These make sleeve and pants length close to exact.</p>' +
        field("selfSleeve", "Sleeve: shoulder bone to middle knuckle, arm relaxed", "e.g. 66", { unit: "cm" }) +
        field("selfOutseam", "Outseam: top of the pants, down the side, to the floor, no shoes", "e.g. 104", { unit: "cm" });
    } else if (SHAPES[name]) {
      const g = SHAPES[name];
      h = "<h4>" + g.title + '</h4><p class="account-section-note">' + g.note + " Tap the closest.</p>" +
        '<div class="fq-pics" style="grid-template-columns:repeat(' + g.opts.length + ',1fr)">' + g.opts.map(([v, l]) =>
          '<button type="button" class="fq-pic' + (A[name] === v ? " active" : "") + '" data-chip="' + name + '" data-v="' + v + '">' + picture(name, v) + "<span>" + l + "</span></button>").join("") + "</div>" +
        (name === "shoulders" ? '<p class="account-section-note">Shoulder slope</p>' + chips("slope", [["sloping", "Sloping"], ["avg", "Average"], ["square", "Square"]]) : "");
    } else if (name === "fit") {
      const row = (t, k, list) => '<p class="account-section-note">' + t + "</p>" + chips(k, list);
      h = "<h4>How they like it</h4>" +
        row("Jacket fit", "jacketFit", [["vslim", "Very slim"], ["slim", "Slim"], ["classic", "Classic"]]) +
        row("Pants fit", "pantsFit", [["vslim", "Very slim"], ["slim", "Slim"], ["straight", "Slim straight"], ["classic", "Classic"]]) +
        row("Pants break", "breakLen", [["above", "Above shoe"], ["none", "No break"], ["slight", "Slight"], ["full", "Full"]]) +
        row("Pants rise", "rise", [["low", "Low"], ["mid", "Medium"], ["high", "High"]]) +
        row("Fabric", "fabric", [["crisp", "Crisp worsted"], ["soft", "Soft flannel or cashmere"]]);
    } else {
      h = resultHtml();
    }
    box.innerHTML = h;
    $("fqMsg").hidden = true;
  }

  function resultHtml() {
    const e = estimate(A);
    if (!e) return '<p class="account-section-note">Add height and weight first.</p>';
    const cm = client && client.measurements ? client.measurements : null;
    const label = { good: "Good", fair: "Fair", rough: "Rough" };
    let rows = "";
    let off = [];
    OUT.forEach(([k, l]) => {
      const v = e.values[k];
      const sv = cm && cm[k] != null && cm[k] !== "" ? +cm[k] : null;
      let cmp = "";
      if (sv != null) {
        const d = r5(v - sv);
        off.push(Math.abs(d));
        cmp = '<span class="fq-saved">saved ' + sv + " (" + (d > 0 ? "+" : "") + d + ")</span>";
      }
      rows += '<div class="fq-row"><span>' + l + "</span><b>" + v + ' cm</b><em class="fq-' + e.sure[k] + '">' + label[e.sure[k]] + "</em>" + cmp + "</div>";
    });
    const avg = off.length ? r5(off.reduce((x, y) => x + y, 0) / off.length) : null;
    return "<h4>Estimated finished measurements</h4>" +
      '<p class="account-section-note">Finished suit sizes. Good = usually within 2 cm, Fair = 2 to 4, Rough = more. Check Rough ones in person.</p>' +
      (client ? '<p class="account-section-note"><b>' + esc(client.name || client.email) + "</b>" + (avg != null ? " · average " + avg + " cm from their saved numbers" : " · no saved numbers yet") + "</p>" : "") +
      '<div class="fq-table">' + rows + "</div>" +
      (e.notes.length ? '<p class="account-section-note">' + e.notes.map(esc).join(" · ") + "</p>" : "") +
      '<div class="fq-actions">' +
      (client ? '<button type="button" class="btn-primary" id="fqFill">Fill into Measure a Client</button>' : "") +
      '<button type="button" class="btn-ghost" id="fqPick">' + (client ? "Change client" : "Compare or fill in a client") + "</button>" +
      '<button type="button" class="btn-ghost" id="fqRestart">Start over</button></div>' +
      '<div id="fqClientFind" hidden><div class="measure-field fs-field"><label for="fqSearch">Client name or email</label><div class="measure-input-wrap"><input type="search" id="fqSearch" autocomplete="off" autocapitalize="none" spellcheck="false"></div></div><div id="fqResults" class="mc-results brand-keep" aria-live="polite"></div></div>';
  }
  const esc = (t) => String(t).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));

  function fillClient() {
    const e = estimate(A);
    if (!e || !client || typeof mcOpen !== "function") return;
    const values = Object.assign({}, e.values, { height: e.height, weight: e.weight, measure_type: "finished" });
    mcOpen(Object.assign({}, client, { measurements: Object.assign({}, client.measurements || {}, values) }));
    if (typeof mcKeepDraft === "function") mcKeepDraft();
    mcSay("mcMsg", "Estimated numbers from the questionnaire are filled in. Check them, then tap Save.");
    const sec = $("adminMeasureClientSection");
    if (sec) { sec.open = true; sec.scrollIntoView({ behavior: "smooth", block: "start" }); }
  }

  const FQ_LIST = { input: "fqSearch", box: "fqResults", msg: "fqMsg", seq: 0, pick: (c) => { client = c; render(); } };
  let searchTimer = null;

  function init() {
    const section = $("adminFitQuizSection");
    if (!section) return;
    load();
    section.addEventListener("toggle", () => { if (section.open) render(); });
    section.addEventListener("input", (ev) => {
      const k = ev.target && ev.target.dataset && ev.target.dataset.k;
      if (k) { A[k] = ev.target.value; save(); }
      if (ev.target && ev.target.id === "fqSearch") {
        clearTimeout(searchTimer);
        searchTimer = setTimeout(() => mcSearch(false, FQ_LIST), 300);
      }
    });
    section.addEventListener("click", (ev) => {
      const b = ev.target.closest("button");
      if (!b || !section.contains(b)) return;
      if (b.dataset.chip) {
        const k = b.dataset.chip;
        A[k] = A[k] === b.dataset.v ? "" : b.dataset.v;
        save();
        const picStep = !!SHAPES[k];
        render();
        if (picStep && A[k] && step < STEPS.length - 1) { step++; save(); render(); }
        return;
      }
      if (b.id === "fqNext") {
        if (STEPS[step] === "basics" && !estimate(A)) {
          mcSay("fqMsg", "Height and weight are needed. Height like 5'10 or 70.");
          return;
        }
        step = Math.min(STEPS.length - 1, step + 1); save(); render();
      } else if (b.id === "fqBack") {
        step = Math.max(0, step - 1); save(); render();
      } else if (b.id === "fqRestart") {
        A = {}; step = 0; client = null; save(); render();
      } else if (b.id === "fqPick") {
        const f = $("fqClientFind");
        f.hidden = !f.hidden;
        if (!f.hidden) { mcSearch(false, FQ_LIST); $("fqSearch").focus(); }
      } else if (b.id === "fqFill") {
        fillClient();
      }
    });
  }
  window.fitQuizEstimate = estimate; // for checks in the console
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init);
  else init();
})();
