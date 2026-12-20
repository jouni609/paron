"use strict";
const { test } = require("brittle");
const net = require("hyperdht/testnet");
const wait = require("node:timers/promises").setTimeout;
const fs = require("node:fs"),
  os = require("node:os"),
  path = require("node:path");
const { Session, randomRoom } = require("../tui/session");
const Profile = require("../tui/profile");
const features = require("../tui/activities");
const { render } = require("../tui/view");
const App = require("../tui/app");
const Transfers = require("../tui/transfers");

test("a transfer requires the original connection, consent nonce and digest", (t) => {
  const peer = { name: "A" };
  const other = { name: "A" };
  const sent = [];
  const transfers = new Transfers(
    {
      log() {},
      room: {
        action(a) {
          sent.push(a);
          return 1;
        },
      },
    },
    null,
  );
  const wire = "a".repeat(24);
  const offer = {
    kind: "offer",
    wire,
    name: "../ignored.exe",
    size: 5,
    digest: "0".repeat(64),
  };
  transfers.receive(peer, { ...offer, size: 5000000 });
  t.is(transfers.offers.size, 0);
  transfers.receive(peer, offer);
  const chunk = {
    kind: "chunk",
    wire,
    offset: 0,
    data: Buffer.from("hello").toString("base64"),
  };
  transfers.receive(peer, chunk);
  t.absent(transfers.input);
  transfers.decide([...transfers.offers.keys()][0], true);
  transfers.receive(peer, chunk);
  chunk.nonce = sent[0].nonce;
  transfers.receive(other, chunk);
  t.is(transfers.input.offset, 0);
  t.exception(() => transfers.receive(peer, chunk), /checksum/);
  t.absent(transfers.input);
  t.is(sent.length, 1);
});

test("a pasted private command needs review before sending and never enters public chat", (t) => {
  const app = new App(
    {},
    () => {},
    () => {},
    () => {},
  );
  const s = (app.session = new Session(false));
  app.mode = "room";
  s.send = () => {
    throw Error("public send");
  };
  app.key({ paste: "/dm B secret" });
  app.key("return");
  t.is(app.mode, "commands");
  t.is(app.query, "dm B secret");
  t.absent(app.draft);
  t.absent(app.sent.length);

  // Other extension commands (e.g. /accept) are also intercepted from chat.
  app.mode = "chat";
  app.key({ paste: "/accept deadbeef00" });
  app.key("return");
  t.is(app.mode, "commands");
  t.is(app.query, "accept deadbeef00");
  t.absent(app.draft);

  // Uppercase command with arguments is not wiped on Right arrow, and leading space still matches.
  app.query = "DM B secret";
  app.key("right");
  t.is(app.query, "DM B secret");
  app.query = " dm B secret";
  t.is(app.commands[0]?.[0], "dm");
});
async function until(predicate) {
  const end = Date.now() + 7000;
  while (!predicate()) {
    if (Date.now() > end) throw Error("Timed out: " + predicate);
    await wait(15);
  }
}
test("consent precedes file bytes, verified downloads are unique and polls work", async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "paron-files-"));
  const local = await net(3);
  const a = new Session(false),
    b = new Session(false);
  const file = path.join(dir, "Test file.txt");
  const bytes = Buffer.alloc(27000, 99);
  fs.writeFileSync(file, bytes);
  t.teardown(async () => {
    await Promise.all([a.close(), b.close()]);
    await local.destroy();
    fs.rmSync(dir, { recursive: true, force: true });
  });
  b.profile = new Profile(dir);
  await a.start("A", randomRoom(), true, local.bootstrap);
  await b.start("B", a.code, true, local.bootstrap);
  await until(() => a.people.length === 2 && b.people.length === 2);
  t.is(a.people[1].listening, false);
  const action = (s, op, arg = "") => features.execute({ session: s }, op, arg);
  const chunks = [];
  b.room.on("action", (peer, data) => {
    if (data.kind === "chunk") chunks.push(data);
  });
  for (const accept of [false, true, true]) {
    action(a, "send", "B " + file);
    await until(() => b.transfers.offers.size);
    const ticket = [...b.transfers.offers.keys()][0];
    t.is(a.transfers.out.offset, 0);
    t.absent(b.transfers.input);
    action(b, accept ? "accept" : "decline", ticket);
    await until(() => !a.transfers.out);
    if (!accept) t.is(chunks.length, 0);
  }
  t.is(chunks.length, 6);
  const downloads = fs.readdirSync(path.join(dir, "downloads"));
  t.is(downloads.length, 2);
  for (const name of downloads) {
    t.ok(/^[a-f0-9]{24}\.download$/.test(name));
    t.alike(fs.readFileSync(path.join(dir, "downloads", name)), bytes);
  }
  action(a, "poll", "Play?");
  await until(() => b.poll);
  action(b, "vote", "yes");
  await until(() => a.poll.votes.size === 1);
  action(b, "vote", "no");
  await until(() => a.poll.votes.get(b.room.publicKey) === false);
  t.is(a.poll.votes.size, 1);
  action(a, "ready");
  await until(() => b.poll.question === "Ready?");
  action(a, "timer", "5s");
  await until(() => b.remaining === 5);
  features.tick(b, Date.now() + 5500);
  t.is(b.remaining, 0);
  action(a, "code", "js const value = 42");
  await until(() => b.history.some((m) => m.text.includes("const value")));
  action(a, "doctor");
  t.ok(a.history.some((m) => m.text.includes("direct links")));
});
test("unsafe links cannot open and a valid first press only previews", async (t) => {
  t.is(features.link("file:///C:/test"), null);
  t.is(features.link("https://name:password@example.org"), null);
  t.is(features.link("https://example.org/a"), "https://example.org/a");
  const app = new App(
    { demo: true, target: "Room" },
    () => {},
    () => {},
    () => {},
  );
  await app.join();
  app.session.log("A", "See https://example.org");
  app.key("b");
  app.key("o");
  t.ok(render(app, 80, 24, 1).join("").includes("https://example.org/"));
  await app.leave();
});
