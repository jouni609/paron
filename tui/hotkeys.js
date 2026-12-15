"use strict";

function windowsButtons() {
  if (process.platform !== "win32") throw new Error("Windows required");
  return require(
    require("node:path").join(__dirname, "../out/keys/paron_keys.node"),
  ).buttons;
}

class Hotkeys {
  constructor(session, ptt, read = windowsButtons()) {
    this.session = session;
    this.read = read;
    this.ptt = ptt;
    this.locked = false;
    this.previous = read();
    this.waitForRelease = !!(this.previous & 1);
    this.timer = setInterval(() => this.poll(), ptt ? 15 : 40);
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
