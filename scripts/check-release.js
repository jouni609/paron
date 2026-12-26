"use strict";
const fs = require("node:fs");
const path = require("node:path");

function checkRelease(
  tag,
  read = (file) => fs.readFileSync(path.join(__dirname, "..", file), "utf8"),
) {
  const { version } = JSON.parse(read("package.json"));
  const lock = JSON.parse(read("package-lock.json"));
  const errors = [];
  if (!version || tag !== "v" + version) errors.push("tag " + tag);
  if (lock.version !== version || lock.packages?.[""]?.version !== version) {
    errors.push("package-lock.json");
  }
  const lines = (file) => read(file).split(/\r?\n/);
  if (lines("docs/notes.md")[0] !== "# Paron v" + version) {
    errors.push("docs/notes.md");
  }
  if (lines("docs/portable.txt")[0] !== "Paron " + version + " | Windows x64") {
    errors.push("docs/portable.txt");
  }
  const latest = lines("CHANGELOG.md").find((line) => /^## \d/.test(line));
  if (latest !== "## " + version + " · Windows preview") {
    errors.push("CHANGELOG.md");
  }
  if (errors.length) {
    throw Error("Expected Paron " + version + " in " + errors.join(", "));
  }
}

if (require.main === module) checkRelease(process.argv[2]);
module.exports = checkRelease;
