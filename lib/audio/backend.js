"use strict";

function portAudio(driver) {
  return {
    name: "portaudio",
    devices: () => driver.getDevices(),
    open(direction, { deviceId, channels, sampleRate, frameBytes }) {
      const input = direction === "input";
      return new driver.AudioIO({
        [input ? "inOptions" : "outOptions"]: {
          highwaterMark: frameBytes * (input ? 1 : 2),
          channelCount: channels,
          sampleFormat: driver.SampleFormat16Bit,
          sampleRate,
          deviceId,
          closeOnError: false,
        },
      });
    },
  };
}

function getBackend(name = process.env.PARON_AUDIO_BACKEND || "portaudio") {
  if (name === "miniaudio") return require("./miniaudio").load();
  if (name !== "portaudio") throw new Error("Unknown audio backend: " + name);
  return portAudio(require("naudiodon"));
}
module.exports = { getBackend, portAudio };
