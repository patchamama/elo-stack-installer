'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { rememberLicense, licensesFor } = require('../public/licenses');

const store = () => { const m = new Map(); return { getItem: k => m.get(k) ?? null, setItem: (k, v) => m.set(k, String(v)) }; };

test('suggests the licenses used before for the same ELO major version, newest first', () => {
  const s = store();
  rememberLicense(s, { name: 'a.lic', content: 'QQ==' }, 'v23-6.6');
  rememberLicense(s, { name: 'b.pk', content: 'Qg==' }, 'v25-1.0.3-rc');
  rememberLicense(s, { name: 'c.lic', content: 'Qw==' }, 'v23-6.6');
  assert.deepStrictEqual(licensesFor(s, 'v23-4.0').map(l => l.name), ['c.lic', 'a.lic']);
  assert.deepStrictEqual(licensesFor(s, 'v25-0.1').map(l => l.name), ['b.pk']);
  assert.deepStrictEqual(licensesFor(s, 'v21-4.4'), []);
});

test('the same file used again is kept once and collects its versions', () => {
  const s = store();
  rememberLicense(s, { name: 'a.lic', content: 'QQ==' }, 'v23-6.6');
  rememberLicense(s, { name: 'a.lic', content: 'QQ==' }, 'v25-1.0');
  assert.deepStrictEqual(licensesFor(s, 'v25-1.0').map(l => l.versions), [[25, 23]]);
  assert.strictEqual(licensesFor(s, 'v23-6.6').length, 1);
});
