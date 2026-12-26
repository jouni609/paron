"use strict";
const { test } = require("brittle");
const checkRelease = require("../scripts/check-release");

test("release preflight rejects stale tags, lock metadata and packaged instructions", (t) => {
  const version = "1.2.3-beta.1";
  const files = {
    "package.json": JSON.stringify({ version }),
    "package-lock.json": JSON.stringify({
      version,
      packages: { "": { version } },
    }),
    "docs/portable.txt": "Paron " + version + " | Windows x64\r\n",
    "docs/notes.md": "# Paron v" + version + "\n",
    "CHANGELOG.md": "## Unreleased\n\n## " + version + " · Windows preview\n",
  };
  const tag = "v" + version;
  const read = (file) => files[file];
  t.execution(() => checkRelease(tag, read));
  t.exception(() => checkRelease(tag + "0", read), /tag/);
  for (const file of Object.keys(files)) {
    const stale = (key) =>
      key === file ? files[key].replace(version, "1.2.3") : read(key);
    t.exception(
      () => checkRelease(tag, stale),
      file === "package.json" ? /tag/ : new RegExp(file),
    );
  }
  const lock = JSON.parse(files["package-lock.json"]);
  lock.packages[""].version = "1.2.2";
  files["package-lock.json"] = JSON.stringify(lock);
  t.exception(() => checkRelease(tag, read), /package-lock/);
});
