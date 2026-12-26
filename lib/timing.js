"use strict";

// Sequence and monotonic send time both wrap at 2^32. No clock sync required.
function envelope(data, sequence, now) {
  const packet = Buffer.allocUnsafe(data.length + 8);
  packet.writeUInt32LE(sequence >>> 0);
  packet.writeUInt32LE(now >>> 0, 4);
  data.copy(packet, 8);
  return packet;
}

class Link {
  constructor(now) {
    this.lastSeen = now;
    this.nextSequence = 0; // Outbound only. sequence tracks incoming frames.
    this.rtt = null;
    this.pending = null;
    this.jitter = 0;
    this.samples = 0;
    this.target = 20;
    this.gaps = 0;
    this.missing = 0;
    this.skipped = 0;
    this.stable = 0;
  }

  receive(packet, now, recovered = false) {
    if (packet.length <= 8) return null;
    const sequence = packet.readUInt32LE();
    const sent = packet.readUInt32LE(4);
    let missing = 0;
    if (this.sequence !== undefined) {
      const step = (sequence - this.sequence) >>> 0;
      if (!step || step >= 0x80000000) return null;
      this.gaps += step - 1;
      const spacing = (sent - this.sent) >>> 0;
      // A short hole in running speech. Longer ones are usually deliberate,
      // such as a private call, and must not be filled in.
      if (step <= 4 && spacing <= step * 20 + 40) missing = step - 1;
      // Ignore pauses, skipped packets and the encoder's pre-roll burst.
      if (
        !recovered &&
        this.arrived !== undefined &&
        step === 1 &&
        spacing > 0 &&
        spacing <= 100
      ) {
        this.samples++;
        const variation = Math.min(120, Math.abs(now - this.arrived - spacing));
        this.jitter += (variation - this.jitter) / 16;
        const goal = this.jitter >= 12 ? 60 : this.jitter >= 5 ? 40 : 20;
        if (goal >= this.target) {
          this.target = goal;
          this.stable = 0;
        } else if (++this.stable >= 50) {
          this.target -= 20;
          this.stable = 0;
        }
      }
    }
    this.missing = missing;
    this.sequence = sequence;
    this.sent = sent;
    this.arrived = recovered ? undefined : now;
    this.lastSeen = now;
    return packet.subarray(8);
  }
}

module.exports = { Link, envelope };
