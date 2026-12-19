// Dawn Ring Pilot — an original browser flight game.
// You are the dawn mail pilot of a small island. Thread your propeller plane through
// eight glowing harbour rings over coast, fields, river and village, then line up and
// land on the home runway before the morning bell (the timer) runs out.
// Chase view: the aircraft stays in frame, instruments lit, terrain below, a target
// ring or the runway ahead, altitude / speed / heading always on the HUD.
// Static files only, no network. Keyboard and mouse both fly the plane.

const canvas = document.getElementById('game');
const ctx = canvas.getContext('2d');
const W = 1280;
const H = 720;
const TAU = Math.PI * 2;
const DEG = 180 / Math.PI;

function clamp(v, lo, hi) { return Math.max(lo, Math.min(hi, v)); }
function lerp(a, b, t) { return a + (b - a) * t; }
function wrapAngle(a) { while (a > Math.PI) a -= TAU; while (a < -Math.PI) a += TAU; return a; }
function headingDeg(rad) { return Math.round(((rad * DEG) % 360 + 360) % 360); }
function compass(deg) {
  const names = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];
  return names[Math.round(deg / 45) % 8];
}
// Deterministic scatter so the island is the same every flight.
function hash(n) { const x = Math.sin(n * 127.1 + 311.7) * 43758.5453; return x - Math.floor(x); }

// ---- The island -----------------------------------------------------------
// World units are metres. x east, y north. The runway sits at the south shore,
// heading north (heading 0 = north, angles grow clockwise like a compass).
const RUNWAY = { x: 0, y: -2600, length: 900, width: 90, heading: 0 };
const RINGS = [
  { x: 0,    y: -900,  alt: 260, r: 85 },
  { x: 650,  y: 150,   alt: 340, r: 80 },
  { x: 1450, y: 950,   alt: 430, r: 78 },
  { x: 900,  y: 1900,  alt: 520, r: 75 },
  { x: -250, y: 2400,  alt: 470, r: 75 },
  { x: -1350, y: 1650, alt: 390, r: 78 },
  { x: -1500, y: 500,  alt: 320, r: 80 },
  { x: -700, y: -700,  alt: 270, r: 85 },
];
const COURSE_SECONDS = 240;

const state = {
  screen: 'title', // title | play | win | lose | paused
  x: 0, y: -3400, alt: 240, heading: 0, speed: 62, throttle: 0.62,
  bank: 0, pitch: 0, climb: 0,
  ringIndex: 0, ringsDone: 0, score: 0, timeLeft: COURSE_SECONDS,
  message: '', messageT: 0, shake: 0, t: 0, landed: false, reason: '',
  best: Number(localStorage.getItem('dawn-ring-pilot-best') || 0),
};

function resetFlight() {
  state.x = 0; state.y = -3400; state.alt = 240; state.heading = 0;
  state.speed = 62; state.throttle = 0.62; state.bank = 0; state.pitch = 0;
  state.climb = 0; state.ringIndex = 0; state.ringsDone = 0; state.score = 0;
  state.timeLeft = COURSE_SECONDS; state.message = 'Thread ring 1 — follow the gold arrow';
  state.messageT = 4; state.shake = 0; state.landed = false; state.reason = '';
}

// ---- Input ----------------------------------------------------------------
const keys = new Set();
const mouse = { x: W / 2, y: H / 2, down: false, seen: false };
window.addEventListener('keydown', (e) => {
  const k = e.key.toLowerCase();
  if (['arrowup', 'arrowdown', 'arrowleft', 'arrowright', ' '].includes(k)) e.preventDefault();
  keys.add(k);
  if (k === 'enter' || k === ' ') confirm();
  if (k === 'p' || k === 'escape') togglePause();
  if (k === 'r' && state.screen !== 'title') { resetFlight(); state.screen = 'play'; }
  if (k === 'm') toggleMute();
});
window.addEventListener('keyup', (e) => keys.delete(e.key.toLowerCase()));
canvas.addEventListener('mousemove', (e) => {
  const rect = canvas.getBoundingClientRect();
  mouse.x = (e.clientX - rect.left) / rect.width * W;
  mouse.y = (e.clientY - rect.top) / rect.height * H;
  mouse.seen = true;
});
canvas.addEventListener('mousedown', () => { mouse.down = true; confirm(); });
window.addEventListener('mouseup', () => { mouse.down = false; });

function confirm() {
  ensureAudio();
  if (state.screen === 'title' || state.screen === 'win' || state.screen === 'lose') {
    resetFlight();
    state.screen = 'play';
  } else if (state.screen === 'paused') {
    state.screen = 'play';
  }
}
function togglePause() {
  if (state.screen === 'play') state.screen = 'paused';
  else if (state.screen === 'paused') state.screen = 'play';
}

// ---- Sound (tiny WebAudio, starts on first gesture) -----------------------
let audio = null;
let muted = false;
function ensureAudio() {
  if (audio || muted) return;
  try {
    audio = new (window.AudioContext || window.webkitAudioContext)();
  } catch { audio = null; }
}
function toggleMute() { muted = !muted; }
function tone(freq, dur, type = 'sine', gain = 0.06, when = 0) {
  if (!audio || muted) return;
  const t0 = audio.currentTime + when;
  const osc = audio.createOscillator();
  const g = audio.createGain();
  osc.type = type; osc.frequency.setValueAtTime(freq, t0);
  g.gain.setValueAtTime(gain, t0);
  g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
  osc.connect(g).connect(audio.destination);
  osc.start(t0); osc.stop(t0 + dur + 0.02);
}
function ringChime() { tone(880, 0.35, 'sine', 0.07); tone(1318, 0.45, 'sine', 0.06, 0.09); }
function thud() { tone(90, 0.5, 'triangle', 0.12); }
function fanfare() { [523, 659, 784, 1046].forEach((f, i) => tone(f, 0.5, 'triangle', 0.07, i * 0.14)); }

// ---- Flight model ---------------------------------------------------------
function targetPoint() {
  if (state.ringIndex < RINGS.length) return RINGS[state.ringIndex];
  return { x: RUNWAY.x, y: RUNWAY.y + 200, alt: 60, r: 120 };
}

function step(dt) {
  state.t += dt;
  if (state.messageT > 0) state.messageT -= dt;
  if (state.shake > 0) state.shake = Math.max(0, state.shake - dt * 2.2);
  if (state.screen !== 'play') {
    // Gentle idle drift behind the title / end screens.
    state.bank = Math.sin(state.t * 0.5) * 0.08;
    state.pitch = Math.sin(state.t * 0.7) * 0.03;
    return;
  }

  // Steering: keys, or mouse position relative to centre when it has moved.
  let bankWant = 0;
  let pitchWant = 0;
  if (keys.has('arrowleft') || keys.has('a')) bankWant -= 0.85;
  if (keys.has('arrowright') || keys.has('d')) bankWant += 0.85;
  if (keys.has('arrowup') || keys.has('w')) pitchWant += 0.5;
  if (keys.has('arrowdown') || keys.has('s')) pitchWant -= 0.5;
  if (bankWant === 0 && pitchWant === 0 && mouse.seen) {
    bankWant = clamp((mouse.x - W / 2) / (W * 0.32), -1, 1) * 0.8;
    pitchWant = clamp((H * 0.42 - mouse.y) / (H * 0.30), -1, 1) * 0.45;
    if (Math.abs(bankWant) < 0.06) bankWant = 0;
    if (Math.abs(pitchWant) < 0.06) pitchWant = 0;
  }
  state.bank = lerp(state.bank, bankWant, 1 - Math.pow(0.0015, dt));
  state.pitch = lerp(state.pitch, pitchWant, 1 - Math.pow(0.0015, dt));

  // Throttle: Shift / E up, Ctrl / Q down, mouse hold boosts.
  if (keys.has('shift') || keys.has('e')) state.throttle += dt * 0.55;
  if (keys.has('control') || keys.has('q')) state.throttle -= dt * 0.55;
  if (mouse.down) state.throttle += dt * 0.35;
  state.throttle = clamp(state.throttle, 0.12, 1);

  const targetSpeed = 34 + state.throttle * 78 - state.pitch * 16;
  state.speed = lerp(state.speed, targetSpeed, 1 - Math.pow(0.25, dt));
  state.heading = wrapAngle(state.heading + state.bank * dt * 0.62);
  state.climb = state.pitch * state.speed * 0.62 - (state.speed < 40 ? (40 - state.speed) * 0.35 : 0);
  state.alt += state.climb * dt;
  state.x += Math.sin(state.heading) * state.speed * dt;
  state.y += Math.cos(state.heading) * state.speed * dt;
  state.alt = Math.min(state.alt, 1400);
  state.timeLeft -= dt;

  // Ring capture: close in plan view and near the ring's altitude.
  if (state.ringIndex < RINGS.length) {
    const ring = RINGS[state.ringIndex];
    const dx = state.x - ring.x;
    const dy = state.y - ring.y;
    const dist = Math.hypot(dx, dy);
    if (dist < ring.r && Math.abs(state.alt - ring.alt) < 78) {
      const centred = 1 - dist / ring.r;
      const gained = 400 + Math.round(centred * 400);
      state.score += gained;
      state.ringsDone += 1;
      state.ringIndex += 1;
      ringChime();
      state.message = state.ringIndex < RINGS.length
        ? `Ring ${state.ringsDone} threaded  +${gained} — next ring ahead`
        : `All rings threaded  +${gained} — now land on the home runway`;
      state.messageT = 3.6;
    }
  }

  // Landing / crashing once every ring is done (or a soft early landing).
  const overRunway = Math.abs(state.x - RUNWAY.x) < RUNWAY.width
    && state.y > RUNWAY.y - RUNWAY.length / 2 && state.y < RUNWAY.y + RUNWAY.length / 2;
  if (state.alt <= 14) {
    const aligned = Math.abs(wrapAngle(state.heading - RUNWAY.heading)) < 0.38
      || Math.abs(wrapAngle(state.heading - RUNWAY.heading - Math.PI)) < 0.38;
    if (overRunway && aligned && Math.abs(state.climb) < 14 && state.speed < 96) {
      state.landed = true;
      if (state.ringsDone >= RINGS.length) {
        state.score += 1000 + Math.max(0, Math.round(state.timeLeft)) * 5;
        finish(true, 'A soft dawn landing, mail delivered on time.');
      } else {
        finish(false, `You landed safely, but only ${state.ringsDone} of ${RINGS.length} rings were threaded.`);
      }
    } else if (overRunway) {
      finish(false, 'Rough arrival on the runway — come in slower, lined up, gentle sink.');
    } else {
      finish(false, 'You put her down in the fields. The islanders will tow her home.');
    }
    state.alt = 14;
    return;
  }
  if (state.timeLeft <= 0) {
    finish(false, 'The morning bell rang — the mail run ran out of time.');
  }
}

function finish(won, reason) {
  state.screen = won ? 'win' : 'lose';
  state.reason = reason;
  state.shake = won ? 0 : 0.7;
  if (won) fanfare(); else thud();
  if (state.score > state.best) {
    state.best = state.score;
    localStorage.setItem('dawn-ring-pilot-best', String(state.best));
  }
}

// Project a world point into chase-view screen space.
// Forward is the heading; the camera sits behind and a little above the plane.
function project(wx, wy, walt) {
  const dx = wx - state.x;
  const dy = wy - state.y;
  const sinH = Math.sin(state.heading);
  const cosH = Math.cos(state.heading);
  const fwd = dx * sinH + dy * cosH;
  const right = dx * cosH - dy * sinH;
  if (fwd < 18) return null;
  const scale = 1050 / fwd;
  const horizonY = H * 0.40 + state.pitch * 130;
  const sx = W / 2 + right * scale - state.bank * 46;
  const sy = horizonY + (state.alt - walt) * scale * 0.92;
  return { x: sx, y: sy, scale, fwd, right };
}

// ---- Painting -------------------------------------------------------------
function skyAndSea() {
  const horizonY = H * 0.40 + state.pitch * 130;
  const sky = ctx.createLinearGradient(0, 0, 0, horizonY + 40);
  sky.addColorStop(0, '#2b3a6e');
  sky.addColorStop(0.45, '#7a5a8e');
  sky.addColorStop(0.78, '#e8845f');
  sky.addColorStop(1, '#ffc46b');
  ctx.fillStyle = sky;
  ctx.fillRect(0, 0, W, horizonY + 2);

  // Low sun, fixed to the east so turning swings it across the sky.
  const sunBearing = wrapAngle(Math.PI / 2 - state.heading);
  const sunX = W / 2 + Math.tan(clamp(sunBearing, -1.2, 1.2)) * 620;
  if (Math.abs(sunBearing) < 1.25) {
    const glow = ctx.createRadialGradient(sunX, horizonY - 26, 8, sunX, horizonY - 26, 260);
    glow.addColorStop(0, 'rgba(255,236,170,0.95)');
    glow.addColorStop(0.25, 'rgba(255,190,100,0.55)');
    glow.addColorStop(1, 'rgba(255,160,90,0)');
    ctx.fillStyle = glow;
    ctx.fillRect(sunX - 280, horizonY - 300, 560, 320);
    ctx.fillStyle = '#fff3c4';
    ctx.beginPath(); ctx.arc(sunX, horizonY - 26, 34, 0, TAU); ctx.fill();
  }

  // Dawn clouds: soft ellipses drifting with heading parallax.
  ctx.fillStyle = 'rgba(255,205,180,0.5)';
  for (let i = 0; i < 14; i++) {
    const bearing = wrapAngle(hash(i * 3 + 1) * TAU - state.heading);
    if (Math.abs(bearing) > 1.3) continue;
    const cx = W / 2 + Math.tan(bearing) * 700;
    const cy = 40 + hash(i * 7 + 2) * (horizonY - 130);
    const cw = 90 + hash(i * 11) * 190;
    ctx.beginPath();
    ctx.ellipse(cx, cy, cw, cw * 0.16, 0, 0, TAU);
    ctx.ellipse(cx + cw * 0.4, cy + 8, cw * 0.6, cw * 0.12, 0, 0, TAU);
    ctx.fill();
  }

  // Distant headlands on the horizon.
  ctx.fillStyle = 'rgba(62,58,104,0.85)';
  ctx.beginPath();
  ctx.moveTo(0, horizonY + 2);
  for (let sx = 0; sx <= W; sx += 32) {
    const bearing = state.heading + Math.atan2(sx - W / 2, 700);
    const ridge = Math.max(0, Math.sin(bearing * 3.1 + 1.2)) * 54 + Math.max(0, Math.sin(bearing * 7.3)) * 22;
    ctx.lineTo(sx, horizonY - ridge);
  }
  ctx.lineTo(W, horizonY + 2);
  ctx.closePath(); ctx.fill();

  // Sea below the horizon; the island is painted over it.
  const sea = ctx.createLinearGradient(0, horizonY, 0, H);
  sea.addColorStop(0, '#e8976a');
  sea.addColorStop(0.18, '#7d6a96');
  sea.addColorStop(0.45, '#33507e');
  sea.addColorStop(1, '#1d3358');
  ctx.fillStyle = sea;
  ctx.fillRect(0, horizonY, W, H - horizonY);
  // Sun glitter path on the water.
  if (Math.abs(sunBearing) < 1.1) {
    ctx.fillStyle = 'rgba(255,205,120,0.35)';
    for (let i = 0; i < 46; i++) {
      const yy = horizonY + 8 + i * 7.5;
      const spread = 14 + i * 3.4;
      const xx = sunX + (hash(i * 13 + Math.floor(state.t * 2)) - 0.5) * spread * 2;
      ctx.fillRect(xx, yy, 16 + hash(i) * 30, 2.4);
    }
  }
  return horizonY;
}

// Ground features are drawn far-to-near as projected quads / billboards.
function groundQuad(x1, y1, x2, y2, x3, y3, x4, y4, fill) {
  const pts = [project(x1, y1, 0), project(x2, y2, 0), project(x3, y3, 0), project(x4, y4, 0)];
  if (pts.some((p) => !p)) return;
  ctx.fillStyle = fill;
  ctx.beginPath();
  ctx.moveTo(pts[0].x, pts[0].y);
  for (let i = 1; i < 4; i++) ctx.lineTo(pts[i].x, pts[i].y);
  ctx.closePath(); ctx.fill();
}

function terrain() {
  // Island body: a big rounded landmass, then patchwork fields clipped inside it.
  const coast = [];
  for (let i = 0; i < 40; i++) {
    const a = (i / 40) * TAU;
    const r = 3350 + Math.sin(a * 3 + 0.7) * 420 + Math.cos(a * 5) * 260;
    coast.push([Math.sin(a) * r, Math.cos(a) * r + 100]);
  }
  const projected = coast.map(([x, y]) => project(x, y, 0));
  // Draw the island as a fan of triangles from its centre; triangles whose
  // corners fall behind the camera are skipped, the sea shows instead.
  const centre = project(0, 100, 0);
  const sand = '#e8c98f';
  const grass = '#5d8a4c';
  for (let i = 0; i < coast.length; i++) {
    const a = projected[i];
    const b = projected[(i + 1) % coast.length];
    if (!a || !b || !centre) continue;
    ctx.fillStyle = grass;
    ctx.beginPath();
    ctx.moveTo(centre.x, centre.y); ctx.lineTo(a.x, a.y); ctx.lineTo(b.x, b.y);
    ctx.closePath(); ctx.fill();
  }
  // Sandy shore band: short quads along the coast.
  for (let i = 0; i < coast.length; i++) {
    const [x1, y1] = coast[i];
    const [x2, y2] = coast[(i + 1) % coast.length];
    groundQuad(x1, y1, x2, y2, x2 * 0.94, y2 * 0.94 + 6, x1 * 0.94, y1 * 0.94 + 6, sand);
  }
  // Patchwork fields.
  const fieldColours = ['#6f9a52', '#87a94e', '#c9a959', '#4f7d45', '#9db45c', '#7a9a58'];
  for (let gx = -6; gx <= 6; gx++) {
    for (let gy = -6; gy <= 6; gy++) {
      const cx = gx * 520 + (hash(gx * 31 + gy * 7) - 0.5) * 160;
      const cy = gy * 520 + 100 + (hash(gx * 17 + gy * 41) - 0.5) * 160;
      if (Math.hypot(cx, cy - 100) > 2900) continue;
      const s = 235;
      groundQuad(cx - s, cy - s, cx + s, cy - s, cx + s, cy + s, cx - s, cy + s,
        fieldColours[Math.floor(hash(gx * 91 + gy * 57) * fieldColours.length)]);
    }
  }
  // River winding from the north hills to the south shore.
  ctx.strokeStyle = 'rgba(120,190,220,0.9)';
  ctx.lineCap = 'round';
  let prev = null;
  for (let i = 0; i <= 26; i++) {
    const yy = 2900 - i * 225;
    const xx = Math.sin(i * 0.55) * 620 - 250;
    const p = project(xx, yy, 0);
    if (p && prev) {
      ctx.lineWidth = clamp(p.scale * 46, 1, 42);
      ctx.beginPath(); ctx.moveTo(prev.x, prev.y); ctx.lineTo(p.x, p.y); ctx.stroke();
    }
    prev = p;
  }
  // Village: little houses with lit windows near the runway.
  const houses = [];
  for (let i = 0; i < 42; i++) {
    const hx = 420 + hash(i * 3) * 900;
    const hy = -2350 + hash(i * 5 + 1) * 900;
    houses.push([hx, hy, i]);
  }
  houses.sort((a, b) => Math.hypot(b[0] - state.x, b[1] - state.y) - Math.hypot(a[0] - state.x, a[1] - state.y));
  for (const [hx, hy, i] of houses) {
    const p = project(hx, hy, 0);
    if (!p || p.scale < 0.02) continue;
    const w = clamp(p.scale * 46, 2, 90);
    const h = w * 0.72;
    ctx.fillStyle = i % 3 ? '#f2e3c8' : '#e8b48a';
    ctx.fillRect(p.x - w / 2, p.y - h, w, h);
    ctx.fillStyle = '#a34a3a';
    ctx.beginPath();
    ctx.moveTo(p.x - w * 0.62, p.y - h); ctx.lineTo(p.x, p.y - h * 1.55); ctx.lineTo(p.x + w * 0.62, p.y - h);
    ctx.closePath(); ctx.fill();
    if (w > 14) {
      ctx.fillStyle = '#ffd873';
      ctx.fillRect(p.x - w * 0.28, p.y - h * 0.62, w * 0.16, h * 0.24);
      ctx.fillRect(p.x + w * 0.12, p.y - h * 0.62, w * 0.16, h * 0.24);
    }
  }
  // Pine trees scattered on the fields.
  const trees = [];
  for (let i = 0; i < 150; i++) {
    const tx = (hash(i * 19 + 4) - 0.5) * 5600;
    const ty = (hash(i * 23 + 9) - 0.5) * 5600 + 100;
    if (Math.hypot(tx, ty - 100) > 3000) continue;
    trees.push([tx, ty]);
  }
  trees.sort((a, b) => Math.hypot(b[0] - state.x, b[1] - state.y) - Math.hypot(a[0] - state.x, a[1] - state.y));
  for (const [tx, ty] of trees) {
    const p = project(tx, ty, 0);
    if (!p || p.scale < 0.015) continue;
    const h = clamp(p.scale * 64, 2, 120);
    ctx.fillStyle = '#2e5d3a';
    ctx.beginPath();
    ctx.moveTo(p.x, p.y - h); ctx.lineTo(p.x - h * 0.30, p.y); ctx.lineTo(p.x + h * 0.30, p.y);
    ctx.closePath(); ctx.fill();
    ctx.fillStyle = '#3f7a4a';
    ctx.beginPath();
    ctx.moveTo(p.x, p.y - h); ctx.lineTo(p.x - h * 0.20, p.y - h * 0.35); ctx.lineTo(p.x + h * 0.20, p.y - h * 0.35);
    ctx.closePath(); ctx.fill();
  }
}

function runway() {
  const { x, y, length, width } = RUNWAY;
  const hw = width / 2;
  const hl = length / 2;
  // Apron, strip, threshold bars and centreline dashes.
  groundQuad(x - hw - 60, y - hl - 60, x + hw + 60, y - hl - 60, x + hw + 60, y + hl + 60, x - hw - 60, y + hl + 60, '#8a8f7a');
  groundQuad(x - hw, y - hl, x + hw, y - hl, x + hw, y + hl, x - hw, y + hl, '#3c414d');
  for (let i = 0; i < 6; i++) {
    const bx = x - hw + 8 + i * ((width - 16) / 6);
    groundQuad(bx, y - hl + 12, bx + 7, y - hl + 12, bx + 7, y - hl + 74, bx, y - hl + 74, '#f5f2e6');
    groundQuad(bx, y + hl - 74, bx + 7, y + hl - 74, bx + 7, y + hl - 12, bx, y + hl - 12, '#f5f2e6');
  }
  for (let d = -hl + 110; d < hl - 90; d += 92) {
    groundQuad(x - 3.5, y + d, x + 3.5, y + d, x + 3.5, y + d + 46, x - 3.5, y + d + 46, '#ffd873');
  }
  // Edge lights, glowing in the dawn.
  for (let d = -hl; d <= hl; d += 100) {
    for (const side of [-1, 1]) {
      const p = project(x + side * (hw + 14), y + d, 4);
      if (!p) continue;
      const r = clamp(p.scale * 7, 1.2, 9);
      ctx.fillStyle = 'rgba(255,190,90,0.35)';
      ctx.beginPath(); ctx.arc(p.x, p.y, r * 2.4, 0, TAU); ctx.fill();
      ctx.fillStyle = '#ffe9a8';
      ctx.beginPath(); ctx.arc(p.x, p.y, r, 0, TAU); ctx.fill();
    }
  }
  // Hangar beside the strip.
  const hp = project(x - 260, y - 120, 0);
  if (hp && hp.scale > 0.02) {
    const w = clamp(hp.scale * 230, 4, 210);
    const h = w * 0.42;
    ctx.fillStyle = '#7a4a3d';
    ctx.fillRect(hp.x - w / 2, hp.y - h, w, h);
    ctx.fillStyle = '#93584a';
    ctx.beginPath();
    ctx.arc(hp.x, hp.y - h, w / 2, Math.PI, 0);
    ctx.closePath(); ctx.fill();
    ctx.fillStyle = '#ffd873';
    ctx.font = `bold ${clamp(w * 0.11, 6, 30)}px Georgia, serif`;
    ctx.textAlign = 'center';
    if (w > 90) ctx.fillText('DAWN MAIL', hp.x, hp.y - h * 0.45);
  }
}

function rings() {
  // Far rings first so the next ring paints on top.
  const order = RINGS.map((ring, i) => ({ ring, i }))
    .sort((a, b) => Math.hypot(b.ring.x - state.x, b.ring.y - state.y)
      - Math.hypot(a.ring.x - state.x, a.ring.y - state.y));
  for (const { ring, i } of order) {
    if (i < state.ringIndex) continue;
    const p = project(ring.x, ring.y, ring.alt);
    if (!p) continue;
    const isNext = i === state.ringIndex;
    const r = ring.r * p.scale;
    if (r < 3) continue;
    const pulse = isNext ? 1 + Math.sin(state.t * 4) * 0.035 : 1;
    ctx.save();
    ctx.translate(p.x, p.y);
    ctx.rotate(-state.bank * 0.55);
    // Halo, torus body, inner rim, sparkle studs.
    ctx.strokeStyle = isNext ? 'rgba(255,190,80,0.30)' : 'rgba(150,210,255,0.20)';
    ctx.lineWidth = clamp(r * 0.30, 2, 46);
    ctx.beginPath(); ctx.arc(0, 0, r * pulse, 0, TAU); ctx.stroke();
    const grad = ctx.createLinearGradient(-r, -r, r, r);
    if (isNext) { grad.addColorStop(0, '#ffe9a8'); grad.addColorStop(0.5, '#ffb340'); grad.addColorStop(1, '#ff7a3c'); }
    else { grad.addColorStop(0, '#cfeaff'); grad.addColorStop(1, '#5fa8d8'); }
    ctx.strokeStyle = grad;
    ctx.lineWidth = clamp(r * 0.15, 1.6, 26);
    ctx.beginPath(); ctx.arc(0, 0, r * pulse, 0, TAU); ctx.stroke();
    ctx.strokeStyle = 'rgba(255,255,255,0.75)';
    ctx.lineWidth = clamp(r * 0.045, 1, 7);
    ctx.beginPath(); ctx.arc(0, 0, r * pulse * 0.90, 0, TAU); ctx.stroke();
    ctx.fillStyle = isNext ? '#fff6d8' : '#dff2ff';
    for (let s = 0; s < 8; s++) {
      const a = (s / 8) * TAU + state.t * (isNext ? 0.7 : 0.2);
      const sr = clamp(r * 0.055, 1, 8);
      ctx.beginPath();
      ctx.arc(Math.cos(a) * r * pulse, Math.sin(a) * r * pulse, sr, 0, TAU);
      ctx.fill();
    }
    if (isNext && r > 26) {
      ctx.fillStyle = '#fff3c4';
      ctx.font = `bold ${clamp(r * 0.34, 14, 54)}px Georgia, serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(String(i + 1), 0, 2);
    }
    ctx.restore();
  }
}

// The aircraft, seen from behind and slightly above: cream fuselage, teal wings,
// striped tail, spinning prop blur at the nose (hidden ahead), lit nav lights.
function aircraft() {
  const cx = W / 2 + state.bank * 26;
  const cy = H * 0.66 - state.pitch * 42 + Math.sin(state.t * 2.1) * 3;
  ctx.save();
  ctx.translate(cx, cy);
  ctx.rotate(state.bank * 0.62);
  const s = 1.28; // overall size; squash vertically for a true chase view
  ctx.scale(s, s * 0.80);

  // Soft shadow of the plane cast far below is skipped; a glow grounds her.
  ctx.fillStyle = 'rgba(255,180,100,0.16)';
  ctx.beginPath(); ctx.ellipse(0, 46, 190, 30, 0, 0, TAU); ctx.fill();

  // Main wing (behind fuselage), teal with cream tips and roundels.
  const wing = ctx.createLinearGradient(-215, 0, 215, 0);
  wing.addColorStop(0, '#1f6f74'); wing.addColorStop(0.5, '#2e939a'); wing.addColorStop(1, '#1f6f74');
  ctx.fillStyle = wing;
  ctx.beginPath();
  ctx.moveTo(-218, 16); ctx.quadraticCurveTo(-120, -16, -34, -8);
  ctx.lineTo(34, -8); ctx.quadraticCurveTo(120, -16, 218, 16);
  ctx.quadraticCurveTo(120, 30, 30, 24); ctx.lineTo(-30, 24);
  ctx.quadraticCurveTo(-120, 30, -218, 16);
  ctx.closePath(); ctx.fill();
  ctx.fillStyle = '#f6ead2';
  ctx.beginPath(); ctx.ellipse(-196, 13, 24, 9, 0.12, 0, TAU); ctx.fill();
  ctx.beginPath(); ctx.ellipse(196, 13, 24, 9, -0.12, 0, TAU); ctx.fill();
  for (const side of [-1, 1]) {
    ctx.fillStyle = '#e8845f';
    ctx.beginPath(); ctx.arc(side * 138, 8, 15, 0, TAU); ctx.fill();
    ctx.fillStyle = '#fff3c4';
    ctx.beginPath(); ctx.arc(side * 138, 8, 8, 0, TAU); ctx.fill();
  }
  // Aileron lines.
  ctx.strokeStyle = 'rgba(10,50,54,0.55)';
  ctx.lineWidth = 2.4;
  for (const side of [-1, 1]) {
    ctx.beginPath();
    ctx.moveTo(side * 86, -4); ctx.quadraticCurveTo(side * 150, -2, side * 202, 12);
    ctx.stroke();
  }

  // Tailplane.
  ctx.fillStyle = '#257a80';
  ctx.beginPath();
  ctx.moveTo(-92, 66); ctx.quadraticCurveTo(0, 50, 92, 66);
  ctx.quadraticCurveTo(0, 82, -92, 66);
  ctx.closePath(); ctx.fill();

  // Fuselage: tapered body from tail (near camera, lower) to nose (ahead, upper).
  const body = ctx.createLinearGradient(-34, 0, 34, 0);
  body.addColorStop(0, '#d9c49c'); body.addColorStop(0.42, '#f8efdb');
  body.addColorStop(0.62, '#fffaf0'); body.addColorStop(1, '#cbb489');
  ctx.fillStyle = body;
  ctx.beginPath();
  ctx.moveTo(0, -118);
  ctx.quadraticCurveTo(30, -96, 33, -38);
  ctx.quadraticCurveTo(34, 26, 20, 74);
  ctx.quadraticCurveTo(10, 92, 0, 94);
  ctx.quadraticCurveTo(-10, 92, -20, 74);
  ctx.quadraticCurveTo(-34, 26, -33, -38);
  ctx.quadraticCurveTo(-30, -96, 0, -118);
  ctx.closePath(); ctx.fill();
  // Racing stripe along the spine.
  ctx.fillStyle = '#e0643c';
  ctx.beginPath();
  ctx.moveTo(-6, -112); ctx.lineTo(6, -112); ctx.lineTo(9, 88); ctx.lineTo(-9, 88);
  ctx.closePath(); ctx.fill();

  // Canopy with dawn glint and the pilot's helmet.
  const canopy = ctx.createLinearGradient(-20, -84, 20, -20);
  canopy.addColorStop(0, '#bfe6f2'); canopy.addColorStop(0.5, '#4a7fa5'); canopy.addColorStop(1, '#274b6e');
  ctx.fillStyle = canopy;
  ctx.beginPath(); ctx.ellipse(0, -52, 21, 38, 0, 0, TAU); ctx.fill();
  ctx.fillStyle = '#8a4a2e';
  ctx.beginPath(); ctx.arc(0, -38, 10.5, 0, TAU); ctx.fill();
  ctx.fillStyle = 'rgba(255,255,255,0.75)';
  ctx.beginPath(); ctx.ellipse(-8, -70, 6, 16, 0.35, 0, TAU); ctx.fill();
  ctx.strokeStyle = 'rgba(20,40,60,0.6)';
  ctx.lineWidth = 2;
  ctx.beginPath(); ctx.ellipse(0, -52, 21, 38, 0, 0, TAU); ctx.stroke();

  // Vertical fin with sun emblem, rudder hinge line.
  ctx.fillStyle = '#e0643c';
  ctx.beginPath();
  ctx.moveTo(-4, 40); ctx.quadraticCurveTo(-6, -6, 2, -30);
  ctx.quadraticCurveTo(12, -8, 10, 44); ctx.quadraticCurveTo(2, 52, -4, 40);
  ctx.closePath(); ctx.fill();
  ctx.fillStyle = '#ffd873';
  ctx.beginPath(); ctx.arc(3, 8, 8.5, 0, TAU); ctx.fill();
  ctx.strokeStyle = 'rgba(90,30,16,0.6)';
  ctx.beginPath(); ctx.moveTo(8, -16); ctx.quadraticCurveTo(10, 16, 9, 42); ctx.stroke();

  // Propeller blur disc peeking around the nose.
  ctx.strokeStyle = 'rgba(240,240,230,0.35)';
  ctx.lineWidth = 5;
  ctx.beginPath(); ctx.ellipse(0, -120, 52, 13, 0, 0, TAU); ctx.stroke();
  ctx.fillStyle = '#3c414d';
  ctx.beginPath(); ctx.ellipse(0, -119, 9, 7, 0, 0, TAU); ctx.fill();

  // Navigation lights: red left, green right, white tail strobe.
  const blink = (state.t % 1.1) < 0.12;
  const lights = [[-216, 14, '#ff4a3c'], [216, 14, '#3ce07a'], [0, 94, blink ? '#ffffff' : '#ffe9a8']];
  for (const [lx, ly, colour] of lights) {
    ctx.fillStyle = colour;
    ctx.globalAlpha = 0.28;
    ctx.beginPath(); ctx.arc(lx, ly, 13, 0, TAU); ctx.fill();
    ctx.globalAlpha = 1;
    ctx.beginPath(); ctx.arc(lx, ly, 4.6, 0, TAU); ctx.fill();
  }
  ctx.restore();
}

// ---- HUD and instrument panel ---------------------------------------------
function panel(x, y, w, h, r = 14) {
  ctx.fillStyle = 'rgba(16,24,46,0.72)';
  ctx.strokeStyle = 'rgba(255,205,130,0.55)';
  ctx.lineWidth = 1.6;
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, r);
  ctx.fill(); ctx.stroke();
}
function hudText(text, x, y, size, colour = '#fff6e0', align = 'left', bold = true) {
  ctx.fillStyle = colour;
  ctx.font = `${bold ? 'bold ' : ''}${size}px Georgia, serif`;
  ctx.textAlign = align;
  ctx.textBaseline = 'middle';
  ctx.fillText(text, x, y);
}

function gauge(cx, cy, r, label, value, min, max, unit) {
  ctx.fillStyle = '#141d33';
  ctx.strokeStyle = '#c9a959';
  ctx.lineWidth = 2.4;
  ctx.beginPath(); ctx.arc(cx, cy, r, 0, TAU); ctx.fill(); ctx.stroke();
  // Lit tick ring.
  for (let i = 0; i <= 10; i++) {
    const a = Math.PI * 0.75 + (i / 10) * Math.PI * 1.5;
    const inner = i % 5 === 0 ? r * 0.74 : r * 0.82;
    ctx.strokeStyle = '#ffe9a8';
    ctx.lineWidth = i % 5 === 0 ? 2.6 : 1.4;
    ctx.beginPath();
    ctx.moveTo(cx + Math.cos(a) * inner, cy + Math.sin(a) * inner);
    ctx.lineTo(cx + Math.cos(a) * r * 0.92, cy + Math.sin(a) * r * 0.92);
    ctx.stroke();
  }
  const frac = clamp((value - min) / (max - min), 0, 1);
  const na = Math.PI * 0.75 + frac * Math.PI * 1.5;
  ctx.strokeStyle = '#ff8a4a';
  ctx.lineWidth = 3.4;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(cx, cy);
  ctx.lineTo(cx + Math.cos(na) * r * 0.80, cy + Math.sin(na) * r * 0.80);
  ctx.stroke();
  ctx.fillStyle = '#f6ead2';
  ctx.beginPath(); ctx.arc(cx, cy, 4.4, 0, TAU); ctx.fill();
  hudText(label, cx, cy + r * 0.50, 10, '#ffd873', 'center');
  hudText(`${Math.round(value)}${unit}`, cx, cy - r * 0.40, 15, '#ffffff', 'center');
}

function artificialHorizon(cx, cy, r) {
  ctx.save();
  ctx.beginPath(); ctx.arc(cx, cy, r, 0, TAU); ctx.clip();
  ctx.translate(cx, cy);
  ctx.rotate(-state.bank * 0.9);
  const pitchPx = state.pitch * r * 0.9;
  ctx.fillStyle = '#4a86b8';
  ctx.fillRect(-r * 1.4, -r * 1.4 + pitchPx, r * 2.8, r * 1.4);
  ctx.fillStyle = '#8a6238';
  ctx.fillRect(-r * 1.4, pitchPx, r * 2.8, r * 1.4);
  ctx.strokeStyle = '#fff6e0';
  ctx.lineWidth = 2.2;
  ctx.beginPath(); ctx.moveTo(-r * 1.4, pitchPx); ctx.lineTo(r * 1.4, pitchPx); ctx.stroke();
  ctx.restore();
  ctx.strokeStyle = '#c9a959';
  ctx.lineWidth = 2.4;
  ctx.beginPath(); ctx.arc(cx, cy, r, 0, TAU); ctx.stroke();
  // Fixed aircraft symbol.
  ctx.strokeStyle = '#ffd873';
  ctx.lineWidth = 3.2;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(cx - r * 0.55, cy); ctx.lineTo(cx - r * 0.16, cy);
  ctx.lineTo(cx, cy + r * 0.14); ctx.lineTo(cx + r * 0.16, cy);
  ctx.lineTo(cx + r * 0.55, cy);
  ctx.stroke();
  hudText('ATTITUDE', cx, cy + r * 0.72, 10, '#ffd873', 'center');
}

function dashboard() {
  const y = H - 118;
  panel(18, y, 520, 102, 18);
  gauge(86, y + 50, 42, 'ALTITUDE', state.alt, 0, 1200, ' m');
  gauge(196, y + 50, 42, 'SPEED', state.speed * 3.6, 0, 420, '');
  hudText('km/h', 196, y + 86, 11, '#ffd873', 'center');
  artificialHorizon(306, y + 46, 40);
  // Heading tape.
  const deg = headingDeg(state.heading);
  hudText('HEADING', 452, y + 22, 12, '#ffd873', 'center');
  hudText(`${String(deg).padStart(3, '0')}° ${compass(deg)}`, 452, y + 48, 27, '#ffffff', 'center');
  ctx.save();
  ctx.beginPath(); ctx.rect(382, y + 66, 140, 24); ctx.clip();
  for (let d = -60; d <= 60; d += 15) {
    const shown = ((deg + d) % 360 + 360) % 360;
    const tx = 452 + d * 1.9;
    ctx.strokeStyle = d === 0 ? '#ff8a4a' : '#ffe9a8';
    ctx.lineWidth = d === 0 ? 2.6 : 1.4;
    ctx.beginPath(); ctx.moveTo(tx, y + 68); ctx.lineTo(tx, y + (shown % 45 === 0 ? 82 : 76)); ctx.stroke();
    if (shown % 45 === 0) hudText(compass(shown), tx, y + 90, 10.5, '#fff6e0', 'center');
  }
  ctx.restore();
  // Throttle bar on the right of the panel row.
  panel(W - 252, y, 234, 102, 18);
  hudText('THROTTLE', W - 135, y + 24, 12, '#ffd873', 'center');
  ctx.fillStyle = '#141d33';
  ctx.beginPath(); ctx.roundRect(W - 228, y + 42, 186, 20, 10); ctx.fill();
  const tGrad = ctx.createLinearGradient(W - 228, 0, W - 42, 0);
  tGrad.addColorStop(0, '#3ce07a'); tGrad.addColorStop(0.7, '#ffd873'); tGrad.addColorStop(1, '#ff7a3c');
  ctx.fillStyle = tGrad;
  ctx.beginPath(); ctx.roundRect(W - 228, y + 42, 186 * state.throttle, 20, 10); ctx.fill();
  hudText(`${Math.round(state.throttle * 100)}%   ·   climb ${state.climb >= 0 ? '+' : ''}${state.climb.toFixed(0)} m/s`,
    W - 135, y + 82, 16, '#ffffff', 'center');
}

function topHud() {
  const deg = headingDeg(state.heading);
  panel(18, 16, 470, 58, 14);
  hudText(`ALT ${Math.round(state.alt)} m`, 36, 45, 22);
  hudText(`SPD ${Math.round(state.speed * 3.6)} km/h`, 196, 45, 22);
  hudText(`HDG ${String(deg).padStart(3, '0')}°`, 372, 45, 22);

  panel(W - 438, 16, 420, 58, 14);
  const mins = Math.max(0, Math.floor(state.timeLeft / 60));
  const secs = Math.max(0, Math.floor(state.timeLeft % 60));
  hudText(`RINGS ${state.ringsDone}/${RINGS.length}`, W - 420, 45, 22);
  hudText(`SCORE ${state.score}`, W - 258, 45, 22);
  hudText(`${mins}:${String(secs).padStart(2, '0')}`, W - 96, 45, 24,
    state.timeLeft < 30 ? '#ff8a7a' : '#fff6e0');

  // Guidance arrow toward the next ring (or the runway).
  if (state.screen === 'play') {
    const target = targetPoint();
    const bearing = Math.atan2(target.x - state.x, target.y - state.y);
    const rel = wrapAngle(bearing - state.heading);
    const dist = Math.hypot(target.x - state.x, target.y - state.y);
    const ax = W / 2;
    const ay = 58;
    panel(ax - 118, 16, 236, 84, 14);
    ctx.save();
    ctx.translate(ax, ay - 8);
    ctx.rotate(rel);
    ctx.fillStyle = '#ffb340';
    ctx.beginPath();
    ctx.moveTo(0, -26); ctx.lineTo(13, 10); ctx.lineTo(0, 2); ctx.lineTo(-13, 10);
    ctx.closePath(); ctx.fill();
    ctx.restore();
    const label = state.ringIndex < RINGS.length ? `RING ${state.ringIndex + 1}` : 'RUNWAY';
    hudText(`${label}  ${dist >= 1000 ? `${(dist / 1000).toFixed(1)} km` : `${Math.round(dist)} m`}`,
      ax, 88, 16, '#ffe9a8', 'center');
  }

  if (state.messageT > 0 && state.message) {
    ctx.globalAlpha = clamp(state.messageT, 0, 1);
    panel(W / 2 - 330, 112, 660, 44, 22);
    hudText(state.message, W / 2, 134, 20, '#fff3c4', 'center');
    ctx.globalAlpha = 1;
  }
}

// ---- Screens --------------------------------------------------------------
function centredPanel(w, h) {
  const x = (W - w) / 2;
  const y = (H - h) / 2 - 30;
  ctx.fillStyle = 'rgba(13,20,42,0.78)';
  ctx.strokeStyle = 'rgba(255,205,130,0.8)';
  ctx.lineWidth = 2;
  ctx.beginPath(); ctx.roundRect(x, y, w, h, 22); ctx.fill(); ctx.stroke();
  return { x, y, w, h };
}

function titleScreen() {
  const p = centredPanel(760, 430);
  hudText('DAWN RING PILOT', W / 2, p.y + 62, 58, '#ffd873', 'center');
  hudText('Thread eight harbour rings over the island at first light,', W / 2, p.y + 116, 21, '#fff6e0', 'center', false);
  hudText('then land on the home runway before the morning bell.', W / 2, p.y + 146, 21, '#fff6e0', 'center', false);
  const rows = [
    ['← →  or  A / D', 'bank and turn'],
    ['↑ ↓  or  W / S', 'climb and descend'],
    ['Shift / Ctrl  (E / Q)', 'throttle up / down'],
    ['Mouse', 'steer by pointing; hold button for boost'],
    ['P pause   ·   R restart   ·   M mute', ''],
  ];
  rows.forEach(([keysText, what], i) => {
    const yy = p.y + 196 + i * 34;
    hudText(keysText, W / 2 - 24, yy, 19, '#ffb340', 'right');
    hudText(what, W / 2 + 24, yy, 19, '#e8ecf8', 'left', false);
  });
  const pulse = 0.75 + Math.sin(state.t * 3.2) * 0.25;
  ctx.globalAlpha = pulse;
  hudText('Press ENTER or click to take off', W / 2, p.y + 392, 25, '#ffffff', 'center');
  ctx.globalAlpha = 1;
  if (state.best > 0) hudText(`Best score ${state.best}`, W / 2, p.y + 420, 16, '#ffd873', 'center');
}

function endScreen() {
  const won = state.screen === 'win';
  const p = centredPanel(720, 380);
  hudText(won ? 'MAIL DELIVERED!' : 'FLIGHT OVER', W / 2, p.y + 66, 52,
    won ? '#8ae08a' : '#ff9a7a', 'center');
  // Word-wrap the reason by hand into at most two lines.
  const words = state.reason.split(' ');
  const lines = [''];
  for (const word of words) {
    if ((lines[lines.length - 1] + ' ' + word).trim().length > 52) lines.push(word);
    else lines[lines.length - 1] = (lines[lines.length - 1] + ' ' + word).trim();
  }
  lines.forEach((line, i) => hudText(line, W / 2, p.y + 122 + i * 30, 20, '#fff6e0', 'center', false));
  const statsY = p.y + 122 + lines.length * 30 + 26;
  hudText(`Rings threaded   ${state.ringsDone} / ${RINGS.length}`, W / 2, statsY, 22, '#e8ecf8', 'center', false);
  hudText(`Final score   ${state.score}`, W / 2, statsY + 38, 26, '#ffd873', 'center');
  hudText(`Best score   ${state.best}`, W / 2, statsY + 74, 18, '#c9d4ee', 'center', false);
  const pulse = 0.75 + Math.sin(state.t * 3.2) * 0.25;
  ctx.globalAlpha = pulse;
  hudText('Press ENTER or click to fly again', W / 2, p.y + 348, 23, '#ffffff', 'center');
  ctx.globalAlpha = 1;
}

function pausedScreen() {
  ctx.fillStyle = 'rgba(10,16,34,0.45)';
  ctx.fillRect(0, 0, W, H);
  hudText('PAUSED', W / 2, H / 2 - 40, 54, '#ffd873', 'center');
  hudText('Press P or ENTER to keep flying', W / 2, H / 2 + 12, 22, '#fff6e0', 'center', false);
}

function render() {
  ctx.save();
  if (state.shake > 0) {
    ctx.translate((hash(Math.floor(state.t * 40)) - 0.5) * state.shake * 18,
      (hash(Math.floor(state.t * 40) + 9) - 0.5) * state.shake * 14);
  }
  skyAndSea();
  terrain();
  runway();
  rings();
  aircraft();
  ctx.restore();
  topHud();
  dashboard();
  if (state.screen === 'title') titleScreen();
  else if (state.screen === 'win' || state.screen === 'lose') endScreen();
  else if (state.screen === 'paused') pausedScreen();
}

// ---- Screenshot staging (?shot=start|play|ring|end) -----------------------
// Each scene sets a real flight state and paints the real renderer, so the
// screenshots are honest frames of the game itself.
function stageShot(name) {
  resetFlight();
  if (name === 'start') {
    state.screen = 'title';
    state.x = 0; state.y = -1900; state.alt = 330; state.heading = 0.12;
    state.bank = 0.10; state.speed = 74; state.throttle = 0.7; state.t = 2.4;
    state.message = ''; state.messageT = 0;
  } else if (name === 'play') {
    state.screen = 'play';
    state.x = -120; state.y = -1560; state.alt = 275; state.heading = 0.10;
    state.bank = 0.22; state.pitch = 0.08; state.speed = 82; state.throttle = 0.78;
    state.score = 0; state.timeLeft = 228; state.t = 6.2;
    state.message = 'Thread ring 1 — follow the gold arrow'; state.messageT = 4;
  } else if (name === 'ring') {
    state.screen = 'play';
    state.ringIndex = 3; state.ringsDone = 3; state.score = 2380;
    state.x = 1180; state.y = 1420; state.alt = 500; state.heading = -0.62;
    state.bank = -0.48; state.pitch = 0.14; state.speed = 96; state.throttle = 0.88;
    state.timeLeft = 164; state.t = 11.7;
    state.message = 'Ring 3 threaded  +760 — next ring ahead'; state.messageT = 4;
  } else if (name === 'end') {
    state.screen = 'win';
    state.ringsDone = 8; state.ringIndex = 8; state.score = 7840; state.best = 7840;
    state.reason = 'A soft dawn landing, mail delivered on time.';
    state.x = 0; state.y = -3350; state.alt = 190; state.heading = 0.03;
    state.bank = 0.05; state.speed = 58; state.throttle = 0.4; state.timeLeft = 71; state.t = 19.3;
    state.message = ''; state.messageT = 0;
  }
  render();
  render();
  window.__shotReady = true;
}

// ---- Main loop ------------------------------------------------------------
const params = new URLSearchParams(window.location.search);
const shot = params.get('shot');
if (shot) {
  stageShot(shot);
} else {
  resetFlight();
  state.screen = 'title';
  state.message = ''; state.messageT = 0;
  state.y = -1900; state.alt = 330; state.heading = 0.12;
  let last = performance.now();
  const frame = (now) => {
    const dt = clamp((now - last) / 1000, 0, 0.05);
    last = now;
    step(dt);
    render();
    requestAnimationFrame(frame);
  };
  requestAnimationFrame(frame);
}
