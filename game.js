// ================================================================
//  SPACE ROCKS — PewPlay original, deep remake: vintage sci-fi
//  poster (cream/indigo/amber), zero-bar HUD, floating joystick
//  + ghost FIRE/BRAKE on touch, red fullscreen in game and menu.
//  A drifting ship in an asteroid field: thrust, turn, brake and
//  fire; big rocks split into medium, then small; from wave 2 a
//  saucer crosses and shoots back. Edges wrap.
//  Classic keeps the original numbers (rock radii 52/30/16 worth
//  20/50/100, wave of min(3+wave,11) big rocks at 1+wave*0.06
//  speed, thrust 340, turn 4.2, top speed 420, bullet 620 for
//  0.95s every 0.17s, saucer 500, extra ship every 10,000 up to
//  six in reserve, three ships). Gentle gives five ships and
//  slower rocks, Turbo scores x1.5 with faster rocks.
//  All graphics and sounds are generated in code. No network.
// ================================================================
(function () {
  'use strict';

  var STEP = 1 / 120;           // fixed simulation step
  var MODES = [
    { name: 'Gentle',  lives: 5, rockSpeed: 0.75, ufoWave: 3, ufoSpread: 0.42, ufoShot: 1.7, mult: 1,   bestKey: 'best-gentle' },
    { name: 'Classic', lives: 3, rockSpeed: 1,    ufoWave: 2, ufoSpread: 0.25, ufoShot: 1.4, mult: 1,   bestKey: 'best' },
    { name: 'Turbo',   lives: 3, rockSpeed: 1.3,  ufoWave: 2, ufoSpread: 0.18, ufoShot: 1.1, mult: 1.5, bestKey: 'best-turbo' }
  ];
  var ROCK_R = [0, 16, 30, 52];
  var ROCK_PTS = [0, 100, 50, 20];

  // ── storage: old keys keep their names and JSON formats ──────
  function storeGet(key, fallback) {
    try {
      var v = localStorage.getItem('space-rocks:' + key);
      return v === null ? fallback : JSON.parse(v);
    } catch (e) { return fallback; }
  }
  function storeSet(key, value) {
    try { localStorage.setItem('space-rocks:' + key, JSON.stringify(value)); } catch (e) { /* full/blocked */ }
  }
  function storeDel(key) {
    try { localStorage.removeItem('space-rocks:' + key); } catch (e) { /* ignore */ }
  }

  // ── seeded RNG so a flight can be saved and resumed exactly ──
  var rngState = 1;
  function rng() {
    rngState |= 0; rngState = (rngState + 0x6D2B79F5) | 0;
    var t = Math.imul(rngState ^ (rngState >>> 15), 1 | rngState);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }
  function rand(a, b) { return a + rng() * (b - a); }
  function clamp(v, a, b) { return v < a ? a : (v > b ? b : v); }

  // ── sound: tiny WebAudio synth, generated in code ────────────
  var ac = null, master = null;
  var muted = !!storeGet('muted', false);
  function audio() {
    if (ac) { if (ac.state === 'suspended') ac.resume(); return ac; }
    try {
      ac = new (window.AudioContext || window.webkitAudioContext)();
      master = ac.createGain(); master.gain.value = muted ? 0 : 0.5;
      master.connect(ac.destination);
    } catch (e) { ac = null; }
    return ac;
  }
  function tone(freq, dur, type, vol, slideTo) {
    if (!audio() || muted) return;
    var t = ac.currentTime, o = ac.createOscillator(), g = ac.createGain();
    o.type = type || 'sine'; o.frequency.setValueAtTime(freq, t);
    if (slideTo) o.frequency.exponentialRampToValueAtTime(Math.max(30, slideTo), t + dur);
    g.gain.setValueAtTime(vol || 0.07, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g); g.connect(master); o.start(t); o.stop(t + dur + 0.02);
  }
  function noise(dur, vol, freq) {
    if (!audio() || muted) return;
    var t = ac.currentTime, n = Math.floor(ac.sampleRate * dur);
    var buf = ac.createBuffer(1, n, ac.sampleRate), d = buf.getChannelData(0);
    for (var i = 0; i < n; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / n);
    var src = ac.createBufferSource(); src.buffer = buf;
    var f = ac.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = freq || 1500;
    var g = ac.createGain(); g.gain.value = vol || 0.08;
    src.connect(f); f.connect(g); g.connect(master); src.start(t);
  }
  var sfx = {
    fire: function () { tone(980, 0.06, 'square', 0.05, 420); },
    boom: function (size) { noise(0.12 + size * 0.08, 0.2, 400 + size * 300); },
    shipBoom: function () { noise(0.6, 0.32, 900); tone(220, 0.6, 'sawtooth', 0.1, 50); },
    ufo: function () { tone(300, 0.5, 'sine', 0.09, 500); },
    ufoShot: function () { tone(600, 0.08, 'sawtooth', 0.04, 300); },
    saucerDown: function () { [523, 784, 1046].forEach(function (f, i) { setTimeout(function () { tone(f, 0.2, 'square', 0.08); }, i * 50); }); },
    extra: function () { [660, 880, 1320].forEach(function (f, i) { setTimeout(function () { tone(f, 0.14, 'triangle', 0.08); }, i * 90); }); },
    wave: function () { tone(440, 0.12, 'triangle', 0.07); setTimeout(function () { tone(660, 0.14, 'triangle', 0.07); }, 110); },
    click: function () { tone(520, 0.05, 'triangle', 0.05); }
  };

  // ── DOM ───────────────────────────────────────────────────────
  function $(id) { return document.getElementById(id); }
  var canvas = $('game'), ctx = canvas.getContext('2d');
  var hud = $('hud'), sbScore = $('sb-score'), sbShips = $('sb-ships'),
      sbWave = $('sb-wave'), hudModeName = $('hud-mode-name'),
      hudModeSub = $('hud-mode-sub'), btnFs = $('btn-fullscreen');
  var msgEl = $('msg'), keysHint = $('keys-hint'), corner = $('corner');
  var startEl = $('start'), overlay = $('overlay');
  var reduced = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  var W = 0, H = 0, DPR = 1, s = 1, prevWW = 0, prevWH = 0;
  function WW() { return W / s; }
  function WH() { return H / s; }
  function layout() { s = Math.min(W, H) / 640; }
  function resize() {
    DPR = Math.min(2, window.devicePixelRatio || 1);
    W = window.innerWidth; H = window.innerHeight;
    canvas.width = Math.round(W * DPR); canvas.height = Math.round(H * DPR);
    var ow = prevWW, oh = prevWH;
    layout();
    // keep the field proportional when the window changes shape
    if (ow && oh && ship && (Math.abs(WW() - ow) > 1 || Math.abs(WH() - oh) > 1)) {
      var fx = WW() / ow, fy = WH() / oh;
      var all = [ship].concat(rocks, bullets, ufos, ufoBullets);
      all.forEach(function (o) { if (o) { o.x *= fx; o.y *= fy; } });
    }
    prevWW = WW(); prevWH = WH();
  }
  window.addEventListener('resize', resize);

  // ── state ─────────────────────────────────────────────────────
  var mode = clamp(storeGet('mode', 1) | 0, 0, 2);
  var state = 'menu';           // menu | play | pause | over
  var ship = null, bullets = [], rocks = [], ufos = [], ufoBullets = [], stars = [], fx = [], floats = [];
  var score = 0, lives = 3, wave = 0, waveT = 0, respawnT = 0, invuln = 0,
      fireCd = 0, ufoT = 14, nextLife = 10000, shake = 0, time = 0;
  var shots = 0, hits = 0, rocksBroken = 0, saucers = 0, saveT = 0;
  var keys = {}, touchMode = !!(window.matchMedia && window.matchMedia('(pointer: coarse)').matches),
      stick = null, fireTouch = null, brakeTouch = null,
      aimMouse = null, mouseFire = false, frozen = false, brakeHintShown = false;
  var msgTimer = 0;

  function M() { return MODES[mode]; }
  function best() { return storeGet(M().bestKey, 0) || 0; }

  function announce(text) { $('sr-status').textContent = text; }
  function showMsg(text, secs) {
    msgEl.textContent = text;
    msgEl.classList.remove('hidden');
    msgTimer = secs || 1.6;
    announce(text);
  }

  function makeStars() {
    stars = [];
    for (var i = 0; i < 140; i++) stars.push({ x: Math.random(), y: Math.random(), z: 0.3 + Math.random() * 0.7 });
  }

  function makeRock(x, y, size, speedMul) {
    var a = rand(0, Math.PI * 2);
    var v = rand(40, 90) * (4 - size) * 0.55 * (speedMul || 1);
    var shape = [];
    for (var i = 0; i < 11; i++) shape.push(rand(0.72, 1.08));
    return {
      x: x, y: y, vx: Math.cos(a) * v, vy: Math.sin(a) * v,
      r: ROCK_R[size], size: size, rot: rand(0, 6), vr: rand(-1, 1),
      shape: shape, hue: rand(20, 45)
    };
  }

  function spawnWave() {
    wave++;
    var n = Math.min(3 + wave, 11);
    for (var i = 0; i < n; i++) {
      var x = 0, y = 0, tries = 0;
      do {
        x = rand(0, WW()); y = rand(0, WH()); tries++;
      } while (ship && Math.hypot(x - ship.x, y - ship.y) < 200 && tries < 60);
      rocks.push(makeRock(x, y, 3, (1 + wave * 0.06) * M().rockSpeed));
    }
    waveT = 2;
    if (state === 'play') { showMsg('Wave ' + wave, 1.4); sfx.wave(); }
  }

  function resetShip() {
    ship = { x: WW() / 2, y: WH() / 2, vx: 0, vy: 0, a: -Math.PI / 2, thrust: false, alive: true };
    invuln = 2.5;
  }

  function startGame(m, seed) {
    mode = clamp(m | 0, 0, 2);
    storeSet('mode', mode);
    rngState = (seed === undefined ? (Date.now() % 2147483647) : seed) | 0;
    if (!rngState) rngState = 1;
    bullets = []; rocks = []; ufos = []; ufoBullets = []; fx = []; floats = [];
    score = 0; lives = M().lives; wave = 0; respawnT = 0; ufoT = 14;
    nextLife = 10000; shots = 0; hits = 0; rocksBroken = 0; saucers = 0;
    frozen = false; brakeHintShown = false;
    resetShip();
    state = 'play';
    spawnWave();
    showHud(true);
    updateHud();
    saveGame();
  }

  function wrap(o) {
    var w = WW(), h = WH();
    if (o.x < -40) o.x += w + 80; if (o.x > w + 40) o.x -= w + 80;
    if (o.y < -40) o.y += h + 80; if (o.y > h + 40) o.y -= h + 80;
  }

  function burst(x, y, colors, n, speed, size, life) {
    if (reduced) n = Math.ceil(n / 3);
    for (var i = 0; i < n; i++) {
      var a = Math.random() * Math.PI * 2, v = speed * (0.25 + Math.random() * 0.75);
      fx.push({ x: x, y: y, vx: Math.cos(a) * v, vy: Math.sin(a) * v,
                life: life * (0.5 + Math.random() * 0.7), max: life,
                size: size * (0.6 + Math.random() * 0.8),
                color: colors[(Math.random() * colors.length) | 0] });
    }
  }
  function floatText(text, x, y, color) {
    floats.push({ text: text, x: x, y: y, life: 1.1, color: color });
  }

  function fire() {
    if (!ship.alive || fireCd > 0) return;
    fireCd = 0.17;
    shots++;
    bullets.push({
      x: ship.x + Math.cos(ship.a) * 24, y: ship.y + Math.sin(ship.a) * 24,
      vx: Math.cos(ship.a) * 620 + ship.vx, vy: Math.sin(ship.a) * 620 + ship.vy,
      life: 0.95
    });
    sfx.fire();
  }

  function addScore(p) {
    score += Math.round(p * M().mult);
    while (score >= nextLife) {
      nextLife += 10000;
      lives = Math.min(lives + 1, 6);
      showMsg('Extra ship!', 1.8);
      sfx.extra();
    }
    updateHud();
  }

  function breakRock(i, byPlayer) {
    var r = rocks[i];
    rocks.splice(i, 1);
    rocksBroken++;
    if (byPlayer) { hits++; addScore(ROCK_PTS[r.size]); }
    burst(r.x, r.y, ['hsl(' + r.hue + ',45%,70%)', '#f3e9d2', '#e8a33d'],
          8 + r.size * 6, 160, 3, 0.7);
    sfx.boom(r.size);
    if (!reduced) shake = Math.max(shake, r.size * 2);
    if (r.size > 1) {
      for (var k = 0; k < 2; k++) {
        rocks.push(makeRock(r.x, r.y, r.size - 1, (1 + wave * 0.06) * M().rockSpeed));
      }
    }
  }

  function killShip() {
    if (!ship.alive || invuln > 0) return;
    ship.alive = false;
    burst(ship.x, ship.y, ['#f3e9d2', '#e8a33d', '#d95d39'], 40, 260, 4, 1.1);
    if (!reduced) shake = 14;
    sfx.shipBoom();
    lives--;
    updateHud();
    if (lives <= 0) {
      gameOver();
    } else {
      respawnT = 1.6;
      announce('Ship lost. ' + lives + (lives === 1 ? ' ship' : ' ships') + ' left.');
      saveGame();
    }
  }

  function gameOver() {
    state = 'over';
    var b = best(), rec = score > b;
    if (rec) storeSet(M().bestKey, score);
    storeDel('save');
    refreshStart();
    showPanel(rec && score > 0 ? 'New record!' : 'Game over',
      'The field wins this time. Short thrust bursts and the brake (↓) keep you out of the rocks.',
      [
        { b: String(score), span: 'Score' },
        { b: String(wave), span: 'Wave' },
        { b: String(Math.max(b, score)), span: 'Best' },
        { b: shots ? Math.round(hits / shots * 100) + '%' : '—', span: 'Accuracy' }
      ],
      'Fly again', function () { startGame(mode); hidePanel(); });
    announce('Game over. Score ' + score + ', wave ' + wave + '.');
  }

  function centreClear() {
    var cx = WW() / 2, cy = WH() / 2;
    for (var i = 0; i < rocks.length; i++) {
      if (Math.hypot(rocks[i].x - cx, rocks[i].y - cy) < rocks[i].r + 90) return false;
    }
    for (var j = 0; j < ufos.length; j++) {
      if (Math.hypot(ufos[j].x - cx, ufos[j].y - cy) < 110) return false;
    }
    return true;
  }

  function update(dt) {
    time += dt;
    fireCd -= dt;
    invuln = Math.max(0, invuln - dt);
    waveT = Math.max(0, waveT - dt);

    if (ship.alive) {
      var rot = (keys.ArrowRight || keys.KeyD ? 1 : 0) - (keys.ArrowLeft || keys.KeyA ? 1 : 0);
      var thrust = !!(keys.ArrowUp || keys.KeyW);
      var brake = !!(keys.ArrowDown || keys.KeyS || brakeTouch);
      if (rot) ship.a += rot * 4.2 * dt;
      if (stick && stick.mag > 0.25) {
        var d1 = ((stick.ang - ship.a + Math.PI * 3) % (Math.PI * 2)) - Math.PI;
        ship.a += clamp(d1, -7 * dt, 7 * dt);
        thrust = stick.mag > 0.55;
      } else if (aimMouse && !rot) {
        var target = Math.atan2(aimMouse.y / s - ship.y, aimMouse.x / s - ship.x);
        var d2 = ((target - ship.a + Math.PI * 3) % (Math.PI * 2)) - Math.PI;
        ship.a += clamp(d2, -6 * dt, 6 * dt);
      }
      ship.thrust = thrust;
      if (thrust) {
        ship.vx += Math.cos(ship.a) * 340 * dt;
        ship.vy += Math.sin(ship.a) * 340 * dt;
        if (Math.random() < 0.6) {
          burst(ship.x - Math.cos(ship.a) * 14, ship.y - Math.sin(ship.a) * 14,
                ['#e8a33d', '#d95d39'], 1, 60, 2.5, 0.3);
        }
      }
      var sp = Math.hypot(ship.vx, ship.vy);
      if (sp > 420) { ship.vx *= 420 / sp; ship.vy *= 420 / sp; }
      var drag = brake ? 2.6 : 0.45;
      ship.vx *= Math.max(0, 1 - drag * dt);
      ship.vy *= Math.max(0, 1 - drag * dt);
      ship.x += ship.vx * dt; ship.y += ship.vy * dt;
      wrap(ship);
      if (keys.Space || fireTouch || mouseFire) fire();
    } else if (lives > 0) {
      respawnT -= dt;
      // fair respawn: wait until the centre is clear of rocks
      if (respawnT <= 0 && centreClear()) resetShip();
      else if (respawnT <= -4) resetShip();   // never wait forever
    }

    for (var i = bullets.length - 1; i >= 0; i--) {
      var b = bullets[i];
      b.x += b.vx * dt; b.y += b.vy * dt; b.life -= dt; wrap(b);
      if (b.life <= 0) { bullets.splice(i, 1); continue; }
      var consumed = false;
      for (var j = rocks.length - 1; j >= 0; j--) {
        var r = rocks[j];
        if (Math.hypot(b.x - r.x, b.y - r.y) < r.r) {
          bullets.splice(i, 1); consumed = true; breakRock(j, true); break;
        }
      }
      if (consumed) continue;
      for (var k = ufos.length - 1; k >= 0; k--) {
        var u = ufos[k];
        if (Math.hypot(b.x - u.x, b.y - u.y) < 20) {
          bullets.splice(i, 1);
          ufos.splice(k, 1);
          saucers++; hits++;
          addScore(500);
          floatText('+' + Math.round(500 * M().mult), u.x, u.y, '#e8c15a');
          burst(u.x, u.y, ['#e8c15a', '#f3e9d2'], 30, 220, 3, 0.9);
          sfx.saucerDown();
          announce('Saucer down, plus ' + Math.round(500 * M().mult) + '.');
          break;
        }
      }
    }

    for (var ri = rocks.length - 1; ri >= 0; ri--) {
      var rock = rocks[ri];
      rock.x += rock.vx * dt; rock.y += rock.vy * dt; rock.rot += rock.vr * dt;
      wrap(rock);
      if (ship.alive && invuln <= 0 &&
          Math.hypot(ship.x - rock.x, ship.y - rock.y) < rock.r * 0.85 + 14) {
        killShip();
      }
    }

    // saucer
    ufoT -= dt;
    if (ufoT <= 0 && wave >= M().ufoWave) {
      ufoT = rand(16, 26);
      var fromLeft = rng() < 0.5;
      ufos.push({ x: fromLeft ? -30 : WW() + 30, y: rand(60, Math.max(61, WH() - 60)),
                  vx: (fromLeft ? 1 : -1) * 110, t: 0, shot: 1.2 });
      sfx.ufo();
      showMsg('Saucer incoming!', 1.4);
    }
    for (var ui = ufos.length - 1; ui >= 0; ui--) {
      var uf = ufos[ui];
      uf.t += dt; uf.x += uf.vx * dt;
      uf.y += Math.sin(uf.t * 2) * 60 * dt;
      uf.shot -= dt;
      if (uf.shot <= 0 && ship.alive) {
        uf.shot = M().ufoShot;
        var a = Math.atan2(ship.y - uf.y, ship.x - uf.x) + rand(-M().ufoSpread, M().ufoSpread);
        ufoBullets.push({ x: uf.x, y: uf.y, vx: Math.cos(a) * 300, vy: Math.sin(a) * 300, life: 2 });
        sfx.ufoShot();
      }
      if (ship.alive && invuln <= 0 && Math.hypot(ship.x - uf.x, ship.y - uf.y) < 26) killShip();
      if (uf.x < -60 || uf.x > WW() + 60) ufos.splice(ui, 1);
    }
    for (var bi = ufoBullets.length - 1; bi >= 0; bi--) {
      var ub = ufoBullets[bi];
      ub.x += ub.vx * dt; ub.y += ub.vy * dt; ub.life -= dt;
      if (ub.life <= 0) { ufoBullets.splice(bi, 1); continue; }
      if (ship.alive && invuln <= 0 && Math.hypot(ship.x - ub.x, ship.y - ub.y) < 12) {
        ufoBullets.splice(bi, 1); killShip();
      }
    }

    for (var fi = fx.length - 1; fi >= 0; fi--) {
      var p = fx[fi];
      p.x += p.vx * dt; p.y += p.vy * dt; p.life -= dt;
      if (p.life <= 0) fx.splice(fi, 1);
    }
    for (var li = floats.length - 1; li >= 0; li--) {
      floats[li].y -= 34 * dt; floats[li].life -= dt;
      if (floats[li].life <= 0) floats.splice(li, 1);
    }

    if (!rocks.length && state === 'play' && lives > 0) spawnWave();

    saveT -= dt;
    if (saveT <= 0 && state === 'play') { saveT = 1.5; saveGame(); }
  }

  // ── save / continue ───────────────────────────────────────────
  function frac(o) { return { x: o.x / WW(), y: o.y / WH() }; }
  function saveGame() {
    if (state !== 'play' && state !== 'pause') return;
    function pack(o, extra) {
      var f = frac(o), out = { x: f.x, y: f.y };
      for (var k in extra) out[k] = extra[k];
      return out;
    }
    storeSet('save', {
      mode: mode, score: score, lives: lives, wave: wave, nextLife: nextLife,
      ufoT: ufoT, invuln: invuln, respawnT: respawnT, rngState: rngState,
      shots: shots, hits: hits, rocksBroken: rocksBroken, saucers: saucers,
      ship: pack(ship, { vx: ship.vx, vy: ship.vy, a: ship.a, alive: ship.alive }),
      rocks: rocks.map(function (r) {
        return pack(r, { vx: r.vx, vy: r.vy, size: r.size, rot: r.rot, vr: r.vr, shape: r.shape, hue: r.hue });
      }),
      bullets: bullets.map(function (b) { return pack(b, { vx: b.vx, vy: b.vy, life: b.life }); }),
      ufos: ufos.map(function (u) { return pack(u, { vx: u.vx, t: u.t, shot: u.shot }); }),
      ufoBullets: ufoBullets.map(function (b) { return pack(b, { vx: b.vx, vy: b.vy, life: b.life }); })
    });
    refreshStart();
  }
  function loadGame() {
    var sv = storeGet('save', null);
    if (!sv || !sv.ship) return false;
    mode = clamp(sv.mode | 0, 0, 2);
    score = sv.score | 0; lives = sv.lives | 0; wave = sv.wave | 0;
    nextLife = sv.nextLife || 10000; ufoT = sv.ufoT || 14;
    invuln = Math.max(sv.invuln || 0, 1); respawnT = sv.respawnT || 0;
    rngState = sv.rngState | 0 || 1;
    shots = sv.shots | 0; hits = sv.hits | 0;
    rocksBroken = sv.rocksBroken | 0; saucers = sv.saucers | 0;
    function un(o) { o.x *= WW(); o.y *= WH(); return o; }
    ship = un(sv.ship); ship.thrust = false;
    rocks = (sv.rocks || []).map(function (r) { un(r); r.r = ROCK_R[r.size]; return r; });
    bullets = (sv.bullets || []).map(un);
    ufos = (sv.ufos || []).map(un);
    ufoBullets = (sv.ufoBullets || []).map(un);
    fx = []; floats = []; frozen = false;
    state = 'play';
    showHud(true);
    updateHud();
    showMsg('Wave ' + wave, 1.2);
    return true;
  }

  // ── drawing: vintage poster — indigo night, cream moon, amber sun
  //    rays, faceted sandstone rocks, cream ship with rust stripe ──
  function drawShip(x, y, a, thrust, alpha) {
    ctx.save();
    ctx.translate(x * s, y * s); ctx.rotate(a); ctx.scale(s * 1.3, s * 1.3);
    ctx.globalAlpha = alpha === undefined ? 1 : alpha;
    if (thrust) {
      ctx.fillStyle = '#d95d39';
      ctx.beginPath();
      ctx.moveTo(-10, -5);
      ctx.lineTo(-21 - (reduced ? 5 : Math.random() * 10), 0);
      ctx.lineTo(-10, 5);
      ctx.closePath(); ctx.fill();
      ctx.fillStyle = '#e8a33d';
      ctx.beginPath();
      ctx.moveTo(-10, -3); ctx.lineTo(-17, 0); ctx.lineTo(-10, 3);
      ctx.closePath(); ctx.fill();
    }
    // wings (rust), body (cream), ink outline like a printed poster
    ctx.lineJoin = 'round';
    ctx.fillStyle = '#d95d39'; ctx.strokeStyle = '#161d3a'; ctx.lineWidth = 2.2;
    ctx.beginPath();
    ctx.moveTo(-2, -3); ctx.lineTo(-15, -14); ctx.lineTo(-9, -2); ctx.closePath();
    ctx.fill(); ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(-2, 3); ctx.lineTo(-15, 14); ctx.lineTo(-9, 2); ctx.closePath();
    ctx.fill(); ctx.stroke();
    ctx.fillStyle = '#f3e9d2';
    ctx.beginPath();
    ctx.moveTo(19, 0); ctx.lineTo(-11, -8); ctx.lineTo(-7, 0); ctx.lineTo(-11, 8);
    ctx.closePath(); ctx.fill(); ctx.stroke();
    ctx.fillStyle = '#e8a33d';
    ctx.beginPath();
    ctx.moveTo(10, -3.4); ctx.lineTo(19, 0); ctx.lineTo(10, 3.4); ctx.lineTo(6, 0);
    ctx.closePath(); ctx.fill();
    ctx.fillStyle = '#232c52';
    ctx.beginPath(); ctx.arc(1, 0, 3.1, 0, 7); ctx.fill();
    ctx.fillStyle = '#fff8e7';
    ctx.beginPath(); ctx.arc(2, -1, 1.1, 0, 7); ctx.fill();
    ctx.restore();
  }

  function drawRock(r) {
    ctx.save();
    ctx.translate(r.x * s, r.y * s); ctx.rotate(r.rot); ctx.scale(s, s);
    var n = r.shape.length, pts = [], i;
    for (i = 0; i < n; i++) {
      var a = i / n * Math.PI * 2, rr = r.r * r.shape[i];
      pts.push([Math.cos(a) * rr, Math.sin(a) * rr]);
    }
    function path() {
      ctx.beginPath();
      pts.forEach(function (pt, k) { if (k) ctx.lineTo(pt[0], pt[1]); else ctx.moveTo(pt[0], pt[1]); });
      ctx.closePath();
    }
    var g = ctx.createRadialGradient(-r.r * 0.35, -r.r * 0.35, 2, 0, 0, r.r * 1.05);
    g.addColorStop(0, 'hsl(' + r.hue + ',48%,66%)');
    g.addColorStop(0.55, 'hsl(' + r.hue + ',42%,50%)');
    g.addColorStop(1, 'hsl(' + r.hue + ',40%,34%)');
    path(); ctx.fillStyle = g; ctx.fill();
    // flat printed facets: light top-left, shade bottom-right
    ctx.save(); path(); ctx.clip();
    ctx.fillStyle = 'rgba(255,248,231,.20)';
    ctx.beginPath();
    ctx.moveTo(-r.r, -r.r); ctx.lineTo(r.r * 0.25, -r.r); ctx.lineTo(-r.r * 0.3, r.r * 0.2); ctx.lineTo(-r.r, r.r * 0.1);
    ctx.closePath(); ctx.fill();
    ctx.fillStyle = 'rgba(22,29,58,.26)';
    ctx.beginPath();
    ctx.moveTo(r.r, r.r); ctx.lineTo(r.r, -r.r * 0.15); ctx.lineTo(r.r * 0.1, r.r * 0.35); ctx.lineTo(-r.r * 0.2, r.r);
    ctx.closePath(); ctx.fill();
    // craters with a lit rim
    for (var k = 0; k < r.size + 1; k++) {
      var cx = Math.cos(k * 2.1 + 0.6) * r.r * 0.42, cy = Math.sin(k * 2.1 + 0.6) * r.r * 0.42;
      var cr = r.r * (0.13 + (k % 2) * 0.05);
      ctx.fillStyle = 'rgba(70,42,20,.5)';
      ctx.beginPath(); ctx.arc(cx, cy, cr, 0, 7); ctx.fill();
      ctx.strokeStyle = 'rgba(255,240,200,.55)'; ctx.lineWidth = 1.6;
      ctx.beginPath(); ctx.arc(cx, cy, cr, Math.PI * 0.9, Math.PI * 1.7); ctx.stroke();
    }
    ctx.restore();
    path();
    ctx.strokeStyle = '#f3e9d2'; ctx.lineWidth = 2.2; ctx.lineJoin = 'round'; ctx.stroke();
    ctx.restore();
  }

  function drawUfo(u) {
    ctx.save();
    ctx.translate(u.x * s, u.y * s); ctx.scale(s, s);
    ctx.lineJoin = 'round';
    // dome
    ctx.fillStyle = '#a8b394'; ctx.strokeStyle = '#161d3a'; ctx.lineWidth = 2;
    ctx.beginPath(); ctx.ellipse(0, -5, 11, 8.5, 0, Math.PI, 0); ctx.closePath(); ctx.fill(); ctx.stroke();
    ctx.fillStyle = '#f3e9d2';
    ctx.beginPath(); ctx.arc(-3, -9, 2.4, 0, 7); ctx.fill();
    // saucer body, cream with rust rim
    ctx.fillStyle = '#e6d7b8';
    ctx.beginPath(); ctx.ellipse(0, 0, 23, 8.5, 0, 0, 7); ctx.fill(); ctx.stroke();
    ctx.fillStyle = '#d95d39';
    ctx.beginPath(); ctx.ellipse(0, 3.4, 19, 4.6, 0, 0, Math.PI); ctx.fill();
    for (var i = -1; i <= 1; i++) {
      ctx.fillStyle = Math.sin(time * 10 + i) > 0 ? '#e8a33d' : '#8a6a3a';
      ctx.beginPath(); ctx.arc(i * 11, 0.5, 2.2, 0, 7); ctx.fill();
      ctx.strokeStyle = '#161d3a'; ctx.lineWidth = 1; ctx.stroke();
    }
    ctx.restore();
  }

  function draw() {
    ctx.setTransform(DPR, 0, 0, DPR, 0, 0);
    if (shake > 0.2) {
      ctx.translate((Math.random() - 0.5) * shake, (Math.random() - 0.5) * shake);
      shake *= 0.86;
    } else shake = 0;

    // indigo night with a warm glow low-left
    var g = ctx.createLinearGradient(0, 0, 0, H);
    g.addColorStop(0, '#232c52'); g.addColorStop(0.6, '#1b2340'); g.addColorStop(1, '#141a33');
    ctx.fillStyle = g; ctx.fillRect(-20, -20, W + 40, H + 40);
    var glow = ctx.createRadialGradient(W * 0.12, H * 1.05, 10, W * 0.12, H * 1.05, Math.max(W, H) * 0.75);
    glow.addColorStop(0, 'rgba(232,163,61,.17)'); glow.addColorStop(1, 'rgba(232,163,61,0)');
    ctx.fillStyle = glow; ctx.fillRect(-20, -20, W + 40, H + 40);

    // poster sun: amber disc with printed rays, top-left behind play
    var sunX = W * 0.86, sunY = H * 0.16, sunR = Math.min(W, H) * 0.085;
    ctx.save();
    ctx.globalAlpha = 0.5; ctx.fillStyle = '#e8a33d';
    for (var ri2 = 0; ri2 < 12; ri2++) {
      var ra = ri2 / 12 * Math.PI * 2 + 0.12;
      ctx.beginPath();
      ctx.moveTo(sunX + Math.cos(ra) * sunR * 1.25, sunY + Math.sin(ra) * sunR * 1.25);
      ctx.lineTo(sunX + Math.cos(ra + 0.09) * sunR * 1.75, sunY + Math.sin(ra + 0.09) * sunR * 1.75);
      ctx.lineTo(sunX + Math.cos(ra - 0.09) * sunR * 1.75, sunY + Math.sin(ra - 0.09) * sunR * 1.75);
      ctx.closePath(); ctx.fill();
    }
    ctx.globalAlpha = 0.85;
    ctx.beginPath(); ctx.arc(sunX, sunY, sunR, 0, 7); ctx.fill();
    ctx.globalAlpha = 0.35; ctx.fillStyle = '#f3e9d2';
    ctx.beginPath(); ctx.arc(sunX - sunR * 0.3, sunY - sunR * 0.3, sunR * 0.55, 0, 7); ctx.fill();
    ctx.restore();

    // cream moon, low-left, partly cropped like a poster
    var moonR = Math.min(W, H) * 0.16;
    ctx.save();
    ctx.globalAlpha = 0.16; ctx.fillStyle = '#f3e9d2';
    ctx.beginPath(); ctx.arc(W * 0.02, H * 0.98, moonR, 0, 7); ctx.fill();
    ctx.globalAlpha = 0.10;
    ctx.beginPath(); ctx.arc(W * 0.02 + moonR * 0.35, H * 0.98 - moonR * 0.3, moonR * 0.2, 0, 7); ctx.fill();
    ctx.beginPath(); ctx.arc(W * 0.02 + moonR * 0.1, H * 0.98 - moonR * 0.62, moonR * 0.13, 0, 7); ctx.fill();
    ctx.restore();

    // stars: cream dots and a few printed four-point sparkles
    for (var i = 0; i < stars.length; i++) {
      var st = stars[i];
      var px = ship ? ship.x * s * 0.03 * st.z : 0;
      var py = ship ? ship.y * s * 0.03 * st.z : 0;
      var x = ((st.x * W - px) % W + W) % W;
      var y = ((st.y * H - py) % H + H) % H;
      ctx.fillStyle = 'rgba(243,233,210,' + (0.25 + st.z * 0.6) + ')';
      if (i % 17 === 0) {
        var sp2 = 3 + st.z * 4;
        ctx.beginPath();
        ctx.moveTo(x, y - sp2); ctx.lineTo(x + sp2 * 0.28, y - sp2 * 0.28);
        ctx.lineTo(x + sp2, y); ctx.lineTo(x + sp2 * 0.28, y + sp2 * 0.28);
        ctx.lineTo(x, y + sp2); ctx.lineTo(x - sp2 * 0.28, y + sp2 * 0.28);
        ctx.lineTo(x - sp2, y); ctx.lineTo(x - sp2 * 0.28, y - sp2 * 0.28);
        ctx.closePath(); ctx.fill();
      } else {
        ctx.beginPath(); ctx.arc(x, y, st.z * 1.5, 0, 7); ctx.fill();
      }
    }

    if (state === 'menu') {
      for (var mi = 0; mi < rocks.length; mi++) drawRock(rocks[mi]);
      return;
    }

    rocks.forEach(drawRock);
    ufos.forEach(drawUfo);

    bullets.forEach(function (b) {
      ctx.save();
      ctx.shadowColor = '#e8a33d'; ctx.shadowBlur = 9;
      ctx.fillStyle = '#fff3d6';
      ctx.beginPath(); ctx.arc(b.x * s, b.y * s, 2.8 * s, 0, 7); ctx.fill();
      ctx.restore();
    });
    ufoBullets.forEach(function (b) {
      ctx.fillStyle = '#a8d86a';
      ctx.beginPath(); ctx.arc(b.x * s, b.y * s, 3 * s, 0, 7); ctx.fill();
      ctx.strokeStyle = '#161d3a'; ctx.lineWidth = 1; ctx.stroke();
    });

    if (ship && ship.alive) {
      var alpha = invuln > 0 && Math.sin(time * 25) > 0 ? 0.35 : 1;
      drawShip(ship.x, ship.y, ship.a, ship.thrust, alpha);
      if (invuln > 0) {
        ctx.strokeStyle = 'rgba(232,163,61,.75)';
        ctx.lineWidth = 1.8;
        ctx.setLineDash([5, 5]);
        ctx.beginPath(); ctx.arc(ship.x * s, ship.y * s, 27 * s, 0, 7); ctx.stroke();
        ctx.setLineDash([]);
      }
    }

    fx.forEach(function (p) {
      ctx.globalAlpha = clamp(p.life / p.max, 0, 1);
      ctx.fillStyle = p.color;
      ctx.beginPath(); ctx.arc(p.x * s, p.y * s, p.size * s, 0, 7); ctx.fill();
    });
    ctx.globalAlpha = 1;

    floats.forEach(function (f) {
      ctx.globalAlpha = clamp(f.life, 0, 1);
      ctx.fillStyle = f.color;
      ctx.font = '900 ' + Math.round(22 * s) + 'px Georgia, serif';
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillText(f.text, f.x * s, f.y * s);
    });
    ctx.globalAlpha = 1;

    if (waveT > 0 && state === 'play') {
      ctx.globalAlpha = Math.min(1, waveT);
      ctx.fillStyle = '#f3e9d2';
      ctx.font = '900 ' + Math.round(38 * s) + 'px Georgia, serif';
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillText('WAVE ' + wave, W / 2, H * 0.32);
      ctx.fillStyle = '#e8a33d';
      ctx.fillRect(W / 2 - 52 * s, H * 0.32 + 30 * s, 104 * s, 4 * s);
      ctx.globalAlpha = 1;
    }

    // touch: floating joystick where the thumb lands (left half),
    // ghost FIRE + BRAKE raised on the right, small and translucent
    if (touchMode && state === 'play') {
      var R = Math.min(46, Math.min(W, H) * 0.105);
      var homeX = 30 + R, homeY = H - 44 - R;
      var bx = stick ? stick.cx : homeX, by = stick ? stick.cy : homeY;
      ctx.save();
      ctx.globalAlpha = stick ? 0.75 : 0.30;
      ctx.fillStyle = 'rgba(243,233,210,.10)';
      ctx.beginPath(); ctx.arc(bx, by, R, 0, 7); ctx.fill();
      ctx.strokeStyle = 'rgba(243,233,210,.65)'; ctx.lineWidth = 2;
      ctx.beginPath(); ctx.arc(bx, by, R, 0, 7); ctx.stroke();
      var kx = stick ? bx + Math.cos(stick.ang) * stick.mag * R * 0.62 : bx;
      var ky = stick ? by + Math.sin(stick.ang) * stick.mag * R * 0.62 : by;
      ctx.fillStyle = 'rgba(232,163,61,.85)';
      ctx.beginPath(); ctx.arc(kx, ky, R * 0.38, 0, 7); ctx.fill();
      ctx.strokeStyle = 'rgba(22,29,58,.7)'; ctx.lineWidth = 1.6; ctx.stroke();
      // FIRE ghost
      var fxX = W - 30 - R, fy = H - 44 - R;
      ctx.globalAlpha = fireTouch ? 0.92 : 0.32;
      ctx.fillStyle = fireTouch ? '#d95d39' : 'rgba(217,93,57,.45)';
      ctx.beginPath(); ctx.arc(fxX, fy, R * 0.92, 0, 7); ctx.fill();
      ctx.strokeStyle = 'rgba(243,233,210,.7)'; ctx.lineWidth = 2; ctx.stroke();
      ctx.globalAlpha = fireTouch ? 1 : 0.75;
      ctx.fillStyle = '#fff8e7';
      ctx.font = '900 15px system-ui, sans-serif';
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillText('FIRE', fxX, fy + 1);
      // BRAKE ghost, smaller, above-left of FIRE
      var brX = fxX - R * 0.35, brY = fy - R * 1.85, brR = R * 0.62;
      ctx.globalAlpha = brakeTouch ? 0.92 : 0.30;
      ctx.fillStyle = brakeTouch ? '#e8a33d' : 'rgba(232,163,61,.5)';
      ctx.beginPath(); ctx.arc(brX, brY, brR, 0, 7); ctx.fill();
      ctx.strokeStyle = 'rgba(243,233,210,.65)'; ctx.stroke();
      ctx.globalAlpha = brakeTouch ? 1 : 0.75;
      ctx.fillStyle = '#fff8e7';
      ctx.font = '900 11px system-ui, sans-serif';
      ctx.fillText('BRAKE', brX, brY + 1);
      ctx.restore();
    }
  }

  // ── HUD / panels ──────────────────────────────────────────────
  function updateHud() {
    sbScore.textContent = score;
    var ships = '';
    for (var i = 0; i < Math.max(0, lives); i++) ships += '▲';
    sbShips.textContent = ships || '—';
    sbWave.textContent = 'Wave ' + Math.max(1, wave);
    hudModeName.textContent = M().name + (M().mult > 1 ? ' ×' + M().mult : '');
    var b = best();
    hudModeSub.textContent = 'Extra ship every 10,000' + (b > 0 ? ' · Best ' + b : '');
  }
  function showHud(on) {
    hud.classList.toggle('hidden', !on);
    // corner (fullscreen/pause/sound) stays reachable in the menu too
    keysHint.classList.toggle('hidden', !on || touchMode);
    startEl.classList.toggle('hidden', on);
  }
  var panelPrimary = null;
  function showPanel(title, text, stats, primaryLabel, onPrimary) {
    $('ov-title').textContent = title;
    $('ov-name').textContent = 'Space Rocks';
    $('ov-text').textContent = text;
    var box = $('ov-stats');
    box.innerHTML = '';
    (stats || []).forEach(function (st) {
      var d = document.createElement('div');
      d.className = 'ov-stat';
      var b = document.createElement('b'); b.textContent = st.b;
      var sp = document.createElement('span'); sp.textContent = st.span;
      d.appendChild(b); d.appendChild(sp); box.appendChild(d);
    });
    var primary = $('ov-primary');
    primary.textContent = primaryLabel;
    panelPrimary = onPrimary;
    overlay.classList.remove('hidden');
    primary.focus();
  }
  function hidePanel() { overlay.classList.add('hidden'); }

  function pauseGame() {
    if (state !== 'play') return;
    state = 'pause';
    saveGame();
    showPanel('Paused',
      'Score ' + score + ' · Wave ' + wave + ' · ' + lives + (lives === 1 ? ' ship' : ' ships') + ' left. Your flight is saved — Continue picks it up from the menu.',
      [
        { b: String(score), span: 'Score' },
        { b: String(wave), span: 'Wave' },
        { b: String(rocks.length), span: 'Rocks left' }
      ],
      'Resume', function () { state = 'play'; hidePanel(); });
  }
  function toMenu() {
    if (state === 'play' || state === 'pause') saveGame();
    state = 'menu';
    hidePanel();
    showHud(false);
    menuField();
    refreshStart();
  }
  function menuField() {
    rngState = (Date.now() % 2147483647) | 0 || 7;
    rocks = [];
    for (var i = 0; i < 7; i++) {
      rocks.push(makeRock(rand(0, WW()), rand(0, WH()), 1 + ((rng() * 3) | 0), 0.5));
    }
    bullets = []; ufos = []; ufoBullets = []; fx = []; floats = [];
  }

  function refreshStart() {
    for (var i = 0; i < 3; i++) {
      $('mode-' + i).setAttribute('aria-pressed', i === mode ? 'true' : 'false');
    }
    $('btn-play').textContent = 'Launch — ' + MODES[mode].name;
    var sv = storeGet('save', null);
    var cont = $('btn-continue');
    if (sv && sv.ship && sv.lives > 0) {
      cont.classList.remove('hidden');
      cont.textContent = 'Continue flight — ' + MODES[clamp(sv.mode | 0, 0, 2)].name +
        ', wave ' + sv.wave + ', ' + sv.score + ' pts';
    } else cont.classList.add('hidden');
    var parts = [];
    MODES.forEach(function (m) {
      var b = storeGet(m.bestKey, 0) || 0;
      if (b > 0) parts.push(m.name + ' best ' + b);
    });
    $('record').textContent = parts.length ? parts.join(' · ') : 'No flights yet — the rocks are waiting.';
  }

  // ── input ─────────────────────────────────────────────────────
  window.addEventListener('keydown', function (e) {
    var code = e.code;
    if (['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Space'].indexOf(code) >= 0 &&
        state === 'play') e.preventDefault();
    keys[code] = true;
    if (code === 'ArrowLeft' || code === 'ArrowRight' || code === 'KeyA' ||
        code === 'KeyD' || code === 'ArrowUp' || code === 'KeyW') aimMouse = null;
    if ((code === 'Escape' || code === 'KeyP')) {
      if (code === 'Escape' && fsElement()) return; // Esc leaves fullscreen, no pause
      if (state === 'play') pauseGame();
      else if (state === 'pause') { state = 'play'; hidePanel(); }
    }
    if (code === 'KeyM') toggleSound();
    if (state === 'play' && ship && !ship.alive && code === 'Space') {
      showMsg('Ship gone — next one is coming…', 1.2);
    }
    if (state === 'play' && (code === 'ArrowDown' || code === 'KeyS') && !brakeHintShown) {
      brakeHintShown = true;
      showMsg('Braking — drift fades fast', 1.2);
    }
  });
  window.addEventListener('keyup', function (e) { keys[e.code] = false; });
  window.addEventListener('blur', function () { keys = {}; mouseFire = false; stick = fireTouch = brakeTouch = null; });

  function pointerPos(e) {
    var r = canvas.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top, id: e.pointerId, type: e.pointerType };
  }
  canvas.addEventListener('pointerdown', function (e) {
    if (state !== 'play') return;
    audio();
    var p = pointerPos(e);
    if (p.type === 'touch' || p.type === 'pen') {
      touchMode = true;
      keysHint.classList.add('hidden');
      var R = Math.min(46, Math.min(W, H) * 0.105);
      var brX = W - 30 - R * 1.35, brY = H - 44 - R * 2.85;
      if (p.x < W / 2) stick = { id: p.id, cx: p.x, cy: p.y, ang: ship ? ship.a : 0, mag: 0 };
      else if (Math.hypot(p.x - brX, p.y - brY) < R * 0.95) {
        brakeTouch = { id: p.id };
        if (!brakeHintShown) { brakeHintShown = true; showMsg('Braking — drift fades fast', 1.2); }
      } else fireTouch = { id: p.id };
    } else {
      touchMode = false;
      aimMouse = p; mouseFire = true;
    }
  });
  canvas.addEventListener('pointermove', function (e) {
    var p = pointerPos(e);
    if (stick && p.id === stick.id) {
      var R = Math.min(46, Math.min(W, H) * 0.105);
      var dx = p.x - stick.cx, dy = p.y - stick.cy;
      stick.ang = Math.atan2(dy, dx);
      stick.mag = Math.min(1, Math.hypot(dx, dy) / R);
    } else if (p.type === 'mouse' && state === 'play') {
      aimMouse = p;
    }
  });
  function pointerEnd(e) {
    var p = pointerPos(e);
    if (stick && p.id === stick.id) stick = null;
    if (fireTouch && p.id === fireTouch.id) fireTouch = null;
    if (brakeTouch && p.id === brakeTouch.id) brakeTouch = null;
    if (p.type === 'mouse') mouseFire = false;
  }
  canvas.addEventListener('pointerup', pointerEnd);
  canvas.addEventListener('pointercancel', pointerEnd);
  canvas.addEventListener('contextmenu', function (e) { e.preventDefault(); });

  document.addEventListener('visibilitychange', function () {
    if (document.hidden && state === 'play') pauseGame();
  });

  function toggleSound() {
    muted = !muted;
    storeSet('muted', muted);
    if (master) master.gain.value = muted ? 0 : 0.5;
    var btn = $('btn-sound');
    btn.setAttribute('aria-pressed', muted ? 'false' : 'true');
    btn.setAttribute('aria-label', muted ? 'Sound off' : 'Sound on');
  }

  // ── buttons ───────────────────────────────────────────────────
  for (var mi2 = 0; mi2 < 3; mi2++) {
    (function (i) {
      $('mode-' + i).addEventListener('click', function () {
        mode = i; storeSet('mode', mode); sfx.click(); refreshStart();
      });
    })(mi2);
  }
  $('btn-play').addEventListener('click', function () {
    audio(); sfx.click(); storeDel('save'); startGame(mode);
  });
  $('btn-continue').addEventListener('click', function () {
    audio(); sfx.click();
    if (!loadGame()) refreshStart();
  });
  $('btn-pause').addEventListener('click', function () {
    if (state === 'play') pauseGame();
    else if (state === 'pause') { state = 'play'; hidePanel(); }
  });
  $('btn-sound').addEventListener('click', toggleSound);
  function fsElement() { return document.fullscreenElement || document.webkitFullscreenElement || null; }
  function fsSupported() {
    var el = document.documentElement;
    return !!((document.fullscreenEnabled || document.webkitFullscreenEnabled) &&
              (el.requestFullscreen || el.webkitRequestFullscreen));
  }
  function syncFs() { btnFs.setAttribute('aria-label', fsElement() ? 'Exit fullscreen' : 'Enter fullscreen'); }
  if (!fsSupported()) btnFs.classList.add('hidden');
  document.addEventListener('fullscreenchange', syncFs);
  document.addEventListener('webkitfullscreenchange', syncFs);
  btnFs.addEventListener('click', function () {
    sfx.click(); btnFs.blur();
    try {
      var pr;
      if (fsElement()) pr = document.exitFullscreen ? document.exitFullscreen() : document.webkitExitFullscreen();
      else {
        var el = document.documentElement;
        pr = el.requestFullscreen ? el.requestFullscreen() : el.webkitRequestFullscreen();
      }
      if (pr && pr.catch) pr.catch(function () { btnFs.classList.add('hidden'); });
    } catch (err) { btnFs.classList.add('hidden'); }
  });
  $('ov-primary').addEventListener('click', function () {
    sfx.click();
    if (panelPrimary) panelPrimary();
  });
  $('ov-secondary').addEventListener('click', function () { sfx.click(); toMenu(); });

  // ── main loop: fixed-step simulation, frozen in pause ────────
  var last = 0, acc = 0;
  function frame(ts) {
    requestAnimationFrame(frame);
    if (!last) last = ts;
    var dt = Math.min(0.1, (ts - last) / 1000);
    last = ts;
    if (msgTimer > 0) {
      msgTimer -= dt;
      if (msgTimer <= 0) msgEl.classList.add('hidden');
    }
    if (state === 'play' && !frozen) {
      acc += dt;
      var guard = 0;
      while (acc >= STEP && guard < 40) { update(STEP); acc -= STEP; guard++; }
      if (guard >= 40) acc = 0;
    } else if (state === 'menu') {
      time += dt;
      rocks.forEach(function (r) {
        r.x += r.vx * dt; r.y += r.vy * dt; r.rot += r.vr * dt; wrap(r);
      });
    }
    draw();
  }

  // ── screenshot scenes (deterministic, frozen) ─────────────────
  function arrange(n) {
    startGame(1, 1234 + n);
    var w = WW(), h = WH();
    var sets = {
      1: [[0.2, 0.3, 3], [0.75, 0.25, 3], [0.65, 0.7, 2], [0.3, 0.75, 2], [0.85, 0.55, 1], [0.15, 0.55, 1]],
      2: [[0.25, 0.25, 2], [0.7, 0.3, 1], [0.8, 0.7, 3], [0.2, 0.7, 1], [0.55, 0.2, 1], [0.4, 0.8, 2], [0.9, 0.2, 1]],
      3: [[0.15, 0.2, 3], [0.8, 0.3, 3], [0.6, 0.75, 3], [0.3, 0.7, 2]]
    }[n] || [];
    rocks = sets.map(function (cfg) {
      var r = makeRock(cfg[0] * w, cfg[1] * h, cfg[2], 1);
      r.vx = r.vy = r.vr = 0;
      return r;
    });
    bullets = []; ufos = []; ufoBullets = [];
    ship.x = w * 0.48; ship.y = h * 0.52;
    ship.a = [0, -0.6, 0.4, -2.2][n] || 0;
    ship.thrust = n !== 3; ship.vx = ship.vy = 0; ship.alive = true;
    invuln = 0;
    for (var k = 1; k <= 3; k++) {
      bullets.push({ x: ship.x + Math.cos(ship.a) * (30 + k * 38),
                     y: ship.y + Math.sin(ship.a) * (30 + k * 38),
                     vx: 0, vy: 0, life: 99 });
    }
    if (n === 2) {
      ufos.push({ x: w * 0.78, y: h * 0.48, vx: 0, t: 0.4, shot: 99 });
      burst(w * 0.25, h * 0.25, ['#e8a33d', '#f3e9d2'], 20, 120, 3, 2);
      fx.forEach(function (p) { p.life = p.max; });
    }
    score = [0, 1450, 6820, 380][n] || 0;
    wave = [1, 3, 6, 1][n] || 1;
    lives = 3;
    waveT = n === 3 ? 1.5 : 0;
    frozen = true;
    msgTimer = 0; msgEl.classList.add('hidden');
    updateHud();
    draw();
  }

  // ── boot ──────────────────────────────────────────────────────
  resize();
  makeStars();
  resetShip();
  menuField();
  refreshStart();
  var soundBtn = $('btn-sound');
  soundBtn.setAttribute('aria-pressed', muted ? 'false' : 'true');
  soundBtn.setAttribute('aria-label', muted ? 'Sound off' : 'Sound on');
  requestAnimationFrame(frame);

  // test hooks (headless checks drive the real game through these)
  window.__spaceRocks = {
    state: function () {
      return { state: state, mode: mode, score: score, lives: lives, wave: wave,
               rocks: rocks.length, ufos: ufos.length, bullets: bullets.length,
               shots: shots, hits: hits, invuln: invuln, nextLife: nextLife,
               shipAlive: !!(ship && ship.alive), frozen: frozen };
    },
    start: function (m, seed) { hidePanel(); startGame(m, seed); },
    arrange: arrange,
    step: function (n) { for (var i = 0; i < (n || 1); i++) if (state === 'play') update(STEP); },
    ship: function () { return ship; },
    rocks: function () { return rocks; },
    bullets: function () { return bullets; },
    ufos: function () { return ufos; },
    keys: keys,
    setShip: function (x, y, a) { ship.x = x; ship.y = y; if (a !== undefined) ship.a = a; ship.vx = ship.vy = 0; },
    addRock: function (x, y, size) {
      var r = makeRock(x, y, size, 1); r.vx = r.vy = r.vr = 0; rocks.push(r); return r;
    },
    clearField: function () { rocks = []; ufos = []; ufoBullets = []; bullets = []; },
    setInvuln: function (v) { invuln = v; },
    setScore: function (v) { score = v; updateHud(); },
    setLives: function (v) { lives = v; updateHud(); },
    setUfoT: function (v) { ufoT = v; },
    fire: fire,
    saveNow: saveGame,
    load: loadGame,
    pause: pauseGame,
    world: function () { return { w: WW(), h: WH(), s: s }; }
  };
})();
