"use strict";
const { test } = require("brittle");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const App = require("../tui/app");
const { Session, randomRoom } = require("../tui/session");
const Profile = require("../tui/profile");
const social = require("../tui/social");
const activities = require("../tui/activities");

function chat() {
  const noop = () => {};
  const app = new App({}, noop, noop, noop);
  const s = (app.session = new Session(false));
  const anna = { name: "Anna", key: "a".repeat(64), social: true };
  const maija = { name: "Anna Maija", key: "b".repeat(64), social: true };
  const sent = [];
  s.room = {
    peers: new Map([
      [1, anna],
      [2, maija],
    ]),
    action(a, p) {
      if (a.kind === "typing") return 1;
      sent.push([p?.key, a.text]);
      return 1;
    },
  };
  s.transfers = { offer: (p, file) => sent.push([p.key, file]) };
  s.send = (text) => {
    sent.push(["public", text]);
    return true;
  };
  app.mode = "room";
  return { app, s, anna, maija, sent };
}

test("overlapping names require an explicit DM or file recipient", async (t) => {
  const { app, s, anna, maija, sent } = chat();
  app.key({ paste: "/dm Anna Maija hei" });
  await app.key("return");
  await app.key("return");
  t.is(app.mode, "commands");
  t.ok(app.error.includes("#"));
  t.is(app.query, "dm Anna Maija hei");
  await app.key("escape");
  t.is(app.draft, "/dm Anna Maija hei");
  t.is(app.mode, "chat");
  t.exception(() => social.execute(app, "dm", "anna  MAIJA"));
  t.exception(() => activities.execute(app, "send", "Anna Maija /tmp/test"));
  t.alike(sent, []);
  social.execute(app, "dm", "Anna hei");
  social.execute(app, "dm", "#" + maija.key + " hei");
  activities.execute(app, "send", "#" + anna.key + " /tmp/a b");
  t.alike(sent, [
    [anna.key, "hei"],
    [maija.key, "hei"],
    [anna.key, "/tmp/a b"],
  ]);
  // A stale fingerprint must never resolve to a display name.
  s.room.peers.delete(2);
  anna.name = "#" + maija.key;
  t.exception(() => social.execute(app, "dm", "#" + maija.key + " hello"));
  t.is(sent.length, 3);
});

test("unknown slash commands stay editable and never become public on Enter", async (t) => {
  const { app, sent } = chat();
  for (const text of ["/md Anna private", "/dmAnna hi", "/approve Anna"]) {
    app.mode = "room";
    app.setDraft("");
    app.key({ paste: text });
    await app.key("return");
    t.is(app.mode, "chat");
    t.is(app.draft, text);
    t.ok(app.error);
    await app.key("return");
  }
  t.alike(sent, []);
  t.alike(app.sent, []);
  app.key("clear");
  for (const key of [" ", ..."/md Anna secret", "return"]) await app.key(key);
  t.alike(sent, []);
  app.key("clear");
  for (const key of [..."//example", "return"]) await app.key(key);
  app.key({ paste: "//example two" });
  await app.key("return");
  t.alike(sent, [
    ["public", "/example"],
    ["public", "/example two"],
  ]);
});

test("history only persists public messages from enabled periods, even across a quick toggle and close", async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "paron-history-"));
  t.teardown(() => fs.rmSync(dir, { recursive: true, force: true }));
  const profile = new Profile(dir);
  const s = new Session(false);
  s.profile = profile;
  s.code = randomRoom();
  const toggle = (arg) =>
    social.execute({ session: s, profile }, "history", arg);
  const read = () =>
    JSON.parse(fs.readFileSync(profile.archive(s.code), "utf8")).map(
      (m) => m.text,
    );
  s.log("A", "before");
  toggle("on");
  s.log("A", "first", false, { key: "a", id: "1" });
  s.log("A", "dm", false, { private: true });
  toggle("off");
  t.ok(fs.existsSync(profile.archive(s.code)));
  social.incoming(s, { key: "a" }, { kind: "edit", id: "1", text: "off edit" });
  s.log("A", "disabled", false, { key: "a", id: "2" });
  toggle("on");
  social.incoming(
    s,
    { key: "a" },
    { kind: "edit", id: "2", text: "edited later" },
  );
  s.log("A", "second");
  await s.close();
  t.alike(read(), ["first", "second"]);
  t.is(profile.pending.size, 0);

  // A new session can start without loading an existing archive.
  toggle("off");
  const next = new Session(false);
  next.profile = profile;
  next.code = s.code;
  t.alike(profile.restore(next.code), []);
  next.log("A", "disabled again");
  social.execute({ session: next, profile }, "history", "on");
  next.log("A", "third");
  await next.close();
  t.alike(read(), ["first", "second", "third"]);
});

test("the public archive keeps 100 eligible rows independently of the visible chat", async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "paron-archive-"));
  t.teardown(() => fs.rmSync(dir, { recursive: true, force: true }));
  const s = new Session(false);
  const profile = new Profile(dir);
  s.profile = profile;
  s.code = randomRoom();
  const app = { session: s, profile };
  social.execute(app, "history", "on");
  for (let i = 0; i < 100; i++) s.log("A", String(i));
  social.execute(app, "history", "off");
  for (let i = 0; i < 170; i++) s.log("B", "not saved");
  social.execute(app, "history", "on");
  s.log("C", "last", false, { key: "c", id: "4" });
  social.incoming(s, { key: "c" }, { kind: "delete", id: "4" });
  await s.close();
  const rows = profile.restore(s.code);
  t.is(rows.length, 100);
  t.is(rows[0].text, "1");
  t.is(rows.at(-1).text, "[deleted]");
  t.absent(rows.some((m) => m.name === "B"));
});

test("slash menu confirms full commands and preserves argument case", async (t) => {
  const { app, sent, anna } = chat();
  app.mode = "commands";
  app.back = "room";
  app.query = "sen";
  app.choice = app.commands.findIndex(([name]) => name === "send");
  await app.key("return");
  t.ok(app.error.includes("/send"));
  t.alike(sent, []);
  app.query = "  SeNd\tAnna Mixed Case.txt ";
  app.choice = 0;
  await app.key("return");
  t.alike(sent, [[anna.key, "Mixed Case.txt"]]);
});

test("unambiguous spaced display names work in /dm and /send while collisions stay blocked", (t) => {
  const { app, s, maija, sent } = chat();
  // Remove "Anna" so "Anna Maija" is the sole matching participant.
  s.room.peers.delete(1);
  social.execute(app, "dm", "Anna Maija hei maailma");
  social.execute(app, "dm", "anna  MAIJA   extra  spaces");
  activities.execute(app, "send", "Anna Maija /tmp/My File.txt");
  t.alike(sent, [
    [maija.key, "hei maailma"],
    [maija.key, "extra  spaces"],
    [maija.key, "/tmp/My File.txt"],
  ]);
  // Word boundary: a prefix name does not match a longer word.
  t.exception(() => social.execute(app, "dm", "Anna Maijala hei"));
  // Adding a second peer with the same spaced name blocks guessing.
  s.room.peers.set(3, {
    name: "Anna Maija",
    key: "c".repeat(64),
    social: true,
  });
  t.exception(() => social.execute(app, "dm", "Anna Maija hei"), /unique/);
  t.is(sent.length, 3);
});

test("quick DM reply uses unique name when safe and falls back to #key when ambiguous", (t) => {
  const { app, s, anna, maija } = chat();
  // Both "Anna" and "Anna Maija" in room -> ambiguous prefix -> must prefill #key.
  s.log("DM ← Anna Maija", "secret", false, {
    private: true,
    key: maija.key,
  });
  app.key("b");
  app.key("r");
  t.is(app.mode, "commands");
  t.is(app.query, "dm #" + maija.key + " ");
  t.is(app.commands[0][0], "dm");
  app.key("escape");
  t.is(app.mode, "room");

  // Replying to "Anna" when "Anna Maija" is also present also uses #key for safety.
  s.log("DM ← Anna", "hi", false, { private: true, key: anna.key });
  app.key("b");
  app.key("return");
  t.is(app.mode, "commands");
  t.is(app.query, "dm #" + anna.key + " ");
  app.key("escape");

  // Remove "Anna" so "Anna Maija" is completely unambiguous -> prefills friendly spaced name.
  s.room.peers.delete(1);
  app.key("b");
  app.key("up");
  app.key("r");
  t.is(app.mode, "commands");
  t.is(app.query, "dm Anna Maija ");
  t.is(app.commands[0][0], "dm");
});
