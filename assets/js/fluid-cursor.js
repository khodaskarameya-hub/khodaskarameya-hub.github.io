/*!
 * fluid-cursor.js
 * A WebGL stable-fluids cursor effect: soft pastel ink pours from the pointer,
 * curls through the page and fades. Vanilla JS, no dependencies, self-running.
 *
 * Include once, at the end of <body>:
 *   <script src="fluid-cursor.js" defer></script>
 *
 * Control it from the console or your own code:
 *   window.FluidCursor.destroy()        // remove listeners, loop and canvas
 *   window.FluidCursor.start({ ... })   // restart, optionally overriding CONFIG keys
 */
(function () {
  "use strict";

  /* ------------------------------------------------------------------ CONFIG */
  var CONFIG = {
    // Simulation
    SIM_RESOLUTION: 128,          // velocity field, short side in cells
    DYE_RESOLUTION: 1440,         // dye field, short side in texels (capped to the screen)
    DENSITY_DISSIPATION: 4.5,     // how fast the colour fades
    VELOCITY_DISSIPATION: 2,      // how fast the motion settles
    PRESSURE: 0.1,                // pressure kept between frames
    PRESSURE_ITERATIONS: 20,      // Jacobi iterations per frame
    CURL: 3,                      // vorticity confinement (how much it swirls)
    SPLAT_RADIUS: 0.16,           // size of each dab
    SPLAT_FORCE: 6000,            // velocity per unit of pointer movement
    SHADING: true,                // glossy 3D highlight from the dye gradient

    // Clicks
    CLICK_MULTIPLIER: 10,         // a click burst is this many times a normal dab
    CLICK_SPREAD_X: 10,           // random velocity of a burst (small: "a little random direction")
    CLICK_SPREAD_Y: 30,

    // Colour
    PALETTE: ["#FFCBE1", "#D6E5BD", "#F9E1A8", "#BCD8EC", "#DCCCEC", "#FFDAB4"],
    COLOR_INTENSITY: 0.42,        // 42%: soft ink, not neon
    COLOR_UPDATE_SPEED: 10,       // colour changes per second

    // Staying out of the way
    QUIET_SELECTOR: 'nav, a, button, input, textarea, select, label, summary, [role="button"], [role="tab"], dialog',
    TEXT_SELECTOR: 'p, h1, h2, h3, h4, h5, h6, li, blockquote, pre, dt, dd, figcaption, time, [class*="headline"]',
    TEXT_INK: 0.15,               // ink strength over text
    INK_EASE: 0.2,                // ink += (target - ink) * INK_EASE on every splat

    // Page integration
    Z_INDEX: 150,                 // just under a fixed navbar at 200
    CSS_FILTER: "contrast(1.12) brightness(1.06)",
    MIX_BLEND_MODE: "multiply",   // light page: multiply keeps the pastel ink visible
    MAX_DPR: 2,                   // cap devicePixelRatio to keep 3x phones fast
    MAX_DT: 1 / 60,               // frame delta cap, so a background tab doesn't explode
    IDLE_AFTER_MS: 4000,          // stop simulating after this long without input
    RESPECT_REDUCED_MOTION: true  // stay off for prefers-reduced-motion users
  };

  /* --------------------------------------------------------------- SHADERS */
  var PRECISION =
    "#ifdef GL_FRAGMENT_PRECISION_HIGH\n" +
    "precision highp float;\nprecision highp sampler2D;\n" +
    "#else\nprecision mediump float;\nprecision mediump sampler2D;\n#endif\n";

  var BASE_VERTEX =
    "precision highp float;\n" +
    "attribute vec2 aPosition;\n" +
    "varying vec2 vUv; varying vec2 vL; varying vec2 vR; varying vec2 vT; varying vec2 vB;\n" +
    "uniform vec2 texelSize;\n" +
    "void main () {\n" +
    "  vUv = aPosition * 0.5 + 0.5;\n" +
    "  vL = vUv - vec2(texelSize.x, 0.0);\n" +
    "  vR = vUv + vec2(texelSize.x, 0.0);\n" +
    "  vT = vUv + vec2(0.0, texelSize.y);\n" +
    "  vB = vUv - vec2(0.0, texelSize.y);\n" +
    "  gl_Position = vec4(aPosition, 0.0, 1.0);\n" +
    "}\n";

  var COPY_SHADER = PRECISION +
    "varying vec2 vUv;\nuniform sampler2D uTexture;\n" +
    "void main () { gl_FragColor = texture2D(uTexture, vUv); }\n";

  var CLEAR_SHADER = PRECISION +
    "varying vec2 vUv;\nuniform sampler2D uTexture;\nuniform float value;\n" +
    "void main () { gl_FragColor = value * texture2D(uTexture, vUv); }\n";

  var SPLAT_SHADER = PRECISION +
    "varying vec2 vUv;\n" +
    "uniform sampler2D uTarget;\nuniform float aspectRatio;\nuniform vec3 color;\nuniform vec2 point;\nuniform float radius;\n" +
    "void main () {\n" +
    "  vec2 p = vUv - point.xy;\n" +
    "  p.x *= aspectRatio;\n" +
    "  vec3 splat = exp(-dot(p, p) / radius) * color;\n" +
    "  vec3 base = texture2D(uTarget, vUv).xyz;\n" +
    "  gl_FragColor = vec4(base + splat, 1.0);\n" +
    "}\n";

  var ADVECTION_SHADER = PRECISION +
    "varying vec2 vUv;\n" +
    "uniform sampler2D uVelocity;\nuniform sampler2D uSource;\n" +
    "uniform vec2 texelSize;\nuniform vec2 dyeTexelSize;\nuniform float dt;\nuniform float dissipation;\n" +
    "vec4 bilerp (sampler2D sam, vec2 uv, vec2 tsize) {\n" +
    "  vec2 st = uv / tsize - 0.5;\n" +
    "  vec2 iuv = floor(st);\n" +
    "  vec2 fuv = fract(st);\n" +
    "  vec4 a = texture2D(sam, (iuv + vec2(0.5, 0.5)) * tsize);\n" +
    "  vec4 b = texture2D(sam, (iuv + vec2(1.5, 0.5)) * tsize);\n" +
    "  vec4 c = texture2D(sam, (iuv + vec2(0.5, 1.5)) * tsize);\n" +
    "  vec4 d = texture2D(sam, (iuv + vec2(1.5, 1.5)) * tsize);\n" +
    "  return mix(mix(a, b, fuv.x), mix(c, d, fuv.x), fuv.y);\n" +
    "}\n" +
    "void main () {\n" +
    "#ifdef MANUAL_FILTERING\n" +
    "  vec2 coord = vUv - dt * bilerp(uVelocity, vUv, texelSize).xy * texelSize;\n" +
    "  vec4 result = bilerp(uSource, coord, dyeTexelSize);\n" +
    "#else\n" +
    "  vec2 coord = vUv - dt * texture2D(uVelocity, vUv).xy * texelSize;\n" +
    "  vec4 result = texture2D(uSource, coord);\n" +
    "#endif\n" +
    "  float decay = 1.0 + dissipation * dt;\n" +
    "  gl_FragColor = result / decay;\n" +
    "}\n";

  var DIVERGENCE_SHADER = PRECISION +
    "varying vec2 vUv; varying vec2 vL; varying vec2 vR; varying vec2 vT; varying vec2 vB;\n" +
    "uniform sampler2D uVelocity;\n" +
    "void main () {\n" +
    "  float L = texture2D(uVelocity, vL).x;\n" +
    "  float R = texture2D(uVelocity, vR).x;\n" +
    "  float T = texture2D(uVelocity, vT).y;\n" +
    "  float B = texture2D(uVelocity, vB).y;\n" +
    "  vec2 C = texture2D(uVelocity, vUv).xy;\n" +
    "  if (vL.x < 0.0) { L = -C.x; }\n" +
    "  if (vR.x > 1.0) { R = -C.x; }\n" +
    "  if (vT.y > 1.0) { T = -C.y; }\n" +
    "  if (vB.y < 0.0) { B = -C.y; }\n" +
    "  float div = 0.5 * (R - L + T - B);\n" +
    "  gl_FragColor = vec4(div, 0.0, 0.0, 1.0);\n" +
    "}\n";

  var CURL_SHADER = PRECISION +
    "varying vec2 vUv; varying vec2 vL; varying vec2 vR; varying vec2 vT; varying vec2 vB;\n" +
    "uniform sampler2D uVelocity;\n" +
    "void main () {\n" +
    "  float L = texture2D(uVelocity, vL).y;\n" +
    "  float R = texture2D(uVelocity, vR).y;\n" +
    "  float T = texture2D(uVelocity, vT).x;\n" +
    "  float B = texture2D(uVelocity, vB).x;\n" +
    "  float vorticity = R - L - T + B;\n" +
    "  gl_FragColor = vec4(0.5 * vorticity, 0.0, 0.0, 1.0);\n" +
    "}\n";

  var VORTICITY_SHADER = PRECISION +
    "varying vec2 vUv; varying vec2 vL; varying vec2 vR; varying vec2 vT; varying vec2 vB;\n" +
    "uniform sampler2D uVelocity;\nuniform sampler2D uCurl;\nuniform float curl;\nuniform float dt;\n" +
    "void main () {\n" +
    "  float L = texture2D(uCurl, vL).x;\n" +
    "  float R = texture2D(uCurl, vR).x;\n" +
    "  float T = texture2D(uCurl, vT).x;\n" +
    "  float B = texture2D(uCurl, vB).x;\n" +
    "  float C = texture2D(uCurl, vUv).x;\n" +
    "  vec2 force = 0.5 * vec2(abs(T) - abs(B), abs(R) - abs(L));\n" +
    "  force /= length(force) + 0.0001;\n" +
    "  force *= curl * C;\n" +
    "  force.y *= -1.0;\n" +
    "  vec2 velocity = texture2D(uVelocity, vUv).xy;\n" +
    "  velocity += force * dt;\n" +
    "  velocity = min(max(velocity, -1000.0), 1000.0);\n" +
    "  gl_FragColor = vec4(velocity, 0.0, 1.0);\n" +
    "}\n";

  var PRESSURE_SHADER = PRECISION +
    "varying vec2 vUv; varying vec2 vL; varying vec2 vR; varying vec2 vT; varying vec2 vB;\n" +
    "uniform sampler2D uPressure;\nuniform sampler2D uDivergence;\n" +
    "void main () {\n" +
    "  float L = texture2D(uPressure, vL).x;\n" +
    "  float R = texture2D(uPressure, vR).x;\n" +
    "  float T = texture2D(uPressure, vT).x;\n" +
    "  float B = texture2D(uPressure, vB).x;\n" +
    "  float divergence = texture2D(uDivergence, vUv).x;\n" +
    "  float pressure = (L + R + B + T - divergence) * 0.25;\n" +
    "  gl_FragColor = vec4(pressure, 0.0, 0.0, 1.0);\n" +
    "}\n";

  var GRADIENT_SUBTRACT_SHADER = PRECISION +
    "varying vec2 vUv; varying vec2 vL; varying vec2 vR; varying vec2 vT; varying vec2 vB;\n" +
    "uniform sampler2D uPressure;\nuniform sampler2D uVelocity;\n" +
    "void main () {\n" +
    "  float L = texture2D(uPressure, vL).x;\n" +
    "  float R = texture2D(uPressure, vR).x;\n" +
    "  float T = texture2D(uPressure, vT).x;\n" +
    "  float B = texture2D(uPressure, vB).x;\n" +
    "  vec2 velocity = texture2D(uVelocity, vUv).xy;\n" +
    "  velocity.xy -= vec2(R - L, T - B);\n" +
    "  gl_FragColor = vec4(velocity, 0.0, 1.0);\n" +
    "}\n";

  // Output is premultiplied: alpha = brightest channel, so only the ink shows.
  var DISPLAY_SHADER = PRECISION +
    "varying vec2 vUv; varying vec2 vL; varying vec2 vR; varying vec2 vT; varying vec2 vB;\n" +
    "uniform sampler2D uTexture;\nuniform vec2 texelSize;\n" +
    "void main () {\n" +
    "  vec3 c = texture2D(uTexture, vUv).rgb;\n" +
    "#ifdef SHADING\n" +
    "  vec3 lc = texture2D(uTexture, vL).rgb;\n" +
    "  vec3 rc = texture2D(uTexture, vR).rgb;\n" +
    "  vec3 tc = texture2D(uTexture, vT).rgb;\n" +
    "  vec3 bc = texture2D(uTexture, vB).rgb;\n" +
    "  float dx = length(rc) - length(lc);\n" +
    "  float dy = length(tc) - length(bc);\n" +
    "  vec3 n = normalize(vec3(dx, dy, length(texelSize)));\n" +
    "  float diffuse = clamp(dot(n, vec3(0.0, 0.0, 1.0)) + 0.7, 0.7, 1.0);\n" +
    "  vec3 light = normalize(vec3(-0.4, 0.5, 1.0));\n" +
    "  float spec = pow(max(dot(reflect(-light, n), vec3(0.0, 0.0, 1.0)), 0.0), 24.0);\n" +
    "  float ink = min(max(c.r, max(c.g, c.b)), 1.0);\n" +
    "  c = c * diffuse + spec * 0.22 * ink;\n" +
    "#endif\n" +
    "  float a = max(c.r, max(c.g, c.b));\n" +
    // Dense ink (stacked dabs, click bursts) keeps its pastel hue instead of clipping to white
    "  if (a > 1.0) { c /= a; a = 1.0; }\n" +
    "  gl_FragColor = vec4(c, a);\n" +
    "}\n";

  /* ------------------------------------------------------------- INSTANCE */
  var instance = null;

  function start(overrides) {
    if (instance) instance.destroy();
    var cfg = {};
    for (var k in CONFIG) cfg[k] = CONFIG[k];
    if (overrides) for (var o in overrides) cfg[o] = overrides[o];
    instance = create(cfg);
    return instance ? instance.destroy : function () {};
  }

  function destroy() {
    if (instance) instance.destroy();
  }

  function create(cfg) {
    if (cfg.RESPECT_REDUCED_MOTION && window.matchMedia &&
        window.matchMedia("(prefers-reduced-motion: reduce)").matches) return null;

    /* ---- DOM ---- */
    var wrapper = document.createElement("div");
    wrapper.setAttribute("aria-hidden", "true");
    wrapper.style.cssText =
      "position:fixed;inset:0;pointer-events:none;overflow:hidden;z-index:" + cfg.Z_INDEX +
      ";mix-blend-mode:" + cfg.MIX_BLEND_MODE + ";";
    var canvas = document.createElement("canvas");
    canvas.style.cssText =
      "display:block;width:100%;height:100%;background:transparent;filter:" + cfg.CSS_FILTER + ";";
    wrapper.appendChild(canvas);
    document.body.appendChild(wrapper);

    var dpr = 1;
    sizeCanvas();

    /* ---- Context ---- */
    var context = getWebGLContext(canvas);
    if (!context) { wrapper.remove(); return null; }
    var gl = context.gl, ext = context.ext;

    if (!ext.supportLinearFiltering) {
      // Without linear filtering the dye is filtered by hand, which costs more
      cfg.DYE_RESOLUTION = Math.min(cfg.DYE_RESOLUTION, 512);
      cfg.SHADING = false;
    }

    /* ---- Programs ---- */
    var baseVertex = compileShader(gl.VERTEX_SHADER, BASE_VERTEX);
    var copyProgram = new Program(baseVertex, compileShader(gl.FRAGMENT_SHADER, COPY_SHADER));
    var clearProgram = new Program(baseVertex, compileShader(gl.FRAGMENT_SHADER, CLEAR_SHADER));
    var splatProgram = new Program(baseVertex, compileShader(gl.FRAGMENT_SHADER, SPLAT_SHADER));
    var advectionProgram = new Program(baseVertex, compileShader(gl.FRAGMENT_SHADER, ADVECTION_SHADER,
      ext.supportLinearFiltering ? [] : ["MANUAL_FILTERING"]));
    var divergenceProgram = new Program(baseVertex, compileShader(gl.FRAGMENT_SHADER, DIVERGENCE_SHADER));
    var curlProgram = new Program(baseVertex, compileShader(gl.FRAGMENT_SHADER, CURL_SHADER));
    var vorticityProgram = new Program(baseVertex, compileShader(gl.FRAGMENT_SHADER, VORTICITY_SHADER));
    var pressureProgram = new Program(baseVertex, compileShader(gl.FRAGMENT_SHADER, PRESSURE_SHADER));
    var gradientSubtractProgram = new Program(baseVertex, compileShader(gl.FRAGMENT_SHADER, GRADIENT_SUBTRACT_SHADER));
    var displayProgram = new Program(baseVertex, compileShader(gl.FRAGMENT_SHADER, DISPLAY_SHADER,
      cfg.SHADING ? ["SHADING"] : []));
    var programs = [copyProgram, clearProgram, splatProgram, advectionProgram, divergenceProgram,
      curlProgram, vorticityProgram, pressureProgram, gradientSubtractProgram, displayProgram];

    /* ---- Full-screen quad ---- */
    var vertexBuffer = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, vertexBuffer);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, -1, 1, 1, 1, 1, -1]), gl.STATIC_DRAW);
    var indexBuffer = gl.createBuffer();
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, indexBuffer);
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, new Uint16Array([0, 1, 2, 0, 2, 3]), gl.STATIC_DRAW);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    gl.enableVertexAttribArray(0);

    function blit(target, clear) {
      if (target == null) {
        gl.viewport(0, 0, gl.drawingBufferWidth, gl.drawingBufferHeight);
        gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      } else {
        gl.viewport(0, 0, target.width, target.height);
        gl.bindFramebuffer(gl.FRAMEBUFFER, target.fbo);
      }
      if (clear) {
        gl.clearColor(0, 0, 0, 0);
        gl.clear(gl.COLOR_BUFFER_BIT);
      }
      gl.drawElements(gl.TRIANGLES, 6, gl.UNSIGNED_SHORT, 0);
    }

    /* ---- Framebuffers ---- */
    var dye, velocity, divergence, curl, pressure;
    initFramebuffers();

    /* ---- Pointers ---- */
    function Pointer() {
      this.id = -1;
      this.texcoordX = 0; this.texcoordY = 0;
      this.prevTexcoordX = 0; this.prevTexcoordY = 0;
      this.deltaX = 0; this.deltaY = 0;
      this.down = false; this.moved = false;
      this.hasPosition = false;
      this.zone = "free";
      this.color = generateColor();
    }
    var pointers = [new Pointer()];
    var splatStack = [];   // queued click bursts: { pointer }
    var ink = 1;           // eased ink strength (1 = full, TEXT_INK over text)

    /* ---- Loop state ---- */
    var lastTime = performance.now();
    var colorUpdateTimer = 0;
    var lastActivity = -Infinity;
    var idle = true;
    var raf = 0;
    var destroyed = false;

    /* ---- Listeners ---- */
    var listeners = [];
    function on(target, type, fn, opts) {
      target.addEventListener(type, fn, opts);
      listeners.push([target, type, fn, opts]);
    }

    on(window, "mousemove", function (e) {
      var p = pointers[0];
      var zone = zoneOf(e.target);
      var x = scaleByPixelRatio(e.clientX), y = scaleByPixelRatio(e.clientY);
      updatePointerMove(p, x, y, zone);
    }, { passive: true });

    on(window, "mousedown", function (e) {
      var p = pointers[0];
      var zone = zoneOf(e.target);
      var x = scaleByPixelRatio(e.clientX), y = scaleByPixelRatio(e.clientY);
      updatePointerDown(p, -1, x, y, zone);
      if (zone === "free") splatStack.push(p);
    }, { passive: true });

    on(window, "mouseup", function () { pointers[0].down = false; }, { passive: true });

    // Leaving the window: forget the position, so coming back doesn't streak across the page
    on(document, "mouseout", function (e) {
      if (!e.relatedTarget) { pointers[0].hasPosition = false; pointers[0].moved = false; }
    }, { passive: true });

    on(window, "touchstart", function (e) {
      var touches = e.changedTouches;
      while (pointers.length < e.touches.length + 1) pointers.push(new Pointer());
      for (var i = 0; i < touches.length; i++) {
        var t = touches[i];
        var p = pointerForTouch(t.identifier, true);
        var zone = zoneOf(document.elementFromPoint(t.clientX, t.clientY));
        updatePointerDown(p, t.identifier, scaleByPixelRatio(t.clientX), scaleByPixelRatio(t.clientY), zone);
        if (zone === "free") splatStack.push(p);
      }
    }, { passive: true });

    on(window, "touchmove", function (e) {
      var touches = e.changedTouches;
      for (var i = 0; i < touches.length; i++) {
        var t = touches[i];
        var p = pointerForTouch(t.identifier, false);
        if (!p) continue;
        var zone = zoneOf(document.elementFromPoint(t.clientX, t.clientY));
        updatePointerMove(p, scaleByPixelRatio(t.clientX), scaleByPixelRatio(t.clientY), zone);
      }
    }, { passive: true });

    function touchEnd(e) {
      var touches = e.changedTouches;
      for (var i = 0; i < touches.length; i++) {
        var p = pointerForTouch(touches[i].identifier, false);
        if (p) { p.down = false; p.moved = false; p.hasPosition = false; p.id = -2; }
      }
    }
    on(window, "touchend", touchEnd, { passive: true });
    on(window, "touchcancel", touchEnd, { passive: true });

    on(window, "resize", function () { if (sizeCanvas()) initFramebuffers(); });

    on(canvas, "webglcontextlost", function (e) { e.preventDefault(); teardown(); });

    raf = requestAnimationFrame(update);

    /* ================================================================ LOOP */
    function update() {
      if (destroyed) return;
      var dt = calcDeltaTime();
      if (sizeCanvas()) initFramebuffers();
      updateColors(dt);
      applyInputs();

      var now = performance.now();
      if (now - lastActivity < cfg.IDLE_AFTER_MS) {
        idle = false;
        step(dt);
        render();
      } else if (!idle) {
        // Everything has faded: clear once and stop simulating until the next input
        idle = true;
        clearFields();
        blit(null, true);
      }
      raf = requestAnimationFrame(update);
    }

    function calcDeltaTime() {
      var now = performance.now();
      var dt = (now - lastTime) / 1000;
      lastTime = now;
      return Math.min(Math.max(dt, 0), cfg.MAX_DT);
    }

    function updateColors(dt) {
      colorUpdateTimer += dt * cfg.COLOR_UPDATE_SPEED;
      if (colorUpdateTimer >= 1) {
        colorUpdateTimer = colorUpdateTimer % 1;
        for (var i = 0; i < pointers.length; i++) pointers[i].color = generateColor();
      }
    }

    function applyInputs() {
      while (splatStack.length) clickSplat(splatStack.pop());
      for (var i = 0; i < pointers.length; i++) {
        var p = pointers[i];
        if (p.moved) {
          p.moved = false;
          splatPointer(p);
        }
      }
    }

    function step(dt) {
      gl.disable(gl.BLEND);

      curlProgram.bind();
      gl.uniform2f(curlProgram.uniforms.texelSize, velocity.texelSizeX, velocity.texelSizeY);
      gl.uniform1i(curlProgram.uniforms.uVelocity, velocity.read.attach(0));
      blit(curl);

      vorticityProgram.bind();
      gl.uniform2f(vorticityProgram.uniforms.texelSize, velocity.texelSizeX, velocity.texelSizeY);
      gl.uniform1i(vorticityProgram.uniforms.uVelocity, velocity.read.attach(0));
      gl.uniform1i(vorticityProgram.uniforms.uCurl, curl.attach(1));
      gl.uniform1f(vorticityProgram.uniforms.curl, cfg.CURL);
      gl.uniform1f(vorticityProgram.uniforms.dt, dt);
      blit(velocity.write);
      velocity.swap();

      divergenceProgram.bind();
      gl.uniform2f(divergenceProgram.uniforms.texelSize, velocity.texelSizeX, velocity.texelSizeY);
      gl.uniform1i(divergenceProgram.uniforms.uVelocity, velocity.read.attach(0));
      blit(divergence);

      clearProgram.bind();
      gl.uniform1i(clearProgram.uniforms.uTexture, pressure.read.attach(0));
      gl.uniform1f(clearProgram.uniforms.value, cfg.PRESSURE);
      blit(pressure.write);
      pressure.swap();

      pressureProgram.bind();
      gl.uniform2f(pressureProgram.uniforms.texelSize, velocity.texelSizeX, velocity.texelSizeY);
      gl.uniform1i(pressureProgram.uniforms.uDivergence, divergence.attach(0));
      for (var i = 0; i < cfg.PRESSURE_ITERATIONS; i++) {
        gl.uniform1i(pressureProgram.uniforms.uPressure, pressure.read.attach(1));
        blit(pressure.write);
        pressure.swap();
      }

      gradientSubtractProgram.bind();
      gl.uniform2f(gradientSubtractProgram.uniforms.texelSize, velocity.texelSizeX, velocity.texelSizeY);
      gl.uniform1i(gradientSubtractProgram.uniforms.uPressure, pressure.read.attach(0));
      gl.uniform1i(gradientSubtractProgram.uniforms.uVelocity, velocity.read.attach(1));
      blit(velocity.write);
      velocity.swap();

      advectionProgram.bind();
      gl.uniform2f(advectionProgram.uniforms.texelSize, velocity.texelSizeX, velocity.texelSizeY);
      if (!ext.supportLinearFiltering)
        gl.uniform2f(advectionProgram.uniforms.dyeTexelSize, velocity.texelSizeX, velocity.texelSizeY);
      var velocityId = velocity.read.attach(0);
      gl.uniform1i(advectionProgram.uniforms.uVelocity, velocityId);
      gl.uniform1i(advectionProgram.uniforms.uSource, velocityId);
      gl.uniform1f(advectionProgram.uniforms.dt, dt);
      gl.uniform1f(advectionProgram.uniforms.dissipation, cfg.VELOCITY_DISSIPATION);
      blit(velocity.write);
      velocity.swap();

      if (!ext.supportLinearFiltering)
        gl.uniform2f(advectionProgram.uniforms.dyeTexelSize, dye.texelSizeX, dye.texelSizeY);
      gl.uniform1i(advectionProgram.uniforms.uVelocity, velocity.read.attach(0));
      gl.uniform1i(advectionProgram.uniforms.uSource, dye.read.attach(1));
      gl.uniform1f(advectionProgram.uniforms.dissipation, cfg.DENSITY_DISSIPATION);
      blit(dye.write);
      dye.swap();
    }

    function render() {
      gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
      gl.enable(gl.BLEND);
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      gl.viewport(0, 0, gl.drawingBufferWidth, gl.drawingBufferHeight);
      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT);
      displayProgram.bind();
      if (cfg.SHADING)
        gl.uniform2f(displayProgram.uniforms.texelSize, 1 / gl.drawingBufferWidth, 1 / gl.drawingBufferHeight);
      gl.uniform1i(displayProgram.uniforms.uTexture, dye.read.attach(0));
      blit(null);
    }

    /* ============================================================== INPUT */
    function splatPointer(p) {
      var target = p.zone === "text" ? cfg.TEXT_INK : 1;
      ink += (target - ink) * cfg.INK_EASE;
      var dx = p.deltaX * cfg.SPLAT_FORCE;
      var dy = p.deltaY * cfg.SPLAT_FORCE;
      splat(p.texcoordX, p.texcoordY, dx, dy, scaleColor(p.color, ink));
    }

    function clickSplat(p) {
      var c = scaleColor(p.color, cfg.CLICK_MULTIPLIER);
      var dx = cfg.CLICK_SPREAD_X * (Math.random() - 0.5);
      var dy = cfg.CLICK_SPREAD_Y * (Math.random() - 0.5);
      splat(p.texcoordX, p.texcoordY, dx, dy, c);
    }

    function splat(x, y, dx, dy, color) {
      lastActivity = performance.now();
      gl.disable(gl.BLEND);
      splatProgram.bind();
      gl.uniform1i(splatProgram.uniforms.uTarget, velocity.read.attach(0));
      gl.uniform1f(splatProgram.uniforms.aspectRatio, canvas.width / canvas.height);
      gl.uniform2f(splatProgram.uniforms.point, x, y);
      gl.uniform3f(splatProgram.uniforms.color, dx, dy, 0);
      gl.uniform1f(splatProgram.uniforms.radius, correctRadius(cfg.SPLAT_RADIUS / 100));
      blit(velocity.write);
      velocity.swap();

      gl.uniform1i(splatProgram.uniforms.uTarget, dye.read.attach(0));
      gl.uniform3f(splatProgram.uniforms.color, color.r, color.g, color.b);
      blit(dye.write);
      dye.swap();
    }

    function correctRadius(radius) {
      var aspect = canvas.width / canvas.height;
      if (aspect > 1) radius *= aspect;
      return radius;
    }

    function updatePointerDown(p, id, posX, posY, zone) {
      p.id = id;
      p.down = true;
      p.moved = false;
      p.zone = zone;
      p.texcoordX = posX / canvas.width;
      p.texcoordY = 1 - posY / canvas.height;
      p.prevTexcoordX = p.texcoordX;
      p.prevTexcoordY = p.texcoordY;
      p.deltaX = 0; p.deltaY = 0;
      p.hasPosition = true;
      p.color = generateColor();
    }

    function updatePointerMove(p, posX, posY, zone) {
      var x = posX / canvas.width, y = 1 - posY / canvas.height;
      if (!p.hasPosition) {
        // First sighting (or back from outside the window): no delta, no streak
        p.texcoordX = p.prevTexcoordX = x;
        p.texcoordY = p.prevTexcoordY = y;
        p.hasPosition = true;
        p.moved = false;
        p.zone = zone;
        return;
      }
      p.prevTexcoordX = p.texcoordX;
      p.prevTexcoordY = p.texcoordY;
      p.texcoordX = x;
      p.texcoordY = y;
      p.deltaX = correctDeltaX(p.texcoordX - p.prevTexcoordX);
      p.deltaY = correctDeltaY(p.texcoordY - p.prevTexcoordY);
      p.zone = zone;
      // Quiet zones keep tracking the pointer but never paint
      p.moved = zone !== "quiet" && (Math.abs(p.deltaX) > 0 || Math.abs(p.deltaY) > 0);
    }

    function pointerForTouch(id, create) {
      for (var i = 1; i < pointers.length; i++) if (pointers[i].id === id) return pointers[i];
      if (!create) return null;
      for (var j = 1; j < pointers.length; j++) if (pointers[j].id < 0) return pointers[j];
      var p = new Pointer();
      pointers.push(p);
      return p;
    }

    function correctDeltaX(delta) {
      var aspect = canvas.width / canvas.height;
      if (aspect < 1) delta *= aspect;
      return delta;
    }

    function correctDeltaY(delta) {
      var aspect = canvas.width / canvas.height;
      if (aspect > 1) delta /= aspect;
      return delta;
    }

    function zoneOf(el) {
      if (el && el.nodeType !== 1) el = el.parentElement;
      if (!el || !el.closest) return "free";
      if (el.closest(cfg.QUIET_SELECTOR)) return "quiet";
      if (el.closest(cfg.TEXT_SELECTOR)) return "text";
      return "free";
    }

    /* ============================================================= COLOUR */
    var paletteRGB = cfg.PALETTE.map(hexToRGB);

    function generateColor() {
      var c = (paletteRGB || cfg.PALETTE.map(hexToRGB))[Math.floor(Math.random() * cfg.PALETTE.length)];
      return { r: c.r * cfg.COLOR_INTENSITY, g: c.g * cfg.COLOR_INTENSITY, b: c.b * cfg.COLOR_INTENSITY };
    }

    function scaleColor(c, k) {
      return { r: c.r * k, g: c.g * k, b: c.b * k };
    }

    function hexToRGB(hex) {
      var h = hex.replace("#", "");
      if (h.length === 3) h = h[0] + h[0] + h[1] + h[1] + h[2] + h[2];
      return {
        r: parseInt(h.slice(0, 2), 16) / 255,
        g: parseInt(h.slice(2, 4), 16) / 255,
        b: parseInt(h.slice(4, 6), 16) / 255
      };
    }

    /* ======================================================== FRAMEBUFFERS */
    function initFramebuffers() {
      var simRes = getResolution(cfg.SIM_RESOLUTION);
      // Dye is never finer than the screen itself (aspect ratio and devicePixelRatio included)
      var dyeRes = getResolution(Math.min(cfg.DYE_RESOLUTION, Math.min(gl.drawingBufferWidth, gl.drawingBufferHeight)));
      var texType = ext.halfFloatTexType;
      var rgba = ext.formatRGBA, rg = ext.formatRG, r = ext.formatR;
      var filtering = ext.supportLinearFiltering ? gl.LINEAR : gl.NEAREST;

      gl.disable(gl.BLEND);

      dye = dye
        ? resizeDoubleFBO(dye, dyeRes.width, dyeRes.height, rgba.internalFormat, rgba.format, texType, filtering)
        : createDoubleFBO(dyeRes.width, dyeRes.height, rgba.internalFormat, rgba.format, texType, filtering);
      velocity = velocity
        ? resizeDoubleFBO(velocity, simRes.width, simRes.height, rg.internalFormat, rg.format, texType, filtering)
        : createDoubleFBO(simRes.width, simRes.height, rg.internalFormat, rg.format, texType, filtering);

      if (divergence && divergence.width === simRes.width && divergence.height === simRes.height) return;
      destroyFBO(divergence); destroyFBO(curl); destroyDoubleFBO(pressure);
      divergence = createFBO(simRes.width, simRes.height, r.internalFormat, r.format, texType, gl.NEAREST);
      curl = createFBO(simRes.width, simRes.height, r.internalFormat, r.format, texType, gl.NEAREST);
      pressure = createDoubleFBO(simRes.width, simRes.height, r.internalFormat, r.format, texType, gl.NEAREST);
    }

    function clearFields() {
      [dye.read, dye.write, velocity.read, velocity.write, pressure.read, pressure.write].forEach(function (f) {
        gl.bindFramebuffer(gl.FRAMEBUFFER, f.fbo);
        gl.viewport(0, 0, f.width, f.height);
        gl.clearColor(0, 0, 0, 0);
        gl.clear(gl.COLOR_BUFFER_BIT);
      });
    }

    function getResolution(resolution) {
      var aspect = gl.drawingBufferWidth / gl.drawingBufferHeight;
      if (aspect < 1) aspect = 1 / aspect;
      var min = Math.max(1, Math.round(resolution));
      var max = Math.max(1, Math.round(resolution * aspect));
      return gl.drawingBufferWidth > gl.drawingBufferHeight
        ? { width: max, height: min }
        : { width: min, height: max };
    }

    function createFBO(w, h, internalFormat, format, type, param) {
      gl.activeTexture(gl.TEXTURE0);
      var texture = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, texture);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, param);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, param);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      gl.texImage2D(gl.TEXTURE_2D, 0, internalFormat, w, h, 0, format, type, null);

      var fbo = gl.createFramebuffer();
      gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texture, 0);
      gl.viewport(0, 0, w, h);
      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT);

      return {
        texture: texture, fbo: fbo, width: w, height: h,
        texelSizeX: 1 / w, texelSizeY: 1 / h,
        attach: function (id) {
          gl.activeTexture(gl.TEXTURE0 + id);
          gl.bindTexture(gl.TEXTURE_2D, texture);
          return id;
        }
      };
    }

    function createDoubleFBO(w, h, internalFormat, format, type, param) {
      var fbo1 = createFBO(w, h, internalFormat, format, type, param);
      var fbo2 = createFBO(w, h, internalFormat, format, type, param);
      return {
        width: w, height: h, texelSizeX: fbo1.texelSizeX, texelSizeY: fbo1.texelSizeY,
        get read() { return fbo1; }, set read(v) { fbo1 = v; },
        get write() { return fbo2; }, set write(v) { fbo2 = v; },
        swap: function () { var t = fbo1; fbo1 = fbo2; fbo2 = t; }
      };
    }

    function resizeFBO(target, w, h, internalFormat, format, type, param) {
      var next = createFBO(w, h, internalFormat, format, type, param);
      copyProgram.bind();
      gl.uniform1i(copyProgram.uniforms.uTexture, target.attach(0));
      blit(next);
      destroyFBO(target);
      return next;
    }

    function resizeDoubleFBO(target, w, h, internalFormat, format, type, param) {
      if (target.width === w && target.height === h) return target;
      target.read = resizeFBO(target.read, w, h, internalFormat, format, type, param);
      destroyFBO(target.write);
      target.write = createFBO(w, h, internalFormat, format, type, param);
      target.width = w; target.height = h;
      target.texelSizeX = 1 / w; target.texelSizeY = 1 / h;
      return target;
    }

    function destroyFBO(f) {
      if (!f) return;
      gl.deleteFramebuffer(f.fbo);
      gl.deleteTexture(f.texture);
    }

    function destroyDoubleFBO(d) {
      if (!d) return;
      destroyFBO(d.read);
      destroyFBO(d.write);
    }

    /* ============================================================ HELPERS */
    function sizeCanvas() {
      dpr = Math.min(window.devicePixelRatio || 1, cfg.MAX_DPR);
      var w = Math.max(1, Math.floor(canvas.clientWidth * dpr));
      var h = Math.max(1, Math.floor(canvas.clientHeight * dpr));
      if (canvas.width !== w || canvas.height !== h) {
        canvas.width = w;
        canvas.height = h;
        return true;
      }
      return false;
    }

    function scaleByPixelRatio(v) {
      return Math.floor(v * dpr);
    }

    function compileShader(type, source, keywords) {
      if (keywords && keywords.length) {
        source = keywords.map(function (k) { return "#define " + k + "\n"; }).join("") + source;
      }
      var shader = gl.createShader(type);
      gl.shaderSource(shader, source);
      gl.compileShader(shader);
      if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS))
        console.warn("[fluid-cursor] shader:", gl.getShaderInfoLog(shader));
      return shader;
    }

    function Program(vertexShader, fragmentShader) {
      var program = gl.createProgram();
      gl.attachShader(program, vertexShader);
      gl.attachShader(program, fragmentShader);
      gl.bindAttribLocation(program, 0, "aPosition");
      gl.linkProgram(program);
      if (!gl.getProgramParameter(program, gl.LINK_STATUS))
        console.warn("[fluid-cursor] program:", gl.getProgramInfoLog(program));
      this.program = program;
      this.fragmentShader = fragmentShader;
      this.uniforms = {};
      var count = gl.getProgramParameter(program, gl.ACTIVE_UNIFORMS);
      for (var i = 0; i < count; i++) {
        var name = gl.getActiveUniform(program, i).name;
        this.uniforms[name] = gl.getUniformLocation(program, name);
      }
    }
    Program.prototype.bind = function () { gl.useProgram(this.program); };

    /* ============================================================ CLEANUP */
    function teardown() {
      if (destroyed) return;
      destroyed = true;
      cancelAnimationFrame(raf);
      listeners.forEach(function (l) { l[0].removeEventListener(l[1], l[2], l[3]); });
      listeners = [];
      if (!gl.isContextLost()) {
        [dye, velocity, pressure].forEach(destroyDoubleFBO);
        [divergence, curl].forEach(destroyFBO);
        programs.forEach(function (p) {
          gl.deleteShader(p.fragmentShader);
          gl.deleteProgram(p.program);
        });
        gl.deleteShader(baseVertex);
        gl.deleteBuffer(vertexBuffer);
        gl.deleteBuffer(indexBuffer);
        var lose = gl.getExtension("WEBGL_lose_context");
        if (lose) lose.loseContext();
      }
      wrapper.remove();
      if (instance && instance.destroy === teardown) instance = null;
    }

    return { destroy: teardown, config: cfg };
  }

  /* ========================================================= WEBGL SETUP */
  function getWebGLContext(canvas) {
    var params = { alpha: true, depth: false, stencil: false, antialias: false,
      premultipliedAlpha: true, preserveDrawingBuffer: false };

    var gl = canvas.getContext("webgl2", params);
    var isWebGL2 = !!gl;
    if (!isWebGL2) gl = canvas.getContext("webgl", params) || canvas.getContext("experimental-webgl", params);
    if (!gl) return null;

    // Texture types to try, best first: half float, then full float
    var candidates = [];
    if (isWebGL2) {
      gl.getExtension("EXT_color_buffer_float");
      gl.getExtension("EXT_color_buffer_half_float");
      candidates.push({ type: gl.HALF_FLOAT, linear: true });  // RGBA16F filters natively in WebGL2
      candidates.push({ type: gl.FLOAT, linear: !!gl.getExtension("OES_texture_float_linear") });
    } else {
      var half = gl.getExtension("OES_texture_half_float");
      gl.getExtension("EXT_color_buffer_half_float");
      if (half) candidates.push({ type: half.HALF_FLOAT_OES, linear: !!gl.getExtension("OES_texture_half_float_linear") });
      if (gl.getExtension("OES_texture_float")) {
        gl.getExtension("WEBGL_color_buffer_float");
        candidates.push({ type: gl.FLOAT, linear: !!gl.getExtension("OES_texture_float_linear") });
      }
    }

    for (var i = 0; i < candidates.length; i++) {
      var c = candidates[i];
      var formatRGBA, formatRG, formatR;
      if (isWebGL2) {
        var f32 = c.type === gl.FLOAT;
        formatRGBA = getSupportedFormat(gl, f32 ? gl.RGBA32F : gl.RGBA16F, gl.RGBA, c.type);
        formatRG = getSupportedFormat(gl, f32 ? gl.RG32F : gl.RG16F, gl.RG, c.type);
        formatR = getSupportedFormat(gl, f32 ? gl.R32F : gl.R16F, gl.RED, c.type);
      } else {
        formatRGBA = formatRG = formatR = getSupportedFormat(gl, gl.RGBA, gl.RGBA, c.type);
      }
      if (formatRGBA && formatRG && formatR) {
        return {
          gl: gl,
          ext: {
            formatRGBA: formatRGBA, formatRG: formatRG, formatR: formatR,
            halfFloatTexType: c.type,
            supportLinearFiltering: c.linear
          }
        };
      }
    }
    return null; // no renderable float textures: stay off rather than look broken
  }

  function getSupportedFormat(gl, internalFormat, format, type) {
    if (!supportRenderTextureFormat(gl, internalFormat, format, type)) {
      switch (internalFormat) {
        case gl.R16F: return getSupportedFormat(gl, gl.RG16F, gl.RG, type);
        case gl.RG16F: return getSupportedFormat(gl, gl.RGBA16F, gl.RGBA, type);
        case gl.R32F: return getSupportedFormat(gl, gl.RG32F, gl.RG, type);
        case gl.RG32F: return getSupportedFormat(gl, gl.RGBA32F, gl.RGBA, type);
        default: return null;
      }
    }
    return { internalFormat: internalFormat, format: format };
  }

  function supportRenderTextureFormat(gl, internalFormat, format, type) {
    var texture = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texImage2D(gl.TEXTURE_2D, 0, internalFormat, 4, 4, 0, format, type, null);
    var fbo = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texture, 0);
    var ok = gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE;
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.deleteFramebuffer(fbo);
    gl.deleteTexture(texture);
    return ok;
  }

  /* ============================================================= BOOT */
  window.FluidCursor = { start: start, destroy: destroy, CONFIG: CONFIG };

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", function () { start(); }, { once: true });
  } else {
    start();
  }
})();
