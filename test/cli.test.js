"use strict";
const { test } = require("brittle");
const net = require("hyperdht/testnet");
const { EventEmitter } = require("node:events");
const wait = require("node:timers/promises").setTimeout;
const CLI = require("../lib/cli");
const { Session, randomRoom } = require("../tui/session");
const social = require("../tui/social");
const activities = require("../tui/activities");

async function until(predicate) {
  const end = Date.now() + 7000;
  while (!predicate()) {
    if (Date.now() > end) throw Error("Timed out: " + predicate);
    await wait(15);
  }
}

test("text CLI and TUI share chat without offering unsupported private actions or audio", async (t) => {
  const local = await net(3);
  const cli = new CLI({
    name: "Legacy",
    audio: false,
    bootstrap: local.bootstrap,
  });
  const s = new Session(false);
  const lines = [];
  cli._printLine = (line) => lines.push(line);
  cli._setupRoom();
  t.teardown(async () => {
    await Promise.all([s.close(), cli.room.leave()]);
    await local.destroy();
  });
  const code = randomRoom();
  await s.start("Alice", code, true, local.bootstrap);
  await cli.room.join(code);
  await until(() => s.canSend && cli.room.peers.size);
  const p = s.room.peers.get(cli.room.peerId);
  t.is(p.social, false);
  t.is(p.listening, false);
  t.exception(
    () => social.execute({ session: s }, "dm", "Legacy hello"),
    /newer Paron/,
  );
  t.exception(
    () => activities.execute({ session: s }, "send", "Legacy ignored.txt"),
    /newer Paron/,
  );
  t.absent(s.transfers.out);
  let audio = 0;
  cli.room.on("audio", () => audio++);
  s.room.setMute(false);
  s.room.broadcastAudio(Buffer.from("skip"));
  t.ok(s.send("public"));
  await until(() => lines.some((l) => l.includes("public")));
  t.is(audio, 0);
  cli.room.broadcastChat("reply");
  await until(() => s.history.some((m) => m.text === "reply"));
  cli.room.setListening(true);
  await until(() => p.listening);
  s.room.broadcastAudio(Buffer.from("hear"));
  await until(() => audio === 1);
  cli.room.setListening(false);
  await until(() => !p.listening);
  s.room.broadcastAudio(Buffer.from("skip"));
  s.send("done");
  await until(() => lines.some((l) => l.includes("done")));
  t.is(audio, 1);
});

test("CLI strips terminal controls in peer notices and /users", (t) => {
  const cli = new CLI({ audio: false });
  const lines = [];
  cli._printLine = (line) => lines.push(line);
  cli._setupRoom();
  const peer = { peerId: "\x1b[2J", name: "bad\x1b[2J\n\u202euser" };
  cli.room.emit("peer-join", peer);
  cli.room.getMembers = () => [peer];
  cli.rl = Object.assign(new EventEmitter(), { setPrompt() {}, prompt() {} });
  cli._startCommandLoop();
  cli.rl.emit("line", "/users");
  t.is(lines.length, 2);
  for (const line of lines) {
    t.ok(line.includes("bad [2J  user"));
    t.absent(/[\x1b\u202e\n]/.test(line.trim()));
  }
});
