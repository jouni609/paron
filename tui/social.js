"use strict";
const crypto = require("node:crypto");
const { clean } = require("./screen");
const lobby = {
  identity: "on | off · next join",
  friends: "List saved fingerprints",
  unfriend: "name or #fingerprint",
  history: "on | off · public chat",
};
const room = {
  who: "Show participants and copy #keys",
  friend: "name fingerprint",
  unfriend: "name or #fingerprint",
  friends: "List saved friends",
  away: "Set away",
  back: "Set online",
  dm: "name message",
  whisper: "name · voice only",
  call: "name · invite to call",
  answer: "name · accept call",
  hangup: "End private voice",
  history: lobby.history,
  mentions: "Show mentions",
  react: "symbol · latest message",
  edit: "replacement · last sent",
  delete: "Remove last sent message",
  quote: "Quote latest public message",
};

function toggle(args) {
  if (!["on", "off"].includes(args)) throw Error("Choose on or off");
  return args === "on";
}
function contacts(app) {
  if (!app.profile) throw Error("No local profile in demo");
  return app.profile;
}
function target(s, who) {
  const match = Array.from(s.room.peers.values()).filter((p) =>
    who.startsWith("#")
      ? "#" + p.key === who
      : p.name.toLowerCase() === who.toLowerCase(),
  );
  if (match.length !== 1) {
    throw Error("Use a unique name or #fingerprint from /who");
  }
  const peer = match[0];
  if (!peer.social || !peer.key) throw Error("Peer needs a newer Paron");
  return peer;
}
function normalizeName(text) {
  return clean(text).trim().replace(/\s+/g, " ").toLowerCase();
}
// DM and file commands put free text after a recipient name (which may contain
// spaces) or #fingerprint. "Anna Maija hello" could address Anna or Anna Maija
// when both are present. Never guess when multiple peers match at a word boundary.
function recipient(s, arg) {
  const trimmed = String(arg || "").trimStart();
  if (!trimmed) {
    throw Error("Use a unique name or #fingerprint from /who");
  }
  if (trimmed.startsWith("#")) {
    const [who] = trimmed.split(/\s+/, 1);
    const peer = target(s, who);
    return [peer, trimmed.slice(who.length).trim()];
  }
  const tokens = [];
  for (const match of trimmed.matchAll(/\S+/g)) {
    tokens.push({
      norm: clean(match[0]).trim().toLowerCase(),
      end: match.index + match[0].length,
    });
  }
  const matches = [];
  for (const peer of s.room.peers.values()) {
    const norm = normalizeName(peer.name);
    const parts = norm ? norm.split(" ") : [];
    if (!parts.length || tokens.length < parts.length) continue;
    let ok = true;
    for (let i = 0; i < parts.length; i++) {
      if (tokens[i].norm !== parts[i]) {
        ok = false;
        break;
      }
    }
    if (ok) {
      matches.push({ peer, norm, end: tokens[parts.length - 1].end });
    }
  }
  if (!matches.length) {
    throw Error("Use a unique name or #fingerprint from /who");
  }
  if (matches.length > 1) {
    const distinct = new Set(matches.map((m) => m.norm));
    throw Error(
      distinct.size === 1
        ? "Use a unique name or #fingerprint from /who"
        : "Ambiguous recipient · use #fingerprint from /who",
    );
  }
  const { peer, end } = matches[0];
  if (!peer.social || !peer.key) throw Error("Peer needs a newer Paron");
  return [peer, trimmed.slice(end).trim()];
}
function dmTarget(s, key) {
  const peers = s.room?.peers ? Array.from(s.room.peers.values()) : [];
  const peer = key ? peers.find((p) => p.key === key) : null;
  if (!peer) return key ? "#" + key : null;
  const norm = normalizeName(peer.name);
  const raw = clean(peer.name).trim();
  const unambiguous =
    !!norm &&
    !raw.startsWith("#") &&
    !peers.some((other) => {
      if (other === peer) return false;
      const otherNorm = normalizeName(other.name);
      if (!otherNorm) return false;
      return (
        otherNorm === norm ||
        (norm + " ").startsWith(otherNorm + " ") ||
        (otherNorm + " ").startsWith(norm + " ")
      );
    });
  return unambiguous ? raw : "#" + peer.key;
}
function tell(s, peer, action) {
  if (!peer || !s.room.action(action, peer)) {
    throw Error("Recipient unavailable");
  }
}
function direct(s, p, text, mine) {
  s.log((mine ? "DM → " : "DM ← ") + p.name, text, mine, {
    private: true,
    key: p.key,
  });
}
function resetVoice(s, peer = null, call = false) {
  s.stopKeys();
  s.setTalking(false);
  s.room.voiceTarget = peer;
  s.privateCall = call;
  s.audio?.mixer.flush();
  if (s.audio?.running) s.audio.resetEncoder(s.bitrate);
}
function route(s, peer, call = false) {
  if (peer && !s.audio?.running) throw Error("Voice unavailable");
  resetVoice(s, peer, call);
  if (peer && !call) {
    s.room.action?.({ kind: "whisper", active: true }, peer);
  }
  s.log(
    "",
    peer
      ? (call ? "Call with " : "Whisper to ") +
          peer.name +
          " · mic muted · /hangup"
      : "Room voice · mic muted",
  );
}
function hangup(s, notify = true) {
  const active = !!s.room.voiceTarget;
  const wasWhisper = active && !s.privateCall;
  const req = s.callRequest;
  const peer = s.room.voiceTarget || req?.peer;
  if (notify && peer) {
    s.room.action?.(
      wasWhisper ? { kind: "whisper", active: false } : { kind: "hangup" },
      peer,
    );
  }
  s.callRequest = null;
  if (active) return route(s, null);
  if (req) {
    s.log(
      "",
      notify
        ? req.incoming
          ? "Call request declined"
          : "Call request cancelled"
        : req.peer.name +
            (req.incoming ? " cancelled the call" : " declined the call"),
    );
  }
}
function depart(s, p) {
  if (s.whisperers?.delete(p)) s.changed?.();
  if (s.callRequest?.peer === p) s.callRequest = null;
  if (s.room.voiceTarget === p) {
    // Managed rooms can reuse the very same peer object after readmission.
    // Keep an unreachable destination until an explicit hangup.
    resetVoice(s, { name: p.name }, s.privateCall);
    s.log("", "Private peer left. Use /hangup to return to room voice.");
  }
}
function findMessage(s, owner, id) {
  return s.history.find(
    (m) => m.id && m.id === id && m.key === owner && !m.private && !m.deleted,
  );
}
function applyMessage(s, m, p, a) {
  if (!m) return;
  if (
    a.kind === "reaction" &&
    typeof a.symbol === "string" &&
    a.symbol.length <= 12 &&
    clean(a.symbol).trim()
  ) {
    m.reactions ??= new Map();
    if (m.reactions.get(p.key) === a.symbol) m.reactions.delete(p.key);
    else if (m.reactions.size < 64) m.reactions.set(p.key, a.symbol);
  } else if (
    a.kind === "edit" &&
    m.key === p.key &&
    typeof a.text === "string" &&
    a.text.trim() &&
    a.text.length <= 1024
  ) {
    m.text = clean(a.text);
    m.edited = true;
  } else if (a.kind === "delete" && m.key === p.key) {
    m.text = "[deleted]";
    m.deleted = true;
    m.reactions = null;
    m.edited = false;
  } else return;
  m.cacheKey = null;
  m.lines = m.body = null;
  if (a.kind !== "reaction") s.profile?.queue(s, m, true);
  s.changed();
}
function incoming(s, p, a) {
  if (!p.key) return;
  switch (a.kind) {
    case "dm":
      if (typeof a.text === "string" && a.text.length <= 1024) {
        direct(s, p, clean(a.text), false);
      }
      break;
    case "presence":
      if (["online", "away"].includes(a.value)) {
        p.presence = a.value;
        s.room.emit("peer-state", p);
      }
      break;
    case "typing":
      p.typingUntil = Date.now() + 2400;
      s.changed();
      break;
    case "call":
      if (
        !s.room.voiceTarget &&
        !s.callRequest &&
        s.audio?.running &&
        typeof a.id === "string" &&
        /^[a-f0-9]{24}$/.test(a.id)
      ) {
        s.callRequest = {
          peer: p,
          id: a.id,
          incoming: true,
          expires: Date.now() + 30000,
        };
        s.log(
          "",
          p.name +
            " requests a private voice call · /answer " +
            p.name +
            " or /hangup",
        );
      }
      break;
    case "answer":
      if (
        s.callRequest?.peer === p &&
        !s.callRequest.incoming &&
        s.callRequest.id === a.id &&
        s.callRequest.expires > Date.now() &&
        s.audio?.running
      ) {
        s.callRequest = null;
        route(s, p, true);
      }
      break;
    case "whisper":
      if (typeof a.active === "boolean") {
        s.whisperers ??= new Set();
        if (a.active) {
          if (!s.whisperers.has(p)) {
            s.whisperers.add(p);
            s.log("", p.name + " is whispering to you");
          }
        } else if (s.whisperers.delete(p)) {
          s.log("", p.name + " stopped whispering");
        }
      }
      break;
    case "hangup":
      if (s.room.voiceTarget === p) {
        hangup(s, false);
      } else if (s.callRequest?.peer === p) {
        const incomingRequest = s.callRequest.incoming;
        s.callRequest = null;
        s.log(
          "",
          p.name +
            (incomingRequest ? " cancelled the call" : " declined the call"),
        );
      }
      break;
    case "edit":
    case "delete":
    case "reaction":
      applyMessage(
        s,
        findMessage(s, a.kind === "reaction" ? a.owner : p.key, a.id),
        p,
        a,
      );
  }
}
function message(s, cmd, arg, m) {
  if (!m?.id || m.private || m.deleted || m.archived) {
    throw Error("Select a current public message");
  }
  if (cmd !== "react" && !m.mine) {
    throw Error("Only the author can change this");
  }
  if (cmd === "react" && (!arg || arg.length > 12)) {
    throw Error("Enter a short reaction");
  }
  if (cmd === "edit" && (!arg || arg.length > 1024)) {
    throw Error("Enter replacement text");
  }
  const a = {
    kind: cmd === "react" ? "reaction" : cmd,
    id: m.id,
    owner: m.key,
  };
  if (cmd === "react") a.symbol = arg;
  if (cmd === "edit") a.text = arg;
  s.room.action(a);
  applyMessage(s, m, { key: s.room.publicKey }, a);
}
function execute(app, cmd, arg) {
  const s = app.session;
  const note = (t) => {
    if (s) s.log("", t);
    else app.error = t;
  };
  if (cmd === "identity") {
    contacts(app).identity(toggle(arg));
    return note(
      "Persistent identity " + arg + " · /who in a room shows your key",
    );
  }
  if (cmd === "history") {
    const profile = contacts(app);
    const previous = profile.data.history;
    const enabled = toggle(arg);
    if (s && previous && !enabled) profile.flush(s);
    profile.data.history = enabled;
    try {
      profile.save();
    } catch (error) {
      profile.data.history = previous;
      throw error;
    }
    return note("Local public history " + arg + " · old files retained");
  }
  if (cmd === "friends") {
    const list = Object.entries(contacts(app).data.friends);
    if (!s) {
      return note(list.map(([, v]) => v.name).join(", ") || "No friends yet");
    }
    for (const [key, f] of list) {
      note(
        f.name +
          " · " +
          (s.people.find((p) => p.key === key)?.presence || "offline") +
          " #" +
          key,
      );
    }
    if (!list.length) note("No friends yet");
    return;
  }
  if (cmd === "who") {
    app.mode = "who";
    app.whoIndex = 0;
    app.copyNotice = "";
    return;
  }
  if (cmd === "friend" || cmd === "unfriend") {
    const profile = contacts(app);
    let key, previous;
    if (cmd === "unfriend") {
      const query = clean(arg).trim();
      if (!query) throw Error("Use a saved friend name or #fingerprint");
      if (query.startsWith("#") || /^[a-f0-9]{64}$/i.test(query)) {
        key = query.replace(/^#/, "").toLowerCase();
        if (!Object.hasOwn(profile.data.friends, key)) {
          throw Error("Friend not found · check /friends");
        }
      } else {
        const norm = normalizeName(query);
        const matches = Object.entries(profile.data.friends).filter(
          ([, f]) => normalizeName(f.name) === norm,
        );
        if (!matches.length) throw Error("Friend not found · check /friends");
        if (matches.length > 1) {
          throw Error(
            "Multiple friends match · use #fingerprint from /friends",
          );
        }
        key = matches[0][0];
      }
      previous = profile.data.friends[key];
      delete profile.data.friends[key];
    } else {
      const cut = arg.lastIndexOf(" ");
      const whoTarget = cut > 0 ? arg.slice(0, cut).trim() : "";
      const keyArg = cut > 0 ? arg.slice(cut + 1).replace(/^#/, "") : "";
      const p = target(s, whoTarget);
      if (!p.persistent || p.key !== keyArg) {
        throw Error("Verify the full persistent key first");
      }
      key = p.key;
      previous = profile.data.friends[key];
      profile.data.friends[key] = {
        name: p.name,
        volume: s.volumes.get(p.peerId) ?? 100,
        pan: s.pans.get(p.peerId),
      };
    }
    try {
      profile.save();
    } catch (error) {
      if (previous === undefined) delete profile.data.friends[key];
      else profile.data.friends[key] = previous;
      throw error;
    }
    return note("Friends updated");
  }
  if (cmd === "away" || cmd === "back") {
    s.room.presence = cmd === "away" ? "away" : "online";
    s.room.action({ kind: "presence", value: s.room.presence });
    s.room.emit("self-state");
    return note("Status " + s.room.presence);
  }
  if (cmd === "mentions") {
    const matches = s.history.filter((m) => m.mention && !m.deleted);
    if (!matches.length) return note("No mentions");
    return app.selectMessage(matches.at(-1));
  }
  if (["react", "edit", "delete", "quote"].includes(cmd)) {
    const msg = s.history.findLast(
      (m) =>
        m.id &&
        !m.private &&
        !m.deleted &&
        (cmd === "react" || cmd === "quote" || m.mine),
    );
    if (cmd === "quote") return quote(app, msg);
    return message(s, cmd, arg, msg);
  }
  if (cmd === "hangup") return hangup(s);
  if (cmd === "dm") {
    const [p, body] = recipient(s, arg);
    if (!body || body.length > 1024) throw Error("Usage: /dm name message");
    tell(s, p, { kind: "dm", text: body });
    return direct(s, p, body, true);
  }
  const p = target(s, arg);
  if (!s.audio?.running) throw Error("Voice unavailable");
  if (p.listening === false) throw Error("Peer is in text-only mode");
  if (s.room.managed && !s.room.managed.sameChannel(p)) {
    throw Error("Join the same voice channel first");
  }
  if (s.room.voiceTarget) throw Error("Use /hangup first");
  if (cmd === "answer") {
    const r = s.callRequest;
    if (!r?.incoming || r.peer !== p || r.expires <= Date.now()) {
      throw Error("No active request from this peer");
    }
    tell(s, p, { kind: "answer", id: r.id });
    s.callRequest = null;
    return route(s, p, true);
  }
  if (s.callRequest) throw Error("Use /hangup to cancel the pending call");
  if (cmd === "whisper") return route(s, p);
  if (cmd === "call") {
    const id = crypto.randomBytes(12).toString("hex");
    tell(s, p, { kind: "call", id });
    s.callRequest = {
      peer: p,
      id,
      incoming: false,
      expires: Date.now() + 30000,
    };
    resetVoice(s);
    note("Calling " + p.name + " · waiting for consent");
  }
}
function quote(app, msg) {
  if (!msg || msg.private || msg.deleted) {
    throw Error("Select a public message");
  }
  if (app.draft && !app.parkDraft()) return;
  app.setDraft(
    "> " + clean(msg.name) + ": " + clean(msg.text).slice(0, 140) + "  /  ",
  );
  app.mode = "chat";
}
module.exports = {
  lobby,
  room,
  execute,
  incoming,
  resetVoice,
  depart,
  hangup,
  quote,
  message,
  target,
  recipient,
  dmTarget,
  tell,
};
