const { test } = require("brittle");
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const { EventEmitter } = require("node:events");
const run = require("../scripts/network-call");
const createTestnet = require("hyperdht/testnet");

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
