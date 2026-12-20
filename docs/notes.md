# Paron v0.1.0-alpha.9

**Windows x64** — Download **paron.exe** and double-click it. No installer or separate runtime needed. The first launch extracts the included files to %LOCALAPPDATA%\Paron\versions using Windows tar.exe. Later launches reuse them. This preview is unsigned. The ZIP is an optional alternative.

## What changed

- Group calls repeat discovery after joining to find peers who arrived together.
- Stereo playback separates speakers. Press **V** for the mixer, **F** to focus one voice and **Tab** to move speakers left or right. Use **A** to reset placement. Start with `--mono` for centered sound.
- See microphone and speaker levels and elapsed call time. Sustained input while muted triggers a local warning. Muted audio is never sent.
- Open **F5** and press **P** to cycle three device profiles. **T** saves and applies. Paron retries a disconnected pair muted when both endpoints can be identified.
- Use `/pttkey` to cycle F8, F7, F11 and F12. Enable global hold-to-talk with `/ptt` or hold-to-mute with `/ptm`. Other applications may also respond. Use `/alerts` for optional join and leave sounds.
- Press **B** to browse chat, **R** to reply, **Y** to copy, **Ctrl+S** to stash a draft and **?** to search shortcuts.

Voice uses low-delay Opus and supports encrypted datagrams with compatible peers. Use /network to inspect the route and repairs.

Use headphones. Voice starts muted. Keep invites private. Peers can learn network addresses.
Some networks prevent connections. Connected indicates at least one peer. Use F5 if automatic recovery fails. Group tests used a local network and synthetic audio. Physical hotplug and calls across independent networks still need testing.
Check SHA256SUMS.txt before launching. Report issues without room codes or personal data.
