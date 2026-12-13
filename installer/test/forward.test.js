'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { publishedPorts } = require('../docker/forward');

test('forwards the published host ports of ELO containers only, not the installer itself', () => {
  const ps = [
    'elo23-server|0.0.0.0:9290->9090/tcp, :::9290->9090/tcp',
    'elo23-search|0.0.0.0:9400->9200/tcp, 0.0.0.0:9404->9204/tcp',
    'elo23-docxtractor|127.0.0.1:5400->8080/tcp',
    'elo23-postgres|5432/tcp',
    'elo-installer-app|127.0.0.1:3200->3200/tcp',
    'other-web|0.0.0.0:8080->80/tcp',
  ].join('\n');
  assert.deepStrictEqual(publishedPorts(ps), [5400, 9290, 9400, 9404]);
});
