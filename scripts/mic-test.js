"use strict";
const { listen, diff } = require("../tui/terminal");
const MicTest = require("../tui/audio-settings");
function main() {
  const { stdin, stdout } = process;
  if (!stdin.isTTY || !stdout.isTTY) {
    console.error("Open the mic test in an interactive terminal.");
    process.exitCode = 1;
    return;
  }
  let previous = [],
    closed = false;
  const test = new MicTest(paint, quit);
  function paint() {
    if (closed) return;
    const next = test.render(
      stdout.columns,
      stdout.rows,
      process.env.NO_COLOR === undefined ? stdout.getColorDepth() : 1,
    );
    stdout.write(diff(previous, next));
    previous = next;
  }
  stdout.write("\x1b[?1049h\x1b[?25l\x1b[2J");
  const detach = listen(
    stdin,
    stdout,
    (k) => {
      if (
        (stdout.columns >= 38 && stdout.rows >= 14) ||
        ["q", "Q", "interrupt", "escape"].includes(k)
      ) {
        test.key(k);
      }
    },
    () => {
      stdout.write("\x1b[?25l");
      previous = [];
      paint();
    },
    { frame: () => previous, mouse: !process.argv.includes("--no-mouse") },
  );
  function quit() {
    if (closed) return;
    closed = true;
    detach();
    stdout.write("\x1b[0m\x1b[?25h\x1b[?1049l");
    test.finish("");
  }
  process.once("exit", quit);
  process.once("SIGINT", quit);
  process.once("SIGTERM", quit);
  paint();
}
if (require.main === module) main();
module.exports = MicTest;
