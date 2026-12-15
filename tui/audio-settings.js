"use strict";

const { performance } = require("node:perf_hooks");
const Audio = require("../lib/audio");
const devices = require("../lib/audio/devices");

const { fit, palette, wrap } = require("./view");

const labels = ["Microphone", "Playback device"];
const describe = (d) =>
  d ? "#" + d.id + "  " + d.hostAPIName + "  " + d.name : "Select a device";
const same = (a, b) =>
  a &&
  b &&
  a.id === b.id &&
  a.name === b.name &&
  a.hostAPIName === b.hostAPIName;

class AudioSettings {
  constructor(paint, quit, Engine = Audio, options = {}) {
    this.Engine = Engine;
    this.paint = paint;
    this.quit = quit;
    this.focus = 0;
    this.options = options;
    this.store = options.store ?? (Engine === Audio ? devices.store() : null);
    this.raw = false;
    this.selected = [];
    this.closing = null;
    this.closed = false;
    this.refresh();
    try {
      const saved = this.store?.read();
      if (saved) {
        const ids = devices.resolve(this.devices, saved);
        this.selected = this.lists.map((list, i) =>
          list.find((d) => d.id === ids[i]),
        );
      }
    } catch (err) {
      this.message = err.message;
    }
  }
  refresh() {
    this.devices = this.Engine.getDevices();
    this.lists = devices.lists(this.devices);
    this.selected = this.lists.map((list, i) =>
      list.find((d) => same(d, this.selected[i])),
    );
    this.index = null;
    this.message = this.lists.some((list) => !list.length)
      ? "Devices missing. R to refresh or Esc to go back."
      : "";
  }
  key(k) {
    if (typeof k !== "string") return;
    if (k === "interrupt") {
      return this.quit();
    }
    if (this.audio) {
      if (k === "q" || k === "Q") return this.quit();
      if (k === "escape") this.finish("Test cancelled.");
      return;
    }
    if (this.busy) return;
    if (k === "q" || k === "Q") {
      return this.quit();
    }
    if (k.toLowerCase() === "t" && this.index === null) return this.save();
    if (k.toLowerCase() === "m" && this.index === null && !this.options.live) {
      this.raw = !this.raw;
      this.message = "";
    }
    if (k === "r" || k === "R") this.refresh();
    else if (this.index !== null) {
      const list = this.lists[this.focus];
      if (k === "escape") this.index = null;
      else if (k === "up" || k === "down") {
        this.index =
          (this.index + (k === "up" ? -1 : 1) + list.length) % list.length;
      } else if (k === "home") this.index = 0;
      else if (k === "end") this.index = list.length - 1;
      else if (k === "return" || k === " ") {
        this.selected[this.focus] = list[this.index];
        this.index = null;
        this.focus++;
        this.message = "";
      }
    } else if (k === "escape") return this.quit();
    else if (["tab", "up", "down"].includes(k)) {
      this.focus = (this.focus + (k === "up" ? 2 : 1)) % 3;
    } else if (k === "return" || k === " ") {
      if (this.focus === 2) {
        return this.options.live ? this.save() : this.start();
      }
      const list = this.lists[this.focus];
      if (list.length) {
        this.index = Math.max(0, list.indexOf(this.selected[this.focus]));
      }
    }
    this.paint();
  }
  async save() {
    this.refresh();
    const [input, output] = this.selected;
    if (!input || !output) {
      this.message = "Select both devices.";
      return this.paint();
    }
    this.busy = true;
    try {
      if (this.closing) await this.closing;
      if (this.closed) return;
      const prefs = { input, output };
      devices.resolve(this.devices, prefs);
      if (this.options.live) await this.options.live.switchDevices(prefs);
      this.store?.save(input, output);
      this.options.onSave?.();
      this.message = "Saved. These devices will be used for calls.";
    } catch (e) {
      this.message = e.message;
    } finally {
      this.busy = false;
      if (!this.closed) this.paint();
    }
  }
  start() {
    if (this.closing) {
      this.busy = true;
      this.message = "Closing previous audio stream...";
      this.paint();
      this.closing.then(() => {
        this.busy = false;
        if (!this.closed) this.start();
      });
      return;
    }
    // PortAudio can renumber endpoints after hotplug. Never pass a stale ID.
    this.refresh();
    const [input, output] = this.selected;
    if (!input || !output) {
      this.focus = input ? 1 : 0;
      this.message ||= "Select both devices before testing.";
      return this.paint();
    }
    const packets = [];
    try {
      const audio = (this.audio = new this.Engine({
        inputDeviceId: input.id,
        outputDeviceId: output.id,
        vadThreshold: 0,
        ...(this.raw ? { rawCapture: true } : {}),
        ...(this.options.bitrate ? { bitrate: this.options.bitrate } : {}),
      }));
      const fail = (err) => {
        if (this.audio === audio) this.finish("Error: " + (err.message || err));
      };
      audio.on("error", fail);
      audio.on("warn", fail);
      const capture = (packet) => {
        if (this.audio !== audio || audio.isMuted) return;
        packets.push(packet);
        if (packets.length !== 150) return;
        audio.setMute(true);
        clearTimeout(this.timer);
        this.message = "Playing your sample.";
        this.paint();
        let i = 0;
        let deadline = performance.now() + 300;
        const replay = () => {
          if (this.audio !== audio) return;
          if (this.raw) audio.receivePCM("local", packets[i++]);
          else audio.receiveOpus("local", packets[i++]);
          if (i < packets.length) {
            const now = performance.now();
            deadline = now - deadline >= 20 ? now + 20 : deadline + 20;
            this.timer = setTimeout(
              replay,
              Math.max(1, Math.ceil(deadline - now)),
            );
          } else {
            this.timer = setTimeout(
              () => this.finish("Done. T to save or Enter to test again."),
              500,
            );
          }
        };
        this.timer = setTimeout(replay, 300);
      };
      if (this.raw) {
        let pending = Buffer.alloc(0);
        audio.on("pcm", (chunk) => {
          const bytes = pending.length
            ? Buffer.concat([pending, chunk])
            : chunk;
          let offset = 0;
          while (offset + 1920 <= bytes.length && !audio.isMuted) {
            capture(Buffer.from(bytes.subarray(offset, offset + 1920)));
            offset += 1920;
          }
          pending = bytes.subarray(offset);
        });
      } else audio.on("opus", capture);
      this.message = "Speak for three seconds.";
      this.paint();
      this.timer = setTimeout(
        () => fail("No microphone data. Check input permissions."),
        10000,
      );
      if (!audio.start()) fail("Could not open devices.");
    } catch (err) {
      this.finish("Error: " + err.message);
    }
  }
  finish(message, closing = false) {
    if (closing) this.closed = true;
    clearTimeout(this.timer);
    this.timer = null;
    const audio = this.audio;
    this.audio = null;
    if (audio) {
      if (typeof audio.close === "function") {
        const pending = Promise.resolve(audio.close())
          .catch(() => {})
          .finally(() => {
            if (this.closing === pending) this.closing = null;
          });
        this.closing = pending;
      } else {
        audio.stop();
      }
    }
    this.message = message;
    if (!this.closed) this.paint();
  }
  render(cols, rows, depth, theme = "Paron Night") {
    const w = Math.min(cols - 1, 96);
    const h = Math.min(rows, 24);
    const lines = Array(rows).fill("");
    const color = palette(theme, depth);
    const row = (i, text, active = false) => {
      lines[i] =
        color(active ? 0 : 2) +
        color(active ? 4 : 0, true) +
        fit("  " + text, w);
    };
    if (w < 37 || h < 14) {
      lines[0] = fit("38 x 14   Q Close", Math.max(0, w));
      return lines;
    }
    row(
      0,
      this.options.live
        ? "PARON   /   Audio devices"
        : this.options.setup
          ? "PARON   /   Audio setup"
          : "PARON   /   Microphone test",
      true,
    );
    if (this.index !== null) {
      const list = this.lists[this.focus];
      row(
        2,
        labels[this.focus] + "   " + (this.index + 1) + " / " + list.length,
      );
      const count = h - 7;
      const start = Math.max(
        0,
        Math.min(this.index - Math.floor(count / 2), list.length - count),
      );
      list.slice(start, start + count).forEach((d, i) => {
        const active = start + i === this.index;
        row(3 + i, (active ? "> " : "  ") + describe(d), active);
      });
      wrap(list[this.index].name, w - 3)
        .slice(0, 2)
        .forEach((v, i) => row(h - 4 + i, v));
      row(h - 1, "Up/Down   Enter Select   Esc Back");
    } else {
      labels.forEach((name, i) => {
        const active = !this.audio && this.focus === i;
        row(2 + i * 3, (active ? "> " : "  ") + name, active);
        wrap(describe(this.selected[i]), w - 5)
          .slice(0, 2)
          .forEach((v, j) => row(3 + i * 3 + j, "  " + v));
      });
      row(
        8,
        this.audio
          ? "[ Esc  Cancel ]"
          : (this.focus === 2 ? "> " : "  ") +
              (this.options.live ? "[ Save and switch ]" : "[ Test audio ]"),
        this.focus === 2,
      );
      wrap(
        this.message ||
          (this.options.live
            ? "Switching devices mutes your mic."
            : "3 s   /   " +
              (this.raw
                ? "PCM"
                : "Opus " + (this.options.bitrate || 48000) / 1000 + " kbps") +
              "   /   Local"),
        w - 3,
        true,
      )
        .slice(0, h - 11)
        .forEach((v, i) => row(10 + i, v));
      if (!this.audio) {
        row(
          h - 2,
          this.options.live
            ? "T Save    Esc Back"
            : this.options.setup
              ? "T Save  M Mode  Esc Text only"
              : "T Save   M PCM/Opus   Esc Back",
        );
      }
      row(
        h - 1,
        this.audio ? "Esc Cancel   Q Close" : "Up/Down  Enter OK  R Refresh",
      );
    }
    return lines;
  }
}

module.exports = AudioSettings;
