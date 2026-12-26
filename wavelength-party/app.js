/* Wavelength Party — multiplayer rating & guessing game. Supabase RPCs over plain HTTPS, polling sync. */
(function () {
  "use strict";

  var SUPABASE_URL = "https://fkxbqftqxvgqrtvkpglx.supabase.co";
  var SUPABASE_KEY = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImZreGJxZnRxeHZncXJ0dmtwZ2x4Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTI3NDY0MzksImV4cCI6MjEwODMyMjQzOX0.vr-ZWCCLmYlkzGIOpIVq5elFZ-10uijFELNw6ET66Bc";
  var LIVE_URL = "https://michaelyao88.github.io/mikelyaps-shorts/wavelength-party/";
  var POLL_MS = 1500;
  var STORE = "wavelengthParty.session.v1";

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
  var pick = null; // local dial selection
  var pickKey = "";
  var confettiFor = "";

  if (urlRoom) homeTab = "join";
  if (session && urlRoom && session.code !== urlRoom) {
    // scanned a different room: offer to join it
    session = null;
  }
  if (session) view = "room";

  var MODES = [
    { id: "mix", ic: "🎲", name: "Mix All Modes", desc: "Countries, friend ratings & AI clues, shuffled together" },
    { id: "countries", ic: "🌍", name: "Countries: Evil → Good", desc: "Rate countries 1 (Evil) to 10 (Good), then guess a friend's rating" },
    { id: "friends", ic: "🫶", name: "Wavelength: Rate & Guess Friends", desc: "Everyone rates a prompt on a spectrum, then guess the spotlight player" },
    { id: "ai", ic: "🤖", name: "Wavelength + AI Answers", desc: "Classic spectrums with an AI clue. Guess where the AI placed it" }
  ];
  var ROUNDS = [{ n: 5, l: "5" }, { n: 8, l: "8" }, { n: 10, l: "10" }, { n: 0, l: "∞" }];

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
  function kindLabel(k) { return k === "country" ? "🌍 Country rating" : k === "friend" ? "🫶 Friend rating" : "🤖 AI clue"; }
  function roundLabel() {
    if (!state) return "";
    return "Round " + state.roundNo + (state.roundsTotal ? " / " + state.roundsTotal : "");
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
    return rpc(fn, a).then(function (s) { offline = false; setState(s); return s; });
  }

  function setState(s) {
    if (!s) return;
    state = s;
    view = "room";
    var sig = JSON.stringify(s) + "|" + pick + "|" + offline;
    if (sig !== lastSig) { lastSig = sig; render(); }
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
        if (!offline) { offline = true; lastSig = ""; render(); }
      }
    }).then(function () { pollTimer = setTimeout(poll, POLL_MS); });
  }

  function act(fn, extra, after) {
    if (busy || !session) return Promise.resolve();
    busy = true;
    return authed(fn, extra).then(function (s) { if (after) after(s); }).catch(function (e) {
      toast(cleanError(e));
    }).then(function () { busy = false; lastSig = ""; render(); });
  }

  // ---------- dial ----------
  // Semicircle dial. value 1..10 maps across 180deg..0deg.
  function angleFor(v) { return Math.PI - ((v - 1) / 9) * Math.PI; }
  function pt(v, r, cx, cy) { var a = angleFor(v); return [cx + r * Math.cos(a), cy - r * Math.sin(a)]; }
  function arcPath(v1, v2, r, cx, cy) {
    var p1 = pt(v1, r, cx, cy), p2 = pt(v2, r, cx, cy);
    return "M" + p1[0].toFixed(2) + " " + p1[1].toFixed(2) + " A" + r + " " + r + " 0 0 1 " + p2[0].toFixed(2) + " " + p2[1].toFixed(2);
  }
  function dialSvg(opts) {
    // opts: {value, target, guesses:[{name,value,id}], reveal}
    var cx = 200, cy = 190, R = 160, W = 46;
    var cols = ["#ff4f8b", "#ff6f7a", "#ff8f63", "#ffb04f", "#ffd23f", "#e3dc4a", "#b8e356", "#86e36a", "#55e08a", "#3ddc97"];
    var s = '<svg viewBox="0 0 400 215" role="img" aria-label="Wavelength dial from 1 to 10">';
    s += '<defs><linearGradient id="dg" x1="0" x2="1"><stop offset="0" stop-color="#ff4f8b"/><stop offset=".5" stop-color="#ffd23f"/><stop offset="1" stop-color="#3ddc97"/></linearGradient></defs>';
    for (var i = 1; i <= 10; i++) {
      var a1 = i - 0.5, a2 = i + 0.5;
      if (i === 1) a1 = 0.55; if (i === 10) a2 = 10.45;
      s += '<path d="' + arcPath(a1, a2, R, cx, cy) + '" stroke="' + cols[i - 1] + '" stroke-width="' + W + '" fill="none" opacity="' + (opts.reveal || opts.value == null || opts.value === i ? "1" : "0.55") + '"/>';
      var lp = pt(i, R, cx, cy);
      s += '<text x="' + lp[0].toFixed(1) + '" y="' + (lp[1] + 6).toFixed(1) + '" text-anchor="middle" font-family="Fredoka,sans-serif" font-weight="700" font-size="20" fill="#1b1035">' + i + "</text>";
    }
    if (opts.reveal && opts.target != null) {
      // scoring bands around target
      var t = opts.target;
      var lo = Math.max(0.55, t - 0.5), hi = Math.min(10.45, t + 0.5);
      s += '<path d="' + arcPath(lo, hi, R + W / 2 + 8, cx, cy) + '" stroke="#fff" stroke-width="6" fill="none" stroke-linecap="round"/>';
    }
    // needle
    var nv = opts.reveal && opts.target != null ? opts.target : opts.value;
    if (nv != null) {
      var ang = ((nv - 1) / 9) * 180; // rotate from pointing left
      s += '<g class="needle" style="transform:rotate(' + ang.toFixed(2) + 'deg)"><line x1="' + cx + '" y1="' + cy + '" x2="' + (cx - R + W / 2 + 4) + '" y2="' + cy + '" stroke="#fff" stroke-width="7" stroke-linecap="round"/><line x1="' + cx + '" y1="' + cy + '" x2="' + (cx - R + W / 2 + 4) + '" y2="' + cy + '" stroke="#1b1035" stroke-width="2.5" stroke-linecap="round"/></g>';
    }
    s += '<circle cx="' + cx + '" cy="' + cy + '" r="16" fill="#fff"/><circle cx="' + cx + '" cy="' + cy + '" r="8" fill="#1b1035"/>';
    if (opts.reveal && opts.guesses) {
      var groups = {};
      opts.guesses.forEach(function (g) { if (g.value != null) (groups[g.value] = groups[g.value] || []).push(g); });
      Object.keys(groups).forEach(function (v) {
        groups[v].forEach(function (g, idx) {
          var p = pt(Number(v), R + W / 2 + 26 + idx * 30, cx, cy);
          s += '<g class="pin" style="animation-delay:' + (0.3 + idx * 0.1) + 's"><circle cx="' + p[0].toFixed(1) + '" cy="' + p[1].toFixed(1) + '" r="14" fill="' + colorFor(g.id) + '" stroke="#1b1035" stroke-width="2.5"/>' +
            '<text x="' + p[0].toFixed(1) + '" y="' + (p[1] + 5).toFixed(1) + '" text-anchor="middle" font-family="Fredoka,sans-serif" font-weight="700" font-size="15" fill="#1b1035">' + initial(g.name) + "</text></g>";
        });
      });
    }
    s += "</svg>";
    return s;
  }

  function dialBlock(value, interactive) {
    var rd = state.round;
    var h = '<div class="dial" id="dial">' + dialSvg({ value: value }) + "</div>";
    h += '<div class="ends"><div class="end l"><b>1</b>' + esc(rd.left) + '</div><div class="end r"><b>10</b>' + esc(rd.right) + "</div></div>";
    if (interactive) {
      h += '<input class="slider" id="slider" type="range" min="1" max="10" step="1" value="' + (value || 5) + '" aria-label="Pick 1 to 10">';
      h += '<div class="nums">';
      for (var i = 1; i <= 10; i++) {
        var c = ["#ff4f8b", "#ff6f7a", "#ff8f63", "#ffb04f", "#ffd23f", "#e3dc4a", "#b8e356", "#86e36a", "#55e08a", "#3ddc97"][i - 1];
        h += '<button type="button" data-pick="' + i + '" class="' + (value === i ? "sel" : "") + '" style="background:' + c + '">' + i + "</button>";
      }
      h += "</div>";
    }
    return h;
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

  function renderHome() {
    var joinFromQr = homeTab === "join" && urlRoom && draft.code === urlRoom;
    var h = '<div class="logo">🌈 <span>Wavelength Party</span></div>';
    h += '<p class="tag">Rate it 1–10. Guess your friends. Argue about it.</p>';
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
    h += '<div class="card"><b style="font-family:Fredoka,sans-serif;font-size:18px">How to play</b><ol style="margin:8px 0 0;padding-left:20px;font-weight:700;color:var(--muted);line-height:1.5"><li>Scan the QR code to join (2–10 players).</li><li>Everyone secretly rates the prompt from 1 to 10.</li><li>Guess where the spotlight player put it — or where the AI placed its clue.</li><li>Closer guesses score more: exact +4, ±1 +3, ±2 +2, ±3 +1.</li></ol></div>';
    h += '<div class="footer">Made for parties · 2–10 players</div>';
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
    var h = '<div class="card"><div class="roomhead"><div><div class="pill">Room code</div><div class="roomcode" id="room-code">' + esc(state.code) + '</div></div><div class="pill">' + state.players.length + " / 10 players</div></div>";
    h += '<div class="qrwrap"><div id="qr" data-url="' + esc(url) + '"></div><div class="hint">Scan to join · ' + esc(url.replace(/^https:\/\//, "")) + "</div>";
    h += '<div class="row" style="width:100%"><button type="button" class="btn ghost small" data-act="copy">Copy Link</button><button type="button" class="btn ghost small" data-act="copycode">Copy Code</button></div></div></div>';
    h += '<div class="card"><div class="roomhead" style="margin:0"><h2>Players</h2><span class="pill">👑 = Room Leader</span></div>' + playerList(false) + "</div>";

    var mode = MODES.filter(function (m) { return m.id === state.mode; })[0] || MODES[0];
    h += '<div class="card"><h2>Game mode</h2>';
    if (leader) {
      h += '<div class="modes" style="margin-top:10px">';
      MODES.forEach(function (m) {
        h += '<button type="button" class="mode ' + (state.mode === m.id ? "on" : "") + '" data-mode="' + m.id + '"><span class="ic">' + m.ic + "</span><span><b>" + esc(m.name) + "</b><small>" + esc(m.desc) + "</small></span></button>";
      });
      h += '</div><label class="lbl">Rounds</label><div class="seg">';
      ROUNDS.forEach(function (r) { h += '<button type="button" class="' + (state.roundsTotal === r.n ? "on" : "") + '" data-rounds="' + r.n + '">' + r.l + "</button>"; });
      h += "</div>";
    } else {
      h += '<div class="mode on" style="margin-top:10px"><span class="ic">' + mode.ic + "</span><span><b>" + esc(mode.name) + "</b><small>" + esc(mode.desc) + "</small></span></div>";
      h += '<p class="hint">' + (state.roundsTotal ? state.roundsTotal + " rounds" : "Unlimited rounds") + " · Room Leader picks the mode</p>";
    }
    h += "</div>";
    if (leader) {
      var enough = state.players.length >= 2;
      h += '<button type="button" class="btn primary" data-act="start"' + (enough && !busy ? "" : " disabled") + ">Start Game ▶</button>";
      if (!enough) h += '<p class="hint">Waiting for at least one more player…</p>';
    } else {
      h += '<div class="card" style="text-align:center;font-weight:900">Waiting for the Room Leader to start…</div>';
    }
    return h;
  }

  function leaderControls(kind) {
    if (!state.me.isLeader) return "";
    var h = "";
    if (kind === "rating") h += '<button type="button" class="btn ghost" data-act="reveal">Reveal Early → start guessing</button>';
    if (kind === "guessing") h += '<button type="button" class="btn ghost" data-act="reveal">Reveal Early</button>';
    if (kind === "reveal") {
      var last = state.roundsTotal && state.roundNo >= state.roundsTotal;
      h += '<button type="button" class="btn primary" data-act="next">' + (last ? "See Final Scores 🏆" : "Next Round ▶") + "</button>";
    }
    if (!state.roundsTotal && kind === "reveal") h += '<button type="button" class="btn pink" data-act="end">End Game & Show Scores</button>';
    return h;
  }

  function ensurePick(key, fallback) {
    if (pickKey !== key) { pickKey = key; pick = fallback || null; }
    if (pick == null) pick = fallback || 5;
  }

  function renderPlay() {
    var rd = state.round;
    if (!rd) return '<div class="card">Loading round…</div>';
    var h = '<div class="topbar"><span class="kind ' + rd.kind + '">' + kindLabel(rd.kind) + '</span><span class="pill">' + esc(roundLabel()) + '</span><span class="pill">⭐ ' + state.me.score + " pts</span></div>";
    if (state.phase === "rating") h += renderRating(rd);
    else if (state.phase === "guessing") h += renderGuessing(rd);
    else h += renderReveal(rd);
    return h;
  }

  function promptHead(rd) {
    if (rd.kind === "country") return '<div class="prompt">Rate this country</div><div class="subject" id="subject">' + esc(rd.subject) + '</div><p class="hint" style="margin-top:0">1 = Evil · 10 = Good</p>';
    if (rd.kind === "friend") return '<div class="prompt">Where does this land?</div><div class="subject" id="subject">' + esc(rd.subject) + "</div>";
    return '<div class="prompt">Where did the AI put this?</div><div class="clue" id="subject">' + esc(rd.clue || rd.subject) + "</div>";
  }

  function renderRating(rd) {
    var h = '<div class="card">' + promptHead(rd) + '<p class="hint">🤫 Secret rating — nobody sees it until the reveal.</p>';
    if (rd.myRating != null) {
      h += dialBlock(rd.myRating, false);
      h += '<div class="locked">✅ Locked in: ' + rd.myRating + ". Waiting for others…</div>";
    } else {
      ensurePick(rd.id + ":rating", 5);
      h += dialBlock(pick, true);
      h += '<button type="button" class="btn primary" data-act="submit">Lock in ' + pick + " 🔒</button>";
    }
    h += "</div>";
    h += waitingCard();
    h += leaderControls("rating");
    return h;
  }

  function renderGuessing(rd) {
    var h = "";
    var isFeatured = rd.kind !== "ai" && rd.featured && rd.featured.id === state.me.id;
    if (rd.kind !== "ai") {
      h += '<div class="spotlight"><div class="pill">🔦 Spotlight</div><div class="who">' + (isFeatured ? "You're in the spotlight!" : "Where did " + esc(rd.featured ? rd.featured.name : "?") + " rate it?") + "</div>";
      h += '<div style="font-weight:900;margin-top:4px">' + esc(rd.kind === "country" ? rd.subject + " · 1 Evil ↔ 10 Good" : rd.subject + " · 1 " + rd.left + " ↔ 10 " + rd.right) + "</div></div>";
    }
    h += '<div class="card">' + (rd.kind === "ai" ? promptHead(rd) : "");
    if (isFeatured) {
      h += dialBlock(rd.myRating, false);
      h += '<div class="locked">You rated this ' + (rd.myRating != null ? rd.myRating : "—") + ". Everyone else is guessing your rating… 😏</div>";
    } else if (rd.myGuess != null) {
      h += dialBlock(rd.myGuess, false);
      h += '<div class="locked">✅ Guess locked: ' + rd.myGuess + ". Waiting for others…</div>";
    } else {
      ensurePick(rd.id + ":guess", 5);
      if (rd.kind !== "ai") h += "";
      h += dialBlock(pick, true);
      h += '<button type="button" class="btn pink" data-act="submit">Lock guess ' + pick + " 🎯</button>";
    }
    h += "</div>";
    h += waitingCard();
    h += leaderControls("guessing");
    return h;
  }

  function waitingCard() {
    var rd = state.round;
    var w = rd.waitingOn || [];
    var h = '<div class="card" style="text-align:center"><b>' + rd.answered + " / " + rd.needed + " locked in</b>";
    if (w.length) h += '<p class="hint">Waiting on: ' + w.map(esc).join(", ") + "</p>";
    h += "</div>";
    return h;
  }

  function renderReveal(rd) {
    var h = '<div class="card">';
    if (rd.kind === "ai") h += '<div class="prompt">The AI clue</div><div class="clue" id="subject">' + esc(rd.clue || rd.subject) + "</div>";
    else h += '<div class="prompt">' + esc(rd.featured ? rd.featured.name : "?") + " rated</div><div class=\"subject\" id=\"subject\">" + esc(rd.subject) + "</div>";
    h += '<div class="dial">' + dialSvg({ reveal: true, target: rd.target, guesses: rd.guesses || [] }) + "</div>";
    h += '<div class="ends"><div class="end l"><b>1</b>' + esc(rd.left) + '</div><div class="end r"><b>10</b>' + esc(rd.right) + "</div></div>";
    if (rd.target != null) {
      h += '<div class="reveal-target" style="margin-top:8px">' + (rd.kind === "ai" ? "AI target" : esc(rd.featured ? rd.featured.name : "") + "'s rating") + "<b id=\"target\">" + rd.target + "</b></div>";
    } else {
      h += '<div class="reveal-target" style="margin-top:8px">' + esc(rd.featured ? rd.featured.name : "The spotlight player") + " didn't lock a rating — no points this round.</div>";
    }
    if (rd.kind === "ai" && rd.rationale) h += '<div class="why"><small>🤖 AI says</small>' + esc(rd.rationale) + "</div>";
    h += "</div>";

    h += '<div class="card"><h2>Guesses</h2><ul class="list">';
    (rd.guesses || []).forEach(function (g) {
      h += "<li>" + avatar(g) + "<span>" + esc(g.name) + (g.id === state.me.id ? " (you)" : "") + "</span><span class=\"v\">" + (g.value != null ? g.value : "—") + '</span><span class="pts ' + (g.points ? "" : "zero") + '">+' + (g.points || 0) + "</span></li>";
    });
    h += '</ul><div class="legend"><span>Exact +4</span><span>±1 +3</span><span>±2 +2</span><span>±3 +1</span></div></div>';

    if (rd.kind !== "ai") {
      h += '<div class="card"><h2>How everyone rated it</h2><ul class="list">';
      (rd.ratings || []).forEach(function (g) {
        var feat = rd.featured && g.id === rd.featured.id;
        h += "<li>" + avatar(g) + "<span>" + (feat ? "🔦 " : "") + esc(g.name) + (g.id === state.me.id ? " (you)" : "") + "</span><span class=\"v\">" + (g.value != null ? g.value : "—") + "</span></li>";
      });
      h += "</ul></div>";
    }
    h += '<div class="card"><h2>Scores</h2>' + leaderboard(false) + "</div>";
    h += leaderControls("reveal");
    if (!state.me.isLeader) h += '<p class="hint">Waiting for the Room Leader to continue…</p>';
    return h;
  }

  function leaderboard(final) {
    var ps = state.players.slice().sort(function (a, b) { return b.score - a.score; });
    var h = '<ol class="lb">';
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
    if (state.me.isLeader) h += '<button type="button" class="btn primary" data-act="again">Play Again (Keep Room)</button>';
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
    if (t.id === "slider") { pick = Number(t.value); lastSig = ""; render(); }
  });

  document.addEventListener("submit", function (e) {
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
    if (b.dataset.pick) { pick = Number(b.dataset.pick); lastSig = ""; render(); return; }
    var a = b.dataset.act;
    if (!a) {
      if (b.dataset.mode && state && state.me.isLeader) act("spectrum_set_options", { p_mode: b.dataset.mode, p_rounds: state.roundsTotal });
      if (b.dataset.rounds && state && state.me.isLeader) act("spectrum_set_options", { p_mode: state.mode, p_rounds: Number(b.dataset.rounds) });
      return;
    }
    if (a === "copy") copy(joinUrl(state.code), "Link copied!");
    else if (a === "copycode") copy(state.code, "Code copied!");
    else if (a === "start") act("spectrum_start");
    else if (a === "submit") act("spectrum_submit", { p_value: pick });
    else if (a === "reveal") act("spectrum_reveal");
    else if (a === "next") act("spectrum_next");
    else if (a === "end") act("spectrum_end");
    else if (a === "again") act("spectrum_play_again");
    else if (a === "leave") { saveSession(null); state = null; view = "home"; urlRoom = ""; draft.code = ""; history.replaceState(null, "", location.pathname); lastSig = ""; render(); }
  });

  // QR join: focus name
  render();
  if (view === "home" && homeTab === "join" && urlRoom) { var n = document.getElementById("inp-name"); if (n) n.focus(); }
  if (session) {
    rpc("spectrum_state", { p_code: session.code, p_token: session.token }).then(setState).catch(function (e) {
      if (e && /not in this room|Room not found|Missing player/i.test(e.message || "")) { saveSession(null); view = "home"; render(); }
    });
  }
  pollTimer = setTimeout(poll, POLL_MS);
})();
