"use strict";

const os = require("os");

const IS_LE = os.endianness() === "LE";
// Each tick consumes one 20 ms frame per speaker. The caller owns the clock.
const MAX_FRAMES = 8;
// Cover 60 ms of missing speech, then fade to silence.
const MAX_CONCEALED = 3;
// Look at half a second of queue depth before deciding that delay is unnecessary.
const TRIM_WINDOW = 25;
// Wait up to one second for a quiet frame to remove.
const TRIM_PATIENCE = 50;
// Limit peaks in 2.5 ms steps and recover with a time constant of ~125 ms.
const CEILING = 30000;
const STEPS = 8;
const RELEASE = 0.02;
const seats = [-0.72, 0.72, -0.26, 0.26, -0.5, 0.5, -0.1, 0.1];

function clip(value) {
  const magnitude = Math.abs(value);
  if (magnitude <= 30000) return Math.round(value);
  const extra = magnitude - 30000;
  return Math.sign(value) * Math.round(30000 + (2767 * extra) / (2767 + extra));
}

function loudness(pcm) {
  let sum = 0;
  const samples = pcm.length >>> 1;
  if (!samples) return 0;
  if (IS_LE && (pcm.byteOffset & 1) === 0) {
    const view = new Int16Array(pcm.buffer, pcm.byteOffset, samples);
    for (let i = 0; i < samples; i++) {
      const value = view[i];
      sum += value * value;
    }
  } else {
    for (let i = 0; i < samples * 2; i += 2) {
      const value = pcm.readInt16LE(i);
      sum += value * value;
    }
  }
  return Math.sqrt(sum / samples);
}

// Start where the old audio would have continued and move to the new audio in
// 5 ms. A null source is silence.
function crossfade(from, to) {
  const out = Buffer.from(to);
  const n = to.length >> 3;
  for (let i = 0; i < n; i++) {
    const weight = (i + 0.5) / n;
    const old = from ? from.readInt16LE(2 * i) : 0;
    out.writeInt16LE(
      Math.round(old + (to.readInt16LE(2 * i) - old) * weight),
      2 * i,
    );
  }
  return out;
}

function fadeOut(pcm) {
  const out = Buffer.allocUnsafe(pcm.length);
  const n = pcm.length / 2;
  for (let i = 0; i < n; i++) {
    out.writeInt16LE(
      Math.round(pcm.readInt16LE(2 * i) * (1 - (i + 1) / n)),
      2 * i,
    );
  }
  return out;
}

class Mixer {
  static capacityMs = MAX_FRAMES * 20;

  constructor(frameBytes, dsp) {
    this.frameBytes = frameBytes;
    this.dsp = dsp;
    this.inputs = new Map();
    this.sum = new Float32Array(frameBytes / 2);
    this.pending = null;
    this.dropped = 0;
    this.concealed = 0;
    this.trimmed = 0;
    // Optional source of replacement audio for a voice that ran dry.
    this.conceal = null;
    // The current peak gain, shared with the native mixer.
    this.limiter = new Float64Array([1]);
    this.curve = new Float64Array(STEPS + 1);
    this.expired = 0;
    this.highWater = 0;
    this.stereo = false;
    this.right = null;
  }

  // Keep the seat for the lifetime of the input, including pauses and mutes.
  // Opus and the jitter queue remain mono. Only the output is interleaved.
  addStereo(input, pcm, first) {
    if (input.seat === undefined) {
      const taken = new Set(Array.from(this.inputs.values(), (v) => v.seat));
      input.seat = seats.find((p) => !taken.has(p)) ?? 0;
    }
    const pan = this.position(input);
    const angle = ((1 + pan) * Math.PI) / 4;
    // Move level and position together over the frame to avoid clicks.
    const l = input.gain * (pan ? Math.SQRT2 * Math.cos(angle) : 1);
    const r = input.gain * (pan ? Math.SQRT2 * Math.sin(angle) : 1);
    const n = this.sum.length;
    let left = input.left ?? l;
    let right = input.right ?? r;
    const dl = (l - left) / n,
      dr = (r - right) / n;
    const peakGain = Math.max(left, right, l, r);
    input.left = l;
    input.right = r;
    if (first) {
      this.right ||= new Float32Array(n);
      this.sum.fill(0);
      this.right.fill(0);
    }
    if (IS_LE && (pcm.byteOffset & 1) === 0) {
      const view = new Int16Array(pcm.buffer, pcm.byteOffset, n);
      for (let i = 0; i < n; i++) {
        const sample = view[i];
        this.sum[i] += sample * (left += dl);
        this.right[i] += sample * (right += dr);
      }
    } else {
      for (let i = 0; i < n; i++) {
        const sample = pcm.readInt16LE(2 * i);
        this.sum[i] += sample * (left += dl);
        this.right[i] += sample * (right += dr);
      }
    }
    return peakGain;
  }

  input(id) {
    let input = this.inputs.get(id);
    if (!input) {
      input = { queue: [], gain: 1, extra: 0, concealed: 0, loud: 0 };
      this.stop(input);
      this.inputs.set(id, input);
    }
    return input;
  }

  // The voice is no longer playing. Its next frame starts a new burst, which
  // still rises from silence if the previous one was faded out.
  stop(input) {
    input.readyAt = null;
    input.concealed = 0;
    if (input.bridge) input.bridge = undefined;
    input.left = input.right = undefined;
    this.watch(input);
  }

  watch(input) {
    input.reads = 0;
    input.spare = MAX_FRAMES;
    input.trim = 0;
  }

  // Remove the oldest frame. The first one removed still follows on from what
  // was last played, so keep it to blend into the frame that replaces it.
  skip(input) {
    const { pcm } = input.queue.shift();
    if (input.readyAt === 0 && input.bridge === undefined) input.bridge = pcm;
  }

  expire(input, now) {
    const { queue } = input;
    while (queue.length && now - queue[0].at > Mixer.capacityMs + 20) {
      queue.shift();
      this.expired++;
      this.dropped++;
      // Do not blend stale speech into a new burst or synthesize more of it.
      input.bridge = null;
      if (!queue.length) this.stop(input);
    }
  }

  // How many lost frames still need replacement audio in the queue.
  owed(id, missing) {
    const input = this.inputs.get(id);
    if (!missing || !input?.gain) return 0;
    const covered = Math.min(missing, input.concealed);
    input.concealed -= covered;
    return missing - covered;
  }

  // Consume one playout-concealed slot so a late repair refreshes Opus state
  // without replaying the same 20 ms or inflating playout delay.
  consumeConcealed(id) {
    const input = this.inputs.get(id);
    if (!input || !input.concealed) return false;
    input.concealed--;
    return true;
  }

  push(id, pcm, now, target = 0, filler = false, rms) {
    if (pcm.length !== this.frameBytes) return false;
    const input = this.input(id);
    if (!input.gain) return false;
    this.expire(input, now);
    // Keep synthetic concealment from displacing queued speech and leave room
    // for the real decoded frame that immediately follows it.
    if (filler && input.queue.length >= MAX_FRAMES - 1) return false;
    // The frame was late rather than lost. Start later bursts with more margin.
    if (input.concealed && input.readyAt === 0) {
      input.extra = Math.min(40, input.extra + 20);
      input.steady = 0;
      this.watch(input);
    }
    input.concealed = 0;
    input.target = Math.min(80, Math.max(0, target) + input.extra);
    // Prime each new burst independently. Never stretch a playing voice.
    if (input.readyAt === null) {
      input.delay = input.target;
      input.readyAt = now + input.delay;
    }
    if (input.queue.length === MAX_FRAMES) {
      this.skip(input);
      this.dropped++;
    }
    input.queue.push({ pcm, at: now, filler, rms });
    this.highWater = Math.max(this.highWater, input.queue.length);
    return true;
  }

  volume(id, gain) {
    if (!Number.isFinite(gain) || gain < 0 || gain > 2) {
      throw new RangeError("Invalid gain");
    }
    const input = this.input(id);
    input.gain = gain;
    if (!gain) {
      input.queue.length = 0;
      this.stop(input);
    }
  }

  position(input) {
    return input?.pan ?? (this.inputs.size === 1 ? 0 : (input?.seat ?? 0));
  }

  pan(id, value) {
    if (
      value !== undefined &&
      (!Number.isFinite(value) || Math.abs(value) > 1)
    ) {
      throw new RangeError("Invalid pan");
    }
    if (!this.inputs.has(id)) this.volume(id, 1);
    this.inputs.get(id).pan = value;
  }

  flush() {
    this.pending = null;
    for (const input of this.inputs.values()) {
      input.queue.length = 0;
      this.stop(input);
    }
  }

  // Every late packet adds delay. Take it back one frame at a time, in a quiet
  // spot when there is one, once the queue has stayed deeper than it needs to.
  trimDelay(id, input) {
    const { queue } = input;
    const head = queue[0];
    const level = head.rms ?? loudness(head.pcm);
    input.loud = Math.max(level, input.loud * 0.995);
    // Under imminent overflow pressure, crossfade-trim instead of hard-dropping.
    if (queue.length >= MAX_FRAMES - 1) {
      input.trim = Math.max(input.trim, TRIM_PATIENCE);
    }
    if (
      input.trim &&
      queue.length > 1 &&
      (level <= input.loud * 0.2 || ++input.trim > TRIM_PATIENCE)
    ) {
      this.onDequeue?.(id, head, true);
      this.skip(input);
      this.trimmed++;
      this.watch(input);
    }
    input.spare = Math.min(input.spare, queue.length - 1);
    if (++input.reads >= TRIM_WINDOW) {
      const needed = Math.min(
        MAX_FRAMES - 3,
        Math.max(1, Math.ceil(input.target / 20)),
      );
      input.trim ||= Number(input.spare > needed);
      input.reads = 0;
      input.spare = MAX_FRAMES;
    }
    // Ten seconds without a late packet. Give up part of the added margin.
    if (input.extra && ++input.steady >= 500) {
      input.extra -= 20;
      input.steady = 0;
    }
  }

  // The next frame of a playing voice, or replacement audio if it ran dry.
  take(id, input) {
    let pcm;
    let ended = false;
    if (input.queue.length) {
      this.trimDelay(id, input);
      const frame = input.queue.shift();
      this.onDequeue?.(id, frame, false);
      pcm = frame.pcm;
      input.filler = frame.filler;
    } else {
      pcm = this.conceal?.(id);
      if (!pcm) return null;
      this.concealed++;
      input.filler = true;
      ended = ++input.concealed === MAX_CONCEALED;
      if (ended) pcm = fadeOut(pcm);
    }
    if (input.bridge !== undefined) pcm = crossfade(input.bridge, pcm);
    // After the fade the next burst rises from silence.
    input.bridge = ended ? null : undefined;
    return pcm;
  }

  // Plan one gain curve for all channels. Turning the whole mix down around a
  // peak keeps overlapping voices clear. Clipping single samples would add
  // harmonics on top of them.
  limit(channels) {
    const { curve } = this;
    const n = this.sum.length;
    const needs = [];
    for (let k = 0; k < STEPS; k++) {
      const end = Math.floor(((k + 1) * n) / STEPS);
      let peak = 0;
      for (const sum of channels) {
        for (let i = Math.floor((k * n) / STEPS); i < end; i++) {
          peak = Math.max(peak, Math.abs(sum[i]));
        }
      }
      needs.push(peak > CEILING ? CEILING / peak : 1);
    }
    curve[0] = this.limiter[0];
    for (let k = 0; k < STEPS; k++) {
      curve[k + 1] = Math.min(
        curve[k] + (1 - curve[k]) * RELEASE,
        needs[k],
        k + 1 < STEPS ? needs[k + 1] : 1,
      );
    }
    this.limiter[0] = curve[STEPS] > 0.999 ? 1 : curve[STEPS];
    if (curve.every((gain) => gain === 1)) return;
    for (const sum of channels) {
      for (let k = 0; k < STEPS; k++) {
        const start = Math.floor((k * n) / STEPS);
        const end = Math.floor(((k + 1) * n) / STEPS);
        const step = (curve[k + 1] - curve[k]) / (end - start);
        let gain = curve[k];
        for (let i = start; i < end; i++) sum[i] *= gain += step;
      }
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
    let stereoPeakGain = 1;
    let count = 0;
    this.waiting = false;
    for (const [id, input] of this.inputs) {
      const { queue, gain } = input;
      this.expire(input, now);
      if (!queue.length && (!consume || input.readyAt !== 0)) {
        if (input.readyAt !== null) this.stop(input);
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
      const pcm = input.concealed < MAX_CONCEALED ? this.take(id, input) : null;
      if (!pcm) {
        this.stop(input);
        continue;
      }
      count++;
      const ended = input.concealed >= MAX_CONCEALED;
      if (this.stereo) {
        const g = this.addStereo(input, pcm, count === 1);
        if (count === 1) stereoPeakGain = g;
        if (!input.filler) {
          this.onMixedFrame?.(id, pcm, this.position(input));
        }
        if (ended) this.stop(input);
        continue;
      }
      if (count === 1) {
        first = pcm;
        firstGain = gain;
      } else {
        if (this.dsp) {
          if (count === 2) pairs = [first, firstGain];
          pairs.push(pcm, gain);
          if (ended) this.stop(input);
          continue;
        }
        if (count === 2) this.accumulate(first, firstGain, true);
        this.accumulate(pcm, gain, false);
      }
      if (ended) this.stop(input);
    }
    if (!count) {
      this.limiter[0] = 1;
      return null;
    }
    if (this.stereo) {
      const limited = count > 1 || stereoPeakGain > 1 || this.limiter[0] < 1;
      if (limited) this.limit([this.sum, this.right]);
      const out = Buffer.allocUnsafe(this.frameBytes * 2);
      const n = this.sum.length;
      if (IS_LE && (out.byteOffset & 1) === 0) {
        const view = new Int16Array(out.buffer, out.byteOffset, n * 2);
        if (limited) {
          for (let i = 0; i < n; i++) {
            view[2 * i] = clip(this.sum[i]);
            view[2 * i + 1] = clip(this.right[i]);
          }
        } else {
          for (let i = 0; i < n; i++) {
            view[2 * i] = Math.round(this.sum[i]);
            view[2 * i + 1] = Math.round(this.right[i]);
          }
        }
      } else {
        for (let i = 0; i < n; i++) {
          out.writeInt16LE(
            limited ? clip(this.sum[i]) : Math.round(this.sum[i]),
            4 * i,
          );
          out.writeInt16LE(
            limited ? clip(this.right[i]) : Math.round(this.right[i]),
            4 * i + 2,
          );
        }
      }
      return out;
    }
    const limited = count > 1 || firstGain > 1 || this.limiter[0] < 1;
    if (!limited && firstGain === 1) return first;
    if (this.dsp) {
      return this.dsp.mix(pairs || [first, firstGain], this.limiter);
    }
    if (count === 1) this.accumulate(first, firstGain, true);
    const out = Buffer.allocUnsafe(this.frameBytes);
    if (limited) this.limit([this.sum]);
    if (IS_LE && (out.byteOffset & 1) === 0) {
      const view = new Int16Array(out.buffer, out.byteOffset, this.sum.length);
      for (let i = 0; i < this.sum.length; i++) {
        view[i] = limited ? clip(this.sum[i]) : Math.round(this.sum[i]);
      }
    } else {
      for (let i = 0; i < this.sum.length; i++) {
        const value = limited ? clip(this.sum[i]) : Math.round(this.sum[i]);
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
