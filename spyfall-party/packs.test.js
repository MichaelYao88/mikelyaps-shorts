/* Run with: node --test spyfall-party/packs.test.js */
"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const SP = require("./packs.js");

test("region pool definitions and country membership are explicit", () => {
  assert.equal(SP.packName("we"), "West Europe");
  assert.equal(SP.packName("sw"), "The Second World");
  assert.deepEqual(SP.PACKS.we.countries, ["uk", "ie", "fr", "de", "nl", "be", "ch", "pt", "es", "it"]);
  assert.deepEqual(SP.PACKS.sw.countries, ["su", "pl", "dd", "cs", "hu", "ro", "bg"]);
  assert.equal(SP.locationsForPacks(["we"]).length, 26);
  assert.equal(SP.locationsForPacks(["sw"]).length, 13);
  assert.equal(SP.locationsForPacks(["we", "sw"]).length, 39);
});

test("every region location belongs to a declared country of its pool and has a unique id", () => {
  const ids = new Set();
  for (const pack of SP.REGION_PACKS) {
    const def = SP.PACKS[pack];
    for (const loc of SP.LOCATIONS_BY_PACK[pack]) {
      assert.ok(def.countries.includes(loc.country), loc.id + " country " + loc.country + " not in " + pack);
      assert.ok(SP.ROLE_SETS[loc.country] && SP.ROLE_SETS[loc.country].length > 0, "roles for " + loc.country);
      assert.ok(!ids.has(loc.id), "duplicate id " + loc.id);
      ids.add(loc.id);
    }
    for (const country of def.countries) {
      assert.ok(SP.LOCATIONS_BY_PACK[pack].some((l) => l.country === country), "no location for " + country);
    }
  }
});

test("carrier packs have exactly the same number of locations as the matching region selection", () => {
  assert.deepEqual(SP.carrierPacksFor([]), []);
  assert.deepEqual(SP.carrierPacksFor(["we"]), ["vn", "us"]);
  assert.deepEqual(SP.carrierPacksFor(["sw"]), ["jp"]);
  assert.deepEqual(SP.carrierPacksFor(["sw", "we"]), ["vn", "us", "jp"]);
  for (const sel of [["we"], ["sw"], ["we", "sw"]]) {
    const carrier = SP.carrierPacksFor(sel);
    assert.equal(carrier.length * SP.CLASSIC_LOCATIONS_PER_PACK, SP.locationsForPacks(sel).length);
  }
});

// Build a valid server carrier list with opaque IDs: the RPC contract does not promise an ID format.
function makeServerLocs(carrierPacks) {
  const out = [];
  for (const p of carrierPacks) {
    for (let i = 0; i < 13; i++) {
      out.push({ id: "opaque-location-" + String(out.length).padStart(3, "0"), name: p.toUpperCase() + " Place " + i, emoji: "x", country: p });
    }
  }
  return out;
}
function rotated(arr, n) { return arr.slice(n).concat(arr.slice(0, n)); }
function permuted(arr) {
  // deterministic, non-trivial permutation (reverse + rotate)
  return rotated(arr.slice().reverse(), 7);
}

test("validateCarrier accepts only the exact carrier packs and a complete, valid location set", () => {
  const weCarrier = SP.carrierPacksFor(["we"]);
  const swCarrier = SP.carrierPacksFor(["sw"]);
  const bothCarrier = SP.carrierPacksFor(["we", "sw"]);

  assert.equal(SP.validateCarrier(weCarrier, makeServerLocs(weCarrier), ["we"]).ok, true);
  assert.equal(SP.validateCarrier(weCarrier.slice().reverse(), makeServerLocs(weCarrier), ["we"]).ok, true); // pack order irrelevant
  assert.equal(SP.validateCarrier(swCarrier, makeServerLocs(swCarrier), ["sw"]).ok, true);
  assert.equal(SP.validateCarrier(bothCarrier, makeServerLocs(bothCarrier), ["we", "sw"]).ok, true);

  // wrong carrier pack set / size
  assert.equal(SP.validateCarrier(bothCarrier, makeServerLocs(bothCarrier), ["we"]).ok, false);
  assert.equal(SP.validateCarrier(["vn"], makeServerLocs(["vn"]), ["we"]).ok, false);
  assert.equal(SP.validateCarrier(weCarrier, makeServerLocs(weCarrier), []).ok, false);
  assert.equal(SP.validateCarrier(swCarrier, makeServerLocs(swCarrier), ["we"]).ok, false);

  const validWe = makeServerLocs(weCarrier);
  // missing / extra entries
  assert.equal(SP.validateCarrier(weCarrier, validWe.slice(0, 25), ["we"]).ok, false, "missing entry");
  assert.equal(SP.validateCarrier(weCarrier, validWe.concat([{ id: "vn-place-99", name: "X", emoji: "x", country: "vn" }]), ["we"]).ok, false, "extra entry");
  assert.equal(SP.validateCarrier(weCarrier, null, ["we"]).ok, false);
  assert.equal(SP.validateCarrier(weCarrier, validWe.map((l, i) => (i === 3 ? null : l)), ["we"]).ok, false, "null entry");

  // duplicate server id
  const dup = validWe.map((l) => ({ ...l }));
  dup[4] = { ...dup[4], id: dup[0].id };
  assert.equal(SP.validateCarrier(weCarrier, dup, ["we"]).ok, false, "duplicate id");

  // missing / invalid id
  assert.equal(SP.validateCarrier(weCarrier, validWe.map((l, i) => (i === 2 ? { ...l, id: "" } : l)), ["we"]).ok, false, "empty id");
  assert.equal(SP.validateCarrier(weCarrier, validWe.map((l, i) => (i === 2 ? { ...l, id: null } : l)), ["we"]).ok, false, "null id");

  // country outside carrier / wrong per-pack count
  assert.equal(SP.validateCarrier(weCarrier, validWe.map((l, i) => (i === 0 ? { ...l, country: "jp", id: "jp-x" } : l)), ["we"]).ok, false, "country outside carrier");
  assert.equal(SP.validateCarrier(weCarrier, validWe, ["we"]).ok, true, "opaque IDs are valid");
  const uneven = makeServerLocs(["vn"]).concat(makeServerLocs(["us"]).slice(0, 12));
  uneven.push({ id: "vn-place-99", name: "Extra", emoji: "x", country: "vn" });
  assert.equal(SP.validateCarrier(weCarrier, uneven, ["we"]).ok, false, "13 per carrier pack");
});

test("canonical mapping is identical for every permutation of the server response arrays", () => {
  for (const sel of [["we"], ["sw"], ["we", "sw"]]) {
    const carrier = SP.carrierPacksFor(sel);
    const raw = makeServerLocs(carrier);
    const custom = SP.locationsForPacks(sel);
    const mapFor = (perms) => {
      const canonical = SP.canonicalServerLocations(carrier, perms, sel);
      assert.ok(canonical, "valid permutation must be accepted");
      assert.equal(canonical.length, custom.length);
      const out = {};
      for (let i = 0; i < custom.length; i++) {
        const sid = SP.serverIdForCustomIndex(canonical, i);
        assert.equal(SP.customIndexForServer(canonical, sid), i);
        out[sid] = custom[i].id;
      }
      return { ids: canonical.map((l) => l.id), map: out };
    };
    const base = mapFor(raw);
    assert.deepEqual(base.ids, raw.map((l) => l.id).slice().sort());
    for (const perm of [raw.slice().reverse(), rotated(raw, 1), rotated(raw, 11), permuted(raw)]) {
      const got = mapFor(perm);
      assert.deepEqual(got.ids, base.ids, "canonical id order must not depend on RPC order");
      assert.deepEqual(got.map, base.map, "server-id <-> custom-location map must be order-independent");
    }
  }
});

test("spy guess correctness is permutation-independent: submitted guess id equals secret id iff guessed custom location is drawn", () => {
  for (const sel of [["we"], ["sw"], ["we", "sw"]]) {
    const carrier = SP.carrierPacksFor(sel);
    const raw = makeServerLocs(carrier);
    const custom = SP.locationsForPacks(sel);
    const responseA = SP.canonicalServerLocations(carrier, raw, sel);
    const responseB = SP.canonicalServerLocations(carrier, permuted(raw), sel);
    for (let secretIdx = 0; secretIdx < custom.length; secretIdx += 5) {
      const secretServerId = raw[secretIdx].id;
      // Displayed answer in response ordering A:
      const drawnCustom = custom[SP.customIndexForServer(responseA, secretServerId)];
      // Spy guesses every custom location; each guess is submitted using response ordering B:
      for (let k = 0; k < custom.length; k++) {
        const submitted = SP.serverIdForCustomIndex(responseB, k);
        const serverSaysCorrect = submitted === secretServerId;
        const customSaysCorrect = custom[k] === drawnCustom;
        assert.equal(serverSaysCorrect, customSaysCorrect, "verdict mismatch for " + sel.join("+") + " secret=" + secretIdx + " guess=" + k);
      }
    }
  }
});

test("abortBackoffMs grows exponentially and caps at 10 seconds", () => {
  assert.equal(SP.abortBackoffMs(0), 0);
  assert.equal(SP.abortBackoffMs(1), SP.ABORT_RETRY_BASE_MS);
  assert.equal(SP.abortBackoffMs(2), 3000);
  assert.equal(SP.abortBackoffMs(3), 6000);
  assert.equal(SP.abortBackoffMs(4), SP.ABORT_RETRY_MAX_MS);
  assert.equal(SP.abortBackoffMs(9), SP.ABORT_RETRY_MAX_MS);
});

test("parsePacksParam keeps only known region pools in canonical order", () => {
  assert.deepEqual(SP.parsePacksParam("sw,we,bogus,vn"), ["we", "sw"]);
  assert.deepEqual(SP.parsePacksParam("sw,sw"), ["sw"]);
  assert.deepEqual(SP.parsePacksParam(""), []);
  assert.deepEqual(SP.parsePacksParam("vn,us,jp"), []);
  assert.deepEqual(SP.canonicalRegion(["sw", "we", "sw"]), ["we", "sw"]);
});

test("locationsForPacks uses only the enabled pools and is order-stable", () => {
  const we = SP.locationsForPacks(["we"]);
  const sw = SP.locationsForPacks(["sw"]);
  const both = SP.locationsForPacks(["we", "sw"]);
  assert.ok(we.every((l) => SP.PACKS.we.countries.includes(l.country)));
  assert.ok(sw.every((l) => SP.PACKS.sw.countries.includes(l.country)));
  assert.deepEqual(SP.locationsForPacks(["sw", "we"]), both);
  assert.deepEqual(both.map((l) => l.id), we.concat(sw).map((l) => l.id));
  const allIds = both.map((l) => l.id);
  assert.equal(new Set(allIds).size, allIds.length);
});

test("server <-> custom index mapping is a strict bijection of equal-length lists", () => {
  for (const sel of [["we"], ["sw"], ["we", "sw"]]) {
    const custom = SP.locationsForPacks(sel);
    const server = Array.from({ length: custom.length }, (_, i) => ({ id: "srv-" + sel.join("-") + "-" + i }));
    for (let i = 0; i < custom.length; i++) {
      const sid = SP.serverIdForCustomIndex(server, i);
      assert.equal(sid, server[i].id);
      assert.equal(SP.customIndexForServer(server, sid), i);
      // A spy guess of custom[i] is sent as server[i]; the server marks it correct
      // iff it drew server[i], which is also the only case custom[i] is the secret.
      assert.equal(SP.customIndexForServer(server, sid) === i, true);
    }
    assert.equal(SP.customIndexForServer(server, "unknown"), -1);
    assert.equal(SP.customIndexForServer(server, null), -1);
    assert.equal(SP.serverIdForCustomIndex(server, -1), null);
    assert.equal(SP.serverIdForCustomIndex(server, custom.length), null);
  }
});

test("roleSeed / roleForRound are deterministic and come from the drawn country", () => {
  const seed = SP.roleSeed("ABCD", 3, "vn-ben-thanh");
  assert.equal(seed, SP.roleSeed("ABCD", 3, "vn-ben-thanh"));
  assert.notEqual(seed, SP.roleSeed("ABCD", 4, "vn-ben-thanh"));
  const r1 = SP.roleForRound(seed, "pl", "player-1");
  const r2 = SP.roleForRound(seed, "pl", "player-1");
  assert.equal(r1, r2);
  assert.ok(SP.ROLE_SETS.pl.includes(r1));
});

test("checkConfirmations requires the leader ready and fresh acks from every other player", () => {
  const players = [{ id: "L", name: "Leader" }, { id: "A", name: "Ana" }, { id: "B", name: "Bo" }];
  const now = 100000;
  const base = { leaderId: "L", now, ttlMs: 15000, leaderReady: true };

  let g = SP.checkConfirmations(players, { A: now - 1000, B: now - 5000 }, base);
  assert.equal(g.ok, true);
  assert.deepEqual(g.confirmed, ["L", "A", "B"]);

  g = SP.checkConfirmations(players, { A: now - 1000 }, base);
  assert.equal(g.ok, false);
  assert.deepEqual(g.waiting.map((p) => p.id), ["B"]);

  // stale ack (missed heartbeats / disconnected client) fails the gate
  g = SP.checkConfirmations(players, { A: now - 1000, B: now - 16000 }, base);
  assert.equal(g.ok, false);
  assert.deepEqual(g.waiting.map((p) => p.id), ["B"]);

  // leader not ready (live channel unavailable / carrier not synced) fails the gate
  g = SP.checkConfirmations(players, { A: now, B: now }, { ...base, leaderReady: false });
  assert.equal(g.ok, false);
  assert.deepEqual(g.waiting.map((p) => p.id), ["L"]);

  // future timestamps are rejected
  g = SP.checkConfirmations(players, { A: now + 5000, B: now }, base);
  assert.equal(g.ok, false);
  assert.deepEqual(g.waiting.map((p) => p.id), ["A"]);

  // legacy client (no ack) blocks the room
  g = SP.checkConfirmations([...players, { id: "OLD", name: "OldPhone" }], { A: now, B: now }, base);
  assert.equal(g.ok, false);
  assert.deepEqual(g.waiting.map((p) => p.id), ["OLD"]);

  // empty room can never pass
  assert.equal(SP.checkConfirmations([], {}, base).ok, false);
});

test("isAckFor accepts only a matching ack from a current non-leader participant", () => {
  const expected = { leaderId: "L", rev: 123456, protocol: SP.PROTOCOL_VERSION, packs: ["we", "sw"] };
  const good = { leaderId: "L", playerId: "A", rev: 123456, protocol: SP.PROTOCOL_VERSION, packs: ["sw", "we"] };
  assert.equal(SP.isAckFor(good, expected), true);
  assert.equal(SP.isAckFor({ ...good, rev: 123455 }, expected), false, "old rev");
  assert.equal(SP.isAckFor({ ...good, protocol: 1 }, expected), false, "old protocol");
  assert.equal(SP.isAckFor({ ...good, packs: ["we"] }, expected), false, "wrong selection");
  assert.equal(SP.isAckFor({ ...good, packs: ["we", "bogus"] }, expected), false, "unknown pack");
  assert.equal(SP.isAckFor({ ...good, leaderId: "X" }, expected), false, "other room leader");
  assert.equal(SP.isAckFor({ ...good, playerId: "L" }, expected), false, "leader cannot ack itself");
  assert.equal(SP.isAckFor({ ...good, playerId: "" }, expected), false);
  assert.equal(SP.isAckFor(null, expected), false);
});

test("isPoolStateFor rejects malformed, foreign or legacy-protocol announcements", () => {
  const good = { leaderId: "L", rev: 42, protocol: SP.PROTOCOL_VERSION, packs: ["we"] };
  assert.equal(SP.isPoolStateFor(good, "L"), true);
  assert.equal(SP.isPoolStateFor({ ...good, packs: [] }, "L"), true);
  assert.equal(SP.isPoolStateFor({ ...good, leaderId: "X" }, "L"), false);
  assert.equal(SP.isPoolStateFor({ ...good, protocol: SP.PROTOCOL_VERSION - 1 }, "L"), false);
  assert.equal(SP.isPoolStateFor({ ...good, rev: 0 }, "L"), false);
  assert.equal(SP.isPoolStateFor({ ...good, packs: ["vn"] }, "L"), false);
  assert.equal(SP.isPoolStateFor({ ...good, packs: "we" }, "L"), false);
  assert.equal(SP.isPoolStateFor(null, "L"), false);
});
