const { fit, wrap, cells } = require("./screen");

function history(ui, app, width, height, spacious) {
  const { part } = ui;
  const s = app.session;
  const items = [];
  const cacheKey = [width, app.theme, ui.depth, spacious].join("/");
  let anchor,
    seen = 0;
  for (const msg of s.history) {
    if (msg.cacheKey !== cacheKey) {
      const name = fit(msg.name, Math.min(22, Math.floor(width / 3))).trimEnd();
      const n = cells(name);
      const mine = msg.name === s.name;
      if (spacious && name) {
        msg.lines = [
          part("", width),
          part("  " + name, n + 2, mine ? 5 : 4) +
            part("   " + msg.time, width - n - 2, 3),
          ...wrap(msg.text, width - 4, true).map((t) => part("  " + t, width)),
        ];
      } else {
        const stamp = width < 44 ? "  " : "  " + msg.time + "  ";
        const author = name ? name + "  " : "";
        const indent = stamp.length + cells(author);
        msg.lines = wrap(msg.text, width - indent - 1, true).map(
          (text, i) =>
            part(i ? "" : stamp, stamp.length, 3) +
            part(i ? "" : author, cells(author), mine ? 5 : 4) +
            part(text, width - indent, name ? 2 : 3),
        );
      }
      msg.cacheKey = cacheKey;
    }
    items.push(...msg.lines);
    if (msg === app.historyTail) anchor = items.length;
    else if (anchor !== undefined && msg.name) seen++;
  }
  if (app.scroll && anchor !== undefined) {
    app.scroll += items.length - anchor;
    app.unread += seen;
  }
  app.historyTail = s.history.at(-1);
  app.chatLines = items.length;
  app.chatHeight = height;
  app.scroll = Math.min(app.scroll, Math.max(0, items.length - height));
  if (!app.scroll) app.unread = 0;
  const end = items.length - app.scroll;
  return items.slice(Math.max(0, end - height), end);
}

function roomView(ui, app, bottom, status, title) {
  const { w, part, row, paired, rule } = ui;
  const s = app.session;
  const compact = app.compact && app.mode === "room";
  const wide = !compact && w >= 74;
  const palette = app.mode === "commands";
  const side = wide ? Math.min(31, Math.floor(w * 0.31)) : w;
  const cw = wide ? w - side : w;
  const spacious = wide && ui.h >= 20;
  const height = Math.max(0, bottom - 4);
  const count =
    wide || compact
      ? height
      : Math.min(Math.floor((height + 1) / 2), s.people.length);
  const start = Math.min(app.offset, Math.max(0, s.people.length - count));
  const peopleX = wide ? cw : 0;
  const audio = ["Muted", "On"].includes(s.mic);
  const controls = app.mode === "room";
  const openLevels = (peerId) => {
    const index = s.people.findIndex((p) => p.peerId === peerId);
    if (index < 1) return;
    app.volumeIndex = index - 1;
    app.back = app.mode;
    app.mode = "volume";
    app.paint();
  };
  const range =
    s.people.length > count ? 1 + start + "-" + (start + count) + "/" : "";
  const heading = "  People  " + range + s.people.length;
  const edge = wide ? part("│", 1, 7) : "";
  const size = side - (wide ? 1 : 0);
  const person = (i) => {
    const m = s.people[start + i];
    if (!m) return edge + part("", size);
    if (!palette && audio && !m.isSelf) {
      ui.click(3 + i, peopleX, side, () => openLevels(m.peerId));
    }
    const live = !m.isMuted && s.active.has(m.peerId);
    const volume = s.volumes.get(m.peerId) ?? 100;
    const label = m.isMuted
      ? "muted"
      : volume !== 100
        ? volume + "%"
        : live
          ? "live"
          : m.isSelf
            ? "you"
            : "";
    const tint = m.isMuted ? 3 : live ? 4 : 3;
    return (
      edge +
      part(live ? "  ▂▆▃ " : m.isMuted ? "   ×  " : "   ○  ", 6, tint) +
      part(m.name, size - 13, live ? 4 : m.isSelf ? 5 : 2) +
      part(label, 7, tint)
    );
  };
  paired(
    0,
    (w >= 54 ? "▂▅█▃   " : "") + title,
    "● " + status,
    2,
    status === "Connected" ? 4 : 3,
  );
  if (bottom < 4) return;
  rule(1);
  const mic = audio ? (controls ? "M  " : "") + "Mic " + s.micLabel : s.mic;
  const sound = audio
    ? (controls ? "D  " : "") + "Sound " + (s.deaf ? "off" : "on")
    : "";
  const info = s.keys?.ptt
    ? "F8 Hold   F9 Lock"
    : s.keys
      ? "Global F9 / F10"
      : !controls
        ? ""
        : audio
          ? "V  Levels"
          : app.canChooseDevices
            ? "F5 Devices"
            : "";
  const actions = app.options.mouse === false ? "F6  Mouse off" : info;
  const end = w >= 58 && actions ? actions.length + 2 : 0;
  const settings = controls && w >= 70 ? "S  Settings" : "";
  row(
    bottom - 1,
    part("  " + mic, 19, s.mic === "On" ? 4 : audio ? 6 : 3),
    part(sound, 17, s.deaf ? 6 : 3),
    part(settings, w - 36 - end, 3),
    part(actions, end, 3),
  );
  if (!palette && audio) {
    ui.click(bottom - 1, 2, cells(mic), () => {
      s.mute();
      app.paint();
    });
    ui.click(bottom - 1, 19, cells(sound), () => {
      s.toggleSound();
      app.paint();
    });
  }
  if (controls) {
    if (settings) ui.click(bottom - 1, 36, settings.length, "s");
    if (end) {
      ui.links(bottom - 1, w - end, actions, {
        "V  Levels": "v",
        "F5 Devices": "f5",
      });
    }
  }
  if (bottom < 6) return;
  if (!palette) {
    if (!compact) {
      ui.wheel(2, bottom - 3, 0, cw, (_x, delta) =>
        app.scrollChat(-delta * Math.min(3, app.chatHeight || 3)),
      );
    }
    if (compact || s.people.length > count) {
      ui.wheel(2, count + 1, peopleX, side, (_x, delta) => {
        app.offset = Math.max(
          0,
          Math.min(app.offset + delta, s.people.length - count),
        );
        app.paint();
      });
    }
  }
  if (compact || !wide) {
    row(2, part(heading, w, 3));
    for (let i = 0; i < count; i++) row(3 + i, person(i));
    if (compact) return;
  }
  const small = !wide && bottom - count <= 6;
  const top = wide ? 2 : 3 + count - (small ? 1 : 0);
  const chatHeight = bottom - 2 - top;
  if (chatHeight < 1) return;
  const messages = history(ui, app, cw, chatHeight, spacious);
  if (!s.canSend && s.code && !s.demo && !app.scroll && !palette) {
    messages.push(part("  I  Invite a friend  →  C  Copy", cw, 5));
    if (messages.length > chatHeight) messages.shift();
    ui.click(top + messages.length, 2, 30, () => {
      app.back = app.mode;
      app.mode = "invite";
      app.copyNotice = "";
      app.paint();
    });
  }
  const label = app.scroll
    ? "↑ History" + (app.unread ? " · " + app.unread + " new" : "") + "   End ↓"
    : "Chat";
  if (!small) {
    row(
      top,
      part("  " + label, cw, app.scroll ? 5 : 3),
      wide ? edge + part(heading, size, 3) : "",
    );
  } else if (app.scroll) {
    row(2, part(heading + "  ↑ " + app.unread + " new  End ↓", w, 5));
  }
  if (app.scroll && !palette) {
    ui.click(
      small ? 2 : top,
      small ? cells(heading) : 0,
      small ? w - cells(heading) : cw,
      () => app.scrollChat(-app.scroll),
    );
  }
  for (let i = 0; i < chatHeight; i++) {
    row(top + 1 + i, messages[i] || part("", cw), wide ? person(i) : "");
  }
}

module.exports = { roomView };
