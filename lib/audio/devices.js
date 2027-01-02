"use strict";
const fs = require("fs");
const path = require("path");
const os = require("os");

const HOST_PRIORITY = new Map([
  ["Windows WASAPI", 0],
  ["Core Audio", 1],
  ["JACK Audio Connection Kit", 1],
  ["PipeWire", 1],
  ["PulseAudio", 1],
  ["ALSA", 1],
  ["Windows WDM-KS", 2],
  ["Windows DirectSound", 3],
  ["MME", 4],
]);

function hostRank(name) {
  return HOST_PRIORITY.has(name) ? HOST_PRIORITY.get(name) : 1;
}

function lists(devices) {
  return ["maxInputChannels", "maxOutputChannels"].map((key) =>
    devices
      .filter((d) => d[key] > 0)
      .sort((a, b) => hostRank(a.hostAPIName) - hostRank(b.hostAPIName)),
  );
}

// Prefer Windows WASAPI default endpoints over PortAudio's high-latency MME default.
function defaultPair(devices, hostAPIs) {
  const wasapi = hostAPIs?.HostAPIs?.find(
    (api) => api.name === "Windows WASAPI",
  );
  if (!wasapi) return [-1, -1];
  const input = devices.find(
    (d) => d.id === wasapi.defaultInput && d.maxInputChannels > 0,
  );
  const output = devices.find(
    (d) => d.id === wasapi.defaultOutput && d.maxOutputChannels > 0,
  );
  return input && output ? [input.id, output.id] : [-1, -1];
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
    save(input, output, slot = 0, name) {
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
          ? [
              {
                input: previous.input,
                output: previous.output,
                name: previous.name,
              },
            ]
          : [];
      name ??= profiles[slot]?.name;
      if (typeof name === "string" && name.trim()) data.name = name.trim();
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
module.exports = { lists, resolve, defaultPair, store };
