# Audio and devices

Use F5 in the lobby. Select each endpoint with Enter, arrows and Enter. Press T to save or start a local test with Enter on Test audio. M selects PCM or Opus. Press B with both devices selected to record once and play the original PCM and then the same take through Opus. Both versions use the same local output, with no voice gate or network. The three-second sample stays in memory. In a voice room, /audio switches devices and re-mutes the microphone. PortAudio is the default. When the included C mixer and gate module is present, Paron uses it automatically; set PARON_NATIVE_DSP=0 to force JavaScript or PARON_NATIVE_DSP=1 to require native DSP.

## Live controls

Press V for the mixer and Tab for stereo placement. The local gain stays
between 0 and 200 percent. F reduces other voices to 30 percent of their
individual settings until focus is cleared or the selected peer leaves.
Manual stereo placement overrides the automatic seat, including for a solo
voice. A restores automatic placement. Mono output ignores placement.

The room samples the strongest RMS reading every 125 ms. Three consecutive
readings above both 350 and the selected threshold trigger the muted-input
warning for 1.5 seconds. This is a level check and can react to background
noise. Muting still discards partial frames and stops encoding. Optional
join and leave sounds are mixed directly into local playback.

Press P in the device overview to preview a profile and T to apply it.
On a stream error or four seconds of stalled PortAudio input or output,
the session mutes the mic and stops global controls. It tries the saved
pair after 1.5 seconds, then up to five more times at five-second intervals.
Each attempt requires unique input and output matches by name and host API.
Use F5 to choose devices if the driver cannot recover.

## Multi-peer listening test

Run `npm run audio:network` from a source checkout with development dependencies. It starts an isolated HyperDHT on this machine, four sender processes and one listening TUI session. Every sender has a separate peer ID, clock and 48 kbps mono Opus encoder. Each broadcasts through Paron's normal room transport every 20 ms, including during silence. The sender processes exchange only control messages and counters with their parent. All voice packets travel over network sockets.

In an interactive terminal, select a stereo playback device before the test starts. Use the arrows and Enter or click a device. Press `/` to filter by name, ID or audio API, `R` to refresh and Esc to clear the filter or cancel. The saved Paron output is preselected when it has a unique match. The choice only affects this run. The test never opens a microphone.

The listener uses the same decoder, adaptive queues and stereo mixer as the TUI. The selected PortAudio output drives playback. The same 10 ms blocks are saved to `out/network-call/received.wav` alongside `report.json`. Use a different `--out` folder for each run you want to keep. The default sources are independent bands of noise with pauses.

Use `npm run audio:network -- --list-devices` to see stereo output IDs, then pass `--device ID` to skip the picker. Use `--record-only` for timer-driven capture without PortAudio. Non-interactive runs without a device ID also record only. The test prints the selected device or the recording-only mode before starting.

```powershell
npm run audio:network -- --peers 8 --seconds 15 --out out/eight
npm run audio:network -- --peers 4 --tracks out/network-speech --seconds 30 --out out/speech
```

The second command requires your own source folder. Put individual mono speech tracks named `1.pcm` through `4.pcm` there, one per sender. Use raw 48 kHz signed 16-bit little-endian PCM with complete 1,920-byte frames. Short tracks repeat. The test accepts 2–8 senders and 1–60 seconds. Set `PARON_VOICE=stream` to test ordered transport.

### Two machines

1. On the listening machine, run `npm run audio:network -- --receive --peers 4` and choose an output. Keep the printed invite private. This mode uses normal Hyperswarm discovery.
2. On the source machine, run the printed `npm run audio:network -- --send ...` command promptly. Add `--tracks path/to/tracks --seconds 30` for speech. Only the sending machine needs the tracks. Use a fresh test room with one listener. Sender audio goes to all peers in that room.
3. Listen on the receiving machine and compare its report with the counters printed on the sending machine. To inspect `/network` and `/stats` during playback, you can also use an empty voice room in the regular TUI as the listener. Leave your microphone muted and pass its private invite to `--send` on the source machine. The regular TUI does not record.

### Reading the report

- `sent` counts attempted frames per sender. `skipped` counts local backpressure skips toward the listener. `route` is the negotiated outgoing route at the end of the run.
- `received` counts audio frames delivered to the session, including repairs. `played` counts frames consumed by the mixer. Check sequence gaps, repairs, invalid packets and queue drops independently. The final RTT and smoothed jitter are in milliseconds.
- `overlapMs` counts time with a frame from every sender in the same mix. `audibleOverlapMs` also requires each decoded input to exceed RMS 150 before panning. This level check includes loud noise and does not measure speech intelligibility.
- Loopback tests exercise the transport and scheduler on one host. Use separate machines for network conditions and actual headphones for device behavior.

## Voice and playback

The CLI and TUI mix 48 kHz mono Opus streams on a shared 20 ms clock.
The TUI requests stereo playback from PortAudio and retries in mono if opening stereo fails. Use `--mono` for a mono comparison. A single input starts centered. As more inputs arrive, the first eight get fixed left/right positions. Further inputs share the center. Pauses preserve positions. When other inputs leave, the remaining input returns to center. Microphone and network audio remain mono. The stereo mixer runs in JS and can still use the native voice gate. The CLI and miniaudio backend retain mono playback.
Each peer has an eight-frame FIFO (160 ms of audio). PortAudio takes 10 ms blocks with one block queued and one write pending. Each 20 ms mix is split into two writes. The output device drives pacing. Silence keeps playback running between talk bursts. Timer-driven backends keep their original 20 ms deadlines through short stalls and yield between writes. A callback at least 160 ms late after a pause of at least 160 ms restarts the clock. When callbacks keep running late, catch-up is limited to one FIFO. The mixer discards frames older than 180 ms and displaces the oldest frame when the queue is full.

Run `npm run test:soak -- 120 --details` to check all 12 directions of a
four-person local call for two minutes per case. Add `--reverse` to run
the delayed case first. That case removes one in every 100 received
frames per direction before decoding. The test checks the remaining
frame counts per direction and fails on unexpected losses. It reports
queue overflow, expiry and intervals above 40 ms separately. It uses
synthetic audio and timer-driven playback, excluding physical devices.
Intentional delay trims are counted separately from dropped frames.
The synthetic source uses the same bounded clock. After a suspension it
extends the run instead of generating an unbounded burst. The report shows
the total capture schedule shift in milliseconds. All planned frames are
still required and expired or displaced frames still fail the test.

Use `--transfer` to compare two local calls without injected loss. Both
render a 100 × 30 terminal view every 100 ms. One also sends a generated
4 MiB file through the normal offer, consent and acknowledgement flow.
The script verifies the saved bytes in a temporary directory. The maximum
render response measures timer lateness plus view generation. It excludes
terminal output and physical keyboard latency.

For timed peers
the start target is 20, 40 or 60 ms per talk burst. It changes after the
queue runs dry. When packets arrive together, queued audio behind the first frame also counts toward the target. Actual playout
also depends on the shared mixer tick and device. With compatible peers, encrypted voice datagrams carry an extra copy of the preceding frame when it fits and is at most 60 ms old. This can nearly double the Opus payload per listener. The next packet can repair an isolated loss if it arrives in time. Consecutive losses and a missing final packet can still cause gaps. Set `PARON_VOICE=stream` before launch to compare the ordered route or reduce traffic.

When the queue runs dry or up to three frames are lost, the Opus decoder extends the last sound for up to 60 ms and the last frame fades to silence. A late packet then continues the same burst with 20 ms more delay and raises the start target of later bursts by 20 ms, up to 80 ms in total. The extra margin is given up after ten seconds without a late packet. When the queue has stayed deeper than its target for half a second (or approaches capacity), the mixer removes one frame, waiting up to one second for a quiet one. A 5 ms blend covers each removed or displaced frame. `/stats` counts concealed frames and delay trims.

At 48 and 96 kbps the encoder expects 10 percent loss. Frames depend less on earlier ones, which costs about 1 dB of clean signal accuracy at 48 kbps in a synthetic test. At 24 kbps it expects none.

Paron uses Opus restricted low delay at all three bitrates. Run `npm run audio:check` for synthetic signal alignment, gate and playback checks. Codec alignment excludes the 20 ms frame collection time, network and device buffers.

Paron uses the pinned OpusScript 0.1.1 WASM handler with its own buffers. Its binding stores each PCM byte in a 16-bit slot. The adapter reserves both bytes per slot and addresses each allocation by byte offset. All encoders and decoders share one WASM heap. Growing it detaches existing typed array views, so the adapter keeps only pointers and creates its view on each use. Recheck that interface when upgrading OpusScript.

In mono at 100% a single decoded voice goes straight through. Overlapping voices
are summed. Above 30000 in signed 16-bit PCM a peak limiter turns down the
whole mix, both stereo channels alike, and recovers with a time constant of
about 125 ms. It never raises a level or balances voices against each other.
Paron adds no noise suppression, EQ or automatic gain control.
Set the voice threshold to 0 for continuous transmission while unmuted.
Otherwise a gate opens at the chosen threshold and stays open while the
level exceeds 70% of it, plus ten quiet frames. Muting clears pending audio.
