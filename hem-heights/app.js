/* Hẻm Heights — original Saigon alleyway skyline auction & building party game.
   Static client talking to Supabase RPCs over HTTPS with polling sync (~1.2s). */
(function () {
  "use strict";

  var SUPABASE_URL = "https://fkxbqftqxvgqrtvkpglx.supabase.co";
  var SUPABASE_KEY = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImZreGJxZnRxeHZncXJ0dmtwZ2x4Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTI3NDY0MzksImV4cCI6MjEwODMyMjQzOX0.vr-ZWCCLmYlkzGIOpIVq5elFZ-10uijFELNw6ET66Bc";
  var POLL_MS = 1200;
  var STORE = "hemHeights.session.v1";

  var SYNDICATES = {
    crimson: { name: "Red Lantern", short: "Red", color: "#e63946" },
    jade:    { name: "Jade Awning", short: "Jade", color: "#2ec4b6" },
    mango:   { name: "Golden Mango", short: "Mango", color: "#f4a261" },
    lotus:   { name: "Lotus Neon", short: "Lotus", color: "#9b5de5" },
    azure:   { name: "Saigon Blue", short: "Blue", color: "#3a86ff" }
  };
  var SYN_ORDER = ["crimson", "jade", "mango", "lotus", "azure"];
  var SEAT_COLORS = ["#ffb830", "#ff6b4a", "#2ec4b6", "#9b5de5", "#3a86ff", "#f7aef8"];

  var app = document.getElementById("app");
  var toastEl = document.getElementById("toast");

  var session = loadSession();
  var state = null;
  var view = "home";
  var homeTab = "host";
  var homeError = "";
  var busy = false;
  var offline = false;
  var showRules = false;
  var bidInput = 1;
  var lastSig = "";
  var pollTimer = null;
  var refreshing = false;
  var draft = { name: "", code: "" };

  // ---------- utils ----------
  function esc(s) {
    return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
  }
  function loadSession() {
    try {
      var s = JSON.parse(localStorage.getItem(STORE) || "null");
      return s && s.code && s.token ? s : null;
    } catch (e) { return null; }
  }
  function saveSession(s) {
    session = s;
    try {
      if (s) localStorage.setItem(STORE, JSON.stringify(s));
      else localStorage.removeItem(STORE);
    } catch (e) {}
  }
  function newToken() {
    var a = new Uint8Array(24);
    if (window.crypto && crypto.getRandomValues) crypto.getRandomValues(a);
    else for (var i = 0; i < a.length; i++) a[i] = Math.floor(Math.random() * 256);
    return Array.prototype.map.call(a, function (b) { return ("0" + b.toString(16)).slice(-2); }).join("");
  }
  var toastTimer = null;
  function toast(msg) {
    toastEl.textContent = msg;
    toastEl.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { toastEl.hidden = true; }, 2500);
  }
  function cleanError(e) {
    var m = (e && e.message) || "Something went wrong";
    if (/Failed to fetch|NetworkError|Load failed/i.test(m)) return "Cannot reach game server. Check your connection.";
    return m;
  }
  function joinUrl(code) {
    var u = new URL(location.href);
    u.search = ""; u.hash = "";
    u.searchParams.set("room", code);
    return u.toString();
  }
  function roomFromUrl() {
    try {
      var r = new URL(location.href).searchParams.get("room") || "";
      return r.toUpperCase().replace(/[^A-Z]/g, "").slice(0, 4);
    } catch (e) { return ""; }
  }
  function playerBySeat(seat) {
    if (!state || !state.players) return null;
    for (var i = 0; i < state.players.length; i++) {
      if (state.players[i].seat === seat) return state.players[i];
    }
    return null;
  }
  function pieceTitle(p) {
    if (!p) return "";
    if (p.kind === "floor") return (SYNDICATES[p.syndicate] ? SYNDICATES[p.syndicate].name : p.syndicate) + " Floor " + p.value;
    if (p.kind === "roof") return "Tin Roof (" + (p.value >= 0 ? "+" : "") + p.value + ")";
    if (p.special === "expand") return "Expand Permit (+1 Lot)";
    if (p.special === "stamp") return "Ward Stamp (2× Lane)";
    return "Zoning Freeze (-1 Empty Lot)";
  }
  function pieceBadgeHtml(p) {
    if (!p) return "";
    if (p.kind === "floor") {
      var syn = SYNDICATES[p.syndicate] || { short: p.syndicate };
      return '<div class="piece-badge syn-' + esc(p.syndicate) + '"><span>' + p.value + '</span><small>' + esc(syn.short) + '</small></div>';
    }
    if (p.kind === "roof") {
      var cls = p.value < 0 ? "neg" : (p.value >= 4 ? "gold" : "");
      return '<div class="piece-badge" style="background:' + (cls === "neg" ? "#7d2633" : cls === "gold" ? "#c98512" : "#485175") + '"><span>' + (p.value >= 0 ? "+" : "") + p.value + '</span><small>Roof</small></div>';
    }
    var ico = p.special === "expand" ? "➕" : p.special === "stamp" ? "💮" : "🚧";
    return '<div class="piece-badge" style="background:#373d66"><span>' + ico + '</span><small>Street</small></div>';
  }
  function isLaneComplete(lane) {
    if (!lane || !lane.lots || !lane.lots.length) return false;
    for (var i = 0; i < lane.lots.length; i++) {
      if (!lane.lots[i] || lane.lots[i].roof === null || lane.lots[i].roof === undefined) return false;
    }
    return true;
  }
  function isLotLegal(piece, lane, lotIdx) {
    if (!piece || !lane) return false;
    var tower = lane.lots[lotIdx];
    if (piece.kind === "floor") {
      if (!tower) return true;
      if (tower.roof !== null && tower.roof !== undefined) return false;
      var top = tower.floors[tower.floors.length - 1];
      return piece.value <= top.value;
    }
    if (piece.kind === "roof") {
      return !!tower && (tower.roof === null || tower.roof === undefined);
    }
    return false;
  }
  function isLaneLegalForSpecial(piece, lane) {
    if (!piece || piece.kind !== "special" || !lane) return false;
    if (piece.special === "expand") return lane.maxLots < 5;
    if (piece.special === "stamp") return !lane.stamped;
    if (piece.special === "freeze") {
      if (lane.maxLots <= 1) return false;
      for (var i = 0; i < lane.lots.length; i++) if (!lane.lots[i]) return true;
      return false;
    }
    return false;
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
        if (!res.ok) {
          var err = new Error((data && (data.message || data.hint)) || ("Server error " + res.status));
          err.status = res.status;
          throw err;
        }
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
  function refresh() {
    if (!session || refreshing || busy) return Promise.resolve();
    refreshing = true;
    return authed("hem_state").then(function (s) {
      offline = false;
      applyState(s);
    }).catch(function (e) {
      if (/not in this room|Room not found|Missing player/i.test(e.message || "")) {
        saveSession(null); state = null; view = "home"; stopPolling();
        homeError = "That room has ended.";
        render(true);
      } else if (!offline) {
        offline = true; render(true);
      }
    }).then(function () { refreshing = false; });
  }

  function applyState(s) {
    var prevVer = state && state.version;
    state = s;
    view = "room";
    if (s.phase === "bid" && s.game && s.game.auction) {
      var minBid = (s.game.auction.highBid || 0) + 1;
      if (prevVer !== s.version || bidInput < minBid) bidInput = Math.min(Math.max(minBid, 1), Math.max(1, s.you.cash));
    }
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

  // ---------- rendering ----------
  function sig() {
    if (view !== "room" || !state) return JSON.stringify(["home", homeTab, homeError, busy, showRules]);
    return JSON.stringify([state.code, state.phase, state.version, state.you, busy, offline, showRules, bidInput]);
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
    app.innerHTML = (offline ? '<div class="offline">Reconnecting…</div>' : "")
      + (view === "room" && state ? renderRoom() : renderHome())
      + (showRules ? renderRulesModal() : "");
    if (view === "room" && state && state.phase === "lobby") drawQr();
  }

  function drawQr() {
    var el = document.getElementById("qr");
    if (!el || typeof window.qrcode !== "function") return;
    var url = joinUrl(state.code);
    el.setAttribute("data-url", url);
    try {
      var q = window.qrcode(0, "M");
      q.addData(url); q.make();
      var n = q.getModuleCount();
      var d = "";
      for (var r = 0; r < n; r++) {
        for (var c = 0; c < n; c++) {
          if (q.isDark(r, c)) d += "M" + c + " " + r + "h1v1h-1z";
        }
      }
      var pad = 2;
      el.innerHTML = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="' + (-pad) + ' ' + (-pad) + ' ' + (n + pad * 2) + ' ' + (n + pad * 2)
        + '" role="img" aria-label="QR code to join room ' + esc(state.code) + '"><rect x="' + (-pad) + '" y="' + (-pad) + '" width="' + (n + pad * 2) + '" height="' + (n + pad * 2) + '" fill="#fff"/><path d="' + d + '" fill="#12131f"/></svg>';
    } catch (e) {}
  }

  function renderHome() {
    var joinMode = homeTab === "join";
    var h = '<a class="hub-back" href="../">← Party Pack</a>'
      + '<div class="hero">'
      + '<div class="lantern" aria-hidden="true">🏮</div>'
      + '<h1 class="display">HẺM HEIGHTS</h1>'
      + '<p class="subtitle">Bid on Saigon tube-house floors, stack rival towers, and pray your alley gets roofed before time runs out.</p>'
      + '</div>';
    h += '<div class="card">';
    h += '<div class="tabs">'
      + '<button class="tab' + (!joinMode ? " active" : "") + '" data-tab="host">Host Room</button>'
      + '<button class="tab' + (joinMode ? " active" : "") + '" data-tab="join">Join Room</button>'
      + '</div>';
    if (homeError) h += '<div class="err">' + esc(homeError) + '</div>';
    h += '<div class="field"><label for="inp-name">Your Name</label>'
      + '<input id="inp-name" maxlength="20" placeholder="e.g. Minh" value="' + esc(draft.name) + '" autocomplete="nickname"></div>';
    if (joinMode) {
      h += '<div class="field"><label for="inp-code">4-Letter Room Code</label>'
        + '<input id="inp-code" class="code-input" maxlength="4" placeholder="ABCD" value="' + esc(draft.code) + '" autocomplete="off"></div>';
      h += '<button class="btn btn-primary btn-full" data-act="join"' + (busy ? " disabled" : "") + '>Join Alleyway</button>';
    } else {
      h += '<button class="btn btn-primary btn-full" data-act="create"' + (busy ? " disabled" : "") + '>Host New Room</button>';
    }
    h += '</div>';
    h += '<button class="btn btn-ghost btn-full" data-act="rules">📖 How to Play (2–6 Players · 15m)</button>';
    return h;
  }

  function renderRoom() {
    var h = '<div class="topbar">'
      + '<div class="top-left">'
      + '<span class="room-badge">' + esc(state.code) + '</span>'
      + (state.phase !== "lobby"
          ? '<div class="wallet"><span class="pill-cash" title="Spendable cash">💵 ' + state.you.cash + 'M</span><span class="pill-safe" title="Stashed safe cash">🔒 ' + state.you.safe + 'M</span></div>'
          : '<span style="font-size:13px;color:var(--muted)">Lobby</span>')
      + '</div>'
      + '<div class="top-actions">'
      + '<button class="btn btn-ghost btn-sm" data-act="rules">Rules</button>'
      + '<button class="btn btn-ghost btn-sm" data-act="leave">Leave</button>'
      + '</div></div>';

    if (state.phase === "lobby") return h + renderLobby();
    if (state.phase === "finished") return h + renderFinished();
    return h + renderGame();
  }

  function renderLobby() {
    var h = '<div class="card">'
      + '<div style="text-align:center;font-size:12px;text-transform:uppercase;letter-spacing:.1em;color:var(--muted)">Room Code</div>'
      + '<div class="lobby-code display">' + esc(state.code) + '</div>'
      + '<div class="qr-wrap"><div id="qr" class="qr-box"></div></div>'
      + '<button class="btn btn-ghost btn-full btn-sm" data-act="copy">🔗 Copy Invite Link</button>'
      + '</div>';

    h += '<div class="card">'
      + '<div style="display:flex;justify-content:space-between;align-items:center">'
      + '<span style="font-size:13px;text-transform:uppercase;letter-spacing:.08em;color:var(--muted)">Players (' + state.players.length + '/6)</span>'
      + '<span style="font-size:12px;color:var(--muted)">2–6 players</span>'
      + '</div>'
      + '<div class="player-list">';
    state.players.forEach(function (p) {
      h += '<span class="p-chip' + (p.id === state.you.id ? " me" : "") + '">'
        + '<span class="p-dot" style="background:' + SEAT_COLORS[p.seat % SEAT_COLORS.length] + '"></span>'
        + esc(p.name) + (p.isLeader ? " 👑" : "") + '</span>';
    });
    h += '</div>';

    h += '<div style="margin-top:10px;font-size:12px;text-transform:uppercase;letter-spacing:.08em;color:var(--muted)">Alley Size</div>';
    if (state.you.isLeader) {
      h += '<div class="seg">'
        + '<button class="' + (state.lotsPerLane === 3 ? "active" : "") + '" data-lots="3">Quick · 3 Lots/Lane</button>'
        + '<button class="' + (state.lotsPerLane === 4 ? "active" : "") + '" data-lots="4">Standard · 4 Lots/Lane</button>'
        + '</div>';
      h += '<button class="btn btn-primary btn-full" style="margin-top:12px" data-act="start"' + (busy || state.players.length < 2 ? " disabled" : "") + '>'
        + (state.players.length < 2 ? "Waiting for at least 2 players…" : "Start Building Boom 🚀") + '</button>';
    } else {
      h += '<div style="margin-top:6px;font-size:14px;color:var(--ink)">' + (state.lotsPerLane === 3 ? "Quick (3 lots/lane)" : "Standard (4 lots/lane)") + ' · Waiting for leader to start…</div>';
    }
    h += '</div>';
    return h;
  }

  function renderGame() {
    var g = state.game;
    var mySeat = state.you.seat;
    var n = state.players.length;
    var aucSeat = g.auctioneerIdx;
    var activeSeat = aucSeat;
    if (state.phase === "bid" && g.auction) activeSeat = (aucSeat + g.auction.nextBidderOffset) % n;
    else if (state.phase === "place" && g.pendingPlace) activeSeat = g.pendingPlace.winnerSeat;

    var h = '';
    // Turn strip
    h += '<div class="turn-strip">';
    state.players.forEach(function (p) {
      var cls = "p-chip" + (p.seat === mySeat ? " me" : "") + (p.seat === activeSeat ? " turn" : "");
      var tag = p.seat === aucSeat ? " 🔨" : "";
      h += '<span class="' + cls + '"><span class="p-dot" style="background:' + SEAT_COLORS[p.seat % SEAT_COLORS.length] + '"></span>' + esc(p.name) + tag + '</span>';
    });
    h += '</div>';

    // Deeds bar
    h += '<div class="deeds-bar">';
    SYN_ORDER.forEach(function (syn) {
      var ownerSeat = g.deeds ? g.deeds[syn] : null;
      var owner = ownerSeat !== null && ownerSeat !== undefined ? playerBySeat(ownerSeat) : null;
      h += '<span class="deed"><span class="sw" style="background:' + SYNDICATES[syn].color + '"></span>'
        + esc(SYNDICATES[syn].short) + ': <b>' + (owner ? esc(owner.name) : "Open") + '</b></span>';
    });
    h += '</div>';

    // Phase action card
    h += renderPhaseCard(g, mySeat, activeSeat);

    // Skyline board
    h += renderBoard(g, mySeat);

    // Market
    h += renderMarket(g, mySeat);

    // Log
    var logs = (g.log || []).slice(-4);
    if (logs.length) {
      h += '<div class="card" style="padding:10px 12px"><div class="log-box">'
        + logs.map(function (m) { return '<div>• ' + esc(m) + '</div>'; }).join("")
        + '</div></div>';
    }
    return h;
  }

  function renderPhaseCard(g, mySeat, activeSeat) {
    var aucP = playerBySeat(g.auctioneerIdx);
    var actP = playerBySeat(activeSeat);

    if (state.phase === "pick") {
      var isMe = mySeat === g.auctioneerIdx;
      var h = '<div class="phase-card' + (isMe ? "" : " wait") + '">';
      if (isMe) {
        h += '<div class="phase-title"><span>🔨 Your Turn · Pick a Piece</span><span style="font-size:12px;color:var(--amber)">Turn ' + g.turnNo + '</span></div>'
          + '<p class="phase-sub">Choose either end of any floor row, flip a Tin Roof, or auction a Street Special below.</p>';
        if (!g.stashedThisTurn && state.you.cash >= 1) {
          h += '<button class="btn btn-ghost btn-sm" data-act="stash"' + (busy ? " disabled" : "") + '>🔒 Tuck 1M into Safe (Optional)</button>';
        } else if (g.stashedThisTurn) {
          h += '<div style="font-size:12px;color:var(--amber)">🔒 You tucked 1M into your safe this turn.</div>';
        }
      } else {
        h += '<div class="phase-title"><span>⏳ ' + esc(aucP ? aucP.name : "Auctioneer") + ' is picking a piece…</span><span style="font-size:12px;color:var(--muted)">Turn ' + g.turnNo + '</span></div>'
          + '<p class="phase-sub">Watch the skyline and plan your bid.</p>';
      }
      return h + '</div>';
    }

    if (state.phase === "bid" && g.auction) {
      var auc = g.auction;
      var isBidder = mySeat === activeSeat;
      var minBid = (auc.highBid || 0) + 1;
      var canAfford = state.you.cash >= minBid;
      var h = '<div class="phase-card' + (isBidder ? "" : " wait") + '">';
      h += '<div class="phase-title"><span>' + (isBidder ? "💸 Your Bid!" : "💸 Bidding: " + esc(actP ? actP.name : "") + " is up") + '</span>'
        + '<span style="font-size:12px;color:var(--amber)">High: ' + (auc.highBid > 0 ? auc.highBid + "M" : "None") + '</span></div>';
      h += '<div class="spotlight">' + pieceBadgeHtml(auc.piece)
        + '<div><div style="font-size:15px;font-weight:900">' + esc(pieceTitle(auc.piece)) + '</div>'
        + '<div style="font-size:12px;color:var(--muted)">Auctioneer: ' + esc(aucP ? aucP.name : "") + '</div></div></div>';
      if (auc.bids && auc.bids.length) {
        h += '<div class="bid-history">' + auc.bids.map(function (b) {
          var isHigh = b.amount > 0 && b.seat === auc.highBidderSeat;
          return '<span class="bid-tag' + (isHigh ? " high" : "") + '">' + esc(b.name) + ': ' + (b.amount > 0 ? b.amount + "M" : "Pass") + '</span>';
        }).join("") + '</div>';
      }
      if (isBidder) {
        h += '<div class="bid-controls">';
        h += '<div class="bid-quick">'
          + '<button class="btn btn-ghost btn-sm" data-bid="0"' + (busy ? " disabled" : "") + '>Pass</button>'
          + [0, 1, 2].map(function (d) {
              var amt = minBid + d;
              return '<button class="btn btn-jade btn-sm" data-bid="' + amt + '"' + (busy || amt > state.you.cash ? " disabled" : "") + '>Bid ' + amt + 'M</button>';
            }).join("")
          + '</div>';
        if (canAfford) {
          h += '<div class="bid-step">'
            + '<button class="btn btn-ghost btn-sm" data-step="-1">−</button>'
            + '<div class="val">' + bidInput + 'M</div>'
            + '<button class="btn btn-ghost btn-sm" data-step="1">+</button>'
            + '<button class="btn btn-primary btn-sm" data-bid="' + bidInput + '"' + (busy || bidInput < minBid || bidInput > state.you.cash ? " disabled" : "") + '>Place Bid</button>'
            + '</div>';
        } else {
          h += '<div style="font-size:12px;color:var(--muted)">Not enough cash to beat ' + auc.highBid + 'M — tap Pass.</div>';
        }
        h += '</div>';
      }
      return h + '</div>';
    }

    if (state.phase === "decide" && g.auction) {
      var auc = g.auction;
      var isAuc = mySeat === g.auctioneerIdx;
      var hb = playerBySeat(auc.highBidderSeat);
      var h = '<div class="phase-card' + (isAuc ? "" : " wait") + '">';
      h += '<div class="phase-title"><span>' + (isAuc ? "⚖️ Sell or Buy Out?" : "⚖️ " + esc(aucP ? aucP.name : "") + " is deciding…") + '</span></div>';
      h += '<div class="spotlight">' + pieceBadgeHtml(auc.piece)
        + '<div><div style="font-size:15px;font-weight:900">' + esc(pieceTitle(auc.piece)) + '</div>'
        + '<div style="font-size:13px;color:var(--amber)">Top bid: ' + auc.highBid + 'M by ' + esc(hb ? hb.name : "") + '</div></div></div>';
      if (isAuc) {
        h += '<div class="decide-row">'
          + '<button class="btn btn-jade" data-decide="sell"' + (busy ? " disabled" : "") + '>Sell (+' + auc.highBid + 'M)</button>'
          + '<button class="btn btn-primary" data-decide="buyout"' + (busy || state.you.cash < auc.highBid ? " disabled" : "") + '>Buy Out (−' + auc.highBid + 'M)</button>'
          + '</div>';
      }
      return h + '</div>';
    }

    if (state.phase === "place" && g.pendingPlace) {
      var pend = g.pendingPlace;
      var isWin = mySeat === pend.winnerSeat;
      var winP = playerBySeat(pend.winnerSeat);
      var h = '<div class="phase-card' + (isWin ? "" : " wait") + '">';
      h += '<div class="phase-title"><span>' + (isWin ? "🏗️ Place Your Piece!" : "🏗️ " + esc(winP ? winP.name : "") + " is placing…") + '</span></div>';
      h += '<div class="spotlight">' + pieceBadgeHtml(pend.piece)
        + '<div><div style="font-size:15px;font-weight:900">' + esc(pieceTitle(pend.piece)) + '</div>'
        + '<div style="font-size:12px;color:var(--muted)">'
        + (isWin
            ? (pend.piece.kind === "special" ? "Tap a glowing lane below to apply it, or discard it." : "Tap any glowing lot below to place it.")
            : "Won for " + pend.price + "M")
        + '</div></div></div>';
      if (isWin && pend.piece.kind === "special") {
        h += '<button class="btn btn-danger btn-sm" data-place-lane="-1" data-place-lot="-1"' + (busy ? " disabled" : "") + '>Discard Special Piece</button>';
      }
      return h + '</div>';
    }
    return "";
  }

  function renderBoard(g, mySeat) {
    var placing = state.phase === "place" && g.pendingPlace && g.pendingPlace.winnerSeat === mySeat;
    var piece = placing ? g.pendingPlace.piece : null;

    var h = '<div class="board">';
    (g.lanes || []).forEach(function (lane, laneIdx) {
      var comp = isLaneComplete(lane);
      var laneLegal = placing && piece && piece.kind === "special" && isLaneLegalForSpecial(piece, lane);
      h += '<div class="lane' + (comp ? " complete" : "") + (laneLegal ? " pickable-lane" : "") + '"'
        + (laneLegal ? ' data-place-lane="' + laneIdx + '" data-place-lot="-1" role="button" tabindex="0"' : "") + '>';
      h += '<div class="lane-head"><span>' + esc(lane.name) + '</span><div class="lane-badges">';
      if (lane.stamped) h += '<span class="badge badge-stamp">2× Ward</span>';
      h += comp ? '<span class="badge badge-ok">✓ Complete (+)</span>' : '<span class="badge badge-open">' + lane.lots.length + ' lots (−)</span>';
      if (laneLegal) h += '<span class="badge badge-stamp">Tap Lane</span>';
      h += '</div></div>';

      h += '<div class="lots" style="grid-template-columns:repeat(' + lane.lots.length + ',minmax(0,1fr))">';
      lane.lots.forEach(function (tower, lotIdx) {
        var legal = placing && piece && piece.kind !== "special" && isLotLegal(piece, lane, lotIdx);
        h += '<div class="lot' + (tower ? " has-tower" : "") + (legal ? " legal" : "") + '"'
          + (legal ? ' data-place-lane="' + laneIdx + '" data-place-lot="' + lotIdx + '" role="button" tabindex="0"' : "") + '>';
        if (!tower) {
          h += '<span class="empty-label">' + (legal ? "+ Build" : "Empty") + '</span>';
        } else {
          if (tower.roof !== null && tower.roof !== undefined) {
            var rcls = tower.roof < 0 ? " neg" : (tower.roof >= 4 ? " gold" : "");
            h += '<div class="roof-cap' + rcls + '">' + (tower.roof >= 0 ? "+" : "") + tower.roof + '</div>';
          }
          var sum = 0;
          for (var f = tower.floors.length - 1; f >= 0; f--) {
            var fl = tower.floors[f];
            sum += fl.value;
            h += '<div class="floor-blk syn-' + esc(fl.syndicate) + '"><span>' + fl.value + '</span><span class="win"><i></i><i></i></span></div>';
          }
          var totalVal = comp && tower.roof !== null && tower.roof !== undefined ? (sum + tower.roof) : sum;
          h += '<div class="tower-sum">' + (comp ? "+" : "−") + (totalVal * (lane.stamped ? 2 : 1)) + 'pt</div>';
        }
        h += '</div>';
      });
      h += '</div></div>';
    });
    h += '</div>';
    return h;
  }

  function renderMarket(g, mySeat) {
    var canPick = state.phase === "pick" && mySeat === g.auctioneerIdx && !busy;
    var h = '<div class="card market-sec">'
      + '<h3><span>Market · Pick Either End</span><span>Roofs left: ' + (g.roofsRemaining || 0) + '</span></h3>';
    (g.marketRows || []).forEach(function (row, rIdx) {
      h += '<div class="mrow">';
      if (!row.length) {
        h += '<span style="font-size:12px;color:var(--muted)">Row ' + (rIdx + 1) + ' cleared</span>';
      } else {
        row.forEach(function (tile, idx) {
          var isLeft = idx === 0;
          var isRight = idx === row.length - 1;
          var edge = isLeft || isRight;
          var side = isLeft ? "left" : "right";
          var syn = SYNDICATES[tile.syndicate] || { short: tile.syndicate };
          if (canPick && edge) {
            h += '<button class="mtile pickable syn-' + esc(tile.syndicate) + '" data-pick-floor="' + rIdx + '" data-side="' + side + '">'
              + '<span>' + tile.value + '</span><small>' + esc(syn.short) + '</small></button>';
          } else {
            h += '<div class="mtile locked syn-' + esc(tile.syndicate) + '"><span>' + tile.value + '</span><small>' + esc(syn.short) + '</small></div>';
          }
        });
      }
      h += '</div>';
    });

    var sp = g.specials || {};
    h += '<div class="specials-row">';
    h += '<button class="sp-btn' + (canPick && g.canPickRoof ? " pickable" : "") + '" data-pick-roof="1"' + (!(canPick && g.canPickRoof) ? " disabled" : "") + '>'
      + '<span>🏠 Flip Tin Roof</span><span class="cnt">' + (g.roofsRemaining || 0) + '</span></button>';
    h += '<button class="sp-btn' + (canPick && sp.expand > 0 ? " pickable" : "") + '" data-pick-special="expand"' + (!(canPick && sp.expand > 0) ? " disabled" : "") + '>'
      + '<span>➕ Expand (+1 Lot)</span><span class="cnt">' + (sp.expand || 0) + '</span></button>';
    h += '<button class="sp-btn' + (canPick && sp.stamp > 0 ? " pickable" : "") + '" data-pick-special="stamp"' + (!(canPick && sp.stamp > 0) ? " disabled" : "") + '>'
      + '<span>💮 Ward Stamp (2×)</span><span class="cnt">' + (sp.stamp || 0) + '</span></button>';
    h += '<button class="sp-btn' + (canPick && sp.freeze > 0 ? " pickable" : "") + '" data-pick-special="freeze"' + (!(canPick && sp.freeze > 0) ? " disabled" : "") + '>'
      + '<span>🚧 Zoning Freeze</span><span class="cnt">' + (sp.freeze || 0) + '</span></button>';
    h += '</div></div>';
    return h;
  }

  function renderFinished() {
    var g = state.game || {};
    var scores = (g.scores || []).slice().sort(function (a, b) {
      return b.total - a.total || b.roofedTowers - a.roofedTowers || (b.cash + b.safe) - (a.cash + a.safe);
    });
    var winners = g.winnerIds || [];
    var winNames = scores.filter(function (s) { return winners.indexOf(s.id) >= 0; }).map(function (s) { return s.name; });

    var h = '<div class="card" style="text-align:center;border-color:var(--amber)">'
      + '<div style="font-size:40px;line-height:1">🏆</div>'
      + '<h2 class="display" style="margin:8px 0 4px;color:var(--amber)">' + esc(winNames.join(" & ")) + ' Win' + (winNames.length === 1 ? "s" : "") + '!</h2>'
      + '<div style="font-size:13px;color:var(--muted)">' + esc(g.endReason || "Final scores") + '</div>'
      + '</div>';

    h += '<div class="card"><table class="score-table"><thead><tr>'
      + '<th>Player</th><th class="num">Towers</th><th class="num">Cash</th><th class="num">Safe</th><th class="num">Total</th>'
      + '</tr></thead><tbody>';
    scores.forEach(function (s) {
      var isWin = winners.indexOf(s.id) >= 0;
      h += '<tr class="' + (isWin ? "win" : "") + '"><td>' + (isWin ? "👑 " : "") + esc(s.name) + '</td>'
        + '<td class="num">' + (s.towerPoints >= 0 ? "+" : "") + s.towerPoints + '</td>'
        + '<td class="num">' + s.cash + 'M</td><td class="num">' + s.safe + 'M</td>'
        + '<td class="num">' + s.total + '</td></tr>';
    });
    h += '</tbody></table>';

    if (state.you.isLeader) {
      h += '<div class="decide-row" style="margin-top:12px">'
        + '<button class="btn btn-primary" data-act="rematch"' + (busy ? " disabled" : "") + '>Play Again 🔁</button>'
        + '<button class="btn btn-ghost" data-act="lobby"' + (busy ? " disabled" : "") + '>Back to Lobby</button>'
        + '</div>';
    } else {
      h += '<div style="text-align:center;font-size:13px;color:var(--muted);margin-top:10px">Waiting for the room leader to start a rematch…</div>';
    }
    h += '</div>';

    h += renderBoard(g, state.you.seat);
    return h;
  }

  function renderRulesModal() {
    return '<div class="modal-bg" data-act="close-rules">'
      + '<div class="modal" onclick="event.stopPropagation()">'
      + '<h2 class="display">How to Play Hẻm Heights</h2>'
      + '<ul>'
      + '<li><b>Goal:</b> Finish with the most points from your Saigon tube-house towers + leftover cash &amp; safe stash.</li>'
      + '<li><b>Start:</b> Everyone starts with <b>12M</b> cash (hidden from rivals). Three alley lanes start with 3 (or 4) empty lots.</li>'
      + '<li><b>Auctions:</b> On your turn as Auctioneer, optionally tuck <b>1M</b> into your Safe, then pick either end of any Floor row, flip a Tin Roof, or pick a Street Special.</li>'
      + '<li><b>Once-Around Bidding:</b> Each other player bids higher or passes once. Then the Auctioneer either <b>Sells</b> to the high bidder or <b>Buys Out</b> by paying them the high bid. If all pass, the Auctioneer takes it free.</li>'
      + '<li><b>Building &amp; Deeds:</b> Place floors on an empty lot or stack onto an unroofed tower whose top floor is <b>≥</b> the new floor. Placing the <b>first floor</b> of a syndicate color claims its <b>Deed</b>!</li>'
      + '<li><b>Scoring:</b> The game ends when <b>2 lanes are completely roofed</b> (or no floors/roofs remain). In a <b>complete lane</b>, every tower scores <b>+(floors + roof)</b> for the owner of its <b>top floor</b>. In an <b>incomplete lane</b>, towers score <b>−(floors)</b>! The <b>Ward Stamp</b> doubles a lane (+ or −). Every 1M in Cash or Safe is +1 pt.</li>'
      + '</ul>'
      + '<button class="btn btn-primary btn-full" data-act="close-rules">Got It!</button>'
      + '</div></div>';
  }

  // ---------- events ----------
  app.addEventListener("click", function (e) {
    var btn = e.target.closest("[data-tab],[data-act],[data-lots],[data-pick-floor],[data-pick-roof],[data-pick-special],[data-bid],[data-step],[data-decide],[data-place-lane]");
    if (!btn) return;

    if (btn.dataset.tab) {
      homeTab = btn.dataset.tab; homeError = ""; render(true); return;
    }
    if (btn.dataset.act === "rules") { showRules = true; render(true); return; }
    if (btn.dataset.act === "close-rules") { showRules = false; render(true); return; }
    if (btn.dataset.act === "leave") {
      stopPolling(); saveSession(null); state = null; view = "home"; homeError = ""; render(true); return;
    }
    if (btn.dataset.act === "copy") {
      var u = joinUrl(state.code);
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(u).then(function () { toast("Invite link copied!"); }).catch(function () { toast(u); });
      } else { toast(u); }
      return;
    }
    if (btn.dataset.act === "create") {
      captureInputs();
      var name = (draft.name || "").trim();
      if (!name) { homeError = "Enter your name first."; render(true); return; }
      busy = true; homeError = ""; render(true);
      var tok = newToken();
      rpc("hem_create_room", { p_name: name, p_token: tok }).then(function (s) {
        busy = false;
        saveSession({ code: s.code, token: tok });
        applyState(s);
        startPolling();
      }).catch(function (err) {
        busy = false; homeError = cleanError(err); render(true);
      });
      return;
    }
    if (btn.dataset.act === "join") {
      captureInputs();
      var jname = (draft.name || "").trim();
      var jcode = (draft.code || "").trim().toUpperCase();
      if (!jname) { homeError = "Enter your name first."; render(true); return; }
      if (jcode.length !== 4) { homeError = "Enter the 4-letter room code."; render(true); return; }
      busy = true; homeError = ""; render(true);
      var jtok = newToken();
      rpc("hem_join_room", { p_code: jcode, p_name: jname, p_token: jtok }).then(function (s) {
        busy = false;
        saveSession({ code: s.code, token: jtok });
        applyState(s);
        startPolling();
      }).catch(function (err) {
        busy = false; homeError = cleanError(err); render(true);
      });
      return;
    }
    if (btn.dataset.lots) {
      act("hem_settings", { p_lots_per_lane: Number(btn.dataset.lots), p_version: state.version });
      return;
    }
    if (btn.dataset.act === "start") {
      act("hem_start", { p_version: state.version });
      return;
    }
    if (btn.dataset.act === "stash") {
      act("hem_stash", { p_version: state.version }, "Tucked 1M into your safe!");
      return;
    }
    if (btn.dataset.pickFloor !== undefined) {
      act("hem_pick", { p_kind: "floor", p_row: Number(btn.dataset.pickFloor), p_side: btn.dataset.side, p_version: state.version });
      return;
    }
    if (btn.dataset.pickRoof) {
      act("hem_pick", { p_kind: "roof", p_version: state.version });
      return;
    }
    if (btn.dataset.pickSpecial) {
      act("hem_pick", { p_kind: "special", p_special: btn.dataset.pickSpecial, p_version: state.version });
      return;
    }
    if (btn.dataset.step) {
      var minB = ((state.game && state.game.auction && state.game.auction.highBid) || 0) + 1;
      bidInput = Math.max(minB, Math.min(state.you.cash, bidInput + Number(btn.dataset.step)));
      render(true);
      return;
    }
    if (btn.dataset.bid !== undefined) {
      act("hem_bid", { p_amount: Number(btn.dataset.bid), p_version: state.version });
      return;
    }
    if (btn.dataset.decide) {
      act("hem_decide", { p_choice: btn.dataset.decide, p_version: state.version });
      return;
    }
    if (btn.dataset.placeLane !== undefined) {
      act("hem_place", { p_lane: Number(btn.dataset.placeLane), p_lot: Number(btn.dataset.placeLot), p_version: state.version });
      return;
    }
    if (btn.dataset.act === "rematch") {
      act("hem_rematch", { p_to_lobby: false, p_version: state.version }, "New building boom!");
      return;
    }
    if (btn.dataset.act === "lobby") {
      act("hem_rematch", { p_to_lobby: true, p_version: state.version });
      return;
    }
  });

  // ---------- boot ----------
  var urlRoom = roomFromUrl();
  if (urlRoom && (!session || session.code !== urlRoom)) {
    homeTab = "join";
    draft.code = urlRoom;
  }
  if (session && (!urlRoom || session.code === urlRoom)) {
    refresh().then(function () {
      if (session) startPolling();
      else render(true);
    });
  } else {
    render(true);
  }
})();
