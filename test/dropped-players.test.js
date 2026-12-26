import test from "node:test";
import assert from "node:assert/strict";
import * as E from "../engine/index.js";
import * as host from "../bgs/engine.js";

function recruitment(round = 2) {
  let s = E.init(3, [], {}, "dropped-players");
  if (round === 1) {
    s = E.move(s, { type: "role", id: "recruiter" }, 0);
    return E.move(s, { type: "recruitBonus" }, 0);
  }
  while (E.round(s) < round) s = E.moveAI(s);
  while (s.tasks[0]?.kind !== "role" || s.chooser !== 0) s = E.moveAI(s);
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

  let role = recruitment();
  while (E.currentPlayer(role) !== 0 || role.tasks[0]?.kind !== "role")
    role = E.moveAI(role);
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
  assert.equal(E.currentPlayer(next), 0);
  assert.equal(next.tasks[0].kind, "plant");
  assert(E.logLength(next) > E.logLength(s));
  assert(next.history.slice(s.history.length).every((h) => h.p === 2));
  assert.deepEqual(E.replay(next), next);
});

test("a later handoff to a dropped seat cannot stall the game", () => {
  let s = recruitment();
  s = E.dropPlayer(s, 1);
  assert.deepEqual(E.currentPlayers(s), [0, 2]);
  s = assign(s, 0);
  s = assign(s, 2);
  assert.equal(s.tasks[0].kind, "role");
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
  assert.equal(after.tasks[0].kind, "plant");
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

test("BGS exports cancellation and cancels an early human drop", () => {
  const s = host.init(3, [], {}, "host-early-drop");
  const next = host.dropPlayer(s, 0);
  assert.equal(host.cancelled(next), true);
  assert.equal(host.ended(next), true);
  assert.deepEqual(host.currentPlayer(next), []);
  assert.deepEqual(host.currentPlayers(next), []);
  assert.deepEqual(host.replay(next), next);
});

test("hosted solo automation leaves virtual opponents alone until its human drops", () => {
  const solo = host.init(1, [], {}, "host-dropped-solo");
  assert.equal(host.currentPlayer(solo), 0);
  assert(solo.players.slice(1).every((p) => p.bot && p.puertoma));
  assert(solo.players.slice(1).every((p) => p.dropped !== true));

  const cancelled = host.dropPlayer(solo, 0);
  assert.equal(host.cancelled(cancelled), true);
  assert.equal(cancelled.players[0].dropped, true);
  assert(cancelled.players.slice(1).every((p) => p.dropped !== true));
});

function assertCancelled(s, droppedSeat, before) {
  assert.equal(s.cancelled, true);
  assert.equal(s.finished, true);
  assert.equal(s.endReason, "cancelled");
  assert.equal(s.players[droppedSeat].dropped, true);
  assert.equal(s.players[droppedSeat].bot, false);
  assert.deepEqual(s.tasks, []);
  assert.equal(E.cancelled(s), true);
  assert.equal(E.ended(s), true);
  assert.equal(E.currentPlayer(s), undefined);
  assert.deepEqual(E.currentPlayers(s), []);
  assert.deepEqual(E.legal(s, 0), []);
  assert.equal(E.logLength(s), E.logLength(before));
  assert.equal(E.canLaunchAnalysisMode(s), false);
  assert.equal(E.scores(s).length, s.players.length);
  assert.equal(E.rankings(s).length, s.players.length);
  assert.deepEqual(E.replay(s), s);
  assert.throws(() => E.createAnalysis(s), /cancelled games/);
  assert.throws(() => host.createAnalysis(s), /cancelled games/);
  assert.deepEqual(host.achievements(s), []);
  const latest = E.logSlice(s, { start: E.logLength(s) - 1 }).frames[0];
  assert.equal(latest.cancelled, true);
  assert.deepEqual(latest.currentPlayers, []);
}

test("a human drop during setup immediately cancels without playing a bot turn", () => {
  for (const [expansions, options, task] of [
    [[], {}, "role"],
    [["new-buildings"], {}, "draft"],
    [["achievements"], { achievementDraft: true }, "achievementDraft"],
  ]) {
    const s = E.init(3, expansions, options, `setup-${task}`);
    assert.equal(E.round(s), 1);
    assert.equal(s.tasks[0].kind, task);
    const before = structuredClone(s);
    const next = E.dropPlayer(s, 2);
    assertCancelled(next, 2, before);
    assert.deepEqual(s, before);
    assert.throws(() => E.move(next, { type: "pass" }, 0), /not your turn/);

    const repeated = E.dropPlayer(next, 0);
    assert.equal(repeated, next);
    assert.deepEqual(E.dropPlayer(next, 2), next);
  }
});

test("a human drop anywhere in round 1 cancels and preserves its exact replay boundary", () => {
  const s = recruitment(1);
  const before = structuredClone(s);
  const next = E.dropPlayer(s, 1);
  assertCancelled(next, 1, before);
  assert.equal(E.round(next), 1);

  const replayed = E.replay(next);
  assert.deepEqual(replayed, next);
  assert.equal(E.cancelled(replayed), true);
  assert.deepEqual(host.achievements(replayed), []);
  assert.throws(() => host.createAnalysis(replayed), /cancelled games/);

  const initial = E.replay(next, { to: 1 });
  assert.equal(E.cancelled(initial), false);
  assert.equal(E.ended(initial), false);
  assert.equal(E.currentPlayer(initial), 0);
  assert(initial.players.every((p) => p.dropped !== true));
  assert.equal(
    E.logSlice(next, { start: 0, end: 0 }).frames[0].cancelled,
    undefined,
  );

  const prefixBoundary = E.logLength(next) - 1;
  const previous = E.replay(next, { to: prefixBoundary });
  assert.deepEqual(previous, E.replay(before, { to: prefixBoundary }));
  assert.equal(E.cancelled(previous), false);

  const frames = E.logSlice(next, { player: 0 }).frames;
  assert.equal(frames.length, E.logLength(next));
  assert.equal(frames.at(-1).cancelled, true);
  assert.equal(frames.at(-1).finished, true);
  assert.deepEqual(frames.at(-1).tasks, []);
  assert.deepEqual(frames.at(-1).currentPlayers, []);
  assert.equal(frames.at(-2).cancelled, undefined);
  assert.equal(frames.at(-2).players[1].dropped, undefined);
  assert.deepEqual(
    frames.at(-2),
    E.stripSecret(E.replay(before, { to: prefixBoundary }), 0),
  );
});

test("BGS market setup and solo achievement setup also cancel on their human drop", () => {
  const draft = host.init(3, [], { chooseBuildings: true }, "host-draft-drop");
  assert.equal(draft.tasks[0].kind, "draft");
  assertCancelled(host.dropPlayer(draft, 0), 0, draft);

  const solo = host.init(1, [], {}, "host-achievement-drop");
  assert.equal(solo.tasks[0].kind, "achievementChoose");
  assertCancelled(host.dropPlayer(solo, 0), 0, solo);
});

test("drops after round 1 retain bot takeover and are never cancelled", () => {
  const s = recruitment();
  assert.equal(E.round(s), 2);
  const next = E.dropPlayer(s, 2);
  assert.equal(E.cancelled(next), false);
  assert.equal(E.ended(next), false);
  assert.equal(next.players[2].bot, true);
  assert.equal(next.players[2].dropped, true);
  assert(next.tasks.length > 0);
  assert.deepEqual(E.replay(next), next);

  const bot = recruitment(1);
  bot.players[2].bot = true;
  const botDrop = E.dropPlayer(bot, 2);
  assert.equal(E.cancelled(botDrop), false);
  assert.equal(E.ended(botDrop), false);
  assert.equal(botDrop.players[2].dropped, true);
});
