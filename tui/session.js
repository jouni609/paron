const { EventEmitter } = require("node:events");
const crypto = require("node:crypto");
const Hotkeys = require("./hotkeys");

class Session extends EventEmitter {
  constructor(demo, backend) {
    super();
    this.demo = demo;
    this.backend = backend;
    this.stereo = true;
    this.people = [];
    this.history = [];
    this.active = new Map();
    this.activeTimers = new Map();
    this.status = "Connecting";
    this.mic = "Off";
    this.vad = 150;
    this.deaf = false;
    this.volumes = new Map();
    this.bitrate = 48000;
    this.code = "";
  }
  changed() {
    if (!this.closed) this.emit("change");
  }
  log(name, text, mine = false) {
    const time = new Date().toTimeString().slice(0, 5);
    this.history.push({
      mine,
      name: String(name || "").slice(0, 64),
      text: String(text ?? "").slice(0, 2048),
      time,
    });
    if (this.history.length > 160) this.history.shift();
    this.changed();
  }
  clearSpeak(id) {
    clearTimeout(this.activeTimers.get(id));
    this.activeTimers.delete(id);
    this.active.delete(id);
  }
  speak(id) {
    if (this.closed) return;
    const fresh = !this.active.has(id);
    this.active.set(id, Date.now() + 550);
    if (!fresh) return;
    this.changed();
    const expire = () => {
      this.activeTimers.delete(id);
      if (this.closed || !this.active.has(id)) return;
      const left = this.active.get(id) - Date.now();
      if (left > 0) {
        const timer = setTimeout(expire, left);
        timer.unref();
        this.activeTimers.set(id, timer);
        return;
      }
      this.active.delete(id);
      this.changed();
    };
    const timer = setTimeout(expire, 550);
    timer.unref();
    this.activeTimers.set(id, timer);
  }
  async start(name, target, textOnly, bootstrap) {
    this.name = name;
    this.title = /^[a-f0-9]{64}$/i.test(target)
      ? "Room " + target.slice(0, 6)
      : target;
    if (this.demo) {
      this.status = "Demo";
      this.mic = "On";
      this.code = "Demo only - no network";
      this.people = [name, "Aino", "Eeli", "Noora"].map((n, i) => ({
        name: n,
        peerId: i,
        isSelf: i === 0,
        isMuted: i === 3,
      }));
      this.active.set(1, Infinity);
      this.log("", "You joined " + this.title);
      this.log("Eeli", "Ready for one more round?");
      this.log("Aino", "Give me a minute.");
      return;
    }
    const Room = require("../lib/room");
    const room = (this.room = new Room({ name, isMuted: true, bootstrap }));
    const refresh = () => {
      this.people = room.getMembers();
      this.syncCapture();
      this.changed();
    };
    room.on("peer-join", (p) => {
      if (p.restored) {
        this.audio?.removePeer(p.peerId);
        const volume = this.volumes.get(p.peerId);
        if (volume !== undefined) {
          this.audio?.mixer.volume(p.peerId, volume / 100);
        }
      }
      refresh();
      this.log("", p.name + (p.restored ? " reconnected" : " joined"));
    });
    room.on("peer-leave", (p) => {
      if (this.keys?.ptt && !room.peers.size) {
        this.keys.waitForRelease = true;
        this.setTalking(false);
      }
      if (!room.recovering.has(p.peerId)) this.volumes.delete(p.peerId);
      this.clearSpeak(p.peerId);
      this.audio?.removePeer(p.peerId);
      refresh();
      this.log(
        "",
        p.name + (room.recovering.has(p.peerId) ? " disconnected" : " left"),
      );
    });
    room.on("peer-state", refresh);
    room.on("self-state", refresh);
    room.on("chat", (m) => this.log(m.name, m.text));
    room.on("network", () => this.emit("network"));
    room.on("recovery-expired", (id) => {
      this.volumes.delete(id);
      this.changed();
    });
    room.on("audio", ({ peerId, data, target }) => {
      this.speak(peerId);
      if (!this.deaf && this.audio?.running) {
        try {
          this.audio.receiveOpus(peerId, data, target);
        } catch {
          this.audio.removePeer(peerId);
        }
      }
    });
    refresh();
    await room.join(target);
    if (this.closed) return;
    this.status = "Joined";
    this.code = room.roomCode;
    this.mic = "Text only";
    if (!textOnly) this.openAudio();
    this.changed();
  }
  openAudio(preferences) {
    const room = this.room;
    const Audio = require("../lib/audio");
    const audio = (this.audio = new Audio({
      backend: this.backend,
      stereo: this.stereo,
      preferences,
      bitrate: this.bitrate,
      isMuted: true,
      vadThreshold: this.vad,
    }));
    audio.on("opus", (data) => {
      if (this.keys?.ptt) this.keys.poll();
      if (this.closed || room.isMuted || this.audio !== audio) return;
      this.speak(room.peerId);
      room.broadcastAudio(data);
    });
    audio.on("warn", (msg) => this.log("", msg));
    audio.on("error", (err) => {
      if (this.closed || this.audio !== audio) return;
      this.stopKeys();
      this.mic = "Audio error";
      room.setMute(true);
      audio.stop();
      this.log("", err.message);
    });
    if (!audio.start()) return false;
    this.mic = "Muted";
    for (const [id, level] of this.volumes) audio.mixer.volume(id, level / 100);
    this.changed();
    return true;
  }
  async switchDevices(preferences) {
    if (this.closed || !this.audio || this.switching) {
      throw new Error("Audio unavailable");
    }
    const previous = this.audio;
    this.stopKeys();
    this.switching = true;
    this.previousAudio = previous;
    this.mic = "Switching";
    this.room.setMute(true);
    this.audio = null;
    try {
      await previous.close();
      this.previousAudio = null;
      if (this.closed) throw new Error("Session closed");
      if (!this.openAudio(preferences)) {
        await this.audio.close();
        if (!this.closed) this.openAudio(previous.preferences);
        throw new Error("Device switch failed. Check chat for details.");
      }
    } finally {
      this.previousAudio = null;
      this.switching = false;
      this.changed();
    }
  }
  syncCapture() {
    // Keep the user's mute intent independent of local encoder suspension.
    this.audio?.setMute(this.mic !== "On" || !this.canSend);
  }
  toggleSound() {
    this.deaf = !this.deaf;
    if (this.deaf) this.audio?.mixer.flush();
  }
  get micLabel() {
    if (!this.keys?.ptt) return this.mic;
    return this.keys.locked
      ? "Locked"
      : this.mic === "On"
        ? "Talking"
        : "Hold F8";
  }
  stopKeys() {
    if (!this.keys) return;
    this.keys.stop();
    this.keys = null;
    this.setTalking(false);
    this.audio?.setVAD(this.vad);
    this.changed();
  }
  toggleKeys(ptt, read) {
    if (!this.audio?.running || this.closed) return;
    const disable = this.keys?.ptt === ptt;
    this.stopKeys();
    if (disable) return;
    if (ptt) this.setTalking(false);
    try {
      this.keys = new Hotkeys(this, ptt, read);
      if (ptt) {
        this.audio.setVAD(0);
      }
      this.log(
        "",
        (ptt ? "F8 hold to talk   " : "") + "F9 mute   F10 sound   (global)",
      );
    } catch {
      this.stopKeys();
      this.log("", "Windows hotkeys unavailable. Check the native keys build.");
    }
  }
  adjustVolume(id, delta) {
    const percent = Math.max(
      0,
      Math.min(200, (this.volumes.get(id) ?? 100) + delta),
    );
    this.volumes.set(id, percent);
    this.audio?.mixer.volume(id, percent / 100);
    this.changed();
  }
  mute() {
    if (this.keys?.ptt) {
      this.keys.locked = !this.keys.locked;
      this.keys.waitForRelease = true;
      this.setTalking(false);
      this.changed();
      return;
    }
    this.setTalking(this.mic !== "On");
  }
  setTalking(open) {
    if (!["On", "Muted"].includes(this.mic)) return;
    if ((this.mic === "On") === open) return;
    const muted = !open;
    this.mic = muted ? "Muted" : "On";
    if (muted) this.audio?.setMute(true);
    this.room?.setMute(muted);
    if (this.people[0]) this.people[0].isMuted = muted;
    this.changed();
  }
  get canSend() {
    return this.demo || (this.status === "Joined" && this.people.length > 1);
  }
  send(text) {
    if (!this.canSend) return false;
    this.room?.broadcastChat(text);
    this.log(this.name, text, true);
    return true;
  }
  async close() {
    if (this.closed) return;
    this.stopKeys();
    this.closed = true;
    for (const timer of this.activeTimers.values()) clearTimeout(timer);
    this.activeTimers.clear();
    this.active.clear();
    await Promise.all([
      this.previousAudio?.close(),
      this.audio?.close(),
      this.room?.leave(),
    ]);
  }
}
function randomRoom() {
  return crypto.randomBytes(32).toString("hex");
}
module.exports = { Session, randomRoom };
