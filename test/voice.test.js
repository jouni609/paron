"use strict";

const { test } = require("brittle");
const Voice = require("../lib/voice");
const { Link, envelope } = require("../lib/timing");
const Codec = require("../lib/codec");
const Mixer = require("../lib/mixer");

function path(send) {
  const voice = new Voice({ send }, new Link(0));
  voice.probe(5, 0);
  voice.confirm(5, 1);
  return voice;
}

test("datagrams need a timely acknowledgement, expire, and bound outstanding writes", async (t) => {
  const packet = envelope(Buffer.from([12]), 0, 20);
  const tx = new Voice({ send: () => Promise.resolve(true) }, new Link(0));
  tx.probe(1, 0);
  tx.confirm(2, 1);
  t.absent(tx.transmit(packet, 10));
  tx.confirm(1, 3001);
  t.absent(tx.transmit(packet, 3002));
  tx.probe(2, 3010);
  tx.confirm(2, 3020);
  t.ok(tx.transmit(packet, 3021));
  t.absent(tx.transmit(packet, 9520));
  let sends = 0;
  const stalled = path(() => {
    sends++;
    return new Promise(() => {});
  });
  for (let i = 0; i < 50; i++) stalled.transmit(packet, i + 1);
  t.is(sends, 4);
  t.is(stalled.link.skipped, 47);
  const failed = path(() => Promise.resolve(false));
  await Promise.resolve();
  t.absent(failed.transmit(packet, 10));
});

test("redundancy stops at mute, long pauses, sequence gaps and the packet size limit", async (t) => {
  const sent = [];
  const tx = path((bytes) => {
    if (bytes.length > 4) sent.push(bytes.length);
    return Promise.resolve(true);
  });
  for (const [seq, now, len] of [
    [0, 5, 5],
    [1, 25, 5],
    [2, 100, 5],
    [4, 120, 5],
    [5, 140, 1090],
  ]) {
    t.ok(tx.transmit(envelope(Buffer.alloc(len), seq, now), now));
    await Promise.resolve();
  }
  t.is(tx.transmit(envelope(Buffer.alloc(1091), 6, 160), 160), false);
  tx.reset();
  tx.probe(6, 170);
  tx.confirm(6, 171);
  t.ok(tx.transmit(envelope(Buffer.alloc(5), 6, 180), 180));
  t.alike(sent, [15, 28, 15, 15, 1100, 15]);
});

test("hold and resume restore a valid datagram confirmation in one round trip", (t) => {
  const packet = envelope(Buffer.from([12]), 0, 20);
  const tx = path(() => Promise.resolve(true));
  tx.hold();
  t.absent(tx.transmit(packet, 100));
  tx.resume(100);
  t.ok(tx.transmit(packet, 101));
  tx.hold();
  tx.resume(7000);
  t.absent(tx.transmit(packet, 7001));
});

test("wrap, duplicate, reordered, malformed and burst losses do not replay stale speech", async (t) => {
  const sent = [];
  const tx = path((bytes) => {
    if (bytes.length > 4) sent.push(bytes);
    return Promise.resolve(true);
  });
  for (let i = 0; i < 8; i++) {
    const now = 10 + i * 20;
    tx.transmit(envelope(Buffer.from([i]), i - 2, now - 30), now);
    await Promise.resolve();
  }
  const link = new Link(0);
  const rx = new Voice(null, link);
  const received = [];
  const deliver = (buf, now, repair) =>
    received.push(link.receive(buf, now, repair)[0]);
  for (const bytes of [
    Buffer.alloc(10),
    Buffer.alloc(1101),
    Buffer.alloc(11, 255),
    Buffer.alloc(11),
  ]) {
    rx.receive(bytes, 1, deliver);
  }
  for (const i of [1, 0, 3, 2, 3, 4, 7]) rx.receive(sent[i], i * 20, deliver);
  t.alike(received, [0, 1, 2, 3, 4, 6, 7]);
  t.is(rx.recovered, 3);
  t.is(link.gaps, 1);
});

test("isolated 10% loss delivers bit-identical decoded PCM on the original playout clock", async (t) => {
  const codec = new Codec();
  const clean = Codec.createDecoder();
  const decoder = Codec.createDecoder();
  const link = new Link(0);
  const rx = new Voice(null, link);
  const mixer = new Mixer(1920);
  let packet;
  const tx = path((bytes) => {
    packet = bytes;
    return Promise.resolve(true);
  });
  const reference = [];
  const played = [];
  let seed = 1;
  try {
    for (let i = 0; i < 500; i++) {
      const now = i * 20 + 10;
      if (i % 150 === 0) {
        tx.probe(i, now - 2);
        tx.confirm(i, now - 1);
      }
      const pcm = Buffer.alloc(1920);
      for (let j = 0; j < 1920; j += 2) {
        seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
        pcm.writeInt16LE((seed >>> 18) - 8192, j);
      }
      const data = codec.encodeChunks(pcm)[0].buffer;
      reference.push(clean.decode(data));
      tx.transmit(envelope(data, i, now), now);
      await Promise.resolve();
      if (i % 10 !== 4) {
        rx.receive(packet, now + 5 + (i % 4), (buf, at, repair) => {
          const opus = link.receive(buf, at, repair);
          mixer.push("a", decoder.decode(opus), at, link.target);
        });
      }
      if (i > 0) played.push(mixer.read(now + 11));
    }
    played.push(mixer.read(10021));
    t.is(rx.recovered, 50);
    t.is(link.gaps, 0);
    t.is(mixer.dropped, 0);
    t.ok(played.every((p, i) => p && p.equals(reference[i])));
  } finally {
    decoder.destroy();
    clean.destroy();
    codec.destroy();
  }
});
