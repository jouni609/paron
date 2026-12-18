# Audio and devices

Use F5 in the lobby. Select each endpoint with Enter, arrows and Enter. Press T to save or start a local test with Enter on Test audio. M selects PCM or Opus. Press B with both devices selected to record once and play the original PCM and then the same take through Opus. Both versions use the same local output, with no voice gate or network. The three-second sample stays in memory. In a voice room, /audio switches devices and re-mutes the microphone. PortAudio is the default. When the included C mixer and gate module is present, Paron uses it automatically; set PARON_NATIVE_DSP=0 to force JavaScript or PARON_NATIVE_DSP=1 to require native DSP.

## Voice and playback

The CLI and TUI mix 48 kHz mono Opus streams on a shared 20 ms clock.
Each peer has a six-frame FIFO (120 ms of audio). PortAudio takes 10 ms blocks with one block queued and one write pending. Each 20 ms mix is split into two writes. The output device drives pacing. Silence keeps playback running between talk bursts. Other backends use an anchored timer. Short stalls leave speech queued. Oldest frames expire after 140 ms or when the queue fills.

For timed peers
the start target is 20, 40 or 60 ms per talk burst. It changes after the
queue runs dry, without stretching speech in progress. When packets arrive together, queued audio behind the first frame also counts toward the target. Actual playout
also depends on the shared mixer tick and device. With compatible peers, encrypted voice datagrams carry an extra copy of the preceding frame when it fits and is at most 60 ms old. This can nearly double the Opus payload per listener. The next packet can repair an isolated loss if it arrives in time. Consecutive losses and a missing final packet can still cause gaps. Set `PARON_VOICE=stream` before launch to compare the ordered route or reduce traffic.

Paron uses Opus restricted low delay at all three bitrates. Run `npm run audio:check` for synthetic signal alignment, gate and playback checks. Codec alignment excludes the 20 ms frame collection time, network and device buffers.

Paron uses the pinned OpusScript 0.1.1 WASM handler with its own buffers. Its binding stores each PCM byte in a 16-bit slot. The adapter reserves both bytes per slot and addresses each allocation by byte offset. All encoders and decoders share one WASM heap. Growing it detaches existing typed array views, so the adapter keeps only pointers and creates its view on each use. Recheck that interface when upgrading OpusScript.

At 100% a single decoded voice goes straight through. Overlapping voices
are summed with soft peak limiting above 30000 in signed 16-bit PCM.
Paron adds no noise suppression, EQ or automatic gain control.
Set the voice threshold to 0 for continuous transmission while unmuted.
Otherwise a gate opens at the chosen threshold and stays open while the
level exceeds 70% of it, plus ten quiet frames. Muting clears pending audio.
