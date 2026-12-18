# Publish the Windows preview through Pear

Paron ships its existing standalone Windows x64 executable as a Pear CLI binary. The installed program includes Node, PortAudio, Opus, native modules and the terminal UI. Recipients need Windows 10 or 11 x64 and a [Pear v3 installer](https://docs.pears.com/pear/getting-started/). Paron runs independently after installation.

## Install from a publisher

Use the publisher's actual `pear://` link in PowerShell. A `paron://join/` link is a private room invitation and belongs in the Paron lobby.

```powershell
$link = Read-Host "Paste the publisher's pear:// link"
pear install $link
$exe = Join-Path $env:LOCALAPPDATA 'Programs\paron\paron.exe'
Get-FileHash $exe -Algorithm SHA256
```

Compare the hash against the one the publisher supplied for this version before launching. The preview is unsigned. Run `& $exe --self-test` to check the installation without starting a call, then `& $exe` to open the lobby. If Pear is installed outside PATH, replace `pear` with `& "$env:LOCALAPPDATA\Programs\pear\pear.exe"`.

Updates are manual. Close Paron, install the new release into a fresh directory with `pear install $link --to .\paron-next`, verify the file, then launch `.\paron-next\paron.exe`. The app uses the same local preferences.

## Publish from this checkout

Use Node 22 or 24 and the [Pear v3 CLI](https://docs.pears.com/pear/reference/pear/cli/). The scripts use `PEAR_CLI` if set to an executable path, then the standard Windows installation, then `pear` on PATH. The workflow below was tested with Pear 3.8.1.

1. Produce a [Windows release](building.md) with `npm run release:win`, or copy the matching `paron.exe` and `SHA256SUMS.txt` from the same trusted release into `dist/`. Check the package version first. The publisher sends the built artifact, so rebuild after source changes.
2. Run `npm run pear:init` **once for a new preview channel**. This creates a link with `pear touch` and saves the public address in `.pear/preview.link`. Repeating the command prints the same address. To reuse an existing project, restore that file and the original Pear writer profile. The link alone gives no write access. Back up Pear's writer data privately.
3. Run `npm run pear:check`. Review the version, SHA-256, channel and dry-run changes. A first publish should add exactly `/package.json` and `/by-arch/win32-x64/app/paron.exe`. Later releases may change fewer files. The check never stages or seeds a release.
4. When ready to share the preview, run `npm run pear:publish`. This repeats the check, writes the release to the channel and starts a foreground seeder. Share the printed install command and SHA-256 through a trusted channel. Anyone with the link may obtain and redistribute the build.
5. Keep a seeder online. Ctrl+C stops this one. Run `npm run pear:seed` to start it again without writing another release. On another host with Pear, run `pear seed` with the same public link while the first seed is online. Confirm the second host has synced before taking the first offline. Stopping your seed cannot recall copies already downloaded.

For subsequent previews, keep the same channel, build the new executable, run the check and publish again. This is a single-writer preview flow. For production releases requiring multiple approvers, see [Pear provisioning and multisig](https://docs.pears.com/pear/reference/pear/cli/).

## What gets shared

`npm run pear:build` prepares a dedicated directory under `out/pear/` using `pear build`. The manifest declares a Windows binary named `paron`. The publisher verifies the executable digest, checks the release version in the checksum list and validates the complete directory before staging. The root development manifest, source checkout, past ZIPs, other files in `dist/`, local preferences and publishing state are excluded.

If the payload check reports a changed or unexpected file, inspect the printed directory under `out/pear/` and move that specific generated folder aside before rebuilding. Never stage the repository root or the whole `dist/` directory.
