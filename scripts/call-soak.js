"use strict";
// Four live sessions in a private test DHT. No microphone, files or public swarm.
const { EventEmitter } = require("node:events");
const { setTimeout: wait } = require("node:timers/promises");
const { performance } = require("node:perf_hooks");
const crypto = require("node:crypto");
const net = require("hyperdht/testnet");
const { Session, randomRoom } = require("../tui/session");
const seconds = Number(process.argv[2] || 60);
if (!Number.isInteger(seconds) || seconds < 10 || seconds > 3600) {
  throw Error("Choose 10–3600 seconds per case");
}
const backend = {
  name: "Synthetic",
  stereo: true,
  open: () =>
    Object.assign(new EventEmitter(), {
      start() {},
      quit() {},
      write() {
        return true;
      },
    }),
};
async function measure(delay, drop) {
  const local = await net(3);
  const code = randomRoom();
  const users = Array.from("ABCD", () => new Session(false, backend));
  const capture = new Map();
  const times = new Map(),
    samples = [],
    paths = [];
  let gaps = 0,
    peak = 0,
    maxGap = 0,
    injected = 0;
  try {
    await Promise.all(
      users.map((s, i) => s.start("ABCD"[i], code, true, local.bootstrap)),
    );
    const until = performance.now() + 8000;
    while (users.some((s) => s.people.length !== 4)) {
      if (performance.now() > until) throw Error("Incomplete mesh");
      await wait(20);
    }
    for (const s of users) {
      s.vad = 0;
      if (!s.openAudio(null)) throw Error("Synthetic stream failed");
      s.setTalking(true);
      const send = s.room.broadcastAudio.bind(s.room);
      s.room.broadcastAudio = (packet) => {
        const key = s.room.peerId + packet.toString("base64");
        times.set(key, capture.get(s));
        if (times.size > 1200) times.delete(times.keys().next().value);
        send(packet);
      };
      const a = s.audio;
      const receive = a.receiveOpus.bind(a);
      const routes = new Map();
      for (const peer of s.room.peers.values()) {
        const route = {
          from: peer.name,
          to: s.name,
          received: 0,
          injected: 0,
          mixed: 0,
          trimmed: 0,
          gapsOver40ms: 0,
          maxGapMs: 0,
        };
        routes.set(peer.peerId, route);
        paths.push(route);
      }
      const stamps = new WeakMap();
      const lost = new Map();
      a.receiveOpus = (id, data, target, missing = 0) => {
        const route = routes.get(id);
        const n = route.received++;
        if (drop && n % drop === 0) {
          injected++;
          route.injected++;
          lost.set(id, (lost.get(id) || 0) + missing + 1);
          return;
        }
        missing += lost.get(id) || 0;
        lost.delete(id);
        const sent = times.get(id + data.toString("base64"));
        const deliver = () => {
          if (!a.running) return;
          receive(id, data, target, missing);
          const pcm = a.mixer.inputs.get(id)?.queue.at(-1)?.pcm;
          if (pcm && sent !== undefined) stamps.set(pcm, sent);
        };
        if (delay) setTimeout(deliver, delay + ((n * 7) % 13));
        else deliver();
      };
      // Observe original PCM even when playout crossfades a replacement.
      a.mixer.onDequeue = (id, { pcm, filler }, trimmed) => {
        if (filler) return;
        if (trimmed) {
          routes.get(id).trimmed++;
          return;
        }
        const route = routes.get(id);
        const now = performance.now();
        const gap = now - route.last;
        if (route.last !== undefined) {
          if (gap > 40) {
            gaps++;
            route.gapsOver40ms++;
          }
          route.maxGapMs = Math.max(route.maxGapMs, gap);
          maxGap = Math.max(maxGap, gap);
        }
        route.last = now;
        route.mixed++;
        const stamp = stamps.get(pcm);
        if (stamp !== undefined) samples.push(now - stamp);
      };
    }
    await wait(300);
    const start = performance.now(),
      cpu = process.cpuUsage();
    for (let i = 0; i < seconds * 50; i++) {
      await wait(Math.max(0, start + i * 20 - performance.now()));
      for (const s of users) {
        const pcm = crypto.randomBytes(1920);
        capture.set(s, performance.now());
        s.audio.ai.emit("data", pcm);
      }
      if (i % 10 === 0) peak = Math.max(peak, process.memoryUsage.rss());
    }
    const used = process.cpuUsage(cpu);
    const cpuPercent =
      (used.user + used.system) / (10 * (performance.now() - start));
    await wait(500);
    samples.sort((a, b) => a - b);
    const round = (n) => (Number.isFinite(n) ? +n.toFixed(2) : null);
    const expected = seconds * 50;
    const failed = paths.filter(
      (p) =>
        p.received !== expected ||
        p.mixed + p.trimmed !== expected - p.injected,
    );
    const mixers = users.map((s) => s.audio.mixer);
    const queueDrops = mixers.reduce((sum, m) => sum + m.dropped, 0);
    const expired = mixers.reduce((sum, m) => sum + m.expired, 0);
    console.log(
      JSON.stringify({
        seconds,
        delay,
        drop,
        injected,
        samples: samples.length,
        paths: paths.length,
        medianMs: round(samples[Math.floor(samples.length / 2)]),
        p95Ms: round(samples[Math.floor(samples.length * 0.95)]),
        gapsOver40ms: gaps,
        maxGapMs: round(maxGap),
        concealed: users.reduce((sum, s) => sum + s.audio.mixer.concealed, 0),
        trimmed: users.reduce((sum, s) => sum + s.audio.mixer.trimmed, 0),
        queueDrops,
        expired,
        overflows: queueDrops - expired,
        peakQueueFrames: Math.max(...mixers.map((m) => m.highWater)),
        cpuPercent: round(cpuPercent),
        peakMiB: round(peak / 1048576),
      }),
    );
    if (failed.length || process.argv.includes("--details")) {
      console.table(
        paths.map(({ last, ...p }) => ({ ...p, maxGapMs: round(p.maxGapMs) })),
      );
    }
    if (
      paths.length !== 12 ||
      failed.length ||
      queueDrops ||
      samples.length !== paths.reduce((sum, p) => sum + p.mixed, 0)
    ) {
      throw Error("Unexpected audio loss or missing measurements");
    }
  } finally {
    await Promise.all(users.map((s) => s.close()));
    await local.destroy();
  }
}
(async () => {
  const cases = [
    [0, 0],
    [35, 100],
  ];
  if (process.argv.includes("--reverse")) cases.reverse();
  for (const [delay, drop] of cases) await measure(delay, drop);
})().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
