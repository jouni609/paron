const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const { parseArgs } = require("node:util");
const { listen, diff } = require("./terminal");
const { highlight } = require("./screen");
const { render } = require("./view");
const App = require("./app");
const { randomUUID } = require("node:crypto");
if (process.argv.length === 3 && process.argv[2] === "--self-test") {
  require("./self-test")();
  process.exit(0);
}
const { values } = parseArgs({
  options: {
    demo: { type: "boolean" },
    truecolor: { type: "boolean" },
    name: { type: "string", short: "n" },
    join: { type: "string", short: "j" },
    "no-audio": { type: "boolean" },
    mono: { type: "boolean" },
    "no-mouse": { type: "boolean" },
    theme: { type: "string" },
  },
});
const { stdin: input, stdout: output } = process;
const file = path.join(os.homedir(), ".paron", "tui.json");
let settings = {};
try {
  settings = JSON.parse(fs.readFileSync(file, "utf8")) || {};
} catch {}
function save(data) {
  if (values.demo) return;
  const tmp = file + "." + process.pid + ".tmp";
  try {
    const next = { ...settings, ...data };
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(tmp, JSON.stringify(next), {
      mode: 0o600,
    });
    fs.renameSync(tmp, file);
    settings = next;
  } catch {
    try {
      fs.unlinkSync(tmp);
    } catch {}
    if (app.session) app.session.log("", "Could not save preferences");
    else app.error = "Could not save preferences";
    return false;
  }
}
let frame = [],
  pointer = null,
  dirty = true,
  before = [],
  blocked = false,
  pending = false,
  done = false,
  detach;
const depth =
  process.env.NO_COLOR !== undefined
    ? 1
    : values.truecolor
      ? 24
      : output.getColorDepth?.() || 1;
function paint() {
  dirty = true;
  schedule();
}
function schedule() {
  if (done || pending || blocked) return;
  pending = true;
  setImmediate(() => {
    pending = false;
    if (done) return;
    if (dirty) frame = render(app, output.columns, output.rows, depth);
    dirty = false;
    const lines = highlight(frame, pointer, app.theme, depth);
    const change = diff(before, lines);
    before = lines;
    // A slow terminal only needs the latest pending frame after draining.
    if (change && !output.write(change)) {
      blocked = true;
      output.once("drain", () => {
        blocked = false;
        schedule();
      });
    }
  });
}
function restore() {
  if (!detach) return;
  const stop = detach;
  detach = null;
  try {
    stop();
  } finally {
    output.write("\x1b[0m\x1b[?25h\x1b[?1049l");
  }
}
async function quit() {
  if (done) return;
  done = true;
  const picker = app.picker;
  picker?.finish("", true);
  app.stopCounts?.();
  restore();
  await Promise.all([
    picker?.closing,
    app.closing,
    app.countClose,
    app.session?.close(),
  ]);
}
let profile;
if (!values.demo) {
  try {
    profile = new (require("./profile"))(path.dirname(file));
  } catch {
    console.error(
      "Cannot load ~/.paron/contacts.json. Check the file or move it aside before restarting.",
    );
    process.exit(1);
  }
}
const app = new App(
  {
    profile,
    demo: !!values.demo,
    mouse: !values["no-mouse"],
    textOnly: values["no-audio"],
    mono: !!values.mono,
    skipAudio: settings.skipAudio === true,
    setup:
      !values.demo &&
      !values.join &&
      !(typeof settings.name === "string" && settings.name.trim()),
    name: values.name || (values.demo ? "Makke" : settings.name || "Guest"),
    profileId:
      typeof settings.profileId === "string"
        ? settings.profileId
        : randomUUID(),
    favorites: values.demo ? [] : settings.favorites,
    compact: !values.demo && settings.compact === true,
    target: values.join || (values.demo ? "peliporukka" : ""),
    theme: values.theme || settings.theme,
    vad: settings.vad,
    bitrate: settings.bitrate,
    talkKey: settings.talkKey,
    hotkeyMode: settings.hotkeyMode,
    alerts: settings.alerts === true,
    avatars: settings.avatars === true,
  },
  paint,
  quit,
  save,
);
if (!input.isTTY || !output.isTTY) {
  console.error("Paron TUI requires an interactive terminal.");
  process.exitCode = 1;
} else {
  process.once("exit", restore);
  process.once("SIGINT", quit);
  process.once("SIGTERM", quit);
  process.once("uncaughtExceptionMonitor", restore);
  output.write("\x1b[?1049h\x1b[?25l\x1b[2J");
  detach = listen(
    input,
    output,
    (k) => {
      if (pointer) {
        pointer = null;
        schedule();
      }
      if (output.columns < 38 || output.rows < (app.picker ? 14 : 13)) {
        if (
          app.mode === "room" &&
          output.columns >= 32 &&
          output.rows >= 7 &&
          ["m", "d", "escape", "up", "down"].includes(String(k).toLowerCase())
        ) {
          return app.key(k);
        }
        if (app.picker && k === "escape") return app.key(k);
        if (["q", "Q", "interrupt"].includes(k)) quit();
        return;
      }
      app.key(k);
    },
    () => {
      // Invalidate all rows without flashing an empty alternate screen.
      frame = [];
      const caret = before.caret;
      before = [];
      before.caret = caret;
      pointer = null;
      paint();
    },
    {
      frame: () => frame,
      hover(point) {
        const a = pointer && frame.hover?.(pointer);
        const b = point && frame.hover?.(point);
        pointer = point;
        if (a?.x !== b?.x || a?.y !== b?.y || a?.w !== b?.w) schedule();
      },
      mouse: app.options.mouse,
      mouseChanged(enabled) {
        pointer = null;
        app.options.mouse = enabled;
        paint();
      },
    },
  );
  if (app.target) app.join();
  paint();
}
