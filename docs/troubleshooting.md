# Troubleshooting

- **No window or a missing module** — close Paron, remove the affected build folder under %LOCALAPPDATA%\Paron\versions and relaunch. If Windows tar.exe is unavailable, extract the optional ZIP manually. In PowerShell run `.\paron.exe --self-test` from the folder containing the executable. The test loads the native modules, renders a screen in memory and checks Opus and mixing without opening devices.
- **Muffled or broken voice** — open F5 in the lobby, select both devices, put on headphones and press B. If the first playback is already unclear, check the selected input and output. If only the second is unclear, change the bitrate in F3 and compare again. If both are clear, check /network for jitter and sequence gaps, then Tab for audio queue drops. If quiet words disappear, try lowering the voice threshold.
- **No microphone or playback** — use F5 in the lobby. Press R to refresh. Choose distinct input and output devices with Enter. Try another host API if the device cannot open at 48 kHz. Check Windows microphone access for desktop apps. Use headphones for the local test.
- **Device unplugged** — mute, reconnect, then use /audio to reselect. If the driver still shows stale devices, restart Paron. A missing or ambiguous saved selection requires manual selection.
- **Text only** — after skipping setup, save both devices in the lobby to enable voice on the next join. Restart without --no-audio if you used that flag.
- **Waiting for peers** — compare the complete invite privately. Check UDP connectivity and the Windows firewall prompt for the bundled node.exe. Some NAT and firewall combinations prevent connection.
- **Clipped display** — resize to at least 38 by 14 for setup. Use Windows Terminal and a Unicode font. Try --truecolor or set NO_COLOR. Ctrl+C quits even in narrow windows.
- **Reset preferences** — close Paron and back up the .paron directory in your home folder before renaming it. It may contain private room codes.
