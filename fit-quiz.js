// Fit questionnaire (Daniel, 2026-12-20: "a questionnaire with very
// detailed questions ... guess measurements based on measurements we
// already know work", "body shape questions too", "only for admin").
//
// Shop admin only, in the measuring sections (Daniel, 2026-12-20: "put it
// in the measuring section"): My Account > Measure a Client (fills the
// open client's grid) and the order flow's Measurements step (fills this
// suit). One topic per screen:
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
// In Measure a Client the result shows the client's saved numbers next to
// the estimate (to check it on clients we already know); "Fill in these
// numbers" puts it in their grid, unsaved until Daniel taps Save. Uses
// mcClient / mcRenderGrid / mcCollect / mcKeepDraft / setMeasureMode /
// saveDraft / refreshMeasHub from main.js.
(function () {
  "use strict";

  // Fitted on the proven fits (s = sqrt(weight lb / height in)).
  const FQ_MODEL = {
    chest: [8.19, 63.45], stomach: [-52.07, 96.71], hips: [-4.01, 68.55], shoulder: [13.02, 21.27],
    back: [19.73, 0.798], sleeve: [36.33, 0.374], leg: [-15.39, 1.645],
    bicepR: 0.37, wristR: 0.25, crotchR: 0.65, waistUnderStomach: 6.75,
  };
  // Store size -> our finished cm. Checked on Daniel's own answers vs his
  // proven suit (2026-12-20, fit_quiz_log #1): our slim jacket chest ~ the
  // label size, pants labels run small, inseam + rise for a short leg.
  const FQ_SIZES = { jacket: 1, pants: 9, inseam: 27 };
  // Average cm off when each number was guessed for a client the model
  // had not seen (height + weight only). Drives Good / Fair / Rough.
  const FQ_TEST = { shoulder: 1.7, sleeve_length: 1.7, wrist: 2.2, chest: 5.2, stomach: 5.7, back_jacket: 1.8, bicep: 1.7, hips: 4.8, waist: 5.8, leg_length: 2.5, crotch: 4.7, thigh: 4.6, knee: 3.9, cuff: 3.4 };

  const SHAPES = {
    // Third item = a short plain hint under the picture (Daniel, 2026-12-20:
    // "make it more easy to understand").
    belly: { title: "Belly", note: "Look from the side, standing relaxed. Compare the belly with the chest.", opts: [["flat", "Flat", "Well behind the chest"], ["slight", "Slight", "A little behind the chest"], ["round", "Round", "About even with the chest"], ["big", "Full", "Past the chest"]] },
    seat: { title: "Seat", note: "Look from the side. How much does the seat stick out?", opts: [["flat", "Flat", "Straight down"], ["avg", "Average", "A small curve"], ["full", "Full", "Sticks out"]] },
    thighs: { title: "Thighs", note: "From the front.", opts: [["slim", "Slim"], ["avg", "Average"], ["full", "Full or muscular"]] },
    shoulders: { title: "Shoulders", note: "From the front, compared with the hips.", opts: [["narrow", "Narrow"], ["avg", "Average"], ["broad", "Broad"]] },
    arms: { title: "Upper arms", note: "From the front.", opts: [["slim", "Slim"], ["avg", "Average"], ["full", "Full or muscular"]] },
    posture: { title: "Posture", note: "From the side.", opts: [["forward", "Leans forward"], ["straight", "Straight"], ["back", "Stands back"]] },
    breakLen: { title: "Pants length at the shoe", note: "How the pants bottom meets the shoe.", opts: [["above", "Above shoe", "Sock shows"], ["none", "No break", "Just touches the shoe"], ["slight", "Slight break", "One small fold"], ["full", "Full break", "A deep fold"]] },
    rise: { title: "Where the pants sit", note: "Where the waistband sits, compared with the belly button.", opts: [["low", "Low", "Below the hips"], ["mid", "Medium", "Just below the belly button"], ["high", "High", "At the belly button"]] },
  };
  const STEPS = ["basics", "sizes", "self", "belly", "seat", "thighs", "shoulders", "arms", "posture", "breakLen", "rise", "fit", "result"];
  const KEY = "scottSuitsFitQuiz";
  const OUT = [
    ["chest", "Chest"], ["stomach", "Stomach"], ["shoulder", "Shoulder"], ["sleeve_length", "Sleeve Length"],
    ["bicep", "Bicep"], ["wrist", "Wrist"], ["back_jacket", "Back Jacket"], ["front_jacket", "Front Jacket"],
    ["waist", "Waist"], ["hips", "Hips"], ["crotch", "Full Crotch"], ["thigh", "Thigh"], ["knee", "Knee"],
    ["cuff", "Cuff"], ["leg_length", "Full Pants Length"],
  ];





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
    // Height in two boxes, feet and inches (Daniel, 2026-12-20).
    const ft = num(a.heightFt);
    const H = ft ? clamp(ft, 4, 7) * 12 + (num(a.heightIn) || 0) : parseHeight(a.height);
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
    o.chest = J ? J * 2.54 + FQ_SIZES.jacket : tee ? 0.75 * lin("chest", s) + 0.25 * (tee * 2.54 + 6) : lin("chest", s);
    if (J) conf("chest", 1.4);
    o.shoulder = J ? (lin("shoulder", s) + 0.43 * o.chest) / 2 : lin("shoulder", s);
    o.shoulder += { narrow: -1.5, broad: 1.5 }[a.shoulders] || 0;
    if (J) conf("shoulder", 1.5);

    // Belly/seat scales re-set on Daniel's confirmed answers (2026-12-20:
    // his belly IS flat and seat IS average, fit_quiz_log #4).
    const bellyChest = { flat: -6, slight: -3, round: 0, big: 4 }[a.belly];
    const bellyWaist = { flat: 7, slight: 9.5, round: 12, big: 15 }[a.belly];
    const waistKnown = P ? P * 2.54 + FQ_SIZES.pants : null;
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

    const seatOver = { flat: 8, avg: 14, full: 18 }[a.seat];
    o.hips = waistKnown ? waistKnown + (seatOver != null ? seatOver : 14) : lin("hips", s) + ({ flat: -4, full: 4 }[a.seat] || 0);
    if (waistKnown && a.seat) conf("hips", 1.5);
    else if (waistKnown) conf("hips", 3.8);
    else if (a.seat) conf("hips", 3.5);

    o.thigh = o.hips * ({ slim: 0.59, full: 0.64 }[a.thighs] || 0.61);
    o.knee = Math.max(0.42 * o.hips, 0.67 * o.thigh);
    o.crotch = M.crotchR * o.hips + ({ round: 1, big: 3 }[a.belly] || 0) + ({ low: -3, high: 3 }[a.rise] || 0);
    if (sure.hips !== "rough") { conf("thigh", a.thighs ? 2.5 : 3.5); conf("knee", 2.2); conf("crotch", 2.8); }
    o.cuff = o.hips < 110 ? 33 : o.hips < 120 ? 34 : 36;

    o.bicep = Math.max(35, M.bicepR * o.chest) + ({ slim: -1, full: 3 }[a.arms] || 0);
    o.wrist = clamp(M.wristR * o.chest + (a.arms === "full" ? 0.5 : 0), 25, 31);

    o.back_jacket = lin("back", H) + ({ S: -2, L: 2 }[len] || 0) + ({ forward: 1.5, back: -1 }[a.posture] || 0);
    o.front_jacket = o.back_jacket + 1.5 + (a.belly === "big" ? 1 : 0) + ({ forward: -1, back: 1 }[a.posture] || 0);

    if (selfSleeve) { o.sleeve_length = selfSleeve - 4; conf("sleeve_length", 1); }
    else if (SS) { o.sleeve_length = SS * 2.54 - o.shoulder / 2 - 1.5; conf("sleeve_length", 1.2); }
    else o.sleeve_length = lin("sleeve", H) + ({ S: -1.5, L: 1.5 }[len] || 0);

    if (selfOut) { o.leg_length = selfOut - 2; conf("leg_length", 1); }
    else if (I) { o.leg_length = I * 2.54 + FQ_SIZES.inseam; conf("leg_length", 1.5); }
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
    if (group === "breakLen") {
      // Lower leg and shoe; the hem sits higher or folds more.
      const hem = { above: 70, none: 80, slight: 82, full: 84 }[val];
      const folds = { slight: 1, full: 2 }[val] || 0;
      let f = "";
      for (let i = 0; i < folds; i++) f += '<path d="M27 ' + (hem - 8 - i * 7) + " q13 " + (5 + i) + ' 26 0"/>';
      return svg('<path d="M28 4 L27 ' + hem + '"/><path d="M52 4 L53 ' + hem + '"/><path d="M27 ' + hem + " L53 " + hem + '"/>' + f +
        (val === "above" ? '<path d="M33 ' + (hem + 1) + ' L33 84 M47 ' + (hem + 1) + ' L47 84" opacity="0.5"/>' : "") +
        '<path d="M24 86 C24 82 30 82 32 83 L52 83 C58 83 66 88 70 92 C72 95 70 98 66 98 L24 98 Z"/>');
    }
    if (group === "rise") {
      // Front of the hips with the belly button; the waistband line moves.
      const y = { low: 66, mid: 52, high: 42 }[val];
      return svg('<path d="M22 10 C20 30 20 50 18 70 L22 104"/><path d="M58 10 C60 30 60 50 62 70 L58 104"/><circle cx="40" cy="42" r="1.8"/>' +
        '<path d="M19 ' + y + " L61 " + y + '" stroke-width="5" opacity="0.55"/><path d="M40 ' + (y + 3) + ' L40 104" opacity="0.45"/>');
    }
    return "";
  }

  // ---- rendering: one quiz per container ----
  // mount(root, { key, compareTo(), useLabel, onUse(est) })
  //   compareTo: returns saved measurements to show next to the estimate
  //   onUse: called with the estimate when the admin taps useLabel
  const esc = (t) => String(t).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));

  function mount(root, opts) {
    if (!root || root.dataset.fqMounted) return;
    root.dataset.fqMounted = "1";
    const key = KEY + (opts.key ? "_" + opts.key : "");
    let A = {};
    let step = 0;
    try {
      const d = JSON.parse(localStorage.getItem(key) || "null");
      if (d && d.A) { A = d.A; step = clamp(d.step | 0, 0, STEPS.length - 1); }
    } catch (_) { /* ignore */ }
    const uid = "fq" + Math.random().toString(36).slice(2, 7);
    // "Compare to a client" on the estimate (Daniel, 2026-12-20): any
    // account's saved numbers beside the estimate. Not kept on refresh.
    let picked = null;
    const list = { input: uid + "search", box: uid + "results", msg: uid + "cmsg", seq: 0, pick: (c) => { picked = c; render(); } };
    root.classList.add("fq-root");
    root.innerHTML = '<div class="fq-head" data-r="step"></div><div class="fq-body brand-keep" data-r="body"></div>' +
      '<p class="account-status-msg" data-r="msg" role="status" hidden></p>' +
      '<div class="fq-nav"><button type="button" class="btn-ghost" data-r="back">Back</button><button type="button" class="btn-primary" data-r="next">Next</button></div>';
    const R = (r) => root.querySelector('[data-r="' + r + '"]');
    const say = (t) => { const m = R("msg"); m.textContent = t || ""; m.hidden = !t; };
    const save = () => { try { localStorage.setItem(key, JSON.stringify({ A, step })); } catch (_) { /* private mode */ } };

    function field(id, label, ph, o) {
      o = o || {};
      return '<div class="measure-field fs-field"><label for="' + uid + id + '">' + label + "</label>" +
        '<div class="measure-input-wrap"><input id="' + uid + id + '" data-k="' + id + '" type="text"' + (o.text ? "" : ' inputmode="decimal"') +
        ' placeholder="' + ph + '" autocomplete="off" value="' + esc(A[id] == null ? "" : A[id]) + '">' +
        (o.unit ? '<span class="measure-unit">' + o.unit + "</span>" : "") + "</div></div>";
    }
    function chips(k, list) {
      return '<div class="fq-chips" role="group">' + list.map(([v, l]) =>
        '<button type="button" class="studio-chip' + (A[k] === v ? " active" : "") + '" data-chip="' + k + '" data-v="' + v + '">' + l + "</button>").join("") + "</div>";
    }
    const row = (t, k, list) => '<p class="account-section-note">' + t + "</p>" + chips(k, list);

    // Every comparison is saved with the client (Daniel, 2026-12-20), once
    // per set of answers, so the estimate can be tuned on real answers.
    let lastLog = "";
    function logCompare(e, cm) {
      const c = picked || (opts.compareClient ? opts.compareClient() : null);
      const sig = JSON.stringify([A, c && c.id]);
      if (sig === lastLog || typeof mcCall !== "function") return;
      lastLog = sig;
      mcCall({ action: "save_fit_quiz", answers: A, estimate: e.values, saved: cm, client_id: c ? c.id : "", client_name: c ? c.name || c.email : "" }).catch(() => { lastLog = ""; });
    }
    function resultHtml() {
      const e = estimate(A);
      if (!e) return '<p class="account-section-note">Add height and weight first.</p>';
      const cm = picked ? picked.measurements : opts.compareTo ? opts.compareTo() : null;
      const label = { good: "Good", fair: "Fair", rough: "Rough" };
      const off = [];
      const savedOf = (k) => (cm && cm[k] != null && cm[k] !== "" && +cm[k] > 0 ? +cm[k] : null);
      // Side by side (Daniel, 2026-12-20): when there are saved numbers,
      // columns Estimate | Client | Difference instead of one list.
      const side = OUT.some(([k]) => savedOf(k) != null);
      const who = picked ? (picked.name || picked.email).split(/[\s@]/)[0] : "Saved";
      const band = (d) => (Math.abs(d) <= 2 ? "good" : Math.abs(d) <= 4 ? "fair" : "rough");
      const rows = (side ? '<div class="fq-row fq-side fq-th"><span></span><span>Estimate</span><span>' + esc(who) + "</span><span>Diff</span></div>" : "") + OUT.map(([k, l]) => {
        const v = e.values[k];
        const sv = savedOf(k);
        if (side) {
          let diff = '<span class="fq-dim">—</span>';
          if (sv != null) {
            const d = r5(v - sv);
            off.push(Math.abs(d));
            diff = '<em class="fq-' + band(d) + '">' + (d > 0 ? "+" : "") + d + "</em>";
          }
          return '<div class="fq-row fq-side"><span>' + l + '</span><b class="fq-est-' + e.sure[k] + '">' + v + "</b><b>" + (sv != null ? sv : '<span class="fq-dim">—</span>') + "</b>" + diff + "</div>";
        }
        return '<div class="fq-row"><span>' + l + "</span><b>" + v + ' cm</b><em class="fq-' + e.sure[k] + '">' + label[e.sure[k]] + "</em></div>";
      }).join("");
      const avg = off.length ? r5(off.reduce((x, y) => x + y, 0) / off.length) : null;
      if (side) logCompare(e, cm);
      return "<h4>Estimated finished measurements</h4>" +
        '<p class="account-section-note">Finished suit sizes. Good = usually within 2 cm, Fair = 2 to 4, Rough = more. Check Rough ones in person.</p>' +
        (side ? '<p class="account-section-note">All in cm. Estimate color shows how sure it is; Diff color: green within 2, gold 2 to 4, red more.</p>' : "") +
        (picked ? '<p class="account-section-note"><b>' + esc(picked.name || picked.email) + "</b> · " + (avg != null ? "average " + avg + " cm from their saved numbers" : "no saved numbers yet") + "</p>"
          : avg != null ? '<p class="account-section-note">Average ' + avg + " cm from their saved numbers.</p>" : "") +
        '<div class="fq-table">' + rows + "</div>" +
        (e.notes.length ? '<p class="account-section-note">' + e.notes.map(esc).join(" · ") + "</p>" : "") +
        '<div class="fq-actions"><button type="button" class="btn-primary" data-r="use">' + (opts.useLabel || "Use these numbers") + "</button>" +
        (typeof mcSearch === "function" ? '<button type="button" class="btn-ghost" data-r="compare">' + (picked ? "Compare to another client" : "Compare to a client") + "</button>" : "") +
        '<button type="button" class="btn-ghost" data-r="restart">Start over</button></div>' +
        '<div data-r="find" hidden><div class="measure-field fs-field"><label for="' + list.input + '">Client name or email</label><div class="measure-input-wrap"><input type="search" id="' + list.input + '" data-r="search" autocomplete="off" autocapitalize="none" spellcheck="false" enterkeyhint="search"></div></div>' +
        '<div id="' + list.box + '" class="mc-results brand-keep" aria-live="polite"></div><p class="account-status-msg" id="' + list.msg + '" hidden></p></div>';
    }

    function render() {
      const name = STEPS[step];
      R("step").textContent = name === "result" ? "Estimate" : "Step " + (step + 1) + " of " + (STEPS.length - 1);
      R("back").hidden = step === 0;
      R("next").hidden = name === "result";
      R("next").textContent = STEPS[step + 1] === "result" ? "See estimate" : "Next";
      let h = "";
      if (name === "basics") {
        h = "<h4>The basics</h4>" + '<div class="fq-pair">' + field("heightFt", "Height", "5", { unit: "ft" }) + field("heightIn", "&nbsp;", "10", { unit: "in" }) + "</div>" + field("weight", "Weight", "e.g. 180", { unit: "lb" }) + field("age", "Age", "Optional");
      } else if (name === "sizes") {
        h = '<h4>Sizes that fit them well</h4><p class="account-section-note">Store sizes they wear now and like. Skip any they don\'t know.</p>' +
          row("T-shirt size", "tee", [["S", "S"], ["M", "M"], ["L", "L"], ["XL", "XL"], ["XXL", "XXL"], ["3XL", "3XL"]]) +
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
          '<div class="fq-pics" style="grid-template-columns:repeat(' + g.opts.length + ',1fr)">' + g.opts.map(([v, l, hint]) =>
            '<button type="button" class="fq-pic' + (A[name] === v ? " active" : "") + '" data-chip="' + name + '" data-v="' + v + '">' + picture(name, v) + "<span>" + l + "</span>" + (hint ? "<small>" + hint + "</small>" : "") + "</button>").join("") + "</div>" +
          (name === "shoulders" ? row("Shoulder slope", "slope", [["sloping", "Sloping"], ["avg", "Average"], ["square", "Square"]]) : "");
      } else if (name === "fit") {
        h = "<h4>How they like it</h4>" +
          row("Jacket fit", "jacketFit", [["vslim", "Very slim"], ["slim", "Slim"], ["classic", "Classic"]]) +
          row("Pants fit", "pantsFit", [["vslim", "Very slim"], ["slim", "Slim"], ["straight", "Slim straight"], ["classic", "Classic"]]) +
          row("Fabric", "fabric", [["crisp", "Crisp worsted"], ["soft", "Soft flannel or cashmere"]]);
      } else {
        h = resultHtml();
      }
      R("body").innerHTML = h;
      say("");
    }

    root.addEventListener("input", (ev) => {
      const k = ev.target && ev.target.dataset && ev.target.dataset.k;
      if (k) { A[k] = ev.target.value; save(); }
      if (ev.target && ev.target.dataset && ev.target.dataset.r === "search") {
        clearTimeout(list.timer);
        list.timer = setTimeout(() => mcSearch(false, list), 300);
      }
    });
    root.addEventListener("click", (ev) => {
      const b = ev.target.closest("button");
      if (!b || !root.contains(b)) return;
      if (b.dataset.chip) {
        const k = b.dataset.chip;
        A[k] = A[k] === b.dataset.v ? "" : b.dataset.v;
        // A shape picture moves on by itself; chips stay put.
        if (SHAPES[k] && A[k] && step < STEPS.length - 1) step++;
        save(); render();
        return;
      }
      const r = b.dataset.r;
      if (r === "next") {
        if (STEPS[step] === "basics" && !estimate(A)) { say("Height (feet and inches) and weight are needed."); return; }
        step = Math.min(STEPS.length - 1, step + 1); save(); render();
      } else if (r === "back") {
        step = Math.max(0, step - 1); save(); render();
      } else if (r === "restart") {
        A = {}; step = 0; picked = null; save(); render();
      } else if (r === "compare") {
        const f = R("find");
        f.hidden = !f.hidden;
        if (!f.hidden) { mcSearch(false, list); document.getElementById(list.input).focus(); }
      } else if (r === "use") {
        const e = estimate(A);
        if (e && opts.onUse) opts.onUse(e);
      }
    });
    render();
    return { render };
  }

  // ---- where it lives (admin only; main.js shows/hides the boxes) ----
  function init() {
    // 1) My Account > Measure a Client: estimate for the open client, shown
    //    next to their saved numbers, filled into the grid unsaved.
    const mcBtn = document.getElementById("mcQuizBtn");
    const mcBox = document.getElementById("mcQuiz");
    if (mcBtn && mcBox) {
      let quiz = null;
      mcBtn.addEventListener("click", () => {
        mcBox.hidden = !mcBox.hidden;
        mcBtn.classList.toggle("open", !mcBox.hidden);
        if (!mcBox.hidden) {
          if (!quiz) {
            quiz = mount(mcBox, {
              key: "client",
              useLabel: "Fill in these numbers",
              compareTo: () => (typeof mcClient !== "undefined" && mcClient ? mcClient.measurements : null),
              compareClient: () => (typeof mcClient !== "undefined" ? mcClient : null),
              onUse: (e) => {
                if (typeof mcClient === "undefined" || !mcClient) return;
                const values = Object.assign({}, e.values, { height: e.height, weight: e.weight });
                mcRenderGrid(Object.assign({}, mcClient.measurements || {}, mcCollect(), values), "finished");
                mcKeepDraft();
                mcSay("mcMsg", "Estimated numbers are filled in. Check them, then tap Save.");
                mcBox.hidden = true;
                mcBtn.classList.remove("open");
                document.getElementById("mcGrid").scrollIntoView({ behavior: "smooth", block: "start" });
              },
            });
          } else quiz.render();
        }
      });
    }
    // 2) Order flow > Measurements: fills this suit's measurements. Shown
    //    as a card on the step and as an admin option on the "How would
    //    you like to be measured?" page of the measuring pages (main.js
    //    borrows #fitQuizPanel there and listens for "fitquiz:applied").
    const ordBtn = document.getElementById("fitQuizToggleBtn");
    const ordBox = document.getElementById("fitQuizPanel");
    if (ordBtn && ordBox) {
      let quiz = null;
      const ensure = () => {
        if (quiz) { quiz.render(); return; }
        quiz = mount(ordBox, {
          key: "order",
          useLabel: "Use these measurements",
          onUse: (e) => {
            if (typeof setMeasureMode === "function") setMeasureMode("finished");
            const values = Object.assign({}, e.values, { height: e.height, weight: e.weight });
            MEASUREMENTS.forEach((m) => {
              const el = document.getElementById("m_" + m.id);
              if (el && values[m.id] !== undefined) el.value = values[m.id];
            });
            if (typeof saveDraft === "function") saveDraft();
            if (typeof measWizOpen !== "undefined" && measWizOpen) {
              window.dispatchEvent(new Event("fitquiz:applied"));
              return;
            }
            if (typeof refreshMeasHub === "function") refreshMeasHub();
            ordBox.hidden = true;
            ordBtn.classList.remove("open");
            const note = document.getElementById("fitQuizDone");
            if (note) note.hidden = false;
          },
        });
      };
      window.fitQuizEnsureOrder = ensure;
      ordBtn.addEventListener("click", () => {
        ordBox.hidden = !ordBox.hidden;
        ordBtn.classList.toggle("open", !ordBox.hidden);
        if (!ordBox.hidden) ensure();
      });
    }
  }
  window.fitQuizEstimate = estimate; // for checks in the console
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init);
  else init();
})();
