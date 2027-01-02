const { fit, wrap, cells, clean, palette: colors } = require("./screen");
const social = require("./social");
const hosting = require("./hosting");
const activities = require("./activities");
const Transfers = require("./transfers");

function formatUnread({ total, mentions, dms }) {
  if (!total) return "";
  const parts = [];
  const pub = total - dms;
  if (pub > 0) parts.push(pub + " unread");
  if (mentions > 0) parts.push(mentions + " @");
  if (dms > 0) parts.push(dms + (dms === 1 ? " DM" : " DMs"));
  return parts.join(" · ");
}

function actionBarInfo(app) {
  const s = app.session;
  if (!s) return null;
  const now = Date.now();
  if (s.callRequest?.incoming && s.callRequest.expires > now) {
    const left = Math.max(1, Math.ceil((s.callRequest.expires - now) / 1000));
    const peer = s.callRequest.peer;
    return {
      kind: "call",
      text: "Call from " + clean(peer.name) + " (" + left + "s)",
      tint: 5,
      buttons: [
        {
          label: "[Accept]",
          tint: 4,
          action: () => {
            try {
              social.execute(
                app,
                "answer",
                peer.key ? "#" + peer.key : peer.name,
              );
            } catch (err) {
              app.error = clean(err.message);
            }
            app.paint();
          },
        },
        {
          label: "[Decline]",
          tint: 6,
          action: () => {
            social.hangup(s, true);
            app.paint();
          },
        },
      ],
    };
  }
  if (s.transfers?.offers?.size > 0) {
    const entries = [...s.transfers.offers.entries()].filter(
      ([, o]) => o.expires > now,
    );
    if (entries.length > 0) {
      const [ticket, offer] = entries[0];
      const extra =
        entries.length > 1 ? " (+" + (entries.length - 1) + ")" : "";
      return {
        kind: "offer",
        text:
          "File from " +
          clean(offer.peer?.name || "") +
          ": " +
          clean(offer.name) +
          " (" +
          Transfers.formatBytes(offer.size) +
          ")" +
          extra,
        tint: 5,
        buttons: [
          {
            label: "[Accept]",
            tint: 4,
            action: () => {
              try {
                s.transfers.decide(ticket, true);
              } catch (err) {
                app.error = clean(err.message);
              }
              app.paint();
            },
          },
          {
            label: "[Decline]",
            tint: 6,
            action: () => {
              try {
                s.transfers.decide(ticket, false);
              } catch (err) {
                app.error = clean(err.message);
              }
              app.paint();
            },
          },
        ],
      };
    }
  }
  const prog = s.transfers?.progress;
  if (prog) {
    const barWidth = 8;
    const filled = Math.round((prog.percent * barWidth) / 100);
    const meter = "█".repeat(filled) + "░".repeat(barWidth - filled);
    const label = prog.waiting
      ? "Offering " +
        clean(prog.name) +
        " to " +
        clean(prog.peer) +
        " (" +
        Transfers.formatBytes(prog.total) +
        ")"
      : (prog.direction === "download" ? "↓ " : "↑ ") +
        meter +
        " " +
        prog.percent +
        "% " +
        clean(prog.name) +
        " (" +
        Transfers.formatBytes(prog.transferred) +
        "/" +
        Transfers.formatBytes(prog.total) +
        ")";
    return {
      kind: "transfer",
      text: label,
      tint: 5,
      buttons: [
        {
          label: "[Cancel]",
          tint: 6,
          action: () => {
            try {
              s.transfers.cancel();
            } catch (err) {
              app.error = clean(err.message);
            }
            app.paint();
          },
        },
      ],
    };
  }
  const h = s.room?.managed;
  if (
    h?.waiting?.size > 0 &&
    ["owner", "admin"].includes(h.local?.role || (h.host ? "owner" : ""))
  ) {
    const n = h.waiting.size;
    const openRequests = () => {
      try {
        hosting.execute(app, "requests", "");
        if (app.mode === "speakers") app.mode = app.back;
        if (app.compact && app.mode === "room") app.compact = false;
      } catch (err) {
        app.error = clean(err.message);
      }
      app.paint();
    };
    return {
      kind: "requests",
      text: n + (n === 1 ? " join request" : " join requests") + " · /requests",
      tint: 5,
      onRow: openRequests,
      buttons: [
        {
          label: "[View]",
          tint: 5,
          action: openRequests,
        },
      ],
    };
  }
  if (s.poll) {
    let yes = 0;
    for (const v of s.poll.votes.values()) if (v) yes++;
    const no = s.poll.votes.size - yes;
    return {
      kind: "poll",
      text: clean(s.poll.question) + " · Yes " + yes + " / No " + no,
      tint: 5,
      buttons: [
        {
          label: "[Yes]",
          tint: 4,
          action: () => {
            try {
              activities.execute(app, "vote", "yes");
            } catch (err) {
              app.error = clean(err.message);
            }
            app.paint();
          },
        },
        {
          label: "[No]",
          tint: 6,
          action: () => {
            try {
              activities.execute(app, "vote", "no");
            } catch (err) {
              app.error = clean(err.message);
            }
            app.paint();
          },
        },
      ],
    };
  }
  return null;
}

function drawActionBar(ui, bar, y, interactive) {
  const { w, part, row } = ui;
  const btnWidth =
    bar.buttons.reduce(
      (sum, b, idx) => sum + cells(b.label) + (idx ? 1 : 0),
      0,
    ) + 2;
  const textWidth = Math.max(0, w - btnWidth);
  const chunks = [part("  " + bar.text, textWidth, bar.tint, 1)];
  if (interactive && bar.onRow && textWidth > 2) {
    ui.click(y, 2, textWidth - 2, bar.onRow);
  }
  let x = textWidth;
  bar.buttons.forEach((b, idx) => {
    if (idx) {
      chunks.push(part(" ", 1, 3, 1));
      x += 1;
    }
    const bw = cells(b.label);
    chunks.push(part(b.label, bw, b.tint, 1));
    if (interactive) ui.click(y, x, bw, b.action);
    x += bw;
  });
  chunks.push(part("  ", w - x, 3, 1));
  row(y, ...chunks);
}

function buildRoster(s) {
  const h = s.room?.managed;
  if (!h?.local) {
    return {
      managed: false,
      rows: s.people.map((m) => ({
        kind: "member",
        member: m,
        sameChannel: true,
      })),
    };
  }
  const myChannel = h.local.channel;
  const groups = new Map();
  groups.set(myChannel, []);
  for (const m of s.people) {
    const ch = m.channel || h.members.get(m.key)?.channel || myChannel;
    const role = m.role || h.members.get(m.key)?.role;
    if (!groups.has(ch)) groups.set(ch, []);
    groups.get(ch).push({ ...m, role, channel: ch });
  }
  const channels = [
    myChannel,
    ...[...groups.keys()].filter((ch) => ch !== myChannel).sort(),
  ];
  const rows = [];
  for (const ch of channels) {
    const list = groups.get(ch);
    if (!list?.length) continue;
    rows.push({ kind: "header", label: "# " + ch, current: ch === myChannel });
    for (const m of list) {
      rows.push({ kind: "member", member: m, sameChannel: ch === myChannel });
    }
  }
  const missing = [];
  for (const [key, meta] of h.members) {
    if (key === s.room.publicKey || s.room.peers.has(key)) continue;
    missing.push({
      key,
      name: h.links?.get(key)?.name || meta.name || "#" + key.slice(0, 8),
      role: meta.role,
      channel: meta.channel,
    });
  }
  if (missing.length) {
    rows.push({ kind: "header", label: "Missing", current: false });
    for (const m of missing) rows.push({ kind: "missing", member: m });
  }
  return { managed: true, rows };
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
      const body =
        (msg.mention ? "@ " : "") +
        (msg.archived ? "[history] " : "") +
        msg.text +
        (msg.edited ? " (edited)" : "") +
        (msg.reactions ? "  " + [...msg.reactions.values()].join(" ") : "");
      const code = msg.text.startsWith("```") && msg.text.endsWith("```");
      const name = fit(msg.name, Math.min(22, Math.floor(width / 3))).trimEnd();
      const n = cells(name);
      const mine = msg.mine;
      if (spacious && name) {
        msg.body = wrap(body, width - 6, true);
        msg.lines = [
          part("", width),
          part("  " + (mine ? "❯ " : "● ") + name, n + 4, mine ? 5 : 4) +
            part("   " + msg.time, width - n - 4, 3),
          ...msg.body.map((t) =>
            part("    " + t, width, code ? 5 : 2, code ? 1 : 0),
          ),
        ];
      } else {
        const stamp = width < 44 ? "  " : "  " + msg.time + "  ";
        const author = name ? name + "  " : "";
        const indent = stamp.length + cells(author);
        msg.body = wrap(body, width - indent - 1, true);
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
  if (!app.scroll) {
    app.unread = 0;
    app.seenSeq = s.history.at(-1)?.seq || app.seenSeq || 0;
  }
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
  const roster = buildRoster(s);
  app.rosterCount = roster.rows.length;
  const side = wide
    ? Math.min(
        roster.managed ? 33 : 31,
        Math.floor(w * (roster.managed ? 0.33 : 0.31)),
      )
    : w;
  const cw = wide ? w - side : w;
  const spacious = wide && ui.h >= 20;
  const bar = !palette && bottom >= 7 ? actionBarInfo(app) : null;
  const contentBottom = bar ? bottom - 1 : bottom;
  const height = Math.max(0, contentBottom - 4);
  const count =
    wide || compact
      ? height
      : Math.min(Math.floor((height + 1) / 2), roster.rows.length);
  const start = Math.min(app.offset, Math.max(0, roster.rows.length - count));
  const peopleX = wide ? cw : 0;
  const audio = ["Muted", "On"].includes(s.mic);
  const controls = app.mode === "room";
  const openLevels = (peerId) => {
    const index = app.mixPeers.findIndex((p) => p.peerId === peerId);
    if (index < 0) return;
    app.volumeIndex = index;
    app.back = app.mode;
    app.mode = "volume";
    app.paint();
  };
  const missing = s.room?.managed?.local
    ? Math.max(0, s.room.managed.members.size - s.people.length)
    : 0;
  const timerLabel = s.remaining ? activities.formatTimer(s.remaining) : "";
  const range =
    roster.rows.length > count ? 1 + start + "-" + (start + count) + "/" : "";
  const heading =
    "  People  " +
    range +
    s.people.length +
    (missing > 0 ? "+" + missing : "") +
    (timerLabel ? "  ◷ " + timerLabel : "");
  const edge = wide ? part("│", 1, 7) : "";
  const size = side - (wide ? 1 : 0);
  const nameWithRole = (prefix, name, role, width, tint, roleTint, bg) => {
    const badge =
      role === "owner"
        ? width >= 12
          ? " [owner]"
          : "·owner"
        : role === "admin"
          ? width >= 12
            ? " [admin]"
            : "·admin"
          : "";
    if (!badge) return part(prefix + name, width, tint, bg);
    const bw = cells(badge);
    const maxName = Math.max(1, width - bw);
    const trimmed = fit(prefix + name, maxName).trimEnd();
    const used = cells(trimmed);
    return (
      part(trimmed, used, tint, bg) + part(badge, width - used, roleTint, bg)
    );
  };
  const person = (i) => {
    const entry = roster.rows[start + i];
    if (!entry) return edge + part("", size);
    if (entry.kind === "header") {
      return edge + part("  " + entry.label, size, entry.current ? 5 : 3);
    }
    if (entry.kind === "missing") {
      const m = entry.member;
      const nameCol = Math.max(1, size - 13);
      return (
        edge +
        part("   ·  ", 6, 3) +
        nameWithRole("", m.name, m.role, nameCol, 3, 3, 0) +
        part("no link", 7, 3)
      );
    }
    const m = entry.member;
    const same = entry.sameChannel;
    if (!palette && audio && !m.isSelf && same) {
      ui.click(3 + i, peopleX, side, () => openLevels(m.peerId));
    }
    const live = same && !m.isMuted && s.active.has(m.peerId);
    const volume = s.volumes.get(m.peerId) ?? 100;
    const label =
      m.listening === false
        ? "text"
        : m.presence === "away"
          ? "away"
          : s.room?.peers?.get(m.peerId)?.typingUntil > Date.now()
            ? "typing"
            : m.isMuted
              ? "muted"
              : same && volume !== 100
                ? volume + "%"
                : live
                  ? "live"
                  : m.isSelf
                    ? "you"
                    : "";
    const tint = !same || m.isMuted ? 3 : live ? 4 : 3;
    const bg = live ? 1 : 0;
    const pollActive = !!s.poll;
    const vote = pollActive && m.key ? s.poll.votes.get(m.key) : undefined;
    const pollPart = pollActive
      ? part(
          vote === true ? "✓ " : vote === false ? "✗ " : "? ",
          2,
          vote === true ? 4 : vote === false ? 6 : 3,
          bg,
        )
      : "";
    const nameCol = Math.max(1, size - 13 - (pollActive ? 2 : 0));
    const prefix =
      (app.profile?.data.friends[m.key] ? "★ " : "") +
      (app.avatars && m.key
        ? "◆●▲■◇○△□"[parseInt(m.key[0], 16) % 8] + " "
        : "");
    const nameTint = !same ? 3 : live ? 4 : m.isSelf ? 5 : 2;
    return (
      edge +
      part(
        same &&
          (s.levels.get(m.peerId) || ((m.isSelf || live) && s.audio?.running))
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
      pollPart +
      nameWithRole(
        prefix,
        m.name,
        m.role,
        nameCol,
        nameTint,
        same ? 5 : 3,
        bg,
      ) +
      part(label, 7, tint, bg)
    );
  };
  const signal =
    (timerLabel
      ? timerLabel + "  "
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
  row(
    0,
    part(logo, cells(logo), 5),
    part(
      s.room?.voiceTarget
        ? (s.privateCall ? "CALL " : "WHISPER ") +
            s.room.voiceTarget.name +
            " · public chat"
        : s.room?.managed?.local
          ? s.room.managed.local.channel + " · " + title
          : title,
      left - cells(logo),
    ),
    part(tools, tools.length, 3),
    part(signal, cells(signal) + 2, status === "Connected" ? 4 : 3),
  );
  ui.links(0, left, tools, { "I Invite": "i", "Ctrl+F Find": "find" });
  if (bottom < 4) return;
  connectionLine(ui, app, !palette);
  if (bar) drawActionBar(ui, bar, bottom - 2, !palette);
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
    ui.wheel(2, contentBottom - 2, 0, w, ui.navigate);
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
      ui.wheel(2, contentBottom - 3, 0, cw, ui.navigate);
    } else if (!compact) {
      ui.wheel(2, contentBottom - 3, 0, cw, (_x, delta) =>
        app.scrollChat(-delta * Math.min(3, app.chatHeight || 3)),
      );
    }
    if (compact || roster.rows.length > count) {
      ui.wheel(2, count + 1, peopleX, side, (_x, delta) => {
        app.offset = Math.max(
          0,
          Math.min(app.offset + delta, roster.rows.length - count),
        );
        app.paint();
      });
    }
  }
  if (compact || !wide) {
    const unread = compact ? app.unreadCounts() : null;
    const unreadText = unread ? formatUnread(unread) : "";
    if (compact && unreadText) {
      const badge = "  " + unreadText + "  ";
      const bw = Math.min(w - 10, cells(badge));
      row(
        2,
        part(heading, w - bw, 3),
        part(badge, bw, unread.mentions || unread.dms ? 6 : 5),
      );
      if (!palette) {
        ui.click(2, w - bw, bw, () => {
          app.toggleCompact();
          app.paint();
        });
      }
    } else {
      row(2, part(heading, w, 3));
    }
    for (let i = 0; i < count; i++) row(3 + i, person(i));
    if (compact) {
      app.visibleMessage = null;
      return;
    }
  }
  const small = !wide && contentBottom - count <= 6;
  const top = wide ? 2 : 3 + count - (small ? 1 : 0);
  const chatHeight = contentBottom - 2 - top;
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

module.exports = { roomView, actionBarInfo, drawActionBar, formatUnread };
