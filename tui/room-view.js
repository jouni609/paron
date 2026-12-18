const { fit, wrap, cells, clean, palette: colors } = require("./screen");

// Map a match back to the row containing its first letter, including
// phrases that straddle a soft wrap or a long word.
function matchRow(msg, query) {
  const offset = msg.lines.length - msg.body.length;
  const term = query.trim().toLowerCase();
  if (clean(msg.name).toLowerCase().includes(term)) return offset ? 1 : 0;
  const compact = (text) => text.toLowerCase().replace(/\s/g, "");
  let at = compact(msg.body.join("")).indexOf(compact(term));
  for (let i = 0; i < msg.body.length; i++) {
    at -= compact(msg.body[i]).length;
    if (at < 0) return offset + i;
  }
  return offset;
}

function highlightMessage(msg, theme, depth) {
  const p = colors(theme, depth);
  const first = msg.lines.length > msg.body.length ? 1 : 0;
  return msg.lines.map((line, i) => {
    if (i < first) return line;
    const shade = depth >= 4 ? line.replaceAll(p(0, true), p(1, true)) : line;
    return shade.replace(" ", p(5) + "▌" + p(2));
  });
}

function history(ui, app, width, height, spacious, current) {
  const { part } = ui;
  const s = app.session;
  const items = [];
  const finding = app.mode === "find";
  let focus = -1;
  const cacheKey = [width, app.theme, ui.depth, spacious].join("/");
  let anchor,
    seen = 0;
  for (const msg of s.history) {
    if (msg.cacheKey !== cacheKey) {
      const name = fit(msg.name, Math.min(22, Math.floor(width / 3))).trimEnd();
      const n = cells(name);
      const mine = msg.mine;
      if (spacious && name) {
        msg.body = wrap(msg.text, width - 6, true);
        msg.lines = [
          part("", width),
          part("  " + (mine ? "❯ " : "● ") + name, n + 4, mine ? 5 : 4) +
            part("   " + msg.time, width - n - 4, 3),
          ...msg.body.map((t) => part("    " + t, width)),
        ];
      } else {
        const stamp = width < 44 ? "  " : "  " + msg.time + "  ";
        const author = name ? name + "  " : "";
        const indent = stamp.length + cells(author);
        msg.body = wrap(msg.text, width - indent - 1, true);
        msg.lines = msg.body.map(
          (text, i) =>
            part(i ? "" : stamp, stamp.length, 3) +
            part(i ? "" : author, cells(author), mine ? 5 : 4) +
            part(text, width - indent, name ? 2 : 3),
        );
      }
      msg.cacheKey = cacheKey;
    }
    if (msg === current) {
      focus = items.length + matchRow(msg, app.findText);
    }
    if (finding && msg === current) {
      items.push(...highlightMessage(msg, app.theme, ui.depth));
    } else items.push(...msg.lines);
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
  const jump = Math.max(
    0,
    Math.min(
      items.length - height,
      items.length - focus - 1 - Math.floor(height / 2),
    ),
  );
  if (app.jumpTo && focus >= 0) app.scroll = jump;
  app.jumpTo = null;
  const end = items.length - (finding && focus >= 0 ? jump : app.scroll);
  return items.slice(Math.max(0, end - height), end);
}

function roomView(ui, app, bottom, status, title) {
  const { w, part, row, paired, rule } = ui;
  const s = app.session;
  const compact = app.compact && app.mode === "room";
  const wide = !compact && w >= 74;
  const finding = app.mode === "find";
  const palette = app.mode === "commands" || finding;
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
    const bg = live ? 1 : 0;
    return (
      edge +
      part(live ? "  ▂▆▃ " : m.isMuted ? "   ×  " : "   ○  ", 6, tint, bg) +
      part(m.name, size - 13, live ? 4 : m.isSelf ? 5 : 2, bg) +
      part(label, 7, tint, bg)
    );
  };
  const signal = "● " + status;
  const tools =
    !palette && w >= 74
      ? (controls && w >= 88 ? "I Invite    " : "") + "Ctrl+F Find    "
      : "";
  const logo = w >= 54 ? "  ▂▅█▃   " : "  ";
  const left = w - 2 - cells(signal) - tools.length;
  row(
    0,
    part(logo, cells(logo), 5),
    part(title, left - cells(logo)),
    part(tools, tools.length, 3),
    part(signal, cells(signal) + 2, status === "Connected" ? 4 : 3),
  );
  ui.links(0, left, tools, { "I Invite": "i", "Ctrl+F Find": "find" });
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
  const typing = app.mode === "chat" && !s.keys;
  const actions = typing
    ? app.keepTyping
      ? "Ctrl+T  Keep typing ✓"
      : "Ctrl+T  Keep typing"
    : app.options.mouse === false
      ? "F6  Mouse off"
      : info;
  const end = w >= 58 && actions ? actions.length + 2 : 0;
  const settings = controls && w >= 70 ? "S  Settings" : "";
  row(
    bottom - 1,
    part("  " + mic, 19, s.mic === "On" ? 4 : audio ? 6 : 3),
    part(sound, 17, s.deaf ? 6 : 3),
    part(settings, w - 36 - end, 3),
    part(actions, end, typing && app.keepTyping ? 5 : 3),
  );
  if (typing && end) ui.click(bottom - 1, w - end, actions.length, "typing");
  const results = finding ? app.results : null;
  if (finding) {
    const { matches, index } = results;
    const count = !app.findText.trim()
      ? ""
      : matches.length
        ? index + 1 + " / " + matches.length
        : "No matches";
    paired(bottom - 1, "Find in chat", count, 5, matches.length ? 4 : 3);
    ui.wheel(2, bottom - 2, 0, w, ui.navigate);
  }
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
  const messages = history(
    ui,
    app,
    cw,
    chatHeight,
    spacious,
    finding ? results.current : app.jumpTo,
  );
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
  const label =
    app.scroll && !finding
      ? "↑ History" +
        (app.unread ? " · " + app.unread + " new" : "") +
        "   End ↓"
      : "Chat";
  if (!small) {
    row(
      top,
      part("  " + label, cw, app.scroll ? 5 : 3),
      wide ? edge + part(heading, size, 3) : "",
    );
  } else if (app.scroll && !finding) {
    const news = app.unread ? app.unread + " new" : "History";
    row(2, part(heading + "  ↑ " + news + "  End ↓", w, 5));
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
