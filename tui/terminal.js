const readline = require("node:readline");

function listen(input, output, key, resize) {
  let term;
  if (!process.env.PARON_BUILTIN) {
    try {
      require.resolve("terminal-kit");
      term = require("terminal-kit").terminal;
    } catch (err) {
      if (err.code !== "MODULE_NOT_FOUND") throw err;
    }
  }
  output.on("resize", resize);
  if (term) {
    const handle = (name, matches, data) => {
      const aliases = {
        TAB: "tab",
        F2: "f2",
        F3: "f3",
        F4: "f4",
        CTRL_C: "interrupt",
        CTRL_K: "palette",
        CTRL_U: "clear",
        CTRL_W: "word",
        CTRL_A: "home",
        CTRL_E: "end",
        ESCAPE: "escape",
        ENTER: "return",
        KP_ENTER: "return",
        BACKSPACE: "backspace",
        HOME: "home",
        END: "end",
        DELETE: "delete",
        UP: "up",
        DOWN: "down",
        LEFT: "left",
        RIGHT: "right",
        PAGE_UP: "pageup",
        PAGE_DOWN: "pagedown",
        SPACE: " ",
      };
      if (data?.isCharacter) key(name);
      else if (aliases[name]) key(aliases[name]);
    };
    term.on("key", handle);
    term.grabInput();
    return () => {
      term.removeListener("key", handle);
      term.grabInput(false);
      output.off("resize", resize);
    };
  }
  const raw = input.isRaw;
  readline.emitKeypressEvents(input);
  let paste = null;
  const handle = (str, k) => {
    if (k.name === "paste-start") {
      paste = "";
      return;
    }
    if (paste !== null) {
      if (k.name === "paste-end") {
        const text = paste;
        paste = null;
        key({ paste: text });
      } else if (paste.length < 2048 && str) paste += str;
      return;
    }
    if (k.ctrl) {
      const action = {
        c: "interrupt",
        k: "palette",
        u: "clear",
        w: "word",
        a: "home",
        e: "end",
      }[k.name];
      if (action) key(action);
      return;
    }
    // Node also marks a standalone Escape as meta.
    if (k.meta && k.name !== "escape") return;
    if (
      [
        "tab",
        "f2",
        "f3",
        "f4",
        "escape",
        "return",
        "backspace",
        "home",
        "end",
        "delete",
        "up",
        "down",
        "left",
        "right",
        "pageup",
        "pagedown",
      ].includes(k.name)
    ) {
      key(k.name);
    } else if (str && Array.from(str).length === 1) key(str);
  };
  input.setRawMode(true);
  output.write("\x1b[?2004h");
  input.on("keypress", handle);
  input.resume();
  return () => {
    output.write("\x1b[?2004l");
    input.off("keypress", handle);
    input.pause();
    try {
      input.setRawMode(!!raw);
    } catch (error) {
      // Some Windows pseudo consoles deny this while a read is pending.
      // The portable launcher also restores both modes after Node exits.
      if (
        process.platform !== "win32" ||
        error.code !== "EPERM" ||
        error.syscall !== "setRawMode"
      ) {
        throw error;
      }
    }
    output.off("resize", resize);
  };
}
function diff(before, after) {
  let out = "";
  for (let i = 0; i < after.length; i++) {
    if (after[i] !== before[i]) {
      out += "\x1b[" + (i + 1) + ";1H" + after[i] + "\x1b[0m\x1b[K";
    }
  }
  for (let i = after.length; i < before.length; i++) {
    out += "\x1b[" + (i + 1) + ";1H\x1b[0m\x1b[K";
  }
  return out;
}
module.exports = { listen, diff };
