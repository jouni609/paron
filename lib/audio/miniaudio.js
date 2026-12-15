"use strict";
const { EventEmitter } = require("events");
const path = require("path");

function adapter(binding) {
  let devices = [];
  return {
    name: "miniaudio",
    dsp: binding,
    devices() {
      devices = binding.devices().map(({ input, name }, id) => ({
        id,
        name,
        hostAPIName: "miniaudio",
        maxInputChannels: input ? 1 : 0,
        maxOutputChannels: input ? 0 : 1,
      }));
      return devices;
    },
    open(direction, { sampleRate, channels, deviceId }) {
      if (sampleRate !== 48000 || channels !== 1) {
        throw new Error("Expected mono 48 kHz");
      }
      const input = direction === "input";
      if (!devices.length && deviceId !== -1) this.devices();
      const selected = devices[deviceId];
      if (
        deviceId !== -1 &&
        !selected?.[input ? "maxInputChannels" : "maxOutputChannels"]
      ) {
        throw new Error("Invalid device");
      }
      const stream = new EventEmitter();
      let handle, timer;
      stream.start = () => {
        if (handle) return;
        handle = selected
          ? binding.open(input, selected.name)
          : binding.open(input);
        if (input) {
          const frame = Buffer.alloc(1920);
          // JS pulls complete frames. The native callback never enters JS.
          timer = setInterval(() => {
            for (
              let i = 0;
              i < 8 && handle && binding.operate(handle, true, frame);
              i++
            ) {
              stream.emit("data", Buffer.from(frame));
            }
          }, 10);
          timer.unref();
        }
      };
      stream.write = (pcm) => {
        if (!handle || input) throw new Error("Playback not open");
        // On overflow drop this frame rather than accumulating stale audio.
        if (!binding.operate(handle, false, pcm)) stream.emit("overflow");
        return true;
      };
      stream.quit = () => {
        clearInterval(timer);
        if (handle) binding.operate(handle);
        handle = null;
      };
      return stream;
    },
  };
}
function load() {
  const file =
    process.env.PARON_AUDIO_MODULE ||
    path.join(__dirname, "../../out/audio/paron_audio.node");
  return adapter(require(path.resolve(file)));
}
module.exports = { load, adapter };
