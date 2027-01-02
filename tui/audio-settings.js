"use strict";

const { performance } = require("node:perf_hooks");
const Audio = require("../lib/audio");
const devices = require("../lib/audio/devices");
const Codec = require("../lib/codec");
const { targets } = require("./mouse");

const {
  fit,
  palette,
  wrap,
  cells,
  clean,
  filterText,
  suffix,
} = require("./screen");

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
    this.focus = options.onPlayback ? 1 : 0;
    this.options = options;
    this.store = options.store ?? (Engine === Audio ? devices.store() : null);
    this.slot = 0;
    this.profileName = "";
    this.editName = null;
    this.raw = false;
    this.selected = [];
    this.closing = null;
    this.closed = false;
    this.refresh();
    try {
      const saved = this.store?.read();
      if (!saved) {
        this.selected = this.defaults.slice();
        if (options.onPlayback) {
          this.index = Math.max(0, this.lists[1].indexOf(this.selected[1]));
        }
      } else {
        if ([1, 2].includes(saved.slot)) this.slot = saved.slot;
        this.profileName = this.readName(saved.profiles?.[this.slot] ?? saved);
        if (options.onPlayback) {
          const matches = this.lists[1].filter(
            (d) =>
              d.name === saved.output?.name &&
              d.hostAPIName === saved.output.hostAPIName,
          );
          if (matches.length === 1) {
            this.selected[1] = matches[0];
            this.index = this.lists[1].indexOf(matches[0]);
          }
          return;
        }
        const ids = devices.resolve(this.devices, saved);
        this.selected = this.lists.map((list, i) =>
          list.find((d) => d.id === ids[i]),
        );
      }
    } catch (err) {
      this.message = err.message;
    }
  }
  readName(pair) {
    return typeof pair?.name === "string" ? clean(pair.name) : "";
  }
  describeDevice(d, direction) {
    if (!d) return describe(d);
    const tag =
      d === this.defaults[direction]
        ? "[Default] "
        : d.hostAPIName === "Windows WASAPI"
          ? "[Recommended] "
          : "";
    return tag + describe(d);
  }
  refresh() {
    this.devices = this.Engine.getDevices();
    this.lists = devices.lists(this.devices);
    const ids = devices.defaultPair(this.devices, this.Engine.getHostAPIs?.());
    this.defaults = this.lists.map((list, i) =>
      list.find((d) => ids[i] !== -1 && d.id === ids[i]),
    );
    this.selected = this.lists.map((list, i) =>
      list.find((d) => same(d, this.selected[i])),
    );
    this.index = this.options.onPlayback
      ? Math.max(0, this.lists[1].indexOf(this.selected[1]))
      : null;
    this.filter = null;
    this.message = this.lists.some((list) => !list.length)
      ? "Devices missing. R to refresh or Esc to go back."
      : "";
  }
  get matches() {
    const list = this.lists[this.focus];
    if (!this.filter) return list;
    const terms = this.filter.toLowerCase().trim().split(/\s+/);
    return list.filter((d) =>
      terms.every((t) => describe(d).toLowerCase().includes(t)),
    );
  }
  cycleProfile() {
    this.slot = (this.slot + 1) % 3;
    this.selected = [];
    this.refresh();
    this.focus = 0;
    try {
      const data = this.store.read();
      const pair =
        data?.profiles?.[this.slot] ??
        (!this.slot && !data?.profiles ? data : null);
      this.profileName = this.readName(pair);
      if (pair) {
        const ids = devices.resolve(this.devices, pair);
        this.selected = this.lists.map((list, i) =>
          list.find((d) => d.id === ids[i]),
        );
        this.message = "T to apply this profile.";
      } else this.message = "Empty profile. Select devices and press T.";
    } catch (err) {
      this.message = err.message;
    }
    this.paint();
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
    if (this.editName !== null) {
      if (k === "return") {
        this.profileName = this.editName.trim();
        this.editName = null;
        this.message = "T to save profile.";
      } else if (k === "escape") this.editName = null;
      else this.editName = filterText(this.editName, k);
      return this.paint();
    }
    if (
      ["p", "n"].includes(k.toLowerCase()) &&
      this.index === null &&
      this.store?.profiles &&
      !this.options.onPlayback
    ) {
      if (k.toLowerCase() === "p") return this.cycleProfile();
      this.editName = this.profileName;
      return this.paint();
    }
    if (this.index !== null) {
      if (k === "/" && this.filter === null) {
        this.filter = "";
        this.index = 0;
        return this.paint();
      }
      if (this.filter !== null) {
        if (k === "escape") {
          this.filter = null;
          this.index = Math.max(
            0,
            this.matches.indexOf(this.selected[this.focus]),
          );
          return this.paint();
        }
        if (
          k === "backspace" ||
          k === "clear" ||
          (Array.from(k).length === 1 && clean(k) === k)
        ) {
          this.filter = filterText(this.filter, k);
          this.index = 0;
          return this.paint();
        }
        if (!this.matches.length) return;
      }
    }
    if (k === "q" || k === "Q") {
      return this.quit();
    }
    if (k.toLowerCase() === "t" && this.index === null) return this.save();
    if (k.toLowerCase() === "b" && this.index === null && !this.options.live) {
      return this.start(true);
    }
    if (k.toLowerCase() === "m" && this.index === null && !this.options.live) {
      this.raw = !this.raw;
      this.message = "";
    }
    if (k === "r" || k === "R") this.refresh();
    else if (this.index !== null) {
      const list = this.matches;
      if (k === "escape" && this.options.onPlayback) return this.quit();
      if (!list.length) return;
      if (k === "escape") this.index = null;
      else if (k === "up" || k === "down") {
        this.index =
          (this.index + (k === "up" ? -1 : 1) + list.length) % list.length;
      } else if (k === "home") this.index = 0;
      else if (k === "end") this.index = list.length - 1;
      else if (k === "return" || k === " ") {
        if (this.options.onPlayback) {
          return this.options.onPlayback(list[this.index]);
        }
        this.selected[this.focus] = list[this.index];
        this.filter = null;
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
      if (this.store?.profiles) {
        this.store.save(input, output, this.slot, this.profileName);
      } else this.store?.save(input, output);
      this.options.onSave?.();
      this.message = "Saved. These devices will be used for calls.";
    } catch (e) {
      this.message = e.message;
    } finally {
      this.busy = false;
      if (!this.closed) this.paint();
    }
  }
  start(compare = false) {
    if (this.closing) {
      this.busy = true;
      this.message = "Closing previous audio stream...";
      this.paint();
      this.closing.then(() => {
        this.busy = false;
        if (!this.closed) this.start(compare);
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
    const raw = compare || this.raw;
    const packets = [];
    const encoded = [];
    this.progress = "";
    try {
      const audio = (this.audio = new this.Engine({
        inputDeviceId: input.id,
        outputDeviceId: output.id,
        vadThreshold: 0,
        ...(raw ? { rawCapture: true } : {}),
        ...(this.options.bitrate ? { bitrate: this.options.bitrate } : {}),
      }));
      const fail = (err) => {
        if (this.audio === audio) this.finish("Error: " + (err.message || err));
      };
      audio.on("error", fail);
      audio.on("warn", fail);
      const capture = (packet, rms) => {
        if (this.audio !== audio || audio.isMuted) return;
        packets.push(packet);
        if (compare) {
          try {
            encoded.push(audio.codec.encodeChunks(packet, 0)[0].buffer);
          } catch (error) {
            return fail(error);
          }
        }
        if (packets.length % 5 === 0) {
          // 12 cells, 5 dB per cell, from -60 dBFS to full scale.
          const level = Math.min(
            12,
            Math.max(0, Math.round(12 + 4 * Math.log10((rms || 1) / 32768))),
          );
          this.progress =
            "Mic  " +
            "▰".repeat(level) +
            "·".repeat(12 - level) +
            "   " +
            (packets.length / 50).toFixed(1) +
            " / 3 s";
          this.paint();
        }
        if (packets.length !== 150) return;
        audio.setMute(true);
        clearTimeout(this.timer);
        this.replay(audio, packets, raw, compare ? encoded : null);
      };
      if (raw) {
        let pending = Buffer.alloc(0);
        audio.on("pcm", (chunk) => {
          const bytes = pending.length
            ? Buffer.concat([pending, chunk])
            : chunk;
          let offset = 0;
          while (
            offset + 1920 <= bytes.length &&
            this.audio === audio &&
            !audio.isMuted
          ) {
            const frame = Buffer.from(bytes.subarray(offset, offset + 1920));
            capture(frame, Codec.calculateRMS(frame));
            offset += 1920;
          }
          pending = bytes.subarray(offset);
        });
      } else audio.on("opus", capture);
      this.message = compare
        ? "Speak for 3 s. PCM then Opus."
        : "Speak for three seconds.";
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
  replay(audio, packets, raw, next) {
    let i = 0;
    let deadline = performance.now() + 300;
    this.message = raw
      ? "Playing PCM · original"
      : "Playing Opus · " + (this.options.bitrate || 48000) / 1000 + " kbps";
    this.progress = "";
    this.paint();
    const request = () => {
      // Feed the local recording at the same pace as the output device.
      // Two independent 20 ms timers drift apart on slow machines.
      audio.once("playback-ready", step);
    };
    const step = () => {
      if (this.audio !== audio) return;
      if (raw) audio.receivePCM("local", packets[i++]);
      else audio.receiveOpus("local", packets[i++]);
      if (i % 10 === 0) {
        this.progress =
          "▰".repeat(i / 10) +
          "·".repeat(15 - i / 10) +
          "   " +
          (i / 50).toFixed(1) +
          " / 3 s";
        this.paint();
      }
      if (i < packets.length) {
        if (audio.backend?.deviceClock) return request();
        const now = performance.now();
        deadline = now - deadline >= 20 ? now + 20 : deadline + 20;
        this.timer = setTimeout(step, Math.max(1, Math.ceil(deadline - now)));
      } else {
        clearTimeout(this.timer);
        this.timer = setTimeout(() => {
          if (this.audio !== audio) return;
          if (next) this.replay(audio, next, false);
          else this.finish("Done. T to save or Enter to test again.");
        }, 500);
      }
    };
    this.timer = setTimeout(() => {
      if (!audio.backend?.deviceClock) return step();
      this.timer = setTimeout(
        () => this.finish("Playback stalled. Check output."),
        10000,
      );
      request();
    }, 300);
  }
  finish(message, closing = false) {
    if (closing) this.closed = true;
    clearTimeout(this.timer);
    this.timer = null;
    const audio = this.audio;
    this.audio = null;
    this.progress = "";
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
    const w = Math.min(cols - 1, 70);
    const h = Math.min(rows, 18);
    const color = palette(theme, depth);
    const lines = Array(rows).fill(
      color(2) + color(0, true) + " ".repeat(Math.max(0, cols - 1)),
    );
    const margin = " ".repeat(Math.floor((cols - w) / 2));
    const row = (i, text, active = false, tint = 2) => {
      lines[i + Math.floor((rows - h) / 2)] =
        color(active ? 5 : tint) +
        color(active ? 1 : 0, true) +
        (margin ? color(0, true) + margin + color(active ? 1 : 0, true) : "") +
        fit("  " + text, w) +
        color(0, true) +
        " ".repeat(cols - 1 - margin.length - w);
    };
    if (w < 37 || h < 14) {
      lines[0] = fit("38 x 14   Q Close", Math.max(0, w));
      return lines;
    }
    const { click, wheel, links, navigate } = targets(
      lines,
      this,
      margin.length,
      Math.floor((rows - h) / 2),
      w,
    );
    const bar = (i, text, tint = 3) => {
      row(i, text, false, tint);
      links(i, 2, text, {
        "↑": "up",
        "↓": "down",
        "/ Find": "/",
        "Enter Use": "return",
        "Enter Start": "return",
        "Enter OK": "return",
        "Esc Clear": "escape",
        "Esc ←": "escape",
        "Esc Back": "escape",
        "Esc Text only": "escape",
        "Esc Cancel": "escape",
        "Q Close": "q",
        "R Refresh": "r",
        "B Compare": "b",
        "M PCM/Opus": "m",
        "M Mode": "m",
        "T Save": "t",
      });
    };
    if (!this.audio && !this.busy) wheel(0, h, 0, w, navigate);
    row(
      0,
      this.options.onPlayback
        ? "Network test · Stereo output"
        : this.options.live
          ? "Audio devices"
          : this.options.setup
            ? "Audio setup"
            : "Audio devices & mic test",
      false,
      2,
    );
    row(1, "─".repeat(w - 4), false, 7);
    if (
      this.store?.profiles &&
      this.index === null &&
      !this.audio &&
      !this.options.onPlayback
    ) {
      row(
        1,
        this.editName !== null
          ? "Name > " + suffix(this.editName, w - 13) + "_"
          : "P  Profile " +
              (this.slot + 1) +
              " / 3  N Rename  " +
              this.profileName,
        false,
        5,
      );
      if (this.editName === null) {
        click(1, 2, 16, "p");
        click(1, 20, 8, "n");
      }
    }
    if (this.index !== null) {
      const list = this.matches;
      const searching = this.filter !== null;
      row(
        2,
        labels[this.focus] +
          "   " +
          (list.length ? this.index + 1 : 0) +
          " / " +
          list.length,
      );
      const count = h - 7;
      const start = Math.max(
        0,
        Math.min(this.index - Math.floor(count / 2), list.length - count),
      );
      list.slice(start, start + count).forEach((d, i) => {
        const active = start + i === this.index;
        row(
          3 + i,
          (active ? "> " : "  ") + this.describeDevice(d, this.focus),
          active,
        );
        click(3 + i, 0, w, () => {
          if (this.index === null || this.matches[start + i] !== d) return;
          this.index = start + i;
          return this.key("return");
        });
      });
      if (!list.length) row(4, "No matching devices", false, 3);
      if (searching) {
        const q = suffix(this.filter, w - 6);
        row(h - 4, "─".repeat(w - 4), false, 7);
        row(h - 3, "/ " + (q || "Device or audio API"), false, 5);
        lines.caret =
          Math.floor((rows - h) / 2) +
          h -
          2 +
          ";" +
          (margin.length + 5 + cells(q));
      } else if (list.length) {
        wrap(list[this.index].name, w - 3)
          .slice(0, 2)
          .forEach((v, i) => row(h - 4 + i, v, false, 3));
      } else row(h - 4, "R to refresh · Esc to cancel", false, 3);
      row(h - 2, "─".repeat(w - 4), false, 7);
      bar(
        h - 1,
        searching
          ? "↑↓ Select    Enter Use   Esc Clear"
          : this.options.onPlayback
            ? "↑↓  / Find   Enter Start   Esc ←"
            : "↑↓ Select  / Find  Enter OK  Esc ←",
      );
    } else {
      labels.forEach((name, i) => {
        if (!this.audio) {
          for (let j = 0; j < 3; j++) {
            click(2 + i * 3 + j, 0, w, () => {
              if (this.index !== null || this.audio || this.busy) return;
              this.focus = i;
              return this.key("return");
            });
          }
        }
        const active = !this.audio && this.focus === i;
        row(2 + i * 3, (active ? "> " : "  ") + name, active, 3);
        wrap(this.describeDevice(this.selected[i], i), w - 5)
          .slice(0, 2)
          .forEach((v, j) => row(3 + i * 3 + j, "  " + v));
      });
      const action = this.audio
        ? "[ Esc  Cancel ]"
        : this.options.live
          ? "[ Save and switch ]"
          : "[ Test audio ]";
      const prefix = this.audio ? "" : this.focus === 2 ? "> " : "  ";
      row(8, prefix + action, !this.audio && this.focus === 2);
      if (this.audio) click(8, 2, action.length, "escape");
      else {
        click(8, 2, prefix.length + action.length, () => {
          if (this.index !== null || this.audio || this.busy) return;
          this.focus = 2;
          return this.key("return");
        });
      }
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
        .forEach((v, i) => row(10 + i, v, false, 3));
      if (this.audio && this.progress) row(11, this.progress, false, 4);
      if (!this.options.live && !this.audio && h >= 17) {
        row(h - 4, "B  Compare one take in PCM and Opus", false, 4);
        click(h - 4, 2, 35, "b");
      }
      if (!this.audio) {
        bar(
          h - 2,
          this.options.live
            ? "T Save    Esc Back"
            : this.options.setup
              ? "T Save  M Mode  Esc Text only"
              : "T Save   M PCM/Opus   Esc Back",
          2,
        );
      }
      bar(
        h - 1,
        this.audio
          ? "Esc Cancel   Q Close"
          : this.options.live || h >= 17
            ? "↑↓ Select    Enter OK    R Refresh"
            : "↑↓ Enter OK   B Compare   R Refresh",
      );
    }
    if (this.editName !== null) {
      row(h - 2, "Enter Accept   Esc Cancel", false, 3);
      row(h - 1, "T saves after editing", false, 3);
    }
    return lines;
  }
}

module.exports = AudioSettings;
