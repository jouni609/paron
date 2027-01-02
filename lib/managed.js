"use strict";
const crypto = require("crypto");
const { managedTarget } = require("./invite");
const token = () => crypto.randomBytes(16).toString("base64url");
const main = "lobby";
const pathPattern = /^[\p{L}\d_-]{1,20}(?:\/[\p{L}\d_-]{1,20}){0,2}$/u;
const keyPattern = /^[a-f0-9]{64}$/;
function send(peer, control) {
  if (!peer) return;
  try {
    peer.messages.state.send({ control });
  } catch {
    peer.conn.destroy();
  }
}

// Each roster is authoritative only on the owner's authenticated connection.
// Data connections are inert until both endpoints appear on that roster.
class Managed {
  constructor(room, link) {
    this.room = room;
    this.host = !link;
    const target = link
      ? managedTarget(link)
      : { owner: room.publicKey, salt: token() };
    if (!target) throw Error("Invalid managed invite");
    this.owner = target.owner;
    this.salt = target.salt;
    this.topic = crypto
      .createHash("sha256")
      .update("paron:host:v1:" + this.owner + ":" + this.salt)
      .digest();
    this.links = new Map();
    this.members = new Map();
    this.waiting = new Map();
    this.grace = new Map();
    this.bans = new Set();
    this.bannedNames = new Map();
    this.removed = new Set();
    this.locked = false;
    this.rejected = false;
    this.waitingTimer = null;
    this.topicText = this.welcome = this.pin = "";
    this.tokens = new Map();
    this.ticket = target.ticket;
    this.link = link;
    this.status = "Waiting for host";
    if (this.host) {
      this.members.set(this.owner, {
        role: "owner",
        channel: main,
        name: room.name,
      });
      this.lastChannel = main;
      this.issue(60);
      this.status = "Hosting";
    }
  }
  issue(minutes = 60) {
    if (!this.host) throw Error("Owner only");
    if (!Number.isInteger(minutes) || minutes < 1 || minutes > 1440) {
      throw Error("1–1440 minutes");
    }
    const id = token();
    this.tokens.set(id, Date.now() + minutes * 60000);
    if (this.tokens.size > 64) {
      this.tokens.delete(this.tokens.keys().next().value);
    }
    this.link =
      "paron://host/" +
      Buffer.from(this.owner, "hex").toString("base64url") +
      "/" +
      this.salt +
      "/" +
      id;
    return this.link;
  }
  get local() {
    return this.members.get(this.room.publicKey);
  }
  sameChannel(peer) {
    return (
      !!this.local && this.local.channel === this.members.get(peer.key)?.channel
    );
  }
  attach(peer, ticket) {
    const key = peer.key;
    const existing = key ? this.links.get(key) : null;
    if (!key || (!existing && this.links.size >= 96)) {
      return peer.conn.destroy();
    }
    if (!this.host) {
      this.links.set(key, peer);
      if (existing && existing !== peer) existing.conn.destroy();
      this.sync();
      return;
    }
    if (this.bans.has(key)) return this.reject(key, "Blocked", peer);
    const now = Date.now();
    for (const [k, entry] of this.grace) {
      if (entry.until <= now) this.grace.delete(k);
    }
    const admitted = this.members.has(key);
    const restored =
      !admitted && !this.removed.has(key) ? this.grace.get(key) : null;
    const expires = this.tokens.get(ticket);
    if (!admitted && !restored && !(expires > now)) {
      return this.reject(key, "Invite expired or invalid", peer);
    }
    this.links.set(key, peer);
    if (existing && existing !== peer) existing.conn.destroy();
    if (!admitted) {
      if (restored && this.members.size < 32) {
        this.grace.delete(key);
        this.members.set(key, {
          role: restored.role,
          channel: restored.channel,
          name: peer.name,
        });
      } else if (
        this.locked ||
        this.removed.has(key) ||
        this.members.size >= 32
      ) {
        if (!(expires > now)) {
          return this.reject(key, "Invite expired or invalid", peer);
        }
        this.waiting.set(key, { name: peer.name, expires });
        send(peer, { status: "Waiting for approval" });
        this.room.emit("notice", peer.name + " wants to join · /requests");
      } else {
        this.members.set(key, {
          role: "member",
          channel: main,
          name: peer.name,
        });
      }
    } else {
      const current = this.members.get(key);
      if (current && peer.name) current.name = peer.name;
    }
    this.publish();
  }
  reject(key, status, peer = this.links.get(key)) {
    this.waiting.delete(key);
    if (peer && this.links.get(key) === peer) this.links.delete(key);
    if (!peer) return;
    send(peer, { status });
    try {
      peer.conn.end();
    } catch {}
    const timer = setTimeout(() => peer.conn.destroy(), 1500);
    timer.unref();
  }
  detach(key, conn) {
    const peer = this.links.get(key);
    if (peer?.conn !== conn) return;
    this.links.delete(key);
    if (this.room.closing) return;
    if (this.host) {
      const prev = this.members.get(key);
      this.waiting.delete(key);
      this.members.delete(key);
      if (
        prev &&
        !peer.goodbye &&
        !this.removed.has(key) &&
        !this.bans.has(key)
      ) {
        this.grace.set(key, {
          role: prev.role,
          channel: prev.channel,
          until: Date.now() + 60000,
        });
        if (this.grace.size > 64) {
          this.grace.delete(this.grace.keys().next().value);
        }
      }
      this.publish();
    } else {
      if (key === this.owner) {
        if (!this.rejected) this.reset("Owner disconnected · room paused");
      } else this.sync();
    }
  }
  scheduleSweep() {
    clearTimeout(this.waitingTimer);
    this.waitingTimer = null;
    if (!this.host || !this.waiting.size || this.room.closing) return;
    let soonest = Infinity;
    for (const req of this.waiting.values()) {
      if (req.expires < soonest) soonest = req.expires;
    }
    const delay = Math.max(50, Math.min(60000, soonest - Date.now() + 50));
    this.waitingTimer = setTimeout(() => {
      this.waitingTimer = null;
      if (!this.room.closing) this.publish();
    }, delay);
    this.waitingTimer.unref();
  }
  close() {
    clearTimeout(this.waitingTimer);
    this.waitingTimer = null;
    this.grace.clear();
  }
  reset(status) {
    this.status = status;
    this.members.clear();
    this.waiting.clear();
    this.topicText = this.welcome = this.pin = "";
    this.sync();
    this.room.emit("notice", status);
  }
  sync() {
    const room = this.room;
    for (const [key, p] of room.peers) {
      if (this.local && this.members.has(key) && this.links.get(key) === p) {
        continue;
      }
      room.peers.delete(key);
      p.voice?.reset();
      room.emit("peer-leave", p);
    }
    if (this.local) {
      for (const [key, p] of this.links) {
        if (!this.members.has(key) || room.peers.has(key)) continue;
        room.peers.set(key, p);
        room.emit("peer-join", p);
        room.startProbes(p);
      }
    }
    const channel = this.local?.channel;
    if (channel !== this.lastChannel) {
      this.lastChannel = channel;
      room.setMute(true);
      room.emit("channel", channel);
    }
    room.emit("roster");
  }
  publish() {
    if (!this.host) return;
    for (const [key, req] of this.waiting) {
      if (req.expires <= Date.now()) this.reject(key, "Invite expired");
    }
    this.scheduleSweep();
    const state = {
      members: [...this.members].map(([key, m]) => {
        const name =
          key === this.owner
            ? this.room.name
            : this.links.get(key)?.name || m.name;
        return [
          key,
          {
            role: m.role,
            channel: m.channel,
            ...(typeof name === "string" && name
              ? { name: name.slice(0, 64) }
              : {}),
          },
        ];
      }),
      locked: this.locked,
      topic: this.topicText,
      welcome: this.welcome,
      pin: this.pin,
    };
    for (const [key, m] of this.members) {
      if (key === this.owner) continue;
      send(this.links.get(key), {
        ...state,
        waiting: m.role === "admin" ? [...this.waiting] : [],
      });
    }
    this.sync();
  }
  receive(peer, data) {
    if (!data || typeof data !== "object") return;
    if (this.host) {
      if (!this.members.has(peer.key)) return;
      try {
        this.command(data.op, data.arg, peer.key);
      } catch (err) {
        send(peer, { error: err.message });
      }
      return;
    }
    if (peer.key !== this.owner) return;
    if (typeof data.status === "string") {
      const status = data.status.slice(0, 100);
      this.rejected = status !== "Waiting for approval";
      return this.reset(status);
    }
    if (typeof data.error === "string") {
      return this.room.emit("notice", data.error.slice(0, 100));
    }
    if (!Array.isArray(data.members) || data.members.length > 32) return;
    const members = new Map();
    for (const entry of data.members) {
      if (
        !Array.isArray(entry) ||
        typeof entry[0] !== "string" ||
        !keyPattern.test(entry[0]) ||
        !["owner", "admin", "member"].includes(entry[1]?.role) ||
        typeof entry[1].channel !== "string" ||
        !pathPattern.test(entry[1].channel)
      ) {
        return;
      }
      const meta = { role: entry[1].role, channel: entry[1].channel };
      if (typeof entry[1].name === "string" && entry[1].name) {
        meta.name = entry[1].name.slice(0, 64);
      }
      members.set(entry[0], meta);
    }
    if (
      !members.has(this.room.publicKey) ||
      members.get(this.owner)?.role !== "owner"
    ) {
      return;
    }
    const fresh = !this.local;
    this.members = members;
    this.waiting.clear();
    if (Array.isArray(data.waiting)) {
      for (const e of data.waiting.slice(0, 96)) {
        if (
          Array.isArray(e) &&
          typeof e[0] === "string" &&
          keyPattern.test(e[0]) &&
          typeof e[1]?.name === "string"
        ) {
          this.waiting.set(e[0], e[1]);
        }
      }
    }
    this.rejected = false;
    this.status = "Admitted";
    this.locked = data.locked === true;
    for (const [field, value] of [
      ["topicText", data.topic],
      ["welcome", data.welcome],
      ["pin", data.pin],
    ]) {
      this[field] = typeof value === "string" ? value.slice(0, 240) : "";
    }
    this.sync();
    if (fresh && this.welcome) this.room.emit("notice", this.welcome);
  }
  command(op, arg, actor = this.room.publicKey) {
    if (!this.local) throw Error("Waiting for admission");
    if (!this.host) return send(this.links.get(this.owner), { op, arg });
    if (typeof arg !== "string" || arg.length > 240) {
      throw Error("Argument too long");
    }
    const member = this.members.get(actor);
    if (!member) throw Error("No membership");
    if (op === "channel") {
      if (!pathPattern.test(arg)) throw Error("Use e.g. games/team1");
      member.channel = arg;
    } else {
      if (member.role === "member") throw Error("Moderator required");
      const target = this.members.get(arg);
      if (op === "lock" || op === "unlock") this.locked = op === "lock";
      else if (op === "topic") this.topicText = arg;
      else if (op === "welcome") this.welcome = arg;
      else if (op === "pin") this.pin = arg;
      else if (op === "approve" || op === "deny") {
        const req = this.waiting.get(arg);
        if (!req || req.expires <= Date.now() || this.bans.has(arg)) {
          throw Error("No valid request");
        }
        if (op === "deny") this.reject(arg, "Request denied");
        else {
          if (this.members.size >= 32) throw Error("Room full");
          this.waiting.delete(arg);
          this.removed.delete(arg);
          const name = this.links.get(arg)?.name || req.name;
          this.members.set(arg, {
            role: "member",
            channel: main,
            ...(name ? { name: name.slice(0, 64) } : {}),
          });
        }
      } else if (op === "unban" && actor === this.owner) {
        this.bans.delete(arg);
        this.bannedNames.delete(arg);
      } else {
        if (
          !target ||
          arg === this.owner ||
          arg === actor ||
          (target.role === "admin" && actor !== this.owner)
        ) {
          throw Error("Protected or unknown user");
        }
        if ((op === "admin" || op === "demote") && actor === this.owner) {
          target.role = op === "admin" ? "admin" : "member";
        } else if (op === "kick" || op === "ban") {
          const bannedName = this.links.get(arg)?.name || target.name;
          this.members.delete(arg);
          this.grace.delete(arg);
          this.removed.add(arg);
          if (op === "ban") {
            this.bans.add(arg);
            if (bannedName) this.bannedNames.set(arg, bannedName.slice(0, 64));
          }
          this.reject(arg, op === "ban" ? "Blocked" : "Removed");
        } else throw Error("Owner required");
      }
    }
    this.publish();
  }
}
module.exports = Managed;
