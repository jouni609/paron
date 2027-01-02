"use strict";
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const crypto = require("node:crypto");
const { clean } = require("./screen");
const { tell } = require("./social");

const LIMIT = 4 * 1024 * 1024,
  CHUNK = 12 * 1024;
const hash = (bytes) => crypto.createHash("sha256").update(bytes).digest("hex");
const id = () => crypto.randomBytes(12).toString("hex");

function formatBytes(bytes) {
  if (bytes < 1024) return bytes + " B";
  if (bytes < 1024 * 1024) {
    const kib = bytes / 1024;
    return (kib >= 100 ? Math.round(kib) : Number(kib.toFixed(1))) + " KiB";
  }
  const mib = bytes / (1024 * 1024);
  return Number(mib.toFixed(1)) + " MiB";
}

function normalizePath(input) {
  let file = String(input || "").trim();
  if (
    file.length >= 2 &&
    ((file.startsWith('"') && file.endsWith('"')) ||
      (file.startsWith("'") && file.endsWith("'")))
  ) {
    file = file.slice(1, -1).trim();
  }
  if (file === "~") return os.homedir();
  if (file.startsWith("~/") || file.startsWith("~\\")) {
    return path.join(os.homedir(), file.slice(2));
  }
  return file;
}

// A remote filename is a label, never a path or executable extension.
function safeFilename(remoteName) {
  const base = String(remoteName || "")
    .split(/[\\/]/)
    .pop()
    .replace(/\.[^.]*$/, "");
  const stem = base
    .replace(/[^a-zA-Z0-9_-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 32)
    .toLowerCase();
  return (stem ? stem + "-" : "") + id().slice(0, 12) + ".download";
}

// One outbound and one accepted inbound transfer. Each chunk needs an ACK
// from the original connection, bounding queued data on slow links.
class Transfers {
  constructor(session, dir) {
    this.s = session;
    this.dir = dir;
    this.offers = new Map();
    this.lastPaint = 0;
  }
  note(text) {
    this.s.log("", text);
  }
  notifyProgress(force = false) {
    const now = Date.now();
    if (force || now - this.lastPaint >= 100) {
      this.lastPaint = now;
      this.s.changed?.();
    }
  }
  get progress() {
    const rx = this.input;
    const tx = this.out;
    const active = rx || tx;
    if (!active) return null;
    const direction = active === rx ? "download" : "upload";
    const total = active.size ?? active.bytes?.length ?? 0;
    const transferred = Math.min(active.offset || 0, total);
    const percent =
      total > 0 ? Math.min(100, Math.floor((transferred * 100) / total)) : 0;
    return {
      direction,
      waiting: direction === "upload" && !active.accepted,
      name: active.name,
      peer: active.peer?.name || "",
      transferred,
      total,
      percent,
    };
  }
  offer(peer, rawFile) {
    if (this.out) throw Error("A transfer is already in progress");
    const file = normalizePath(rawFile);
    if (!path.isAbsolute(file)) throw Error("Supply an absolute file path");
    const stat = fs.lstatSync(file);
    if (!stat.isFile() || stat.size < 1 || stat.size > LIMIT) {
      throw Error("Choose a regular file, 1 byte to 4 MiB");
    }
    const bytes = fs.readFileSync(file);
    if (bytes.length !== stat.size) throw Error("File changed, try again");
    const wire = id();
    const name = clean(path.basename(file)).slice(0, 120);
    tell(this.s, peer, {
      kind: "offer",
      wire,
      name,
      size: bytes.length,
      digest: hash(bytes),
    });
    this.out = {
      peer,
      wire,
      name,
      size: bytes.length,
      bytes,
      offset: 0,
      accepted: false,
      expires: Date.now() + 60000,
    };
    this.note(
      "Offered " +
        name +
        " (" +
        formatBytes(bytes.length) +
        ") to " +
        peer.name +
        " · awaiting consent",
    );
    this.notifyProgress(true);
  }
  decide(ticket, accept) {
    const now = Date.now();
    for (const [k, o] of this.offers) {
      if (now > o.expires) this.offers.delete(k);
    }
    let key = typeof ticket === "string" ? ticket.trim() : "";
    if (!key) {
      if (this.offers.size === 1) {
        key = this.offers.keys().next().value;
      } else if (this.offers.size > 1) {
        throw Error(
          "Multiple offers pending · specify ID (" +
            [...this.offers.keys()].join(", ") +
            ")",
        );
      } else {
        throw Error("No pending file offer");
      }
    }
    const offer = this.offers.get(key);
    if (!offer || now > offer.expires) {
      throw Error("Unknown or expired file offer");
    }
    if (accept && this.input) throw Error("Finish the current download first");
    this.offers.delete(key);
    const { peer, wire } = offer;
    if (!accept) {
      tell(this.s, peer, { kind: "decline", wire });
      this.note("Declined " + offer.name);
      this.notifyProgress(true);
      return;
    }
    const nonce = id();
    this.input = {
      ...offer,
      nonce,
      bytes: Buffer.alloc(offer.size),
      offset: 0,
      expires: Date.now() + 60000,
    };
    try {
      tell(this.s, peer, { kind: "accept", wire, nonce });
    } catch (err) {
      this.input = null;
      throw err;
    }
    this.notifyProgress(true);
  }
  cancel() {
    let cancelled = 0;
    for (const field of ["input", "out"]) {
      const tr = this[field];
      if (!tr) continue;
      this[field] = null;
      cancelled++;
      try {
        this.s.room.action({ kind: "cancel", wire: tr.wire }, tr.peer);
      } catch {
        // Ignore if peer is no longer reachable.
      }
      this.note(
        "Cancelled " + (field === "out" ? "sending " : "receiving ") + tr.name,
      );
    }
    if (!cancelled) throw Error("No active file transfer");
    this.notifyProgress(true);
  }
  receive(peer, a) {
    const wire = a.wire;
    if (typeof wire !== "string" || !/^[a-f0-9]{24}$/.test(wire)) return;
    if (a.kind === "offer") {
      if (
        !Number.isInteger(a.size) ||
        a.size < 1 ||
        a.size > LIMIT ||
        typeof a.name !== "string" ||
        !a.name ||
        a.name.length > 120 ||
        typeof a.digest !== "string" ||
        !/^[a-f0-9]{64}$/.test(a.digest) ||
        this.offers.size >= 8 ||
        [...this.offers.values()].some((o) => o.peer === peer)
      ) {
        return;
      }
      let ticket = id().slice(0, 6);
      while (this.offers.has(ticket)) ticket = id().slice(0, 6);
      const name = clean(a.name);
      this.offers.set(ticket, {
        wire,
        peer,
        name,
        size: a.size,
        digest: a.digest,
        expires: Date.now() + 60000,
      });
      this.note(
        peer.name +
          " offers " +
          name +
          " (" +
          formatBytes(a.size) +
          ") · /accept " +
          ticket +
          " or /decline " +
          ticket,
      );
      this.notifyProgress(true);
      return;
    }
    if (a.kind === "cancel") {
      if (this.out && this.out.peer === peer && this.out.wire === wire) {
        const name = this.out.name;
        this.out = null;
        this.note(peer.name + " cancelled " + name);
        this.notifyProgress(true);
        return;
      }
      if (this.input && this.input.peer === peer && this.input.wire === wire) {
        const name = this.input.name;
        this.input = null;
        this.note(peer.name + " cancelled " + name);
        this.notifyProgress(true);
        return;
      }
      for (const [ticket, o] of this.offers) {
        if (o.peer === peer && o.wire === wire) {
          this.offers.delete(ticket);
          this.note(peer.name + " cancelled " + o.name);
          this.notifyProgress(true);
          return;
        }
      }
      return;
    }
    const tx = this.out;
    if (tx && tx.peer === peer && tx.wire === wire && Date.now() < tx.expires) {
      if (a.kind === "decline") {
        this.out = null;
        this.note("File declined");
        this.notifyProgress(true);
        return;
      }
      if (
        a.kind === "accept" &&
        !tx.nonce &&
        typeof a.nonce === "string" &&
        /^[a-f0-9]{24}$/.test(a.nonce)
      ) {
        tx.nonce = a.nonce;
        tx.accepted = true;
      } else if (
        a.kind !== "ack" ||
        !tx.nonce ||
        a.nonce !== tx.nonce ||
        a.offset !== tx.offset
      ) {
        return;
      }
      if (tx.offset === tx.bytes.length) {
        this.note("File receipt confirmed by " + peer.name);
        this.out = null;
        this.notifyProgress(true);
        return;
      }
      const start = tx.offset;
      const part = tx.bytes.subarray(start, start + CHUNK);
      tx.offset = start + part.length;
      tx.expires = Date.now() + 60000;
      tell(this.s, peer, {
        kind: "chunk",
        wire,
        nonce: tx.nonce,
        offset: start,
        data: part.toString("base64"),
      });
      this.notifyProgress();
      return;
    }
    const rx = this.input;
    if (
      a.kind !== "chunk" ||
      !rx ||
      rx.peer !== peer ||
      rx.wire !== wire ||
      a.nonce !== rx.nonce ||
      a.offset !== rx.offset ||
      typeof a.data !== "string" ||
      a.data.length > (CHUNK * 4) / 3 ||
      Date.now() > rx.expires
    ) {
      return;
    }
    const block = Buffer.from(a.data, "base64");
    if (block.length !== Math.min(CHUNK, rx.size - rx.offset)) return;
    block.copy(rx.bytes, rx.offset);
    rx.offset += block.length;
    rx.expires = Date.now() + 60000;
    if (rx.offset === rx.size) {
      this.input = null;
      if (hash(rx.bytes) !== rx.digest) {
        this.notifyProgress(true);
        throw Error("File checksum mismatch");
      }
      const name = safeFilename(rx.name);
      fs.mkdirSync(this.dir, { recursive: true, mode: 0o700 });
      fs.writeFileSync(path.join(this.dir, name), rx.bytes, {
        flag: "wx",
        mode: 0o600,
      });
      this.note(rx.name + " saved as " + path.join(this.dir, name));
      this.notifyProgress(true);
    } else {
      this.notifyProgress();
    }
    tell(this.s, peer, {
      kind: "ack",
      wire,
      nonce: rx.nonce,
      offset: rx.offset,
    });
  }
  expire(peer = null) {
    const stale = (o) => (peer ? o.peer === peer : Date.now() > o.expires);
    let dirty = false;
    for (const [key, o] of this.offers) {
      if (stale(o)) {
        this.offers.delete(key);
        dirty = true;
      }
    }
    for (const field of ["input", "out"]) {
      if (this[field] && stale(this[field])) {
        this[field] = null;
        this.note("File transfer interrupted");
        dirty = true;
      }
    }
    if (dirty) this.notifyProgress(true);
  }
  close() {
    this.input = this.out = null;
    this.offers.clear();
  }
}
Transfers.formatBytes = formatBytes;
Transfers.normalizePath = normalizePath;
Transfers.safeFilename = safeFilename;
module.exports = Transfers;
