# Paron

Terminal voice and text chat over encrypted peer-to-peer connections. No account or dedicated room server required.

## Windows x64 preview

Download **paron.exe** from [GitHub Releases](https://github.com/jouni609/paron/releases) and double-click it. On first launch, Windows tar.exe extracts the runtime into `%LOCALAPPDATA%\Paron\versions`. Later launches reuse it. If tar.exe is unavailable, download **paron-0.1.0-alpha.9-win-x64.zip** and extract the whole folder.

Compare `Get-FileHash .\paron.exe` with the matching line in **SHA256SUMS.txt**. The unsigned portable preview includes Node, PortAudio, Opus WASM and the Windows native modules. It targets Windows 10 and 11 x64. Windows Terminal is recommended. You can also launch from PowerShell or CMD.

## Quick start

1. Enter a display name. Choose a microphone and playback device with the arrow keys and Enter.
2. With headphones on, press Enter on **Test audio** for a three-second local recording and playback. Press **B** to compare one recording in PCM and Opus. Press **T** to save. **Esc** skips audio setup and keeps chat available.
3. Press **F2** for a random room. Alternatively, enter a shared room name and press Enter.
4. Press **I** then **C** to copy an invite. Your friend pastes it into the lobby room field and presses Enter.
5. Press **M** when ready to speak. Every live join starts muted.

Point to a control to highlight it, then click to use it. Scroll over chat to read earlier messages and click the history heading to catch up. Click a speaker’s name to adjust their volume. **F6** toggles mouse capture for terminal text selection. Start with `paron.exe --no-mouse` to leave capture off.

Subsequent launches open the lobby. Type directly into the prompt, use the arrows and Enter to choose an action, or press Tab to edit your name. Use **F5** to change devices or enable voice after skipping setup. Use `paron.exe --no-audio` for text only and `paron.exe --demo` for an offline preview.

| Control              | Action                                                                       |
| -------------------- | ---------------------------------------------------------------------------- |
| Enter / Esc          | Compose or send / close a panel or leave a room                              |
| Ctrl+F or /find      | Search chat by message or name. Enter jumps to a result                      |
| B or click a message | Select a message with ↑/↓. Y copies it. Esc goes back                        |
| R or /reply          | Start a public @reply to the selected or latest other sender                 |
| Ctrl+S or /stash     | Set a draft aside until the next send, or restore it in an empty editor      |
| ? or /help           | Search keys and actions. Enter shows details                                 |
| Ctrl+T or /chat      | Toggle continuous typing after sending                                       |
| @ then Tab           | Insert a participant’s name in a draft                                       |
| PgUp / PgDn / End    | Read history or jump to the latest messages                                  |
| M / D / V            | Toggle mic / incoming sound / speaker levels                                 |
| / or Ctrl+K          | Search commands by name or action                                            |
| /mixer and /radar    | Adjust levels and stereo placement. Tab switches panels. F focuses a speaker |
| /ptt and /ptm        | Hold F8 to talk or temporarily mute. F9 locks PTT or toggles the mic         |
| /pttkey              | Cycle F8, F7, F11 and F12. Re-enable the desired global mode afterward       |
| /alerts              | Toggle local join and leave sounds                                           |
| /hotkeys             | Toggle global F9 mic and F10 sound controls                                  |
| /audio               | Switch devices during a call. P cycles profiles and T applies                |
| /stats and /network  | Audio and peer statistics                                                    |
| F / F4               | Save a room / open favorites in the lobby                                    |
| C / S                | Compact mode / settings                                                      |
| Ctrl+C               | Quit                                                                         |

In a connected room, click the RTT line to inspect each peer. It shows the highest available round trip and, for voice, the configured Opus bitrate and outgoing route as space permits.

## Features under review

The development branch includes commands added after the alpha.9 download.
Open the slash menu, type a command with its arguments and press Enter.
Use **?** in a room to find commands.

- [Identity and private messages](tui/README.md#identity-and-private-messages) cover opt-in keys and history, friends, private voice, DMs and message actions.
- [Hosted rooms](tui/README.md#hosted-rooms) use an online owner and optional admission approval. Start with `/host` in the lobby.
- [Files and group tools](tui/README.md#files-and-group-tools) include accepted transfers, votes, timers, speaker view and diagnostics.

## Privacy and limitations

Hyperswarm uses distributed discovery and encrypted peer connections. Each participant sends audio directly to peers. Network addresses can be visible and display names are unverified. Anyone with the same room name or invite can find the room. Prefer random rooms and share invites privately. The invite checksum detects typing errors.

Preferences and saved invites are stored in plain text under `~/.paron`. The local mic test stays in memory. The level meter and muted-input warning use local amplitude measurements. Muted audio is never sent. When enabled in a voice room, global controls check the selected hold key, F9 and F10 even with another app focused. Other applications may also respond. Network restrictions can prevent connections. After a device disconnect, Paron retries the selected pair muted. Use F5 if manual reselection is necessary.

## Pear distribution

You can also install a Windows preview from a publisher’s `pear://` link with `pear install`. See [installing and publishing through Pear](docs/pear.md) for verification, dry runs, seeding and manual updates. Room invitations still open inside Paron.

## Development

Use Node 22 or 24, npm and a native build toolchain for audio. Run `npm ci`, `npm test`, `npm run lint` and `npm run tui`. The separate `npm start` command opens the original CLI. Use `npm run demo` for an offline room.

For stereo playback in a voice room, use headphones. Run `npm run tui -- --mono` to compare. Run `npm run audio:network` for a [multi-peer listening test](docs/audio.md#multi-peer-listening-test). Select a playback device with the arrows and Enter to hear the received mix and save a WAV. Use `--receive` and `--send` to split the test across machines.

For portable builds, follow [Windows prerequisites](docs/building.md) and run `npm run build:win` or `npm run release:win`.

[Controls](tui/README.md) · [Architecture](docs/architecture.md) · [Audio](docs/audio.md) · [Troubleshooting](docs/troubleshooting.md) · [Release checklist](docs/release.md) · [Changelog](CHANGELOG.md) · [Roadmap](ROADMAP.md)

Apache-2.0. Bundled dependencies retain their respective licenses.
