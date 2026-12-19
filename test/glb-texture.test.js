'use strict';

const test = require('node:test');
const assert = require('node:assert');
const texture = require('../agent/glb_texture');

test('PBR texture variants cover metal, paint, rubber and glass', () => {
  assert.equal(texture.variantFor({ name: 'head_shell', pbrMetallicRoughness: { metallicFactor: 0.9, roughnessFactor: 0.2 } }), 'metal');
  assert.equal(texture.variantFor({ name: 'body', pbrMetallicRoughness: { metallicFactor: 0.1, roughnessFactor: 0.5 } }), 'paint');
  assert.equal(texture.variantFor({ name: 'grip_pad', pbrMetallicRoughness: { metallicFactor: 0, roughnessFactor: 0.9 } }), 'rubber');
  assert.equal(texture.variantFor({ name: 'head_visor', pbrMetallicRoughness: {} }), 'glass');
});

test('texture PNG encoder emits a valid PNG signature and image chunks', () => {
  const pixels = Buffer.alloc(4 * 4 * 4, 128);
  const png = texture.encodePng(4, 4, pixels);
  assert.equal(png.subarray(0, 8).toString('hex'), '89504e470d0a1a0a');
  assert.ok(png.includes(Buffer.from('IHDR', 'ascii')));
  assert.ok(png.includes(Buffer.from('IDAT', 'ascii')));
  assert.ok(png.includes(Buffer.from('IEND', 'ascii')));
});

test('surface pixels produce distinct base and roughness maps', () => {
  const metal = texture.surfacePixels('metal', 32);
  const rubber = texture.surfacePixels('rubber', 32);
  assert.equal(metal.base.length, 32 * 32 * 4);
  assert.equal(metal.mr.length, 32 * 32 * 4);
  assert.notDeepEqual(metal.base, rubber.base);
});
