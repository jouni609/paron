const readline = require("node:readline");
const { mouseParser } = require("./mouse");

function listen(input, output, key, resize, options = {}) {
  let enabled = options.mouse !== false;
  const setMouse = (on) => {
    if (!on && options.hover) output.write("\x1b[?1003l");
    enabled = on;
    output.write(on ? "\x1b[?1006h\x1b[?1000h" : "\x1b[?1000l\x1b[?1006l");
    if (on && options.hover) output.write("\x1b[?1003h");
  };
  const toggle = () => {
    setMouse(!enabled);
    options.mouseChanged?.(enabled);
  };
  const send = (button, x, y) => {
    if (
      !enabled ||
      !Number.isInteger(x) ||
      !Number.isInteger(y) ||
      x < 1 ||
      y < 1
    ) {
      return;
    }
    if (button === 35) return options.hover?.({ x, y });
    if (button !== 0 && button !== 64 && button !== 65) return;
    const event = { x, y, delta: button === 0 ? 0 : button === 64 ? -1 : 1 };
    options.hover?.(null);
    options.frame?.()?.mouse?.(event);
  };
  output.on("resize", resize);
  const raw = input.isRaw;
  readline.emitKeypressEvents(input, { escapeCodeTimeout: 60 });
  const parseMouse = mouseParser(send);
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
      } else if (paste.length < 2048) paste += str || k.sequence || "";
      return;
    }
    if (parseMouse(k)) return;
    if (k.name === "f6") return toggle();
    if (k.ctrl) {
      const action = {
        c: "interrupt",
        k: "palette",
        f: "find",
        t: "typing",
        s: "stash",
        u: "clear",
        w: "word",
        a: "home",
        e: "end",
        left: "wordleft",
        right: "wordright",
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
        "f5",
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
  if (enabled) setMouse(true);
  input.on("keypress", handle);
  input.resume();
  return () => {
    setMouse(false);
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
  const caret = after.caret;
  if (!out && caret === before.caret) return "";
  if (before.caret && out) out = "\x1b[?25l" + out;
  if (caret) out += "\x1b[" + caret + "H\x1b[?25h";
  else if (before.caret && !out) out = "\x1b[?25l";
  return out;
}
module.exports = { listen, diff };
