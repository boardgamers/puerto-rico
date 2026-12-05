import { stripSecret } from "../engine/index.js";
/** Host preferences arrive separately from theme changes. Preserve seat appearance. */
export function mergePreferences(previous, update) {
  return { ...previous, ...update };
}

/** Avatars and supporter badges are images supplied by the platform. */
export function imageUrl(value) {
  if (typeof value !== "string" || !value.trim()) return "";
  if (/^https?:\/\//i.test(value) || /^\/(?!\/)/.test(value)) return value;
  return "";
}

/** The same state/move bridge serves live games and host-managed analysis branches. */
export function viewerLifecycle(ctx, ui, chat) {
  let live,
    replaying = false,
    position = 1,
    playerIndex,
    pending,
    timer,
    hostUndo = { available: false, expiresAt: null };
  const setHostUndo = (next) => {
    const available = Boolean(next?.available);
    const expiresAt =
      available && Number.isFinite(next?.expiresAt) ? next.expiresAt : null;
    if (hostUndo.available === available && hostUndo.expiresAt === expiresAt)
      return;
    hostUndo = { available, expiresAt };
    ui.setHostUndo?.({ ...hostUndo });
  };
  const win =
    typeof window !== "undefined" &&
    typeof window.addEventListener === "function"
      ? window
      : null;
  const onWindowMessage = (event) => {
    const data = event?.data;
    if (
      !data ||
      typeof data !== "object" ||
      data.type !== "undo:available" ||
      typeof data.available !== "boolean"
    )
      return;
    if (
      event.source &&
      win &&
      event.source !== win.parent &&
      event.source !== win
    )
      return;
    setHostUndo({ available: data.available, expiresAt: data.expiresAt });
  };
  win?.addEventListener("message", onWindowMessage);
  const settle = (error) => {
    clearTimeout(timer);
    if (error) pending?.reject(error);
    else pending?.resolve();
    pending = undefined;
  };
  const info = () => {
    if (live)
      ctx.setReplayInfo({
        start: 1,
        current: position,
        end: Math.max(1, live.historyLength),
      });
  };
  const seek = (to) => {
    if (!live || !replaying) return;
    position = Math.max(1, Math.min(Math.max(1, live.historyLength), to));
    ctx.fetchLog({ start: position - 1, end: position - 1 });
    info();
  };
  return {
    move(m) {
      if (replaying || pending)
        return Promise.reject(Error("Move unavailable"));
      return new Promise((resolve, reject) => {
        pending = {
          resolve,
          reject,
          move: m,
          player: playerIndex,
          historyLength: live?.historyLength,
        };
        timer = setTimeout(() => {
          settle(Error("No confirmation received. Please try again."));
          ctx.fetchState();
        }, 15000);
        if (ctx.move(m) === false) settle(Error("Move rejected"));
      });
    },
    chat,
    onState(s) {
      // BGS returns the raw saved engine state after the game ends.
      if (s.finished && Array.isArray(s.history))
        s = stripSecret(s, playerIndex);
      live = s;
      const awaitingMove =
        pending &&
        ((["recruit", "recruitBonus"].includes(pending.move.type) &&
          Number.isInteger(pending.historyLength) &&
          s.historyLength <= pending.historyLength) ||
          (pending.move.type === "assign" &&
            s.tasks.some(
              (t) => t.kind === "assign" && t.p === pending.player,
            )) ||
          (pending.move.type === "orderedPlacement" && !s.placementOrdered));
      if (
        hostUndo.available &&
        typeof hostUndo.expiresAt === "number" &&
        hostUndo.expiresAt <= Date.now()
      )
        setHostUndo({ available: false, expiresAt: null });
      if (!replaying) {
        position = Math.max(1, s.historyLength);
        ui.render(s, !!awaitingMove);
      } else {
        // An undo or branch replacement may shorten the host history.
        if (position > s.historyLength) seek(s.historyLength);
        info();
      }
      if (!awaitingMove) settle();
    },
    onUndoAvailable(available) {
      const nextAvailable = Boolean(available);
      const keepExpiry =
        nextAvailable &&
        hostUndo.available &&
        typeof hostUndo.expiresAt === "number" &&
        hostUndo.expiresAt > Date.now();
      setHostUndo({
        available: nextAvailable,
        expiresAt: keepExpiry ? hostUndo.expiresAt : null,
      });
    },
    onUndoState(state) {
      setHostUndo(state);
    },
    onThumbnail: () => ui.thumbnail(),
    onPlayer: (p) => {
      playerIndex = p.index;
      ui.setPlayer(p.index);
    },
    onAvatars: (avatars) => ui.setAvatars(avatars),
    onPreferences: (p) => ui.setPreferences(p),
    onTheme: (p) => ui.setPreferences(p),
    onError: (error) => settle(Error(String(error))),
    onMoveResult(result) {
      // An acknowledgement can precede the authoritative state update.
      if (result.ok) {
        if (pending) ctx.fetchState();
      } else {
        settle(Error(result.error || "Move rejected"));
        ctx.fetchState();
      }
    },
    onReplayStart() {
      replaying = true;
      ui.setEnabled(false);
      info();
    },
    onReplayTo: seek,
    onReplayEnd() {
      replaying = false;
      position = Math.max(1, live?.historyLength ?? 1);
      ui.setEnabled(true);
      if (live) ui.render(live);
    },
    onLog(log) {
      // Analysis returns full history from zero, while live replay requests
      // return a slice. Only render a response containing the requested index;
      // late responses for a different seek must not replace the current frame.
      const frame = log.data?.frames?.[position - 1 - log.start];
      if (replaying && frame) ui.render(frame);
      else if (!replaying) ctx.fetchState();
    },
    destroy() {
      win?.removeEventListener("message", onWindowMessage);
      settle(Error("Viewer closed"));
      ui.destroy();
    },
  };
}
