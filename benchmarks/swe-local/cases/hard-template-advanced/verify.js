'use strict';
const assert = require('node:assert/strict');
const { render } = require('./template');
assert.equal(render('Halo {{user.name}}', { user: { name: 'Ada' } }), 'Halo Ada');
assert.equal(render('{{#if 0}}Y{{else}}N{{/if}}', {}), 'N');
assert.equal(render('{{#each items}}{{@index}}:{{this}};{{/each}}', { items: ['a', 'b'] }), '0:a;1:b;');
assert.equal(render('{{#each items}}{{#if this}}{{this}}{{else}}0{{/if}}{{/each}}', { items: [0, 2] }), '02');
assert.equal(render('A{{#if ok}}B{{#each items}}{{@index}}{{this}}{{/each}}C{{/if}}D', { ok: true, items: ['x', 'y'] }), 'AB0x1yCD');
console.log('HIDDEN PASS: hard-template-advanced');
