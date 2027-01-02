/* Wavelength Party — free-for-all spectrum guessing. Supabase RPCs over plain HTTPS, polling sync. */
(function () {
  "use strict";

  var SUPABASE_URL = "https://fkxbqftqxvgqrtvkpglx.supabase.co";
  var SUPABASE_KEY = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImZreGJxZnRxeHZncXJ0dmtwZ2x4Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTI3NDY0MzksImV4cCI6MjEwODMyMjQzOX0.vr-ZWCCLmYlkzGIOpIVq5elFZ-10uijFELNw6ET66Bc";
  var LIVE_URL = "https://michaelyao88.github.io/mikelyaps-shorts/wavelength-party/";
  var POLL_MS = 1200;
  var STORE = "wavelengthParty.session.v2";
  var BAND = 8.1; // degrees; 4.5% of the 180-degree dial

  var app = document.getElementById("app");
  var toastEl = document.getElementById("toast");

  var session = loadSession();
  var state = null;
  var view = "home";
  var homeTab = "host";
  var urlRoom = roomFromUrl();
  var homeError = "";
  var busy = false;
  var lastSig = "";
  var pollTimer = null;
  var offline = false;
  var draft = { name: "", code: urlRoom || "" };
  var pick = 90; // local dial selection, 0..180 degrees
  var pickKey = "";
  var clueDraft = "";
  var clueKey = "";
  var confettiFor = "";
  var dragging = false;
  var renderPending = false;

  if (urlRoom) homeTab = "join";
  if (session && urlRoom && session.code !== urlRoom) session = null;
  if (session) view = "room";

  // ---------- utils ----------
  function esc(s) {
    return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
  }
  function loadSession() {
    try { var s = JSON.parse(localStorage.getItem(STORE) || "null"); return s && s.code && s.token ? s : null; } catch (e) { return null; }
  }
  function saveSession(s) { session = s; try { if (s) localStorage.setItem(STORE, JSON.stringify(s)); else localStorage.removeItem(STORE); } catch (e) {} }
  function newToken() {
    var a = new Uint8Array(24);
    if (window.crypto && crypto.getRandomValues) crypto.getRandomValues(a); else for (var i = 0; i < a.length; i++) a[i] = Math.floor(Math.random() * 256);
    return Array.prototype.map.call(a, function (b) { return ("0" + b.toString(16)).slice(-2); }).join("");
  }
  var toastTimer = null;
  function toast(msg) {
    toastEl.textContent = msg; toastEl.hidden = false;
    clearTimeout(toastTimer); toastTimer = setTimeout(function () { toastEl.hidden = true; }, 2200);
  }
  function cleanError(e) {
    var m = (e && e.message) || "Something went wrong";
    if (/Failed to fetch|NetworkError|Load failed/i.test(m)) return "Can't reach the game server. Check your connection.";
    return m;
  }
  var COLORS = ["#ffd23f", "#ff7aa8", "#3ddc97", "#4cc9f0", "#c3a6ff", "#ffb86b", "#9bf6ff", "#f7aef8", "#b9fbc0", "#fdffb6"];
  function colorFor(id) {
    var h = 0, s = String(id || "");
    for (var i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) >>> 0;
    return COLORS[h % COLORS.length];
  }
  function initial(name) { return esc((String(name || "?").trim()[0] || "?").toUpperCase()); }
  function avatar(p) { return '<span class="avatar" style="background:' + colorFor(p.id) + '">' + initial(p.name) + "</span>"; }
  function joinUrl(code) { return LIVE_URL + "?room=" + encodeURIComponent(code); }
  function roomFromUrl() {
    try { var r = new URL(location.href).searchParams.get("room") || ""; return r.toUpperCase().replace(/[^A-Z]/g, "").slice(0, 4); } catch (e) { return ""; }
  }
  function clamp(v) { return Math.max(0, Math.min(180, v)); }
  function round1(v) { return Math.round(v * 10) / 10; }
  function ptsClass(p) { return "pts p" + (p || 0); }

  // ---------- api ----------
  function rpc(fn, args) {
    return fetch(SUPABASE_URL + "/rest/v1/rpc/" + fn, {
      method: "POST",
      headers: { "Content-Type": "application/json", apikey: SUPABASE_KEY, Authorization: "Bearer " + SUPABASE_KEY },
      body: JSON.stringify(args || {}),
      cache: "no-store"
    }).then(function (res) {
      return res.json().catch(function () { return null; }).then(function (data) {
        if (!res.ok) { var err = new Error((data && (data.message || data.hint)) || ("Server error " + res.status)); err.status = res.status; throw err; }
        return data;
      });
    });
  }
  function authed(fn, extra) {
    var a = { p_code: session.code, p_token: session.token };
    for (var k in (extra || {})) a[k] = extra[k];
    return rpc(fn, a).then(function (s) { offline = false; setState(s); return s; });
  }

  function setState(s) {
    if (!s) return;
    if (state && s.code === state.code && s.gameNo === state.gameNo && s.version < state.version) return;
    state = s;
    view = "room";
    var sig = JSON.stringify(s) + "|" + offline;
    if (sig !== lastSig) {
      lastSig = sig;
      if (dragging) renderPending = true; else render();
    }
  }

  function poll() {
    clearTimeout(pollTimer);
    if (!session || busy) { pollTimer = setTimeout(poll, POLL_MS); return; }
    rpc("spectrum_state", { p_code: session.code, p_token: session.token }).then(function (s) {
      offline = false;
      if (session) setState(s);
    }).catch(function (e) {
      if (e && /not in this room|Room not found/i.test(e.message || "")) {
        saveSession(null); state = null; view = "home"; homeError = "That room is gone."; render();
      } else {
        if (!offline) { offline = true; lastSig = ""; if (!dragging) render(); }
      }
    }).then(function () { pollTimer = setTimeout(poll, POLL_MS); });
  }

  function act(fn, extra, after) {
    if (busy || !session) return Promise.resolve();
    busy = true;
    return authed(fn, extra).then(function (s) { if (after) after(s); }).catch(function (e) {
      toast(cleanError(e));
      if (session) return rpc("spectrum_state", { p_code: session.code, p_token: session.token }).then(setState).catch(function () {});
    }).then(function () { busy = false; lastSig = ""; if (!dragging) render(); });
  }

  // ---------- dial ----------
  // Semicircle dial. value 0..180 degrees; 0 = far left, 180 = far right.
  var CX = 200, CY = 200, R = 150, W = 54;
  function rad(v) { return Math.PI - (v / 180) * Math.PI; }
  function pt(v, r) { var a = rad(v); return [CX + r * Math.cos(a), CY - r * Math.sin(a)]; }
  function f(n) { return n.toFixed(2); }
  function arcPath(v1, v2, r) {
    v1 = clamp(v1); v2 = clamp(v2);
    var p1 = pt(v1, r), p2 = pt(v2, r);
    return "M" + f(p1[0]) + " " + f(p1[1]) + " A" + r + " " + r + " 0 0 1 " + f(p2[0]) + " " + f(p2[1]);
  }
  function bandPath(v1, v2, rOut, rIn) {
    v1 = clamp(v1); v2 = clamp(v2);
    if (v2 - v1 < 0.01) return "";
    var a = pt(v1, rOut), b = pt(v2, rOut), c = pt(v2, rIn), d = pt(v1, rIn);
    return "M" + f(a[0]) + " " + f(a[1]) + " A" + rOut + " " + rOut + " 0 0 1 " + f(b[0]) + " " + f(b[1]) +
      " L" + f(c[0]) + " " + f(c[1]) + " A" + rIn + " " + rIn + " 0 0 0 " + f(d[0]) + " " + f(d[1]) + " Z";
  }
  function bandLabel(v, text) {
    var p = pt(v, R + W / 2 + 13);
    return '<text x="' + f(p[0]) + '" y="' + f(p[1] + 6) + '" text-anchor="middle" font-family="Fredoka,sans-serif" font-weight="700" font-size="17" fill="#ffffff" stroke="#1b1035" stroke-width="3" paint-order="stroke">' + text + "</text>";
  }
  function needle(v, color, cls) {
    return '<g class="' + (cls || "needle") + '" style="transform:rotate(' + f(v) + 'deg)"><line x1="' + CX + '" y1="' + CY + '" x2="' + (CX - R - 14) + '" y2="' + CY + '" stroke="' + color + '" stroke-width="6" stroke-linecap="round"/></g>';
  }

  // opts: {mode: 'plain'|'target'|'reveal', value, target, guesses:[{id,name,value}]}
  function dialSvg(opts) {
    var s = '<svg viewBox="0 0 400 250" role="img" aria-label="Dial">';
    s += '<defs><linearGradient id="dg" x1="0" x2="1"><stop offset="0" stop-color="#ff4f8b"/><stop offset=".5" stop-color="#ffd23f"/><stop offset="1" stop-color="#3ddc97"/></linearGradient></defs>';
    s += '<path d="' + arcPath(0, 180, R) + '" stroke="url(#dg)" stroke-width="' + W + '" fill="none"/>';
    s += '<path d="' + arcPath(0, 180, R - W / 2) + '" stroke="rgba(27,16,53,.35)" stroke-width="2" fill="none"/>';
    // tick marks every 15 degrees
    for (var t = 15; t < 180; t += 15) {
      var a = pt(t, R + W / 2 - 2), b = pt(t, R + W / 2 - 9);
      s += '<line x1="' + f(a[0]) + '" y1="' + f(a[1]) + '" x2="' + f(b[0]) + '" y2="' + f(b[1]) + '" stroke="rgba(27,16,53,.45)" stroke-width="2"/>';
    }
    var showTarget = (opts.mode === "target" || opts.mode === "reveal") && opts.target != null;
    if (showTarget) {
      var tg = Number(opts.target), ro = R + W / 2, ri = R - W / 2;
      var bands = [
        [tg - 2.5 * BAND, tg - 1.5 * BAND, "#f6a04d", "2"],
        [tg + 1.5 * BAND, tg + 2.5 * BAND, "#f6a04d", "2"],
        [tg - 1.5 * BAND, tg - 0.5 * BAND, "#ffd98a", "3"],
        [tg + 0.5 * BAND, tg + 1.5 * BAND, "#ffd98a", "3"],
        [tg - 0.5 * BAND, tg + 0.5 * BAND, "#4cc9f0", "4"]
      ];
      bands.forEach(function (b) {
        if (clamp(b[1]) - clamp(b[0]) < 0.01) return;
        s += '<path class="band" d="' + arcPath(b[0], b[1], R) + '" stroke="' + b[2] + '" stroke-width="' + W + '" fill="none"/>';
      });
      [tg - 2.5 * BAND, tg - 1.5 * BAND, tg - 0.5 * BAND, tg + 0.5 * BAND, tg + 1.5 * BAND, tg + 2.5 * BAND].forEach(function (v) {
        if (v <= 0 || v >= 180) return;
        var o = pt(v, R + W / 2), i2 = pt(v, R - W / 2);
        s += '<line x1="' + f(o[0]) + '" y1="' + f(o[1]) + '" x2="' + f(i2[0]) + '" y2="' + f(i2[1]) + '" stroke="#1b1035" stroke-width="2"/>';
      });
      s += '<path d="' + arcPath(tg - 2.5 * BAND, tg + 2.5 * BAND, R + W / 2) + '" stroke="#1b1035" stroke-width="2" fill="none"/>';
      s += '<path d="' + arcPath(tg - 2.5 * BAND, tg + 2.5 * BAND, R - W / 2) + '" stroke="#1b1035" stroke-width="2" fill="none"/>';
      bands.forEach(function (b) {
        var mid = (clamp(b[0]) + clamp(b[1])) / 2;
        if (clamp(b[1]) - clamp(b[0]) > 2) s += bandLabel(mid, b[3]);
      });
      s += '<g class="needle target-needle" style="transform:rotate(' + f(tg) + 'deg)"><line x1="' + CX + '" y1="' + CY + '" x2="' + (CX - R - W / 2 - 6) + '" y2="' + CY + '" stroke="#1b1035" stroke-width="9" stroke-linecap="round"/><line x1="' + CX + '" y1="' + CY + '" x2="' + (CX - R - W / 2 - 6) + '" y2="' + CY + '" stroke="#ffffff" stroke-width="4" stroke-linecap="round"/></g>';
    }
    if (opts.mode !== "reveal" && opts.value != null) {
      s += needle(opts.value, opts.mode === "target" ? "#1b1035" : "#ffffff", "needle live");
    }
    if (opts.mode === "reveal" && opts.guesses) {
      opts.guesses.forEach(function (g) {
        if (g.value == null) return;
        var e = pt(Number(g.value), R + W / 2);
        var o = pt(Number(g.value), R - W / 2);
        s += '<line class="pin" x1="' + f(o[0]) + '" y1="' + f(o[1]) + '" x2="' + f(e[0]) + '" y2="' + f(e[1]) + '" stroke="' + colorFor(g.id) + '" stroke-width="4" stroke-linecap="round"/>';
      });
      var groups = [];
      opts.guesses.forEach(function (g) {
        if (g.value == null) return;
        var grp = null;
        for (var i = 0; i < groups.length; i++) if (Math.abs(groups[i].v - Number(g.value)) < 7) { grp = groups[i]; break; }
        if (!grp) { grp = { v: Number(g.value), items: [] }; groups.push(grp); }
        grp.items.push(g);
      });
      groups.forEach(function (grp) {
        grp.items.forEach(function (g, idx) {
          var p = pt(Number(g.value), R + W / 2 + 36 + idx * 27);
          s += '<g class="pin"><circle cx="' + f(p[0]) + '" cy="' + f(p[1]) + '" r="12.5" fill="' + colorFor(g.id) + '" stroke="#1b1035" stroke-width="2.5"/>' +
            '<text x="' + f(p[0]) + '" y="' + f(p[1] + 5) + '" text-anchor="middle" font-family="Fredoka,sans-serif" font-weight="700" font-size="14" fill="#1b1035">' + initial(g.name) + "</text></g>";
        });
      });
    }
    s += '<circle cx="' + CX + '" cy="' + CY + '" r="17" fill="#fff"/><circle cx="' + CX + '" cy="' + CY + '" r="8" fill="#1b1035"/>';
    s += "</svg>";
    return s;
  }

  function spectrumCard(rd) {
    return '<div class="spectrum"><div class="sp l">' + esc(rd.left) + '</div><div class="sp mid">↔</div><div class="sp r">' + esc(rd.right) + "</div></div>";
  }

  function dialBlock(rd, mode, value, interactive) {
    var h = '<div class="dial' + (interactive ? " interactive" : "") + '" id="dial" data-mode="' + mode + '">' + dialSvg({ mode: mode, value: value, target: rd.target, guesses: rd.guesses }) + "</div>";
    h += '<div class="ends"><div class="end l">' + esc(rd.left) + '</div><div class="end r">' + esc(rd.right) + "</div></div>";
    if (interactive) {
      h += '<div class="tune" role="group" aria-label="Fine-tune the dial">' +
        '<button type="button" data-nudge="-5" aria-label="Move left 5">◀◀</button>' +
        '<button type="button" data-nudge="-1" aria-label="Move left 1">◀</button>' +
        '<span class="tune-hint">Drag the dial</span>' +
        '<button type="button" data-nudge="1" aria-label="Move right 1">▶</button>' +
        '<button type="button" data-nudge="5" aria-label="Move right 5">▶▶</button>' +
        "</div>";
    }
    return h;
  }

  function ensurePick(key) {
    if (pickKey !== key) { pickKey = key; pick = 90; }
  }

  function updateLiveNeedle() {
    var g = document.querySelector("#dial .needle.live");
    if (g) g.style.transform = "rotate(" + pick.toFixed(2) + "deg)";
  }

  function valueFromPointer(e) {
    var svg = document.querySelector("#dial svg");
    if (!svg) return pick;
    var rect = svg.getBoundingClientRect();
    var x = ((e.clientX - rect.left) / rect.width) * 400;
    var y = ((e.clientY - rect.top) / rect.height) * 250;
    var dx = x - CX, dy = CY - y;
    if (dy < 0) return dx < 0 ? 0 : 180; // below the baseline: snap to nearest end
    var deg = Math.atan2(dy, dx) * 180 / Math.PI; // 180 = left, 0 = right
    return round1(clamp(180 - deg));
  }

  // ---------- render ----------
  function render() {
    var active = document.activeElement;
    var focusId = active && active.id;
    var selStart = null;
    try { selStart = active && active.selectionStart; } catch (e) {}
    if (view === "room" && state) app.innerHTML = renderRoom();
    else app.innerHTML = renderHome();
    var qr = document.getElementById("qr");
    if (qr && !qr.firstChild) drawQr(qr, qr.getAttribute("data-url"));
    if (focusId) {
      var el = document.getElementById(focusId);
      if (el) { el.focus(); try { if (selStart != null) el.setSelectionRange(selStart, selStart); } catch (e) {} }
    }
    if (state && state.phase === "finished") {
      var key = state.code + ":" + state.gameNo;
      if (confettiFor !== key) { confettiFor = key; burstConfetti(); }
    }
  }

  var HOWTO = [
    "Each round one player is the clue-giver. The role rotates in join order.",
    "A spectrum card shows two opposite ends. Only the clue-giver sees where the hidden target sits on the dial.",
    "The clue-giver says or types a short clue that fits that spot on the spectrum.",
    "Everyone else secretly sets their own dial on their phone and locks it in.",
    "Reveal: bullseye = 4 points, the bands next to it = 3, the outer bands = 2. The clue-giver scores the average of the guesses, rounded.",
    "Play until everyone has given clues the chosen number of times (1×, 2× or 3×). Highest score wins!"
  ];
  function howTo() {
    var h = '<div class="card"><b style="font-family:Fredoka,sans-serif;font-size:18px">How to play</b><ol class="howto">';
    HOWTO.forEach(function (t) { h += "<li>" + esc(t) + "</li>"; });
    h += "</ol></div>";
    return h;
  }

  function renderHome() {
    var joinFromQr = homeTab === "join" && urlRoom && draft.code === urlRoom;
    var h = '<div class="logo">🌈 <span>Wavelength Party</span></div>';
    h += '<p class="tag">One clue. Everyone guesses. Closest dial wins.</p>';
    h += '<div class="tabs"><button type="button" data-tab="host" class="' + (homeTab === "host" ? "on" : "") + '">Host a Room</button><button type="button" data-tab="join" class="' + (homeTab === "join" ? "on" : "") + '">Join a Room</button></div>';
    h += '<form class="card" id="home-form" autocomplete="off">';
    if (homeTab === "join") {
      if (joinFromQr) h += '<p class="hint" style="margin-top:0">You\'re joining room</p><div class="roomcode" style="text-align:center">' + esc(urlRoom) + "</div>";
      else h += '<label class="lbl" for="inp-code">Room code</label><input class="txt code" id="inp-code" maxlength="4" autocapitalize="characters" placeholder="ABCD" value="' + esc(draft.code) + '">';
    }
    h += '<label class="lbl" for="inp-name">Your name</label><input class="txt" id="inp-name" maxlength="16" placeholder="e.g. Mike" value="' + esc(draft.name) + '">';
    h += '<button class="btn primary" type="submit"' + (busy ? " disabled" : "") + ">" + (homeTab === "host" ? "Create Room 🎉" : "Join Room 🚀") + "</button>";
    if (homeError) h += '<div class="err">' + esc(homeError) + "</div>";
    h += "</form>";
    h += howTo();
    h += '<div class="footer">Made for parties · 3–10 players · every player for themselves</div>';
    return h;
  }

  function offlineBar() { return offline ? '<div class="offline">Reconnecting…</div>' : ""; }

  function renderRoom() {
    var h = offlineBar();
    if (state.phase === "lobby") h += renderLobby();
    else if (state.phase === "finished") h += renderFinished();
    else h += renderPlay();
    h += '<button type="button" class="leave" data-act="leave">Leave room</button>';
    return h;
  }

  function playerList(showScore) {
    var h = '<ul class="players">';
    state.players.forEach(function (p) {
      h += "<li>" + avatar(p) + '<span class="nm">' + esc(p.name) + (p.id === state.me.id ? " (you)" : "") + "</span>" + (p.isLeader ? '<span class="crown" title="Room Leader">👑</span>' : "") + (showScore ? '<span class="score">' + p.score + "</span>" : "") + "</li>";
    });
    h += "</ul>";
    return h;
  }

  function renderLobby() {
    var leader = state.me.isLeader;
    var url = joinUrl(state.code);
    var n = state.players.length;
    var h = '<div class="card"><div class="roomhead"><div><div class="pill">Room code</div><div class="roomcode" id="room-code">' + esc(state.code) + '</div></div><div class="pill">' + n + " / 10 players</div></div>";
    h += '<div class="qrwrap"><div id="qr" data-url="' + esc(url) + '"></div><div class="hint">Scan to join · ' + esc(url.replace(/^https:\/\//, "")) + "</div>";
    h += '<div class="row" style="width:100%"><button type="button" class="btn ghost small" data-act="copy">Copy Link</button><button type="button" class="btn ghost small" data-act="copycode">Copy Code</button></div></div></div>';
    h += '<div class="card"><div class="roomhead" style="margin:0"><h2>Players</h2><span class="pill">👑 = Room Leader</span></div>' + playerList(false) + '<p class="hint">Clues rotate in this join order.</p></div>';

    h += '<div class="card"><h2>Game length</h2><p class="hint" style="text-align:left;margin-top:4px">How many times each player gives a clue</p>';
    h += '<div class="seg" style="margin-top:8px">';
    [1, 2, 3].forEach(function (k) {
      h += '<button type="button" class="' + (state.rotations === k ? "on" : "") + '"' + (leader ? ' data-rot="' + k + '"' : " disabled") + ">" + k + "× each<br><small>" + (n * k) + " rounds</small></button>";
    });
    h += "</div>";
    if (!leader) h += '<p class="hint">Room Leader picks the length</p>';
    h += "</div>";
    if (leader) {
      var enough = n >= 3;
      h += '<button type="button" class="btn primary" data-act="start"' + (enough && !busy ? "" : " disabled") + ">Start Game ▶</button>";
      if (!enough) h += '<p class="hint">Waiting for at least 3 players…</p>';
    } else {
      h += '<div class="card" style="text-align:center;font-weight:900">Waiting for the Room Leader to start…</div>';
    }
    h += howTo();
    return h;
  }

  function renderPlay() {
    var rd = state.round;
    if (!rd) return '<div class="card">Loading round…</div>';
    var h = '<div class="topbar"><span class="pill">' + esc("Round " + state.roundNo + " / " + state.roundsTotal) + '</span><span class="pill">Rotation ' + state.rotationNo + " / " + state.rotations + '</span><span class="pill">⭐ ' + state.me.score + " pts</span></div>";
    if (state.phase === "clue") h += renderClue(rd);
    else if (state.phase === "guessing") h += renderGuessing(rd);
    else h += renderReveal(rd);
    return h;
  }

  function giverName(rd) { return rd.giver ? rd.giver.name : "?"; }

  function renderClue(rd) {
    var h = "";
    if (rd.isGiver) {
      if (clueKey !== rd.id) { clueKey = rd.id; clueDraft = ""; }
      h += '<div class="spotlight"><div class="pill">🎙️ You are the clue-giver</div><div class="who">Give a clue for the target</div></div>';
      h += '<div class="card">' + spectrumCard(rd);
      h += dialBlock(rd, "target", null, false);
      h += '<p class="hint">Only you can see the target. Give a one-word or short clue that fits exactly where the 4 sits.</p>';
      h += '<form id="clue-form" autocomplete="off"><label class="lbl" for="inp-clue">Your clue</label><input class="txt" id="inp-clue" maxlength="40" placeholder="e.g. pineapple pizza" value="' + esc(clueDraft) + '">';
      h += '<button class="btn primary" type="submit"' + (busy ? " disabled" : "") + ">Send Clue 📣</button></form></div>";
    } else {
      h += '<div class="spotlight"><div class="pill">🎙️ Clue-giver</div><div class="who">' + esc(giverName(rd)) + " is thinking of a clue…</div></div>";
      h += '<div class="card">' + spectrumCard(rd) + dialBlock(rd, "plain", null, false);
      h += '<p class="hint">The target is hidden. Wait for ' + esc(giverName(rd)) + "'s clue.</p></div>";
    }
    return h;
  }

  function lockedCard(rd) {
    var locked = rd.lockedIds || [];
    var h = '<div class="card" style="text-align:center"><b id="locked-count">' + rd.locked + " / " + rd.needed + " locked in</b>";
    h += '<div class="lockrow">';
    state.players.forEach(function (p) {
      if (rd.giver && p.id === rd.giver.id) return;
      var isL = locked.indexOf(p.id) >= 0;
      h += '<span class="lockchip ' + (isL ? "done" : "") + '">' + (isL ? "🔒 " : "⏳ ") + esc(p.name) + "</span>";
    });
    h += "</div></div>";
    return h;
  }

  function renderGuessing(rd) {
    var h = '<div class="cluebox"><small>Clue from ' + esc(giverName(rd)) + (rd.isGiver ? " (you)" : "") + '</small><div class="clue" id="clue-text">' + esc(rd.clue || "") + "</div></div>";
    if (rd.isGiver) {
      h += '<div class="card">' + spectrumCard(rd) + dialBlock(rd, "target", null, false);
      h += '<div class="locked">You gave the clue. Watch everyone lock in their dials… 😏</div></div>';
    } else if (rd.myGuess != null) {
      h += '<div class="card">' + spectrumCard(rd) + dialBlock(rd, "plain", Number(rd.myGuess), false);
      h += '<div class="locked">✅ Dial locked in. Waiting for the others…</div></div>';
    } else {
      ensurePick(rd.id + ":guess");
      h += '<div class="card">' + spectrumCard(rd) + dialBlock(rd, "plain", pick, true);
      h += '<p class="hint">Where does the clue land? Drag the needle or use the arrows.</p>';
      h += '<button type="button" class="btn pink" data-act="lock"' + (busy ? " disabled" : "") + ">Lock In 🔒</button></div>";
    }
    h += lockedCard(rd);
    if (state.me.isLeader) h += '<button type="button" class="btn ghost" data-act="reveal">Reveal Now (skip missing players)</button>';
    return h;
  }

  function renderReveal(rd) {
    var h = '<div class="cluebox"><small>Clue from ' + esc(giverName(rd)) + '</small><div class="clue" id="clue-text">' + esc(rd.clue || "") + "</div></div>";
    h += '<div class="card">' + spectrumCard(rd) + dialBlock(rd, "reveal", null, false) + "</div>";
    h += '<div class="card"><h2>Guesses</h2><ul class="list">';
    (rd.guesses || []).forEach(function (g) {
      h += "<li>" + avatar(g) + "<span>" + esc(g.name) + (g.id === state.me.id ? " (you)" : "") + "</span>" + (g.locked ? "" : '<span class="miss">no guess</span>') + '<span class="' + ptsClass(g.points) + '">+' + (g.points || 0) + "</span></li>";
    });
    if (rd.giver) {
      h += "<li>" + avatar(rd.giver) + "<span>🎙️ " + esc(rd.giver.name) + (rd.isGiver ? " (you)" : "") + '</span><span class="miss">clue-giver · avg</span><span class="' + ptsClass(rd.cluePoints) + '">+' + (rd.cluePoints || 0) + "</span></li>";
    }
    h += '</ul><div class="legend"><span class="lg4">4 bullseye</span><span class="lg3">3 next to it</span><span class="lg2">2 outer</span><span>0 miss</span></div></div>';
    h += '<div class="card"><h2>Scores</h2>' + leaderboard(false) + "</div>";
    var last = state.roundNo >= state.roundsTotal;
    if (state.me.isLeader) h += '<button type="button" class="btn primary" data-act="next">' + (last ? "See Final Scores 🏆" : "Next Round ▶") + "</button>";
    else h += '<p class="hint">Waiting for the Room Leader to continue…</p>';
    return h;
  }

  function leaderboard(final) {
    var ps = state.players.slice().sort(function (a, b) { return b.score - a.score; });
    var h = '<ol class="lb" id="' + (final ? "final-lb" : "lb") + '">';
    var rank = 0, prev = null;
    ps.forEach(function (p, i) {
      if (p.score !== prev) { rank = i + 1; prev = p.score; }
      var medal = rank === 1 ? "🥇" : rank === 2 ? "🥈" : rank === 3 ? "🥉" : rank;
      h += '<li class="' + (final && rank === 1 ? "first" : "") + '"><span class="rank">' + medal + "</span>" + avatar(p) + '<span class="nm" style="flex:1">' + esc(p.name) + (p.id === state.me.id ? " (you)" : "") + '</span><span class="score">' + p.score + "</span></li>";
    });
    h += "</ol>";
    return h;
  }

  function renderFinished() {
    var h = '<div class="logo">🏆 <span>Final Scores</span></div>';
    h += '<div class="card" id="leaderboard">' + leaderboard(true) + "</div>";
    if (state.me.isLeader) h += '<button type="button" class="btn primary" data-act="again">Rematch (Keep Room) 🔁</button>';
    else h += '<p class="hint">Room Leader can start a rematch with the same room.</p>';
    return h;
  }

  function drawQr(el, text) {
    try {
      if (typeof qrcode !== "function") throw new Error("qr missing");
      qrcode.stringToBytes = qrcode.stringToBytesFuncs["UTF-8"];
      var q = qrcode(0, "M");
      q.addData(text);
      q.make();
      var n = q.getModuleCount(), quiet = 3, size = n + quiet * 2;
      var path = "";
      for (var r = 0; r < n; r++) for (var c = 0; c < n; c++) if (q.isDark(r, c)) path += "M" + (c + quiet) + " " + (r + quiet) + "h1v1h-1z";
      el.innerHTML = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ' + size + " " + size + '" role="img" aria-label="QR code to join room ' + esc(state.code) + '" data-modules="' + n + '"><rect width="100%" height="100%" fill="#fff"/><path d="' + path + '" fill="#000"/></svg>';
    } catch (e) {
      el.innerHTML = '<span style="color:#231640;font-size:14px;text-align:center">QR unavailable — share the code instead</span>';
    }
  }

  function burstConfetti() {
    var box = document.getElementById("confetti");
    if (!box) return;
    var cols = ["#ffd23f", "#ff4f8b", "#3ddc97", "#4cc9f0", "#c3a6ff", "#fff"];
    var html = "";
    for (var i = 0; i < 70; i++) html += '<i style="left:' + Math.random() * 100 + "%;background:" + cols[i % cols.length] + ";animation-duration:" + (2.2 + Math.random() * 2) + "s;animation-delay:" + Math.random() * 0.8 + 's"></i>';
    box.innerHTML = html;
    setTimeout(function () { box.innerHTML = ""; }, 6000);
  }

  function copy(text, msg) {
    if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(text).then(function () { toast(msg); }, function () { fallbackCopy(text, msg); });
    else fallbackCopy(text, msg);
  }
  function fallbackCopy(text, msg) {
    var ta = document.createElement("textarea"); ta.value = text; document.body.appendChild(ta); ta.select();
    try { document.execCommand("copy"); toast(msg); } catch (e) { toast(text); }
    document.body.removeChild(ta);
  }

  // ---------- events ----------
  document.addEventListener("input", function (e) {
    var t = e.target;
    if (t.id === "inp-name") draft.name = t.value;
    if (t.id === "inp-code") { t.value = t.value.toUpperCase().replace(/[^A-Z]/g, "").slice(0, 4); draft.code = t.value; }
    if (t.id === "inp-clue") clueDraft = t.value;
  });

  function canDrag(e) {
    var d = e.target.closest && e.target.closest("#dial.interactive");
    return !!d && state && state.phase === "guessing" && state.round && !state.round.isGiver && state.round.myGuess == null;
  }
  app.addEventListener("pointerdown", function (e) {
    if (!canDrag(e)) return;
    dragging = true;
    try { e.target.setPointerCapture && e.target.setPointerCapture(e.pointerId); } catch (err) {}
    pick = valueFromPointer(e);
    updateLiveNeedle();
    e.preventDefault();
  });
  app.addEventListener("pointermove", function (e) {
    if (!dragging) return;
    pick = valueFromPointer(e);
    updateLiveNeedle();
    e.preventDefault();
  });
  function endDrag() {
    if (!dragging) return;
    dragging = false;
    if (renderPending) { renderPending = false; render(); }
  }
  app.addEventListener("pointerup", endDrag);
  app.addEventListener("pointercancel", endDrag);
  window.addEventListener("pointerup", endDrag);

  document.addEventListener("submit", function (e) {
    if (e.target.id === "clue-form") {
      e.preventDefault();
      var c = (clueDraft || "").trim();
      if (!c) { toast("Type a clue first"); return; }
      act("spectrum_clue", { p_clue: c, p_round: state.roundNo });
      return;
    }
    if (e.target.id !== "home-form") return;
    e.preventDefault();
    if (busy) return;
    var name = (draft.name || "").trim();
    homeError = "";
    if (!name) { homeError = "Enter your name"; render(); return; }
    var token = newToken();
    busy = true; render();
    var p;
    if (homeTab === "host") {
      p = rpc("spectrum_create_room", { p_name: name, p_token: token }).then(function (s) {
        saveSession({ code: s.code, token: token, playerId: s.me.id, name: name });
        history.replaceState(null, "", location.pathname);
        setState(s);
      });
    } else {
      var code = (draft.code || "").toUpperCase();
      if (code.length !== 4) { busy = false; homeError = "Enter the 4-letter room code"; render(); return; }
      p = rpc("spectrum_join_room", { p_code: code, p_name: name, p_token: token }).then(function (s) {
        saveSession({ code: s.code, token: token, playerId: s.me.id, name: name });
        history.replaceState(null, "", location.pathname);
        setState(s);
      });
    }
    p.catch(function (err) { homeError = cleanError(err); }).then(function () { busy = false; lastSig = ""; render(); });
  });

  document.addEventListener("click", function (e) {
    var b = e.target.closest("button");
    if (!b) return;
    if (b.dataset.tab) { homeTab = b.dataset.tab; homeError = ""; render(); if (homeTab === "join" && urlRoom) setTimeout(function () { var n = document.getElementById("inp-name"); if (n) n.focus(); }, 0); return; }
    if (b.dataset.nudge) { pick = round1(clamp(pick + Number(b.dataset.nudge))); updateLiveNeedle(); return; }
    if (b.dataset.rot && state && state.me.isLeader) { act("spectrum_set_options", { p_rotations: Number(b.dataset.rot), p_version: state.version }); return; }
    var a = b.dataset.act;
    if (!a) return;
    if (a === "copy") copy(joinUrl(state.code), "Link copied!");
    else if (a === "copycode") copy(state.code, "Code copied!");
    else if (a === "start") act("spectrum_start", { p_version: state.version });
    else if (a === "lock") act("spectrum_guess", { p_value: pick, p_round: state.roundNo });
    else if (a === "reveal") act("spectrum_reveal", { p_version: state.version });
    else if (a === "next") act("spectrum_next", { p_version: state.version });
    else if (a === "again") act("spectrum_play_again", { p_version: state.version });
    else if (a === "leave") { saveSession(null); state = null; view = "home"; urlRoom = ""; draft.code = ""; history.replaceState(null, "", location.pathname); lastSig = ""; render(); }
  });

  render();
  if (view === "home" && homeTab === "join" && urlRoom) { var n = document.getElementById("inp-name"); if (n) n.focus(); }
  if (session) {
    rpc("spectrum_state", { p_code: session.code, p_token: session.token }).then(setState).catch(function (e) {
      if (e && /not in this room|Room not found|Missing player/i.test(e.message || "")) { saveSession(null); view = "home"; render(); }
    });
  }
  pollTimer = setTimeout(poll, POLL_MS);
})();
