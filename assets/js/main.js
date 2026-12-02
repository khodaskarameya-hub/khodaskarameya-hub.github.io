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

  /* Hero canvas: Sketch -> Design -> Review -> Ship, looping while visible */
  var cv = $("#canvas");
  if (cv) {
    var stage = $("#cv-stage"), cursor = $("#cursor"), opt = $("#opt-upi"), caps = $$(".cv-cap span", cv);
    var names = ["", "Sketch", "Design", "Review", "Ship"];
    var timers = [], visible = true, running = false;
    function set(s) {
      cv.classList.remove("s1", "s2", "s3", "s4"); if (s) cv.classList.add("s" + s);
      if (stage) stage.textContent = names[s] || "";
      caps.forEach(function (c) { c.classList.toggle("on", +c.getAttribute("data-s") === s); });
    }
    function click() { cursor.classList.remove("click"); void cursor.offsetWidth; cursor.classList.add("click"); }
    function at(ms, fn) { timers.push(setTimeout(fn, ms)); }
    function run() {
      running = true; timers.forEach(clearTimeout); timers = [];
      cv.classList.remove("c-opt", "c-btn"); opt.classList.remove("sel"); set(0);
      at(200, function () { set(1); });
      at(2000, function () { set(2); });
      at(2900, function () { cv.classList.add("c-opt"); });
      at(4000, function () { click(); opt.classList.add("sel"); });
      at(4700, function () { cv.classList.remove("c-opt"); cv.classList.add("c-btn"); });
      at(5800, function () { set(3); });
      at(7600, function () { click(); });
      at(7900, function () { set(4); });
      at(10400, function () { running = false; if (visible) run(); });
    }
    if (reduce) { opt.classList.add("sel"); set(2); }
    else if ("IntersectionObserver" in window) {
      new IntersectionObserver(function (es) {
        visible = es[0].isIntersecting;
        if (visible && !running) run();
      }, { threshold: 0.25 }).observe(cv);
    } else run();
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
