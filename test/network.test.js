const { test } = require("brittle");
const { once } = require("node:events");
const createTestnet = require("hyperdht/testnet");
const Room = require("../lib/room");
const { Link, envelope } = require("../lib/timing");
const Voice = require("../lib/voice");
const Mixer = require("../lib/mixer");
const Audio = require("../lib/audio");
const Codec = require("../lib/codec");
const { EventEmitter } = require("events");
const watch = (obj, event) =>
  once(obj, event, { signal: AbortSignal.timeout(6000) });

async function pair(t, timing = true, datagrams = true) {
  const net = await createTestnet(3);
  const swarmOptions = {
    bootstrap: net.bootstrap,
    backoffs: [100, 200, 500, 1000],
    jitter: 0,
  };
  const a = new Room({ name: "A", swarmOptions, datagrams: true });
  const b = new Room({ name: "B", swarmOptions, timing, datagrams });
  t.teardown(async () => {
    await Promise.all([a.leave(), b.leave()]);
    await net.destroy();
  });
  await a.join("timing");
  const joined = Promise.all([watch(a, "peer-join"), watch(b, "peer-join")]);
  await b.join(a.roomCode);
  await joined;
  return { a, b };
}

test("timing accepts wrapping counters, ignores stale data, pauses and pre-roll", (t) => {
  const link = new Link(0);
  const payload = Buffer.from([1, 2, 3]);
  const next = (seq, sent, now) =>
    link.receive(envelope(payload, seq, sent), now);
  t.alike(next(0xffffffff, 0xfffffff0, 100), payload);
  next(0, 4, 120);
  t.is(link.jitter, 0);
  t.is(next(0, 4, 121), null);
  t.is(next(0xffffffff, 2, 122), null);
  next(3, 64, 200);
  t.is(link.gaps, 2);
  next(4, 5000, 900);
  next(5, 5000, 920);
  t.is(link.jitter, 0);
  t.is(link.receive(Buffer.alloc(8), 0), null);
});
test("only short holes in running speech count as missing frames", (t) => {
  const link = new Link(0);
  const missing = (seq, sent) => {
    link.receive(envelope(Buffer.from([1]), seq, sent), sent);
    return link.missing;
  };
  t.is(missing(7, 0), 0);
  t.is(missing(8, 20), 0);
  t.is(missing(10, 60), 1);
  t.is(missing(14, 140), 3);
  t.is(missing(19, 240), 0);
  t.is(missing(21, 900), 0);
});
test("jitter raises the bounded target and sustained stability brings it back", (t) => {
  const link = new Link(0);
  for (let i = 0; i < 60; i++) {
    link.receive(envelope(Buffer.from([1]), i, 20 * i), 20 * i + (i % 2) * 18);
  }
  t.is(link.target, 60);
  for (let i = 60; i < 250; i++) {
    link.receive(envelope(Buffer.from([1]), i, 20 * i), 20 * i);
  }
  t.is(link.target, 20);
});
test("separate peer start delays do not stall other voices or strand a short utterance", (t) => {
  const a = new Audio();
  const played = [];
  a.running = true;
  a.ao = Object.assign(new EventEmitter(), {
    write(p) {
      played.push(p[0]);
      return true;
    },
    quit() {},
  });
  a.mixer.push("a", Buffer.alloc(1920, 1), 0, 60);
  a.mixer.push("b", Buffer.alloc(1920, 2), 0, 20);
  t.ok(a.playFrame(20));
  t.ok(a.playFrame(40));
  t.ok(a.playFrame(60));
  t.absent(a.playFrame(80));
  t.alike(played, [2, 1]);
  a.stop();
  const m = new Mixer(2);
  m.push("x", Buffer.alloc(2), 0, 60);
  m.flush();
  m.push("x", Buffer.alloc(2), 10, 20);
  t.ok(m.read(30));
});
test("ordered bursts count toward the start target without extra silence or frame loss", (t) => {
  // Every fifteenth packet stalls the stream, then all due frames arrive together.
  for (const [stall, expected] of [
    [0, 0],
    [30, 1],
    [95, 4],
  ]) {
    const m = new Mixer(2);
    const link = new Link(0);
    let sent = 0,
      played = 0,
      gaps = 0,
      last = 0;
    for (let tick = 0; tick < 520; tick++) {
      const now = tick * 20;
      while (sent < 500) {
        const arrival = Math.max(
          last,
          sent * 20 + (sent % 15 === 7 ? stall : 0),
        );
        if (arrival > now) break;
        last = arrival;
        const frame = Buffer.alloc(2);
        frame.writeUInt16LE(sent);
        const data = link.receive(envelope(frame, sent, sent * 20), arrival);
        m.push("voice", data, arrival, link.target);
        sent++;
      }
      const frame = m.read(now);
      if (frame) {
        if (frame.readUInt16LE() !== played) {
          t.fail("frame skipped or reordered");
        }
        played++;
      } else if (played && sent < 500) gaps++;
    }
    t.is(played, 500);
    t.is(m.dropped, 0);
    t.is(gaps, expected);
  }
});
test("private voice, channels and listening pauses only number intended recipients", (t) => {
  for (const datagrams of [false, true]) {
    const room = new Room();
    const listener = (id) => {
      const rx = new Link(0);
      const frames = [],
        states = [];
      const receive = (packet, now, repair) => {
        const data = rx.receive(packet, now, repair);
        if (data) frames.push(data[0]);
      };
      const peer = {
        link: new Link(0),
        channel: { drained: true },
        messages: {
          audio: { send: (packet) => receive(packet, 0) },
          state: { send: (state) => states.push(state) },
        },
      };
      if (datagrams) {
        const decoder = new Voice(null, rx);
        peer.voice = new Voice(null, peer.link);
        peer.voice.until = Infinity;
        peer.voice.send = (bytes) => {
          decoder.receive(bytes, 0, receive);
          return true;
        };
      }
      room.peers.set(id, peer);
      return { peer, rx, frames, states };
    };
    const b = listener("B"),
      c = listener("C");
    const send = (n) => room.broadcastAudio(Buffer.from([n]));
    send(1);
    room.voiceTarget = b.peer;
    for (let i = 2; i < 12; i++) send(i);
    room.voiceTarget = null;
    send(12);
    c.peer.listening = false;
    send(13);
    c.peer.listening = true;
    send(14);
    room.managed = { sameChannel: (peer) => peer === b.peer };
    send(15);
    room.managed = null;
    send(16);
    room.setMute(true);
    t.alike(c.frames, [1, 12, 14, 16]);
    t.is(b.frames.length, 16);
    t.is(c.rx.gaps, 0);
    t.is(c.peer.link.skipped, 0);
    t.is(c.states.at(-1).nextSequence, 4);
    t.is(b.states.at(-1).nextSequence, 16);
  }
});

test("slow transport skips audio without delaying healthy peers", (t) => {
  const room = new Room();
  const sent = [];
  for (const id of [1, 2]) {
    room.peers.set(id, {
      link: new Link(0),
      channel: { drained: id === 1 },
      messages: { audio: { send: (p) => sent.push([id, p.readUInt32LE()]) } },
    });
  }
  room.broadcastAudio(Buffer.from([55]));
  room.peers.get(2).channel.drained = true;
  room.broadcastAudio(Buffer.from([66]));
  t.alike(sent, [
    [1, 0],
    [1, 1],
    [2, 1],
  ]);
  t.is(room.networkStats()[1].skipped, 1);
});
test("a real stream skip counts once across wrap, mute and a listening pause", async (t) => {
  const { a, b } = await pair(t, true, false);
  const tx = a.peers.get(b.peerId);
  const rx = b.peers.get(a.peerId);
  tx.link.nextSequence = 0xfffffffe;
  const send = async (value) => {
    const heard = watch(b, "audio");
    a.broadcastAudio(Buffer.from([value]));
    t.is((await heard)[0].data[0], value);
  };
  await send(1);
  const state = watch(a, "peer-state");
  b.setListening(false);
  await state;
  a.broadcastAudio(Buffer.from([2]));
  const resume = watch(a, "peer-state");
  b.setListening(true);
  await resume;
  await send(3);
  t.is(rx.link.sequence, 0xffffffff);
  t.is(rx.link.gaps, 0);
  const muted = watch(b, "peer-state");
  a.setMute(true);
  await muted;
  t.is(rx.link.sequence, 0xffffffff);
  a.setMute(false);
  await send(4);
  t.is(rx.link.sequence, 0);
  const channel = tx.channel;
  tx.channel = { drained: false };
  a.broadcastAudio(Buffer.from([5]));
  tx.channel = channel;
  await send(6);
  t.is(tx.link.skipped, 1);
  t.is(rx.link.gaps, 1);
});

test("timed links measure RTT and carry Opus across a forced connection loss", async (t) => {
  const { a, b } = await pair(t);
  if (a.networkStats()[0].rtt === null) await watch(a, "network");
  t.ok(Number.isFinite(a.networkStats()[0].rtt));
  const codec = new Codec();
  const payload = codec.encodeChunks(Buffer.alloc(1920))[0].buffer;
  codec.destroy();
  const send = async () => {
    const ready = watch(b, "audio");
    a.broadcastAudio(payload);
    const [msg] = await ready;
    t.alike(msg.data, payload);
    t.is(msg.target, 20);
  };
  await send();
  const before = a.peers.get(b.peerId);
  const restored = Promise.all([watch(a, "peer-join"), watch(b, "peer-join")]);
  const lost = watch(a, "peer-leave");
  before.conn.destroy();
  await lost;
  t.ok(a.recovering.has(b.peerId));
  const [[peer]] = await restored;
  t.ok(peer.restored);
  t.absent(a.recovering.size);
  await send();
  const left = watch(a, "peer-leave");
  await b.leave();
  await left;
  t.absent(a.recovering.size);
});
test("legacy handshakes preserve raw audio in both directions", async (t) => {
  const { a, b } = await pair(t, false);
  for (const [sender, receiver] of [
    [a, b],
    [b, a],
  ]) {
    const ready = watch(receiver, "audio");
    const payload = Buffer.from("plain");
    sender.broadcastAudio(payload);
    const [msg] = await ready;
    t.alike(msg.data, payload);
    t.is(msg.target, undefined);
    t.is(receiver.networkStats()[0].rtt, null);
  }
});

test("watchdog retires silent links but leaves legacy peers alone", (t) => {
  const room = new Room();
  const sent = [],
    lost = [];
  for (const id of [1, 2]) {
    room.peers.set(id, {
      link: id === 1 ? new Link(0) : null,
      channel: { drained: true },
      conn: {
        destroy() {
          lost.push(id);
        },
      },
      messages: { state: { send: (m) => sent.push(m) } },
    });
  }
  room.probe(17000);
  t.is(sent.length, 1);
  room.probe(18000);
  t.alike(lost, [1]);
});

test("network panel works with small terminals and preserves a draft", async (t) => {
  const App = require("../tui/app");
  const { render } = require("../tui/view");
  const app = new App(
    { demo: true, target: "Room" },
    () => {},
    () => {},
    () => {},
  );
  await app.join();
  const s = app.session;
  s.demo = false;
  s.room = new Room();
  s.room.peers.set("B", { name: "B", link: new Link(0) });
  for (const k of ["return", "a", "palette", "n", "return"]) app.key(k);
  t.is(app.mode, "network");
  const lines = render(app, 38, 13, 1);
  t.ok(lines.join("").includes("Arrival jitter"));
  t.ok(lines.every((l) => l.length < 38));
  app.key("escape");
  t.is(app.draft, "a");
  t.is(app.mode, "chat");
  await s.close();
});

test("session restores a locally silenced peer and preserves the room after interruption", async (t) => {
  const { Session } = require("../tui/session");
  const net = await createTestnet(3);
  const a = new Session(false);
  const b = new Room({ name: "B", bootstrap: net.bootstrap });
  t.teardown(async () => {
    await Promise.all([a.close(), b.leave()]);
    await net.destroy();
  });
  await a.start("A", "recovery", true, net.bootstrap);
  const joined = watch(a.room, "peer-join");
  await b.join(a.code);
  const [peer] = await joined;
  a.audio = new Audio();
  a.adjustVolume(peer.peerId, -100);
  const restored = watch(a.room, "peer-join");
  peer.conn.destroy();
  const [after] = await restored;
  t.ok(after.restored);
  t.is(a.volumes.get(peer.peerId), 0);
  t.is(a.audio.mixer.inputs.get(peer.peerId).gain, 0);
  t.ok(a.room.isMuted);
});

test("simultaneous duplicate connections keep a single deterministic socket and drop oversized chat", async (t) => {
  const net = await createTestnet(3);
  const swarmOptions = { bootstrap: net.bootstrap };
  const a = new Room({ name: "A", peerId: "aaa", swarmOptions });
  const b = new Room({ name: "B", peerId: "bbb", swarmOptions });
  t.teardown(async () => {
    await Promise.all([a.leave(), b.leave()]);
    await net.destroy();
  });
  await a.join("tiebreak");
  const joined = Promise.all([watch(a, "peer-join"), watch(b, "peer-join")]);
  await b.join(a.roomCode);
  await joined;

  // Oversized chat message is ignored while normal chat passes through.
  const received = [];
  b.on("chat", (m) => received.push(m.text));
  a.broadcastChat("x".repeat(5000));
  const okChat = watch(b, "chat");
  a.broadcastChat("ok");
  await okChat;
  t.alike(received, ["ok"]);

  // probe() does not emit network when no pending probe timed out.
  let networkEvents = 0;
  a.on("network", () => networkEvents++);
  a.peers.get("bbb").link.pending = null;
  a.probe(a.peers.get("bbb").link.lastSeen + 100);
  t.is(networkEvents, 0);
});

test("simultaneous open tie-breaker keeps the lower peerId initiator on both sides", async (t) => {
  const { Duplex } = require("node:stream");
  function pairStreams() {
    let a, b;
    a = new Duplex({
      read() {},
      write(chunk, _enc, cb) {
        b.push(chunk);
        cb();
      },
    });
    b = new Duplex({
      read() {},
      write(chunk, _enc, cb) {
        a.push(chunk);
        cb();
      },
    });
    a.isInitiator = true;
    b.isInitiator = false;
    return [a, b];
  }
  const a = new Room({ name: "A", peerId: "aaa" });
  const b = new Room({ name: "B", peerId: "bbb" });
  t.teardown(async () => {
    await Promise.all([a.leave(), b.leave()]);
  });
  // conn1: A initiated -> B (should win on both sides because "aaa" < "bbb")
  const [c1a, c1b] = pairStreams();
  // conn2: B initiated -> A (should be dropped on both sides)
  const [c2b, c2a] = pairStreams();
  const aJoin = watch(a, "peer-join");
  const bJoin = watch(b, "peer-join");
  a._handleConnection(c1a);
  b._handleConnection(c2b);
  a._handleConnection(c2a);
  b._handleConnection(c1b);
  await Promise.all([aJoin, bJoin]);
  await new Promise((resolve) => setTimeout(resolve, 30));
  t.is(a.peers.get("bbb")?.conn, c1a);
  t.is(b.peers.get("aaa")?.conn, c1b);
  t.ok(c2a.destroyed || c2b.destroyed);
  t.absent(c1a.destroyed);
  t.absent(c1b.destroyed);
});

test("negotiated encrypted voice bypasses a stalled chat stream and repairs an isolated loss", async (t) => {
  const { a, b } = await pair(t);
  const peer = a.peers.get(b.peerId);
  const signal = AbortSignal.timeout(6000);
  while (a.networkStats()[0].transport !== "Datagram") {
    await once(a, "network", { signal });
  }
  const send = peer.conn.send.bind(peer.conn);
  let i = 0;
  let delayed;
  peer.conn.send = (bytes) => {
    if (bytes.length > 4 && ++i === 2) {
      delayed = bytes;
      return Promise.resolve(true);
    }
    return send(bytes);
  };
  const received = [];
  b.on("audio", ({ data }) => received.push(data[0]));
  const channel = peer.channel;
  peer.channel = { drained: false };
  const last = watch(b, "audio");
  a.broadcastAudio(Buffer.from([1]));
  await last;
  a.broadcastAudio(Buffer.from([2]));
  const repaired = watch(b, "audio");
  a.broadcastAudio(Buffer.from([3]));
  await repaired;
  peer.channel = channel;
  t.alike(received, [1, 2, 3]);
  t.is(b.networkStats()[0].recovered, 1);
  t.is(b.networkStats()[0].gaps, 0);
  t.is(a.networkStats()[0].skipped, 0);
  const muted = watch(b, "peer-state");
  a.setMute(true);
  await muted;
  a.broadcastAudio(Buffer.from([99]));
  const unmuted = watch(b, "peer-state");
  a.setMute(false);
  await unmuted;
  await send(delayed);
  const tail = watch(b, "audio");
  a.broadcastAudio(Buffer.from([4]));
  await tail;
  t.alike(received, [1, 2, 3, 4]);
});
test("timed stream stays compatible when one side has disabled datagrams", async (t) => {
  const { a, b } = await pair(t, true, false);
  const ready = watch(b, "audio");
  a.broadcastAudio(Buffer.from([7]));
  const [frame] = await ready;
  t.is(frame.target, 20);
  t.is(frame.data[0], 7);
  t.is(a.networkStats()[0].transport, "Stream");
  t.absent(b.peers.get(a.peerId).voice);
});

test("stream-to-datagram transition carries the last stream frame to prevent reordering loss", (t) => {
  const room = new Room();
  const rxLink = new Link(0);
  const rxVoice = new Voice(null, rxLink);
  const received = [];
  const deliver = (buf, now, repaired) => {
    const data = rxLink.receive(buf, now, repaired);
    if (data) received.push(data[0]);
  };
  let delayedStream = null;
  let datagramBytes = null;
  const txLink = new Link(0);
  const txVoice = new Voice(
    {
      send(bytes) {
        datagramBytes = bytes;
        return Promise.resolve(true);
      },
    },
    txLink,
  );
  room.peers.set("B", {
    link: txLink,
    voice: txVoice,
    channel: { drained: true },
    messages: {
      audio: {
        send(packet) {
          delayedStream = packet;
        },
      },
    },
  });
  // Frame 0 goes on Stream (still in flight when datagrams activate).
  room.broadcastAudio(Buffer.from([10]));
  t.ok(delayedStream);
  // Datagram activates; frame 1 arrives via Datagram BEFORE delayed frame 0.
  txVoice.until = Infinity;
  room.broadcastAudio(Buffer.from([11]));
  t.ok(datagramBytes);
  rxVoice.receive(datagramBytes, 30, deliver);
  deliver(delayedStream, 45, false);
  t.alike(received, [10, 11]);
  t.is(rxLink.gaps, 0);
  t.is(rxVoice.recovered, 1);
});
