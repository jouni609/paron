const { test } = require("brittle");
const { EventEmitter } = require("node:events");
const MicTest = require("../scripts/mic-test");

function setup() {
  const devices = [
    { id: 0, name: "Speakers", maxOutputChannels: 2 },
    { id: 5, name: "Virtual input", maxInputChannels: 2 },
    { id: 9, name: "USB", maxInputChannels: 1, maxOutputChannels: 2 },
  ];
  const runs = [];
  class MockAudio extends EventEmitter {
    static getDevices() {
      return devices;
    }
    constructor(options) {
      super();
      this.options = options;
      runs.push(this);
    }
    start() {
      this.started = true;
      return true;
    }
    stop() {
      this.stopped = true;
    }
    setMute(value) {
      this.isMuted = value;
    }
  }
  const ui = new MicTest(
    () => {},
    () => {},
    MockAudio,
  );
  return { devices, runs, ui };
}

test("mic menu has distinct foreground and background colors in both color modes", (t) => {
  const { ui } = setup();
  for (const key of [null, "return", "return", "return", "return"]) {
    if (key) ui.key(key);
    for (const depth of [8, 24]) {
      const lines = ui.render(80, 24, depth).filter(Boolean);
      const styles = lines.map((line) =>
        line.match(/^\x1b\[38;([\d;]+)m\x1b\[48;([\d;]+)m/),
      );
      t.ok(styles.every((style) => style && style[1] !== style[2]));
      const selected = lines.findIndex((line) => line.includes("  > "));
      t.ok(
        selected >= 0 &&
          styles.some((style) => style?.[2] !== styles[selected]?.[2]),
      );
    }
    const plain = ui.render(38, 14, 1).join("");
    t.ok(!plain.includes("\x1b") && plain.includes("  > "));
  }
});

test("mic check waits for explicit start, then uses the selected endpoints", (t) => {
  const { ui, runs } = setup();
  t.teardown(() => ui.finish(""));
  t.alike(
    ui.lists.map((list) => list.map((d) => d.id)),
    [
      [5, 9],
      [0, 9],
    ],
  );
  for (const key of ["return", "down", "return", "return", "return"]) {
    ui.key(key);
  }
  t.is(runs.length, 0);
  t.ok(ui.render(38, 14, 1).join("").includes("> [ Test audio ]"));
  ui.key("return");
  t.alike(runs[0].options, {
    inputDeviceId: 9,
    outputDeviceId: 0,
    vadThreshold: 0,
  });
  t.ok(runs[0].started);
  ui.key("return");
  t.is(runs.length, 1);
  ui.key("escape");
  t.ok(runs[0].stopped);
  ui.key(" ");
  t.is(runs.length, 2);
  runs[1].emit("error", new Error("unavailable"));
  t.ok(runs[1].stopped);
  t.ok(ui.message.includes("unavailable"));
});

test("missing and replaced endpoints never start the mic check", (t) => {
  const { ui, runs, devices } = setup();
  t.teardown(() => ui.finish(""));
  for (const key of ["up", "return"]) ui.key(key);
  t.is(runs.length, 0);
  for (const key of ["return", "return", "return", "return"]) ui.key(key);
  devices[1] = { ...devices[1], name: "Another device" };
  ui.key("return");
  t.is(runs.length, 0);
  t.absent(ui.selected[0]);
  devices.length = 0;
  ui.key("r");
  t.ok(ui.message.includes("missing"));
});

test("audio settings awaits async close before restarting and ignores q while busy", async (t) => {
  const devices = [
    { id: 1, name: "Mic", hostAPIName: "Test", maxInputChannels: 1 },
    { id: 2, name: "Out", hostAPIName: "Test", maxOutputChannels: 2 },
  ];
  let releaseClose;
  let closed = false;
  let quitCalls = 0;
  const runs = [];
  class AsyncAudio extends EventEmitter {
    static getDevices() {
      return devices;
    }
    constructor(options) {
      super();
      this.options = options;
      runs.push(this);
    }
    start() {
      this.started = true;
      return true;
    }
    stop() {
      this.stopped = true;
    }
    close() {
      return new Promise((resolve) => {
        releaseClose = () => {
          closed = true;
          resolve();
        };
      });
    }
    setMute(v) {
      this.isMuted = v;
    }
  }
  const ui = new MicTest(
    () => {},
    () => {
      quitCalls++;
    },
    AsyncAudio,
    { store: null },
  );
  for (const key of ["return", "return", "return", "return"]) ui.key(key);
  ui.key("return");
  t.is(runs.length, 1);
  ui.key("escape");
  t.ok(ui.closing);
  ui.key("return");
  t.is(runs.length, 1);
  t.ok(ui.busy);
  ui.key("q");
  t.is(quitCalls, 0);
  releaseClose();
  await new Promise((resolve) => setImmediate(resolve));
  t.ok(closed);
  t.is(runs.length, 2);
  ui.finish("");
  releaseClose();
  await ui.closing;
  await ui.save();
  t.ok(ui.message.includes("Saved"));
  ui.finish("", true);
});
