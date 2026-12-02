// Neon Breaker — Arcade Brick Smash.
// A neon brick-breaker arcade game, written from scratch for make.fun's
// best-arcade-game-20261201-2000 bounty. All art is drawn on canvas in this
// file; no downloaded assets, no network requests, no copied game.
//
// You are the last paddle pilot of the Neon Grid. Smash every brick across
// 5 levels to win. Bricks drop power-ups: W widens your paddle, M splits
// the ball into three, S slows the ball, L grants an extra life. Steel
// bricks cannot be broken — play around them. Three lives, rising ball
// speed every level, and a victory screen when level 5 falls.
//
// Controls: Arrow keys / A D move the paddle, mouse steers it directly,
// Space (or click) serves the ball, P pauses, R or Enter restarts,
// Enter / click starts from the title screen.
//
// Every level layout is built from a fixed seed, so the same level always
// plays the same course (fair, reproducible). Difficulty comes from the
// layout and the ball speed, never from hidden randomness.

'use strict';
const cv = document.getElementById('game');
const ctx = cv.getContext('2d');
const W = 1280, H = 800;
const PADDLE_Y = 748, PADDLE_H = 18, PADDLE_W = 150, PADDLE_WIDE = 230;
const BALL_R = 10, WALL = 24, TOP = 84;
const LEVELS = 5, START_LIVES = 3;
const ROW_COLORS = ['#ff2d78', '#ff7a1a', '#ffd21a', '#2dff7a', '#1ac8ff', '#b44bff'];

// Seeded RNG: the same seed always deals the same level.
function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const state = {
  phase: 'title', // title | serving | playing | paused | over | victory
  time: 0, score: 0, best: 0, lives: START_LIVES, level: 1,
  combo: 0, comboBest: 0, bricksLeft: 0, bricksTotal: 0,
  shake: 0, flash: 0, msg: '', msgT: 0, levelBonus: 0,
  paddle: { x: 565, w: PADDLE_W, wideT: 0, speed: 760, targetX: null },
  balls: [], // {x, y, vx, vy, stuck}
  bricks: [], // {x, y, w, h, hp, maxHp, kind: 'normal'|'steel'|'gold', color, score}
  powers: [], // falling power-ups {x, y, vy, kind: 'W'|'M'|'S'|'L'}
  parts: [], // particles {x, y, vx, vy, life, color, size}
  stars: [], // background stars {x, y, s, tw}
  levelSeed: 0,
};
try { state.best = Number(localStorage.getItem('neon-breaker-best') || 0) || 0; } catch (e) { state.best = 0; }
for (let i = 0; i < 90; i++) {
  state.stars.push({ x: Math.random() * W, y: Math.random() * H, s: Math.random() * 2 + 0.5, tw: Math.random() * 6.28 });
}

// ---------------------------------------------------------------- audio
let AC = null;
function beep(freq, dur, type, vol, slideTo) {
  try {
    if (!AC) AC = new (window.AudioContext || window.webkitAudioContext)();
    if (AC.state === 'suspended') AC.resume();
    const o = AC.createOscillator(), g = AC.createGain();
    o.type = type || 'square'; o.frequency.setValueAtTime(freq, AC.currentTime);
    if (slideTo) o.frequency.exponentialRampToValueAtTime(slideTo, AC.currentTime + dur);
    g.gain.setValueAtTime(vol || 0.06, AC.currentTime);
    g.gain.exponentialRampToValueAtTime(0.0001, AC.currentTime + dur);
    o.connect(g); g.connect(AC.destination);
    o.start(); o.stop(AC.currentTime + dur);
  } catch (e) { /* sound is optional */ }
}
const sfx = {
  paddle: () => beep(220, 0.07, 'square', 0.05, 330),
  brick: () => beep(520, 0.06, 'square', 0.06, 780),
  steel: () => beep(140, 0.05, 'sawtooth', 0.05, 110),
  power: () => { beep(660, 0.09, 'sine', 0.07, 990); setTimeout(() => beep(990, 0.12, 'sine', 0.07, 1320), 70); },
  lose: () => beep(320, 0.4, 'sawtooth', 0.07, 90),
  win: () => { [523, 659, 784, 1046].forEach((f, i) => setTimeout(() => beep(f, 0.16, 'triangle', 0.08), i * 110)); },
  serve: () => beep(440, 0.08, 'triangle', 0.05, 660),
};

// ---------------------------------------------------------------- levels
function ballSpeed() { return Math.min(500 + (state.level - 1) * 60, 780); }

function buildLevel(level) {
  const rng = mulberry32(20261201 + level * 7919);
  state.levelSeed = 20261201 + level * 7919;
  state.bricks = [];
  const cols = 10, rows = 3 + level; // 4..8 rows
  const bw = 104, bh = 30, gapX = 10, gapY = 10;
  const x0 = (W - (cols * bw + (cols - 1) * gapX)) / 2;
  const y0 = TOP + 26;
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const roll = rng();
      let kind = 'normal', hp = 1;
      if (level >= 2 && roll < 0.10) { kind = 'steel'; }
      else if (level >= 3 && roll < 0.10 + 0.12) { kind = 'normal'; hp = 2; }
      else if (roll > 0.94) { kind = 'gold'; }
      // Keep the first row free of steel so level 1's opening volley always lands.
      if (r === 0 && kind === 'steel') kind = 'normal';
      const color = kind === 'steel' ? '#9aa3b2' : kind === 'gold' ? '#ffd21a' : ROW_COLORS[r % ROW_COLORS.length];
      state.bricks.push({
        x: x0 + c * (bw + gapX), y: y0 + r * (bh + gapY), w: bw, h: bh,
        hp, maxHp: hp, kind, color,
        score: kind === 'gold' ? 50 : kind === 'steel' ? 0 : 10 + (rows - r) * 5,
      });
    }
  }
  state.bricksTotal = state.bricks.filter((b) => b.kind !== 'steel').length;
  state.bricksLeft = state.bricksTotal;
  state.powers = [];
  state.parts = [];
  state.balls = [newBall(true)];
  state.paddle.w = PADDLE_W;
  state.paddle.wideT = 0;
  state.paddle.x = (W - PADDLE_W) / 2;
  state.paddle.targetX = null;
}

function newBall(stuck) {
  return { x: state.paddle.x + state.paddle.w / 2, y: PADDLE_Y - BALL_R - 1, vx: 0, vy: 0, stuck: !!stuck };
}

function serveBall() {
  const speed = ballSpeed();
  const ang = -Math.PI / 2 + (Math.random() * 0.0 + -0.35); // fixed serve angle: up-left, deterministic
  for (const b of state.balls) {
    if (!b.stuck) continue;
    b.stuck = false;
    b.vx = Math.cos(ang) * speed;
    b.vy = Math.sin(ang) * speed;
  }
  sfx.serve();
}

function startGame() {
  state.score = 0; state.lives = START_LIVES; state.level = 1;
  state.combo = 0; state.comboBest = 0; state.time = 0;
  state.msg = ''; state.msgT = 0;
  buildLevel(1);
  state.phase = 'serving';
  showMsg('LEVEL 1 — SMASH THEM ALL!', 2.2);
}

function nextLevel() {
  state.levelBonus = 500 + 100 * state.lives;
  state.score += state.levelBonus;
  if (state.level >= LEVELS) {
    state.phase = 'victory';
    if (state.score > state.best) { state.best = state.score; saveBest(); }
    sfx.win();
    return;
  }
  state.level++;
  state.combo = 0;
  buildLevel(state.level);
  state.phase = 'serving';
  showMsg('LEVEL ' + state.level + ' — FASTER!', 2.2);
  sfx.win();
}

function loseLife() {
  state.lives--;
  state.combo = 0;
  sfx.lose();
  burst(state.paddle.x + state.paddle.w / 2, PADDLE_Y, '#ff2d78', 26);
  if (state.lives <= 0) {
    state.phase = 'over';
    if (state.score > state.best) { state.best = state.score; saveBest(); }
    return;
  }
  state.balls = [newBall(true)];
  state.powers = [];
  state.paddle.w = PADDLE_W;
  state.paddle.wideT = 0;
  state.phase = 'serving';
  showMsg('BALL LOST — ' + state.lives + (state.lives === 1 ? ' LIFE' : ' LIVES') + ' LEFT', 1.8);
}

function saveBest() {
  try { localStorage.setItem('neon-breaker-best', String(state.best)); } catch (e) { /* best score is optional */ }
}

function showMsg(text, dur) { state.msg = text; state.msgT = dur; }

function burst(x, y, color, n) {
  for (let i = 0; i < n; i++) {
    const a = Math.random() * Math.PI * 2, sp = 60 + Math.random() * 260;
    state.parts.push({ x, y, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp, life: 0.5 + Math.random() * 0.4, color, size: 2 + Math.random() * 4 });
  }
}

// ---------------------------------------------------------------- update
const keys = {};
let mouseX = null;

function clampPaddle() {
  const p = state.paddle;
  if (p.x < WALL) p.x = WALL;
  if (p.x + p.w > W - WALL) p.x = W - WALL - p.w;
}

function updatePaddle(dt) {
  const p = state.paddle;
  if (mouseX !== null) {
    const target = mouseX - p.w / 2;
    const dx = target - p.x;
    const step = 1400 * dt;
    p.x += Math.abs(dx) <= step ? dx : Math.sign(dx) * step;
  } else {
    if (keys.ArrowLeft || keys.KeyA) p.x -= p.speed * dt;
    if (keys.ArrowRight || keys.KeyD) p.x += p.speed * dt;
  }
  clampPaddle();
  if (p.wideT > 0) {
    p.wideT -= dt;
    if (p.wideT <= 0) { p.w = PADDLE_W; clampPaddle(); }
  }
  for (const b of state.balls) if (b.stuck) { b.x = p.x + p.w / 2; b.y = PADDLE_Y - BALL_R - 1; }
}

function dropPower(x, y) {
  const r = Math.random();
  if (r > 0.18) return; // 18% of bricks drop a power-up
  const kinds = ['W', 'M', 'M', 'M', 'S', 'L'];
  const kind = kinds[Math.floor(Math.random() * kinds.length)];
  state.powers.push({ x, y, vy: 150, kind });
}

function applyPower(kind) {
  const p = state.paddle;
  if (kind === 'W') {
    p.w = PADDLE_WIDE; p.wideT = 12; clampPaddle();
    showMsg('WIDE PADDLE!', 1.4);
  } else if (kind === 'M') {
    const speed = ballSpeed();
    const src = state.balls.find((b) => !b.stuck) || state.balls[0];
    if (src && state.balls.length < 5) {
      for (const da of [-0.5, 0.5]) {
        const a = Math.atan2(src.vy, src.vx) + da;
        state.balls.push({ x: src.x, y: src.y, vx: Math.cos(a) * speed, vy: Math.sin(a) * speed, stuck: false });
      }
    }
    showMsg('MULTI-BALL!', 1.4);
  } else if (kind === 'S') {
    for (const b of state.balls) {
      const sp = Math.hypot(b.vx, b.vy);
      if (sp > 300) { b.vx *= 0.7; b.vy *= 0.7; }
    }
    showMsg('SLOW BALL!', 1.4);
  } else if (kind === 'L') {
    state.lives++;
    showMsg('EXTRA LIFE!', 1.6);
  }
  sfx.power();
}

function hitBrick(b, ball) {
  if (b.kind === 'steel') {
    sfx.steel();
    burst(ball.x, ball.y, '#c8ccd6', 6);
    return;
  }
  b.hp--;
  burst(b.x + b.w / 2, b.y + b.h / 2, b.color, 14);
  state.shake = 5;
  if (b.hp > 0) { sfx.steel(); return; }
  state.combo++;
  if (state.combo > state.comboBest) state.comboBest = state.combo;
  const pts = b.score * (1 + Math.min(state.combo - 1, 8) * 0.1);
  state.score += Math.round(pts);
  state.bricksLeft--;
  sfx.brick();
  dropPower(b.x + b.w / 2, b.y + b.h / 2);
  if (state.bricksLeft <= 0) nextLevel();
}

function updateBall(b, dt) {
  if (b.stuck) return;
  const speed = ballSpeed();
  b.x += b.vx * dt;
  b.y += b.vy * dt;
  // Walls.
  if (b.x - BALL_R < WALL) { b.x = WALL + BALL_R; b.vx = Math.abs(b.vx); sfx.paddle(); }
  if (b.x + BALL_R > W - WALL) { b.x = W - WALL - BALL_R; b.vx = -Math.abs(b.vx); sfx.paddle(); }
  if (b.y - BALL_R < TOP) { b.y = TOP + BALL_R; b.vy = Math.abs(b.vy); sfx.paddle(); }
  // Paddle: only when falling and overlapping the paddle band.
  const p = state.paddle;
  if (b.vy > 0 && b.y + BALL_R >= PADDLE_Y && b.y - BALL_R <= PADDLE_Y + PADDLE_H &&
      b.x >= p.x - BALL_R && b.x <= p.x + p.w + BALL_R) {
    const rel = Math.max(-1, Math.min(1, ((b.x - p.x) / p.w) * 2 - 1));
    const ang = -Math.PI / 2 + rel * 1.05; // up to 60 deg off vertical
    const sp = Math.max(Math.hypot(b.vx, b.vy), speed);
    b.vx = Math.cos(ang) * sp;
    b.vy = Math.sin(ang) * sp;
    if (b.vy > -speed * 0.35) b.vy = -speed * 0.35; // never a near-horizontal serve back
    b.y = PADDLE_Y - BALL_R - 1;
    state.combo = 0;
    sfx.paddle();
  }
  // Bricks: test the ball's centre against each live brick, bounce on the
  // shallowest penetration axis.
  for (const br of state.bricks) {
    if (br.hp <= 0) continue;
    if (b.x + BALL_R < br.x || b.x - BALL_R > br.x + br.w ||
        b.y + BALL_R < br.y || b.y - BALL_R > br.y + br.h) continue;
    const overlapL = (b.x + BALL_R) - br.x;
    const overlapR = (br.x + br.w) - (b.x - BALL_R);
    const overlapT = (b.y + BALL_R) - br.y;
    const overlapB = (br.y + br.h) - (b.y - BALL_R);
    const minX = Math.min(overlapL, overlapR);
    const minY = Math.min(overlapT, overlapB);
    if (minX < minY) b.vx = overlapL < overlapR ? -Math.abs(b.vx) : Math.abs(b.vx);
    else b.vy = overlapT < overlapB ? -Math.abs(b.vy) : Math.abs(b.vy);
    // Never let a brick bounce leave the ball crawling sideways: keep a
    // healthy vertical component so the rally always comes back down.
    const sp = Math.hypot(b.vx, b.vy);
    if (Math.abs(b.vy) < sp * 0.35) {
      const vy = (b.vy >= 0 ? 1 : -1) * sp * 0.35;
      const vx = Math.sign(b.vx || 1) * Math.sqrt(Math.max(sp * sp - vy * vy, 1));
      b.vx = vx; b.vy = vy;
    }
    hitBrick(br, b);
    if (state.phase !== 'playing') return; // level cleared inside hitBrick
    break; // one brick per frame keeps the bounce honest
  }
}

function update(dt) {
  state.time += dt;
  if (state.msgT > 0) state.msgT -= dt;
  if (state.shake > 0) state.shake = Math.max(0, state.shake - dt * 30);
  if (state.flash > 0) state.flash = Math.max(0, state.flash - dt * 2);
  for (const s of state.stars) s.tw += dt * 2;

  if (state.phase === 'playing' || state.phase === 'serving') updatePaddle(dt);
  if (state.phase === 'serving') return;
  if (state.phase !== 'playing') return;

  for (const b of [...state.balls]) updateBall(b, dt);
  if (state.phase !== 'playing') return; // level may have cleared mid-ball
  // Balls that fell below the floor are lost.
  const alive = state.balls.filter((b) => b.y - BALL_R <= H + 40);
  if (alive.length < state.balls.length) {
    state.flash = 0.5;
    burst(state.paddle.x + state.paddle.w / 2, H - 30, '#ff2d78', 10);
  }
  state.balls = alive;
  if (state.balls.length === 0) { loseLife(); return; }

  // Power-ups fall and are caught by the paddle.
  for (const pw of [...state.powers]) {
    pw.y += pw.vy * dt;
    const p = state.paddle;
    if (pw.y >= PADDLE_Y - 6 && pw.y <= PADDLE_Y + PADDLE_H + 10 &&
        pw.x >= p.x - 8 && pw.x <= p.x + p.w + 8) {
      applyPower(pw.kind);
      state.powers.splice(state.powers.indexOf(pw), 1);
    } else if (pw.y > H + 20) {
      state.powers.splice(state.powers.indexOf(pw), 1);
    }
  }

  // Particles.
  for (const pt of [...state.parts]) {
    pt.x += pt.vx * dt; pt.y += pt.vy * dt; pt.vy += 300 * dt; pt.life -= dt;
    if (pt.life <= 0) state.parts.splice(state.parts.indexOf(pt), 1);
  }
}

// ---------------------------------------------------------------- draw
function roundRect(x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

function drawBackground() {
  const g = ctx.createLinearGradient(0, 0, 0, H);
  g.addColorStop(0, '#0a0a24');
  g.addColorStop(0.6, '#12082e');
  g.addColorStop(1, '#0a0a1e');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, W, H);
  for (const s of state.stars) {
    ctx.globalAlpha = 0.25 + 0.55 * Math.abs(Math.sin(s.tw));
    ctx.fillStyle = '#cdd6ff';
    ctx.fillRect(s.x, s.y, s.s, s.s);
  }
  ctx.globalAlpha = 1;
  // Neon grid floor.
  ctx.strokeStyle = 'rgba(80, 60, 255, 0.18)';
  ctx.lineWidth = 1;
  for (let x = WALL; x <= W - WALL; x += 64) {
    ctx.beginPath(); ctx.moveTo(x, TOP); ctx.lineTo(x, H); ctx.stroke();
  }
  for (let y = TOP; y <= H; y += 64) {
    ctx.beginPath(); ctx.moveTo(WALL, y); ctx.lineTo(W - WALL, y); ctx.stroke();
  }
  // Walls.
  ctx.fillStyle = '#1c1c44';
  ctx.fillRect(0, 0, WALL, H);
  ctx.fillRect(W - WALL, 0, WALL, H);
  ctx.fillRect(0, 0, W, TOP - 8);
  ctx.fillStyle = '#3a2d8f';
  ctx.fillRect(WALL - 4, TOP - 8, 4, H - TOP + 8);
  ctx.fillRect(W - WALL, TOP - 8, 4, H - TOP + 8);
  ctx.fillRect(0, TOP - 8, W, 4);
  // Glow strip under the top bar.
  ctx.fillStyle = 'rgba(255, 45, 120, 0.55)';
  ctx.fillRect(0, TOP - 4, W, 2);
}

function drawHUD() {
  ctx.textBaseline = 'middle';
  ctx.fillStyle = '#e8e8ff';
  ctx.font = 'bold 26px "Segoe UI", system-ui, sans-serif';
  ctx.textAlign = 'left';
  ctx.fillText('SCORE  ' + state.score.toLocaleString('en-US'), 36, 34);
  ctx.fillText('BEST  ' + state.best.toLocaleString('en-US'), 36, 64);
  ctx.textAlign = 'center';
  ctx.fillStyle = '#ffd21a';
  ctx.fillText('LEVEL ' + state.level + ' / ' + LEVELS, W / 2, 34);
  ctx.fillStyle = '#8ad8ff';
  ctx.font = '20px "Segoe UI", system-ui, sans-serif';
  ctx.fillText('BRICKS LEFT  ' + state.bricksLeft, W / 2, 64);
  ctx.textAlign = 'right';
  ctx.fillStyle = '#ff5d8f';
  ctx.font = 'bold 26px "Segoe UI", system-ui, sans-serif';
  let hearts = '';
  for (let i = 0; i < state.lives; i++) hearts += '♥ ';
  ctx.fillText(hearts.trim(), W - 36, 34);
  ctx.fillStyle = state.combo >= 5 ? '#ffd21a' : '#8a8ab0';
  ctx.font = '20px "Segoe UI", system-ui, sans-serif';
  ctx.fillText(state.combo >= 2 ? 'COMBO x' + state.combo : 'COMBO —', W - 36, 64);
  ctx.textAlign = 'left';
}

function drawBricks() {
  for (const b of state.bricks) {
    if (b.hp <= 0) continue;
    const dim = b.hp < b.maxHp ? 0.55 : 1;
    ctx.globalAlpha = dim;
    // Cheap neon glow: a translucent halo rect behind the brick, no shadowBlur
    // (shadowBlur is brutally slow in software rendering).
    ctx.fillStyle = b.color;
    ctx.globalAlpha = dim * 0.22;
    roundRect(b.x - 3, b.y - 3, b.w + 6, b.h + 6, 8);
    ctx.fill();
    ctx.globalAlpha = dim;
    roundRect(b.x, b.y, b.w, b.h, 6);
    ctx.fill();
    ctx.fillStyle = 'rgba(255,255,255,0.28)';
    roundRect(b.x + 4, b.y + 3, b.w - 8, 9, 4);
    ctx.fill();
    if (b.kind === 'steel') {
      ctx.fillStyle = 'rgba(10,10,30,0.65)';
      ctx.font = 'bold 15px "Segoe UI", system-ui, sans-serif';
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillText('STEEL', b.x + b.w / 2, b.y + b.h / 2 + 1);
    } else if (b.kind === 'gold') {
      ctx.fillStyle = 'rgba(60,30,0,0.8)';
      ctx.font = 'bold 15px "Segoe UI", system-ui, sans-serif';
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillText('★ 50', b.x + b.w / 2, b.y + b.h / 2 + 1);
    } else if (b.hp === 2) {
      ctx.strokeStyle = 'rgba(255,255,255,0.85)';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(b.x + 12, b.y + 6); ctx.lineTo(b.x + b.w / 2, b.y + b.h - 6); ctx.lineTo(b.x + b.w - 12, b.y + 6);
      ctx.stroke();
    }
    ctx.globalAlpha = 1;
  }
}

function drawPaddle() {
  const p = state.paddle;
  ctx.fillStyle = 'rgba(45,91,255,0.25)';
  roundRect(p.x - 5, PADDLE_Y - 4, p.w + 10, PADDLE_H + 8, 11);
  ctx.fill();
  ctx.fillStyle = '#2d5bff';
  roundRect(p.x, PADDLE_Y, p.w, PADDLE_H, 9);
  ctx.fill();
  ctx.fillStyle = '#9db8ff';
  roundRect(p.x + 6, PADDLE_Y + 3, p.w - 12, 5, 3);
  ctx.fill();
  ctx.fillStyle = '#ff2d78';
  ctx.fillRect(p.x, PADDLE_Y + PADDLE_H - 3, p.w, 3);
}

function drawBalls() {
  for (const b of state.balls) {
    ctx.fillStyle = 'rgba(125,249,255,0.25)';
    ctx.beginPath(); ctx.arc(b.x, b.y, BALL_R + 7, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = '#ffffff';
    ctx.beginPath(); ctx.arc(b.x, b.y, BALL_R, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = '#7df9ff';
    ctx.beginPath(); ctx.arc(b.x - 3, b.y - 3, 3.5, 0, Math.PI * 2); ctx.fill();
  }
}

function drawPowers() {
  const LABEL = { W: 'W', M: 'M', S: 'S', L: '♥' };
  const COLOR = { W: '#2dff7a', M: '#b44bff', S: '#1ac8ff', L: '#ff2d78' };
  for (const pw of state.powers) {
    ctx.fillStyle = COLOR[pw.kind];
    ctx.globalAlpha = 0.25;
    ctx.beginPath(); ctx.arc(pw.x, pw.y, 20, 0, Math.PI * 2); ctx.fill();
    ctx.globalAlpha = 1;
    ctx.beginPath(); ctx.arc(pw.x, pw.y, 14, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = '#0a0a1e';
    ctx.font = 'bold 16px "Segoe UI", system-ui, sans-serif';
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText(LABEL[pw.kind], pw.x, pw.y + 1);
  }
}

function drawParts() {
  for (const pt of state.parts) {
    ctx.globalAlpha = Math.max(0, pt.life * 1.6);
    ctx.fillStyle = pt.color;
    ctx.fillRect(pt.x - pt.size / 2, pt.y - pt.size / 2, pt.size, pt.size);
  }
  ctx.globalAlpha = 1;
}

function centerText(text, y, size, color, bold) {
  ctx.font = (bold ? 'bold ' : '') + size + 'px "Segoe UI", system-ui, sans-serif';
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  ctx.fillStyle = color;
  ctx.fillText(text, W / 2, y);
}

function drawTitle() {
  ctx.fillStyle = 'rgba(5,5,16,0.72)';
  ctx.fillRect(0, 0, W, H);
  // Layered text for a neon glow without shadowBlur (slow in software rendering).
  ctx.globalAlpha = 0.35;
  centerText('NEON BREAKER', 254, 96, '#ff2d78', true);
  ctx.globalAlpha = 1;
  centerText('NEON BREAKER', 250, 96, '#ff2d78', true);
  centerText('ARCADE BRICK SMASH', 330, 40, '#7df9ff', true);
  centerText('Smash every brick across 5 neon levels. Catch power-ups,', 430, 26, '#e8e8ff', false);
  centerText('dodge the unbreakable steel — three lives, one paddle.', 466, 26, '#e8e8ff', false);
  centerText('◀ ▶ / A D  move      MOUSE  steer      SPACE  serve', 540, 24, '#ffd21a', true);
  centerText('W wide paddle   •   M multi-ball   •   S slow ball   •   ♥ extra life', 578, 22, '#8ad8ff', false);
  centerText('P pause      R restart', 616, 22, '#8a8ab0', false);
  const pulse = 0.6 + 0.4 * Math.sin(state.time * 4);
  ctx.globalAlpha = pulse;
  centerText('PRESS ENTER OR CLICK TO PLAY', 690, 30, '#ffffff', true);
  ctx.globalAlpha = 1;
  if (state.best > 0) centerText('BEST SCORE  ' + state.best.toLocaleString('en-US'), 736, 22, '#ffd21a', true);
}

function drawPaused() {
  ctx.fillStyle = 'rgba(5,5,16,0.6)';
  ctx.fillRect(0, 0, W, H);
  centerText('PAUSED', H / 2 - 20, 64, '#ffffff', true);
  centerText('Press P to resume — R to restart', H / 2 + 50, 24, '#8a8ab0', false);
}

function drawOver() {
  ctx.fillStyle = 'rgba(20,2,10,0.78)';
  ctx.fillRect(0, 0, W, H);
  centerText('GAME OVER', 300, 84, '#ff2d78', true);
  centerText('The grid goes dark…', 380, 28, '#e8e8ff', false);
  centerText('SCORE  ' + state.score.toLocaleString('en-US'), 460, 34, '#ffd21a', true);
  centerText('LEVEL REACHED  ' + state.level + '  •  BEST COMBO  x' + state.comboBest, 510, 24, '#8ad8ff', false);
  centerText('BEST  ' + state.best.toLocaleString('en-US'), 550, 24, '#8a8ab0', false);
  centerText('PRESS R OR ENTER TO PLAY AGAIN', 640, 28, '#ffffff', true);
}

function drawVictory() {
  ctx.fillStyle = 'rgba(4,16,8,0.78)';
  ctx.fillRect(0, 0, W, H);
  ctx.globalAlpha = 0.35;
  centerText('★ YOU WIN! ★', 284, 84, '#ffd21a', true);
  ctx.globalAlpha = 1;
  centerText('★ YOU WIN! ★', 280, 84, '#ffd21a', true);
  centerText('All 5 levels smashed. The Neon Grid is yours!', 370, 28, '#e8e8ff', false);
  centerText('FINAL SCORE  ' + state.score.toLocaleString('en-US'), 450, 38, '#ffffff', true);
  centerText('LEVEL BONUS  +' + state.levelBonus.toLocaleString('en-US') + '   •   BEST COMBO  x' + state.comboBest, 505, 24, '#8ad8ff', false);
  centerText('BEST  ' + state.best.toLocaleString('en-US'), 545, 24, '#8a8ab0', false);
  centerText('PRESS R OR ENTER TO PLAY AGAIN', 630, 28, '#ffffff', true);
}

function draw() {
  ctx.save();
  if (state.shake > 0) ctx.translate((Math.random() - 0.5) * state.shake, (Math.random() - 0.5) * state.shake);
  drawBackground();
  if (state.phase !== 'title') {
    drawHUD();
    drawBricks();
    drawPowers();
    drawPaddle();
    drawBalls();
    drawParts();
  }
  if (state.msgT > 0 && (state.phase === 'playing' || state.phase === 'serving')) {
    ctx.globalAlpha = Math.min(1, state.msgT);
    centerText(state.msg, 400, 34, '#ffffff', true);
    ctx.globalAlpha = 1;
  }
  if (state.phase === 'title') drawTitle();
  if (state.phase === 'paused') drawPaused();
  if (state.phase === 'over') drawOver();
  if (state.phase === 'victory') drawVictory();
  if (state.flash > 0) {
    ctx.fillStyle = 'rgba(255,45,120,' + (state.flash * 0.25) + ')';
    ctx.fillRect(0, 0, W, H);
  }
  ctx.restore();
}

// ---------------------------------------------------------------- input
function startFromScreen() {
  if (state.phase === 'title' || state.phase === 'over' || state.phase === 'victory') startGame();
}

function togglePause() {
  if (state.phase === 'playing' || state.phase === 'serving') {
    state.phase = 'paused';
  } else if (state.phase === 'paused') {
    state.phase = state.balls.some((b) => b.stuck) ? 'serving' : 'playing';
  }
}

window.addEventListener('keydown', (e) => {
  if (['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Space'].includes(e.code)) e.preventDefault();
  if (e.repeat) return;
  keys[e.code] = true;
  if (e.code === 'Enter') {
    if (state.phase === 'title' || state.phase === 'over' || state.phase === 'victory') startFromScreen();
    else if (state.phase === 'serving') { serveBall(); state.phase = 'playing'; }
  }
  if (e.code === 'Space') {
    if (state.phase === 'title' || state.phase === 'over' || state.phase === 'victory') startFromScreen();
    else if (state.phase === 'serving') { serveBall(); state.phase = 'playing'; }
  }
  if (e.code === 'KeyP') togglePause();
  if (e.code === 'KeyR') {
    if (state.phase !== 'title') startGame();
  }
});
window.addEventListener('keyup', (e) => { keys[e.code] = false; });

cv.addEventListener('mousemove', (e) => {
  const r = cv.getBoundingClientRect();
  mouseX = ((e.clientX - r.left) / r.width) * W;
});
cv.addEventListener('mousedown', (e) => {
  const r = cv.getBoundingClientRect();
  mouseX = ((e.clientX - r.left) / r.width) * W;
  if (state.phase === 'title' || state.phase === 'over' || state.phase === 'victory') startFromScreen();
  else if (state.phase === 'serving') { serveBall(); state.phase = 'playing'; }
});

// ---------------------------------------------------------------- loop
let last = performance.now();
function frame(now) {
  const dt = Math.min((now - last) / 1000, 0.033);
  last = now;
  update(dt);
  draw();
  requestAnimationFrame(frame);
}
buildLevel(1);
state.phase = 'title';
requestAnimationFrame(frame);

// Test handle for automated play-testing (not part of the game itself).
window.__neon = {
  state,
  start: startGame,
  reset: () => { buildLevel(1); state.phase = 'title'; },
  serve: () => { if (state.phase === 'serving') { serveBall(); state.phase = 'playing'; } },
  setMouse: (x) => { mouseX = x; },
  clearMouse: () => { mouseX = null; },
};
