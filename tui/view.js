const { invite } = require("../lib/invite");
const themes = {
  "Paron Night": "0b0f14 111820 d8e2ed 91a3b8 45e6b0 64cfff ff8094",
  "Catppuccin Mocha": "1e1e2e 313244 cdd6f4 a6adc8 a6e3a1 cba6f7 f38ba8",
  "Tokyo Night": "1a1b26 24283b c0caf5 9aa5ce 9ece6a 7aa2f7 f7768e",
};
const names = Object.keys(themes);
const paletteCache = new Map();
function palette(theme, depth) {
  const bucket = depth >= 24 ? 24 : depth >= 8 ? 8 : 1;
  const key = theme + ":" + bucket;
  let fn = paletteCache.get(key);
  if (fn) return fn;
  if (bucket === 1) {
    fn = () => "";
  } else {
    const colors = themes[theme]
      .split(" ")
      .map((hex) => hex.match(/../g).map((s) => parseInt(s, 16)));
    const codes = colors.map((rgb) => {
      if (bucket === 24) return "2;" + rgb.join(";");
      const cube = rgb.map((x) => Math.max(0, Math.round((x - 55) / 40)));
      return "5;" + (16 + 36 * cube[0] + 6 * cube[1] + cube[2]);
    });
    const fg = codes.map((code) => "\x1b[38;" + code + "m");
    const bg = codes.map((code) => "\x1b[48;" + code + "m");
    fn = (index, isBg = false) => (isBg ? bg[index] : fg[index]);
  }
  paletteCache.set(key, fn);
  return fn;
}
const ASCII_PRINTABLE = /^[\x20-\x7e]*$/;
const CONTROL_RE = /[\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}]/gu;
const MARK_RE = /\p{Mark}/u;
const WIDE_RE =
  /[\u1100-\u115f\u2329\u232a\u2e80-\ua4cf\uac00-\ud7a3\uf900-\ufaff\ufe10-\ufe6f\uff01-\uff60\uffe0-\uffe6\u{1f000}-\u{1faff}\u{20000}-\u{3ffff}]/u;
function clean(s) {
  const str = String(s ?? "").slice(0, 2048);
  if (ASCII_PRINTABLE.test(str)) return str;
  return str.replace(CONTROL_RE, " ").normalize("NFC");
}
function width(c) {
  const code = c.charCodeAt(0);
  if (code >= 0x20 && code <= 0x7e) return 1;
  return MARK_RE.test(c) ? 0 : WIDE_RE.test(c) ? 2 : 1;
}
function wrap(s, n, words = false) {
  if (n <= 0) return [""];
  const str = clean(s);
  if (ASCII_PRINTABLE.test(str)) {
    if (str.length <= n) return [str];
    const lines = [];
    let start = 0;
    while (str.length - start > n) {
      const cut = start + n;
      if (words && str.charCodeAt(cut) !== 32) {
        const gap = str.lastIndexOf(" ", cut - 1);
        if (gap > start) {
          lines.push(str.slice(start, gap));
          start = gap + 1;
          continue;
        }
      }
      lines.push(str.slice(start, cut));
      start = cut;
      if (words && str.charCodeAt(start) === 32) start++;
    }
    lines.push(str.slice(start));
    return lines;
  }
  const lines = [];
  let line = "",
    used = 0;
  for (const c of str) {
    const size = width(c);
    if (used + size > n) {
      const gap = words && c !== " " ? line.lastIndexOf(" ") : -1;
      if (gap > 0) {
        lines.push(line.slice(0, gap));
        line = line.slice(gap + 1);
        used = Array.from(line).reduce((a, ch) => a + width(ch), 0);
      } else {
        lines.push(line);
        line = "";
        used = 0;
        if (words && c === " ") continue;
      }
    }
    line += c;
    used += size;
  }
  lines.push(line);
  return lines;
}
function fit(s, n) {
  if (n <= 0) return "";
  const str = String(s ?? "").slice(0, 2048);
  if (ASCII_PRINTABLE.test(str)) {
    if (str.length >= n) return str.slice(0, n);
    return str + " ".repeat(n - str.length);
  }
  const cleaned = str.replace(CONTROL_RE, " ").normalize("NFC");
  let line = "";
  let used = 0;
  for (const c of cleaned) {
    const size = width(c);
    if (used + size > n) break;
    line += c;
    used += size;
  }
  return used < n ? line + " ".repeat(n - used) : line;
}
function tail(s, n) {
  if (n <= 0) return "";
  const str = clean(s);
  if (ASCII_PRINTABLE.test(str)) {
    return str.length <= n ? str : str.slice(str.length - n);
  }
  const chars = Array.from(str);
  let used = 0;
  let start = chars.length;
  while (start > 0) {
    const size = width(chars[start - 1]);
    if (used + size > n) break;
    used += size;
    start--;
  }
  return chars.slice(start).join("");
}
function render(app, cols, rows, depth = 24) {
  if (app.picker) return app.picker.render(cols, rows, depth, app.theme);
  const { session: s, mode, theme } = app;
  const w = Math.min(116, cols - 1);
  const h = Math.min(rows, 42);
  const p = palette(theme, depth);
  const lines = Array(rows).fill("");
  const status =
    s?.status === "Joined"
      ? s.canSend
        ? "Connected"
        : s.room?.recovering?.size
          ? "Reconnecting"
          : "Waiting for peers"
      : s?.status || (app.options.demo ? "Demo" : "Lobby");
  if (w < 37 || h < 13) {
    if (s && mode === "room" && w >= 31 && h >= 7) {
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
        "Mic " +
          s.micLabel +
          "   Sound " +
          (s.deaf || !["On", "Muted"].includes(s.mic) ? "Off" : "On"),
        4,
      );
      line(
        h - 2,
        s.keys?.ptt
          ? "PTT F8   F9 Lock   F10 Sound"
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
  const x = " ".repeat(Math.floor((cols - w) / 2));
  const y = Math.floor((rows - h) / 2);
  const part = (text, n, color = 2, bg = 0) =>
    p(bg, true) + p(color) + fit(text, n);
  const row = (i, ...chunks) => {
    lines[i + y] = x + chunks.join("");
  };
  const full = (i, text, color = 2, bg = 0) =>
    row(i, part("  " + text, w, color, bg));
  const label = (i, a, b) =>
    row(i, part("  " + a, w - b.length - 2, 5, 1), part(b, b.length + 2, 3, 1));
  const saved = s && app.favorites.some((f) => f.code === s.code);
  label(
    0,
    "PARON   /   " + (saved ? "* " : "") + (s?.title || "Voice"),
    status,
  );
  const bottom = h - 1;
  const field = (i, key, active = true) => {
    const chars = Array.from(app[key]);
    const pos = app.cursor[key] ?? chars.length;
    if (!active) return full(i, app[key], 3, 1);
    const prefix = key === "draft" ? "> " : "";
    const first = tail(chars.slice(0, pos).join(""), w - prefix.length - 5);
    const rest = chars.slice(pos).join("");
    full(i, prefix + first + "|" + rest, 5, 1);
  };
  if (mode === "welcome") {
    full(2, "Welcome to Paron", 5);
    full(4, "Choose a display name", 4);
    field(5, "name");
    full(
      7,
      app.options.textOnly
        ? "Text chat only"
        : "Next, select your audio devices.",
      3,
    );
    full(8, "You enter rooms muted.", 3);
    full(10, app.error || "", 6);
    full(bottom, "Enter Continue    Esc Quit", 3, 1);
  } else if (mode === "settings") {
    full(
      2,
      "Settings" +
        (app.options.profileId
          ? "   /   Profile " + app.options.profileId.slice(0, 8)
          : ""),
      5,
    );
    const opts = [
      ["Theme", theme],
      ["Voice threshold", app.vad || "Always on"],
      ["Opus bitrate", app.bitrate / 1000 + " kbps"],
      !app.options.demo && !app.options.textOnly && (!s || s.audio)
        ? ["A  Audio devices", s ? "Switch" : "Select / test"]
        : ["Colors", depth >= 24 ? "TrueColor" : depth >= 8 ? "256" : "Plain"],
    ];
    opts.forEach(([a, b], i) =>
      full(
        4 + i * 2,
        (i === app.setting ? "> " : "  ") + fit(a, 16) + b,
        i === app.setting ? 4 : 2,
        i === app.setting ? 1 : 0,
      ),
    );
    full(bottom, "Up/Down   Left/Right   Esc back", 3, 1);
  } else if (mode === "favorites") {
    full(2, "Favorites   " + app.favorites.length, 5);
    if (!app.favorites.length) full(4, "Press F in a room to save it.", 3);
    const first = Math.max(0, app.favoriteIndex - h + 6);
    app.favorites.slice(first, first + h - 5).forEach((item, i) => {
      const active = first + i === app.favoriteIndex;
      full(
        i + 4,
        (active ? "> " : "  ") + item.name,
        active ? 4 : 2,
        active ? 1 : 0,
      );
    });
    full(bottom, "Enter Join   Del Remove   Esc Back", 3, 1);
  } else if (!s) {
    if (app.options.skipAudio || app.options.textOnly) full(1, "Text only", 3);
    full(2, "Display name", 3);
    field(3, "name", app.focus === 0);
    full(5, "Room name or invite", 3);
    field(6, "target", app.focus === 1);
    full(
      app.focus === 0 ? 2 : 5,
      app.focus === 0 ? "> Display name" : "> Room name or invite",
      4,
    );
    full(8, "Enter  Join    F2  New room", 2);
    full(9, "Tab    Switch  F3  Settings", 3);
    full(10, "F4     Favorites (" + app.favorites.length + ")", 3);
    full(bottom, app.error || "Esc  Quit", app.error ? 6 : 3, 1);
  } else if (mode === "network") {
    const peers = s.room.networkStats();
    const index = Math.min(app.networkIndex, peers.length - 1);
    const peer = peers[index];
    if (peer) {
      full(2, index + 1 + "/" + peers.length + "   " + peer.name, 5);
      const ms = (n) => (n === null ? "--" : Math.round(n) + " ms");
      const entries = [
        ["Round trip", ms(peer.rtt)],
        ["Arrival jitter", ms(peer.jitter)],
        ["Buffer target", ms(peer.target)],
        ["Sequence gaps", peer.gaps ?? "--"],
        ["Send skips", peer.skipped ?? "--"],
      ];
      entries.forEach(([label, value], i) =>
        full(4 + i, fit(label, 19) + value),
      );
      if (peer.target === null) full(10, "Legacy peer", 3);
    } else {
      full(2, s.room.recovering.size ? "Reconnecting" : "Waiting for peers", 3);
    }
    full(
      bottom,
      s.audio
        ? "Up/Down Peer   Tab Audio   Esc Back"
        : "Up/Down Peer   Esc Back",
      3,
      1,
    );
  } else if (mode === "stats") {
    const stats = s.audio?.getStats();
    full(2, "Audio statistics", 5);
    if (stats) {
      const entries = [
        ["Device backend", stats.backend],
        ["Mix / VAD", stats.dsp],
        ["Max queue now", stats.queueMs + " ms"],
        ["Peak queue", stats.peakQueueMs + " ms"],
        ["Queue drops", stats.queueDrops],
        ["Output skips", stats.outputSkips],
        ["Invalid packets", stats.invalidPackets],
      ];
      entries.forEach(([label, value], i) =>
        full(i + 4, fit(label, 19) + value),
      );
    } else full(4, "Audio unavailable", 3);
    full(bottom, s.room ? "Tab Network    Esc Back" : "Esc  Back", 3, 1);
  } else if (mode === "volume") {
    full(2, "Local volume", 5);
    const peers = s.people.slice(1);
    const selected = Math.min(app.volumeIndex, peers.length - 1);
    const start = Math.max(0, selected - (h - 6));
    if (!peers.length) full(4, "Waiting for peers", 3);
    peers.slice(start, start + h - 5).forEach((m, i) => {
      const current = start + i === selected;
      const level = s.volumes.get(m.peerId) ?? 100;
      full(
        4 + i,
        (current ? "> " : "  ") +
          fit(m.name, w - 12) +
          (level ? level + "%" : "Muted"),
        current ? 4 : 2,
        current ? 1 : 0,
      );
    });
    full(bottom, "Up/Down   Left/Right   Esc back", 3, 1);
  } else if (mode === "invite") {
    full(2, "Invite", 5);
    const link = s.demo || !s.code ? s.code : invite(s.code);
    wrap(link || "Connecting...", w - 4).forEach((v, i) =>
      full(4 + i, v, 4, 1),
    );
    if (!s.demo && s.code) {
      full(7, "Legacy code", 3);
      wrap(s.code, w - 4).forEach((v, i) => full(i + 8, v, 2, 1));
    }
    full(10, app.copyNotice || "Share only with your group.", 3);
    full(bottom, s.demo ? "Esc  Back" : "C Copy invite   Esc Back", 3, 1);
  } else if (mode === "help") {
    const help = [
      "Enter   Chat   /  Commands",
      process.platform === "win32" && s.audio?.running
        ? "M Mic   /ptt   /hotkeys"
        : "M       Toggle microphone",
      "D Sound    V Speaker volume",
      "I       Show invite",
      "S Settings   C Compact   F Save",
      "PgUp/Dn Scroll chat",
      "Up/Down Scroll people",
      "Q       Quit",
      "Esc     Leave for lobby",
      s.demo ? "P       Change demo speaker" : "",
    ];
    help.forEach((v, i) => full(i + 2, v));
    full(bottom, "Esc  Back", 3, 1);
  } else {
    const compact = app.compact && mode === "room";
    const wide = !compact && w >= 74;
    const left = wide ? Math.min(30, Math.floor(w * 0.32)) : w;
    const body = h - 6;
    const count =
      wide || compact ? body : Math.min(Math.floor(body / 2), s.people.length);
    const start = Math.min(app.offset, Math.max(0, s.people.length - count));
    const people = s.people.slice(start, start + count).map((m) => {
      const status = m.isMuted
        ? "mute"
        : s.active.has(m.peerId)
          ? "talk"
          : m.isSelf
            ? "you"
            : "";
      return (
        part(
          (m.isSelf ? "> " : "  ") + m.name,
          left - 7,
          status === "talk" ? 4 : m.isSelf ? 5 : 2,
        ) + part(status, 7, status === "mute" ? 6 : status === "talk" ? 4 : 3)
      );
    });
    if (compact) {
      full(
        1,
        "People   " + s.people.length + (s.keys ? "    Global F9 / F10" : ""),
        3,
        1,
      );
      people.forEach((v, i) => row(2 + i, v));
      full(
        h - 4,
        "Mic  " +
          s.micLabel +
          "    Sound  " +
          (!["Muted", "On"].includes(s.mic) || s.deaf ? "Off" : "On"),
        4,
        1,
      );
      full(
        h - 2,
        app.draft ? "Enter  Resume draft" : "C Expand    Enter Chat    / Menu",
      );
      full(bottom, "? Keys   Esc Leave   Q Quit", 3, 1);
      return lines;
    }
    const cw = wide ? w - left : w;
    const chatHeight = wide ? body : body - count - 1;
    const messages = [];
    const cacheKey = [cw, theme, depth].join("/");
    for (const msg of s.history) {
      if (msg.cacheKey === cacheKey) {
        messages.push(...msg.lines);
        continue;
      }
      const prefix =
        msg.time + "  " + (msg.name ? fit(msg.name, 10).trimEnd() + "  " : "");
      const indent = Array.from(prefix).reduce((n, c) => n + width(c), 2);
      msg.lines = wrap(msg.text, cw - indent - 1, true).map(
        (t, i) =>
          part(i ? "" : "  " + prefix, indent, msg.name ? 5 : 3) +
          part(t, cw - indent, msg.name ? 2 : 3),
      );
      msg.cacheKey = cacheKey;
      messages.push(...msg.lines);
    }
    app.chatLines = messages.length;
    app.chatHeight = chatHeight;
    const commands = mode === "commands" ? app.commands : null;
    const size = commands
      ? Math.min(6, chatHeight, Math.max(1, commands.length))
      : 0;
    const visible = chatHeight - size;
    const end = Math.max(visible, messages.length - app.scroll);
    const chat = messages.slice(Math.max(0, end - visible), end);
    const range =
      s.people.length > count ? start + 1 + "-" + (start + count) + "/" : "";
    const heading = part("  People  " + range + s.people.length, left, 3, 1);
    const chatLabel = part(
      "  Chat" +
        (commands ? "   /   Commands" : app.scroll ? "   /   history" : ""),
      cw,
      3,
      1,
    );
    if (wide) row(1, heading, chatLabel);
    else {
      row(1, heading);
      row(2 + count, chatLabel);
    }
    for (let i = 0; i < count; i++) row(2 + i, people[i] || part("", left));
    for (let i = 0; i < visible; i++) {
      if (wide) {
        row(2 + i, people[i] || part("", left), chat[i] || part("", cw));
      } else row(3 + count + i, chat[i] || part("", cw));
    }
    full(
      h - 4,
      "Mic  " +
        s.micLabel +
        "    Sound  " +
        (!["Muted", "On"].includes(s.mic) ? "Off" : s.deaf ? "Off" : "On") +
        (s.keys?.ptt
          ? " PTT F8"
          : s.keys
            ? wide
              ? "     Global   F9 Mic   F10 Sound"
              : " Global"
            : ""),
      s.mic === "On" ? 4 : 3,
      1,
    );
    if (mode === "commands") {
      const first = Math.max(
        0,
        Math.min(app.choice - 1, commands.length - size),
      );
      for (let i = 0; i < size; i++) {
        const index = first + i;
        const selected = index === app.choice;
        const command = commands[index];
        const line = command
          ? (selected ? "> " : "  ") + fit("/" + command[0], 11) + command[1]
          : "No match";
        const menu = part("  " + line, cw, selected ? 4 : 3, selected ? 1 : 0);
        const peopleIndex = body - size + i;
        row(
          h - 4 - size + i,
          ...(wide ? [people[peopleIndex] || part("", left), menu] : [menu]),
        );
      }
      full(h - 2, "/" + app.query + "|", 5, 1);
      full(
        bottom,
        wide
          ? "Up/Down  Select    Tab  Complete    Enter  Run    Esc  Back"
          : "Tab Fill   Enter Run   Esc Back",
        3,
      );
      return lines;
    }
    if (mode === "chat") {
      field(h - 2, "draft");
      if (app.error || Array.from(app.draft).length >= 512) {
        full(bottom, app.error || "512 / 512   Enter Send   Esc Hold", 6, 1);
        return lines;
      }
    } else if (app.draft) full(h - 2, "Enter  Resume draft", 5, 1);
    else {
      full(
        h - 2,
        !["Muted", "On"].includes(s.mic)
          ? "Enter Chat   / Commands   I Invite"
          : wide
            ? "Enter Chat   / Commands   M Mic   D Sound   C Compact   S Settings"
            : "Enter Chat   / Commands   M Mic",
        2,
      );
    }
    full(
      bottom,
      mode === "chat"
        ? s.canSend
          ? wide
            ? "Enter  Send    Esc  Hold    Up/Down  History    Ctrl+K  Commands"
            : "Enter Send   Esc Hold   Ctrl+K Menu"
          : "Waiting for peers   Esc  Hold"
        : "? Keys   Esc Leave   Q Quit" +
            (s.demo ? (wide ? "    P Speaker" : "  P Talk") : ""),
      mode === "chat" && !s.canSend ? 6 : 3,
      1,
    );
  }
  return lines;
}
module.exports = { render, names, clean, wrap, fit, palette };
