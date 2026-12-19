"use strict";
const { runPanel } = require("../tui/terminal");
const MicTest = require("../tui/audio-settings");
if (require.main === module) {
  if (!process.stdin.isTTY || !process.stdout.isTTY) {
    console.error("Open the mic test in an interactive terminal.");
    process.exitCode = 1;
  } else {
    runPanel(
      (paint, quit) => new MicTest(paint, quit),
      !process.argv.includes("--no-mouse"),
    );
  }
}
module.exports = MicTest;
