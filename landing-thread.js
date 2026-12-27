/* Landing page: a needle and burgundy thread leave the gold star under the
   headline, travel down to "Start Designing" and sew the line under it
   (Daniel, 2026-12-26: "an animation making you excited to touch start
   designing"). Scott's Suits only. It plays once in full, then the needle
   re-sews just the line a few times and stops.
   Between plays the button keeps its ordinary CSS underline, so nothing here
   is needed for the button to look right or work. Skipped entirely for
   visitors who ask their device for less motion. */
(function () {
  var root = document.documentElement;
  var btn = document.getElementById("heroStartDesigningBtn");
  var host = document.querySelector(".hero-text");
  var star = document.querySelector(".hero-text .hero-rule");
  if (!btn || !host || !star || root.getAttribute("data-brand") !== "scott" || root.classList.contains("hero-video-on")) return;
  var calm = window.matchMedia("(prefers-reduced-motion: reduce)");
  if (calm.matches) return;

  var FIRST_DELAY = 700, REPEAT_EVERY = 9000, MAX_REPEATS = 5;
  var TRAVEL = 2300, SEW = 1700, FINISH = 900;
  var STITCH = 9, GAP = 5, NEEDLE = 30;

  var arrow = btn.querySelector("span[aria-hidden]");
  var words = document.createRange();
  words.selectNodeContents(btn.firstChild);

  var NS = "http://www.w3.org/2000/svg";
  function make(tag, attrs, parent) {
    var el = document.createElementNS(NS, tag);
    for (var k in attrs) el.setAttribute(k, attrs[k]);
    parent.appendChild(el);
    return el;
  }
  var svg = document.createElementNS(NS, "svg");
  svg.setAttribute("class", "landing-thread");
  svg.setAttribute("aria-hidden", "true");
  var trail = make("path", { "class": "lt-trail" }, svg);
  var line = make("path", { "class": "lt-line" }, svg);
  var needle = make("g", { "class": "lt-needle" }, svg);
  // tip at the right (x = NEEDLE), thread tied through the eye near x = 0
  make("path", { d: "M0 0C1 -1.5 5 -1.7 9 -1.3L" + NEEDLE + " 0L9 1.3C5 1.7 1 1.5 0 0ZM2.4 0C3.4 .6 5.4 .6 6.6 0C5.4 -.6 3.4 -.6 2.4 0Z", "fill-rule": "evenodd" }, needle);
  host.appendChild(svg);

  var full = true, startedAt = 0, frame = 0, timer = 0, repeats = 0, layout = "", geo = null;

  function onLanding() {
    return !document.hidden && !document.body.classList.contains("designing") &&
      !document.body.classList.contains("order-done-view") && btn.offsetParent !== null;
  }
  function ease(t) { return t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2; }
  function clamp(t) { return Math.max(0, Math.min(1, t)); }

  // Measured every frame: the greeting or a late font can move the button.
  function measure() {
    var h = host.getBoundingClientRect(), w = words.getBoundingClientRect(), s = star.getBoundingClientRect();
    var size = parseFloat(getComputedStyle(btn).fontSize);
    var g = {
      x0: w.left - h.left, x1: w.right - h.left - parseFloat(getComputedStyle(btn).letterSpacing || 0),
      // where the browser draws the underline: baseline + 6px offset
      y: w.top - h.top + (w.height - size * 1.445) / 2 + size * 1.07 + 7.5,
      sx: s.left - h.left + s.width / 2, sy: s.top - h.top + 8
    };
    var key = [g.x0, g.x1, g.y, g.sx, g.sy].map(Math.round).join();
    if (key === layout) return;
    layout = key;
    geo = g;
    var drop = g.y - g.sy, left = g.x0 - Math.min(46, g.x0 - 8), d = "M" + g.sx + " " + g.sy;
    if (drop > 260) {
      // tall screens: one easy loop on the way down
      var cx = g.sx - 72, cy = g.sy + drop * 0.42, r = 25;
      d += "C" + g.sx + " " + (g.sy + drop * 0.2) + " " + (cx + r) + " " + (cy - r * 3) + " " + (cx + r) + " " + cy +
        "C" + (cx + r) + " " + (cy + r * 1.35) + " " + (cx - r) + " " + (cy + r * 1.35) + " " + (cx - r) + " " + cy +
        "C" + (cx - r) + " " + (cy - r * 1.35) + " " + (cx + r * 0.9) + " " + (cy - r * 1.1) + " " + (cx + r * 1.1) + " " + (cy + r * 0.9) +
        "C" + (cx + r * 1.5) + " " + (cy + drop * 0.24) + " " + (left - 26) + " " + g.y + " " + g.x0 + " " + g.y;
    } else {
      var mid = g.sy + drop * 0.55, turn = g.x0 - 30;
      d += "C" + g.sx + " " + (g.sy + drop * 0.42) + " " + (turn + 34) + " " + (mid - drop * 0.12) + " " + turn + " " + mid +
        "C" + (turn - 30) + " " + (mid + drop * 0.12) + " " + (turn - 24) + " " + g.y + " " + g.x0 + " " + g.y;
    }
    trail.setAttribute("d", d);
    line.setAttribute("d", "M" + g.x0 + " " + g.y + "H" + g.x1);
    g.length = trail.getTotalLength();
  }

  function placeNeedle(x, y, angle, opacity) {
    needle.setAttribute("transform", "translate(" + x + " " + y + ") rotate(" + angle + ")");
    needle.style.opacity = opacity;
  }

  // Stitches laid from the left up to `reach`; the gaps close as `tight` goes 0 to 1.
  function drawStitches(reach, tight) {
    var gap = GAP * (1 - tight), dash = STITCH + GAP - gap, parts = [], at = 0;
    while (at < reach) {
      parts.push(Math.min(dash, reach - at), at + dash + gap < reach ? gap : 9999);
      at += dash + gap;
    }
    line.style.opacity = reach > 0 ? 1 : 0;
    line.setAttribute("stroke-dasharray", parts.length ? parts.join(" ") : "0 9999");
  }

  function draw(now) {
    frame = 0;
    if (!onLanding()) { rest(); return; }
    measure();
    var t = now - startedAt, travel = full ? TRAVEL : 0, width = geo.x1 - geo.x0;

    if (t < travel) {
      var at = ease(clamp(t / travel)) * geo.length;
      var a = trail.getPointAtLength(Math.max(0, at - 1)), b = trail.getPointAtLength(Math.min(geo.length, at + 1));
      trail.setAttribute("stroke-dasharray", at + " 9999");
      trail.style.opacity = 1;
      drawStitches(0, 0);
      placeNeedle(b.x, b.y, Math.atan2(b.y - a.y, b.x - a.x) * 180 / Math.PI, clamp(t / 300));
    } else if (t < travel + SEW) {
      var p = clamp((t - travel) / SEW), reach = ease(p) * width;
      var phase = reach / (STITCH + GAP) * Math.PI * 2, swell = Math.min(1, p * 8, (1 - p) * 8);
      trail.setAttribute("stroke-dasharray", "none");
      trail.style.opacity = full ? 1 - p : 0;
      drawStitches(reach, 0);
      placeNeedle(geo.x0 + reach, geo.y + Math.sin(phase) * 2 * swell, Math.cos(phase) * 11 * swell, full ? 1 : clamp(p * 6));
    } else if (t < travel + SEW + FINISH) {
      var q = clamp((t - travel - SEW) / FINISH);
      trail.style.opacity = 0;
      drawStitches(width, ease(clamp(q * 1.6)));
      placeNeedle(geo.x1 + ease(q) * 26, geo.y - ease(q) * 5, -ease(q) * 14, 1 - clamp(q * 1.8));
      if (arrow) arrow.style.transform = "translateX(" + Math.sin(q * Math.PI) * 7 + "px)";
    } else {
      rest();
      if (repeats < MAX_REPEATS) { repeats++; timer = setTimeout(play, REPEAT_EVERY, false); }
      return;
    }
    frame = requestAnimationFrame(draw);
  }

  // Hand the button back to its normal look.
  function rest() {
    cancelAnimationFrame(frame);
    clearTimeout(timer);
    frame = timer = 0;
    svg.style.display = "none";
    btn.style.removeProperty("text-decoration-color");
    if (arrow) arrow.style.transform = "";
  }

  function play(whole) {
    rest();
    if (!onLanding() || calm.matches) return;
    full = whole;
    layout = "";
    svg.style.display = "block";
    // a faint line stays, so it always reads as a button
    btn.style.setProperty("text-decoration-color", "rgba(116,68,77,0.22)", "important");
    startedAt = performance.now();
    draw(startedAt);
  }

  // Coming back to the landing page or to this tab: sew the line again.
  var wasOn = onLanding();
  function check() {
    var on = onLanding();
    if (on === wasOn) return;
    wasOn = on;
    rest();
    if (on) { repeats = 0; timer = setTimeout(play, FIRST_DELAY, false); }
  }
  new MutationObserver(check).observe(document.body, { attributes: true, attributeFilter: ["class"] });
  document.addEventListener("visibilitychange", check);

  rest();
  var fonts = document.fonts ? document.fonts.ready : Promise.resolve();
  fonts.then(function () { if (!timer && !frame) timer = setTimeout(play, FIRST_DELAY, true); });
})();
