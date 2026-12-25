// ---------------------------------------------------------------------
// Phone Body Scan (Daniel, 2026-11-03)
//
// "Scan my body with my phone" on the Measurements step. The customer
// faces the phone in the "goalpost" pose (upper arms out at shoulder
// height, elbows bent, forearms straight up, fists closed), then keeps
// that pose and turns around once,
// slowly (like MTailor). The phone measures every frame as they turn and
// works out their BODY measurements (the factory's body list, the optional
// positions too), using their height for the scale.
//
// HIDDEN FOR NOW (Daniel: "don't add yet"): index.html only loads this
// file, and shows the card, when the page address has ?bodyscan=1.
//
// How it works, all on the customer's own phone (nothing is recorded or
// uploaded; only numbers are kept):
//   1. Google's MediaPipe Pose Landmarker ("full" model, loaded from the
//      jsDelivr / Google model CDN only when the scan opens) finds 33 body
//      points and an outline of the person in each video frame.
//   2. Height in pixels (top of the head to the floor) against the height
//      the customer typed gives centimeters per pixel, frame by frame.
//   3. The facing-the-phone frames give the lengths (arm, outseam, nape to waist,
//      ...) and the leg and arm widths.
//   4. While turning, each frame gives the body's width at the chest,
//      stomach, waist, seat and neck, and the turn angle (from how far
//      apart the shoulders look). Girth = pi x the average width over the
//      turn (Cauchy's formula: true for any convex outline, which is what
//      a tape measure follows), so no shape guess is needed. The
//      hips, thighs and crotch lean on men's sizes for
//      the same height and weight (see MEN).
//   5. The customer checks the numbers; our tailor reviews every scanned
//      order before it goes to the factory (the scan is written into the
//      order text, extra optional factory positions included).
//
// Accuracy: the turn-around girths need no shape guess; the lengths and
// leg girths still use first-guess corrections from standard body
// proportions (BODY_SHAPE_K, ARM_SHOULDER_POINT_CM, NAPE_ABOVE_SHOULDER,
// SHOULDER_JOINT_TO_POINTS_CM) that should be tuned against real tape
// measurements of scanned people.
//
// The geometry (BodyScanGeometry) is plain math with no DOM, so it can be
// tested in Node (scripts/test-body-scan.js).
// ---------------------------------------------------------------------
(function (root) {
  // Cross-section shape corrections: real girth / ellipse perimeter from
  // the front width and side depth. Human sections are rounder-cornered
  // rectangles more than ellipses, chest most of all.
  const BODY_SHAPE_K = { chest: 1.08, stomach: 1.04, waist: 1.04, seat: 1.05, thigh: 1.05, neck: 1.06, calf: 1.03 };
  // Shoulder point sits above and outside the shoulder joint the pose
  // model finds, so the arm length gets this much added (cm).
  const ARM_SHOULDER_POINT_CM = 4;
  // The arm is measured to the big knuckle of the middle finger, less 4 cm
  // (catalog.js body_sleeve); the model's points stop at the wrist, about
  // 9.5 cm before that knuckle.
  const ARM_PAST_WRIST_CM = 5.5;
  // Crotch below the hip joints, as a share of the torso (0.27-0.29 on a
  // man in fitted trousers). A gap that only starts lower than the limit is
  // the hem of loose shorts, not the crotch.
  const CROTCH_BELOW_HIP = 0.24, CROTCH_LIMIT = 0.36;
  // Neck girth from its front width: a neck is a little deeper than wide.
  const NECK_FROM_WIDTH = Math.PI * 1.1;
  // Raised arms flex the upper arm, so the bicep reads bigger than a tape
  // with the arms down. The chest goes the other way: Dovid's tape says 99.5
  // with his arms up and 106 with them down (Daniel, 2026-12-25). Set from Daniel's
  // three scans on 2026-12-22 against his well-fitting suit; check them again
  // when other people with known sizes have scanned.
  // 1.06 is that tape's own ratio, a fact about arms, not about the camera.
  const ARMS_UP_K = { chest: 1.06, bicep: 0.94 };
  // The first leg readings were not steady: Daniel's four scans, all in tight
  // boxers, read his hips 107-116.5 and his thigh 51-75 (side-on both legs
  // counted as one, and thighs that touch hide the crotch). For now those
  // numbers come from men's sizes for the same height and weight:
  // straight-line fits to the 4,082 men in the US Army's ANSUR II survey
  // (cm, kg; typical miss: hips 2.6, thigh 1.8, crotch 3.2, calf 1.6). The
  // scanned hips then pull the hips part of the way, and the rest with them.
  const MEN = {
    seat: (h, kg) => 80.84 - 0.1401 * h + 0.5346 * kg,
    thigh: (h, kg, seat) => 17.61 - 0.111 * h + 0.1357 * kg + 0.5179 * seat,
    crotch: (h, seat) => -0.7 + 0.1292 * h + 0.3948 * seat,
    calf: (h, kg) => 35.1 - 0.0684 * h + 0.1888 * kg,
    waist: (h, kg) => 102.49 - 0.4358 * h + 0.7962 * kg, // at the navel; typical miss 4.4
    chest: (h, kg) => 103.64 - 0.2909 * h + 0.6235 * kg,
    bicep: (h, kg) => 38.03 - 0.1223 * h + 0.2253 * kg, // flexed
    neck: (h, kg) => 40.78 - 0.0851 * h + 0.1629 * kg,
    // Shoulder bone to wrist bone, plus 1.5 to where our arm length ends.
    sleeve: (h, kg) => -4.26 + 0.3628 * h - 0.0017 * kg + 1.5,
  };
  // One scan of a person differs from the next by a few cm (breathing, how
  // high the arms are, an elbow pointing at the phone). So each of these is
  // mostly the scan, steadied by the usual size for that height and weight:
  // share of the scan = survey miss^2 / (survey miss^2 + scan-to-scan spread^2),
  // spreads from repeat scans (one man's five). The chest counts least: against
  // a tape with the arms down, Dovid's read 13 cm small (92.9, tape 106) while
  // Daniel's read a few cm big, so the scan's own miss is about 8 cm against
  // the survey's 4 (4^2 / (4^2 + 8^2) = 0.2). Same rule for everyone; nothing here
  // is set from anyone's own suit numbers.
  const SCAN_SHARE = { chest: 0.2, bicep: 0.6, neck: 0.5, sleeve: 0.45, thigh: 0.3, waist: 0.85 };
  // An arm that points a little at the phone only ever looks shorter, never
  // longer, so a short reading counts for less than a long one.
  const SLEEVE_SHORT_SHARE = 0.2;
  // Baggy shorts and a loose shirt (Dovid, 2026-12-25, in boxers and an
  // undershirt) are wider than the body: the waist read 7 cm big and the thigh
  // was all cloth. With loose clothes the waist and stomach count for less,
  // and the hips and thigh come from height and weight alone.
  const LOOSE_WAIST_SHARE = 0.45;
  // Loose shorts end in a step: the outline is far wider at the hem than the
  // two bare legs just under it. On skin or tight shorts it narrows smoothly
  // (1.1 on Daniel in tight boxers, 1.6 on Dovid in baggy ones).
  const LOOSE_HEM = 1.3;
  function hemStep(rows) {
    for (let i = 1; i + 2 < rows.length; i++) {
      const above = rows[i - 1][0], legs = rows[i + 2][0] + rows[i + 2][1];
      if (rows[i - 1][0] === rows[i - 1][1] && rows[i][0] < above * 0.75 && legs > 0) return above / legs;
    }
    return NaN;
  }
  // How far the scan moves the hips away from the height-and-weight size:
  // the survey's miss against how much the scans differ.
  const SEAT_SCAN_SHARE = 0.3;
  // Leg heights (share of height from the top of the head) saved with each
  // admin comparison, to work out a real thigh reading from.
  const LEG_ROWS = [], LEG_LEVELS = [];
  // Raised arms lift the shoulder joints, so the chest level (a share of the
  // torso below them) may sit above the fullest part. Bare-chested, Dovid read
  // 93 twice (2026-12-25). The girth at each of these is saved with an admin
  // comparison, to find the right level against a tape; it changes no number.
  const CHEST_LEVELS = [0.26, 0.31, 0.36, 0.41, 0.46];
  for (let q = 44; q <= 80; q++) LEG_ROWS.push(q / 100);
  for (let q = 46; q <= 68; q += 2) LEG_LEVELS.push(q / 100);
  // Nape (the bone at the back of the neck) above the shoulder joints, as a
  // share of height (standard proportions: about 0.055 of height).
  const NAPE_ABOVE_SHOULDER = 0.055;
  // Torso levels as a share of the shoulder-joint to hip-joint distance.
  const LEVEL = {
    armpit: [0.22, 0.27],
    chest: [0.27, 0.35],
    naturalWaist: [0.45, 0.75],
    stomach: 0.72,
    trouserWaist: 0.8,
    seat: [0.92, 1.2],
    highStomach: [0.5, 1.0],
  };

  // Tailor's shoulder (point to point over the back) is about this much
  // more than the distance between the shoulder joints the model finds.
  const SHOULDER_JOINT_TO_POINTS_CM = 9;
  // A spin is split into this many 15-degree slices of half a turn.
  const SPIN_BINS = 12;

  function ellipsePerimeter(width, depth) {
    const a = width / 2, b = depth / 2;
    if (!(a > 0) || !(b > 0)) return NaN;
    const h = Math.pow(a - b, 2) / Math.pow(a + b, 2);
    return Math.PI * (a + b) * (1 + (3 * h) / (10 + Math.sqrt(4 - 3 * h)));
  }
  function median(arr) {
    const v = arr.filter((x) => typeof x === "number" && isFinite(x)).sort((a, b) => a - b);
    if (!v.length) return NaN;
    const m = Math.floor(v.length / 2);
    return v.length % 2 ? v[m] : (v[m - 1] + v[m]) / 2;
  }
  // Spread of a set of frame values (median absolute deviation, scaled).
  function spread(arr) {
    const v = arr.filter((x) => isFinite(x));
    if (v.length < 2) return 0;
    const m = median(v);
    return 1.4826 * median(v.map((x) => Math.abs(x - m)));
  }
  const avg = (a, b) => (a + b) / 2;
  const lerp = (a, b, t) => a + (b - a) * t;

  // A person mask: { data: Float32Array (0..1), width, height }.
  function maskTools(mask) {
    const w = mask.width, h = mask.height, d = mask.data;
    const inside = (x, y) => {
      x = Math.round(x); y = Math.round(y);
      if (x < 0 || y < 0 || x >= w || y >= h) return false;
      return d[y * w + x] > 0.5;
    };
    // The run of person pixels on row y that contains (or is nearest to) x0.
    function segment(y, x0, searchFrac) {
      y = Math.round(y);
      if (y < 0 || y >= h) return null;
      let x = Math.round(x0);
      if (!inside(x, y)) {
        const r = Math.round(w * (searchFrac || 0.03));
        let found = null;
        for (let k = 1; k <= r && found === null; k++) {
          if (inside(x - k, y)) found = x - k;
          else if (inside(x + k, y)) found = x + k;
        }
        if (found === null) return null;
        x = found;
      }
      let l = x, r2 = x;
      while (l > 0 && inside(l - 1, y)) l--;
      while (r2 < w - 1 && inside(r2 + 1, y)) r2++;
      return { l, r: r2, w: r2 - l + 1 };
    }
    // Width of that run, as the median of 5 rows around y (less noise).
    function widthAt(y, x0, searchFrac) {
      const ws = [];
      for (let k = -2; k <= 2; k++) {
        const s = segment(y + k, x0, searchFrac);
        if (s) ws.push(s.w);
      }
      return ws.length >= 3 ? median(ws) : NaN;
    }
    // Width across a body part along the line through p perpendicular to
    // direction dir (for the upper arm, which slants in the A-pose).
    function crossWidth(p, dir, maxLen) {
      const len = Math.hypot(dir.x, dir.y) || 1;
      const nx = -dir.y / len, ny = dir.x / len;
      if (!inside(p.x, p.y)) return NaN;
      let a = 0, b = 0;
      while (a < maxLen && inside(p.x + nx * (a + 1), p.y + ny * (a + 1))) a++;
      while (b < maxLen && inside(p.x - nx * (b + 1), p.y - ny * (b + 1))) b++;
      if (a >= maxLen || b >= maxLen) return NaN;
      return a + b + 1;
    }
    // Top of the head: first row (from the top) with person pixels near x.
    function topNear(x, halfBand, untilY) {
      const x0 = Math.max(0, Math.round(x - halfBand)), x1 = Math.min(w - 1, Math.round(x + halfBand));
      for (let y = 0; y < Math.min(h, untilY); y++) {
        let n = 0;
        for (let xx = x0; xx <= x1; xx++) if (d[y * w + xx] > 0.5) n++;
        if (n >= 2) return y;
      }
      return NaN;
    }
    // Floor contact: last row (from the bottom) with person pixels in the
    // band of columns around the feet.
    function bottomNear(xa, xb, fromY) {
      const x0 = Math.max(0, Math.round(Math.min(xa, xb))), x1 = Math.min(w - 1, Math.round(Math.max(xa, xb)));
      for (let y = h - 1; y > fromY; y--) {
        let n = 0;
        for (let xx = x0; xx <= x1; xx++) if (d[y * w + xx] > 0.5) n++;
        if (n >= 3) return y;
      }
      return NaN;
    }
    return { w, h, inside, segment, widthAt, crossWidth, topNear, bottomNear };
  }

  // Landmarks (normalized 0..1) to mask pixels.
  function px(lms, mask) {
    return lms.map((p) => ({ x: p.x * mask.width, y: p.y * mask.height, v: p.visibility == null ? 1 : p.visibility }));
  }

  // The front photo: heights, widths and lengths in pixels.
  function measureFrontFrame(landmarks, mask) {
    const m = maskTools(mask);
    const P = px(landmarks, mask);
    const sh = { x: avg(P[11].x, P[12].x), y: avg(P[11].y, P[12].y) };
    const hip = { x: avg(P[23].x, P[24].x), y: avg(P[23].y, P[24].y) };
    const T = hip.y - sh.y;
    if (!(T > 10)) return { error: "pose" };
    const earY = avg(P[7].y, P[8].y);
    const headX = avg(P[7].x, P[8].x);
    const shoulderDist = Math.hypot(P[11].x - P[12].x, P[11].y - P[12].y);
    const top = m.topNear(headX, shoulderDist * 0.35, earY);
    const footL = Math.min(P[29].x, P[31].x, P[27].x) - shoulderDist * 0.25;
    const footR = Math.max(P[30].x, P[32].x, P[28].x) + shoulderDist * 0.25;
    const floor = m.bottomNear(Math.min(footL, footR), Math.max(footL, footR, P[29].x, P[30].x), hip.y);
    const Hpx = floor - top;
    if (!(Hpx > 50)) return { error: "height" };
    const midX = (y) => lerp(sh.x, hip.x, (y - sh.y) / T);
    const torsoAt = (t) => m.widthAt(sh.y + t * T, midX(sh.y + t * T), 0.02);
    const band = (range, pick) => {
      let best = null;
      for (let t = range[0]; t <= range[1] + 1e-9; t += 0.02) {
        const v = torsoAt(t);
        if (!isFinite(v)) continue;
        if (!best || (pick === "min" ? v < best.v : v > best.v)) best = { t, v };
      }
      return best;
    };
    const bandMedian = (range) => {
      const vs = [];
      for (let t = range[0]; t <= range[1] + 1e-9; t += 0.02) vs.push(torsoAt(t));
      return median(vs);
    };
    const out = { top, floor, Hpx, shY: sh.y, hipY: hip.y, T, flags: [] };
    out.chestW = bandMedian(LEVEL.chest);
    out.armpitW = bandMedian(LEVEL.armpit);
    // Arms touching the sides make the chest look too wide.
    if (out.chestW > shoulderDist * 1.45) out.flags.push("arms");
    const nw = band(LEVEL.naturalWaist, "min");
    out.naturalWaistT = nw ? nw.t : 0.6;
    out.naturalWaistW = nw ? nw.v : NaN;
    out.stomachW = torsoAt(LEVEL.stomach);
    out.trouserWaistW = torsoAt(LEVEL.trouserWaist);
    // Crotch: going down from the hip joints, the first row where the
    // middle is background (the gap between the legs).
    let crotchY = NaN;
    for (let y = Math.round(hip.y); y < Math.round(hip.y + T * 0.8); y++) {
      const x = midX(y);
      if (!m.inside(x, y) && !m.inside(x, y + 1) && !m.inside(x, y + 2)) { crotchY = y; break; }
    }
    // Loose shorts hide the gap until their hem (Daniel 2026-12-22: Full
    // Crotch read 135.5): use the usual height instead and say so.
    const legsHidden = !isFinite(crotchY) || crotchY > hip.y + CROTCH_LIMIT * T;
    if (legsHidden) { crotchY = hip.y + CROTCH_BELOW_HIP * T; out.flags.push("legs"); }
    out.crotchY = crotchY;
    // Seat: widest hip row above the crotch.
    const seatEnd = Math.min(LEVEL.seat[1], (crotchY - 4 - sh.y) / T);
    const seat = band([LEVEL.seat[0], seatEnd], "max");
    out.seatT = seat ? seat.t : 1.0;
    out.seatW = seat ? seat.v : NaN;
    out.highStomach = [];
    for (let t = LEVEL.highStomach[0]; t <= LEVEL.highStomach[1] + 1e-9; t += 0.05) out.highStomach.push({ t, w: torsoAt(t) });
    // Thigh: just below the crotch, each leg on its own.
    const legX = (hipP, kneeP, y) => lerp(hipP.x, kneeP.x, (y - hipP.y) / (kneeP.y - hipP.y || 1));
    const ty = crotchY + Hpx * 0.012;
    out.thighY = ty;
    out.thighW = NaN; // hidden: finish() works it out from the seat
    if (!legsHidden) {
      const wl = m.widthAt(ty, legX(P[23], P[25], ty), 0.02);
      const wr = m.widthAt(ty, legX(P[24], P[26], ty), 0.02);
      out.thighW = median([wl, wr]);
    }
    // Each leg's width at every 1% of height, hips to calves (logged only).
    out.legRows = LEG_ROWS.map((q) => {
      const y = top + q * Hpx;
      return [[23, 25, 27], [24, 26, 28]].map(([h, k, a]) => m.widthAt(y, y < P[k].y ? legX(P[h], P[k], y) : legX(P[k], P[a], y), 0.02));
    });
    // Calf: widest part between knee and ankle.
    const calfW = [];
    [[25, 27], [26, 28]].forEach(([k, a]) => {
      let best = NaN;
      for (let t = 0.12; t <= 0.6; t += 0.04) {
        const y = lerp(P[k].y, P[a].y, t);
        const v = m.widthAt(y, lerp(P[k].x, P[a].x, t), 0.02);
        if (isFinite(v) && !(v <= best)) { best = v; out.calfY = y; }
      }
      calfW.push(best);
    });
    out.calfW = median(calfW);
    // Neck: narrowest row between the ears and the shoulders.
    let neck = null;
    for (let t = 0.45; t <= 0.8; t += 0.05) {
      const y = lerp(earY, sh.y, t);
      const v = m.widthAt(y, headX, 0.02);
      if (isFinite(v) && (!neck || v < neck.v)) neck = { y, v };
    }
    out.neckW = neck ? neck.v : NaN;
    out.neckY = neck ? neck.y : NaN;
    // Shoulders: outline width just above the shoulder joints (the caps).
    out.shoulderW = m.widthAt(sh.y - 0.035 * T, sh.x, 0.02);
    // Upper arm: widest cross-section 25-50% of the way to the elbow.
    const bic = [];
    [[11, 13], [12, 14]].forEach(([s, e]) => {
      const dir = { x: P[e].x - P[s].x, y: P[e].y - P[s].y };
      let best = NaN;
      for (let u = 0.25; u <= 0.5; u += 0.05) {
        const p = { x: P[s].x + dir.x * u, y: P[s].y + dir.y * u };
        const v = m.crossWidth(p, dir, shoulderDist * 0.5);
        if (isFinite(v) && !(v <= best)) best = v;
      }
      bic.push(best);
    });
    out.bicepW = median(bic);
    const armLen = (s, e, wr) => Math.hypot(P[e].x - P[s].x, P[e].y - P[s].y) + Math.hypot(P[wr].x - P[e].x, P[wr].y - P[e].y);
    out.armPx = median([armLen(11, 13, 15), armLen(12, 14, 16)]);
    out.shoulderJointPx = shoulderDist;
    return out;
  }

  // The side photo: the depth of the body at the same height levels.
  function measureSideFrame(landmarks, mask, fracs) {
    const m = maskTools(mask);
    const P = px(landmarks, mask);
    const sh = { x: avg(P[11].x, P[12].x), y: avg(P[11].y, P[12].y) };
    const hip = { x: avg(P[23].x, P[24].x), y: avg(P[23].y, P[24].y) };
    const T = hip.y - sh.y;
    if (!(T > 10)) return { error: "pose" };
    const earY = avg(P[7].y, P[8].y);
    const headX = avg(P[7].x, P[8].x, P[0].x);
    const top = m.topNear(headX, T * 0.35, earY);
    const fx = [P[27].x, P[28].x, P[29].x, P[30].x, P[31].x, P[32].x];
    const floor = m.bottomNear(Math.min.apply(null, fx) - T * 0.15, Math.max.apply(null, fx) + T * 0.15, hip.y);
    const Hpx = floor - top;
    if (!(Hpx > 50)) return { error: "height" };
    const yOf = (f) => top + f * Hpx;
    // Centre of the body at a height: between the shoulder and hip points,
    // carried on down the leg below the hips.
    const knee = { x: avg(P[25].x, P[26].x), y: avg(P[25].y, P[26].y) };
    const ankle = { x: avg(P[27].x, P[28].x), y: avg(P[27].y, P[28].y) };
    const cx = (y) => {
      if (y <= hip.y) return lerp(sh.x, hip.x, (y - sh.y) / T);
      if (y <= knee.y) return lerp(hip.x, knee.x, (y - hip.y) / (knee.y - hip.y || 1));
      return lerp(knee.x, ankle.x, (y - knee.y) / (ankle.y - knee.y || 1));
    };
    const depthAt = (f) => m.widthAt(yOf(f), cx(yOf(f)), 0.03);
    const out = { top, floor, Hpx, depth: {} };
    Object.keys(fracs).forEach((k) => {
      const f = fracs[k];
      if (Array.isArray(f)) {
        // A band: the largest depth in it (seat, high stomach) or the
        // smallest (neck), as asked.
        const vs = f[2] === "min" ? [Infinity] : [-Infinity];
        for (let x = f[0]; x <= f[1] + 1e-9; x += 0.005) {
          const v = depthAt(x);
          if (!isFinite(v)) continue;
          if (f[2] === "min") vs[0] = Math.min(vs[0], v);
          else vs[0] = Math.max(vs[0], v);
        }
        out.depth[k] = isFinite(vs[0]) ? vs[0] : NaN;
      } else out.depth[k] = depthAt(f);
    });
    return out;
  }

  // Front frames -> the height levels (share of height from the top of
  // the head) to measure the side photos at. heightCm: the customer's.
  function combine(frontFrames) {
    const fronts = frontFrames.filter((f) => f && !f.error);
    if (!fronts.length) return { error: "front" };
    const flags = {};
    fronts.forEach((f) => f.flags.forEach((x) => (flags[x] = true)));
    const fr = (yKey) => median(fronts.map((f) => (f[yKey] - f.top) / f.Hpx));
    const frT = (t) => median(fronts.map((f) => (f.shY + t * f.T - f.top) / f.Hpx));
    const levels = {
      chest: frT(avg(LEVEL.chest[0], LEVEL.chest[1])),
      stomach: frT(LEVEL.stomach),
      waist: frT(LEVEL.trouserWaist),
      seat: median(fronts.map((f) => (f.shY + f.seatT * f.T - f.top) / f.Hpx)),
      thigh: fr("thighY"),
      calf: fr("calfY"),
      neck: fr("neckY"),
    };
    const sideFracs = {
      chest: levels.chest,
      stomach: levels.stomach,
      waist: levels.waist,
      seat: [levels.seat - 0.02, levels.seat + 0.02],
      thigh: levels.thigh,
      calf: [levels.calf - 0.02, levels.calf + 0.02],
      neck: [levels.neck - 0.012, levels.neck + 0.012, "min"],
    };
    for (let t = LEVEL.highStomach[0]; t <= LEVEL.highStomach[1] + 1e-9; t += 0.05) {
      sideFracs["hs" + Math.round(t * 100)] = frT(t);
    }
    CHEST_LEVELS.forEach((t) => { sideFracs["ch" + Math.round(t * 100)] = frT(t); });
    LEG_LEVELS.forEach((q) => { sideFracs["lg" + Math.round(q * 100)] = q; });
    return { levels, sideFracs, flags, fronts };
  }

  // The upper thigh from the scan, just below where the legs meet. Thighs
  // that touch are one outline from the front, so half of it is one leg.
  // Side-on, the two legs only line up now and then: the narrowest views are
  // the ones that show a single leg.
  function thighGirth(fronts, spin, heightCm) {
    const vs = [0.56, 0.58].map((q) => {
      const row = Math.round(q * 100) - 44, key = "lg" + Math.round(q * 100);
      const width = median(fronts.map((f) => {
        const legs = f.legRows[row], joined = legs[0] > f.seatW * 0.7;
        return ((joined ? legs[0] / 2 : avg(legs[0], legs[1])) / f.Hpx) * heightCm;
      }));
      const side = spin.frames.filter((f, i) => Math.abs(Math.cos((spin.thetas[i] * Math.PI) / 180)) < 0.5)
        .map((f) => (f.depth[key] / f.Hpx) * heightCm).filter((v) => isFinite(v) && v > 0).sort((a, b) => a - b);
      return side.length >= 4 ? ellipsePerimeter(width, side[Math.floor(side.length * 0.15)]) : NaN;
    });
    return avg(vs[0], vs[1]);
  }

  // Side-on, the raised arms leave part of the chest out of the outline:
  // Dovid's chest read 18-21 cm deep in his last two scans while his
  // waist in the same frames read 25-26 (2026-12-25). Nobody's chest is that
  // much flatter than his waist, so side-on it counts as at least 90% as deep
  // (a big belly can be a little deeper than the chest). And no view of a chest is wider than the front one: a wider
  // reading has an arm in it. Both hold for every body.
  function chestFrames(spin, fronts, heightCm) {
    const facing = median(spin.frames.filter((f, i) => Math.abs(Math.sin((spin.thetas[i] * Math.PI) / 180)) < 0.17).map((f) => f.depth.chest / f.Hpx));
    const most = isFinite(facing) ? facing : median(fronts.map((f) => f.chestW / f.Hpx));
    return spin.frames.map((f, i) => {
      let w = f.depth.chest;
      if (!isFinite(w) || w <= 0) return f;
      const side = Math.abs(Math.sin((spin.thetas[i] * Math.PI) / 180)) > 0.7;
      if (side && f.depth.waist * 0.9 > w) w = f.depth.waist * 0.9;
      if (isFinite(most)) w = Math.min(w, most * f.Hpx);
      return { Hpx: f.Hpx, depth: { chest: w } };
    });
  }

  // Final numbers from front frames and measured side frames.
  // opts.spin: { thetas, frames } from a turn-around video: the girths
  // then come from every angle (spinGirth) instead of an ellipse, and the
  // shoulder from the joints (the raised arms hide the shoulder caps).
  function finish(front, sidesMeasured, heightCm, opts) {
    opts = opts || {};
    const fronts = front.fronts;
    const depth = (k) => median(sidesMeasured.map((s) => (s.depth[k] / s.Hpx) * heightCm));
    const depthAll = (k) => sidesMeasured.map((s) => (s.depth[k] / s.Hpx) * heightCm);
    const cm = (f, key) => (f[key] / f.Hpx) * heightCm;
    const values = {}, pm = {}, extras = {}, extraPm = {};
    let raw = null;
    const girth = (id, wKey, dKey, kKey, base) => {
      const d = depth(dKey);
      const vs = fronts.map((f) => ellipsePerimeter(cm(f, wKey), d) * BODY_SHAPE_K[kKey]);
      const v = median(vs);
      values[id] = v;
      pm[id] = Math.max(base, spread(vs) * 2 + spread(depthAll(dKey)) * 1.6);
    };
    girth("body_chest", "chestW", "chest", "chest", 3);
    girth("body_stomach", "stomachW", "stomach", "stomach", 3);
    girth("body_waist", "trouserWaistW", "waist", "waist", 3);
    girth("body_seat", "seatW", "seat", "seat", 3);
    girth("body_thigh", "thighW", "thigh", "thigh", 2.5);
    girth("body_neck", "neckW", "neck", "neck", 2);
    if (opts.spin) {
      const sp = opts.spin;
      [["body_chest", "chest", 2.5], ["body_stomach", "stomach", 2.5], ["body_waist", "waist", 2.5], ["body_seat", "seat", 2.5]].forEach(([id, k, base]) => {
        const g = spinGirth(k === "chest" ? chestFrames(sp, fronts, heightCm) : sp.frames, sp.thetas, k, heightCm);
        if (isFinite(g.value)) { values[id] = g.value; pm[id] = Math.max(base, g.pm); }
      });
      // Not the neck: side-on, the raised arms stand right behind it and
      // got counted in (54-78 cm). The front view shows it clear of them.
      const necks = fronts.map((f) => cm(f, "neckW") * NECK_FROM_WIDTH);
      values.body_neck = median(necks);
      pm.body_neck = Math.max(3, spread(necks) * 2);
    }
    // Upper arm: round enough that the front width alone does.
    const bic = fronts.map((f) => Math.PI * cm(f, "bicepW") * 0.97);
    values.body_bicep = median(bic);
    pm.body_bicep = Math.max(2, spread(bic) * 2);
    const shoulders = opts.spin
      ? fronts.map((f) => cm(f, "shoulderJointPx") + SHOULDER_JOINT_TO_POINTS_CM)
      : fronts.map((f) => cm(f, "shoulderW") * 0.97);
    values.body_shoulder = median(shoulders);
    pm.body_shoulder = Math.max(2, spread(shoulders) * 2);
    const arms = fronts.map((f) => cm(f, "armPx") + ARM_SHOULDER_POINT_CM + ARM_PAST_WRIST_CM);
    values.body_sleeve = median(arms);
    pm.body_sleeve = Math.max(2, spread(arms) * 2);
    if (opts.spin) {
      values.body_chest *= ARMS_UP_K.chest;
      values.body_bicep *= ARMS_UP_K.bicep;
    }
    // Lengths from heights in the front photo.
    const napeY = (f) => f.shY - NAPE_ABOVE_SHOULDER * f.Hpx;
    const nwY = (f) => f.shY + f.naturalWaistT * f.T;
    const twY = (f) => f.shY + LEVEL.trouserWaist * f.T;
    const lenCm = (f, a, b) => ((b - a) / f.Hpx) * heightCm;
    const nape = fronts.map((f) => lenCm(f, napeY(f), nwY(f)) * 1.03);
    values.body_nape_waist = median(nape);
    pm.body_nape_waist = 2;
    // Jacket length: the classic rule, half the nape-to-floor height.
    values.body_back_length = median(fronts.map((f) => lenCm(f, napeY(f), f.floor) / 2));
    pm.body_back_length = 2;
    // Front waist length: side of the neck, over the chest, to the natural waist.
    values.body_front_waist = median(fronts.map((f) => lenCm(f, napeY(f) + 0.01 * f.Hpx, nwY(f)) * 1.12));
    pm.body_front_waist = 3;
    // Trousers: where they sit (just below the navel) to the floor.
    values.body_outseam = median(fronts.map((f) => lenCm(f, twY(f), f.floor) - 0.5));
    pm.body_outseam = 2;
    const seatDepth = depth("seat");
    const rise = fronts.map((f) => lenCm(f, twY(f), f.crotchY));
    values.body_u_rise = median(rise.map((r) => 2.1 * r + 0.8 * seatDepth));
    pm.body_u_rise = front.flags.legs ? 7 : 4;
    const drop = median(fronts.map((f) => lenCm(f, nwY(f), twY(f))));
    // Most trousers sit 2-8 cm below the natural waist; the back a little higher.
    values.body_front_waist_h = Math.min(8, Math.max(2, drop));
    values.body_back_waist_h = Math.max(1, values.body_front_waist_h - 2);
    pm.body_front_waist_h = 2;
    pm.body_back_waist_h = 2;
    // Optional factory positions (not on the site's form).
    extras.front_shoulder = values.body_shoulder - 2;
    extraPm.front_shoulder = 3;
    extras.back_width = median(fronts.map((f) => cm(f, "armpitW") * 1.05));
    extraPm.back_width = 3;
    extras.front_chest_width = median(fronts.map((f) => cm(f, "armpitW") * 0.95));
    extraPm.front_chest_width = 3;
    let hs = -Infinity;
    for (let t = LEVEL.highStomach[0]; t <= LEVEL.highStomach[1] + 1e-9; t += 0.05) {
      const k = "hs" + Math.round(t * 100);
      const d = depth(k);
      const w = median(fronts.map((f) => {
        const row = f.highStomach.find((r) => Math.abs(r.t - t) < 1e-6);
        return row ? (row.w / f.Hpx) * heightCm : NaN;
      }));
      let g = ellipsePerimeter(w, d) * BODY_SHAPE_K.stomach;
      if (opts.spin) { const sg = spinGirth(opts.spin.frames, opts.spin.thetas, k, heightCm).value; if (isFinite(sg)) g = sg; }
      if (isFinite(g)) hs = Math.max(hs, g);
    }
    extras.stomach_high = isFinite(hs) ? hs : NaN;
    extraPm.stomach_high = 3;
    const calf = fronts.map((f) => ellipsePerimeter(cm(f, "calfW"), depth("calf")) * BODY_SHAPE_K.calf);
    extras.calf = median(calf);
    extraPm.calf = 2;
    // Hips, thighs, crotch and calves: see MEN above. In the turn the seat
    // is read at the hip joints (the widest front row is often the thighs,
    // and moves with how far apart the feet are).
    if (opts.spin && opts.weightKg > 0) {
      const kg = opts.weightKg;
      let seat = -Infinity;
      ["hs90", "hs95", "hs100"].forEach((k) => {
        const g = spinGirth(opts.spin.frames, opts.spin.thetas, k, heightCm).value;
        if (isFinite(g)) seat = Math.max(seat, g);
      });
      const front10 = LEG_ROWS.map((q, i) => [0, 1].map((leg) => Math.round(10 * median(fronts.map((f) => (f.legRows[i][leg] / f.Hpx) * heightCm))) || 0));
      const hem = hemStep(front10), loose = hem >= LOOSE_HEM;
      if (loose) front.flags.loose = true;
      const usual = MEN.seat(heightCm, kg);
      if (!isFinite(seat)) seat = usual;
      values.body_seat = lerp(usual, seat, loose ? 0 : SEAT_SCAN_SHARE);
      const steady = (id, k, scanned) => {
        const usualSize = k === "thigh" ? MEN.thigh(heightCm, kg, values.body_seat) : MEN[k](heightCm, kg);
        let share = SCAN_SHARE[k];
        if (k === "sleeve" && scanned < usualSize) share = SLEEVE_SHORT_SHARE;
        if (loose && k === "thigh") share = 0;
        if (loose && k === "waist") share = LOOSE_WAIST_SHARE;
        values[id] = isFinite(scanned) ? lerp(usualSize, scanned, share) : usualSize;
      };
      const seen = { chest: values.body_chest, bicep: values.body_bicep, sleeve: values.body_sleeve };
      Object.keys(seen).forEach((k) => { seen[k] = Math.round(seen[k] * 10) / 10; });
      seen.chestAt = CHEST_LEVELS.map((t) => [t, Math.round(10 * spinGirth(opts.spin.frames, opts.spin.thetas, "ch" + Math.round(t * 100), heightCm).value) / 10]);
      // Each frame's angle and chest width (mm), to see why chests vary.
      seen.chestTurn = opts.spin.frames.filter((f, i, all) => i % Math.ceil(all.length / 90) === 0).map((f) => [Math.round(f.angle), Math.round(((f.depth.chest || 0) / f.Hpx) * heightCm * 10)]);
      steady("body_chest", "chest", values.body_chest);
      steady("body_bicep", "bicep", values.body_bicep);
      steady("body_neck", "neck", values.body_neck);
      const waistScan = values.body_waist, stomachScan = values.body_stomach;
      steady("body_waist", "waist", waistScan);
      steady("body_stomach", "waist", stomachScan);
      if (loose) { pm.body_waist = Math.max(4, pm.body_waist); pm.body_stomach = Math.max(4, pm.body_stomach); }
      steady("body_sleeve", "sleeve", values.body_sleeve);
      const thighScan = thighGirth(fronts, opts.spin, heightCm);
      steady("body_thigh", "thigh", thighScan);
      values.body_u_rise = MEN.crotch(heightCm, values.body_seat);
      extras.calf = MEN.calf(heightCm, kg);
      pm.body_seat = 3; pm.body_thigh = 3; pm.body_u_rise = 4;
      // What the camera saw, kept to tune the scan with.
      const cmMed = (key) => Math.round(median(fronts.map((f) => cm(f, key))) * 10) / 10;
      raw = { seen, hem: Math.round(hem * 100) / 100, loose, waist: Math.round(waistScan * 10) / 10, stomach: Math.round(stomachScan * 10) / 10, seat: Math.round(seat * 10) / 10, thigh: Math.round(thighScan * 10) / 10, thighW: cmMed("thighW"), calfW: cmMed("calfW"), crotchUp: Math.round(median(fronts.map((f) => lenCm(f, f.crotchY, f.floor))) * 10) / 10,
        // Widths in mm: front = [left, right] per LEG_ROWS row; turn = one
        // row per frame, its angle and then the outline at LEG_LEVELS.
        front: front10,
        turn: opts.spin.frames.filter((f, i, all) => i % Math.ceil(all.length / 90) === 0).map((f) => [Math.round(f.angle)].concat(LEG_LEVELS.map((q) => Math.round(((f.depth["lg" + Math.round(q * 100)] || 0) / f.Hpx) * heightCm * 10)))),
      };
    }
    if (!isFinite(values.body_thigh)) values.body_thigh = values.body_seat * 0.6; // no weight, hidden by shorts
    const r1 = (v) => (isFinite(v) ? Math.round(v * 2) / 2 : NaN);
    Object.keys(values).forEach((k) => { values[k] = r1(values[k]); pm[k] = Math.round(pm[k] * 2) / 2; });
    Object.keys(extras).forEach((k) => { extras[k] = r1(extras[k]); });
    return { values, pm, extras, extraPm, raw, flags: Object.keys(front.flags) };
  }

  // Which way the body faces, in degrees: 0 = the camera, 90 = side-on,
  // 180 = back to the camera. From the model's 3D points (metres): the
  // left-to-right line through the shoulders plus the one through the hips.
  function bodyYaw(world) {
    if (!world || !world[24]) return NaN;
    const x = world[11].x - world[12].x + world[23].x - world[24].x;
    const z = world[12].z - world[11].z + world[24].z - world[23].z;
    return (Math.atan2(z, x) * 180) / Math.PI;
  }
  const wrap180 = (a) => ((((a + 180) % 360) + 360) % 360) - 180;
  // Follows one full turn, either way round. The angle used to come from
  // how wide the shoulders look, which reads the same at four places in a
  // turn and never quite returns to its starting width, so it froze around
  // 75% (Daniel 2026-12-22: "The scan can't complete").
  // add(yaw, ms) after each scanned frame; then:
  //   theta  how far round, 0-360, only goes up
  //   angle  this frame's own angle from the front
  //   done   seen from nearly every side, and facing the phone again
  function turnTracker(frontYaw) {
    const zero = isFinite(frontYaw) ? frontYaw : 0;
    const seen = new Set(); // 30-degree directions seen, of 12
    let total = 0, flipSince = null;
    const t = {
      theta: 0, angle: 0, done: false,
      add(yaw, ms) {
        if (!isFinite(yaw)) return t;
        let step = wrap180(yaw - zero - total);
        // Now and then the model swaps left and right for a few frames,
        // which looks like a half-turn jump: read those the other way
        // round. One that lasts is real (the person was lost for a bit).
        if (Math.abs(step) > 100) {
          if (flipSince === null) flipSince = ms;
          if (ms - flipSince < 1000) step = wrap180(step + 180);
          else flipSince = null;
        } else flipSince = null;
        total += step;
        t.angle = wrap180(total);
        seen.add(Math.round((((t.angle % 360) + 360) % 360) / 30) % 12);
        t.done = seen.size >= 10 && (Math.abs(t.angle) <= 25 || Math.abs(total) >= 345);
        // Not finished until every side is seen, whatever the total says.
        t.theta = Math.max(t.theta, t.done ? 360 : Math.min(Math.abs(total), 340, seen.size * 30 + 30));
        return t;
      },
    };
    return t;
  }
  // Has an arm clearly come down during the turn? Side-on, one arm hides
  // behind the body and the forearms look bent, so the strict front pose
  // check can't be used there. A hand well below the shoulder, or an elbow
  // hanging by the ribs, means the same from every side. Arms the camera
  // can't see are not judged.
  function armsDropped(lm) {
    const T = (lm[23].y + lm[24].y - lm[11].y - lm[12].y) / 2;
    if (!(T > 0)) return false;
    const sees = (i) => (lm[i].visibility == null ? 1 : lm[i].visibility) > 0.5;
    return [[11, 13, 15], [12, 14, 16]].some(([s, e, w]) =>
      sees(e) && ((sees(w) && lm[w].y - lm[s].y > T * 0.15) || lm[e].y - lm[s].y > T * 0.6));
  }
  // Is a person clearly in the picture? Shoulders and hips must be seen
  // well, inside the picture, and lie on the body outline.
  function personThere(lm, mask) {
    if (!lm) return false;
    const core = [11, 12, 23, 24].map((i) => lm[i]);
    if (core.some((p) => (p.visibility == null ? 1 : p.visibility) < 0.7 || p.x < 0 || p.x > 1 || p.y < 0 || p.y > 1)) return false;
    if (!mask) return false;
    const on = (p) => mask.data[Math.min(mask.height - 1, Math.floor(p.y * mask.height)) * mask.width + Math.min(mask.width - 1, Math.floor(p.x * mask.width))] > 0.5;
    return core.filter(on).length >= 3;
  }
  // Girth from widths seen all the way round. For any convex shape the
  // perimeter is pi times its average width over half a turn (Cauchy's
  // formula), and a tape measure goes round the convex outline, so no
  // shape guess is needed. Widths are averaged in 15-degree slices first,
  // so turning faster in one part of the circle doesn't skew it.
  function spinGirth(frames, thetas, key, heightCm) {
    const bins = [];
    for (let i = 0; i < SPIN_BINS; i++) bins.push([]);
    frames.forEach((f, i) => {
      const w = (f.depth[key] / f.Hpx) * heightCm;
      if (!isFinite(w) || w <= 0) return;
      const t = ((thetas[i] % 180) + 180) % 180;
      bins[Math.min(SPIN_BINS - 1, Math.floor(t / (180 / SPIN_BINS)))].push(w);
    });
    const means = bins.map((b) => (b.length ? median(b) : NaN));
    const filled = means.filter((v) => isFinite(v)).length;
    if (filled < SPIN_BINS - 3) return { value: NaN, pm: NaN, filled };
    // Fill an empty slice from its neighbours (round the circle).
    const full = means.map((v, i) => {
      if (isFinite(v)) return v;
      let a = 1, b = 1;
      while (!isFinite(means[(i - a + SPIN_BINS) % SPIN_BINS])) a++;
      while (!isFinite(means[(i + b) % SPIN_BINS])) b++;
      const va = means[(i - a + SPIN_BINS) % SPIN_BINS], vb = means[(i + b) % SPIN_BINS];
      return va + ((vb - va) * a) / (a + b);
    });
    const avgW = full.reduce((x, y) => x + y, 0) / SPIN_BINS;
    // Margin: frame-to-frame scatter within slices, plus empty slices.
    const scatter = median(bins.filter((b) => b.length > 1).map((b) => spread(b)));
    const pm = Math.PI * ((isFinite(scatter) ? scatter : 1) / Math.sqrt(3) + (SPIN_BINS - filled) * 0.4);
    return { value: Math.PI * avgW, pm, filled };
  }

  const api = { ellipsePerimeter, median, maskTools, measureFrontFrame, measureSideFrame, combine, finish, bodyYaw, turnTracker, armsDropped, personThere, spinGirth, chestFrames, hemStep, MEN, BODY_SHAPE_K, SPIN_BINS };
  root.BodyScanGeometry = api;
  if (typeof module !== "undefined" && module.exports) module.exports = api;
})(typeof window !== "undefined" ? window : globalThis);

// ---------------------------------------------------------------------
// The scan screens (browser only).
// ---------------------------------------------------------------------
(function () {
  if (typeof document === "undefined") return;
  const entryBtn = document.getElementById("bodyScanBtn");
  if (!entryBtn || typeof MEASUREMENTS === "undefined") return;
  const box = document.getElementById("bodyScanBox");
  // Admin only (Daniel 2026-12-14): main.js loads this file and shows the
  // card only while the admin account is signed in.
  // The test link (?bodyscan=1) jumps straight to the Measurements step
  // and the scan card (Daniel: "Have the link take me directly to measurements").
  if (/[?&]bodyscan=1\b/.test(location.search)) setTimeout(() => {
    try {
      const meas = document.getElementById("measurementsSection");
      const cur = document.querySelector(".step.active");
      if (!meas || !cur || typeof goToStep !== "function") return;
      if (cur !== meas) goToStep(cur, meas);
      setTimeout(() => { if (box) box.scrollIntoView({ block: "center", behavior: "smooth" }); }, 900);
    } catch (e) {}
  }, 600);
  const G = window.BodyScanGeometry;

  const MP_VERSION = "0.10.14";
  const MP_BASE = "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@" + MP_VERSION;
  // "Full" pose model: quick enough to measure every frame while the
  // person turns, with the person's outline (segmentation mask).
  const MODEL = "https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_full/float16/1/pose_landmarker_full.task";

  // Measurement names for the results list, in order.
  const SITE_ROWS = [
    ["body_neck", "jacket"], ["body_chest", "jacket"], ["body_stomach", "jacket"], ["body_seat", "jacket"],
    ["body_bicep", "jacket"], ["body_shoulder", "jacket"], ["body_sleeve", "jacket"], ["body_nape_waist", "jacket"],
    ["body_back_length", "jacket"], ["body_front_waist", "jacket"],
    ["body_waist", "pants"], ["body_thigh", "pants"], ["body_u_rise", "pants"], ["body_front_waist_h", "pants"],
    ["body_back_waist_h", "pants"], ["body_outseam", "pants"],
  ];
  // Optional factory body positions the site's form doesn't ask for.
  const EXTRA_ROWS = [
    ["stomach_high", "Fullest Point of Stomach"],
    ["front_shoulder", "Front Shoulder"],
    ["back_width", "Back Width"],
    ["front_chest_width", "Front Chest Width"],
    ["calf", "Calf"],
  ];
  // Finished suit sizes from the body numbers: body + room (cm). Jacket
  // chest and length, bicep, hips, crotch and thigh: the middle value, over
  // 11 clients, of their saved suit size less the usual body size for their
  // height and weight (2026-12-23), so no one person sets them. The others
  // are the slim-fit rule and still need more people scanned.
  const FINISHED_FROM_BODY = [
    ["shoulder", "body_shoulder", 1, "jacket", "Jacket Shoulder"],
    ["sleeve_length", "body_sleeve", 1.5, "jacket", "Sleeve Length"],
    ["chest", "body_chest", 6, "jacket", "Jacket Chest"],
    ["stomach", "body_stomach", 7, "jacket", "Jacket Stomach"],
    ["back_jacket", "body_back_length", -2, "jacket", "Jacket Length"],
    ["bicep", "body_bicep", 4, "jacket", "Jacket Bicep"],
    ["waist", "body_waist", 0, "pants", "Pants Waist"],
    ["hips", "body_seat", 4.5, "pants", "Pants Hips"],
    ["leg_length", "body_outseam", 0, "pants", "Pants Length"],
    ["crotch", "body_u_rise", 8, "pants", "Full Crotch"],
    ["thigh", "body_thigh", 2, "pants", "Pants Thigh"],
  ];
  function finishedFrom(values) {
    const out = {};
    FINISHED_FROM_BODY.forEach(([id, from, add]) => { const v = values[from]; if (isFinite(v)) out[id] = Math.round((v + add) * 2) / 2; });
    return out;
  }
  // Style choices, not body sizes: flagged so the customer knows.
  const STYLE_IDS = { body_back_length: "Classic length, half your nape-to-floor height", body_front_waist_h: "Trousers sitting just below the navel", body_back_waist_h: "Trousers sitting just below the navel", body_outseam: "To the top of the shoe heel" };

  const esc = (t) => String(t == null ? "" : t).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
  const mDef = (id) => MEASUREMENTS.find((m) => m.id === id);
  const inches = (cm) => Math.round((cm / 2.54) * 4) / 4;

  let state = null;
  let sheet = null;
  let vision = null;
  let model = null;

  // ---- the sheet (same page lock as the other sheets) ----
  function onKey(e) { if (e.key === "Escape") closeSheet(); }
  function openSheet(html, full) {
    if (!sheet) {
      sheet = document.createElement("div");
      sheet.className = "wiz-sheet ps-sheet bs-sheet";
      document.body.appendChild(sheet);
      document.body.classList.add("wiz-lock");
      document.documentElement.classList.add("wiz-lock");
      document.addEventListener("keydown", onKey);
      sheet.addEventListener("touchmove", (e) => {
        if (!e.target.closest || !e.target.closest(".ps-body")) e.preventDefault();
      }, { passive: false });
      if (window.visualViewport) {
        const vv = window.visualViewport;
        const lift = () => {
          if (!sheet) return;
          sheet.style.height = Math.round(vv.height) + "px";
          sheet.style.top = Math.round(vv.offsetTop) + "px";
        };
        vv.addEventListener("resize", lift);
        vv.addEventListener("scroll", lift);
        sheet._unlift = () => { vv.removeEventListener("resize", lift); vv.removeEventListener("scroll", lift); };
        lift();
      }
    }
    // Every scan screen fills the phone (Daniel: "a completely immersive
    // experience"); the camera screen also drops the padding.
    sheet.classList.add("bs-full");
    sheet.classList.toggle("bs-camera", !!full);
    sheet.innerHTML = '<div class="wiz-sheet-card ps-card bs-card" role="dialog" aria-modal="true" aria-label="Body scan">' + html + "</div>";
    sheet.querySelectorAll(".wiz-close").forEach((b) => (b.onclick = closeSheet));
  }
  // Daniel 2026-12-14: closing the scan must stop every sound at once
  // (voice clip, spoken line, tones), and nothing may speak afterwards.
  function stopSound() {
    if (state) state.voice = false;
    // Drop the audio element and the sound engine completely, so the phone
    // (and CarPlay / lock screen) no longer lists the site as "now playing".
    try { if (clipAudio) { clipAudio.pause(); clipAudio.removeAttribute("src"); clipAudio.load(); } } catch (e) {}
    clipAudio = null;
    try { window.speechSynthesis && window.speechSynthesis.cancel(); } catch (e) {}
    try { if (audio) audio.close(); } catch (e) {}
    audio = null;
    try {
      if (navigator.mediaSession) {
        navigator.mediaSession.metadata = null;
        navigator.mediaSession.playbackState = "none";
      }
    } catch (e) {}
  }
  window.addEventListener("pagehide", () => { if (sheet) closeSheet(); });
  function closeSheet() {
    stopCamera();
    stopSound();
    if (!sheet) return;
    if (sheet._unlift) sheet._unlift();
    sheet.remove();
    sheet = null;
    document.body.classList.remove("wiz-lock");
    document.documentElement.classList.remove("wiz-lock");
    document.removeEventListener("keydown", onKey);
  }
  const head = (title) => '<div class="wiz-sheet-head"><h3>' + esc(title) + '</h3><button type="button" class="wiz-close" aria-label="Close">&times;</button></div>';

  // ---- voice cues (the phone is often across the room) ----
  let lastSpoken = "", lastSpokenAt = 0;
  // The voice. Recorded clips of a natural male voice (assets/voice/*.mp3)
  // when VOICE_CLIPS is on; otherwise the phone's own voice, picking a
  // male one (Daniel: "I want it to be male and sound natural").
  const VOICE_CLIPS = true; // OpenAI "echo" voice (Daniel picked it), recorded 2026-11-03 (supabase/functions/scan-voice)
  const VOICE_V = "echo3"; // bump when the clips are re-recorded
  const CLIP_FOR = {
    "Lean the phone on the floor. Step back.": "floor", "Hold the phone at waist height.": "hold",
    "Face the phone. Arms up.": "face", "Perfect. Hold still.": "perfect", "3": "3", "2": "2", "1": "1",
    "Now turn slowly, all the way around.": "turn", "Keep turning, slowly.": "keep", "Halfway.": "half",
    "Almost there.": "almost", "Done.": "done", "Arms up.": "armsup", "Arms up, like the picture.": "armspic",
    "Step into the picture.": "enter", "Step back. Show your head.": "head", "Step back. Show your feet.": "feet",
    "Come closer.": "closer", "Step back a little.": "back", "Move to the middle.": "middle",
    "Face the phone.": "facephone", "Feet a little apart.": "apart",
    "Great, that's a good spot.": "spot", "Great, that's a good spot. Now raise your arms, like the picture.": "spotarms",
    "Got it. Now turn slowly, all the way around.": "gotit", "Perfect.": "perfectonly",
    "Done. Now step out of the picture, for a few seconds.": "stepout", "Step all the way out of the picture.": "stepout2",
  };
  let clipAudio = null;
  // Fetch every clip once when the scan starts, so each line plays at once.
  function preloadVoice() {
    if (!VOICE_CLIPS || preloadVoice.done) return;
    preloadVoice.done = true;
    Object.values(CLIP_FOR).forEach((c) => { try { fetch("./assets/voice/" + c + ".mp3?v=" + VOICE_V).catch(() => {}); } catch (e) {} });
  }
  // Best male English voice on this phone: enhanced/premium/natural ones
  // first, then known male voice names. Robotic novelty voices are skipped.
  const MALE = /\b(aaron|arthur|daniel|gordon|alex|evan|nathan|tom|reed|oliver|rishi|lee|guy|andrew|christopher|eric|brian|davis|roger|ryan|thomas|male)\b/i;
  const ROBOT = /\b(fred|albert|bad news|bahh|bells|boing|bubbles|cellos|good news|jester|organ|superstar|trinoids|whisper|wobble|zarvox|junior|ralph|grandpa|rocko|eddy|reed \(|sandy|shelley|flo)\b/i;
  let maleVoice;
  function pickVoice() {
    if (maleVoice !== undefined) return maleVoice;
    const vs = (window.speechSynthesis.getVoices() || []).filter((v) => /^en/i.test(v.lang) && !ROBOT.test(v.name));
    if (!vs.length) return null; // voices not loaded yet; try again next time
    const score = (v) => (MALE.test(v.name) ? 10 : 0) + (/premium|enhanced|natural|neural/i.test(v.name) ? 5 : 0) + (/en-US/i.test(v.lang) ? 1 : 0);
    const best = vs.slice().sort((a, b) => score(b) - score(a))[0];
    maleVoice = best && MALE.test(best.name) ? best : null;
    return maleVoice;
  }
  function say(text, force) {
    if (!state || !state.voice || !sheet) return;
    const now = Date.now();
    // The same instruction repeats every 4 s until it's fixed (Daniel: "have
    // the voice tell me what it needs me to do").
    if (!force && (now - lastSpokenAt < 2600 || (text === lastSpoken && now - lastSpokenAt < 4000))) return;
    // Never cut a line off mid-sentence for a routine reminder (Daniel: make
    // it smooth like MTailor).
    if (!force && clipAudio && !clipAudio.paused && !clipAudio.ended) return;
    lastSpoken = text;
    lastSpokenAt = now;
    const clip = VOICE_CLIPS && CLIP_FOR[text];
    if (clip) {
      try {
        // One audio element, first played inside the Start tap, so iPhone
        // lets it keep playing later.
        clipAudio = clipAudio || new Audio();
        clipAudio.pause();
        clipAudio.muted = false;
        clipAudio.src = "./assets/voice/" + clip + ".mp3?v=" + VOICE_V;
        clipAudio.play().catch(() => {});
        return;
      } catch (e) {}
    }
    if (!window.speechSynthesis) return;
    try {
      window.speechSynthesis.cancel();
      const u = new SpeechSynthesisUtterance(text);
      const v = pickVoice();
      if (v) { u.voice = v; u.lang = v.lang; }
      u.rate = 0.98;
      u.pitch = v ? 1 : 0.85; // no male voice found: lower the default one
      window.speechSynthesis.speak(u);
    } catch (e) {}
  }


  // Small sounds and buzzes at each moment (Android buzzes; iPhone
  // browsers don't allow vibration, so the sound carries it there).
  let audio = null;
  function tone(freq, ms, delay) {
    if (!state || !state.voice || !sheet) return;
    try {
      audio = audio || new (window.AudioContext || window.webkitAudioContext)();
      const t0 = audio.currentTime + (delay || 0) / 1000;
      const o = audio.createOscillator(), g = audio.createGain();
      o.type = "sine";
      o.frequency.value = freq;
      g.gain.setValueAtTime(0.0001, t0);
      g.gain.exponentialRampToValueAtTime(0.18, t0 + 0.02);
      g.gain.exponentialRampToValueAtTime(0.0001, t0 + ms / 1000);
      o.connect(g).connect(audio.destination);
      o.start(t0);
      o.stop(t0 + ms / 1000 + 0.05);
    } catch (e) {}
  }
  function buzz(pattern) { try { navigator.vibrate && navigator.vibrate(pattern); } catch (e) {} }
  const cue = {
    tick() { tone(880, 120); buzz(30); },
    go() { tone(660, 160); tone(990, 220, 140); buzz([40, 60, 40]); },
    done() { tone(523, 180); tone(659, 180, 150); tone(784, 320, 300); buzz([60, 80, 60, 80, 120]); },
  };

  // ---- height from the form (stored in inches) ----
  // Height or weight: the form's field, or else the one saved to the account
  // (the client's, while designing for a client), so it isn't asked for on
  // every scan (Daniel 2026-12-22: "I don't wanna put it in every time").
  function knownNumber(id) {
    const el = document.getElementById("m_" + id);
    const v = el ? parseFloat(el.value) : NaN;
    if (isFinite(v) && v > 0) return v;
    const saved = typeof savedProfileMeasurements === "function" ? savedProfileMeasurements() : null;
    return saved ? parseFloat(saved[id]) : NaN;
  }
  function formHeightCm() {
    const v = knownNumber("height");
    return isFinite(v) && v > 0 ? Math.round(v * 2.54 * 10) / 10 : NaN;
  }
  // Weight in lb, if already known.
  function formWeightLb() {
    const v = knownNumber("weight");
    return isFinite(v) && v >= 90 && v <= 450 ? Math.round(v) : NaN;
  }
  // Weight picker: 90-450 lb (same limits as the Weight field).
  const WEIGHT_LBS = [];
  for (let w = 90; w <= 450; w++) WEIGHT_LBS.push(w);

  // ---- step 1: one simple instruction per page (Daniel: "easy ... very
  // simple instructions ... each page just one instruction") ----
  const intro = { who: "self", ft: "", inch: "", lb: "", client: null };
  const isAdminNow = () => typeof currentIsAdmin !== "undefined" && !!currentIsAdmin && !!currentProfile;
  const myself = () => ({ id: currentProfile.id, name: currentProfile.full_name || "", email: currentProfile.email || "", measurements: currentProfile.measurements });
  const clientNumber = (id) => { const c = intro.client; return c && c.measurements ? parseFloat(c.measurements[id]) : NaN; };
  // Who is being scanned (admin): their saved height and weight fill the
  // pickers, and the results compare with their numbers (Daniel 2026-12-24:
  // "have it automatically match him").
  function pickClient(c) {
    intro.client = c;
    const inches = Math.round(clientNumber("height")), lb = Math.round(clientNumber("weight"));
    intro.ft = inches >= 48 && inches < 96 ? Math.floor(inches / 12) : "";
    intro.inch = intro.ft === "" ? "" : inches % 12;
    intro.lb = lb >= 90 && lb <= 450 ? lb : "";
  }
  const ICON = {
    shorts: '<svg viewBox="0 0 64 64"><path d="M18 14h28l4 36H36l-4-20-4 20H14z"/><path d="M18 20h28"/></svg>',
    wall: '<svg viewBox="0 0 64 64"><rect x="12" y="18" width="40" height="36" rx="2"/><circle cx="32" cy="9" r="4"/><path d="M32 1v2M24 9h-2M42 9h-2M26 4l1.5 1.5M38 4l-1.5 1.5"/></svg>',
    height: '<svg viewBox="0 0 64 64"><path d="M22 6v52M16 6h12M16 58h12"/><circle cx="42" cy="13" r="5"/><path d="M42 18v18M42 36l-5 20M42 36l5 20M34 24h16"/></svg>',
    floor: '<svg viewBox="0 0 64 64"><path d="M50 6v50"/><path d="M4 56h56"/><rect x="0" y="0" width="14" height="26" rx="2.5" transform="translate(34 30) rotate(-12)"/><path d="M45.5 31.5l3 .5"/></svg>',
    away: '<svg viewBox="0 0 64 64"><circle cx="46" cy="14" r="5"/><path d="M46 19v17M46 36l-5 19M46 36l5 19M38 26h16"/><rect x="4" y="44" width="7" height="12" rx="1.5"/><path d="M15 50h20M19 46l-4 4 4 4M31 46l4 4-4 4"/><path d="M2 56h60"/></svg>',
  };
  // A few tips per card, so it's fewer taps on Next (Daniel 2026-11-03:
  // "don't have to keep pressing next, compile a few in one card").
  const PAGES = [
    // Daniel's "Get Ready" mock-up (2026-11-04): two drawings, two short lines.
    { title: "Get Ready", ready: [
      ["ready-shorts", "Wear tight shorts. No shirt.", "Or a tight T-shirt."],
      ["ready-light", "Good light. Nobody else in the picture.", "A plain wall is best."],
    ] },
    { icon: "height", title: "How tall are you?", sub: "And how much do you weigh?", height: true },
    // "Set up your phone" card removed (Daniel 2026-11-04).
    { figs: true, title: "Arms up, then turn around slowly.", last: true },
  ];
  const HEIGHT_PAGE = 1;
  // Upper body and lower body, each with two good choices and one to avoid.
  // Daniel's drawings (ChatGPT, 2026-11-03), tick or cross included.
  const CLOTHES = [
    ["Upper body", [["Shirtless", "shirtless"], ["Tight shirt", "tightshirt"], ["Loose clothes", "loose"]]],
    ["Lower body", [["Spandex", "spandex"], ["Boxers or briefs", "boxers"], ["Other pants or shorts", "pants"]]],
  ];
  function clothesGrid() {
    return '<div class="bs-clothes">' + CLOTHES.map(([part, items]) =>
      '<div class="bs-clothes-part">' + esc(part) + "</div>" +
      '<div class="bs-clothes-row">' + items.map(([label, file]) =>
        '<div class="bs-cl"><img src="./assets/scan-clothes/' + file + '.webp?v=20261111burg" alt="" width="240" height="300">' + esc(label) + "</div>").join("") + "</div>").join("") +
      "</div>";
  }

  function heightSelect(id, nums, cur, unit) {
    return '<label class="measure-input-wrap bs-pick"><select id="' + id + '" aria-label="' + (unit === "ft" ? "Feet" : unit === "lb" ? "Weight in pounds" : "Inches") + '">' +
      '<option value=""' + (cur === "" || cur == null ? " selected" : "") + ">&ndash;</option>" +
      nums.map((n) => '<option value="' + n + '"' + (String(cur) === String(n) ? " selected" : "") + ">" + n + "</option>").join("") +
      '</select><span class="unit">' + unit + "</span></label>";
  }
  function showIntro(msg, page) {
    preloadModel();
    if (page == null) page = msg ? PAGES.length - 1 : 0;
    if (intro.ft === "") {
      const h = intro.client ? NaN : state && isFinite(state.heightCm) ? state.heightCm : formHeightCm();
      if (isFinite(h)) { intro.ft = Math.floor(h / 2.54 / 12); intro.inch = Math.round((h / 2.54 - intro.ft * 12) * 2) / 2; }
    }
    // Weight too (Daniel 2026-12-15: "Ask for weight on body scan too").
    if (intro.lb === "") {
      const w = intro.client ? NaN : state && isFinite(state.weightLb) ? state.weightLb : formWeightLb();
      if (isFinite(w)) intro.lb = w;
    }
    const pg = PAGES[page];
    const dots = PAGES.map((_, i) => '<i class="' + (i === page ? "on" : i < page ? "done" : "") + '"></i>').join("");
    openSheet(head("Scan My Body") +
      '<div class="ps-body bs-intro bs-page">' +
      (msg ? '<p class="bs-alert">' + esc(msg) + "</p>" : "") +
      (pg.clothes ? '<h3 class="bs-page-title">' + esc(pg.title) + "</h3>" + clothesGrid() :
      pg.ready ? '<h3 class="bs-page-title">' + esc(pg.title) + "</h3>" +
        '<div class="bs-ready">' + pg.ready.map((t) => '<div class="bs-ready-row"><img src="./assets/scan-clothes/' + t[0] + '.webp?v=20261111burg" alt="" width="200" height="160"><div><b>' + esc(t[1]) + "</b><span>" + esc(t[2]) + "</span></div></div>").join("") + "</div>" :
      pg.tips ? '<h3 class="bs-page-title">' + esc(pg.title) + "</h3>" +
        '<div class="bs-tips">' + pg.tips.map((t) => '<div class="bs-tip"><span class="bs-icon">' + ICON[t[0]] + '</span><div><b>' + esc(t[1]) + "</b><span>" + esc(t[2]) + "</span></div></div>").join("") + "</div>"
      : (pg.figs ? '<div class="bs-page-art bs-figs">' + poseSvg("front") + poseSvg("turn") + "</div>"
        : pg.height ? '<div class="bs-page-art bs-height-art"><img src="./assets/scan-clothes/height-figure.webp?v=20261111burg" alt="" width="370" height="432"></div>'
        : '<div class="bs-page-art"><span class="bs-icon">' + ICON[pg.icon] + "</span></div>") +
        '<h3 class="bs-page-title">' + esc(pg.title) + "</h3>") +
      (pg.sub ? '<p class="bs-page-sub">' + esc(pg.sub) + "</p>" : "") +
      // Scroll-wheel pickers, not typed boxes: the iPhone keyboard covered
      // the card (Daniel 2026-11-04: "This keyboard is a problem").
      (pg.height ? '<div class="bs-height bs-page-height">' + heightSelect("bsFt", [4, 5, 6, 7], intro.ft, "ft") + heightSelect("bsIn", [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11], intro.inch === "" ? "" : Math.round(parseFloat(intro.inch)) % 12, "in") + "</div>" +
        '<div class="bs-height bs-page-height bs-page-weight">' + heightSelect("bsLb", WEIGHT_LBS, intro.lb, "lb") + "</div>" +
        (isAdminNow() ? '<div class="bs-who"><p class="bs-small">Scanning <b>' + esc((intro.client || myself()).name || (intro.client || myself()).email) + '</b></p>' +
          '<button type="button" class="btn-ghost bs-who-btn">Scan someone else</button>' +
          '<div class="bs-cmp-find" hidden><div class="measure-field fs-field"><label for="bsWhoSearch">Client name or email</label><div class="measure-input-wrap"><input type="search" id="bsWhoSearch" autocomplete="off" autocapitalize="none" spellcheck="false"></div></div>' +
          '<div id="bsWhoResults" class="mc-results brand-keep" aria-live="polite"></div><p class="account-status-msg" id="bsWhoMsg" hidden></p></div></div>' : "") : "") +
      '<div class="bs-dots" aria-hidden="true">' + dots + "</div>" +
      "</div>" +
      '<div class="ps-actions">' +
      (pg.last ? '<button type="button" class="btn-primary bs-start">Start the Scan</button>' +
        // "Use a video I already took" removed (Daniel 2026-11-04).
        '<button type="button" class="btn-ghost bs-back">Back</button>'
        : '<button type="button" class="btn-primary bs-next">Next</button>' +
          (page > 0 ? '<button type="button" class="btn-ghost bs-back">Back</button>' : "")) +
      "</div>");
    // Daniel's mock-ups: the intro cards sit in a thin gold frame too.
    sheet.querySelector(".bs-card").classList.add("bs-framed");
    const readHeight = () => {
      const f = parseFloat(intro.ft), i = parseFloat(intro.inch) || 0;
      let total = f * 12 + i;
      // The pickers show whole inches: use the client's exact saved height.
      const exact = clientNumber("height");
      if (isFinite(exact) && Math.round(exact) === total) total = exact;
      const cm = total * 2.54;
      return isFinite(cm) && cm >= 122 && cm <= 244 ? cm : NaN;
    };
    const readWeight = () => {
      const w = parseFloat(intro.lb);
      return isFinite(w) && w >= 90 && w <= 450 ? w : NaN;
    };
    const keepHeight = () => {
      const ftEl = sheet.querySelector("#bsFt"), inEl = sheet.querySelector("#bsIn");
      if (ftEl) { intro.ft = ftEl.value; intro.inch = inEl.value; }
      const lbEl = sheet.querySelector("#bsLb");
      if (lbEl) intro.lb = lbEl.value;
    };
    const friend = sheet.querySelector(".bs-friend");
    if (friend) friend.onclick = () => { intro.who = intro.who === "friend" ? "self" : "friend"; showIntro(null, page); };
    const whoBtn = sheet.querySelector(".bs-who-btn");
    if (whoBtn) {
      const find = sheet.querySelector(".bs-who .bs-cmp-find"), input = sheet.querySelector("#bsWhoSearch");
      const list = { input: "bsWhoSearch", box: "bsWhoResults", msg: "bsWhoMsg", seq: 0, pick: (c) => { pickClient(c); showIntro(null, page); } };
      whoBtn.onclick = () => {
        find.hidden = !find.hidden;
        if (!find.hidden) { mcSearch(false, list); input.focus(); }
      };
      input.oninput = () => { clearTimeout(list.timer); list.timer = setTimeout(() => mcSearch(false, list), 300); };
    }
    const next = sheet.querySelector(".bs-next");
    if (next) next.onclick = () => {
      keepHeight();
      if (pg.height && (String(intro.ft).trim() === "" || String(intro.inch).trim() === "" || !isFinite(readHeight()))) { showIntro("Fill in feet and inches.", page); return; }
      if (pg.height && !isFinite(readWeight())) { showIntro("Fill in your weight.", page); return; }
      showIntro(null, page + 1);
    };
    // Height page: Next stays off until feet, inches and weight are filled in.
    if (pg.height && next) {
      const ftEl = sheet.querySelector("#bsFt"), inEl = sheet.querySelector("#bsIn"), lbEl = sheet.querySelector("#bsLb");
      const check = () => { next.disabled = ftEl.value.trim() === "" || inEl.value.trim() === "" || lbEl.value.trim() === ""; };
      ["input", "change"].forEach((ev) => { ftEl.addEventListener(ev, check); inEl.addEventListener(ev, check); lbEl.addEventListener(ev, check); });
      check();
    }
    const back = sheet.querySelector(".bs-back");
    if (back) back.onclick = () => { keepHeight(); showIntro(null, page - 1); };
    if (!pg.last) return;
    const who = intro.who;
    sheet.querySelector(".bs-start").onclick = () => {
      const hcm = readHeight();
      if (!isFinite(hcm)) { showIntro("Enter your height.", HEIGHT_PAGE); return; }
      if (!isFinite(readWeight())) { showIntro("Enter your weight.", HEIGHT_PAGE); return; }
      state = { heightCm: hcm, weightLb: readWeight(), who, voice: true };
      tone(1, 10); // wakes the sound up inside the tap (iPhone)
      preloadVoice();
      // iPhone only lets a page speak after a tap: say something now.
      if (who !== "self") { say("Hold the phone at waist height.", true); startCamera(); return; }
      // Unlock the voice inside this tap (iPhone), silently.
      try {
        clipAudio = clipAudio || new Audio();
        clipAudio.muted = true;
        clipAudio.src = "./assets/voice/perfectonly.mp3?v=" + VOICE_V;
        clipAudio.play().then(() => { clipAudio.pause(); clipAudio.muted = false; }).catch(() => { clipAudio.muted = false; });
      } catch (e) {}
      tone(660, 60);
      showCameraTime();
    };
    const fileInput = sheet.querySelector(".bs-upload input");
    if (fileInput) fileInput.onclick = (e) => {
      if (!isFinite(readHeight())) { e.preventDefault(); showIntro("Enter your height.", HEIGHT_PAGE); }
    };
    if (fileInput) fileInput.onchange = () => {
      const f = fileInput.files && fileInput.files[0];
      if (!f) return;
      state = { heightCm: readHeight(), weightLb: readWeight(), who: "friend", voice: false, uploaded: true };
      startVideoFile(f);
    };
  }

  // ---- tilt check (phone leaning on the floor) ----
  // Two circles: a fixed ring and a dot that moves with the phone's tilt.
  // When they line up the phone leans back at the right angle, the voice
  // says "Perfect." and the camera opens by itself (copied from MTailor).
  // The angle is kept (state.tiltDeg) to correct the perspective later.
  // "Camera Time" (MTailor): say why before the iPhone asks for the camera.
  // Continue asks for the camera, then motion (both inside this tap, which
  // iPhone requires), shows a "Thanks!" tick, then the tilt check.
  function showCameraTime() {
    openSheet(head("Get Measured") +
      '<div class="ps-body bs-intro bs-page bs-camtime">' +
      '<div class="bs-page-art"><span class="bs-icon"><svg viewBox="0 0 64 64"><path d="M8 20h12l4-6h16l4 6h12v32H8z"/><circle cx="32" cy="35" r="10"/></svg></span></div>' +
      '<h3 class="bs-page-title">Camera Time</h3>' +
      '<p class="bs-page-sub">Before we start your body scan we\'ll need access to your camera.</p>' +
      '<p class="bs-thanks" hidden><span class="bs-done-check" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg></span>Thanks!</p>' +
      "</div>" +
      '<div class="ps-actions"><button type="button" class="btn-primary bs-cam-go">Continue</button></div>');
    // Daniel's mock-up: the screen sits in a thin gold frame.
    sheet.querySelector(".bs-card").classList.add("bs-framed");
    sheet.querySelector(".bs-cam-go").onclick = () => {
      const cam = openCam();
      const ask = window.DeviceOrientationEvent && DeviceOrientationEvent.requestPermission;
      const motion = typeof ask === "function" ? ask.call(DeviceOrientationEvent).catch(() => "denied")
        : Promise.resolve(window.DeviceOrientationEvent ? "granted" : "none");
      cam.then(() => motion).then((r) => {
        if (!sheet) return;
        const t = sheet.querySelector(".bs-thanks");
        if (t) { t.hidden = false; sheet.querySelector(".bs-cam-go").disabled = true; }
        setTimeout(() => { if (!sheet) return; if (r === "granted") showLevel(); else startCamera(); }, 900);
      }).catch(() => showIntro("Camera blocked. Allow camera access in Settings."));
    };
  }
  const TILT_TARGET = 78, TILT_OK = 3;
  function showLevel() {
    openSheet('<div class="bs-level">' +
      '<div class="bs-cam-top"><span class="bs-step">Phone angle</span><button type="button" class="wiz-close" aria-label="Close">&times;</button></div>' +
      '<h3 class="bs-page-title">Lean your phone on the floor, screen facing you.</h3>' +
      '<p class="bs-page-sub">When the circles line up, you\'ve got the right angle.</p>' +
      '<p class="bs-level-ok" aria-live="polite"></p>' +
      '<div class="bs-level-track" aria-hidden="true"><span class="bs-level-ring"></span><span class="bs-level-dot"></span></div>' +
      '<button type="button" class="btn-ghost bs-level-skip">Skip</button>' +
      "</div>", true);
    const dot = sheet.querySelector(".bs-level-dot"), okEl = sheet.querySelector(".bs-level-ok");
    let okSince = 0, done = false, got = false, samples = [];
    const finish = (skip) => {
      if (done) return;
      done = true;
      window.removeEventListener("deviceorientation", onTilt);
      if (!skip && samples.length) state.tiltDeg = G.median(samples);
      if (skip) { startCamera(); return; }
      okEl.textContent = "Perfect.";
      sheet.querySelector(".bs-level").classList.add("bs-level-done");
      say("Perfect.", true);
      cue.tick();
      const st = state;
      setTimeout(() => { if (sheet && state === st && !st.preview) startCamera(); }, 1100);
    };
    const onTilt = (e) => {
      if (!sheet || e.beta == null) return;
      got = true;
      const diff = e.beta - TILT_TARGET;
      const px = Math.max(-1, Math.min(1, diff / 25)) * 20; // vh, stays on the track
      dot.style.transform = "translate(-50%, calc(-50% + " + (-px).toFixed(1) + "vh))";
      const ok = Math.abs(diff) < TILT_OK && Math.abs(e.gamma || 0) < 12;
      dot.classList.toggle("on", ok);
      if (!ok) { okSince = 0; samples = []; return; }
      samples.push(e.beta);
      okSince = okSince || performance.now();
      if (performance.now() - okSince > 700) finish(false);
    };
    window.addEventListener("deviceorientation", onTilt);
    sheet.querySelector(".bs-level-skip").onclick = () => finish(true);
    // No tilt sensor (a computer): go straight to the camera.
    setTimeout(() => { if (!got && !done && sheet && !state.preview) finish(true); }, 2000);
  }

  // The two figures on the start screen (Daniel's ChatGPT drawings, gold
  // outlines on transparent).
  function poseSvg(kind) {
    const src = kind === "front" ? "./assets/scan-figure-tpose.webp?v=20261111burg" : "./assets/scan-figure-turn.webp?v=20261111burg";
    return '<figure><img class="bs-pose-img" src="' + src + '" alt="" width="200" height="236">' + "<figcaption>" +
      (kind === "front" ? "1. Arms up" : "2. Turn around slowly") + "</figcaption></figure>";
  }

  // ---- the pose model (loaded only when the scan starts) ----
  async function loadVision() {
    if (vision) return vision;
    const mod = await import(MP_BASE + "/vision_bundle.mjs");
    const fileset = await mod.FilesetResolver.forVisionTasks(MP_BASE + "/wasm");
    vision = { mod, fileset };
    return vision;
  }
  const IS_IOS = /iP(hone|ad|od)/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
  async function loadModel() {
    if (model) return model;
    const v = await loadVision();
    const opts = (delegate) => ({
      baseOptions: { modelAssetPath: MODEL, delegate },
      runningMode: "VIDEO",
      numPoses: 1,
      outputSegmentationMasks: true,
      minPoseDetectionConfidence: 0.5,
      minPosePresenceConfidence: 0.5,
      minTrackingConfidence: 0.5,
    });
    let m;
    try {
      // iPhones/iPads: the graphics-chip mode gives a blank body outline
      // there (Daniel's test 2026-11-03: no gold dots, "measure height"),
      // so use the main-chip mode from the start.
      m = await v.mod.PoseLandmarker.createFromOptions(v.fileset, opts(IS_IOS ? "CPU" : "GPU"));
    } catch (e) {
      m = await v.mod.PoseLandmarker.createFromOptions(v.fileset, opts("CPU"));
    }
    // Warm it up once on a blank picture: the very first run on a phone is
    // slow (it sets up the graphics chip), so do it before the camera opens.
    try {
      const c = document.createElement("canvas");
      c.width = 256; c.height = 456;
      m.detectForVideo(c, 1, () => {});
    } catch (e) {}
    model = m;
    return model;
  }
  // Some phones give no body outline from the fast (graphics chip) mode;
  // the slower main-chip mode does.
  async function switchToCpu() {
    try {
      const v = await loadVision();
      const m = await v.mod.PoseLandmarker.createFromOptions(v.fileset, {
        baseOptions: { modelAssetPath: MODEL, delegate: "CPU" },
        runningMode: "VIDEO", numPoses: 1, outputSegmentationMasks: true,
        minPoseDetectionConfidence: 0.5, minPosePresenceConfidence: 0.5, minTrackingConfidence: 0.5,
      });
      model = m;
    } catch (e) {}
  }
  // Start loading the scanner as soon as the scan sheet opens, so it's
  // ready by the time the person taps Start (Daniel: "It's not capturing
  // me fast on the first go").
  let modelLoading = null;
  function preloadModel() {
    if (model || modelLoading) return modelLoading;
    modelLoading = loadModel().catch(() => { modelLoading = null; });
    return modelLoading;
  }

  // ---- step 2: the camera (or a video file) ----
  let stream = null, rafId = 0, fileUrl = null;
  // Record the scan (small, low quality) so the person can watch it back on
  // the review screen, like MTailor. Stays on the phone; never uploaded.
  let recorder = null, recChunks = [];
  function startRecording(s) {
    recChunks = [];
    recorder = null;
    if (!window.MediaRecorder) return;
    try {
      const types = ["video/mp4", "video/webm;codecs=vp8", "video/webm"];
      const type = types.find((t) => MediaRecorder.isTypeSupported && MediaRecorder.isTypeSupported(t));
      recorder = new MediaRecorder(s, Object.assign({ videoBitsPerSecond: 700000 }, type ? { mimeType: type } : {}));
      recorder.ondataavailable = (e) => { if (e.data && e.data.size) recChunks.push(e.data); };
      recorder.start(1000);
    } catch (e) { recorder = null; }
  }
  function stopRecording() {
    return new Promise((res) => {
      const r = recorder;
      recorder = null;
      if (!r || r.state === "inactive") { res(null); return; }
      const t = setTimeout(() => res(null), 3000);
      r.onstop = () => {
        clearTimeout(t);
        res(recChunks.length ? URL.createObjectURL(new Blob(recChunks, { type: r.mimeType || "video/mp4" })) : null);
      };
      try { r.stop(); } catch (e) { clearTimeout(t); res(null); }
    });
  }
  function stopCamera() {
    if (recorder) { try { recorder.ondataavailable = null; recorder.stop(); } catch (e) {} recorder = null; }
    if (rafId) cancelAnimationFrame(rafId);
    rafId = 0;
    if (stream) stream.getTracks().forEach((t) => t.stop());
    stream = null;
    if (fileUrl) { URL.revokeObjectURL(fileUrl); fileUrl = null; }
    try { window.speechSynthesis && window.speechSynthesis.cancel(); } catch (e) {}
  }
  function camScreen() {
    dots = null;
    openSheet(
      '<div class="bs-cam">' +
      '<video class="bs-video" playsinline muted autoplay></video>' +
      // Pose figure (under the dots, so the dots show on top) until the person matches it (MTailor).
      // Filled so it reads from 8 feet away (Daniel's ChatGPT silhouette,
      // used as a mask so it can turn from white to gold).
      '<div class="bs-bigpose" aria-hidden="true"><i></i></div>' +
      '<canvas class="bs-overlay"></canvas>' +
      '<div class="bs-scanline" aria-hidden="true" hidden></div>' +
      // Live "you're lined up" graphics: frame corners that turn gold when
      // the whole body is in the picture, three checks that light up one by
      // one, and a capture bar while the front frames are taken.
      '<div class="bs-checks" aria-hidden="true"><span data-k="frame">In frame</span><span data-k="pose">Arms up</span><span data-k="still">Still</span></div>' +
      '<div class="bs-capture" aria-hidden="true" hidden><span>Capturing</span><b><i></i></b></div>' +
      '<div class="bs-cam-top"><span class="bs-step">Getting ready&hellip;</span><button type="button" class="wiz-close" aria-label="Close">&times;</button></div>' +
      '<div class="bs-ring" hidden><svg viewBox="0 0 44 44"><circle cx="22" cy="22" r="19" class="bs-ring-bg"/><circle cx="22" cy="22" r="19" class="bs-ring-fg" pathLength="100" stroke-dasharray="0 100"/></svg><span>0%</span></div>' +
      '<div class="bs-cam-msg" role="status" aria-live="polite">Loading the scanner&hellip;</div>' +
      '<div class="bs-count" hidden></div>' +
      (state.uploaded ? "" : '<div class="bs-cam-bottom"><button type="button" class="bs-voice" aria-pressed="true">Voice on</button></div>') +
      "</div>", true);
    const voice = sheet.querySelector(".bs-voice");
    if (voice) voice.onclick = () => {
      state.voice = !state.voice;
      voice.textContent = state.voice ? "Voice on" : "Voice off";
      voice.setAttribute("aria-pressed", state.voice ? "true" : "false");
      if (!state.voice) try { window.speechSynthesis.cancel(); } catch (x) {}
    };
    const flip = sheet.querySelector(".bs-flip");
    if (flip) flip.onclick = () => {
      state.who = state.who === "self" ? "friend" : "self";
      stopCamera();
      startCamera();
    };
    return sheet.querySelector(".bs-video");
  }
  function openCam() {
    return navigator.mediaDevices.getUserMedia({
      audio: false,
      // Portrait (tall) picture to match a phone held upright; it fills the
      // screen (Daniel's iPhone showed a square picture with black bars).
      video: { facingMode: state.who === "self" ? "user" : "environment", width: { ideal: 720 }, height: { ideal: 1280 }, aspectRatio: { ideal: 9 / 16 } },
    }).then((s) => { stream = s; return s; });
  }
  async function startCamera() {
    const video = camScreen();
    try {
      if (!stream || !stream.active) await openCam();
    } catch (e) {
      showIntro("Camera blocked. Allow camera access in Settings.");
      return;
    }
    if (!sheet) { stopCamera(); return; }
    video.srcObject = stream;
    video.classList.toggle("bs-mirror", state.who === "self");
    sheet.querySelector(".bs-overlay").classList.toggle("bs-mirror", state.who === "self");
    try { await video.play(); } catch (e) {}
    startRecording(stream);
    begin(video);
  }
  async function startVideoFile(file) {
    const video = camScreen();
    fileUrl = URL.createObjectURL(file);
    video.removeAttribute("autoplay");
    video.src = fileUrl;
    video.onended = () => {
      if (state && state.phase !== "done") showIntro("The video ended too soon. Film one full turn, arms up.");
    };
    begin(video);
  }
  async function begin(video) {
    try {
      await (preloadModel() || loadModel());
      if (!model) await loadModel();
    } catch (e) {
      showIntro("The scanner didn't load. Check your connection and try again.");
      return;
    }
    if (!sheet) return;
    if (state.uploaded) { try { await video.play(); } catch (e) {} }
    state.phase = "front";
    state.okSince = 0;
    state.history = [];
    state.fronts = [];
    state.spin = [];
    state.theta = 0;
    runLive(video);
  }

  // Is the person standing the way the scan needs? Returns a message to
  // show (and say), or "" when everything is right.
  // turning: side-on, one foot hides behind the other, so one is enough.
  function inFrameProblem(lm, turning) {
    if (!lm) return "Step into the picture.";
    const vis = (i) => (lm[i].visibility == null ? 1 : lm[i].visibility);
    const nose = lm[0];
    const sh = { x: (lm[11].x + lm[12].x) / 2, y: (lm[11].y + lm[12].y) / 2 };
    const feetY = Math.max(lm[27].y, lm[28].y, lm[29].y, lm[30].y, lm[31].y, lm[32].y);
    const headTop = nose.y - (sh.y - nose.y) * 0.9;
    if (headTop < 0.02) return "Step back. Show your head.";
    if (feetY > 0.975 || (turning ? Math.max(vis(27), vis(28)) : Math.min(vis(27), vis(28))) < 0.4) return "Step back. Show your feet.";
    const bodyH = feetY - headTop;
    if (bodyH < 0.5) return "Come closer.";
    if (bodyH > 0.94) return "Step back a little.";
    if (sh.x < 0.25 || sh.x > 0.75) return "Move to the middle.";
    return "";
  }
  // The "goalpost" pose: upper arms out at shoulder height, elbows bent,
  // forearms straight up, fists closed. It keeps the arms off the torso
  // from every side while turning (so the chest, waist and seat outlines
  // are clean), opens the armpits, holds steadier than straight arms, and
  // keeps the hands close in so the person fills more of the picture.
  // facing: also check the elbows are out to the sides (only visible from
  // the front).
  // Landmarks come as fractions of the picture's width and height. The
  // pose checks compare sideways and up-down distances, so they first put
  // both in the same units (Daniel's iPhone gives a picture that isn't
  // 9:16, and "Face the phone." fired while he was facing it).
  let ASPECT = 9 / 16; // camera picture width / height, set each frame
  const sq = (lm) => lm.map((p) => ({ x: p.x * ASPECT, y: p.y, visibility: p.visibility }));
  function armsUp(lm0, facing) {
    const lm = sq(lm0);
    const T = (lm[23].y + lm[24].y - lm[11].y - lm[12].y) / 2;
    const arm = (s, e, w) =>
      Math.abs(lm[e].y - lm[s].y) < T * 0.45 && // elbow roughly level with the shoulder
      lm[e].y - lm[w].y > T * 0.15 && // wrist above the elbow
      Math.abs(lm[w].x - lm[e].x) < T * 0.55; // forearm roughly upright
    // (loosened 2026-11-03: Daniel's real test never got past the pose check)
    if (!arm(11, 13, 15) || !arm(12, 14, 16)) return false;
    if (facing) {
      const cx = (lm[11].x + lm[12].x) / 2, half = Math.abs(lm[11].x - lm[12].x) / 2;
      if (Math.abs(lm[13].x - cx) < half + T * 0.08 || Math.abs(lm[14].x - cx) < half + T * 0.08) return false;
    }
    return true;
  }
  function facingPhone(lm0) {
    const lm = sq(lm0);
    const T = (lm[23].y + lm[24].y - lm[11].y - lm[12].y) / 2;
    return Math.abs(lm[11].x - lm[12].x) >= T * 0.4;
  }
  function frontProblem(lm) {
    const p = inFrameProblem(lm);
    if (p) return p;
    if (!facingPhone(lm)) return "Face the phone.";
    if (!armsUp(lm, true)) return "Arms up, like the picture.";
    if (Math.abs(lm[27].x - lm[28].x) < Math.abs(lm[23].x - lm[24].x) * 0.5) return "Feet a little apart.";
    return "";
  }
  function stillness(history) {
    if (history.length < 8) return Infinity;
    const pts = [0, 11, 12, 23, 24, 27, 28];
    let maxMove = 0;
    const a = history[history.length - 8], b = history[history.length - 1];
    pts.forEach((i) => { maxMove = Math.max(maxMove, Math.hypot(a[i].x - b[i].x, a[i].y - b[i].y)); });
    return maxMove;
  }

  // True when at least 1% of the outline is body.
  function maskHasBody(d) {
    let n = 0, k = 0;
    for (let i = 0; i < d.length; i += 7) { k++; if (d[i] > 0.5) n++; }
    return n > k * 0.01;
  }
  // One video frame through the model: landmarks always, the outline
  // (mask) copied out only while measuring.
  function detect(video, ts, wantMask) {
    let out = null;
    model.detectForVideo(video, ts, (res) => {
      const lm = res && res.landmarks && res.landmarks[0];
      if (!lm) return;
      out = { lm: lm.map((p) => ({ x: p.x, y: p.y, visibility: p.visibility })) };
      out.yaw = G.bodyYaw(res.worldLandmarks && res.worldLandmarks[0]);
      const mk = res.segmentationMasks && res.segmentationMasks[0];
      if (wantMask && mk) {
        // Some phones hand back an empty outline: then there's no outline.
        let data = null;
        try { data = new Float32Array(mk.getAsFloat32Array()); } catch (e) {}
        if (!data || !maskHasBody(data)) {
          try {
            const u = mk.getAsUint8Array();
            const f = new Float32Array(u.length);
            for (let i = 0; i < u.length; i++) f[i] = u[i] / 255;
            data = maskHasBody(f) ? f : null;
          } catch (e) { data = null; }
        }
        if (data) out.mask = { data, width: mk.width, height: mk.height };
      }
    });
    return out;
  }

  const FRONT_FRAMES = 6;
  const CAPTURE_GAP_MS = 180; // 6 frames ≈ 1 second holding the pose (2 s felt too long)
  const SPIN_TIMEOUT_MS = 45000;
  function runLive(video) {
    const canvas = sheet && sheet.querySelector(".bs-overlay");
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    const msgEl = sheet.querySelector(".bs-cam-msg");
    const stepEl = sheet.querySelector(".bs-step");
    const countEl = sheet.querySelector(".bs-count");
    const ring = sheet.querySelector(".bs-ring");
    const ghost = null;
    const bigPose = sheet.querySelector(".bs-bigpose");
    const scanline = sheet.querySelector(".bs-scanline");
    let lastTs = -1;
    let counting = false;
    // Steady messages (Daniel: MTailor is "much less glitchy"): a new
    // problem message only shows once it has held for 0.7 s, so the text
    // doesn't flicker frame to frame. Good-news messages (ok) and urgent
    // ones (now) show at once. Returns true when that text is on screen,
    // so the voice only says what the screen says.
    let msgShown = "", msgWant = "", msgWantAt = 0;
    const setMsg = (text, ok, now) => {
      if (state.failUntil && performance.now() < state.failUntil) return false;
      const t = performance.now();
      if (text === msgShown) { msgEl.classList.toggle("bs-ok", !!ok); return true; }
      if (text !== msgWant) { msgWant = text; msgWantAt = t; }
      if (!ok && !now && msgShown && t - msgWantAt < 700) return false;
      msgShown = text;
      msgEl.textContent = text;
      // Clean screen: only urgent messages (a failed capture) show.
      msgEl.classList.toggle("bs-msg-alert", !!now);
      msgEl.classList.toggle("bs-ok", !!ok);
      msgEl.classList.remove("bs-msg-in"); void msgEl.offsetWidth; msgEl.classList.add("bs-msg-in");
      return true;
    };
    // First just get seen clearly, arms relaxed (like MTailor); the arms-up
    // figure only shows once they're in a good spot.
    stepEl.textContent = "Step 1 of 2: get in the picture";
    if (bigPose) bigPose.classList.add("bs-gone");
    // MTailor: no text on the camera screen, the voice says it all; and
    // while you set up, the camera sits in a framed box that goes full
    // screen once you're standing in place.
    const camEl = sheet.querySelector(".bs-cam");
    if (camEl && !state.uploaded) camEl.classList.add("bs-clean", "bs-boxed");
    setMsg("Step into the picture.", false, true);
    say("Step into the picture.", true);
    const tick = () => {
      if (!sheet || !state || state.phase === "done") return;
      rafId = requestAnimationFrame(tick);
      if (video.readyState < 2 || !video.videoWidth) return;
      if (canvas.width !== video.videoWidth || canvas.height !== video.videoHeight) { canvas.width = video.videoWidth; canvas.height = video.videoHeight; }
      ASPECT = video.videoWidth / video.videoHeight;
      const ts = state.uploaded ? video.currentTime * 1000 + 2 : performance.now();
      if (ts <= lastTs) return;
      lastTs = ts;
      // Slow phones (iPhone runs the main-chip scanner): run the scanner
      // every other moment and keep the dots animating smoothly in between,
      // instead of the whole screen stuttering.
      if (!state.uploaded && state.detectMs > 35 && ts - (state.detectAt || 0) < state.detectMs * 1.6) { drawGuide(ctx, canvas); return; }
      let d = null;
      const t0 = performance.now();
      try { d = detect(video, ts, true); } catch (e) { return; }
      state.detectMs = (state.detectMs || 0) * 0.7 + (performance.now() - t0) * 0.3;
      state.detectAt = ts;
      const lm = d ? d.lm : null;
      drawGuide(ctx, canvas, lm, d && d.mask);
      setGhost(ghost, lm, state.phase);
      if (counting) return;

      if (state.phase === "front") {
        const problem = frontProblem(lm);
        if (lm) { state.history.push(lm); if (state.history.length > 15) state.history.shift(); }
        const inFrame = !!lm && !inFrameProblem(lm);
        // Stage 1 (Daniel, from MTailor: "first it makes me stand in position
        // where I am seen clearly"): only the whole body in the picture
        // matters, arms relaxed, no pose figure yet.
        if (!state.spotSaid) {
          const solid0 = inFrame && [0, 11, 12, 23, 24, 27, 28].every((i) => (lm[i].visibility == null ? 1 : lm[i].visibility) > 0.7);
          state.parts = lm ? { frame: inFrame, arms: true, legs: true, body: true } : null;
          setChecks(inFrame, false, false);
          if (!solid0) {
            state.inFrameSince = 0;
            const p0 = inFrameProblem(lm);
            if (setMsg(p0 || "Stand still so we can see all of you.") && p0) say(p0);
            return;
          }
          if (!state.inFrameSince) state.inFrameSince = ts;
          setMsg("Hold there…", true);
          if (ts - state.inFrameSince < 700) return;
          state.spotSaid = true;
          if (camEl) camEl.classList.remove("bs-boxed");
          stepEl.textContent = "Step 1 of 2: arms up";
          if (bigPose) bigPose.classList.remove("bs-gone");
          setMsg("Good spot. Now arms up, like the picture.", true);
          say("Great, that's a good spot. Now raise your arms, like the picture.", true);
          return;
        }
        if (bigPose) bigPose.classList.toggle("bs-match", !problem);
        // Which parts are right: the dots on those parts turn gold, the
        // others blink white, so the person sees what to fix.
        state.parts = lm ? {
          frame: inFrame,
          arms: inFrame && armsUp(lm, true),
          legs: inFrame && Math.abs(lm[27].x - lm[28].x) >= Math.abs(lm[23].x - lm[24].x) * 0.5,
          body: inFrame && facingPhone(lm),
        } : null;
        setChecks(inFrame, !problem, !problem && stillness(state.history) < 0.045);
        // In the picture but no body outline for a second: switch the
        // scanner to its main-chip mode now, before capturing.
        if (inFrame && !d.mask) {
          state.noMaskSince = state.noMaskSince || ts;
          if (ts - state.noMaskSince > 1000 && !state.triedCpu) { state.triedCpu = true; switchToCpu(); }
        } else state.noMaskSince = 0;
        // First time they're well placed: say so, then the next step.
        // Only once the whole body has been clearly in the picture for a
        // moment (Daniel: it said "great spot" before he was in frame).
        const solid = inFrame && [0, 11, 12, 23, 24, 27, 28].every((i) => (lm[i].visibility == null ? 1 : lm[i].visibility) > 0.7);
        if (!solid) state.inFrameSince = 0;
        else if (!state.inFrameSince) state.inFrameSince = ts;
        if (solid && ts - state.inFrameSince > 700 && !state.spotSaid) {
          state.spotSaid = true;
          if (problem) { setMsg("Good spot. " + problem, true); say(armsUp(lm, true) ? "Great, that's a good spot." : "Great, that's a good spot. Now raise your arms, like the picture.", true); return; }
        }
        // The pose check can flicker for a frame or two (Daniel: stuck in a
        // "Perfect. Hold still." loop), so a problem only counts once it has
        // lasted 0.6 s, and "Perfect" is said at most once every 6 s.
        if (problem) {
          state.problemSince = state.problemSince || ts;
          if (!state.okSince || ts - state.problemSince > 600) { state.okSince = 0; if (setMsg(problem)) say(problem); return; }
        } else state.problemSince = 0;
        setMsg("Hold still.", true);
        if (!state.okSince) {
          state.okSince = ts;
          if (!state.perfectAt || ts - state.perfectAt > 6000) { state.perfectAt = ts; say("Perfect. Hold still.", true); }
        }
        // Capture straight away, no countdown (Daniel: "it needs to capture
        // as fast as MTailor").
        if (ts - state.okSince > 250) { state.phase = "frontCapture"; state.captureStart = ts; }
        return;
      }

      if (state.phase === "frontCapture") {
        // Keep the gold figure up and hold the pose about 2 seconds while
        // the frames are taken (Daniel: "the capture was too fast, keep me
        // in that position with the gold body").
        if (bigPose) bigPose.classList.add("bs-match");
        state.parts = { frame: true, arms: true, legs: true, body: true };
        setMsg("Capturing… hold still.", true);
        setCapture(state.fronts.length / FRONT_FRAMES);
        // Never get stuck here (Daniel waited and it never moved on): note
        // why frames are skipped, move on with what we have after 2.5 s,
        // switch the scanner to its slower mode if the camera gives no body
        // outline, and after 6 s say what went wrong and start over.
        const capFor = ts - (state.captureStart || ts);
        let why = "";
        if (!lm) {
          why = "no person";
          // They left the picture: back to the pose check.
          state.lostSince = state.lostSince || ts;
          if (ts - state.lostSince > 800 && !state.fronts.length) {
            state.phase = "front"; state.okSince = 0; state.lastFrontAt = 0; state.lostSince = 0;
            if (bigPose) bigPose.classList.remove("bs-match");
            return;
          }
        } else state.lostSince = 0;
        if (!lm) { /* handled above */ }
        else if (!d.mask) why = "no outline";
        else if (!(state.lastFrontAt && ts - state.lastFrontAt < CAPTURE_GAP_MS)) {
          let f;
          try { f = G.measureFrontFrame(lm, d.mask); } catch (e) { f = { error: "math " + (e && e.message) }; }
          if (!f.error) { f.yaw = d.yaw; state.fronts.push(f); state.lastFrontAt = ts; state.flashAt = performance.now(); cue.tick(); }
          else why = "measure " + f.error;
        }
        if (why) state.capWhy = why;
        setCapture(state.fronts.length / FRONT_FRAMES);
        if (state.capWhy === "no outline" && capFor > 1500 && !state.triedCpu && !state.fronts.length) {
          state.triedCpu = true;
          switchToCpu();
        }
        if (capFor > 6000 && !state.fronts.length) {
          setMsg("Couldn't capture (" + (state.capWhy || "unknown") + "). Try again.", false, true);
          state.failUntil = performance.now() + 5000; // keep the reason on screen
          stepEl.textContent = "Step 1 of 2 · retry (" + (state.capWhy || "unknown") + ")";
          say("Step into the picture.", true);
          state.phase = "front"; state.okSince = 0; state.lastFrontAt = 0;
          return;
        }
        if (state.fronts.length < FRONT_FRAMES && !(state.fronts.length >= 3 && capFor > 1600) && !(state.fronts.length >= 1 && capFor > 2500)) return;
        state.base = G.combine(state.fronts);
        if (state.base.error) { state.fronts = []; state.lastFrontAt = 0; state.phase = "front"; return; }
        state.turn = G.turnTracker(G.median(state.fronts.map((x) => x.yaw)));
        state.armsDownSince = 0;
        // "You're being measured" moment: a gold sweep runs down the body
        // and measurement lines draw across shoulders, chest, waist, hips
        // and legs (drawn in drawGuide).
        state.fxAt = performance.now();
        state.fxLm = lm;
        state.phase = "spin";
        state.parts = null;
        if (bigPose) bigPose.classList.add("bs-gone");
        setCapture(null);
        setChecks(null);
        scanline.hidden = false;
        cue.go();
        state.spinStart = ts;
        state.lastAngleTs = ts;
        stepEl.textContent = "Step 2 of 2: turn around";
        ring.hidden = false;
        setMsg("Got it. Now turn slowly, all the way around.", true);
        say("Got it. Now turn slowly, all the way around.", true);
        return;
      }

      if (state.phase === "stepout") {
        // Done once nobody has been there for 1.5 s. The scanner sometimes
        // keeps "seeing" a person who left (Daniel 2026-12-22: told to step
        // out again and again while already out), so only a clear person
        // counts, the reminder comes once, and it ends after 9 s anyway:
        // no measurement needs the empty room.
        if (G.personThere(lm, d && d.mask)) state.emptySince = 0;
        else if (!state.emptySince) state.emptySince = ts;
        const outFor = ts - state.stepoutStart;
        if ((state.emptySince && ts - state.emptySince > 1500 && outFor > 2500) || outFor > 9000) { finishScan(true); return; }
        if (!state.emptySince && outFor > 5500 && !state.stepoutNudged) { state.stepoutNudged = true; say("Step all the way out of the picture.", true); }
        return;
      }

      if (state.phase === "spin") {
        const p = inFrameProblem(lm, true);
        // Only a real, lasting arm drop gets a reminder (Daniel 2026-12-22:
        // it kept saying "arms up" while his arms were up).
        if (lm && G.armsDropped(lm)) state.armsDownSince = state.armsDownSince || ts;
        else state.armsDownSince = 0;
        const armsDown = !!state.armsDownSince && ts - state.armsDownSince > 800;
        if (p) { if (setMsg(p)) say(p); }
        else if (armsDown) { if (setMsg("Keep your arms up.")) say("Arms up."); }
        if (lm) {
          // Keep following the turn even when a frame can't be measured.
          const was = state.theta;
          state.theta = state.turn.add(d.yaw, ts).theta;
          if (state.theta > was + 1) state.lastAngleTs = ts;
          if (d.mask && !p && !state.armsDownSince) {
            const f = G.measureSideFrame(lm, d.mask, state.base.sideFracs);
            if (!f.error) { f.angle = state.turn.angle; state.spin.push(f); }
          }
        }
        const pct = Math.min(100, Math.round((state.theta / 360) * 100));
        // A soft tick every 10% of the turn, so it feels like being measured.
        const tenth = Math.floor(pct / 10);
        if (tenth > (state.tickTenth || 0)) { state.tickTenth = tenth; tone(1320, 45); }
        ring.querySelector(".bs-ring-fg").setAttribute("stroke-dasharray", pct + " 100");
        ring.querySelector("span").textContent = pct + "%";
        if (!p && !armsDown) {
          const said = state.saidPct || 0;
          if (pct >= 25 && said < 25) { state.saidPct = 25; say("Keep turning, slowly.", true); }
          else if (pct >= 50 && said < 50) { state.saidPct = 50; say("Halfway.", true); }
          else if (pct >= 75 && said < 75) { state.saidPct = 75; say("Almost there.", true); }
          setMsg("Keep turning… " + pct + "%", true);
        }
        if (state.turn.done) {
          state.result = spinResult();
          if (!state.result) return;
          cue.done();
          if (state.uploaded) { finishScan(); return; }
          // MTailor's last step (Daniel 2026-11-04, idea 8): walk out and
          // film the empty room for a few seconds.
          state.phase = "stepout";
          state.stepoutStart = ts;
          state.emptySince = 0;
          state.stepoutNudged = false;
          ring.hidden = true;
          say("Done. Now step out of the picture, for a few seconds.", true);
          return;
        }
        if (ts - state.spinStart > SPIN_TIMEOUT_MS || ts - state.lastAngleTs > 12000) {
          state.phase = "done";
          stopCamera();
          showIntro("We didn't see a full turn. Try again, slowly.");
        }
      }
    };
    rafId = requestAnimationFrame(tick);
  }
  function countdown(el, done) {
    let n = 3;
    el.hidden = false;
    const step = () => {
      if (!sheet) return;
      if (n === 0) { el.hidden = true; done(); return; }
      el.textContent = n;
      el.classList.remove("bs-pop");
      void el.offsetWidth;
      el.classList.add("bs-pop");
      say(String(n), true);
      cue.tick();
      n--;
      setTimeout(step, 550);
    };
    step();
  }
  // Live scan effect ON the body (Daniel: no outlines, "real-time graphics
  // flashing over my body"; copied from MTailor's recording): a grid of
  // glowing dots fills the person's shape every frame, white on the face,
  // gold on the body. The dots twinkle, a brighter band sweeps up and down,
  // and every captured frame flashes them all. Before the pose is right the
  // dots are soft white; once it is right they turn gold.
  // Smooth dots (Daniel: MTailor is "much less glitchy"): each dot eases
  // towards the latest outline instead of jumping, so they fade in and out
  // and glide as the person moves. drawGuide(ctx, canvas) with no lm just
  // keeps animating the last outline between scanner runs.
  let dots = null;
  function drawGuide(ctx, canvas, lm, mask) {
    const W = canvas.width, H = canvas.height;
    // Bigger, even, solid dots with no glow or twinkle (Daniel sent
    // MTailor's screen: "notice how clear and simple this is").
    // Daniel 2026-11-04: "make the dots smaller and more of them so it
    // really grabs onto the body" (was W / 22).
    const gap = W / 40, r0 = gap * 0.3;
    const cols = Math.ceil(W / gap), rows = Math.ceil(H / gap);
    let fresh = false;
    if (!dots || dots.cols !== cols || dots.rows !== rows) { dots = { cols, rows, cur: new Float32Array(cols * rows), tgt: new Float32Array(cols * rows), lm: null }; fresh = true; }
    if (lm !== undefined) {
      if (lm && mask) {
        const m = mask.data, mw = mask.width, mh = mask.height;
        // Dots only on the person (Daniel: "nothing else in the screen"):
        // anything the outline catches outside a box around their joints
        // (a chair, a coat, the bookshelf) gets no dots.
        let bx0 = 1e9, bx1 = -1e9, by0 = 1e9, by1 = -1e9;
        lm.forEach((q) => { if ((q.visibility == null ? 1 : q.visibility) < 0.3) return; bx0 = Math.min(bx0, q.x); bx1 = Math.max(bx1, q.x); by0 = Math.min(by0, q.y); by1 = Math.max(by1, q.y); });
        const shw = Math.abs(lm[11].x - lm[12].x) * W, tor = Math.abs((lm[23].y + lm[24].y - lm[11].y - lm[12].y) / 2) * H;
        bx0 = bx0 * W - shw * 0.3; bx1 = bx1 * W + shw * 0.3;
        by0 = by0 * H - tor * 0.45; by1 = by1 * H + tor * 0.2;
        for (let gy = 0; gy < rows; gy++) {
          const my = Math.min(mh - 1, Math.floor((((gy + 0.5) * gap) / H) * mh)) * mw;
          const yy = (gy + 0.5) * gap;
          for (let gx = 0; gx < cols; gx++) {
            const xx = (gx + 0.5) * gap;
            dots.tgt[gy * cols + gx] = xx >= bx0 && xx <= bx1 && yy >= by0 && yy <= by1 && m[my + Math.min(mw - 1, Math.floor((xx / W) * mw))] > 0.5 ? 1 : 0;
          }
        }
        // Keep only dots joined to the body (flood fill from the chest), so
        // a chair or coat touching nothing gets no dots.
        // Seeds: the middle of the chest and each body joint.
        const keep = new Uint8Array(cols * rows), stack = [];
        const seeds = [{ x: (lm[11].x + lm[12].x + lm[23].x + lm[24].x) / 4, y: (lm[11].y + lm[12].y + lm[23].y + lm[24].y) / 4 }]
          .concat([0, 11, 12, 13, 14, 15, 16, 23, 24, 25, 26, 27, 28].map((k) => lm[k]).filter((q) => (q.visibility == null ? 1 : q.visibility) > 0.5));
        seeds.forEach((q) => {
          const sx = Math.floor((q.x * W) / gap), sy = Math.floor((q.y * H) / gap);
          for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
            const gx = sx + dx, gy = sy + dy, j = gy * cols + gx;
            if (gx >= 0 && gy >= 0 && gx < cols && gy < rows && dots.tgt[j] && !keep[j]) { keep[j] = 1; stack.push(j); }
          }
        });
        while (stack.length) {
          const i = stack.pop(), gx = i % cols, gy = (i - gx) / cols;
          [[1, 0], [-1, 0], [0, 1], [0, -1]].forEach(([dx, dy]) => {
            const nx = gx + dx, ny = gy + dy;
            if (nx < 0 || ny < 0 || nx >= cols || ny >= rows) return;
            const j = ny * cols + nx;
            if (!keep[j] && dots.tgt[j]) { keep[j] = 1; stack.push(j); }
          });
        }
        if (stack.length === 0 && keep.some((k) => k)) for (let i = 0; i < keep.length; i++) dots.tgt[i] = keep[i];
        dots.lm = lm;
        if (fresh) dots.cur.set(dots.tgt);
      } else dots.tgt.fill(0);
    }
    ctx.clearRect(0, 0, W, H);
    const L = dots.lm;
    if (!L) return;
    const t = performance.now() / 1000;
    const ok = state && (state.okSince || state.phase === "spin" || state.phase === "frontCapture");
    const body = ok ? [201, 154, 163] : [215, 222, 235];
    const since = state && state.flashAt ? performance.now() - state.flashAt : 1e9;
    const flash = since < 260 ? 1 - since / 260 : 0;
    // Face: around the nose, out to the ears.
    const nose = L[0], earL = L[7], earR = L[8];
    const fr = earL && earR ? Math.max(Math.abs(earL.x - earR.x) * W * 0.85, gap * 1.5) : gap * 2;
    const fx = nose.x * W, fy = nose.y * H;
    const parts = state && (state.phase === "front" || state.phase === "frontCapture") ? state.parts : null;
    const shY = ((L[11].y + L[12].y) / 2) * H, hipY = ((L[23].y + L[24].y) / 2) * H;
    const shL = Math.min(L[11].x, L[12].x) * W, shR = Math.max(L[11].x, L[12].x) * W;
    const blink = 0.5 + 0.5 * Math.sin(t * 9);
    const WHITE = [255, 255, 255];
    ctx.save();
    for (let gy = 0; gy < rows; gy++) {
      const y = (gy + 0.5) * gap;
      for (let gx = 0; gx < cols; gx++) {
        const i = gy * cols + gx;
        // Follow quickly: dots appear and leave with the person, no trail.
        const v = (dots.cur[i] += (dots.tgt[i] - dots.cur[i]) * 0.6);
        if (v < 0.04) continue;
        const x = (gx + 0.5) * gap;
        const face = Math.hypot(x - fx, y - fy) < fr;
        let a = Math.min(1, 0.92 * v + flash);
        const r = r0 * (0.55 + 0.45 * v) * (1 + 0.3 * flash);
        // Face white, body light burgundy, legs lighter still (MTailor shades by area).
        let c = face || flash > 0.5 ? WHITE : y > hipY ? (ok ? [226, 196, 201] : body) : body;
        if (parts && !face) {
          // Arm dots: above the shoulders or out past them. Leg dots: below the hips.
          const part = !parts.frame ? "frame" : (y < shY + gap || x < shL - gap || x > shR + gap) ? "arms" : y > hipY ? "legs" : "body";
          if (parts[part]) c = y > hipY ? [226, 196, 201] : [201, 154, 163];
          else { c = WHITE; a *= 0.45 + 0.55 * blink; }
        }
        ctx.fillStyle = "rgba(" + c[0] + "," + c[1] + "," + c[2] + "," + a.toFixed(3) + ")";
        ctx.beginPath(); ctx.arc(x, y, r, 0, 6.283); ctx.fill();
      }
    }
    ctx.restore();
    if (state && state.fxAt) drawMeasureFx(ctx, W, H, W / 22);
  }
  // The "being measured" moment after the front capture: a light burgundy line sweeps
  // from head to feet, and as it passes each level a measurement line draws
  // out across the body (shoulders, chest, waist, hips, thighs), then they
  // all fade. About 2 seconds.
  const FX_MS = 2200;
  function drawMeasureFx(ctx, W, H, gap) {
    const e = performance.now() - state.fxAt;
    if (e > FX_MS) { state.fxAt = 0; return; }
    const L = state.fxLm;
    if (!L) return;
    const P = (i) => ({ x: L[i].x * W, y: L[i].y * H });
    const sh = { x: (P(11).x + P(12).x) / 2, y: (P(11).y + P(12).y) / 2 };
    const hp = { x: (P(23).x + P(24).x) / 2, y: (P(23).y + P(24).y) / 2 };
    const T = hp.y - sh.y;
    const shW = Math.abs(P(11).x - P(12).x), hipW = Math.abs(P(23).x - P(24).x);
    const top = P(0).y - T * 0.45, feet = Math.max(P(27).y, P(28).y) + T * 0.08;
    const knee = (P(25).y + P(26).y) / 2;
    const levels = [
      { y: sh.y, half: shW * 0.62 },
      { y: sh.y + T * 0.3, half: shW * 0.55 },
      { y: sh.y + T * 0.72, half: Math.max(hipW, shW * 0.4) * 0.95 },
      { y: hp.y + T * 0.08, half: Math.max(hipW, shW * 0.4) * 1.15 },
      { y: hp.y + (knee - hp.y) * 0.35, half: Math.max(hipW, shW * 0.4) * 1.05 },
    ];
    const sweep = Math.min(1, e / (FX_MS * 0.6));
    const sy = top + (feet - top) * sweep;
    const fade = e > FX_MS * 0.75 ? 1 - (e - FX_MS * 0.75) / (FX_MS * 0.25) : 1;
    ctx.save();
    ctx.globalAlpha = Math.max(0, fade);
    ctx.lineCap = "round";
    // The sweeping line.
    if (sweep < 1) {
      const g = ctx.createLinearGradient(0, 0, W, 0);
      g.addColorStop(0, "rgba(236,208,213,0)"); g.addColorStop(0.5, "rgba(236,208,213,0.95)"); g.addColorStop(1, "rgba(236,208,213,0)");
      ctx.shadowColor = "rgba(201,154,163,0.9)"; ctx.shadowBlur = gap;
      ctx.fillStyle = g; ctx.fillRect(0, sy - gap * 0.12, W, gap * 0.24);
      ctx.shadowBlur = 0;
    }
    // Measurement lines, each drawing out from the middle once the sweep passes.
    levels.forEach((lv) => {
      const passed = (sy - lv.y) / (gap * 6);
      if (passed <= 0) return;
      const k = Math.min(1, passed);
      const cx = sh.x + (hp.x - sh.x) * Math.max(0, Math.min(1, (lv.y - sh.y) / (T || 1)));
      const half = lv.half * (1 - Math.pow(1 - k, 3));
      ctx.strokeStyle = "rgba(236,208,213,0.95)";
      ctx.lineWidth = gap * 0.13;
      ctx.beginPath(); ctx.moveTo(cx - half, lv.y); ctx.lineTo(cx + half, lv.y); ctx.stroke();
      ctx.fillStyle = "rgba(248,232,235,1)";
      [cx - half, cx + half].forEach((x) => { ctx.beginPath(); ctx.arc(x, lv.y, gap * 0.22, 0, 6.283); ctx.fill(); });
    });
    ctx.restore();
  }
  // The outline figures are gone from the camera (Daniel); kept as no-op.
  function setGhost() {}

  // frame / pose / still: true, false, or null (hide all checks).
  const chipOff = {};
  function setChecks(frame, pose, still) {
    if (!sheet) return;
    const box = sheet.querySelector(".bs-checks");
    if (!box) return;
    box.hidden = frame === null;
    const on = { frame: !!frame, pose: !!(frame && pose), still: !!(frame && pose && still) };
    // A check lights at once but only goes out after 0.5 s, so the chips
    // don't flicker (Daniel: smooth like MTailor).
    const now = performance.now();
    box.querySelectorAll("span").forEach((el) => {
      const k = el.dataset.k;
      if (on[k] || frame === null) { chipOff[k] = 0; el.classList.toggle("on", !!on[k]); return; }
      if (!el.classList.contains("on")) return;
      chipOff[k] = chipOff[k] || now;
      if (now - chipOff[k] > 500) { el.classList.remove("on"); chipOff[k] = 0; }
    });
  }
  function setCapture(frac) {
    const c = sheet && sheet.querySelector(".bs-capture");
    if (!c) return;
    c.hidden = frac === null;
    if (frac !== null) c.querySelector("i").style.width = Math.round(frac * 100) + "%";
  }

  // ---- step 3: the numbers ----
  // The numbers from the turn (null if the turn was too quick to use).
  function spinResult() {
    const thetas = state.spin.map((f) => f.angle);
    const chestCover = G.spinGirth(state.spin, thetas, "chest", state.heightCm);
    if (!isFinite(chestCover.value)) {
      state.phase = "done";
      stopCamera();
      showIntro("Too fast. Try again, slower.");
      return null;
    }
    // Side-on frames give the leg depths (thigh, calf).
    let sides = state.spin.filter((f) => Math.abs(Math.cos((f.angle * Math.PI) / 180)) < 0.35);
    if (!sides.length) sides = state.spin;
    const result = G.finish(state.base, sides, state.heightCm, { spin: { frames: state.spin, thetas }, weightKg: state.weightLb * 0.45359 });
    state.spin = [];
    state.fronts = [];
    return result;
  }
  function finishScan(quiet) {
    state.phase = "done";
    const rec = stopRecording();
    if (!quiet) say("Done.", true);
    else tone(990, 90);
    rec.then((url) => {
      stopCamera();
      if (!state) return;
      if (state.replay) URL.revokeObjectURL(state.replay);
      state.replay = url;
      showMeasuring(showGreatJob);
    });
  }
  // "Measuring you…": the gold figure with a scan line, and each part
  // ticked off one by one, so it feels like a real fitting (Daniel: make
  // it feel like "I'm actually getting measured").
  const MEAS_PARTS = ["Shoulders", "Chest", "Waist", "Hips", "Arms", "Legs"];
  function showMeasuring(next) {
    const gap = 420, first = 450;
    openSheet('<div class="ps-body bs-measuring">' +
      '<div class="bs-meas-fig" aria-hidden="true"><i></i><span class="bs-meas-line"></span></div>' +
      '<h3 class="bs-page-title">Measuring you&hellip;</h3>' +
      '<ul class="bs-meas-list">' + MEAS_PARTS.map((t, i) => '<li style="animation-delay:' + (first + i * gap) / 1000 + 's"><b></b>' + t + "</li>").join("") + "</ul>" +
      "</div>");
    MEAS_PARTS.forEach((_, i) => tone(990, 70, first + i * gap));
    setTimeout(() => { if (sheet && state && next) next(); }, first + MEAS_PARTS.length * gap + 800);
  }
  // "Great job!" then the review (MTailor's order).
  function showGreatJob() {
    openSheet('<div class="ps-body bs-intro bs-page bs-great">' +
      // Daniel's gold figure in a ring (no big gold circle, no double tick).
      '<div class="bs-page-art"><img class="bs-great-art" src="./assets/scan-clothes/great-job.webp?v=20261111burg" alt="" width="430" height="435"></div>' +
      '<h3 class="bs-page-title">Great job!</h3>' +
      '<p class="bs-page-sub">Last step: check your scan.</p>' +
      "</div>" +
      '<div class="ps-actions"><button type="button" class="btn-primary bs-go-review">Check My Scan</button>' +
      '<button type="button" class="btn-ghost bs-redo">Scan again</button></div>');
    sheet.querySelector(".bs-go-review").onclick = () => showReview(state.result);
    sheet.querySelector(".bs-redo").onclick = () => showIntro();
  }

  // ---- step 3b: check each requirement (like MTailor) ----
  // Every answer must be Yes before the numbers show; a No means scan again.
  function showReview(result) {
    const h = state.heightCm, ft = Math.floor(h / 2.54 / 12), inch = Math.round((h / 2.54 - ft * 12) * 2) / 2;
    // MTailor's three questions, shown one at a time.
    const qs = [
      "Are your hands in fists?",
      "For the whole video, is your entire body on screen with nothing blocking you?",
      "Did you turn all the way around? (Don't worry how fast you turned.)",
    ];
    openSheet(head("Quick Check") +
      '<div class="ps-body bs-review">' +
      (state.replay ? '<video class="bs-replay' + (state.who === "self" ? " bs-mirror" : "") + '" src="' + state.replay + '" autoplay muted loop playsinline></video>' : "") +
      qs.map((q, i) => '<div class="bs-q" data-i="' + i + '"><span>' + esc(q) + "</span>" +
        '<div class="ps-type bs-yn"><button type="button" data-v="yes">Yes</button><button type="button" data-v="no">No</button></div></div>').join("") +
      '<p class="bs-alert bs-redo-msg" hidden>Fix that, then scan again.</p>' +
      "</div>" +
      '<div class="ps-actions"><button type="button" class="btn-primary bs-see" disabled>See My Measurements</button>' +
      '<button type="button" class="btn-ghost bs-redo">Scan again</button></div>');
    const answers = qs.map(() => null);
    const update = () => {
      // Each question lights up once the one before it is answered.
      sheet.querySelectorAll(".bs-q").forEach((q, i) => q.classList.toggle("bs-q-wait", i > 0 && answers[i - 1] === null));
      const anyNo = answers.indexOf("no") !== -1;
      sheet.querySelector(".bs-see").disabled = anyNo || answers.indexOf(null) !== -1;
      sheet.querySelector(".bs-redo-msg").hidden = !anyNo;
    };
    sheet.querySelectorAll(".bs-q").forEach((q) => {
      const i = +q.dataset.i;
      q.querySelectorAll("button").forEach((b) => (b.onclick = () => {
        answers[i] = b.dataset.v;
        q.querySelectorAll("button").forEach((x) => x.classList.toggle("selected", x === b));
        q.classList.toggle("bs-q-no", b.dataset.v === "no");
        update();
      }));
    });
    update();
    sheet.querySelector(".bs-see").onclick = () => showResults(result);
    sheet.querySelector(".bs-redo").onclick = () => showIntro();
  }

  // ---- compare the scan with saved measurements (admin) ----
  // Like the fit questionnaire (Daniel 2026-12-22): columns Scan | Client |
  // Diff, set to the admin's own measurements each time, with a search to
  // switch to any client. Finished suit sizes are compared, or body sizes
  // for a client whose saved numbers are body measurements.
  function mountCompare(box, result) {
    if (!box || typeof currentIsAdmin === "undefined" || !currentIsAdmin || !currentProfile) return;
    const me = myself();
    let client = intro.client || me;
    const r5 = (v) => Math.round(v * 2) / 2;
    const list = { input: "bsCmpSearch", box: "bsCmpResults", msg: "bsCmpMsg", seq: 0, pick: (c) => { client = c; render(); } };
    const render = () => {
      const saved = client.measurements || {};
      const body = saved.measure_type === "body";
      const scan = body ? result.values : finishedFrom(result.values);
      const rows = body ? SITE_ROWS.map(([id]) => [id, mDef(id).label]) : FINISHED_FROM_BODY.map(([id, , , , label]) => [id, label]);
      const off = [];
      const html = rows.map(([id, label]) => {
        const v = scan[id], sv = +saved[id] > 0 ? +saved[id] : null;
        let diff = '<span class="fq-dim">&mdash;</span>';
        if (isFinite(v) && sv !== null) {
          const d = r5(v - sv), a = Math.abs(d);
          off.push(a);
          diff = '<em class="fq-' + (a <= 2 ? "good" : a <= 4 ? "fair" : "rough") + '">' + (d > 0 ? "+" : "") + d + "</em>";
        }
        const num = (n) => (isFinite(n) && n !== null ? n : '<span class="fq-dim">&mdash;</span>');
        return '<div class="fq-row fq-side"><span>' + esc(label) + "</span><b>" + num(v) + "</b><b>" + num(sv) + "</b>" + diff + "</div>";
      }).join("");
      const name = client.name || client.email;
      box.innerHTML = '<div class="ps-group">Compare measurements</div>' +
        '<p class="bs-small"><b>' + esc(name) + "</b> &middot; " +
        (off.length ? "average " + r5(off.reduce((x, y) => x + y, 0) / off.length) + " cm off" : "no saved numbers yet") + "</p>" +
        '<div class="fq-table"><div class="fq-row fq-side fq-th"><span>cm</span><span>Scan</span><span>' + esc(name.split(/[\s@]/)[0]) + "</span><span>Diff</span></div>" + html + "</div>" +
        '<p class="bs-small">' + (body ? "Body sizes." : "Finished suit sizes. Scan = body plus slim-fit room.") + "</p>" +
        '<button type="button" class="btn-ghost bs-cmp-switch">Switch client</button>' +
        (client.id !== me.id ? '<button type="button" class="btn-ghost bs-cmp-me">Back to my measurements</button>' : "") +
        '<div class="bs-cmp-find" hidden><div class="measure-field fs-field"><label for="bsCmpSearch">Client name or email</label><div class="measure-input-wrap"><input type="search" id="bsCmpSearch" autocomplete="off" autocapitalize="none" spellcheck="false" enterkeyhint="search"></div></div>' +
        '<div id="bsCmpResults" class="mc-results brand-keep" aria-live="polite"></div><p class="account-status-msg" id="bsCmpMsg" hidden></p></div>';
      const find = box.querySelector(".bs-cmp-find"), input = box.querySelector("#bsCmpSearch");
      box.querySelector(".bs-cmp-switch").onclick = () => {
        find.hidden = !find.hidden;
        if (!find.hidden) { mcSearch(false, list); input.focus(); }
      };
      const mine = box.querySelector(".bs-cmp-me");
      if (mine) mine.onclick = () => { client = me; render(); };
      input.oninput = () => { clearTimeout(list.timer); list.timer = setTimeout(() => mcSearch(false, list), 300); };
      // Saved like the questionnaire's comparisons (same table, answers.source
      // tells them apart), once per scan and client, to tune the scan.
      const logged = (result.comparedWith = result.comparedWith || {});
      if (off.length && !logged[client.id] && typeof mcCall === "function") {
        const id = client.id;
        logged[id] = true;
        mcCall({ action: "save_fit_quiz", answers: { source: "body_scan", heightCm: state.heightCm, weightLb: state.weightLb, body: result.values, pm: result.pm, extras: result.extras, raw: result.raw }, estimate: scan, saved, client_id: id, client_name: name }).catch(() => { logged[id] = false; });
      }
    };
    render();
  }

  // ---- step 4: check the numbers ----
  function showResults(result) {
    state = state || { heightCm: formHeightCm() || 178, who: "self" };
    state.result = result;
    const warn = [];
    if (result.flags.indexOf("arms") !== -1) warn.push("Your arms looked close to your sides, so the chest may read big.");
    if (result.flags.indexOf("loose") !== -1) warn.push("Loose shorts seen. Hips and thigh come from height and weight; waist and stomach lean on them too. Tight shorts give a real reading.");
    const row = (id, label, val, pm, note) => {
      const def = mDef(id);
      const bad = !isFinite(val) || (def && (val < def.min || val > def.max));
      return '<div class="bs-row' + (bad ? " bs-row-bad" : "") + '"><div class="bs-row-text"><span class="bs-row-label">' + esc(label) + "</span>" +
        (note ? '<span class="bs-row-note">' + esc(note) + "</span>" : "") + "</div>" +
        '<div class="measure-input-wrap bs-row-input"><input type="number" step="0.5" inputmode="decimal" data-id="' + esc(id) + '" value="' + (isFinite(val) ? val : "") + '"><span class="unit">cm</span></div>' +
        '<span class="bs-row-pm">' + (isFinite(val) ? "&plusmn;" + pm + " cm &middot; " + inches(val) + " in" : "Measure by hand") + "</span></div>";
    };
    const jacketRows = SITE_ROWS.filter((r) => r[1] === "jacket").map((r) => row(r[0], mDef(r[0]).label, result.values[r[0]], result.pm[r[0]], STYLE_IDS[r[0]])).join("");
    const pantsRows = SITE_ROWS.filter((r) => r[1] === "pants").map((r) => row(r[0], mDef(r[0]).label, result.values[r[0]], result.pm[r[0]], STYLE_IDS[r[0]])).join("");
    const extraRows = EXTRA_ROWS.map((r) => row("x_" + r[0], r[1], result.extras[r[0]], result.extraPm[r[0]], "")).join("");
    const fin = finishedFrom(result.values);
    const finRows = FINISHED_FROM_BODY.map(([id, from, , , label]) => row("f_" + id, label, fin[id], result.pm[from] || 2, "")).join("");
    openSheet(head("Your Measurements") +
      '<div class="ps-body bs-results">' +
      // Daniel's "Scan complete" banner (2026-11-04), replacing the big gold circle.
      '<div class="bs-done-badge"><img src="./assets/scan-clothes/scan-complete.webp?v=20261111burg" alt="" width="297" height="300"><span>Scan complete</span></div>' +
      '<div class="bs-compare"></div>' +
      '<p class="bs-lead">Tap a number to change it.</p>' +
      warn.map((w) => '<p class="bs-alert">' + esc(w) + "</p>").join("") +
      '<div class="ps-group">Jacket</div>' + jacketRows +
      '<div class="ps-group">Pants</div>' + pantsRows +
      '<details class="bs-extra"><summary>Extra measurements for our tailor</summary>' + extraRows + "</details>" +
      '<details class="bs-extra bs-finished"><summary>Finished suit sizes (estimate)</summary>' +
        '<p class="bs-small">Your body numbers plus the room a slim-fit suit needs.</p>' + finRows + "</details>" +
      '<button type="button" class="btn-ghost bs-share">Share my numbers</button>' +
      '<p class="bs-small">Our tailor checks every scan.</p>' +
      "</div>" +
      '<div class="ps-actions"><button type="button" class="btn-primary bs-use">Use These Measurements</button>' +
      '<button type="button" class="btn-ghost bs-again">Scan again</button></div>');
    sheet.querySelectorAll(".bs-row").forEach((r, i) => (r.style.animationDelay = 120 + i * 45 + "ms"));
    mountCompare(sheet.querySelector(".bs-compare"), result);
    sheet.querySelector(".bs-again").onclick = () => showIntro();
    sheet.querySelector(".bs-use").onclick = () => useResults();
    // Send the numbers by text or email (Daniel: friends scan, then send
    // them so the finished estimates can be checked against suits that fit).
    sheet.querySelector(".bs-share").onclick = () => {
      const lines = ["My Scott's Suits body scan", "Height: " + Math.round(state.heightCm) + " cm"];
      const val = (id) => { const el = sheet.querySelector('.bs-row input[data-id="' + id + '"]'); const v = el ? parseFloat(el.value) : NaN; return isFinite(v) ? v : null; };
      lines.push("", "Body:");
      SITE_ROWS.forEach(([id]) => { const v = val(id), d = mDef(id); if (v !== null && d) lines.push(d.label + ": " + v + " cm"); });
      EXTRA_ROWS.forEach(([id, label]) => { const v = val("x_" + id); if (v !== null) lines.push(label + ": " + v + " cm"); });
      lines.push("", "Finished suit sizes (estimate):");
      FINISHED_FROM_BODY.forEach(([id, , , , label]) => { const v = val("f_" + id); if (v !== null) lines.push(label + ": " + v + " cm"); });
      const text = lines.join("\n");
      const btn = sheet.querySelector(".bs-share");
      if (navigator.share) navigator.share({ title: "My body scan", text }).catch(() => {});
      else if (navigator.clipboard) navigator.clipboard.writeText(text).then(() => { btn.textContent = "Copied"; }).catch(() => {});
    };
  }

  function useResults() {
    const res = state.result;
    const edited = {};
    sheet.querySelectorAll(".bs-row input").forEach((i) => {
      const v = parseFloat(i.value);
      if (isFinite(v) && v > 0) edited[i.dataset.id] = Math.round(v * 10) / 10;
    });
    // Body measurements mode, then fill the fields.
    if (typeof setMeasureMode === "function") setMeasureMode("body");
    const hEl = document.getElementById("m_height");
    if (hEl && isFinite(state.heightCm)) {
      hEl.value = String(Math.round((state.heightCm / 2.54) * 10) / 10);
      if (typeof renderMeasurementFields === "function") renderMeasurementFields();
    }
    const wEl = document.getElementById("m_weight");
    if (wEl && isFinite(state.weightLb)) wEl.value = String(Math.round(state.weightLb));
    SITE_ROWS.forEach(([id]) => {
      const el = document.getElementById("m_" + id);
      if (el && edited[id] !== undefined) el.value = edited[id];
    });
    const extras = {};
    EXTRA_ROWS.forEach(([id]) => { if (edited["x_" + id] !== undefined) extras[id] = edited["x_" + id]; });
    const finished = {};
    FINISHED_FROM_BODY.forEach(([id]) => { if (edited["f_" + id] !== undefined) finished[id] = edited["f_" + id]; });
    window.__bodyScan = {
      at: new Date().toISOString(),
      heightCm: Math.round(state.heightCm * 10) / 10,
      weightLb: isFinite(state.weightLb) ? Math.round(state.weightLb) : null,
      source: state.uploaded ? "uploaded turn-around video" : "live turn-around scan",
      scanned: res.values,
      pm: res.pm,
      extras,
      extraPm: res.extraPm,
      finished,
      flags: res.flags,
    };
    if (typeof saveDraft === "function") saveDraft();
    closeSheet();
    // The measurements wizard (if open) moves on to the review page.
    try { window.dispatchEvent(new Event("bodyscan:applied")); } catch (e) {}
    const note = document.getElementById("bodyScanDone");
    if (note) note.hidden = false;
    const grid = document.getElementById("measureGrid");
    if (grid && typeof smoothScrollWindowTo === "function" && typeof getNavClearance === "function") {
      smoothScrollWindowTo(window.scrollY + grid.getBoundingClientRect().top - 20 - getNavClearance());
    }
  }

  // A page left open keeps running the old scan after an update (Daniel's
  // second scan on 2026-12-22 did). When a newer version is live, reload
  // once and open the scan again by itself, before the camera starts.
  const RELOADED_KEY = "scottSuitsScanAfterReload";
  const pageTag = (html) => (String(html).match(/main\.js\?v=([\w-]+)/) || [])[1];
  async function useNewestVersion() {
    try {
      const here = document.querySelector('script[src*="main.js?v="]');
      const res = await fetch("./index.html", { cache: "no-store" });
      const live = res.ok && pageTag(await res.text());
      if (!here || !live || live === pageTag(here.src)) return;
      // Only while the first card is still up.
      if (!sheet || !sheet.querySelector(".bs-ready")) return;
      sessionStorage.setItem(RELOADED_KEY, "1");
      window.location.reload();
    } catch (e) { /* offline: carry on with this version */ }
  }
  let reloaded = false;
  try { reloaded = !!sessionStorage.getItem(RELOADED_KEY); sessionStorage.removeItem(RELOADED_KEY); } catch (e) {}
  if (reloaded) setTimeout(() => { if (!sheet) showIntro(); }, 300);

  entryBtn.addEventListener("click", () => {
    if (!reloaded) useNewestVersion();
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      state = null;
      showIntro();
      return;
    }
    showIntro();
  });

  // For previews: the camera screen with a given pose, outline and turn.
  window.__bodyScanPreviewCam = (lm, mask, W, H, phase, pct, msg) => {
    state = { heightCm: 178, who: "friend", voice: false, phase, okSince: phase !== "front" ? 1 : 0 };
    camScreen();
    const c = sheet.querySelector(".bs-overlay");
    c.width = W; c.height = H;
    drawGuide(c.getContext("2d"), c, lm, mask);
    sheet.querySelector(".bs-bigpose").classList.toggle("bs-gone", phase === "spin");
    sheet.querySelector(".bs-bigpose").classList.toggle("bs-match", phase === "capture" || (phase === "front" && !!lm && pct !== 1));
    if (phase === "capture") state.phase = "frontCapture";
    state.parts = phase !== "spin" && lm ? { frame: true, arms: pct !== 1, legs: true, body: true } : null;
    drawGuide(c.getContext("2d"), c, lm, mask);
    if (phase === "spin") setChecks(null); else setChecks(!!lm, !!lm && pct !== 1, !!lm && pct !== 1 && pct !== 2);
    setCapture(phase === "capture" ? 0.6 : null);
    sheet.querySelector(".bs-step").textContent = phase === "spin" ? "Step 2 of 2: turn around" : "Step 1 of 2: arms up";
    sheet.querySelector(".bs-scanline").hidden = phase !== "spin";
    const ring = sheet.querySelector(".bs-ring");
    ring.hidden = phase !== "spin";
    ring.querySelector(".bs-ring-fg").setAttribute("stroke-dasharray", pct + " 100");
    ring.querySelector("span").textContent = pct + "%";
    const m = sheet.querySelector(".bs-cam-msg");
    m.textContent = msg;
    m.classList.toggle("bs-ok", phase !== "front");
  };
  // For previews and testing: show the results screen with given numbers.
  window.__bodyScanPreview = (result) => showResults(result);
  window.__bodyScanPreviewLevel = (beta) => {
    state = { heightCm: 178, who: "self", voice: false, preview: true };
    showLevel();
    window.dispatchEvent(Object.assign(new Event("deviceorientation"), { beta, gamma: 0 }));
  };
  window.__bodyScanPreviewGreat = (result) => {
    state = { heightCm: 178, who: "self", result, voice: false };
    showGreatJob();
  };
  window.__bodyScanPreviewFx = (ms) => {
    const c = sheet && sheet.querySelector(".bs-overlay");
    if (!c || !dots || !dots.lm) return;
    state.fxLm = dots.lm;
    state.fxAt = performance.now() - ms;
    drawGuide(c.getContext("2d"), c);
  };
  window.__bodyScanPreviewMeasuring = () => {
    state = { heightCm: 178, who: "self", voice: false };
    showMeasuring(null);
  };
  window.__bodyScanPreviewReview = (result) => {
    state = { heightCm: 178, who: "self", result };
    showReview(result);
  };
})();
