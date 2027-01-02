"use strict";
const { target } = require("./social");
const { randomRoom } = require("./session");
const lobby = {
  host: "Create a moderated room",
  counts: "Check favorite room estimates",
};

// A one-shot lookup, never announce the user's identity in saved rooms.
async function counts(app) {
  if (app.counting || !app.favorites.length) {
    throw Error(app.counting ? "Already checking" : "No favorites");
  }
  const Swarm = require("hyperswarm");
  const swarm = new Swarm(
    app.options.bootstrap ? { bootstrap: app.options.bootstrap } : {},
  );
  const queries = new Set();
  let stopped = false;
  const abort = () => {
    stopped = true;
    for (const query of queries) query.destroy();
    queries.clear();
  };
  app.counting = true;
  app.stopCounts = abort;
  app.estimates = new Map();
  app.lobbyAction("favorites");
  const queue = app.favorites.slice();
  const scan = async () => {
    while (queue.length && app.mode === "favorites" && !stopped) {
      const { code } = queue.shift();
      const query = swarm.dht.lookup(Buffer.from(code, "hex"));
      queries.add(query);
      const keys = new Set();
      const timer = setTimeout(() => query.destroy(), 5000);
      timer.unref();
      try {
        for await (const reply of query) {
          for (const peer of reply.peers) {
            keys.add(peer.publicKey.toString("hex"));
          }
        }
        if (app.mode === "favorites" && !stopped) {
          app.estimates.set(code, "~" + keys.size);
        }
      } catch {
        if (app.mode === "favorites" && !stopped) {
          app.estimates.set(code, "?");
        }
      } finally {
        queries.delete(query);
        clearTimeout(timer);
        app.paint();
      }
    }
  };
  const running = (async () => {
    try {
      await Promise.all([scan(), scan(), scan()]);
    } finally {
      abort();
      app.counting = false;
      if (app.stopCounts === abort) app.stopCounts = null;
      await swarm.destroy().catch(() => {});
      if (app.countClose === running) app.countClose = null;
      app.paint();
    }
  })();
  app.countClose = running;
  return await running;
}
const room = {
  room: "Roster, topic and pin",
  channel: "voice path · games/one",
  lock: "Require approval",
  unlock: "Admit new valid invites",
  requests: "List join requests",
  approve: "name or #key",
  deny: "name or #key",
  kick: "remove name",
  ban: "block name by key",
  topic: "room topic",
  welcome: "greeting",
  pin: "public notice",
  admin: "promote name",
  demote: "revoke admin",
  unban: "#key",
  bans: "List blocked keys",
  ticket: "minutes (default 60) · new invite",
};
const memberOps = ["room", "channel"];
const adminOps = [
  ...memberOps,
  "lock",
  "unlock",
  "requests",
  "approve",
  "deny",
  "kick",
  "ban",
  "topic",
  "welcome",
  "pin",
];
const ownerOps = [...adminOps, "admin", "demote", "unban", "bans", "ticket"];

function roomCommands(session) {
  const h = session?.room?.managed;
  if (!h) return {};
  const role = h.local?.role || (h.host ? "owner" : null);
  const allowed =
    role === "owner"
      ? ownerOps
      : role === "admin"
        ? adminOps
        : role === "member"
          ? memberOps
          : ["room"];
  const list = {};
  for (const op of allowed) list[op] = room[op];
  return list;
}
function execute(app, op, arg) {
  if (op === "counts") return counts(app);
  if (op === "host") {
    if (!app.name.trim()) throw Error("Choose a display name first");
    app.target = randomRoom();
    return app.join(true);
  }
  const s = app.session;
  const h = s.room.managed;
  if (!h) throw Error("Use /host in the lobby");
  const note = (text) => s.log("", text);
  if (op === "room") {
    note(
      h.status +
        " · " +
        (h.locked ? "Locked" : "Open") +
        " · " +
        h.members.size +
        " members",
    );
    for (const [key, m] of h.members) {
      const name =
        key === s.room.publicKey
          ? s.name
          : h.links.get(key)?.name || m.name || "#" + key.slice(0, 8);
      const offline =
        key !== s.room.publicKey && !s.room.peers.has(key) ? " · no link" : "";
      note(name + " · " + m.role + " · " + m.channel + offline);
    }
    if (h.topicText) note("Topic · " + h.topicText);
    if (h.pin) note("Pinned · " + h.pin);
    return;
  }
  if (op === "bans") {
    if (!h.host) throw Error("Owner only");
    if (!h.bans.size) {
      note("No blocked keys");
      return;
    }
    for (const key of h.bans) {
      const name = h.bannedNames?.get(key);
      note((name ? name + " " : "") + "#" + key);
    }
    return;
  }
  if (op === "ticket") {
    const trimmed = arg.trim();
    const minutes = trimmed ? Number(trimmed) : 60;
    h.issue(minutes);
    app.mode = "invite";
    return;
  }
  if (op === "requests") {
    if (!h.waiting.size) note("No pending requests");
    for (const [key, req] of h.waiting) note(req.name + " #" + key);
    return;
  }
  if (["approve", "deny"].includes(op)) {
    const query = arg.toLowerCase();
    const requests = [...h.waiting].filter(
      ([key, req]) => arg === "#" + key || req.name.toLowerCase() === query,
    );
    if (requests.length !== 1) {
      throw Error("Choose one name or #key from /requests");
    }
    arg = requests[0][0];
  } else if (["admin", "demote", "kick", "ban"].includes(op)) {
    arg = target(s, arg).key;
    if (op === "ban") note("Blocked key requested #" + arg);
  } else if (op === "unban") arg = arg.replace(/^#/, "");
  h.command(op, arg);
  if (h.host) note("Room updated · /room");
}
module.exports = { lobby, room, roomCommands, execute };
