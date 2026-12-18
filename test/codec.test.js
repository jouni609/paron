"use strict";

const { test } = require("brittle");
const OpusCodec = require("../lib/codec.js");

test("eight independent streams preserve PCM and packet storage across codec calls", (t) => {
  const streams = Array.from({ length: 8 }, () => new OpusCodec());
  const decoders = streams.map(() => OpusCodec.createDecoder());
  try {
    const pcm = Buffer.alloc(1920, 57);
    for (let i = 0; i < 5; i++) {
      const packets = streams.map((c) => c.encodeChunks(pcm)[0].buffer);
      t.ok(packets.every((p) => p.equals(packets[0])));
      const frames = decoders.map((d, i) => d.decode(packets[i]));
      t.ok(frames.every((f) => f.length === 1920 && f.equals(frames[0])));
    }
    t.is(decoders[0].decode(Buffer.alloc(1276)), null);
    t.is(decoders[0].decode(Buffer.alloc(0)), null);
  } finally {
    streams.forEach((c) => c.destroy());
    decoders.forEach((d) => d.destroy());
  }
});

test("OpusCodec encodes and decodes 48kHz audio frames", (t) => {
  const codec = new OpusCodec({ sampleRate: 48000, channels: 1 });
  const decoder = OpusCodec.createDecoder({ sampleRate: 48000, channels: 1 });

  t.is(codec.frameSize, 960, "Frame size is 960 samples (20ms @ 48kHz)");
  t.is(codec.frameBytes, 1920, "Frame bytes is 1920 bytes");

  // Generate synthetic sine wave PCM frame (960 samples of 16-bit audio)
  const pcmIn = Buffer.alloc(1920);
  for (let i = 0; i < 960; i++) {
    const val = Math.round(Math.sin((i / 960) * Math.PI * 2 * 440) * 10000);
    pcmIn.writeInt16LE(val, i * 2);
  }

  const frames = codec.encodeChunks(pcmIn, 0);
  t.is(frames.length, 1, "Extracted exactly 1 Opus frame from 1920 bytes");
  t.ok(frames[0].buffer && frames[0].buffer.length > 0, "Opus frame generated");
  t.ok(
    frames[0].buffer.length < pcmIn.length,
    "Compressed significantly (Opus < PCM)",
  );

  const decoded = decoder.decode(frames[0].buffer);
  t.ok(decoded, "Decoded frame exists");
  t.is(decoded.length, 1920, "Decoded frame is exactly 1920 bytes");

  codec.destroy();
  decoder.destroy();
});

test("OpusCodec calculateRMS returns correct energy level", (t) => {
  const silence = Buffer.alloc(1920);
  t.is(OpusCodec.calculateRMS(silence), 0, "Silence has 0 RMS");

  const loud = Buffer.alloc(1920);
  for (let i = 0; i < loud.length; i += 2) {
    loud.writeInt16LE(1000, i);
  }
  const rms = OpusCodec.calculateRMS(loud);
  t.is(Math.round(rms), 1000, "Constant 1000 amplitude has ~1000 RMS");

  // Unaligned (odd byteOffset) and odd-length buffers match aligned RMS safely
  const raw = Buffer.alloc(1922);
  const unaligned = raw.subarray(1, 1921);
  loud.copy(unaligned);
  t.is(OpusCodec.calculateRMS(unaligned), rms, "Unaligned buffer matches RMS");
  const oddLen = Buffer.alloc(5);
  oddLen.writeInt16LE(1000, 0);
  oddLen.writeInt16LE(1000, 2);
  t.is(Math.round(OpusCodec.calculateRMS(oddLen)), 1000, "Odd length safe");
});

test("partial and oversized capture chunks produce identical Opus without retaining the source", (t) => {
  const raw = Buffer.alloc(1920 * 48);
  for (let i = 0; i < raw.length; i++) raw[i] = i % 251;
  const a = new OpusCodec();
  const b = new OpusCodec();
  try {
    const expected = a.encodeChunks(raw);
    const packets = [];
    let offset = 0;
    for (const size of [1, 9, 1910, 1920, 960, 1920, 67001, raw.length]) {
      const chunk = Buffer.from(raw.subarray(offset, offset + size));
      packets.push(...b.encodeChunks(chunk));
      chunk.fill(0);
      offset += size;
    }
    t.alike(packets, expected);
    t.is(b._pcmBuffer.length, b.frameBytes);
  } finally {
    a.destroy();
    b.destroy();
  }
});

// Load the adapter with its own WASM module and expose that module's heap.
function isolated() {
  const wasmPath =
    require.resolve("opusscript/build/opusscript_native_wasm.js");
  const opusPath = require.resolve("../lib/opus.js");
  const create = require(wasmPath);
  const previous = require.cache[opusPath];
  const result = {};
  require.cache[wasmPath].exports = () => (result.wasm = create());
  delete require.cache[opusPath];
  try {
    result.Opus = require(opusPath);
  } finally {
    // The adapter holds its own reference to the wrapped factory.
    require.cache[wasmPath].exports = create;
    if (previous) require.cache[opusPath] = previous;
    else delete require.cache[opusPath];
  }
  return result;
}

test("existing Opus streams keep their state and output when the WASM heap grows", (t) => {
  const grown = isolated();
  const steady = isolated();
  const streams = [grown, steady].map(({ Opus }) => ({
    encoder: new Opus(48000, 1),
    decoder: new Opus(48000, 1),
  }));
  const step = (frame) => {
    const pcm = Buffer.alloc(1920);
    for (let i = 0; i < 960; i++) {
      pcm.writeInt16LE(
        Math.round(Math.sin((i + frame * 960) / 17) * 9000),
        i * 2,
      );
    }
    const [a, b] = streams.map(({ encoder, decoder }) => {
      const packet = encoder.encode(pcm);
      return { packet, pcm: decoder.decode(packet) };
    });
    t.alike(a.packet, b.packet);
    t.alike(a.pcm, b.pcm);
    t.is(a.pcm.length, 1920);
    t.ok(a.pcm.some((byte) => byte));
  };
  for (let i = 0; i < 3; i++) step(i);
  const before = grown.wasm.HEAPU8.buffer;
  const ptr = grown.wasm._malloc(before.byteLength);
  t.ok(ptr);
  grown.wasm._free(ptr);
  t.is(before.byteLength, 0, "the old heap is detached");
  for (let i = 3; i < 6; i++) step(i);
  for (const { encoder, decoder } of streams) {
    encoder.destroy();
    decoder.destroy();
  }
});

test("a destroyed Opus stream ignores further calls", (t) => {
  const codec = OpusCodec.createDecoder();
  const packet = codec.encode(Buffer.alloc(1920));
  codec.destroy();
  codec.destroy();
  t.is(codec.encode(Buffer.alloc(1920)), null);
  t.is(codec.decode(packet), null);
  t.execution(() => codec.setBitrate(24000));
});
