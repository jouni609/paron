# Paron TUI

Use Node 22 in an interactive terminal. The TUI has its own entry point so
the original CLI and its packaging path keep working independently.
Install the root project dependencies for live calls. The demo can run with
Node alone.

## Mouse

Hovering over a clickable action highlights it in color terminals that report motion. Keyboard focus and text cursors stay in place. Mouse input starts enabled in terminals that report mouse events, including Windows Terminal. Press **F6** to return the mouse to the terminal for text selection and copying. Press it again to resume. Use `--no-mouse` to start with capture off. Keyboard controls remain available.

- Click a lobby action, favorite, command, device or name suggestion to select it. Click inside the input field to position the cursor.
- Click Mic or Sound to toggle it, including while composing. Click another participant to open their local volume control, then click the level bar. The left end mutes, the midpoint is 100% and the right end is 200%.
- Roll the wheel over chat to scroll up to three lines at a time. Click the history heading to return to the newest messages. Scrolling over a long participant list moves that list independently.
- Click a message to select it, then use the wheel to select another message. Click **R Reply** to start a public reply or **Y Copy** to copy just the message text.
- Click the arrows in Settings to adjust a value. Click the invite link to copy it. Use the footer actions to send a message, close a panel or leave a room.

## Lobby

Type a room name or paste a link into the bottom prompt and press Enter. Press Tab to edit your name. Up and Down select a menu action, Enter runs it and Esc returns to the prompt. Your text survives menu navigation. Esc in the room field clears it. Ctrl+C quits. A plain room name shows a reminder that anyone who knows it can join. Press F1, or ? in an empty room field, for lobby help. Ctrl+K opens command search from either field. An initial slash also opens it from the room prompt. Type two slashes to start a room name with a literal slash.

## Profile, favorites and invites

A successful live join saves the display name for next time. The local
profile ID in Settings stays on this machine. Transport keys are fresh by
default. Press F or use /favorite to save or remove the current room.
F4 in the lobby opens up to 32 favorites. Type to filter by name. Esc clears the filter first. Select with Up/Down, Enter to
join, F2 to rename or Delete to remove. A star in the title marks a saved room.
Only explicitly saved rooms are retained. The local preferences file
contains their full invite codes in plain text. Keep it private.
A hosted room cannot be saved because its invites expire.

I shows both the legacy code and a checksummed paron://join/ invite.
Press C there to copy the invite with clip.exe, pbcopy or wl-copy.
Paste the complete invite into the room field or pass it to --join.
The checksum catches typos. It does not authenticate the sender.
No URL handler is installed.

C or /compact hides chat. Enter brings the composer back temporarily.
Small terminals automatically show the compact room or `/speakers` down to 32 by 7.
Resize to at least 38 by 13 for full controls.

## Identity and private messages

Type commands with their arguments in the slash menu or use Ctrl+K. Keep
private messages in that menu. Ordinary chat is public even in a voice call.
Use a unique single-word name or `#` followed by the full key from `/who`.
If both Anna and Anna Maija are in the room, `/dm Anna Maija hi` is
ambiguous. Use the full key for `/dm` or `/send` in that case.
Pasting a private command into chat requires a second Enter to confirm.
Esc returns it to the editor. An unknown slash command stays in the editor.
Use `//` only when you want to send a literal leading slash to everyone.

- In the lobby `/identity on` reuses a local key for future joins. This
  makes sessions linkable across rooms. `/identity off` resumes fresh keys
  without deleting the seed. Protect the plaintext `~/.paron/contacts.json`.
- Compare the full public key through another trusted channel before using
  `/friend Aino KEY`. Friends keep local volume and stereo placement.
  `/friends` lists contacts and `/unfriend KEY` removes one. Online status
  only reflects the current room. Use `/away` and `/back` for presence.
- `/dm Aino text` addresses one connection. `/whisper Aino` directs outgoing
  voice only. `/call Aino` requests two-way private voice. Use `/answer Aino`
  within 30 seconds. Press M to speak after switching. `/hangup` returns to
  room audio muted. Other participants can still see mic state.
- Select a public message with B, press Q to quote or + to react. Try
  `/react ok`, `/quote`, `/edit corrected text`, `/delete` and `/mentions`.
  Edit and delete affect your latest live public message on compatible
  connected clients. Others may retain copies. Typing appears while composing.
- `/history on` stores up to 100 public messages per room locally in plaintext.
  `/history off` saves pending public messages and stops saving and loading.
  Messages and edits made while history is off stay out of the archive
  when you turn it on again. Previously saved files remain in
  `~/.paron/history`. DMs are excluded. Both history and identity default off.

## Hosted rooms

Use **Host moderated room** or `/host` in the lobby to start a new moderated room. F2 and ordinary
invites still open unmanaged rooms. Share the I panel link privately.
The first hosted invite lasts one hour. `/ticket 15` creates another
valid for 15 minutes (1–1440). Up to 64 tickets coexist. Expiration
prevents new admission and does not evict connected members.

- `/room` lists roles, voice channels, topic and pin. `/channel games/red`
  selects a voice channel with up to three path components. Members can
  join any channel. Switching starts muted. Text remains room-wide.
- The owner uses `/admin name`, `/demote name` and `/unban #key`. Moderators
  use `/lock`, `/unlock`, `/requests`, `/approve name`, `/deny name`, `/kick name`,
  `/ban name`, `/topic text`, `/welcome text` and `/pin text`. A kick requires
  approval on rejoining with the same key. A ban blocks that key. Users
  can change keys. Lock and verify requests for a restricted group.
- The owner is the online authority for at most 32 members. Guests pause
  room traffic on losing their owner link. Starting a new hosted room creates
  new invitations and permissions. Roles and bans are held in memory.
- F4 shows last observed counts. `/counts` explicitly queries favorite topics
  without announcing or joining. Estimates count advertised keys, possibly
  stale or awaiting approval. The lookup discloses interest in those topics.

## Files and group tools

- Type `/send Aino C:\Users\Me\Desktop\notes.txt` in the command menu.
  Supply a regular file of 1 byte to 4 MiB. A filename, size and digest go
  to the chosen peer. They enter `/accept ID` or `/decline ID` within 60 seconds.
  Only acceptance starts sending content. Each connection supports one
  pending incoming offer. A session supports one active transfer per direction.
  The receiver checks the digest and saves a random `.download` filename
  under `~/.paron/downloads`. Review the source and contents before use.
  Files never open automatically.
- Select a chat message with **B**. Press **O** to preview its first HTTPS
  link. Press **O** again within ten seconds to open it in your default browser.
  Sending `/code js const answer = 42` highlights a short snippet.
- Try `/poll Another round?`, `/ready`, `/vote yes`, `/vote no`, `/results`
  and `/timer 5m`. One poll and one timer are active at a time. Votes are
  visible to connected peers. Timers start on receipt. Late arrivals do
  not receive earlier activity.
- Use `/speakers` for a speaker-first panel with level meters and mic
  controls. Esc goes back. `/avatars` toggles symbols derived from public
  keys. Symbols can repeat. Verify identities with the full key. Choose
  Aurora or Ember in Settings.
- `/doctor` summarizes local audio state and connected peers. A hosted
  room reports how many roster links are missing. `/network` shows up to
  24 RTT and jitter samples on taller terminals. Compatible clients skip
  voice delivery to text-only peers, marked **text** in the list.

## Windows hotkeys

The optional Node-API module checks only the chosen hold key, F9 and F10 while enabled
in a live voice room. They act globally even with another app focused.
The keys are not reserved and other programs can react to them too.
Use /hotkeys to enable F9 microphone toggle and F10 sound toggle.
Use /pttkey to cycle F8 (default), F7, F11 and F12. Changing the key stops active global controls.
Use /ptt to start muted, hold the key to talk, and release to mute. F9 or M
locks or unlocks PTT. Release and press the key again after unlocking.
Use /ptm to temporarily mute an open mic while holding the same key. M or F9
while held cancels automatic reopening. A previously muted mic stays muted.
PTT bypasses the voice threshold. Leaving PTT restores the threshold
and mutes the mic. /hotkeys disables any active global controls. Leaving
the room or switching devices disables the controls.

Build from the project root using CMake, Ninja, a Windows compiler
and the Node SDK as described in [native audio](../native/audio/README.md).

```powershell
cmake -S native/keys -B out/keys -G Ninja -DCMAKE_BUILD_TYPE=Release "-DNODE_ROOT=$env:NODE_ROOT"
cmake --build out/keys
```

## In a room

| Key         | Action                                                             |
| ----------- | ------------------------------------------------------------------ |
| Enter       | Compose, then send. Space also opens chat                          |
| Esc         | Hold a draft, close a panel or leave. Asks first during a call     |
| M           | Toggle local microphone                                            |
| D           | Silence incoming sound while keeping the microphone state          |
| I           | Reveal the invite for manual copying                               |
| S           | Open settings. Select with Up/Down, adjust with Left/Right         |
| Up / Down   | Scroll participants                                                |
| B           | Browse messages with Up/Down. Esc returns, End jumps to the latest |
| R / Y       | Reply to the selected sender / copy the selected message           |
| Ctrl+S      | Set a draft aside or restore it in an empty editor                 |
| PgUp / PgDn | Scroll messages. End jumps to the latest                           |
| P           | Cycle between two speakers and silence in the demo                 |
| ?           | Search shortcuts and expand details with Enter                     |
| Q           | Exit after a second Q or Y. Esc stays                              |
| Ctrl+C      | Exit from any view                                                 |

Press `/` in the room or in an empty composer to filter commands by name or description. Typing `mic` finds the microphone toggle. Try
`/mu`, Tab and Enter. Up and Down change the selection. Ctrl+K opens the
same menu while writing and restores the cursor after the action. Use
`//` to begin a message with a literal slash.

Ctrl+K accepts abbreviations such as `stng` for Settings when there is no direct match. You can paste a search term. Home and End select the first and last results. PgUp and PgDn move one page.

Press **B** or run **/messages** to select a message. Up and Down skip room notices. Home selects the oldest message. PgUp and PgDn read a long selection. **Y** copies the selected text. **R** or Enter starts a reply to the selected person. From the room, **R** or **/reply** addresses the last person other than you who sent a message. A reply is ordinary chat text starting with @name. Everyone in the room can read it.

**Ctrl+S** or **/stash** sets one draft aside in memory. Starting a reply with a draft does this automatically. Send a quick message to restore the draft and cursor. If you change your mind, clear the editor with Ctrl+U and press Ctrl+S or click **Draft saved**. A failed send keeps both texts. Leaving clears both.

Press **?** in the room or run **/help** to search shortcut keys, actions and descriptions. Use the arrows or wheel to select a match. Enter or a click opens its explanation. Esc folds the explanation, clears a filter, then returns to the previous view.

Press **Ctrl+F** or run **/find** to search the current room’s in-memory history by message or name. The newest match appears first. Up moves to older matches and Down to newer ones. The mouse wheel also moves between results. Enter jumps to a match. Esc restores your previous reading position. Both preserve your draft.

Press **Ctrl+T** or use **/chat** to keep the composer open after sending. Press it again to switch back. Esc holds your draft and returns to room shortcuts. This choice lasts until you leave. **Keep typing after send** in Settings sets the default for every room. PgUp and PgDn also scroll while composing.

Type @ in a draft to find a participant, then use Up/Down and Tab to insert their name as plain text. Esc dismisses suggestions. The composer wraps up to four visible lines. Ctrl+Left and Ctrl+Right move by word where supported.

When you scroll up, incoming messages leave your reading position in place while the history header counts new messages. Press End to catch up.

Esc holds a draft. Enter resumes it. In the composer, Up recalls the previous
message and Down returns to newer messages and the original draft. The last
32 sent entries stay in memory until you leave. Ctrl+W removes the previous
word, Ctrl+U clears the field and Ctrl+A / Ctrl+E move to either end.

In a terminal supporting bracketed paste, pasting in
the room opens a draft. Line breaks become spaces. Enter sends the message.

Use Left, Right, Home and End inside fields. Backspace and Delete remove
the previous and next character respectively.

While waiting for peers, Enter keeps your draft open. Press Enter again
after a peer connects to send it. Leaving the room clears its history, invite
and draft. The display name stays in the lobby.

The microphone starts muted on each live join. When the last peer leaves,
encoding pauses. If you leave the mic on, encoding resumes automatically
when someone connects. Muting discards any partial microphone frame.

Live settings are written to `~/.paron/tui.json` when closing settings.
Settings cover the theme, voice threshold, outgoing Opus bitrate, join and leave alerts,
continuous typing, avatars, persistent identity, local history and audio devices.
An identity change applies from the next join. The demo keeps changes in memory.
With live audio, the meter under **Voice threshold** shows your microphone even while
muted. Raise the threshold until background noise stays below the ┃ mark and speech passes it.
Use **S** to select 24, 48 (default) or 96 kbps. All use 20 ms frames.
Press **V** or choose **/mixer** or **/volume** for local listening levels. Select a
person with Up/Down, then adjust with Left/Right from 0% (muted) to 200%.
Levels reset on normal departure. After a sudden disconnect they are held
for 30 seconds for the same peer ID. **D** clears pending mixer frames.
**F** focuses the selected speaker by multiplying everyone else's volume by 0.3.
Press **F** on the focused name again to restore the mix. **Tab** toggles
between levels and **/radar**. Adjust stereo placement with the arrows
or click the bar. **A** restores automatic placement. Mono output ignores placement.

The room clock runs while at least one peer is connected. The meters show
input level before the voice gate and decoded levels before volume controls.
Sustained input while muted can trigger a local warning, including from
background noise. No muted frames are encoded. Hold modes suppress warnings.
**/alerts** toggles short local join and leave sounds, off by default.

A threshold of zero transmits continuously when unmuted. The talk label
indicates recent audio packets, including silence in continuous mode.

## Boundaries

- **main.js** owns flags, preferences, alternate screen and cleanup. It combines
  events in the same event-loop turn into one paint. A live session checks
  for changes to levels and duration every 125 ms.
- **terminal.js** translates Node key events into common actions.
  **settings.js** holds the settings panel and **mini.js** the small window.
  **mouse.js** associates clicks and wheel events with visible cells in the last displayed frame.
  The ANSI writer compares complete rows and emits changed rows in one write. Pointer movement reuses the rendered frame. If terminal writes back up, only the latest state is drawn after the stream drains.
- **app.js** routes input by view. Chat consumes printable shortcuts as text.
- **session.js** adapts the existing room and audio events. Live sessions load
  those modules on demand. A speaker stays highlighted until 550 ms after
  the last packet. The demo uses manual changes and no background timers.
- **view.js** renders the lobby, prompts and panels. **room-view.js** handles chat and speakers.
  **screen.js** handles cell widths, cursor placement and RGB, 256-color, 16-color or plain output.
  Use `--truecolor` for terminals with incomplete detection. `NO_COLOR` wins.
  The minimum is 38 columns by 13 rows. At 75 columns the people and chat
  lists sit side by side. The session keeps 160 entries and the view caches
  their wrapped rows for the current width and theme.

## Verification and limits

Run `npm test` from the root. The suite includes an isolated two-peer DHT
test. For manual checks, open the demo, switch themes, resize while typing,
then quit and verify the original terminal contents and cursor return.
For voice checks, use headphones on two hosts,
join by invite, then unmute one microphone at a time and verify D and M
independently. Test simultaneous speech before relying on group calls.

The live path uses the [shared audio mixer](../docs/audio.md).
PortAudio plays incoming speakers in stereo when supported. Launch with `--mono` for centered playback. The microphone and transmitted Opus frames stay mono.
In the lobby press **F5** or **F3** then **A** to select devices and test playback.
Inside a device list, press **/** to search by name or host API, Enter to select a result or Esc to clear the filter.
Press **M** for raw PCM or Opus, **Enter** on Test audio to record three seconds,
and **T** to save. Press **B** to record once and hear PCM followed by Opus. The level meter shows microphone activity while recording. The standalone `npm run audio:mic` uses the same panel.

In a live audio room use **F5**, **/audio** or **S** then **A**. Select the input and
output and apply with **T**. The room stays connected. The two streams
restart muted and Paron attempts to restore the previous pair on failure.
Press **M** in the room to unmute. The local recording test is limited to
the lobby and standalone tool. Demo and text-only sessions do not open devices.
Press **P** on the device overview to preview one of three profiles. **T**
saves the selected pair and makes it the default. After a device error
Paron retries a saved pair muted when both names and host APIs match uniquely.
Use **F5** for manual selection if the devices do not return.

The connection line shows RTT for one peer or the maximum measured RTT across peers. Missing measurements are skipped, with `--` when none are available. Voice sessions also show the configured outgoing Opus bitrate and, when space permits, the voice route. **Mixed routes** means some peers use datagrams and others use streams. The demo has no network measurements.

Click the RTT line or use **/network** in a live room, including text-only mode. Up and Down
select a peer. Tab switches between network and audio statistics when
audio is available. Esc returns to the previous view, preserving your draft.

| Metric         | Meaning                                                            |
| -------------- | ------------------------------------------------------------------ |
| Round trip     | Time between sending a probe and receiving its reply               |
| Arrival jitter | Smoothed absolute difference between receive and send intervals    |
| Buffer target  | Desired delay for the next burst after an empty queue              |
| Sequence gaps  | Missing sequence numbers after repair, including remote send skips |
| Send skips     | Local audio frames skipped for this congested connection           |
| Voice out      | Current outgoing route, Datagram or Stream                         |
| Repaired in    | Incoming frames restored from a later packet                       |

These are per-connection measurements. Missing values appear as `--`.
Updated senders number frames separately for each listener. Private audio
sent to someone else, time in another channel and pauses in listening no
longer increase your gap count. Older senders may still count those frames.
Sequence gaps alone cannot establish packet loss. RTT does not include
microphone capture, codec, mixing or speaker delay.

Use **/stats** in an active audio room to see the device backend and mixer
implementation. The queue numbers show the longest current per-peer PCM
queue and the largest one observed since audio startup, in milliseconds.
They exclude device and network delay. Queue drops count stale or displaced
frames. Concealed counts frames filled in for lost or late audio, including
the short fade after each burst. Delay trims count frames removed to shorten
the queue. Output skips count reported playback ring overflows. PortAudio does not expose hardware underrun counts here. The panel updates on UI events and resets when audio
restarts. It does not poll the device or measure end-to-end latency.
The TUI is currently a Node entry point. Bare standalone builds
still target the original CLI.
