const { test } = require("brittle");
const App = require("../tui/app");
const { render } = require("../tui/view");
const Panel = require("../tui/audio-settings");
const { Session } = require("../tui/session");
const createTestnet = require("hyperdht/testnet");

test("first run keeps a Unicode name and lets users skip devices", (t) => {
  let prefs;
  const app = new App(
    { setup: true },
    () => {},
    () => {},
    (data) => {
      prefs = data;
    },
  );
  t.ok(render(app, 38, 13, 1).join("").includes("Welcome"));
  app.key("return");
  t.ok(app.error);
  app.key({ paste: "Ääni" });
  const open = app.openDevices.bind(app);
  app.openDevices = () => open({ getDevices: () => [] });
  app.key("return");
  t.ok(app.picker.message.includes("missing"));
  app.key("escape");
  t.is(prefs.name, "Ääni");
  t.is(prefs.skipAudio, true);
  t.is(app.mode, "lobby");
  t.is(
    new App(
      prefs,
      () => {},
      () => {},
      () => {},
    ).mode,
    "lobby",
  );
});
test("setup saves both endpoints without starting capture", async (t) => {
  const input = {
    id: 1,
    name: "Ä".repeat(90),
    hostAPIName: "Test",
    maxInputChannels: 1,
  };
  const output = {
    id: 2,
    name: "Headset",
    hostAPIName: "Test",
    maxOutputChannels: 2,
  };
  let chosen,
    done = false;
  const panel = new Panel(
    () => {},
    () => {},
    { getDevices: () => [input, output] },
    {
      setup: true,
      store: {
        read: () => null,
        save: (...devices) => {
          chosen = devices;
        },
      },
      onSave: () => {
        done = true;
      },
    },
  );
  for (const k of ["return", "return", "return", "return"]) panel.key(k);
  t.ok(panel.render(38, 14, 1).every((l) => l.length < 38));
  await panel.key("t");
  t.alike(chosen, [input, output]);
  t.ok(done);
  t.absent(panel.audio);
});
test("repeated text-only sessions close on an isolated DHT", async (t) => {
  const net = await createTestnet(3);
  try {
    for (let i = 0; i < 5; i++) {
      const s = new Session(false);
      try {
        await s.start("Test", "empty-" + i, true, net.bootstrap);
        t.ok(s.room.isMuted && !s.audio && !s.room.peers.size);
      } finally {
        await s.close();
      }
      t.ok(s.closed && !s.room.peers.size);
    }
  } finally {
    await net.destroy();
  }
});

test("setup and F5 prefer WASAPI defaults unless a saved pair exists", (t) => {
  const hostAPIName = "Windows WASAPI";
  const input = { id: 1, hostAPIName, name: "Headset", maxInputChannels: 1 };
  const other = { ...input, id: 2, name: "Laptop" };
  const output = { id: 3, hostAPIName, name: "Speakers", maxOutputChannels: 2 };
  const engine = {
    getDevices: () => [other, input, output],
    getHostAPIs: () => ({
      HostAPIs: [{ name: hostAPIName, defaultInput: 1, defaultOutput: 3 }],
    }),
  };
  for (const setup of [true, false]) {
    const panel = new Panel(
      () => {},
      () => {},
      engine,
      { setup, store: { read: () => null } },
    );
    t.alike(panel.selected, [input, output]);
    panel.key("return");
    t.is(panel.index, 1);
    const screen = panel.render(90, 22, 1).join("");
    t.ok(screen.includes("[Default]"));
    t.ok(screen.includes("[Recommended]"));
  }
  const saved = new Panel(
    () => {},
    () => {},
    engine,
    { store: { read: () => ({ input: other, output }) } },
  );
  t.alike(saved.selected, [other, output]);
});

test("F5 enables audio after skipping setup, including retry after failure", async (t) => {
  const { EventEmitter } = require("events");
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
  let failed = true,
    saved;
  const backend = {
    devices: () => [input, output],
    open() {
      if (failed) throw Error("unavailable");
      return Object.assign(new EventEmitter(), { start() {}, quit() {} });
    },
  };
  const app = new App(
    { skipAudio: true },
    () => {},
    () => {},
    (prefs) => {
      saved = prefs;
    },
  );
  const s = (app.session = new Session(false, backend));
  s.status = "Joined";
  s.mic = "Text only";
  s.room = {
    setMute(value) {
      this.isMuted = value;
    },
    setListening(value) {
      this.listening = value;
    },
    leave() {},
  };
  app.mode = "room";
  const open = app.openDevices.bind(app);
  app.openDevices = () =>
    open(
      { getDevices: backend.devices },
      { read: () => ({ input, output }), save() {} },
    );
  t.ok(app.roomActions.some(([key]) => key === "audio"));
  app.key("f5");
  await app.picker.key("t");
  t.is(s.mic, "Text only");
  t.absent(s.audio);
  t.absent(s.room.listening);
  t.ok(app.options.skipAudio);
  failed = false;
  await app.picker.key("t");
  t.ok(s.audio.running && s.room.listening && s.room.isMuted);
  t.is(s.mic, "Muted");
  t.is(saved.skipAudio, false);
  await s.close();
  for (const options of [{ demo: true }, { textOnly: true }]) {
    t.absent(new App(options).canChooseDevices);
  }
});
