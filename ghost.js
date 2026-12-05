(function () {
  var G = "https://cdn.jsdelivr.net/gh/thomas-o1tut/mathpad-kit@1.0.29941450/";
  var PACK = G + 'pack.json?v=f69deb31c6', SIZE = 3145197;
  window.GRANOLA_ALIVE = true;
  var fix = '<base href="' + G + '"><script>(' + "function ghostBoot(G) {\n  window.PO1_GHOST = G;\n  if (!history.po1Ghost) {\n    history.po1Ghost = true;\n    ['pushState', 'replaceState'].forEach(function (m) {\n      var o = history[m];\n      history[m] = function (s, t, u) { if (u != null && u !== '') u = new URL(u, location.href).href; return o.call(history, s, t, u); };\n    });\n  }\n  function isPage(url) { return url.indexOf(G) === 0 && /(\\/|\\.html?)$/.test(new URL(url).pathname); }\n  window.PO1_NAV = function (path) {\n    var url = new URL(path, document.baseURI).href;\n    if (!isPage(url)) { location.href = url; return; }\n    fetch(url, { cache: 'no-store' }).then(function (r) {\n      if (!r.ok) throw new Error(r.status);\n      return r.text();\n    }).then(function (html) {\n      var dir = url.replace(/[^/]*$/, '');\n      if (window.PO1_PACK) html = window.PO1_PACK.rewrite(html, dir);\n      html = html.replace(/<head[^>]*>/i, function (m) {\n        return m + '<base href=\"' + dir + '\"><script>(' + ghostBoot + ')(' + JSON.stringify(G) + ')<\\/script><script src=\"' + G + 'granola-fs.js\" defer><\\/script>';\n      });\n      scrollTo(0, 0);\n      document.open();\n      document.write(html);\n      document.close();\n    }).catch(function () { location.href = url; });\n  };\n  document.addEventListener('click', function (e) {\n    if (e.defaultPrevented || e.button !== 0 || e.ctrlKey || e.metaKey || e.shiftKey || !e.target.closest) return;\n    var a = e.target.closest('a[href]');\n    if (!a) return;\n    var h = a.getAttribute('href');\n    if (h.charAt(0) === '#') { e.preventDefault(); location.hash = h; return; }\n    if (a.hasAttribute('download') || (a.target && a.target !== '_self')) return;\n    if (isPage(a.href)) { e.preventDefault(); window.PO1_NAV(a.href); }\n  });\n}" + ')(' + JSON.stringify(G) + ')</script><script src="' + G + 'granola-fs.js" defer></script>';
  function tell(f) { try { if (typeof window.GRANOLA_PROGRESS === 'function') window.GRANOLA_PROGRESS(Math.max(0, Math.min(1, f))); } catch (e) { /* the launcher's own */ } }
  function fail() {
    if (typeof window.GRANOLA_NEXT === 'function') return window.GRANOLA_NEXT();
    document.body.innerHTML = '<p>Could not load Granola. Check your connection and refresh.</p>';
  }
  function show(html, packed) {
    if (html.indexOf('PO1_CONFIG') < 0 && html.indexOf('config.js') < 0) throw new Error('not the site');
    if (packed) html = window.PO1_PACK.rewrite(html, G);
    html = html.replace(/<head[^>]*>/i, function (m) { return m + fix; });
    tell(1);
    document.open();
    document.write(html);
    document.close();
  }
  function onePage() {
    return fetch(G, { cache: 'no-store' }).then(function (r) {
      if (!r.ok) throw new Error(r.status);
      return r.text();
    }).then(show);
  }
  function readAll(r) {
    if (!r.body || !r.body.getReader || !window.TextDecoder) return r.text();
    var reader = r.body.getReader(), dec = new TextDecoder(), got = 0, out = '';
    function step() {
      return reader.read().then(function (c) {
        if (c.done) return out + dec.decode();
        got += c.value.length;
        tell(got / SIZE * 0.97);
        out += dec.decode(c.value, { stream: true });
        return step();
      });
    }
    return step();
  }
  tell(0.02);
  fetch(PACK).then(function (r) {
    if (!r.ok) throw new Error(r.status);
    return readAll(r);
  }).then(function (t) {
    (function packRun(G, P) {
  var F = P.files, blobs = {}, own = Object.prototype.hasOwnProperty;
  var TYPES = { js: 'text/javascript', css: 'text/css', html: 'text/html', json: 'application/json', svg: 'image/svg+xml' };
  function ext(p) { return (/\.([a-z0-9]+)$/i.exec(p) || [])[1] || ''; }
  function key(u, base) {
    var h;
    try { h = new URL(u, base || document.baseURI).href; } catch (e) { return null; }
    if (h.indexOf(G) !== 0) return null;
    var p = h.slice(G.length).split(/[?#]/)[0];
    try { p = decodeURIComponent(p); } catch (e) { /* as is */ }
    if (p === '' || /\/$/.test(p)) p += 'index.html';
    return own.call(F, p) ? p : null;
  }
  function text(p) {
    var t = F[p];
    if (ext(p) !== 'css') return t;
    // A blob: stylesheet has no folder: an @import of a packed sheet becomes that sheet's blob
    // (graphite.css imports dashboard.css), and pictures and fonts get full Granola addresses.
    t = t.replace(/@import\s*(?:url\(\s*)?(['"]?)([^'")\s;]+)\1\s*\)?/g, function (m, q, u) {
      if (/^(data:|https?:|blob:|\/\/)/i.test(u)) return m;
      var k = key(u, G + p);
      return '@import "' + (k && ext(k) === 'css' ? blob(k) : new URL(u, G + p).href) + '"';
    });
    return t.replace(/url\(\s*(['"]?)([^'")]+)\1\s*\)/g, function (m, q, u) {
      if (/^(data:|https?:|blob:|#|%23|\/\/)/i.test(u)) return m;
      return 'url(' + q + new URL(u, G + p).href + q + ')';
    });
  }
  function blob(p) { return blobs[p] || (blobs[p] = URL.createObjectURL(new Blob([text(p)], { type: TYPES[ext(p)] || 'text/plain' }))); }
  function map(u, base) { var p = key(u, base); return p && /^(js|css)$/.test(ext(p)) ? blob(p) : u; }
  var realFetch = window.fetch;
  window.fetch = function (input, init) {
    try {
      var m = (init && init.method) || (input && input.method) || 'GET';
      var u = typeof input === 'string' ? input : input && (input.url || input.href);
      var p = String(m).toUpperCase() === 'GET' && u ? key(String(u)) : null;
      if (p) return Promise.resolve(new Response(text(p), { status: 200, headers: { 'Content-Type': (TYPES[ext(p)] || 'text/plain') + '; charset=utf-8' } }));
    } catch (e) { /* the network then */ }
    return realFetch.apply(this, arguments);
  };
  function patch(C, prop) {
    var d = Object.getOwnPropertyDescriptor(C.prototype, prop);
    if (!d || !d.set) return;
    Object.defineProperty(C.prototype, prop, { configurable: true, enumerable: d.enumerable, get: d.get, set: function (v) { d.set.call(this, map(String(v))); } });
  }
  patch(HTMLScriptElement, 'src');
  patch(HTMLLinkElement, 'href');
  var setAttr = Element.prototype.setAttribute;
  Element.prototype.setAttribute = function (n, v) {
    if ((this.tagName === 'SCRIPT' && /^src$/i.test(n)) || (this.tagName === 'LINK' && /^href$/i.test(n))) v = map(String(v));
    return setAttr.call(this, n, v);
  };
  window.PO1_PACK = {
    page: function (url) { var p = key(url, G); return p ? F[p] : null; },
    rewrite: function (html, dir) {
      return html.replace(/(<(?:script|link)\b[^>]*?\s(?:src|href)=)(["'])([^"']+)\2/gi, function (m, a, q, u) { return a + q + map(u, dir) + q; });
    }
  };
})(G, JSON.parse(t));
    var html = window.PO1_PACK.page(G);
    if (!html) throw new Error('no page in pack');
    // A ThomasAI token in the address (#po1key=, the nightly move): bring everything saved
    // on it into this link before the site starts, so it opens signed in (po1key.js).
    var keyJs = /po1key=/.test(location.hash) && window.PO1_PACK.page(G + 'po1key.js');
    if (!keyJs) return show(html, true);
    tell(0.99);
    window.PO1KEY_GHOST = true;
    try { (0, eval)(keyJs); } catch (e) { /* the site's own copy tries again */ }
    var landed = window.PO1Key ? window.PO1Key.arrive() : Promise.resolve(false);
    return landed.then(function () { show(html, true); }, function () { show(html, true); });
  }).catch(function () {
    if (window.PO1_PACK) return fail();   // the pack ran but the page didn't: don't mix the two
    onePage().catch(fail);
  });
})();
