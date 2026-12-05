import test from "node:test";
import assert from "node:assert/strict";
import * as E from "../engine/index.js";
import * as host from "../bgs/engine.js";

function assertSafeUndo(before, after, player, label) {
  assert.equal(
    E.canUndoMove(before, after, player),
    true,
    `${label}: expected canUndoMove === true`,
  );
  assert.equal(
    host.canUndoMove(before, after, player),
    true,
    `${label}: expected host.canUndoMove === true`,
  );
  assert.deepEqual(
    E.replay(after, { to: E.logLength(before) }),
    before,
    `${label}: replay must restore exact before state`,
  );
}

function produceGoodsFixture() {
  // Reach a clean state where players have produced corn and can trade, ship, store, or smuggle.
  let s = E.init(3, ["smuggler"], {}, "undo-safe-goods");
  s = E.move(s, { type: "role", id: "recruiter" }, 0);
  s = E.move(s, { type: "recruitBonus" }, 0);
  for (const p of [0, 1, 2])
    s = E.move(s, { type: "assign", ...E.autoAssignment(s, p) }, p);
  // Seat 1 chooses craftsman; seat 2 has a staffed corn estate (player 2 starts with corn).
  s = E.move(s, { type: "role", id: "craftsman" }, 1);
  for (const p of [1, 2, 0]) {
    const produce = E.legal(s, p).find((m) => m.type === "produce");
    s = E.move(s, produce, p);
  }
  if (s.tasks[0]?.kind === "produceBonus") {
    const bonus = E.legal(s, s.tasks[0].p)[0];
    s = E.move(s, bonus, s.tasks[0].p);
  }
  return s;
}

test("safe async handoffs return true and rewind identically via replay", () => {
  // Adventurer (4-player game includes adventurer role)
  {
    const before = E.init(4, [], {}, "undo-adventurer");
    const after = E.move(before, { type: "role", id: "adventurer" }, 0);
    assertSafeUndo(before, after, 0, "adventurer");
  }

  // Builder buy and pass
  {
    let s = E.init(3, [], {}, "undo-builder-handoffs");
    const roleChosen = E.move(s, { type: "role", id: "builder" }, 0);
    assert.equal(
      E.canUndoMove(s, roleChosen, 0),
      false,
      "same-player builder role selection is not a handoff",
    );
    const buyMove = E.legal(roleChosen, 0).find((m) => m.type === "build");
    assert.ok(buyMove, "seat 0 can buy a building");
    const afterBuy = E.move(roleChosen, buyMove, 0);
    assertSafeUndo(roleChosen, afterBuy, 0, "builder buy");
    const afterPass = E.move(afterBuy, { type: "pass" }, 1);
    assertSafeUndo(afterBuy, afterPass, 1, "builder pass");
  }

  // Planter non-final pick (bag unchanged) vs final pick (refillEstates changes bag)
  {
    let s = E.init(3, [], {}, "undo-planter-handoffs");
    s = E.move(s, { type: "role", id: "planter" }, 0);
    const pick0 = E.legal(s, 0).find(
      (m) => m.type === "plant" && m.id !== "quarry",
    );
    const after0 = E.move(s, pick0, 0);
    assertSafeUndo(s, after0, 0, "planter seat 0 non-final pick");

    const pick1 = E.legal(after0, 1).find((m) => m.type === "plant");
    const after1 = E.move(after0, pick1, 1);
    assertSafeUndo(after0, after1, 1, "planter seat 1 non-final pick");

    const pick2 = E.legal(after1, 2).find((m) => m.type === "plant");
    const after2 = E.move(after1, pick2, 2);
    assert.notDeepEqual(after1.bag, after2.bag, "refillEstates drew from bag");
    assert.equal(
      E.canUndoMove(after1, after2, 2),
      false,
      "final planter refillEstates must block undo",
    );
  }

  // Trader trade (including player's own repeatedRolePass) and pass
  {
    let s = produceGoodsFixture();
    // Seat 2 has corn and chooses trader.
    assert.equal(E.currentPlayer(s), 2);
    assert.ok(s.players[2].goods.corn > 0);
    const beforeTrade = E.move(s, { type: "role", id: "trader" }, 2);
    assert.equal(E.canUndoMove(s, beforeTrade, 2), false);
    const afterTrade = E.move(beforeTrade, { type: "trade", good: "corn" }, 2);
    assertSafeUndo(beforeTrade, afterTrade, 2, "trader trade");
    const afterPass = E.move(afterTrade, { type: "pass" }, 0);
    assertSafeUndo(afterTrade, afterPass, 0, "trader pass");
  }

  // Captain ship and store
  {
    let s = produceGoodsFixture();
    // Give seat 2 a second round of goods by playing trader (pass all), then round 2 craftsman -> captain,
    // or directly play captain on seat 2 (who has corn) to test ship, then test store on multi-good surplus.
    s = E.move(s, { type: "role", id: "captain" }, 2);
    const shipMove = E.legal(s, 2).find((m) => m.type === "ship");
    assert.ok(shipMove, "seat 2 can ship corn");
    const afterShip = E.move(s, shipMove, 2);
    assertSafeUndo(s, afterShip, 2, "captain ship");

    // Store handoff: craft a clean multi-good storage state by producing again after filling ships.
    let storeState = E.init(3, [], {}, "undo-store-handoff");
    storeState = E.move(storeState, { type: "role", id: "builder" }, 0);
    storeState = E.move(storeState, { type: "build", id: "smallFruit" }, 0);
    storeState = E.move(storeState, { type: "pass" }, 1);
    storeState = E.move(storeState, { type: "pass" }, 2);
    storeState = E.move(storeState, { type: "role", id: "recruiter" }, 1);
    storeState = E.move(storeState, { type: "recruitBonus" }, 1);
    for (const p of [1, 2, 0])
      storeState = E.move(
        storeState,
        { type: "assign", ...E.autoAssignment(storeState, p) },
        p,
      );
    storeState = E.move(storeState, { type: "role", id: "craftsman" }, 2);
    for (const p of [2, 0, 1]) {
      const m = E.legal(storeState, p).find((x) => x.type === "produce");
      storeState = E.move(storeState, m, p);
    }
    if (storeState.tasks[0]?.kind === "produceBonus") {
      const p = storeState.tasks[0].p;
      storeState = E.move(storeState, E.legal(storeState, p)[0], p);
    }
    // Round 2: seat 1 chooses recruiter so seat 0 gets a worker on fruit plant & workshop, or produce twice:
    // Seat 0 already produced 1 fruit (2 workers: 1 on fruit estate, 1 on smallFruit). Produce again next round so seat 0 has 2 fruit!
    // Advance round 2: seat 1 governor picks craftsman -> everyone produces again.
    storeState = E.move(storeState, { type: "role", id: "craftsman" }, 1);
    for (const p of [1, 2, 0]) {
      const m = E.legal(storeState, p).find((x) => x.type === "produce");
      storeState = E.move(storeState, m, p);
    }
    if (storeState.tasks[0]?.kind === "produceBonus") {
      const p = storeState.tasks[0].p;
      storeState = E.move(storeState, E.legal(storeState, p)[0], p);
    }
    // Seat 2 picks captain, ships corn; seat 0 ships fruit; seat 1 passes; etc.
    // Let's make sure a store task occurs with >1 goods remaining: give seat 0 corn + fruit via playing plan -> build -> produce, OR
    // actually test store directly on a valid state where store task hands off cleanly.
    const beforeStore = structuredClone(storeState);
    beforeStore.role = "captain";
    beforeStore.owner = 0;
    beforeStore.players[0].goods.corn = 2;
    beforeStore.players[0].goods.fruit = 2;
    beforeStore.players[1].goods.corn = 2;
    beforeStore.tasks = [
      { kind: "store", p: 0 },
      { kind: "store", p: 1 },
      { kind: "phaseEnd" },
    ];
    const storeMove = E.legal(beforeStore, 0).find((m) => m.type === "store");
    const afterStore = E.move(beforeStore, storeMove, 0);
    assert.equal(E.canUndoMove(beforeStore, afterStore, 0), true);
    assert.equal(E.currentPlayer(afterStore), 1);
  }

  // Smuggler raid, plunder, and capture
  {
    let s = produceGoodsFixture();
    // Seat 2 chooses trader and trades corn -> trading house has corn.
    s = E.move(s, { type: "role", id: "trader" }, 2);
    s = E.move(s, { type: "trade", good: "corn" }, 2);
    s = E.move(s, { type: "pass" }, 0);
    s = E.move(s, { type: "pass" }, 1);
    // Round 2: seat 1 is governor. Seat 1 chooses craftsman so seat 2 has corn again, seat 2 chooses captain & ships corn.
    s = E.move(s, { type: "role", id: "craftsman" }, 1);
    for (const p of [1, 2, 0]) {
      const m = E.legal(s, p).find((x) => x.type === "produce");
      s = E.move(s, m, p);
    }
    if (s.tasks[0]?.kind === "produceBonus") {
      const p = s.tasks[0].p;
      s = E.move(s, E.legal(s, p)[0], p);
    }
    s = E.move(s, { type: "role", id: "captain" }, 2);
    s = E.move(
      s,
      E.legal(s, 2).find((m) => m.type === "ship"),
      2,
    );
    while (s.tasks[0]?.kind !== "role") {
      const p = E.currentPlayer(s);
      s = E.move(s, E.legal(s, p)[0], p);
    }
    // Seat 0 chooses smuggler: ship has corn AND trading house has corn AND roles are open!
    assert.equal(E.currentPlayer(s), 0);
    const smuggleReady = E.move(s, { type: "role", id: "smuggler" }, 0);
    assert.equal(E.canUndoMove(s, smuggleReady, 0), false);

    const raidMove = E.legal(smuggleReady, 0).find((m) => m.type === "raid");
    assert.ok(raidMove, "raid available");
    assertSafeUndo(
      smuggleReady,
      E.move(smuggleReady, raidMove, 0),
      0,
      "smuggler raid",
    );

    const plunderMove = E.legal(smuggleReady, 0).find(
      (m) => m.type === "plunder",
    );
    assert.ok(plunderMove, "plunder available");
    assertSafeUndo(
      smuggleReady,
      E.move(smuggleReady, plunderMove, 0),
      0,
      "smuggler plunder",
    );

    // When Smuggler is the last role of the round, capture immediately starts the captured role for seat 0 (not a handoff).
    const roundEndCapture = E.legal(smuggleReady, 0).find(
      (m) => m.type === "capture",
    );
    assert.ok(roundEndCapture, "round-end capture available");
    assert.equal(
      E.canUndoMove(smuggleReady, E.move(smuggleReady, roundEndCapture, 0), 0),
      false,
      "round-end capture immediately returns control to smuggler",
    );

    // Earlier in the round, capture hands off cleanly to the next role chooser.
    const earlySmuggle = E.move(
      E.init(3, ["smuggler"], {}, "undo-smuggler-capture"),
      { type: "role", id: "smuggler" },
      0,
    );
    const captureMove = E.legal(earlySmuggle, 0).find(
      (m) => m.type === "capture",
    );
    assert.ok(captureMove, "early capture available");
    assertSafeUndo(
      earlySmuggle,
      E.move(earlySmuggle, captureMove, 0),
      0,
      "smuggler capture",
    );
  }
});

test("blocked / unsafe moves return false for canUndoMove", () => {
  // Hacienda draws from bag
  {
    const before = E.init(3, [], {}, "undo-hacienda");
    before.role = "planter";
    before.owner = 0;
    before.planted = before.players.map(() => []);
    before.players[0].buildings = [{ id: "hacienda", w: 1, c: 0 }];
    before.tasks = [
      { kind: "hacienda", p: 0 },
      { kind: "plant", p: 1 },
      { kind: "phaseEnd" },
    ];
    const after = E.move(before, { type: "hacienda" }, 0);
    assert.notDeepEqual(before.bag, after.bag);
    assert.equal(E.canUndoMove(before, after, 0), false, "hacienda draws bag");
  }

  // Zoning Office zoneBuy draws from bag
  {
    const before = E.init(3, ["citizens"], {}, "undo-zonebuy");
    while (before.tasks[0].kind === "draft") {
      const next = E.moveAI(before);
      Object.assign(before, next);
    }
    before.role = "trader";
    before.owner = 0;
    before.planted = before.players.map(() => []);
    before.players[0].coins = 3;
    before.players[0].buildings = [{ id: "zoningOffice", w: 1, c: 0 }];
    before.tasks = [
      { kind: "trade", p: 0, acted: true, zoneUsed: false },
      { kind: "trade", p: 1, acted: false, zoneUsed: false },
      { kind: "phaseEnd" },
    ];
    const after = E.move(before, { type: "zoneBuy" }, 0);
    assert.notDeepEqual(before.bag, after.bag);
    assert.equal(E.canUndoMove(before, after, 0), false, "zoneBuy draws bag");
  }

  // Achievement completion blocks undo
  {
    const before = E.init(3, ["achievements"], {}, "undo-achievement");
    before.role = "builder";
    before.owner = 0;
    before.players[0].coins = 10;
    before.players[0].achievements = [{ id: "bigSpender", completed: false }];
    before.tasks = [
      { kind: "build", p: 0 },
      { kind: "build", p: 1 },
      { kind: "phaseEnd" },
    ];
    // Seat 0 buys cityHall (expanded, cost 10 - 1 builder privilege = 9; pay 10 to spend all coins).
    const spendAll = E.legal(before, 0).find(
      (m) => m.type === "build" && m.id === "cityHall" && m.pay === 10,
    );
    assert.ok(spendAll, "spendAll build legal");
    const after = E.move(before, spendAll, 0);
    assert.equal(after.players[0].achievements[0].completed, true);
    assert.equal(
      E.canUndoMove(before, after, 0),
      false,
      "achievement completion blocks undo",
    );
  }

  // Achievement draft hand rotation reveals new cards in achievementOffer
  {
    let s = E.init(
      3,
      ["achievements"],
      { achievementDraft: true },
      "undo-achievement-draft",
    );
    // Seat 0 pick does not rotate offers yet -> safe handoff to seat 1.
    const pick0 = E.legal(s, 0)[0];
    const after0 = E.move(s, pick0, 0);
    assertSafeUndo(s, after0, 0, "achievementDraft non-rotating pick");
    // Seat 1 pick -> still seat 2 left, no rotation.
    const after1 = E.move(after0, E.legal(after0, 1)[0], 1);
    assertSafeUndo(after0, after1, 1, "achievementDraft seat 1 pick");
    // Seat 2 pick rotates offers across all players -> reveals new card IDs -> blocked!
    const after2 = E.move(after1, E.legal(after1, 2)[0], 2);
    assert.equal(
      E.canUndoMove(after1, after2, 2),
      false,
      "achievementDraft offer rotation reveals hidden cards",
    );
  }

  // Festival claim blocks undo
  {
    const before = E.init(3, ["festival"], {}, "undo-festival");
    const targetBuilding = before.festivals.find((f) => f.goal === "build")
      .targets.building;
    before.role = "builder";
    before.owner = 0;
    before.players[0].coins = 20;
    before.tasks = [
      { kind: "build", p: 0 },
      { kind: "build", p: 1 },
      { kind: "phaseEnd" },
    ];
    const after = E.move(before, { type: "build", id: targetBuilding }, 0);
    assert.ok(
      after.festivals.some((f) => f.claimed === 0),
      "festival was claimed",
    );
    assert.equal(
      E.canUndoMove(before, after, 0),
      false,
      "festival claim blocks undo",
    );
  }

  // Game end blocks undo
  {
    const before = E.init(4, [], {}, "undo-game-end");
    before.endReason = "points";
    before.choices = 3; // Next role finishes the round and ends the game.
    const after = E.move(before, { type: "role", id: "adventurer" }, 0);
    assert.equal(after.finished, true);
    assert.equal(
      E.canUndoMove(before, after, 0),
      false,
      "game end blocks undo",
    );
  }

  // Puertoma reservation redraw (drawPuertoma) blocks undo
  {
    const before = E.init(
      3,
      [],
      { puertoma: { humans: 2, difficulty: "hard" } },
      "undo-puertoma-reserve",
    );
    const reserved = before.players[2].puertoma.reserved;
    assert.ok(reserved, "hard Puertoma has a reserved expanded building");
    before.role = "builder";
    before.owner = 0;
    before.players[0].coins = 20;
    before.tasks = [
      { kind: "build", p: 0 },
      { kind: "build", p: 1 },
      { kind: "phaseEnd" },
    ];
    const after = E.move(before, { type: "build", id: reserved }, 0);
    assert.notEqual(
      before.players[2].puertoma.reserved,
      after.players[2].puertoma.reserved,
    );
    assert.equal(
      E.canUndoMove(before, after, 0),
      false,
      "Puertoma reservation draw blocks undo",
    );

    // Newly activating a hidden Puertoma ability also blocks undo.
    const abAfter = structuredClone(before);
    abAfter.history.push({ p: 0, move: { type: "pass" } });
    abAfter.tasks = [{ kind: "build", p: 1 }, { kind: "phaseEnd" }];
    const inactive = abAfter.players[2].puertoma.abilities.find(
      (ab) => !ab.active,
    );
    assert.ok(inactive, "has an inactive Puertoma ability");
    inactive.active = true;
    assert.equal(
      E.canUndoMove(before, abAfter, 0),
      false,
      "Puertoma ability reveal blocks undo",
    );
  }

  // Hosted solo opponents() running Puertoma blocks undo
  {
    const before = host.init(1, [], {}, "undo-hosted-solo");
    const after = host.move(before, host.legal(before, 0)[0], 0);
    assert.equal(
      host.canUndoMove(before, after, 0),
      false,
      "hosted solo mode never allows handoff undo",
    );
  }

  // Opponent forced action executed inside resolveForcedActions blocks undo
  {
    let before = E.init(3, [], {}, "undo-forced-opponent");
    before = E.setPlayerSettings(before, 1, { autoForcedActions: true });
    before = E.move(before, { type: "role", id: "trader" }, 0);
    // Neither seat 0 nor seat 1 has goods; seat 0 passing causes resolveForcedActions to auto-pass seat 1!
    const after = E.move(before, { type: "pass" }, 0);
    assert.ok(
      after.history.slice(before.history.length).some((h) => h.p === 1),
      "seat 1 auto-passed during seat 0's move",
    );
    assert.equal(
      E.canUndoMove(before, after, 0),
      false,
      "opponent forced action blocks undo",
    );
  }

  // Concurrent assign and concurrent produce return false
  {
    let assignBefore = E.init(3, [], {}, "undo-concurrent-assign");
    assignBefore = E.move(assignBefore, { type: "role", id: "recruiter" }, 0);
    assignBefore = E.move(assignBefore, { type: "recruitBonus" }, 0);
    assert.deepEqual(E.currentPlayers(assignBefore), [0, 1, 2]);
    const assignAfter = E.move(
      assignBefore,
      { type: "assign", ...E.autoAssignment(assignBefore, 1) },
      1,
    );
    assert.equal(E.canUndoMove(assignBefore, assignAfter, 1), false);
    assert.equal(E.canEditPlacement(assignAfter, 1), true);

    let prodBefore = assignAfter;
    for (const p of [0, 2])
      prodBefore = E.move(
        prodBefore,
        { type: "assign", ...E.autoAssignment(prodBefore, p) },
        p,
      );
    prodBefore = E.move(prodBefore, { type: "role", id: "craftsman" }, 1);
    assert.ok(E.currentPlayers(prodBefore).length > 1);
    const prodAfter = E.move(
      prodBefore,
      E.legal(prodBefore, 2).find((m) => m.type === "produce"),
      2,
    );
    assert.equal(E.canUndoMove(prodBefore, prodAfter, 2), false);
    assert.equal(E.canEditProduction(prodAfter, 2), true);
  }

  // Out-of-turn bohio move returns false (control did not leave player)
  {
    const before = E.init(3, ["citizens"], {}, "undo-bohio");
    while (before.tasks[0].kind === "draft") {
      const next = E.moveAI(before);
      Object.assign(before, next);
    }
    before.players[0].buildings = [{ id: "bohio", w: 1, c: 0 }];
    before.tasks = [{ kind: "role", p: 1 }];
    const bohioMove = E.legal(before, 0).find((m) => m.type === "bohio");
    assert.ok(bohioMove, "out-of-turn bohio legal");
    const after = E.move(before, bohioMove, 0);
    assert.equal(
      E.canUndoMove(before, after, 0),
      false,
      "out-of-turn bohio is not a handoff",
    );
  }

  // Defensive checks: null, tutorial, non-monotonic history, invalid seat
  {
    const before = E.init(4, [], {}, "undo-defensive");
    const after = E.move(before, { type: "role", id: "adventurer" }, 0);
    assert.equal(E.canUndoMove(null, after, 0), false);
    assert.equal(E.canUndoMove(before, null, 0), false);
    assert.equal(E.canUndoMove({ ...before, tutorial: true }, after, 0), false);
    assert.equal(E.canUndoMove(before, { ...after, tutorial: true }, 0), false);
    assert.equal(E.canUndoMove(after, before, 0), false);
    assert.equal(E.canUndoMove(before, after, -1), false);
    assert.equal(E.canUndoMove(before, after, 99), false);
    assert.throws(() => E.move(after, { type: "undo" }, 0));
  }
});

test("full-game AI sweep enforces canUndoMove invariants and exact replay on every handoff", () => {
  let s = E.init(4, ["smuggler", "festival", "achievements"], {}, "undo-sweep");
  const safeTypes = new Set();
  let blockedBagDraw = false;
  let blockedNonHandoff = false;
  for (let i = 0; i < 400 && !s.finished; i++) {
    const p = E.currentPlayer(s);
    const after = E.moveAI(s);
    const allowed = E.canUndoMove(s, after, p);
    if (JSON.stringify(s.bag) !== JSON.stringify(after.bag)) {
      assert.equal(
        allowed,
        false,
        "drawing from bag must always block canUndoMove",
      );
      if (s.random === after.random) blockedBagDraw = true;
    }
    if (E.currentPlayers(after).includes(p)) {
      assert.equal(
        allowed,
        false,
        "same-player non-handoff must always block canUndoMove",
      );
      blockedNonHandoff = true;
    }
    if (allowed) {
      safeTypes.add(after.history[s.history.length].move.type);
      assert.equal(s.random, after.random);
      assert.deepEqual(s.bag, after.bag);
      assert.equal(
        after.history.slice(s.history.length).every((h) => h.p === p),
        true,
      );
      assert.deepEqual(E.replay(after, { to: E.logLength(s) }), s);
    }
    s = after;
  }
  for (const type of ["plant", "build", "ship", "pass"])
    assert.ok(safeTypes.has(type), `covered safe handoff ${type}`);
  assert.equal(blockedBagDraw, true, "observed blocked bag draw");
  assert.equal(blockedNonHandoff, true, "observed blocked non-handoff");
});
