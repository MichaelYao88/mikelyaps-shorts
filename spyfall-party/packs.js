/* Spyfall location pack catalogue.
   Classic packs (Vietnam / America / Japan) come from the room server.
   Region pools (West Europe / The Second World) are defined here and drawn
   deterministically on the client so they work with the existing room flow. */
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory();
  else root.SpyfallPacks = factory();
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";

  var CLASSIC_PACKS = ["vn", "us", "jp"];
  var REGION_PACKS = ["we", "sw"];

  var COUNTRY_NAMES = {
    vn: "Vietnam", us: "America", jp: "Japan",
    uk: "United Kingdom", ie: "Ireland", fr: "France", de: "Germany",
    nl: "Netherlands", be: "Belgium", ch: "Switzerland", pt: "Portugal",
    es: "Spain", it: "Italy",
    su: "Soviet Union", pl: "Poland", dd: "East Germany", cs: "Czechoslovakia",
    hu: "Hungary", ro: "Romania", bg: "Bulgaria"
  };

  var PACK_DEFS = [
    { id: "vn", name: "Vietnam", kind: "classic", server: true, countries: ["vn"] },
    { id: "us", name: "America", kind: "classic", server: true, countries: ["us"] },
    { id: "jp", name: "Japan", kind: "classic", server: true, countries: ["jp"] },
    { id: "we", name: "West Europe", kind: "region", server: false,
      countries: ["uk", "ie", "fr", "de", "nl", "be", "ch", "pt", "es", "it"] },
    { id: "sw", name: "The Second World", kind: "region", server: false,
      countries: ["su", "pl", "dd", "cs", "hu", "ro", "bg"] }
  ];

  var PACKS = {};
  PACK_DEFS.forEach(function (p) { PACKS[p.id] = p; });

  // ---------- locations (region pools only; classic locations come from the server) ----------
  var LOCATIONS_BY_PACK = {
    we: [
      { id: "we-uk-pub", name: "The Local Pub", emoji: "🍻", country: "uk" },
      { id: "we-uk-tube", name: "London Tube at Rush Hour", emoji: "🚇", country: "uk" },
      { id: "we-uk-stadium", name: "Premier League Stadium Tour", emoji: "⚽", country: "uk" },
      { id: "we-ie-pub", name: "Temple Bar Pub", emoji: "🍺", country: "ie" },
      { id: "we-ie-gaa", name: "Sunday Gaelic Match", emoji: "🏐", country: "ie" },
      { id: "we-fr-boulangerie", name: "Village Boulangerie", emoji: "🥖", country: "fr" },
      { id: "we-fr-cafe", name: "Café Terrace on the Square", emoji: "☕", country: "fr" },
      { id: "we-fr-riviera", name: "Riviera Beach Club", emoji: "🏖️", country: "fr" },
      { id: "we-de-biergarten", name: "Biergarten", emoji: "🍺", country: "de" },
      { id: "we-de-autobahn", name: "Autobahn Service Station", emoji: "🚗", country: "de" },
      { id: "we-de-ubahn", name: "U-Bahn Platform", emoji: "🚇", country: "de" },
      { id: "we-nl-bike", name: "Canal-Side Bike Lane", emoji: "🚲", country: "nl" },
      { id: "we-nl-stroopwafel", name: "Stroopwafel Stall", emoji: "🧇", country: "nl" },
      { id: "we-nl-windmill", name: "Windmill Photo Stop", emoji: "🌷", country: "nl" },
      { id: "we-be-frites", name: "Frites Kiosk", emoji: "🍟", country: "be" },
      { id: "we-be-cafe", name: "Grand-Place Café", emoji: "☕", country: "be" },
      { id: "we-ch-cablecar", name: "Alpine Cable Car", emoji: "🚡", country: "ch" },
      { id: "we-ch-fondue", name: "Fondue Chalet", emoji: "🧀", country: "ch" },
      { id: "we-pt-pastel", name: "Pastel de Nata Bakery", emoji: "🥧", country: "pt" },
      { id: "we-pt-tram", name: "Tram 28", emoji: "🚋", country: "pt" },
      { id: "we-es-tapas", name: "Tapas Bar", emoji: "🥘", country: "es" },
      { id: "we-es-beach", name: "Beach Chiringuito", emoji: "🏖️", country: "es" },
      { id: "we-es-tablao", name: "Flamenco Tablao", emoji: "💃", country: "es" },
      { id: "we-it-espresso", name: "Corner Espresso Bar", emoji: "☕", country: "it" },
      { id: "we-it-vespa", name: "Vespa Repair Shop", emoji: "🛵", country: "it" },
      { id: "we-it-pizzeria", name: "Roman Pizzeria", emoji: "🍕", country: "it" }
    ],
    sw: [
      { id: "sw-su-metro", name: "Moscow Metro Station", emoji: "🚇", country: "su" },
      { id: "sw-su-kitchen", name: "Communal Flat Kitchen", emoji: "🍲", country: "su" },
      { id: "sw-pl-milkbar", name: "Milk Bar (Bar Mleczny)", emoji: "🥟", country: "pl" },
      { id: "sw-pl-canteen", name: "Coal Mine Canteen", emoji: "⛏️", country: "pl" },
      { id: "sw-pl-shipyard", name: "Gdańsk Shipyard Gate", emoji: "⚓", country: "pl" },
      { id: "sw-dd-checkpoint", name: "Checkpoint Crossing", emoji: "🛂", country: "dd" },
      { id: "sw-dd-trabant", name: "Trabant Repair Garage", emoji: "🚗", country: "dd" },
      { id: "sw-cs-beerhall", name: "Pilsner Beer Hall", emoji: "🍺", country: "cs" },
      { id: "sw-cs-skoda", name: "Škoda Factory Floor", emoji: "🔧", country: "cs" },
      { id: "sw-hu-bath", name: "Thermal Bath House", emoji: "♨️", country: "hu" },
      { id: "sw-ro-castle", name: "Bran Castle Tour", emoji: "🏰", country: "ro" },
      { id: "sw-ro-station", name: "Bucharest Railway Station", emoji: "🚉", country: "ro" },
      { id: "sw-bg-beach", name: "Black Sea Beach Bar", emoji: "🏖️", country: "bg" }
    ]
  };

  // ---------- local roles per country (used when the client draws the round) ----------
  var ROLES = {
    uk: ["Queue Marshall", "Pub Quiz Captain", "Tube Commuter", "Tea Brewer", "Sarcastic Weather Watcher"],
    ie: ["Pub Storyteller", "GAA Supporter", "Tea Round Organiser", "Rain-Jacket Wearer", "Local Matchmaker"],
    fr: ["Baguette Carrier", "Café Philosopher", "Metro Striker", "Wine Snob", "Sunday Market Regular"],
    de: ["Beer Garden Waiter", "Autobahn Speedster", "Bread Roll Collector", "Club-Local Regular", "Recycling Inspector"],
    nl: ["Canal Cyclist", "Bike-Bell Ringer", "Stroopwafel Dipper", "Curtain Inspector", "Cheese Negotiator"],
    be: ["Frites Sauce Critic", "Lambic Beer Taster", "Comic Shop Browser", "Waffle Vendor", "EU Bureaucrat"],
    ch: ["Cable Car Operator", "Fondue Stirrer", "Alpine Yodeller", "Watchmaker", "Neutral Diplomat"],
    pt: ["Pastel de Nata Regular", "Tram 28 Rider", "Fado Hummer", "Codfish Chef", "Azulejo Tiler"],
    es: ["Tapas Grazer", "Siesta Enforcer", "Beach Umbrella Seller", "Flamenco Clapper", "Olive Snacker"],
    it: ["Espresso Shooter", "Vespa Rider", "Gelato Taster", "Hand-Talker", "Pizza Inspector"],
    su: ["Kolkhoz Potato Counter", "Moscow Metro Rider", "Communal Kitchen Cook", "Queue Veteran", "Satellite Engineer"],
    pl: ["Milk Bar Regular", "Coal Miner", "Pickle Jar Opener", "Pierogi Maker", "Solidarity Sign Painter"],
    dd: ["Border Guard", "Trabant Driver", "Stasi Informant", "Permanent Queue Sitter", "Wall Painter"],
    cs: ["Pilsner Pourer", "Škoda Line Worker", "Puppet Maker", "Defenestration Enthusiast", "Becherovka Sipper"],
    hu: ["Thermal Bath Soaker", "Ruin Bar Bartender", "Paprika Seller", "Rubik's Cube Solver", "Goulash Stirrer"],
    ro: ["Castle Tour Guide", "Palace Balcony Waiter", "Vampire Impersonator", "Lookalike Contestant", "Bucharest Taxi Driver"],
    bg: ["Rose Oil Distiller", "Black Sea Lifeguard", "Yogurt Connoisseur", "Banitsa Baker", "Beach Chair Renter"]
  };

  // ---------- flags & pool icons ----------
  function starPoints(cx, cy, r) {
    var pts = [];
    for (var i = 0; i < 10; i++) {
      var rad = i % 2 ? r * 0.45 : r;
      var ang = -Math.PI / 2 + i * Math.PI / 5;
      pts.push((cx + Math.cos(ang) * rad).toFixed(2) + "," + (cy + Math.sin(ang) * rad).toFixed(2));
    }
    return pts.join(" ");
  }

  function svg(label, body) {
    return '<svg class="flg" viewBox="0 0 30 20" aria-label="' + label + '">' + body + "</svg>";
  }

  var FLAG_SVG = {
    vn: svg("Vietnam", '<rect width="30" height="20" fill="#da251d"/><polygon fill="#ff0" points="15,3.2 16.6,8.1 21.8,8.1 17.6,11.1 19.2,16 15,13 10.8,16 12.4,11.1 8.2,8.1 13.4,8.1"/>'),
    us: svg("USA", '<rect width="30" height="20" fill="#fff"/>' +
      [0, 2, 4, 6, 8, 10, 12].map(function (i) { return '<rect y="' + (i * 20 / 13) + '" width="30" height="' + (20 / 13) + '" fill="#b22234"/>'; }).join("") +
      '<rect width="13" height="' + (20 * 7 / 13) + '" fill="#3c3b6e"/><g fill="#fff">' +
      [1.5, 4, 6.5, 9, 11.5].map(function (x, i) { return '<circle cx="' + x + '" cy="' + (i % 2 ? 4.2 : 2.2) + '" r=".7"/><circle cx="' + x + '" cy="' + (i % 2 ? 8.2 : 6.2) + '" r=".7"/>'; }).join("") + "</g>"),
    jp: svg("Japan", '<rect width="30" height="20" fill="#fff" stroke="#ddd" stroke-width=".6"/><circle cx="15" cy="10" r="6" fill="#bc002d"/>'),

    uk: svg("United Kingdom", '<rect width="30" height="20" fill="#012169"/><path d="M0 0l30 20M30 0L0 20" stroke="#fff" stroke-width="4"/><path d="M0 0l30 20M30 0L0 20" stroke="#c8102e" stroke-width="2"/><path d="M15 0v20M0 10h30" stroke="#fff" stroke-width="6"/><path d="M15 0v20M0 10h30" stroke="#c8102e" stroke-width="3.2"/>'),
    ie: svg("Ireland", '<rect width="10" height="20" fill="#169b62"/><rect x="10" width="10" height="20" fill="#fff"/><rect x="20" width="10" height="20" fill="#ff883e"/>'),
    fr: svg("France", '<rect width="10" height="20" fill="#002395"/><rect x="10" width="10" height="20" fill="#fff"/><rect x="20" width="10" height="20" fill="#ed2939"/>'),
    de: svg("Germany", '<rect width="30" height="6.67" fill="#000"/><rect y="6.67" width="30" height="6.67" fill="#dd0000"/><rect y="13.33" width="30" height="6.67" fill="#ffce00"/>'),
    nl: svg("Netherlands", '<rect width="30" height="6.67" fill="#ae1c28"/><rect y="6.67" width="30" height="6.67" fill="#fff"/><rect y="13.33" width="30" height="6.67" fill="#21468b"/>'),
    be: svg("Belgium", '<rect width="10" height="20" fill="#000"/><rect x="10" width="10" height="20" fill="#fae042"/><rect x="20" width="10" height="20" fill="#ed2939"/>'),
    ch: svg("Switzerland", '<rect width="30" height="20" fill="#d52b1e"/><rect x="13" y="4" width="4" height="12" fill="#fff"/><rect x="9" y="8" width="12" height="4" fill="#fff"/>'),
    pt: svg("Portugal", '<rect width="12" height="20" fill="#046a38"/><rect x="12" width="18" height="20" fill="#da291c"/><circle cx="12" cy="10" r="3.6" fill="#ffe900"/><circle cx="12" cy="10" r="1.7" fill="#da291c"/>'),
    es: svg("Spain", '<rect width="30" height="5" fill="#aa151b"/><rect y="5" width="30" height="10" fill="#f1bf00"/><rect y="15" width="30" height="5" fill="#aa151b"/><circle cx="8" cy="10" r="2.2" fill="#aa151b"/>'),
    it: svg("Italy", '<rect width="10" height="20" fill="#009246"/><rect x="10" width="10" height="20" fill="#fff"/><rect x="20" width="10" height="20" fill="#ce2b37"/>'),
    su: svg("Soviet Union", '<rect width="30" height="20" fill="#cc0000"/><polygon fill="#ffd700" points="' + starPoints(8.5, 6.5, 4) + '"/><path d="M12 15c4.5 2 9-1 10.5-6" fill="none" stroke="#ffd700" stroke-width="1.7" stroke-linecap="round"/><path d="M13 15.5l6.5-7.5" stroke="#ffd700" stroke-width="2" stroke-linecap="round"/>'),
    pl: svg("Poland", '<rect width="30" height="10" fill="#fff"/><rect y="10" width="30" height="10" fill="#dc143c"/>'),
    dd: svg("East Germany", '<rect width="30" height="6.67" fill="#000"/><rect y="6.67" width="30" height="6.67" fill="#dd0000"/><rect y="13.33" width="30" height="6.67" fill="#ffce00"/><circle cx="15" cy="10" r="3.4" fill="#ffce00" stroke="#000" stroke-width=".8"/><circle cx="15" cy="10" r="1.4" fill="#dd0000"/>'),
    cs: svg("Czechoslovakia", '<rect width="30" height="10" fill="#fff"/><rect y="10" width="30" height="10" fill="#d7141a"/><polygon points="0,0 12,10 0,20" fill="#11457e"/>'),
    hu: svg("Hungary", '<rect width="30" height="6.67" fill="#ce2939"/><rect y="6.67" width="30" height="6.67" fill="#fff"/><rect y="13.33" width="30" height="6.67" fill="#477050"/>'),
    ro: svg("Romania", '<rect width="10" height="20" fill="#002b7f"/><rect x="10" width="10" height="20" fill="#fcd116"/><rect x="20" width="10" height="20" fill="#ce1126"/>'),
    bg: svg("Bulgaria", '<rect width="30" height="6.67" fill="#fff"/><rect y="6.67" width="30" height="6.67" fill="#00966e"/><rect y="13.33" width="30" height="6.67" fill="#d62612"/>'),
  };

  var POOL_ICON_SVG = {
    we: svg("West Europe", '<rect width="30" height="20" fill="#003399"/>' +
      (function () {
        var out = "";
        for (var i = 0; i < 12; i++) {
          var ang = -Math.PI / 2 + i * Math.PI / 6;
          out += '<circle cx="' + (15 + Math.cos(ang) * 5.6).toFixed(2) + '" cy="' + (10 + Math.sin(ang) * 5.6).toFixed(2) + '" r=".95" fill="#ffcc00"/>';
        }
        return out;
      })()),
    sw: svg("The Second World", '<rect width="30" height="20" fill="#b3131b"/><polygon fill="#ffd700" points="' + starPoints(15, 10, 5.5) + '"/><circle cx="15" cy="10" r="2.4" fill="#b3131b"/>')
  };

  function flag(country) { return FLAG_SVG[country] || "🏳️"; }
  function packIcon(packId) {
    if (POOL_ICON_SVG[packId]) return POOL_ICON_SVG[packId];
    var p = PACKS[packId];
    return p && p.countries && p.countries.length ? flag(p.countries[0]) : "🏳️";
  }
  function countryName(code) { return COUNTRY_NAMES[code] || code; }

  // ---------- packs ----------
  function isClassicPack(id) { return CLASSIC_PACKS.indexOf(id) >= 0; }
  function isRegionPack(id) { return REGION_PACKS.indexOf(id) >= 0; }
  function packName(id) { return PACKS[id] ? PACKS[id].name : id; }
  function packOfCountry(code) {
    for (var i = 0; i < PACK_DEFS.length; i++) if (PACK_DEFS[i].countries.indexOf(code) >= 0) return PACK_DEFS[i].id;
    return null;
  }
  function parsePacksParam(value) {
    var out = [];
    String(value || "").split(",").forEach(function (x) {
      x = x.trim().toLowerCase();
      if (isRegionPack(x) && out.indexOf(x) < 0) out.push(x);
    });
    // canonical pool order
    return REGION_PACKS.filter(function (p) { return out.indexOf(p) >= 0; });
  }
  // All region locations for the enabled pools, in a stable canonical order.
  function locationsForPacks(packs) {
    var out = [];
    REGION_PACKS.forEach(function (p) {
      if ((packs || []).indexOf(p) >= 0) out = out.concat(LOCATIONS_BY_PACK[p] || []);
    });
    return out;
  }
  // Explicit country list shown in the lobby for each region pool.
  function packCountriesText(packId) {
    var p = PACKS[packId];
    if (!p) return "";
    return p.countries.map(function (c) { return c === "su" ? "USSR" : countryName(c); }).join(", ");
  }

  // ---------- server carrier mapping ----------
  // The room server only knows the 3 classic packs, 13 locations each (13 / 26 / 39).
  // Region pools are sized to match those counts exactly so a region round is a
  // one-to-one index mapping between the server's drawn classic location and the
  // custom location shown to players. The server therefore decides the draw, the
  // spy guess correctness, the reveal outcome and all scores natively; the client
  // only relabels the location/roles. A legacy client's ordinary classic guess also
  // maps to the equivalent custom location, so verdicts never diverge.
  var CLASSIC_LOCATIONS_PER_PACK = 13;
  var PROTOCOL_VERSION = 2;

  function canonicalRegion(packs) {
    return REGION_PACKS.filter(function (p) { return (packs || []).indexOf(p) >= 0; });
  }
  function samePacks(a, b) {
    var ca = CLASSIC_PACKS.filter(function (p) { return (a || []).indexOf(p) >= 0; });
    var cb = CLASSIC_PACKS.filter(function (p) { return (b || []).indexOf(p) >= 0; });
    return ca.length === cb.length && ca.every(function (p, i) { return p === cb[i]; });
  }
  function sameRegionPacks(a, b) {
    var ca = canonicalRegion(a), cb = canonicalRegion(b);
    return ca.length === cb.length && ca.every(function (p, i) { return p === cb[i]; });
  }
  function carrierPacksFor(regionPacks) {
    var r = canonicalRegion(regionPacks);
    if (!r.length) return [];
    if (r.length === 2) return CLASSIC_PACKS.slice(); // 39 classic locations
    if (r[0] === "we") return ["vn", "us"];           // 26 classic locations = West Europe
    return ["jp"];                                    // 13 classic locations = The Second World
  }
  // Validate the server's active location list against the carrier packs for the
  // selected region pools. Region mapping is only allowed when the list is complete
  // and unambiguous: exact carrier pack set, exact count (13 per carrier pack),
  // opaque unique IDs, and 13 locations per pack.
  // Returns the locations sorted by stable server id so index mapping never depends
  // on the order of any RPC array.
  function validateCarrier(rawPacks, rawLocations, regionPacks) {
    var r = canonicalRegion(regionPacks);
    if (!r.length) return { ok: false, error: "No region pools selected" };
    var carrier = carrierPacksFor(r);
    if (!samePacks(rawPacks, carrier)) return { ok: false, error: "Server packs do not match the pool carrier" };
    var expected = carrier.length * CLASSIC_LOCATIONS_PER_PACK;
    if (expected !== locationsForPacks(r).length) return { ok: false, error: "Carrier size mismatch" };
    if (!Array.isArray(rawLocations) || rawLocations.length !== expected) return { ok: false, error: "Server location count mismatch" };
    var seen = {};
    var counts = {};
    for (var i = 0; i < rawLocations.length; i++) {
      var l = rawLocations[i];
      if (!l || typeof l !== "object") return { ok: false, error: "Invalid server location entry" };
      if (typeof l.id !== "string" || !l.id) return { ok: false, error: "Missing server location id" };
      if (seen[l.id]) return { ok: false, error: "Duplicate server location id: " + l.id };
      seen[l.id] = true;
      if (typeof l.country !== "string" || carrier.indexOf(l.country) < 0) return { ok: false, error: "Location " + l.id + " is not in a carrier pack" };
      counts[l.country] = (counts[l.country] || 0) + 1;
    }
    for (var c = 0; c < carrier.length; c++) {
      if (counts[carrier[c]] !== CLASSIC_LOCATIONS_PER_PACK) return { ok: false, error: "Expected " + CLASSIC_LOCATIONS_PER_PACK + " locations for carrier pack " + carrier[c] };
    }
    var sorted = rawLocations.map(function (x) {
      return { id: x.id, name: x.name, emoji: x.emoji, country: x.country };
    }).sort(function (a, b) { return a.id < b.id ? -1 : a.id > b.id ? 1 : 0; });
    return { ok: true, error: "", locations: sorted };
  }
  // Canonical (sorted-by-id) server list, or null when the carrier cannot be trusted.
  function canonicalServerLocations(rawPacks, rawLocations, regionPacks) {
    var v = validateCarrier(rawPacks, rawLocations, regionPacks);
    return v.ok ? v.locations : null;
  }
  // Index helpers. `serverLocations` MUST be the canonical sorted list returned by
  // validateCarrier/canonicalServerLocations so both directions share one ordering.
  function customIndexForServer(serverLocations, serverLocationId) {
    if (!serverLocationId) return -1;
    var list = serverLocations || [];
    for (var i = 0; i < list.length; i++) if (list[i].id === serverLocationId) return i;
    return -1;
  }
  function serverIdForCustomIndex(serverLocations, customIndex) {
    var list = serverLocations || [];
    if (customIndex < 0 || customIndex >= list.length) return null;
    return list[customIndex].id;
  }

  // Region safety-abort retry policy (pure): exponential backoff capped at 10 s.
  var ABORT_RETRY_BASE_MS = 1500;
  var ABORT_RETRY_MAX_MS = 10000;
  function abortBackoffMs(failures) {
    failures = Number(failures) || 0;
    if (failures <= 0) return 0;
    return Math.min(ABORT_RETRY_BASE_MS * Math.pow(2, failures - 1), ABORT_RETRY_MAX_MS);
  }

  // ---------- deterministic roles ----------
  function hash32(str) {
    var h = 2166136261 >>> 0;
    for (var i = 0; i < str.length; i++) {
      h ^= str.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    h ^= h >>> 16; h = Math.imul(h, 2246822507);
    h ^= h >>> 13; h = Math.imul(h, 3266489909);
    h ^= h >>> 16;
    return h >>> 0;
  }
  function roleSeed(code, roundNo, serverLocationId) {
    return [code || "", roundNo == null ? "" : roundNo, "loc", serverLocationId || ""].join("|");
  }
  function roleForRound(seed, country, playerId) {
    var roles = ROLES[country] || ["Local"];
    var idx = hash32(seed + "|role|" + (playerId || "")) % roles.length;
    return roles[idx];
  }

  // ---------- lobby confirmation gate (pure) ----------
  // Region rounds may only start when the leader is ready and every other current
  // participant has acknowledged the exact current selection recently enough.
  function checkConfirmations(players, acks, opts) {
    opts = opts || {};
    var now = opts.now == null ? Date.now() : opts.now;
    var ttl = opts.ttlMs == null ? 10000 : opts.ttlMs;
    var leaderId = opts.leaderId || "";
    var list = players || [];
    var out = { ok: true, confirmed: [], waiting: [] };
    if (!list.length) { out.ok = false; return out; }
    list.forEach(function (p) {
      var isLeader = p.id === leaderId;
      var ackAt = acks ? acks[p.id] : null;
      var confirmed = isLeader ? !!opts.leaderReady : (typeof ackAt === "number" && ackAt <= now && now - ackAt <= ttl);
      if (confirmed) out.confirmed.push(p.id);
      else { out.ok = false; out.waiting.push({ id: p.id, name: p.name || "?", isLeader: isLeader }); }
    });
    if (!list.some(function (p) { return p.id === leaderId; })) out.ok = false;
    return out;
  }
  // Validate a participant's acknowledgement against the leader's current announcement.
  function isAckFor(ack, expected) {
    if (!ack || !expected) return false;
    if (!ack.playerId || ack.playerId === expected.leaderId) return false;
    if (ack.leaderId !== expected.leaderId) return false;
    if (Number(ack.rev) !== Number(expected.rev)) return false;
    if (Number(ack.protocol) !== Number(expected.protocol)) return false;
    if (!Array.isArray(ack.packs) || ack.packs.some(function (x) { return !isRegionPack(x); })) return false;
    return sameRegionPacks(ack.packs, expected.packs);
  }
  // Validate a leader's pool announcement.
  function isPoolStateFor(msg, leaderId) {
    if (!msg || !leaderId) return false;
    if (msg.leaderId !== leaderId) return false;
    if (Number(msg.protocol) !== PROTOCOL_VERSION) return false;
    if (typeof msg.rev !== "number" || !isFinite(msg.rev) || msg.rev <= 0) return false;
    if (!Array.isArray(msg.packs) || msg.packs.some(function (x) { return !isRegionPack(x); })) return false;
    return true;
  }

  return {
    CLASSIC_PACKS: CLASSIC_PACKS.slice(),
    REGION_PACKS: REGION_PACKS.slice(),
    PACKS: PACKS,
    PACK_DEFS: PACK_DEFS,
    COUNTRY_NAMES: COUNTRY_NAMES,
    ROLE_SETS: ROLES,
    LOCATIONS_BY_PACK: LOCATIONS_BY_PACK,
    CLASSIC_LOCATIONS_PER_PACK: CLASSIC_LOCATIONS_PER_PACK,
    PROTOCOL_VERSION: PROTOCOL_VERSION,
    isClassicPack: isClassicPack,
    isRegionPack: isRegionPack,
    packName: packName,
    packOfCountry: packOfCountry,
    packCountriesText: packCountriesText,
    parsePacksParam: parsePacksParam,
    canonicalRegion: canonicalRegion,
    locationsForPacks: locationsForPacks,
    samePacks: samePacks,
    sameRegionPacks: sameRegionPacks,
    carrierPacksFor: carrierPacksFor,
    validateCarrier: validateCarrier,
    canonicalServerLocations: canonicalServerLocations,
    customIndexForServer: customIndexForServer,
    serverIdForCustomIndex: serverIdForCustomIndex,
    ABORT_RETRY_BASE_MS: ABORT_RETRY_BASE_MS,
    ABORT_RETRY_MAX_MS: ABORT_RETRY_MAX_MS,
    abortBackoffMs: abortBackoffMs,
    countryName: countryName,
    flag: flag,
    packIcon: packIcon,
    hash32: hash32,
    roleSeed: roleSeed,
    roleForRound: roleForRound,
    checkConfirmations: checkConfirmations,
    isAckFor: isAckFor,
    isPoolStateFor: isPoolStateFor,
    FLAG_SVG: FLAG_SVG,
    POOL_ICON_SVG: POOL_ICON_SVG
  };
});
