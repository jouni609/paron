const { EventEmitter } = require("node:events");
const crypto = require("node:crypto");
const Hotkeys = require("./hotkeys");
const social = require("./social");
const activities = require("./activities");
const Transfers = require("./transfers");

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
    this.pans = new Map();
    this.focusId = null;
    this.talkKey = 8;
    this.hotkeyMode = "off";
    this.alerts = false;
    this.levels = new Map();
    this.peaks = new Map();
    this.warningUntil = 0;
    this.started = null;
    this.bitrate = 48000;
    this.code = "";
  }
  changed() {
    if (!this.closed) this.emit("change");
  }
  get duration() {
    if (this.started === null) return "";
    const seconds = Math.max(0, Math.floor((Date.now() - this.started) / 1000));
    return [
      Math.floor(seconds / 3600),
      Math.floor(seconds / 60) % 60,
      seconds % 60,
    ]
      .map((n) => String(n).padStart(2, "0"))
      .join(":");
  }
  updateMeters() {
    const now = Date.now();
    activities.tick(this, now);
    if (this.callRequest?.expires <= now) {
      this.callRequest = null;
      this.log("", "Call request expired");
    }
    const audio = this.audio;
    if (
      audio?.running &&
      audio.backend?.name === "portaudio" &&
      audio.clock.now() - Math.min(audio.lastCapture, audio.lastPlayback) > 4000
    ) {
      audio.emit("error", new Error("Audio device stopped responding."));
    }
    const duration = this.duration;
    let dirty = duration !== this.lastDuration;
    this.lastDuration = duration;
    for (const { peerId } of this.people) {
      const rms = this.peaks.get(peerId) || 0;
      const level = Math.max(
        0,
        Math.min(12, Math.round(12 + 4 * Math.log10((rms || 1) / 32768))),
      );
      if (level !== (this.levels.get(peerId) || 0)) dirty = true;
      this.levels.set(peerId, level);
    }
    const loud =
      this.mic === "Muted" &&
      this.canSend &&
      !this.keys?.ptt &&
      !this.keys?.ptm &&
      this.peaks.get(this.room.peerId) > Math.max(350, this.vad);
    this.loudTicks = loud ? (this.loudTicks || 0) + 1 : 0;
    if (this.loudTicks >= 3) this.warningUntil = now + 1500;
    const warning = this.warningUntil > now;
    if (this.warning !== warning) dirty = true;
    this.warning = warning;
    this.peaks.clear();
    if (dirty) this.changed();
  }
  meter(id, width) {
    const level =
      this.demo && this.active.has(id) ? 8 : this.levels.get(id) || 0;
    const filled = Math.ceil((level * width) / 12);
    return "▰".repeat(filled) + "·".repeat(width - filled);
  }
  log(name, text, mine = false, details = {}) {
    const time = new Date().toTimeString().slice(0, 5);
    const message = {
      ...details,
      mine,
      name: String(name || "").slice(0, 64),
      text: String(text ?? "").slice(0, 2048),
      time,
    };
    this.history.push(message);
    if (this.history.length > 160) this.history.shift();
    this.profile?.queue(this, message);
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
    this.title = /^paron:\/\/host\//.test(target)
      ? "Hosted room"
      : /^[a-f0-9]{64}$/i.test(target)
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
    this.transfers = new Transfers(
      this,
      require("node:path").join(
        this.profile?.dir ||
          require("node:path").join(require("node:os").homedir(), ".paron"),
        "downloads",
      ),
    );
    const Room = require("../lib/room");
    const room = (this.room = new Room({
      name,
      isMuted: true,
      bootstrap,
      seed: this.profile?.seed,
      host: this.host,
      listening: !textOnly,
    }));
    const refresh = () => {
      this.people = room.getMembers();
      if (this.people.length === 1) this.started = null;
      else this.started ??= Date.now();
      this.syncCapture();
      this.changed();
    };
    room.on("notice", (msg) => this.log("", msg));
    room.on("channel", (channel) => {
      const wasPrivate = !!room.voiceTarget;
      if (wasPrivate || this.callRequest) social.hangup(this, !!channel);
      if (!wasPrivate) social.resetVoice(this);
      if (channel) this.log("", "Voice · " + channel + " · mic muted");
    });
    room.on("roster", () => {
      const h = room.managed;
      if (this.pin !== h.pin && h.pin) this.log("", "Pinned · " + h.pin);
      if (this.topicText !== h.topicText && h.topicText) {
        this.log("", "Topic · " + h.topicText);
      }
      this.pin = h.pin;
      this.topicText = h.topicText;
      if (
        h.local &&
        ((room.voiceTarget &&
          room.peers.get(room.voiceTarget.peerId) === room.voiceTarget &&
          !h.sameChannel(room.voiceTarget)) ||
          (this.callRequest && !h.sameChannel(this.callRequest.peer)))
      ) {
        const peerName = (room.voiceTarget || this.callRequest.peer).name;
        social.hangup(this, true);
        this.log("", peerName + " switched voice channel");
      }
      if (this.audio) {
        for (const p of room.peers.values()) {
          if (!h.sameChannel(p) && this.audio.mixer.inputs.has(p.peerId)) {
            this.audio.removePeer(p.peerId);
            this.applyMix(p.peerId);
          }
        }
      }
      refresh();
    });
    room.on("peer-join", (p) => {
      if (
        this.room.voiceTarget &&
        this.room.voiceTarget.peerId === p.peerId &&
        this.room.voiceTarget !== p
      ) {
        social.depart(this, this.room.voiceTarget);
      }
      const friend = this.profile?.data.friends[p.key];
      if (friend && p.persistent) {
        if (
          Number.isFinite(friend.volume) &&
          friend.volume >= 0 &&
          friend.volume <= 200
        ) {
          this.volumes.set(p.peerId, friend.volume);
        }
        if (Number.isFinite(friend.pan) && Math.abs(friend.pan) <= 100) {
          this.pans.set(p.peerId, friend.pan);
        }
      }
      if (p.restored) {
        this.audio?.removePeer(p.peerId);
      }
      this.applyMix(p.peerId);
      if (this.alerts && !this.deaf && !p.restored) this.audio?.notify(true);
      refresh();
      this.log("", p.name + (p.restored ? " reconnected" : " joined"));
    });
    room.on("peer-leave", (p) => {
      social.depart(this, p);
      this.transfers.expire(p);
      if (this.keys?.ptt && !room.peers.size) {
        this.keys.waitForRelease = true;
        this.setTalking(false);
      }
      if (this.keys?.ptm && !room.peers.size) this.keys.restoreMic = false;
      if (this.alerts && !this.deaf && !this.closed) this.audio?.notify(false);
      if (!room.recovering.has(p.peerId)) {
        this.volumes.delete(p.peerId);
        this.pans.delete(p.peerId);
      }
      this.levels.delete(p.peerId);
      this.peaks.delete(p.peerId);
      this.clearSpeak(p.peerId);
      this.audio?.removePeer(p.peerId);
      refresh();
      if (this.focusId === p.peerId) this.focus(null);
      this.log(
        "",
        p.name + (room.recovering.has(p.peerId) ? " disconnected" : " left"),
      );
    });
    room.on("peer-state", refresh);
    room.on("self-state", refresh);
    room.on("action", (p, a) => {
      social.incoming(this, p, a);
      activities.incoming(this, p, a);
      try {
        this.transfers.receive(p, a);
      } catch (error) {
        this.log("", error.message);
      }
    });
    room.on("chat", (m) => {
      const mention = m.text.toLowerCase().includes("@" + name.toLowerCase());
      if (mention) this.log("", m.name + " mentioned you · /mentions");
      this.log(m.name, m.text, false, { id: m.id, key: m.key, mention });
    });
    room.on("network", () => this.emit("network"));
    room.on("recovery-expired", (id) => {
      this.volumes.delete(id);
      this.pans.delete(id);
      this.changed();
    });
    room.on("audio", ({ peerId, data, target, missing, recovered }) => {
      this.speak(peerId);
      if (
        !this.deaf &&
        this.audio?.running &&
        (!this.privateCall || room.peers.get(peerId) === room.voiceTarget)
      ) {
        try {
          this.audio.receiveOpus(peerId, data, target, missing, recovered);
        } catch {
          this.audio.removePeer(peerId);
        }
      }
    });
    refresh();
    await room.join(target);
    if (this.closed) return;
    this.status = "Joined";
    this.meterTimer = setInterval(() => this.updateMeters(), 125);
    this.meterTimer.unref();
    this.code = room.roomCode;
    if (room.managed) this.title = room.roomName;
    refresh();
    if (this.profile) {
      try {
        this.history = [
          ...this.profile.restore(this.code),
          ...this.history,
        ].slice(-160);
      } catch {
        this.log("", "Local history unavailable");
      }
    }
    this.mic = "Text only";
    if (!textOnly) this.openAudio();
    this.changed();
  }
  openAudio(preferences, recovering = false) {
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
    audio.on("level", (id, rms) => {
      id ??= room.peerId;
      if (rms > (this.peaks.get(id) || 0)) this.peaks.set(id, rms);
    });
    audio.on("opus", (data) => {
      if (this.keys?.ptt || this.keys?.ptm) this.keys.poll();
      if (this.closed || room.isMuted || this.audio !== audio) return;
      this.speak(room.peerId);
      room.broadcastAudio(data);
    });
    audio.on("warn", (msg) => this.log("", msg));
    audio.on("error", (err) => {
      if (this.closed || this.audio !== audio || audio.failed) return;
      audio.failed = true;
      const retry =
        audio.running && audio.preferences?.input && audio.preferences?.output;
      this.stopKeys();
      this.mic = "Audio error";
      room.setListening?.(false);
      room.setMute(true);
      audio.stop();
      if (!recovering || retry) {
        this.log("", err.message + " F5 to select devices.");
      }
      if (retry) this.scheduleRecovery(audio, 0);
    });
    if (!audio.start()) return false;
    room.setListening?.(true);
    this.mic = "Muted";
    if (this.hotkeyMode !== "off") this.toggleKeys(this.hotkeyMode);
    for (const id of new Set([
      ...this.volumes.keys(),
      ...this.pans.keys(),
      ...this.people.slice(1).map((p) => p.peerId),
    ])) {
      this.applyMix(id);
    }
    this.changed();
    return true;
  }
  scheduleRecovery(audio, attempt) {
    clearTimeout(this.retryTimer);
    if (this.closed || this.audio !== audio || attempt >= 6) {
      if (!this.closed && this.audio === audio) {
        this.log("", "Audio still unavailable. Press F5 to select devices.");
      }
      return;
    }
    this.retryTimer = setTimeout(
      async () => {
        if (this.closed || this.audio !== audio || this.switching) return;
        try {
          await audio.close();
          if (this.closed || this.audio !== audio || this.switching) return;
          // Audio.start resolves both saved names and host APIs against fresh IDs.
          if (this.openAudio(audio.preferences, true)) {
            this.log(
              "",
              "Audio restored · Mic muted · " +
                audio.preferences.input.name +
                " / " +
                audio.preferences.output.name,
            );
            return;
          }
        } catch {
          if (this.closed || this.audio !== audio) return;
        }
        this.scheduleRecovery(this.audio, attempt + 1);
      },
      attempt === 0 ? 1500 : 5000,
    );
    this.retryTimer.unref();
  }
  async switchDevices(preferences) {
    if (!this.closed && this.status === "Connecting" && this.mic === "Off") {
      throw new Error("Wait for the room to connect and try again.");
    }
    if (this.closed || !this.room || this.switching) {
      throw new Error("Audio unavailable");
    }
    const previous = this.audio;
    clearTimeout(this.retryTimer);
    this.stopKeys();
    this.switching = true;
    this.previousAudio = previous;
    this.mic = "Switching";
    this.room.setMute(true);
    this.audio = null;
    try {
      await previous?.close();
      this.previousAudio = null;
      if (this.closed) throw new Error("Session closed");
      try {
        if (!this.openAudio(preferences)) {
          throw new Error("Device switch failed. Check chat for details.");
        }
      } catch (error) {
        await this.audio?.close();
        if (!this.closed) {
          if (previous) this.openAudio(previous.preferences);
          else {
            this.audio = null;
            this.room.setListening?.(false);
            this.mic = "Text only";
          }
        }
        throw error;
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
  cue(event) {
    if ((this.keys || this.alerts) && (!this.deaf || event === "deafOn")) {
      this.audio?.notify?.(event);
    }
  }
  toggleSound() {
    this.deaf = !this.deaf;
    if (this.deaf && this.audio) {
      this.audio.click = null;
      this.audio.mixer.flush();
    }
    this.cue(this.deaf ? "deafOn" : "deafOff");
    this.changed();
  }
  get holdKey() {
    return Hotkeys.label(this.talkKey);
  }
  get micLabel() {
    if (!this.keys?.ptt) return this.mic;
    return this.keys.locked
      ? "Locked"
      : this.mic === "On"
        ? "Talking"
        : "Hold " + this.holdKey;
  }
  stopKeys() {
    if (!this.keys) return;
    this.keys.stop();
    this.keys = null;
    this.setTalking(false);
    this.audio?.setVAD(this.vad);
    this.changed();
  }
  toggleKeys(mode, read) {
    if (mode === "ptt") mode = true;
    if (mode === "hotkeys") mode = false;
    if (!this.audio?.running || this.closed) return;
    const disable =
      this.keys &&
      (mode === "ptm"
        ? this.keys.ptm
        : !this.keys.ptm && this.keys.ptt === mode);
    this.stopKeys();
    if (disable) return;
    if (mode === true) this.setTalking(false);
    try {
      this.keys = new Hotkeys(this, mode, read);
      if (mode === true) {
        this.audio.setVAD(0);
      }
      if (mode === "ptm") this.keys.poll();
      if (!this.keys) return;
      this.log(
        "",
        (mode
          ? this.holdKey +
            (mode === "ptm" ? " hold to mute   " : " hold to talk   ")
          : "") + "F9 mute   F10 sound   (global)",
      );
    } catch {
      this.stopKeys();
      this.setTalking(false);
      this.log("", "Windows hotkeys unavailable. Check the native keys build.");
    }
  }
  applyMix(id) {
    const mixer = this.audio?.mixer;
    if (!mixer) return;
    const gain = (this.volumes.get(id) ?? 100) / 100;
    const duck = this.focusId !== null && this.focusId !== id;
    if (duck || this.volumes.has(id) || mixer.inputs.has(id)) {
      mixer.volume(id, duck ? gain * 0.3 : gain);
    }
    if (this.pans.has(id)) mixer.pan(id, this.pans.get(id) / 100);
  }
  focus(id) {
    this.focusId = id === this.focusId ? null : id;
    for (const p of this.people.slice(1)) this.applyMix(p.peerId);
    this.changed();
  }
  pan(id) {
    return (
      this.pans.get(id) ??
      Math.round(
        100 *
          (this.audio?.mixer.position(this.audio.mixer.inputs.get(id)) ?? 0),
      )
    );
  }
  setPan(id, value) {
    if (value === undefined) this.pans.delete(id);
    else this.pans.set(id, Math.min(100, Math.max(-100, value)));
    this.audio?.mixer.pan(
      id,
      value === undefined ? undefined : this.pans.get(id) / 100,
    );
    this.saveMix(id);
    this.changed();
  }
  saveMix(id) {
    const peer = this.room?.peers?.get(id);
    const friend = peer?.persistent && this.profile?.data.friends[peer.key];
    if (!friend) return;
    friend.volume = this.volumes.get(id) ?? 100;
    friend.pan = this.pans.get(id);
    try {
      this.profile.save();
    } catch {
      this.log("", "Could not save listening settings");
    }
  }
  adjustVolume(id, delta) {
    const percent = Math.max(
      0,
      Math.min(200, (this.volumes.get(id) ?? 100) + delta),
    );
    this.volumes.set(id, percent);
    this.saveMix(id);
    this.applyMix(id);
    this.changed();
  }
  mute() {
    if (
      this.keys?.ptm &&
      (this.keys.restoreMic || (this.keys.previous & 1) !== 0)
    ) {
      this.keys.restoreMic = false;
      if (this.mic !== "On") this.cue("micOff");
      this.setTalking(false);
      return;
    }
    if (this.keys?.ptt) {
      this.keys.locked = !this.keys.locked;
      if (this.mic !== "On") this.cue(this.keys.locked ? "micOff" : "alert");
      this.keys.waitForRelease = true;
      this.setTalking(false);
      this.changed();
      return;
    }
    this.setTalking(this.mic !== "On");
  }
  setTalking(open) {
    if (open) {
      let reason;
      if (this.room?.managed && !this.room.managed.local) {
        reason = "Waiting for room admission";
      } else if (this.callRequest && !this.callRequest.incoming) {
        reason = "Waiting for call answer";
      } else if (
        this.room?.voiceTarget &&
        this.room.peers.get(this.room.voiceTarget.peerId) !==
          this.room.voiceTarget
      ) {
        reason = "Private peer left · use /hangup";
      }
      if (reason) {
        if (this.keys?.ptt) this.keys.waitForRelease = true;
        this.cue("alert");
        this.log("", reason);
        return;
      }
    }
    if (!["On", "Muted"].includes(this.mic)) return;
    if ((this.mic === "On") === open) return;
    const muted = !open;
    this.mic = muted ? "Muted" : "On";
    this.cue(muted ? "micOff" : "micOn");
    this.warningUntil = this.loudTicks = 0;
    this.warning = false;
    if (muted) this.audio?.setMute(true);
    if (this.room && this.room.isMuted !== muted) this.room.setMute(muted);
    if (this.people[0]) this.people[0].isMuted = muted;
    this.changed();
  }
  get canSend() {
    return this.demo || (this.status === "Joined" && this.people.length > 1);
  }
  send(text) {
    if (!this.canSend) return false;
    const sent = this.room?.broadcastChat(text);
    this.log(this.name, text, true, {
      id: sent?.id,
      key: this.room?.publicKey,
    });
    return true;
  }
  async close() {
    if (this.closed) return;
    clearInterval(this.meterTimer);
    clearTimeout(this.retryTimer);
    this.stopKeys();
    this.closed = true;
    this.profile?.flush(this);
    this.transfers?.close();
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
