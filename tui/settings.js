"use strict";
const { wrap, cells, names, gauge } = require("./screen");
const social = require("./social");
const rates = [24000, 48000, 96000];
const onOff = (value) => (value ? "On" : "Off");

// Rows are looked up by ID. Profile and device rows come and go with the
// session, so never depend on a fixed position.
function settings(app) {
  const s = app.session;
  const profile = app.profile?.data;
  return [
    {
      id: "theme",
      label: "Theme",
      value: app.theme,
      hint: "Use ← and → to preview themes.",
    },
    {
      id: "vad",
      label: "Voice threshold",
      value: app.vad || "Always on",
      hint: s?.keys?.ptt
        ? "Push to talk bypasses the threshold."
        : s?.audio?.running
          ? "Speech should pass ┃ and background noise stay below it."
          : "Lower to pick up softer voices. Zero sends continuously.",
    },
    {
      id: "bitrate",
      label: "Opus bitrate",
      value: app.bitrate / 1000 + " kbps",
      hint: "Higher quality uses more data for each listener.",
    },
    {
      id: "alerts",
      label: "Join/leave alerts",
      value: onOff(app.alerts),
      toggle: true,
      hint: "Play a short local sound when someone joins or leaves.",
    },
    {
      id: "typing",
      label: "Keep typing after send",
      value: onOff(app.typingDefault),
      toggle: true,
      hint: "Stay in the composer. Ctrl+T changes only this room.",
    },
    {
      id: "avatars",
      label: "Avatars",
      value: onOff(app.avatars),
      toggle: true,
      hint: "Show a symbol derived from each public key.",
    },
    ...(profile
      ? [
          {
            id: "identity",
            label: "Persistent identity",
            value: onOff(profile.enabled),
            toggle: true,
            hint: "Reuse one key across rooms. Applies from the next join.",
          },
          {
            id: "history",
            label: "Local history",
            value: onOff(profile.history),
            toggle: true,
            hint: "Save public chat here in plain text. Old files are kept.",
          },
        ]
      : []),
    ...(app.canChooseDevices
      ? [
          {
            id: "audio",
            label: "Audio devices",
            value: s ? "Switch  ↗" : "Test / select",
            hint: s
              ? "Switch devices and mute the mic."
              : "Select devices or compare a recording in PCM and Opus.",
          },
        ]
      : []),
  ];
}

function adjust(app, { id }, d) {
  const s = app.session;
  const cycle = (list, value) =>
    list[(list.indexOf(value) + d + list.length) % list.length];
  if (id === "theme") app.theme = cycle(names, app.theme);
  else if (id === "bitrate") {
    app.bitrate = cycle(rates, app.bitrate);
    if (s) {
      s.bitrate = app.bitrate;
      s.audio?.codec?.encoder.setBitrate(app.bitrate);
    }
  } else if (id === "vad") {
    app.vad = Math.min(500, Math.max(0, app.vad + 10 * d));
    if (s) {
      s.vad = app.vad;
      if (!s.keys?.ptt) s.audio?.setVAD(app.vad);
    }
  } else if (id === "alerts") app.setAlerts(!app.alerts);
  else if (id === "typing") {
    app.keepTyping = app.typingDefault = !app.typingDefault;
    app.persist();
  } else if (id === "avatars") {
    app.avatars = !app.avatars;
    app.persist();
  } else if (id === "identity" || id === "history") {
    const { data } = app.profile;
    try {
      if (id === "identity") app.profile.identity(!data.enabled);
      else social.setHistory(app, !data.history);
    } catch {
      app.error = "Could not save the local profile";
    }
  }
}

function settingsKey(app, k) {
  const list = settings(app);
  app.setting = Math.min(app.setting, list.length - 1);
  const item = list[app.setting];
  if (
    app.canChooseDevices &&
    (k.toLowerCase() === "a" || (k === "return" && item.id === "audio"))
  ) {
    return app.openDevices();
  }
  if (item.toggle && ["return", " ", "left", "right"].includes(k)) {
    adjust(app, item, 1);
  } else if (k === "escape" || k === "return") {
    app.mode = app.session ? app.back : "lobby";
    app.persist();
  } else if (k === "up" || k === "down") {
    app.setting =
      (app.setting + list.length + (k === "up" ? -1 : 1)) % list.length;
  } else if (k === "left" || k === "right") {
    adjust(app, item, k === "left" ? -1 : 1);
  }
}

function meterRow(ui, app, y) {
  const { w, part, row } = ui;
  const s = app.session;
  const n = Math.min(36, w - 18);
  const level = gauge(s.input, n);
  const mark =
    app.vad && !s.keys?.ptt ? Math.min(n - 1, gauge(app.vad, n)) : -1;
  const open = s.input > 0 && (mark < 0 || s.input >= app.vad);
  const bar = (from, to, color) =>
    part(
      "▰".repeat(Math.max(0, Math.min(level, to) - from)) +
        "·".repeat(Math.max(0, to - Math.max(level, from))),
      Math.max(0, to - from),
      color,
    );
  row(
    y,
    part("    Mic ", 8, 3),
    ...(mark < 0
      ? [bar(0, n, open ? 4 : 3)]
      : [
          bar(0, mark, open ? 4 : 3),
          part("┃", 1, 5),
          bar(mark + 1, n, open ? 4 : 3),
        ]),
    part(open ? "  Voice" : "  Quiet", w - 8 - n, open ? 4 : 3),
  );
}

function settingsView(ui, app, footer) {
  const { w, h, part, row, full } = ui;
  const list = settings(app);
  app.setting = Math.min(app.setting, list.length - 1);
  const current = list[app.setting];
  // The meter sits below its setting and scrolls with it.
  const lines = [];
  list.forEach((item, index) => {
    lines.push({ item, index });
    if (item.id === "vad" && app.session?.audio?.running) {
      lines.push({ meter: true });
    }
  });
  const size = Math.min(lines.length, h - 6);
  const at = lines.findIndex((line) => line.index === app.setting);
  const first = Math.max(
    0,
    Math.min(at - Math.floor(size / 2), lines.length - size),
  );
  lines.slice(first, first + size).forEach(({ item, index, meter }, i) => {
    const y = 2 + i;
    if (meter) return meterRow(ui, app, y);
    const active = index === app.setting;
    const bg = active ? 1 : 0;
    const device = item.id === "audio";
    const value = device ? item.value : "‹ " + item.value + " ›";
    const n = cells(value) + 2;
    const more =
      i === 0 && first
        ? "↑"
        : i === size - 1 && first + size < lines.length
          ? "↓"
          : " ";
    row(
      y,
      part(more, 2, 3, bg),
      part(active ? "❯ " : "", 2, 5, bg),
      part(item.label, w - n - 4, active ? 5 : 2, bg),
      part(value, n, active ? 2 : 3, bg),
    );
    const arrow = w - n;
    ui.click(y, 0, w, (col) => {
      app.setting = index;
      if (device) return app.key("return");
      if (item.toggle) {
        if (col >= arrow - 1) return app.key("return");
      } else if (col >= arrow - 1 && col <= arrow + 1) return app.key("left");
      else if (col >= w - 4) return app.key("right");
      app.paint();
    });
  });
  const colors =
    ui.depth >= 24
      ? "TrueColor"
      : ui.depth >= 8
        ? "256"
        : ui.depth >= 4
          ? "16"
          : "Plain";
  const hint =
    current.hint + (current.id === "theme" ? " Colors: " + colors + "." : "");
  wrap(hint, w - 4, true)
    .slice(0, 2)
    .forEach((line, i) => full(h - 4 + i, line, 3));
  footer(
    current.id === "audio"
      ? "Enter Devices    Esc Save & back"
      : current.toggle
        ? "↑↓ Select   Enter Toggle   Esc Save"
        : "↑↓ Select    ←→ Adjust    Esc Save",
    {
      "Enter Devices": "return",
      "Enter Toggle": "return",
      "Esc Save & back": "escape",
    },
  );
}

module.exports = { settings, settingsKey, settingsView, rates };
