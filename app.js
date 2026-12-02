/* Diashow Studio – Bilder + Musik zu einem professionellen Video.
 * Läuft komplett im Browser: Canvas-Rendering, Web Audio, MediaRecorder-Export. */
'use strict';

const $ = (s) => document.querySelector(s);
const canvas = $('#canvas');
const ctx = canvas.getContext('2d', { alpha: false });

const state = {
  images: [],          // {id, file, name, thumb, ar, blurBg, full, loading, failed, seed}
  audio: null,         // {file, name, buffer}
  playing: false,
  t: 0,
  play: null,          // {ctxTime, t, node}
  exporting: null,
};
let uid = 0;
let cacheGen = 0;
let actx = null;

/* ---------------------------------------------------------------- Einstellungen */
const SETTING_IDS = ['resolution', 'fps', 'quality', 'container', 'durationMode', 'fixedDuration',
  'transition', 'transDur', 'fitMode', 'kenBurns', 'kbStrength', 'grade', 'vignette', 'letterbox',
  'fadeEdges', 'introTitle', 'introSub', 'outroText', 'font', 'textColor', 'audioFadeIn', 'audioFadeOut'];
const S = {};
const STORE_KEY = 'diashow-studio-settings-v2'; // v2: neue Standards (Format automatisch, ganze Bilder)

function readSettings() {
  for (const id of SETTING_IDS) {
    const el = $('#' + id);
    if (el.type === 'checkbox') S[id] = el.checked;
    else if (el.type === 'range' || el.type === 'number') S[id] = parseFloat(el.value) || 0;
    else S[id] = el.value;
  }
  S.fps = parseInt(S.fps, 10);
  S.quality = parseFloat(S.quality);
  $('#fixedDurationOut').textContent = S.fixedDuration + ' s';
  $('#transDurOut').textContent = S.transDur.toFixed(1) + ' s';
  $('#kbStrengthOut').textContent = S.kbStrength + ' %';
  $('#fixedRow').hidden = S.durationMode !== 'fixed' && !!state.audio;
}

const IS_IOS = /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const IS_ANDROID = /Android/i.test(navigator.userAgent);
const IS_MOBILE = IS_IOS || IS_ANDROID || matchMedia('(max-width: 860px)').matches;

function loadStoredSettings() {
  try {
    const raw = localStorage.getItem(STORE_KEY);
    const saved = JSON.parse(raw || '{}');
    for (const id of SETTING_IDS) {
      if (!(id in saved)) continue;
      const el = $('#' + id);
      if (el.type === 'checkbox') el.checked = !!saved[id];
      else el.value = saved[id];
    }
  } catch (e) { /* ignorieren */ }
}

function onSettingsChange() {
  readSettings();
  applyResolution();
  try { localStorage.setItem(STORE_KEY, JSON.stringify(S)); } catch (e) { /* voll */ }
  updateInfo();
  drawWaveform();
  if (!state.playing) renderFrame(state.t);
}

/** Wählt das Videoformat, das am besten zu den meisten Bildern passt. */
const AUTO_FORMATS = [
  { w: 1920, h: 1080, name: '16:9 Querformat' },
  { w: 1440, h: 1080, name: '4:3 Querformat' },
  { w: 1080, h: 1080, name: '1:1 Quadrat' },
  { w: 1080, h: 1440, name: '3:4 Hochformat' },
  { w: 1080, h: 1920, name: '9:16 Hochformat' },
];
function autoFormat() {
  if (!state.images.length) return AUTO_FORMATS[0];
  // Format mit dem geringsten Flächenverlust über alle Bilder
  let best = AUTO_FORMATS[0], bestScore = Infinity;
  for (const f of AUTO_FORMATS) {
    const far = f.w / f.h;
    let score = 0;
    for (const img of state.images) {
      const r = img.ar / far;
      score += 1 - Math.min(r, 1 / r); // Anteil leerer Fläche bei ganz sichtbarem Bild
    }
    if (score < bestScore - 1e-9) { bestScore = score; best = f; }
  }
  return best;
}

function applyResolution() {
  const [w, h] = S.resolution === 'auto'
    ? (({ w, h }) => [w, h])(autoFormat())
    : S.resolution.split('x').map(Number);
  if (canvas.width !== w || canvas.height !== h) {
    canvas.width = w;
    canvas.height = h;
    document.documentElement.style.setProperty('--stage-ar', `${w} / ${h}`);
    vignetteCache = null;
    purgeCache();
    state.images.forEach(makeBlurBg);
  }
}

/* ---------------------------------------------------------------- Hilfsfunktionen */
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const lerp = (a, b, k) => a + (b - a) * k;
const easeInOut = (x) => (x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2);
const easeSine = (x) => -(Math.cos(Math.PI * x) - 1) / 2;

function mulberry32(a) {
  return function () {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function fmtTime(s) {
  s = Math.max(0, s);
  const m = Math.floor(s / 60);
  const sec = Math.floor(s % 60);
  return `${m}:${String(sec).padStart(2, '0')}`;
}

const collator = new Intl.Collator('de', { numeric: true, sensitivity: 'base' });

/* ---------------------------------------------------------------- Bilder laden */
async function decode(file, w, h) {
  try {
    const opts = { resizeWidth: w, resizeQuality: 'high' };
    if (h) opts.resizeHeight = h;
    const bmp = await createImageBitmap(file, opts);
    if (Math.abs(bmp.width - w) <= 2) return bmp;
    // Browser hat die Größenangabe ignoriert -> selbst verkleinern
    const c = document.createElement('canvas');
    c.width = w;
    c.height = h || Math.round(w * bmp.height / bmp.width);
    c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height);
    bmp.close();
    return c;
  } catch (e) {
    // Fallback (z. B. ältere Safari-Versionen)
    const url = URL.createObjectURL(file);
    try {
      const im = new Image();
      im.src = url;
      await im.decode();
      const c = document.createElement('canvas');
      c.width = w;
      c.height = h || Math.round(w * im.naturalHeight / im.naturalWidth);
      c.getContext('2d').drawImage(im, 0, 0, c.width, c.height);
      return c;
    } finally {
      URL.revokeObjectURL(url);
    }
  }
}

function isImageFile(f) {
  return f.type.startsWith('image/') || /\.(jpe?g|png|webp|gif|bmp|avif)$/i.test(f.name);
}
function isAudioFile(f) {
  return f.type.startsWith('audio/') || /\.(mp3|m4a|aac|wav|ogg|flac|opus)$/i.test(f.name);
}

async function addImages(fileList) {
  const files = [...fileList].filter(isImageFile).sort((a, b) => collator.compare(a.name, b.name));
  if (!files.length) return;
  pause();
  showLoader(`Lade Bilder… 0 / ${files.length}`, 0);
  const results = new Array(files.length);
  let next = 0, done = 0, failed = 0;
  const worker = async () => {
    while (next < files.length) {
      const i = next++;
      const f = files[i];
      try {
        const thumb = await decode(f, 480);
        const img = {
          id: ++uid, file: f, name: f.name, thumb, ar: thumb.width / thumb.height,
          blurBg: null, full: null, loading: null, failed: false,
          seed: (Math.random() * 2 ** 31) | 0,
        };
        makeBlurBg(img);
        results[i] = img;
      } catch (e) {
        failed++;
        console.warn('Bild konnte nicht geladen werden:', f.name, e);
      }
      done++;
      showLoader(`Lade Bilder… ${done} / ${files.length}`, done / files.length);
    }
  };
  await Promise.all(Array.from({ length: 4 }, worker));
  state.images.push(...results.filter(Boolean));
  hideLoader();
  if (failed) notify(`${failed} Datei(en) konnten nicht gelesen werden (z. B. HEIC wird von vielen Browsern nicht unterstützt).`);
  afterImagesChanged();
}

function makeBlurBg(img) {
  const c = document.createElement('canvas');
  c.width = 160;
  c.height = Math.max(1, Math.round(160 * canvas.height / canvas.width));
  const g = c.getContext('2d');
  g.filter = 'blur(6px)';
  drawCover(g, img.thumb, img.ar, c.width, c.height, 1.2);
  g.filter = 'none';
  g.fillStyle = 'rgba(0,0,0,0.45)';
  g.fillRect(0, 0, c.width, c.height);
  img.blurBg = c;
}

function drawCover(g, src, ar, W, H, scale = 1) {
  let dw, dh;
  if (ar > W / H) { dh = H * scale; dw = dh * ar; } else { dw = W * scale; dh = dw / ar; }
  g.drawImage(src, (W - dw) / 2, (H - dh) / 2, dw, dh);
}

/* Vollauflösung nur für Bilder rund um die aktuelle Position im Speicher halten */
function fullSize(img) {
  const W = canvas.width, H = canvas.height;
  const k = W * H > 4e6 ? 1.12 : 1.3;
  let w, h;
  if (img.ar > W / H) { h = Math.round(H * k); w = Math.round(h * img.ar); }
  else { w = Math.round(W * k); h = Math.round(w / img.ar); }
  return [w, h];
}

function ensureFull(img) {
  if (img.full || img.failed) return Promise.resolve();
  if (img.loading) return img.loading;
  const gen = cacheGen;
  const [w, h] = fullSize(img);
  img.loading = decode(img.file, w, h).then((b) => {
    img.loading = null;
    if (gen !== cacheGen) { b.close && b.close(); return; }
    img.full = b;
  }).catch(() => { img.loading = null; img.failed = true; });
  return img.loading;
}

function releaseFull(img) {
  if (img.full) { img.full.close && img.full.close(); img.full = null; }
}

function purgeCache() {
  cacheGen++;
  for (const img of state.images) { releaseFull(img); img.loading = null; }
}

let lastCacheIdx = -1;
function manageCache(idx, force = false) {
  if (idx === lastCacheIdx && !force) return;
  lastCacheIdx = idx;
  state.images.forEach((img, i) => {
    if (i >= idx - 1 && i <= idx + 4) ensureFull(img);
    else releaseFull(img);
  });
}

/* ---------------------------------------------------------------- Audio */
function getActx() {
  if (!actx) actx = new (window.AudioContext || window.webkitAudioContext)();
  return actx;
}

async function loadAudio(file) {
  pause();
  showLoader('Musik wird analysiert…', 0.5);
  try {
    const data = await file.arrayBuffer();
    const buffer = await getActx().decodeAudioData(data);
    state.audio = { file, name: file.name, buffer, peaks: computePeaks(buffer, 600) };
    $('#audioLabel').textContent = '♪ ' + file.name;
    $('#audioMeta').textContent = `Länge ${fmtTime(buffer.duration)} · klicken zum Ersetzen`;
    $('#audioDrop').classList.add('has');
    $('#wave').hidden = false;
    $('#removeAudio').hidden = false;
  } catch (e) {
    notify('Die Audiodatei konnte nicht gelesen werden: ' + e.message);
  }
  hideLoader();
  onSettingsChange();
  updateControls();
}

function removeAudio() {
  pause();
  state.audio = null;
  $('#audioLabel').textContent = 'MP3 / Musik wählen';
  $('#audioMeta').textContent = 'optional – Video wird an Musiklänge angepasst';
  $('#audioDrop').classList.remove('has');
  $('#wave').hidden = true;
  $('#removeAudio').hidden = true;
  $('#audioInput').value = '';
  onSettingsChange();
}

function computePeaks(buffer, n) {
  const ch = buffer.getChannelData(0);
  const step = Math.floor(ch.length / n) || 1;
  const peaks = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    let max = 0;
    const end = Math.min(ch.length, (i + 1) * step);
    for (let j = i * step; j < end; j += 16) { const v = Math.abs(ch[j]); if (v > max) max = v; }
    peaks[i] = max;
  }
  return peaks;
}

function drawWaveform() {
  const wc = $('#wave');
  if (!state.audio) return;
  const g = wc.getContext('2d');
  const W = wc.width, H = wc.height;
  g.clearRect(0, 0, W, H);
  const peaks = state.audio.peaks;
  const tl = getTimeline();
  const dur = state.audio.buffer.duration;
  const usedFrac = tl.N ? Math.min(1, tl.total / dur) : 1;
  for (let i = 0; i < peaks.length; i++) {
    const x = (i / peaks.length) * W;
    const h = Math.max(1, peaks[i] * H * 0.9);
    g.fillStyle = i / peaks.length <= usedFrac ? '#ff9a4a' : '#444a58';
    g.fillRect(x, (H - h) / 2, Math.max(1, W / peaks.length - 0.3), h);
  }
  // Schnittmarken
  if (tl.N > 1 && tl.N <= 400) {
    g.fillStyle = 'rgba(255,255,255,0.25)';
    for (let i = 1; i < tl.N; i++) {
      const x = (i * tl.D / dur) * W;
      if (x > W) break;
      g.fillRect(x, 0, 1, H);
    }
  }
}

/** Startet die Musik ab `offset` in den Knoten `dest` inkl. Ein-/Ausblendung. */
function startAudio(offset, dest) {
  if (!state.audio) return null;
  const a = getActx();
  const tl = getTimeline();
  const end = Math.min(tl.total, state.audio.buffer.duration);
  if (offset >= end) return null;
  const src = a.createBufferSource();
  src.buffer = state.audio.buffer;
  const gain = a.createGain();
  src.connect(gain).connect(dest);
  const now = a.currentTime + 0.02;
  scheduleEnvelope(gain.gain, offset, now, end);
  src.start(now, offset, end - offset);
  return { src, gain, startCtx: now, offset };
}

/** Ein-/Ausblendung der Musik als Lautstärke-Verlauf planen (ab Songposition `offset`, Kontextzeit `now`). */
function scheduleEnvelope(param, offset, now, end) {
  const fi = S.audioFadeIn, fo = Math.min(S.audioFadeOut, end);
  const gainAt = (x) => clamp(Math.min(fi > 0 ? x / fi : 1, fo > 0 ? (end - x) / fo : 1), 0, 1);
  param.setValueAtTime(gainAt(offset), now);
  const points = [fi, end - fo, end].filter((p) => p > offset).sort((x, y) => x - y);
  for (const p of points) param.linearRampToValueAtTime(gainAt(p), now + (p - offset));
}

function stopAudioNode(node) {
  if (!node) return;
  try { node.src.stop(); } catch (e) { /* schon gestoppt */ }
  node.src.disconnect();
  node.gain.disconnect();
}

/* ---------------------------------------------------------------- Zeitleiste */
function getTimeline() {
  const N = state.images.length;
  if (!N) return { N: 0, D: 0, T: 0, total: state.audio ? state.audio.buffer.duration : 0 };
  const total = (S.durationMode === 'audio' && state.audio) ? state.audio.buffer.duration : N * S.fixedDuration;
  const D = total / N;
  const T = S.transition === 'none' ? 0 : Math.min(S.transDur, D * 0.6);
  return { N, D, T, total };
}

/* ---------------------------------------------------------------- Rendering */
const TRANSITIONS = ['fade', 'black', 'slide', 'zoom', 'wipe', 'circle', 'fade', 'zoom'];

function kbParams(img) {
  if (!img.kb) {
    const r = mulberry32(img.seed);
    const ang = r() * Math.PI * 2;
    img.kb = { zoomIn: r() < 0.6, ax: Math.cos(ang), ay: Math.sin(ang), tType: TRANSITIONS[Math.floor(r() * TRANSITIONS.length)] };
  }
  return img.kb;
}

function kbProgress(i, t, tl) {
  return clamp((t - (i * tl.D - tl.T)) / (tl.D + tl.T), 0, 1);
}

/** Zeichnet Bild i mit Ken-Burns-Bewegung, optional mit zusätzlicher Transformation. */
function drawImageAt(i, t, tl, alpha = 1, tf = null) {
  const img = state.images[i];
  if (!img || alpha <= 0) return;
  const W = canvas.width, H = canvas.height;
  const k = kbProgress(i, t, tl);
  const kb = kbParams(img);
  let s = 1, px = 0, py = 0;
  if (S.kenBurns) {
    const p = lerp(k, easeSine(k), 0.5);
    const st = S.kbStrength / 100;
    s = kb.zoomIn ? 1 + st * p : 1 + st * (1 - p);
    px = kb.ax * (p * 2 - 1);
    py = kb.ay * (p * 2 - 1);
  }
  const src = img.full || img.thumb;

  ctx.save();
  ctx.globalAlpha = alpha;
  if (tf) {
    ctx.translate(W / 2 + (tf.dx || 0), H / 2 + (tf.dy || 0));
    ctx.scale(tf.s || 1, tf.s || 1);
    ctx.translate(-W / 2, -H / 2);
  }
  let dw, dh, x, y;
  if (S.fitMode !== 'cover') {
    // Ganzes Bild immer sichtbar: Zoom bewegt sich zwischen (1 - 0,6·Stärke) und 1, nie darüber
    drawCover(ctx, img.blurBg, W / H, W, H, 1 + 0.06 * k);
    const st = S.kbStrength / 100;
    const ss = S.kenBurns ? 1 - 0.6 * (st - (s - 1)) : 1;
    if (img.ar > W / H) { dw = W * ss; dh = dw / img.ar; } else { dh = H * ss; dw = dh * img.ar; }
    x = (W - dw) / 2 + px * (W - dw) / 4;
    y = (H - dh) / 2 + py * (H - dh) / 4;
  } else {
    if (img.ar > W / H) { dh = H * s; dw = dh * img.ar; } else { dw = W * s; dh = dw / img.ar; }
    x = (W - dw) / 2 + px * (dw - W) / 2;
    y = (H - dh) / 2 + py * (dh - H) / 2;
  }
  ctx.drawImage(src, x, y, dw, dh);
  ctx.restore();
}

function drawTransition(a, b, p, t, tl) {
  const W = canvas.width, H = canvas.height;
  let type = S.transition;
  if (type === 'random') type = kbParams(state.images[a]).tType;
  const e = easeInOut(p);
  switch (type) {
    case 'black':
    case 'white': {
      if (type === 'white') { ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, W, H); }
      if (p < 0.5) drawImageAt(a, t, tl, 1 - easeInOut(p * 2));
      else drawImageAt(b, t, tl, easeInOut((p - 0.5) * 2));
      break;
    }
    case 'slide':
      drawImageAt(a, t, tl, 1, { dx: -e * W });
      drawImageAt(b, t, tl, 1, { dx: (1 - e) * W });
      break;
    case 'zoom':
      drawImageAt(b, t, tl, 1, { s: 1 + 0.12 * (1 - e) });
      drawImageAt(a, t, tl, 1 - e, { s: 1 + 0.35 * e });
      break;
    case 'wipe': {
      drawImageAt(a, t, tl, 1);
      const edge = W * 0.08;
      const xw = lerp(-edge, W, e);
      ctx.save();
      ctx.beginPath();
      ctx.rect(0, 0, Math.max(0, xw), H);
      ctx.clip();
      drawImageAt(b, t, tl, 1);
      ctx.restore();
      // weiche Kante
      ctx.save();
      ctx.beginPath();
      ctx.rect(xw, 0, edge, H);
      ctx.clip();
      const grad = ctx.createLinearGradient(xw, 0, xw + edge, 0);
      grad.addColorStop(0, 'rgba(0,0,0,0.35)');
      grad.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = grad;
      ctx.fillRect(xw, 0, edge, H);
      ctx.restore();
      break;
    }
    case 'circle': {
      drawImageAt(a, t, tl, 1);
      ctx.save();
      ctx.beginPath();
      ctx.arc(W / 2, H / 2, e * Math.hypot(W, H) / 2, 0, Math.PI * 2);
      ctx.clip();
      drawImageAt(b, t, tl, 1);
      ctx.restore();
      break;
    }
    case 'fade':
    default:
      drawImageAt(a, t, tl, 1);
      drawImageAt(b, t, tl, e);
  }
}

function applyGrade(W, H) {
  const fill = (op, style, alpha = 1) => {
    ctx.globalCompositeOperation = op;
    ctx.globalAlpha = alpha;
    ctx.fillStyle = style;
    ctx.fillRect(0, 0, W, H);
  };
  switch (S.grade) {
    case 'cinema':
      fill('soft-light', 'rgb(0,120,150)', 0.28);
      fill('overlay', 'rgb(255,150,70)', 0.10);
      break;
    case 'warm':
      fill('soft-light', 'rgb(255,165,80)', 0.38);
      break;
    case 'cool':
      fill('soft-light', 'rgb(70,140,255)', 0.32);
      break;
    case 'vintage':
      fill('saturation', 'rgb(128,128,128)', 0.45);
      fill('soft-light', 'rgb(255,200,120)', 0.45);
      fill('lighten', 'rgb(30,22,18)', 1);
      break;
    case 'bw':
      fill('saturation', 'rgb(128,128,128)', 1);
      fill('soft-light', 'rgb(90,90,90)', 0.35);
      break;
  }
  ctx.globalCompositeOperation = 'source-over';
  ctx.globalAlpha = 1;
}

let vignetteCache = null;
function drawVignette(W, H) {
  if (!vignetteCache) {
    const g = ctx.createRadialGradient(W / 2, H / 2, Math.min(W, H) * 0.35, W / 2, H / 2, Math.hypot(W, H) * 0.55);
    g.addColorStop(0, 'rgba(0,0,0,0)');
    g.addColorStop(1, 'rgba(0,0,0,0.55)');
    vignetteCache = g;
  }
  ctx.fillStyle = vignetteCache;
  ctx.fillRect(0, 0, W, H);
}

function drawLetterbox(W, H) {
  const bar = W >= H ? Math.max(0, (H - W / 2.39) / 2) : H * 0.08;
  ctx.fillStyle = '#000';
  ctx.fillRect(0, 0, W, bar);
  ctx.fillRect(0, H - bar, W, bar);
}

function wrapLines(text, maxW) {
  const words = text.split(/\s+/);
  const lines = [];
  let line = '';
  for (const w of words) {
    const test = line ? line + ' ' + w : w;
    if (ctx.measureText(test).width > maxW && line) { lines.push(line); line = w; }
    else line = test;
  }
  if (line) lines.push(line);
  return lines;
}

function fadeWindow(t, s, e, f) {
  if (t < s || t > e) return 0;
  return clamp(Math.min((t - s) / f, (e - t) / f), 0, 1);
}

function drawTitle(title, sub, a, W, H) {
  const u = Math.min(W, H) / 1080;
  const ea = easeInOut(a);
  ctx.save();
  ctx.fillStyle = `rgba(0,0,0,${0.35 * ea})`;
  ctx.fillRect(0, 0, W, H);
  ctx.globalAlpha = ea;
  ctx.fillStyle = S.textColor;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.shadowColor = 'rgba(0,0,0,0.6)';
  ctx.shadowBlur = 24 * u;
  const rise = (1 - ea) * 24 * u;
  if ('letterSpacing' in ctx) ctx.letterSpacing = `${3 * u}px`;

  let titleSize = 96 * u;
  ctx.font = `700 ${titleSize}px ${S.font}`;
  let lines = title ? wrapLines(title, W * 0.84) : [];
  if (lines.length > 2) { titleSize *= 0.75; ctx.font = `700 ${titleSize}px ${S.font}`; lines = wrapLines(title, W * 0.84); }
  const lh = titleSize * 1.15;
  const subSize = 38 * u;
  const gap = sub && lines.length ? subSize * 1.4 : 0;
  const blockH = lines.length * lh + gap + (sub ? subSize : 0);
  let y = H / 2 - blockH / 2 + rise;
  for (const l of lines) { ctx.fillText(l, W / 2, y + lh / 2); y += lh; }
  if (sub) {
    if (lines.length) {
      ctx.shadowBlur = 0;
      const lw = W * 0.12 * ea;
      ctx.fillRect(W / 2 - lw / 2, y + gap / 2 - u, lw, Math.max(1, 2 * u));
      ctx.shadowBlur = 24 * u;
      y += gap;
    }
    if ('letterSpacing' in ctx) ctx.letterSpacing = `${8 * u}px`;
    ctx.font = `400 ${subSize}px ${S.font}`;
    ctx.fillText(sub.toUpperCase(), W / 2, y + subSize / 2);
  }
  ctx.restore();
}

function renderFrame(t) {
  const W = canvas.width, H = canvas.height;
  ctx.globalAlpha = 1;
  ctx.globalCompositeOperation = 'source-over';
  ctx.fillStyle = '#000';
  ctx.fillRect(0, 0, W, H);
  const tl = getTimeline();
  if (!tl.N) return;
  t = clamp(t, 0, Math.max(0, tl.total - 1e-4));

  const idx = Math.min(tl.N - 1, Math.floor(t / tl.D));
  const local = t - idx * tl.D;
  manageCache(idx);
  highlightItem(idx);

  if (idx < tl.N - 1 && tl.T > 0 && local > tl.D - tl.T) {
    drawTransition(idx, idx + 1, (local - (tl.D - tl.T)) / tl.T, t, tl);
  } else {
    drawImageAt(idx, t, tl, 1);
  }

  applyGrade(W, H);
  if (S.vignette) drawVignette(W, H);

  if (S.fadeEdges) {
    const fin = 1.2, fout = 1.8;
    const a = Math.max(t < fin ? 1 - t / fin : 0, t > tl.total - fout ? (t - (tl.total - fout)) / fout : 0);
    if (a > 0) { ctx.fillStyle = `rgba(0,0,0,${easeSine(clamp(a, 0, 1))})`; ctx.fillRect(0, 0, W, H); }
  }
  if (S.letterbox) drawLetterbox(W, H);

  const tdur = Math.min(5, tl.total * 0.35);
  if (S.introTitle || S.introSub) {
    const a = fadeWindow(t, 0.4, tdur, 0.9);
    if (a > 0) drawTitle(S.introTitle, S.introSub, a, W, H);
  }
  if (S.outroText) {
    const a = fadeWindow(t, tl.total - tdur, tl.total - 0.3, 0.9);
    if (a > 0) drawTitle(S.outroText, '', a, W, H);
  }
}

/* ---------------------------------------------------------------- Vorschau-Wiedergabe */
async function play() {
  const tl = getTimeline();
  if (!tl.N || state.exporting) return;
  const a = getActx();
  await a.resume();
  if (state.t >= tl.total - 0.05) state.t = 0;
  const node = startAudio(state.t, a.destination);
  state.play = { ctxTime: node ? node.startCtx : a.currentTime, t: state.t, node };
  state.playing = true;
  $('#playBtn').textContent = '❚❚';
  $('#mbPlay').firstElementChild.textContent = '❚❚';
  requestAnimationFrame(loop);
}

function pause() {
  if (!state.playing) return;
  state.playing = false;
  if (state.play) stopAudioNode(state.play.node);
  state.play = null;
  $('#playBtn').textContent = '▶';
  $('#mbPlay').firstElementChild.textContent = '▶';
}

function currentPlayTime() {
  return state.play.t + Math.max(0, getActx().currentTime - state.play.ctxTime);
}

function loop() {
  if (!state.playing) return;
  const tl = getTimeline();
  state.t = currentPlayTime();
  if (state.t >= tl.total) { state.t = tl.total; renderFrame(state.t); pause(); updateTime(); return; }
  renderFrame(state.t);
  updateTime();
  requestAnimationFrame(loop);
}

function seek(t) {
  const wasPlaying = state.playing;
  pause();
  state.t = clamp(t, 0, getTimeline().total);
  renderFrame(state.t);
  updateTime();
  if (wasPlaying) play();
}

function updateTime() {
  const tl = getTimeline();
  $('#timeLabel').textContent = `${fmtTime(state.t)} / ${fmtTime(tl.total)}`;
  if (!scrubbing) $('#scrub').value = tl.total ? Math.round((state.t / tl.total) * 1000) : 0;
}

/* ---------------------------------------------------------------- Export */
function pickMime() {
  const mp4 = ['video/mp4;codecs=avc1.640028,mp4a.40.2', 'video/mp4;codecs=avc1.4d0028,mp4a.40.2',
    'video/mp4;codecs=avc1,mp4a', 'video/mp4'];
  const webm = ['video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/webm'];
  const list = S.container === 'webm' ? [...webm, ...mp4] : [...mp4, ...webm];
  return list.find((m) => window.MediaRecorder && MediaRecorder.isTypeSupported(m)) || '';
}

function makeTicker(fps, cb) {
  // Worker-Timer: läuft gleichmäßiger als setInterval im Haupt-Thread
  const blob = new Blob([`let id;onmessage=e=>{clearInterval(id);if(e.data>0)id=setInterval(()=>postMessage(0),e.data)}`],
    { type: 'text/javascript' });
  const url = URL.createObjectURL(blob);
  const w = new Worker(url);
  w.onmessage = cb;
  w.postMessage(1000 / fps);
  return () => { w.postMessage(0); w.terminate(); URL.revokeObjectURL(url); };
}

/* ----- Export A: WebCodecs -> echte Standard-MP4 (H.264 + AAC), schneller als Echtzeit.
 * Dieses Format akzeptiert die iPhone-Fotos-App („Video sichern“) zuverlässig. */
const AVC_LEVELS = [ // [Level-Code, max. Makroblöcke pro Bild, max. Makroblöcke pro Sekunde]
  ['28', 8192, 245760], ['2a', 8704, 522240], ['32', 22080, 589824], ['33', 36864, 983040], ['34', 36864, 2073600],
];

async function pickAvcConfig(W, H, fps, bitrate) {
  if (!window.VideoEncoder || !window.VideoFrame || !window.Mp4Muxer) return null;
  const mbs = Math.ceil(W / 16) * Math.ceil(H / 16);
  const level = (AVC_LEVELS.find(([, f, r]) => mbs <= f && mbs * fps <= r) || AVC_LEVELS[AVC_LEVELS.length - 1])[0];
  for (const profile of ['6400', '4d00', '4200']) { // High, Main, Baseline
    const cfg = { codec: `avc1.${profile}${level}`, width: W, height: H, bitrate, framerate: fps,
      avc: { format: 'avc' }, latencyMode: 'quality' };
    try {
      const r = await VideoEncoder.isConfigSupported(cfg);
      if (r.supported) return cfg;
    } catch (e) { /* nächstes Profil */ }
  }
  return null;
}

async function pickAacConfig() {
  if (!window.AudioEncoder || !window.AudioData) return null;
  for (const sampleRate of [48000, 44100]) {
    const cfg = { codec: 'mp4a.40.2', sampleRate, numberOfChannels: 2, bitrate: 192000 };
    try {
      const r = await AudioEncoder.isConfigSupported(cfg);
      if (r.supported) return cfg;
    } catch (e) { /* weiter */ }
  }
  return null;
}

/** Musik mit Ein-/Ausblendung offline in einen Stereo-Puffer rendern (Länge = Videolänge). */
async function renderAudioOffline(total, sampleRate) {
  const len = Math.max(1, Math.ceil(total * sampleRate));
  const oc = new OfflineAudioContext(2, len, sampleRate);
  const end = Math.min(total, state.audio.buffer.duration);
  const src = oc.createBufferSource();
  src.buffer = state.audio.buffer;
  const gain = oc.createGain();
  src.connect(gain).connect(oc.destination);
  scheduleEnvelope(gain.gain, 0, 0, end);
  src.start(0, 0, end);
  return oc.startRendering();
}

const nextTick = () => new Promise((r) => setTimeout(r, 0));

async function exportWebCodecs(tl, exp, progress) {
  const W = canvas.width, H = canvas.height, fps = S.fps;
  const vbr = Math.round(W * H * fps * S.quality);
  const vcfg = await pickAvcConfig(W, H, fps, vbr);
  if (!vcfg) return null;
  const acfg = state.audio ? await pickAacConfig() : null;
  if (state.audio && !acfg) return null; // kein AAC-Encoder -> Ersatzweg mit Ton nehmen

  const muxer = new Mp4Muxer.Muxer({
    target: new Mp4Muxer.ArrayBufferTarget(),
    video: { codec: 'avc', width: W, height: H, frameRate: fps },
    audio: acfg ? { codec: acfg.codec === 'opus' ? 'opus' : 'aac', sampleRate: acfg.sampleRate, numberOfChannels: 2 } : undefined,
    fastStart: 'in-memory', // „moov“ am Dateianfang – wie bei Kamera-Videos
    firstTimestampBehavior: 'offset',
  });
  let failure = null;
  const venc = new VideoEncoder({ output: (c, m) => muxer.addVideoChunk(c, m), error: (e) => { failure = e; } });
  venc.configure(vcfg);

  const frames = Math.max(1, Math.round(tl.total * fps));
  const frameDur = 1e6 / fps;
  const keyEvery = fps * 2;
  for (let f = 0; f < frames; f++) {
    if (exp.cancelled) { try { venc.close(); } catch (e) { /* */ } return 'cancelled'; }
    if (failure) throw failure;
    const t = f / fps;
    // Sicherstellen, dass die Bilder in voller Auflösung geladen sind (nie unscharfe Vorschau im Video)
    const idx = Math.min(tl.N - 1, Math.floor(t / tl.D));
    manageCache(idx);
    const need = [state.images[idx], state.images[idx + 1]].filter((im) => im && !im.full && !im.failed);
    if (need.length) await Promise.all(need.map(ensureFull));
    renderFrame(t);
    const vf = new VideoFrame(canvas, { timestamp: Math.round(f * frameDur), duration: Math.round(frameDur) });
    venc.encode(vf, { keyFrame: f % keyEvery === 0 });
    vf.close();
    while (venc.encodeQueueSize > 8) await new Promise((r) => setTimeout(r, 2));
    if (f % 5 === 0) { progress(t, (f + 1) / frames * (acfg ? 0.95 : 1)); await nextTick(); }
  }
  await venc.flush();
  venc.close();
  if (failure) throw failure;

  if (acfg) {
    progress(tl.total, 0.96, 'Ton wird codiert…');
    const buf = await renderAudioOffline(tl.total, acfg.sampleRate);
    const aenc = new AudioEncoder({ output: (c, m) => muxer.addAudioChunk(c, m), error: (e) => { failure = e; } });
    aenc.configure(acfg);
    const L = buf.getChannelData(0), R = buf.getChannelData(1);
    const step = acfg.sampleRate; // 1 Sekunde pro Block
    for (let o = 0; o < buf.length; o += step) {
      if (exp.cancelled) { try { aenc.close(); } catch (e) { /* */ } return 'cancelled'; }
      const n = Math.min(step, buf.length - o);
      const data = new Float32Array(n * 2);
      data.set(L.subarray(o, o + n), 0);
      data.set(R.subarray(o, o + n), n);
      const ad = new AudioData({ format: 'f32-planar', sampleRate: acfg.sampleRate, numberOfFrames: n,
        numberOfChannels: 2, timestamp: Math.round(o / acfg.sampleRate * 1e6), data });
      aenc.encode(ad);
      ad.close();
      if (aenc.encodeQueueSize > 8) await new Promise((r) => setTimeout(r, 2));
    }
    await aenc.flush();
    aenc.close();
    if (failure) throw failure;
  }
  muxer.finalize();
  return { blob: new Blob([muxer.target.buffer], { type: 'video/mp4' }), ext: 'mp4', label: acfg ? 'MP4 (H.264 + AAC-Ton)' : 'MP4 (H.264)' };
}

/* ----- Export B (Ersatz): MediaRecorder in Echtzeit, falls WebCodecs fehlt. */
async function exportRecorder(tl, exp, progress) {
  if (!window.MediaRecorder || !canvas.captureStream) return null;
  const mime = pickMime();
  const ext = mime.startsWith('video/mp4') ? 'mp4' : 'webm';
  $('#exportNote').textContent = IS_MOBILE
    ? 'Bitte Bildschirm nicht sperren und die App nicht wechseln. Dieser Browser exportiert in Echtzeit (so lang wie das Video).'
    : 'Bitte diesen Tab im Vordergrund lassen. Dieser Browser exportiert in Echtzeit (so lang wie das Video).';
  manageCache(0, true);
  await Promise.all(state.images.slice(0, 5).map(ensureFull));
  const a = getActx();
  await a.resume();
  renderFrame(0);
  const stream = canvas.captureStream(S.fps);
  let dest = null;
  if (state.audio) {
    dest = a.createMediaStreamDestination();
    stream.addTrack(dest.stream.getAudioTracks()[0]);
  }
  const vbr = Math.round(canvas.width * canvas.height * S.fps * S.quality);
  let rec;
  try {
    rec = new MediaRecorder(stream, { mimeType: mime || undefined, videoBitsPerSecond: vbr, audioBitsPerSecond: 256000 });
  } catch (e) {
    rec = new MediaRecorder(stream);
  }
  const chunks = [];
  rec.ondataavailable = (e) => { if (e.data && e.data.size) chunks.push(e.data); };
  const stopped = new Promise((r) => { rec.onstop = r; });
  if (IS_IOS) rec.start(); else rec.start(1000);
  const node = dest ? startAudio(0, dest) : null;
  const t0 = node ? node.startCtx : a.currentTime;
  let stopTicker = null;
  await new Promise((resolve) => {
    stopTicker = makeTicker(S.fps, () => {
      if (exp.cancelled) { resolve(); return; }
      const t = Math.max(0, a.currentTime - t0);
      renderFrame(t);
      progress(t, clamp(t / tl.total, 0, 1), document.hidden ? '⚠ App/Tab ist im Hintergrund – Video wird unvollständig!' : '');
      if (t >= tl.total + 0.15) resolve();
    });
  });
  stopTicker();
  stopAudioNode(node);
  if (rec.state !== 'inactive') rec.stop();
  await stopped;
  stream.getTracks().forEach((tr) => tr.stop());
  if (exp.cancelled) return 'cancelled';
  return { blob: new Blob(chunks, { type: (mime || 'video/webm').split(';')[0] }), ext, label: ext.toUpperCase() };
}

async function startExport() {
  const tl = getTimeline();
  if (!tl.N || state.exporting) return;
  pause();
  readSettings();
  applyResolution();

  $('#exportModal').hidden = false;
  $('#exportResult').hidden = true;
  $('#exportRunningActions').hidden = false;
  $('#exportNote').hidden = false;
  $('#exportTitle').textContent = 'Video wird erstellt…';
  $('#exportStatus').textContent = 'Vorbereitung…';
  $('#exportBar').style.width = '0%';
  $('#exportNote').textContent = IS_MOBILE
    ? 'Bitte Bildschirm nicht sperren und die App nicht wechseln, bis der Export fertig ist.'
    : 'Bitte diesen Tab geöffnet lassen, bis der Export fertig ist.';

  let wakeLock = null;
  try { if (navigator.wakeLock) wakeLock = await navigator.wakeLock.request('screen'); } catch (e) { /* nicht verfügbar */ }

  const exp = { cancelled: false };
  state.exporting = exp;
  updateControls();
  const started = performance.now();
  const progress = (t, frac, extra = '') => {
    state.t = t;
    updateTime();
    $('#exportBar').style.width = (frac * 100).toFixed(1) + '%';
    const el = (performance.now() - started) / 1000;
    const eta = frac > 0.02 ? el / frac - el : NaN;
    $('#exportStatus').textContent = `${Math.round(frac * 100)} % · ${canvas.width}×${canvas.height} · ${S.fps} fps` +
      (isFinite(eta) ? ` · noch ca. ${fmtTime(eta)}` : '') + (extra ? ' · ' + extra : '');
  };

  let result = null;
  try {
    result = await exportWebCodecs(tl, exp, progress);
  } catch (e) {
    console.warn('WebCodecs-Export fehlgeschlagen, nutze Ersatzweg:', e);
    result = null;
  }
  if (!result && !exp.cancelled) {
    try {
      result = await exportRecorder(tl, exp, progress);
    } catch (e) {
      console.warn(e);
      result = null;
    }
  }
  if (wakeLock) wakeLock.release().catch(() => {});
  state.exporting = null;
  updateControls();

  if (exp.cancelled || result === 'cancelled') { $('#exportModal').hidden = true; return; }
  if (!result) {
    $('#exportModal').hidden = true;
    notify('Dieser Browser unterstützt keinen Video-Export. Bitte aktuelles Safari, Chrome oder Edge verwenden.');
    return;
  }

  const { blob, ext, label } = result;
  const url = URL.createObjectURL(blob);
  const prev = $('#downloadLink').href;
  if (prev && prev.startsWith('blob:')) URL.revokeObjectURL(prev);
  const date = new Date().toISOString().slice(0, 10);
  const base = (S.introTitle || 'diashow').replace(/[^\wäöüÄÖÜß\- ]+/g, '').trim().replace(/\s+/g, '_') || 'diashow';
  const fileName = `${base}_${date}.${ext}`;
  $('#downloadLink').href = url;
  $('#downloadLink').download = fileName;
  setupShare(blob, fileName);
  $('#resultVideo').src = url;
  $('#exportTitle').textContent = '✅ Video fertig!';
  $('#exportStatus').textContent = `${(blob.size / 1048576).toFixed(1)} MB · ${canvas.width}×${canvas.height} · ${label}`;
  $('#exportBar').style.width = '100%';
  $('#exportResult').hidden = false;
  $('#exportRunningActions').hidden = true;
  $('#exportNote').hidden = true;
}

/* ---------------------------------------------------------------- Meldungen */
let notifyTimer = null;
function notify(msg) {
  const el = $('#toast');
  el.textContent = msg;
  el.hidden = false;
  clearTimeout(notifyTimer);
  notifyTimer = setTimeout(() => { el.hidden = true; }, 7000);
}

/* ---------------------------------------------------------------- In Galerie speichern */
let shareFile = null;
let exportBlob = null;
let exportName = '';
// Läuft die App als Claude-Artefakt, wird über die Download-Funktion von Claude gespeichert
let downloadsApi = null;
try {
  if (window.claude && typeof window.claude.use === 'function') {
    window.claude.use('downloads').then((d) => { downloadsApi = d; }).catch(() => {});
  }
} catch (e) { /* kein Artefakt */ }

async function saveViaClaude() {
  if (!downloadsApi || !exportBlob) return;
  const btn = $('#saveBtn');
  btn.disabled = true;
  try {
    await downloadsApi.save({ filename: exportName, data: exportBlob });
    $('#saveHint').textContent = '✅ Gespeichert. ' + $('#saveHint').textContent;
  } catch (e) {
    const code = e && e.code;
    if (code === 'declined') { /* Nutzer hat abgebrochen */ }
    else if (code === 'host_unavailable') notify('Diese App kann hier keine Dateien speichern. Bitte das Artefakt im Browser (claude.ai) öffnen.');
    else if (code === 'rate_limited') notify('Bitte einen Moment warten und erneut tippen.');
    else notify('Speichern nicht möglich (' + (code || e.message || 'unbekannt') + ').');
  } finally {
    btn.disabled = false;
  }
}

function setupShare(blob, fileName) {
  shareFile = null;
  exportBlob = blob;
  exportName = fileName;
  const btn = $('#shareBtn');
  btn.hidden = true;
  if (downloadsApi) {
    // Artefakt-Modus: ein Speichern-Knopf über Claude
    $('#saveBtn').hidden = false;
    $('#downloadLink').hidden = true;
    $('#saveHint').textContent = IS_IOS
      ? 'iPhone/iPad: „Video speichern“ antippen. In der Claude-App öffnet sich das Teilen-Menü → „Video sichern“ → das Video ist in der Fotos-App. ' +
        'In Safari landet es stattdessen in der Dateien-App (Downloads): dort das Video öffnen → Teilen ⬆ → „Video sichern“.'
      : IS_ANDROID
        ? 'Android: Das Video wird im Ordner „Download“ gespeichert und erscheint in der Galerie bzw. Google Fotos.'
        : 'Das Video wird in deinem Download-Ordner gespeichert.';
    return;
  }
  $('#saveBtn').hidden = true;
  $('#downloadLink').hidden = false;
  try {
    const f = new File([blob], fileName, { type: blob.type });
    if (navigator.canShare && navigator.canShare({ files: [f] })) { shareFile = f; btn.hidden = false; }
  } catch (e) { /* File-Konstruktor fehlt */ }
  let hint = '';
  if (IS_IOS) {
    hint = shareFile
      ? 'iPhone/iPad: „In Galerie / Fotos speichern“ antippen und im Menü „Video sichern“ wählen – das Video landet in der Fotos-App.'
      : 'iPhone/iPad: „Herunterladen“ antippen – das Video liegt dann in der Dateien-App (Downloads). Dort öffnen → Teilen ⬆ → „Video sichern“.';
    if (!blob.type.includes('mp4')) hint += ' Hinweis: Fotos-App benötigt MP4 – Dateiformat auf MP4 stellen.';
  } else if (IS_ANDROID) {
    hint = 'Android: „Herunterladen“ speichert das Video im Ordner „Download“ – es erscheint dann in der Galerie bzw. Google Fotos.' +
      (shareFile ? ' Alternativ „In Galerie / Fotos speichern“ antippen und Google Fotos oder die Galerie-App wählen.' : '');
  }
  $('#saveHint').textContent = hint;
}

async function shareVideo() {
  if (!shareFile) return;
  try {
    await navigator.share({ files: [shareFile], title: shareFile.name });
  } catch (e) {
    if (e.name !== 'AbortError') notify('Teilen nicht möglich: ' + e.message + '\nBitte „Herunterladen“ verwenden.');
  }
}

function cancelExport() {
  if (state.exporting) state.exporting.cancelled = true;
}

/* ---------------------------------------------------------------- Bildraster */
let dragFrom = -1;
let activeIdx = -1;

function renderGrid() {
  const grid = $('#grid');
  grid.textContent = '';
  activeIdx = -1;
  const frag = document.createDocumentFragment();
  state.images.forEach((img, i) => {
    const el = document.createElement('div');
    el.className = 'item';
    el.draggable = true;
    el.dataset.index = i;
    el.title = img.name;
    const c = document.createElement('canvas');
    c.width = 192; c.height = 120;
    {
      const g = c.getContext('2d');
      g.fillStyle = '#0b0d11';
      g.fillRect(0, 0, c.width, c.height);
      let tw = c.width, th = tw / img.ar;
      if (th > c.height) { th = c.height; tw = th * img.ar; }
      g.drawImage(img.thumb, (c.width - tw) / 2, (c.height - th) / 2, tw, th);
    }
    const num = document.createElement('span');
    num.className = 'num'; num.textContent = i + 1;
    const del = document.createElement('button');
    del.className = 'del'; del.textContent = '✕'; del.title = 'Entfernen';
    const name = document.createElement('span');
    name.className = 'name'; name.textContent = img.name;
    const ml = document.createElement('button');
    ml.className = 'mv l'; ml.textContent = '◀'; ml.title = 'Nach vorne';
    const mr = document.createElement('button');
    mr.className = 'mv r'; mr.textContent = '▶'; mr.title = 'Nach hinten';
    el.append(c, num, del, name, ml, mr);
    frag.appendChild(el);
  });
  grid.appendChild(frag);
}

function highlightItem(idx) {
  if (idx === activeIdx) return;
  const items = $('#grid').children;
  if (items[activeIdx]) items[activeIdx].classList.remove('active');
  if (items[idx]) items[idx].classList.add('active');
  activeIdx = idx;
}

function setupGridEvents() {
  const grid = $('#grid');
  grid.addEventListener('click', (e) => {
    const item = e.target.closest('.item');
    if (!item) return;
    const i = +item.dataset.index;
    if (e.target.classList.contains('del')) {
      pause();
      releaseFull(state.images[i]);
      state.images.splice(i, 1);
      afterImagesChanged();
      return;
    }
    if (e.target.classList.contains('mv')) {
      const j = i + (e.target.classList.contains('l') ? -1 : 1);
      if (j < 0 || j >= state.images.length) return;
      pause();
      [state.images[i], state.images[j]] = [state.images[j], state.images[i]];
      afterImagesChanged();
      const tl2 = getTimeline();
      seek(j * tl2.D + Math.min(tl2.D * 0.4, 0.5));
      return;
    }
    const tl = getTimeline();
    seek(i * tl.D + Math.min(tl.D * 0.4, 0.5));
  });
  grid.addEventListener('dragstart', (e) => {
    const item = e.target.closest('.item');
    if (!item) return;
    dragFrom = +item.dataset.index;
    item.classList.add('dragging');
    e.dataTransfer.effectAllowed = 'move';
    e.dataTransfer.setData('text/plain', String(dragFrom));
  });
  grid.addEventListener('dragend', () => {
    dragFrom = -1;
    grid.querySelectorAll('.dragging,.drop-before,.drop-after').forEach((x) => x.classList.remove('dragging', 'drop-before', 'drop-after'));
  });
  const dropPos = (e, item) => {
    const r = item.getBoundingClientRect();
    return e.clientX > r.left + r.width / 2 ? 'after' : 'before';
  };
  grid.addEventListener('dragover', (e) => {
    if (dragFrom < 0) return;
    const item = e.target.closest('.item');
    e.preventDefault();
    grid.querySelectorAll('.drop-before,.drop-after').forEach((x) => x.classList.remove('drop-before', 'drop-after'));
    if (item) item.classList.add('drop-' + dropPos(e, item));
  });
  grid.addEventListener('drop', (e) => {
    if (dragFrom < 0) return;
    e.preventDefault();
    e.stopPropagation();
    const item = e.target.closest('.item');
    let to = item ? +item.dataset.index + (dropPos(e, item) === 'after' ? 1 : 0) : state.images.length;
    const [moved] = state.images.splice(dragFrom, 1);
    if (to > dragFrom) to--;
    state.images.splice(to, 0, moved);
    dragFrom = -1;
    afterImagesChanged();
  });
}

function afterImagesChanged() {
  applyResolution(); // bei "Automatisch" Format an die Bilder anpassen
  lastCacheIdx = -1;
  renderGrid();
  const tl = getTimeline();
  state.t = clamp(state.t, 0, tl.total);
  updateInfo();
  updateControls();
  drawWaveform();
  renderFrame(state.t);
}

/* ---------------------------------------------------------------- UI-Status */
function updateInfo() {
  const tl = getTimeline();
  $('#imgCount').textContent = tl.N;
  if (!tl.N) {
    $('#topInfo').textContent = state.audio ? 'Musik geladen – jetzt Bilder hinzufügen' : 'Keine Bilder geladen';
  } else {
    let txt = `${tl.N} Bilder · ${tl.D.toFixed(2)} s pro Bild · Gesamtlänge ${fmtTime(tl.total)}`;
    if (S.resolution === 'auto') txt += ` · Format: ${autoFormat().name} (automatisch)`;
    if (state.audio && S.durationMode === 'fixed' && tl.total > state.audio.buffer.duration + 0.5) txt += ' · ⚠ Video länger als Musik';
    if (tl.D < 1.2) txt += ' · ⚠ sehr kurze Bilddauer';
    $('#topInfo').textContent = txt;
  }
  updateTime();
}

function updateControls() {
  const has = state.images.length > 0;
  const busy = !!state.exporting;
  $('#exportBtn').disabled = !has || busy;
  $('#mbExport').disabled = !has || busy;
  $('#mbPlay').disabled = !has || busy;
  $('#playBtn').disabled = !has || busy;
  $('#scrub').disabled = !has || busy;
  $('#emptyHint').hidden = has;
  readSettings();
}

let loaderShown = false;
function showLoader(text, frac) {
  if (!loaderShown) { $('#loader').hidden = false; loaderShown = true; }
  $('#loaderText').textContent = text;
  $('#loaderBar').style.width = (frac * 100).toFixed(0) + '%';
}
function hideLoader() { $('#loader').hidden = true; loaderShown = false; }

/* ---------------------------------------------------------------- Ereignisse */
let scrubbing = false;

function handleFiles(files) {
  const list = [...files];
  const audio = list.find(isAudioFile);
  const imgs = list.filter(isImageFile);
  (async () => {
    if (audio) await loadAudio(audio);
    if (imgs.length) await addImages(imgs);
  })();
}

function init() {
  loadStoredSettings();
  readSettings();
  applyResolution();

  for (const id of SETTING_IDS) {
    const el = $('#' + id);
    el.addEventListener(el.type === 'text' ? 'input' : 'change', onSettingsChange);
    if (el.type === 'range') el.addEventListener('input', onSettingsChange);
  }

  $('#imgInput').addEventListener('change', (e) => { addImages(e.target.files); e.target.value = ''; });
  $('#audioInput').addEventListener('change', (e) => { if (e.target.files[0]) loadAudio(e.target.files[0]); });
  $('#removeAudio').addEventListener('click', removeAudio);

  // Datei-Drag&Drop überall auf der Seite
  const dropTargets = [$('#imgDrop'), $('#audioDrop'), $('#stage')];
  document.addEventListener('dragover', (e) => {
    if (dragFrom >= 0) return;
    e.preventDefault();
    const t = dropTargets.find((d) => d.contains(e.target));
    dropTargets.forEach((d) => d.classList.toggle('over', d === t));
  });
  document.addEventListener('dragleave', (e) => {
    if (!e.relatedTarget) dropTargets.forEach((d) => d.classList.remove('over'));
  });
  document.addEventListener('drop', (e) => {
    dropTargets.forEach((d) => d.classList.remove('over'));
    if (dragFrom >= 0) return;
    e.preventDefault();
    if (e.dataTransfer.files.length) handleFiles(e.dataTransfer.files);
  });

  $('#playBtn').addEventListener('click', () => (state.playing ? pause() : play()));
  const scrub = $('#scrub');
  scrub.addEventListener('input', () => {
    scrubbing = true;
    const tl = getTimeline();
    pause();
    state.t = (scrub.value / 1000) * tl.total;
    renderFrame(state.t);
    $('#timeLabel').textContent = `${fmtTime(state.t)} / ${fmtTime(tl.total)}`;
  });
  scrub.addEventListener('change', () => { scrubbing = false; });

  document.addEventListener('keydown', (e) => {
    if (e.code === 'Space' && !/INPUT|SELECT|TEXTAREA|BUTTON/.test(document.activeElement.tagName)) {
      e.preventDefault();
      state.playing ? pause() : play();
    }
  });

  const reorder = (fn) => { pause(); fn(); afterImagesChanged(); };
  $('#sortName').addEventListener('click', () => reorder(() => state.images.sort((a, b) => collator.compare(a.name, b.name))));
  $('#sortDate').addEventListener('click', () => reorder(() => state.images.sort((a, b) => a.file.lastModified - b.file.lastModified)));
  $('#reverse').addEventListener('click', () => reorder(() => state.images.reverse()));
  $('#shuffle').addEventListener('click', () => reorder(() => {
    const arr = state.images;
    for (let i = arr.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [arr[i], arr[j]] = [arr[j], arr[i]]; }
  }));
  let clearArmed = null;
  $('#clearAll').addEventListener('click', () => {
    const btn = $('#clearAll');
    if (!state.images.length) return;
    if (!clearArmed) {
      // Zweimal tippen statt confirm() (funktioniert auch im eingebetteten Rahmen)
      btn.textContent = 'Wirklich alle entfernen?';
      clearArmed = setTimeout(() => { btn.textContent = 'Alle entfernen'; clearArmed = null; }, 3000);
      return;
    }
    clearTimeout(clearArmed); clearArmed = null;
    btn.textContent = 'Alle entfernen';
    reorder(() => { purgeCache(); state.images = []; state.t = 0; });
  });

  $('#exportBtn').addEventListener('click', startExport);
  $('#cancelExport').addEventListener('click', cancelExport);
  $('#closeExport').addEventListener('click', () => {
    $('#exportModal').hidden = true;
    $('#resultVideo').pause();
  });

  $('#shareBtn').addEventListener('click', shareVideo);
  $('#saveBtn').addEventListener('click', saveViaClaude);
  $('#mbImages').addEventListener('click', () => $('#imgInput').click());
  $('#mbAudio').addEventListener('click', () => $('#audioInput').click());
  $('#mbPlay').addEventListener('click', () => (state.playing ? pause() : play()));
  $('#mbSettings').addEventListener('click', () => $('#settingsStart').scrollIntoView({ behavior: 'smooth' }));
  $('#mbExport').addEventListener('click', startExport);

  if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost')) {
    navigator.serviceWorker.register('sw.js').catch(() => {});
  }

  setupGridEvents();
  updateInfo();
  updateControls();
  renderFrame(0);
}

init();
