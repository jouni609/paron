# Building on Windows x64

Use a Windows x64 machine with Visual Studio C++ desktop tools including the Windows SDK, MSVC x64 redistributable files, Git and an official Node x64 ZIP containing node.exe, npm and LICENSE. The workflow pins Node 24.12.0. Use the extracted directory first on PATH. The following PowerShell commands start in the repository root.

```powershell
npm ci --include=optional --ignore-scripts --no-audit
$dir = Split-Path (Get-Command node.exe).Source
$version = node -p process.versions.node
$env:PARON_NODE_DIR = $dir
node "$dir/node_modules/npm/node_modules/node-gyp/bin/node-gyp.js" install --target=$version --devdir="$PWD/out/sdk"
$env:NODE_ROOT = "$PWD/out/sdk/$version"
npm test
npm run lint
npm run build:win
npm run smoke:win
npm run preview:win
```

The SDK needs include/node and x64/node.lib. An existing compatible SDK can be supplied through NODE_ROOT. With the default node-gyp cache the script looks under LOCALAPPDATA. Set PARON_NODE_DIR when the build host has only an MSI installation. Keep the executable and license from the same ZIP.

All Windows builds compile the C++ launcher, C11 DSP, keys and naudiodon directly with MSVC. Installation scripts are unnecessary for packaging. The build modifies a staging copy of naudiodon 2.3.6 to load the addon directly, skip its crash logger, keep diagnostics off the terminal and cap the final output chunk wait at 250 ms if a device disappears. It includes the upstream PortAudio DLL and its VC runtime dependency. Development from source with PortAudio requires a normal npm ci with working node-gyp prerequisites.

The legacy `patches/naudiodon+2.3.6.patch` only silences two diagnostics. No install hook applies it. A source build can still print errors and wait indefinitely for the final output callback. The Windows packager applies its own changes to the staging copy. Compare both builds on a physical unplug and reconnect before retiring the legacy patch.

`npm run preview:win` runs the full packaging and smoke checks in `out/preview` with a development ZIP name. Use `npm run release:win` for a [release](release.md). Only release packaging writes to `dist`, which is also the input for Pear.

The portable folder is out/portable/paron. Release rebuilds it and tests both that folder and a freshly extracted ZIP. It embeds the ZIP as a Windows resource in dist/paron.exe. The isolated executable tests cover first launch and reuse without system Node on PATH, cleanup of an unused marked build, preservation of unrelated files and refusal to overwrite an occupied build folder. Distribute dist/paron.exe or the complete ZIP. The original npm run make commands target the experimental Bare CLI, outside this release.
