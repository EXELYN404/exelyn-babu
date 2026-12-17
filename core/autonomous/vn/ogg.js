'use strict';

const crypto = require('crypto');

const CRC_TABLE = (() => {
  const table = new Int32Array(256);
  for (let i = 0; i < 256; i += 1) {
    let value = i << 24;
    for (let bit = 0; bit < 8; bit += 1) {
      value = (value & 0x80000000) ? ((value << 1) ^ 0x04c11db7) : (value << 1);
    }
    table[i] = value;
  }
  return table;
})();

function crc32(buffer) {
  let crc = 0;
  for (const byte of buffer) {
    crc = ((crc << 8) ^ CRC_TABLE[((crc >>> 24) ^ byte) & 0xff]) >>> 0;
  }
  return crc >>> 0;
}

function page({ headerType, granule, serial, sequence, packets }) {
  const segments = [];
  for (const packet of packets) {
    let remaining = packet.length;
    let offset = 0;
    while (remaining >= 255) {
      segments.push(255);
      remaining -= 255;
      offset += 255;
    }
    segments.push(remaining);
    if (offset + remaining !== packet.length) throw new Error('packet segmentation mismatch');
  }
  if (segments.length > 255) throw new Error('terlalu banyak segmen dalam satu halaman Ogg');

  const header = Buffer.alloc(27);
  header.write('OggS', 0, 'ascii');
  header.writeUInt8(0, 4);
  header.writeUInt8(headerType, 5);
  header.writeBigInt64LE(BigInt(granule), 6);
  header.writeUInt32LE(serial >>> 0, 14);
  header.writeUInt32LE(sequence >>> 0, 18);
  header.writeUInt32LE(0, 22);
  header.writeUInt8(segments.length, 26);

  const body = Buffer.concat([Buffer.from(segments), ...packets]);
  const out = Buffer.concat([header, body]);
  out.writeUInt32LE(crc32(out), 22);
  return out;
}

function opusHead({ channels = 1, preSkip = 312, inputRate = 48000 }) {
  const head = Buffer.alloc(19);
  head.write('OpusHead', 0, 'ascii');
  head.writeUInt8(1, 8);
  head.writeUInt8(channels, 9);
  head.writeUInt16LE(preSkip, 10);
  head.writeUInt32LE(inputRate, 12);
  head.writeInt16LE(0, 16);
  head.writeUInt8(0, 18);
  return head;
}

function opusTags(vendor = 'EXELYN') {
  const name = Buffer.from(vendor, 'utf8');
  const head = Buffer.from('OpusTags', 'ascii');
  const vendorLength = Buffer.alloc(4);
  vendorLength.writeUInt32LE(name.length, 0);
  const count = Buffer.alloc(4);
  count.writeUInt32LE(0, 0);
  return Buffer.concat([head, vendorLength, name, count]);
}

/**
 * Mux Opus packets (20 ms frames at 48 kHz) into an Ogg Opus stream.
 */
function muxOpus(packets, options = {}) {
  if (!Array.isArray(packets) || !packets.length) throw new Error('tidak ada paket Opus');
  const channels = options.channels || 1;
  const serial = options.serial || crypto.randomBytes(4).readUInt32LE(0);
  const vendor = options.vendor || 'EXELYN';
  const pages = [];
  let sequence = 0;

  pages.push(page({ headerType: 0x02, granule: 0, serial, sequence: sequence++, packets: [opusHead({ channels })] }));
  pages.push(page({ headerType: 0x00, granule: 0, serial, sequence: sequence++, packets: [opusTags(vendor)] }));

  const perPage = 50;
  for (let index = 0; index < packets.length; index += perPage) {
    const chunk = packets.slice(index, index + perPage);
    const granule = Math.min(packets.length, index + chunk.length) * 960;
    const last = index + chunk.length >= packets.length;
    pages.push(page({ headerType: last ? 0x04 : 0x00, granule, serial, sequence: sequence++, packets: chunk }));
  }
  return Buffer.concat(pages);
}

function parseWav(buffer) {
  if (buffer.length < 44 || buffer.toString('ascii', 0, 4) !== 'RIFF' || buffer.toString('ascii', 8, 12) !== 'WAVE') {
    throw new Error('bukan berkas WAV');
  }
  let offset = 12;
  let fmt = null;
  while (offset + 8 <= buffer.length) {
    const id = buffer.toString('ascii', offset, offset + 4);
    const size = buffer.readUInt32LE(offset + 4);
    const start = offset + 8;
    if (id === 'fmt ') {
      fmt = {
        format: buffer.readUInt16LE(start),
        channels: buffer.readUInt16LE(start + 2),
        sampleRate: buffer.readUInt32LE(start + 4),
        bits: buffer.readUInt16LE(start + 14),
      };
    } else if (id === 'data') {
      if (!fmt) throw new Error('fmt tidak ditemukan');
      const data = buffer.subarray(start, start + size);
      return { ...fmt, data };
    }
    offset = start + size + (size % 2);
  }
  throw new Error('data WAV tidak ditemukan');
}

function toMonoFloat(wav) {
  const { data, channels, bits, format } = wav;
  const bytes = bits / 8;
  const frames = Math.floor(data.length / (bytes * channels));
  const out = new Float32Array(frames);
  for (let i = 0; i < frames; i += 1) {
    let sum = 0;
    for (let c = 0; c < channels; c += 1) {
      const index = (i * channels + c) * bytes;
      if (format === 3 && bits === 32) sum += data.readFloatLE(index);
      else if (bits === 16) sum += data.readInt16LE(index) / 32768;
      else if (bits === 8) sum += (data.readUInt8(index) - 128) / 128;
      else if (bits === 24) sum += data.readIntLE(index, 3) / 8388608;
      else if (bits === 32) sum += data.readInt32LE(index) / 2147483648;
    }
    out[i] = Math.max(-1, Math.min(1, sum / channels));
  }
  return out;
}

function resample(samples, from, to = 48000) {
  if (from === to) return samples;
  const ratio = to / from;
  const length = Math.max(1, Math.round(samples.length * ratio));
  const out = new Float32Array(length);
  for (let i = 0; i < length; i += 1) {
    const position = i / ratio;
    const left = Math.floor(position);
    const right = Math.min(samples.length - 1, left + 1);
    const mix = position - left;
    out[i] = samples[left] * (1 - mix) + samples[right] * mix;
  }
  return out;
}

function toInt16(samples) {
  const out = Buffer.alloc(samples.length * 2);
  for (let i = 0; i < samples.length; i += 1) {
    const value = Math.max(-1, Math.min(1, samples[i]));
    out.writeInt16LE(Math.round(value * 32767), i * 2);
  }
  return out;
}

function waveform(samples, bars = 48) {
  const size = Math.max(1, Math.floor(samples.length / bars));
  const peaks = [];
  for (let bar = 0; bar < bars; bar += 1) {
    let sum = 0;
    let count = 0;
    for (let i = bar * size; i < Math.min(samples.length, (bar + 1) * size); i += 1) {
      sum += samples[i] * samples[i];
      count += 1;
    }
    peaks.push(Math.sqrt(sum / Math.max(1, count)));
  }
  const max = Math.max(...peaks, 0.0001);
  return peaks.map((peak) => Math.max(0.04, Math.round((peak / max) * 100) / 100));
}

function pcmToOpus(samples) {
  const OpusScript = require('opusscript');
  const encoder = new OpusScript(48000, 1, OpusScript.Application.AUDIO);
  try {
    const pcm = toInt16(samples);
    const frameBytes = 960 * 2;
    const packets = [];
    for (let offset = 0; offset < pcm.length; offset += frameBytes) {
      const frame = Buffer.alloc(frameBytes);
      pcm.copy(frame, 0, offset, Math.min(pcm.length, offset + frameBytes));
      packets.push(encoder.encode(frame, 960));
    }
    return packets;
  } finally {
    encoder.delete();
  }
}

function encodeWavToOgg(wavBuffer, options = {}) {
  const wav = parseWav(wavBuffer);
  const mono = resample(toMonoFloat(wav), wav.sampleRate, 48000);
  const packets = pcmToOpus(mono);
  const ogg = muxOpus(packets, options);
  return {
    buffer: ogg,
    samples: mono,
    durationMs: Math.round((mono.length / 48000) * 1000),
    waveform: waveform(mono, options.bars || 48),
  };
}

module.exports = {
  crc32, muxOpus, opusHead, opusTags, parseWav, toMonoFloat, resample,
  toInt16, waveform, pcmToOpus, encodeWavToOgg, page,
};
