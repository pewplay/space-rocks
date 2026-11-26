// ================================================================
//  SPACE ROCKS — PewPlay
//  @bg #05060f
//  @accent #57e0ff
//  Navicella con inerzia, asteroidi che si spezzano, UFO, ondate.
//  Su touch: joystick a sinistra, fuoco a destra.
// ================================================================
(function () {
  'use strict';
  const { clamp, rand, sfx, store } = PP;

  const GAME_ID = 'space-rocks';
  let s = 1;                       // scala: unità logiche → pixel
  let ship, bullets, rocks, ufos, ufoBullets, stars;
  let score = 0, lives = 3, wave = 0, waveT = 0, respawnT = 0, invuln = 0, fireCd = 0, ufoT = 12, nextLife = 10000;
  let touchMode = false, stick = null, fireTouch = null, aimMouse = null, mouseFire = false;

  const best = () => store.get('best', 0);
  const WW = () => PP.W / s, WH = () => PP.H / s;

  function layout() { s = Math.min(PP.W, PP.H) / 640; }

  function makeRock(x, y, size, speedMul = 1) {
    const r = [0, 16, 30, 52][size];
    const a = rand(0, Math.PI * 2), v = rand(40, 90) * (4 - size) * 0.55 * speedMul;
    const n = 11;
    const shape = Array.from({ length: n }, () => rand(0.72, 1.08));
    return { x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v, r, size, rot: rand(0, 6), vr: rand(-1, 1), shape, hue: rand(20, 45) };
  }

  function spawnWave() {
    wave++;
    const n = Math.min(3 + wave, 11);
    for (let i = 0; i < n; i++) {
      let x, y;
      do { x = rand(0, WW()); y = rand(0, WH()); } while (Math.hypot(x - ship.x, y - ship.y) < 200);
      rocks.push(makeRock(x, y, 3, 1 + wave * 0.06));
    }
    waveT = 2;
  }

  function resetShip() { ship = { x: WW() / 2, y: WH() / 2, vx: 0, vy: 0, a: -Math.PI / 2, thrust: false, alive: true }; invuln = 2.5; }

  function init() {
    stars = Array.from({ length: 140 }, () => ({ x: Math.random(), y: Math.random(), z: rand(0.3, 1) }));
  }

  function start() {
    layout();
    bullets = []; rocks = []; ufos = []; ufoBullets = [];
    score = 0; lives = 3; wave = 0; respawnT = 0; ufoT = 14; nextLife = 10000;
    resetShip();
    spawnWave();
  }

  const wrap = o => { const w = WW(), h = WH(); if (o.x < -40) o.x += w + 80; if (o.x > w + 40) o.x -= w + 80; if (o.y < -40) o.y += h + 80; if (o.y > h + 40) o.y -= h + 80; };

  function fire() {
    if (!ship.alive || fireCd > 0) return;
    fireCd = 0.17;
    bullets.push({ x: ship.x + Math.cos(ship.a) * 24, y: ship.y + Math.sin(ship.a) * 24, vx: Math.cos(ship.a) * 620 + ship.vx, vy: Math.sin(ship.a) * 620 + ship.vy, life: 0.95 });
    sfx.tone(980, 0.06, 'square', 0.06, 420);
  }

  function breakRock(i, byPlayer = true) {
    const r = rocks[i];
    rocks.splice(i, 1);
    if (byPlayer) {
      const pts = [0, 100, 50, 20][r.size];
      addScore(pts);
    }
    PP.burst(r.x * s, r.y * s, [`hsl(${r.hue},40%,70%)`, '#fff', '#ffcf8a'], 8 + r.size * 6, 160 * s, 3 * s, 0.7, 0);
    sfx.noise(0.12 + r.size * 0.08, 0.22, 400 + r.size * 300);
    PP.shake = Math.max(PP.shake, r.size * 2);
    if (r.size > 1) for (let k = 0; k < 2; k++) rocks.push(makeRock(r.x, r.y, r.size - 1, 1 + wave * 0.06));
  }

  function addScore(p) {
    score += p;
    if (score >= nextLife) { nextLife += 10000; lives = Math.min(lives + 1, 6); PP.floatText('EXTRA SHIP', PP.W / 2, PP.H * 0.3, '#57e0ff', 24); sfx.win(); }
  }

  function killShip() {
    if (!ship.alive || invuln > 0) return;
    ship.alive = false;
    PP.burst(ship.x * s, ship.y * s, ['#57e0ff', '#fff', '#ff7a7a'], 40, 260 * s, 4 * s, 1.1, 0);
    PP.shake = 14;
    sfx.noise(0.6, 0.35, 900); sfx.tone(220, 0.6, 'sawtooth', 0.12, 50);
    lives--;
    if (lives <= 0) {
      const b = best(), rec = score > b;
      if (rec) store.set('best', score);
      PP.over(rec && score > 0 ? 'New record!' : 'Game over', `Score: ${score} · Wave ${wave}\nBest: ${Math.max(b, score)}`);
    } else respawnT = 1.6;
  }

  function update(dt) {
    layout();
    fireCd -= dt; invuln = Math.max(0, invuln - dt); waveT = Math.max(0, waveT - dt);
    if (ship.alive) {
      // comandi
      let rot = (PP.keys.ArrowRight || PP.keys.KeyD ? 1 : 0) - (PP.keys.ArrowLeft || PP.keys.KeyA ? 1 : 0);
      let thrust = !!(PP.keys.ArrowUp || PP.keys.KeyW);
      if (rot) ship.a += rot * 4.2 * dt;
      if (stick && stick.mag > 0.25) {
        const target = stick.ang;
        let d = ((target - ship.a + Math.PI * 3) % (Math.PI * 2)) - Math.PI;
        ship.a += clamp(d, -7 * dt, 7 * dt);
        thrust = stick.mag > 0.55;
      } else if (aimMouse && !rot) {
        const target = Math.atan2(aimMouse.y / s - ship.y, aimMouse.x / s - ship.x);
        let d = ((target - ship.a + Math.PI * 3) % (Math.PI * 2)) - Math.PI;
        ship.a += clamp(d, -6 * dt, 6 * dt);
      }
      ship.thrust = thrust;
      if (thrust) {
        ship.vx += Math.cos(ship.a) * 340 * dt; ship.vy += Math.sin(ship.a) * 340 * dt;
        if (Math.random() < 0.6) PP.burst((ship.x - Math.cos(ship.a) * 14) * s, (ship.y - Math.sin(ship.a) * 14) * s, ['#ffb35a', '#ff6a3a'], 1, 60 * s, 2.5 * s, 0.3, 0);
      }
      const sp = Math.hypot(ship.vx, ship.vy);
      if (sp > 420) { ship.vx *= 420 / sp; ship.vy *= 420 / sp; }
      ship.vx *= 1 - 0.45 * dt; ship.vy *= 1 - 0.45 * dt;
      ship.x += ship.vx * dt; ship.y += ship.vy * dt; wrap(ship);
      if (PP.keys.Space || fireTouch || mouseFire) fire();
    } else if (lives > 0) {
      respawnT -= dt;
      if (respawnT <= 0) resetShip();
    }

    for (let i = bullets.length - 1; i >= 0; i--) {
      const b = bullets[i]; b.x += b.vx * dt; b.y += b.vy * dt; b.life -= dt; wrap(b);
      if (b.life <= 0) { bullets.splice(i, 1); continue; }
      for (let j = rocks.length - 1; j >= 0; j--) {
        const r = rocks[j];
        if (Math.hypot(b.x - r.x, b.y - r.y) < r.r) { bullets.splice(i, 1); breakRock(j); break; }
      }
      for (let j = ufos.length - 1; j >= 0 && bullets[i] === b; j--) {
        const u = ufos[j];
        if (Math.hypot(b.x - u.x, b.y - u.y) < 20) {
          bullets.splice(i, 1); ufos.splice(j, 1); addScore(500);
          PP.floatText('+500', u.x * s, u.y * s, '#b6ff6b', 22);
          PP.burst(u.x * s, u.y * s, ['#b6ff6b', '#fff'], 30, 220 * s, 3 * s, 0.9, 0);
          sfx.chord([523, 784, 1046], 0.2, 'square', 0.1, 0.05);
        }
      }
    }
    for (const r of rocks) {
      r.x += r.vx * dt; r.y += r.vy * dt; r.rot += r.vr * dt; wrap(r);
      if (ship.alive && invuln <= 0 && Math.hypot(ship.x - r.x, ship.y - r.y) < r.r * 0.85 + 14) killShip();
    }
    // UFO
    ufoT -= dt;
    if (ufoT <= 0 && wave >= 2) {
      ufoT = rand(16, 26);
      const fromLeft = Math.random() < 0.5;
      ufos.push({ x: fromLeft ? -30 : WW() + 30, y: rand(60, WH() - 60), vx: (fromLeft ? 1 : -1) * 110, t: 0, shot: 1.2 });
      sfx.tone(300, 0.5, 'sine', 0.1, 500);
    }
    for (let i = ufos.length - 1; i >= 0; i--) {
      const u = ufos[i]; u.t += dt; u.x += u.vx * dt; u.y += Math.sin(u.t * 2) * 60 * dt; u.shot -= dt;
      if (u.shot <= 0 && ship.alive) {
        u.shot = 1.4;
        const a = Math.atan2(ship.y - u.y, ship.x - u.x) + rand(-0.25, 0.25);
        ufoBullets.push({ x: u.x, y: u.y, vx: Math.cos(a) * 300, vy: Math.sin(a) * 300, life: 2 });
        sfx.tone(600, 0.08, 'sawtooth', 0.05, 300);
      }
      if (ship.alive && invuln <= 0 && Math.hypot(ship.x - u.x, ship.y - u.y) < 26) killShip();
      if (u.x < -60 || u.x > WW() + 60) ufos.splice(i, 1);
    }
    for (let i = ufoBullets.length - 1; i >= 0; i--) {
      const b = ufoBullets[i]; b.x += b.vx * dt; b.y += b.vy * dt; b.life -= dt;
      if (b.life <= 0) { ufoBullets.splice(i, 1); continue; }
      if (ship.alive && invuln <= 0 && Math.hypot(ship.x - b.x, ship.y - b.y) < 12) { ufoBullets.splice(i, 1); killShip(); }
    }
    if (!rocks.length && PP.state === 'playing') spawnWave();
  }

  // ── DISEGNO ──────────────────────────────────────
  function drawShip(ctx, x, y, a, thrust, alpha = 1) {
    ctx.save(); ctx.translate(x, y); ctx.rotate(a); ctx.scale(s * 1.3, s * 1.3); ctx.globalAlpha = alpha;
    if (thrust) {
      ctx.fillStyle = '#ff8a3a';
      ctx.beginPath(); ctx.moveTo(-10, -5); ctx.lineTo(-20 - Math.random() * 10, 0); ctx.lineTo(-10, 5); ctx.fill();
    }
    ctx.shadowColor = '#57e0ff'; ctx.shadowBlur = 14;
    ctx.strokeStyle = '#57e0ff'; ctx.lineWidth = 2.4; ctx.lineJoin = 'round';
    ctx.fillStyle = 'rgba(87,224,255,.15)';
    ctx.beginPath(); ctx.moveTo(18, 0); ctx.lineTo(-12, -11); ctx.lineTo(-7, 0); ctx.lineTo(-12, 11); ctx.closePath(); ctx.fill(); ctx.stroke();
    ctx.restore();
  }

  function drawRock(ctx, r) {
    ctx.save(); ctx.translate(r.x * s, r.y * s); ctx.rotate(r.rot); ctx.scale(s, s);
    const n = r.shape.length;
    ctx.beginPath();
    for (let i = 0; i < n; i++) { const a = i / n * Math.PI * 2, rr = r.r * r.shape[i]; i ? ctx.lineTo(Math.cos(a) * rr, Math.sin(a) * rr) : ctx.moveTo(Math.cos(a) * rr, Math.sin(a) * rr); }
    ctx.closePath();
    const g = ctx.createRadialGradient(-r.r * 0.3, -r.r * 0.3, 2, 0, 0, r.r);
    g.addColorStop(0, `hsl(${r.hue},22%,46%)`); g.addColorStop(1, `hsl(${r.hue},20%,22%)`);
    ctx.fillStyle = g; ctx.fill();
    ctx.strokeStyle = `hsl(${r.hue},45%,72%)`; ctx.lineWidth = 2; ctx.stroke();
    ctx.fillStyle = 'rgba(0,0,0,.25)';
    for (let k = 0; k < r.size; k++) { ctx.beginPath(); ctx.arc(Math.cos(k * 2.1) * r.r * 0.4, Math.sin(k * 2.1) * r.r * 0.4, r.r * 0.16, 0, 7); ctx.fill(); }
    ctx.restore();
  }

  function drawUfo(ctx, u) {
    ctx.save(); ctx.translate(u.x * s, u.y * s); ctx.scale(s, s);
    ctx.shadowColor = '#b6ff6b'; ctx.shadowBlur = 16;
    ctx.fillStyle = '#2a3a1a'; ctx.strokeStyle = '#b6ff6b'; ctx.lineWidth = 2;
    ctx.beginPath(); ctx.ellipse(0, 0, 22, 8, 0, 0, 7); ctx.fill(); ctx.stroke();
    ctx.beginPath(); ctx.ellipse(0, -6, 10, 8, 0, Math.PI, 0); ctx.fill(); ctx.stroke();
    for (let i = -1; i <= 1; i++) PP.circle(i * 11, 1, 2, Math.sin(PP.time * 10 + i) > 0 ? '#b6ff6b' : '#3a5a2a');
    ctx.restore();
  }

  function draw(ctx, W, H) {
    layout();
    ctx.fillStyle = '#05060f'; ctx.fillRect(0, 0, W, H);
    const g = ctx.createRadialGradient(W * 0.3, H * 0.3, 10, W * 0.3, H * 0.3, Math.max(W, H));
    g.addColorStop(0, 'rgba(60,40,140,.25)'); g.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
    for (const st of stars) {
      const x = (st.x * W - (ship ? ship.x * s * 0.03 * st.z : 0) + W) % W, y = (st.y * H - (ship ? ship.y * s * 0.03 * st.z : 0) + H) % H;
      ctx.fillStyle = `rgba(255,255,255,${st.z * 0.7})`; ctx.fillRect(x, y, st.z * 2, st.z * 2);
    }
    if (PP.state === 'menu') {
      if (!rocks || !rocks.length) { layout(); rocks = Array.from({ length: 7 }, () => makeRock(rand(0, WW()), rand(0, WH()), PP.randInt(1, 3))); }
      for (const r of rocks) { r.x += r.vx * 0.016; r.y += r.vy * 0.016; r.rot += r.vr * 0.016; wrap(r); drawRock(ctx, r); }
      return;
    }
    for (const r of rocks) drawRock(ctx, r);
    for (const u of ufos) drawUfo(ctx, u);
    ctx.fillStyle = '#fff';
    for (const b of bullets) { ctx.save(); ctx.shadowColor = '#57e0ff'; ctx.shadowBlur = 10; PP.circle(b.x * s, b.y * s, 2.6 * s, '#dffaff'); ctx.restore(); }
    for (const b of ufoBullets) PP.circle(b.x * s, b.y * s, 3 * s, '#b6ff6b');
    if (ship.alive) drawShip(ctx, ship.x * s, ship.y * s, ship.a, ship.thrust, invuln > 0 && Math.sin(PP.time * 25) > 0 ? 0.3 : 1);
    PP.drawFx();

    // HUD
    PP.text(`${score}`, 18, 30, 24, '#fff', 'left', 800);
    for (let i = 0; i < lives; i++) { drawMini(ctx, 26 + i * 22, 60); }
    if (waveT > 0) { ctx.globalAlpha = Math.min(1, waveT); PP.text(`WAVE ${wave}`, W / 2, H * 0.3, 34, '#57e0ff', 'center', 900); ctx.globalAlpha = 1; }

    // comandi touch
    if (touchMode) {
      const R = Math.min(70, Math.min(W, H) * 0.14);
      const bx = 26 + R, by = H - 26 - R;
      ctx.globalAlpha = 0.5;
      PP.circle(bx, by, R, 'rgba(255,255,255,.08)');
      ctx.strokeStyle = 'rgba(255,255,255,.3)'; ctx.lineWidth = 2; ctx.beginPath(); ctx.arc(bx, by, R, 0, 7); ctx.stroke();
      const kx = stick ? stick.cx + Math.cos(stick.ang) * stick.mag * R - stick.cx + bx : bx;
      const ky = stick ? Math.sin(stick.ang) * stick.mag * R + by : by;
      PP.circle(stick ? kx : bx, stick ? ky : by, R * 0.42, 'rgba(255,255,255,.35)');
      const fx = W - 26 - R, fy = H - 26 - R;
      PP.circle(fx, fy, R * 0.85, fireTouch ? 'rgba(87,224,255,.55)' : 'rgba(87,224,255,.25)');
      ctx.globalAlpha = 1;
      PP.text('FIRE', fx, fy + 1, 15, '#fff', 'center', 800);
    }
  }

  function drawMini(ctx, x, y) {
    ctx.save(); ctx.translate(x, y); ctx.rotate(-Math.PI / 2);
    ctx.strokeStyle = '#57e0ff'; ctx.lineWidth = 2;
    ctx.beginPath(); ctx.moveTo(9, 0); ctx.lineTo(-6, -6); ctx.lineTo(-3, 0); ctx.lineTo(-6, 6); ctx.closePath(); ctx.stroke();
    ctx.restore();
  }

  // ── INPUT ────────────────────────────────────────
  function pointerDown(p) {
    if (p.type === 'touch' || p.type === 'pen') {
      touchMode = true;
      if (p.x < PP.W / 2) stick = { id: p.id, cx: p.x, cy: p.y, ang: ship.a, mag: 0 };
      else fireTouch = { id: p.id };
    } else {
      touchMode = false; aimMouse = p; mouseFire = true;
    }
  }
  function pointerMove(p) {
    if (stick && p.id === stick.id) {
      const R = Math.min(70, Math.min(PP.W, PP.H) * 0.14);
      const dx = p.x - stick.cx, dy = p.y - stick.cy;
      stick.ang = Math.atan2(dy, dx); stick.mag = Math.min(1, Math.hypot(dx, dy) / R);
    } else if (p.type === 'mouse') aimMouse = p;
  }
  function pointerUp(p) {
    if (stick && p.id === stick.id) stick = null;
    if (fireTouch && p.id === fireTouch.id) fireTouch = null;
    if (p.type === 'mouse') mouseFire = false;
  }
  function keyDown(code) { if (code.startsWith('Arrow') || code === 'KeyW' || code === 'KeyA' || code === 'KeyD') aimMouse = null; }

  function demo(n) {
    layout();
    rocks = []; bullets = []; ufos = [];
    const w = WW(), h = WH();
    const sets = {
      1: [[0.2, 0.3, 3], [0.75, 0.25, 3], [0.65, 0.7, 2], [0.3, 0.75, 2], [0.85, 0.55, 1], [0.15, 0.55, 1]],
      2: [[0.25, 0.25, 2], [0.7, 0.3, 1], [0.8, 0.7, 3], [0.2, 0.7, 1], [0.55, 0.2, 1], [0.4, 0.8, 2], [0.9, 0.2, 1]],
      3: [[0.15, 0.2, 3], [0.8, 0.3, 3], [0.6, 0.75, 3], [0.3, 0.7, 2]],
    }[n];
    for (const [x, y, sz] of sets) { const r = makeRock(x * w, y * h, sz); r.vx = r.vy = r.vr = 0; rocks.push(r); }
    ship.x = w * 0.48; ship.y = h * 0.52; ship.a = [0, -0.6, 0.4, -2.2][n]; ship.thrust = n !== 3; ship.vx = ship.vy = 0; invuln = 0;
    for (let k = 1; k <= 3; k++) bullets.push({ x: ship.x + Math.cos(ship.a) * (30 + k * 38), y: ship.y + Math.sin(ship.a) * (30 + k * 38), vx: 0, vy: 0, life: 99 });
    if (n === 2) { ufos.push({ x: w * 0.78, y: h * 0.48, vx: 0, t: 0, shot: 99 }); PP.burst(w * 0.25 * s, h * 0.25 * s, ['#ffcf8a', '#fff'], 20, 120 * s, 3 * s, 2, 0); }
    score = [0, 1450, 6820, 380][n]; wave = [1, 3, 6, 1][n]; waveT = n === 3 ? 1.5 : 0;
    PP.game.update = () => { fireCd = 1; };
  }

  function icon(c, S) {
    c.fillStyle = '#070816'; c.fillRect(0, 0, S, S);
    const g = c.createRadialGradient(S * 0.35, S * 0.35, 10, S * 0.5, S * 0.5, S * 0.7);
    g.addColorStop(0, 'rgba(90,60,200,.45)'); g.addColorStop(1, 'rgba(0,0,0,0)');
    c.fillStyle = g; c.fillRect(0, 0, S, S);
    for (let i = 0; i < 40; i++) { c.fillStyle = 'rgba(255,255,255,.6)'; c.fillRect((i * 97) % S, (i * 61) % S, 2, 2); }
    const keepS = s, keepCtx = PP.ctx;
    s = S / 300;
    const r = makeRock(S / s * 0.64, S / s * 0.38, 3); r.rot = 0.3;
    drawRock(c, r);
    c.save(); c.shadowColor = '#fff'; c.shadowBlur = 12;
    for (let k = 0; k < 3; k++) { c.fillStyle = '#dffaff'; c.beginPath(); c.arc(S * (0.38 + k * 0.06), S * (0.56 - k * 0.04), S * 0.014, 0, 7); c.fill(); }
    c.restore();
    drawShip(c, S * 0.32, S * 0.64, -0.6, true);
    s = keepS;
    void keepCtx;
  }

  const realUpdate = update;
  PP.run({
    id: GAME_ID,
    title: 'Space Rocks',
    intro: 'Blast the asteroids before they smash your ship.\nKeyboard: arrows + Space. Mouse: aim and hold to fire.\nTouch: joystick on the left, fire on the right.',
    bestText: () => `Best: ${best()}`,
    pauseText: () => `Score: ${score} · Wave ${wave}`,
    init,
    start() { PP.game.update = realUpdate; start(); },
    update, draw, pointerDown, pointerMove, pointerUp, keyDown, demo, icon,
    resize: layout,
  });
})();
