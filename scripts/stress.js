"use strict";
const assert = require("node:assert/strict");
const path = require("node:path");
const { setTimeout: wait } = require("node:timers/promises");
const root = path.resolve(process.argv[2] || ".");
const Codec = require(path.join(root, "lib/codec"));
const Mixer = require(path.join(root, "lib/mixer"));
const App = require(path.join(root, "tui/app"));
const { render } = require(path.join(root, "tui/view"));
const duration = Number(process.env.PARON_SECONDS || 10);
const rss = () => process.memoryUsage.rss() / 1048576;
async function measure(n) {
  const app = new App(
    {},
    () => {},
    () => {},
    () => {},
  );
  render(app, 100, 30);
  const codec = n ? new Codec() : null;
  const decoders = Array.from({ length: Math.max(0, n - 1) }, () =>
    Codec.createDecoder(),
  );
  const mixer = new Mixer(1920);
  const pcm = Buffer.alloc(1920);
  let seed = 123;
  for (let i = 0; i < 960; i++) {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    pcm.writeInt16LE((seed >>> 20) - 2048, 2 * i);
  }
  let max = rss();
  const cpu = process.cpuUsage(),
    start = performance.now();
  try {
    for (let tick = 0; tick < duration * 50; tick++) {
      if (n > 1) {
        const packet = codec.encodeChunks(pcm)[0].buffer;
        decoders.forEach((d, i) => mixer.push(i, d.decode(packet), tick * 20));
        assert.equal(mixer.read(tick * 20).length, 1920);
      }
      if (tick % 10 === 0) max = Math.max(max, rss());
      await wait(Math.max(0, start + (tick + 1) * 20 - performance.now()));
    }
    const used = process.cpuUsage(cpu);
    console.log(
      n || "lobby",
      "seconds",
      duration,
      "CPU %",
      ((used.user + used.system) / (10 * (performance.now() - start))).toFixed(
        2,
      ),
      "peak RSS MiB",
      max.toFixed(1),
      "drops",
      mixer.dropped,
    );
  } finally {
    codec?.destroy();
    for (const d of decoders) d.destroy();
  }
}
(async () => {
  for (const n of [0, 1, 2, 4, 8]) await measure(n);
})();
