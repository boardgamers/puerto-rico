import { buildingEffects } from "./building-effects.js";
import {
  actionBonuses,
  actionVictoryPoints,
  festivalRewards,
} from "./action-bonuses.js";
import { recruitmentShares, recruitmentBonus } from "./recruitment.js";
import { showBuildingPayment } from "./building-payment.js";
import { FORCE_DARK_THEME } from "./theme.js";
import { mergePreferences, imageUrl } from "./platform.js";
import { achievementProgress } from "./achievement-progress.js";
import {
  PLAYER_SYMBOLS,
  isPlayerSymbol,
} from "@boardgamers/protocol/player-symbols";
import morphdom from "morphdom";
import { mountChat } from "@boardgamers/protocol/chat/dom";
import { BUILDINGS as B, GOODS } from "../engine/catalog.js";
import {
  autoAssignment,
  autoStorage,
  cost,
  citySize,
  production,
  scoreBreakdown,
} from "../engine/index.js";
import { translator } from "./i18n.js";
import { icon, scoreToken } from "./icons.js";
import { journalContent } from "./journal.js";
import { scoreContent } from "./score.js";
import {
  buildingSymbols,
  buildingSprite as spriteFor,
} from "./building-symbols.js";
import { richText } from "./rich-text.js";
import { town } from "./town.js";
import css from "./style.css";
import themeCss from "./theme.css";
import { achievementText } from "./achievement-text.js";
import { productionLines } from "./production.js";
import { estateCapacity } from "../engine/puertoma.js";

const esc = (x) =>
  String(x ?? "").replace(
    /[&<>"']/g,
    (c) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        c
      ],
  );
const sum = (xs) => xs.reduce((a, b) => a + b, 0);
const encode = (m) => esc(encodeURIComponent(JSON.stringify(m)));
const playerColors = ["#316f9a", "#a35625", "#795694", "#477347", "#a14564"];
const playerMeeple =
  '<path d="M9 4a3 3 0 0 1 6 0v2l7 4-3 4-3-2 3 10h-6l-1-6-1 6H5l3-10-3 2-3-4 7-4Z"/>';
const playerShapes = [
  '<circle cx="12" cy="12" r="10"/>',
  '<path d="M12 2 23 21H1Z"/>',
  '<rect x="3" y="3" width="18" height="18" rx="1"/>',
  '<path d="m12 1 11 11-11 11L1 12Z"/>',
  '<path d="M8 2h8v6h6v8h-6v6H8v-6H2V8h6Z"/>',
];
export function mountGame(
  target,
  {
    onMove,
    onHostUndo,
    chat,
    onOpenPlayer,
    onOpenChat,
    localControls,
    automatedSetup = false,
  } = {},
) {
  const shell = document.createElement("div");
  shell.className = `pr-game${FORCE_DARK_THEME ? " dark" : ""}`;
  shell.lang = "en";
  shell.dir = "ltr";
  shell.innerHTML = `<style>${css}\n${themeCss}</style><div class="pr-content"></div><dialog class="pr-modal"><header><h2></h2><button type="button" class="icon-button" data-close aria-label="Close">${icon("close")}</button></header><div class="modal-body"></div></dialog><dialog class="pr-chat"><header><h2>Chat</h2><button type="button" class="icon-button" data-close aria-label="Close">${icon("close")}</button></header><div class="chat-mount"></div></dialog><p class="pr-error" role="alert" hidden></p>`;
  target.append(shell);
  const content = shell.querySelector(".pr-content"),
    modal = shell.querySelector(".pr-modal"),
    chatDialog = shell.querySelector(".pr-chat"),
    body = modal.querySelector(".modal-body"),
    error = shell.querySelector(".pr-error");
  let state,
    seat = 0,
    view = 0,
    t = translator("en"),
    preferences = {},
    avatars = [],
    enabled = true,
    pending = false,
    draft = null,
    draftKey = "",
    tool = "w",
    lastFocus,
    modalMode = "",
    marketReturn = null,
    scorePlayer = null,
    actionContext = "",
    roleConfirmation = null,
    scrollLog = 0,
    hostUndo = { available: false, expiresAt: null },
    hostUndoPending = false,
    hostUndoTimer = 0;
  const desktopLayout = window.matchMedia("(min-width: 761px)");
  const expandedSections = new Map();
  const productionPreference = "puerto-rico:production-expanded:desktop";
  let desktopProductionOpen = true;
  try {
    desktopProductionOpen =
      localStorage.getItem(productionPreference) !== "false";
  } catch {
    /* Storage may be unavailable in embedded viewers. */
  }
  const sectionOpen = (id) =>
    id === "production" && desktopLayout.matches
      ? desktopProductionOpen
      : (expandedSections.get(id) ?? desktopLayout.matches);
  const metric = (id, n, labelKey) => {
    const label = esc(
      `${t(labelKey ?? { coin: "coins", worker: "workers", citizen: "citizens" }[id] ?? id)} : ${n}`,
    );
    return id === "vp"
      ? `<span class="metric" role="img" title="${label}" aria-label="${label}">${scoreToken(n)}</span>`
      : `<span class="metric" title="${label}">${icon(id, 20)}<b>${esc(n)}</b></span>`;
  };
  const goodsRow = (goods) =>
    GOODS.filter((g) => goods[g])
      .map((g) => metric(g, goods[g]))
      .join("");
  const playerBadge = (i) => {
    const badge =
      preferences.bgs?.players?.[i]?.pro && preferences.bgs.supporterBadge;
    return badge && imageUrl(badge.url)
      ? `<img class="supporter-badge" src="${esc(badge.url)}" alt="${esc(badge.label)}" title="${esc(badge.label)}">`
      : "";
  };
  const playerAvatar = (i) =>
    imageUrl(avatars[i])
      ? `<img class="player-avatar" src="${esc(imageUrl(avatars[i]))}" alt="" loading="lazy" referrerpolicy="no-referrer">`
      : "";
  const playerColor = (i) => {
    const custom = preferences.bgs?.playerColors?.[i];
    return custom && /^#[a-f0-9]{6}$/i.test(custom)
      ? custom
      : playerColors[i % playerColors.length];
  };
  const playerMarker = (i, decorative = false) => {
    const color = playerColor(i);
    const colorBlind = preferences.colorBlind === true;
    const preferred = preferences.bgs?.playerSymbols?.[i];
    const shape = colorBlind
      ? isPlayerSymbol(preferred)
        ? `<path d="${PLAYER_SYMBOLS[preferred].path}"/>`
        : playerShapes[i % playerShapes.length]
      : playerMeeple;
    return `<span class="player-marker${colorBlind ? " player-marker-shaped" : ""}" style="--player-color:${color}" ${decorative ? 'aria-hidden="true"' : `role="img" aria-label="${esc(state.players[i].name)}"`} title="${esc(state.players[i].name)}"><svg viewBox="0 0 24 24" aria-hidden="true" fill="currentColor" stroke="#ffffffbb" stroke-width="1.5" stroke-linejoin="round">${shape}</svg></span>`;
  };
  const pointsBadge = (n) =>
    `<span class="points-badge" role="img" title="${esc(t("printedPoints"))} : ${n}" aria-label="${esc(t("printedPoints"))} : ${n}">${scoreToken(n, 28)}</span>`;
  const buildingPictogram = (id, size) => {
    const drawing = icon(spriteFor(id), size);
    const label = esc(`${t("expandedBuilding")} · ${t("twoCitySpaces")}`);
    return B[id]?.size === 2
      ? `<span class="building-type-icon" role="img" title="${label}" aria-label="${label}">${drawing}</span>`
      : drawing;
  };
  const scoreButton = (
    i,
    n = state.finished ? state.results?.[i]?.total : state.players[i].vp,
  ) =>
    Number.isFinite(n)
      ? `<button type="button" class="score-button" data-score="${i}" title="${esc(t("scoreDetails"))}" aria-label="${esc(`${t("scoreDetails")} · ${state.players[i].name} : ${n}`)}">${scoreToken(n)}</button>`
      : `<span class="score-hidden" title="${esc(t("scoreHidden"))}">${metric("vp", "?")}</span>`;
  let chatView;
  function configureChat() {
    if (!chat) return;
    chatView?.destroy();
    chatView = mountChat(shell.querySelector(".chat-mount"), {
      chat,
      openPlayer: onOpenPlayer,
      renderAuthor(message) {
        const i = message.playerIndex;
        if (!Number.isInteger(i) || !state?.players[i]) return;
        const author = document.createElement(
          onOpenPlayer ? "button" : "strong",
        );
        author.className = "chat-author";
        author.style.color = playerColor(i);
        author.append(
          document.createTextNode(message.author ?? state.players[i].name),
        );
        if (onOpenPlayer) {
          author.type = "button";
          author.addEventListener("click", () => onOpenPlayer(i));
        }
        return author;
      },
      styles: true,
      labels: {
        title: t("chat"),
        message: t("message"),
        placeholder: t("messagePlaceholder"),
        send: t("send"),
        sending: t("sending"),
        empty: t("noMessages"),
        edited: t("edited"),
        game: t("game"),
        suggestions: t("players"),
        unread: (n) => `${n}`,
        date: (d) => d.toLocaleDateString(t.locale),
        status: (s) => s.reason || (s.canSend ? "" : t("readOnly")),
      },
    });
    const chatBody = document.createElement("div");
    chatBody.className = "chat-body";
    for (const child of [...chatView.element.children])
      if (!child.matches("summary,style")) chatBody.append(child);
    chatView.element.append(chatBody);
    chatDialog.querySelector("h2").textContent = t("chat");
  }
  function updateChatBadge() {
    const button = content.querySelector('[data-panel="chat"]');
    if (!button) return;
    const count = chat?.unread ?? 0;
    const badge = button.querySelector(".chat-unread");
    badge.hidden = count === 0;
    badge.textContent = count > 99 ? "99+" : String(count);
    const label = count ? `${t("chat")} (${count})` : t("chat");
    button.setAttribute("aria-label", label);
    button.title = label;
  }
  const hostUndoExpired = () =>
    typeof hostUndo.expiresAt === "number" && hostUndo.expiresAt <= Date.now();
  const hostUndoVisible = () =>
    Boolean(
      hostUndo.available &&
        !hostUndoExpired() &&
        enabled &&
        !roleConfirmation &&
        !state?.finished,
    );
  const formatUndoCountdown = (expiresAt) =>
    `${Math.max(1, Math.ceil((expiresAt - Date.now()) / 1000))}s`;
  function stopHostUndoTimer() {
    if (hostUndoTimer) {
      clearInterval(hostUndoTimer);
      hostUndoTimer = 0;
    }
  }
  function updateHostUndoCountdown() {
    const button = content.querySelector("[data-host-undo]");
    if (!button || typeof hostUndo.expiresAt !== "number") {
      if (!hostUndoVisible() || typeof hostUndo.expiresAt !== "number")
        stopHostUndoTimer();
      return;
    }
    if (hostUndo.expiresAt <= Date.now()) {
      stopHostUndoTimer();
      hostUndo = { available: false, expiresAt: null };
      hostUndoPending = false;
      button.remove();
      const dock = content.querySelector(".action-dock");
      if (dock) {
        const count = dock.querySelectorAll(".dock-controls button").length;
        dock.classList.toggle("action-dock-compact", count <= 1);
      }
      return;
    }
    const label = formatUndoCountdown(hostUndo.expiresAt);
    const badge = button.querySelector(".undo-countdown");
    if (badge && badge.textContent !== label) badge.textContent = label;
  }
  function syncHostUndoTimer() {
    if (hostUndoVisible() && typeof hostUndo.expiresAt === "number") {
      if (!hostUndoTimer)
        hostUndoTimer = setInterval(updateHostUndoCountdown, 500);
    } else {
      stopHostUndoTimer();
    }
  }
  const unsubscribeChatBadge = chat?.subscribe(updateChatBadge);
  configureChat();
  const isTurn = () => enabled && seat === state?.tasks[0]?.p;
  const allowed = () => isTurn() && !pending;
  const moveButton = (m, label, pictogram, classes = "", description = "") => {
    const bonuses = actionBonuses(state, seat, m);
    const bonusTitle = bonuses
      .map(
        (b) =>
          `${t(b.building)}: +${b.vp || b.coins} ${t(b.vp ? "vp" : "coins")}`,
      )
      .join(" · ");
    const smugglerHint = {
      raid: "smugglerRaidHelp",
      plunder: "smugglerPlunderHelp",
      poach: "smugglerPoachHelp",
    }[m.type];
    const vp = actionVictoryPoints(state, seat, m);
    const hint = [
      description || (smugglerHint ? t(smugglerHint) : ""),
      vp ? `+${vp} ${t("vp")}` : "",
      bonusTitle,
    ]
      .filter(Boolean)
      .join(" · ");
    const bonus = rewardPreview(m);
    return `<button type="button" class="move ${classes}" data-move="${encode(m)}" ${hint ? `title="${esc(hint)}" ${description ? `aria-label="${esc(hint)}"` : ""}` : ""} ${allowed() || (enabled && !pending && (m.type === "bohio" || (m.type === "editPlacement" && state.canEditPlacement) || (m.type === "editProduction" && state.canEditProduction))) ? "" : "disabled"}>${pictogram ? icon(pictogram, 26) : ""}<span>${label}${bonus}</span></button>`;
  };
  function rewardPreview(move) {
    const festival = festivalRewards(state, seat, move);
    const title = actionBonuses(state, seat, move)
      .map(
        (b) =>
          `${t(b.building)}: +${b.vp || b.coins} ${t(b.vp ? "vp" : "coins")}`,
      )
      .join(" · ");
    const rewards = [
      ["vp", actionVictoryPoints(state, seat, move)],
      [
        "coin",
        festival.coins +
          actionBonuses(state, seat, move).reduce((n, b) => n + b.coins, 0),
      ],
      ["worker", festival.workers],
    ].filter(([, n]) => n);
    return rewards.length
      ? `<span class="action-bonus" title="${esc(title)}">(+${rewards.map(([id, n]) => metric(id, n)).join(" ")})</span>`
      : "";
  }
  function show(title, html, mode = "") {
    if (!modal.open) lastFocus = document.activeElement;
    if (mode !== "building") marketReturn = null;
    modalMode = mode;
    modal.querySelector("h2").textContent = title;
    body.innerHTML = html;
    body.scrollTop = 0;
    if (!modal.open) modal.showModal();
    modal.querySelector("[data-close]").focus();
  }
  function hide(d) {
    d.close();
    if (d === modal) marketReturn = null;
    if (d === modal) roleConfirmation = null;
    if (d === modal && modalMode === "actions") {
      body.replaceChildren();
      modalMode = "";
      actionContext = "";
    }
    if (d === chatDialog) chat?.setOpen(false);
    lastFocus?.focus?.();
  }
  function dismiss(d) {
    if (d === modal && modalMode === "building" && marketReturn) {
      const previous = marketReturn;
      show(t("market"), market(), "market");
      body
        .querySelector(`[data-building="${previous.id}"]`)
        ?.focus({ preventScroll: true });
      body.scrollTop = previous.scroll;
      return;
    }
    hide(d);
  }
  // Opponents can update our coins, score, or name while we place workers.
  // Only changes to actual slots or available workers invalidate the draft.
  function assignmentInputs(a) {
    return JSON.stringify([
      a.estates.map(({ id, w, c }) => [id, w, c]),
      a.buildings.map(({ id, w, c }) => [id, w, c]),
      [a.reserve.w, a.reserve.c],
    ]);
  }
  function draftInit() {
    const task =
        state.tasks[0]?.kind === "assign"
          ? (state.tasks.find((t) => t.kind === "assign" && t.p === seat) ??
            state.tasks[0])
          : state.tasks[0],
      key =
        task?.kind === "assign" && task.p === seat
          ? `assign:${state.round}:${state.roleHistoryStart}:${seat}:${assignmentInputs(state.players[seat])}`
          : `${state.historyLength}:${task?.kind}:${task?.p}`;
    if (key === draftKey) return;
    draftKey = key;
    draft = null;
    if (enabled && seat === task?.p && task?.kind === "assign") {
      const a = state.players[seat];
      draft = {
        estates: a.estates.map(({ w, c }) => ({ w, c })),
        buildings: a.buildings.map(({ w, c }) => ({ w, c })),
      };
      tool = a.reserve.w ? "w" : a.reserve.c ? "c" : "w";
    }
    if (enabled && seat === task?.p && task?.kind === "bonusAssign")
      draft = { targets: [] };
    if (enabled && seat === task?.p && task?.kind === "poach") {
      draft = { placements: [] };
      tool = state.register.w ? "w" : "c";
    }
    if (enabled && seat === task?.p && task?.kind === "store")
      draft = autoStorage(state, seat);
  }
  const currentName = () => state.players[state.tasks[0]?.p]?.name ?? "";
  function title() {
    if (state.finished) return t("finished");
    if (!allowed()) return `${t("waiting")} ${esc(currentName())}`;
    const task = state.tasks[0];
    return t(
      {
        achievementChoose: "achievementChoose",
        achievementDraft: "achievementDraft",
        role: "chooseRole",
        draft: "chooseDraft",
        plant: "choosePlant",
        build: "chooseBuild",
        recruit: "chooseRecruit",
        assign: "assign",
        produce: "produce",
        produceBonus: "produceBonus",
        trade: "trade",
        ship: "ship",
        store: "store",
        hacienda: "haciendaHint",
        forest: "forestHint",
        hospital: "hospitalHint",
        school: "schoolWorker",
        bonusAssign: "bonusAssign",
        recruitBonus: "recruitBonus",
        villa: "villaHint",
        park: "park",
        pension: "pension",
        smuggle: "smuggler",
        poach: "poach",
        poachDiscard: "discardWorker",
        assembly: "assemblyHall",
      }[task.kind] ?? task.kind,
    );
  }
  function moveLabel(m) {
    switch (m.type) {
      case "role":
        return t(m.id);
      case "plant":
        return `${t(m.id)}${m.forest ? ` → ${t("forest")}` : ""}`;
      case "forest":
        return t(m.forest ? "forest" : state.tasks[0].id);
      case "hacienda":
      case "recruitBonus":
      case "villa":
      case "school":
        return t("claim");
      case "discardWorker":
        return t(m.kind === "c" ? "citizens" : "workers");
      case "recruit":
        return t(m.kind === "c" ? "citizens" : "workers");
      case "produce":
        return `${t("produce")} ${goodsRow(m.goods)}`;
      case "produceBonus":
        return t(m.good);
      case "trade":
        return `${t(m.good)} ${metric("coin", GOODS.indexOf(m.good) + (seat === state.owner ? (has("publishingHouse") ? 2 : 1) : 0) + (m.outpost ? 0 : (has("smallMarket") ? 1 : 0) + (has("largeMarket") ? 2 : 0)))}${m.outpost ? ` · ${t("outpost")}` : ""}`;
      case "ship":
        return `${t(m.good)} ${m.ship === "wharf" ? t("wharfShip") : `→ ${state.ships[m.ship].capacity}`} <b>×${m.ship === "wharf" ? state.players[seat].goods[m.good] : Math.min(state.players[seat].goods[m.good], state.ships[m.ship].capacity - state.ships[m.ship].amount)}</b>`;
      case "smallWharf":
        return t("smallWharfShip");
      case "hospital":
      case "bonusAssign":
      case "poachWorker":
      case "bohio":
        return targetLabel(m.target);
      case "pension":
        return `${t(m.good)} → ${metric("vp", 1)}`;
      case "park":
      case "zoneSell":
        return `${t(m.type === "park" ? "park" : "zoneSell")} · ${t(state.players[seat].estates[m.estate].id)}`;
      case "raid":
        return `${t("raid")} · ${metric("ship", state.ships[m.ship].capacity)} → ${metric(state.ships[m.ship].good, m.amount)}`;
      case "plunder":
        return t("plunder");
      case "capture":
        return `${t("capture")} · ${t(m.id)}`;
      default:
        return t(m.type);
    }
  }
  function targetLabel(key) {
    if (key === "reserve") return t("reserve");
    const collection = key[0] === "e" ? "estates" : "buildings";
    return t(state.players[seat][collection][Number(key.slice(1))]?.id);
  }
  function has(id) {
    return state.players[seat]?.buildings.some(
      (b) => b.id === id && b.w + b.c > 0,
    );
  }
  function compactAction(m) {
    const arrow = icon("arrow", 20);
    switch (m.type) {
      case "trade": {
        const value =
          GOODS.indexOf(m.good) +
          (seat === state.owner ? (has("publishingHouse") ? 2 : 1) : 0) +
          (m.outpost
            ? 0
            : (has("smallMarket") ? 1 : 0) + (has("largeMarket") ? 2 : 0));
        return [
          `${metric(m.good, 1)}${arrow}${metric("coin", value)}${m.outpost ? `<small>${t("outpost")}</small>` : ""}`,
          `${t("trade")} : ${t(m.good)} → ${value} ${t("coins")}${m.outpost ? ` · ${t("outpost")}` : ""}`,
        ];
      }
      case "ship": {
        const ownShip = m.ship === "wharf";
        const ship = ownShip ? null : state.ships[m.ship];
        const amount = Math.min(
          state.players[seat].goods[m.good],
          ownShip ? Infinity : ship.capacity - ship.amount,
        );
        return [
          `${metric(m.good, amount)}${arrow}${ownShip ? `${icon("ship", 27)}<small>${t("wharfShip")}</small>` : metric("ship", `${ship.amount}/${ship.capacity}`)}`,
          `${t("ship")} : ${amount} ${t(m.good)} → ${ownShip ? t("wharfShip") : `${t("journalShipCapacity")} ${ship.capacity} (${ship.amount}/${ship.capacity})`}`,
        ];
      }
      case "produceBonus":
        return [metric(m.good, "+1"), `${t("produceBonus")} : ${t(m.good)}`];
      case "recruit":
      case "discardWorker": {
        const person = m.kind === "c" ? "citizen" : "worker";
        return [
          `${metric(person, m.type === "recruit" ? "+1" : "−1")} ${t(m.kind === "c" ? "citizenChoice" : "workerChoice")}`,
          `${t(m.type === "recruit" ? "chooseRecruit" : "discardWorker")} : ${t(m.kind === "c" ? "citizens" : "workers")}`,
        ];
      }
      case "pension":
        return [
          `${metric(m.good, 1)}${arrow}`,
          `${t("pensionOffice")} : ${t(m.good)} → 1 ${t("vp")}`,
        ];
      default:
        return null;
    }
  }
  function actionMoves() {
    return state.legal.filter(
      (m) =>
        m.type !== "bohio" &&
        showBuildingPayment(state.players[seat], m) &&
        m.type !== "pass" &&
        // Zero production is already available through passing.
        !(m.type === "produce" && !GOODS.some((g) => m.goods[g])),
    );
  }
  function actionButton(m) {
    if (m.type === "produce")
      return `${moveButton(m, `<span class="produce-label">${t("produce")}</span><span class="produce-goods">${goodsRow(m.goods)}</span>`, "check", "primary produce-action", t("produce"))}<button class="quiet production-custom" data-custom-production="${encode(m)}" title="${esc(t("selectQty"))}" aria-label="${esc(t("selectQty"))}" ${allowed() ? "" : "disabled"}>${icon("edit")}<span>${t("selectQty")}</span></button>`;
    if (m.type === "recruitBonus")
      return moveButton(
        m,
        `${t("claim")} ${metric("worker", m.amount ?? 1)}`,
        "check",
        "primary",
      );
    if (m.type === "role")
      return roleCard(state.roles.find((r) => r.id === m.id));
    const compact = compactAction(m);
    return compact
      ? moveButton(m, compact[0], null, "compact-action", compact[1])
      : moveButton(
          m,
          moveLabel(m),
          m.good ??
            {
              plant: m.forest
                ? "forest"
                : GOODS.includes(m.id)
                  ? `field-${m.id}`
                  : m.id,
              produce: "craftsman",
              hacienda: "planter",
              villa: "citizen",
              recruitBonus: "worker",
              raid: "smuggler",
              plunder: "smuggler",
              poach: "recruiter",
              capture: m.id,
              forest: m.forest ? "forest" : state.tasks[0].id,
            }[m.type],
        );
  }
  function actionPanel() {
    if (!allowed()) return "";
    const task = state.tasks[0],
      moves = actionMoves();
    if (task.kind === "role")
      return `<div class="roles role-picker">${moves.map((m) => `<div class="role-choice">${actionButton(m)}${state.roleWarnings?.[m.id] ? `<p class="role-choice-warning">${icon("warning", 15)}${esc([...new Intl.Segmenter(t.locale, { granularity: "sentence" }).segment(t(state.roleWarnings[m.id].reason))][0].segment)}</p>` : ""}</div>`).join("")}</div>${moves.some((m) => m.id === "recruiter") ? recruitmentPreview() : ""}`;
    if (["achievementChoose", "achievementDraft"].includes(task.kind))
      return `<p>${t(task.kind)} · ${state.players[seat].achievements.length}/4</p><div class="achievement-choices">${moves
        .map((m) => {
          const c = achievementText(m.id, t);
          return moveButton(
            m,
            `<strong>${esc(c.name)}</strong>${metric("vp", c.vp)}<small>${c.html}</small>`,
            "check",
          );
        })
        .join("")}</div>`;
    if (task.kind === "assign")
      return `<div class="placement-editor">${assignmentTools()}${playerAreas(state.players[seat])}</div><footer class="action-editor-footer">${confirmation()}</footer>`;
    if (task.kind === "poach")
      return `<div class="placement-editor"><div class="assignment-tools">${["w", "c"].map((k) => `<button data-tool="${k}" class="${tool === k ? "selected" : ""}" aria-pressed="${tool === k}" aria-label="${esc(t(k === "w" ? "workers" : "citizens"))}">${metric(k === "w" ? "worker" : "citizen", poachRemaining(k))}</button>`).join("")}<span>${draft.placements.length} / ${poachLimit()}</span></div>${playerAreas(state.players[seat])}</div><footer class="action-editor-footer">${confirmation()}</footer>`;
    if (task.kind === "bonusAssign")
      return `<div class="placement-editor"><div class="assignment-tools">${metric("worker", task.remaining - draft.targets.length)}</div>${playerAreas(state.players[seat])}</div><footer class="action-editor-footer">${confirmation()}</footer>`;
    if (task.kind === "store")
      return `${storageEditor()}<footer class="action-editor-footer">${confirmation()}</footer>`;
    return `<div class="action-choices">${moves.map(actionButton).join("")}</div>`;
  }
  function assignmentTools() {
    return `<div class="assignment-tools" role="group" aria-label="${esc(t("workers"))}">${["w", "c", "erase"].map((k) => `<button data-tool="${k}" class="${tool === k ? "selected" : ""}" aria-pressed="${tool === k}" aria-label="${esc(t(k === "erase" ? "erase" : k === "w" ? "workers" : "citizens"))}" title="${esc(t(k === "erase" ? "erase" : k === "w" ? "workers" : "citizens"))}">${icon(k === "w" ? "worker" : k === "c" ? "citizen" : "erase")}${k === "erase" ? "" : remaining()[k]}</button>`).join("")}<button class="icon-button" data-auto title="${esc(t("autoAssign"))}" aria-label="${esc(t("autoAssign"))}">${icon("autoAssign")}</button><span>${remaining().w + remaining().c === 0 ? `${t("noWorkers")}. ` : ""}${t("workerTool")}</span>${state.legal.some((m) => m.type === "orderedPlacement") ? moveButton({ type: "orderedPlacement" }, t("orderedPlacement"), "governor", "quiet") : ""}</div>`;
  }
  function remaining() {
    const a = state.players[seat];
    let w = a.reserve.w,
      c = a.reserve.c;
    for (const x of [...a.estates, ...a.buildings]) {
      w += x.w;
      c += x.c;
    }
    for (const x of [...draft.estates, ...draft.buildings]) {
      w -= x.w;
      c -= x.c;
    }
    return { w, c };
  }
  function storageEditor() {
    const slots =
      (has("smallWarehouse") ? 1 : 0) + (has("largeWarehouse") ? 2 : 0);
    return `<div class="storage-editor"><p>${t("storageHint")}</p>${GOODS.filter(
      (g) => state.players[seat].goods[g],
    )
      .map(
        (g) =>
          `<div>${icon(g, 28)}<strong>${t(g)}</strong>${slots ? `<button data-storetype="${g}" class="${draft.types.includes(g) ? "selected" : ""}" aria-pressed="${draft.types.includes(g)}" title="${esc(t("totalStorage"))}" aria-label="${esc(t("totalStorage"))}">${icon("storage", 24)}</button>` : ""}<button class="icon-button" data-qty="${g}:-1" aria-label="${esc(t("minus"))}">${icon("minus")}</button><b>${draft.goods[g]} / ${state.players[seat].goods[g]}</b><button class="icon-button" data-qty="${g}:1" aria-label="${esc(t("plus"))}">${icon("plus")}</button></div>`,
      )
      .join("")}</div>`;
  }
  function poachRemaining(kind) {
    return (
      state.register[kind] -
      draft.placements.filter((x) => x.kind === kind).length
    );
  }
  function poachLimit() {
    return Math.min(
      3,
      state.tasks[0].remaining,
      Math.max(0, state.register.w + state.register.c - state.players.length),
    );
  }
  function peopleSlots(key, x, n = 1) {
    const poach = draft && state.tasks[0]?.kind === "poach" && view === seat;
    const placements = poach
      ? draft.placements
          .map((x, index) => ({ ...x, index }))
          .filter((x) => x.target === key)
      : [];

    const bonus =
      draft && state.tasks[0]?.kind === "bonusAssign" && view === seat;
    const added = bonus
      ? draft.targets.filter((target) => target === key).length
      : 0;
    const preview =
        draft &&
        state.tasks[0].kind === "assign" &&
        state.tasks.some((t) => t.kind === "assign" && t.p === seat) &&
        view === seat,
      editable = preview && allowed(),
      values = preview
        ? draft[key[0] === "e" ? "estates" : "buildings"][Number(key.slice(1))]
        : { ...x, w: x.w + added };
    return `<div class="worker-slots">${Array.from({ length: n }, (_, i) => {
      if (poach && i >= x.w + x.c) {
        const placed = placements[i - x.w - x.c];
        return `<button type="button" class="worker-slot ${placed?.kind ?? ""}" data-poach-slot="${key}" data-poach-index="${placed?.index ?? ""}" ${!allowed() || (!placed && (draft.placements.length >= poachLimit() || poachRemaining(tool) <= 0)) ? "disabled" : ""} aria-label="${esc(`${t(placed?.kind === "c" ? "citizens" : placed ? "workers" : "empty")} · ${t(x.id)}`)}">${placed ? icon(placed.kind === "c" ? "citizen" : "worker", 20) : "+"}</button>`;
      }
      const k = i < values.c ? "c" : i < values.c + values.w ? "w" : null;
      const unavailable =
        editable && !k && (tool === "erase" || remaining()[tool] === 0);
      if (bonus && i >= x.w + x.c)
        return `<button type="button" class="worker-slot ${k ?? ""}" data-bonus-slot="${key}" data-bonus-occupied="${!!k}" ${!allowed() || (!k && draft.targets.length >= state.tasks[0].remaining) ? "disabled" : ""} aria-label="${esc(`${t("workers")} · ${t(x.id)}`)}">${k ? icon("worker", 20) : "+"}</button>`;
      return editable
        ? `<button class="worker-slot ${k ?? ""}" data-slot="${key}:${i}" ${unavailable ? "disabled" : ""} aria-label="${esc(`${t(k === "c" ? "citizens" : k === "w" ? "workers" : "empty")} · ${t(x.id)}`)}">${k ? icon(k === "c" ? "citizen" : "worker", 20) : unavailable ? "·" : "+"}</button>`
        : `<span class="worker-slot ${k ?? ""}">${k ? icon(k === "c" ? "citizen" : "worker", 20) : "·"}</span>`;
    }).join("")}</div>`;
  }
  function productionOverview(a) {
    if (a.puertoma) return "";
    const preview =
      draft &&
      state.tasks[0]?.kind === "assign" &&
      view === seat &&
      state.tasks[0]?.p === seat
        ? {
            ...a,
            estates: a.estates.map((x, i) => ({ ...x, ...draft.estates[i] })),
            buildings: a.buildings.map((x, i) => ({
              ...x,
              ...draft.buildings[i],
            })),
          }
        : a;
    const lines = productionLines(preview, state.supply);
    return `<details class="production-overview compact-section" ${sectionOpen("production") ? "open" : ""}><summary data-section="production"><div><h3>${icon("craftsman", 20)}${t(view === seat ? "productionTitle" : "otherProduction")}</h3><span class="production-quick">${lines.map((line) => metric(line.good, line.available)).join("")}</span></div><span class="production-toggle" aria-hidden="true"><svg viewBox="0 0 24 24" width="20" height="20"><path d="m6 9 6 6 6-6" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg></span><button type="button" class="icon-button production-compare" data-production-compare title="${esc(t("productionComparison"))}" aria-label="${esc(t("productionComparison"))}">${icon("comparison", 22)}</button></summary>${lines.length ? lines.map((line) => `<div class="production-line ${line.available ? "ready" : "blocked"}" data-production-good="${line.good}"><div class="production-flow"><span class="production-step">${icon(`field-${line.good}`, 30)}<span><small>${t("plantationLabel")}</small><b>${line.farms} / ${line.farmCount}</b> <small>${t("occupiedLabel")}</small></span></span><span class="production-join">${line.good === "corn" ? "" : "+"}</span><span class="production-step ${line.good === "corn" ? "not-needed" : ""}">${line.good === "corn" ? `<small>${t("noWorkshopNeeded")}</small>` : `${icon(`workshop-${line.good}`, 30)}<span><small>${t("workSlots")}</small>${line.workshopCount ? `<b>${line.workshops} / ${line.workshopCount}</b> <small>${t("occupiedSlots")}</small>` : `<b>${t("toBuild")}</b>`}</span>`}</span>${icon("arrow", 18)}<span class="production-output" aria-label="${esc(`${t(line.good)} : ${line.available}`)}">${metric(line.good, line.available)}</span></div>${!["productionReady", "staffPlantation", "staffWorkshop"].includes(line.issue) || line.capacity > (line.good === "corn" ? line.farms : Math.min(line.farms, line.workshops)) ? `<small class="production-status">${!["productionReady", "staffPlantation", "staffWorkshop"].includes(line.issue) ? t(line.issue) : ""}${line.capacity > (line.good === "corn" ? line.farms : Math.min(line.farms, line.workshops)) ? ` ${t("canal")} +1` : ""}</small>` : ""}</div>`).join("") : `<p>${t("noProductionYet")}</p>`}<div class="production-destination"><span>${t("stockLabel")}</span>${icon("arrow", 14)}<span>${icon("trader", 18)}${t("trader")} ${icon("arrow", 12)}${icon("coin", 18)}</span><span class="production-or">/</span><span>${icon("captain", 18)}${t("captain")} ${icon("arrow", 12)}${scoreToken(1, 18)}</span></div></details>`;
  }
  function productionComparison() {
    const resourceHeaders = GOODS.map(
      (g) => `<th scope="col" title="${esc(t(g))}">${icon(g, 22)}</th>`,
    ).join("");
    const rows = state.players
      .map((p, i) => {
        const capacity = p.puertoma ? null : production(p);
        return `<tbody><tr><th colspan="6" class="comparison-player">${playerMarker(i, true)} ${esc(p.name)}</th></tr><tr><th scope="row">${t("stockLabel")}</th>${GOODS.map((g) => `<td>${p.goods[g]}</td>`).join("")}</tr><tr><th scope="row">${t("otherProduction")}</th>${GOODS.map((g) => `<td>${capacity ? capacity[g] : "—"}</td>`).join("")}</tr></tbody>`;
      })
      .join("");
    return `<p>${t("productionComparisonHelp")}</p><table class="production-comparison"><thead><tr><th></th>${resourceHeaders}</tr><tr><th scope="row">${t("goodsSupply")}</th>${GOODS.map((g) => `<td>${state.supply[g]}</td>`).join("")}</tr></thead>${rows}</table>`;
  }
  function productionHelp() {
    show(
      t("productionHelp"),
      `<div class="production-guide"><div class="production-guide-flow"><span>${icon("field-fruit", 48)}<b>${t("plantationLabel")}</b>${icon("worker", 20)}</span><b>+</b><span>${icon("workshop-fruit", 48)}<b>${t("productionBuilding")}</b>${icon("worker", 20)}</span>${icon("arrow", 24)}<span>${icon("fruit", 42)}<b>1 ${t("fruit")}</b></span></div><p>${t("productionPair")}</p><p>${t("useStock")}</p></div>`,
    );
  }
  function playerAreas(a) {
    const preview =
      draft &&
      state.tasks[0]?.kind === "assign" &&
      view === seat &&
      state.tasks[0]?.p === seat
        ? {
            ...a,
            reserve: remaining(),
            estates: a.estates.map((x, i) => ({ ...x, ...draft.estates[i] })),
            buildings: a.buildings.map((x, i) => ({
              ...x,
              ...draft.buildings[i],
            })),
          }
        : a;
    const effects = buildingEffects(state, view, preview);
    const effectBadge = (i) => {
      const effect = effects[i];
      if (!effect?.items.length) return "";
      const label = `${t.effect(a.buildings[i].id)}${effect.enabled ? "" : ` · ${t("workerSpaces")}: 0/${B[a.buildings[i].id].workers}`}`;
      return `<span class="current-building-effect ${effect.enabled ? "" : "inactive"}" title="${esc(label)}" aria-label="${esc(label)}">${effect.items.map((x) => `<span>${metric(x.icon, x.value)}</span>`).join("")}</span>`;
    };
    return `<h3>${t("countryside")} <small>${a.estates.filter((x) => (!x.vpArea && x.id !== "quarry") || !a.puertoma).length}/${a.puertoma ? 10 : 12}</small></h3><div class="estates">${a.estates.map((x, i) => `<article class="estate ${x.id}" title="${esc(t(x.id))}">${icon(GOODS.includes(x.id) ? `field-${x.id}` : x.id, 36)}<span class="estate-name">${t(x.id)}</span>${x.id !== "forest" ? peopleSlots(`e${i}`, x, a.puertoma ? (x.vpArea ? 0 : estateCapacity(x.id)) : 1) : ""}</article>`).join("")}${Array.from({ length: Math.max(0, (a.puertoma ? 10 : 12) - a.estates.length) }, () => '<span class="estate empty-estate"></span>').join("")}</div><h3>${t("city")} <small>${a.puertoma ? a.buildings.length : citySize(a)}/${a.puertoma ? 8 : 12}</small></h3><div class="city-grid">${a.buildings.map((x, i) => `<article class="owned-building ${B[x.id].size === 2 ? "expanded" : ""}"><button type="button" data-building="${x.id}" class="building-face" title="${esc(x.id === "monument" ? t(x.id) : t.effect(x.id))}">${buildingPictogram(x.id, 28)}<span class="owned-building-name">${t(x.id)}</span>${effectBadge(i)}</button><div class="owned-building-bottom">${a.puertoma ? `<small>${t("level")} ${x.level}</small>` : peopleSlots(`b${i}`, x, B[x.id].workers)}${pointsBadge(B[x.id].vp)}</div></article>`).join("")}${a.buildings.length ? "" : `<div class="empty-city">${town}<span>${t("emptyCity")}</span></div>`}</div>`;
  }
  function boardPlayerHeader(a) {
    if (desktopLayout.matches)
      return `<header><h2>${playerMarker(view, true)}${esc(a.name)}</h2></header>`;
    const reserve = playerReserve(a, view);
    return `<header class="board-player-header"><div class="board-player-tabs" role="group" aria-label="${esc(t("players"))}">${state.players.map((p, i) => `<button type="button" data-board-player="${i}" aria-pressed="${i === view}" title="${esc(p.name)}">${playerMarker(i, true)}<span>${esc(p.name)}</span></button>`).join("")}</div><div class="board-player-resources">${metric("coin", a.coins)}${scoreButton(view)}${!a.puertoma ? `${metric("worker", reserve.w, "reserveWorkers")}${state.expansions.includes("citizens") ? metric("citizen", reserve.c, "reserveCitizens") : ""}` : ""}</div><div class="board-player-goods" role="group" aria-label="${esc(t("stockLabel"))}">${GOODS.map((g) => metric(g, a.goods[g])).join("")}</div></header>`;
  }
  function playerBoard() {
    const a = state.players[view];
    return `<section class="player-board panel" id="own-board" aria-label="${esc(a.name)}">${boardPlayerHeader(a)}${productionOverview(a)}${playerAreas(a)}${achievements(a)}${puertomaBoard(a)}<button class="mobile-market-launch" data-market>${icon("building")} ${t("market")}</button></section>`;
  }
  function achievements(a) {
    if (!a.achievements) return "";
    return `<section class="achievements"><h3>${t("achievements")}<button type="button" class="icon-button" data-achievements-help title="${esc(t("achievementHelpTitle"))}" aria-label="${esc(t("achievementHelpTitle"))}">${icon("help", 14)}</button></h3><div>${a.achievements
      .map((x) => {
        const c = achievementText(x.id, t);
        return `<article class="achievement-card ${x.completed ? "completed" : ""}"><header class="achievement-heading"><strong>${x.completed ? icon("check", 18) : ""}${esc(c.name)}</strong>${c.vp === undefined ? "" : `<span class="achievement-points" title="${esc(t("reward"))}">${metric("vp", c.vp)}</span>`}</header><small>${c.html}</small><div class="achievement-progress" aria-label="${esc(t("objectiveProgress"))}">${achievementProgress(
          state,
          view,
          x,
        )
          .map(
            ({ kind, value, target }) =>
              `<span class="${value === target ? "done" : ""}" title="${esc(t(kind === "check" ? "objectiveAction" : ["craftsman", "captain"].includes(kind) ? "objectivePhase" : "objectiveProgress"))}">${icon(kind, 16)}<b>${value}<small>/${target}</small></b></span>`,
          )
          .join("")}</div></article>`;
      })
      .join("")}</div></section>`;
  }
  function puertomaBoard(a) {
    if (!a.puertoma) return "";
    return `<section class="puertoma-board"><h3>Puertoma · ${t(state.puertoma.tracker)}</h3><p>${t("puertomaHelp")}</p><div>${metric("worker", a.puertoma.unused.w)}${metric("citizen", a.puertoma.unused.c)}<small>${t("unusedWorkers")}</small></div>${a.puertoma.reserved ? `<p>${t("reservedBuilding")}: ${t(a.puertoma.reserved)}</p>` : ""}${a.puertoma.abilities.map((x) => `<p>${t("ability")} ${x.level} · ${x.active ? icon("check", 18) : ""}${esc(x.id ? t(`ability.${x.id}`) : t("secretAbility"))}</p>`).join("")}</section>`;
  }
  function shipGraphic(sh) {
    return `<svg class="ship-art" viewBox="0 0 200 112" aria-hidden="true"><path fill="#edf0d4" stroke="#b6a37b" d="M96 6v58H42Zm10 9v49h43Z"/><path fill="#80614b" d="m12 66 17 31q75 22 143-3l18-28Z"/><path fill="none" stroke="#d7ac75" stroke-width="3" d="m28 77 144 0m-70-74v65"/>${Array.from({ length: sh.capacity }, (_, i) => `<rect x="${22 + i * (155 / sh.capacity)}" y="72" width="${Math.min(18, 140 / sh.capacity)}" height="17" rx="2" fill="${i < sh.amount ? "#e6c06f" : "#483e38"}" stroke="#bfa587"/>`).join("")}<path d="M5 105q20-10 40 0t40 0t40 0t40 0t30 0" fill="none" stroke="#9bbebc" stroke-width="2"/></svg>`;
  }
  function plantationHelp(id) {
    return `${t(id)} — ${t(id === "quarry" ? "quarryHelp" : id === "forest" ? "forestHelp" : id === "corn" ? "cornHelp" : "plantationHelp")}`;
  }
  function recruitmentCount(n) {
    return `<span class="recruitment-count" title="${esc(t("recruitmentPool"))}">${icon(!state.register.w && state.register.c ? "citizen" : "worker", 16)}${state.register.w && state.register.c ? icon("citizen", 16) : ""}<b>${n}</b></span>`;
  }
  function roleCard(r) {
    const m = state.legal.find((m) => m.type === "role" && m.id === r.id),
      selected = r.taken !== null,
      current =
        !state.finished &&
        state.tasks[0]?.kind !== "role" &&
        r.id ===
          (state.role === "adventurer"
            ? state.events.filter((e) => e.type === "role").at(-1)?.id
            : state.role),
      acting = allowed(),
      unavailable =
        acting && state.tasks[0]?.kind === "role" && !selected && !m,
      warning = m && acting ? state.roleWarnings?.[r.id] : null;
    return `<button data-role-id="${r.id}" ${unavailable ? "disabled" : ""} class="role ${roleConfirmation?.move.id === r.id ? "role-pending" : ""} ${selected ? "taken" : ""} ${current ? "current" : ""} ${m ? "available" : ""}" ${current ? 'aria-current="step"' : ""} ${selected ? `title="${esc(t(r.id))} · ${esc(state.players[r.taken].name)}${current ? ` · ${esc(t("currentRole"))}` : ""}"` : warning ? `title="${esc(t(warning.reason))}" aria-label="${esc(t(r.id))} — ${esc(t(warning.reason))}"` : ""} ${m && acting ? `data-move="${encode(m)}"` : `data-role="${r.id}"`}>${current ? `<small class="role-status">${t("currentRole")}</small>` : ""}${warning ? `<span class="role-warning" aria-hidden="true">${icon("warning", 15)}</span>` : ""}<span class="role-icon">${icon(r.id === "adventurer2" ? "adventurer" : r.id, 32)}${r.coins ? `<span class="role-coins">${metric("coin", r.coins)}</span>` : ""}</span><b>${t(r.id)}</b>${r.id === "recruiter" && m ? `<span class="role-recruits">${recruitmentCount(recruitmentShares(state, seat)[seat])}${recruitmentBonus(state, seat) ? ` <span title="${esc(t("privilege"))}">+${metric("worker", recruitmentBonus(state, seat))}</span>` : ""}</span>` : ""}${selected ? playerMarker(r.taken) : ""}</button>`;
  }
  function recruitmentPreview() {
    const shares = recruitmentShares(state, seat);
    const owner = state.players[seat];
    const bonus = recruitmentBonus(state, seat);
    return `<section class="recruitment-preview"><h3>${icon("recruiter", 20)}${t("recruitmentPool")}</h3><div class="recruitment-shares">${state.players.map((p, i) => `<span>${playerMarker(i, true)}<b>${esc(p.name)}</b>${recruitmentCount(shares[i])}</span>`).join("")}</div>${bonus ? `<p>${t("privilege")} · ${esc(owner.name)} +${metric("worker", bonus)}</p>` : ""}</section>`;
  }
  function sharedBoard() {
    const festivalTag = desktopLayout.matches ? "section" : "details";
    const festivalHeadingTag = desktopLayout.matches ? "header" : "summary";
    const acting = allowed(),
      task = state.tasks[0];
    return `<section class="shared-board"><div class="roles">${state.roles
      .map(roleCard)
      .join(
        "",
      )}<button type="button" class="role role-help" data-roles-help title="${esc(t("rolesHelp"))}" aria-label="${esc(t("rolesHelp"))}">${icon("help", 32)}</button></div><div class="recruitment-pool" role="group" aria-label="${esc(t("recruitmentPool"))}"><strong>${icon("recruiter", 20)}${t("recruitmentPool")}</strong>${metric("worker", state.register.w, "registerWorkers")}${state.register.c ? metric("citizen", state.register.c, "registerCitizens") : ""}</div><div class="port panel"><header><h2>${t("harborTitle")}</h2><div class="vp-supply-status">${state.endReason && !state.finished ? `<span class="final-round-badge">${t("finalRound")}</span>` : ""}${state.endReason && !state.finished && state.vpSupply <= 0 ? "" : metric("vp", Math.max(0, state.vpSupply), "vpSupply")}</div></header><div class="goods-supply" role="group" aria-label="${esc(t("goodsSupply"))}"><strong>${t("goodsSupply")}</strong>${GOODS.map((g) => `<span class="supply-good ${state.supply[g] === 0 ? "depleted" : ""}">${metric(g, state.supply[g])}</span>`).join("")}</div><div class="ships">${state.ships.map((sh, i) => `<article class="ship ${sh.amount === sh.capacity ? "full" : ""}">${shipGraphic(sh)}<div>${sh.good ? icon(sh.good, 25) : icon("ship", 25)}<b>${sh.amount}<small> / ${sh.capacity}</small></b></div></article>`).join("")}</div><div class="trade-row"><span>${icon("trader", 18)} ${t("tradingHouse")}</span>${Array.from({ length: 4 }, (_, i) => `<span class="trade-slot">${state.trade[i] ? icon(state.trade[i], 26) : "·"}</span>`).join("")}</div></div><section class="plantation-supply"><header>${icon("planter", 20)}<h3>${t("plantedOffer")}</h3></header><div class="estate-offer">${state.offer
      .map((id, i) => {
        const m = state.legal.find(
          (m) => m.type === "plant" && m.id === id && !m.forest,
        );
        return `<button class="offer ${id}" ${m && acting ? `data-move="${encode(m)}"` : `data-plantation-info="${id}"`} title="${esc(plantationHelp(id))}">${icon(GOODS.includes(id) ? `field-${id}` : id, 32)}<span>${t(id)}</span></button>`;
      })
      .join("")}${(() => {
      const m = state.legal.find(
        (m) => m.type === "plant" && m.id === "quarry",
      );
      return `<button class="offer quarry" ${m && acting ? `data-move="${encode(m)}"` : 'data-plantation-info="quarry"'} title="${esc(plantationHelp("quarry"))}">${icon("quarry", 28)}<span>${t("quarry")}</span><small>${state.quarries}</small></button>`;
    })()}${acting && task.kind === "plant" && state.legal.some((m) => m.forest) ? `<button data-forests title="${esc(plantationHelp("forest"))}">${icon("forest")} ${t("forest")}</button>` : ""}</div></section>${state.festivals.length ? `<${festivalTag} class="festival-section compact-section" ${sectionOpen("festival") ? "open" : ""} aria-label="${t("festival")}"><${festivalHeadingTag} class="festival-section-heading" data-section="festival"><h3>${icon("festival", 20)}${t("festival")} <small>${state.festivals.filter((f) => f.claimed !== undefined).length}/${state.festivals.length}</small></h3><small>${t("sharedObjectives")}</small></${festivalHeadingTag}><div class="festival-strip">${state.festivals.map(festivalCard).join("")}</div></${festivalTag}>` : ""}</section>`;
  }
  function cityFootprint() {
    return `<span class="city-footprint" role="img" title="${esc(t("twoCitySpaces"))}" aria-label="${esc(t("twoCitySpaces"))}">${icon("cityFootprint", 24)}</span>`;
  }
  function quarryLimit(b) {
    const limit = b.size === 2 ? 4 : b.vp;
    const label = `${t("quarryDiscountLimit")} : ${limit}`;
    return `<span class="quarry-limit" title="${esc(label)}" aria-label="${esc(label)}">${icon("quarry", 16)}<small>−${limit}</small></span>`;
  }
  function buildingSlots(b) {
    return `<span class="capacity-slots" title="${esc(`${t("workerSpaces")} : ${b.workers}`)}" aria-label="${esc(`${t("workerSpaces")} : ${b.workers}`)}">${Array.from({ length: b.workers }, () => `<span>${icon("worker", 17)}</span>`).join("")}</span>`;
  }
  function buildingEffect(id, html = false) {
    const b = B[id];
    if (b.good && b.good !== "tailor") {
      const message = `${t("productionCapacity")} : ${b.workers} ${t(b.good)}. ${t("matchingWorkers")}`;
      return html
        ? `${richText(`${t("productionCapacity")} : {${b.good}:${b.workers}}.`, t.catalog)} ${esc(t("matchingWorkers"))}`
        : message;
    }
    return html ? t.effectHtml(id) : t.effect(id);
  }
  function playerReserve(p, i) {
    return i === seat &&
      draft &&
      state.tasks[0]?.kind === "assign" &&
      state.tasks[0]?.p === seat
      ? remaining()
      : p.reserve;
  }
  function playerCard(p, i) {
    const order =
      ((i - state.governor + state.players.length) % state.players.length) + 1;
    const goods = GOODS.filter((g) => p.goods[g] > 0);
    const reserve = playerReserve(p, i);
    const people =
      !p.puertoma && (i === seat || reserve.w || reserve.c)
        ? `<span class="player-card-reserve">${metric("worker", reserve.w, "reserveWorkers")}${reserve.c ? metric("citizen", reserve.c, "reserveCitizens") : ""}</span>`
        : "";
    const completed = `<span class="player-card-objectives">${state.festivals?.length ? metric("festival", state.festivals.filter((f) => f.claimed === i).length, "festival") : ""}${p.achievements ? metric("achievement", p.achievements.filter((c) => c.completed === true).length, "achievements") : ""}</span>`;
    const avatar = playerAvatar(i);
    const identity = `<span class="player-card-portrait${avatar ? " has-avatar" : ""}">${avatar}${playerMarker(i, true)}</span>`;
    const stock = goods.length
      ? `<span class="player-card-goods" title="${esc(t("stockLabel"))}">${goods.map((g) => metric(g, p.goods[g])).join("")}</span>`
      : "";
    return `<div data-player="${i}" class="player-tab ${i === view ? "selected" : ""} ${(state.currentPlayers ?? [state.tasks[0]?.p]).includes(i) ? "turn" : ""}"><span class="player-card-top"><button type="button" class="player-name" title="${esc(p.name)}" aria-pressed="${i === view}">${identity}<span class="player-name-text">${esc(p.name)}</span>${i === state.governor ? icon("governor", 18) : ""}${playerBadge(i)}</button><span class="round-order" title="${esc(t("roundOrder"))}" aria-label="${esc(t("roundOrder"))}: ${order}">${order}</span></span><span class="player-card-resources"><span class="player-card-score">${metric("coin", p.coins)}${scoreButton(i)}</span>${people}${stock}${completed}</span></div>`;
  }
  function playerSummary() {
    const a = state.players[seat];
    if (!a) return "";
    const reserve = playerReserve(a, seat);
    const stat = (id, n, label) =>
      `<span class="summary-stat" title="${esc(`${t(label)} : ${n}`)}" aria-label="${esc(`${t(label)} : ${n}`)}">${metric(id, n)}</span>`;
    return `<aside class="player-summary" hidden aria-label="${esc(t("playerSummary"))}"><div class="summary-owner"><strong>${playerMarker(seat, true)}${esc(a.name)}</strong><span class="summary-stock">${stat("coin", a.coins, "coins")}${scoreButton(seat)}${stat("worker", reserve.w, "reserveWorkers")}${state.expansions.includes("citizens") ? stat("citizen", reserve.c, "reserveCitizens") : ""}</span></div><div class="summary-goods">${GOODS.map((g) => stat(g, a.goods[g], g)).join("")}</div></aside>`;
  }
  function market() {
    const task = state.tasks[0],
      isDraft = task?.kind === "draft",
      ids = isDraft
        ? [
            ...new Set(
              state.legal.filter((m) => m.type === "draft").map((m) => m.id),
            ),
            ...Object.keys(state.market),
          ]
        : Object.keys(state.market);
    return `<section class="building-market panel"><header><h2>${isDraft ? t("chooseDraft") : t("market")}</h2><span>${icon("building")}</span></header><div class="market-grid">${ids
      .filter((id) => isDraft || state.market[id] > 0)
      .sort((a, b) => B[a].cost - B[b].cost || a.localeCompare(b))
      .map((id) => {
        const b = B[id],
          m = state.legal.find(
            (m) =>
              (isDraft ? m.type === "draft" : m.type === "build") &&
              m.id === id,
          ),
          n = state.market[id] ?? (state.players.length === 2 ? 1 : b.copies);
        const price =
          !isDraft && task?.kind === "build" && Number.isInteger(seat)
            ? cost(state, seat, id)
            : b.cost;
        const stock =
          n === 0
            ? t("soldOut")
            : `${n} ${t(n === 1 ? "stockAvailableOne" : "stockAvailable")}`;
        return `<button class="bcard ${b.good ? "production" : "commercial"} ${isTurn() && ["build", "draft"].includes(task?.kind) ? (m ? "affordable" : "unavailable") : ""} ${!n ? "sold-out" : ""}" data-building="${id}" aria-description="${esc(stock)}" ${!n && !m ? 'aria-disabled="true"' : ""}>
          <span class="bcard-title">${buildingPictogram(id, 30)}<strong>${t(id)}${b.good && b.good !== "tailor" ? `<small class="building-kind">${t("productionBuilding")}</small>` : ["smallWarehouse", "largeWarehouse", "storehouse"].includes(id) ? `<small class="building-kind">${t("storageBuilding")}</small>` : ""}</strong></span>
          <span class="bcard-cost"><span title="${esc(`${t("cost")} : ${price}`)}" aria-label="${esc(`${t("cost")} : ${price}`)}">${metric("coin", price)}</span></span>
          <span class="bcard-effect">${buildingSymbols(id, t)}</span>
          <span class="bcard-stats"><span class="bcard-points">${pointsBadge(b.vp)}${b.size === 2 ? cityFootprint() : ""}</span>${buildingSlots(b)}</span>
          ${n > 1 ? `<span class="building-stock-count" role="img" title="${esc(stock)}" aria-label="${esc(stock)}">${n}</span>` : ""}
        </button>`;
      })
      .join("")}</div></section>`;
  }
  function confirmation() {
    if (!allowed()) return "";
    const task = state.tasks[0];
    let confirm = "";
    if (task.kind === "assign") {
      const rest = remaining(),
        a = state.players[seat],
        capacity =
          a.estates.filter((e) => e.id !== "forest").length +
          sum(a.buildings.map((b) => B[b.id].workers)),
        assigned = sum(
          [...draft.estates, ...draft.buildings].map((x) => x.w + x.c),
        ),
        valid = assigned === Math.min(capacity, assigned + rest.w + rest.c);
      confirm = `<button class="primary" data-confirm-assign ${valid ? "" : "disabled"}>${icon("check")} ${t("confirm")}</button>`;
    }
    if (task.kind === "poach")
      confirm = `<button class="primary" data-confirm-poach>${icon("check")} ${t("confirm")}</button>`;
    if (task.kind === "bonusAssign") {
      const a = state.players[seat];
      const spaces =
        a.estates.reduce(
          (n, x) => n + (x.id === "forest" ? 0 : 1 - x.w - x.c),
          0,
        ) + a.buildings.reduce((n, x) => n + B[x.id].workers - x.w - x.c, 0);
      const valid = draft.targets.length === Math.min(task.remaining, spaces);
      confirm = `<button class="primary" data-confirm-bonus ${valid ? "" : "disabled"}>${icon("check")} ${t("confirm")}</button>`;
    }
    if (task.kind === "store") {
      const n = sum(
        GOODS.filter((g) => !draft.types.includes(g)).map(
          (g) => draft.goods[g],
        ),
      );
      confirm = `<button class="primary" data-confirm-store ${n <= 1 + (has("storehouse") ? 3 : 0) ? "" : "disabled"}>${icon("check")} ${t("confirm")} ${goodsRow(draft.goods) || metric("storage", 0)}</button>`;
    }
    return confirm;
  }
  function bottom() {
    if (state.finished)
      return `<div class="action-dock"><strong>${t("finished")}</strong><button class="primary" data-scores>${t("finalScore")}</button></div>`;
    if (roleConfirmation && isTurn()) {
      const m = roleConfirmation.move;
      const warning = state.roleWarnings?.[m.id];
      return `<div class="action-dock"><div class="dock-prompt" aria-live="polite">${icon(m.id, 26)}<strong>${t(m.id)}</strong>${warning ? `<small>${icon("warning", 16)} ${t.html(warning.reason)}</small>` : ""}</div><div class="dock-controls"><button type="button" data-cancel-role>${t("chooseAnotherRole")}</button><button type="button" class="primary" data-confirm-role>${icon("check")} ${t("confirm")}${rewardPreview(m)}</button></div></div>`;
    }
    const can = isTurn(),
      task = state.tasks[0],
      pass = state.legal.find((m) => m.type === "pass" && !m.decline?.length);
    let choices = "";
    if (can) {
      const moves = actionMoves();
      if (["build", "draft"].includes(task.kind))
        choices = `<button class="primary" data-market>${icon("building")} ${t("market")}</button>`;
      else if (
        [
          "role",
          "plant",
          "assign",
          "bonusAssign",
          "poach",
          "store",
          "achievementChoose",
          "achievementDraft",
        ].includes(task.kind) ||
        moves.length > 3
      ) {
        const label =
          {
            role: "roleChoices",
            plant: "plantationChoices",
            assign: "editAssignment",
            bonusAssign: "editAssignment",
            poach: "editAssignment",
            store: "editStorage",
            achievementChoose: "achievements",
            achievementDraft: "achievements",
          }[task.kind] ?? "chooseAction";
        choices = `<button class="primary" data-actions>${icon({ role: "governor", plant: "planter", assign: "worker", bonusAssign: "worker", store: "storage", achievementChoose: "festival", achievementDraft: "festival" }[task.kind] ?? state.role ?? "check")} ${t(label)}</button>`;
      } else choices = moves.map(actionButton).join("");
    }
    const special =
      enabled && state.legal.some((m) => m.type === "bohio")
        ? `<button class="icon-button" data-bohio title="${esc(t("bohioMove"))}">${icon("worker")}</button>`
        : "";
    const confirm = confirmation();
    const passControl =
      pass && can && task.kind !== "poach"
        ? moveButton(
            pass,
            t(task?.kind === "trade" && task.acted ? "finish" : "pass"),
            "pass",
            "quiet dock-pass",
          )
        : "";
    const order =
      state.legal.some((m) => m.type === "orderedPlacement") && can
        ? moveButton(
            { type: "orderedPlacement" },
            t("orderedPlacement"),
            "governor",
            "quiet dock-order",
          )
        : "";
    const hostUndoControl = hostUndoVisible()
      ? `<button type="button" class="move quiet dock-host-undo" data-host-undo ${pending || hostUndoPending ? "disabled" : ""}>${icon("undo", 20)}<span>${esc(t("undo"))}</span>${typeof hostUndo.expiresAt === "number" ? `<span class="undo-countdown" aria-hidden="true">${esc(formatUndoCountdown(hostUndo.expiresAt))}</span>` : ""}</button>`
      : "";
    const edit =
      enabled && state.canEditPlacement
        ? moveButton(
            { type: "editPlacement" },
            t("editPlacement"),
            "worker",
            "quiet dock-edit-placement",
          )
        : "";
    const editProduction =
      enabled && state.canEditProduction
        ? moveButton(
            { type: "editProduction" },
            t("editProduction"),
            "edit",
            "quiet dock-edit-production",
          )
        : "";
    const controls =
      special +
      hostUndoControl +
      edit +
      editProduction +
      choices +
      confirm +
      passControl +
      order;
    const compact = (controls.match(/<button\b/g)?.length ?? 0) <= 1;
    return `<div class="action-dock${compact ? " action-dock-compact" : ""}"><div class="dock-prompt" aria-live="polite">${icon(task?.kind === "role" ? "governor" : (state.role ?? "building"), 26)}<strong>${title()}</strong></div><div class="dock-controls">${controls}</div></div>`;
  }
  function openActions() {
    if (!allowed()) return;
    if (["assign", "bonusAssign", "poach"].includes(state.tasks[0].kind)) {
      view = seat;
      render();
    }
    actionContext = draftKey;
    show(
      title(),
      actionPanel(),
      state.tasks[0]?.kind === "bonusAssign" ? "bonus-placement" : "actions",
    );
  }
  let summaryFrame = 0;
  let observedDock;
  const dockObserver = new ResizeObserver(([entry]) => {
    shell.style.setProperty(
      "--dock-height",
      `${entry.target.getBoundingClientRect().height}px`,
    );
  });
  function updateSummaryVisibility() {
    const summary = content.querySelector(".player-summary");
    const strip = content.querySelector(".player-strip");
    if (!summary || !strip) return;
    const card = strip.querySelector(`[data-player="${seat}"]`);
    summary.hidden = !card || card.getBoundingClientRect().bottom > 0;
  }
  function scheduleSummaryVisibility() {
    if (summaryFrame) return;
    summaryFrame = requestAnimationFrame(() => {
      summaryFrame = 0;
      updateSummaryVisibility();
    });
  }
  function render(s, awaitingMove = false) {
    if (s) {
      // Present the bonus-taking version of every action, including dialogs.
      // Keep engine support for declined bonuses so historical moves still replay.
      s = { ...s, legal: s.legal.filter((m) => !m.decline?.length) };
      state = s.finished
        ? {
            ...s,
            results: s.results ?? s.players.map((_, i) => scoreBreakdown(s, i)),
          }
        : s;
      pending = awaitingMove;
      hostUndoPending = false;
    }
    if (!state) return;
    if (s) chatView?.refresh();
    if (
      roleConfirmation &&
      (!enabled ||
        seat !== roleConfirmation.seat ||
        state.historyLength !== roleConfirmation.historyLength ||
        !state.legal.some(
          (m) => m.type === "role" && m.id === roleConfirmation.move.id,
        ))
    )
      hide(modal);
    view = Math.min(view, state.players.length - 1);
    draftInit();
    const html = `<div class="pr-content"><header class="game-header"><div class="wordmark"><span>PUERTO RICO</span><small>${t("metadata.subtitle")}</small></div><span class="round-indicator">${t("round")} <b>${state.round}</b></span><nav>${["rules", "journal", ...(chat && !preferences.analysis ? ["chat"] : [])].map((id) => `<button class="icon-button" data-panel="${id}" title="${esc(t(id))}" aria-label="${esc(t(id))}">${icon(id)}${id === "chat" ? '<span class="chat-unread" aria-hidden="true" hidden></span>' : ""}</button>`).join("")}</nav></header><div class="player-strip${state.players.length > 3 ? " many-players" : ""}">${state.players.map(playerCard).join("")}</div>${playerSummary()}${localControls ? `<div class="local-controls"><span>${t("local")}</span><button data-local="undo" title="${esc(t("undo"))}" aria-label="${esc(t("undo"))}">${icon("undo", 18)}</button><button data-local="opponents" title="${esc(t("opponents"))}" aria-label="${esc(t("opponents"))}">${icon("pass", 18)}</button><button data-local="reset" title="${esc(t("newGame"))}" aria-label="${esc(t("newGame"))}">${icon("reset", 18)}</button>${FORCE_DARK_THEME ? "" : `<button data-local="dark" title="${esc(t("toggleTheme"))}" aria-label="${esc(t("toggleTheme"))}">${icon("dark", 18)}</button>`}</div>` : ""}<div class="board-layout">${sharedBoard()}${playerBoard()}${market()}</div>${bottom()}</div>`;
    morphdom(content, html, {
      childrenOnly: true,
      onBeforeElUpdated(from, to) {
        return !from.isEqualNode(to);
      },
    });
    // Reveal the selected tab horizontally without scrolling the board/page.
    const tabs = content.querySelector(".board-player-tabs"),
      selectedTab = tabs?.querySelector('[aria-pressed="true"]');
    if (selectedTab) {
      const row = tabs.getBoundingClientRect(),
        tab = selectedTab.getBoundingClientRect();
      if (tab.left < row.left + 4) tabs.scrollLeft += tab.left - row.left - 4;
      else if (tab.right > row.right - 4)
        tabs.scrollLeft += tab.right - row.right + 4;
    }
    if (pending)
      for (const button of content.querySelectorAll(".action-dock button"))
        button.disabled = true;
    updateSummaryVisibility();
    updateChatBadge();
    updateHostUndoCountdown();
    syncHostUndoTimer();
    const dock = content.querySelector(".action-dock");
    if (dock !== observedDock) {
      dockObserver.disconnect();
      if (dock) dockObserver.observe(dock);
      observedDock = dock;
    }
    if (modal.open && modalMode === "comparison")
      body.innerHTML = productionComparison();
    if (modal.open && modalMode === "bonus-placement") {
      if (!isTurn() || state.tasks[0]?.kind !== "bonusAssign") hide(modal);
      else
        morphdom(body, `<div class="modal-body">${actionPanel()}</div>`, {
          childrenOnly: true,
        });
    }
    if (modal.open && modalMode === "actions") {
      if (!allowed() || actionContext !== draftKey) hide(modal);
      else {
        modal.querySelector("h2").textContent = title();
        morphdom(body, `<div class="modal-body">${actionPanel()}</div>`, {
          childrenOnly: true,
        });
      }
    }
    if (modal.open && modalMode === "journal") {
      scrollLog = body.scrollTop;
      body.innerHTML = journal();
      body.scrollTop = scrollLog;
    }
    if (modal.open && modalMode === "score") {
      if (!Number.isFinite(state.players[scorePlayer]?.vp)) hide(modal);
      else {
        modal.querySelector("h2").textContent =
          `${t("vp")} · ${state.players[scorePlayer].name}`;
        morphdom(
          body,
          `<div class="modal-body">${scoreContent(state, scorePlayer, t)}</div>`,
          {
            childrenOnly: true,
            onBeforeElUpdated(from, to) {
              if (from.tagName === "DETAILS" && from.open) to.open = true;
            },
          },
        );
      }
    }
  }
  function roleReference(id) {
    const solo = id === "smuggler" || id.startsWith("adventurer");
    const privilege = t.rolePrivilege(id);
    return `<article class="role-reference"><h3>${icon(id.startsWith("adventurer") ? "adventurer" : id, 32)}${t(id)}</h3><div><small>${t(solo ? "chooserOnly" : "everyone")}</small>${
      id === "smuggler"
        ? `<ul class="smuggler-effects">${[
            ["raid", "smugglerRaidHelp"],
            ["plunder", "smugglerPlunderHelp"],
            ["poach", "smugglerPoachHelp"],
          ]
            .map(
              ([action, help]) => `<li><b>${t(action)}</b> — ${t(help)}</li>`,
            )
            .join("")}<li><b>${t("capture")}</b></li></ul>`
        : `<p>${t.roleActionHtml(id)}</p>`
    }${id === "recruiter" ? `<p>${t("ruleWorkerPool")}</p>` : ""}${id === "trader" ? `<div class="trade-prices"><small>${t("baseSalePrices")}</small><div>${GOODS.map((good, price) => `<span title="${esc(t(good))}">${icon(good, 22)}${icon("arrow", 14)}${metric("coin", price)}</span>`).join("")}</div></div>` : ""}</div>${privilege ? `<div class="role-privilege"><small>${t(solo ? "roleNote" : "privilege")}</small><p>${t.rolePrivilegeHtml(id)}</p></div>` : ""}</article>`;
  }
  function confirmRole(m) {
    // Normal roles already have an action to confirm.
    // Adventurer pays immediately; keep its confirmation and existing warnings.
    if (!m.id.startsWith("adventurer") && !state.roleWarnings?.[m.id])
      return false;
    hide(modal);
    roleConfirmation = { move: m, seat, historyLength: state.historyLength };
    render();
    return true;
  }
  function rolesHelp() {
    const roles = [
      ...new Set(
        state.roles.map(({ id }) => (id === "adventurer2" ? "adventurer" : id)),
      ),
    ];
    return `<p class="roles-help-intro">${t("rolesHelpIntro")}</p><div class="role-reference-list">${roles.map(roleReference).join("")}</div>`;
  }
  function journal() {
    return journalContent(state, t, { automatedSetup });
  }
  function buildingInfo(id) {
    marketReturn =
      modal.open && modalMode === "market"
        ? { id, scroll: body.scrollTop }
        : null;
    const b = B[id],
      moves = state.legal.filter(
        (m) =>
          ["build", "draft"].includes(m.type) &&
          m.id === id &&
          showBuildingPayment(state.players[seat], m),
      );
    show(
      t(id),
      `<div class="building-detail">${buildingPictogram(id, 56)}<div class="building-detail-stats"><span><small>${t("cost")}</small>${metric("coin", b.cost)}${quarryLimit(b)}</span><span><small>${t("printedPoints")}</small>${metric("vp", b.vp)}</span><span><small>${t("workerSpaces")}</small>${buildingSlots(b)}</span></div></div><p>${id === "monument" ? t("noSpecialEffect") : buildingEffect(id, true)}</p>${b.size === 2 ? cityFootprint() : ""}${moves.length && allowed() ? `<div class="action-choices action-editor-footer">${moves.map((m) => moveButton(m, `${t(m.type === "draft" ? "selected" : "buyBuilding")} ${metric("coin", m.type === "draft" ? b.cost : cost(state, seat, id, m))}${m.worker ? ` − ${icon(m.worker.kind === "c" ? "citizen" : "worker")} ${targetLabel(m.worker.key)}` : ""}${m.good ? ` − ${icon(m.good)}` : ""}${m.point ? ` − ${metric("vp", 1)}` : ""}`, "check", "primary")).join("")}</div>` : ""}`,
      "building",
    );
  }
  function festivalCard(f, i) {
    const claimed = f.claimed !== undefined;
    const glyph =
      {
        produce: "craftsman",
        farmProduce: "planter",
        estates: "planter",
        build: "building",
        ship: "ship",
        dispatchBig: "ship",
        dispatchSmall: "ship",
        tradeFull: "trader",
      }[f.goal] ?? "festival";
    return `<button data-festival="${i}" class="festival ${claimed ? "claimed" : ""}"><span class="festival-heading"><span class="festival-emblem">${icon(claimed ? "check" : glyph, 25)}</span><strong>${t(f.id)}</strong>${icon("help", 15)}</span><span class="festival-condition">${festivalCondition(f, true)}</span><span class="festival-card-bottom"><span class="festival-reward" title="${esc(t("reward"))}"><span class="festival-reward-symbol" role="img" aria-label="${esc(t("reward"))}">${icon("reward", 17)}</span><span>${festivalReward(f)}</span></span>${claimed ? `<span class="festival-claimed">${icon("check", 14)}${esc(state.players[f.claimed].name)}</span>` : festivalReserved(f, true)}</span></button>`;
  }
  function festivalCondition(f, compact = false) {
    const player = state.players[seat];
    // Claimed cards describe the won objective, not the viewer's current progress.
    const progress = f.claimed === undefined && player;
    const targets = (ids, amounts, fields = false) => {
      const counts = {};
      ids.forEach((id, i) => {
        counts[id] = (counts[id] ?? 0) + (amounts?.[i] ?? f.amount ?? 1);
      });
      return `<span class="festival-targets">${Object.entries(counts)
        .map(([id, n]) => {
          let owned;
          if (progress && fields)
            owned = player.estates.filter((e) => e.id === id).length;
          else if (progress && ["produce", "farmProduce"].includes(f.goal))
            owned =
              state.role === "craftsman"
                ? (state.production?.[seat]?.[id] ?? 0)
                : 0;
          else if (progress && f.goal === "ship")
            owned =
              state.role === "captain" ? (state.shipped?.[seat]?.[id] ?? 0) : 0;
          const complete = owned !== undefined && owned >= n;
          return `<span${complete ? ' class="requirement-complete"' : ""}>${icon(fields ? `field-${id}` : id, 20)}<b>${owned === undefined ? n : `${owned}/${n}`}</b> ${esc(t(id))}${complete ? icon("check", 14) : ""}</span>`;
        })
        .join("")}</span>`;
    };
    const goods = targets(f.targets.goods, f.amounts);
    const estates = targets(f.targets.estates, null, true);
    const row = (label, content) =>
      `<span class="festival-requirement"><span>${t.html(compact ? ({ festivalProduce: "festivalProduceShort", festivalEstates: "festivalEstatesShort", festivalBuild: "festivalBuildShort", festivalBigShip: "festivalBigShipShort", festivalSmallShip: "festivalSmallShipShort", festivalTrade: "festivalTradeShort", festivalShip: "festivalShipShort" }[label] ?? label) : label)}</span>${content}</span>`;
    if (f.goal === "estates") return row("festivalEstates", estates);
    if (f.goal === "produce") return row("festivalProduce", goods);
    if (f.goal === "farmProduce")
      return row("festivalEstates", estates) + row("festivalProduce", goods);
    if (f.goal === "build")
      return row(
        "festivalBuild",
        `<span class="festival-targets"><span>${buildingPictogram(f.targets.building, 24)}<b>${esc(t(f.targets.building))}</b></span></span>`,
      );
    if (f.goal === "ship") return row("festivalShip", goods);
    if (f.goal === "tradeFull") return row("festivalTrade", goods);
    return row(
      f.goal === "dispatchBig" ? "festivalBigShip" : "festivalSmallShip",
      goods,
    );
  }
  function festivalReserved(f, compact = false) {
    if (f.claimed !== undefined || !f.targets.goods.length) return "";
    const counts = {};
    for (const good of f.targets.goods) counts[good] = (counts[good] ?? 0) + 1;
    if (compact)
      return `<span class="festival-reserved compact" title="${esc(t("festivalReservedHelp"))}"><span role="img" aria-label="${esc(t("reservedGoodsShort"))}">${icon("lock", 16)}</span>${Object.entries(
        counts,
      )
        .map(([good, n]) => metric(good, n))
        .join("")}</span>`;
    return `<span class="festival-reserved" title="${esc(t("festivalReservedHelp"))}"><small>${t("festivalReserved")}</small><span>${Object.entries(
      counts,
    )
      .map(([good, n]) => metric(good, n))
      .join(
        "",
      )}${icon("arrow", 14)}<small>${t("festivalReturn")}</small></span></span>`;
  }
  function festivalReward(f) {
    return `${f.reward.coins ? metric("coin", f.reward.coins) : ""}${f.reward.vp ? metric("vp", f.reward.vp) : ""}${f.reward.workers ? metric("worker", f.reward.workers) : ""}`;
  }
  function festivalInfo(i) {
    const f = state.festivals[i];
    show(
      t(f.id),
      `<div class="festival-condition">${festivalCondition(f)}</div><h3>${t("reward")}</h3><div>${festivalReward(f)}</div>${festivalReserved(f)}${f.claimed === undefined && f.targets.goods.length ? `<p>${t("festivalReservedHelp")}</p>` : ""}${f.claimed !== undefined ? `<p>${t("claimed")} ${esc(state.players[f.claimed].name)}</p>` : ""}`,
    );
  }
  function scores() {
    show(
      t("finalScore"),
      `<div class="scores">${(state.results ?? [])
        .map(
          (r, i) =>
            `<article><header><h3>${esc(state.players[i].name)}</h3>${scoreButton(i, r.total)}</header><p>${t("tokens")} <b>${r.tokens}</b></p><p>${t("scoreBuildings")} <b>${r.buildings}</b></p><p>${t("citizens")} <b>${r.citizens}</b></p>${Object.entries(
              r.bonus,
            )
              .map(([id, n]) => `<p>${t(id)} <b>${n}</b></p>`)
              .join(
                "",
              )}<p>${t("tie")} <b>${r.tie}</b></p><button type="button" data-score="${i}">${t("scoreDetails")}</button></article>`,
        )
        .join("")}</div>`,
    );
  }
  function howToPlay() {
    const hasExpansion = (id) => state.expansions.includes(id);
    const smuggler = hasExpansion("smuggler");
    const adventurer = state.roles.some((r) => r.id.startsWith("adventurer"));
    const citizens = hasExpansion("citizens");
    const section = (pictogram, title, content) =>
      `<section><h3>${icon(pictogram)}${t(title)}</h3>${content}</section>`;
    const paragraph = (key) => `<p>${t.html(key)}</p>`;
    const roundSteps = [
      ["ruleChooseTitle", t.html("ruleChoose")],
      ["ruleFollowTitle", t.html("ruleFollow")],
      [
        "ruleNextTitle",
        t.html(state.players.length === 2 ? "ruleNextTwo" : "ruleNext"),
      ],
      [
        "ruleResetTitle",
        `${t.html("ruleReset")}${smuggler ? ` ${t.html("ruleSmugglerCoin")}` : ""}`,
      ],
    ];
    const chain = [
      ["planter", "rulePlantStep"],
      ["builder", "ruleBuildStep"],
      ["recruiter", "ruleRecruitStep"],
      ["craftsman", "ruleProduceStep"],
    ];
    const extras = [
      citizens ? section("citizen", "citizens", paragraph("ruleCitizens")) : "",
      smuggler
        ? section(
            "smuggler",
            "smuggler",
            paragraph("ruleSmuggler") + paragraph("smugglerPoachHelp"),
          )
        : "",
      adventurer
        ? section("adventurer", "adventurer", paragraph("ruleAdventurer"))
        : "",
      hasExpansion("achievements")
        ? section(
            "vp",
            "achievements",
            paragraph(state.puertoma ? "puertomaHelp" : "achievementHelp"),
          )
        : "",
      state.puertoma
        ? section("worker", "puertoma", paragraph("puertomaHelp"))
        : "",
      state.festivals.length
        ? section("festival", "festival", paragraph("ruleFestival"))
        : "",
    ].join("");
    return `<div class="rules-content">
      ${section("vp", "ruleGoalTitle", paragraph("ruleGoal"))}
      ${section("governor", "ruleRoundTitle", `<ol class="rules-round">${roundSteps.map(([title, text]) => `<li><strong>${t(title)}</strong><p>${text}</p></li>`).join("")}</ol>${paragraph(smuggler || adventurer ? "ruleOptional" : "ruleOptionalBase")}`)}
      ${section("recruiter", "recruiter", paragraph("ruleWorkerPool"))}
      ${section("sugar", "ruleProductionTitle", `${paragraph("ruleProductionIntro")}<ol class="rules-chain">${chain.map(([role, text]) => `<li>${icon(role, 28)}<div><strong>${t(role)}</strong><p>${t.html(text)}</p></div></li>`).join("")}</ol>${paragraph("ruleProduction")}${paragraph("ruleActivation")}`)}
      ${section("ship", "ruleGoodsTitle", `<div class="rules-goods"><div><h4>${icon("coin")}${t("ruleSellTitle")}</h4>${paragraph("ruleSell")}</div><div><h4>${icon("vp")}${t("ruleShipTitle")}</h4>${paragraph("ruleShip")}</div></div>${paragraph("ruleShipLimits")}`)}
      <aside class="rules-tip"><strong>${t("ruleTimingTitle")}</strong>${paragraph("ruleTiming")}</aside>
      ${extras ? `<div class="rules-edition"><h3>${t("ruleEditionTitle")}</h3>${extras}</div>` : ""}
      <p class="rules-reference">${t(hasExpansion("new-buildings") || citizens ? "ruleDraft" : "ruleDetails")}</p>
      ${section("vp", "ruleEndTitle", `${paragraph("ruleEnd")}${paragraph(citizens ? "ruleEndCitizens" : "ruleEndWorkers")}${paragraph("ruleScore")}${citizens ? paragraph("ruleScoreCitizens") : ""}`)}
    </div>`;
  }
  async function send(m) {
    if (
      !allowed() &&
      !(
        enabled &&
        !pending &&
        ((m.type === "editPlacement" && state.canEditPlacement) ||
          (m.type === "editProduction" && state.canEditProduction) ||
          (m.type === "bohio" &&
            state.legal.some((x) => JSON.stringify(x) === JSON.stringify(m))))
      )
    )
      return;
    pending = true;
    error.hidden = true;
    render();
    try {
      await onMove(m);
      if (
        modal.open &&
        modalMode !== "journal" &&
        !(m.type === "bonusAssign" && state.tasks[0]?.kind === "bonusAssign")
      )
        hide(modal);
    } catch (err) {
      error.textContent = t("error");
      error.hidden = false;
    } finally {
      pending = false;
      render();
    }
  }
  function click(event) {
    const el = event.target.closest("button");
    const summary = event.target.closest("summary[data-section]");
    if (summary && !el) {
      const open = !summary.parentElement.open;
      if (summary.dataset.section === "production" && desktopLayout.matches) {
        desktopProductionOpen = open;
        try {
          localStorage.setItem(productionPreference, String(open));
        } catch {
          /* Keep the choice for this session when storage is blocked. */
        }
      } else {
        expandedSections.set(summary.dataset.section, open);
      }
      return; // Native details interaction supports touch and keyboard.
    }
    if (el?.hasAttribute("data-score")) {
      scorePlayer = Number(el.dataset.score);
      if (Number.isFinite(state.players[scorePlayer]?.vp))
        show(
          `${t("vp")} · ${state.players[scorePlayer].name}`,
          scoreContent(state, scorePlayer, t),
          "score",
        );
      return;
    }
    const card = event.target.closest("[data-player], [data-board-player]");
    if (card) {
      view = Number(card.dataset.player ?? card.dataset.boardPlayer);
      render();
      return;
    }
    if (!el || el.disabled) return;
    if (el.hasAttribute("data-close")) {
      dismiss(el.closest("dialog"));
      return;
    }
    if (el.dataset.panel) {
      if (el.dataset.panel === "chat") {
        if (preferences.analysis) return;
        if (preferences.platformChat === true && onOpenChat) {
          onOpenChat();
          return;
        }
        lastFocus = el;
        chatDialog.showModal();
        chat?.setOpen(true);
        return;
      }
      if (el.dataset.panel === "journal") {
        show(t("journal"), journal(), "journal");
        body.scrollTop = body.scrollHeight;
        return;
      }
      show(t("rules"), howToPlay(), "rules");
      return;
    }
    if (el.hasAttribute("data-production-help")) {
      event.preventDefault();
      productionHelp();
      return;
    }
    if (el.hasAttribute("data-achievements-help")) {
      show(
        t("achievementHelpTitle"),
        `<p>${t(state.puertoma ? "puertomaHelp" : "achievementHelp")}</p>`,
      );
      return;
    }
    if (el.hasAttribute("data-roles-help")) {
      show(t("rolesHelp"), rolesHelp(), "roles");
      return;
    }
    if (el.dataset.role) {
      show(t(el.dataset.role), roleReference(el.dataset.role));
      return;
    }
    if (el.hasAttribute("data-production-compare")) {
      event.preventDefault();
      show(t("productionComparison"), productionComparison(), "comparison");
      return;
    }
    if (el.dataset.plantationInfo) {
      const id = el.dataset.plantationInfo;
      show(
        t(id),
        `${icon(GOODS.includes(id) ? `field-${id}` : id, 48)}<p>${esc(t(id === "quarry" ? "quarryHelp" : id === "forest" ? "forestHelp" : id === "corn" ? "cornHelp" : "plantationHelp"))}</p>`,
      );
      return;
    }
    if (el.dataset.building) {
      buildingInfo(el.dataset.building);
      return;
    }
    if (el.hasAttribute("data-market")) {
      show(t("market"), market(), "market");
      return;
    }
    if (el.hasAttribute("data-actions")) {
      openActions();
      return;
    }
    if (el.dataset.festival !== undefined) {
      festivalInfo(Number(el.dataset.festival));
      return;
    }
    if (el.dataset.local) {
      localControls?.(el.dataset.local);
      return;
    }
    if (el.hasAttribute("data-scores")) {
      scores();
      return;
    }
    if (el.hasAttribute("data-host-undo")) {
      if (
        !enabled ||
        pending ||
        hostUndoPending ||
        !hostUndo.available ||
        roleConfirmation ||
        state.finished
      )
        return;
      if (hostUndoExpired()) {
        updateHostUndoCountdown();
        return;
      }
      hostUndoPending = true;
      el.disabled = true;
      onHostUndo?.();
      return;
    }
    if (
      !allowed() &&
      !el.hasAttribute("data-bohio") &&
      !(
        el.dataset.move &&
        [
          "bohio",
          ...(state.canEditPlacement ? ["editPlacement"] : []),
          ...(state.canEditProduction ? ["editProduction"] : []),
        ].includes(JSON.parse(decodeURIComponent(el.dataset.move)).type)
      )
    )
      return;
    if (el.hasAttribute("data-cancel-role")) {
      roleConfirmation = null;
      render();
      return;
    }
    if (el.hasAttribute("data-confirm-role")) {
      const confirmation = roleConfirmation;
      if (
        !confirmation ||
        confirmation.historyLength !== state.historyLength ||
        confirmation.seat !== seat
      )
        return;
      hide(modal);
      send(confirmation.move);
      return;
    }
    if (el.dataset.customProduction) {
      cargoDialog(JSON.parse(decodeURIComponent(el.dataset.customProduction)));
      return;
    }
    if (el.dataset.move) {
      const m = JSON.parse(decodeURIComponent(el.dataset.move));
      if (m.type === "role" && confirmRole(m)) return;
      if (m.type === "smallWharf") {
        cargoDialog(m);
        return;
      }
      send(m);
      return;
    }
    if (el.hasAttribute("data-bohio")) {
      show(
        t("bohioMove"),
        `<div class="action-choices">${state.legal
          .filter((m) => m.type === "bohio")
          .map((m) =>
            moveButton(m, moveLabel(m), m.kind === "c" ? "citizen" : "worker"),
          )
          .join("")}</div>`,
      );
      return;
    }
    if (el.hasAttribute("data-forests")) {
      show(
        t("forest"),
        `<div class="action-choices">${state.legal
          .filter((m) => m.forest)
          .map((m) => moveButton(m, moveLabel(m), m.id))
          .join("")}</div>`,
      );
      return;
    }
    if (el.dataset.poachSlot) {
      if (el.dataset.poachIndex !== "")
        draft.placements.splice(Number(el.dataset.poachIndex), 1);
      else if (
        draft.placements.length < poachLimit() &&
        poachRemaining(tool) > 0
      )
        draft.placements.push({ kind: tool, target: el.dataset.poachSlot });
      render();
      return;
    }
    if (el.hasAttribute("data-confirm-poach")) {
      send({
        type: "poachAll",
        placements: draft.placements.map((x) => ({ ...x })),
      });
      return;
    }
    if (el.dataset.bonusSlot) {
      const key = el.dataset.bonusSlot;
      if (el.dataset.bonusOccupied === "true")
        draft.targets.splice(draft.targets.lastIndexOf(key), 1);
      else if (draft.targets.length < state.tasks[0].remaining)
        draft.targets.push(key);
      render();
      return;
    }
    if (el.hasAttribute("data-confirm-bonus")) {
      send({ type: "bonusAssignAll", targets: [...draft.targets] });
      return;
    }
    if (el.hasAttribute("data-confirm-assign")) {
      send({ type: "assign", ...draft });
      return;
    }
    if (el.hasAttribute("data-confirm-store")) {
      send({ type: "store", ...draft });
      return;
    }
    if (el.hasAttribute("data-auto")) {
      draft = autoAssignment(state, seat);
      render();
      return;
    }
    if (el.dataset.tool) {
      tool = el.dataset.tool;
      render();
      return;
    }
    if (el.dataset.slot) {
      const [key, ix] = el.dataset.slot.split(":"),
        x =
          draft[key[0] === "e" ? "estates" : "buildings"][Number(key.slice(1))],
        index = Number(ix);
      const occupied = index < x.c ? "c" : index < x.c + x.w ? "w" : null;
      if (occupied) {
        x[occupied]--;
        tool = occupied;
      } else if (tool !== "erase" && remaining()[tool] > 0) {
        x[tool]++;
        const rest = remaining(),
          other = tool === "w" ? "c" : "w";
        if (rest[tool] === 0 && rest[other] > 0) tool = other;
      }
      render();
      return;
    }
    if (el.dataset.qty) {
      const [g, n] = el.dataset.qty.split(":");
      draft.goods[g] = Math.max(
        0,
        Math.min(state.players[seat].goods[g], draft.goods[g] + Number(n)),
      );
      render();
      return;
    }
    if (el.dataset.storetype) {
      const g = el.dataset.storetype;
      if (draft.types.includes(g))
        draft.types = draft.types.filter((x) => x !== g);
      else if (
        draft.types.length <
        (has("smallWarehouse") ? 1 : 0) + (has("largeWarehouse") ? 2 : 0)
      ) {
        draft.types.push(g);
        draft.goods[g] = state.players[seat].goods[g];
      }
      render();
    }
  }
  function cargoDialog(m) {
    show(
      t(m.type === "produce" ? "produce" : "smallWharfShip"),
      `<form class="cargo-form"><p>${t("selectQty")}</p>${GOODS.filter(
        (g) => m.goods[g],
      )
        .map(
          (g) =>
            `<label>${icon(g, 26)}${t(g)}<input type="number" min="0" max="${m.goods[g]}" value="${m.goods[g]}" name="${g}" inputmode="numeric"></label>`,
        )
        .join(
          "",
        )}<button type="button" data-cargo-confirm class="primary">${t("confirm")}</button></form>`,
    );
    const form = body.querySelector("form");
    const chosenGoods = () =>
      Object.fromEntries(
        GOODS.map((g) => [g, Number(new FormData(form).get(g) ?? 0)]),
      );
    const updateReward = () => {
      const goods = chosenGoods();
      const rewards = rewardPreview({ ...m, goods });
      const button = form.querySelector("[data-cargo-confirm]");
      button.innerHTML = `${t("confirm")} ${goodsRow(goods)}${rewards}`;
      button.disabled = m.type === "smallWharf" && !sum(Object.values(goods));
    };
    form.oninput = updateReward;
    updateReward();
    // BGS iframes deliberately omit allow-forms. Send through the viewer bridge
    // directly instead of relying on the browser's native submit action.
    const confirm = form.querySelector("[data-cargo-confirm]");
    confirm.onclick = () => {
      if (!form.reportValidity()) return;
      const goods = chosenGoods();
      if (m.type === "produce" || sum(Object.values(goods)))
        send({ ...m, goods });
    };
    form.onsubmit = (ev) => ev.preventDefault();
    form.onkeydown = (ev) => {
      if (ev.key === "Enter" && ev.target.matches("input")) {
        ev.preventDefault();
        confirm.click();
      }
    };
  }
  function onCancel(ev) {
    ev.preventDefault();
    dismiss(ev.target);
  }
  document.addEventListener("scroll", scheduleSummaryVisibility, {
    capture: true,
    passive: true,
  });
  const updateLayout = () => render();
  desktopLayout.addEventListener("change", updateLayout);
  window.addEventListener("resize", scheduleSummaryVisibility);
  shell.addEventListener("click", click);
  modal.addEventListener("cancel", onCancel);
  chatDialog.addEventListener("cancel", onCancel);
  return {
    render,
    thumbnail() {
      const port = shell.querySelector(".port");
      port?.scrollIntoView({ block: "center", behavior: "instant" });
      return port;
    },
    setAvatars(value) {
      avatars = value;
      render();
    },
    setPlayer(p) {
      if (seat !== p) {
        seat = p;
        view = p ?? 0;
        draftKey = "";
      }
      render();
    },
    setEnabled(value) {
      enabled = value;
      render();
    },
    setHostUndo(value) {
      const available = Boolean(value?.available);
      const expiresAt =
        available && Number.isFinite(value?.expiresAt) ? value.expiresAt : null;
      if (hostUndo.available === available && hostUndo.expiresAt === expiresAt)
        return;
      hostUndo = { available, expiresAt };
      hostUndoPending = false;
      render();
    },
    setPreferences(p) {
      const previousLocale = preferences.locale ?? preferences.language ?? "en";
      preferences = mergePreferences(preferences, p);
      if (preferences.analysis) {
        if (chatDialog.open) dismiss(chatDialog);
        chat?.setOpen(false);
      }
      t = translator(preferences.locale ?? preferences.language ?? "en");
      shell.lang = t.locale;
      shell.dir = t.locale === "fa" ? "rtl" : "ltr";
      if (
        previousLocale !== (preferences.locale ?? preferences.language ?? "en")
      )
        configureChat();
      for (const b of shell.querySelectorAll("[data-close]"))
        b.setAttribute("aria-label", t("close"));
      shell.classList.toggle(
        "dark",
        FORCE_DARK_THEME || (preferences.dark ?? preferences.theme === "dark"),
      );
      render();
      chatView?.refresh();
    },
    destroy() {
      stopHostUndoTimer();
      document.removeEventListener("scroll", scheduleSummaryVisibility, true);
      window.removeEventListener("resize", scheduleSummaryVisibility);
      desktopLayout.removeEventListener("change", updateLayout);
      cancelAnimationFrame(summaryFrame);
      dockObserver.disconnect();
      shell.removeEventListener("click", click);
      unsubscribeChatBadge?.();
      chatView?.destroy();
      shell.remove();
    },
  };
}
