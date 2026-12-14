# Architecture

The Windows launcher locates runtime/node.exe and tui/main.js relative to itself and waits for the child process. The terminal adapter coalesces paints and writes changed lines on events. The app owns navigation. Each live session owns a room, optional audio streams and hotkey polling. Closing a session stops hotkeys, audio and discovery.

Room names map to a SHA-256 topic. Hyperswarm discovers peers through a distributed hash table and establishes encrypted streams. Protomux carries chat, presence and Opus. Each speaker sends a copy to each connected peer. There is no central account or mixing service. The invite checksum detects typos only.

## Connection quality

The v1 handshake negotiates timing per connection. Only when both clients
advertise `timing: 1` does each Opus message include an eight-byte prefix
(uint32 LE sequence number and monotonic send time in milliseconds).
Older peers continue to exchange raw Opus. A stalled transport skips new
audio for that peer until it drains. Other listeners keep receiving audio.

Timed peers exchange probes every three seconds. After 18 seconds without
incoming activity, Paron closes the stalled connection so Hyperswarm can
retry. The TUI retains local volume and mute for 30 seconds for a returning
peer with the same session ID. An explicit goodbye clears them immediately.
Peer discovery continues even after this window. A connection is never
guaranteed across all network configurations.

Use `/network` in the TUI for per-peer statistics and `/users` in the CLI
for round-trip times. See [the TUI guide](../tui/README.md) for measurements.

## Windows packaging decision

Bare builds the legacy CLI and requires new bindings for Node-API modules. Node SEA still needs native DLLs and addon extraction plus handling for dynamic JS and WASM assets. A bundled Node runtime preserves ordinary module resolution and runs the same code as development. A small native launcher adds a waiting process. The standalone EXE embeds the ZIP and extracts it once per archive hash into a user-local cache. Each process stages files separately before renaming a complete folder into place. The optional ZIP can run directly after manual extraction. No comparative runtime benchmarks have been made.
