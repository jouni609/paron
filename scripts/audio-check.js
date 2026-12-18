"use strict";

// Offline diagnostic. No microphone, sound card, network or audio files.
const Audio = require("../lib/audio");
const Codec = require("../lib/codec");
const assert = require("node:assert/strict");
const { EventEmitter } = require("events");

// Repeatable, band-limited noise for exercising the real Opus path.
function makeSource(seed) {
  const codec = new Codec();
  let state = 0;
  return {
    codec,
    frame(level) {
      const pcm = Buffer.alloc(codec.frameBytes);
      for (let i = 0; i < pcm.length; i += 2) {
        seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
        state = 0.85 * state + 0.15 * (seed / 2147483648 - 1);
        pcm.writeInt16LE(Math.round(state * level), i);
      }
      return pcm;
    },
  };
}

// Cross-correlate a known signal with the decoded output, independently
// of capture framing, playout buffering and operating system timers.
function codecDelay(rate) {
  const source = makeSource(31);
  const decoder = Codec.createDecoder();
  try {
    source.codec.encoder.setBitrate(rate);
    const input = Buffer.concat(
      Array.from({ length: 10 }, () => source.frame(22000)),
    );
    const packets = source.codec.encodeChunks(input);
    const output = Buffer.concat(
      packets.map(({ buffer }) => decoder.decode(buffer)),
    );
    let lag = 0;
    let best = -Infinity;
    for (let shift = 0; shift < 960; shift++) {
      let dot = 0;
      for (let i = 0; i < input.length - 1920; i += 8) {
        dot += input.readInt16LE(i) * output.readInt16LE(i + 2 * shift);
      }
      if (dot > best) {
        best = dot;
        lag = shift;
      }
    }
    assert.equal(lag, 120, "unexpected low-delay Opus alignment");
    return { kbps: rate / 1000, lagSamples: lag, codecDelayMs: lag / 48 };
  } finally {
    decoder.destroy();
    source.codec.destroy();
  }
}

function playback(count, blocked = false) {
  let now = 0;
  const audio = new Audio({ clock: { now: () => now } });
  const sources = Array.from({ length: count }, (_, i) => makeSource(i + 1));
  let bytes = 0;
  let writes = 0;
  let sent = 0;
  audio.running = true;
  audio.ao = Object.assign(new EventEmitter(), {
    write(pcm) {
      bytes += pcm.length;
      writes++;
      return !blocked;
    },
    quit() {},
  });
  try {
    for (let tick = 0; tick < 50; tick++) {
      for (const [id, source] of sources.entries()) {
        const [packet] = source.codec.encodeChunks(source.frame(12000), 0);
        sent += packet.buffer.length;
        audio.receiveOpus(id, packet.buffer);
      }
      now += 20;
      audio.playFrame(now);
    }
    const outputMs = (bytes * 1000) / (audio.sampleRate * audio.channels * 2);
    assert.equal(outputMs, blocked ? 20 : 1000);
    return {
      speakers: count,
      inputMs: 1000,
      outputMs,
      excessMs: outputMs - 1000,
      writes,
      blocked,
      opusKbpsPerSpeaker: +((sent * 8) / count / 1000).toFixed(2),
    };
  } finally {
    for (const source of sources) source.codec.destroy();
    audio.stop();
  }
}

function gate() {
  const audio = new Audio();
  const source = makeSource(42);
  const levels = [0, 450, 12000, 550, 12000, 500, 0, 0];
  const frames = levels.map((level) => source.frame(level));
  try {
    const results = frames.map((pcm, i) => ({
      atMs: i * 20,
      rms: Math.round(Codec.calculateRMS(pcm)),
      sentFrames: audio.codec.encodeChunks(pcm, audio.getVAD()).length,
    }));
    const continuous = source.codec.encodeChunks(Buffer.concat(frames), 0);
    assert.equal(continuous.length, frames.length);
    console.log("Synthetic envelope, threshold", audio.getVAD());
    console.table(results);
    console.log(
      "Transmitted duration (ms), gated / continuous:",
      results.reduce((sum, r) => sum + 20 * r.sentFrames, 0),
      "/",
      continuous.length * 20,
    );
  } finally {
    audio.stop();
    source.codec.destroy();
  }
}

console.log(
  "PCM submitted to a mock sink. Durations exclude device and network latency.",
);
console.table([24000, 48000, 96000].map(codecDelay));
console.table([playback(1), playback(2), playback(4), playback(1, true)]);
gate();
