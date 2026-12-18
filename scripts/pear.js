"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { createHash } = require("node:crypto");
const { execFileSync } = require("node:child_process");
const { version, license } = require("../package.json");

const binary = "by-arch/win32-x64/app/paron.exe";
const manifest =
  JSON.stringify(
    {
      name: "paron",
      version,
      license,
      bin: { paron: binary },
      pear: {
        disclaimer: {
          text: "Paron is an unsigned Windows x64 preview. Voice starts muted.",
        },
      },
    },
    null,
    2,
  ) + "\n";
const hash = (data) => createHash("sha256").update(data).digest("hex");

function cli(cmd, ...args) {
  const local =
    process.env.LOCALAPPDATA &&
    path.join(process.env.LOCALAPPDATA, "Programs", "pear", "pear.exe");
  const exe =
    process.env.PEAR_CLI ||
    (process.platform === "win32" && local && fs.existsSync(local)
      ? local
      : "pear");
  if (cmd === "seed") {
    execFileSync(exe, [cmd, ...args], { stdio: "inherit" });
    return;
  }
  const output = execFileSync(exe, [cmd, "--json", ...args], {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "inherit"],
  });
  const events = output
    .trim()
    .split(/\r?\n/)
    .filter(Boolean)
    .map((line) => JSON.parse(line));
  const last = events.at(-1);
  if (
    last?.cmd !== cmd ||
    last.tag !== "final" ||
    last.data?.success !== true
  ) {
    throw Error("Pear " + cmd + " did not confirm success. " + output);
  }
  return events;
}

function checkLink(link) {
  if (
    typeof link !== "string" ||
    !/^pear:\/\/[ybndrfg8ejkmcpqxot1uwisza345h769]{51}[yo]$/.test(link)
  ) {
    throw Error("Expected an unversioned pear:// project link.");
  }
  return link;
}

function channel(root, run, init) {
  const file = path.join(root, ".pear", "preview.link");
  if (!fs.existsSync(file)) {
    if (!init) {
      throw Error(
        "No preview link. Restore .pear/preview.link or run npm run pear:init for a new channel.",
      );
    }
    const link = checkLink(run("touch").at(-1).data.link);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, link + "\n", { flag: "wx" });
    return link;
  }
  return checkLink(fs.readFileSync(file, "utf8").trim());
}

// The staging root is dedicated to one build. Reject unexpected files,
// including hidden files, junctions and links, even on a repeated publish.
function verify(dir, digest) {
  const files = new Map([
    ["package.json", hash(manifest)],
    [binary, digest],
  ]);
  function walk(folder, prefix) {
    for (const entry of fs.readdirSync(folder, { withFileTypes: true })) {
      const name = prefix + entry.name;
      const file = path.join(folder, entry.name);
      if (entry.isDirectory() && binary.startsWith(name + "/")) {
        walk(file, name + "/");
      } else if (
        entry.isFile() &&
        files.has(name) &&
        hash(fs.readFileSync(file)) === files.get(name)
      ) {
        files.delete(name);
      } else throw Error("Unexpected or changed Pear payload: " + name);
    }
  }
  if (!fs.lstatSync(dir).isDirectory()) {
    throw Error("Expected a deployment directory.");
  }
  walk(dir, "");
  if (files.size) {
    throw Error("Missing Pear payload: " + [...files.keys()].join(", "));
  }
}

function build(root, run) {
  const dist = path.join(root, "dist");
  const exe = path.join(dist, "paron.exe");
  const sums = fs
    .readFileSync(path.join(dist, "SHA256SUMS.txt"), "utf8")
    .trim()
    .split(/\r?\n/);
  const digest = hash(fs.readFileSync(exe));
  if (
    !sums.includes(digest + "  paron.exe") ||
    !sums.some(
      (line) => line.slice(64) === "  paron-" + version + "-win-x64.zip",
    )
  ) {
    throw Error(
      "Windows executable or release version mismatch. Rebuild with npm run release:win.",
    );
  }
  const parent = path.join(root, "out", "pear");
  const dir = path.join(parent, "paron-" + version + "-" + digest.slice(0, 16));
  fs.mkdirSync(parent, { recursive: true });
  console.log("Windows x64", version, "\n" + dir, "\nSHA-256", digest);
  if (!fs.existsSync(dir)) {
    const tmp = fs.mkdtempSync(path.join(parent, "build-"));
    try {
      const pkg = path.join(tmp, "package.json");
      fs.writeFileSync(pkg, manifest);
      const target = path.join(tmp, "payload");
      run(
        "build",
        "--package",
        pkg,
        "--target",
        target,
        "--win32-x64-app",
        exe,
      );
      verify(target, digest);
      fs.renameSync(target, dir);
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  }
  verify(dir, digest);
  return { dir, digest };
}

function main(action, root = path.resolve(__dirname, ".."), run = cli) {
  if (action === "build") return build(root, run);
  if (!["init", "check", "publish", "seed"].includes(action)) {
    throw Error("Expected init, build, check, publish or seed.");
  }
  const link = channel(root, run, action === "init");
  console.log("Preview channel", link);
  if (action === "init") return;
  if (action !== "seed") {
    const { dir, digest } = build(root, run);
    const preview = run("stage", "--dry-run", link, dir);
    if (!preview.some((event) => event.tag === "dry")) {
      throw Error("Missing dry-run confirmation.");
    }
    for (const { tag, data } of preview) {
      if (tag !== "byte-diff") continue;
      console.log("Change", data.message, data.sizes);
      if (!["/package.json", "/" + binary].includes(data.message)) {
        throw Error("Unexpected change. Check the preview link.");
      }
    }
    if (action === "check") {
      return console.log("Dry run complete. Nothing published.");
    }
    verify(dir, digest);
    run("stage", link, dir);
    console.log("Staged", version);
  }
  console.log(
    "Install from another Windows x64 machine with\npear install " + link,
  );
  console.log("Keep this terminal open to seed. Ctrl+C stops this seeder.");
  run("seed", link);
}

if (require.main === module) {
  try {
    main(process.argv[2]);
  } catch (err) {
    if (err.signal !== "SIGINT") {
      console.error(
        err.code === "ENOENT" && err.syscall?.startsWith("spawn")
          ? "Install Pear v3 or set PEAR_CLI to pear.exe."
          : err.message,
      );
      if (err.stdout) console.error(String(err.stdout));
      process.exitCode = 1;
    }
  }
}
module.exports = { main, version, binary };
