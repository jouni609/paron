"use strict";
const { test } = require("brittle");
const net = require("hyperdht/testnet");
const wait = require("node:timers/promises").setTimeout;
const fs = require("node:fs"),
  os = require("node:os"),
  path = require("node:path");
const { EventEmitter } = require("node:events");
const { Session, randomRoom } = require("../tui/session");
const Profile = require("../tui/profile");
const social = require("../tui/social");
const App = require("../tui/app");

async function until(predicate) {
  const end = Date.now() + 7000;
  while (!predicate()) {
    if (Date.now() > end) throw Error("Timed out");
    await wait(15);
  }
}
test("optional identity, directed chat and audio exclude a third participant", async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "paron-social-"));
  const profile = new Profile(dir);
  const local = await net(3);
  const code = randomRoom();
  const backend = {
    open: () =>
      Object.assign(new EventEmitter(), {
        start() {},
        quit() {},
        write() {
          return true;
        },
      }),
  };
  const [a, b, c] = Array.from("abc", () => new Session(false, backend));
  t.teardown(async () => {
    await Promise.all([a, b, c].map((s) => s.close()));
    await local.destroy();
    fs.rmSync(dir, { recursive: true, force: true });
  });
  const app = { session: a, profile };
  t.absent(profile.seed);
  profile.identity(true);
  t.alike(new Profile(dir).seed, profile.seed);
  a.profile = profile;
  social.execute(app, "history", "on");
  await a.start("A", code, true, local.bootstrap);
  await b.start("B", code, true, local.bootstrap);
  await c.start("C", code, true, local.bootstrap);
  await until(() => [a, b, c].every((s) => s.people.length === 3));
  a.openAudio(null);
  b.openAudio(null);
  c.openAudio(null);
  await until(() => [...a.room.peers.values()].every((peer) => peer.listening));
  t.is(b.room.peers.get(a.room.peerId).key, a.room.publicKey);
  t.ok(b.room.peers.get(a.room.peerId).persistent);
  b.profile = new Profile(path.join(dir, "b"));
  social.execute(
    { session: b, profile: b.profile },
    "friend",
    "A " + a.room.publicKey,
  );
  b.adjustVolume(a.room.peerId, -30);
  b.setPan(a.room.peerId, 50);
  const saved = new Profile(path.join(dir, "b")).data.friends[a.room.publicKey];
  t.is(saved.volume, 70);
  t.is(saved.pan, 50);
  social.execute(app, "away", "");
  await until(() =>
    b.people.some((p) => p.key === a.room.publicKey && p.presence === "away"),
  );
  social.execute(app, "dm", "B secret");
  await until(() => b.history.some((m) => m.text === "secret" && m.private));
  a.send("public");
  await until(() => c.history.some((m) => m.text === "public"));
  social.execute(app, "edit", "updated");
  await until(() => c.history.some((m) => m.text === "updated"));
  const updated = c.history.find((m) => m.text === "updated");
  await until(() => b.history.some((m) => m.id === updated.id));
  b.room.action({ kind: "delete", id: updated.id, owner: a.room.publicKey });
  social.execute({ session: b }, "react", "ok");
  await until(() => updated.reactions?.size === 1);
  t.is(updated.text, "updated");
  profile.flush(a);
  t.absent(JSON.stringify(profile.restore(code)).includes("secret"));
  t.ok(profile.restore(code).some((m) => m.text === "updated"));
  const heard = [];
  b.room.on("audio", () => heard.push("b"));
  c.room.on("audio", () => heard.push("c"));
  social.execute(app, "whisper", "B");
  a.setTalking(true);
  a.audio.ai.emit("data", Buffer.alloc(1920, 12));
  await until(() => heard.length);
  social.execute(app, "hangup", "");
  t.ok(a.room.isMuted);
  social.execute(app, "call", "B");
  await until(() => b.callRequest);
  social.execute({ session: b }, "answer", "A");
  await until(() => a.privateCall);
  t.ok(b.privateCall);
  a.setTalking(true);
  a.audio.ai.emit("data", Buffer.alloc(1920, 12));
  await until(() => heard.length === 2);
  await b.close();
  await until(() => a.people.length === 2);
  a.setTalking(true);
  t.ok(a.room.isMuted);
  t.absent(c.history.some((m) => m.text === "secret"));
  t.alike(heard, ["b", "b"]);
  social.execute(app, "hangup", "");
  t.absent(a.room.voiceTarget);
});
test("palette keeps Unicode arguments out of chat and rejects ambiguous names", async (t) => {
  const app = new App(
    {},
    () => {},
    () => {},
    () => {},
  );
  const s = (app.session = new Session(false));
  s.room = {
    peers: new Map([
      [1, { key: "1", name: "B", social: true }],
      [2, { key: "2", name: "B", social: true }],
    ]),
    action: () => {
      throw Error("wrong recipient");
    },
  };
  app.mode = "room";
  app.key("/");
  app.key({ paste: "dm B Hei ääkköset" });
  await app.key("return");
  t.ok(app.error.includes("unique"));
  t.is(app.mode, "commands");
  t.absent(app.draft);
});
test("cancelled call request cannot force-mute or reset audio and spaces in names work", (t) => {
  const sent = [];
  let resets = 0;
  let flushes = 0;
  const s = new Session(false);
  const peer = {
    peerId: "p1",
    key: "a".repeat(64),
    name: "Jane Doe",
    social: true,
    persistent: true,
    listening: true,
  };
  s.mic = "On";
  s.status = "Joined";
  s.people = [{ peerId: "self", isSelf: true, isMuted: false }, peer];
  s.audio = {
    running: true,
    setMute() {},
    mixer: {
      flush() {
        flushes++;
      },
    },
    resetEncoder() {
      resets++;
    },
  };
  s.room = {
    peerId: "self",
    publicKey: "b".repeat(64),
    isMuted: false,
    peers: new Map([["p1", peer]]),
    setMute(v) {
      this.isMuted = v;
    },
    action(a) {
      sent.push(a);
      return 1;
    },
  };
  const id = "f".repeat(24);
  social.incoming(s, peer, { kind: "call", id });
  t.ok(s.callRequest?.incoming);
  social.incoming(s, peer, { kind: "hangup" });
  t.absent(s.callRequest);
  t.is(s.mic, "On");
  t.is(s.room.isMuted, false);
  t.is(resets, 0);
  t.is(flushes, 0);

  // Text-only sessions ignore incoming call requests.
  s.audio.running = false;
  social.incoming(s, peer, { kind: "call", id });
  t.absent(s.callRequest);
  s.audio.running = true;

  // Names with spaces work in /friend, /call, /answer and /whisper.
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "paron-spaces-"));
  t.teardown(() => fs.rmSync(dir, { recursive: true, force: true }));
  const profile = new Profile(dir);
  const app = { session: s, profile };
  social.execute(app, "friend", "Jane Doe #" + peer.key);
  t.is(profile.data.friends[peer.key]?.name, "Jane Doe");

  // Save failure rolls back friends state and leaves no orphan .tmp files.
  const blocker = path.join(dir, "blocked");
  fs.mkdirSync(blocker);
  const badProfile = new Profile(dir);
  badProfile.file = blocker;
  t.exception(() =>
    social.execute(
      { session: s, profile: badProfile },
      "unfriend",
      "#" + peer.key,
    ),
  );
  t.ok(badProfile.data.friends[peer.key]);
  t.alike(
    fs.readdirSync(dir).filter((f) => f.endsWith(".tmp")),
    [],
  );

  social.incoming(s, peer, { kind: "call", id });
  social.execute(app, "answer", "Jane Doe");
  t.is(s.room.voiceTarget, peer);
  t.ok(s.privateCall);
  social.execute(app, "hangup", "");
  t.absent(s.room.voiceTarget);
  social.execute(app, "whisper", "Jane Doe");
  t.is(s.room.voiceTarget, peer);
  t.is(
    sent.some((a) => a.kind === "answer" && a.id === id),
    true,
  );
});

test("whisper notifies recipient on start, hangup, close and peer disconnect", async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "paron-whisper-"));
  const local = await net(2);
  const code = randomRoom();
  const backend = {
    open: () =>
      Object.assign(new EventEmitter(), {
        start() {},
        quit() {},
        write() {
          return true;
        },
      }),
  };
  const a = new Session(false, backend);
  const b = new Session(false, backend);
  t.teardown(async () => {
    await Promise.all([a.close(), b.close()]);
    await local.destroy();
    fs.rmSync(dir, { recursive: true, force: true });
  });
  await a.start("Aino", code, true, local.bootstrap);
  await b.start("Berti", code, true, local.bootstrap);
  await until(() => a.people.length === 2 && b.people.length === 2);
  a.openAudio(null);
  b.openAudio(null);
  await until(() => [...a.room.peers.values()].every((p) => p.listening));

  const { render } = require("../tui/view");
  const appB = new App(
    {},
    () => {},
    () => {},
    () => {},
  );
  appB.session = b;
  appB.mode = "room";

  // Start whisper: recipient sees chat notice, top bar banner and sidebar badge.
  social.execute({ session: a }, "whisper", "Berti");
  await until(() => b.whisperers.size === 1);
  t.ok(b.history.some((m) => m.text === "Aino is whispering to you"));
  const frameLines = render(appB, 96, 24, 1);
  t.ok(frameLines[0].includes("Aino is whispering to you"));
  t.ok(frameLines.join("\n").includes("whisper"));

  // End whisper via /hangup: recipient clears whisper indicator and logs stop.
  social.execute({ session: a }, "hangup", "");
  await until(() => b.whisperers.size === 0);
  t.ok(b.history.some((m) => m.text === "Aino stopped whispering"));
  const clearedLines = render(appB, 96, 24, 1);
  t.absent(clearedLines[0].includes("is whispering to you"));

  // Start whisper again and leave room: close() notifies recipient and clears state.
  social.execute({ session: a }, "whisper", "Berti");
  await until(() => b.whisperers.size === 1);
  await a.close();
  await until(() => b.whisperers.size === 0);
});

test("unfriend works in lobby and room by unique saved name or #fingerprint", async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "paron-unfriend-"));
  t.teardown(() => fs.rmSync(dir, { recursive: true, force: true }));
  const profile = new Profile(dir);
  const keyA = "a".repeat(64);
  const keyB = "b".repeat(64);
  const keyC = "c".repeat(64);
  profile.data.friends[keyA] = { name: "Jane Doe", volume: 100 };
  profile.data.friends[keyB] = { name: "Sam", volume: 100 };
  profile.data.friends[keyC] = { name: "Sam", volume: 100 };
  profile.save();

  const app = new App(
    { profile },
    () => {},
    () => {},
    () => {},
  );
  // /unfriend is available in the lobby command palette.
  app.key("palette");
  app.key({ paste: "unfriend Jane Doe" });
  await app.key("return");
  t.absent(profile.data.friends[keyA]);
  t.ok(new Profile(dir).data.friends[keyB]);
  t.absent(new Profile(dir).data.friends[keyA]);

  // Duplicate saved friend names require #fingerprint.
  t.exception(() => social.execute(app, "unfriend", "Sam"), /Multiple friends/);
  t.ok(profile.data.friends[keyB]);
  t.ok(profile.data.friends[keyC]);

  // Removing by #fingerprint works even when names collide.
  social.execute(app, "unfriend", "#" + keyB);
  t.absent(profile.data.friends[keyB]);
  t.ok(profile.data.friends[keyC]);

  // Now remaining "Sam" is unique and removable by name.
  social.execute(app, "unfriend", "sam");
  t.absent(profile.data.friends[keyC]);

  // Unknown friend name or key throws cleanly.
  t.exception(() => social.execute(app, "unfriend", "Nobody"), /not found/);
});

test("who panel selects participants, copies #key and fits all terminal sizes", (t) => {
  const { render } = require("../tui/view");
  const { cells } = require("../tui/screen");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "paron-who-"));
  t.teardown(() => fs.rmSync(dir, { recursive: true, force: true }));
  const profile = new Profile(dir);
  const keyPeer = "d".repeat(64);
  profile.data.friends[keyPeer] = { name: "Anna Maija", volume: 100 };
  const app = new App(
    { profile },
    () => {},
    () => {},
    () => {},
  );
  const s = (app.session = new Session(false));
  s.title = "Team";
  s.people = [
    {
      peerId: "self",
      name: "Me",
      key: "1".repeat(64),
      presence: "online",
      isSelf: true,
    },
    {
      peerId: "p1",
      name: "Anna Maija",
      key: keyPeer,
      presence: "away",
      isSelf: false,
    },
  ];
  app.mode = "room";
  app.back = "room";
  social.execute(app, "who", "");
  t.is(app.mode, "who");
  t.is(s.history.length, 0);

  app.key("down");
  t.is(app.whoIndex, 1);
  let copied = null;
  app.copyText = (text, cb) => {
    copied = text;
    cb(true);
  };
  app.key("y");
  t.is(copied, "#" + keyPeer);
  t.ok(app.copyNotice.includes("Key copied"));

  for (const depth of [1, 4, 8, 24]) {
    for (const [w, h] of [
      [38, 13],
      [50, 16],
      [80, 24],
    ]) {
      const lines = render(app, w, h, depth);
      t.is(lines.length, h);
      t.absent(lines.some((l) => cells(l.replace(/\x1b\[[0-9;]*m/g, "")) >= w));
    }
  }
  const plain = render(app, 80, 24, 1).join("\n");
  t.ok(plain.includes("★ Anna Maija"));
  t.ok(plain.includes("#" + keyPeer));
  app.key("escape");
  t.is(app.mode, "room");
});

test("mentions require word boundaries and suppress redundant notice when chat is visible", async (t) => {
  const { hasMention } = require("../tui/session");
  t.ok(hasMention("@Al hello", "Al"));
  t.ok(hasMention("hey @al!", "Al"));
  t.ok(hasMention("(@Al)", "Al"));
  t.absent(hasMention("@Alice hello", "Al"));
  t.absent(hasMention("@Al2 hello", "Al"));
  t.absent(hasMention("user@al.com", "Al"));
  t.ok(hasMention("hei @Ääni?", "Ääni"));
  t.absent(hasMention("hei @Ääninen?", "Ääni"));
  t.ok(hasMention("ping @C++ now", "C++"));
  t.ok(hasMention("@Anna Maija moi", "Anna Maija"));
  t.absent(hasMention("@Anna Maijala moi", "Anna Maija"));

  const local = await net(2);
  const code = randomRoom();
  const a = new Session(false);
  const b = new Session(false);
  t.teardown(async () => {
    await Promise.all([a.close(), b.close()]);
    await local.destroy();
  });
  let chatVisible = true;
  b.isChatVisible = () => chatVisible;
  await a.start("Alice", code, true, local.bootstrap);
  await b.start("Al", code, true, local.bootstrap);
  await until(() => a.people.length === 2 && b.people.length === 2);

  // @Alice must not trigger mention for Al.
  a.send("@Alice hello");
  await until(() => b.history.some((m) => m.text === "@Alice hello"));
  t.absent(b.history.find((m) => m.text === "@Alice hello").mention);
  t.absent(b.history.some((m) => m.text.includes("mentioned you")));

  // @Al while chat is visible marks mention without redundant room notice.
  a.send("ping @Al");
  await until(() => b.history.some((m) => m.text === "ping @Al"));
  t.ok(b.history.find((m) => m.text === "ping @Al").mention);
  t.absent(b.history.some((m) => m.text.includes("mentioned you")));

  // @Al while scrolled up / compact / panel logs the mention notice.
  chatVisible = false;
  a.send("again @Al!");
  await until(() => b.history.some((m) => m.text === "again @Al!"));
  t.ok(b.history.find((m) => m.text === "again @Al!").mention);
  t.ok(b.history.some((m) => m.text === "Alice mentioned you · /mentions"));
});

test("notice flood never evicts real chat messages from the session buffer", (t) => {
  const s = new Session(false);
  for (let i = 0; i < 160; i++) s.log("Peer", "chat " + i);
  for (let i = 0; i < 200; i++) s.log("", "notice " + i);
  const chats = s.history.filter((m) => m.name);
  const notices = s.history.filter((m) => !m.name);
  t.is(chats.length, 160);
  t.is(chats[0].text, "chat 0");
  t.is(chats.at(-1).text, "chat 159");
  t.is(notices.length, 60);
  t.is(notices[0].text, "notice 140");
  t.is(notices.at(-1).text, "notice 199");
});
