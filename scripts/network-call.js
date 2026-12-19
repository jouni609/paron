"use strict";

const { fork } = require("node:child_process");
const { randomBytes } = require("node:crypto");
const { EventEmitter } = require("node:events");
const fs = require("node:fs");
const path = require("node:path");
const { parseArgs } = require("node:util");
const { Session, randomRoom } = require("../tui/session");
const Codec = require("../lib/codec");
const { parseTarget, invite } = require("../lib/invite");
const { getBackend } = require("../lib/audio/backend");
const { store } = require("../lib/audio/devices");
const { clean } = require("../tui/screen");

const outputs = (backend) =>
  backend.devices().filter((d) => d.maxOutputChannels >= 2);
const describe = (device) =>
  clean("#" + device.id + "  " + device.hostAPIName + "  " + device.name);

function chooseOutput(backend, mouse) {
  const Panel = require("../tui/audio-settings");
  const { runPanel } = require("../tui/terminal");
  return new Promise((resolve) =>
    runPanel((paint, close) => {
      const finish = (device) => {
        close();
        resolve(device);
      };
      return new Panel(
        paint,
        () => finish(null),
        { getDevices: () => outputs(backend) },
        {
          store: store(),
          onPlayback: finish,
        },
      );
    }, mouse),
  );
}

// The input is always a stub. A real output drives the same 10 ms writes
// as a call. Only recording without playback needs a timer.
function recorder(write, playback) {
  let openError;
  return {
    name: playback ? "PortAudio + WAV" : "WAV",
    stereo: true,
    deviceClock: true,
    playbackParts: 2,
    open(direction, format) {
      let timer, deadline;
      const stream = new EventEmitter();
      stream.start = () => {
        deadline = performance.now();
      };
      stream.quit = () => clearTimeout(timer);
      if (direction === "output") {
        if (format.channels !== 2) {
          throw openError || new Error("Stereo playback required");
        }
        if (playback) {
          const { backend, device } = playback;
          try {
            const current = outputs(backend).find((d) => d.id === device.id);
            if (
              !current ||
              current.name !== device.name ||
              current.hostAPIName !== device.hostAPIName
            ) {
              throw new Error("Playback device changed. Select it again.");
            }
            const speaker = backend.open("output", {
              ...format,
              deviceId: device.id,
            });
            speaker.on("error", (err) => stream.emit("error", err));
            speaker.on("overflow", () => stream.emit("overflow"));
            stream.start = () => speaker.start();
            stream.quit = () => speaker.quit();
            stream.write = (block, next) => {
              write(block);
              return speaker.write(block, next);
            };
          } catch (err) {
            openError = err;
            throw err;
          }
          return stream;
        }
        stream.write = (block, next) => {
          write(block);
          deadline += 10;
          timer = setTimeout(
            next,
            Math.max(1, Math.ceil(deadline - performance.now())),
          );
        };
      }
      return stream;
    },
  };
}

function wave(blocks) {
  const head = Buffer.alloc(44);
  const length = blocks.length * 1920;
  head.write("RIFF");
  head.writeUInt32LE(length + 36, 4);
  head.write("WAVEfmt ", 8);
  head.writeUInt32LE(16, 16);
  head.writeUInt16LE(1, 20);
  head.writeUInt16LE(2, 22);
  head.writeUInt32LE(48000, 24);
  head.writeUInt32LE(192000, 28);
  head.writeUInt16LE(4, 32);
  head.writeUInt16LE(16, 34);
  head.write("data", 36);
  head.writeUInt32LE(length, 40);
  return Buffer.concat([head, ...blocks]);
}

async function senders(config, signal) {
  const ids = Array.from({ length: config.count }, () =>
    randomBytes(8).toString("hex"),
  );
  const children = [];
  const reports = [];
  let listener,
    ready = 0;
  try {
    await Promise.all(
      ids.map(
        (id, index) =>
          new Promise((resolve, reject) => {
            const child = fork(path.join(__dirname, "network-sender.js"), [], {
              windowsHide: true,
              signal,
            });
            children.push(child);
            child.once("error", reject);
            child.once("exit", (code) => {
              if (code === 0 && reports[index]) resolve();
              else reject(new Error("Track " + (index + 1) + " failed"));
            });
            child.on("message", (m) => {
              if (!m.ready) {
                reports[index] = m;
                return;
              }
              listener ||= m.ready;
              if (listener !== m.ready) {
                return reject(
                  new Error("Use a dedicated room with one listener"),
                );
              }
              if (++ready === ids.length) {
                console.log(
                  ready + " independent senders connected. Starting playback.",
                );
                for (const sender of children) sender.send("start");
              }
            });
            child.send({ ...config, ids, track: index + 1 });
          }),
      ),
    );
    return reports;
  } finally {
    for (const child of children) if (child.exitCode === null) child.kill();
  }
}

async function receive(config, local, signal, onReady, playback) {
  const blocks = [],
    rows = new Map();
  let maxPlaying = 0,
    playing = 0,
    audible = 0,
    audibleOverlapMs = 0,
    overlapMs = 0;
  const session = new Session(
    false,
    recorder((block) => {
      if (!rows.size) return;
      blocks.push(block);
      maxPlaying = Math.max(maxPlaying, playing);
      if (playing === config.count) overlapMs += 20;
      if (audible === config.count) audibleOverlapMs += 20;
      playing = audible = 0;
    }, playback),
  );
  try {
    await session.start("Listener", config.code, true, config.bootstrap);
    signal.throwIfAborted();
    if (!session.openAudio(null)) {
      throw new Error(session.history.at(-1)?.text || "Audio failed");
    }
    const room = session.room;
    // Called after the real jitter queue releases a frame, before the
    // first 10 ms output write. Continuous senders also encode silence.
    session.audio.mixer.onMixedFrame = (id, pcm, pan) => {
      const row = rows.get(id);
      if (!row) return;
      row.played++;
      row.pan = pan;
      playing++;
      if (Codec.calculateRMS(pcm) > 150) {
        audible++;
        row.activeMs += 20;
      }
    };
    const done = new Promise((resolve, reject) => {
      const fail = (msg) => reject(new Error(msg));
      signal.addEventListener("abort", () => fail("Network test timed out"), {
        once: true,
      });
      session.audio.on("error", reject);
      room.on("peer-join", (peer) => {
        if (
          !/^Track [1-8]$/.test(peer.name) ||
          room.peers.size > config.count
        ) {
          fail("Unexpected participant in test room");
        }
      });
      room.on("audio", ({ peerId }) => {
        if (!rows.has(peerId)) {
          rows.set(peerId, {
            name: room.peers.get(peerId).name,
            received: 0,
            played: 0,
            activeMs: 0,
          });
        }
        rows.get(peerId).received++;
      });
      room.prependListener("peer-leave", (peer) => {
        const row = rows.get(peer.peerId);
        if (!row || !peer.goodbye) {
          return fail("Sender disconnected during test");
        }
        Object.assign(row, {
          rtt: peer.link?.rtt,
          jitter: Math.round((peer.link?.jitter || 0) * 10) / 10,
          gaps: peer.link?.gaps,
          repaired: peer.voice?.recovered ?? 0,
        });
        if (!room.peers.size) resolve();
      });
    });
    const sending = local ? senders(config, signal) : null;
    if (!local) onReady(invite(config.code), config.count);
    const [, sent] = await Promise.all([done, sending]);
    const peers = Array.from(rows.values()).sort((a, b) =>
      a.name.localeCompare(b.name),
    );
    const audio = session.audio.getStats();
    const report = {
      mode: local ? "loopback" : "room",
      playback: playback ? describe(playback.device) : null,
      peers,
      sent,
      audio,
      maxPlaying,
      overlapMs,
      audibleOverlapMs,
    };
    if (
      !blocks.length ||
      peers.length !== config.count ||
      peers.some((row) => !row.played || !row.activeMs) ||
      !overlapMs
    ) {
      throw new Error("Did not play all test tracks simultaneously");
    }
    fs.mkdirSync(config.output, { recursive: true });
    fs.writeFileSync(path.join(config.output, "received.wav"), wave(blocks));
    fs.writeFileSync(
      path.join(config.output, "report.json"),
      JSON.stringify(report, null, 2) + "\n",
    );
    return report;
  } finally {
    await session.close();
  }
}

async function run({
  count = 4,
  seconds = 12,
  dir,
  send,
  bootstrap,
  onReady,
  playback,
  receiveOnly = false,
  output = "out/network-call",
} = {}) {
  if (!Number.isInteger(count) || count < 2 || count > 8) {
    throw new Error("Use 2 to 8 peers");
  }
  if (!Number.isInteger(seconds) || seconds < 1 || seconds > 60) {
    throw new Error("Use 1 to 60 seconds");
  }
  if (send && receiveOnly) throw new Error("Choose --receive or --send");
  if (send === "") throw new Error("Use a private test invite");
  if (receiveOnly && dir) {
    throw new Error("Use --tracks on the sending machine");
  }
  const code = send ? parseTarget(send) : randomRoom();
  if (!/^[a-f0-9]{64}$/i.test(code)) {
    throw new Error("Use a private test invite");
  }
  const net = send || receiveOnly ? null : await require("hyperdht/testnet")(3);
  const control = new AbortController();
  const config = {
    count,
    frames: seconds * 50,
    code,
    dir,
    output,
    bootstrap: net?.bootstrap ?? bootstrap,
  };
  const timer = setTimeout(() => control.abort(), 135000);
  try {
    if (send) return { sent: await senders(config, control.signal) };
    return await receive(config, !!net, control.signal, onReady, playback);
  } finally {
    clearTimeout(timer);
    control.abort();
    await net?.destroy();
  }
}
module.exports = run;
async function main() {
  const { values } = parseArgs({
    options: {
      peers: { type: "string" },
      seconds: { type: "string" },
      tracks: { type: "string" },
      out: { type: "string" },
      receive: { type: "boolean" },
      send: { type: "string" },
      device: { type: "string" },
      "list-devices": { type: "boolean" },
      "record-only": { type: "boolean" },
      "no-mouse": { type: "boolean" },
    },
  });
  const interactive = process.stdin.isTTY && process.stdout.isTTY;
  const explicit = values.device !== undefined;
  if (explicit && (values["record-only"] || values.send !== undefined)) {
    throw new Error("--device requires a listening test with playback");
  }
  let playback;
  if (
    values["list-devices"] ||
    (values.send === undefined &&
      !values["record-only"] &&
      (interactive || explicit))
  ) {
    let backend;
    try {
      backend = getBackend("portaudio");
    } catch (error) {
      throw new Error(
        "PortAudio unavailable. Install naudiodon or use --record-only. " +
          error.message,
      );
    }
    const devices = outputs(backend);
    if (!devices.length) {
      throw new Error(
        "No stereo output found. Connect a playback device or use --record-only.",
      );
    }
    if (values["list-devices"]) {
      for (const d of devices) console.log(describe(d));
      return;
    }
    const device = explicit
      ? devices.find((d) => String(d.id) === values.device)
      : await chooseOutput(backend, !values["no-mouse"]);
    if (!device) {
      if (explicit) {
        throw new Error(
          "Unknown stereo device. Use --list-devices to see output IDs.",
        );
      }
      return;
    }
    playback = { backend, device };
    console.log("Live stereo + WAV  ·  " + describe(device));
  } else if (values.send === undefined) {
    console.log(
      "Recording only. Use an interactive terminal or --device ID for live playback.",
    );
  }
  const report = await run({
    playback,
    count: Number(values.peers ?? 4),
    seconds: Number(values.seconds ?? 12),
    dir: values.tracks,
    output: values.out,
    receiveOnly: values.receive,
    send: values.send,
    onReady(link, count) {
      console.log(
        "Run on the source machine:\nnpm run audio:network -- --send " +
          link +
          " --peers " +
          count,
      );
    },
  });
  if (report.sent) console.table(report.sent);
  if (report.peers) {
    console.table(report.peers);
    console.log(report.audio);
    console.log(
      report.maxPlaying +
        " simultaneous streams for " +
        report.overlapMs +
        " ms, all above RMS 150 for " +
        report.audibleOverlapMs +
        " ms",
    );
    console.log(path.resolve(values.out ?? "out/network-call", "received.wav"));
  }
}
if (require.main === module) {
  main().catch((err) => {
    console.error(err.message);
    process.exitCode = 1;
  });
}
