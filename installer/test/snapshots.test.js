'use strict';
const test = require('node:test');
const assert = require('node:assert');
const snapshots = require('../snapshots');

function setup({ out = '' } = {}) {
  const routes = {}, jobs = [];
  const x = { detect: async () => {}, shq: s => `'${String(s).replace(/'/g, `'\\''`)}'`, eloDir: () => '/elo', sh: async () => out,
    startJob: async (_n, script) => { jobs.push(script); return { ok: true, id: 'j1' }; } };
  snapshots({ app: { get: (p, h) => { routes['GET ' + p] = h; }, post: (p, h) => { routes['POST ' + p] = h; } }, wrap: f => f, x, instOf: n => n || 'elo' });
  return { routes, jobs };
}

test('restore needs the instance name typed as confirmation', async () => {
  const { routes, jobs } = setup();
  await assert.rejects(() => routes['POST /api/snapshots/restore']({ body: { instance: 'elo23', path: '/b/one', confirm: 'elo' } }), /elo23/);
  assert.strictEqual(jobs.length, 0);
});

test('restore saves the current state first unless told otherwise', async () => {
  const { routes, jobs } = setup();
  await routes['POST /api/snapshots/restore']({ body: { instance: 'elo23', path: '/b/one', confirm: 'elo23', safety: true } });
  const s = jobs[0];
  assert.match(s, /ELO_INSTANCE=elo23/);
  assert.ok(s.indexOf("backup '/elo/backup/snapshots/elo23-before-restore-") >= 0 && s.indexOf('backup \'') < s.indexOf("restore '/b/one'"));
});

test('the list returns the complete backups of a folder, newest first', async () => {
  const out = '__DIR__ /b/a\n{"instance":"elo","eloTag":"v1","savedAt":"2026-01-01T00:00:00Z","bytes":5}\n__DIR__ /b/c\n{"instance":"elo23","eloTag":"v2","savedAt":"2026-02-01T00:00:00Z","bytes":7}\n';
  const { routes } = setup({ out });
  const r = await routes['GET /api/snapshots']({ query: {} });
  assert.strictEqual(r.dir, '/elo/backup/snapshots');
  assert.deepStrictEqual(r.items.map(i => [i.path, i.instance]), [['/b/c', 'elo23'], ['/b/a', 'elo']]);
});
