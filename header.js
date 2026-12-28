// Scott's Suits top bar (Daniel, 2026-12-26: "Use this as new header style",
// a phone screenshot with the logo in the middle and account and bag on the
// right; he then asked for its menu button to be removed). Loaded right
// after <nav> on every page and
// styled in header.css. S.W. Atelier keeps its own bar.
(function () {
  if (document.documentElement.getAttribute("data-brand") !== "scott") return;
  // The season, for winter.css. index.html sets it earlier, in its head.
  var root = document.documentElement;
  if (!root.getAttribute("data-season")) {
    root.setAttribute("data-season", ["winter", "spring", "summer", "autumn"][Math.floor((new Date().getMonth() + 1) % 12 / 3)]);
  }
  var nav = document.querySelector("nav");
  var inner = nav && nav.querySelector(".nav-inner");
  var right = inner && inner.querySelector(".nav-right");
  if (!right) return;
  var isDesigner = !!document.getElementById("cartIconBtn");

  var ICONS = {
    account: '<svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><circle cx="12" cy="7.5" r="4"/><path d="M3.5 21c0-4.7 3.8-7.5 8.5-7.5s8.5 2.8 8.5 7.5z"/></svg>',
    bag: '<svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M4.5 8.5h15L21 21H3z"/><path d="M8.3 11V7a3.7 3.7 0 0 1 7.4 0v4"/></svg>'
  };

  // Left side: Start Over while a suit is being designed, otherwise empty.
  var left = document.createElement("div");
  left.className = "nav-left";
  var startOver = document.getElementById("startOverBtn");
  if (startOver) left.appendChild(startOver);
  inner.insertBefore(left, inner.firstChild);

  // Right side: account and bag. The other pages have no account or cart of
  // their own, so their icons open them on the main page (see the end).
  if (isDesigner) {
    [["accountIconBtn", ICONS.account], ["cartIconBtn", ICONS.bag]].forEach(function (pair) {
      var svg = document.querySelector("#" + pair[0] + " svg");
      if (svg) svg.outerHTML = pair[1];
    });
  } else {
    right.insertAdjacentHTML("beforeend",
      '<a class="nav-cart-btn" href="./#account" aria-label="My account">' + ICONS.account + "</a>" +
      '<a class="nav-cart-btn" href="./#cart" aria-label="View your cart">' + ICONS.bag + "</a>");
  }

  // "How It Works" in the footer opens the guide right here on the main page.
  if (isDesigner) {
    document.addEventListener("click", function (e) {
      var link = e.target.closest && e.target.closest('footer a[href="./#how-it-works"]');
      if (!link) return;
      e.preventDefault();
      document.getElementById("howItWorksNavBtn").click();
    });
  }

  // Arriving from another page's account, bag or How It Works link: open it here.
  var want = { "#account": "accountIconBtn", "#cart": "cartIconBtn", "#how-it-works": "howItWorksNavBtn" }[location.hash];
  if (isDesigner && want) {
    history.replaceState(history.state, "", location.pathname + location.search);
    window.addEventListener("load", function () {
      setTimeout(function () { document.getElementById(want).click(); }, 0);
    });
  }
})();
