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
test("profiles preview separate device pairs and only T selects a new default", async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "paron-profiles-"));
  t.teardown(() => fs.rmSync(dir, { recursive: true, force: true }));
  const prefs = store(path.join(dir, "audio.json"));
  const { input, output } = endpoints();
  const extra = { ...input, name: "USB", id: 2 };
  prefs.save(input, output);
  const panel = new MicTest(
    () => {},
    () => {},
    { getDevices: () => [input, output, extra] },
    { store: prefs },
  );
  panel.key("p");
  t.is(panel.slot, 1);
  t.absent(panel.selected[0]);
  panel.selected = [extra, output];
  for (const key of ["n", "U", "S", "B", "return"]) panel.key(key);
  await panel.key("t");
  t.is(prefs.read().input.name, "USB");
  panel.key("p");
  panel.key("p");
  t.is(panel.selected[0].name, "Input");
  t.is(prefs.read().slot, 1);
  await panel.key("t");
  t.is(prefs.read().slot, 0);
  t.is(prefs.read().profiles[1].input.name, "USB");
  t.is(prefs.read().profiles[1].name, "USB");
  panel.key("p");
  t.is(panel.profileName, "USB");
});

test("muted level warning never sends audio and device recovery stays muted", async (t) => {
  const { input, output } = endpoints();
  let devices = [input, output];
  const backend = {
    devices: () => devices,
    open: () =>
      Object.assign(new EventEmitter(), {
        start() {},
        quit() {},
        write() {
          return true;
        },
      }),
  };
  const s = new Session(false, backend);
  t.teardown(() => s.close());
  const sent = [];
  s.people = [{ peerId: "self", isSelf: true }, { peerId: "peer" }];
  s.status = "Joined";
  s.started = Date.now() - 65000;
  s.room = {
    peerId: "self",
    isMuted: true,
    setMute(m) {
      this.isMuted = m;
      s.syncCapture();
    },
    broadcastAudio(data) {
      sent.push(data);
    },
    leave() {},
  };
  t.ok(s.openAudio({ input, output }));
  t.is(s.duration, "00:01:05");
  for (let i = 0; i < 4; i++) {
    s.audio.ai.emit("data", Buffer.alloc(1920, 12));
    s.updateMeters();
  }
  t.ok(s.warning);
  t.ok(s.levels.get("self") > 0);
  t.is(sent.length, 0);
  s.mute();
  t.absent(s.warning);
  s.audio.ai.emit("data", Buffer.alloc(1920, 12));
  t.is(sent.length, 1);
  s.audio.receiveOpus("peer", sent[0]);
  s.updateMeters();
  t.ok(s.levels.get("peer") > 0);
  s.setPan("peer", 70);
  const original = s.audio;
  original.ai.emit("error", Error("USB lost"));
  s.retryTimer.ref();
  t.ok(s.room.isMuted);
  t.absent(original.running);
  devices = [{ ...input, id: 12 }, output];
  const signal = AbortSignal.timeout(5000);
  while (!s.audio.running) {
    await require("node:events").once(s, "change", { signal });
  }
  t.is(s.audio.inputDeviceId, 12);
  t.ok(s.audio.isMuted);
  t.is(s.audio.mixer.inputs.get("peer").pan, 0.7);
  t.is(s.mic, "Muted");
  s.audio.ai.emit("data", Buffer.alloc(1920, 12));
  t.is(sent.length, 1);
});

test("PortAudio adapter maps 10ms blocks and 20ms stream watermarks to correct device ids", (t) => {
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
  t.is(backend.open("output", cfg).outOptions.highwaterMark, 1920);
  t.is(backend.open("output", cfg).outOptions.framesPerBuffer, 480);
  t.is(backend.open("input", cfg).inOptions.framesPerBuffer, 480);
  t.is(backend.open("output", cfg).outOptions.maxQueue, 1);
});
test("stereo affects playback only and falls back on a mono output", async (t) => {
  const Audio = require("../lib/audio");
  for (const mono of [true, false]) {
    const channels = [],
      writes = [];
    let accept;
    const backend = portAudio({
      AudioIO: class extends EventEmitter {
        constructor({ inOptions, outOptions }) {
          super();
          const opts = inOptions || outOptions;
          channels.push(opts.channelCount);
          t.is(opts.highwaterMark, 1920 * opts.channelCount);
          if (mono && opts.channelCount === 2) throw new Error("mono only");
        }
        start() {}
        quit() {}
        write(chunk, next) {
          writes.push(chunk);
          accept = next;
        }
      },
    });
    const audio = new Audio({ stereo: true, backend, preferences: null });
    t.ok(audio.start());
    t.alike(channels, mono ? [1, 2, 1] : [1, 2]);
    t.is(audio.codec.frameBytes, 1920);
    const frame = Buffer.alloc(1920, 1);
    frame.fill(2, 960);
    audio.receivePCM("one", frame, 0);
    accept();
    accept();
    t.alike(
      writes.map((b) => b.length),
      Array(3).fill(mono ? 960 : 1920),
    );
    t.alike(
      writes.map((b) => b[0]),
      [0, 1, 2],
    );
    await audio.close();
  }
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
        t.is(pcm.length, 960);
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
    const pcm = Buffer.alloc(1920, i);
    pcm.fill(10 + i, 960);
    audio.receivePCM("a", pcm, 20);
    now += 10;
    if (i !== 2) accept();
    now += 10;
    if (i !== 2) accept();
  }
  t.is(audio.timer, null);
  for (let i = 0; i < 4; i++) {
    now += 10;
    accept();
  }
  t.is(audio.getStats().queueDrops, 0);
  audio.stop();
  accept();
  t.alike(writes, [0, 0, 1, 11, 2, 12, 3, 13, 4, 14, 5, 15, 0]);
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

test("synchronous write callbacks never nest device writes", (t) => {
  const Audio = require("../lib/audio");
  let writes = 0,
    depth = 0,
    deepest = 0,
    accept;
  const backend = portAudio({
    AudioIO: class extends EventEmitter {
      start() {}
      quit() {}
      write(_pcm, cb) {
        deepest = Math.max(deepest, ++depth);
        // Complete inline, then leave one write pending to end the run.
        if (++writes % 20000) cb();
        else accept = cb;
        depth--;
      }
    },
  });
  const audio = new Audio({ backend, preferences: null });
  const errors = [];
  audio.on("error", (err) => errors.push(err));
  t.ok(audio.start());
  t.is(writes, 20000);
  accept();
  t.is(writes, 40000, "an asynchronous callback resumes the loop");
  t.is(deepest, 1);
  t.alike(errors, []);
  audio.stop();
  accept();
  t.is(writes, 40000);
});

test("a failed write is reported once and ends playback", async (t) => {
  const { Writable } = require("stream");
  const Audio = require("../lib/audio");
  const failure = new Error("device lost");
  let writes = 0;
  // Use a real Writable, as naudiodon does. It also emits the error itself.
  const backend = portAudio({
    AudioIO: class {
      constructor({ outOptions }) {
        const stream = outOptions
          ? new Writable({
              write(_pcm, _encoding, cb) {
                writes++;
                setImmediate(cb, writes === 3 ? failure : null);
              },
            })
          : new EventEmitter();
        return Object.assign(stream, { start() {}, quit() {} });
      }
    },
  });
  const audio = new Audio({ backend, preferences: null });
  const errors = [];
  audio.on("error", (err) => errors.push(err.message));
  t.ok(audio.start());
  await new Promise((resolve) => setTimeout(resolve, 50));
  t.alike(errors, ["Speaker playback error: device lost"]);
  t.is(writes, 3);
  audio.stop();
});

test("a write callback error alone is enough to report failed playback", (t) => {
  const Audio = require("../lib/audio");
  let accept;
  const backend = portAudio({
    AudioIO: class extends EventEmitter {
      start() {}
      quit() {}
      write(_pcm, cb) {
        accept = cb;
      }
    },
  });
  const audio = new Audio({ backend, preferences: null });
  const errors = [];
  audio.on("error", (err) => errors.push(err.message));
  t.ok(audio.start());
  accept(new Error("device lost"));
  t.alike(errors, ["Speaker playback error: device lost"]);
  audio.stop();
  accept(new Error("late"));
  t.is(errors.length, 1);
});

test("Windows WASAPI devices are prioritized in lists and default selection", (t) => {
  const { lists, defaultPair } = require("../lib/audio/devices");
  const Audio = require("../lib/audio");
  const devs = [
    {
      id: 0,
      name: "Mic",
      hostAPIName: "MME",
      maxInputChannels: 1,
      maxOutputChannels: 0,
    },
    {
      id: 1,
      name: "Spk",
      hostAPIName: "MME",
      maxInputChannels: 0,
      maxOutputChannels: 2,
    },
    {
      id: 2,
      name: "Mic DS",
      hostAPIName: "Windows DirectSound",
      maxInputChannels: 1,
      maxOutputChannels: 0,
    },
    {
      id: 3,
      name: "Mic WASAPI",
      hostAPIName: "Windows WASAPI",
      maxInputChannels: 1,
      maxOutputChannels: 0,
    },
    {
      id: 4,
      name: "Spk WASAPI",
      hostAPIName: "Windows WASAPI",
      maxInputChannels: 0,
      maxOutputChannels: 2,
    },
  ];
  const [inputs, outputs] = lists(devs);
  t.alike(
    inputs.map((d) => d.hostAPIName),
    ["Windows WASAPI", "Windows DirectSound", "MME"],
  );
  t.alike(
    outputs.map((d) => d.hostAPIName),
    ["Windows WASAPI", "MME"],
  );

  const hostAPIs = {
    defaultHostAPI: 0,
    HostAPIs: [
      { id: 0, name: "MME", defaultInput: 0, defaultOutput: 1 },
      { id: 1, name: "Windows WASAPI", defaultInput: 3, defaultOutput: 4 },
    ],
  };
  t.alike(defaultPair(devs, hostAPIs), [3, 4]);
  t.alike(defaultPair(devs, { HostAPIs: [] }), [-1, -1]);

  const opened = [];
  const backend = portAudio({
    getDevices: () => devs,
    getHostAPIs: () => hostAPIs,
    AudioIO: class extends EventEmitter {
      constructor({ inOptions, outOptions }) {
        super();
        opened.push((inOptions || outOptions).deviceId);
      }
      start() {}
      quit() {}
      write() {}
    },
  });
  const audio = new Audio({ backend, preferences: null });
  t.ok(audio.start());
  t.alike(opened, [3, 4]);
  audio.stop();

  // If auto-selected WASAPI fails to open (e.g. HFP headset), fall back to -1.
  const fallback = [];
  const failingBackend = portAudio({
    getDevices: () => devs,
    getHostAPIs: () => hostAPIs,
    AudioIO: class extends EventEmitter {
      constructor({ inOptions, outOptions }) {
        super();
        const id = (inOptions || outOptions).deviceId;
        fallback.push(id);
        if (id === 3 || id === 4) throw new Error("WASAPI unsupported");
      }
      start() {}
      quit() {}
      write() {}
    },
  });
  const audio2 = new Audio({ backend: failingBackend, preferences: null });
  t.ok(audio2.start());
  t.alike(fallback, [3, -1, 4, -1]);
  audio2.stop();
});

test("saved PTT waits for release on open and after switching devices", async (t) => {
  const { input, output } = endpoints();
  const s = new Session(false, {
    devices: () => [input, output],
    open: () => Object.assign(new EventEmitter(), { start() {}, quit() {} }),
  });
  s.room = {
    setMute(muted) {
      this.isMuted = muted;
    },
    leave() {},
  };
  s.status = "Joined";
  s.people = [{}, { peerId: "peer" }];
  let mask = 1;
  const toggle = s.toggleKeys.bind(s);
  s.toggleKeys = (mode) => toggle(mode, () => mask);
  s.hotkeyMode = "ptt";
  t.ok(s.openAudio({ input, output }));
  for (let i = 0; i < 2; i++) {
    if (i) await s.switchDevices({ input, output });
    t.ok(s.keys.ptt && s.keys.waitForRelease);
    s.keys.poll();
    t.is(s.mic, "Muted");
    mask = 0;
    s.keys.poll();
    mask = 1;
    s.keys.poll();
    t.is(s.mic, "On");
  }
  await s.close();
});
