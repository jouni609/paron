const { invite } = require("../lib/invite");
const {
  screen,
  editor,
  cursorAt,
  cells,
  clean,
  wrap,
  fit,
  palette,
  names,
  suffix,
} = require("./screen");
const { roomView } = require("./room-view");
const { helpView } = require("./help");
const { targets } = require("./mouse");

const wordmark = [
  "██████▄   ▄████▄   ██████▄   ▄████▄   ██▄   ██",
  "██   ██  ██    ██  ██   ██  ██    ██  ███▄  ██",
  "██████▀  ████████  ██████▀  ██    ██  ██ ▀▄ ██",
  "██       ██    ██  ██  ▀██  ██    ██  ██  ▀███",
  "██       ██    ██  ██   ██   ▀████▀   ██   ▀██",
];
const icons = {
  new: "+",
  favorites: "☆",
  audio: "∿",
  settings: "≡",
  name: "@",
};
const keys = {
  mute: "M",
  sound: "D",
  volume: "V",
  invite: "I",
  settings: "S",
  favorite: "F",
  help: "?",
  compact: "C",
  audio: "F5",
};

function prompt(ui, app) {
  const { w, h, part, row, caret, paired, full } = ui;
  const { mode, session: s } = app;
  const commands = mode === "commands";
  const finding = mode === "find";
  const selected = mode === "lobby" && app.lobbyIndex !== -1;
  const browsing = mode === "messages";
  const active = mode !== "room" && !selected && !browsing;
  const key = finding
    ? "findText"
    : commands
      ? "query"
      : s
        ? "draft"
        : app.focus
          ? "target"
          : "name";
  const value = app[key];
  const pos = app.cursor[key] ?? Array.from(value).length;
  const hint = finding
    ? "Search messages or names"
    : commands
      ? " Find a command"
      : s
        ? active
          ? "Write a message  ·  @ people"
          : browsing
            ? app.selectedMessage?.private
              ? "R to reply privately via /dm"
              : "R to reply to a message"
            : "Press Enter to chat"
        : app.focus
          ? "Room name or invite link"
          : "Display name";
  const reserved = commands
    ? Math.min(
        7,
        h - 7,
        (s ? app.roomActions : app.lobbyActions).length +
          app.extraCommands.length,
      )
    : 0;
  const input = editor(
    value,
    pos,
    w - 7,
    mode === "chat" ? Math.min(4, 1 + Math.floor((h - 13) / 3)) : 1,
  );
  const y = h - 3 - input.rows.length - reserved;
  const border = (line, first) => {
    const tint = active ? 5 : 7;
    const saved = first && app.stashed && !commands && !finding;
    const tag = saved ? " ◆ Draft saved " : "";
    row(
      line,
      part(" " + (first ? "╭─" : "╰─"), 3, tint),
      part("─".repeat(w - 6 - cells(tag)), w - 6 - cells(tag), 7),
      ...(saved ? [part(tag, cells(tag), 5)] : []),
      part((first ? "─╮" : "─╯") + " ", 3, tint),
    );
    if (saved && !browsing && !app.draft) {
      ui.click(line, w - 3 - cells(tag), cells(tag), "stash");
    }
  };
  border(y, true);
  const inputRow = (line, ...chunks) =>
    row(
      line,
      part(" │", 2, active ? 5 : 7),
      ...chunks,
      part("│ ", 2, active ? 5 : 7),
    );
  input.rows.forEach((text, i) => {
    const prefix = i ? "   " : commands ? " ❯/" : finding ? " ? " : " ❯ ";
    const cmd = commands && value ? app.commands[app.choice]?.[0] : null;
    const valCells = cells(value);
    const ghost =
      cmd?.startsWith(value.toLowerCase()) &&
      cmd.length > value.length &&
      input.offset === 0 &&
      pos === Array.from(value).length &&
      valCells < w - 7;
    if (!commands || !ghost) {
      ui.click(y + i + 1, 0, w, (col) => {
        if (app[key] !== value) return;
        app.lobbyIndex = -1;
        if (mode === "room" || browsing) {
          app.selectedMessage = null;
          app.mode = "chat";
        }
        app.cursor[key] = cursorAt(input, i, Math.max(0, col - 5));
        app.error = "";
        app.paint();
      });
    }
    if (browsing && (app.error || app.copyNotice)) {
      inputRow(
        y + i + 1,
        part("  " + (app.error || app.copyNotice), w - 4, app.error ? 6 : 4),
      );
    } else if (ghost) {
      ui.click(y + i + 1, 5, w - 5, "tab");
      inputRow(
        y + i + 1,
        part(prefix, 3, 5),
        part(value, valCells),
        part(cmd.slice(value.length) + "   ⇥ Tab", w - 7 - valCells, 3),
      );
    } else {
      inputRow(
        y + i + 1,
        part(prefix, 3, active ? 5 : 3),
        part(value ? text : hint, w - 7, value && active ? 2 : 3),
      );
    }
  });
  border(h - 2 - reserved, false);
  if (active) caret(y + 1 + input.y, 5 + input.x);
  if (browsing) {
    const text =
      w >= 58
        ? "↑↓  R Reply  Y Copy  Q Quote  + React  O Link  Esc Back"
        : "↑↓  R Reply  Y Copy  Esc Back";
    full(h - 1, text, 3);
    ui.links(h - 1, 2, text, {
      "↑": "up",
      "↓": "down",
      "R Reply": "r",
      "Y Copy": "y",
      "Q Quote": "q",
      "+ React": "+",
      "O Link": "o",
      "Esc Back": "escape",
    });
  } else if (app.error) full(h - 1, app.error, 6);
  else if (finding) {
    const text =
      w >= 58
        ? "↑ Older   ↓ Newer   Enter Jump   Esc Back"
        : "↑↓ Match   Enter Jump   Esc Back";
    full(h - 1, text, 3);
    ui.links(h - 1, 2, text, {
      "↑": "up",
      "↓": "down",
      "Enter Jump": "return",
      "Esc Back": "escape",
    });
  } else if (commands) {
    const hint =
      w >= 52
        ? "↑↓ Select    Tab Complete    Enter Run    Esc Back"
        : "↑↓ Select   Enter Run   Esc Back";
    full(h - 1, hint, 3);
    ui.links(h - 1, 2, hint, {
      "↑": "up",
      "↓": "down",
      "Tab Complete": "tab",
      "Enter Run": "return",
      "Esc Back": "escape",
    });
  } else if (mode === "welcome") {
    paired(h - 1, "Enter  Continue", "Esc  Quit", 5);
    ui.click(h - 1, 2, 15, "return");
    ui.click(h - 1, w - 11, 9, "escape");
  } else if (!s) {
    const who = app.focus ? app.name.trim() || "Guest" : "Display name";
    const hint = selected
      ? "Enter Open   Esc Back"
      : app.focus
        ? "Enter Join   ↑↓ Menu"
        : "Enter Next   Tab Back";
    paired(
      h - 1,
      !app.focus && w >= 60
        ? "Display name    Ctrl+U Clear"
        : w >= 60
          ? who +
            "   ·   " +
            (app.options.textOnly || app.options.skipAudio
              ? "Text only"
              : app.options.demo
                ? "Demo"
                : "Join muted")
          : who,
      hint,
      3,
      selected ? 5 : 3,
    );
    ui.links(h - 1, w - cells(hint) - 2, hint, {
      "Enter Join": "return",
      "Enter Open": "return",
      "Esc Back": "escape",
      "↑↓ Menu": "down",
      "Enter Next": "return",
      "Tab Back": "tab",
    });
    ui.click(h - 1, 2, Math.min(cells(who), w - cells(hint) - 4), "tab");
    if (!app.focus && w >= 60) ui.click(h - 1, 18, 12, "clear");
  } else if (active) {
    const stash = app.stashed
      ? value
        ? ""
        : "Ctrl+S Restore"
      : "Ctrl+S Stash";
    const info = app.mention
      ? "↑↓  Tab Insert  Esc Back"
      : !s.canSend
        ? "Waiting for peers   Esc Hold"
        : w >= 82
          ? "Enter Send   Esc Hold   ↑↓ History   Ctrl+K Commands" +
            (stash ? "   " + stash : "")
          : w >= 50 && stash
            ? "Enter Send   Esc Hold   " + stash
            : "Enter Send   Esc Hold";
    paired(
      h - 1,
      info,
      w < cells(info) + 14 ? "" : Array.from(value).length + " / 512",
      s.canSend ? 3 : 5,
      Array.from(value).length >= 512 ? 6 : 3,
    );
    ui.links(h - 1, 2, info, {
      "Enter Send": "return",
      "Esc Hold": "escape",
      "Esc Back": "escape",
      "↑": "up",
      "↓": "down",
      "Ctrl+K Commands": "palette",
      "Ctrl+S Stash": "stash",
      "Ctrl+S Restore": "stash",
      "Tab Insert": "tab",
    });
  } else {
    const narrow = w < 67;
    const left = app.draft
      ? narrow
        ? "Enter Resume"
        : "Enter Resume    / Commands"
      : app.compact
        ? narrow
          ? "C Expand"
          : "C Expand    / Commands    I Invite"
        : narrow
          ? "/ Commands"
          : w >= 88
            ? "/ Commands    B Messages    R Reply    ? Keys"
            : "/ Commands    I Invite    ? Keys";
    const right = narrow
      ? s.demo
        ? "Esc Leave  P Talk"
        : "? Keys   Esc Leave"
      : (s.demo ? "P Speaker   " : "") + "Esc Leave   Q Quit";
    paired(h - 1, left, right, 3, 3);
    ui.links(h - 1, 2, left, {
      "/ Commands": "palette",
      "B Messages": "b",
      "R Reply": "r",
      "I Invite": "i",
      "? Keys": "?",
      "Enter Resume": "return",
      "C Expand": "c",
    });
    ui.links(h - 1, w - cells(right) - 2, right, {
      "? Keys": "?",
      "Esc Leave": "escape",
      "P Talk": "p",
      "P Speaker": "p",
      "Q Quit": "q",
    });
  }
  return y;
}

function mentions(ui, app, bottom) {
  const mention = app.mention;
  const { names, index } = mention;
  const size = Math.min(4, names.length);
  const start = Math.max(0, Math.min(index - 1, names.length - size));
  ui.wheel(bottom - size, size, 0, ui.w, ui.navigate);
  names.slice(start, start + size).forEach((name, i) => {
    const active = start + i === index;
    ui.full(
      bottom - size + i,
      (active ? "❯ @" : "  @") + name,
      active ? 5 : 2,
      active ? 1 : 0,
    );
    ui.click(bottom - size + i, 0, ui.w, () => {
      if (app.mention?.names[start + i] !== name) return;
      app.mentionIndex = start + i;
      app.key("tab");
    });
  });
  return bottom - size;
}

function menu(ui, app, bottom) {
  const { w, part, row, paired } = ui;
  const matches = app.commands;
  const max = ui.h - bottom - 4;
  app.menuPage = max;
  const size = Math.max(1, Math.min(matches.length, max));
  const first = Math.max(
    0,
    Math.min(app.choice - Math.floor(size / 2), matches.length - size),
  );
  const top = bottom + 2;
  ui.wheel(bottom - 1, max + 4, 0, w, ui.navigate);
  paired(
    bottom - 1,
    app.session ? "Room commands" : "Lobby commands",
    matches.length ? app.choice + 1 + " / " + matches.length : "",
    3,
  );
  for (let i = 0; i < size; i++) {
    const index = first + i,
      item = matches[index];
    if (!item) {
      ui.full(top + 1, "No match · Ctrl+U to clear", 3);
      ui.click(top + 1, 2, 26, "clear");
      break;
    }
    const [cmd, label, key = keys[cmd] || ""] = item;
    ui.click(top + 1 + i, 0, w, () => {
      if (app.commands[index]?.[0] !== cmd) return;
      app.choice = index;
      return app.key("return");
    });
    const active = index === app.choice,
      bg = active ? 1 : 0;
    const end = w < 47 ? 0 : 8;
    const n = w >= 65 ? 21 : 15;
    row(
      top + 1 + i,
      part((active ? "  ❯ /" : "    /") + cmd, n, active ? 5 : 2, bg),
      part(label, w - n - end, active ? 2 : 3, bg),
      part(key, end, active ? 5 : 3, bg),
    );
  }
  return bottom - 1;
}

function brand(ui, y) {
  const wave = [
    "      ██      ",
    "   ▄▄ ██ ▄▄   ",
    "██ ██ ██ ██ ██",
    "   ▀▀ ██ ▀▀   ",
    "      ██      ",
  ];
  const wide = ui.w >= 66;
  wordmark.forEach((line, i) => {
    const tone = [2, 2, 8, 9, 10][i];
    if (wide) {
      ui.centered(
        y + i,
        cells(line) + 17,
        ui.part(wave[i], 17, 5),
        ui.part(line, cells(line), tone),
      );
    } else ui.center(y + i, line, tone);
  });
}

function lobby(ui, app, bottom) {
  const { w, center, centered, part } = ui;
  const welcome = app.mode === "welcome";
  const actions = app.lobbyActions;
  const span = Math.min(46, w - 4);
  const spaced = bottom >= 21;
  const height = welcome
    ? 4
    : actions.length * (spaced ? 2 : 1) + (bottom >= 16 ? 2 : 0);
  const big = bottom >= height + 8 && w >= 50;
  const gap = big ? 2 : 1;
  let y = Math.max(0, Math.floor((bottom - height - gap - (big ? 5 : 1)) / 2));
  if (big) {
    brand(ui, y);
    y += 5;
  } else center(y++, "▂▅█▃  P A R O N", 5);
  y += gap;
  if (welcome) {
    center(y++, "Welcome to Paron");
    center(y++, "What should people call you?", 3);
    center(
      y + 1,
      app.options.textOnly
        ? "Text chat only"
        : "Next, choose your audio devices.",
      3,
    );
    return;
  }
  ui.wheel(0, bottom, 0, w, ui.navigate);
  const left = Math.floor((w - span) / 2);
  actions.forEach(([action, title, key], i) => {
    const current = i === app.lobbyIndex;
    const label =
      action === "favorites" && app.favorites.length
        ? title + " (" + app.favorites.length + ")"
        : title;
    const bg = current ? 1 : 0;
    centered(
      y,
      span,
      part(current ? " ❯ " : "   ", 3, 5, bg),
      part(icons[action], 3, current ? 5 : 3, bg),
      part(label, span - 12, current ? 5 : 2, bg),
      part(key, 6, current ? 5 : 3, bg),
    );
    ui.click(y, left, span, () => app.lobbyAction(action));
    y += spaced ? 2 : 1;
  });
  if (bottom >= 16) {
    const hint =
      app.options.mouse === false
        ? "F6  Mouse off    Ctrl+K  Commands"
        : "Ctrl+K  Commands    Ctrl+C  Quit";
    const row = y + (spaced ? 0 : 1);
    center(row, hint, 3);
    ui.links(row, Math.floor((w - cells(hint)) / 2), hint, {
      "Ctrl+K  Commands": "palette",
      "Ctrl+C  Quit": "interrupt",
    });
  }
}
function panel(ui, app, status) {
  const { w, h, full, part, row, rule, paired } = ui;
  const { session: s, mode, theme } = app;
  const bottom = h - 1;
  const footer = (text, actions = {}) => {
    full(bottom, text, 3);
    ui.links(bottom, 2, text, {
      "Esc Back": "escape",
      "Esc Save": "escape",
      "Esc Clear": "escape",
      "↑": "up",
      "↓": "down",
      "←": "left",
      "→": "right",
      ...actions,
    });
  };
  if (
    ["settings", "volume", "radar", "favorites", "network", "who"].includes(
      mode,
    )
  ) {
    ui.wheel(0, h, 0, w, ui.navigate);
  }
  const titles = {
    who: "Participants",
    speakers: "Speakers",
    settings: "Settings",
    favorites: "Favorites",
    volume: "Mixer",
    radar: "Stereo radar",
    network: "Network",
    stats: "Audio statistics",
    help: "Keyboard shortcuts",
    invite: "Invite a friend",
  };
  const detail =
    mode === "settings" && app.options.profileId
      ? "Profile " + app.options.profileId.slice(0, 8)
      : s?.title || status;
  paired(
    0,
    "▂▅█  " + titles[mode],
    fit(detail, w - 11 - cells(titles[mode])).trimEnd(),
    5,
  );
  rule(1);
  rule(bottom - 1);
  const option = (i, active, title, value = "", tint = 2) => {
    const bg = active ? 1 : 0;
    const n = cells(value) + 2;
    row(
      i,
      part(active ? "  ❯ " : "", 4, 5, bg),
      part(title, w - n - 4, active ? 5 : tint, bg),
      part(value, n, active ? 2 : 3, bg),
    );
  };
  if (mode === "settings") {
    const opts = [
      ["Theme", theme],
      ["Voice threshold", app.vad || "Always on"],
      ["Opus bitrate", app.bitrate / 1000 + " kbps"],
      app.canChooseDevices
        ? ["Audio devices", s ? "Switch  ↗" : "Test / select"]
        : [
            "Colors",
            ui.depth >= 24
              ? "TrueColor"
              : ui.depth >= 8
                ? "256"
                : ui.depth >= 4
                  ? "16"
                  : "Plain",
          ],
    ];
    const step = h >= 16 ? 2 : 1;
    opts.forEach(([a, b], i) => {
      const y = 3 + i * step;
      const adjustable = i < 3;
      const value = adjustable ? "‹ " + b + " ›" : String(b);
      option(y, i === app.setting, a, value);
      if (!adjustable) {
        if (app.canChooseDevices) ui.click(y, 0, w, "a");
        return;
      }
      const arrow = w - 2 - cells(value);
      ui.click(y, 0, w, (col) => {
        app.setting = i;
        if (col >= arrow - 1 && col <= arrow + 1) return app.key("left");
        if (col >= w - 4) return app.key("right");
        app.paint();
      });
    });
    const hint = [
      "Use ← and → to preview themes.",
      "Lower to pick up softer voices. Zero sends continuously.",
      "Higher quality uses more data for each listener.",
      s
        ? "Switch devices and mute the mic."
        : "Select devices or compare a recording in PCM and Opus.",
    ][app.setting];
    wrap(hint, w - 4, true).forEach((line, i) =>
      full(4 + step * 4 + i, line, 3),
    );
    footer(
      app.setting === 3
        ? "Enter Devices    Esc Save & back"
        : "↑↓ Select    ←→ Adjust    Esc Save",
      { "Enter Devices": "return", "Esc Save & back": "escape" },
    );
  } else if (mode === "favorites") {
    const count = h - 6;
    const list = app.matchingFavorites;
    const start = Math.max(0, app.favoriteIndex - count + 1);
    const q = suffix(app.favoriteQuery, w - 6);
    full(2, q ? "/ " + q : "Type to filter by room name", q ? 5 : 3);
    if (q) ui.caret(2, 4 + cells(q));
    if (!app.favorites.length) {
      full(3, "No saved rooms yet");
      full(5, "Press F in a room to save it.", 3);
    } else if (!list.length) {
      full(4, "No match · Esc to clear", 3);
      ui.click(4, 2, 23, "escape");
    }
    list.slice(start, start + count).forEach((item, i) => {
      const active = i + start === app.favoriteIndex;
      option(
        i + 4,
        active,
        item.name,
        (app.estimates?.has(item.code)
          ? app.estimates.get(item.code) + "  "
          : app.counting
            ? "…  "
            : item.lastCount
              ? "Last " + item.lastCount + "  "
              : "") + (active ? "Enter ↵" : ""),
      );
      ui.click(i + 4, 0, w, () => {
        if (app.matchingFavorites[start + i] !== item) return;
        app.favoriteIndex = start + i;
        return app.key("return");
      });
    });
    footer(
      app.favoriteQuery
        ? "Enter Join   Del Remove   Esc Clear"
        : "Enter Join   Del Remove   Esc Back",
      { "Enter Join": "return", "Del Remove": "delete" },
    );
  } else if (mode === "who") {
    const peers = s.people;
    const selected = Math.max(0, Math.min(app.whoIndex || 0, peers.length - 1));
    const current = peers[selected];
    const keyText = current?.key ? "#" + current.key : "No key available";
    const keyLines = wrap(keyText, w - 4);
    const detailRows = 1 + keyLines.length;
    const count = Math.max(1, h - 4 - detailRows);
    const start = Math.max(
      0,
      Math.min(selected - Math.floor(count / 2), peers.length - count),
    );
    peers.slice(start, start + count).forEach((m, i) => {
      const idx = start + i;
      const friend = !!app.profile?.data.friends[m.key];
      const name = (friend ? "★ " : "") + m.name;
      const statusTag = m.isSelf ? "you" : m.presence || "online";
      const shortKey = m.key ? "#" + m.key.slice(0, 8) : "";
      const tag =
        w >= 48
          ? statusTag + (shortKey ? "  " + shortKey : "")
          : shortKey || statusTag;
      option(2 + i, idx === selected, name, tag);
      ui.click(2 + i, 0, w, () => {
        if (s.people[idx] !== m) return;
        app.whoIndex = idx;
        app.copyNotice = "";
        app.paint();
      });
    });
    const detailY = bottom - 1 - detailRows;
    const label =
      app.copyNotice ||
      (current
        ? current.name +
          " · " +
          (current.isSelf ? "you" : current.presence || "online") +
          (app.profile?.data.friends[current.key] ? " · friend" : "")
        : "No participants");
    full(detailY, label, app.copyNotice ? 4 : 3);
    keyLines.forEach((line, i) => {
      full(detailY + 1 + i, line, current?.key ? 5 : 3, current?.key ? 1 : 0);
      if (current?.key) ui.click(detailY + 1 + i, 2, cells(line), "y");
    });
    footer("↑↓ Select   Y Copy #key   Esc Back", { "Y Copy #key": "y" });
  } else if (mode === "speakers") {
    const peers = s.people
      .slice()
      .sort(
        (a, b) =>
          Number(s.active.has(b.peerId)) - Number(s.active.has(a.peerId)),
      );
    const count = h - 6;
    const offset = Math.min(
      app.speakerOffset || 0,
      Math.max(0, peers.length - count),
    );
    const bars = w >= 55 ? 16 : 8;
    paired(
      2,
      s.room?.voiceTarget ? "Private voice" : "Mic " + s.micLabel,
      s.remaining ? s.remaining + "s" : s.duration,
      5,
    );
    ui.wheel(3, count, 0, w, ui.navigate);
    peers.slice(offset, offset + count).forEach((m, i) => {
      const live = s.active.has(m.peerId) && !m.isMuted;
      const tag =
        m.listening === false
          ? "text"
          : m.isMuted
            ? "mute"
            : live
              ? "live"
              : "";
      option(
        3 + i,
        live,
        m.name,
        tag.padEnd(5) + " " + s.meter(m.peerId, bars),
      );
    });
    footer("↑↓  M Mic   D Sound   Esc Back", { "M Mic": "m", "D Sound": "d" });
  } else if (mode === "volume" || mode === "radar") {
    const radar = mode === "radar";
    const mono = !s.stereo || (s.audio?.running && !s.audio.mixer.stereo);
    const hint = radar
      ? mono
        ? "Mono output · pan inactive"
        : "L  ← Stereo →  R    A Auto"
      : "Level 0–200%    F Focus";
    full(2, hint, 3);
    ui.links(2, 2, hint, { "A Auto": "a", "F Focus": "f" });
    const peers = s.people.slice(1);
    const selected = Math.min(app.volumeIndex, peers.length - 1);
    const start = Math.max(0, selected - (h - 6));
    if (!peers.length) full(3, "Waiting for peers", 3);
    peers.slice(start, start + h - 5).forEach((m, i) => {
      const level = s.volumes.get(m.peerId) ?? 100;
      const pan = s.pan(m.peerId);
      const n = w >= 58 ? 21 : 11;
      const bars = Math.round((n * level) / 200);
      const offset = Math.round(((pan + 100) * (n - 1)) / 200);
      const meter = radar
        ? "─".repeat(offset) + "●" + "─".repeat(n - 1 - offset)
        : "━".repeat(bars) + "─".repeat(n - bars);
      const value = radar
        ? pan === 0
          ? "C"
          : (pan < 0 ? "L" : "R") + Math.abs(pan)
        : level
          ? level + "%"
          : "Muted";
      const badge =
        s.focusId === m.peerId ? "★ " : s.focusId !== null ? "↓ " : "";
      option(
        3 + i,
        start + i === selected,
        badge + m.name,
        (w >= 48 ? s.meter(m.peerId, 6) + "  " : "") +
          meter +
          "  " +
          value.padStart(5),
      );
      ui.click(3 + i, 0, w, (col) => {
        const index = s.people.findIndex((p) => p.peerId === m.peerId) - 1;
        if (index < 0) return;
        app.volumeIndex = index;
        const x = col - (w - n - 9);
        if (x >= 0 && x < n) {
          const value = Math.round((20 * x) / (n - 1)) * 10;
          if (radar) s.setPan(m.peerId, value - 100);
          else {
            s.adjustVolume(m.peerId, value - (s.volumes.get(m.peerId) ?? 100));
          }
        }
        app.paint();
      });
    });
    footer(
      "↑↓ ←→  Tab " + (radar ? "Mixer" : "Radar") + "  F Focus  Esc Back",
      { "Tab Mixer": "tab", "Tab Radar": "tab", "F Focus": "f" },
    );
  } else if (mode === "invite") {
    const link =
      s.demo || !s.code ? s.code : s.room?.managed?.link || invite(s.code);
    full(2, "Invite link", 3);
    wrap(link || "Connecting...", w - 4).forEach((v, i) => {
      full(3 + i, v, 5, 1);
      if (!s.demo && s.code) ui.click(3 + i, 2, cells(v), "c");
    });
    if (!s.demo && s.code && !s.room?.managed) {
      full(6, "Legacy code", 3);
      wrap(s.code, w - 4).forEach((v, i) => full(7 + i, v, 2, 1));
    }
    if (!s.demo) {
      full(
        10,
        app.copyNotice || "Share only with your group.",
        app.copyNotice ? 4 : 3,
      );
    }
    if (!s.demo && h >= 16) full(12, "Paste the link into the lobby.", 3);
    footer(s.demo || !s.code ? "Esc Back" : "C Copy invite    Esc Back", {
      "C Copy invite": "c",
    });
  } else if (mode === "help") {
    helpView(ui, app, option, footer);
  } else if (mode === "network") {
    const peers = s.room.networkStats();
    const index = Math.min(app.networkIndex, peers.length - 1);
    const peer = peers[index];
    if (peer) {
      paired(2, peer.name, index + 1 + " / " + peers.length, 5);
      const ms = (n) => (n === null ? "--" : Math.round(n) + " ms");
      [
        ["Round trip", ms(peer.rtt)],
        ["Arrival jitter", ms(peer.jitter)],
        ["Buffer target", ms(peer.target)],
        ["Sequence gaps", peer.gaps ?? "--"],
        ["Send skips", peer.skipped ?? "--"],
        ["Voice out", peer.transport],
        ["Repaired in", peer.recovered ?? "--"],
      ].forEach(([a, b], i) => paired(4 + i, a, String(b), 3, 2));
      if (peer.target === null) full(10, "Legacy peer", 3);
      if (h >= 16 && peer.trend?.length) {
        const graph = (index, step) =>
          peer.trend
            .map(
              (pair) => "▁▂▃▄▅▆▇█"[Math.min(7, Math.floor(pair[index] / step))],
            )
            .join("");
        paired(12, "RTT", graph(0, 20), 3, 4);
        paired(13, "Jitter", graph(1, 3), 3, 5);
      }
    } else {
      full(3, s.room.recovering.size ? "Reconnecting" : "Waiting for peers", 3);
    }
    footer(s.audio ? "↑↓ Peer   Tab Audio   Esc Back" : "↑↓ Peer   Esc Back", {
      "Tab Audio": "tab",
    });
  } else if (mode === "stats") {
    const stats = s.audio?.getStats();
    if (stats) {
      [
        ["Device backend", stats.backend],
        ["Mix / VAD", stats.dsp],
        ["Max queue now", stats.queueMs + " ms"],
        ["Peak queue", stats.peakQueueMs + " ms"],
        ["Queue drops", stats.queueDrops],
        ["Concealed", stats.concealed],
        ["Delay trims", stats.trimmed],
        ["Output skips", stats.outputSkips],
        ["Invalid packets", stats.invalidPackets],
      ].forEach(([a, b], i) =>
        paired(3 + i, a, String(b), 3, i >= 4 && b ? 6 : 2),
      );
    } else full(4, "Audio unavailable", 3);
    footer(s.room ? "Tab Network    Esc Back" : "Esc Back", {
      "Tab Network": "tab",
    });
  }
}

function render(app, cols, rows, depth = 24) {
  if (app.picker) return app.picker.render(cols, rows, depth, app.theme);
  const { session: s, mode, theme } = app;
  const status =
    s?.status === "Joined"
      ? s.canSend
        ? "Connected"
        : s.room?.recovering?.size
          ? "Reconnecting"
          : s.room?.managed?.status || "Waiting for peers"
      : s?.status || (app.options.demo ? "Demo" : "Lobby");
  if (cols < 38 || rows < 13) {
    const w = cols - 1,
      h = rows,
      p = palette(theme, depth),
      lines = Array(rows).fill("");
    if (s && mode === "room" && w >= 31 && h >= 7) {
      const { click, wheel, links, navigate } = targets(lines, app, 0, 0, w);
      wheel(1, h - 4, 0, w, navigate);
      if (["Muted", "On"].includes(s.mic)) {
        click(h - 3, 0, 4 + s.micLabel.length, "m");
        click(h - 3, 7 + s.micLabel.length, 9, "d");
        if (!s.keys) {
          links(h - 2, 0, "M Mic   D Sound", { "M Mic": "m", "D Sound": "d" });
        }
      }
      links(h - 1, 0, "Esc Leave   Q Quit", {
        "Esc Leave": "escape",
        "Q Quit": "q",
      });
      const count = h - 4;
      const start = Math.min(app.offset, Math.max(0, s.people.length - count));
      const line = (i, t, color = 2) => {
        lines[i] = p(0, true) + p(color) + fit(t, w);
      };
      line(0, fit(s.title, w - 15) + fit(status, 15), 5);
      s.people.slice(start, start + count).forEach((m, i) => {
        const talking = !m.isMuted && s.active.has(m.peerId);
        line(
          i + 1,
          fit((m.isSelf ? "> " : "  ") + m.name, w - 6) +
            (m.isMuted ? "mute" : talking ? "talk" : ""),
          talking ? 4 : 2,
        );
      });
      line(
        h - 3,
        s.warning
          ? "! Talking while muted"
          : "Mic " +
              s.micLabel +
              "   Sound " +
              (s.deaf || !["On", "Muted"].includes(s.mic) ? "Off" : "On"),
        4,
      );
      line(
        h - 2,
        s.keys?.ptt
          ? "PTT F" + s.talkKey + "   F9 Lock   F10 Sound"
          : s.keys?.ptm
            ? "Hold F" + s.talkKey + " to mute"
            : s.keys
              ? "Global F9 Mic   F10 Sound"
              : "M Mic   D Sound",
        3,
      );
      line(h - 1, "Esc Leave   Q Quit   38x13 Full", 3);
      return lines;
    }
    lines[0] = "Resize to 38 x 13 or Q to quit".slice(0, Math.max(0, w));
    return lines;
  }

  const main = [
    "lobby",
    "welcome",
    "room",
    "messages",
    "chat",
    "commands",
    "find",
  ].includes(mode);
  const ui = screen(
    cols,
    rows,
    theme,
    depth,
    main ? (s ? 112 : 78) : 70,
    main ? (s ? Infinity : mode === "welcome" ? 20 : 27) : 18,
    app,
  );
  if (!main) panel(ui, app, status);
  else {
    let bottom = prompt(ui, app);
    if (mode === "commands") bottom = menu(ui, app, bottom);
    else if (app.mention) bottom = mentions(ui, app, bottom);
    if (s) {
      const saved = app.favorites.some((f) => f.code === s.code);
      roomView(
        ui,
        app,
        bottom,
        status,
        (saved ? "★ " : "") + (s.title || "Room"),
      );
    } else if (mode !== "commands") lobby(ui, app, bottom);
    else if (bottom > 8) {
      if (ui.w >= 50) brand(ui, Math.floor((bottom - 5) / 2));
    }
  }
  return ui.lines;
}
module.exports = { render, names, clean, wrap, fit, palette };
