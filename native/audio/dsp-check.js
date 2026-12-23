"use strict";

const assert = require("node:assert/strict");
const path = require("node:path");
const { performance } = require("node:perf_hooks");
const Mixer = require("../../lib/mixer");
const Codec = require("../../lib/codec");
const dsp = require(
  path.resolve(process.argv[2] || "out/audio-dsp/paron_dsp.node"),
);

let seed = 123;
function frame(level) {
  const pcm = Buffer.alloc(1921).subarray(1);
  for (let i = 0; i < 960; i++) {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    pcm.writeInt16LE(level ?? (seed >>> 16) - 32768, 2 * i);
  }
  return pcm;
}

function checkGate() {
  const reference = new Codec();
  const native = new Codec({ dsp });
  let sent = 0;
  try {
    for (let i = 0; i < 240; i++) {
      if (i === 6 || i === 73 || i === 194) {
        reference.discardPending();
        native.discardPending();
      }
      const level = [
        0,
        5,
        75,
        149,
        150,
        105,
        104,
        104,
        42,
        90,
        0,
        50,
        5,
        5,
        5,
        5,
        4,
        0,
        0,
        undefined,
      ][i % 20];
      const pcm = frame(level);
      const threshold = i % 61 === 15 ? 0 : 150;
      for (const chunk of [pcm.subarray(0, 397), pcm.subarray(397)]) {
        const expected = reference.encodeChunks(chunk, threshold);
        const actual = native.encodeChunks(chunk, threshold);
        assert.deepEqual(
          actual,
          expected,
          "gate or Opus mismatch at frame " + i,
        );
        sent += actual.length;
      }
    }
  } finally {
    reference.destroy();
    native.destroy();
  }
  assert(sent > 0 && sent < 240);
  console.log(
    "Gate parity: 240 split input frames, " +
      sent +
      " identical Opus packets and RMS values.",
  );
}

function checkMix() {
  const js = new Mixer(1920),
    c = new Mixer(1920, dsp);
  const levels = [0, 0.1, 0.5, 0.7, 1, 1.3, 1.9, 2];
  for (let tick = 0; tick < 600; tick++) {
    const now = tick * 20;
    for (let id = 0; id < 1 + (tick % 10); id++) {
      const pcm = frame(
        tick % 19 === 0 ? -32768 : tick % 23 === 0 ? 32767 : undefined,
      );
      const gain = levels[(tick + id) % levels.length];
      for (const mixer of [js, c]) {
        mixer.volume(id, gain);
        mixer.push(id, pcm, now);
      }
    }
    assert.deepEqual(c.read(now), js.read(now), "mix mismatch at tick " + tick);
  }
  const state = new Float64Array([1]);
  assert.throws(() => dsp.mix([frame(), NaN], state));
  assert.throws(() => dsp.mix([Buffer.alloc(1919), 1], state));
  assert.throws(() => dsp.mix([frame(), 1]));
  assert.throws(() => dsp.mix([frame(), 1], new Float64Array([0])));
  assert.throws(() => dsp.detect({}, frame(), 150));
  assert.throws(() => dsp.detect(dsp.newGate(), frame(), -1));
  console.log(
    "Mixer parity: 600 identical ticks at 1-10 inputs, gains 0-200%.",
  );
}

// Compare the same queue and mixing workload. Exclude device, codec and network.
function bench(count) {
  const sources = Array.from({ length: count }, () => frame());
  const mixers = [new Mixer(1920), new Mixer(1920, dsp)];
  const samples = [[], []];
  const ticks = 2000;
  for (let round = 0; round < 6; round++) {
    for (let turn = 0; turn < 2; turn++) {
      const index = (round + turn) % 2;
      const mixer = mixers[index];
      const start = performance.now();
      for (let tick = 0; tick < ticks; tick++) {
        for (let id = 0; id < count; id++) {
          mixer.push(id, sources[id], tick * 20);
        }
        mixer.read(tick * 20);
      }
      if (round) {
        samples[index].push(((performance.now() - start) * 1000) / ticks);
      }
    }
  }
  const [js, native] = samples.map((times) => times.sort((a, b) => a - b)[2]);
  return {
    inputs: count,
    jsUs: +js.toFixed(2),
    nativeUs: +native.toFixed(2),
    speedup: +(js / native).toFixed(2),
  };
}

checkGate();
checkMix();
console.log(
  "Median microseconds per 20 ms mixer tick. One input uses the shared passthrough.",
);
console.table([1, 2, 4, 8].map(bench));
