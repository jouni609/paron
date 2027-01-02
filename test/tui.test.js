const { test } = require("brittle");
const { once } = require("node:events");
const createTestnet = require("hyperdht/testnet");
const App = require("../tui/app");
const { Session, randomRoom } = require("../tui/session");
const { render, names } = require("../tui/view");
const { diff } = require("../tui/terminal");

function demo() {
  return new App(
    { demo: true, target: "Room" },
    () => {},
    () => {
      throw Error("unexpected quit");
    },
    () => {},
  );
}
test("demo stays offline, separates typing and shortcuts", async (t) => {
  const a = demo();
  await a.join();
  t.absent(a.session.room);
  t.absent(a.session.audio);
  for (const k of ["return", "m", "q", "s", "ä", "return"]) a.key(k);
  t.is(a.session.history.at(-1).text, "mqsä");
  t.is(a.session.mic, "On");
  a.key("m");
  a.key("d");
  a.key("p");
  t.is(a.session.mic, "Muted");
  t.ok(a.session.deaf);
  t.ok(a.session.active.has(2));
  a.key("s");
  a.key("right");
  a.key("down");
  a.key("left");
  a.key("escape");
  t.is(a.theme, names[1]);
  t.is(a.vad, 140);
});
test("themes, terminal sizes and idle diff", async (t) => {
  const a = demo();
  await a.join();
  a.session.log("A\x1b[2J", "text\x1b]0;title\x07");
  for (const theme of names) {
    a.theme = theme;
    const frame = render(a, 80, 24);
    t.ok(frame.join("").includes("\x1b[38;2;"));
    t.is(diff(frame, render(a, 80, 24)), "");
  }
  t.ok(render(a, 80, 24, 8).join("").includes("\x1b[38;5;"));
  for (const w of [30, 38, 74, 75, 92, 140]) {
    const lines = render(a, w, 13, 1);
    t.ok(lines.every((l) => l.length < w && !l.includes("\x1b")));
  }
  for (let i = 0; i < 200; i++) a.session.log("test", "line " + i);
  t.is(a.session.history.length, 160);
  t.ok(render(a, 38, 13, 1).join("").includes("line 199"));
});
test("command descriptions are searchable and the lobby offers a direct audio shortcut", async (t) => {
  const app = demo();
  await app.join();
  for (const k of ["/", "m", "i", "c"]) app.key(k);
  t.is(app.commands[0][0], "mute");
  app.key("return");
  t.is(app.session.mic, "Muted");
  await app.leave();
  app.options.demo = false;
  let opens = 0;
  app.openDevices = () => {
    opens++;
  };
  t.ok(render(app, 38, 13, 1).join("").includes("F5"));
  app.key("f5");
  for (const key of ["f3", "up", "return"]) app.key(key);
  t.is(opens, 2);
  app.key("escape");
  app.options.textOnly = true;
  app.key("f5");
  t.is(opens, 2);
  t.absent(render(app, 38, 13, 1).join("").includes("F5"));
});
test("TUI text sessions exchange chat on local DHT", async (t) => {
  const net = await createTestnet(3);
  const a = new Session(false),
    b = new Session(false);
  t.teardown(async () => {
    await Promise.all([a.close(), b.close()]);
    await net.destroy();
  });
  const abort = { signal: AbortSignal.timeout(8000) };
  await a.start("A", randomRoom(), true, net.bootstrap);
  const joined = once(a.room, "peer-join", abort);
  await b.start("B", a.code, true, net.bootstrap);
  await joined;
  if (!b.room.peers.size) await once(b.room, "peer-join", abort);
  t.is(a.people.length, 2);
  t.is(b.mic, "Text only");
  const received = once(b.room, "chat", abort);
  a.send("Hei");
  await received;
  t.is(b.history.at(-1).text, "Hei");
  const app = demo();
  app.session = b;
  app.mode = "room";
  t.ok(render(app, 80, 24, 1)[1].includes("RTT "));
  const reply = once(a.room, "chat", abort);
  for (const k of ["b", "r", "m", "o", "i", "return"]) app.key(k);
  await reply;
  t.is(a.history.at(-1).text, "@A moi");
});
test("edit inside a draft and leave without carrying it to another room", async (t) => {
  const a = demo();
  await a.join();
  const previous = a.session;
  for (const k of [
    "return",
    "a",
    "c",
    "left",
    "b",
    "home",
    "delete",
    "end",
    "!",
    "return",
  ]) {
    a.key(k);
  }
  t.is(previous.history.at(-1).text, "bc!");
  a.key("escape");
  t.absent(previous.closed);
  await a.key("escape");
  t.ok(previous.closed);
  t.is(a.mode, "lobby");
  t.is(a.target, "");
  for (const k of ["x", "z", "left", "y"]) a.key(k);
  t.is(a.target, "xyz");
  await a.key("return");
  t.is(a.session.title, "xyz");
  t.is(a.draft, "");
  t.absent(a.session.history.some((m) => m.text === "bc!"));
});
test("draft survives an empty room and audio capture follows peers", async (t) => {
  const a = demo();
  await a.join();
  const s = a.session;
  s.demo = false;
  s.status = "Joined";
  s.people = s.people.slice(0, 1);
  let suspended;
  s.audio = {
    setMute: (value) => {
      suspended = value;
    },
  };
  s.syncCapture();
  t.ok(suspended);
  for (const k of ["return", "h", "i", "return"]) a.key(k);
  t.is(a.mode, "chat");
  t.is(a.draft, "hi");
  t.ok(render(a, 38, 13, 1).join("").includes("Waiting for peers"));
  s.people.push({ name: "Peer", peerId: "other" });
  s.syncCapture();
  t.is(suspended, false);
  a.key("return");
  t.is(a.mode, "room");
  t.is(s.history.at(-1).text, "hi");
});
test("compact room keeps words, actions and participant range readable", async (t) => {
  const a = demo();
  await a.join();
  const lines = render(a, 38, 13, 1);
  t.ok(lines.join("").includes("1-3/4"));
  t.ok(lines.join("").includes("round?"));
  t.ok(lines.at(-1).includes("P Talk"));
  a.key("down");
  t.ok(render(a, 38, 13, 1).join("").includes("2-4/4"));
});
test("muting discards a partial microphone frame", (t) => {
  const Audio = require("../lib/audio");
  const audio = new Audio();
  const codec = audio.codec;
  codec.encodeChunks(Buffer.alloc(codec.frameBytes - 2));
  audio.setMute(true);
  audio.setMute(false);
  t.is(codec.encodeChunks(Buffer.alloc(2)).length, 0);
  audio.stop();
});
test("command completion preserves composer focus and cursor", async (t) => {
  const a = demo();
  await a.join();
  for (const k of ["return", "a", "b", "left", "palette", "m", "tab"]) a.key(k);
  t.is(a.query, "mute");
  t.ok(render(a, 38, 13, 1).join("").includes("/mute"));
  a.key("return");
  t.is(a.session.mic, "Muted");
  t.is(a.mode, "chat");
  a.key("!");
  t.is(a.draft, "a!b");
  for (const k of ["palette", "t", "return", "right", "escape"]) a.key(k);
  t.is(a.mode, "chat");
  t.is(a.theme, names[1]);
  a.key("escape");
  t.is(a.mode, "room");
  a.key("return");
  t.is(a.draft, "a!b");
  a.key("return");
  t.is(a.session.history.at(-1).text, "a!b");
});
test("history restores unsent text and is confined to the current room", async (t) => {
  const a = demo();
  await a.join();
  for (const k of ["return", "1", "return", "return", "2", "up"]) a.key(k);
  t.is(a.draft, "1");
  a.key("down");
  t.is(a.draft, "2");
  a.key("escape");
  a.key("escape");
  await a.key("escape");
  t.is(a.sent.length, 0);
  t.is(a.savedDraft, "");
});
test("slash menu, literal slash, editor and paste", async (t) => {
  const a = demo();
  await a.join();
  for (const k of ["/", "s", "down", "return"]) a.key(k);
  t.is(a.mode, "settings");
  for (const k of ["escape", "/", "z", "return"]) a.key(k);
  t.is(a.mode, "commands");
  t.ok(render(a, 80, 24, 1).join("").includes("No match"));
  for (const k of ["escape", "/", "/", "a", " ", "b", "word"]) a.key(k);
  t.is(a.draft, "/a ");
  a.key("clear");
  a.key({ paste: "/mute\r\nq" });
  t.is(a.draft, "/mute q");
  t.is(a.session.mic, "On");
  a.key({ paste: "x".repeat(513) });
  t.is(a.draft, "/mute q");
  t.ok(render(a, 38, 13, 1).join("").includes("Too long"));
});
test("Node terminal routes bracketed paste once and restores input", (t) => {
  const { PassThrough } = require("node:stream");
  const { listen } = require("../tui/terminal");
  const input = new PassThrough();
  const output = new PassThrough();
  input.isRaw = false;
  input.setRawMode = (value) => {
    input.isRaw = value;
  };
  const actions = [];
  try {
    const stop = listen(
      input,
      output,
      (k) => actions.push(k),
      () => {},
    );
    input.write("\x1b[200~m\r\nq\x1b[201~\x0b\x13");
    input.emit("keypress", "\x1b", { name: "escape", meta: true });
    stop();
    t.alike(actions, [{ paste: "m\r\nq" }, "palette", "stash", "escape"]);
    t.is(input.isRaw, false);
  } finally {
    input.destroy();
    output.destroy();
  }
});

test("diff clears trailing lines when terminal shrinks and offset never goes negative", async (t) => {
  const shrunk = diff(["a", "b", "c", "d"], ["a", "b"]);
  t.ok(shrunk.includes("\x1b[3;1H\x1b[0m\x1b[K"));
  t.ok(shrunk.includes("\x1b[4;1H\x1b[0m\x1b[K"));
  t.is(diff(["a", "b"], ["a", "b"]), "");

  const a = demo();
  await a.join();
  a.session.people = [];
  a.key("down");
  t.is(a.offset, 0);
  await a.leave();
});

test("view wrap, fit and clean preserve ASCII and Unicode edge cases", (t) => {
  const { clean, fit, wrap } = require("../tui/view");
  t.is(clean("hello\x1b[31mworld"), "hello [31mworld");
  t.is(fit("abcdef", 4), "abcd");
  t.is(fit("ab", 5), "ab   ");
  t.is(fit("日本語", 4), "日本");
  t.is(fit("日本語", 5), "日本 ");
  t.is(fit("日本語", 1), " ");
  t.alike(wrap("abc def", 3, true), ["abc", "def"]);
  t.alike(wrap("a bcde", 3, true), ["a", "bcd", "e"]);
  t.alike(wrap("abc ", 3, true), ["abc", ""]);
  t.alike(wrap("hello", 0), [""]);
  t.is(fit("hello", 0), "");
});

test("leave followed by join waits for previous session close", async (t) => {
  const a = demo();
  await a.join();
  let finishClose;
  let closed = false;
  a.session.close = () =>
    new Promise((resolve) => {
      finishClose = () => {
        closed = true;
        resolve();
      };
    });
  const leaving = a.leave();
  a.target = "NextRoom";
  const joining = a.join();
  await new Promise((resolve) => setImmediate(resolve));
  t.is(closed, false);
  t.is(a.session.status, "Connecting");
  finishClose();
  await Promise.all([leaving, joining]);
  t.is(closed, true);
  t.is(a.closing, null);
  t.is(a.session.title, "NextRoom");
  t.is(a.session.status, "Demo");
  await a.leave();
  t.is(a.closing, null);
});
