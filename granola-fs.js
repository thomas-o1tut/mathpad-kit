(function () {
  if (window.top === window) return;
  var ALL = ["https://granola-deluxe.devloafin.workers.dev/","https://thomasdesigns.us/cdn/","https://cdn.jsdelivr.net/gh/thomas-o1tut/mathpad-kit@1/"];
  var GRANOLAS = [window.PO1_GHOST || ALL[0]].concat(ALL.filter(function (g) { return g !== window.PO1_GHOST; }));
  var b = document.createElement('button');
  b.type = 'button';
  b.textContent = 'Fullscreen';
  b.style.cssText = 'position:fixed;right:12px;bottom:12px;z-index:2147483647;padding:6px 10px;font:12px system-ui,sans-serif;color:#eee;background:rgba(18,18,18,.8);border:1px solid rgba(255,255,255,.2);border-radius:6px;cursor:pointer;opacity:.55;touch-action:none';
  b.onmouseenter = function () { b.style.opacity = '1'; };
  b.onmouseleave = function () { b.style.opacity = '.55'; };
  try {
    var at = JSON.parse(localStorage.getItem('granola-fs-at') || 'null');
    if (at) { b.style.right = 'auto'; b.style.bottom = 'auto'; b.style.left = at.x + 'px'; b.style.top = at.y + 'px'; }
  } catch (e) { /* stays in the corner */ }

  function isFull() { return document.fullscreenElement || document.webkitFullscreenElement; }
  function sync() { b.style.display = isFull() ? 'none' : ''; }
  // Its own window: an empty pop-up that loads Granola straight away (no question).
  function popOut() {
    var w = window.open('', '_blank');
    if (!w) { alert('Your browser blocked the new window. Allow pop-ups here and press Fullscreen again.'); return; }
    var go = 'var L=' + JSON.stringify(GRANOLAS) + ';function f(i){if(i>=L.length){document.body.textContent="Couldn\\u0027t reach Granola.";return}' +
      'var d=false,s=document.createElement("script");function n(){if(d)return;d=true;f(i+1)}window.GRANOLA_ALIVE=false;window.GRANOLA_NEXT=n;s.onerror=n;' +
      'setTimeout(function(){if(!window.GRANOLA_ALIVE)n()},10000);s.src=L[i]+"ghost.js";document.body.appendChild(s)}f(0);';
    w.document.write('<!doctype html><html><head><meta charset="utf-8"><title>Granola</title></head><body><script>' + go + '<\/script></body></html>');
    w.document.close();
  }
  function goFull() {
    var el = document.documentElement, ask = el.requestFullscreen || el.webkitRequestFullscreen;
    if (!ask || !(document.fullscreenEnabled || document.webkitFullscreenEnabled)) return popOut();
    var gaveUp = false;
    function instead() { if (gaveUp || isFull()) return; gaveUp = true; popOut(); }
    try { var p = ask.call(el); if (p && p.catch) p.catch(instead); } catch (e) { instead(); }
    // Some browsers just ignore the request: still not full after a moment = its own window.
    setTimeout(instead, 1500);
  }

  // A tap is Fullscreen; a drag moves the button.
  var start = null, moved = false;
  b.addEventListener('pointerdown', function (e) {
    var r = b.getBoundingClientRect();
    start = { x: e.clientX, y: e.clientY, l: r.left, t: r.top };
    moved = false;
    b.setPointerCapture(e.pointerId);
  });
  b.addEventListener('pointermove', function (e) {
    if (!start) return;
    var dx = e.clientX - start.x, dy = e.clientY - start.y;
    if (!moved && Math.abs(dx) + Math.abs(dy) < 5) return;
    moved = true;
    var x = Math.max(0, Math.min(innerWidth - b.offsetWidth, start.l + dx));
    var y = Math.max(0, Math.min(innerHeight - b.offsetHeight, start.t + dy));
    b.style.right = 'auto'; b.style.bottom = 'auto'; b.style.left = x + 'px'; b.style.top = y + 'px';
  });
  b.addEventListener('pointerup', function () {
    if (!start) return;
    start = null;
    if (moved) {
      try { localStorage.setItem('granola-fs-at', JSON.stringify({ x: parseInt(b.style.left, 10), y: parseInt(b.style.top, 10) })); } catch (e) { /* only for now */ }
      return;
    }
    goFull();
  });
  document.addEventListener('fullscreenchange', sync);
  document.addEventListener('webkitfullscreenchange', sync);
  document.body.appendChild(b);
})();
