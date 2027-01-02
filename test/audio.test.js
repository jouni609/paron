"use strict";
const { test } = require("brittle");
const { EventEmitter } = require("events");
const Audio = require("../lib/audio");
const Codec = require("../lib/codec");
const Mixer = require("../lib/mixer");
const App = require("../tui/app");

function frame(value, bytes = 1920) {
  const pair = Buffer.alloc(2);
  pair.writeInt16LE(value);
  return Buffer.alloc(bytes, pair);
}

test("single voice passes through, overlapping signals add and peaks stay in range", (t) => {
  const m = new Mixer(2);
  const solo = frame(-32768, 2);
  m.push("A", solo, 0);
  t.is(m.read(20), solo);
  for (const value of [4000, 31000, -31000]) {
    for (const id of ["A", "B"]) m.push(id, frame(value, 2), 20);
    const result = m.read(40).readInt16LE();
    if (value === 4000) t.is(result, 8000);
    else {
      t.ok(
        Math.sign(result) === Math.sign(value) &&
          Math.abs(result) > 29000 &&
          Math.abs(result) <= 30000,
      );
    }
    t.is(m.read(60), null);
  }
});
test("stereo seats spread mono PCM without moving voices during pauses", (t) => {
  const m = new Mixer(4);
  m.stereo = true;
  const both = (id, value, now) => m.push(id, frame(value, 4), now);
  const samples = (now) => {
    const pcm = m.read(now);
    return [0, 2, 4, 6].map((i) => pcm.readInt16LE(i));
  };
  both("first", 1000, 0);
  t.alike(samples(0), [1000, 1000, 1000, 1000]);
  both("first", 1000, 20);
  both("second", 0, 20);
  const [, , left, right] = samples(20);
  t.ok(left > 1000 && right < 500);
  t.ok(Math.abs(left * left + right * right - 2000000) < 3000);
  both("second", 1000, 40);
  t.alike(samples(40), [right, left, right, left]);
  m.volume("first", 0);
  both("second", 1000, 60);
  t.alike(samples(60), [right, left, right, left]);
  m.volume("first", 2);
  both("first", 32000, 80);
  both("second", 32000, 80);
  // Both channels turn down together, so voices keep their positions.
  const loud = samples(80);
  t.ok(loud.slice(-2).every((x) => x > 1000 && x <= 30000));
  t.is(Math.max(...loud.slice(-2)), 30000);
  t.is(m.read(90), null);
  m.inputs.delete("second");
  both("first", 500, 100);
  t.alike(samples(100).slice(-2), [1000, 1000]);
});

test("manual stereo position works for a single voice and clears smoothly", (t) => {
  const mixer = new Mixer(4);
  mixer.stereo = true;
  for (const [pan, left, right] of [
    [-1, 1414, 0],
    [1, 0, 1414],
    [undefined, 1000, 1000],
  ]) {
    mixer.pan("voice", pan);
    mixer.push("voice", frame(1000, 4), 0);
    const output = mixer.read(20);
    t.is(output.readInt16LE(4), left);
    t.is(output.readInt16LE(6), right);
  }
  require("node:assert/strict").throws(() => mixer.pan("voice", 2), RangeError);
});

test("mixer and radar preserve levels and draft across local focus changes", async (t) => {
  const app = new App(
    { demo: true, target: "Room" },
    () => {},
    () => {},
    () => {},
  );
  await app.join();
  const s = app.session;
  s.audio = { mixer: new Mixer(1920), close() {} };
  s.adjustVolume(2, 50);
  s.adjustVolume(3, -100);
  for (const k of ["return", "x", "palette", ..."mixer", "return", "f"]) {
    app.key(k);
  }
  t.is(app.mode, "volume");
  t.is(s.focusId, 1);
  t.ok(Math.abs(s.audio.mixer.inputs.get(2).gain - 0.45) < 0.00001);
  t.is(s.audio.mixer.inputs.get(3).gain, 0);
  for (const k of ["f", "tab", "left"]) app.key(k);
  t.is(s.audio.mixer.inputs.get(2).gain, 1.5);
  t.is(app.mode, "radar");
  t.is(s.pan(1), -10);
  t.is(s.audio.mixer.inputs.get(1).pan, -0.1);
  app.key("a");
  t.absent(s.pans.has(1));
  app.key("escape");
  t.is(app.mode, "chat");
  t.is(app.draft, "x");
  await app.leave();
});

test("local clicks leave shared silence and voice queues untouched", (t) => {
  const audio = new Audio();
  audio.running = true;
  audio.backend = { deviceClock: true };
  audio.mixer.stereo = true;
  const silence = Buffer.alloc(1920);
  t.is(audio.withClick(silence), silence);
  const sounds = new Set();
  for (const joined of [
    true,
    false,
    "join",
    "leave",
    "micOn",
    "micOff",
    "deafOn",
    "deafOff",
    "alert",
  ]) {
    audio.notify(joined);
    const block = audio.withClick(silence);
    sounds.add(block.toString("hex"));
    t.ok(block.some(Boolean));
    t.absent(silence.some(Boolean));
    t.is(audio.mixer.inputs.size, 0);
    for (let i = 0; i < 5; i++) audio.withClick(silence);
    t.absent(audio.click);
  }
  t.is(sounds.size, 7);
  audio.stop();
});

test("bounded queue, stale expiry, volume and flush", (t) => {
  const m = new Mixer(2);
  for (let i = 1; i <= 11; i++) m.push("A", frame(i, 2), 0);
  t.is(m.dropped, 3);
  // Queue is at capacity (frames 4..11): pressure trim skips 4 and plays 5.
  t.is(m.read(20).readInt16LE(), 5);
  t.is(m.trimmed, 1);
  m.volume("A", 0);
  t.is(m.read(40), null);
  m.volume("A", 0.5);
  m.push("A", frame(1000, 2), 40);
  t.is(m.read(60).readInt16LE(), 500);
  m.push("B", frame(100, 2), 60);
  t.is(m.read(250), null);
  m.push("A", frame(100, 2), 260);
  m.flush();
  t.is(m.read(280), null);
});
test("VAD restores the last 20 ms, stays open for 200 ms and forgets prior audio on mute", (t) => {
  const codec = new Codec();
  const send = (x) => codec.encodeChunks(frame(x), 150).map((f) => f.rms);
  t.alike(send(50), []);
  send(60);
  send(70);
  t.alike(send(800), [70, 800]);
  t.alike(send(110), [110]);
  for (let i = 0; i < 10; i++) t.alike(send(40), [40]);
  t.alike(send(40), []);
  codec.discardPending();
  t.alike(send(900), [900]);
  codec.discardPending();
  t.is(codec.encodeChunks(frame(0), 0).length, 1);
  codec.destroy();
});
test("short output stalls preserve the next frame and teardown stops playback", (t) => {
  const a = new Audio();
  a.running = true;
  const written = [];
  a.ao = Object.assign(new EventEmitter(), {
    write(p) {
      written.push(p.readInt16LE());
      return false;
    },
    quit() {},
  });
  for (let i = 1; i <= 3; i++) {
    if (i === 3) a.ao.emit("drain");
    a.mixer.push("a", frame(i), 20 * i);
    a.playFrame(20 * i);
  }
  t.alike(written, [1, 2]);
  a.ao.emit("drain");
  a.playFrame(80);
  t.alike(written, [1, 2, 3]);
  const sink = a.ao;
  a.stop();
  t.is(sink.listenerCount("drain"), 0);
});
test("repeated late timer callbacks preserve cadence and all queued speech", (t) => {
  let now = 0,
    deadline;
  const audio = new Audio({ clock: { now: () => now } });
  audio.running = true;
  const played = [];
  audio.ao = {
    write(pcm) {
      played.push(pcm.readInt16LE());
      return true;
    },
    quit() {},
  };
  // Simulate one timer turn at a time, including the 1 ms scheduling floor.
  audio.schedule = (at) => {
    deadline = at;
    audio.timer = {};
  };
  const expected = Array.from({ length: 240 }, (_, i) => i + 1);
  let sent = 0,
    ticks = 0;
  while (sent < expected.length || audio.timer) {
    const arrival = sent < expected.length ? sent * 20 : Infinity;
    const late = ticks % 12 === 5 ? 24 : 0;
    const wake = audio.timer ? Math.max(now + 1, deadline + late) : Infinity;
    now = Math.min(arrival, wake);
    if (arrival <= wake) {
      audio.receivePCM("A", frame(expected[sent++]), 20);
    } else {
      if (++ticks > 300) throw Error("Playback did not idle");
      audio.playbackTick(deadline);
    }
  }
  t.is(audio.mixer.dropped, 0);
  t.alike(played, expected);
  t.ok(audio.mixer.highWater <= 3);
  t.ok(now <= expected.length * 20 + 40);
  audio.stop();
});

test("cumulative timer lateness is not a suspension of capture or playout", (t) => {
  // The second tick is 169 ms late, but only 104 ms since the last write.
  const first = Audio.nextDeadline(20, 105, 0);
  t.is(first, 40);
  t.is(Audio.nextDeadline(first, 209, 105), 69);
  t.is(Audio.nextDeadline(69, 210, 209), 89);
  // An actual process suspension cannot be replayed as a capture burst.
  t.is(Audio.nextDeadline(89, 1210, 210), 1230);
});

test("after a long suspension stale audio expires and the timer starts fresh", (t) => {
  const audio = new Audio({ clock: { now: () => 1000 } });
  const deadlines = [],
    played = [];
  audio.running = true;
  audio.schedule = (at) => deadlines.push(at);
  audio.ao = {
    write(pcm) {
      played.push([pcm.readInt16LE(), pcm.readInt16LE(480)]);
      return true;
    },
    quit() {},
  };
  audio.mixer.push("a", frame(24000), 0);
  audio.mixer.push("a", frame(2), 990);
  audio.playbackTick(20);
  t.alike(played, [[0, 2]]);
  t.alike(deadlines, [1020]);
  t.is(audio.mixer.expired, 1);
  t.is(audio.mixer.dropped, 1);
  audio.stop();
  audio.playbackTick(1020);
  t.alike(deadlines, [1020]);
});

test("expired frames cannot trigger concealment or count as a fresh queue overflow", (t) => {
  const mixer = new Mixer(1920);
  mixer.conceal = () => frame(24000);
  mixer.push("a", frame(100), 1);
  mixer.read(21);
  mixer.push("a", frame(200), 22);
  t.is(mixer.read(500), null);
  t.is(mixer.concealed, 0);
  for (let i = 0; i < 6; i++) mixer.push("a", frame(300), 501 + i);
  mixer.push("a", frame(400), 1000);
  t.is(mixer.dropped, 7);
  t.is(mixer.expired, 7);
  t.is(mixer.read(1020).readInt16LE(480), 400);
});

test("real playout timer coalesces two simultaneous Opus streams and idles", async (t) => {
  const a = new Audio();
  a.running = true;
  let writes = 0;
  a.ao = {
    write() {
      writes++;
      return true;
    },
    quit() {},
  };
  for (const rate of [24000, 48000, 96000]) {
    a.codec.encoder.setBitrate(rate);
    const packet = a.codec.encodeChunks(frame(1000))[0].buffer;
    a.receiveOpus("A", packet);
    a.receiveOpus("B", packet);
  }
  await new Promise((resolve) => setTimeout(resolve, 250));
  // Three frames, then 60 ms of fading replacement audio.
  t.is(writes, 6);
  t.is(a.timer, null);
  a.stop();
});
test("volume changes stay local and bitrate can change in settings", async (t) => {
  const app = new App(
    { demo: true, target: "Room" },
    () => {},
    () => {},
    () => {},
  );
  await app.join();
  for (const key of ["v", "down", "left"]) app.key(key);
  t.ok(require("../tui/view").render(app, 38, 13, 1).join("").includes("90%"));
  t.is(app.session.volumes.get(2), 90);
  t.absent(app.session.volumes.get(1));
  for (const key of ["escape", "s", "up", "right"]) app.key(key);
  t.is(app.bitrate, 96000);
});

test("audio diagnostics separate overflow, expiry, blocked output and invalid input", (t) => {
  const audio = new Audio();
  audio.running = true;
  audio.blocked = true;
  audio.ao = { quit() {} };
  for (let i = 0; i < 9; i++) audio.mixer.push("a", frame(i), 0);
  audio.mixer.push("b", frame(0), 0);
  t.is(audio.getStats().queueMs, 160);
  audio.receiveOpus("a", Buffer.alloc(0));
  audio.playFrame(20);
  audio.playFrame(200);
  t.is(audio.mixer.expired, 9);
  t.alike(audio.getStats(), {
    backend: "offline",
    dsp: "JS",
    queueMs: 0,
    peakQueueMs: 160,
    queueDrops: 10,
    concealed: 0,
    trimmed: 0,
    outputSkips: 0,
    invalidPackets: 1,
  });
  audio.stop();
});

test("live stats can be opened from chat without losing the draft", async (t) => {
  const app = new App(
    { demo: true, target: "Room" },
    () => {},
    () => {},
    () => {},
  );
  await app.join();
  const s = app.session;
  s.demo = false;
  s.audio = new Audio();
  s.audio.running = true;
  for (const k of ["return", "a", "palette", "s", "t", "return"]) app.key(k);
  t.is(app.mode, "stats");
  const lines = require("../tui/view").render(app, 38, 13, 1);
  t.ok(lines.join("").includes("Queue drops"));
  app.key("escape");
  t.is(app.mode, "chat");
  t.is(app.draft, "a");
  await s.close();
});

test("flushing playback also discards a half-written frame", (t) => {
  const mixer = new Mixer(4);
  mixer.push("a", Buffer.from([1, 2, 3, 4]), 0);
  t.alike(mixer.readBlock(0, 2), Buffer.from([1, 2]));
  mixer.flush();
  t.is(mixer.readBlock(10, 2), null);
});

function tone(index, amplitude = 8000) {
  const pcm = Buffer.alloc(1920);
  for (let i = 0; i < 960; i++) {
    const at = (index * 960 + i) / 48000;
    pcm.writeInt16LE(
      Math.round(Math.sin(2 * Math.PI * 210 * at) * amplitude),
      2 * i,
    );
  }
  return pcm;
}

// A receiver on a virtual clock with one real encoder.
function receiver() {
  let now = 0;
  const audio = new Audio({ clock: { now: () => now } });
  const codec = new Codec();
  audio.running = true;
  audio.backend = { deviceClock: true };
  audio.ao = { quit() {} };
  const packets = Array.from(
    { length: 40 },
    (_, i) => codec.encodeChunks(tone(i))[0].buffer,
  );
  codec.destroy();
  return {
    audio,
    receive: (i, missing) => audio.receiveOpus("a", packets[i], 0, missing),
    play() {
      const pcm = audio.mixer.read(now);
      now += 20;
      return pcm;
    },
  };
}

test("lost frames are filled in without a gap, an extra delay or a double fill", (t) => {
  const { audio, receive, play } = receiver();
  for (let i = 0; i < 10; i++) {
    receive(i);
    play();
  }
  // Playback runs dry first and covers the loss. The packet must not repeat it.
  t.ok(Codec.calculateRMS(play()) > 1500);
  receive(11, 1);
  t.is(audio.getStats().concealed, 1);
  t.is(audio.getStats().queueMs, 20);
  play();
  // With audio in the queue the receiver fills the hole in decoding order.
  receive(12);
  receive(13);
  receive(16, 2);
  t.is(audio.getStats().concealed, 3);
  t.is(audio.getStats().queueMs, 100);
  for (let i = 0; i < 5; i++) t.ok(Codec.calculateRMS(play()) > 1500);
  audio.stop();
});

test("a voice that stops fades to silence and the next burst rises from it", (t) => {
  const { audio, receive, play } = receiver();
  for (let i = 0; i < 10; i++) {
    receive(i);
    play();
  }
  const tail = [play(), play(), play()];
  t.ok(tail.every(Boolean));
  t.is(tail[2].readInt16LE(1918), 0);
  t.is(play(), null);
  t.is(play(), null);
  receive(20);
  t.ok(Math.abs(play().readInt16LE(0)) < 100);
  audio.stop();
});

test("delay left by a stall is removed once without a click", (t) => {
  const mixer = new Mixer(1920);
  const consumed = [],
    sources = [];
  let trims = 0;
  mixer.onDequeue = (id, frame, trimmed) => {
    if (trimmed) trims++;
    consumed.push(frame.pcm);
  };
  let sent = 0;
  const out = [];
  function push(now) {
    const pcm = tone(sent++);
    sources.push(pcm);
    mixer.push("a", pcm, now);
  }
  for (let i = 0; i < 4; i++) push(0);
  for (let tick = 0; tick < 400; tick++) {
    out.push(mixer.read(tick * 20));
    push(tick * 20 + 1);
  }
  t.ok(mixer.inputs.get("a").queue.length <= 2);
  t.is(mixer.trimmed, 2);
  t.is(trims, 2);
  t.is(consumed.length, out.length + trims);
  t.ok(consumed.every((pcm, i) => pcm === sources[i]));
  t.is(mixer.dropped, 0);
  const pcm = Buffer.concat(out);
  let jump = 0;
  for (let i = 2; i < pcm.length; i += 2) {
    jump = Math.max(
      jump,
      Math.abs(pcm.readInt16LE(i) - pcm.readInt16LE(i - 2)),
    );
  }
  // The tone itself moves up to 220 per sample.
  t.ok(jump < 300, "largest step " + jump);
});

test("loud overlapping voices are turned down together instead of distorted", (t) => {
  const mixer = new Mixer(1920);
  let mixed;
  for (let i = 0; i < 20; i++) {
    for (const id of ["a", "b", "c"]) mixer.push(id, tone(i, 16000), i * 20);
    mixed = mixer.read(i * 20);
  }
  // The same waveform at a lower level. Flattened peaks would differ.
  const clean = tone(19, 30000);
  let error = 0;
  for (let i = 0; i < 1920; i += 2) {
    error = Math.max(
      error,
      Math.abs(mixed.readInt16LE(i) - clean.readInt16LE(i)),
    );
  }
  t.ok(error < 1500, "largest error " + error);
  // A remaining voice returns to full level instead of jumping there.
  const levels = [];
  for (let i = 20; i < 100; i++) {
    mixer.push("a", tone(i, 16000), i * 20);
    levels.push(Codec.calculateRMS(mixer.read(i * 20)));
  }
  t.ok(levels[0] < 9000 && levels[0] > 7000);
  t.is(
    Math.round(levels.at(-1)),
    Math.round(Codec.calculateRMS(tone(99, 16000))),
  );
});

test("late datagram repair after PLC refreshes Opus without replaying or adding delay", (t) => {
  const { audio, receive, play } = receiver();
  for (let i = 0; i < 10; i++) {
    receive(i);
    play();
  }
  // Frame 10 is missing and playout conceals it before packet 11 repairs it.
  t.ok(Codec.calculateRMS(play()) > 1500);
  const beforeConcealed = audio.getStats().concealed;
  audio.receiveOpus(
    "a",
    (() => {
      const c = new Codec();
      const p = Array.from(
        { length: 12 },
        (_, i) => c.encodeChunks(tone(i))[0].buffer,
      );
      c.destroy();
      return p[10];
    })(),
    20,
    0,
    true,
  );
  t.is(audio.getStats().queueMs, 0);
  t.is(audio.mixer.inputs.get("a").extra, 0);
  t.is(audio.getStats().concealed, beforeConcealed);
  receive(11);
  t.is(audio.getStats().queueMs, 20);
  t.is(audio.mixer.inputs.get("a").extra, 0);
  t.ok(Codec.calculateRMS(play()) > 1500);
  audio.stop();
});

test("fade-out end resets burst state and digital silence trims promptly without PLC overflow", (t) => {
  const { audio, receive, play } = receiver();
  for (let i = 0; i < 5; i++) {
    receive(i);
    play();
  }
  // Three conceal ticks complete fade-out and immediately stop the burst.
  for (let k = 0; k < 3; k++) play();
  t.is(audio.mixer.inputs.get("a").readyAt, null);
  receive(10);
  t.is(audio.mixer.inputs.get("a").extra, 0);

  // Synthetic PLC fillers must never displace real frames already queued.
  audio.mixer.flush();
  for (let i = 0; i < 7; i++) receive(i);
  const dropsBefore = audio.mixer.dropped;
  receive(10, 3);
  t.is(audio.mixer.dropped, dropsBefore);
  audio.stop();

  // Digital silence trims right after TRIM_WINDOW instead of waiting TRIM_PATIENCE.
  const m = new Mixer(1920);
  const zero = Buffer.alloc(1920);
  for (let i = 0; i < 3; i++) m.push("a", zero, 0, 20);
  let trimmedTick = null;
  for (let tick = 0; tick < 60; tick++) {
    m.read(tick * 20);
    m.push("a", zero, tick * 20 + 1, 20);
    if (m.trimmed && trimmedTick === null) trimmedTick = tick;
  }
  t.ok(
    trimmedTick !== null && trimmedTick <= 30,
    "trimmed at tick " + trimmedTick,
  );
});

test("high-target jitter stalls trim smoothly without overflowing", (t) => {
  const m = new Mixer(1920);
  m.conceal = () => tone(0, 1000);
  let sent = 0;
  // Prime above target=80 ms, then inject periodic 120 ms stalls (6-frame bursts)
  // that previously overflowed a 6-frame FIFO with trimmed=0.
  for (let i = 0; i < 5; i++) m.push("a", tone(sent++), 0, 80);
  for (let tick = 0; tick < 600; tick++) {
    const now = tick * 20;
    if (tick % 60 === 25) {
      for (let k = 0; k < 6; k++) m.push("a", tone(sent++), now, 80);
    } else if (tick % 60 < 20 || tick % 60 > 25) {
      m.push("a", tone(sent++), now, 80);
    }
    m.read(now);
  }
  t.is(m.dropped, 0);
  t.ok(m.trimmed > 0);
});

test("aligned and unaligned stereo mixing produce identical PCM", (t) => {
  const aligned = new Mixer(1920);
  const unaligned = new Mixer(1920);
  aligned.stereo = unaligned.stereo = true;
  for (let i = 0; i < 5; i++) {
    for (const id of ["a", "b"]) {
      const pcm = tone(i + (id === "b" ? 3 : 0), 14000);
      const odd = Buffer.alloc(1921).subarray(1);
      pcm.copy(odd);
      aligned.push(id, pcm, i * 20);
      unaligned.push(id, odd, i * 20);
    }
    t.alike(aligned.read(i * 20), unaligned.read(i * 20));
  }
});
