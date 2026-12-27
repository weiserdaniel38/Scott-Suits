// Scott's Suits top bar (Daniel, 2026-12-26: "Use this as new header style",
// a phone screenshot with the menu on the left, the logo in the middle and
// account and bag on the right). Loaded right after <nav> on every page and
// styled in header.css. S.W. Atelier keeps its own bar.
(function () {
  if (document.documentElement.getAttribute("data-brand") !== "scott") return;
  var nav = document.querySelector("nav");
  var inner = nav && nav.querySelector(".nav-inner");
  var right = inner && inner.querySelector(".nav-right");
  if (!right) return;
  var hiwBtn = document.getElementById("howItWorksNavBtn");
  var isDesigner = !!document.getElementById("cartIconBtn");
  var page = (location.pathname.split("/").pop() || "index.html").replace(/\.html$/, "");

  var ICONS = {
    account: '<svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><circle cx="12" cy="7.5" r="4"/><path d="M3.5 21c0-4.7 3.8-7.5 8.5-7.5s8.5 2.8 8.5 7.5z"/></svg>',
    bag: '<svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M4.5 8.5h15L21 21H3z"/><path d="M8.3 11V7a3.7 3.7 0 0 1 7.4 0v4"/></svg>'
  };

  // Left side: menu button, then Start Over while a suit is being designed.
  var left = document.createElement("div");
  left.className = "nav-left";
  left.innerHTML = '<button type="button" class="nav-menu-btn" id="navMenuBtn" aria-expanded="false" aria-controls="navMenu" aria-label="Menu"><span class="nav-menu-lines" aria-hidden="true"></span><span class="nav-menu-word" aria-hidden="true">Menu</span></button>';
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

  // The menu itself, just under the bar.
  var links = [["./fabrics.html", "Fabrics", "fabrics"], ["./faq.html", "FAQ", "faq"], ["./contact.html", "Contact", "contact"]];
  var menu = document.createElement("div");
  menu.className = "nav-menu";
  menu.id = "navMenu";
  menu.hidden = true;
  menu.innerHTML = (isDesigner ? "" : '<a href="./">Home</a>') +
    (hiwBtn ? '<button type="button" id="navMenuHiw">How It Works</button>' : "") +
    links.map(function (l) {
      return '<a href="' + l[0] + '"' + (l[2] === page ? ' aria-current="page"' : "") + ">" + l[1] + "</a>";
    }).join("");
  nav.appendChild(menu);

  var btn = document.getElementById("navMenuBtn");
  function setOpen(open) {
    menu.hidden = !open;
    btn.setAttribute("aria-expanded", String(open));
    btn.setAttribute("aria-label", open ? "Close menu" : "Menu");
  }
  btn.addEventListener("click", function () { setOpen(menu.hidden); });
  menu.addEventListener("click", function () { setOpen(false); });
  document.addEventListener("click", function (e) {
    if (!menu.hidden && !menu.contains(e.target) && !btn.contains(e.target)) setOpen(false);
  });
  document.addEventListener("keydown", function (e) {
    if (e.key === "Escape" && !menu.hidden) { setOpen(false); btn.focus(); }
  });
  if (hiwBtn) document.getElementById("navMenuHiw").addEventListener("click", function () { hiwBtn.click(); });

  // Arriving from another page's account or bag icon: open it here.
  var want = { "#account": "accountIconBtn", "#cart": "cartIconBtn" }[location.hash];
  if (isDesigner && want) {
    history.replaceState(history.state, "", location.pathname + location.search);
    window.addEventListener("load", function () {
      setTimeout(function () { document.getElementById(want).click(); }, 0);
    });
  }
})();
