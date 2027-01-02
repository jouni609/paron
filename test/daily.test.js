const { test } = require("brittle");
const Room = require("../lib/room");
const { invite, parseTarget } = require("../lib/invite");
const { Session } = require("../tui/session");
const { render } = require("../tui/view");
const App = require("../tui/app");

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

test("global controls always confirm locally, ordinary controls follow alerts", async (t) => {
  const s = voice(),
    events = [];
  s.audio.notify = (event) => events.push(event);
  s.mute();
  t.alike(events, []);
  s.alerts = true;
  s.mute();
  s.mute();
  s.alerts = false;
  let mask = 0;
  s.toggleKeys(false, () => mask);
  for (const value of [2, 2, 0, 4, 0, 2, 0, 4]) {
    mask = value;
    s.keys.poll();
  }
  t.alike(events, ["micOn", "micOff", "micOn", "deafOn", "deafOff"]);
  await s.close();
});
test("blocked microphone requests explain admission and private call state", async (t) => {
  const s = voice();
  s.mute();
  s.room.managed = {};
  s.mute();
  t.is(s.history.at(-1).text, "Waiting for room admission");
  s.room.managed.local = true;
  s.callRequest = { incoming: false };
  s.mute();
  t.is(s.history.at(-1).text, "Waiting for call answer");
  s.callRequest = null;
  s.room.voiceTarget = { peerId: "gone" };
  s.room.peers = new Map();
  s.mute();
  t.is(s.history.at(-1).text, "Private peer left · use /hangup");
  t.is(s.mic, "Muted");
  await s.close();
});
test("only extended Windows modules offer additional hold keys", (t) => {
  const Hotkeys = require("../tui/hotkeys");
  t.alike(Hotkeys.available({ selectableButtons: true }), [8, 7, 11, 12]);
  const labels = Hotkeys.available({ extendedButtons: true }).map(
    Hotkeys.label,
  );
  t.is(labels.length, 20);
  for (const key of [
    "XBUTTON1",
    "XBUTTON2",
    "CapsLock",
    "Right Alt",
    "F13",
    "F24",
  ]) {
    t.ok(labels.includes(key));
  }
  t.is(ui({ talkKey: 999, hotkeyMode: "ptt" }).app.hotkeyMode, "off");
});
test("Windows commands persist enabled modes and explicit disable", async (t) => {
  if (process.platform !== "win32") return t.pass();
  const { app, read } = ui({ demo: false });
  const s = (app.session = voice());
  const toggle = s.toggleKeys.bind(s);
  s.toggleKeys = (mode) => toggle(mode, () => 0);
  for (const name of ["ptt", "ptm", "hotkeys", "hotkeys"]) {
    app.query = name;
    app.choice = 0;
    app.back = "room";
    const disable = name === "hotkeys" && s.keys;
    await app.commandKey("return");
    t.is(read().hotkeyMode, disable ? "off" : name);
    t.is(ui(read()).app.hotkeyMode, read().hotkeyMode);
  }
  await s.close();
});
