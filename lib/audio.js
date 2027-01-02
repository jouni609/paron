"use strict";

const { EventEmitter } = require("events");
const OpusCodec = require("./codec.js");
const Mixer = require("./mixer.js");
const { performance } = require("perf_hooks");
const path = require("path");

const { getBackend } = require("./audio/backend");
const devices = require("./audio/devices");

// Local playback only. Frequencies in Hz at the 48 kHz mixer rate.
const cues = new Map([
  ["join", 920],
  ["leave", 330],
  ["micOn", 740],
  ["micOff", 440],
  ["deafOn", 240],
  ["deafOff", 590],
  ["alert", 1100],
]);

function loadNativeDSP() {
  const mode = process.env.PARON_NATIVE_DSP;
  if (mode === "0") return null;
  const target = path.join(__dirname, "../out/audio-dsp/paron_dsp.node");
  try {
    return require(target);
  } catch (err) {
    if (mode === "1") throw err;
    return null;
  }
}

class ParonAudio extends EventEmitter {
  constructor(options = {}) {
    super();

    this.backend = options.backend;
    this.dsp = options.dsp;
    this.rawCapture = !!options.rawCapture;
    this.preferences = options.preferences;
    this.sampleRate = options.sampleRate || 48000;
    this.channels = options.channels || 1;
    this.stereo = options.stereo === true && this.channels === 1;
    this.inputDeviceId =
      options.inputDeviceId !== undefined ? options.inputDeviceId : -1;
    this.outputDeviceId =
      options.outputDeviceId !== undefined ? options.outputDeviceId : -1;

    // Voice Activity Detection threshold (RMS energy). 0 = send all
    this.vadThreshold =
      options.vadThreshold !== undefined ? options.vadThreshold : 150;

    this.isMuted = !!options.isMuted;
    this.running = false;

    this.ai = null;
    this.ao = null;

    // Opus encoder for microphone
    this.codec = new OpusCodec({
      sampleRate: this.sampleRate,
      channels: this.channels,
      bitrate: options.bitrate,
    });
    this.mixer = new Mixer(this.codec.frameBytes);
    this.mixer.conceal = (peerId) => this.conceal(peerId);
    this.clock = options.clock || performance;
    this.timer = null;
    this.blocked = false;
    this.outputError = null;
    this.skippedFrames = 0;
    this.invalidPackets = 0;
    this.onDrain = () => {
      this.blocked = false;
    };

    // Decoders for remote peers: peerId -> { decoder }
    this.peers = new Map();
  }

  static getHostAPIs() {
    try {
      return getBackend().hostAPIs?.();
    } catch {
      return null;
    }
  }

  static getDevices() {
    try {
      return getBackend().devices();
    } catch (err) {
      return [];
    }
  }

  /**
   * Register a remote peer with an Opus decoder.
   */
  addPeer(peerId) {
    if (this.peers.has(peerId)) return;
    const decoder = OpusCodec.createDecoder({
      sampleRate: this.sampleRate,
      channels: this.channels,
    });
    this.peers.set(peerId, { decoder });
  }

  /**
   * Remove a remote peer and release resources.
   */
  removePeer(peerId) {
    const peer = this.peers.get(peerId);
    if (peer && peer.decoder) {
      peer.decoder.destroy();
    }
    this.peers.delete(peerId);
    this.mixer.inputs.delete(peerId);
  }

  // The decoder's estimate of a frame that is lost or late.
  conceal(peerId) {
    try {
      return this.peers.get(peerId)?.decoder.conceal() ?? null;
    } catch {
      return null;
    }
  }

  /**
   * Receive Opus packet from remote peer, decode, and play to speakers.
   * Missing counts the frames lost immediately before this one.
   */
  receiveOpus(peerId, opusPacket, target, missing = 0, recovered = false) {
    if (!this.running || !this.ao) return;

    let peer = this.peers.get(peerId);
    if (!peer) {
      this.addPeer(peerId);
      peer = this.peers.get(peerId);
    }

    // Fill the hole in decoding order, so timing and decoder state both hold.
    // Playback may already have covered some of it when the queue ran dry.
    for (let n = this.mixer.owed(peerId, missing); n > 0; n--) {
      const filler = this.conceal(peerId);
      if (!filler) break;
      if (this.mixer.push(peerId, filler, this.clock.now(), target, true)) {
        this.mixer.concealed++;
      }
    }

    let pcm;
    try {
      pcm = peer.decoder.decode(opusPacket);
    } catch {
      this.invalidPackets++;
      return;
    }
    if (!pcm || pcm.length !== this.codec.frameBytes) {
      this.invalidPackets++;
      return;
    }
    // Late repair for an already-concealed slot: Opus state is now refreshed
    // for the next frame, so skip replaying the duplicate audio.
    if (recovered && this.mixer.consumeConcealed(peerId)) return;

    const rms = OpusCodec.calculateRMS(pcm);
    if (this.listenerCount("level")) {
      this.emit("level", peerId, rms);
    }
    this.receivePCM(peerId, pcm, target, rms);
  }

  receivePCM(peerId, pcm, target, rms) {
    if (!this.running || !this.ao) return;
    const now = this.clock.now();
    if (!pcm || !this.mixer.push(peerId, pcm, now, target, false, rms)) return;
    if (!this.backend?.deviceClock && !this.timer) this.schedule(now + 20);
  }

  startPlayback() {
    // naudiodon waits for data even in silence. Feed the next frame when
    // the native queue accepts the previous one, following the DAC clock.
    const output = this.ao;
    const block =
      (this.codec.frameBytes * (this.mixer.stereo ? 2 : 1)) /
      (this.backend.playbackParts || 1);
    const silence = Buffer.alloc(block);
    let writing = false;
    let again = false;
    const next = (error) => {
      if (!this.running || this.ao !== output) return;
      if (error) return this.playbackError(error);
      // A callback may run inside write(). Let the loop below continue
      // instead of nesting another write on the stack.
      again = true;
      if (writing) return;
      writing = true;
      try {
        while (again && this.running && this.ao === output) {
          again = false;
          // Keep Opus and the mixer on 20 ms frames, but only commit a
          // device block at a time. While idle, check for speech every block.
          if (!this.mixer.pending) this.emit("playback-ready");
          if (!this.running) return;
          this.lastPlayback = this.clock.now();
          output.write(
            this.withClick(
              this.mixer.readBlock(this.lastPlayback, block) || silence,
            ),
            next,
          );
        }
      } catch (err) {
        this.emit("error", err);
      } finally {
        writing = false;
      }
    };
    next();
  }

  // A short, local noise burst. Never place notifications on the network
  // or in the peer queues, and never modify a shared silence buffer.
  notify(event) {
    if (!this.running) return;
    if (typeof event === "boolean") event = event ? "join" : "leave";
    const frequency = cues.get(event);
    if (!frequency) return;
    this.click = { step: (2 * Math.PI * frequency) / 48000, remaining: 2400 };
    if (!this.backend?.deviceClock && !this.timer) {
      this.schedule(this.clock.now());
    }
  }

  withClick(pcm) {
    const click = this.click;
    if (!click) return pcm;
    const out = Buffer.from(pcm);
    const stride = this.mixer.stereo ? 4 : 2;
    for (let i = 0; i < out.length && click.remaining; i += stride) {
      const pos = 2400 - click.remaining--;
      const envelope = Math.min(1, pos / 120) * (click.remaining / 2400);
      const sample = Math.round(1600 * envelope * Math.sin(pos * click.step));
      for (let j = i; j < i + stride; j += 2) {
        out.writeInt16LE(
          Math.max(-32768, Math.min(32767, out.readInt16LE(j) + sample)),
          j,
        );
      }
    }
    if (!click.remaining) this.click = null;
    return out;
  }

  // A Writable passes the same failure to the write callback and to its
  // error event. Report it once.
  playbackError(err) {
    if (err === this.outputError) return;
    this.outputError = err;
    this.emit(
      "error",
      new Error(`Speaker playback error: ${err.message || err}`),
    );
  }

  schedule(deadline) {
    this.timer = setTimeout(
      () => this.playbackTick(deadline),
      Math.max(1, Math.ceil(deadline - this.clock.now())),
    );
    this.timer.unref();
  }

  // A run of late callbacks can be a whole FIFO behind while still playing
  // frames. Only restart after a real pause. Bound catch-up to one FIFO.
  static nextDeadline(deadline, now, previous = deadline) {
    if (now - Math.max(previous, deadline) >= Mixer.capacityMs) return now + 20;
    return Math.max(deadline, now - Mixer.capacityMs) + 20;
  }

  playbackTick(deadline) {
    this.timer = null;
    if (!this.running) return;
    const now = this.clock.now();
    const next = ParonAudio.nextDeadline(deadline, now, this.previousTick);
    this.previousTick = now;
    if (this.playFrame(now) && this.running) this.schedule(next);
  }

  playFrame(now) {
    if (this.blocked) {
      // Keep short stalls in the bounded FIFO. Expire old audio even if
      // the driver never drains.
      this.mixer.read(now, false);
      return this.mixer.waiting;
    }
    const pcm = this.mixer.read(now);
    if (!pcm && !this.click) return this.mixer.waiting;
    try {
      if (
        this.ao.write(
          this.withClick(pcm || Buffer.alloc(this.codec.frameBytes)),
        ) === false
      ) {
        this.blocked = true;
        this.ao.once("drain", this.onDrain);
      }
    } catch (err) {
      this.emit("error", err);
      return false;
    }
    return true;
  }

  getStats() {
    let queued = 0;
    for (const input of this.mixer.inputs.values()) {
      queued = Math.max(queued, input.queue.length);
    }
    return {
      backend: this.backend?.name || "offline",
      dsp: this.mixer.stereo
        ? this.mixer.dsp
          ? "JS stereo / C"
          : "JS stereo"
        : this.mixer.dsp
          ? "C"
          : "JS",
      queueMs: queued * 20,
      peakQueueMs: this.mixer.highWater * 20,
      queueDrops: this.mixer.dropped,
      concealed: this.mixer.concealed,
      trimmed: this.mixer.trimmed,
      outputSkips: this.skippedFrames,
      invalidPackets: this.invalidPackets,
    };
  }

  start() {
    if (this.running) return true;
    try {
      const backend = (this.backend ||= getBackend());
      const explicitDsp = this.dsp || backend.dsp;
      const dsp =
        explicitDsp ||
        (process.env.PARON_NATIVE_DSP === "1" ||
        (this.sampleRate === 48000 && this.channels === 1)
          ? loadNativeDSP()
          : null);
      if (dsp) {
        this.codec.useDSP(dsp);
        this.mixer.dsp = dsp;
      }
      let autoDefault = false;
      if (this.inputDeviceId === -1 && this.outputDeviceId === -1) {
        const saved =
          this.preferences === undefined
            ? devices.store().read()
            : this.preferences;
        this.preferences = saved;
        if (saved) {
          [this.inputDeviceId, this.outputDeviceId] = devices.resolve(
            backend.devices(),
            saved,
          );
        } else if (backend.hostAPIs && backend.devices) {
          const apis = backend.hostAPIs();
          if (apis) {
            [this.inputDeviceId, this.outputDeviceId] = devices.defaultPair(
              backend.devices(),
              apis,
            );
            autoDefault =
              this.inputDeviceId !== -1 && this.outputDeviceId !== -1;
          }
        }
      }
      const format = {
        channels: this.channels,
        sampleRate: this.sampleRate,
        frameBytes: this.codec.frameBytes,
      };
      try {
        this.ai = backend.open("input", {
          ...format,
          deviceId: this.inputDeviceId,
        });
      } catch (err) {
        if (!autoDefault) throw err;
        this.inputDeviceId = -1;
        this.ai = backend.open("input", { ...format, deviceId: -1 });
      }
      this.ai.on("data", (rawPcmChunk) => {
        if (!this.running) return;
        this.lastCapture = this.clock.now();
        if (this.listenerCount("level")) {
          this.emit("level", null, OpusCodec.calculateRMS(rawPcmChunk));
        }
        if (this.isMuted) return;
        if (this.rawCapture) {
          this.emit("pcm", rawPcmChunk);
          return;
        }

        // Accumulate chunks into exact 20ms frames and apply VAD per frame
        const frames = this.codec.encodeChunks(rawPcmChunk, this.vadThreshold);
        for (const frame of frames) {
          this.emit("opus", frame.buffer, frame.rms);
        }
      });

      this.ai.on("error", (err) => {
        this.emit("error", new Error(`Microphone error: ${err.message}`));
      });
      this.ai.on("end", () => {
        if (this.running) {
          this.emit("error", new Error("Microphone disconnected"));
        }
      });

      const openOutput = (deviceId) => {
        const output = { ...format, deviceId };
        if (this.stereo && backend.stereo) {
          try {
            const stream = backend.open("output", {
              ...output,
              channels: 2,
              frameBytes: format.frameBytes * 2,
            });
            this.mixer.stereo = true;
            return stream;
          } catch {}
          const stream = backend.open("output", output);
          this.emit("warn", "Stereo unavailable. Using mono playback.");
          return stream;
        }
        return backend.open("output", output);
      };
      try {
        this.ao = openOutput(this.outputDeviceId);
      } catch (err) {
        if (!autoDefault) throw err;
        this.outputDeviceId = -1;
        this.mixer.stereo = false;
        this.ao = openOutput(-1);
      }
      this.ao.on("overflow", () => {
        this.skippedFrames++;
      });
      this.ao.on("error", (err) => this.playbackError(err));

      this.ai.start();
      this.ao.start();
      this.running = true;
      this.lastCapture = this.lastPlayback = this.clock.now();
      if (backend.deviceClock) this.startPlayback();
      if (!this.running) return false;

      this.emit("start");
      return true;
    } catch (err) {
      this.emit(
        "error",
        new Error(`Failed to initialize audio devices: ${err.message}`),
      );
      this.stop();
      return false;
    }
  }

  setVAD(threshold) {
    this.vadThreshold = Math.max(0, Number(threshold) || 0);
    return this.vadThreshold;
  }

  getVAD() {
    return this.vadThreshold;
  }

  setMute(isMuted) {
    this.isMuted = !!isMuted;
    if (this.isMuted) this.codec?.discardPending();
  }
  resetEncoder(bitrate) {
    const codec = new OpusCodec({
      sampleRate: this.sampleRate,
      channels: this.channels,
      bitrate,
    });
    if (this.mixer.dsp) codec.useDSP(this.mixer.dsp);
    this.codec.destroy();
    this.codec = codec;
  }

  async close() {
    this.stop();
    await Promise.all([this.inputClosed, this.outputClosed]);
  }
  stop() {
    // Either device can fail after the other has already been opened.
    if (!this.running && !this.ai && !this.ao && !this.codec) return;
    this.running = false;
    this.click = null;
    this.blocked = false;
    clearTimeout(this.timer);
    this.timer = null;
    this.ao?.removeListener?.("drain", this.onDrain);
    this.mixer.inputs.clear();

    if (this.ai) {
      try {
        this.inputClosed = Promise.resolve(this.ai.quit()).catch(() => {});
      } catch (err) {}
      this.ai = null;
    }

    if (this.ao) {
      try {
        this.outputClosed = Promise.resolve(this.ao.quit()).catch(() => {});
      } catch (err) {}
      this.ao = null;
    }

    if (this.codec) {
      this.codec.destroy();
      this.codec = null;
    }

    for (const [peerId] of this.peers.entries()) {
      this.removePeer(peerId);
    }

    this.emit("stop");
  }
}

module.exports = ParonAudio;
