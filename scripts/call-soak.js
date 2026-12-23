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
    last = new Map();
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
      let counter = 0;
      const stamps = new WeakMap();
      const lost = new Map();
      a.receiveOpus = (id, data, target, missing = 0) => {
        const n = Math.floor(counter++ / 3);
        if (drop && n % drop === 0) {
          injected++;
          lost.set(id, (lost.get(id) || 0) + 1);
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
      a.mixer.onMixedFrame = (id, pcm) => {
        const key = s.name + id,
          now = performance.now();
        const previous = last.get(key);
        if (previous && now - previous > 40) {
          gaps++;
          maxGap = Math.max(maxGap, now - previous);
        }
        last.set(key, now);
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
    if (last.size !== 12 || !samples.length) throw Error("Missing audio path");
    const round = (n) => +n.toFixed(2);
    console.log(
      JSON.stringify({
        seconds,
        delay,
        drop,
        injected,
        samples: samples.length,
        paths: last.size,
        medianMs: round(samples[Math.floor(samples.length / 2)]),
        p95Ms: round(samples[Math.floor(samples.length * 0.95)]),
        gapsOver40ms: gaps,
        maxGapMs: round(maxGap),
        queueDrops: users.reduce((sum, s) => sum + s.audio.mixer.dropped, 0),
        concealed: users.reduce((sum, s) => sum + s.audio.mixer.concealed, 0),
        trimmed: users.reduce((sum, s) => sum + s.audio.mixer.trimmed, 0),
        cpuPercent: round(cpuPercent),
        peakMiB: round(peak / 1048576),
      }),
    );
  } finally {
    await Promise.all(users.map((s) => s.close()));
    await local.destroy();
  }
}
(async () => {
  await measure(0, 0);
  await measure(35, 100);
})().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
