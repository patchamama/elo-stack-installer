'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { spawn } = require('child_process');
const fs = require('fs');
const http = require('http');
const os = require('os');
const path = require('path');

const INSTALLER = path.join(__dirname, '..');
const skip = process.platform !== 'darwin' && 'macOS only';
const listen = s => new Promise(r => s.listen(0, '127.0.0.1', () => r(s.address().port)));

test('registry sign-in finds Playwright and a browser and returns the CLI secret', async () => {
  const registry = http.createServer((req, res) => {
    if (req.url === '/api/v2.0/users/current') { res.setHeader('content-type', 'application/json'); return res.end('{"username":"u1","oidc_user_meta":{"secret":"s1"}}'); }
    res.setHeader('content-type', 'text/html'); res.end('<p>registry</p>');
  });
  process.env.ELO_REGISTRY = `http://127.0.0.1:${await listen(registry)}`;
  try {
    const { fetchCliSecret } = require('../../tools/registry-inventory');
    assert.deepStrictEqual(await fetchCliSecret('u1', 'p'), { username: 'u1', secret: 's1' });
  } finally { registry.close(); }
});

// The installer started with a fake "osascript" that answers like the macOS folder dialog.
async function withServer(osascript, fn) {
  const bin = fs.mkdtempSync(path.join(os.tmpdir(), 'elo-bin-'));
  fs.writeFileSync(path.join(bin, 'osascript'), `#!/bin/sh\n${osascript}\n`, { mode: 0o755 });
  const probe = http.createServer(), port = await listen(probe); probe.close();
  const child = spawn(process.execPath, ['server.js'], { cwd: INSTALLER, env: { ...process.env, PATH: `${bin}:${process.env.PATH}`, ELO_INSTALLER_PORT: String(port), ELO_OPEN_BROWSER: '' } });
  try {
    await new Promise((res, rej) => { child.stdout.on('data', d => /localhost:/.test(d) && res()); child.on('exit', () => rej(new Error('server did not start'))); });
    const base = `http://127.0.0.1:${port}/api`;
    await fn(async (url, method = 'GET') => (await fetch(base + url, { method })).json());
  } finally { child.kill(); fs.rmSync(bin, { recursive: true, force: true }); }
}

test('folder picker returns the chosen folder without the trailing slash', { skip }, () =>
  withServer('echo "/Users/x/elo cache/"', async api => {
    assert.deepStrictEqual(await api('/cache/pick', 'POST'), { ok: true, dir: '/Users/x/elo cache' });
  }));
test('folder picker reports a cancelled dialog without an error', { skip }, () =>
  withServer('echo "execution error: User canceled. (-128)" >&2; exit 1', async api => {
    assert.deepStrictEqual(await api('/cache/pick', 'POST'), { ok: true, dir: null });
  }));
test('macOS status reports Docker and Rosetta, and the target says it is a Mac', { skip }, () =>
  withServer('exit 1', async api => {
    const s = await api('/mac/status');
    assert.strictEqual(s.ok, true);
    for (const k of ['docker', 'memoryGB', 'hostGB', 'rosetta', 'arm']) assert.ok(k in s, k);
    assert.strictEqual((await api('/target')).isMac, true);
  }));
