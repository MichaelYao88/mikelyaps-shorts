# Spyfall party backend boundary & region-pool requirements

This repo is a static GitHub Pages client. Spyfall rooms are hosted by a Supabase
project (`fkxbqftqxvgqrtvkpglx`) that is **not part of this repository**; only its
public anon key and the RPC calls in `app.js` are visible to the client. This file
records the boundary as observed from the client and what the server must add for
first-class region pools.

## Observed server contract (via the anon key)

REST RPCs under `POST /rest/v1/rpc/<fn>` (`apikey` + `Authorization: Bearer <anon>`):

| RPC | Arguments | Observed behaviour |
| --- | --- | --- |
| `spyfall_create_room` | `p_name`, `p_token` | Creates room, returns state; creator is leader. |
| `spyfall_join_room` | `p_code`, `p_name`, `p_token` | Joins/returns state. |
| `spyfall_state` | `p_code`, `p_token` | Polled state snapshot. |
| `spyfall_settings` | `p_code`, `p_token`, `p_packs`, `p_spy_count`, `p_timer_minutes` | Leader only. `p_spy_count` ∈ {1,2}; `p_timer_minutes` ∈ {6,8,10}; `p_packs` is a non-empty subset of **`vn`, `us`, `jp` only**. Unknown codes are silently dropped; a list containing only unknown codes fails with "Pick at least one location pack". Returned packs are deduplicated and canonically ordered `vn, us, jp`. |
| `spyfall_start` | `p_code`, `p_token` | Leader only. Server draws uniformly from locations in the active packs, picks spy/spies, assigns country-specific roles, starts timer. |
| `spyfall_guess` | `p_code`, `p_token`, `p_location` | Spy only. `p_location` must be an id in the *current active server packs* (otherwise "Unknown location"). Wrong guess ends the round with `outcome: "locals"` (+1 to each non-spy); correct guess ends with `outcome: "spies"` (+2 to each spy). |
| `spyfall_vote`, `spyfall_pause`, `spyfall_reveal`, `spyfall_lobby` | `p_code`, `p_token`, ... | Round voting, pause, leader reveal (`outcome: "revealed"`, no score change), back to lobby. |

State fields relevant here:

- `settings: { packs, spyCount, timerMinutes }`
- `locations: [{ id, name, emoji, country }]` — only locations in the active packs.
- `round` while `playing`: non-spies receive `{ locationId, locationName, country, emoji, ... }`;
  the spy's payload has those fields **redacted** (server-side secret).
- `round` at `reveal`: includes `locationId/locationName/country/emoji`, `spies`,
  `outcome`, `reason`, and for guesses `guessLocationId` / `guessLocationName`.
- There are 13 locations for each classic pack (`vn`, `us`, `jp`) → 13, 26 or 39
  locations for 1, 2 or 3 classic packs.
- Tables `spyfall_locations`, `spyfall_rooms`, `spyfall_players` exist but the anon
  role has no `SELECT` on them; only the RPCs above are callable.

The server therefore **cannot store, draw from, or validate custom packs**
(`we`, `sw`) today, and there is no server-visible room field for them.

## How the client supports region pools without backend changes

Region pools are **client-assisted and gated**, not a server-native feature:

1. **Equal-size carrier mapping.** `West Europe` has 26 locations and `The Second
   World` has 13 (total 39), matching 2 / 1 / 3 classic packs (13 locations each).
   When region mode is enabled the leader's client sets the server packs to the
   same-size classic carrier (`["vn","us"]`, `["jp"]`, or all three). The room
   server still draws the location, picks spies, assigns roles, validates the spy's
   guess, decides the outcome and awards all scores. The client maps index-for-index
   between the server's drawn classic location and the custom location
   (`customIndexForServer` / `serverIdForCustomIndex` in `packs.js`) and relabels
   the location/roles for display. A legacy client's ordinary classic guess maps to
   the equivalent custom index, so **outcomes and scores never diverge** even if an
   unconfirmed client is present; only its location label differs.
2. **Live pool selection + confirmation gate.** The leader announces the selection
   on a public Supabase Realtime broadcast channel (`realtime:spyfall-packs-<CODE>`,
   `pool-state` messages with `leaderId`, `protocol`, `packs`, `rev`). Each other
   participant acknowledges the exact announcement (`pool-ack`) only after its own
   state shows the matching carrier (`regionReady`). The leader may start a region
   round only when the live channel is joined, the carrier matches, and every
   current participant has a fresh ack for the current `rev` (15 s TTL, leader
   re-announces every ~2 s). If the channel is unavailable, or any participant is
   an old/cached client that never acks, **region start is blocked** with an
   explicit checklist; classic packs remain fully playable.
3. **Mid-round safety.** The server rejects joins during a running round
   (`spyfall_join_room` → "That game already started…"), so the confirmed roster
   cannot gain an unconfirmed participant mid-round. As a safety net, if the
   leader's live channel drops, the carrier stops matching, or the roster/settings
   change unexpectedly during a region round, the leader ends the round via
   `spyfall_reveal` instead of letting anyone see a classic secret. A region room with guests cannot
   be switched back to classic in place (a classic `jp` / `vn+us` / all-three
   carrier set is indistinguishable from a region carrier if a guest misses the
   broadcast); switching back to classic uses a fresh room. A lone host in a fresh
   lobby may still revert.
4. **No local score ledger.** Scores and outcomes are the server's own; nothing is
   kept in `localStorage`, so reloads and missed reveals cannot desynchronise scores.
   The spy-facing state never contains the drawn location or any derived secret
   (`buildView` skips the mapping entirely for the spy while playing).

## Guarantees and remaining limitations

Guaranteed by the client + observed server behaviour:

- Classic mode (`vn`/`us`/`jp`) is unchanged and never needs Realtime; a fresh
  classic room is the fallback whenever region gating cannot pass.
- Region rounds cannot start unless live sync is up and every current participant
  has acknowledged the exact pool selection; old/cached clients block the start.
  The gate is re-armed whenever the selection or the player list changes.
- Region draws, spy guess correctness, reveal outcome and scores are all computed
  by the server and are consistent across reloads/missed reveals.
- The spy's in-round state contains no location fields and no client-derived secret.
- Guess submission cannot be misread across old/new clients (no ID overload: the
  guess is the index-aligned carrier location id).

Still a limitation of the unchanged backend (reported as a blocker):

- **No server-side region packs.** Region pools are a gated client mapping over a
  classic carrier. They require every player to run the updated page; an old or
  cached client that joins the lobby simply never confirms, so the region start
  stays blocked until it reloads or the room is recreated.
- Region mode depends on Supabase Realtime broadcast availability for the
  confirmation gate. Without it, only classic packs can be played.
- The server has no leave/kick RPC (the client "Leave room" only clears the local
  session), so a participant whose tab is gone keeps their seat in `players` and
  their ack goes stale after 15 s, keeping region start blocked. Reconnecting or
  reloading that device clears it; otherwise a fresh room is the escape hatch.
- The live channel is public and unauthenticated beyond the anon key; the gate
  protects against stale/legacy clients and accidental divergence, not against a
  deliberately modified client.

## Backend changes required for first-class region pools

1. Add region pack rows (e.g. `we`, `sw`) to `spyfall_locations` (or a packs table)
   with their country lists and location metadata; accept them in
   `spyfall_settings.p_packs`.
2. Have `spyfall_start` draw from the union of enabled region/classic packs and
   assign roles from the drawn location's country.
3. Have `spyfall_state` expose the real pack list and drawn region location /
   roles in the same shape as classic rounds (still redacted for spies until reveal).
4. Have `spyfall_guess` validate against the union of enabled packs so no carrier
   mapping is needed.
5. Expose a room protocol/version or pack-selection acknowledgement (or server-side
   room lock) so legacy clients can be rejected server-side instead of via the
   client gate. Optionally drop the Realtime dependency once the server owns the
   selection.
