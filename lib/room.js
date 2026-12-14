"use strict";

const { EventEmitter } = require("events");
const crypto = require("crypto");
const Hyperswarm = require("hyperswarm");
const Protomux = require("protomux");
const c = require("compact-encoding");
const b4a = require("b4a");
const { performance } = require("perf_hooks");
const { Link, envelope } = require("./timing");
const { parseTarget } = require("./invite");

class ParonRoom extends EventEmitter {
  constructor(options = {}) {
    super();

    this.name = options.name || "Anonymous";
    this.peerId = options.peerId || crypto.randomBytes(8).toString("hex");
    this.isMuted = !!options.isMuted;

    this.roomName = null;
    this.topic = null;
    this.roomCode = null;

    this.swarmOptions =
      options.swarmOptions ||
      (options.bootstrap ? { bootstrap: options.bootstrap } : {});
    this.swarm = null;
    this.discovery = null;
    this.peers = new Map(); // peerId -> { peerId, name, isMuted, messages, conn }
    this.opened = false;
    this.closing = false;
    this.timing = options.timing !== false;
    this.sequence = 0;
    this.probeId = 0;
    this.recovering = new Map();
  }

  /**
   * Derive a 32-byte topic from either a raw 64-char hex code or a human-friendly room name.
   */
  static deriveTopic(input) {
    const clean = parseTarget(input || "");
    if (!clean) throw new Error("Room name or code cannot be empty.");

    // If already 64 hex characters (32 bytes)
    if (/^[0-9a-fA-F]{64}$/.test(clean)) {
      return {
        topic: b4a.from(clean, "hex"),
        roomCode: clean.toLowerCase(),
        roomName: "Code room (" + clean.slice(0, 8) + "...)",
      };
    }

    // Otherwise derive SHA256 from normalized room name
    const normalized = clean.toLowerCase();
    const topic = crypto
      .createHash("sha256")
      .update("paron:v1:room:" + normalized)
      .digest();
    const roomCode = b4a.toString(topic, "hex");

    return {
      topic,
      roomCode,
      roomName: clean,
    };
  }

  /**
   * Join a room by name or code.
   */
  async join(roomInput) {
    if (this.opened) throw new Error("Room is already open.");

    const { topic, roomCode, roomName } = ParonRoom.deriveTopic(roomInput);
    this.topic = topic;
    this.roomCode = roomCode;
    this.roomName = roomName;

    this.swarm = new Hyperswarm(this.swarmOptions);

    this.swarm.on("connection", (conn) => {
      this._handleConnection(conn);
    });

    this.discovery = this.swarm.join(this.topic, {
      client: true,
      server: true,
    });
    await this.discovery.flushed();
    if (this.closing) return this;
    this.opened = true;

    this.emit("ready", {
      roomName: this.roomName,
      roomCode: this.roomCode,
      topic: this.topic,
    });

    return this;
  }

  ping(peer, now) {
    if (!peer.channel.drained || peer.channel.closed) return;
    const id = ++this.probeId;
    peer.link.pending = { id, now };
    try {
      peer.messages.state.send({ ping: id });
    } catch {
      peer.conn.destroy();
    }
  }

  probe(now = performance.now()) {
    let active = false;
    for (const peer of this.peers.values()) {
      const link = peer.link;
      if (!link || this.closing) continue;
      active = true;
      if (now - link.lastSeen >= 18000) {
        peer.conn.destroy();
        continue;
      }
      if (link.pending) link.rtt = null;
      this.ping(peer, now);
    }
    if (!active) {
      clearInterval(this.heartbeat);
      this.heartbeat = null;
    } else this.emit("network");
  }

  networkStats() {
    return Array.from(this.peers.values(), ({ name, link }) => ({
      name,
      rtt: link?.rtt ?? null,
      jitter: link?.samples ? link.jitter : null,
      target: link?.target ?? null,
      gaps: link?.gaps ?? null,
      skipped: link?.skipped ?? null,
    }));
  }

  _handleConnection(conn) {
    if (this.closing) return conn.destroy();
    const mux = Protomux.from(conn);

    let remotePeerId = null;
    let remoteName = "Unknown";
    let remoteIsMuted = false;
    const current = () => {
      const peer = this.peers.get(remotePeerId);
      return !this.closing && peer?.conn === conn ? peer : null;
    };

    const channel = mux.createChannel({
      protocol: "paron/voip/v1",
      onopen: () => {
        // Send our handshake
        handshakeMsg.send({
          peerId: this.peerId,
          name: this.name,
          isMuted: this.isMuted,
          timing: this.timing ? 1 : 0,
        });
      },
      onclose: () => {
        if (remotePeerId && this.peers.has(remotePeerId)) {
          const peer = this.peers.get(remotePeerId);
          // Only trigger leave and delete if this was the active connection
          if (peer.conn === conn) {
            this.peers.delete(remotePeerId);
            if (!this.closing && !peer.goodbye && peer.link) {
              // Hyperswarm owns retries. Bound how long the UI tracks a loss.
              const timeout = setTimeout(() => {
                this.recovering.delete(remotePeerId);
                this.emit("recovery-expired", remotePeerId);
              }, 30000);
              timeout.unref();
              this.recovering.set(remotePeerId, timeout);
            }
            this.emit("peer-leave", peer);
          }
        }
      },
    });

    const handshakeMsg = channel.addMessage({
      encoding: c.json,
      onmessage: (msg) => {
        if (
          this.closing ||
          remotePeerId ||
          typeof msg?.peerId !== "string" ||
          !msg.peerId ||
          msg.peerId === this.peerId
        ) {
          return;
        }
        remotePeerId = msg.peerId;
        remoteName =
          typeof msg.name === "string" && msg.name ? msg.name : "Unnamed";
        remoteIsMuted = !!msg.isMuted;

        // Clean up old duplicate connection if exists
        const existing = this.peers.get(remotePeerId);
        const peer = {
          channel,
          link:
            this.timing && msg.timing === 1
              ? new Link(performance.now())
              : null,
          peerId: remotePeerId,
          name: remoteName,
          isMuted: remoteIsMuted,
          messages: {
            state: stateMsg,
            audio: audioMsg,
            chat: chatMsg,
          },
          conn,
        };

        this.peers.set(remotePeerId, peer);
        if (existing && existing.conn !== conn) existing.conn.destroy();
        peer.restored = this.recovering.has(remotePeerId) || !!existing;
        clearTimeout(this.recovering.get(remotePeerId));
        this.recovering.delete(remotePeerId);
        this.emit("peer-join", peer);
        if (peer.link && !this.closing) {
          if (!this.heartbeat) {
            this.heartbeat = setInterval(() => this.probe(), 3000);
            this.heartbeat.unref();
          }
          this.ping(peer, performance.now());
        }
      },
    });

    const stateMsg = channel.addMessage({
      encoding: c.json,
      onmessage: (msg) => {
        const peer = current();
        if (!peer || !msg) return;
        if (peer.link) {
          const now = performance.now();
          peer.link.lastSeen = now;
          if (Number.isSafeInteger(msg.ping) && channel.drained) {
            stateMsg.send({ pong: msg.ping });
          }
          if (peer.link.pending && msg.pong === peer.link.pending.id) {
            peer.link.rtt = Math.round(now - peer.link.pending.now);
            peer.link.pending = null;
            this.emit("network");
          }
          if (msg.goodbye === true) peer.goodbye = true;
        }
        if (typeof msg.isMuted === "boolean") {
          peer.isMuted = msg.isMuted;
          this.emit("peer-state", peer);
        }
      },
    });

    const audioMsg = channel.addMessage({
      encoding: c.buffer,
      onmessage: (buf) => {
        const peer = current();
        if (!peer || !buf?.length || buf.length > 1283) return;
        const data = peer.link
          ? peer.link.receive(buf, performance.now())
          : buf;
        if (!data) return;
        this.emit("audio", {
          peerId: remotePeerId,
          data,
          target: peer.link?.target,
        });
      },
    });

    const chatMsg = channel.addMessage({
      encoding: c.json,
      onmessage: (msg) => {
        const peer = current();
        if (!peer || typeof msg?.text !== "string") return;
        if (peer.link) peer.link.lastSeen = performance.now();
        this.emit("chat", {
          peerId: remotePeerId,
          name: remoteName,
          text: msg.text,
          time: msg.time || Date.now(),
        });
      },
    });

    channel.open();
  }

  setMute(isMuted) {
    this.isMuted = !!isMuted;
    this.broadcastState({ isMuted: this.isMuted });
    this.emit("self-state", { isMuted: this.isMuted });
  }

  toggleMute() {
    this.setMute(!this.isMuted);
    return this.isMuted;
  }

  broadcastState(state) {
    for (const peer of this.peers.values()) {
      try {
        peer.messages.state.send(state);
      } catch (err) {
        // Ignore send errors on dying connections
      }
    }
  }

  broadcastAudio(buffer) {
    if (this.isMuted || this.closing || !buffer?.length) return;
    const sequence = this.sequence++ >>> 0;
    let packet;
    for (const peer of this.peers.values()) {
      try {
        if (!peer.channel.drained) {
          if (peer.link) peer.link.skipped++;
          continue;
        }
        if (peer.link) packet ||= envelope(buffer, sequence, performance.now());
        peer.messages.audio.send(peer.link ? packet : buffer);
      } catch (err) {
        // Ignore
      }
    }
  }

  broadcastChat(text) {
    const payload = {
      text,
      time: Date.now(),
    };
    for (const peer of this.peers.values()) {
      try {
        peer.messages.chat.send(payload);
      } catch (err) {
        // Ignore
      }
    }
    return payload;
  }

  getMembers() {
    const members = [
      {
        peerId: this.peerId,
        name: this.name,
        isMuted: this.isMuted,
        isSelf: true,
      },
    ];

    for (const peer of this.peers.values()) {
      members.push({
        peerId: peer.peerId,
        name: peer.name,
        isMuted: peer.isMuted,
        rtt: peer.link?.rtt,
        isSelf: false,
      });
    }

    return members;
  }

  async leave() {
    if (this.closing) return;
    this.closing = true;
    clearInterval(this.heartbeat);
    for (const timer of this.recovering.values()) clearTimeout(timer);
    this.recovering.clear();
    this.broadcastState({ goodbye: true });

    if (this.discovery) {
      await this.discovery.destroy();
    }

    if (this.swarm) {
      await this.swarm.destroy();
    }

    this.peers.clear();
    this.opened = false;
    this.emit("close");
  }
}

module.exports = ParonRoom;
