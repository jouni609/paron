# Windows release checklist

1. Review git status and compare with a freshly fetched origin/main. Include the TUI, native sources, tests, lockfile, docs and workflow. Exclude out, dist, local preferences and recordings.
2. Follow [building](building.md) on a clean Windows x64 runner. Run the packaged DSP parity check and simulated load below.
3. Verify SHA-256 and extract to a fresh directory on Windows 10 and 11 without development tools. Launch by double-click, CMD and PowerShell. Test first run, cancellation, saved settings, unplugged devices, F8 release, clipboard, resizing and terminal restoration. Verify a two-machine call, simultaneous speech and reconnect across separate networks.
4. Commit reviewed changes on main, push normally and wait for the Windows workflow. Confirm package.json, CHANGELOG and docs/notes.md match the intended tag.
5. Push the annotated tag once. The workflow checks the version, uploads artifacts and creates a GitHub pre-release. Verify the downloadable ZIP against the checksum attached to that same run. Rebuilds can have different hashes.

```powershell
node native/audio/dsp-check.js out/portable/paron/out/audio-dsp/paron_dsp.node
out/portable/paron/runtime/node.exe scripts/portable-call.js
out/portable/paron/runtime/node.exe scripts/stress.js out/portable/paron
$zip = Get-Item dist/paron-0.1.0-alpha.1-win-x64.zip
if ((Get-FileHash $zip).Hash -ne ((Get-Content dist/SHA256SUMS.txt) -split ' ')[0]) { throw "Hash mismatch" }
git push origin main
# After green CI and the manual checks
git tag -a v0.1.0-alpha.1 -m "Paron Windows alpha 1"
git push origin v0.1.0-alpha.1
```

The stress harness runs one synthetic encoder, one decoder per remote participant and a JS mixer at 20 ms intervals. The lobby and single-user steps exercise idle objects. Set PARON_SECONDS to increase the time per scenario. RSS includes earlier scenarios in the same process. This excludes real hardware, network traffic and the launcher. Monitor long runs separately for resource growth.
