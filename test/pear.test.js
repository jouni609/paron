"use strict";

const { test } = require("brittle");
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const { createHash } = require("node:crypto");
const { main, binary, version } = require("../scripts/pear");

const link = "pear://" + "y".repeat(52);

function setup(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "Paron Pear "));
  t.teardown(() => fs.rmSync(root, { recursive: true, force: true }));
  const dist = path.join(root, "dist");
  fs.mkdirSync(dist);
  const bytes = Buffer.from("fake release");
  const sum = createHash("sha256").update(bytes).digest("hex");
  fs.writeFileSync(path.join(dist, "paron.exe"), bytes);
  fs.writeFileSync(
    path.join(dist, "SHA256SUMS.txt"),
    sum + "  paron.exe\n" + sum + "  paron-" + version + "-win-x64.zip\n",
  );
  fs.writeFileSync(path.join(dist, "secret.txt"), "excluded");
  const calls = [];
  function run(cmd, ...args) {
    calls.push([cmd, ...args]);
    if (cmd === "touch") return [{ data: { link } }];
    if (cmd === "build") {
      const [pkg, target, exe] = [
        "--package",
        "--target",
        "--win32-x64-app",
      ].map((flag) => args[args.indexOf(flag) + 1]);
      fs.mkdirSync(path.dirname(path.join(target, binary)), {
        recursive: true,
      });
      fs.copyFileSync(pkg, path.join(target, "package.json"));
      fs.copyFileSync(exe, path.join(target, binary));
    }
    if (cmd === "stage" && args[0] === "--dry-run") {
      return [
        { tag: "dry" },
        {
          tag: "byte-diff",
          data: { message: "/" + binary, sizes: [bytes.length] },
        },
      ];
    }
    return [];
  }
  return { root, dist, run, calls, exec: (action) => main(action, root, run) };
}

test("Pear preview reuses its channel, stages only the verified build and can resume seeding", (t) => {
  const { exec, calls } = setup(t);
  t.exception(() => exec("publish"));
  t.is(calls.length, 0);
  exec("init");
  exec("init");
  exec("check");
  const { dir } = exec("build");
  t.alike(
    calls.map((c) => c[0]),
    ["touch", "build", "stage"],
  );
  t.alike(calls.at(-1), ["stage", "--dry-run", link, dir]);
  t.alike(fs.readdirSync(dir).sort(), ["by-arch", "package.json"]);
  const pkg = JSON.parse(
    fs.readFileSync(path.join(dir, "package.json"), "utf8"),
  );
  t.alike(pkg.bin, { paron: binary });
  t.is(pkg.version, version);
  t.absent(pkg.scripts);
  exec("publish");
  t.alike(calls.slice(-3), [
    ["stage", "--dry-run", link, dir],
    ["stage", link, dir],
    ["seed", link],
  ]);
  exec("seed");
  t.alike(calls.at(-1), ["seed", link]);
});

test("Pear rejects changed releases, extra files and invalid channel links", (t) => {
  const { root, dist, exec, calls } = setup(t);
  exec("init");
  const { dir } = exec("build");
  const extra = path.join(dir, ".env");
  fs.writeFileSync(extra, "excluded");
  t.exception(() => exec("publish"));
  fs.unlinkSync(extra);
  fs.writeFileSync(path.join(dir, binary), "tampered");
  t.exception(() => exec("publish"));
  fs.writeFileSync(path.join(dist, "paron.exe"), "different");
  t.exception(() => exec("publish"));
  fs.writeFileSync(path.join(root, ".pear", "preview.link"), link + "/path");
  t.exception(() => exec("seed"));
  t.alike(
    calls.map((c) => c[0]),
    ["touch", "build"],
  );
});

test("Pear never starts seeding after a failed stage or unexpected dry run", (t) => {
  const { root, exec, run, calls } = setup(t);
  exec("init");
  for (const bad of [
    [],
    [{ tag: "dry" }, { tag: "byte-diff", data: { message: "/other.exe" } }],
    null,
  ]) {
    t.exception(() =>
      main("publish", root, (cmd, ...args) => {
        if (cmd === "stage" && args[0] === "--dry-run" && bad) return bad;
        if (cmd === "stage" && args[0] === link) throw Error("stage failed");
        return run(cmd, ...args);
      }),
    );
  }
  t.absent(calls.some(([cmd]) => cmd === "seed"));
});
