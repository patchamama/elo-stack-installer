'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { TOOLS, toolScript } = require('../services');

const ROOT = path.join(__dirname, '..', '..');

test('every standalone tool has its compose file, published on this computer only', () => {
  for (const [name, tool] of Object.entries(TOOLS)) {
    const yml = fs.readFileSync(path.join(ROOT, tool.file), 'utf8');
    assert.match(yml, new RegExp(`^name: ${tool.project}$`, 'm'), name);
    for (const ports of yml.match(/ports: \[.*\]/g)) assert.match(ports, /"127\.0\.0\.1:/, name);
  }
});

test('starting a tool passes its values as quoted variables; localhost means this computer', () => {
  const script = toolScript('explorer', 'up', { url: 'http://localhost:9290/repository/ix', user: 'Administrator', password: "a'b $(x)", port: 5555 });
  assert.match(script, /ELO_IX_URL='http:\/\/host\.docker\.internal:9290\/repository\/ix'/);
  assert.ok(script.includes(`ELO_PASSWORD='a'\\''b $(x)'`));
  assert.match(script, /TOOL_PORT='5555'/);
  assert.match(script, /docker compose -f "\$ELO_DIR\/tools\/explorer\.yml" up -d --build/);
  assert.match(toolScript('explorer', 'down'), /-f "\$ELO_DIR\/tools\/explorer\.yml" down/);
});

test('unknown tools and actions are refused, and SQL Server needs its licence accepted', () => {
  assert.throws(() => toolScript('nope', 'up'), /unknown tool/);
  assert.throws(() => toolScript('explorer', 'rm -rf'), /unknown action/);
  assert.throws(() => toolScript('docxtractor', 'up', {}), /EULA/);
  assert.match(toolScript('docxtractor', 'up', { acceptEula: true }), /MSSQL_ACCEPT_EULA='Y'/);
});
