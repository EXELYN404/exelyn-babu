'use strict';

const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const CRC_TABLE = (() => {
  const table = new Int32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c;
  }
  return table;
})();

function crc32(buffer) {
  let c = 0xffffffff;
  for (const byte of buffer) c = CRC_TABLE[(c ^ byte) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
  const name = Buffer.from(type, 'ascii');
  const body = Buffer.concat([name, data]);
  const out = Buffer.alloc(12 + data.length);
  out.writeUInt32BE(data.length, 0);
  body.copy(out, 4);
  out.writeUInt32BE(crc32(body), 8 + data.length);
  return out;
}

function encodePng(width, height, pixels) {
  const signature = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  const raw = Buffer.alloc((width * 4 + 1) * height);
  for (let y = 0; y < height; y += 1) {
    raw[y * (width * 4 + 1)] = 0;
    pixels.copy(raw, y * (width * 4 + 1) + 1, y * width * 4, (y + 1) * width * 4);
  }
  return Buffer.concat([
    signature,
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', zlib.deflateSync(raw, { level: 9 })),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
}

function hash(x, y, seed = 0) {
  let n = Math.imul(x + 374761393, 668265263) ^ Math.imul(y + 1274126177, 2246822519) ^ Math.imul(seed + 1, 3266489917);
  n = Math.imul(n ^ (n >>> 13), 1274126177);
  return ((n ^ (n >>> 16)) >>> 0) / 4294967295;
}

function smoothNoise(x, y, scale, seed) {
  const sx = x / scale;
  const sy = y / scale;
  const x0 = Math.floor(sx);
  const y0 = Math.floor(sy);
  const fx = sx - x0;
  const fy = sy - y0;
  const u = fx * fx * (3 - 2 * fx);
  const v = fy * fy * (3 - 2 * fy);
  const a = hash(x0, y0, seed);
  const b = hash(x0 + 1, y0, seed);
  const c = hash(x0, y0 + 1, seed);
  const d = hash(x0 + 1, y0 + 1, seed);
  return (a * (1 - u) + b * u) * (1 - v) + (c * (1 - u) + d * u) * v;
}

function surfacePixels(kind, size = 256, tint = [1, 1, 1]) {
  const base = Buffer.alloc(size * size * 4);
  const mr = Buffer.alloc(size * size * 4);
  const normal = Buffer.alloc(size * size * 4);
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      const i = (y * size + x) * 4;
      const fine = hash(x, y, 17);
      const coarse = smoothNoise(x, y, 28, 5);
      const seam = (y % 64 === 0 || x % 96 === 0) ? 0.55 : 1;
      let r;
      let g;
      let b;
      let rough;
      let metal;
      if (kind === 'metal') {
        const brushed = Math.sin(y * 0.9 + coarse * 5) * 0.08 + (fine - 0.5) * 0.12;
        const v = 0.42 + coarse * 0.12 + brushed;
        r = v * 1.0; g = v * 1.03; b = v * 1.08;
        rough = 0.23 + fine * 0.16;
        metal = 0.92;
      } else if (kind === 'rubber') {
        const grain = (fine - 0.5) * 0.18 + (smoothNoise(x, y, 7, 23) - 0.5) * 0.12;
        const v = 0.09 + grain;
        r = v; g = v; b = v * 1.04;
        rough = 0.82 + fine * 0.12;
        metal = 0.0;
      } else if (kind === 'glass') {
        const v = 0.06 + coarse * 0.05 + fine * 0.02;
        r = v * 0.7; g = v * 0.9; b = v * 1.4;
        rough = 0.06 + fine * 0.04;
        metal = 0.35;
      } else {
        const grain = (fine - 0.5) * 0.08 + (smoothNoise(x, y, 9, 31) - 0.5) * 0.1;
        const v = (0.62 + grain) * seam;
        r = v * 0.93; g = v * 0.96; b = v;
        rough = 0.42 + fine * 0.18;
        metal = 0.08;
      }
      base[i] = Math.max(0, Math.min(255, Math.round(r * tint[0] * 255)));
      base[i + 1] = Math.max(0, Math.min(255, Math.round(g * tint[1] * 255)));
      base[i + 2] = Math.max(0, Math.min(255, Math.round(b * tint[2] * 255)));
      base[i + 3] = 255;
      mr[i] = 255;
      mr[i + 1] = Math.max(0, Math.min(255, Math.round(rough * 255)));
      mr[i + 2] = Math.max(0, Math.min(255, Math.round(metal * 255)));
      mr[i + 3] = 255;
      // A low-amplitude normal map keeps highlights from looking perfectly flat.
      const dx = (fine - hash(x + 1, y, 17)) * 0.18;
      const dy = (fine - hash(x, y + 1, 17)) * 0.18;
      normal[i] = Math.round(128 + dx * 127);
      normal[i + 1] = Math.round(128 + dy * 127);
      normal[i + 2] = 255;
      normal[i + 3] = 255;
    }
  }
  return { base, mr, normal };
}

function variantFor(material) {
  const name = String(material.name || '').toLowerCase();
  if (/glass|screen|display|lens|visor|window/.test(name)) return 'glass';
  if (/rubber|tire|tyre|grip|sole|pad|seal/.test(name)) return 'rubber';
  const pbr = material.pbrMetallicRoughness || {};
  const metallic = Number(pbr.metallicFactor);
  const roughness = Number(pbr.roughnessFactor);
  if (Number.isFinite(metallic) && metallic >= 0.55) return 'metal';
  if (Number.isFinite(roughness) && roughness >= 0.72) return 'rubber';
  return 'paint';
}

function readGlb(file) {
  const buf = fs.readFileSync(file);
  if (buf.length < 20 || buf.toString('ascii', 0, 4) !== 'glTF') throw new Error('not a GLB file');
  const version = buf.readUInt32LE(4);
  if (version !== 2) throw new Error(`unsupported GLB version ${version}`);
  let offset = 12;
  let json = null;
  let bin = Buffer.alloc(0);
  while (offset < buf.length) {
    const length = buf.readUInt32LE(offset);
    const type = buf.toString('ascii', offset + 4, offset + 8);
    const body = buf.subarray(offset + 8, offset + 8 + length);
    if (type === 'JSON') json = JSON.parse(body.toString('utf8').replace(/\0+$/, ''));
    if (type === 'BIN\0') bin = Buffer.from(body);
    offset += 8 + length;
  }
  if (!json) throw new Error('GLB has no JSON chunk');
  return { json, bin };
}

function writeGlb(file, json, bin) {
  const jsonBuf = Buffer.from(JSON.stringify(json));
  const jsonPad = (4 - (jsonBuf.length % 4)) % 4;
  const binPad = (4 - (bin.length % 4)) % 4;
  const jsonChunk = Buffer.concat([jsonBuf, Buffer.alloc(jsonPad, 0x20)]);
  const binChunk = Buffer.concat([bin, Buffer.alloc(binPad)]);
  const header = Buffer.alloc(12);
  header.write('glTF', 0, 'ascii');
  header.writeUInt32LE(2, 4);
  header.writeUInt32LE(12 + 8 + jsonChunk.length + 8 + binChunk.length, 8);
  const jsonHeader = Buffer.alloc(8);
  jsonHeader.writeUInt32LE(jsonChunk.length, 0);
  jsonHeader.write('JSON', 4, 'ascii');
  const binHeader = Buffer.alloc(8);
  binHeader.writeUInt32LE(binChunk.length, 0);
  binHeader.write('BIN\0', 4, 'ascii');
  fs.writeFileSync(file, Buffer.concat([header, jsonHeader, jsonChunk, binHeader, binChunk]));
}

function applyPbrTextures(file, options = {}) {
  const target = path.resolve(file);
  const { json, bin: sourceBin } = readGlb(target);
  let bin = sourceBin;
  const materials = json.materials || [];
  if (!materials.length) return { ok: false, reason: 'no materials' };
  const hasUv = (json.meshes || []).some((mesh) => (mesh.primitives || []).some((primitive) => primitive.attributes && primitive.attributes.TEXCOORD_0 !== undefined));
  if (!hasUv) return { ok: false, reason: 'no TEXCOORD_0 (run unwrap before export)' };

  const variants = new Map();
  const materialVariant = new Map();
  for (const material of materials) {
    const kind = variantFor(material);
    const factor = (material.pbrMetallicRoughness && material.pbrMetallicRoughness.baseColorFactor) || [0.8, 0.8, 0.8, 1];
    // Keep the spec colour, but lift it enough that the surface map is visible.
    const tint = factor.slice(0, 3).map((value) => Math.min(1, 0.25 + Number(value || 0) * 2.5));
    const key = `${kind}:${tint.map((value) => value.toFixed(2)).join(',')}`;
    materialVariant.set(material, key);
    if (variants.has(key)) continue;
    const pixels = surfacePixels(kind, 256, tint);
    variants.set(key, {
      base: encodePng(256, 256, pixels.base),
      mr: encodePng(256, 256, pixels.mr),
      normal: encodePng(256, 256, pixels.normal),
    });
  }

  json.images = json.images || [];
  json.textures = json.textures || [];
  json.samplers = json.samplers || [];
  json.bufferViews = json.bufferViews || [];
  json.buffers = json.buffers || [{ byteLength: 0 }];
  const sampler = json.samplers.length;
  json.samplers.push({ magFilter: 9729, minFilter: 9987, wrapS: 10497, wrapT: 10497 });

  let cursor = bin.length;
  const textureIndex = {};
  for (const [kind, maps] of variants) {
    const entry = {};
    for (const map of ['base', 'mr', 'normal']) {
      const bytes = maps[map];
      const view = json.bufferViews.length;
      json.bufferViews.push({ buffer: 0, byteOffset: cursor, byteLength: bytes.length });
      cursor += bytes.length;
      bin = Buffer.concat([bin, bytes]);
      const image = json.images.length;
      json.images.push({ mimeType: 'image/png', bufferView: view, name: `${kind}-${map}` });
      const texture = json.textures.length;
      json.textures.push({ sampler, source: image, name: `${kind}-${map}` });
      entry[map] = texture;
    }
    textureIndex[kind] = entry;
  }
  json.buffers[0].byteLength = cursor;

  let textured = 0;
  for (const material of materials) {
    const kind = materialVariant.get(material);
    const maps = textureIndex[kind];
    if (!maps) continue;
    const pbr = material.pbrMetallicRoughness || {};
    pbr.baseColorTexture = { index: maps.base, texCoord: 0 };
    pbr.metallicRoughnessTexture = { index: maps.mr, texCoord: 0 };
    pbr.baseColorFactor = [1, 1, 1, 1];
    pbr.metallicFactor = 1;
    pbr.roughnessFactor = 1;
    material.pbrMetallicRoughness = pbr;
    material.normalTexture = { index: maps.normal, texCoord: 0, scale: Number(options.normalScale) || 0.35 };
    textured += 1;
  }
  writeGlb(target, json, bin);
  return {
    ok: textured > 0,
    file: target,
    materials: textured,
    variants: [...variants.keys()],
    textures: json.textures.length,
    bytes: fs.statSync(target).size,
  };
}

module.exports = { applyPbrTextures, variantFor, surfacePixels, encodePng, readGlb, writeGlb };
