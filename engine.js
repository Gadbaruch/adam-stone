// Game loop, walking, dialogue, satchel, sound, saving.
const $ = id => document.getElementById(id);
const cv = $('cv').getContext('2d'); cv.imageSmoothingEnabled = false;
const body = document.body, DEVMODE = location.hash === '#dev', SAVE = DEVMODE ? 'adam-stone-dev' : 'adam-stone-ch1';
addEventListener('hashchange', () => { if ((location.hash === '#dev') !== DEVMODE) location.reload(); });
const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
const S = { room: 'title', f: {}, inv: [], held: null };
const G = { t: 0, busy: 0, view: null, fade: 0, fadeTo: 0, fadeRGB: '0,0,0', shake: 0, rate: 1, spots: {}, still: null };
const hero = { kind: 'adam', x: 200, y: 190, face: 1, row: 0, want: 0, turnT: 0, phase: 0, walking: false, pose: null };
let npcs = [], walkJob = null;

// ---- sound ---------------------------------------------------------------
// Rain is built from single drops, not hiss: mostly tiny soft ticks, now and then a rounder plop, over a barely audible wash.
const RAIN = { title: [.8, 2600], studio: [.85, 1100], hall: [.6, 650], study: [.7, 900], office: [.35, 600], square: [1.35, 3400], lane: [1.35, 3000], cemetery: [1.2, 2600] }; // level, muffling
function rainBuffer(c) {
  const sr = c.sampleRate, n = sr * 11, b = c.createBuffer(2, n, sr), L = b.getChannelData(0), Rr = b.getChannelData(1), r = rng(77);
  const drop = (at, f, len, v, bend) => { const pan = r(), m = len * sr | 0, gl = v * Math.sqrt(1 - pan), gr = v * Math.sqrt(pan); let ph = 0; for (let i = 0; i < m; i++) { const k = i / m, e = Math.min(1, i / (sr * .0012)) * Math.exp(-k * 5.5) * (1 - k); ph += 2 * Math.PI * f * (1 + bend * k) / sr; const y = Math.sin(ph) * e, j = (at + i) % n; L[j] += y * gl; Rr[j] += y * gr; } };
  for (let i = 0; i < 11 * 260; i++) drop(r() * n | 0, 900 + r() * r() * 4200, .004 + r() * .008, .012 + r() ** 5 * .11, -.25);
  for (let i = 0; i < 11 * 7; i++) drop(r() * n | 0, 420 + r() * 700, .03 + r() * .04, .03 + r() * .06, .5 + r() * .5);
  for (const d of [L, Rr]) { let a = 0, q = 0; const w = new Float32Array(n + sr); for (let i = 0; i < w.length; i++) { a += ((r() * 2 - 1) - a) * .09; q += (a - q) * .004; w[i] = (a - q) * .05; } for (let i = 0; i < n; i++) { const k = Math.min(1, i / sr); d[i] += w[i] * Math.sqrt(k) + (i < sr ? w[n + i] * Math.sqrt(1 - k) : 0); } } // the wash loops without a seam
  return b;
}
const A = {
  ctx: null, muted: false,
  init() {
    if (this.ctx) return; const X = window.AudioContext || window.webkitAudioContext; if (!X) return;
    const c = this.ctx = new X(); this.out = c.createGain(); this.out.gain.value = this.muted ? 0 : .8; this.out.connect(c.destination);
    const n = c.createBuffer(1, c.sampleRate * 3, c.sampleRate), d = n.getChannelData(0); let l = 0; for (let i = 0; i < d.length; i++) { const w = Math.random() * 2 - 1; l = l * .6 + w * .4; d[i] = l; } this.noise = n;
    const s = c.createBufferSource(); s.buffer = rainBuffer(c); s.loop = true; this.rainF = c.createBiquadFilter(); this.rainF.type = 'lowpass'; this.rainF.frequency.value = 3000; this.rainF.Q.value = .2; this.rainG = c.createGain(); this.rainG.gain.value = 0; s.connect(this.rainF).connect(this.rainG).connect(this.out); s.start();
    this.echo = c.createDelay(1); this.echo.delayTime.value = .42; const fb = c.createGain(); fb.gain.value = .42; this.echo.connect(fb).connect(this.echo); const eg = c.createGain(); eg.gain.value = .5; this.echo.connect(eg).connect(this.out);
    this.drone = c.createGain(); this.drone.gain.value = 0; const lp = c.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 210; for (const h of [73.4, 73.9, 110]) { const o = c.createOscillator(); o.type = 'sawtooth'; o.frequency.value = h; o.connect(lp); o.start(); } lp.connect(this.drone).connect(this.out);
    this.mood(); this.next = c.currentTime + 1; this.step = 0; setInterval(() => this.music(), 120);
  },
  mood() { if (!this.ctx) return; const r = S.room, t = this.ctx.currentTime; const [lv, cut] = RAIN[r === 'hall' && S.f.opened ? 'lane' : r] || [0, 800]; this.rainG.gain.setTargetAtTime(lv, t, .6); this.rainF.frequency.setTargetAtTime(cut, t, .3); this.drone.gain.setTargetAtTime({ title: .07, studio: .02, hall: .025, square: .05, lane: .065, cemetery: .075, cellar: .1 }[r] || .03, t, 1); },
  tone(f, d = .3, type = 'triangle', v = .15, at = 0, slide, echo) { if (!this.ctx) return; const c = this.ctx, t = c.currentTime + at, o = c.createOscillator(), g = c.createGain(); o.type = type; o.frequency.setValueAtTime(f, t); if (slide) o.frequency.exponentialRampToValueAtTime(slide, t + d); g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(v, t + .008); g.gain.exponentialRampToValueAtTime(.0008, t + d); o.connect(g); g.connect(this.out); if (echo) g.connect(this.echo); o.start(t); o.stop(t + d + .05); },
  hiss(d, f, v, at = 0, q = 1) { if (!this.ctx) return; const c = this.ctx, t = c.currentTime + at, s = c.createBufferSource(), b = c.createBiquadFilter(), g = c.createGain(); s.buffer = this.noise; b.type = 'bandpass'; b.frequency.value = f; b.Q.value = q; g.gain.setValueAtTime(v, t); g.gain.exponentialRampToValueAtTime(.001, t + d); s.connect(b).connect(g).connect(this.out); s.start(t, Math.random() * 2); s.stop(t + d); },
  music() { // slow plucked line in D, the Ahavah Rabbah mode: D Eb F# G A Bb C
    const c = this.ctx; if (this.next > c.currentTime + .3) return; const M = [146.8, 155.6, 185, 196, 220, 233.1, 261.6, 293.7, 311.1, 370], L = [0, null, 2, 1, 0, null, null, 4, 5, 4, 2, null, 3, 2, 1, null, 0, null, 7, 6, 5, 4, null, null, 2, 1, 2, null, 0, null, null, null];
    const k = L[this.step++ % L.length]; if (k != null && !G.busyMusic) { const at = Math.max(0, this.next - c.currentTime); this.tone(M[k], 1.3, 'triangle', .07, at, 0, 1); this.tone(M[k] * 2.003, .5, 'sine', .025, at, 0, 1); if (this.step % 8 === 1) this.tone(73.4, 2.4, 'triangle', .09, at); }
    this.next = Math.max(this.next, c.currentTime) + .48;
  }
};
const VOICE = { rabbi: 92, scribe: 205, adam: 150, lila: 215, judith: 190, captain: 98, sweeper: 235, keeper: 112, officer: 125, golem: 46, guard: 105, radio: 180 };
const sfx = {
  bell() { for (const t of [0, .16, .32, .48, .9, 1.06, 1.22, 1.38]) { A.tone(1320, .22, 'square', .05, t); A.tone(1760, .25, 'triangle', .09, t + .02); } },
  phone() { for (let i = 0; i < 9; i++) { A.tone(880, .06, 'square', .05, i * .07); A.tone(1108, .06, 'square', .05, i * .07 + .03); } },
  dial() { for (let i = 0; i < 6; i++) for (let k = 0; k < 5; k++) A.hiss(.025, 2600, .3, i * .28 + k * .045, 4); },
  tear() { A.hiss(.28, 3600, .9); A.hiss(.16, 1800, .7, .06); }, brush() { A.hiss(.09, 4200, .1); },
  knock() { for (const t of [0, .32, .64]) { A.tone(105, .16, 'sine', .7, t, 60); A.hiss(.06, 500, .7, t); } },
  door() { A.tone(70, 1.1, 'sawtooth', .05, 0, 130); A.hiss(.5, 300, .5, .1); }, latch() { A.hiss(.05, 1500, .5); A.tone(220, .08, 'square', .06, .03); },
  stone() { A.hiss(1.5, 150, 1.4, 0, .6); A.tone(45, 1.6, 'sawtooth', .16, 0, 38); }, turn() { A.hiss(.28, 260, .9, 0, .8); A.tone(80, .15, 'sine', .3, .2, 50); },
  snap() { A.tone(420, .07, 'square', .06); A.hiss(.06, 1100, .5); A.tone(630, .3, 'triangle', .1, .05, 0, 1); },
  get() { [294, 370, 440, 587].forEach((f, i) => A.tone(f, .35, 'triangle', .1, i * .07, 0, 1)); }, stamp() { A.tone(80, .22, 'sine', .9, 0, 40); A.hiss(.1, 700, 1); },
  glass() { for (let i = 0; i < 7; i++) A.tone(1500 + _h(i, 3) * 2600, .16, 'triangle', .07, i * .035); A.hiss(.3, 5200, .5); }, torches() { for (let i = 0; i < 10; i++) A.tone(62, .1, 'sine', .3, i * .19, 45); A.hiss(2, 420, .25); },
  match() { A.hiss(.5, 3000, .5); A.hiss(.9, 900, .25, .2); }, chant() { [[146.8, 0], [155.6, 1.1], [185, 1.9], [155.6, 3], [146.8, 3.8]].forEach(([f, t]) => { for (const m of [1, 1.004, 1.5]) A.tone(f * m, 1.5, 'sawtooth', .018, t, 0, 1); }); },
  car() { A.tone(58, 2.4, 'sawtooth', .14, 0, 95); }, roar() { A.tone(38, 3, 'sawtooth', .28, 0, 30); A.hiss(2.6, 90, 1.6); }, step(k) { k === 'leaf' ? (A.hiss(.09, 2600, .22), A.hiss(.05, 5200, .12, .05)) : k === 'wood' ? (A.tone(130, .05, 'sine', .14, 0, 80), A.hiss(.03, 700, .16)) : A.hiss(.05, 1300, .2); }
};

// ---- timing --------------------------------------------------------------
let skip = null; // resolves the current pause
const wait = ms => new Promise(r => setTimeout(r, ms / G.rate));
const pause = ms => new Promise(r => { const t = setTimeout(end, ms / G.rate); function end() { clearTimeout(t); if (skip === end) skip = null; r(); } skip = end; });
const fade = async (to, ms = 500, rgb = '0,0,0') => { G.fadeRGB = rgb; G.fadeTo = to; G.fadeV = 1000 / ms; await wait(ms + 40); G.fade = to; };

// ---- dialogue ------------------------------------------------------------
const WHO = { rabbi: ['The rabbi', '#d8b888'], scribe: ['You, his scribe', '#a8c8b0'], adam: ['Adam', '#f3dfae'], captain: ['The man in the hat', '#98b8d0'], sweeper: ['Růžena', '#e8a08c'], lila: ['The answering machine', '#a9c0d8'], keeper: ['The Keeper', '#d8c898'], judith: ['Judith', '#d0a8b8'], officer: ['Voice on the line', '#a8c4b4'], golem: ['', '#e2745a'], guard: ['Border guard', '#a8c088'], radio: ['The wireless', '#b9a7c4'], father: ['Father’s handwriting', '#c9b18a'], tell: ['', '#c4c2ba'] };
let speaking = null;
async function say(who, text) {
  const [name, col] = WHO[who], el = $('say'); el.style.color = col; el.innerHTML = name && who !== 'adam' ? `<i>${name}</i>` : ''; el.append(text); speaking = who;
  const n = Math.min(24, text.length / 3 | 0), p = VOICE[who]; if (p && G.rate < 5) for (let i = 0; i < n; i++) if (_h(i, text.length) > .22) A.tone(p * (.88 + _h(i, 7) * .3), .055, who === 'golem' ? 'sawtooth' : 'triangle', who === 'golem' ? .2 : .055, i * .075);
  const tk = setTimeout(() => { if (speaking === who) speaking = null; }, n * 75 + 100);
  await pause(1500 + text.length * 62); clearTimeout(tk); speaking = null; el.textContent = ''; await wait(70);
}
let tipT; function tip(text, keep = text) { // Adam thinks aloud without stopping the work; the advice stays in the strip below
  const el = $('say'), p = $('hint').querySelector('p'); clearTimeout(tipT); el.style.color = WHO.adam[1]; el.textContent = text; if (p) p.textContent = keep;
  if (G.rate < 5) for (let i = 0; i < 9; i++) if (_h(i, text.length) > .22) A.tone(VOICE.adam * (.88 + _h(i, 7) * .3), .055, 'triangle', .055, i * .075);
  tipT = setTimeout(() => { if (el.textContent === text) el.textContent = ''; }, (1500 + text.length * 62) / G.rate);
}
async function talk(...lines) { for (let i = 0; i < lines.length; i += 2) await say(lines[i], lines[i + 1]); }
function choose(opts) { // [[label, value]...]
  return new Promise(r => { body.classList.add('choosing'); const c = $('choices'); let num = 0; c.replaceChildren(...opts.map(([l, v]) => { const b = document.createElement('button'); b.textContent = `${++num}. ${l}`; b.onclick = e => { e.stopPropagation(); A.init(); body.classList.remove('choosing'); c.replaceChildren(); r(v === undefined ? l : v); }; return b; })); if (G.kb) c.firstChild.focus(); });
}
async function card(big, small, ms = 2600) { $('card').innerHTML = `<b></b><p></p>`; $('card').firstChild.textContent = big; $('card').lastChild.textContent = small || ''; $('card').classList.add('on'); await wait(500); await pause(ms); }
const uncard = async () => { $('card').classList.remove('on'); await wait(500); };
async function still(name, zoom = 1) { body.classList.add('still'); G.still = { name, img: PIC[name] ? PIC[name]() : ART['c_' + name], t0: G.t, zoom }; }
const unstill = () => { G.still = null; body.classList.remove('still'); };

// ---- field notes ---------------------------------------------------------
let toastT; function learn(id) { const a = S.f.notes ||= []; if (a.includes(id) || !NOTES[id]) return; a.push(id); const t = $('toast'); t.textContent = `Field note: ${NOTES[id][0]}`; t.className = 'on'; clearTimeout(toastT); toastT = setTimeout(() => t.className = '', 4200); A.tone(587, .5, 'triangle', .06, 0, 0, 1); A.tone(740, .6, 'triangle', .05, .12, 0, 1); countNotes(true); }
function countNotes(fresh) { $('bNotes').textContent = `Field notes ${(S.f.notes || []).length}/${Object.keys(NOTES).length}`; $('bNotes').classList.toggle('fresh', !!fresh); }
function openNotes() { const a = S.f.notes || [], box = $('noteList'); box.replaceChildren(...(a.length ? [...a].reverse() : []).map(id => { const [t, k, x] = NOTES[id], d = document.createElement('article'), h = document.createElement('h3'), s = document.createElement('span'), p = document.createElement('p'); h.textContent = t; s.textContent = k; s.className = k.split(' ')[0].toLowerCase(); p.textContent = x; d.append(h, s, p); return d; })); if (!a.length) box.textContent = 'Nothing written yet. Look at things. Ask people.'; countNotes(); $('notes').showModal(); box.scrollTop = 0; }

// ---- walking & rooms -----------------------------------------------------
function walkTo(x, y, run) {
  if (walkJob) walkJob.end(false); const w = ROOMS[S.room].walk; x = Math.max(w[0], Math.min(w[2], x)); y = Math.max(w[1], Math.min(w[3], y));
  return new Promise(r => { walkJob = { x, y, run, end(ok) { walkJob = null; hero.walking = false; r(ok); } }; });
}
const faceTo = (dx, dy) => { hero.want = (Math.round(Math.atan2(dy * 1.5, dx) / (Math.PI / 4)) + 8) % 8; if (Math.abs(dx) > 1) hero.face = Math.sign(dx); };
const keys = {}; let keyRun = 0;
function stride(v, d) { const o = Math.sin(hero.phase); hero.walking = true; hero.phase += d / (hero.running ? 34 : 24) * Math.PI * 2; if (o * Math.sin(hero.phase) < 0 && G.rate < 5) sfx.step(ROOMS[S.room].step); }
function stepHero(dt) {
  if (hero.row !== hero.want && (hero.turnT -= dt) <= 0) { const d = (hero.want - hero.row + 12) % 8 - 4; hero.row = (hero.row + (d < 0 ? 7 : 1)) % 8; hero.turnT = .05; }
  const kx = (keys.right ? 1 : 0) - (keys.left ? 1 : 0), ky = (keys.down ? 1 : 0) - (keys.up ? 1 : 0);
  if ((kx || ky) && !G.busy && !G.view) {
    if (walkJob) walkJob.end(false); const w = ROOMS[S.room].walk, n = kx && ky ? .8 : 1, v = (hero.running = keyRun) ? 118 : 66, X = hero.x + kx * v * n * dt, Y = hero.y + ky * v * .55 * n * dt; faceTo(kx, ky);
    const exit = kx && hotspots().find(h => h.edge === kx); if (exit && (kx < 0 ? X < w[0] : X > w[2])) { hero.walking = false; script(exit.act); return; }
    const nx = Math.max(w[0], Math.min(w[2], X)), ny = Math.max(w[1], Math.min(w[3], Y)), d = Math.hypot(nx - hero.x, (ny - hero.y) * 1.8); hero.x = nx; hero.y = ny; if (d > .05) stride(v, d); else hero.walking = false; return;
  }
  if (!walkJob) { hero.walking = false; return; } hero.running = walkJob.run; const dx = walkJob.x - hero.x, dy = walkJob.y - hero.y, d = Math.hypot(dx, dy * 1.6), v = (walkJob.run ? 126 : 70) * dt * G.rate;
  if (d <= v || d < .5) { hero.x = walkJob.x; hero.y = walkJob.y; walkJob.end(true); return; }
  faceTo(dx, dy); stride(0, v / G.rate); hero.x += dx / d * v; hero.y += dy / d * v;
}
async function go(room, x, y, face = 1) { await fade(1, 350); enter(room, x, y, face); await fade(0, 350); }
function enter(room, x, y, face = 1) { if (walkJob) walkJob.end(false); for (const k in keys) keys[k] = 0; S.room = room; if (x != null) { Object.assign(hero, { x, y, face, pose: null }); hero.row = hero.want = face < 0 ? 4 : 0; } npcs = (CAST[room] ? CAST[room]() : []); A.mood(); refresh(); }

// Run a scripted beat: input is locked until it finishes, then the game saves.
async function script(fn) {
  G.busy++; body.classList.add('busy'); $('label').className = '';
  try { await fn(); } finally { G.busy--; if (!G.busy) { body.classList.remove('busy'); refresh(); save(); } }
}
function hotspots() { return (SPOTS[S.room] || []).filter(h => !h.when || h.when()); }
function refresh() { // hotspots are real buttons: hover, touch and keyboard all work
  const box = $('spots'), list = S.room === 'title' ? [] : hotspots();
  box.replaceChildren(...list.map(h => {
    const b = document.createElement('button'), n = typeof h.name === 'function' ? h.name() : h.name; b.setAttribute('aria-label', n); b.dataset.id = h.id;
    Object.assign(b.style, { left: h.x / W * 100 + '%', top: h.y / H * 100 + '%', width: h.w / W * 100 + '%', height: h.h / H * 100 + '%', cursor: cursor() });
    const on = () => showLabel(h);
    b.onpointerenter = on; b.onfocus = on; b.onpointerleave = b.onblur = () => $('label').className = '';
    b.onclick = e => { e.stopPropagation(); A.init(); use(h); }; return b;
  }));
  $('stage').style.cursor = S.held ? cursor() : ''; near = null; drawBag(); if (typeof drawList === 'function') drawList(); countNotes($('bNotes').classList.contains('fresh'));
}
let last = 0; const PEOPLE = ['judith', 'sweeper', 'captain', 'keeper', 'ester', 'natan', 'hirsch', 'feivel', 'marsh'];
async function use(h) {
  if (G.busy) return; const now = performance.now(), run = now - last < 600; last = now; const item = S.held;
  const ok = await walkTo(h.sx ?? h.x + h.w / 2, h.sy ?? 180, run); if (!ok || G.busy) return;
  const cx = h.x + h.w / 2 - hero.x; hero.want = h.look ?? (Math.abs(cx) < 26 ? 6 : cx > 0 ? 7 : 5); hero.face = cx >= 0 ? 1 : -1; S.held = null;
  script(async () => { if (item) { const f = h.use && h.use[item]; if (f) await f(); else await say('adam', PEOPLE.includes(h.id) ? 'No. I’d have to explain it, and I can’t.' : REFUSE[Math.random() * REFUSE.length | 0]); } else await h.act(); });
}
const has = i => S.inv.includes(i);
function give(i) { if (!has(i)) { S.inv.push(i); sfx.get(); drawBag(); } }
function lose(i) { S.inv = S.inv.filter(x => x !== i); if (S.held === i) S.held = null; drawBag(); }
const _cur = {};
function cursor() { if (!S.held) return 'pointer'; if (!_cur[S.held]) { const g = mk(48, 48); g.imageSmoothingEnabled = false; g.drawImage(icon(S.held), 0, 0, 48, 48); _cur[S.held] = `url(${g.canvas.toDataURL()}) 24 24, pointer`; } return _cur[S.held]; }
function drawBag() {
  $('bag').replaceChildren(...S.inv.map(i => { const b = document.createElement('button'); b.append(icon(i), ITEMS[i].name); b.className = S.held === i ? 'held' : ''; b.setAttribute('aria-pressed', S.held === i); b.onclick = () => { if (G.busy) return; A.init(); if (S.held === i) { S.held = null; refresh(); return; } S.held = i; refresh(); script(ITEMS[i].look); }; return b; }));
}

// ---- close-up views (puzzles) ---------------------------------------------
function runView(v) {
  return new Promise(r => { v.end = x => { if (G.view !== v) return; if (!skip) { clearTimeout(tipT); $('say').textContent = ''; } G.view = null; body.classList.remove('view'); $('cv').style.cursor = ''; r(x); }; G.view = v; body.classList.add('view'); $('cv').style.cursor = v.cursor || 'default';
    const h = $('hint'), p = document.createElement('p'); p.textContent = v.hint + (G.kb && v.kh ? ' ' + v.kh : ''); h.replaceChildren(p); if (v.hints) { // three hints, each plainer than the last, then Adam will do it for you; a new stage of the work starts again at one
      const b = document.createElement('button'); let n = 0, st = v.stage?.(); b.className = 'hint'; const label = () => b.textContent = n < 3 ? `Hint ${n + 1} of 3` : 'Let Adam do it';
      b.onclick = () => { if (v.stage && v.stage() !== st) { st = v.stage(); n = 0; } if (n > 2) return v.solve(); const t = v.hints(st)[n++]; clearTimeout(tipT); p.textContent = t; label(); }; v.freshHint = () => { if (v.stage && v.stage() !== st) { st = v.stage(); n = 0; label(); } }; label(); h.append(b); }
    for (const [l, f] of v.buttons || []) { const b = document.createElement('button'); b.textContent = l; b.onclick = () => f(p); h.append(b); } });
}
function pt(e) { const r = $('cv').getBoundingClientRect(); return [(e.clientX - r.left) / r.width * W, (e.clientY - r.top) / r.height * H]; }
$('cv').addEventListener('pointerdown', e => { A.init(); if (G.view && !skip) { $('cv').setPointerCapture(e.pointerId); const p = pt(e); G.view.mx = p[0]; G.view.my = p[1]; G.view.down?.(...p); } });
$('cv').addEventListener('pointermove', e => { if (G.view) { const p = pt(e); G.view.mx = p[0]; G.view.my = p[1]; G.view.move?.(...p, e.buttons > 0 || e.pressure > 0); } });
for (const n of ['pointerup', 'pointercancel']) $('cv').addEventListener(n, () => G.view?.up?.());
$('stage').addEventListener('click', e => { A.init(); if (skip) { skip(); return; } if (G.busy || G.view || S.room === 'title' || e.target.closest('button')) return; const p = pt(e), now = performance.now(), run = now - last < 450; last = now; if (S.held) { S.held = null; refresh(); return; } walkTo(p[0], p[1], run); });
// Walk with arrows or WASD, E (or Enter) uses whatever is named, 1-9 picks an answer or a satchel item.
const MOVE = { ArrowLeft: 'left', ArrowRight: 'right', ArrowUp: 'up', ArrowDown: 'down', KeyA: 'left', KeyD: 'right', KeyW: 'up', KeyS: 'down' };
let near = null;
function nearest() {
  if (G.busy || !G.kb) { near = null; return; } if (ROOMS[S.room].look) return; let best = 46; const was = near; near = null;
  for (const h of hotspots()) { const cx = h.x + h.w / 2, d = Math.hypot((h.sx ?? cx) - hero.x, ((h.sy ?? 180) - hero.y) * .8) + Math.max(0, Math.abs(cx - hero.x) - h.w / 2) * .35; if (d < best) { best = d; near = h; } }
  if (near !== was) { const l = $('label'); if (near) { showLabel(near, 'E  '); } else l.className = ''; }
}
function showLabel(h, pre = '') { const l = $('label'), n = typeof h.name === 'function' ? h.name() : h.name; l.textContent = pre + (S.held ? `${ITEMS[S.held].name} → ${n}` : n); l.style.left = Math.max(16, Math.min(84, (h.x + h.w / 2) / W * 100)) + '%'; l.style.top = Math.max(9, h.y / H * 100) + '%'; l.className = 'on'; }
addEventListener('keydown', e => {
  if (e.metaKey || e.ctrlKey || e.altKey || $('notes').open || $('chap').open) return; const go = MOVE[e.code], act = ['KeyE', 'Enter', 'Space'].includes(e.code), n = +e.key;
  if (body.classList.contains('choosing')) { const b = [...$('choices').children], i = b.indexOf(document.activeElement); if (n && b[n - 1]) { e.preventDefault(); b[n - 1].click(); } else if (go === 'up' || go === 'down') { e.preventDefault(); b[(i + (go === 'down' ? 1 : b.length - (i < 0 ? 0 : 1))) % b.length].focus(); } else if (e.code === 'KeyE' && i >= 0) b[i].click(); return; }
  if (skip) { if ((act || e.key === 'Escape') && !e.repeat) { e.preventDefault(); skip(); } return; }
  if (G.view) { G.kb = 1; if (e.target.closest('#hint button') && act) return; if (G.view.key?.(go || (act ? 'act' : e.key), e)) e.preventDefault(); return; }
  if (S.room === 'title') return;
  if (ROOMS[S.room].look && (go === 'left' || go === 'right')) { e.preventDefault(); if (G.busy || e.repeat) return; A.init(); G.kb = 1; near = null; $('label').className = ''; const d = hotspots().filter(h => h.edge), h = d.find(h => h.edge === (go === 'left' ? -1 : 1)) || d[0]; if (h) use(h); return; }
  if (ROOMS[S.room].look && (go === 'up' || go === 'down')) { e.preventDefault(); if (G.busy) return; G.kb = 1; const a = hotspots().filter(h => !h.edge), at = a.indexOf(S.eye); near = S.eye = a[(at + (go === 'down' ? 1 : at < 0 ? 0 : -1) + a.length) % a.length]; showLabel(near, 'E  '); return; }
  if (go) { e.preventDefault(); if (e.repeat && !keys[go]) return; A.init(); keys[go] = 1; keyRun = e.shiftKey; G.kb = 1; if (document.activeElement?.closest?.('#spots')) document.activeElement.blur(); return; }
  if (e.repeat || G.busy) return; if (act && near && !(e.target.closest('button') && e.code !== 'KeyE')) { e.preventDefault(); A.init(); use(near); } else if (n && S.inv[n - 1]) $('bag').children[n - 1].click(); else if (e.code === 'KeyJ') $('bNotes').click(); else if (e.code === 'KeyH') $('bGoal').click(); else if (e.key === 'Escape' && S.held) { S.held = null; refresh(); }
});
addEventListener('keyup', e => { const g = MOVE[e.code]; if (g) keys[g] = 0; if (e.key === 'Shift') keyRun = 0; }); addEventListener('blur', () => { for (const k in keys) keys[k] = 0; });
addEventListener('pointermove', e => { if (e.pointerType === 'mouse' && G.kb && (Math.abs(e.movementX) + Math.abs(e.movementY) > 2)) { G.kb = 0; near = null; $('label').className = ''; } });

// ---- save ----------------------------------------------------------------
const state = () => ({ room: S.room, f: S.f, inv: S.inv, x: hero.x, y: hero.y });
function save() { if (S.room === 'title' || S.prologue) return; try { localStorage.setItem(SAVE, JSON.stringify(state())); } catch { } try { window.claude?.hot?.snapshot(() => state()); } catch { } }
function load() { try { return JSON.parse(localStorage.getItem(SAVE)); } catch { return null; } }

// ---- drawing -------------------------------------------------------------
const cell = mk(CW, CH);
const TINT = { studio: '#c8c2d8', hall: '#f0d0a8', square: '#a8b8dc', lane: '#9fb0d6', cemetery: '#a6b8d4', cellar: '#ffd6ac' };
function person(o) {
  const me = o.kind === 'adam', lamp = me && ROOMS[S.room].outfit === 'coat' && (S.prologue || has('lantern')), sheet = ART[me ? (ROOMS[S.room].outfit === 'vest' ? 'vest' : lamp ? 'lamp' : 'coat') : o.kind], talking = speaking === o.kind;
  let col, row = 0, flip = o.face < 0; // hero.row counts eight ways round; there are three drawn views, and left is right mirrored
  if (me) { row = [0, 0, 1, 0, 0, 0, 2, 0][o.row]; flip = o.row > 2 && o.row < 6; col = o.pose != null ? (o.pose === 12 && talking ? 12 + Math.floor(G.t * 3) % 2 : o.pose) : o.walking ? 4 + Math.floor((o.phase / Math.PI / 2 % 1 + 1) % 1 * 8) : talking ? [1, 0, 2, 0][Math.floor(G.t * 2.6) % 4] : 0; }
  else col = talking ? 2 + Math.floor(G.t * 3) % 2 : o.kind === 'sweeper' ? Math.floor(G.t * 1.3) % 2 : o.kind === 'captain' ? (G.t % 6 < 1.3 ? 1 : 0) : G.t % 5 < .8 ? 1 : 0;
  if (lamp) for (const r of [44, 30, 17]) C(cv, 'rgba(255,170,70,.06)', o.x + (row ? -8 : flip ? -15 : 15), o.y - 31, r);
  cv.fillStyle = 'rgba(0,0,0,.34)'; for (let i = -2; i < 3; i++) cv.fillRect(o.x - 13 + Math.abs(i) * 3 | 0, (o.y | 0) + i - 1, 27 - Math.abs(i) * 6, 1);
  if (!sheet.width) return; cell.globalCompositeOperation = 'source-over'; cell.clearRect(0, 0, CW, CH); cell.drawImage(sheet, col * CW, row * CH, CW, CH, 0, 0, CW, CH); cell.globalCompositeOperation = 'source-atop'; // take on the colour of the room
  cell.globalAlpha = 1; cell.globalCompositeOperation = 'multiply'; cell.fillStyle = TINT[S.room] || '#fff'; cell.fillRect(0, 0, CW, CH); cell.globalCompositeOperation = 'destination-in'; cell.drawImage(sheet, col * CW, row * CH, CW, CH, 0, 0, CW, CH);
  if (flip) { cv.save(); cv.translate((o.x | 0) + 36, (o.y | 0) - 90); cv.scale(-1, 1); cv.drawImage(cell.canvas, 0, 0); cv.restore(); } else cv.drawImage(cell.canvas, (o.x | 0) - 36, (o.y | 0) - 90);
}
function frame(t) {
  const dt = Math.min(.05, t - G.t || 0); G.t = t; cv.save(); cv.fillStyle = '#000'; cv.fillRect(0, 0, W, H);
  if (G.shake > 0 && !calm) { cv.translate((Math.random() - .5) * G.shake * 8 | 0, (Math.random() - .5) * G.shake * 8 | 0); } G.shake = Math.max(0, G.shake - dt * 1.6);
  if (G.view) { G.view.freshHint?.(); G.view.draw(cv, t); }
  else if (G.still) { const s = G.still, w = W, h = H; if (s.img.width) cv.drawImage(s.img, Math.round((W - w) / 2), Math.round((H - h) / 2), Math.round(w), Math.round(h)); if (['knock', 'opens', 'recognise', 'captain', 'sweeper'].includes(s.name)) rain(cv, t, 40, .25); }
  else {
    const room = ROOMS[S.room]; cv.drawImage(room.bg(S), 0, 0); room.anim?.(cv, t, S);
    if (S.room !== 'title') {
      stepHero(dt); const all = (S.hideHero || room.look ? npcs : [...npcs, hero]).slice().sort((a, b) => a.y - b.y); for (const o of all) person(o);
      if (room.front) cv.drawImage(room.front(), 0, 0); if (room.rain) rain(cv, t, 110, .42);
      nearest();
      if (!G.busy) hotspots().forEach((h, i) => { if (['study', 'archive'].includes(S.room) && !(h.bare || S.lit === h.id && !(S.f.found || []).includes(h.id))) return; if (h.edge) return; const k = (t * .55 + i * .37) % 1; if (k < .3) { const x = (h.gx ?? h.x + h.w / 2) | 0, y = (h.gy ?? h.y + h.h / 2) | 0, r = k < .1 || k > .2 ? 1 : 2; cv.fillStyle = '#fff3bf'; cv.fillRect(x - r, y, r * 2 + 1, 1); cv.fillRect(x, y - r, 1, r * 2 + 1); } });
    }
  }
  if (G.fade !== G.fadeTo) { const d = (G.fadeV || 2) * dt * G.rate; G.fade += Math.sign(G.fadeTo - G.fade) * Math.min(d, Math.abs(G.fadeTo - G.fade)); }
  cv.restore(); if (G.fade > 0) { cv.fillStyle = `rgba(${G.fadeRGB},${Math.round(G.fade * 8) / 8})`; cv.fillRect(0, 0, W, H); }
}
function loop(ms) { try { frame(ms / 1000); } catch (e) { console.error(e); } requestAnimationFrame(loop); }
