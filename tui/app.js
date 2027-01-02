const commands = require("./commands");
const { Session, randomRoom } = require("./session");
const { clean, names, filterText } = require("./screen");
const rates = [24000, 48000, 96000];
const { parseTarget, invite, managedTarget } = require("../lib/invite");
const { helpKey } = require("./help");
const { parseCode } = require("./room-view");
const Hotkeys = require("./hotkeys");
const social = require("./social");
const hosting = require("./hosting");
const activities = require("./activities");
const extensions = [social, hosting, activities];

class App {
  constructor(options, paint, quit, save) {
    this.options = options;
    this.profile = options.profile;
    this.paint = paint;
    this.quit = quit;
    this.save = save;
    this.mode = "lobby";
    this.name = clean(options.name || "Guest").slice(0, 24);
    this.target = options.target || "";
    this.focus = 1;
    this.lobbyIndex = -1;
    if (options.setup) {
      this.mode = "welcome";
      this.focus = 0;
      this.name = this.name === "Guest" ? "" : this.name;
    }
    this.bitrate = rates.includes(options.bitrate) ? options.bitrate : 48000;
    this.volumeIndex = 0;
    this.talkKey = Hotkeys.choices.includes(options.talkKey)
      ? options.talkKey
      : 8;
    this.alerts = options.alerts === true;
    this.avatars = options.avatars === true;
    this.networkIndex = 0;
    this.compact = !!options.compact;
    this.favoriteIndex = 0;
    this.favoriteQuery = "";
    this.favorites = Array.isArray(options.favorites)
      ? options.favorites
          .filter(
            (item) =>
              typeof item?.name === "string" &&
              /^[a-f0-9]{64}$/.test(item.code) &&
              (!item.link || !!managedTarget(item.link)),
          )
          .slice(0, 32)
      : [];
    this.profileName = this.name;
    this.theme = names.includes(options.theme) ? options.theme : names[0];
    this.vad =
      Number.isInteger(options.vad) && options.vad >= 0 && options.vad <= 500
        ? options.vad
        : 150;
    this.offset = this.scroll = this.setting = 0;
    this.cursor = {};
    this.resetComposer();
  }
  persist() {
    return this.save({
      profileId: this.options.profileId,
      skipAudio: !!this.options.skipAudio,
      name: this.profileName,
      theme: this.theme,
      vad: this.vad,
      bitrate: this.bitrate,
      talkKey: this.talkKey,
      alerts: this.alerts,
      avatars: this.avatars,
      compact: this.compact,
      favorites: this.favorites,
    });
  }
  toggleFavorite() {
    const s = this.session;
    if (!s?.code || s.demo) return;
    if (s.room?.managed?.host) {
      return s.log("", "Hosted rooms use temporary invites · use /host");
    }
    const index = this.favorites.findIndex((item) => item.code === s.code);
    if (index >= 0) this.favorites.splice(index, 1);
    else {
      if (this.favorites.length >= 32) {
        return s.log("", "Favorites full. Remove one with F4 in the lobby.");
      }
      this.favorites.push({
        code: s.code,
        name: s.title,
        link: s.room?.managed?.link,
        lastCount: s.people.length,
      });
    }
    if (this.persist() === false) return;
    s.log("", index >= 0 ? "Removed from favorites" : "Saved to favorites");
  }
  scrollChat(lines) {
    const max = Math.max(0, (this.chatLines || 0) - (this.chatHeight || 0));
    this.scroll = Math.max(0, Math.min(max, this.scroll + lines));
    this.paint();
  }
  toggleCompact() {
    this.compact = !this.compact;
    this.offset = 0;
    this.persist();
  }
  copyInvite() {
    const s = this.session;
    if (!s?.code || s.demo) return;
    this.copyText(s.room?.managed?.link || invite(s.code), (ok) => {
      if (this.session !== s || this.mode !== "invite") return;
      this.copyNotice = ok
        ? "Invite copied"
        : "Copy unavailable. Select manually.";
      this.paint();
    });
  }
  copyText(text, callback) {
    const { spawn } = require("node:child_process");
    const commands =
      process.platform === "win32"
        ? [
            [
              require("node:path").join(
                process.env.SystemRoot || process.env.WINDIR || "C:\\Windows",
                "System32",
                "clip.exe",
              ),
              [],
            ],
          ]
        : process.platform === "darwin"
          ? [["pbcopy", []]]
          : process.env.WAYLAND_DISPLAY
            ? [
                ["wl-copy", []],
                ["xclip", ["-selection", "clipboard"]],
                ["xsel", ["--clipboard", "--input"]],
              ]
            : [
                ["xclip", ["-selection", "clipboard"]],
                ["xsel", ["--clipboard", "--input"]],
                ["wl-copy", []],
              ];
    let finished = false;
    const done = (ok) => {
      if (finished) return;
      finished = true;
      callback(ok);
    };
    const attempt = (index) => {
      if (index >= commands.length) return done(false);
      const [command, args] = commands[index];
      let failed = false;
      const next = () => {
        if (failed) return;
        failed = true;
        attempt(index + 1);
      };
      const child = spawn(command, args, {
        windowsHide: true,
        stdio: ["pipe", "ignore", "ignore"],
      });
      child.on("error", next);
      child.stdin.on("error", next);
      child.on("close", (code) => {
        if (code === 0) done(true);
        else next();
      });
      child.stdin.end(
        process.platform === "win32" ? Buffer.from(text, "utf16le") : text,
      );
    };
    attempt(0);
  }
  resetComposer() {
    this.reviewDraft = null;
    this.stashed = null;
    this.selectedMessage = this.visibleMessage = null;
    this.linkPreview = null;
    this.helpQuery = "";
    this.helpIndex = 0;
    this.helpExpanded = false;
    this.sent = [];
    this.historyIndex = -1;
    this.savedDraft = this.draft = this.query = "";
    this.back = "room";
    this.historyTail = null;
    this.keepTyping = false;
    this.findText = "";
    this.findPick = this.jumpTo = null;
    this.unread = 0;
    this.whoIndex = 0;
    this.mentionIndex = 0;
    this.hideMentions = false;
    delete this.cursor.draft;
    delete this.cursor.query;
  }
  setDraft(text, cursor) {
    this.historyIndex = -1;
    this.savedDraft = "";
    this.hideMentions = false;
    this.mentionIndex = 0;
    this.draft = text;
    this.cursor.draft = cursor;
  }
  parkDraft() {
    if (this.stashed) {
      this.error = "Draft saved. Finish this one first.";
      return false;
    }
    this.stashed = { text: this.draft, cursor: this.cursor.draft };
    this.setDraft("");
    return true;
  }
  restoreDraft() {
    const { text, cursor } = this.stashed;
    this.stashed = null;
    this.setDraft(text, cursor);
    this.mode = "chat";
  }
  stashDraft() {
    if (this.draft) {
      if (this.parkDraft()) this.mode = "chat";
    } else if (this.stashed) this.restoreDraft();
    else this.error = "Write a draft first";
  }
  selectMessage(message) {
    const history = this.session.history;
    const msg =
      message ??
      (this.scroll && history.includes(this.visibleMessage)
        ? this.visibleMessage
        : history.findLast((m) => m.name));
    if (!msg || !history.includes(msg)) {
      this.error = "No messages to select";
    } else {
      if (this.mode !== "messages") this.messageBack = this.mode;
      this.mode = "messages";
      this.selectedMessage = msg;
      this.linkPreview = null;
      this.messageOffset = 0;
      this.error = this.copyNotice = "";
    }
    this.paint();
  }
  reply(msg = this.session.history.findLast((m) => m.name && !m.mine)) {
    if (msg?.private) {
      const dest = social.dmTarget(this.session, msg.key);
      if (!dest) {
        this.error = "Private message · use /dm";
        return;
      }
      this.back = this.mode === "messages" ? this.messageBack : this.mode;
      this.selectedMessage = null;
      this.mode = "commands";
      this.reviewDraft = null;
      this.query = "dm " + dest + " ";
      delete this.cursor.query;
      this.choice = 0;
      this.error = "";
      return;
    }
    const name = clean(msg?.name).trim();
    if (!name || msg.mine) {
      this.error = "Select another person's message";
      return;
    }
    if (this.draft && !this.parkDraft()) return;
    this.setDraft("@" + name + " ");
    this.selectedMessage = null;
    this.mode = "chat";
  }
  messageKey(k) {
    const msg = this.selectedMessage;
    const entries = this.session.history.filter((m) => m.name);
    const index = entries.indexOf(msg);
    if (k === "escape" || k === "b" || k === "end") {
      this.mode = this.messageBack;
      this.selectedMessage = null;
      if (k === "end") this.scroll = 0;
    } else if (k === "pageup" || k === "pagedown") {
      const step = Math.max(1, (this.chatHeight || 1) - 1);
      this.messageOffset = Math.max(
        0,
        this.messageOffset + (k === "pageup" ? -step : step),
      );
    } else if (k === "up" || k === "down" || k === "home") {
      const next =
        k === "home"
          ? 0
          : Math.max(
              0,
              Math.min(entries.length - 1, index + (k === "up" ? -1 : 1)),
            );
      this.selectedMessage = entries[next];
      this.messageOffset = 0;
    } else if (index < 0) this.error = "Message no longer in history";
    else if (k === "q" || k === "+") {
      try {
        if (k === "q") social.quote(this, msg);
        else social.message(this.session, "react", "👍", msg);
      } catch (err) {
        this.error = err.message;
      }
    } else if (k === "o") activities.openLink(this, msg);
    else if (k === "r" || k === "return") this.reply(msg);
    else if (k === "y") {
      const parsed = parseCode(msg.text);
      this.copyText(clean(parsed ? parsed.code : msg.text), (ok) => {
        if (this.mode !== "messages" || this.selectedMessage !== msg) return;
        this.copyNotice = ok
          ? "Message copied"
          : "Copy unavailable. F6 to select.";
        this.paint();
      });
    }
  }
  recall(direction) {
    if (this.historyIndex === -1) this.savedDraft = this.draft;
    this.historyIndex = Math.max(
      -1,
      Math.min(this.sent.length - 1, this.historyIndex + direction),
    );
    this.draft = this.sent[this.historyIndex] ?? this.savedDraft;
    delete this.cursor.draft;
  }
  get lobbyActions() {
    return [
      ["new", "Create a room", "F2"],
      ["favorites", "Favorites", "F4"],
      ...(this.canChooseDevices
        ? [["audio", "Audio devices & test", "F5"]]
        : []),
      ["settings", "Settings", "F3"],
      ["name", "Change display name", "Tab"],
    ];
  }
  get matchingFavorites() {
    const query = this.favoriteQuery.toLowerCase();
    return this.favorites.filter((item) =>
      item.name.toLowerCase().includes(query),
    );
  }
  get mention() {
    if (this.mode !== "chat" || this.hideMentions) return null;
    const pos = this.cursor.draft ?? Array.from(this.draft).length;
    const prefix = Array.from(this.draft).slice(0, pos).join("");
    const match = prefix.match(/(?:^|\s)@([^\s@]*)$/u);
    if (!match) return null;
    const query = match[1].toLowerCase();
    const matches = this.session.people
      .filter((m) => !m.isSelf)
      .map((m) => clean(m.name).trim())
      .filter((name) => name && name.toLowerCase().startsWith(query));
    const names = [...new Set(matches)];
    if (!names.length) return null;
    return {
      names,
      index: Math.min(this.mentionIndex, names.length - 1),
      pos,
      from: pos - Array.from(match[1]).length,
    };
  }
  completeMention({ names, index, pos, from }) {
    const chars = Array.from(this.draft);
    const insert = Array.from(names[index] + (chars[pos] === " " ? "" : " "));
    chars.splice(from, pos - from, ...insert);
    if (chars.length > 512) this.error = "Too long. Limit 512";
    else {
      this.draft = chars.join("");
      this.cursor.draft = from + insert.length;
    }
    this.mentionIndex = 0;
  }
  lobbyAction(action) {
    this.mode = "lobby";
    this.lobbyIndex = -1;
    if (action === "name") {
      this.focus = 0;
    } else if (action === "new") {
      if (!this.name.trim()) {
        this.focus = 0;
        this.error = "Enter a display name";
      } else {
        this.target = randomRoom();
        delete this.cursor.target;
        return this.join();
      }
    } else if (action === "audio") {
      return this.openDevices();
    } else if (action === "favorites" || action === "settings") {
      this.favoriteQuery = "";
      this.favoriteIndex = this.setting = 0;
      this.mode = action;
    }
    this.paint();
  }
  get roomActions() {
    const s = this.session;
    const audio = ["Muted", "On"].includes(s.mic);
    return [
      ...(!s.demo && s.audio ? [["audio", "Audio devices"]] : []),
      ...(!s.demo && s.room ? [["network", "Peer statistics"]] : []),
      ...(audio
        ? [
            [
              "mute",
              s.keys?.ptt
                ? s.keys.locked
                  ? "Unlock PTT"
                  : "Lock PTT"
                : s.mic === "On"
                  ? "Mute microphone"
                  : "Unmute microphone",
            ],
            ["sound", s.deaf ? "Enable sound" : "Silence sound"],
            ["volume", "Speaker levels"],
            ["mixer", "Levels and focus"],
            ["radar", "Stereo positioning"],
            [
              "alerts",
              this.alerts
                ? "Disable join/leave sounds"
                : "Enable join/leave sounds",
            ],
            ...(!s.demo && s.audio?.running && process.platform === "win32"
              ? [
                  [
                    "ptt",
                    s.keys?.ptt
                      ? "Stop global PTT"
                      : "Global F" + s.talkKey + " talk",
                  ],
                  [
                    "ptm",
                    s.keys?.ptm
                      ? "Stop push to mute"
                      : "Global F" + s.talkKey + " hold to mute",
                  ],
                  ["pttkey", "Change hold key (F" + s.talkKey + ")"],
                  ["hotkeys", s.keys ? "Disable hotkeys" : "Global F9/F10"],
                ]
              : []),
            ...(!s.demo && s.audio?.running
              ? [["stats", "Audio statistics"]]
              : []),
          ]
        : []),
      ["settings", "Theme and voice"],
      ["theme", "Change theme"],
      ["invite", "Show invite"],
      ["compact", this.compact ? "Show chat" : "Hide chat"],
      ...(!s.demo && s.code ? [["favorite", "Toggle favorite"]] : []),
      ["find", "Find in chat", "Ctrl+F"],
      ["messages", "Select a message", "B"],
      ["reply", "Reply to latest sender", "R"],
      [
        "stash",
        this.stashed ? "Restore saved draft" : "Set draft aside",
        "Ctrl+S",
      ],
      [
        "chat",
        this.keepTyping ? "Close after sending" : "Keep typing after send",
        "Ctrl+T",
      ],
      ["help", "Keyboard shortcuts"],
    ];
  }
  get extraCommands() {
    if (this.session?.demo || this.options.demo) return [];
    return extensions
      .filter(
        (ext) => !this.session || ext !== hosting || this.session.room?.managed,
      )
      .flatMap((ext) =>
        Object.entries(ext[this.session ? "room" : "lobby"] || {}).map(
          ([name, label]) => [name, label, "", ext],
        ),
      );
  }
  get commands() {
    const items = [
      ...(this.session ? this.roomActions : this.lobbyActions),
      ...this.extraCommands,
    ];
    return commands.matches(items, this.query);
  }
  toggleTyping() {
    this.keepTyping = !this.keepTyping;
    this.mode = "chat";
  }
  openFind() {
    if (this.mode !== "commands") this.back = this.mode;
    this.mode = "find";
    this.findText = "";
    this.findPick = null;
    delete this.cursor.findText;
  }
  get results() {
    const term = this.findText.trim().toLowerCase();
    const matches = term
      ? this.session.history
          .filter(
            (msg) =>
              clean(msg.text).toLowerCase().includes(term) ||
              clean(msg.name).toLowerCase().includes(term),
          )
          .reverse()
      : [];
    const index = Math.max(0, matches.indexOf(this.findPick));
    return { matches, index, current: matches[index] };
  }
  findKey(k) {
    const { matches, index, current } = this.results;
    if (k === "escape" || k === "find") this.mode = this.back;
    else if (k === "return" && current) {
      this.jumpTo = current;
      this.mode = this.compact && this.back === "room" ? "chat" : this.back;
    } else if (k === "up" || k === "down") {
      if (matches.length) {
        this.findPick =
          matches[
            (index + matches.length + (k === "up" ? 1 : -1)) % matches.length
          ];
      }
    } else {
      this.edit("findText", k, 80);
      this.findPick = this.results.current;
    }
  }
  get canChooseDevices() {
    return (
      !this.options.demo &&
      !this.options.textOnly &&
      (!this.session || !!this.session.audio)
    );
  }
  async commandKey(k) {
    const matches = this.commands;
    const selected = matches[this.choice]?.[0];
    if (k === "/" && !this.query && (!this.session || !this.draft)) {
      this.mode = this.session ? "chat" : "lobby";
      if (!this.session) this.focus = 1;
      this.edit(
        this.session ? "draft" : "target",
        "/",
        this.session ? 512 : 128,
      );
      // Keep the escape visible in live drafts, including stash and recall.
      if (this.session && !this.session.demo) this.edit("draft", "/", 512);
    } else if (
      k === "escape" ||
      k === "palette" ||
      (k === "backspace" && !this.query)
    ) {
      this.mode = this.back;
      if (this.reviewDraft) {
        this.setDraft(this.reviewDraft);
        this.reviewDraft = null;
        this.mode = "chat";
      }
    } else if (k === "return" && selected) {
      if (matches[this.choice][3]) {
        const ext = matches[this.choice][3];
        const { name, arg } = commands.parse(this.query);
        if (commands.needsConfirmation(selected, name)) {
          this.error = "Type /" + selected + " in full to confirm";
          return;
        }
        this.mode = this.back;
        try {
          const result = await ext.execute(
            this,
            selected,
            name === selected ? arg : "",
          );
          this.reviewDraft = null;
          return result;
        } catch (error) {
          this.error = clean(error.message);
          this.mode = "commands";
          return;
        } finally {
          this.paint();
        }
      }
      if (!this.session) return this.lobbyAction(selected);
      this.mode = this.back;
      if (selected === "find") this.openFind();
      else if (selected === "messages") this.selectMessage();
      else if (selected === "reply") this.reply();
      else if (selected === "stash") this.stashDraft();
      else if (selected === "chat") this.toggleTyping();
      else if (selected === "audio") this.openDevices();
      else if (selected === "favorite") this.toggleFavorite();
      else if (selected === "compact") this.toggleCompact();
      else if (selected === "mixer") this.mode = "volume";
      else if (selected === "alerts") {
        this.session.alerts = this.alerts = !this.alerts;
        if (this.alerts && !this.session.deaf) this.session.audio?.notify(true);
        this.session.log(
          "",
          "Join and leave sounds " + (this.alerts ? "on" : "off"),
        );
        this.persist();
      } else if (selected === "pttkey") {
        this.session.stopKeys();
        const keys = Hotkeys.choices;
        this.session.talkKey = this.talkKey =
          keys[(keys.indexOf(this.talkKey) + 1) % keys.length];
        this.session.log(
          "",
          "Hold key F" +
            this.talkKey +
            " · /pttkey to cycle · /ptt or /ptm to enable",
        );
        this.persist();
      } else if (selected === "ptm") this.session.toggleKeys("ptm");
      else if (selected === "ptt") this.session.toggleKeys(true);
      else if (selected === "hotkeys") {
        if (this.session.keys) this.session.stopKeys();
        else this.session.toggleKeys(false);
      } else if (selected === "mute") this.session.mute();
      else if (selected === "sound") this.session.toggleSound();
      else if (selected === "theme") {
        this.setting = 0;
        this.mode = "settings";
      } else this.mode = selected;
    } else if (
      k === "tab" &&
      selected &&
      !this.query
        .trimStart()
        .toLowerCase()
        .startsWith(selected + " ")
    ) {
      this.query = selected;
      delete this.cursor.query;
      this.choice = 0;
    } else if (
      k === "right" &&
      selected &&
      this.query &&
      !/\s/.test(this.query) &&
      (this.cursor.query ?? Array.from(this.query).length) ===
        Array.from(this.query).length &&
      this.query.toLowerCase() !== selected
    ) {
      this.query = selected;
      delete this.cursor.query;
      this.choice = 0;
    } else if (
      matches.length &&
      (k === "pageup" ||
        k === "pagedown" ||
        (!this.query && (k === "home" || k === "end")))
    ) {
      const last = matches.length - 1;
      this.choice =
        k === "home"
          ? 0
          : k === "end"
            ? last
            : Math.max(
                0,
                Math.min(
                  last,
                  this.choice +
                    (k === "pageup" ? -1 : 1) * (this.menuPage || 5),
                ),
              );
    } else if ((k === "up" || k === "down") && matches.length) {
      this.choice =
        (this.choice + matches.length + (k === "up" ? -1 : 1)) % matches.length;
    } else {
      const before = this.query;
      this.edit("query", k, 1200);
      if (this.query !== before) this.choice = 0;
    }
  }
  async leave() {
    const s = this.session;
    if (!s) return;
    const saved = this.favorites.find((f) => f.code === s.code);
    if (saved && !s.demo) {
      saved.lastCount = s.people.length;
      this.persist();
    }
    s.off("change", this.paint);
    if (this.onNetwork) {
      s.off("network", this.onNetwork);
      this.onNetwork = null;
    }
    this.session = null;
    this.mode = "lobby";
    this.target = this.draft = this.error = "";
    this.cursor = {};
    this.resetComposer();
    this.scroll = this.offset = 0;
    this.focus = 1;
    this.lobbyIndex = -1;
    this.paint();
    const prev = this.closing;
    const closeOne = s.close().catch((e) => {
      if (!this.session) {
        this.error = clean(e.message);
        this.paint();
      }
    });
    const closing = (prev ? Promise.all([prev, closeOne]) : closeOne).finally(
      () => {
        if (this.closing === closing) this.closing = null;
      },
    );
    this.closing = closing;
    await closing;
  }
  async join(host = false) {
    this.lobbyIndex = -1;
    const name = this.name.trim();
    let target;
    try {
      target = parseTarget(this.target);
    } catch (e) {
      this.error = e.message;
      this.mode = "lobby";
      return this.paint();
    }
    if (!name || !target) {
      this.mode = "lobby";
      if (!name) this.focus = 0;
      this.error = !name
        ? "Enter a display name"
        : "Enter a room or press F2 to create";
      this.paint();
      return;
    }
    const s = (this.session = new Session(this.options.demo));
    s.profile = this.profile;
    s.host = host;
    s.stereo = !this.options.mono;
    s.talkKey = this.talkKey;
    s.alerts = this.alerts;
    s.isChatVisible = () =>
      !this.picker &&
      !this.scroll &&
      (!this.compact || this.mode === "chat") &&
      ["room", "chat", "messages", "commands", "find"].includes(this.mode);
    this.setting = 0;
    this.error = "";
    this.networkIndex = 0;
    s.vad = this.vad;
    s.bitrate = this.bitrate;
    this.volumeIndex = 0;
    s.on("change", this.paint);
    this.onNetwork = () => {
      if (
        this.session === s &&
        !this.picker &&
        [
          "network",
          "stats",
          "room",
          "chat",
          "messages",
          "find",
          "commands",
        ].includes(this.mode)
      ) {
        this.paint();
      }
    };
    s.on("network", this.onNetwork);
    this.mode = "room";
    try {
      if (this.closing) {
        this.paint();
        await this.closing;
      }
      if (this.session !== s || s.closed) return;
      await s.start(
        name,
        target,
        this.options.textOnly || this.options.skipAudio,
        this.options.bootstrap,
      );
      if (this.session !== s || s.closed) return;
      const saved = this.favorites.find((item) => item.code === s.code);
      if (saved) s.title = saved.name;
      this.profileName = name;
      this.persist();
    } catch (e) {
      await s.close().catch(() => {});
      if (this.session !== s) return;
      this.session = null;
      this.resetComposer();
      this.mode = "lobby";
      this.error = clean(e.message);
    }
    this.paint();
  }
  edit(field, k, limit) {
    const chars = Array.from(this[field]);
    let pos = this.cursor[field] ?? chars.length;
    if (k === "clear") {
      chars.length = pos = 0;
    } else if (k === "word") {
      const end = pos;
      while (pos && /\s/.test(chars[pos - 1])) pos--;
      while (pos && !/\s/.test(chars[pos - 1])) pos--;
      chars.splice(pos, end - pos);
    } else if (k === "wordleft") {
      while (pos && /\s/.test(chars[pos - 1])) pos--;
      while (pos && !/\s/.test(chars[pos - 1])) pos--;
    } else if (k === "wordright") {
      while (pos < chars.length && !/\s/.test(chars[pos])) pos++;
      while (pos < chars.length && /\s/.test(chars[pos])) pos++;
    } else if (k === "left") pos = Math.max(0, pos - 1);
    else if (k === "right") pos = Math.min(chars.length, pos + 1);
    else if (k === "home") pos = 0;
    else if (k === "end") pos = chars.length;
    else if (k === "delete") chars.splice(pos, 1);
    else if (k === "backspace" && pos) chars.splice(--pos, 1);
    else if (
      Array.from(k).length === 1 &&
      clean(k) === k &&
      chars.length < limit
    ) {
      chars.splice(pos++, 0, k);
    }
    this.cursor[field] = pos;
    this[field] = chars.join("");
  }
  openDevices(Engine, store) {
    const setup = this.mode === "welcome";
    const close = (saved) => {
      this.picker.finish("", true);
      this.picker = null;
      if (!this.session) {
        this.options.skipAudio = !saved && (setup || this.options.skipAudio);
      }
      if (setup) this.completeSetup();
      else if (saved) this.persist();
      this.paint();
    };
    const AudioSettings = require("./audio-settings");
    this.picker = new AudioSettings(this.paint, () => close(false), Engine, {
      store,
      live: this.session,
      bitrate: this.bitrate,
      setup,
      onSave: () => {
        if (setup) close(true);
        else if (!this.session) {
          this.options.skipAudio = false;
          this.persist();
        }
      },
    });
    this.paint();
  }
  completeSetup() {
    this.profileName = this.name.trim();
    if (this.persist() === false) return;
    this.mode = "lobby";
    this.focus = 1;
    this.paint();
  }
  key(k) {
    const s = this.session;
    if (this.picker) {
      if (k === "interrupt") return this.quit();
      return this.picker.key(k);
    }
    if (this.mode === "help" && k !== "interrupt") {
      helpKey(this, k);
      return this.paint();
    }
    if (typeof k === "object") {
      const text = clean(k.paste.replace(/[\r\n\t]+/g, " ")).trim();
      if (!text) return;
      if (this.mode === "commands") {
        const chars = Array.from(this.query);
        const pos = this.cursor.query ?? chars.length;
        const insert = Array.from(this.query ? text : text.replace(/^\//, ""));
        if (chars.length + insert.length > 1200) {
          this.error = "Command too long";
          return this.paint();
        }
        chars.splice(pos, 0, ...insert);
        this.query = chars.join("");
        this.cursor.query = pos + insert.length;
        this.choice = 0;
        return this.paint();
      }
      this.hideMentions = true;
      if (this.mode === "lobby") {
        this.lobbyIndex = -1;
        if (/^paron:\/\//i.test(text)) this.focus = 1;
      }
      if (this.mode === "room") this.mode = "chat";
      if (
        this.mode !== "find" &&
        this.mode !== "welcome" &&
        this.mode !== "chat" &&
        this.mode !== "lobby"
      ) {
        return;
      }
      const field =
        this.mode === "find"
          ? "findText"
          : s
            ? "draft"
            : this.focus
              ? "target"
              : "name";
      const limit = this.mode === "find" ? 80 : s ? 512 : this.focus ? 128 : 24;
      const chars = Array.from(this[field]);
      const pos = this.cursor[field] ?? chars.length;
      const insert = Array.from(text);
      if (chars.length + insert.length > limit) {
        this.error = "Too long. Limit " + limit;
      } else {
        chars.splice(pos, 0, ...insert);
        this[field] = chars.join("");
        this.cursor[field] = pos + insert.length;
        if (this.mode === "find") this.findPick = this.results.current;
        this.error = "";
      }
      return this.paint();
    }
    this.error = "";
    const cmd = k.toLowerCase();
    if (this.mode !== "invite" && this.mode !== "who") this.copyNotice = "";
    if (k === "interrupt") return this.quit();

    if (
      k === "f5" &&
      ["lobby", "settings", "room"].includes(this.mode) &&
      this.canChooseDevices
    ) {
      this.lobbyIndex = -1;
      return this.openDevices();
    }
    if (this.mode === "messages") {
      this.messageKey(cmd);
    } else if (s && k === "stash" && ["room", "chat"].includes(this.mode)) {
      this.stashDraft();
    } else if (s && k === "typing" && ["room", "chat"].includes(this.mode)) {
      this.toggleTyping();
    } else if (this.mode === "find") {
      this.findKey(k);
    } else if (
      k === "find" &&
      s &&
      ["room", "chat", "commands"].includes(this.mode)
    ) {
      this.openFind();
    } else if (this.mode === "welcome") {
      if (k === "escape") return this.quit();
      if (k === "return") {
        if (!this.name.trim()) this.error = "Enter a display name";
        else if (this.options.textOnly) return this.completeSetup();
        else return this.openDevices();
      } else this.edit("name", k, 24);
    } else if (this.mode === "commands") {
      const result = this.commandKey(k);
      this.paint();
      return result;
    } else if (
      ["room", "chat", "lobby"].includes(this.mode) &&
      (k === "palette" ||
        (k === "/" &&
          (s
            ? this.mode === "room" || !this.draft
            : this.focus && !this.target)))
    ) {
      this.lobbyIndex = -1;
      this.back = this.mode;
      this.mode = "commands";
      this.reviewDraft = null;
      this.query = "";
      delete this.cursor.query;
      this.choice = 0;
    } else if (this.mode === "who") {
      const peers = s.people;
      const last = Math.max(0, peers.length - 1);
      this.whoIndex = Math.max(0, Math.min(this.whoIndex, last));
      if (k === "escape" || k === "return") {
        this.copyNotice = "";
        this.mode = this.back;
      } else if (k === "up" || k === "down" || k === "home" || k === "end") {
        this.copyNotice = "";
        if (peers.length) {
          this.whoIndex =
            k === "home"
              ? 0
              : k === "end"
                ? last
                : Math.max(
                    0,
                    Math.min(last, this.whoIndex + (k === "up" ? -1 : 1)),
                  );
        }
      } else if (cmd === "y") {
        const picked = peers[this.whoIndex];
        if (!picked?.key) {
          this.copyNotice = "No key available";
        } else {
          this.copyText("#" + picked.key, (ok) => {
            if (this.session !== s || this.mode !== "who") return;
            this.copyNotice = ok
              ? "Key copied (#" + picked.key.slice(0, 12) + "…)"
              : "Copy unavailable. F6 to select.";
            this.paint();
          });
        }
      }
    } else if (this.mode === "speakers") {
      if (k === "escape" || k === "return") this.mode = this.back;
      if (cmd === "m") s.mute();
      if (cmd === "d") s.toggleSound();
      if (k === "up" || k === "down") {
        this.speakerOffset = Math.max(
          0,
          Math.min(
            s.people.length - 1,
            this.speakerOffset + (k === "up" ? -1 : 1),
          ),
        );
      }
    } else if (this.mode === "network" || this.mode === "stats") {
      if (k === "escape" || k === "return") this.mode = this.back;
      else if (k === "tab" && s.room && s.audio) {
        this.mode = this.mode === "network" ? "stats" : "network";
      } else if (this.mode === "network" && (k === "up" || k === "down")) {
        const total = s.room.peers.size;
        if (total) {
          this.networkIndex =
            (this.networkIndex + (k === "up" ? -1 : 1) + total) % total;
        }
      }
    } else if (this.mode === "volume" || this.mode === "radar") {
      const peers = s.people.slice(1);
      if (k === "escape" || k === "return") this.mode = this.back;
      if (k === "tab") this.mode = this.mode === "volume" ? "radar" : "volume";
      if (peers.length) {
        const step = k === "up" ? -1 : k === "down" ? 1 : 0;
        this.volumeIndex = Math.max(
          0,
          Math.min(this.volumeIndex + step, peers.length - 1),
        );
        const id = peers[this.volumeIndex].peerId;
        if (cmd === "f") s.focus(id);
        if (cmd === "a" && this.mode === "radar") s.setPan(id, undefined);
        if (k === "left" || k === "right") {
          const delta = k === "left" ? -10 : 10;
          if (this.mode === "radar") {
            s.setPan(id, Math.round(s.pan(id) / 10) * 10 + delta);
          } else s.adjustVolume(id, delta);
        }
      }
    } else if (this.mode === "settings") {
      if (
        this.canChooseDevices &&
        (cmd === "a" || (k === "return" && this.setting === 3))
      ) {
        return this.openDevices();
      }
      if (k === "escape" || k === "return") {
        this.mode = s ? this.back : "lobby";
        this.persist();
      }
      if (k === "up" || k === "down") {
        const total = this.canChooseDevices ? 4 : 3;
        this.setting = (this.setting + total + (k === "up" ? -1 : 1)) % total;
      }
      if (k === "left" || k === "right") {
        const d = k === "left" ? -1 : 1;
        if (this.setting === 0) {
          this.theme =
            names[
              (names.indexOf(this.theme) + d + names.length) % names.length
            ];
        } else if (this.setting === 2) {
          this.bitrate =
            rates[
              (rates.indexOf(this.bitrate) + d + rates.length) % rates.length
            ];
          if (s) {
            s.bitrate = this.bitrate;
            s.audio?.codec?.encoder.setBitrate(this.bitrate);
          }
        } else if (this.setting === 1) {
          this.vad = Math.min(500, Math.max(0, this.vad + 10 * d));
          if (s) {
            s.vad = this.vad;
            if (!s.keys?.ptt) s.audio?.setVAD(this.vad);
          }
        }
      }
    } else if (this.mode === "favorites") {
      const list = this.matchingFavorites;
      const n = list.length;
      if (
        (k === "escape" && this.favoriteQuery) ||
        k === "clear" ||
        k === "backspace" ||
        (Array.from(k).length === 1 && clean(k) === k)
      ) {
        this.favoriteQuery = filterText(this.favoriteQuery, k);
        this.favoriteIndex = 0;
      } else if (k === "escape" || k === "f4") {
        this.stopCounts?.();
        this.mode = "lobby";
      } else if (n && (k === "up" || k === "down")) {
        this.favoriteIndex =
          (this.favoriteIndex + (k === "up" ? -1 : 1) + n) % n;
      } else if (n && k === "delete") {
        this.favorites.splice(
          this.favorites.indexOf(list[this.favoriteIndex]),
          1,
        );
        this.favoriteIndex = Math.max(0, Math.min(this.favoriteIndex, n - 2));
        this.persist();
      } else if (n && k === "return") {
        this.stopCounts?.();
        this.target =
          list[this.favoriteIndex].link || list[this.favoriteIndex].code;
        this.focus = 1;
        this.mode = "lobby";
        delete this.cursor.target;
        return this.join();
      }
    } else if (!s) {
      const actions = this.lobbyActions;
      const shortcut = actions.find(
        (item) => item[2].toLowerCase() === k && k !== "tab",
      );
      if (shortcut) return this.lobbyAction(shortcut[0]);
      if (k === "escape") {
        if (this.lobbyIndex !== -1) this.lobbyIndex = -1;
        else if (!this.focus) this.focus = 1;
        else return this.quit();
      } else if (k === "tab") {
        this.lobbyIndex = -1;
        this.focus = 1 - this.focus;
      } else if (k === "up" || k === "down") {
        const count = actions.length + 1;
        this.lobbyIndex =
          ((this.lobbyIndex + 1 + (k === "up" ? -1 : 1) + count) % count) - 1;
      } else if (k === "return") {
        if (this.lobbyIndex !== -1) {
          return this.lobbyAction(actions[this.lobbyIndex][0]);
        }
        if (this.focus) return this.join();
        if (this.name.trim()) this.focus = 1;
        else this.error = "Enter a display name";
      } else {
        this.lobbyIndex = -1;
        this.edit(this.focus ? "target" : "name", k, this.focus ? 128 : 24);
      }
    } else if (this.mode === "chat" && (k === "pageup" || k === "pagedown")) {
      return this.scrollChat(
        (k === "pageup" ? 1 : -1) * Math.max(1, (this.chatHeight || 0) - 2),
      );
    } else if (this.mode === "chat") {
      const mention = this.mention;
      this.hideMentions = false;
      this.mentionIndex = 0;
      if (mention && (k === "up" || k === "down")) {
        const n = mention.names.length;
        this.mentionIndex = (mention.index + n + (k === "up" ? -1 : 1)) % n;
      } else if (mention && k === "tab") this.completeMention(mention);
      else if (mention && k === "escape") this.hideMentions = true;
      else if (k === "up" || k === "down") this.recall(k === "up" ? 1 : -1);
      else if (k === "escape") this.mode = "room";
      else if (k === "return") {
        const text = this.draft.trim();
        const literal = !s.demo && text.startsWith("//");
        if (!s.demo && !literal && text.startsWith("/")) {
          const { name: first, arg } = commands.parse(text.slice(1));
          const isExtra = this.extraCommands.some(([name]) => name === first);
          const isAction =
            !arg && this.roomActions.some(([name]) => name === first);
          if (!isExtra && !isAction) {
            this.error = "Unknown command · // for public text";
            return this.paint();
          }
          this.mode = "commands";
          this.back = "room";
          this.query = text.slice(1);
          delete this.cursor.query;
          const matchIndex = this.commands.findIndex(
            ([name]) => name === first,
          );
          this.choice = matchIndex >= 0 ? matchIndex : 0;
          this.reviewDraft = this.draft;
          this.setDraft("");
          this.error = "Review command · Enter to confirm";
          return this.paint();
        }
        if (text && !s.send(literal ? text.slice(1) : text)) {
          return this.paint();
        }
        if (text && this.sent[0] !== text) {
          this.sent.unshift(text);
          if (this.sent.length > 32) this.sent.pop();
        }
        if (text && this.stashed) this.restoreDraft();
        else {
          this.mode = this.keepTyping && text ? "chat" : "room";
          this.setDraft("");
        }
        this.scroll = 0;
      } else {
        this.edit("draft", k, 512);
        if (
          this.draft &&
          !s.room?.voiceTarget &&
          Date.now() > (s.nextTyping || 0)
        ) {
          s.nextTyping = Date.now() + 1500;
          s.room?.action?.({ kind: "typing" });
        }
      }
    } else if (this.mode !== "room") {
      if (this.mode === "invite" && cmd === "c") this.copyInvite();
      if (k === "escape" || k === "return") this.mode = this.back;
    } else {
      this.back = "room";
      if (cmd === "q") return this.quit();
      if (k === "escape") return this.leave();
      if (cmd === "s") this.mode = "settings";
      if (cmd === "i") this.mode = "invite";
      if (cmd === "?") this.mode = "help";
      if (cmd === "b") return this.selectMessage();
      if (cmd === "r") this.reply();
      if (cmd === "m") s.mute();
      if (cmd === "d") s.toggleSound();
      if (cmd === "v") this.mode = "volume";
      if (cmd === "c") this.toggleCompact();
      if (cmd === "f") this.toggleFavorite();
      if (k === "return" || k === "tab" || k === " ") this.mode = "chat";
      if (k === "up") this.offset = Math.max(0, this.offset - 1);
      if (k === "down") {
        this.offset = Math.min(
          Math.max(0, s.people.length - 1),
          this.offset + 1,
        );
      }
      if (k === "end") this.scroll = 0;
      if (k === "pageup" || k === "pagedown") {
        return this.scrollChat(
          (k === "pageup" ? 1 : -1) * Math.max(1, (this.chatHeight || 0) - 2),
        );
      }
      if (cmd === "p" && s.demo) {
        const next = s.active.has(1) ? 2 : s.active.has(2) ? null : 1;
        s.active.clear();
        if (next) s.active.set(next, Infinity);
      }
    }
    this.paint();
  }
}
module.exports = App;
