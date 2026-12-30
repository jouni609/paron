"use strict";

function portAudio(driver) {
  return {
    name: "portaudio",
    stereo: true,
    deviceClock: true,
    playbackParts: 2,
    devices: () => driver.getDevices(),
    hostAPIs: () => driver.getHostAPIs?.(),
    open(direction, { deviceId, channels, sampleRate, frameBytes }) {
      const input = direction === "input";
      return new driver.AudioIO({
        [input ? "inOptions" : "outOptions"]: {
          highwaterMark: frameBytes,
          framesPerBuffer: sampleRate / 100,
          // A write completes when it enters the native queue. Limit the
          // lookahead to one queued 10 ms block plus one pending write.
          maxQueue: input ? 4 : 1,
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
