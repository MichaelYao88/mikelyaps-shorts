/* Spyfall: Vietnam / USA / Japan + Region Pools Edition — party game client.
   Talks to Supabase RPCs over plain HTTPS and polls for sync (~1.5s). */
(function () {
  "use strict";

  var SUPABASE_URL = "https://fkxbqftqxvgqrtvkpglx.supabase.co";
  var SUPABASE_KEY = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImZreGJxZnRxeHZncXJ0dmtwZ2x4Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTI3NDY0MzksImV4cCI6MjEwODMyMjQzOX0.vr-ZWCCLmYlkzGIOpIVq5elFZ-10uijFELNw6ET66Bc";
  var POLL_MS = 1500;
  var STORE = "spyfallParty.session.v1";
  var CROSS = "spyfallParty.crossed.v1";
  var ROOM_PACKS_KEY = "spyfallParty.packs.v1";
  var SP = window.SpyfallPacks;
  var CNAMES = SP.COUNTRY_NAMES;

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
  var rawState = null;
  var packsByRoom = loadRoomPacks();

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
    var rp = activeRegionPacks(code);
    if (rp.length) u.searchParams.set("packs", rp.join(","));
    return u.toString();
  }
  function roomFromUrl() {
    try { var r = new URL(location.href).searchParams.get("room") || ""; return r.toUpperCase().replace(/[^A-Z]/g, "").slice(0, 4); } catch (e) { return ""; }
  }
  function linkPacksFromUrl() {
    try { return SP.parsePacksParam(new URL(location.href).searchParams.get("packs") || ""); } catch (e) { return []; }
  }
  function flag(c) { return SP.flag(c); }

  // ---------- region pool state (client-carried, compatible with the classic server flow) ----------
  function loadRoomPacks() {
    try { var o = JSON.parse(localStorage.getItem(ROOM_PACKS_KEY) || "{}"); return o && typeof o === "object" ? o : {}; } catch (e) { return {}; }
  }
  function saveRoomPacks() { try { localStorage.setItem(ROOM_PACKS_KEY, JSON.stringify(packsByRoom)); } catch (e) {} }
  function rememberRoomPacks(code, packs) {
    var p = SP.parsePacksParam((packs || []).join(","));
    if (p.length) packsByRoom[code] = p; else delete packsByRoom[code];
    saveRoomPacks();
  }
  function activeRegionPacks(code) {
    return SP.parsePacksParam((packsByRoom[code] || []).join(","));
  }
  function syncUrl() {
    if (view !== "room" || !state) return;
    try { history.replaceState(null, "", joinUrl(state.code)); } catch (e) {}
  }
  function serverPacksForSettings() {
    return state.mode === "region" ? SP.carrierPacksFor(state.settings.packs) : state.settings.packs.slice();
  }

  // ---------- live pool sync + confirmation gate (Supabase Realtime broadcast) ----------
  // Region rounds only start after the leader announces the exact pool selection and
  // every current participant acknowledges it over the live channel. Legacy/cached
  // clients never acknowledge, so the gate stays closed; if the channel is down,
  // region rounds stay blocked and classic packs remain fully playable.
  var ACK_TTL_MS = 15000;
  var ANNOUNCE_MS = 2000;
  var rt = {
    ws: null, code: "", joined: false, hb: null, retry: null,
    ownRev: 0, lastKey: "", lastAt: 0, acks: {},
    lastHostRev: 0, lastHostPacks: null,
    abortKey: "", abortFor: "", abortNextAt: 0, abortFails: 0
  };
  function rtTopic(code) { return "realtime:spyfall-packs-" + code; }
  function rtSend(obj) { try { if (rt.ws && rt.ws.readyState === 1) rt.ws.send(JSON.stringify(obj)); } catch (e) {} }
  function rtDisconnect() {
    if (rt.retry) { clearTimeout(rt.retry); rt.retry = null; }
    if (rt.hb) { clearInterval(rt.hb); rt.hb = null; }
    if (rt.ws) { try { rt.ws.onclose = null; rt.ws.close(); } catch (e) {} rt.ws = null; }
    rt.code = ""; rt.joined = false; rt.lastKey = ""; rt.lastAt = 0;
    rt.ownRev = 0; rt.acks = {}; rt.lastHostRev = 0; rt.lastHostPacks = null;
    rt.abortKey = ""; rt.abortFor = ""; rt.abortNextAt = 0; rt.abortFails = 0;
  }
  function rtConnect(code) {
    if (!("WebSocket" in window) || !code) return;
    if (rt.code === code && rt.ws && (rt.ws.readyState === 0 || rt.ws.readyState === 1)) return;
    rtDisconnect();
    rt.code = code;
    try {
      var url = SUPABASE_URL.replace(/^http/, "ws") + "/realtime/v1/websocket?apikey=" + encodeURIComponent(SUPABASE_KEY) + "&vsn=1.0.0";
      var ws = new WebSocket(url);
      rt.ws = ws;
      ws.onopen = function () {
        if (rt.ws !== ws) return;
        rtSend({ topic: rtTopic(code), event: "phx_join", payload: { config: { broadcast: { ack: false, self: false }, presence: { key: "" }, postgres_changes: [], private: false }, access_token: SUPABASE_KEY }, ref: "join" });
      };
      ws.onmessage = function (ev) {
        if (rt.ws !== ws) return;
        var m; try { m = JSON.parse(ev.data); } catch (e) { return; }
        if (!m || m.topic !== rtTopic(code)) return;
        if (m.event === "phx_reply" && m.ref === "join") {
          if (m.payload && m.payload.status === "ok") {
            rt.joined = true;
            if (rt.hb) clearInterval(rt.hb);
            rt.hb = setInterval(function () { rtSend({ topic: "phoenix", event: "heartbeat", payload: {}, ref: "hb" }); }, 25000);
            rtOnJoined();
            if (view === "room" && state) render(true);
          }
          return;
        }
        if (m.event === "broadcast" && m.payload) {
          var p = m.payload.payload || {};
          if (m.payload.event === "pool-state") onPoolState(code, p);
          else if (m.payload.event === "pool-ack") onPoolAck(code, p);
        }
      };
      ws.onclose = function () {
        if (rt.ws !== ws) return;
        rt.ws = null; rt.joined = false;
        if (rt.hb) { clearInterval(rt.hb); rt.hb = null; }
        if (rt.code === code && view === "room" && state) {
          rt.acks = {};
          if (rawState) state = buildView(rawState);
          render(true);
          maybeAbortRegionRound();
          rt.retry = setTimeout(function () {
            rt.retry = null;
            if (rt.code === code && view === "room" && state && !rt.ws) { rt.code = ""; rtConnect(code); }
          }, 3000);
        }
      };
      ws.onerror = function () {};
    } catch (e) { rt.ws = null; }
  }
  function leaderIdOf() {
    var l = state && state.players ? state.players.filter(function (p) { return p.isLeader; })[0] : null;
    return l ? l.id : "";
  }
  function isLeaderMe() {
    return !!(state && state.you && state.you.isLeader && state.players && state.players.some(function (p) { return p.id === state.you.id && p.isLeader; }));
  }
  function rtOnJoined() {
    if (!state) return;
    if (isLeaderMe()) {
      rt.acks = {};
      rt.lastKey = "";
      rt.lastAt = 0;
      maybeBroadcastPacks();
    } else {
      tryAck();
    }
  }
  function hostSel() { return state && state.mode === "region" ? state.settings.packs.slice() : []; }
  function rtBroadcastPoolState(code, packs, rev) {
    if (!rt.joined || rt.code !== code || !state) return;
    rtSend({ topic: rtTopic(code), event: "broadcast", payload: { type: "broadcast", event: "pool-state", payload: { leaderId: state.you.id, protocol: SP.PROTOCOL_VERSION, packs: packs || [], rev: rev } }, ref: "pool-state" });
  }
  // Selection (or player list) changed on the leader: new rev invalidates all old acks.
  function hostAnnounceNow(packs) {
    if (!state || !rt.joined || !isLeaderMe()) return;
    var sel = SP.canonicalRegion(packs || []);
    var psig = (state.players || []).map(function (p) { return p.id; }).join(",");
    rt.ownRev = Date.now();
    rt.acks = {};
    rt.lastKey = sel.join(",") + "|" + psig;
    rt.lastAt = Date.now();
    rtBroadcastPoolState(state.code, sel, rt.ownRev);
  }
  // Leader re-announces the selection while in the lobby / reveal / a region round.
  function maybeBroadcastPacks() {
    if (!state || !rt.joined || !isLeaderMe() || !rt.code) return;
    var phase = state.phase;
    if (!(phase === "lobby" || phase === "reveal" || phase === "playing")) return;
    var sel = hostSel();
    var psig = (state.players || []).map(function (p) { return p.id; }).join(",");
    var key = sel.join(",") + "|" + psig;
    var now = Date.now();
    if (key !== rt.lastKey) {
      rt.ownRev = now;
      rt.acks = {};
      rt.lastKey = key;
      rt.lastAt = now;
      rtBroadcastPoolState(state.code, sel, rt.ownRev);
      if (phase !== "playing") render(true);
      return;
    }
    if (now - rt.lastAt >= ANNOUNCE_MS) {
      rt.lastAt = now;
      rtBroadcastPoolState(state.code, sel, rt.ownRev);
    }
  }
  function onPoolState(code, msg) {
    if (!state || state.code !== code || rt.code !== code || !rawState) return;
    if (!SP.isPoolStateFor(msg, leaderIdOf())) return;
    if (isLeaderMe()) return; // leader's own state is authoritative
    var packs = SP.canonicalRegion(msg.packs);
    if (rawState.phase === "lobby") {
      rt.lastHostRev = msg.rev;
      rt.lastHostPacks = packs;
      var cur = activeRegionPacks(code);
      if (packs.join(",") !== cur.join(",")) {
        rememberRoomPacks(code, packs);
        state = buildView(rawState);
        syncUrl();
        render(true);
      }
      tryAck();
    } else if (rawState.phase === "reveal" || rawState.phase === "playing") {
      if (SP.sameRegionPacks(packs, activeRegionPacks(code))) {
        // Heartbeat for the current selection during a round/reveal.
        rt.lastHostRev = msg.rev;
        rt.lastHostPacks = packs;
        tryAck();
        return;
      }
      // Catch-up for an out-of-sync client (e.g. it still had a stale region map when the
      // leader switched to classic); never swap pools mid-round on an in-sync client.
      if (rawState.phase === "reveal" || !state.regionReady) {
        rt.lastHostRev = msg.rev;
        rt.lastHostPacks = packs;
        rememberRoomPacks(code, packs);
        state = buildView(rawState);
        syncUrl();
        render(true);
        tryAck();
      }
    }
  }
  function tryAck() {
    if (!state || !rt.joined || rt.code !== state.code || isLeaderMe() || !rawState) return;
    if (state.mode !== "region" || !state.regionReady) return;
    if (!rt.lastHostRev || rt.lastHostPacks === null) return;
    if (!SP.sameRegionPacks(rt.lastHostPacks, state.settings.packs)) return;
    rtSend({ topic: rtTopic(state.code), event: "broadcast", payload: { type: "broadcast", event: "pool-ack", payload: {
      leaderId: leaderIdOf(), playerId: state.you.id, protocol: SP.PROTOCOL_VERSION, packs: rt.lastHostPacks.slice(), rev: rt.lastHostRev
    } }, ref: "pool-ack" });
  }
  function onPoolAck(code, msg) {
    if (!state || state.code !== code || rt.code !== code || !rt.joined || !isLeaderMe() || !rawState) return;
    if (!SP.isAckFor(msg, { leaderId: state.you.id, rev: rt.ownRev, protocol: SP.PROTOCOL_VERSION, packs: hostSel() })) return;
    if (!state.players.some(function (p) { return p.id === msg.playerId; })) return;
    rt.acks[msg.playerId] = Date.now();
    if (rawState.phase !== "playing") render(true);
  }
  function regionGate() {
    if (!state || state.mode !== "region") return { ok: true, confirmed: [], waiting: [] };
    return SP.checkConfirmations(state.players || [], rt.acks, {
      leaderId: leaderIdOf(),
      now: Date.now(),
      ttlMs: ACK_TTL_MS,
      leaderReady: isLeaderMe() && rt.joined && !!state.regionReady
    });
  }
  // Leader safety net: if the live channel drops, the carrier stops matching, or the
  // roster/settings change unexpectedly during a region round, end the round instead
  // of letting anyone see a classic secret. A failed reveal clears the latch and
  // retries with capped exponential backoff.
  function maybeAbortRegionRound() {
    if (!state || !rawState || !isLeaderMe() || state.mode !== "region" || state.phase !== "playing" || rawState.phase !== "playing") return;
    var key = state.code + ":" + (state.round ? state.round.no : 0);
    if (rt.abortKey !== key) {
      rt.abortKey = key;
      rt.abortFor = "";
      rt.abortNextAt = 0;
      rt.abortFails = 0;
    }
    if (rt.abortFor === key || Date.now() < rt.abortNextAt) return;
    var bad = !rt.joined || !state.regionReady || !regionGate().ok;
    if (!bad || busy) return;
    rt.abortFor = key;
    act("spyfall_reveal", null, "Region sync changed — round ended safely.", function () {
      // spyfall_reveal failed: release the latch so a later state refresh can retry.
      if (rt.abortFor === key) rt.abortFor = "";
      rt.abortFails += 1;
      rt.abortNextAt = Date.now() + SP.abortBackoffMs(rt.abortFails);
    });
  }
  function activePackIcons() {
    var packs = (state && state.settings && state.settings.packs) || SP.CLASSIC_PACKS;
    return packs.map(function (p) { return SP.packIcon(p); }).join("");
  }
  function stripRegionRound(rawRound) {
    var r = Object.assign({}, rawRound);
    ["locationId", "locationName", "country", "emoji", "guessLocationId", "guessLocationName"].forEach(function (f) { delete r[f]; });
    return r;
  }
  // Region rounds are a 1:1 index mapping onto the canonical server carrier (validated
  // and sorted by stable server id, never by RPC array order). The server's draw,
  // guess verdict, outcome and scores stay authoritative; only location labels and
  // local roles are translated here. Anything inconsistent fails closed.
  function buildView(raw) {
    var view = {};
    for (var k in raw) if (Object.prototype.hasOwnProperty.call(raw, k)) view[k] = raw[k];
    var region = activeRegionPacks(raw.code);
    var custom = region.length ? SP.locationsForPacks(region) : [];
    var serverLocs = raw.locations || [];
    var rawPacks = (raw.settings && raw.settings.packs) || [];
    var canonical = region.length ? SP.canonicalServerLocations(rawPacks, serverLocs, region) : null;
    var regionReady = region.length > 0 && !!canonical;
    view.mode = region.length ? "region" : "classic";
    view.rawLocations = region.length ? (canonical || []) : serverLocs;
    if (region.length) {
      view.settings = { packs: region.slice(), spyCount: raw.settings.spyCount, timerMinutes: raw.settings.timerMinutes };
      view.locations = regionReady ? custom.map(function (l) { return { id: l.id, name: l.name, emoji: l.emoji, country: l.country }; }) : [];
    } else {
      view.settings = { packs: rawPacks.slice(), spyCount: raw.settings.spyCount, timerMinutes: raw.settings.timerMinutes };
      view.locations = serverLocs;
    }
    view.you = raw.you ? Object.assign({}, raw.you) : raw.you;
    view.players = (raw.players || []).map(function (p) { return Object.assign({}, p); });

    function failRegion() {
      regionReady = false;
      view.locations = [];
      view.rawLocations = [];
    }

    if (region.length && raw.round) {
      var srv = raw.round;
      if (!regionReady) {
        // Region mode is syncing/blocked: never surface the carrier's classic fields.
        view.round = stripRegionRound(srv);
      } else {
        var spy = !!(raw.you && raw.you.isSpy);
        // While playing, the spy must never have the secret computed or stored on state.
        if (raw.phase === "reveal" || !spy) {
          var srvIdx = SP.customIndexForServer(canonical, srv.locationId);
          var loc = srvIdx >= 0 ? custom[srvIdx] : null;
          var guessed = null;
          if (raw.phase === "reveal" && srv.guessLocationId) {
            var gIdx = SP.customIndexForServer(canonical, srv.guessLocationId);
            guessed = gIdx >= 0 ? custom[gIdx] : null;
          }
          if (!loc || (raw.phase === "reveal" && srv.guessLocationId && !guessed)) {
            // The server's round ids are not in our validated canonical carrier: fail closed.
            failRegion();
            view.round = stripRegionRound(srv);
          } else {
            view.round = Object.assign({}, srv);
            view.round.country = loc.country;
            view.round.locationId = loc.id;
            view.round.locationName = loc.name;
            view.round.emoji = loc.emoji;
            if (raw.phase === "playing" && raw.you && !spy) {
              view.you.role = SP.roleForRound(SP.roleSeed(raw.code, srv.no, srv.locationId), loc.country, raw.you.id);
            }
            if (raw.phase === "reveal") {
              if (guessed) {
                view.round.guessLocationId = guessed.id;
                view.round.guessLocationName = guessed.name;
                view.round.reason = (srv.guessByName || "The spy") + " (spy) guessed " + guessed.name + " — " +
                  (srv.outcome === "spies" ? "correct! The spy wins!" : "wrong! Locals win.");
              }
              var rseed = SP.roleSeed(raw.code, srv.no, srv.locationId);
              view.players.forEach(function (p) { if (!p.isSpy) p.role = SP.roleForRound(rseed, loc.country, p.id); });
            }
          }
        } else {
          // Spy while playing: keep the redacted round and strip any country-specific roles.
          view.round = Object.assign({}, srv);
          view.players.forEach(function (p) { if (!p.isSpy) p.role = null; });
        }
      }
    }
    view.regionReady = region.length ? regionReady : true;
    return view;
  }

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
        saveSession(null); state = null; rawState = null; view = "home"; stopPolling(); rtDisconnect();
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
    rawState = s;
    state = buildView(s);
    view = "room";
    if (prevCode !== s.code || prevRound !== (s.round && s.round.no) || (prevPhase && prevPhase !== s.phase && s.phase === "playing")) {
      peeking = false; guessOpen = false; guessPick = null; confirmReveal = false;
    }
    loadCrossed();
    render(false);
    rtConnect(s.code);
    maybeBroadcastPacks();
    if (!isLeaderMe()) tryAck();
    maybeAbortRegionRound();
  }

  function act(fn, extra, okMsg, onFail) {
    if (busy) return Promise.resolve();
    busy = true; render(true);
    return authed(fn, extra).then(function (s) {
      busy = false;
      applyState(s);
      if (okMsg) toast(okMsg);
    }).catch(function (e) {
      busy = false;
      if (onFail) onFail(e);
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
    var gate = state.mode === "region" ? regionGate() : null;
    var gateSig = gate ? [rt.joined, gate.ok, gate.waiting.map(function (p) { return p.id; }).join(",")] : [rt.joined];
    return JSON.stringify([state, busy, offline, peeking, guessOpen, guessPick, confirmReveal, crossed, gateSig]);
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
      '<div class="edition">' + flag('vn') + ' Vietnam · ' + flag('us') + ' USA · ' + flag('jp') + ' Japan</div>' +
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
    return '<div class="topbar"><div class="brand">🕵️ SPY<span>FALL</span> ' + activePackIcons() + '</div><button class="linkbtn" data-act="leave">Leave room</button></div>';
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

    var packs = st.packs || [];
    var regionMode = state.mode === "region";
    var dis = leader ? "" : " disabled";
    h += '<div class="card' + (leader ? "" : " readonly") + '"><h2>Location packs</h2><div class="opts">';
    SP.CLASSIC_PACKS.forEach(function (c) {
      var on = !regionMode && packs.indexOf(c) >= 0;
      h += '<button class="chip pack' + (on ? " on" : "") + '" data-act="pack" data-c="' + c + '"' + dis + '>' + (on ? "✓ " : "") + flag(c) + " " + esc(CNAMES[c]) + '</button>';
    });
    var all = !regionMode && packs.length === SP.CLASSIC_PACKS.length;
    h += '<button class="chip pack' + (all ? " on" : "") + '" data-act="pack-all"' + dis + '>' + (all ? "🌏 All Mixed (VN + US + JP)" : "🌏 Mix all three") + '</button>';
    h += '</div><div class="poolsep">or region pools</div><div class="opts">';
    SP.REGION_PACKS.forEach(function (c) {
      var on = regionMode && packs.indexOf(c) >= 0;
      h += '<button class="chip pack' + (on ? " on" : "") + '" data-act="pool" data-c="' + c + '"' + dis + '>' + (on ? "✓ " : "") + SP.packIcon(c) + " " + esc(SP.packName(c)) + '</button>';
    });
    var both = regionMode && packs.length === SP.REGION_PACKS.length;
    h += '<button class="chip pack' + (both ? " on" : "") + '" data-act="pool-all"' + dis + '>' + (both ? "🌍 Both Pools Selected" : "🌍 Select Both Pools") + '</button>';
    h += '</div><div class="pooldesc">' +
      '<div><b>' + SP.packIcon("we") + ' West Europe:</b> ' + esc(SP.packCountriesText("we")) + '.</div>' +
      '<div><b>' + SP.packIcon("sw") + ' The Second World:</b> ' + esc(SP.packCountriesText("sw")) + '. <span class="muted">(USSR and its satellite states)</span></div>' +
      '</div>';
    h += '<p class="hint" id="loc-count">' + (regionMode && !state.regionReady ? "Syncing locations with the room…" : state.locations.length + " locations in play") + '</p>';
    var gate = regionMode ? regionGate() : null;
    if (regionMode) {
      if (leader) {
        h += '<div class="gate ' + (gate.ok && rt.joined ? "ok" : "wait") + '" id="region-gate">';
        h += '<b>' + (gate.ok && rt.joined ? "✓ Region pools confirmed by everyone" : "⏳ Region pools need confirmation from everyone") + '</b>';
        h += '<ul class="sync-list">' + state.players.map(function (p) {
          var ok = gate.confirmed.indexOf(p.id) >= 0 && rt.joined;
          return '<li class="' + (ok ? "ok" : "wait") + '">' + (ok ? "✓" : "⏳") + " " + esc(p.name) + (p.id === me.id ? " (you)" : "") + '</li>';
        }).join("") + '</ul>';
        if (!rt.joined) h += '<div class="gatewarn">Live sync is unavailable right now, so region rounds are blocked. Classic packs still work — or reconnect and try again.</div>';
        else if (!state.regionReady) h += '<div class="gatewarn">Syncing the room server to the selected pools…</div>';
        else if (!gate.ok) h += '<div class="gatewarn">Waiting for everyone to load the updated page and confirm the pools. Old or cached clients never confirm — ask them to refresh.</div>';
        h += '</div>';
      } else {
        var ownOk = rt.joined && state.regionReady;
        h += '<div class="gate ' + (ownOk ? "ok" : "wait") + '" id="region-gate"><b>' + (ownOk ? "✓ Your device is synced to the region pools" : "⏳ Syncing region pools…") + '</b>' +
          '<div class="gatewarn">' + (ownOk ? "The Room Leader can start only after every player confirms. Keep this page open." : "Keep this page open — the Room Leader is waiting for your confirmation.") + '</div></div>';
      }
      h += '<p class="hint">Region rooms stay on region pools. To play classic packs, leave and create a new room.</p>';
    }
    h += '<h2 style="margin-top:16px">Number of spies</h2><div class="opts">' +
      [1, 2].map(function (k) { return '<button class="chip' + (st.spyCount === k ? " on" : "") + '" data-act="spies" data-n="' + k + '"' + (leader ? "" : " disabled") + '>' + (k === 1 ? "🕵️ 1 Spy" : "🕵️🕵️ 2 Spies") + '</button>'; }).join("") + '</div>';
    h += '<h2 style="margin-top:16px">Round timer</h2><div class="opts">' +
      [6, 8, 10].map(function (k) { return '<button class="chip' + (st.timerMinutes === k ? " on" : "") + '" data-act="timer" data-n="' + k + '"' + (leader ? "" : " disabled") + '>⏱ ' + k + ' min' + (k === 8 ? " ★" : "") + '</button>'; }).join("") + '</div>';
    if (!leader) h += '<p class="hint">Only the Room Leader can change these.</p>';
    h += '</div>';

    if (leader) {
      var regionOk = !regionMode || !!(gate && gate.ok && rt.joined && state.regionReady);
      h += '<button class="btn primary mt" data-act="start"' + (n < 2 || busy || !regionOk ? " disabled" : "") + '>▶ Start Game</button>';
      if (n < 2) h += '<p class="hint">Need at least 2 players to start.</p>';
      else if (!regionOk) h += '<p class="hint">Region rounds start only after every player confirms the selected pools.</p>';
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
    var h = topbar();
    if (state.mode === "region" && !state.regionReady) {
      return h + '<div class="card gate wait" id="region-sync"><b>⏳ Region pools are not synced on this device</b>' +
        '<p class="hint">The secret stays hidden until this page matches the room\'s selected pools. If this persists, ask the Room Leader to end the round.</p></div>';
    }
    if (state.mode === "region" && !rt.joined) {
      h += '<div class="gatewarn" style="margin-top:10px">Live sync lost — keep this page open. The Room Leader may end the round if the player list changes.</div>';
    }
    var rem = remainingMs();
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

  function renderReveal() {
    var r = state.round, me = state.you, leader = me.isLeader;
    var h = topbar();
    if (state.mode === "region" && !state.regionReady) {
      return h + '<div class="card gate wait" id="region-sync"><b>⏳ Region pools are still syncing on this device</b>' +
        '<p class="hint">This page has not matched the room\'s selected pools yet, so the result stays hidden for a moment. It will appear automatically.</p></div>';
    }
    var spies = r.spies || [];
    h += '<div class="card reveal-head"><div class="big">' + flag(r.country) + '</div><div class="hint" style="margin:0">The secret location was</div>' +
      '<div class="loc">' + esc(r.emoji ? r.emoji + " " : "") + esc(r.locationName) + '</div>' +
      '<div class="outcome ' + esc(r.outcome || "") + '">' + (r.outcome === "spies" ? "🕵️ " : r.outcome === "locals" ? "🎉 " : "🔎 ") + esc(r.reason || "") + '</div>' +
      '<p class="hint">' + (spies.length > 1 ? "The spies were " : "The spy was ") + '<b>' + spies.map(function (s) { return esc(s.name); }).join(" & ") + '</b></p></div>';
    h += '<div class="card"><h2>Everyone\'s roles</h2><ul class="roles">' + state.players.map(function (p) {
      return '<li class="' + (p.isSpy ? "spy" : "") + '">' + avatar(p, p.isSpy) + '<span class="nm">' + esc(p.name) + (p.id === me.id ? " (you)" : "") + '</span>' +
        '<span class="rl">' + (p.isSpy ? "🕵️ SPY" : esc(p.role || "")) + '</span><span class="sc">' + p.score + ' pt</span></li>';
    }).join("") + '</ul></div>';
    if (leader) {
      var gate = state.mode === "region" ? regionGate() : { ok: true };
      var canStart = state.mode !== "region" || !!(gate.ok && rt.joined && state.regionReady);
      h += '<button class="btn primary mt" data-act="start"' + (busy || !canStart ? " disabled" : "") + '>🔁 New Round (Keep Room)</button>';
      if (!canStart) h += '<p class="hint">Waiting for every player to confirm the region pools before the next round…</p>';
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

  function applySelection(packs) {
    if (!state || busy) return;
    var code = state.code;
    var prev = (packsByRoom[code] || []).slice();
    var region = SP.REGION_PACKS.filter(function (p) { return packs.indexOf(p) >= 0; });
    var classic = SP.CLASSIC_PACKS.filter(function (p) { return packs.indexOf(p) >= 0; });
    // Guests that joined a region room keep that pool selection. Switching the same
    // room back to classic could leave them on a stale region map when live sync is
    // missing, so only a lone host in a fresh lobby may revert; otherwise use a new room.
    if (state.mode === "region" && !region.length) {
      var aloneFresh = state.players.length === 1 && rawState && rawState.phase === "lobby" && !rawState.round;
      if (!aloneFresh) {
        toast("Region rooms stay on region pools. Leave and create a new room for classic packs.");
        render(true);
        return;
      }
    }
    rememberRoomPacks(code, region);
    syncUrl();
    hostAnnounceNow(region);
    // Region pools use a same-size classic carrier (26 / 13 / 39 locations) so the
    // existing server draw, guess verdicts and scores stay authoritative.
    var serverPacks = region.length ? SP.carrierPacksFor(region) : classic;
    act("spyfall_settings", {
      p_packs: serverPacks,
      p_spy_count: state.settings.spyCount,
      p_timer_minutes: state.settings.timerMinutes
    }, "", function () {
      rememberRoomPacks(code, prev);
      syncUrl();
      hostAnnounceNow(prev);
    });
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
      saveSession(null); state = null; rawState = null; view = "home"; stopPolling(); rtDisconnect(); peeking = false; guessOpen = false;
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
      navigator.share({ title: "Spyfall VN · USA · JP", text: "Join my Spyfall room " + state.code, url: joinUrl(state.code) }).catch(function () {});
    }
    else if (a === "pack") {
      var c = t.getAttribute("data-c");
      if (state.mode === "region") { applySelection([c]); }
      else {
        var packs = (state.settings.packs || []).slice();
        var i = packs.indexOf(c);
        if (i >= 0) packs.splice(i, 1); else packs.push(c);
        if (!packs.length) { toast("Keep at least one pack!"); return; }
        applySelection(packs);
      }
    }
    else if (a === "pack-all") applySelection(SP.CLASSIC_PACKS.slice());
    else if (a === "pool") {
      var pc = t.getAttribute("data-c");
      if (state.mode !== "region") { applySelection([pc]); }
      else {
        var rpacks = (state.settings.packs || []).slice();
        var ri = rpacks.indexOf(pc);
        if (ri >= 0) rpacks.splice(ri, 1); else rpacks.push(pc);
        if (!rpacks.length) { toast("Keep at least one pool!"); return; }
        applySelection(rpacks);
      }
    }
    else if (a === "pool-all") applySelection(SP.REGION_PACKS.slice());
    else if (a === "spies") act("spyfall_settings", { p_packs: serverPacksForSettings(), p_spy_count: +t.getAttribute("data-n"), p_timer_minutes: state.settings.timerMinutes });
    else if (a === "timer") act("spyfall_settings", { p_packs: serverPacksForSettings(), p_spy_count: state.settings.spyCount, p_timer_minutes: +t.getAttribute("data-n") });
    else if (a === "start") {
      if (state.mode === "region") {
        if (!rt.joined) { toast("Live sync is unavailable — region rounds are blocked. Use classic packs or check your connection."); render(true); return; }
        if (!state.regionReady) { toast("Region pools are still syncing. Try again in a moment."); return; }
        if (!regionGate().ok) { toast("Waiting for every player to confirm the region pools…"); render(true); return; }
      }
      act("spyfall_start");
    }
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
    else if (a === "guess-confirm") {
      if (!guessPick) return;
      guessOpen = false;
      if (state.mode === "region") {
        if (!state.regionReady) { toast("Region pools are not synced yet."); render(true); return; }
        var gidx = -1;
        for (var gi = 0; gi < state.locations.length; gi++) if (state.locations[gi].id === guessPick) { gidx = gi; break; }
        var gid = gidx >= 0 ? SP.serverIdForCustomIndex(state.rawLocations, gidx) : null;
        if (!gid) { toast("Could not send that guess. Try again."); return; }
        act("spyfall_guess", { p_location: gid });
      } else {
        act("spyfall_guess", { p_location: guessPick });
      }
    }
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
    var lp = linkPacksFromUrl();
    if (lp.length) rememberRoomPacks(pendingRoom, lp);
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
