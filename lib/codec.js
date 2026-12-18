"use strict";

const os = require("os");
const Opus = require("./opus");

const IS_LE = os.endianness() === "LE";

class OpusCodec {
  constructor(options = {}) {
    this.sampleRate = options.sampleRate || 48000;
    this.channels = options.channels || 1;
    // 20ms frame at sampleRate (e.g. 48000 * 0.02 = 960 samples)
    this.frameSize = (this.sampleRate * 20) / 1000;
    this.frameBytes = this.frameSize * this.channels * 2; // 16-bit (2 bytes per sample)

    this.encoder = new Opus(this.sampleRate, this.channels);
    this.encoder.setBitrate(options.bitrate ?? 48000);
    this.lookback = [
      Buffer.alloc(this.frameBytes),
      Buffer.alloc(this.frameBytes),
    ];
    this.discardPending();

    this._pcmBuffer = Buffer.allocUnsafe(this.frameBytes);
    if (options.dsp) this.useDSP(options.dsp);
  }

  useDSP(dsp) {
    if (this.sampleRate !== 48000 || this.channels !== 1) {
      throw new Error("Native DSP requires 48 kHz mono");
    }
    this.gate = dsp.newGate();
    this.dsp = dsp;
    this.discardPending();
  }

  /**
   * Push arbitrary sized PCM chunk into encoder accumulator.
   * Extracts exact 20ms frames and checks VAD on each full frame.
   * Keep two quiet frames for the start of the next utterance.
   */
  encodeChunks(chunk, vadThreshold = 0) {
    if (!chunk || chunk.length === 0) return [];

    const frames = [];
    let offset = 0;
    if (this._pcmLength) {
      offset = Math.min(this.frameBytes - this._pcmLength, chunk.length);
      chunk.copy(this._pcmBuffer, this._pcmLength, 0, offset);
      this._pcmLength += offset;
      if (this._pcmLength < this.frameBytes) return frames;
      this._pcmLength = 0;
      this.encodeFrame(this._pcmBuffer, vadThreshold, frames);
    }
    // Aligned driver reads go straight to the gate. Only copy a partial tail.
    while (offset + this.frameBytes <= chunk.length) {
      const pcm =
        chunk.length === this.frameBytes
          ? chunk
          : chunk.subarray(offset, offset + this.frameBytes);
      this.encodeFrame(pcm, vadThreshold, frames);
      offset += this.frameBytes;
    }
    if (offset < chunk.length) {
      this._pcmLength = chunk.copy(this._pcmBuffer, 0, offset);
    }
    return frames;
  }

  encodeFrame(pcmFrame, vadThreshold, frames) {
    if (this.dsp) {
      const ready = this.dsp.detect(this.gate, pcmFrame, vadThreshold);
      if (ready) {
        for (let i = 0; i < ready.length; i += 2) {
          frames.push({
            buffer: this.encoder.encode(ready[i]),
            rms: ready[i + 1],
          });
        }
      }
      return;
    }
    const rms = OpusCodec.calculateRMS(pcmFrame);
    if (vadThreshold > 0) {
      const threshold = this.hold ? vadThreshold * 0.7 : vadThreshold;
      if (rms >= threshold) {
        this.hold = 10;
      } else if (this.hold) {
        this.hold--;
      } else {
        pcmFrame.copy(this.lookback[this.next]);
        this.next = (this.next + 1) % 2;
        this.pending = Math.min(2, this.pending + 1);
        return;
      }
      while (this.pending) {
        const previous = this.lookback[(this.next + 2 - this.pending) % 2];
        frames.push({
          buffer: this.encoder.encode(previous),
          rms: OpusCodec.calculateRMS(previous),
        });
        this.pending--;
      }
    } else {
      this.hold = this.pending = 0;
    }

    const opusBuffer = this.encoder.encode(pcmFrame);
    frames.push({ buffer: opusBuffer, rms });
  }

  discardPending() {
    if (this.dsp) this.dsp.detect(this.gate);
    this._pcmLength = 0;
    this.hold = this.pending = this.next = 0;
  }

  static calculateRMS(buffer) {
    if (!buffer || buffer.length < 2) return 0;
    let sum = 0;
    const samples = buffer.length >>> 1;

    if (IS_LE && (buffer.byteOffset & 1) === 0) {
      const view = new Int16Array(buffer.buffer, buffer.byteOffset, samples);
      for (let i = 0; i < samples; i++) {
        const val = view[i];
        sum += val * val;
      }
    } else {
      for (let i = 0; i < samples * 2; i += 2) {
        const val = buffer.readInt16LE(i);
        sum += val * val;
      }
    }

    return Math.sqrt(sum / samples);
  }

  destroy() {
    if (this.encoder) {
      try {
        this.encoder.destroy();
      } catch (err) {}
      this.encoder = null;
    }
  }

  /**
   * Factory for creating a decoder instance for an individual peer.
   */
  static createDecoder(options = {}) {
    const sampleRate = options.sampleRate || 48000;
    const channels = options.channels || 1;
    return new Opus(sampleRate, channels);
  }
}

module.exports = OpusCodec;
