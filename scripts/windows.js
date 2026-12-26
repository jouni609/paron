"use strict";
const fs = require("node:fs");
const path = require("node:path");
const { execFileSync: run } = require("node:child_process");
const { createHash } = require("node:crypto");
const { version } = require("../package.json");
const { packages } = require("../package-lock.json");
const { smoke } = require("./smoke");
if (process.platform !== "win32" || process.arch !== "x64") {
  throw Error("Windows x64 required");
}
process.chdir(path.join(__dirname, ".."));
const release = process.argv.includes("--release");
const preview = process.argv.includes("--preview");
if (release && preview) throw Error("Choose one packaging mode");
if (release) require("./check-release")("v" + version);
const runtime = process.env.PARON_NODE_DIR || path.dirname(process.execPath);
const sdk =
  process.env.NODE_ROOT ||
  path.join(
    process.env.LOCALAPPDATA,
    "node-gyp",
    "Cache",
    process.versions.node,
  );
const obj = "out/win-obj",
  stage = "out/portable/paron",
  pa = "node_modules/naudiodon";
function write(dest, data) {
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  fs.writeFileSync(dest, data);
}
function copy(file, dest = file) {
  write(path.join(stage, dest), fs.readFileSync(file));
}
function read(file) {
  return fs.readFileSync(file, "utf8");
}
if (!fs.existsSync(path.join(sdk, "x64/node.lib"))) {
  throw Error("Set NODE_ROOT to the Node SDK (include/node and x64/node.lib)");
}
if (!fs.existsSync(path.join(runtime, "LICENSE"))) {
  throw Error(
    "Set PARON_NODE_DIR to an extracted official Node x64 ZIP containing node.exe and LICENSE",
  );
}
fs.rmSync(obj, { recursive: true, force: true });
fs.cpSync(pa + "/src", obj + "/src", { recursive: true });
// A disconnected output may never run another callback to drain its last
// chunk. Bound only this drain wait, then let PortAudio close the stream.
const chunks = obj + "/src/Chunks.h";
const header = read(chunks);
const bounded = header.replace(
  /while\s*\(mCurChunk\)\s*\{\s*cv\.wait\(lk\);\s*\}/,
  "cv.wait_for(lk, std::chrono::milliseconds(250), [this] { return !mCurChunk; });",
);
if (bounded === header) throw Error("Review naudiodon output drain");
write(
  chunks,
  "// Modified by Paron to bound the output drain.\n#include <chrono>\n" +
    bounded,
);
const context = obj + "/src/PaContext.cc";
// Keep diagnostics off the alternate screen. Preserve the driver's error path.
write(
  context,
  "// Modified by Paron to suppress console output.\n" +
    read(context)
      .replace(
        /^\s*else if \(mErrStr\.length\(\)\)\s*printf\("AudioIO:.*?;/m,
        "",
      )
      .replace(/^([ \t]*)printf\(.*\);[ \t]*\r?$/gm, "$1(void)0;"),
);
run("cmd.exe", ["/d", "/c", "scripts\\compile-win.cmd"], {
  stdio: "inherit",
  env: { ...process.env, NODE_ROOT: sdk },
});
fs.rmSync(stage, { recursive: true, force: true });
copy(obj + "/paron.exe", "paron.exe");
copy(obj + "/paron_dsp.node", "out/audio-dsp/paron_dsp.node");
copy(obj + "/paron_keys.node", "out/keys/paron_keys.node");
copy(obj + "/vcruntime140.dll", pa + "/build/Release/vcruntime140.dll");
copy(obj + "/naudiodon.node", pa + "/build/Release/naudiodon.node");
copy(
  pa + "/portaudio/bin/portaudio_x64.dll",
  pa + "/build/Release/portaudio_x64.dll",
);
copy(path.join(runtime, "node.exe"), "runtime/node.exe");
copy(path.join(runtime, "LICENSE"), "runtime/LICENSE");
copy("LICENSE");
copy("docs/portable.txt", "README.txt");
for (const dir of ["lib", "lib/audio", "tui"]) {
  for (const f of fs.readdirSync(dir)) {
    if (f.endsWith(".js") && f !== "cli.js") copy(dir + "/" + f);
  }
}
const notices = [
  "Paron " + version,
  "Node " +
    run(stage + "/runtime/node.exe", ["-v"], { encoding: "utf8" }).trim() +
    " (see runtime/LICENSE)",
  "vcruntime140.dll - Microsoft Visual C++ Redistributable (Microsoft Corporation).",
  "naudiodon modified for direct loading, without crash logging or console diagnostics.",
  read(pa + "/portaudio/include/portaudio.h").split("*/")[0] + "*/",
];
for (const [dir, info] of Object.entries(packages)) {
  if (
    !dir ||
    info.dev ||
    [
      "nan",
      "bindings",
      "segfault-handler",
      "file-uri-to-path",
      "paparam",
    ].includes(dir.slice(13))
  ) {
    continue;
  }
  if (JSON.parse(read(dir + "/package.json")).version !== info.version) {
    throw Error("Run npm ci to restore " + dir);
  }
  notices.push(dir.slice(13) + " " + info.version + " " + info.license);
  for (const entry of fs.readdirSync(dir, {
    recursive: true,
    withFileTypes: true,
  })) {
    if (!entry.isFile()) continue;
    const src = path.join(entry.parentPath, entry.name);
    const rel = path.relative(dir, src).replaceAll("\\", "/");
    if (
      /(^|\/)(test(s)?|examples?|bench(mark)?s?|node_modules|\.git)\//i.test(
        rel,
      )
    ) {
      continue;
    }
    if (/^(license|licence|notice|copying)/i.test(entry.name)) {
      copy(src);
      continue;
    }
    if (dir === pa && rel === "index.js") {
      const code = read(src)
        .replace(
          /require\("bindings"\)\("naudiodon.node"\)/,
          'require("./build/Release/naudiodon.node")',
        )
        .replace(
          /var SegfaultHandler[\s\S]*?registerHandler\("crash.log"\);/,
          "",
        )
        .replace(/^\s*ioStream.on\('error', err => console.error.*$/m, "");
      write(
        path.join(stage, src),
        "// Modified by Paron for portable loading and TUI diagnostics.\n" +
          code,
      );
      continue;
    }
    if (
      rel === "package.json" ||
      /^prebuilds\/win32-x64\/[^/]+\.node$/.test(rel) ||
      (dir !== pa &&
        !rel.startsWith("prebuilds/") &&
        !/^(test(net)?|bench(mark)?|example)\.[mc]?js$/.test(rel) &&
        /\.(c?js|mjs|json|wasm)$/.test(rel))
    ) {
      copy(src);
    }
  }
}
notices.push(
  "noise-curve-ed (ISC, upstream package supplies no separate license file)",
  "Permission to use, copy, modify, and/or distribute this software for any purpose with or without fee is hereby granted, provided that the above copyright notice and this permission notice appear in all copies.",
  'THE SOFTWARE IS PROVIDED "AS IS" AND THE AUTHOR DISCLAIMS ALL WARRANTIES WITH REGARD TO THIS SOFTWARE INCLUDING ALL IMPLIED WARRANTIES OF MERCHANTABILITY AND FITNESS. IN NO EVENT SHALL THE AUTHOR BE LIABLE FOR ANY SPECIAL, DIRECT, INDIRECT, OR CONSEQUENTIAL DAMAGES OR ANY DAMAGES WHATSOEVER RESULTING FROM LOSS OF USE, DATA OR PROFITS, WHETHER IN AN ACTION OF CONTRACT, NEGLIGENCE OR OTHER TORTIOUS ACTION, ARISING OUT OF OR IN CONNECTION WITH THE USE OR PERFORMANCE OF THIS SOFTWARE.',
);
write(stage + "/THIRD_PARTY.txt", notices.join("\r\n"));
smoke(stage);
if (release || preview) {
  const dest = release ? "dist" : "out/preview";
  const name = "paron-" + (release ? version : "dev") + "-win-x64.zip";
  const zip = path.resolve(dest, name);
  if (release) write(dest + "/RELEASE_NOTES.md", read("docs/notes.md"));
  else fs.mkdirSync(dest, { recursive: true });
  run("tar.exe", ["-a", "-cf", zip, "-C", "out/portable", "paron"]);
  const temp = fs.mkdtempSync(path.join(require("os").tmpdir(), "Paron Ä "));
  try {
    run("tar.exe", ["-xf", zip, "-C", temp]);
    smoke(path.join(temp, "paron"));
  } finally {
    fs.rmSync(temp, { recursive: true, force: true });
  }
  const hash = createHash("sha256").update(fs.readFileSync(zip)).digest("hex");
  const build = hash.slice(0, 20);
  write(obj + "/build.h", '#define PARON_BUILD L"' + build + '"\n');
  write(obj + "/bundle.rc", '101 RCDATA "../../' + dest + "/" + name + '"\n');
  run("cmd.exe", ["/d", "/c", "scripts\\compile-win.cmd", "single"], {
    stdio: "inherit",
  });
  const single = fs.mkdtempSync(
    path.join(require("os").tmpdir(), "Paron EXE Ä "),
  );
  try {
    fs.copyFileSync(obj + "/single.exe", path.join(single, "paron.exe"));
    const cache = path.join(single, "Local AppData");
    smoke(single, cache);
    const marker = path.join(cache, "Paron", "versions", build, ".ready");
    const created = fs.statSync(marker).mtimeMs;
    smoke(single, cache);
    if (created !== fs.statSync(marker).mtimeMs) {
      throw Error("Second launch replaced the cache");
    }
  } finally {
    fs.rmSync(single, { recursive: true, force: true });
  }
  fs.copyFileSync(obj + "/single.exe", dest + "/paron.exe");
  const exeHash = createHash("sha256")
    .update(fs.readFileSync(dest + "/paron.exe"))
    .digest("hex");
  write(
    dest + "/SHA256SUMS.txt",
    exeHash + "  paron.exe\n" + hash + "  " + name + "\n",
  );
  console.log(name, fs.statSync(zip).size, "bytes", hash);
}
