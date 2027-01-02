const { targets } = require("./mouse");
const themes = {
  "Paron Night": "101113 242528 f3f2ed a6a7ab 77d9ae f5b56d ff8983 505155",
  "Catppuccin Mocha": "1e1e2e 313244 cdd6f4 a6adc8 a6e3a1 cba6f7 f38ba8 585b70",
  "Tokyo Night": "1a1b26 24283b c0caf5 9aa5ce 9ece6a 7aa2f7 f7768e 414868",
  Aurora: "081b21 163443 def8ef 97bab5 75dfbb e8c675 f28583 386069",
  Ember: "1b1416 37232a fceddd cba69d e7c980 f78453 f27990 66424b",
};
const names = Object.keys(themes);
const paletteCache = new Map();
function palette(theme, depth) {
  const bucket = depth >= 24 ? 24 : depth >= 8 ? 8 : depth >= 4 ? 4 : 1;
  const key = theme + ":" + bucket;
  let fn = paletteCache.get(key);
  if (fn) return fn;
  if (bucket === 1) {
    fn = () => "";
  } else if (bucket === 4) {
    const colors = [30, 90, 97, 37, 92, 93, 91, 90, 97, 37, 37, 90];
    fn = (index, bg = false) =>
      "\x1b[" +
      (bg ? (index === 1 || index === 11 ? 100 : 40) : colors[index]) +
      "m";
  } else {
    const colors = themes[theme]
      .split(" ")
      .map((hex) => hex.match(/../g).map((s) => parseInt(s, 16)));
    for (const step of [1, 2, 3]) {
      colors.push(
        colors[2].map((c, i) =>
          Math.round(c + ((colors[3][i] - c) * step) / 4),
        ),
      );
    }
    // A restrained tint of the current theme's accent for pointer feedback.
    colors.push(
      colors[1].map((c, i) => Math.round(c * 0.83 + colors[5][i] * 0.17)),
    );
    const codes = colors.map((rgb) => {
      if (bucket === 24) return "2;" + rgb.join(";");
      if (Math.max(...rgb) - Math.min(...rgb) < 18) {
        return (
          "5;" +
          (232 + Math.min(23, Math.max(0, Math.round((rgb[1] - 8) / 10))))
        );
      }
      const cube = rgb.map((x) => Math.max(0, Math.round((x - 55) / 40)));
      return "5;" + (16 + 36 * cube[0] + 6 * cube[1] + cube[2]);
    });
    const fg = codes.map((code) => "\x1b[38;" + code + "m");
    const bg = codes.map((code) => "\x1b[48;" + code + "m");
    fn = (index, isBg = false) => (isBg ? bg[index] : fg[index]);
  }
  paletteCache.set(key, fn);
  return fn;
}
const ASCII_PRINTABLE = /^[\x20-\x7e]*$/;
const CONTROL_RE = /[\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}]/gu;
const MARK_RE = /\p{Mark}/u;
const WIDE_RE =
  /[\u1100-\u115f\u2329\u232a\u2e80-\ua4cf\uac00-\ud7a3\uf900-\ufaff\ufe10-\ufe6f\uff01-\uff60\uffe0-\uffe6\u{1f000}-\u{1faff}\u{20000}-\u{3ffff}]/u;
function clean(s) {
  const str = String(s ?? "").slice(0, 2048);
  if (ASCII_PRINTABLE.test(str)) return str;
  return str.replace(CONTROL_RE, " ").normalize("NFC");
}
function width(c) {
  const code = c.charCodeAt(0);
  if (code >= 0x20 && code <= 0x7e) return 1;
  return MARK_RE.test(c) ? 0 : WIDE_RE.test(c) ? 2 : 1;
}
function wrap(s, n, words = false) {
  if (n <= 0) return [""];
  const str = clean(s);
  if (ASCII_PRINTABLE.test(str)) {
    if (str.length <= n) return [str];
    const lines = [];
    let start = 0;
    while (str.length - start > n) {
      const cut = start + n;
      if (words && str.charCodeAt(cut) !== 32) {
        const gap = str.lastIndexOf(" ", cut - 1);
        if (gap > start) {
          lines.push(str.slice(start, gap));
          start = gap + 1;
          continue;
        }
      }
      lines.push(str.slice(start, cut));
      start = cut;
      if (words && str.charCodeAt(start) === 32) start++;
    }
    lines.push(str.slice(start));
    return lines;
  }
  const lines = [];
  let line = "",
    used = 0;
  for (const c of str) {
    const size = width(c);
    if (used + size > n) {
      const gap = words && c !== " " ? line.lastIndexOf(" ") : -1;
      if (gap > 0) {
        lines.push(line.slice(0, gap));
        line = line.slice(gap + 1);
        used = Array.from(line).reduce((a, ch) => a + width(ch), 0);
      } else {
        lines.push(line);
        line = "";
        used = 0;
        if (words && c === " ") continue;
      }
    }
    line += c;
    used += size;
  }
  lines.push(line);
  return lines;
}
function fit(s, n) {
  if (n <= 0) return "";
  const str = String(s ?? "").slice(0, 2048);
  if (ASCII_PRINTABLE.test(str)) {
    if (str.length >= n) return str.slice(0, n);
    return str + " ".repeat(n - str.length);
  }
  const cleaned = str.replace(CONTROL_RE, " ").normalize("NFC");
  let line = "";
  let used = 0;
  for (const c of cleaned) {
    const size = width(c);
    if (used + size > n) break;
    line += c;
    used += size;
  }
  return used < n ? line + " ".repeat(n - used) : line;
}
function cells(value) {
  const text = clean(value);
  if (ASCII_PRINTABLE.test(text)) return text.length;
  return Array.from(text).reduce((sum, c) => sum + width(c), 0);
}
// Microphone levels on a logarithmic scale from 10 to 10000 RMS. The voice
// threshold uses the same scale, so its mark lines up with the level.
function gauge(rms, n) {
  if (!(rms > 10)) return 0;
  return Math.min(n, Math.round((n * Math.log10(rms / 10)) / 3));
}
function filterText(value, key) {
  const chars = Array.from(value);
  if (key === "clear" || key === "escape") return "";
  if (key === "backspace") chars.pop();
  else if (
    chars.length < 32 &&
    Array.from(key).length === 1 &&
    clean(key) === key
  ) {
    chars.push(key);
  }
  return chars.join("");
}
function suffix(value, limit) {
  const chars = Array.from(value);
  while (cells(chars.join("")) > limit) chars.shift();
  return chars.join("");
}

function screen(
  cols,
  rows,
  theme,
  depth,
  maxWidth = 112,
  maxHeight = Infinity,
  owner,
) {
  const p = palette(theme, depth);
  const w = Math.min(cols - 1, maxWidth);
  const h = Math.min(rows, maxHeight);
  const left = Math.floor((cols - w) / 2);
  const top = Math.floor((rows - h) / 2);
  const blank = p(0, true) + " ".repeat(Math.max(0, cols - 1));
  const lines = Array(rows).fill(blank);
  const part = (text, n, fg = 2, bg = 0) => p(bg, true) + p(fg) + fit(text, n);
  const row = (i, ...chunks) => {
    lines[top + i] =
      part("", left) + chunks.join("") + part("", cols - 1 - w - left);
  };
  const full = (i, text, fg = 2, bg = 0) =>
    row(i, part("  " + text, w, fg, bg));
  const rule = (i, fg = 7) => full(i, "─".repeat(w - 4), fg);
  const paired = (i, a, b, fg = 2, end = 3) => {
    const n = Math.min(w - 4, cells(b) + 2);
    row(i, part("  " + a, w - n, fg), part(b, n, end));
  };
  const centered = (i, span, ...chunks) => {
    const gap = Math.floor((w - span) / 2);
    row(i, part("", gap), ...chunks, part("", w - span - gap));
  };
  const center = (i, text, fg = 2) => {
    const span = Math.min(w - 2, cells(text));
    centered(i, span, part(text, span, fg));
  };
  const caret = (i, column) => {
    lines.caret = top + i + 1 + ";" + (left + column + 1);
  };
  return {
    ...targets(lines, owner, left, top, w),
    w,
    h,
    depth,
    lines,
    row,
    part,
    full,
    rule,
    paired,
    center,
    centered,
    caret,
  };
}

// Wrap the actual editable text. Keep the caret on screen when moving
// through a long message, including at a full row or wide character.
function editor(text, position, n, maxRows) {
  const chars = Array.from(text);
  // A single-line prompt slides with the caret instead of jumping to a
  // mostly empty next row when an invite or search term fills the field.
  if (maxRows === 1) {
    let offset = 0;
    let x = cells(chars.slice(0, position).join(""));
    while (x >= n && offset < position) x -= width(chars[offset++]);
    const line = wrap(chars.slice(offset).join(""), n)[0];
    return { rows: [line], x, y: 0, offset };
  }
  const before = chars.slice(0, position).join("");
  const chunks = wrap(text, n);
  const prefix = wrap(before, n);
  let y = prefix.length - 1,
    x = cells(prefix[y]);
  if (x === n || (x === cells(chunks[y]) && y + 1 < chunks.length)) {
    y++;
    x = 0;
    if (y === chunks.length) chunks.push("");
  }
  const start = Math.max(
    0,
    Math.min(y - 1, chunks.length - maxRows),
    y - maxRows + 1,
  );
  return {
    rows: chunks.slice(start, start + maxRows),
    x,
    y: y - start,
    offset: Array.from(chunks.slice(0, start).join("")).length,
  };
}

function cursorAt(input, row, col) {
  let offset =
    input.offset + Array.from(input.rows.slice(0, row).join("")).length;
  for (const char of input.rows[row]) {
    col -= width(char);
    if (col < 0) break;
    offset++;
  }
  return offset;
}
// Repaint only the hovered cells. Keep the text, original foreground
// colors and the terminal cursor independent of pointer movement.
function highlight(frame, point, theme, depth) {
  const box = point && frame.hover?.(point);
  if (!box || depth < 4) return frame;
  const { x, y, w } = box;
  const out = frame.slice();
  out.caret = frame.caret;
  const tint = palette(theme, depth)(11, true);
  let col = 0,
    bg = "",
    active = false,
    row = "";
  for (const token of frame[y].split(/(\x1b\[[0-9;]*m)/)) {
    if (token.startsWith("\x1b")) {
      if (/^\x1b\[(?:48;|40m|100m)/.test(token)) {
        bg = token;
        if (active) continue;
      }
      row += token;
      continue;
    }
    for (const c of token) {
      const on = col >= x && col < x + w;
      if (on !== active) {
        row += on ? tint : bg;
        active = on;
      }
      row += c;
      col += width(c);
    }
  }
  out[y] = row;
  return out;
}

module.exports = {
  highlight,
  cursorAt,
  screen,
  editor,
  cells,
  clean,
  wrap,
  fit,
  palette,
  names,
  filterText,
  suffix,
  gauge,
};
