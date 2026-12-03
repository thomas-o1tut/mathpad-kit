'use strict';

// Chromebook Services: the end-to-end layer, shared by the PC app and the web viewer.
//
// The relay worker only ever carries bytes it can't read. Two handshakes:
//
//   Pairing (first time). The PC shows a 12-letter code. The first 4 letters
//   ("lookup") tell the worker which room to use; the last 8 ("secret") never
//   leave the two devices. Both sides stretch the secret with PBKDF2 and prove
//   to each other that they know it, over a transcript that includes both
//   sides' long-term public keys. From then on each trusts the other's key.
//
//   Connecting (every time after). The device signs a fresh key-exchange
//   value with its device key; the PC checks it against the devices it trusts
//   and signs its own reply with the PC key the device saved when pairing.
//
// Both handshakes end with an ephemeral ECDH, and every message after that is
// sealed with AES-GCM under a key only the two ends have. Counters in the
// nonce stop replays and reordering.
(function (root) {
  const subtle = crypto.subtle;
  const te = new TextEncoder();
  const td = new TextDecoder();

  const ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'; // no 0/O, 1/I/L
  const PBKDF2_ROUNDS = 100000;
  const HS = 0x10;      // a handshake message (JSON)
  const SEALED = 0x20;  // an encrypted message
  const TEXT = 1;
  const BYTES = 2;
  const TO_PC = 1;
  const TO_DEVICE = 2;

  // ---------------------------------------------------------------- small helpers

  function b64u(bytes) {
    const a = bytes instanceof ArrayBuffer ? new Uint8Array(bytes) : bytes;
    let s = '';
    for (let i = 0; i < a.length; i += 0x8000) s += String.fromCharCode.apply(null, a.subarray(i, i + 0x8000));
    return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  }
  function unb64u(text) {
    const s = atob(String(text).replace(/-/g, '+').replace(/_/g, '/'));
    const out = new Uint8Array(s.length);
    for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
    return out;
  }
  function random(n) { return crypto.getRandomValues(new Uint8Array(n)); }
  function randomId(n) { return b64u(random(n)); }
  async function sha256(text) { return new Uint8Array(await subtle.digest('SHA-256', te.encode(text))); }
  function join(parts) { return parts.map((p) => String(p)).join('|'); }
  function clean(text, most) { return String(text || '').replace(/[\u0000-\u001f\u007f<>]/g, '').trim().slice(0, most); }

  // ---------------------------------------------------------------- codes

  // 12 letters: 4 to find the room, 8 kept secret (about 40 bits).
  function newCode() {
    const bytes = random(24);
    let code = '';
    for (let i = 0; code.length < 12; i++) {
      if (i >= bytes.length) return newCode();
      if (bytes[i] < 248) code += ALPHABET[bytes[i] % 31]; // 248 = 31 * 8, no bias
    }
    return { code, lookup: code.slice(0, 4), secret: code.slice(4) };
  }
  function formatCode(code) { return code.slice(0, 4) + '-' + code.slice(4, 8) + '-' + code.slice(8, 12); }
  // Forgiving about spaces, dashes and case. Letters that are never in a code
  // (0, O, 1, I, L) mean it was typed wrong, so it returns null.
  function parseCode(input) {
    const strict = String(input || '').toUpperCase().replace(/[\s-]/g, '');
    if (strict.length !== 12) return null;
    for (const ch of strict) if (ALPHABET.indexOf(ch) < 0) return null;
    return { code: strict, lookup: strict.slice(0, 4), secret: strict.slice(4) };
  }

  // ---------------------------------------------------------------- keys

  async function newSigningKey() {
    const pair = await subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign', 'verify']);
    const pub = await subtle.exportKey('jwk', pair.publicKey);
    return { privateKey: pair.privateKey, publicJwk: { crv: pub.crv, kty: pub.kty, x: pub.x, y: pub.y } };
  }
  function goodJwk(jwk) {
    return !!jwk && jwk.kty === 'EC' && jwk.crv === 'P-256' && typeof jwk.x === 'string' && typeof jwk.y === 'string' && jwk.x.length === 43 && jwk.y.length === 43;
  }
  // RFC 7638 thumbprint: the short id of a public key.
  async function thumb(jwk) { return b64u(await sha256(JSON.stringify({ crv: jwk.crv, kty: jwk.kty, x: jwk.x, y: jwk.y }))); }
  async function sign(privateKey, text) {
    return b64u(await subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, privateKey, te.encode(text)));
  }
  async function verify(jwk, text, sig) {
    try {
      const key = await subtle.importKey('jwk', { crv: jwk.crv, kty: jwk.kty, x: jwk.x, y: jwk.y, ext: true }, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['verify']);
      return await subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, key, unb64u(sig), te.encode(text));
    } catch { return false; }
  }

  async function ephemeral() {
    const pair = await subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, false, ['deriveBits']);
    return { privateKey: pair.privateKey, pub: b64u(await subtle.exportKey('raw', pair.publicKey)) };
  }
  async function shared(mine, theirPub) {
    const key = await subtle.importKey('raw', unb64u(theirPub), { name: 'ECDH', namedCurve: 'P-256' }, false, []);
    return new Uint8Array(await subtle.deriveBits({ name: 'ECDH', public: key }, mine.privateKey, 256));
  }

  async function stretch(secret, hostId, lookup) {
    const base = await subtle.importKey('raw', te.encode(secret), 'PBKDF2', false, ['deriveBits']);
    return new Uint8Array(await subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: te.encode(join(['cbs-pair-v1', hostId, lookup])), iterations: PBKDF2_ROUNDS }, base, 256));
  }
  async function mac(bits, label, transcript) {
    const key = await subtle.importKey('raw', bits, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
    return b64u(await subtle.sign('HMAC', key, te.encode(label + '|' + b64u(transcript))));
  }
  async function macOk(bits, label, transcript, given) {
    try {
      const key = await subtle.importKey('raw', bits, { name: 'HMAC', hash: 'SHA-256' }, false, ['verify']);
      return await subtle.verify('HMAC', key, unb64u(given), te.encode(label + '|' + b64u(transcript)));
    } catch { return false; }
  }

  async function sessionKey(ikm, transcript) {
    const base = await subtle.importKey('raw', ikm, 'HKDF', false, ['deriveKey']);
    return subtle.deriveKey({ name: 'HKDF', hash: 'SHA-256', salt: transcript, info: te.encode('cbs-session-v1') }, base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
  }
  function concat(a, b) { const out = new Uint8Array(a.length + b.length); out.set(a); out.set(b, a.length); return out; }

  // ---------------------------------------------------------------- framing

  function handshake(obj) {
    const body = te.encode(JSON.stringify(obj));
    const out = new Uint8Array(body.length + 1);
    out[0] = HS;
    out.set(body, 1);
    return out.buffer;
  }
  // What a payload is: a handshake message, a sealed message, or junk (null).
  function read(buf) {
    const a = new Uint8Array(buf);
    if (!a.length) return null;
    if (a[0] === HS) {
      try { return { hs: JSON.parse(td.decode(a.subarray(1))) }; } catch { return null; }
    }
    if (a[0] === SEALED && a.length > 26) return { sealed: buf };
    return null;
  }

  // The two ends of an open, encrypted channel. Messages keep their order: each
  // seal/open waits for the one before it.
  class Channel {
    constructor(key, outDir) {
      this.key = key;
      this.outDir = outDir;
      this.inDir = outDir === TO_PC ? TO_DEVICE : TO_PC;
      this.sent = 0;
      this.got = 0;
      this.outChain = Promise.resolve();
      this.inChain = Promise.resolve();
    }
    nonce(dir, count) {
      const iv = new Uint8Array(12);
      const v = new DataView(iv.buffer);
      v.setUint32(0, dir);
      v.setUint32(4, Math.floor(count / 0x100000000));
      v.setUint32(8, count >>> 0);
      return iv;
    }
    // msg: an object (sent as JSON) or bytes. Resolves to the sealed payload.
    seal(msg) {
      const run = this.outChain.then(async () => {
        const isBytes = msg instanceof ArrayBuffer || ArrayBuffer.isView(msg);
        const body = isBytes ? (msg instanceof ArrayBuffer ? new Uint8Array(msg) : new Uint8Array(msg.buffer, msg.byteOffset, msg.byteLength)) : te.encode(typeof msg === 'string' ? msg : JSON.stringify(msg));
        const count = ++this.sent;
        const head = new Uint8Array(10);
        head[0] = SEALED;
        head[1] = isBytes ? BYTES : TEXT;
        const v = new DataView(head.buffer);
        v.setUint32(2, Math.floor(count / 0x100000000));
        v.setUint32(6, count >>> 0);
        const sealed = new Uint8Array(await subtle.encrypt({ name: 'AES-GCM', iv: this.nonce(this.outDir, count), additionalData: head }, this.key, body));
        const out = new Uint8Array(10 + sealed.length);
        out.set(head);
        out.set(sealed, 10);
        return out.buffer;
      });
      this.outChain = run.catch(() => {});
      return run;
    }
    // Resolves to { text } or { bytes }, or null for anything forged, replayed or out of order.
    open(buf) {
      const run = this.inChain.then(async () => {
        const a = new Uint8Array(buf);
        if (a.length < 27 || a[0] !== SEALED) return null;
        const v = new DataView(a.buffer, a.byteOffset, a.byteLength);
        const count = v.getUint32(2) * 0x100000000 + v.getUint32(6);
        if (count <= this.got) return null;
        let plain;
        try {
          plain = await subtle.decrypt({ name: 'AES-GCM', iv: this.nonce(this.inDir, count), additionalData: a.subarray(0, 10) }, this.key, a.subarray(10));
        } catch { return null; }
        this.got = count;
        return a[1] === BYTES ? { bytes: plain } : { text: td.decode(plain) };
      });
      this.inChain = run.catch(() => {});
      return run;
    }
  }

  // ---------------------------------------------------------------- the device's side

  // next(): resolves to the next handshake message from the PC (or rejects on timeout).
  // Pairs with a code. Resolves to { channel, pc: { pub, name } }.
  async function devicePair({ send, next, hostId, lookup, secret, device, name }) {
    const eph = await ephemeral();
    const nc = randomId(16);
    send(handshake({ h: 'pair', v: 1, lookup, dpub: device.publicJwk, epub: eph.pub, nc, name: clean(name, 40) }));
    const reply = await next();
    if (reply.h === 'pair-no') throw new Error(reply.why === 'busy' ? 'busy' : 'code');
    if (reply.h !== 'pair-ok' || !goodJwk(reply.hpub) || typeof reply.epub !== 'string' || typeof reply.nh !== 'string') throw new Error('protocol');
    const bits = await stretch(secret, hostId, lookup);
    const transcript = await sha256(join(['cbs-pair-v1', hostId, lookup, await thumb(device.publicJwk), await thumb(reply.hpub), eph.pub, reply.epub, nc, reply.nh]));
    if (!(await macOk(bits, 'pc', transcript, reply.mac))) throw new Error('code');
    send(handshake({ h: 'pair-confirm', mac: await mac(bits, 'device', transcript) }));
    const done = await next();
    if (done.h !== 'ready') throw new Error(done.why === 'busy' ? 'busy' : 'code');
    const key = await sessionKey(concat(await shared(eph, reply.epub), bits), transcript);
    return { channel: new Channel(key, TO_PC), pc: { pub: reply.hpub, name: clean(reply.pc, 40) || 'My PC' } };
  }

  // Connects to a PC it paired with before. Resolves to { channel, pcName }.
  async function deviceHello({ send, next, hostId, device, pcPub }) {
    const eph = await ephemeral();
    const nc = randomId(16);
    const dev = await thumb(device.publicJwk);
    send(handshake({ h: 'hello', v: 1, dev, epub: eph.pub, nc, sig: await sign(device.privateKey, join(['cbs-hello-v1', hostId, dev, eph.pub, nc])) }));
    const reply = await next();
    if (reply.h === 'denied') throw new Error('forgotten');
    if (reply.h !== 'welcome' || typeof reply.epub !== 'string' || typeof reply.nh !== 'string') throw new Error('protocol');
    const transcript = await sha256(join(['cbs-conn-v1', hostId, dev, eph.pub, reply.epub, nc, reply.nh]));
    if (!(await verify(pcPub, b64u(transcript), reply.sig))) throw new Error('impostor');
    const key = await sessionKey(await shared(eph, reply.epub), transcript);
    return { channel: new Channel(key, TO_PC), pcName: clean(reply.pc, 40) };
  }

  // ---------------------------------------------------------------- the PC's side

  // One device's handshake, driven by the PC as messages arrive.
  //   pc: { hostId, name, key: { privateKey, publicJwk } }
  //   code(): the current code { lookup, secret } or null
  //   codeTry(): counts one try at the code; false once too many
  //   findDevice(thumb): a trusted device { pub, name } or null
  //   onPaired(device): remember a newly paired device
  // Returns { reply: payload to send back (or null), channel, device } as it goes.
  class PcHandshake {
    constructor(pc, hooks) {
      this.pc = pc;
      this.hooks = hooks;
      this.state = 'start';
    }

    async step(msg) {
      if (this.state === 'start' && msg.h === 'hello') return this.hello(msg);
      if (this.state === 'start' && msg.h === 'pair') return this.pair(msg);
      if (this.state === 'pairing' && msg.h === 'pair-confirm') return this.confirm(msg);
      this.state = 'failed';
      return { reply: null, failed: true };
    }

    async hello(msg) {
      const known = typeof msg.dev === 'string' ? this.hooks.findDevice(msg.dev) : null;
      if (!known || typeof msg.epub !== 'string' || typeof msg.nc !== 'string' || msg.nc.length > 64
        || !(await verify(known.pub, join(['cbs-hello-v1', this.pc.hostId, msg.dev, msg.epub, msg.nc]), msg.sig))) {
        this.state = 'failed';
        return { reply: handshake({ h: 'denied', why: 'forgotten' }), failed: true };
      }
      const eph = await ephemeral();
      const nh = randomId(16);
      const transcript = await sha256(join(['cbs-conn-v1', this.pc.hostId, msg.dev, msg.epub, eph.pub, msg.nc, nh]));
      const sig = await sign(this.pc.key.privateKey, b64u(transcript));
      const key = await sessionKey(await shared(eph, msg.epub), transcript);
      this.state = 'open';
      return {
        reply: handshake({ h: 'welcome', epub: eph.pub, nh, sig, pc: this.pc.name }),
        channel: new Channel(key, TO_DEVICE),
        device: { id: msg.dev, name: known.name },
      };
    }

    async pair(msg) {
      const code = this.hooks.code();
      if (!code || msg.lookup !== code.lookup || !goodJwk(msg.dpub) || typeof msg.epub !== 'string' || typeof msg.nc !== 'string' || msg.nc.length > 64) {
        this.state = 'failed';
        return { reply: handshake({ h: 'pair-no', why: 'code' }), failed: true };
      }
      if (!this.hooks.codeTry()) {
        this.state = 'failed';
        return { reply: handshake({ h: 'pair-no', why: 'busy' }), failed: true };
      }
      this.eph = await ephemeral();
      this.nh = randomId(16);
      this.code = code;
      this.msg = msg;
      this.bits = await stretch(code.secret, this.pc.hostId, code.lookup);
      this.dev = await thumb(msg.dpub);
      this.transcript = await sha256(join(['cbs-pair-v1', this.pc.hostId, code.lookup, this.dev, await thumb(this.pc.key.publicJwk), msg.epub, this.eph.pub, msg.nc, this.nh]));
      this.state = 'pairing';
      return { reply: handshake({ h: 'pair-ok', hpub: this.pc.key.publicJwk, epub: this.eph.pub, nh: this.nh, pc: this.pc.name, mac: await mac(this.bits, 'pc', this.transcript) }) };
    }

    async confirm(msg) {
      if (!(await macOk(this.bits, 'device', this.transcript, msg.mac))) {
        this.state = 'failed';
        return { reply: handshake({ h: 'pair-no', why: 'code' }), failed: true };
      }
      const device = { id: this.dev, name: clean(this.msg.name, 40) || 'A device', pub: this.msg.dpub, added: Date.now() };
      this.hooks.onPaired(device);
      const key = await sessionKey(concat(await shared(this.eph, this.msg.epub), this.bits), this.transcript);
      this.state = 'open';
      return { reply: handshake({ h: 'ready' }), channel: new Channel(key, TO_DEVICE), device: { id: device.id, name: device.name }, paired: true };
    }
  }

  root.CBSecure = {
    ALPHABET, newCode, formatCode, parseCode, randomId, b64u, unb64u, thumb,
    newSigningKey, handshake, read, Channel, devicePair, deviceHello, PcHandshake,
  };
})(typeof window !== 'undefined' ? window : globalThis);
