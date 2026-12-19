"use strict";

// Each process owns one source, codec, clock and real Paron room connection.
// IPC carries setup, the start barrier and counters, never audio.
const fs = require("node:fs");
const path = require("node:path");
const { setTimeout: wait } = require("node:timers/promises");
const { once } = require("node:events");
const Room = require("../lib/room");
const Codec = require("../lib/codec");

function source(track, dir) {
  if (dir) {
    const data = fs.readFileSync(path.join(dir, track + ".pcm"));
    if (!data.length || data.length % 1920) {
      throw new Error("Expected complete 20 ms frames of 48 kHz mono PCM16LE");
    }
    return (n) => {
      const start = (n * 1920) % data.length;
      return data.subarray(start, start + 1920);
    };
  }
  // Independent, repeatable bands of noise with speech-like pauses.
  let seed = track,
    low = 0,
    high = 0;
  return (n) => {
    const frame = Buffer.allocUnsafe(1920);
    const level = (n + 9 * track) % (34 + track) < 29 ? 12000 : 0;
    for (let i = 0; i < 960; i++) {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      low += (seed / 2147483648 - 1 - low) * (0.06 + track * 0.06);
      high += (low - high) * (0.015 * track);
      frame.writeInt16LE(Math.round((low - high) * level), 2 * i);
    }
    return frame;
  };
}

async function send({ track, dir, code, bootstrap, frames, ids }) {
  const frame = source(track, dir);
  const codec = new Codec({ bitrate: 48000 });
  const room = new Room({
    name: "Track " + track,
    peerId: ids[track - 1],
    bootstrap,
  });
  try {
    await room.join(code);
    const signal = AbortSignal.timeout(60000);
    const listeners = () =>
      [...room.peers.keys()].filter((id) => !ids.includes(id));
    while (!listeners().length) await once(room, "peer-join", { signal });
    const [listener] = listeners();
    const start = once(process, "message", { signal });
    process.send({ ready: listener });
    await start;
    const epoch = performance.now();
    for (let i = 0; i < frames; i++) {
      const delay = epoch + i * 20 - performance.now();
      if (delay > 0) await wait(Math.ceil(delay));
      if (!room.peers.has(listener)) throw new Error("Listener disconnected");
      if (listeners().length !== 1) {
        throw new Error("Use a dedicated room with one listener");
      }
      const [packet] = codec.encodeChunks(frame(i), 0);
      room.broadcastAudio(packet.buffer);
    }
    // Let final packets leave the socket and the receiver drain its queues.
    await wait(650);
    const peer = room.peers.get(listener);
    if (!peer) throw new Error("Listener disconnected before drain");
    process.send({
      track,
      sent: room.sequence,
      skipped: peer.link?.skipped,
      route: peer.voice?.until > performance.now() ? "Datagram" : "Stream",
    });
  } finally {
    codec.destroy();
    await room.leave();
  }
}

process.once("disconnect", () => process.exit(1));
process.once("message", (config) =>
  send(config).then(
    () => process.exit(0),
    (err) => {
      console.error(err.message);
      process.exit(1);
    },
  ),
);
