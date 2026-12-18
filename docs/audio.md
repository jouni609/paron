# Audio and devices

Use F5 in the lobby. Select each endpoint with Enter, arrows and Enter. Press T to save or start a local test with Enter on Test audio. M selects PCM or Opus. Press B with both devices selected to record once and play the original PCM and then the same take through Opus. Both versions use the same local output, with no voice gate or network. The three-second sample stays in memory. In a voice room, /audio switches devices and re-mutes the microphone. PortAudio is the default. When the included C mixer and gate module is present, Paron uses it automatically; set PARON_NATIVE_DSP=0 to force JavaScript or PARON_NATIVE_DSP=1 to require native DSP.

## Voice and playback

The CLI and TUI mix 48 kHz mono Opus streams on a shared 20 ms clock.
Each peer has a six-frame FIFO (120 ms of audio). PortAudio accepts one queued frame and one pending write. Each completed write requests the next mix. Silence keeps playback running between talk bursts. Other backends use an anchored timer. Short stalls leave speech queued. Oldest frames expire after 140 ms or when the queue fills.

For timed peers
the start target is 20, 40 or 60 ms per talk burst. It changes after the
queue runs dry, without stretching speech in progress. When packets arrive together, queued audio behind the first frame also counts toward the target. Actual playout
also depends on the shared mixer tick and device. Missing speech is not
reconstructed.

Paron uses the pinned OpusScript 0.1.1 WASM handler with its own buffers. Its binding stores each PCM byte in a 16-bit slot. The adapter reserves both bytes per slot and addresses each allocation by byte offset. Recheck that interface when upgrading OpusScript.

At 100% a single decoded voice goes straight through. Overlapping voices
are summed with soft peak limiting above 30000 in signed 16-bit PCM.
Paron adds no noise suppression, EQ or automatic gain control.
Set the voice threshold to 0 for continuous transmission while unmuted.
Otherwise a gate opens at the chosen threshold and stays open while the
level exceeds 70% of it, plus ten quiet frames. Muting clears pending audio.
