"use strict";

const { test } = require("brittle");
const { PassThrough } = require("node:stream");
const App = require("../tui/app");
const { render } = require("../tui/view");
const { cells } = require("../tui/screen");
const { listen } = require("../tui/terminal");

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
  const old = process.env.PARON_BUILTIN;
  process.env.PARON_BUILTIN = "1";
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
    if (old === undefined) delete process.env.PARON_BUILTIN;
    else process.env.PARON_BUILTIN = old;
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
  await at(draw(), "Esc Leave", 4);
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
