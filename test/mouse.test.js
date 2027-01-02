"use strict";

const { test } = require("brittle");
const { PassThrough } = require("node:stream");
const App = require("../tui/app");
const { render } = require("../tui/view");
const { cells, highlight } = require("../tui/screen");
const { listen } = require("../tui/terminal");
const { targets } = require("../tui/mouse");

function make(options = {}) {
  return new App(
    { demo: true, ...options },
    () => {},
    () => {
      throw Error("unexpected quit");
    },
    () => {},
  );
}

// Locate cells in the visible output independently of the hit map.
function at(lines, label, offset = 0, delta = 0) {
  const plain = lines.map((row) => row.replace(/\x1b\[[0-9;]*m/g, ""));
  const y = plain.findIndex((row) => row.includes(label));
  if (y === -1) throw Error("Missing " + label + " in\n" + plain.join("\n"));
  const x = cells(plain[y].slice(0, plain[y].indexOf(label))) + offset;
  return lines.mouse({ x: x + 1, y: y + 1, delta });
}

test("Node mouse input consumes split clicks, releases and wheel reports, preserving paste and F6", (t) => {
  const input = new PassThrough(),
    output = new PassThrough();
  input.setRawMode = (value) => {
    input.isRaw = value;
  };
  const events = [];
  let ansi = "";
  output.on("data", (buf) => {
    ansi += buf;
  });
  try {
    const stop = listen(
      input,
      output,
      (k) => events.push(k),
      () => {},
      {
        frame: () => ({ mouse: (e) => events.push(e) }),
        mouseChanged: (on) => events.push(on),
      },
    );
    input.write("\x1b[<0;1");
    input.write("4;6M\x1b[<0;14;6m\x1b[<2;14;6M\x1b[<32;14;6M");
    input.write("\x1b[<64;1;2M\x1b[<65;4;3M");
    input.write("\x1b[<0;0;0M\x1b[<0;11M");
    input.write("\x1b[17~\x1b[<0;1;2M\x1b[17~");
    input.write("\x1b[M !!\x1b[M#!!");
    input.write("\x1b[200~\x1b[<0;9;9M\x1b[201~m");
    stop();
    t.alike(events, [
      { x: 14, y: 6, delta: 0 },
      { x: 1, y: 2, delta: -1 },
      { x: 4, y: 3, delta: 1 },
      false,
      true,
      { x: 1, y: 1, delta: 0 },
      { paste: "\x1b[<0;9;9M" },
      "m",
    ]);
    t.ok(ansi.includes("\x1b[?1006h\x1b[?1000h"));
    t.ok(ansi.endsWith("\x1b[?1000l\x1b[?1006l\x1b[?2004l"));
    t.absent(input.isRaw);
  } finally {
    input.destroy();
    output.destroy();
  }
});

test("lobby and centered panels follow the rendered cells after resizing", async (t) => {
  const app = make({ favorites: [{ name: "Saved", code: "a".repeat(64) }] });
  const draw = (w = 150, h = 42) => render(app, w, h, 24);
  const old = draw();
  at(old, "Settings", 3);
  t.is(app.mode, "settings");
  at(old, "Create a room");
  t.absent(app.session);
  at(draw(38, 13), "48 kbps", 8);
  t.is(app.bitrate, 96000);
  at(draw(), "Esc Save", 3);
  at(draw(45, 16), "Favorites");
  t.is(app.mode, "favorites");
  await at(draw(), "Saved");
  t.is(app.target, app.favorites[0].code);
  at(draw(), "Esc Leave", 4);
  t.is(app.mode, "room");
  at(draw(), "N to stay");
  t.absent(app.confirm);
  at(draw(), "Esc Leave");
  await at(draw(), "Esc/Y");
  t.is(app.mode, "lobby");
  at(draw(), "Change display name");
  t.is(app.focus, 0);
  at(draw(), "Enter Next");
  app.key({ paste: "pelit" });
  await at(draw(), "Enter Join");
  t.is(app.session.title, "pelit");
  await app.leave();
});

test("room actions and volume target the clicked speaker without editing the draft", async (t) => {
  const app = make({ target: "Test" });
  await app.join();
  const draw = () => render(app, 95, 24, 1);
  at(draw(), "Mic On");
  t.is(app.session.mic, "Muted");
  at(draw(), "Sound on");
  t.ok(app.session.deaf);
  at(draw(), "Press Enter");
  app.key({ paste: "hello" });
  at(draw(), "Mic Muted");
  t.is(app.session.mic, "On");
  t.is(app.draft, "hello");
  at(draw(), "○  Eeli", 3);
  t.is(app.mode, "volume");
  t.is(app.volumeIndex, 1);
  const row = draw().find((line) => line.includes("Eeli"));
  at(draw(), "Eeli", row.indexOf("━") - row.indexOf("Eeli"));
  t.is(app.session.volumes.get(2), 0);
  at(draw(), "Esc Back");
  t.is(app.mode, "chat");
  at(draw(), "Enter Send");
  t.is(app.session.history.at(-1).text, "hello");
  at(draw(), "/ Commands");
  at(draw(), "/mute", 1, 1);
  t.is(app.choice, 1);
  at(draw(), "/settings");
  t.is(app.mode, "settings");
  at(draw(), "Esc Save");
  at(draw(), "I Invite");
  t.is(app.mode, "invite");
  at(draw(), "Esc Back");
  await app.leave();
});

test("scrolling the transcript is bounded and independent of roster, draft and sent history", async (t) => {
  const app = make({ target: "Test" });
  await app.join();
  for (let i = 0; i < 80; i++) app.session.log("Peer", "message " + i);
  for (let i = 0; i < 24; i++) {
    app.session.people.push({ name: "Extra" + i, peerId: i + 10 });
  }
  const draw = () => render(app, 96, 24, 8);
  app.key("return");
  app.key({ paste: "draft" });
  const frame = draw();
  at(frame, "Chat", 0, -1);
  at(frame, "Chat", 0, -1);
  t.is(app.scroll, 6);
  at(draw(), "People", 0, 1);
  t.is(app.offset, 1);
  t.is(app.scroll, 6);
  at(draw(), "History", 0, 1);
  t.is(app.scroll, 3);
  at(draw(), "End ↓");
  t.is(app.scroll, 0);
  t.is(app.mode, "chat");
  t.is(app.draft, "draft");
  t.is(app.historyIndex, -1);
  for (const delta of [-1, 1]) {
    for (let i = 0; i < 120; i++) frame.mouse({ x: 10, y: 6, delta });
    t.is(app.scroll, delta < 0 ? app.chatLines - app.chatHeight : 0);
  }
  await app.leave();
});

test("clicks position a wrapped Unicode draft, insert a mention and run a command", async (t) => {
  const app = make({ target: "Room" });
  await app.join();
  const draw = () => render(app, 38, 21, 1);
  at(draw(), "Press Enter");
  app.key({ paste: "a".repeat(30) + "日b" });
  at(draw(), "日b", 2);
  app.key("x");
  t.ok(app.draft.endsWith("日xb"));
  app.key("clear");
  app.key("@");
  at(draw(), "@Aino");
  t.is(app.draft, "@Aino ");
  at(draw(), "Esc Hold");
  at(draw(), "Enter Resume");
  t.is(app.mode, "chat");
  app.key("palette");
  at(draw(), "/mute");
  t.is(app.mode, "chat");
  t.is(app.session.mic, "Muted");
  await app.leave();
});

test("selecting devices by mouse does not start capture and search retains the selected endpoint", (t) => {
  const app = make({ demo: false });
  const list = ["Headphones", "Input", "USB"].map((name, id) => ({
    name,
    id,
    hostAPIName: "Test",
    maxInputChannels: id ? 1 : 0,
    maxOutputChannels: 1,
  }));
  app.openDevices({ getDevices: () => list });
  const draw = () => render(app, 130, 32, 1);
  at(draw(), "Microphone");
  at(draw(), "USB", 0, 1);
  t.is(app.picker.index, 1);
  at(draw(), "USB");
  t.is(app.picker.selected[0].id, 2);
  at(draw(), "Playback device");
  at(draw(), "/ Find");
  app.key("h");
  at(draw(), "Headphones");
  t.is(app.picker.selected[1].id, 0);
  at(draw(), "M PCM/Opus");
  t.ok(app.picker.raw);
  t.absent(app.picker.audio);
  at(draw(), "Esc Back");
  t.absent(app.picker);
});

test("hover highlights only actionable cells without changing keyboard selection or cursor", (t) => {
  const app = make();
  for (const depth of [4, 8, 24]) {
    const frame = render(app, 128, 40, depth);
    const y = frame.findIndex((l) => l.includes("Settings"));
    const plain = (line) => line.replace(/\x1b\[[0-9;]*m/g, "");
    const x = plain(frame[y]).indexOf("Settings");
    const active = highlight(frame, { x: x + 2, y: y + 1 }, app.theme, depth);
    t.is(active.caret, frame.caret);
    t.alike(active.map(plain), frame.map(plain));
    t.is(active.filter((l, i) => l !== frame[i]).length, 1);
    t.not(active[y], frame[y]);
    t.is(app.lobbyIndex, -1);
    t.is(highlight(frame, { x: 1, y: 1 }, app.theme, depth), frame);
  }
});
test("SGR motion is separate from clicks and disabled on exit", (t) => {
  const input = new PassThrough(),
    output = new PassThrough();
  input.setRawMode = () => {};
  const events = [];
  let raw = "";
  output.on("data", (b) => {
    raw += b;
  });
  try {
    const stop = listen(
      input,
      output,
      (k) => events.push(k),
      () => {},
      {
        hover: (point) => events.push(point),
        frame: () => ({ mouse: (event) => events.push(event) }),
      },
    );
    input.write("\x1b[<35;11;");
    input.write("5M\x1b[<0;11;5M\x06\x14");
    stop();
    t.alike(events, [
      { x: 11, y: 5 },
      null,
      { x: 11, y: 5, delta: 0 },
      "find",
      "typing",
    ]);
    t.ok(raw.includes("\x1b[?1003h"));
    t.ok(raw.includes("\x1b[?1003l"));
  } finally {
    input.destroy();
    output.destroy();
  }
});
test("chat search, wheel navigation and continuous typing can be used by mouse", async (t) => {
  const app = make({ target: "Room" });
  await app.join();
  const draw = () => render(app, 96, 24, 24);
  at(draw(), "Press Enter");
  at(draw(), "Keep typing");
  t.ok(app.keepTyping);
  at(draw(), "Ctrl+F Find");
  app.key("e");
  const before = app.results.current;
  at(draw(), "Find in chat", 0, -1);
  t.not(app.results.current, before);
  at(draw(), "Esc Back");
  t.is(app.mode, "chat");
  await app.leave();
});

test("clicks on wrapped chat rows select the sender and keep the draft", async (t) => {
  const app = make({ target: "Test" });
  await app.join();
  const draw = () => render(app, 46, 19, 1);
  app.session.log("Noora", "words ".repeat(10) + "last");
  app.key("return");
  app.key({ paste: "Moro!" });
  at(draw(), "last");
  t.is(app.selectedMessage.name, "Noora");
  at(draw(), "last", 0, -1);
  t.is(app.selectedMessage.name, "Aino");
  at(draw(), "R Reply");
  t.is(app.draft, "@Aino ");
  app.key("clear");
  at(draw(), "Draft saved");
  t.is(app.draft, "Moro!");
  app.key("escape");
  app.key("?");
  at(draw(), "Quick reply");
  t.ok(app.helpExpanded);
  at(draw(), "Esc Fold");
  at(draw(), "Esc Back");
  t.is(app.mode, "room");
  await app.leave();
});

test("live status reports measured peer RTT and opens network without losing the draft", async (t) => {
  const app = make({ target: "Test" });
  await app.join();
  const s = app.session;
  const draw = (w = 90) => render(app, w, 21, 1);
  t.absent(draw()[1].includes("RTT"));
  const peers = [
    {
      name: "Aino",
      rtt: null,
      transport: "Datagram",
      jitter: null,
      target: null,
    },
  ];
  s.demo = false;
  s.status = "Joined";
  s.room = { networkStats: () => peers, leave() {} };
  s.mic = "Text only";
  t.ok(draw()[1].includes("RTT --"));
  t.absent(draw()[1].includes("Opus"));
  s.audio = { running: true, close() {} };
  s.mic = "Muted";
  peers.push({ rtt: 22, transport: "Stream" }, { rtt: 9, transport: "Stream" });
  app.key("return");
  app.key("x");
  t.ok(draw(38)[1].includes("Max RTT 22 ms · Opus 48 kbps"));
  t.ok(draw()[1].includes("Mixed routes"));
  let paints = 0;
  const original = app.paint;
  app.paint = () => paints++;
  peers[0].rtt = 42;
  s.emit("network");
  t.is(paints, 1);
  app.paint = original;
  at(draw(), "42 ms");
  t.is(app.mode, "network");
  t.ok(draw().join("").includes("Round trip"));
  app.key("escape");
  t.is(app.mode, "chat");
  t.is(app.draft, "x");
  await app.leave();
});

test("footer links count terminal cells before and inside wide labels", (t) => {
  const lines = [""];
  const keys = [];
  const owner = { key: (k) => keys.push(k) };
  const ui = targets(lines, owner, 0, 0, 20);
  ui.links(0, 2, "日本 👍 Open 世界", { Open: "open", 世界: "world" });
  t.alike(lines.hover({ x: 11, y: 1 }), { x: 10, y: 0, w: 4 });
  t.alike(lines.hover({ x: 19, y: 1 }), { x: 15, y: 0, w: 4 });
  for (const x of [10, 11, 14, 15, 16, 19, 20]) lines.mouse({ x, y: 1 });
  t.alike(keys, ["open", "open", "world", "world"]);
  // A label that only fits when counted in UTF-16 units is cut off.
  ui.links(0, 15, "世界人", { 世界人: "cut" });
  t.alike(lines.hover({ x: 20, y: 1 }), undefined);
});

test("F6 reports the new mouse state in the lobby, room and panels", async (t) => {
  const app = make({ target: "Room" });
  const has = (text, w = 80, h = 24) =>
    render(app, w, h, 1).join("").includes(text);
  app.mouseChanged(false);
  t.is(app.options.mouse, false);
  t.ok(has("Mouse off ·", 38, 13));
  t.is(app.error, "");
  app.key("down");
  t.absent(has("Mouse off ·"));
  await app.join();
  app.mouseChanged(true);
  for (const mode of ["room", "chat", "messages", "settings", "volume"]) {
    app.mode = mode;
    t.ok(has("Mouse on ·", 38, 13), mode);
  }
  app.mode = "room";
  t.ok(has("Mouse on ·", 32, 7));
  clearTimeout(app.noticeTimer);
  await app.leave();
});

test("settings rows follow clicks after scrolling and toggle on their value", (t) => {
  const app = make();
  const draw = (w, h) => render(app, w, h, 1);
  app.key("f3");
  at(draw(38, 13), "Avatars");
  t.absent(app.avatars);
  at(draw(38, 13), "Avatars", "Avatars".length + 17);
  t.ok(app.avatars);
  at(draw(80, 24), "Enter Toggle");
  t.absent(app.avatars);
  at(draw(80, 24), "Theme");
  t.is(app.setting, 0);
  t.is(app.mode, "settings");
});
