'use strict';

const fs = require('fs');
const path = require('path');

function synthTickBuffer(options) {
  const opts = options || {};
  const sampleRate = Number(opts.sampleRate || 44100);
  const seconds = Math.max(0.2, Number(opts.seconds || 12));
  let offsets = Array.isArray(opts.offsets) ? opts.offsets.slice() : [];
  if (!offsets.length) {
    const interval = Math.max(0.1, Number(opts.interval || 0.5));
    for (let t = 0; t < seconds - 0.05; t += interval) offsets.push(t);
  }
  offsets = offsets.map((t) => Math.max(0, Number(t) || 0)).filter((t) => t < seconds);

  const total = Math.round(seconds * sampleRate);
  const samples = new Float32Array(total);

  let seed = 20260502;
  function noise() {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return (seed / 4294967296) * 2 - 1;
  }

  function addTick(t0, accent) {
    const start = Math.round(t0 * sampleRate);
    const len = Math.round(0.04 * sampleRate);
    const f = accent ? 2650 : 1950;
    for (let i = 0; i < len; i++) {
      const idx = start + i;
      if (idx >= samples.length) break;
      const t = i / sampleRate;
      const click = Math.exp(-t / 0.0022) * noise() * 0.55;
      const ring = Math.sin(2 * Math.PI * f * t) * Math.exp(-t / 0.007) * (accent ? 0.5 : 0.38);
      const body = Math.sin(2 * Math.PI * f * 0.5 * t) * Math.exp(-t / 0.012) * 0.16;
      samples[idx] += click + ring + body;
    }
  }

  offsets.forEach((t0, i) => addTick(t0, i % 2 === 0));

  let peak = 0;
  for (let i = 0; i < total; i++) peak = Math.max(peak, Math.abs(samples[i]));
  const gain = peak > 0 ? 0.85 / peak : 1;

  const dataSize = total * 2;
  const buffer = Buffer.alloc(44 + dataSize);
  buffer.write('RIFF', 0);
  buffer.writeUInt32LE(36 + dataSize, 4);
  buffer.write('WAVE', 8);
  buffer.write('fmt ', 12);
  buffer.writeUInt32LE(16, 16);
  buffer.writeUInt16LE(1, 20);
  buffer.writeUInt16LE(1, 22);
  buffer.writeUInt32LE(sampleRate, 24);
  buffer.writeUInt32LE(sampleRate * 2, 28);
  buffer.writeUInt16LE(2, 32);
  buffer.writeUInt16LE(16, 34);
  buffer.write('data', 36);
  buffer.writeUInt32LE(dataSize, 40);
  for (let i = 0; i < total; i++) {
    const v = Math.max(-1, Math.min(1, samples[i] * gain));
    buffer.writeInt16LE(Math.round(v * 32767), 44 + i * 2);
  }
  return buffer;
}

function writeTickFile(file, options) {
  const buffer = synthTickBuffer(options);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, buffer);
  return { buffer, file, bytes: buffer.length };
}

module.exports = {
  synthTickBuffer,
  writeTickFile
};
