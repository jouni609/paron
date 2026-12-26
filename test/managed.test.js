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
test("in-flight audio filtered at a channel switch is not a sequence gap", async (t) => {
  const local = await net(3);
  const opts = { bootstrap: local.bootstrap, datagrams: false };
  const host = new Room({ ...opts, host: true });
  const guest = new Room(opts);
  t.teardown(async () => {
    await Promise.all([host.leave(), guest.leave()]);
    await local.destroy();
  });
  await host.join("test");
  await guest.join(host.managed.link);
  await until(() => guest.peers.size === 1);
  const heard = [];
  guest.on("audio", ({ data }) => heard.push(data[0]));
  host.broadcastAudio(Buffer.from([1]));
  await until(() => heard.length === 1);
  // Hold a frame until the owner roster update reaches the receiver.
  const messages = host.peers.get(guest.publicKey).messages;
  const audio = messages.audio;
  let delayed;
  messages.audio = {
    send: (packet) => {
      delayed = packet;
    },
  };
  host.broadcastAudio(Buffer.from([2]));
  messages.audio = audio;
  guest.managed.command("channel", "other");
  await until(() => guest.managed.local.channel === "other");
  audio.send(delayed);
  host.broadcastAudio(Buffer.from([3]));
  guest.managed.command("channel", "lobby");
  await until(() => guest.managed.local.channel === "lobby");
  host.broadcastAudio(Buffer.from([4]));
  await until(() => heard.includes(4));
  t.alike(heard, [1, 4]);
  t.is(guest.networkStats()[0].gaps, 0);
});

test("hosted rooms reject cleanly without leaking links, support grace reconnect and channel transitions", async (t) => {
  const local = await net(3);
  const { EventEmitter } = require("node:events");
  const { Session } = require("../tui/session");
  const social = require("../tui/social");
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
  const hostSession = new Session(false, backend);
  const guestSession = new Session(false, backend);
  const extra = new Room({ bootstrap: local.bootstrap, name: "Extra" });
  const intruder = new Room({ bootstrap: local.bootstrap, name: "Intruder" });
  t.teardown(async () => {
    await Promise.all([
      hostSession.close(),
      guestSession.close(),
      extra.leave(),
      intruder.leave(),
    ]);
    await local.destroy();
  });

  // Host starts unmuted and must stay unmuted when the first guest joins.
  hostSession.host = true;
  await hostSession.start("Host", "ignored", true, local.bootstrap);
  hostSession.openAudio(null);
  hostSession.setTalking(true);
  t.is(hostSession.mic, "On");
  t.is(hostSession.room.isMuted, false);

  // Whitespace-padded hosted links work directly in Room.join().
  const rawLink = hostSession.room.managed.link;
  await guestSession.start(
    "Guest",
    "  " + rawLink + "  ",
    true,
    local.bootstrap,
  );
  await until(() => guestSession.people.length === 2);
  t.is(hostSession.mic, "On");
  t.is(hostSession.room.isMuted, false);

  // Host cannot save own hosted room as a guest favorite link.
  const hostApp = new App(
    { name: "Host", textOnly: true },
    () => {},
    () => {},
    () => {},
  );
  hostApp.session = hostSession;
  hostApp.toggleFavorite();
  t.is(hostApp.favorites.length, 0);

  // Switching voice channel clears active private voice on both sides.
  guestSession.openAudio(null);
  await until(() =>
    [...hostSession.room.peers.values()].every((p) => p.listening),
  );
  social.execute({ session: hostSession }, "call", "Guest");
  await until(() => guestSession.callRequest);
  social.execute({ session: guestSession }, "answer", "Host");
  await until(() => hostSession.privateCall && guestSession.privateCall);
  hostSession.room.managed.command("channel", "games/one");
  await until(
    () => !hostSession.room.voiceTarget && !guestSession.room.voiceTarget,
  );
  t.absent(hostSession.privateCall);
  t.absent(guestSession.privateCall);

  // Case-insensitive /approve works on locked rooms.
  const host = hostSession.room.managed;
  host.command("lock", "");
  await extra.join(" " + rawLink + " ");
  await until(() => host.waiting.has(extra.publicKey));
  require("../tui/hosting").execute(hostApp, "approve", "extra");
  await until(() => extra.peers.size === 2);

  // Grace reconnect restores admin role after an involuntary drop even when locked & ticket expired.
  host.command("admin", extra.publicKey);
  await until(() => extra.managed.local?.role === "admin");
  for (const key of host.tokens.keys()) host.tokens.set(key, Date.now() - 1);
  // Drop only the link to the owner without sending goodbye.
  const extraOwnerLink = extra.managed.links.get(hostSession.room.publicKey);
  extraOwnerLink.conn.destroy();
  await until(() => host.grace.has(extra.publicKey));
  // Re-attach using a fresh mock connection carrying the same authenticated key.
  const { Duplex } = require("node:stream");
  const crypto = require("node:crypto");
  const hash = crypto.randomBytes(32);
  let sA, sB;
  sA = new Duplex({
    read() {},
    write(chunk, _enc, cb) {
      sB.push(chunk);
      cb();
    },
  });
  sB = new Duplex({
    read() {},
    write(chunk, _enc, cb) {
      sA.push(chunk);
      cb();
    },
  });
  sA.isInitiator = false;
  sB.isInitiator = true;
  sA.handshakeHash = sB.handshakeHash = hash;
  sA.remotePublicKey = Buffer.from(extra.publicKey, "hex");
  sB.remotePublicKey = Buffer.from(hostSession.room.publicKey, "hex");
  hostSession.room._handleConnection(sA);
  extra._handleConnection(sB);
  await until(
    () =>
      host.members.get(extra.publicKey)?.role === "admin" &&
      extra.managed.local?.role === "admin",
  );

  // Expired/invalid ticket rejection closes socket, frees host.links, and keeps rejection status on guest.
  const beforeLinks = host.links.size;
  await intruder.join(rawLink);
  await until(() => intruder.managed.status.includes("expired"));
  await wait(80);
  t.is(host.links.size, beforeLinks);
  t.absent(host.links.has(intruder.publicKey));
  t.ok(intruder.managed.status.includes("expired"));
});
test("managed simultaneous open tie-breaker keeps the same link on both sides", async (t) => {
  const { Duplex } = require("node:stream");
  const crypto = require("node:crypto");
  function pairStreams(keyA, keyB) {
    const hash = crypto.randomBytes(32);
    let a, b;
    a = new Duplex({
      read() {},
      write(chunk, _enc, cb) {
        b.push(chunk);
        cb();
      },
    });
    b = new Duplex({
      read() {},
      write(chunk, _enc, cb) {
        a.push(chunk);
        cb();
      },
    });
    a.isInitiator = true;
    b.isInitiator = false;
    a.handshakeHash = b.handshakeHash = hash;
    a.remotePublicKey = Buffer.from(keyB, "hex");
    b.remotePublicKey = Buffer.from(keyA, "hex");
    return [a, b];
  }
  const hostRoom = new Room({ name: "Host", host: true });
  const guestRoom = new Room({ name: "Guest" });
  const Managed = require("../lib/managed");
  hostRoom.publicKey = "1".repeat(64);
  hostRoom.peerId = hostRoom.publicKey;
  hostRoom.managed = new Managed(hostRoom, null);
  hostRoom.topic = hostRoom.managed.topic;
  hostRoom.roomCode = hostRoom.topic.toString("hex");
  guestRoom.publicKey = "2".repeat(64);
  guestRoom.peerId = guestRoom.publicKey;
  guestRoom.managed = new Managed(guestRoom, hostRoom.managed.link);
  guestRoom.topic = guestRoom.managed.topic;
  guestRoom.roomCode = guestRoom.topic.toString("hex");
  t.teardown(async () => {
    await Promise.all([hostRoom.leave(), guestRoom.leave()]);
  });
  // conn1: Host ("111...") initiated -> Guest ("222..."), must win on both sides.
  const [c1h, c1g] = pairStreams(hostRoom.publicKey, guestRoom.publicKey);
  // conn2: Guest initiated -> Host, must be dropped on both sides.
  const [c2g, c2h] = pairStreams(guestRoom.publicKey, hostRoom.publicKey);
  hostRoom._handleConnection(c1h);
  guestRoom._handleConnection(c2g);
  hostRoom._handleConnection(c2h);
  guestRoom._handleConnection(c1g);
  await until(() => hostRoom.peers.size === 1 && guestRoom.peers.size === 1);
  await wait(30);
  t.is(hostRoom.managed.links.get(guestRoom.publicKey)?.conn, c1h);
  t.is(guestRoom.managed.links.get(hostRoom.publicKey)?.conn, c1g);
  t.ok(c2h.destroyed || c2g.destroyed);
  t.absent(c1h.destroyed);
  t.absent(c1g.destroyed);
});
