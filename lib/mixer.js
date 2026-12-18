"use strict";

const os = require("os");

const IS_LE = os.endianness() === "LE";
// Each tick consumes one 20 ms frame per speaker. The caller owns the clock.
const MAX_FRAMES = 6;

function limit(value) {
  const magnitude = Math.abs(value);
  if (magnitude <= 30000) return Math.round(value);
  const extra = magnitude - 30000;
  return Math.sign(value) * Math.round(30000 + (2767 * extra) / (2767 + extra));
}

class Mixer {
  constructor(frameBytes, dsp) {
    this.frameBytes = frameBytes;
    this.dsp = dsp;
    this.inputs = new Map();
    this.sum = new Float32Array(frameBytes / 2);
    this.pending = null;
    this.dropped = 0;
    this.highWater = 0;
  }

  push(id, pcm, now, target = 0) {
    if (pcm.length !== this.frameBytes) return false;
    let input = this.inputs.get(id);
    if (!input) {
      input = { queue: [], gain: 1, readyAt: null };
      this.inputs.set(id, input);
    }
    if (!input.gain) return false;
    // Prime each new burst independently. Never stretch a playing voice.
    if (input.readyAt === null) {
      input.delay = Math.min(60, Math.max(0, target));
      input.readyAt = now + input.delay;
    }
    if (input.queue.length === MAX_FRAMES) {
      input.queue.shift();
      this.dropped++;
    }
    input.queue.push({ pcm, at: now });
    this.highWater = Math.max(this.highWater, input.queue.length);
    return true;
  }

  volume(id, gain) {
    if (!Number.isFinite(gain) || gain < 0 || gain > 2) {
      throw new RangeError("Invalid gain");
    }
    const input = this.inputs.get(id) || { queue: [], readyAt: null };
    input.gain = gain;
    if (!gain) {
      input.queue.length = 0;
      input.readyAt = null;
    }
    this.inputs.set(id, input);
  }

  flush() {
    this.pending = null;
    for (const input of this.inputs.values()) {
      input.queue.length = 0;
      input.readyAt = null;
    }
  }

  readBlock(now, bytes) {
    const pcm = this.pending || this.read(now);
    if (!pcm) return null;
    this.pending = pcm.length > bytes ? pcm.subarray(bytes) : null;
    return this.pending ? pcm.subarray(0, bytes) : pcm;
  }

  read(now, consume = true) {
    let pairs;
    let first = null;
    let firstGain = 1;
    let count = 0;
    this.waiting = false;
    for (const input of this.inputs.values()) {
      const { queue, gain } = input;
      while (queue.length && now - queue[0].at > MAX_FRAMES * 20 + 20) {
        queue.shift();
        this.dropped++;
      }
      if (!queue.length) {
        input.readyAt = null;
        continue;
      }
      // An ordered transport can deliver several frames together after a
      // stall. Count the audio already buffered behind the first frame.
      if (
        !consume ||
        (now + 1 < input.readyAt && (queue.length - 1) * 20 < input.delay)
      ) {
        this.waiting = true;
        continue;
      }
      input.readyAt = 0;
      const { pcm } = queue.shift();
      count++;
      if (count === 1) {
        first = pcm;
        firstGain = gain;
      } else {
        if (this.dsp) {
          if (count === 2) pairs = [first, firstGain];
          pairs.push(pcm, gain);
          continue;
        }
        if (count === 2) this.accumulate(first, firstGain, true);
        this.accumulate(pcm, gain, false);
      }
    }
    if (!count || (count === 1 && firstGain === 1)) return first;
    if (this.dsp) return this.dsp.mix(pairs || [first, firstGain]);
    if (count === 1) this.accumulate(first, firstGain, true);
    const out = Buffer.allocUnsafe(this.frameBytes);
    const applyLimit = !(count === 1 && firstGain <= 1);
    if (IS_LE && (out.byteOffset & 1) === 0) {
      const view = new Int16Array(out.buffer, out.byteOffset, this.sum.length);
      for (let i = 0; i < this.sum.length; i++) {
        view[i] = applyLimit ? limit(this.sum[i]) : Math.round(this.sum[i]);
      }
    } else {
      for (let i = 0; i < this.sum.length; i++) {
        const value = applyLimit ? limit(this.sum[i]) : Math.round(this.sum[i]);
        out.writeInt16LE(value, i * 2);
      }
    }
    return out;
  }

  accumulate(pcm, gain, reset) {
    if (IS_LE && (pcm.byteOffset & 1) === 0) {
      const view = new Int16Array(pcm.buffer, pcm.byteOffset, this.sum.length);
      if (reset) {
        for (let i = 0; i < this.sum.length; i++) {
          this.sum[i] = view[i] * gain;
        }
      } else {
        for (let i = 0; i < this.sum.length; i++) {
          this.sum[i] += view[i] * gain;
        }
      }
      return;
    }
    for (let i = 0; i < this.sum.length; i++) {
      this.sum[i] = (reset ? 0 : this.sum[i]) + pcm.readInt16LE(i * 2) * gain;
    }
  }
}
module.exports = Mixer;
