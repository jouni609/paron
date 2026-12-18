"use strict";

function portAudio(driver) {
  return {
    name: "portaudio",
    deviceClock: true,
    devices: () => driver.getDevices(),
    open(direction, { deviceId, channels, sampleRate, frameBytes }) {
      const input = direction === "input";
      return new driver.AudioIO({
        [input ? "inOptions" : "outOptions"]: {
          highwaterMark: frameBytes * (input ? 1 : 2),
          // A write completes when it enters the native queue. Limit the
          // lookahead to one queued frame plus one pending write.
          maxQueue: input ? 8 : 1,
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
