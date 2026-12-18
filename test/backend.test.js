const { test } = require("brittle");
const { EventEmitter } = require("events");
const fs = require("fs");
const path = require("path");
const os = require("os");
const { Session } = require("../tui/session");
const { store, resolve } = require("../lib/audio/devices");
const { portAudio } = require("../lib/audio/backend");
const MicTest = require("../scripts/mic-test");

function endpoints() {
  const input = {
    id: 1,
    name: "Input",
    hostAPIName: "Test",
    maxInputChannels: 1,
  };
  const output = {
    id: 0,
    name: "Output",
    hostAPIName: "Test",
    maxOutputChannels: 2,
  };
  return { input, output };
}
test("saved routes follow device names and reject ambiguous or missing matches", (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "paron-audio-"));
  const file = path.join(dir, "audio.json");
  const prefs = store(file);
  const { input, output } = endpoints();
  t.is(prefs.read(), null);
  prefs.save(input, output);
  const saved = store(file).read();
  t.absent(saved.input.id);
  t.alike(resolve([output, { ...input, id: 9 }], saved), [9, 0]);
  t.exception(() => resolve([output], saved));
  t.exception(() => resolve([input, { ...input, id: 2 }, output], saved));
  t.exception(() =>
    resolve([{ ...input, hostAPIName: "Different" }, output], saved),
  );
  fs.unlinkSync(file);
  fs.rmdirSync(dir);
});
test("PortAudio adapter maps 20ms input and 40ms output to correct device ids", (t) => {
  const backend = portAudio({
    AudioIO: class {
      constructor(opts) {
        Object.assign(this, opts);
      }
    },
    SampleFormat16Bit: 8,
  });
  const cfg = { deviceId: 0, frameBytes: 1920, channels: 1, sampleRate: 48000 };
  t.is(backend.open("output", cfg).outOptions.deviceId, 0);
  t.is(backend.open("input", cfg).inOptions.highwaterMark, 1920);
  t.is(backend.open("output", cfg).outOptions.highwaterMark, 3840);
  t.is(backend.open("output", cfg).outOptions.maxQueue, 1);
});
test("device clock keeps silence flowing and survives a delayed write without losing speech", (t) => {
  const Audio = require("../lib/audio");
  let now = 0,
    accept;
  const writes = [];
  const backend = portAudio({
    AudioIO: class extends EventEmitter {
      start() {}
      quit() {}
      write(pcm, cb) {
        writes.push(pcm[0]);
        accept = cb;
        return false;
      }
    },
  });
  const audio = new Audio({
    backend,
    preferences: null,
    clock: { now: () => now },
  });
  t.ok(audio.start());
  for (let i = 1; i <= 5; i++) {
    audio.receivePCM("a", Buffer.alloc(1920, i), 20);
    now += 20;
    if (i !== 2) accept();
  }
  t.is(audio.timer, null);
  now += 20;
  accept();
  now += 20;
  accept();
  t.is(audio.getStats().queueDrops, 0);
  audio.stop();
  accept();
  t.alike(writes, [0, 1, 2, 3, 4, 5, 0]);
});
test("a failed device change reopens previous audio muted without leaving the room", async (t) => {
  const { input, output } = endpoints();
  const extra = { ...input, name: "Other", id: 2 };
  const opened = [];
  const backend = {
    devices: () => [input, output, extra],
    open(direction, opts) {
      opened.push(opts.deviceId);
      if (opts.deviceId === 2) throw new Error("Cannot open device");
      return Object.assign(new EventEmitter(), { start() {}, quit() {} });
    },
  };
  const s = new Session(false, backend);
  const room = (s.room = {
    setMute(muted) {
      this.isMuted = muted;
    },
    leave() {},
  });
  t.ok(s.openAudio({ input, output }));

  let error;
  try {
    await s.switchDevices({ input: extra, output });
  } catch (err) {
    error = err;
  }
  t.ok(error);
  t.is(s.room, room);
  t.ok(s.room.isMuted);
  t.is(s.mic, "Muted");
  t.ok(s.audio.running);
  t.alike(opened, [1, 0, 2, 1, 0]);
  await s.close();
});
test("device picker saves only on explicit request and restores selections", async (t) => {
  const { input, output } = endpoints();
  const Engine = { getDevices: () => [input, output] };
  let value;
  const options = {
    store: {
      read: () => value,
      save: (i, o) => {
        value = { input: i, output: o };
      },
    },
  };
  const create = () =>
    new MicTest(
      () => {},
      () => {},
      Engine,
      options,
    );
  const picker = create();
  for (const k of ["return", "return", "return", "return"]) picker.key(k);
  t.absent(value);
  await picker.key("t");
  t.alike(create().selected, [input, output]);
});
test("raw test routes unchanged PCM without entering the encoder", async (t) => {
  const Audio = require("../lib/audio");
  const backend = {
    open() {
      return Object.assign(new EventEmitter(), { start() {}, quit() {} });
    },
  };
  const audio = new Audio({ backend, preferences: null, rawCapture: true });
  const pcm = Buffer.alloc(1920, 12);
  let result;
  audio.on("pcm", (data) => {
    result = data;
  });
  audio.codec.encodeChunks = () => {
    throw new Error("Unexpected encode");
  };
  t.ok(audio.start());
  audio.ai.emit("data", pcm);
  t.is(result, pcm);
  await audio.close();
});
test("changing devices preserves the room, mutes capture and restores local volume", async (t) => {
  const { input, output } = endpoints();
  const next = { ...input, id: 12, name: "New input" };
  const backend = {
    devices: () => [input, next, output],
    open() {
      return Object.assign(new EventEmitter(), { start() {}, quit() {} });
    },
  };
  const session = new Session(false, backend);
  const room = (session.room = {
    setMute(value) {
      this.isMuted = value;
    },
    leave() {},
  });
  session.volumes.set("other", 70);
  t.ok(session.openAudio({ input, output }));
  const old = session.audio;
  await session.switchDevices({ input: next, output });
  t.absent(old.running);
  t.is(session.room, room);
  t.is(session.audio.inputDeviceId, 12);
  t.ok(session.audio.isMuted);
  t.is(session.audio.mixer.inputs.get("other").gain, 0.7);
  await session.close();
});
