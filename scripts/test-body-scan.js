// Checks the phone body scan math (body-scan.js) on a drawn test figure
// whose real widths and depths are known. Run: node scripts/test-body-scan.js
const G = require("../body-scan.js");

const W = 600, H = 1100, HEIGHT_CM = 180;
const top = 50, floor = 1050; // 1000 px tall -> 0.18 cm per px
const cmPx = 1000 / HEIGHT_CM;

// Landmarks in pixels for a figure centred at x=300.
function landmarks(side, goal) {
  const cx = 300;
  const p = (x, y, v) => ({ x: x / W, y: y / H, visibility: v == null ? 0.99 : v });
  const L = [];
  for (let i = 0; i < 33; i++) L.push(p(cx, 500));
  const shY = top + 0.18 * 1000, hipY = top + 0.48 * 1000; // T = 300 px
  const sw = side ? 4 : 75; // half distance between shoulder joints
  const hw = side ? 3 : 45;
  L[0] = p(cx + (side ? 20 : 0), top + 60);
  L[7] = p(cx - (side ? 2 : 35), top + 55); L[8] = p(cx + (side ? 2 : 35), top + 55);
  L[11] = p(cx - sw, shY); L[12] = p(cx + sw, shY);
  L[23] = p(cx - hw, hipY); L[24] = p(cx + hw, hipY);
  const legOut = side ? 0 : 70;
  L[25] = p(cx - legOut * 0.8, top + 0.72 * 1000); L[26] = p(cx + legOut * 0.8, top + 0.72 * 1000);
  L[27] = p(cx - legOut, top + 0.95 * 1000); L[28] = p(cx + legOut, top + 0.95 * 1000);
  L[29] = p(cx - legOut, top + 0.97 * 1000); L[30] = p(cx + legOut, top + 0.97 * 1000);
  L[31] = p(cx - legOut - 10, top + 0.99 * 1000); L[32] = p(cx + legOut + 10, top + 0.99 * 1000);
  // Arms: out 45 degrees in front, straight down at the side.
  const armLen = 140;
  if (goal && !side) { // goalpost: upper arms level, forearms straight up
    L[13] = p(cx - sw - armLen, shY); L[14] = p(cx + sw + armLen, shY);
    L[15] = p(cx - sw - armLen, shY - armLen); L[16] = p(cx + sw + armLen, shY - armLen);
    return L;
  }
  const ex = side ? 0 : armLen * Math.SQRT1_2, ey = side ? armLen : armLen * Math.SQRT1_2;
  L[13] = p(cx - sw - ex, shY + ey); L[14] = p(cx + sw + ex, shY + ey);
  L[15] = p(cx - sw - 2 * ex, shY + 2 * ey); L[16] = p(cx + sw + 2 * ex, shY + 2 * ey);
  return L;
}

// Draws the person: torso half-width by height, head, arms, legs.
function draw(side, goal) {
  const data = new Float32Array(W * H);
  const fill = (x0, x1, y) => { for (let x = Math.max(0, Math.round(x0)); x <= Math.min(W - 1, Math.round(x1)); x++) data[y * W + x] = 1; };
  const cx = 300;
  const shY = top + 180, hipY = top + 480, crotchY = top + 540;
  for (let y = top; y <= floor; y++) {
    if (y < top + 110) { // head
      const r = 65, cy = top + 65, dy = Math.min(y - cy, 40); // jaw: head stays wide down to the neck
      if (Math.abs(dy) <= r) { const hw = Math.sqrt(r * r - dy * dy) * (side ? 1.15 : 1); fill(cx - hw, cx + hw, y); }
    } else if (y < shY - 30) { // neck: 13 cm wide, 12 cm deep
      const hw = (side ? 12 : 13) * cmPx / 2; fill(cx - hw, cx + hw, y);
    } else if (y < crotchY) { // torso
      let wcm;
      if (side) wcm = y < shY ? 20 : y < hipY - 40 ? 25 : 27; // depth
      else wcm = y < shY ? 44 : y < shY + 140 ? 34 : y < hipY - 40 ? 31 : 36; // width
      const hw = wcm * cmPx / 2; fill(cx - hw, cx + hw, y);
    } else if (!side) { // two legs, 16 cm wide each, centred under the hips +/- 12 cm
      const t = (y - crotchY) / (floor - crotchY);
      const off = (11 + 14 * t) * cmPx;
      const hw = (16 - 8 * t) * cmPx / 2;
      fill(cx - off - hw, cx - off + hw, y); fill(cx + off - hw, cx + off + hw, y);
    } else { // legs overlap: one leg deep
      const t = (y - crotchY) / (floor - crotchY);
      const hw = (18 - 8 * t) * cmPx / 2; fill(cx - hw, cx + hw, y);
    }
  }
  // Arms, 10 cm thick
  if (!side) {
    const L = landmarks(false, goal);
    const segs = goal ? [[11, 13], [13, 15], [12, 14], [14, 16]] : [[11, 15], [12, 16]];
    segs.forEach(([s, w]) => {
      const a = { x: L[s].x * W, y: L[s].y * H }, b = { x: L[w].x * W, y: L[w].y * H };
      const r = 5 * cmPx;
      for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
        const t = Math.max(0, Math.min(1, ((x - a.x) * (b.x - a.x) + (y - a.y) * (b.y - a.y)) / ((b.x - a.x) ** 2 + (b.y - a.y) ** 2)));
        const d = Math.hypot(x - (a.x + t * (b.x - a.x)), y - (a.y + t * (b.y - a.y)));
        if (d <= r) data[y * W + x] = 1;
      }
    });
  }
  return { data, width: W, height: H };
}

const front = G.measureFrontFrame(landmarks(false), draw(false));
const base = G.combine([front, front]);
const side = G.measureSideFrame(landmarks(true), draw(true), base.sideFracs);
const res = G.finish(base, [side], HEIGHT_CM);

let fails = 0;
const near = (name, got, want, tol) => {
  const ok = Math.abs(got - want) <= tol;
  if (!ok) fails++;
  console.log((ok ? "ok   " : "FAIL ") + name + ": " + (Math.round(got * 10) / 10) + " (want " + want + " +/- " + tol + ")");
};
const ell = (w, d, k) => G.ellipsePerimeter(w, d) * k;
const K = G.BODY_SHAPE_K;
near("height px", front.Hpx, 1000, 3);
near("chest", res.values.body_chest, ell(34, 25, K.chest), 1.5);
near("trouser waist", res.values.body_waist, ell(31, 25, K.waist), 1.5);
near("seat", res.values.body_seat, ell(36, 27, K.seat), 1.5);
near("neck", res.values.body_neck, ell(13, 12, K.neck), 1.5);
near("thigh", res.values.body_thigh, ell(16, 18, K.thigh), 2.5);
near("bicep", res.values.body_bicep, Math.PI * 10 * 0.97, 2);
near("arm", res.values.body_sleeve, (280 / cmPx) + 9.5, 1);
near("shoulder", res.values.body_shoulder, 44 * 0.97, 1);
console.log(JSON.stringify(res, null, 1));

// Turn-around scan: a chest-like rounded rectangle (34 x 25 cm, corners
// 8 cm) turning once at an uneven speed, with noisy shoulder readings.
{
  const a = 34 - 16, b = 25 - 16, r = 8;
  const truePerim = 2 * a + 2 * b + 2 * Math.PI * r;
  let seed = 7;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647 - 0.5);
  const frames = [], trueT = [];
  for (let i = 0; i <= 90; i++) {
    const u = i / 90;
    const t = 360 * (u + 0.08 * Math.sin(u * Math.PI * 2)); // speeds up and slows down
    const ph = (t * Math.PI) / 180;
    const wCm = Math.abs(a * Math.cos(ph)) + Math.abs(b * Math.sin(ph)) + 2 * r;
    frames.push({ Hpx: 1000, depth: { chest: wCm * cmPx * (1 + rnd() * 0.02) } });
    trueT.push(t);
  }
  const check = (name, ok) => { if (!ok) fails++; console.log((ok ? "ok   " : "FAIL ") + name); };
  // Follows the same turn; dir -1 = the other way round. fix(i, yaw) can
  // spoil a reading (NaN = person not seen).
  const turn = (dir, upTo, fix) => {
    const tr = G.turnTracker(-3);
    const angles = [];
    let doneAt = null;
    trueT.forEach((t, i) => {
      if (t > upTo) return;
      let yaw = dir * t - 3 + rnd() * 12;
      if (fix) yaw = fix(i, yaw);
      tr.add(yaw, i * 100);
      angles.push(tr.angle);
      if (tr.done && doneAt === null) doneAt = t;
    });
    return { tr, angles, doneAt };
  };
  const full = turn(1, 360), th = full.angles;
  near("turn finishes near the front", full.doneAt, 340, 20);
  near("turn the other way finishes", turn(-1, 360).doneAt, 340, 20);
  near("turn with left/right swapped for 0.5 s", turn(1, 360, (i, y) => (i >= 40 && i < 45 ? y + 180 : y)).doneAt, 340, 20);
  near("turn with 0.6 s not seen", turn(1, 360, (i, y) => (i >= 60 && i < 66 ? NaN : y)).doneAt, 340, 20);
  const half = turn(1, 200);
  check("half a turn is not finished", !half.tr.done && half.tr.theta < 240);
  check("standing still is not finished", !turn(1, 0).tr.done);
  const swapped = turn(1, 200, (i, y) => (i >= 45 ? y + 180 : y));
  check("half a turn with a lasting swap is not finished", !swapped.tr.done);
  const g = G.spinGirth(frames, th, "chest", HEIGHT_CM);
  near("spin chest (rounded rectangle)", g.value, Math.round(truePerim * 10) / 10, 1.5);
  // Same shape read as an ellipse from front + side only, for comparison.
  console.log("     (front+side ellipse would say " + (Math.round(G.ellipsePerimeter(34, 25) * 10) / 10) + ", true " + (Math.round(truePerim * 10) / 10) + ", margin " + (Math.round(g.pm * 10) / 10) + ")");
}
// Goalpost pose (what the live scan asks for): same body, arms up.
{
  const fg = G.measureFrontFrame(landmarks(false, true), draw(false, true));
  const bg = G.combine([fg, fg]);
  const sg = G.measureSideFrame(landmarks(true), draw(true), bg.sideFracs);
  const rg = G.finish(bg, [sg], HEIGHT_CM);
  near("goalpost height px", fg.Hpx, 1000, 3);
  near("goalpost chest", rg.values.body_chest, ell(34, 25, K.chest), 1.5);
  near("goalpost waist", rg.values.body_waist, ell(31, 25, K.waist), 1.5);
  near("goalpost seat", rg.values.body_seat, ell(36, 27, K.seat), 1.5);
  near("goalpost neck", rg.values.body_neck, ell(13, 12, K.neck), 1.5);
  near("goalpost bicep", rg.values.body_bicep, Math.PI * 10 * 0.97, 2);
  near("goalpost arm", rg.values.body_sleeve, (280 / cmPx) + 9.5, 1);
  if (rg.flags.length) { fails++; console.log("FAIL goalpost flags " + rg.flags); }
}
// Stepping out: a person in view, a left-behind ghost, nobody.
{
  const lm = landmarks(false, true), mk = draw(false, true);
  const is = (name, got, want) => { if (got !== want) fails++; console.log((got === want ? "ok   " : "FAIL ") + name); };
  is("person in view", G.personThere(lm, mk), true);
  is("nobody", G.personThere(null, null), false);
  is("ghost with no outline", G.personThere(lm, { data: new Float32Array(W * H), width: W, height: H }), false);
  is("ghost, unsure joints", G.personThere(lm.map((p) => Object.assign({}, p, { visibility: 0.4 })), mk), false);
  is("walked past the edge", G.personThere(lm.map((p) => Object.assign({}, p, { x: p.x + 0.6 })), mk), false);
}
// Loose shorts: cloth joins the legs down to the hem, 60% of the way down.
{
  const mk = draw(false, true);
  for (let y = top + 540; y < top + 720; y++) for (let x = 300 - 28 * cmPx / 2 - 40; x <= 300 + 28 * cmPx / 2 + 40; x++) mk.data[y * W + Math.round(x)] = 1;
  const fs = G.measureFrontFrame(landmarks(false, true), mk);
  const bs = G.combine([fs, fs]);
  const ss = G.measureSideFrame(landmarks(true), draw(true), bs.sideFracs);
  const rs = G.finish(bs, [ss], HEIGHT_CM);
  near("loose shorts U-rise", rs.values.body_u_rise, 72, 8);
  near("loose shorts thigh", rs.values.body_thigh, rs.values.body_seat * 0.6, 0.5);
  // With a weight, the same man read a little differently each time comes
  // out steadier than the scan alone, whoever he is.
  [[165, 60], [178, 88], [190, 125]].forEach(([h, kg]) => {
    ["chest", "bicep", "neck", "sleeve"].forEach((k) => {
      const v = G.MEN[k](h, kg);
      const typ = { chest: [80, 140], bicep: [28, 46], neck: [34, 48], sleeve: [54, 70] }[k];
      if (!(v > typ[0] && v < typ[1])) { fails++; console.log("FAIL usual " + k + " for " + h + "/" + kg + ": " + v); }
    });
    const seat = G.MEN.seat(h, kg), th = G.MEN.thigh(h, kg, seat) / seat;
    if (!(th > 0.55 && th < 0.68)) { fails++; console.log("FAIL thigh share for " + h + "/" + kg + ": " + th); }
  });
  if (rs.flags.indexOf("legs") === -1) { fails++; console.log("FAIL loose shorts not flagged"); }
  // The neck comes from the front view, whatever the turn frames say.
  const sp = []; for (let i = 0; i < 24; i++) sp.push(Object.assign({}, ss, { depth: Object.assign({}, ss.depth, { neck: 200 }) }));
  const rn = G.finish(bs, [ss], HEIGHT_CM, { spin: { frames: sp, thetas: sp.map((_, i) => i * 15) } });
  near("chest without a weight is the scan, arms-down", rn.values.body_chest / G.spinGirth(sp, sp.map((_, i) => i * 15), "chest", HEIGHT_CM).value, 1.06, 0.01);
  // Side-on the arms cut into the chest, or get counted in: both are undone,
  // and a turn that saw the whole chest is left alone.
  {
    const deg = sp.map((_, i) => i * 15);
    const turn = (bad) => deg.map((t) => {
      const c = Math.cos((t * Math.PI) / 180), n = Math.sin((t * Math.PI) / 180);
      const real = 10 * Math.hypot(35 * c, 26 * n);
      return { Hpx: 1000, depth: { waist: 10 * Math.hypot(32 * c, 25 * n), chest: bad && Math.abs(n) > 0.9 ? bad : real } };
    });
    const whole = G.spinGirth(turn(false), deg, "chest", 170).value;
    const fix = (fr) => G.spinGirth(G.chestFrames({ frames: fr, thetas: deg }, [], 170), deg, "chest", 170).value;
    near("a whole chest is left alone", fix(turn(false)), whole, 0.3);
    const cut = turn(190), was = whole - G.spinGirth(cut, deg, "chest", 170).value, now = whole - fix(cut);
    console.log("     (chest cut off side-on: " + was.toFixed(1) + " cm short untreated, " + now.toFixed(1) + " treated)");
    if (!(was > 5 && now >= 0 && now < was * 0.7)) { fails++; console.log("FAIL a chest cut off side-on"); }
    near("an arm counted in is held to the front width", fix(turn(430)), fix(turn(350)), 0.1);
  }
  near("neck ignores the arms behind it", rn.values.body_neck, 13 * Math.PI * 1.1, 1.5);
}
// Loose shorts are seen from the step at their hem. Real outlines (mm):
// baggy boxers (hem step), then tight boxers (narrows smoothly).
{
  const loose = [420, 421, 425, 428, 428].map((w) => [w, w]).concat([[204, 199], [145, 148], [136, 133], [128, 133]]);
  const tight = [402, 398, 400, 398, 389].map((w) => [w, w]).concat([[194, 195], [183, 185], [172, 178], [164, 169]]);
  near("hem step, baggy", G.hemStep(loose), 1.59, 0.03);
  near("hem step, tight", G.hemStep(tight), 1.11, 0.03);
  // The whole calculation, same man, with and without baggy shorts.
  const run = (mk) => {
    const f = G.measureFrontFrame(landmarks(false, true), mk), b = G.combine([f, f]);
    const side = G.measureSideFrame(landmarks(true), draw(true), b.sideFracs);
    const sp = []; for (let i = 0; i < 24; i++) sp.push(Object.assign({ angle: i * 15 }, side));
    return G.finish(b, [side], HEIGHT_CM, { spin: { frames: sp, thetas: sp.map((_, i) => i * 15) }, weightKg: 85 });
  };
  const bare = run(draw(false, true));
  const mk = draw(false, true);
  for (let y = top + 540; y < top + 720; y++) for (let x = 300 - 28 * cmPx / 2 - 40; x <= 300 + 28 * cmPx / 2 + 40; x++) mk.data[y * W + Math.round(x)] = 1;
  const cloth = run(mk);
  if (bare.raw.loose || bare.flags.indexOf("loose") !== -1) { fails++; console.log("FAIL bare legs read as loose, hem " + bare.raw.hem); }
  if (!cloth.raw.loose || cloth.flags.indexOf("loose") === -1) { fails++; console.log("FAIL baggy shorts not seen, hem " + cloth.raw.hem); }
  near("loose: hips from height and weight", cloth.values.body_seat, G.MEN.seat(HEIGHT_CM, 85), 0.3);
  near("loose: waist leans on height and weight", cloth.values.body_waist, G.MEN.waist(HEIGHT_CM, 85) * 0.55 + cloth.raw.waist * 0.45, 0.3);
  if (bare.raw.seen.chestAt.length !== 5 || !bare.raw.seen.chestAt.every((x) => isFinite(x[1]))) { fails++; console.log("FAIL chest levels " + JSON.stringify(bare.raw.seen.chestAt)); }
  near("tight: waist is mostly the scan", bare.values.body_waist, G.MEN.waist(HEIGHT_CM, 85) * 0.15 + bare.raw.waist * 0.85, 0.3);
}
// Arms during the turn: the shapes the scanner really reports.
{
  const pose = (l, r) => {
    const lm = [];
    for (let i = 0; i < 33; i++) lm.push({ x: 0.5, y: 0.5, visibility: 0.95 });
    [11, 12].forEach((i) => (lm[i].y = 0.3)); [23, 24].forEach((i) => (lm[i].y = 0.5)); // torso = 0.2
    [[13, 15, l], [14, 16, r]].forEach(([e, w, a]) => { lm[e].y = 0.3 + a[0] * 0.2; lm[w].y = 0.3 + a[1] * 0.2; lm[e].visibility = lm[w].visibility = a[2]; });
    return lm;
  };
  const is = (name, got, want) => { const ok = got === want; if (!ok) fails++; console.log((ok ? "ok   " : "FAIL ") + name); };
  is("arms up, front", G.armsDropped(pose([0.05, -0.35, 1], [0.05, -0.35, 1])), false);
  is("arms up, side-on (forearm reads bent)", G.armsDropped(pose([-0.45, -0.42, 0.7], [-0.26, -0.47, 0.3])), false);
  is("hidden arm is not judged", G.armsDropped(pose([0, -0.35, 1], [0.5, 0.9, 0.2])), false);
  is("arms down", G.armsDropped(pose([0.5, 0.95, 1], [0.5, 0.95, 1])), true);
  is("one arm down, side-on", G.armsDropped(pose([0.5, 0.95, 0.9], [0.5, 0.9, 0.2])), true);
}
if (!(res.values.body_u_rise > 40 && res.values.body_u_rise < 100)) { fails++; console.log("FAIL u-rise " + res.values.body_u_rise); }
if (res.flags.length) { fails++; console.log("FAIL flags " + res.flags); }
process.exit(fails ? 1 : 0);
