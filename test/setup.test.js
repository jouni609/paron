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
