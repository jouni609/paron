"use strict";

function windowsButtons(key) {
  if (process.platform !== "win32") throw new Error("Windows required");
  const native = require(
    require("node:path").join(__dirname, "../out/keys/paron_keys.node"),
  );
  if (key !== 8 && !native.selectableButtons) {
    throw Error("Update the keys module");
  }
  return () => native.buttons(key);
}

class Hotkeys {
  constructor(session, mode, read = windowsButtons(session.talkKey)) {
    this.session = session;
    this.read = read;
    this.ptt = mode === true;
    this.ptm = mode === "ptm";
    this.restoreMic = false;
    this.locked = false;
    this.previous = read();
    this.waitForRelease = !!(this.previous & 1);
    this.timer = setInterval(() => this.poll(), mode ? 15 : 40);
    this.timer.unref();
  }
  poll() {
    try {
      const mask = this.read();
      const pressed = mask & ~this.previous;
      this.previous = mask;
      if (!(mask & 1)) this.waitForRelease = false;
      else if (!this.session.canSend) this.waitForRelease = true;
      if (pressed & 2) this.session.mute();
      if (pressed & 4) this.session.toggleSound();
      if (this.ptm) {
        if (mask & 1) {
          if (this.session.mic === "On") {
            this.restoreMic = this.session.canSend;
            this.session.setTalking(false);
          }
        } else if (this.restoreMic) {
          this.restoreMic = false;
          if (this.session.canSend) this.session.setTalking(true);
        }
      }
      if (this.ptt) {
        const open =
          !!(mask & 1) &&
          !this.locked &&
          !this.waitForRelease &&
          this.session.canSend;
        this.session.setTalking(open);
      }
    } catch {
      this.session.stopKeys();
      this.session.log("", "Hotkeys unavailable. Microphone muted.");
    }
  }
  stop() {
    clearInterval(this.timer);
  }
}
module.exports = Hotkeys;
Hotkeys.choices = [8, 7, 11, 12];
