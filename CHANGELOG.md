# Changelog

## Unreleased

- Ask before Q or Esc ends an active call or pauses a hosted room. Esc in the lobby clears the field and no longer quits.
- Show a live microphone meter with the voice threshold in Settings. Add alerts, continuous typing, avatars, persistent identity and local history there.
- Add lobby help with F1 or ?, a menu entry for hosted rooms, a warning for public room names and neutral status messages.
- Rename favorites with F2. Keep expiring hosted invites out of favorites.
- Fix overlapping rows in `/network` and `/stats`. Show `/speakers` down to 32 by 7 and report F6 mouse changes.
- Require an explicit peer key for ambiguous DM and file recipients. Keep unknown slash commands in the editor. Use `//` to send a literal leading slash.
- Save public history only for the periods when it is enabled. Keep private messages out of the archive.
- Protect unrelated files and active Windows builds during cache cleanup. Separate development packages from releases and verify versioned documentation before packaging a release.
- Report the CLI's actual audio and messaging capabilities so text-only users can chat without receiving audio or unsupported offers.
- Keep microphones muted and cancel unfinished transfers when private callers lose room membership. Rejoining requires a new call and transfer.
- Keep timer-driven audio on its original 20 ms clock through short stalls. Expire stale speech before enqueue and report overflows separately from expiry and delay trims.
- Number audio independently for each listener so private voice, channel changes and listening pauses do not appear as missing frames.
- Conceal lost and late voice frames with Opus and fade out interrupted speech. Voices no longer cut to silence in the middle of a word.
- Return delay that builds up after network stalls by removing single frames, in quiet spots when possible, and blend across every removed frame.
- Limit overlapping voices with a shared gain instead of flattening peaks. Ramp level changes in stereo. Rebuild the native DSP module for the same mono result.
- Encode at 48 and 96 kbps with less dependence on earlier frames for faster recovery after a gap.
- Alpha.10 adds optional persistent keys, friends and local listening preferences, private messages and calls, presence, message actions and optional public history.
- Alpha.11 adds owner-managed rooms with approval, roles, expiring invitations, moderation, voice channels and room notices. Favorite counts distinguish estimates from last observations.
- Beta.1 adds approved file transfers, link previews, highlighted code, polls, ready checks, group timers, speaker view, avatars, themes, connection diagnostics and a local call soak test.

## 0.1.0-alpha.9 · Windows preview

- Add a live mic meter, sustained muted-input warning, peer levels and a call timer. Muted audio stays local.
- Open the mixer with V or `/mixer`. Press F to focus a voice or Tab for `/radar` and adjust stereo placement.
- Save three device profiles. Retry the same pair muted after a disconnect. Bound the Windows playback queue drain when a device stops responding.
- Choose F7, F8, F11 or F12 for global push-to-talk or push-to-mute. Enable optional local join and leave sounds with `/alerts`.

- Repeat peer discovery after joining so simultaneous arrivals can exchange voice and chat with each other even when the first lookup finds only the existing participant.
- Spread incoming voices across stereo headphones in the TUI, with mono fallback and a `--mono` option.
- Select a stereo device to hear independent network senders with `npm run audio:network`. Save the received mix and per-peer counters, or use `--record-only` for silent tests.

- Browse chat with B or a click, copy a selected message with Y and start a public @reply with R.
- Set a draft aside with Ctrl+S and restore it automatically after a successful send.
- Search shortcut help with ? and open details with Enter.
- Show measured RTT, Opus bitrate and voice routes in connected rooms. Click the status line to inspect peers.

## 0.1.0-alpha.7 · Windows preview

- Add Pear preview packaging, dry-run checks and a reusable publish and seed workflow for the standalone Windows binary.
- Refresh the lobby, room, speaker highlights and prompt. Add mouse hover feedback, coalesce resize events and wait for slow terminal output.
- Find chat messages and names with Ctrl+F or `/find`. Keep typing after sending with Ctrl+T or `/chat`.
- Keep command search in place as results narrow. Support abbreviations, pasted queries, Home, End and page keys.
- Keep existing Opus streams working when the shared WASM heap grows. Report failed PortAudio writes once.
- Remove the optional Terminal-kit input adapter. Align click targets after wide characters, hide the zero count in narrow chat history and list duplicate names once in @ completion.

## 0.1.0-alpha.6 · Windows preview

- Switch Opus to restricted low delay and feed PortAudio in 10 ms playback blocks. Keep 20 ms frames on the wire and use one frame of capture scratch space.
- Negotiate encrypted voice datagrams with a timed stream fallback. Recover isolated losses from the next packet when available. This can nearly double the voice payload.
- Show the outgoing route and incoming repairs in `/network`. Set `PARON_VOICE=stream` for the previous transport.

## 0.1.0-alpha.5 · Windows preview

- Add mouse clicks for menus, device selection, speaker levels, text fields and chat controls. Scroll chat, people and lists with the wheel.
- Toggle mouse capture with F6 or start with it off using `--no-mouse`.

## 0.1.0-alpha.4 · Windows preview

- Center the lobby around a room prompt and keyboard menu. Use Ctrl+K in the lobby or room to search commands.
- Add native cursor positioning, wrapped drafts, word navigation and @ name completion. Keep chat history anchored while reading and show new message counts.
- Filter saved rooms by name and search devices by name or audio API. Improve layouts for narrow windows and 16-color terminals.

## 0.1.0-alpha.3 · Windows preview

- Pace playback from the PortAudio queue, feed silence between voices and keep queued audio through short stalls. Count batched audio toward the adaptive start target.
- Isolate PCM buffers for concurrent Opus streams. Keep the existing wire format and bitrate defaults.
- Refresh the lobby, chat, speaker list and command search. Open devices with F5. Compare a single take in PCM and Opus with B.

## 0.1.0-alpha.2 · Windows preview

- Launch directly from a single Windows executable with first-run extraction.
- Keep source files on LF in Windows checkouts so Prettier passes on clean builds. No changes to voice or chat.

## 0.1.0-alpha.1 · Windows preview

- Portable x64 launcher with a private Node runtime and prebuilt audio, DSP and global hotkey modules.
- First-run setup, local PCM or Opus test, muted joins and text-only fallback.
- Full-screen terminal UI with invite copying, favorites, compact layout, network statistics and per-peer levels.
- Timed Opus frames, adaptive playout and bounded multi-speaker mixing.
- Windows release workflow with extracted-package checks and SHA-256 manifest.
