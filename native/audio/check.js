"use strict";
const assert = require("node:assert/strict");
const path = require("node:path");
const Audio = require("../../lib/audio");
const { adapter } = require("../../lib/audio/miniaudio");
const binding = require(
  path.resolve(process.argv[2] || "out/audio-test/paron_test.node"),
);

async function main() {
  const backend = adapter(binding);
  const [input, output] = backend.devices();
  assert.equal(input.name, "Test capture");
  assert.equal(output.name, "Test playback");
  const handle = binding.open(true, input.name);
  const frame = Buffer.alloc(1920);
  for (let i = 0; i < 100; i++) {
    assert(binding.operate(handle, true, frame));
    for (let j = 0; j < 960; j++) {
      assert.equal(frame.readInt16LE(j * 2), j - 480);
    }
  }
  assert.throws(() => binding.operate(handle, true, Buffer.alloc(1919)));
  binding.operate(handle);
  assert.throws(() => binding.operate(handle, true, frame));
  const audio = new Audio({
    backend,
    preferences: { input, output },
    vadThreshold: 0,
  });
  let sent = 0,
    played = 0;
  try {
    await new Promise((resolve, reject) => {
      const timeout = setTimeout(
        () => reject(new Error("Native playback timeout")),
        2000,
      );
      audio.on("error", reject);
      audio.on("opus", (p) => {
        audio.receiveOpus("test", p);
        if (++sent === 4) audio.setMute(true);
      });
      assert(audio.start());
      const write = audio.ao.write;
      audio.ao.write = (pcm) => {
        const accepted = write(pcm);
        if (++played === 4) {
          clearTimeout(timeout);
          resolve();
        }
        return accepted;
      };
    });
  } finally {
    await audio.close();
  }
  assert.equal(sent, 4);
  console.log(
    "Node-API test passed: 100 PCM frames, four Opus round trips, clean shutdown.",
  );
}
main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
