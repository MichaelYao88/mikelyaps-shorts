/* Whose Fact? — party game client. Talks to Supabase RPCs over plain HTTPS and polls for sync. */
(function () {
  "use strict";

  var SUPABASE_URL = "https://fkxbqftqxvgqrtvkpglx.supabase.co";
  var SUPABASE_KEY = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImZreGJxZnRxeHZncXJ0dmtwZ2x4Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTI3NDY0MzksImV4cCI6MjEwODMyMjQzOX0.vr-ZWCCLmYlkzGIOpIVq5elFZ-10uijFELNw6ET66Bc";
  var POLL_MS = 1300;
  var STORE = "whoseFact.session.v1";

  var app = document.getElementById("app");
  var toastEl = document.getElementById("toast");

  var session = loadSession(); // {code, token, name} or null
  var state = null;
  var view = "home"; // home | room
  var homeTab = "host";
  var pendingRoom = "";
  var homeError = "";
  var busy = false;
  var editingFact = null; // fact id being edited
  var lastSig = "";
  var pollTimer = null;
  var offline = false;
  var confettiShownFor = "";
  var draft = { name: "", code: "", fact: "" };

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
  function avatar(p, cls) { return '<span class="avatar ' + (cls || "") + '" style="background:' + colorFor(p.id) + '">' + initial(p.name) + "</span>"; }
  function joinUrl(code) {
    var u = new URL(location.href);
    u.search = ""; u.hash = "";
    u.searchParams.set("room", code);
    return u.toString();
  }
  function roomFromUrl() {
    try { var r = new URL(location.href).searchParams.get("room") || ""; return r.toUpperCase().replace(/[^A-Z]/g, "").slice(0, 4); } catch (e) { return ""; }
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
    return authed("factgame_state").then(function (s) {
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
    state = s;
    view = "room";
    // keep local name in sync
    if (s.you && session && session.name !== s.you.name) { session.name = s.you.name; saveSession(session); }
    render(false);
  }

  // ---------- rendering ----------
  function sig() {
    if (view !== "room" || !state) return JSON.stringify(["home", homeTab, pendingRoom, homeError, busy, !!session]);
    return JSON.stringify([state, editingFact, busy, offline]);
  }
  function captureInputs() {
    var n = document.getElementById("inp-name"); if (n) draft.name = n.value;
    var c = document.getElementById("inp-code"); if (c) draft.code = c.value;
    var f = document.getElementById("inp-fact"); if (f) draft.fact = f.value;
  }
  function render(force) {
    var s = sig();
    if (!force && s === lastSig) return;
    // Don't clobber an input the user is typing in unless forced.
    captureInputs();
    var active = document.activeElement;
    var activeId = active && active.id;
    var selStart = null, selEnd = null;
    try { if (active && "selectionStart" in active) { selStart = active.selectionStart; selEnd = active.selectionEnd; } } catch (e) {}
    lastSig = s;
    app.innerHTML = view === "room" && state ? renderRoom() : renderHome();
    if (activeId) {
      var el = document.getElementById(activeId);
      if (el) { el.focus({ preventScroll: true }); try { if (selStart != null) el.setSelectionRange(selStart, selEnd); } catch (e) {} }
    }
    afterRender();
  }

  function renderHome() {
    var resume = session ? '<div class="card glass row between"><span>You were in room <b style="color:var(--yellow);letter-spacing:3px">' + esc(session.code) + "</b></span><button class=\"btn small mint\" data-act=\"resume\">Rejoin</button></div>" : "";
    var joinByQr = pendingRoom && homeTab === "join";
    var body;
    if (homeTab === "host") {
      body = '<form class="stack" data-form="host">' +
        '<div><label class="lbl" for="inp-name">Your name</label><input id="inp-name" type="text" maxlength="20" autocomplete="nickname" placeholder="e.g. Mike" value="' + esc(draft.name) + '"></div>' +
        '<button class="btn pink big" type="submit"' + (busy ? " disabled" : "") + ">" + (busy ? '<span class="spin"></span> Creating…' : "🎉 Create room") + "</button>" +
        '<p class="hint">You become the Room Leader. 2–10 players. Friends scan your QR code to join.</p></form>';
    } else {
      body = '<form class="stack" data-form="join">' +
        (joinByQr
          ? '<div style="text-align:center"><span class="lbl">Joining room</span><div class="roomcode" style="color:var(--pink)">' + esc(pendingRoom) + "</div></div>"
          : '<div><label class="lbl" for="inp-code">Room code</label><input id="inp-code" class="code" type="text" maxlength="4" autocapitalize="characters" autocomplete="off" spellcheck="false" placeholder="ABCD" value="' + esc(draft.code) + '"></div>') +
        '<div><label class="lbl" for="inp-name">Your name</label><input id="inp-name" type="text" maxlength="20" autocomplete="nickname" placeholder="e.g. Sam" value="' + esc(draft.name) + '"></div>' +
        '<button class="btn mint big" type="submit"' + (busy ? " disabled" : "") + ">" + (busy ? '<span class="spin"></span> Joining…' : "🚪 Join room") + "</button></form>";
    }
    return '<div class="brand"><span class="logo">🤫</span><h1>Whose Fact?</h1></div>' +
      '<p class="tag">Write facts about yourself. Then guess whose fact is whose!</p>' +
      resume +
      (homeError ? '<div class="err">' + esc(homeError) + "</div>" : "") +
      '<div class="card stack">' +
      '<div class="tabs"><button type="button" data-act="tab-host" class="' + (homeTab === "host" ? "on" : "") + '">Host a room</button><button type="button" data-act="tab-join" class="' + (homeTab === "join" ? "on" : "") + '">Join a room</button></div>' +
      body + "</div>" +
      '<div class="card glass"><b>How to play</b><ol style="margin:8px 0 0;padding-left:20px;line-height:1.5"><li>Everyone joins and writes as many true facts about themselves as they like.</li><li>The Room Leader starts the game.</li><li>Each fact appears anonymously. Everyone else guesses who wrote it.</li><li>Right guess = 1 point. Most points wins!</li></ol></div>' +
      '<p class="footer-note">Best played together in the same room 🎈</p>';
  }

  function topBar() {
    return '<div class="top"><div class="pill">🤫 <b>Whose Fact?</b></div><div class="row" style="gap:6px"><span class="pill code">' + esc(state.code) + '</span><button class="pill btnlike" data-act="leave" title="Leave room">Leave</button></div></div>';
  }

  function renderRoom() {
    var out = topBar();
    if (offline) out += '<div class="offline">Reconnecting… <span class="spin" style="border-top-color:#8a1239"></span></div>';
    if (state.phase === "lobby") out += renderLobby();
    else if (state.phase === "guessing") out += renderGuessing();
    else if (state.phase === "reveal") out += renderReveal();
    else if (state.phase === "finished") out += renderFinal();
    return out;
  }

  function playerList() {
    var me = state.you.id;
    return '<ul class="players' + (state.players.length > 6 ? " many" : "") + '">' + state.players.map(function (p) {
      return "<li>" + avatar(p) + '<span class="pname">' + (p.isLeader ? "👑 " : "") + esc(p.name) + (p.id === me ? '<span class="you-tag">YOU</span>' : "") + "</span>" +
        '<span class="count">' + p.factCount + (p.factCount === 1 ? " fact" : " facts") + "</span></li>";
    }).join("") + "</ul>";
  }

  function myFactsList() {
    if (!state.myFacts.length) return '<p class="empty">No facts yet. Add your first one above ☝️</p>';
    return '<ul class="facts">' + state.myFacts.map(function (f, i) {
      if (editingFact === f.id) {
        return '<li class="editing"><input id="inp-edit" type="text" maxlength="200" value="' + esc(f.body) + '"><div class="row"><button class="btn small mint grow" data-act="save-edit" data-id="' + esc(f.id) + '">Save</button><button class="btn small ghost grow" data-act="cancel-edit">Cancel</button></div></li>';
      }
      return '<li><span class="txt">' + esc(f.body) + '</span><button class="iconbtn" data-act="edit" data-id="' + esc(f.id) + '" aria-label="Edit fact">✏️</button><button class="iconbtn danger" data-act="delete" data-id="' + esc(f.id) + '" aria-label="Delete fact">🗑️</button></li>';
    }).join("") + "</ul>";
  }

  function renderLobby() {
    var isLeader = state.you.isLeader;
    var np = state.playerCount, tf = state.totalFacts;
    var hint = "";
    if (np < 2 && tf < 1) hint = "Waiting for at least 1 more player and 1 fact.";
    else if (np < 2) hint = "Waiting for at least 1 more player to join.";
    else if (tf < 1) hint = "Waiting for at least 1 fact.";
    var controls;
    if (isLeader) {
      controls = '<button class="btn pink big" data-act="start"' + (state.canStart && !busy ? "" : " disabled") + ">🚀 Start Game</button>" + (hint ? '<p class="hint">' + hint + "</p>" : '<p class="hint">' + np + " players · " + tf + " facts ready</p>");
    } else {
      var leader = state.players.filter(function (p) { return p.isLeader; })[0];
      controls = '<p class="wait">⏳ Waiting for ' + (leader ? "👑 " + esc(leader.name) : "the Room Leader") + " to start the game…</p>" + (hint ? '<p class="hint" style="color:#cfc2ee">' + hint + "</p>" : "");
    }
    return '<div class="card qrwrap" id="qr-card">' +
        '<p class="scan">📷 Scan to join</p>' +
        '<div class="qr" id="qr" data-url="' + esc(joinUrl(state.code)) + '"></div>' +
        '<div class="roomcode" id="room-code">' + esc(state.code) + "</div>" +
        '<div class="row" style="width:100%"><button class="btn small sky grow" data-act="copy">🔗 Copy link</button><button class="btn small ghost grow" data-act="share-link">📤 Share link</button></div>' +
      "</div>" +
      '<div class="card stack"><div class="row between"><h2>Players (' + np + ')</h2><span class="total">' + tf + (tf === 1 ? " fact" : " facts") + " total</span></div>" + playerList() + "</div>" +
      '<div class="card stack"><h2>Your facts <span style="font-size:15px;color:var(--muted)">(add as many as you like!)</span></h2>' +
        '<form class="stack" data-form="fact"><textarea id="inp-fact" maxlength="200" placeholder="A true fact about you… e.g. I once ate 40 dumplings" rows="2">' + esc(draft.fact) + '</textarea>' +
        '<button class="btn mint" type="submit"' + (busy ? " disabled" : "") + ">➕ Add fact</button></form>" +
        myFactsList() + "</div>" +
      '<div class="card stack" style="background:#fff4d1">' + controls + "</div>";
  }

  function progressBar(g) {
    var pct = Math.round(((g.index + (state.phase === "reveal" ? 1 : 0)) / g.total) * 100);
    return '<div class="progress"><span class="factno">Fact ' + (g.index + 1) + " of " + g.total + '</span><div class="bar"><i style="width:' + pct + '%"></i></div></div>';
  }
  function factCard(g, small) {
    return '<div class="factcard' + (small ? " small" : "") + '"><span class="quote">“</span><div class="facttext">' + esc(g.fact) + "</div></div>";
  }
  function lockedLine(g) {
    var dots = "";
    for (var i = 0; i < g.neededCount; i++) dots += '<span class="' + (i < g.guessedCount ? "on" : "") + '"></span>';
    return '<div class="locked"><span class="dots">' + dots + "</span> " + g.guessedCount + " / " + g.neededCount + " guessed" +
      (g.lockedIn && g.lockedIn.length ? '<span class="names">Locked in: ' + g.lockedIn.map(esc).join(", ") + "</span>" : "") + "</div>";
  }
  function leaderRevealBtn() {
    if (!state.you.isLeader) return '<p class="wait">Waiting for everyone to guess…</p>';
    return '<button class="btn" data-act="reveal"' + (busy ? " disabled" : "") + ">👀 Reveal Answer</button>";
  }

  function renderGuessing() {
    var g = state.game;
    var out = progressBar(g) + factCard(g, false);
    if (g.isAuthor) {
      out += '<div class="poker"><div class="big">🤫</div><h2>This is your fact — keep a poker face!</h2><p style="margin:6px 0 0;color:#e7dcff">Don\'t give it away while everyone else guesses.</p></div>';
    } else {
      out += '<p class="prompt">' + (g.myGuess ? "Your guess is locked in. Tap to change it." : "Who wrote this fact?") + "</p>";
      out += '<div class="choices' + (state.players.length > 6 ? " many" : "") + '">' + state.players.map(function (p) {
        var picked = g.myGuess === p.id;
        return '<button class="choice' + (picked ? " picked" : "") + '" data-act="guess" data-id="' + esc(p.id) + '"' + (busy ? " disabled" : "") + ">" + avatar(p) + '<span class="nm">' + esc(p.name) + (p.id === state.you.id ? " (me)" : "") + "</span>" + (picked ? '<span class="tick">✅</span>' : "") + "</button>";
      }).join("") + "</div>";
    }
    out += lockedLine(g) + leaderRevealBtn();
    return out;
  }

  function scoreboard(title) {
    var sorted = state.players.slice().sort(function (a, b) { return b.score - a.score || a.name.localeCompare(b.name); });
    var rank = 0, prev = null;
    return '<div class="card stack"><h2>' + title + '</h2><ol class="board">' + sorted.map(function (p, i) {
      if (p.score !== prev) { rank = i + 1; prev = p.score; }
      return '<li><span class="rk">' + rank + "</span>" + avatar(p) + '<span class="pname">' + (p.isLeader ? "👑 " : "") + esc(p.name) + (p.id === state.you.id ? '<span class="you-tag">YOU</span>' : "") + '</span><span class="sc">' + p.score + "</span></li>";
    }).join("") + "</ol></div>";
  }

  function renderReveal() {
    var g = state.game;
    var author = { id: g.authorId, name: g.author };
    var results = (g.results || []).map(function (r) {
      if (!r.guessed) return '<li>⌛ <b>' + esc(r.guesser) + "</b> didn't guess <span class=\"pts\">+0</span></li>";
      return '<li class="' + (r.correct ? "ok" : "bad") + '">' + (r.correct ? "✅" : "❌") + " <b>" + esc(r.guesser) + "</b> → " + esc(r.guessed) + '<span class="pts">' + (r.correct ? "+1" : "+0") + "</span></li>";
    }).join("");
    var mine = "";
    if (g.isAuthor) {
      var fooled = (g.results || []).filter(function (r) { return !r.correct; }).length;
      mine = '<p class="hint">That was yours! You fooled ' + fooled + " of " + (g.results || []).length + " 😏</p>";
    } else if (g.myGuess) {
      var ok = g.myGuess === g.authorId;
      mine = '<p class="hint" style="font-size:17px;color:' + (ok ? "#0f7a4d" : "#a3133f") + '">' + (ok ? "You got it! +1 🎯" : "Not this time!") + "</p>";
    }
    var next;
    if (state.you.isLeader) next = '<button class="btn pink big" data-act="next"' + (busy ? " disabled" : "") + ">" + (g.isLast ? "🏆 Final Results" : "➡️ Next Fact") + "</button>";
    else next = '<p class="wait">Waiting for the Room Leader to continue…</p>';
    return progressBar(g) +
      '<p class="reveal-title">And the fact belongs to…</p>' +
      '<div class="card stack"><div class="author">' + avatar(author) + '<div class="who">' + esc(g.author) + "!</div></div>" + factCard(g, true) + mine +
      '<ul class="results' + (state.players.length > 6 ? " many" : "") + '">' + results + "</ul></div>" +
      scoreboard("Scores") + next;
  }

  function renderFinal() {
    var sorted = state.players.slice().sort(function (a, b) { return b.score - a.score || a.name.localeCompare(b.name); });
    var top = sorted[0] ? sorted[0].score : 0;
    var winners = sorted.filter(function (p) { return p.score === top; });
    function pod(p, cls, medal) {
      if (!p) return '<div class="pod ' + cls + '"></div>';
      return '<div class="pod ' + cls + '"><span class="medal">' + medal + "</span>" + avatar(p) + '<span class="nm">' + esc(p.name) + '</span><div class="step">' + p.score + "</div></div>";
    }
    var a = state.awards || {};
    var awards = "";
    if (a.detective && a.detective.length) awards += '<div class="award"><span class="em">🕵️</span><div><div class="t">Best Detective</div><div class="n">' + a.detective.map(esc).join(" & ") + " · " + a.detectiveScore + " correct</div></div></div>";
    if (a.mysterious && a.mysterious.length && a.mysteriousRate > 0) awards += '<div class="award"><span class="em">🎭</span><div><div class="t">Most Mysterious</div><div class="n">' + a.mysterious.map(esc).join(" & ") + " · fooled " + a.mysteriousRate + "% of guesses</div></div></div>";
    if (a.openBook && a.openBook.length && a.openBook.length <= 2 && !(a.mysterious && a.openBook.join() === a.mysterious.join())) awards += '<div class="award"><span class="em">📖</span><div><div class="t">Open Book</div><div class="n">' + a.openBook.map(esc).join(" & ") + " · easiest to spot</div></div></div>";
    var again = state.you.isLeader
      ? '<button class="btn mint big" data-act="again"' + (busy ? " disabled" : "") + ">🔁 Play Again (Keep Room)</button><p class=\"hint\" style=\"color:#cfc2ee\">Same room and players, fresh facts. No need to re-scan!</p>"
      : '<p class="wait">Waiting for the Room Leader to start another round…</p>';
    return '<div class="brand"><span class="logo">🏆</span><h1>Final Results</h1></div>' +
      '<p class="tag">' + (winners.length > 1 ? "It's a tie: " : "Winner: ") + winners.map(function (p) { return esc(p.name); }).join(" & ") + "!</p>" +
      '<div class="card"><div class="podium">' + (sorted[1] ? pod(sorted[1], "p2", "🥈") : "") + pod(sorted[0], "p1", "🥇") + (sorted[2] ? pod(sorted[2], "p3", "🥉") : "") + "</div></div>" +
      (awards ? '<div class="card stack"><h2>Awards</h2><div class="awards">' + awards + "</div></div>" : "") +
      scoreboard("Leaderboard") + again +
      '<div id="confetti" class="confetti"></div>';
  }

  function afterRender() {
    var qr = document.getElementById("qr");
    if (qr && !qr.firstChild) drawQr(qr, qr.getAttribute("data-url"));
    if (state && view === "room" && state.phase === "finished") {
      var key = state.code + ":" + state.gameNo;
      if (confettiShownFor !== key) { confettiShownFor = key; burstConfetti(); }
    }
  }

  function drawQr(el, text) {
    try {
      if (typeof qrcode !== "function") throw new Error("qr missing");
      qrcode.stringToBytes = qrcode.stringToBytesFuncs["UTF-8"];
      var q = qrcode(0, "M");
      q.addData(text);
      q.make();
      var n = q.getModuleCount(), quiet = 2, size = n + quiet * 2;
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
    for (var i = 0; i < 70; i++) {
      html += '<i style="left:' + Math.random() * 100 + "%;background:" + cols[i % cols.length] + ";animation-duration:" + (2.2 + Math.random() * 2) + "s;animation-delay:" + Math.random() * 0.8 + 's"></i>';
    }
    box.innerHTML = html;
    setTimeout(function () { var b = document.getElementById("confetti"); if (b) b.innerHTML = ""; }, 6000);
  }

  // ---------- actions ----------
  function run(promise, opts) {
    opts = opts || {};
    busy = true; render(true);
    return promise.then(function (s) {
      busy = false;
      if (s) applyState(s); else render(true);
      return s;
    }).catch(function (e) {
      busy = false;
      var msg = cleanError(e);
      if (view === "home") homeError = msg; else toast(msg);
      render(true);
      throw e;
    });
  }

  function doHost(name) {
    name = (name || "").trim();
    if (!name) { homeError = "Enter your name first."; render(true); return; }
    homeError = "";
    var token = newToken();
    run(rpc("factgame_create_room", { p_name: name, p_token: token }).then(function (s) {
      saveSession({ code: s.code, token: token, name: name });
      history.replaceState(null, "", joinUrl(s.code));
      startPolling();
      return s;
    })).catch(function () {});
  }
  function doJoin(code, name) {
    code = (code || "").toUpperCase().replace(/[^A-Z]/g, "");
    name = (name || "").trim();
    if (code.length !== 4) { homeError = "Enter the 4-letter room code."; render(true); return; }
    // If this phone already has a session for that room, just rejoin it.
    var token = session && session.code === code ? session.token : newToken();
    if (!name && !(session && session.code === code)) { homeError = "Enter your name first."; render(true); return; }
    homeError = "";
    run(rpc("factgame_join_room", { p_code: code, p_name: name || (session && session.name) || "Player", p_token: token }).then(function (s) {
      saveSession({ code: s.code, token: token, name: s.you.name });
      history.replaceState(null, "", joinUrl(s.code));
      startPolling();
      return s;
    })).catch(function () {});
  }

  function copyText(t) {
    if (navigator.clipboard && navigator.clipboard.writeText) return navigator.clipboard.writeText(t);
    return new Promise(function (resolve, reject) {
      var ta = document.createElement("textarea"); ta.value = t; document.body.appendChild(ta); ta.select();
      try { document.execCommand("copy"); resolve(); } catch (e) { reject(e); } finally { document.body.removeChild(ta); }
    });
  }

  app.addEventListener("submit", function (ev) {
    var f = ev.target.closest("form"); if (!f) return;
    ev.preventDefault();
    captureInputs();
    var kind = f.getAttribute("data-form");
    if (kind === "host") doHost(draft.name);
    else if (kind === "join") doJoin(pendingRoom && homeTab === "join" ? pendingRoom : draft.code, draft.name);
    else if (kind === "fact") {
      var body = (draft.fact || "").trim();
      if (!body) { toast("Write a fact first"); return; }
      run(authed("factgame_add_fact", { p_body: body })).then(function () {
        draft.fact = ""; var el = document.getElementById("inp-fact"); if (el) { el.value = ""; el.focus(); }
        render(true);
      }).catch(function () {});
    }
  });

  app.addEventListener("click", function (ev) {
    var b = ev.target.closest("[data-act]"); if (!b) return;
    var act = b.getAttribute("data-act");
    var id = b.getAttribute("data-id");
    captureInputs();
    if (act === "tab-host" || act === "tab-join") { homeTab = act.slice(4); homeError = ""; render(true); return; }
    if (act === "resume") {
      busy = true;
      authed("factgame_state").then(function (s) { busy = false; applyState(s); startPolling(); }).catch(function (e) {
        busy = false; saveSession(null); homeError = cleanError(e); render(true);
      });
      return;
    }
    if (act === "leave") {
      if (!confirm("Leave this room?")) return;
      stopPolling(); saveSession(null); state = null; view = "home"; homeError = "";
      history.replaceState(null, "", location.pathname);
      pendingRoom = ""; render(true); return;
    }
    if (act === "copy") { copyText(joinUrl(state.code)).then(function () { toast("Join link copied!"); }, function () { toast(joinUrl(state.code)); }); return; }
    if (act === "share-link") {
      var url = joinUrl(state.code);
      if (navigator.share) navigator.share({ title: "Whose Fact?", text: "Join my Whose Fact? room " + state.code, url: url }).catch(function () {});
      else copyText(url).then(function () { toast("Join link copied!"); });
      return;
    }
    if (act === "edit") { editingFact = id; render(true); var e = document.getElementById("inp-edit"); if (e) { e.focus(); e.setSelectionRange(e.value.length, e.value.length); } return; }
    if (act === "cancel-edit") { editingFact = null; render(true); return; }
    if (act === "save-edit") {
      var inp = document.getElementById("inp-edit"); var v = inp ? inp.value.trim() : "";
      if (!v) { toast("Fact can't be empty"); return; }
      run(authed("factgame_edit_fact", { p_fact: id, p_body: v })).then(function () { editingFact = null; render(true); }).catch(function () {});
      return;
    }
    if (act === "delete") { run(authed("factgame_delete_fact", { p_fact: id })).catch(function () {}); return; }
    if (act === "start") { run(authed("factgame_start")).catch(function () {}); return; }
    if (act === "guess") { run(authed("factgame_guess", { p_guessed: id })).catch(function () {}); return; }
    if (act === "reveal") { run(authed("factgame_reveal")).catch(function () {}); return; }
    if (act === "next") { run(authed("factgame_next")).catch(function () {}); return; }
    if (act === "again") { run(authed("factgame_play_again")).catch(function () {}); return; }
  });

  document.addEventListener("visibilitychange", function () { if (!document.hidden) refresh(); });
  window.addEventListener("online", function () { refresh(); });

  // ---------- boot ----------
  function boot() {
    var urlRoom = roomFromUrl();
    try { draft.name = localStorage.getItem("whoseFact.name") || ""; } catch (e) {}
    if (session && urlRoom && urlRoom !== session.code) saveSession(null);
    if (session && (!urlRoom || urlRoom === session.code)) {
      // resume seamlessly after refresh / screen lock
      view = "home";
      render(true);
      authed("factgame_state").then(function (s) { applyState(s); startPolling(); }).catch(function (e) {
        if (/not in this room|Room not found|Missing player/i.test(e.message || "")) { saveSession(null); }
        else { startPolling(); }
        render(true);
      });
      return;
    }
    if (urlRoom) {
      pendingRoom = urlRoom; homeTab = "join";
      if (session && session.code !== urlRoom) {
        // scanned a different room: offer to join it fresh
      }
    }
    render(true);
    if (urlRoom) { var n = document.getElementById("inp-name"); if (n) n.focus(); }
  }
  app.addEventListener("input", function (ev) {
    if (ev.target && ev.target.id === "inp-name") { try { localStorage.setItem("whoseFact.name", ev.target.value); } catch (e) {} }
  });
  boot();

  // expose for tests
  window.__whoseFact = { getState: function () { return state; }, joinUrl: joinUrl };
})();
