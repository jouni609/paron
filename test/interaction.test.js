const { test } = require("brittle");
const App = require("../tui/app");
const { render } = require("../tui/view");
const { editor, cells } = require("../tui/screen");
const { diff } = require("../tui/terminal");

function create(options = {}) {
  return new App(
    { demo: true, ...options },
    () => {},
    () => {
      throw Error("unexpected exit");
    },
    () => {},
  );
}

test("lobby menu and command search keep typed text and selected field", async (t) => {
  const a = create();
  for (const key of ["x", "z", "left", "down"]) a.key(key);
  t.is(a.lobbyIndex, 0);
  t.absent(render(a, 80, 24).caret);
  for (const key of ["escape", "palette", "s", "e", "right"]) a.key(key);
  t.is(a.query, "settings");
  a.key("return");
  t.is(a.mode, "settings");
  for (const key of ["escape", "y"]) a.key(key);
  t.is(a.target, "xyz");
  a.key("return");
  t.is(a.session.title, "xyz");
  await a.leave();
  for (const key of ["down", "down", "return"]) a.key(key);
  t.is(a.mode, "favorites");
});

test("lobby filters favorites and joins the selected room without exposing its code", async (t) => {
  const favorites = ["Book club", "Peli-ilta", "Peliporukka"].map(
    (name, i) => ({ name, code: String(i).repeat(64) }),
  );
  const a = create({ favorites });
  for (const k of ["f4", "P", "e", "l", "i", "down"]) a.key(k);
  t.is(a.matchingFavorites.length, 2);
  t.absent(render(a, 38, 13, 1).join("").includes("222222"));
  await a.key("return");
  t.is(a.target, favorites[2].code);
  await a.leave();
  for (const k of ["f4", "b", "delete"]) a.key(k);
  t.alike(a.favorites, favorites.slice(1));
  a.key("escape");
  t.is(a.matchingFavorites.length, 2);
});

test("name completion uses Tab, leaves email addresses and surrounding text intact", async (t) => {
  const a = create({ target: "Talk" });
  await a.join();
  for (const k of [" ", "m", "@", "a"]) a.key(k);
  t.absent(a.mention);
  for (const k of ["clear", "!", "left", "@", "down", "tab"]) a.key(k);
  t.is(a.draft, "@Eeli !");
  t.is(a.cursor.draft, 6);
  for (const k of ["clear", "@", "a", "escape"]) a.key(k);
  t.is(a.mode, "chat");
  t.absent(a.mention);
  t.is(a.draft, "@a");
  await a.leave();
});

test("the native caret follows edits across wide characters and rows", async (t) => {
  t.alike(editor("a日b", 2, 3, 2), {
    rows: ["a日", "b"],
    x: 0,
    y: 1,
    offset: 0,
  });
  t.alike(editor("ab日", 2, 3, 2), {
    rows: ["ab", "日"],
    x: 0,
    y: 1,
    offset: 0,
  });
  const a = create({ target: "Room" });
  await a.join();
  a.key("return");
  a.key({ paste: "Moro 世界" });
  const before = render(a, 80, 24, 1);
  a.key("wordleft");
  const after = render(a, 80, 24, 1);
  t.is(after.caret, "22;11");
  t.is(diff(before, after), "\x1b[22;11H\x1b[?25h");
  t.is(diff(after, render(a, 80, 24, 1)), "");
  a.key("wordright");
  t.is(render(a, 80, 24, 1).caret, before.caret);
  a.key("escape");
  t.ok(diff(before, render(a, 80, 24, 1)).includes("\x1b[?25l"));
  await a.leave();
});

test("history stays anchored on new messages, End returns to the latest", async (t) => {
  const a = create({ target: "room" });
  await a.join();
  for (let i = 0; i < 165; i++) a.session.log("Aino", "line " + i);
  const draw = () => render(a, 84, 24, 1);
  draw();
  a.key("pageup");
  const previous = draw();
  a.session.log("Peer", "incoming message");
  const next = draw();
  t.alike(previous.slice(3, 19), next.slice(3, 19));
  t.ok(next[2].includes("1 new"));
  a.key("end");
  t.ok(draw().join("").includes("incoming message"));
  t.is(a.unread, 0);
  await a.leave();
});

test("device search treats shortcuts as text and rejects empty results", (t) => {
  const a = create({ demo: false });
  const devices = ["Speakers", "USB Mic", "USB Headset"].map((name, id) => ({
    name,
    id,
    hostAPIName: "Test",
    maxInputChannels: id ? 1 : 0,
    maxOutputChannels: 1,
  }));
  a.openDevices({ getDevices: () => devices });
  for (const k of ["return", "/", "q", "r", "return"]) a.key(k);
  t.is(a.picker.matches.length, 0);
  t.ok(render(a, 38, 14, 1).join("").includes("No matching"));
  for (const k of ["clear", ..."head test", "return"]) a.key(k);
  t.is(a.picker.selected[0].id, 2);
  t.is(a.picker.filter, null);
  a.key("escape");
});

test("responsive layouts stay within terminal bounds in every color mode", async (t) => {
  const a = create({ target: "Yövuoro" });
  await a.join();
  a.session.log("Ääni", "早 ".repeat(100));
  a.draft = "ää 漢字 ".repeat(60);
  for (const mode of [
    "room",
    "chat",
    "messages",
    "commands",
    "find",
    "settings",
    "help",
    "volume",
    "radar",
    "speakers",
    "invite",
    "favorites",
    "stats",
  ]) {
    a.mode = mode;
    a.choice = 0;
    for (const depth of [1, 4, 8, 24]) {
      for (const [w, h] of [
        [38, 13],
        [50, 16],
        [75, 20],
        [96, 25],
        [160, 46],
      ]) {
        const lines = render(a, w, h, depth);
        if (
          lines.length !== h ||
          lines.some((l) => cells(l.replace(/\x1b\[[0-9;]*m/g, "")) >= w)
        ) {
          t.fail(mode + " " + w + "x" + h);
        }
        if (lines.caret) {
          const [row, col] = lines.caret.split(";").map(Number);
          if (row < 1 || row > h || col < 1 || col >= w) {
            t.fail(mode + " invalid caret");
          }
        }
      }
    }
  }
  t.pass("all modes fit");
  await a.leave();
});

test("find navigates messages, tracks the selected result and restores the draft", async (t) => {
  const a = create({ target: "Pelit" });
  await a.join();
  const draw = () => render(a, 88, 23, 1).join("\n");
  for (let i = 0; i < 35; i++) {
    a.session.log(
      "Aino",
      i === 3 ? "ALKU ääni" : i === 23 ? "LOPPU ääni" : "rivi " + i,
    );
  }
  a.key("return");
  a.key({ paste: "Moro!" });
  a.key("left");
  draw();
  a.key("pageup");
  draw();
  const scroll = a.scroll;
  a.key("find");
  a.key({ paste: "ÄÄNI" });
  t.ok(draw().includes("LOPPU ääni"));
  a.key("up");
  t.ok(draw().includes("ALKU ääni"));
  a.session.log("Eeli", "Uusi ääni");
  t.ok(draw().includes("ALKU ääni"));
  t.ok(draw().includes("3 / 3"));
  a.key("escape");
  t.is(a.mode, "chat");
  t.is(a.scroll, scroll + 3);
  t.is(a.cursor.draft, 4);
  t.is(a.draft, "Moro!");
  for (const k of ["palette", ..."find", "return", ..."alku", "return"]) {
    a.key(k);
  }
  t.ok(draw().includes("ALKU ääni"));
  t.is(a.mode, "chat");
  a.key("!");
  t.is(a.draft, "Moro!!");
  a.key("find");
  a.key({ paste: "nothing here" });
  t.ok(draw().includes("No matches"));
  a.key("return");
  t.is(a.mode, "find");
  await a.leave();
});

test("finding a wrapped phrase brings its row into view on a narrow terminal", async (t) => {
  const a = create({ target: "Tall" });
  await a.join();
  a.session.log(
    "Aino",
    "words ".repeat(80) + "very long phrase " + "end ".repeat(70),
  );
  a.key("find");
  a.key({ paste: "very long phrase" });
  const frame = render(a, 38, 13, 1).join("\n");
  t.ok(frame.includes("very"));
  t.ok(frame.includes("▌"));
  await a.leave();
});

test("keep typing is optional, stays local to the room and protects shortcut letters", async (t) => {
  const a = create({ target: "Room" });
  await a.join();
  for (const k of ["/", ..."chat", "return", "h", "i", "return"]) a.key(k);
  t.ok(a.keepTyping);
  t.is(a.mode, "chat");
  for (const k of ["q", "m", "d", "return"]) a.key(k);
  t.is(a.session.history.at(-1).text, "qmd");
  t.is(a.session.mic, "On");
  a.key("typing");
  a.key("y");
  a.key("return");
  t.is(a.mode, "room");
  a.key("typing");
  await a.leave();
  t.absent(a.keepTyping);
});
test("long invites and abbreviated command searches keep the layout stable", (t) => {
  const a = create();
  const draw = () => render(a, 76, 26, 1);
  const y = draw().findIndex((l) => l.includes("Settings"));
  a.key({ paste: "a".repeat(98) });
  t.ok(draw()[y].includes("Settings"));
  t.ok(draw().some((l) => l.includes("a".repeat(55))));
  a.key("palette");
  const start = draw().caret;
  a.key({ paste: "/stng" });
  t.is(a.commands[0][0], "settings");
  t.is(draw().caret.split(";")[0], start.split(";")[0]);
  a.key("clear");
  a.key("end");
  t.is(a.choice, a.commands.length - 1);
  a.key("pageup");
  t.is(a.choice, 0);
  a.key("escape");
  t.is(a.target, "a".repeat(98));
});

test("name completion lists people sharing a name once", async (t) => {
  const a = create({ target: "Talk" });
  await a.join();
  a.session.people.push(
    { name: "Eeli", peerId: 20 },
    { name: "Eeli", peerId: 21 },
  );
  for (const k of ["return", "@", "e"]) a.key(k);
  t.alike(a.mention.names, ["Eeli"]);
  await a.leave();
});

test("narrow history shows a new message count only when there is one", async (t) => {
  const a = create({ target: "Talk" });
  await a.join();
  for (let i = 0; i < 40; i++) a.session.log("Aino", "line " + i);
  const draw = () => render(a, 38, 13, 1).join("\n");
  draw();
  a.key("pageup");
  t.ok(a.scroll);
  t.ok(draw().includes("↑ History  End ↓"));
  t.absent(draw().includes("0 new"));
  a.session.log("Peer", "incoming");
  t.ok(draw().includes("↑ 1 new  End ↓"));
  await a.leave();
});

test("message selection skips notices and stays on the same sender until eviction", async (t) => {
  const a = create({ target: "Test" });
  await a.join();
  const s = a.session;
  const draw = () => render(a, 38, 13, 1).join("\n");
  s.log("", "notice");
  s.log("Jussi", "hello");
  a.key("b");
  a.key("up");
  const selected = a.selectedMessage;
  t.is(selected.name, "Aino");
  t.ok(draw().includes("▌ Aino"));
  s.log("Other", "hello");
  t.ok(draw().includes("▌ Aino"));
  let copied;
  a.copyText = (text, cb) => {
    copied = text;
    cb(true);
  };
  a.key("y");
  t.is(copied, selected.text);
  t.ok(draw().includes("Message copied"));
  for (let i = 0; i < 160; i++) s.log("New", "other");
  a.key("r");
  t.is(a.mode, "messages");
  t.is(a.draft, "");
  a.key("down");
  a.key("r");
  t.is(a.draft, "@New ");
  await a.leave();
});

test("browse long messages across pages and terminal sizes without changing the draft", async (t) => {
  const a = create({ target: "Test" });
  await a.join();
  a.session.log("Aino", "first " + "words ".repeat(65) + "last");
  for (const key of [
    "return",
    "b",
    "r",
    "y",
    "?",
    "palette",
    ..."messages",
    "return",
  ]) {
    a.key(key);
  }
  const draw = (w = 38, h = 13) => render(a, w, h, 1).join("\n");
  t.ok(draw().includes("first"));
  for (let i = 0; i < 30; i++) {
    a.key("pagedown");
    draw();
  }
  t.ok(draw().includes("last"));
  t.ok(draw(100, 30).includes("first"));
  a.key("escape");
  t.is(a.mode, "chat");
  t.is(a.draft, "bry?");
  await a.leave();
});

test("quick reply parks a Unicode draft and restores it only after a successful send", async (t) => {
  const a = create({ target: "Test" });
  await a.join();
  const s = a.session;
  s.log("Guest", "own", true);
  for (const k of ["return", { paste: "a🚀b" }, "left", "escape", "r"]) {
    a.key(k);
  }
  t.is(a.draft, "@Aino ");
  t.ok(render(a, 38, 13, 1).join("").includes("Draft saved"));
  a.key({ paste: "ok" });
  a.key("stash");
  t.is(a.stashed.text, "a🚀b");
  s.demo = false;
  s.status = "Joined";
  s.people.length = 1;
  a.key("return");
  t.is(a.draft, "@Aino ok");
  t.is(a.stashed.text, "a🚀b");
  s.people.push({ name: "Aino", peerId: 1 });
  a.key("return");
  t.is(s.history.at(-1).text, "@Aino ok");
  t.is(a.mode, "chat");
  t.absent(a.stashed);
  a.key("!");
  t.is(a.draft, "a🚀!b");
  t.alike(a.sent, ["@Aino ok"]);
  await a.leave();
});

test("stash is room-local and independent of sent message recall", async (t) => {
  const a = create({ target: "Test" });
  await a.join();
  for (const k of [
    "return",
    "a",
    "return",
    "return",
    "x",
    "stash",
    "up",
    "down",
  ]) {
    a.key(k);
  }
  t.is(a.draft, "");
  t.is(a.stashed.text, "x");
  for (const k of ["/", ..."stash", "return"]) a.key(k);
  t.is(a.draft, "x");
  a.key("stash");
  a.key("escape");
  await a.leave();
  t.absent(a.stashed);
  a.target = "Next";
  await a.join();
  a.key("stash");
  t.is(a.draft, "");
  await a.leave();
});

test("help filters by keys and descriptions, folds, clears and resumes the editor", async (t) => {
  const a = create({ target: "Test" });
  await a.join();
  const draw = () => render(a, 38, 13, 1).join("\n");
  for (const k of [
    "return",
    "q",
    "left",
    "palette",
    ..."help",
    "return",
    { paste: "CTRL+S aside" },
  ]) {
    a.key(k);
  }
  t.ok(draw().includes("Stash / restore"));
  t.ok(draw().includes("1 / 1"));
  a.key("return");
  t.ok(draw().includes("Set one draft aside"));
  a.key("escape");
  t.ok(draw().includes("Esc Clear"));
  a.key("escape");
  a.key("end");
  t.ok(draw().includes("Leave / Quit"));
  a.key("m");
  a.key("q");
  t.ok(draw().includes("No match"));
  t.is(a.session.mic, "On");
  a.key("escape");
  a.key("escape");
  t.is(a.mode, "chat");
  t.is(a.draft, "q");
  t.is(a.cursor.draft, 0);
  await a.leave();
});

test("Q and Esc ask before ending a call, other keys keep working", async (t) => {
  let quits = 0;
  const a = create({ target: "Room" });
  a.quit = () => quits++;
  await a.join();
  const s = a.session;
  const draw = (w = 92, h = 20) => render(a, w, h, 1).join("\n");
  a.key("q");
  t.is(quits, 0);
  t.ok(draw().includes("Press Q/Y again to quit"));
  a.key("escape");
  t.is(a.session, s);
  t.absent(draw().includes("again to quit"));
  a.key("q");
  a.key("m");
  t.is(s.mic, "Muted");
  t.absent(a.confirm);
  a.key("y");
  t.is(quits, 0);
  a.key("q");
  a.key("Q");
  t.is(quits, 1);
  a.key("escape");
  t.ok(draw().includes("Press Esc/Y again to leave"));
  t.ok(draw(38, 13).includes("Esc/Y Leave"));
  a.key("return");
  a.key("escape");
  t.is(a.session, s, "holding a draft does not confirm leaving");
  a.key("escape");
  a.key("n");
  t.is(a.session, s);
  a.key("escape");
  a.key("interrupt");
  t.is(quits, 2);
  a.key("escape");
  await a.key("y");
  t.ok(s.closed);
  t.absent(a.session);
});

test("leaving alone is immediate unless the room is hosted", async (t) => {
  const a = create({ target: "Room" });
  const alone = async () => {
    a.target = "Room";
    await a.join();
    const s = a.session;
    s.demo = false;
    s.status = "Joined";
    s.people.length = 1;
    return s;
  };
  let s = await alone();
  s.room = { managed: { host: true }, networkStats: () => [], leave() {} };
  a.key("escape");
  t.is(a.session, s);
  for (const [w, h] of [
    [100, 20],
    [60, 20],
    [38, 13],
    [32, 7],
  ]) {
    const last = render(a, w, h, 1).join("\n");
    t.ok(/pauses/i.test(last) && last.includes("Esc/Y"), w + "x" + h);
  }
  await a.key("escape");
  t.ok(s.closed);
  s = await alone();
  await a.key("escape");
  t.ok(s.closed);
});

test("Esc in the lobby clears one step at a time and never quits", (t) => {
  const a = create({ target: "abc" });
  a.key("down");
  a.key("escape");
  t.is(a.lobbyIndex, -1);
  t.is(a.target, "abc");
  a.key("tab");
  a.key("escape");
  t.is(a.focus, 1);
  a.key("escape");
  t.is(a.target, "");
  a.key("escape");
  t.ok(render(a, 38, 13, 1).join("").includes("Ctrl+C to quit"));
  a.key("x");
  t.is(a.target, "x");
  t.is(a.notice, "");
});

test("lobby help opens from an empty field, F1 and the menu", async (t) => {
  const a = create({ demo: false });
  const draw = () => render(a, 80, 24, 1).join("\n");
  a.key("?");
  t.is(a.mode, "help");
  t.ok(draw().includes("Lobby help"));
  a.key({ paste: "/" });
  for (const name of ["host", "identity", "history", "friends", "counts"]) {
    t.ok(draw().includes("/" + name), name);
  }
  a.key("escape");
  a.key("escape");
  t.is(a.mode, "lobby");
  for (const k of ["a", "?"]) a.key(k);
  t.is(a.target, "a?");
  a.key("f1");
  t.is(a.mode, "help");
  a.key("escape");
  t.is(a.target, "a?");
  for (const k of ["palette", ..."help", "return"]) a.key(k);
  t.is(a.mode, "help");
  a.key("escape");
  a.options.demo = true;
  a.target = "Room";
  await a.join();
  a.key("return");
  a.key("f1");
  t.ok(draw().includes("Keyboard shortcuts"));
  a.key("escape");
  t.is(a.mode, "chat");
  await a.leave();
});

test("lobby lists moderated rooms once and starts one from the menu", async (t) => {
  const a = create({ demo: false, name: "Ada" });
  const hosted = [];
  a.join = (host) => hosted.push([host, a.target]);
  t.ok(render(a, 38, 13, 1).join("").includes("Host moderated room"));
  for (const k of ["down", "down", "return"]) a.key(k);
  t.is(hosted[0][0], true);
  t.is(hosted[0][1].length, 64);
  a.target = "";
  for (const k of ["palette", ..."host"]) a.key(k);
  t.is(a.commands.filter(([name]) => name === "host").length, 1);
  await a.key("return");
  t.is(hosted.length, 2);
  a.name = "";
  a.lobbyAction("host");
  t.is(hosted.length, 2);
  t.is(a.focus, 0);
});

test("only guessable room names show the public name warning", (t) => {
  const a = create({ demo: false });
  const shown = (w = 80) =>
    render(a, w, 24, 1).some((l) => /Public.*F2.*Enter Join/.test(l));
  t.absent(shown());
  a.key("p");
  for (const w of [38, 50, 64, 80, 120]) t.ok(shown(w), "width " + w);
  for (const text of [
    "a".repeat(64),
    "F".repeat(64),
    "paron://join/abc",
    "paron://host/abc",
  ]) {
    a.key("clear");
    a.key({ paste: text });
    t.absent(shown(), text.slice(0, 16));
  }
});
