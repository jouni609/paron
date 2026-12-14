"use strict";
const crypto = require("crypto");

function invite(code) {
  if (!/^[a-f0-9]{64}$/i.test(code)) throw new Error("Invalid room code");
  const topic = Buffer.from(code, "hex");
  const check = crypto
    .createHash("sha256")
    .update(topic)
    .digest()
    .subarray(0, 4);
  return "paron://join/" + Buffer.concat([topic, check]).toString("base64url");
}

function parseTarget(value) {
  const input = value.trim();
  if (!/^paron:\/\//i.test(input)) return input;
  const match = /^paron:\/\/join\/([A-Za-z0-9_-]{48})$/.exec(input);
  if (match) {
    const code = Buffer.from(match[1], "base64url")
      .subarray(0, 32)
      .toString("hex");
    if (invite(code) === input) return code;
  }
  throw new Error("Invalid or incomplete Paron invite");
}

module.exports = { invite, parseTarget };
