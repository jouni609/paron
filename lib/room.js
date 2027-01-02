"use strict";

const { EventEmitter } = require("events");
const crypto = require("crypto");
const Hyperswarm = require("hyperswarm");
const Protomux = require("protomux");
const c = require("compact-encoding");
const b4a = require("b4a");
const { performance } = require("perf_hooks");
const Voice = require("./voice");
const { Link, envelope } = require("./timing");
const Managed = require("./managed");
const { parseTarget, managedTarget } = require("./invite");

const JOIN_REFRESH_DELAYS = [500, 3000];

class ParonRoom extends EventEmitter {
  constructor(options = {}) {
    super();

    this.host = !!options.host;
    this.name = options.name || "Anonymous";
    this.peerId = options.peerId || crypto.randomBytes(8).toString("hex");
    this.isMuted = !!options.isMuted;
    this.persistent = !!options.seed;
    this.presence = "online";
    this.social = options.social !== false;
    this.listening = options.listening !== false;
    this.voiceTarget = null;

    this.roomName = null;
    this.topic = null;
    this.roomCode = null;

    this.swarmOptions =
      options.swarmOptions ||
      (options.bootstrap ? { bootstrap: options.bootstrap } : {});
    if (options.seed) {
      this.swarmOptions = { ...this.swarmOptions, seed: options.seed };
    }
    this.swarm = null;
    this.discovery = null;
    this.joinRefresh = null;
    this.peers = new Map(); // peerId -> { peerId, name, isMuted, messages, conn }
    this.opened = false;
    this.closing = false;
    this.timing = options.timing !== false;
    this.datagrams = options.datagrams ?? process.env.PARON_VOICE !== "stream";
    this.sequence = 0; // Room-wide frame count for the network test sender.
    this.probeId = 0;
    this.recovering = new Map();
  }

  /**
   * Derive a 32-byte topic from either a raw 64-char hex code or a human-friendly room name.
   */
  static deriveTopic(input) {
    const clean = parseTarget(input || "");
    if (managedTarget(clean)) {
      throw Error("Managed link requires owner verification");
    }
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

    const link =
      !this.host && managedTarget(roomInput) ? roomInput.trim() : null;
    const basic = link || this.host ? null : ParonRoom.deriveTopic(roomInput);
    this.swarm = new Hyperswarm(this.swarmOptions);
    this.publicKey = b4a.toString(this.swarm.keyPair.publicKey, "hex");
    if (!basic) {
      this.peerId = this.publicKey;
      this.managed = new Managed(this, link);
      this.topic = this.managed.topic;
      this.roomCode = this.topic.toString("hex");
      this.roomName = "Hosted " + this.roomCode.slice(0, 6);
    } else {
      this.topic = basic.topic;
      this.roomName = basic.roomName;
      this.roomCode = basic.roomCode;
    }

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
    this._scheduleJoinRefresh();

    this.emit("ready", {
      roomName: this.roomName,
      roomCode: this.roomCode,
      topic: this.topic,
    });

    return this;
  }

  // Simultaneous lookups can all find the host before the other joiners
  // announce themselves. Repeat even when we already have a connection.
  _scheduleJoinRefresh(attempt = 0) {
    if (this.closing || attempt >= JOIN_REFRESH_DELAYS.length) return;
    const delay =
      JOIN_REFRESH_DELAYS[attempt] + Math.floor(Math.random() * 250);
    this.joinRefresh = setTimeout(async () => {
      this.joinRefresh = null;
      if (this.closing) return;
      try {
        await this.discovery.refresh();
      } catch {
        // A failed lookup must not interrupt established calls.
      }
      this._scheduleJoinRefresh(attempt + 1);
    }, delay);
    this.joinRefresh.unref();
  }

  startProbes(peer) {
    if (!peer.link || this.closing) return;
    peer.link.lastSeen = performance.now();
    if (!this.heartbeat) {
      this.heartbeat = setInterval(() => this.probe(), 3000);
      this.heartbeat.unref();
    }
    this.ping(peer, performance.now());
  }
  ping(peer, now) {
    if (!peer.channel.drained || peer.channel.closed) return;
    const id = ++this.probeId >>> 0;
    peer.link.pending = { id, now };
    try {
      peer.messages.state.send({ ping: id });
    } catch {
      peer.conn.destroy();
    }
  }

  probe(now = performance.now()) {
    let active = false;
    let changed = false;
    for (const peer of this.peers.values()) {
      const link = peer.link;
      if (!link || this.closing) continue;
      active = true;
      if (now - link.lastSeen >= 18000) {
        peer.conn.destroy();
        continue;
      }
      if (link.pending && link.rtt !== null) {
        link.rtt = null;
        changed = true;
      }
      this.ping(peer, now);
    }
    if (!active) {
      clearInterval(this.heartbeat);
      this.heartbeat = null;
    } else if (changed) {
      this.emit("network");
    }
  }

  networkStats() {
    const now = performance.now();
    return Array.from(this.peers.values(), ({ name, link, voice, trend }) => ({
      trend,
      transport: voice && now < voice.until ? "Datagram" : "Stream",
      recovered: voice?.recovered ?? null,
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
    const managed = this.managed;
    // Bind reusable transport identities to this topic and connection.
    // Anonymous clients can still speak to clients without this extension.
    const proof = (initiator) =>
      conn.handshakeHash && this.topic
        ? crypto
            .createHmac("sha256", this.topic)
            .update("paron:join:" + Number(initiator))
            .update(conn.handshakeHash)
            .digest("hex")
        : undefined;
    const remoteKey = conn.remotePublicKey
      ? b4a.toString(conn.remotePublicKey, "hex")
      : null;
    if (managed && !remoteKey) return conn.destroy();
    const mux = Protomux.from(conn);
    const datagrams =
      this.timing &&
      this.datagrams &&
      conn.enableSend === true &&
      typeof conn.send === "function";

    let remotePeerId = null;
    let remoteName = "Unknown";
    let remoteIsMuted = false;
    const current = () => {
      const peer = this.peers.get(remotePeerId);
      return !this.closing && peer?.conn === conn ? peer : null;
    };

    const channel = mux.createChannel({
      protocol: managed ? "paron/host/v1/" + this.roomCode : "paron/voip/v1",
      onopen: () => {
        // Send our handshake
        try {
          handshakeMsg.send({
            proof: proof(conn.isInitiator),
            ticket:
              managed && remoteKey === managed.owner
                ? managed.ticket
                : undefined,
            peerId: this.peerId,
            name: this.name,
            isMuted: this.isMuted,
            social: this.social ? 1 : 0,
            persistent: this.persistent,
            presence: this.presence,
            listening: this.listening,
            timing: this.timing ? 1 : 0,
            datagrams: datagrams ? 1 : 0,
          });
        } catch {
          conn.destroy();
        }
      },
      onclose: () => {
        conn.removeListener("message", onDatagram);
        if (managed) return managed.detach(remoteKey, conn);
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
          msg.peerId.length > 64 ||
          msg.peerId === this.peerId
        ) {
          return;
        }
        if (
          (managed || this.persistent || msg.persistent || msg.proof) &&
          (!msg.proof || msg.proof !== proof(!conn.isInitiator))
        ) {
          return conn.destroy();
        }
        remotePeerId = managed ? remoteKey : msg.peerId;
        remoteName =
          typeof msg.name === "string" && msg.name
            ? msg.name.slice(0, 64)
            : "Unnamed";
        remoteIsMuted = !!msg.isMuted;

        const now = performance.now();
        // Resolve simultaneous duplicate connections deterministically so both
        // peers keep the same socket instead of destroying each other's link.
        const existing = managed
          ? managed.links.get(remotePeerId)
          : this.peers.get(remotePeerId);
        const key = remoteKey;
        if (existing && existing.key !== key) return conn.destroy();
        if (
          existing &&
          existing.conn !== conn &&
          now - existing.openedAt < 5000 &&
          typeof conn.isInitiator === "boolean" &&
          typeof existing.conn.isInitiator === "boolean" &&
          conn.isInitiator !== existing.conn.isInitiator
        ) {
          const preferInitiator = this.peerId < remotePeerId;
          if (conn.isInitiator !== preferInitiator) {
            conn.destroy();
            return;
          }
        }
        const peer = {
          key,
          persistent: !!key && msg.persistent === true,
          social: msg.social === 1,
          listening: msg.listening !== false,
          trend: [],
          presence: msg.presence === "away" ? "away" : "online",
          channel,
          openedAt: now,
          link: this.timing && msg.timing === 1 ? new Link(now) : null,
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

        if (peer.link && datagrams && msg.datagrams === 1) {
          peer.voice = new Voice(conn, peer.link);
          conn.on("message", onDatagram);
        }
        if (managed) return managed.attach(peer, msg.ticket);
        this.peers.set(remotePeerId, peer);
        if (existing && existing.conn !== conn) existing.conn.destroy();
        peer.restored = this.recovering.has(remotePeerId) || !!existing;
        clearTimeout(this.recovering.get(remotePeerId));
        this.recovering.delete(remotePeerId);
        this.emit("peer-join", peer);
        this.startProbes(peer);
      },
    });

    const stateMsg = channel.addMessage({
      encoding: c.json,
      onmessage: (msg) => {
        if (managed && msg?.control && !this.closing) {
          const sender = managed.links.get(remoteKey);
          if (sender?.conn === conn) managed.receive(sender, msg.control);
          return;
        }
        const peer = current();
        if (!peer || !msg) return;
        if (typeof msg.listening === "boolean") {
          peer.listening = msg.listening;
          this.emit("peer-state", peer);
        }
        if (
          this.social &&
          peer.social &&
          msg.action &&
          typeof msg.action.kind === "string"
        ) {
          this.emit("action", peer, msg.action);
          return;
        }
        if (peer.link) {
          const now = performance.now();
          peer.link.lastSeen = now;
          if (Number.isSafeInteger(msg.ping) && channel.drained) {
            try {
              stateMsg.send({ pong: msg.ping });
            } catch {
              peer.conn.destroy();
            }
          }
          if (peer.link.pending && msg.pong === peer.link.pending.id) {
            peer.link.rtt = Math.round(now - peer.link.pending.now);
            peer.trend.push([peer.link.rtt, Math.round(peer.link.jitter)]);
            if (peer.trend.length > 24) peer.trend.shift();
            peer.link.pending = null;
            // The pong proves the remote has installed its message listener and
            // processed any preceding state change such as unmuting.
            peer.voice?.resume(now);
            peer.voice?.probe(msg.pong, now);
            this.emit("network");
          }
          if (peer.voice && Number.isInteger(msg.voiceAck)) {
            peer.voice.confirm(msg.voiceAck, now);
            this.emit("network");
          }
          if (msg.goodbye === true) peer.goodbye = true;
        }
        if (typeof msg.isMuted === "boolean") {
          peer.isMuted = msg.isMuted;
          if (peer.link && peer.isMuted && Number.isInteger(msg.nextSequence)) {
            // Reject late datagrams and resync streams from older senders
            // that used a room-wide sequence during private calls.
            peer.link.sequence = (msg.nextSequence - 1) >>> 0;
            peer.link.arrived = undefined;
          }
          this.emit("peer-state", peer);
        }
      },
    });

    const deliver = (buf, now, recovered) => {
      const peer = current();
      if (!peer || !buf?.length || buf.length > 1283) return;
      // An in-flight frame can arrive after a roster change. Account for
      // its sequence on the wire, but never play it in the new channel.
      const data = peer.link ? peer.link.receive(buf, now, recovered) : buf;
      if (managed && !managed.sameChannel(peer)) return;
      if (data) {
        this.emit("audio", {
          peerId: remotePeerId,
          data,
          target: peer.link?.target,
          missing: peer.link?.missing,
          recovered: !!recovered,
        });
      }
    };
    const onDatagram = (bytes) => {
      const peer = current();
      if (!peer?.voice || peer.goodbye) return;
      if (bytes.length === 4) {
        try {
          if (channel.drained) {
            stateMsg.send({ voiceAck: bytes.readUInt32LE() });
          }
        } catch {
          conn.destroy();
        }
      } else if (!peer.isMuted) {
        peer.voice.receive(bytes, performance.now(), deliver);
      }
    };
    const audioMsg = channel.addMessage({
      encoding: c.buffer,
      onmessage: (buf) => deliver(buf, performance.now()),
    });

    const chatMsg = channel.addMessage({
      encoding: c.json,
      onmessage: (msg) => {
        const peer = current();
        if (!peer || typeof msg?.text !== "string" || msg.text.length > 4096) {
          return;
        }
        if (peer.link) peer.link.lastSeen = performance.now();
        this.emit("chat", {
          id:
            typeof msg.id === "string" && /^[a-f0-9]{24}$/.test(msg.id)
              ? msg.id
              : null,
          key: peer.key,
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
    const now = performance.now();
    for (const peer of this.peers.values()) {
      this.sendState(peer, {
        isMuted: this.isMuted,
        nextSequence: peer.link?.nextSequence,
      });
      if (!peer.voice) continue;
      if (this.isMuted) {
        peer.voice.previous = null;
        peer.voice.heldUntil = 0;
      } else {
        // Keep the first frames ordered behind the unmute until its pong,
        // then immediately resume a still-valid datagram confirmation.
        peer.voice.hold();
        this.ping(peer, now);
      }
    }
    this.emit("self-state", { isMuted: this.isMuted });
  }

  toggleMute() {
    this.setMute(!this.isMuted);
    return this.isMuted;
  }

  sendState(peer, state) {
    try {
      peer.messages.state.send(state);
    } catch {
      // Ignore send errors on dying connections.
    }
  }

  broadcastState(state) {
    for (const peer of this.peers.values()) this.sendState(peer, state);
  }

  setListening(enabled) {
    if (this.listening === enabled) return;
    this.listening = enabled;
    this.broadcastState({ listening: enabled });
  }
  broadcastAudio(buffer) {
    if (this.isMuted || this.closing || !buffer?.length) return;
    this.sequence++;
    const now = performance.now();
    let packet;
    for (const peer of this.peers.values()) {
      if (
        peer.listening === false ||
        (this.voiceTarget && this.voiceTarget !== peer) ||
        (this.managed && !this.managed.sameChannel(peer))
      ) {
        if (peer.voice) peer.voice.previous = null;
        continue;
      }
      try {
        // Only intended recipients consume a number. Congestion still
        // creates a real gap, even if the transport can't accept the frame.
        if (peer.link) {
          const sequence = peer.link.nextSequence;
          peer.link.nextSequence = (sequence + 1) >>> 0;
          if (!packet || packet.readUInt32LE() !== sequence) {
            packet = envelope(buffer, sequence, now);
          }
        }
        if (peer.voice?.transmit(packet, now)) continue;
        if (!peer.channel.drained) {
          if (peer.link) peer.link.skipped++;
          continue;
        }
        peer.messages.audio.send(peer.link ? packet : buffer);
        // Carry the last stream-sent frame into the first datagram after a
        // transition so a faster datagram can repair a lagging stream frame.
        if (peer.voice && peer.link) peer.voice.previous = packet;
      } catch (err) {
        // Ignore
      }
    }
  }

  action(payload, recipient = null) {
    let sent = 0;
    if (this.closing) return 0;
    for (const peer of this.peers.values()) {
      if (!peer.social || (recipient && recipient !== peer)) continue;
      try {
        peer.messages.state.send({ action: payload });
        sent++;
      } catch {
        peer.conn.destroy();
      }
    }
    return sent;
  }

  broadcastChat(text) {
    const payload = {
      id: crypto.randomBytes(12).toString("hex"),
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
    const managed = this.managed;
    const selfMeta = managed?.members.get(this.publicKey);
    const members = [
      {
        peerId: this.peerId,
        key: this.publicKey,
        presence: this.presence,
        name: this.name,
        isMuted: this.isMuted,
        isSelf: true,
        ...(selfMeta ? { role: selfMeta.role, channel: selfMeta.channel } : {}),
      },
    ];

    for (const peer of this.peers.values()) {
      const meta = managed?.members.get(peer.key);
      members.push({
        peerId: peer.peerId,
        key: peer.key,
        presence: peer.presence,
        listening: peer.listening,
        name: peer.name,
        isMuted: peer.isMuted,
        rtt: peer.link?.rtt,
        isSelf: false,
        ...(meta ? { role: meta.role, channel: meta.channel } : {}),
      });
    }

    return members;
  }

  async leave() {
    if (this.closing) return;
    this.closing = true;
    clearTimeout(this.joinRefresh);
    this.joinRefresh = null;
    clearInterval(this.heartbeat);
    this.heartbeat = null;
    for (const timer of this.recovering.values()) clearTimeout(timer);
    this.recovering.clear();
    this.managed?.close();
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
