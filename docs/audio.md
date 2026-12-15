# Audio and devices

Use F3 then A in the lobby. Select each endpoint with Enter, arrows and Enter. Press T to save or start a local test with Enter on Test audio. M selects PCM or Opus. The three-second sample stays in memory. In a voice room, /audio switches devices and re-mutes the microphone. PortAudio is the default. When the included C mixer and gate module is present, Paron uses it automatically; set PARON_NATIVE_DSP=0 to force JavaScript or PARON_NATIVE_DSP=1 to require native DSP.

## Voice and playback

The CLI and TUI mix 48 kHz mono Opus streams on a shared 20 ms clock.
Each peer has a six-frame FIFO (120 ms of audio). The mixer drops stale
frames and skips output while the device is backpressured. For timed peers
the start target is 20, 40 or 60 ms per talk burst. It changes after the
queue runs dry, without stretching speech in progress. Actual playout
also depends on the shared mixer tick and device. Missing speech is not
reconstructed.

At 100% a single decoded voice goes straight through. Overlapping voices
are summed with soft peak limiting above 30000 in signed 16-bit PCM.
Paron adds no noise suppression, EQ or automatic gain control.
Set the voice threshold to 0 for continuous transmission while unmuted.
Otherwise a gate opens at the chosen threshold and stays open while the
level exceeds 70% of it, plus ten quiet frames. Muting clears pending audio.
