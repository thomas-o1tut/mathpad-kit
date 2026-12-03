/* Console Services: play your own PS5/PS4 in the browser.
   The page signs in with PlayStation (Sony's own page), picks a console, then asks the
   signal Worker for a relay: ours (a few timed seats) or the player's own PC. The relay
   runs chiaki-ng and sends the console's picture (H.264) and sound (Opus) over WebRTC;
   this page decodes them with WebCodecs and sends the controls back. */
(function () {
  'use strict';

  var SIGNAL = document.body.dataset.signal;
  var $ = function (id) { return document.getElementById(id); };
  var store = {
    get: function (k, d) { try { var v = localStorage.getItem(k); return v ? JSON.parse(v) : d; } catch (e) { return d; } },
    set: function (k, v) { try { if (v == null) localStorage.removeItem(k); else localStorage.setItem(k, JSON.stringify(v)); } catch (e) { /* private window */ } }
  };

  /* ================================================================ controls */

  // chiaki-ng's button bits.
  var BIT = { cross: 1, circle: 2, square: 4, triangle: 8, left: 16, right: 32, up: 64, down: 128,
    l1: 256, r1: 512, l3: 1024, r3: 2048, options: 4096, share: 8192, touchpad: 16384, ps: 32768 };
  var ACTIONS = [
    ['ls_up', 'Left stick up'], ['ls_down', 'Left stick down'], ['ls_left', 'Left stick left'], ['ls_right', 'Left stick right'],
    ['rs_up', 'Right stick up'], ['rs_down', 'Right stick down'], ['rs_left', 'Right stick left'], ['rs_right', 'Right stick right'],
    ['cross', 'Cross ✕'], ['circle', 'Circle ○'], ['square', 'Square □'], ['triangle', 'Triangle △'],
    ['l1', 'L1'], ['r1', 'R1'], ['l2', 'L2'], ['r2', 'R2'], ['l3', 'L3 (press left stick)'], ['r3', 'R3 (press right stick)'],
    ['up', 'D-pad up'], ['down', 'D-pad down'], ['left', 'D-pad left'], ['right', 'D-pad right'],
    ['options', 'Options'], ['share', 'Create / Share'], ['touchpad', 'Touchpad press'], ['ps', 'PS button']
  ];
  var DEFAULT_KEYS = {
    ls_up: 'KeyW', ls_down: 'KeyS', ls_left: 'KeyA', ls_right: 'KeyD',
    rs_up: 'KeyI', rs_down: 'KeyK', rs_left: 'KeyJ', rs_right: 'KeyL',
    cross: 'Space', circle: 'KeyC', square: 'KeyR', triangle: 'KeyF',
    l1: 'KeyQ', r1: 'KeyE', l2: 'Mouse2', r2: 'Mouse0', l3: 'ShiftLeft', r3: 'KeyV',
    up: 'ArrowUp', down: 'ArrowDown', left: 'ArrowLeft', right: 'ArrowRight',
    options: 'Enter', share: 'Backspace', touchpad: 'Tab', ps: 'KeyH'
  };
  var settings = Object.assign({ keys: Object.assign({}, DEFAULT_KEYS), sens: 12, invert: false, mouseOff: false }, store.get('po1-console-controls', {}));
  settings.keys = Object.assign({}, DEFAULT_KEYS, settings.keys || {});
  function saveSettings() { store.set('po1-console-controls', settings); }

  function keyName(code) {
    if (!code) return '—';
    if (code === 'Mouse0') return 'Left click';
    if (code === 'Mouse1') return 'Middle click';
    if (code === 'Mouse2') return 'Right click';
    if (/^Mouse\d$/.test(code)) return 'Mouse ' + code.slice(5);
    if (/^Key[A-Z]$/.test(code)) return code.slice(3);
    if (/^Digit\d$/.test(code)) return code.slice(5);
    if (/^Arrow/.test(code)) return code.slice(5) + ' arrow';
    return code.replace(/Left$/, ' (L)').replace(/Right$/, ' (R)').replace('Space', 'Space');
  }

  var pressed = new Set();
  var mouse = { dx: 0, dy: 0, x: 0, y: 0 };
  var padName = '';

  function axisPair(neg, pos) { return (pressed.has(settings.keys[pos]) ? 1 : 0) - (pressed.has(settings.keys[neg]) ? 1 : 0); }
  function toInt16(v) { return Math.max(-32767, Math.min(32767, Math.round(v * 32767))); }

  // One frame of input: keyboard + mouse + any controllers, merged.
  function readInput() {
    var buttons = 0, l2 = 0, r2 = 0;
    var lx = axisPair('ls_left', 'ls_right'), ly = axisPair('ls_up', 'ls_down');
    var rx = axisPair('rs_left', 'rs_right'), ry = axisPair('rs_up', 'rs_down');
    if (lx && ly) { lx *= Math.SQRT1_2; ly *= Math.SQRT1_2; }
    Object.keys(BIT).forEach(function (a) { if (pressed.has(settings.keys[a])) buttons |= BIT[a]; });
    if (pressed.has(settings.keys.l2)) l2 = 255;
    if (pressed.has(settings.keys.r2)) r2 = 255;

    // Mouse -> right stick: how far it moved this frame, past the game's dead zone.
    if (!settings.mouseOff && document.pointerLockElement) {
      var k = settings.sens * 0.006;
      var tx = mouse.dx * k, ty = mouse.dy * k * (settings.invert ? -1 : 1);
      var shape = function (t) { return t === 0 ? 0 : Math.sign(t) * (0.2 + 0.8 * Math.min(1, Math.abs(t))); };
      mouse.x = mouse.x * 0.45 + shape(tx) * 0.55;
      mouse.y = mouse.y * 0.45 + shape(ty) * 0.55;
      if (Math.abs(mouse.x) < 0.02) mouse.x = 0;
      if (Math.abs(mouse.y) < 0.02) mouse.y = 0;
      mouse.dx = mouse.dy = 0;
      if (mouse.x || mouse.y) { rx = mouse.x; ry = mouse.y; }
    }

    // Controllers (USB or Bluetooth), standard layout.
    var pads = navigator.getGamepads ? navigator.getGamepads() : [];
    var seen = '';
    for (var i = 0; i < pads.length; i++) {
      var p = pads[i];
      if (!p || !p.connected) continue;
      seen = seen || p.id;
      var b = p.buttons;
      var on = function (n) { return b[n] && b[n].pressed; };
      if (on(0)) buttons |= BIT.cross; if (on(1)) buttons |= BIT.circle; if (on(2)) buttons |= BIT.square; if (on(3)) buttons |= BIT.triangle;
      if (on(4)) buttons |= BIT.l1; if (on(5)) buttons |= BIT.r1;
      if (on(8)) buttons |= BIT.share; if (on(9)) buttons |= BIT.options;
      if (on(10)) buttons |= BIT.l3; if (on(11)) buttons |= BIT.r3;
      if (on(12)) buttons |= BIT.up; if (on(13)) buttons |= BIT.down; if (on(14)) buttons |= BIT.left; if (on(15)) buttons |= BIT.right;
      if (on(16)) buttons |= BIT.ps; if (on(17)) buttons |= BIT.touchpad;
      if (b[6]) l2 = Math.max(l2, Math.round(b[6].value * 255));
      if (b[7]) r2 = Math.max(r2, Math.round(b[7].value * 255));
      var dz = function (v) { return Math.abs(v) < 0.08 ? 0 : v; };
      var ax = p.axes;
      if (dz(ax[0]) || dz(ax[1])) { lx = ax[0]; ly = ax[1]; }
      if (dz(ax[2]) || dz(ax[3])) { rx = ax[2]; ry = ax[3]; }
    }
    if (seen !== padName) {
      padName = seen;
      $('hud-pad').textContent = seen ? 'Controller' : 'Keyboard + mouse';
    }
    return { buttons: buttons, l2: l2, r2: r2, lx: toInt16(lx), ly: toInt16(ly), rx: toInt16(rx), ry: toInt16(ry) };
  }

  function packInput(s) {
    var buf = new ArrayBuffer(14), v = new DataView(buf);
    v.setUint32(0, s.buttons >>> 0, true); v.setUint8(4, s.l2); v.setUint8(5, s.r2);
    v.setInt16(6, s.lx, true); v.setInt16(8, s.ly, true); v.setInt16(10, s.rx, true); v.setInt16(12, s.ry, true);
    return buf;
  }

  /* ---- the controls editor */
  var listening = null;
  function drawKeys() {
    var list = $('keys-list');
    list.textContent = '';
    ACTIONS.forEach(function (a) {
      var row = document.createElement('div');
      row.className = 'bind';
      var what = document.createElement('span');
      what.className = 'bind__what';
      what.textContent = a[1];
      var key = document.createElement('button');
      key.type = 'button';
      key.className = 'bind__key';
      key.dataset.action = a[0];
      key.textContent = keyName(settings.keys[a[0]]);
      key.addEventListener('click', function (e) {
        e.preventDefault();
        if (listening) listening.classList.remove('is-listening');
        listening = key;
        key.classList.add('is-listening');
        key.textContent = 'Press a key…';
      });
      row.append(what, key);
      list.append(row);
    });
    $('sens').value = settings.sens;
    $('invert').checked = settings.invert;
    $('mouse-off').checked = settings.mouseOff;
  }
  function bindTo(code) {
    if (!listening) return false;
    var action = listening.dataset.action;
    // A key does one thing: take it off whatever had it.
    Object.keys(settings.keys).forEach(function (a) { if (settings.keys[a] === code) settings.keys[a] = ''; });
    settings.keys[action] = code;
    listening = null;
    saveSettings();
    drawKeys();
    return true;
  }
  document.addEventListener('keydown', function (e) {
    if (listening && $('keys').open) {
      e.preventDefault();
      e.stopPropagation();
      if (e.code === 'Escape') { listening = null; drawKeys(); return; }
      bindTo(e.code);
    }
  }, true);
  $('keys').addEventListener('mousedown', function (e) {
    if (listening && !e.target.closest('.bind__key')) { e.preventDefault(); bindTo('Mouse' + e.button); }
    else if (listening && e.target === listening && e.button !== 0) { e.preventDefault(); bindTo('Mouse' + e.button); }
  });
  $('keys').addEventListener('contextmenu', function (e) { if (listening) e.preventDefault(); });
  $('sens').addEventListener('input', function () { settings.sens = Number(this.value); saveSettings(); });
  $('invert').addEventListener('change', function () { settings.invert = this.checked; saveSettings(); });
  $('mouse-off').addEventListener('change', function () { settings.mouseOff = this.checked; saveSettings(); });
  $('keys-reset').addEventListener('click', function () { settings.keys = Object.assign({}, DEFAULT_KEYS); settings.sens = 12; settings.invert = false; settings.mouseOff = false; saveSettings(); drawKeys(); });
  function openKeys() {
    if (document.pointerLockElement) document.exitPointerLock();
    pressed.clear();
    drawKeys();
    $('keys').showModal();
  }
  $('keys-open').addEventListener('click', openKeys);
  $('hud-keys').addEventListener('click', openKeys);
  $('keys').addEventListener('close', function () { listening = null; });

  /* ================================================================ home page */

  var LETTERS = /^[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{8}$/;
  function note(text, bad) {
    var n = $('note');
    n.hidden = !text;
    n.textContent = text || '';
    n.classList.toggle('is-bad', !!bad);
  }
  function cleanCode() { return $('own-code').value.toUpperCase().replace(/[^A-Z0-9]/g, ''); }
  function codeOk() { return LETTERS.test(cleanCode()); }
  function drawHome() { $('play').disabled = !codeOk(); }

  (function () {
    var saved = store.get('po1-console-code', '') || '';
    $('own-code').value = saved.length === 8 ? saved.slice(0, 4) + ' ' + saved.slice(4) : '';
  })();
  $('own-res').value = String(store.get('po1-console-res', 720));
  $('own-code').addEventListener('input', function () {
    var c = cleanCode().slice(0, 8);
    this.value = c.length > 4 ? c.slice(0, 4) + ' ' + c.slice(4) : c;
    drawHome();
  });
  $('own-code').addEventListener('keydown', function (e) { if (e.key === 'Enter' && codeOk()) play(); });
  $('own-res').addEventListener('change', function () { store.set('po1-console-res', Number(this.value)); });

  /* ================================================================ playing */

  var S = null;   // the current session

  function cover(title, text, opts) {
    opts = opts || {};
    $('cover').hidden = false;
    $('cover-title').textContent = title;
    $('cover-text').textContent = text || '';
    $('cover-spin').hidden = !opts.spin;
    $('cover-form').hidden = true;
    $('cover-form').textContent = '';
    $('cover-leave').textContent = opts.done ? 'Back' : (opts.leave || 'Cancel');
  }
  function uncover() { $('cover').hidden = true; }

  function formIn(build) {
    var f = $('cover-form');
    f.textContent = '';
    build(f);
    f.hidden = false;
  }
  function plate(text, solid, small) {
    var b = document.createElement('button');
    b.type = 'button';
    b.className = 'plate' + (solid ? ' plate--solid' : '');
    b.textContent = text;
    if (small) { var s = document.createElement('small'); s.textContent = small; b.append(s); }
    return b;
  }

  var STEPS = {
    session: ['Talking to PlayStation…', 'Setting up a connection to your console.'],
    console: ['Waking your console…', 'If it\'s in rest mode this can take up to a minute.'],
    punch: ['Connecting to your console…', 'Finding a route through both networks.'],
    stream: ['Starting the stream…', 'Almost there.']
  };
  var ENDS = {
    relay: 'Your PC went offline. Check the Console Services window is still open on it.',
    link: 'Lost the connection to your PC.',
    left: 'You left.',
    ended: 'The session ended.'
  };
  var ERRORS = {
    'pc-off': 'Your PC isn\'t online. Open Console Services on it and check the code matches.',
    full: 'Someone is already connecting to that PC.'
  };

  function play() {
    if (!codeOk()) return $('own-code').focus();
    var code = cleanCode();
    store.set('po1-console-code', code);
    note('');

    // Sound needs a click to start, and this is that click.
    var Actx = window.AudioContext || window.webkitAudioContext;
    var audio = Actx ? new Actx({ latencyHint: 'interactive', sampleRate: 48000 }) : null;

    S = { relay: code, res: Number($('own-res').value) || 720, ws: null, pc: null, ch: {}, audio: audio, ended: false, started: false };
    $('home').hidden = true;
    document.querySelector('.bar').hidden = true;
    $('stage').hidden = false;
    $('hud-name').textContent = 'PlayStation';
    $('hud-time').hidden = true;
    $('hud-ping').textContent = '—';
    cover('Finding your PC…', '', { spin: true });
    if (!('VideoDecoder' in window) || !window.RTCPeerConnection) return cover('This browser can\'t play the stream', 'Use Chrome (any Chromebook), Edge or a recent Safari.', { done: true });

    var ws = new WebSocket(SIGNAL.replace(/^http/, 'ws') + '/v1/play?relay=' + encodeURIComponent(code));
    S.ws = ws;
    ws.onopen = function () { ws.send(JSON.stringify({ t: 'join' })); };
    ws.onmessage = function (e) { if (e.data !== 'pong') { try { onSignal(JSON.parse(e.data)); } catch (x) { /* bad */ } } };
    ws.onclose = function () { if (S && S.ws === ws && !S.ended && !S.linked) end('link', S.opened ? null : 'Couldn\'t reach Console Services. Check your internet.'); };
    S.beat = setInterval(function () { if (ws.readyState === 1) ws.send('ping'); }, 20000);
  }
  $('play').addEventListener('click', play);

  function sendSignal(m) { if (S && S.ws && S.ws.readyState === 1) S.ws.send(JSON.stringify(m)); }

  async function onSignal(m) {
    if (!S || S.ended) return;
    if (m.t === 'status' && !m.online) return end(null, ERRORS['pc-off']);
    if (m.t === 'queue' && m.place > 0 && !S.pc) {
      if (m.playing >= m.seats) cover('Your PC is busy', 'Someone else is playing on it right now. You\'ll get in when they leave.', { spin: true });
    } else if (m.t === 'error') {
      end(null, ERRORS[m.why] || 'Couldn\'t connect.');
    } else if (m.t === 'seat') {
      cover('Connecting to your PC…', '', { spin: true });
      startPeer(m.iceServers || []);
    } else if (m.t === 'sdp' && S.pc) {
      await S.pc.setRemoteDescription({ type: m.type, sdp: m.sdp });
      var answer = await S.pc.createAnswer();
      await S.pc.setLocalDescription(answer);
      sendSignal({ t: 'sdp', type: S.pc.localDescription.type, sdp: S.pc.localDescription.sdp });
    } else if (m.t === 'ice' && S.pc && m.candidate) {
      try { await S.pc.addIceCandidate({ candidate: m.candidate, sdpMid: m.mid || '0' }); } catch (e) { /* late */ }
    } else if (m.t === 'end') {
      end(m.why);
    }
  }

  function startPeer(iceServers) {
    var pc = new RTCPeerConnection({ iceServers: iceServers });
    S.pc = pc;
    pc.onicecandidate = function (e) { if (e.candidate && e.candidate.candidate) sendSignal({ t: 'ice', candidate: e.candidate.candidate, mid: e.candidate.sdpMid }); };
    pc.onconnectionstatechange = function () { if (pc.connectionState === 'failed') end('link', 'Couldn\'t link up with your PC. Your network may be blocking it; try another Wi-Fi.'); };
    pc.ondatachannel = function (e) {
      var ch = e.channel;
      ch.binaryType = 'arraybuffer';
      S.ch[ch.label] = ch;
      if (ch.label === 'ctl') { ch.onopen = onControlOpen; ch.onmessage = function (ev) { try { onControl(JSON.parse(ev.data)); } catch (x) { /* bad */ } }; if (ch.readyState === 'open') onControlOpen(); }
      else if (ch.label === 'v') ch.onmessage = function (ev) { onVideo(ev.data); };
      else if (ch.label === 'a') ch.onmessage = function (ev) { onAudio(ev.data); };
    };
  }

  function ctl(m) { var c = S && S.ch.ctl; if (c && c.readyState === 'open') c.send(JSON.stringify(m)); }

  function onControlOpen() {
    if (S.opened) return;
    S.opened = true;
    S.linked = true;
    S.pinger = setInterval(function () { ctl({ t: 'ping', at: performance.now() }); }, 2000);
    S.inputTimer = setInterval(sendInput, 8);
    cover('Connected to your PC', 'Getting your consoles…', { spin: true });
  }

  // The PC says who it's signed in as and which consoles it can reach.
  function pickConsole(hello) {
    if (!hello.signedIn) {
      cover('Sign in on your PC first', 'Open the Console Services page on your PC and sign in with PlayStation, then try again.', { leave: 'Back' });
      return formIn(function (f) { var again = plate('Check again'); again.onclick = function () { ctl({ t: 'hello' }); }; f.append(again); });
    }
    var consoles = hello.consoles || [];
    var last = store.get('po1-console-last', '');
    cover('Pick a console', hello.name ? 'Signed in on your PC as ' + hello.name + '.' : '', { leave: 'Back' });
    formIn(function (f) {
      var pick = document.createElement('div');
      pick.className = 'pick';
      consoles.slice().sort(function (a, b) { return (b.duid === last) - (a.duid === last); }).forEach(function (c) {
        if (!c.ps5) return;   // a PS4 only works over the home network (below)
        var b = plate(c.name, c.duid === last, c.remotePlay ? 'PS5' : 'PS5 · Remote Play is off');
        b.onclick = function () { store.set('po1-console-last', c.duid); S.name = c.name; startPlay({ mode: 'psn', duid: c.duid }); };
        pick.append(b);
      });
      if (!pick.children.length) {
        var none = document.createElement('p');
        none.className = 'cover__text';
        none.textContent = 'No PS5 on this account over the internet. For a PS4, or a PS5 next to your PC, use the home network.';
        f.append(none);
      }
      var home = plate('Find one on the PC\'s home network');
      home.onclick = function () { cover('Looking for your console…', 'Searching the PC\'s home network.', { spin: true }); ctl({ t: 'discover' }); };
      f.append(pick, home);
    });
  }

  function startPlay(extra) {
    $('hud-name').textContent = S.name || 'PlayStation';
    cover(STEPS.session[0], STEPS.session[1], { spin: true });
    ctl(Object.assign({ t: 'play', res: S.res, fps: 60 }, extra));
  }

  function onControl(m) {
    if (m.t === 'pong') {
      var rtt = Math.round(performance.now() - m.at);
      var hp = $('hud-ping');
      hp.textContent = rtt + ' ms';
      hp.classList.toggle('is-warn', rtt > 120);
    } else if (m.t === 'hello') {
      if (!S.started) pickConsole(m);
    } else if (m.t === 'audio') {
      setupAudio(m);
    } else if (m.t === 'rumble') {
      rumble(m.l, m.r);
    } else if (m.t === 'found') {
      pickLan(m.consoles || []);
    } else if (m.t === 'registered') {
      clearTimeout(S.linkWait);
      if (!m.ok) { cover('Linking didn\'t work', 'Keep the Add Device screen open on the console, then type the number it shows right now (it changes every few minutes).', { leave: 'Back' }); return askPin(S.lanTarget, true); }
      startPlay({ mode: 'lan', id: S.lanTarget.id });
    } else if (m.t === 'ev') {
      onEvent(m.ev || {});
    }
  }

  function pickLan(found) {
    if (!found.length) {
      cover('No console found', 'The PC and the console need to be on the same home network, and the console has to be on or in rest mode.', { leave: 'Back' });
      return formIn(function (f) {
        var again = plate('Look again');
        again.onclick = function () { cover('Looking for your console…', '', { spin: true }); ctl({ t: 'discover' }); };
        f.append(again);
      });
    }
    cover('Pick your console', 'Found on the PC\'s home network:', { leave: 'Back' });
    formIn(function (f) {
      var pick = document.createElement('div');
      pick.className = 'pick';
      found.forEach(function (c) {
        var b = plate(c.name, false, (c.ps5 ? 'PS5' : 'PS4') + (c.linked ? '' : ' · needs linking'));
        b.onclick = function () {
          S.lanTarget = c; S.name = c.name;
          if (c.linked) startPlay({ mode: 'lan', id: c.id }); else askPin(c);
        };
        pick.append(b);
      });
      f.append(pick);
    });
  }

  function askPin(c, again) {
    S.lanTarget = c;
    if (!again) cover('Link your console (once)', c.ps5
      ? 'On the PS5: Settings > System > Remote Play > Link Device. Type the number it shows.'
      : 'On the PS4: Settings > Remote Play Connection Settings > Add Device. Type the number it shows.', { leave: 'Back' });
    formIn(function (f) {
      var row = document.createElement('div'); row.className = 'row';
      var input = document.createElement('input'); input.type = 'text'; input.inputMode = 'numeric'; input.maxLength = 8; input.placeholder = '8-digit number';
      var go = plate('Link', true);
      go.onclick = function () {
        var pin = input.value.replace(/\D/g, '');
        if (pin.length !== 8) return input.focus();
        cover('Linking…', 'Leave the Add Device screen open on the console.', { spin: true });
        ctl({ t: 'regist', id: c.id, pin: pin });
        // The PC always answers within about 30 seconds; if nothing came, the connection dropped.
        clearTimeout(S.linkWait);
        S.linkWait = setTimeout(function () {
          if ($('cover').hidden || $('cover-title').textContent !== 'Linking…') return;
          cover('Linking took too long', 'The PC didn\'t answer. Check the Console Services window on the PC is still open, then try again.', { leave: 'Back' });
          askPin(c, true);
        }, 45000);
      };
      input.onkeydown = function (e) { if (e.key === 'Enter') go.onclick(); };
      row.append(input, go);
      f.append(row);
      setTimeout(function () { input.focus(); }, 30);
    });
  }

  function onEvent(ev) {
    if (ev.t === 'step' && STEPS[ev.step] && !S.started) cover(STEPS[ev.step][0], STEPS[ev.step][1], { spin: true });
    else if (ev.t === 'connected') { if (!S.started) cover('Connected', 'Waiting for the picture…', { spin: true }); }
    else if (ev.t === 'pin') {
      cover(ev.wrong ? 'That PIN wasn\'t right' : 'Your console wants its PIN', 'Type the PIN you use to sign in on your console.');
      formIn(function (f) {
        var row = document.createElement('div'); row.className = 'row';
        var input = document.createElement('input'); input.type = 'password'; input.inputMode = 'numeric'; input.maxLength = 8; input.placeholder = 'PIN';
        var go = plate('OK', true);
        go.onclick = function () { ctl({ t: 'pin', pin: input.value }); cover('Connecting…', '', { spin: true }); };
        input.onkeydown = function (e) { if (e.key === 'Enter') go.onclick(); };
        row.append(input, go); f.append(row);
        setTimeout(function () { input.focus(); }, 30);
      });
    } else if (ev.t === 'error') {
      var why = /^(create|offer|start|punch|init)$/.test(ev.step)
        ? 'Couldn\'t reach your console over the internet. Check it\'s on or in rest mode with Remote Play on, and in Settings > System > Power Saving > Features Available in Rest Mode, "Stay Connected to the Internet" and "Enable Turning On PS5 from Network" are on.'
        : ev.step === 'signin' ? 'Your PC\'s PlayStation sign-in ran out. Sign in again on the PC.'
        : ev.step === 'bridge' ? 'The PC app is missing a file. Download it again.'
        : ev.step === 'link' ? 'That console isn\'t linked to your PC yet. Find it on the home network again.'
        : 'Couldn\'t start the stream (' + ev.step + ').';
      end(null, why);
    } else if (ev.t === 'quit') {
      var text = ev.detail || ev.reason || '';
      if (/in.?use/i.test(text)) text = 'Someone else is already using Remote Play on this console.';
      else if (/crash|network|timeout/i.test(text)) text = 'The connection to your console dropped.';
      else if (!ev.error) text = 'The console ended the session.';
      end(null, text);
    } else if (ev.t === 'stopped' && !S.ended) {
      end(null, S.started ? 'The stream stopped.' : 'Couldn\'t start the stream. Check your console is on and Remote Play is switched on.');
    }
  }

  /* ---- video */
  var canvas = $('screen');
  var g = canvas.getContext('2d', { alpha: false, desynchronized: true });
  var V = { dec: null, parts: [], waitKey: true, ts: 0, codec: '' };

  function codecFrom(buf) {
    for (var i = 0; i + 4 < buf.length; i++) {
      if (buf[i] === 0 && buf[i + 1] === 0 && buf[i + 2] === 1 && (buf[i + 3] & 0x1f) === 7) {
        var hex = function (n) { return ('0' + n.toString(16)).slice(-2); };
        return 'avc1.' + hex(buf[i + 4]) + hex(buf[i + 5]) + hex(buf[i + 6]);
      }
    }
    return '';
  }

  function resetVideo() {
    if (V.dec) { try { V.dec.close(); } catch (e) { /* closed */ } }
    V.dec = null;
    V.waitKey = true;
    V.parts = [];
  }

  function makeDecoder(codec) {
    V.codec = codec;
    V.dec = new VideoDecoder({
      output: function (frame) {
        if (canvas.width !== frame.displayWidth || canvas.height !== frame.displayHeight) { canvas.width = frame.displayWidth; canvas.height = frame.displayHeight; }
        g.drawImage(frame, 0, 0, canvas.width, canvas.height);
        frame.close();
        if (S && !S.started) { S.started = true; uncover(); showLockHint(); tickTime(); }
      },
      error: function () { resetVideo(); ctl({ t: 'idr' }); }
    });
    V.dec.configure({ codec: codec, optimizeForLatency: true, hardwareAcceleration: 'no-preference', avc: { format: 'annexb' } });
  }

  function onVideo(data) {
    var u8 = new Uint8Array(data);
    var flags = u8[0], piece = u8[1];
    if (piece & 1) V.parts = [];
    V.parts.push(u8.subarray(2));
    if (!(piece & 2)) return;
    var size = 0;
    V.parts.forEach(function (p) { size += p.length; });
    var frame = new Uint8Array(size), at = 0;
    V.parts.forEach(function (p) { frame.set(p, at); at += p.length; });
    V.parts = [];
    var key = (flags & 2) !== 0;
    if (V.waitKey && !key) return;
    if (!V.dec || V.dec.state === 'closed') {
      var codec = codecFrom(frame);
      if (!codec) return;
      try { makeDecoder(codec); } catch (e) { try { makeDecoder('avc1.640028'); } catch (x) { return end(null, 'This browser can\'t decode the stream.'); } }
    }
    if (V.dec.decodeQueueSize > 8) { resetVideo(); ctl({ t: 'idr' }); return; }
    V.waitKey = false;
    V.ts += 16667;
    try { V.dec.decode(new EncodedVideoChunk({ type: key ? 'key' : 'delta', timestamp: V.ts, data: frame })); }
    catch (e) { resetVideo(); ctl({ t: 'idr' }); }
  }

  /* ---- sound */
  var A = { dec: null, ts: 0, next: 0, frame: 480, rate: 48000 };
  function setupAudio(h) {
    if (!S.audio || !('AudioDecoder' in window)) return;
    if (A.dec) { try { A.dec.close(); } catch (e) { /* closed */ } }
    A.rate = h.rate || 48000; A.frame = h.frame || 480; A.ts = 0; A.next = 0;
    A.dec = new AudioDecoder({
      output: function (data) {
        var ctx = S && S.audio;
        if (!ctx) return data.close();
        var buf = ctx.createBuffer(data.numberOfChannels, data.numberOfFrames, data.sampleRate);
        for (var c = 0; c < data.numberOfChannels; c++) {
          var plane = new Float32Array(data.numberOfFrames);
          data.copyTo(plane, { planeIndex: c, format: 'f32-planar' });
          buf.copyToChannel(plane, c);
        }
        data.close();
        var now = ctx.currentTime;
        // Small buffer for smooth sound; if it falls behind or piles up, start fresh.
        if (A.next < now + 0.02 || A.next > now + 0.25) A.next = now + 0.06;
        var src = ctx.createBufferSource();
        src.buffer = buf;
        src.connect(ctx.destination);
        src.start(A.next);
        A.next += buf.duration;
      },
      error: function () { A.dec = null; }
    });
    try { A.dec.configure({ codec: 'opus', sampleRate: A.rate, numberOfChannels: h.channels || 2 }); } catch (e) { A.dec = null; }
    if (S.audio.state === 'suspended') S.audio.resume();
  }
  function onAudio(data) {
    if (!A.dec || A.dec.state !== 'configured') return;
    A.ts += Math.round(A.frame / A.rate * 1e6);
    try { A.dec.decode(new EncodedAudioChunk({ type: 'key', timestamp: A.ts, data: data })); } catch (e) { /* skip */ }
  }

  function rumble(l, r) {
    var pads = navigator.getGamepads ? navigator.getGamepads() : [];
    for (var i = 0; i < pads.length; i++) {
      var p = pads[i];
      if (p && p.vibrationActuator && p.vibrationActuator.playEffect) {
        try { p.vibrationActuator.playEffect('dual-rumble', { duration: 250, strongMagnitude: l / 255, weakMagnitude: r / 255 }); } catch (e) { /* no rumble */ }
      }
    }
  }

  /* ---- input out */
  var lastPacked = '', lastSent = 0;
  function sendInput() {
    var ch = S && S.ch.i;
    if (!ch || ch.readyState !== 'open') return;
    var state = readInput();
    var sig = state.buttons + ',' + state.l2 + ',' + state.r2 + ',' + state.lx + ',' + state.ly + ',' + state.rx + ',' + state.ry;
    var now = performance.now();
    if (sig === lastPacked && now - lastSent < 100) return;
    lastPacked = sig; lastSent = now;
    try { ch.send(packInput(state)); } catch (e) { /* closing */ }
  }

  function playing() { return S && S.started && !S.ended && !$('keys').open; }
  function bound(code) { for (var a in settings.keys) if (settings.keys[a] === code) return true; return false; }

  addEventListener('keydown', function (e) {
    if (!playing()) return;
    if (e.code === 'Escape') return;
    if (bound(e.code)) { e.preventDefault(); pressed.add(e.code); }
  });
  addEventListener('keyup', function (e) { pressed.delete(e.code); });
  addEventListener('blur', function () { pressed.clear(); });
  canvas.addEventListener('mousedown', function (e) {
    if (!playing()) return;
    e.preventDefault();
    if (!document.pointerLockElement && !settings.mouseOff) {
      var lock = canvas.requestPointerLock && canvas.requestPointerLock({ unadjustedMovement: true });
      if (lock && lock.catch) lock.catch(function () { canvas.requestPointerLock(); });
      return;
    }
    pressed.add('Mouse' + e.button);
  });
  addEventListener('mouseup', function (e) { pressed.delete('Mouse' + e.button); });
  canvas.addEventListener('contextmenu', function (e) { e.preventDefault(); });
  addEventListener('mousemove', function (e) {
    if (document.pointerLockElement === canvas) { mouse.dx += e.movementX; mouse.dy += e.movementY; }
    else wake();
  });
  document.addEventListener('pointerlockchange', function () {
    var locked = document.pointerLockElement === canvas;
    $('stage').classList.toggle('is-locked', locked);
    $('lockhint').hidden = true;
    if (locked) $('stage').classList.add('is-quiet');
    else { wake(); pressed.forEach(function (k) { if (/^Mouse/.test(k)) pressed.delete(k); }); }
  });

  var quietTimer = 0;
  function wake() {
    $('stage').classList.remove('is-quiet');
    clearTimeout(quietTimer);
    quietTimer = setTimeout(function () { if (S && S.started) $('stage').classList.add('is-quiet'); }, 2500);
  }
  function showLockHint() {
    if (settings.mouseOff) return;
    $('lockhint').hidden = false;
    setTimeout(function () { $('lockhint').hidden = true; }, 6000);
    wake();
  }

  function tickTime() {
    clearInterval(S.clock);
    if (!S.until) return;
    var el = $('hud-time');
    el.hidden = false;
    var draw = function () {
      var left = Math.max(0, S.until - Date.now());
      var m = Math.floor(left / 60000), s = Math.floor(left / 1000) % 60;
      el.textContent = m + ':' + (s < 10 ? '0' : '') + s + ' left';
      el.classList.toggle('is-warn', left < 120000);
    };
    draw();
    S.clock = setInterval(draw, 1000);
  }

  $('hud-ps').addEventListener('click', function () { ctl({ t: 'home' }); });
  $('hud-full').addEventListener('click', function () {
    if (document.fullscreenElement) return document.exitFullscreen();
    $('stage').requestFullscreen().then(function () {
      if (navigator.keyboard && navigator.keyboard.lock) navigator.keyboard.lock().catch(function () {});
    }).catch(function () {});
  });
  $('hud-leave').addEventListener('click', function () { end('left'); });
  $('cover-leave').addEventListener('click', function () { end('left'); });

  function teardown() {
    if (!S) return;
    clearInterval(S.pinger); clearInterval(S.inputTimer); clearInterval(S.clock); clearInterval(S.beat);
    try { ctl({ t: 'quit' }); } catch (e) { /* closed */ }
    sendSignal({ t: 'leave' });
    setTimeout(function (pc, ws) { try { pc && pc.close(); } catch (e) {} try { ws && ws.close(); } catch (e) {} }, 300, S.pc, S.ws);
    if (S.audio) S.audio.close().catch(function () {});
    if (A.dec) { try { A.dec.close(); } catch (e) {} A.dec = null; }
    resetVideo();
    pressed.clear();
    if (document.pointerLockElement) document.exitPointerLock();
  }

  function end(why, text) {
    if (!S || S.ended) return;
    var leaving = why === 'left';
    teardown();
    S.ended = true;
    if (leaving) return goHome();
    cover(why === 'time' ? 'Time\'s up' : 'Session ended', text || ENDS[why] || ENDS.ended, { done: true });
  }

  function goHome() {
    if (document.fullscreenElement) document.exitFullscreen().catch(function () {});
    S = null;
    $('stage').hidden = true;
    $('home').hidden = false;
    document.querySelector('.bar').hidden = false;
    g.fillRect(0, 0, canvas.width, canvas.height);
  }
  $('cover-leave').addEventListener('click', function () { if (S && S.ended) goHome(); });

  addEventListener('beforeunload', function () { if (S && !S.ended) teardown(); });

  drawHome();
})();
