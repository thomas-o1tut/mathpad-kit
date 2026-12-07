// The moving background behind Chromebook Services, the same one the site shows behind every
// page in ThomasAI Mono (5 Dec 2026). It follows what was picked on the site in Settings >
// Background: the grain in your colour (the default), plain black, or one of the motion.page
// scenes. It stops while you stream so it never takes the GPU from the picture, and stays a
// still picture with reduced motion, Data Saver, or the site's Fast / still-background settings.
// Replaces field.js (the old line field), which stays in the folder for the older looks.
(function () {
  'use strict';

  var MP = 'https://cloud.motion.page/downloads/backgrounds/';
  var MP_POSTER = 'https://motion.page/illustrations/canvas-layers/';
  var SCENES = ['mesh-gradient', 'grain-gradient', 'swirl-bands', 'color-warp', 'andromeda', 'nebula-plasma',
    'event-horizon', 'skyward', 'particle-drift', 'dot-orbit', 'metaballs', 'neural-noise', 'storm-clouds',
    'deep-tides', 'caustics', 'liquid-marble', 'silk-ribbons'];

  function saved(key, fallback) { try { return localStorage.getItem(key) || fallback; } catch (e) { return fallback; } }
  var quality = {};
  try { quality = JSON.parse(saved('po1-quality', '{}')) || {}; } catch (e) { quality = {}; }

  var id = saved('po1-mono-bg', 'grain');
  var scene = id === 'black' ? { black: true }
    : SCENES.indexOf(id) >= 0 ? { video: MP + id + '.mp4', poster: MP_POSTER + id + '.webp' }
    : { video: '../mono/grain.webm', poster: '../mono/grain.jpg', tint: true };

  var layer = document.createElement('div');
  layer.className = 'mgrain' + (scene.tint ? '' : ' is-scene') + (scene.black ? ' is-black' : '');
  layer.setAttribute('aria-hidden', 'true');
  document.body.insertBefore(layer, document.body.firstChild);
  if (scene.black) return;

  var still = document.createElement('img');
  still.className = 'mgrain__still';
  still.alt = '';
  still.decoding = 'async';
  still.referrerPolicy = 'no-referrer';
  // A copy hosted somewhere without the site's files: plain black instead of a broken picture.
  still.addEventListener('error', function () { still.removeAttribute('src'); });
  still.src = scene.poster;
  layer.appendChild(still);

  var stage = document.getElementById('stage');
  var video = null;
  function holdStill() {
    return matchMedia('(prefers-reduced-motion: reduce)').matches || quality.noBg === true || quality.speed === 2 ||
      !!(navigator.connection && navigator.connection.saveData);
  }
  function wanted() { return !document.hidden && !(stage && !stage.hidden) && !holdStill(); }
  function tick() {
    var want = wanted();
    if (want && !video) {
      video = document.createElement('video');
      video.muted = true;
      video.loop = true;
      video.playsInline = true;
      video.setAttribute('muted', '');
      video.setAttribute('playsinline', '');
      video.preload = 'auto';
      video.addEventListener('playing', function () { layer.classList.add('is-playing'); });
      video.addEventListener('error', function () { layer.classList.remove('is-playing'); });
      video.src = scene.video;
      layer.appendChild(video);
    }
    if (!video) return;
    if (want && video.paused) { var p = video.play(); if (p && p.catch) p.catch(function () { /* the still picture shows */ }); }
    else if (!want && !video.paused) video.pause();
  }
  document.addEventListener('visibilitychange', tick);
  if (stage) new MutationObserver(tick).observe(stage, { attributes: true, attributeFilter: ['hidden'] });
  tick();
})();
