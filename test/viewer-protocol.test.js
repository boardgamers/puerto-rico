import test from "node:test";
import assert from "node:assert/strict";
import {
  imageUrl,
  mergePreferences,
  viewerLifecycle,
} from "../viewer/platform.js";

function fixture() {
  const calls = [];
  const ui = Object.fromEntries(
    [
      "render",
      "setEnabled",
      "setPlayer",
      "setAvatars",
      "setPreferences",
      "setHostUndo",
      "destroy",
    ].map((k) => [k, (v) => calls.push([k, v])]),
  );
  const ctx = Object.fromEntries(
    ["move", "fetchState", "fetchLog", "setReplayInfo", "undo"].map((k) => [
      k,
      (v) => {
        calls.push([k, v]);
        return true;
      },
    ]),
  );
  return { calls, viewer: viewerLifecycle(ctx, ui, {}) };
}
test("theme updates preserve player appearance and colorblind preference", () => {
  const bgs = {
    playerColors: ["#abcdef"],
    playerSymbols: ["star"],
    players: [{ pro: true }],
  };
  assert.deepEqual(
    mergePreferences({ bgs, colorBlind: true }, { dark: true }),
    { bgs, colorBlind: true, dark: true },
  );
  assert.equal(imageUrl("javascript:alert(1)"), "");
  assert.equal(
    imageUrl("https://example.org/avatar.png"),
    "https://example.org/avatar.png",
  );
});
test("replay renders only requested frames and returns to latest live state", () => {
  const { viewer, calls } = fixture();
  viewer.onState({ historyLength: 6 });
  viewer.onReplayStart();
  viewer.onReplayTo(3);
  viewer.onReplayTo(4);
  viewer.onLog({ start: 2, data: { frames: [{ stale: true }] } });
  assert.ok(!calls.some(([k, v]) => k === "render" && v.stale));
  viewer.onLog({ start: 3, data: { frames: [{ frame: 4 }] } });
  assert.deepEqual(calls.at(-1), ["render", { frame: 4 }]);
  viewer.onState({ historyLength: 7 });
  viewer.onReplayEnd();
  assert.deepEqual(calls.at(-1), ["render", { historyLength: 7 }]);
  viewer.onLog({ start: 3, data: { frames: [{ stale: true }] } });
  assert.deepEqual(calls.at(-1), ["fetchState", undefined]);
  assert.ok(!calls.some(([k, v]) => k === "render" && v.stale));
  viewer.destroy();
});
test("replay clamps after undo and analysis accepts host branch states and moves", async () => {
  const { viewer, calls } = fixture();
  viewer.onState({ historyLength: 8 });
  viewer.onReplayStart();
  viewer.onReplayTo(8);
  await assert.rejects(viewer.move({ type: "role" }));
  viewer.onState({ historyLength: 3 });
  assert.ok(calls.some(([k, v]) => k === "fetchLog" && v.start === 2));
  viewer.onReplayEnd();
  viewer.onState({ historyLength: 2, branch: "analysis" });
  const move = viewer.move({ type: "pass" });
  let settled = false;
  move.then(() => {
    settled = true;
  });
  viewer.onMoveResult({ ok: true });
  await Promise.resolve();
  assert.equal(
    settled,
    false,
    "acknowledgement must not restore stale controls",
  );
  viewer.onState({ historyLength: 3, branch: "analysis" });
  await move;
  viewer.onAvatars(["https://example.org/p.png"]);
  assert.deepEqual(calls.at(-1), ["setAvatars", ["https://example.org/p.png"]]);
  viewer.destroy();
});

test("live move logs refresh the authoritative state", () => {
  const { viewer, calls } = fixture();
  viewer.onState({ historyLength: 2 });
  viewer.onLog({ start: 2, data: { frames: [{ historyLength: 3 }] } });
  assert.deepEqual(calls.at(-1), ["fetchState", undefined]);
  viewer.destroy();
});

test("another player placement does not acknowledge our pending submission", async () => {
  const { viewer } = fixture();
  viewer.onPlayer({ index: 1 });
  viewer.onState({
    historyLength: 4,
    tasks: [
      { kind: "assign", p: 1 },
      { kind: "assign", p: 2 },
    ],
  });
  let done = false;
  const pending = viewer.move({ type: "assign" }).then(() => {
    done = true;
  });
  viewer.onState({ historyLength: 5, tasks: [{ kind: "assign", p: 1 }] });
  await Promise.resolve();
  assert.equal(done, false);
  viewer.onState({ historyLength: 6, tasks: [{ kind: "role", p: 2 }] });
  await pending;
  assert.equal(done, true);
  viewer.destroy();
});

test("finished BGS saves are converted to a complete public viewer state", async () => {
  const E = await import("../engine/index.js");
  const raw = E.init(3, [], {}, "finished-view");
  raw.finished = true;
  raw.players[1].vp = 17;
  const { calls, viewer } = fixture();
  viewer.onPlayer({ index: 0 });
  viewer.onState(raw);
  const state = calls.findLast(([kind]) => kind === "render")[1];
  assert.deepEqual(state.legal, []);
  assert.equal(state.players[1].vp, 17);
  assert.equal(state.results[1].total, E.scoreBreakdown(raw, 1).total);
  assert.equal(state.historyLength, E.logLength(raw));
  assert.equal(state.history, undefined);
});

test("duplicate recruitment snapshots cannot release a pending move", async () => {
  const { viewer } = fixture();
  viewer.onPlayer({ index: 0 });
  const before = { historyLength: 8, tasks: [{ kind: "recruit", p: 0 }] };
  viewer.onState(before);
  let done = false;
  const request = viewer.move({ type: "recruit", kind: "w" }).then(() => {
    done = true;
  });
  viewer.onMoveResult({ ok: true });
  viewer.onState(before);
  await Promise.resolve();
  assert.equal(done, false);
  await assert.rejects(
    viewer.move({ type: "recruit", kind: "w" }),
    /unavailable/,
  );
  viewer.onState({ ...before, historyLength: 9 });
  await request;
  assert.equal(done, true);
  // A later turn can legitimately offer the same recruitment choice again.
  const next = viewer.move({ type: "recruit", kind: "c" });
  viewer.onState({ historyLength: 10, tasks: [{ kind: "assign", p: 0 }] });
  await next;
  viewer.destroy();
});

test("analysis full-history responses render the requested frame, not frame zero", () => {
  const { viewer, calls } = fixture();
  viewer.onState({ historyLength: 5 });
  viewer.onReplayStart();
  viewer.onReplayTo(4);
  const frames = Array.from({ length: 5 }, (_, i) => ({
    historyLength: i + 1,
  }));
  viewer.onLog({ start: 0, data: { frames } });
  assert.deepEqual(calls.at(-1), ["render", frames[3]]);
  viewer.destroy();
});

test("lightweight live notifications fetch state without settling pending submissions", async () => {
  const { viewer, calls } = fixture();
  viewer.onPlayer({ index: 0 });
  viewer.onState({ historyLength: 2, tasks: [{ kind: "role", p: 0 }] });
  let done = false;
  const request = viewer.move({ type: "role", id: "builder" }).then(() => {
    done = true;
  });
  viewer.onLog({
    start: 2,
    data: { log: [{ index: 2, simple: "Move 2" }], frames: [] },
  });
  assert.deepEqual(calls.at(-1), ["fetchState", undefined]);
  await Promise.resolve();
  assert.equal(done, false);
  viewer.onState({ historyLength: 3, tasks: [{ kind: "build", p: 0 }] });
  await request;
  assert.equal(done, true);
  viewer.destroy();
});

test("host undo availability merges protocol events with window postMessage expiresAt and cleans up on destroy", () => {
  const listeners = new Set();
  const fakeParent = {};
  const fakeWindow = {
    parent: fakeParent,
    addEventListener(type, fn) {
      if (type === "message") listeners.add(fn);
    },
    removeEventListener(type, fn) {
      if (type === "message") listeners.delete(fn);
    },
    dispatchMessage(data, source = fakeParent) {
      for (const fn of [...listeners]) fn({ data, source });
    },
  };
  const previousWindow = globalThis.window;
  globalThis.window = fakeWindow;
  try {
    const { viewer, calls } = fixture();
    assert.equal(listeners.size, 1);

    // Protocol-only boolean toggle (no expiresAt)
    viewer.onUndoAvailable(true);
    assert.deepEqual(calls.at(-1), [
      "setHostUndo",
      { available: true, expiresAt: null },
    ]);

    // Window postMessage supplies expiresAt
    const expiresAt = Date.now() + 45_000;
    fakeWindow.dispatchMessage({
      type: "undo:available",
      available: true,
      expiresAt,
    });
    assert.deepEqual(calls.at(-1), [
      "setHostUndo",
      { available: true, expiresAt },
    ]);

    // Subsequent onUndoAvailable(true) preserves active expiresAt regardless of delivery order
    const countBefore = calls.length;
    viewer.onUndoAvailable(true);
    assert.equal(calls.length, countBefore);

    // Foreign window sources and unrelated messages are ignored
    fakeWindow.dispatchMessage(
      { type: "undo:available", available: false },
      {},
    );
    fakeWindow.dispatchMessage({ type: "other", available: false });
    assert.equal(calls.length, countBefore);

    // Disabling clears expiresAt
    viewer.onUndoAvailable(false);
    assert.deepEqual(calls.at(-1), [
      "setHostUndo",
      { available: false, expiresAt: null },
    ]);

    // Reverse order: postMessage arrives before onUndoAvailable(true)
    const expiresAt2 = Date.now() + 55_000;
    fakeWindow.dispatchMessage({
      type: "undo:available",
      available: true,
      expiresAt: expiresAt2,
    });
    viewer.onUndoAvailable(true);
    assert.deepEqual(calls.at(-1), [
      "setHostUndo",
      { available: true, expiresAt: expiresAt2 },
    ]);

    // destroy() removes the window message listener
    viewer.destroy();
    assert.equal(listeners.size, 0);
    const afterDestroy = calls.length;
    fakeWindow.dispatchMessage({ type: "undo:available", available: false });
    assert.equal(calls.length, afterDestroy);
  } finally {
    if (previousWindow === undefined) delete globalThis.window;
    else globalThis.window = previousWindow;
  }
});
