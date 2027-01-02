const { test } = require("brittle");
const Room = require("../lib/room");
const { invite, parseTarget } = require("../lib/invite");
const { Session } = require("../tui/session");
const { render } = require("../tui/view");
const App = require("../tui/app");
const { settings } = require("../tui/settings");
const { miniKey } = require("../tui/mini");
const { wrap, gauge } = require("../tui/screen");

function ui(data = {}) {
  let saved;
  const app = new App(
    { demo: true, target: "Lobby", profileId: "test", ...data },
    () => {},
    () => {},
    (prefs) => {
      saved = JSON.parse(JSON.stringify(prefs));
    },
  );
  return { app, read: () => saved };
}
test("invites resolve to exactly the same topic and reject corrupted codes", (t) => {
  const named = Room.deriveTopic("Voice");
  const uri = invite(named.roomCode);
  t.is(parseTarget(uri), named.roomCode);
  t.alike(Room.deriveTopic(uri).topic, named.topic);
  t.exception(() => parseTarget(uri.slice(0, -1)));
  t.exception(() =>
    parseTarget(uri.slice(0, -1) + (uri.endsWith("a") ? "b" : "a")),
  );
  t.is(parseTarget("  Voice  "), "Voice");
});
test("favorites survive preference reload and never expose an invite in the lobby list", async (t) => {
  const { app, read } = ui({ name: "Ada" });
  await app.join();
  app.session.demo = false;
  const code = Room.deriveTopic("Lobby").roomCode;
  app.session.code = code;
  app.key("f");
  app.key("c");
  t.is(read().name, "Ada");
  t.ok(read().compact);
  t.is(read().favorites[0].code, code);
  await app.leave();
  const { app: b, read: next } = ui(read());
  b.key("f4");
  const list = render(b, 50, 14, 1).join("");
  t.ok(list.includes("Lobby"));
  t.absent(list.includes(code.slice(0, 12)));
  await b.key("return");
  t.is(b.target, code);
  await b.leave();
  b.key("f4");
  b.key("delete");
  t.is(next().favorites.length, 0);
});
test("compact hides messages and still allows composing and reopening a draft", async (t) => {
  const { app } = ui();
  await app.join();
  app.key("c");
  t.absent(render(app, 80, 24, 1).join("").includes("one more"));
  app.key("return");
  app.key("a");
  t.ok(render(app, 80, 24, 1).join("").includes("one more"));
  app.key("escape");
  t.is(app.draft, "a");
  app.key("c");
  t.absent(app.compact);
  await app.leave();
});
test("invalid pasted URL stays in the lobby", async (t) => {
  const { app } = ui({ target: "paron://join/bad" });
  await app.join();
  t.is(app.mode, "lobby");
  t.absent(app.session);
  t.ok(app.error.includes("Invalid"));
});

function voice() {
  const s = new Session(false);
  s.mic = "On";
  s.status = "Joined";
  s.people = [{ isSelf: true }, { name: "Peer" }];
  s.room = {
    setMute(muted) {
      this.isMuted = muted;
      s.syncCapture();
    },
    leave() {},
  };
  s.audio = {
    running: true,
    setMute(value) {
      this.isMuted = value;
    },
    setVAD(v) {
      this.vad = v;
    },
    mixer: { flush() {} },
    close() {},
  };
  return s;
}
test("PTT waits for a new press, respects hard mute, and fails closed", async (t) => {
  const s = voice();
  let mask = 1;
  let fail = false;
  s.toggleKeys(true, () => {
    if (fail) throw Error();
    return mask;
  });
  const poll = (v) => {
    mask = v;
    s.keys.poll();
  };
  poll(1);
  t.is(s.mic, "Muted");
  t.is(s.audio.vad, 0);
  poll(0);
  poll(1);
  t.is(s.mic, "On");
  poll(0);
  t.ok(s.audio.isMuted);
  poll(1);
  poll(3);
  poll(3);
  t.is(s.micLabel, "Locked");
  poll(1);
  poll(3);
  t.is(s.mic, "Muted");
  poll(0);
  poll(1);
  t.is(s.mic, "On");
  fail = true;
  poll(1);
  t.absent(s.keys);
  t.is(s.mic, "Muted");
  t.is(s.audio.vad, 150);
  await s.close();
});
test("global controls act on key edges and stop on leave", async (t) => {
  const s = voice();
  let mask = 0;
  s.toggleKeys(false, () => mask);
  mask = 6;
  s.keys.poll();
  s.keys.poll();
  t.is(s.mic, "Muted");
  t.ok(s.deaf);
  mask = 0;
  s.keys.poll();
  mask = 6;
  s.keys.poll();
  t.is(s.mic, "On");
  t.absent(s.deaf);
  await s.close();
  t.absent(s.keys);
  t.is(s.mic, "Muted");
});

test("hold to mute restores only a previously open mic and respects manual mute", async (t) => {
  const s = voice();
  let mask = 0;
  s.talkKey = 11;
  s.toggleKeys("ptm", () => mask);
  const poll = (value) => {
    mask = value;
    s.keys.poll();
  };
  poll(1);
  t.ok(s.audio.isMuted);
  poll(0);
  t.is(s.mic, "On");
  poll(1);
  s.mute();
  poll(0);
  t.is(s.mic, "Muted");
  poll(1);
  poll(0);
  t.is(s.mic, "Muted");
  s.mute();
  poll(1);
  poll(2);
  t.is(s.mic, "Muted");
  await s.close();
});

test("PTT activation fails muted if the native helper cannot start", async (t) => {
  const s = voice();
  s.toggleKeys(true, () => {
    throw new Error("Missing helper");
  });
  t.is(s.mic, "Muted");
  t.ok(s.audio.isMuted);
  t.absent(s.keys);
  await s.close();
});
test("tiny terminals keep the voice controls legible", async (t) => {
  const { app } = ui();
  await app.join();
  const lines = render(app, 32, 7, 1);
  t.is(lines.length, 7);
  t.ok(lines.every((row) => row.length < 32));
  t.ok(lines.join("").includes("Mic On"));
  t.ok(lines.join("").includes("Esc Leave"));
  await app.leave();
});

test("speak cleans up timers on clearSpeak and session close", async (t) => {
  const s = new Session(false);
  s.speak("p1");
  t.ok(s.active.has("p1"));
  t.is(s.activeTimers.size, 1);
  s.clearSpeak("p1");
  t.absent(s.active.has("p1"));
  t.is(s.activeTimers.size, 0);
  s.speak("p2");
  t.is(s.activeTimers.size, 1);
  await s.close();
  t.is(s.activeTimers.size, 0);
  t.is(s.active.size, 0);
});

test("daily preferences are adjusted in settings and survive a restart", async (t) => {
  const { app, read } = ui();
  app.key("f3");
  const go = (id) => {
    while (settings(app)[app.setting].id !== id) app.key("down");
  };
  for (const id of ["alerts", "typing", "avatars"]) {
    go(id);
    app.key("return");
    t.is(app.mode, "settings");
  }
  t.ok(read().alerts && read().keepTyping && read().avatars);
  const next = ui({ ...read(), target: "Room" }).app;
  await next.join();
  t.ok(next.session.alerts);
  for (const k of ["return", "h", "i", "return"]) next.key(k);
  t.is(next.mode, "chat");
  next.key("typing");
  t.absent(next.keepTyping);
  await next.leave();
  t.ok(next.keepTyping);
});

test("profile settings save, report failures and never look like errors", (t) => {
  const { app } = ui({ demo: false });
  const data = { friends: {}, history: false };
  let broken = false;
  const check = () => {
    if (broken) throw Error("disk");
  };
  app.profile = {
    data,
    save: check,
    identity(on) {
      check();
      data.enabled = on;
    },
  };
  app.key("f3");
  const set = (id) => {
    app.setting = settings(app).findIndex((item) => item.id === id);
    app.key("right");
  };
  set("identity");
  set("history");
  t.ok(data.enabled && data.history);
  broken = true;
  set("history");
  t.ok(data.history);
  t.ok(render(app, 38, 13, 1).join("").includes("Could not save"));
  broken = false;
  app.key("escape");
  for (const line of ["identity off", "friends"]) {
    app.key("palette");
    app.key({ paste: line });
    app.key("return");
    t.ok(app.notice);
    t.is(app.error, "");
  }
  t.absent(data.enabled);
  for (const item of settings(app)) {
    const hint = item.id === "theme" ? " Colors: TrueColor." : "";
    t.ok(wrap(item.hint + hint, 33, true).length <= 2, item.id);
  }
});

test("the settings meter follows a muted microphone and marks the threshold", async (t) => {
  const { app } = ui({ target: "Room" });
  let paints = 0;
  app.paint = () => paints++;
  await app.join();
  const s = app.session;
  s.demo = false;
  s.people = [{ name: "Me", peerId: "me", isSelf: true }];
  s.room = { peerId: "me", networkStats: () => [], leave() {} };
  s.audio = { running: true, setVAD() {}, close() {} };
  s.mic = "Muted";
  app.key("s");
  app.key("down");
  const row = () => render(app, 60, 18, 1).find((l) => l.includes("  Mic "));
  const level = (rms) => {
    s.peaks.set("me", rms);
    s.updateMeters();
  };
  level(55);
  t.ok(row().includes("Quiet"));
  paints = 0;
  level(65);
  t.is(paints, 1, "small changes repaint open settings");
  level(65);
  t.is(paints, 1);
  const mark = row().indexOf("┃");
  t.is(mark, 8 + gauge(150, 36));
  level(600);
  t.ok(row().includes("Voice"));
  t.ok(row().indexOf("·") > mark);
  for (let i = 0; i < 10; i++) app.key("right");
  t.ok(row().indexOf("┃") > mark);
  app.vad = 0;
  t.absent(row().includes("┃"));
  app.key("escape");
  level(55);
  paints = 0;
  level(65);
  t.is(paints, 0, "the room does not need the finer meter");
  s.audio.running = false;
  level(600);
  app.key("s");
  t.absent(row());
  await app.leave();
});

test("favorites can be renamed, filtered out names stay selected", (t) => {
  const { app, read } = ui({
    favorites: ["Book club", "Room 4f8a12"].map((name, i) => ({
      name,
      code: String(i).repeat(64),
    })),
  });
  for (const k of ["f4", ..."room", "f2"]) app.key(k);
  t.ok(render(app, 38, 13, 1).join("").includes("New name ❯ Room 4f8a12"));
  app.key("clear");
  app.key("return");
  t.ok(app.renaming && app.error);
  app.key({ paste: "Pelipo" });
  for (const k of [..."rukkaR", "left", "delete"]) app.key(k);
  app.key(" ");
  app.key("return");
  t.absent(app.renaming);
  t.is(read().favorites[1].name, "Peliporukka");
  t.is(app.matchingFavorites[app.favoriteIndex].name, "Peliporukka");
  for (const k of ["f2", "x", "escape"]) app.key(k);
  t.is(app.mode, "favorites");
  t.is(app.favorites[1].name, "Peliporukka");
  app.save = () => false;
  for (const k of ["f2", "x", "return"]) app.key(k);
  t.ok(app.renaming);
  t.is(app.favorites[1].name, "Peliporukka");
});

test("guests cannot save a temporary hosted invite but can remove an old one", async (t) => {
  const { app, read } = ui();
  await app.join();
  const s = app.session;
  s.demo = false;
  s.code = "a".repeat(64);
  s.room = { managed: { host: false }, networkStats: () => [], leave() {} };
  app.key("f");
  t.is(app.favorites.length, 0);
  t.ok(s.history.at(-1).text.includes("expire"));
  app.favorites.push({ name: "Old", code: s.code });
  app.key("f");
  t.is(read().favorites.length, 0);
  await app.leave();
});

test("network and statistics rows stay above the footer rule", async (t) => {
  const { app } = ui();
  await app.join();
  const s = app.session;
  s.demo = false;
  const peer = { name: "Aino", target: null, recovered: 7, rtt: 1, jitter: 1 };
  s.room = { networkStats: () => [peer], leave() {} };
  s.audio = { running: true, close() {}, getStats: () => ({}) };
  for (let h = 13; h <= 18; h++) {
    app.mode = "network";
    let lines = render(app, 38, h, 1);
    t.ok(lines.some((l) => l.includes("Legacy peer")));
    t.ok(lines.some((l) => /Repaired in +7/.test(l)));
    t.ok(lines[h - 2].includes("────"));
    app.mode = "stats";
    lines = render(app, 38, h, 1);
    t.ok(lines[h - 2].includes("────"));
    t.ok(lines.some((l) => l.includes("Device backend")));
    t.ok(lines.some((l) => l.includes("Invalid packets")));
  }
  await app.leave();
});

test("the small window shows speakers and limits keys to visible actions", async (t) => {
  const { app } = ui();
  let quits = 0;
  app.quit = () => quits++;
  await app.join();
  const s = app.session;
  app.mode = "speakers";
  app.back = "chat";
  for (const [w, h] of [
    [32, 7],
    [37, 12],
  ]) {
    const lines = render(app, w, h, 1);
    t.is(lines.length, h);
    t.ok(lines.every((l) => l.length < w));
    t.ok(lines[1].includes("Aino") && lines[1].includes("▰"));
    t.ok(lines.at(-1).includes("Esc Back"));
  }
  const press = (k, w = 32, h = 7) => miniKey(app, k, w, h);
  press("q");
  press("x");
  t.is(app.mode, "speakers");
  press("m");
  t.is(s.mic, "Muted");
  press("down");
  t.is(app.speakerOffset, 1);
  press("escape");
  t.is(app.mode, "room");
  press("q");
  t.is(quits, 0);
  t.ok(render(app, 32, 7, 1).at(-1).includes("Q/Y Quit"));
  press("escape");
  press("q", 20, 5);
  press("q", 20, 5);
  t.is(quits, 0);
  t.ok(render(app, 31, 5, 1)[0].includes("Ctrl+C"));
  press("interrupt", 20, 5);
  t.is(quits, 1);
  press("escape");
  await press("escape");
  t.absent(app.session);
  press("q", 20, 5);
  t.is(quits, 2);
});
