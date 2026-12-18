"use strict";
const { once } = require("node:events");
const assert = require("node:assert/strict");
const testnet = require("hyperdht/testnet");
const Room = require("../out/portable/paron/lib/room");
const Codec = require("../out/portable/paron/lib/codec");
const watch = (room, event) =>
  once(room, event, { signal: AbortSignal.timeout(10000) });
async function check() {
  const net = await testnet(3);
  const a = new Room({ name: "A", bootstrap: net.bootstrap, datagrams: true });
  const b = new Room({ name: "B", bootstrap: net.bootstrap, datagrams: true });
  const codec = new Codec();
  const decoder = Codec.createDecoder();
  try {
    await a.join("local-test");
    const joined = Promise.all([watch(a, "peer-join"), watch(b, "peer-join")]);
    await b.join(a.roomCode);
    await joined;
    for (const [sender, recipient] of [
      [a, b],
      [b, a],
    ]) {
      const signal = AbortSignal.timeout(10000);
      while (sender.networkStats()[0].transport !== "Datagram") {
        await once(sender, "network", { signal });
      }
      const chat = watch(recipient, "chat");
      sender.broadcastChat("Ääni");
      assert.equal((await chat)[0].text, "Ääni");
      const audio = watch(recipient, "audio");
      const packet = codec.encodeChunks(Buffer.alloc(1920, 12))[0].buffer;
      sender.broadcastAudio(packet);
      const [msg] = await audio;
      assert.deepEqual(msg.data, packet);
      assert.equal(decoder.decode(msg.data).length, 1920);
    }
    console.log("Portable chat and Opus datagrams OK in both directions");
  } finally {
    decoder.destroy();
    codec.destroy();
    await Promise.all([a.leave(), b.leave()]);
    await net.destroy();
  }
}
check();
