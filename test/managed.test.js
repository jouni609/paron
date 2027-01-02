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
  reconnect(hostSession.room, extra);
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
function reconnect(host, guest) {
  const [initiator, responder] = pairStreams(guest.publicKey, host.publicKey);
  host._handleConnection(responder);
  guest._handleConnection(initiator);
}

for (const interruption of ["disconnect", "kick", "ban"]) {
  test(
    "private call and partial file stay stopped after owner " + interruption,
    async (t) => {
      const fs = require("node:fs");
      const path = require("node:path");
      const { EventEmitter } = require("node:events");
      const { Session } = require("../tui/session");
      const social = require("../tui/social");
      const local = await net(3);
      const dir = fs.mkdtempSync(
        path.join(require("node:os").tmpdir(), "paron-call-"),
      );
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
      const users = Array.from(
        { length: 3 },
        () => new Session(false, backend),
      );
      const [owner, a, b] = users;
      t.teardown(async () => {
        await Promise.all(users.map((s) => s.close()));
        await local.destroy();
        fs.rmSync(dir, { force: true, recursive: true });
      });
      owner.host = true;
      await owner.start("Owner", "ignored", true, local.bootstrap);
      const host = owner.room.managed;
      await a.start("Alice", host.link, true, local.bootstrap);
      await b.start("Bob", host.link, true, local.bootstrap);
      const key = a.room.publicKey;
      await until(() => users.every((s) => s.room.peers.size === 2));
      for (const s of users) t.ok(s.openAudio(null));
      await until(() =>
        users.every((s) =>
          [...s.room.peers.values()].every((p) => p.listening),
        ),
      );
      let leaked = 0,
        heard = 0;
      owner.room.on("audio", () => leaked++);
      b.room.on("audio", () => heard++);
      social.execute({ session: a }, "call", "Bob");
      await until(() => b.callRequest);
      social.execute({ session: b }, "answer", "Alice");
      await until(() => a.privateCall && b.privateCall);
      for (const s of [a, b]) {
        s.setTalking(true);
        s.audio.ai.emit("data", Buffer.alloc(1920, 12));
      }
      await until(() => heard > 0);
      const src = path.join(dir, "source.bin");
      fs.writeFileSync(src, Buffer.alloc(32768, 5));
      b.transfers.dir = dir;
      let ack;
      const send = b.room.action.bind(b.room);
      b.room.action = (action, p) => {
        if (action.kind === "ack") {
          ack = action;
          return 1;
        }
        return send(action, p);
      };
      a.transfers.offer(a.room.peers.get(b.room.publicKey), src);
      await until(() => b.transfers.offers.size);
      b.transfers.decide(b.transfers.offers.keys().next().value, true);
      await until(() => ack);
      t.ok(b.transfers.input.offset > 0 && b.transfers.input.offset < 32768);
      const codecs = [a.audio.codec, b.audio.codec];
      let stopped = 0;
      for (const s of [a, b]) {
        s.keys = {
          ptt: true,
          stop() {
            stopped++;
          },
        };
        s.audio.mixer.push("old", Buffer.alloc(1920), performance.now());
      }
      if (interruption === "disconnect") {
        a.room.managed.links.get(owner.room.publicKey).conn.destroy();
      } else host.command(interruption, key);
      await until(() => !a.room.managed.local && !b.room.peers.has(key));
      t.absent(a.canSend);
      t.absent(a.send("paused"));
      t.absent(a.transfers.out);
      t.absent(b.transfers.input);
      t.is(stopped, 2);
      for (const [i, s] of [a, b].entries()) {
        t.is(s.mic, "Muted");
        t.absent(s.keys);
        t.ok(s.room.isMuted);
        t.ok(s.audio.codec !== codecs[i]);
        t.is(s.audio.mixer.inputs.get("old").queue.length, 0);
        s.setTalking(true);
        t.is(s.mic, "Muted");
      }
      if (interruption === "ban") {
        t.ok(host.bans.has(key));
        host.command("unban", key);
      }
      await until(() => !a.room.managed.links.has(owner.room.publicKey));
      reconnect(owner.room, a.room);
      if (interruption !== "disconnect") {
        await until(() => host.waiting.has(key));
        host.command("approve", key);
      }
      await until(() => users.every((s) => s.room.peers.size === 2));
      b.setTalking(true);
      t.is(b.mic, "Muted");
      t.is(a.mic, "Muted");
      send(ack, b.room.peers.get(key));
      t.ok(b.send("back"));
      await until(() => a.history.some((m) => m.text === "back"));
      t.absent(a.transfers.out);
      t.absent(b.transfers.input);
      t.alike(fs.readdirSync(dir), ["source.bin"]);
      t.is(leaked, 0);
      social.execute({ session: b }, "hangup", "");
      t.absent(b.room.voiceTarget);
      t.ok(b.room.isMuted);
    },
  );
}

test("managed rooms expose roles, channels, missing members, role-filtered commands, /bans, /ticket and channel-filtered mixer", async (t) => {
  const local = await net(3);
  const hosting = require("../tui/hosting");
  const { cells } = require("../tui/screen");
  const makeApp = (name) =>
    new App(
      { name, textOnly: true, bootstrap: local.bootstrap },
      () => {},
      () => {},
      () => {},
    );
  const owner = makeApp("Owner");
  const admin = makeApp("Admin");
  const member = makeApp("Member");
  t.teardown(async () => {
    await Promise.all([owner.leave(), admin.leave(), member.leave()]);
    await local.destroy();
  });

  const hostingCmds = (app) =>
    app.extraCommands.filter(([, , , ext]) => ext === hosting).map(([n]) => n);

  await hosting.execute(owner, "host", "");
  const h = owner.session.room.managed;

  // /ticket defaults to 60 minutes and separates Owner only vs range errors.
  const beforeLink = h.link;
  hosting.execute(owner, "ticket", "");
  t.is(owner.mode, "invite");
  t.not(h.link, beforeLink);
  owner.key("escape");
  t.exception(() => hosting.execute(owner, "ticket", "0"), /1–1440 minutes/);
  t.exception(() => hosting.execute(owner, "ticket", "2000"), /1–1440 minutes/);

  // Join admin and member.
  admin.target = h.link;
  member.target = h.link;
  await admin.join();
  await member.join();
  await until(
    () =>
      owner.session.people.length === 3 &&
      admin.session.people.length === 3 &&
      member.session.people.length === 3,
  );

  // Role-filtered command menu: member -> admin -> owner.
  t.alike(hostingCmds(member), ["room", "channel"]);
  t.exception(() => hosting.execute(member, "ticket", "10"), /Owner only/);
  t.exception(() => hosting.execute(member, "bans", ""), /Owner only/);

  h.command("admin", admin.session.room.publicKey);
  await until(() => admin.session.room.managed.local?.role === "admin");

  const adminList = hostingCmds(admin);
  t.ok(adminList.includes("kick"));
  t.ok(adminList.includes("ban"));
  t.ok(adminList.includes("lock"));
  t.absent(adminList.includes("admin"));
  t.absent(adminList.includes("bans"));
  t.absent(adminList.includes("ticket"));

  const ownerList = hostingCmds(owner);
  t.ok(ownerList.includes("admin"));
  t.ok(ownerList.includes("demote"));
  t.ok(ownerList.includes("unban"));
  t.ok(ownerList.includes("bans"));
  t.ok(ownerList.includes("ticket"));

  // getMembers() includes role and channel.
  h.command("channel", "games/red", member.session.room.publicKey);
  await until(
    () =>
      owner.session.people.find((p) => p.name === "Member")?.channel ===
      "games/red",
  );
  const ownerMembers = owner.session.room.getMembers();
  t.is(ownerMembers.find((p) => p.isSelf)?.role, "owner");
  t.is(ownerMembers.find((p) => p.isSelf)?.channel, "lobby");
  t.is(ownerMembers.find((p) => p.name === "Admin")?.role, "admin");
  t.is(ownerMembers.find((p) => p.name === "Member")?.role, "member");
  t.is(ownerMembers.find((p) => p.name === "Member")?.channel, "games/red");

  // Sidebar shows role badges, channel groups, and missing members ("no link").
  const fakeMissingKey = "9".repeat(64);
  h.members.set(fakeMissingKey, {
    role: "member",
    channel: "lobby",
    name: "GhostPeer",
  });
  const roomFrame = render(owner, 100, 24, 1).join("\n");
  t.ok(roomFrame.includes("[owner]"));
  t.ok(roomFrame.includes("[admin]"));
  t.ok(roomFrame.includes("# lobby"));
  t.ok(roomFrame.includes("# games/red"));
  t.ok(roomFrame.includes("GhostPeer"));
  t.ok(roomFrame.includes("no link"));
  h.members.delete(fakeMissingKey);

  // Mixer and Stereo radar filter to same-channel peers and separate other channels.
  t.alike(
    owner.mixPeers.map((p) => p.name),
    ["Admin"],
  );
  owner.mode = "volume";
  const mixerFrame = render(owner, 80, 20, 1).join("\n");
  t.ok(mixerFrame.includes("# lobby"));
  t.ok(mixerFrame.includes("Admin"));
  t.ok(mixerFrame.includes("Other channels"));
  t.ok(mixerFrame.includes("Member"));
  owner.key("right");
  t.is(owner.session.volumes.get(admin.session.room.publicKey), 110);
  t.absent(owner.session.volumes.has(member.session.room.publicKey));
  owner.key("tab");
  t.is(owner.mode, "radar");
  owner.key("right");
  t.is(owner.session.pans.get(admin.session.room.publicKey), 10);
  t.absent(owner.session.pans.has(member.session.room.publicKey));
  owner.mode = "room";

  // Pending join requests show action bar for owner/admin but not member.
  const waitingKey = "8".repeat(64);
  h.waiting.set(waitingKey, { name: "Newcomer", expires: Date.now() + 60000 });
  const ownerWithReq = render(owner, 90, 24, 1);
  t.ok(ownerWithReq.join("\n").includes("1 join request · /requests"));
  t.absent(render(member, 90, 24, 1).join("\n").includes("join request"));
  // Click [View] on action bar to log requests.
  const reqRowIdx = ownerWithReq.findIndex((r) => r.includes("[View]"));
  const reqX = cells(
    ownerWithReq[reqRowIdx].slice(0, ownerWithReq[reqRowIdx].indexOf("[View]")),
  );
  ownerWithReq.mouse({ x: reqX + 2, y: reqRowIdx + 1, delta: 0 });
  t.ok(owner.session.history.some((m) => m.text.includes("Newcomer")));
  h.waiting.delete(waitingKey);

  // /ban stores display name so /bans shows "Name #key" and /unban clears it.
  const memberKey = member.session.room.publicKey;
  hosting.execute(owner, "ban", "Member");
  await until(() => !h.members.has(memberKey));
  hosting.execute(owner, "bans", "");
  t.ok(owner.session.history.some((m) => m.text === "Member #" + memberKey));
  hosting.execute(owner, "unban", "#" + memberKey);
  t.absent(h.bans.has(memberKey));
  t.absent(h.bannedNames.has(memberKey));
  hosting.execute(owner, "bans", "");
  t.ok(owner.session.history.at(-1).text === "No blocked keys");
});
