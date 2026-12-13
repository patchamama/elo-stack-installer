'use strict';
// Real Docker: a throw-away instance "elotbk<pid>" made of two volumes (no ELO images needed).
const test = require('node:test');
const assert = require('node:assert');
const { execFileSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const ROOT = path.join(__dirname, '..', '..');
const IMG = 'postgres:18.4';
const docker = (...a) => execFileSync('docker', a, { stdio: 'pipe' }).toString();
let skip = false; try { docker('image', 'inspect', IMG); } catch { skip = `needs Docker with ${IMG}`; }

const inst = `elotbk${process.pid}`;
const vol = n => `${inst}_${n}`;
const inVol = (n, sh) => docker('run', '--rm', '-v', `${vol(n)}:/v`, '--entrypoint', 'sh', IMG, '-c', sh);
const ENV = (port, pw) => `ELO_INSTANCE=${inst}\nPORT_SERVER=${port}\nELO_TAG=v1\nELO_SEARCH_TAG=v1\nREPO=repository\nDATABASE_PASSWORD=${pw}\nIX_URL_PUBLIC=http://localhost:${port}/repository/ix\n`;

test('backup and restore bring back data, database volume and credentials, keeping the target ports', { skip }, () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'elo-bk-')), envFile = path.join(dir, 'instances', inst, '.env'), dest = path.join(dir, 'b1');
  fs.copyFileSync(path.join(ROOT, 'docker-compose.yml'), path.join(dir, 'docker-compose.yml'));
  fs.mkdirSync(path.join(dir, 'installer'));
  fs.copyFileSync(path.join(ROOT, 'installer', 'macos.sh'), path.join(dir, 'installer', 'macos.sh'));
  fs.mkdirSync(path.dirname(envFile), { recursive: true });
  const elo = (...args) => execFileSync('bash', [path.join(ROOT, 'elo.sh'), ...args], { env: { ...process.env, ELO_DIR: dir, ELO_INSTANCE: inst, NO_LICENSE: '1', ELO_NO_START: '1' }, stdio: ['ignore', 'pipe', 'inherit'] }).toString();
  try {
    for (const n of ['data-db', 'repository-basis']) docker('volume', 'create', '--label', `com.docker.compose.project=${inst}`, '--label', `com.docker.compose.volume=${n}`, vol(n));
    inVol('data-db', 'echo rows-v1 > /v/table; chown 999:999 /v/table; mkdir /v/sub; echo x > /v/sub/.hidden');
    inVol('repository-basis', 'echo doc-v1 > /v/document');
    fs.writeFileSync(envFile, ENV(9100, 'old-secret'));
    elo('backup', dest);
    assert.ok(fs.existsSync(path.join(dest, 'manifest.json')));

    inVol('data-db', 'echo changed > /v/table; echo junk > /v/added');
    inVol('repository-basis', 'rm /v/document');
    fs.writeFileSync(envFile, ENV(9700, 'new-secret'));
    elo('restore', dest);

    assert.strictEqual(inVol('data-db', 'cat /v/table; stat -c %u /v/table; cat /v/sub/.hidden; ls /v'), 'rows-v1\n999\nx\nsub\ntable\n');
    assert.strictEqual(inVol('repository-basis', 'cat /v/document'), 'doc-v1\n');
    const env = fs.readFileSync(envFile, 'utf8');
    assert.match(env, /^DATABASE_PASSWORD=old-secret$/m, 'credentials belong to the restored data');
    assert.match(env, /^PORT_SERVER=9700$/m, 'the target keeps its ports');
    assert.match(env, /^IX_URL_PUBLIC=http:\/\/localhost:9700\/repository\/ix$/m);
  } finally {
    for (const n of ['data-db', 'repository-basis']) try { docker('volume', 'rm', '-f', vol(n)); } catch {}
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('restore refuses a damaged backup before touching the data', { skip }, () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'elo-bk-')), bad = path.join(dir, 'bad');
  const bin = path.join(dir, 'bin');
  fs.mkdirSync(bad); fs.mkdirSync(bin); fs.mkdirSync(path.join(dir, 'installer'));
  fs.copyFileSync(path.join(ROOT, 'installer', 'macos.sh'), path.join(dir, 'installer', 'macos.sh'));
  fs.writeFileSync(path.join(bin, 'docker'), `#!/bin/sh\necho "$*" >> "${dir}/docker.log"\n`, { mode: 0o755 });
  fs.writeFileSync(path.join(dir, '.env'), 'ELO_TAG=v1\nPORT_SERVER=9090\n');
  fs.writeFileSync(path.join(bad, 'manifest.json'), '{}'); fs.writeFileSync(path.join(bad, 'instance.env'), 'ELO_TAG=v1\n');
  fs.writeFileSync(path.join(bad, 'vol-data-db.tar.gz'), 'not gzip');
  assert.throws(() => execFileSync('bash', [path.join(ROOT, 'elo.sh'), 'restore', bad], { env: { ...process.env, ELO_DIR: dir, NO_LICENSE: '1', PATH: `${bin}:${process.env.PATH}` }, stdio: 'pipe' }), e => /damaged/.test(e.stdout.toString()));
  const log = fs.existsSync(path.join(dir, 'docker.log')) ? fs.readFileSync(path.join(dir, 'docker.log'), 'utf8') : '';
  assert.doesNotMatch(log, /down|run|volume rm/);
  fs.rmSync(dir, { recursive: true, force: true });
});
