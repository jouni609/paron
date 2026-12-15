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
    save(input, output) {
      const data = { input: identity(input), output: identity(output) };
      fs.mkdirSync(path.dirname(file), { recursive: true });
      const tmp = file + "." + process.pid + ".tmp";
      try {
        fs.writeFileSync(tmp, JSON.stringify(data, null, 2), { mode: 0o600 });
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
