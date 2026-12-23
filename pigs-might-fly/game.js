/* Pigs Might Fly. Plain JavaScript, no build step.
   The world is always 768 units high and 340 to 432 units wide, scaled to fit the screen. */
(function () {
  "use strict";

  // ---- Settings you might want to tweak ----
  // If you change SPEED, SPACING or FIRST_X, update the timing check in leaderboard-worker/worker.js too.
  var SPEED = 150;        // how fast the street moves, units per second
  var SPACING = 270;      // distance between one cup-and-pint pair and the next
  var FIRST_X = 520;      // where the first pair starts
  var GAP = 170;          // space between cup and pint. Bigger is easier
  var GRAVITY = 1500;
  var FLAP = -430;
  var MIN_MATS = 2, MAX_MATS = 22;   // beer mats under a pint
  var MEDALS = [[40, "gold"], [20, "silver"], [10, "bronze"]];

  // ---- Fixed sizes that match the artwork ----
  var H = 768, MIN_W = 340, MAX_W = 432;
  var PIG_X = 124, PIG_W = 84, PIG_H = 67.6;
  var CUP_W = 120, CUP_H = 163.5, PLINTH_H = 48;
  var PINT_W = 97.5, PINT_H = 142.5, MAT_H = 9, MAT_TILE = 72;
  var GROUND = 690;
  var STEP = 1 / 120;

  // name: [file, drawn width, drawn height]
  var ART = {
    sky: ["sky", 576, 768], clouds: ["clouds", 960, 176], wolds: ["wolds", 960, 160],
    houses: ["houses", 960, 320], walls: ["walls", 960, 54.4], pavement: ["pavement", 384, 89.6],
    up: ["pig-up", PIG_W, PIG_H], mid: ["pig-mid", PIG_W, PIG_H], down: ["pig-down", PIG_W, PIG_H], hit: ["pig-hit", PIG_W, PIG_H],
    cup: ["cup", CUP_W, CUP_H], plinth: ["plinth", CUP_W, PLINTH_H],
    pint: ["pint", PINT_W, PINT_H], mats: ["beermats", PINT_W, MAT_TILE]
  };

  var $ = function (id) { return document.getElementById(id); };
  var stage = $("stage"), canvas = $("game"), ctx = canvas.getContext("2d");
  var calm = window.matchMedia("(prefers-reduced-motion: reduce)");
  var W = MAX_W, px = 1, images = {}, sprites = {}, haze;

  var screen = "loading", boardFrom = "start", previous = 0, spare = 0, clock = 0, travel = 0;
  var pig, pairs, score, death;
  var best = Number(load("porkers-best")) || 0;

  function load(key) { try { return localStorage.getItem(key); } catch (e) { return null; } }
  function save(key, value) { try { localStorage.setItem(key, value); } catch (e) { /* private browsing */ } }

  function show(name) {
    screen = name;
    stage.dataset.screen = name;
  }

  // ---- Fitting the screen ----
  function resize() {
    var vw = document.documentElement.clientWidth, vh = window.innerHeight;
    W = Math.max(MIN_W, Math.min(MAX_W, H * vw / vh));
    var scale = Math.min(vh / H, vw / W);
    stage.style.width = W * scale + "px";
    stage.style.height = H * scale + "px";
    stage.style.setProperty("--u", scale + "px");
    stage.style.setProperty("--card", (26 * Math.min(1, W / 420)).toFixed(1));
    var density = Math.min(3, (window.devicePixelRatio || 1) * scale);
    canvas.width = Math.round(W * density);
    canvas.height = Math.round(H * density);
    if (density !== px || !sprites.sky) { px = density; drawSprites(); }
  }

  // Turn each SVG into a bitmap once, because redrawing SVGs every frame is slow on phones
  function drawSprites() {
    Object.keys(images).forEach(function (name) {
      var a = ART[name], c = document.createElement("canvas");
      c.width = Math.ceil(a[1] * px);
      c.height = Math.ceil(a[2] * px);
      c.getContext("2d").drawImage(images[name], 0, 0, c.width, c.height);
      sprites[name] = c;
    });
    haze = ctx.createLinearGradient(0, 328, 0, 440);
    haze.addColorStop(0, "rgba(207,230,242,0)");
    haze.addColorStop(1, "rgba(207,230,242,.26)");
  }

  var medalArt = new Image(); // fetched early so the first medal appears straight away
  medalArt.src = "img/medals.svg";

  function loadArt() {
    return Promise.all(Object.keys(ART).map(function (name) {
      return new Promise(function (resolve, reject) {
        var img = new Image();
        img.onload = function () { images[name] = img; resolve(); };
        img.onerror = reject;
        img.src = "img/" + ART[name][0] + ".svg";
      });
    }));
  }

  // ---- Playing ----
  function reset() {
    pig = { y: 330, v: 0, angle: 0, flap: 9 };
    pairs = [];
    score = 0;
    death = null;
    spare = 0;
  }

  function addPair() {
    var last = pairs[pairs.length - 1];
    var mats = MIN_MATS + Math.floor(Math.random() * (MAX_MATS - MIN_MATS + 1));
    var pintTop = GROUND - PINT_H - mats * MAT_H;
    pairs.push({ x: last ? last.x + SPACING : FIRST_X, mats: mats, pintTop: pintTop, cupEnd: pintTop - GAP, passed: false });
  }

  function flap() {
    pig.v = FLAP;
    pig.flap = 0;
  }

  function begin() {
    reset();
    show("playing");
    flap();
    leaderboard.startRun();
  }

  // Circle against rectangle
  function touches(cx, cy, r, left, top, right, bottom) {
    var dx = cx - Math.max(left, Math.min(cx, right)), dy = cy - Math.max(top, Math.min(cy, bottom));
    return dx * dx + dy * dy < r * r;
  }

  function pigTouches(left, top, right, bottom) {
    // One circle for the body and one for the head. Wings, ears and tail are forgiven.
    return touches(PIG_X - 5, pig.y + 7, 21, left, top, right, bottom) ||
           touches(PIG_X + 17, pig.y - 1, 17, left, top, right, bottom);
  }

  function step() {
    travel += SPEED * STEP;
    pig.v += GRAVITY * STEP;
    pig.y = Math.max(-40, pig.y + pig.v * STEP);
    pig.flap += STEP;
    pig.angle = Math.max(-0.35, Math.min(1.1, pig.v / 620));

    if (!pairs.length || pairs[pairs.length - 1].x < W + 60) addPair();
    if (pairs[0].x < -CUP_W) pairs.shift();

    for (var i = 0; i < pairs.length; i++) {
      var p = pairs[i], mid = p.x + CUP_W / 2;
      p.x -= SPEED * STEP;
      mid = p.x + CUP_W / 2;
      if (!p.passed && mid < PIG_X) { p.passed = true; score++; }
      if (pigTouches(mid - 44, -2000, mid + 44, p.cupEnd - 2)) {
        // From underneath, the Porky goes up into the cup. From the side, it bounces off.
        return die(pig.y > p.cupEnd && Math.abs(PIG_X - mid) < 46 ? "cup" : "bump", p);
      }
      if (pigTouches(mid - 40, p.pintTop + 6, mid + 40, p.pintTop + PINT_H) ||
          pigTouches(mid - 44, p.pintTop + PINT_H, mid + 44, GROUND)) return die("bump", p);
    }
    if (pig.y > GROUND - 28) die("bump", null);
  }

  function die(how, pair) {
    death = { how: how, pair: pair, time: 0, y: pig.y };
    pig.v = how === "cup" ? 0 : Math.min(pig.v, -160);
    show("falling");
  }

  function fall(dt) {
    death.time += dt;
    if (death.how === "cup") {
      var t = Math.min(1, death.time / 0.45);
      pig.y = death.y + (death.pair.cupEnd - 60 - death.y) * t * t;
      pig.angle = -0.9 * t;
    } else {
      pig.v += GRAVITY * dt;
      pig.y = Math.min(GROUND - 26, pig.y + pig.v * dt);
      pig.angle = Math.min(1.2, pig.angle + 5 * dt);
    }
    if (death.time > 0.95) gameOver();
  }

  function gameOver() {
    var isBest = score > best, medal = "none";
    if (isBest) { best = score; save("porkers-best", String(best)); }
    for (var i = 0; i < MEDALS.length; i++) if (score >= MEDALS[i][0]) { medal = MEDALS[i][1]; break; }
    $("score").textContent = score;
    $("best").textContent = best;
    $("medal").dataset.medal = medal;
    var first = MEDALS[MEDALS.length - 1], hint = "Score " + first[0] + " for " + first[1];
    $("medal").textContent = medal === "none" ? hint : "";
    $("medal").setAttribute("aria-label", medal === "none" ? "No medal yet. " + hint : medal + " medal");
    show("over");
    leaderboard.offer(score);
    if ($("submit-form").hidden) $("again").focus({ preventScroll: true });
  }

  // ---- Drawing ----
  function put(name, x, y) { ctx.drawImage(sprites[name], x, y, ART[name][1], ART[name][2]); }

  function strip(name, y, speed) {
    // Line tiles up with whole screen pixels and overlap them by one, or faint lines show where they meet
    var w = ART[name][1], x = -((travel * speed) % w), dots = canvas.width / W;
    for (; x < W; x += w) {
      var left = Math.round(x * dots) / dots, right = Math.round((x + w) * dots) / dots;
      ctx.drawImage(sprites[name], left, y, right - left + 1 / dots, ART[name][2]);
    }
  }

  function drawPig(x) {
    var frame = "mid", beat = pig.flap;
    if (screen === "falling" || screen === "over") frame = death && death.how === "cup" ? "up" : "hit";
    else if (screen === "playing" || screen === "paused") frame = beat < 0.09 ? "down" : beat < 0.18 ? "mid" : beat < 0.3 ? "up" : "mid";
    else frame = ["up", "mid", "down", "mid"][Math.floor(clock * 8) % 4];
    ctx.save();
    ctx.translate(x, pig.y);
    ctx.rotate(pig.angle);
    put(frame, -PIG_W / 2, -PIG_H / 2);
    ctx.restore();
  }

  function draw() {
    ctx.setTransform(canvas.width / W, 0, 0, canvas.height / H, 0, 0);
    ctx.drawImage(sprites.sky, (W - 576) / 2, 0, 576, 768);
    strip("clouds", 40, 0.08);
    strip("wolds", 372, 0.17);
    ctx.fillStyle = "#7fb67c";
    ctx.fillRect(0, 530, W, 130);
    strip("houses", 328, 0.38);
    ctx.fillStyle = haze;
    ctx.fillRect(0, 328, W, 322);
    strip("walls", 625, 0.75);
    strip("pavement", 678.4, 1);

    // Start and intro screens draw their own Porky or none
    if (screen === "start") { drawPigBig(); return; }
    if (screen === "intro" || screen === "loading" || (screen === "board" && !death)) return;

    var behindCup = death && death.how === "cup";
    if (behindCup) drawPig(PIG_X);
    pairs.forEach(function (p) {
      var y = p.cupEnd - CUP_H;
      for (var t = y - PLINTH_H + 0.5; t > -PLINTH_H; t -= PLINTH_H) put("plinth", p.x, t);
      put("cup", p.x, y);
      var left = p.x + (CUP_W - PINT_W) / 2, top = p.pintTop + PINT_H, high = p.mats * MAT_H;
      ctx.save();
      ctx.beginPath();
      ctx.rect(left, top, PINT_W, high);
      ctx.clip();
      for (var m = 0; m < high; m += MAT_TILE) put("mats", left, top + m);
      ctx.restore();
      put("pint", left, p.pintTop);
    });
    if (!behindCup) drawPig(PIG_X);

    if (screen === "playing" || screen === "falling" || screen === "paused") {
      ctx.font = '58px "Lilita One", "Arial Black", sans-serif';
      ctx.textAlign = "center";
      ctx.lineJoin = "round";
      ctx.lineWidth = 11;
      ctx.strokeStyle = "#2b1b33";
      ctx.strokeText(score, W / 2, 96);
      ctx.fillStyle = "#fff";
      ctx.fillText(score, W / 2, 96);
    }
  }

  function drawPigBig() {
    var bob = calm.matches ? 0 : Math.sin(clock * 3) * 8;
    var frame = calm.matches ? "up" : ["up", "mid", "down", "mid"][Math.floor(clock * 7) % 4];
    ctx.drawImage(images[frame], W / 2 - 70, 290 + bob, 140, 112.7);
  }

  function tick(now) {
    var dt = Math.min(0.1, (now - previous) / 1000 || 0);
    previous = now;
    clock += dt;
    if (screen === "playing") {
      spare += dt;
      while (spare >= STEP && screen === "playing") { step(); spare -= STEP; }
    } else if (screen === "falling") {
      fall(dt);
    } else if (screen === "ready" || screen === "start" || screen === "intro") {
      if (!calm.matches) travel += SPEED * 0.5 * dt;
      if (screen === "ready") pig.y = 330 + (calm.matches ? 0 : Math.sin(clock * 5) * 8);
    }
    draw();
    requestAnimationFrame(tick);
  }

  // ---- Leaderboard ----
  var leaderboard = (function () {
    var base = String(window.PORKERS_LEADERBOARD_URL || "").replace(/\/+$/, "");
    var on = /^https?:\/\//.test(base);
    var form = $("submit-form"), field = $("nickname"), note = $("submit-note"), button = $("submit-button");
    var run = null, pending = 0, which = "season", asked = 0;

    function call(path, body) {
      var stop = new AbortController(), timer = setTimeout(function () { stop.abort(); }, 8000);
      var options = { signal: stop.signal };
      if (body) { options.method = "POST"; options.headers = { "Content-Type": "application/json" }; options.body = JSON.stringify(body); }
      return fetch(base + path, options).then(function (response) {
        return response.json().then(function (data) {
          if (!response.ok) { var e = new Error(data.error || "failed"); e.friendly = data.error; throw e; }
          return data;
        });
      }).finally(function () { clearTimeout(timer); });
    }

    function fill(rows) {
      var list = $("board-list"), mine = (load("porkers-name") || "").toLowerCase();
      list.textContent = "";
      rows.forEach(function (row, i) {
        var li = document.createElement("li");
        [["", i + 1], ["who", row.name], ["", row.score]].forEach(function (cell) {
          var span = document.createElement("span");
          if (cell[0]) span.className = cell[0];
          span.textContent = cell[1];
          li.appendChild(span);
        });
        if (mine && row.name.toLowerCase() === mine) li.className = "me";
        list.appendChild(li);
      });
      $("board-note").textContent = rows.length ? "" : "No scores yet. Be the first!";
    }

    function open(name) {
      which = name;
      var ask = ++asked;
      document.querySelectorAll("[data-board]").forEach(function (tab) {
        tab.setAttribute("aria-pressed", String(tab.dataset.board === name));
      });
      $("board-list").textContent = "";
      $("board-note").textContent = "Loading…";
      call("/scores?board=" + name).then(function (data) {
        if (ask === asked) fill(data.scores);
      }).catch(function () {
        if (ask === asked) $("board-note").textContent = "Can't reach the leaderboard just now.";
      });
    }

    form.addEventListener("submit", function (event) {
      event.preventDefault();
      var name = field.value.trim().replace(/\s+/g, " "), points = pending, thisRun = run;
      button.disabled = true;
      note.textContent = "Adding your score…";
      thisRun.then(function (id) {
        if (!id) throw new Error("no run");
        return call("/score", { run: id, name: name, score: points });
      }).then(function () {
        save("porkers-name", name);
        if (thisRun !== run) return;
        form.hidden = true;
        note.textContent = "You're on the board!";
      }).catch(function (e) {
        if (thisRun === run) note.textContent = e.friendly || "Couldn't reach the leaderboard. Your best is saved on this device.";
      }).finally(function () { button.disabled = false; });
    });

    document.querySelectorAll("[data-board]").forEach(function (tab) {
      tab.addEventListener("click", function () { open(tab.dataset.board); });
    });
    document.querySelectorAll("[data-open-board]").forEach(function (b) {
      b.hidden = !on;
      b.addEventListener("click", function () { boardFrom = screen; show("board"); open(which); });
    });
    $("board-back").addEventListener("click", function () { show(boardFrom); });

    return {
      startRun: function () {
        run = on ? call("/start", {}).then(function (d) { return d.run; }).catch(function () { return null; }) : null;
      },
      offer: function (points) {
        pending = points;
        note.textContent = "";
        form.hidden = !(on && points > 0);
        field.value = load("porkers-name") || "";
      }
    };
  })();

  // ---- Controls ----
  function tap() {
    if (screen === "playing") flap();
    else if (screen === "intro" || screen === "ready") begin();
    else if (screen === "paused") { show("playing"); flap(); }
    else return false;
    return true;
  }

  stage.addEventListener("pointerdown", function (event) {
    if (event.button > 0 || event.target.closest("button, form, .board")) return;
    if (tap()) event.preventDefault();
  });
  window.addEventListener("keydown", function (event) {
    if (event.code !== "Space" && event.code !== "ArrowUp" && event.code !== "KeyW") return;
    if (event.repeat || event.ctrlKey || event.metaKey || event.altKey) return;
    if (event.target.closest && event.target.closest("button, input, a") && screen !== "playing") return;
    if (tap()) event.preventDefault();
  });
  $("play").addEventListener("click", function () { this.blur(); show("intro"); });
  $("again").addEventListener("click", function () { this.blur(); reset(); show("ready"); });
  document.addEventListener("visibilitychange", function () {
    if (document.hidden && screen === "playing") show("paused");
  });
  window.addEventListener("resize", function () { if (sprites.sky) resize(); });

  // ---- Go ----
  reset();
  Promise.all([loadArt(), document.fonts ? document.fonts.load('58px "Lilita One"').catch(function () {}) : null]).then(function () {
    resize();
    show("start");
    requestAnimationFrame(tick);
  }).catch(function () {
    document.querySelector(".loading").textContent = "The game couldn't load. Please refresh the page.";
  });
})();
