"use strict";
const { test } = require("brittle");
const net = require("hyperdht/testnet");
const wait = require("node:timers/promises").setTimeout;
const Room = require("../lib/room");
const App = require("../tui/app");
const { parseTarget } = require("../lib/invite");
const { render } = require("../tui/view");

test("hosted TUI keeps the private ticket off the room screen and preserves drafts", async (t) => {
  const local = await net(3);
  const create = (name) =>
    new App(
      { name, textOnly: true, bootstrap: local.bootstrap },
      () => {},
      () => {},
      () => {},
    );
  const a = create("Host"),
    b = create("Guest");
  t.teardown(async () => {
    await Promise.all([a.leave(), b.leave()]);
    await local.destroy();
  });
  const run = async (app, line) => {
    app.key("palette");
    app.key({ paste: line });
    await app.key("return");
  };
  await run(a, "host");
  await run(a, "lock");
  await run(a, "ticket 5");
  const link = a.session.room.managed.link;
  t.is(a.mode, "invite");
  a.key("escape");
  b.key({ paste: link });
  await b.key("return");
  await until(() => a.session.room.managed.waiting.size);
  t.absent(render(b, 110, 24, 1).join("").includes(link.split("/").at(-1)));
  await run(a, "approve Guest");
  await until(() => b.session.canSend);
  b.key("return");
  b.key("x");
  await run(b, "speakers");
  t.ok(render(b, 64, 16, 1).join("").includes("Host"));
  b.key("escape");
  t.is(b.mode, "chat");
  t.is(b.draft, "x");
});
async function until(predicate) {
  const end = Date.now() + 7000;
  while (!predicate()) {
    if (Date.now() > end) throw Error("Timed out: " + predicate);
    await wait(15);
  }
}
test("owner approves authenticated keys and channel changes constrain voice", async (t) => {
  const local = await net(3);
  const [a, b, c, d] = Array.from(
    "ABCD",
    (name) =>
      new Room({ bootstrap: local.bootstrap, name, host: name === "A" }),
  );
  t.teardown(async () => {
    await Promise.all([a, b, c, d].map((r) => r.leave()));
    await local.destroy();
  });
  await a.join("test");
  const host = a.managed;
  host.command("lock", "");
  const link = parseTarget(host.link);
  const app = new App(
    {
      bootstrap: local.bootstrap,
      favorites: [{ name: "Room", code: a.roomCode }],
    },
    () => {},
    () => {},
    () => {},
  );
  await require("../tui/hosting").execute(app, "counts", "");
  t.is(app.estimates.get(a.roomCode), "~1");
  await b.join(link);
  await until(() => host.waiting.has(b.publicKey));
  t.is(a.peers.size, 0);
  t.is(b.peers.size, 0);
  let messages = 0;
  b.on("chat", () => messages++);
  a.broadcastChat("not for pending users");
  host.command("approve", b.publicKey);
  await until(() => b.peers.size === 1);
  b.managed.command("unlock", "");
  a.broadcastChat("admitted");
  await until(() => messages === 1);
  t.ok(host.locked);
  host.command("admin", b.publicKey);
  await until(() => b.managed.local.role === "admin");
  await c.join(link);
  await until(() => b.managed.waiting.has(c.publicKey));
  b.managed.command("approve", c.publicKey);
  await until(() => [a, b, c].every((r) => r.peers.size === 2));
  b.managed.command("topic", "Game");
  await until(() => c.managed.topicText === "Game");
  b.managed.command("channel", "games/team");
  await until(() => b.managed.local.channel === "games/team");
  let voiceB = 0,
    voiceC = 0;
  b.on("audio", () => voiceB++);
  c.on("audio", () => voiceC++);
  a.setMute(false);
  a.broadcastAudio(Buffer.from([1]));
  await until(() => voiceC === 1);
  t.is(voiceB, 0);
  host.command("ban", c.publicKey);
  await until(() => c.peers.size === 0 && b.peers.size === 1);
  t.ok(host.bans.has(c.publicKey));
  host.issue(1);
  for (const key of host.tokens.keys()) host.tokens.set(key, Date.now() - 1);
  await d.join(host.link);
  await until(() => d.managed.status.includes("expired"));
  t.is(d.peers.size, 0);
  await a.leave();
  await until(() => b.peers.size === 0);
  t.absent(b.managed.local);
  t.ok(b.isMuted);
});
