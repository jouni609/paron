"use strict";
const { fit, palette } = require("./screen");
const { targets } = require("./mouse");

const isSmall = (cols, rows) => cols < 38 || rows < 13;
// The small room and speaker views work from 32 x 7.
const available = (app, cols, rows) =>
  !!app.session &&
  ["room", "speakers"].includes(app.mode) &&
  cols >= 32 &&
  rows >= 7;

// Limit input to what the small window shows. One letter never ends a call.
function miniKey(app, k, cols, rows) {
  if (k === "interrupt") return app.quit();
  const key = typeof k === "string" ? k.toLowerCase() : "";
  if (app.picker) {
    if (key === "escape") return app.key(k);
  } else if (available(app, cols, rows)) {
    const room = app.mode === "room";
    // Other views opened before shrinking the window have no small layout.
    if (!room) app.back = "room";
    if (
      ["m", "d", "escape", "up", "down"].includes(key) ||
      (room && ["q", "y", "n"].includes(key))
    ) {
      return app.key(k);
    }
  }
  if (!app.session && key === "q") return app.quit();
}

function bySpeech(s) {
  return s.people
    .slice()
    .sort(
      (a, b) => Number(s.active.has(b.peerId)) - Number(s.active.has(a.peerId)),
    );
}

function miniView(app, cols, rows, depth, status) {
  const { session: s, mode } = app;
  const w = cols - 1,
    h = rows,
    p = palette(app.theme, depth),
    lines = Array(rows).fill("");
  if (!available(app, cols, rows)) {
    const how = s ? "Ctrl+C to quit" : "Q to quit";
    lines[0] = ("Resize to 38 x 13 or " + how).slice(0, Math.max(0, w));
    return lines;
  }
  const speakers = mode === "speakers";
  const { click, wheel, links, navigate } = targets(lines, app, 0, 0, w);
  wheel(1, h - 4, 0, w, navigate);
  if (["Muted", "On"].includes(s.mic)) {
    click(h - 3, 0, 4 + s.micLabel.length, "m");
    click(h - 3, 7 + s.micLabel.length, 9, "d");
    if (!s.keys) {
      links(h - 2, 0, "M Mic   D Sound", { "M Mic": "m", "D Sound": "d" });
    }
  }
  const count = h - 4;
  const people = speakers ? bySpeech(s) : s.people;
  const start = Math.min(
    (speakers ? app.speakerOffset : app.offset) || 0,
    Math.max(0, people.length - count),
  );
  const line = (i, t, color = 2) => {
    lines[i] = p(0, true) + p(color) + fit(t, w);
  };
  line(0, fit(speakers ? "Speakers" : s.title, w - 15) + fit(status, 15), 5);
  people.slice(start, start + count).forEach((m, i) => {
    const talking = !m.isMuted && s.active.has(m.peerId);
    const state = m.isMuted ? "mute" : talking ? "talk" : "";
    line(
      i + 1,
      fit((m.isSelf ? "> " : "  ") + m.name, w - (speakers ? 15 : 6)) +
        (speakers ? " " + state.padEnd(5) + s.meter(m.peerId, 8) : state),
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
  if (app.confirm && !speakers) {
    const text = confirmText(app, w);
    line(h - 1, text, 6);
    links(h - 1, 0, text, confirmLinks);
  } else if (app.notice) line(h - 1, app.notice, 4);
  else {
    const text = speakers ? "Esc Back" : "Esc Leave   Q Quit";
    line(h - 1, text + "   38x13 Full", 3);
    links(h - 1, 0, text, {
      "Esc Back": "escape",
      "Esc Leave": "escape",
      "Q Quit": "q",
    });
  }
  return lines;
}

const prompts = {
  leave: [
    "Leave active call? Press Esc/Y again to leave · N to stay",
    "Leave call? Esc/Y Leave  N Stay",
  ],
  quit: [
    "Quit Paron and leave the room? Press Q/Y again to quit · Esc to stay",
    "Quit Paron? Q/Y Quit  Esc Stay",
  ],
  hostleave: [
    "Closing hosted room pauses it for everyone · Press Esc/Y again to leave",
    "Pauses the room for everyone · Esc/Y Leave · N Stay",
    "Pauses for all: Esc/Y Leave  N Stay",
    "Pauses for all: Esc/Y Leave",
  ],
  hostquit: [
    "Quitting pauses the hosted room for everyone · Q/Y Quit · Esc Stay",
    "Pauses for all: Q/Y Quit  Esc Stay",
    "Pauses for all: Q/Y Quit",
  ],
};
const confirmLinks = {
  "Esc/Y": "y",
  "Q/Y": "y",
  "N to stay": "n",
  "N Stay": "n",
  "Esc to stay": "n",
  "Esc Stay": "n",
};
function confirmText(app, width) {
  const host = app.session?.room?.managed?.host ? "host" : "";
  const options = prompts[host + app.confirm];
  return options.find((text) => text.length <= width) || options.at(-1);
}

module.exports = {
  isSmall,
  miniKey,
  miniView,
  bySpeech,
  confirmText,
  confirmLinks,
};
