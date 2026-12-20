"use strict";
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");

function read(file, fallback) {
  try {
    return JSON.parse(fs.readFileSync(file, "utf8"));
  } catch (error) {
    if (error.code === "ENOENT") return fallback;
    throw error;
  }
}
function write(file, value) {
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  const tmp = file + "." + crypto.randomUUID() + ".tmp";
  try {
    fs.writeFileSync(tmp, JSON.stringify(value), { mode: 0o600, flag: "wx" });
    fs.renameSync(tmp, file);
  } catch (error) {
    try {
      fs.unlinkSync(tmp);
    } catch {}
    throw error;
  }
}

// The Noise key is optional. Its public half identifies a connection, never
// trust a name or an ID supplied by the other user's application.
class Profile {
  constructor(dir) {
    this.dir = dir;
    this.file = path.join(dir, "contacts.json");
    this.data = read(this.file, { friends: {}, history: false });
    if (
      !this.data.friends ||
      typeof this.data.friends !== "object" ||
      Array.isArray(this.data.friends)
    ) {
      throw Error("Invalid contacts file");
    }
    this.pending = new Map();
  }
  get seed() {
    if (!this.data.enabled) return;
    if (!/^[a-f0-9]{64}$/.test(this.data.seed)) {
      throw Error("Invalid identity seed");
    }
    return Buffer.from(this.data.seed, "hex");
  }
  save() {
    write(this.file, this.data);
  }
  identity(enabled) {
    if (enabled && !this.data.seed) {
      this.data.seed = crypto.randomBytes(32).toString("hex");
    }
    const previous = this.data.enabled;
    this.data.enabled = enabled;
    try {
      this.save();
    } catch (err) {
      this.data.enabled = previous;
      throw err;
    }
  }
  archive(code) {
    if (!/^[a-f0-9]{64}$/.test(code)) throw Error("Invalid archive ID");
    return path.join(this.dir, "history", code + ".json");
  }
  restore(code) {
    if (!this.data.history) return [];
    return read(this.archive(code), [])
      .slice(-100)
      .filter((m) => typeof m?.text === "string")
      .map(({ name, text, time, mine }) => ({
        name,
        text,
        time,
        mine,
        archived: true,
      }));
  }
  queue(session) {
    if (!this.data.history || !session.code || this.pending.has(session)) {
      return;
    }
    const timer = setTimeout(() => this.flush(session), 500);
    timer.unref();
    this.pending.set(session, timer);
  }
  flush(session) {
    if (!this.pending.has(session)) return;
    clearTimeout(this.pending.get(session));
    this.pending.delete(session);
    if (!this.data.history) return;
    const rows = session.history
      .filter((m) => m.name && !m.private)
      .slice(-100)
      .map(({ name, text, time, mine }) => ({ name, text, time, mine }));
    try {
      write(this.archive(session.code), rows);
    } catch {
      session.log("", "Could not save local history.");
    }
  }
}
module.exports = Profile;
