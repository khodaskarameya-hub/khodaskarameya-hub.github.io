/* Ameya Khodaskar portfolio v6: shared behaviour for home and case studies. */
(function () {
  "use strict";
  var reduce = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  var $ = function (s, r) { return (r || document).querySelector(s); };
  var $$ = function (s, r) { return Array.prototype.slice.call((r || document).querySelectorAll(s)); };

  /* Top bar border once scrolled */
  var bar = $(".topbar");
  function onScroll() { if (bar) bar.classList.toggle("is-scrolled", window.scrollY > 8); }
  window.addEventListener("scroll", onScroll, { passive: true }); onScroll();

  /* Hero entrance */
  var hero = $(".hero");
  if (hero) requestAnimationFrame(function () { setTimeout(function () { hero.classList.add("is-in"); }, 60); });

  /* Rotating words */
  var rot = $(".rot");
  if (rot && !reduce) {
    /* Extra words live in data-words so the H1 text appears once in the HTML */
    (rot.getAttribute("data-words") || "").split("|").forEach(function (w) {
      if (!w) return;
      var s = document.createElement("span"); s.textContent = w; s.setAttribute("aria-hidden", "true"); rot.appendChild(s);
    });
    var words = $$("span", rot), i = 0;
    var fit = function (el) { rot.style.width = el.getBoundingClientRect().width + "px"; };
    var fitNow = function () { fit(words[i]); };
    if (document.fonts && document.fonts.ready) document.fonts.ready.then(fitNow);
    fitNow();
    window.addEventListener("resize", fitNow);
    setInterval(function () {
      var cur = words[i]; i = (i + 1) % words.length; var nxt = words[i];
      fit(nxt);
      cur.classList.remove("on"); cur.classList.add("off");
      nxt.classList.remove("off"); nxt.classList.add("on");
      setTimeout(function () { cur.classList.remove("off"); }, 850);
    }, 2600);
  }

  /* Hero canvas: three scenes (Payments, Flipkart video shopping, Aisle AI), looping while visible */
  var cv = $("#canvas");
  if (cv) {
    var body = $(".cv-body", cv), stage = $("#cv-stage"), cursor = $("#cursor"), caps = $$(".cv-cap span", cv);
    var el = {
      opt: $("#opt-upi"), btn: $("#ui-btn"), dot: $("#fk-dot"), size: $("#fk-size"), add: $("#fk-add"),
      typed: $("#ai-typed"), chip: $("#ai-size"), card: $(".ai-card", cv), input: $(".ai-input", cv)
    };
    var LABELS = {
      1: ["Sketch", "Design", "Review", "Ship"],
      2: ["Watch", "Tag", "Product", "Cart"],
      3: ["Ask", "Clarify", "Check", "Pick"]
    };
    var DUR = { 1: 10400, 2: 9000, 3: 9400 };
    var timers = [], visible = true, running = false, scene = 1;
    function at(ms, fn) { timers.push(setTimeout(fn, ms)); }
    function setScene(n) {
      scene = n;
      cv.classList.remove("sc1", "sc2", "sc3"); cv.classList.add("sc" + n);
      cv.style.setProperty("--scene", DUR[n] + "ms");
      caps.forEach(function (c, k) { c.textContent = LABELS[n][k]; });
    }
    function set(s) {
      cv.classList.remove("s1", "s2", "s3", "s4"); if (s) cv.classList.add("s" + s);
      if (stage) stage.textContent = s ? LABELS[scene][s - 1] : "";
      caps.forEach(function (c) { c.classList.toggle("on", +c.getAttribute("data-s") === s); });
    }
    /* Move the cursor tip onto an element, measured live so it fits any canvas size */
    function point(target, fx, fy) {
      if (!target || !body) return;
      var b = body.getBoundingClientRect(), r = target.getBoundingClientRect();
      cursor.style.left = (r.left - b.left + r.width * (fx == null ? .6 : fx)) + "px";
      cursor.style.top = (r.top - b.top + r.height * (fy == null ? .55 : fy)) + "px";
    }
    function park() { cursor.style.left = ""; cursor.style.top = ""; }
    function click() { cursor.classList.remove("click"); void cursor.offsetWidth; cursor.classList.add("click"); }
    function reset() {
      timers.forEach(clearTimeout); timers = [];
      [el.opt, el.size, el.chip].forEach(function (e) { if (e) e.classList.remove("sel"); });
      if (el.typed) el.typed.textContent = "";
    }
    function payScene() {
      setScene(1); set(0); park();
      at(200, function () { set(1); });
      at(2000, function () { set(2); });
      at(2900, function () { point(el.opt); });
      at(4000, function () { click(); el.opt.classList.add("sel"); });
      at(4700, function () { point(el.btn, .62, .5); });
      at(5800, function () { set(3); });
      at(7600, function () { click(); });
      at(7900, function () { set(4); });
    }
    function fkScene() {
      setScene(2); set(1); park();
      at(1500, function () { point(el.dot, .5, .5); });
      at(2500, function () { click(); set(2); });
      at(3700, function () { set(3); });
      at(4400, function () { point(el.size, .5, .5); });
      at(5300, function () { click(); el.size.classList.add("sel"); });
      at(5900, function () { point(el.add, .55, .5); });
      at(6800, function () { click(); set(4); });
    }
    function aiScene() {
      setScene(3); set(1);
      point(el.input, .3, .5);
      var text = "Shoes for a wedding in the rain", k = 0;
      (function type() {
        if (k > text.length) return;
        el.typed.textContent = text.slice(0, k++);
        timers.push(setTimeout(type, 45));
      })();
      at(2300, function () { set(2); });
      at(3100, function () { point(el.chip, .5, .55); });
      at(4000, function () { click(); el.chip.classList.add("sel"); });
      at(4500, function () { set(3); });
      at(5900, function () { set(4); });
      at(6800, function () { point(el.card, .5, .85); });
    }
    var SCENES = [payScene, fkScene, aiScene];
    function run(n) {
      running = true; reset();
      SCENES[n - 1]();
      at(DUR[n], function () {
        running = false;
        if (visible) run(n % 3 + 1); else pending = n % 3 + 1;
      });
    }
    var pending = 1;
    if (reduce) { setScene(1); if (el.opt) el.opt.classList.add("sel"); set(2); }
    else if ("IntersectionObserver" in window) {
      new IntersectionObserver(function (es) {
        visible = es[0].isIntersecting;
        if (visible && !running) run(pending);
      }, { threshold: 0.25 }).observe(cv);
    } else run(1);
  }

  /* Reveal on scroll */
  var rv = $$(".rv");
  if ("IntersectionObserver" in window && !reduce) {
    var io = new IntersectionObserver(function (es) {
      es.forEach(function (e) { if (e.isIntersecting) { e.target.classList.add("in"); io.unobserve(e.target); } });
    }, { rootMargin: "0px 0px -8% 0px", threshold: 0.08 });
    rv.forEach(function (el) { io.observe(el); });
  } else rv.forEach(function (el) { el.classList.add("in"); });

  /* Home nav scroll-spy */
  var spyLinks = $$(".nav-links a[data-spy]");
  if (spyLinks.length && "IntersectionObserver" in window) {
    var map = {};
    spyLinks.forEach(function (a) { map[a.getAttribute("data-spy")] = a; });
    var so = new IntersectionObserver(function (es) {
      es.forEach(function (e) {
        if (e.isIntersecting) {
          spyLinks.forEach(function (a) { a.classList.remove("is-active"); a.removeAttribute("aria-current"); });
          var a = map[e.target.id]; if (a) { a.classList.add("is-active"); a.setAttribute("aria-current", "true"); }
        }
      });
    }, { rootMargin: "-45% 0px -50% 0px" });
    Object.keys(map).forEach(function (id) { var s = document.getElementById(id); if (s) so.observe(s); });
  }

  /* Copy email */
  $$("[data-copy]").forEach(function (b) {
    b.addEventListener("click", function () {
      var t = b.getAttribute("data-copy"), old = b.textContent;
      (navigator.clipboard ? navigator.clipboard.writeText(t) : Promise.reject()).then(function () {
        b.textContent = "Copied ✓"; setTimeout(function () { b.textContent = old; }, 1600);
      }, function () { window.location.href = "mailto:" + t; });
    });
  });

  /* ---------- Case study: phase rail ---------- */
  var rail = $(".phase-rail");
  if (rail && "IntersectionObserver" in window) {
    var links = $$("a[data-phase]", rail);
    var phases = links.map(function (a) { return document.getElementById(a.getAttribute("data-phase")); }).filter(Boolean);
    var po = new IntersectionObserver(function (es) {
      es.forEach(function (e) {
        if (!e.isIntersecting) return;
        links.forEach(function (a) {
          var on = a.getAttribute("data-phase") === e.target.id;
          a.classList.toggle("is-active", on);
          if (on) a.setAttribute("aria-current", "true"); else a.removeAttribute("aria-current");
        });
      });
    }, { rootMargin: "-35% 0px -60% 0px" });
    phases.forEach(function (p) { po.observe(p); });
    var prog = $(".rail-progress i", rail);
    if (prog) {
      var body = $(".cs-body") || document.body;
      var upd = function () {
        var r = body.getBoundingClientRect(), h = r.height - window.innerHeight;
        var p = h > 0 ? Math.min(1, Math.max(0, -r.top / h)) : 0;
        prog.style.transform = "scaleX(" + p + ")";
      };
      window.addEventListener("scroll", upd, { passive: true }); upd();
    }
  }

  /* ---------- Before / after slider ---------- */
  $$(".ba").forEach(function (ba) {
    var range = $("input[type=range]", ba);
    if (!range) return;
    var setPos = function () { ba.style.setProperty("--pos", range.value + "%"); };
    range.addEventListener("input", setPos); setPos();
  });

  /* ---------- Lightbox ---------- */
  var zoomables = $$("[data-zoom]");
  if (zoomables.length) {
    var lb = document.createElement("dialog");
    lb.className = "lb";
    lb.innerHTML = '<button class="lb-x" type="button" aria-label="Close">×</button><img alt=""><p class="lb-cap"></p>';
    document.body.appendChild(lb);
    var lbImg = $("img", lb), lbCap = $(".lb-cap", lb);
    zoomables.forEach(function (el) {
      el.setAttribute("tabindex", "0"); el.setAttribute("role", "button");
      if (!el.getAttribute("aria-label")) el.setAttribute("aria-label", "Enlarge image");
      var open = function () {
        var img = el.tagName === "IMG" ? el : $("img", el);
        lbImg.src = el.getAttribute("data-zoom") || img.currentSrc || img.src;
        lbImg.alt = img ? img.alt : "";
        var fc = el.closest("figure"); var cap = fc ? $("figcaption", fc) : null;
        lbCap.textContent = cap ? cap.textContent : "";
        if (lb.showModal) lb.showModal(); else lb.setAttribute("open", "");
      };
      el.addEventListener("click", open);
      el.addEventListener("keydown", function (e) { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); open(); } });
    });
    $(".lb-x", lb).addEventListener("click", function () { lb.close(); });
    lb.addEventListener("click", function (e) { if (e.target === lb) lb.close(); });
  }
})();
