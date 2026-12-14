module.exports = function () {
  const assert = require("node:assert/strict");
  const App = require("./app");
  const { render } = require("./view");
  const app = new App(
    { setup: true },
    () => {},
    () => {},
    () => {},
  );
  assert(render(app, 80, 24, 1).join("").includes("Welcome"));
  assert.equal(require("../lib/room").deriveTopic("test").topic.length, 32);
  assert.equal(typeof require("naudiodon").AudioIO, "function");
  assert.equal(
    typeof require("../out/keys/paron_keys.node").buttons,
    "function",
  );
  const dsp = require("../out/audio-dsp/paron_dsp.node");
  const Codec = require("../lib/codec");
  const codec = new Codec({ dsp }),
    decoder = Codec.createDecoder();
  const pcm = decoder.decode(codec.encodeChunks(Buffer.alloc(1920))[0].buffer);
  assert.equal(pcm.length, 1920);
  const mixer = new (require("../lib/mixer"))(1920, dsp);
  mixer.push("a", pcm, 0);
  mixer.push("b", pcm, 0);
  assert.equal(mixer.read(0).length, 1920);
  decoder.destroy();
  codec.destroy();
  console.log("Paron OK", process.version);
};
