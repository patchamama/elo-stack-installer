'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { execFileSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const ROOT = path.join(__dirname, '..', '..');
// A throw-away stack folder with a fake docker (every converted image exists) and a fake ARM computer.
function stack(machine = 'arm64', { images = true } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'elo-arm-')), bin = path.join(dir, 'bin');
  fs.mkdirSync(bin); fs.mkdirSync(path.join(dir, 'installer'));
  fs.copyFileSync(path.join(ROOT, 'installer', 'macos.sh'), path.join(dir, 'installer', 'macos.sh'));
  fs.writeFileSync(path.join(bin, 'docker'), `#!/bin/sh\necho "COMPOSE_FILE=$COMPOSE_FILE $*" >> "${dir}/docker.log"\nif [ "$1" = save ]; then : > "$4"; fi\n${images ? '' : '[ "$1 $2" != "image inspect" ] || exit 1\\n'}`, { mode: 0o755 });
  fs.writeFileSync(path.join(bin, 'uname'), `#!/bin/sh\n[ "$1" = -m ] && echo ${machine} || echo Linux\n`, { mode: 0o755 });
  fs.writeFileSync(path.join(dir, '.env'), 'ELO_TAG=v23-6.6\nELO_TAG_AS=v23-6.7\n');
  const run = (...args) => execFileSync('bash', [path.join(ROOT, 'elo.sh'), ...args], { env: { ...process.env, ELO_DIR: dir, NO_LICENSE: '1', PATH: `${bin}:${process.env.PATH}` }, stdio: 'pipe' }).toString();
  return { dir, run, override: () => fs.readFileSync(path.join(dir, 'arm64.override.yml'), 'utf8') };
}

test('native mode writes an override with the converted images of this version, and off removes it', () => {
  const s = stack();
  assert.match(s.run('arm64', 'status'), /__ARM64_MODE__ rosetta/);
  s.run('arm64', 'on');
  assert.match(s.override(), /server:\n {4}image: elo-local\/server-arm64:v23-6\.6\n {4}platform: linux\/arm64/);
  assert.match(s.override(), /image: elo-local\/as-arm64:v23-6\.7/);
  assert.doesNotMatch(s.override(), /tr2:/);
  assert.match(s.run('arm64', 'status'), /__ARM64_MODE__ native[\s\S]*__ARM64__ tr2 unsupported/);
  s.run('logs', 'server');
  assert.match(fs.readFileSync(path.join(s.dir, 'docker.log'), 'utf8'), /COMPOSE_FILE=docker-compose\.yml:arm64\.override\.yml compose logs/);
  s.run('arm64', 'off');
  assert.ok(!fs.existsSync(path.join(s.dir, 'arm64.override.yml')));
});

test('convert puts a copy of every converted image into the folder', () => {
  const s = stack(), folder = path.join(s.dir, 'copies');
  s.run('arm64', 'convert', folder);
  assert.deepStrictEqual(fs.readdirSync(folder).filter(f => f.startsWith('server')), ['server-arm64_v23-6.6.tar']);
  assert.strictEqual(fs.readdirSync(folder).length, 6);
  assert.ok(!fs.existsSync(path.join(s.dir, 'arm64.override.yml')));
});

test('an image kept in the arm64 folder next to the cache is loaded instead of built', () => {
  const s = stack('arm64', { images: false }), cache = path.join(s.dir, 'images');
  fs.mkdirSync(`${cache}_arm64`);
  for (const svc of ['server', 'ix-setup', 'ix-import', 'as', 'flows', 'flows-worker']) fs.writeFileSync(path.join(`${cache}_arm64`, `${svc}-arm64_${svc === 'as' ? 'v23-6.7' : 'v23-6.6'}.tar`), '');
  process.env.ELO_CACHE_DIR = cache;
  try { s.run('arm64', 'on'); } finally { delete process.env.ELO_CACHE_DIR; }
  const log = fs.readFileSync(path.join(s.dir, 'docker.log'), 'utf8');
  assert.match(log, /load -q -i .*images_arm64\/server-arm64_v23-6\.6\.tar/);
  assert.doesNotMatch(log, / (build|run) /);
});

test('arm64 is refused on an x86 computer', () => {
  assert.throws(() => stack('x86_64').run('arm64', 'on'));
});

test('the status output is read for the Tools tab', () => {
  const { parseArm64 } = require('../services');
  assert.deepStrictEqual(parseArm64('__ARM64_MODE__ native\n__ARM64__ server converted reg/server:v1\nnoise\n'),
    { mode: 'native', images: [{ service: 'server', state: 'converted', image: 'reg/server:v1' }] });
  assert.deepStrictEqual(parseArm64('ERROR: no ELO version yet'), { mode: 'rosetta', images: [] });
});
