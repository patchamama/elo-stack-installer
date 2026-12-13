'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { execFileSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const ROOT = path.join(__dirname, '..', '..');
const VERSION = require('../package.json').version;
// Fake docker: reports the version of the existing installer container and logs what is asked.
function run(existing) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'elo-launch-'));
  fs.writeFileSync(path.join(dir, 'docker'), `#!/bin/sh
echo "v=$ELO_INSTALLER_VERSION $*" >> "${dir}/log"
[ "$1" != inspect ] || { [ -n "${existing}" ] || exit 1; echo "${existing}"; }
`, { mode: 0o755 });
  const out = execFileSync('bash', [path.join(ROOT, 'start-docker.sh')], { env: { ...process.env, PATH: `${dir}:${process.env.PATH}`, ELO_NO_BROWSER: '1' } }).toString();
  return { out, log: fs.readFileSync(path.join(dir, 'log'), 'utf8') };
}

test('the Docker installer is built when missing or of another version, and only started when current', () => {
  for (const [existing, build] of [['', true], ['0.1.0', true], [VERSION, false]]) {
    const { log, out } = run(existing);
    assert.match(log, new RegExp(`^v=${VERSION.replace(/\./g, '\\.')} compose -f .*installer/compose\\.yml up -d${build ? ' --build' : '$'}`, 'm'), `existing "${existing}"`);
    assert.match(out, /http:\/\/localhost:3200/);
  }
});
