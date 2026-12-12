'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { execFileSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const INSTALLER = path.join(__dirname, '..');
const skip = process.platform !== 'darwin' && 'macOS only';

function setup(fileName, settings, hostGB) {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'elo-mac-')), fileName);
  fs.writeFileSync(file, JSON.stringify(settings));
  execFileSync('/bin/bash', [path.join(INSTALLER, 'macos-setup.sh')], {
    env: { ...process.env, ELO_DOCKER_SETTINGS: file, ELO_HOST_GB: String(hostGB), ELO_DRY_RUN: '1' }, stdio: 'pipe' });
  return JSON.parse(fs.readFileSync(file, 'utf8'));
}
const rosetta = process.arch === 'arm64';

test('setup raises Docker memory to 24 GB and enables Rosetta on a big Mac', { skip }, () => {
  const s = setup('settings.json', { memoryMiB: 16640, useVirtualizationFrameworkRosetta: false, cpus: 10 }, 64);
  assert.strictEqual(s.memoryMiB, 24576);
  if (rosetta) assert.strictEqual(s.useVirtualizationFrameworkRosetta, true);
  assert.strictEqual(s.cpus, 10);
});
test('setup keeps the memory on a Mac under 32 GB', { skip }, () => {
  assert.strictEqual(setup('settings.json', { memoryMiB: 8192 }, 16).memoryMiB, 8192);
});
test('setup never lowers the memory', { skip }, () => {
  assert.strictEqual(setup('settings.json', { memoryMiB: 32768 }, 64).memoryMiB, 32768);
});
test('setup adds the keys to a newer settings-store.json', { skip }, () => {
  const s = setup('settings-store.json', {}, 64);
  assert.strictEqual(s.MemoryMiB, 24576);
  if (rosetta) assert.strictEqual(s.UseVirtualizationFrameworkRosetta, true);
});

const shim = script => execFileSync('/bin/bash', ['-s'], { input: `. '${path.join(INSTALLER, 'macos.sh')}'\n${script}` }).toString();
test('shims: GNU-style sed -i, also in a child bash', { skip }, () => {
  const out = shim(`f=$(mktemp); echo a=1 > "$f"; bash -c 'sed -i s/1/2/ "$0"' "$f"; cat "$f"; rm "$f"`);
  assert.strictEqual(out, 'a=2\n');
});
test('shims: free reports the Docker VM in the Linux column layout', { skip }, () => {
  const c = shim('free -m').split('\n').find(l => l.startsWith('Mem:')).split(/\s+/).map(Number);
  assert.ok(c[1] > 0 && c[6] > 0 && c[6] <= c[1]);
});

// elo.sh with a fake docker: profile handling must not depend on GNU sed.
function eloRun(args, profiles) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'elo-sh-')), bin = path.join(dir, 'bin');
  fs.mkdirSync(bin); fs.mkdirSync(path.join(dir, 'installer'));
  fs.copyFileSync(path.join(INSTALLER, 'macos.sh'), path.join(dir, 'installer', 'macos.sh'));
  fs.writeFileSync(path.join(bin, 'docker'), '#!/bin/sh\nexit 0\n', { mode: 0o755 });
  fs.writeFileSync(path.join(dir, '.env'), `REPO=repository\nCOMPOSE_PROFILES=${profiles}\n`);
  execFileSync('/bin/bash', [path.join(INSTALLER, '..', 'elo.sh'), ...args], {
    env: { ...process.env, ELO_DIR: dir, NO_LICENSE: '1', PATH: `${bin}:${process.env.PATH}` }, stdio: 'pipe' });
  return fs.readFileSync(path.join(dir, '.env'), 'utf8');
}
test('elo.sh enable adds a profile once and keeps the other lines', () => {
  assert.strictEqual(eloRun(['enable', 'flows'], 'as'), 'REPO=repository\nCOMPOSE_PROFILES=as,flows\n');
  assert.strictEqual(eloRun(['enable', 'as'], 'as,flows'), 'REPO=repository\nCOMPOSE_PROFILES=as,flows\n');
});
test('elo.sh disable removes only that profile', () => {
  assert.strictEqual(eloRun(['disable', 'as'], 'as,flows'), 'REPO=repository\nCOMPOSE_PROFILES=flows\n');
  assert.strictEqual(eloRun(['disable', 'flows'], 'as,flows'), 'REPO=repository\nCOMPOSE_PROFILES=as\n');
});

test('elo.sh cache writes a valid manifest when an image could not be saved', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'elo-sh-')), bin = path.join(dir, 'bin');
  fs.mkdirSync(bin); fs.mkdirSync(path.join(dir, 'installer'));
  fs.copyFileSync(path.join(INSTALLER, 'macos.sh'), path.join(dir, 'installer', 'macos.sh'));
  fs.writeFileSync(path.join(bin, 'docker'), '#!/bin/sh\ncase "$*" in *"config --images"*) echo reg/server:v1 ;; save*) exit 1 ;; esac\n', { mode: 0o755 });
  fs.writeFileSync(path.join(dir, '.env'), 'ELO_TAG=v1\nREPO=repository\n');
  execFileSync('/bin/bash', [path.join(INSTALLER, '..', 'elo.sh'), 'cache'], {
    env: { ...process.env, ELO_DIR: dir, PATH: `${bin}:${process.env.PATH}` }, stdio: 'pipe' });
  assert.strictEqual(JSON.parse(fs.readFileSync(path.join(dir, 'backup', 'manifest-v1.json'), 'utf8')).images[0].size, 0);
});
