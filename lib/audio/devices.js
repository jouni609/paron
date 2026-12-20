"use strict";
const fs = require("fs");
const path = require("path");
const os = require("os");

function lists(devices) {
  return ["maxInputChannels", "maxOutputChannels"].map((key) =>
    devices.filter((d) => d[key] > 0),
  );
}
function identity(device) {
  return { name: device.name, hostAPIName: device.hostAPIName };
}
function resolve(devices, preferences) {
  if (!preferences) return [-1, -1];
  return lists(devices).map((list, i) => {
    const key = i ? "output" : "input";
    const wanted = preferences[key];
    const matches = list.filter(
      (d) =>
        wanted?.name &&
        d.name === wanted.name &&
        d.hostAPIName === wanted.hostAPIName,
    );
    if (matches.length !== 1) {
      throw new Error(
        "Saved " + key + " missing or ambiguous. Select audio devices again.",
      );
    }
    return matches[0].id;
  });
}
function store(
  file = path.join(
    os.homedir(),
    ".paron",
    process.env.PARON_AUDIO_BACKEND === "miniaudio"
      ? "miniaudio.json"
      : "audio.json",
  ),
) {
  return {
    profiles: true,
    read() {
      try {
        const data = JSON.parse(fs.readFileSync(file, "utf8"));
        if (!data?.input?.name || !data?.output?.name) {
          throw new Error("Invalid audio preferences");
        }
        return data;
      } catch (err) {
        if (err.code === "ENOENT") return null;
        throw err;
      }
    },
    save(input, output, slot = 0) {
      if (![0, 1, 2].includes(slot)) throw new Error("Invalid device profile");
      const data = { input: identity(input), output: identity(output) };
      let previous;
      try {
        previous = this.read();
      } catch (err) {
        if (err.code) throw err;
      }
      const profiles = Array.isArray(previous?.profiles)
        ? previous.profiles.slice(0, 3)
        : previous
          ? [{ input: previous.input, output: previous.output }]
          : [];
      profiles[slot] = data;
      fs.mkdirSync(path.dirname(file), { recursive: true });
      const tmp = file + "." + process.pid + ".tmp";
      try {
        fs.writeFileSync(
          tmp,
          JSON.stringify({ ...data, slot, profiles }, null, 2),
          { mode: 0o600 },
        );
        fs.renameSync(tmp, file);
      } catch (err) {
        try {
          fs.unlinkSync(tmp);
        } catch {}
        throw err;
      }
      return data;
    },
  };
}
module.exports = { lists, resolve, store };
