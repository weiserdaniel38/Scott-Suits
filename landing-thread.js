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
  var wide = window.matchMedia("(min-width:901px) and (min-height:600px)");

  var FIRST_DELAY = 700, REPEAT_EVERY = 9000, MAX_REPEATS = 5;
  var TRAVEL = 2300, TOUR = 7000, SEW = 1700, FINISH = 900;
  var TAIL = 130, TOUR_TAIL = 300, TAIL_STEPS = 12;
  var STITCH = 9, GAP = 5, NEEDLE = 30;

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
  // the thread behind the needle: short pieces, each fainter than the one ahead
  var trail = [];
  for (var i = 0; i < TAIL_STEPS; i++) trail.push(make("path", { "class": "lt-trail", opacity: (i + 1) / TAIL_STEPS }, svg));
  var line = make("path", { "class": "lt-line" }, svg);
  var needle = make("g", { "class": "lt-needle" }, svg);
  // tip at the right (x = NEEDLE), thread tied through the eye near x = 0
  make("path", { d: "M0 0C1 -1.5 5 -1.7 9 -1.3L" + NEEDLE + " 0L9 1.3C5 1.7 1 1.5 0 0ZM2.4 0C3.4 .6 5.4 .6 6.6 0C5.4 -.6 3.4 -.6 2.4 0Z", "fill-rule": "evenodd" }, needle);
  host.appendChild(svg);

  // The gold star plays it again (Daniel, 2026-12-26: "have a subtle way to get
  // the thread graphic back"). It turns slowly now and then as a hint.
  var replay = document.createElement("button");
  replay.type = "button";
  replay.className = "lt-replay";
  replay.title = "Play again";
  replay.setAttribute("aria-label", "Play the needle and thread again");
  replay.addEventListener("click", function () { repeats = 0; play(true); });
  star.appendChild(replay);

  var full = true, startedAt = 0, frame = 0, timer = 0, repeats = 0, layout = "", geo = null;

  function onLanding() {
    return !document.hidden && !document.body.classList.contains("designing") &&
      !document.body.classList.contains("order-done-view") && btn.offsetParent !== null;
  }
  function ease(t) { return t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2; }
  // for the long flight: an even speed with a soft start and landing
  function glide(t) {
    var r = 0.18, v = 1 / (1 - r);
    return t < r ? v * t * t / (2 * r) : t > 1 - r ? 1 - v * (1 - t) * (1 - t) / (2 * r) : v * (t - r / 2);
  }
  function clamp(t) { return Math.max(0, Math.min(1, t)); }

  // Computers (Daniel, 2026-12-28: "do some longer maneuvers"): out to the
  // right with a loop, up over the folded cloth and round one and a half times,
  // back under the headline, a loop on the left, then down past the tray and in
  // along the table. The things in the photo keep to its left and right edges
  // and scale with the window height, so stops near them do too; the others
  // follow the text.
  function tour(g, h) {
    var W = root.clientWidth, H = window.innerHeight, drop = g.y - g.sy;
    var stops = [[g.sx, g.sy], [g.sx + 0.07 * H, g.sy + drop * 0.42]];
    function right(f) { return W - f * H - h.left; }
    function left(f) { return f * H - h.left; }
    function down(f) { return f * H - h.top; }
    function loop(x, y, r, turns, way) {       // starts at the bottom; way 1 heads right, -1 left
      for (var i = 0; i <= turns * 8; i++) {
        var a = i * Math.PI / 4;
        stops.push([x + way * Math.sin(a) * r * H, y + Math.cos(a) * r * H]);
      }
    }
    loop((g.sx + right(0.33)) / 2, g.sy + drop * 0.42, 0.042, 1, 1);
    loop(right(0.18), down(0.29), 0.04, 1.5, 1);
    stops.push([right(0.42), g.sy + drop * 0.12], [g.sx, g.sy + drop * 0.6]);
    loop((g.sx + left(0.24)) / 2, g.sy + drop * 0.42, 0.045, 1, -1);
    stops.push([left(0.29), g.y - 0.13 * H], [left(0.42), g.y + 0.015 * H], [g.x0, g.y]);

    // a smooth curve through the stops, its bends scaled to the gaps between them
    function gap(p, q) { return Math.hypot(q[0] - p[0], q[1] - p[1]); }
    var n = stops.length, lean = stops.map(function (s, i) {
      if (i === 0) return [0, 1];
      if (i === n - 1) return [1, 0];
      var p = stops[i - 1], q = stops[i + 1], one = gap(p, s) || 1, two = gap(s, q) || 1;
      var x = (s[0] - p[0]) / one * two + (q[0] - s[0]) / two * one, y = (s[1] - p[1]) / one * two + (q[1] - s[1]) / two * one, len = Math.hypot(x, y) || 1;
      return [x / len, y / len];
    });
    var d = "M" + stops[0].join(" ");
    for (var i = 0; i < n - 1; i++) {
      var a = stops[i], b = stops[i + 1], pull = gap(a, b) * 0.36;
      d += "C" + [a[0] + lean[i][0] * pull, a[1] + lean[i][1] * pull, b[0] - lean[i + 1][0] * pull, b[1] - lean[i + 1][1] * pull, b[0], b[1]].join(" ");
    }
    return round(d, H);
  }

  // Irons out every join: points a few pixels apart along the curve, each moved
  // to the average of its neighbours, twice. Also notes how tightly each spot
  // turns, so the needle can slow a little through the loops.
  var STEP = 5;
  function round(d, H) {
    var path = trail[0];
    path.setAttribute("d", d);
    var total = path.getTotalLength(), n = Math.ceil(total / STEP), pts = [], reach = Math.max(2, Math.round(H * 0.026 / STEP));
    for (var i = 0; i <= n; i++) { var p = path.getPointAtLength(total * i / n); pts.push([p.x, p.y]); }
    for (var pass = 0; pass < 2; pass++) {
      pts = pts.map(function (own, i) {
        var x = 0, y = 0;
        for (var k = -reach; k <= reach; k++) {
          var j = i + k, end = j < 0 ? 0 : n, q = j < 0 || j > n ? pts[2 * end - j] : pts[j];
          x += j < 0 || j > n ? 2 * pts[end][0] - q[0] : q[0];   // mirrored past the ends, so they stay put
          y += j < 0 || j > n ? 2 * pts[end][1] - q[1] : q[1];
        }
        return [x / (2 * reach + 1), y / (2 * reach + 1)];
      });
    }
    var far = [0], time = [0];
    for (i = 1; i <= n; i++) {
      var a = pts[i - 1], b = pts[i], c = pts[Math.min(n, i + 1)], len = Math.hypot(b[0] - a[0], b[1] - a[1]);
      var turn = i < n ? Math.abs(Math.atan2((b[0] - a[0]) * (c[1] - b[1]) - (b[1] - a[1]) * (c[0] - b[0]), (b[0] - a[0]) * (c[0] - b[0]) + (b[1] - a[1]) * (c[1] - b[1]))) : 0;
      far.push(far[i - 1] + len);
      time.push(time[i - 1] + len * (1 + Math.min(1.1, turn / (len || 1) * H * 0.045)));
    }
    return { pts: pts, far: far, time: time };
  }
  // where a rising list reaches a value, as a whole step plus a fraction
  function find(list, value) {
    var lo = 0, hi = list.length - 1;
    if (value >= list[hi]) return hi;
    while (hi - lo > 1) { var mid = (lo + hi) >> 1; if (list[mid] <= value) lo = mid; else hi = mid; }
    return lo + (value - list[lo]) / ((list[hi] - list[lo]) || 1);
  }
  function read(list, spot) {
    var i = Math.floor(spot), next = list[Math.min(list.length - 1, i + 1)], f = spot - i;
    return Array.isArray(next) ? [list[i][0] + (next[0] - list[i][0]) * f, list[i][1] + (next[1] - list[i][1]) * f] : list[i] + (next - list[i]) * f;
  }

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
    var key = [g.x0, g.x1, g.y, g.sx, g.sy, root.clientWidth, window.innerHeight].map(Math.round).join();
    if (key === layout) return;
    layout = key;
    geo = g;
    var drop = g.y - g.sy, left = g.x0 - Math.min(46, g.x0 - 8), d = "M" + g.sx + " " + g.sy;
    g.tour = wide.matches;
    if (g.tour) {
      g.route = tour(g, h);
      d = "M" + g.route.pts.map(function (p) { return p[0].toFixed(1) + " " + p[1].toFixed(1); }).join("L");
    } else if (drop > 260) {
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
    trail.forEach(function (piece) { piece.setAttribute("d", d); });
    line.setAttribute("d", "M" + g.x0 + " " + g.y + "H" + g.x1);
    g.length = trail[0].getTotalLength();
  }

  function placeNeedle(x, y, angle, opacity) {
    needle.setAttribute("transform", "translate(" + x + " " + y + ") rotate(" + angle + ")");
    needle.style.opacity = opacity;
  }

  // Only the last stretch of thread shows, vanishing as the needle moves on
  // (Daniel, 2026-12-26). `head` may run past the end of the path: the rest of
  // the thread then slips away into the first stitches.
  function drawTrail(head) {
    var tail = geo.tour ? TOUR_TAIL : Math.min(TAIL, geo.length * 0.6), step = tail / TAIL_STEPS;
    trail.forEach(function (piece, n) {
      var from = Math.max(0, head - tail + n * step), to = Math.min(geo.length, head - tail + (n + 1) * step);
      piece.style.display = to > from ? "" : "none";
      if (to > from) piece.setAttribute("stroke-dasharray", "0 " + from + " " + (to - from) + " 9999");
    });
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
    var t = now - startedAt, travel = full ? (geo.tour ? TOUR : TRAVEL) : 0, width = geo.x1 - geo.x0;

    if (t < travel) {
      var at, eye, tip;
      if (geo.tour) {
        var way = geo.route, end = way.far[way.far.length - 1];
        at = read(way.far, find(way.time, glide(clamp(t / travel)) * way.time[way.time.length - 1]));
        eye = read(way.pts, find(way.far, at));
        // the point of the needle keeps to the route too, so it bends with the loops
        tip = at + NEEDLE < end ? read(way.pts, find(way.far, at + NEEDLE)) : [geo.x0 + at + NEEDLE - end, geo.y];
        // the button keeps its line until the needle is close
        underline(1 - 0.78 * clamp((t - travel + 700) / 700));
      } else {
        at = ease(clamp(t / travel)) * geo.length;
        var a = trail[0].getPointAtLength(Math.max(0, at - 1)), b = trail[0].getPointAtLength(Math.min(geo.length, at + 1));
        eye = [b.x, b.y];
        tip = [b.x * 2 - a.x, b.y * 2 - a.y];
      }
      drawTrail(at);
      drawStitches(0, 0);
      placeNeedle(eye[0], eye[1], Math.atan2(tip[1] - eye[1], tip[0] - eye[0]) * 180 / Math.PI, clamp(t / 300));
    } else if (t < travel + SEW) {
      var p = clamp((t - travel) / SEW), reach = ease(p) * width;
      var phase = reach / (STITCH + GAP) * Math.PI * 2, swell = Math.min(1, p * 8, (1 - p) * 8);
      drawTrail(full ? geo.length + reach * 1.5 : Infinity);
      drawStitches(reach, 0);
      placeNeedle(geo.x0 + reach, geo.y + Math.sin(phase) * 2 * swell, Math.cos(phase) * 11 * swell, full ? 1 : clamp(p * 6));
    } else if (t < travel + SEW + FINISH) {
      var q = clamp((t - travel - SEW) / FINISH);
      drawTrail(Infinity);
      drawStitches(width, ease(clamp(q * 1.6)));
      placeNeedle(geo.x1 + ease(q) * 26, geo.y - ease(q) * 5, -ease(q) * 14, 1 - clamp(q * 1.8));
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
    star.classList.remove("lt-playing");
    btn.style.removeProperty("text-decoration-color");
  }

  function underline(strength) {
    // in the colour of the button's words (light, dark mode)
    btn.style.setProperty("text-decoration-color", getComputedStyle(btn).color.replace(/^rgb\((.*)\)$/, "rgba($1," + strength + ")"), "important");
  }

  function play(whole) {
    rest();
    if (!onLanding() || calm.matches) return;
    full = whole;
    layout = "";
    svg.style.display = "block";
    star.classList.add("lt-playing");
    // a faint line stays, so it always reads as a button
    underline(whole && wide.matches ? 1 : 0.22);
    startedAt = performance.now();
    draw(startedAt);
    if (whole) letItSnow();
  }

  // Snow (Daniel, 2026-12-27: "subtle snowflakes for a winter vibe ... when the
  // animation of the needle plays"). A light fall from the top of the screen
  // each time the whole animation plays. Every flake removes itself once it
  // has fallen. Since 2026-12-28 it follows the season's photo: snow in winter,
  // blossom petals in spring, a few leaves in autumn. Summer has
  // flecks of light instead ("subtle sparkles", then "more realistic like
  // flecks of yellow bright light", then "more
  // white with a small yellow tinge"): dust floating through the sunbeams,
  // glowing as it catches the sun and dimming again.
  var FLAKE = "M12 1V23M2.5 6.5L21.5 17.5M2.5 17.5L21.5 6.5M9 3L12 6L15 3M9 21L12 18L15 21M3 10.5L7 9.2L6 5.2M21 13.5L17 14.8L18 18.8M3 13.5L7 14.8L6 18.8M21 10.5L17 9.2L18 5.2";
  var PETAL = "M12 2C18 7 18.5 15 12.6 22L12 20.6L11.4 22C5.5 15 6 7 12 2Z";
  var LEAF = "M12 23V5M12 1.5C17.5 6 19 13.5 12 19.5C5 13.5 6.5 6 12 1.5Z";
  var FALLS = {
    winter: { shape: FLAKE, names: [""], size: 7, grow: 9, amount: 1, fade: 0 },
    spring: { shape: PETAL, names: ["petal"], size: 8, grow: 7, amount: 0.6, fade: 0.2 },
    autumn: { shape: LEAF, names: ["leaf", "leaf red"], size: 11, grow: 9, amount: 0.4, fade: 0.2 }
  };
  var snow = document.createElement("div");
  snow.className = "landing-snow";
  snow.setAttribute("aria-hidden", "true");
  document.body.appendChild(snow);

  function clearSnow() { snow.textContent = ""; }
  function letItSnow() {
    clearSnow();
    if (!snow.animate) return;
    var season = root.getAttribute("data-season");
    if (season === "summer") { sunDust(); return; }
    var fall = FALLS[season];
    if (!fall) return;
    var w = window.innerWidth, h = window.innerHeight, count = Math.round(Math.min(44, 16 + w / 45) * fall.amount);
    for (var n = 0; n < count; n++) {
      // near flakes are bigger, clearer and faster than far ones
      var near = Math.random(), size = fall.size + near * fall.grow, x = (n + Math.random()) / count * w;
      var sway = 14 + Math.random() * 26, side = Math.random() < 0.5 ? -1 : 1, turn = side * (60 + Math.random() * 120);
      var flake = document.createElementNS(NS, "svg");
      flake.setAttribute("viewBox", "0 0 24 24");
      flake.style.cssText = "left:" + x + "px;width:" + size + "px;height:" + size + "px;opacity:0";
      make("path", { d: fall.shape, "class": fall.names[n % fall.names.length] }, flake);
      snow.appendChild(flake);
      var frames = [];
      for (var k = 0; k <= 8; k++) {
        var f = k / 8;
        frames.push({
          transform: "translate(" + Math.sin(f * Math.PI * 3) * sway * side + "px," + (f * (h + 40) - 20) + "px) rotate(" + f * turn + "deg)",
          opacity: (0.35 + fall.fade + near * 0.4) * (f > 0.8 ? (1 - f) / 0.2 : 1)
        });
      }
      flake.animate(frames, { duration: (h / 852) * 2000 + 7000 - near * 2500, delay: Math.random() * 4500, fill: "backwards" })
        .onfinish = flake.remove.bind(flake);
    }
  }

  function sunDust() {
    var w = window.innerWidth, h = window.innerHeight, count = Math.round(Math.min(90, 38 + w / 28));
    for (var n = 0; n < count; n++) {
      // mostly tiny bright flecks, a few big soft ones close to the eye
      var close = Math.random() < 0.14, size = close ? 20 + Math.random() * 16 : 9 + Math.pow(Math.random(), 2) * 13;
      var bright = close ? 0.4 + Math.random() * 0.2 : 0.75 + Math.random() * 0.25;
      var fleck = document.createElement("i");
      fleck.className = close ? "fleck close" : "fleck";
      fleck.style.cssText = "left:" + (n + Math.random()) / count * w + "px;top:" + (0.04 + Math.random() * 0.86) * h + "px;width:" + size + "px;height:" + size * (close ? 1 : 0.55 + Math.random() * 0.45) + "px;opacity:0";
      snow.appendChild(fleck);
      // a slow wandering drift, down the way the sunbeams fall
      var life = 4500 + Math.random() * 3500, dx = 16 + Math.random() * 40, dy = -12 + Math.random() * 44;
      var bend = (Math.random() - 0.5) * 26, turns = 1 + Math.random() * 2, tilt = Math.random() * 180, phase = Math.random() * 6.28, frames = [];
      for (var k = 0; k <= 16; k++) {
        var f = k / 16, glow = 0.65 + 0.35 * Math.sin(phase + f * turns * 6.28);
        frames.push({
          opacity: bright * glow * Math.pow(Math.max(0, Math.sin(f * Math.PI)), 0.6),
          transform: "translate(" + (dx * f + bend * Math.sin(f * 4)) + "px," + (dy * f + bend * 0.6 * Math.sin(f * 5 + phase) - bend * 0.6 * Math.sin(phase)) + "px) scale(" + (0.75 + glow * 0.35) + ") rotate(" + (tilt + f * 70) + "deg)"
        });
      }
      fleck.animate(frames, { duration: life, delay: Math.random() * 4500, fill: "backwards" })
        .onfinish = fleck.remove.bind(fleck);
    }
  }

  // Coming back to the landing page or to this tab: sew the line again.
  var wasOn = onLanding();
  function check() {
    var on = onLanding();
    if (on === wasOn) return;
    wasOn = on;
    rest();
    clearSnow();
    if (on) { repeats = 0; timer = setTimeout(play, FIRST_DELAY, false); }
  }
  new MutationObserver(check).observe(document.body, { attributes: true, attributeFilter: ["class"] });
  document.addEventListener("visibilitychange", check);

  rest();
  var fonts = document.fonts ? document.fonts.ready : Promise.resolve();
  fonts.then(function () { if (!timer && !frame) timer = setTimeout(play, FIRST_DELAY, true); });
})();
