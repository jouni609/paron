"use strict";

// OpusScript 0.1.1 uses byte pointers as Uint16Array indices in its JS
// wrapper. A PCM write can land in another stream's allocation. Use the
// same WASM codec with explicit byte offsets and correctly sized views.
const createModule = require("opusscript/build/opusscript_native_wasm.js");
const {
  Application,
  VALID_SAMPLING_RATES,
  MAX_PACKET_SIZE,
} = require("opusscript");
const MAX_PACKET = 1275;
const SET_BITRATE = 4002;
let wasm;

function check(result) {
  if (result < 0) throw new Error("Opus error " + result);
  return result;
}

class Opus {
  constructor(rate, channels) {
    if (!VALID_SAMPLING_RATES.includes(rate) || ![1, 2].includes(channels)) {
      throw new RangeError("Invalid Opus format");
    }
    wasm ||= createModule();
    this.channels = channels;
    this.samples = rate / 50;
    this.handler = new wasm.OpusScriptHandler(
      rate,
      channels,
      Application.RESTRICTED_LOWDELAY,
    );
    // The binding stores each PCM byte in one uint16 slot. Allow the
    // decoder's full 120 ms even though Paron accepts only 20 ms frames.
    const slots = 5760 * channels * 2;
    this.slots = slots;
    this.ptr = wasm._malloc(slots * 2 + MAX_PACKET_SIZE);
    if (!this.ptr) {
      wasm.OpusScriptHandler.destroy_handler(this.handler);
      throw new Error("Could not allocate Opus buffers");
    }
    this.packet = this.ptr + slots * 2;
  }

  // All instances share one heap. Growing it detaches every earlier view,
  // so build this one from the current buffer on each use.
  pcm() {
    return new Uint16Array(wasm.HEAPU8.buffer, this.ptr, this.slots);
  }

  setBitrate(rate) {
    if (!this.handler) return;
    check(this.handler._encoder_ctl(SET_BITRATE, rate));
  }

  encode(buffer) {
    if (!this.handler) return null;
    if (buffer.length !== this.samples * this.channels * 2) {
      throw new RangeError("Expected 20 ms of PCM");
    }
    this.pcm().set(buffer);
    const size = check(
      this.handler._encode(this.ptr, buffer.length, this.packet, this.samples),
    );
    return Buffer.from(wasm.HEAPU8.subarray(this.packet, this.packet + size));
  }

  decode(packet) {
    if (!this.handler || !packet?.length || packet.length > MAX_PACKET) {
      return null;
    }
    wasm.HEAPU8.set(packet, this.packet);
    const samples = check(
      this.handler._decode(this.packet, packet.length, this.ptr),
    );
    if (samples !== this.samples) return null;
    return Buffer.from(this.pcm().subarray(0, samples * this.channels * 2));
  }

  destroy() {
    if (!this.handler) return;
    wasm.OpusScriptHandler.destroy_handler(this.handler);
    wasm._free(this.ptr);
    this.handler = null;
  }
}

module.exports = Opus;
