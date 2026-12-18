"use strict";

// Bind actions to the cells actually drawn. Input reports are one-based,
// layout coordinates are zero-based and relative to the centered view.
function targets(lines, owner, left, top, width) {
  // screen.js loads this module first, so look the helper up on use.
  const { cells } = require("./screen");
  const regions = [];
  const { mode, session, picker } = owner;
  const click = (row, x, w, action) =>
    regions.push({ row, x, w, h: 1, action });
  const wheel = (row, h, x, w, action) =>
    regions.push({ row, x, w, h, action, wheel: true });
  // Only use labels supplied by the UI. Never match against chat or peer text.
  const links = (row, x, text, actions) => {
    for (const [label, action] of Object.entries(actions)) {
      const at = text.indexOf(label);
      if (at < 0) continue;
      const start = x + cells(text.slice(0, at));
      const w = cells(label);
      if (start + w <= width) click(row, start, w, action);
    }
  };
  const hit = ({ x, y, delta }) => {
    if (
      owner.closed ||
      owner.mode !== mode ||
      owner.session !== session ||
      owner.picker !== picker
    ) {
      return;
    }
    const col = x - left - 1,
      line = y - top - 1;
    if (col < 0 || col >= width || line < 0 || y > lines.length) return;
    for (let i = regions.length - 1; i >= 0; i--) {
      const r = regions[i];
      if (
        !!r.wheel !== !!delta ||
        line < r.row ||
        line >= r.row + r.h ||
        col < r.x ||
        col >= r.x + r.w
      ) {
        continue;
      }
      return r;
    }
  };
  lines.hover = (point) => {
    const r = hit(point);
    if (r) return { y: top + r.row, x: left + r.x, w: r.w };
  };
  lines.mouse = (event) => {
    const r = hit(event);
    if (!r) return;
    if (typeof r.action === "string") return owner.key(r.action);
    return r.action(event.x - left - 1 - r.x, event.delta);
  };
  const navigate = (_x, delta) => owner.key(delta < 0 ? "up" : "down");
  return { click, wheel, links, navigate };
}

// readline emits the CSI prefix followed by individual keypresses, even if
// a terminal sends a complete report in one write. Consume releases, motion
// and unsupported buttons too, so their trailing M never toggles the mic.
function mouseParser(send) {
  let report = null,
    legacy = false;
  return (key) => {
    const seq = key.sequence;
    if (seq === "\x1b[<" || seq === "\x1b[M") {
      legacy = seq === "\x1b[M";
      report = "";
      return true;
    }
    if (report === null) return false;
    if (!seq || seq.length !== 1 || key.ctrl) {
      report = null;
      return false;
    }
    if (legacy) {
      report += seq;
      if (report.length === 3) {
        const [button, x, y] = Array.from(report, (c) => c.charCodeAt(0) - 32);
        report = null;
        send(button, x, y);
      }
    } else if (/^[0-9;]$/.test(seq)) {
      if (report.length < 32) report += seq;
    } else {
      const data = report;
      report = null;
      if (seq === "M" && /^\d{1,3};\d{1,6};\d{1,6}$/.test(data)) {
        send(...data.split(";").map(Number));
      }
    }
    return true;
  };
}

module.exports = { targets, mouseParser };
