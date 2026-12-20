const { test } = require("brittle");
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const { EventEmitter } = require("node:events");
const { setTimeout: wait } = require("node:timers/promises");
const { Session, randomRoom } = require("../tui/session");
const Codec = require("../lib/codec");
const run = require("../scripts/network-call");
const createTestnet = require("hyperdht/testnet");

test("simultaneous joiners all receive one another's speech and chat", async (t) => {
  const net = await createTestnet(3);
  const code = randomRoom();
  const backend = {
    stereo: true,
    open() {
      return Object.assign(new EventEmitter(), {
        start() {},
        quit() {},
        write: () => true,
      });
    },
  };
  const users = Array.from("ABCD", (name) => ({
    name,
    session: new Session(false, backend),
    mixed: new Set(),
    chat: new Set(),
  }));
  t.teardown(async () => {
    await Promise.all(users.map(({ session }) => session.close()));
    await net.destroy();
  });
  async function join({ name, session, mixed, chat }) {
    await session.start(name, code, true, net.bootstrap);
    t.ok(session.openAudio(null));
    session.audio.mixer.onMixedFrame = (id, pcm) => {
      if (Codec.calculateRMS(pcm) > 150) mixed.add(id);
    };
    session.room.on("chat", ({ peerId }) => chat.add(peerId));
  }
  await join(users[0]);
  await Promise.all(users.slice(1).map(join));

  // Seeing the first participant is insufficient. Every pair needs a link.
  const deadline = performance.now() + 8000;
  while (users.some(({ session }) => session.room.peers.size < 3)) {
    if (performance.now() >= deadline) break;
    await wait(25);
  }
  for (const { session, name } of users) {
    t.is(session.room.peers.size, 3, name + " connected to everyone");
    session.setTalking(true);
    session.send(name);
  }
  const frame = Buffer.alloc(1920);
  for (let i = 0; i < frame.length; i += 2) {
    frame.writeInt16LE(((i * 7919) % 8192) - 4096, i);
  }
  for (let i = 0; i < 10; i++) {
    for (const { session } of users) session.audio.ai.emit("data", frame);
    await wait(20);
  }
  const drain = performance.now() + 2000;
  while (users.some(({ mixed, chat }) => mixed.size < 3 || chat.size < 3)) {
    if (performance.now() >= drain) break;
    await wait(25);
  }
  for (const user of users) {
    const others = users
      .filter((u) => u !== user)
      .map((u) => u.session.room.peerId)
      .sort();
    t.alike([...user.mixed].sort(), others, user.name + " mixed all voices");
    t.alike([...user.chat].sort(), others, user.name + " received all chats");
  }
});

test("independent network senders reach the live Session stereo output", async (t) => {
  const output = fs.mkdtempSync(path.join(os.tmpdir(), "paron-call-"));
  t.teardown(() => fs.rmSync(output, { recursive: true, force: true }));
  const result = await run({ count: 3, seconds: 1, output });
  t.is(result.mode, "loopback");
  t.is(result.maxPlaying, 3);
  t.ok(result.overlapMs > 0);
  t.is(result.audio.invalidPackets, 0);
  t.is(new Set(result.peers.map((p) => p.pan)).size, 3);
  for (const [index, peer] of result.peers.entries()) {
    t.is(result.sent[index].sent, 50);
    t.ok(peer.received > 0 && peer.received <= 50);
    t.ok(peer.played > 0 && peer.played <= peer.received);
    t.ok(peer.activeMs > 0);
  }
  const data = fs.readFileSync(path.join(output, "received.wav"));
  t.is(data.readUInt16LE(22), 2);
  t.is(data.readUInt32LE(24), 48000);
  t.is(data.readUInt32LE(40), data.length - 44);
  let different = 0;
  for (let i = 44; i < data.length; i += 4) {
    if (data.readInt16LE(i) !== data.readInt16LE(i + 2)) different++;
  }
  t.ok(different > 1000);
});

test("separate listener and sender roles exchange only the room invite", async (t) => {
  const net = await createTestnet(3);
  const output = fs.mkdtempSync(path.join(os.tmpdir(), "paron-listener-"));
  t.teardown(async () => {
    await net.destroy();
    fs.rmSync(output, { recursive: true, force: true });
  });
  const opts = { bootstrap: net.bootstrap, count: 2, seconds: 1 };
  const writes = [],
    opened = [];
  const device = {
    id: 7,
    name: "USB",
    hostAPIName: "Test",
    maxOutputChannels: 2,
  };
  let closed = false;
  const backend = {
    devices: () => [device],
    open(direction, format) {
      opened.push([
        direction,
        format.deviceId,
        format.channels,
        format.sampleRate,
      ]);
      let timer;
      return Object.assign(new EventEmitter(), {
        start() {},
        write(block, next) {
          writes.push(Buffer.from(block));
          timer = setTimeout(next, 10);
        },
        quit() {
          clearTimeout(timer);
          closed = true;
        },
      });
    },
  };
  const { promise, resolve, reject } = Promise.withResolvers();
  const receive = run({
    ...opts,
    output,
    receiveOnly: true,
    onReady: resolve,
    playback: { device, backend },
  });
  receive.catch(reject);
  const send = await promise;
  t.ok(send.startsWith("paron://join/"));
  const [listener, source] = await Promise.all([
    receive,
    run({ ...opts, send }),
  ]);
  t.is(listener.mode, "room");
  t.is(listener.maxPlaying, 2);
  t.is(listener.sent, null);
  t.is(source.sent.length, 2);
  t.ok(listener.peers.every((peer) => peer.activeMs > 0));
  t.alike(opened, [["output", 7, 2, 48000]]);
  t.ok(closed);
  t.is(listener.audio.backend, "PortAudio + WAV");
  const pcm = fs.readFileSync(path.join(output, "received.wav")).subarray(44);
  t.ok(pcm.some((v) => v !== 0));
  t.ok(writes.every((b) => b.length === 1920));
  t.ok(
    Buffer.concat(writes).includes(pcm),
    "the live device gets exactly the recorded stereo blocks",
  );
});

test("a stale output ID never silently selects another device", async (t) => {
  const device = {
    id: 5,
    name: "USB",
    hostAPIName: "Test",
    maxOutputChannels: 2,
  };
  let opened = false;
  const backend = {
    devices: () => [{ ...device, name: "Different" }],
    open() {
      opened = true;
    },
  };
  await t.exception(
    run({ playback: { device, backend } }),
    /Playback device changed/,
  );
  t.absent(opened);
});

test("reject invalid network call sizes and conflicting roles before joining", async (t) => {
  for (const options of [
    { count: 1 },
    { count: 9 },
    { seconds: 0 },
    { seconds: 61 },
    { send: "hello" },
    { send: "" },
    { receiveOnly: true, send: "hello" },
  ]) {
    await t.exception(run(options));
  }
});
