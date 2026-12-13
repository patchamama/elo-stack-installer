'use strict';
const test = require('node:test');
const assert = require('node:assert');
const dockerdisk = require('../dockerdisk');

function setup() {
  const routes = {}, scripts = [];
  const x = { detect: async () => {}, sh: async s => { scripts.push(s); return 'TYPE TOTAL'; } };
  dockerdisk({ app: { get: (p, h) => { routes['GET ' + p] = h; }, post: (p, h) => { routes['POST ' + p] = h; } }, wrap: f => f, x });
  return { routes, scripts };
}

test('frees only what was chosen and never data volumes', async () => {
  const { routes, scripts } = setup();
  await routes['POST /api/disk/free']({ body: { what: 'build-cache' } });
  await routes['POST /api/disk/free']({ body: { what: 'images' } });
  await routes['POST /api/disk/free']({ body: { what: 'containers' } });
  assert.deepStrictEqual(scripts.map(s => s.split('\n')[0]), ['docker builder prune -a -f', 'docker image prune -a -f', 'docker container prune -f']);
  assert.ok(scripts.every(s => !/volume/.test(s)));
  await assert.rejects(() => routes['POST /api/disk/free']({ body: { what: 'volumes' } }), /unknown/);
});
