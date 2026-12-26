# Windows release checklist

For the optional [Pear preview channel](pear.md), use the executable and checksum list from the same verified release. Run `npm run pear:check` before `npm run pear:publish`. The GitHub workflow does not write to Pear.

1. Review git status and compare with a freshly fetched origin/main. Include the TUI, native sources, tests, lockfile, docs and workflow. Exclude out, dist, local preferences and recordings.
2. Follow [building](building.md) on a clean Windows x64 runner. Run the packaged DSP parity check and simulated load below. Branch and PR builds write to `out/preview`.
3. Verify SHA-256 and extract to a fresh directory on Windows 10 and 11 without development tools. Launch by double-click, CMD and PowerShell. Test first run, cancellation, saved settings, unplugged devices, F8 release, clipboard, resizing and terminal restoration. Verify a two-machine call, simultaneous speech and reconnect across separate networks.
4. Choose an unused version. Update package.json, both package-lock.json versions, docs/notes.md, docs/portable.txt and the latest version heading in CHANGELOG.md. Run the preflight and release build below. Commit reviewed changes on main, push normally and wait for the Windows workflow.
5. Push the annotated tag once. The workflow checks the version, uploads artifacts and creates a GitHub pre-release. Verify both the standalone EXE and ZIP against the checksum attached to that same run. Rebuilds can have different hashes.

```powershell
node native/audio/dsp-check.js out/portable/paron/out/audio-dsp/paron_dsp.node
out/portable/paron/runtime/node.exe scripts/portable-call.js
out/portable/paron/runtime/node.exe scripts/stress.js out/portable/paron
$tag = "v$(node -p "require('./package.json').version")"
node scripts/check-release.js $tag
if ($LASTEXITCODE) { throw "Release metadata mismatch" }
npm run release:win
if ($LASTEXITCODE) { throw "Release build failed" }
foreach ($line in Get-Content dist/SHA256SUMS.txt) {
  $hash, $name = $line -split "  ", 2
  if ((Get-FileHash "dist/$name").Hash -ne $hash) { throw "Hash mismatch for $name" }
}
git push origin main
# After green CI and the manual checks
git tag -a $tag -m "Paron Windows $tag"
git push origin $tag
```

The stress harness runs one synthetic encoder, one decoder per remote participant and a JS mixer at 20 ms intervals. The lobby and single-user steps exercise idle objects. Set PARON_SECONDS to increase the time per scenario. RSS includes earlier scenarios in the same process. This excludes real hardware, network traffic and the launcher. Monitor long runs separately for resource growth.
