const { fit, wrap, cells, clean, palette: colors } = require("./screen");

function parseCode(text) {
  if (
    !text ||
    !text.startsWith("```") ||
    !text.endsWith("```") ||
    text.length < 6
  ) {
    return null;
  }
  const inner = text.slice(3, -3).trim();
  if (!inner) return null;
  const match = /^([a-z][a-z0-9_+#.-]{0,15})\s+([\s\S]+)$/i.exec(inner);
  if (match && !/^=(?!=)/.test(match[2])) {
    return { lang: match[1], code: match[2] };
  }
  return { lang: "", code: inner };
}

function formatReactions(reactions) {
  if (!reactions?.size) return "";
  const counts = new Map();
  for (const symbol of reactions.values()) {
    counts.set(symbol, (counts.get(symbol) || 0) + 1);
  }
  return (
    "  " +
    Array.from(counts, ([symbol, count]) =>
      count > 1 ? symbol + " " + count : symbol,
    ).join("  ")
  );
}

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

function history(ui, app, width, height, spacious, current, top) {
  const { part } = ui;
  const s = app.session;
  const items = [];
  const finding = app.mode === "find";
  const browsing = app.mode === "messages";
  const interactive = !finding && app.mode !== "commands";
  const ranges = [];
  let focus = -1;
  const cacheKey = [width, app.theme, ui.depth, spacious].join("/");
  let anchor,
    seen = 0;
  for (const msg of s.history) {
    if (msg.cacheKey !== cacheKey) {
      const code = parseCode(msg.text);
      const meta =
        (msg.mention ? "@ " : "") + (msg.archived ? "[history] " : "");
      const tail =
        (msg.edited ? " (edited)" : "") + formatReactions(msg.reactions);
      const priv = !!msg.private;
      const name = fit(msg.name, Math.min(22, Math.floor(width / 3))).trimEnd();
      const n = cells(name);
      const mine = msg.mine;
      if (spacious && name) {
        if (priv) {
          msg.body = wrap(meta + msg.text + tail, width - 6, true);
          msg.lines = [
            part("", width),
            part(" │ ", 3, 5, 11) +
              part("◆ " + name, n + 2, 5, 11) +
              part("   " + msg.time, width - n - 5, 3, 11),
            ...msg.body.map(
              (t) => part(" │ ", 3, 5, 11) + part("  " + t, width - 3, 2, 11),
            ),
          ];
        } else if (code) {
          const tag = code.lang ? "  [" + code.lang + "]" : "  [code]";
          msg.body = wrap(meta + code.code + tail, width - 8, true);
          msg.lines = [
            part("", width),
            part("  " + (mine ? "❯ " : "● ") + name, n + 4, mine ? 5 : 4) +
              part("   " + msg.time + tag, width - n - 4, 3),
            ...msg.body.map(
              (t) =>
                part("    ", 4) +
                part(" " + t, width - 6, 5, 1) +
                part("  ", 2),
            ),
          ];
        } else {
          msg.body = wrap(meta + msg.text + tail, width - 6, true);
          msg.lines = [
            part("", width),
            part("  " + (mine ? "❯ " : "● ") + name, n + 4, mine ? 5 : 4) +
              part("   " + msg.time, width - n - 4, 3),
            ...msg.body.map((t) => part("    " + t, width, 2, 0)),
          ];
        }
      } else if (priv) {
        const stamp = width < 44 ? " " : " " + msg.time + "  ";
        const author = name ? name + "  " : "";
        const indent = 2 + stamp.length + cells(author);
        msg.body = wrap(meta + msg.text + tail, width - indent - 1, true);
        msg.lines = msg.body.map(
          (text, i) =>
            part(" │", 2, 5, 11) +
            part(i ? "" : stamp, stamp.length, 3, 11) +
            part(i ? "" : author, cells(author), 5, 11) +
            part(text, width - indent, 2, 11),
        );
      } else {
        const display = code
          ? meta + (code.lang ? "[" + code.lang + "] " : "") + code.code + tail
          : meta + msg.text + tail;
        const stamp = width < 44 ? "  " : "  " + msg.time + "  ";
        const author = name ? name + "  " : "";
        const indent = stamp.length + cells(author);
        msg.body = wrap(display, width - indent - 1, true);
        msg.lines = msg.body.map(
          (text, i) =>
            part(i ? "" : stamp, stamp.length, 3) +
            part(i ? "" : author, cells(author), mine ? 5 : 4) +
            part(text, width - indent, code ? 5 : name ? 2 : 3, code ? 1 : 0),
        );
      }
      msg.cacheKey = cacheKey;
    }
    if (interactive && msg.name) {
      const first = items.length + (spacious ? 1 : 0);
      ranges.push({ msg, first, after: items.length + msg.lines.length });
    }
    if (!browsing && msg === current) {
      focus = items.length + matchRow(msg, app.findText);
    }
    if ((finding || browsing) && msg === current) {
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
  const jump = Math.max(
    0,
    Math.min(
      items.length - height,
      items.length - focus - 1 - Math.floor(height / 2),
    ),
  );
  if (app.jumpTo && focus >= 0) app.scroll = jump;
  app.jumpTo = null;
  if (browsing) {
    const selected = ranges.find((r) => r.msg === current);
    if (selected) {
      const { first, after } = selected;
      const start = items.length - app.scroll - height;
      app.messageOffset = Math.min(
        app.messageOffset,
        Math.max(0, after - first - height),
      );
      if (first < start || after - first >= height) {
        app.scroll = Math.max(
          0,
          items.length - first - height - app.messageOffset,
        );
      } else if (after > start + height) app.scroll = items.length - after;
    }
  }
  if (!app.scroll) app.unread = 0;
  const end = items.length - (finding && focus >= 0 ? jump : app.scroll);
  const start = Math.max(0, end - height);
  const lines = items.slice(start, end);
  if (interactive) {
    app.visibleMessage = null;
    // Account for the invite row before binding wrapped rows to mouse cells.
    const invite = !s.canSend && s.code && !s.demo && !app.scroll && !browsing;
    if (invite && lines.length === height) lines.shift();
    const offset = end - lines.length;
    for (const { msg, first, after } of ranges) {
      if (after <= offset || first >= end) continue;
      app.visibleMessage = msg;
      for (let i = Math.max(first, offset); i < Math.min(after, end); i++) {
        ui.click(top + 1 + i - offset, 0, width, () => app.selectMessage(msg));
      }
    }
    if (invite) {
      lines.push(part("  I  Invite a friend  →  C  Copy", width, 5));
      ui.click(top + lines.length, 2, 30, () => {
        app.back = app.mode;
        app.mode = "invite";
        app.copyNotice = "";
        app.paint();
      });
    }
  }
  return lines;
}

function connectionLine(ui, app, interactive) {
  const { w, part, row } = ui;
  const s = app.session;
  if (!s.room || !s.canSend) return ui.rule(1);
  const peers = s.room.networkStats();
  let max = null;
  for (const { rtt } of peers) {
    if (Number.isFinite(rtt)) max = Math.max(max ?? 0, rtt);
  }
  const ping =
    (peers.length > 1 ? "Max RTT " : "RTT ") +
    (max === null ? "--" : max + " ms");
  const parts = [];
  if (s.audio?.running) {
    parts.push("Opus " + s.bitrate / 1000 + " kbps");
    const routes = new Set(peers.map((peer) => peer.transport));
    if (routes.size) {
      parts.push(routes.size === 1 ? peers[0].transport : "Mixed routes");
    }
  }
  const budget = w - 4;
  let label = ping;
  for (const item of parts) {
    if (!item || label.length + 3 + item.length > budget) break;
    label += " · " + item;
  }
  const hint = interactive && label.length + 16 <= budget ? " /network  " : "";
  const rest = w - 2 - label.length - hint.length;
  row(
    1,
    part("  " + label, 2 + label.length, 3),
    part(" " + "─".repeat(Math.max(0, rest - 3)), rest, 7),
    part(hint, hint.length, 3),
  );
  if (interactive) {
    const open = () => {
      app.back = app.mode;
      app.mode = "network";
      app.paint();
    };
    ui.click(1, 2, label.length, open);
    if (hint) ui.click(1, w - hint.length + 1, 8, open);
  }
}

function roomView(ui, app, bottom, status, title) {
  const { w, part, row, paired } = ui;
  const s = app.session;
  const compact = app.compact && app.mode === "room";
  const wide = !compact && w >= 74;
  const finding = app.mode === "find";
  const browsing = app.mode === "messages";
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
  const heading =
    "  People  " +
    range +
    s.people.length +
    (s.remaining ? "  ◷ " + s.remaining + "s" : "");
  const edge = wide ? part("│", 1, 7) : "";
  const size = side - (wide ? 1 : 0);
  const person = (i) => {
    const m = s.people[start + i];
    if (!m) return edge + part("", size);
    if (!palette && audio && !m.isSelf) {
      ui.click(3 + i, peopleX, side, () => openLevels(m.peerId));
    }
    const live = !m.isMuted && s.active.has(m.peerId);
    const whispering =
      !m.isSelf &&
      !!s.whisperers?.size &&
      Array.from(s.whisperers).some((p) => p.peerId === m.peerId);
    const volume = s.volumes.get(m.peerId) ?? 100;
    const label =
      m.listening === false
        ? "text"
        : whispering
          ? "whisper"
          : m.presence === "away"
            ? "away"
            : s.room?.peers?.get(m.peerId)?.typingUntil > Date.now()
              ? "typing"
              : m.isMuted
                ? "muted"
                : volume !== 100
                  ? volume + "%"
                  : live
                    ? "live"
                    : m.isSelf
                      ? "you"
                      : "";
    const tint = whispering ? 5 : m.isMuted ? 3 : live ? 4 : 3;
    const bg = live ? 1 : 0;
    return (
      edge +
      part(
        s.levels.get(m.peerId) || ((m.isSelf || live) && s.audio?.running)
          ? " " + s.meter(m.peerId, 4) + " "
          : live
            ? "  ▂▆▃ "
            : m.isMuted
              ? "   ×  "
              : "   ○  ",
        6,
        tint,
        bg,
      ) +
      part(
        (app.profile?.data.friends[m.key] ? "★ " : "") +
          (app.avatars && m.key
            ? "◆●▲■◇○△□"[parseInt(m.key[0], 16) % 8] + " "
            : "") +
          m.name,
        size - 13,
        live ? 4 : m.isSelf ? 5 : 2,
        bg,
      ) +
      part(label, 7, tint, bg)
    );
  };
  const missing = s.room?.managed?.local
    ? s.room.managed.members.size - s.people.length
    : 0;
  const signal =
    (s.remaining
      ? s.remaining + "s  "
      : s.duration && w >= 50
        ? s.duration + "  "
        : "") +
    "● " +
    (missing > 0 ? missing + " missing" : status);
  const tools =
    !palette && !browsing && w >= 74
      ? (controls && w >= 88 ? "I Invite    " : "") + "Ctrl+F Find    "
      : "";
  const logo = w >= 54 ? "  ▂▅█▃   " : "  ";
  const left = w - 2 - cells(signal) - tools.length;
  const whisperers = s.whisperers?.size
    ? Array.from(s.whisperers, (p) => p.name)
    : [];
  const incomingWhisper = !s.room?.voiceTarget && whisperers.length > 0;
  const headerText = s.room?.voiceTarget
    ? (s.privateCall ? "CALL " : "WHISPER ") +
      s.room.voiceTarget.name +
      " · public chat"
    : incomingWhisper
      ? (whisperers.length === 1
          ? whisperers[0] + " is whispering to you"
          : whisperers[0] +
            " +" +
            (whisperers.length - 1) +
            " whispering to you") +
        " · " +
        title
      : s.room?.managed?.local
        ? s.room.managed.local.channel + " · " + title
        : title;
  row(
    0,
    part(logo, cells(logo), 5),
    part(headerText, left - cells(logo), incomingWhisper ? 5 : 2),
    part(tools, tools.length, 3),
    part(signal, cells(signal) + 2, status === "Connected" ? 4 : 3),
  );
  ui.links(0, left, tools, { "I Invite": "i", "Ctrl+F Find": "find" });
  if (bottom < 4) return;
  connectionLine(ui, app, !palette);
  const mic = s.warning
    ? "! Talking muted"
    : audio
      ? (controls ? "M  " : "") + "Mic " + s.micLabel
      : s.mic;
  const sound = audio
    ? (controls ? "D  " : "") + "Sound " + (s.deaf ? "off" : "on")
    : "";
  const info = s.keys?.ptt
    ? "F" + s.talkKey + " Hold   F9 Lock"
    : s.keys?.ptm
      ? "F" + s.talkKey + " Hold to mute"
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
    if (browsing) {
      ui.wheel(2, bottom - 3, 0, cw, ui.navigate);
    } else if (!compact) {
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
    if (compact) {
      app.visibleMessage = null;
      return;
    }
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
    finding ? results.current : browsing ? app.selectedMessage : app.jumpTo,
    top,
  );
  const label = browsing
    ? s.history.includes(app.selectedMessage)
      ? "▌ Messages" + (app.unread ? " · " + app.unread + " new" : "")
      : "Message expired · ↑↓ Select"
    : app.scroll && !finding
      ? "↑ History" +
        (app.unread ? " · " + app.unread + " new" : "") +
        "   End ↓"
      : controls && !small && w < 88
        ? "Chat    B Messages    R Reply"
        : "Chat";
  if (!small) {
    if (controls && !app.scroll) {
      ui.links(top, 2, label, { "B Messages": "b", "R Reply": "r" });
    }
    row(
      top,
      part("  " + label, cw, app.scroll || browsing ? 5 : 3),
      wide ? edge + part(heading, size, 3) : "",
    );
  } else if (browsing) {
    row(2, part(heading + "  " + label, w, 5));
  } else if (app.scroll && !finding) {
    const news = app.unread ? app.unread + " new" : "History";
    row(2, part(heading + "  ↑ " + news + "  End ↓", w, 5));
  }
  if (app.scroll && !palette && !browsing) {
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

module.exports = { roomView, parseCode, formatReactions };
