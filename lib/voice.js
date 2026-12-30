"use strict";

// Payloads only travel inside the established SecretStream connection.
// A probe is a uint32 id. Voice is [uint16 primary size][timed Opus]
// followed, when space permits, by the previous timed Opus frame.
const LIMIT = 1100;
const TIMEOUT = 6500;
const MAX_PENDING = 4;

function pack(packet, previous) {
  if (packet.length + 2 > LIMIT) return null;
  if (
    previous &&
    (packet.length + previous.length + 2 > LIMIT ||
      (packet.readUInt32LE() - previous.readUInt32LE()) >>> 0 !== 1 ||
      (packet.readUInt32LE(4) - previous.readUInt32LE(4)) >>> 0 > 60)
  ) {
    previous = null;
  }
  const bytes = Buffer.allocUnsafe(2 + packet.length + (previous?.length || 0));
  bytes.writeUInt16LE(packet.length);
  packet.copy(bytes, 2);
  if (previous) previous.copy(bytes, 2 + packet.length);
  return bytes;
}

class Voice {
  constructor(conn, link) {
    this.conn = conn;
    this.link = link;
    this.pending = 0;
    this.probeId = null;
    this.until = 0;
    this.heldUntil = 0;
    this.previous = null;
    this.recovered = 0;
  }

  send(bytes) {
    // Limit outstanding writes even when UDX is unable to flush.
    if (this.pending >= MAX_PENDING) return false;
    try {
      const sent = this.conn.send(bytes);
      if (!sent) return false;
      this.pending++;
      const done = (ok) => {
        this.pending--;
        if (!ok) this.until = 0;
      };
      sent.then(done, () => done(false));
      return true;
    } catch {
      return false;
    }
  }

  probe(id, now) {
    const bytes = Buffer.allocUnsafe(4);
    bytes.writeUInt32LE(id);
    this.probeId = this.send(bytes) ? id : null;
    this.probed = now;
  }

  confirm(id, now) {
    if (
      this.probeId === null ||
      id !== this.probeId ||
      now - this.probed >= 3000
    ) {
      return;
    }
    this.probeId = null;
    this.until = now + TIMEOUT;
  }

  reset() {
    this.previous = null;
    this.until = 0;
    this.heldUntil = 0;
    this.probeId = null;
  }

  // Pause datagrams while an unmute state change is in flight on the ordered
  // stream, remembering a still-valid confirmation to resume on pong.
  hold() {
    this.previous = null;
    this.heldUntil = Math.max(this.heldUntil, this.until);
    this.until = 0;
    this.probeId = null;
  }

  resume(now) {
    if (this.heldUntil > now) {
      this.until = Math.max(this.until, this.heldUntil);
    }
    this.heldUntil = 0;
  }

  transmit(packet, now) {
    if (now >= this.until) {
      this.previous = null;
      return false;
    }
    if (this.pending >= MAX_PENDING) {
      this.link.skipped++;
      return true;
    }
    const bytes = pack(packet, this.previous);
    if (!bytes || !this.send(bytes)) {
      this.previous = null;
      return false;
    }
    this.previous = packet;
    return true;
  }

  receive(bytes, now, deliver) {
    if (bytes.length < 11 || bytes.length > LIMIT) return;
    const end = 2 + bytes.readUInt16LE();
    if (end < 11 || end > bytes.length) return;
    const packet = bytes.subarray(2, end);
    const seq = packet.readUInt32LE();
    const last = this.link.sequence;
    const step = (seq - last) >>> 0;
    if (last !== undefined && (!step || step >= 0x80000000)) return;

    // Repair before decoding. A late original must never advance Opus twice.
    if (bytes.length - end > 8 && (last === undefined || step > 1)) {
      const previous = bytes.subarray(end);
      if (
        (seq - previous.readUInt32LE()) >>> 0 === 1 &&
        (packet.readUInt32LE(4) - previous.readUInt32LE(4)) >>> 0 <= 60
      ) {
        this.recovered++;
        deliver(previous, now, true);
      }
    }
    deliver(packet, now);
  }
}

module.exports = Voice;
