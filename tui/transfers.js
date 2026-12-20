"use strict";
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const { clean } = require("./screen");
const { tell } = require("./social");

const LIMIT = 4 * 1024 * 1024,
  CHUNK = 12 * 1024;
const hash = (bytes) => crypto.createHash("sha256").update(bytes).digest("hex");
const id = () => crypto.randomBytes(12).toString("hex");

// One outbound and one accepted inbound transfer. Each chunk needs an ACK
// from the original connection, bounding queued data on slow links.
class Transfers {
  constructor(session, dir) {
    this.s = session;
    this.dir = dir;
    this.offers = new Map();
  }
  note(text) {
    this.s.log("", text);
  }
  offer(peer, file) {
    if (this.out) throw Error("A transfer is already in progress");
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
    this.out = { peer, wire, bytes, offset: 0, expires: Date.now() + 60000 };
    this.note("Offered " + name + " to " + peer.name + " · awaiting consent");
  }
  decide(ticket, accept) {
    const offer = this.offers.get(ticket);
    if (!offer || Date.now() > offer.expires) {
      throw Error("Unknown or expired file offer");
    }
    if (accept && this.input) throw Error("Finish the current download first");
    this.offers.delete(ticket);
    const { peer, wire } = offer;
    if (!accept) return tell(this.s, peer, { kind: "decline", wire });
    const nonce = id();
    tell(this.s, peer, { kind: "accept", wire, nonce });
    this.input = {
      ...offer,
      nonce,
      bytes: Buffer.alloc(offer.size),
      offset: 0,
      expires: Date.now() + 60000,
    };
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
      const ticket = id().slice(0, 10);
      this.offers.set(ticket, {
        wire,
        peer,
        name: clean(a.name),
        size: a.size,
        digest: a.digest,
        expires: Date.now() + 60000,
      });
      this.note(
        peer.name +
          " offers " +
          clean(a.name) +
          " (" +
          a.size +
          " bytes) · /accept " +
          ticket +
          " or /decline " +
          ticket,
      );
      return;
    }
    const tx = this.out;
    if (tx && tx.peer === peer && tx.wire === wire && Date.now() < tx.expires) {
      if (a.kind === "decline") {
        this.out = null;
        this.note("File declined");
        return;
      }
      if (
        a.kind === "accept" &&
        !tx.nonce &&
        typeof a.nonce === "string" &&
        /^[a-f0-9]{24}$/.test(a.nonce)
      ) {
        tx.nonce = a.nonce;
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
        return;
      }
      const part = tx.bytes.subarray(tx.offset, tx.offset + CHUNK);
      tell(this.s, peer, {
        kind: "chunk",
        wire,
        nonce: tx.nonce,
        offset: tx.offset,
        data: part.toString("base64"),
      });
      tx.offset += part.length;
      tx.expires = Date.now() + 60000;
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
      if (hash(rx.bytes) !== rx.digest) throw Error("File checksum mismatch");
      // A remote filename is a label, never a path or executable extension.
      const name = id() + ".download";
      fs.mkdirSync(this.dir, { recursive: true, mode: 0o700 });
      fs.writeFileSync(path.join(this.dir, name), rx.bytes, {
        flag: "wx",
        mode: 0o600,
      });
      this.note(rx.name + " saved as " + path.join(this.dir, name));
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
    for (const [key, o] of this.offers) if (stale(o)) this.offers.delete(key);
    for (const field of ["input", "out"]) {
      if (this[field] && stale(this[field])) {
        this[field] = null;
        this.note("File transfer interrupted");
      }
    }
  }
  close() {
    this.input = this.out = null;
    this.offers.clear();
  }
}
module.exports = Transfers;
