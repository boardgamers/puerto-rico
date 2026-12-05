import { PLAYER_SYMBOLS } from "@boardgamers/protocol/player-symbols";
import assert from "node:assert/strict";
import { chromium } from "playwright";
import { createServer } from "node:http";
import { readFile, mkdir } from "node:fs/promises";
import * as E from "../engine/index.js";
import * as hosted from "../bgs/engine.js";
import { RELEASE } from "../release-config.js";
const server = createServer(async (req, res) => {
  res.setHeader(
    "Content-Type",
    req.url.endsWith(".js") ? "text/javascript" : "text/html",
  );
  res.end(
    req.url === "/viewer.js"
      ? await readFile(new URL("../dist/viewer.js", import.meta.url))
      : '<!doctype html><meta name="viewport" content="width=device-width, initial-scale=1"><div id="game"></div><script src="/viewer.js"></script>',
  );
});
await new Promise((r) => server.listen(0, "127.0.0.1", r));
const url = `http://127.0.0.1:${server.address().port}`;
const browser = await chromium.launch();
await mkdir(".local/qa", { recursive: true });
let original = E.init(3, RELEASE.expansions, RELEASE.options, "browser");
while (original.tasks[0].kind === "draft") original = E.moveAI(original);
const full = (() => {
  let s = original;
  while (!s.finished) s = E.moveAI(s);
  return s;
})();
try {
  for (const width of [320, 390, 768, 1440]) {
    const page = await browser.newPage({
      viewport: { width, height: 844 },
      hasTouch: true,
    });
    const errors = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await page.goto(url);
    await page.evaluate(
      (s) => {
        window.host = puertorico.launch("#game");
        window.played = [];
        window.undoRequests = 0;
        host.on("move", (m) => played.push(m));
        host.on("undo", () => undoRequests++);
        host.emit("player", { index: 0 });
        host.emit("preferences", { locale: "fr" });
        host.emit("state", s);
      },
      E.stripSecret(original, 0),
    );
    // The previous Smuggler chooser cannot choose it again, even in the final round.
    const blockedSmuggler = structuredClone(original);
    blockedSmuggler.smuggler = 0;
    blockedSmuggler.endReason = "points";
    await page.evaluate(
      (s) => host.emit("state", s),
      E.stripSecret(blockedSmuggler, 0),
    );
    assert.equal(
      await page.locator('[data-role-id="smuggler"]').isDisabled(),
      true,
    );
    assert.equal(
      await page.locator('[data-role-id="planter"]').isEnabled(),
      true,
    );
    blockedSmuggler.smuggler = 1;
    await page.evaluate(
      (s) => host.emit("state", s),
      E.stripSecret(blockedSmuggler, 0),
    );
    assert.equal(
      await page.locator('[data-role-id="smuggler"]').isEnabled(),
      true,
    );
    await page.evaluate(
      (s) => host.emit("state", s),
      E.stripSecret(original, 0),
    );
    const idleSlot = await page
      .locator("span.worker-slot")
      .first()
      .boundingBox();
    assert.equal(idleSlot.width, 32);
    assert.equal(idleSlot.height, 32);
    await page.locator('.offer[data-plantation-info="quarry"]').click();
    assert.match(await page.locator(".modal-body").innerText(), /carrière/i);
    assert.equal(await page.evaluate(() => played.length), 0);
    await page.keyboard.press("Escape");
    assert.deepEqual(await page.locator(".round-order").allTextContents(), [
      "1",
      "2",
      "3",
    ]);
    await page.evaluate(
      (s) => host.emit("state", { ...s, governor: 1 }),
      E.stripSecret(original, 0),
    );
    assert.deepEqual(await page.locator(".round-order").allTextContents(), [
      "3",
      "1",
      "2",
    ]);
    await page.evaluate(
      (s) => host.emit("state", s),
      E.stripSecret(original, 0),
    );
    const thumbnail = await page.evaluate(
      () =>
        new Promise((resolve) => {
          host.on("thumbnail:ready", resolve);
          host.emit("thumbnail:render", { width: 600, height: 400 });
        }),
    );
    assert.equal(thumbnail.supported, true);
    const portBounds = await page.locator(".port").boundingBox();
    for (const key of ["x", "y", "width", "height"])
      assert.ok(
        Math.abs(thumbnail.bounds[key] - portBounds[key]) < 1,
        "thumbnail captures only the harbour",
      );
    await page.evaluate(() => scrollTo(0, 0));
    const outer = await page.locator(".pr-game").boundingBox();
    assert.equal(outer.x, 0, "no document side margin");
    assert.equal(
      await page
        .locator("body")
        .evaluate((el) => getComputedStyle(el).marginTop),
      "0px",
    );
    if (width <= 760)
      assert.equal(
        await page
          .locator(".pr-game")
          .evaluate((el) => getComputedStyle(el).paddingLeft),
        "8px",
      );
    if (width <= 760) {
      assert.equal(
        await page.locator(".production-overview").getAttribute("open"),
        null,
      );
      assert.equal(
        await page.locator(".festival-section").getAttribute("open"),
        null,
      );
      await page.locator('[data-section="production"]').click();
    }
    for (const output of [0, 1, 2]) {
      const production = structuredClone(original);
      production.tasks = [{ kind: "produce", p: 0 }];
      production.role = "craftsman";
      production.players[0].buildings = [];
      production.players[0].estates = output
        ? Array.from({ length: output }, () => ({ id: "corn", w: 1, c: 0 }))
        : [{ id: "fruit", w: 1, c: 0 }];
      await page.evaluate(
        (s) => {
          played.length = 0;
          host.emit("state", s);
        },
        E.stripSecret(production, 0),
      );
      const dock = page.locator(".action-dock");
      assert.equal(
        await dock.getByRole("button", { name: "Passer", exact: true }).count(),
        1,
      );
      const produce = dock.getByRole("button", { name: /Produire/ });
      assert.equal(await produce.count(), output ? 1 : 0);
      if (!output) {
        await dock.getByRole("button", { name: "Passer", exact: true }).click();
        assert.deepEqual(await page.evaluate(() => played), [{ type: "pass" }]);
      } else {
        await produce.click();
        assert.equal(await page.locator(".cargo-form").count(), 0);
        assert.equal(await page.evaluate(() => played[0].goods.corn), output);
        if (output === 2) {
          await page.evaluate(
            (s) => {
              played.length = 0;
              host.emit("state", s);
            },
            E.stripSecret(production, 0),
          );
          await dock.locator("[data-custom-production]").click();
          assert.equal(await page.locator(".cargo-form").count(), 1);
          await page.locator('.cargo-form input[name="corn"]').fill("1");
          await page.locator(".cargo-form [data-cargo-confirm]").click();
          assert.equal(await page.evaluate(() => played[0].goods.corn), 1);
        }
      }
      await page.evaluate(
        (s) => host.emit("state", s),
        E.stripSecret(original, 0),
      );
    }
    await page.evaluate(() => {
      played.length = 0;
    });
    for (const first of ["w", "c"]) {
      const allocation = E.stripSecret(original, 0);
      allocation.historyLength += first === "w" ? 100 : 101;
      allocation.roleHistoryStart = allocation.historyLength;
      allocation.tasks = [{ kind: "assign", p: 0 }];
      allocation.players[0].reserve = { w: 1, c: 1 };
      allocation.players[0].estates = ["corn", "fruit", "sugar"].map((id) => ({
        id,
        w: 0,
        c: 0,
      }));
      allocation.players[0].buildings = [];
      await page.evaluate((s) => host.emit("state", s), allocation);
      await page.locator(".action-dock [data-actions]").click();
      await page.locator(`.pr-modal [data-tool="${first}"]`).click();
      await page.locator('.pr-modal [data-slot="e0:0"]').click();
      const other = first === "w" ? "c" : "w";
      assert.equal(
        await page
          .locator(`.pr-modal [data-tool="${other}"]`)
          .getAttribute("aria-pressed"),
        "true",
      );
      assert.equal(
        await page.locator('.pr-modal [data-slot="e1:0"]').isEnabled(),
        true,
      );
      await page.locator('.pr-modal [data-slot="e1:0"]').click();
      assert.equal(
        await page.locator(`.pr-modal [data-slot="e1:0"].${other}`).count(),
        1,
      );
      assert.equal(
        await page.locator('.pr-modal [data-slot="e2:0"]').isEnabled(),
        false,
      );
      await page.locator('.pr-modal [data-slot="e0:0"]').click();
      assert.equal(
        await page
          .locator(`.pr-modal [data-tool="${first}"]`)
          .getAttribute("aria-pressed"),
        "true",
      );
      assert.equal(
        await page.locator('.pr-modal [data-slot="e2:0"]').isEnabled(),
        true,
      );
      await page.keyboard.press("Escape");
    }
    const resourceCards = structuredClone(original);
    resourceCards.players[0].goods.corn = 2;
    resourceCards.players[0].reserve = { w: 2, c: 1 };
    resourceCards.players[1].goods.sugar = 3;
    resourceCards.players[1].goods.coffee = 1;
    resourceCards.players[1].coins = 7;
    resourceCards.players[1].reserve = { w: 3, c: 2 };
    resourceCards.players[1].estates = [
      { id: "fruit", w: 1, c: 0 },
      { id: "tobacco", w: 0, c: 0 },
    ];
    resourceCards.players[1].buildings = [{ id: "smallFruit", w: 1, c: 0 }];
    await page.evaluate(
      (s) => host.emit("state", s),
      E.stripSecret(resourceCards, 0),
    );
    assert.deepEqual(
      await page
        .locator('.player-strip [data-player="0"] .player-card-reserve .metric')
        .allTextContents(),
      ["2", "1"],
      "unassigned workers and citizens are visible separately from goods",
    );
    assert.equal(
      await page
        .locator('.player-strip [data-player="0"] .player-card-goods .metric')
        .innerText(),
      "2",
    );
    if (width >= 768) {
      const reserveBox = await page
        .locator('.player-strip [data-player="0"] .player-card-reserve')
        .boundingBox();
      const goodsBox = await page
        .locator('.player-strip [data-player="0"] .player-card-goods')
        .boundingBox();
      assert.equal(reserveBox.y, goodsBox.y, "reserve shares the stock row");
    }
    assert.deepEqual(
      await page
        .locator('.player-strip [data-player="1"] .player-card-goods .metric')
        .allTextContents(),
      ["3", "1"],
    );
    assert.equal(
      await page
        .locator('.player-strip [data-player="2"] .player-card-goods')
        .count(),
      0,
    );
    // Inspect another board without returning to the top player strip.
    const boardTabs = page.locator(".board-player-tabs");
    const boardTab = (seat) =>
      boardTabs.locator(`button[data-board-player="${seat}"]`);
    if (width <= 760) {
      assert.equal(await boardTabs.getAttribute("role"), "group");
      assert.equal(await boardTabs.getAttribute("aria-label"), "Joueurs");
      assert.equal(await boardTabs.getByRole("button").count(), 3);
      assert.deepEqual(
        await boardTabs.locator("button").evaluateAll((buttons) =>
          buttons.map((button) => ({
            name: button.querySelector(":scope > span:last-child").textContent,
            title: button.title,
            pressed: button.getAttribute("aria-pressed"),
            markers: button.querySelectorAll(".player-marker").length,
          })),
        ),
        resourceCards.players.map((p, seat) => ({
          name: p.name,
          title: p.name,
          pressed: String(seat === 0),
          markers: 1,
        })),
      );
    } else {
      assert.equal(await boardTabs.count(), 0);
      assert.equal(await page.locator(".board-player-resources").count(), 0);
      assert.equal(await page.locator(".board-player-goods").count(), 0);
      assert.equal(
        await page.locator(".player-board > header > h2").innerText(),
        resourceCards.players[0].name,
      );
      assert.equal(
        await page
          .locator(".player-board > header > h2 .player-marker")
          .count(),
        1,
      );
    }
    assert.equal(
      await page.locator(".player-board").getAttribute("aria-label"),
      resourceCards.players[0].name,
    );
    await page.evaluate(() => {
      const board = document.querySelector(".player-board");
      scrollTo(0, scrollY + board.getBoundingClientRect().top - 100);
    });
    const beforeSwitch = await page.evaluate(() => scrollY);
    const beforeInspect = await page.evaluate(() => played.length);
    if (width <= 760) {
      await boardTab(1).click();
      assert.equal(await boardTab(1).getAttribute("aria-pressed"), "true");
      assert.equal(await boardTab(0).getAttribute("aria-pressed"), "false");
    } else {
      await page
        .locator('.player-strip [data-player="1"] .player-name')
        .click();
      assert.equal(
        await page.locator(".player-board > header > h2").innerText(),
        resourceCards.players[1].name,
      );
    }
    assert.equal(
      await page.locator(".player-board").getAttribute("aria-label"),
      resourceCards.players[1].name,
    );
    assert.ok(
      Math.abs((await page.evaluate(() => scrollY)) - beforeSwitch) < 2,
      "switching at the board preserves scrolling position",
    );
    assert.equal(await page.locator('[data-player="1"].selected').count(), 1);
    if (width <= 760) {
      assert.deepEqual(
        await page
          .locator(".board-player-resources > .metric")
          .allTextContents(),
        ["7", "3", "2"],
        "board resources belong to the selected player",
      );
      assert.deepEqual(
        await page.locator(".board-player-goods .metric").allTextContents(),
        ["0", "0", "3", "0", "1"],
        "all stock types are visible, including zeroes",
      );
      assert.equal(
        await page.locator(".board-player-resources .score-hidden").count(),
        1,
      );
      assert.equal(
        await page.locator(".board-player-resources [data-score]").count(),
        0,
      );
    }
    assert.equal(
      await page.locator('.player-board [data-building="smallFruit"]').count(),
      1,
    );
    assert.equal(
      await page.locator(".player-board .estate.tobacco").count(),
      1,
    );
    if (width <= 760) {
      assert.equal(
        await boardTab(1).evaluate((el) => el === document.activeElement),
        true,
      );
      assert.ok(
        (await page.locator(".player-summary").innerText()).includes(
          resourceCards.players[0].name,
        ),
      );
      await page.screenshot({
        path: `.local/qa/${width}-board-player-switcher.png`,
      });
    }
    // Live updates must not reset the board under inspection.
    resourceCards.players[1].goods.coffee = 2;
    await page.evaluate(
      (s) => host.emit("state", s),
      E.stripSecret(resourceCards, 0),
    );
    if (width <= 760) {
      assert.equal(await boardTab(1).getAttribute("aria-pressed"), "true");
      assert.deepEqual(
        await page.locator(".board-player-goods .metric").allTextContents(),
        ["0", "0", "3", "0", "2"],
      );
    } else {
      assert.equal(
        await page.locator(".player-board > header > h2").innerText(),
        resourceCards.players[1].name,
      );
      assert.equal(
        await page
          .locator('.player-strip [data-player="1"] .player-card-goods .metric')
          .last()
          .innerText(),
        "2",
      );
    }
    assert.ok(
      Math.abs((await page.evaluate(() => scrollY)) - beforeSwitch) < 2,
      "live updates preserve scrolling position",
    );
    // These are ordinary toggle buttons: Tab moves focus, Enter selects a board.
    if (width <= 760) {
      await boardTab(1).focus();
      await page.keyboard.press("Tab");
      assert.equal(
        await boardTab(2).evaluate((el) => el === document.activeElement),
        true,
      );
      assert.equal(await boardTab(1).getAttribute("aria-pressed"), "true");
      await page.keyboard.press("Enter");
      assert.equal(await boardTab(2).getAttribute("aria-pressed"), "true");
      assert.equal(await boardTabs.locator('[aria-pressed="true"]').count(), 1);
      assert.ok(
        Math.abs((await page.evaluate(() => scrollY)) - beforeSwitch) < 2,
        "keyboard board switching preserves scrolling position",
      );
      // Crossing the breakpoint keeps the inspected player and restores its tab.
      await page.setViewportSize({ width: 760, height: 844 });
      assert.equal(await boardTab(2).getAttribute("aria-pressed"), "true");
      await page.setViewportSize({ width: 761, height: 844 });
      assert.equal(await boardTabs.count(), 0);
      assert.equal(await page.locator(".board-player-resources").count(), 0);
      assert.equal(
        await page.locator(".player-board > header > h2").innerText(),
        resourceCards.players[2].name,
      );
      await page.setViewportSize({ width: 760, height: 844 });
      assert.equal(await boardTab(2).getAttribute("aria-pressed"), "true");
      await page.setViewportSize({ width, height: 844 });
      assert.equal(await boardTab(2).getAttribute("aria-pressed"), "true");
      await boardTab(0).click();
      assert.equal(await page.evaluate(() => played.length), beforeInspect);
      assert.equal(
        await page.locator('.board-player-resources [data-score="0"]').count(),
        1,
      );
      assert.deepEqual(
        await page.locator(".board-player-goods .metric").allTextContents(),
        ["2", "0", "0", "0", "0"],
      );
    } else {
      await page
        .locator('.player-strip [data-player="0"] .player-name')
        .click();
      assert.equal(
        await page.locator(".player-board").getAttribute("aria-label"),
        resourceCards.players[0].name,
      );
      assert.equal(
        await page.locator(".player-board > header > h2").innerText(),
        resourceCards.players[0].name,
      );
      assert.equal(await page.evaluate(() => played.length), beforeInspect);
    }
    const scoreState = structuredClone(resourceCards);
    scoreState.players[0].vp = 4;
    scoreState.players[0].buildings = [{ id: "smallSugar", w: 0, c: 0 }];
    scoreState.events.push({
      type: "ship",
      p: 0,
      round: 1,
      goods: { corn: 3 },
      vp: 4,
    });
    await page.evaluate(
      (s) => host.emit("state", s),
      E.stripSecret(scoreState, 0),
    );
    assert.equal(
      await page.locator('.player-strip [data-score="1"]').count(),
      0,
    );
    await page.locator('[data-player="1"] .player-name').click();
    if (width <= 760) {
      assert.equal(
        await boardTab(1).getAttribute("aria-pressed"),
        "true",
        "top strip also updates the board tabs",
      );
    } else {
      assert.equal(
        await page.locator(".player-board > header > h2").innerText(),
        scoreState.players[1].name,
        "top strip switches the desktop board",
      );
      assert.equal(await boardTabs.count(), 0);
      assert.equal(await page.locator(".board-player-resources").count(), 0);
    }
    await page.locator('.player-strip [data-score="0"]').press("Enter");
    assert.equal(await page.locator(".score-detail").count(), 1);
    assert.match(
      await page.locator(".score-detail").innerText(),
      /Marchandises expédiées/,
    );
    assert.match(
      await page.locator(".score-detail").innerText(),
      /Bonus d’expédition/,
    );
    assert.match(
      await page.locator(".score-detail").innerText(),
      /Petite sucrerie/,
    );
    assert.equal(
      await page.locator('[data-player="1"].selected').count(),
      1,
      "opening VP details does not switch boards",
    );
    assert.deepEqual(await page.evaluate(() => played), []);
    const total = E.scoreBreakdown(scoreState, 0).total;
    assert.equal(
      await page
        .locator(".score-total .score-value")
        .getAttribute("aria-label"),
      `${total} Points de victoire`,
    );
    await page.locator(".score-history summary").click();
    scoreState.players[0].vp++;
    scoreState.events.push({
      type: "produce",
      p: 0,
      round: 2,
      goods: {},
      vp: 1,
    });
    await page.evaluate(
      (s) => host.emit("state", s),
      E.stripSecret(scoreState, 0),
    );
    assert.match(await page.locator(".score-detail").innerText(), /Chapelle/);
    assert.equal(await page.locator(".score-history").getAttribute("open"), "");
    assert.equal(
      await page
        .locator(".pr-modal")
        .evaluate((el) => el.scrollWidth > el.clientWidth),
      false,
    );
    await page.screenshot({ path: `.local/qa/${width}-score-detail.png` });
    await page.keyboard.press("Escape");
    await page.locator('[data-player="0"] .player-name').click();
    await page.evaluate(
      (s) => host.emit("state", s),
      E.stripSecret(original, 0),
    );
    await page.evaluate(() =>
      host.emit("preferences", {
        locale: "fr",
        colorBlind: true,
        bgs: {
          players: [],
          playerColors: [],
          playerSymbols: ["star", "hexagon", "cross"],
        },
      }),
    );
    const firstMarker = page.locator(".player-marker-shaped svg path").first();
    assert.equal(await firstMarker.getAttribute("d"), PLAYER_SYMBOLS.star.path);
    await page.evaluate(() =>
      host.emit("preferences", {
        locale: "fr",
        colorBlind: true,
        bgs: {
          players: [],
          playerColors: [],
          playerSymbols: ["diamond", "hexagon", "cross"],
        },
      }),
    );
    assert.equal(
      await firstMarker.getAttribute("d"),
      PLAYER_SYMBOLS.diamond.path,
    );
    await page.evaluate(() =>
      host.emit("preferences", { locale: "fr", colorBlind: false }),
    );
    assert.equal(await page.locator(".player-marker-shaped").count(), 0);
    const overflow = () =>
      page.evaluate(
        () => document.documentElement.scrollWidth > innerWidth + 1,
      );
    assert.equal(await overflow(), false, `No page overflow at ${width}`);
    await page.locator(".action-dock [data-actions]").click();
    assert.ok((await page.locator(".role-picker .role").count()) > 0);
    assert.ok((await page.locator(".role-choice-warning").count()) > 0);
    assert.equal(
      await page.locator(".recruitment-shares > span").count(),
      original.players.length,
    );
    assert.equal(
      await page.locator('.role-picker [data-role-id="recruiter"]').innerHTML(),
      await page
        .locator('.shared-board [data-role-id="recruiter"]')
        .innerHTML(),
      "role picker reuses board role cards",
    );
    assert.equal(await overflow(), false);
    await page.screenshot({ path: `.local/qa/${width}-role-picker.png` });
    await page.keyboard.press("Escape");
    // Recruiter opens its normal action flow without an extra confirmation.
    await page.locator('.shared-board [data-role-id="recruiter"]').click();
    assert.deepEqual(await page.evaluate(() => played), [
      { type: "role", id: "recruiter" },
    ]);
    assert.equal(await page.locator("[data-confirm-role]").count(), 0);
    await page.evaluate(
      (s) => {
        played = [];
        host.emit("state", s);
      },
      E.stripSecret(original, 0),
    );
    // Adventurer resolves immediately, so only commit it from the action bar.
    let adventurerState = E.init(
      4,
      RELEASE.expansions,
      RELEASE.options,
      "adventurer-confirm",
    );
    while (adventurerState.tasks[0].kind === "draft")
      adventurerState = E.moveAI(adventurerState);
    await page.evaluate(
      (s) => host.emit("state", s),
      E.stripSecret(adventurerState, 0),
    );
    await page.locator('[data-role-id="adventurer"]').click();
    assert.deepEqual(await page.evaluate(() => played), []);
    assert.equal(await page.locator("dialog[open]").count(), 0);
    await page.locator("[data-cancel-role]").click();
    assert.deepEqual(await page.evaluate(() => played), []);
    await page.locator('[data-role-id="adventurer"]').click();
    await page.locator(".action-dock [data-confirm-role]").click();
    assert.deepEqual(await page.evaluate(() => played), [
      { type: "role", id: "adventurer" },
    ]);
    await page.evaluate(
      (s) => {
        played = [];
        host.emit("state", s);
      },
      E.stripSecret(original, 0),
    );
    const craftsman = page.locator('[data-role-id="craftsman"]');
    assert.equal(await craftsman.locator(".role-warning").count(), 1);
    await craftsman.click();
    assert.equal(
      await page.locator(".action-dock [data-confirm-role]").count(),
      1,
    );
    assert.equal(await page.locator("dialog[open]").count(), 0);
    assert.deepEqual(await page.evaluate(() => played), []);
    await page.locator("[data-cancel-role]").click();
    assert.deepEqual(await page.evaluate(() => played), []);
    await craftsman.click();
    // A newer game state invalidates an open warning; it must not send a stale choice.
    await page.evaluate(
      (s) => host.emit("state", s),
      E.stripSecret(E.move(original, { type: "role", id: "planter" }, 0), 0),
    );
    assert.equal(await page.locator("dialog[open]").count(), 0);
    await page.evaluate(
      (s) => host.emit("state", s),
      E.stripSecret(original, 0),
    );
    await craftsman.click();
    await page.locator("[data-confirm-role]").click();
    assert.deepEqual(await page.evaluate(() => played), [
      { type: "role", id: "craftsman" },
    ]);
    await page.evaluate(
      (s) => host.emit("state", s),
      E.stripSecret(original, 0),
    );
    await page.locator('[data-panel="rules"]').click();
    assert.equal(await page.locator("dialog[open]").count(), 1);
    await page.keyboard.press("Escape");
    await page.locator('[data-panel="journal"]').click();
    await page.keyboard.press("Escape");
    const m = { type: "role", id: "recruiter" };
    await page.locator(".action-dock [data-actions]").click();
    await page
      .locator(
        `.pr-modal [data-move="${encodeURIComponent(JSON.stringify(m))}"]`,
      )
      .click();
    assert.deepEqual(await page.evaluate(() => played.at(-1)), m);
    let s = E.move(original, m, 0);
    while (s.tasks[0].kind !== "recruit") s = E.moveAI(s);
    await page.evaluate((s) => host.emit("state", s), E.stripSecret(s, 0));
    await page.evaluate(() => scrollTo(0, 0));
    assert.equal(
      await page
        .locator('.role[aria-current="step"]')
        .getAttribute("data-role-id"),
      "recruiter",
    );
    assert.match(await page.locator(".role.current").innerText(), /En cours/);
    const betweenRoles = structuredClone(s);
    betweenRoles.tasks = [{ kind: "role", p: 1 }];
    await page.evaluate(
      (s) => host.emit("state", s),
      E.stripSecret(betweenRoles, 0),
    );
    assert.equal(
      await page.locator('.role[aria-current="step"]').count(),
      0,
      "last role is not marked current during the next role choice",
    );
    await page.evaluate((s) => host.emit("state", s), E.stripSecret(s, 0));
    const recruitButtons = page.locator(
      ".action-dock [data-move]:not(.dock-undo)",
    );
    assert.equal(await recruitButtons.count(), 2);
    for (const button of await recruitButtons.all()) {
      const bounds = await button.boundingBox();
      assert.ok(bounds.y >= 0 && bounds.y + bounds.height <= 845);
      assert.ok(bounds.x >= 0 && bounds.x + bounds.width <= width);
    }
    await page.screenshot({ path: `.local/qa/${width}-recruitment-dock.png` });
    await page.locator('.action-dock button[aria-label$="Citoyens"]').click();
    assert.deepEqual(await page.evaluate(() => played.at(-1)), {
      type: "recruit",
      kind: "c",
    });
    assert.equal(
      await page.evaluate(() => scrollY),
      0,
      "recruit from the dock without page scrolling",
    );
    s = E.move(s, { type: "recruit", kind: "c" }, 0);
    while (s.tasks[0].kind !== "assign") s = E.moveAI(s);
    s.tasks[0].p = 0;
    s.players[0].estates = [
      { id: "corn", w: 0, c: 0 },
      { id: "fruit", w: 0, c: 0 },
    ];
    s.players[0].buildings = [];
    s.players[0].reserve = { w: 1, c: 0 };
    await page.evaluate((s) => host.emit("state", s), E.stripSecret(s, 0));
    await page.locator("[data-confirm-assign]").waitFor({ state: "visible" });
    const activeSlot = await page.locator("[data-slot]").first().boundingBox();
    assert.equal(
      activeSlot.width,
      idleSlot.width,
      "placement keeps slot width",
    );
    assert.equal(
      activeSlot.height,
      idleSlot.height,
      "placement keeps slot height",
    );
    const reserveCount = page.locator(
      '.player-strip [data-player="0"] .player-card-reserve .metric',
    );
    assert.equal(await reserveCount.innerText(), "1");
    assert.equal(
      await page.locator("[data-slot].w").count(),
      0,
      "new workers are not preassigned",
    );
    assert.equal(
      await page.locator("[data-confirm-assign]").isEnabled(),
      false,
    );
    await page.locator('[data-slot="e0:0"]').click();
    assert.equal(
      await reserveCount.innerText(),
      "0",
      "the card follows the draft allocation",
    );
    if (width <= 760)
      assert.equal(
        await page
          .locator('.board-player-resources > .metric[title^="Ouvriers"]')
          .innerText(),
        "0",
      );
    const movesBeforeBoardSwitch = await page.evaluate(() => played.length);
    if (width <= 760) await boardTab(1).click();
    else
      await page
        .locator('.player-strip [data-player="1"] .player-name')
        .click();
    assert.equal(
      await page.locator(".player-board [data-slot]").count(),
      0,
      "opponent slots stay read-only",
    );
    if (width <= 760) await boardTab(0).click();
    else
      await page
        .locator('.player-strip [data-player="0"] .player-name')
        .click();
    assert.equal(
      await page.locator('[data-slot="e0:0"].w').count(),
      1,
      "inspection preserves unfinished placement",
    );
    assert.equal(
      await page.evaluate(() => played.length),
      movesBeforeBoardSwitch,
    );
    assert.equal(
      await page
        .locator('[data-production-good="corn"] .production-output')
        .innerText(),
      "1",
      "preview includes an assigned corn worker before confirmation",
    );
    assert.equal(await page.locator('[data-slot="e1:0"]').isEnabled(), false);
    assert.equal(await page.locator('[data-slot="e1:0"]').innerText(), "·");
    await page.locator('[data-slot="e0:0"]').click();
    assert.equal(
      await reserveCount.innerText(),
      "1",
      "removing a worker returns it to the displayed reserve",
    );
    assert.equal(
      await page
        .locator('[data-production-good="corn"] .production-output')
        .innerText(),
      "0",
      "removing the worker updates production immediately",
    );
    assert.equal(await page.locator('[data-slot="e1:0"]').isEnabled(), true);
    await page.locator('[data-slot="e1:0"]').click();
    assert.equal(
      await page
        .locator('[data-production-good="fruit"] .production-output')
        .innerText(),
      "0",
    );
    assert.match(
      await page
        .locator('[data-production-good="fruit"] .production-status')
        .innerText(),
      /Construisez le bâtiment/,
      "fruit still needs a production building",
    );
    const beforeToggle = await page.evaluate(() => played.length);
    assert.equal(await page.locator("[data-production-help]").count(), 0);
    for (let toggle = 0; toggle < 2; toggle++) {
      const caret = await page.locator(".production-toggle").boundingBox();
      const heading = await page
        .locator(".production-overview h3")
        .boundingBox();
      assert.equal(caret.height, 40);
      assert.ok(
        Math.abs(caret.y + caret.height / 2 - heading.y - heading.height / 2) <
          1,
      );
      await page.locator('[data-section="production"]').click();
    }
    assert.equal(await page.evaluate(() => played.length), beforeToggle);
    assert.equal(await page.locator('[data-slot="e0:0"]').isEnabled(), false);
    // The dock opens the spatial editor without scrolling through objectives.
    await page.evaluate(() => scrollTo(0, 0));
    await page.locator(".action-dock [data-actions]").click();
    assert.equal(
      await page.locator(".placement-editor .achievements").count(),
      0,
    );
    assert.equal(
      await page.locator('.pr-modal [data-slot="e1:0"].w').count(),
      1,
    );
    await page.locator('.pr-modal [data-slot="e1:0"]').click();
    assert.equal(
      await page.locator(".pr-modal [data-confirm-assign]").isEnabled(),
      false,
    );
    await page.locator('.pr-modal [data-slot="e0:0"]').click();
    assert.equal(
      await page.locator(".pr-modal [data-confirm-assign]").isEnabled(),
      true,
    );
    await page.screenshot({ path: `.local/qa/${width}-placement-dialog.png` });
    await page.keyboard.press("Escape");
    assert.equal(await page.evaluate(() => scrollY), 0);
    await page.locator(".action-dock [data-actions]").click();
    assert.equal(
      await page.locator('.pr-modal [data-slot="e0:0"].w').count(),
      1,
      "draft survives closing the editor",
    );
    const placedWorkers = await page
      .locator(".player-board .worker-slot")
      .evaluateAll((slots) => slots.map((slot) => slot.className));
    await page.locator(".pr-modal [data-confirm-assign]").click();
    assert.deepEqual(
      await page
        .locator(".player-board .worker-slot")
        .evaluateAll((slots) => slots.map((slot) => slot.className)),
      placedWorkers,
      "submitted workers stay visible while awaiting the platform",
    );
    await page.evaluate(() => host.emit("move:result", { ok: true }));
    assert.deepEqual(
      await page
        .locator(".player-board .worker-slot")
        .evaluateAll((slots) => slots.map((slot) => slot.className)),
      placedWorkers,
      "acknowledgement does not revert the placement",
    );
    const allocation = await page.evaluate(() => played.at(-1));
    assert.equal(allocation.type, "assign");
    s = E.move(s, allocation, 0);
    await page.evaluate((s) => host.emit("state", s), E.stripSecret(s, 0));
    await page.screenshot({
      path: `.local/qa/${width}-board.png`,
      fullPage: true,
    });
    const buildingChoice = E.move(original, { type: "role", id: "builder" }, 0);
    await page.evaluate(
      (s) => host.emit("state", s),
      E.stripSecret(buildingChoice, 0),
    );
    if (width <= 760) {
      assert.equal(
        await page.locator(".board-layout > .building-market").isVisible(),
        false,
        "Builder does not replace the mobile board with an inline market",
      );
      assert.equal(
        await page.locator(".player-board").isVisible(),
        true,
        "Builder preserves the player board and its tabs",
      );
      assert.equal(await page.locator(".board-player-tabs").count(), 1);
      assert.equal(
        await page.locator(".action-dock [data-market]").isVisible(),
        true,
      );
      await page.locator(".player-board").scrollIntoViewIfNeeded();
      const beforeMarketScroll = await page.evaluate(() => scrollY);
      await page.locator(".action-dock [data-market]").click();
      assert.equal(await page.locator(".pr-modal").isVisible(), true);
      assert.equal(
        await page.locator(".pr-modal .building-market").isVisible(),
        true,
      );
      await page.keyboard.press("Escape");
      assert.equal(await page.locator(".pr-modal").isVisible(), false);
      assert.ok(
        Math.abs((await page.evaluate(() => scrollY)) - beforeMarketScroll) < 2,
        "closing the market restores the mobile board scroll position",
      );
      assert.equal(await page.locator(".board-player-tabs").count(), 1);
    }
    const passBounds = await page.locator(".dock-pass").boundingBox();
    assert.ok(
      Math.abs(
        width - passBounds.x - passBounds.width - (width <= 760 ? 9 : 16),
      ) < 1,
      "dock buttons align to the viewport edge",
    );
    await page.locator(".action-dock [data-market]").click();
    const productionCard = page.locator(
      '.pr-modal .bcard[data-building="smallFruit"]',
    );
    assert.equal(await productionCard.locator(".staffed-icon").count(), 2);
    assert.match(await productionCard.innerText(), /PRODUCTION/i);
    assert.equal(await overflow(), false, `Building choice at ${width}`);
    await page.screenshot({ path: `.local/qa/${width}-market.png` });
    await productionCard.click();
    assert.match(
      await page.locator(".modal-body").innerText(),
      /Produire une marchandise nécessite deux ouvriers/,
    );
    await page.keyboard.press("Escape");
    assert.equal(
      await productionCard.isVisible(),
      true,
      "closing details returns to the market",
    );
    const lastBuilding = page.locator(".pr-modal .bcard").last();
    await lastBuilding.scrollIntoViewIfNeeded();
    const marketScroll = await page
      .locator(".modal-body")
      .evaluate((el) => el.scrollTop);
    const lastBuildingId = await lastBuilding.getAttribute("data-building");
    await lastBuilding.click();
    await page.locator(".pr-modal > header [data-close]").click();
    assert.equal(
      await page.locator(".modal-body").evaluate((el) => el.scrollTop),
      marketScroll,
      "market scroll survives detail close",
    );
    assert.equal(
      await page.evaluate(() => document.activeElement.dataset.building),
      lastBuildingId,
    );
    await page.keyboard.press("Escape");
    assert.equal(
      await page.locator(".pr-modal").isVisible(),
      false,
      "closing the market returns to the board",
    );
    const ownedView = E.stripSecret(buildingChoice, 0);
    const ownedMove = ownedView.legal.find((m) => m.type === "build");
    ownedView.players[0].buildings.push({ id: ownedMove.id, w: 0, c: 0 });
    ownedView.legal = ownedView.legal.filter(
      (m) => m.type !== "build" || m.id !== ownedMove.id,
    );
    await page.evaluate((s) => host.emit("state", s), ownedView);
    await page.locator(".action-dock [data-market]").click();
    const ownedCard = page.locator(
      `.pr-modal [data-building="${ownedMove.id}"]`,
    );
    assert.match(await ownedCard.getAttribute("class"), /unavailable/);
    await ownedCard.click();
    assert.equal(await page.locator(".pr-modal [data-move]").count(), 0);
    await page.keyboard.press("Escape");
    await page.keyboard.press("Escape");
    await page.evaluate(
      (s) => host.emit("state", s),
      E.stripSecret(buildingChoice, 0),
    );
    await page.locator(".action-dock [data-market]").click();
    const buyMove = E.stripSecret(buildingChoice, 0).legal.find(
      (m) => m.type === "build",
    );
    const moveCount = await page.evaluate(() => played.length);
    await page.locator(`.pr-modal [data-building="${buyMove.id}"]`).click();
    assert.equal(
      await page.evaluate(() => played.length),
      moveCount,
      "inspecting a building does not buy it",
    );
    await page
      .locator(
        `.pr-modal [data-move="${encodeURIComponent(JSON.stringify(buyMove))}"]`,
      )
      .click();
    assert.deepEqual(
      await page.evaluate(() => played.at(-1)),
      buyMove,
      "buy from the building details",
    );
    const planting = E.move(original, { type: "role", id: "planter" }, 0);
    const plantingView = E.stripSecret(planting, 0);
    await page.evaluate((s) => host.emit("state", s), plantingView);
    await page.evaluate(() => scrollTo(0, 0));
    assert.equal(
      await page.locator(".dock-controls button").last().getAttribute("class"),
      "move quiet dock-pass",
    );
    await page.locator(".action-dock [data-actions]").click();
    const plantMove = plantingView.legal.find((m) => m.type === "plant");
    await page
      .locator(
        `.pr-modal [data-move="${encodeURIComponent(JSON.stringify(plantMove))}"]`,
      )
      .click();
    assert.deepEqual(await page.evaluate(() => played.at(-1)), plantMove);
    assert.equal(await page.evaluate(() => scrollY), 0);
    await page.locator(".action-dock [data-actions]").click();
    await page.evaluate(
      (s) => host.emit("state", s),
      E.stripSecret(original, 0),
    );
    assert.equal(
      await page.locator("dialog[open]").count(),
      0,
      "a new phase closes stale action choices",
    );
    const storage = structuredClone(original);
    storage.tasks = [{ kind: "store", p: 0 }];
    storage.role = "captain";
    storage.players[0].buildings = [];
    storage.players[0].goods = {
      corn: 2,
      fruit: 1,
      sugar: 0,
      tobacco: 0,
      coffee: 0,
    };
    await page.evaluate(
      (s) => host.emit("state", s),
      E.stripSecret(storage, 0),
    );
    await page.locator(".action-dock [data-actions]").click();
    await page
      .locator('.pr-modal [data-qty="corn:1"]')
      .click({ clickCount: 2 });
    assert.equal(
      await page.locator(".pr-modal [data-confirm-store]").isEnabled(),
      false,
    );
    await page
      .locator('.pr-modal [data-qty="corn:-1"]')
      .click({ clickCount: 2 });
    await page.locator('.pr-modal [data-qty="fruit:1"]').click();
    assert.equal(
      await page.locator(".pr-modal [data-confirm-store]").isEnabled(),
      true,
    );
    assert.equal(await overflow(), false, `Storage editor at ${width}`);
    await page.locator(".pr-modal [data-confirm-store]").click();
    assert.deepEqual(await page.evaluate(() => played.at(-1).goods), {
      corn: 0,
      fruit: 1,
      sugar: 0,
      tobacco: 0,
      coffee: 0,
    });
    await page.evaluate((s) => host.emit("state", s), E.stripSecret(s, 0));
    // Identical state notifications preserve the SVG/board nodes instead of redrawing them.
    await page.evaluate(
      (s) => {
        window.shipNode = document.querySelector(".ship-art");
        host.emit("state", s);
      },
      E.stripSecret(s, 0),
    );
    assert.ok(
      await page.evaluate(
        () => shipNode === document.querySelector(".ship-art"),
      ),
    );
    // Journal and final scoring remain scrollable even on the smallest viewport.
    await page.evaluate((s) => host.emit("state", s), full);
    for (let i = 0; i < full.players.length; i++) {
      const counter = page.locator(`.player-strip [data-score="${i}"]`);
      assert.ok(
        (await counter.getAttribute("aria-label")).endsWith(
          `: ${E.scoreBreakdown(full, i).total}`,
        ),
      );
    }
    await page.locator('[data-panel="journal"]').click();
    const log = page.locator(".pr-modal .modal-body");
    await log.evaluate((el) => (el.scrollTop = 0));
    await log.hover();
    await page.mouse.wheel(0, 520);
    await page.waitForTimeout(120);
    assert.ok((await log.evaluate((el) => el.scrollTop)) > 0);
    await page.keyboard.press("Escape");
    await page.locator("[data-scores]").click();
    assert.equal(await overflow(), false);
    assert.ok((await page.locator(".scores article").count()) === 3);
    await page.locator('.scores [data-score="1"]').last().click();
    assert.match(await page.locator(".score-total").innerText(), /Total final/);
    await page.keyboard.press("Escape");
    // Scroll starts on disabled controls without interception.
    await page.evaluate(
      (s) => host.emit("state", s),
      E.stripSecret(original, 0),
    );
    await page.evaluate(() => scrollTo(0, 0));
    await page.waitForTimeout(60);
    assert.equal(
      await page.locator(".player-summary").isVisible(),
      false,
      "summary does not duplicate resources at the top",
    );
    const disabled = page.locator(".offer[data-plantation-info]").first();
    const box = await disabled.boundingBox();
    await page.mouse.move(box.x + 10, box.y + 10);
    await page.mouse.wheel(0, 400);
    await page.waitForTimeout(120);
    assert.ok((await page.evaluate(() => scrollY)) > 0);
    await page.evaluate(() => {
      const inventory = document.querySelector(
        ".player-strip [data-player='0']",
      );
      scrollTo(0, scrollY + inventory.getBoundingClientRect().bottom + 20);
    });
    await page.waitForTimeout(60);
    const summaryBox = await page.locator(".player-summary").boundingBox();
    assert.ok(
      Math.abs(summaryBox.y) < 1,
      "player summary remains at viewport top",
    );
    assert.equal(summaryBox.x, 0, "summary starts at the viewport edge");
    assert.equal(summaryBox.width, width, "summary spans the full viewport");
    assert.ok(summaryBox.height < 80, "player summary stays compact on mobile");
    assert.equal(
      await page
        .locator('.player-summary [aria-label^="Pièces :"]')
        .getAttribute("aria-label"),
      `Pièces : ${original.players[0].coins}`,
    );
    await page.evaluate(() => scrollTo(0, 0));
    await page.waitForTimeout(60);
    assert.equal(
      await page.locator(".player-summary").isVisible(),
      false,
      "summary hides again on return to the top",
    );
    // Chat uses the platform's messages and a scrolling native viewport.
    await page.evaluate(() => {
      window.chatReads = [];
      host.on("chat:read", (m) => chatReads.push(m));
      host.emit("chat:state", {
        enabled: true,
        canSend: true,
        mentions: [],
        readState: { userId: "self", lastReadAt: 0 },
      });
      host.emit(
        "chat:messages",
        Array.from({ length: 70 }, (_, i) => ({
          _id: `${(1700000000 + i).toString(16)}0000000000000000`,
          authorId: "other",
          type: "text",
          author: "Isabel",
          playerIndex: 1,
          text: `Message ${i}: plenty of chat history to scroll.`,
          createdAt: new Date(1700000000000 + i * 1000).toISOString(),
        })),
      );
    });
    await page.waitForTimeout(600);
    assert.deepEqual(
      await page.evaluate(() => chatReads),
      [],
      "closed chat does not mark messages read",
    );
    assert.equal(await page.locator(".chat-unread").innerText(), "70");
    await page.locator('[data-panel="chat"]').click();
    await page.waitForTimeout(100);
    await page.evaluate(() =>
      host.emit("preferences", {
        colorBlind: true,
        bgs: {
          players: [],
          playerColors: ["#112233", "#abcdef"],
          playerSymbols: ["star", "diamond"],
        },
      }),
    );
    const author = page.locator(".pr-chat .chat-author").first();
    assert.equal(
      await author.evaluate((el) => getComputedStyle(el).color),
      "rgb(171, 205, 239)",
    );
    assert.equal(await author.locator(".player-marker").count(), 0);
    const chat = page.locator('.pr-chat [role="log"]');
    assert.ok(await chat.evaluate((el) => el.scrollHeight > el.clientHeight));
    await chat.evaluate((el) => (el.scrollTop = 0));
    await chat.hover();
    await page.mouse.wheel(0, 400);
    await page.waitForTimeout(150);
    assert.ok((await chat.evaluate((el) => el.scrollTop)) > 0);
    const composer = await page.locator(".chat-composer").boundingBox();
    assert.ok(composer.y + composer.height <= 844);
    await page.keyboard.press("Escape");
    await page.waitForTimeout(600);
    await page.evaluate(() => {
      chatReads.length = 0;
      host.emit("chat:messages", [
        {
          _id: "700000000000000000000001",
          type: "text",
          author: "Isabel",
          authorId: "other",
          playerIndex: 1,
          text: "New message while closed",
        },
      ]);
    });
    await page.waitForTimeout(600);
    assert.deepEqual(
      await page.evaluate(() => chatReads),
      [],
      "new messages stay unread while closed",
    );
    assert.equal(await page.locator(".chat-unread").innerText(), "1");
    await page.locator('[data-panel="chat"]').click();
    await page.waitForTimeout(900);
    assert.equal(await page.locator(".chat-unread").isVisible(), false);
    assert.deepEqual(await page.evaluate(() => chatReads), [
      { messageId: "700000000000000000000001" },
    ]);
    await page.keyboard.press("Escape");
    // Achievement selection sends a real legal move; opponents see card backs.
    let solo = hosted.init(1, [], {}, "browser-solo");
    await page.evaluate((s) => host.emit("state", s), E.stripSecret(solo, 0));
    await page.locator(".action-dock [data-actions]").click();
    assert.equal(await page.locator(".achievement-choices button").count(), 6);
    await page.locator(".achievement-choices button").first().click();
    const card = await page.evaluate(() => played.at(-1));
    assert.equal(card.type, "achievementChoose");
    solo = hosted.move(solo, card, 0);
    while (["achievementChoose", "draft"].includes(solo.tasks[0]?.kind))
      solo = hosted.moveAI(solo);
    await page.evaluate((s) => host.emit("state", s), E.stripSecret(solo, 0));
    assert.equal(await page.locator(".achievement-card").count(), 4);
    assert.equal(await overflow(), false, `Achievement layout at ${width}`);
    await page.locator('[data-player="1"]').click();
    assert.equal(await page.locator(".puertoma-board").count(), 1);
    assert.equal(
      await page
        .locator(".puertoma-board")
        .innerText()
        .then((x) => x.includes("Capacité cachée")),
      true,
    );
    assert.equal(await overflow(), false, `Puertoma layout at ${width}`);
    await page.screenshot({
      path: `.local/qa/${width}-puertoma.png`,
      fullPage: true,
    });
    await page.evaluate(
      (s) => host.emit("state", s),
      E.stripSecret(original, 0),
    );
    assert.equal(await page.locator(".achievement-card").count(), 4);
    assert.equal(
      await page
        .locator(".achievements")
        .innerText()
        .then((x) => x.includes("Objectif secret")),
      true,
    );
    await page.locator("[data-production-compare]").click();
    assert.equal(await page.locator(".production-comparison tbody").count(), 3);
    assert.equal(await overflow(), false, `Production comparison at ${width}`);
    await page.screenshot({
      path: `.local/qa/${width}-production-comparison.png`,
    });
    await page.keyboard.press("Escape");
    const chapelProduction = E.move(
      original,
      { type: "role", id: "craftsman" },
      0,
    );
    chapelProduction.tasks = [{ kind: "produce", p: 0 }];
    chapelProduction.role = "craftsman";
    chapelProduction.owner = 0;
    chapelProduction.players[0].estates = [{ id: "corn", w: 1, c: 0 }];
    chapelProduction.players[0].buildings = [{ id: "chapel", w: 0, c: 1 }];
    assert(
      E.legal(chapelProduction, 0).some((m) => m.decline?.includes("chapel")),
    );
    await page.evaluate(
      (s) => {
        host.emit("player", { index: 0 });
        host.emit("preferences", { locale: "en" });
        host.emit("state", s);
      },
      E.stripSecret(chapelProduction, 0),
    );
    assert.equal(await page.locator(".action-dock .produce-action").count(), 1);
    assert.equal(
      await page.locator(".action-dock .production-custom").count(),
      1,
    );
    assert.doesNotMatch(
      await page.locator(".action-dock").innerText(),
      /Without bonus/,
    );
    assert.match(
      await page.locator(".produce-action .action-bonus").getAttribute("title"),
      /Chapel: \+1 Victory points/,
    );
    assert.equal(await overflow(), false, `Production bonus at ${width}`);
    await page.screenshot({ path: `.local/qa/${width}-production-bonus.png` });
    await page.locator(".action-dock .produce-action").click();
    const productionMove = await page.evaluate(() => played.at(-1));
    assert.equal(productionMove.decline, undefined);
    assert.equal(
      E.move(chapelProduction, productionMove, 0).players[0].vp,
      chapelProduction.players[0].vp + 1,
    );
    await page.evaluate(() => host.emit("preferences", { locale: "fr" }));
    let parallel = E.init(3, [], {}, "browser-parallel");
    parallel = E.move(parallel, { type: "role", id: "recruiter" }, 0);
    parallel = E.move(parallel, { type: "recruitBonus" }, 0);
    parallel.players[2].estates.push({ id: "sugar", w: 0, c: 0 });
    await page.evaluate(
      (s) => {
        host.emit("player", { index: 2 });
        host.emit("state", s);
      },
      E.stripSecret(parallel, 2),
    );
    await page.locator(".action-dock [data-actions]").click();
    await page.locator('.pr-modal [data-slot="e1:0"]').click();
    parallel = E.move(
      parallel,
      { type: "assign", ...E.autoAssignment(parallel, 0) },
      0,
    );
    // A concurrent state can also change our presentation or scoring metadata.
    // Neither change affects the workers or slots we are still choosing.
    parallel.players[2].coins++;
    parallel.players[2].name = "Renamed during placement";
    await page.evaluate(
      (s) => host.emit("state", s),
      E.stripSecret(parallel, 2),
    );
    assert.equal(
      await page.locator('.pr-modal [data-slot="e1:0"].w').count(),
      1,
      "another placement preserves our draft and editor",
    );
    await page.evaluate(() => host.emit("player", { index: 2 }));
    assert.equal(
      await page.locator('.pr-modal [data-slot="e1:0"].w').count(),
      1,
      "repeating the same BGS player notification preserves the open draft",
    );
    await page.keyboard.press("Escape");
    await page.screenshot({ path: `.local/qa/${width}-placement-dock.png` });
    if (width <= 760) {
      const bar = await page.locator(".action-dock").boundingBox();
      assert.ok(bar.height < 115, "mobile placement bar stays within two rows");
      await page.locator(".action-dock [data-actions]").click();
    }
    await page
      .locator(
        `${width <= 760 ? ".pr-modal" : ".action-dock"} [data-move="%7B%22type%22%3A%22orderedPlacement%22%7D"]`,
      )
      .click();
    assert.equal(
      await page.evaluate(() => played.at(-1).type),
      "orderedPlacement",
    );
    parallel = E.move(parallel, { type: "orderedPlacement" }, 2);
    await page.evaluate(
      (s) => host.emit("state", s),
      E.stripSecret(parallel, 2),
    );
    assert.equal(
      await page.locator(".action-dock [data-actions]").count(),
      0,
      "ordered request waits for earlier player",
    );
    const bonusPlacement = structuredClone(original);
    bonusPlacement.tasks = [{ kind: "bonusAssign", p: 0, remaining: 2 }];
    bonusPlacement.players[0].reserve.w = 2;
    bonusPlacement.players[0].estates = [
      { id: "fruit", w: 1, c: 0 },
      { id: "coffee", w: 0, c: 0 },
    ];
    bonusPlacement.players[0].buildings = [{ id: "canal", w: 0, c: 0 }];
    await page.evaluate(
      (s) => {
        host.emit("player", { index: 0 });
        host.emit("state", s);
      },
      E.stripSecret(bonusPlacement, 0),
    );
    await page.locator(".action-dock [data-actions]").click();
    assert.equal(
      await page.locator(".placement-editor [data-slot]").count(),
      0,
      "existing workers cannot be rearranged",
    );
    assert.equal(
      await page.locator(".placement-editor button.worker-slot").count(),
      2,
    );
    const movesBeforeBonus = await page.evaluate(() => played.length);
    await page.locator('.placement-editor [data-bonus-slot="e1"]').click();
    assert.equal(
      await page.evaluate(() => played.length),
      movesBeforeBonus,
      "slot clicks stay local",
    );
    assert.equal(
      await page.locator('.placement-editor [data-bonus-slot="e0"]').count(),
      0,
      "original worker is fixed",
    );
    await page.locator('.placement-editor [data-bonus-slot="e1"]').click();
    assert.equal(
      await page
        .locator('.placement-editor [data-bonus-slot="e1"]')
        .getAttribute("data-bonus-occupied"),
      "false",
      "new placement can be revised",
    );
    await page.locator('.placement-editor [data-bonus-slot="e1"]').click();
    assert.equal(
      await page.locator(".pr-modal [data-confirm-bonus]").isDisabled(),
      true,
    );
    await page.locator('.placement-editor [data-bonus-slot="b0"]').click();
    assert.equal(await page.evaluate(() => played.length), movesBeforeBonus);
    await page.locator(".pr-modal [data-confirm-bonus]").click();
    assert.deepEqual(await page.evaluate(() => played.at(-1)), {
      type: "bonusAssignAll",
      targets: ["e1", "b0"],
    });
    const poachPlacement = structuredClone(bonusPlacement);
    poachPlacement.tasks = [{ kind: "poach", p: 0, remaining: 3 }];
    poachPlacement.register = { w: 5, c: 1 };
    poachPlacement.players[0].buildings = [{ id: "largeSugar", w: 0, c: 1 }];
    await page.evaluate(
      (s) => host.emit("state", s),
      E.stripSecret(poachPlacement, 0),
    );
    await page.locator(".action-dock [data-actions]").click();
    const beforePoach = await page.evaluate(() => played.length);
    assert.equal(
      await page.locator('.placement-editor [data-poach-slot="e0"]').count(),
      0,
    );
    assert.equal(
      await page.locator('.placement-editor [data-poach-slot="b0"]').count(),
      2,
    );
    await page.locator('.placement-editor [data-tool="c"]').click();
    await page.locator('.placement-editor [data-poach-slot="e1"]').click();
    assert.ok(
      await page
        .locator('.placement-editor [data-poach-slot="b0"]')
        .first()
        .isDisabled(),
      "citizen supply exhausted",
    );
    await page.locator('.placement-editor [data-poach-slot="e1"]').click();
    assert.ok(
      await page
        .locator('.placement-editor [data-poach-slot="b0"]')
        .first()
        .isEnabled(),
      "draft removal returns citizen",
    );
    await page
      .locator('.placement-editor [data-poach-slot="b0"]')
      .first()
      .click();
    await page.locator('.placement-editor [data-tool="w"]').click();
    await page.locator('.placement-editor [data-poach-slot="e1"]').click();
    await page
      .locator('.placement-editor [data-poach-slot="b0"]')
      .last()
      .click();
    assert.equal(
      await page.locator('.placement-editor [data-poach-index="2"]').count(),
      1,
    );
    await page.locator('.placement-editor [data-poach-index="2"]').click();
    assert.equal(
      await page.evaluate(() => played.length),
      beforePoach,
      "poach edits remain local",
    );
    await page.locator(".pr-modal [data-confirm-poach]").click();
    assert.equal(await page.evaluate(() => played.length), beforePoach + 1);
    assert.deepEqual(await page.evaluate(() => played.at(-1)), {
      type: "poachAll",
      placements: [
        { kind: "c", target: "b0" },
        { kind: "w", target: "e1" },
      ],
    });
    // Confirming zero is also an explicit early stop, not sequential pass/placement sends.
    poachPlacement.tasks[0].remaining = 2;
    poachPlacement.history.push({ p: 0, move: { type: "pass" } });
    await page.evaluate(
      (s) => host.emit("state", s),
      E.stripSecret(poachPlacement, 0),
    );
    await page.locator(".action-dock [data-actions]").click();
    await page.locator(".pr-modal [data-confirm-poach]").click();
    assert.deepEqual(await page.evaluate(() => played.at(-1)), {
      type: "poachAll",
      placements: [],
    });
    // Hosted games do not expose legacy in-band undo buttons; only explicit
    // host undo:available signals render .dock-host-undo.
    const roleStart = E.init(3, [], {}, "browser-no-live-undo");
    const chosenRole = E.move(roleStart, { type: "role", id: "builder" }, 0);
    assert.equal(E.canUndoMove(roleStart, chosenRole, 0), false);
    await page.evaluate(
      (s) => {
        host.emit("player", { index: 0 });
        host.emit("state", s);
      },
      E.stripSecret(chosenRole, 0),
    );
    assert.equal(await page.locator(".dock-undo").count(), 0);
    assert.equal(await page.locator(".dock-host-undo").count(), 0);
    assert.equal(await page.locator('[data-local="undo"]').count(), 0);

    // Host async handoff undo: renders on undo:available (with and without expiresAt),
    // ticks countdown in-place, guards double-clicks, emits undo, and hides on expiry / false.
    const handoffAfter = E.move(chosenRole, { type: "pass" }, 0);
    assert.equal(E.canUndoMove(chosenRole, handoffAfter, 0), true);
    await page.evaluate(
      (s) => {
        host.emit("player", { index: 0 });
        host.emit("state", s);
        host.emit("undo:available", true);
      },
      E.stripSecret(handoffAfter, 0),
    );
    assert.equal(await page.locator(".dock-undo").count(), 0);
    const hostUndoBtn = page.locator(".action-dock .dock-host-undo");
    assert.equal(await hostUndoBtn.count(), 1);
    assert.equal(await hostUndoBtn.locator(".undo-countdown").count(), 0);
    assert.equal(
      await hostUndoBtn.getAttribute("data-move"),
      null,
      "host undo uses data-host-undo, not data-move",
    );
    assert.match(await hostUndoBtn.innerText(), /Annuler le coup/i);
    await hostUndoBtn.click();
    assert.equal(await page.evaluate(() => undoRequests), 1);
    assert.equal(
      await hostUndoBtn.isDisabled(),
      true,
      "double-clicks are prevented until next state or undo:available(false)",
    );
    await page.evaluate(() => host.emit("undo:available", false));
    assert.equal(await hostUndoBtn.count(), 0);

    // With expiresAt via postMessage: shows ticking countdown in-place and hides on expiry.
    await page.evaluate(() => {
      const expiresAt = Date.now() + 5000;
      host.emit("undo:available", true);
      window.postMessage(
        { type: "undo:available", available: true, expiresAt },
        "*",
      );
    });
    const countdown = hostUndoBtn.locator(".undo-countdown");
    await countdown.waitFor({ state: "visible" });
    assert.equal(await countdown.count(), 1);
    assert.equal(await countdown.getAttribute("aria-hidden"), "true");
    const initialTick = await countdown.innerText();
    assert.match(initialTick, /^[1-5]s$/);
    await page.evaluate(() => {
      document.querySelector(".dock-host-undo").__prSameUndoBtn = true;
    });
    await page.waitForFunction(
      (prev) => {
        const el = document.querySelector(".dock-host-undo .undo-countdown");
        return el && parseInt(el.textContent, 10) < prev;
      },
      parseInt(initialTick, 10),
      { timeout: 2500 },
    );
    assert.equal(
      await page.evaluate(
        () => document.querySelector(".dock-host-undo").__prSameUndoBtn,
      ),
      true,
      "countdown updates in-place without rebuilding the button",
    );
    // Hides during replay and restores after replay if still active.
    await page.evaluate(() => host.emit("replay:start"));
    assert.equal(await hostUndoBtn.count(), 0);
    await page.evaluate(() => host.emit("replay:end"));
    assert.equal(await hostUndoBtn.count(), 1);
    // Auto-hides once expiresAt passes.
    await page.evaluate(() => {
      window.postMessage(
        {
          type: "undo:available",
          available: true,
          expiresAt: Date.now() + 550,
        },
        "*",
      );
    });
    await hostUndoBtn.waitFor({ state: "detached", timeout: 3000 });
    assert.equal(await hostUndoBtn.count(), 0);

    // Clicking with an active expiresAt emits undo once; new state re-enables/clears.
    await page.evaluate(() => {
      const expiresAt = Date.now() + 30_000;
      window.postMessage(
        { type: "undo:available", available: true, expiresAt },
        "*",
      );
      host.emit("undo:available", true);
    });
    await countdown.waitFor({ state: "visible" });
    const dockBox = await page.locator(".action-dock").boundingBox();
    assert.ok(dockBox.height < 200, `dock stays compact at ${width}px`);
    assert.equal(
      await page.evaluate(
        () => document.documentElement.scrollWidth > innerWidth + 1,
      ),
      false,
      `host undo does not overflow ${width}px viewport`,
    );
    await hostUndoBtn.click();
    assert.equal(await page.evaluate(() => undoRequests), 2);
    assert.equal(await hostUndoBtn.isDisabled(), true);

    // Hidden during role confirmation (e.g. Adventurer confirmation prompt).
    const advState = E.init(4, [], {}, "browser-role-confirm-undo");
    await page.evaluate(
      (s) => {
        host.emit("player", { index: 0 });
        host.emit("state", s);
        host.emit("undo:available", true);
      },
      E.stripSecret(advState, 0),
    );
    assert.equal(await hostUndoBtn.count(), 1);
    await page.locator('[data-role-id="adventurer"]').click();
    assert.equal(await page.locator(".action-dock [data-confirm-role]").count(), 1);
    assert.equal(await hostUndoBtn.count(), 0);
    await page.locator(".action-dock [data-cancel-role]").click();
    assert.equal(await hostUndoBtn.count(), 1);

    // Hidden when finished.
    await page.evaluate(
      (s) => {
        host.emit("state", s);
        host.emit("undo:available", true);
      },
      E.stripSecret(full, 0),
    );
    assert.equal(await hostUndoBtn.count(), 0);
    await page.evaluate(() => host.emit("undo:available", false));
    let undoPlacement = E.init(3, [], {}, "browser-placement-undo");
    undoPlacement = E.move(undoPlacement, { type: "role", id: "recruiter" }, 0);
    undoPlacement = E.move(undoPlacement, { type: "recruitBonus" }, 0);
    undoPlacement = E.move(
      undoPlacement,
      { type: "assign", ...E.autoAssignment(undoPlacement, 1) },
      1,
    );
    await page.evaluate(
      (s) => {
        host.emit("player", { index: 1 });
        host.emit("state", s);
      },
      E.stripSecret(undoPlacement, 1),
    );
    await page.locator(".action-dock .dock-edit-placement").click();
    assert.deepEqual(await page.evaluate(() => played.at(-1)), {
      type: "editPlacement",
    });
    await page.evaluate(
      (s) => host.emit("state", s),
      E.stripSecret(E.move(undoPlacement, { type: "editPlacement" }, 1), 1),
    );
    await page.locator(".action-dock [data-actions]").click();
    assert.ok(
      await page.locator(".placement-editor [data-slot]").count(),
      "withdrawn placement can be edited",
    );
    await page.keyboard.press("Escape");
    const earlyCraftsman = structuredClone(original);
    earlyCraftsman.role = "craftsman";
    earlyCraftsman.owner = 0;
    earlyCraftsman.festivals = [];
    earlyCraftsman.tasks = [
      { kind: "produce", p: 1 },
      { kind: "produce", p: 2 },
      { kind: "produceBonus", p: 0, remaining: 1 },
      { kind: "phaseEnd" },
    ];
    earlyCraftsman.production = earlyCraftsman.players.map(() => ({
      corn: 0,
      fruit: 0,
      sugar: 0,
      tobacco: 0,
      coffee: 0,
    }));
    earlyCraftsman.production[0].corn = 1;
    earlyCraftsman.supply.corn = 10;
    earlyCraftsman.players.forEach((p) => {
      p.estates = [{ id: "corn", w: 1, c: 0 }];
      p.buildings = [];
    });
    await page.evaluate(
      (s) => {
        host.emit("player", { index: 0 });
        host.emit("state", s);
      },
      E.stripSecret(earlyCraftsman, 0),
    );
    await page.locator('.action-dock [data-move*="produceBonus"]').click();
    assert.deepEqual(await page.evaluate(() => played.at(-1)), {
      type: "produceBonus",
      good: "corn",
    });
    let editProduction = E.init(3, [], {}, "production-edit");
    editProduction = E.move(
      editProduction,
      { type: "role", id: "recruiter" },
      0,
    );
    editProduction = E.move(editProduction, { type: "recruitBonus" }, 0);
    while (editProduction.tasks[0].kind === "assign") {
      const p = E.currentPlayer(editProduction);
      editProduction = E.move(
        editProduction,
        { type: "assign", ...E.autoAssignment(editProduction, p) },
        p,
      );
    }
    editProduction = E.move(editProduction, { type: "role", id: "trader" }, 1);
    while (editProduction.tasks[0].kind !== "role")
      editProduction = E.move(
        editProduction,
        { type: "pass" },
        E.currentPlayer(editProduction),
      );
    editProduction = E.move(
      editProduction,
      { type: "role", id: "craftsman" },
      2,
    );
    editProduction = E.move(
      editProduction,
      E.legal(editProduction, 2).find((m) => m.type === "produce"),
      2,
    );
    editProduction = E.move(
      editProduction,
      { type: "produceBonus", good: "corn" },
      2,
    );
    await page.evaluate(
      (s) => {
        host.emit("player", { index: 2 });
        host.emit("state", s);
      },
      E.stripSecret(editProduction, 2),
    );
    assert.equal(await page.locator(".action-dock .dock-undo").count(), 0);
    await page.locator(".action-dock .dock-edit-production").click();
    assert.deepEqual(await page.evaluate(() => played.at(-1)), {
      type: "editProduction",
    });
    assert.deepEqual(errors, [], `No browser errors at ${width}`);
    console.log(
      `Browser ${width}px: actions, allocation, layout, journal, chat and scrolling OK`,
    );
    await page.close();
  }
} finally {
  await browser.close();
  server.close();
}
