'use strict';

// Chromebook Services, the device side: pick a PC (or pair a new one with its
// code), then play. Streaming, input and the relay fallback come from CloudLoaf.
// Everything to and from the PC is end-to-end encrypted (secure.js); the relay
// worker in between only ever carries sealed bytes.
(() => {
  const ICE = [{ urls: ['stun:stun.cloudflare.com:3478', 'stun:stun.l.google.com:19302'] }];
  const ART = 'https://cdn.cloudflare.steamstatic.com/steam/apps/';
  const DIRECT_TIMEOUT = 14000; // TURN over TLS can take a few seconds longer than a plain direct link

  const QUALITIES = [
    { id: 'auto', label: 'auto' },
    { id: '1080p60', label: '1080p · 60', h: 1080, fps: 60, kbps: 14000 },
    { id: '1080p30', label: '1080p · 30', h: 1080, fps: 30, kbps: 9000 },
    { id: '720p60', label: '720p · 60', h: 720, fps: 60, kbps: 8000 },
    { id: '720p30', label: '720p · 30', h: 720, fps: 30, kbps: 4500 },
    { id: '480p60', label: '480p · 60', h: 480, fps: 60, kbps: 4000 },
  ];
  const SENSITIVITY = [0.5, 0.75, 1, 1.25, 1.5, 2, 3];

  // KeyboardEvent.code -> PC/AT set 1 scancode (0xE0xx = extended)
  const SCAN = {
    Escape: 0x01, Digit1: 0x02, Digit2: 0x03, Digit3: 0x04, Digit4: 0x05, Digit5: 0x06, Digit6: 0x07,
    Digit7: 0x08, Digit8: 0x09, Digit9: 0x0a, Digit0: 0x0b, Minus: 0x0c, Equal: 0x0d, Backspace: 0x0e,
    Tab: 0x0f, KeyQ: 0x10, KeyW: 0x11, KeyE: 0x12, KeyR: 0x13, KeyT: 0x14, KeyY: 0x15, KeyU: 0x16,
    KeyI: 0x17, KeyO: 0x18, KeyP: 0x19, BracketLeft: 0x1a, BracketRight: 0x1b, Enter: 0x1c,
    ControlLeft: 0x1d, KeyA: 0x1e, KeyS: 0x1f, KeyD: 0x20, KeyF: 0x21, KeyG: 0x22, KeyH: 0x23,
    KeyJ: 0x24, KeyK: 0x25, KeyL: 0x26, Semicolon: 0x27, Quote: 0x28, Backquote: 0x29, ShiftLeft: 0x2a,
    Backslash: 0x2b, KeyZ: 0x2c, KeyX: 0x2d, KeyC: 0x2e, KeyV: 0x2f, KeyB: 0x30, KeyN: 0x31, KeyM: 0x32,
    Comma: 0x33, Period: 0x34, Slash: 0x35, ShiftRight: 0x36, NumpadMultiply: 0x37, AltLeft: 0x38,
    Space: 0x39, CapsLock: 0x3a, F1: 0x3b, F2: 0x3c, F3: 0x3d, F4: 0x3e, F5: 0x3f, F6: 0x40, F7: 0x41,
    F8: 0x42, F9: 0x43, F10: 0x44, NumLock: 0x45, ScrollLock: 0x46, Numpad7: 0x47, Numpad8: 0x48,
    Numpad9: 0x49, NumpadSubtract: 0x4a, Numpad4: 0x4b, Numpad5: 0x4c, Numpad6: 0x4d, NumpadAdd: 0x4e,
    Numpad1: 0x4f, Numpad2: 0x50, Numpad3: 0x51, Numpad0: 0x52, NumpadDecimal: 0x53, IntlBackslash: 0x56,
    F11: 0x57, F12: 0x58, NumpadEnter: 0xe01c, ControlRight: 0xe01d, NumpadDivide: 0xe035,
    PrintScreen: 0xe037, AltRight: 0xe038, Home: 0xe047, ArrowUp: 0xe048, PageUp: 0xe049,
    ArrowLeft: 0xe04b, ArrowRight: 0xe04d, End: 0xe04f, ArrowDown: 0xe050, PageDown: 0xe051,
    Insert: 0xe052, Delete: 0xe053, MetaLeft: 0xe05b, MetaRight: 0xe05c, ContextMenu: 0xe05d,
    // Chromebook top row without Search held
    BrowserBack: 0x3b, BrowserForward: 0x3c, BrowserRefresh: 0x3d, ZoomToggle: 0x3e, LaunchApp1: 0x3f,
  };
  const COMBOS = {
    esc: [0x01],
    'alt+tab': [0x38, 0x0f],
    'alt+enter': [0x38, 0x1c],
    'alt+f4': [0x38, 0x3e],
    win: [0xe05b],
  };

  const $ = (id) => document.getElementById(id);
  const el = {
    home: $('home'), pcs: $('pcs'), pcsBlock: $('pcs-block'), pairForm: $('pair-form'), pairCode: $('pair-code'),
    pairButton: $('pair-button'), pairError: $('pair-error'), homeNote: $('home-note'), back: $('back'), pcName: $('pc-name'),
    retake: $('retake'),
    library: $('library'), status: $('status'), statusText: $('status-text'), grid: $('grid'), libNote: $('lib-note'),
    settings: $('settings'), toggleSettings: $('toggle-settings'), setQuality: $('set-quality'), setConn: $('set-conn'),
    setSens: $('set-sens'), forget: $('forget'), setVolume: $('set-volume'), setVolumeOut: $('set-volume-out'),
    stageVolume: $('stage-volume'), stageVolumeOut: $('stage-volume-out'),
    stage: $('stage'), video: $('video'), canvas: $('canvas'), overlay: $('overlay'), pill: $('pill'),
    now: $('now'), stageMsg: $('stage-msg'), stats: $('stats'), resume: $('resume'), mouseMode: $('mouse-mode'),
    stageQuality: $('stage-quality'), stageSens: $('stage-sens'), reconnect: $('reconnect'), end: $('end'),
    accel: $('accel'), cursor: $('cursor-toggle'), stageScreen: $('stage-screen'),
  };

  const store = {
    get(name, fallback) {
      try {
        const v = localStorage.getItem('cbs.' + name);
        return v === null ? fallback : JSON.parse(v);
      } catch { return fallback; }
    },
    set(name, value) {
      try { localStorage.setItem('cbs.' + name, JSON.stringify(value)); } catch {}
    },
    remove(name) {
      try { localStorage.removeItem('cbs.' + name); } catch {}
    },
  };

  const settings = Object.assign({ quality: 'auto', conn: 'auto', sens: 1, raw: false, localCursor: false, volume: 1 }, store.get('settings', {}));
  let games = [];

  let ws = null;
  let wsOpen = false;
  let wsBackoff = 1000;
  let wsMisses = 0; // relay refused or unreachable this many times in a row
  let hostOnline = false;
  const rpcWaiters = new Map();
  let rpcSeq = 0;

  // ------------------------------------------------------------------ views

  function show(view) {
    el.home.hidden = view !== 'home';
    el.library.hidden = view !== 'library';
    el.stage.hidden = view !== 'stage';
  }

  function fillSelect(select, items, value) {
    select.textContent = '';
    for (const item of items) {
      const o = document.createElement('option');
      o.value = item.value;
      o.textContent = item.label;
      select.appendChild(o);
    }
    select.value = String(value);
  }

  function syncSettingsUi() {
    const q = QUALITIES.map((x) => ({ value: x.id, label: x.label }));
    const s = SENSITIVITY.map((x) => ({ value: String(x), label: 'mouse ' + x + '×' }));
    fillSelect(el.setQuality, q, settings.quality);
    fillSelect(el.stageQuality, q, settings.quality);
    fillSelect(el.setSens, SENSITIVITY.map((x) => ({ value: String(x), label: x + '×' })), settings.sens);
    fillSelect(el.stageSens, s, settings.sens);
    el.setConn.value = settings.conn;
    syncVolumeUi();
  }

  function syncVolumeUi() {
    const pct = Math.round(settings.volume * 100);
    el.setVolume.value = String(pct);
    el.stageVolume.value = String(pct);
    el.setVolumeOut.textContent = pct + '%';
    el.stageVolumeOut.textContent = pct + '%';
  }

  function saveSettings() {
    store.set('settings', settings);
    syncSettingsUi();
  }

  function quality() {
    let q = QUALITIES.find((x) => x.id === settings.quality);
    if (!q || q.id === 'auto') q = QUALITIES[3];
    return { h: q.h, fps: q.fps, kbps: q.kbps };
  }

  // ------------------------------------------------------------------ this device and its PCs

  const SIGNAL = String(document.body.dataset.signal || '').replace(/\/+$/, '');
  const HTTP = SIGNAL.replace(/^ws/, 'http');
  // TURN addresses from the relay Worker, so direct mode also works on networks that block
  // direct links. Kept for 50 minutes; falls back to plain STUN if the Worker can't answer.
  let iceList = null, iceUntil = 0;
  async function getIce() {
    if (iceList && iceUntil > Date.now()) return iceList;
    try {
      const res = await fetch(HTTP + '/v1/ice', { cache: 'no-store' });
      const data = await res.json();
      if (Array.isArray(data.iceServers) && data.iceServers.length) {
        iceList = data.iceServers; iceUntil = Date.now() + 50 * 60000;
        return iceList;
      }
    } catch {}
    return ICE;
  }
  let pcs = store.get('pcs', []);   // [{ id, name, pub, added }]
  let pc = null;                     // the PC this page is using right now
  let deviceKey = null;
  let channel = null;                // the end-to-end channel to that PC
  let takenOver = false;

  function keyStore(mode, work) {
    return new Promise((resolve, reject) => {
      const open = indexedDB.open('cbs-device', 1);
      open.onupgradeneeded = () => open.result.createObjectStore('keys');
      open.onerror = () => reject(open.error);
      open.onsuccess = () => {
        const tx = open.result.transaction('keys', mode);
        const req = work(tx.objectStore('keys'));
        tx.oncomplete = () => resolve(req && req.result);
        tx.onerror = () => reject(tx.error);
      };
    });
  }

  // This browser's own key. The private half can't be read out, even by this page.
  // Since 2026-12-01 a new key is also kept as JWK in localStorage ('cbs.devicejwk'), so a
  // ThomasAI token can carry this device's pairings to another link. Older devices keep their
  // locked key (it can't be copied); they pair once more after moving.
  async function device() {
    if (deviceKey) return deviceKey;
    const saved = store.get('devicejwk', null);
    if (saved && saved.d && saved.x && saved.y) {
      try {
        const privateKey = await crypto.subtle.importKey('jwk', saved, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']);
        deviceKey = { privateKey, publicJwk: { crv: saved.crv, kty: saved.kty, x: saved.x, y: saved.y } };
        return deviceKey;
      } catch {}
    }
    let key = await keyStore('readonly', (os) => os.get('device'));
    if (!key) {
      const pair = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
      const jwk = await crypto.subtle.exportKey('jwk', pair.privateKey);
      store.set('devicejwk', { crv: jwk.crv, kty: jwk.kty, x: jwk.x, y: jwk.y, d: jwk.d });
      key = { privateKey: pair.privateKey, publicJwk: { crv: jwk.crv, kty: jwk.kty, x: jwk.x, y: jwk.y } };
      await keyStore('readwrite', (os) => os.put(key, 'device'));
    }
    deviceKey = key;
    return key;
  }

  function deviceName() {
    const ua = navigator.userAgent;
    if (/CrOS/.test(ua)) return 'Chromebook';
    if (/iPad/.test(ua)) return 'iPad';
    if (/iPhone/.test(ua)) return 'iPhone';
    if (/Android/.test(ua)) return /Mobile/.test(ua) ? 'Android phone' : 'Android tablet';
    if (/Mac OS X/.test(ua)) return 'Mac';
    if (/Windows/.test(ua)) return 'Windows computer';
    if (/Linux/.test(ua)) return 'Linux computer';
    return 'Web browser';
  }

  function savePcs() {
    store.set('pcs', pcs);
    drawPcs();
  }

  function drawPcs() {
    el.pcs.textContent = '';
    el.pcsBlock.hidden = !pcs.length;
    for (const item of pcs.slice().sort((a, b) => (b.used || b.added) - (a.used || a.added))) {
      const row = document.createElement('li');
      const open = document.createElement('button');
      open.type = 'button';
      open.className = 'pc';
      const name = document.createElement('span');
      name.className = 'pc__name';
      name.textContent = item.name;
      const go = document.createElement('span');
      go.className = 'pc__go';
      go.textContent = 'Open';
      open.append(name, go);
      open.addEventListener('click', () => usePc(item));
      row.appendChild(open);
      el.pcs.appendChild(row);
    }
  }

  function homeNote(text) {
    el.homeNote.textContent = text || '';
    el.homeNote.hidden = !text;
  }

  // Opens a device's line to a PC's room and runs one handshake on it. Resolves
  // to { sock, result } with the socket still open, or rejects with a reason.
  function openRoom(hostId, flow, waitForPc) {
    return new Promise((resolve, reject) => {
      const sock = new WebSocket(SIGNAL + '/v1/client?id=' + encodeURIComponent(hostId), ['cbs.v1']);
      sock.binaryType = 'arraybuffer';
      const queue = [];
      let waiter = null;
      let started = false;
      let done = false;
      const fail = (why) => { if (done) return; done = true; try { sock.close(); } catch {} reject(new Error(why)); };
      const giveUp = setTimeout(() => fail(started ? 'timeout' : 'offline'), waitForPc ? 60000 : 12000);
      const next = () => new Promise((res, rej) => {
        if (queue.length) { res(queue.shift()); return; }
        waiter = res;
        setTimeout(() => rej(new Error('timeout')), 10000);
      });
      sock.onmessage = (e) => {
        if (typeof e.data === 'string') {
          let m;
          try { m = JSON.parse(e.data); } catch { return; }
          if (m.t !== 'host') return;
          if (!m.online && !waitForPc && !started) fail('offline');
          if (m.online && !started) {
            started = true;
            flow({ send: (p) => sock.send(p), next }).then((result) => {
              if (done) return;
              done = true;
              clearTimeout(giveUp);
              sock.onmessage = null;
              resolve({ sock, result });
            }, (err) => { clearTimeout(giveUp); fail(err.message); });
          }
          return;
        }
        const read = CBSecure.read(e.data);
        if (read && read.hs) {
          if (waiter) { const w = waiter; waiter = null; w(read.hs); } else queue.push(read.hs);
        }
      };
      sock.onerror = () => fail('network');
      sock.onclose = () => fail(started ? 'timeout' : 'network');
    });
  }

  // Formats the code as it's typed: ABCD-EFGH-JKMN.
  el.pairCode.addEventListener('input', () => {
    const raw = el.pairCode.value.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 12);
    const parts = [raw.slice(0, 4), raw.slice(4, 8), raw.slice(8, 12)].filter(Boolean);
    el.pairCode.value = parts.join('-');
  });

  const PAIR_WORDS = {
    unknown: 'No PC is showing that code. Check it, or press New code on your PC.',
    code: 'That code didn\'t match. Check the letters and try again.',
    busy: 'Too many tries with that code. Press New code on your PC and use the new one.',
    slow: 'Too many tries from this network. Wait a minute, then try again.',
    offline: 'That PC isn\'t connected right now. Check that Chromebook Services is open on it.',
  };

  el.pairForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    const parsed = CBSecure.parseCode(el.pairCode.value);
    if (!parsed) {
      el.pairError.textContent = 'That doesn\'t look like a code. It\'s 12 letters and numbers, like ABCD-EFGH-JKMN.';
      return;
    }
    el.pairButton.disabled = true;
    el.pairError.textContent = 'Connecting...';
    try {
      const res = await fetch(HTTP + '/v1/code/' + parsed.lookup, { cache: 'no-store' });
      if (res.status === 429) throw new Error('slow');
      if (!res.ok) throw new Error('unknown');
      const { id } = await res.json();
      const key = await device();
      const out = await openRoom(id, (io) => CBSecure.devicePair(Object.assign(io, {
        hostId: id, lookup: parsed.lookup, secret: parsed.secret, device: key, name: deviceName(),
      })), false);
      out.sock.close();
      const item = { id, name: out.result.pc.name, pub: out.result.pc.pub, added: Date.now() };
      pcs = pcs.filter((p) => p.id !== id).concat(item);
      savePcs();
      el.pairCode.value = '';
      el.pairError.textContent = '';
      usePc(item);
    } catch (err) {
      el.pairError.textContent = PAIR_WORDS[err.message] || 'Couldn\'t connect. Check your internet and try again.';
    } finally {
      el.pairButton.disabled = false;
    }
  });

  function usePc(item) {
    if (pc && pc.id !== item.id) closeLine();
    pc = item;
    item.used = Date.now();
    store.set('pcs', pcs);
    takenOver = false;
    games = store.get('games.' + item.id, []);
    el.pcName.textContent = item.name;
    homeNote('');
    enterLibrary();
  }

  function closeLine() {
    leaveStage();
    channel = null;
    hostOnline = false;
    hostBoot = null;
    if (ws) { const old = ws; ws = null; try { old.close(); } catch {} }
  }

  function goHome(note) {
    closeLine();
    pc = null;
    drawPcs();
    homeNote(note);
    show('home');
  }

  el.back.addEventListener('click', () => goHome());

  el.forget.addEventListener('click', () => {
    if (!pc || !window.confirm('Forget ' + pc.name + '? You\'ll need a new code from it to connect again.')) return;
    const id = pc.id;
    pcs = pcs.filter((p) => p.id !== id);
    store.remove('games.' + id);
    savePcs();
    goHome();
  });

  el.retake.addEventListener('click', () => {
    takenOver = false;
    el.retake.hidden = true;
    if (!ws) connect();
  });

  // ------------------------------------------------------------------ signaling

  // Seals a message (an object, or input bytes) for the PC and sends it.
  function send(msg) {
    const sock = ws;
    const ch = channel;
    if (!sock || sock.readyState !== WebSocket.OPEN || !ch) return false;
    ch.seal(msg).then((payload) => {
      if (ws === sock && channel === ch && sock.readyState === WebSocket.OPEN) sock.send(payload);
    }, () => {});
    return true;
  }

  function rpc(op, extra) {
    return new Promise((resolve) => {
      const id = ++rpcSeq;
      const timer = setTimeout(() => { rpcWaiters.delete(id); resolve(null); }, 12000);
      rpcWaiters.set(id, (result) => { clearTimeout(timer); resolve(result); });
      if (!send(Object.assign({ t: 'rpc', id, op }, extra || {}))) {
        clearTimeout(timer);
        rpcWaiters.delete(id);
        resolve(null);
      }
    });
  }

  function connect() {
    if (!pc || takenOver) return;
    const target = pc;
    const sock = new WebSocket(SIGNAL + '/v1/client?id=' + encodeURIComponent(target.id), ['cbs.v1']);
    sock.binaryType = 'arraybuffer';
    ws = sock;
    channel = null;
    let pinger = null;
    let shaking = false;
    const queue = [];
    let waiter = null;
    setStatus('connecting');

    const next = () => new Promise((res, rej) => {
      if (queue.length) { res(queue.shift()); return; }
      waiter = res;
      setTimeout(() => rej(new Error('timeout')), 10000);
    });

    async function hello() {
      shaking = true;
      try {
        const key = await device();
        const res = await CBSecure.deviceHello({ send: (p) => sock.send(p), next, hostId: target.id, device: key, pcPub: target.pub });
        if (ws !== sock) return;
        channel = res.channel;
        wsBackoff = 1000;
        if (res.pcName && res.pcName !== target.name) {
          target.name = res.pcName;
          el.pcName.textContent = res.pcName;
          store.set('pcs', pcs);
        }
        setHost(true, false);
      } catch (err) {
        if (ws !== sock) return;
        if (err.message === 'forgotten') {
          pcs = pcs.filter((p) => p.id !== target.id);
          store.set('pcs', pcs);
          goHome(target.name + ' removed this device. Get a new code from it to connect again.');
          return;
        }
        if (err.message === 'impostor') {
          goHome('Stopped for safety: something answered as ' + target.name + ' but couldn\'t prove it. Try again later.');
          return;
        }
        try { sock.close(); } catch {}
      } finally {
        shaking = false;
      }
    }

    sock.onopen = () => {
      wsOpen = true;
      wsMisses = 0;
      pinger = setInterval(() => { if (sock.readyState === WebSocket.OPEN) sock.send('ping'); }, 20000);
    };

    sock.onmessage = async (e) => {
      if (ws !== sock) return;
      if (typeof e.data === 'string') {
        if (e.data === 'pong') return;
        let m;
        try { m = JSON.parse(e.data); } catch { return; }
        if (m.t !== 'host') return;
        if (m.online && !channel && !shaking) hello();
        if (!m.online) {
          // The PC's window restarted or lost its internet: the old channel is gone.
          channel = null;
          setHost(false, false);
        }
        return;
      }
      const read = CBSecure.read(e.data);
      if (!read) return;
      if (read.hs) {
        if (waiter) { const w = waiter; waiter = null; w(read.hs); } else queue.push(read.hs);
        return;
      }
      const ch = channel;
      if (!ch) return;
      const message = await ch.open(read.sealed);
      if (!message || ws !== sock || channel !== ch) return;
      if (message.bytes) { onRelayBundle(message.bytes); return; }
      let m;
      try { m = JSON.parse(message.text); } catch { return; }
      if (m.t === 'taken') {
        takenOver = true;
        channel = null;
        el.retake.hidden = false;
        setStatus('offline', 'in use elsewhere');
        el.libNote.textContent = (m.name || 'Another device') + ' is using ' + target.name + ' now.';
        if (stream) leaveStage();
        show('library');
        return;
      }
      onMessage(m);
    };

    sock.onclose = () => {
      clearInterval(pinger);
      if (ws !== sock) return;
      ws = null;
      if (!wsOpen) wsMisses++;
      wsOpen = false;
      channel = null;
      setHost(false, true);
      if (wsMisses >= 4) {
        // Not a hiccup: this address (or the network) can't reach the relay at all.
        setStatus('offline', 'can\'t reach the relay');
        el.libNote.textContent = 'This page can\'t reach the Chromebook Services relay. Your network may be blocking it. Still trying; you can also open Chromebook Services from another ThomasAI link.';
      }
      if (!pc || takenOver) return;
      if (stream && stream.mode === 'relay') noteStage('connection lost, reconnecting');
      setTimeout(() => { if (!ws && pc === target) connect(); }, wsBackoff);
      wsBackoff = Math.min(wsBackoff * 2, 10000);
    };
  }

  function setStatus(state, text) {
    el.status.dataset.state = state;
    el.statusText.textContent = text || state;
  }

  function setHost(online, socketDown) {
    const was = hostOnline;
    hostOnline = online;
    if (socketDown) setStatus('connecting', 'reconnecting');
    else setStatus(online ? 'online' : 'offline', online ? 'pc online' : 'pc offline');
    el.grid.dataset.offline = String(!online);
    el.libNote.textContent = online || socketDown ? '' : 'Your PC is offline. Open Start Chromebook Services on it and this page will pick it up.';
    if (online && !was) {
      loadGames();
      loadScreens();
      const alive = stream && stream.connected && stream.mode === 'webrtc' && stream.pc && stream.pc.connectionState === 'connected';
      if (current && !alive) restartSoon();
    }
    if (!online && !socketDown && stream) noteStage(switchingScreen ? 'switching screen' : 'pc went offline, waiting for it');
  }

  function onMessage(m) {
    switch (m.t) {
      case 'host': setHost(!!m.online, false); break;
      case 'hostboot': {
        // A different boot id means the PC's streaming page restarted (for
        // example after a screen switch), so any session we had is gone.
        const restarted = hostBoot !== null && m.id !== hostBoot;
        hostBoot = m.id;
        if (!hostOnline) setHost(true, false);
        if (restarted) {
          if (switchingScreen) noteStage('switched, reconnecting');
          switchingScreen = false;
          loadScreens();
          if (current) restartSoon();
        }
        break;
      }
      case 'rpc': {
        const w = rpcWaiters.get(m.id);
        if (w) { rpcWaiters.delete(m.id); w(m.result); }
        break;
      }
      case 'sdp': onOffer(m).catch((e) => failStream('direct connection failed: ' + e.message)); break;
      case 'ice': onIce(m); break;
      case 'relay': onRelayConfig(m); break;
      case 'relayaudio': onRelayAudioConfig(m); break;
      case 'rstat': onRelayStats(m); break;
      case 'error':
        if (stream && stream.sid === m.sid) failStream(m.message || 'the pc reported an error');
        break;
      case 'note':
        if (current) noteStage(m.text || (stream && stream.connected ? 'connected' : ''));
        break;
    }
  }

  // ------------------------------------------------------------------ library

  let switchingScreen = false;
  let hostBoot = null;
  let restartTimer = 0;

  // Several signals can announce the same host restart within a few hundred
  // milliseconds; fold them into a single stream restart.
  function restartSoon() {
    clearTimeout(restartTimer);
    restartTimer = setTimeout(() => restartStream('reconnecting'), 350);
  }

  async function loadScreens() {
    const info = await rpc('screens');
    const list = info && Array.isArray(info.screens) ? info.screens : [];
    el.stageScreen.hidden = list.length < 2;
    if (list.length < 2) return;
    fillSelect(el.stageScreen, list.map((sc) => ({
      value: String(sc.index),
      label: `screen ${sc.index}${sc.primary ? ' (main)' : ''} · ${sc.width}×${sc.height}`,
    })), info.selected);
    const active = list.find((sc) => sc.index === info.selected);
    if (active && active.width) screenSize = { w: active.width, h: active.height };
  }

  el.stageScreen.addEventListener('change', () => {
    const index = Number(el.stageScreen.value);
    if (!index) return;
    switchingScreen = true;
    el.resume.disabled = true;
    noteStage('switching to screen ' + index);
    rpc('screen', { index }).then((ok) => {
      if (!ok) {
        switchingScreen = false;
        noteStage('could not switch screens');
        loadScreens();
      }
    });
  });

  async function loadGames() {
    const list = await rpc('games');
    if (Array.isArray(list)) {
      games = list;
      if (pc) store.set('games.' + pc.id, games);
      renderGames();
    }
  }

  function renderGames() {
    el.grid.textContent = '';
    for (const g of games) {
      const tile = document.createElement('button');
      tile.type = 'button';
      tile.className = 'tile';
      tile.dataset.ready = String(g.ready !== false);
      tile.title = g.name;

      const art = document.createElement('div');
      art.className = 'art';
      const img = document.createElement('img');
      img.alt = '';
      img.loading = 'lazy';
      img.decoding = 'async';
      img.referrerPolicy = 'no-referrer';
      img.src = ART + encodeURIComponent(g.id) + '/library_600x900.jpg';
      img.onerror = () => {
        if (!img.dataset.fallback) {
          img.dataset.fallback = '1';
          img.src = ART + encodeURIComponent(g.id) + '/header.jpg';
        } else {
          img.remove();
          const f = document.createElement('div');
          f.className = 'fallback';
          f.textContent = g.name;
          art.appendChild(f);
        }
      };
      art.appendChild(img);

      const name = document.createElement('div');
      name.className = 'name';
      name.textContent = g.name;

      tile.append(art, name);
      tile.addEventListener('click', () => play({ kind: 'game', id: g.id, name: g.name }));
      el.grid.appendChild(tile);
    }
    if (!games.length && hostOnline) el.libNote.textContent = 'no installed steam games found. desktop and big picture still work.';
  }

  for (const b of document.querySelectorAll('[data-play]')) {
    b.addEventListener('click', () => {
      const kind = b.dataset.play;
      play({ kind, name: kind === 'bigpicture' ? 'Steam Big Picture' : 'Desktop' });
    });
  }

  el.toggleSettings.addEventListener('click', () => {
    el.settings.hidden = !el.settings.hidden;
    el.toggleSettings.setAttribute('aria-expanded', String(!el.settings.hidden));
  });

  el.setQuality.addEventListener('change', () => { settings.quality = el.setQuality.value; saveSettings(); });
  el.setConn.addEventListener('change', () => { settings.conn = el.setConn.value; saveSettings(); });
  el.setSens.addEventListener('change', () => { settings.sens = Number(el.setSens.value); saveSettings(); });

  function enterLibrary() {
    show('library');
    syncSettingsUi();
    renderGames();
    el.retake.hidden = !takenOver;
    if (!ws && !takenOver) connect();
  }

  // ------------------------------------------------------------------ stage

  let stream = null;
  let current = null;
  let mouseMode = 'game';
  let captured = false;
  let audioCtx = null;
  let sink = null;
  let sinkLoading = null;
  let remoteAudio = null;
  let volumeGain = null;

  // Media elements cap at 100%, so audio goes through Web Audio: a gain stage
  // for the volume multiplier, then a limiter so boosted peaks don't clip.
  function ensureAudio() {
    try {
      if (!audioCtx) {
        audioCtx = new AudioContext({ sampleRate: 48000, latencyHint: 'interactive' });
        volumeGain = audioCtx.createGain();
        volumeGain.gain.value = settings.volume;
        const limiter = audioCtx.createDynamicsCompressor();
        limiter.threshold.value = -2;
        limiter.knee.value = 2;
        limiter.ratio.value = 20;
        limiter.attack.value = 0.002;
        limiter.release.value = 0.08;
        volumeGain.connect(limiter);
        limiter.connect(audioCtx.destination);
        sinkLoading = audioCtx.audioWorklet.addModule('audio-worklet.js').then(() => {
          sink = new AudioWorkletNode(audioCtx, 'cbs-sink', { outputChannelCount: [2] });
          sink.connect(volumeGain);
        }).catch(() => {});
      }
      if (audioCtx.state === 'suspended') audioCtx.resume().catch(() => {});
    } catch {}
    if (!remoteAudio) {
      remoteAudio = new Audio();
      remoteAudio.autoplay = true;
    }
    remoteAudio.play().catch(() => {});
  }

  async function play(target) {
    if (!hostOnline) return;
    ensureAudio();
    current = target;
    mouseMode = target.kind === 'desktop' ? 'desktop' : 'game';
    el.now.textContent = target.name;
    show('stage');
    setCaptured(false);
    loadScreens();
    el.stage.requestFullscreen({ navigationUI: 'hide' }).catch(() => {});
    updateMouseButton();
    noteStage(target.kind === 'game' ? 'starting ' + target.name : 'connecting');
    if (target.kind === 'game') rpc('launch', { app: target.id });
    else if (target.kind === 'bigpicture') rpc('bigpicture');
    startStream();
  }

  function noteStage(text) {
    el.stageMsg.textContent = text;
  }

  function leaveStage() {
    stopStream();
    setCaptured(false);
    if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
    current = null;
  }

  el.end.addEventListener('click', () => {
    leaveStage();
    enterLibrary();
  });

  el.reconnect.addEventListener('click', () => {
    ensureAudio();
    restartStream('reconnecting');
  });

  el.resume.addEventListener('click', () => resume());

  el.mouseMode.addEventListener('click', () => {
    mouseMode = mouseMode === 'game' ? 'desktop' : 'game';
    updateMouseButton();
  });

  el.stageQuality.addEventListener('change', () => {
    settings.quality = el.stageQuality.value;
    saveSettings();
    if (stream) send({ t: 'quality', sid: stream.sid, q: quality() });
  });

  el.stageSens.addEventListener('change', () => {
    settings.sens = Number(el.stageSens.value);
    saveSettings();
  });

  for (const b of document.querySelectorAll('[data-keys]')) {
    b.addEventListener('click', () => {
      const scans = COMBOS[b.dataset.keys];
      const parts = [];
      for (const s of scans) parts.push(keyPacket(s, true));
      for (const s of scans.slice().reverse()) parts.push(keyPacket(s, false));
      for (const p of parts) input.parts.push(p);
      flushInput();
    });
  }

  function updateMouseButton() {
    el.mouseMode.textContent = 'mouse: ' + mouseMode;
    el.stage.dataset.mouse = mouseMode;
    el.accel.textContent = settings.raw ? 'movement: raw' : 'movement: smooth';
    el.cursor.textContent = settings.localCursor ? 'cursor: shown' : 'cursor: hidden';
    el.stage.dataset.localCursor = String(!!settings.localCursor);
  }

  el.accel.addEventListener('click', () => {
    settings.raw = !settings.raw;
    saveSettings();
    updateMouseButton();
    if (document.pointerLockElement === el.stage) {
      document.exitPointerLock();
      requestLock();
    }
  });

  el.cursor.addEventListener('click', () => {
    settings.localCursor = !settings.localCursor;
    saveSettings();
    updateMouseButton();
  });

  function resume() {
    ensureAudio();
    const wantLock = mouseMode === 'game';
    const fs = document.fullscreenElement ? Promise.resolve() : el.stage.requestFullscreen({ navigationUI: 'hide' });
    const lock = wantLock ? requestLock() : Promise.resolve();
    fs.catch(() => {});
    fs.then(() => navigator.keyboard && navigator.keyboard.lock().catch(() => {})).catch(() => {});
    lock.catch(() => {});
    setCaptured(true);
  }

  function requestLock() {
    try {
      const p = settings.raw ? el.stage.requestPointerLock({ unadjustedMovement: true }) : el.stage.requestPointerLock();
      if (p && p.catch) {
        return p.catch(() => {
          const q = el.stage.requestPointerLock();
          return q && q.catch ? q.catch(() => {}) : undefined;
        });
      }
    } catch {}
    return Promise.resolve();
  }

  function setCaptured(on) {
    if (!on && captured) releaseAll();
    captured = on;
    el.stage.dataset.captured = String(on);
    el.overlay.hidden = on;
    updatePill();
    if (!on && document.pointerLockElement) document.exitPointerLock();
  }

  function updatePill() {
    el.pill.hidden = !(captured && mouseMode === 'game' && document.pointerLockElement !== el.stage);
  }

  document.addEventListener('fullscreenchange', () => {
    if (!document.fullscreenElement && captured) setCaptured(false);
    if (!document.fullscreenElement && navigator.keyboard) navigator.keyboard.unlock();
  });

  document.addEventListener('pointerlockchange', () => {
    if (document.pointerLockElement !== el.stage) releaseButtons();
    updatePill();
  });

  window.addEventListener('blur', () => { if (captured) setCaptured(false); });
  document.addEventListener('visibilitychange', () => { if (document.hidden && captured) setCaptured(false); });

  // ------------------------------------------------------------------ input

  const input = { parts: [], dx: 0, dy: 0, fx: 0, fy: 0, abs: null, lastAbs: null, wheelY: 0, wheelX: 0, timer: 0, buttons: new Set(), keys: new Set(), lastButtonAt: 0 };
  const ALT_SCANS = [0x38, 0xe038];
  // On a Chromebook, alt+click IS the right-click gesture, so the alt key must
  // not be forwarded with it - games read a held alt as free-look or a menu.
  let altGesture = false;
  let screenSize = { w: 1920, h: 1080 };

  function sendRelative(s, dx, dy) {
    if (!dx && !dy) return;
    if (s) {
      s.moveX += dx;
      s.moveY += dy;
      if (sendMove(s, false)) return;
      // falling back to the reliable channel: take this motion back out of the
      // running total, or the next fast packet would apply it a second time
      s.moveX -= dx;
      s.moveY -= dy;
    }
    input.dx += dx;
    input.dy += dy;
    scheduleInput();
  }

  function keyPacket(scan, down) {
    const b = new Uint8Array(4);
    b[0] = 5; b[1] = scan & 0xff; b[2] = (scan >> 8) & 0xff; b[3] = down ? 1 : 0;
    return b;
  }

  function takePending() {
    while (input.dx !== 0 || input.dy !== 0) {
      const dx = Math.max(-32768, Math.min(32767, input.dx));
      const dy = Math.max(-32768, Math.min(32767, input.dy));
      input.dx -= dx;
      input.dy -= dy;
      const b = new Uint8Array(5);
      const v = new DataView(b.buffer);
      b[0] = 1; v.setInt16(1, dx, true); v.setInt16(3, dy, true);
      input.parts.push(b);
    }
    if (input.abs) {
      const b = new Uint8Array(5);
      const v = new DataView(b.buffer);
      b[0] = 2; v.setUint16(1, input.abs[0], true); v.setUint16(3, input.abs[1], true);
      input.parts.push(b);
      input.abs = null;
    }
    const wy = Math.trunc(input.wheelY), wx = Math.trunc(input.wheelX);
    if (wy || wx) {
      input.wheelY -= wy;
      input.wheelX -= wx;
      const b = new Uint8Array(5);
      const v = new DataView(b.buffer);
      b[0] = 4;
      v.setInt16(1, Math.max(-32768, Math.min(32767, wy)), true);
      v.setInt16(3, Math.max(-32768, Math.min(32767, wx)), true);
      input.parts.push(b);
    }
  }

  function flushInput() {
    clearTimeout(input.timer);
    input.timer = 0;
    takePending();
    if (!input.parts.length) return;
    let size = 0;
    for (const p of input.parts) size += p.length;
    const out = new Uint8Array(size);
    let o = 0;
    for (const p of input.parts) { out.set(p, o); o += p.length; }
    input.parts = [];
    sendInput(out);
  }

  function scheduleInput() {
    const relay = stream && stream.mode === 'relay';
    if (relay) {
      if (!input.timer) input.timer = setTimeout(flushInput, 16);
      return;
    }
    if (input.micro) return;
    input.micro = true;
    queueMicrotask(() => { input.micro = false; flushInput(); });
  }

  // Unreliable motion channel: relative motion is sent as running totals and
  // the pointer position as "latest wins", so nothing ever waits on a resend.
  // Returns true when the caller can treat the motion as handled.
  function sendMove(s, absolute) {
    if (!s || !s.move || s.move.readyState !== 'open') return false;
    // The fast channel is backed up. A relative packet carries a running total, so
    // it can simply be dropped and folded into the next one that gets through;
    // handing it to the reliable channel instead would park it behind everything
    // queued there, which is what makes the pointer drag. An absolute position has
    // no running total to carry it, so it still has to take the reliable route.
    if (s.move.bufferedAmount > 8192) {
      if (absolute) return false;
      retryMove(s);
      return true;
    }
    const b = new Uint8Array(13);
    const v = new DataView(b.buffer);
    if (absolute) {
      b[0] = 8;
      v.setUint32(1, ++s.absSeq, true);
      v.setUint16(5, s.absX, true);
      v.setUint16(7, s.absY, true);
    } else {
      b[0] = 7;
      v.setUint32(1, ++s.moveSeq, true);
      v.setInt32(5, s.moveX, true);
      v.setInt32(9, s.moveY, true);
    }
    try { s.move.send(b); } catch {}
    s.moveSent = { x: s.moveX, y: s.moveY };
    // repeat the final state shortly after motion stops in case it was dropped
    clearTimeout(s.moveSync);
    s.moveSync = setTimeout(() => {
      if (stream !== s || !s.move || s.move.readyState !== 'open' || s.move.bufferedAmount > 8192) return;
      const again = b.slice();
      new DataView(again.buffer).setUint32(1, absolute ? ++s.absSeq : ++s.moveSeq, true);
      try { s.move.send(again); } catch {}
    }, 40);
    return true;
  }

  // Motion folded in while the fast channel was busy still has to reach the PC even
  // if the pointer never moves again, so keep coming back until the running total
  // that was actually delivered matches the one we are holding.
  function retryMove(s) {
    clearTimeout(s.moveSync);
    s.moveSync = setTimeout(() => {
      if (stream !== s || !s.move || s.move.readyState !== 'open') return;
      if (s.move.bufferedAmount > 8192) { retryMove(s); return; }
      const sent = s.moveSent;
      if (sent && sent.x === s.moveX && sent.y === s.moveY) return;
      sendMove(s, false);
    }, 40);
  }

  function pushEvent(packet) {
    takePending();
    input.parts.push(packet);
    flushInput();
  }

  function sendInput(bytes) {
    if (!stream) return;
    if (stream.dc && stream.dc.readyState === 'open') {
      try { stream.dc.send(bytes); } catch {}
    } else if (stream.mode === 'relay') {
      send(bytes);
    }
  }

  function releaseButtons() {
    for (const b of input.buttons) {
      input.parts.push(new Uint8Array([3, b, 0]));
    }
    input.buttons.clear();
    flushInput();
  }

  function releaseAll() {
    input.dx = input.dy = 0;
    input.abs = null;
    input.lastAbs = null;
    input.buttons.clear();
    input.keys.clear();
    input.parts.push(new Uint8Array([6]));
    flushInput();
  }

  function contentRect() {
    const onCanvas = !el.canvas.hidden;
    const vw = onCanvas ? (stream && stream.frameW) : el.video.videoWidth;
    const vh = onCanvas ? (stream && stream.frameH) : el.video.videoHeight;
    const r = el.stage.getBoundingClientRect();
    if (!vw || !vh) return r;
    const scale = Math.min(r.width / vw, r.height / vh);
    const w = vw * scale;
    const h = vh * scale;
    return { left: r.left + (r.width - w) / 2, top: r.top + (r.height - h) / 2, width: w, height: h };
  }

  const moveEvent = 'onpointerrawupdate' in window ? 'pointerrawupdate' : 'pointermove';

  document.addEventListener(moveEvent, (e) => {
    if (!captured || el.stage.hidden) return;
    const s = stream;
    // A second finger landing or lifting on a touchpad reports one huge jump;
    // drop those instead of flicking the view across the screen.
    if (performance.now() - input.lastButtonAt < 80 && (Math.abs(e.movementX) > 200 || Math.abs(e.movementY) > 200)) return;
    if (document.pointerLockElement === el.stage) {
      input.fx += e.movementX * settings.sens;
      input.fy += e.movementY * settings.sens;
      const dx = Math.trunc(input.fx), dy = Math.trunc(input.fy);
      input.fx -= dx;
      input.fy -= dy;
      sendRelative(s, dx, dy);
    } else if (mouseMode === 'desktop') {
      const r = contentRect();
      const x = Math.round(Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)) * 65535);
      const y = Math.round(Math.max(0, Math.min(1, (e.clientY - r.top) / r.height)) * 65535);
      const previous = input.lastAbs;
      const dragging = input.buttons.size > 0 && previous;
      input.lastAbs = [x, y];
      if (dragging) {
        // Apps that drag by recentring the cursor (Roblox Studio's camera,
        // Blender, CAD tools) fight absolute positions, so while a button is
        // held send how far the pointer moved instead of where it now is.
        input.fx += ((x - previous[0]) / 65535) * screenSize.w;
        input.fy += ((y - previous[1]) / 65535) * screenSize.h;
        const dx = Math.trunc(input.fx), dy = Math.trunc(input.fy);
        input.fx -= dx;
        input.fy -= dy;
        sendRelative(s, dx, dy);
        return;
      }
      if (s) {
        s.absX = x;
        s.absY = y;
        if (sendMove(s, true)) return;
      }
      input.abs = [x, y];
      scheduleInput();
    }
  });

  el.stage.addEventListener('mousedown', (e) => {
    if (!captured) return;
    e.preventDefault();
    if (mouseMode === 'game' && document.pointerLockElement !== el.stage) {
      requestLock();
      return;
    }
    if (e.button > 4) return;
    input.lastButtonAt = performance.now();
    if (e.button === 2 && (e.altKey || ALT_SCANS.some((scan) => input.keys.has(scan)))) {
      altGesture = true;
      for (const scan of ALT_SCANS) {
        if (input.keys.delete(scan)) input.parts.push(keyPacket(scan, false));
      }
    }
    if (mouseMode === 'desktop') {
      const r = contentRect();
      const x = Math.max(0, Math.min(1, (e.clientX - r.left) / r.width));
      const y = Math.max(0, Math.min(1, (e.clientY - r.top) / r.height));
      input.abs = [Math.round(x * 65535), Math.round(y * 65535)];
    }
    input.buttons.add(e.button);
    pushEvent(new Uint8Array([3, e.button, 1]));
  });

  document.addEventListener('mouseup', (e) => {
    input.lastButtonAt = performance.now();
    if (!input.buttons.has(e.button)) return;
    e.preventDefault();
    input.buttons.delete(e.button);
    pushEvent(new Uint8Array([3, e.button, 0]));
  });

  el.stage.addEventListener('wheel', (e) => {
    if (!captured) return;
    e.preventDefault();
    let dy = e.deltaY, dx = e.deltaX;
    if (e.deltaMode === 1) { dy *= 40; dx *= 40; }
    else if (e.deltaMode === 2) { dy *= 800; dx *= 800; }
    input.wheelY += -dy * 1.2;
    input.wheelX += dx * 1.2;
    scheduleInput();
  }, { passive: false });

  el.stage.addEventListener('contextmenu', (e) => e.preventDefault());
  el.stage.addEventListener('auxclick', (e) => e.preventDefault());

  function onKey(e, down) {
    if (el.stage.hidden || !captured) return;
    const scan = SCAN[e.code];
    e.preventDefault();
    e.stopPropagation();
    if (!scan) return;
    const isAlt = ALT_SCANS.indexOf(scan) >= 0;
    if (isAlt && !down) altGesture = false;
    if (isAlt && down && altGesture) return;
    if ((e.code === 'MetaLeft' || e.code === 'MetaRight') && mouseMode === 'game') return;
    if (down) input.keys.add(scan);
    else if (!input.keys.delete(scan)) return;
    pushEvent(keyPacket(scan, down));
  }

  window.addEventListener('keydown', (e) => onKey(e, true), true);
  window.addEventListener('keyup', (e) => onKey(e, false), true);

  // ------------------------------------------------------------------ streaming

  function newSid() {
    const a = new Uint8Array(6);
    crypto.getRandomValues(a);
    return Array.from(a, (x) => x.toString(16).padStart(2, '0')).join('');
  }

  function startStream(forceMode, retried) {
    stopStream();
    const mode = forceMode || (settings.conn === 'relay' ? 'relay' : 'webrtc');
    const s = {
      sid: newSid(), mode, pendingIce: [], connected: false, startedAt: performance.now(), timers: [], retried: !!retried,
      moveSeq: 0, moveX: 0, moveY: 0, absSeq: 0, absX: 0, absY: 0, frameW: 0, frameH: 0,
    };
    stream = s;
    el.resume.disabled = true;
    el.stats.textContent = '';
    // Relay hands us decoded frames to place ourselves, so it needs the canvas.
    // Direct video is presented by the browser off the main thread.
    showSurface(mode === 'relay');
    const go = (ice) => {
      if (stream !== s) return;
      s.ice = ice;
      if (!send({ t: 'start', sid: s.sid, mode, q: quality(), ice: mode === 'webrtc' ? ice : undefined })) {
        noteStage('waiting for connection');
      }
    };
    if (mode === 'webrtc') getIce().then(go, () => go(ICE));
    else go(null);
    if (mode === 'webrtc') {
      s.timers.push(setTimeout(() => {
        if (stream !== s || s.connected) return;
        if (settings.conn === 'auto') {
          noteStage('direct connection blocked on this network, using relay');
          startStream('relay');
        } else {
          noteStage('direct connection is taking a while');
        }
      }, DIRECT_TIMEOUT));
    } else {
      s.timers.push(setTimeout(() => {
        if (stream === s && !s.connected) noteStage('the pc is not sending video yet');
      }, 12000));
    }
    s.timers.push(setInterval(() => updateStats(s), 1000));
    s.timers.push(setInterval(() => {
      if (stream === s && s.connected) send({ t: 'cstat', sid: s.sid, text: el.stats.textContent + (s.health ? ' | ' + s.health : '') });
    }, 5000));
  }

  function restartStream(note) {
    if (!current) return;
    noteStage(note || 'reconnecting');
    startStream();
  }

  function stopStream() {
    const s = stream;
    if (!s) return;
    stream = null;
    send({ t: 'stop', sid: s.sid });
    s.timers.forEach((t) => { clearTimeout(t); clearInterval(t); });
    clearTimeout(s.moveSync);
    if (s.audioSource) { try { s.audioSource.disconnect(); } catch {} }
    if (s.pc) { try { s.pc.close(); } catch {} }
    if (s.relay) closeRelay(s.relay);
    el.video.srcObject = null;
    if (remoteAudio) remoteAudio.srcObject = null;
  }

  function showSurface(canvas) {
    el.video.hidden = canvas;
    el.canvas.hidden = !canvas;
    surfaceDirty = true;
  }

  function markConnected(s) {
    if (stream !== s || s.connected) return;
    s.connected = true;
    el.resume.disabled = false;
    noteStage(s.mode === 'relay' ? 'connected through relay' : 'connected directly');
    if (!captured) el.resume.focus();
  }

  function failStream(message) {
    const s = stream;
    noteStage(message);
    if (!s || settings.conn !== 'auto' || s.mode !== 'webrtc') return;
    if (s.connected && !s.retried) {
      // direct worked on this network a moment ago, so try it again first
      noteStage(message + ', reconnecting');
      startStream('webrtc', true);
    } else {
      noteStage(message + ', trying relay');
      startStream('relay');
    }
  }

  // ---- direct (WebRTC)

  function stereo(sdp) {
    const m = sdp.match(/a=rtpmap:(\d+) opus\/48000/i);
    if (!m) return sdp;
    return sdp.replace(new RegExp('a=fmtp:' + m[1] + ' ([^\\r\\n]*)'), (line, params) =>
      params.includes('stereo=') ? line : `a=fmtp:${m[1]} ${params};stereo=1;sprop-stereo=1`);
  }

  async function onOffer(m) {
    const s = stream;
    if (!s || s.sid !== m.sid || s.mode !== 'webrtc') return;
    const pc = new RTCPeerConnection({ iceServers: s.ice || ICE, bundlePolicy: 'max-bundle' });
    s.pc = pc;

    pc.ontrack = (e) => {
      try { e.receiver.jitterBufferTarget = 0; } catch {}
      try { e.receiver.playoutDelayHint = 0; } catch {}
      // Decode, scale and present on the video element so all of it stays off the
      // main thread: the same thread has to deliver pointer motion, and drawing
      // every decoded frame into a 2D canvas starves it.
      if (e.track.kind === 'video') {
        renderTrackToVideo(s, e.track);
      } else if (remoteAudio) {
        playRemoteAudio(s, e.track);
      }
    };
    pc.ondatachannel = (e) => {
      e.channel.binaryType = 'arraybuffer';
      if (e.channel.label === 'move') s.move = e.channel;
      else s.dc = e.channel;
    };
    pc.onicecandidate = (e) => {
      if (e.candidate) send({ t: 'ice', sid: s.sid, c: e.candidate.toJSON() });
    };
    pc.onconnectionstatechange = () => {
      if (stream !== s) return;
      const state = pc.connectionState;
      if (state === 'failed') {
        failStream('direct connection dropped');
      } else if (state === 'disconnected') {
        noteStage('connection unstable');
        s.timers.push(setTimeout(() => {
          if (stream === s && pc.connectionState !== 'connected') failStream('direct connection lost');
        }, 5000));
      } else if (state === 'connected' && s.connected) {
        noteStage('connected directly');
      }
    };

    await pc.setRemoteDescription({ type: 'offer', sdp: stereo(m.sdp) });
    for (const c of s.pendingIce.splice(0)) await pc.addIceCandidate(c).catch(() => {});
    const answer = await pc.createAnswer();
    try {
      await pc.setLocalDescription({ type: 'answer', sdp: stereo(answer.sdp) });
    } catch {
      await pc.setLocalDescription(answer);
    }
    send({ t: 'sdp', sid: s.sid, sdp: pc.localDescription.sdp });
  }

  function playRemoteAudio(s, track) {
    const media = new MediaStream([track]);
    remoteAudio.srcObject = media;
    if (audioCtx && volumeGain) {
      // Chrome only pulls a remote WebRTC track into Web Audio while a media
      // element is also playing it, so keep the element running but muted.
      remoteAudio.muted = true;
      try {
        if (s.audioSource) s.audioSource.disconnect();
        s.audioSource = audioCtx.createMediaStreamSource(media);
        s.audioSource.connect(volumeGain);
      } catch {
        remoteAudio.muted = false;
      }
    } else {
      remoteAudio.muted = false;
      remoteAudio.volume = Math.min(1, settings.volume);
    }
    remoteAudio.play().catch(() => {});
  }

  function setVolume(pct) {
    settings.volume = Math.max(0, Math.min(4, Number(pct) / 100));
    store.set('settings', settings);
    syncVolumeUi();
    if (volumeGain) volumeGain.gain.setTargetAtTime(settings.volume, audioCtx.currentTime, 0.02);
    if (remoteAudio && !remoteAudio.muted) remoteAudio.volume = Math.min(1, settings.volume);
  }

  el.setVolume.addEventListener('input', () => setVolume(el.setVolume.value));
  el.stageVolume.addEventListener('input', () => setVolume(el.stageVolume.value));

  function renderTrackToVideo(s, track) {
    showSurface(false);
    el.video.srcObject = new MediaStream([track]);
    el.video.play().catch(() => {});
    const onFrame = () => markConnected(s);
    if (el.video.requestVideoFrameCallback) el.video.requestVideoFrameCallback(onFrame);
    else el.video.addEventListener('loadeddata', onFrame, { once: true });
  }

  function onIce(m) {
    const s = stream;
    if (!s || s.sid !== m.sid) return;
    if (s.pc && s.pc.remoteDescription) s.pc.addIceCandidate(m.c).catch(() => {});
    else s.pendingIce.push(m.c);
  }

  // ---- relay (WebCodecs over the signaling socket)

  function onRelayConfig(m) {
    const s = stream;
    if (!s || s.sid !== m.sid || s.mode !== 'relay') return;
    if (!s.relay) {
      s.relay = { frames: 0, bytes: 0, lastSeq: 0, ackedSeq: 0, waitKey: true, codec: null, decoder: null, pending: null, raf: 0, stats: null };
      s.timers.push(setInterval(() => {
        const r = s.relay;
        if (stream !== s || !r || r.lastSeq === r.ackedSeq) return;
        r.ackedSeq = r.lastSeq;
        send({ t: 'ack', sid: s.sid, seq: r.lastSeq });
      }, 100));
    }
    const r = s.relay;
    if (r.codec !== m.codec || !r.decoder || r.decoder.state === 'closed') {
      r.codec = m.codec;
      makeDecoder(s);
    }
    noteStage('connecting through relay');
  }

  function makeDecoder(s) {
    const r = s.relay;
    if (r.decoder && r.decoder.state !== 'closed') { try { r.decoder.close(); } catch {} }
    r.waitKey = true;
    r.decoder = new VideoDecoder({
      output: (frame) => onRelayFrame(s, frame),
      error: () => {
        if (stream !== s) return;
        setTimeout(() => { if (stream === s) { makeDecoder(s); send({ t: 'key', sid: s.sid }); } }, 50);
      },
    });
    r.decoder.configure({ codec: r.codec, optimizeForLatency: true, hardwareAcceleration: 'no-preference' });
    send({ t: 'key', sid: s.sid });
  }

  function onRelayAudioConfig(m) {
    const s = stream;
    if (!s || s.sid !== m.sid || !s.relay) return;
    const r = s.relay;
    if (r.audio && r.audio.state !== 'closed') { try { r.audio.close(); } catch {} }
    r.audio = new AudioDecoder({
      output: (data) => playRelayAudio(data),
      error: () => {},
    });
    r.audio.configure({ codec: 'opus', sampleRate: m.sampleRate, numberOfChannels: m.channels });
  }

  function playRelayAudio(data) {
    try {
      if (sink) {
        const n = data.numberOfFrames;
        const left = new Float32Array(n);
        const right = new Float32Array(n);
        data.copyTo(left, { planeIndex: 0, format: 'f32-planar' });
        if (data.numberOfChannels > 1) data.copyTo(right, { planeIndex: 1, format: 'f32-planar' });
        else right.set(left);
        sink.port.postMessage([left, right], [left.buffer, right.buffer]);
      }
    } catch {}
    data.close();
  }

  function onRelayBundle(buf) {
    const s = stream;
    if (!s || s.mode !== 'relay' || !s.relay) return;
    const r = s.relay;
    const dv = new DataView(buf);
    if (buf.byteLength < 2 || dv.getUint8(0) !== 0x10) return;
    let count = dv.getUint8(1);
    let o = 2;
    r.bytes += buf.byteLength;
    while (count-- > 0 && o + 5 <= buf.byteLength) {
      const kind = dv.getUint8(o);
      const len = dv.getUint32(o + 1, true);
      const start = o + 5;
      o = start + len;
      if (o > buf.byteLength) break;
      if (kind === 1) {
        const flags = dv.getUint8(start);
        const seq = dv.getUint32(start + 1, true);
        const ts = dv.getFloat64(start + 5, true);
        r.lastSeq = Math.max(r.lastSeq, seq);
        const isKey = (flags & 1) === 1;
        if (!r.decoder || r.decoder.state !== 'configured') continue;
        if (r.waitKey && !isKey) continue;
        if (isKey) r.waitKey = false;
        if (r.decoder.decodeQueueSize > 6) {
          r.waitKey = true;
          send({ t: 'key', sid: s.sid });
          continue;
        }
        try {
          r.decoder.decode(new EncodedVideoChunk({ type: isKey ? 'key' : 'delta', timestamp: ts, data: new Uint8Array(buf, start + 13, len - 13) }));
        } catch {
          r.waitKey = true;
          send({ t: 'key', sid: s.sid });
        }
      } else if (kind === 2) {
        if (!r.audio || r.audio.state !== 'configured') continue;
        const ts = dv.getFloat64(start, true);
        try {
          r.audio.decode(new EncodedAudioChunk({ type: 'key', timestamp: ts, data: new Uint8Array(buf, start + 8, len - 8) }));
        } catch {}
      }
    }
  }

  const ctx2d = el.canvas.getContext('2d', { alpha: false, desynchronized: true });

  function onRelayFrame(s, frame) {
    const r = s.relay;
    if (stream !== s || !r) { frame.close(); return; }
    r.frames++;
    drawFrame(s, frame);
    markConnected(s);
  }

  // The canvas backing store matches the on-screen size so the browser can
  // present it directly (desynchronized) without an extra scaling pass.
  let surfaceW = 0, surfaceH = 0, surfaceDirty = true;
  function measureSurface() { surfaceDirty = true; }
  window.addEventListener('resize', measureSurface);
  document.addEventListener('fullscreenchange', measureSurface);

  function drawFrame(s, frame) {
    const fw = frame.displayWidth, fh = frame.displayHeight;
    if (surfaceDirty || fw !== s.frameW || fh !== s.frameH) {
      const rect = el.stage.getBoundingClientRect();
      const dpr = window.devicePixelRatio || 1;
      surfaceW = Math.max(1, Math.round(rect.width * dpr));
      surfaceH = Math.max(1, Math.round(rect.height * dpr));
      if (el.canvas.width !== surfaceW || el.canvas.height !== surfaceH) {
        el.canvas.width = surfaceW;
        el.canvas.height = surfaceH;
      }
      ctx2d.fillStyle = '#000';
      ctx2d.fillRect(0, 0, surfaceW, surfaceH);
      s.frameW = fw;
      s.frameH = fh;
      const scale = Math.min(surfaceW / fw, surfaceH / fh);
      s.drawW = Math.round(fw * scale);
      s.drawH = Math.round(fh * scale);
      s.drawX = (surfaceW - s.drawW) >> 1;
      s.drawY = (surfaceH - s.drawH) >> 1;
      surfaceDirty = false;
    }
    ctx2d.drawImage(frame, s.drawX, s.drawY, s.drawW, s.drawH);
    frame.close();
  }

  function closeRelay(r) {
    if (r.decoder && r.decoder.state !== 'closed') { try { r.decoder.close(); } catch {} }
    if (r.audio && r.audio.state !== 'closed') { try { r.audio.close(); } catch {} }

  }

  function onRelayStats(m) {
    const s = stream;
    if (s && s.sid === m.sid && s.relay) s.relay.stats = m;
  }

  // ---- stats

  async function updateStats(s) {
    if (stream !== s) return;
    if (s.mode === 'relay') {
      const r = s.relay;
      if (!r) return;
      const mbps = (r.bytes * 8) / 1e6;
      const host = r.stats || {};
      el.stats.textContent = [
        'relay',
        s.frameW ? `${s.frameW}×${s.frameH}` : null,
        `${r.frames} fps`,
        `${mbps.toFixed(1)} Mbps`,
        host.rtt ? `${host.rtt} ms` : null,
      ].filter(Boolean).join(' · ');
      r.frames = 0;
      r.bytes = 0;
      return;
    }
    if (!s.pc) return;
    try {
      const report = await s.pc.getStats();
      let video = null, pair = null, localCandidate = null;
      const byId = new Map();
      report.forEach((x) => byId.set(x.id, x));
      report.forEach((x) => {
        if (x.type === 'inbound-rtp' && x.kind === 'video') video = x;
        if (x.type === 'transport' && x.selectedCandidatePairId) pair = byId.get(x.selectedCandidatePairId);
      });
      if (pair) localCandidate = byId.get(pair.localCandidateId);
      let mbps = 0, buffer = null, decode = null;
      if (video) {
        const p = s.prevStats;
        if (p) {
          mbps = ((video.bytesReceived - p.bytesReceived) * 8) / 1e6 / (((video.timestamp - p.timestamp) || 1000) / 1000);
          const emitted = (video.jitterBufferEmittedCount || 0) - (p.jitterBufferEmittedCount || 0);
          if (emitted > 0) buffer = (1000 * ((video.jitterBufferDelay || 0) - (p.jitterBufferDelay || 0))) / emitted;
          const decoded = (video.framesDecoded || 0) - (p.framesDecoded || 0);
          if (decoded > 0) decode = (1000 * ((video.totalDecodeTime || 0) - (p.totalDecodeTime || 0))) / decoded;
        }
        if (p) {
          const em = (video.jitterBufferEmittedCount || 0) - (p.jitterBufferEmittedCount || 0);
          const target = em > 0 && video.jitterBufferTargetDelay !== undefined ? Math.round((1000 * (video.jitterBufferTargetDelay - (p.jitterBufferTargetDelay || 0))) / em) : '?';
          const minimum = em > 0 && video.jitterBufferMinimumDelay !== undefined ? Math.round((1000 * (video.jitterBufferMinimumDelay - (p.jitterBufferMinimumDelay || 0))) / em) : '?';
          const chrome = (navigator.userAgent.match(/Chrome\/(\d+)/) || [])[1] || '?';
          const os = /CrOS/.test(navigator.userAgent) ? 'cros' : navigator.platform;
          const playout = s.pc && s.pc.localDescription && /playout-delay/.test(s.pc.localDescription.sdp) ? 'pd' : 'nopd';
          s.health = `dropped ${(video.framesDropped || 0) - (p.framesDropped || 0)} freezes ${video.freezeCount || 0} lost ${video.packetsLost || 0} nack ${video.nackCount || 0} jbtarget ${target} jbmin ${minimum} ${os} chrome${chrome} ${playout} ${screen.width}x${screen.height}@${devicePixelRatio}`;
        }
        s.prevStats = video;
      }
      const fps = video && video.framesPerSecond;
      el.stats.textContent = [
        localCandidate && localCandidate.candidateType === 'relay' ? 'turn' : 'direct',
        video && video.frameWidth ? `${video.frameWidth}×${video.frameHeight}` : null,
        fps !== undefined && fps !== null ? `${Math.round(fps)} fps` : null,
        `${mbps.toFixed(1)} Mbps`,
        pair && pair.currentRoundTripTime !== undefined ? `ping ${Math.round(pair.currentRoundTripTime * 1000)} ms` : null,
        buffer !== null ? `buffer ${Math.round(buffer)} ms` : null,
        decode !== null ? `decode ${Math.round(decode)} ms` : null,
      ].filter(Boolean).join(' · ');
    } catch {}
  }

  // ------------------------------------------------------------------ boot

  async function boot() {
    syncSettingsUi();
    updateMouseButton();
    drawPcs();
    // Straight back into the PC used last, unless this is the first visit.
    const last = pcs.slice().sort((a, b) => (b.used || b.added) - (a.used || a.added))[0];
    if (last && store.get('resume', true)) usePc(last);
    else show('home');
  }

  boot();
})();
