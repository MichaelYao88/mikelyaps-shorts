/* Spyfall: Vietnam / USA / Japan / West Europe / USSR / Famous Places / Sensitive Edition — party game client.
   Talks to Supabase RPCs over plain HTTPS and polls for sync (~1.5s). */
(function () {
  "use strict";

  var SUPABASE_URL = "https://fkxbqftqxvgqrtvkpglx.supabase.co";
  var SUPABASE_KEY = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImZreGJxZnRxeHZncXJ0dmtwZ2x4Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTI3NDY0MzksImV4cCI6MjEwODMyMjQzOX0.vr-ZWCCLmYlkzGIOpIVq5elFZ-10uijFELNw6ET66Bc";
  var POLL_MS = 1500;
  var STORE = "spyfallParty.session.v1";
  var CROSS = "spyfallParty.crossed.v1";
  var FLAGS = { vn: "🇻🇳", us: "🇺🇸", jp: "🇯🇵" };
  var CNAMES = { vn: "Vietnam", us: "America", jp: "Japan" };

  var app = document.getElementById("app");
  var toastEl = document.getElementById("toast");

  var session = loadSession();
  var state = null;
  var view = "home";
  var homeTab = "host";
  var pendingRoom = "";
  var homeError = "";
  var busy = false;
  var offline = false;
  var lastSig = "";
  var pollTimer = null;
  var draft = { name: "", code: "" };
  var peeking = false;
  var guessOpen = false;
  var guessPick = null;
  var confirmReveal = false;
  var clockOffset = 0; // serverNow - localNow
  var recvAt = 0;
  var crossed = {};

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
  function avatar(p, spy) { return '<span class="avatar' + (spy ? " spy" : "") + '" style="background:' + colorFor(p.id) + '">' + (spy ? "🕵️" : initial(p.name)) + "</span>"; }
  function joinUrl(code) {
    var u = new URL(location.href);
    u.search = ""; u.hash = "";
    u.searchParams.set("room", code);
    return u.toString();
  }
  function roomFromUrl() {
    try { var r = new URL(location.href).searchParams.get("room") || ""; return r.toUpperCase().replace(/[^A-Z]/g, "").slice(0, 4); } catch (e) { return ""; }
  }
  var FLAG_SVG = {
    vn: '<svg class="flg" viewBox="0 0 30 20" aria-label="Vietnam"><rect width="30" height="20" fill="#da251d"/><polygon fill="#ff0" points="15,3.2 16.6,8.1 21.8,8.1 17.6,11.1 19.2,16 15,13 10.8,16 12.4,11.1 8.2,8.1 13.4,8.1"/></svg>',
    us: '<svg class="flg" viewBox="0 0 30 20" aria-label="USA"><rect width="30" height="20" fill="#fff"/>' +
      [0,2,4,6,8,10,12].map(function (i) { return '<rect y="' + (i * 20 / 13) + '" width="30" height="' + (20 / 13) + '" fill="#b22234"/>'; }).join("") +
      '<rect width="13" height="' + (20 * 7 / 13) + '" fill="#3c3b6e"/><g fill="#fff">' +
      [1.5,4,6.5,9,11.5].map(function (x, i) { return '<circle cx="' + x + '" cy="' + (i % 2 ? 4.2 : 2.2) + '" r=".7"/><circle cx="' + x + '" cy="' + (i % 2 ? 8.2 : 6.2) + '" r=".7"/>'; }).join("") + '</g></svg>',
    jp: '<svg class="flg" viewBox="0 0 30 20" aria-label="Japan"><rect width="30" height="20" fill="#fff" stroke="#ddd" stroke-width=".6"/><circle cx="15" cy="10" r="6" fill="#bc002d"/></svg>'
  };
  // Display metadata only; locations and roles for every pack come from the server.
  var ALL_PACKS = ["vn", "us", "jp", "we", "ussr", "famous", "sensitive"];
  Object.assign(CNAMES, {
    "uk": "United Kingdom",
    "ie": "Ireland",
    "fr": "France",
    "de": "Germany",
    "nl": "Netherlands",
    "be": "Belgium",
    "ch": "Switzerland",
    "pt": "Portugal",
    "es": "Spain",
    "it": "Italy",
    "su": "Soviet Union",
    "pl": "Poland",
    "dd": "East Germany",
    "cs": "Czechoslovakia",
    "hu": "Hungary",
    "ro": "Romania",
    "ru": "Russia",
    "bg": "Bulgaria",
    "we": "West Europe",
    "ussr": "USSR",
    "famous": "Famous Places",
    "sensitive": "Sensitive"
  });
  Object.assign(FLAG_SVG, {
    "uk": "<svg class=\"flg\" viewBox=\"0 0 30 20\" aria-label=\"United Kingdom\"><rect width=\"30\" height=\"20\" fill=\"#012169\"/><path d=\"M0 0l30 20M30 0L0 20\" stroke=\"#fff\" stroke-width=\"4\"/><path d=\"M0 0l30 20M30 0L0 20\" stroke=\"#c8102e\" stroke-width=\"2\"/><path d=\"M15 0v20M0 10h30\" stroke=\"#fff\" stroke-width=\"6\"/><path d=\"M15 0v20M0 10h30\" stroke=\"#c8102e\" stroke-width=\"3.2\"/></svg>",
    "ie": "<svg class=\"flg\" viewBox=\"0 0 30 20\" aria-label=\"Ireland\"><rect width=\"10\" height=\"20\" fill=\"#169b62\"/><rect x=\"10\" width=\"10\" height=\"20\" fill=\"#fff\"/><rect x=\"20\" width=\"10\" height=\"20\" fill=\"#ff883e\"/></svg>",
    "fr": "<svg class=\"flg\" viewBox=\"0 0 30 20\" aria-label=\"France\"><rect width=\"10\" height=\"20\" fill=\"#002395\"/><rect x=\"10\" width=\"10\" height=\"20\" fill=\"#fff\"/><rect x=\"20\" width=\"10\" height=\"20\" fill=\"#ed2939\"/></svg>",
    "de": "<svg class=\"flg\" viewBox=\"0 0 30 20\" aria-label=\"Germany\"><rect width=\"30\" height=\"6.67\" fill=\"#000\"/><rect y=\"6.67\" width=\"30\" height=\"6.67\" fill=\"#dd0000\"/><rect y=\"13.33\" width=\"30\" height=\"6.67\" fill=\"#ffce00\"/></svg>",
    "nl": "<svg class=\"flg\" viewBox=\"0 0 30 20\" aria-label=\"Netherlands\"><rect width=\"30\" height=\"6.67\" fill=\"#ae1c28\"/><rect y=\"6.67\" width=\"30\" height=\"6.67\" fill=\"#fff\"/><rect y=\"13.33\" width=\"30\" height=\"6.67\" fill=\"#21468b\"/></svg>",
    "be": "<svg class=\"flg\" viewBox=\"0 0 30 20\" aria-label=\"Belgium\"><rect width=\"10\" height=\"20\" fill=\"#000\"/><rect x=\"10\" width=\"10\" height=\"20\" fill=\"#fae042\"/><rect x=\"20\" width=\"10\" height=\"20\" fill=\"#ed2939\"/></svg>",
    "ch": "<svg class=\"flg\" viewBox=\"0 0 30 20\" aria-label=\"Switzerland\"><rect width=\"30\" height=\"20\" fill=\"#d52b1e\"/><rect x=\"13\" y=\"4\" width=\"4\" height=\"12\" fill=\"#fff\"/><rect x=\"9\" y=\"8\" width=\"12\" height=\"4\" fill=\"#fff\"/></svg>",
    "pt": "<svg class=\"flg\" viewBox=\"0 0 30 20\" aria-label=\"Portugal\"><rect width=\"12\" height=\"20\" fill=\"#046a38\"/><rect x=\"12\" width=\"18\" height=\"20\" fill=\"#da291c\"/><circle cx=\"12\" cy=\"10\" r=\"3.6\" fill=\"#ffe900\"/><circle cx=\"12\" cy=\"10\" r=\"1.7\" fill=\"#da291c\"/></svg>",
    "es": "<svg class=\"flg\" viewBox=\"0 0 30 20\" aria-label=\"Spain\"><rect width=\"30\" height=\"5\" fill=\"#aa151b\"/><rect y=\"5\" width=\"30\" height=\"10\" fill=\"#f1bf00\"/><rect y=\"15\" width=\"30\" height=\"5\" fill=\"#aa151b\"/><circle cx=\"8\" cy=\"10\" r=\"2.2\" fill=\"#aa151b\"/></svg>",
    "it": "<svg class=\"flg\" viewBox=\"0 0 30 20\" aria-label=\"Italy\"><rect width=\"10\" height=\"20\" fill=\"#009246\"/><rect x=\"10\" width=\"10\" height=\"20\" fill=\"#fff\"/><rect x=\"20\" width=\"10\" height=\"20\" fill=\"#ce2b37\"/></svg>",
    "su": "<svg class=\"flg\" viewBox=\"0 0 30 20\" aria-label=\"Soviet Union\"><rect width=\"30\" height=\"20\" fill=\"#cc0000\"/><polygon fill=\"#ffd700\" points=\"8.50,2.50 9.56,5.04 12.30,5.26 10.21,7.06 10.85,9.74 8.50,8.30 6.15,9.74 6.79,7.06 4.70,5.26 7.44,5.04\"/><path d=\"M12 15c4.5 2 9-1 10.5-6\" fill=\"none\" stroke=\"#ffd700\" stroke-width=\"1.7\" stroke-linecap=\"round\"/><path d=\"M13 15.5l6.5-7.5\" stroke=\"#ffd700\" stroke-width=\"2\" stroke-linecap=\"round\"/></svg>",
    "pl": "<svg class=\"flg\" viewBox=\"0 0 30 20\" aria-label=\"Poland\"><rect width=\"30\" height=\"10\" fill=\"#fff\"/><rect y=\"10\" width=\"30\" height=\"10\" fill=\"#dc143c\"/></svg>",
    "dd": "<svg class=\"flg\" viewBox=\"0 0 30 20\" aria-label=\"East Germany\"><rect width=\"30\" height=\"6.67\" fill=\"#000\"/><rect y=\"6.67\" width=\"30\" height=\"6.67\" fill=\"#dd0000\"/><rect y=\"13.33\" width=\"30\" height=\"6.67\" fill=\"#ffce00\"/><circle cx=\"15\" cy=\"10\" r=\"3.4\" fill=\"#ffce00\" stroke=\"#000\" stroke-width=\".8\"/><circle cx=\"15\" cy=\"10\" r=\"1.4\" fill=\"#dd0000\"/></svg>",
    "cs": "<svg class=\"flg\" viewBox=\"0 0 30 20\" aria-label=\"Czechoslovakia\"><rect width=\"30\" height=\"10\" fill=\"#fff\"/><rect y=\"10\" width=\"30\" height=\"10\" fill=\"#d7141a\"/><polygon points=\"0,0 12,10 0,20\" fill=\"#11457e\"/></svg>",
    "hu": "<svg class=\"flg\" viewBox=\"0 0 30 20\" aria-label=\"Hungary\"><rect width=\"30\" height=\"6.67\" fill=\"#ce2939\"/><rect y=\"6.67\" width=\"30\" height=\"6.67\" fill=\"#fff\"/><rect y=\"13.33\" width=\"30\" height=\"6.67\" fill=\"#477050\"/></svg>",
    "ro": "<svg class=\"flg\" viewBox=\"0 0 30 20\" aria-label=\"Romania\"><rect width=\"10\" height=\"20\" fill=\"#002b7f\"/><rect x=\"10\" width=\"10\" height=\"20\" fill=\"#fcd116\"/><rect x=\"20\" width=\"10\" height=\"20\" fill=\"#ce1126\"/></svg>",
    "bg": "<svg class=\"flg\" viewBox=\"0 0 30 20\" aria-label=\"Bulgaria\"><rect width=\"30\" height=\"6.67\" fill=\"#fff\"/><rect y=\"6.67\" width=\"30\" height=\"6.67\" fill=\"#00966e\"/><rect y=\"13.33\" width=\"30\" height=\"6.67\" fill=\"#d62612\"/></svg>",
    "we": "<svg class=\"flg\" viewBox=\"0 0 30 20\" aria-label=\"West Europe\"><rect width=\"30\" height=\"20\" fill=\"#003399\"/><circle cx=\"15.00\" cy=\"4.40\" r=\".95\" fill=\"#ffcc00\"/><circle cx=\"17.80\" cy=\"5.15\" r=\".95\" fill=\"#ffcc00\"/><circle cx=\"19.85\" cy=\"7.20\" r=\".95\" fill=\"#ffcc00\"/><circle cx=\"20.60\" cy=\"10.00\" r=\".95\" fill=\"#ffcc00\"/><circle cx=\"19.85\" cy=\"12.80\" r=\".95\" fill=\"#ffcc00\"/><circle cx=\"17.80\" cy=\"14.85\" r=\".95\" fill=\"#ffcc00\"/><circle cx=\"15.00\" cy=\"15.60\" r=\".95\" fill=\"#ffcc00\"/><circle cx=\"12.20\" cy=\"14.85\" r=\".95\" fill=\"#ffcc00\"/><circle cx=\"10.15\" cy=\"12.80\" r=\".95\" fill=\"#ffcc00\"/><circle cx=\"9.40\" cy=\"10.00\" r=\".95\" fill=\"#ffcc00\"/><circle cx=\"10.15\" cy=\"7.20\" r=\".95\" fill=\"#ffcc00\"/><circle cx=\"12.20\" cy=\"5.15\" r=\".95\" fill=\"#ffcc00\"/></svg>",
    "ussr": "<svg class=\"flg\" viewBox=\"0 0 30 20\" aria-label=\"USSR\"><rect width=\"30\" height=\"20\" fill=\"#b3131b\"/><polygon fill=\"#ffd700\" points=\"15.00,4.50 16.45,8.00 20.23,8.30 17.35,10.76 18.23,14.45 15.00,12.47 11.77,14.45 12.65,10.76 9.77,8.30 13.55,8.00\"/><circle cx=\"15\" cy=\"10\" r=\"2.4\" fill=\"#b3131b\"/></svg>"
  });
  Object.assign(FLAG_SVG, {
    "famous": "<svg class=\"flg\" viewBox=\"0 0 30 20\" aria-label=\"Famous Places\"><rect width=\"30\" height=\"20\" fill=\"#176b87\"/><circle cx=\"15\" cy=\"10\" r=\"7\" fill=\"#7dd3c7\" stroke=\"#fff\" stroke-width=\"1.2\"/><ellipse cx=\"15\" cy=\"10\" rx=\"3\" ry=\"7\" fill=\"none\" stroke=\"#176b87\" stroke-width=\"1.1\"/><path d=\"M8 10h14M10 6h10M10 14h10\" stroke=\"#176b87\" stroke-width=\"1\"/></svg>",
    "sensitive": "<svg class=\"flg\" viewBox=\"0 0 30 20\" aria-label=\"Sensitive\"><rect width=\"30\" height=\"20\" fill=\"#703887\"/><path d=\"M16.5 3 9 11h5l-1.5 6L22 8h-5.5z\" fill=\"#fff\"/></svg>"
  });
  FLAG_SVG.ru = "<svg class=\"flg\" viewBox=\"0 0 30 20\" aria-label=\"Russia\"><rect width=\"30\" height=\"20\" fill=\"#fff\"/><rect y=\"6.6667\" width=\"30\" height=\"6.6667\" fill=\"#0039a6\"/><rect y=\"13.3333\" width=\"30\" height=\"6.6667\" fill=\"#d52b1e\"/></svg>";
  function flag(c) { return FLAG_SVG[c] || "🏳️"; }

  // cross-offs are local to this phone, per room + round
  function crossKey() { return state ? state.code + ":" + (state.round ? state.round.no : 0) : ""; }
  function loadCrossed() {
    try { var all = JSON.parse(localStorage.getItem(CROSS) || "{}"); crossed = all[crossKey()] || {}; } catch (e) { crossed = {}; }
  }
  function saveCrossed() {
    try {
      var all = JSON.parse(localStorage.getItem(CROSS) || "{}");
      var keys = Object.keys(all);
      if (keys.length > 12) keys.slice(0, keys.length - 12).forEach(function (k) { delete all[k]; });
      all[crossKey()] = crossed;
      localStorage.setItem(CROSS, JSON.stringify(all));
    } catch (e) {}
  }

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
    return rpc(fn, a);
  }

  // ---------- polling ----------
  function startPolling() { stopPolling(); pollTimer = setInterval(refresh, POLL_MS); }
  function stopPolling() { if (pollTimer) clearInterval(pollTimer); pollTimer = null; }
  var refreshing = false;
  function refresh() {
    if (!session || refreshing || busy) return Promise.resolve();
    refreshing = true;
    return authed("spyfall_state").then(function (s) {
      offline = false;
      applyState(s);
    }).catch(function (e) {
      if (/not in this room|Room not found|Missing player/i.test(e.message || "")) {
        saveSession(null); state = null; view = "home"; stopPolling();
        homeError = "That room has ended.";
        render(true);
      } else {
        if (!offline) { offline = true; render(true); }
      }
    }).then(function () { refreshing = false; });
  }

  function applyState(s) {
    var prevPhase = state && state.phase;
    var prevRound = state && state.round && state.round.no;
    var prevCode = state && state.code;
    if (s.serverNow) { clockOffset = new Date(s.serverNow).getTime() - Date.now(); recvAt = Date.now(); }
    state = s;
    view = "room";
    if (prevCode !== s.code || prevRound !== (s.round && s.round.no) || (prevPhase && prevPhase !== s.phase && s.phase === "playing")) {
      peeking = false; guessOpen = false; guessPick = null; confirmReveal = false;
    }
    loadCrossed();
    render(false);
  }

  function act(fn, extra, okMsg) {
    if (busy) return Promise.resolve();
    busy = true; render(true);
    return authed(fn, extra).then(function (s) {
      busy = false;
      applyState(s);
      if (okMsg) toast(okMsg);
    }).catch(function (e) {
      busy = false;
      toast(cleanError(e));
      render(true);
      refresh();
    });
  }

  // ---------- timer ----------
  function remainingMs() {
    if (!state || !state.round) return 0;
    var r = state.round;
    var extra = 0;
    if (state.phase === "playing" && !r.paused) extra = Math.max(0, Date.now() - recvAt);
    return Math.max(0, r.durationSec * 1000 - (r.elapsedMs + extra));
  }
  function fmt(ms) {
    var s = Math.ceil(ms / 1000);
    var m = Math.floor(s / 60); s = s % 60;
    return m + ":" + (s < 10 ? "0" : "") + s;
  }
  setInterval(function () {
    var el = document.getElementById("timer-val");
    if (!el || !state || !state.round) return;
    var rem = remainingMs();
    el.textContent = fmt(rem);
    var box = document.getElementById("timer");
    if (box) { box.classList.toggle("low", rem < 60000 && state.phase === "playing"); }
    if (state.phase === "playing" && !state.round.paused && rem <= 0) refresh();
  }, 250);

  // ---------- rendering ----------
  function sig() {
    if (view !== "room" || !state) return JSON.stringify(["home", homeTab, pendingRoom, homeError, busy, !!session]);
    return JSON.stringify([state, busy, offline, peeking, guessOpen, guessPick, confirmReveal, crossed]);
  }
  function captureInputs() {
    var n = document.getElementById("inp-name"); if (n) draft.name = n.value;
    var c = document.getElementById("inp-code"); if (c) draft.code = c.value;
  }
  function render(force) {
    var s = sig();
    if (!force && s === lastSig) return;
    captureInputs();
    lastSig = s;
    app.innerHTML = (offline ? '<div class="offline">Reconnecting…</div>' : "") + (view === "room" && state ? renderRoom() : renderHome());
    if (view === "room" && state && state.phase === "lobby") drawQr();
    if (guessOpen) drawGuessQrNothing();
  }
  function drawGuessQrNothing() {}

  function renderHome() {
    var joinMode = homeTab === "join";
    var h = '<div class="hero"><div class="spy">🕵️</div><h1 class="display">SPYFALL</h1>' +
      '<div class="edition">' + flag('vn') + ' Vietnam · ' + flag('us') + ' USA · ' + flag('jp') + ' Japan · ' + flag('we') + ' West Europe · ' + flag('ussr') + ' USSR · ' + flag('famous') + ' Famous Places · ' + flag('sensitive') + ' Sensitive</div>' +
      '<p>Everyone knows the secret location — except the spy. Ask sneaky questions, blend in, and figure out who doesn\'t belong.</p></div>';
    if (session && !pendingRoom) {
      h += '<div class="card"><h2>Welcome back' + (session.name ? ", " + esc(session.name) : "") + '!</h2><p class="hint" style="text-align:left">You were in room <b>' + esc(session.code) + '</b>.</p>' +
        '<button class="btn primary mt" data-act="rejoin">Rejoin room ' + esc(session.code) + '</button>' +
        '<button class="btn ghost mt" data-act="forget">Leave that room</button></div>';
    }
    h += '<div class="tabs"><button data-act="tab-host" class="' + (!joinMode ? "on" : "") + '">🎤 Host a Room</button>' +
      '<button data-act="tab-join" class="' + (joinMode ? "on" : "") + '">🔑 Join a Room</button></div>';
    h += '<form class="card" data-form="' + (joinMode ? "join" : "host") + '" autocomplete="off">';
    if (joinMode) {
      if (pendingRoom) {
        h += '<h2 style="text-align:center">Joining room</h2><div class="roomcode" id="pending-code">' + esc(pendingRoom) + '</div>';
      } else {
        h += '<label class="lbl" for="inp-code">Room code</label><input id="inp-code" class="code" type="text" maxlength="4" autocapitalize="characters" placeholder="ABCD" value="' + esc(draft.code) + '">';
      }
    }
    h += '<label class="lbl" for="inp-name">Your name</label><input id="inp-name" type="text" maxlength="20" placeholder="e.g. Mike" value="' + esc(draft.name) + '">';
    h += '<button class="btn ' + (joinMode ? "cyan" : "primary") + ' mt" type="submit"' + (busy ? " disabled" : "") + '>' + (joinMode ? "Join Room" : "Create Room") + '</button>';
    if (homeError) h += '<div class="err">' + esc(homeError) + '</div>';
    h += '</form>';
    h += '<div class="card"><h3>How to play</h3><ol class="rules">' +
      '<li>3–10 players (2 works for testing). Everyone scans the QR code to join.</li>' +
      '<li>All players see the secret location and a role — except the spy, who sees nothing.</li>' +
      '<li>Take turns asking each other questions about the location. The spy tries to blend in and figure out where you are.</li>' +
      '<li>Vote to accuse someone, or the spy can guess the location to steal the win!</li></ol></div>';
    h += '<div class="foot">2–10 players · No app needed</div>';
    return h;
  }

  function topbar() {
    return '<div class="topbar"><div class="brand">🕵️ SPY<span>FALL</span> ' + flag('vn') + flag('us') + flag('jp') + flag('we') + flag('ussr') + '</div><button class="linkbtn" data-act="leave">Leave room</button></div>';
  }

  function playerList(showScore) {
    return '<ul class="players">' + state.players.map(function (p) {
      return '<li>' + avatar(p) + '<span class="nm">' + esc(p.name) + (p.id === state.you.id ? " (you)" : "") + '</span>' +
        (p.isLeader ? '<span class="tag">👑 Leader</span>' : "") +
        (showScore ? '<span class="sc">' + p.score + ' pt</span>' : "") + '</li>';
    }).join("") + '</ul>';
  }

  function renderLobby() {
    var me = state.you, st = state.settings, leader = me.isLeader;
    var n = state.players.length;
    var h = topbar();
    h += '<div class="card" style="text-align:center"><h3>Room code</h3><div class="roomcode" id="room-code">' + esc(state.code) + '</div>' +
      '<div class="qrwrap"><div class="qr" id="qr"></div></div>' +
      '<div class="joinurl" id="join-url"></div>' +
      '<div class="row mt"><button class="btn small ghost" data-act="copy" style="flex:1">🔗 Copy Link</button>' +
      (navigator.share ? '<button class="btn small ghost" data-act="share-link" style="flex:1">📤 Share Link</button>' : "") + '</div>' +
      '<p class="hint">Scan the QR code or share the link to join!</p></div>';
    h += '<div class="card"><h2>Players (' + n + '/10)</h2>' + playerList(true) + (n < 2 ? '<p class="hint">Waiting for at least one more player…</p>' : "") + '</div>';

    h += packPicker();
    h += '<h2 style="margin-top:16px">Number of spies</h2><div class="opts">' +
      [1, 2].map(function (k) { return '<button class="chip' + (st.spyCount === k ? " on" : "") + '" data-act="spies" data-n="' + k + '"' + (leader ? "" : " disabled") + '>' + (k === 1 ? "🕵️ 1 Spy" : "🕵️🕵️ 2 Spies") + '</button>'; }).join("") + '</div>';
    h += '<h2 style="margin-top:16px">Round timer</h2><div class="opts">' +
      [6, 8, 10].map(function (k) { return '<button class="chip' + (st.timerMinutes === k ? " on" : "") + '" data-act="timer" data-n="' + k + '"' + (leader ? "" : " disabled") + '>⏱ ' + k + ' min' + (k === 8 ? " ★" : "") + '</button>'; }).join("") + '</div>';
    if (!leader) h += '<p class="hint">Only the Room Leader can change these.</p>';
    h += '</div>';

    if (leader) {
      h += '<button class="btn primary mt" data-act="start"' + (n < 2 || busy ? " disabled" : "") + '>▶ Start Game</button>';
      if (n < 2) h += '<p class="hint">Need at least 2 players to start.</p>';
    } else {
      var lname = (state.players.filter(function (p) { return p.isLeader; })[0] || {}).name || "the leader";
      h += '<div class="card" style="text-align:center">⏳ Waiting for <b>' + esc(lname) + '</b> to start the game…</div>';
    }
    return h;
  }

  function drawQr() {
    var box = document.getElementById("qr");
    if (!box) return;
    var url = joinUrl(state.code);
    box.setAttribute("data-url", url);
    var u = document.getElementById("join-url"); if (u) u.textContent = url;
    try {
      var q = qrcode(0, "M");
      q.addData(url); q.make();
      var n = q.getModuleCount();
      var path = "";
      for (var r = 0; r < n; r++) for (var c = 0; c < n; c++) if (q.isDark(r, c)) path += "M" + c + " " + r + "h1v1h-1z";
      var quiet = 2;
      box.innerHTML = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="' + (-quiet) + " " + (-quiet) + " " + (n + quiet * 2) + " " + (n + quiet * 2) + '" data-modules="' + n + '" role="img" aria-label="QR code to join room ' + esc(state.code) + '"><rect x="' + (-quiet) + '" y="' + (-quiet) + '" width="' + (n + quiet * 2) + '" height="' + (n + quiet * 2) + '" fill="#fff"/><path d="' + path + '" fill="#000"/></svg>';
    } catch (e) { box.textContent = url; }
  }

  function locationGrid(mode) {
    // mode: cross | guess
    var h = '<div class="grid" id="loc-grid">';
    var last = null;
    state.locations.forEach(function (l) {
      if (l.country !== last) { h += '<div class="grouplbl">' + flag(l.country) + " " + CNAMES[l.country] + '</div>'; last = l.country; }
      var cls = "loc";
      if (mode === "cross" && crossed[l.id]) cls += " crossed";
      if (mode === "guess" && guessPick === l.id) cls += " guess";
      if (mode === "answer") cls += "";
      h += '<button class="' + cls + '" data-act="' + (mode === "guess" ? "guess-pick" : "cross") + '" data-id="' + esc(l.id) + '"><span class="fl">' + flag(l.country) + '</span><span class="nm">' + esc(l.emoji ? l.emoji + " " : "") + esc(l.name) + '</span></button>';
    });
    return h + '</div>';
  }

  function renderPlaying() {
    var me = state.you, r = state.round, leader = me.isLeader;
    var rem = remainingMs();
    var h = topbar();
    h += '<div class="timer' + (r.paused ? " paused" : "") + (rem < 60000 ? " low" : "") + '" id="timer"><span class="t" id="timer-val">' + fmt(rem) + '</span>' +
      (r.paused ? '<span class="badge">⏸ Paused</span>' : "") + '<span class="badge">Round ' + r.no + '</span><span class="badge">' + (r.spyCount > 1 ? "🕵️🕵️ 2 spies" : "🕵️ 1 spy") + '</span></div>';
    if (r.firstAskerName) {
      h += '<div class="asker">🎤 <b>' + esc(r.firstAskerId === me.id ? "You ask" : r.firstAskerName + " asks") + '</b> the first question' + (r.firstAskerId === me.id ? "!" : "") + '</div>';
    }
    // secret card
    if (me.isSpy) {
      h += '<div class="secret isspy' + (peeking ? " peek" : "") + '" id="secret" data-act="peek"><div class="inner"><div class="flag">🕵️</div><div class="loc">YOU ARE THE SPY</div>' +
        '<div class="sub">Blend in! Figure out the location before time runs out.</div>' +
        (me.fellowSpies && me.fellowSpies.length ? '<div class="sub">Your fellow spy: <b>' + me.fellowSpies.map(esc).join(", ") + '</b></div>' : "") +
        '</div><div class="shield"><div class="eye">🙈</div><div class="t1">Tap to peek</div><div class="t2">Keep your screen private!</div></div>' +
        (peeking ? '<div class="peektip">Tap to hide</div>' : "") + '</div>';
    } else {
      h += '<div class="secret' + (peeking ? " peek" : "") + '" id="secret" data-act="peek"><div class="inner"><div class="flag">' + flag(r.country) + '</div>' +
        '<div class="loc">' + esc(r.emoji ? r.emoji + " " : "") + esc(r.locationName) + '</div>' +
        '<div class="rolelbl">Your role</div><div class="role">' + esc(me.role || "Local") + '</div>' +
        '</div><div class="shield"><div class="eye">🙈</div><div class="t1">Tap to peek</div><div class="t2">Keep your screen private!</div></div>' +
        (peeking ? '<div class="peektip">Tap to hide</div>' : "") + '</div>';
    }

    h += '<div class="card"><h2>Locations <span class="badge">tap to cross off</span></h2>' + locationGrid("cross") +
      '<div class="row mt"><button class="btn small ghost" data-act="uncross" style="flex:1">↺ Reset cross-offs</button></div></div>';

    if (me.isSpy) h += '<button class="btn pink mt" data-act="guess-open">🕵️ Guess Location</button>';

    // voting
    var voted = state.players.filter(function (p) { return p.voteFor; }).length;
    h += '<div class="card"><h2>🗳️ Accuse someone <span class="badge">' + voted + '/' + state.players.length + ' voted</span></h2><ul class="vote">';
    state.players.forEach(function (p) {
      var votes = state.players.filter(function (x) { return x.voteFor === p.id; }).length;
      var mine = me.voteFor === p.id;
      h += '<li class="' + (mine ? "picked" : "") + '">' + avatar(p) + '<span class="nm">' + esc(p.name) + (p.id === me.id ? " (you)" : "") + (p.isLeader ? " 👑" : "") + '</span>' +
        (votes ? '<span class="votes">' + votes + ' vote' + (votes > 1 ? "s" : "") + '</span>' : "") +
        (p.id !== me.id ? '<button class="btn small' + (mine ? " pink" : "") + '" data-act="vote" data-id="' + esc(p.id) + '">' + (mine ? "✓ Voted" : "Vote") + '</button>' : "") + '</li>';
    });
    h += '</ul><p class="hint">When everyone has voted, a majority accusation ends the round.</p></div>';

    h += '<div class="card"><h2>Players</h2>' + playerList(true) + '</div>';

    if (leader) {
      h += '<div class="row mt"><button class="btn" data-act="' + (r.paused ? "resume" : "pause") + '">' + (r.paused ? "▶ Resume" : "⏸ Pause") + '</button>' +
        '<button class="btn danger" data-act="reveal-ask">⏹ End Round / Reveal</button></div>';
      if (confirmReveal) {
        h += '<div class="card" style="text-align:center"><b>End the round and reveal the spy?</b><div class="row mt"><button class="btn ghost" data-act="reveal-cancel">Cancel</button><button class="btn danger" data-act="reveal">Yes, reveal</button></div></div>';
      }
    }

    if (guessOpen) {
      h += '<div class="modal" data-act="guess-close"><div class="sheet" data-stop="1"><h2>🕵️ Where are we?</h2><p class="hint" style="margin-top:0">Guess right and the spy steals the win. Guess wrong and the locals win.</p>' +
        locationGrid("guess") +
        '<div class="row mt"><button class="btn ghost" data-act="guess-close">Cancel</button><button class="btn pink" data-act="guess-confirm"' + (guessPick ? "" : " disabled") + '>Lock in guess</button></div></div></div>';
    }
    return h;
  }

  function packPicker() {
    var me = state.you, st = state.settings, leader = me.isLeader, h = '';
    var packs = st.packs || [];
    h += '<div class="card' + (leader ? "" : " readonly") + '"><h2>Location packs</h2><div class="opts">';
    ALL_PACKS.map(function (c) { return [c]; }).forEach(function (x) {
      var c = x[0], on = packs.indexOf(c) >= 0;
      h += '<button class="chip pack' + (on ? " on" : "") + '" data-act="pack" data-c="' + c + '"' + (leader ? "" : " disabled") + '>' + (on ? "✓ " : "") + flag(c) + " " + CNAMES[c] + '</button>';
    });
    var all = ALL_PACKS.every(function (c) { return packs.indexOf(c) >= 0; });
    h += '<button class="chip pack' + (all ? " on" : "") + '" data-act="pack-all"' + (leader ? "" : " disabled") + '>' + (all ? "🌏 All Mixed (7 packs)" : "🌏 Mix all (7 packs)") + '</button>';
    h += '</div><p class="hint" id="loc-count">' + state.locations.length + ' locations in play</p>';
    return h;
  }

  function renderReveal() {
    var r = state.round, me = state.you, leader = me.isLeader;
    var spies = r.spies || [];
    var h = topbar();
    h += '<div class="card reveal-head"><div class="big">' + flag(r.country) + '</div><div class="hint" style="margin:0">The secret location was</div>' +
      '<div class="loc">' + esc(r.emoji ? r.emoji + " " : "") + esc(r.locationName) + '</div>' +
      '<div class="outcome ' + esc(r.outcome || "") + '">' + (r.outcome === "spies" ? "🕵️ " : r.outcome === "locals" ? "🎉 " : "🔎 ") + esc(r.reason || "") + '</div>' +
      '<p class="hint">' + (spies.length > 1 ? "The spies were " : "The spy was ") + '<b>' + spies.map(function (s) { return esc(s.name); }).join(" & ") + '</b></p></div>';
    h += '<div class="card"><h2>Everyone\'s roles</h2><ul class="roles">' + state.players.map(function (p) {
      return '<li class="' + (p.isSpy ? "spy" : "") + '">' + avatar(p, p.isSpy) + '<span class="nm">' + esc(p.name) + (p.id === me.id ? " (you)" : "") + '</span>' +
        '<span class="rl">' + (p.isSpy ? "🕵️ SPY" : esc(p.role || "")) + '</span><span class="sc">' + p.score + ' pt</span></li>';
    }).join("") + '</ul></div>';
    var picker = packPicker().replace('<div class="card', '<div id="next-packs" class="mt card');
    picker = picker.replace('<h2>Location packs</h2>', '<h2>Location packs for next round</h2>');
    picker = picker.replace(' locations in play</p>', ' locations in the next round</p>');
    if (!leader) picker += '<p class="hint" style="text-align:center">Only the Room Leader can change these.</p>';
    h += picker + '</div>';
    if (leader) {
      h += '<button class="btn primary mt" data-act="start"' + (busy ? " disabled" : "") + '>🔁 New Round (Keep Room)</button>';
      h += '<button class="btn ghost mt" data-act="lobby">⚙ Back to Lobby (settings / new players)</button>';
    } else {
      h += '<div class="card" style="text-align:center">⏳ Waiting for the Room Leader to start the next round…</div>';
    }
    return h;
  }

  function renderRoom() {
    if (state.phase === "lobby") return renderLobby();
    if (state.phase === "playing") return renderPlaying();
    return renderReveal();
  }

  // ---------- events ----------
  function enterRoom(s, name) {
    saveSession({ code: s.code, token: session && session.token && session._pending ? session.token : currentToken, name: name, playerId: s.playerId });
    pendingRoom = ""; homeError = "";
    try { history.replaceState(null, "", joinUrl(s.code)); } catch (e) {}
    applyState(s);
    startPolling();
  }
  var currentToken = "";

  function doHost(name) {
    currentToken = newToken();
    busy = true; homeError = ""; render(true);
    rpc("spyfall_create_room", { p_name: name, p_token: currentToken }).then(function (s) {
      busy = false; enterRoom(s, name);
    }).catch(function (e) { busy = false; homeError = cleanError(e); render(true); });
  }
  function doJoin(code, name) {
    code = String(code || "").toUpperCase().replace(/[^A-Z]/g, "").slice(0, 4);
    if (code.length !== 4) { homeError = "Enter the 4-letter room code."; render(true); return; }
    // if we already have a session for this room, rejoin with it
    currentToken = (session && session.code === code && session.token) ? session.token : newToken();
    busy = true; homeError = ""; render(true);
    rpc("spyfall_join_room", { p_code: code, p_name: name, p_token: currentToken }).then(function (s) {
      busy = false; enterRoom(s, name);
    }).catch(function (e) { busy = false; homeError = cleanError(e); render(true); });
  }

  app.addEventListener("submit", function (ev) {
    var f = ev.target.closest("form");
    if (!f) return;
    ev.preventDefault();
    captureInputs();
    var name = (draft.name || "").trim();
    if (!name) { homeError = "Enter your name."; render(true); return; }
    if (f.getAttribute("data-form") === "host") doHost(name);
    else doJoin(pendingRoom || draft.code, name);
  });

  app.addEventListener("click", function (ev) {
    var t = ev.target.closest("[data-act]");
    if (!t) return;
    var a = t.getAttribute("data-act");
    if (a === "guess-close" && ev.target.closest("[data-stop]") && !t.hasAttribute("data-stop") === false && ev.target !== t && t.classList.contains("modal")) {
      // clicked inside sheet but not on a button: ignore
      if (!ev.target.closest("button")) return;
    }
    if (a === "tab-host") { homeTab = "host"; homeError = ""; render(true); }
    else if (a === "tab-join") { homeTab = "join"; homeError = ""; render(true); }
    else if (a === "rejoin") {
      busy = true; render(true);
      authed("spyfall_state").then(function (s) { busy = false; applyState(s); startPolling(); }).catch(function (e) {
        busy = false; saveSession(null); homeError = cleanError(e); render(true);
      });
    }
    else if (a === "forget") { saveSession(null); render(true); }
    else if (a === "leave") {
      if (!confirm("Leave this room?")) return;
      saveSession(null); state = null; view = "home"; stopPolling(); peeking = false; guessOpen = false;
      try { history.replaceState(null, "", location.pathname); } catch (e) {}
      render(true);
    }
    else if (a === "copy") {
      var url = joinUrl(state.code);
      var done = function () { toast("Link copied!"); };
      if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(url).then(done, function () { fallbackCopy(url); done(); });
      else { fallbackCopy(url); done(); }
    }
    else if (a === "share-link") {
      navigator.share({ title: "Spyfall VN · USA · JP · West Europe · USSR · Famous Places · Sensitive", text: "Join my Spyfall room " + state.code, url: joinUrl(state.code) }).catch(function () {});
    }
    else if (a === "pack") {
      var c = t.getAttribute("data-c"), packs = (state.settings.packs || []).slice();
      var i = packs.indexOf(c);
      if (i >= 0) packs.splice(i, 1); else packs.push(c);
      if (!packs.length) { toast("Keep at least one pack!"); return; }
      act("spyfall_settings", { p_packs: packs, p_spy_count: state.settings.spyCount, p_timer_minutes: state.settings.timerMinutes });
    }
    else if (a === "pack-all") act("spyfall_settings", { p_packs: ALL_PACKS.slice(), p_spy_count: state.settings.spyCount, p_timer_minutes: state.settings.timerMinutes });
    else if (a === "spies") act("spyfall_settings", { p_packs: state.settings.packs, p_spy_count: +t.getAttribute("data-n"), p_timer_minutes: state.settings.timerMinutes });
    else if (a === "timer") act("spyfall_settings", { p_packs: state.settings.packs, p_spy_count: state.settings.spyCount, p_timer_minutes: +t.getAttribute("data-n") });
    else if (a === "start") act("spyfall_start");
    else if (a === "lobby") act("spyfall_lobby");
    else if (a === "pause") act("spyfall_pause", { p_pause: true });
    else if (a === "resume") act("spyfall_pause", { p_pause: false });
    else if (a === "reveal-ask") { confirmReveal = true; render(true); }
    else if (a === "reveal-cancel") { confirmReveal = false; render(true); }
    else if (a === "reveal") { confirmReveal = false; act("spyfall_reveal"); }
    else if (a === "peek") { peeking = !peeking; render(true); }
    else if (a === "cross") { var id = t.getAttribute("data-id"); if (crossed[id]) delete crossed[id]; else crossed[id] = 1; saveCrossed(); render(true); }
    else if (a === "uncross") { crossed = {}; saveCrossed(); render(true); }
    else if (a === "vote") {
      var pid = t.getAttribute("data-id");
      act("spyfall_vote", { p_target: state.you.voteFor === pid ? null : pid });
    }
    else if (a === "guess-open") { guessOpen = true; guessPick = null; render(true); }
    else if (a === "guess-close") { if (t.classList.contains("modal") && ev.target !== t) return; guessOpen = false; render(true); }
    else if (a === "guess-pick") { guessPick = t.getAttribute("data-id"); render(true); }
    else if (a === "guess-confirm") { if (!guessPick) return; guessOpen = false; act("spyfall_guess", { p_location: guessPick }); }
  });

  function fallbackCopy(text) {
    var ta = document.createElement("textarea");
    ta.value = text; ta.style.position = "fixed"; ta.style.opacity = "0";
    document.body.appendChild(ta); ta.select();
    try { document.execCommand("copy"); } catch (e) {}
    document.body.removeChild(ta);
  }

  // hide the secret card when the phone is put away / tab switched
  document.addEventListener("visibilitychange", function () { if (document.hidden && peeking) { peeking = false; render(true); } });

  // ---------- boot ----------
  pendingRoom = roomFromUrl();
  if (pendingRoom) {
    homeTab = "join";
    if (session && session.code !== pendingRoom) {
      // scanning a different room: offer to join it fresh
      session = null;
    }
  }
  render(true);
  if (session && (!pendingRoom || session.code === pendingRoom)) {
    authed("spyfall_state").then(function (s) { applyState(s); startPolling(); }).catch(function (e) {
      if (/not in this room|Room not found|Missing player/i.test(e.message || "")) { saveSession(null); render(true); }
    });
  }

  // debug hook for tests
  window.__spyfall = { getState: function () { return state; }, remainingMs: remainingMs };
})();
