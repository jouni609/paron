# Paron development options

See [Kehitysideat](docs/kehitysideat.md) for the proposed order of work from
alpha.8 through beta.1 and the acceptance checks for group calls (in Finnish).

These are candidates for future work. Keep the existing PortAudio and
JavaScript path available while evaluating each change. Preserve natural
speech without adding noise suppression, automatic gain control or EQ.

## Audio hardware

- Build the miniaudio device module with the upstream header. Compare it
  with PortAudio on the same headset, host API, bitrate and room size.
  Measure capture-to-playback delay, gaps, CPU and peak RSS. Include an
  idle room, one speaker and four overlapping voices.
- Test unplugging and reconnecting a USB interface during a call. Keep
  the room connected, never switch to a different microphone implicitly
  and show the selected device and mute state on recovery.
- Evaluate stable platform device identifiers for identically named devices.

## Voice processing and transport

- Compare the automatically selected C mono mixer and voice gate with
  `PARON_NATIVE_DSP=0` using the offline parity check and benchmark.
  Verify real calls under terminal redraw load, including the JS stereo
  mixer with the native gate. Move the playback clock off the JS event
  loop only after measuring timing and queue pressure.
- Evaluate native libopus against OpusScript at 24, 48 and 96 kbps.
  Test both encoder/decoder combinations, real speech, mute transitions,
  malformed packets and clean shutdown before replacing the WASM codec.
- Verify the 20/40/60 ms adaptive start targets on two physical machines.
  Compare the current thresholds against fixed-delay playback using the
  same recorded arrival timings. Measure hardware underruns and audible
  interruptions separately from sequence gaps and connection RTT.

## Distribution

- Prototype a Bare binding against the runtime-independent C interfaces.
  Check Windows, Linux and macOS builds, including startup with no audio
  module installed. Keep text-only use and offline demos independent.
- Compare startup, idle memory, active CPU and packaged size against the
  current release before removing a backend or shipping native binaries.

## After the Windows preview

- Verify recovery, system clipboard and global push-to-talk on clean Windows 10 and 11 hosts with different language settings. Repeat 4- and 8-person calls across real networks.
- Record cold startup, CPU and memory over longer sessions. Investigate driver stalls and reduce bundled dependencies where measured gains justify the work.
- Review runtime updates, signing, reproducible archives and native licensing before wider distribution.
