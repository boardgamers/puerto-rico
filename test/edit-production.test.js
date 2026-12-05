import test from "node:test";
import assert from "node:assert/strict";
import * as E from "../engine/index.js";

// Only the current frame carries edit affordances; older views are read-only.
function historicalView(state, player, current = false) {
  const view = E.stripSecret(state, player);
  if (!current) {
    view.canEditPlacement = false;
    view.canEditProduction = false;
  }
  return view;
}

import * as host from "../bgs/engine.js";
function fixture() {
  let s = E.init(3, [], {}, "production-edit");
  s = E.move(s, { type: "role", id: "recruiter" }, 0);
  s = E.move(s, { type: "recruitBonus" }, 0);
  while (s.tasks[0].kind === "assign") {
    const p = E.currentPlayer(s);
    s = E.move(s, { type: "assign", ...E.autoAssignment(s, p) }, p);
  }
  s = E.move(s, { type: "role", id: "trader" }, 1);
  while (s.tasks[0].kind !== "role")
    s = E.move(s, { type: "pass" }, E.currentPlayer(s));
  return E.move(s, { type: "role", id: "craftsman" }, 2);
}
const produce = (s, p) =>
  E.move(
    s,
    E.legal(s, p).find((m) => m.type === "produce"),
    p,
  );
test("early production can be edited without retracting another producer's choice", () => {
  const start = fixture();
  let s = produce(start, 1);
  assert.equal(E.canUndoMove(start, s, 1), false);
  const afterOne = s;
  s = produce(s, 0);
  assert.equal(E.canUndoMove(afterOne, s, 0), false);
  assert.equal(E.canEditProduction(s, 1), true);
  assert.equal(E.stripSecret(s, 1).canEditProduction, true);
  const frames = E.logSlice(s, { player: 1 }).frames;
  assert.equal(frames.at(-1).canEditProduction, true);
  for (let i = 0; i < frames.length; i++)
    assert.deepEqual(
      frames[i],
      historicalView(E.replay(s, { to: i + 1 }), 1, i === frames.length - 1),
    );
  const edited = E.move(s, { type: "editProduction" }, 1);
  assert.deepEqual(edited.players[0], s.players[0]);
  assert.deepEqual(edited.players[1], start.players[1]);
  assert.equal(edited.history.length, s.history.length - 1);
  assert.deepEqual(E.replay(edited), edited);
  const original = structuredClone(s);
  for (let i = 0; i < 20; i++) {
    const reopened = E.move(s, { type: "editProduction" }, 1);
    assert.equal(reopened.history.length, original.history.length - 1);
    assert.deepEqual(reopened.players[0], original.players[0]);
    s = produce(reopened, 1);
    assert.equal(s.history.length, original.history.length);
    assert.deepEqual(s.players, original.players);
    assert.deepEqual(E.replay(s), s);
  }
});
test("early Craftsman bonus is editable and re-confirmation adds no time", () => {
  const afterProduce = produce(fixture(), 2);
  let s = host.move(afterProduce, { type: "produceBonus", good: "corn" }, 2);
  assert.equal(host.canUndoMove(afterProduce, s, 2), false);
  s = produce(s, 0);
  assert.equal(E.canEditProduction(s, 2), true);
  const edited = host.move(s, { type: "editProduction" }, 2);
  assert.equal(host.isLiveUpdate(edited), true);
  assert.deepEqual(edited.players[0], s.players[0]);
  assert.equal(E.stripSecret(edited, 2).tasks[0].kind, "produceBonus");
  const confirmed = host.move(
    edited,
    { type: "produceBonus", good: "corn" },
    2,
  );
  assert.equal(host.isLiveUpdate(confirmed), true);
  const finished = produce(confirmed, 1);
  assert.equal(E.canEditProduction(finished, 2), false);
  assert.throws(() => E.move(finished, { type: "editProduction" }, 2));
});
