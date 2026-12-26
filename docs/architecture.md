# Architecture

The Windows launcher locates runtime/node.exe and tui/main.js relative to itself and waits for the child process. The terminal adapter coalesces paints and writes changed lines on events. The app owns navigation. Each live session owns a room, optional audio streams and hotkey polling. Closing a session stops hotkeys, audio and discovery.

Room names map to a SHA-256 topic. Hyperswarm discovers peers through a distributed hash table and establishes encrypted streams. Protomux carries chat, presence and the fallback audio stream. Each speaker sends a copy to each connected peer. There is no central account or mixing service. The invite checksum detects typos only.

Simultaneous joiners can all discover an existing member before their own
announcements are visible to one another. After the initial lookup, Paron
refreshes discovery twice, even if a peer is already connected. It waits
500 ms and then 3 seconds, each with up to 250 ms of random jitter, measured
from completion of the previous lookup. Leaving cancels pending retries.
Hyperswarm continues its normal discovery after this initial window.
Ordinary rooms have no authoritative roster. Connected means at least one peer
is reachable, and restrictive networks can still prevent individual links.

## Hosted admission and private traffic

The optional reusable Noise key comes from a locally generated seed.
Its public value is visible across rooms when enabled. The local seed
and saved contacts are stored in plaintext under the user's profile.
Room proofs bind the topic to the encrypted connection's handshake hash
and direction. Persistent mode requires proof support at both ends.
Anonymous ordinary rooms continue to support older clients.

Hosted rooms use a distinct topic and Protomux protocol. The invite
contains the owner public key, random room salt and a random ticket.
The ticket is sent only to the matching transport key. Pending links
carry admission control. Only keys on the owner's roster become room peers.
The owner checks roles for each change. Guests accept snapshots solely
from their direct owner link. Snapshot changes propagate asynchronously.
Removal cannot recall previously delivered content. Peers can observe
network metadata and handshake names before admission.

Audio and chat remain direct. DMs address the current connection object.
Private voice switches mute and reset the encoder and datagram history.
Losing the private destination requires explicit exit before speaking
to the whole room. Voice channels filter both send and receive paths.

## Transfers

The sender reads one bounded local file and offers its label, size and
SHA-256 digest on the recipient's ordered state stream. The receiver
generates the visible approval ID and a fresh nonce on acceptance.
The first 12 KiB chunk follows acceptance. Later chunks require the exact
next offset, same nonce, transfer ID and connection. An inactivity timeout
or disconnect discards partial data. A verified file is created exclusively
under a random name. A digest checks byte integrity and does not establish
that content is safe to open. Transfer speed is limited by round trips.

## Connection quality

The v1 handshake negotiates timing per connection. Only when both clients
advertise `timing: 1` does each Opus message include an eight-byte prefix
(uint32 LE sequence number and monotonic send time in milliseconds).
Each outgoing connection has its own sequence. A frame consumes a number
only if that peer is listening and is an intended recipient on the same
voice channel. A transport stall still consumes the number. The mute
boundary uses that connection's next number. An in-flight frame received
after a channel switch updates transport timing but cannot reach playback
on the wrong channel.
Older peers continue to exchange raw Opus. A stalled transport skips new
audio for that peer until it drains. Other listeners keep receiving audio.

Peers that also advertise `datagrams: 1` probe SecretStream's encrypted
message path after a stream pong. A four-byte probe ID is acknowledged
over the ordered state channel. Each direction switches independently.
Confirmations expire after 6.5 seconds. Unmuting starts on the stream until
a fresh probe succeeds. Mute clears the previous frame and sends a sequence
boundary to reject late voice from the previous talk burst.

A voice datagram holds a uint16 LE primary length, the timed frame and
optionally the preceding timed frame. The total is capped at 1100 bytes.
Oversized primary frames use the stream. At most four datagram writes may
be outstanding per peer. The receiver uses sequence numbers to repair
a missing predecessor before decoding, rejects duplicates and ignores
repairs when estimating jitter. A burst loss can still leave sequence gaps.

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
