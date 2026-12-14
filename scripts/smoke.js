const path = require("node:path");
const { execFileSync } = require("node:child_process");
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
if (require.main === module) smoke(process.argv[2] || "out/portable/paron");
module.exports = { smoke };
