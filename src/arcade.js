// ============================================================
// SERPENT HQ — SERPENT ARCADE (arcade machines, src/arcade.js)
// An ARCADE CABINET overlay on #arcade-overlay, opened from any
// in-world arcade machine (Tiled object "arcade-machine" or
// "arcade-machine-<n>"). Neon marquee, CRT screen with scanlines,
// attract-mode game picker: pick a game with the mouse, 1-9, or
// arrows + Enter. Esc backs out to the picker; Esc again powers
// down (walks away).
// Games: SNAKELOR.EXE (snake), XENORIUM.EXE (breakout), INVADERS.EXE (space invaders), PAPERWORK.EXE (tetris), PONG.EXE (pong) and MOLE.EXE (whack-a-mole).
// High scores: local hiscore per game in localStorage; if the
// agent is signed in, scores are also filed to Supabase
// (arcade_scores / arcade_top view) and the picker shows TOP
// AGENTS per game. Arcade scores are deliberately NOT anti-cheat
// protected. Talks to the game via "serpent-arcade" {open}
// events, same pattern as serpent-computer / serpent-whiteboard.
// ============================================================

(() => {
  if (document.getElementById("arcade-overlay")) return;

  // ---------- shared constants ----------
  var W = 320;
  var H = 256;

  var GAMES = [
    {
      id: "snakelor",
      exe: "SNAKELOR.EXE",
      blurb: "Steer the serpent. Eat the eggs. Do not eat yourself.",
      hiKey: "snakelor_hi",
    },
    {
      id: "xenorium",
      exe: "XENORIUM.EXE",
      blurb: "Bounce the probe core. Mine every Xenorium-279 brick.",
      hiKey: "xenorium_hi",
    },
    {
      id: "invaders",
      exe: "INVADERS.EXE",
      blurb: "Hold the line. The swarm refuses to file Form 88-I.",
      hiKey: "invaders_hi",
    },
    {
      id: "paperwork",
      exe: "PAPERWORK.EXE",
      blurb: "File the falling forms. Gaps in the archive are punished.",
      hiKey: "paperwork_hi",
    },
    {
      id: "pong",
      exe: "PONG.EXE",
      blurb: "First to 7 against Agent Gary. Gary does not miss.",
      hiKey: "pong_hi",
    },
    {
      id: "mole",
      exe: "MOLE.EXE",
      blurb: "Whack the moles with keys 1-9 or clicks. Spare the interns.",
      hiKey: "mole_hi",
    },
  ];

  // ---------- overlay DOM (arcade cabinet) ----------
  var overlay = document.createElement("div");
  overlay.id = "arcade-overlay";
  overlay.className = "hidden";
  overlay.innerHTML = `
    <div id="arcade-cab">
      <div id="arc-marquee">
        <span class="am-brand">SERPENT ARCADE</span>
        <button id="arc-power" title="Walk away">POWER OFF</button>
      </div>
      <div id="arc-screen">
        <div id="arcade-picker">
          <div class="ap-head">— SELECT GAME —</div>
          <div id="arc-gamelist"></div>
          <div id="arc-topbox">
            <span class="cap">TOP AGENTS</span>
            <ol id="arc-toplist"></ol>
          </div>
          <div class="ap-foot">1-9 SELECT · ENTER START · ESC WALK AWAY</div>
        </div>
        <div id="arcade-game" class="hidden">
          <canvas id="arcade-canvas" width="${W}" height="${H}"></canvas>
          <div class="arc-status">
            <span>SCORE <b id="arc-score">0</b></span>
            <span>HI <b id="arc-hi">0</b></span>
            <span id="arc-state">PRESS ENTER TO PLAY</span>
            <span class="as-esc">ESC — GAME SELECT</span>
          </div>
        </div>
        <div id="arc-scan"></div>
      </div>
      <div id="arc-deck">
        <span class="deck-coin">CREDIT ∞</span>
        <button id="arc-snd" class="deck-snd">SOUND: ON</button>
        <span class="deck-brand">TDW-88 ARCADE SYSTEM</span>
      </div>
    </div>`;
  document.body.appendChild(overlay);

  var pickerEl = overlay.querySelector("#arcade-picker");
  var gameEl = overlay.querySelector("#arcade-game");
  var canvas = overlay.querySelector("#arcade-canvas");
  var ctx = canvas.getContext("2d");
  var scoreEl = overlay.querySelector("#arc-score");
  var hiEl = overlay.querySelector("#arc-hi");
  var stateEl = overlay.querySelector("#arc-state");

  // ---------- state ----------
  var open = false;
  var view = "picker"; // "picker" | "game"
  var game = null; // active game def (GAMES entry)
  var sel = 0; // picker selection index
  var score = 0;
  var hi = 0;
  var running = false;
  var raf = 0;
  var lastFrame = 0;
  var keysDown = {}; // held keys for real-time controls
  var soundOn = localStorage.getItem("serpent_arcade_sound") !== "0";

  // ---------- sound (WebAudio synth, no asset files) ----------
  var actx = null;
  function audio() {
    if (!actx) {
      try { actx = new (window.AudioContext || window.webkitAudioContext)(); } catch (e) { actx = null; }
    }
    if (actx && actx.state === "suspended") actx.resume();
    return actx;
  }
  function blip(freq, dur, type, vol, slideTo) {
    if (!soundOn) return;
    var ac = audio();
    if (!ac) return;
    var o = ac.createOscillator();
    var g = ac.createGain();
    o.type = type || "square";
    o.frequency.setValueAtTime(freq, ac.currentTime);
    if (slideTo) o.frequency.exponentialRampToValueAtTime(slideTo, ac.currentTime + dur);
    g.gain.setValueAtTime(vol || 0.08, ac.currentTime);
    g.gain.exponentialRampToValueAtTime(0.0001, ac.currentTime + dur);
    o.connect(g);
    g.connect(ac.destination);
    o.start();
    o.stop(ac.currentTime + dur + 0.02);
  }
  function sfx(name, arg) {
    if (name === "eat") blip(520, 0.09, "square", 0.06, 940);
    else if (name === "brick") blip(420 + (5 - (arg || 0)) * 45, 0.07, "triangle", 0.07, 620);
    else if (name === "paddle") blip(230, 0.06, "square", 0.08, 330);
    else if (name === "wall") blip(170, 0.045, "square", 0.05);
    else if (name === "lost") blip(420, 0.35, "sawtooth", 0.09, 70);
    else if (name === "seam") { blip(440, 0.08, "square", 0.07); setTimeout(function () { blip(550, 0.08, "square", 0.07); }, 90); setTimeout(function () { blip(660, 0.12, "square", 0.07); }, 180); }
    else if (name === "line") { blip(620, 0.07, "square", 0.08); setTimeout(function () { blip(830, 0.1, "square", 0.08); }, 80); }
    else if (name === "whack") blip(180, 0.07, "square", 0.09, 60);
    else if (name === "rally") blip(500, 0.04, "square", 0.05, 700);
    else if (name === "shoot") blip(900, 0.05, "square", 0.045, 240);
    else if (name === "kill") blip(300, 0.09, "square", 0.07, 80);
    else if (name === "tick") blip([150, 134, 120, 112][arg || 0] || 150, 0.06, "square", 0.03);
    else if (name === "over") blip(320, 0.45, "sawtooth", 0.09, 55);
  }

  function dispatch(o) {
    window.dispatchEvent(new CustomEvent("serpent-arcade", { detail: { open: o } }));
  }

  // ---------- score persistence ----------
  function loadHi(g) {
    return Number(localStorage.getItem(g.hiKey) || 0);
  }

  function submitScore(g, s) {
    if (!window.SERPENT_GAME || s <= 0) return;
    window.serpentTrack && window.serpentTrack("arcade_score_submitted", { game: g.id, score: s });
    Promise.resolve(window.SERPENT_GAME.submitArcadeScore(g.id, s))
      .then(function (res) {
        if (res && res.ok === false) {
          // Score rejected server-side (RLS/grant/table issue): make it
          // visible in analytics + console instead of failing silently.
          window.serpentTrack && window.serpentTrack("arcade_score_rejected", { game: g.id, score: s, error: String(res.error || "").slice(0, 120) });
          console.warn("SERPENT ARCADE: score rejected:", res.error);
        }
        refreshTop();
      })
      .catch(function () { /* offline is fine, Agent */ });
  }

  // ---------- picker ----------
  function buildPicker() {
    var list = overlay.querySelector("#arc-gamelist");
    list.innerHTML = "";
    GAMES.forEach(function (g, i) {
      var row = document.createElement("button");
      row.className = "arc-game" + (i === sel ? " sel" : "");
      row.type = "button";
      row.innerHTML =
        '<span class="ag-exe">' + (i + 1) + " · " + g.exe + "</span>" +
        '<span class="ag-blurb">' + g.blurb + "</span>" +
        '<span class="ag-hi">HI ' + loadHi(g) + "</span>";
      row.onclick = function () { launch(i); };
      list.appendChild(row);
    });
    refreshTop();
  }

  function refreshTop() {
    var list = overlay.querySelector("#arc-toplist");
    if (!list) return;
    var g = GAMES[sel];
    list.innerHTML = "<li>…</li>";
    if (!window.SERPENT_GAME) { list.innerHTML = "<li>SCORES UNAVAILABLE IN DEV MODE</li>"; return; }
    Promise.resolve(window.SERPENT_GAME.getArcadeScores(g.id))
      .then(function (rows) {
        // best score per agent (view rows may repeat codenames)
        var best = {};
        (rows || []).forEach(function (r) {
          var n = r.codename || "???";
          if (!best[n] || r.score > best[n]) best[n] = r.score;
        });
        var flat = Object.keys(best)
          .map(function (n) { return { name: n, score: best[n] }; })
          .sort(function (a, b) { return b.score - a.score; })
          .slice(0, 10);
        if (!flat.length) { list.innerHTML = "<li>NO SCORES ON FILE</li>"; return; }
        list.innerHTML = flat
          .map(function (r, i) {
            return "<li><span class=\"tl-rank\">" + (i + 1) + ".</span><span class=\"tl-name\">" + escapeHtml(r.name) + "</span><span class=\"tl-score\">" + r.score + "</span></li>";
          })
          .join("");
      })
      .catch(function () {
        list.innerHTML = "<li>SCORE VAULT OFFLINE</li>";
      });
  }

  function escapeHtml(s) {
    return String(s).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
  }

  // ============================================================
  // SNAKELOR.EXE — snake
  // ============================================================
  var SNAKE = {
    cols: 20,
    rows: 16,
    cell: 16,
    baseMs: 220,
    minMs: 70,
    body: [],
    dir: { x: 1, y: 0 },
    pendingDir: { x: 1, y: 0 },
    food: { x: 0, y: 0 },
    tickMs: 150,
    acc: 0,

    reset: function () {
      this.body = [{ x: 6, y: 8 }, { x: 5, y: 8 }, { x: 4, y: 8 }];
      this.dir = { x: 1, y: 0 };
      this.pendingDir = { x: 1, y: 0 };
      this.tickMs = this.baseMs;
      this.acc = 0;
      this.placeFood();
    },
    placeFood: function () {
      var fx = 0, fy = 0;
      do {
        fx = Math.floor(Math.random() * this.cols);
        fy = Math.floor(Math.random() * this.rows);
      } while (this.body.some(function (s) { return s.x === fx && s.y === fy; }));
      this.food = { x: fx, y: fy };
    },
    step: function (dt, api) {
      this.acc += dt * 1000;
      while (this.acc >= this.tickMs) {
        this.acc -= this.tickMs;
        this.dir = this.pendingDir;
        var head = { x: this.body[0].x + this.dir.x, y: this.body[0].y + this.dir.y };
        var hitWall = head.x < 0 || head.y < 0 || head.x >= this.cols || head.y >= this.rows;
        var hitSelf = this.body.some(function (s) { return s.x === head.x && s.y === head.y; });
        if (hitWall || hitSelf) { api.gameOver(); return; }
        this.body.unshift(head);
        if (head.x === this.food.x && head.y === this.food.y) {
          sfx("eat");
          api.addScore(10);
          this.tickMs = Math.max(this.minMs, this.baseMs - Math.floor(api.score() / 10) * 6);
          this.placeFood();
        } else {
          this.body.pop();
        }
      }
    },
    onKey: function (kk) {
      var nd = null;
      if (kk === "arrowup" || kk === "w") nd = { x: 0, y: -1 };
      else if (kk === "arrowdown" || kk === "s") nd = { x: 0, y: 1 };
      else if (kk === "arrowleft" || kk === "a") nd = { x: -1, y: 0 };
      else if (kk === "arrowright" || kk === "d") nd = { x: 1, y: 0 };
      if (nd && running && (nd.x !== -this.dir.x || nd.y !== -this.dir.y)) this.pendingDir = nd;
    },
    draw: function () {
      var c = this.cell;
      ctx.fillStyle = "#04120b";
      ctx.fillRect(0, 0, W, H);
      ctx.fillStyle = "rgba(120,255,180,0.04)";
      for (var x = 0; x < this.cols; x++)
        for (var y = 0; y < this.rows; y++)
          if ((x + y) % 2 === 0) ctx.fillRect(x * c, y * c, c, c);
      ctx.fillStyle = "#ff4040";
      ctx.beginPath();
      ctx.arc(this.food.x * c + c / 2, this.food.y * c + c / 2, c / 2 - 3, 0, Math.PI * 2);
      ctx.fill();
      var self = this;
      this.body.forEach(function (s, i) {
        ctx.fillStyle = i === 0 ? "#7dff7d" : i % 2 === 0 ? "#3fbf3f" : "#2f9f2f";
        ctx.fillRect(s.x * c + 1, s.y * c + 1, c - 2, c - 2);
      });
    },
    help: "SNAKELOR.EXE\n\nArrow keys or WASD to steer. Eat the serpent eggs.\nDo not eat yourself. SERPENT is family.\n\nEsc backs out. (Gary has the record. Gary says.)",
  };

  // ============================================================
  // XENORIUM.EXE — breakout (mine the Xenorium-279 bricks)
  // ============================================================
  var XENO = {
    rows: 6,
    cols: 10,
    brickW: 30,
    brickH: 12,
    gap: 2,
    top: 40,
    colors: ["#b14aed", "#8a2be2", "#6a5acd", "#4b9fe0", "#20b2aa", "#2f9f2f"],
    padW: 48,
    padH: 8,
    padY: 232,
    ballR: 4,
    baseSpeed: 130,

    bricks: [],
    padX: 136,
    ball: null,
    lives: 3,
    wave: 1,
    speed: 130,

    reset: function () {
      this.padX = (W - this.padW) / 2;
      this.lives = 3;
      this.wave = 1;
      this.buildBricks();
      this.holdBall();
    },
    buildBricks: function () {
      this.bricks = [];
      for (var r = 0; r < this.rows; r++)
        for (var c = 0; c < this.cols; c++)
          this.bricks.push({ x: 10 + c * (this.brickW + this.gap), y: this.top + r * (this.brickH + this.gap), r: r, alive: true });
    },
    holdBall: function () {
      this.ball = { x: this.padX + this.padW / 2, y: this.padY - this.ballR - 1, vx: 0, vy: 0, held: true };
    },
    launch: function () {
      if (!this.ball.held) return;
      this.speed = this.baseSpeed + (this.wave - 1) * 15;
      var ang = (-Math.PI / 2) + (Math.random() - 0.5) * 0.8;
      this.ball.vx = Math.cos(ang) * this.speed;
      this.ball.vy = Math.sin(ang) * this.speed;
      this.ball.held = false;
    },
    step: function (dt, api) {
      // paddle: arrows / A D held
      var pv = 220 * dt;
      if (keysDown["arrowleft"] || keysDown["a"]) this.padX -= pv;
      if (keysDown["arrowright"] || keysDown["d"]) this.padX += pv;
      if (this.padX < 0) this.padX = 0;
      if (this.padX > W - this.padW) this.padX = W - this.padW;
      if (this.ball.held) {
        this.ball.x = this.padX + this.padW / 2;
        this.ball.y = this.padY - this.ballR - 1;
        return;
      }
      var b = this.ball;
      var steps = Math.max(1, Math.ceil((Math.hypot(b.vx, b.vy) * dt) / 4));
      var sdt = dt / steps;
      for (var s = 0; s < steps; s++) {
        b.x += b.vx * sdt;
        b.y += b.vy * sdt;
        if (b.x < this.ballR) { b.x = this.ballR; b.vx = Math.abs(b.vx); sfx("wall"); }
        if (b.x > W - this.ballR) { b.x = W - this.ballR; b.vx = -Math.abs(b.vx); sfx("wall"); }
        if (b.y < this.ballR) { b.y = this.ballR; b.vy = Math.abs(b.vy); sfx("wall"); }
        // paddle bounce: angle depends on where it lands
        if (b.vy > 0 && b.y >= this.padY - this.ballR && b.y <= this.padY + this.padH && b.x > this.padX - this.ballR && b.x < this.padX + this.padW + this.ballR) {
          b.y = this.padY - this.ballR;
          var rel = ((b.x - this.padX) / this.padW - 0.5) * 2; // -1..1
          var a = -Math.PI / 2 + rel * (Math.PI / 3);
          var sp = Math.hypot(b.vx, b.vy) * 1.02;
          b.vx = Math.cos(a) * sp;
          b.vy = Math.sin(a) * sp;
          sfx("paddle");
        }
        // bricks
        for (var i = 0; i < this.bricks.length; i++) {
          var br = this.bricks[i];
          if (!br.alive) continue;
          if (b.x > br.x - this.ballR && b.x < br.x + this.brickW + this.ballR && b.y > br.y - this.ballR && b.y < br.y + this.brickH + this.ballR) {
            br.alive = false;
            sfx("brick", br.r);
            api.addScore(10);
            // bounce axis: compare penetration depths
            var dx = Math.min(Math.abs(b.x - br.x), Math.abs(b.x - (br.x + this.brickW)));
            var dy = Math.min(Math.abs(b.y - br.y), Math.abs(b.y - (br.y + this.brickH)));
            if (dx < dy) b.vx = -b.vx; else b.vy = -b.vy;
            break;
          }
        }
        // dropped the core
        if (b.y > H + this.ballR) {
          this.lives--;
          if (this.lives <= 0) { api.gameOver(); return; }
          sfx("lost");
          this.holdBall();
          api.setState("CORE LOST — " + this.lives + " LEFT. ENTER TO LAUNCH");
          return;
        }
      }
      // wave cleared
      if (this.bricks.every(function (br) { return !br.alive; })) {
        this.wave++;
        sfx("seam");
        this.buildBricks();
        this.holdBall();
        api.setState("SEAM " + this.wave + " — ENTER TO LAUNCH");
      }
    },
    onKey: function (kk) {
      if (kk === "enter") this.launch();
    },
    draw: function () {
      ctx.fillStyle = "#0a0212";
      ctx.fillRect(0, 0, W, H);
      var self = this;
      this.bricks.forEach(function (br) {
        if (!br.alive) return;
        ctx.fillStyle = self.colors[br.r % self.colors.length];
        ctx.fillRect(br.x, br.y, self.brickW, self.brickH);
        ctx.fillStyle = "rgba(255,255,255,0.25)";
        ctx.fillRect(br.x, br.y, self.brickW, 2);
      });
      ctx.fillStyle = "#7dff7d";
      ctx.fillRect(this.padX, this.padY, this.padW, this.padH);
      ctx.fillStyle = "#fff";
      ctx.beginPath();
      ctx.arc(this.ball.x, this.ball.y, this.ballR, 0, Math.PI * 2);
      ctx.fill();
      // lives as small cores in the corner
      for (var l = 0; l < this.lives; l++) {
        ctx.beginPath();
        ctx.arc(8 + l * 12, H - 8, 3, 0, Math.PI * 2);
        ctx.fill();
      }
    },
    help: "XENORIUM.EXE\n\nArrow keys or A/D to move the mining rig. Enter launches the probe core.\nMine every Xenorium-279 brick. The Order of Hades must not get it first.\n\nClearing a seam starts a fresh one, faster. Three cores per agent.",
  };

  // ============================================================
  // INVADERS.EXE — space invaders (the swarm did not file Form 88-I)
  // ============================================================
  var SPR_A = [
    "00100000100",
    "00010001000",
    "00111111100",
    "01101110110",
    "11111111111",
    "10111111101",
    "10100000101",
    "00011011000",
  ];
  var SPR_B = [
    "00100000100",
    "10010001001",
    "10111111101",
    "11101110111",
    "11111111111",
    "01111111110",
    "00100000100",
    "01000000010",
  ];
  var INVADERS = {
    cols: 9,
    rows: 4,
    cellW: 18,
    cellH: 14,
    sprW: 11,
    sprH: 8,
    gridX: 0,
    gridY: 0,
    dir: 1,
    baseMs: 560,
    minMs: 70,
    moveMs: 560,
    acc: 0,
    frame: 0,
    moveCount: 0,
    colors: ["#ff5a5a", "#ffb14d", "#ffe14d", "#8ad14d"],
    shipW: 22,
    shipH: 10,
    shipY: 238,
    shipX: 0,
    shot: null,
    bombs: [],
    bombMs: 1000,
    bombAcc: 0,
    lives: 3,
    wave: 1,
    cooldown: 0,

    reset: function () {
      this.lives = 3;
      this.wave = 1;
      this.startWave();
    },
    startWave: function () {
      this.alive = [];
      for (var r = 0; r < this.rows; r++)
        for (var c = 0; c < this.cols; c++)
          this.alive.push({ c: c, r: r, alive: true });
      this.gridX = 24;
      this.gridY = 36;
      this.dir = 1;
      this.baseMs = Math.max(220, 560 - (this.wave - 1) * 60);
      this.moveMs = this.baseMs;
      this.acc = 0;
      this.bombAcc = 0;
      this.moveCount = 0;
      this.frame = 0;
      this.shot = null;
      this.bombs = [];
      this.cooldown = 0;
      this.shipX = (W - this.shipW) / 2;
    },
    invRect: function (inv) {
      return {
        x: this.gridX + inv.c * this.cellW,
        y: this.gridY + inv.r * this.cellH,
        w: this.sprW,
        h: this.sprH,
      };
    },
    step: function (dt, api) {
      // ship movement: arrows / A D held
      var pv = 180 * dt;
      if (keysDown["arrowleft"] || keysDown["a"]) this.shipX -= pv;
      if (keysDown["arrowright"] || keysDown["d"]) this.shipX += pv;
      if (this.shipX < 4) this.shipX = 4;
      if (this.shipX > W - this.shipW - 4) this.shipX = W - this.shipW - 4;
      if (this.cooldown > 0) this.cooldown -= dt;

      // swarm march (classic tick-move, faster as it thins)
      var living = this.alive.filter(function (i) { return i.alive; });
      this.moveMs = Math.max(this.minMs, this.baseMs * (living.length / (this.cols * this.rows)));
      this.acc += dt * 1000;
      while (this.acc >= this.moveMs) {
        this.acc -= this.moveMs;
        var minC = 99, maxC = -1;
        living.forEach(function (i) { minC = Math.min(minC, i.c); maxC = Math.max(maxC, i.c); });
        if (maxC < 0) break;
        var leftPx = this.gridX + minC * this.cellW;
        var rightPx = this.gridX + maxC * this.cellW + this.sprW;
        if ((this.dir > 0 && rightPx >= W - 6) || (this.dir < 0 && leftPx <= 6)) {
          this.dir = -this.dir;
          this.gridY += 10;
        } else {
          this.gridX += this.dir * 8;
        }
        this.frame ^= 1;
        this.moveCount++;
        sfx("tick", this.moveCount % 4);
        living = this.alive.filter(function (i) { return i.alive; });
      }

      // swarm reached the ground installation
      var bottom = this.gridY + (this.rows - 1) * this.cellH + this.sprH;
      if (living.length && bottom >= this.shipY - 2) { api.gameOver(); return; }

      // player shot
      if (this.shot) {
        this.shot.y -= 300 * dt;
        if (this.shot.y < 6) { this.shot = null; }
        else {
          for (var i = 0; i < this.alive.length; i++) {
            var inv = this.alive[i];
            if (!inv.alive) continue;
            var rc = this.invRect(inv);
            if (this.shot.x >= rc.x - 1 && this.shot.x <= rc.x + rc.w + 1 && this.shot.y <= rc.y + rc.h && this.shot.y >= rc.y - 4) {
              inv.alive = false;
              this.shot = null;
              sfx("kill");
              api.addScore((this.rows - inv.r) * 10);
              break;
            }
          }
        }
      }

      // swarm bombs
      this.bombAcc += dt * 1000;
      var bombRate = Math.max(320, this.bombMs - (this.wave - 1) * 90);
      if (living.length && this.bombAcc >= bombRate && this.bombs.length < 2 + this.wave) {
        this.bombAcc = 0;
        var shooters = {};
        living.forEach(function (inv) {
          if (!shooters[inv.c] || inv.r > shooters[inv.c].r) shooters[inv.c] = inv;
        });
        var colKeys = Object.keys(shooters);
        var pick = shooters[colKeys[Math.floor(Math.random() * colKeys.length)]];
        var prc = this.invRect(pick);
        this.bombs.push({ x: prc.x + this.sprW / 2, y: prc.y + this.sprH });
      }
      var shipBox = { x: this.shipX, y: this.shipY, w: this.shipW, h: this.shipH };
      for (var b = this.bombs.length - 1; b >= 0; b--) {
        var bo = this.bombs[b];
        bo.y += (150 + this.wave * 12) * dt;
        if (bo.y > H - 4) { this.bombs.splice(b, 1); continue; }
        if (bo.x >= shipBox.x - 1 && bo.x <= shipBox.x + shipBox.w + 1 && bo.y + 6 >= shipBox.y && bo.y <= shipBox.y + shipBox.h) {
          this.bombs.length = 0;
          this.lives--;
          if (this.lives <= 0) { api.gameOver(); return; }
          sfx("lost");
          api.setState("AGENT DOWN — " + this.lives + " LEFT");
          return;
        }
      }

      // wave cleared
      if (!this.alive.some(function (i2) { return i2.alive; })) {
        this.wave++;
        sfx("seam");
        this.startWave();
        api.setState("WAVE " + this.wave + " — THE SWARM RE-GROUPS");
      }
    },
    onKey: function (kk) {
      if (kk === " " || kk === "arrowup" || kk === "w") {
        if (!this.shot && this.cooldown <= 0) {
          this.shot = { x: this.shipX + this.shipW / 2, y: this.shipY - 2 };
          this.cooldown = 0.3;
          sfx("shoot");
        }
      }
    },
    draw: function () {
      ctx.fillStyle = "#020208";
      ctx.fillRect(0, 0, W, H);
      ctx.fillStyle = "#334";
      for (var st = 0; st < 40; st++) {
        var sx = (st * 89) % W;
        var sy = (st * 137) % (this.shipY - 10);
        ctx.fillRect(sx, sy, 1, 1);
      }
      ctx.fillStyle = "#2f9f2f";
      ctx.fillRect(0, this.shipY + this.shipH + 4, W, 1);
      var spr = this.frame ? SPR_B : SPR_A;
      var self = this;
      this.alive.forEach(function (inv) {
        if (!inv.alive) return;
        var rc = self.invRect(inv);
        ctx.fillStyle = self.colors[inv.r % self.colors.length];
        for (var y = 0; y < self.sprH; y++)
          for (var x = 0; x < self.sprW; x++)
            if (spr[y][x] === "1") ctx.fillRect(rc.x + x, rc.y + y, 1, 1);
      });
      ctx.fillStyle = "#7dff7d";
      ctx.fillRect(this.shipX, this.shipY + 3, this.shipW, this.shipH - 3);
      ctx.fillRect(this.shipX + this.shipW / 2 - 2, this.shipY, 4, 4);
      if (this.shot) { ctx.fillStyle = "#fff"; ctx.fillRect(this.shot.x - 1, this.shot.y - 6, 2, 6); }
      ctx.fillStyle = "#ff5a5a";
      this.bombs.forEach(function (bo) { ctx.fillRect(bo.x - 1, bo.y, 2, 6); });
      for (var l = 0; l < this.lives; l++) {
        ctx.fillStyle = "#7dff7d";
        ctx.fillRect(8 + l * 16, H - 8, 10, 4);
      }
    },
    help: "INVADERS.EXE\n\nArrow keys or A/D to move. Space (or Up/W) fires.\nThe swarm has not filed Form 88-I (Notice of Intent to Invade).\nHQ legal advises: shoot first, file later.\n\nEsc backs out. Gary claims the high score is classified.",
  };

  // ============================================================
  // PAPERWORK.EXE — tetris (file the forms, agent)
  // ============================================================
  var PAPER_SHAPES = {
    I: { c: "#5ad0ff", r: [[[0, 1], [1, 1], [2, 1], [3, 1]], [[2, 0], [2, 1], [2, 2], [2, 3]]] },
    O: { c: "#ffe14d", r: [[[1, 0], [2, 0], [1, 1], [2, 1]]] },
    T: { c: "#b14aed", r: [[[0, 1], [1, 1], [2, 1], [1, 0]], [[1, 0], [1, 1], [1, 2], [2, 1]], [[0, 1], [1, 1], [2, 1], [1, 2]], [[1, 0], [1, 1], [1, 2], [0, 1]]] },
    S: { c: "#3fbf3f", r: [[[1, 0], [2, 0], [0, 1], [1, 1]], [[1, 0], [1, 1], [2, 1], [2, 2]]] },
    Z: { c: "#ff5a5a", r: [[[0, 0], [1, 0], [1, 1], [2, 1]], [[2, 0], [1, 1], [2, 1], [1, 2]]] },
    J: { c: "#4b9fe0", r: [[[0, 0], [0, 1], [1, 1], [2, 1]], [[1, 0], [2, 0], [1, 1], [1, 2]]] },
    L: { c: "#ffb14d", r: [[[2, 0], [0, 1], [1, 1], [2, 1]], [[1, 0], [1, 1], [1, 2], [2, 2]]] },
  };
  var PAPER_KEYS = ["I", "O", "T", "S", "Z", "J", "L"];
  var PAPERWORK = {
    cols: 10,
    rows: 18,
    cell: 12,
    offX: 30,
    offY: 26,
    grid: [],
    cur: null,
    next: null,
    bag: [],
    lines: 0,
    gravMs: 800,
    acc: 0,

    reset: function () {
      this.grid = [];
      for (var r = 0; r < this.rows; r++) this.grid.push(new Array(this.cols).fill(null));
      this.bag = [];
      this.lines = 0;
      this.gravMs = 800;
      this.acc = 0;
      this.next = this.pull();
      this.spawn();
    },
    pull: function () {
      if (!this.bag.length) {
        this.bag = PAPER_KEYS.slice();
        for (var i = this.bag.length - 1; i > 0; i--) {
          var j = Math.floor(Math.random() * (i + 1));
          var t = this.bag[i]; this.bag[i] = this.bag[j]; this.bag[j] = t;
        }
      }
      return this.bag.pop();
    },
    spawn: function () {
      var k = this.next;
      this.next = this.pull();
      this.cur = { k: k, rot: 0, x: 3, y: 0 };
      if (this.hit(this.cells(), 3, 0)) this.dead = true;
    },
    cells: function () {
      return PAPER_SHAPES[this.cur.k].r[this.cur.rot % PAPER_SHAPES[this.cur.k].r.length];
    },
    hit: function (cells, px, py) {
      var self = this;
      for (var i = 0; i < cells.length; i++) {
        var cx = px + cells[i][0], cy = py + cells[i][1];
        if (cx < 0 || cx >= this.cols || cy >= this.rows) return true;
        if (cy >= 0 && self.grid[cy][cx]) return true;
      }
      return false;
    },
    lockPiece: function (api) {
      var cells = this.cells();
      var col = PAPER_SHAPES[this.cur.k].c;
      var self = this;
      cells.forEach(function (cc) {
        var cx = self.cur.x + cc[0], cy = self.cur.y + cc[1];
        if (cy >= 0) self.grid[cy][cx] = col;
      });
      // clear full rows
      var cleared = 0;
      for (var r = this.rows - 1; r >= 0; r--) {
        if (this.grid[r].every(function (v) { return v; })) {
          this.grid.splice(r, 1);
          this.grid.unshift(new Array(this.cols).fill(null));
          cleared++;
          r++;
        }
      }
      if (cleared) {
        this.lines += cleared;
        sfx("line");
        api.addScore([0, 40, 100, 300, 1200][cleared] || 1200);
        this.gravMs = Math.max(110, 800 - this.lines * 18);
      }
      this.spawn();
      if (this.dead) api.gameOver();
    },
    step: function (dt, api) {
      if (this.dead) return;
      // held soft-drop
      var g = (keysDown["arrowdown"] || keysDown["s"]) ? 55 : this.gravMs;
      this.acc += dt * 1000;
      while (this.acc >= g) {
        this.acc -= g;
        if (!this.hit(this.cells(), this.cur.x, this.cur.y + 1)) {
          this.cur.y++;
        } else {
          this.lockPiece(api);
          if (this.dead) return;
        }
      }
    },
    onKey: function (kk, api) {
      if (this.dead || !this.cur) return;
      if (kk === "arrowleft" || kk === "a") {
        if (!this.hit(this.cells(), this.cur.x - 1, this.cur.y)) this.cur.x--;
      } else if (kk === "arrowright" || kk === "d") {
        if (!this.hit(this.cells(), this.cur.x + 1, this.cur.y)) this.cur.x++;
      } else if (kk === "arrowup" || kk === "w") {
        var nr = (this.cur.rot + 1) % PAPER_SHAPES[this.cur.k].r.length;
        var oldRot = this.cur.rot;
        this.cur.rot = nr;
        if (this.hit(this.cells(), this.cur.x, this.cur.y)) {
          // try wall kicks
          if (!this.hit(this.cells(), this.cur.x - 1, this.cur.y)) this.cur.x--;
          else if (!this.hit(this.cells(), this.cur.x + 1, this.cur.y)) this.cur.x++;
          else this.cur.rot = oldRot;
        }
        if (this.cur.rot === oldRot) return;
        sfx("paddle");
      } else if (kk === " ") {
        while (!this.hit(this.cells(), this.cur.x, this.cur.y + 1)) this.cur.y++;
        this.lockPiece(api);
      }
    },
    drawCell: function (x, y, col) {
      ctx.fillStyle = col;
      ctx.fillRect(x, y, this.cell - 1, this.cell - 1);
      ctx.fillStyle = "rgba(255,255,255,0.25)";
      ctx.fillRect(x, y, this.cell - 1, 2);
    },
    draw: function () {
      ctx.fillStyle = "#0a0a10";
      ctx.fillRect(0, 0, W, H);
      // frame
      ctx.fillStyle = "#333";
      ctx.fillRect(this.offX - 3, this.offY - 3, this.cols * this.cell + 6, this.rows * this.cell + 6);
      ctx.fillStyle = "#101018";
      ctx.fillRect(this.offX, this.offY, this.cols * this.cell, this.rows * this.cell);
      var self = this;
      for (var r = 0; r < this.rows; r++)
        for (var c = 0; c < this.cols; c++)
          if (this.grid[r][c]) this.drawCell(this.offX + c * this.cell, this.offY + r * this.cell, this.grid[r][c]);
      if (this.cur) {
        var col = PAPER_SHAPES[this.cur.k].c;
        this.cells().forEach(function (cc) {
          var cy = self.cur.y + cc[1];
          if (cy >= 0) self.drawCell(self.offX + (self.cur.x + cc[0]) * self.cell, self.offY + cy * self.cell, col);
        });
      }
      // side panel: next form + lines
      ctx.fillStyle = "#7dff7d";
      ctx.font = "8px monospace";
      ctx.fillText("NEXT", this.offX + this.cols * this.cell + 16, this.offY + 8);
      ctx.fillText("FORMS", this.offX + this.cols * this.cell + 16, this.offY + 76);
      ctx.fillText(String(this.lines), this.offX + this.cols * this.cell + 16, this.offY + 88);
      if (this.next) {
        var ncol = PAPER_SHAPES[this.next].c;
        var ncells = PAPER_SHAPES[this.next].r[0];
        var nx = this.offX + this.cols * this.cell + 18, ny = this.offY + 22;
        ncells.forEach(function (cc) {
          ctx.fillStyle = ncol;
          ctx.fillRect(nx + cc[0] * 10, ny + cc[1] * 10, 9, 9);
        });
      }
    },
    help: "PAPERWORK.EXE\n\nArrows or A/D to slide a form. Up/W rotates. Space files it instantly.\nDown/S holds the form in the intake tray.\nComplete rows are archived. Gaps in the archive are noted\nby Compliance and Compliance never forgets.\n\nEsc backs out.",
  };

  // ============================================================
  // PONG.EXE — pong vs Agent Gary
  // ============================================================
  var PONG = {
    padW: 6,
    padH: 40,
    pX: 16,
    aX: 0,
    pY: 108,
    aY: 108,
    ball: null,
    baseSpeed: 150,
    aiPts: 0,
    mePts: 0,
    target: 7,
    aiSpeed: 130,

    reset: function () {
      this.pY = (H - this.padH) / 2;
      this.aY = (H - this.padH) / 2;
      this.aX = W - 16 - this.padW;
      this.aiPts = 0;
      this.mePts = 0;
      this.aiSpeed = 130;
      this.serve(1);
    },
    serve: function (dir) {
      var ang = (Math.random() - 0.5) * 0.9;
      this.ball = {
        x: W / 2, y: H / 2,
        vx: Math.cos(ang) * this.baseSpeed * dir,
        vy: Math.sin(ang) * this.baseSpeed,
      };
    },
    step: function (dt, api) {
      var pv = 200 * dt;
      if (keysDown["arrowup"] || keysDown["w"]) this.pY -= pv;
      if (keysDown["arrowdown"] || keysDown["s"]) this.pY += pv;
      if (this.pY < 0) this.pY = 0;
      if (this.pY > H - this.padH) this.pY = H - this.padH;
      // Agent Gary: hunts the ball, with exactly enough effort
      var aim = this.ball.vx > 0 ? this.ball.y - this.aY - this.padH / 2 : H / 2 - this.aY - this.padH / 2;
      if (Math.abs(aim) > 6) {
        this.aY += Math.max(-this.aiSpeed * dt, Math.min(this.aiSpeed * dt, aim));
      }
      if (this.aY < 0) this.aY = 0;
      if (this.aY > H - this.padH) this.aY = H - this.padH;

      var b = this.ball;
      var steps = Math.max(1, Math.ceil((Math.hypot(b.vx, b.vy) * dt) / 4));
      var sdt = dt / steps;
      for (var i = 0; i < steps; i++) {
        b.x += b.vx * sdt;
        b.y += b.vy * sdt;
        if (b.y < 4) { b.y = 4; b.vy = Math.abs(b.vy); sfx("wall"); }
        if (b.y > H - 4) { b.y = H - 4; b.vy = -Math.abs(b.vy); sfx("wall"); }
        // player paddle
        if (b.vx < 0 && b.x - 4 <= this.pX + this.padW && b.x - 4 >= this.pX && b.y > this.pY - 4 && b.y < this.pY + this.padH + 4) {
          b.x = this.pX + this.padW + 4;
          this.bounce(b, this.pY);
        }
        // Gary paddle
        if (b.vx > 0 && b.x + 4 >= this.aX && b.x + 4 <= this.aX + this.padW + 4 && b.y > this.aY - 4 && b.y < this.aY + this.padH + 4) {
          b.x = this.aX - 4;
          this.bounce(b, this.aY);
        }
      }
      if (b.x < -10) {
        this.aiPts++;
        sfx("lost");
        if (this.aiPts >= this.target) { api.gameOver(); return; }
        api.setState("GARY SCORES — " + this.mePts + " : " + this.aiPts);
        this.serve(1);
        return;
      }
      if (b.x > W + 10) {
        this.mePts++;
        this.aiSpeed += 10;
        api.addScore(100);
        sfx("seam");
        if (this.mePts >= this.target) {
          // Gary demands a rematch
          this.aiSpeed = Math.min(300, this.aiSpeed + 25);
          api.setState("MATCH WON — GARY DEMANDS A REMATCH (HIS SPEED INCREASES)");
          this.mePts = 0;
          this.aiPts = 0;
        }
        this.serve(-1);
      }
    },
    bounce: function (b, padY) {
      var rel = ((b.y - padY) / this.padH - 0.5) * 2;
      var sp = Math.min(420, Math.hypot(b.vx, b.vy) * 1.04);
      var a = (b.vx < 0 ? 0 : Math.PI) + rel * (Math.PI / 4);
      b.vx = Math.cos(a) * sp;
      b.vy = Math.sin(a) * sp;
      sfx("rally");
    },
    onKey: function () {},
    draw: function () {
      ctx.fillStyle = "#040c04";
      ctx.fillRect(0, 0, W, H);
      ctx.fillStyle = "rgba(125,255,125,0.25)";
      for (var y = 0; y < H; y += 12) ctx.fillRect(W / 2 - 1, y, 2, 6);
      ctx.fillStyle = "#7dff7d";
      ctx.fillRect(this.pX, this.pY, this.padW, this.padH);
      ctx.fillStyle = "#ff5a5a";
      ctx.fillRect(this.aX, this.aY, this.padW, this.padH);
      ctx.fillStyle = "#fff";
      ctx.fillRect(this.ball.x - 3, this.ball.y - 3, 6, 6);
      ctx.fillStyle = "#7dff7d";
      ctx.font = "10px monospace";
      ctx.fillText(String(this.mePts), W / 2 - 30, 14);
      ctx.fillStyle = "#ff5a5a";
      ctx.fillText(String(this.aiPts), W / 2 + 22, 14);
      ctx.fillStyle = "#556";
      ctx.font = "7px monospace";
      ctx.fillText("YOU", 16, H - 4);
      ctx.fillText("GARY", W - 38, H - 4);
    },
    help: "PONG.EXE\n\nArrows or W/S to move the paddle. First to 7 wins the match.\nAgent Gary has been informed that losing is a fireable offense,\nso he gets faster every match.\n\nEsc backs out.",
  };

  // ============================================================
  // MOLE.EXE — whack-a-mole (internal security training)
  // ============================================================
  var MOLE = {
    cols: 3,
    rows: 3,
    cx: [70, 160, 250],
    cy: [60, 130, 200],
    holes: [],
    spawnMs: 1000,
    spawnAcc: 0,
    upMs: 1100,
    timeLeft: 45,
    whacked: 0,
    escaped: 0,

    reset: function () {
      this.holes = [];
      for (var i = 0; i < 9; i++) this.holes.push(null);
      this.spawnMs = 1000;
      this.spawnAcc = 0;
      this.upMs = 1100;
      this.timeLeft = 45;
      this.whacked = 0;
      this.escaped = 0;
    },
    idx: function (n) { return n - 1; },
    step: function (dt, api) {
      this.timeLeft -= dt;
      if (this.timeLeft <= 0) { api.gameOver(); return; }
      // difficulty ramp
      var frac = 1 - this.timeLeft / 45;
      this.spawnMs = Math.max(360, 1000 - frac * 640);
      this.upMs = Math.max(520, 1100 - frac * 580);
      // pop-up timer
      this.spawnAcc += dt * 1000;
      if (this.spawnAcc >= this.spawnMs) {
        this.spawnAcc = 0;
        var free = [];
        for (var i = 0; i < 9; i++) if (!this.holes[i]) free.push(i);
        if (free.length) {
          var h = free[Math.floor(Math.random() * free.length)];
          this.holes[h] = { intern: Math.random() < 0.22, t: this.upMs };
        }
      }
      // retreats
      for (var j = 0; j < 9; j++) {
        var m = this.holes[j];
        if (!m) continue;
        m.t -= dt * 1000;
        if (m.t <= 0) {
          this.holes[j] = null;
          if (!m.intern) this.escaped++;
          if (this.escaped >= 10) { api.gameOver(); return; }
          api.setState("MOLES ESCAPED: " + this.escaped + "/10");
        }
      }
    },
    onKey: function (kk, api) {
      var n = parseInt(kk, 10);
      if (!n || n < 1 || n > 9) return;
      var m = this.holes[n - 1];
      if (m && !m.intern) {
        this.holes[n - 1] = null;
        this.whacked++;
        var bonus = m.t > this.upMs * 0.6 ? 10 : 20; // fast whack pays more
        api.addScore(bonus);
        sfx("whack");
      } else if (m && m.intern) {
        this.holes[n - 1] = null;
        // HR incident. -15, floor at 0.
        if (api.score() > 0) api.addScore(Math.min(15, api.score()) * -1);
        sfx("lost");
        api.setState("THAT WAS AN INTERN. HR HAS BEEN NOTIFIED.");
      } else {
        sfx("wall");
      }
    },
    draw: function () {
      ctx.fillStyle = "#140f08";
      ctx.fillRect(0, 0, W, H);
      ctx.fillStyle = "#2f9f2f";
      ctx.font = "7px monospace";
      for (var i = 0; i < 9; i++) {
        var col = i % 3, row = Math.floor(i / 3);
        var x = this.cx[col], y = this.cy[row];
        // hole
        ctx.fillStyle = "#050403";
        ctx.beginPath();
        ctx.ellipse(x, y + 12, 30, 11, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = "#2f9f2f";
        ctx.fillText(String(i + 1), x - 2, y + 34);
        var m = this.holes[i];
        if (m) {
          // rise proportional to remaining time (pop in/out)
          var up = Math.min(1, m.t / 200);
          var my = y + 6 - up * 18;
          if (m.intern) {
            ctx.fillStyle = "#4b9fe0";
            ctx.beginPath(); ctx.arc(x, my, 12, Math.PI, Math.PI * 2); ctx.fill();
            ctx.fillRect(x - 12, my, 24, 14);
            ctx.fillStyle = "#fff";
            ctx.fillRect(x - 6, my + 4, 3, 3);
            ctx.fillRect(x + 3, my + 4, 3, 3);
            ctx.fillStyle = "#ffe14d";
            ctx.fillRect(x - 8, my + 16, 16, 3); // intern lanyard. very legal.
          } else {
            ctx.fillStyle = "#8a5a2a";
            ctx.beginPath(); ctx.arc(x, my, 12, Math.PI, Math.PI * 2); ctx.fill();
            ctx.fillRect(x - 12, my, 24, 14);
            ctx.fillStyle = "#000";
            ctx.fillRect(x - 6, my + 4, 3, 3);
            ctx.fillRect(x + 3, my + 4, 3, 3);
            ctx.fillStyle = "#ffb14d"; // snout
            ctx.beginPath(); ctx.arc(x, my + 9, 4, 0, Math.PI * 2); ctx.fill();
          }
        }
      }
      // HUD
      ctx.fillStyle = "#7dff7d";
      ctx.font = "9px monospace";
      ctx.fillText("TIME " + Math.ceil(this.timeLeft), 10, H - 8);
      ctx.fillText("ESC " + this.escaped + "/10", W - 70, H - 8);
    },
    help: "MOLE.EXE\n\nKeys 1-9 (or a click/tap on the hole) whack it.\nBrown moles are moles (+10, +20 for speed-whacking).\nBlue lanyard ones are interns. Whacking an intern costs 15\nand generates an HR incident report.\n\n45 seconds per shift. Let 10 moles escape and the shift ends early.",
  };

  var IMPL = { snakelor: SNAKE, xenorium: XENO, invaders: INVADERS, paperwork: PAPERWORK, pong: PONG, mole: MOLE };

  // ---------- shared game flow ----------
  function api() {
    return {
      addScore: function (n) {
        score += n;
        scoreEl.textContent = String(score);
      },
      score: function () { return score; },
      setState: function (t) { stateEl.textContent = t; },
      gameOver: gameOver,
    };
  }

  function startRound() {
    score = 0;
    scoreEl.textContent = "0";
    IMPL[game.id].reset();
    window.serpentTrack && window.serpentTrack("arcade_game_started", { game: game.id });
    running = true;
    if (game.id === "xenorium") stateEl.textContent = "ENTER TO LAUNCH THE CORE";
    else stateEl.textContent = "GOOD LUCK, AGENT";
  }

  function gameOver() {
    running = false;
    sfx("over");
    window.serpentTrack && window.serpentTrack("arcade_game_over", { game: game.id, score: score });
    if (score > hi) {
      hi = score;
      localStorage.setItem(game.hiKey, String(hi));
      hiEl.textContent = String(hi);
    }
    submitScore(game, score);
    var goMsg = { snakelor: "SNAKELOR FEEDS", xenorium: "CORE EXHAUSTED", invaders: "SECTOR LOST", paperwork: "ARCHIVE COLLAPSED", pong: "GARY TAKES THE MATCH", mole: "SHIFT OVER" };
    stateEl.textContent = (goMsg[game.id] || "GAME OVER") + ". ENTER TO RETRY";
  }

  function loop(now) {
    if (!open || view !== "game") return;
    var dt = Math.min((now - lastFrame) / 1000, 0.1);
    lastFrame = now;
    if (running) IMPL[game.id].step(dt, api());
    IMPL[game.id].draw();
    raf = requestAnimationFrame(loop);
  }

  function showPicker() {
    view = "picker";
    game = null;
    running = false;
    gameEl.classList.add("hidden");
    pickerEl.classList.remove("hidden");
    buildPicker();
  }

  function launch(i) {
    game = GAMES[i];
    sel = i;
    hi = loadHi(game);
    hiEl.textContent = String(hi);
    view = "game";
    pickerEl.classList.add("hidden");
    gameEl.classList.remove("hidden");
    IMPL[game.id].reset();
    running = false;
    score = 0;
    scoreEl.textContent = "0";
    stateEl.textContent = "PRESS ENTER TO PLAY";
    lastFrame = performance.now();
    cancelAnimationFrame(raf);
    raf = requestAnimationFrame(loop);
  }

  function setOpen(o) {
    if (open === o) return;
    open = o;
    overlay.classList.toggle("hidden", !o);
    dispatch(o);
    if (o) window.serpentTrack && window.serpentTrack("arcade_opened");
    if (o) {
      showPicker();
    } else {
      running = false;
      cancelAnimationFrame(raf);
    }
  }

  // ---------- input ----------
  window.addEventListener("keydown", function (e) {
    if (!open) return;
    var kk = e.key.toLowerCase();
    if (["arrowup", "arrowdown", "arrowleft", "arrowright", " "].includes(kk)) e.preventDefault();
    if (e.target instanceof HTMLInputElement) return;
    keysDown[kk] = true;

    if (kk === "escape") {
      if (view === "game") showPicker();
      else setOpen(false);
      return;
    }
    if (view === "picker") {
      var n = parseInt(kk, 10);
      if (n >= 1 && n <= GAMES.length) { launch(n - 1); return; }
      if (kk === "arrowdown" || kk === "arrowright" || kk === "s" || kk === "d") { sel = Math.min(sel + 1, GAMES.length - 1); buildPicker(); return; }
      if (kk === "arrowup" || kk === "arrowleft" || kk === "w" || kk === "a") { sel = Math.max(sel - 1, 0); buildPicker(); return; }
      if (kk === "enter") { launch(sel); return; }
      return;
    }
    // game view
    if (kk === "enter") {
      if (!running) startRound();
      else IMPL[game.id].onKey(kk, api());
      return;
    }
    IMPL[game.id].onKey(kk, api());
  });

  window.addEventListener("keyup", function (e) {
    keysDown[e.key.toLowerCase()] = false;
  });

  // Mouse/touch whacking (MOLE.EXE): clicking a hole counts the same as
  // pressing its number key.
  canvas.addEventListener("pointerdown", function (e) {
    if (!open || view !== "game" || !game || game.id !== "mole" || !running) return;
    var r = canvas.getBoundingClientRect();
    var x = (e.clientX - r.left) * (W / r.width);
    var y = (e.clientY - r.top) * (H / r.height);
    var best = -1, bestD = 44 * 44; // generous hit radius around hole centers
    for (var i = 0; i < 9; i++) {
      var col = i % 3, row = Math.floor(i / 3);
      var dx = x - MOLE.cx[col], dy = y - (MOLE.cy[row] + 6);
      var d = dx * dx + dy * dy;
      if (d < bestD) { bestD = d; best = i; }
    }
    if (best >= 0) {
      e.preventDefault();
      MOLE.onKey(String(best + 1), api());
    }
  });

  overlay.querySelector("#arc-power").onclick = function () { setOpen(false); };
  var sndBtn = overlay.querySelector("#arc-snd");
  function renderSnd() { sndBtn.textContent = "SOUND: " + (soundOn ? "ON" : "OFF"); }
  sndBtn.onclick = function () {
    soundOn = !soundOn;
    localStorage.setItem("serpent_arcade_sound", soundOn ? "1" : "0");
    renderSnd();
    if (soundOn) blip(660, 0.08, "square", 0.07);
  };
  renderSnd();
  overlay.querySelector(".am-brand").onclick = function () { if (view === "game") showPicker(); };
  overlay.querySelector("#arc-deck .deck-brand").onclick = function () {
    alert(view === "game" && game ? IMPL[game.id].help
      : "SERPENT ARCADE\n\nPick a game with the mouse, number keys, or arrows + Enter.\nEsc backs out. High scores are filed to HQ if you are signed in.\n\nArcade scores are not anti-cheat protected. We know, Gary. We know.");
  };

  // Public API (main.ts opens any "arcade-machine*" hotspot through this).
  window.SNAKELOR = {
    open: function () { setOpen(true); },
    close: function () { setOpen(false); },
  };
})();
