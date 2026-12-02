/* VOIDLANCE: an original neon arcade shooter.
   All art is drawn in code and all sound is synthesised with WebAudio.
   No ads, no purchases, no tracking, no network calls. */
(() => {
'use strict';

// ---------------------------------------------------------------- constants
const W = 420, H = 600, PLAYER_Y = 556, STEP = 1 / 120;
const BUNKER_Y = 478, BREACH_Y = 522, HUD_H = 44;
const DEBUG = /[?&]debug\b/.test(location.search);
const C = {
  cyan: '#5ff6ff', cyanHi: '#dffeff', mag: '#ff4fd8', lime: '#9dff3a', amber: '#ffb020',
  violet: '#b57bff', gold: '#ffd166', white: '#f4fbff', void: '#05030b', dim: '#6c7aa8'
};
const FONT = '"Avenir Next","Futura","Segoe UI","Trebuchet MS",system-ui,sans-serif';
const MONO = '"SF Mono","Menlo","Consolas","DejaVu Sans Mono",ui-monospace,monospace';
const TAU = Math.PI * 2;

const canvas = document.getElementById('game');
const ctx = canvas.getContext('2d');
const safeProbe = document.getElementById('safe');

const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const lerp = (a, b, t) => a + (b - a) * t;
const rand = (a, b) => a + Math.random() * (b - a);
const easeOut = t => 1 - Math.pow(1 - clamp(t, 0, 1), 3);
const pad2 = n => (n < 10 ? '0' : '') + n;

// ---------------------------------------------------------------- storage
const STORE_KEY = 'voidlance.v1';
function loadStore() {
  const base = { scores: [], last: 'AAA', muted: false, autofire: false };
  try {
    const s = JSON.parse(localStorage.getItem(STORE_KEY));
    if (s && Array.isArray(s.scores)) {
      s.scores = s.scores.filter(r => r && typeof r.s === 'number' && typeof r.n === 'string').slice(0, 10);
      return Object.assign(base, s);
    }
  } catch (e) { /* corrupt or unavailable storage: start fresh */ }
  return base;
}
let store = loadStore();
function saveStore() { try { localStorage.setItem(STORE_KEY, JSON.stringify(store)); } catch (e) { /* private mode */ } }
const hiScore = () => (store.scores.length ? store.scores[0].s : 0);
const qualifies = s => s > 0 && (store.scores.length < 10 || s > store.scores[store.scores.length - 1].s);
function recordScore(name, s, w) {
  const entry = { n: name, s, w, t: Date.now() };
  store.scores.push(entry);
  store.scores.sort((a, b) => b.s - a.s || a.t - b.t);
  store.scores.length = Math.min(store.scores.length, 10);
  store.last = name;
  saveStore();
  return store.scores.indexOf(entry);
}

// ---------------------------------------------------------------- audio
const Sfx = (() => {
  let ac = null, master = null, noiseBuf = null, lastShot = 0, lastEnemy = 0, runnerNodes = null;
  function unlock() {
    try {
      if (!ac) {
        const AC = window.AudioContext || window.webkitAudioContext;
        if (!AC) return;
        ac = new AC();
        master = ac.createGain();
        master.gain.value = store.muted ? 0 : 0.55;
        const comp = ac.createDynamicsCompressor();
        master.connect(comp); comp.connect(ac.destination);
        noiseBuf = ac.createBuffer(1, Math.floor(ac.sampleRate * 1.2), ac.sampleRate);
        const d = noiseBuf.getChannelData(0);
        for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
      }
      if (ac.state === 'suspended') ac.resume();
    } catch (e) { ac = null; }
  }
  const ok = () => ac && !store.muted && ac.state === 'running';
  function setMuted(m) {
    if (!ac) return;
    master.gain.setTargetAtTime(m ? 0 : 0.55, ac.currentTime, 0.02);
    if (m) runner(false);
  }
  function tone(type, f0, f1, dur, vol, delay = 0) {
    if (!ok()) return;
    const t = ac.currentTime + delay, o = ac.createOscillator(), g = ac.createGain();
    o.type = type;
    o.frequency.setValueAtTime(f0, t);
    if (f1 !== f0) o.frequency.exponentialRampToValueAtTime(Math.max(f1, 1), t + dur);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(vol, t + 0.005);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g); g.connect(master); o.start(t); o.stop(t + dur + 0.03);
  }
  function noise(dur, vol, freq, q = 1, delay = 0) {
    if (!ok()) return;
    const t = ac.currentTime + delay, s = ac.createBufferSource(), f = ac.createBiquadFilter(), g = ac.createGain();
    s.buffer = noiseBuf;
    f.type = 'bandpass'; f.Q.value = q;
    f.frequency.setValueAtTime(freq, t);
    f.frequency.exponentialRampToValueAtTime(Math.max(60, freq * 0.25), t + dur);
    g.gain.setValueAtTime(vol, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    s.connect(f); f.connect(g); g.connect(master); s.start(t); s.stop(t + dur + 0.03);
  }
  function runner(on) {
    if (!ac) return;
    if (on && !runnerNodes && ok()) {
      const o = ac.createOscillator(), lfo = ac.createOscillator(), lg = ac.createGain(), g = ac.createGain();
      o.type = 'triangle'; o.frequency.value = 520;
      lfo.frequency.value = 7; lg.gain.value = 60;
      lfo.connect(lg); lg.connect(o.frequency);
      g.gain.value = 0.0001; g.gain.setTargetAtTime(0.035, ac.currentTime, 0.1);
      o.connect(g); g.connect(master); o.start(); lfo.start();
      runnerNodes = { o, lfo, g };
    } else if (!on && runnerNodes) {
      const n = runnerNodes; runnerNodes = null;
      n.g.gain.setTargetAtTime(0.0001, ac.currentTime, 0.05);
      n.o.stop(ac.currentTime + 0.3); n.lfo.stop(ac.currentTime + 0.3);
    }
  }
  return {
    unlock, setMuted, runner,
    shoot() { if (!ok() || ac.currentTime - lastShot < 0.05) return; lastShot = ac.currentTime; tone('square', 1400, 480, 0.07, 0.045); },
    enemyShot() { if (!ok() || ac.currentTime - lastEnemy < 0.12) return; lastEnemy = ac.currentTime; tone('sine', 340, 170, 0.1, 0.03); },
    pop(p = 1) { noise(0.14, 0.2, 2200 * p, 1.4); tone('triangle', 720 * p, 200 * p, 0.12, 0.06); },
    clink() { tone('sine', 2400, 1900, 0.05, 0.03); },
    shieldHit() { tone('sine', 900, 1400, 0.15, 0.08); noise(0.12, 0.1, 3000, 2); },
    hurt() { noise(0.8, 0.45, 900, 0.7); tone('sawtooth', 240, 36, 0.7, 0.1); },
    power() { [523, 659, 784, 1046].forEach((f, i) => tone('triangle', f, f, 0.12, 0.08, i * 0.055)); },
    life() { [392, 523, 659, 784, 1046, 1318].forEach((f, i) => tone('square', f, f, 0.09, 0.04, i * 0.07)); },
    clear() { [440, 554, 659, 880].forEach((f, i) => tone('triangle', f, f * 1.01, 0.2, 0.07, i * 0.09)); },
    alarm() { for (let i = 0; i < 3; i++) { tone('sawtooth', 330, 330, 0.2, 0.05, i * 0.5); tone('sawtooth', 220, 220, 0.2, 0.05, i * 0.5 + 0.25); } },
    boom() { noise(1.1, 0.5, 700, 0.6); tone('sine', 140, 30, 1.0, 0.22); },
    coreBreak() { noise(0.5, 0.35, 1500, 0.8); tone('square', 600, 90, 0.4, 0.06); },
    ui() { tone('triangle', 880, 1320, 0.06, 0.05); },
    runnerHit() { [1318, 988, 1568].forEach((f, i) => tone('square', f, f, 0.08, 0.05, i * 0.06)); },
    dive() { tone('sawtooth', 900, 300, 0.35, 0.025); }
  };
})();

// ---------------------------------------------------------------- layout
let cssW = 0, cssH = 0, dpr = 1, scale = 1, ox = 0, oy = 0, layoutMode = 'portrait';
let safe = { t: 0, r: 0, b: 0, l: 0 };
let fireBtn = { x: 0, y: 0, r: 40 };
let dragHint = { x: 0, y: 0, w: 0, h: 0 };
let hudBtns = [];      // screen-space circles {id,x,y,r}
let hudBox = null;     // landscape score-panel box (right gutter)

function readSafe() {
  const cs = getComputedStyle(safeProbe);
  safe = {
    t: parseFloat(cs.paddingTop) || 0, r: parseFloat(cs.paddingRight) || 0,
    b: parseFloat(cs.paddingBottom) || 0, l: parseFloat(cs.paddingLeft) || 0
  };
}
const toScreen = (x, y) => ({ x: ox + x * scale, y: oy + y * scale });
const toWorld = (x, y) => ({ x: (x - ox) / scale, y: (y - oy) / scale });

function resize() {
  readSafe();
  cssW = Math.max(1, window.innerWidth); cssH = Math.max(1, window.innerHeight);
  dpr = Math.min(window.devicePixelRatio || 1, 3);
  canvas.width = Math.round(cssW * dpr); canvas.height = Math.round(cssH * dpr);
  canvas.style.width = cssW + 'px'; canvas.style.height = cssH + 'px';
  const aw = cssW - safe.l - safe.r, ah = cssH - safe.t - safe.b;
  let s = ah / H, fw = W * s;
  const gutter = (aw - fw) / 2;
  if (cssW > cssH && gutter >= 120) {
    layoutMode = 'landscape';
    scale = s; ox = safe.l + gutter; oy = safe.t;
    const r = clamp(gutter * 0.3, 44, 72);
    fireBtn = { x: safe.l + gutter / 2, y: safe.t + ah - r - 22, r };
    dragHint = { x: ox + fw + 14, y: safe.t + ah - 74, w: gutter - 28, h: 50 };
    const br = 22, by = safe.t + 30;
    hudBtns = [{ id: 'mute', x: safe.l + gutter / 2 - 30, y: by, r: br }, { id: 'pause', x: safe.l + gutter / 2 + 30, y: by, r: br }];
    hudBox = { x: ox + fw + 16, y: safe.t + 14, w: gutter - 32 };
  } else {
    layoutMode = 'portrait';
    const barH = clamp(ah * 0.14, 96, 140);
    const fh = ah - barH;
    s = Math.min(aw / W, fh / H); fw = W * s;
    scale = s; ox = safe.l + (aw - fw) / 2; oy = safe.t + (fh - H * s) / 2;
    const r = clamp(barH * 0.4, 38, 54);
    fireBtn = { x: safe.l + r + 18, y: safe.t + ah - barH / 2, r };
    dragHint = { x: safe.l + 2 * r + 40, y: safe.t + ah - barH / 2 - 22, w: Math.max(60, aw - 2 * r - 56), h: 44 };
    const m = toScreen(360, 22), p = toScreen(398, 22);
    hudBtns = [{ id: 'mute', x: m.x, y: m.y, r: Math.max(17 * scale, 22) }, { id: 'pause', x: p.x, y: p.y, r: Math.max(17 * scale, 22) }];
    hudBox = null;
  }
  buildSprites();
  buildBackground();
  for (const b of bunkers) b.dirty = true;
}

// ---------------------------------------------------------------- sprites (all drawn in code)
function poly(c, pts) { c.beginPath(); c.moveTo(pts[0][0], pts[0][1]); for (let i = 1; i < pts.length; i++) c.lineTo(pts[i][0], pts[i][1]); c.closePath(); }
function hexPts(r, rot = 0, sx = 1, sy = 1) { const p = []; for (let i = 0; i < 6; i++) { const a = rot + i * Math.PI / 3; p.push([Math.cos(a) * r * sx, Math.sin(a) * r * sy]); } return p; }

function drawLance(c) {
  c.lineJoin = 'round';
  c.fillStyle = '#06263a'; c.strokeStyle = C.cyan; c.lineWidth = 1.4;
  poly(c, [[0, -6], [7, 2], [18, 11], [18, 15], [7, 12], [0, 14], [-7, 12], [-18, 15], [-18, 11], [-7, 2]]); c.fill(); c.stroke();
  for (const s of [1, -1]) {
    poly(c, [[s * 9, -17], [s * 11.5, -4], [s * 12, 7], [s * 7.5, 9], [s * 7, -3]]);
    c.fillStyle = '#0a3a55'; c.fill(); c.strokeStyle = C.cyanHi; c.stroke();
  }
  poly(c, [[0, -14], [3.2, -3], [3.5, 12], [0, 15], [-3.5, 12], [-3.2, -3]]);
  c.fillStyle = '#0f4f70'; c.fill(); c.strokeStyle = C.cyanHi; c.stroke();
  poly(c, [[0, -9], [1.6, -3], [0, 1], [-1.6, -3]]); c.fillStyle = '#e9ffff'; c.fill();
  c.strokeStyle = C.mag; c.lineWidth = 1; c.beginPath();
  c.moveTo(10, 10); c.lineTo(15, 12.5); c.moveTo(-10, 10); c.lineTo(-15, 12.5); c.stroke();
  c.fillStyle = '#ffb347'; c.beginPath(); c.ellipse(0, 15.5, 2.4, 1.6, 0, 0, TAU); c.fill();
}
function drawShard(c) {
  c.lineJoin = 'round'; c.rotate(0.18);
  poly(c, [[0, -12], [6.5, -4], [5, 7], [0, 12], [-5.5, 6], [-7, -5]]);
  c.fillStyle = '#3d0a35'; c.fill(); c.strokeStyle = C.mag; c.lineWidth = 1.6; c.stroke();
  c.strokeStyle = 'rgba(255,150,236,0.75)'; c.lineWidth = 0.8; c.beginPath();
  c.moveTo(0, -12); c.lineTo(-1, 3); c.lineTo(0, 12);
  c.moveTo(-7, -5); c.lineTo(-1, 3); c.lineTo(5, 7);
  c.moveTo(6.5, -4); c.lineTo(-1, 3); c.stroke();
  c.fillStyle = '#c8ffff'; c.beginPath(); c.arc(1.5, -1.5, 1.8, 0, TAU); c.fill();
}
function drawGyroid(c) {
  c.strokeStyle = C.lime; c.lineWidth = 3.2; c.beginPath(); c.ellipse(0, 0, 12, 7, 0, 0, TAU); c.stroke();
  c.strokeStyle = '#d6ff9e'; c.lineWidth = 1; c.beginPath(); c.ellipse(0, 0, 8.5, 4.4, 0, 0, TAU); c.stroke();
  c.strokeStyle = 'rgba(157,255,58,0.55)'; c.lineWidth = 1.1;
  c.beginPath(); c.ellipse(0, 0, 14.5, 9, 0, -2.7, -1.9); c.stroke();
  c.beginPath(); c.ellipse(0, 0, 14.5, 9, 0, 0.45, 1.25); c.stroke();
  const g = c.createRadialGradient(0, 0, 0, 0, 0, 4.6);
  g.addColorStop(0, '#ffffff'); g.addColorStop(0.5, '#7ffcff'); g.addColorStop(1, 'rgba(95,246,255,0)');
  c.fillStyle = g; c.beginPath(); c.arc(0, 0, 4.6, 0, TAU); c.fill();
}
function drawPrism(c) {
  c.lineJoin = 'round';
  for (const s of [1, -1]) { poly(c, [[s * 6, -1], [s * 13, -4], [s * 11, 1], [s * 6, 3]]); c.fillStyle = 'rgba(181,123,255,0.55)'; c.fill(); }
  poly(c, [[0, -15], [6.5, -1], [0, 13], [-6.5, -1]]);
  c.fillStyle = '#24104a'; c.fill(); c.strokeStyle = C.violet; c.lineWidth = 1.6; c.stroke();
  c.strokeStyle = 'rgba(225,200,255,0.8)'; c.lineWidth = 0.8; c.beginPath();
  c.moveTo(0, -15); c.lineTo(0, 13); c.moveTo(-6.5, -1); c.lineTo(6.5, -1); c.stroke();
  c.fillStyle = '#efe2ff'; c.beginPath(); c.arc(0, -1, 1.7, 0, TAU); c.fill();
}
function drawWarden(c) {
  c.lineJoin = 'round'; c.fillStyle = C.amber;
  for (const [x, h] of [[-7, 7], [0, 10], [7, 7]]) { poly(c, [[x - 2.6, -4], [x, -4 - h], [x + 2.6, -4]]); c.fill(); }
  c.save(); c.translate(0, 3);
  poly(c, hexPts(12, 0, 1, 0.85)); c.fillStyle = '#3a2300'; c.fill(); c.strokeStyle = C.amber; c.lineWidth = 1.8; c.stroke();
  poly(c, hexPts(7, 0, 1, 0.85)); c.strokeStyle = 'rgba(255,214,130,0.6)'; c.lineWidth = 0.8; c.stroke();
  c.fillStyle = '#110800'; c.fillRect(-7, 0.4, 14, 3.4);
  c.fillStyle = '#ff7a1a'; c.fillRect(-5, 1.4, 10, 1.4);
  c.restore();
}
function drawRunner(c) {
  c.save(); c.scale(1, 0.55);
  c.fillStyle = C.gold; c.beginPath(); c.arc(0, 0, 22, 0, TAU); c.fill();
  c.globalCompositeOperation = 'destination-out'; c.beginPath(); c.arc(-9, 0, 19, 0, TAU); c.fill();
  c.globalCompositeOperation = 'source-atop'; c.fillStyle = '#5b2a9a'; c.beginPath(); c.arc(2.5, 0, 17.5, 0, TAU); c.fill();
  c.globalCompositeOperation = 'source-over'; c.restore();
  c.fillStyle = '#fff3c4';
  for (const [x, y] of [[15.5, -3.5], [17.5, 0], [15.5, 3.5]]) { c.beginPath(); c.arc(x, y, 1.1, 0, TAU); c.fill(); }
}
function drawCore(c, col, dark, hi) {
  c.lineJoin = 'round';
  const P = hexPts(17, -Math.PI / 2);
  c.fillStyle = col;
  for (let i = 0; i < 6; i++) {
    const a = -Math.PI / 2 + i * Math.PI / 3, x = Math.cos(a), y = Math.sin(a), px = -y, py = x;
    poly(c, [[x * 14 + px * 4.5, y * 14 + py * 4.5], [x * 26, y * 26], [x * 14 - px * 4.5, y * 14 - py * 4.5]]);
    c.globalAlpha = 0.85; c.fill(); c.globalAlpha = 1;
  }
  poly(c, P); c.fillStyle = dark; c.fill(); c.strokeStyle = col; c.lineWidth = 2.2; c.stroke();
  poly(c, hexPts(10, -Math.PI / 2)); c.fillStyle = col; c.globalAlpha = 0.5; c.fill(); c.globalAlpha = 1;
  c.strokeStyle = hi; c.lineWidth = 1.2; c.stroke();
  c.strokeStyle = 'rgba(255,255,255,0.35)'; c.lineWidth = 0.8; c.beginPath();
  for (const [x, y] of P) { c.moveTo(x, y); c.lineTo(x * 0.59, y * 0.59); }
  c.stroke();
  const g = c.createRadialGradient(0, 0, 0, 0, 0, 6.5);
  g.addColorStop(0, '#ffffff'); g.addColorStop(1, 'rgba(255,255,255,0)');
  c.fillStyle = g; c.beginPath(); c.arc(0, 0, 6.5, 0, TAU); c.fill();
}
function drawCapsule(c, kind) {
  const col = kind === 'spread' ? C.mag : kind === 'rapid' ? C.gold : C.cyan;
  poly(c, hexPts(11, -Math.PI / 2)); c.fillStyle = 'rgba(10,6,24,0.92)'; c.fill();
  c.strokeStyle = col; c.lineWidth = 1.8; c.stroke();
  c.strokeStyle = col; c.fillStyle = col; c.lineWidth = 1.5; c.lineCap = 'round'; c.lineJoin = 'round';
  if (kind === 'spread') {
    c.beginPath(); c.moveTo(0, 6.5); c.lineTo(0, -4);
    c.moveTo(-5, -3); c.lineTo(-5, 0); c.quadraticCurveTo(-5, 3, 0, 3); c.quadraticCurveTo(5, 3, 5, 0); c.lineTo(5, -3); c.stroke();
    for (const x of [-5, 0, 5]) { poly(c, [[x - 2, x === 0 ? -4 : -3], [x, x === 0 ? -7.5 : -6.5], [x + 2, x === 0 ? -4 : -3]]); c.fill(); }
  } else if (kind === 'rapid') {
    poly(c, [[1.8, -7.5], [-4.2, 1], [-0.5, 1], [-1.8, 7.5], [4.2, -1], [0.5, -1]]); c.fill();
  } else {
    poly(c, hexPts(5.6, -Math.PI / 2)); c.lineWidth = 1.6; c.stroke(); c.globalAlpha = 0.35; c.fill(); c.globalAlpha = 1;
  }
}
const SPRITE_DEFS = {
  lance: { w: 38, h: 36, glow: C.cyan, draw: drawLance },
  lanceBig: { w: 84, h: 80, glow: C.cyan, draw: c => { c.scale(2.2, 2.2); drawLance(c); } },
  shard: { w: 22, h: 26, glow: C.mag, draw: drawShard },
  gyroid: { w: 32, h: 22, glow: C.lime, draw: drawGyroid },
  prism: { w: 28, h: 32, glow: C.violet, draw: drawPrism },
  warden: { w: 28, h: 30, glow: C.amber, draw: drawWarden },
  runner: { w: 48, h: 26, glow: C.gold, draw: drawRunner },
  coreA: { w: 56, h: 56, glow: C.amber, draw: c => drawCore(c, C.amber, '#3a2400', '#ffe08a') },
  coreV: { w: 56, h: 56, glow: C.violet, draw: c => drawCore(c, C.violet, '#22104a', '#e6d4ff') },
  coreM: { w: 56, h: 56, glow: C.mag, draw: c => drawCore(c, C.mag, '#3d0a35', '#ffc6f2') },
  capspread: { w: 24, h: 24, glow: C.mag, draw: c => drawCapsule(c, 'spread') },
  caprapid: { w: 24, h: 24, glow: C.gold, draw: c => drawCapsule(c, 'rapid') },
  capshield: { w: 24, h: 24, glow: C.cyan, draw: c => drawCapsule(c, 'shield') }
};
const SPR = {};
function makeSprite(def, k) {
  const pad = 8, pw = Math.ceil((def.w + pad * 2) * k), ph = Math.ceil((def.h + pad * 2) * k);
  const tmp = document.createElement('canvas'); tmp.width = pw; tmp.height = ph;
  const t = tmp.getContext('2d'); t.setTransform(k, 0, 0, k, pw / 2, ph / 2); def.draw(t);
  const out = document.createElement('canvas'); out.width = pw; out.height = ph;
  const o = out.getContext('2d');
  o.shadowColor = def.glow; o.shadowBlur = 7 * k; o.drawImage(tmp, 0, 0);
  o.shadowBlur = 0; o.drawImage(tmp, 0, 0);
  return { img: out, w: def.w + pad * 2, h: def.h + pad * 2 };
}
function buildSprites() {
  const k = Math.max(1, scale * dpr);
  for (const n in SPRITE_DEFS) SPR[n] = makeSprite(SPRITE_DEFS[n], k);
}
function spr(name, x, y, rot = 0, sx = 1, sy = 1, alpha = 1) {
  const s = SPR[name];
  if (!s) return;
  ctx.save();
  ctx.translate(x, y);
  if (rot) ctx.rotate(rot);
  if (sx !== 1 || sy !== 1) ctx.scale(sx, sy);
  if (alpha !== 1) ctx.globalAlpha = alpha;
  ctx.drawImage(s.img, -s.w / 2, -s.h / 2, s.w, s.h);
  ctx.restore();
}

// ---------------------------------------------------------------- background
let bg = null;
const stars = [];
for (let i = 0; i < 90; i++) stars.push({ x: Math.random(), y: Math.random(), z: rand(0.2, 1) });
function buildBackground() {
  bg = document.createElement('canvas'); bg.width = canvas.width; bg.height = canvas.height;
  const b = bg.getContext('2d'); b.setTransform(dpr, 0, 0, dpr, 0, 0);
  b.fillStyle = C.void; b.fillRect(0, 0, cssW, cssH);
  const g = b.createRadialGradient(cssW / 2, cssH * 1.05, 0, cssW / 2, cssH * 1.05, Math.max(cssW, cssH) * 0.9);
  g.addColorStop(0, 'rgba(120,20,140,0.38)'); g.addColorStop(1, 'rgba(0,0,0,0)');
  b.fillStyle = g; b.fillRect(0, 0, cssW, cssH);
  const hy = cssH * 0.6, vx = cssW / 2;
  b.strokeStyle = 'rgba(255,79,216,0.2)'; b.lineWidth = 1;
  for (let i = -26; i <= 26; i++) { b.beginPath(); b.moveTo(vx + i * cssW * 0.02, hy); b.lineTo(vx + i * cssW * 0.17, cssH); b.stroke(); }
  for (let j = 1; j < 15; j++) {
    const t = Math.pow(j / 15, 2.1), y = hy + (cssH - hy) * t;
    b.globalAlpha = 0.25 + 0.75 * t; b.beginPath(); b.moveTo(0, y); b.lineTo(cssW, y); b.stroke();
  }
  b.globalAlpha = 1;
  const hg = b.createLinearGradient(0, hy - 2, 0, hy + 2);
  hg.addColorStop(0, 'rgba(255,79,216,0)'); hg.addColorStop(0.5, 'rgba(255,79,216,0.45)'); hg.addColorStop(1, 'rgba(255,79,216,0)');
  b.fillStyle = hg; b.fillRect(0, hy - 2, cssW, 4);
  b.fillStyle = 'rgba(0,0,0,0.16)';
  for (let y = 0; y < cssH; y += 3) b.fillRect(0, y, cssW, 1);
}

// ---------------------------------------------------------------- bunkers (wear away cell by cell)
const BCW = 18, BCH = 13, CELL = 3, BHW = BCW * CELL / 2, BHH = BCH * CELL / 2;
let bunkers = [];
function makeBunker(cx) {
  const cells = new Uint8Array(BCW * BCH);
  for (let j = 0; j < BCH; j++) for (let i = 0; i < BCW; i++) {
    const x = (i + 0.5) * CELL - BHW, y = (j + 0.5) * CELL - BHH, ax = Math.abs(x), ay = Math.abs(y);
    const outer = ax <= 27 && ay <= 19.5 && ax / 27 + ay / 19.5 <= 1.45;
    const inner = ax <= 14 && ay <= 8 && ax / 14 + ay / 8 <= 1.45;
    const arch = y > 6 && ax < 9;
    if (outer && !inner && !arch) cells[j * BCW + i] = 1;
  }
  return { cx, cy: BUNKER_Y, cells, dirty: true, can: null };
}
function buildBunkers() { bunkers = [makeBunker(96), makeBunker(210), makeBunker(324)]; }
function bunkerCell(x, y) {
  if (y < BUNKER_Y - BHH || y >= BUNKER_Y + BHH) return null;
  for (const b of bunkers) {
    const i = Math.floor((x - (b.cx - BHW)) / CELL), j = Math.floor((y - (b.cy - BHH)) / CELL);
    if (i >= 0 && i < BCW && j >= 0 && j < BCH && b.cells[j * BCW + i]) return { b, i, j };
  }
  return null;
}
function erode(b, i, j, big) {
  const R = big ? 3 : 2;
  for (let dj = -R; dj <= R; dj++) for (let di = -R; di <= R; di++) {
    const ii = i + di, jj = j + dj;
    if (ii < 0 || ii >= BCW || jj < 0 || jj >= BCH) continue;
    const d2 = di * di + dj * dj;
    if (d2 <= (big ? 4 : 2) || (d2 <= (big ? 9 : 5) && Math.random() < 0.5)) b.cells[jj * BCW + ii] = 0;
  }
  b.dirty = true;
}
function bunkerSweep(x0, y0, x1, y1, big) {
  const top = BUNKER_Y - BHH - 2, bot = BUNKER_Y + BHH + 2;
  if ((y0 < top && y1 < top) || (y0 > bot && y1 > bot)) return false;
  const len = Math.hypot(x1 - x0, y1 - y0), n = Math.max(1, Math.ceil(len / 1.5));
  for (let s = 0; s <= n; s++) {
    const t = s / n, hit = bunkerCell(lerp(x0, x1, t), lerp(y0, y1, t));
    if (hit) { erode(hit.b, hit.i, hit.j, big); spark(lerp(x0, x1, t), lerp(y0, y1, t), C.cyan, 5); return true; }
  }
  return false;
}
function bunkerEraseRect(x0, y0, x1, y1) {
  if (y1 < BUNKER_Y - BHH || y0 > BUNKER_Y + BHH) return;
  for (const b of bunkers) {
    const i0 = Math.max(0, Math.floor((x0 - (b.cx - BHW)) / CELL)), i1 = Math.min(BCW - 1, Math.floor((x1 - (b.cx - BHW)) / CELL));
    const j0 = Math.max(0, Math.floor((y0 - (b.cy - BHH)) / CELL)), j1 = Math.min(BCH - 1, Math.floor((y1 - (b.cy - BHH)) / CELL));
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) if (b.cells[j * BCW + i]) { b.cells[j * BCW + i] = 0; b.dirty = true; }
  }
}
function renderBunker(b) {
  const k = scale * dpr, pad = 4;
  const cw = Math.ceil((BCW * CELL + pad * 2) * k), ch = Math.ceil((BCH * CELL + pad * 2) * k);
  if (!b.can || b.can.width !== cw) { b.can = document.createElement('canvas'); b.can.width = cw; b.can.height = ch; }
  const c = b.can.getContext('2d');
  c.setTransform(1, 0, 0, 1, 0, 0); c.clearRect(0, 0, cw, ch);
  c.setTransform(k, 0, 0, k, pad * k, pad * k);
  c.fillStyle = 'rgba(95,246,255,0.16)';
  for (let j = 0; j < BCH; j++) for (let i = 0; i < BCW; i++) if (b.cells[j * BCW + i]) c.fillRect(i * CELL - 1, j * CELL - 1, CELL + 2, CELL + 2);
  for (let j = 0; j < BCH; j++) for (let i = 0; i < BCW; i++) if (b.cells[j * BCW + i]) {
    const edge = !b.cells[(j - 1) * BCW + i] || !b.cells[(j + 1) * BCW + i] || i === 0 || i === BCW - 1 || !b.cells[j * BCW + i - 1] || !b.cells[j * BCW + i + 1];
    c.fillStyle = edge ? '#9ffbff' : 'rgba(40,170,200,0.75)';
    c.fillRect(i * CELL + 0.25, j * CELL + 0.25, CELL - 0.5, CELL - 0.5);
  }
  b.dirty = false;
}

// ---------------------------------------------------------------- game state
let state = 'title';           // title | play | paused | gameover | scores
let T = 0, uiLockUntil = 0, god = false;
const G = {};
const player = { x: W / 2, dragDx: 0, inv: 0, cool: 0, tilt: 0, flash: 0 };
let enemies = [], pb = [], eb = [], capsules = [], parts = [], popups = [];
let F = null, B = null, runner = null, D = null, over = null;
const keys = { left: false, right: false, fire: false };
let fireHeld = false;

const ENEMY = {
  shard: { pts: 10, hw: 9, hh: 11, hp: 1, col: C.mag, pitch: 1.3 },
  gyroid: { pts: 20, hw: 12, hh: 8, hp: 1, col: C.lime, pitch: 1.1 },
  prism: { pts: 30, hw: 8, hh: 13, hp: 1, col: C.violet, pitch: 0.9 },
  warden: { pts: 40, hw: 12, hh: 12, hp: 2, col: C.amber, pitch: 0.7 }
};

// Difficulty ramps for 25 waves, then plateaus; later waves vary the formation shape instead.
function diff(w) {
  const d = Math.min(w, 25);
  return {
    d,
    cols: Math.min(8, 6 + Math.floor((d - 1) / 4)),
    rows: Math.min(6, 3 + Math.floor((d + 1) / 4)),
    vx: 16 + d * 2.0,
    drop: 10 + d * 0.3,
    fireInterval: Math.max(0.34, 1.5 - d * 0.047),
    bulletSpeed: 130 + d * 6,
    startY: 84 + Math.min(d, 12) * 3,
    spikeEvery: d >= 8 ? Math.max(2.6, 8 - (d - 8) * 0.32) : 0,
    maxEB: Math.min(12, 3 + Math.floor(d / 3)),
    titan: Math.min(5, Math.max(1, Math.floor(w / 5)))
  };
}

function rowTypes(w, rows) {
  const t = [];
  let r = 0;
  if (w >= 6) t[r++] = 'warden';
  if (w >= 12 && rows >= 6) t[r++] = 'warden';
  if (w >= 4) t[r++] = 'prism';
  const rest = rows - r, gy = Math.ceil(rest / 2);
  for (let i = 0; i < gy; i++) t[r++] = 'gyroid';
  while (r < rows) t[r++] = 'shard';
  return t;
}
function inMask(shape, r, c, rows, cols) {
  const mc = (cols - 1) / 2, mr = (rows - 1) / 2;
  if (shape === 'chevron') { const cut = r - (rows - 3); return cut <= 0 || Math.abs(c - mc) <= mc - cut; }
  if (shape === 'split') return Math.abs(c - mc) > 0.6;
  if (shape === 'diamond') return Math.abs(c - mc) + Math.abs(r - mr) <= cols / 2 + 0.6;
  return true;
}
function buildFormation(w) {
  const rows = D.rows, cols = D.cols, sx = 36, sy = 31;
  const shape = w < 9 ? 'full' : ['full', 'chevron', 'split', 'diamond'][w % 4];
  const types = rowTypes(w, rows);
  enemies = [];
  for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
    if (!inMask(shape, r, c, rows, cols)) continue;
    const type = types[r], def = ENEMY[type];
    enemies.push({
      type, row: r, col: c, alive: true, hp: def.hp, flash: 0, dive: null, ph: Math.random() * TAU,
      ox: (c - (cols - 1) / 2) * sx + (r % 2 ? sx / 4 : -sx / 4), oy: r * sy, x: 0, y: 0
    });
  }
  G.total = enemies.length;
  F = { x: W / 2, y: D.startY - 180, targetY: D.startY, dir: Math.random() < 0.5 ? 1 : -1 };
  placeFormation();
}
function placeFormation() {
  for (const e of enemies) if (!e.dive) { e.x = F.x + e.ox; e.y = F.y + e.oy; }
}

function makeBoss(w) {
  const k = D.titan, hp = Math.round(w === 5 ? 20 : 22 + (k - 1) * 10);
  const mk = (spr, col, dy) => ({ spr, col, dy, hp, max: hp, alive: true, flash: 0 });
  return {
    x: W / 2, y: -120, t: 0, enter: 0, k, idx: 0, ang: 0, fireT: 2.2, pat: 0, burst: 0, burstT: 0,
    cores: [mk('coreA', C.amber, 58), mk('coreV', C.violet, 0), mk('coreM', C.mag, -58)],
    rings: k >= 3 ? 2 : 1,
    gaps: Math.max(1, 3 - Math.floor((k - 1) / 2)),
    gapW: k >= 4 ? 0.75 : 0.9,
    ringSpeed: 1.15 + k * 0.15,
    dropped: false
  };
}

function newGame(firstWave = 1) {
  Object.assign(G, {
    score: 0, lives: 3, nextLife: 20000, wave: 0, streak: 0, mult: 1, time: 0,
    spread: 0, spreadLevel: 0, rapid: 0, shield: 0, shieldT: 0, shake: 0, phase: 'intro', phaseT: 0
  });
  Object.assign(player, { x: W / 2, dragDx: 0, inv: 0, cool: 0, tilt: 0 });
  parts = []; popups = [];
  buildBunkers();
  startWave(firstWave);
  state = 'play';
}
function startWave(n) {
  G.wave = n; D = diff(n);
  G.boss = n % 5 === 0;
  G.phase = 'intro'; G.phaseT = 0; G.introDur = G.boss ? 2.6 : 1.6;
  pb = []; eb = []; capsules = [];
  if (runner) { runner = null; Sfx.runner(false); }
  if (n === 1 || (n - 1) % 5 === 0 || bunkers.length === 0) buildBunkers();
  if (G.boss) { enemies = []; G.total = 0; B = makeBoss(n); Sfx.alarm(); }
  else { B = null; buildFormation(n); }
  G.fireT = 1.4; G.spikeT = D.spikeEvery ? D.spikeEvery : 0; G.runnerT = rand(9, 16);
}

// ---------------------------------------------------------------- effects
function spark(x, y, col, n) {
  for (let i = 0; i < n; i++) {
    const a = rand(0, TAU), v = rand(30, 140);
    parts.push({ x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v, life: rand(0.15, 0.35), max: 0.35, col, size: rand(1, 2), ring: 0 });
  }
  trimParts();
}
function burst(x, y, col, n, power = 1) {
  for (let i = 0; i < n; i++) {
    const a = rand(0, TAU), v = rand(40, 200) * power;
    parts.push({ x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v, life: rand(0.35, 0.8), max: 0.8, col, size: rand(1.5, 3.6), rot: rand(0, TAU), vr: rand(-12, 12), ring: 0 });
  }
  parts.push({ x, y, vx: 0, vy: 0, life: 0.35, max: 0.35, col, size: 0, ring: 22 * power });
  trimParts();
}
function trimParts() { if (parts.length > 700) parts.splice(0, parts.length - 700); }
function popup(x, y, text, col = C.white, size = 13) { popups.push({ x, y, text, col, size, life: 1.0 }); if (popups.length > 30) popups.shift(); }

function addPoints(base, x, y, show = false) {
  const pts = Math.round(base * G.mult);
  G.score += pts;
  if (show) popup(x, y, '+' + pts, C.gold, 14);
  while (G.score >= G.nextLife) {
    G.nextLife += 30000;
    if (G.lives < 9) { G.lives++; popup(W / 2, 300, 'EXTRA LANCE', C.lime, 18); Sfx.life(); }
  }
  return pts;
}
function bumpStreak() { G.streak++; G.mult = 1 + Math.min(4, Math.floor(G.streak / 6)) * 0.5; }
function breakStreak() { G.streak = 0; G.mult = 1; }

// ---------------------------------------------------------------- update
function update(dt) {
  T += dt;
  for (const s of stars) { s.y += dt * 0.02 * s.z; if (s.y > 1) { s.y -= 1; s.x = Math.random(); } }
  for (let i = parts.length - 1; i >= 0; i--) {
    const p = parts[i];
    p.life -= dt;
    if (p.life <= 0) { parts[i] = parts[parts.length - 1]; parts.pop(); continue; }
    p.x += p.vx * dt; p.y += p.vy * dt; p.vx *= 0.985; p.vy *= 0.985;
    if (p.rot !== undefined) p.rot += p.vr * dt;
  }
  for (let i = popups.length - 1; i >= 0; i--) { const p = popups[i]; p.life -= dt; p.y -= 26 * dt; if (p.life <= 0) popups.splice(i, 1); }
  if (state === 'play') updatePlay(dt);
}

function updatePlay(dt) {
  G.time += dt; G.phaseT += dt;
  if (G.shake > 0) G.shake = Math.max(0, G.shake - dt);
  const p = player;
  // movement (drag is applied directly, keyboard at a fixed speed)
  let mv = p.dragDx; p.dragDx = 0;
  if (G.phase !== 'dead') {
    if (keys.left) mv -= 320 * dt;
    if (keys.right) mv += 320 * dt;
    const nx = clamp(p.x + mv, 20, W - 20);
    p.tilt = lerp(p.tilt, clamp((nx - p.x) / dt / 900, -1, 1), 0.2);
    p.x = nx;
  }
  if (p.inv > 0) p.inv -= dt;
  if (p.cool > 0) p.cool -= dt;
  if (p.flash > 0) p.flash -= dt;
  if (G.spread > 0 && (G.spread -= dt) <= 0) { G.spread = 0; G.spreadLevel = 0; }
  if (G.rapid > 0) G.rapid = Math.max(0, G.rapid - dt);
  if (G.shield > 0 && (G.shieldT -= dt) <= 0) G.shield = 0;

  if (G.phase === 'intro') {
    const t = G.phaseT / G.introDur;
    if (F) { F.y = lerp(F.targetY - 180, F.targetY, easeOut(t)); placeFormation(); }
    if (B) updateBoss(dt, false);
    if (G.phaseT >= G.introDur) { G.phase = 'fight'; G.phaseT = 0; if (F) { F.y = F.targetY; placeFormation(); } }
  } else if (G.phase === 'fight') {
    if ((fireHeld || keys.fire || store.autofire) && p.cool <= 0) playerFire();
    if (B) updateBoss(dt, true); else updateFormation(dt);
    updateRunner(dt);
  } else if (G.phase === 'dead') {
    if (B) updateBoss(dt, false);
    if (G.phaseT >= 1.6) {
      if (G.lives > 0) { G.phase = 'fight'; G.phaseT = 0; p.inv = 2.2; p.x = W / 2; eb = []; }
      else { endRun(); return; }
    }
  } else if (G.phase === 'clear') {
    if (G.phaseT >= G.clearDur) startWave(G.wave + 1);
  }
  updateBullets(dt);
  updateCapsules(dt);
  if (G.phase === 'fight') {
    if (B ? B.cores.every(c => !c.alive) : enemies.every(e => !e.alive)) waveClear();
  }
}

function playerFire() {
  const rapid = G.rapid > 0, spread = G.spreadLevel;
  const maxB = (rapid ? 9 : 4) * (spread === 2 ? 5 : spread === 1 ? 3 : 1);
  if (pb.length >= maxB) return;
  player.cool = rapid ? 0.11 : 0.27;
  const angs = spread === 2 ? [-0.3, -0.15, 0, 0.15, 0.3] : spread === 1 ? [-0.18, 0, 0.18] : [0];
  for (const a of angs) pb.push({ x: player.x + Math.sin(a) * 4, y: PLAYER_Y - 18, vx: Math.sin(a) * 560, vy: -Math.cos(a) * 560 });
  player.flash = 0.06;
  Sfx.shoot();
}

function updateFormation(dt) {
  let alive = 0, minX = 1e9, maxX = -1e9, maxY = -1e9;
  for (const e of enemies) if (e.alive) {
    alive++;
    const sx = F.x + e.ox, sy = F.y + e.oy;
    if (sx < minX) minX = sx; if (sx > maxX) maxX = sx;
    if (!e.dive && sy > maxY) maxY = sy;
  }
  if (!alive) return;
  const frac = 1 - alive / G.total;
  const sp = D.vx * (1 + 2.4 * frac * frac) * (alive === 1 ? 1.35 : 1);
  F.x += F.dir * sp * dt;
  if (F.dir > 0 && maxX + F.dir * sp * dt > W - 16) { F.dir = -1; F.y += D.drop; }
  else if (F.dir < 0 && minX + F.dir * sp * dt < 16) { F.dir = 1; F.y += D.drop; }
  placeFormation();
  for (const e of enemies) {
    if (e.flash > 0) e.flash -= dt;
    if (e.alive && e.dive) updateDive(e, dt);
  }
  // enemies chew through bunkers they touch
  if (maxY + 14 > BUNKER_Y - BHH) for (const e of enemies) if (e.alive) {
    const d = ENEMY[e.type]; bunkerEraseRect(e.x - d.hw, e.y - d.hh, e.x + d.hw, e.y + d.hh);
  }
  // breach: the formation reached the defence line
  if (maxY + 12 >= BREACH_Y) {
    popup(W / 2, 330, 'BREACH', C.mag, 22);
    F.y = F.targetY; placeFormation();
    for (const e of enemies) e.dive = null;
    playerHit(true);
    return;
  }
  // firing
  G.fireT -= dt;
  if (G.fireT <= 0) { G.fireT = D.fireInterval * rand(0.55, 1.45); enemyShoot(); }
  // rift spikes: a front-line unit lunges toward the player then returns
  if (D.spikeEvery) {
    G.spikeT -= dt;
    if (G.spikeT <= 0) { G.spikeT = D.spikeEvery * rand(0.7, 1.3); startDive(); }
  }
}
function frontLine() {
  const cols = new Map();
  for (const e of enemies) if (e.alive && !e.dive) { const c = cols.get(e.col); if (!c || e.oy > c.oy) cols.set(e.col, e); }
  return [...cols.values()];
}
function enemyShoot() {
  if (eb.length >= D.maxEB) return;
  const front = frontLine();
  if (!front.length) return;
  let e;
  if (Math.random() < 0.38) { e = front.reduce((a, b) => (Math.abs(b.x - player.x) < Math.abs(a.x - player.x) ? b : a)); }
  else e = front[(Math.random() * front.length) | 0];
  fireFrom(e);
}
function fireFrom(e) {
  const sp = D.bulletSpeed;
  if (e.type === 'prism') {
    const dx = player.x - e.x, dy = PLAYER_Y - e.y, l = Math.hypot(dx, dy) || 1;
    eb.push({ x: e.x, y: e.y + 12, vx: dx / l * sp * 0.9, vy: dy / l * sp * 0.9, kind: 'aim' });
  } else if (e.type === 'warden') {
    eb.push({ x: e.x - 5, y: e.y + 12, vx: 0, vy: sp, kind: 'bolt' }, { x: e.x + 5, y: e.y + 12, vx: 0, vy: sp, kind: 'bolt' });
  } else eb.push({ x: e.x, y: e.y + 12, vx: 0, vy: sp, kind: 'bolt' });
  Sfx.enemyShot();
}
function startDive() {
  const c = frontLine().filter(e => e.type === 'shard' || e.type === 'gyroid');
  if (!c.length) return;
  const e = c[(Math.random() * c.length) | 0];
  e.dive = { t: 0, tx: clamp(player.x + rand(-40, 40), 30, W - 30), fx: e.x, fy: e.y, shot: false };
  Sfx.dive();
}
function updateDive(e, dt) {
  const d = e.dive; d.t += dt;
  const sx = F.x + e.ox, sy = F.y + e.oy, low = Math.min(420, BUNKER_Y - BHH - 30);
  if (d.t < 1.25) {
    const t = d.t / 1.25;
    e.x = lerp(d.fx, d.tx, easeOut(t)); e.y = lerp(d.fy, low, Math.sin(t * Math.PI / 2));
  } else if (d.t < 2.6) {
    if (!d.shot) { d.shot = true; const was = e.type; e.type = 'prism'; fireFrom(e); e.type = was; }
    const t = (d.t - 1.25) / 1.35;
    e.x = lerp(d.tx, sx, easeOut(t)); e.y = lerp(low, sy, easeOut(t));
  } else { e.dive = null; e.x = sx; e.y = sy; }
}

function updateBoss(dt, fighting) {
  B.t += dt;
  if (B.enter < 1) B.enter = Math.min(1, B.enter + dt / 2.2);
  const en = easeOut(B.enter);
  B.y = lerp(-140, 168, en) + Math.sin(B.t * 1.1) * 8 * en;
  B.x = W / 2 + Math.sin(B.t * 0.55) * (W / 2 - 72) * en;
  B.ang += dt * B.ringSpeed;
  for (const c of B.cores) if (c.flash > 0) c.flash -= dt;
  if (!fighting || B.enter < 1) return;
  const core = B.cores[B.idx];
  if (!core) return;
  const cx = B.x, cy = B.y + core.dy;
  if (B.burst > 0) {
    B.burstT -= dt;
    if (B.burstT <= 0) {
      B.burst--; B.burstT = 0.13;
      const dx = player.x - cx, dy = PLAYER_Y - cy, l = Math.hypot(dx, dy) || 1, sp = 170 + B.k * 10;
      eb.push({ x: cx, y: cy + 20, vx: dx / l * sp, vy: dy / l * sp, kind: 'orb' }); Sfx.enemyShot();
    }
  }
  B.fireT -= dt;
  if (B.fireT <= 0) {
    B.fireT = Math.max(0.95, 1.85 - B.k * 0.12) * (B.idx === 2 ? 0.8 : 1);
    const pats = B.k >= 2 ? 3 : 2;
    const pat = B.pat++ % pats, sp = 120 + B.k * 8;
    if (pat === 0) {
      const n = Math.min(11, 5 + B.k);
      for (let i = 0; i < n; i++) { const a = Math.PI / 2 + lerp(-0.65, 0.65, i / (n - 1)); eb.push({ x: cx, y: cy + 18, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp, kind: 'orb' }); }
      Sfx.enemyShot();
    } else if (pat === 1) { B.burst = 3 + Math.floor(B.k / 2); B.burstT = 0; }
    else {
      const n = 14, off = rand(0, TAU);
      for (let i = 0; i < n; i++) { const a = off + i / n * TAU; if (Math.sin(a) < 0.15) continue; eb.push({ x: cx + Math.cos(a) * 20, y: cy + Math.sin(a) * 20, vx: Math.cos(a) * sp * 0.85, vy: Math.sin(a) * sp * 0.85, kind: 'orb' }); }
      Sfx.enemyShot();
    }
  }
}
function ringBlocks(r, bx, by, cx, cy) {
  const R = r === 0 ? 40 : 52, d = Math.hypot(bx - cx, by - cy);
  if (Math.abs(d - R) > 4.5) return false;
  const sign = r === 0 ? 1 : -1;
  let a = Math.atan2(by - cy, bx - cx) - B.ang * sign;
  a = ((a % TAU) + TAU) % TAU;
  for (let g = 0; g < B.gaps; g++) {
    let gc = g / B.gaps * TAU, da = Math.abs(a - gc);
    if (da > Math.PI) da = TAU - da;
    if (da < B.gapW / 2) return false;
  }
  return true;
}
function bossHit(b) {
  if (B.enter < 1) return false;
  const core = B.cores[B.idx];
  if (core) {
    const cx = B.x, cy = B.y + core.dy;
    for (let r = 0; r < B.rings; r++) if (ringBlocks(r, b.x, b.y, cx, cy)) { spark(b.x, b.y, C.cyan, 4); Sfx.clink(); return 'block'; }
  }
  for (let i = 0; i < 3; i++) {
    const c = B.cores[i];
    if (!c.alive) continue;
    if (Math.hypot(b.x - B.x, b.y - (B.y + c.dy)) < 20) {
      if (i !== B.idx) { spark(b.x, b.y, c.col, 4); Sfx.clink(); return 'block'; }
      c.hp--; c.flash = 0.07; spark(b.x, b.y, c.col, 3);
      addPoints(5, 0, 0);
      if (c.hp <= 0) coreDown(i);
      return 'hit';
    }
  }
  return false;
}
function coreDown(i) {
  const c = B.cores[i];
  c.alive = false; c.hp = 0;
  burst(B.x, B.y + c.dy, c.col, 40, 1.6); Sfx.coreBreak(); G.shake = 0.35;
  addPoints(500, B.x, B.y + c.dy, true);
  B.idx = i + 1;
  if (!B.dropped || Math.random() < 0.5) { B.dropped = true; dropCapsule(B.x, B.y + c.dy); }
  if (B.idx >= 3) {
    burst(B.x, B.y, C.white, 60, 2.2); Sfx.boom(); G.shake = 0.7;
    const bonus = 2000 + Math.max(0, Math.round(75 - B.t)) * 40;
    G.score += bonus; addPoints(0, 0, 0);
    G.lastBonus = bonus;
  }
}

function updateRunner(dt) {
  if (G.boss || G.wave < 2) return;
  if (!runner) {
    G.runnerT -= dt;
    if (G.runnerT <= 0) spawnRunner();
    return;
  }
  runner.t += dt; runner.x += runner.vx * dt;
  if (Math.random() < dt * 12) parts.push({ x: runner.x - Math.sign(runner.vx) * 22, y: runner.y + rand(-3, 3), vx: -runner.vx * 0.3, vy: rand(-8, 8), life: 0.5, max: 0.5, col: Math.random() < 0.5 ? C.gold : C.violet, size: rand(1, 2.4), ring: 0 });
  if (runner.x < -40 || runner.x > W + 40) { runner = null; Sfx.runner(false); G.runnerT = rand(16, 26); }
}
function spawnRunner() {
  const dir = Math.random() < 0.5 ? 1 : -1;
  runner = { x: dir > 0 ? -30 : W + 30, y: 62, vx: dir * rand(100, 125), t: 0 };
  Sfx.runner(true);
}

function killEnemy(e) {
  const def = ENEMY[e.type];
  e.alive = false; e.dive = null;
  burst(e.x, e.y, def.col, 16);
  Sfx.pop(def.pitch);
  bumpStreak();
  addPoints(def.pts, e.x, e.y, G.mult > 1);
  const chance = e.type === 'warden' ? 0.12 : e.type === 'prism' ? 0.06 : 0.018;
  if (Math.random() < chance) dropCapsule(e.x, e.y);
}
function dropCapsule(x, y, kind) {
  if (capsules.length >= 2) return;
  kind = kind || ['spread', 'rapid', 'shield'][(Math.random() * 3) | 0];
  capsules.push({ x, y, kind, t: 0 });
}
function applyPower(kind) {
  if (kind === 'spread') { G.spreadLevel = G.spread > 0 ? 2 : 1; G.spread = 12; }
  else if (kind === 'rapid') G.rapid = 10;
  else { G.shield = 3; G.shieldT = 20; }
  popup(player.x, PLAYER_Y - 40, kind.toUpperCase(), kind === 'spread' ? C.mag : kind === 'rapid' ? C.gold : C.cyan, 16);
  Sfx.power();
}

function updateBullets(dt) {
  const fighting = G.phase === 'fight';
  for (let i = pb.length - 1; i >= 0; i--) {
    const b = pb[i], px = b.x, py = b.y;
    b.x += b.vx * dt; b.y += b.vy * dt;
    let dead = false;
    if (b.y < HUD_H - 4 || b.x < -10 || b.x > W + 10) { dead = true; if (fighting) breakStreak(); }
    else if (bunkerSweep(px, py, b.x, b.y, false)) dead = true;
    else if (fighting) {
      if (B) { const r = bossHit(b); if (r) { dead = true; if (r === 'hit') bumpStreak(); } }
      else {
        for (const e of enemies) {
          if (!e.alive) continue;
          const d = ENEMY[e.type];
          if (Math.abs(b.x - e.x) < d.hw + 2 && Math.abs(b.y - e.y) < d.hh + 4) {
            e.hp--; e.flash = 0.08; dead = true;
            if (e.hp <= 0) killEnemy(e); else { spark(b.x, b.y, d.col, 5); Sfx.clink(); }
            break;
          }
        }
      }
      if (!dead && runner && Math.abs(b.x - runner.x) < 22 && Math.abs(b.y - runner.y) < 11) {
        const pts = runner.t < 1.5 ? 500 : runner.t < 3.5 ? 350 : 200;
        G.score += pts; addPoints(0, 0, 0); bumpStreak();
        popup(runner.x, runner.y + 16, String(pts), C.gold, 18);
        burst(runner.x, runner.y, C.gold, 30, 1.3); Sfx.runner(false); Sfx.runnerHit();
        runner = null; G.runnerT = rand(16, 26); dead = true;
      }
      if (!dead) for (let j = eb.length - 1; j >= 0; j--) {
        const o = eb[j];
        if (Math.abs(o.x - b.x) < 4 && Math.abs(o.y - b.y) < 9) { eb.splice(j, 1); spark(b.x, b.y, C.white, 4); dead = true; break; }
      }
    }
    if (dead) pb.splice(i, 1);
  }
  for (let i = eb.length - 1; i >= 0; i--) {
    const b = eb[i], px = b.x, py = b.y;
    b.x += b.vx * dt; b.y += b.vy * dt;
    let dead = b.y > H + 10 || b.x < -10 || b.x > W + 10;
    if (!dead && bunkerSweep(px, py, b.x, b.y, b.kind === 'orb')) dead = true;
    if (!dead && fighting) {
      if (G.shield > 0 && Math.hypot(b.x - player.x, b.y - PLAYER_Y) < 25) {
        dead = true; G.shield--; spark(b.x, b.y, C.cyan, 10); Sfx.shieldHit();
        if (G.shield <= 0) popup(player.x, PLAYER_Y - 36, 'SHIELD DOWN', C.cyan, 12);
      } else if (Math.abs(b.x - player.x) < 9 && b.y > PLAYER_Y - 13 && b.y < PLAYER_Y + 14) {
        dead = true; playerHit(false);
      }
    }
    if (dead) eb.splice(i, 1);
  }
}
function updateCapsules(dt) {
  for (let i = capsules.length - 1; i >= 0; i--) {
    const c = capsules[i];
    c.t += dt; c.y += 72 * dt;
    if (G.phase !== 'dead' && Math.abs(c.x - player.x) < 24 && Math.abs(c.y - PLAYER_Y) < 22) { applyPower(c.kind); capsules.splice(i, 1); continue; }
    if (c.y > H + 20) capsules.splice(i, 1);
  }
}

function playerHit(force) {
  if (G.phase !== 'fight') return;
  if (!force && (player.inv > 0 || god)) return;
  if (force && god) return;
  burst(player.x, PLAYER_Y, C.cyan, 44, 1.4);
  burst(player.x, PLAYER_Y, C.white, 12, 0.6);
  Sfx.hurt(); G.shake = 0.5;
  G.lives--; breakStreak();
  G.spread = 0; G.spreadLevel = 0; G.rapid = 0; G.shield = 0;
  G.phase = 'dead'; G.phaseT = 0; eb = []; pb = [];
}

function waveClear() {
  const bonus = 500 * G.wave;
  G.score += bonus; addPoints(0, 0, 0);
  G.clearBonus = bonus + (G.boss ? G.lastBonus || 0 : 0);
  G.phase = 'clear'; G.phaseT = 0; G.clearDur = G.boss ? 2.8 : 1.9;
  eb = [];
  if (runner) { runner = null; Sfx.runner(false); }
  Sfx.clear();
}

function endRun() {
  state = 'gameover';
  Sfx.runner(false);
  fireHeld = false;
  const q = qualifies(G.score);
  over = { score: G.score, wave: G.wave, entry: q, letters: (store.last || 'AAA').padEnd(3, 'A').slice(0, 3).split(''), rank: -1 };
  uiLockUntil = T + 1.1;
}

// ---------------------------------------------------------------- text + buttons
function text(s, x, y, size, col, align = 'left', font = FONT, weight = '700', glow = null) {
  ctx.font = `${weight} ${size}px ${font}`;
  ctx.textAlign = align; ctx.textBaseline = 'middle';
  if (glow) { ctx.strokeStyle = glow; ctx.globalAlpha = 0.35; ctx.lineWidth = Math.max(2, size * 0.2); ctx.lineJoin = 'round'; ctx.strokeText(s, x, y); ctx.globalAlpha = 1; }
  ctx.fillStyle = col; ctx.fillText(s, x, y);
}
function spaced(s, x, y, size, col, sp, weight = '700', glow = null) {
  ctx.font = `${weight} ${size}px ${FONT}`;
  let w = 0; for (const ch of s) w += ctx.measureText(ch).width + sp; w -= sp;
  let cx = x - w / 2;
  for (const ch of s) { text(ch, cx, y, size, col, 'left', FONT, weight, glow); cx += ctx.measureText(ch).width + sp; }
  return w;
}
let buttons = [];
function btn(id, x, y, w, h, label, col = C.cyan, size = 18) { const b = { id, x, y, w, h, label, col, size }; buttons.push(b); drawBtn(b); }
function chamfer(x, y, w, h, k) {
  ctx.beginPath(); ctx.moveTo(x + k, y); ctx.lineTo(x + w - k, y); ctx.lineTo(x + w, y + k); ctx.lineTo(x + w, y + h - k);
  ctx.lineTo(x + w - k, y + h); ctx.lineTo(x + k, y + h); ctx.lineTo(x, y + h - k); ctx.lineTo(x, y + k); ctx.closePath();
}
function drawBtn(b) {
  const x = b.x - b.w / 2, y = b.y - b.h / 2;
  chamfer(x, y, b.w, b.h, Math.min(10, b.h * 0.25));
  ctx.fillStyle = 'rgba(8,10,28,0.88)'; ctx.fill();
  ctx.strokeStyle = b.col; ctx.globalAlpha = 0.3; ctx.lineWidth = 6; ctx.stroke(); ctx.globalAlpha = 1; ctx.lineWidth = 2; ctx.stroke();
  if (b.label === '^' || b.label === 'v') {
    const s = Math.min(b.w, b.h) * 0.22, d = b.label === '^' ? -1 : 1;
    poly(ctx, [[b.x - s * 1.2, b.y - d * s * 0.6], [b.x + s * 1.2, b.y - d * s * 0.6], [b.x, b.y + d * s * 0.8]]);
    ctx.fillStyle = b.col; ctx.fill();
  } else text(b.label, b.x, b.y + 1, b.size, C.white, 'center', FONT, '700');
}
function hitButton(sx, sy) {
  const p = toWorld(sx, sy), minH = 44 / scale;
  for (let i = buttons.length - 1; i >= 0; i--) {
    const b = buttons[i], hw = Math.max(b.w, minH) / 2, hh = Math.max(b.h, minH) / 2;
    if (Math.abs(p.x - b.x) <= hw && Math.abs(p.y - b.y) <= hh) return b;
  }
  return null;
}

// ---------------------------------------------------------------- render
function render() {
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  if (bg) ctx.drawImage(bg, 0, 0); else { ctx.fillStyle = C.void; ctx.fillRect(0, 0, canvas.width, canvas.height); }
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.fillStyle = '#cfe8ff';
  for (const s of stars) { ctx.globalAlpha = 0.25 + 0.6 * s.z * (0.7 + 0.3 * Math.sin(T * 3 + s.x * 40)); ctx.fillRect(s.x * cssW, s.y * cssH, s.z * 1.6, s.z * 1.6); }
  ctx.globalAlpha = 1;
  // field frame
  const fw = W * scale, fh = H * scale;
  ctx.strokeStyle = 'rgba(95,246,255,0.14)'; ctx.lineWidth = 1;
  ctx.strokeRect(ox + 0.5, oy + 0.5, fw - 1, fh - 1);

  buttons = [];
  let sx = 0, sy = 0;
  if (state === 'play' && G.shake > 0) { sx = rand(-1, 1) * G.shake * 8; sy = rand(-1, 1) * G.shake * 8; }
  ctx.setTransform(dpr * scale, 0, 0, dpr * scale, dpr * (ox + sx), dpr * (oy + sy));
  ctx.save(); ctx.beginPath(); ctx.rect(-10, -10, W + 20, H + 20); ctx.clip();
  if (state === 'title') renderTitle();
  else if (state === 'scores') renderScoresScreen();
  else { renderGame(); if (state === 'paused') renderPause(); else if (state === 'gameover') renderGameOver(); }
  ctx.restore();
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  if (state === 'play' || state === 'paused') { renderControls(); renderHudScreen(); }
}

function renderGame() {
  for (const b of bunkers) {
    if (b.dirty || !b.can) renderBunker(b);
    ctx.drawImage(b.can, b.cx - BHW - 4, b.cy - BHH - 4, BCW * CELL + 8, BCH * CELL + 8);
  }
  if (runner) spr('runner', runner.x, runner.y, 0, runner.vx < 0 ? -1 : 1, 1);
  for (const e of enemies) {
    if (!e.alive) continue;
    const bob = Math.sin(T * 3 + e.ph) * 1.4, y = e.y + bob;
    if (e.type === 'gyroid') spr('gyroid', e.x, y, 0, 0.72 + 0.28 * Math.abs(Math.cos(T * 2.6 + e.ph)), 1);
    else if (e.type === 'shard') spr('shard', e.x, y, Math.sin(T * 3.2 + e.ph) * 0.14);
    else if (e.type === 'warden') spr('warden', e.x, y, 0, 1, 1, e.hp < ENEMY.warden.hp ? 0.7 : 1);
    else spr('prism', e.x, y, 0, 1, 1 + Math.sin(T * 5 + e.ph) * 0.04);
    if (e.flash > 0) { ctx.globalCompositeOperation = 'lighter'; spr(e.type, e.x, y); ctx.globalCompositeOperation = 'source-over'; }
    if (e.type === 'warden' && e.hp < ENEMY.warden.hp) {
      ctx.strokeStyle = '#fff1c0'; ctx.lineWidth = 1; ctx.beginPath(); ctx.moveTo(e.x - 4, y - 2); ctx.lineTo(e.x, y + 4); ctx.lineTo(e.x + 5, y + 1); ctx.stroke();
    }
  }
  if (B) renderBoss();
  for (const c of capsules) {
    spr('cap' + c.kind, c.x, c.y, 0, 1 + Math.sin(c.t * 8) * 0.06, 1 + Math.sin(c.t * 8) * 0.06);
    text(c.kind.toUpperCase(), c.x, c.y + 19, 7.5, c.kind === 'spread' ? C.mag : c.kind === 'rapid' ? C.gold : C.cyan, 'center');
  }
  // bullets (additive glow)
  ctx.globalCompositeOperation = 'lighter';
  ctx.lineCap = 'round';
  for (const b of eb) {
    if (b.kind === 'orb') {
      ctx.fillStyle = 'rgba(255,176,32,0.3)'; ctx.beginPath(); ctx.arc(b.x, b.y, 5.5, 0, TAU); ctx.fill();
      ctx.fillStyle = '#ffe3a0'; ctx.beginPath(); ctx.arc(b.x, b.y, 2.6, 0, TAU); ctx.fill();
    } else {
      const col = b.kind === 'aim' ? '200,140,255' : '255,79,216', l = Math.hypot(b.vx, b.vy) || 1, ux = b.vx / l * 5, uy = b.vy / l * 5;
      ctx.strokeStyle = `rgba(${col},0.35)`; ctx.lineWidth = 5; ctx.beginPath(); ctx.moveTo(b.x - ux, b.y - uy); ctx.lineTo(b.x + ux, b.y + uy); ctx.stroke();
      ctx.strokeStyle = '#ffd6f6'; ctx.lineWidth = 1.6; ctx.stroke();
    }
  }
  for (const b of pb) {
    const ux = b.vx / 560 * 7, uy = b.vy / 560 * 7;
    ctx.strokeStyle = 'rgba(95,246,255,0.35)'; ctx.lineWidth = 5; ctx.beginPath(); ctx.moveTo(b.x - ux, b.y - uy); ctx.lineTo(b.x + ux, b.y + uy); ctx.stroke();
    ctx.strokeStyle = '#eaffff'; ctx.lineWidth = 1.8; ctx.stroke();
  }
  ctx.globalCompositeOperation = 'source-over';
  renderPlayer();
  // particles
  ctx.globalCompositeOperation = 'lighter';
  for (const p of parts) {
    const a = clamp(p.life / p.max, 0, 1);
    if (p.ring) {
      ctx.strokeStyle = p.col; ctx.globalAlpha = a * 0.8; ctx.lineWidth = 2;
      ctx.beginPath(); ctx.arc(p.x, p.y, p.ring * (1 - a) + 4, 0, TAU); ctx.stroke();
    } else {
      ctx.globalAlpha = a; ctx.fillStyle = p.col;
      if (p.rot !== undefined) {
        const s = p.size, c = Math.cos(p.rot) * s, d = Math.sin(p.rot) * s;
        ctx.beginPath(); ctx.moveTo(p.x + c, p.y + d); ctx.lineTo(p.x - d * 0.6, p.y + c * 0.6); ctx.lineTo(p.x - c, p.y - d); ctx.closePath(); ctx.fill();
      } else ctx.fillRect(p.x - p.size / 2, p.y - p.size / 2, p.size, p.size);
    }
  }
  ctx.globalAlpha = 1; ctx.globalCompositeOperation = 'source-over';
  for (const p of popups) { ctx.globalAlpha = clamp(p.life * 1.5, 0, 1); text(p.text, p.x, p.y, p.size, p.col, 'center', FONT, '800', p.col); }
  ctx.globalAlpha = 1;
  renderBanners();
  if (layoutMode === 'portrait') renderHudWorld();
  renderFieldOverlayHud();
}

function renderPlayer() {
  if (state === 'gameover' || ((state === 'play' || state === 'paused') && G.phase === 'dead')) return;
  if (player.inv > 0 && Math.floor(player.inv * 10) % 2 === 0) return;
  const x = player.x, y = PLAYER_Y;
  ctx.globalCompositeOperation = 'lighter';
  const fl = 6 + Math.random() * 6;
  ctx.fillStyle = 'rgba(255,170,60,0.85)';
  poly(ctx, [[x - 2.6, y + 16], [x + 2.6, y + 16], [x, y + 16 + fl]]); ctx.fill();
  ctx.fillStyle = 'rgba(255,240,200,0.9)';
  poly(ctx, [[x - 1.2, y + 16], [x + 1.2, y + 16], [x, y + 16 + fl * 0.5]]); ctx.fill();
  if (player.flash > 0) { ctx.fillStyle = 'rgba(160,250,255,0.8)'; ctx.beginPath(); ctx.arc(x, y - 18, 4, 0, TAU); ctx.fill(); }
  ctx.globalCompositeOperation = 'source-over';
  spr('lance', x, y, player.tilt * 0.12, 1 - Math.abs(player.tilt) * 0.12, 1);
  if (G.shield > 0) {
    const a = 0.55 + 0.25 * Math.sin(T * 6);
    ctx.save(); ctx.translate(x, y - 1); ctx.rotate(T * 0.6);
    poly(ctx, hexPts(25, 0)); ctx.strokeStyle = C.cyan; ctx.globalAlpha = a * 0.35; ctx.lineWidth = 6; ctx.stroke();
    ctx.globalAlpha = a; ctx.lineWidth = 1.6; ctx.stroke();
    ctx.globalAlpha = a * 0.35; ctx.lineWidth = 0.8; ctx.beginPath();
    for (const [px, py] of hexPts(25, 0)) { ctx.moveTo(0, 0); ctx.lineTo(px, py); }
    ctx.stroke(); ctx.restore(); ctx.globalAlpha = 1;
  }
}

function renderBoss() {
  if (B.cores.every(c => !c.alive)) return;
  for (let i = 2; i >= 0; i--) {
    const c = B.cores[i];
    if (!c.alive) continue;
    const cy = B.y + c.dy, pulse = 1 + Math.sin(T * 4 + i) * 0.03;
    spr(c.spr, B.x, cy, Math.sin(T * 0.8 + i) * 0.08, pulse, pulse, i === B.idx ? 1 : 0.55);
    if (c.flash > 0) { ctx.globalCompositeOperation = 'lighter'; spr(c.spr, B.x, cy, 0, pulse, pulse, 0.8); ctx.globalCompositeOperation = 'source-over'; }
  }
  // links between cores
  ctx.strokeStyle = 'rgba(95,246,255,0.45)'; ctx.lineWidth = 1.5; ctx.setLineDash([3, 4]);
  ctx.beginPath(); ctx.moveTo(B.x, B.y - 58); ctx.lineTo(B.x, B.y + 58); ctx.stroke(); ctx.setLineDash([]);
  const core = B.cores[B.idx];
  if (core && B.enter > 0.2) {
    const cx = B.x, cy = B.y + core.dy;
    for (let r = 0; r < B.rings; r++) {
      const R = r === 0 ? 40 : 52, sign = r === 0 ? 1 : -1;
      for (let g = 0; g < B.gaps; g++) {
        const a0 = g / B.gaps * TAU + B.ang * sign + B.gapW / 2, a1 = (g + 1) / B.gaps * TAU + B.ang * sign - B.gapW / 2;
        ctx.beginPath(); ctx.arc(cx, cy, R, a0, a1);
        ctx.strokeStyle = 'rgba(95,246,255,0.28)'; ctx.lineWidth = 7; ctx.stroke();
        ctx.strokeStyle = C.cyanHi; ctx.lineWidth = 2.2; ctx.stroke();
        for (const a of [a0, a1]) { ctx.fillStyle = C.cyan; ctx.beginPath(); ctx.arc(cx + Math.cos(a) * R, cy + Math.sin(a) * R, 2.4, 0, TAU); ctx.fill(); }
      }
    }
  }
}

function renderBanners() {
  if (state !== 'play' && state !== 'paused') return;
  if (G.phase === 'intro') {
    const a = clamp(Math.min(G.phaseT * 3, (G.introDur - G.phaseT) * 3), 0, 1);
    ctx.globalAlpha = a;
    if (G.boss) {
      if (Math.floor(G.phaseT * 4) % 2 === 0) spaced('WARNING', W / 2, 286, 34, C.mag, 6, '800', C.mag);
      spaced('RIFT TITAN APPROACHING', W / 2, 322, 13, C.amber, 3);
      text('WAVE ' + pad2(G.wave), W / 2, 346, 12, C.dim, 'center');
    } else {
      spaced('WAVE ' + pad2(G.wave), W / 2, 300, 36, C.cyan, 5, '800', C.cyan);
      if (G.wave === 1) text('DRAG TO MOVE  ·  HOLD FIRE', W / 2, 338, 12, C.dim, 'center');
      else if (G.wave === 4) text('NEW: PRISM DRONES AIM AT YOU', W / 2, 338, 12, C.violet, 'center');
      else if (G.wave === 6) text('NEW: WARDEN NODES TAKE 2 HITS', W / 2, 338, 12, C.amber, 'center');
      else if (G.wave === 8) text('RIFT SPIKES: UNITS WILL LUNGE', W / 2, 338, 12, C.mag, 'center');
    }
    ctx.globalAlpha = 1;
  } else if (G.phase === 'clear') {
    const a = clamp(Math.min(G.phaseT * 3, (G.clearDur - G.phaseT) * 3), 0, 1);
    ctx.globalAlpha = a;
    spaced(G.boss ? 'TITAN DOWN' : 'WAVE ' + pad2(G.wave) + ' CLEAR', W / 2, 290, G.boss ? 32 : 26, G.boss ? C.amber : C.lime, 4, '800', G.boss ? C.amber : C.lime);
    text('+' + G.clearBonus.toLocaleString('en-GB'), W / 2, 328, 20, C.gold, 'center', MONO, '700');
    ctx.globalAlpha = 1;
  }
}

function livesIcons(x, y, n, size, align) {
  const icon = cx => { ctx.save(); ctx.translate(cx, y); const k = size / 38; ctx.scale(k, k); spr('lance', 0, 0); ctx.restore(); };
  if (n > 3) {
    // compact form: one icon and a count, so a big stock never collides with the buttons
    const tx = align === 'right' ? x : x + size * 0.75;
    if (align === 'right') { text('×' + n, x, y, size * 0.62, C.cyan, 'right', MONO, '700'); ctx.font = `700 ${size * 0.62}px ${MONO}`; icon(x - ctx.measureText('×' + n).width - size * 0.6); }
    else { icon(x); text('×' + n, tx, y, size * 0.62, C.cyan, 'left', MONO, '700'); }
    return;
  }
  const step = size * 1.1;
  const cx = align === 'right' ? x - (n - 1) * step : x;
  for (let i = 0; i < n; i++) icon(cx + i * step);
}
function renderHudWorld() {
  // portrait HUD inside the top strip of the field
  text('SCORE', 10, 11, 9, C.cyan, 'left', FONT, '700');
  text(String(G.score), 10, 29, 19, C.white, 'left', MONO, '700', C.cyan);
  if (G.mult > 1) { ctx.font = `700 19px ${MONO}`; const w = ctx.measureText(String(G.score)).width; text('×' + G.mult.toFixed(1), 16 + w, 30, 11, C.amber, 'left', MONO); }
  text('HI ' + Math.max(hiScore(), G.score), 10, 44, 8.5, C.dim, 'left', MONO);
  text('WAVE', 200, 11, 9, C.cyan, 'center');
  text(pad2(G.wave), 200, 30, 20, C.white, 'center', MONO, '700', C.cyan);
  livesIcons(320, 24, G.lives, 18, 'right');
  // mute + pause glyphs
  drawMuteGlyph(360, 22, 8); drawPauseGlyph(398, 22, 8);
}
function drawPauseGlyph(x, y, s) {
  ctx.strokeStyle = 'rgba(95,246,255,0.5)'; ctx.lineWidth = 1.2; ctx.beginPath(); ctx.arc(x, y, s * 1.7, 0, TAU); ctx.stroke();
  ctx.fillStyle = C.cyan; ctx.fillRect(x - s * 0.55, y - s * 0.6, s * 0.35, s * 1.2); ctx.fillRect(x + s * 0.2, y - s * 0.6, s * 0.35, s * 1.2);
}
function drawMuteGlyph(x, y, s) {
  ctx.strokeStyle = 'rgba(95,246,255,0.5)'; ctx.lineWidth = 1.2; ctx.beginPath(); ctx.arc(x, y, s * 1.7, 0, TAU); ctx.stroke();
  ctx.fillStyle = C.cyan;
  poly(ctx, [[x - s * 0.8, y - s * 0.3], [x - s * 0.4, y - s * 0.3], [x + s * 0.15, y - s * 0.75], [x + s * 0.15, y + s * 0.75], [x - s * 0.4, y + s * 0.3], [x - s * 0.8, y + s * 0.3]]); ctx.fill();
  ctx.strokeStyle = store.muted ? C.mag : C.cyan; ctx.lineWidth = s * 0.16; ctx.beginPath();
  if (store.muted) { ctx.moveTo(x + s * 0.35, y - s * 0.4); ctx.lineTo(x + s * 0.95, y + s * 0.4); ctx.moveTo(x + s * 0.95, y - s * 0.4); ctx.lineTo(x + s * 0.35, y + s * 0.4); }
  else { ctx.arc(x + s * 0.2, y, s * 0.45, -0.9, 0.9); ctx.moveTo(x + s * 0.2 + Math.cos(-0.9) * s * 0.8, y + Math.sin(-0.9) * s * 0.8); ctx.arc(x + s * 0.2, y, s * 0.8, -0.9, 0.9); }
  ctx.stroke();
}
function activeChips() {
  const chips = [];
  if (G.spread > 0) chips.push(['SPREAD' + (G.spreadLevel === 2 ? '×5' : ''), G.spread / 12, C.mag]);
  if (G.rapid > 0) chips.push(['RAPID', G.rapid / 10, C.gold]);
  if (G.shield > 0) chips.push(['SHIELD ' + G.shield, G.shieldT / 20, C.cyan]);
  return chips;
}
function renderFieldOverlayHud() {
  // boss bar + active power-ups, both orientations, inside the field
  if (B && B.enter > 0.3 && state !== 'gameover' && B.cores.some(c => c.alive)) {
    const tot = B.cores.reduce((s, c) => s + c.hp, 0), max = B.cores.reduce((s, c) => s + c.max, 0);
    const x = 40, y = 52, w = W - 80;
    ctx.fillStyle = 'rgba(255,79,216,0.15)'; ctx.fillRect(x, y, w, 8);
    ctx.fillStyle = C.mag; ctx.fillRect(x, y, w * tot / max, 8);
    ctx.strokeStyle = C.cyan; ctx.lineWidth = 1; ctx.strokeRect(x, y, w, 8);
    text('RIFT TITAN', W / 2, y + 4.5, 7, C.white, 'center', FONT, '800');
  }
  const chips = activeChips();
  if (layoutMode === 'landscape') return;   // landscape shows these in the side panel
  if (chips.length && (state === 'play' || state === 'paused')) {
    const cw = 78, y = B ? 68 : 52;
    let x = W / 2 - (chips.length * cw + (chips.length - 1) * 6) / 2;
    for (const [label, f, col] of chips) {
      ctx.fillStyle = 'rgba(8,10,28,0.8)'; ctx.fillRect(x, y, cw, 13);
      ctx.fillStyle = col; ctx.globalAlpha = 0.3; ctx.fillRect(x, y, cw * clamp(f, 0, 1), 13); ctx.globalAlpha = 1;
      ctx.strokeStyle = col; ctx.lineWidth = 1; ctx.strokeRect(x, y, cw, 13);
      text(label, x + cw / 2, y + 7, 8, C.white, 'center', FONT, '800');
      x += cw + 6;
    }
  }
}
function renderHudScreen() {
  if (layoutMode !== 'landscape') return;
  const b = hudBox, x = b.x;
  let y = b.y + 8;
  const big = clamp(b.w * 0.16, 20, 34);
  text('SCORE', x, y, 12, C.cyan); y += big * 0.85;
  text(String(G.score), x, y, big, C.white, 'left', MONO, '700', C.cyan); y += big * 0.75;
  if (G.mult > 1) text('×' + G.mult.toFixed(1) + ' STREAK', x, y, 12, C.amber, 'left', MONO);
  y += 18;
  text('HI ' + Math.max(hiScore(), G.score), x, y, 12, C.dim, 'left', MONO); y += 30;
  text('WAVE', x, y, 12, C.cyan); y += big * 0.8;
  text(pad2(G.wave), x, y, big, C.white, 'left', MONO, '700', C.cyan); y += big * 0.9;
  text('LIVES', x, y, 12, C.cyan); y += 22;
  livesIcons(x + 12, y, G.lives, 24, 'left');
  y += 30;
  const cw = Math.min(b.w, 150);
  for (const [label, f, col] of activeChips()) {
    ctx.fillStyle = 'rgba(8,10,28,0.8)'; ctx.fillRect(x, y, cw, 20);
    ctx.fillStyle = col; ctx.globalAlpha = 0.3; ctx.fillRect(x, y, cw * clamp(f, 0, 1), 20); ctx.globalAlpha = 1;
    ctx.strokeStyle = col; ctx.lineWidth = 1; ctx.strokeRect(x + 0.5, y + 0.5, cw - 1, 19);
    text(label, x + cw / 2, y + 10.5, 11, C.white, 'center', FONT, '800');
    y += 26;
  }
  for (const h of hudBtns) {
    if (h.id === 'pause') drawPauseGlyph(h.x, h.y, 11); else drawMuteGlyph(h.x, h.y, 11);
  }
}
function renderControls() {
  // FIRE button (circular cyan) + drag track, in screen space
  const f = fireBtn, pressed = fireHeld || keys.fire;
  ctx.beginPath(); ctx.arc(f.x, f.y, f.r, 0, TAU);
  ctx.fillStyle = pressed ? 'rgba(95,246,255,0.28)' : 'rgba(95,246,255,0.07)'; ctx.fill();
  ctx.strokeStyle = 'rgba(95,246,255,0.3)'; ctx.lineWidth = 9; ctx.stroke();
  ctx.strokeStyle = pressed ? C.cyanHi : C.cyan; ctx.lineWidth = 3; ctx.stroke();
  ctx.beginPath(); ctx.arc(f.x, f.y, f.r * 0.82, 0, TAU); ctx.strokeStyle = 'rgba(95,246,255,0.25)'; ctx.lineWidth = 1; ctx.stroke();
  text('FIRE', f.x, f.y + (store.autofire ? -4 : 1), f.r * 0.42, C.white, 'center', FONT, '800', C.cyan);
  if (store.autofire) text('AUTO', f.x, f.y + f.r * 0.38, f.r * 0.2, C.lime, 'center', FONT, '800');
  const d = dragHint;
  if (d.w > 40) {
    ctx.globalAlpha = 0.75;
    chamfer(d.x, d.y, d.w, d.h, 8); ctx.strokeStyle = 'rgba(95,246,255,0.35)'; ctx.lineWidth = 1.5; ctx.stroke();
    ctx.fillStyle = 'rgba(95,246,255,0.05)'; ctx.fill();
    ctx.strokeStyle = 'rgba(95,246,255,0.25)'; ctx.lineWidth = 1;
    for (let i = 1; i < 10; i++) { const tx = d.x + d.w * i / 10; ctx.beginPath(); ctx.moveTo(tx, d.y + 4); ctx.lineTo(tx, d.y + 10); ctx.stroke(); }
    const mx = d.x + 8 + (d.w - 16) * (player.x - 20) / (W - 40);
    ctx.fillStyle = C.cyan; ctx.fillRect(mx - 9, d.y + d.h - 9, 18, 3);
    text(layoutMode === 'landscape' ? 'DRAG ANYWHERE' : 'DRAG TO MOVE', d.x + d.w / 2, d.y + d.h / 2 + 1, 11, C.dim, 'center', FONT, '700');
    ctx.globalAlpha = 1;
  }
}

function drawTitleWord(x, y) {
  let size = 62, w;
  for (let i = 0; i < 3; i++) {
    ctx.font = `800 ${size}px ${FONT}`; w = 0;
    for (const ch of 'VOIDLANCE') w += ctx.measureText(ch).width + 4;
    if (w <= 392) break; size *= 392 / w;
  }
  spaced('VOIDLANCE', x, y, size, '#1a0826', 4, '800', C.mag);
  ctx.font = `800 ${size}px ${FONT}`;
  let cx = x - (w - 4) / 2;
  ctx.textBaseline = 'middle'; ctx.textAlign = 'left';
  for (const ch of 'VOIDLANCE') {
    ctx.strokeStyle = 'rgba(255,79,216,0.55)'; ctx.lineWidth = 6; ctx.strokeText(ch, cx, y);
    ctx.strokeStyle = C.cyan; ctx.lineWidth = 2.2; ctx.strokeText(ch, cx, y);
    cx += ctx.measureText(ch).width + 4;
  }
  const uy = y + size * 0.56;
  ctx.strokeStyle = 'rgba(255,79,216,0.35)'; ctx.lineWidth = 6; ctx.beginPath(); ctx.moveTo(x - w / 2, uy); ctx.lineTo(x + w / 2, uy); ctx.stroke();
  ctx.strokeStyle = C.mag; ctx.lineWidth = 2; ctx.stroke();
}
function renderTitle() {
  drawTitleWord(W / 2, 104);
  spaced('DEFEND THE RIFT', W / 2, 160, 14, C.cyan, 3.5, '700', C.cyan);
  spr('shard', 108, 238 + Math.sin(T * 2) * 4, Math.sin(T * 1.5) * 0.2, 1.7, 1.7);
  spr('gyroid', 210, 232 + Math.sin(T * 2 + 1) * 4, 0, 1.7 * (0.72 + 0.28 * Math.abs(Math.cos(T * 2))), 1.7);
  spr('warden', 312, 238 + Math.sin(T * 2 + 2) * 4, 0, 1.7, 1.7);
  btn('play', W / 2, 330, 200, 62, 'PLAY', C.cyan, 30);
  text('HIGH SCORE', W / 2, 392, 13, C.amber, 'center', FONT, '700');
  text(String(hiScore()), W / 2, 417, 24, C.amber, 'center', MONO, '700', C.amber);
  btn('scores', 76, 466, 120, 40, 'SCORES', C.mag, 13);
  btn('auto', 210, 466, 120, 40, store.autofire ? 'AUTO-FIRE ON' : 'AUTO-FIRE OFF', C.lime, 12);
  btn('sound', 344, 466, 120, 40, store.muted ? 'SOUND OFF' : 'SOUND ON', C.cyan, 13);
  ctx.globalCompositeOperation = 'lighter';
  ctx.fillStyle = 'rgba(255,170,60,0.8)'; const fl = 14 + Math.random() * 10;
  poly(ctx, [[W / 2 - 5, 572], [W / 2 + 5, 572], [W / 2, 572 + fl]]); ctx.fill();
  ctx.globalCompositeOperation = 'source-over';
  spr('lanceBig', W / 2, 538);
  text('NO ADS · NO TRACKING · PLAYS OFFLINE', W / 2, 592, 8, C.dim, 'center');
}
function renderTable(y0, highlight, rows = 8) {
  spaced('HIGH SCORES', W / 2, y0, 17, C.mag, 3, '800', C.mag);
  ctx.strokeStyle = 'rgba(255,79,216,0.5)'; ctx.lineWidth = 1;
  ctx.beginPath(); ctx.moveTo(40, y0); ctx.lineTo(110, y0); ctx.moveTo(310, y0); ctx.lineTo(380, y0); ctx.stroke();
  if (!store.scores.length) { text('NO SCORES YET', W / 2, y0 + 50, 14, C.dim, 'center'); return; }
  for (let i = 0; i < Math.min(rows, store.scores.length); i++) {
    const r = store.scores[i], y = y0 + 34 + i * 28, col = i === highlight ? C.cyan : C.amber;
    if (i === highlight) { ctx.fillStyle = 'rgba(95,246,255,0.1)'; ctx.fillRect(50, y - 12, 320, 24); }
    text(String(i + 1), 78, y, 17, col, 'right', MONO, '700');
    text(r.n, 104, y, 17, col, 'left', MONO, '700');
    text('W' + pad2(r.w || 1), 196, y, 11, C.dim, 'left', MONO, '700');
    text(String(r.s), 352, y, 17, col, 'right', MONO, '700');
  }
}
function renderScoresScreen() {
  drawTitleWord(W / 2, 70);
  renderTable(150, -1, 10);
  btn('back', W / 2, 540, 180, 52, 'BACK', C.cyan, 20);
}
function renderPause() {
  ctx.fillStyle = 'rgba(5,3,11,0.78)'; ctx.fillRect(0, 0, W, H);
  spaced('PAUSED', W / 2, 180, 38, C.cyan, 6, '800', C.cyan);
  btn('resume', W / 2, 260, 220, 56, 'RESUME', C.cyan, 22);
  btn('sound', W / 2, 330, 220, 46, store.muted ? 'SOUND OFF' : 'SOUND ON', C.cyan, 16);
  btn('auto', W / 2, 388, 220, 46, store.autofire ? 'AUTO-FIRE ON' : 'AUTO-FIRE OFF', C.lime, 16);
  const armed = G.endArmed && T - G.endArmed < 2.5;
  btn('end', W / 2, 460, 220, 46, armed ? 'TAP AGAIN TO END' : 'END RUN', C.mag, armed ? 14 : 16);
}
function renderGameOver() {
  ctx.fillStyle = 'rgba(5,3,11,0.86)'; ctx.fillRect(0, 0, W, H);
  spaced('GAME OVER', W / 2, 78, 44, C.mag, 4, '800', C.mag);
  text('FINAL SCORE', W / 2 - 8, 124, 13, C.cyan, 'right');
  text(String(over.score), W / 2 + 2, 124, 20, C.amber, 'left', MONO, '700', C.amber);
  text('REACHED WAVE ' + pad2(over.wave), W / 2, 150, 11, C.dim, 'center');
  if (over.entry) {
    spaced('NEW HIGH SCORE', W / 2, 200, 17, C.lime, 3, '800', C.lime);
    text('ENTER YOUR INITIALS', W / 2, 226, 11, C.dim, 'center');
    for (let i = 0; i < 3; i++) {
      const x = 150 + i * 60;
      btn('up' + i, x, 268, 50, 38, '^', C.cyan);
      chamfer(x - 24, 296, 48, 56, 8); ctx.strokeStyle = 'rgba(95,246,255,0.5)'; ctx.lineWidth = 1.5; ctx.stroke();
      text(over.letters[i], x, 325, 38, C.white, 'center', MONO, '700', C.cyan);
      btn('dn' + i, x, 382, 50, 38, 'v', C.cyan);
    }
    btn('save', W / 2, 452, 190, 54, 'SAVE', C.lime, 22);
  } else {
    renderTable(196, over.rank);
  }
  if (!over.entry) {
    btn('retry', 128, 540, 150, 52, 'RETRY', C.cyan, 20);
    btn('menu', 292, 540, 150, 52, 'MENU', C.mag, 20);
  }
}

// ---------------------------------------------------------------- actions
function action(id) {
  Sfx.ui();
  switch (id) {
    case 'play': case 'retry': newGame(1); uiLockUntil = T + 0.3; break;
    case 'scores': state = 'scores'; uiLockUntil = T + 0.3; break;
    case 'back': case 'menu': state = 'title'; uiLockUntil = T + 0.3; break;
    case 'auto': store.autofire = !store.autofire; saveStore(); break;
    case 'sound': toggleMute(); break;
    case 'resume': state = 'play'; uiLockUntil = T + 0.2; break;
    case 'end':
      if (G.endArmed && T - G.endArmed < 2.5 && T - G.endArmed > 0.3) { G.endArmed = 0; G.lives = 0; endRun(); }
      else G.endArmed = T;
      break;
    case 'save': over.rank = recordScore(over.letters.join(''), over.score, over.wave); over.entry = false; uiLockUntil = T + 0.4; break;
    default:
      if (/^(up|dn)\d$/.test(id)) {
        const i = +id[2], L = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';
        let k = L.indexOf(over.letters[i]); if (k < 0) k = 0;
        k = (k + (id.startsWith('up') ? 1 : -1) + L.length) % L.length;
        over.letters[i] = L[k];
      }
  }
}
function toggleMute() { store.muted = !store.muted; saveStore(); Sfx.setMuted(store.muted); }
function pauseGame() { if (state === 'play') { state = 'paused'; G.endArmed = 0; fireHeld = false; pointers.clear(); Sfx.runner(false); uiLockUntil = T + 0.25; } }

// ---------------------------------------------------------------- input
const pointers = new Map();
function updateFireHeld() { fireHeld = false; for (const p of pointers.values()) if (p.kind === 'fire') fireHeld = true; }
function onDown(e) {
  e.preventDefault();
  Sfx.unlock();
  const x = e.clientX, y = e.clientY;
  if (state === 'play') {
    for (const h of hudBtns) if (Math.hypot(x - h.x, y - h.y) <= h.r) {
      pointers.set(e.pointerId, { kind: 'ui' });
      if (h.id === 'pause') pauseGame(); else toggleMute();
      return;
    }
    if (Math.hypot(x - fireBtn.x, y - fireBtn.y) <= fireBtn.r * 1.3) { pointers.set(e.pointerId, { kind: 'fire' }); updateFireHeld(); return; }
    pointers.set(e.pointerId, { kind: 'drag', lastX: x });
    return;
  }
  pointers.set(e.pointerId, { kind: 'ui' });
  const b = hitButton(x, y);
  if (b && T >= uiLockUntil) action(b.id);   // lockout only follows screen changes, so quick taps on arrows all count
}
function onMove(e) {
  const p = pointers.get(e.pointerId);
  if (!p || p.kind !== 'drag') return;
  e.preventDefault();
  const dx = e.clientX - p.lastX; p.lastX = e.clientX;
  if (state === 'play') player.dragDx += dx / scale * 1.15;
}
function onUp(e) { pointers.delete(e.pointerId); updateFireHeld(); }
canvas.addEventListener('pointerdown', onDown, { passive: false });
canvas.addEventListener('pointermove', onMove, { passive: false });
canvas.addEventListener('pointerup', onUp);
canvas.addEventListener('pointercancel', onUp);
canvas.addEventListener('lostpointercapture', onUp);
canvas.addEventListener('contextmenu', e => e.preventDefault());
for (const t of ['touchstart', 'touchmove', 'touchend', 'gesturestart', 'gesturechange', 'dblclick']) {
  document.addEventListener(t, e => { if (e.cancelable) e.preventDefault(); }, { passive: false });
}
window.addEventListener('keydown', e => {
  const k = e.key;
  if (k === 'ArrowLeft' || k === 'a' || k === 'A') keys.left = true;
  else if (k === 'ArrowRight' || k === 'd' || k === 'D') keys.right = true;
  else if (k === ' ' || k === 'ArrowUp') keys.fire = true;
  else if (k === 'm' || k === 'M') toggleMute();
  else if (k === 'p' || k === 'P' || k === 'Escape') { if (state === 'play') pauseGame(); else if (state === 'paused') state = 'play'; }
  else if (k === 'Enter') { if (state === 'title') action('play'); else if (state === 'gameover' && T >= uiLockUntil) action(over.entry ? 'save' : 'retry'); }
  else return;
  Sfx.unlock(); e.preventDefault();
});
window.addEventListener('keyup', e => {
  const k = e.key;
  if (k === 'ArrowLeft' || k === 'a' || k === 'A') keys.left = false;
  else if (k === 'ArrowRight' || k === 'd' || k === 'D') keys.right = false;
  else if (k === ' ' || k === 'ArrowUp') keys.fire = false;
});
window.addEventListener('blur', () => { pointers.clear(); fireHeld = false; keys.left = keys.right = keys.fire = false; });
document.addEventListener('visibilitychange', () => { if (document.hidden) pauseGame(); });
let resizeTimer = 0;
function queueResize() { clearTimeout(resizeTimer); resizeTimer = setTimeout(resize, 60); }
window.addEventListener('resize', queueResize);
window.addEventListener('orientationchange', queueResize);
if (window.visualViewport) window.visualViewport.addEventListener('resize', queueResize);

// ---------------------------------------------------------------- loop
let last = 0, acc = 0, fps = 60, fpsAcc = 0, fpsN = 0;
function frame(ts) {
  requestAnimationFrame(frame);
  const now = ts / 1000;
  let dt = last ? now - last : STEP; last = now;
  if (dt > 0.1) dt = 0.1;
  fpsAcc += dt; fpsN++; if (fpsAcc >= 0.5) { fps = fpsN / fpsAcc; fpsAcc = 0; fpsN = 0; }
  acc += dt;
  let n = 0;
  while (acc >= STEP && n < 14) { update(STEP); acc -= STEP; n++; }
  if (n >= 14) acc = 0;
  render();
}
resize();
buildBunkers();
requestAnimationFrame(frame);

// ---------------------------------------------------------------- test hooks (only with ?debug)
if (DEBUG) {
  window.VL = {
    info() {
      return {
        state, phase: G.phase, wave: G.wave, score: G.score, lives: G.lives, nextLife: G.nextLife, mult: G.mult, streak: G.streak,
        alive: enemies.filter(e => e.alive).length, total: G.total, boss: !!B, bossHp: B ? B.cores.reduce((s, c) => s + c.hp, 0) : 0,
        bossIdx: B ? B.idx : -1, spread: G.spread, spreadLevel: G.spreadLevel, rapid: G.rapid, shield: G.shield,
        pb: pb.length, eb: eb.length, capsules: capsules.length, px: player.x, runner: !!runner, parts: parts.length,
        bunkerCells: bunkers.reduce((s, b) => s + b.cells.reduce((a, v) => a + v, 0), 0),
        layout: layoutMode, scale, dpr, fire: fireBtn, hud: hudBtns, field: { ox, oy, w: W * scale, h: H * scale },
        fps: Math.round(fps), fireHeld, store: JSON.parse(JSON.stringify(store)), over, diff: D
      };
    },
    god(v = true) { god = v; },
    start(w = 1) { newGame(w); },
    wave(w) { startWave(w); },
    skipIntro() { if (G.phase === 'intro') G.phaseT = G.introDur; },
    step(sec) { const n = Math.round(sec / STEP); for (let i = 0; i < n; i++) update(STEP); },
    killAll() { for (const e of enemies) if (e.alive) killEnemy(e); },
    killBoss() { if (B) for (let i = B.idx; i < 3; i++) coreDown(i); },
    damageBoss(n) { if (!B) return; for (let i = 0; i < n; i++) { const c = B.cores[B.idx]; if (!c) break; c.hp--; if (c.hp <= 0) coreDown(B.idx); } },
    give(kind) { applyPower(kind); },
    drop(kind, x) { capsules = []; capsules.push({ x: x ?? player.x, y: PLAYER_Y - 120, kind, t: 0 }); },
    runner() { spawnRunner(); },
    hit() { player.inv = 0; playerHit(false); },
    points(n) { G.score += n; addPoints(0, 0, 0); },
    setLives(n) { G.lives = n; },
    setX(x) { player.x = x; },
    shoot(x) { eb.push({ x: x ?? player.x, y: PLAYER_Y - 34, vx: 0, vy: 260, kind: 'bolt' }); },
    toScreen, diff, buttons: () => buttons.map(b => { const p = toScreen(b.x, b.y); return { id: b.id, x: p.x, y: p.y }; })
  };
}
})();
