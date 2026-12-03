// The ThomasAI field, as white oil-paint swirls (Update Orion; was squares, before that dots), behind the Chromebook Services pages.
// Two cheap passes: slow noise on a tiny texture (about one texel per dot), then a
// full-screen pass that only reads it and draws a dot. It drifts on the home page,
// settles and stops in the library, and stops completely while you're streaming,
// so it never takes the GPU away from the picture.
(function () {
  'use strict';

  var PITCH = 8;
  var FIELD_CELL = 5;
  var FPS_TIERS = [30, 20, 12, 8];

  var FIELD_FS = [
    '#ifdef GL_FRAGMENT_PRECISION_HIGH',
    'precision highp float;',
    '#else',
    'precision mediump float;',
    '#endif',
    'varying vec2 uv;',
    'uniform float time, aspect, light;',
    'float hash(vec2 p) { p = fract(p * vec2(.1031, .1030)); p += dot(p, p.yx + 33.33); return fract((p.x + p.y) * p.x); }',
    'float noise(vec2 p) {',
    '  vec2 i = floor(p), f = fract(p);',
    '  f = f * f * (3. - 2. * f);',
    '  return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), f.x), f.y);',
    '}',
    'float fbm(vec2 p) {',
    '  float s = 0., k = .5;',
    '  for (int i = 0; i < 4; i++) { s += k * noise(p); p = mat2(1.6, 1.2, -1.2, 1.6) * p; k *= .5; }',
    '  return s;',
    '}',
    'float curtain(vec2 p, float seed, float height, float fade) {',
    '  float hem = height',
    '    + .1 * sin(p.x * 2.3 + time * .06 + seed * 2.1)',
    '    + .42 * (noise(vec2(p.x * 1.5 + seed * 5., time * .035 + seed)) - .5);',
    '  float d = p.y - hem;',
    '  float band = smoothstep(-.07, .03, d) * exp(-max(d, 0.) * fade);',
    '  float rays = noise(vec2(p.x * 24. + seed * 9. + 2.5 * sin(p.y * 2.2 + time * .05), time * .16 + seed));',
    '  float folds = noise(vec2(p.x * 2.6 - time * .03, seed * 3.));',
    '  return band * rays * rays * (.25 + 2.2 * folds * folds);',
    '}',
    'void main() {',
    '  vec2 a = vec2(uv.x * aspect, uv.y);',
    // Update Orion: oil paint. Two rounds of warped noise make slow swirls, the
    // aurora curtains get pushed around by them, and fine silky streaks follow the flow.
    '  vec2 s = a * 1.35;',
    '  vec2 q = vec2(fbm(s + vec2(0., time * .03)), fbm(s + vec2(5.2, 1.3) - time * .025));',
    '  vec2 r = vec2(fbm(s + 3.2 * q + vec2(1.7, 9.2) + time * .035), fbm(s + 3.2 * q + vec2(8.3, 2.8) - time * .03));',
    '  float f = fbm(s + 3. * r);',
    '  vec2 w = a + .26 * (r - .5);',
    '  vec2 p = vec2(w.x * .974 + w.y * .225, w.y * .974 - w.x * .225);',
    '  float v = curtain(p, 1.3, .56, 3.1) * .7;',
    '  v += curtain(p + vec2(.7, 0), 4.7, .84, 4.4) * .45;',
    '  v += curtain(p - vec2(.4, 0), 7.9, .2, 3.8) * .6;',
    '  float silk = pow(1. - abs(sin(f * 12. + r.x * 6.)), 9.);',
    '  v += f * f * 1.1 * length(q) + silk * .75 * f * f;',
    '  vec2 c = (uv - vec2(.45, .5)) * vec2(1.1, 1.3);',
    '  v *= .7 * mix(.1, 1., smoothstep(.2, .8, length(c)));',  // quieter behind the content
    '  gl_FragColor = vec4(vec3(clamp(v * light, 0., 1.)), 1.);',
    '}'
  ].join('\n');

  var DOTS_FS = [
    '#ifdef GL_FRAGMENT_PRECISION_HIGH',
    'precision highp float;',
    '#else',
    'precision mediump float;',
    '#endif',
    'uniform sampler2D field;',
    'uniform vec2 res;',
    'uniform float pitch, time;',
    'uniform vec3 base, bone;',
    // Update Orion: small square pixels like the AI thinking slider (4x4 ordered dither),
    // each lit one twinkling on its own beat.
    'float hash(vec2 p) { p = fract(p * vec2(.1031, .1030)); p += dot(p, p.yx + 33.33); return fract((p.x + p.y) * p.x); }',
    'float bayer2(vec2 a) { a = floor(a); return fract(a.x / 2. + a.y * a.y * .75); }',
    'float bayer4(vec2 a) { return bayer2(.5 * a) * .25 + bayer2(a); }',
    // Update Orion: smooth white paint. The field's slope lights it from the top left
    // like thick brush strokes catching light; a little grain stops colour banding.
    'void main() {',
    '  vec2 fc = gl_FragCoord.xy;',
    '  float v = texture2D(field, fc / res).r;',
    '  float vx = texture2D(field, (fc + vec2(7., 0.)) / res).r - texture2D(field, (fc - vec2(7., 0.)) / res).r;',
    '  float vy = texture2D(field, (fc + vec2(0., 7.)) / res).r - texture2D(field, (fc - vec2(0., 7.)) / res).r;',
    // 29 Nov 2026: sharp white contour lines on black, like the site's Still look (app.js).
    '  float g = length(vec2(vx, vy)) / 14.;',
    '  float t = v * 6.;',
    '  float dl = (.5 - abs(fract(t) - .5)) / max(g * 6., .0004);',
    '  float line = (1. - smoothstep(.3, 1.05, dl)) * smoothstep(.0012, .004, g);',
    '  float major = 1. - step(.34, fract((floor(t + .5) + .5) / 3.));',
    '  float ink = line * smoothstep(.05, .4, v) * mix(.36, .78, major) + smoothstep(.03, 1.1, v) * .03;',
    '  gl_FragColor = vec4(mix(base, bone, clamp(ink, 0., 1.)), 1.);',
    '}'
  ].join('\n');

  var VS = 'attribute vec2 pos; varying vec2 uv; void main() { uv = pos * .5 + .5; gl_Position = vec4(pos, 0., 1.); }';

  var canvas = document.getElementById('field');
  if (!canvas) return;
  var gl = canvas.getContext('webgl', { alpha: false, antialias: false, depth: false, stencil: false, powerPreference: 'low-power' });
  function fallback() { document.body.classList.add('no-gl'); }
  if (!gl) return fallback();

  function compile(type, src) {
    var s = gl.createShader(type);
    gl.shaderSource(s, src);
    gl.compileShader(s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s));
    return s;
  }
  function program(fs) {
    var p = gl.createProgram();
    gl.attachShader(p, compile(gl.VERTEX_SHADER, VS));
    gl.attachShader(p, compile(gl.FRAGMENT_SHADER, fs));
    gl.bindAttribLocation(p, 0, 'pos');
    gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p));
    var u = {};
    for (var i = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS) - 1; i >= 0; i--) {
      var name = gl.getActiveUniform(p, i).name;
      u[name] = gl.getUniformLocation(p, name);
    }
    return { id: p, u: u };
  }

  var fieldProg, dotsProg;
  try {
    fieldProg = program(FIELD_FS);
    dotsProg = program(DOTS_FS);
  } catch (e) {
    return fallback();
  }

  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
  gl.enableVertexAttribArray(0);
  gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
  gl.disable(gl.DITHER);

  var tex = gl.createTexture();
  var fbo = gl.createFramebuffer();
  gl.bindTexture(gl.TEXTURE_2D, tex);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);

  var still = matchMedia('(prefers-reduced-motion: reduce)').matches;
  var W = 0, H = 0, FW = 0, FH = 0, dpr = 1;
  var start = performance.now();
  var seed = Math.random() * 400;
  var light = 0, lightTo = 1, calm = false;
  var colors = {};

  function readColors() {
    var css = getComputedStyle(document.documentElement);
    ['void', 'bone'].forEach(function (name) {
      colors[name] = css.getPropertyValue('--' + name + '-rgb').trim().split(/\s+/).map(function (n) { return n / 255; });
    });
  }
  readColors();

  function resize() {
    dpr = Math.min(window.devicePixelRatio || 1, 1.25);
    W = Math.round(innerWidth * dpr);
    H = Math.round(innerHeight * dpr);
    canvas.width = W;
    canvas.height = H;
    FW = Math.ceil(innerWidth / FIELD_CELL);
    FH = Math.ceil(innerHeight / FIELD_CELL);
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, FW, FH, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
  }

  function draw(now) {
    light += (lightTo - light) * .09;
    var u = fieldProg.u;
    gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
    gl.viewport(0, 0, FW, FH);
    gl.useProgram(fieldProg.id);
    gl.uniform1f(u.time, seed + (now - start) * .001);
    gl.uniform1f(u.aspect, W / H);
    gl.uniform1f(u.light, still ? lightTo : light);
    gl.drawArrays(gl.TRIANGLES, 0, 3);

    u = dotsProg.u;
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, W, H);
    gl.useProgram(dotsProg.id);
    gl.uniform2f(u.res, W, H);
    gl.uniform1f(u.pitch, Math.round(PITCH * dpr));
    gl.uniform1f(u.time, (now - start) * .001);
    gl.uniform3fv(u.base, colors.void);
    gl.uniform3fv(u.bone, colors.bone);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }

  // Capped, paused when hidden, backs off by itself on slow machines.
  var tier = 0, last = 0, slow = 0, frames = 0, raf = 0, paused = false;

  function tick(now) {
    if (calm && Math.abs(light - lightTo) < .004) { draw(now); raf = 0; return; }
    raf = requestAnimationFrame(tick);
    var gap = now - last;
    if (gap < 1000 / FPS_TIERS[tier] - 2) return;
    draw(now);
    last = now;
    if (gap > 250) return;
    frames++;
    if (gap > 1000 / FPS_TIERS[tier] * 1.6) slow++;
    if (frames === 45) {
      if (slow > 22 && tier < FPS_TIERS.length - 1) tier++;
      frames = slow = 0;
    }
  }
  function run() {
    if (paused || document.hidden) return;
    if (still) { draw(performance.now()); return; }
    if (raf) return;
    last = 0;
    raf = requestAnimationFrame(tick);
  }
  function halt() { cancelAnimationFrame(raf); raf = 0; }

  // Which page is showing decides how lively the dots are.
  var home = document.getElementById('home');
  var stage = document.getElementById('stage');
  function follow() {
    paused = !!(stage && !stage.hidden);
    if (paused) { halt(); return; }
    var onHome = !!(home && !home.hidden);
    lightTo = onHome ? 1 : .5;
    calm = !onHome;
    run();
  }
  var watch = new MutationObserver(follow);
  [home, stage, document.getElementById('library')].forEach(function (el) {
    if (el) watch.observe(el, { attributes: true, attributeFilter: ['hidden'] });
  });

  document.addEventListener('visibilitychange', function () {
    if (document.hidden) halt(); else run();
  });
  var resizing = 0;
  addEventListener('resize', function () {
    clearTimeout(resizing);
    resizing = setTimeout(function () { resize(); draw(performance.now()); run(); }, 120);
  });
  // Some Chromebooks never send "resize" when the window settles at its real size, which
  // left the background drawn at the old size with an empty strip under it. Check the
  // real size every second (and whenever the page or the zoom changes) as well.
  var seenW = innerWidth, seenH = innerHeight;
  function sizeCheck() {
    if (innerWidth === seenW && innerHeight === seenH) return;
    seenW = innerWidth; seenH = innerHeight;
    resize(); draw(performance.now()); run();
  }
  setInterval(sizeCheck, 1000);
  if (window.visualViewport) visualViewport.addEventListener('resize', sizeCheck);
  if (window.ResizeObserver) new ResizeObserver(sizeCheck).observe(document.documentElement);
  canvas.addEventListener('webglcontextlost', function (e) { e.preventDefault(); halt(); fallback(); });

  resize();
  follow();
  draw(performance.now());
})();
