import test from "node:test";
import assert from "node:assert/strict";
import * as E from "../engine/index.js";
import * as host from "../bgs/engine.js";

function recruitment() {
  let s = E.init(3, [], {}, "dropped-players");
  s = E.move(s, { type: "role", id: "recruiter" }, 0);
  return E.move(s, { type: "recruitBonus" }, 0);
}

function assign(s, p) {
  return E.move(s, { type: "assign", ...E.autoAssignment(s, p) }, p);
}

test("dropping an idle player preserves the other current seats and exact replay", () => {
  const s = recruitment();
  const before = structuredClone(s);
  const next = E.dropPlayer(s, 2);
  assert.equal(next.players[2].bot, true);
  assert.equal(next.players[2].dropped, true);
  assert.deepEqual(E.currentPlayers(next), [0, 1]);
  assert.equal(E.logLength(next), E.logLength(s) + 1);
  assert.equal(next.history.at(-1).p, 2);
  assert.deepEqual(s, before);
  assert.deepEqual(E.replay(next), next);

  const role = E.init(3, [], {}, "dropped-idle-role");
  const idle = E.dropPlayer(role, 2);
  assert.equal(E.currentPlayer(idle), 0);
  assert.equal(E.logLength(idle), E.logLength(role));
  assert.deepEqual(E.replay(idle), idle);
});

test("dropping the current player resolves the pending decision immediately", () => {
  let s = recruitment();
  s = assign(s, 0);
  s = assign(s, 1);
  assert.deepEqual(E.currentPlayers(s), [2]);
  const next = E.dropPlayer(s, 2);
  assert.equal(next.players[2].dropped, true);
  assert.equal(E.currentPlayer(next), 1);
  assert.equal(next.tasks[0].kind, "role");
  assert.equal(E.logLength(next), E.logLength(s) + 1);
  assert.equal(next.history.at(-1).p, 2);
  assert.deepEqual(E.replay(next), next);
});

test("a later handoff to a dropped seat cannot stall the game", () => {
  let s = recruitment();
  s = E.dropPlayer(s, 1);
  assert.deepEqual(E.currentPlayers(s), [0, 2]);
  s = assign(s, 0);
  s = assign(s, 2);
  assert.equal(s.tasks[0].kind, "plant");
  assert.equal(E.currentPlayer(s), 2);
  assert.equal(s.players[1].dropped, true);
  assert(s.history.some((h) => h.p === 1 && h.move.type === "assign"));
  assert(!E.currentPlayers(s).some((p) => s.players[p].dropped));
  assert.deepEqual(E.replay(s), s);
});

test("simultaneous dropped seats resolve without taking human seats", () => {
  const s = recruitment();
  let next = E.dropPlayer(s, 0);
  next = E.dropPlayer(next, 2);
  assert.deepEqual(E.currentPlayers(next), [1]);
  assert.equal(next.players[0].dropped, true);
  assert.equal(next.players[2].dropped, true);
  assert(!E.currentPlayers(next).some((p) => next.players[p].dropped));
  const after = assign(next, 1);
  assert.equal(after.tasks[0].kind, "role");
  assert.deepEqual(E.replay(after), after);
});

test("platform bot seats still advance exactly one move per moveAI call", () => {
  let s = recruitment();
  s.players[2].bot = true;
  const next = host.moveAI(s, 2);
  assert.equal(E.logLength(next), E.logLength(s) + 1);
  assert.equal(next.history.at(-1).p, 2);
  assert.notEqual(next.players[2].dropped, true);
  assert.deepEqual(E.replay(next), next);
});

test("analysis forks remain manual even when the live seat was dropped", () => {
  let s = recruitment();
  s = assign(s, 0);
  s = assign(s, 1);
  s = E.dropPlayer(s, 2);
  s.finished = true;
  const analysis = E.createAnalysis(s, { to: E.logLength(s) - 1 });
  assert.equal(analysis.analysis, true);
  assert(analysis.players.every((p) => p.dropped !== true));
  const p = E.currentPlayer(analysis);
  const next = E.move(analysis, E.chooseAI(analysis, p), p);
  assert.equal(E.logLength(next), E.logLength(analysis) + 1);
  assert.equal(next.history.at(-1).p, p);
});

test("BGS drop handling advances a current seat without changing solo automation", () => {
  let s = host.init(3, [], {}, "host-dropped-player");
  const next = host.dropPlayer(s, 0);
  assert.equal(next.players[0].dropped, true);
  assert.notEqual(host.currentPlayer(next), 0);
  assert(!host.currentPlayers(next).includes(0));
  assert.deepEqual(host.replay(next), next);

  const solo = host.init(1, [], {}, "host-dropped-solo");
  assert.equal(host.currentPlayer(solo), 0);
  assert(solo.players.slice(1).every((p) => p.bot && p.puertoma));
  assert(solo.players.slice(1).every((p) => p.dropped !== true));
});
