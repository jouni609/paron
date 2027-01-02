const { cells, clean, filterText, suffix, wrap } = require("./screen");

function shortcuts(app) {
  const s = app.session;
  const rows = [
    [
      "Write a message",
      "Enter / Space",
      "Enter sends. Esc holds the draft. Enter in the room resumes it.",
    ],
    [
      "Select message",
      "B",
      "Click a message or use ↑ and ↓ to select. Esc goes back.",
    ],
    [
      "Quick reply",
      "R",
      "Mention the selected sender or the latest other sender. Everyone in the room sees the reply.",
    ],
    [
      "Copy message",
      "Y",
      "Copy the selected message to the clipboard without the sender or timestamp.",
    ],
    [
      "Stash / restore",
      "Ctrl+S",
      "Set one draft aside. Send a quick reply or press Ctrl+S in an empty field to restore it.",
    ],
    [
      "Find in chat",
      "Ctrl+F",
      "Search names and messages. Enter jumps to a result. Esc cancels.",
    ],
    ["Keep typing", "Ctrl+T", "Keep the editor open after sending a message."],
    [
      "Commands",
      "/  Ctrl+K",
      "Search actions by name or description. Tab completes a command.",
    ],
    [
      "Mention",
      "@  Tab",
      "Type @ and part of a name. Select with ↑ or ↓ and insert with Tab.",
    ],
    [
      "History",
      "PgUp PgDn End",
      "Scroll through chat. End in the room jumps to the latest messages.",
    ],
    [
      "People",
      "↑ ↓",
      "Scroll participants in the room. In the editor, recall sent messages instead.",
    ],
    [
      "Edit draft",
      "Ctrl+W / U",
      "Ctrl+W removes the previous word. Ctrl+U clears the active field.",
    ],
    [
      "Settings",
      "S",
      "Preview themes and adjust the voice threshold and Opus bitrate.",
    ],
    [
      "Compact mode",
      "C",
      "Hide chat and show more people. Enter opens chat temporarily.",
    ],
    [
      "Invite",
      "I",
      "Show the room invite. In a live room, press C to copy it.",
    ],
    [
      "Mouse " + (app.options.mouse === false ? "off" : "on"),
      "F6",
      "Toggle mouse capture for terminal text selection.",
    ],
  ];
  if (["Muted", "On"].includes(s.mic)) {
    rows.push(
      [
        "Microphone",
        "M",
        "Mute or unmute your microphone. In push-to-talk mode, toggle the lock.",
      ],
      [
        "Sound",
        "D",
        "Silence incoming sound without changing your microphone.",
      ],
      ["Speaker levels", "V", "Adjust one person's local volume with ← and →."],
      [
        "Mixer",
        "/mixer",
        "Use F to focus a speaker or restore the mix. Tab switches to stereo radar.",
      ],
      [
        "Stereo radar",
        "/radar",
        "Move the selected voice with ← and →. A restores automatic placement.",
      ],
      [
        "Audio alerts",
        "/alerts",
        "Toggle local join, leave, mic and sound cues. Off by default.",
      ],
    );
  }
  if (s.demo) {
    rows.push(["Demo speaker", "P", "Cycle between two speakers and silence."]);
  } else {
    rows.push(
      [
        "Favorite",
        "F",
        "Save or remove this room. Use F4 in the lobby to open favorites.",
      ],
      [
        "Network",
        "/network",
        "Show round trip (RTT), jitter and voice route for each peer.",
      ],
    );
    if (app.canChooseDevices) {
      rows.push([
        "Audio devices",
        "F5",
        "Switch devices during a call. The microphone restarts muted.",
      ]);
    }
    if (s.audio?.running) {
      rows.push([
        "Audio statistics",
        "/stats",
        "Inspect mixer queues and output skips. Tab opens Network.",
      ]);
      if (process.platform === "win32") {
        rows.push(
          [
            "Push to talk",
            "/ptt",
            "Hold " +
              s.holdKey +
              " to talk. F9 toggles the lock. These keys work outside Paron.",
          ],
          [
            "Push to mute",
            "/ptm",
            "Hold " +
              s.holdKey +
              " to mute while speaking. F9 or M cancels automatic reopening.",
          ],
          [
            "Hold key",
            "/pttkey",
            "Cycle available hold keys. Changing the key disables active global controls.",
          ],
          [
            "Global shortcuts",
            "/hotkeys",
            "Toggle global F9 microphone and F10 sound controls.",
          ],
        );
      }
    }
  }
  if (!s.demo) {
    for (const [command, usage] of app.extraCommands) {
      rows.push([
        command[0].toUpperCase() + command.slice(1),
        "/" + command,
        usage + " · Type /" + command + " in the room command menu.",
      ]);
    }
  }
  rows.push([
    "Leave / Quit",
    "Esc / Q",
    "In the room, Esc returns to the lobby and Q quits. Ctrl+C quits from any view.",
  ]);
  const words = app.helpQuery.toLowerCase().trim().split(/\s+/);
  return rows.filter((row) => {
    const text = row.join(" ").toLowerCase();
    return words.every((word) => text.includes(word));
  });
}

function helpKey(app, k) {
  if (k === "escape") {
    if (app.helpExpanded) app.helpExpanded = false;
    else if (app.helpQuery) {
      app.helpQuery = "";
      app.helpIndex = 0;
    } else {
      app.helpIndex = 0;
      app.mode = app.back;
    }
  } else if (k === "return") {
    if (shortcuts(app).length) app.helpExpanded = !app.helpExpanded;
  } else if (["up", "down", "home", "end", "pageup", "pagedown"].includes(k)) {
    const last = shortcuts(app).length - 1;
    const step = k.startsWith("page") ? app.helpPage || 5 : 1;
    const pos =
      k === "home"
        ? 0
        : k === "end"
          ? last
          : app.helpIndex + (k.endsWith("up") ? -step : step);
    app.helpIndex = Math.max(0, Math.min(last, pos));
  } else if (
    typeof k === "object" ||
    k === "clear" ||
    k === "backspace" ||
    Array.from(k).length === 1
  ) {
    app.helpQuery =
      typeof k === "object"
        ? Array.from(app.helpQuery + clean(k.paste))
            .slice(0, 32)
            .join("")
        : filterText(app.helpQuery, k);
    app.helpIndex = 0;
    app.helpExpanded = false;
  }
}

function helpView(ui, app, option, footer) {
  const { w, h, paired, full } = ui;
  const rows = shortcuts(app);
  app.helpIndex = Math.max(0, Math.min(app.helpIndex, rows.length - 1));
  const count = rows.length ? app.helpIndex + 1 + " / " + rows.length : "";
  const query = suffix(app.helpQuery, w - cells(count) - 7);
  paired(2, "/ " + (query || "Find a key or action"), count, query ? 5 : 3);
  ui.caret(2, 4 + cells(query));
  const details =
    app.helpExpanded && rows.length
      ? wrap(rows[app.helpIndex][2], w - 6, true)
      : [];
  const size = h - 6 - details.length;
  app.helpPage = size;
  const start = Math.max(
    0,
    Math.min(app.helpIndex - Math.floor(size / 2), rows.length - size),
  );
  ui.wheel(2, h - 4, 0, w, ui.navigate);
  if (!rows.length) full(4, "No match · Esc to clear", 3);
  rows.slice(start, start + size).forEach(([label, key], i) => {
    const index = start + i;
    const y = i + 3 + (index > app.helpIndex ? details.length : 0);
    option(y, index === app.helpIndex, label, key);
    if (index === app.helpIndex) {
      details.forEach((line, j) => full(y + 1 + j, "  " + line, 3));
    }
    ui.click(y, 0, w, () => {
      if (shortcuts(app)[index]?.[0] !== label) return;
      app.helpExpanded = index !== app.helpIndex || !app.helpExpanded;
      app.helpIndex = index;
      app.paint();
    });
  });
  const esc = app.helpExpanded
    ? "Esc Fold"
    : app.helpQuery
      ? "Esc Clear"
      : "Esc Back";
  footer((rows.length ? "↑↓ Select  Enter Info  " : "") + esc, {
    "Enter Info": "return",
    "Esc Fold": "escape",
  });
}

module.exports = { helpKey, helpView };
