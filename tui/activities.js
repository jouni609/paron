"use strict";
const crypto = require("node:crypto");
const { target } = require("./social");
const { clean } = require("./screen");
const room = {
  send: "name absolute-file-path",
  accept: "file offer ID",
  decline: "file offer ID",
  poll: "yes/no question",
  ready: "Start a ready check",
  vote: "yes | no",
  results: "Current votes",
  timer: "time · 30s or 5m",
  avatars: "Toggle identicons",
  speakers: "Open speaker view",
  code: "language snippet",
  doctor: "Audio & network check",
};
function tally(s) {
  if (!s.poll) throw Error("No active poll");
  let yes = 0;
  for (const answer of s.poll.votes.values()) if (answer) yes++;
  s.log(
    "",
    s.poll.question +
      " · Yes " +
      yes +
      " · No " +
      (s.poll.votes.size - yes) +
      " · /vote yes|no",
  );
}
function incoming(s, p, a) {
  if (!p.key) return;
  if (
    a.kind === "poll" &&
    typeof a.id === "string" &&
    /^[a-f0-9]{24}$/.test(a.id) &&
    typeof a.question === "string" &&
    a.question.length <= 140
  ) {
    s.poll = {
      id: a.id,
      owner: p.key,
      question: clean(a.question),
      votes: new Map(),
    };
    s.log("", p.name + " started a poll");
    tally(s);
  } else if (
    a.kind === "vote" &&
    s.poll &&
    a.id === s.poll.id &&
    a.owner === s.poll.owner &&
    typeof a.yes === "boolean"
  ) {
    if (s.poll.votes.get(p.key) === a.yes) return;
    s.poll.votes.set(p.key, a.yes);
    tally(s);
  } else if (
    a.kind === "timer" &&
    Number.isInteger(a.seconds) &&
    a.seconds > 0 &&
    a.seconds <= 86400
  ) {
    s.deadline = Date.now() + a.seconds * 1000;
    s.remaining = a.seconds;
    s.log("", p.name + " started a " + a.seconds + " s timer");
  }
}
function tick(s, now) {
  s.transfers?.expire();
  if (!s.deadline) return;
  const left = Math.max(0, Math.ceil((s.deadline - now) / 1000));
  if (left === s.remaining) return;
  s.remaining = left;
  if (!left) {
    s.deadline = null;
    s.log("", "Time is up");
  } else s.changed();
}
function execute(app, op, arg) {
  const s = app.session;
  if (op === "send") {
    const match = /^(\S+)\s+(.+)$/.exec(arg);
    if (!match) throw Error("Use /send name absolute-path");
    return s.transfers.offer(target(s, match[1]), match[2]);
  }
  if (op === "accept" || op === "decline") {
    return s.transfers.decide(arg, op === "accept");
  }
  if (op === "avatars") {
    app.avatars = !app.avatars;
    app.persist();
    return;
  }
  if (op === "speakers") {
    app.mode = "speakers";
    app.speakerOffset = 0;
    return;
  }
  if (op === "results") return tally(s);
  if (op === "doctor") {
    const stats = s.audio?.getStats();
    const h = s.room.managed;
    s.log(
      "",
      "Mic " +
        s.mic +
        " · " +
        (s.audio?.running
          ? stats.backend +
            " · " +
            stats.dsp +
            " · queue drops " +
            stats.queueDrops +
            " · output skips " +
            stats.outputSkips
          : "F5 to select devices"),
    );
    s.log(
      "",
      "Opus " +
        s.bitrate / 1000 +
        " kbps · " +
        s.room.peers.size +
        " direct links" +
        (h
          ? " / " + Math.max(0, h.members.size - 1) + " expected"
          : " · roster unknown"),
    );
    for (const peer of s.room.networkStats()) {
      s.log(
        "",
        peer.name +
          " · " +
          peer.transport +
          " · RTT " +
          (peer.rtt ?? "?") +
          " ms · gaps " +
          (peer.gaps ?? "?"),
      );
    }
    return;
  }
  if (!s.canSend) throw Error("Waiting for peers");
  if (op === "code") {
    if (!arg || arg.length > 490) {
      throw Error("Use /code language snippet (up to 490)");
    }
    s.send("```" + arg + "```");
    return;
  }
  let action;
  if (op === "poll" || op === "ready") {
    const question = op === "ready" ? "Ready?" : arg;
    if (!question || question.length > 140) {
      throw Error("Enter a question (up to 140)");
    }
    action = {
      kind: "poll",
      id: crypto.randomBytes(12).toString("hex"),
      question,
    };
  } else if (op === "vote") {
    if (!s.poll || !["yes", "no"].includes(arg)) {
      throw Error("Use /vote yes or /vote no during a poll");
    }
    action = {
      kind: "vote",
      owner: s.poll.owner,
      id: s.poll.id,
      yes: arg === "yes",
    };
  } else if (op === "timer") {
    const match = /^(\d+)([sm]?)$/.exec(arg);
    const seconds = match && Number(match[1]) * (match[2] === "m" ? 60 : 1);
    if (!seconds || seconds > 86400) throw Error("Use 1s to 1440m");
    action = { kind: "timer", seconds };
  } else throw Error("Unknown action");
  s.room.action(action);
  incoming(s, { key: s.room.publicKey, name: s.name }, action);
}
function link(text) {
  const match = clean(text).match(/https:\/\/[^\s<>"`]+/i);
  if (!match) return null;
  try {
    const url = new URL(match[0]);
    if (
      url.protocol !== "https:" ||
      url.username ||
      url.password ||
      url.href.length > 1024
    ) {
      return null;
    }
    return url.href;
  } catch {
    return null;
  }
}
function openLink(app, msg) {
  const url = link(msg.text);
  if (!url) {
    app.error = "No HTTPS link";
    return;
  }
  if (
    app.linkPreview?.msg !== msg ||
    app.linkPreview.url !== url ||
    app.linkPreview.until < Date.now()
  ) {
    app.linkPreview = { msg, url, until: Date.now() + 10000 };
    app.copyNotice = "O Open · " + url;
    return;
  }
  app.linkPreview = null;
  const [bin, ...args] =
    process.platform === "win32"
      ? [
          require("node:path").join(
            process.env.SystemRoot || process.env.WINDIR || "C:\\Windows",
            "System32",
            "rundll32.exe",
          ),
          "url.dll,FileProtocolHandler",
          url,
        ]
      : [process.platform === "darwin" ? "open" : "xdg-open", url];
  const child = require("node:child_process").spawn(bin, args, {
    windowsHide: true,
    stdio: "ignore",
    shell: false,
  });
  child.on("error", () => {
    app.error = "Could not open link";
    app.paint();
  });
  child.unref();
}
module.exports = { room, execute, incoming, tick, link, openLink };
