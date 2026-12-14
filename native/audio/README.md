# Paron audio prototype

The default driver is still PortAudio. The optional module uses the same
48 kHz mono signed 16-bit PCM contract. The C engine owns the device handles
and bounded single-producer/single-consumer rings. The callback never calls
Node. The prototype drains capture from JavaScript every 10 ms in 960-sample
blocks. The optional module runs mixing and voice activation in C on the
calling JS thread. JS still schedules playback and manages peer queues.
OpusScript handles Opus in WASM.
Overflow drops the arriving block. Playback underruns produce silence.

## Native processing with PortAudio

The DSP-only build has no dependency on miniaudio. Use CMake, Ninja, a
C11 compiler and the Node SDK as described below. In PowerShell, from
the repository root, build and test before opting in for this shell.

```powershell
cmake -S native/audio -B out/audio-dsp -G Ninja -DPARON_DSP_ONLY=ON -DCMAKE_BUILD_TYPE=Release "-DNODE_ROOT=$env:NODE_ROOT"
cmake --build out/audio-dsp
npm run audio:dsp-check
$env:PARON_NATIVE_DSP = "1"
npm run tui
Remove-Item Env:PARON_NATIVE_DSP
```

PortAudio uses JS processing by default. The experimental miniaudio and
synthetic backends include the same C processing code. Rebuild older
modules before using them. A single speaker at unity gain bypasses the
summation and limiter in both implementations.

The offline comparison checks the gate against JS with partial frames,
resets, threshold changes, pre-roll and hold. It compares mixed PCM for
1–10 inputs and reports median elapsed microseconds per mixer tick across
five timed rounds after warmup. This excludes network, hardware and
codec time. Timings depend on the machine and compiler settings.

## Device-free build

Use CMake, Ninja, a C11 compiler with atomics and a Node SDK matching the
target architecture. On Windows the SDK root contains include/node and
x64/node.lib for MSVC. MinGW generates an import library from node.def.
Run these commands from the repository root with NODE_ROOT set to the SDK.

```powershell
cmake -S native/audio -B out/audio-test -G Ninja -DPARON_TEST=ON "-DNODE_ROOT=$env:NODE_ROOT"
cmake --build out/audio-test
npm run audio:native-check
```

The test binary is named paron_test.node. It uses synthetic PCM and never
opens a microphone. The check covers wraparound, invalid frame lengths,
explicit close and the JS codec/mixer path. It does not test hardware timing.

## Experimental device build

Provide the official [miniaudio](https://github.com/mackron/miniaudio)
single header locally. Set MINIAUDIO_INCLUDE to its containing directory.
The build does not download dependencies or run during npm install.

```powershell
cmake -S native/audio -B out/audio -G Ninja "-DNODE_ROOT=$env:NODE_ROOT" "-DMINIAUDIO_INCLUDE=$env:MINIAUDIO_INCLUDE"
cmake --build out/audio
$env:PARON_AUDIO_BACKEND = "miniaudio"
npm run audio:mic
npm run tui
Remove-Item Env:PARON_AUDIO_BACKEND
```

PortAudio selections use ~/.paron/audio.json. The experiment keeps a
separate ~/.paron/miniaudio.json. Test both backends with the same headset
and repeat mute, disconnect, reselect and simultaneous speech checks before
considering a default change. See [development options](../../ROADMAP.md)
for native libopus and Bare integration.
