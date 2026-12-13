'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { execFileSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const script = fs.readFileSync(path.join(__dirname, '..', '..', 'elo.sh'), 'utf8');
const fn = ['lic_fits', 'license_file'].map(n => new RegExp(`^${n}\\(\\) \\{[\\s\\S]*?^\\}`, 'm').exec(script)[0]).join('\n');
// The license chosen for a version, among the files of a folder.
function chosen(tag, files) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'elo-lic-'));
  for (const [name, text] of Object.entries(files)) fs.writeFileSync(path.join(dir, name), text);
  return execFileSync('bash', ['-c', `${fn}\nlicense_file`], { cwd: dir, env: { ...process.env, ELO_TAG: tag, LICENSE_FILE: '', ENVF: '.env' } }).toString().trim();
}
const lic23 = 'customer1=x\nproduct=23e\n', lic25 = 'customer1=x\nproduct=25\n';

test('each ELO version gets a license made for it', () => {
  assert.strictEqual(chosen('v23-6.6', { 'elo-license.lic': lic23 }), 'elo-license.lic');
  assert.strictEqual(chosen('v21-4.4', { 'elo-license.lic': lic23 }), 'elo-license.lic');
  assert.strictEqual(chosen('v25-1.0.3-rc', { 'elo-license.lic': lic25 }), 'elo-license.lic');
  assert.strictEqual(chosen('v25-1.0.3-rc', { 'elo-license.lic': lic23, 'uploaded-license.pk': 'key' }), 'uploaded-license.pk');
  assert.strictEqual(chosen('v25-0.30.1', { 'uploaded-license.pk': 'key' }), 'uploaded-license.pk');
  assert.strictEqual(chosen('v25-0.30.1', { 'elo-license.lic': lic23 }), '');
  assert.strictEqual(chosen('v23-6.6', { 'elo-license.lic': lic25 }), '');
});

test('the installer leaves the choice of the license to elo.sh', () => {
  const server = fs.readFileSync(path.join(__dirname, '..', 'server.js'), 'utf8');
  assert.doesNotMatch(server, /LICENSE_FILE/, 'the install must not force a license file');
  assert.doesNotMatch(server, /bash \$E license \$\{/, 'applying a license must not name a file');
});
