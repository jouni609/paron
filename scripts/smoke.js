const path = require("node:path");
const { execFileSync, spawnSync } = require("node:child_process");
const assert = require("node:assert/strict");
const fs = require("node:fs");
function smoke(dir, local = process.env.LOCALAPPDATA) {
  const start = Date.now();
  const result = execFileSync(path.resolve(dir, "paron.exe"), ["--self-test"], {
    cwd: path.resolve(dir),
    encoding: "utf8",
    timeout: 60000,
    env: {
      SystemRoot: process.env.SystemRoot,
      PATH: path.join(process.env.SystemRoot, "System32"),
      TEMP: process.env.TEMP,
      LOCALAPPDATA: local,
      USERPROFILE: process.env.TEMP,
    },
  });
  if (!result.includes("Paron OK")) throw Error("Self-test failed: " + result);
  console.log(result.trim(), Date.now() - start, "ms including launch");
}

// Use only the temporary LOCALAPPDATA created by the release smoke test.
function checkCache(dir, local, build) {
  fs.mkdirSync(local);
  const base = path.join(local, "Paron", "versions");
  const marker = path.join(base, build, ".ready");
  const legacy = "1".repeat(20);
  const stale = "2".repeat(20);
  const mismatched = "3".repeat(20);
  const foreign = [
    "notes.txt",
    "other/keep.txt",
    "setup-123-456/keep.txt",
    "0123456789abcdef0123/keep.txt",
  ];
  for (const name of foreign) {
    const file = path.join(base, name);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, "keep", { flag: "wx" });
  }
  for (const id of [legacy, stale, mismatched]) {
    const root = path.join(base, id);
    fs.mkdirSync(path.join(root, "tui"), { recursive: true });
    fs.writeFileSync(path.join(root, "tui/main.js"), "");
    fs.mkdirSync(path.join(root, "runtime"), { recursive: true });
    fs.writeFileSync(path.join(root, "runtime/node.exe"), "keep");
    const tag = id === legacy ? "" : "Paron cache v1 " + stale;
    fs.writeFileSync(path.join(root, ".ready"), tag);
    if (id !== stale) foreign.push(id + "/runtime/node.exe");
  }
  fs.utimesSync(path.join(base, "setup-123-456"), 1, 1);
  smoke(dir, local);
  const created = fs.statSync(marker).mtimeMs;
  assert.equal(fs.readFileSync(marker, "utf8"), "Paron cache v1 " + build);
  assert.ok(!fs.existsSync(path.join(base, stale)), "Unused build not pruned");
  for (const name of foreign) {
    assert.equal(fs.readFileSync(path.join(base, name), "utf8"), "keep");
  }
  smoke(dir, local);
  assert.equal(
    fs.statSync(marker).mtimeMs,
    created,
    "Second launch replaced the cache",
  );
  assert.ok(
    !fs
      .readdirSync(base)
      .some((name) => name.startsWith("setup-") && name !== "setup-123-456"),
    "Launcher left its staging directory behind",
  );

  // An unrelated folder at the exact install path must survive a failed rename.
  const conflict = path.join(local, "occupied");
  const occupied = path.join(conflict, "Paron", "versions", build);
  fs.mkdirSync(occupied, { recursive: true });
  const note = path.join(occupied, "keep.txt");
  fs.writeFileSync(note, "keep", { flag: "wx" });
  const result = spawnSync(path.resolve(dir, "paron.exe"), ["--self-test"], {
    env: { ...process.env, LOCALAPPDATA: conflict },
    encoding: "utf8",
    timeout: 60000,
  });
  assert.equal(result.status, 1, result.stderr);
  assert.match(result.stderr, /Cannot finalize Paron/);
  assert.equal(fs.readFileSync(note, "utf8"), "keep");
}

if (require.main === module) smoke(process.argv[2] || "out/portable/paron");
module.exports = { smoke, checkCache };
