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
