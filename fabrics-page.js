// Fabrics page: every fabric the designer offers, from the same catalog.js.
// Grouped by price like the designer's Fabric step, no prices for a brand
// that hides them, low stock left out by the same daily file (see
// loadFabricStock in main.js; keep FABRIC_MIN_STOCK_M / FABRIC_ALWAYS_SHOW in
// step with it). "Design with this fabric" opens ./?fabric=<the fabric's name>,
// which main.js reads. Never put a factory code in a link or on the page.
(function () {
  var MIN_STOCK_M = 4;
  var ALWAYS_SHOW = ["26SU188.DZZ0109"]; // Smoky Eggplant
  var $ = function (id) { return document.getElementById(id); };
  var hidePrices = typeof SITE_BRAND !== "undefined" && SITE_BRAND.hidePrices;
  var tierOf = function (name) { return name in FABRIC_PRICE_TIER ? FABRIC_PRICE_TIER[name] : FABRIC_PRICE_TIERS.length - 1; };
  // The palette's many shades, as a few plain colors to filter by.
  var COLORS = [
    ["Black", "#111111", ["Jet Black"]],
    ["Navy & Blue", "#1F2B4D", ["Navy", "Teal"]],
    ["Grey", "#656870", ["Deep Charcoal", "Slate Grey", "Mid Grey", "Smoke", "Light Grey", "Dove Grey", "Stone"]],
    ["Brown & Tan", "#6B4A30", ["Chocolate Brown", "Taupe", "Cognac", "Camel", "Tan", "Khaki", "Mustard", "Warm Sand", "Oat", "Champagne"]],
    ["Green", "#273E2A", ["Forest Green"]],
    ["Burgundy & Purple", "#5C1D2A", ["Burgundy", "Wine", "Oxblood", "Terracotta", "Coral", "Rose Gold", "Dusty Rose", "Peach", "Blush", "Pink", "Mauve", "Lavender", "Lilac", "Plum", "Aubergine"]],
    ["Ivory", "#F5EFE1", ["Pure White", "Off White", "Pearl", "Ivory White", "Cream Ivory", "Lemon"]],
  ];
  var all = [];
  FABRIC_COLOR_FIRST.forEach(function (g) {
    var c = COLORS.findIndex(function (x) { return x[2].indexOf(g.name) !== -1; });
    g.all.forEach(function (o) {
      var n = parseInt(String(o.hex || "#808080").slice(1), 16);
      all.push({ o: o, color: c, tier: tierOf(o.name), dark: 0.299 * (n >> 16) + 0.587 * ((n >> 8) & 255) + 0.114 * (n & 255) });
    });
  });
  // Cheapest first, then by color, dark to light. Tiers with one price share a heading.
  var price = function (x) { return hidePrices ? 0 : FABRIC_PRICE_TIERS[x.tier].suitUsd; };
  all.sort(function (a, b) { return price(a) - price(b) || a.color - b.color || a.dark - b.dark; });

  var low = {};
  var pick = { pattern: "", color: -1 };
  var shown = [];
  var current = -1;

  function chips(row, items, key) {
    row.textContent = "";
    items.forEach(function (it) {
      var b = document.createElement("button");
      b.type = "button";
      b.setAttribute("aria-pressed", String(pick[key] === it[0]));
      if (it[2]) { var dot = document.createElement("i"); dot.style.background = it[2]; b.appendChild(dot); }
      var t = document.createElement("span");
      t.textContent = it[1];
      b.appendChild(t);
      b.addEventListener("click", function () {
        pick[key] = it[0];
        Array.prototype.forEach.call(row.children, function (x) { x.setAttribute("aria-pressed", String(x === b)); });
        draw();
      });
      row.appendChild(b);
    });
  }
  function inStock(x) { return !low[x.o.name]; }

  function draw() {
    shown = all.filter(function (x) {
      return inStock(x) && (!pick.pattern || x.o.pattern === pick.pattern) && (pick.color < 0 || x.color === pick.color);
    });
    $("fabCount").textContent = shown.length ? shown.length + (shown.length === 1 ? " fabric" : " fabrics") : "No fabrics match. Try another color or pattern.";
    var box = $("fabGrid"), grid = null, last = null;
    box.textContent = "";
    shown.forEach(function (x, i) {
      if (price(x) !== last) {
        last = price(x);
        if (!hidePrices) {
          var h = document.createElement("h2");
          h.className = "fab-price";
          h.textContent = "Suit $" + last;
          var why = document.createElement("small");
          why.textContent = FABRIC_PRICE_NOTES[FABRIC_PRICE_TIERS.findIndex(function (t) { return t.suitUsd === last; })] || "";
          h.appendChild(why);
          box.appendChild(h);
        }
        grid = document.createElement("div");
        grid.className = "fab-grid";
        box.appendChild(grid);
      }
      var c = document.createElement("button");
      c.type = "button";
      c.className = "fab-card";
      var im = document.createElement("img");
      im.loading = "lazy";
      im.decoding = "async";
      im.alt = "";
      im.width = im.height = 200;
      im.src = chip(x.o);
      im.onerror = function () { im.onerror = null; im.src = x.o.img; };
      var n = document.createElement("span");
      n.textContent = x.o.displayName;
      c.append(im, n);
      c.addEventListener("click", function () { show(i); });
      grid.appendChild(c);
    });
  }
  function chip(o) { return o.img.replace("jacket-fabric-", "fabric-chip-").replace(/\.jpg$/, ".webp?v=2"); }

  function show(i) {
    current = i;
    var x = shown[i], o = x.o, t = FABRIC_PRICE_TIERS[x.tier], im = $("fabViewImg");
    im.src = chip(o);
    im.alt = o.displayName + " cloth";
    // Then the sharp photo, once it has loaded (and is still the one open).
    var z = FABRIC_ZOOM_MAP[o.name];
    if (z && !/sprite/.test(z.sprite)) {
      var big = new Image();
      big.onload = function () { if (current === i && shown[i] === x) im.src = big.src; };
      big.src = z.sprite;
    }
    $("fabViewName").textContent = o.displayName;
    $("fabViewDesc").textContent = o.description || "";
    $("fabViewPrice").textContent = hidePrices ? "" : "Suit $" + t.suitUsd + " \u00b7 Jacket $" + t.jacketUsd + " \u00b7 Pants $" + t.pantsUsd;
    $("fabDesign").href = "./?fabric=" + encodeURIComponent(o.displayName.toLowerCase().replace(/[^a-z0-9]+/g, "-"));
    $("fabPrev").style.visibility = i ? "" : "hidden";
    $("fabNext").style.visibility = i < shown.length - 1 ? "" : "hidden";
    if (!$("fabView").open) $("fabView").showModal();
    $("fabView").scrollTop = 0;
  }
  $("fabClose").addEventListener("click", function () { $("fabView").close(); });
  $("fabPrev").addEventListener("click", function () { if (current > 0) show(current - 1); });
  $("fabNext").addEventListener("click", function () { if (current < shown.length - 1) show(current + 1); });
  $("fabView").addEventListener("keydown", function (e) {
    if (e.key === "ArrowLeft" && current > 0) show(current - 1);
    if (e.key === "ArrowRight" && current < shown.length - 1) show(current + 1);
  });

  chips($("fabPattern"), [["", "All"]].concat(FABRIC_TYPE_ORDER.filter(function (p) { return all.some(function (x) { return x.o.pattern === p; }); }).map(function (p) { return [p, p]; })), "pattern");
  chips($("fabColor"), [[-1, "All colors"]].concat(COLORS.map(function (c, i) { return [i, c[0], c[1]]; }).filter(function (c) { return all.some(function (x) { return x.color === c[0]; }); })), "color");
  $("fabFilters").hidden = false;
  draw();

  // Out of stock today: gone from the page too. If the file can't be read,
  // every fabric stays, as in the designer.
  if (typeof SUPABASE_URL !== "undefined" && SUPABASE_URL) {
    fetch(SUPABASE_URL + "/storage/v1/object/public/suit-images/fabric-stock.json?d=" + new Date().toISOString().slice(0, 13))
      .then(function (r) { return r.ok ? r.json() : {}; })
      .then(function (d) {
        var stock = d.stock || {};
        Object.keys(stock).forEach(function (k) {
          if (typeof stock[k] === "number" && stock[k] < MIN_STOCK_M && ALWAYS_SHOW.indexOf(k) === -1) low[k] = true;
        });
        if (Object.keys(low).length && !$("fabView").open) draw();
      })
      .catch(function () { /* offline: show every fabric */ });
  }
})();
